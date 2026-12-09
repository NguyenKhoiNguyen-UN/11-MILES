import type { HardwareResourceProfileId } from './qualityPolicy';
import {
  TransferableBufferCoordinator,
  type TransferProtocolDiagnostics,
} from './transferableProtocol';

export type WorkerLifecycleState = 'IDLE' | 'RUNNING' | 'DRAINING' | 'DEAD';

export interface WorkerRequestEnvelope<TPayload = unknown> {
  readonly requestId: string;
  readonly workerGeneration: number;
  readonly jobKey: string;
  readonly kind: string;
  readonly payload: TPayload;
  readonly issuedAtMs: number;
}

export interface WorkerResponseEnvelope<TResult = unknown> {
  readonly requestId: string;
  readonly workerGeneration: number;
  readonly ok: boolean;
  readonly result?: TResult;
  readonly error?: string;
  readonly errorCode?: string;
  readonly permanent?: boolean;
}

export interface WorkerAdapter {
  readonly id: string;
  postMessage(message: WorkerRequestEnvelope, transfer?: Transferable[]): void;
  onMessage(handler: (message: unknown) => void): void;
  onError(handler: (error: Error) => void): void;
  terminate(): void;
}

export type WorkerFactory = (workerId: string, generation: number) => WorkerAdapter;

export interface WorkerPoolDiagnostics {
  readonly hardwareProfile: HardwareResourceProfileId;
  readonly maxWorkers: number;
  readonly activeWorkers: number;
  readonly idleWorkers: number;
  readonly runningWorkers: number;
  readonly deadWorkers: number;
  readonly pendingJobs: number;
  readonly totalDispatched: number;
  readonly totalCompleted: number;
  readonly totalCrashes: number;
  readonly totalMalformedResponses: number;
  readonly totalStaleResponsesDropped: number;
  readonly totalRestarts: number;
  readonly restartCapTripped: boolean;
  readonly quarantinedKeys: readonly string[];
  readonly mode: 'worker_factory' | 'cooperative_fallback';
  readonly transferProtocol: TransferProtocolDiagnostics;
}

export interface WorkerExecutionOptions<TPayload> {
  readonly jobKey: string;
  readonly kind: string;
  readonly payload: TPayload;
  readonly transfer?: Transferable[];
  /** Optional explicit FRE-22 transfer jobId if different from jobKey. */
  readonly transferJobId?: string;
  readonly timeoutMs?: number;
  readonly signal?: AbortSignal;
  /** Called ONLY after worker confirms completion or worker exit/termination (FRE-36). */
  readonly onReservationRelease?: () => void;
}

interface WorkerSlot {
  readonly id: string;
  generation: number;
  state: WorkerLifecycleState;
  adapter: WorkerAdapter | null;
  activeJob: ActiveWorkerJob | null;
}

interface ActiveWorkerJob {
  readonly requestId: string;
  readonly jobKey: string;
  readonly transferJobId: string;
  readonly kind: string;
  readonly workerGeneration: number;
  readonly startedAtMs: number;
  readonly resolve: (value: unknown) => void;
  readonly reject: (reason: Error) => void;
  readonly onReservationRelease?: () => void;
  readonly timeoutHandle: ReturnType<typeof setTimeout> | null;
  readonly abortCleanup?: () => void;
  settled: boolean;
}

interface QueuedWorkerJob {
  readonly options: WorkerExecutionOptions<unknown>;
  readonly resolve: (value: unknown) => void;
  readonly reject: (reason: Error) => void;
  readonly abortCleanup?: () => void;
  cancelled: boolean;
}

/**
 * Strict runtime validation of worker response envelopes (FRE-36).
 */
export function validateWorkerResponseEnvelope(
  raw: unknown,
): { valid: true; envelope: WorkerResponseEnvelope } | { valid: false; reason: string } {
  if (!raw || typeof raw !== 'object') {
    return { valid: false, reason: 'Worker response is not an object.' };
  }
  const obj = raw as Record<string, unknown>;
  if (typeof obj.requestId !== 'string' || obj.requestId.length === 0) {
    return { valid: false, reason: 'Missing or invalid requestId.' };
  }
  if (
    typeof obj.workerGeneration !== 'number' ||
    !Number.isInteger(obj.workerGeneration) ||
    obj.workerGeneration <= 0
  ) {
    return { valid: false, reason: 'Missing or invalid workerGeneration.' };
  }
  if (typeof obj.ok !== 'boolean') {
    return { valid: false, reason: 'Missing boolean ok field.' };
  }
  if (!obj.ok && obj.error !== undefined && typeof obj.error !== 'string') {
    return { valid: false, reason: 'Non-string error payload.' };
  }

  return {
    valid: true,
    envelope: {
      requestId: obj.requestId,
      workerGeneration: obj.workerGeneration,
      ok: obj.ok,
      result: obj.result,
      error: typeof obj.error === 'string' ? obj.error : undefined,
      errorCode: typeof obj.errorCode === 'string' ? obj.errorCode : undefined,
      permanent: typeof obj.permanent === 'boolean' ? obj.permanent : undefined,
    },
  };
}

/**
 * Default cooperative fallback adapter used when Web Workers are unavailable (Node tests,
 * headless environments, or restricted sandbox iframes).
 */
export function createCooperativeFallbackAdapter(
  id: string,
  handler: (req: WorkerRequestEnvelope) => Promise<unknown> | unknown,
): WorkerAdapter {
  let msgHandler: ((msg: unknown) => void) | null = null;
  let errHandler: ((err: Error) => void) | null = null;
  let terminated = false;

  return {
    id,
    onMessage(cb) {
      msgHandler = cb;
    },
    onError(cb) {
      errHandler = cb;
    },
    postMessage(req) {
      if (terminated) return;
      Promise.resolve()
        .then(() => handler(req))
        .then((result) => {
          if (terminated) return;
          msgHandler?.({
            requestId: req.requestId,
            workerGeneration: req.workerGeneration,
            ok: true,
            result,
          } satisfies WorkerResponseEnvelope);
        })
        .catch((err) => {
          if (terminated) return;
          const errorObj = err instanceof Error ? err : new Error(String(err));
          if (errorObj.name === 'WorkerCrashError') {
            errHandler?.(errorObj);
            return;
          }
          msgHandler?.({
            requestId: req.requestId,
            workerGeneration: req.workerGeneration,
            ok: false,
            error: errorObj.message,
            permanent: false,
          } satisfies WorkerResponseEnvelope);
        });
    },
    terminate() {
      terminated = true;
      msgHandler = null;
      errHandler = null;
    },
  };
}

function defaultWorkerCapForHardware(profile: HardwareResourceProfileId): number {
  if (profile === 'baseline_low') return 1;
  if (profile === 'mid_tier') return 2;
  return 3;
}

/**
 * Bounded Worker Pool with Crash Isolation, Envelope Validation & Quarantine (FRE-19 + FRE-36).
 *
 * - Enforces strict global worker cap (`maxWorkers`) with lazy spawning.
 * - Isolates worker crashes/malformed envelopes to the single failing job without corrupting
 *   sibling workers or the main thread.
 * - Drops stale-generation or unsolicited replies safely.
 * - Releases memory reservation callback ONLY after confirmed worker exit or job completion.
 * - Quarantines poison-pill asset keys that crash workers repeatedly and caps restart bursts.
 */
export class BoundedWorkerPool {
  public readonly transferCoordinator = new TransferableBufferCoordinator();
  private readonly hardwareProfile: HardwareResourceProfileId;
  private readonly maxWorkers: number;
  private readonly maxCrashesPerKey: number;
  private readonly maxRestartsPerWindow: number;
  private readonly restartWindowMs: number;
  private readonly nowMs: () => number;
  private readonly workerFactory: WorkerFactory;
  private readonly mode: 'worker_factory' | 'cooperative_fallback';

  private readonly slots: WorkerSlot[] = [];
  private readonly pendingQueue: QueuedWorkerJob[] = [];
  private readonly keyCrashCounts = new Map<string, number>();
  private readonly quarantinedKeys = new Map<string, string>();
  private readonly restartTimestamps: number[] = [];

  private requestSeq = 1;
  private generationSeq = 1;
  private disposed = false;

  private totalDispatched = 0;
  private totalCompleted = 0;
  private totalCrashes = 0;
  private totalMalformedResponses = 0;
  private totalStaleResponsesDropped = 0;
  private totalRestarts = 0;
  private restartCapTripped = false;

  constructor(options?: {
    hardwareProfile?: HardwareResourceProfileId;
    maxWorkers?: number;
    maxCrashesPerKey?: number;
    maxRestartsPerWindow?: number;
    restartWindowMs?: number;
    workerFactory?: WorkerFactory;
    cooperativeHandler?: (req: WorkerRequestEnvelope) => Promise<unknown> | unknown;
    nowMs?: () => number;
  }) {
    this.hardwareProfile = options?.hardwareProfile ?? 'baseline_low';
    this.maxWorkers = Math.max(
      1,
      Math.min(4, options?.maxWorkers ?? defaultWorkerCapForHardware(this.hardwareProfile)),
    );
    this.maxCrashesPerKey = Math.max(1, options?.maxCrashesPerKey ?? 2);
    this.maxRestartsPerWindow = Math.max(1, options?.maxRestartsPerWindow ?? 5);
    this.restartWindowMs = Math.max(500, options?.restartWindowMs ?? 10_000);
    this.nowMs =
      options?.nowMs ??
      (() => (typeof performance !== 'undefined' ? performance.now() : Date.now()));

    if (options?.workerFactory) {
      this.workerFactory = options.workerFactory;
      this.mode = 'worker_factory';
    } else {
      const handler = options?.cooperativeHandler ?? ((req) => req.payload);
      this.workerFactory = (workerId) => createCooperativeFallbackAdapter(workerId, handler);
      this.mode = 'cooperative_fallback';
    }
  }

  public isQuarantined(jobKey: string): boolean {
    return this.quarantinedKeys.has(jobKey);
  }

  public clearQuarantine(jobKey: string): void {
    this.quarantinedKeys.delete(jobKey);
    this.keyCrashCounts.delete(jobKey);
  }

  public execute<TPayload = unknown, TResult = unknown>(
    options: WorkerExecutionOptions<TPayload>,
  ): Promise<TResult> {
    if (this.disposed) {
      options.onReservationRelease?.();
      return Promise.reject(new Error('BoundedWorkerPool has been disposed.'));
    }

    if (this.quarantinedKeys.has(options.jobKey)) {
      options.onReservationRelease?.();
      return Promise.reject(
        new Error(
          `Worker job key "${options.jobKey}" is quarantined: ${this.quarantinedKeys.get(options.jobKey)}`,
        ),
      );
    }

    if (options.signal?.aborted) {
      options.onReservationRelease?.();
      return Promise.reject(new Error(`Worker job "${options.jobKey}" was aborted before dispatch.`));
    }

    return new Promise<TResult>((resolve, reject) => {
      const queued: QueuedWorkerJob = {
        options: options as WorkerExecutionOptions<unknown>,
        resolve: resolve as (value: unknown) => void,
        reject,
        cancelled: false,
      };

      if (options.signal) {
        const onAbort = (): void => {
          if (queued.cancelled) return;
          queued.cancelled = true;
          const idx = this.pendingQueue.indexOf(queued);
          if (idx >= 0) {
            this.pendingQueue.splice(idx, 1);
            options.onReservationRelease?.();
            reject(new Error(`Worker job "${options.jobKey}" cancelled while queued.`));
          }
        };
        options.signal.addEventListener('abort', onAbort, { once: true });
        (queued as { abortCleanup?: () => void }).abortCleanup = () =>
          options.signal?.removeEventListener('abort', onAbort);
      }

      this.pendingQueue.push(queued);
      this.pump();
    });
  }

  private canRestartNow(): boolean {
    const now = this.nowMs();
    while (this.restartTimestamps.length > 0 && now - this.restartTimestamps[0] > this.restartWindowMs) {
      this.restartTimestamps.shift();
    }
    if (this.restartTimestamps.length >= this.maxRestartsPerWindow) {
      this.restartCapTripped = true;
      return false;
    }
    this.restartCapTripped = false;
    return true;
  }

  private findOrSpawnIdleSlot(): WorkerSlot | null {
    // 1. Reuse existing IDLE worker
    for (const slot of this.slots) {
      if (slot.state === 'IDLE' && slot.adapter) {
        return slot;
      }
    }

    // 2. Replace a DEAD slot if restart budget permits
    for (const slot of this.slots) {
      if (slot.state === 'DEAD') {
        if (!this.canRestartNow()) return null;
        this.spawnIntoSlot(slot, true);
        return slot;
      }
    }

    // 3. Lazy spawn new worker up to global `maxWorkers` cap
    if (this.slots.length < this.maxWorkers) {
      const slot: WorkerSlot = {
        id: `fre_worker_${this.slots.length + 1}`,
        generation: 0,
        state: 'DEAD',
        adapter: null,
        activeJob: null,
      };
      this.slots.push(slot);
      this.spawnIntoSlot(slot, false);
      return slot;
    }

    return null;
  }

  private spawnIntoSlot(slot: WorkerSlot, isRestart: boolean): void {
    const gen = this.generationSeq++;
    slot.generation = gen;
    slot.state = 'IDLE';
    slot.activeJob = null;

    if (isRestart) {
      this.restartTimestamps.push(this.nowMs());
      this.totalRestarts += 1;
    }

    const adapter = this.workerFactory(slot.id, gen);
    slot.adapter = adapter;

    adapter.onMessage((raw) => this.handleWorkerMessage(slot, gen, raw));
    adapter.onError((err) => this.handleWorkerCrash(slot, gen, err));
  }

  private pump(): void {
    if (this.disposed) return;

    while (this.pendingQueue.length > 0) {
      const slot = this.findOrSpawnIdleSlot();
      if (!slot || !slot.adapter) {
        if (this.restartCapTripped && this.slots.every((s) => s.state === 'DEAD')) {
          // Reject queued items cleanly if all workers are dead and restart cap tripped
          const next = this.pendingQueue.shift()!;
          next.abortCleanup?.();
          next.options.onReservationRelease?.();
          next.reject(new Error('Worker pool restart rate cap tripped; worker recovery paused.'));
          continue;
        }
        return;
      }

      const next = this.pendingQueue.shift()!;
      next.abortCleanup?.();
      if (next.cancelled || next.options.signal?.aborted) {
        next.options.onReservationRelease?.();
        next.reject(new Error(`Worker job "${next.options.jobKey}" cancelled before start.`));
        continue;
      }

      this.dispatchToSlot(slot, next);
    }
  }

  private dispatchToSlot(slot: WorkerSlot, queued: QueuedWorkerJob): void {
    const requestId = `wreq_${this.requestSeq++}`;
    const generation = slot.generation;
    const startedAtMs = this.nowMs();

    slot.state = 'RUNNING';
    this.totalDispatched += 1;

    const job: ActiveWorkerJob = {
      requestId,
      jobKey: queued.options.jobKey,
      transferJobId: queued.options.transferJobId ?? queued.options.jobKey,
      kind: queued.options.kind,
      workerGeneration: generation,
      startedAtMs,
      resolve: queued.resolve,
      reject: queued.reject,
      onReservationRelease: queued.options.onReservationRelease,
      timeoutHandle: null,
      settled: false,
    };

    if (queued.options.timeoutMs && queued.options.timeoutMs > 0) {
      (job as { timeoutHandle: ReturnType<typeof setTimeout> | null }).timeoutHandle = setTimeout(() => {
        if (job.settled) return;
        this.handleWorkerCrash(
          slot,
          generation,
          new Error(`Worker job "${job.jobKey}" exceeded timeout (${queued.options.timeoutMs} ms).`),
        );
      }, queued.options.timeoutMs);
    }

    if (queued.options.signal) {
      const onAbort = (): void => {
        if (job.settled) return;
        // Terminate running worker to guarantee clean abort & release reservation after exit
        this.terminateSlotAndFailJob(
          slot,
          job,
          new Error(`Worker job "${job.jobKey}" aborted during execution.`),
          false,
        );
      };
      queued.options.signal.addEventListener('abort', onAbort, { once: true });
      (job as { abortCleanup?: () => void }).abortCleanup = () =>
        queued.options.signal?.removeEventListener('abort', onAbort);
    }

    slot.activeJob = job;

    const envelope: WorkerRequestEnvelope = {
      requestId,
      workerGeneration: generation,
      jobKey: queued.options.jobKey,
      kind: queued.options.kind,
      payload: queued.options.payload,
      issuedAtMs: startedAtMs,
    };

    try {
      slot.adapter!.postMessage(envelope, queued.options.transfer);
    } catch (err) {
      this.handleWorkerCrash(
        slot,
        generation,
        err instanceof Error ? err : new Error(String(err)),
      );
    }
  }

  private handleWorkerMessage(slot: WorkerSlot, expectedGeneration: number, raw: unknown): void {
    if (this.disposed) return;

    // Stale generation message drop (FRE-36)
    if (slot.generation !== expectedGeneration || slot.state === 'DEAD') {
      this.totalStaleResponsesDropped += 1;
      return;
    }

    const validation = validateWorkerResponseEnvelope(raw);
    if (!validation.valid) {
      this.totalMalformedResponses += 1;
      this.handleWorkerCrash(
        slot,
        expectedGeneration,
        new Error(`Malformed worker envelope: ${validation.reason}`),
      );
      return;
    }

    const env = validation.envelope;
    const job = slot.activeJob;
    if (!job || job.settled || env.requestId !== job.requestId || env.workerGeneration !== job.workerGeneration) {
      this.totalStaleResponsesDropped += 1;
      return;
    }

    this.finalizeJobTimers(job);
    job.settled = true;
    slot.activeJob = null;
    slot.state = 'IDLE';

    // Release memory reservation only after confirmed completion
    job.onReservationRelease?.();

    if (env.ok) {
      this.totalCompleted += 1;
      job.resolve(env.result);
    } else {
      const err = new Error(env.error ?? `Worker job "${job.jobKey}" failed.`);
      (err as Error & { permanent?: boolean; errorCode?: string }).permanent = env.permanent;
      (err as Error & { permanent?: boolean; errorCode?: string }).errorCode = env.errorCode;
      job.reject(err);
    }

    this.pump();
  }

  private handleWorkerCrash(slot: WorkerSlot, expectedGeneration: number, error: Error): void {
    if (slot.generation !== expectedGeneration || slot.state === 'DEAD') {
      return;
    }
    this.totalCrashes += 1;

    const job = slot.activeJob;
    if (job && !job.settled) {
      const crashCount = (this.keyCrashCounts.get(job.jobKey) ?? 0) + 1;
      this.keyCrashCounts.set(job.jobKey, crashCount);
      if (crashCount >= this.maxCrashesPerKey) {
        this.quarantinedKeys.set(
          job.jobKey,
          `Crashed worker ${crashCount} times (latest: ${error.message}).`,
        );
      }
      this.terminateSlotAndFailJob(slot, job, error, true);
    } else {
      this.terminateSlotOnly(slot);
    }

    this.pump();
  }

  private terminateSlotOnly(slot: WorkerSlot): void {
    slot.state = 'DEAD';
    slot.activeJob = null;
    try {
      slot.adapter?.terminate();
    } catch {
      // Ignore termination errors on crashed worker
    }
    slot.adapter = null;
  }

  private terminateSlotAndFailJob(
    slot: WorkerSlot,
    job: ActiveWorkerJob,
    error: Error,
    isCrash: boolean,
  ): void {
    this.finalizeJobTimers(job);
    job.settled = true;
    this.terminateSlotOnly(slot);

    // Reservation is released STRICTLY AFTER worker termination completes (FRE-36)
    if (isCrash) {
      this.transferCoordinator.markJobBuffersLostOnCrash(job.transferJobId);
      if (job.transferJobId !== job.jobKey) {
        this.transferCoordinator.markJobBuffersLostOnCrash(job.jobKey);
      }
      (error as Error & { workerCrash?: boolean }).workerCrash = true;
    }
    job.onReservationRelease?.();
    job.reject(error);
  }

  private finalizeJobTimers(job: ActiveWorkerJob): void {
    if (job.timeoutHandle !== null) {
      clearTimeout(job.timeoutHandle);
    }
    job.abortCleanup?.();
  }

  public getDiagnostics(): WorkerPoolDiagnostics {
    let idleWorkers = 0;
    let runningWorkers = 0;
    let deadWorkers = 0;
    for (const s of this.slots) {
      if (s.state === 'IDLE') idleWorkers += 1;
      else if (s.state === 'RUNNING') runningWorkers += 1;
      else if (s.state === 'DEAD') deadWorkers += 1;
    }
    return {
      hardwareProfile: this.hardwareProfile,
      maxWorkers: this.maxWorkers,
      activeWorkers: idleWorkers + runningWorkers,
      idleWorkers,
      runningWorkers,
      deadWorkers,
      pendingJobs: this.pendingQueue.length,
      totalDispatched: this.totalDispatched,
      totalCompleted: this.totalCompleted,
      totalCrashes: this.totalCrashes,
      totalMalformedResponses: this.totalMalformedResponses,
      totalStaleResponsesDropped: this.totalStaleResponsesDropped,
      totalRestarts: this.totalRestarts,
      restartCapTripped: this.restartCapTripped,
      quarantinedKeys: Array.from(this.quarantinedKeys.keys()).sort(),
      mode: this.mode,
      transferProtocol: this.transferCoordinator.getDiagnostics(),
    };
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;

    for (const queued of this.pendingQueue.splice(0, this.pendingQueue.length)) {
      queued.abortCleanup?.();
      queued.options.onReservationRelease?.();
      queued.reject(new Error('BoundedWorkerPool disposed while job was queued.'));
    }

    for (const slot of this.slots) {
      const job = slot.activeJob;
      if (job && !job.settled) {
        this.terminateSlotAndFailJob(
          slot,
          job,
          new Error('BoundedWorkerPool disposed while job was running.'),
          false,
        );
      } else {
        this.terminateSlotOnly(slot);
      }
    }
  }
}
