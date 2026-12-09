export type GamePhase = 'title' | 'playing' | 'paused' | 'gameover' | 'victory';

export type HazardType = 'watcher' | 'crosser' | 'deadwood' | 'pale_entity';

export interface MileConfig {
  mile: number; // 1 to 11
  name: string;
  subtitle: string;
  ruleHint: string;
  fogColor: string;
  skyColor: string;
  fogDensity: number;
  ambientTempC: number;
  ambientLightIntensity: number;
  hazardRate: number; // spawns per second
  forceRadioOn?: boolean;
  radioForbidden?: boolean;
  knockingActive?: boolean;
  minSafeSpeedKmh?: number;
  stayRightLane?: boolean;
  heaterForbidden?: boolean;
  headlightsForbiddenNearEntity?: boolean;
  redLightBlindRequired?: boolean;
}

export interface HazardEntity {
  id: number;
  type: HazardType;
  z: number; // distance ahead of car along road (world Z)
  laneOffset: number; // lateral offset relative to road center (-4.5 to +4.5)
  targetLaneOffset: number;
  crossSpeed: number;
  telegraphTimer: number; // > 0 means telegraphing before moving across
  active: boolean;
  hit: boolean;
  scale: number;
  facing: number;
}

export interface InputState {
  accelerate: boolean;
  brake: boolean;
  steerLeft: boolean;
  steerRight: boolean;
  closeEyes: boolean;
}

export interface CarSwitches {
  headlights: boolean;
  heater: boolean;
  radio: boolean;
  doorsLocked: boolean;
  eyesClosed: boolean;
}

export interface SimulationEvents {
  collided: boolean;
  collisionSeverity: number;
  mileChanged: number | null;
  radioForcedOn: boolean;
  knockPulse: boolean;
  ruleWarning: string | null;
  crosserTelegraph: boolean;
  entityWhisper: boolean;
}

export interface SimulationState {
  phase: GamePhase;
  wishText: string;
  elapsedTime: number;
  distanceMeters: number; // 0 to TOTAL_DISTANCE_METERS (11 miles scaled for intense ~3-min gameplay)
  currentMile: number; // 1..11
  speedKmh: number;
  lateralOffset: number; // player offset from road center (-4.2 to +4.2)
  steerAngle: number; // -1..1 smooth steering wheel value
  sanity: number; // 0..100
  hull: number; // 0..3 (float internally, displayed as 3 sockets)
  cabinTempC: number; // -20..+48
  switches: CarSwitches;
  hazards: HazardEntity[];
  nextHazardId: number;
  spawnCooldown: number;
  knockTimer: number;
  knockIntensity: number; // 0..1
  redLightProximity: number; // 0..1 during mile 11
  vhsGlitch: number; // 0..1 visual distortion spike
  cameraTrauma: number; // 0..1 shake trauma
  hitstopTimer: number; // seconds
  warningMessage: string | null;
  warningSeverity: 'info' | 'danger';
  warningTimer: number;
  defeatReason: string | null;
  rulesBrokenCount: number;
  offRoadTime: number;
  mileAnnounceTimer: number;
}

export interface HudSnapshot {
  phase: GamePhase;
  wishText: string;
  currentMile: number;
  mileName: string;
  mileRuleHint: string;
  milesDecimal: number; // 0.00..11.00
  speedKmh: number;
  sanity: number;
  hull: number;
  cabinTempC: number;
  elapsedTime: number;
  switches: CarSwitches;
  warningMessage: string | null;
  warningSeverity: 'info' | 'danger';
  vhsGlitch: number;
  knockIntensity: number;
  redLightProximity: number;
  mileAnnounceVisible: boolean;
  defeatReason: string | null;
  rulesBrokenCount: number;
}
