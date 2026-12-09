import type {
  AudioDiagnosticsSnapshot,
  AudioOutputMode,
} from '../audio/audioTypes';
import type {
  GraphicsQualityPreset,
  RenderTelemetrySnapshot,
  VhsEffectConfig,
} from '../rendering/graphicsPresets';
import type { BenchmarkSummarySnapshot } from '../rendering/performanceBenchmark';
import type { SharedVolvoAssetStats } from '../vehicle/sharedVolvoAsset';
import type { AssetRuntimeDiagnosticsSnapshot } from '../assets/assetManager';
import type { WorldAssetStreamerStats } from '../assets/worldAssetStreamer';
import type { WorldPartitionDiagnostics } from '../world/worldPartition';
import type { LevelStreamingDiagnostics } from '../world/levelStreamingController';
import type { PredictivePrefetchDiagnostics } from '../world/predictivePrefetcher';
import type { SceneTransactionDiagnostics } from '../runtime/sceneTransactionManager';
import type { RenderingOptimizationDiagnostics } from '../game/scene3d';
import type { CheckpointDiagnostics } from './checkpoint';
import type { KeyBindingMap } from './keybindings';
import type { AppLanguage, SubtitleSize } from './localization';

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
  | 'EPILOGUE'
  | 'CREDITS'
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
  vhsConfig?: VhsEffectConfig;
  steeringAssist: boolean;
  autoShiftAssist: boolean;
  fovDeg: number; // 54..78
  cameraShakeScale: number; // 0..1
  subtitlesEnabled: boolean;
  skipVisionLossSequences: boolean;
  reducedEffects: boolean;
  masterVolume: number; // 0..1
  musicVolume?: number; // 0..1
  environmentVolume?: number; // 0..1
  vehicleVolume?: number; // 0..1
  radioVolume?: number; // 0..1
  uiVolume?: number; // 0..1
  reducedAudioIntensity?: boolean;
  audioOutputMode?: AudioOutputMode;
  muted: boolean;
  graphicsQuality: GraphicsQualityPreset;
  adaptiveResolution?: boolean;
  manualRenderScale?: number; // 0.65..1.0
  // Phase 08 Accessibility, Language, Controls & Comfort
  language?: AppLanguage;
  subtitleSize?: SubtitleSize;
  reducedMotion?: boolean;
  disableFlashing?: boolean;
  brightnessGamma?: number; // 0.75..1.35
  highContrastPrompts?: boolean;
  showRouteProgressText?: boolean; // Off by default
  mouseSensitivity?: number; // 0.3..2.2
  invertLookY?: boolean;
  keyBindings?: KeyBindingMap;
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

export type StoryEventLifecycleState =
  | 'PENDING'
  | 'FORESHADOW'
  | 'REVEAL'
  | 'HOLD'
  | 'RECOVERY'
  | 'COMPLETED'
  | 'CANCELLED';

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
  graphicsQuality?: GraphicsQualityPreset;
  // Phase 05 Story Director & Psychological Horror Diagnostics
  storyProfileId?: string;
  storyProfileTheme?: string;
  storyEventId?: string | null;
  storyEventState?: StoryEventLifecycleState;
  storyCompletedMandatoryIds?: string[];
  storyPendingMandatoryIds?: string[];
  storyTotalMandatoryCount?: number;
  storyActiveEntities?: string[];
  storyInternalTension?: number;
  storyActiveVehicleOverrides?: string[];
  storyCameraPolicy?: string;
  storyCleanupCount?: number;
  storyCancelledCount?: number;
  storyCinematicActive?: boolean;
  storyCinematicId?: string | null;
  reducedEffects?: boolean;
  skipVisionLossSequences?: boolean;
  vhsEnabled?: boolean;
  // Phase 06 Rendering, Post-Processing & Performance Telemetry
  renderTelemetry?: RenderTelemetrySnapshot;
  // Phase 07 Spatial Audio & Acoustics Telemetry
  audioDiagnostics?: AudioDiagnosticsSnapshot;
  // Phase 08 Ending, Input, Accessibility & Lifecycle Diagnostics
  inputContext?: string;
  finalStretchProgress?: number; // 0..1
  endingStage?: string;
  endingTriggerCount?: number;
  cinematicTimeS?: number;
  cinematicSkipped?: boolean;
  pauseReason?: string | null;
  pointerLockStatus?: string;
  recoveryCount?: number;
  checkpointValid?: boolean;
  language?: AppLanguage;
  // Phase 09 Performance Engineering, Unified Volvo 240 & Exterior Mirror Diagnostics
  prepVehicleAssetSource?: string;
  sharedVolvoStats?: SharedVolvoAssetStats;
  benchmarkSummary?: BenchmarkSummarySnapshot;
  webglContextLost?: boolean;
  debugPolicyDiagnosticBuild?: boolean;
  // Phase 10.2.2-A Asset Runtime Infrastructure Diagnostics
  assetRuntimeDiagnostics?: AssetRuntimeDiagnosticsSnapshot;
  worldAssetStreaming?: WorldAssetStreamerStats;
  // Phase 10.2.2-A4 World Streaming, Transactional Loading & Checkpoint Diagnostics
  worldPartition?: WorldPartitionDiagnostics;
  levelStreaming?: LevelStreamingDiagnostics;
  predictivePrefetch?: PredictivePrefetchDiagnostics;
  sceneTransactions?: SceneTransactionDiagnostics;
  checkpointDiagnostics?: CheckpointDiagnostics;
  // Phase 10.2.2-A5 Rendering Optimization Diagnostics (FRE-09..FRE-18, FRE-23)
  renderingOptimization?: RenderingOptimizationDiagnostics;
}
