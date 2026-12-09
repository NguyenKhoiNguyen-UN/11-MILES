import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';

import {
  ALL_GRAPHICS_PRESETS,
  DEFAULT_BOOT_QUALITY_PRESET,
  GRAPHICS_PRESET_SPECS,
  getGraphicsPresetSpec,
  normalizeGraphicsQuality,
  resolveExplicitShadowMapSize,
} from '../rendering/graphicsPresets';
import {
  QualityPolicyController,
  classifyHardwareCapabilities,
  evaluateHardwareWarning,
  type HardwareCapabilityProbe,
} from '../runtime/qualityPolicy';
import {
  DEFAULT_ACCESSIBILITY_SETTINGS,
  loadUserPrefs,
  saveUserPrefs,
} from '../core/storage';
import { SAVE_SCHEMA_VERSION, SETTINGS_STORAGE_KEY } from '../core/constants';
import {
  AssetRegistry,
  MAX_RUNTIME_VEGETATION_LOD0_TRIANGLES,
  isSafeStaticAssetPath,
  type RuntimeAssetDescriptor,
} from '../assets/assetRegistry';
import { ResourceLifecycleManager } from '../assets/resourceLifecycle';
import {
  AssetMemoryBudgetManager,
  HARDWARE_RESOURCE_BUDGETS,
  MemoryReservationLedger,
  estimateStagePeakBytes,
} from '../assets/memoryBudget';
import {
  LodManager,
  ManagedLodInstance,
  getLodThresholdsForPreset,
  selectLodLevel,
} from '../assets/lodManager';
import {
  AsyncAssetLoadingQueue,
  AssetLoadError,
} from '../assets/loadingQueue';
import {
  AimdFlowController,
  FamfGovernor,
  LaneTokenBucket,
  PRESSURE_CONCURRENCY_CAP,
  PressureHysteresisController,
} from '../runtime/famfController';
import {
  BoundedWorkerPool,
  validateWorkerResponseEnvelope,
  type WorkerAdapter,
  type WorkerRequestEnvelope,
  type WorkerResponseEnvelope,
} from '../runtime/workerPool';
import {
  BackpressureChannel,
  BackpressurePipeline,
  consumeBoundedStream,
} from '../runtime/backpressure';
import { CooperativeMainThreadScheduler } from '../runtime/cooperativeScheduler';
import {
  DeadlockDetector,
  JobWatchdog,
  evaluateRetryPolicy,
} from '../runtime/watchdogAndDeadlock';
import { AssetManager } from '../assets/assetManager';

function makeMeshWithTriangles(name: string, quadSubdivisions = 1): THREE.Group {
  const g = new THREE.Group();
  g.name = name;
  const geo = new THREE.PlaneGeometry(1, 1, quadSubdivisions, quadSubdivisions);
  const mat = new THREE.MeshStandardMaterial({ color: 0x334433 });
  g.add(new THREE.Mesh(geo, mat));
  return g;
}

const BASELINE_I3_CAPS: HardwareCapabilityProbe = {
  isWebGL2: true,
  maxTextureSize: 4096,
  rendererString: 'ANGLE (Intel, Intel(R) HD Graphics 620 Direct3D11)',
  isSoftwareGl: false,
  hardwareConcurrency: 4,
  deviceMemoryGb: 8,
};

const HIGH_END_GPU_CAPS: HardwareCapabilityProbe = {
  isWebGL2: true,
  maxTextureSize: 16384,
  rendererString: 'NVIDIA GeForce RTX 4070',
  isSoftwareGl: false,
  hardwareConcurrency: 16,
  deviceMemoryGb: 16,
};

// ---------------------------------------------------------------------------
// 1. Six Fixed Presets, Medium Boot Invariant, Zero Auto-Downgrade & Advisory Warnings
// ---------------------------------------------------------------------------
test('A2-PQS-01: Six fixed presets, Medium boot invariant, localStorage boot reset & zero auto-downgrade at 5 FPS', async () => {
  assert.deepEqual(ALL_GRAPHICS_PRESETS, [
    'very_low',
    'low',
    'medium',
    'high',
    'ultra',
    'ultimate',
  ]);
  assert.equal(DEFAULT_BOOT_QUALITY_PRESET, 'medium');
  assert.equal(DEFAULT_ACCESSIBILITY_SETTINGS.graphicsQuality, 'medium');
  assert.equal(DEFAULT_ACCESSIBILITY_SETTINGS.adaptiveResolution, false);

  for (const preset of ALL_GRAPHICS_PRESETS) {
    const spec = getGraphicsPresetSpec(preset);
    assert.equal(spec.dynamicRenderResolution, false, `Dynamic resolution must be OFF on ${preset}`);
    assert.equal(
      spec.renderScaleMin,
      spec.renderScaleMax,
      `Render scale must be fixed (non-adaptive) on ${preset}`,
    );
    assert.equal(spec.defaultRenderScale, spec.renderScaleMin);
  }

  const ultimateSpec = getGraphicsPresetSpec('ultimate');
  assert.equal(ultimateSpec.maxTextureDimension, null);
  assert.equal(ultimateSpec.vegetationLod0TargetTriangles, null);
  assert.equal(ultimateSpec.geometryDistanceLodEnabled, false);
  assert.equal(ultimateSpec.hlodImpostorPolicy, 'off');
  assert.equal(resolveExplicitShadowMapSize('ultimate', 8192), 4096);
  assert.equal(resolveExplicitShadowMapSize('ultimate', 2048), 2048);
  assert.equal(resolveExplicitShadowMapSize('very_low', 8192), 0);

  // Verify localStorage boot invariant: even if prior session saved 'ultimate', new boot MUST start at 'medium'
  const store = new Map<string, string>();
  const prevWindow = (globalThis as Record<string, unknown>).window;
  (globalThis as Record<string, unknown>).window = {
    localStorage: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => store.set(k, v),
    },
  };
  try {
    saveUserPrefs({
      schemaVersion: SAVE_SCHEMA_VERSION,
      seenIntro: true,
      settings: {
        ...DEFAULT_ACCESSIBILITY_SETTINGS,
        graphicsQuality: 'ultimate',
        adaptiveResolution: true,
        masterVolume: 0.65,
      },
    });
    assert.ok(store.has(SETTINGS_STORAGE_KEY));
    const booted = loadUserPrefs();
    assert.equal(booted.settings.graphicsQuality, 'medium', 'Every new boot must start at Medium');
    assert.equal(booted.settings.adaptiveResolution, false, 'Dynamic render resolution must boot OFF');
    assert.equal(booted.settings.masterVolume, 0.65, 'Other user settings must still persist');
  } finally {
    if (prevWindow === undefined) {
      delete (globalThis as Record<string, unknown>).window;
    } else {
      (globalThis as Record<string, unknown>).window = prevWindow;
    }
  }

  // QualityPolicyController: advisory warnings, Continue/Cancel, 5 FPS zero auto-downgrade
  const qp = new QualityPolicyController(BASELINE_I3_CAPS);
  assert.equal(qp.getCommittedPreset(), 'medium');
  const i3Class = classifyHardwareCapabilities(BASELINE_I3_CAPS);
  const hiClass = classifyHardwareCapabilities(HIGH_END_GPU_CAPS);
  assert.equal(i3Class.profileId, 'baseline_low');
  assert.equal(hiClass.profileId, 'high_tier');

  const warn = evaluateHardwareWarning('ultimate', i3Class);
  assert.equal(warn.shouldWarn, true);
  assert.equal(warn.requestedPreset, 'ultimate');
  assert.ok(warn.knownCapabilityLimits.length > 0);
  assert.ok(warn.unknownMeasurements.some((u) => u.toLowerCase().includes('vram')));

  // Requesting Ultimate without confirmation returns warning_required, never blocks
  const pending = await qp.selectPreset('ultimate');
  assert.equal(pending.status, 'warning_required');
  assert.equal(qp.getCommittedPreset(), 'medium');

  // Cancel keeps Medium
  qp.cancelPendingRequest();
  assert.equal(qp.getCommittedPreset(), 'medium');

  // Confirming warning commits Ultimate
  const confirmed = await qp.selectPreset('ultimate', { acknowledgeWarning: true });
  assert.equal(confirmed.status, 'committed');
  assert.equal(qp.getCommittedPreset(), 'ultimate');

  // Same-preset reselect works cleanly
  const same = await qp.selectPreset('ultimate');
  assert.equal(same.status, 'committed');
  assert.equal(qp.getCommittedPreset(), 'ultimate');

  // Feed 120 frames of 5 FPS synthetic telemetry: ZERO automatic downgrade!
  for (let i = 0; i < 120; i++) {
    qp.recordFrameTelemetry(5);
  }
  assert.equal(qp.getCommittedPreset(), 'ultimate');
  assert.equal(qp.getSnapshot().forcedDowngradeCount, 0);
  assert.equal(qp.getSnapshot().lastObservedFps, 5);

  // Failed transaction rollback preserves committed preset & keeps requestedPreset for retry
  const failed = await qp.selectPreset('ultra', {
    acknowledgeWarning: true,
    applySwitch: () => {
      throw new Error('Synthetic switch failure');
    },
  });
  assert.equal(failed.status, 'rolled_back');
  assert.equal(qp.getCommittedPreset(), 'ultimate');
  assert.equal(qp.getRequestedPreset(), 'ultra');

  // Ultimate LOD bypass preserves geometry fidelity at all distances
  const ultThresholds = getLodThresholdsForPreset('ultimate', 'vegetation');
  assert.equal(
    selectLodLevel({
      distanceM: 500,
      availableLevels: ['LOD0', 'LOD1', 'LOD2'],
      currentState: 'LOD0',
      thresholds: ultThresholds,
      allowCull: false,
    }),
    'LOD0',
  );
  const lodMgr = new LodManager('ultimate');
  const inst = new ManagedLodInstance({
    id: 'pine_ult',
    assetId: 'pine_ult',
    category: 'vegetation',
    pivot: 'bottom_center',
    allowCull: false,
  });
  inst.attachLodObject('LOD0', makeMeshWithTriangles('pine_lod0', 4));
  inst.attachLodObject('LOD1', makeMeshWithTriangles('pine_lod1', 2));
  inst.attachLodObject('LOD2', makeMeshWithTriangles('pine_lod2', 1));
  lodMgr.registerInstance(inst);
  lodMgr.update(new THREE.Vector3(0, 0, 260));
  assert.equal(inst.getActiveState(), 'LOD0', 'Ultimate must not downgrade geometry LOD by distance');
});

// ---------------------------------------------------------------------------
// 2. FRE-04: AssetRegistry, Dependency Graph, Atomic Revision Swap & Tamper Quarantine
// ---------------------------------------------------------------------------
test('A2-FRE-04: Dependency closure, encoded traversal blocking, atomic revisions, Ultimate fidelity & tamper quarantine', () => {
  // Encoded traversal & protocol blocking
  assert.equal(isSafeStaticAssetPath('/assets/models/tree.glb'), true);
  assert.equal(isSafeStaticAssetPath('/assets/%2e%2e/secret.glb'), false);
  assert.equal(isSafeStaticAssetPath('/assets/%252e%252e/secret.glb'), false);
  assert.equal(isSafeStaticAssetPath('/assets/a%5cb.glb'), false);
  assert.equal(isSafeStaticAssetPath('/assets/a%00.glb'), false);
  assert.equal(isSafeStaticAssetPath('//evil.com/a.glb'), false);
  assert.equal(isSafeStaticAssetPath('C:\\assets\\a.glb'), false);

  const registry = new AssetRegistry();

  // Register texture dependency + approved Ultimate original-fidelity asset (>25K tris) + raw sourceMaster
  const sharedTex: RuntimeAssetDescriptor = {
    id: 'bark_tex_shared',
    category: 'texture',
    kind: 'texture',
    format: 'webp',
    path: '/assets/textures/bark.webp',
    approvalState: 'approved',
    available: true,
    representationClass: 'runtimeDerivative',
    dependencies: [],
    fallbackStrategy: 'procedural',
    estimatedCpuBytes: 512 * 1024,
    estimatedGpuBytes: 2 * 1024 * 1024,
    notes: 'Shared bark texture',
  };

  const ultimateHeroTree: RuntimeAssetDescriptor = {
    id: 'pine_ultimate_approved',
    category: 'vegetation',
    kind: 'gltf',
    format: 'glb',
    path: '/assets/runtime/ultimate/pine_orig.glb',
    approvalState: 'approved',
    available: true,
    representationClass: 'runtimeOriginalFidelity',
    dependencies: ['bark_tex_shared'],
    fallbackStrategy: 'procedural',
    estimatedTriangles: 145_000, // Explicitly > 25K, allowed on Ultimate!
    estimatedCpuBytes: 8 * 1024 * 1024,
    estimatedGpuBytes: 18 * 1024 * 1024,
    presetRepresentations: {
      medium: {
        preset: 'medium',
        representationClass: 'runtimeDerivative',
        path: '/assets/runtime/medium/pine_med.glb',
        format: 'glb',
        estimatedTriangles: 14_000,
        estimatedCpuBytes: 1024 * 1024,
        estimatedGpuBytes: 2 * 1024 * 1024,
      },
      ultimate: {
        preset: 'ultimate',
        representationClass: 'runtimeOriginalFidelity',
        path: '/assets/runtime/ultimate/pine_orig.glb',
        format: 'glb',
        estimatedTriangles: 145_000,
        estimatedCpuBytes: 8 * 1024 * 1024,
        estimatedGpuBytes: 18 * 1024 * 1024,
      },
    },
    notes: 'Approved multi-preset tree including Ultimate original fidelity',
  };

  const rawSourceMaster: RuntimeAssetDescriptor = {
    id: 'pine_raw_source_master',
    category: 'vegetation',
    kind: 'gltf',
    format: 'gltf',
    path: '/source_masters/pine_tree_01_4k.gltf',
    approvalState: 'approved', // Even if mislabeled approved, sourceMaster MUST be blocked!
    available: true,
    representationClass: 'sourceMaster',
    dependencies: [],
    fallbackStrategy: 'procedural',
    estimatedTriangles: 6_951_524,
    estimatedCpuBytes: 90 * 1024 * 1024,
    estimatedGpuBytes: 420 * 1024 * 1024,
    notes: 'Raw master must never load even on Ultimate',
  };

  assert.equal(registry.register(sharedTex).length, 0);
  assert.equal(registry.register(ultimateHeroTree).length, 0);
  registry.register(rawSourceMaster);

  // Approved Ultimate >25K is allowed on Ultimate
  const ultElig = registry.evaluateLoadEligibility('pine_ultimate_approved', { preset: 'ultimate' });
  assert.equal(ultElig.allowed, true);

  // Missing preset representation (e.g., 'high' not defined on presetRepresentations) returns explicit error
  const missingPreset = registry.evaluateLoadEligibility('pine_ultimate_approved', { preset: 'high' });
  assert.equal(missingPreset.allowed, false);
  assert.equal(missingPreset.reason, 'missing_preset_representation');

  // Raw sourceMaster is unconditionally blocked even on Ultimate
  const masterElig = registry.evaluateLoadEligibility('pine_raw_source_master', { preset: 'ultimate' });
  assert.equal(masterElig.allowed, false);
  assert.equal(masterElig.reason, 'source_master_blocked');
  assert.ok(registry.getDiagnostics().blockedMasterLoadCount >= 1);

  // Deterministic topological closure: dependency comes BEFORE dependent
  const closure = registry.resolveDependencyClosure('pine_ultimate_approved', { preset: 'ultimate' });
  assert.equal(closure.ok, true);
  assert.deepEqual(closure.orderedIds, ['bark_tex_shared', 'pine_ultimate_approved']);

  // Atomic manifest revision swap: invalid revision preserves previous committed state untouched
  const revBefore = registry.getManifestRevision();
  const lease = registry.acquireRevisionLease('test_loader');
  assert.equal(registry.getDiagnostics().activeRevisionLeases, 1);

  const badSwap = registry.applyManifestRevision([
    ...registry.listAll().filter((d) => d.id !== 'pine_raw_source_master'),
    {
      id: 'bad_cycle_1',
      category: 'prop',
      kind: 'gltf',
      format: 'glb',
      path: '/assets/c1.glb',
      approvalState: 'approved',
      available: true,
      dependencies: ['bad_cycle_2'],
      fallbackStrategy: 'procedural',
      estimatedCpuBytes: 100,
      estimatedGpuBytes: 100,
      notes: 'cycle 1',
    },
    {
      id: 'bad_cycle_2',
      category: 'prop',
      kind: 'gltf',
      format: 'glb',
      path: '/assets/c2.glb',
      approvalState: 'approved',
      available: true,
      dependencies: ['bad_cycle_1'],
      fallbackStrategy: 'procedural',
      estimatedCpuBytes: 100,
      estimatedGpuBytes: 100,
      notes: 'cycle 2',
    },
  ]);
  assert.equal(badSwap.applied, false);
  assert.equal(registry.getManifestRevision(), revBefore);
  assert.equal(registry.get('bad_cycle_1'), undefined, 'Failed revision swap must not mutate registry');

  // Valid swap increments revision atomically
  const cleanSet = registry.listAll().filter((d) => d.id !== 'pine_raw_source_master');
  const goodSwap = registry.applyManifestRevision(cleanSet, { expectedRevision: revBefore });
  assert.equal(goodSwap.applied, true);
  assert.equal(registry.getManifestRevision(), revBefore + 1);
  lease.release();
  assert.equal(registry.getDiagnostics().activeRevisionLeases, 0);

  // Post-decode metadata tamper quarantine
  const tamperCheck = registry.verifyDecodedGeometryMetadata(
    'pine_ultimate_approved',
    { triangles: 450_000, gpuBytes: 20 * 1024 * 1024 },
    { preset: 'medium' }, // declared 14,000 tris on medium -> huge mismatch!
  );
  assert.equal(tamperCheck.valid, false);
  assert.equal(tamperCheck.quarantined, true);
  assert.equal(registry.isQuarantined('pine_ultimate_approved'), true);
  const blockedAfterQuarantine = registry.evaluateLoadEligibility('pine_ultimate_approved', {
    preset: 'medium',
  });
  assert.equal(blockedAfterQuarantine.allowed, false);
  assert.equal(blockedAfterQuarantine.reason, 'quarantined_metadata_mismatch');
});

// ---------------------------------------------------------------------------
// 3. FRE-05 Reference Counting & FRE-08 Deterministic LRU Eviction
// ---------------------------------------------------------------------------
test('A2-FRE-05/08: Idempotent leases, dependency rollback, backing alias, 100 cycles & deterministic domain LRU', () => {
  let fakeNow = 100;
  const disposedKeys: string[] = [];
  const lifecycle = new ResourceLifecycleManager({
    nowMs: () => fakeNow,
    onDisposed: (rec) => disposedKeys.push(rec.key),
  });

  // Register child + parent + backing-aliased sibling + throwing disposer
  lifecycle.register({
    key: 'tex:child',
    assetId: 'child',
    kind: 'texture',
    resource: { id: 'child' },
    estimatedCpuBytes: 1000,
    estimatedGpuBytes: 4000,
    disposeFn: () => {},
  });
  lifecycle.register({
    key: 'mat:parent',
    assetId: 'parent',
    kind: 'material',
    resource: { id: 'parent' },
    dependencyKeys: ['tex:child'],
    estimatedCpuBytes: 500,
    estimatedGpuBytes: 1000,
    disposeFn: () => {},
  });
  lifecycle.register({
    key: 'mat:broken_parent',
    assetId: 'broken_parent',
    kind: 'material',
    resource: { id: 'broken' },
    dependencyKeys: ['tex:child', 'tex:missing_dep'],
    estimatedCpuBytes: 500,
    estimatedGpuBytes: 1000,
    disposeFn: () => {},
  });

  // Dependency rollback on missing child: child refCount must return to 0!
  const failedBundle = lifecycle.acquireLeaseWithDependencies('mat:broken_parent', 'owner_fail');
  assert.equal(failedBundle.ok, false);
  assert.equal(failedBundle.failedDependencyKey, 'tex:missing_dep');
  assert.equal(lifecycle.getRefCount('tex:child'), 0);

  // Successful dependency bundle + idempotent double-release
  const okBundle = lifecycle.acquireLeaseWithDependencies('mat:parent', 'owner_a');
  assert.equal(okBundle.ok, true);
  assert.equal(lifecycle.getRefCount('mat:parent'), 1);
  assert.equal(lifecycle.getRefCount('tex:child'), 1);
  const siblingLease = lifecycle.acquireLease('tex:child', 'owner_b');
  assert.ok(siblingLease);
  assert.equal(lifecycle.getRefCount('tex:child'), 2);

  okBundle.releaseAll();
  okBundle.releaseAll(); // Idempotent no-op!
  assert.equal(lifecycle.getRefCount('mat:parent'), 0);
  assert.equal(lifecycle.getRefCount('tex:child'), 1, 'Double-release must not decrement sibling lease');
  siblingLease!.release();
  assert.equal(lifecycle.getRefCount('tex:child'), 0);

  // Backing allocation alias protection
  lifecycle.register({
    key: 'alias:a',
    assetId: 'alias',
    kind: 'geometry',
    resource: { buf: 1 },
    backingAllocationId: 'shared_vbo_1',
    estimatedCpuBytes: 1024,
    estimatedGpuBytes: 8192,
    disposeFn: () => {},
  });
  lifecycle.register({
    key: 'alias:b',
    assetId: 'alias',
    kind: 'geometry',
    resource: { buf: 1 },
    backingAllocationId: 'shared_vbo_1',
    estimatedCpuBytes: 1024,
    estimatedGpuBytes: 8192,
    disposeFn: () => {},
  });
  const aliasLease = lifecycle.acquireLease('alias:a', 'mesh_a');
  const aliasDisposeBlocked = lifecycle.tryDispose('alias:b');
  assert.equal(aliasDisposeBlocked.disposed, false);
  assert.equal(aliasDisposeBlocked.reason, 'backing_aliased');
  aliasLease!.release();
  assert.equal(lifecycle.tryDispose('alias:b').disposed, true);

  // In-flight & pinned protection + throwing disposer resilience + WebGL context generation
  lifecycle.register({
    key: 'geo:inflight',
    assetId: 'inflight',
    kind: 'geometry',
    resource: { id: 'if' },
    estimatedCpuBytes: 500,
    estimatedGpuBytes: 5000,
    disposeFn: () => {},
  });
  lifecycle.beginInFlight('geo:inflight');
  assert.equal(lifecycle.tryDispose('geo:inflight').reason, 'in_flight');
  lifecycle.endInFlight('geo:inflight');

  lifecycle.register({
    key: 'geo:throws',
    assetId: 'throws',
    kind: 'geometry',
    resource: { id: 'bad' },
    estimatedCpuBytes: 500,
    estimatedGpuBytes: 5000,
    disposeFn: () => {
      throw new Error('Synthetic dispose failure');
    },
  });
  const threwRes = lifecycle.tryDispose('geo:throws');
  assert.equal(threwRes.disposed, true);
  assert.ok(threwRes.disposeError);
  assert.equal(lifecycle.has('geo:throws'), false);
  assert.equal(lifecycle.getStats().disposeErrorCount, 1);

  const nextGen = lifecycle.invalidateContextGeneration();
  assert.equal(nextGen, 2);
  assert.equal(lifecycle.get('geo:inflight')?.contextInvalidated, true);

  // 100 enter/exit scene lifecycle cycles with zero leaks
  for (let cycle = 0; cycle < 100; cycle++) {
    const tag = `scene_${cycle}`;
    const k = `cycle:res_${cycle}`;
    lifecycle.register({
      key: k,
      assetId: `asset_${cycle}`,
      kind: 'geometry',
      resource: { cycle },
      sceneTag: tag,
      estimatedCpuBytes: 256,
      estimatedGpuBytes: 2048,
      disposeFn: () => {},
    });
    const l = lifecycle.acquireLease(k, `scene_owner_${cycle}`, 'scene');
    assert.ok(l);
    l!.release();
    const clean = lifecycle.onSceneTransition(tag);
    assert.equal(clean.retainedInUseKeys.length, 0);
    assert.deepEqual(clean.evictedKeys, [k]);
  }
  assert.equal(lifecycle.verifyRefCountIntegrity().valid, true);

  // FRE-08: Deterministic domain-aware LRU eviction with bounded scan
  const lru = new ResourceLifecycleManager({ nowMs: () => fakeNow });
  lru.register({ key: 'cpu_only', assetId: 'a', kind: 'audio_buffer', resource: {}, estimatedCpuBytes: 5000, estimatedGpuBytes: 0, disposeFn: () => {} });
  lru.register({ key: 'gpu_old', assetId: 'b', kind: 'texture', resource: {}, estimatedCpuBytes: 100, estimatedGpuBytes: 5000, disposeFn: () => {} });
  lru.register({ key: 'gpu_new', assetId: 'c', kind: 'texture', resource: {}, estimatedCpuBytes: 100, estimatedGpuBytes: 5000, disposeFn: () => {} });
  lru.register({ key: 'gpu_pinned', assetId: 'd', kind: 'texture', resource: {}, pinned: true, estimatedCpuBytes: 100, estimatedGpuBytes: 5000, disposeFn: () => {} });

  const gpuEvict = lru.evictUnusedLRU({
    domain: 'gpu',
    targetGpuBytesToFree: 4000,
    maxScanCount: 10,
  });
  assert.deepEqual(gpuEvict.evictedKeys, ['gpu_old']);
  assert.equal(lru.has('cpu_only'), true, 'GPU-domain eviction must not evict CPU-only audio');
  assert.equal(lru.has('gpu_pinned'), true, 'Pinned entry must not be evicted');
  assert.ok(disposedKeys.length > 0);
});

// ---------------------------------------------------------------------------
// 4. FRE-07 Memory Admission Control & FRE-31 Memory Reservation Ledger (1000-op conservation)
// ---------------------------------------------------------------------------
test('A2-FRE-07/31: Admission outcomes, 97% fitting job, 100% reserved commit, hardware decoupling & 1000-op conservation', () => {
  const peakEst = estimateStagePeakBytes({
    compressedFetchBytes: 2_000_000,
    decodedCpuBytes: 6_000_000,
    residentGpuBytes: 10_000_000,
    unifiedMemoryArchitecture: true,
  });
  assert.ok(peakEst && peakEst.unified === peakEst.cpu + peakEst.gpu);

  // Hardware budget decoupling: switching visual preset to 'ultimate' on baseline_low NEVER inflates RAM limits
  const budgetMgr = new AssetMemoryBudgetManager('medium', undefined, {
    hardwareProfile: 'baseline_low',
    decoupleFromVisualPreset: true,
    gpuCapabilities: BASELINE_I3_CAPS,
  });
  const baseLimit = budgetMgr.ledger.getLimits();
  assert.equal(baseLimit.gpu, HARDWARE_RESOURCE_BUDGETS.baseline_low.limits.gpu);
  budgetMgr.setPreset('ultimate');
  assert.deepEqual(
    budgetMgr.ledger.getLimits(),
    baseLimit,
    'Selecting Ultimate must NOT inflate physical hardware RAM/VRAM caps',
  );

  const ledger = new MemoryReservationLedger({
    limits: { cpu: 100_000, gpu: 100_000, unified: 100_000 },
    gpuCapabilities: BASELINE_I3_CAPS,
  });

  // INVALID_ESTIMATE
  assert.equal(
    ledger.tryReserve({ key: 'bad', bytes: { cpu: Number.NaN, gpu: 100 } }).status,
    'INVALID_ESTIMATE',
  );
  // INCOMPATIBLE_GPU
  assert.equal(
    ledger.tryReserve({
      key: 'tex_16k',
      bytes: { cpu: 1000, gpu: 1000, unified: 1000 },
      requiredMaxTextureSize: 16384,
    }).status,
    'INCOMPATIBLE_GPU',
  );
  // IMPOSSIBLE_SINGLE_ALLOCATION
  assert.equal(
    ledger.tryReserve({ key: 'giant', bytes: { cpu: 120_000, gpu: 0, unified: 120_000 } }).status,
    'IMPOSSIBLE_SINGLE_ALLOCATION',
  );

  // Fill to 97% resident
  assert.equal(ledger.recordResidentEntry('base', { cpu: 97_000, gpu: 97_000, unified: 97_000 }), true);

  // Big job gets WAIT_MEMORY, small 3KB job gets ADMITTED at 97% -> 100%!
  const bigWait = ledger.tryReserve({ key: 'big', bytes: { cpu: 10_000, gpu: 10_000, unified: 10_000 } });
  assert.equal(bigWait.status, 'WAIT_MEMORY');
  assert.equal(bigWait.shortfall.unified, 7_000);

  const smallFit = ledger.tryReserve({ key: 'small_fit', bytes: { cpu: 3_000, gpu: 3_000, unified: 3_000 } });
  assert.equal(smallFit.status, 'ADMITTED');
  assert.equal(ledger.getSnapshot().utilizationRatio, 1);

  // Already-reserved job commits cleanly at 100%!
  const commitRes = ledger.commitReservation(smallFit.reservation!.reservationId, {
    cpu: 3_000,
    gpu: 3_000,
    unified: 3_000,
  });
  assert.equal(commitRes.committed, true);
  assert.equal(commitRes.overrunDetected, false);
  assert.equal(ledger.verifyConservation().valid, true);

  // Overrun quarantine detection
  ledger.releaseResident('base');
  const overRes = ledger.tryReserve({ key: 'liar', bytes: { cpu: 2_000, gpu: 2_000, unified: 2_000 } });
  assert.equal(overRes.admitted, true);
  const overCommit = ledger.commitReservation(
    overRes.reservation!.reservationId,
    { cpu: 20_000, gpu: 20_000, unified: 20_000 },
    { overrunGraceBytes: 1024 },
  );
  assert.equal(overCommit.overrunDetected, true);
  assert.equal(overCommit.quarantinedKey, 'liar');
  assert.equal(
    ledger.tryReserve({ key: 'liar', bytes: { cpu: 100, gpu: 100, unified: 100 } }).status,
    'QUARANTINED_OVERRUN',
  );

  // 1,000-operation randomized reserve / grow / commit / release conservation soak
  const soak = new MemoryReservationLedger({
    limits: { cpu: 500_000, gpu: 500_000, unified: 500_000 },
  });
  const activeResIds: string[] = [];
  const activeKeys: string[] = [];
  let seed = 1337;
  const nextRand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 0xffffffff;
  };

  for (let i = 0; i < 1000; i++) {
    const op = nextRand();
    if (op < 0.45) {
      const sz = Math.floor(nextRand() * 25_000) + 512;
      const r = soak.tryReserve({ key: `k_${i}`, bytes: { cpu: sz, gpu: sz, unified: sz } });
      if (r.admitted && r.reservation) {
        activeResIds.push(r.reservation.reservationId);
      }
    } else if (op < 0.65 && activeResIds.length > 0) {
      const id = activeResIds.shift()!;
      const c = soak.commitReservation(id);
      if (c.committed) {
        activeKeys.push(`committed_${i}`);
      }
    } else if (op < 0.85 && activeResIds.length > 0) {
      const id = activeResIds.pop()!;
      soak.releaseReservation(id);
      soak.releaseReservation(id); // double-release idempotency check
    } else if (activeResIds.length > 0) {
      soak.growReservation(activeResIds[0], { cpu: 1024, gpu: 1024, unified: 1024 });
    }
  }
  assert.equal(soak.verifyConservation().valid, true, '1000-op ledger soak must conserve bytes exactly');
});

// ---------------------------------------------------------------------------
// 5. FRE-29 AIMD, FRE-30 Token Bucket, FRE-33 Hysteresis & FRE-35 Adaptive Concurrency
// ---------------------------------------------------------------------------
test('A2-FRE-29/30/33/35: FAMF Hysteresis, AIMD, TokenBucket & Adaptive Concurrency throttling', () => {
  let now = 0;

  // FRE-33: Hysteresis prevents boundary thrashing around 70%
  const hyst = new PressureHysteresisController({ nowMs: () => now });
  assert.equal(hyst.update(0.71, now), 'CONGESTED');
  const transAfterSpike = hyst.getTransitionCount();
  for (let i = 0; i < 20; i++) {
    now += 100;
    const val = i % 2 === 0 ? 0.69 : 0.71;
    assert.equal(hyst.update(val, now), 'CONGESTED', 'Boundary oscillation must not thrash state');
  }
  assert.equal(hyst.getTransitionCount(), transAfterSpike);
  // NaN ignored safely
  assert.equal(hyst.update(Number.NaN, now), 'CONGESTED');
  // Downward relaxation requires BOTH dwell time and EWMA below exit threshold (0.62)
  for (let i = 0; i < 15; i++) {
    now += 200;
    hyst.update(0.3, now);
  }
  assert.equal(hyst.getState(), 'NORMAL');

  // FRE-29: AIMD additive increase only with progress + multiplicative decrease with cooldown
  now = 10_000;
  const aimd = new AimdFlowController({ nowMs: () => now });
  const r0 = aimd.getRate();
  now += 300;
  aimd.tick({ pressureState: 'NORMAL', madeProgress: false }, now);
  assert.equal(aimd.getRate(), r0, 'No progress must not increase AIMD rate');
  now += 300;
  aimd.tick({ pressureState: 'NORMAL', madeProgress: true }, now);
  assert.ok(aimd.getRate() > r0);

  const beforeDrop = aimd.getRate();
  aimd.onCongestionSignal(now);
  const afterDrop = aimd.getRate();
  assert.ok(afterDrop < beforeDrop);
  // Second signal inside cooldown does not double-halve
  aimd.onCongestionSignal(now + 100);
  assert.equal(aimd.getRate(), afterDrop);
  assert.equal(aimd.getRate('WAIT'), 0);
  assert.ok(aimd.getRate('CRITICAL') > 0, 'CRITICAL keeps low positive rate for fitting small work');

  // FRE-30: TokenBucket backward-clock safe, oversized exclusive, cancel refund, cleanup bypass
  now = 5000;
  const bucket = new LaneTokenBucket({
    lane: 'io',
    capacity: 4,
    refillPerSec: 2,
    initialTokens: 4,
    nowMs: () => now,
  });
  // Oversized single job (> capacity) admitted exclusively when full
  const big = bucket.tryConsume(10, { nowMs: now });
  assert.equal(big.allowed, true);
  assert.equal(big.oversizedExclusive, true);
  // Empty bucket denies normal job, but cleanup bypasses unconditionally
  assert.equal(bucket.tryConsume(1, { nowMs: now }).allowed, false);
  const cleanRes = bucket.tryConsume(999, { isCleanup: true, nowMs: now });
  assert.equal(cleanRes.allowed, true);
  assert.equal(cleanRes.bypassed, true);
  // Backward clock never creates negative/NaN tokens
  bucket.refill(1.0, now - 5000);
  assert.equal(bucket.getSnapshot().tokens, 0);
  // Cancel refund restores bounded tokens
  assert.equal(bucket.refund(2), 2);
  assert.equal(bucket.refund(100), 2); // Capped at capacity 4

  // FRE-35: FAMF Governor concurrency table & hardware decoupling
  now = 0;
  const famf = new FamfGovernor({ hardwareProfile: 'baseline_low', nowMs: () => now });
  assert.equal(famf.getSnapshot().controlsVisualQuality, false);
  assert.equal(PRESSURE_CONCURRENCY_CAP.NORMAL, 4);
  assert.equal(PRESSURE_CONCURRENCY_CAP.WAIT, 0);
  // Baseline i3 decode cap is strictly 1 even at NORMAL
  assert.equal(famf.getEffectiveConcurrencyLimit('decode'), 1);
  assert.equal(famf.getEffectiveConcurrencyLimit('io'), 2);
  // Escalate to WAIT (>= 100%)
  famf.updateFromTelemetry({ memoryUtilizationRatio: 1.0, madeProgress: false }, now);
  assert.equal(famf.getEffectiveConcurrencyLimit('io'), 0);
  const deniedWait = famf.tryAcquireLaneSlot('io');
  assert.equal(deniedWait.allowed, false);
  assert.equal(deniedWait.reason, 'wait_memory_pressure');
  // Cleanup still bypasses in WAIT
  const cleanSlot = famf.tryAcquireLaneSlot('io', { isCleanup: true });
  assert.equal(cleanSlot.allowed, true);
  famf.releaseLaneSlot('io');
});

// ---------------------------------------------------------------------------
// 6. FRE-19 Bounded Worker Pool & FRE-36 Worker Isolation
// ---------------------------------------------------------------------------
test('A2-FRE-19/36: Global cap, envelope validation, crash isolation, post-exit reservation release & poison quarantine', async () => {
  assert.equal(validateWorkerResponseEnvelope(null).valid, false);
  assert.equal(validateWorkerResponseEnvelope({ requestId: 'a', workerGeneration: 0, ok: true }).valid, false);
  assert.equal(
    validateWorkerResponseEnvelope({ requestId: 'a', workerGeneration: 1, ok: true, result: 42 }).valid,
    true,
  );

  let spawnedWorkers = 0;
  let activePeak = 0;
  let currentlyRunning = 0;
  const events: string[] = [];

  const pool = new BoundedWorkerPool({
    maxWorkers: 2,
    maxCrashesPerKey: 2,
    maxRestartsPerWindow: 4,
    workerFactory: (workerId, generation): WorkerAdapter => {
      spawnedWorkers += 1;
      let onMsg: ((m: unknown) => void) | null = null;
      let onErr: ((e: Error) => void) | null = null;
      let terminated = false;
      return {
        id: workerId,
        onMessage: (h) => {
          onMsg = h;
        },
        onError: (h) => {
          onErr = h;
        },
        postMessage: (req: WorkerRequestEnvelope) => {
          currentlyRunning += 1;
          activePeak = Math.max(activePeak, currentlyRunning);
          setTimeout(() => {
            currentlyRunning -= 1;
            if (terminated) return;
            if (req.kind === 'crash') {
              onErr?.(new Error('Simulated worker OOM crash'));
              return;
            }
            if (req.kind === 'malformed') {
              onMsg?.({ invalid: true });
              return;
            }
            // Send a stale-generation bogus message first, then valid reply
            onMsg?.({
              requestId: req.requestId,
              workerGeneration: generation + 99,
              ok: true,
              result: 'STALE',
            } satisfies WorkerResponseEnvelope);
            onMsg?.({
              requestId: req.requestId,
              workerGeneration: generation,
              ok: true,
              result: `ok:${req.jobKey}`,
            } satisfies WorkerResponseEnvelope);
          }, 5);
        },
        terminate: () => {
          terminated = true;
          events.push(`terminated:${workerId}:g${generation}`);
        },
      };
    },
  });

  // Crash isolation + post-exit reservation release ordering
  let crashReleaseOrderValid = false;
  const siblingPromise = pool.execute({ jobKey: 'healthy_1', kind: 'ok', payload: 1 });
  const crashPromise = pool.execute({
    jobKey: 'poison_asset',
    kind: 'crash',
    payload: 2,
    onReservationRelease: () => {
      events.push('reservation_released');
      crashReleaseOrderValid = events.some((e) => e.startsWith('terminated:'));
    },
  });

  const siblingResult = await siblingPromise;
  assert.equal(siblingResult, 'ok:healthy_1');
  await assert.rejects(crashPromise, /OOM crash/);
  assert.equal(crashReleaseOrderValid, true, 'Reservation must release ONLY AFTER worker termination');
  assert.ok(activePeak <= 2, 'Global maxWorkers cap must never be exceeded');
  assert.ok(spawnedWorkers <= 3);

  // Second crash on same key quarantines poison_asset
  await assert.rejects(pool.execute({ jobKey: 'poison_asset', kind: 'crash', payload: 3 }));
  assert.equal(pool.isQuarantined('poison_asset'), true);
  await assert.rejects(
    pool.execute({ jobKey: 'poison_asset', kind: 'ok', payload: 4 }),
    /quarantined/i,
  );

  // Malformed response triggers crash containment & counter
  await assert.rejects(pool.execute({ jobKey: 'bad_env', kind: 'malformed', payload: 5 }));
  const diag = pool.getDiagnostics();
  assert.ok(diag.totalMalformedResponses >= 1);
  assert.ok(diag.totalStaleResponsesDropped >= 1);
  pool.dispose();
});

// ---------------------------------------------------------------------------
// 7. FRE-20 Priority Job Scheduling (aging, generation, head-of-line skip, 1000-job bound)
// ---------------------------------------------------------------------------
test('A2-FRE-20: Priority aging, stale generation drop, head-of-line feasible skip, cleanup bypass & 1000-job bound', async () => {
  let fakeNow = 0;
  let maxFittingBytes = 10_000;
  const order: string[] = [];

  const queue = new AsyncAssetLoadingQueue({
    maxConcurrency: 1,
    maxQueueSize: 16,
    agingIntervalMs: 1000,
    nowMs: () => fakeNow,
    canDispatch: (cand) => cand.isCleanup || cand.estimatedBytes <= maxFittingBytes,
  });

  // Occupy single slot so we can test head-of-line feasible skip & aging deterministically
  let releaseBlocker!: () => void;
  const blocker = queue.enqueue(
    'blocker',
    () => new Promise<string>((resolve) => {
      releaseBlocker = () => resolve('done');
    }),
    { priority: 'critical', estimatedBytes: 1000 },
  );

  // Enqueue large high-priority job (does not fit right now) + smaller normal job (fits!)
  const bigHigh = queue.enqueue(
    'big_high',
    async () => {
      order.push('big_high');
      return 'big';
    },
    { priority: 'high', estimatedBytes: 50_000 },
  );
  const smallNormal = queue.enqueue(
    'small_normal',
    async () => {
      order.push('small_normal');
      return 'small';
    },
    { priority: 'normal', estimatedBytes: 2_000 },
  );

  // Cleanup job bypasses busy slot immediately!
  const cleanupHandle = queue.enqueue(
    'cleanup_now',
    async () => {
      order.push('cleanup_now');
      return 'cleaned';
    },
    { isCleanup: true },
  );
  assert.equal(await cleanupHandle.promise, 'cleaned');

  releaseBlocker();
  await blocker.promise;
  assert.equal(await smallNormal.promise, 'small');
  assert.ok(queue.getMetrics().feasibleSkipsCount >= 1, 'Feasible small job must skip blocked head-of-line job');

  // Now free memory so big_high can finish
  maxFittingBytes = 100_000;
  queue.triggerPump();
  assert.equal(await bigHigh.promise, 'big');
  assert.deepEqual(order, ['cleanup_now', 'small_normal', 'big_high']);

  // Stale generation drops queued jobs cleanly
  const gen = queue.getGeneration();
  let releaseSlot2!: () => void;
  const hold = queue.enqueue(
    'hold_2',
    () => new Promise<void>((r) => {
      releaseSlot2 = r;
    }),
    { priority: 'critical' },
  );
  const staleJob = queue.enqueue('stale_job', async () => 'never', { generation: gen });
  queue.advanceGeneration();
  await assert.rejects(staleJob.promise, (err: unknown) => {
    return err instanceof AssetLoadError && err.code === 'STALE_GENERATION';
  });
  releaseSlot2();
  await hold.promise;
  queue.dispose();

  // 1,000 bounded requests soak
  const soakQ = new AsyncAssetLoadingQueue({ maxConcurrency: 4, maxQueueSize: 32 });
  const handles: Promise<unknown>[] = [];
  for (let i = 0; i < 1000; i++) {
    const h = soakQ.enqueue(
      `req_${i}`,
      async () => i,
      { priority: i % 10 === 0 ? 'high' : 'normal' },
    );
    handles.push(h.promise.catch(() => null));
  }
  await Promise.all(handles);
  const m = soakQ.getMetrics();
  assert.ok(m.peakActiveCount <= 4);
  assert.ok(m.peakQueueDepth <= 32);
  soakQ.dispose();
});

// ---------------------------------------------------------------------------
// 8. FRE-21 Backpressure & FRE-24 Cooperative Main-Thread Scheduling
// ---------------------------------------------------------------------------
test('A2-FRE-21/24: Dual-watermark backpressure stream abort & cooperative time-sliced scheduling', async () => {
  const bp = new BackpressurePipeline({
    io_to_decode: { maxItems: 3, lowItems: 1, maxBytes: 10_000, lowBytes: 4_000 },
  });
  const ch = bp.channels.io_to_decode;

  const c1 = ch.tryAcquireCredit(4_000);
  const c2 = ch.tryAcquireCredit(4_000);
  const c3 = ch.tryAcquireCredit(2_000); // Reaches maxBytes (10_000) & maxItems (3) -> paused!
  assert.ok(c1 && c2 && c3);
  assert.equal(ch.isPaused(), true);
  assert.equal(ch.tryAcquireCredit(100), null);

  // Cleanup bypasses paused channel
  const cleanCred = ch.tryAcquireCredit(500, { isCleanup: true });
  assert.ok(cleanCred && cleanCred.bypassed);
  cleanCred!.release();

  // Releasing only 1 credit leaves 2 items & 6000 bytes -> still above low watermark (hysteresis!)
  c1!.release();
  assert.equal(ch.isPaused(), true);
  // Releasing second credit drops to 1 item & 2000 bytes -> resumes!
  c2!.release();
  assert.equal(ch.isPaused(), false);
  c3!.release();

  // Bounded stream consumption + abort cleanup
  const streamCh = new BackpressureChannel({
    id: 'decode_to_upload',
    maxItems: 2,
    lowItems: 0,
    maxBytes: 2048,
    lowBytes: 512,
  });
  const chunks = [new Uint8Array(1024), new Uint8Array(1024), new Uint8Array(1024)];
  const streamRes = await consumeBoundedStream(chunks, streamCh, async () => {});
  assert.equal(streamRes.chunksProcessed, 3);
  assert.equal(streamRes.bytesProcessed, 3072);
  assert.equal(streamCh.getSnapshot().inFlightItems, 0);

  // FRE-24 Cooperative Scheduler: slices within gameplay budget, yields cleanly, stops on generation advance
  let fakeMs = 0;
  let yieldCount = 0;
  const sched = new CooperativeMainThreadScheduler({
    hardwareProfile: 'baseline_low', // 2.5 ms gameplay budget
    mode: 'gameplay',
    nowMs: () => fakeMs,
    yieldFn: async () => {
      yieldCount += 1;
    },
  });
  assert.equal(sched.getActiveSliceBudgetMs(), 2.5);
  sched.setMode('loading');
  assert.equal(sched.getActiveSliceBudgetMs(), 8.0);
  sched.setMode('gameplay');

  let processed = 0;
  const res = await sched.runResumable<number>({ id: 'upload_batch' }, () => {
    fakeMs += 1.5; // 2 items = 3.0 ms >= 2.5 ms -> yields!
    processed += 1;
    return processed >= 6 ? { done: true, value: processed } : { done: false };
  });
  assert.equal(res.completed, true);
  assert.equal(res.value, 6);
  assert.ok(res.yieldCount >= 2 && yieldCount >= 2);

  // Stale generation stops at slice boundary
  const gen = sched.getGeneration();
  const cancelledRes = await sched.runResumable({ id: 'stale_task', generation: gen }, (idx) => {
    fakeMs += 3;
    if (idx === 0) sched.advanceGeneration();
    return { done: false };
  });
  assert.equal(cancelledRes.completed, false);
  assert.equal(cancelledRes.staleGeneration, true);
  sched.dispose();
});

// ---------------------------------------------------------------------------
// 9. FRE-34 Deadlock Detection & FRE-37 Watchdog & Timeout
// ---------------------------------------------------------------------------
test('A2-FRE-34/37: Watchdog pauses during memory wait, retry policy rejects permanent errors & DeadlockDetector plans recovery', () => {
  let now = 0;
  const stalledIds: string[] = [];
  const watchdog = new JobWatchdog({
    timeouts: { ioMs: 5000, decodeMs: 4000, uploadMs: 3000, commitMs: 2000, heartbeatTimeoutMs: 2000 },
    nowMs: () => now,
  });

  watchdog.registerJob('j_memwait', 'big_tex', 'wait_memory', (id) => stalledIds.push(id));
  watchdog.registerJob('j_stuck', 'stuck_glb', 'io', (id) => stalledIds.push(id));

  // Advance 3000 ms -> j_memwait is intentionally waiting on memory so MUST NOT stall;
  // j_stuck exceeded heartbeatTimeoutMs (2000 ms) so MUST stall!
  now += 3000;
  const report = watchdog.tick(now);
  assert.equal(report.memoryWaitPausedCount, 1);
  assert.deepEqual(stalledIds, ['j_stuck']);
  assert.equal(watchdog.getJob('j_memwait')?.stalled, false);
  assert.equal(watchdog.getJob('j_memwait')?.intentionalMemoryWaitMs, 3000);
  watchdog.dispose();

  // Retry policy: permanent errors NEVER retry; transient errors backoff exponentially
  const perm = evaluateRetryPolicy({ classification: 'permanent_corrupt_data', attempt: 0 });
  assert.equal(perm.shouldRetry, false);
  const permMaster = evaluateRetryPolicy({ classification: 'permanent_source_master_blocked', attempt: 0 });
  assert.equal(permMaster.shouldRetry, false);
  const t0 = evaluateRetryPolicy({ classification: 'transient_network', attempt: 0, baseDelayMs: 200 });
  const t1 = evaluateRetryPolicy({ classification: 'transient_network', attempt: 1, baseDelayMs: 200 });
  assert.equal(t0.shouldRetry, true);
  assert.equal(t1.shouldRetry, true);
  assert.ok(t1.backoffDelayMs > t0.backoffDelayMs);

  // DeadlockDetector: distinguishes active reserved progress vs dependency cycle vs memory starvation
  now = 0;
  const detector = new DeadlockDetector({ stallThresholdMs: 2000, nowMs: () => now });
  detector.updateJob({
    jobId: 'active_1',
    key: 'a',
    waitReason: 'none',
    waitingOnIds: [],
    reservedBytes: 40_000,
    requestedBytes: 40_000,
    isPrefetch: false,
  });
  detector.updateJob({
    jobId: 'wait_1',
    key: 'b',
    waitReason: 'memory',
    waitingOnIds: [],
    reservedBytes: 0,
    requestedBytes: 30_000,
    isPrefetch: false,
  });
  const progEval = detector.evaluate({
    availableMemoryBytes: 10_000,
    evictableIdleBytes: 0,
    totalMemoryLimitBytes: 100_000,
  }, 5000);
  assert.equal(progEval.status, 'INTENTIONAL_THROTTLE_PROGRESSING');
  assert.equal(progEval.actions[0]?.kind, 'DRAIN_RESERVED');

  // Cycle detection: A -> B -> A
  detector.clear();
  detector.updateJob({ jobId: 'A', key: 'A', waitReason: 'dependency', waitingOnIds: ['B'], reservedBytes: 0, requestedBytes: 1000, isPrefetch: false });
  detector.updateJob({ jobId: 'B', key: 'B', waitReason: 'dependency', waitingOnIds: ['A'], reservedBytes: 0, requestedBytes: 1000, isPrefetch: false });
  const cycEval = detector.evaluate({ availableMemoryBytes: 50_000, evictableIdleBytes: 0, totalMemoryLimitBytes: 100_000 }, 100);
  assert.equal(cycEval.status, 'DEPENDENCY_CYCLE_DEADLOCK');
  assert.equal(cycEval.cycles.length, 1);

  // Memory starvation ordered recovery (small feasible job + LRU eviction + cancel prefetch + infeasible)
  detector.clear();
  detector.updateJob({ jobId: 'huge', key: 'huge', waitReason: 'memory', waitingOnIds: [], reservedBytes: 0, requestedBytes: 90_000, isPrefetch: false, waitingSinceMs: 0 });
  detector.updateJob({ jobId: 'small_ok', key: 'small_ok', waitReason: 'memory', waitingOnIds: [], reservedBytes: 0, requestedBytes: 8_000, isPrefetch: false, waitingSinceMs: 0 });
  detector.updateJob({ jobId: 'prefetch_1', key: 'prefetch_1', waitReason: 'memory', waitingOnIds: [], reservedBytes: 0, requestedBytes: 25_000, isPrefetch: true, waitingSinceMs: 0 });
  const starv = detector.evaluate({
    availableMemoryBytes: 10_000,
    evictableIdleBytes: 15_000,
    totalMemoryLimitBytes: 100_000,
  }, 4000);
  assert.equal(starv.status, 'MEMORY_STARVATION_DEADLOCK');
  const actionKinds = starv.actions.map((a) => a.kind);
  assert.deepEqual(actionKinds, [
    'DISPATCH_FEASIBLE_SMALL_JOB',
    'EVICT_IDLE_LRU',
    'CANCEL_SPECULATIVE_PREFETCH',
    'REPORT_BLOCKED_INFEASIBLE',
  ]);
});

// ---------------------------------------------------------------------------
// 10. End-to-End AssetManager Integration & Protected Assets Byte Integrity
// ---------------------------------------------------------------------------
test('A2-E2E-10: AssetManager integrates all 16 techniques, loads approved Ultimate >25K fixture, quarantines tampered mesh & preserves protected assets', async () => {
  const manager = new AssetManager(undefined, {
    hardwareProfile: 'mid_tier',
    hardwareCapabilities: HIGH_END_GPU_CAPS,
  });

  // Boot invariant: starts at Medium
  assert.equal(manager.qualityPolicy.getCommittedPreset(), 'medium');
  const bootDiag = manager.getRuntimeDiagnostics();
  assert.equal(bootDiag.qualityPolicy.committedPreset, 'medium');
  assert.equal(bootDiag.famf.controlsVisualQuality, false);
  assert.equal(bootDiag.registry.valid, true);

  // Register approved Ultimate >25K fixture (32,000 tris) and a tampered asset claiming 500 tris
  manager.registry.register({
    id: 'approved_ultimate_pine',
    category: 'vegetation',
    kind: 'gltf',
    format: 'glb',
    path: '/assets/runtime/ultimate/approved_pine.glb',
    approvalState: 'approved',
    available: true,
    representationClass: 'runtimeOriginalFidelity',
    dependencies: [],
    fallbackStrategy: 'procedural',
    estimatedTriangles: 32_000,
    estimatedCpuBytes: 2 * 1024 * 1024,
    estimatedGpuBytes: 4 * 1024 * 1024,
    notes: 'Approved Ultimate original fidelity synthetic fixture (>25K tris)',
  });

  manager.registry.register({
    id: 'tampered_prop',
    category: 'prop',
    kind: 'gltf',
    format: 'glb',
    path: '/assets/runtime/medium/tampered_prop.glb',
    approvalState: 'approved',
    available: true,
    representationClass: 'runtimeDerivative',
    dependencies: [],
    fallbackStrategy: 'procedural',
    estimatedTriangles: 500,
    estimatedCpuBytes: 64 * 1024,
    estimatedGpuBytes: 128 * 1024,
    notes: 'Synthetic asset whose decoded mesh drastically exceeds declared 500 tris',
  });

  // Switch explicitly to Ultimate & load approved 32,000-triangle mesh cleanly
  manager.setGraphicsPreset('ultimate');
  const ultLoaded = await manager.loadAssetModel(
    'approved_ultimate_pine',
    () => makeMeshWithTriangles('fallback', 1),
    {
      // PlaneGeometry(1,1,126,126) => 126*126*2 = 31,752 triangles (> 25,000, within 32,000 declared!)
      customModelLoader: async () => makeMeshWithTriangles('ultimate_pine_31k', 126),
    },
  );
  assert.equal(ultLoaded.usedFallback, false, 'Approved Ultimate >25K asset must load without fallback');
  assert.equal(manager.memoryBudget.ledger.verifyConservation().valid, true);

  // Loading tampered prop (declares 500 tris, actually decodes 20,000 tris) must quarantine & reject!
  const tamperRes = await manager.loadAssetModel(
    'tampered_prop',
    () => makeMeshWithTriangles('fallback_tamper', 1),
    {
      // PlaneGeometry(1,1,100,100) => 20,000 triangles vs 500 declared!
      customModelLoader: async () => makeMeshWithTriangles('tampered_20k', 100),
    },
  );
  assert.equal(tamperRes.usedFallback, true);
  assert.equal(manager.registry.isQuarantined('tampered_prop'), true);

  // Verify 5 FPS telemetry never downgrades AssetManager preset
  manager.recordFrameTelemetry(5, 200);
  assert.equal(manager.qualityPolicy.getCommittedPreset(), 'ultimate');
  assert.equal(manager.qualityPolicy.getSnapshot().forcedDowngradeCount, 0);

  manager.dispose();

  // Verify protected assets Volvo240.glb & flux-intro.mp4 remain byte-identical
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
  assert.equal(MAX_RUNTIME_VEGETATION_LOD0_TRIANGLES, 25_000);
  assert.equal(normalizeGraphicsQuality('ultimate'), 'ultimate');
});
