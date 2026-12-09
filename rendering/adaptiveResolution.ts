export interface AdaptiveResolutionOptions {
  enabled?: boolean;
  minScale?: number;
  maxScale?: number;
  initialScale?: number;
  manualScale?: number;
  targetFrameMs?: number;
  stepSize?: number;
  cooldownS?: number;
  windowSize?: number;
}

export interface AdaptiveResolutionMetrics {
  renderScale: number;
  enabled: boolean;
  manualScale: number;
  fps: number;
  medianFrameMs: number;
  p95FrameMs: number;
  sampleCount: number;
  scaleChanges: number;
}

/**
 * Hysteresis-stabilized adaptive resolution controller (Phase 06 §20).
 *
 * - Samples real frame durations into a fixed ring buffer (never touches FixedStepRunner).
 * - Uses upper/lower hysteresis bands + cooldown to prevent render-scale oscillation.
 * - Clamps strictly inside [minScale, maxScale] (default 0.65..1.0).
 * - Supports explicit manual override lock.
 */
export class AdaptiveResolutionController {
  private enabled: boolean;
  private minScale: number;
  private maxScale: number;
  private currentScale: number;
  private manualScale: number;
  private targetFrameMs: number;
  private stepSize: number;
  private cooldownS: number;
  private readonly windowSize: number;

  private readonly samples: number[] = [];
  private sampleHead = 0;
  private cooldownRemainingS = 0;
  private scaleChanges = 0;
  private gameplayActive = true;

  constructor(options?: AdaptiveResolutionOptions) {
    this.minScale = Math.max(0.5, Math.min(1.0, options?.minScale ?? 0.65));
    this.maxScale = Math.max(this.minScale, Math.min(1.0, options?.maxScale ?? 1.0));
    this.enabled = options?.enabled ?? true;
    this.manualScale = this.clampScale(options?.manualScale ?? options?.initialScale ?? 1.0);
    this.currentScale = this.enabled
      ? this.clampScale(options?.initialScale ?? this.maxScale)
      : this.manualScale;
    this.targetFrameMs = Math.max(8, options?.targetFrameMs ?? 20.0); // ~50 FPS comfort ceiling
    this.stepSize = Math.max(0.02, Math.min(0.15, options?.stepSize ?? 0.05));
    this.cooldownS = Math.max(0.25, options?.cooldownS ?? 2.0);
    this.windowSize = Math.max(12, options?.windowSize ?? 45);
  }

  public setGameplayActive(active: boolean): void {
    this.gameplayActive = active;
  }

  public isGameplayActive(): boolean {
    return this.gameplayActive;
  }

  private clampScale(scale: number): number {
    if (!Number.isFinite(scale)) return this.maxScale;
    const clamped = Math.max(this.minScale, Math.min(this.maxScale, scale));
    return Math.round(clamped * 100) / 100;
  }

  public setBounds(minScale: number, maxScale: number, resetToScale?: number): void {
    this.minScale = Math.max(0.5, Math.min(1.0, minScale));
    this.maxScale = Math.max(this.minScale, Math.min(1.0, maxScale));
    this.manualScale = this.clampScale(this.manualScale);
    if (resetToScale !== undefined && this.enabled) {
      this.currentScale = this.clampScale(resetToScale);
    } else {
      this.currentScale = this.clampScale(this.currentScale);
    }
  }

  public setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (!enabled) {
      this.currentScale = this.manualScale;
    } else {
      this.currentScale = this.clampScale(this.currentScale);
    }
  }

  public setManualScale(scale: number): void {
    this.manualScale = Math.max(0.5, Math.min(1.0, Math.round(scale * 100) / 100));
    if (!this.enabled) {
      this.currentScale = this.manualScale;
    }
  }

  public getRenderScale(): number {
    return this.enabled ? this.currentScale : this.manualScale;
  }

  public isEnabled(): boolean {
    return this.enabled;
  }

  /**
   * Records a rendered frame duration (milliseconds) and returns whether
   * the active render scale changed on this sample.
   */
  public recordFrame(frameMs: number): boolean {
    if (!Number.isFinite(frameMs) || frameMs <= 0) return false;
    const clampedMs = Math.min(250, Math.max(1, frameMs));

    if (this.samples.length < this.windowSize) {
      this.samples.push(clampedMs);
    } else {
      this.samples[this.sampleHead] = clampedMs;
      this.sampleHead = (this.sampleHead + 1) % this.windowSize;
    }

    if (!this.enabled) {
      this.currentScale = this.manualScale;
      return false;
    }

    // Do not thrash resolution scale on static menu/results screens
    if (!this.gameplayActive) {
      return false;
    }

    const dtS = clampedMs / 1000;
    if (this.cooldownRemainingS > 0) {
      this.cooldownRemainingS = Math.max(0, this.cooldownRemainingS - dtS);
      return false;
    }

    // Wait for enough samples before scaling to prevent startup spikes from dropping resolution
    if (this.samples.length < Math.min(15, this.windowSize)) {
      return false;
    }

    const { medianFrameMs } = this.computePercentiles();
    const downThreshold = this.targetFrameMs * 1.24; // e.g. > 24.8 ms (< 40 FPS)
    const upThreshold = this.targetFrameMs * 0.84; // e.g. < 16.8 ms (> 59 FPS)

    let nextScale = this.currentScale;
    if (medianFrameMs > downThreshold && this.currentScale > this.minScale) {
      nextScale = this.clampScale(this.currentScale - this.stepSize);
    } else if (medianFrameMs < upThreshold && this.currentScale < this.maxScale) {
      nextScale = this.clampScale(this.currentScale + this.stepSize);
    }

    if (Math.abs(nextScale - this.currentScale) >= 0.005) {
      this.currentScale = nextScale;
      this.cooldownRemainingS = this.cooldownS;
      this.scaleChanges += 1;
      return true;
    }
    return false;
  }

  private computePercentiles(): { medianFrameMs: number; p95FrameMs: number } {
    if (this.samples.length === 0) {
      return { medianFrameMs: 16.67, p95FrameMs: 16.67 };
    }
    const sorted = [...this.samples].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length * 0.5);
    const p95Idx = Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95));
    return {
      medianFrameMs: sorted[mid],
      p95FrameMs: sorted[p95Idx],
    };
  }

  public getMetrics(): AdaptiveResolutionMetrics {
    const { medianFrameMs, p95FrameMs } = this.computePercentiles();
    const fps = medianFrameMs > 0 ? Math.min(240, 1000 / medianFrameMs) : 60;
    return {
      renderScale: this.getRenderScale(),
      enabled: this.enabled,
      manualScale: this.manualScale,
      fps: Number(fps.toFixed(1)),
      medianFrameMs: Number(medianFrameMs.toFixed(2)),
      p95FrameMs: Number(p95FrameMs.toFixed(2)),
      sampleCount: this.samples.length,
      scaleChanges: this.scaleChanges,
    };
  }

  public reset(): void {
    this.samples.length = 0;
    this.sampleHead = 0;
    this.cooldownRemainingS = 0;
  }
}
