export type AssetLoadPriority = 'critical' | 'high' | 'normal' | 'low';

export type JobLane = 'io' | 'decode' | 'upload' | 'control';

export const ASSET_LOAD_PRIORITY_RANK: Record<AssetLoadPriority, number> = {
  critical: 0,
  high: 1,
  normal: 2,
  low: 3,
};

export type AssetLoadErrorCode =
  | 'CANCELLED'
  | 'STALE_GENERATION'
  | 'TIMEOUT'
  | 'QUEUE_FULL'
  | 'LOADER_ERROR'
  | 'DISPOSED';

export class AssetLoadError extends Error {
  public readonly code: AssetLoadErrorCode;
  public readonly requestKey: string;

  constructor(code: AssetLoadErrorCode, requestKey: string, message: string) {
    super(message);
    this.name = 'AssetLoadError';
    this.code = code;
    this.requestKey = requestKey;
  }
}

export interface QueueDispatchCandidate {
  readonly requestKey: string;
  readonly priority: AssetLoadPriority;
  readonly lane: JobLane;
  readonly estimatedBytes: number;
  readonly isCleanup: boolean;
  readonly generation: number;
}

export interface LoadingQueueConfig {
  maxConcurrency: number;
  maxQueueSize: number;
  defaultTimeoutMs: number;
  /** Interval in ms before waiting non-critical jobs receive bounded starvation aging boost (FRE-20). */
  agingIntervalMs?: number;
  /** Max queued jobs scanned to find a feasible job when head-of-line cannot currently dispatch (FRE-20). */
  maxFeasibleScanDepth?: number;
  nowMs?: () => number;
  /** Optional external feasibility gate (e.g., FAMF / MemoryReservationLedger / Backpressure). */
  canDispatch?: (candidate: QueueDispatchCandidate) => boolean;
}

export interface EnqueueOptions {
  priority?: AssetLoadPriority;
  lane?: JobLane;
  /** Secondary numeric tie-breaker (smaller runs first, e.g., distance from player in meters). */
  distanceScore?: number;
  /** Optional estimated memory footprint used for head-of-line feasible-job scanning (FRE-20). */
  estimatedBytes?: number;
  /** Optional explicit generation token; defaults to queue's current active generation. */
  generation?: number;
  /** Unconditional cleanup/release bypass (FRE-20). */
  isCleanup?: boolean;
  timeoutMs?: number;
  signal?: AbortSignal;
}

export interface QueuedRequestHandle<T> {
  readonly handleId: number;
  readonly requestKey: string;
  readonly promise: Promise<T>;
  cancel: (reason?: string) => void;
}

export interface LoadingQueueMetrics {
  readonly maxConcurrency: number;
  readonly maxQueueSize: number;
  readonly activeGeneration: number;
  readonly activeCount: number;
  readonly queuedCount: number;
  readonly totalEnqueued: number;
  readonly deduplicatedCount: number;
  readonly completedCount: number;
  readonly failedCount: number;
  readonly cancelledCount: number;
  readonly staleDroppedCount: number;
  readonly timedOutCount: number;
  readonly rejectedQueueFullCount: number;
  readonly feasibleSkipsCount: number;
  readonly agingPromotionsCount: number;
  readonly cleanupBypassCount: number;
  readonly peakQueueDepth: number;
  readonly peakActiveCount: number;
}

interface CallerSubscription<T> {
  readonly handleId: number;
  resolve: (value: T) => void;
  reject: (err: unknown) => void;
  cancelled: boolean;
  signalCleanup?: () => void;
}

interface QueueJob<T> {
  readonly requestKey: string;
  readonly sequence: number;
  readonly lane: JobLane;
  readonly generation: number;
  readonly enqueuedAtMs: number;
  readonly estimatedBytes: number;
  readonly isCleanup: boolean;
  priority: AssetLoadPriority;
  distanceScore: number;
  timeoutMs: number;
  agedBoostApplied: boolean;
  readonly loader: (signal: AbortSignal) => Promise<T>;
  readonly callers: Map<number, CallerSubscription<T>>;
  state: 'queued' | 'active' | 'settled';
  abortController: AbortController;
  timeoutTimer: ReturnType<typeof setTimeout> | null;
}

/**
 * Bounded Priority Job Scheduler & Asynchronous Asset Loading Queue
 * (Phase 10.2.2-A + A2 FRE-20).
 *
 * Guarantees:
 * - Configurable concurrency cap & bounded queue depth with higher-priority displacement.
 * - Priority scheduling with distance tie-breaker, priority promotion on duplicate requests,
 *   and bounded anti-starvation aging (never outranks `critical`).
 * - Head-of-line feasible-job scanning via `canDispatch` hook so a blocked large job never
 *   starves smaller fitting jobs behind it.
 * - Generation tokens so stale scene/preset jobs drop cleanly on generation advance.
 * - Unconditional cleanup/control bypass (`isCleanup: true` or `lane: 'control'`).
 * - In-flight AND queued duplicate request coalescing, per-caller cancellation, and timeout handling.
 */
export class AsyncAssetLoadingQueue {
  private config: {
    maxConcurrency: number;
    maxQueueSize: number;
    defaultTimeoutMs: number;
    agingIntervalMs: number;
    maxFeasibleScanDepth: number;
  };
  private readonly nowMs: () => number;
  private canDispatchHook?: (candidate: QueueDispatchCandidate) => boolean;

  private readonly queuedJobs: QueueJob<unknown>[] = [];
  private readonly jobsByKey = new Map<string, QueueJob<unknown>>();
  private activeCount = 0;
  private activeGeneration = 1;
  private nextSequence = 1;
  private nextHandleId = 1;
  private disposed = false;

  // Metrics
  private totalEnqueued = 0;
  private deduplicatedCount = 0;
  private completedCount = 0;
  private failedCount = 0;
  private cancelledCount = 0;
  private staleDroppedCount = 0;
  private timedOutCount = 0;
  private rejectedQueueFullCount = 0;
  private feasibleSkipsCount = 0;
  private agingPromotionsCount = 0;
  private cleanupBypassCount = 0;
  private peakQueueDepth = 0;
  private peakActiveCount = 0;

  constructor(config?: Partial<LoadingQueueConfig>) {
    this.config = {
      maxConcurrency: Math.max(1, config?.maxConcurrency ?? 3),
      maxQueueSize: Math.max(1, config?.maxQueueSize ?? 48),
      defaultTimeoutMs: Math.max(100, config?.defaultTimeoutMs ?? 15_000),
      agingIntervalMs: Math.max(100, config?.agingIntervalMs ?? 2500),
      maxFeasibleScanDepth: Math.max(1, config?.maxFeasibleScanDepth ?? 16),
    };
    this.nowMs =
      config?.nowMs ??
      (() => (typeof performance !== 'undefined' ? performance.now() : Date.now()));
    this.canDispatchHook = config?.canDispatch;
  }

  public setCanDispatchHook(
    hook: ((candidate: QueueDispatchCandidate) => boolean) | undefined,
  ): void {
    this.canDispatchHook = hook;
    this.pump();
  }

  public getGeneration(): number {
    return this.activeGeneration;
  }

  /**
   * Advances queue generation and immediately drops stale queued non-cleanup jobs (FRE-20).
   */
  public advanceGeneration(): number {
    this.activeGeneration += 1;
    const retained: QueueJob<unknown>[] = [];
    for (const job of this.queuedJobs) {
      if (job.isCleanup || job.generation === this.activeGeneration) {
        retained.push(job);
      } else {
        this.jobsByKey.delete(job.requestKey);
        this.staleDroppedCount += 1;
        this.settleJobError(
          job,
          new AssetLoadError(
            'STALE_GENERATION',
            job.requestKey,
            `Queued job "${job.requestKey}" dropped due to stale generation (${job.generation} < ${this.activeGeneration}).`,
          ),
          false,
        );
      }
    }
    this.queuedJobs.length = 0;
    this.queuedJobs.push(...retained);
    return this.activeGeneration;
  }

  public updateConfig(patch: Partial<LoadingQueueConfig>): void {
    if (patch.maxConcurrency !== undefined) {
      this.config.maxConcurrency = Math.max(1, Math.floor(patch.maxConcurrency));
    }
    if (patch.maxQueueSize !== undefined) {
      this.config.maxQueueSize = Math.max(1, Math.floor(patch.maxQueueSize));
    }
    if (patch.defaultTimeoutMs !== undefined) {
      this.config.defaultTimeoutMs = Math.max(100, Math.floor(patch.defaultTimeoutMs));
    }
    if (patch.agingIntervalMs !== undefined) {
      this.config.agingIntervalMs = Math.max(100, Math.floor(patch.agingIntervalMs));
    }
    if (patch.maxFeasibleScanDepth !== undefined) {
      this.config.maxFeasibleScanDepth = Math.max(1, Math.floor(patch.maxFeasibleScanDepth));
    }
    if (patch.canDispatch !== undefined) {
      this.canDispatchHook = patch.canDispatch;
    }
    this.pump();
  }

  /**
   * Re-triggers queue dispatch when external memory/backpressure/FAMF capacity frees up.
   */
  public triggerPump(): void {
    this.pump();
  }

  public getMetrics(): LoadingQueueMetrics {
    return {
      maxConcurrency: this.config.maxConcurrency,
      maxQueueSize: this.config.maxQueueSize,
      activeGeneration: this.activeGeneration,
      activeCount: this.activeCount,
      queuedCount: this.queuedJobs.length,
      totalEnqueued: this.totalEnqueued,
      deduplicatedCount: this.deduplicatedCount,
      completedCount: this.completedCount,
      failedCount: this.failedCount,
      cancelledCount: this.cancelledCount,
      staleDroppedCount: this.staleDroppedCount,
      timedOutCount: this.timedOutCount,
      rejectedQueueFullCount: this.rejectedQueueFullCount,
      feasibleSkipsCount: this.feasibleSkipsCount,
      agingPromotionsCount: this.agingPromotionsCount,
      cleanupBypassCount: this.cleanupBypassCount,
      peakQueueDepth: this.peakQueueDepth,
      peakActiveCount: this.peakActiveCount,
    };
  }

  public hasPendingRequest(requestKey: string): boolean {
    return this.jobsByKey.has(requestKey);
  }

  /**
   * Enqueues an async load task with deduplication, priority scheduling, anti-starvation aging,
   * feasible-job scanning, generation checks, timeout, and per-caller cancel handle.
   */
  public enqueue<T>(
    requestKey: string,
    loader: (signal: AbortSignal) => Promise<T>,
    options?: EnqueueOptions,
  ): QueuedRequestHandle<T> {
    const handleId = this.nextHandleId++;
    const priority: AssetLoadPriority = options?.priority ?? 'normal';
    const lane: JobLane = options?.isCleanup ? 'control' : (options?.lane ?? 'io');
    const isCleanup = Boolean(options?.isCleanup || lane === 'control');
    const generation = options?.generation ?? this.activeGeneration;
    const distanceScore = options?.distanceScore ?? 0;
    const estimatedBytes = Math.max(0, Math.round(options?.estimatedBytes ?? 0));
    const timeoutMs = Math.max(20, options?.timeoutMs ?? this.config.defaultTimeoutMs);

    if (this.disposed) {
      return {
        handleId,
        requestKey,
        promise: Promise.reject(
          new AssetLoadError('DISPOSED', requestKey, 'Loading queue has been disposed.'),
        ),
        cancel: () => {},
      };
    }

    if (options?.signal?.aborted) {
      this.cancelledCount += 1;
      return {
        handleId,
        requestKey,
        promise: Promise.reject(
          new AssetLoadError('CANCELLED', requestKey, 'Request signal was already aborted.'),
        ),
        cancel: () => {},
      };
    }

    if (!isCleanup && generation !== this.activeGeneration) {
      this.staleDroppedCount += 1;
      return {
        handleId,
        requestKey,
        promise: Promise.reject(
          new AssetLoadError(
            'STALE_GENERATION',
            requestKey,
            `Request "${requestKey}" carries stale generation ${generation} (active=${this.activeGeneration}).`,
          ),
        ),
        cancel: () => {},
      };
    }

    // 1. Coalesce with existing in-flight or queued job for the exact same key
    const existing = this.jobsByKey.get(requestKey) as QueueJob<T> | undefined;
    if (existing && existing.state !== 'settled') {
      this.deduplicatedCount += 1;
      if (ASSET_LOAD_PRIORITY_RANK[priority] < ASSET_LOAD_PRIORITY_RANK[existing.priority]) {
        existing.priority = priority;
      }
      if (distanceScore < existing.distanceScore) {
        existing.distanceScore = distanceScore;
      }
      if (existing.state === 'queued') {
        this.sortQueue();
      }
      return this.attachCaller(existing, handleId, options?.signal);
    }

    // 2. Enforce bounded queue capacity when all concurrency slots are busy (cleanup bypasses)
    if (
      !isCleanup &&
      this.activeCount >= this.config.maxConcurrency &&
      this.queuedJobs.length >= this.config.maxQueueSize
    ) {
      this.sortQueue();
      const tail = this.queuedJobs[this.queuedJobs.length - 1];
      const incomingRank = ASSET_LOAD_PRIORITY_RANK[priority];
      const tailRank = tail ? ASSET_LOAD_PRIORITY_RANK[tail.priority] : -1;

      if (tail && !tail.isCleanup && incomingRank < tailRank) {
        this.queuedJobs.pop();
        this.jobsByKey.delete(tail.requestKey);
        this.settleJobError(
          tail,
          new AssetLoadError(
            'QUEUE_FULL',
            tail.requestKey,
            `Evicted from bounded queue to admit higher-priority request "${requestKey}".`,
          ),
          false,
        );
        this.rejectedQueueFullCount += 1;
      } else {
        this.rejectedQueueFullCount += 1;
        return {
          handleId,
          requestKey,
          promise: Promise.reject(
            new AssetLoadError(
              'QUEUE_FULL',
              requestKey,
              `Loading queue reached maxQueueSize=${this.config.maxQueueSize}.`,
            ),
          ),
          cancel: () => {},
        };
      }
    }

    // 3. Create new job
    const job: QueueJob<T> = {
      requestKey,
      sequence: this.nextSequence++,
      lane,
      generation,
      enqueuedAtMs: this.nowMs(),
      estimatedBytes,
      isCleanup,
      priority,
      distanceScore,
      timeoutMs,
      agedBoostApplied: false,
      loader,
      callers: new Map(),
      state: 'queued',
      abortController: new AbortController(),
      timeoutTimer: null,
    };

    this.totalEnqueued += 1;
    this.jobsByKey.set(requestKey, job as QueueJob<unknown>);

    const handle = this.attachCaller(job, handleId, options?.signal);

    // Cleanup/control jobs bypass concurrency & backpressure throttling unconditionally (FRE-20)
    if (isCleanup) {
      this.cleanupBypassCount += 1;
      this.startJob(job as QueueJob<unknown>);
      return handle;
    }

    this.queuedJobs.push(job as QueueJob<unknown>);
    this.sortQueue();
    this.peakQueueDepth = Math.max(this.peakQueueDepth, this.queuedJobs.length);

    this.pump();
    return handle;
  }

  /**
   * Cancels all callers for a specific requestKey (e.g., when a world chunk unloads).
   */
  public cancelByKey(requestKey: string, reason = 'Cancelled by caller'): boolean {
    const job = this.jobsByKey.get(requestKey);
    if (!job || job.state === 'settled') return false;
    const handleIds = Array.from(job.callers.keys());
    for (const id of handleIds) {
      this.cancelCaller(job, id, reason);
    }
    return handleIds.length > 0;
  }

  public dispose(): void {
    this.disposed = true;
    const allJobs = Array.from(this.jobsByKey.values());
    this.queuedJobs.length = 0;
    this.jobsByKey.clear();
    for (const job of allJobs) {
      if (job.timeoutTimer) {
        clearTimeout(job.timeoutTimer);
        job.timeoutTimer = null;
      }
      job.abortController.abort();
      this.settleJobError(
        job,
        new AssetLoadError('DISPOSED', job.requestKey, 'Loading queue disposed.'),
        false,
      );
    }
    this.activeCount = 0;
  }

  private attachCaller<T>(
    job: QueueJob<T>,
    handleId: number,
    externalSignal?: AbortSignal,
  ): QueuedRequestHandle<T> {
    let resolveFn!: (value: T) => void;
    let rejectFn!: (err: unknown) => void;

    const promise = new Promise<T>((resolve, reject) => {
      resolveFn = resolve;
      rejectFn = reject;
    });

    const sub: CallerSubscription<T> = {
      handleId,
      resolve: resolveFn,
      reject: rejectFn,
      cancelled: false,
    };

    if (externalSignal) {
      const onAbort = () => {
        this.cancelCaller(job as QueueJob<unknown>, handleId, 'Aborted via AbortSignal');
      };
      externalSignal.addEventListener('abort', onAbort, { once: true });
      sub.signalCleanup = () => externalSignal.removeEventListener('abort', onAbort);
    }

    job.callers.set(handleId, sub);

    return {
      handleId,
      requestKey: job.requestKey,
      promise,
      cancel: (reason?: string) => {
        this.cancelCaller(job as QueueJob<unknown>, handleId, reason ?? 'Cancelled by caller');
      },
    };
  }

  private cancelCaller(job: QueueJob<unknown>, handleId: number, reason: string): void {
    const sub = job.callers.get(handleId);
    if (!sub || sub.cancelled || job.state === 'settled') return;

    sub.cancelled = true;
    sub.signalCleanup?.();
    job.callers.delete(handleId);
    this.cancelledCount += 1;
    sub.reject(new AssetLoadError('CANCELLED', job.requestKey, reason));

    if (job.callers.size === 0) {
      if (job.timeoutTimer) {
        clearTimeout(job.timeoutTimer);
        job.timeoutTimer = null;
      }
      const wasActive = job.state === 'active';
      job.state = 'settled';
      this.jobsByKey.delete(job.requestKey);

      if (!wasActive) {
        const idx = this.queuedJobs.indexOf(job);
        if (idx >= 0) this.queuedJobs.splice(idx, 1);
      } else if (!job.isCleanup) {
        this.activeCount = Math.max(0, this.activeCount - 1);
      }
      job.abortController.abort();
      this.pump();
    }
  }

  /**
   * Computes effective priority rank with bounded anti-starvation aging (FRE-20).
   * Non-critical jobs aged past `agingIntervalMs` gain up to -2 rank boost, but NEVER
   * outrank `critical` (rank 0 is reserved for critical; aged non-critical floor is 0.5).
   */
  private computeEffectiveRank(job: QueueJob<unknown>, now: number): number {
    const base = ASSET_LOAD_PRIORITY_RANK[job.priority];
    if (base === 0) return 0; // Critical always stays strictly top-priority
    const waitMs = Math.max(0, now - job.enqueuedAtMs);
    const agingSteps = Math.floor(waitMs / this.config.agingIntervalMs);
    if (agingSteps <= 0) return base;
    if (!job.agedBoostApplied) {
      job.agedBoostApplied = true;
      this.agingPromotionsCount += 1;
    }
    return Math.max(0.5, base - Math.min(2.5, agingSteps));
  }

  private sortQueue(): void {
    const now = this.nowMs();
    this.queuedJobs.sort((a, b) => {
      const pa = this.computeEffectiveRank(a, now);
      const pb = this.computeEffectiveRank(b, now);
      if (pa !== pb) return pa - pb;
      if (a.distanceScore !== b.distanceScore) return a.distanceScore - b.distanceScore;
      return a.sequence - b.sequence;
    });
  }

  private pump(): void {
    if (this.disposed) return;

    while (this.activeCount < this.config.maxConcurrency && this.queuedJobs.length > 0) {
      this.sortQueue();

      let dispatched = false;
      const scanLimit = Math.min(this.queuedJobs.length, this.config.maxFeasibleScanDepth);

      for (let i = 0; i < scanLimit; i++) {
        const job = this.queuedJobs[i];
        if (job.state !== 'queued' || job.callers.size === 0) {
          this.queuedJobs.splice(i, 1);
          this.jobsByKey.delete(job.requestKey);
          dispatched = true;
          break;
        }

        if (!job.isCleanup && job.generation !== this.activeGeneration) {
          this.queuedJobs.splice(i, 1);
          this.jobsByKey.delete(job.requestKey);
          this.staleDroppedCount += 1;
          this.settleJobError(
            job,
            new AssetLoadError(
              'STALE_GENERATION',
              job.requestKey,
              `Dropped stale job "${job.requestKey}" before dispatch.`,
            ),
            false,
          );
          dispatched = true;
          break;
        }

        if (this.canDispatchHook) {
          const allowed = this.canDispatchHook({
            requestKey: job.requestKey,
            priority: job.priority,
            lane: job.lane,
            estimatedBytes: job.estimatedBytes,
            isCleanup: job.isCleanup,
            generation: job.generation,
          });
          if (!allowed) {
            continue;
          }
        }

        if (i > 0) {
          this.feasibleSkipsCount += 1;
        }

        this.queuedJobs.splice(i, 1);
        this.startJob(job);
        dispatched = true;
        break;
      }

      if (!dispatched) {
        // No queued job within scan window is currently feasible (waiting on memory/credits)
        break;
      }
    }
  }

  private startJob(job: QueueJob<unknown>): void {
    job.state = 'active';
    if (!job.isCleanup) {
      this.activeCount += 1;
      this.peakActiveCount = Math.max(this.peakActiveCount, this.activeCount);
    }

    let timedOut = false;
    job.timeoutTimer = setTimeout(() => {
      if (job.state !== 'active') return;
      timedOut = true;
      this.timedOutCount += 1;
      job.abortController.abort();
      this.finishActiveJob(job);
      this.settleJobError(
        job,
        new AssetLoadError(
          'TIMEOUT',
          job.requestKey,
          `Loading request "${job.requestKey}" timed out after ${job.timeoutMs} ms.`,
        ),
        false,
      );
    }, job.timeoutMs);

    Promise.resolve()
      .then(() => job.loader(job.abortController.signal))
      .then((result) => {
        if (timedOut || job.state !== 'active') return;
        this.finishActiveJob(job);
        this.completedCount += 1;
        this.settleJobSuccess(job, result);
      })
      .catch((err) => {
        if (timedOut || job.state !== 'active') return;
        this.finishActiveJob(job);
        this.failedCount += 1;
        const wrapped =
          err instanceof AssetLoadError
            ? err
            : new AssetLoadError(
                'LOADER_ERROR',
                job.requestKey,
                err instanceof Error ? err.message : String(err),
              );
        this.settleJobError(job, wrapped, false);
      });
  }

  private finishActiveJob(job: QueueJob<unknown>): void {
    if (job.timeoutTimer) {
      clearTimeout(job.timeoutTimer);
      job.timeoutTimer = null;
    }
    if (job.state === 'active') {
      job.state = 'settled';
      if (!job.isCleanup) {
        this.activeCount = Math.max(0, this.activeCount - 1);
      }
      this.jobsByKey.delete(job.requestKey);
      this.pump();
    }
  }

  private settleJobSuccess(job: QueueJob<unknown>, value: unknown): void {
    const subs = Array.from(job.callers.values());
    job.callers.clear();
    for (const sub of subs) {
      if (sub.cancelled) continue;
      sub.signalCleanup?.();
      sub.resolve(value);
    }
  }

  private settleJobError(job: QueueJob<unknown>, err: Error, countFailure: boolean): void {
    if (countFailure) this.failedCount += 1;
    job.state = 'settled';
    const subs = Array.from(job.callers.values());
    job.callers.clear();
    for (const sub of subs) {
      if (sub.cancelled) continue;
      sub.signalCleanup?.();
      sub.reject(err);
    }
  }
}
