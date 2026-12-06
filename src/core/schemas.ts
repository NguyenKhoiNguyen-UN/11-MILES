export type GameMode = 'STORY';

export type GameStateId =
  | 'BOOT'
  | 'MENU'
  | 'OPENING'
  | 'PREPARATION_HOME'
  | 'PREPARATION_STATION'
  | 'DEPARTURE'
  | 'FICTIONAL_TRANSITION'
  | 'JOURNEY'
  | 'STORY_CINEMATIC'
  | 'FINAL_STRETCH'
  | 'ENDING'
  | 'RESULTS'
  | 'FAILED';

export type CameraMode = 'menu_preview' | 'cinematic' | 'first_person_walk' | 'cabin_locked';

export type AudioChannel = 'menu' | 'cinematic' | 'preparation' | 'gameplay' | 'ending';

export interface StatePermissions {
  simulationActive: boolean;
  drivingInputAllowed: boolean;
  walkingInputAllowed: boolean;
  cabinControlsAllowed: boolean;
  allowPauseOverlay: boolean;
  cameraMode: CameraMode;
  audioChannel: AudioChannel;
}

export interface AccessibilitySettings {
  vhsEnabled: boolean;
  vhsIntensity: number; // 0..1
  steeringAssist: boolean;
  autoShiftAssist: boolean;
  fovDeg: number; // 54..78
  cameraShakeScale: number; // 0..1
  subtitlesEnabled: boolean;
  skipVisionLossSequences: boolean;
  masterVolume: number; // 0..1
  muted: boolean;
  graphicsQuality: 'high' | 'low';
}

export interface PersistedUserPrefs {
  schemaVersion: number;
  seenIntro: boolean;
  settings: AccessibilitySettings;
}

export interface SessionConfig {
  mode: GameMode;
  worldSeed: string;
  settings: AccessibilitySettings;
  saveVersion: number;
  journeySaveSupported: false; // Explicitly unsupported in Phase 01 (no fake checkpoints)
}

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface EulerRad {
  x: number;
  y: number;
  z: number;
}

export interface VehiclePose {
  position: Vec3; // meters
  rotation: EulerRad; // radians
  lateralOffsetM: number;
  steerAngleRad: number;
}

export interface VehicleElectricalState {
  ignitionOn: boolean;
  headlightsOn: boolean;
  highBeamsOn: boolean;
  heaterOn: boolean;
  radioOn: boolean;
  doorsLocked: boolean;
  interiorLightOn: boolean;
  batteryVolts: number;
}

export interface VehicleControlLocks {
  drivingLocked: boolean; // True during STORY_CINEMATIC / automatic loss-of-vision transitions
  cabinExitLocked: boolean; // Locked after DEPARTURE in Story Mode
  exteriorCameraLocked: boolean; // Locked after DEPARTURE in Story Mode
  lockReason: string | null;
}

export interface VehicleState {
  pose: VehiclePose;
  velocity: Vec3; // m/s
  angularVelocity: Vec3; // rad/s
  speedMps: number;
  engineRPM: number;
  gear: number; // -1=R, 0=N, 1..5
  fuelL: number;
  fuelCapacityL: number;
  cabinTempC: number;
  hullIntegrity: number; // 0..3
  electrical: VehicleElectricalState;
  controlLocks: VehicleControlLocks;
}

export interface StoryEventRecord {
  eventId: string;
  mileIndex: number;
  triggeredAtRouteS: number;
  triggeredAtElapsedS: number;
}

export interface JourneyState {
  routeS: number; // Current arc-length position along route (meters)
  maxRouteS: number; // Monotonic furthest arc-length reached (meters)
  tripM: number; // Vehicle odometer distance traveled since departure (meters)
  mileIndex: number; // 0 before departure, 1..11 during journey, 12 in final stretch
  events: Record<string, StoryEventRecord>;
  elapsedActiveS: number; // Active unpaused gameplay seconds
}

export interface MileProfile {
  id: string;
  mile: number; // 1..11, or 12 for FINAL_STRETCH
  startM: number;
  endM: number;
  environment: {
    label: string;
    fogColor: string;
    skyColor: string;
    fogDensity: number;
    ambientTempC: number;
    ambientLightIntensity: number;
    biomeTag: 'pine_forest' | 'deep_woods' | 'moonlit_lake' | 'ember_zone' | 'threshold';
  };
  roadStyle: {
    widthM: number;
    curvatureScale: number;
    surface: 'damp_asphalt' | 'cracked_asphalt' | 'ash_asphalt';
  };
  eventIds: string[];
  entityBudget: number;
  audioProfile: string;
}

export interface EngineDiagnostics {
  state: GameStateId;
  paused: boolean;
  settingsOpen: boolean;
  worldSeed: string;
  routeS: number;
  maxRouteS: number;
  tripM: number;
  mileIndex: number;
  triggeredEventIds: string[];
  activeLoops: number;
  activeInputListeners: number;
  activeAudioGraphs: number;
  assetCount: number;
  fallbackAssetCount: number;
  fixedTickCount: number;
  renderFrameCount: number;
  isSoftwareGl: boolean;
  drivingLocked: boolean;
  vehicleAssetSource?: string;
  vehicleTriangles?: number;
  vehicleArchivedHidden?: number;
  vehicleBoundNodes?: number;
  vehicleGear?: number;
  vehicleRpm?: number;
  tripMiles?: number;
  fuelL?: number;
  // Phase 04 Procedural World & Chunk Streaming Diagnostics
  worldGeneratorVersion?: string;
  chunkIndex?: number;
  activeChunkCount?: number;
  peakActiveChunkCount?: number;
  loadedChunkIds?: string[];
  lastChunkBuildMs?: number;
  maxChunkBuildMs?: number;
  totalChunksBuilt?: number;
  totalChunksDisposed?: number;
  measuredRouteLengthM?: number;
  routeArcLengthErrorPct?: number;
  renderOriginRebaseCount?: number;
  graphicsQuality?: 'high' | 'low';
}
