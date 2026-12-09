import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createInitialCockpitState,
  enforcePostDeparturePanelLocks,
  resetTripMeter,
  stepCockpitState,
  triggerCockpitControl,
} from '../vehicle/cockpitState';
import { VehicleAssetAdapter } from '../vehicle/vehicleAssetAdapter';
import {
  SURFACE_PROFILES,
  VOLVO_240_PHYSICS_CONFIG,
  createFlatSurfaceQuery,
  createVehiclePhysicsState,
  evaluateEngineTorqueNm,
  extractVehicleAudioTelemetry,
  getVehicleCollisionProxy,
  interpolateVehiclePose,
  stepVehiclePhysics,
  type RoadBarrierConstraint,
  type VehicleControlInput,
} from '../vehicle/vehiclePhysics';
import { VOLVO_240_MAPPING, clampDriverCameraLook } from '../vehicle/volvoMapping';

function makeDefaultInput(overrides: Partial<VehicleControlInput> = {}): VehicleControlInput {
  return {
    throttle: 0,
    brake: 0,
    steer: 0,
    handbrake: false,
    ignitionOn: true,
    autoShiftAssist: true,
    drivingLocked: false,
    visionAutopilot: false,
    ...overrides,
  };
}

test('Phase 03: fixed-step 60Hz vehicle simulation is deterministic and frame-rate independent', () => {
  const surface = createFlatSurfaceQuery('asphalt');

  const runWithRenderFps = (fps: number) => {
    const state = createVehiclePhysicsState({ x: 0, y: 0, z: 0, yaw: Math.PI, fuelL: 50 });
    const fixedDt = 1 / 60;
    const frameDt = 1 / fps;
    let acc = 0;
    let totalTime = 0;

    while (totalTime < 4.0 - 1e-9) {
      acc += frameDt;
      totalTime += frameDt;
      while (acc >= fixedDt - 1e-9) {
        stepVehiclePhysics(
          state,
          fixedDt,
          makeDefaultInput({ throttle: 0.85, steer: 0.12 }),
          surface,
          null,
        );
        acc -= fixedDt;
      }
    }
    return state;
  };

  const s30 = runWithRenderFps(30);
  const s60 = runWithRenderFps(60);
  const s120 = runWithRenderFps(120);

  assert.ok(Number.isFinite(s60.z) && s60.z < -20, 'Vehicle accelerates smoothly along -Z');
  assert.ok(Math.abs(s30.z - s60.z) < 0.01, '30 FPS and 60 FPS produce matching travel distance');
  assert.ok(Math.abs(s120.z - s60.z) < 0.01, '120 FPS and 60 FPS produce matching travel distance');
  assert.ok(Math.abs(s30.fuelL - s60.fuelL) < 1e-5, 'Fuel burn is frame-rate invariant');
  assert.equal(s30.gear, s60.gear);

  // Interpolation at alpha 0, 0.5, 1 produces finite monotonic positions
  const p0 = interpolateVehiclePose(s60, 0);
  const pMid = interpolateVehiclePose(s60, 0.5);
  const p1 = interpolateVehiclePose(s60, 1);
  assert.ok(Number.isFinite(pMid.z));
  assert.ok(Math.abs(pMid.z - (p0.z + p1.z) * 0.5) < 1e-6);
});

test('Phase 03: independent 4-wheel suspension absorbs bumps without ground penetration or NaN', () => {
  const bumpySurface = createFlatSurfaceQuery('wet_asphalt', (x, z) => {
    // Bump under left side only when z is between -8 and -14
    const leftSideBump = x > 0.2 && z < -8 && z > -14 ? 0.12 * Math.sin(((z + 8) / -6) * Math.PI) : 0;
    return leftSideBump;
  });

  const state = createVehiclePhysicsState({ x: 0, y: 0, z: 0, yaw: Math.PI, initialSpeedMps: 12 });
  let sawIndependentCompression = false;

  for (let i = 0; i < 120; i++) {
    stepVehiclePhysics(state, 1 / 60, makeDefaultInput({ throttle: 0.35 }), bumpySurface, null);
    assert.ok(Number.isFinite(state.y), 'Chassis Y remains finite');
    assert.ok(state.y >= -0.06, 'Chassis never penetrates road floor');
    assert.ok(state.y <= 0.3, 'Chassis never launches erratically into sky');
    if (Math.abs(state.wheels.FL.compressionM - state.wheels.FR.compressionM) > 0.01) {
      sawIndependentCompression = true;
    }
  }

  assert.ok(sawIndependentCompression, 'Left and right wheels compress independently over asymmetric bump');
});

test('Phase 03: 5-speed RWD drivetrain, torque curve, manual shifting, and automatic shift assist', () => {
  assert.ok(evaluateEngineTorqueNm(3000) > evaluateEngineTorqueNm(900), 'Torque peaks in mid-range');
  assert.ok(evaluateEngineTorqueNm(3000) > evaluateEngineTorqueNm(5800), 'Torque tapers near redline');

  const surface = createFlatSurfaceQuery('asphalt');

  // Automatic shift assist shifts cleanly upward from 1st -> 3rd+ under WOT
  const autoCar = createVehiclePhysicsState({ yaw: Math.PI, fuelL: 60 });
  let maxGearReached = autoCar.gear;
  for (let i = 0; i < 540; i++) {
    stepVehiclePhysics(
      autoCar,
      1 / 60,
      makeDefaultInput({ throttle: 1, autoShiftAssist: true }),
      surface,
      null,
    );
    maxGearReached = Math.max(maxGearReached, autoCar.gear);
  }
  assert.ok(maxGearReached >= 3, `Auto shift assist shifted up smoothly (reached gear ${maxGearReached})`);
  assert.ok(autoCar.speedKmh > 85, `Vehicle reached highway speed (${autoCar.speedKmh.toFixed(1)} km/h)`);

  // Manual shifting cycles cleanly up & down without auto-shift overriding
  const manualCar = createVehiclePhysicsState({ yaw: Math.PI, fuelL: 60 });
  manualCar.gear = 1;
  stepVehiclePhysics(
    manualCar,
    1 / 60,
    makeDefaultInput({ shiftUp: true, autoShiftAssist: false }),
    surface,
    null,
  );
  assert.equal(manualCar.gear, 2);

  // Advance past shift cooldown
  for (let i = 0; i < 25; i++) {
    stepVehiclePhysics(manualCar, 1 / 60, makeDefaultInput({ autoShiftAssist: false }), surface, null);
  }
  stepVehiclePhysics(
    manualCar,
    1 / 60,
    makeDefaultInput({ shiftDown: true, autoShiftAssist: false }),
    surface,
    null,
  );
  assert.equal(manualCar.gear, 1);
});

test('Phase 03: speed-sensitive steering limit and surface traction differences (asphalt vs gravel)', () => {
  const asphalt = createFlatSurfaceQuery('asphalt');
  const gravel = createFlatSurfaceQuery('gravel');

  const slowCar = createVehiclePhysicsState({ yaw: Math.PI, initialSpeedMps: 3 });
  const fastCar = createVehiclePhysicsState({ yaw: Math.PI, initialSpeedMps: 30 });

  for (let i = 0; i < 40; i++) {
    stepVehiclePhysics(slowCar, 1 / 60, makeDefaultInput({ throttle: 0.1, steer: 1 }), asphalt, null);
    stepVehiclePhysics(fastCar, 1 / 60, makeDefaultInput({ throttle: 0.4, steer: 1 }), asphalt, null);
  }

  assert.ok(
    Math.abs(slowCar.frontWheelSteerRad) > Math.abs(fastCar.frontWheelSteerRad) * 1.4,
    'High-speed steering angle is tighter than low-speed steering angle',
  );

  // Gravel has lower friction & higher rolling resistance than dry asphalt
  assert.ok(SURFACE_PROFILES.gravel.frictionMu < SURFACE_PROFILES.asphalt.frictionMu);
  assert.ok(SURFACE_PROFILES.gravel.rollingResistance > SURFACE_PROFILES.asphalt.rollingResistance);

  const coastAsphalt = createVehiclePhysicsState({ yaw: Math.PI, initialSpeedMps: 18 });
  const coastGravel = createVehiclePhysicsState({ yaw: Math.PI, initialSpeedMps: 18 });
  for (let i = 0; i < 120; i++) {
    stepVehiclePhysics(coastAsphalt, 1 / 60, makeDefaultInput({ throttle: 0 }), asphalt, null);
    stepVehiclePhysics(coastGravel, 1 / 60, makeDefaultInput({ throttle: 0 }), gravel, null);
  }
  assert.ok(
    coastGravel.forwardSpeedMps < coastAsphalt.forwardSpeedMps,
    'Gravel slows coasting vehicle faster than dry asphalt',
  );
});

test('Phase 03: roadside barrier collision proxy prevents tunneling, flips, and NaN', () => {
  const surface = createFlatSurfaceQuery('wet_asphalt');
  const state = createVehiclePhysicsState({ x: 3.0, y: 0, z: 0, yaw: Math.PI - 0.38, initialSpeedMps: 24 });
  const barrier: RoadBarrierConstraint = {
    roadCenterX: 0,
    halfWidthM: 4.5,
    barrierLimitM: 5.5,
    roadTangentX: 0,
  };

  let hitCount = 0;
  for (let i = 0; i < 180; i++) {
    const res = stepVehiclePhysics(
      state,
      1 / 60,
      makeDefaultInput({ throttle: 0.9, steer: 0.7 }),
      surface,
      barrier,
    );
    if (res.barrierHit) hitCount += 1;
    assert.ok(Math.abs(state.x) <= barrier.barrierLimitM, 'Vehicle proxy never tunnels past guardrail');
    assert.ok(Math.abs(state.roll) < 0.25 && Math.abs(state.pitch) < 0.25, 'No physics flip on impact');
    assert.ok(Number.isFinite(state.x) && Number.isFinite(state.vx));
  }

  const proxy = getVehicleCollisionProxy(state);
  assert.equal(proxy.halfWidth, VOLVO_240_PHYSICS_CONFIG.bodyWidthM * 0.5);
  assert.ok(hitCount > 0, 'Barrier collision was detected and stably resolved');
});

test('Phase 03: realistic fuel consumption (~10 L/100 km) and zero burn when paused or engine off', () => {
  const surface = createFlatSurfaceQuery('asphalt');

  // Engine OFF burns zero fuel
  const offCar = createVehiclePhysicsState({ yaw: Math.PI, initialSpeedMps: 0, fuelL: 40 });
  for (let i = 0; i < 120; i++) {
    stepVehiclePhysics(offCar, 1 / 60, makeDefaultInput({ ignitionOn: false, throttle: 1 }), surface, null);
  }
  assert.equal(offCar.fuelL, 40, 'Zero fuel consumed while ignition is OFF');

  // Paused (dt = 0) burns zero fuel
  const pauseRes = stepVehiclePhysics(offCar, 0, makeDefaultInput({ ignitionOn: true, throttle: 1 }), surface, null);
  assert.equal(pauseRes.fuelBurnedL, 0);

  // Highway cruise burns ~10 L / 100 km (check over 2 km)
  const cruiseCar = createVehiclePhysicsState({ yaw: Math.PI, initialSpeedMps: 22, fuelL: 60 });
  let traveledM = 0;
  while (traveledM < 2000) {
    const res = stepVehiclePhysics(
      cruiseCar,
      1 / 60,
      makeDefaultInput({ throttle: 0.42, ignitionOn: true }),
      surface,
      null,
    );
    traveledM += res.distanceDeltaM;
  }
  const litersPer100Km = ((60 - cruiseCar.fuelL) / (traveledM / 1000)) * 100;
  assert.ok(
    litersPer100Km >= 6.0 && litersPer100Km <= 14.5,
    `Fuel consumption is realistic (${litersPer100Km.toFixed(2)} L/100 km)`,
  );
  assert.ok(cruiseCar.fuelL >= 0, 'Fuel never becomes negative');
});

test('Phase 03: analog gauges return to 0 on power loss and physical mile trip meter resets cleanly', () => {
  const cockpit = createInitialCockpitState();

  // Warm up powered gauges while driving 1609.344 m (1.0 mile)
  for (let i = 0; i < 120; i++) {
    stepCockpitState(
      cockpit,
      {
        speedMps: 22.35, // ~50 mph
        engineRPM: 2800,
        fuelL: 45,
        fuelCapacityL: 60,
        coolantTempC: 88,
        distanceDeltaM: 1609.344 / 120,
        postDepartureLocked: true,
        elapsedS: i / 60,
      },
      1 / 60,
    );
  }

  assert.ok(cockpit.gauges.speedMphNeedle > 40, 'Speed needle tracks vehicle speed when powered');
  assert.ok(cockpit.gauges.rpmNeedle > 2200, 'Tachometer needle tracks RPM when powered');
  assert.ok(cockpit.gauges.fuelNeedle > 0.65, 'Fuel needle tracks remaining fuel');
  assert.ok(Math.abs(cockpit.tripMiles - 1.0) < 0.02, 'Physical mile trip meter advances by 1.0 mile');

  const odoBeforeReset = cockpit.odometerMiles;
  resetTripMeter(cockpit);
  assert.equal(cockpit.tripMiles, 0, 'Trip meter resets to 0.0');
  assert.equal(cockpit.odometerMiles, odoBeforeReset, 'Odometer is unaffected by trip reset');

  // Cut ignition -> all gauges drop cleanly to 0
  triggerCockpitControl(cockpit, 'ignition', true);
  assert.equal(cockpit.ignitionOn, false);
  for (let i = 0; i < 150; i++) {
    stepCockpitState(
      cockpit,
      {
        speedMps: 0,
        engineRPM: 0,
        fuelL: 45,
        fuelCapacityL: 60,
        coolantTempC: 88,
        distanceDeltaM: 0,
        postDepartureLocked: true,
        elapsedS: 3 + i / 60,
      },
      1 / 60,
    );
  }
  assert.ok(cockpit.gauges.speedMphNeedle < 0.5, 'Speed needle returns to 0 on power loss');
  assert.ok(cockpit.gauges.rpmNeedle < 25, 'RPM needle returns to 0 on power loss');
  assert.ok(cockpit.gauges.fuelNeedle < 0.02, 'Fuel needle drops to 0 on power loss');
  assert.ok(cockpit.gauges.coolantNeedle < 0.02, 'Coolant needle drops to 0 on power loss');
});

test('Phase 03: interactive cockpit controls and permanent post-departure panel locks', () => {
  const cockpit = createInitialCockpitState();

  // Radio controls: power, band, preset, volume, tune, tape eject
  triggerCockpitControl(cockpit, 'radio_power', false);
  assert.equal(cockpit.radio.power, true);
  triggerCockpitControl(cockpit, 'radio_band', false);
  assert.equal(cockpit.radio.band, 'AM');
  triggerCockpitControl(cockpit, 'radio_preset_4', false);
  assert.equal(cockpit.radio.activePreset, 4);
  triggerCockpitControl(cockpit, 'tape_eject', false);
  assert.equal(cockpit.radio.cassetteInserted, false);

  // Climate controls: fan 0->1->2->3, temp, airflow modes
  triggerCockpitControl(cockpit, 'climate_fan', false);
  assert.equal(cockpit.climate.fanSpeed, 1);
  triggerCockpitControl(cockpit, 'climate_defrost', false);
  assert.equal(cockpit.climate.airflow, 'defrost');

  // Wipers, glovebox, interior light, handbrake
  triggerCockpitControl(cockpit, 'wiper_stalk', false);
  assert.equal(cockpit.wiperMode, 'intermittent');
  triggerCockpitControl(cockpit, 'glovebox', false);
  assert.equal(cockpit.gloveboxOpen, true);
  triggerCockpitControl(cockpit, 'interior_light', false);
  assert.equal(cockpit.interiorLightOn, true);
  triggerCockpitControl(cockpit, 'handbrake', false);
  assert.equal(cockpit.handbrakeEngaged, true);

  // Pre-departure: exterior doors/hood/trunk/fuel-door CAN be opened
  const preDoor = triggerCockpitControl(cockpit, 'door_fl', false);
  assert.equal(preDoor.changed, true);
  assert.equal(cockpit.doorTarget.FL, 1);
  triggerCockpitControl(cockpit, 'hood', false);
  assert.equal(cockpit.hoodTarget, 1);

  // Post-departure: all doors/windows/hood/trunk/fuel-door forcibly close & lock
  enforcePostDeparturePanelLocks(cockpit);
  assert.equal(cockpit.doorTarget.FL, 0);
  assert.equal(cockpit.hoodTarget, 0);

  const lockedDoor = triggerCockpitControl(cockpit, 'door_fl', true);
  const lockedWin = triggerCockpitControl(cockpit, 'window_fl', true);
  const lockedTrunk = triggerCockpitControl(cockpit, 'trunk', true);
  assert.equal(lockedDoor.changed, false);
  assert.ok(Boolean(lockedDoor.blockedReason), 'Blocked reason provided post-departure');
  assert.equal(lockedWin.changed, false);
  assert.equal(lockedTrunk.changed, false);
});

test('Phase 03: driver-eye camera free-look clamp prevents cabin geometry clipping', () => {
  const extremeLeftUp = clampDriverCameraLook(9.0, 5.0, 2.0, 2.0, -2.0);
  const extremeRightDown = clampDriverCameraLook(-9.0, -5.0, -2.0, -2.0, 2.0);

  const bounds = VOLVO_240_MAPPING.driverLookLimits;
  assert.ok(extremeLeftUp.yawRad <= bounds.maxYawRad + 1e-6);
  assert.ok(extremeRightDown.yawRad >= -bounds.maxYawRad - 1e-6);
  assert.ok(extremeLeftUp.pitchRad <= bounds.maxPitchRad + 1e-6);
  assert.ok(extremeRightDown.pitchRad >= bounds.minPitchRad - 1e-6);
  // Head stays cleanly inside roof (<1.25m), ahead of backrest (>-0.15m), and clear of left door (<0.50m)
  assert.ok(extremeLeftUp.localEye.y < 1.25);
  assert.ok(extremeLeftUp.localEye.z > -0.15);
  assert.ok(extremeLeftUp.localEye.x < 0.5);
});

test('Phase 03: vision-loss autopilot disables manual steering/throttle and cleanly restores control', () => {
  const surface = createFlatSurfaceQuery('wet_asphalt');
  const barrier: RoadBarrierConstraint = {
    roadCenterX: 0,
    halfWidthM: 4.5,
    barrierLimitM: 5.5,
    roadTangentX: 0,
  };
  const state = createVehiclePhysicsState({ x: 1.2, y: 0, z: 0, yaw: Math.PI, initialSpeedMps: 14 });

  // Player tries hard brake + full left steer while visionAutopilot is active
  for (let i = 0; i < 60; i++) {
    stepVehiclePhysics(
      state,
      1 / 60,
      makeDefaultInput({
        throttle: 0,
        brake: 1,
        steer: -1,
        drivingLocked: true,
        visionAutopilot: true,
        autopilotTargetSpeedMps: 14.5,
        autopilotTargetLateralM: 1.2,
      }),
      surface,
      barrier,
    );
  }

  assert.ok(state.forwardSpeedMps > 12, 'Autopilot maintains safe cruise despite ignored brake input');
  assert.ok(Math.abs(state.x - 1.2) < 1.0, 'Autopilot holds lane despite ignored manual steering');

  // Releasing lock immediately restores manual braking
  for (let i = 0; i < 60; i++) {
    stepVehiclePhysics(
      state,
      1 / 60,
      makeDefaultInput({ brake: 1, drivingLocked: false, visionAutopilot: false }),
      surface,
      barrier,
    );
  }
  assert.ok(state.forwardSpeedMps < 8.5, 'Manual braking responds immediately after lock release');

  const telem = extractVehicleAudioTelemetry(state, true);
  assert.ok(Number.isFinite(telem.engineRPM) && telem.engineRPM >= 600);
});

test('Phase 03: VehicleAssetAdapter temporary fallback, 23 interaction hitboxes, and clean disposal', async () => {
  const adapter = new VehicleAssetAdapter({ isSoftwareGl: true });
  const report = await adapter.load({ forceFallback: true });

  assert.equal(report.source, 'temporary_fallback');
  assert.ok(report.activeTriangles > 100, 'Fallback sedan geometry has non-zero triangles');
  assert.ok(
    adapter.interactionHitboxes.length >= 20,
    `Expected >=20 lightweight cockpit hitboxes, got ${adapter.interactionHitboxes.length}`,
  );
  assert.ok(adapter.getLocalCameraPreset('driver').fov > 40);
  assert.ok(adapter.getLocalCameraPreset('cluster').fov > 20);

  const phys = createVehiclePhysicsState({ yaw: Math.PI, initialSpeedMps: 15 });
  const cockpit = createInitialCockpitState();
  adapter.setDiagnosticsVisible(true);
  adapter.applyState(phys, cockpit, phys.currPose);
  adapter.dispose();
  assert.equal(adapter.interactionHitboxes.length, 0, 'Dispose releases interaction hitboxes');
});
