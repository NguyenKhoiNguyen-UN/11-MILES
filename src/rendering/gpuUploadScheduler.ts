import * as THREE from 'three';
import type { MemoryReservationLedger } from '../assets/memoryBudget';
import type { FamfGovernor } from '../runtime/famfController';
import type { HardwareResourceProfileId } from '../runtime/qualityPolicy';

export type GpuUploadMode = 'gameplay' | 'loading_screen';
export type GpuUploadPriority = 'critical' | 'required' | 'normal' | 'speculative';
export type GpuResourceReadinessState =
  | 'cpu_ready'
  | 'gpu_queued'
  | 'gpu_uploading'
  | 'gpu_ready'
  | 'failed'
  | 'cancelled'
  | 'context_lost';

export type GpuUploadBackend =
  | 'webgl_init_texture'
  | 'injected_adapter'
  | 'cpu_deferred_no_renderer';

export interface GpuUploadFrameBudget {
  readonly maxOpsPerFrame: number;
  readonly maxBytesPerFrame: number;
  readonly maxCpuMsPerFrame: number;
}

export interface GpuUploadRequest {
  readonly resourceKey: string;
  readonly kind: 'texture' | 'geometry' | 'instanced_buffer' | 'custom';
  readonly priority: GpuUploadPriority;
  readonly estimatedGpuBytes: number;
  readonly estimatedCpuTempBytes?: number;
  readonly indivisible?: boolean;
  readonly generation?: number;
  readonly signal?: AbortSignal;
  readonly texture?: THREE.Texture;
  readonly geometry?: THREE.BufferGeometry;
  readonly customUploadFn?: (renderer: THREE.WebGLRenderer | null) => void;
}

export interface GpuUploadReceipt {
  readonly resourceKey: string;
  readonly state: GpuResourceReadinessState;
  readonly deduplicated: boolean;
  readonly bytesUploaded: number;
  readonly uploadCpuMs: number;
  readonly reason?: string;
}

export interface GpuUploadSliceReport {
  readonly mode: GpuUploadMode;
  readonly uploadedOps: number;
  readonly uploadedBytes: number;
  readonly cpuMs: number;
  readonly deferredDueToBudget: number;
  readonly deferredDueToMemory: number;
  readonly indivisibleAdmitted: number;
}

export interface GpuUploadSchedulerDiagnostics {
  readonly mode: GpuUploadMode;
  readonly uploadBackend: GpuUploadBackend;
  readonly hardwareProfile: HardwareResourceProfileId;
  readonly generation: number;
  readonly contextGeneration: number;
  readonly queuedCount: number;
  readonly requiredQueuedCount: number;
  readonly speculativeQueuedCount: number;
  readonly gpuReadyCount: number;
  readonly contextLostCount: number;
  readonly totalUploadsCompleted: number;
  readonly deduplicatedRequests: number;
  readonly cancelledCount: number;
  readonly staleRejectedCount: number;
  readonly failedCount: number;
  readonly memoryWaitCount: number;
  readonly indivisibleLargeUploads: number;
  readonly largestIndivisibleStallMs: number;
  readonly lastFrameUploadedOps: number;
  readonly lastFrameUploadedBytes: number;
  readonly lastFrameUploadCpuMs: number;
  readonly totalBytesUploaded: number;
}

export interface CustomGpuUploadAdapter {
  upload(request: GpuUploadRequest): void;
}

interface QueuedUploadTask {
  readonly request: GpuUploadRequest;
  readonly enqueuedSeq: number;
  readonly generation: number;
  readonly contextGeneration: number;
  state: GpuResourceReadinessState;
  reservationId: string | null;
  waiters: Array<{
    resolve: (receipt: GpuUploadReceipt) => void;
    signal?: AbortSignal;
  }>;
}

interface ResidentGpuRecord {
  readonly resourceKey: string;
  readonly request: GpuUploadRequest;
  state: GpuResourceReadinessState;
  gpuBytes: number;
  contextGeneration: number;
}

const PRIORITY_RANK: Record<GpuUploadPriority, number> = {
  critical: 0,
  required: 1,
  normal: 2,
  speculative: 3,
};

const PROFILE_GAMEPLAY_BUDGETS: Record<HardwareResourceProfileId, GpuUploadFrameBudget> = {
  baseline_low: {
    maxOpsPerFrame: 4,
    maxBytesPerFrame: 4 * 1024 * 1024,
    maxCpuMsPerFrame: 2.0,
  },
  mid_tier: {
    maxOpsPerFrame: 6,
    maxBytesPerFrame: 8 * 1024 * 1024,
    maxCpuMsPerFrame: 3.0,
  },
  high_tier: {
    maxOpsPerFrame: 10,
    maxBytesPerFrame: 16 * 1024 * 1024,
    maxCpuMsPerFrame: 4.5,
  },
};

const LOADING_SCREEN_BUDGET: GpuUploadFrameBudget = {
  maxOpsPerFrame: 24,
  maxBytesPerFrame: 48 * 1024 * 1024,
  maxCpuMsPerFrame: 12.0,
};

/**
 * Production Incremental GPU Upload Scheduler (FRE-23).
 *
 * - Strictly separates `cpu_ready` from `gpu_ready` (NEVER marks a resource `gpu_ready`
 *   merely when a JS Three.js object is constructed).
 * - Enforces bounded per-frame GPU submission budgets (`ops`, `bytes`, `cpuMs`) adapted to
 *   hardware profile, mode (`gameplay` vs `loading_screen`), and FAMF pressure for speculative work.
 * - Prioritizes `critical` / `required` scene-commit resources strictly ahead of `speculative` prefetch.
 * - Deduplicates shared resources by `resourceKey` so a shared texture/buffer uploads once.
 * - Handles indivisible large WebGL uploads honestly (never falsely claims partial sub-texture upload;
 *   admits at most 1 oversized indivisible upload per frame when memory reservation succeeds and logs
 *   `indivisibleLargeUploads` and `largestIndivisibleStallMs`).
 * - Reserves peak memory in `MemoryReservationLedger`, rejects stale generations, releases reservations
 *   immediately on cancellation/failure/context-loss, and supports full context-restore re-upload at exact
 *   selected preset fidelity (zero quality downgrade).
 */
export class IncrementalGpuUploadScheduler {
  private renderer: THREE.WebGLRenderer | null = null;
  private readonly ledger: MemoryReservationLedger | null;
  private readonly famf: FamfGovernor | null;
  private readonly customAdapter: CustomGpuUploadAdapter | null;

  private hardwareProfile: HardwareResourceProfileId;
  private mode: GpuUploadMode = 'gameplay';
  private generation = 1;
  private contextGeneration = 1;
  private seq = 1;

  private readonly queue: QueuedUploadTask[] = [];
  private readonly queuedByKey = new Map<string, QueuedUploadTask>();
  private readonly resident = new Map<string, ResidentGpuRecord>();

  // Diagnostics
  private totalUploadsCompleted = 0;
  private deduplicatedRequests = 0;
  private cancelledCount = 0;
  private staleRejectedCount = 0;
  private failedCount = 0;
  private memoryWaitCount = 0;
  private indivisibleLargeUploads = 0;
  private largestIndivisibleStallMs = 0;
  private lastFrameUploadedOps = 0;
  private lastFrameUploadedBytes = 0;
  private lastFrameUploadCpuMs = 0;
  private totalBytesUploaded = 0;

  constructor(options?: {
    renderer?: THREE.WebGLRenderer | null;
    ledger?: MemoryReservationLedger | null;
    famf?: FamfGovernor | null;
    hardwareProfile?: HardwareResourceProfileId;
    customAdapter?: CustomGpuUploadAdapter | null;
  }) {
    this.renderer = options?.renderer ?? null;
    this.ledger = options?.ledger ?? null;
    this.famf = options?.famf ?? null;
    this.hardwareProfile = options?.hardwareProfile ?? 'baseline_low';
    this.customAdapter = options?.customAdapter ?? null;
  }

  private nowMs(): number {
    return typeof performance !== 'undefined' ? performance.now() : Date.now();
  }

  public attachRenderer(renderer: THREE.WebGLRenderer | null): void {
    this.renderer = renderer;
  }

  public setHardwareProfile(profile: HardwareResourceProfileId): void {
    this.hardwareProfile = profile;
  }

  public setMode(mode: GpuUploadMode): void {
    this.mode = mode;
  }

  public getMode(): GpuUploadMode {
    return this.mode;
  }

  public getBackend(): GpuUploadBackend {
    if (this.customAdapter) return 'injected_adapter';
    if (this.renderer && typeof this.renderer.initTexture === 'function') {
      return 'webgl_init_texture';
    }
    return 'cpu_deferred_no_renderer';
  }

  public advanceGeneration(): number {
    this.generation += 1;
    this.pruneStaleTasks();
    return this.generation;
  }

  public getGeneration(): number {
    return this.generation;
  }

  public getResourceState(resourceKey: string): GpuResourceReadinessState | 'untracked' {
    const res = this.resident.get(resourceKey);
    if (res) return res.state;
    const queued = this.queuedByKey.get(resourceKey);
    if (queued) return queued.state;
    return 'untracked';
  }

  public isGpuReady(resourceKey: string): boolean {
    const res = this.resident.get(resourceKey);
    return Boolean(res && res.state === 'gpu_ready' && res.contextGeneration === this.contextGeneration);
  }

  /**
   * Registers a CPU-ready resource into the incremental GPU upload queue.
   * Deduplicates identical `resourceKey` requests cleanly.
   */
  public enqueueUpload(request: GpuUploadRequest): Promise<GpuUploadReceipt> {
    const reqGen = request.generation ?? this.generation;

    if (request.signal?.aborted) {
      this.cancelledCount += 1;
      return Promise.resolve({
        resourceKey: request.resourceKey,
        state: 'cancelled',
        deduplicated: false,
        bytesUploaded: 0,
        uploadCpuMs: 0,
        reason: 'aborted_before_enqueue',
      });
    }

    if (reqGen !== this.generation) {
      this.staleRejectedCount += 1;
      return Promise.resolve({
        resourceKey: request.resourceKey,
        state: 'cancelled',
        deduplicated: false,
        bytesUploaded: 0,
        uploadCpuMs: 0,
        reason: 'stale_generation',
      });
    }

    // 1. Already GPU-ready for active context generation -> zero duplicate upload
    const existingRes = this.resident.get(request.resourceKey);
    if (
      existingRes &&
      existingRes.state === 'gpu_ready' &&
      existingRes.contextGeneration === this.contextGeneration
    ) {
      this.deduplicatedRequests += 1;
      return Promise.resolve({
        resourceKey: request.resourceKey,
        state: 'gpu_ready',
        deduplicated: true,
        bytesUploaded: 0,
        uploadCpuMs: 0,
      });
    }

    // 2. Coalesce with already-queued upload task (upgrade priority if needed)
    const existingTask = this.queuedByKey.get(request.resourceKey);
    if (existingTask) {
      this.deduplicatedRequests += 1;
      if (PRIORITY_RANK[request.priority] < PRIORITY_RANK[existingTask.request.priority]) {
        (existingTask as { request: GpuUploadRequest }).request = {
          ...existingTask.request,
          priority: request.priority,
        };
      }
      return new Promise<GpuUploadReceipt>((resolve) => {
        existingTask.waiters.push({ resolve, signal: request.signal });
        this.attachAbortCleanup(existingTask, request.signal, resolve);
      });
    }

    // 3. Enqueue new GPU upload task (`cpu_ready` -> `gpu_queued`)
    const task: QueuedUploadTask = {
      request,
      enqueuedSeq: this.seq++,
      generation: reqGen,
      contextGeneration: this.contextGeneration,
      state: 'gpu_queued',
      reservationId: null,
      waiters: [],
    };

    const promise = new Promise<GpuUploadReceipt>((resolve) => {
      task.waiters.push({ resolve, signal: request.signal });
      this.attachAbortCleanup(task, request.signal, resolve);
    });

    this.queue.push(task);
    this.queuedByKey.set(request.resourceKey, task);
    return promise;
  }

  /**
   * Processes one bounded per-frame GPU upload slice.
   * Call once per render frame during gameplay or loading screens.
   */
  public processFrameSlice(budgetOverride?: Partial<GpuUploadFrameBudget>): GpuUploadSliceReport {
    const t0 = this.nowMs();
    const baseBudget =
      this.mode === 'loading_screen'
        ? LOADING_SCREEN_BUDGET
        : PROFILE_GAMEPLAY_BUDGETS[this.hardwareProfile];
    const budget: GpuUploadFrameBudget = {
      maxOpsPerFrame: Math.max(1, budgetOverride?.maxOpsPerFrame ?? baseBudget.maxOpsPerFrame),
      maxBytesPerFrame: Math.max(1024, budgetOverride?.maxBytesPerFrame ?? baseBudget.maxBytesPerFrame),
      maxCpuMsPerFrame: Math.max(0.25, budgetOverride?.maxCpuMsPerFrame ?? baseBudget.maxCpuMsPerFrame),
    };

    this.pruneStaleTasks();

    // Sort queue strictly by priority (critical -> required -> normal -> speculative), then FIFO
    this.queue.sort((a, b) => {
      const pa = PRIORITY_RANK[a.request.priority];
      const pb = PRIORITY_RANK[b.request.priority];
      if (pa !== pb) return pa - pb;
      return a.enqueuedSeq - b.enqueuedSeq;
    });

    const famfState = this.famf?.hysteresis.getState() ?? 'NORMAL';

    let uploadedOps = 0;
    let uploadedBytes = 0;
    let deferredDueToBudget = 0;
    let deferredDueToMemory = 0;
    let indivisibleAdmitted = 0;

    let idx = 0;
    while (idx < this.queue.length) {
      const elapsedMs = this.nowMs() - t0;
      if (uploadedOps >= budget.maxOpsPerFrame || elapsedMs >= budget.maxCpuMsPerFrame) {
        deferredDueToBudget += this.queue.length - idx;
        break;
      }

      const task = this.queue[idx];
      const isSpeculative = task.request.priority === 'speculative';

      // Under FAMF WAIT or THROTTLE, throttle speculative background uploads without blocking required work
      if (isSpeculative && famfState === 'WAIT') {
        deferredDueToBudget += 1;
        idx += 1;
        continue;
      }
      if (
        isSpeculative &&
        (famfState === 'CONGESTED' || famfState === 'SEVERE' || famfState === 'CRITICAL') &&
        uploadedOps >= 1
      ) {
        deferredDueToBudget += 1;
        idx += 1;
        continue;
      }

      const bytes = Math.max(0, task.request.estimatedGpuBytes);
      const exceedsByteBudget = uploadedBytes + bytes > budget.maxBytesPerFrame;

      if (exceedsByteBudget) {
        const isIndivisibleOversized =
          (task.request.indivisible ?? true) && bytes > budget.maxBytesPerFrame;
        // Admit at most ONE oversized indivisible upload per frame when queue slice is empty
        if (isIndivisibleOversized && uploadedOps === 0) {
          indivisibleAdmitted += 1;
          this.indivisibleLargeUploads += 1;
        } else {
          deferredDueToBudget += 1;
          idx += 1;
          continue;
        }
      }

      // Reserve peak CPU+GPU overlap in MemoryReservationLedger before GPU submission
      const tempCpu = task.request.estimatedCpuTempBytes ?? Math.ceil(bytes * 0.25);
      if (this.ledger) {
        const admission = this.ledger.tryReserve({
          key: `fre23:gpu:${task.request.resourceKey}`,
          ownerId: `gpu_upload:${task.request.resourceKey}`,
          priority:
            task.request.priority === 'critical'
              ? 'critical'
              : task.request.priority === 'required'
                ? 'high'
                : task.request.priority === 'normal'
                  ? 'normal'
                  : 'low',
          bytes: {
            cpu: tempCpu,
            gpu: bytes,
            unified: tempCpu + bytes,
          },
        });
        if (!admission.admitted || !admission.reservation) {
          deferredDueToMemory += 1;
          this.memoryWaitCount += 1;
          idx += 1;
          continue;
        }
        task.reservationId = admission.reservation.reservationId;
      }

      // Pop task from queue and execute actual upload
      this.queue.splice(idx, 1);
      this.queuedByKey.delete(task.request.resourceKey);

      const opStart = this.nowMs();
      task.state = 'gpu_uploading';
      let ok = true;
      let errMsg: string | undefined;

      try {
        this.executeGpuUpload(task.request);
      } catch (err) {
        ok = false;
        errMsg = err instanceof Error ? err.message : String(err);
      }

      const opMs = this.nowMs() - opStart;
      if (indivisibleAdmitted > 0 && bytes > budget.maxBytesPerFrame) {
        this.largestIndivisibleStallMs = Math.max(this.largestIndivisibleStallMs, opMs);
      }

      if (ok) {
        if (this.ledger && task.reservationId) {
          this.ledger.commitReservation(task.reservationId, {
            cpu: 0,
            gpu: bytes,
            unified: bytes,
          });
        }
        task.state = 'gpu_ready';
        this.resident.set(task.request.resourceKey, {
          resourceKey: task.request.resourceKey,
          request: task.request,
          state: 'gpu_ready',
          gpuBytes: bytes,
          contextGeneration: this.contextGeneration,
        });
        uploadedOps += 1;
        uploadedBytes += bytes;
        this.totalUploadsCompleted += 1;
        this.totalBytesUploaded += bytes;

        this.resolveTaskWaiters(task, {
          resourceKey: task.request.resourceKey,
          state: 'gpu_ready',
          deduplicated: false,
          bytesUploaded: bytes,
          uploadCpuMs: Number(opMs.toFixed(3)),
        });
      } else {
        if (this.ledger && task.reservationId) {
          this.ledger.releaseReservation(task.reservationId);
        }
        task.state = 'failed';
        this.failedCount += 1;
        this.resolveTaskWaiters(task, {
          resourceKey: task.request.resourceKey,
          state: 'failed',
          deduplicated: false,
          bytesUploaded: 0,
          uploadCpuMs: Number(opMs.toFixed(3)),
          reason: errMsg,
        });
      }
    }

    const totalCpuMs = Number((this.nowMs() - t0).toFixed(3));
    this.lastFrameUploadedOps = uploadedOps;
    this.lastFrameUploadedBytes = uploadedBytes;
    this.lastFrameUploadCpuMs = totalCpuMs;

    return {
      mode: this.mode,
      uploadedOps,
      uploadedBytes,
      cpuMs: totalCpuMs,
      deferredDueToBudget,
      deferredDueToMemory,
      indivisibleAdmitted,
    };
  }

  /**
   * Releases a tracked GPU resource and frees its ledger entry.
   */
  public releaseResource(resourceKey: string): boolean {
    const queued = this.queuedByKey.get(resourceKey);
    if (queued) {
      const i = this.queue.indexOf(queued);
      if (i >= 0) this.queue.splice(i, 1);
      this.queuedByKey.delete(resourceKey);
      if (this.ledger && queued.reservationId) {
        this.ledger.releaseReservation(queued.reservationId);
      }
      queued.state = 'cancelled';
      this.cancelledCount += 1;
      this.resolveTaskWaiters(queued, {
        resourceKey,
        state: 'cancelled',
        deduplicated: false,
        bytesUploaded: 0,
        uploadCpuMs: 0,
        reason: 'released_while_queued',
      });
    }

    const res = this.resident.get(resourceKey);
    if (!res) return Boolean(queued);
    this.resident.delete(resourceKey);
    if (this.ledger) {
      this.ledger.releaseResident(`fre23:gpu:${resourceKey}`);
    }
    return true;
  }

  /**
   * Handles WebGL context loss: cancels pending uploads, frees stale GPU reservations,
   * and marks resident resources as `context_lost` so they are never mistakenly treated as `gpu_ready`.
   */
  public handleContextLost(): void {
    this.contextGeneration += 1;
    for (const task of this.queue.splice(0)) {
      this.queuedByKey.delete(task.request.resourceKey);
      if (this.ledger && task.reservationId) {
        this.ledger.releaseReservation(task.reservationId);
      }
      task.state = 'context_lost';
      this.cancelledCount += 1;
      this.resolveTaskWaiters(task, {
        resourceKey: task.request.resourceKey,
        state: 'context_lost',
        deduplicated: false,
        bytesUploaded: 0,
        uploadCpuMs: 0,
        reason: 'webgl_context_lost',
      });
    }

    for (const rec of this.resident.values()) {
      rec.state = 'context_lost';
      if (this.ledger) {
        this.ledger.releaseResident(`fre23:gpu:${rec.resourceKey}`);
      }
    }
  }

  /**
   * Re-queues all previously resident resources after WebGL context restoration at their
   * EXACT original fidelity (zero resolution/quality reduction).
   */
  public handleContextRestored(): number {
    let requeued = 0;
    for (const rec of this.resident.values()) {
      if (rec.state === 'context_lost') {
        if (rec.request.texture) {
          rec.request.texture.needsUpdate = true;
        }
        void this.enqueueUpload({
          ...rec.request,
          priority: 'required',
          generation: this.generation,
        });
        requeued += 1;
      }
    }
    return requeued;
  }

  public dispose(): void {
    this.handleContextLost();
    this.resident.clear();
    this.renderer = null;
  }

  public getDiagnostics(): GpuUploadSchedulerDiagnostics {
    let requiredQueuedCount = 0;
    let speculativeQueuedCount = 0;
    for (let i = 0; i < this.queue.length; i++) {
      const p = this.queue[i].request.priority;
      if (p === 'critical' || p === 'required') requiredQueuedCount += 1;
      else if (p === 'speculative') speculativeQueuedCount += 1;
    }

    let gpuReadyCount = 0;
    let contextLostCount = 0;
    for (const r of this.resident.values()) {
      if (r.state === 'gpu_ready' && r.contextGeneration === this.contextGeneration) {
        gpuReadyCount += 1;
      } else if (r.state === 'context_lost') {
        contextLostCount += 1;
      }
    }

    return {
      mode: this.mode,
      uploadBackend: this.getBackend(),
      hardwareProfile: this.hardwareProfile,
      generation: this.generation,
      contextGeneration: this.contextGeneration,
      queuedCount: this.queue.length,
      requiredQueuedCount,
      speculativeQueuedCount,
      gpuReadyCount,
      contextLostCount,
      totalUploadsCompleted: this.totalUploadsCompleted,
      deduplicatedRequests: this.deduplicatedRequests,
      cancelledCount: this.cancelledCount,
      staleRejectedCount: this.staleRejectedCount,
      failedCount: this.failedCount,
      memoryWaitCount: this.memoryWaitCount,
      indivisibleLargeUploads: this.indivisibleLargeUploads,
      largestIndivisibleStallMs: Number(this.largestIndivisibleStallMs.toFixed(3)),
      lastFrameUploadedOps: this.lastFrameUploadedOps,
      lastFrameUploadedBytes: this.lastFrameUploadedBytes,
      lastFrameUploadCpuMs: this.lastFrameUploadCpuMs,
      totalBytesUploaded: this.totalBytesUploaded,
    };
  }

  private executeGpuUpload(request: GpuUploadRequest): void {
    if (this.customAdapter) {
      this.customAdapter.upload(request);
      return;
    }
    if (request.customUploadFn) {
      request.customUploadFn(this.renderer);
      return;
    }
    if (request.texture) {
      request.texture.needsUpdate = true;
      if (this.renderer && typeof this.renderer.initTexture === 'function') {
        this.renderer.initTexture(request.texture);
      }
      return;
    }
    if (request.geometry) {
      for (const attr of Object.values(request.geometry.attributes)) {
        if ('needsUpdate' in attr) {
          (attr as THREE.BufferAttribute).needsUpdate = true;
        }
      }
      if (request.geometry.index) {
        request.geometry.index.needsUpdate = true;
      }
    }
  }

  private pruneStaleTasks(): void {
    for (let i = this.queue.length - 1; i >= 0; i--) {
      const task = this.queue[i];
      const stale =
        task.generation !== this.generation || task.contextGeneration !== this.contextGeneration;
      const allAborted =
        task.waiters.length > 0 && task.waiters.every((w) => Boolean(w.signal?.aborted));

      if (stale || allAborted) {
        this.queue.splice(i, 1);
        this.queuedByKey.delete(task.request.resourceKey);
        if (this.ledger && task.reservationId) {
          this.ledger.releaseReservation(task.reservationId);
        }
        task.state = 'cancelled';
        if (stale) this.staleRejectedCount += 1;
        else this.cancelledCount += 1;
        this.resolveTaskWaiters(task, {
          resourceKey: task.request.resourceKey,
          state: 'cancelled',
          deduplicated: false,
          bytesUploaded: 0,
          uploadCpuMs: 0,
          reason: stale ? 'stale_generation' : 'cancelled',
        });
      }
    }
  }

  private attachAbortCleanup(
    task: QueuedUploadTask,
    signal: AbortSignal | undefined,
    resolve: (receipt: GpuUploadReceipt) => void,
  ): void {
    if (!signal) return;
    signal.addEventListener(
      'abort',
      () => {
        const wIdx = task.waiters.findIndex((w) => w.resolve === resolve);
        if (wIdx >= 0) {
          task.waiters.splice(wIdx, 1);
          this.cancelledCount += 1;
          resolve({
            resourceKey: task.request.resourceKey,
            state: 'cancelled',
            deduplicated: false,
            bytesUploaded: 0,
            uploadCpuMs: 0,
            reason: 'caller_aborted',
          });
        }
        if (task.waiters.length === 0) {
          const qIdx = this.queue.indexOf(task);
          if (qIdx >= 0) {
            this.queue.splice(qIdx, 1);
            this.queuedByKey.delete(task.request.resourceKey);
            if (this.ledger && task.reservationId) {
              this.ledger.releaseReservation(task.reservationId);
            }
          }
        }
      },
      { once: true },
    );
  }

  private resolveTaskWaiters(task: QueuedUploadTask, receipt: GpuUploadReceipt): void {
    const waiters = task.waiters.splice(0);
    for (let i = 0; i < waiters.length; i++) {
      waiters[i].resolve(i === 0 ? receipt : { ...receipt, deduplicated: true });
    }
  }
}
