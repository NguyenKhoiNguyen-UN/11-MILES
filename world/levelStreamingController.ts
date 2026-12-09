import type { GraphicsQualityPreset } from '../rendering/graphicsPresets';
import type { AssetLoadPriority } from '../assets/loadingQueue';
import type { MemoryReservationRecord } from '../assets/memoryBudget';
import type { AssetManager } from '../assets/assetManager';
import type { WorldPartitionCell, WorldPartitionIndex } from './worldPartition';

/**
 * Authoritative 8-state Level Streaming lifecycle per Phase 10.2.2-A4 §4 / FRE-02.
 */
export type LevelChunkLifecycleState =
  | 'UNLOADED'
  | 'REQUESTED'
  | 'QUEUED'
  | 'LOADING'
  | 'READY'
  | 'ACTIVE'
  | 'RETIRING'
  | 'FAILED';

export const LEGAL_LEVEL_CHUNK_TRANSITIONS: Readonly<
  Record<LevelChunkLifecycleState, readonly LevelChunkLifecycleState[]>
> = {
  UNLOADED: ['REQUESTED'],
  REQUESTED: ['QUEUED', 'RETIRING', 'FAILED', 'UNLOADED'],
  QUEUED: ['LOADING', 'RETIRING', 'FAILED', 'UNLOADED'],
  LOADING: ['READY', 'RETIRING', 'FAILED', 'UNLOADED'],
  READY: ['ACTIVE', 'RETIRING', 'FAILED', 'UNLOADED'],
  ACTIVE: ['RETIRING', 'FAILED'],
  RETIRING: ['UNLOADED', 'REQUESTED'],
  FAILED: ['REQUESTED', 'RETIRING', 'UNLOADED'],
};

export function isLegalChunkStateTransition(
  from: LevelChunkLifecycleState,
  to: LevelChunkLifecycleState,
): boolean {
  if (from === to) return true;
  return LEGAL_LEVEL_CHUNK_TRANSITIONS[from].includes(to);
}

export type CellLoadIntent = 'active' | 'prefetch';

export interface CellDependencyLoadResult {
  readonly resourceKey: string;
  readonly assetId: string;
  readonly cpuBytes: number;
  readonly gpuBytes: number;
  readonly shared: boolean;
}

export interface LevelStreamingLoaderAdapter {
  /**
   * Loads one required asset/dependency for a cell at the fixed selected `preset`.
   * Implementations MUST honor `signal` for cancellation and never downgrade `preset`.
   */
  loadCellAsset: (params: {
    readonly mapId: string;
    readonly cellId: string;
    readonly assetId: string;
    readonly preset: GraphicsQualityPreset;
    readonly priority: AssetLoadPriority;
    readonly intent: CellLoadIntent;
    readonly generation: number;
    readonly signal: AbortSignal;
  }) => Promise<CellDependencyLoadResult>;
  /** Validates/stages required collision dependencies for the cell (never stripped for visual RAM). */
  stageCollision?: (params: {
    readonly mapId: string;
    readonly cellId: string;
    readonly collisionDependencyIds: readonly string[];
    readonly signal: AbortSignal;
  }) => Promise<{ ready: boolean; error?: string }>;
  /** Validates/stages story trigger dependencies for the cell (idempotent; never duplicates events). */
  stageStory?: (params: {
    readonly mapId: string;
    readonly cellId: string;
    readonly storyDependencyIds: readonly string[];
    readonly signal: AbortSignal;
  }) => Promise<{ ready: boolean; error?: string }>;
  /** Releases a previously acquired resource lease key. */
  releaseCellAsset?: (resourceKey: string, assetId: string) => void;
  /** Optional estimate of incremental peak memory per cell for reservation admission. */
  estimateCellMemoryBytes?: (
    cell: WorldPartitionCell,
    preset: GraphicsQualityPreset,
  ) => { cpu: number; gpu: number };
}

export interface StreamingCellRecord {
  readonly key: string;
  readonly mapId: string;
  readonly cellId: string;
  readonly chunkIndex: number;
  readonly preset: GraphicsQualityPreset;
  generation: number;
  intent: CellLoadIntent;
  state: LevelChunkLifecycleState;
  collisionReady: boolean;
  storyReady: boolean;
  requiredAssetsReady: boolean;
  renderedVisible: boolean;
  readonly acquiredResourceKeys: Set<string>;
  readonly acquiredAssetIds: Set<string>;
  reservationRecord: MemoryReservationRecord | null;
  abortController: AbortController | null;
  inFlightPromise: Promise<StreamingCellRecord> | null;
  errorReason: string | null;
  lastTransitionAtMs: number;
  stageDurationMs: number;
}

export interface LevelStreamingReconcileResult {
  readonly mapId: string;
  readonly generation: number;
  readonly activeCellIds: readonly string[];
  readonly readyPrefetchCellIds: readonly string[];
  readonly blockingSeamWait: boolean;
  readonly waitingActiveCellIds: readonly string[];
  readonly failedActiveCellIds: readonly string[];
  readonly retiredCellIds: readonly string[];
}

export interface LevelStreamingDiagnostics {
  readonly generation: number;
  readonly activeMapId: string | null;
  readonly residentCellCount: number;
  readonly activeCellCount: number;
  readonly prefetchedReadyCount: number;
  readonly loadingCellCount: number;
  readonly failedCellCount: number;
  readonly requestCount: number;
  readonly deduplicatedRequestCount: number;
  readonly releaseCount: number;
  readonly staleCompletionsRejected: number;
  readonly illegalTransitionsRejected: number;
  readonly transitionWaitCount: number;
  readonly sharedResourceSurvivals: number;
  readonly cellStates: Readonly<Record<string, LevelChunkLifecycleState>>;
  readonly perCellStageTimeMs: Readonly<Record<string, number>>;
}

/**
 * Map-Local Level Streaming Controller (FRE-02).
 *
 * Coordinates the canonical 8-state chunk lifecycle under ONE streaming owner:
 * - Integrates with `WorldPartitionIndex`, `AssetManager` (ref-counted leases, memory budget, FAMF),
 *   and `WorldChunkStreamer`.
 * - Enforces legal state transitions, concurrent request deduplication, generation-token stale
 *   rejection, shared-resource lease survival across overlapping cells, and strict separation of
 *   prefetch-only (`READY`, never visible) vs active (`ACTIVE`, visible) cells.
 */
export class LevelStreamingController {
  private readonly partition: WorldPartitionIndex;
  private readonly assetManager?: AssetManager;
  private readonly loader: LevelStreamingLoaderAdapter;
  private readonly cells = new Map<string, StreamingCellRecord>();
  private readonly sharedResourceRefCounts = new Map<string, number>();

  private generation = 1;
  private activeMapId: string | null = null;

  // Diagnostics counters
  private requestCount = 0;
  private deduplicatedRequestCount = 0;
  private releaseCount = 0;
  private staleCompletionsRejected = 0;
  private illegalTransitionsRejected = 0;
  private transitionWaitCount = 0;
  private sharedResourceSurvivals = 0;

  constructor(
    partition: WorldPartitionIndex,
    options?: {
      assetManager?: AssetManager;
      loader?: LevelStreamingLoaderAdapter;
    },
  ) {
    this.partition = partition;
    this.assetManager = options?.assetManager;
    this.loader = options?.loader ?? this.createDefaultLoader();
  }

  private nowMs(): number {
    return typeof performance !== 'undefined' ? performance.now() : Date.now();
  }

  private cellKey(mapId: string, cellId: string): string {
    return `${mapId}::${cellId}`;
  }

  private createDefaultLoader(): LevelStreamingLoaderAdapter {
    return {
      loadCellAsset: async ({ mapId, cellId, assetId, preset, signal }) => {
        if (signal.aborted) {
          throw new Error(`Aborted load for ${mapId}:${cellId}:${assetId}`);
        }
        const allowed = this.partition.isAssetAllowedInMap(mapId, assetId);
        if (!allowed.allowed) {
          this.partition.recordUnrelatedFetchBlocked();
          throw new Error(
            `UNRELATED_MAP_ASSET: Asset "${assetId}" is not authorized in map "${mapId}".`,
          );
        }
        const resourceKey = `cell_asset:${preset}:${assetId}`;
        if (this.assetManager) {
          const existing = this.assetManager.lifecycle.get(resourceKey);
          if (existing) {
            this.assetManager.lifecycle.acquire(resourceKey);
          } else {
            this.assetManager.lifecycle.register({
              key: resourceKey,
              assetId,
              kind: 'model_prototype',
              resource: { assetId, preset, procedural: true },
              estimatedCpuBytes: 16 * 1024,
              estimatedGpuBytes: 32 * 1024,
              shared: allowed.scope !== 'map_local',
              protectedResource: allowed.scope === 'global',
              sceneTag: mapId,
              initialRefCount: 1,
            });
          }
        }
        return {
          resourceKey,
          assetId,
          cpuBytes: 16 * 1024,
          gpuBytes: 32 * 1024,
          shared: allowed.scope !== 'map_local',
        };
      },
      releaseCellAsset: (resourceKey) => {
        this.assetManager?.releaseResource(resourceKey);
      },
    };
  }

  public getGeneration(): number {
    return this.generation;
  }

  /**
   * Advances streaming generation (e.g. on map transition, preset switch, or teleport).
   * Cancels all in-flight loads from previous generations so stale completions cannot commit.
   */
  public advanceGeneration(reason?: string): number {
    this.generation += 1;
    for (const rec of this.cells.values()) {
      if (rec.abortController && !rec.abortController.signal.aborted) {
        rec.abortController.abort(reason ?? `generation_${this.generation}`);
      }
    }
    return this.generation;
  }

  public getCellRecord(mapId: string, cellId: string): StreamingCellRecord | undefined {
    return this.cells.get(this.cellKey(mapId, cellId));
  }

  public getSharedResourceRefCount(resourceKey: string): number {
    return this.sharedResourceRefCounts.get(resourceKey) ?? 0;
  }

  /**
   * Validates and applies a legal chunk lifecycle state transition.
   */
  public transitionCellState(
    rec: StreamingCellRecord,
    next: LevelChunkLifecycleState,
  ): boolean {
    if (!isLegalChunkStateTransition(rec.state, next)) {
      this.illegalTransitionsRejected += 1;
      return false;
    }
    const now = this.nowMs();
    rec.stageDurationMs = Number((now - rec.lastTransitionAtMs).toFixed(2));
    rec.lastTransitionAtMs = now;
    rec.state = next;
    rec.renderedVisible = next === 'ACTIVE';
    return true;
  }

  /**
   * Requests a cell for either `'active'` or `'prefetch'` intent at the fixed selected `preset`.
   * - Deduplicates concurrent in-flight requests for the same `(mapId, cellId, preset, generation)`.
   * - Prefetch-only cells NEVER transition to `ACTIVE` and NEVER render (`renderedVisible === false`).
   * - Active cells ONLY transition to `ACTIVE` once required assets, collision, and story are ready.
   */
  public requestCell(params: {
    readonly mapId: string;
    readonly cellId: string;
    readonly preset: GraphicsQualityPreset;
    readonly intent: CellLoadIntent;
    readonly priority?: AssetLoadPriority;
  }): Promise<StreamingCellRecord> {
    const cell = this.partition.getCell(params.mapId, params.cellId);
    if (!cell) {
      return Promise.reject(
        new Error(`LevelStreamingController: unknown cell "${params.mapId}:${params.cellId}".`),
      );
    }

    const key = this.cellKey(params.mapId, params.cellId);
    const existing = this.cells.get(key);
    const currentGen = this.generation;

    // Deduplicate concurrent or already-ready requests matching preset & generation
    if (
      existing &&
      existing.preset === params.preset &&
      existing.generation === currentGen &&
      existing.state !== 'UNLOADED' &&
      existing.state !== 'RETIRING' &&
      existing.state !== 'FAILED'
    ) {
      this.deduplicatedRequestCount += 1;
      if (params.intent === 'active' && existing.intent === 'prefetch') {
        existing.intent = 'active';
        if (existing.state === 'READY') {
          this.tryActivateCell(existing);
        }
      }
      return existing.inFlightPromise ?? Promise.resolve(existing);
    }

    // If re-requesting a retiring/failed/old-preset cell, retire cleanly first
    if (existing && existing.state !== 'UNLOADED') {
      this.retireCell(params.mapId, params.cellId, 'superseded_request');
    }

    this.requestCount += 1;
    const now = this.nowMs();
    const rec: StreamingCellRecord = {
      key,
      mapId: params.mapId,
      cellId: params.cellId,
      chunkIndex: cell.chunkIndex,
      preset: params.preset,
      generation: currentGen,
      intent: params.intent,
      state: 'UNLOADED',
      collisionReady: false,
      storyReady: false,
      requiredAssetsReady: false,
      renderedVisible: false,
      acquiredResourceKeys: new Set<string>(),
      acquiredAssetIds: new Set<string>(),
      reservationRecord: null,
      abortController: new AbortController(),
      inFlightPromise: null,
      errorReason: null,
      lastTransitionAtMs: now,
      stageDurationMs: 0,
    };
    this.cells.set(key, rec);

    // UNLOADED -> REQUESTED -> QUEUED
    this.transitionCellState(rec, 'REQUESTED');
    this.transitionCellState(rec, 'QUEUED');

    const loadPromise = this.executeCellLoad(rec, cell, params.priority ?? (params.intent === 'active' ? 'critical' : 'low'));
    rec.inFlightPromise = loadPromise;
    return loadPromise;
  }

  private async executeCellLoad(
    rec: StreamingCellRecord,
    cell: WorldPartitionCell,
    priority: AssetLoadPriority,
  ): Promise<StreamingCellRecord> {
    const startGen = rec.generation;
    const signal = rec.abortController!.signal;

    // 1. Validate map isolation for every dependency before reserving or fetching
    const depsToLoad = Array.from(
      new Set([...cell.requiredAssetIds, ...cell.sharedAssetIds]),
    );
    for (const assetId of depsToLoad) {
      const check = this.partition.isAssetAllowedInMap(cell.mapId, assetId);
      if (!check.allowed) {
        this.partition.recordUnrelatedFetchBlocked();
        rec.errorReason = `UNRELATED_MAP_DEPENDENCY:${assetId}`;
        this.transitionCellState(rec, 'FAILED');
        rec.inFlightPromise = null;
        return rec;
      }
    }

    // 2. Conservative memory reservation via AssetManager (FRE-07 / FRE-31 / FAMF)
    if (this.assetManager) {
      const est = this.loader.estimateCellMemoryBytes?.(cell, rec.preset) ?? {
        cpu: Math.max(16 * 1024, depsToLoad.length * 16 * 1024),
        gpu: Math.max(32 * 1024, depsToLoad.length * 32 * 1024),
      };

      const isUnified = this.assetManager.memoryBudget.getHardwareResourceBudget().unifiedMemoryArchitecture;
      const estUnified = isUnified ? est.cpu + est.gpu : Math.max(est.cpu, est.gpu);

      let admission = this.assetManager.memoryBudget.ledger.tryReserve({
        key: rec.key,
        ownerId: `cell:${rec.key}:g${startGen}`,
        priority: rec.intent === 'active' ? 'critical' : 'low',
        bytes: { cpu: est.cpu, gpu: est.gpu, unified: estUnified },
      });

      // Under memory pressure, reclaim inactive / prefetch-only cells FIRST (never strip active collision!)
      if (!admission.admitted && admission.status === 'WAIT_MEMORY') {
        this.evictPrefetchAndInactiveCells(rec.mapId, rec.cellId);
        this.assetManager.evictUnderMemoryPressure();
        admission = this.assetManager.memoryBudget.ledger.tryReserve({
          key: rec.key,
          ownerId: `cell:${rec.key}:g${startGen}`,
          priority: rec.intent === 'active' ? 'critical' : 'low',
          bytes: { cpu: est.cpu, gpu: est.gpu, unified: estUnified },
        });
      }

      if (!admission.admitted || !admission.reservation) {
        rec.errorReason = `MEMORY_ADMISSION_BLOCKED:${admission.status}`;
        this.transitionCellState(rec, 'FAILED');
        rec.inFlightPromise = null;
        return rec;
      }
      rec.reservationRecord = admission.reservation;
    }

    if (signal.aborted || this.generation !== startGen || rec.state === 'RETIRING' || rec.state === 'UNLOADED') {
      this.cleanupAbortedOrStaleCell(rec, 'aborted_before_loading');
      return rec;
    }

    this.transitionCellState(rec, 'LOADING');

    try {
      // 3. Stage collision & story dependencies first (never skipped for visual memory savings!)
      if (this.loader.stageCollision) {
        const colRes = await this.loader.stageCollision({
          mapId: cell.mapId,
          cellId: cell.cellId,
          collisionDependencyIds: cell.collisionDependencyIds,
          signal,
        });
        if (!colRes.ready) {
          throw new Error(`COLLISION_MISSING:${colRes.error ?? cell.cellId}`);
        }
      }
      rec.collisionReady = true;

      if (this.loader.stageStory) {
        const storyRes = await this.loader.stageStory({
          mapId: cell.mapId,
          cellId: cell.cellId,
          storyDependencyIds: cell.storyDependencyIds,
          signal,
        });
        if (!storyRes.ready) {
          throw new Error(`STORY_DEP_MISSING:${storyRes.error ?? cell.cellId}`);
        }
      }
      rec.storyReady = true;

      // 4. Load required & shared assets at the fixed selected preset
      let actualCpu = 0;
      let actualGpu = 0;
      const loadedBatch: CellDependencyLoadResult[] = [];

      for (const assetId of depsToLoad) {
        if (signal.aborted || this.generation !== startGen) {
          throw new Error('STALE_OR_CANCELLED');
        }
        const loaded = await this.loader.loadCellAsset({
          mapId: cell.mapId,
          cellId: cell.cellId,
          assetId,
          preset: rec.preset,
          priority,
          intent: rec.intent,
          generation: startGen,
          signal,
        });
        loadedBatch.push(loaded);
        actualCpu += loaded.cpuBytes;
        actualGpu += loaded.gpuBytes;
      }

      // 5. Generation & cancellation barrier before committing acquired leases
      const postAwaitState = rec.state as LevelChunkLifecycleState;
      if (
        signal.aborted ||
        this.generation !== startGen ||
        postAwaitState === 'RETIRING' ||
        postAwaitState === 'UNLOADED'
      ) {
        this.staleCompletionsRejected += 1;
        for (const item of loadedBatch) {
          this.loader.releaseCellAsset?.(item.resourceKey, item.assetId);
        }
        this.cleanupAbortedOrStaleCell(rec, 'stale_generation_completion');
        return rec;
      }

      for (const item of loadedBatch) {
        rec.acquiredResourceKeys.add(item.resourceKey);
        rec.acquiredAssetIds.add(item.assetId);
        this.sharedResourceRefCounts.set(
          item.resourceKey,
          (this.sharedResourceRefCounts.get(item.resourceKey) ?? 0) + 1,
        );
      }
      rec.requiredAssetsReady = true;

      // Commit reservation peak -> actual resident footprint
      if (this.assetManager && rec.reservationRecord) {
        const isUnified = this.assetManager.memoryBudget.getHardwareResourceBudget().unifiedMemoryArchitecture;
        const cBytes = Math.max(0, actualCpu);
        const gBytes = Math.max(0, actualGpu);
        this.assetManager.memoryBudget.ledger.commitReservation(
          rec.reservationRecord.reservationId,
          {
            cpu: cBytes,
            gpu: gBytes,
            unified: isUnified ? cBytes + gBytes : Math.max(cBytes, gBytes),
          },
        );
        rec.reservationRecord = null;
      }

      this.transitionCellState(rec, 'READY');

      // Only ACTIVE intent can promote READY -> ACTIVE; prefetch-only stays READY & invisible!
      if (rec.intent === 'active') {
        this.tryActivateCell(rec);
      }

      rec.inFlightPromise = null;
      return rec;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (signal.aborted || this.generation !== startGen || msg === 'STALE_OR_CANCELLED') {
        this.staleCompletionsRejected += 1;
        this.cleanupAbortedOrStaleCell(rec, msg);
        return rec;
      }
      // Failure cleanup: release reservation & any partially acquired resources
      if (this.assetManager && rec.reservationRecord) {
        this.assetManager.memoryBudget.ledger.releaseReservation(
          rec.reservationRecord.reservationId,
        );
        rec.reservationRecord = null;
      }
      this.releaseCellAcquiredResources(rec);
      rec.errorReason = msg;
      this.transitionCellState(rec, 'FAILED');
      rec.inFlightPromise = null;
      return rec;
    }
  }

  /**
   * Promotes a `READY` cell to `ACTIVE` strictly if all required dependencies (visuals, collision, story)
   * are ready and the cell's generation matches the live controller generation.
   */
  public tryActivateCell(rec: StreamingCellRecord): boolean {
    if (rec.generation !== this.generation) {
      this.staleCompletionsRejected += 1;
      return false;
    }
    if (rec.intent !== 'active') return false;
    if (rec.state !== 'READY') return false;
    if (!rec.requiredAssetsReady || !rec.collisionReady || !rec.storyReady) {
      return false;
    }
    return this.transitionCellState(rec, 'ACTIVE');
  }

  /**
   * Reconciles active desired cells + bounded prefetch cells for `mapId` at fixed `preset`.
   * - Promotes ready prefetched cells seamlessly into `ACTIVE` (zero forced loading screen!).
   * - Signals `blockingSeamWait` ONLY when a required active cell is still loading or failed.
   * - Retires cells outside keep + prefetch sets while preserving shared leases owned by live cells.
   */
  public reconcile(params: {
    readonly mapId: string;
    readonly preset: GraphicsQualityPreset;
    readonly desiredActiveCellIds: readonly string[];
    readonly keepCellIds: readonly string[];
    readonly desiredPrefetchCellIds: readonly string[];
  }): LevelStreamingReconcileResult {
    this.activeMapId = params.mapId;
    const activeSet = new Set(params.desiredActiveCellIds);
    const keepSet = new Set([...params.desiredActiveCellIds, ...params.keepCellIds]);
    const prefetchSet = new Set(
      params.desiredPrefetchCellIds.filter((id) => !activeSet.has(id)),
    );

    // 1. Retire cells from unrelated maps or outside keep+prefetch window
    const retiredCellIds: string[] = [];
    for (const rec of Array.from(this.cells.values())) {
      if (rec.mapId !== params.mapId || (!keepSet.has(rec.cellId) && !prefetchSet.has(rec.cellId))) {
        this.retireCell(rec.mapId, rec.cellId, 'out_of_streaming_window');
        retiredCellIds.push(rec.cellId);
      }
    }

    // 2. Request / promote active required cells
    const waitingActiveCellIds: string[] = [];
    const failedActiveCellIds: string[] = [];
    const activeReadyIds: string[] = [];

    for (const cellId of params.desiredActiveCellIds) {
      const rec = this.getCellRecord(params.mapId, cellId);
      if (rec && rec.preset === params.preset && rec.generation === this.generation) {
        if (rec.state === 'ACTIVE') {
          activeReadyIds.push(cellId);
          continue;
        }
        if (rec.state === 'READY') {
          rec.intent = 'active';
          if (this.tryActivateCell(rec)) {
            activeReadyIds.push(cellId);
            continue;
          }
        }
        if (rec.state === 'FAILED') {
          failedActiveCellIds.push(cellId);
          continue;
        }
        if (rec.state === 'REQUESTED' || rec.state === 'QUEUED' || rec.state === 'LOADING') {
          rec.intent = 'active';
          waitingActiveCellIds.push(cellId);
          continue;
        }
      }

      void this.requestCell({
        mapId: params.mapId,
        cellId,
        preset: params.preset,
        intent: 'active',
        priority: 'critical',
      });
      const updated = this.getCellRecord(params.mapId, cellId);
      if (updated?.state === 'ACTIVE') {
        activeReadyIds.push(cellId);
      } else if (updated?.state === 'FAILED') {
        failedActiveCellIds.push(cellId);
      } else {
        waitingActiveCellIds.push(cellId);
      }
    }

    // 3. Submit low-priority speculative prefetch cells (never ACTIVE, never rendered)
    const readyPrefetchCellIds: string[] = [];
    for (const cellId of prefetchSet) {
      const rec = this.getCellRecord(params.mapId, cellId);
      if (rec && rec.preset === params.preset && rec.generation === this.generation) {
        if (rec.state === 'READY') {
          readyPrefetchCellIds.push(cellId);
        }
        continue;
      }
      void this.requestCell({
        mapId: params.mapId,
        cellId,
        preset: params.preset,
        intent: 'prefetch',
        priority: 'low',
      });
      const updated = this.getCellRecord(params.mapId, cellId);
      if (updated?.state === 'READY') {
        readyPrefetchCellIds.push(cellId);
      }
    }

    const blockingSeamWait = waitingActiveCellIds.length > 0;
    if (blockingSeamWait) {
      this.transitionWaitCount += 1;
    }

    this.partition.setPrefetchedCellsSnapshot(Array.from(prefetchSet));

    return {
      mapId: params.mapId,
      generation: this.generation,
      activeCellIds: activeReadyIds,
      readyPrefetchCellIds,
      blockingSeamWait,
      waitingActiveCellIds,
      failedActiveCellIds,
      retiredCellIds,
    };
  }

  /**
   * Cancels and retires a single cell cleanly (`-> RETIRING -> UNLOADED`), releasing its leases
   * while keeping any shared resource alive if another active cell still holds a reference.
   */
  public retireCell(mapId: string, cellId: string, reason = 'retire'): boolean {
    const key = this.cellKey(mapId, cellId);
    const rec = this.cells.get(key);
    if (!rec) return false;

    if (rec.state !== 'UNLOADED' && rec.state !== 'RETIRING') {
      this.transitionCellState(rec, 'RETIRING');
    }

    if (rec.abortController && !rec.abortController.signal.aborted) {
      rec.abortController.abort(reason);
    }

    if (this.assetManager && rec.reservationRecord) {
      this.assetManager.memoryBudget.ledger.releaseReservation(
        rec.reservationRecord.reservationId,
      );
      rec.reservationRecord = null;
    }

    this.releaseCellAcquiredResources(rec);
    this.transitionCellState(rec, 'UNLOADED');
    rec.inFlightPromise = null;
    rec.renderedVisible = false;
    this.cells.delete(key);
    return true;
  }

  /**
   * Cancels all prefetch-only cells in `mapId` (e.g. on direction reversal or pressure spike)
   * without touching any `ACTIVE` cells or shared assets owned by active cells.
   */
  public cancelPrefetchCells(
    mapId: string,
    cellIdsToCancel?: readonly string[],
    reason = 'prefetch_cancelled',
  ): number {
    const filter = cellIdsToCancel ? new Set(cellIdsToCancel) : null;
    let cancelled = 0;
    for (const rec of Array.from(this.cells.values())) {
      if (rec.mapId !== mapId) continue;
      if (rec.intent !== 'prefetch') continue;
      if (filter && !filter.has(rec.cellId)) continue;
      if (this.retireCell(rec.mapId, rec.cellId, reason)) {
        cancelled += 1;
      }
    }
    return cancelled;
  }

  /**
   * Retires all cells belonging to `mapId` (or all maps if omitted), preserving ref-counted
   * shared resources if another map/cell still owns them.
   */
  public retireMap(mapId?: string, reason = 'map_retire'): number {
    let count = 0;
    for (const rec of Array.from(this.cells.values())) {
      if (mapId && rec.mapId !== mapId) continue;
      if (this.retireCell(rec.mapId, rec.cellId, reason)) {
        count += 1;
      }
    }
    return count;
  }

  private evictPrefetchAndInactiveCells(keepMapId: string, excludeCellId: string): number {
    let evicted = 0;
    for (const rec of Array.from(this.cells.values())) {
      if (rec.mapId === keepMapId && rec.cellId === excludeCellId) continue;
      if (rec.intent === 'prefetch' || rec.state === 'READY' || rec.state === 'FAILED') {
        if (this.retireCell(rec.mapId, rec.cellId, 'memory_pressure_evict_inactive')) {
          evicted += 1;
        }
      }
    }
    return evicted;
  }

  private cleanupAbortedOrStaleCell(rec: StreamingCellRecord, reason: string): void {
    if (this.assetManager && rec.reservationRecord) {
      this.assetManager.memoryBudget.ledger.releaseReservation(
        rec.reservationRecord.reservationId,
      );
      rec.reservationRecord = null;
    }
    this.releaseCellAcquiredResources(rec);
    rec.errorReason = reason;
    if (rec.state !== 'UNLOADED') {
      if (rec.state !== 'RETIRING') {
        this.transitionCellState(rec, 'RETIRING');
      }
      this.transitionCellState(rec, 'UNLOADED');
    }
    rec.inFlightPromise = null;
    this.cells.delete(rec.key);
  }

  private releaseCellAcquiredResources(rec: StreamingCellRecord): void {
    for (const resourceKey of rec.acquiredResourceKeys) {
      const prevCount = this.sharedResourceRefCounts.get(resourceKey) ?? 1;
      const nextCount = Math.max(0, prevCount - 1);
      if (nextCount > 0) {
        this.sharedResourceRefCounts.set(resourceKey, nextCount);
        this.sharedResourceSurvivals += 1;
      } else {
        this.sharedResourceRefCounts.delete(resourceKey);
      }
      this.loader.releaseCellAsset?.(resourceKey, resourceKey);
      this.releaseCount += 1;
    }
    if (this.assetManager) {
      this.assetManager.memoryBudget.ledger.releaseResident(rec.key);
    }
    rec.acquiredResourceKeys.clear();
    rec.acquiredAssetIds.clear();
  }

  public getDiagnostics(): LevelStreamingDiagnostics {
    const cellStates: Record<string, LevelChunkLifecycleState> = {};
    const perCellStageTimeMs: Record<string, number> = {};
    let activeCellCount = 0;
    let prefetchedReadyCount = 0;
    let loadingCellCount = 0;
    let failedCellCount = 0;

    for (const rec of this.cells.values()) {
      cellStates[rec.cellId] = rec.state;
      perCellStageTimeMs[rec.cellId] = rec.stageDurationMs;
      if (rec.state === 'ACTIVE') activeCellCount += 1;
      else if (rec.state === 'READY' && rec.intent === 'prefetch') prefetchedReadyCount += 1;
      else if (rec.state === 'LOADING' || rec.state === 'QUEUED' || rec.state === 'REQUESTED') {
        loadingCellCount += 1;
      } else if (rec.state === 'FAILED') {
        failedCellCount += 1;
      }
    }

    return {
      generation: this.generation,
      activeMapId: this.activeMapId,
      residentCellCount: this.cells.size,
      activeCellCount,
      prefetchedReadyCount,
      loadingCellCount,
      failedCellCount,
      requestCount: this.requestCount,
      deduplicatedRequestCount: this.deduplicatedRequestCount,
      releaseCount: this.releaseCount,
      staleCompletionsRejected: this.staleCompletionsRejected,
      illegalTransitionsRejected: this.illegalTransitionsRejected,
      transitionWaitCount: this.transitionWaitCount,
      sharedResourceSurvivals: this.sharedResourceSurvivals,
      cellStates,
      perCellStageTimeMs,
    };
  }
}
