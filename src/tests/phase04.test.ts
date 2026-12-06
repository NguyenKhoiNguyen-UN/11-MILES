import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import {
  CANONICAL_ELEVEN_MILES_METERS,
  CANONICAL_METERS_PER_MILE,
  CANONICAL_TOTAL_JOURNEY_METERS,
  DEFAULT_WORLD_SEED,
  FINAL_STRETCH_METERS,
} from '../core/constants';
import { EventBus, StoryEventLedger } from '../core/eventBus';
import {
  createVehiclePhysicsState,
  stepVehiclePhysics,
  type RoadBarrierConstraint,
} from '../vehicle/vehiclePhysics';
import { WorldChunkStreamer } from '../world/chunkStreamer';
import {
  CHUNKS_PER_MILE,
  FINAL_SEGMENT_CHUNK_COUNT,
  FINAL_SEGMENT_CHUNK_LENGTH_M,
  MAIN_MILE_CHUNK_COUNT,
  MAIN_MILE_CHUNK_LENGTH_M,
  MAX_ROAD_CURVATURE_RAD_PER_M,
  MAX_ROAD_SLOPE_GRADE,
  ProceduralWorldRoute,
  TOTAL_LOGICAL_CHUNKS,
  WORLD_GENERATOR_VERSION,
} from '../world/routeGenerator';
import type { WorldAssetLibrary } from '../world/worldAssetLibrary';
import {
  PHASE04_MILE_BIOMES,
  getMileBiomeByRouteS,
  sampleBlendedEnvironment,
} from '../world/worldEnvironment';

const TWENTY_TEST_SEEDS = [
  DEFAULT_WORLD_SEED,
  'P04-SEED-01-PINE',
  'P04-SEED-02-HOLLOW',
  'P04-SEED-03-OCTOBER',
  'P04-SEED-04-RIDGE',
  'P04-SEED-05-LAKE',
  'P04-SEED-06-FOG',
  'P04-SEED-07-BIRCH',
  'P04-SEED-08-EMBER',
  'P04-SEED-09-SILENCE',
  'P04-SEED-10-STORM',
  'P04-SEED-11-REDLIGHT',
  'P04-SEED-12-CEDAR',
  'P04-SEED-13-VOLVO240',
  'P04-SEED-14-NORTH',
  'P04-SEED-15-VALLEY',
  'P04-SEED-16-FROST',
  'P04-SEED-17-ASPHALT',
  'P04-SEED-18-TIMBER',
  'P04-SEED-19-MIDNIGHT',
];

function createHeadlessMockLibrary(): WorldAssetLibrary {
  const mat = new THREE.MeshStandardMaterial({ color: 0x333333 });
  const box = new THREE.BoxGeometry(1, 1, 1);
  return {
    roadMaterials: {
      damp_asphalt: mat,
      rough_patched: mat,
      cracked_asphalt: mat,
      ash_asphalt: mat,
    },
    shoulderMaterial: mat,
    terrainMaterial: mat,
    barkDarkMaterial: mat,
    barkBirchMaterial: mat,
    barkCharredMaterial: mat,
    foliageConiferMaterial: mat,
    foliageBirchMaterial: mat,
    undergrowthMaterial: mat,
    rockMaterial: mat,
    farCanopyMaterial: mat,
    fenceMaterials: {
      weathered_timber: mat,
      mossy_post_rail: mat,
      charred_post: mat,
      lake_guardrail: mat,
    },
    fenceWireMaterial: mat,
    lakeWaterMaterial: mat,
    lakeWaterUniforms: {
      uTime: { value: 0 },
      uMoonDir: { value: new THREE.Vector3(-0.4, 0.7, -0.5) },
    },
    pineTrunkGeo: box,
    pineFoliageGeo: box,
    spruceTrunkGeo: box,
    spruceFoliageGeo: box,
    birchTrunkGeo: box,
    birchFoliageGeo: box,
    snagTrunkGeo: box,
    midTreeTrunkGeo: box,
    midTreeFoliageGeo: box,
    farCanopyClusterGeo: box,
    fernGeo: box,
    shrubGeo: box,
    rockGeo: box,
    fallenLogGeo: box,
    fencePostGeo: box,
    fenceRailGeo: box,
    fenceWireGeo: box,
    updateWaterTime: () => {},
    dispose: () => {
      box.dispose();
      mat.dispose();
    },
  } as unknown as WorldAssetLibrary;
}

test('Phase 04.1: Exact 1:1 SI scale constants & 93 logical chunk partition', () => {
  assert.equal(CANONICAL_METERS_PER_MILE, 1609.344);
  assert.ok(Math.abs(CANONICAL_ELEVEN_MILES_METERS - 17702.784) < 1e-6);
  assert.equal(FINAL_STRETCH_METERS, 1000);
  assert.ok(Math.abs(CANONICAL_TOTAL_JOURNEY_METERS - 18702.784) < 1e-6);
  assert.equal(CHUNKS_PER_MILE, 8);
  assert.equal(MAIN_MILE_CHUNK_COUNT, 88);
  assert.equal(FINAL_SEGMENT_CHUNK_COUNT, 5);
  assert.equal(TOTAL_LOGICAL_CHUNKS, 93);
  assert.ok(Math.abs(MAIN_MILE_CHUNK_LENGTH_M - 201.168) < 1e-6);
  assert.equal(FINAL_SEGMENT_CHUNK_LENGTH_M, 200);
});

test('Phase 04.2: 20 distinct seeds pass arc-length (<=0.1%), seam C0/C1, self-intersection, slope/curvature & Mile 5 lake clearance', () => {
  assert.equal(TWENTY_TEST_SEEDS.length, 20);
  const signatures = new Set<string>();

  let worstTotalErrPct = 0;
  let worstMileErrPct = 0;
  let worstSeamGapM = 0;
  let worstTangentErrRad = 0;

  for (const seed of TWENTY_TEST_SEEDS) {
    const route = new ProceduralWorldRoute(seed);
    const v = route.validation;

    assert.equal(route.generatorVersion, WORLD_GENERATOR_VERSION);
    assert.equal(route.chunks.length, 93, `Seed ${seed} must have 93 chunks`);
    assert.equal(route.chunks[0].chunkId, 'M01_C00');
    assert.equal(route.chunks[87].chunkId, 'M11_C07');
    assert.equal(route.chunks[88].chunkId, 'FIN_C00');
    assert.equal(route.chunks[92].chunkId, 'FIN_C04');

    assert.ok(
      v.totalArcErrorPct <= 0.1,
      `Seed ${seed} total arc error ${v.totalArcErrorPct.toFixed(4)}% > 0.1%`,
    );
    const maxMileErr = Math.max(...v.perMileErrorPct);
    assert.ok(
      maxMileErr <= 0.1,
      `Seed ${seed} max mile arc error ${maxMileErr.toFixed(4)}% > 0.1%`,
    );
    assert.equal(v.selfIntersectionCount, 0, `Seed ${seed} has self-intersection`);
    assert.ok(
      v.maxSeamPositionGapM < 0.01,
      `Seed ${seed} seam gap ${v.maxSeamPositionGapM}m >= 0.01m`,
    );
    assert.ok(
      v.maxSeamTangentAngleRad < 0.01,
      `Seed ${seed} seam tangent error ${v.maxSeamTangentAngleRad}rad >= 0.01rad`,
    );
    assert.ok(
      v.maxSlope <= MAX_ROAD_SLOPE_GRADE + 0.005,
      `Seed ${seed} max slope ${v.maxSlope} exceeded`,
    );
    assert.ok(
      v.maxCurvature <= MAX_ROAD_CURVATURE_RAD_PER_M + 0.0005,
      `Seed ${seed} max curvature ${v.maxCurvature} exceeded`,
    );
    assert.equal(v.lakeIntersectsRoad, false, `Seed ${seed} Mile 5 lake intersected road`);
    assert.ok(
      v.lakeMinClearanceFromRoadM >= 2.0,
      `Seed ${seed} Mile 5 lake clearance ${v.lakeMinClearanceFromRoadM}m < 2m`,
    );

    // Check continuous fence offsets across all 92 chunk boundaries
    for (let i = 0; i < 92; i++) {
      const aEnd = route.chunks[i].endFrame;
      const bStart = route.chunks[i + 1].startFrame;
      assert.ok(
        Math.abs(aEnd.fenceOffsetM - bStart.fenceOffsetM) < 0.05,
        `Fence offset discontinuity at chunk ${i}->${i + 1}`,
      );
    }

    // Check terrain never clips above road centerline or paved lanes
    for (let s = 0; s <= CANONICAL_TOTAL_JOURNEY_METERS; s += 380) {
      const f = route.sampleAt(s);
      const roadCenterY = route.computeRoadSurfaceHeight(f, 0);
      const terrainCenterY = route.computeTerrainElevation(f, 0, f.x, f.z);
      assert.ok(
        terrainCenterY <= roadCenterY + 0.005,
        `Seed ${seed} terrain (${terrainCenterY}) clips road (${roadCenterY}) at s=${s}`,
      );
    }

    signatures.add(v.signature);
    worstTotalErrPct = Math.max(worstTotalErrPct, v.totalArcErrorPct);
    worstMileErrPct = Math.max(worstMileErrPct, maxMileErr);
    worstSeamGapM = Math.max(worstSeamGapM, v.maxSeamPositionGapM);
    worstTangentErrRad = Math.max(worstTangentErrRad, v.maxSeamTangentAngleRad);
  }

  // All 20 distinct seeds must produce distinct routes
  assert.equal(signatures.size, TWENTY_TEST_SEEDS.length);
  assert.ok(worstTotalErrPct <= 0.1);
  assert.ok(worstMileErrPct <= 0.1);
  assert.ok(worstSeamGapM < 0.01);
  assert.ok(worstTangentErrRad < 0.01);
});

test('Phase 04.3: Same seed reproduces bit-identical route geometry, terrain & landmarks', () => {
  const rA = new ProceduralWorldRoute('DETERMINISTIC-CHECK-2013');
  const rB = new ProceduralWorldRoute('DETERMINISTIC-CHECK-2013');
  const rC = new ProceduralWorldRoute('DIFFERENT-ROUTE-9999');

  assert.equal(rA.validation.signature, rB.validation.signature);
  assert.notEqual(rA.validation.signature, rC.validation.signature);

  for (const s of [0, 750, 2400, 7100, 12200, 17702.784, 18702.784]) {
    const fA = rA.sampleAt(s);
    const fB = rB.sampleAt(s);
    assert.equal(fA.x, fB.x);
    assert.equal(fA.y, fB.y);
    assert.equal(fA.z, fB.z);
    assert.equal(fA.headingRad, fB.headingRad);
    assert.equal(
      rA.computeTerrainElevation(fA, 18.5, fA.x + fA.rx * 18.5, fA.z + fA.rz * 18.5),
      rB.computeTerrainElevation(fB, 18.5, fB.x + fB.rx * 18.5, fB.z + fB.rz * 18.5),
    );
  }
  assert.deepEqual(rA.lake, rB.lake);
});

test('Phase 04.4: All 11 Miles + Final Stretch have distinct biomes & smooth/abrupt environment blending', () => {
  assert.equal(PHASE04_MILE_BIOMES.length, 12);

  // Verify road surface variety (Mile 2 rough_patched, Mile 8 ash_asphalt, etc.)
  assert.equal(PHASE04_MILE_BIOMES[1].roadSurface, 'rough_patched');
  assert.equal(PHASE04_MILE_BIOMES[4].fenceStyle, 'lake_guardrail');
  assert.equal(PHASE04_MILE_BIOMES[7].roadSurface, 'ash_asphalt');

  // Verify biome diversity beyond fog color (density, species weights, terrain relief vary across miles)
  const densities = new Set(PHASE04_MILE_BIOMES.map((b) => b.forestDensity.toFixed(2)));
  const reliefs = new Set(PHASE04_MILE_BIOMES.map((b) => b.terrainReliefM.toFixed(1)));
  assert.ok(densities.size >= 8, 'Forest density must vary significantly across miles');
  assert.ok(reliefs.size >= 7, 'Terrain relief must vary significantly across miles');

  // Verify smooth transition across Mile 1 -> Mile 2 boundary
  const sBoundary12 = CANONICAL_METERS_PER_MILE;
  const envBefore = sampleBlendedEnvironment(sBoundary12 - 30);
  const envExact = sampleBlendedEnvironment(sBoundary12);
  const envAfter = sampleBlendedEnvironment(sBoundary12 + 30);
  assert.ok(envBefore.blendAlpha > 0 && envBefore.blendAlpha < 1);
  assert.ok(envExact.fogDensity > 0);
  assert.ok(Math.abs(envAfter.fogDensity - envBefore.fogDensity) < 0.008);

  // Verify Mile 5 lake visibility peaks inside Mile 5 and drops to 0 in Mile 1 and Mile 8
  const m1Env = sampleBlendedEnvironment(400);
  const m5Env = sampleBlendedEnvironment(CANONICAL_METERS_PER_MILE * 4.5);
  const m8Env = sampleBlendedEnvironment(CANONICAL_METERS_PER_MILE * 7.5);
  assert.equal(m1Env.lakeVisibility, 0);
  assert.ok(m5Env.lakeVisibility > 0.85, `Expected high lakeVisibility in Mile 5, got ${m5Env.lakeVisibility}`);
  assert.ok(m5Env.waterAmbienceMix > 0.5);
  assert.equal(m8Env.lakeVisibility, 0);
  assert.ok(m8Env.emberParticleMix > 0.7);
  assert.equal(getMileBiomeByRouteS(CANONICAL_ELEVEN_MILES_METERS + 500).mile, 12);
});

test('Phase 04.5: Curved-road 60Hz vehicle physics, Mile 2 rough surface, & reverse/rollback routeS safety', () => {
  const route = new ProceduralWorldRoute('P04-PHYSICS-TEST-SEED');
  const ledger = new StoryEventLedger();
  const bus = new EventBus();

  // Start inside Mile 2 (rough patched road)
  const startS = CANONICAL_METERS_PER_MILE + 150;
  const f0 = route.sampleAt(startS);
  const lat0 = 1.25;
  const car = createVehiclePhysicsState({
    x: f0.x + f0.rx * lat0,
    y: route.computeRoadSurfaceHeight(f0, lat0),
    z: f0.z + f0.rz * lat0,
    yaw: Math.atan2(f0.tx, f0.tz),
    initialSpeedMps: 14,
    fuelL: 50,
  });

  let routeS = startS;
  let maxRouteS = startS;
  let tripM = 0;

  ledger.triggerOnce('evt_m02_entered', 2, routeS, 0, bus);

  // Drive forward for 2 seconds along the curved Mile 2 rough road
  for (let i = 0; i < 120; i++) {
    const proj = route.projectWorldToRoute(car.x, car.z, routeS);
    const fr = proj.frame;
    const barrier: RoadBarrierConstraint = {
      roadCenterX: fr.x,
      halfWidthM: fr.roadWidthM * 0.5,
      barrierLimitM: fr.fenceOffsetM - 0.35,
      roadTangentX: fr.tx / Math.max(0.25, Math.abs(fr.tz)),
      roadPointX: fr.x,
      roadPointZ: fr.z,
      rightX: fr.rx,
      rightZ: fr.rz,
      roadYawRad: proj.roadYawRad,
    };
    const res = stepVehiclePhysics(
      car,
      1 / 60,
      {
        throttle: 0.55,
        brake: 0,
        steer: 0,
        handbrake: false,
        ignitionOn: true,
        autoShiftAssist: true,
        drivingLocked: false,
        visionAutopilot: true,
        autopilotTargetSpeedMps: 16,
        autopilotTargetLateralM: 1.25,
      },
      (wx, wz) => route.queryVehicleSurface(wx, wz, routeS),
      barrier,
    );
    const after = route.projectWorldToRoute(car.x, car.z, routeS);
    routeS = after.s;
    maxRouteS = Math.max(maxRouteS, routeS);
    tripM += res.distanceDeltaM;
  }

  assert.ok(routeS > startS + 22, `Expected forward progress, got routeS=${routeS}`);
  assert.ok(tripM > 22);
  assert.equal(maxRouteS, routeS);

  // Now reverse backward cleanly: routeS decreases, maxRouteS stays monotonic, tripM keeps rising, ledger doesn't re-fire
  const peakS = routeS;
  const peakTrip = tripM;
  car.gear = -1;
  car.vx = 0;
  car.vz = 0;
  car.forwardSpeedMps = 0;

  for (let i = 0; i < 180; i++) {
    const proj = route.projectWorldToRoute(car.x, car.z, routeS);
    const fr = proj.frame;
    const barrier: RoadBarrierConstraint = {
      roadCenterX: fr.x,
      halfWidthM: fr.roadWidthM * 0.5,
      barrierLimitM: fr.fenceOffsetM - 0.35,
      roadTangentX: fr.tx / Math.max(0.25, Math.abs(fr.tz)),
      roadPointX: fr.x,
      roadPointZ: fr.z,
      rightX: fr.rx,
      rightZ: fr.rz,
      roadYawRad: proj.roadYawRad,
    };
    const res = stepVehiclePhysics(
      car,
      1 / 60,
      {
        throttle: 0,
        brake: 0.75,
        steer: 0,
        handbrake: false,
        ignitionOn: true,
        autoShiftAssist: true,
        drivingLocked: false,
        visionAutopilot: false,
      },
      (wx, wz) => route.queryVehicleSurface(wx, wz, routeS),
      barrier,
    );
    const after = route.projectWorldToRoute(car.x, car.z, routeS);
    routeS = after.s;
    maxRouteS = Math.max(maxRouteS, routeS);
    tripM += res.distanceDeltaM;
  }

  assert.ok(routeS < peakS - 3, `Expected reverse rollback, routeS=${routeS}, peakS=${peakS}`);
  assert.equal(maxRouteS, peakS, 'maxRouteS must never decrease when reversing');
  assert.ok(tripM > peakTrip + 3, 'tripM must increase monotonically during reverse');
  assert.equal(
    ledger.triggerOnce('evt_m02_entered', 2, routeS, 10, bus),
    false,
    'StoryEventLedger must never re-trigger already fired mile event',
  );
});

test('Phase 04.6: WorldChunkStreamer 93-chunk streaming window, hysteresis, disposal & render-origin rebasing', () => {
  const route = new ProceduralWorldRoute('P04-STREAMER-TEST-SEED');
  const lib = createHeadlessMockLibrary();
  const signs = new Map<number, THREE.Texture>();
  const streamer = new WorldChunkStreamer(route, lib, signs, 'high');

  // Initial load at s = 0
  const startF = route.sampleAt(0);
  streamer.syncRenderOrigin(startF.x, startF.y, startF.z, true);
  streamer.updateStreaming(0, true);

  let diag = streamer.getDiagnostics();
  assert.equal(diag.activeChunkCount, 4); // chunks 0, 1, 2, 3 (3 ahead + current, none behind)
  assert.deepEqual(diag.loadedChunkIds, ['M01_C00', 'M01_C01', 'M01_C02', 'M01_C03']);

  // Traverse entire 18,702.784 m route in 160m steps
  for (let s = 160; s <= CANONICAL_TOTAL_JOURNEY_METERS; s += 160) {
    const f = route.sampleAt(s);
    streamer.syncRenderOrigin(f.x, f.y, f.z, false);
    streamer.updateStreaming(s, false);

    // Check origin stays close to vehicle (< 420m float32 safety)
    const origin = streamer.getRenderOrigin();
    const distFromOrigin = Math.hypot(f.x - origin.x, f.y - origin.y, f.z - origin.z);
    assert.ok(
      distFromOrigin < 420,
      `Render origin drifted too far (${distFromOrigin.toFixed(1)}m) at s=${s}`,
    );
  }

  diag = streamer.getDiagnostics();
  assert.ok(
    diag.peakActiveChunkCount <= 7,
    `Peak active chunks ${diag.peakActiveChunkCount} exceeded bounded streaming window`,
  );
  assert.ok(
    diag.totalChunksBuilt >= 93,
    `Expected >= 93 chunks built across full traversal, got ${diag.totalChunksBuilt}`,
  );
  assert.ok(
    diag.totalChunksDisposed >= 85,
    `Expected >= 85 chunks disposed across full traversal, got ${diag.totalChunksDisposed}`,
  );
  assert.ok(
    diag.renderOriginRebaseCount >= 30,
    `Expected >= 30 render-origin rebases across 18.7km, got ${diag.renderOriginRebaseCount}`,
  );

  // Switch to low-end preset and verify reduced active chunk window
  streamer.setGraphicsQuality('low');
  streamer.updateStreaming(8000, true);
  const lowDiag = streamer.getDiagnostics();
  assert.equal(lowDiag.graphicsQuality, 'low');
  assert.ok(
    lowDiag.activeChunkCount <= 5,
    `Low quality active chunks (${lowDiag.activeChunkCount}) should stay compact`,
  );

  // Clean disposal frees all remaining chunks without throwing
  streamer.dispose();
  assert.equal(streamer.getDiagnostics().activeChunkCount, 0);
  lib.dispose();
});
