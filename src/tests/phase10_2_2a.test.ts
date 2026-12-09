import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';

import {
  AssetRegistry,
  MAX_RUNTIME_VEGETATION_LOD0_TRIANGLES,
  validateAssetRegistry,
  type RuntimeAssetDescriptor,
} from '../assets/assetRegistry';
import {
  AsyncAssetLoadingQueue,
  AssetLoadError,
} from '../assets/loadingQueue';
import { ResourceLifecycleManager } from '../assets/resourceLifecycle';
import {
  ASSET_MEMORY_BUDGETS,
  AssetMemoryBudgetManager,
} from '../assets/memoryBudget';
import {
  LodManager,
  ManagedLodInstance,
  getLodThresholdsForPreset,
  selectLodLevel,
} from '../assets/lodManager';
import {
  WorldAssetStreamer,
  computeChunkAssetPriority,
} from '../assets/worldAssetStreamer';
import { AssetManager } from '../assets/assetManager';
import { ProceduralWorldRoute } from '../world/routeGenerator';
import { WorldAssetLibrary } from '../world/worldAssetLibrary';
import { WorldChunkStreamer } from '../world/chunkStreamer';

function makeTestMesh(name: string, radius = 1): THREE.Group {
  const g = new THREE.Group();
  g.name = name;
  const geo = new THREE.BoxGeometry(radius, radius * 2, radius);
  const mat = new THREE.MeshStandardMaterial({ color: 0x334433 });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.y = radius; // Bottom sits at y=0
  g.add(mesh);
  return g;
}

// ---------------------------------------------------------------------------
// 1. Asset Registry Validation
// ---------------------------------------------------------------------------
test('P10.2.2A-01: AssetRegistry validates IDs, dependencies, cycles, LOD monotonicity, and legacy manifest ingestion', () => {
  const registry = new AssetRegistry();
  const baseReport = registry.validate();

  assert.equal(baseReport.valid, true, 'Default Phase 01-09 + audio registry must validate cleanly');
  assert.ok(baseReport.protectedCount >= 2, 'Protected Volvo240.glb and flux-intro.mp4 must be tracked');
  assert.ok(baseReport.proceduralCount >= 4, 'Procedural internal bundles must be tracked');
  assert.equal(registry.get('volvo_240_phase03')?.approvalState, 'protected');
  assert.equal(registry.get('flux_intro_video')?.approvalState, 'protected');
  assert.equal(registry.get('volvo_240_master')?.approvalState, 'review_required');

  // Test duplicate IDs, missing dependencies, circular dependencies, unsafe paths & non-monotonic LODs
  const invalidDescriptors: RuntimeAssetDescriptor[] = [
    {
      id: 'Invalid ID!',
      category: 'prop',
      kind: 'gltf',
      format: 'glb',
      path: 'https://evil.example/model.glb',
      approvalState: 'approved',
      available: true,
      dependencies: ['missing_dep_xyz'],
      fallbackStrategy: 'procedural',
      estimatedCpuBytes: -10,
      estimatedGpuBytes: 1024,
      notes: 'Intentionally broken descriptor',
    },
    {
      id: 'cycle_a',
      category: 'prop',
      kind: 'gltf',
      format: 'glb',
      path: '/assets/props/a.glb',
      approvalState: 'approved',
      available: true,
      dependencies: ['cycle_b'],
      fallbackStrategy: 'procedural',
      estimatedCpuBytes: 1024,
      estimatedGpuBytes: 2048,
      notes: 'Cycle node A',
    },
    {
      id: 'cycle_b',
      category: 'prop',
      kind: 'gltf',
      format: 'glb',
      path: '/assets/props/b.glb',
      approvalState: 'approved',
      available: true,
      dependencies: ['cycle_a'],
      fallbackStrategy: 'procedural',
      estimatedCpuBytes: 1024,
      estimatedGpuBytes: 2048,
      notes: 'Cycle node B',
    },
    {
      id: 'bad_lod_prop',
      category: 'prop',
      kind: 'gltf',
      format: 'glb',
      path: '/assets/props/bad_lod.glb',
      approvalState: 'approved',
      available: true,
      dependencies: [],
      fallbackStrategy: 'procedural',
      estimatedCpuBytes: 1024,
      estimatedGpuBytes: 2048,
      lods: {
        LOD0: {
          level: 'LOD0',
          path: '/assets/props/bad_lod0.glb',
          format: 'glb',
          estimatedTriangles: 1000,
          estimatedCpuBytes: 512,
          estimatedGpuBytes: 1024,
        },
        LOD1: {
          level: 'LOD1',
          path: '/assets/props/bad_lod1.glb',
          format: 'glb',
          estimatedTriangles: 2500, // Higher than LOD0 -> invalid!
          estimatedCpuBytes: 512,
          estimatedGpuBytes: 1024,
        },
      },
      notes: 'Non-monotonic LOD order',
    },
  ];

  const badReport = validateAssetRegistry([...invalidDescriptors, invalidDescriptors[1]]);
  assert.equal(badReport.valid, false);
  const codes = new Set(badReport.issues.map((i) => i.code));
  assert.ok(codes.has('INVALID_ID'));
  assert.ok(codes.has('UNSAFE_PATH'));
  assert.ok(codes.has('NEGATIVE_MEMORY_ESTIMATE'));
  assert.ok(codes.has('MISSING_DEPENDENCY'));
  assert.ok(codes.has('CIRCULAR_DEPENDENCY'));
  assert.ok(codes.has('DUPLICATE_ID'));
  assert.ok(codes.has('LOD_ORDER_NON_MONOTONIC'));
});

// ---------------------------------------------------------------------------
// 2. Duplicate Loading Request Elimination
// ---------------------------------------------------------------------------
test('P10.2.2A-02: Duplicate concurrent loading requests coalesce to a single underlying loader invocation', async () => {
  const queue = new AsyncAssetLoadingQueue({ maxConcurrency: 2, maxQueueSize: 16 });
  let loaderInvocations = 0;

  const loader = async () => {
    loaderInvocations += 1;
    await new Promise((r) => setTimeout(r, 20));
    return { meshName: 'shared_birch_lod0' };
  };

  const h1 = queue.enqueue('birch_1:LOD0', loader, { priority: 'low' });
  const h2 = queue.enqueue('birch_1:LOD0', loader, { priority: 'high' });
  const h3 = queue.enqueue('birch_1:LOD0', loader, { priority: 'critical' });

  const [r1, r2, r3] = await Promise.all([h1.promise, h2.promise, h3.promise]);
  assert.equal(loaderInvocations, 1, 'Underlying loader must run exactly ONCE');
  assert.equal(r1, r2);
  assert.equal(r2, r3);

  const metrics = queue.getMetrics();
  assert.equal(metrics.deduplicatedCount, 2);
  assert.equal(metrics.completedCount, 1);

  // Also test per-caller cancellation on coalesced request: cancelling 1 caller must not abort remaining caller
  let secondInvocations = 0;
  const slowLoader = async (signal: AbortSignal) => {
    secondInvocations += 1;
    await new Promise((r) => setTimeout(r, 25));
    assert.equal(signal.aborted, false, 'Signal must remain active while another caller is subscribed');
    return 'ok';
  };
  const c1 = queue.enqueue('shared_tex_bark', slowLoader);
  const c2 = queue.enqueue('shared_tex_bark', slowLoader);
  c1.cancel('Caller 1 no longer needs texture');

  await assert.rejects(c1.promise, (err: unknown) => err instanceof AssetLoadError && err.code === 'CANCELLED');
  assert.equal(await c2.promise, 'ok');
  assert.equal(secondInvocations, 1);

  queue.dispose();
});

// ---------------------------------------------------------------------------
// 3. Loading Queue Concurrency, Priority, Bounded Queue, Cancellation & Timeout
// ---------------------------------------------------------------------------
test('P10.2.2A-03: Loading queue enforces concurrency cap, priority ordering, bounded capacity, and timeouts', async () => {
  const queue = new AsyncAssetLoadingQueue({
    maxConcurrency: 2,
    maxQueueSize: 3,
    defaultTimeoutMs: 500,
  });

  let active = 0;
  let peakActive = 0;
  const executionOrder: string[] = [];
  const gates: Array<() => void> = [];

  const gatedLoader = (label: string) => async () => {
    active += 1;
    peakActive = Math.max(peakActive, active);
    executionOrder.push(label);
    await new Promise<void>((resolve) => {
      gates.push(resolve);
    });
    active -= 1;
    return label;
  };

  // Fill the 2 active slots
  const j1 = queue.enqueue('active_1', gatedLoader('active_1'), { priority: 'normal' });
  const j2 = queue.enqueue('active_2', gatedLoader('active_2'), { priority: 'normal' });
  // Fill the 3 queued slots with mixed priorities
  const jLow = queue.enqueue('q_low', gatedLoader('q_low'), { priority: 'low' });
  const jNorm = queue.enqueue('q_norm', gatedLoader('q_norm'), { priority: 'normal' });
  const jHigh = queue.enqueue('q_high', gatedLoader('q_high'), { priority: 'high' });

  assert.equal(queue.getMetrics().activeCount, 2);
  assert.equal(queue.getMetrics().queuedCount, 3);

  // Another low-priority request must be rejected because queue is full (maxQueueSize=3)
  const jOverflow = queue.enqueue('q_overflow', gatedLoader('q_overflow'), { priority: 'low' });
  await assert.rejects(
    jOverflow.promise,
    (err: unknown) => err instanceof AssetLoadError && err.code === 'QUEUE_FULL',
  );

  // Critical request displaces the lowest-priority queued item (q_low)
  const jCrit = queue.enqueue('q_crit', gatedLoader('q_crit'), { priority: 'critical' });
  await assert.rejects(
    jLow.promise,
    (err: unknown) => err instanceof AssetLoadError && err.code === 'QUEUE_FULL',
  );

  // Drain all jobs step-by-step
  while (gates.length > 0 || queue.getMetrics().activeCount > 0 || queue.getMetrics().queuedCount > 0) {
    const nextRelease = gates.shift();
    if (nextRelease) nextRelease();
    await new Promise((r) => setTimeout(r, 2));
  }

  await Promise.all([j1.promise, j2.promise, jCrit.promise, jHigh.promise, jNorm.promise]);

  assert.equal(peakActive, 2, 'Active concurrency must never exceed maxConcurrency=2');
  // After active_1 & active_2 started, queued jobs must run in strict priority order: critical -> high -> normal
  assert.deepEqual(executionOrder.slice(2), ['q_crit', 'q_high', 'q_norm']);

  // Timeout verification
  const timedOut = queue.enqueue(
    'stalled_asset',
    async (signal) =>
      new Promise<string>((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(new Error('aborted')));
      }),
    { timeoutMs: 35 },
  );
  await assert.rejects(
    timedOut.promise,
    (err: unknown) => err instanceof AssetLoadError && err.code === 'TIMEOUT',
  );
  assert.equal(queue.getMetrics().timedOutCount, 1);

  queue.dispose();
});

// ---------------------------------------------------------------------------
// 4 & 5. Reference Counting & Shared Resource Protection
// ---------------------------------------------------------------------------
test('P10.2.2A-04 & 05: ResourceLifecycleManager enforces ref-counting, shared protection, and safe GPU disposal', () => {
  const lifecycle = new ResourceLifecycleManager();
  let texDisposedCount = 0;
  let volvoDisposedCount = 0;

  const sharedBarkTex = new THREE.DataTexture(new Uint8Array(16 * 16 * 4), 16, 16);
  sharedBarkTex.dispose = () => {
    texDisposedCount += 1;
  };

  const volvoGeo = new THREE.BoxGeometry(1, 1, 1);
  volvoGeo.dispose = () => {
    volvoDisposedCount += 1;
  };

  lifecycle.register({
    key: 'texture:shared_pine_bark',
    assetId: 'shared_pine_bark',
    kind: 'texture',
    resource: sharedBarkTex,
    estimatedCpuBytes: 2048,
    estimatedGpuBytes: 8192,
    shared: true,
    initialRefCount: 0,
  });

  lifecycle.register({
    key: 'model:volvo_240_phase03',
    assetId: 'volvo_240_phase03',
    kind: 'geometry',
    resource: volvoGeo,
    estimatedCpuBytes: 21_130_228,
    estimatedGpuBytes: 42 * 1024 * 1024,
    shared: true,
    protectedResource: true,
    initialRefCount: 0,
  });

  // Two consumers acquire shared texture
  assert.ok(lifecycle.acquire('texture:shared_pine_bark'));
  assert.ok(lifecycle.acquire('texture:shared_pine_bark'));
  assert.equal(lifecycle.getRefCount('texture:shared_pine_bark'), 2);

  // Attempting to dispose while refCount > 0 MUST be blocked
  const blockedInUse = lifecycle.tryDispose('texture:shared_pine_bark');
  assert.equal(blockedInUse.disposed, false);
  assert.equal(blockedInUse.reason, 'in_use');
  assert.equal(texDisposedCount, 0);

  // Attempting to dispose protected Volvo asset MUST be blocked even at refCount === 0
  const blockedProtected = lifecycle.tryDispose('model:volvo_240_phase03');
  assert.equal(blockedProtected.disposed, false);
  assert.equal(blockedProtected.reason, 'protected');
  assert.equal(volvoDisposedCount, 0);

  // Release both refs, verify double-release clamps cleanly at 0
  assert.equal(lifecycle.release('texture:shared_pine_bark'), 1);
  assert.equal(lifecycle.release('texture:shared_pine_bark'), 0);
  assert.equal(lifecycle.release('texture:shared_pine_bark'), 0);
  assert.equal(lifecycle.getStats().underflowReleaseWarnings, 1);

  // Now disposal succeeds cleanly
  const disposedOk = lifecycle.tryDispose('texture:shared_pine_bark');
  assert.equal(disposedOk.disposed, true);
  assert.equal(texDisposedCount, 1);

  lifecycle.disposeAll();
  assert.equal(volvoDisposedCount, 1, 'Shutdown disposeAll frees protected resources cleanly');
});

// ---------------------------------------------------------------------------
// 6. Cache Eviction Under Memory Pressure & Scene Transition Leak Protection
// ---------------------------------------------------------------------------
test('P10.2.2A-06: Cache eviction frees LRU unreferenced resources under memory pressure while retaining in-use and protected assets', () => {
  const manager = new AssetManager(undefined, { graphicsPreset: 'low' });
  // Low preset targets i3-7020U / Intel HD 620 / 8 GB RAM (160 MB GPU budget)
  assert.equal(manager.memoryBudget.getActiveBudget().maxEstimatedGpuBytes, ASSET_MEMORY_BUDGETS.low.maxEstimatedGpuBytes);

  // Configure small deterministic test budget (10 MB GPU, soft threshold 70% = 7 MB)
  manager.memoryBudget.setBudgetOverride({
    maxEstimatedGpuBytes: 10 * 1024 * 1024,
    maxEstimatedCpuBytes: 10 * 1024 * 1024,
    softEvictionRatio: 0.7,
    criticalEvictionRatio: 0.9,
  });

  const disposedOrder: string[] = [];
  const regEntry = (key: string, gpuMb: number, opts?: { refCount?: number; protectedResource?: boolean; sceneTag?: string }) => {
    manager.lifecycle.register({
      key,
      assetId: key,
      kind: 'model_prototype',
      resource: makeTestMesh(key),
      estimatedCpuBytes: gpuMb * 512 * 1024,
      estimatedGpuBytes: gpuMb * 1024 * 1024,
      shared: true,
      protectedResource: opts?.protectedResource ?? false,
      sceneTag: opts?.sceneTag,
      initialRefCount: opts?.refCount ?? 0,
      disposeFn: () => disposedOrder.push(key),
    });
  };

  regEntry('protected_volvo', 3, { protectedResource: true, refCount: 0 });
  regEntry('oldest_unused', 3, { refCount: 0, sceneTag: 'prep_house' });
  regEntry('active_tree', 3, { refCount: 2, sceneTag: 'world_journey' });
  regEntry('newer_unused', 3, { refCount: 0, sceneTag: 'prep_house' });
  // Total GPU = 12 MB > 7 MB soft limit (needs to free >= 5 MB)

  const report = manager.evictUnderMemoryPressure();
  assert.deepEqual(report.evictedKeys, ['oldest_unused', 'newer_unused'], 'Must evict unreferenced entries in strict LRU order');
  assert.deepEqual(disposedOrder, ['oldest_unused', 'newer_unused']);
  assert.equal(manager.lifecycle.has('protected_volvo'), true, 'Protected asset must never be evicted');
  assert.equal(manager.lifecycle.has('active_tree'), true, 'Referenced asset must never be evicted');

  // Verify estimated vs measured telemetry separation
  const diag = manager.getRuntimeDiagnostics({
    memory: { geometries: 42, textures: 15 },
    render: { calls: 98, triangles: 245_000 },
  });
  assert.equal(diag.memory.estimated.source, 'estimated_descriptor_and_buffer_accounting');
  assert.equal(diag.memory.estimated.gpuBytes, 6 * 1024 * 1024);
  assert.equal(diag.memory.measured.webglGeometries, 42);
  assert.equal(diag.memory.measured.webglTextures, 15);
  assert.equal(diag.memory.measured.drawCalls, 98);
  assert.equal(diag.memory.measured.renderedTriangles, 245_000);
  assert.equal(
    diag.memory.measured.gpuVramMeasurementStatus,
    'not_exposed_by_webgl_api_use_estimated_and_object_counts',
  );

  // Verify scene transition leak guard reports retained in-use keys and cleans unreferenced ones
  regEntry('prep_only_unused', 1, { refCount: 0, sceneTag: 'PREPARATION_HOME' });
  regEntry('prep_only_leaked', 1, { refCount: 1, sceneTag: 'PREPARATION_HOME' });
  const transReport = manager.onSceneTransition('PREPARATION_HOME');
  assert.deepEqual(transReport.evictedKeys, ['prep_only_unused']);
  assert.deepEqual(transReport.retainedInUseKeys, ['prep_only_leaked']);

  manager.dispose();
});

// ---------------------------------------------------------------------------
// 7. LOD Selection, Hysteresis, Graphics Presets & Consistent Pivot
// ---------------------------------------------------------------------------
test('P10.2.2A-07: LOD selection enforces thresholds, hysteresis anti-popping, preset scaling, single active LOD, and consistent pivot', () => {
  const highThresholds = getLodThresholdsForPreset('high', 'vegetation');
  const lowThresholds = getLodThresholdsForPreset('low', 'vegetation');
  assert.ok(
    lowThresholds.lod0ToLod1M < highThresholds.lod0ToLod1M,
    'Low preset must transition to lower LODs earlier than High preset',
  );

  const allLevels = ['LOD0', 'LOD1', 'LOD2', 'LOD3', 'impostor'] as const;

  // Initial selections across distance range (high preset: LOD0<=28, LOD1<=64, LOD2<=120, LOD3<=195, impostor<=340)
  assert.equal(selectLodLevel({ distanceM: 10, availableLevels: allLevels, thresholds: highThresholds }), 'LOD0');
  assert.equal(selectLodLevel({ distanceM: 45, availableLevels: allLevels, thresholds: highThresholds }), 'LOD1');
  assert.equal(selectLodLevel({ distanceM: 90, availableLevels: allLevels, thresholds: highThresholds }), 'LOD2');
  assert.equal(selectLodLevel({ distanceM: 150, availableLevels: allLevels, thresholds: highThresholds }), 'LOD3');
  assert.equal(selectLodLevel({ distanceM: 240, availableLevels: allLevels, thresholds: highThresholds }), 'impostor');
  assert.equal(selectLodLevel({ distanceM: 400, availableLevels: allLevels, thresholds: highThresholds }), 'culled');

  // Hysteresis check around LOD0 -> LOD1 boundary (28 m, margin = max(2.5, 28*0.12) = 3.36 m -> [24.64, 31.36])
  let state = selectLodLevel({ distanceM: 25, availableLevels: allLevels, thresholds: highThresholds });
  assert.equal(state, 'LOD0');
  // Crossing 28m slightly to 30m MUST stay LOD0 (inside hysteresis band)
  state = selectLodLevel({ distanceM: 30, availableLevels: allLevels, currentState: state, thresholds: highThresholds });
  assert.equal(state, 'LOD0');
  // Exceeding 31.36m switches cleanly to LOD1
  state = selectLodLevel({ distanceM: 32, availableLevels: allLevels, currentState: state, thresholds: highThresholds });
  assert.equal(state, 'LOD1');
  // Stepping back slightly to 26m MUST stay LOD1 (prevents oscillation!)
  state = selectLodLevel({ distanceM: 26, availableLevels: allLevels, currentState: state, thresholds: highThresholds });
  assert.equal(state, 'LOD1');
  // Moving well inside (< 24.64m) upgrades cleanly back to LOD0
  state = selectLodLevel({ distanceM: 24, availableLevels: allLevels, currentState: state, thresholds: highThresholds });
  assert.equal(state, 'LOD0');

  // ManagedLodInstance: consistent bottom_center pivot + strictly 1 active LOD visible at any time
  const lodInst = new ManagedLodInstance({
    id: 'birch_tree_01',
    assetId: 'env_birch_pack',
    category: 'vegetation',
    pivot: 'bottom_center',
  });
  const lod0Obj = makeTestMesh('birch_lod0', 1.2);
  lod0Obj.position.set(2.5, 3.0, -1.5); // Offset geometry before normalization
  const lod1Obj = makeTestMesh('birch_lod1', 1.0);
  const lod2Obj = makeTestMesh('birch_lod2', 0.8);

  lodInst.attachLodObject('LOD0', lod0Obj, { normalizePivot: true });
  lodInst.attachLodObject('LOD1', lod1Obj, { normalizePivot: true });
  lodInst.attachLodObject('LOD2', lod2Obj, { normalizePivot: true });

  // Verify bottom_center normalization placed LOD0 bottom at y=0
  const box0 = new THREE.Box3().setFromObject(lod0Obj);
  assert.ok(Math.abs(box0.min.y) < 1e-4, `Normalized bottom_center min.y must be 0, got ${box0.min.y}`);

  const lodManager = new LodManager('high');
  lodManager.registerInstance(lodInst);
  lodInst.root.position.set(0, 0, -15);
  lodManager.update(new THREE.Vector3(0, 0, 0));
  assert.equal(lodInst.getActiveState(), 'LOD0');
  assert.equal(lodInst.getVisibleLodCount(), 1, 'Exactly one LOD child must be visible');

  lodInst.root.position.set(0, 0, -50);
  lodManager.update(new THREE.Vector3(0, 0, 0));
  assert.equal(lodInst.getActiveState(), 'LOD1');
  assert.equal(lodInst.getVisibleLodCount(), 1, 'Exactly one LOD child must be visible after transition');

  // Switch to Low preset and verify tighter threshold triggers LOD2 at 50m
  lodManager.setGraphicsPreset('low');
  lodManager.update(new THREE.Vector3(0, 0, 0));
  assert.equal(lodInst.getActiveState(), 'LOD2');
  assert.equal(lodInst.getVisibleLodCount(), 1);
});

// ---------------------------------------------------------------------------
// 8. World Asset Streaming Lifecycle & Chunk Streamer Integration
// ---------------------------------------------------------------------------
test('P10.2.2A-08: WorldAssetStreamer prioritizes player vicinity, bounds queue, streams incrementally, and releases on chunk unload', async () => {
  // Verify forward-biased priority calculation
  assert.equal(computeChunkAssetPriority(5, 5, 1).priority, 'critical');
  assert.equal(computeChunkAssetPriority(6, 5, 1).priority, 'high');
  assert.equal(computeChunkAssetPriority(4, 5, 1).priority, 'normal');
  assert.equal(computeChunkAssetPriority(10, 5, 1).priority, 'low');

  const releasedKeys: string[] = [];
  const cancelledKeys: string[] = [];
  const loadedOrder: number[] = [];

  const streamer = new WorldAssetStreamer(
    {
      loadBinding: (chunkIndex, binding) => {
        loadedOrder.push(chunkIndex);
        const key = `chunk_${chunkIndex}_${binding.assetId}`;
        let rejectFn!: (err: Error) => void;
        const promise = new Promise<{ resourceKey: string; usedFallback: boolean }>((resolve, reject) => {
          rejectFn = reject;
          setTimeout(() => resolve({ resourceKey: key, usedFallback: true }), 10);
        });
        return {
          handleId: chunkIndex,
          requestKey: key,
          promise,
          cancel: () => {
            cancelledKeys.push(key);
            rejectFn(new Error('cancelled'));
          },
        };
      },
      releaseResource: (key) => releasedKeys.push(key),
    },
    'low',
    { maxDeferredQueueSize: 4, maxOpsPerFrame: 2, frameBudgetMs: 10 },
  );

  streamer.updatePlayerChunk(10);
  streamer.onChunkLoaded(13, 'M02_C05', [{ assetId: 'far_tree' }]);
  streamer.onChunkLoaded(10, 'M02_C02', [{ assetId: 'curr_tree' }]);
  streamer.onChunkLoaded(11, 'M02_C03', [{ assetId: 'ahead_tree' }]);
  streamer.onChunkLoaded(9, 'M02_C01', [{ assetId: 'behind_tree' }]);

  // Frame 1 processes at most maxOpsPerFrame=2 highest-priority chunks (10 critical, 11 high)
  const opsFrame1 = streamer.processFrameBudget();
  assert.equal(opsFrame1, 2);
  assert.deepEqual(loadedOrder, [10, 11]);

  // Wait for chunks 10 & 11 to settle
  await new Promise((r) => setTimeout(r, 25));
  assert.equal(streamer.getChunkState(10)?.status, 'ready');

  // Unload chunk 10 (already ready -> must release resource) & chunk 13 (still queued -> must cancel)
  const u10 = streamer.onChunkUnloaded(10);
  assert.equal(u10.releasedResources, 1);
  assert.ok(releasedKeys.includes('chunk_10_curr_tree'));

  const u13 = streamer.onChunkUnloaded(13);
  assert.equal(u13.cancelledRequests, 1);

  // Verify live integration with Phase 04 WorldChunkStreamer + AssetManager
  const route = new ProceduralWorldRoute('P10-STREAM-TEST');
  const library = new WorldAssetLibrary();
  const assetManager = new AssetManager(undefined, { graphicsPreset: 'low' });
  const chunkStreamer = new WorldChunkStreamer(route, library, new Map(), 'low', assetManager);

  chunkStreamer.updateStreaming(0, true);
  const diagStart = chunkStreamer.getDiagnostics();
  assert.ok(diagStart.assetStreaming, 'StreamingDiagnostics must expose assetStreaming stats');
  assert.ok(diagStart.assetStreaming.trackedChunkCount > 0);
  assert.ok(diagStart.assetStreaming.instancedBatchCount > 0);
  assert.ok(diagStart.assetStreaming.totalInstancedObjects > 0);

  // Move far ahead so early chunks unload and verify unloadedChunkCount increments cleanly
  chunkStreamer.updateStreaming(4000, true);
  const diagMoved = chunkStreamer.getDiagnostics();
  assert.ok((diagMoved.assetStreaming?.unloadedChunkCount ?? 0) > 0);

  chunkStreamer.dispose();
  library.dispose();
  assetManager.dispose();
  streamer.clearAll();
});

// ---------------------------------------------------------------------------
// 9. Missing Asset Fallback
// ---------------------------------------------------------------------------
test('P10.2.2A-09: Missing, unregistered, or failed external assets fall back cleanly to procedural geometry', async () => {
  const manager = new AssetManager();

  // 1. Unregistered asset ID -> clean fallback without throwing
  const missingRes = await manager.loadAssetModel('nonexistent_roadside_cabin', () =>
    makeTestMesh('procedural_cabin_fallback'),
  );
  assert.equal(missingRes.usedFallback, true);
  assert.equal(missingRes.asset.name, 'procedural_cabin_fallback');
  assert.ok(missingRes.rejectionReason?.includes('not registered'));

  // 2. Approved external asset whose underlying fetch fails -> graceful recovery to procedural fallback
  manager.registry.register({
    id: 'approved_missing_file_prop',
    category: 'prop',
    kind: 'gltf',
    format: 'glb',
    path: '/assets/props/not_yet_deployed.glb',
    approvalState: 'approved',
    available: true,
    dependencies: [],
    fallbackStrategy: 'procedural_signpost',
    estimatedCpuBytes: 64 * 1024,
    estimatedGpuBytes: 128 * 1024,
    notes: 'Simulates transient network/404 failure',
  });

  const recovered = await manager.loadAssetModel(
    'approved_missing_file_prop',
    () => makeTestMesh('procedural_signpost_fallback'),
    {
      customModelLoader: async () => {
        throw new Error('HTTP 404 Not Found');
      },
    },
  );
  assert.equal(recovered.usedFallback, true);
  assert.equal(recovered.asset.name, 'procedural_signpost_fallback');
  assert.equal(manager.registry.getLifecycleState('approved_missing_file_prop'), 'fallback');

  manager.dispose();
});

// ---------------------------------------------------------------------------
// 10. Invalid / Unapproved Asset Rejection & High-Poly Master Vegetation Block
// ---------------------------------------------------------------------------
test('P10.2.2A-10: Unapproved external assets and high-poly master vegetation are strictly rejected from runtime loading', async () => {
  const manager = new AssetManager();
  let loaderWasCalled = false;
  const spyLoader = async () => {
    loaderWasCalled = true;
    return makeTestMesh('should_never_load');
  };

  // A. Review-required external asset (e.g., birch pack awaiting owner approval)
  manager.registry.register({
    id: 'ext_five_birch_trees_pack',
    category: 'vegetation',
    kind: 'gltf',
    format: 'glb',
    path: '/assets/external/five_birch_trees_pack_lowpoly_lods.glb',
    approvalState: 'review_required',
    available: true,
    dependencies: [],
    fallbackStrategy: 'WorldAssetLibrary birch composite mesh',
    estimatedTriangles: 20_555,
    estimatedCpuBytes: 23_756_664,
    estimatedGpuBytes: 32 * 1024 * 1024,
    notes: 'External asset still REVIEW_REQUIRED; must not load into runtime',
  });

  const eligBirch = manager.registry.evaluateLoadEligibility('ext_five_birch_trees_pack');
  assert.equal(eligBirch.allowed, false);
  assert.equal(eligBirch.reason, 'approval_required');

  const birchRes = await manager.loadAssetModel(
    'ext_five_birch_trees_pack',
    () => makeTestMesh('procedural_birch_fallback'),
    { customModelLoader: spyLoader },
  );
  assert.equal(loaderWasCalled, false, 'Loader MUST NOT be invoked for review_required asset');
  assert.equal(birchRes.usedFallback, true);

  // B. High-poly master vegetation (e.g. pine_tree_01_4k at 6,951,524 tris!) — BLOCKED even if mistakenly marked approved!
  const pineIssues = manager.registry.register({
    id: 'ext_pine_tree_01_4k_master',
    category: 'vegetation',
    kind: 'gltf',
    format: 'gltf',
    path: '/assets/external/pine_tree_01_4k.gltf',
    approvalState: 'approved', // Even if someone mistakenly approves it, hard ceiling blocks it!
    available: true,
    dependencies: [],
    fallbackStrategy: 'WorldAssetLibrary tall pine composite mesh',
    estimatedCpuBytes: 180 * 1024 * 1024,
    estimatedGpuBytes: 320 * 1024 * 1024,
    variants: [
      {
        variantId: 'pine_a',
        weight: 1,
        instancingCompatible: true,
        pivot: 'bottom_center',
        lods: {
          LOD0: {
            level: 'LOD0',
            path: '/assets/external/pine_tree_01_4k.gltf',
            format: 'gltf',
            estimatedTriangles: 6_951_524,
            estimatedCpuBytes: 180 * 1024 * 1024,
            estimatedGpuBytes: 320 * 1024 * 1024,
          },
        },
      },
    ],
    notes: 'Raw 6.95M-triangle master vegetation; MUST NEVER load directly into runtime',
  });

  assert.ok(
    pineIssues.some((i) => i.code === 'VEGETATION_POLY_BUDGET_EXCEEDED'),
    'Registry validation must flag vegetation exceeding MAX_RUNTIME_VEGETATION_LOD0_TRIANGLES',
  );
  assert.ok(6_951_524 > MAX_RUNTIME_VEGETATION_LOD0_TRIANGLES);

  const eligPine = manager.registry.evaluateLoadEligibility('ext_pine_tree_01_4k_master', {
    variantId: 'pine_a',
    lodLevel: 'LOD0',
  });
  assert.equal(eligPine.allowed, false);
  assert.equal(eligPine.reason, 'vegetation_poly_budget_exceeded');

  const pineRes = await manager.loadAssetModel(
    'ext_pine_tree_01_4k_master',
    () => makeTestMesh('procedural_pine_fallback'),
    { variantId: 'pine_a', lodLevel: 'LOD0', customModelLoader: spyLoader },
  );
  assert.equal(loaderWasCalled, false, 'Loader MUST NOT be invoked for high-poly master vegetation');
  assert.equal(pineRes.usedFallback, true);
  assert.equal(manager.registry.getLifecycleState('ext_pine_tree_01_4k_master'), 'rejected');

  manager.dispose();
});

// ---------------------------------------------------------------------------
// 11. Protected Asset Byte & SHA-256 Integrity Confirmation
// ---------------------------------------------------------------------------
test('P10.2.2A-11: Protected Volvo240.glb and flux-intro.mp4 remain untouched and byte-identical', () => {
  const volvoPath = path.resolve(process.cwd(), 'public/assets/model/Volvo240.glb');
  const introPath = path.resolve(process.cwd(), 'public/assets/flux-intro.mp4');

  const volvoBuf = fs.readFileSync(volvoPath);
  const introBuf = fs.readFileSync(introPath);

  assert.equal(volvoBuf.byteLength, 21_130_228);
  assert.equal(
    crypto.createHash('sha256').update(volvoBuf).digest('hex'),
    '20fbd9fd11260a981c26b6dd409dcf407e88a630e31a55b22948debaa60caa22',
  );

  assert.equal(introBuf.byteLength, 445_202);
  assert.equal(
    crypto.createHash('sha256').update(introBuf).digest('hex'),
    'fde5b8bca622377ab2f57be6bd8e01955a6e0b83cec776c7c3e3c84fe636867b',
  );
});
