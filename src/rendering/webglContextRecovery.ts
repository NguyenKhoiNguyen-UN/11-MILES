import type { GraphicsQualityPreset } from './graphicsPresets';
import type { EngineFaultRegistry } from '../runtime/faultClassifier';

/**
 * FRE-26 — WebGL Context Recovery State Machine (Authoritative 10-State Specification).
 *
 * Strictly enforces legal state transitions, monotonic `contextGeneration` & `recoveryGeneration`,
 * single-listener registration on the active WebGL canvas, dependency-ordered restoration,
 * bounded retries, and zero automatic visual quality downgrade (including `ultimate`).
 */
export type WebGLContextRecoveryState =
  | 'HEALTHY'
  | 'CONTEXT_LOST'
  | 'QUIESCING'
  | 'WAITING_FOR_RESTORE'
  | 'RESTORE_PLANNING'
  | 'RESTORING'
  | 'VALIDATING'
  | 'RECOVERED'
  | 'RECOVERY_FAILED'
  | 'DISPOSED';

export const WEBGL_RECOVERY_LEGAL_TRANSITIONS: Readonly<
  Record<WebGLContextRecoveryState, readonly WebGLContextRecoveryState[]>
> = {
  HEALTHY: ['CONTEXT_LOST', 'DISPOSED'],
  CONTEXT_LOST: ['QUIESCING', 'DISPOSED'],
  QUIESCING: ['WAITING_FOR_RESTORE', 'CONTEXT_LOST', 'RECOVERY_FAILED', 'DISPOSED'],
  WAITING_FOR_RESTORE: ['RESTORE_PLANNING', 'CONTEXT_LOST', 'RECOVERY_FAILED', 'DISPOSED'],
  RESTORE_PLANNING: ['RESTORING', 'CONTEXT_LOST', 'RECOVERY_FAILED', 'DISPOSED'],
  RESTORING: ['VALIDATING', 'CONTEXT_LOST', 'RECOVERY_FAILED', 'DISPOSED'],
  VALIDATING: ['RECOVERED', 'CONTEXT_LOST', 'RECOVERY_FAILED', 'DISPOSED'],
  RECOVERED: ['HEALTHY', 'CONTEXT_LOST', 'DISPOSED'],
  RECOVERY_FAILED: ['RESTORE_PLANNING', 'WAITING_FOR_RESTORE', 'CONTEXT_LOST', 'HEALTHY', 'DISPOSED'],
  DISPOSED: [],
};

/**
 * Authoritative dependency-ordered restoration pipeline stages (FRE-26 Section 3.6).
 */
export type WebGLRestorationStepId =
  | 'renderer_context_and_capabilities'
  | 'shader_programs'
  | 'geometry_and_index_buffers'
  | 'preset_textures'
  | 'materials_and_samplers'
  | 'instance_buffers_and_static_batches'
  | 'render_targets_mirrors_shadows_post'
  | 'active_map_readiness_barrier';

export const WEBGL_RESTORATION_STEP_ORDER: readonly WebGLRestorationStepId[] = [
  'renderer_context_and_capabilities',
  'shader_programs',
  'geometry_and_index_buffers',
  'preset_textures',
  'materials_and_samplers',
  'instance_buffers_and_static_batches',
  'render_targets_mirrors_shadows_post',
  'active_map_readiness_barrier',
];

export type GpuReadinessStatus =
  | 'not_ready'
  | 'cpu_ready'
  | 'gpu_upload_submitted'
  | 'backend_confirmed';

/**
 * Logical recovery snapshot captured at context loss.
 * STRICT RULE: Contains ONLY logical/serializable state — NEVER live WebGL handles,
 * THREE.WebGLRenderTarget, WebGLBuffer, WebGLTexture, or Worker instances!
 */
export interface WebGLLogicalRecoverySnapshot {
  readonly capturedAtMs: number;
  readonly contextGeneration: number;
  readonly committedMapId: string;
  readonly committedPreset: GraphicsQualityPreset;
  readonly requestedPreset: GraphicsQualityPreset;
  readonly routeS: number;
  readonly maxRouteS: number;
  readonly tripM: number;
  readonly mileIndex: number;
  readonly gameState: string;
  readonly worldSeed: string;
  readonly triggeredEventIds: readonly string[];
  readonly activeChunkIds: readonly string[];
  readonly checkpointSequence: number | null;
  readonly hadActiveTransaction: boolean;
  readonly pausedBeforeLoss: boolean;
}

export interface WebGLCapabilitySummary {
  readonly isWebGL2: boolean;
  readonly maxTextureSize: number | null;
  readonly maxVertexUniforms: number | null;
  readonly maxSamples: number | null;
  readonly contextAttributesPresent: boolean;
}

export interface WebGLRestorationStepReport {
  readonly stepId: WebGLRestorationStepId;
  readonly status: 'pending' | 'running' | 'completed' | 'failed' | 'cancelled';
  readonly durationMs: number;
  readonly detail?: string;
}

export interface WebGLRecoveryTransitionRecord {
  readonly from: WebGLContextRecoveryState;
  readonly to: WebGLContextRecoveryState;
  readonly contextGeneration: number;
  readonly recoveryGeneration: number;
  readonly timestampMs: number;
  readonly reason: string;
}

export interface WebGLContextRecoveryHooks {
  /** Capture logical state ONLY (no GPU objects). */
  captureLogicalSnapshot: (contextGeneration: number) => Omit<
    WebGLLogicalRecoverySnapshot,
    'capturedAtMs' | 'contextGeneration'
  >;
  /**
   * Quiesce simulation, suspend GPU uploads, cancel obsolete uploads/shaders/occlusion/transactions,
   * invalidate old-generation GPU records & release dead GPU resident ledger bytes while keeping valid CPU caches.
   */
  quiesceForContextLoss: (params: {
    readonly contextGeneration: number;
    readonly recoveryGeneration: number;
    readonly snapshot: WebGLLogicalRecoverySnapshot;
  }) => Promise<void> | void;
  /** Re-query renderer capabilities & reset renderer internal GL state after context restoration. */
  restoreRendererAndCapabilities: (params: {
    readonly contextGeneration: number;
    readonly recoveryGeneration: number;
    readonly snapshot: WebGLLogicalRecoverySnapshot;
    readonly signal: AbortSignal;
  }) => Promise<WebGLCapabilitySummary> | WebGLCapabilitySummary;
  /** Recompile required shader programs for the committed preset. */
  restoreShaders: (params: {
    readonly contextGeneration: number;
    readonly recoveryGeneration: number;
    readonly snapshot: WebGLLogicalRecoverySnapshot;
    readonly signal: AbortSignal;
  }) => Promise<void> | void;
  /** Re-upload geometry & index buffers. */
  restoreGeometryBuffers: (params: {
    readonly contextGeneration: number;
    readonly recoveryGeneration: number;
    readonly snapshot: WebGLLogicalRecoverySnapshot;
    readonly signal: AbortSignal;
  }) => Promise<void> | void;
  /** Re-upload textures at the exact selected preset (NEVER silently downgraded). */
  restoreTexturesAtPreset: (params: {
    readonly contextGeneration: number;
    readonly recoveryGeneration: number;
    readonly snapshot: WebGLLogicalRecoverySnapshot;
    readonly signal: AbortSignal;
  }) => Promise<void> | void;
  /** Rebind materials & samplers. */
  restoreMaterialsAndSamplers: (params: {
    readonly contextGeneration: number;
    readonly recoveryGeneration: number;
    readonly snapshot: WebGLLogicalRecoverySnapshot;
    readonly signal: AbortSignal;
  }) => Promise<void> | void;
  /** Rebuild instance buffers & static batches. */
  restoreInstancesAndBatches: (params: {
    readonly contextGeneration: number;
    readonly recoveryGeneration: number;
    readonly snapshot: WebGLLogicalRecoverySnapshot;
    readonly signal: AbortSignal;
  }) => Promise<void> | void;
  /** Rebuild render targets, exterior/interior mirror targets, shadow maps, and VHS post-processing targets. */
  restoreRenderTargetsAndMirrors: (params: {
    readonly contextGeneration: number;
    readonly recoveryGeneration: number;
    readonly snapshot: WebGLLogicalRecoverySnapshot;
    readonly signal: AbortSignal;
  }) => Promise<void> | void;
  /** Validate active map rendering readiness barrier before resuming rendering/gameplay. */
  validateReadinessBarrier: (params: {
    readonly contextGeneration: number;
    readonly recoveryGeneration: number;
    readonly snapshot: WebGLLogicalRecoverySnapshot;
    readonly capabilities: WebGLCapabilitySummary | null;
    readonly signal: AbortSignal;
  }) => Promise<{
    readonly ready: boolean;
    readonly readinessLevel: GpuReadinessStatus;
    readonly reason?: string;
  }> | {
    readonly ready: boolean;
    readonly readinessLevel: GpuReadinessStatus;
    readonly reason?: string;
  };
  /** Resume rendering & gameplay cleanly (with reset fixed-step accumulator so zero catch-up burst occurs). */
  onRecoveredResume: (params: {
    readonly contextGeneration: number;
    readonly recoveryGeneration: number;
    readonly snapshot: WebGLLogicalRecoverySnapshot;
  }) => void;
  /** Optional explicit user return-to-menu recovery action when `RECOVERY_FAILED`. */
  onReturnToMenu?: () => void;
  /** Optional state/diagnostics change listener for UI banner updates. */
  onStateChange?: (diagnostics: WebGLContextRecoveryDiagnostics) => void;
}

export interface WebGLContextRecoveryDiagnostics {
  readonly state: WebGLContextRecoveryState;
  readonly contextLost: boolean;
  readonly contextGeneration: number;
  readonly recoveryGeneration: number;
  readonly canvasAttached: boolean;
  readonly activeCanvasListenerCount: number;
  readonly lossCount: number;
  readonly restoreEventCount: number;
  readonly successfulRecoveryCount: number;
  readonly recoveryFailureCount: number;
  readonly overlappingLossCount: number;
  readonly staleCompletionsIgnored: number;
  readonly retryAttemptsUsed: number;
  readonly maxRetryAttempts: number;
  readonly realBrowserEventCount: number;
  readonly injectedTestEventCount: number;
  readonly readinessLevel: GpuReadinessStatus;
  readonly preservedPreset: GraphicsQualityPreset | null;
  readonly lastRecoveryMs: number;
  readonly lastFailureReason: string | null;
  readonly canRetry: boolean;
  readonly canReturnToMenu: boolean;
  readonly capabilities: WebGLCapabilitySummary | null;
  readonly stepReports: readonly WebGLRestorationStepReport[];
  readonly recentTransitions: readonly WebGLRecoveryTransitionRecord[];
}

export interface WebGLContextRecoveryOptions {
  readonly maxRetryAttempts?: number;
  readonly restoreWaitTimeoutMs?: number;
  readonly maxTransitionHistory?: number;
  readonly faultRegistry?: EngineFaultRegistry;
  readonly nowMs?: () => number;
}

export interface CanvasEventTargetLike {
  addEventListener: (type: string, listener: EventListenerOrEventListenerObject, options?: boolean | AddEventListenerOptions) => void;
  removeEventListener: (type: string, listener: EventListenerOrEventListenerObject, options?: boolean | EventListenerOptions) => void;
}

export interface WebGLContextEventLike {
  readonly type?: string;
  readonly isTrusted?: boolean;
  preventDefault?: () => void;
}

/**
 * Production FRE-26 WebGL Context Recovery Manager.
 *
 * Guarantees:
 * - Strict 10-state FSM with legal transition enforcement.
 * - Single canvas listener registration (`webglcontextlost` with `preventDefault()`, `webglcontextrestored`)
 *   and guaranteed cleanup on `dispose()`.
 * - Explicitly distinguishes real browser events (`event.isTrusted === true`) from synthetic/injected test events.
 * - Overlapping or repeated context loss immediately increments `contextGeneration` & `recoveryGeneration`,
 *   aborts the in-flight restoration `AbortController`, and discards any stale async completion.
 * - Captures purely logical recovery snapshot (no GPU handles), preserves committed graphics preset
 *   (including `ultimate`, zero automatic downgrades), preserves checkpoint & story event deduplication,
 *   and bounds retries cleanly into `RECOVERY_FAILED` with Retry / Return-to-Menu options.
 */
export class WebGLContextRecoveryManager {
  private readonly hooks: WebGLContextRecoveryHooks;
  private readonly maxRetryAttempts: number;
  private readonly restoreWaitTimeoutMs: number;
  private readonly maxTransitionHistory: number;
  private readonly faultRegistry: EngineFaultRegistry | null;
  private readonly nowMs: () => number;

  private state: WebGLContextRecoveryState = 'HEALTHY';
  private contextGeneration = 1;
  private recoveryGeneration = 0;

  private attachedCanvas: CanvasEventTargetLike | null = null;
  private boundOnContextLost: ((ev: Event) => void) | null = null;
  private boundOnContextRestored: ((ev: Event) => void) | null = null;

  private activeAbortController: AbortController | null = null;
  private restoreWaitTimer: ReturnType<typeof setTimeout> | null = null;
  private lastSnapshot: WebGLLogicalRecoverySnapshot | null = null;
  private lastCapabilities: WebGLCapabilitySummary | null = null;
  private readinessLevel: GpuReadinessStatus = 'cpu_ready';

  private lossCount = 0;
  private restoreEventCount = 0;
  private successfulRecoveryCount = 0;
  private recoveryFailureCount = 0;
  private overlappingLossCount = 0;
  private staleCompletionsIgnored = 0;
  private retryAttemptsUsed = 0;
  private realBrowserEventCount = 0;
  private injectedTestEventCount = 0;
  private lastRecoveryMs = 0;
  private lastFailureReason: string | null = null;

  private stepReports: WebGLRestorationStepReport[] = [];
  private readonly transitionHistory: WebGLRecoveryTransitionRecord[] = [];

  constructor(hooks: WebGLContextRecoveryHooks, options?: WebGLContextRecoveryOptions) {
    this.hooks = hooks;
    this.maxRetryAttempts = Math.max(1, Math.min(8, Math.floor(options?.maxRetryAttempts ?? 3)));
    this.restoreWaitTimeoutMs = Math.max(0, Math.floor(options?.restoreWaitTimeoutMs ?? 0));
    this.maxTransitionHistory = Math.max(16, Math.min(128, Math.floor(options?.maxTransitionHistory ?? 48)));
    this.faultRegistry = options?.faultRegistry ?? null;
    this.nowMs =
      options?.nowMs ??
      (() => (typeof performance !== 'undefined' ? performance.now() : Date.now()));
    this.resetStepReports();
  }

  public getState(): WebGLContextRecoveryState {
    return this.state;
  }

  public getContextGeneration(): number {
    return this.contextGeneration;
  }

  public getRecoveryGeneration(): number {
    return this.recoveryGeneration;
  }

  public isContextLost(): boolean {
    return this.state !== 'HEALTHY' && this.state !== 'RECOVERED' && this.state !== 'DISPOSED';
  }

  public isGenerationCurrent(contextGen: number, recoveryGen?: number): boolean {
    if (this.state === 'DISPOSED') return false;
    if (contextGen !== this.contextGeneration) return false;
    if (recoveryGen !== undefined && recoveryGen !== this.recoveryGeneration) return false;
    return true;
  }

  /**
   * Guards external async GPU/transaction callbacks against stale context/recovery generations.
   */
  public validateAsyncCallbackGeneration(contextGen: number, recoveryGen?: number): boolean {
    if (this.isGenerationCurrent(contextGen, recoveryGen)) {
      return true;
    }
    this.staleCompletionsIgnored += 1;
    this.faultRegistry?.record({
      code: 'STALE_GENERATION',
      subsystem: 'WebGLContextRecoveryManager',
      message: `Ignored stale async completion (expected ctxGen=${this.contextGeneration}/recGen=${this.recoveryGeneration}, got ctxGen=${contextGen}/recGen=${recoveryGen ?? 'n/a'}).`,
      generation: contextGen,
    });
    return false;
  }

  public getLastLogicalSnapshot(): WebGLLogicalRecoverySnapshot | null {
    return this.lastSnapshot;
  }

  /**
   * Registers `webglcontextlost` and `webglcontextrestored` ONCE on the target canvas.
   * Detaches any previously attached canvas first so duplicate listeners can never accumulate.
   */
  public attachCanvas(canvas: CanvasEventTargetLike): void {
    if (this.state === 'DISPOSED') return;
    if (this.attachedCanvas === canvas && this.boundOnContextLost && this.boundOnContextRestored) {
      return;
    }
    this.detachCanvas();

    this.boundOnContextLost = (ev: Event) => {
      void this.handleContextLostEvent(ev as unknown as WebGLContextEventLike);
    };
    this.boundOnContextRestored = (ev: Event) => {
      void this.handleContextRestoredEvent(ev as unknown as WebGLContextEventLike);
    };

    canvas.addEventListener('webglcontextlost', this.boundOnContextLost, false);
    canvas.addEventListener('webglcontextrestored', this.boundOnContextRestored, false);
    this.attachedCanvas = canvas;
    this.notifyStateChange();
  }

  public detachCanvas(): void {
    if (this.attachedCanvas && this.boundOnContextLost && this.boundOnContextRestored) {
      this.attachedCanvas.removeEventListener('webglcontextlost', this.boundOnContextLost, false);
      this.attachedCanvas.removeEventListener('webglcontextrestored', this.boundOnContextRestored, false);
    }
    this.attachedCanvas = null;
    this.boundOnContextLost = null;
    this.boundOnContextRestored = null;
  }

  private transitionTo(next: WebGLContextRecoveryState, reason: string): boolean {
    if (this.state === next) return true;
    const allowed = WEBGL_RECOVERY_LEGAL_TRANSITIONS[this.state];
    if (!allowed.includes(next)) {
      return false;
    }
    const prev = this.state;
    this.state = next;
    this.transitionHistory.push({
      from: prev,
      to: next,
      contextGeneration: this.contextGeneration,
      recoveryGeneration: this.recoveryGeneration,
      timestampMs: Number(this.nowMs().toFixed(2)),
      reason,
    });
    if (this.transitionHistory.length > this.maxTransitionHistory) {
      this.transitionHistory.splice(0, this.transitionHistory.length - this.maxTransitionHistory);
    }
    this.notifyStateChange();
    return true;
  }

  private resetStepReports(): void {
    this.stepReports = WEBGL_RESTORATION_STEP_ORDER.map((stepId) => ({
      stepId,
      status: 'pending',
      durationMs: 0,
    }));
  }

  private updateStepReport(
    stepId: WebGLRestorationStepId,
    status: WebGLRestorationStepReport['status'],
    durationMs: number,
    detail?: string,
  ): void {
    const idx = this.stepReports.findIndex((s) => s.stepId === stepId);
    if (idx >= 0) {
      this.stepReports[idx] = {
        stepId,
        status,
        durationMs: Number(durationMs.toFixed(2)),
        detail,
      };
    }
  }

  private clearRestoreWaitTimer(): void {
    if (this.restoreWaitTimer !== null) {
      clearTimeout(this.restoreWaitTimer);
      this.restoreWaitTimer = null;
    }
  }

  private abortActiveWork(reason: string): void {
    if (this.activeAbortController && !this.activeAbortController.signal.aborted) {
      this.activeAbortController.abort(reason);
    }
    this.activeAbortController = null;
  }

  private notifyStateChange(): void {
    this.hooks.onStateChange?.(this.getDiagnostics());
  }

  /**
   * Handles a browser or test-injected `webglcontextlost` event.
   * Always invokes `event.preventDefault()` when present so the browser can restore the context.
   */
  public async handleContextLostEvent(
    event?: WebGLContextEventLike,
  ): Promise<{ contextGeneration: number; recoveryGeneration: number; quiesced: boolean }> {
    if (this.state === 'DISPOSED') {
      return {
        contextGeneration: this.contextGeneration,
        recoveryGeneration: this.recoveryGeneration,
        quiesced: false,
      };
    }

    event?.preventDefault?.();

    // Explicitly track real browser events vs injected test events (FRE-26 Section 3.4)
    if (event && event.isTrusted === true) {
      this.realBrowserEventCount += 1;
    } else {
      this.injectedTestEventCount += 1;
    }

    const wasAlreadyRecoveringOrLost = this.state !== 'HEALTHY' && this.state !== 'RECOVERED';
    if (wasAlreadyRecoveringOrLost) {
      this.overlappingLossCount += 1;
    }

    // Cancel any in-flight restoration and advance monotonic generations immediately
    this.clearRestoreWaitTimer();
    this.abortActiveWork('webgl_context_lost_superseded');

    this.contextGeneration += 1;
    this.recoveryGeneration += 1;
    this.lossCount += 1;
    this.retryAttemptsUsed = 0;
    this.lastFailureReason = null;
    this.readinessLevel = 'not_ready';
    this.resetStepReports();

    const ctxGen = this.contextGeneration;
    const recGen = this.recoveryGeneration;

    this.faultRegistry?.record({
      code: 'WEBGL_CONTEXT_LOST',
      subsystem: 'WebGLContextRecoveryManager',
      message: `WebGL context lost (ctxGen=${ctxGen}, recGen=${recGen}, overlapping=${wasAlreadyRecoveringOrLost}).`,
      generation: ctxGen,
      metadata: {
        isTrusted: Boolean(event?.isTrusted),
        overlapping: wasAlreadyRecoveringOrLost,
      },
    });

    // If we were already in CONTEXT_LOST (back-to-back events), stay/re-enter quiescing cleanly
    if (this.state !== 'CONTEXT_LOST') {
      this.transitionTo('CONTEXT_LOST', 'webglcontextlost_received');
    }

    // Capture purely logical snapshot before quiescing GPU state
    const logicalBase = this.hooks.captureLogicalSnapshot(ctxGen);
    const snapshot: WebGLLogicalRecoverySnapshot = {
      ...logicalBase,
      capturedAtMs: Number(this.nowMs().toFixed(2)),
      contextGeneration: ctxGen,
    };
    this.lastSnapshot = snapshot;

    this.transitionTo('QUIESCING', 'quiesce_gpu_and_pause_simulation');

    try {
      await this.hooks.quiesceForContextLoss({
        contextGeneration: ctxGen,
        recoveryGeneration: recGen,
        snapshot,
      });
    } catch (err) {
      if (!this.isGenerationCurrent(ctxGen, recGen)) {
        this.staleCompletionsIgnored += 1;
        return { contextGeneration: ctxGen, recoveryGeneration: recGen, quiesced: false };
      }
      const msg = err instanceof Error ? err.message : String(err);
      this.lastFailureReason = `Quiescing failed: ${msg}`;
      this.recoveryFailureCount += 1;
      this.faultRegistry?.recordError(err, 'WebGLContextRecoveryManager.quiesce', 'WEBGL_CONTEXT_LOST', {
        generation: ctxGen,
      });
      this.transitionTo('RECOVERY_FAILED', 'quiesce_exception');
      return { contextGeneration: ctxGen, recoveryGeneration: recGen, quiesced: false };
    }

    // Guard against overlapping loss during async quiesce
    if (!this.isGenerationCurrent(ctxGen, recGen)) {
      this.staleCompletionsIgnored += 1;
      return { contextGeneration: ctxGen, recoveryGeneration: recGen, quiesced: false };
    }

    this.transitionTo('WAITING_FOR_RESTORE', 'quiesce_complete_waiting_for_browser_restore');

    if (this.restoreWaitTimeoutMs > 0) {
      this.restoreWaitTimer = setTimeout(() => {
        if (this.state === 'WAITING_FOR_RESTORE' && this.isGenerationCurrent(ctxGen, recGen)) {
          this.lastFailureReason = `Timed out waiting ${this.restoreWaitTimeoutMs}ms for browser WebGL context restoration.`;
          this.recoveryFailureCount += 1;
          this.transitionTo('RECOVERY_FAILED', 'restore_wait_timeout');
        }
      }, this.restoreWaitTimeoutMs);
    }

    return { contextGeneration: ctxGen, recoveryGeneration: recGen, quiesced: true };
  }

  /**
   * Handles a browser or test-injected `webglcontextrestored` event and executes
   * the dependency-ordered 8-step restoration pipeline.
   */
  public async handleContextRestoredEvent(
    event?: WebGLContextEventLike,
  ): Promise<{
    readonly ok: boolean;
    readonly state: WebGLContextRecoveryState;
    readonly contextGeneration: number;
    readonly recoveryGeneration: number;
    readonly stale: boolean;
    readonly failureReason: string | null;
  }> {
    if (this.state === 'DISPOSED') {
      return {
        ok: false,
        state: 'DISPOSED',
        contextGeneration: this.contextGeneration,
        recoveryGeneration: this.recoveryGeneration,
        stale: true,
        failureReason: 'Recovery manager already disposed.',
      };
    }

    if (event && event.isTrusted === true) {
      this.realBrowserEventCount += 1;
    } else {
      this.injectedTestEventCount += 1;
    }

    this.restoreEventCount += 1;
    this.clearRestoreWaitTimer();

    // If a restore event arrives without a prior captured snapshot (defensive), capture logical snapshot now
    if (!this.lastSnapshot) {
      const logicalBase = this.hooks.captureLogicalSnapshot(this.contextGeneration);
      this.lastSnapshot = {
        ...logicalBase,
        capturedAtMs: Number(this.nowMs().toFixed(2)),
        contextGeneration: this.contextGeneration,
      };
    }

    // If still in HEALTHY (spurious restore event), nothing to rebuild
    if (this.state === 'HEALTHY') {
      return {
        ok: true,
        state: this.state,
        contextGeneration: this.contextGeneration,
        recoveryGeneration: this.recoveryGeneration,
        stale: false,
        failureReason: null,
      };
    }

    // If context was still quiescing when restore fired, transition via WAITING_FOR_RESTORE first
    if (this.state === 'CONTEXT_LOST') {
      this.transitionTo('QUIESCING', 'fast_restore_quiesce');
      this.transitionTo('WAITING_FOR_RESTORE', 'fast_restore_ready');
    } else if (this.state === 'QUIESCING') {
      this.transitionTo('WAITING_FOR_RESTORE', 'quiesce_short_circuit_on_restore');
    }

    return this.executeRestorationPipeline('webglcontextrestored_received');
  }

  /**
   * Explicit bounded user or system retry when in `RECOVERY_FAILED`.
   */
  public async retryRecovery(): Promise<{
    readonly ok: boolean;
    readonly state: WebGLContextRecoveryState;
    readonly retryAttemptsUsed: number;
    readonly failureReason: string | null;
  }> {
    if (this.state === 'DISPOSED') {
      return {
        ok: false,
        state: 'DISPOSED',
        retryAttemptsUsed: this.retryAttemptsUsed,
        failureReason: 'Recovery manager disposed.',
      };
    }
    if (this.state !== 'RECOVERY_FAILED' && this.state !== 'WAITING_FOR_RESTORE') {
      return {
        ok: this.state === 'HEALTHY' || this.state === 'RECOVERED',
        state: this.state,
        retryAttemptsUsed: this.retryAttemptsUsed,
        failureReason: this.lastFailureReason,
      };
    }
    if (this.retryAttemptsUsed >= this.maxRetryAttempts) {
      this.lastFailureReason = `Maximum WebGL context recovery retry attempts (${this.maxRetryAttempts}) reached.`;
      this.notifyStateChange();
      return {
        ok: false,
        state: 'RECOVERY_FAILED',
        retryAttemptsUsed: this.retryAttemptsUsed,
        failureReason: this.lastFailureReason,
      };
    }

    this.retryAttemptsUsed += 1;
    this.recoveryGeneration += 1;
    const res = await this.executeRestorationPipeline(`retry_attempt_${this.retryAttemptsUsed}`);
    return {
      ok: res.ok,
      state: res.state,
      retryAttemptsUsed: this.retryAttemptsUsed,
      failureReason: res.failureReason,
    };
  }

  /**
   * Explicit recoverable exit to main menu when restoration cannot succeed.
   */
  public returnToMenu(): void {
    if (this.state === 'DISPOSED') return;
    this.clearRestoreWaitTimer();
    this.abortActiveWork('user_return_to_menu');
    this.hooks.onReturnToMenu?.();
    this.notifyStateChange();
  }

  private async executeRestorationPipeline(triggerReason: string): Promise<{
    readonly ok: boolean;
    readonly state: WebGLContextRecoveryState;
    readonly contextGeneration: number;
    readonly recoveryGeneration: number;
    readonly stale: boolean;
    readonly failureReason: string | null;
  }> {
    const startMs = this.nowMs();
    const ctxGen = this.contextGeneration;
    const recGen = this.recoveryGeneration;
    const snapshot = this.lastSnapshot;

    if (!snapshot) {
      this.lastFailureReason = 'Missing logical recovery snapshot.';
      this.recoveryFailureCount += 1;
      this.transitionTo('RECOVERY_FAILED', 'missing_logical_snapshot');
      return {
        ok: false,
        state: this.state,
        contextGeneration: ctxGen,
        recoveryGeneration: recGen,
        stale: false,
        failureReason: this.lastFailureReason,
      };
    }

    this.abortActiveWork('starting_new_restoration_attempt');
    const abortCtrl = new AbortController();
    this.activeAbortController = abortCtrl;
    this.resetStepReports();
    this.lastFailureReason = null;

    if (!this.transitionTo('RESTORE_PLANNING', triggerReason)) {
      return {
        ok: false,
        state: this.state,
        contextGeneration: ctxGen,
        recoveryGeneration: recGen,
        stale: true,
        failureReason: `Illegal transition from ${this.state} to RESTORE_PLANNING.`,
      };
    }

    const isStale = (): boolean =>
      abortCtrl.signal.aborted || !this.isGenerationCurrent(ctxGen, recGen);

    const runStep = async <T>(
      stepId: WebGLRestorationStepId,
      fn: () => Promise<T> | T,
    ): Promise<{ ok: true; value: T } | { ok: false; stale: boolean; error: unknown }> => {
      if (isStale()) {
        this.updateStepReport(stepId, 'cancelled', 0, 'Superseded before start');
        return { ok: false, stale: true, error: new Error('STALE_GENERATION') };
      }
      this.updateStepReport(stepId, 'running', 0);
      const t0 = this.nowMs();
      try {
        const value = await fn();
        const dt = this.nowMs() - t0;
        if (isStale()) {
          this.updateStepReport(stepId, 'cancelled', dt, 'Superseded during execution');
          return { ok: false, stale: true, error: new Error('STALE_GENERATION') };
        }
        this.updateStepReport(stepId, 'completed', dt);
        return { ok: true, value };
      } catch (error) {
        const dt = this.nowMs() - t0;
        if (isStale()) {
          this.updateStepReport(stepId, 'cancelled', dt, 'Aborted by newer context loss');
          return { ok: false, stale: true, error };
        }
        const msg = error instanceof Error ? error.message : String(error);
        this.updateStepReport(stepId, 'failed', dt, msg);
        return { ok: false, stale: false, error };
      }
    };

    const failOrDiscard = (
      stepId: WebGLRestorationStepId,
      stale: boolean,
      error: unknown,
    ) => {
      if (stale || isStale()) {
        this.staleCompletionsIgnored += 1;
        this.faultRegistry?.record({
          code: 'STALE_GENERATION',
          subsystem: 'WebGLContextRecoveryManager',
          message: `Discarded stale restoration at step "${stepId}" (ctxGen=${ctxGen}, recGen=${recGen}).`,
          generation: ctxGen,
        });
        return {
          ok: false,
          state: this.state,
          contextGeneration: ctxGen,
          recoveryGeneration: recGen,
          stale: true,
          failureReason: null,
        };
      }
      const msg = error instanceof Error ? error.message : String(error);
      this.lastFailureReason = `Step "${stepId}" failed: ${msg}`;
      this.recoveryFailureCount += 1;
      this.faultRegistry?.recordError(
        error,
        `WebGLContextRecoveryManager.${stepId}`,
        stepId === 'shader_programs' ? 'SHADER_COMPILE_FAILURE' : 'GPU_UPLOAD_FAILURE',
        { generation: ctxGen },
      );
      this.transitionTo('RECOVERY_FAILED', `step_failed_${stepId}`);
      return {
        ok: false,
        state: this.state,
        contextGeneration: ctxGen,
        recoveryGeneration: recGen,
        stale: false,
        failureReason: this.lastFailureReason,
      };
    };

    // Transition from RESTORE_PLANNING -> RESTORING
    this.transitionTo('RESTORING', 'begin_dependency_ordered_restoration');

    const stepParams = {
      contextGeneration: ctxGen,
      recoveryGeneration: recGen,
      snapshot,
      signal: abortCtrl.signal,
    };

    // Step 1: Renderer context state & capability re-query
    const capRes = await runStep('renderer_context_and_capabilities', () =>
      this.hooks.restoreRendererAndCapabilities(stepParams),
    );
    if (!capRes.ok) return failOrDiscard('renderer_context_and_capabilities', capRes.stale, capRes.error);
    this.lastCapabilities = capRes.value;

    // Step 2: Shader programs
    const shaderRes = await runStep('shader_programs', () =>
      this.hooks.restoreShaders(stepParams),
    );
    if (!shaderRes.ok) return failOrDiscard('shader_programs', shaderRes.stale, shaderRes.error);

    // Step 3: Geometry & index buffers
    const geoRes = await runStep('geometry_and_index_buffers', () =>
      this.hooks.restoreGeometryBuffers(stepParams),
    );
    if (!geoRes.ok) return failOrDiscard('geometry_and_index_buffers', geoRes.stale, geoRes.error);

    // Step 4: Selected-preset textures (NEVER downgraded)
    const texRes = await runStep('preset_textures', () =>
      this.hooks.restoreTexturesAtPreset(stepParams),
    );
    if (!texRes.ok) return failOrDiscard('preset_textures', texRes.stale, texRes.error);

    // Step 5: Materials & samplers
    const matRes = await runStep('materials_and_samplers', () =>
      this.hooks.restoreMaterialsAndSamplers(stepParams),
    );
    if (!matRes.ok) return failOrDiscard('materials_and_samplers', matRes.stale, matRes.error);

    // Step 6: Instance buffers & static batches
    const instRes = await runStep('instance_buffers_and_static_batches', () =>
      this.hooks.restoreInstancesAndBatches(stepParams),
    );
    if (!instRes.ok) return failOrDiscard('instance_buffers_and_static_batches', instRes.stale, instRes.error);

    // Step 7: Render targets, exterior/interior mirror targets, shadow maps, VHS post targets
    const rtRes = await runStep('render_targets_mirrors_shadows_post', () =>
      this.hooks.restoreRenderTargetsAndMirrors(stepParams),
    );
    if (!rtRes.ok) return failOrDiscard('render_targets_mirrors_shadows_post', rtRes.stale, rtRes.error);

    // Transition RESTORING -> VALIDATING
    this.transitionTo('VALIDATING', 'validating_active_map_readiness_barrier');

    // Step 8: Active map readiness barrier validation
    const valRes = await runStep('active_map_readiness_barrier', () =>
      this.hooks.validateReadinessBarrier({
        ...stepParams,
        capabilities: this.lastCapabilities,
      }),
    );
    if (!valRes.ok) return failOrDiscard('active_map_readiness_barrier', valRes.stale, valRes.error);

    if (!valRes.value.ready) {
      return failOrDiscard(
        'active_map_readiness_barrier',
        false,
        new Error(valRes.value.reason ?? 'Readiness barrier returned not ready.'),
      );
    }

    if (isStale()) {
      return failOrDiscard('active_map_readiness_barrier', true, new Error('STALE_GENERATION'));
    }

    this.readinessLevel = valRes.value.readinessLevel;
    this.lastRecoveryMs = Number((this.nowMs() - startMs).toFixed(2));
    this.successfulRecoveryCount += 1;
    this.lastFailureReason = null;

    // Transition VALIDATING -> RECOVERED -> resume -> HEALTHY
    this.transitionTo('RECOVERED', 'readiness_barrier_passed');
    this.hooks.onRecoveredResume({
      contextGeneration: ctxGen,
      recoveryGeneration: recGen,
      snapshot,
    });

    if (this.activeAbortController === abortCtrl) {
      this.activeAbortController = null;
    }

    // Complete recovery back into steady-state HEALTHY if no new loss occurred during resume callback
    if (this.state === 'RECOVERED' && this.isGenerationCurrent(ctxGen, recGen)) {
      this.transitionTo('HEALTHY', 'resumed_normal_rendering');
    }

    return {
      ok: true,
      state: this.state,
      contextGeneration: ctxGen,
      recoveryGeneration: recGen,
      stale: false,
      failureReason: null,
    };
  }

  public getDiagnostics(): WebGLContextRecoveryDiagnostics {
    return {
      state: this.state,
      contextLost: this.isContextLost(),
      contextGeneration: this.contextGeneration,
      recoveryGeneration: this.recoveryGeneration,
      canvasAttached: this.attachedCanvas !== null,
      activeCanvasListenerCount: this.attachedCanvas !== null ? 2 : 0,
      lossCount: this.lossCount,
      restoreEventCount: this.restoreEventCount,
      successfulRecoveryCount: this.successfulRecoveryCount,
      recoveryFailureCount: this.recoveryFailureCount,
      overlappingLossCount: this.overlappingLossCount,
      staleCompletionsIgnored: this.staleCompletionsIgnored,
      retryAttemptsUsed: this.retryAttemptsUsed,
      maxRetryAttempts: this.maxRetryAttempts,
      realBrowserEventCount: this.realBrowserEventCount,
      injectedTestEventCount: this.injectedTestEventCount,
      readinessLevel: this.readinessLevel,
      preservedPreset: this.lastSnapshot?.committedPreset ?? null,
      lastRecoveryMs: this.lastRecoveryMs,
      lastFailureReason: this.lastFailureReason,
      canRetry:
        this.state === 'RECOVERY_FAILED' && this.retryAttemptsUsed < this.maxRetryAttempts,
      canReturnToMenu: this.state === 'RECOVERY_FAILED' && Boolean(this.hooks.onReturnToMenu),
      capabilities: this.lastCapabilities ? { ...this.lastCapabilities } : null,
      stepReports: this.stepReports.map((s) => ({ ...s })),
      recentTransitions: this.transitionHistory.slice(-16),
    };
  }

  public dispose(): void {
    if (this.state === 'DISPOSED') return;
    this.clearRestoreWaitTimer();
    this.abortActiveWork('recovery_manager_disposed');
    this.detachCanvas();
    this.transitionTo('DISPOSED', 'engine_disposed');
  }
}
