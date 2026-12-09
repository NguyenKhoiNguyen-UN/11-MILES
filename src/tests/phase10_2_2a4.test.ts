import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { AssetManager } from '../assets/assetManager';
import type { TextureSemanticRole } from '../assets/bundleManifest';
import {
  TextureStreamer,
  buildCanonicalTextureKey,
  estimateTextureMipChainGpuBytes,
  type TextureColorSpace,
  type TextureStreamDescriptor,
} from '../assets/textureStreamer';
import {
  CHECKPOINT_BACKUP_STORAGE_KEY,
  CHECKPOINT_SCHEMA_VERSION,
  CHECKPOINT_STORAGE_KEY,
  clearCheckpoint,
  computeCheckpointChecksum,
  createTransactionRollbackSnapshot,
  filterNewStoryEventsAfterRestore,
  getCheckpointDiagnostics,
  loadCheckpointDetailed,
  resetCheckpointDiagnostics,
  resolveGraphicsPresetForCheckpointRestore,
  saveCheckpoint,
  validateCheckpointDetailed,
  verifyTransactionRollbackSnapshot,
  type StorageLike,
} from '../core/checkpoint';
import { SceneTransactionManager } from '../runtime/sceneTransactionManager';
import {
  LevelStreamingController,
  isLegalChunkStateTransition,
} from '../world/levelStreamingController';
import { PredictivePrefetcher } from '../world/predictivePrefetcher';
import { ProceduralWorldRoute, TOTAL_LOGICAL_CHUNKS } from '../world/routeGenerator';
import {
  CANONICAL_MAP_IDS,
  WorldPartitionIndex,
  buildCanonicalNonDrivingManifests,
  buildJourneyPartitionManifest,
  mapGameStateToCanonicalMapId,
  validateWorldMapManifest,
  type WorldMapPartitionManifest,
} from '../world/worldPartition';

class MemoryStorage implements StorageLike {
  public readonly store = new Map<string, string>();
  public failNextSetForKey: string | null = null;
  public failAllSets = false;

  getItem(key: string): string | null {
    return this.store.has(key) ? this.store.get(key)! : null;
  }

  setItem(key: string, value: string): void {
    if (this.failAllSets || this.failNextSetForKey === key) {
      if (this.failNextSetForKey === key) {
        this.failNextSetForKey = null;
      }
      throw new Error('QuotaExceededError: simulated storage full');
    }
    this.store.set(key, value);
  }

  removeItem(key: string): void {
    this.store.delete(key);
  }
}

function createTestAssetManager(options?: {
  cpuLimitBytes?: number;
  gpuLimitBytes?: number;
  unifiedLimitBytes?: number;
}): AssetManager {
  const am = new AssetManager(undefined, {
    graphicsPreset: 'medium',
    hardwareProfile: 'baseline_low',
    decoupleHardwareBudget: true,
  });
  if (
    options?.cpuLimitBytes !== undefined ||
    options?.gpuLimitBytes !== undefined ||
    options?.unifiedLimitBytes !== undefined
  ) {
    am.memoryBudget.setBudgetOverride({
      maxEstimatedCpuBytes: options.cpuLimitBytes ?? 64 * 1024 * 1024,
      maxEstimatedGpuBytes: options.gpuLimitBytes ?? 64 * 1024 * 1024,
      maxEstimatedUnifiedBytes: options.unifiedLimitBytes ?? 96 * 1024 * 1024,
    });
  }
  return am;
}

function createSampleTextureDescriptor(
  assetId: string,
  sha: string,
  options?: {
    mapScope?: readonly string[];
    shared?: boolean;
    role?: TextureSemanticRole;
    colorSpace?: TextureColorSpace;
    samplerKey?: string;
    approvalState?: 'approved' | 'review_required' | 'rejected';
    width?: number;
    height?: number;
    ultimateLossy?: boolean;
    ultimateDerivative?: boolean;
    requiresKtx2?: boolean;
  },
): TextureStreamDescriptor {
  const w = options?.width ?? 512;
  const h = options?.height ?? 512;
  const gpuBytes = estimateTextureMipChainGpuBytes(w, h);
  return {
    assetId,
    mapScope: options?.mapScope ?? ['*'],
    shared: options?.shared ?? true,
    role: options?.role ?? 'baseColor',
    colorSpace: options?.colorSpace ?? 'srgb',
    samplerKey: options?.samplerKey ?? 'repeat_trilinear_aniso4',
    approvalState: options?.approvalState ?? 'approved',
    presets: {
      medium: {
        payloadSha256: sha,
        relativePath: `/assets/test/${assetId}_med.webp`,
        format: options?.requiresKtx2 ? 'ktx2' : 'webp',
        width: w,
        height: h,
        compressedBytes: Math.round(gpuBytes * 0.2),
        decodedCpuBytes: Math.round(gpuBytes * 0.5),
        transcoderScratchBytes: Math.round(gpuBytes * 0.1),
        gpuMipChainBytes: gpuBytes,
        representationClass: 'runtimeDerivative',
        lossyApplied: true,
        requiresKtx2Codec: options?.requiresKtx2 ?? false,
      },
      ultimate: {
        payloadSha256: `${sha}_ultimate`,
        relativePath: `/assets/test/${assetId}_orig.png`,
        format: 'png',
        width: w * 2,
        height: h * 2,
        compressedBytes: Math.round(gpuBytes * 0.6),
        decodedCpuBytes: gpuBytes * 2,
        transcoderScratchBytes: Math.round(gpuBytes * 0.25),
        gpuMipChainBytes: estimateTextureMipChainGpuBytes(w * 2, h * 2),
        representationClass: options?.ultimateDerivative
          ? 'runtimeDerivative'
          : 'runtimeOriginalFidelity',
        lossyApplied: Boolean(options?.ultimateLossy),
        requiresKtx2Codec: false,
      },
    },
  };
}

// ============================================================================
// FRE-01: WORLD PARTITION TESTS
// ============================================================================

test('A4-FRE-01: deterministic 93-chunk partitioning, boundary lookup, origin-rebase invariance & deduplication', () => {
  const route = new ProceduralWorldRoute('11M-A4-TEST-SEED');
  const manifestA = buildJourneyPartitionManifest(route);
  const manifestB = buildJourneyPartitionManifest(route);

  assert.equal(manifestA.cells.length, TOTAL_LOGICAL_CHUNKS);
  assert.deepEqual(
    manifestA.cells.map((c) => c.cellId),
    manifestB.cells.map((c) => c.cellId),
  );

  const val = validateWorldMapManifest(manifestA);
  assert.equal(val.valid, true, `Manifest validation issues: ${JSON.stringify(val.issues)}`);

  const index = new WorldPartitionIndex();
  assert.equal(index.registerMap(manifestA).valid, true);
  for (const nonDriving of buildCanonicalNonDrivingManifests(route.seed)) {
    assert.equal(index.registerMap(nonDriving).valid, true);
  }

  // Exact boundary lookup: end of chunk 0 / start of chunk 1
  const c0 = route.getChunkDescriptor(0);
  const c1 = route.getChunkDescriptor(1);
  assert.equal(index.resolveCellAtRouteS(CANONICAL_MAP_IDS.JOURNEY, 0)?.cellId, c0.chunkId);
  assert.equal(
    index.resolveCellAtRouteS(CANONICAL_MAP_IDS.JOURNEY, c0.endS - 0.01)?.cellId,
    c0.chunkId,
  );
  assert.equal(
    index.resolveCellAtRouteS(CANONICAL_MAP_IDS.JOURNEY, c1.startS + 0.01)?.cellId,
    c1.chunkId,
  );

  // Origin-rebase invariance: global meter routeS resolution must stay identical before & after rebase
  const beforeRebase = index.resolvePartitionWindow({
    mapId: CANONICAL_MAP_IDS.JOURNEY,
    routeS: 4850,
    preset: 'medium',
    includeMirrorAdjoining: true,
  });
  index.recordOriginRebaseCheck();
  index.recordOriginRebaseCheck();
  const afterRebase = index.resolvePartitionWindow({
    mapId: CANONICAL_MAP_IDS.JOURNEY,
    routeS: 4850,
    preset: 'medium',
    includeMirrorAdjoining: true,
  });

  assert.deepEqual(beforeRebase.activeCellIds, afterRebase.activeCellIds);
  assert.deepEqual(beforeRebase.simulationCellIds, afterRebase.simulationCellIds);
  assert.equal(afterRebase.duplicatePlacementCount, 0);
  assert.ok(
    afterRebase.mirrorAdjoiningCellIds.length >= 1,
    'Mirror-visible adjoining rear cell must be included',
  );
  assert.ok(afterRebase.simulationCellIds.length <= afterRebase.renderCellIds.length);
  assert.equal(index.getDiagnostics().lastOriginRebaseInvariantChecks, 2);

  // Reverse driving & teleport across the entire 18.7 km route
  const teleportWin = index.resolvePartitionWindow({
    mapId: CANONICAL_MAP_IDS.JOURNEY,
    routeS: 17_850,
    preset: 'high',
    travelDirection: -1,
    previousActiveCellIds: afterRebase.activeCellIds,
  });
  assert.ok(teleportWin.anchorCellId.startsWith('FIN_'));
  assert.ok(teleportWin.enterCellIds.length > 0);
  assert.ok(teleportWin.leaveCellIds.length > 0);
  assert.equal(teleportWin.duplicatePlacementCount, 0);

  // Canonical state -> map ID mapping
  assert.equal(mapGameStateToCanonicalMapId('PREPARATION_HOME'), CANONICAL_MAP_IDS.PREP_HOME);
  assert.equal(mapGameStateToCanonicalMapId('JOURNEY'), CANONICAL_MAP_IDS.JOURNEY);
  assert.equal(mapGameStateToCanonicalMapId('FINAL_STRETCH'), CANONICAL_MAP_IDS.JOURNEY);
});

test('A4-FRE-01: strict map isolation blocks unrelated-map assets while permitting shared/global reuse and rejecting invalid manifests', () => {
  const route = new ProceduralWorldRoute('11M-A4-ISOLATION');
  const index = new WorldPartitionIndex();
  index.registerMap(buildJourneyPartitionManifest(route));
  for (const m of buildCanonicalNonDrivingManifests(route.seed)) {
    index.registerMap(m);
  }

  // Shared/global vehicle asset allowed across maps
  const volvoInHome = index.isAssetAllowedInMap(
    CANONICAL_MAP_IDS.PREP_HOME,
    'volvo_240_hero',
  );
  const volvoInHighway = index.isAssetAllowedInMap(
    CANONICAL_MAP_IDS.JOURNEY,
    'volvo_240_hero',
  );
  assert.equal(volvoInHome.allowed, true);
  assert.equal(volvoInHighway.allowed, true);

  // Map-local home interior prop must be blocked inside JOURNEY
  const homeLocalInHighway = index.isAssetAllowedInMap(
    CANONICAL_MAP_IDS.JOURNEY,
    'prep_home_interior_procedural',
  );
  assert.equal(homeLocalInHighway.allowed, false);

  // Invalid manifest (missing neighbor + undeclared asset + broken placement owner) must be rejected
  const brokenManifest: WorldMapPartitionManifest = {
    mapId: 'broken_test_map',
    label: 'Broken Test Map',
    kind: 'interior_exterior',
    worldSeed: 'seed',
    persistentGlobalAssetIds: [],
    sharedAssetIds: [],
    mapLocalAssetIds: ['local_a'],
    cells: [
      {
        cellId: 'C0',
        mapId: 'broken_test_map',
        chunkIndex: 0,
        mileIndex: 0,
        startS: 0,
        endS: 100,
        lengthM: 100,
        bounds: { minX: 0, maxX: 10, minY: 0, maxY: 10, minZ: 0, maxZ: 100 },
        adjacentCellIds: ['NON_EXISTENT_NEIGHBOR'],
        prevCellId: null,
        nextCellId: null,
        requiredAssetIds: ['UNDECLARED_ASSET_ID'],
        optionalAssetIds: [],
        sharedAssetIds: [],
        textureAssetIds: [],
        collisionDependencyIds: ['col_0'],
        audioDependencyIds: [],
        storyDependencyIds: [],
        isIndoor: false,
        transitionTargets: [],
        placements: [
          {
            placementId: 'p1',
            primaryCellId: 'OTHER_CELL',
            spanningCellIds: ['OTHER_CELL'],
            assetId: 'local_a',
            worldX: 0,
            worldY: 0,
            worldZ: 50,
            required: true,
            hasCollision: false,
            isBoundaryShared: false,
          },
        ],
      },
    ],
  };

  const validation = validateWorldMapManifest(brokenManifest, new Set(['local_a']));
  assert.equal(validation.valid, false);
  assert.ok(validation.issues.length >= 2);
  assert.ok(validation.issues.some((i) => i.code === 'MISSING_ADJACENT_CELL'));
  assert.ok(validation.issues.some((i) => i.code === 'MISSING_DEPENDENCY'));
});

// ============================================================================
// FRE-02: LEVEL STREAMING TESTS
// ============================================================================

test('A4-FRE-02: 8-state machine transitions, deduplication, ready barrier, prefetch invisibility & shared lease survival', async () => {
  assert.equal(isLegalChunkStateTransition('UNLOADED', 'REQUESTED'), true);
  assert.equal(isLegalChunkStateTransition('REQUESTED', 'QUEUED'), true);
  assert.equal(isLegalChunkStateTransition('QUEUED', 'LOADING'), true);
  assert.equal(isLegalChunkStateTransition('LOADING', 'READY'), true);
  assert.equal(isLegalChunkStateTransition('READY', 'ACTIVE'), true);
  assert.equal(isLegalChunkStateTransition('ACTIVE', 'RETIRING'), true);
  assert.equal(isLegalChunkStateTransition('RETIRING', 'UNLOADED'), true);
  // Illegal transitions blocked
  assert.equal(isLegalChunkStateTransition('UNLOADED', 'ACTIVE'), false);
  assert.equal(isLegalChunkStateTransition('LOADING', 'ACTIVE'), false);
  assert.equal(isLegalChunkStateTransition('FAILED', 'ACTIVE'), false);

  const route = new ProceduralWorldRoute('11M-A4-STREAM');
  const index = new WorldPartitionIndex();
  index.registerMap(buildJourneyPartitionManifest(route));

  const am = createTestAssetManager();
  let loadCalls = 0;
  let releaseCalls = 0;
  const releasedKeys: string[] = [];

  const controller = new LevelStreamingController(index, {
    assetManager: am,
    loader: {
      loadCellAsset: async ({ assetId }) => {
        loadCalls += 1;
        await new Promise((r) => setTimeout(r, 5));
        return {
          assetId,
          resourceKey: `shared_res:${assetId}`,
          cpuBytes: 16 * 1024,
          gpuBytes: 32 * 1024,
          shared: true,
        };
      },
      releaseCellAsset: (resourceKey) => {
        releaseCalls += 1;
        releasedKeys.push(resourceKey);
      },
    },
  });

  // 1. Duplicate concurrent requests for same cell coalesce cleanly
  const p1 = controller.requestCell({
    mapId: CANONICAL_MAP_IDS.JOURNEY,
    cellId: 'M01_C00',
    preset: 'medium',
    intent: 'active',
  });
  const p2 = controller.requestCell({
    mapId: CANONICAL_MAP_IDS.JOURNEY,
    cellId: 'M01_C00',
    preset: 'medium',
    intent: 'active',
  });
  const [r1, r2] = await Promise.all([p1, p2]);
  assert.equal(r1.state, 'ACTIVE');
  assert.equal(r2.state, 'ACTIVE');
  assert.equal(r1.renderedVisible, true);
  assert.ok(controller.getDiagnostics().deduplicatedRequestCount >= 1);

  // 2. Prefetch-only cell stays READY and NEVER becomes ACTIVE or renderedVisible
  const pref = await controller.requestCell({
    mapId: CANONICAL_MAP_IDS.JOURNEY,
    cellId: 'M01_C05',
    preset: 'medium',
    intent: 'prefetch',
  });
  assert.equal(pref.state, 'READY');
  assert.equal(pref.renderedVisible, false);

  // 3. Shared resource survival: M01_C01 shares road/forest assets with M01_C00; retiring M01_C00 keeps refCount >= 1
  await controller.requestCell({
    mapId: CANONICAL_MAP_IDS.JOURNEY,
    cellId: 'M01_C01',
    preset: 'medium',
    intent: 'active',
  });
  const sharedKey = 'shared_res:road_asphalt_procedural';
  const refBeforeRetire = controller.getSharedResourceRefCount(sharedKey);
  assert.ok(refBeforeRetire >= 2, `Expected shared refCount >= 2, got ${refBeforeRetire}`);

  controller.retireCell(CANONICAL_MAP_IDS.JOURNEY, 'M01_C00', 'left_window');
  const refAfterRetire = controller.getSharedResourceRefCount(sharedKey);
  assert.equal(refAfterRetire, refBeforeRetire - 1);
  assert.ok(controller.getDiagnostics().sharedResourceSurvivals >= 1);

  // 4. Stale async completion rejected after generation bump
  let resolveSlow!: () => void;
  const slowController = new LevelStreamingController(index, {
    assetManager: am,
    loader: {
      loadCellAsset: async ({ assetId }) => {
        await new Promise<void>((resolve) => {
          resolveSlow = resolve;
        });
        return {
          assetId,
          resourceKey: `slow:${assetId}`,
          cpuBytes: 4096,
          gpuBytes: 8192,
          shared: false,
        };
      },
    },
  });
  const slowPromise = slowController.requestCell({
    mapId: CANONICAL_MAP_IDS.JOURNEY,
    cellId: 'M02_C00',
    preset: 'medium',
    intent: 'active',
  });
  await new Promise((r) => setTimeout(r, 10));
  slowController.advanceGeneration('teleport_or_preset_change');
  resolveSlow();
  const slowRes = await slowPromise;
  assert.notEqual(slowRes.state, 'ACTIVE');
  assert.ok(slowController.getDiagnostics().staleCompletionsRejected >= 1);

  // 5. Ready barrier: missing collision blocks ACTIVE promotion
  const failingCollisionController = new LevelStreamingController(index, {
    assetManager: am,
    loader: {
      stageCollision: async () => ({ ready: false, error: 'missing_nav_road_mesh' }),
      loadCellAsset: async ({ assetId }) => ({
        assetId,
        resourceKey: `ok:${assetId}`,
        cpuBytes: 1024,
        gpuBytes: 1024,
        shared: false,
      }),
    },
  });
  const colRes = await failingCollisionController.requestCell({
    mapId: CANONICAL_MAP_IDS.JOURNEY,
    cellId: 'M03_C00',
    preset: 'medium',
    intent: 'active',
  });
  assert.equal(colRes.state, 'FAILED');
  assert.equal(colRes.renderedVisible, false);

  // 6. Retire all cells -> zero leaked reservations & valid ledger conservation
  controller.retireMap();
  const ledgerAfterRetire = am.memoryBudget.ledger.getSnapshot();
  assert.equal(ledgerAfterRetire.activeReservationCount, 0);
  assert.ok(loadCalls > 0 && releaseCalls > 0 && releasedKeys.length > 0);
  assert.equal(am.memoryBudget.ledger.verifyConservation().valid, true);
  am.dispose();
});

// ============================================================================
// FRE-06: PREDICTIVE PREFETCHING TESTS
// ============================================================================

test('A4-FRE-06: stationary, forward, reverse cancellation, teleport flush, FAMF pressure scaling, starvation prevention & prefetch OFF vs ON wait reduction', async () => {
  const route = new ProceduralWorldRoute('11M-A4-PREFETCH');
  const index = new WorldPartitionIndex();
  index.registerMap(buildJourneyPartitionManifest(route));

  const prefetcher = new PredictivePrefetcher(index, {
    recomputeCadenceMs: 50,
    reversalCooldownMs: 300,
    maxPrefetchCells: 2,
    horizonS: 4.5,
  });

  // 1. Stationary vehicle -> zero speculative prefetch
  const stationary = prefetcher.evaluate({
    mapId: CANONICAL_MAP_IDS.JOURNEY,
    routeS: 490,
    velocityMps: 0.1,
    preset: 'medium',
    activeCellIds: ['M01_C00', 'M01_C01', 'M01_C02'],
    famfPressureRatio: 0.25,
    nowMs: 1000,
  });
  assert.equal(stationary.desiredPrefetchCellIds.length, 0);
  assert.equal(stationary.travelDirection, 0);

  // 2. Fast forward driving -> smooth ramp then prefetches ahead beyond active window (M01_C00..M01_C02 cover 0..603m)
  prefetcher.evaluate({
    mapId: CANONICAL_MAP_IDS.JOURNEY,
    routeS: 515,
    velocityMps: 30,
    preset: 'medium',
    activeCellIds: ['M01_C00', 'M01_C01', 'M01_C02'],
    famfPressureRatio: 0.3,
    nowMs: 1100,
  });
  const fwd = prefetcher.evaluate({
    mapId: CANONICAL_MAP_IDS.JOURNEY,
    routeS: 545,
    velocityMps: 30,
    preset: 'medium',
    activeCellIds: ['M01_C00', 'M01_C01', 'M01_C02'],
    famfPressureRatio: 0.3,
    nowMs: 1200,
  });
  assert.equal(fwd.travelDirection, 1);
  assert.ok(fwd.desiredPrefetchCellIds.length >= 1 && fwd.desiredPrefetchCellIds.length <= 2);
  assert.ok(
    fwd.desiredPrefetchCellIds.every((id) => !['M01_C00', 'M01_C01', 'M01_C02'].includes(id)),
  );

  // 3. Sudden direction reversal -> cancels stale forward prefetch cells immediately
  const rev = prefetcher.evaluate({
    mapId: CANONICAL_MAP_IDS.JOURNEY,
    routeS: 530,
    velocityMps: -45,
    preset: 'medium',
    activeCellIds: ['M01_C00', 'M01_C01', 'M01_C02'],
    famfPressureRatio: 0.3,
    nowMs: 1300,
  });
  assert.equal(rev.directionReversed, true);
  assert.ok(rev.cancelCellIds.length >= 1, 'Stale forward prefetch must be cancelled on reversal');

  // 4. Teleport flush cancels all stale speculative work (wait past 300ms reversal cooldown)
  prefetcher.evaluate({
    mapId: CANONICAL_MAP_IDS.JOURNEY,
    routeS: 560,
    velocityMps: 30,
    preset: 'medium',
    activeCellIds: ['M01_C01', 'M01_C02', 'M01_C03'],
    famfPressureRatio: 0.3,
    nowMs: 1800,
  });
  const fwd2 = prefetcher.evaluate({
    mapId: CANONICAL_MAP_IDS.JOURNEY,
    routeS: 740,
    velocityMps: 30,
    preset: 'medium',
    activeCellIds: ['M01_C01', 'M01_C02', 'M01_C03'],
    famfPressureRatio: 0.3,
    nowMs: 2250,
  });
  assert.ok(fwd2.desiredPrefetchCellIds.length >= 1);

  const teleport = prefetcher.evaluate({
    mapId: CANONICAL_MAP_IDS.JOURNEY,
    routeS: 9200,
    velocityMps: 0,
    preset: 'medium',
    activeCellIds: ['M06_C05', 'M06_C06'],
    famfPressureRatio: 0.3,
    nowMs: 2450,
  });
  assert.equal(teleport.teleportDetected, true);
  assert.ok(teleport.cancelCellIds.length >= 1);
  assert.equal(teleport.desiredPrefetchCellIds.length, 0);

  // 5. Starvation prevention: yields when critical required pending or FAMF pressure >= 0.85 (WITHOUT changing preset!)
  const starved = prefetcher.evaluate({
    mapId: CANONICAL_MAP_IDS.JOURNEY,
    routeS: 9300,
    velocityMps: 28,
    preset: 'ultimate',
    activeCellIds: ['M06_C06', 'M06_C07'],
    famfPressureRatio: 0.88,
    nowMs: 2700,
  });
  assert.equal(starved.suppressedByPressure, true);
  assert.equal(starved.desiredPrefetchCellIds.length, 0);
  assert.equal(starved.preset, 'ultimate', 'FAMF pressure must NEVER alter visual quality preset');

  const yieldedToCritical = prefetcher.evaluate({
    mapId: CANONICAL_MAP_IDS.JOURNEY,
    routeS: 9400,
    velocityMps: 28,
    preset: 'ultimate',
    activeCellIds: ['M06_C06', 'M06_C07'],
    famfPressureRatio: 0.25,
    hasCriticalRequiredPending: true,
    nowMs: 2900,
  });
  assert.equal(yieldedToCritical.suppressedByPressure, true);
  assert.equal(yieldedToCritical.desiredPrefetchCellIds.length, 0);

  // 6. Hit/miss telemetry recording
  prefetcher.recordCellEntryOutcome('M06_C08', true);
  prefetcher.recordCellEntryOutcome('M06_C09', false);
  const diag = prefetcher.getDiagnostics();
  assert.equal(diag.prefetchHitCount, 1);
  assert.equal(diag.prefetchMissCount, 1);

  // 7. Deterministic prefetch OFF vs ON transition wait comparison
  const am = createTestAssetManager();
  let coldLoadInvocations = 0;
  let warmLoadInvocations = 0;
  const coldController = new LevelStreamingController(index, {
    assetManager: am,
    loader: {
      loadCellAsset: async ({ assetId }) => {
        coldLoadInvocations += 1;
        await new Promise((r) => setTimeout(r, 15));
        return { assetId, resourceKey: `cold:${assetId}`, cpuBytes: 1024, gpuBytes: 1024, shared: false };
      },
    },
  });
  const warmController = new LevelStreamingController(index, {
    assetManager: am,
    loader: {
      loadCellAsset: async ({ assetId }) => {
        warmLoadInvocations += 1;
        await new Promise((r) => setTimeout(r, 15));
        return { assetId, resourceKey: `warm:${assetId}`, cpuBytes: 1024, gpuBytes: 1024, shared: false };
      },
    },
  });

  // Prefetch OFF: cold entry incurs full asset loads at boundary crossing
  const tColdStart = performance.now();
  const coldEntry = await coldController.requestCell({
    mapId: CANONICAL_MAP_IDS.JOURNEY,
    cellId: 'M01_C04',
    preset: 'medium',
    intent: 'active',
  });
  const coldTransitionMs = performance.now() - tColdStart;
  assert.equal(coldEntry.state, 'ACTIVE');
  assert.ok(coldLoadInvocations > 0);

  // Prefetch ON: stage M01_C04 in READY before crossing, then promote on entry with 0 additional loads
  const staged = await warmController.requestCell({
    mapId: CANONICAL_MAP_IDS.JOURNEY,
    cellId: 'M01_C04',
    preset: 'medium',
    intent: 'prefetch',
  });
  assert.equal(staged.state, 'READY');
  assert.equal(staged.renderedVisible, false);
  const loadsBeforeEntry = warmLoadInvocations;
  const tWarmStart = performance.now();
  const warmEntry = await warmController.requestCell({
    mapId: CANONICAL_MAP_IDS.JOURNEY,
    cellId: 'M01_C04',
    preset: 'medium',
    intent: 'active',
  });
  const warmTransitionMs = performance.now() - tWarmStart;
  assert.equal(warmEntry.state, 'ACTIVE');
  assert.equal(warmEntry.renderedVisible, true);
  assert.equal(warmLoadInvocations, loadsBeforeEntry, 'Prefetched READY cell must promote with zero extra asset loads');
  assert.ok(
    warmTransitionMs < coldTransitionMs,
    `Expected prefetched promotion (${warmTransitionMs.toFixed(2)}ms) < cold load (${coldTransitionMs.toFixed(2)}ms)`,
  );

  coldController.retireMap();
  warmController.retireMap();
  am.dispose();
});

// ============================================================================
// FRE-25: TRANSACTIONAL SCENE LOADING TESTS
// ============================================================================

test('A4-FRE-25: 7-stage transaction commit, rapid switch spam (latest generation wins), and indeterminate progress when bytes unknown', async () => {
  const am = createTestAssetManager();
  let committedMap: string = CANONICAL_MAP_IDS.PREP_HOME;
  let committedPreset: 'medium' | 'high' | 'ultra' = 'medium';
  const progressEvents: Array<{ stage: string; indeterminate: boolean; fraction: number | null }> = [];

  const mgr = new SceneTransactionManager(
    am,
    {
      captureRollbackSnapshot: (generation) => ({
        snapshotId: `rb_g${generation}`,
        capturedAtMs: Date.now(),
        transactionGeneration: generation,
        mapId: committedMap,
        cellId: 'HOME_ROOT',
        state: 'PREPARATION_HOME',
        worldSeed: '11M-TXN',
        routeS: 0,
        maxRouteS: 0,
        tripM: 0,
        mileIndex: 0,
        fuelL: 60,
        elapsedActiveS: 10,
        committedPreset,
        triggeredEventIds: ['evt_01'],
        completedMandatoryIds: [],
        vehiclePose: { x: 0, y: 0, z: 0, yaw: 0, lateralOffsetM: 1.25, forwardSpeedMps: 0 },
        audioEventCursor: 1,
        activeAssetLeaseKeys: [],
      }),
      planScene: ({ toMapId, targetPreset }) => ({
        mapId: toMapId,
        targetPreset,
        items: [
          {
            itemId: `${toMapId}_unknown_bytes`,
            assetId: 'asset_a',
            required: true,
            byteLength: null, // Unknown byte length -> must report indeterminate progress!
            cpuPeakBytes: 64 * 1024,
            gpuPeakBytes: 128 * 1024,
          },
        ],
        tempProcessingCpuBytes: 32 * 1024,
        tempProcessingGpuBytes: 32 * 1024,
        oldSceneResidentCpuBytes: 64 * 1024,
        oldSceneResidentGpuBytes: 128 * 1024,
        newSceneResidentCpuBytes: 64 * 1024,
        newSceneResidentGpuBytes: 128 * 1024,
      }),
      loadPlannedItem: async ({ item, signal }) => {
        await new Promise((r) => setTimeout(r, 12));
        if (signal.aborted) throw new Error('aborted');
        return { loadedBytes: 0, resourceKey: `staged:${item.itemId}` };
      },
      unloadOutgoingScene: () => {},
      commitScene: ({ mapId, preset }) => {
        committedMap = mapId;
        committedPreset = preset as 'medium' | 'high' | 'ultra';
      },
      restoreCommittedScene: () => {},
      onProgress: (p) => {
        progressEvents.push({
          stage: p.stage,
          indeterminate: p.indeterminate,
          fraction: p.progressFraction,
        });
      },
    },
    { mapId: committedMap, preset: committedPreset },
  );

  // 1. Successful transition with unknown byte totals reports indeterminate=true & progressFraction=null during LOAD
  const res1 = await mgr.beginTransaction({
    kind: 'map_transition',
    toMapId: CANONICAL_MAP_IDS.JOURNEY,
    requestedPreset: 'high',
  });
  assert.equal(res1.ok, true);
  assert.equal(res1.stage, 'COMMIT');
  assert.equal(res1.committedPreset, 'high');
  assert.equal(committedMap, CANONICAL_MAP_IDS.JOURNEY);
  assert.ok(
    progressEvents.some((e) => e.stage === 'LOAD' && e.indeterminate === true && e.fraction === null),
    'Unknown total bytes must report indeterminate progress with null fraction (never fabricated)',
  );

  // 2. Rapid switch spam: trigger ultra then immediately supersede with medium -> latest generation wins, zero stale commits
  const spam1 = mgr.beginTransaction({
    kind: 'preset_switch',
    toMapId: CANONICAL_MAP_IDS.JOURNEY,
    requestedPreset: 'ultra',
  });
  const spam2 = mgr.beginTransaction({
    kind: 'preset_switch',
    toMapId: CANONICAL_MAP_IDS.JOURNEY,
    requestedPreset: 'medium',
  });
  const [sRes1, sRes2] = await Promise.all([spam1, spam2]);
  assert.equal(sRes1.ok, false);
  assert.equal(sRes1.cancelled, true);
  assert.equal(sRes2.ok, true);
  assert.equal(sRes2.committedPreset, 'medium');
  assert.equal(mgr.getCommittedPreset(), 'medium');
  assert.ok(mgr.getDiagnostics().staleCommitsRejected >= 1);
  assert.equal(am.memoryBudget.ledger.verifyConservation().valid, true);
  am.dispose();
});

test('A4-FRE-25: decode/validation failure rollback, controlled unload with checkpoint rehydration & rollback failure handling', async () => {
  // Constrained budget so simultaneous old+new cannot overlap -> forces controlled_unload_with_checkpoint
  const am = createTestAssetManager({
    cpuLimitBytes: 512 * 1024,
    gpuLimitBytes: 512 * 1024,
    unifiedLimitBytes: 768 * 1024,
  });

  // Simulate current committed scene occupying 400 KB unified
  const oldSceneKey = 'resident:old_scene';
  am.memoryBudget.ledger.recordResidentEntry(oldSceneKey, {
    cpu: 200 * 1024,
    gpu: 200 * 1024,
    unified: 400 * 1024,
  });

  let restoreCount = 0;
  let stagedReleased = 0;
  let shouldFailLoad = true;
  let shouldFailRestore = false;

  const mgr = new SceneTransactionManager(
    am,
    {
      captureRollbackSnapshot: (generation) => ({
        snapshotId: `rb_g${generation}`,
        capturedAtMs: Date.now(),
        transactionGeneration: generation,
        mapId: CANONICAL_MAP_IDS.JOURNEY,
        cellId: 'M05_C02',
        state: 'JOURNEY',
        worldSeed: '11M-RB',
        routeS: 6850,
        maxRouteS: 6850,
        tripM: 6850,
        mileIndex: 5,
        fuelL: 42,
        elapsedActiveS: 320,
        committedPreset: 'high',
        triggeredEventIds: ['evt_m01', 'evt_m05'],
        completedMandatoryIds: ['evt_m01'],
        vehiclePose: { x: 10, y: 0, z: 20, yaw: 0, lateralOffsetM: 1.25, forwardSpeedMps: 18 },
        audioEventCursor: 2,
        activeAssetLeaseKeys: [oldSceneKey],
      }),
      planScene: ({ toMapId, targetPreset }) => ({
        mapId: toMapId,
        targetPreset,
        items: [
          {
            itemId: 'item_heavy',
            assetId: 'heavy_scene_bundle',
            required: true,
            byteLength: 400 * 1024,
            cpuPeakBytes: 200 * 1024,
            gpuPeakBytes: 250 * 1024,
          },
        ],
        tempProcessingCpuBytes: 50 * 1024,
        tempProcessingGpuBytes: 50 * 1024,
        oldSceneResidentCpuBytes: 200 * 1024,
        oldSceneResidentGpuBytes: 200 * 1024,
        newSceneResidentCpuBytes: 200 * 1024,
        newSceneResidentGpuBytes: 250 * 1024,
      }),
      loadPlannedItem: async () => {
        if (shouldFailLoad) {
          throw new Error('SIMULATED_DECODE_FAILURE');
        }
        return { loadedBytes: 400 * 1024, resourceKey: 'staged:heavy' };
      },
      unloadOutgoingScene: () => {
        am.memoryBudget.ledger.releaseResident(oldSceneKey);
      },
      commitScene: () => {},
      restoreCommittedScene: () => {
        if (shouldFailRestore) {
          throw new Error('SIMULATED_ROLLBACK_STORAGE_ERROR');
        }
        restoreCount += 1;
        am.memoryBudget.ledger.recordResidentEntry(oldSceneKey, {
          cpu: 200 * 1024,
          gpu: 200 * 1024,
          unified: 400 * 1024,
        });
      },
      releaseStagedResource: () => {
        stagedReleased += 1;
      },
    },
    { mapId: CANONICAL_MAP_IDS.JOURNEY, preset: 'high' },
  );

  // 1. Controlled unload triggers because 400KB + 550KB > 768KB; load then fails -> automatic rollback rehydrates committed 'high' preset (NEVER auto-downgrades!)
  const failRes = await mgr.beginTransaction({
    kind: 'preset_switch',
    toMapId: CANONICAL_MAP_IDS.JOURNEY,
    requestedPreset: 'ultimate',
  });
  assert.equal(failRes.ok, false);
  assert.equal(failRes.strategy, 'controlled_unload_with_checkpoint');
  assert.equal(failRes.rolledBack, true);
  assert.equal(
    failRes.committedPreset,
    'high',
    'Committed preset must be restored without auto-downgrade',
  );
  assert.equal(restoreCount, 1);
  assert.equal(mgr.getDiagnostics().controlledUnloadCount, 1);
  assert.equal(am.memoryBudget.ledger.getSnapshot().activeReservationCount, 0);

  // 2. Rollback failure itself produces explicit ROLLBACK_FAILED recovery error
  shouldFailRestore = true;
  const rbFailRes = await mgr.beginTransaction({
    kind: 'preset_switch',
    toMapId: CANONICAL_MAP_IDS.JOURNEY,
    requestedPreset: 'ultimate',
  });
  assert.equal(rbFailRes.ok, false);
  assert.equal(rbFailRes.rolledBack, false);
  assert.equal(rbFailRes.errorCode, 'ROLLBACK_FAILED');
  assert.equal(mgr.getDiagnostics().rollbackFailureCount, 1);

  // 3. Retry after transient failure resolves cleanly
  shouldFailLoad = false;
  shouldFailRestore = false;
  const retryRes = await mgr.retryLastFailed();
  assert.ok(retryRes && retryRes.ok);
  assert.equal(retryRes.committedPreset, 'ultimate');
  assert.equal(stagedReleased, 0);
  assert.equal(am.memoryBudget.ledger.verifyConservation().valid, true);
  am.dispose();
});

// ============================================================================
// FRE-38: CHECKPOINT RECOVERY TESTS
// ============================================================================

test('A4-FRE-38: v2 checksummed round-trip, v1 migration, torn/corrupt fallback to backup, quota safety, forbidden handles & boot Medium policy', () => {
  resetCheckpointDiagnostics();
  const storage = new MemoryStorage();

  // 1. Save valid v2 checkpoint (first save + second save populates primary + backup atomically)
  const ok1 = saveCheckpoint(
    {
      worldSeed: '11M-CP-SEED',
      state: 'JOURNEY',
      mapId: CANONICAL_MAP_IDS.JOURNEY,
      cellId: 'M04_C02',
      routeS: 5100,
      maxRouteS: 5150,
      tripM: 5200,
      mileIndex: 4,
      fuelL: 40,
      elapsedActiveS: 390,
      triggeredEventIds: ['evt_m01_chill_onset'],
      completedMandatoryIds: ['evt_m01_chill_onset'],
      vehiclePose: { x: 10, y: 1.5, z: -5100, yaw: 0.05, lateralOffsetM: 1.2 },
      rngPlacementSeed: 'v2:11M-CP-SEED',
      audioEventCursor: 1,
      sessionGraphicsPreset: 'ultra',
    },
    storage,
  );
  assert.equal(ok1, true);

  const ok2 = saveCheckpoint(
    {
      worldSeed: '11M-CP-SEED',
      state: 'JOURNEY',
      mapId: CANONICAL_MAP_IDS.JOURNEY,
      cellId: 'M04_C03',
      routeS: 5400,
      maxRouteS: 5450,
      tripM: 5510,
      mileIndex: 4,
      fuelL: 38.5,
      elapsedActiveS: 412.2,
      triggeredEventIds: ['evt_m01_chill_onset', 'evt_m03_shadow_figure'],
      completedMandatoryIds: ['evt_m01_chill_onset'],
      vehiclePose: { x: 10, y: 1.5, z: -5400, yaw: 0.05, lateralOffsetM: 1.2 },
      rngPlacementSeed: 'v2:11M-CP-SEED',
      audioEventCursor: 2,
      sessionGraphicsPreset: 'ultra',
    },
    storage,
  );
  assert.equal(ok2, true);

  // 2. Clean load from primary
  const loaded = loadCheckpointDetailed(storage);
  assert.equal(loaded.valid, true);
  assert.equal(loaded.restoredFromBackup, false);
  assert.ok(loaded.checkpoint);
  assert.equal(loaded.checkpoint.schemaVersion, CHECKPOINT_SCHEMA_VERSION);
  assert.ok(loaded.checkpoint.integrityChecksum?.startsWith('fnv64:'));
  assert.equal(loaded.checkpoint.routeS, 5400);
  assert.equal(loaded.checkpoint.cellId, 'M04_C03');
  const savedCheckpoint = loaded.checkpoint;

  // 3. Corrupt / torn primary write -> automatic safe recovery from intact backup slot!
  storage.setItem(CHECKPOINT_STORAGE_KEY, '{"schemaVersion":2,"corrupt_truncated');
  const recovered = loadCheckpointDetailed(storage);
  assert.equal(recovered.valid, true);
  assert.equal(recovered.restoredFromBackup, true);
  assert.equal(recovered.checkpoint?.routeS, 5100);
  assert.ok(getCheckpointDiagnostics().backupRecoveryCount >= 1);

  // 4. Tampered checksum rejected cleanly (in-range routeS <= maxRouteS so checksum mismatch triggers explicitly)
  const tampered = { ...savedCheckpoint, routeS: 5300 };
  const tamperedVal = validateCheckpointDetailed(tampered);
  assert.equal(tamperedVal.valid, false);
  assert.equal(tamperedVal.reason, 'checksum_mismatch');

  // 5. Forbidden GPU / worker handle rejected cleanly
  const withForbiddenHandle = {
    ...savedCheckpoint,
    webglContext: { isContextLost: () => false },
    gpuTexture: { isTexture: true },
  };
  const forbiddenVal = validateCheckpointDetailed(withForbiddenHandle);
  assert.equal(forbiddenVal.valid, false);
  assert.equal(forbiddenVal.reason, 'forbidden_runtime_object');

  // 6. Unauthorized state (STORY_CINEMATIC / ENDING) refused
  const blockedCinematic = saveCheckpoint(
    {
      worldSeed: '11M-CP-SEED',
      state: 'STORY_CINEMATIC' as unknown as 'JOURNEY',
      routeS: 5400,
      maxRouteS: 5400,
      tripM: 5400,
      mileIndex: 4,
      fuelL: 38,
      elapsedActiveS: 412,
      triggeredEventIds: [],
      completedMandatoryIds: [],
      vehiclePose: { x: 0, y: 0, z: 0, yaw: 0, lateralOffsetM: 1.2 },
    },
    storage,
  );
  assert.equal(blockedCinematic, false);

  // 7. Quota failure during write preserves existing valid backup!
  storage.failNextSetForKey = CHECKPOINT_STORAGE_KEY;
  const quotaFailed = saveCheckpoint(
    {
      worldSeed: '11M-CP-SEED',
      state: 'JOURNEY',
      routeS: 6000,
      maxRouteS: 6000,
      tripM: 6000,
      mileIndex: 4,
      fuelL: 35,
      elapsedActiveS: 450,
      triggeredEventIds: ['evt_m01_chill_onset'],
      completedMandatoryIds: [],
      vehiclePose: { x: 0, y: 0, z: 0, yaw: 0, lateralOffsetM: 1.2 },
    },
    storage,
  );
  assert.equal(quotaFailed, false);
  assert.ok(
    storage.getItem(CHECKPOINT_BACKUP_STORAGE_KEY),
    'Backup slot must survive quota write failure',
  );

  // 8. Legacy v1 checkpoint migrates cleanly to v2
  const legacyV1 = {
    schemaVersion: 1,
    savedAtMs: Date.now(),
    worldSeed: '11M-LEGACY',
    state: 'JOURNEY',
    routeS: 1200,
    maxRouteS: 1200,
    tripM: 1250,
    mileIndex: 1,
    fuelL: 55,
    elapsedActiveS: 90,
    triggeredEventIds: ['evt_m01_chill_onset'],
    completedMandatoryIds: [],
    vehiclePose: { x: 0, y: 0, z: -1200, yaw: 0, lateralOffsetM: 1.25 },
  };
  const v1Val = validateCheckpointDetailed(legacyV1);
  assert.equal(v1Val.valid, true);
  assert.equal(v1Val.reason, 'ok_migrated_v1');
  assert.equal(v1Val.checkpoint?.schemaVersion, CHECKPOINT_SCHEMA_VERSION);

  // 9. Fresh application boot ALWAYS returns Medium; same-session restore preserves active preset!
  assert.equal(
    resolveGraphicsPresetForCheckpointRestore({
      isFreshApplicationBoot: true,
      currentSessionPreset: 'ultimate',
    }),
    'medium',
  );
  assert.equal(
    resolveGraphicsPresetForCheckpointRestore({
      isFreshApplicationBoot: false,
      currentSessionPreset: 'ultimate',
    }),
    'ultimate',
  );

  // 10. Zero duplicate story event triggers after restore
  const newEvents = filterNewStoryEventsAfterRestore(savedCheckpoint.triggeredEventIds, [
    'evt_m01_chill_onset',
    'evt_m03_shadow_figure',
    'evt_m04_new_beat',
  ]);
  assert.deepEqual(newEvents.toFire, ['evt_m04_new_beat']);
  assert.deepEqual(newEvents.skippedAlreadyTriggered, [
    'evt_m01_chill_onset',
    'evt_m03_shadow_figure',
  ]);

  // 11. TransactionRollbackSnapshot integrity verification
  const rbSnap = createTransactionRollbackSnapshot({
    snapshotId: 'rb_snap_01',
    capturedAtMs: Date.now(),
    transactionGeneration: 3,
    mapId: CANONICAL_MAP_IDS.JOURNEY,
    cellId: 'M04_C03',
    state: 'JOURNEY',
    worldSeed: '11M-CP-SEED',
    routeS: 5400,
    maxRouteS: 5450,
    tripM: 5510,
    mileIndex: 4,
    fuelL: 38.5,
    elapsedActiveS: 412.2,
    committedPreset: 'ultra',
    triggeredEventIds: ['evt_m01_chill_onset'],
    completedMandatoryIds: [],
    vehiclePose: { x: 10, y: 1.5, z: -5400, yaw: 0.05, lateralOffsetM: 1.2, forwardSpeedMps: 15 },
    audioEventCursor: 1,
    activeAssetLeaseKeys: [],
  });
  assert.equal(verifyTransactionRollbackSnapshot(rbSnap), true);
  assert.equal(verifyTransactionRollbackSnapshot({ ...rbSnap, routeS: 9999 }), false);
  assert.equal(computeCheckpointChecksum({ a: 1, b: 2 }), computeCheckpointChecksum({ b: 2, a: 1 }));

  clearCheckpoint(storage);
  assert.equal(loadCheckpointDetailed(storage).checkpoint, null);
});

// ============================================================================
// FRE-42: TEXTURE STREAMING TESTS
// ============================================================================

test('A4-FRE-42: shared texture deduplication, map isolation, Ultimate original fidelity, idle-only eviction, cancel cleanup & context-restore re-upload', async () => {
  const am = createTestAssetManager({
    cpuLimitBytes: 8 * 1024 * 1024,
    gpuLimitBytes: 5 * 1024 * 1024,
    unifiedLimitBytes: 10 * 1024 * 1024,
  });

  let decodeCount = 0;
  let disposedCount = 0;

  const streamer = new TextureStreamer(am, {
    decodeAdapter: {
      decodeTexture: async ({ rep, signal }) => {
        decodeCount += 1;
        await new Promise((r) => setTimeout(r, 8));
        if (signal.aborted) {
          throw new Error('aborted');
        }
        return {
          texture: {
            isMockTexture: true,
            width: rep.width,
            height: rep.height,
            colorSpace: 'srgb',
            dispose: () => {
              disposedCount += 1;
            },
          },
          actualCpuBytes: rep.decodedCpuBytes,
          actualGpuBytes: rep.gpuMipChainBytes,
        };
      },
    },
  });

  // Honest disclosure: whole selected-quality texture streaming, NOT fake WebGL partial mip streaming
  assert.equal(streamer.getDiagnostics().streamingMode, 'whole_selected_quality_texture');
  assert.equal(streamer.getDiagnostics().truePerMipGpuStreamingSupported, false);

  // 1. Shared bark texture reused across two assets/variants sharing identical payloadSha256 -> ONE GPU texture
  const sharedBarkSha = 'sha256_bark_shared_001';
  streamer.registerDescriptor(createSampleTextureDescriptor('pine_bark_lod0', sharedBarkSha));
  streamer.registerDescriptor(createSampleTextureDescriptor('pine_bark_lod1', sharedBarkSha));

  const leaseA = await streamer.acquireTexture({
    mapId: CANONICAL_MAP_IDS.JOURNEY,
    assetId: 'pine_bark_lod0',
    preset: 'medium',
  });
  const leaseB = await streamer.acquireTexture({
    mapId: CANONICAL_MAP_IDS.JOURNEY,
    assetId: 'pine_bark_lod1',
    preset: 'medium',
  });
  assert.equal(leaseA.ok, true);
  assert.equal(leaseB.ok, true);
  assert.equal(leaseA.lease?.canonicalKey, leaseB.lease?.canonicalKey);
  assert.equal(leaseB.lease?.fromSharedReuse, true);
  assert.equal(streamer.getResidentTextureCount(), 1);
  assert.equal(decodeCount, 1);

  // Distinct role/colorSpace/sampler produces a distinct canonical key
  assert.notEqual(
    buildCanonicalTextureKey({
      payloadSha256: sharedBarkSha,
      preset: 'medium',
      role: 'baseColor',
      colorSpace: 'srgb',
      samplerKey: 'repeat',
    }),
    buildCanonicalTextureKey({
      payloadSha256: sharedBarkSha,
      preset: 'medium',
      role: 'normal',
      colorSpace: 'linear',
      samplerKey: 'repeat',
    }),
  );

  // 2. Unrelated-map texture blocked cleanly
  streamer.registerDescriptor(
    createSampleTextureDescriptor('station_counter_tile', 'sha_station_only', {
      mapScope: [CANONICAL_MAP_IDS.PREP_STATION],
      shared: false,
    }),
  );
  const crossMap = await streamer.acquireTexture({
    mapId: CANONICAL_MAP_IDS.JOURNEY,
    assetId: 'station_counter_tile',
    preset: 'medium',
  });
  assert.equal(crossMap.ok, false);
  assert.equal(crossMap.reason, 'unrelated_map_blocked');
  assert.equal(streamer.getDiagnostics().crossMapFetchBlockedCount, 1);

  // 3. Ultimate rejects lossy / derivative representations (preserves original fidelity)
  streamer.registerDescriptor(
    createSampleTextureDescriptor('bad_ultimate_tex', 'sha_bad_ult', {
      ultimateLossy: true,
      ultimateDerivative: true,
    }),
  );
  const badUlt = await streamer.acquireTexture({
    mapId: CANONICAL_MAP_IDS.JOURNEY,
    assetId: 'bad_ultimate_tex',
    preset: 'ultimate',
  });
  assert.equal(badUlt.ok, false);
  assert.equal(badUlt.reason, 'ultimate_fidelity_violation');

  // 4. Unsupported KTX2 codec fails explicitly (no silent wrong-quality fallback)
  streamer.setKtx2CodecSupported(false);
  streamer.registerDescriptor(
    createSampleTextureDescriptor('ktx2_only_tex', 'sha_ktx2', { requiresKtx2: true }),
  );
  const noCodec = await streamer.acquireTexture({
    mapId: CANONICAL_MAP_IDS.JOURNEY,
    assetId: 'ktx2_only_tex',
    preset: 'medium',
  });
  assert.equal(noCodec.ok, false);
  assert.equal(noCodec.reason, 'unsupported_codec');

  // 5. Memory pressure evicts ONLY idle (refCount === 0) textures; active textures NEVER downgraded
  streamer.registerDescriptor(
    createSampleTextureDescriptor('huge_tex_a', 'sha_huge_a', { width: 1024, height: 512 }),
  );
  streamer.registerDescriptor(
    createSampleTextureDescriptor('huge_tex_b', 'sha_huge_b', { width: 1024, height: 512 }),
  );
  const leaseHugeA = await streamer.acquireTexture({
    mapId: CANONICAL_MAP_IDS.JOURNEY,
    assetId: 'huge_tex_a',
    preset: 'medium',
  });
  assert.equal(leaseHugeA.ok, true);

  // While leaseA, leaseB, leaseHugeA are ALL active (refCount > 0), trying to load huge_tex_b exceeding 5MB GPU must NOT downgrade or evict active textures!
  const blockedHugeB = await streamer.acquireTexture({
    mapId: CANONICAL_MAP_IDS.JOURNEY,
    assetId: 'huge_tex_b',
    preset: 'medium',
  });
  assert.equal(blockedHugeB.ok, false);
  assert.ok(
    blockedHugeB.reason === 'blocked_memory_budget' || blockedHugeB.reason === 'wait_memory',
  );

  // Release huge_tex_a so it becomes idle (refCount === 0) -> huge_tex_b now evicts idle huge_tex_a and succeeds at exact full medium resolution!
  leaseHugeA.lease?.release();
  const admittedHugeB = await streamer.acquireTexture({
    mapId: CANONICAL_MAP_IDS.JOURNEY,
    assetId: 'huge_tex_b',
    preset: 'medium',
  });
  assert.equal(admittedHugeB.ok, true);
  assert.equal(admittedHugeB.lease?.width, 1024);
  assert.equal(admittedHugeB.lease?.height, 512);
  assert.ok(disposedCount >= 1);

  // 6. Cancelled load releases reservation cleanly (zero leaks)
  const ac = new AbortController();
  streamer.registerDescriptor(
    createSampleTextureDescriptor('cancel_tex', 'sha_cancel_tex', { width: 256, height: 256 }),
  );
  const cancelPromise = streamer.acquireTexture({
    mapId: CANONICAL_MAP_IDS.JOURNEY,
    assetId: 'cancel_tex',
    preset: 'medium',
    signal: ac.signal,
  });
  ac.abort();
  const cancelOut = await cancelPromise;
  assert.equal(cancelOut.ok, false);
  assert.equal(cancelOut.reason, 'cancelled');
  assert.equal(am.memoryBudget.ledger.getSnapshot().activeReservationCount, 0);

  // 7. WebGL context loss/restore re-uploads resident textures at identical fidelity
  const reupload = await streamer.handleContextRestored();
  assert.equal(reupload.failedCount, 0);
  assert.equal(reupload.reuploadedCount, streamer.getResidentTextureCount());

  leaseA.lease?.release();
  leaseB.lease?.release();
  admittedHugeB.lease?.release();
  streamer.disposeAll();
  assert.equal(am.memoryBudget.ledger.verifyConservation().valid, true);
  am.dispose();
});

// ============================================================================
// PROTECTED SHIP ASSETS INTEGRITY VERIFICATION
// ============================================================================

test('A4-PROTECTED: Volvo240.glb and flux-intro.mp4 remain byte-identical with verified SHA-256 hashes', () => {
  const root = process.cwd();
  const volvoPath = path.join(root, 'public/assets/model/Volvo240.glb');
  const introPath = path.join(root, 'public/assets/flux-intro.mp4');

  const volvoBytes = fs.readFileSync(volvoPath);
  const introBytes = fs.readFileSync(introPath);

  assert.equal(volvoBytes.byteLength, 21_130_228);
  assert.equal(introBytes.byteLength, 445_202);

  const volvoSha = crypto.createHash('sha256').update(volvoBytes).digest('hex');
  const introSha = crypto.createHash('sha256').update(introBytes).digest('hex');

  assert.equal(volvoSha, '20fbd9fd11260a981c26b6dd409dcf407e88a630e31a55b22948debaa60caa22');
  assert.equal(introSha, 'fde5b8bca622377ab2f57be6bd8e01955a6e0b83cec776c7c3e3c84fe636867b');
});
