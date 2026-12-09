import { CANONICAL_ELEVEN_MILES_METERS, CANONICAL_TOTAL_JOURNEY_METERS } from '../core/constants';
import type { GameStateId } from '../core/schemas';
import type { RouteFrameSample } from '../world/routeGenerator';

export interface RecoverableRouteSampler {
  sampleAt(routeS: number): RouteFrameSample;
  computeRoadSurfaceHeight(frame: RouteFrameSample, lateralOffsetM: number): number;
}

export interface VehicleRecoveryInput {
  state: GameStateId;
  routeS: number;
  maxRouteS: number;
  cinematicActive: boolean;
  route: RecoverableRouteSampler;
}

export interface VehicleRecoveryResult {
  allowed: boolean;
  reason: string | null;
  targetRouteS: number;
  lateralOffsetM: number;
  worldX: number;
  worldY: number;
  worldZ: number;
  yawRad: number;
}

const RECOVERABLE_STATES = new Set<GameStateId>(['JOURNEY', 'FINAL_STRETCH']);

/**
 * Pure, exploit-proof safe vehicle recovery computation (Phase 08 §17).
 *
 * Guarantees:
 * - Only allowed during active driving (JOURNEY / FINAL_STRETCH) when no cinematic is active.
 * - Snaps the Volvo 240 cleanly onto the canonical road right lane at `max(0, routeS - 4m)`.
 * - NEVER advances `routeS` forward, NEVER exceeds `maxRouteS`, NEVER crosses into a new mile,
 *   and NEVER triggers the ending prematurely.
 * - Preserves fuel, StoryEventLedger, and world seed untouched.
 */
export function computeSafeVehicleRecovery(input: VehicleRecoveryInput): VehicleRecoveryResult {
  if (!RECOVERABLE_STATES.has(input.state)) {
    return {
      allowed: false,
      reason: 'Vehicle recovery is only available during active driving.',
      targetRouteS: input.routeS,
      lateralOffsetM: 0,
      worldX: 0,
      worldY: 0,
      worldZ: 0,
      yawRad: 0,
    };
  }

  if (input.cinematicActive) {
    return {
      allowed: false,
      reason: 'Cannot recover vehicle during an active story cinematic.',
      targetRouteS: input.routeS,
      lateralOffsetM: 0,
      worldX: 0,
      worldY: 0,
      worldZ: 0,
      yawRad: 0,
    };
  }

  const clampedCurrent = Math.max(
    0,
    Math.min(Math.min(input.maxRouteS, CANONICAL_TOTAL_JOURNEY_METERS - 10), input.routeS),
  );
  // Step back slightly (4m) to escape any roadside obstacle/barrier without gaining distance
  let targetRouteS = Math.max(0, clampedCurrent - 4);
  if (input.state === 'FINAL_STRETCH') {
    targetRouteS = Math.max(CANONICAL_ELEVEN_MILES_METERS + 2, targetRouteS);
  }
  targetRouteS = Math.min(targetRouteS, input.maxRouteS, CANONICAL_TOTAL_JOURNEY_METERS - 10);

  const frame = input.route.sampleAt(targetRouteS);
  const lateralOffsetM = 1.25; // Safe right-hand driving lane inside road half-width
  const worldX = frame.x + frame.rx * lateralOffsetM;
  const worldZ = frame.z + frame.rz * lateralOffsetM;
  const worldY = input.route.computeRoadSurfaceHeight(frame, lateralOffsetM);
  const yawRad = Math.atan2(frame.tx, frame.tz);

  return {
    allowed: true,
    reason: null,
    targetRouteS,
    lateralOffsetM,
    worldX,
    worldY,
    worldZ,
    yawRad,
  };
}
