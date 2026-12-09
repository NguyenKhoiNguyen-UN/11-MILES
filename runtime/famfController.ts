import type { HardwareResourceProfileId } from './qualityPolicy';

export type FamfPressureState =
  | 'NORMAL'
  | 'MODERATE'
  | 'CONGESTED'
  | 'SEVERE'
  | 'CRITICAL'
  | 'WAIT';

export type FamfLane = 'io' | 'decode' | 'upload';

export interface PressureHysteresisConfig {
  readonly ewmaAlpha: number;
  readonly minDwellMs: number;
  readonly postErrorCooldownMs: number;
  readonly enterThresholds: Readonly<Record<Exclude<FamfPressureState, 'NORMAL'>, number>>;
  readonly exitThresholds: Readonly<Record<Exclude<FamfPressureState, 'NORMAL'>, number>>;
}

export const DEFAULT_PRESSURE_HYSTERESIS_CONFIG: PressureHysteresisConfig = Object.freeze({
  ewmaAlpha: 0.35,
  minDwellMs: 1000,
  postErrorCooldownMs: 1500,
  enterThresholds: Object.freeze({
    MODERATE: 0.5,
    CONGESTED: 0.7,
    SEVERE: 0.85,
    CRITICAL: 0.95,
    WAIT: 1.0,
  }),
  exitThresholds: Object.freeze({
    MODERATE: 0.42,
    CONGESTED: 0.62,
    SEVERE: 0.78,
    CRITICAL: 0.9,
    WAIT: 0.96,
  }),
});

const STATE_ORDER: readonly FamfPressureState[] = [
  'NORMAL',
  'MODERATE',
  'CONGESTED',
  'SEVERE',
  'CRITICAL',
  'WAIT',
];

function stateRank(state: FamfPressureState): number {
  return STATE_ORDER.indexOf(state);
}

/**
 * Memory Pressure Hysteresis Controller (FRE-33).
 *
 * - Strictly separate from geometry LOD distance hysteresis.
 * - Uses raw instantaneous utilization for safety escalation (immediate upward transition)
 *   and EWMA-smoothed signal + minimum dwell time + post-error cooldown for downward recovery
 *   so boundary oscillation (e.g. 69% <-> 71%) never thrashes state.
 */
export class PressureHysteresisController {
  private readonly config: PressureHysteresisConfig;
  private readonly nowMs: () => number;

  private state: FamfPressureState = 'NORMAL';
  private ewmaSignal = 0;
  private lastRawSignal = 0;
  private hasSample = false;
  private stateEnteredAtMs: number;
  private cooldownUntilMs = 0;
  private transitionCount = 0;

  constructor(options?: {
    config?: Partial<PressureHysteresisConfig>;
    nowMs?: () => number;
  }) {
    this.config = {
      ...DEFAULT_PRESSURE_HYSTERESIS_CONFIG,
      ...options?.config,
      enterThresholds: {
        ...DEFAULT_PRESSURE_HYSTERESIS_CONFIG.enterThresholds,
        ...options?.config?.enterThresholds,
      },
      exitThresholds: {
        ...DEFAULT_PRESSURE_HYSTERESIS_CONFIG.exitThresholds,
        ...options?.config?.exitThresholds,
      },
    };
    this.nowMs =
      options?.nowMs ??
      (() => (typeof performance !== 'undefined' ? performance.now() : Date.now()));
    this.stateEnteredAtMs = this.nowMs();
  }

  public getState(): FamfPressureState {
    return this.state;
  }

  public getEwmaSignal(): number {
    return this.ewmaSignal;
  }

  public getLastRawSignal(): number {
    return this.lastRawSignal;
  }

  public getTransitionCount(): number {
    return this.transitionCount;
  }

  public recordErrorEvent(nowOverrideMs?: number): void {
    const now = nowOverrideMs ?? this.nowMs();
    this.cooldownUntilMs = Math.max(this.cooldownUntilMs, now + this.config.postErrorCooldownMs);
  }

  private targetUpwardState(rawUtilization: number): FamfPressureState {
    const t = this.config.enterThresholds;
    if (rawUtilization >= t.WAIT) return 'WAIT';
    if (rawUtilization >= t.CRITICAL) return 'CRITICAL';
    if (rawUtilization >= t.SEVERE) return 'SEVERE';
    if (rawUtilization >= t.CONGESTED) return 'CONGESTED';
    if (rawUtilization >= t.MODERATE) return 'MODERATE';
    return 'NORMAL';
  }

  public update(rawUtilization: number, nowOverrideMs?: number): FamfPressureState {
    const now = nowOverrideMs ?? this.nowMs();
    if (typeof rawUtilization !== 'number' || !Number.isFinite(rawUtilization)) {
      return this.state;
    }

    const clamped = Math.max(0, Math.min(2.0, rawUtilization));
    this.lastRawSignal = clamped;
    this.ewmaSignal = this.hasSample
      ? this.config.ewmaAlpha * clamped + (1 - this.config.ewmaAlpha) * this.ewmaSignal
      : clamped;
    this.hasSample = true;

    // 1. Safety upward escalation is immediate based on raw utilization
    const upwardTarget = this.targetUpwardState(clamped);
    if (stateRank(upwardTarget) > stateRank(this.state)) {
      this.state = upwardTarget;
      this.stateEnteredAtMs = now;
      this.transitionCount += 1;
      return this.state;
    }

    // 2. Downward relaxation requires dwell time + cooldown + BOTH raw & EWMA below exit threshold
    if (this.state === 'NORMAL') {
      return this.state;
    }

    const elapsedDwell = Math.max(0, now - this.stateEnteredAtMs);
    if (elapsedDwell < this.config.minDwellMs || now < this.cooldownUntilMs) {
      return this.state;
    }

    const exitThreshold = this.config.exitThresholds[this.state];
    const effectiveRelaxSignal = Math.max(clamped, this.ewmaSignal);
    if (effectiveRelaxSignal < exitThreshold) {
      const prevIndex = Math.max(0, stateRank(this.state) - 1);
      this.state = STATE_ORDER[prevIndex];
      this.stateEnteredAtMs = now;
      this.transitionCount += 1;
    }

    return this.state;
  }

  public reset(nowOverrideMs?: number): void {
    const now = nowOverrideMs ?? this.nowMs();
    this.state = 'NORMAL';
    this.ewmaSignal = 0;
    this.lastRawSignal = 0;
    this.hasSample = false;
    this.stateEnteredAtMs = now;
    this.cooldownUntilMs = 0;
    this.transitionCount = 0;
  }
}

export interface AimdConfig {
  readonly minRate: number;
  readonly maxRate: number;
  readonly initialRate: number;
  readonly additiveStep: number;
  readonly multiplicativeFactor: number;
  readonly cadenceMs: number;
  readonly decreaseCooldownMs: number;
  readonly frameTimeSoftLimitMs: number;
}

export const DEFAULT_AIMD_CONFIG: AimdConfig = Object.freeze({
  minRate: 0.08,
  maxRate: 1.0,
  initialRate: 0.75,
  additiveStep: 0.08,
  multiplicativeFactor: 0.5,
  cadenceMs: 250,
  decreaseCooldownMs: 500,
  frameTimeSoftLimitMs: 22,
});

/**
 * AIMD Flow Controller (FRE-29).
 *
 * - Controls normalized admission/refill rate `r` in `[minRate, maxRate]` (0 only in WAIT state).
 * - Additive increase happens ONLY during healthy cadence ticks with actual progress.
 * - Multiplicative decrease halves rate with a cooldown guard against duplicate burst signals.
 * - Frame-time spikes slow background prefetch only — NEVER triggers visual quality downgrades.
 */
export class AimdFlowController {
  private readonly config: AimdConfig;
  private readonly nowMs: () => number;

  private rate: number;
  private lastTickMs: number;
  private lastDecreaseMs = -Infinity;
  private increaseCount = 0;
  private decreaseCount = 0;
  private frameTimeBackgroundFactor = 1.0;

  constructor(options?: { config?: Partial<AimdConfig>; nowMs?: () => number }) {
    this.config = { ...DEFAULT_AIMD_CONFIG, ...options?.config };
    this.nowMs =
      options?.nowMs ??
      (() => (typeof performance !== 'undefined' ? performance.now() : Date.now()));
    this.rate = this.clampRate(this.config.initialRate);
    this.lastTickMs = this.nowMs();
  }

  private clampRate(value: number): number {
    return Math.max(this.config.minRate, Math.min(this.config.maxRate, value));
  }

  public getRate(pressureState?: FamfPressureState): number {
    if (pressureState === 'WAIT') return 0;
    if (pressureState === 'CRITICAL') {
      return Math.min(this.rate, this.config.minRate);
    }
    return this.rate;
  }

  public getBackgroundPrefetchMultiplier(): number {
    return this.frameTimeBackgroundFactor;
  }

  public getStats(): {
    rate: number;
    increaseCount: number;
    decreaseCount: number;
    frameTimeBackgroundFactor: number;
  } {
    return {
      rate: Number(this.rate.toFixed(4)),
      increaseCount: this.increaseCount,
      decreaseCount: this.decreaseCount,
      frameTimeBackgroundFactor: Number(this.frameTimeBackgroundFactor.toFixed(3)),
    };
  }

  /**
   * Records frame time for pacing background prefetch ONLY (never alters visual quality).
   */
  public recordFrameTimeMs(frameTimeMs: number): void {
    if (!Number.isFinite(frameTimeMs) || frameTimeMs <= 0) return;
    if (frameTimeMs > this.config.frameTimeSoftLimitMs) {
      this.frameTimeBackgroundFactor = Math.max(0.25, this.frameTimeBackgroundFactor * 0.75);
    } else {
      this.frameTimeBackgroundFactor = Math.min(1.0, this.frameTimeBackgroundFactor + 0.05);
    }
  }

  /**
   * Triggers a multiplicative decrease on congestion/backpressure/memory-wait/worker-error.
   */
  public onCongestionSignal(nowOverrideMs?: number): number {
    const now = nowOverrideMs ?? this.nowMs();
    if (now - this.lastDecreaseMs < this.config.decreaseCooldownMs) {
      return this.rate;
    }
    this.rate = this.clampRate(this.rate * this.config.multiplicativeFactor);
    this.lastDecreaseMs = now;
    this.lastTickMs = now;
    this.decreaseCount += 1;
    return this.rate;
  }

  /**
   * Evaluates one AIMD cadence update.
   */
  public tick(
    input: {
      pressureState: FamfPressureState;
      madeProgress: boolean;
      backpressurePaused?: boolean;
    },
    nowOverrideMs?: number,
  ): number {
    const now = nowOverrideMs ?? this.nowMs();

    if (
      input.backpressurePaused ||
      input.pressureState === 'SEVERE' ||
      input.pressureState === 'CRITICAL' ||
      input.pressureState === 'WAIT'
    ) {
      return this.onCongestionSignal(now);
    }

    if (now - this.lastTickMs < this.config.cadenceMs) {
      return this.rate;
    }
    this.lastTickMs = now;

    if (input.pressureState === 'NORMAL' && input.madeProgress) {
      const next = this.clampRate(this.rate + this.config.additiveStep);
      if (next > this.rate) {
        this.rate = next;
        this.increaseCount += 1;
      }
    }

    return this.rate;
  }

  public reset(nowOverrideMs?: number): void {
    const now = nowOverrideMs ?? this.nowMs();
    this.rate = this.clampRate(this.config.initialRate);
    this.lastTickMs = now;
    this.lastDecreaseMs = -Infinity;
    this.increaseCount = 0;
    this.decreaseCount = 0;
    this.frameTimeBackgroundFactor = 1.0;
  }
}

export interface TokenBucketConsumeResult {
  readonly allowed: boolean;
  readonly bypassed: boolean;
  readonly oversizedExclusive: boolean;
  readonly remainingTokens: number;
  readonly waitEstimateMs: number;
}

/**
 * Monotonic Token Bucket for lane-scoped rate/burst control (FRE-30).
 *
 * - Backward-clock safe (`Math.max(0, now - lastRefillMs)`).
 * - Unconditional cleanup bypass (`isCleanup: true`).
 * - Oversized single-item exclusive dispatch when bucket is full so large valid assets never starve.
 * - Supports cancellation refund for unstarted work.
 */
export class LaneTokenBucket {
  public readonly lane: FamfLane;
  private capacity: number;
  private baseRefillPerSec: number;
  private tokens: number;
  private lastRefillMs: number;
  private readonly nowMs: () => number;

  private consumedCount = 0;
  private deniedCount = 0;
  private refundedTokens = 0;
  private oversizedDispatches = 0;

  constructor(options: {
    lane: FamfLane;
    capacity: number;
    refillPerSec: number;
    initialTokens?: number;
    nowMs?: () => number;
  }) {
    this.lane = options.lane;
    this.capacity = Math.max(1, options.capacity);
    this.baseRefillPerSec = Math.max(0.01, options.refillPerSec);
    this.tokens = Math.max(0, Math.min(this.capacity, options.initialTokens ?? this.capacity));
    this.nowMs =
      options.nowMs ??
      (() => (typeof performance !== 'undefined' ? performance.now() : Date.now()));
    this.lastRefillMs = this.nowMs();
  }

  public refill(rateMultiplier = 1.0, nowOverrideMs?: number): number {
    const now = nowOverrideMs ?? this.nowMs();
    const dtMs = Math.max(0, now - this.lastRefillMs);
    this.lastRefillMs = now;

    if (dtMs > 0 && rateMultiplier > 0) {
      const added = (dtMs / 1000) * this.baseRefillPerSec * rateMultiplier;
      this.tokens = Math.min(this.capacity, this.tokens + added);
    }
    return this.tokens;
  }

  public tryConsume(
    cost: number,
    options?: {
      rateMultiplier?: number;
      isCleanup?: boolean;
      allowOversizedExclusive?: boolean;
      nowMs?: number;
    },
  ): TokenBucketConsumeResult {
    const safeCost = Math.max(0, Number.isFinite(cost) ? cost : 0);
    this.refill(options?.rateMultiplier ?? 1.0, options?.nowMs);

    // Unconditional cleanup/commit bypass (FRE-30)
    if (options?.isCleanup) {
      return {
        allowed: true,
        bypassed: true,
        oversizedExclusive: false,
        remainingTokens: this.tokens,
        waitEstimateMs: 0,
      };
    }

    if (safeCost === 0) {
      return {
        allowed: true,
        bypassed: false,
        oversizedExclusive: false,
        remainingTokens: this.tokens,
        waitEstimateMs: 0,
      };
    }

    // Oversized single job exclusive dispatch when bucket is full (prevents permanent starvation)
    if (safeCost > this.capacity) {
      const allowOversized = options?.allowOversizedExclusive ?? true;
      if (allowOversized && this.tokens >= this.capacity - 1e-6) {
        this.tokens = 0;
        this.consumedCount += 1;
        this.oversizedDispatches += 1;
        return {
          allowed: true,
          bypassed: false,
          oversizedExclusive: true,
          remainingTokens: 0,
          waitEstimateMs: 0,
        };
      }
      this.deniedCount += 1;
      const effRate = Math.max(0.001, this.baseRefillPerSec * Math.max(0.01, options?.rateMultiplier ?? 1));
      return {
        allowed: false,
        bypassed: false,
        oversizedExclusive: false,
        remainingTokens: this.tokens,
        waitEstimateMs: Math.ceil(((this.capacity - this.tokens) / effRate) * 1000),
      };
    }

    if (this.tokens >= safeCost) {
      this.tokens -= safeCost;
      this.consumedCount += 1;
      return {
        allowed: true,
        bypassed: false,
        oversizedExclusive: false,
        remainingTokens: this.tokens,
        waitEstimateMs: 0,
      };
    }

    this.deniedCount += 1;
    const effRate = Math.max(0.001, this.baseRefillPerSec * Math.max(0.01, options?.rateMultiplier ?? 1));
    const deficit = safeCost - this.tokens;
    return {
      allowed: false,
      bypassed: false,
      oversizedExclusive: false,
      remainingTokens: this.tokens,
      waitEstimateMs: Math.ceil((deficit / effRate) * 1000),
    };
  }

  /**
   * Refunds tokens for a cancelled unstarted job (bounded by bucket capacity).
   */
  public refund(cost: number): number {
    const safeCost = Math.max(0, Number.isFinite(cost) ? cost : 0);
    const before = this.tokens;
    this.tokens = Math.min(this.capacity, this.tokens + safeCost);
    const actualRefund = this.tokens - before;
    this.refundedTokens += actualRefund;
    return actualRefund;
  }

  public getSnapshot(): {
    lane: FamfLane;
    tokens: number;
    capacity: number;
    baseRefillPerSec: number;
    consumedCount: number;
    deniedCount: number;
    refundedTokens: number;
    oversizedDispatches: number;
  } {
    return {
      lane: this.lane,
      tokens: Number(this.tokens.toFixed(3)),
      capacity: this.capacity,
      baseRefillPerSec: this.baseRefillPerSec,
      consumedCount: this.consumedCount,
      deniedCount: this.deniedCount,
      refundedTokens: Number(this.refundedTokens.toFixed(3)),
      oversizedDispatches: this.oversizedDispatches,
    };
  }
}

export interface FamfHardwareLaneCaps {
  readonly io: number;
  readonly decode: number;
  readonly upload: number;
}

const HARDWARE_LANE_CAPS: Record<HardwareResourceProfileId, FamfHardwareLaneCaps> = {
  baseline_low: { io: 2, decode: 1, upload: 1 },
  mid_tier: { io: 3, decode: 2, upload: 1 },
  high_tier: { io: 4, decode: 3, upload: 2 },
};

/**
 * Contract §5 memory pressure -> concurrency ceiling mapping (FRE-35).
 */
export const PRESSURE_CONCURRENCY_CAP: Readonly<Record<FamfPressureState, number>> = Object.freeze({
  NORMAL: 4,
  MODERATE: 3,
  CONGESTED: 2,
  SEVERE: 1,
  CRITICAL: 1,
  WAIT: 0,
});

export interface FamfDispatchDecision {
  readonly allowed: boolean;
  readonly lane: FamfLane;
  readonly pressureState: FamfPressureState;
  readonly effectiveConcurrencyLimit: number;
  readonly inFlightCount: number;
  readonly reason:
    | 'admitted'
    | 'cleanup_bypass'
    | 'wait_memory_pressure'
    | 'concurrency_saturated'
    | 'downstream_backpressure'
    | 'token_bucket_throttled';
  readonly retryAfterMs: number;
}

export interface FamfGovernorSnapshot {
  readonly hardwareProfile: HardwareResourceProfileId;
  readonly pressureState: FamfPressureState;
  readonly ewmaUtilization: number;
  readonly lastRawUtilization: number;
  readonly aimdRate: number;
  readonly effectiveConcurrency: Readonly<Record<FamfLane, number>>;
  readonly hardwareCaps: FamfHardwareLaneCaps;
  readonly inFlightByLane: Readonly<Record<FamfLane, number>>;
  readonly transitionCount: number;
  readonly tokenBuckets: Readonly<Record<FamfLane, ReturnType<LaneTokenBucket['getSnapshot']>>>;
  /** Explicit invariant flag: FAMF NEVER modifies visual quality presets. */
  readonly controlsVisualQuality: false;
}

/**
 * Flux Adaptive Memory Flow (FAMF) Governor (FRE-29, FRE-30, FRE-33, FRE-35).
 *
 * Combines:
 * - Pressure Hysteresis (`FRE-33`)
 * - AIMD Rate Control (`FRE-29`)
 * - Per-Lane Token Buckets (`FRE-30`)
 * - Adaptive Concurrency Throttling (`FRE-35`)
 *
 * Invariant: FAMF governs loading speed, concurrency, and admission flow ONLY.
 * It NEVER lowers graphics quality, disables shadows, or alters selected preset fidelity.
 */
export class FamfGovernor {
  private hardwareProfile: HardwareResourceProfileId;
  private configLaneCaps: FamfHardwareLaneCaps;
  public readonly hysteresis: PressureHysteresisController;
  public readonly aimd: AimdFlowController;
  public readonly buckets: Readonly<Record<FamfLane, LaneTokenBucket>>;

  private readonly inFlight: Record<FamfLane, number> = { io: 0, decode: 0, upload: 0 };
  private readonly downstreamCreditCaps: Record<FamfLane, number> = {
    io: Number.POSITIVE_INFINITY,
    decode: Number.POSITIVE_INFINITY,
    upload: Number.POSITIVE_INFINITY,
  };
  private readonly nowMs: () => number;

  constructor(options?: {
    hardwareProfile?: HardwareResourceProfileId;
    configLaneCaps?: Partial<FamfHardwareLaneCaps>;
    nowMs?: () => number;
  }) {
    this.hardwareProfile = options?.hardwareProfile ?? 'baseline_low';
    const hwCaps = HARDWARE_LANE_CAPS[this.hardwareProfile];
    this.configLaneCaps = {
      io: options?.configLaneCaps?.io ?? hwCaps.io,
      decode: options?.configLaneCaps?.decode ?? hwCaps.decode,
      upload: options?.configLaneCaps?.upload ?? hwCaps.upload,
    };
    this.nowMs =
      options?.nowMs ??
      (() => (typeof performance !== 'undefined' ? performance.now() : Date.now()));

    this.hysteresis = new PressureHysteresisController({ nowMs: this.nowMs });
    this.aimd = new AimdFlowController({ nowMs: this.nowMs });
    this.buckets = {
      io: new LaneTokenBucket({ lane: 'io', capacity: 6, refillPerSec: 4, nowMs: this.nowMs }),
      decode: new LaneTokenBucket({ lane: 'decode', capacity: 4, refillPerSec: 2, nowMs: this.nowMs }),
      upload: new LaneTokenBucket({ lane: 'upload', capacity: 4, refillPerSec: 2, nowMs: this.nowMs }),
    };
  }

  public setHardwareProfile(profile: HardwareResourceProfileId): void {
    this.hardwareProfile = profile;
  }

  public setDownstreamCreditCap(lane: FamfLane, availableCredits: number): void {
    this.downstreamCreditCaps[lane] = Math.max(0, availableCredits);
  }

  /**
   * Computes `effectiveConcurrency = min(hardwareCap, configCap, pressureCap, downstreamCreditCap)` (FRE-35).
   */
  public getEffectiveConcurrencyLimit(lane: FamfLane): number {
    const hwCap = HARDWARE_LANE_CAPS[this.hardwareProfile][lane];
    const cfgCap = this.configLaneCaps[lane];
    const pressureCap = PRESSURE_CONCURRENCY_CAP[this.hysteresis.getState()];
    const creditCap = this.downstreamCreditCaps[lane];
    return Math.max(0, Math.min(hwCap, cfgCap, pressureCap, creditCap));
  }

  /**
   * Updates pressure hysteresis and AIMD rate from latest memory utilization and progress signal.
   */
  public updateFromTelemetry(
    input: {
      memoryUtilizationRatio: number;
      madeProgress: boolean;
      backpressurePaused?: boolean;
      frameTimeMs?: number;
    },
    nowOverrideMs?: number,
  ): FamfPressureState {
    const now = nowOverrideMs ?? this.nowMs();
    const state = this.hysteresis.update(input.memoryUtilizationRatio, now);
    if (input.frameTimeMs !== undefined) {
      this.aimd.recordFrameTimeMs(input.frameTimeMs);
    }
    this.aimd.tick(
      {
        pressureState: state,
        madeProgress: input.madeProgress,
        backpressurePaused: input.backpressurePaused,
      },
      now,
    );
    return state;
  }

  public recordFailureSignal(nowOverrideMs?: number): void {
    const now = nowOverrideMs ?? this.nowMs();
    this.hysteresis.recordErrorEvent(now);
    this.aimd.onCongestionSignal(now);
  }

  /**
   * Evaluates whether a new job can start on `lane` right now and consumes its token if admitted.
   * Never aborts already-running healthy jobs when concurrency decreases (drains naturally).
   */
  public tryAcquireLaneSlot(
    lane: FamfLane,
    options?: {
      tokenCost?: number;
      isCleanup?: boolean;
      isPrefetch?: boolean;
      fitsRemainingMemory?: boolean;
      nowMs?: number;
    },
  ): FamfDispatchDecision {
    const pressureState = this.hysteresis.getState();
    const effectiveLimit = this.getEffectiveConcurrencyLimit(lane);
    const currentInFlight = this.inFlight[lane];

    if (options?.isCleanup) {
      this.inFlight[lane] += 1;
      return {
        allowed: true,
        lane,
        pressureState,
        effectiveConcurrencyLimit: effectiveLimit,
        inFlightCount: this.inFlight[lane],
        reason: 'cleanup_bypass',
        retryAfterMs: 0,
      };
    }

    if (pressureState === 'WAIT') {
      return {
        allowed: false,
        lane,
        pressureState,
        effectiveConcurrencyLimit: 0,
        inFlightCount: currentInFlight,
        reason: 'wait_memory_pressure',
        retryAfterMs: 150,
      };
    }

    // In CRITICAL (95–<100%), allow ONLY fitting jobs (no speculative prefetch)
    if (pressureState === 'CRITICAL' && (options?.isPrefetch || options?.fitsRemainingMemory === false)) {
      return {
        allowed: false,
        lane,
        pressureState,
        effectiveConcurrencyLimit: effectiveLimit,
        inFlightCount: currentInFlight,
        reason: 'wait_memory_pressure',
        retryAfterMs: 150,
      };
    }

    if (this.downstreamCreditCaps[lane] <= 0) {
      return {
        allowed: false,
        lane,
        pressureState,
        effectiveConcurrencyLimit: effectiveLimit,
        inFlightCount: currentInFlight,
        reason: 'downstream_backpressure',
        retryAfterMs: 100,
      };
    }

    if (currentInFlight >= effectiveLimit) {
      return {
        allowed: false,
        lane,
        pressureState,
        effectiveConcurrencyLimit: effectiveLimit,
        inFlightCount: currentInFlight,
        reason: 'concurrency_saturated',
        retryAfterMs: 50,
      };
    }

    const baseRate = this.aimd.getRate(pressureState);
    const rateMultiplier = options?.isPrefetch
      ? baseRate * this.aimd.getBackgroundPrefetchMultiplier()
      : baseRate;

    const bucketRes = this.buckets[lane].tryConsume(options?.tokenCost ?? 1, {
      rateMultiplier,
      isCleanup: false,
      allowOversizedExclusive: true,
      nowMs: options?.nowMs,
    });

    if (!bucketRes.allowed) {
      return {
        allowed: false,
        lane,
        pressureState,
        effectiveConcurrencyLimit: effectiveLimit,
        inFlightCount: currentInFlight,
        reason: 'token_bucket_throttled',
        retryAfterMs: Math.max(25, bucketRes.waitEstimateMs),
      };
    }

    this.inFlight[lane] += 1;
    return {
      allowed: true,
      lane,
      pressureState,
      effectiveConcurrencyLimit: effectiveLimit,
      inFlightCount: this.inFlight[lane],
      reason: 'admitted',
      retryAfterMs: 0,
    };
  }

  public releaseLaneSlot(lane: FamfLane, refundUnstartedTokens = 0): void {
    this.inFlight[lane] = Math.max(0, this.inFlight[lane] - 1);
    if (refundUnstartedTokens > 0) {
      this.buckets[lane].refund(refundUnstartedTokens);
    }
  }

  public getInFlightCount(lane?: FamfLane): number {
    if (lane) return this.inFlight[lane];
    return this.inFlight.io + this.inFlight.decode + this.inFlight.upload;
  }

  public getSnapshot(): FamfGovernorSnapshot {
    return {
      hardwareProfile: this.hardwareProfile,
      pressureState: this.hysteresis.getState(),
      ewmaUtilization: Number(this.hysteresis.getEwmaSignal().toFixed(4)),
      lastRawUtilization: Number(this.hysteresis.getLastRawSignal().toFixed(4)),
      aimdRate: Number(this.aimd.getRate(this.hysteresis.getState()).toFixed(4)),
      effectiveConcurrency: {
        io: this.getEffectiveConcurrencyLimit('io'),
        decode: this.getEffectiveConcurrencyLimit('decode'),
        upload: this.getEffectiveConcurrencyLimit('upload'),
      },
      hardwareCaps: { ...HARDWARE_LANE_CAPS[this.hardwareProfile] },
      inFlightByLane: { ...this.inFlight },
      transitionCount: this.hysteresis.getTransitionCount(),
      tokenBuckets: {
        io: this.buckets.io.getSnapshot(),
        decode: this.buckets.decode.getSnapshot(),
        upload: this.buckets.upload.getSnapshot(),
      },
      controlsVisualQuality: false,
    };
  }
}
