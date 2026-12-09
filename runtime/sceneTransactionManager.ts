import type { GraphicsQualityPreset } from '../rendering/graphicsPresets';
import type { MemoryReservationRecord } from '../assets/memoryBudget';
import type { AssetManager } from '../assets/assetManager';
import {
  createTransactionRollbackSnapshot,
  verifyTransactionRollbackSnapshot,
  type TransactionRollbackSnapshot,
} from '../core/checkpoint';

export type SceneTransactionStage =
  | 'IDLE'
  | 'PREPARE'
  | 'PLAN'
  | 'RESERVE'
  | 'LOAD'
  | 'VALIDATE'
  | 'COMMIT'
  | 'ROLLBACK'
  | 'CANCELLED'
  | 'FAILED';

export type SceneTransactionKind = 'initial_load' | 'map_transition' | 'preset_switch';

export type SceneResidencyStrategy =
  | 'simultaneous_overlap'
  | 'controlled_unload_with_checkpoint';

export interface SceneTransactionPlanItem {
  readonly itemId: string;
  readonly assetId: string;
  readonly required: boolean;
  /** Exact known byte size if available; `null` when unknown (renders indeterminate progress, NEVER fabricated!). */
  readonly byteLength: number | null;
  readonly cpuPeakBytes: number;
  readonly gpuPeakBytes: number;
}

export interface SceneTransactionPlan {
  readonly mapId: string;
  readonly targetPreset: GraphicsQualityPreset;
  readonly items: readonly SceneTransactionPlanItem[];
  readonly tempProcessingCpuBytes: number;
  readonly tempProcessingGpuBytes: number;
  readonly oldSceneResidentCpuBytes: number;
  readonly oldSceneResidentGpuBytes: number;
  readonly newSceneResidentCpuBytes: number;
  readonly newSceneResidentGpuBytes: number;
}

export interface SceneTransactionProgress {
  readonly active: boolean;
  readonly transactionId: string | null;
  readonly generation: number;
  readonly kind: SceneTransactionKind | null;
  readonly stage: SceneTransactionStage;
  readonly fromMapId: string | null;
  readonly toMapId: string | null;
  readonly committedPreset: GraphicsQualityPreset;
  readonly requestedPreset: GraphicsQualityPreset;
  readonly strategy: SceneResidencyStrategy | null;
  readonly completedItems: number;
  readonly totalItems: number;
  readonly loadedBytes: number;
  readonly totalBytes: number | null;
  readonly knownTotalBytes: boolean;
  readonly indeterminate: boolean;
  readonly progressFraction: number | null;
  readonly waitingForMemory: boolean;
  readonly waitReason: string | null;
  readonly errorCode: string | null;
  readonly errorMessage: string | null;
  readonly canRetry: boolean;
  readonly canCancel: boolean;
}

export interface SceneTransactionHooks {
  /** Captures immutable pre-transition state for safe rollback & controlled-unload recovery. */
  captureRollbackSnapshot: (generation: number) => Omit<TransactionRollbackSnapshot, 'integrityChecksum'>;
  /** Computes exact dependency closure & memory plan for `(toMapId, targetPreset)`. */
  planScene: (params: {
    readonly fromMapId: string;
    readonly toMapId: string;
    readonly targetPreset: GraphicsQualityPreset;
    readonly kind: SceneTransactionKind;
  }) => Promise<SceneTransactionPlan> | SceneTransactionPlan;
  /** Stages one planned item without activating it. Must honor `signal`. */
  loadPlannedItem: (params: {
    readonly item: SceneTransactionPlanItem;
    readonly mapId: string;
    readonly preset: GraphicsQualityPreset;
    readonly generation: number;
    readonly signal: AbortSignal;
  }) => Promise<{ loadedBytes: number; resourceKey: string }>;
  /** Validates all staged items (collision, visuals at exact selected preset, audio/story essentials). */
  validateStagedScene?: (params: {
    readonly mapId: string;
    readonly preset: GraphicsQualityPreset;
    readonly stagedResourceKeys: readonly string[];
    readonly signal: AbortSignal;
  }) => Promise<{ valid: boolean; reason?: string }>;
  /** Releases outgoing scene unused leases (called during controlled unload OR after atomic commit). */
  unloadOutgoingScene: (params: {
    readonly mapId: string;
    readonly keepSharedAndGlobal: boolean;
    readonly reason: string;
  }) => Promise<void> | void;
  /** Atomically activates the newly validated scene & preset at a safe frame boundary. */
  commitScene: (params: {
    readonly mapId: string;
    readonly preset: GraphicsQualityPreset;
    readonly stagedResourceKeys: readonly string[];
    readonly generation: number;
  }) => Promise<void> | void;
  /** Rehydrates the previously committed scene at its exact committed preset on rollback. */
  restoreCommittedScene: (snapshot: TransactionRollbackSnapshot) => Promise<void> | void;
  /** Releases a staged resource key when a transaction cancels or rolls back before commit. */
  releaseStagedResource?: (resourceKey: string) => void;
  /** Optional progress listener for minimal UI overlay / diagnostics updates. */
  onProgress?: (progress: SceneTransactionProgress) => void;
}

export interface SceneTransactionResult {
  readonly ok: boolean;
  readonly transactionId: string;
  readonly generation: number;
  readonly stage: SceneTransactionStage;
  readonly committedMapId: string;
  readonly committedPreset: GraphicsQualityPreset;
  readonly requestedPreset: GraphicsQualityPreset;
  readonly strategy: SceneResidencyStrategy;
  readonly rolledBack: boolean;
  readonly cancelled: boolean;
  readonly errorCode?: string;
  readonly errorMessage?: string;
  readonly stageDurationsMs: Readonly<Record<string, number>>;
}

export interface SceneTransactionDiagnostics {
  readonly committedMapId: string;
  readonly committedPreset: GraphicsQualityPreset;
  readonly requestedPreset: GraphicsQualityPreset;
  readonly currentGeneration: number;
  readonly activeProgress: SceneTransactionProgress;
  readonly commitCount: number;
  readonly rollbackCount: number;
  readonly rollbackFailureCount: number;
  readonly cancelCount: number;
  readonly failureCount: number;
  readonly controlledUnloadCount: number;
  readonly staleCommitsRejected: number;
  readonly memoryWaitEvents: number;
  readonly lastStageDurationsMs: Readonly<Record<string, number>>;
}

/**
 * Transactional Scene & Graphics Preset Loading Manager (FRE-25).
 *
 * Implements the canonical 7-stage transaction lifecycle:
 * `PREPARE -> PLAN -> RESERVE -> LOAD -> VALIDATE -> COMMIT` (+ `ROLLBACK` / `CANCELLED` / `FAILED`).
 *
 * Mandatory guarantees:
 * - Previously committed scene and `committedPreset` remain valid until the next transaction commits.
 * - Accounts for simultaneous old+new scene residency + temporary processing RAM; when overlap does
 *   not fit within safe memory budgets, executes `controlled_unload_with_checkpoint` (captures
 *   verified rollback snapshot FIRST, releases outgoing unused assets, then stages new scene).
 * - Never commits partially loaded scenes and never silently downgrades the requested preset.
 * - Rapid repeated switches cancel earlier generations; latest generation wins (`staleCommits === 0`).
 * - Exposes true work/byte progress (indeterminate when byte totals are unknown; zero fake percents).
 */
export class SceneTransactionManager {
  private readonly assetManager: AssetManager;
  private readonly hooks: SceneTransactionHooks;

  private committedMapId: string;
  private committedPreset: GraphicsQualityPreset;
  private requestedPreset: GraphicsQualityPreset;
  private generation = 0;

  private activeAbortController: AbortController | null = null;
  private activeTransactionId: string | null = null;
  private activeStage: SceneTransactionStage = 'IDLE';
  private lastProgress: SceneTransactionProgress;
  private lastFailedRequest: {
    kind: SceneTransactionKind;
    toMapId: string;
    requestedPreset: GraphicsQualityPreset;
  } | null = null;

  // Diagnostics
  private commitCount = 0;
  private rollbackCount = 0;
  private rollbackFailureCount = 0;
  private cancelCount = 0;
  private failureCount = 0;
  private controlledUnloadCount = 0;
  private staleCommitsRejected = 0;
  private memoryWaitEvents = 0;
  private lastStageDurationsMs: Record<string, number> = {};

  constructor(
    assetManager: AssetManager,
    hooks: SceneTransactionHooks,
    initial: { mapId: string; preset: GraphicsQualityPreset },
  ) {
    this.assetManager = assetManager;
    this.hooks = hooks;
    this.committedMapId = initial.mapId;
    this.committedPreset = initial.preset;
    this.requestedPreset = initial.preset;
    this.lastProgress = this.createIdleProgress();
  }

  private nowMs(): number {
    return typeof performance !== 'undefined' ? performance.now() : Date.now();
  }

  private createIdleProgress(): SceneTransactionProgress {
    return {
      active: false,
      transactionId: null,
      generation: this.generation,
      kind: null,
      stage: 'IDLE',
      fromMapId: this.committedMapId,
      toMapId: this.committedMapId,
      committedPreset: this.committedPreset,
      requestedPreset: this.requestedPreset,
      strategy: null,
      completedItems: 0,
      totalItems: 0,
      loadedBytes: 0,
      totalBytes: 0,
      knownTotalBytes: true,
      indeterminate: false,
      progressFraction: null,
      waitingForMemory: false,
      waitReason: null,
      errorCode: null,
      errorMessage: null,
      canRetry: false,
      canCancel: false,
    };
  }

  private emitProgress(next: SceneTransactionProgress): void {
    this.lastProgress = next;
    this.activeStage = next.stage;
    this.hooks.onProgress?.(next);
  }

  public getCommittedMapId(): string {
    return this.committedMapId;
  }

  public getCommittedPreset(): GraphicsQualityPreset {
    return this.committedPreset;
  }

  public getRequestedPreset(): GraphicsQualityPreset {
    return this.requestedPreset;
  }

  public getProgress(): SceneTransactionProgress {
    return this.lastProgress;
  }

  public cancelActiveTransaction(reason = 'user_cancelled'): boolean {
    if (!this.activeAbortController || this.activeAbortController.signal.aborted) {
      return false;
    }
    this.activeAbortController.abort(reason);
    return true;
  }

  public async retryLastFailed(): Promise<SceneTransactionResult | null> {
    if (!this.lastFailedRequest) return null;
    const req = this.lastFailedRequest;
    return this.beginTransaction(req);
  }

  /**
   * Executes a full transactional scene or graphics preset transition.
   * Supersedes any currently in-flight transaction cleanly so rapid switch spam converges
   * deterministically on the latest generation without partial commits or leaked leases.
   */
  public async beginTransaction(request: {
    readonly kind: SceneTransactionKind;
    readonly toMapId: string;
    readonly requestedPreset: GraphicsQualityPreset;
  }): Promise<SceneTransactionResult> {
    // Supersede any in-flight transaction immediately
    if (this.activeAbortController && !this.activeAbortController.signal.aborted) {
      this.activeAbortController.abort('superseded_by_newer_transaction');
    }

    const gen = ++this.generation;
    const txnId = `txn_${gen}_${request.kind}_${request.toMapId}_${request.requestedPreset}`;
    const abortCtrl = new AbortController();
    this.activeAbortController = abortCtrl;
    this.activeTransactionId = txnId;
    this.requestedPreset = request.requestedPreset;

    const fromMapId = this.committedMapId;
    const priorPreset = this.committedPreset;
    const stageDurationsMs: Record<string, number> = {};
    let stageStartMs = this.nowMs();
    let strategy: SceneResidencyStrategy = 'simultaneous_overlap';
    let unloadedOldScene = false;
    let reservationRecord: MemoryReservationRecord | null = null;
    const stagedResourceKeys: string[] = [];

    const markStage = (
      stage: SceneTransactionStage,
      patch: Partial<SceneTransactionProgress> = {},
    ) => {
      const now = this.nowMs();
      if (this.activeStage !== 'IDLE') {
        stageDurationsMs[this.activeStage] = Number((now - stageStartMs).toFixed(2));
      }
      stageStartMs = now;

      const totalItems = patch.totalItems ?? this.lastProgress.totalItems;
      const completedItems = patch.completedItems ?? this.lastProgress.completedItems;
      const knownTotalBytes = patch.knownTotalBytes ?? this.lastProgress.knownTotalBytes;
      const totalBytes = patch.totalBytes !== undefined ? patch.totalBytes : this.lastProgress.totalBytes;
      const loadedBytes = patch.loadedBytes ?? this.lastProgress.loadedBytes;

      let indeterminate = patch.indeterminate ?? false;
      let progressFraction: number | null = null;
      if (!knownTotalBytes && totalItems === 0) {
        indeterminate = true;
        progressFraction = null;
      } else if (knownTotalBytes && totalBytes !== null && totalBytes > 0) {
        progressFraction = Math.max(0, Math.min(1, loadedBytes / totalBytes));
      } else if (knownTotalBytes && totalItems > 0) {
        progressFraction = Math.max(0, Math.min(1, completedItems / totalItems));
      } else {
        // Unknown byte totals -> explicitly indeterminate (NEVER fabricate smooth byte percent!)
        indeterminate = true;
        progressFraction = null;
      }

      this.emitProgress({
        active:
          stage !== 'IDLE' &&
          stage !== 'COMMIT' &&
          stage !== 'CANCELLED' &&
          stage !== 'FAILED',
        transactionId: txnId,
        generation: gen,
        kind: request.kind,
        stage,
        fromMapId,
        toMapId: request.toMapId,
        committedPreset: this.committedPreset,
        requestedPreset: request.requestedPreset,
        strategy,
        completedItems,
        totalItems,
        loadedBytes,
        totalBytes,
        knownTotalBytes,
        indeterminate,
        progressFraction,
        waitingForMemory: patch.waitingForMemory ?? false,
        waitReason: patch.waitReason ?? null,
        errorCode: patch.errorCode ?? null,
        errorMessage: patch.errorMessage ?? null,
        canRetry: patch.canRetry ?? false,
        canCancel:
          stage === 'PREPARE' ||
          stage === 'PLAN' ||
          stage === 'RESERVE' ||
          stage === 'LOAD' ||
          stage === 'VALIDATE',
      });
    };

    const isStaleOrCancelled = (): boolean =>
      abortCtrl.signal.aborted || this.generation !== gen;

    let rollbackSnapshot: TransactionRollbackSnapshot | null = null;

    const executeRollback = async (
      errorCode: string,
      errorMessage: string,
      isCancel: boolean,
    ): Promise<SceneTransactionResult> => {
      // Release any staged resources & reservation token cleanly
      for (const rk of stagedResourceKeys) {
        this.hooks.releaseStagedResource?.(rk);
      }
      stagedResourceKeys.length = 0;

      if (reservationRecord) {
        this.assetManager.memoryBudget.ledger.releaseReservation(
          reservationRecord.reservationId,
        );
        reservationRecord = null;
      }

      // If this transaction was superseded by a newer generation, exit quietly without overwriting newer progress!
      if (this.generation !== gen) {
        this.staleCommitsRejected += 1;
        this.cancelCount += 1;
        return {
          ok: false,
          transactionId: txnId,
          generation: gen,
          stage: 'CANCELLED',
          committedMapId: this.committedMapId,
          committedPreset: this.committedPreset,
          requestedPreset: request.requestedPreset,
          strategy,
          rolledBack: false,
          cancelled: true,
          errorCode: 'SUPERSEDED',
          errorMessage: 'Superseded by newer transaction generation.',
          stageDurationsMs,
        };
      }

      markStage('ROLLBACK', {
        errorCode,
        errorMessage,
        waitingForMemory: false,
      });

      let rolledBack = true;
      if (unloadedOldScene && rollbackSnapshot) {
        try {
          if (!verifyTransactionRollbackSnapshot(rollbackSnapshot)) {
            throw new Error('ROLLBACK_SNAPSHOT_CORRUPT');
          }
          await this.hooks.restoreCommittedScene(rollbackSnapshot);
        } catch (restoreErr) {
          // If superseded while restoring, exit cleanly without corrupting newer transaction progress
          if (this.generation !== gen) {
            this.staleCommitsRejected += 1;
            this.cancelCount += 1;
            return {
              ok: false,
              transactionId: txnId,
              generation: gen,
              stage: 'CANCELLED',
              committedMapId: this.committedMapId,
              committedPreset: this.committedPreset,
              requestedPreset: request.requestedPreset,
              strategy,
              rolledBack: false,
              cancelled: true,
              errorCode: 'SUPERSEDED',
              errorMessage: 'Superseded during rollback restore.',
              stageDurationsMs,
            };
          }
          rolledBack = false;
          this.rollbackFailureCount += 1;
          this.failureCount += 1;
          const restoreMsg =
            restoreErr instanceof Error ? restoreErr.message : String(restoreErr);
          this.lastFailedRequest = { ...request };
          markStage('FAILED', {
            errorCode: 'ROLLBACK_FAILED',
            errorMessage: `Rollback failed after "${errorMessage}": ${restoreMsg}`,
            canRetry: true,
          });
          this.lastStageDurationsMs = { ...stageDurationsMs };
          return {
            ok: false,
            transactionId: txnId,
            generation: gen,
            stage: 'FAILED',
            committedMapId: this.committedMapId,
            committedPreset: this.committedPreset,
            requestedPreset: request.requestedPreset,
            strategy,
            rolledBack: false,
            cancelled: isCancel,
            errorCode: 'ROLLBACK_FAILED',
            errorMessage: `Rollback failed: ${restoreMsg}`,
            stageDurationsMs,
          };
        }
      }

      // CRITICAL: Re-check generation AFTER awaiting restoreCommittedScene so a superseded rollback
      // can NEVER overwrite committedMapId/committedPreset or progress of a newer active transaction!
      if (this.generation !== gen) {
        this.staleCommitsRejected += 1;
        this.cancelCount += 1;
        return {
          ok: false,
          transactionId: txnId,
          generation: gen,
          stage: 'CANCELLED',
          committedMapId: this.committedMapId,
          committedPreset: this.committedPreset,
          requestedPreset: request.requestedPreset,
          strategy,
          rolledBack,
          cancelled: true,
          errorCode: 'SUPERSEDED',
          errorMessage: 'Superseded by newer transaction generation after rollback.',
          stageDurationsMs,
        };
      }

      // Restore committed policy explicitly (NEVER silently downgrade committedPreset!)
      this.committedMapId = fromMapId;
      this.committedPreset = priorPreset;

      if (isCancel) {
        this.cancelCount += 1;
        markStage('CANCELLED', {
          errorCode,
          errorMessage,
          canRetry: true,
        });
      } else {
        this.rollbackCount += 1;
        this.failureCount += 1;
        this.lastFailedRequest = { ...request };
        markStage('FAILED', {
          errorCode,
          errorMessage,
          canRetry: true,
        });
      }

      this.lastStageDurationsMs = { ...stageDurationsMs };
      return {
        ok: false,
        transactionId: txnId,
        generation: gen,
        stage: isCancel ? 'CANCELLED' : 'FAILED',
        committedMapId: this.committedMapId,
        committedPreset: this.committedPreset,
        requestedPreset: request.requestedPreset,
        strategy,
        rolledBack,
        cancelled: isCancel,
        errorCode,
        errorMessage,
        stageDurationsMs,
      };
    };

    try {
      // STAGE 1: PREPARE — capture immutable verified rollback snapshot before mutating anything
      markStage('PREPARE', {
        completedItems: 0,
        totalItems: 0,
        loadedBytes: 0,
        totalBytes: null,
        knownTotalBytes: false,
        indeterminate: true,
      });

      rollbackSnapshot = createTransactionRollbackSnapshot(
        this.hooks.captureRollbackSnapshot(gen),
      );

      if (isStaleOrCancelled()) {
        return executeRollback('CANCELLED_IN_PREPARE', 'Transaction cancelled during PREPARE.', true);
      }

      // STAGE 2: PLAN — compute exact dependency closure and memory budget overlap
      markStage('PLAN');
      const plan = await this.hooks.planScene({
        fromMapId,
        toMapId: request.toMapId,
        targetPreset: request.requestedPreset,
        kind: request.kind,
      });

      if (isStaleOrCancelled()) {
        return executeRollback('CANCELLED_IN_PLAN', 'Transaction cancelled during PLAN.', true);
      }

      const allBytesKnown = plan.items.every((it) => it.byteLength !== null);
      const totalKnownBytes = allBytesKnown
        ? plan.items.reduce((acc, it) => acc + (it.byteLength ?? 0), 0)
        : null;

      // STAGE 3: RESERVE — evaluate simultaneous overlap vs controlled-unload-with-checkpoint
      const newPeakCpu =
        plan.newSceneResidentCpuBytes + plan.tempProcessingCpuBytes;
      const newPeakGpu =
        plan.newSceneResidentGpuBytes + plan.tempProcessingGpuBytes;

      markStage('RESERVE', {
        completedItems: 0,
        totalItems: plan.items.length,
        loadedBytes: 0,
        totalBytes: totalKnownBytes,
        knownTotalBytes: allBytesKnown,
        indeterminate: !allBytesKnown,
      });

      const isUnified = this.assetManager.memoryBudget.getHardwareResourceBudget().unifiedMemoryArchitecture;
      const newPeakUnified = isUnified ? newPeakCpu + newPeakGpu : Math.max(newPeakCpu, newPeakGpu);

      let admission = this.assetManager.memoryBudget.ledger.tryReserve({
        key: `scene:${request.toMapId}:${request.requestedPreset}`,
        ownerId: `${txnId}:reserve`,
        priority: 'critical',
        bytes: { cpu: newPeakCpu, gpu: newPeakGpu, unified: newPeakUnified },
      });

      if (!admission.admitted) {
        // First reclaim idle LRU cache without touching committed active scene
        this.assetManager.evictUnderMemoryPressure();
        admission = this.assetManager.memoryBudget.ledger.tryReserve({
          key: `scene:${request.toMapId}:${request.requestedPreset}`,
          ownerId: `${txnId}:reserve`,
          priority: 'critical',
          bytes: { cpu: newPeakCpu, gpu: newPeakGpu, unified: newPeakUnified },
        });
      }

      // Simultaneous old+new overlap cannot fit -> execute documented controlled unload after verified snapshot!
      if (!admission.admitted) {
        strategy = 'controlled_unload_with_checkpoint';
        this.controlledUnloadCount += 1;
        this.memoryWaitEvents += 1;

        markStage('RESERVE', {
          completedItems: 0,
          totalItems: plan.items.length,
          loadedBytes: 0,
          totalBytes: totalKnownBytes,
          knownTotalBytes: allBytesKnown,
          indeterminate: !allBytesKnown,
          waitingForMemory: true,
          waitReason:
            'Simultaneous old/new scene overlap exceeds safe budget; releasing outgoing scene after verified checkpoint snapshot.',
        });

        // Release outgoing scene non-global/non-shared leases to reclaim budget without exceeding limits
        await this.hooks.unloadOutgoingScene({
          mapId: fromMapId,
          keepSharedAndGlobal: true,
          reason: `controlled_unload_${txnId}`,
        });
        unloadedOldScene = true;
        if (isStaleOrCancelled()) {
          return executeRollback('CANCELLED_IN_RESERVE', 'Transaction cancelled during controlled unload.', true);
        }
        this.assetManager.evictUnderMemoryPressure();

        admission = this.assetManager.memoryBudget.ledger.tryReserve({
          key: `scene:${request.toMapId}:${request.requestedPreset}`,
          ownerId: `${txnId}:reserve_post_unload`,
          priority: 'critical',
          bytes: { cpu: newPeakCpu, gpu: newPeakGpu, unified: newPeakUnified },
        });
      }

      if (!admission.admitted || !admission.reservation) {
        return executeRollback(
          'MEMORY_ADMISSION_FAILED',
          `Requested scene "${request.toMapId}" at preset "${request.requestedPreset}" exceeds safe memory budget (${admission.status}).`,
          false,
        );
      }

      reservationRecord = admission.reservation;

      if (isStaleOrCancelled()) {
        return executeRollback('CANCELLED_IN_RESERVE', 'Transaction cancelled during RESERVE.', true);
      }

      // STAGE 4: LOAD — stage every planned dependency without activating!
      let completedItems = 0;
      let loadedBytes = 0;

      markStage('LOAD', {
        completedItems,
        totalItems: plan.items.length,
        loadedBytes,
        totalBytes: totalKnownBytes,
        knownTotalBytes: allBytesKnown,
        indeterminate: !allBytesKnown,
        waitingForMemory: false,
      });

      for (const item of plan.items) {
        if (isStaleOrCancelled()) {
          return executeRollback('CANCELLED_IN_LOAD', 'Transaction cancelled during LOAD.', true);
        }

        const loaded = await this.hooks.loadPlannedItem({
          item,
          mapId: request.toMapId,
          preset: request.requestedPreset,
          generation: gen,
          signal: abortCtrl.signal,
        });

        stagedResourceKeys.push(loaded.resourceKey);
        completedItems += 1;
        loadedBytes += Math.max(0, loaded.loadedBytes);

        markStage('LOAD', {
          completedItems,
          totalItems: plan.items.length,
          loadedBytes,
          totalBytes: totalKnownBytes,
          knownTotalBytes: allBytesKnown,
          indeterminate: !allBytesKnown,
          waitingForMemory: false,
        });
      }

      // STAGE 5: VALIDATE — ensure zero missing required dependencies before commit
      markStage('VALIDATE', {
        completedItems,
        totalItems: plan.items.length,
        loadedBytes,
        totalBytes: totalKnownBytes,
        knownTotalBytes: allBytesKnown,
        indeterminate: !allBytesKnown,
      });

      if (isStaleOrCancelled()) {
        return executeRollback('CANCELLED_IN_VALIDATE', 'Transaction cancelled during VALIDATE.', true);
      }

      if (this.hooks.validateStagedScene) {
        const val = await this.hooks.validateStagedScene({
          mapId: request.toMapId,
          preset: request.requestedPreset,
          stagedResourceKeys,
          signal: abortCtrl.signal,
        });
        if (!val.valid) {
          return executeRollback(
            'VALIDATION_FAILED',
            val.reason ?? 'Scene validation failed before commit.',
            false,
          );
        }
      }

      // Final generation barrier immediately before atomic commit!
      if (isStaleOrCancelled()) {
        return executeRollback('CANCELLED_BEFORE_COMMIT', 'Superseded right before COMMIT.', true);
      }

      // STAGE 6: COMMIT — atomic swap of active map + committedPreset, release unused old resources
      await this.hooks.commitScene({
        mapId: request.toMapId,
        preset: request.requestedPreset,
        stagedResourceKeys,
        generation: gen,
      });

      if (this.generation !== gen) {
        if (reservationRecord) {
          this.assetManager.memoryBudget.ledger.releaseReservation(reservationRecord.reservationId);
          reservationRecord = null;
        }
        this.staleCommitsRejected += 1;
        this.cancelCount += 1;
        return {
          ok: false,
          transactionId: txnId,
          generation: gen,
          stage: 'CANCELLED',
          committedMapId: this.committedMapId,
          committedPreset: this.committedPreset,
          requestedPreset: request.requestedPreset,
          strategy,
          rolledBack: false,
          cancelled: true,
          errorCode: 'SUPERSEDED',
          errorMessage: 'Superseded during commitScene await.',
          stageDurationsMs,
        };
      }

      if (reservationRecord) {
        const resUnified = isUnified
          ? plan.newSceneResidentCpuBytes + plan.newSceneResidentGpuBytes
          : Math.max(plan.newSceneResidentCpuBytes, plan.newSceneResidentGpuBytes);
        this.assetManager.memoryBudget.ledger.commitReservation(
          reservationRecord.reservationId,
          {
            cpu: plan.newSceneResidentCpuBytes,
            gpu: plan.newSceneResidentGpuBytes,
            unified: resUnified,
          },
        );
        reservationRecord = null;
      }

      if (!unloadedOldScene && (fromMapId !== request.toMapId || priorPreset !== request.requestedPreset)) {
        await this.hooks.unloadOutgoingScene({
          mapId: fromMapId,
          keepSharedAndGlobal: true,
          reason: `post_commit_release_${txnId}`,
        });
      }

      this.committedMapId = request.toMapId;
      this.committedPreset = request.requestedPreset;
      this.lastFailedRequest = null;
      this.commitCount += 1;

      markStage('COMMIT', {
        completedItems,
        totalItems: plan.items.length,
        loadedBytes,
        totalBytes: totalKnownBytes,
        knownTotalBytes: allBytesKnown,
        indeterminate: false,
      });

      const finalNow = this.nowMs();
      stageDurationsMs.COMMIT = Number((finalNow - stageStartMs).toFixed(2));
      this.lastStageDurationsMs = { ...stageDurationsMs };

      return {
        ok: true,
        transactionId: txnId,
        generation: gen,
        stage: 'COMMIT',
        committedMapId: this.committedMapId,
        committedPreset: this.committedPreset,
        requestedPreset: request.requestedPreset,
        strategy,
        rolledBack: false,
        cancelled: false,
        stageDurationsMs,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const isCancel = abortCtrl.signal.aborted || msg.toLowerCase().includes('abort');
      return executeRollback(isCancel ? 'CANCELLED' : 'LOAD_ERROR', msg, isCancel);
    } finally {
      if (this.activeTransactionId === txnId) {
        this.activeAbortController = null;
        this.activeTransactionId = null;
      }
    }
  }

  public getDiagnostics(): SceneTransactionDiagnostics {
    return {
      committedMapId: this.committedMapId,
      committedPreset: this.committedPreset,
      requestedPreset: this.requestedPreset,
      currentGeneration: this.generation,
      activeProgress: this.lastProgress,
      commitCount: this.commitCount,
      rollbackCount: this.rollbackCount,
      rollbackFailureCount: this.rollbackFailureCount,
      cancelCount: this.cancelCount,
      failureCount: this.failureCount,
      controlledUnloadCount: this.controlledUnloadCount,
      staleCommitsRejected: this.staleCommitsRejected,
      memoryWaitEvents: this.memoryWaitEvents,
      lastStageDurationsMs: { ...this.lastStageDurationsMs },
    };
  }
}
