import { FIXED_TIMESTEP_S, MAX_FRAME_DELTA_S, MAX_SIM_SUBSTEPS } from './constants';

export interface FixedStepCallbacks {
  shouldSimulate: () => boolean;
  onFixedUpdate: (fixedDt: number) => void;
  onRender: (frameDt: number, interpolationAlpha: number) => void;
  scheduleNextFrame?: (tick: () => void, setHandle: (handle: number) => void) => void;
}

/**
 * Pure fixed-timestep accumulator that can be stepped deterministically in headless tests
 * as well as driven by a single browser RAF / afterDraw loop.
 */
export class FixedStepRunner {
  private accumulator = 0;
  private fixedTickCount = 0;
  private renderFrameCount = 0;
  private running = false;
  private frameHandle = 0;
  private lastTimestampMs = 0;
  private readonly callbacks: FixedStepCallbacks;

  constructor(callbacks: FixedStepCallbacks) {
    this.callbacks = callbacks;
  }

  public isRunning(): boolean {
    return this.running;
  }

  public getFixedTickCount(): number {
    return this.fixedTickCount;
  }

  public getRenderFrameCount(): number {
    return this.renderFrameCount;
  }

  public resetAccumulator(): void {
    this.accumulator = 0;
  }

  /**
   * Advances simulation in exact 60Hz steps and invokes render once per frame.
   * When shouldSimulate() returns false (PAUSED / MENU / background tab), accumulator resets
   * so simulation clock never advances or bursts upon resume.
   */
  public stepFrame(rawFrameDtSeconds: number): { substeps: number; alpha: number } {
    const clampedDt = Math.min(Math.max(rawFrameDtSeconds, 0), MAX_FRAME_DELTA_S);
    let substeps = 0;

    if (this.callbacks.shouldSimulate()) {
      this.accumulator += clampedDt;
      while (this.accumulator >= FIXED_TIMESTEP_S && substeps < MAX_SIM_SUBSTEPS) {
        this.callbacks.onFixedUpdate(FIXED_TIMESTEP_S);
        this.accumulator -= FIXED_TIMESTEP_S;
        this.fixedTickCount += 1;
        substeps += 1;
      }
      // Drop excess remainder if we hit MAX_SIM_SUBSTEPS to prevent spiral of death on low-end GPUs
      if (substeps === MAX_SIM_SUBSTEPS && this.accumulator > FIXED_TIMESTEP_S) {
        this.accumulator = 0;
      }
    } else {
      this.accumulator = 0;
    }

    const alpha = Math.max(0, Math.min(1, this.accumulator / FIXED_TIMESTEP_S));
    this.callbacks.onRender(clampedDt, alpha);
    this.renderFrameCount += 1;
    return { substeps, alpha };
  }

  public start(): void {
    // Guarantee at most ONE active render loop per runner instance
    if (this.running) return;
    this.running = true;
    this.lastTimestampMs = typeof performance !== 'undefined' ? performance.now() : 0;

    const tick = () => {
      if (!this.running) return;
      const now = typeof performance !== 'undefined' ? performance.now() : this.lastTimestampMs + 16.67;
      const rawDt = Math.max(0.0001, (now - this.lastTimestampMs) / 1000);
      this.lastTimestampMs = now;

      this.stepFrame(rawDt);

      if (!this.running) return;
      if (this.callbacks.scheduleNextFrame) {
        this.callbacks.scheduleNextFrame(tick, (id) => {
          this.frameHandle = id;
        });
      } else {
        this.frameHandle = requestAnimationFrame(tick);
      }
    };

    if (this.callbacks.scheduleNextFrame) {
      this.frameHandle = window.setTimeout(tick, 16);
    } else {
      this.frameHandle = requestAnimationFrame(tick);
    }
  }

  public stop(): void {
    if (!this.running) return;
    this.running = false;
    this.accumulator = 0;
    if (typeof cancelAnimationFrame !== 'undefined') {
      cancelAnimationFrame(this.frameHandle);
    }
    if (typeof clearTimeout !== 'undefined') {
      clearTimeout(this.frameHandle);
    }
    this.frameHandle = 0;
  }
}
