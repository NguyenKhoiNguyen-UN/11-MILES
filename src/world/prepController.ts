import * as THREE from 'three';
import type { PreparationState } from '../story/preparationState';
import type { AABBCollider, PrepInteractable, PrepVehicleTransform } from './prepScene3d';

export interface PrepMovementInput {
  forward: boolean;
  backward: boolean;
  left: boolean;
  right: boolean;
  turnLeft: boolean;
  turnRight: boolean;
  lookDeltaX: number;
  lookDeltaY: number;
}

export interface PrepControllerState {
  playerX: number;
  playerZ: number;
  yaw: number; // radians, 0 faces -Z, Math.PI faces +Z
  pitch: number; // radians clamped +-1.25
  walkBobPhase: number;
  vehicle: PrepVehicleTransform;
  vehicleSpeedMps: number;
}

const PLAYER_RADIUS = 0.34;
const PLAYER_EYE_HEIGHT = 1.65;
const WALK_SPEED_MPS = 3.35;
const TURN_SPEED_RAD = 1.9;
const MAX_PITCH = 1.25;
const PREP_CAR_MAX_SPEED_MPS = 13.5; // ~48 km/h residential street pace

const _camPos = new THREE.Vector3();
const _camLook = new THREE.Vector3();
const _forwardDir = new THREE.Vector3();
const _toTarget = new THREE.Vector3();

/**
 * Creates the initial Preparation spawn right inside Daniel's garage facing the aging sedan,
 * seamlessly matching the final frame of the 108-second Opening Cinematic (100-108s).
 */
export function createInitialPrepControllerState(): PrepControllerState {
  return {
    playerX: 0.35,
    playerZ: -1.8,
    // Look from (0.35, -1.8) toward (-2.1, +0.4) -> fwd = (-sin(yaw), -cos(yaw)) = (-2.45, +2.2)
    yaw: Math.atan2(2.45, -2.2),
    pitch: -0.14,
    walkBobPhase: 0,
    vehicle: {
      x: -2.2,
      z: 0.2,
      yaw: 0, // facing +Z toward driveway & street
      steerAngle: 0,
      wheelSpin: 0,
      headlightsOn: false,
    },
    vehicleSpeedMps: 0,
  };
}

/**
 * Resolves circle vs AABB sliding collision against all active walls, furniture, doors, and parked car.
 */
export function resolveCircleAabbCollisions(
  x: number,
  z: number,
  radius: number,
  colliders: readonly AABBCollider[],
): { x: number; z: number } {
  let px = x;
  let pz = z;

  // Outer walkable world boundary
  px = Math.max(-10.5, Math.min(16.0, px));
  pz = Math.max(-4.8, Math.min(104.0, pz));

  for (let pass = 0; pass < 2; pass++) {
    for (const c of colliders) {
      if (!c.active) continue;
      const closestX = Math.max(c.minX, Math.min(px, c.maxX));
      const closestZ = Math.max(c.minZ, Math.min(pz, c.maxZ));
      const dx = px - closestX;
      const dz = pz - closestZ;
      const distSq = dx * dx + dz * dz;

      if (distSq < radius * radius) {
        if (distSq > 1e-8) {
          const dist = Math.sqrt(distSq);
          const overlap = radius - dist;
          px += (dx / dist) * overlap;
          pz += (dz / dist) * overlap;
        } else {
          // Inside AABB center fallback: push out along shortest axis
          const penLeft = Math.abs(px - c.minX);
          const penRight = Math.abs(c.maxX - px);
          const penTop = Math.abs(pz - c.minZ);
          const penBot = Math.abs(c.maxZ - pz);
          const minPen = Math.min(penLeft, penRight, penTop, penBot);
          if (minPen === penLeft) px = c.minX - radius;
          else if (minPen === penRight) px = c.maxX + radius;
          else if (minPen === penTop) pz = c.minZ - radius;
          else pz = c.maxZ + radius;
        }
      }
    }
  }
  return { x: px, z: pz };
}

/**
 * Steps either first-person walking or preparation street driving cleanly within fixed-step simulation.
 */
export function stepPrepController(
  ctrl: PrepControllerState,
  prep: PreparationState,
  input: PrepMovementInput,
  colliders: readonly AABBCollider[],
  dt: number,
): { enteredStationZone: boolean; reachedDepartureZone: boolean } {
  // Apply mouse-look / keyboard turn smoothly
  ctrl.yaw -= input.lookDeltaX * 0.0024;
  ctrl.pitch = Math.max(-MAX_PITCH, Math.min(MAX_PITCH, ctrl.pitch - input.lookDeltaY * 0.0022));

  if (!prep.inVehicle) {
    if (input.turnLeft) ctrl.yaw += TURN_SPEED_RAD * dt;
    if (input.turnRight) ctrl.yaw -= TURN_SPEED_RAD * dt;

    // Forward vector on XZ plane (yaw=0 looks along -Z)
    const fwdX = -Math.sin(ctrl.yaw);
    const fwdZ = -Math.cos(ctrl.yaw);
    const rightX = Math.cos(ctrl.yaw);
    const rightZ = -Math.sin(ctrl.yaw);

    let moveX = 0;
    let moveZ = 0;
    if (input.forward) {
      moveX += fwdX;
      moveZ += fwdZ;
    }
    if (input.backward) {
      moveX -= fwdX;
      moveZ -= fwdZ;
    }
    if (input.right) {
      moveX += rightX;
      moveZ += rightZ;
    }
    if (input.left) {
      moveX -= rightX;
      moveZ -= rightZ;
    }

    const len = Math.hypot(moveX, moveZ);
    if (len > 0.001) {
      moveX = (moveX / len) * WALK_SPEED_MPS * dt;
      moveZ = (moveZ / len) * WALK_SPEED_MPS * dt;
      const resolved = resolveCircleAabbCollisions(
        ctrl.playerX + moveX,
        ctrl.playerZ + moveZ,
        PLAYER_RADIUS,
        colliders,
      );
      ctrl.playerX = resolved.x;
      ctrl.playerZ = resolved.z;
      ctrl.walkBobPhase += dt * 9.5;
    } else {
      ctrl.walkBobPhase *= Math.max(0, 1 - dt * 6);
    }

    return {
      enteredStationZone: ctrl.playerZ >= 62,
      reachedDepartureZone: false,
    };
  }

  // --- Driving the sedan during Preparation (driveway -> residential street -> Pinecrest -> Route 11 gate) ---
  ctrl.vehicle.headlightsOn = true;

  const accelInput = (input.forward ? 1 : 0) - (input.backward ? 1 : 0);
  const steerTarget = (input.left ? 1 : 0) - (input.right ? 1 : 0);
  ctrl.vehicle.steerAngle += (steerTarget - ctrl.vehicle.steerAngle) * Math.min(1, dt * 7);

  if (accelInput > 0) {
    ctrl.vehicleSpeedMps = Math.min(PREP_CAR_MAX_SPEED_MPS, ctrl.vehicleSpeedMps + 6.8 * dt);
  } else if (accelInput < 0) {
    ctrl.vehicleSpeedMps = Math.max(-4.5, ctrl.vehicleSpeedMps - 8.5 * dt);
  } else {
    // Gentle rolling friction
    const drag = Math.sign(ctrl.vehicleSpeedMps) * Math.min(Math.abs(ctrl.vehicleSpeedMps), 4.2 * dt);
    ctrl.vehicleSpeedMps -= drag;
  }

  // Bicycle-style yaw integration (facing +Z when yaw=0 -> forward = (sin(yaw), cos(yaw)))
  if (Math.abs(ctrl.vehicleSpeedMps) > 0.08) {
    const dirSign = ctrl.vehicleSpeedMps >= 0 ? 1 : -1;
    const turnFactor = Math.min(1, Math.abs(ctrl.vehicleSpeedMps) / 3.5);
    ctrl.vehicle.yaw += ctrl.vehicle.steerAngle * 1.15 * turnFactor * dirSign * dt;
    // Clamp heading gently toward residential street corridor so player can't clip into buildings
    ctrl.vehicle.yaw = Math.max(-1.15, Math.min(1.15, ctrl.vehicle.yaw));
  }

  const nextX = ctrl.vehicle.x + Math.sin(ctrl.vehicle.yaw) * ctrl.vehicleSpeedMps * dt;
  const nextZ = ctrl.vehicle.z + Math.cos(ctrl.vehicle.yaw) * ctrl.vehicleSpeedMps * dt;

  // Safe drivable corridor: Garage bay (-3.2..-1.2) -> Driveway -> Street (-4.6..+0.6) -> Gas Station forecourt (-4.6..+2.9)
  let minCarX = -4.3;
  let maxCarX = 0.5;
  if (nextZ < 6.5) {
    minCarX = -3.3;
    maxCarX = -1.0;
  } else if (nextZ >= 64 && nextZ <= 86) {
    minCarX = -4.3;
    maxCarX = 2.8; // Pull right alongside Fuel Pump 01!
  }

  ctrl.vehicle.x = Math.max(minCarX, Math.min(maxCarX, nextX));
  ctrl.vehicle.z = Math.max(-0.8, Math.min(96.5, nextZ));
  ctrl.vehicle.wheelSpin += (ctrl.vehicleSpeedMps / 0.33) * dt;

  // Keep player coordinate synced with driver seat
  ctrl.playerX = ctrl.vehicle.x + Math.cos(ctrl.vehicle.yaw) * 0.36;
  ctrl.playerZ = ctrl.vehicle.z - Math.sin(ctrl.vehicle.yaw) * 0.36;

  return {
    enteredStationZone: ctrl.vehicle.z >= 56,
    reachedDepartureZone: ctrl.vehicle.z >= 93.5,
  };
}

/**
 * Computes the active camera position, lookAt target, and FOV for PrepScene3D.
 * Enforces cabin-locked view when exteriorInspectionCam is false or departureConfirmed is true.
 */
export function computePrepCamera(
  ctrl: PrepControllerState,
  prep: PreparationState,
  transitionProgress = 0,
): { position: THREE.Vector3; lookAt: THREE.Vector3; fov: number } {
  if (!prep.inVehicle) {
    const bob = Math.sin(ctrl.walkBobPhase) * 0.032;
    _camPos.set(ctrl.playerX, PLAYER_EYE_HEIGHT + bob, ctrl.playerZ);
    const cosP = Math.cos(ctrl.pitch);
    const fwdX = -Math.sin(ctrl.yaw) * cosP;
    const fwdY = Math.sin(ctrl.pitch);
    const fwdZ = -Math.cos(ctrl.yaw) * cosP;
    _camLook.set(_camPos.x + fwdX * 4, _camPos.y + fwdY * 4, _camPos.z + fwdZ * 4);
    return { position: _camPos, lookAt: _camLook, fov: 66 };
  }

  const v = ctrl.vehicle;
  const sinY = Math.sin(v.yaw);
  const cosY = Math.cos(v.yaw);

  // Exterior inspection camera ONLY allowed BEFORE departure confirmation
  if (prep.exteriorInspectionCam && !prep.departureConfirmed) {
    _camPos.set(v.x - sinY * 5.2 + cosY * 1.4, 2.25, v.z - cosY * 5.2 - sinY * 1.4);
    _camLook.set(v.x + sinY * 2.5, 1.05, v.z + cosY * 2.5);
    return { position: _camPos, lookAt: _camLook, fov: 56 };
  }

  // First-person driver cabin camera aligned with authoritative Volvo240.glb driverEyeLocal (+0.37, 1.135, -0.045)
  const localX = 0.37;
  const localY = 1.135;
  const localZ = -0.045;
  const worldX = v.x + cosY * localX + sinY * localZ;
  const worldZ = v.z - sinY * localX + cosY * localZ;
  _camPos.set(worldX, localY, worldZ);

  // Gentle head look inside cabin (clamped) or steady forward gaze during fictional transition
  const lookYawOffset = transitionProgress > 0 ? 0 : Math.max(-0.55, Math.min(0.55, ctrl.yaw * 0.35));
  const effYaw = v.yaw - lookYawOffset;
  const lookPitch = transitionProgress > 0 ? -0.02 : Math.max(-0.25, Math.min(0.28, ctrl.pitch * 0.45));
  _camLook.set(
    worldX + Math.sin(effYaw) * 8,
    localY - 0.03 + Math.sin(lookPitch) * 4,
    worldZ + Math.cos(effYaw) * 8,
  );
  return { position: _camPos, lookAt: _camLook, fov: 64 + transitionProgress * 4 };
}

/**
 * Finds the best contextual [E] interactable target in front of the player or near the car.
 */
export function findActivePrepInteractable(
  ctrl: PrepControllerState,
  prep: PreparationState,
  interactables: readonly PrepInteractable[],
): PrepInteractable | null {
  if (prep.departureConfirmed) return null;

  // When seated in car, check quick proximity to Fuel Pump or Departure Gate
  if (prep.inVehicle) {
    const gate = interactables.find((i) => i.kind === 'departure_gate');
    if (gate && Math.hypot(ctrl.vehicle.x - gate.position.x, ctrl.vehicle.z - gate.position.z) <= gate.radius) {
      return gate;
    }
    const pump = interactables.find((i) => i.kind === 'fuel_pump');
    if (pump && Math.hypot(ctrl.vehicle.x - pump.position.x, ctrl.vehicle.z - pump.position.z) <= 4.4) {
      return pump;
    }
    return null;
  }

  const cosP = Math.cos(ctrl.pitch);
  _forwardDir.set(-Math.sin(ctrl.yaw) * cosP, Math.sin(ctrl.pitch), -Math.cos(ctrl.yaw) * cosP).normalize();

  let best: PrepInteractable | null = null;
  let bestScore = -Infinity;

  for (const item of interactables) {
    if (item.kind === 'item' && item.itemId && prep.collected[item.itemId]) {
      continue;
    }
    if (item.kind === 'departure_gate') continue;

    const dx = item.position.x - ctrl.playerX;
    const dy = item.position.y - PLAYER_EYE_HEIGHT;
    const dz = item.position.z - ctrl.playerZ;
    const dist = Math.hypot(dx, dy, dz);
    if (dist > item.radius) continue;

    _toTarget.set(dx, dy, dz).normalize();
    const dot = _forwardDir.dot(_toTarget);
    if (dot < 0.45 && dist > 1.25) continue;

    const score = dot * 2.2 - dist * 0.45;
    if (score > bestScore) {
      bestScore = score;
      best = item;
    }
  }

  return best;
}

/**
 * Computes safe dismount position outside driver door (respecting walls/colliders).
 */
export function computeVehicleExitPosition(
  ctrl: PrepControllerState,
  colliders: readonly AABBCollider[],
): { x: number; z: number } {
  const cosY = Math.cos(ctrl.vehicle.yaw);
  const sinY = Math.sin(ctrl.vehicle.yaw);
  // Step out onto driver side (+X local)
  const rawX = ctrl.vehicle.x + cosY * 1.45;
  const rawZ = ctrl.vehicle.z - sinY * 1.45;
  // Temporarily ignore car collider itself during exit check? No, keep it active so we don't spawn inside car.
  return resolveCircleAabbCollisions(rawX, rawZ, PLAYER_RADIUS, colliders);
}
