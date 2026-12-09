export type WatchdogJobStage =
  | 'queued'
  | 'wait_memory'
  | 'wait_credits'
  | 'io'
  | 'decode'
  | 'upload'
  | 'commit'
  | 'cleanup';

export type ErrorClassification =
  | 'transient_timeout'
  | 'transient_network'
  | 'transient_worker_crash'
  | 'permanent_corrupt_data'
  | 'permanent_integrity_mismatch'
  | 'permanent_unsupported_format'
  | 'permanent_incompatible_gpu'
  | 'permanent_source_master_blocked'
  | 'permanent_impossible_allocation';

export interface WatchdogStageTimeouts {
  readonly ioMs: number;
  readonly decodeMs: number;
  readonly uploadMs: number;
  readonly commitMs: number;
  readonly heartbeatTimeoutMs: number;
}

export const DEFAULT_WATCHDOG_STAGE_TIMEOUTS: WatchdogStageTimeouts = Object.freeze({
  ioMs: 20_000,
  decodeMs: 15_000,
  uploadMs: 10_000,
  commitMs: 5_000,
  heartbeatTimeoutMs: 8_000,
});

export interface RetryPolicyDecision {
  readonly shouldRetry: boolean;
  readonly attempt: number;
  readonly maxRetries: number;
  readonly backoffDelayMs: number;
  readonly reason: string;
}

export interface WatchdogTrackedJob {
  readonly jobId: string;
  readonly key: string;
  stage: WatchdogJobStage;
  readonly registeredAtMs: number;
  lastUpdatedAtMs: number;
  lastHeartbeatAtMs: number;
  queueWaitMs: number;
  activeExecutionMs: number;
  intentionalMemoryWaitMs: number;
  stalled: boolean;
  stallReason: string | null;
  readonly onStall?: (jobId: string, reason: string) => void;
}

export interface WatchdogTickReport {
  readonly checkedJobs: number;
  readonly stalledJobs: ReadonlyArray<{ jobId: string; key: string; stage: WatchdogJobStage; reason: string }>;
  readonly memoryWaitPausedCount: number;
}

export interface WatchdogStats {
  readonly activeTrackedJobs: number;
  readonly totalRegistered: number;
  readonly totalCompleted: number;
  readonly totalStallsDetected: number;
  readonly totalHeartbeats: number;
  readonly activeIntervalRunning: boolean;
}

export function isPermanentError(classification: ErrorClassification): boolean {
  return classification.startsWith('permanent_');
}

/**
 * Evaluates bounded exponential backoff + deterministic jitter for retries (FRE-37).
 * Permanent integrity/corruption/incompatibility errors NEVER retry.
 */
export function evaluateRetryPolicy(options: {
  classification: ErrorClassification;
  attempt: number;
  maxRetries?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  jitterSeed?: number;
}): RetryPolicyDecision {
  const maxRetries = Math.max(0, options.maxRetries ?? 3);
  if (isPermanentError(options.classification)) {
    return {
      shouldRetry: false,
      attempt: options.attempt,
      maxRetries,
      backoffDelayMs: 0,
      reason: `Permanent error (${options.classification}) must not be retried.`,
    };
  }

  if (options.attempt >= maxRetries) {
    return {
      shouldRetry: false,
      attempt: options.attempt,
      maxRetries,
      backoffDelayMs: 0,
      reason: `Retry limit (${maxRetries}) exhausted for transient error (${options.classification}).`,
    };
  }

  const base = Math.max(50, options.baseDelayMs ?? 250);
  const cap = Math.max(base, options.maxDelayMs ?? 8000);
  const exp = Math.min(cap, base * Math.pow(2, options.attempt));
  // Deterministic 0..25% jitter
  const seed = options.jitterSeed ?? options.attempt * 97 + 13;
  const jitterFrac = ((Math.abs(Math.sin(seed)) * 10_000) % 1) * 0.25;
  const delay = Math.min(cap, Math.round(exp * (1 + jitterFrac)));

  return {
    shouldRetry: true,
    attempt: options.attempt + 1,
    maxRetries,
    backoffDelayMs: delay,
    reason: `Retry #${options.attempt + 1}/${maxRetries} scheduled after ${delay} ms backoff.`,
  };
}

/**
 * Stage-Aware Job Watchdog (FRE-37).
 *
 * - Separates `queueWaitMs`, `intentionalMemoryWaitMs`, and `activeExecutionMs`.
 * - PAUSES active stall timers while jobs wait intentionally on memory (`wait_memory`)
 *   or downstream backpressure credits (`wait_credits`), preventing false kills under FAMF!
 * - Detects genuine execution stalls and silent heartbeats deterministically.
 */
export class JobWatchdog {
  private readonly timeouts: WatchdogStageTimeouts;
  private readonly nowMs: () => number;
  private readonly jobs = new Map<string, WatchdogTrackedJob>();

  private intervalHandle: ReturnType<typeof setInterval> | null = null;
  private totalRegistered = 0;
  private totalCompleted = 0;
  private totalStallsDetected = 0;
  private totalHeartbeats = 0;

  constructor(options?: {
    timeouts?: Partial<WatchdogStageTimeouts>;
    nowMs?: () => number;
  }) {
    this.timeouts = { ...DEFAULT_WATCHDOG_STAGE_TIMEOUTS, ...options?.timeouts };
    this.nowMs =
      options?.nowMs ??
      (() => (typeof performance !== 'undefined' ? performance.now() : Date.now()));
  }

  public registerJob(
    jobId: string,
    key: string,
    initialStage: WatchdogJobStage = 'queued',
    onStall?: (jobId: string, reason: string) => void,
  ): WatchdogTrackedJob {
    const now = this.nowMs();
    const record: WatchdogTrackedJob = {
      jobId,
      key,
      stage: initialStage,
      registeredAtMs: now,
      lastUpdatedAtMs: now,
      lastHeartbeatAtMs: now,
      queueWaitMs: 0,
      activeExecutionMs: 0,
      intentionalMemoryWaitMs: 0,
      stalled: false,
      stallReason: null,
      onStall,
    };
    this.jobs.set(jobId, record);
    this.totalRegistered += 1;
    return record;
  }

  private accrueElapsed(job: WatchdogTrackedJob, now: number): void {
    const dt = Math.max(0, now - job.lastUpdatedAtMs);
    job.lastUpdatedAtMs = now;
    if (job.stage === 'queued') {
      job.queueWaitMs += dt;
    } else if (job.stage === 'wait_memory' || job.stage === 'wait_credits') {
      job.intentionalMemoryWaitMs += dt;
    } else {
      job.activeExecutionMs += dt;
    }
  }

  public setStage(jobId: string, nextStage: WatchdogJobStage, nowOverrideMs?: number): boolean {
    const job = this.jobs.get(jobId);
    if (!job) return false;
    const now = nowOverrideMs ?? this.nowMs();
    this.accrueElapsed(job, now);
    if (job.stage !== nextStage) {
      job.stage = nextStage;
      job.lastHeartbeatAtMs = now;
      // Reset active stage clock on fresh active stage transition
      if (nextStage === 'io' || nextStage === 'decode' || nextStage === 'upload' || nextStage === 'commit') {
        job.activeExecutionMs = 0;
      }
    }
    return true;
  }

  public heartbeat(jobId: string, nowOverrideMs?: number): boolean {
    const job = this.jobs.get(jobId);
    if (!job) return false;
    const now = nowOverrideMs ?? this.nowMs();
    this.accrueElapsed(job, now);
    job.lastHeartbeatAtMs = now;
    this.totalHeartbeats += 1;
    return true;
  }

  public completeJob(jobId: string): boolean {
    const existed = this.jobs.delete(jobId);
    if (existed) this.totalCompleted += 1;
    return existed;
  }

  public getJob(jobId: string): WatchdogTrackedJob | undefined {
    return this.jobs.get(jobId);
  }

  private getStageTimeoutMs(stage: WatchdogJobStage): number {
    switch (stage) {
      case 'io':
        return this.timeouts.ioMs;
      case 'decode':
        return this.timeouts.decodeMs;
      case 'upload':
        return this.timeouts.uploadMs;
      case 'commit':
        return this.timeouts.commitMs;
      default:
        return Number.POSITIVE_INFINITY;
    }
  }

  /**
   * Evaluates all tracked jobs at `nowOverrideMs` (or current clock) and flags genuine stalls.
   */
  public tick(nowOverrideMs?: number): WatchdogTickReport {
    const now = nowOverrideMs ?? this.nowMs();
    const stalledJobs: Array<{ jobId: string; key: string; stage: WatchdogJobStage; reason: string }> = [];
    let memoryWaitPausedCount = 0;

    for (const job of this.jobs.values()) {
      this.accrueElapsed(job, now);
      if (job.stalled) continue;

      // Intentional memory/credit wait pauses stall detection completely (FRE-37)
      if (job.stage === 'wait_memory' || job.stage === 'wait_credits' || job.stage === 'queued' || job.stage === 'cleanup') {
        if (job.stage === 'wait_memory' || job.stage === 'wait_credits') {
          memoryWaitPausedCount += 1;
        }
        continue;
      }

      const stageLimit = this.getStageTimeoutMs(job.stage);
      const silenceMs = Math.max(0, now - job.lastHeartbeatAtMs);

      let reason: string | null = null;
      if (job.activeExecutionMs > stageLimit) {
        reason = `Stage "${job.stage}" exceeded active execution deadline (${Math.round(job.activeExecutionMs)}ms > ${stageLimit}ms).`;
      } else if (silenceMs > this.timeouts.heartbeatTimeoutMs) {
        reason = `Stage "${job.stage}" silent for ${Math.round(silenceMs)}ms without heartbeat (limit ${this.timeouts.heartbeatTimeoutMs}ms).`;
      }

      if (reason) {
        job.stalled = true;
        job.stallReason = reason;
        this.totalStallsDetected += 1;
        stalledJobs.push({ jobId: job.jobId, key: job.key, stage: job.stage, reason });
        try {
          job.onStall?.(job.jobId, reason);
        } catch {
          // Keep watchdog resilient even if stall handler throws
        }
      }
    }

    return {
      checkedJobs: this.jobs.size,
      stalledJobs,
      memoryWaitPausedCount,
    };
  }

  public startInterval(intervalMs = 1000): void {
    if (this.intervalHandle !== null) return;
    this.intervalHandle = setInterval(() => {
      this.tick();
    }, Math.max(100, intervalMs));
  }

  public stopInterval(): void {
    if (this.intervalHandle !== null) {
      clearInterval(this.intervalHandle);
      this.intervalHandle = null;
    }
  }

  public getStats(): WatchdogStats {
    return {
      activeTrackedJobs: this.jobs.size,
      totalRegistered: this.totalRegistered,
      totalCompleted: this.totalCompleted,
      totalStallsDetected: this.totalStallsDetected,
      totalHeartbeats: this.totalHeartbeats,
      activeIntervalRunning: this.intervalHandle !== null,
    };
  }

  public dispose(): void {
    this.stopInterval();
    this.jobs.clear();
  }
}

export type DeadlockWaitReason =
  | 'none'
  | 'dependency'
  | 'credit'
  | 'memory'
  | 'io'
  | 'worker'
  | 'upload';

export interface TrackedJobWaitState {
  readonly jobId: string;
  readonly key: string;
  readonly waitReason: DeadlockWaitReason;
  readonly waitingOnIds: readonly string[];
  readonly reservedBytes: number;
  readonly requestedBytes: number;
  readonly isPrefetch: boolean;
  readonly waitingSinceMs: number;
}

export type DeadlockStatus =
  | 'HEALTHY'
  | 'INTENTIONAL_THROTTLE_PROGRESSING'
  | 'DEPENDENCY_CYCLE_DEADLOCK'
  | 'MEMORY_STARVATION_DEADLOCK';

export type DeadlockRecoveryActionKind =
  | 'DRAIN_RESERVED'
  | 'DISPATCH_FEASIBLE_SMALL_JOB'
  | 'EVICT_IDLE_LRU'
  | 'CANCEL_SPECULATIVE_PREFETCH'
  | 'BREAK_DEPENDENCY_CYCLE'
  | 'REPORT_BLOCKED_INFEASIBLE';

export interface DeadlockRecoveryAction {
  readonly kind: DeadlockRecoveryActionKind;
  readonly targetJobIds: readonly string[];
  readonly detail: string;
}

export interface DeadlockEvaluationReport {
  readonly status: DeadlockStatus;
  readonly cycles: ReadonlyArray<readonly string[]>;
  readonly waitingJobsCount: number;
  readonly activeReservedJobsCount: number;
  readonly feasibleWaitingJobIds: readonly string[];
  readonly actions: readonly DeadlockRecoveryAction[];
  readonly summary: string;
}

/**
 * Wait-For Graph Deadlock Detector & Ordered Recovery Planner (FRE-34).
 *
 * - Distinguishes intentional FAMF throttling & active reserved progress from true deadlock.
 * - Detects directed dependency/credit cycles via deterministic DFS.
 * - Emits ordered recovery plan:
 *   1. Drain active reserved jobs
 *   2. Dispatch smaller feasible waiting job (breaks head-of-line blocking)
 *   3. Evict zero-ref LRU cache & cancel speculative prefetch
 *   4. Report structured `REPORT_BLOCKED_INFEASIBLE` when nothing can fit.
 */
export class DeadlockDetector {
  private readonly jobs = new Map<string, TrackedJobWaitState>();
  private readonly nowMs: () => number;
  private readonly stallThresholdMs: number;

  private evaluationsRun = 0;
  private deadlocksDetected = 0;

  constructor(options?: { stallThresholdMs?: number; nowMs?: () => number }) {
    this.stallThresholdMs = Math.max(250, options?.stallThresholdMs ?? 3000);
    this.nowMs =
      options?.nowMs ??
      (() => (typeof performance !== 'undefined' ? performance.now() : Date.now()));
  }

  public updateJob(state: Omit<TrackedJobWaitState, 'waitingSinceMs'> & { waitingSinceMs?: number }): void {
    const existing = this.jobs.get(state.jobId);
    const waitingSinceMs =
      state.waitingSinceMs ??
      (existing && existing.waitReason === state.waitReason ? existing.waitingSinceMs : this.nowMs());

    this.jobs.set(state.jobId, {
      ...state,
      waitingSinceMs,
    });
  }

  public removeJob(jobId: string): void {
    this.jobs.delete(jobId);
  }

  public clear(): void {
    this.jobs.clear();
  }

  /**
   * Detects directed wait-for cycles across all tracked jobs.
   */
  public detectCycles(): ReadonlyArray<readonly string[]> {
    const visit = new Map<string, 0 | 1 | 2>();
    const cycles: string[][] = [];

    const dfs = (id: string, stack: string[]): void => {
      visit.set(id, 1);
      const node = this.jobs.get(id);
      if (node) {
        for (const depId of node.waitingOnIds) {
          if (!this.jobs.has(depId)) continue;
          const st = visit.get(depId) ?? 0;
          if (st === 1) {
            const idx = stack.indexOf(depId);
            cycles.push([...stack.slice(Math.max(0, idx)), depId]);
          } else if (st === 0) {
            dfs(depId, [...stack, depId]);
          }
        }
      }
      visit.set(id, 2);
    };

    for (const id of Array.from(this.jobs.keys()).sort()) {
      if ((visit.get(id) ?? 0) === 0) {
        dfs(id, [id]);
      }
    }
    return cycles;
  }

  /**
   * Evaluates system liveness and generates an ordered recovery plan if deadlocked.
   */
  public evaluate(
    context: {
      availableMemoryBytes: number;
      evictableIdleBytes: number;
      totalMemoryLimitBytes: number;
    },
    nowOverrideMs?: number,
  ): DeadlockEvaluationReport {
    this.evaluationsRun += 1;
    const now = nowOverrideMs ?? this.nowMs();
    const cycles = this.detectCycles();

    const waitingJobs: TrackedJobWaitState[] = [];
    const activeReservedJobs: TrackedJobWaitState[] = [];

    for (const job of this.jobs.values()) {
      if (job.waitReason === 'none' || job.reservedBytes > 0) {
        if (job.reservedBytes > 0 && job.waitReason !== 'dependency') {
          activeReservedJobs.push(job);
        }
      }
      if (job.waitReason !== 'none') {
        waitingJobs.push(job);
      }
    }

    // 1. Dependency/credit cycle is an immediate true deadlock
    if (cycles.length > 0) {
      this.deadlocksDetected += 1;
      const cycleNodes = Array.from(new Set(cycles.flat()));
      return {
        status: 'DEPENDENCY_CYCLE_DEADLOCK',
        cycles,
        waitingJobsCount: waitingJobs.length,
        activeReservedJobsCount: activeReservedJobs.length,
        feasibleWaitingJobIds: [],
        actions: [
          {
            kind: 'BREAK_DEPENDENCY_CYCLE',
            targetJobIds: cycleNodes,
            detail: `Detected ${cycles.length} wait-for cycle(s): ${cycles.map((c) => c.join(' -> ')).join('; ')}.`,
          },
        ],
        summary: `Dependency/credit wait-for cycle detected involving ${cycleNodes.length} job(s).`,
      };
    }

    if (waitingJobs.length === 0) {
      return {
        status: 'HEALTHY',
        cycles: [],
        waitingJobsCount: 0,
        activeReservedJobsCount: activeReservedJobs.length,
        feasibleWaitingJobIds: [],
        actions: [],
        summary: 'No blocked jobs detected.',
      };
    }

    // 2. If active reserved jobs are making progress, this is intentional FAMF throttling, NOT deadlock
    if (activeReservedJobs.length > 0) {
      return {
        status: 'INTENTIONAL_THROTTLE_PROGRESSING',
        cycles: [],
        waitingJobsCount: waitingJobs.length,
        activeReservedJobsCount: activeReservedJobs.length,
        feasibleWaitingJobIds: [],
        actions: [
          {
            kind: 'DRAIN_RESERVED',
            targetJobIds: activeReservedJobs.map((j) => j.jobId),
            detail: `${activeReservedJobs.length} active reserved job(s) are draining under FAMF throttling.`,
          },
        ],
        summary: 'Intentional memory/credit throttling with active reserved work in flight.',
      };
    }

    // 3. Check for waiting jobs stuck past threshold with zero active progress
    const memoryWaiting = waitingJobs.filter((j) => j.waitReason === 'memory');
    const longBlocked = memoryWaiting.filter((j) => now - j.waitingSinceMs >= this.stallThresholdMs);
    if (longBlocked.length === 0) {
      return {
        status: 'INTENTIONAL_THROTTLE_PROGRESSING',
        cycles: [],
        waitingJobsCount: waitingJobs.length,
        activeReservedJobsCount: 0,
        feasibleWaitingJobIds: [],
        actions: [],
        summary: 'Waiting jobs have not exceeded deadlock stall threshold.',
      };
    }

    this.deadlocksDetected += 1;
    const actions: DeadlockRecoveryAction[] = [];

    // Recovery step 1: Find smaller feasible waiting jobs to break head-of-line blocking
    const feasibleJobs = memoryWaiting
      .filter((j) => j.requestedBytes <= context.availableMemoryBytes)
      .sort((a, b) => a.requestedBytes - b.requestedBytes);
    if (feasibleJobs.length > 0) {
      actions.push({
        kind: 'DISPATCH_FEASIBLE_SMALL_JOB',
        targetJobIds: feasibleJobs.map((j) => j.jobId),
        detail: `${feasibleJobs.length} smaller job(s) fit in ${context.availableMemoryBytes} available bytes; bypass head-of-line blocker.`,
      });
    }

    // Recovery step 2: Evict idle LRU cache if evictable bytes exist
    if (context.evictableIdleBytes > 0) {
      actions.push({
        kind: 'EVICT_IDLE_LRU',
        targetJobIds: [],
        detail: `Evict up to ${context.evictableIdleBytes} idle LRU bytes to unlock blocked memory waiters.`,
      });
    }

    // Recovery step 3: Cancel speculative prefetch jobs
    const prefetchWaiters = memoryWaiting.filter((j) => j.isPrefetch);
    if (prefetchWaiters.length > 0) {
      actions.push({
        kind: 'CANCEL_SPECULATIVE_PREFETCH',
        targetJobIds: prefetchWaiters.map((j) => j.jobId),
        detail: `Cancel ${prefetchWaiters.length} speculative prefetch waiter(s).`,
      });
    }

    // Recovery step 4: Structured infeasible report for jobs that exceed even max reclaimable space
    const maxPotentialBytes = context.availableMemoryBytes + context.evictableIdleBytes;
    const infeasible = memoryWaiting.filter(
      (j) => j.requestedBytes > maxPotentialBytes || j.requestedBytes > context.totalMemoryLimitBytes,
    );
    if (infeasible.length > 0 && actions.length === 0) {
      actions.push({
        kind: 'REPORT_BLOCKED_INFEASIBLE',
        targetJobIds: infeasible.map((j) => j.jobId),
        detail: `${infeasible.length} job(s) cannot fit even after full idle eviction (${maxPotentialBytes} bytes available).`,
      });
    } else if (infeasible.length > 0) {
      actions.push({
        kind: 'REPORT_BLOCKED_INFEASIBLE',
        targetJobIds: infeasible.map((j) => j.jobId),
        detail: `${infeasible.length} job(s) exceed maximum reclaimable headroom (${maxPotentialBytes} bytes).`,
      });
    }

    return {
      status: 'MEMORY_STARVATION_DEADLOCK',
      cycles: [],
      waitingJobsCount: waitingJobs.length,
      activeReservedJobsCount: 0,
      feasibleWaitingJobIds: feasibleJobs.map((j) => j.jobId),
      actions,
      summary: `Memory starvation deadlock across ${longBlocked.length} job(s); generated ${actions.length} recovery action(s).`,
    };
  }

  public getStats(): {
    trackedJobs: number;
    evaluationsRun: number;
    deadlocksDetected: number;
  } {
    return {
      trackedJobs: this.jobs.size,
      evaluationsRun: this.evaluationsRun,
      deadlocksDetected: this.deadlocksDetected,
    };
  }
}
