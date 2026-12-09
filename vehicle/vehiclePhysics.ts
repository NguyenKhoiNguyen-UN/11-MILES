/**
 * Phase 03 — Modular 60Hz Fixed-Step Virtual Vehicle Physics Engine
 *
 * Implements an independent 4-wheel raycast/suspension + RWD 5-speed drivetrain +
 * load-sensitive tire grip + anti-tunneling collision solver tailored for the
 * 1980s Volvo 240 virtual simulation (1350 kg, 2.3L 115 HP, 60 L tank).
 *
 * Gameplay-tuned parameters — explicitly virtual simulation, not OEM telemetry.
 */

export type SurfaceType = 'asphalt' | 'wet_asphalt' | 'gravel' | 'shoulder';
export type WheelId = 'FL' | 'FR' | 'RL' | 'RR';

export interface SurfaceContactSample {
  groundY: number;
  normalX: number;
  normalY: number;
  normalZ: number;
  surface: SurfaceType;
  frictionMu: number;
  rollingResistance: number;
}

export type SurfaceQueryFn = (worldX: number, worldZ: number) => SurfaceContactSample;

export interface RoadBarrierConstraint {
  roadCenterX: number;
  halfWidthM: number; // Paved road half-width
  barrierLimitM: number; // Guardrail / shoulder hard collision limit
  roadTangentX: number; // dX/dZ (positive when road bends right as route distance increases)
  // Optional Phase 04 full 2D curved-road frame (falls back to roadCenterX/roadTangentX when omitted)
  roadPointX?: number;
  roadPointZ?: number;
  rightX?: number;
  rightZ?: number;
  roadYawRad?: number;
}

export interface VehiclePhysicsConfig {
  massKg: number;
  wheelbaseM: number;
  frontTrackM: number;
  rearTrackM: number;
  wheelRadiusM: number;
  cgHeightM: number;
  bodyLengthM: number;
  bodyWidthM: number;
  bodyHeightM: number;
  suspensionRestM: number;
  suspensionMaxTravelM: number;
  springStiffnessNPerM: number;
  damperNPerMps: number;
  antiRollStiffness: number;
  maxSteerLowSpeedRad: number;
  maxSteerHighSpeedRad: number;
  steerRateRadPerS: number;
  maxBrakeForceN: number;
  handbrakeForceN: number;
  dragCoeff: number;
  frontalAreaM2: number;
  finalDriveRatio: number;
  gearRatios: Record<number, number>; // -1..5
  idleRpm: number;
  redlineRpm: number;
  fuelCapacityL: number;
}

export const VOLVO_240_PHYSICS_CONFIG: VehiclePhysicsConfig = {
  massKg: 1350,
  wheelbaseM: 2.6256,
  frontTrackM: 1.4538,
  rearTrackM: 1.4334,
  wheelRadiusM: 0.308,
  cgHeightM: 0.54,
  bodyLengthM: 4.8,
  bodyWidthM: 1.7374,
  bodyHeightM: 1.4309,
  suspensionRestM: 0.14,
  suspensionMaxTravelM: 0.18,
  springStiffnessNPerM: 24500,
  damperNPerMps: 3650,
  antiRollStiffness: 6200,
  maxSteerLowSpeedRad: 0.54,
  maxSteerHighSpeedRad: 0.17,
  steerRateRadPerS: 2.85,
  maxBrakeForceN: 10800,
  handbrakeForceN: 5400,
  dragCoeff: 0.4,
  frontalAreaM2: 2.15,
  finalDriveRatio: 3.54,
  gearRatios: {
    [-1]: -3.54,
    0: 0,
    1: 3.71,
    2: 2.16,
    3: 1.37,
    4: 1.0,
    5: 0.82,
  },
  idleRpm: 820,
  redlineRpm: 6000,
  fuelCapacityL: 60,
};

export interface WheelContactState {
  id: WheelId;
  localX: number; // +X left in chassis frame
  localZ: number; // +Z forward in chassis frame
  grounded: boolean;
  compressionM: number; // 0..maxTravel
  compressionVelMps: number;
  visualOffsetY: number; // Vertical displacement from nominal GLB mount
  normalForceN: number;
  steerAngleRad: number;
  spinAngleRad: number;
  angularVelRadPerS: number;
  slipRatio: number;
  slipAngleRad: number;
  surface: SurfaceType;
  worldX: number;
  worldY: number;
  worldZ: number;
}

export interface VehiclePoseSnapshot {
  x: number;
  y: number;
  z: number;
  yaw: number; // rad, 0 = facing +Z in world unless mapped
  pitch: number; // rad (positive = nose down)
  roll: number; // rad (positive = lean right)
  steerWheelAngleRad: number;
  wheelOffsetY: Record<WheelId, number>;
  wheelSpinRad: Record<WheelId, number>;
  wheelSteerRad: Record<WheelId, number>;
}

export interface VehicleCollisionProxy {
  centerX: number;
  centerY: number;
  centerZ: number;
  halfWidth: number;
  halfHeight: number;
  halfLength: number;
  yaw: number;
}

export interface VehicleControlInput {
  throttle: number; // 0..1
  brake: number; // 0..1
  steer: number; // -1 (left) .. +1 (right)
  handbrake: boolean;
  clutch?: number; // 0..1
  shiftUp?: boolean;
  shiftDown?: boolean;
  ignitionOn: boolean;
  autoShiftAssist: boolean;
  drivingLocked: boolean;
  visionAutopilot: boolean;
  autopilotTargetSpeedMps?: number;
  autopilotTargetLateralM?: number;
}

export interface VehicleAudioTelemetry {
  engineRPM: number;
  engineLoad: number; // 0..1
  speedMps: number;
  surfaceType: SurfaceType;
  maxSuspensionVel: number;
  tireSlip: number; // 0..1
  brakeForceNorm: number; // 0..1
  gear: number;
  ignitionOn: boolean;
}

export interface VehiclePhysicsStepResult {
  distanceDeltaM: number;
  barrierHit: boolean;
  barrierImpactSpeedMps: number;
  shiftedGear: boolean;
  fuelBurnedL: number;
}

export interface VehiclePhysicsState {
  // Position in right-handed world space (for Journey: road runs along -Z, so yaw=PI means facing -Z!)
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  yaw: number;
  yawRate: number;
  pitch: number;
  pitchRate: number;
  roll: number;
  rollRate: number;

  // Derived local velocities (in vehicle forward/right basis)
  forwardSpeedMps: number;
  lateralSpeedMps: number;
  speedKmh: number;

  // Controls & drivetrain
  steerInputSmoothed: number; // -1..+1
  frontWheelSteerRad: number;
  steeringWheelAngleRad: number; // Multi-turn steering wheel angle
  throttlePedal: number; // 0..1
  brakePedal: number; // 0..1
  clutchPedal: number; // 0..1
  gear: number; // -1=R, 0=N, 1..5
  shiftCooldownS: number;
  engineRPM: number;
  engineLoad: number; // 0..1
  coolantTempC: number; // 45..105 C
  fuelL: number;
  fuelCapacityL: number;

  // 4 independent wheels
  wheels: Record<WheelId, WheelContactState>;
  dominantSurface: SurfaceType;
  maxSuspensionVel: number;
  maxTireSlip: number;

  // Render interpolation frames
  prevPose: VehiclePoseSnapshot;
  currPose: VehiclePoseSnapshot;
}

export const SURFACE_PROFILES: Record<
  SurfaceType,
  { frictionMu: number; rollingResistance: number }
> = {
  asphalt: { frictionMu: 0.96, rollingResistance: 0.014 },
  wet_asphalt: { frictionMu: 0.84, rollingResistance: 0.017 },
  gravel: { frictionMu: 0.64, rollingResistance: 0.036 },
  shoulder: { frictionMu: 0.58, rollingResistance: 0.048 },
};

/**
 * 4-cylinder 2.3L (115 HP) gameplay torque curve in N·m.
 */
export function evaluateEngineTorqueNm(rpm: number): number {
  const r = Math.max(600, Math.min(6400, rpm));
  if (r < 1200) return 118 + ((r - 600) / 600) * 30;
  if (r < 3000) return 148 + ((r - 1200) / 1800) * 42; // Peak ~190 Nm at 3000 RPM
  if (r < 4800) return 190 - ((r - 3000) / 1800) * 26;
  if (r < 6000) return 164 - ((r - 4800) / 1200) * 58;
  return Math.max(0, 106 - ((r - 6000) / 400) * 106); // Rev limiter
}

export function createFlatSurfaceQuery(
  surface: SurfaceType = 'wet_asphalt',
  heightFn: (x: number, z: number) => number = () => 0,
): SurfaceQueryFn {
  const profile = SURFACE_PROFILES[surface];
  return (worldX: number, worldZ: number): SurfaceContactSample => {
    const eps = 0.25;
    const hC = heightFn(worldX, worldZ);
    const hX = heightFn(worldX + eps, worldZ);
    const hZ = heightFn(worldX, worldZ + eps);
    const dx = (hX - hC) / eps;
    const dz = (hZ - hC) / eps;
    const invLen = 1 / Math.hypot(-dx, 1, -dz);
    return {
      groundY: hC,
      normalX: -dx * invLen,
      normalY: invLen,
      normalZ: -dz * invLen,
      surface,
      frictionMu: profile.frictionMu,
      rollingResistance: profile.rollingResistance,
    };
  };
}

function createWheel(id: WheelId, localX: number, localZ: number): WheelContactState {
  return {
    id,
    localX,
    localZ,
    grounded: true,
    compressionM: 0.07,
    compressionVelMps: 0,
    visualOffsetY: 0,
    normalForceN: 3300,
    steerAngleRad: 0,
    spinAngleRad: 0,
    angularVelRadPerS: 0,
    slipRatio: 0,
    slipAngleRad: 0,
    surface: 'wet_asphalt',
    worldX: localX,
    worldY: 0,
    worldZ: localZ,
  };
}

function capturePose(state: VehiclePhysicsState): VehiclePoseSnapshot {
  return {
    x: state.x,
    y: state.y,
    z: state.z,
    yaw: state.yaw,
    pitch: state.pitch,
    roll: state.roll,
    steerWheelAngleRad: state.steeringWheelAngleRad,
    wheelOffsetY: {
      FL: state.wheels.FL.visualOffsetY,
      FR: state.wheels.FR.visualOffsetY,
      RL: state.wheels.RL.visualOffsetY,
      RR: state.wheels.RR.visualOffsetY,
    },
    wheelSpinRad: {
      FL: state.wheels.FL.spinAngleRad,
      FR: state.wheels.FR.spinAngleRad,
      RL: state.wheels.RL.spinAngleRad,
      RR: state.wheels.RR.spinAngleRad,
    },
    wheelSteerRad: {
      FL: state.wheels.FL.steerAngleRad,
      FR: state.wheels.FR.steerAngleRad,
      RL: state.wheels.RL.steerAngleRad,
      RR: state.wheels.RR.steerAngleRad,
    },
  };
}

export function createVehiclePhysicsState(options?: {
  x?: number;
  y?: number;
  z?: number;
  yaw?: number;
  initialSpeedMps?: number;
  fuelL?: number;
  config?: VehiclePhysicsConfig;
}): VehiclePhysicsState {
  const cfg = options?.config ?? VOLVO_240_PHYSICS_CONFIG;
  const x = options?.x ?? 0;
  const y = options?.y ?? 0;
  const z = options?.z ?? 0;
  const yaw = options?.yaw ?? 0;
  const speed = options?.initialSpeedMps ?? 0;

  // Forward vector from yaw: yaw=0 -> (0,0,+1); yaw=PI -> (0,0,-1)
  const fwdX = Math.sin(yaw);
  const fwdZ = Math.cos(yaw);

  const halfFront = cfg.frontTrackM * 0.5;
  const halfRear = cfg.rearTrackM * 0.5;

  const state: VehiclePhysicsState = {
    x,
    y,
    z,
    vx: fwdX * speed,
    vy: 0,
    vz: fwdZ * speed,
    yaw,
    yawRate: 0,
    pitch: 0,
    pitchRate: 0,
    roll: 0,
    rollRate: 0,
    forwardSpeedMps: speed,
    lateralSpeedMps: 0,
    speedKmh: Math.abs(speed) * 3.6,
    steerInputSmoothed: 0,
    frontWheelSteerRad: 0,
    steeringWheelAngleRad: 0,
    throttlePedal: 0,
    brakePedal: 0,
    clutchPedal: 0,
    gear: speed > 1 ? Math.min(5, Math.max(1, Math.ceil((speed * 3.6) / 24))) : 1,
    shiftCooldownS: 0,
    engineRPM: speed > 1 ? 1850 : cfg.idleRpm,
    engineLoad: 0.12,
    coolantTempC: 84,
    fuelL: Math.max(0, Math.min(cfg.fuelCapacityL, options?.fuelL ?? cfg.fuelCapacityL)),
    fuelCapacityL: cfg.fuelCapacityL,
    wheels: {
      FL: createWheel('FL', halfFront, 1.448),
      FR: createWheel('FR', -halfFront, 1.448),
      RL: createWheel('RL', halfRear, -1.178),
      RR: createWheel('RR', -halfRear, -1.178),
    },
    dominantSurface: 'wet_asphalt',
    maxSuspensionVel: 0,
    maxTireSlip: 0,
    prevPose: null as unknown as VehiclePoseSnapshot,
    currPose: null as unknown as VehiclePoseSnapshot,
  };

  state.prevPose = capturePose(state);
  state.currPose = capturePose(state);
  return state;
}

export function getVehicleCollisionProxy(
  state: VehiclePhysicsState,
  config: VehiclePhysicsConfig = VOLVO_240_PHYSICS_CONFIG,
): VehicleCollisionProxy {
  return {
    centerX: state.x,
    centerY: state.y + config.bodyHeightM * 0.5,
    centerZ: state.z,
    halfWidth: config.bodyWidthM * 0.5,
    halfHeight: config.bodyHeightM * 0.5,
    halfLength: config.bodyLengthM * 0.5,
    yaw: state.yaw,
  };
}

export function extractVehicleAudioTelemetry(
  state: VehiclePhysicsState,
  ignitionOn: boolean,
): VehicleAudioTelemetry {
  return {
    engineRPM: state.engineRPM,
    engineLoad: state.engineLoad,
    speedMps: Math.abs(state.forwardSpeedMps),
    surfaceType: state.dominantSurface,
    maxSuspensionVel: state.maxSuspensionVel,
    tireSlip: state.maxTireSlip,
    brakeForceNorm: state.brakePedal,
    gear: state.gear,
    ignitionOn,
  };
}

/**
 * Interpolates between previous and current fixed-step poses for smooth rendering at any FPS.
 */
export function interpolateVehiclePose(
  state: VehiclePhysicsState,
  alpha: number,
): VehiclePoseSnapshot {
  const a = Math.max(0, Math.min(1, Number.isFinite(alpha) ? alpha : 1));
  const p = state.prevPose;
  const c = state.currPose;

  // Shortest-angle yaw interpolation
  let dYaw = c.yaw - p.yaw;
  while (dYaw > Math.PI) dYaw -= Math.PI * 2;
  while (dYaw < -Math.PI) dYaw += Math.PI * 2;

  const lerp = (v0: number, v1: number) => v0 + (v1 - v0) * a;
  return {
    x: lerp(p.x, c.x),
    y: lerp(p.y, c.y),
    z: lerp(p.z, c.z),
    yaw: p.yaw + dYaw * a,
    pitch: lerp(p.pitch, c.pitch),
    roll: lerp(p.roll, c.roll),
    steerWheelAngleRad: lerp(p.steerWheelAngleRad, c.steerWheelAngleRad),
    wheelOffsetY: {
      FL: lerp(p.wheelOffsetY.FL, c.wheelOffsetY.FL),
      FR: lerp(p.wheelOffsetY.FR, c.wheelOffsetY.FR),
      RL: lerp(p.wheelOffsetY.RL, c.wheelOffsetY.RL),
      RR: lerp(p.wheelOffsetY.RR, c.wheelOffsetY.RR),
    },
    wheelSpinRad: {
      FL: lerp(p.wheelSpinRad.FL, c.wheelSpinRad.FL),
      FR: lerp(p.wheelSpinRad.FR, c.wheelSpinRad.FR),
      RL: lerp(p.wheelSpinRad.RL, c.wheelSpinRad.RL),
      RR: lerp(p.wheelSpinRad.RR, c.wheelSpinRad.RR),
    },
    wheelSteerRad: {
      FL: lerp(p.wheelSteerRad.FL, c.wheelSteerRad.FL),
      FR: lerp(p.wheelSteerRad.FR, c.wheelSteerRad.FR),
      RL: lerp(p.wheelSteerRad.RL, c.wheelSteerRad.RL),
      RR: lerp(p.wheelSteerRad.RR, c.wheelSteerRad.RR),
    },
  };
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function sanitize(v: number, fallback = 0): number {
  return Number.isFinite(v) ? v : fallback;
}

/**
 * Advances the virtual Volvo 240 physics simulation by exactly one fixed step (recommended dt = 1/60 s).
 */
export function stepVehiclePhysics(
  state: VehiclePhysicsState,
  rawDt: number,
  input: VehicleControlInput,
  querySurface: SurfaceQueryFn,
  barrier?: RoadBarrierConstraint | null,
  config: VehiclePhysicsConfig = VOLVO_240_PHYSICS_CONFIG,
): VehiclePhysicsStepResult {
  const dt = clamp(Number.isFinite(rawDt) ? rawDt : 0, 0, 1 / 30);
  if (dt <= 0) {
    return {
      distanceDeltaM: 0,
      barrierHit: false,
      barrierImpactSpeedMps: 0,
      shiftedGear: false,
      fuelBurnedL: 0,
    };
  }

  // Snapshot previous pose for render interpolation
  state.prevPose = capturePose(state);

  const prevX = state.x;
  const prevZ = state.z;

  // Basis vectors: chassis +Z is forward, +X is LEFT (matching Volvo240.glb)
  const sinY = Math.sin(state.yaw);
  const cosY = Math.cos(state.yaw);
  const fwdX = sinY;
  const fwdZ = cosY;
  const leftX = cosY;
  const leftZ = -sinY;

  // Current local forward & lateral (left-positive) velocities
  let vFwd = state.vx * fwdX + state.vz * fwdZ;
  let vLeft = state.vx * leftX + state.vz * leftZ;

  // 1. Control Arbitration (strictly disable manual driving when locked or vision obscured)
  let throttle = 0;
  let brake = 0;
  let steerTarget = 0; // -1 = steer left, +1 = steer right
  let handbrake = input.handbrake;

  if (input.visionAutopilot || input.drivingLocked) {
    handbrake = false;
    const targetSpeed = input.autopilotTargetSpeedMps ?? 15.8; // ~57 km/h calm autopilot
    const speedErr = targetSpeed - vFwd;
    throttle = speedErr > 0.4 ? clamp(speedErr * 0.16, 0, 0.55) : 0;
    brake = speedErr < -0.6 ? clamp(-speedErr * 0.18, 0, 0.45) : 0;

    if (barrier) {
      const targetLat = input.autopilotTargetLateralM ?? 1.25;
      const hasCurvedFrame =
        barrier.roadPointX !== undefined &&
        barrier.roadPointZ !== undefined &&
        barrier.rightX !== undefined &&
        barrier.rightZ !== undefined &&
        barrier.roadYawRad !== undefined;
      const curLat = hasCurvedFrame
        ? (state.x - barrier.roadPointX!) * barrier.rightX! +
          (state.z - barrier.roadPointZ!) * barrier.rightZ!
        : state.x - barrier.roadCenterX;
      const desiredRoadYaw = hasCurvedFrame
        ? barrier.roadYawRad!
        : Math.PI - Math.atan(barrier.roadTangentX);
      let yawErr = desiredRoadYaw - state.yaw;
      while (yawErr > Math.PI) yawErr -= Math.PI * 2;
      while (yawErr < -Math.PI) yawErr += Math.PI * 2;
      const latCorrection = clamp((targetLat - curLat) * 0.22, -0.35, 0.35);
      // Turning right decreases yaw in our (sin(yaw), cos(yaw)) basis; steerTarget +1 = right
      steerTarget = clamp(-yawErr * 1.4 + latCorrection, -0.5, 0.5);
    }
  } else {
    throttle = clamp(input.throttle, 0, 1);
    brake = clamp(input.brake, 0, 1);
    steerTarget = clamp(input.steer, -1, 1);
  }

  // 2. Speed-Sensitive Steering Angle Limit
  const absSpeed = Math.abs(vFwd);
  const speedBlend = clamp(absSpeed / 28, 0, 1);
  const maxSteerAtSpeed =
    config.maxSteerLowSpeedRad +
    (config.maxSteerHighSpeedRad - config.maxSteerLowSpeedRad) * (speedBlend * speedBlend);

  const steerLerp = 1 - Math.exp(-9.5 * dt);
  state.steerInputSmoothed += (steerTarget - state.steerInputSmoothed) * steerLerp;
  // Positive steerInputSmoothed (+1 = right) steers front wheels to the RIGHT -> negative Y rotation in +Z forward frame
  const targetWheelSteerRad = -state.steerInputSmoothed * maxSteerAtSpeed;
  const maxDeltaSteer = config.steerRateRadPerS * dt;
  state.frontWheelSteerRad += clamp(
    targetWheelSteerRad - state.frontWheelSteerRad,
    -maxDeltaSteer,
    maxDeltaSteer,
  );
  // Multi-turn steering wheel visual angle (~2.4 turns lock-to-lock, ~450 deg each way)
  state.steeringWheelAngleRad = -(state.frontWheelSteerRad / config.maxSteerLowSpeedRad) * (Math.PI * 2.1);

  state.throttlePedal = throttle;
  state.brakePedal = brake;

  // 3. 5-Speed Drivetrain, Clutch Engagement & Optional Automatic Shift Assist
  if (state.shiftCooldownS > 0) {
    state.shiftCooldownS = Math.max(0, state.shiftCooldownS - dt);
  }

  let shiftedGear = false;
  const canDrive = input.ignitionOn && state.fuelL > 0.001;

  if (!input.drivingLocked && !input.visionAutopilot) {
    if (input.shiftUp && state.shiftCooldownS <= 0 && state.gear < 5) {
      state.gear += 1;
      state.shiftCooldownS = 0.28;
      shiftedGear = true;
    } else if (input.shiftDown && state.shiftCooldownS <= 0 && state.gear > -1) {
      state.gear -= 1;
      state.shiftCooldownS = 0.28;
      shiftedGear = true;
    }
  }

  // Automatic Shift Assist (default ON so players never stall or get stuck in Neutral/Reverse)
  if (input.autoShiftAssist && state.shiftCooldownS <= 0) {
    if (throttle > 0.05 && state.gear <= 0 && vFwd >= -0.4) {
      state.gear = 1;
      state.shiftCooldownS = 0.25;
      shiftedGear = true;
    } else if (brake > 0.5 && throttle < 0.05 && vFwd <= 0.25 && !input.visionAutopilot && !input.drivingLocked) {
      // Allow reverse only when nearly stopped and holding brake/reverse
      if (state.gear >= 0 && vFwd <= 0.1) {
        state.gear = -1;
        state.shiftCooldownS = 0.35;
        shiftedGear = true;
      }
    } else if (state.gear >= 1) {
      if (state.engineRPM > 4650 && state.gear < 5 && throttle > 0.15) {
        state.gear += 1;
        state.shiftCooldownS = 0.32;
        shiftedGear = true;
      } else if (state.engineRPM < 1650 && state.gear > 1) {
        state.gear -= 1;
        state.shiftCooldownS = 0.32;
        shiftedGear = true;
      }
    }
  }

  // Reverse driving remap when in gear -1 with autoShiftAssist
  let driveThrottle = throttle;
  let effectiveBrake = brake;
  if (input.autoShiftAssist && state.gear === -1) {
    if (brake > 0.1 && throttle < 0.05) {
      driveThrottle = brake * 0.55;
      effectiveBrake = 0;
    } else if (throttle > 0.1) {
      state.gear = 1;
      shiftedGear = true;
    }
  }

  const gearRatio = config.gearRatios[state.gear] ?? 0;
  const totalRatio = gearRatio * config.finalDriveRatio;
  const wheelRpmFromGround = (vFwd / (2 * Math.PI * config.wheelRadiusM)) * 60;
  const clutchSlip = state.shiftCooldownS > 0.12 ? 0.85 : clamp(input.clutch ?? 0, 0, 1);
  state.clutchPedal = clutchSlip;

  if (!canDrive) {
    state.engineRPM += (0 - state.engineRPM) * (1 - Math.exp(-5.5 * dt));
    state.engineLoad = 0;
  } else if (state.gear === 0 || clutchSlip > 0.7) {
    const freeRevTarget = config.idleRpm + driveThrottle * 4100;
    state.engineRPM += (freeRevTarget - state.engineRPM) * (1 - Math.exp(-5.0 * dt));
    state.engineLoad = driveThrottle * 0.35;
  } else {
    const coupledRpm = Math.abs(wheelRpmFromGround * totalRatio);
    const launchSlipRpm = config.idleRpm + driveThrottle * 1450;
    const targetRpm = clamp(Math.max(coupledRpm, launchSlipRpm), config.idleRpm, config.redlineRpm);
    state.engineRPM += (targetRpm - state.engineRPM) * (1 - Math.exp(-10 * dt));
    state.engineLoad = clamp(driveThrottle * 0.85 + 0.12, 0.08, 1);
  }

  // 4. Independent 4-Wheel Raycast Suspension Contacts
  const wheelIds: WheelId[] = ['FL', 'FR', 'RL', 'RR'];
  let totalVerticalForceN = 0;
  let avgGroundY = 0;
  let groundedCount = 0;
  let maxSuspVel = 0;
  let frictionSum = 0;
  let rollingSum = 0;
  const surfaceCounts: Record<SurfaceType, number> = {
    asphalt: 0,
    wet_asphalt: 0,
    gravel: 0,
    shoulder: 0,
  };

  for (const id of wheelIds) {
    const w = state.wheels[id];
    const wx = state.x + leftX * w.localX + fwdX * w.localZ;
    const wz = state.z + leftZ * w.localX + fwdZ * w.localZ;
    const sample = querySurface(wx, wz);

    // Wheel hub nominal height above chassis base + body pitch/roll contribution
    const pitchDrop = -w.localZ * Math.sin(state.pitch);
    const rollDrop = w.localX * Math.sin(state.roll);
    const wheelMountY = state.y + config.wheelRadiusM + pitchDrop + rollDrop;
    const contactBottomY = wheelMountY - config.wheelRadiusM;
    const rawCompression = sample.groundY + config.suspensionRestM - contactBottomY;

    const prevComp = w.compressionM;
    if (rawCompression > 0) {
      w.grounded = true;
      groundedCount += 1;
      avgGroundY += sample.groundY;
      w.compressionM = clamp(rawCompression, 0, config.suspensionMaxTravelM);
      w.compressionVelMps = clamp((w.compressionM - prevComp) / dt, -3.5, 3.5);
      const springF = w.compressionM * config.springStiffnessNPerM;
      const damperF = w.compressionVelMps * config.damperNPerMps;
      w.normalForceN = Math.max(0, springF + damperF);
    } else {
      w.grounded = false;
      w.compressionM = 0;
      w.compressionVelMps = clamp((0 - prevComp) / dt, -3.5, 3.5);
      w.normalForceN = 0;
    }

    w.visualOffsetY = clamp(w.compressionM - config.suspensionRestM * 0.52, -0.075, 0.085);
    w.surface = sample.surface;
    w.worldX = wx;
    w.worldY = sample.groundY;
    w.worldZ = wz;

    surfaceCounts[sample.surface] += 1;
    frictionSum += sample.frictionMu;
    rollingSum += sample.rollingResistance;
    totalVerticalForceN += w.normalForceN;
    maxSuspVel = Math.max(maxSuspVel, Math.abs(w.compressionVelMps));

    // Wheel steering (Ackermann-inspired subtle inner/outer bias on front wheels)
    if (id === 'FL' || id === 'FR') {
      const ack = id === 'FL' ? (state.frontWheelSteerRad > 0 ? 1.04 : 0.96) : state.frontWheelSteerRad < 0 ? 1.04 : 0.96;
      w.steerAngleRad = state.frontWheelSteerRad * ack;
    } else {
      w.steerAngleRad = 0;
    }
  }

  // Pick dominant road surface
  let domSurface: SurfaceType = 'wet_asphalt';
  let bestCount = -1;
  for (const s of ['asphalt', 'wet_asphalt', 'gravel', 'shoulder'] as SurfaceType[]) {
    if (surfaceCounts[s] > bestCount) {
      bestCount = surfaceCounts[s];
      domSurface = s;
    }
  }
  state.dominantSurface = domSurface;
  state.maxSuspensionVel = maxSuspVel;

  const avgFrictionMu = frictionSum / 4;
  const avgRolling = rollingSum / 4;

  // Vertical heave integration (clamped to prevent ground penetration or sky launches)
  const gravityN = config.massKg * 9.81;
  const netVerticalAccel = clamp((totalVerticalForceN - gravityN) / config.massKg, -18, 18);
  state.vy = (state.vy + netVerticalAccel * dt) * Math.exp(-3.2 * dt);
  state.y += state.vy * dt;
  const refGroundY = groundedCount > 0 ? avgGroundY / groundedCount : querySurface(state.x, state.z).groundY;
  // Softly enforce ground floor & max suspension droop so chassis never clips through road
  const minChassisY = refGroundY - 0.05;
  const maxChassisY = refGroundY + 0.14;
  if (state.y < minChassisY) {
    state.y = minChassisY;
    if (state.vy < 0) state.vy = 0;
  } else if (state.y > maxChassisY) {
    state.y = maxChassisY;
    if (state.vy > 0) state.vy *= 0.3;
  }

  // 5. Longitudinal Forces (Drive, Engine Braking, Service Brake, Handbrake, Drag, Rolling)
  let driveForceN = 0;
  if (canDrive && state.gear !== 0 && clutchSlip < 0.7) {
    const engineTorque = evaluateEngineTorqueNm(state.engineRPM);
    const wheelTorque = engineTorque * driveThrottle * totalRatio * 0.84;
    driveForceN = wheelTorque / config.wheelRadiusM;
    // Gentle engine braking when lifting off throttle
    if (driveThrottle < 0.05 && Math.abs(vFwd) > 0.5) {
      driveForceN -= Math.sign(vFwd) * (160 + Math.abs(totalRatio) * 34);
    }
  }

  // Clamp longitudinal traction by rear-axle tire grip limit
  const rearLoadN = Math.max(2200, state.wheels.RL.normalForceN + state.wheels.RR.normalForceN);
  const maxRearTractionN = rearLoadN * avgFrictionMu * 1.15;
  const rawDriveForce = driveForceN;
  driveForceN = clamp(driveForceN, -maxRearTractionN, maxRearTractionN);
  const longitudinalSlip = clamp(Math.abs(rawDriveForce - driveForceN) / Math.max(1000, maxRearTractionN), 0, 1);

  // Road slope force from front vs rear wheel heights
  const frontGroundY = (state.wheels.FL.worldY + state.wheels.FR.worldY) * 0.5;
  const rearGroundY = (state.wheels.RL.worldY + state.wheels.RR.worldY) * 0.5;
  const slopeSin = clamp((frontGroundY - rearGroundY) / config.wheelbaseM, -0.35, 0.35);
  const slopeForceN = -gravityN * slopeSin;

  // Aero drag + rolling resistance
  const aeroDragN = -0.5 * 1.225 * config.dragCoeff * config.frontalAreaM2 * vFwd * Math.abs(vFwd);
  const rollingForceN = Math.abs(vFwd) > 0.05 ? -Math.sign(vFwd) * gravityN * avgRolling : 0;

  // Service brake + handbrake (opposes current velocity cleanly without reversing direction on stop)
  const totalBrakeN =
    effectiveBrake * config.maxBrakeForceN + (handbrake ? config.handbrakeForceN : 0);

  let accelFwd = (driveForceN + slopeForceN + aeroDragN + rollingForceN) / config.massKg;
  if (totalBrakeN > 0) {
    const brakeDecel = totalBrakeN / config.massKg;
    if (Math.abs(vFwd) <= brakeDecel * dt + 0.05) {
      vFwd = 0;
      accelFwd = 0;
    } else {
      accelFwd -= Math.sign(vFwd) * brakeDecel;
    }
  }

  vFwd += accelFwd * dt;
  // Cap realistic virtual top speed (~148 km/h forward, ~26 km/h reverse)
  vFwd = clamp(vFwd, -7.2, 41.2);
  if (Math.abs(vFwd) < 0.03 && driveThrottle < 0.02) {
    vFwd = 0;
  }

  // 6. Bicycle + Load-Sensitive Lateral Tire Model & Yaw Stability
  const steerRad = state.frontWheelSteerRad;
  let lateralAccel = 0;
  let maxSlip = longitudinalSlip;

  if (Math.abs(vFwd) > 0.2) {
    // Desired kinematic yaw rate from wheelbase and front steer angle
    const kinematicYawRate = (vFwd / config.wheelbaseM) * Math.tan(steerRad);
    // Understeer / tire grip limit based on surface friction
    const maxLatAccel = Math.max(2.5, avgFrictionMu * 9.81 * (handbrake ? 0.55 : 0.92));
    const maxYawRate = maxLatAccel / Math.max(3.0, Math.abs(vFwd));
    const clampedTargetYawRate = clamp(kinematicYawRate, -maxYawRate, maxYawRate);

    const yawResponse = avgFrictionMu * (handbrake ? 4.2 : 8.8);
    state.yawRate += (clampedTargetYawRate - state.yawRate) * (1 - Math.exp(-yawResponse * dt));

    // Lateral velocity & slip angle damping
    lateralAccel = clamp(vFwd * state.yawRate, -maxLatAccel, maxLatAccel);
    const latGripDamp = avgFrictionMu * (handbrake ? 3.5 : 10.5);
    vLeft += (-vLeft * latGripDamp - state.yawRate * 0.18) * dt;

    const slipAngle = Math.atan2(Math.abs(vLeft), Math.max(1.5, Math.abs(vFwd)));
    const latSlip = clamp(slipAngle / 0.35 + Math.abs(kinematicYawRate - clampedTargetYawRate) * 0.4, 0, 1);
    maxSlip = Math.max(maxSlip, latSlip);
  } else {
    state.yawRate *= Math.exp(-12 * dt);
    vLeft *= Math.exp(-14 * dt);
  }
  state.maxTireSlip = clamp(maxSlip, 0, 1);

  // Update yaw & world velocity
  state.yaw += state.yawRate * dt;
  const newSinY = Math.sin(state.yaw);
  const newCosY = Math.cos(state.yaw);
  const newFwdX = newSinY;
  const newFwdZ = newCosY;
  const newLeftX = newCosY;
  const newLeftZ = -newSinY;

  state.vx = newFwdX * vFwd + newLeftX * vLeft;
  state.vz = newFwdZ * vFwd + newLeftZ * vLeft;

  // Integrate XZ with anti-tunneling sub-clamp
  const maxStepDisp = 1.6; // <= 1.6m per 60Hz tick (~345 km/h ceiling)
  const dx = clamp(state.vx * dt, -maxStepDisp, maxStepDisp);
  const dz = clamp(state.vz * dt, -maxStepDisp, maxStepDisp);
  state.x += dx;
  state.z += dz;

  // 7. Dynamic Chassis Pitch (squat/dive + road grade) & Roll (cornering lean)
  const targetPitch = clamp(-accelFwd * 0.0048 - slopeSin * 0.72, -0.09, 0.09);
  const targetRoll = clamp(lateralAccel * 0.0092, -0.11, 0.11);
  // Spring-damper body pitch & roll
  const pitchSpring = (targetPitch - state.pitch) * 42 - state.pitchRate * 9.5;
  const rollSpring = (targetRoll - state.roll) * 38 - state.rollRate * 8.8;
  state.pitchRate = clamp(state.pitchRate + pitchSpring * dt, -2.0, 2.0);
  state.rollRate = clamp(state.rollRate + rollSpring * dt, -2.0, 2.0);
  state.pitch = clamp(state.pitch + state.pitchRate * dt, -0.14, 0.14);
  state.roll = clamp(state.roll + state.rollRate * dt, -0.16, 0.16);

  // 8. Roadside Barrier / Guardrail Collision Proxy Resolution (stable, anti-tunneling, no flips)
  let barrierHit = false;
  let barrierImpactSpeedMps = 0;
  if (barrier) {
    const proxyHalfW = config.bodyWidthM * 0.5;
    const maxCenterOffset = Math.max(1.2, barrier.barrierLimitM - proxyHalfW * 0.55);
    const hasCurvedFrame =
      barrier.roadPointX !== undefined &&
      barrier.roadPointZ !== undefined &&
      barrier.rightX !== undefined &&
      barrier.rightZ !== undefined &&
      barrier.roadYawRad !== undefined;

    if (hasCurvedFrame) {
      const rx = barrier.rightX!;
      const rz = barrier.rightZ!;
      const dxR = state.x - barrier.roadPointX!;
      const dzR = state.z - barrier.roadPointZ!;
      const offset = dxR * rx + dzR * rz;

      if (Math.abs(offset) > maxCenterOffset) {
        const side = Math.sign(offset);
        const excess = Math.abs(offset) - maxCenterOffset;
        state.x -= side * rx * excess;
        state.z -= side * rz * excess;

        const outwardVel = (state.vx * rx + state.vz * rz) * side;
        if (outwardVel > 0.35) {
          barrierHit = true;
          barrierImpactSpeedMps = outwardVel;
          state.vx -= side * rx * outwardVel * 1.25;
          state.vz -= side * rz * outwardVel * 1.25;
          // Damp tangential speed slightly on scrape
          state.vx *= 0.92;
          state.vz *= 0.92;
          state.yawRate *= 0.35;
          let dYaw = barrier.roadYawRad! - state.yaw;
          while (dYaw > Math.PI) dYaw -= Math.PI * 2;
          while (dYaw < -Math.PI) dYaw += Math.PI * 2;
          state.yaw += dYaw * 0.22;
        } else {
          // Remove outward velocity component gently
          const latVel = state.vx * rx + state.vz * rz;
          state.vx -= rx * latVel * 0.5;
          state.vz -= rz * latVel * 0.5;
        }
      }
    } else {
      const offset = state.x - barrier.roadCenterX;
      if (Math.abs(offset) > maxCenterOffset) {
        const side = Math.sign(offset);
        state.x = barrier.roadCenterX + side * maxCenterOffset;
        const outwardVel = state.vx * side;
        if (outwardVel > 0.35) {
          barrierHit = true;
          barrierImpactSpeedMps = outwardVel;
          // Damped elastic slide back onto road without erratic bounce or flip
          state.vx -= side * outwardVel * 1.25;
          state.vz *= 0.88;
          state.yawRate *= 0.35;
          // Gently realign yaw slightly back toward road tangent
          const roadYaw = Math.PI - Math.atan(barrier.roadTangentX);
          let dYaw = roadYaw - state.yaw;
          while (dYaw > Math.PI) dYaw -= Math.PI * 2;
          while (dYaw < -Math.PI) dYaw += Math.PI * 2;
          state.yaw += dYaw * 0.22;
        } else {
          state.vx *= 0.5;
        }
      }
    }
  }

  // 9. Update Wheel Spin Angles (positive +X rotation rolls wheels forward along +Z chassis axis!)
  const wheelAngVel = vFwd / config.wheelRadiusM;
  for (const id of wheelIds) {
    const w = state.wheels[id];
    const rearLock = (id === 'RL' || id === 'RR') && handbrake;
    w.angularVelRadPerS = rearLock ? 0 : wheelAngVel;
    w.spinAngleRad += w.angularVelRadPerS * dt;
    w.slipRatio = longitudinalSlip;
    w.slipAngleRad = Math.atan2(vLeft, Math.max(1.5, Math.abs(vFwd)));
  }

  // 10. Realistic Fuel Consumption (~10 L/100 km moving + tiny idle draw, strictly >= 0)
  const distDeltaM = Math.hypot(state.x - prevX, state.z - prevZ);
  let fuelBurnedL = 0;
  if (canDrive) {
    // 10 L / 100 km = 0.00010 L/m baseline scaled gently by engine load (~1.87 L over 18.7 km)
    const distanceFuelL = distDeltaM * 0.000095 * (0.72 + state.engineLoad * 0.45);
    const idleFuelL = 0.00018 * dt;
    fuelBurnedL = Math.min(state.fuelL, distanceFuelL + idleFuelL);
    state.fuelL = Math.max(0, state.fuelL - fuelBurnedL);
  }

  // Coolant temperature approaches 88C when running, cools slowly when off
  const targetCoolant = canDrive ? 86 + state.engineLoad * 8 : 52;
  state.coolantTempC += (targetCoolant - state.coolantTempC) * (1 - Math.exp(-0.08 * dt));

  // NaN / Infinity safety guard (prevents physics corruption)
  state.x = sanitize(state.x, prevX);
  state.y = sanitize(state.y, refGroundY);
  state.z = sanitize(state.z, prevZ);
  state.vx = sanitize(state.vx, 0);
  state.vy = sanitize(state.vy, 0);
  state.vz = sanitize(state.vz, 0);
  state.yaw = sanitize(state.yaw, 0);
  state.pitch = sanitize(state.pitch, 0);
  state.roll = sanitize(state.roll, 0);
  state.forwardSpeedMps = sanitize(vFwd, 0);
  state.lateralSpeedMps = sanitize(vLeft, 0);
  state.speedKmh = Math.abs(state.forwardSpeedMps) * 3.6;

  state.currPose = capturePose(state);

  return {
    distanceDeltaM: distDeltaM,
    barrierHit,
    barrierImpactSpeedMps,
    shiftedGear,
    fuelBurnedL,
  };
}
