import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';

import {
  SpatialHashIndex,
  aabbIntersectsAabb,
  aabbIntersectsSphere,
  type SpatialAabb,
} from '../world/spatialHashIndex';
import { FlatBvhIndex, ChunkBvhRegistry, type BvhPrimitiveInput } from '../world/bvhIndex';
import {
  ConservativeFrustumCuller,
  extractFrustumPlanesFromCamera,
  transformAabbConservative,
} from '../rendering/frustumCuller';
import {
  ConservativeOcclusionCuller,
  type OccluderDescriptor,
  type OcclusionCandidateDescriptor,
} from '../rendering/occlusionCuller';
import {
  GpuInstancingManager,
  type InstancingCandidate,
} from '../rendering/gpuInstancingManager';
import {
  StaticBatchingManager,
  mergeStaticGeometriesSafe,
  type StaticBatchCandidate,
} from '../rendering/staticBatchingManager';
import { HlodManager, HLOD_PRESET_THRESHOLDS } from '../assets/hlodManager';
import {
  ShaderPrewarmer,
  discoverSceneShaderVariants,
} from '../rendering/shaderPrewarmer';
import {
  SafeMaterialSorter,
  classifyMaterialCategory,
  type SortableRenderItem,
} from '../rendering/materialSorter';
import {
  ShadowCasterCuller,
  extrudeCasterShadowVolumeAabb,
} from '../rendering/shadowCasterCuller';
import {
  IncrementalGpuUploadScheduler,
  type GpuUploadRequest,
} from '../rendering/gpuUploadScheduler';
import { MemoryReservationLedger } from '../assets/memoryBudget';
import { FamfGovernor } from '../runtime/famfController';
import { AssetManager } from '../assets/assetManager';
import { SceneTransactionManager } from '../runtime/sceneTransactionManager';
import { ProceduralWorldRoute } from '../world/routeGenerator';
import { WorldAssetLibrary } from '../world/worldAssetLibrary';
import { WorldChunkStreamer } from '../world/chunkStreamer';

function makeLedger(
  cpu = 128 * 1024 * 1024,
  gpu = 128 * 1024 * 1024,
  unified = 256 * 1024 * 1024,
): MemoryReservationLedger {
  return new MemoryReservationLedger({
    limits: { cpu, gpu, unified },
  });
}

function makePerspectiveCamera(
  pos: [number, number, number],
  lookAt: [number, number, number],
  fov = 60,
  near = 0.5,
  far = 250,
): THREE.PerspectiveCamera {
  const cam = new THREE.PerspectiveCamera(fov, 16 / 9, near, far);
  cam.position.set(pos[0], pos[1], pos[2]);
  cam.lookAt(lookAt[0], lookAt[1], lookAt[2]);
  cam.updateMatrixWorld(true);
  cam.updateProjectionMatrix();
  return cam;
}

function makeBoxMesh(
  name: string,
  pos: [number, number, number],
  size: [number, number, number] = [2, 2, 2],
  material?: THREE.Material,
): THREE.Mesh {
  const geo = new THREE.BoxGeometry(size[0], size[1], size[2]);
  geo.computeBoundingBox();
  const mat = material ?? new THREE.MeshStandardMaterial({ color: 0x445566 });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = name;
  mesh.position.set(pos[0], pos[1], pos[2]);
  mesh.updateMatrixWorld(true);
  return mesh;
}

function medianAndP95(samples: number[]): { median: number; p95: number } {
  const sorted = [...samples].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const median =
    sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  const p95Idx = Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95));
  return {
    median: Number(median.toFixed(4)),
    p95: Number(sorted[p95Idx].toFixed(4)),
  };
}

// =============================================================================
// A5-FRE-09: Conservative Frustum Culling
// =============================================================================
test('A5-FRE-09: ConservativeFrustumCuller handles transforms, invalid bounds, rebase, mirror passes & A/B toggle', () => {
  const culler = new ConservativeFrustumCuller({ conservativeMarginM: 0.25 });

  // 1. Non-uniform & negative scale AABB transform via Arvo exact box transform
  const unitBox: SpatialAabb = { minX: -1, minY: -2, minZ: -0.5, maxX: 1, maxY: 2, maxZ: 0.5 };
  const mat = new THREE.Matrix4()
    .makeTranslation(10, 5, -20)
    .multiply(new THREE.Matrix4().makeRotationY(Math.PI / 4))
    .multiply(new THREE.Matrix4().makeScale(-2, 3, 1.5));
  const transformed = transformAabbConservative(unitBox, mat);
  assert.ok(transformed.minX < transformed.maxX);
  assert.ok(transformed.minY < transformed.maxY);
  assert.ok(transformed.minZ < transformed.maxZ);
  const corners = [
    [-1, -2, -0.5],
    [1, -2, -0.5],
    [-1, 2, -0.5],
    [1, 2, -0.5],
    [-1, -2, 0.5],
    [1, -2, 0.5],
    [-1, 2, 0.5],
    [1, 2, 0.5],
  ];
  for (const [cx, cy, cz] of corners) {
    const v = new THREE.Vector3(cx, cy, cz).applyMatrix4(mat);
    assert.ok(v.x >= transformed.minX - 1e-4 && v.x <= transformed.maxX + 1e-4);
    assert.ok(v.y >= transformed.minY - 1e-4 && v.y <= transformed.maxY + 1e-4);
    assert.ok(v.z >= transformed.minZ - 1e-4 && v.z <= transformed.maxZ + 1e-4);
  }

  // 2. Main camera looking down -Z; rear-view mirror cameras looking down +Z
  const mainCam = makePerspectiveCamera([0, 2, 0], [0, 2, -50]);
  const mirrorLeftCam = makePerspectiveCamera([-1, 1.4, 0], [-4, 1.4, 50]);
  const mirrorInteriorCam = makePerspectiveCamera([0, 1.5, 0], [0, 1.5, 50]);
  const mirrorRightCam = makePerspectiveCamera([1, 1.4, 0], [4, 1.4, 50]);

  const frontMesh = makeBoxMesh('front_tree', [0, 2, -30]);
  const straddleMesh = makeBoxMesh('straddle_post', [14, 2, -20], [8, 4, 8]);
  const rearMirrorOnlyMesh = makeBoxMesh('rear_only_car', [0, 1.5, 35]);
  const farOutsideMesh = makeBoxMesh('far_off', [150, 2, 0]);

  // Invalid / NaN mesh must conservatively stay visible
  const invalidMesh = makeBoxMesh('nan_bounds', [0, 2, 500]);
  invalidMesh.geometry.boundingBox = new THREE.Box3(
    new THREE.Vector3(Number.NaN, 0, 0),
    new THREE.Vector3(1, 1, 1),
  );

  // SkinnedMesh must conservatively stay visible
  const skinnedGeo = new THREE.BoxGeometry(1, 1, 1);
  const skinnedMesh = new THREE.SkinnedMesh(skinnedGeo, new THREE.MeshStandardMaterial());
  skinnedMesh.name = 'skinned_walker';
  skinnedMesh.position.set(0, 1, 400);
  skinnedMesh.updateMatrixWorld(true);

  const protectedMesh = makeBoxMesh('protected_hero', [0, 1, 400]);
  protectedMesh.userData.neverCull = true;

  const candidates: THREE.Object3D[] = [
    frontMesh,
    straddleMesh,
    rearMirrorOnlyMesh,
    farOutsideMesh,
    invalidMesh,
    skinnedMesh,
    protectedMesh,
  ];

  // Main pass
  const mainPass = culler.applyPassCulling('main', mainCam, candidates);
  try {
    assert.equal(frontMesh.visible, true);
    assert.equal(straddleMesh.visible, true);
    assert.equal(rearMirrorOnlyMesh.visible, false, 'Rear object culled from main camera pass');
    assert.equal(farOutsideMesh.visible, false);
    assert.equal(invalidMesh.visible, true, 'Invalid bounds fallback stays visible');
    assert.equal(skinnedMesh.visible, true, 'Skinned mesh conservatively stays visible');
    assert.equal(protectedMesh.visible, true, 'Protected mesh stays visible');
    assert.equal(mainPass.stats.culledCount, 2);
    assert.equal(mainPass.stats.invalidBoundFallbackCount, 2);
    assert.equal(mainPass.stats.protectedVisibleCount, 1);
  } finally {
    mainPass.restore();
  }

  // After restore(), all pre-pass visibility flags are restored cleanly
  assert.equal(rearMirrorOnlyMesh.visible, true);
  assert.equal(farOutsideMesh.visible, true);

  // Independent mirror passes (interior mirror MUST see rearMirrorOnlyMesh even though main culled it)
  const interiorMirrorPass = culler.applyPassCulling('mirror_interior', mirrorInteriorCam, candidates);
  try {
    assert.equal(rearMirrorOnlyMesh.visible, true, 'Rear object visible in interior mirror pass');
    assert.equal(frontMesh.visible, false, 'Front object culled in rear-facing mirror pass');
  } finally {
    interiorMirrorPass.restore();
  }
  const leftMirrorPass = culler.applyPassCulling('mirror_left', mirrorLeftCam, candidates);
  leftMirrorPass.restore();
  const rightMirrorPass = culler.applyPassCulling('mirror_right', mirrorRightCam, candidates);
  rightMirrorPass.restore();

  // Origin rebase invalidation
  const genBefore = culler.getDiagnostics().originRebaseGeneration;
  culler.invalidateForOriginRebase();
  assert.equal(culler.getDiagnostics().originRebaseGeneration, genBefore + 1);

  // Diagnostic A/B toggle OFF disables culling completely
  culler.setEnabled(false);
  const offPass = culler.applyPassCulling('main', mainCam, candidates);
  assert.equal(offPass.stats.culledCount, 0);
  assert.equal(offPass.visibleObjects.length, candidates.length);
  offPass.restore();
});

// =============================================================================
// A5-FRE-10: Conservative Occlusion Culling
// =============================================================================
test('A5-FRE-10: ConservativeOcclusionCuller occludes behind solid walls, rejects foliage/transparent occluders & handles WebGL2 async queries without stalling', () => {
  const occluderSystem = new ConservativeOcclusionCuller({ maxPendingAsyncQueries: 4 });
  const cam = makePerspectiveCamera([0, 2, 0], [0, 2, -50], 60, 0.5, 250);

  const occluders: OccluderDescriptor[] = [
    {
      id: 'solid_wall',
      bounds: { minX: -12, minY: -2, minZ: -16, maxX: 12, maxY: 10, maxZ: -14 },
      isOpaqueStaticOccluder: true,
    },
    {
      id: 'glass_panel',
      bounds: { minX: -20, minY: -5, minZ: -10, maxX: 20, maxY: 15, maxZ: -9 },
      isOpaqueStaticOccluder: true,
      transparent: true,
    },
    {
      id: 'alpha_foliage',
      bounds: { minX: -20, minY: -5, minZ: -10, maxX: 20, maxY: 15, maxZ: -9 },
      isOpaqueStaticOccluder: true,
      alphaTest: 0.45,
      isFoliage: true,
    },
    {
      id: 'moving_truck',
      bounds: { minX: -20, minY: -5, minZ: -10, maxX: 20, maxY: 15, maxZ: -9 },
      isOpaqueStaticOccluder: true,
      isDynamic: true,
    },
  ];

  const hiddenBehindWall = makeBoxMesh('hidden_crate', [0, 2, -35], [2, 2, 2]);
  const peekingSide = makeBoxMesh('peeking_crate', [25, 2, -35], [2, 2, 2]);
  const protectedBehindWall = makeBoxMesh('protected_story', [0, 2, -35], [2, 2, 2]);
  const dynamicBehindWall = makeBoxMesh('dynamic_enemy', [0, 2, -35], [2, 2, 2]);
  const nearPlaneObj = makeBoxMesh('near_plane', [0, 2, -0.6], [2, 2, 2]);

  const candidates: OcclusionCandidateDescriptor[] = [
    {
      id: 'hidden_crate',
      bounds: { minX: -1, minY: 1, minZ: -36, maxX: 1, maxY: 3, maxZ: -34 },
      object3d: hiddenBehindWall,
    },
    {
      id: 'peeking_crate',
      bounds: { minX: 24, minY: 1, minZ: -36, maxX: 26, maxY: 3, maxZ: -34 },
      object3d: peekingSide,
    },
    {
      id: 'protected_story',
      bounds: { minX: -1, minY: 1, minZ: -36, maxX: 1, maxY: 3, maxZ: -34 },
      isProtected: true,
      object3d: protectedBehindWall,
    },
    {
      id: 'dynamic_enemy',
      bounds: { minX: -1, minY: 1, minZ: -36, maxX: 1, maxY: 3, maxZ: -34 },
      isDynamic: true,
      object3d: dynamicBehindWall,
    },
    {
      id: 'near_plane',
      bounds: { minX: -1, minY: 1, minZ: -1.6, maxX: 1, maxY: 3, maxZ: 0.4 },
      object3d: nearPlaneObj,
    },
    {
      id: 'invalid_nan',
      bounds: { minX: Number.NaN, minY: 0, minZ: 0, maxX: 1, maxY: 1, maxZ: 1 },
    },
  ];

  const pass = occluderSystem.applyPassOcclusion('main', cam, occluders, candidates);
  try {
    assert.equal(pass.result.rejectedInvalidOccluders, 3, 'All 3 invalid occluders rejected');
    assert.ok(pass.result.occludedIds.includes('hidden_crate'), 'Hidden static crate behind solid wall is occluded');
    assert.equal(hiddenBehindWall.visible, false);
    assert.equal(peekingSide.visible, true, 'Unoccluded side crate stays visible');
    assert.equal(protectedBehindWall.visible, true, 'Protected candidate never occluded');
    assert.equal(dynamicBehindWall.visible, true, 'Dynamic candidate conservatively stays visible');
    assert.equal(nearPlaneObj.visible, true, 'Near-plane crossing candidate stays visible');
    assert.ok(pass.result.visibleIds.includes('invalid_nan'), 'Invalid bounds conservatively visible');
  } finally {
    pass.restore();
  }
  assert.equal(hiddenBehindWall.visible, true, 'Visibility restored after pass');

  // Mock WebGL2 async query path (non-blocking, bounded pending cap, stale invalidation, context loss)
  let deletedQueries = 0;
  let querySeq = 0;
  const queryReady = new Map<object, { available: boolean; result: number }>();
  const mockGl2 = {
    ANY_SAMPLES_PASSED_CONSERVATIVE: 0x8d6a,
    QUERY_RESULT_AVAILABLE: 0x8867,
    QUERY_RESULT: 0x8866,
    createQuery: () => {
      const q = { id: ++querySeq };
      queryReady.set(q, { available: false, result: 0 });
      return q;
    },
    beginQuery: () => {},
    endQuery: () => {},
    getQueryParameter: (q: object, pname: number) => {
      const st = queryReady.get(q)!;
      if (pname === 0x8867) return st.available;
      return st.result;
    },
    deleteQuery: (q: object) => {
      queryReady.delete(q);
      deletedQueries += 1;
    },
  } as unknown as WebGL2RenderingContext;

  occluderSystem.attachWebGLContext(mockGl2);
  assert.equal(occluderSystem.getDiagnostics().mode, 'webgl2_async_plus_software');

  let drawn = 0;
  for (let i = 0; i < 4; i++) {
    assert.equal(
      occluderSystem.tryBeginAsyncQuery('main', `cand_${i}`, () => {
        drawn += 1;
      }),
      true,
    );
  }
  assert.equal(drawn, 4);
  assert.equal(
    occluderSystem.tryBeginAsyncQuery('main', 'cand_overflow', () => {}),
    false,
    'Respects maxPendingAsyncQueries cap',
  );

  assert.equal(occluderSystem.pollAsyncQueries(), 0);

  const firstQuery = Array.from(queryReady.keys())[0];
  queryReady.set(firstQuery, { available: true, result: 0 });
  assert.equal(occluderSystem.pollAsyncQueries(), 1);
  assert.equal(occluderSystem.getDiagnostics().completedAsyncQueries, 1);

  occluderSystem.invalidate('origin_rebase');
  for (const q of Array.from(queryReady.keys())) {
    queryReady.set(q, { available: true, result: 0 });
  }
  occluderSystem.pollAsyncQueries();
  assert.ok(occluderSystem.getDiagnostics().staleResultsDiscarded >= 3);

  occluderSystem.tryBeginAsyncQuery('main', 'cand_ctx', () => {});
  occluderSystem.handleContextLost();
  assert.equal(occluderSystem.getDiagnostics().pendingAsyncQueries, 0);
  assert.ok(deletedQueries > 0);

  occluderSystem.setEnabled(false);
  const offEval = occluderSystem.evaluatePass('main', cam, occluders, candidates);
  assert.equal(offEval.occludedIds.length, 0);
  assert.equal(offEval.visibleIds.length, candidates.length);
});

// =============================================================================
// A5-FRE-11: Spatial Hashing
// =============================================================================
test('A5-FRE-11: SpatialHashIndex negative floor coords, multi-cell dedup, overflow, map isolation & 1000-object brute-force oracle', () => {
  const ledger = makeLedger();
  const index = new SpatialHashIndex<string>({
    cellSize: 32,
    maxCellsPerEntry: 27,
    ledger,
    ledgerKey: 'test:spatial_hash',
  });

  assert.equal(index.cellCoord(-0.1), -1);
  assert.equal(index.cellCoord(0.1), 0);
  assert.equal(index.cellCoord(-32.01), -2);

  index.insert({
    id: 'straddler',
    mapId: 'journey',
    ownerCellId: 'chunk_0',
    bounds: { minX: -5, minY: -5, minZ: -5, maxX: 40, maxY: 40, maxZ: 40 },
    isStatic: true,
    payload: 'straddler',
  });
  const straddleHits = index.queryAabb('journey', {
    minX: -10,
    minY: -10,
    minZ: -10,
    maxX: 50,
    maxY: 50,
    maxZ: 50,
  });
  assert.equal(straddleHits.length, 1);
  assert.equal(straddleHits[0].id, 'straddler');

  index.insert({
    id: 'huge_landmark',
    mapId: 'journey',
    ownerCellId: 'chunk_0',
    bounds: { minX: -500, minY: -50, minZ: -500, maxX: 500, maxY: 200, maxZ: 500 },
    isStatic: true,
    payload: 'huge',
  });
  index.insert({
    id: 'invalid_bounds',
    mapId: 'journey',
    ownerCellId: 'chunk_0',
    bounds: { minX: Number.NaN, minY: 0, minZ: 0, maxX: 1, maxY: 1, maxZ: 1 },
    isStatic: false,
    payload: 'invalid',
  });
  assert.equal(index.getDiagnostics().overflowCount, 2);

  index.insert({
    id: 'cabin_prop',
    mapId: 'cabin',
    ownerCellId: 'cabin_0',
    bounds: { minX: 0, minY: 0, minZ: 0, maxX: 5, maxY: 5, maxZ: 5 },
    isStatic: true,
    payload: 'cabin_prop',
  });
  const cabinHits = index.queryAabb('cabin', { minX: -10, minY: -10, minZ: -10, maxX: 10, maxY: 10, maxZ: 10 });
  assert.deepEqual(cabinHits.map((e) => e.id), ['cabin_prop']);

  assert.equal(index.removeByOwnerCell('chunk_0'), 3);
  assert.equal(index.getDiagnostics().overflowCount, 0);
  assert.equal(index.size(), 1);
  assert.equal(index.clearMap('cabin'), 1);
  assert.equal(index.size(), 0);

  // 1,000-object deterministic brute-force oracle verification (AABB & radius)
  const oracleEntries: Array<{ id: string; bounds: SpatialAabb }> = [];
  let seed = 1337;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 0x100000000;
  };
  for (let i = 0; i < 1000; i++) {
    const cx = (rand() - 0.5) * 800;
    const cy = (rand() - 0.5) * 40;
    const cz = (rand() - 0.5) * 800;
    const sx = 1 + rand() * 14;
    const sy = 1 + rand() * 8;
    const sz = 1 + rand() * 14;
    const bounds: SpatialAabb = {
      minX: cx - sx,
      minY: cy - sy,
      minZ: cz - sz,
      maxX: cx + sx,
      maxY: cy + sy,
      maxZ: cz + sz,
    };
    const id = `obj_${i}`;
    oracleEntries.push({ id, bounds });
    index.insert({
      id,
      mapId: 'journey',
      ownerCellId: `chunk_${i % 20}`,
      bounds,
      isStatic: true,
      payload: id,
    });
  }
  assert.ok(ledger.getSnapshot().resident.cpu > 0, 'SpatialHash accounts memory in ledger');

  for (let q = 0; q < 15; q++) {
    const qx = (rand() - 0.5) * 600;
    const qz = (rand() - 0.5) * 600;
    const qBox: SpatialAabb = {
      minX: qx - 45,
      minY: -30,
      minZ: qz - 45,
      maxX: qx + 45,
      maxY: 30,
      maxZ: qz + 45,
    };
    const gotIds = index.queryAabb('journey', qBox).map((e) => e.id).sort();
    const expectedIds = oracleEntries
      .filter((e) => aabbIntersectsAabb(e.bounds, qBox))
      .map((e) => e.id)
      .sort();
    assert.deepEqual(gotIds, expectedIds, `AABB oracle match #${q}`);

    const gotRadius = index.queryRadius('journey', qx, 0, qz, 55).map((e) => e.id).sort();
    const expectedRadius = oracleEntries
      .filter((e) => aabbIntersectsSphere(e.bounds, qx, 0, qz, 55))
      .map((e) => e.id)
      .sort();
    assert.deepEqual(gotRadius, expectedRadius, `Radius oracle match #${q}`);
  }

  index.clear();
  assert.equal(ledger.getSnapshot().resident.cpu, 0, 'Ledger released on clear');
});

// =============================================================================
// A5-FRE-12: Bounding Volume Hierarchy (BVH)
// =============================================================================
test('A5-FRE-12: FlatBvhIndex & ChunkBvhRegistry deterministic build, degenerate split, oracle queries, dynamic refit/rebuild & stale cancellation', () => {
  const inputs: BvhPrimitiveInput<string>[] = [];
  for (let i = 0; i < 240; i++) {
    const x = ((i * 37) % 200) - 100;
    const z = -((i * 53) % 300);
    inputs.push({
      id: `prim_${i}`,
      mapId: 'journey',
      ownerCellId: 'chunk_1',
      bounds: { minX: x - 2, minY: 0, minZ: z - 2, maxX: x + 2, maxY: 6, maxZ: z + 2 },
      payload: `prim_${i}`,
    });
  }
  for (let d = 0; d < 12; d++) {
    inputs.push({
      id: `degen_${d}`,
      mapId: 'journey',
      ownerCellId: 'chunk_1',
      bounds: { minX: 10, minY: 0, minZ: -50, maxX: 12, maxY: 2, maxZ: -48 },
      payload: `degen_${d}`,
    });
  }
  inputs.push({
    id: 'invalid_prim',
    mapId: 'journey',
    ownerCellId: 'chunk_1',
    bounds: { minX: Number.NaN, minY: 0, minZ: 0, maxX: 1, maxY: 1, maxZ: 1 },
    payload: 'invalid_prim',
  });

  const bvhA = new FlatBvhIndex<string>({ maxLeafSize: 4 });
  const bvhB = new FlatBvhIndex<string>({ maxLeafSize: 4 });
  bvhA.build(inputs);
  bvhB.build(inputs);

  assert.deepEqual(bvhA.verifyTreeInvariants(), { valid: true, error: null });
  assert.equal(bvhA.getDiagnostics().nodeCount, bvhB.getDiagnostics().nodeCount);
  assert.equal(bvhA.getDiagnostics().invalidBoundCount, 1);

  const cam = makePerspectiveCamera([0, 3, 10], [0, 3, -100], 60, 0.5, 220);
  const planes = extractFrustumPlanesFromCamera(cam);
  const frustumHits = bvhA.queryFrustum(planes, 0).map((p) => p.id).sort();
  assert.ok(frustumHits.includes('invalid_prim'), 'Invalid primitive always preserved');
  assert.ok(frustumHits.length > 20 && frustumHits.length < inputs.length);

  const qAabb: SpatialAabb = { minX: -30, minY: -5, minZ: -120, maxX: 30, maxY: 10, maxZ: -20 };
  const gotAabb = bvhA.queryAabb(qAabb).map((p) => p.id).sort();
  const expAabb = inputs
    .filter((p) => p.id === 'invalid_prim' || aabbIntersectsAabb(p.bounds, qAabb))
    .map((p) => p.id)
    .sort();
  assert.deepEqual(gotAabb, expAabb);

  const rayHits = bvhA.queryRay(11, 1, 0, 0, 0, -1, 120);
  assert.ok(rayHits.some((h) => h.id === 'degen_0'));

  for (let i = 0; i < 6; i++) {
    const res = bvhA.updatePrimitiveBounds(`prim_${i}`, {
      minX: 400 + i * 20,
      minY: 0,
      minZ: -500,
      maxX: 420 + i * 20,
      maxY: 10,
      maxZ: -480,
    });
    assert.equal(res.updated, true);
  }
  assert.equal(bvhA.needsRebuild(), true, 'Large movement degrades surface area enough to request rebuild');
  bvhA.rebuild();
  assert.equal(bvhA.getDiagnostics().rebuildCount, 1);
  assert.deepEqual(bvhA.verifyTreeInvariants(), { valid: true, error: null });

  const ledger = makeLedger();
  const registry = new ChunkBvhRegistry<string>({ ledger, ledgerKey: 'test:bvh_reg' });
  const gen1 = registry.getGeneration();
  assert.equal(registry.publishChunkBvh('chunk_1', 'journey', inputs, gen1).published, true);
  registry.advanceGeneration();
  assert.equal(
    registry.publishChunkBvh('chunk_2', 'journey', inputs, gen1).published,
    false,
    'Stale generation build rejected',
  );
  const ac = new AbortController();
  ac.abort();
  assert.equal(
    registry.publishChunkBvh('chunk_3', 'journey', inputs, registry.getGeneration(), ac.signal).published,
    false,
    'Aborted build rejected',
  );
  assert.equal(registry.getDiagnostics().staleBuildsRejected, 2);
  assert.equal(registry.removeChunk('chunk_1'), true);
  assert.equal(registry.getDiagnostics().activeTreeCount, 0);
  assert.equal(ledger.getSnapshot().resident.cpu, 0);
});

// =============================================================================
// A5-FRE-13: GPU Instancing
// =============================================================================
test('A5-FRE-13: GpuInstancingManager groups compatible trees, rejects invalid candidates cleanly, supports swap-pop removal & preserves Ultimate', () => {
  const ledger = makeLedger();
  const mgr = new GpuInstancingManager({ ledger });

  const treeGeo = new THREE.ConeGeometry(1.5, 6, 7);
  treeGeo.computeBoundingBox();
  const treeMat = new THREE.MeshStandardMaterial({ color: 0x224422 });
  const glassMat = new THREE.MeshStandardMaterial({ color: 0x88ccff, transparent: true, opacity: 0.5 });

  const candidates: InstancingCandidate[] = [];
  for (let i = 0; i < 120; i++) {
    const m = new THREE.Matrix4().makeTranslation(i * 3, 0, -i * 2);
    candidates.push({
      placementId: `pine_${i}`,
      mapId: 'journey',
      cellId: 'chunk_0',
      assetId: 'pine_tree',
      preset: 'ultimate',
      lodLevel: 'LOD0',
      geometry: treeGeo,
      material: treeMat,
      matrix: m,
      color: new THREE.Color(0x2a4d2a),
      castShadow: true,
      receiveShadow: true,
      collisionOwnerId: `col_${i}`,
    });
  }

  candidates.push({
    placementId: 'rej_skinned',
    mapId: 'journey',
    cellId: 'chunk_0',
    assetId: 'deer',
    preset: 'ultimate',
    lodLevel: 'LOD0',
    geometry: treeGeo,
    material: treeMat,
    matrix: new THREE.Matrix4(),
    castShadow: true,
    receiveShadow: true,
    isSkinned: true,
  });
  candidates.push({
    placementId: 'rej_transparent',
    mapId: 'journey',
    cellId: 'chunk_0',
    assetId: 'window',
    preset: 'ultimate',
    lodLevel: 'LOD0',
    geometry: treeGeo,
    material: glassMat,
    matrix: new THREE.Matrix4(),
    castShadow: false,
    receiveShadow: false,
  });
  candidates.push({
    placementId: 'rej_mirrored',
    mapId: 'journey',
    cellId: 'chunk_0',
    assetId: 'sign_mirror',
    preset: 'ultimate',
    lodLevel: 'LOD0',
    geometry: treeGeo,
    material: treeMat,
    matrix: new THREE.Matrix4().makeScale(-1, 1, 1),
    castShadow: true,
    receiveShadow: true,
  });

  const built = mgr.buildClustersForCell(candidates);
  assert.equal(built.clusters.length, 1, '120 identical trees collapsed into 1 InstancedMesh draw call');
  assert.equal(built.clusters[0].mesh.count, 120);
  assert.equal(built.clusters[0].preset, 'ultimate');
  assert.equal(built.rejected.length, 3);
  assert.deepEqual(
    built.rejected.map((r) => r.reason).sort(),
    ['negative_determinant_mirrored', 'skinned_mesh', 'transparent_requires_depth_sort'],
  );
  assert.equal(mgr.getDiagnostics().drawCallsSaved, 119);
  assert.ok(ledger.getSnapshot().resident.gpu > 0);

  assert.equal(mgr.removePlacement('pine_50'), true);
  assert.equal(built.clusters[0].mesh.count, 119);
  assert.equal(built.clusters[0].placementIndexById.has('pine_50'), false);
  assert.equal(built.clusters[0].placementIndexById.get('pine_119'), 50);

  const movedMat = new THREE.Matrix4().makeTranslation(500, 10, -500);
  assert.equal(mgr.updatePlacementTransform('pine_119', movedMat), true);

  assert.equal(mgr.removeCell('chunk_0'), 1);
  assert.equal(mgr.getDiagnostics().clusterCount, 0);
  assert.equal(ledger.getSnapshot().resident.gpu, 0);
});

// =============================================================================
// A5-FRE-14: Static Batching
// =============================================================================
test('A5-FRE-14: StaticBatchingManager merges safely with inverse-transpose normals, mirrored winding flip, memory refusal & abort rollback', () => {
  const geo = new THREE.BoxGeometry(1, 1, 1);
  const mat = new THREE.MeshStandardMaterial({ color: 0x777777 });

  const nonUniformMat = new THREE.Matrix4().makeScale(1, 4, 1);
  const mirroredMat = new THREE.Matrix4().makeTranslation(5, 0, 0).multiply(new THREE.Matrix4().makeScale(-1, 1, 1));
  const merged = mergeStaticGeometriesSafe([
    {
      id: 's1',
      mapId: 'journey',
      cellId: 'c0',
      preset: 'ultimate',
      geometry: geo,
      material: mat,
      matrix: nonUniformMat,
      isStatic: true,
      castShadow: true,
      receiveShadow: true,
    },
    {
      id: 's2',
      mapId: 'journey',
      cellId: 'c0',
      preset: 'ultimate',
      geometry: geo,
      material: mat,
      matrix: mirroredMat,
      isStatic: true,
      castShadow: true,
      receiveShadow: true,
    },
  ]);
  assert.equal(merged.mirroredWindingFlips, 1, 'Negative-determinant transform flips triangle winding');
  assert.equal(merged.vertexCount, geo.attributes.position.count * 2);
  const nAttr = merged.geometry.attributes.normal;
  for (let i = 0; i < nAttr.count; i++) {
    const len = Math.hypot(nAttr.getX(i), nAttr.getY(i), nAttr.getZ(i));
    assert.ok(Math.abs(len - 1) < 1e-3, `Merged normal ${i} must stay normalized`);
  }
  merged.geometry.dispose();

  const ledger = makeLedger();
  const batchMgr = new StaticBatchingManager({ ledger });
  const batchCandidates: StaticBatchCandidate[] = [];
  for (let i = 0; i < 6; i++) {
    batchCandidates.push({
      id: `post_${i}`,
      mapId: 'journey',
      cellId: 'chunk_2',
      preset: 'ultimate',
      geometry: geo,
      material: mat,
      matrix: new THREE.Matrix4().makeTranslation(i * 4, 0, -10),
      isStatic: true,
      castShadow: true,
      receiveShadow: true,
    });
  }
  batchCandidates.push({
    id: 'dyn_prop',
    mapId: 'journey',
    cellId: 'chunk_2',
    preset: 'ultimate',
    geometry: geo,
    material: mat,
    matrix: new THREE.Matrix4(),
    isStatic: false,
    castShadow: false,
    receiveShadow: true,
  });

  const res = batchMgr.buildStaticBatches(batchCandidates);
  assert.equal(res.batches.length, 1);
  assert.equal(res.batches[0].sourceIds.length, 6);
  assert.equal(res.batches[0].vertexCount, geo.attributes.position.count * 6, 'Zero decimation in Ultimate');
  assert.equal(res.unbatched.length, 1);
  assert.equal(res.unbatched[0].reason, 'non_static');
  assert.equal(batchMgr.getDiagnostics().drawCallsSaved, 5);
  assert.ok(ledger.getSnapshot().resident.gpu > 0);

  const tightLedger = makeLedger(128, 128, 256);
  const tightMgr = new StaticBatchingManager({ ledger: tightLedger });
  const refused = tightMgr.buildStaticBatches(batchCandidates.slice(0, 4));
  assert.equal(refused.batches.length, 0);
  assert.equal(refused.unbatched.length, 4);
  assert.equal(refused.unbatched[0].reason, 'memory_budget_refused');
  assert.equal(tightLedger.getSnapshot().reserved.gpu, 0);

  const ac = new AbortController();
  ac.abort();
  const aborted = batchMgr.buildStaticBatches(batchCandidates.slice(0, 3), { signal: ac.signal });
  assert.equal(aborted.batches.length, 0);
  assert.equal(aborted.unbatched[0].reason, 'cancelled_or_stale');

  assert.equal(batchMgr.removeCell('chunk_2'), 1);
  assert.equal(ledger.getSnapshot().resident.gpu, 0);
});

// =============================================================================
// A5-FRE-15: Hierarchical LOD (HLOD)
// =============================================================================
test('A5-FRE-15: HlodManager enforces hysteresis, atomic ready-barrier, zero duplicate draws & STRICT Ultimate bypass', async () => {
  assert.equal(HLOD_PRESET_THRESHOLDS.ultimate.enabled, false);

  let loadCalls = 0;
  let resolveProxyLoad: ((v: { proxyObject: THREE.Object3D; release: () => void }) => void) | null = null;
  let releasedProxies = 0;

  const hlod = new HlodManager({
    preset: 'medium',
    proxyLoader: {
      loadProxy: ({ signal }) => {
        loadCalls += 1;
        return new Promise((resolve, reject) => {
          signal.addEventListener('abort', () => reject(new Error('aborted')));
          resolveProxyLoad = resolve;
        });
      },
    },
  });

  const childA = makeBoxMesh('child_a', [0, 2, -260]);
  const childB = makeBoxMesh('child_b', [4, 2, -260]);
  const clusterBounds: SpatialAabb = { minX: -2, minY: 0, minZ: -262, maxX: 6, maxY: 4, maxZ: -258 };

  hlod.registerCluster({
    clusterId: 'forest_cluster_1',
    mapId: 'journey',
    cellId: 'chunk_5',
    proxyAssetId: 'hlod_forest_5',
    bounds: clusterBounds,
    childRenderables: [childA, childB],
  });

  hlod.evaluate({ positionX: 2, positionY: 2, positionZ: -230, fovDeg: 60 }, 'journey');
  assert.equal(hlod.getClusterSnapshot('forest_cluster_1')?.state, 'SOURCE_ACTIVE');
  assert.equal(childA.visible, true);

  hlod.evaluate({ positionX: 2, positionY: 2, positionZ: 0, fovDeg: 60 }, 'journey');
  assert.equal(loadCalls, 1);
  assert.equal(hlod.getClusterSnapshot('forest_cluster_1')?.state, 'PROXY_LOADING');
  assert.equal(childA.visible, true, 'Children stay visible until proxy ready barrier passes');

  const proxyMesh = makeBoxMesh('proxy_cluster_1', [2, 2, -260]);
  resolveProxyLoad!({
    proxyObject: proxyMesh,
    release: () => {
      releasedProxies += 1;
    },
  });
  await Promise.resolve();
  await Promise.resolve();

  const snapActive = hlod.getClusterSnapshot('forest_cluster_1')!;
  assert.equal(snapActive.state, 'PROXY_ACTIVE');
  assert.equal(snapActive.proxyVisible, true);
  assert.equal(snapActive.visibleChildCount, 0);
  assert.equal(hlod.getDiagnostics().duplicateDrawViolations, 0);

  // Hysteresis dead-band check
  hlod.evaluate({ positionX: 2, positionY: 2, positionZ: -85, fovDeg: 60 }, 'journey');
  assert.equal(hlod.getClusterSnapshot('forest_cluster_1')?.state, 'PROXY_ACTIVE');

  // Switch to ULTIMATE -> immediately disables HLOD, restores children, releases proxy
  hlod.setGraphicsPreset('ultimate');
  const snapUltimate = hlod.getClusterSnapshot('forest_cluster_1')!;
  assert.equal(snapUltimate.state, 'SOURCE_ACTIVE');
  assert.equal(snapUltimate.proxyVisible, false);
  assert.equal(snapUltimate.visibleChildCount, 2);
  assert.equal(releasedProxies, 1);

  hlod.evaluate({ positionX: 2, positionY: 2, positionZ: 400, fovDeg: 60 }, 'journey');
  assert.equal(hlod.getClusterSnapshot('forest_cluster_1')?.state, 'SOURCE_ACTIVE');
  assert.equal(hlod.getDiagnostics().ultimateHlodRequests, 0);
  assert.equal(hlod.getDiagnostics().duplicateDrawViolations, 0);
});

// =============================================================================
// A5-FRE-16: Shader Prewarming
// =============================================================================
test('A5-FRE-16: ShaderPrewarmer discovers variants, caches across repeat entries, handles cancel/context-loss & reports honest cpu_plan_only without renderer', async () => {
  const scene = new THREE.Scene();
  const mat1 = new THREE.MeshStandardMaterial({ color: 0x334455 });
  const mat2 = new THREE.MeshStandardMaterial({ color: 0x445533, alphaTest: 0.4 });
  const mesh1 = makeBoxMesh('m1', [0, 0, -10], [1, 1, 1], mat1);
  const mesh2 = makeBoxMesh('m2', [2, 0, -10], [1, 1, 1], mat1);
  const mesh3 = makeBoxMesh('m3', [4, 0, -10], [1, 1, 1], mat2);
  scene.add(mesh1, mesh2, mesh3);

  const discovered = discoverSceneShaderVariants(scene, 'journey', 'ultimate');
  assert.equal(discovered.length, 2, 'Deduplicates identical material/shader signatures');

  const noGlPrewarmer = new ShaderPrewarmer();
  assert.equal(noGlPrewarmer.detectBackendMode(), 'cpu_plan_only');
  const planOnlyRes = await noGlPrewarmer.prewarm({
    mapId: 'journey',
    preset: 'ultimate',
    scene,
  });
  assert.equal(planOnlyRes.mode, 'cpu_plan_only');
  assert.equal(planOnlyRes.discoveredCount, 2);
  assert.equal(planOnlyRes.compiledCount, 0, 'Honestly reports 0 GPU compiles in cpu_plan_only mode');

  let compileCount = 0;
  const prewarmer = new ShaderPrewarmer({
    customAdapter: {
      mode: 'injected_compiler',
      compileVariant: async () => {
        compileCount += 1;
      },
    },
  });

  const first = await prewarmer.prewarm({ mapId: 'journey', preset: 'ultimate', scene });
  assert.equal(first.ok, true);
  assert.equal(first.compiledCount, 2);
  assert.equal(first.cacheHitCount, 0);
  assert.equal(compileCount, 2);

  const second = await prewarmer.prewarm({ mapId: 'journey', preset: 'ultimate', scene });
  assert.equal(second.ok, true);
  assert.equal(second.compiledCount, 0);
  assert.equal(second.cacheHitCount, 2, 'Repeat map entry hits warm cache');
  assert.equal(compileCount, 2);

  prewarmer.handleContextLost();
  const third = await prewarmer.prewarm({ mapId: 'journey', preset: 'ultimate', scene });
  assert.equal(third.compiledCount, 2);
  assert.equal(compileCount, 4);

  const ac = new AbortController();
  ac.abort();
  const cancelled = await prewarmer.prewarm({
    mapId: 'cabin',
    preset: 'medium',
    scene,
    signal: ac.signal,
  });
  assert.equal(cancelled.cancelled, true);
  assert.equal(cancelled.ok, false);
});

// =============================================================================
// A5-FRE-17: Material Sorting
// =============================================================================
test('A5-FRE-17: SafeMaterialSorter reduces opaque state switches while preserving renderOrder and transparent back-to-front order', () => {
  const sorter = new SafeMaterialSorter();

  const texA = new THREE.DataTexture(new Uint8Array(16), 2, 2);
  const texB = new THREE.DataTexture(new Uint8Array(16), 2, 2);
  const opaqueA = new THREE.MeshStandardMaterial({ color: 0x333333, map: texA });
  const opaqueB = new THREE.MeshStandardMaterial({ color: 0x666666, map: texB });
  const alphaMat = new THREE.MeshStandardMaterial({ color: 0x226622, alphaTest: 0.5, map: texA });
  const transMat = new THREE.MeshStandardMaterial({ color: 0x99ccff, transparent: true, opacity: 0.4 });

  assert.equal(classifyMaterialCategory(opaqueA, 0), 'opaque');
  assert.equal(classifyMaterialCategory(alphaMat, 0), 'alpha_tested');
  assert.equal(classifyMaterialCategory(transMat, 0), 'transparent');
  assert.equal(classifyMaterialCategory(opaqueA, 10), 'special_order');

  const items: SortableRenderItem[] = [];
  let id = 1;
  for (let i = 0; i < 40; i++) {
    const mat = i % 3 === 0 ? opaqueA : i % 3 === 1 ? opaqueB : alphaMat;
    items.push({
      id: id++,
      renderOrder: 0,
      groupOrder: 0,
      material: mat,
      geometryId: (i % 3) + 1,
      programId: (i % 3) + 10,
      z: 10 + (i % 7) * 5,
    });
  }
  for (const z of [12, 85, 30, 5, 64, 42]) {
    items.push({
      id: id++,
      renderOrder: 0,
      groupOrder: 0,
      material: transMat,
      geometryId: 99,
      programId: 99,
      z,
    });
  }
  items.push({
    id: id++,
    renderOrder: 5,
    groupOrder: 0,
    material: opaqueA,
    geometryId: 1,
    programId: 10,
    z: 20,
  });
  items.push({
    id: id++,
    renderOrder: -2,
    groupOrder: 0,
    material: opaqueB,
    geometryId: 2,
    programId: 11,
    z: 20,
  });

  const { report, transparentSorted } = sorter.sortAndMeasure(items);
  assert.ok(
    report.materialSwitchesAfter < report.materialSwitchesBefore,
    `Expected fewer material switches (${report.materialSwitchesAfter} < ${report.materialSwitchesBefore})`,
  );
  assert.ok(report.programSwitchesAfter < report.programSwitchesBefore);
  assert.equal(report.renderOrderViolations, 0);
  assert.equal(report.transparentDepthViolations, 0);
  assert.deepEqual(
    transparentSorted.map((t) => t.z),
    [85, 64, 42, 30, 12, 5],
    'Transparent objects strictly sorted back-to-front',
  );

  // Dirty key invalidation on material mutation (needsUpdate increments material.version)
  const keyBefore = sorter.getCachedKey(opaqueA, 0);
  opaqueA.transparent = true;
  opaqueA.needsUpdate = true;
  const keyAfter = sorter.getCachedKey(opaqueA, 0);
  assert.equal(keyBefore.category, 'opaque');
  assert.equal(keyAfter.category, 'transparent');
});

// =============================================================================
// A5-FRE-18: Shadow Caster Culling
// =============================================================================
test('A5-FRE-18: ShadowCasterCuller culls distant casters, preserves off-camera casters projecting into shadow frustum & alpha-masked foliage shadows', () => {
  const culler = new ShadowCasterCuller({ conservativeMarginM: 1.0 });

  const mainCam = makePerspectiveCamera([0, 2, 0], [0, 2, -40], 60, 0.5, 120);
  const mainPlanes = extractFrustumPlanesFromCamera(mainCam);

  const lightCam = new THREE.OrthographicCamera(-40, 40, 40, -40, 1, 180);
  lightCam.position.set(40, 50, -20);
  lightCam.lookAt(0, 0, -20);
  lightCam.updateMatrixWorld(true);
  lightCam.updateProjectionMatrix();
  const lightDir = new THREE.Vector3(-40, -50, 0).normalize();

  const extruded = extrudeCasterShadowVolumeAabb(
    { minX: 10, minY: 0, minZ: -22, maxX: 12, maxY: 12, maxZ: -18 },
    lightDir,
    30,
  );
  assert.ok(extruded.minX < 10 && extruded.minY < 0);

  const offCamTree = makeBoxMesh('off_cam_tree', [28, 8, -10], [3, 16, 3]);
  offCamTree.castShadow = true;

  const alphaMat = new THREE.MeshStandardMaterial({ color: 0x225522, alphaTest: 0.45 });
  const alphaBush = makeBoxMesh('alpha_bush', [2, 2, -20], [3, 4, 3], alphaMat);
  alphaBush.castShadow = true;

  const farCaster = makeBoxMesh('far_caster', [0, 2, -500], [2, 2, 2]);
  farCaster.castShadow = true;

  const nonCaster = makeBoxMesh('non_caster', [0, 2, -20]);
  nonCaster.castShadow = false;

  const pass = culler.applyShadowPassCulling(
    {
      lightCamera: lightCam,
      lightDirection: lightDir,
      maxShadowProjectionLengthM: 45,
      mainCameraPlanes: mainPlanes,
    },
    [offCamTree, alphaBush, farCaster, nonCaster],
  );
  try {
    assert.equal(offCamTree.castShadow, true, 'Off-camera caster projecting shadow onto visible road MUST be preserved');
    assert.equal(alphaBush.castShadow, true, 'Alpha-masked vegetation shadow cutout preserved');
    assert.equal(farCaster.castShadow, false, 'Distant out-of-frustum caster culled');
    assert.equal(pass.stats.culledCasters, 1);
    assert.ok(pass.stats.offCameraCastersPreserved >= 1);
    assert.equal(pass.stats.alphaMaskedCastersKept, 1);
  } finally {
    pass.restore();
  }
  assert.equal(farCaster.castShadow, true, 'Original castShadow restored after shadow pass');
});

// =============================================================================
// A5-FRE-23: Incremental GPU Upload & TextureStreamer -> Material Readiness
// =============================================================================
test('A5-FRE-23: IncrementalGpuUploadScheduler enforces gpu_ready separation, bounded frame budgets, priority, dedup, indivisible logging, context restore & AssetManager material wiring', async () => {
  const ledger = makeLedger();
  const famf = new FamfGovernor({ hardwareProfile: 'baseline_low' });
  const uploadedKeys: string[] = [];

  const scheduler = new IncrementalGpuUploadScheduler({
    ledger,
    famf,
    hardwareProfile: 'baseline_low',
    customAdapter: {
      upload: (req: GpuUploadRequest) => {
        uploadedKeys.push(req.resourceKey);
      },
    },
  });

  const pSpec = scheduler.enqueueUpload({
    resourceKey: 'tex:speculative_1',
    kind: 'texture',
    priority: 'speculative',
    estimatedGpuBytes: 256 * 1024,
  });
  const pReq = scheduler.enqueueUpload({
    resourceKey: 'tex:required_1',
    kind: 'texture',
    priority: 'required',
    estimatedGpuBytes: 256 * 1024,
  });
  const pReqDup = scheduler.enqueueUpload({
    resourceKey: 'tex:required_1',
    kind: 'texture',
    priority: 'required',
    estimatedGpuBytes: 256 * 1024,
  });

  assert.equal(scheduler.getResourceState('tex:required_1'), 'gpu_queued');
  assert.equal(scheduler.isGpuReady('tex:required_1'), false);

  const slice1 = scheduler.processFrameSlice({ maxOpsPerFrame: 1, maxBytesPerFrame: 1024 * 1024 });
  assert.equal(slice1.uploadedOps, 1);
  assert.deepEqual(uploadedKeys, ['tex:required_1']);
  const [r1, r1Dup] = await Promise.all([pReq, pReqDup]);
  assert.equal(r1.state, 'gpu_ready');
  assert.equal(r1Dup.state, 'gpu_ready');
  assert.equal(r1Dup.deduplicated, true);
  assert.equal(scheduler.isGpuReady('tex:required_1'), true);
  assert.equal(scheduler.isGpuReady('tex:speculative_1'), false);

  const slice2 = scheduler.processFrameSlice({ maxOpsPerFrame: 1, maxBytesPerFrame: 1024 * 1024 });
  assert.equal(slice2.uploadedOps, 1);
  assert.equal((await pSpec).state, 'gpu_ready');

  const pHuge = scheduler.enqueueUpload({
    resourceKey: 'tex:ultimate_4k',
    kind: 'texture',
    priority: 'required',
    estimatedGpuBytes: 16 * 1024 * 1024,
    indivisible: true,
  });
  const sliceHuge = scheduler.processFrameSlice({ maxOpsPerFrame: 1, maxBytesPerFrame: 2 * 1024 * 1024 });
  assert.equal(sliceHuge.indivisibleAdmitted, 1);
  assert.equal((await pHuge).state, 'gpu_ready');
  assert.equal(scheduler.getDiagnostics().indivisibleLargeUploads, 1);

  scheduler.handleContextLost();
  assert.equal(scheduler.getResourceState('tex:ultimate_4k'), 'context_lost');
  const requeued = scheduler.handleContextRestored();
  assert.equal(requeued, 3);
  scheduler.processFrameSlice({ maxOpsPerFrame: 10, maxBytesPerFrame: 64 * 1024 * 1024 });
  assert.equal(scheduler.isGpuReady('tex:ultimate_4k'), true);

  // AssetManager.acquireMaterialTexture connects TextureStreamer (FRE-42) -> GpuUploadScheduler (FRE-23) -> Material
  const assetMgr = new AssetManager();
  assetMgr.textureStreamer.registerDescriptor({
    assetId: 'road_wet_albedo',
    mapScope: ['journey'],
    shared: true,
    role: 'baseColor',
    colorSpace: 'srgb',
    samplerKey: 'repeat_aniso',
    approvalState: 'approved',
    presets: {
      medium: {
        payloadSha256: 'sha256_road_wet_med_v1',
        relativePath: 'assets/textures/road_wet_med.png',
        format: 'png',
        width: 512,
        height: 512,
        compressedBytes: 64 * 1024,
        decodedCpuBytes: 128 * 1024,
        transcoderScratchBytes: 32 * 1024,
        gpuMipChainBytes: 512 * 1024,
        representationClass: 'runtimeDerivative',
        lossyApplied: true,
      },
    },
  });
  const roadMat = new THREE.MeshStandardMaterial({ color: 0x222222 });
  const acquired = await assetMgr.acquireMaterialTexture({
    mapId: 'journey',
    assetId: 'road_wet_albedo',
    material: roadMat,
    slot: 'map',
    priority: 'required',
    processImmediateSlice: true,
  });
  assert.equal(acquired.ok, true);
  assert.ok(roadMat.map instanceof THREE.Texture, 'Material slot bound after GPU upload readiness');
  acquired.lease?.release();
  assetMgr.dispose();
});

// =============================================================================
// A5-A4-COMPAT: SceneTransactionManager stale rollback race fix regression test
// =============================================================================
test('A5-A4-COMPAT: SceneTransactionManager ignores stale rollback after newer transaction commits', async () => {
  const assetMgr = new AssetManager();
  let releaseStaleRestore: (() => void) | null = null;
  let committedMap = 'journey';
  let committedPreset = 'medium';

  // Occupy 70% of budget as outgoing scene so tx1 cannot hold simultaneous overlap and enters controlled_unload_with_checkpoint
  const limits = assetMgr.memoryBudget.ledger.getSnapshot().limits;
  const heavyBytes = Math.floor(limits.gpu * 0.7);
  assetMgr.memoryBudget.ledger.recordResidentEntry('outgoing:scene:heavy', {
    cpu: heavyBytes,
    gpu: heavyBytes,
  });

  const mgr = new SceneTransactionManager(
    assetMgr,
    {
      captureRollbackSnapshot: (generation) => ({
        snapshotId: `snap_${generation}`,
        capturedAtMs: Date.now(),
        transactionGeneration: generation,
        mapId: committedMap,
        cellId: 'chunk_0',
        state: 'JOURNEY',
        committedPreset: committedPreset as 'medium' | 'high' | 'ultimate',
        worldSeed: 'a5-test-seed',
        routeS: 120,
        maxRouteS: 120,
        tripM: 120,
        mileIndex: 0,
        fuelL: 48,
        elapsedActiveS: 30,
        audioEventCursor: 0,
        triggeredEventIds: [],
        completedMandatoryIds: [],
        vehiclePose: {
          x: 0,
          y: 0,
          z: -120,
          yaw: 0,
          lateralOffsetM: 0,
          forwardSpeedMps: 0,
        },
        activeAssetLeaseKeys: [],
      }),
      planScene: ({ toMapId, targetPreset }) => ({
        mapId: toMapId,
        targetPreset,
        items: [
          {
            itemId: toMapId === 'cabin' ? 'fail_in_tx1' : 'ok_in_tx2',
            assetId: toMapId === 'cabin' ? 'fail_in_tx1' : 'ok_in_tx2',
            required: true,
            byteLength: 2048,
            cpuPeakBytes: 1024,
            gpuPeakBytes: 1024,
          },
        ],
        tempProcessingCpuBytes: 1024,
        tempProcessingGpuBytes: 1024,
        oldSceneResidentCpuBytes: toMapId === 'cabin' ? heavyBytes : 2048,
        oldSceneResidentGpuBytes: toMapId === 'cabin' ? heavyBytes : 2048,
        newSceneResidentCpuBytes: toMapId === 'cabin' ? heavyBytes : 2048,
        newSceneResidentGpuBytes: toMapId === 'cabin' ? heavyBytes : 2048,
      }),
      loadPlannedItem: async ({ item }) => {
        if (item.itemId === 'fail_in_tx1') {
          throw new Error('simulated_tx1_failure');
        }
        return { loadedBytes: 2048, resourceKey: `res:${item.itemId}` };
      },
      unloadOutgoingScene: async () => {
        assetMgr.memoryBudget.ledger.releaseResident('outgoing:scene:heavy');
      },
      commitScene: async ({ mapId, preset }) => {
        committedMap = mapId;
        committedPreset = preset;
      },
      restoreCommittedScene: async () => {
        await new Promise<void>((resolve) => {
          releaseStaleRestore = resolve;
        });
      },
    },
    { mapId: 'journey', preset: 'medium' },
  );

  // Start Tx1 which unloads outgoing scene, fails during load, and pauses inside await restoreCommittedScene()
  const tx1Promise = mgr.beginTransaction({
    kind: 'map_transition',
    toMapId: 'cabin',
    requestedPreset: 'high',
  });

  await new Promise((r) => setTimeout(r, 15));
  assert.ok(releaseStaleRestore !== null, 'Tx1 entered rollback restore');

  // While Tx1 is mid-rollback, user starts Tx2 (to ultimate on ending_altar) which succeeds!
  const tx2Result = await mgr.beginTransaction({
    kind: 'map_transition',
    toMapId: 'ending_altar',
    requestedPreset: 'ultimate',
  });
  assert.equal(tx2Result.ok, true);
  assert.equal(mgr.getCommittedMapId(), 'ending_altar');
  assert.equal(mgr.getCommittedPreset(), 'ultimate');

  // Now resolve Tx1's stale restoreCommittedScene -> MUST NOT clobber Tx2's committed state!
  (releaseStaleRestore as () => void)();
  const tx1Result = await tx1Promise;
  assert.equal(tx1Result.ok, false);
  assert.equal(mgr.getCommittedMapId(), 'ending_altar', 'Stale rollback did NOT clobber newer committed map');
  assert.equal(mgr.getCommittedPreset(), 'ultimate', 'Stale rollback did NOT clobber newer committed preset');
  assert.equal(committedMap, 'ending_altar');
  assert.equal(committedPreset, 'ultimate');
  assetMgr.dispose();
});

// =============================================================================
// A5-INTEGRATION-STREAMER: Real WorldChunkStreamer + A5 systems end-to-end
// =============================================================================
test('A5-INTEGRATION-STREAMER: WorldChunkStreamer populates spatialHash, bvhRegistry, instancingManager & hlodManager and cleans up cleanly on rebase/unload', () => {
  const route = new ProceduralWorldRoute('phase10-a5-seed-42');
  const lib = new WorldAssetLibrary();
  const assetMgr = new AssetManager();
  const streamer = new WorldChunkStreamer(route, lib, new Map(), 'medium', assetMgr);

  streamer.updateStreaming(250, true);
  const diagBefore = streamer.getDiagnostics();
  assert.ok(diagBefore.activeChunkCount >= 4);
  assert.ok(diagBefore.spatialHash && diagBefore.spatialHash.entryCount > 0, 'SpatialHash populated from real chunks');
  assert.ok(diagBefore.bvh && diagBefore.bvh.activeTreeCount >= 4, 'Chunk BVHs built for active chunks');
  assert.ok(diagBefore.instancing && diagBefore.instancing.clusterCount > 0, 'Instancing manager tracks chunk instanced clusters');
  assert.ok(diagBefore.hlod && diagBefore.hlod.registeredClusterCount > 0, 'HLOD clusters registered for chunks');

  const targets = streamer.getOptimizationTargets();
  assert.ok(targets.renderables.length > 0);
  assert.ok(targets.shadowCasters.length > 0);

  const entriesBeforeRebase = diagBefore.spatialHash!.entryCount;
  const rebased = streamer.syncRenderOrigin(800, 0, -800, true);
  assert.equal(rebased, true);
  assert.equal(streamer.getDiagnostics().spatialHash!.entryCount, entriesBeforeRebase);

  streamer.setGraphicsQuality('ultimate');
  assert.equal(streamer.getDiagnostics().hlod!.hlodAllowedForPreset, false);
  assert.equal(streamer.getDiagnostics().hlod!.ultimateHlodRequests, 0);

  streamer.clearAllChunks();
  const diagCleared = streamer.getDiagnostics();
  assert.equal(diagCleared.spatialHash!.entryCount, 0);
  assert.equal(diagCleared.bvh!.activeTreeCount, 0);
  assert.equal(diagCleared.instancing!.clusterCount, 0);
  assert.equal(diagCleared.hlod!.registeredClusterCount, 0);

  lib.dispose();
  assetMgr.dispose();
});

// =============================================================================
// A5-BENCHMARK-OFF-VS-ON: Deterministic Synthetic Benchmark Suite (Section 20)
// =============================================================================
test('A5-BENCHMARK-OFF-VS-ON: Deterministic synthetic comparison measures draw calls, switches, visibility & CPU prep time OFF vs ON', () => {
  const pineGeo = new THREE.ConeGeometry(1.4, 7, 6);
  pineGeo.computeBoundingBox();
  const postGeo = new THREE.BoxGeometry(0.3, 1.4, 0.3);
  postGeo.computeBoundingBox();

  const pineMat = new THREE.MeshStandardMaterial({ color: 0x1d3b1d });
  const postMat = new THREE.MeshStandardMaterial({ color: 0x6b5b4b });
  const rockMat = new THREE.MeshStandardMaterial({ color: 0x4b4e54 });
  const foliageMat = new THREE.MeshStandardMaterial({ color: 0x2a522a, alphaTest: 0.45 });
  const glassMat = new THREE.MeshStandardMaterial({ color: 0x77aacc, transparent: true, opacity: 0.4 });

  const mainCam = makePerspectiveCamera([0, 2, 0], [0, 2, -60], 60, 0.5, 220);
  const rearCam = makePerspectiveCamera([0, 1.6, 0], [0, 1.6, 60], 55, 0.5, 150);
  const lightCam = new THREE.OrthographicCamera(-50, 50, 50, -50, 1, 200);
  lightCam.position.set(45, 55, -35);
  lightCam.lookAt(0, 0, -35);
  lightCam.updateMatrixWorld(true);
  lightCam.updateProjectionMatrix();
  const lightDir = new THREE.Vector3(-45, -55, 0).normalize();

  const offObjects: THREE.Mesh[] = [];
  const instCandidates: InstancingCandidate[] = [];
  const batchCandidates: StaticBatchCandidate[] = [];
  const occluders: OccluderDescriptor[] = [];
  const occCandidates: OcclusionCandidateDescriptor[] = [];
  const shadowCasters: THREE.Mesh[] = [];

  for (let i = 0; i < 360; i++) {
    const side = i % 2 === 0 ? -1 : 1;
    const x = side * (10 + (i % 9) * 3.5);
    const z = i < 180 ? -(8 + i * 1.4) : 15 + (i - 180) * 1.8;
    const mesh = makeBoxMesh(`pine_${i}`, [x, 3.5, z], [2.4, 7, 2.4], pineMat);
    mesh.castShadow = true;
    offObjects.push(mesh);
    shadowCasters.push(mesh);
    instCandidates.push({
      placementId: `pine_${i}`,
      mapId: 'bench',
      cellId: `cell_${Math.floor(i / 60)}`,
      assetId: 'pine_std',
      preset: 'medium',
      lodLevel: 'LOD0',
      geometry: pineGeo,
      material: pineMat,
      matrix: new THREE.Matrix4().makeTranslation(x, 3.5, z),
      castShadow: true,
      receiveShadow: true,
    });
  }

  for (let i = 0; i < 80; i++) {
    const x = i % 2 === 0 ? -5.5 : 5.5;
    const z = -(5 + i * 2.5);
    const mesh = makeBoxMesh(`post_${i}`, [x, 0.7, z], [0.3, 1.4, 0.3], postMat);
    mesh.castShadow = true;
    offObjects.push(mesh);
    shadowCasters.push(mesh);
    batchCandidates.push({
      id: `post_${i}`,
      mapId: 'bench',
      cellId: `cell_${Math.floor(i / 20)}`,
      preset: 'medium',
      geometry: postGeo,
      material: postMat,
      matrix: new THREE.Matrix4().makeTranslation(x, 0.7, z),
      isStatic: true,
      castShadow: true,
      receiveShadow: true,
    });
  }

  for (let w = 0; w < 6; w++) {
    const zWall = -(24 + w * 22);
    const xWall = w % 2 === 0 ? -10 : 10;
    const bounds: SpatialAabb = {
      minX: xWall - 12,
      minY: -2,
      minZ: zWall - 2,
      maxX: xWall + 12,
      maxY: 14,
      maxZ: zWall + 2,
    };
    occluders.push({ id: `cliff_${w}`, bounds, isOpaqueStaticOccluder: true });
    for (let h = 0; h < 8; h++) {
      const rx = xWall + (h - 3.5) * 1.2;
      const rz = zWall - 14 - (h % 3) * 3;
      const rock = makeBoxMesh(`hidden_rock_${w}_${h}`, [rx, 2, rz], [1.5, 1.5, 1.5], rockMat);
      offObjects.push(rock);
      occCandidates.push({
        id: rock.name,
        bounds: { minX: rx - 0.75, minY: 1.25, minZ: rz - 0.75, maxX: rx + 0.75, maxY: 2.75, maxZ: rz + 0.75 },
        object3d: rock,
      });
    }
  }

  for (let i = 0; i < 60; i++) {
    const shrub = makeBoxMesh(`shrub_${i}`, [(i % 2 === 0 ? -7 : 7), 1, -(10 + i * 3)], [2, 2, 2], foliageMat);
    shrub.castShadow = true;
    offObjects.push(shrub);
    shadowCasters.push(shrub);
  }
  for (let i = 0; i < 12; i++) {
    const offTree = makeBoxMesh(`off_cam_shadow_${i}`, [26 + (i % 3) * 3, 7, -(15 + i * 4)], [3, 14, 3], pineMat);
    offTree.castShadow = true;
    offObjects.push(offTree);
    shadowCasters.push(offTree);
  }
  for (let i = 0; i < 20; i++) {
    const rearObj = makeBoxMesh(`rear_mirror_${i}`, [(i % 5 - 2) * 3, 1.5, 20 + i * 3], [2, 2, 2], rockMat);
    offObjects.push(rearObj);
  }

  const instMgr = new GpuInstancingManager();
  const instBuilt = instMgr.buildClustersForCell(instCandidates);
  const batchMgr = new StaticBatchingManager();
  const batchBuilt = batchMgr.buildStaticBatches(batchCandidates);

  const frustumCuller = new ConservativeFrustumCuller();
  const occlusionCuller = new ConservativeOcclusionCuller();
  const shadowCuller = new ShadowCasterCuller();
  const materialSorter = new SafeMaterialSorter();

  const remainingObjects = offObjects.slice(360 + 80);
  const onObjects: THREE.Object3D[] = [
    ...instBuilt.clusters.map((c) => c.mesh),
    ...batchBuilt.batches.map((b) => b.mesh),
    ...remainingObjects,
  ];

  const sortItems: SortableRenderItem[] = [];
  const mats = [pineMat, postMat, rockMat, foliageMat, glassMat];
  for (let i = 0; i < 180; i++) {
    const m = mats[i % mats.length];
    sortItems.push({
      id: i + 1,
      renderOrder: 0,
      groupOrder: 0,
      material: m,
      geometryId: (i % 5) + 1,
      programId: (i % 5) + 100,
      z: 5 + ((i * 19) % 140),
    });
  }

  const offTimes: number[] = [];
  const onTimes: number[] = [];
  let onVisibleMain = 0;
  let onVisibleRear = 0;
  let onOccluded = 0;
  let onShadowKept = 0;
  const offShadowKept = shadowCasters.length;
  let onOffCamShadowsPreserved = 0;
  let sortReport = materialSorter.sortAndMeasure(sortItems).report;

  for (let iter = 0; iter < 25; iter++) {
    const tOff0 = performance.now();
    frustumCuller.setEnabled(false);
    const fOff = frustumCuller.applyPassCulling('main', mainCam, offObjects);
    fOff.restore();
    offTimes.push(performance.now() - tOff0);

    const tOn0 = performance.now();
    frustumCuller.setEnabled(true);
    const fOn = frustumCuller.applyPassCulling('main', mainCam, onObjects);
    const oOn = occlusionCuller.applyPassOcclusion('main', mainCam, occluders, occCandidates);
    onVisibleMain = fOn.visibleObjects.length - oOn.result.occludedIds.length;
    onOccluded = oOn.result.occludedIds.length;
    oOn.restore();
    fOn.restore();

    const rOn = frustumCuller.applyPassCulling('mirror_interior', rearCam, onObjects);
    onVisibleRear = rOn.visibleObjects.length;
    rOn.restore();

    const sOn = shadowCuller.applyShadowPassCulling(
      {
        lightCamera: lightCam,
        lightDirection: lightDir,
        maxShadowProjectionLengthM: 50,
        mainCameraPlanes: extractFrustumPlanesFromCamera(mainCam),
      },
      shadowCasters,
    );
    onShadowKept = sOn.stats.keptCasters;
    onOffCamShadowsPreserved = sOn.stats.offCameraCastersPreserved;
    sOn.restore();

    sortReport = materialSorter.sortAndMeasure(sortItems).report;
    onTimes.push(performance.now() - tOn0);
  }

  const offTiming = medianAndP95(offTimes);
  const onTiming = medianAndP95(onTimes);

  const summary = {
    offMainDrawCalls: offObjects.length,
    onMainDrawCalls: onVisibleMain,
    drawCallReductionPct: Number((((offObjects.length - onVisibleMain) / offObjects.length) * 100).toFixed(1)),
    instancingDrawCallsSaved: instMgr.getDiagnostics().drawCallsSaved,
    staticBatchingDrawCallsSaved: batchMgr.getDiagnostics().drawCallsSaved,
    occludedStaticCandidates: onOccluded,
    rearMirrorVisibleDrawCalls: onVisibleRear,
    offShadowCasters: offShadowKept,
    onShadowCasters: onShadowKept,
    shadowCasterReductionPct: Number((((offShadowKept - onShadowKept) / offShadowKept) * 100).toFixed(1)),
    offCameraShadowCastersPreserved: onOffCamShadowsPreserved,
    materialSwitchesBefore: sortReport.materialSwitchesBefore,
    materialSwitchesAfter: sortReport.materialSwitchesAfter,
    programSwitchesBefore: sortReport.programSwitchesBefore,
    programSwitchesAfter: sortReport.programSwitchesAfter,
    offCpuPrepMs: offTiming,
    onCpuPrepMs: onTiming,
    instancingBufferBytes: instMgr.getDiagnostics().estimatedInstanceBufferBytes,
    staticBatchBufferBytes: batchMgr.getDiagnostics().estimatedMergedBytes,
  };

  console.log('[A5_SYNTHETIC_BENCHMARK]', JSON.stringify(summary));

  assert.ok(summary.onMainDrawCalls < summary.offMainDrawCalls * 0.35, 'Significant draw-call reduction');
  assert.ok(summary.occludedStaticCandidates > 0, 'Conservative occlusion culled hidden static rocks');
  assert.ok(summary.rearMirrorVisibleDrawCalls >= 20, 'Rear mirror pass preserves mirror-only rear objects');
  assert.ok(summary.onShadowCasters < summary.offShadowCasters, 'Shadow caster culling reduced shadow work');
  assert.ok(summary.offCameraShadowCastersPreserved > 0, 'Off-camera shadow casters preserved');
  assert.ok(summary.materialSwitchesAfter < summary.materialSwitchesBefore, 'Material switches reduced');
  assert.equal(sortReport.renderOrderViolations, 0);
  assert.equal(sortReport.transparentDepthViolations, 0);

  instMgr.clearAll();
  batchMgr.clearAll();
});
