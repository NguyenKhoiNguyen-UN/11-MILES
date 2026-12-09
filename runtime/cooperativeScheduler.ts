import type { HardwareResourceProfileId } from './qualityPolicy';

export type CooperativeBudgetMode = 'gameplay' | 'loading';

export interface CooperativeTaskOptions {
  readonly id: string;
  readonly generation?: number;
  readonly isCleanup?: boolean;
  readonly signal?: AbortSignal;
  /** Optional custom per-slice time budget override (ms). */
  readonly sliceBudgetMs?: number;
}

export interface CooperativeTaskResult<T = void> {
  readonly id: string;
  readonly completed: boolean;
  readonly cancelled: boolean;
  readonly staleGeneration: boolean;
  readonly slicesExecuted: number;
  readonly yieldCount: number;
  readonly totalWorkMs: number;
  readonly value?: T;
}

export interface CooperativeSchedulerStats {
  readonly mode: CooperativeBudgetMode;
  readonly hardwareProfile: HardwareResourceProfileId;
  readonly activeSliceBudgetMs: number;
  readonly activeGeneration: number;
  readonly tasksScheduled: number;
  readonly tasksCompleted: number;
  readonly tasksCancelled: number;
  readonly totalSlicesExecuted: number;
  readonly totalYields: number;
  readonly longTaskCount: number;
  readonly maxSliceMs: number;
  readonly cleanupBypasses: number;
}

const GAMEPLAY_BUDGET_MS_BY_HARDWARE: Record<HardwareResourceProfileId, number> = {
  baseline_low: 2.5,
  mid_tier: 3.5,
  high_tier: 4.5,
};

const LOADING_SCREEN_BUDGET_MS = 8.0;
const LONG_TASK_THRESHOLD_MS = 16.0;

/**
 * Hidden-tab-safe macrotask yield (FRE-24):
 * Prefers `scheduler.postTask` (background), then `MessageChannel`, then `setTimeout(0)`.
 * Deliberately avoids `requestAnimationFrame` so background/hidden tabs never stall.
 */
export function defaultCooperativeYield(): Promise<void> {
  const g = globalThis as unknown as {
    scheduler?: { postTask?: (cb: () => void, opts?: { priority?: string }) => Promise<void> };
    MessageChannel?: typeof MessageChannel;
  };

  if (g.scheduler && typeof g.scheduler.postTask === 'function') {
    return g.scheduler.postTask(() => undefined, { priority: 'user-visible' });
  }

  if (typeof g.MessageChannel === 'function') {
    return new Promise<void>((resolve) => {
      const channel = new g.MessageChannel!();
      channel.port1.onmessage = () => {
        channel.port1.onmessage = null;
        channel.port1.close();
        channel.port2.close();
        resolve();
      };
      channel.port2.postMessage(null);
    });
  }

  return new Promise<void>((resolve) => {
    setTimeout(resolve, 0);
  });
}

/**
 * Cooperative Main-Thread Time-Sliced Scheduler (FRE-24).
 *
 * - Enforces strict per-slice frame budgets (`2.5 / 3.5 / 4.5 ms` in gameplay, `8 ms` in loading).
 * - Yields between work slices using hidden-tab-safe macrotasks (`scheduler.postTask` / `MessageChannel` / `setTimeout(0)`).
 * - Checks cancellation (`AbortSignal`) and scene/context generation at every slice boundary.
 * - Executes cleanup/release tasks without starvation.
 */
export class CooperativeMainThreadScheduler {
  private hardwareProfile: HardwareResourceProfileId;
  private mode: CooperativeBudgetMode = 'gameplay';
  private activeGeneration = 1;
  private readonly nowMs: () => number;
  private readonly yieldFn: () => Promise<void>;

  private tasksScheduled = 0;
  private tasksCompleted = 0;
  private tasksCancelled = 0;
  private totalSlicesExecuted = 0;
  private totalYields = 0;
  private longTaskCount = 0;
  private maxSliceMs = 0;
  private cleanupBypasses = 0;
  private disposed = false;

  constructor(options?: {
    hardwareProfile?: HardwareResourceProfileId;
    mode?: CooperativeBudgetMode;
    nowMs?: () => number;
    yieldFn?: () => Promise<void>;
  }) {
    this.hardwareProfile = options?.hardwareProfile ?? 'baseline_low';
    this.mode = options?.mode ?? 'gameplay';
    this.nowMs =
      options?.nowMs ??
      (() => (typeof performance !== 'undefined' ? performance.now() : Date.now()));
    this.yieldFn = options?.yieldFn ?? defaultCooperativeYield;
  }

  public setMode(mode: CooperativeBudgetMode): void {
    this.mode = mode;
  }

  public getMode(): CooperativeBudgetMode {
    return this.mode;
  }

  public setHardwareProfile(profile: HardwareResourceProfileId): void {
    this.hardwareProfile = profile;
  }

  public getActiveSliceBudgetMs(): number {
    if (this.mode === 'loading') return LOADING_SCREEN_BUDGET_MS;
    return GAMEPLAY_BUDGET_MS_BY_HARDWARE[this.hardwareProfile];
  }

  public getGeneration(): number {
    return this.activeGeneration;
  }

  /**
   * Advances scheduling generation (e.g., scene transition), causing stale tasks to stop cleanly
   * at their next cooperative slice boundary.
   */
  public advanceGeneration(): number {
    this.activeGeneration += 1;
    return this.activeGeneration;
  }

  /**
   * Runs a resumable step function cooperatively within the active time budget per slice.
   * `step()` returns `{ done: false }` to continue or `{ done: true, value }` when finished.
   */
  public async runResumable<T = void>(
    options: CooperativeTaskOptions,
    step: (sliceIndex: number) => { done: boolean; value?: T },
  ): Promise<CooperativeTaskResult<T>> {
    this.tasksScheduled += 1;
    const expectedGen = options.generation;

    if (this.disposed) {
      this.tasksCancelled += 1;
      return {
        id: options.id,
        completed: false,
        cancelled: true,
        staleGeneration: false,
        slicesExecuted: 0,
        yieldCount: 0,
        totalWorkMs: 0,
      };
    }

    // Cleanup/release tasks bypass throttling so memory reclamation never starves
    if (options.isCleanup) {
      this.cleanupBypasses += 1;
      let slices = 0;
      const startAll = this.nowMs();
      let resultValue: T | undefined;
      while (true) {
        slices += 1;
        this.totalSlicesExecuted += 1;
        const out = step(slices - 1);
        if (out.done) {
          resultValue = out.value;
          break;
        }
      }
      const elapsed = Math.max(0, this.nowMs() - startAll);
      this.tasksCompleted += 1;
      return {
        id: options.id,
        completed: true,
        cancelled: false,
        staleGeneration: false,
        slicesExecuted: slices,
        yieldCount: 0,
        totalWorkMs: elapsed,
        value: resultValue,
      };
    }

    let slicesExecuted = 0;
    let yieldCount = 0;
    let totalWorkMs = 0;

    while (true) {
      if (this.disposed || options.signal?.aborted) {
        this.tasksCancelled += 1;
        return {
          id: options.id,
          completed: false,
          cancelled: true,
          staleGeneration: false,
          slicesExecuted,
          yieldCount,
          totalWorkMs,
        };
      }

      if (expectedGen !== undefined && expectedGen !== this.activeGeneration) {
        this.tasksCancelled += 1;
        return {
          id: options.id,
          completed: false,
          cancelled: true,
          staleGeneration: true,
          slicesExecuted,
          yieldCount,
          totalWorkMs,
        };
      }

      const sliceBudgetMs = Math.max(0.5, options.sliceBudgetMs ?? this.getActiveSliceBudgetMs());
      const sliceStart = this.nowMs();

      let done = false;
      let resultValue: T | undefined;

      do {
        if (this.disposed || options.signal?.aborted) {
          this.tasksCancelled += 1;
          return {
            id: options.id,
            completed: false,
            cancelled: true,
            staleGeneration: false,
            slicesExecuted,
            yieldCount,
            totalWorkMs,
          };
        }

        const out = step(slicesExecuted);
        slicesExecuted += 1;
        this.totalSlicesExecuted += 1;
        if (out.done) {
          done = true;
          resultValue = out.value;
          break;
        }
      } while (Math.max(0, this.nowMs() - sliceStart) < sliceBudgetMs);

      const sliceDuration = Math.max(0, this.nowMs() - sliceStart);
      totalWorkMs += sliceDuration;
      if (sliceDuration > this.maxSliceMs) {
        this.maxSliceMs = sliceDuration;
      }
      if (sliceDuration >= LONG_TASK_THRESHOLD_MS) {
        this.longTaskCount += 1;
      }

      if (done) {
        this.tasksCompleted += 1;
        return {
          id: options.id,
          completed: true,
          cancelled: false,
          staleGeneration: false,
          slicesExecuted,
          yieldCount,
          totalWorkMs,
          value: resultValue,
        };
      }

      yieldCount += 1;
      this.totalYields += 1;
      await this.yieldFn();
    }
  }

  /**
   * Convenience wrapper to process an array of items cooperatively across time slices.
   */
  public async processItems<TItem>(
    options: CooperativeTaskOptions,
    items: readonly TItem[],
    processor: (item: TItem, index: number) => void,
  ): Promise<CooperativeTaskResult<number>> {
    let idx = 0;
    return this.runResumable<number>(options, () => {
      if (idx >= items.length) {
        return { done: true, value: idx };
      }
      processor(items[idx], idx);
      idx += 1;
      return idx >= items.length ? { done: true, value: idx } : { done: false };
    });
  }

  public getStats(): CooperativeSchedulerStats {
    return {
      mode: this.mode,
      hardwareProfile: this.hardwareProfile,
      activeSliceBudgetMs: this.getActiveSliceBudgetMs(),
      activeGeneration: this.activeGeneration,
      tasksScheduled: this.tasksScheduled,
      tasksCompleted: this.tasksCompleted,
      tasksCancelled: this.tasksCancelled,
      totalSlicesExecuted: this.totalSlicesExecuted,
      totalYields: this.totalYields,
      longTaskCount: this.longTaskCount,
      maxSliceMs: Number(this.maxSliceMs.toFixed(3)),
      cleanupBypasses: this.cleanupBypasses,
    };
  }

  public dispose(): void {
    this.disposed = true;
    this.activeGeneration += 1;
  }
}
