import type { GraphicsQualityPreset } from '../rendering/graphicsPresets';
import type { WorldPartitionIndex } from './worldPartition';

export interface PredictivePrefetchConfig {
  /** Time horizon in seconds (`s_future = s0 + v * horizonS`). */
  readonly horizonS: number;
  /** Hard maximum predictive lookahead distance in meters. */
  readonly maxPrefetchDistanceM: number;
  /** Hard maximum speculative cells queued beyond active window. */
  readonly maxPrefetchCells: number;
  /** Minimum absolute longitudinal speed (m/s) required before speculative lookahead activates. */
  readonly minSpeedThresholdMps: number;
  /** Velocity exponential smoothing factor in (0, 1]. */
  readonly velocitySmoothingAlpha: number;
  /** Recompute cadence in milliseconds to avoid per-frame churn. */
  readonly recomputeCadenceMs: number;
  /** Cooldown in milliseconds after direction reversal before scheduling speculative cells in new direction. */
  readonly reversalCooldownMs: number;
  /** Minimum jump in routeS (meters) classified as a teleport (triggers immediate speculative flush). */
  readonly teleportThresholdM: number;
  /** Hysteresis margin in meters before dropping an already-predicted boundary cell. */
  readonly hysteresisMarginM: number;
}

export const DEFAULT_PREDICTIVE_PREFETCH_CONFIG: PredictivePrefetchConfig = {
  horizonS: 6.0,
  maxPrefetchDistanceM: 450,
  maxPrefetchCells: 2,
  minSpeedThresholdMps: 2.0,
  velocitySmoothingAlpha: 0.35,
  recomputeCadenceMs: 250,
  reversalCooldownMs: 600,
  teleportThresholdM: 120,
  hysteresisMarginM: 25,
};

export interface PrefetchCandidate {
  readonly cellId: string;
  readonly chunkIndex: number;
  readonly distanceAheadM: number;
  readonly estimatedTimeToEntryS: number;
  readonly score: number;
}

export interface PrefetchPlanResult {
  readonly mapId: string;
  readonly preset: GraphicsQualityPreset;
  readonly travelDirection: 1 | -1 | 0;
  readonly smoothedVelocityMps: number;
  readonly effectiveMaxCells: number;
  readonly effectiveHorizonM: number;
  readonly suppressedByPressure: boolean;
  readonly teleportDetected: boolean;
  readonly directionReversed: boolean;
  readonly candidates: readonly PrefetchCandidate[];
  readonly desiredPrefetchCellIds: readonly string[];
  readonly cancelCellIds: readonly string[];
}

export interface PredictivePrefetchDiagnostics {
  readonly config: PredictivePrefetchConfig;
  readonly lastMapId: string | null;
  readonly smoothedVelocityMps: number;
  readonly travelDirection: 1 | -1 | 0;
  readonly predictedCellIds: readonly string[];
  readonly effectiveHorizonM: number;
  readonly effectiveMaxCells: number;
  readonly prefetchHitCount: number;
  readonly prefetchMissCount: number;
  readonly prefetchWasteBytes: number;
  readonly cancellationCount: number;
  readonly suppressedByPressureCount: number;
  readonly lastTimeToEntryS: number | null;
  readonly criticalWaitCount: number;
}

/**
 * Deterministic Predictive Prefetcher (FRE-06).
 *
 * - Predicts future route coordinate `sFuture = s0 + v * horizonS` strictly along connected
 *   adjacent cells in the active map.
 * - Never predicts unrelated maps (unless an explicit authored transition exists).
 * - Adapts prefetch distance and cell cap under FAMF memory pressure (`pressure >= 0.70` shrinks,
 *   `>= 0.85` suppresses new speculative loads) while NEVER modifying visual quality preset or active cells.
 * - Cancels obsolete speculative cells immediately on stop, direction reversal, teleport, or map change.
 */
export class PredictivePrefetcher {
  private readonly partition: WorldPartitionIndex;
  private readonly config: PredictivePrefetchConfig;

  private lastMapId: string | null = null;
  private lastRouteS: number | null = null;
  private lastSampleTimeMs: number | null = null;
  private lastPlanTimeMs: number | null = null;
  private smoothedVelocityMps = 0;
  private travelDirection: 1 | -1 | 0 = 0;
  private reversalCooldownUntilMs = 0;

  private currentPredictedCellIds: string[] = [];
  private effectiveHorizonM = 0;
  private effectiveMaxCells: number;
  private lastTimeToEntryS: number | null = null;

  // Diagnostics
  private prefetchHitCount = 0;
  private prefetchMissCount = 0;
  private prefetchWasteBytes = 0;
  private cancellationCount = 0;
  private suppressedByPressureCount = 0;
  private criticalWaitCount = 0;

  constructor(
    partition: WorldPartitionIndex,
    config?: Partial<PredictivePrefetchConfig>,
  ) {
    this.partition = partition;
    this.config = { ...DEFAULT_PREDICTIVE_PREFETCH_CONFIG, ...config };
    this.effectiveMaxCells = this.config.maxPrefetchCells;
  }

  public getConfig(): PredictivePrefetchConfig {
    return { ...this.config };
  }

  public reset(): void {
    this.lastMapId = null;
    this.lastRouteS = null;
    this.lastSampleTimeMs = null;
    this.lastPlanTimeMs = null;
    this.smoothedVelocityMps = 0;
    this.travelDirection = 0;
    this.reversalCooldownUntilMs = 0;
    this.currentPredictedCellIds = [];
    this.effectiveHorizonM = 0;
    this.effectiveMaxCells = this.config.maxPrefetchCells;
    this.lastTimeToEntryS = null;
  }

  /** Records when an active cell entry hit or missed an already-prefetched cell. */
  public recordCellEntryOutcome(cellId: string, wasPrefetchedReady: boolean): void {
    if (wasPrefetchedReady) {
      this.prefetchHitCount += 1;
    } else {
      this.prefetchMissCount += 1;
      this.criticalWaitCount += 1;
    }
    this.currentPredictedCellIds = this.currentPredictedCellIds.filter((id) => id !== cellId);
  }

  public recordCancelledWasteBytes(estimatedBytes: number): void {
    if (Number.isFinite(estimatedBytes) && estimatedBytes > 0) {
      this.prefetchWasteBytes += Math.floor(estimatedBytes);
    }
  }

  /**
   * Computes deterministic predictive prefetch targets and stale cancellations.
   * Accepts an explicit `nowMs` clock for 100% deterministic unit & replay testing.
   */
  public evaluate(params: {
    readonly mapId: string;
    readonly routeS: number;
    readonly velocityMps?: number;
    readonly preset: GraphicsQualityPreset;
    readonly activeCellIds: readonly string[];
    readonly famfPressureRatio: number;
    readonly hasCriticalRequiredPending?: boolean;
    readonly nowMs: number;
    readonly forceRecompute?: boolean;
  }): PrefetchPlanResult {
    const {
      mapId,
      routeS,
      preset,
      activeCellIds,
      famfPressureRatio,
      hasCriticalRequiredPending = false,
      nowMs,
      forceRecompute = false,
    } = params;

    const mapChanged = this.lastMapId !== null && this.lastMapId !== mapId;
    const deltaS = this.lastRouteS !== null ? routeS - this.lastRouteS : 0;
    const teleportDetected =
      mapChanged ||
      (this.lastRouteS !== null && Math.abs(deltaS) >= this.config.teleportThresholdM);

    // Update smoothed velocity deterministically from authoritative simulation velocity or position delta
    let instantVel = 0;
    if (typeof params.velocityMps === 'number' && Number.isFinite(params.velocityMps)) {
      instantVel = params.velocityMps;
    } else if (!teleportDetected && this.lastSampleTimeMs !== null && nowMs > this.lastSampleTimeMs) {
      const dtS = (nowMs - this.lastSampleTimeMs) / 1000;
      if (dtS > 0.001) {
        instantVel = deltaS / dtS;
      }
    }

    if (teleportDetected) {
      this.smoothedVelocityMps = typeof params.velocityMps === 'number' ? params.velocityMps : 0;
    } else {
      const a = this.config.velocitySmoothingAlpha;
      this.smoothedVelocityMps = this.smoothedVelocityMps * (1 - a) + instantVel * a;
    }

    const prevDir = this.travelDirection;
    const nextDir: 1 | -1 | 0 =
      Math.abs(this.smoothedVelocityMps) < this.config.minSpeedThresholdMps
        ? 0
        : this.smoothedVelocityMps > 0
          ? 1
          : -1;

    const directionReversed = prevDir !== 0 && nextDir !== 0 && prevDir !== nextDir;
    if (directionReversed) {
      this.reversalCooldownUntilMs = nowMs + this.config.reversalCooldownMs;
    }

    this.travelDirection = nextDir;
    this.lastMapId = mapId;
    this.lastRouteS = routeS;
    this.lastSampleTimeMs = nowMs;

    // Immediate cancellation on map change, teleport, stop, or direction reversal
    if (mapChanged || teleportDetected || directionReversed || nextDir === 0) {
      const toCancel = [...this.currentPredictedCellIds];
      this.currentPredictedCellIds = [];
      this.effectiveHorizonM = 0;
      this.lastTimeToEntryS = null;
      this.lastPlanTimeMs = nowMs;
      if (toCancel.length > 0) {
        this.cancellationCount += toCancel.length;
      }
      if (mapChanged || directionReversed || nextDir === 0) {
        return {
          mapId,
          preset,
          travelDirection: nextDir,
          smoothedVelocityMps: this.smoothedVelocityMps,
          effectiveMaxCells: 0,
          effectiveHorizonM: 0,
          suppressedByPressure: false,
          teleportDetected,
          directionReversed,
          candidates: [],
          desiredPrefetchCellIds: [],
          cancelCellIds: toCancel,
        };
      }
    }

    // Reversal cooldown prevents oscillation churn
    if (nowMs < this.reversalCooldownUntilMs) {
      return {
        mapId,
        preset,
        travelDirection: nextDir,
        smoothedVelocityMps: this.smoothedVelocityMps,
        effectiveMaxCells: 0,
        effectiveHorizonM: 0,
        suppressedByPressure: false,
        teleportDetected,
        directionReversed,
        candidates: [],
        desiredPrefetchCellIds: [],
        cancelCellIds: [],
      };
    }

    // Fixed cadence check (unless forced, teleported, or first evaluation)
    if (
      !forceRecompute &&
      !teleportDetected &&
      this.lastPlanTimeMs !== null &&
      nowMs - this.lastPlanTimeMs < this.config.recomputeCadenceMs
    ) {
      return {
        mapId,
        preset,
        travelDirection: nextDir,
        smoothedVelocityMps: this.smoothedVelocityMps,
        effectiveMaxCells: this.effectiveMaxCells,
        effectiveHorizonM: this.effectiveHorizonM,
        suppressedByPressure: false,
        teleportDetected,
        directionReversed,
        candidates: [],
        desiredPrefetchCellIds: [...this.currentPredictedCellIds],
        cancelCellIds: [],
      };
    }
    this.lastPlanTimeMs = nowMs;

    // Starvation prevention: yield completely when critical required gameplay resources are pending
    // OR FAMF pressure >= 85% (never modifies visual quality preset!)
    if (hasCriticalRequiredPending || famfPressureRatio >= 0.85) {
      this.suppressedByPressureCount += 1;
      const toCancel = famfPressureRatio >= 0.85 ? [...this.currentPredictedCellIds] : [];
      if (toCancel.length > 0) {
        this.currentPredictedCellIds = [];
        this.cancellationCount += toCancel.length;
      }
      this.effectiveMaxCells = 0;
      this.effectiveHorizonM = 0;
      return {
        mapId,
        preset,
        travelDirection: nextDir,
        smoothedVelocityMps: this.smoothedVelocityMps,
        effectiveMaxCells: 0,
        effectiveHorizonM: 0,
        suppressedByPressure: true,
        teleportDetected,
        directionReversed,
        candidates: [],
        desiredPrefetchCellIds: [...this.currentPredictedCellIds],
        cancelCellIds: toCancel,
      };
    }

    // FAMF pressure-scaled prefetch cap (70–85% halves speculative scope; <70% uses full configured cap)
    const pressureScaledMaxCells =
      famfPressureRatio >= 0.7
        ? Math.max(1, Math.floor(this.config.maxPrefetchCells / 2))
        : this.config.maxPrefetchCells;

    const absSpeed = Math.abs(this.smoothedVelocityMps);
    const horizonM = Math.min(this.config.maxPrefetchDistanceM, absSpeed * this.config.horizonS);
    this.effectiveMaxCells = pressureScaledMaxCells;
    this.effectiveHorizonM = Number(horizonM.toFixed(2));

    const manifest = this.partition.getMap(mapId);
    const anchorCell = this.partition.resolveCellAtRouteS(mapId, routeS);
    if (!manifest || !anchorCell) {
      return {
        mapId,
        preset,
        travelDirection: nextDir,
        smoothedVelocityMps: this.smoothedVelocityMps,
        effectiveMaxCells: 0,
        effectiveHorizonM: 0,
        suppressedByPressure: false,
        teleportDetected,
        directionReversed,
        candidates: [],
        desiredPrefetchCellIds: [],
        cancelCellIds: [],
      };
    }

    const activeSet = new Set(activeCellIds);
    const prevSet = new Set(this.currentPredictedCellIds);
    const candidates: PrefetchCandidate[] = [];

    // Walk strictly along connected adjacent cells in the active map in travel direction
    let cursor = anchorCell;
    for (let step = 0; step < manifest.cells.length && candidates.length < pressureScaledMaxCells; step++) {
      const nextId = nextDir > 0 ? cursor.nextCellId : cursor.prevCellId;
      if (!nextId) break;
      const nextCell = this.partition.getCell(mapId, nextId);
      if (!nextCell) break;
      cursor = nextCell;

      if (activeSet.has(nextCell.cellId)) {
        continue;
      }

      const distAheadM =
        nextDir > 0
          ? Math.max(0, nextCell.startS - routeS)
          : Math.max(0, routeS - nextCell.endS);

      // Apply hysteresis margin if this cell was already being prefetched
      const effectiveLimit = prevSet.has(nextCell.cellId)
        ? horizonM + this.config.hysteresisMarginM
        : horizonM;

      if (distAheadM > effectiveLimit) {
        break;
      }

      const tteS = Number((distAheadM / Math.max(0.1, absSpeed)).toFixed(3));
      candidates.push({
        cellId: nextCell.cellId,
        chunkIndex: nextCell.chunkIndex,
        distanceAheadM: Number(distAheadM.toFixed(2)),
        estimatedTimeToEntryS: tteS,
        score: tteS,
      });
    }

    candidates.sort((a, b) => a.score - b.score || a.chunkIndex - b.chunkIndex);
    const desiredIds = candidates.map((c) => c.cellId);
    const desiredSet = new Set(desiredIds);
    const cancelCellIds = this.currentPredictedCellIds.filter((id) => !desiredSet.has(id));
    if (cancelCellIds.length > 0) {
      this.cancellationCount += cancelCellIds.length;
    }

    this.currentPredictedCellIds = desiredIds;
    this.lastTimeToEntryS = candidates.length > 0 ? candidates[0].estimatedTimeToEntryS : null;

    return {
      mapId,
      preset,
      travelDirection: nextDir,
      smoothedVelocityMps: Number(this.smoothedVelocityMps.toFixed(3)),
      effectiveMaxCells: pressureScaledMaxCells,
      effectiveHorizonM: this.effectiveHorizonM,
      suppressedByPressure: false,
      teleportDetected,
      directionReversed,
      candidates,
      desiredPrefetchCellIds: desiredIds,
      cancelCellIds,
    };
  }

  public getDiagnostics(): PredictivePrefetchDiagnostics {
    return {
      config: this.getConfig(),
      lastMapId: this.lastMapId,
      smoothedVelocityMps: Number(this.smoothedVelocityMps.toFixed(3)),
      travelDirection: this.travelDirection,
      predictedCellIds: [...this.currentPredictedCellIds],
      effectiveHorizonM: this.effectiveHorizonM,
      effectiveMaxCells: this.effectiveMaxCells,
      prefetchHitCount: this.prefetchHitCount,
      prefetchMissCount: this.prefetchMissCount,
      prefetchWasteBytes: this.prefetchWasteBytes,
      cancellationCount: this.cancellationCount,
      suppressedByPressureCount: this.suppressedByPressureCount,
      lastTimeToEntryS: this.lastTimeToEntryS,
      criticalWaitCount: this.criticalWaitCount,
    };
  }
}
