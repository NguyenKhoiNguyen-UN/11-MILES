import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import * as THREE from 'three';
import { ASSET_MANIFEST } from '../assets/manifest';
import {
  CANONICAL_ELEVEN_MILES_METERS,
  CANONICAL_TOTAL_JOURNEY_METERS,
} from '../core/constants';
import { resolveDebugToolsPolicy } from '../core/debugGate';
import { EventBus, StoryEventLedger } from '../core/eventBus';
import { RandomStreams } from '../core/prng';
import { AdaptiveResolutionController } from '../rendering/adaptiveResolution';
import {
  getGraphicsPresetSpec,
  resolveAssetUrl,
} from '../rendering/graphicsPresets';
import {
  computeOnePercentLowFps,
  computeSortedPercentile,
  PerformanceBenchmarkRecorder,
  WebGL2GpuTimer,
} from '../rendering/performanceBenchmark';
import {
  computeExteriorMirrorPlanarBasis,
  evaluateMirrorVisibilityFromDriver,
  getMirrorCameraSpec,
  MirrorUpdateScheduler,
  VehicleMirrorSystem,
} from '../rendering/vehicleMirrorSystem';
import {
  CANONICAL_ENDING_EVENT_ID,
  EndingDirector,
} from '../story/endingDirector';
import { StoryDirector } from '../story/storyDirector';
import { sharedVolvoAssetCache } from '../vehicle/sharedVolvoAsset';
import { VehicleAssetAdapter } from '../vehicle/vehicleAssetAdapter';
import {
  createVehiclePhysicsState,
  stepVehiclePhysics,
} from '../vehicle/vehiclePhysics';
import { VOLVO_240_MAPPING } from '../vehicle/volvoMapping';
import { ProceduralWorldRoute } from '../world/routeGenerator';

const EXPECTED_VOLVO_SHA256 =
  '20fbd9fd11260a981c26b6dd409dcf407e88a630e31a55b22948debaa60caa22';
const EXPECTED_VOLVO_BYTES = 21130228;
const EXPECTED_INTRO_SHA256 =
  'fde5b8bca622377ab2f57be6bd8e01955a6e0b83cec776c7c3e3c84fe636867b';
const EXPECTED_INTRO_BYTES = 445202;

function sha256File(filePath: string): { sha256: string; bytes: number } {
  const buf = fs.readFileSync(filePath);
  const hash = crypto.createHash('sha256').update(buf).digest('hex');
  return { sha256: hash, bytes: buf.byteLength };
}

/**
 * Builds a realistic Volvo240.glb-shaped hierarchy with degenerate (0,0) UVs on
 * BOTH `Mirror_Face_FL` and `Mirror_Face_FR` (matching the real GLB mesh topology).
 */
function buildSyntheticVolvoGlbScene(): {
  scene: THREE.Group;
  sharedTex: THREE.DataTexture;
  leftMirrorGeo: THREE.BufferGeometry;
  rightMirrorGeo: THREE.BufferGeometry;
} {
  const root = new THREE.Group();
  root.name = 'Scene';

  const sharedTex = new THREE.DataTexture(new Uint8Array([120, 130, 140, 255]), 1, 1);
  sharedTex.needsUpdate = true;

  const bodyMat = new THREE.MeshStandardMaterial({
    color: 0x3b4956,
    map: sharedTex,
    roughness: 0.35,
    metalness: 0.25,
  });

  // Main body hull (~4.78m long, ~1.71m wide, ~1.43m tall, +Z forward)
  const chassis = new THREE.Mesh(new THREE.BoxGeometry(1.71, 1.18, 4.78), bodyMat);
  chassis.name = 'Chassis_Body';
  chassis.position.set(0, 0.84, 0);
  root.add(chassis);

  // Wheel hubs at bottom so normalizeGlbSceneToGround places vehicle cleanly at y=0
  const wheelGeo = new THREE.CylinderGeometry(0.32, 0.32, 0.2, 12);
  wheelGeo.rotateZ(Math.PI / 2);
  for (const [name, x, z] of [
    ['Wheel_FL', 0.72, 1.38],
    ['Wheel_FR', -0.72, 1.38],
    ['Wheel_RL', 0.72, -1.32],
    ['Wheel_RR', -0.72, -1.32],
  ] as const) {
    const w = new THREE.Mesh(wheelGeo, bodyMat);
    w.name = name;
    w.position.set(x, 0.32, z);
    root.add(w);
  }

  // Helper creating mirror face geometry with degenerate (0,0) UVs matching real Volvo240.glb
  const makeDegenerateMirrorGeo = (): THREE.BufferGeometry => {
    const g = new THREE.PlaneGeometry(0.14, 0.08, 2, 2);
    const uv = g.attributes.uv;
    for (let i = 0; i < uv.count; i++) {
      uv.setXY(i, 0, 0);
    }
    return g;
  };

  const doorFL = new THREE.Group();
  doorFL.name = 'Door_FL';
  const leftMirrorGeo = makeDegenerateMirrorGeo();
  const mirrorFL = new THREE.Mesh(
    leftMirrorGeo,
    new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.1, metalness: 0.9 }),
  );
  mirrorFL.name = VOLVO_240_MAPPING.nodes.mirrors.leftFace;
  mirrorFL.position.set(0.802, 1.028, 0.506);
  mirrorFL.rotation.y = Math.PI + 0.58;
  doorFL.add(mirrorFL);
  root.add(doorFL);

  const doorFR = new THREE.Group();
  doorFR.name = 'Door_FR';
  const rightMirrorGeo = makeDegenerateMirrorGeo();
  const mirrorFR = new THREE.Mesh(
    rightMirrorGeo,
    new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.1, metalness: 0.9 }),
  );
  mirrorFR.name = VOLVO_240_MAPPING.nodes.mirrors.rightFace;
  mirrorFR.position.set(-0.802, 1.028, 0.506);
  mirrorFR.rotation.y = Math.PI - 0.58;
  doorFR.add(mirrorFR);
  root.add(doorFR);

  return { scene: root, sharedTex, leftMirrorGeo, rightMirrorGeo };
}

test('Phase 09 Protected Assets: Volvo240.glb and flux-intro.mp4 are byte-identical to baseline SHA-256', () => {
  const volvoPath = path.resolve(process.cwd(), 'public/assets/model/Volvo240.glb');
  const introPath = path.resolve(process.cwd(), 'public/assets/flux-intro.mp4');

  const volvo = sha256File(volvoPath);
  const intro = sha256File(introPath);

  assert.equal(volvo.bytes, EXPECTED_VOLVO_BYTES);
  assert.equal(volvo.sha256, EXPECTED_VOLVO_SHA256);
  assert.equal(intro.bytes, EXPECTED_INTRO_BYTES);
  assert.equal(intro.sha256, EXPECTED_INTRO_SHA256);

  const volvoManifest = ASSET_MANIFEST.find((a) => a.id === 'volvo_240_phase03');
  const introManifest = ASSET_MANIFEST.find((a) => a.id === 'flux_intro_video');
  assert.ok(volvoManifest, 'Manifest must register volvo_240_phase03');
  assert.ok(introManifest, 'Manifest must register flux_intro_video');
  assert.equal(volvoManifest.sha256, EXPECTED_VOLVO_SHA256);
  assert.equal(introManifest.sha256, EXPECTED_INTRO_SHA256);
});

test('Phase 09 Addendum §2: Legacy composite sedan removed from PrepScene3D and replaced with authoritative VehicleAssetAdapter', () => {
  const prepSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/world/prepScene3d.ts'),
    'utf8',
  );
  assert.equal(
    prepSource.includes('buildCompositeSedan'),
    false,
    'Legacy buildCompositeSedan prototype must be completely deleted from PrepScene3D',
  );
  assert.equal(
    prepSource.includes('VehicleAssetAdapter'),
    true,
    'PrepScene3D must instantiate authoritative VehicleAssetAdapter',
  );
});

test('Phase 09 Addendum §2: SharedVolvoAssetCache downloads once and shares immutable BufferGeometry & Texture across multiple adapters', async () => {
  sharedVolvoAssetCache.disposeAll();
  let fetchCalls = 0;
  const synthetic = buildSyntheticVolvoGlbScene();

  const mockFetcher = async (_url: string): Promise<THREE.Object3D> => {
    fetchCalls += 1;
    await Promise.resolve();
    return synthetic.scene;
  };

  const journeyAdapter = new VehicleAssetAdapter({ isSoftwareGl: false, enableSpotlights: false });
  const prepAdapter = new VehicleAssetAdapter({ isSoftwareGl: false, enableSpotlights: false });

  // Concurrent loads must deduplicate to a single fetch/parse
  const [r1, r2] = await Promise.all([
    journeyAdapter.load({ url: './assets/model/Volvo240.glb', fetcher: mockFetcher }),
    prepAdapter.load({ url: './assets/model/Volvo240.glb', fetcher: mockFetcher }),
  ]);

  assert.equal(fetchCalls, 1, 'Authoritative Volvo240.glb must download/parse strictly once');
  assert.equal(r1.source, 'supplied_volvo_240_glb');
  assert.equal(r2.source, 'supplied_volvo_240_glb');

  const stats = sharedVolvoAssetCache.getStats();
  assert.equal(stats.networkLoadCount, 1);
  assert.equal(stats.instanceCount, 2);
  assert.ok(stats.sharedGeometryCount > 0);
  assert.ok(stats.sharedTextureCount > 0);

  // Verify shared immutable geometry & texture references with independent material shells
  const left1 = journeyAdapter.getLeftExteriorMirrorMesh();
  const left2 = prepAdapter.getLeftExteriorMirrorMesh();
  const right1 = journeyAdapter.getRightExteriorMirrorMesh();
  const right2 = prepAdapter.getRightExteriorMirrorMesh();
  assert.ok(left1 && left2 && right1 && right2);
  assert.equal(left1.geometry, left2.geometry, 'Left mirror geometry must be shared without duplication');
  assert.equal(right1.geometry, right2.geometry, 'Right mirror geometry must be shared without duplication');
  assert.notEqual(left1.material, left2.material, 'Instance materials must remain independent');

  // Verify independent transforms
  journeyAdapter.root.position.set(10, 0, -25);
  prepAdapter.root.position.set(-2.2, 0, 0.2);
  assert.notEqual(journeyAdapter.root.position.x, prepAdapter.root.position.x);

  journeyAdapter.dispose();
  prepAdapter.dispose();
  sharedVolvoAssetCache.disposeAll();
});

test('Phase 09 Addendum §1: Both Left (Mirror_Face_FL) and Right (Mirror_Face_FR) exterior mirrors bind independently with non-degenerate planar UV basis', async () => {
  sharedVolvoAssetCache.disposeAll();
  const synthetic = buildSyntheticVolvoGlbScene();
  const adapter = new VehicleAssetAdapter({ isSoftwareGl: false, enableSpotlights: false });
  await adapter.load({
    url: './assets/model/Volvo240.glb',
    fetcher: async () => synthetic.scene,
  });

  const leftMesh = adapter.getLeftExteriorMirrorMesh();
  const rightMesh = adapter.getRightExteriorMirrorMesh();
  const interiorMesh = adapter.getInteriorMirrorMesh();

  assert.ok(leftMesh, 'Mirror_Face_FL must be bound');
  assert.ok(rightMesh, 'Mirror_Face_FR must be bound');
  assert.ok(interiorMesh, 'Interior rearview mirror glass must be bound');
  assert.equal(leftMesh.name, 'Mirror_Face_FL');
  assert.equal(rightMesh.name, 'Mirror_Face_FR');
  assert.notEqual(leftMesh, rightMesh);
  assert.notEqual(leftMesh.material, rightMesh.material);

  // Verify planar basis resolves degenerate (0,0) UVs cleanly into non-zero spans
  const basisL = computeExteriorMirrorPlanarBasis(leftMesh, adapter.root);
  const basisR = computeExteriorMirrorPlanarBasis(rightMesh, adapter.root);
  assert.ok(basisL.uMax - basisL.uMin > 0.05, 'Left mirror planar U span must be non-degenerate');
  assert.ok(basisL.vMax - basisL.vMin > 0.04, 'Left mirror planar V span must be non-degenerate');
  assert.ok(basisR.uMax - basisR.uMin > 0.05, 'Right mirror planar U span must be non-degenerate');
  assert.ok(basisR.vMax - basisR.vMin > 0.04, 'Right mirror planar V span must be non-degenerate');

  // Verify independent camera orientations (rearward -Z, distinct outward lateral angles)
  const specL = getMirrorCameraSpec('leftExterior');
  const specR = getMirrorCameraSpec('rightExterior');
  const specI = getMirrorCameraSpec('interior');

  assert.ok(specL.localLookDir.z < -0.9, 'Left mirror must look rearward (-Z)');
  assert.ok(specR.localLookDir.z < -0.9, 'Right mirror must look rearward (-Z)');
  assert.ok(specI.localLookDir.z < -0.95, 'Interior mirror must look rearward (-Z)');
  assert.ok(specL.localLookDir.x > 0.1, 'Left mirror must splay outward toward +X (left shoulder)');
  assert.ok(specR.localLookDir.x < -0.1, 'Right mirror must splay outward toward -X (right shoulder)');
  assert.notEqual(specL.yawOffsetDeg, specR.yawOffsetDeg);

  // Verify world-origin rebasing & vehicle motion invariance for BOTH exterior mirrors
  const mirrorSys = new VehicleMirrorSystem({ isSoftwareGl: false });
  mirrorSys.bindMeshes(
    { interior: interiorMesh, leftExterior: leftMesh, rightExterior: rightMesh },
    adapter.root,
  );

  adapter.root.position.set(120, 3.5, -480);
  adapter.root.rotation.set(0.03, 0.72, -0.02);
  adapter.root.updateMatrixWorld(true);

  mirrorSys.syncMirrorCameraPose('leftExterior', adapter.root);
  mirrorSys.syncMirrorCameraPose('rightExterior', adapter.root);
  const posL1 = mirrorSys.getCamera('leftExterior').position.clone();
  const quatL1 = mirrorSys.getCamera('leftExterior').quaternion.clone();
  const posR1 = mirrorSys.getCamera('rightExterior').position.clone();
  const quatR1 = mirrorSys.getCamera('rightExterior').quaternion.clone();

  // Rebase world origin by (-5000, 0, -5000)
  const rebase = new THREE.Vector3(-5000, 0, -5000);
  adapter.root.position.add(rebase);
  adapter.root.updateMatrixWorld(true);

  mirrorSys.syncMirrorCameraPose('leftExterior', adapter.root);
  mirrorSys.syncMirrorCameraPose('rightExterior', adapter.root);
  const posL2 = mirrorSys.getCamera('leftExterior').position.clone();
  const quatL2 = mirrorSys.getCamera('leftExterior').quaternion.clone();
  const posR2 = mirrorSys.getCamera('rightExterior').position.clone();
  const quatR2 = mirrorSys.getCamera('rightExterior').quaternion.clone();

  assert.ok(posL2.clone().sub(posL1).distanceTo(rebase) < 1e-4);
  assert.ok(posR2.clone().sub(posR1).distanceTo(rebase) < 1e-4);
  assert.ok(Math.abs(quatL1.dot(quatL2)) > 0.999999);
  assert.ok(Math.abs(quatR1.dot(quatR2)) > 0.999999);

  mirrorSys.dispose();
  adapter.dispose();
  sharedVolvoAssetCache.disposeAll();
});

test('Phase 09 Addendum §1: Mirror presets scale Low/Med/High, stagger <= 1 pass/frame, gate by driver look, and prevent recursive reflections', async () => {
  const low = getGraphicsPresetSpec('low');
  const med = getGraphicsPresetSpec('medium');
  const high = getGraphicsPresetSpec('high');

  assert.equal(low.exteriorMirrorEnabled, true);
  assert.equal(low.exteriorMirrorWidth, 128);
  assert.equal(low.exteriorMirrorHeight, 64);
  assert.equal(low.exteriorMirrorHz, 8);

  assert.equal(med.exteriorMirrorWidth, 256);
  assert.equal(med.exteriorMirrorHeight, 128);
  assert.equal(med.exteriorMirrorHz, 15);

  assert.equal(high.exteriorMirrorWidth, 512);
  assert.equal(high.exteriorMirrorHeight, 256);
  assert.equal(high.exteriorMirrorHz, 24);

  // Visibility gating when driver turns left vs right
  const visLeft = evaluateMirrorVisibilityFromDriver(0.55, 64, 16 / 9);
  const visRight = evaluateMirrorVisibilityFromDriver(-0.85, 64, 16 / 9);
  assert.equal(visLeft.leftExterior, true);
  assert.equal(visLeft.rightExterior, false);
  assert.equal(visRight.rightExterior, true);
  assert.equal(visRight.leftExterior, false);

  // Staggered scheduler never selects > 1 mirror per frame
  const scheduler = new MirrorUpdateScheduler();
  scheduler.configure('leftExterior', { enabled: true, targetHz: 24, visible: true });
  scheduler.configure('rightExterior', { enabled: true, targetHz: 24, visible: true });
  scheduler.configure('interior', { enabled: true, targetHz: 24, visible: true });

  const renderedIds = new Set<string>();
  for (let f = 0; f < 18; f++) {
    const due = scheduler.selectDueMirrors(1 / 60, 1);
    assert.ok(due.length <= 1, 'Staggered scheduler must render at most 1 mirror per frame');
    for (const id of due) renderedIds.add(id);
  }
  assert.equal(renderedIds.size, 3, 'All 3 mirrors must receive updates over staggered frames');

  // Verify recursive reflection prevention & shadowMap.autoUpdate suppression during live update
  sharedVolvoAssetCache.disposeAll();
  const synthetic = buildSyntheticVolvoGlbScene();
  const adapter = new VehicleAssetAdapter({ isSoftwareGl: false, enableSpotlights: false });
  await adapter.load({
    url: './assets/model/Volvo240.glb',
    fetcher: async () => synthetic.scene,
  });

  const mirrorSys = new VehicleMirrorSystem({ isSoftwareGl: false });
  const leftM = adapter.getLeftExteriorMirrorMesh()!;
  const rightM = adapter.getRightExteriorMirrorMesh()!;
  const intM = adapter.getInteriorMirrorMesh()!;
  mirrorSys.bindMeshes(
    { interior: intM, leftExterior: leftM, rightExterior: rightM },
    adapter.root,
  );
  const boundTextures = new Map<string, THREE.Texture | null>();
  mirrorSys.configureQuality('medium', (id, tex) => boundTextures.set(id, tex));
  assert.ok(boundTextures.get('leftExterior'), 'Left exterior RT texture must be bound');
  assert.ok(boundTextures.get('rightExterior'), 'Right exterior RT texture must be bound');
  assert.ok(boundTextures.get('interior'), 'Interior RT texture must be bound on Medium');

  let observedHidden = false;
  let observedShadowAuto = true;
  let renderCalls = 0;
  let activeRT: THREE.WebGLRenderTarget | null = null;
  const mockRenderer = {
    shadowMap: { autoUpdate: true },
    getRenderTarget: () => activeRT,
    setRenderTarget: (rt: THREE.WebGLRenderTarget | null) => {
      activeRT = rt;
    },
    render: () => {
      renderCalls += 1;
      observedHidden =
        !leftM.visible && !rightM.visible && !intM.visible && !adapter.visualRoot.visible;
      observedShadowAuto = mockRenderer.shadowMap.autoUpdate;
    },
  } as unknown as THREE.WebGLRenderer;

  const updated = mirrorSys.update({
    renderer: mockRenderer,
    scene: new THREE.Scene(),
    chassisRoot: adapter.root,
    hideDuringPass: [adapter.visualRoot],
    dtS: 0.1,
    driverLookYawRad: 0.2,
    driverFovDeg: 64,
    viewportAspect: 16 / 9,
    maxUpdatesPerFrame: 1,
  });

  assert.equal(updated, 1);
  assert.equal(renderCalls, 1);
  assert.equal(observedHidden, true, 'All 3 mirror meshes and vehicle shell must be hidden during reflection pass');
  assert.equal(observedShadowAuto, false, 'Shadow map autoUpdate must be suppressed inside mirror pass');
  assert.equal(leftM.visible, true);
  assert.equal(rightM.visible, true);
  assert.equal(intM.visible, true);
  assert.equal(adapter.visualRoot.visible, true);
  assert.equal(mockRenderer.shadowMap.autoUpdate, true);
  assert.equal(activeRT, null);

  mirrorSys.dispose();
  adapter.dispose();
  sharedVolvoAssetCache.disposeAll();
});

test('Phase 09 Profiler: PerformanceBenchmarkRecorder computes exact median/P95/P99, 1% low FPS, ring-buffer bounds & JSON/CSV exports', () => {
  const rec = new PerformanceBenchmarkRecorder(100);
  rec.start({
    sceneLabel: 'mile_05',
    qualityPreset: 'medium',
    vhsEnabled: true,
    internalWidth: 1230,
    internalHeight: 691,
    gpuRenderer: 'Intel(R) HD Graphics 620',
  });

  // Push 98 frames at 20 ms (50 FPS) and 2 spike frames at 50.5 ms (so 99th percentile & slowest 1% are both 50.5 ms)
  for (let i = 0; i < 98; i++) {
    rec.recordFrame({
      frameMs: 20,
      simCpuMs: 0.8,
      streamingCpuMs: 0.2,
      renderCpuMs: 4.5,
      gpuMs: null,
      drawCalls: 110,
      triangles: 420000,
      geometries: 180,
      textures: 42,
      activeChunks: 5,
      audioVoices: 8,
      mirrorUpdates: i % 2,
      shadowUpdates: i % 4 === 0 ? 1 : 0,
    });
  }
  for (let s = 0; s < 2; s++) {
    rec.recordFrame({
      frameMs: 50.5,
      simCpuMs: 1.2,
      streamingCpuMs: 3.0,
      renderCpuMs: 8.5,
      gpuMs: null,
      drawCalls: 128,
      triangles: 445000,
      geometries: 181,
      textures: 42,
      activeChunks: 5,
      audioVoices: 8,
      mirrorUpdates: 1,
      shadowUpdates: 1,
    });
  }

  const snap = rec.stop();
  assert.equal(snap.running, false);
  assert.equal(snap.sampleCount, 100);
  assert.equal(snap.medianFrameMs, 20);
  assert.equal(snap.p99FrameMs, 50.5);
  assert.equal(snap.onePercentLowFps, Number((1000 / 50.5).toFixed(1)));
  assert.equal(snap.longFrameCount, 2);
  assert.equal(snap.spikeFrameCount, 2);
  assert.equal(snap.avgGpuMs, null);
  assert.equal(snap.peakDrawCalls, 128);

  // Verify pure percentile & 1% low helpers
  assert.equal(computeSortedPercentile([10, 20, 30, 40], 0.5), 20);
  assert.equal(Number(computeOnePercentLowFps([16, 16, 16, 40]).toFixed(1)), 25.0);

  // JSON & CSV export validation
  const parsed = JSON.parse(rec.exportJson());
  assert.equal(parsed.schema, 'eleven-miles-benchmark-v1');
  assert.equal(parsed.summary.sampleCount, 100);

  const csv = rec.exportCsv();
  const lines = csv.trim().split('\n');
  assert.equal(lines.length, 2);
  assert.ok(lines[0].includes('onePercentLowFps'));
  assert.ok(lines[1].includes('mile_05'));

  rec.reset();
  assert.equal(rec.getSnapshot().sampleCount, 0);
});

test('Phase 09 GPU Timer: WebGL2GpuTimer reports unsupported honestly and discards disjoint samples', () => {
  // 1. Unsupported WebGL context never fabricates CPU time
  const unsupported = new WebGL2GpuTimer(null);
  assert.equal(unsupported.isSupported(), false);
  assert.equal(unsupported.getStatus(), 'unsupported');
  unsupported.beginFrame();
  unsupported.endFrame();
  assert.equal(unsupported.pollResultMs(), null);

  // 2. Mock WebGL2 with EXT_disjoint_timer_query_webgl2 handling disjoint + valid samples
  let disjointFlag = true;
  let queryResultNs = 12_500_000; // 12.5 ms
  const mockExt = { TIME_ELAPSED_EXT: 0x88bf, GPU_DISJOINT_EXT: 0x8fbb };
  const mockGl = {
    QUERY_RESULT_AVAILABLE: 0x8867,
    QUERY_RESULT: 0x8866,
    getExtension: (name: string) =>
      name === 'EXT_disjoint_timer_query_webgl2' ? mockExt : null,
    createQuery: () => ({ id: Math.random() }) as unknown as WebGLQuery,
    beginQuery: () => {},
    endQuery: () => {},
    deleteQuery: () => {},
    getParameter: (param: number) => (param === mockExt.GPU_DISJOINT_EXT ? disjointFlag : 0),
    getQueryParameter: (_q: WebGLQuery, pname: number) =>
      pname === 0x8867 ? true : queryResultNs,
  } as unknown as WebGL2RenderingContext;

  const timer = new WebGL2GpuTimer(mockGl);
  assert.equal(timer.isSupported(), true);

  // Disjoint sample must be discarded (returns null, increments disjointCount)
  timer.beginFrame();
  timer.endFrame();
  assert.equal(timer.pollResultMs(), null);
  assert.equal(timer.getDisjointCount(), 1);
  assert.equal(timer.getStatus(), 'disjoint_skipped');

  // Valid non-disjoint sample resolves exact ms
  disjointFlag = false;
  queryResultNs = 14_250_000;
  timer.beginFrame();
  timer.endFrame();
  assert.equal(timer.pollResultMs(), 14.25);
  assert.equal(timer.getStatus(), 'supported');
  timer.dispose();
});

test('Phase 09 Adaptive Resolution: Respects bounds [0.65..1.0], hysteresis cooldown, and pauses scaling on menu screens', () => {
  const ctrl = new AdaptiveResolutionController({
    enabled: true,
    minScale: 0.65,
    maxScale: 1.0,
    initialScale: 1.0,
    cooldownS: 2.0,
  });

  // Menu / non-gameplay must never thrash scale
  ctrl.setGameplayActive(false);
  for (let i = 0; i < 60; i++) {
    assert.equal(ctrl.recordFrame(45), false);
  }
  assert.equal(ctrl.getRenderScale(), 1.0);

  // Active gameplay with sustained slow frames steps down smoothly within bounds
  ctrl.setGameplayActive(true);
  let changes = 0;
  for (let i = 0; i < 200; i++) {
    if (ctrl.recordFrame(35)) changes += 1;
  }
  assert.ok(changes >= 1 && changes <= 7);
  assert.ok(ctrl.getRenderScale() >= 0.65 && ctrl.getRenderScale() < 1.0);
});

test('Phase 09 Release Gating & Subpath URLs: Production builds disable debug overlays and mutating commands even with ?debug=1', () => {
  const prodClean = resolveDebugToolsPolicy({
    isDev: false,
    enableDebugEnvFlag: false,
    urlSearch: '',
  });
  assert.equal(prodClean.inspectorVisible, false);
  assert.equal(prodClean.mutatingCommandsAllowed, false);

  const prodQuery = resolveDebugToolsPolicy({
    isDev: false,
    enableDebugEnvFlag: false,
    urlSearch: '?debug=1',
  });
  assert.equal(prodQuery.inspectorVisible, false);
  assert.equal(prodQuery.mutatingCommandsAllowed, false);

  const diagBuildNoQuery = resolveDebugToolsPolicy({
    isDev: false,
    enableDebugEnvFlag: true,
    urlSearch: '',
  });
  assert.equal(diagBuildNoQuery.inspectorVisible, false);
  assert.equal(diagBuildNoQuery.mutatingCommandsAllowed, true);

  const diagBuildWithQuery = resolveDebugToolsPolicy({
    isDev: false,
    enableDebugEnvFlag: true,
    urlSearch: '?debug=1',
  });
  assert.equal(diagBuildWithQuery.inspectorVisible, true);
  assert.equal(diagBuildWithQuery.mutatingCommandsAllowed, true);

  // GitHub Pages subpath asset URL resolution
  assert.equal(
    resolveAssetUrl('assets/model/Volvo240.glb', '/11-miles/'),
    '/11-miles/assets/model/Volvo240.glb',
  );
  assert.equal(
    resolveAssetUrl('/assets/flux-intro.mp4', './'),
    './assets/flux-intro.mp4',
  );
});

test('Phase 09 Multi-Seed Stability (20 seeds) & Accelerated Full-Route Traversal (0 -> 18,702.784 m)', () => {
  for (let i = 0; i < 20; i++) {
    const seed = `11M-P09-SEED-${String(i + 1).padStart(2, '0')}`;
    const route = new ProceduralWorldRoute(seed);
    assert.equal(route.chunks.length, 93);
    assert.ok(
      route.validation.totalArcErrorPct < 0.1,
      `Seed ${seed} arc-length error too high: ${route.validation.totalArcErrorPct}%`,
    );
    assert.ok(Number.isFinite(route.sampleAt(0).y));
    assert.ok(Number.isFinite(route.sampleAt(CANONICAL_TOTAL_JOURNEY_METERS).y));
  }

  // Accelerated end-to-end traversal across all 11 miles + 1,000 m Final Stretch
  const route = new ProceduralWorldRoute('11M-P09-FULL-RUN');
  const bus = new EventBus();
  const ledger = new StoryEventLedger();
  const random = new RandomStreams('11M-P09-FULL-RUN');
  const story = new StoryDirector(ledger, random, bus);
  const ending = new EndingDirector();

  const start = route.sampleAt(0);
  const phys = createVehiclePhysicsState({
    x: start.x + start.rx * 1.25,
    y: route.computeRoadSurfaceHeight(start, 1.25),
    z: start.z + start.rz * 1.25,
    yaw: Math.atan2(start.tx, start.tz),
    initialSpeedMps: 18,
    fuelL: 60,
  });

  // Step physics for 300 ticks (5 s) to confirm numerical stability
  for (let t = 0; t < 300; t++) {
    const res = stepVehiclePhysics(
      phys,
      1 / 60,
      {
        throttle: 0.7,
        brake: 0,
        steer: 0,
        handbrake: false,
        shiftUp: false,
        shiftDown: false,
        ignitionOn: true,
        autoShiftAssist: true,
        drivingLocked: false,
        visionAutopilot: false,
      },
      (wx, wz) => route.queryVehicleSurface(wx, wz, 0),
    );
    assert.ok(Number.isFinite(phys.x) && Number.isFinite(phys.y) && Number.isFinite(phys.z));
    assert.ok(Number.isFinite(res.distanceDeltaM) && res.distanceDeltaM >= 0);
  }

  // Traverse full 18,702.784 m in 25 m increments + exact canonical endpoint
  const checkpoints: number[] = [];
  for (let s = 0; s < CANONICAL_TOTAL_JOURNEY_METERS; s += 25) {
    checkpoints.push(s);
  }
  checkpoints.push(CANONICAL_TOTAL_JOURNEY_METERS);

  let elapsed = 0;
  let maxRouteS = 0;
  let endingTriggered = false;
  for (const s of checkpoints) {
    maxRouteS = Math.max(maxRouteS, s);
    for (let sub = 0; sub < 8; sub++) {
      elapsed += 0.5;
      const frame = story.step({
        routeS: s,
        maxRouteS,
        elapsedActiveS: elapsed,
        dt: 0.5,
        reducedEffects: false,
        skipVisionLossSequences: false,
      });
      if (frame.vehicleEffects.cinematicActive) {
        story.skipActiveCinematic();
      }
    }
    if (
      ending.canTriggerEnding({
        routeS: s,
        maxRouteS,
        cinematicActive: false,
        mile11CompletedOrSkipped: maxRouteS >= CANONICAL_ELEVEN_MILES_METERS,
      })
    ) {
      assert.equal(ending.triggerEnding(), true);
      ledger.triggerOnce(CANONICAL_ENDING_EVENT_ID, 12, s, elapsed, bus);
      endingTriggered = true;
    }
  }

  assert.equal(endingTriggered, true, 'Canonical ending must trigger at 18,702.784 m');
  assert.equal(ending.getTriggerCount(), 1, 'Canonical ending must trigger strictly once');
  const lastStory = story.getLastFrame();
  assert.ok(lastStory);
  assert.equal(lastStory.diagnostics.completedMandatoryIds.length, 12);
  bus.dispose();
});

test('Phase 09 Lifecycle Stress: 5 full restart cycles leave zero accumulated events, listeners, or scheduler state', () => {
  const bus = new EventBus();
  const ledger = new StoryEventLedger();
  const random = new RandomStreams('11M-P09-RESTART');
  const story = new StoryDirector(ledger, random, bus);
  const ending = new EndingDirector();
  const scheduler = new MirrorUpdateScheduler();

  for (let cycle = 0; cycle < 5; cycle++) {
    ledger.reset();
    story.reset();
    ending.reset();
    scheduler.reset();

    let received = 0;
    const unsub = bus.on('story:event_triggered', () => {
      received += 1;
    });

    ledger.triggerOnce('evt_m01_chill_onset', 1, 0, 0, bus);
    story.step({
      routeS: 600,
      maxRouteS: 600,
      elapsedActiveS: 10,
      dt: 0.5,
      reducedEffects: false,
      skipVisionLossSequences: false,
    });
    ending.triggerEnding({ forceDebug: true });
    scheduler.configure('leftExterior', { enabled: true, targetHz: 15, visible: true });
    scheduler.selectDueMirrors(0.2, 1);

    // Expect exact 2 emitted story events per cycle (manual chill onset + StoryDirector M1 beat), never growing across cycles
    assert.equal(received, 2);
    assert.equal(ending.getTriggerCount(), 1);
    assert.equal(scheduler.getSlot('leftExterior').renderCount, 1);

    unsub();
  }

  ledger.reset();
  story.reset();
  ending.reset();
  scheduler.reset();

  assert.equal(ledger.getIds().length, 0);
  assert.equal(ending.getTriggerCount(), 0);
  assert.equal(scheduler.getSlot('leftExterior').renderCount, 0);
  bus.dispose();
});
