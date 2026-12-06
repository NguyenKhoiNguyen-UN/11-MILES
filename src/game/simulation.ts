import {
  METERS_PER_MILE,
  TOTAL_DISTANCE_METERS,
  TOTAL_MILES,
  getMileConfig,
} from './miles';
import type {
  HazardEntity,
  HazardType,
  HudSnapshot,
  InputState,
  SimulationEvents,
  SimulationState,
} from './types';

export const ROAD_HALF_WIDTH = 4.0;
export const SHOULDER_LIMIT = 5.4;
export const MAX_SPEED_KMH = 112;
export const CRUISE_SPEED_KMH = 62;

/**
 * Deterministic winding forest highway centerline X coordinate as a function of world Z distance.
 * Gently curves early on and gets slightly more winding in mid miles, then straightens at Mile 11
 * so the player can survive driving blind through the Red Light!
 */
export function getRoadCenterX(zMeters: number): number {
  const mileProgress = zMeters / METERS_PER_MILE;
  // Straighten road gently in the final 0.7 mile so driving blind in Mile 11 is fair
  const straightenFactor =
    mileProgress > 10.15
      ? Math.max(0, 1 - (mileProgress - 10.15) / 0.55)
      : 1;

  const curve =
    Math.sin(zMeters * 0.014) * 7.5 +
    Math.sin(zMeters * 0.0055 + 1.1) * 11.0;

  return curve * straightenFactor;
}

/**
 * Derivative dX/dZ of road centerline for steering alignment and heading tangent.
 */
export function getRoadTangentX(zMeters: number): number {
  const eps = 0.5;
  return (getRoadCenterX(zMeters + eps) - getRoadCenterX(zMeters - eps)) / (2 * eps);
}

/**
 * Subtle rolling elevation of the forest road.
 */
export function getRoadElevationY(zMeters: number): number {
  return Math.sin(zMeters * 0.012) * 0.12;
}

export function createInitialState(wishText = ''): SimulationState {
  return {
    phase: 'title',
    wishText: wishText.trim() || 'Tìm lại điều đã đánh mất',
    elapsedTime: 0,
    distanceMeters: 0,
    currentMile: 1,
    speedKmh: 0,
    lateralOffset: 1.4, // Start comfortably in the right lane
    steerAngle: 0,
    sanity: 100,
    hull: 3,
    cabinTempC: 16,
    switches: {
      headlights: true,
      heater: false,
      radio: false,
      doorsLocked: false,
      eyesClosed: false,
    },
    hazards: [],
    nextHazardId: 1,
    spawnCooldown: 3.5, // Safe opening window so player settles in
    knockTimer: 0,
    knockIntensity: 0,
    redLightProximity: 0,
    vhsGlitch: 0,
    cameraTrauma: 0,
    hitstopTimer: 0,
    warningMessage: null,
    warningSeverity: 'info',
    warningTimer: 0,
    defeatReason: null,
    rulesBrokenCount: 0,
    offRoadTime: 0,
    mileAnnounceTimer: 4.5,
  };
}

export function startNewRun(state: SimulationState, wishText?: string): void {
  const fresh = createInitialState(wishText ?? state.wishText);
  Object.assign(state, fresh);
  state.phase = 'playing';
  state.speedKmh = 46; // Gentle rolling start so the game survives first seconds without input
  state.warningMessage = getMileConfig(1).ruleHint;
  state.warningSeverity = 'info';
  state.warningTimer = 5.0;
}

function chooseHazardType(mile: number, rng: () => number): HazardType {
  const r = rng();
  if (mile === 9 && r < 0.48) return 'pale_entity';
  if (mile >= 7 && r < 0.38) return 'crosser';
  if (mile >= 4 && r < 0.65) return 'deadwood';
  return 'watcher';
}

export function spawnHazardForMile(
  state: SimulationState,
  rng: () => number = Math.random,
): HazardEntity {
  const type = chooseHazardType(state.currentMile, rng);
  const spawnAhead = 95 + rng() * 30;
  let laneOffset = 0;
  let targetLaneOffset = 0;
  let crossSpeed = 0;
  let telegraphTimer = 0;
  let scale = 1.0;

  if (type === 'watcher') {
    const side = rng() < 0.5 ? -1 : 1;
    // Stands eerily close to asphalt shoulder
    laneOffset = side * (ROAD_HALF_WIDTH - 0.15 + rng() * 1.0);
    targetLaneOffset = laneOffset;
    scale = 0.95 + rng() * 0.25;
  } else if (type === 'deadwood') {
    // Blocks left or right lane
    const lane = rng() < 0.5 ? -1.75 : 1.75;
    laneOffset = lane;
    targetLaneOffset = lane;
    scale = 0.9 + rng() * 0.25;
  } else if (type === 'crosser') {
    const side = rng() < 0.5 ? -1 : 1;
    laneOffset = side * (ROAD_HALF_WIDTH + 1.2);
    targetLaneOffset = -side * (ROAD_HALF_WIDTH + 1.5);
    crossSpeed = 4.2 + rng() * 1.6;
    telegraphTimer = 0.55; // Clear visual + audio telegraph before dashing
    scale = 1.0;
  } else {
    // pale_entity stands directly in the center/right lane in Mile 9
    laneOffset = (rng() - 0.5) * 1.8;
    targetLaneOffset = laneOffset;
    scale = 1.15;
  }

  const entity: HazardEntity = {
    id: state.nextHazardId++,
    type,
    z: state.distanceMeters + spawnAhead,
    laneOffset,
    targetLaneOffset,
    crossSpeed,
    telegraphTimer,
    active: true,
    hit: false,
    scale,
    facing: laneOffset > 0 ? -1 : 1,
  };

  state.hazards.push(entity);
  return entity;
}

export function stepSimulation(
  state: SimulationState,
  rawDt: number,
  input: InputState,
  rng: () => number = Math.random,
): SimulationEvents {
  const events: SimulationEvents = {
    collided: false,
    collisionSeverity: 0,
    mileChanged: null,
    radioForcedOn: false,
    knockPulse: false,
    ruleWarning: null,
    crosserTelegraph: false,
    entityWhisper: false,
  };

  const dt = Math.min(Math.max(rawDt, 0), 0.05);
  if (state.phase !== 'playing') {
    return events;
  }

  // Decay visual trauma and glitch in real time even during hitstop
  state.cameraTrauma = Math.max(0, state.cameraTrauma - dt * 1.65);
  state.vhsGlitch = Math.max(0, state.vhsGlitch - dt * 1.25);

  if (state.hitstopTimer > 0) {
    state.hitstopTimer = Math.max(0, state.hitstopTimer - dt);
    return events;
  }

  state.elapsedTime += dt;
  state.switches.eyesClosed = input.closeEyes;

  if (state.mileAnnounceTimer > 0) {
    state.mileAnnounceTimer = Math.max(0, state.mileAnnounceTimer - dt);
  }
  if (state.warningTimer > 0) {
    state.warningTimer = Math.max(0, state.warningTimer - dt);
    if (state.warningTimer === 0) {
      state.warningMessage = null;
    }
  }

  const mileConfig = getMileConfig(state.currentMile);

  // 1. Speed & Longitudinal Kinematics
  // Safety constraint: during any loss-of-vision sequence, manual driving input is disabled
  // and automatic speed + lane-centering control guides the car smoothly.
  const visionAutopilot = input.closeEyes;
  const accelRate = visionAutopilot
    ? 0
    : input.accelerate
      ? 28
      : input.brake
        ? -48
        : 0;
  const targetIdle = visionAutopilot ? 58 : 38;
  if (accelRate !== 0) {
    state.speedKmh += accelRate * dt;
  } else {
    const diff = targetIdle - state.speedKmh;
    state.speedKmh += diff * Math.min(1, dt * (visionAutopilot ? 2.2 : 0.65));
  }

  // Off-road gravel drag
  const isOffRoad = Math.abs(state.lateralOffset) > ROAD_HALF_WIDTH - 0.35;
  if (isOffRoad) {
    state.speedKmh = Math.max(15, state.speedKmh - 16 * dt);
    state.cameraTrauma = Math.max(state.cameraTrauma, 0.14);
    state.offRoadTime += dt;
  } else {
    state.offRoadTime = Math.max(0, state.offRoadTime - dt * 2);
  }

  state.speedKmh = Math.max(0, Math.min(MAX_SPEED_KMH, state.speedKmh));

  const speedMps = (state.speedKmh * 1000) / 3600;
  const dz = speedMps * dt;
  state.distanceMeters += dz;

  // 2. Steering & Lateral Movement
  const steerInput = visionAutopilot
    ? 0
    : (input.steerRight ? 1 : 0) - (input.steerLeft ? 1 : 0);
  const steerLerp = 1 - Math.exp(-9 * dt);
  state.steerAngle += (steerInput - state.steerAngle) * steerLerp;

  // Gentle curve centrifugal push so curves feel physical without throwing player off-road unfairly
  const tangent = getRoadTangentX(state.distanceMeters);
  const centrifugalDrift = visionAutopilot ? 0 : -tangent * (speedMps * 0.045);

  if (visionAutopilot) {
    // Automatic lane-centering toward the right lane while vision is obscured
    const autoTargetOffset = 1.2;
    state.lateralOffset +=
      (autoTargetOffset - state.lateralOffset) * (1 - Math.exp(-3.5 * dt));
  } else {
    const lateralSpeed =
      state.steerAngle * (4.6 + (state.speedKmh / MAX_SPEED_KMH) * 2.2);
    state.lateralOffset += (lateralSpeed + centrifugalDrift) * dt;
  }
  state.lateralOffset = Math.max(-SHOULDER_LIMIT, Math.min(SHOULDER_LIMIT, state.lateralOffset));

  // Hard guardrail bounce at extreme shoulder
  if (Math.abs(state.lateralOffset) >= SHOULDER_LIMIT - 0.02 && state.speedKmh > 25) {
    state.cameraTrauma = Math.max(state.cameraTrauma, 0.32);
    state.speedKmh *= 0.96;
  }

  // 3. Mile Progression & Victory Check
  if (state.distanceMeters >= TOTAL_DISTANCE_METERS) {
    state.distanceMeters = TOTAL_DISTANCE_METERS;
    state.phase = 'victory';
    state.warningMessage = null;
    state.vhsGlitch = 0.25;
    return events;
  }

  const newMile = Math.min(
    TOTAL_MILES,
    Math.floor(state.distanceMeters / METERS_PER_MILE) + 1,
  );
  if (newMile !== state.currentMile) {
    state.currentMile = newMile;
    const nextCfg = getMileConfig(newMile);
    events.mileChanged = newMile;
    state.mileAnnounceTimer = 4.6;
    state.warningMessage = nextCfg.ruleHint;
    state.warningSeverity = 'info';
    state.warningTimer = 5.5;
    state.vhsGlitch = Math.max(state.vhsGlitch, 0.45);

    // Supernatural trigger: Mile 3 turns the radio ON by itself!
    if (nextCfg.forceRadioOn && !state.switches.radio) {
      state.switches.radio = true;
      events.radioForcedOn = true;
      state.warningMessage = 'RADIO TỰ BẬT! Tắt ngay [R] — đừng nghe nó!';
      state.warningSeverity = 'danger';
      state.warningTimer = 6.0;
    }

    // Supernatural trigger: Mile 6 unlocks doors slightly before knocking
    if (newMile === 6 && state.switches.doorsLocked) {
      state.switches.doorsLocked = false;
    }
  }

  const activeCfg = getMileConfig(state.currentMile);

  // 4. Cabin Temperature Physics
  const heaterBoost = state.switches.heater ? 26 : 0;
  const targetTemp = activeCfg.ambientTempC + heaterBoost;
  state.cabinTempC += (targetTemp - state.cabinTempC) * (1 - Math.exp(-0.28 * dt));

  let sanityDrainPerSec = 0;
  let activeDangerMsg: string | null = null;

  // Freezing check
  if (state.cabinTempC < -2) {
    sanityDrainPerSec += 4.2;
    activeDangerMsg = 'CABIN ĐÓNG BĂNG! Bật máy sưởi [H] ngay!';
  }

  // Overheating check (Mile 8 Furnace)
  if (activeCfg.heaterForbidden && state.switches.heater) {
    sanityDrainPerSec += 7.5;
    activeDangerMsg = 'QUÁ NÓNG! Tắt máy sưởi [H] ngay lập tức!';
    state.vhsGlitch = Math.max(state.vhsGlitch, 0.4);
  } else if (state.cabinTempC > 46) {
    sanityDrainPerSec += 5.0;
    activeDangerMsg = 'NHIỆT ĐỘ NGUY HIỂM! Tắt máy sưởi [H]!';
  }

  // Radio rule check (Mile 3, 7, 9, 10, 11)
  if (activeCfg.radioForbidden && state.switches.radio) {
    sanityDrainPerSec += 8.8;
    activeDangerMsg = 'TIẾNG THÌ THẦM TRONG RADIO! Tắt ngay [R]!';
    state.vhsGlitch = Math.max(state.vhsGlitch, 0.55);
  }

  // Mile 5: Moonlit Lake on the Left
  if (activeCfg.stayRightLane && state.lateralOffset < -0.5) {
    sanityDrainPerSec += 6.5;
    activeDangerMsg = 'ĐỪNG LẠI GẦN MẶT HỒ BÊN TRÁI! Giữ làn phải!';
    state.vhsGlitch = Math.max(state.vhsGlitch, 0.45);
  }

  // Mile 6 & 10: Window Knocking & Minimum Speed
  if (activeCfg.knockingActive) {
    const unlocked = !state.switches.doorsLocked;
    const tooSlow =
      activeCfg.minSafeSpeedKmh !== undefined &&
      state.speedKmh < activeCfg.minSafeSpeedKmh;

    state.knockTimer += dt;
    if (state.knockTimer >= (unlocked ? 1.1 : 2.4)) {
      state.knockTimer = 0;
      events.knockPulse = true;
    }

    if (unlocked || tooSlow) {
      state.knockIntensity = Math.min(1, state.knockIntensity + dt * 0.85);
      sanityDrainPerSec += unlocked ? 7.0 : 4.5;
      activeDangerMsg = unlocked
        ? 'CÓ THỨ GÕ CỬA KÍNH! Khóa cửa [L] ngay!'
        : `CHẠY NHANH HƠN (${activeCfg.minSafeSpeedKmh} KM/H)! Nó đang đuổi kịp!`;
      state.vhsGlitch = Math.max(state.vhsGlitch, 0.42);
    } else {
      state.knockIntensity = Math.max(0.15, state.knockIntensity - dt * 0.9);
    }
  } else {
    state.knockIntensity = Math.max(0, state.knockIntensity - dt * 1.4);
  }

  // Driving with headlights off in dark non-entity miles causes dread if eyes are open
  if (
    !state.switches.headlights &&
    !activeCfg.headlightsForbiddenNearEntity &&
    !activeCfg.redLightBlindRequired &&
    state.currentMile >= 2
  ) {
    sanityDrainPerSec += 2.2;
  }

  // Mile 11: Blazing Red Light at the end of the tunnel
  if (activeCfg.redLightBlindRequired) {
    const mile11Progress =
      (state.distanceMeters - (TOTAL_MILES - 1) * METERS_PER_MILE) / METERS_PER_MILE;
    state.redLightProximity = Math.max(0, Math.min(1, mile11Progress));

    if (state.redLightProximity > 0.25 && !state.switches.eyesClosed) {
      const intensity = (state.redLightProximity - 0.2) * 18.0;
      sanityDrainPerSec += intensity;
      activeDangerMsg = 'ÁNH SÁNG ĐỎ! GIỮ [C] ĐỂ NHẮM MẮT LẠI NGAY!';
      state.vhsGlitch = Math.max(state.vhsGlitch, 0.72);
    }
  } else {
    state.redLightProximity = 0;
  }

  // 5. Hazard Spawning & Updates
  state.spawnCooldown -= dt;
  if (state.spawnCooldown <= 0 && activeCfg.hazardRate > 0) {
    // Do not spawn physical blockers in the last 55% of Mile 11 so driving blind is fair!
    const safeFinalStretch =
      state.currentMile === TOTAL_MILES && state.redLightProximity > 0.35;
    if (!safeFinalStretch && state.hazards.length < 7) {
      spawnHazardForMile(state, rng);
    }
    const baseInterval = 1 / Math.max(0.12, activeCfg.hazardRate);
    state.spawnCooldown = baseInterval * (0.75 + rng() * 0.55);
  }

  for (const h of state.hazards) {
    if (!h.active) continue;
    const relZ = h.z - state.distanceMeters;

    // Despawn once behind the car
    if (relZ < -14) {
      h.active = false;
      continue;
    }

    // Crosser archetype: telegraphs first, then dashes across the road
    if (h.type === 'crosser' && relZ < 58 && relZ > 2) {
      if (h.telegraphTimer > 0) {
        const prev = h.telegraphTimer;
        h.telegraphTimer = Math.max(0, h.telegraphTimer - dt);
        if (prev >= 0.54) {
          events.crosserTelegraph = true;
        }
      } else {
        const dir = Math.sign(h.targetLaneOffset - h.laneOffset);
        h.laneOffset += dir * h.crossSpeed * dt;
      }
    }

    // Mile 9 Pale Entity rule: shining headlights at it while looking drains sanity sharply!
    if (
      h.type === 'pale_entity' &&
      relZ > 4 &&
      relZ < 52 &&
      state.switches.headlights &&
      !state.switches.eyesClosed
    ) {
      sanityDrainPerSec += 14.0;
      activeDangerMsg = 'THỰC THỂ TRẮNG! Tắt đèn pha [F] hoặc nhắm mắt [C]!';
      state.vhsGlitch = Math.max(state.vhsGlitch, 0.75);
      events.entityWhisper = true;
    }

    // Watcher proximity dread if player veers near shoulder
    if (h.type === 'watcher' && relZ > -2 && relZ < 14) {
      const dx = Math.abs(h.laneOffset - state.lateralOffset);
      if (dx < 2.2) {
        sanityDrainPerSec += 6.0;
        state.vhsGlitch = Math.max(state.vhsGlitch, 0.35);
      }
    }

    // Collision Check (Z overlap & X overlap)
    if (!h.hit && relZ <= 2.4 && relZ >= -1.8) {
      const hitRadius =
        h.type === 'deadwood' ? 1.55 : h.type === 'crosser' ? 1.25 : 1.15;
      if (Math.abs(h.laneOffset - state.lateralOffset) < hitRadius) {
        h.hit = true;
        events.collided = true;
        events.collisionSeverity = h.type === 'deadwood' ? 1.0 : 0.85;
        state.hull = Math.max(0, state.hull - 1);
        state.sanity = Math.max(0, state.sanity - 14);
        state.speedKmh = Math.max(20, state.speedKmh * 0.52);
        state.cameraTrauma = 1.0;
        state.vhsGlitch = 0.95;
        state.hitstopTimer = 0.06;
        state.rulesBrokenCount += 1;
        state.warningMessage =
          h.type === 'deadwood'
            ? 'VA CHẠM THÂN CÂY ĐỔ! Hư hại thân xe!'
            : 'ĐÂM PHẢI BÓNG ĐEN! Tâm trí hoảng loạn!';
        state.warningSeverity = 'danger';
        state.warningTimer = 2.8;
      }
    }
  }

  // Prune inactive hazards cleanly
  if (state.hazards.length > 10) {
    state.hazards = state.hazards.filter((h) => h.active);
  }

  // 6. Apply Sanity Drain or Slow Recovery when obeying all rules
  if (sanityDrainPerSec > 0) {
    state.sanity = Math.max(0, state.sanity - sanityDrainPerSec * dt);
    if (activeDangerMsg) {
      state.warningMessage = activeDangerMsg;
      state.warningSeverity = 'danger';
      state.warningTimer = 1.2;
      events.ruleWarning = activeDangerMsg;
    }
  } else {
    // Gentle recovery when staying calm on asphalt and obeying rules
    if (!isOffRoad && state.speedKmh >= 35) {
      state.sanity = Math.min(100, state.sanity + 1.4 * dt);
    }
  }

  // 7. Defeat Conditions
  if (state.hull <= 0) {
    state.phase = 'gameover';
    state.defeatReason =
      'Chiếc xe hư hỏng hoàn toàn giữa rừng sâu. Tiếng gõ cửa kính mỗi lúc một gần...';
  } else if (state.sanity <= 0) {
    state.phase = 'gameover';
    if (activeCfg.redLightBlindRequired) {
      state.defeatReason =
        'Bạn đã mở mắt nhìn thẳng vào Ánh Sáng Đỏ ở Dặm 11. Con đường đã giữ bạn lại mãi mãi.';
    } else if (activeCfg.radioForbidden && state.switches.radio) {
      state.defeatReason =
        'Giọng nói trong radio đã chiếm lấy tâm trí bạn trước khi kịp tắt nó.';
    } else if (state.cabinTempC < -2) {
      state.defeatReason =
        'Cái lạnh thấu xương của Dặm Đường đã đóng băng cả buồng lái.';
    } else if (activeCfg.heaterForbidden && state.switches.heater) {
      state.defeatReason =
        'Sức nóng từ Lò Lửa Dặm 8 thiêu rụi sự tỉnh táo của bạn.';
    } else {
      state.defeatReason =
        'Tâm trí bạn sụp đổ trước những thực thể trên Con Đường 11 Dặm. Băng ghi hình bị cắt ngang.';
    }
  }

  return events;
}

export function extractHudSnapshot(state: SimulationState): HudSnapshot {
  const cfg = getMileConfig(state.currentMile);
  const milesDecimal = Math.min(
    TOTAL_MILES,
    state.distanceMeters / METERS_PER_MILE,
  );
  return {
    phase: state.phase,
    wishText: state.wishText,
    currentMile: state.currentMile,
    mileName: cfg.name,
    mileRuleHint: cfg.ruleHint,
    milesDecimal,
    speedKmh: Math.round(state.speedKmh),
    sanity: Math.round(state.sanity),
    hull: Math.ceil(state.hull),
    cabinTempC: Math.round(state.cabinTempC),
    elapsedTime: state.elapsedTime,
    switches: { ...state.switches },
    warningMessage: state.warningMessage,
    warningSeverity: state.warningSeverity,
    vhsGlitch: state.vhsGlitch,
    knockIntensity: state.knockIntensity,
    redLightProximity: state.redLightProximity,
    mileAnnounceVisible: state.mileAnnounceTimer > 0,
    defeatReason: state.defeatReason,
    rulesBrokenCount: state.rulesBrokenCount,
  };
}
