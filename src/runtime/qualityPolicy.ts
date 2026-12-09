import {
  DEFAULT_BOOT_QUALITY_PRESET,
  getGraphicsPresetSpec,
  normalizeGraphicsQuality,
  resolveExplicitShadowMapSize,
  type GraphicsQualityPreset,
  type WebGLCapabilityReport,
} from '../rendering/graphicsPresets';

/**
 * Hardware resource profile — strictly decoupled from visual `GraphicsQualityPreset`.
 * Selecting Ultra or Ultimate NEVER magically expands physical RAM or spawns extra CPU decoder workers.
 */
export type HardwareResourceProfileId = 'baseline_low' | 'mid_tier' | 'high_tier';

export interface HardwareCapabilityProbe {
  readonly hardwareConcurrency: number | null;
  readonly deviceMemoryGb: number | null;
  readonly maxTextureSize: number | null;
  readonly isWebGL2: boolean | null;
  readonly isSoftwareGl: boolean | null;
  readonly rendererString: string | null;
}

export interface HardwareClassification {
  readonly profileId: HardwareResourceProfileId;
  /** Advisory recommendation ONLY — never enforced as a restriction or forced downgrade. */
  readonly advisoryRecommendedPreset: GraphicsQualityPreset;
  readonly probe: HardwareCapabilityProbe;
  readonly knownCapabilityLimits: readonly string[];
  readonly unknownMeasurements: readonly string[];
}

export interface HardwareCapabilityWarning {
  readonly shouldWarn: boolean;
  readonly requestedPreset: GraphicsQualityPreset;
  readonly advisoryRecommendedPreset: GraphicsQualityPreset;
  readonly hardwareProfile: HardwareResourceProfileId;
  readonly knownCapabilityLimits: readonly string[];
  readonly unknownMeasurements: readonly string[];
  readonly expectedImpactNotes: readonly string[];
  /** Mandatory PQS contract: warnings always allow explicit user Continue or Cancel. */
  readonly options: readonly ['continue', 'cancel'];
  readonly summaryEn: string;
  readonly summaryVi: string;
}

export type QualitySwitchStatus =
  | 'committed'
  | 'warning_required'
  | 'cancelled'
  | 'rolled_back'
  | 'failed_incompatible_gpu'
  | 'failed_allocation_blocked';

export interface QualitySwitchResult {
  readonly status: QualitySwitchStatus;
  readonly requestedPreset: GraphicsQualityPreset;
  readonly committedPreset: GraphicsQualityPreset;
  readonly generation: number;
  readonly warning?: HardwareCapabilityWarning;
  readonly errorCode?: string;
  readonly errorMessage?: string;
  /** Retry is always offered at the SAME requested preset (never silent downgrade). */
  readonly canRetrySamePreset: boolean;
}

/**
 * Minimal selected-quality transaction contract (A2 foundation; full map transactions wired in A4).
 */
export interface SceneTxn {
  readonly id: string;
  readonly fromSceneId: string;
  readonly toSceneId: string;
  readonly requestedPreset: GraphicsQualityPreset;
  readonly committedFallbackPreset: GraphicsQualityPreset;
  readonly generation: number;
  readonly signal: AbortSignal;
  cancel: (reason?: string) => void;
}

export interface QualityPolicySnapshot {
  readonly requestedPreset: GraphicsQualityPreset;
  readonly committedPreset: GraphicsQualityPreset;
  readonly pendingSwitchPreset: GraphicsQualityPreset | null;
  readonly generation: number;
  readonly bootPreset: GraphicsQualityPreset;
  readonly hardwareClassification: HardwareClassification;
  readonly lastObservedFps: number | null;
  readonly forcedDowngradeCount: 0;
  readonly switchAttempts: number;
  readonly rollbackCount: number;
  readonly lastSwitchError: string | null;
}

export function probeBrowserHardwareCapabilities(
  webgl?: Partial<WebGLCapabilityReport> | null,
): HardwareCapabilityProbe {
  const nav =
    typeof navigator !== 'undefined'
      ? (navigator as Navigator & { deviceMemory?: number })
      : undefined;

  const hwConc =
    nav && typeof nav.hardwareConcurrency === 'number' && Number.isFinite(nav.hardwareConcurrency)
      ? Math.max(1, Math.floor(nav.hardwareConcurrency))
      : null;

  const devMem =
    nav && typeof nav.deviceMemory === 'number' && Number.isFinite(nav.deviceMemory)
      ? nav.deviceMemory
      : null;

  return {
    hardwareConcurrency: hwConc,
    deviceMemoryGb: devMem,
    maxTextureSize:
      typeof webgl?.maxTextureSize === 'number' && Number.isFinite(webgl.maxTextureSize)
        ? webgl.maxTextureSize
        : null,
    isWebGL2: typeof webgl?.isWebGL2 === 'boolean' ? webgl.isWebGL2 : null,
    isSoftwareGl: typeof webgl?.isSoftwareGl === 'boolean' ? webgl.isSoftwareGl : null,
    rendererString: typeof webgl?.rendererString === 'string' ? webgl.rendererString : null,
  };
}

/**
 * Classifies hardware into an advisory recommendation and conservative resource scheduling profile.
 * Never fabricates unknown measurements and never restricts user preset selection.
 */
export function classifyHardwareCapabilities(
  probe: HardwareCapabilityProbe,
): HardwareClassification {
  const knownCapabilityLimits: string[] = [];
  const unknownMeasurements: string[] = [];

  if (probe.hardwareConcurrency === null) {
    unknownMeasurements.push('CPU logical thread count (navigator.hardwareConcurrency unavailable)');
  } else if (probe.hardwareConcurrency <= 4) {
    knownCapabilityLimits.push(`CPU logical threads hint: ${probe.hardwareConcurrency} (conservative worker scheduling)`);
  }

  if (probe.deviceMemoryGb === null) {
    unknownMeasurements.push('System RAM hint (navigator.deviceMemory unavailable in browser)');
  } else {
    knownCapabilityLimits.push(
      `Browser RAM hint (approximate): <= ${probe.deviceMemoryGb} GiB (OS/free RAM not directly readable)`,
    );
  }

  unknownMeasurements.push('Exact GPU VRAM bytes (not exposed by WebGL 2 API)');

  if (probe.maxTextureSize !== null) {
    knownCapabilityLimits.push(`WebGL MAX_TEXTURE_SIZE: ${probe.maxTextureSize} px`);
  } else {
    unknownMeasurements.push('WebGL MAX_TEXTURE_SIZE (not yet probed)');
  }

  if (probe.isSoftwareGl) {
    knownCapabilityLimits.push('Software WebGL rasterizer detected (high GPU cost for shadows/post-FX)');
  }

  const rendererLower = (probe.rendererString ?? '').toLowerCase();
  const isIntegratedBaseline =
    Boolean(probe.isSoftwareGl) ||
    /intel.*hd\s*graphics|intel.*uhd\s*graphics|swiftshader|llvmpipe/i.test(rendererLower);

  let profileId: HardwareResourceProfileId = 'mid_tier';
  let advisoryRecommendedPreset: GraphicsQualityPreset = 'medium';

  if (
    isIntegratedBaseline ||
    (probe.deviceMemoryGb !== null && probe.deviceMemoryGb <= 4) ||
    (probe.hardwareConcurrency !== null && probe.hardwareConcurrency <= 4)
  ) {
    profileId = 'baseline_low';
    advisoryRecommendedPreset = probe.isSoftwareGl ? 'low' : 'medium';
  } else if (
    (probe.deviceMemoryGb === null || probe.deviceMemoryGb >= 8) &&
    (probe.hardwareConcurrency === null || probe.hardwareConcurrency >= 8) &&
    (probe.maxTextureSize === null || probe.maxTextureSize >= 4096) &&
    !isIntegratedBaseline
  ) {
    profileId = 'high_tier';
    advisoryRecommendedPreset = 'high';
  }

  return {
    profileId,
    advisoryRecommendedPreset,
    probe,
    knownCapabilityLimits,
    unknownMeasurements,
  };
}

/**
 * Evaluates whether an advisory Hardware Capability Warning should be displayed before committing
 * `requestedPreset`. Warning is strictly advisory: user may always choose Continue or Cancel.
 */
export function evaluateHardwareWarning(
  requestedPreset: GraphicsQualityPreset,
  classification: HardwareClassification,
): HardwareCapabilityWarning {
  const reqSpec = getGraphicsPresetSpec(requestedPreset);
  const recSpec = getGraphicsPresetSpec(classification.advisoryRecommendedPreset);
  const isAboveRecommended = reqSpec.tierRank > recSpec.tierRank;
  const isUltimate = requestedPreset === 'ultimate';
  const isUltra = requestedPreset === 'ultra';

  const limits = [...classification.knownCapabilityLimits];
  const expectedImpactNotes: string[] = [];

  if (
    classification.probe.maxTextureSize !== null &&
    reqSpec.maxTextureDimension !== null &&
    reqSpec.maxTextureDimension > classification.probe.maxTextureSize
  ) {
    limits.push(
      `Preset texture target (${reqSpec.maxTextureDimension}px) exceeds GPU MAX_TEXTURE_SIZE (${classification.probe.maxTextureSize}px).`,
    );
  }

  if (isUltimate) {
    const explicitShadow = resolveExplicitShadowMapSize(
      'ultimate',
      classification.probe.maxTextureSize ?? 4096,
    );
    limits.push(
      `Ultimate shadow policy: explicit ${explicitShadow}px (highest supported power-of-two <= 4096px; never frame-adaptive).`,
    );
    expectedImpactNotes.push(
      'Ultimate preserves original approved asset fidelity with zero geometry LOD downgrade and zero lossy compression.',
      'May cause long loading times, elevated RAM/VRAM usage, or low FPS on integrated GPUs. Zero automatic quality downgrade will occur.',
    );
  } else if (isUltra || isAboveRecommended) {
    expectedImpactNotes.push(
      'Requested preset exceeds advisory hardware recommendation; lower frame rate or longer loading may occur.',
      'Flux Runtime Engine will not silently downgrade your chosen preset.',
    );
  }

  const shouldWarn = isAboveRecommended || isUltra || isUltimate;

  return {
    shouldWarn,
    requestedPreset,
    advisoryRecommendedPreset: classification.advisoryRecommendedPreset,
    hardwareProfile: classification.profileId,
    knownCapabilityLimits: limits,
    unknownMeasurements: classification.unknownMeasurements,
    expectedImpactNotes,
    options: ['continue', 'cancel'],
    summaryEn: isUltimate
      ? 'Ultimate preserves original approved asset fidelity without geometry LOD downgrade. Loading may be slower and FPS may be low on baseline hardware.'
      : `Requested ${reqSpec.labelEn} exceeds advisory recommendation (${recSpec.labelEn}). Low FPS or longer loading may occur; quality will not be auto-downgraded.`,
    summaryVi: isUltimate
      ? 'Mức Tối Thượng (Ultimate) giữ nguyên toàn bộ độ chi tiết gốc của tài nguyên đã duyệt, không hạ LOD hình học. Tốc độ tải có thể chậm hơn và FPS có thể thấp; game sẽ không tự hạ đồ họa.'
      : `Mức ${reqSpec.labelVi} vượt khuyến nghị phần cứng (${recSpec.labelVi}). FPS có thể thấp hoặc tải lâu hơn; game sẽ không tự động hạ chất lượng.`,
  };
}

/**
 * Authoritative Fixed Quality / PQS / UFF Policy Controller (Phase 10.2.2-A2).
 *
 * Mandatory invariants enforced:
 * 1. Every new application boot starts at `medium` (`DEFAULT_BOOT_QUALITY_PRESET`).
 * 2. Within a session, scene transitions, menu returns, context recovery, and checkpoint recovery
 *    preserve `committedPreset` (never silently resetting to `medium`).
 * 3. `requestedPreset` changes ONLY via explicit user action or new boot.
 * 4. ZERO automatic quality downgrades — even 5 FPS synthetic telemetry NEVER alters `committedPreset`.
 * 5. Hardware warnings are advisory only (Continue / Cancel); failed switches roll back cleanly to
 *    prior `committedPreset` while preserving `requestedPreset` for explicit same-preset retry.
 */
export class QualityPolicyController {
  private requestedPreset: GraphicsQualityPreset = DEFAULT_BOOT_QUALITY_PRESET;
  private committedPreset: GraphicsQualityPreset = DEFAULT_BOOT_QUALITY_PRESET;
  private pendingSwitchPreset: GraphicsQualityPreset | null = null;
  private generation = 1;
  private classification: HardwareClassification;
  private lastObservedFps: number | null = null;
  private switchAttempts = 0;
  private rollbackCount = 0;
  private lastSwitchError: string | null = null;
  private nextTxnSeq = 1;

  constructor(probe?: HardwareCapabilityProbe) {
    this.classification = classifyHardwareCapabilities(
      probe ?? probeBrowserHardwareCapabilities(),
    );
    // Boot invariant: every fresh controller instance starts at Medium.
    this.requestedPreset = DEFAULT_BOOT_QUALITY_PRESET;
    this.committedPreset = DEFAULT_BOOT_QUALITY_PRESET;
  }

  public updateHardwareProbe(probe: HardwareCapabilityProbe): HardwareClassification {
    this.classification = classifyHardwareCapabilities(probe);
    // Updating hardware capabilities MUST NEVER downgrade or alter active visual preset!
    return this.classification;
  }

  public getHardwareClassification(): HardwareClassification {
    return this.classification;
  }

  public getRequestedPreset(): GraphicsQualityPreset {
    return this.requestedPreset;
  }

  public getCommittedPreset(): GraphicsQualityPreset {
    return this.committedPreset;
  }

  public getGeneration(): number {
    return this.generation;
  }

  public evaluateWarning(preset: GraphicsQualityPreset): HardwareCapabilityWarning {
    return evaluateHardwareWarning(normalizeGraphicsQuality(preset), this.classification);
  }

  /**
   * Records observed FPS telemetry for diagnostics only.
   * Normative invariant: low FPS (e.g. 5 FPS) NEVER changes or denies any graphics preset.
   */
  public recordFrameTelemetry(fps: number): void {
    if (typeof fps === 'number' && Number.isFinite(fps) && fps >= 0) {
      this.lastObservedFps = Number(fps.toFixed(1));
    }
  }

  /**
   * Synchronously commits an already-confirmed preset (e.g., from explicit UI confirmation
   * or deterministic test setup) without triggering automatic downgrades.
   */
  public commitPresetImmediate(preset: GraphicsQualityPreset): void {
    const normalized = normalizeGraphicsQuality(preset);
    this.requestedPreset = normalized;
    if (normalized !== this.committedPreset) {
      this.generation += 1;
      this.committedPreset = normalized;
      this.switchAttempts += 1;
    }
    this.pendingSwitchPreset = null;
    this.lastSwitchError = null;
  }

  /**
   * Explicitly switches quality preset with advisory warning gate, generation bump,
   * and atomic commit/rollback semantics (never silent downgrade).
   */
  public async selectPreset(
    preset: GraphicsQualityPreset,
    options?: {
      acknowledgeWarning?: boolean;
      applySwitch?: (target: GraphicsQualityPreset, generation: number) => Promise<void> | void;
    },
  ): Promise<QualitySwitchResult> {
    const normalized = normalizeGraphicsQuality(preset);
    const warning = this.evaluateWarning(normalized);

    this.requestedPreset = normalized;

    if (normalized === this.committedPreset && !options?.applySwitch) {
      this.pendingSwitchPreset = null;
      return {
        status: 'committed',
        requestedPreset: normalized,
        committedPreset: this.committedPreset,
        generation: this.generation,
        canRetrySamePreset: false,
      };
    }

    if (warning.shouldWarn && !options?.acknowledgeWarning) {
      return {
        status: 'warning_required',
        requestedPreset: normalized,
        committedPreset: this.committedPreset,
        generation: this.generation,
        warning,
        canRetrySamePreset: true,
      };
    }

    const previousCommitted = this.committedPreset;
    const nextGeneration = this.generation + 1;
    this.pendingSwitchPreset = normalized;
    this.switchAttempts += 1;
    this.lastSwitchError = null;

    try {
      if (options?.applySwitch) {
        await options.applySwitch(normalized, nextGeneration);
      }
      this.generation = nextGeneration;
      this.committedPreset = normalized;
      this.pendingSwitchPreset = null;
      return {
        status: 'committed',
        requestedPreset: normalized,
        committedPreset: this.committedPreset,
        generation: this.generation,
        warning: warning.shouldWarn ? warning : undefined,
        canRetrySamePreset: false,
      };
    } catch (err) {
      // Explicit rollback: restore previous committed preset, keep requestedPreset visible for retry!
      this.committedPreset = previousCommitted;
      this.pendingSwitchPreset = null;
      this.rollbackCount += 1;
      const msg = err instanceof Error ? err.message : String(err);
      const code =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code?: unknown }).code ?? 'SWITCH_FAILED')
          : 'SWITCH_FAILED';
      this.lastSwitchError = msg;

      const status: QualitySwitchStatus =
        code === 'INCOMPATIBLE_GPU'
          ? 'failed_incompatible_gpu'
          : code === 'IMPOSSIBLE_SINGLE_ALLOCATION' || code === 'WAIT_MEMORY'
            ? 'failed_allocation_blocked'
            : 'rolled_back';

      return {
        status,
        requestedPreset: normalized,
        committedPreset: this.committedPreset,
        generation: this.generation,
        errorCode: code,
        errorMessage: msg,
        canRetrySamePreset: true,
      };
    }
  }

  /**
   * Cancels a pending warning confirmation without altering committedPreset.
   */
  public cancelPendingRequest(): QualitySwitchResult {
    this.requestedPreset = this.committedPreset;
    this.pendingSwitchPreset = null;
    return {
      status: 'cancelled',
      requestedPreset: this.requestedPreset,
      committedPreset: this.committedPreset,
      generation: this.generation,
      canRetrySamePreset: false,
    };
  }

  /**
   * Creates a typed selected-quality scene transaction handle (A2 contract for A4 full map transactions).
   */
  public beginSceneTransaction(
    fromSceneId: string,
    toSceneId: string,
    requestedPreset: GraphicsQualityPreset = this.committedPreset,
  ): SceneTxn {
    const controller = new AbortController();
    const txnId = `txn_${this.nextTxnSeq++}_g${this.generation}`;
    return {
      id: txnId,
      fromSceneId,
      toSceneId,
      requestedPreset,
      committedFallbackPreset: this.committedPreset,
      generation: this.generation,
      signal: controller.signal,
      cancel: () => controller.abort(),
    };
  }

  public getSnapshot(): QualityPolicySnapshot {
    return {
      requestedPreset: this.requestedPreset,
      committedPreset: this.committedPreset,
      pendingSwitchPreset: this.pendingSwitchPreset,
      generation: this.generation,
      bootPreset: DEFAULT_BOOT_QUALITY_PRESET,
      hardwareClassification: this.classification,
      lastObservedFps: this.lastObservedFps,
      forcedDowngradeCount: 0,
      switchAttempts: this.switchAttempts,
      rollbackCount: this.rollbackCount,
      lastSwitchError: this.lastSwitchError,
    };
  }
}
