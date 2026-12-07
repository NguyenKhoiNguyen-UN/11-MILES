import { AssetManager } from '../assets/assetManager';
import { HorrorAudioEngine } from '../game/audio';
import { getMileConfig } from '../game/miles';
import { ElevenMilesScene } from '../game/scene3d';
import {
  DEFAULT_VHS_EFFECT_CONFIG,
  normalizeGraphicsQuality,
  type GraphicsQualityPreset,
  type VhsEffectConfig,
} from '../rendering/graphicsPresets';
import {
  createInitialState,
  extractHudSnapshot,
  startNewRun,
  stepSimulation,
} from '../game/simulation';
import type { HudSnapshot, InputState, SimulationState } from '../game/types';
import {
  evaluateOpeningStoryboard,
  OPENING_TOTAL_DURATION_S,
  type OpeningEvaluation,
} from '../story/openingStoryboard';
import {
  INSPECTABLE_LORE,
  type InspectableLore,
  type PrepItemId,
  type VehicleStorageSlot,
} from '../story/phase02Data';
import {
  assignItemStorageSlot,
  canConfirmDeparture,
  collectPrepItem,
  createInitialPreparationState,
  markInspected,
  purchaseFuel,
  type PreparationState,
} from '../story/preparationState';
import {
  StoryDirector,
  type StoryDirectorFrame,
  type StoryVisualEffects,
} from '../story/storyDirector';
import { getStoryProfileByMile } from '../story/storyProfiles';
import {
  createInitialCockpitState,
  enforcePostDeparturePanelLocks,
  resetTripMeter,
  stepCockpitState,
  triggerCockpitControl,
  type CockpitControlId,
  type CockpitState,
} from '../vehicle/cockpitState';
import type {
  VehicleCameraPresetId,
  VehicleInteractionHitboxMeta,
} from '../vehicle/vehicleAssetAdapter';
import {
  createVehiclePhysicsState,
  extractVehicleAudioTelemetry,
  interpolateVehiclePose,
  stepVehiclePhysics,
  type RoadBarrierConstraint,
  type SurfaceContactSample,
  type VehiclePhysicsState,
} from '../vehicle/vehiclePhysics';
import { clampDriverCameraLook } from '../vehicle/volvoMapping';
import {
  computePrepCamera,
  computeVehicleExitPosition,
  createInitialPrepControllerState,
  findActivePrepInteractable,
  stepPrepController,
  type PrepControllerState,
} from '../world/prepController';
import { PrepScene3D, type PrepInteractableKind } from '../world/prepScene3d';
import {
  ProceduralWorldRoute,
  type RouteValidationReport,
} from '../world/routeGenerator';
import { sampleBlendedEnvironment } from '../world/worldEnvironment';
import {
  CANONICAL_ELEVEN_MILES_METERS,
  CANONICAL_METERS_PER_MILE,
  CANONICAL_TOTAL_JOURNEY_METERS,
  DEFAULT_WORLD_SEED,
  SAVE_SCHEMA_VERSION,
} from './constants';
import { EventBus, StoryEventLedger } from './eventBus';
import { FixedStepRunner } from './fixedStepLoop';
import { InputRouter, type OneShotAction } from './inputRouter';
import { RandomStreams } from './prng';
import type {
  AccessibilitySettings,
  EngineDiagnostics,
  GameStateId,
  JourneyState,
  PersistedUserPrefs,
  SessionConfig,
  VehicleState,
} from './schemas';
import { GameStateMachine } from './stateMachine';
import { loadUserPrefs, saveUserPrefs } from './storage';

export interface ActiveInteractablePrompt {
  id: string;
  kind: PrepInteractableKind;
  labelEn: string;
  labelVi: string;
}

export interface Phase02UiSnapshot {
  state: GameStateId;
  paused: boolean;
  settings: AccessibilitySettings;
  opening: OpeningEvaluation | null;
  prep: PreparationState;
  activeInteractable: ActiveInteractablePrompt | null;
  activeLore: InspectableLore | null;
  fuelModalOpen: boolean;
  inventoryOpen: boolean;
  departureModalOpen: boolean;
  transitionProgress: number;
  noticeToast: string | null;
  cabinExitLocked: boolean;
  exteriorCameraLocked: boolean;
  prepSpeedKmh: number;
  hoveredCockpitControl: VehicleInteractionHitboxMeta | null;
  vehicleInspectActive: boolean;
  vehicleGear: number;
  tripMiles: number;
  fuelL: number;
  storyVisual: StoryVisualEffects | null;
  storyCinematicActive: boolean;
  storyCinematicId: string | null;
  storyCinematicProgress: number;
  storyCinematicSubtitle: { en: string; vi: string } | null;
  storyDrivingLocked: boolean;
}

export interface BootOptions {
  autostart?: boolean;
  initialWish?: string;
  phase?: string | null;
  openingTimeS?: number | null;
  freezeOpening?: boolean;
  inCar?: boolean;
  vhsOverride?: boolean | null;
  reducedEffects?: boolean | null;
  skipVisionLoss?: boolean | null;
  inspectCam?: VehicleCameraPresetId | null;
  inspectLighting?: 'neutral' | 'night' | null;
  inspectDiag?: boolean;
  initialRouteS?: number | null;
  graphicsQuality?: GraphicsQualityPreset | null;
}

export interface EngineFacadeCallbacks {
  onHudUpdate: (snapshot: HudSnapshot) => void;
  onPhase02Update?: (snapshot: Phase02UiSnapshot) => void;
  onMutedChange: (muted: boolean) => void;
  onDiagnosticsUpdate?: (diag: EngineDiagnostics) => void;
}

const FUEL_CAPACITY_LITERS = 60;
const FICTIONAL_TRANSITION_DURATION_S = 6.0;

/**
 * Authoritative GameEngineFacade (Phase 01 + Phase 02 + Phase 03).
 * Owns ONE WebGLRenderer, ONE FixedStepRunner, ONE InputRouter, ONE AudioEngine,
 * ONE StateMachine, ONE EventBus, ONE StoryEventLedger, ONE RandomStreams, and ONE AssetManager.
 */
export class GameEngineFacade {
  public readonly bus: EventBus;
  public readonly stateMachine: GameStateMachine;
  public readonly ledger: StoryEventLedger;
  public readonly random: RandomStreams;
  public readonly assets: AssetManager;
  public readonly input: InputRouter;
  public readonly storyDirector: StoryDirector;

  private readonly callbacks: EngineFacadeCallbacks;
  private readonly audio: HorrorAudioEngine;
  private readonly scene3d: ElevenMilesScene;
  private readonly prepScene3d: PrepScene3D;
  private readonly loop: FixedStepRunner;

  private prefs: PersistedUserPrefs;
  private session: SessionConfig;
  private sim: SimulationState;
  private journey: JourneyState;
  private vehicle: VehicleState;

  // Phase 02 state
  private openingTimeS = 0;
  private freezeOpeningClock = false;
  private prep: PreparationState;
  private prepCtrl: PrepControllerState;
  private activeInteractable: ActiveInteractablePrompt | null = null;
  private activeLore: InspectableLore | null = null;
  private fuelModalOpen = false;
  private inventoryOpen = false;
  private departureModalOpen = false;
  private transitionTimeS = 0;
  private noticeToast: string | null = null;
  private noticeTimerS = 0;

  // Phase 03 high-fidelity vehicle physics & interactive cockpit state
  private vehiclePhysics: VehiclePhysicsState;
  private cockpit: CockpitState;
  private cabinLookYawRad = 0;
  private cabinLookPitchRad = -0.05;
  private hoveredCockpitControl: VehicleInteractionHitboxMeta | null = null;
  private hoverRaycastAcc = 0;
  private pendingShiftUp = false;
  private pendingShiftDown = false;
  private vehicleInspect: {
    preset: VehicleCameraPresetId;
    lighting: 'neutral' | 'night';
    showDiagnostics: boolean;
  } | null = null;

  // Phase 04 1:1 Procedural World Route & Streaming State
  private worldRoute: ProceduralWorldRoute;
  private currentChunkIndex = 0;
  private currentLateralOffsetM = 1.25;

  // Phase 05 Advanced Story Director frame cache
  private storyFrame: StoryDirectorFrame | null = null;

  private hudThrottleAcc = 0;
  private disposed = false;
  private readonly unsubscribers: Array<() => void> = [];

  constructor(mountEl: HTMLElement, callbacks: EngineFacadeCallbacks, worldSeed = DEFAULT_WORLD_SEED) {
    this.callbacks = callbacks;
    this.prefs = loadUserPrefs();

    this.session = {
      mode: 'STORY',
      worldSeed,
      settings: { ...this.prefs.settings },
      saveVersion: SAVE_SCHEMA_VERSION,
      journeySaveSupported: false,
    };

    this.bus = new EventBus();
    this.stateMachine = new GameStateMachine(this.bus, 'BOOT');
    this.ledger = new StoryEventLedger();
    this.random = new RandomStreams(worldSeed);
    this.assets = new AssetManager();
    this.storyDirector = new StoryDirector(this.ledger, this.random, this.bus);

    // Generate authoritative 1:1 SI scale (18,702.784 m, 93 chunks) procedural route for this seed
    this.worldRoute = new ProceduralWorldRoute(worldSeed);

    this.sim = createInitialState('');
    this.journey = this.createInitialJourneyState();
    this.vehicle = this.createInitialVehicleState();
    this.prep = createInitialPreparationState();
    this.prepCtrl = createInitialPrepControllerState();

    const startFrame = this.worldRoute.sampleAt(0);
    const startLat = 1.25;
    this.vehiclePhysics = createVehiclePhysicsState({
      x: startFrame.x + startFrame.rx * startLat,
      y: this.worldRoute.computeRoadSurfaceHeight(startFrame, startLat),
      z: startFrame.z + startFrame.rz * startLat,
      yaw: Math.atan2(startFrame.tx, startFrame.tz),
      initialSpeedMps: 0,
      fuelL: FUEL_CAPACITY_LITERS,
    });
    this.cockpit = createInitialCockpitState();

    // Single audio engine & single WebGLRenderer (shared cleanly between PrepScene3D and ElevenMilesScene)
    this.audio = new HorrorAudioEngine();
    this.audio.setMuted(this.prefs.settings.muted);
    this.scene3d = new ElevenMilesScene(mountEl);
    this.scene3d.attachWorldRoute(this.worldRoute, this.session.settings.graphicsQuality, 0);
    this.scene3d.setGraphicsQuality(this.session.settings.graphicsQuality);
    this.scene3d.setAdaptiveResolution(
      this.session.settings.adaptiveResolution ?? true,
      this.session.settings.manualRenderScale ?? 1.0,
    );

    const aspect =
      (mountEl.clientWidth || window.innerWidth) /
      Math.max(1, mountEl.clientHeight || window.innerHeight);
    this.prepScene3d = new PrepScene3D(
      this.scene3d.renderer,
      this.scene3d.getSharedEnvTexture(),
      aspect,
      this.scene3d.isSoftwareGl,
    );
    this.scene3d.setResizeHook((w, h) => this.prepScene3d.handleResize(w, h));

    // Single centralized input router (7 listeners total)
    this.input = new InputRouter({
      getPermissions: () => this.stateMachine.getPermissions(),
      getControlLocks: () => this.vehicle.controlLocks,
      isMenuState: () => this.stateMachine.getState() === 'MENU',
      isOpeningState: () => this.stateMachine.getState() === 'OPENING',
      isCinematicState: () => this.stateMachine.getState() === 'STORY_CINEMATIC',
      isPaused: () => this.stateMachine.isPaused(),
      onAction: (action) => this.handleOneShotAction(action),
      onCabinCanvasClick: (ndcX, ndcY) => this.handleCockpitCanvasClick(ndcX, ndcY),
      onVisibilityHidden: () => {
        this.loop.resetAccumulator();
      },
    });
    this.input.attach();

    // Fixed-timestep simulation (60Hz) decoupled from frame render, passing interpolationAlpha
    this.loop = new FixedStepRunner({
      shouldSimulate: () => {
        if (typeof document !== 'undefined' && document.hidden) {
          return false;
        }
        if (this.vehicleInspect) {
          return false;
        }
        return this.stateMachine.getPermissions().simulationActive;
      },
      onFixedUpdate: (fixedDt) => this.handleFixedUpdate(fixedDt),
      onRender: (frameDt, interpolationAlpha) =>
        this.handleRenderFrame(frameDt, interpolationAlpha),
      scheduleNextFrame: this.scene3d.isSoftwareGl
        ? (tick, setHandle) => this.scene3d.afterDraw(tick, setHandle)
        : undefined,
    });

    this.unsubscribers.push(
      this.bus.on('state:changed', () => {
        this.input.clearHeld();
        this.syncDomState();
        this.pushAllSnapshotsNow();
      }),
    );
    this.unsubscribers.push(
      this.bus.on('overlay:paused', () => {
        this.input.clearHeld();
        this.loop.resetAccumulator();
        this.syncDomState();
        this.pushAllSnapshotsNow();
      }),
    );

    this.scene3d.setOnVehicleLoaded(() => {
      if (!this.disposed) {
        this.pushAllSnapshotsNow();
      }
    });
  }

  private createInitialJourneyState(): JourneyState {
    return {
      routeS: 0,
      maxRouteS: 0,
      tripM: 0,
      mileIndex: 0,
      events: {},
      elapsedActiveS: 0,
    };
  }

  private createInitialVehicleState(): VehicleState {
    return {
      pose: {
        position: { x: 1.4, y: 0, z: 0 },
        rotation: { x: 0, y: 0, z: 0 },
        lateralOffsetM: 1.4,
        steerAngleRad: 0,
      },
      velocity: { x: 0, y: 0, z: 0 },
      angularVelocity: { x: 0, y: 0, z: 0 },
      speedMps: 0,
      engineRPM: 820,
      gear: 1,
      fuelL: FUEL_CAPACITY_LITERS,
      fuelCapacityL: FUEL_CAPACITY_LITERS,
      cabinTempC: 16,
      hullIntegrity: 3,
      electrical: {
        ignitionOn: true,
        headlightsOn: true,
        highBeamsOn: false,
        heaterOn: false,
        radioOn: false,
        doorsLocked: false,
        interiorLightOn: false,
        batteryVolts: 12.6,
      },
      controlLocks: {
        drivingLocked: false,
        cabinExitLocked: false,
        exteriorCameraLocked: false,
        lockReason: null,
      },
    };
  }

  private resetPhase02State(): void {
    this.openingTimeS = 0;
    this.freezeOpeningClock = false;
    this.prep = createInitialPreparationState();
    this.prepCtrl = createInitialPrepControllerState();
    this.activeInteractable = null;
    this.activeLore = null;
    this.fuelModalOpen = false;
    this.inventoryOpen = false;
    this.departureModalOpen = false;
    this.transitionTimeS = 0;
    this.noticeToast = null;
    this.noticeTimerS = 0;
  }

  private configureVehicleInspectPose(
    preset: VehicleCameraPresetId,
    lighting: 'neutral' | 'night',
    showDiagnostics: boolean,
  ): void {
    this.vehicleInspect = { preset, lighting, showDiagnostics };
    this.vehiclePhysics = createVehiclePhysicsState({
      x: 0,
      y: 0,
      z: 0,
      yaw: 0,
      initialSpeedMps: preset === 'cluster' || preset === 'driver' ? 20.8 : 0,
      fuelL: 44.5,
    });
    this.vehiclePhysics.gear = preset === 'console' ? 3 : 3;
    this.vehiclePhysics.engineRPM = preset === 'cluster' || preset === 'driver' ? 2650 : 850;
    this.vehiclePhysics.coolantTempC = 88;
    if (preset === 'steering') {
      this.vehiclePhysics.steeringWheelAngleRad = 0.24;
      this.vehiclePhysics.frontWheelSteerRad = -0.08;
    }
    this.vehiclePhysics.currPose.steerWheelAngleRad = this.vehiclePhysics.steeringWheelAngleRad;

    this.cockpit = createInitialCockpitState();
    this.cockpit.ignitionOn = true;
    this.cockpit.electricalPowered = true;
    this.cockpit.headlightsMode =
      preset === 'headlights'
        ? 'high'
        : lighting === 'night' || preset === 'cluster' || preset === 'driver'
          ? 'low'
          : 'off';
    this.cockpit.interiorLightOn = preset === 'rear' || preset === 'console';
    this.cockpit.radio.power =
      preset === 'radio' || preset === 'driver' || preset === 'cluster';
    this.cockpit.climate.fanSpeed = preset === 'radio' ? 2 : 1;
    this.cockpit.climate.tempSlider = 0.65;
    this.cockpit.climate.heaterActive = true;
    this.cockpit.tripMiles = 3.4;
    this.cockpit.odometerMiles = 148206.4;

    // Settle analog gauges smoothly to live inspection readings
    for (let i = 0; i < 90; i++) {
      stepCockpitState(
        this.cockpit,
        {
          speedMps: this.vehiclePhysics.forwardSpeedMps,
          engineRPM: this.vehiclePhysics.engineRPM,
          fuelL: this.vehiclePhysics.fuelL,
          fuelCapacityL: this.vehiclePhysics.fuelCapacityL,
          coolantTempC: this.vehiclePhysics.coolantTempC,
          distanceDeltaM: 0,
          postDepartureLocked: false,
          elapsedS: i / 60,
        },
        1 / 60,
      );
    }
  }

  private showToast(msg: string): void {
    this.noticeToast = msg;
    this.noticeTimerS = 3.0;
    this.pushAllSnapshotsNow();
  }

  public boot(autostartOrOptions: boolean | BootOptions, initialWish = ''): void {
    if (this.disposed) return;

    const opts: BootOptions =
      typeof autostartOrOptions === 'boolean'
        ? { autostart: autostartOrOptions, initialWish }
        : autostartOrOptions;

    if (opts.vhsOverride !== undefined && opts.vhsOverride !== null) {
      this.session.settings.vhsEnabled = opts.vhsOverride;
      this.prefs.settings.vhsEnabled = opts.vhsOverride;
    }
    if (opts.reducedEffects !== undefined && opts.reducedEffects !== null) {
      this.session.settings.reducedEffects = opts.reducedEffects;
      this.prefs.settings.reducedEffects = opts.reducedEffects;
    }
    if (opts.skipVisionLoss !== undefined && opts.skipVisionLoss !== null) {
      this.session.settings.skipVisionLossSequences = opts.skipVisionLoss;
      this.prefs.settings.skipVisionLossSequences = opts.skipVisionLoss;
    }
    if (
      opts.graphicsQuality === 'low' ||
      opts.graphicsQuality === 'medium' ||
      opts.graphicsQuality === 'high'
    ) {
      this.session.settings.graphicsQuality = opts.graphicsQuality;
      this.prefs.settings.graphicsQuality = opts.graphicsQuality;
      this.scene3d.setGraphicsQuality(opts.graphicsQuality);
    }

    this.vehicleInspect = null;

    if (opts.phase === 'vehicle_inspect') {
      const preset = opts.inspectCam ?? 'exterior';
      const lighting = opts.inspectLighting ?? (preset === 'headlights' ? 'night' : 'neutral');
      this.configureVehicleInspectPose(preset, lighting, Boolean(opts.inspectDiag));
      this.stateMachine.transition('MENU', 'boot_vehicle_inspect');
    } else if (opts.autostart) {
      this.startJourney(opts.initialWish || 'Tìm lại cuộc sống bình thường');
      if (
        opts.initialRouteS !== undefined &&
        opts.initialRouteS !== null &&
        Number.isFinite(opts.initialRouteS) &&
        opts.initialRouteS > 0
      ) {
        this.debugTeleportToRouteS(opts.initialRouteS);
      }
    } else if (opts.phase === 'opening') {
      this.resetPhase02State();
      this.openingTimeS = Math.max(
        0,
        Math.min(OPENING_TOTAL_DURATION_S - 0.1, opts.openingTimeS ?? 0),
      );
      this.freezeOpeningClock = Boolean(opts.freezeOpening);
      this.stateMachine.transition('OPENING', 'boot_opening_direct');
    } else if (opts.phase === 'prep') {
      this.resetPhase02State();
      if (opts.inCar) {
        this.prep.inVehicle = true;
        this.prepCtrl.vehicle.headlightsOn = true;
        this.prepCtrl.yaw = 0;
        this.prepCtrl.pitch = 0;
      }
      this.stateMachine.transition('PREPARATION_HOME', 'boot_prep_direct');
    } else if (opts.phase === 'station') {
      this.resetPhase02State();
      this.prep.visitedStation = true;
      this.prepCtrl.vehicle.x = 2.2;
      this.prepCtrl.vehicle.z = 75.3;
      this.prepCtrl.vehicle.yaw = 0;
      this.prepCtrl.vehicle.headlightsOn = true;
      if (opts.inCar) {
        this.prep.inVehicle = true;
        this.prepCtrl.yaw = 0;
        this.prepCtrl.pitch = 0;
      } else {
        this.prepCtrl.playerX = -2.4;
        this.prepCtrl.playerZ = 64.5;
        this.prepCtrl.yaw = Math.atan2(-(5.8 - -2.4), -(76.2 - 64.5));
        this.prepCtrl.pitch = 0.03;
      }
      this.stateMachine.transition('PREPARATION_STATION', 'boot_station_direct');
    } else if (opts.phase === 'transition') {
      this.resetPhase02State();
      collectPrepItem(this.prep, 'wallet');
      collectPrepItem(this.prep, 'narrative_notes');
      purchaseFuel(this.prep, 40);
      this.prepCtrl.vehicle.x = -2.2;
      this.prepCtrl.vehicle.z = 95.0;
      this.prepCtrl.vehicle.yaw = 0;
      this.prepCtrl.vehicle.headlightsOn = true;
      this.prep.inVehicle = true;
      this.prep.departureConfirmed = true;
      this.vehicle.controlLocks.cabinExitLocked = true;
      this.vehicle.controlLocks.exteriorCameraLocked = true;
      this.vehicle.controlLocks.drivingLocked = true;
      this.vehicle.controlLocks.lockReason = 'fictional_transition_autopilot';
      this.transitionTimeS = FICTIONAL_TRANSITION_DURATION_S * 0.52;
      this.stateMachine.transition('PREPARATION_STATION', 'boot_transition_setup');
      this.stateMachine.transition('DEPARTURE', 'boot_transition_setup');
      this.stateMachine.transition('FICTIONAL_TRANSITION', 'boot_transition_direct');
    } else {
      this.stateMachine.transition('MENU', 'boot_complete');
      this.callbacks.onMutedChange(this.prefs.settings.muted);
    }

    this.pushAllSnapshotsNow();
    this.loop.start();
  }

  /**
   * Starts Story Mode from the beginning: MENU -> 108s OPENING Cinematic -> PREPARATION_HOME.
   */
  public startStory(): void {
    if (this.disposed) return;
    this.audio.unlock();
    this.audio.playSwitchClick(false);

    this.vehicleInspect = null;
    this.random.reset(this.session.worldSeed);
    this.ledger.reset();
    this.storyDirector.reset();
    this.storyFrame = null;
    this.scene3d.clearStoryEntities();
    this.input.clearHeld();
    this.loop.resetAccumulator();
    this.resetPhase02State();
    this.vehicle = this.createInitialVehicleState();
    this.vehicle.fuelL = this.prep.fuelL;
    this.journey = this.createInitialJourneyState();

    this.stateMachine.setPaused(false);
    if (!this.stateMachine.transition('OPENING', 'start_story_mode')) {
      this.stateMachine.transition('MENU', 'reset_to_menu');
      this.stateMachine.transition('OPENING', 'start_story_mode');
    }
    this.pushAllSnapshotsNow();
  }

  /**
   * Skips the Opening Cinematic cleanly into Interactive Preparation (never bypasses preparation).
   */
  public skipOpening(): void {
    if (this.disposed) return;
    if (this.stateMachine.getState() !== 'OPENING') return;
    this.audio.unlock();
    this.audio.playSwitchClick(false);
    this.openingTimeS = OPENING_TOTAL_DURATION_S;
    this.freezeOpeningClock = false;
    this.stateMachine.transition('PREPARATION_HOME', 'opening_skipped_to_preparation');
    this.showToast('Kiểm tra nhà, lấy ví & ghi chú, rồi lái xe tới trạm xăng Pinecrest.');
  }

  /**
   * Launches the 11-mile Journey with full Phase 03 vehicle physics & locked cabin interior.
   */
  public startJourney(wishText?: string): void {
    if (this.disposed) return;
    this.audio.unlock();
    this.audio.playIgnitionCrank();

    this.vehicleInspect = null;
    this.random.reset(this.session.worldSeed);
    this.ledger.reset();
    this.storyDirector.reset();
    this.storyFrame = null;
    this.scene3d.clearStoryEntities();
    this.input.clearHeld();
    this.loop.resetAccumulator();

    const carriedFuelL = this.prep.departureConfirmed
      ? this.prep.fuelL
      : FUEL_CAPACITY_LITERS;

    this.journey = this.createInitialJourneyState();
    this.vehicle = this.createInitialVehicleState();
    this.vehicle.fuelL = carriedFuelL;
    this.vehicle.controlLocks.cabinExitLocked = true;
    this.vehicle.controlLocks.exteriorCameraLocked = true;
    this.vehicle.controlLocks.drivingLocked = false;
    this.vehicle.controlLocks.lockReason = null;

    startNewRun(this.sim, wishText || 'Một cuộc sống bình thường trở lại');

    // Initialize Phase 03/04 modular vehicle physics on the authoritative 1:1 procedural world route
    const startFrame = this.worldRoute.sampleAt(0);
    const startLat = 1.25;
    const startRoadX = startFrame.x + startFrame.rx * startLat;
    const startRoadZ = startFrame.z + startFrame.rz * startLat;
    const startRoadY = this.worldRoute.computeRoadSurfaceHeight(startFrame, startLat);
    const startRoadYaw = Math.atan2(startFrame.tx, startFrame.tz);

    this.currentChunkIndex = startFrame.chunkIndex;
    this.currentLateralOffsetM = startLat;
    this.vehiclePhysics = createVehiclePhysicsState({
      x: startRoadX,
      y: startRoadY,
      z: startRoadZ,
      yaw: startRoadYaw,
      initialSpeedMps: (this.sim.speedKmh * 1000) / 3600,
      fuelL: carriedFuelL,
    });
    this.vehiclePhysics.gear = 2;
    this.vehiclePhysics.engineRPM = 2150;
    this.scene3d.syncWorldForTeleport(0, startRoadX, startRoadY, startRoadZ);

    // Initialize interactive Volvo 240 cockpit, enforce permanent post-departure panel locks
    this.cockpit = createInitialCockpitState();
    this.cockpit.ignitionOn = true;
    this.cockpit.headlightsMode = 'low';
    this.cockpit.radio.power = false;
    this.cockpit.climate.heaterActive = false;
    this.cockpit.climate.fanSpeed = 0;
    this.cockpit.doorsLocked = false;
    resetTripMeter(this.cockpit);
    enforcePostDeparturePanelLocks(this.cockpit);

    // Pre-settle analog needles so frame 1 shows live speed, RPM, fuel, and coolant temperature
    for (let i = 0; i < 40; i++) {
      stepCockpitState(
        this.cockpit,
        {
          speedMps: this.vehiclePhysics.forwardSpeedMps,
          engineRPM: this.vehiclePhysics.engineRPM,
          fuelL: this.vehiclePhysics.fuelL,
          fuelCapacityL: this.vehiclePhysics.fuelCapacityL,
          coolantTempC: this.vehiclePhysics.coolantTempC,
          distanceDeltaM: 0,
          postDepartureLocked: true,
          elapsedS: 0,
        },
        1 / 60,
      );
    }

    this.cabinLookYawRad = 0;
    this.cabinLookPitchRad = -0.05;
    this.hoveredCockpitControl = null;
    this.pendingShiftUp = false;
    this.pendingShiftDown = false;

    this.journey.mileIndex = 1;
    this.ledger.triggerOnce('evt_m01_chill_onset', 1, 0, 0, this.bus);
    this.storyFrame = this.storyDirector.step({
      routeS: 0,
      maxRouteS: 0,
      elapsedActiveS: 0,
      dt: 0,
      reducedEffects: this.session.settings.reducedEffects,
      skipVisionLossSequences: this.session.settings.skipVisionLossSequences,
    });
    this.syncVehicleFromPhysics();

    this.stateMachine.setPaused(false);
    const transitioned = this.stateMachine.transition('JOURNEY', 'start_or_restart');
    if (!transitioned) {
      this.stateMachine.transition('MENU', 'reset_before_start');
      this.stateMachine.transition('JOURNEY', 'start_or_restart');
    }

    this.bus.emit('session:restarted', { worldSeed: this.session.worldSeed });
    this.syncDomState();
    this.pushAllSnapshotsNow();
  }

  public pause(): void {
    this.stateMachine.setPaused(true);
  }

  public resume(): void {
    this.audio.unlock();
    this.stateMachine.setPaused(false);
  }

  public returnToMenu(wishText = ''): void {
    this.vehicleInspect = null;
    this.input.clearHeld();
    this.loop.resetAccumulator();
    this.ledger.reset();
    this.storyDirector.reset();
    this.storyFrame = null;
    this.scene3d.clearStoryEntities();
    this.resetPhase02State();
    const fresh = createInitialState(wishText);
    Object.assign(this.sim, fresh);
    this.journey = this.createInitialJourneyState();
    this.vehicle = this.createInitialVehicleState();
    this.cockpit = createInitialCockpitState();
    this.hoveredCockpitControl = null;
    this.stateMachine.transition('MENU', 'return_to_menu');
    this.pushAllSnapshotsNow();
  }

  public toggleMute(): void {
    this.audio.unlock();
    const nextMuted = !this.audio.isMuted();
    this.audio.setMuted(nextMuted);
    this.prefs.settings.muted = nextMuted;
    this.session.settings.muted = nextMuted;
    saveUserPrefs(this.prefs);
    this.callbacks.onMutedChange(nextMuted);
    this.pushAllSnapshotsNow();
  }

  public updateSettings(patch: Partial<AccessibilitySettings>): void {
    const mergedVhsConfig: VhsEffectConfig = {
      ...DEFAULT_VHS_EFFECT_CONFIG,
      ...(this.prefs.settings.vhsConfig ?? {}),
      ...(patch.vhsConfig ?? {}),
    };
    const nextQuality =
      patch.graphicsQuality !== undefined
        ? normalizeGraphicsQuality(patch.graphicsQuality)
        : this.prefs.settings.graphicsQuality;

    this.prefs.settings = {
      ...this.prefs.settings,
      ...patch,
      graphicsQuality: nextQuality,
      vhsConfig: mergedVhsConfig,
    };
    this.session.settings = {
      ...this.prefs.settings,
      vhsConfig: { ...mergedVhsConfig },
    };

    if (patch.muted !== undefined) {
      this.audio.setMuted(patch.muted);
      this.callbacks.onMutedChange(patch.muted);
    }
    if (patch.graphicsQuality !== undefined) {
      this.scene3d.setGraphicsQuality(nextQuality);
    }
    if (patch.adaptiveResolution !== undefined || patch.manualRenderScale !== undefined) {
      this.scene3d.setAdaptiveResolution(
        this.session.settings.adaptiveResolution ?? true,
        this.session.settings.manualRenderScale ?? 1.0,
      );
    }
    saveUserPrefs(this.prefs);
    this.pushAllSnapshotsNow();
  }

  public debugSetGraphicsQuality(quality: GraphicsQualityPreset): void {
    this.updateSettings({ graphicsQuality: normalizeGraphicsQuality(quality) });
  }

  public debugSetVhsConfig(patch: Partial<VhsEffectConfig>): void {
    this.updateSettings({
      vhsConfig: {
        ...DEFAULT_VHS_EFFECT_CONFIG,
        ...(this.session.settings.vhsConfig ?? {}),
        ...patch,
      },
    });
  }

  /**
   * Developer/verification helper for Phase 04 multi-seed traversal smoke testing.
   * Teleports vehicle cleanly onto the authoritative 1:1 spline at targetRouteS and syncs chunks.
   */
  public debugTeleportToRouteS(targetRouteS: number): EngineDiagnostics {
    const s = Math.max(0, Math.min(CANONICAL_TOTAL_JOURNEY_METERS - 2, targetRouteS));
    const frame = this.worldRoute.sampleAt(s);
    const lat = 1.25;
    const wx = frame.x + frame.rx * lat;
    const wz = frame.z + frame.rz * lat;
    const wy = this.worldRoute.computeRoadSurfaceHeight(frame, lat);
    const roadYaw = Math.atan2(frame.tx, frame.tz);

    const prevSpeed = Math.max(12, Math.abs(this.vehiclePhysics.forwardSpeedMps));
    this.vehiclePhysics = createVehiclePhysicsState({
      x: wx,
      y: wy,
      z: wz,
      yaw: roadYaw,
      initialSpeedMps: prevSpeed,
      fuelL: Math.max(10, this.vehiclePhysics.fuelL),
    });
    this.vehiclePhysics.gear = 3;
    this.vehiclePhysics.engineRPM = 2450;

    this.journey.routeS = s;
    this.journey.maxRouteS = Math.max(this.journey.maxRouteS, s);
    this.journey.mileIndex = frame.mileIndex;
    this.currentChunkIndex = frame.chunkIndex;
    this.currentLateralOffsetM = lat;

    const clampedMile = Math.min(11, Math.max(1, frame.mileIndex));
    this.sim.currentMile = clampedMile;
    const mileFrac = Math.max(
      0,
      Math.min(0.99, (s - (clampedMile - 1) * CANONICAL_METERS_PER_MILE) / CANONICAL_METERS_PER_MILE),
    );
    this.sim.distanceMeters = (clampedMile - 1 + mileFrac) * 300;
    this.sim.lateralOffset = lat;

    if (s >= CANONICAL_ELEVEN_MILES_METERS && this.stateMachine.getState() === 'JOURNEY') {
      this.stateMachine.transition('FINAL_STRETCH', 'debug_teleport_final_stretch');
    } else if (s < CANONICAL_ELEVEN_MILES_METERS && this.stateMachine.getState() === 'FINAL_STRETCH') {
      this.stateMachine.transition('JOURNEY', 'debug_teleport_journey');
    }

    this.storyDirector.syncForDebugTeleport(s);
    this.scene3d.clearStoryEntities();
    this.vehicle.controlLocks.drivingLocked = false;
    this.vehicle.controlLocks.lockReason = null;
    this.sim.switches.eyesClosed = false;
    if (this.stateMachine.getState() === 'STORY_CINEMATIC') {
      this.stateMachine.transition(
        s >= CANONICAL_ELEVEN_MILES_METERS ? 'FINAL_STRETCH' : 'JOURNEY',
        'debug_teleport_exit_cinematic',
      );
    }
    this.storyFrame = this.storyDirector.step({
      routeS: s,
      maxRouteS: this.journey.maxRouteS,
      elapsedActiveS: this.journey.elapsedActiveS,
      dt: 0,
      reducedEffects: this.session.settings.reducedEffects,
      skipVisionLossSequences: this.session.settings.skipVisionLossSequences,
    });
    this.syncStoryCinematicLock(false);

    this.scene3d.syncWorldForTeleport(s, wx, wy, wz);
    this.syncVehicleFromPhysics();
    this.pushAllSnapshotsNow();
    return this.getDiagnostics();
  }

  private syncStoryCinematicLock(prevStoryCinematic: boolean): void {
    if (!this.storyFrame) return;
    const isNowCinematic = this.storyFrame.vehicleEffects.cinematicActive;

    if (
      this.storyFrame.enteredCinematicId ||
      (isNowCinematic && this.stateMachine.getState() !== 'STORY_CINEMATIC')
    ) {
      this.input.clearHeld();
      this.vehicle.controlLocks.drivingLocked = true;
      this.vehicle.controlLocks.lockReason = this.storyFrame.vehicleEffects.lockReason;
      this.bus.emit('vehicle:vision_lock_changed', {
        locked: true,
        reason: this.vehicle.controlLocks.lockReason,
      });
      if (this.stateMachine.getState() !== 'STORY_CINEMATIC') {
        this.stateMachine.transition(
          'STORY_CINEMATIC',
          `story_cinematic_${this.storyFrame.vehicleEffects.cinematicId ?? 'active'}`,
        );
      }
    } else if (
      this.storyFrame.exitedCinematicId ||
      this.storyFrame.shouldClearStaleInputs ||
      (prevStoryCinematic && !isNowCinematic)
    ) {
      this.input.clearHeld();
      this.vehicle.controlLocks.drivingLocked = false;
      this.vehicle.controlLocks.lockReason = null;
      this.sim.switches.eyesClosed = false;
      this.bus.emit('vehicle:vision_lock_changed', {
        locked: false,
        reason: null,
      });
      if (this.stateMachine.getState() === 'STORY_CINEMATIC') {
        const targetState =
          this.journey.maxRouteS >= CANONICAL_ELEVEN_MILES_METERS ? 'FINAL_STRETCH' : 'JOURNEY';
        this.stateMachine.transition(targetState, 'story_cinematic_completed');
      }
    }
  }

  /**
   * Accessible skip for currently running automated STORY_CINEMATIC sequences (Mile 9 / Mile 11).
   * Restores full visibility, unlocks driving, clears stale held inputs, and returns cleanly to JOURNEY/FINAL_STRETCH.
   */
  public skipStoryCinematic(): boolean {
    if (this.disposed) return false;
    const skipped = this.storyDirector.skipActiveCinematic();
    if (!skipped && this.stateMachine.getState() !== 'STORY_CINEMATIC') {
      return false;
    }

    this.audio.unlock();
    this.audio.playSwitchClick(false);
    this.input.clearHeld();
    this.vehicle.controlLocks.drivingLocked = false;
    this.vehicle.controlLocks.lockReason = null;
    this.sim.switches.eyesClosed = false;
    this.scene3d.clearStoryEntities();

    this.storyFrame = this.storyDirector.step({
      routeS: this.journey.routeS,
      maxRouteS: this.journey.maxRouteS,
      elapsedActiveS: this.journey.elapsedActiveS,
      dt: 0,
      reducedEffects: this.session.settings.reducedEffects,
      skipVisionLossSequences: this.session.settings.skipVisionLossSequences,
    });

    if (this.stateMachine.getState() === 'STORY_CINEMATIC') {
      const targetState =
        this.journey.maxRouteS >= CANONICAL_ELEVEN_MILES_METERS ? 'FINAL_STRETCH' : 'JOURNEY';
      this.stateMachine.transition(targetState, 'story_cinematic_skipped');
    }

    this.pushAllSnapshotsNow();
    return true;
  }

  /**
   * Developer-only helper (?debug=1 / verification): jumps to a canonical Story Mode mile (1..11, 12 = Final Segment)
   * and optionally advances its mandatory story beat cleanly into REVEAL for atmospheric inspection.
   */
  public debugJumpToMile(mile: number, triggerBeat = true): EngineDiagnostics {
    const clampedMile = Math.max(1, Math.min(12, Math.round(mile)));
    const st = this.stateMachine.getState();
    if (st !== 'JOURNEY' && st !== 'FINAL_STRETCH' && st !== 'STORY_CINEMATIC') {
      this.startJourney('Tìm lại cuộc sống bình thường');
    }

    const profile = getStoryProfileByMile(clampedMile);
    const beat = profile.requiredBeats[0];
    const targetS =
      triggerBeat && beat ? beat.triggerRouteS + 2 : Math.min(profile.endM - 60, profile.startM + 60);

    // Ensure target mile can trigger cleanly even after jumping backwards in the inspector
    this.debugTeleportToRouteS(targetS);

    if (triggerBeat && beat) {
      // Advance StoryDirector smoothly into REVEAL phase for immediate visual & telemetry inspection
      const targetAdvanceS = Math.min(beat.foreshadowS + Math.min(1.4, beat.revealS * 0.55), 8.5);
      const sliceDt = 0.2;
      let acc = 0;
      while (acc < targetAdvanceS) {
        this.storyFrame = this.storyDirector.step({
          routeS: this.journey.routeS,
          maxRouteS: this.journey.maxRouteS,
          elapsedActiveS: this.journey.elapsedActiveS + acc,
          dt: sliceDt,
          reducedEffects: this.session.settings.reducedEffects,
          skipVisionLossSequences: this.session.settings.skipVisionLossSequences,
        });
        for (const cue of this.storyFrame.audioDirectives.oneShotCues) {
          this.audio.playSpatialStoryCue(cue, this.cabinLookYawRad);
        }
        this.syncStoryCinematicLock(Boolean(this.storyFrame?.vehicleEffects.cinematicActive));
        acc += sliceDt;
        if (this.storyFrame.lifecycleState === 'REVEAL' && acc >= beat.foreshadowS + 0.6) {
          break;
        }
      }
      this.syncStoryCinematicLock(false);
      // Keep radio power visual synced when inspecting Mile 6
      if (clampedMile === 6 && this.storyFrame?.vehicleEffects.radioMotifActive) {
        this.cockpit.radio.power = true;
        this.syncSimSwitchesFromCockpit();
      }
    }

    this.pushAllSnapshotsNow();
    return this.getDiagnostics();
  }

  public debugSetCabinLook(yawRad: number, pitchRad: number): void {
    const clamped = clampDriverCameraLook(yawRad, pitchRad);
    this.cabinLookYawRad = clamped.yawRad;
    this.cabinLookPitchRad = clamped.pitchRad;
    this.pushAllSnapshotsNow();
  }

  /**
   * Developer/verification helper to switch deterministic world seed cleanly and verify generation.
   */
  public debugSetWorldSeed(seed: string): EngineDiagnostics {
    const cleanSeed = seed.trim() || DEFAULT_WORLD_SEED;
    this.session.worldSeed = cleanSeed;
    this.worldRoute = new ProceduralWorldRoute(cleanSeed);
    this.scene3d.attachWorldRoute(this.worldRoute, this.session.settings.graphicsQuality, 0);
    this.startJourney('Tìm lại cuộc sống bình thường');
    return this.getDiagnostics();
  }

  public getWorldValidationReport(): RouteValidationReport {
    return this.worldRoute.validation;
  }

  // ---------------------------------------------------------------------------
  // PHASE 02 PREPARATION ACTIONS
  // ---------------------------------------------------------------------------
  public interactNow(): void {
    const st = this.stateMachine.getState();
    if (st !== 'PREPARATION_HOME' && st !== 'PREPARATION_STATION') return;
    if (this.activeLore || this.fuelModalOpen || this.departureModalOpen) return;

    const target = findActivePrepInteractable(
      this.prepCtrl,
      this.prep,
      this.prepScene3d.interactables,
    );

    if (this.prep.inVehicle && !target) {
      this.exitVehicleDuringPreparation();
      return;
    }

    if (!target) return;
    this.audio.unlock();

    switch (target.kind) {
      case 'door': {
        this.audio.playDoorCreak();
        if (target.doorId === 'house_garage') {
          this.prep.houseDoorOpen = !this.prep.houseDoorOpen;
        } else if (target.doorId === 'store_front') {
          this.prep.storeDoorOpen = !this.prep.storeDoorOpen;
        }
        break;
      }
      case 'lore': {
        if (target.loreId && INSPECTABLE_LORE[target.loreId]) {
          this.audio.playSwitchClick(false);
          markInspected(this.prep, target.loreId);
          this.activeLore = INSPECTABLE_LORE[target.loreId];
        }
        break;
      }
      case 'attendant': {
        this.audio.playSwitchClick(false);
        markInspected(this.prep, 'attendant_dialogue');
        this.prep.talkedToAttendant = true;
        this.activeLore = INSPECTABLE_LORE.attendant_dialogue;
        break;
      }
      case 'item': {
        if (!target.itemId) break;
        const result = collectPrepItem(this.prep, target.itemId);
        if (result.ok) {
          this.audio.playItemPickup();
          this.showToast(
            result.costUsd > 0
              ? `Đã mua ${target.labelVi} (-$${result.costUsd.toFixed(2)})`
              : `Đã cất vào xe: ${target.labelVi}`,
          );
        } else if (result.reason === 'reserved_for_fuel') {
          this.showToast('Cần giữ đủ tiền để đổ đầy bình xăng 60L ($36.00) trước.');
        }
        break;
      }
      case 'vehicle_enter': {
        this.enterVehicleDuringPreparation();
        break;
      }
      case 'fuel_pump': {
        this.audio.playSwitchClick(false);
        this.fuelModalOpen = true;
        this.prep.visitedStation = true;
        break;
      }
      case 'departure_gate': {
        this.openDepartureConfirmation();
        break;
      }
    }

    this.pushAllSnapshotsNow();
  }

  public enterVehicleDuringPreparation(): void {
    const st = this.stateMachine.getState();
    if (st !== 'PREPARATION_HOME' && st !== 'PREPARATION_STATION') return;
    this.audio.unlock();
    this.audio.playSwitchClick(true);
    this.prep.inVehicle = true;
    this.prepCtrl.vehicle.headlightsOn = true;
    this.prepCtrl.yaw = 0;
    this.prepCtrl.pitch = 0;
    this.showToast('Đã vào xe · W/S lái, A/D đánh lái, [V] góc nhìn ngoài (chỉ trước khi khởi hành), [E] xuống xe.');
    this.pushAllSnapshotsNow();
  }

  public exitVehicleDuringPreparation(): void {
    if (this.prep.departureConfirmed || this.vehicle.controlLocks.cabinExitLocked) {
      this.showToast('Cửa xe đã khóa chặt sau khi rời thị trấn.');
      return;
    }
    if (!this.prep.inVehicle) return;
    this.audio.playSwitchClick(true);
    this.prep.inVehicle = false;
    this.prep.exteriorInspectionCam = false;
    this.prepCtrl.vehicleSpeedMps = 0;
    const exitPos = computeVehicleExitPosition(this.prepCtrl, this.prepScene3d.colliders);
    this.prepCtrl.playerX = exitPos.x;
    this.prepCtrl.playerZ = exitPos.z;
    this.pushAllSnapshotsNow();
  }

  public toggleExteriorCamera(): void {
    if (this.prep.departureConfirmed || this.vehicle.controlLocks.exteriorCameraLocked) {
      return;
    }
    if (!this.prep.inVehicle) return;
    this.prep.exteriorInspectionCam = !this.prep.exteriorInspectionCam;
    this.pushAllSnapshotsNow();
  }

  public closeLoreModal(): void {
    this.activeLore = null;
    this.pushAllSnapshotsNow();
  }

  public setFuelModalOpen(open: boolean): void {
    this.fuelModalOpen = open;
    this.pushAllSnapshotsNow();
  }

  public setInventoryOpen(open: boolean): void {
    this.inventoryOpen = open;
    this.pushAllSnapshotsNow();
  }

  public buyFuelLiters(liters: number): { ok: boolean; litersAdded: number; costUsd: number } {
    this.audio.unlock();
    const res = purchaseFuel(this.prep, liters);
    if (res.ok) {
      this.vehicle.fuelL = this.prep.fuelL;
      this.audio.playItemPickup();
      this.showToast(
        `Đã bơm +${res.litersAdded.toFixed(0)}L (-$${res.costUsd.toFixed(2)}) · Bình xăng: ${this.prep.fuelL.toFixed(0)}/${this.prep.fuelCapacityL}L`,
      );
    }
    this.pushAllSnapshotsNow();
    return res;
  }

  public buyOptionalStoreItem(itemId: PrepItemId): { ok: boolean; reason?: string } {
    this.audio.unlock();
    const res = collectPrepItem(this.prep, itemId);
    if (res.ok) {
      this.audio.playItemPickup();
      this.showToast(`Đã mua vật phẩm (-$${res.costUsd.toFixed(2)})`);
    } else if (res.reason === 'reserved_for_fuel') {
      this.showToast('Ngân sách bảo vệ nhiên liệu: cần chừa đủ tiền đổ đầy bình xăng 60L.');
    }
    this.pushAllSnapshotsNow();
    return res;
  }

  public moveItemToSlot(itemId: PrepItemId, slot: VehicleStorageSlot): void {
    if (assignItemStorageSlot(this.prep, itemId, slot)) {
      this.audio.playSwitchClick(false);
      this.pushAllSnapshotsNow();
    }
  }

  public openDepartureConfirmation(): void {
    const st = this.stateMachine.getState();
    if (st !== 'PREPARATION_HOME' && st !== 'PREPARATION_STATION' && st !== 'DEPARTURE') return;
    this.fuelModalOpen = false;
    this.inventoryOpen = false;
    this.activeLore = null;
    this.departureModalOpen = true;
    this.prepCtrl.vehicleSpeedMps = 0;
    if (st !== 'DEPARTURE') {
      this.stateMachine.transition('DEPARTURE', 'open_departure_confirmation');
    }
    this.pushAllSnapshotsNow();
  }

  public cancelDepartureConfirmation(): void {
    this.departureModalOpen = false;
    if (this.stateMachine.getState() === 'DEPARTURE') {
      this.stateMachine.transition(
        this.prep.visitedStation ? 'PREPARATION_STATION' : 'PREPARATION_HOME',
        'cancel_departure',
      );
    }
    this.pushAllSnapshotsNow();
  }

  /**
   * Confirms final departure: permanently locks cabin exit & exterior camera,
   * then runs the 6-second automated FICTIONAL_TRANSITION into JOURNEY.
   */
  public confirmDeparture(): boolean {
    const check = canConfirmDeparture(this.prep);
    if (!check.allowed) {
      this.showToast('Bạn cần mang theo Ví tiền và Ghi chú trên bàn làm việc trước khi khởi hành.');
      return false;
    }

    this.audio.unlock();
    this.audio.playTransitionSweep();

    this.departureModalOpen = false;
    this.fuelModalOpen = false;
    this.inventoryOpen = false;
    this.activeLore = null;

    this.prep.departureConfirmed = true;
    this.prep.inVehicle = true;
    this.prep.exteriorInspectionCam = false;
    this.prepCtrl.vehicle.x = -2.2;
    this.prepCtrl.vehicle.z = Math.max(92, this.prepCtrl.vehicle.z);
    this.prepCtrl.vehicle.yaw = 0;
    this.prepCtrl.vehicle.headlightsOn = true;

    this.vehicle.fuelL = this.prep.fuelL;
    this.vehicle.controlLocks.cabinExitLocked = true;
    this.vehicle.controlLocks.exteriorCameraLocked = true;
    this.vehicle.controlLocks.drivingLocked = true;
    this.vehicle.controlLocks.lockReason = 'fictional_transition_autopilot';
    enforcePostDeparturePanelLocks(this.cockpit);

    this.transitionTimeS = 0;
    if (this.stateMachine.getState() !== 'DEPARTURE') {
      this.stateMachine.transition('DEPARTURE', 'confirm_departure');
    }
    this.stateMachine.transition('FICTIONAL_TRANSITION', 'departure_confirmed');
    this.pushAllSnapshotsNow();
    return true;
  }

  public quickDriveToStation(): void {
    const st = this.stateMachine.getState();
    if (st !== 'PREPARATION_HOME' && st !== 'PREPARATION_STATION') return;
    this.prep.inVehicle = true;
    this.prep.visitedStation = true;
    this.prepCtrl.vehicle.x = 2.1;
    this.prepCtrl.vehicle.z = 75.3;
    this.prepCtrl.vehicle.yaw = 0;
    this.prepCtrl.vehicle.headlightsOn = true;
    this.prepCtrl.vehicleSpeedMps = 0;
    if (st !== 'PREPARATION_STATION') {
      this.stateMachine.transition('PREPARATION_STATION', 'arrived_pinecrest');
    }
    this.showToast('Đã tới trạm xăng Pinecrest Fuel & Mart · Nhấn [E] để bơm xăng hoặc xuống xe.');
    this.pushAllSnapshotsNow();
  }

  // ---------------------------------------------------------------------------
  // PHASE 03 INTERACTIVE COCKPIT & SWITCH CONTROLS
  // ---------------------------------------------------------------------------
  public triggerCockpitInteraction(controlId: CockpitControlId): void {
    if (!this.stateMachine.getPermissions().cabinControlsAllowed) return;
    this.audio.unlock();

    const postDepartureLocked =
      this.vehicle.controlLocks.cabinExitLocked || this.prep.departureConfirmed;
    const res = triggerCockpitControl(this.cockpit, controlId, postDepartureLocked);

    if (res.sound === 'ignition') {
      this.audio.playIgnitionCrank();
    } else if (res.sound === 'door') {
      this.audio.playDoorCreak();
    } else if (res.sound === 'heavy_switch') {
      this.audio.playSwitchClick(true);
    } else if (res.sound === 'switch') {
      this.audio.playSwitchClick(false);
    }

    this.syncSimSwitchesFromCockpit();
    this.syncVehicleFromPhysics();

    if (controlId === 'headlights' || controlId === 'high_beams') {
      this.bus.emit('vehicle:switch_toggled', {
        control: 'headlights',
        value: this.sim.switches.headlights,
      });
    } else if (controlId === 'climate_fan' || controlId === 'climate_temp') {
      this.bus.emit('vehicle:switch_toggled', {
        control: 'heater',
        value: this.sim.switches.heater,
      });
    } else if (controlId === 'radio_power') {
      this.bus.emit('vehicle:switch_toggled', {
        control: 'radio',
        value: this.sim.switches.radio,
      });
    } else if (controlId === 'door_lock') {
      this.bus.emit('vehicle:switch_toggled', {
        control: 'doorsLocked',
        value: this.sim.switches.doorsLocked,
      });
    }

    if (res.label) {
      this.showToast(res.label);
    } else {
      this.pushAllSnapshotsNow();
    }
  }

  private handleCockpitCanvasClick(ndcX: number, ndcY: number): void {
    if (this.vehicleInspect) return;
    if (!this.stateMachine.getPermissions().cabinControlsAllowed) return;
    const hit = this.scene3d.pickCockpitControl(ndcX, ndcY);
    if (!hit) return;
    this.triggerCockpitInteraction(hit.controlId);
  }

  private syncSimSwitchesFromCockpit(): void {
    this.sim.switches.headlights =
      this.cockpit.electricalPowered && this.cockpit.headlightsMode !== 'off';
    this.sim.switches.heater =
      this.cockpit.electricalPowered && this.cockpit.climate.heaterActive;
    this.sim.switches.radio =
      this.cockpit.electricalPowered && this.cockpit.radio.power;
    this.sim.switches.doorsLocked = this.cockpit.doorsLocked;
  }

  public toggleSwitch(control: 'headlights' | 'heater' | 'radio' | 'doorsLocked'): void {
    if (!this.stateMachine.getPermissions().cabinControlsAllowed) return;
    if (control === 'headlights') {
      this.triggerCockpitInteraction('headlights');
    } else if (control === 'heater') {
      // Toggle heater cleanly between fan 0 and fan 2 + warm temp
      if (this.cockpit.climate.heaterActive) {
        this.cockpit.climate.fanSpeed = 0;
        this.cockpit.climate.heaterActive = false;
        this.audio.unlock();
        this.audio.playSwitchClick(false);
        this.syncSimSwitchesFromCockpit();
        this.syncVehicleFromPhysics();
        this.bus.emit('vehicle:switch_toggled', { control: 'heater', value: false });
        this.showToast('Máy sưởi cabin: TẮT');
      } else {
        this.cockpit.climate.fanSpeed = 2;
        this.cockpit.climate.tempSlider = Math.max(0.75, this.cockpit.climate.tempSlider);
        this.cockpit.climate.heaterActive = true;
        this.audio.unlock();
        this.audio.playSwitchClick(false);
        this.syncSimSwitchesFromCockpit();
        this.syncVehicleFromPhysics();
        this.bus.emit('vehicle:switch_toggled', { control: 'heater', value: true });
        this.showToast('Máy sưởi cabin: BẬT (Mức 2)');
      }
    } else if (control === 'radio') {
      this.triggerCockpitInteraction('radio_power');
    } else if (control === 'doorsLocked') {
      this.triggerCockpitInteraction('door_lock');
    }
  }

  public setPointerVisionHold(active: boolean): void {
    if (!this.stateMachine.getPermissions().cabinControlsAllowed && active) return;
    this.input.setPointerVisionHold(active);
    this.updateVisionLock(active);
    this.pushAllSnapshotsNow();
  }

  public getDiagnostics(): EngineDiagnostics {
    const assetStats = this.assets.getStats();
    const vehicleReport = this.scene3d.vehicleAdapter.getLoadReport();
    const worldDiag = this.scene3d.getWorldDiagnostics();
    const routeVal = this.worldRoute.validation;
    const storyDiag = this.storyFrame?.diagnostics ?? this.storyDirector.getLastFrame()?.diagnostics;
    return {
      state: this.stateMachine.getState(),
      paused: this.stateMachine.isPaused(),
      settingsOpen: this.stateMachine.isSettingsOpen(),
      worldSeed: this.session.worldSeed,
      routeS: Number(this.journey.routeS.toFixed(2)),
      maxRouteS: Number(this.journey.maxRouteS.toFixed(2)),
      tripM: Number(this.journey.tripM.toFixed(2)),
      mileIndex: this.journey.mileIndex,
      triggeredEventIds: this.ledger.getIds(),
      activeLoops: this.loop.isRunning() ? 1 : 0,
      activeInputListeners: this.input.getActiveListenerCount(),
      activeAudioGraphs: 1,
      assetCount: assetStats.total,
      fallbackAssetCount: assetStats.fallbackCount,
      fixedTickCount: this.loop.getFixedTickCount(),
      renderFrameCount: this.loop.getRenderFrameCount(),
      isSoftwareGl: this.scene3d.isSoftwareGl,
      drivingLocked: this.vehicle.controlLocks.drivingLocked,
      vehicleAssetSource: vehicleReport.source,
      vehicleTriangles: vehicleReport.activeTriangles,
      vehicleArchivedHidden: vehicleReport.archivedHiddenCount,
      vehicleBoundNodes: vehicleReport.boundControlNodes,
      vehicleGear: this.vehiclePhysics.gear,
      vehicleRpm: Math.round(this.vehiclePhysics.engineRPM),
      tripMiles: Number(this.cockpit.tripMiles.toFixed(2)),
      fuelL: Number(this.vehiclePhysics.fuelL.toFixed(2)),
      worldGeneratorVersion: this.worldRoute.generatorVersion,
      chunkIndex: this.currentChunkIndex,
      activeChunkCount: worldDiag?.activeChunkCount ?? 0,
      peakActiveChunkCount: worldDiag?.peakActiveChunkCount ?? 0,
      loadedChunkIds: worldDiag?.loadedChunkIds ?? [],
      lastChunkBuildMs: worldDiag?.lastChunkBuildMs ?? 0,
      maxChunkBuildMs: worldDiag?.maxChunkBuildMs ?? 0,
      totalChunksBuilt: worldDiag?.totalChunksBuilt ?? 0,
      totalChunksDisposed: worldDiag?.totalChunksDisposed ?? 0,
      measuredRouteLengthM: Number(routeVal.measuredArcLengthM.toFixed(3)),
      routeArcLengthErrorPct: Number(routeVal.totalArcErrorPct.toFixed(5)),
      renderOriginRebaseCount: worldDiag?.renderOriginRebaseCount ?? 0,
      graphicsQuality: this.session.settings.graphicsQuality,
      storyProfileId: storyDiag?.activeProfileId,
      storyProfileTheme: storyDiag?.activeProfileTheme,
      storyEventId: storyDiag?.currentEventId ?? null,
      storyEventState: storyDiag?.eventLifecycleState ?? 'PENDING',
      storyCompletedMandatoryIds: storyDiag?.completedMandatoryIds ?? [],
      storyPendingMandatoryIds: storyDiag?.pendingMandatoryIds ?? [],
      storyTotalMandatoryCount: storyDiag?.totalMandatoryCount ?? 12,
      storyActiveEntities: storyDiag?.activeEntities ?? [],
      storyInternalTension: storyDiag?.internalTension ?? 0,
      storyActiveVehicleOverrides: storyDiag?.activeVehicleOverrides ?? [],
      storyCameraPolicy: storyDiag?.cameraPolicy ?? 'free_cabin',
      storyCleanupCount: storyDiag?.cleanupCount ?? 0,
      storyCancelledCount: storyDiag?.cancelledCount ?? 0,
      storyCinematicActive: storyDiag?.cinematicActive ?? false,
      storyCinematicId: storyDiag?.cinematicId ?? null,
      reducedEffects: this.session.settings.reducedEffects,
      skipVisionLossSequences: this.session.settings.skipVisionLossSequences,
      vhsEnabled: this.session.settings.vhsEnabled,
      renderTelemetry: this.scene3d.getRenderTelemetry(),
    };
  }

  public getSessionConfig(): SessionConfig {
    return {
      ...this.session,
      settings: { ...this.session.settings },
    };
  }

  public getJourneyState(): JourneyState {
    return {
      ...this.journey,
      events: this.ledger.snapshot(),
    };
  }

  public getVehicleState(): VehicleState {
    return {
      ...this.vehicle,
      pose: {
        ...this.vehicle.pose,
        position: { ...this.vehicle.pose.position },
        rotation: { ...this.vehicle.pose.rotation },
      },
      velocity: { ...this.vehicle.velocity },
      angularVelocity: { ...this.vehicle.angularVelocity },
      electrical: { ...this.vehicle.electrical },
      controlLocks: { ...this.vehicle.controlLocks },
    };
  }

  private handleOneShotAction(action: OneShotAction): void {
    switch (action) {
      case 'start_primary':
        if (this.stateMachine.getState() === 'MENU' && !this.vehicleInspect) {
          this.startStory();
        }
        break;
      case 'skip_opening':
        this.skipOpening();
        break;
      case 'skip_cinematic':
        this.skipStoryCinematic();
        break;
      case 'toggle_mute':
        this.toggleMute();
        break;
      case 'toggle_pause':
        if (this.activeLore) {
          this.closeLoreModal();
        } else if (this.fuelModalOpen) {
          this.setFuelModalOpen(false);
        } else if (this.inventoryOpen) {
          this.setInventoryOpen(false);
        } else if (this.departureModalOpen) {
          this.cancelDepartureConfirmation();
        } else if (this.stateMachine.isPaused()) {
          this.resume();
        } else {
          this.pause();
        }
        break;
      case 'interact':
        this.interactNow();
        break;
      case 'toggle_exterior_cam':
        this.toggleExteriorCamera();
        break;
      case 'toggle_inventory':
        if (
          this.stateMachine.getState() === 'PREPARATION_HOME' ||
          this.stateMachine.getState() === 'PREPARATION_STATION'
        ) {
          this.setInventoryOpen(!this.inventoryOpen);
        }
        break;
      case 'toggle_headlights':
        this.toggleSwitch('headlights');
        break;
      case 'toggle_high_beams':
        this.triggerCockpitInteraction('high_beams');
        break;
      case 'toggle_heater':
        this.toggleSwitch('heater');
        break;
      case 'toggle_radio':
        this.toggleSwitch('radio');
        break;
      case 'toggle_doors':
        this.toggleSwitch('doorsLocked');
        break;
      case 'toggle_wipers':
        this.triggerCockpitInteraction('wiper_stalk');
        break;
      case 'toggle_interior_light':
        this.triggerCockpitInteraction('interior_light');
        break;
      case 'toggle_glovebox':
        this.triggerCockpitInteraction('glovebox');
        break;
      case 'toggle_ignition':
        this.triggerCockpitInteraction('ignition');
        break;
      case 'reset_trip':
        this.triggerCockpitInteraction('trip_reset');
        break;
      case 'shift_up':
        if (this.stateMachine.getPermissions().drivingInputAllowed) {
          this.pendingShiftUp = true;
        }
        break;
      case 'shift_down':
        if (this.stateMachine.getPermissions().drivingInputAllowed) {
          this.pendingShiftDown = true;
        }
        break;
    }
  }

  private updateVisionLock(visionObscured: boolean): void {
    const prevLocked = this.vehicle.controlLocks.drivingLocked;
    this.vehicle.controlLocks.drivingLocked = visionObscured;
    this.vehicle.controlLocks.lockReason = visionObscured
      ? 'vision_obscured_autopilot'
      : null;
    this.sim.switches.eyesClosed = visionObscured;
    if (prevLocked !== visionObscured) {
      this.bus.emit('vehicle:vision_lock_changed', {
        locked: visionObscured,
        reason: this.vehicle.controlLocks.lockReason,
      });
    }
  }

  private queryJourneySurface(worldX: number, worldZ: number): SurfaceContactSample {
    return this.worldRoute.queryVehicleSurface(worldX, worldZ, this.journey.routeS);
  }

  private handleFixedUpdate(fixedDt: number): void {
    if (this.noticeTimerS > 0) {
      this.noticeTimerS = Math.max(0, this.noticeTimerS - fixedDt);
      if (this.noticeTimerS === 0) {
        this.noticeToast = null;
      }
    }

    const stateId = this.stateMachine.getState();

    // 1. 108-second Opening Cinematic Timeline
    if (stateId === 'OPENING') {
      if (!this.freezeOpeningClock) {
        this.openingTimeS += fixedDt;
        if (this.openingTimeS >= OPENING_TOTAL_DURATION_S) {
          this.openingTimeS = OPENING_TOTAL_DURATION_S;
          this.stateMachine.transition('PREPARATION_HOME', 'opening_completed');
          this.showToast('Kiểm tra nhà, lấy ví & ghi chú, rồi lái xe tới trạm xăng Pinecrest.');
        }
      }
      return;
    }

    // 2. Interactive First-Person & Preparation Driving
    if (stateId === 'PREPARATION_HOME' || stateId === 'PREPARATION_STATION') {
      if (this.activeLore || this.fuelModalOpen || this.inventoryOpen || this.departureModalOpen) {
        this.input.consumePrepInput();
        return;
      }

      const moveInput = this.input.consumePrepInput();
      const stepRes = stepPrepController(
        this.prepCtrl,
        this.prep,
        moveInput,
        this.prepScene3d.colliders,
        fixedDt,
      );

      if (stepRes.enteredStationZone && stateId === 'PREPARATION_HOME') {
        this.prep.visitedStation = true;
        this.stateMachine.transition('PREPARATION_STATION', 'entered_pinecrest_zone');
      } else if (!stepRes.enteredStationZone && stateId === 'PREPARATION_STATION' && this.prepCtrl.playerZ < 48) {
        this.stateMachine.transition('PREPARATION_HOME', 'returned_home_zone');
      }

      if (stepRes.reachedDepartureZone && !this.departureModalOpen) {
        this.openDepartureConfirmation();
      }

      const found = findActivePrepInteractable(
        this.prepCtrl,
        this.prep,
        this.prepScene3d.interactables,
      );
      this.activeInteractable = found
        ? { id: found.id, kind: found.kind, labelEn: found.labelEn, labelVi: found.labelVi }
        : null;
      return;
    }

    // 3. Automated 6-Second Fictional Transition (Driving Input Disabled)
    if (stateId === 'FICTIONAL_TRANSITION') {
      this.transitionTimeS += fixedDt;
      this.prepCtrl.vehicle.z = Math.min(104, this.prepCtrl.vehicle.z + 3.2 * fixedDt);
      this.prepCtrl.vehicle.wheelSpin += (3.2 / 0.33) * fixedDt;
      if (this.transitionTimeS >= FICTIONAL_TRANSITION_DURATION_S) {
        this.startJourney('Một cuộc sống bình thường trở lại');
      }
      return;
    }

    // 4. Phase 03/04 Modular 60Hz Vehicle Physics + Phase 05 StoryDirector Psychological Horror
    if (stateId !== 'JOURNEY' && stateId !== 'FINAL_STRETCH' && stateId !== 'STORY_CINEMATIC') {
      return;
    }

    // Step Phase 05 StoryDirector on canonical arc length (never tripM, pauses cleanly when fixedDt stops)
    const prevStoryCinematic = Boolean(this.storyFrame?.vehicleEffects.cinematicActive);
    this.storyFrame = this.storyDirector.step({
      routeS: this.journey.routeS,
      maxRouteS: this.journey.maxRouteS,
      elapsedActiveS: this.journey.elapsedActiveS,
      dt: fixedDt,
      reducedEffects: this.session.settings.reducedEffects,
      skipVisionLossSequences: this.session.settings.skipVisionLossSequences,
    });

    // Play scheduled spatialized story audio cues on the SINGLE audio engine
    for (const cue of this.storyFrame.audioDirectives.oneShotCues) {
      this.audio.playSpatialStoryCue(cue, this.cabinLookYawRad);
    }

    // Enforce automated STORY_CINEMATIC entry/exit transitions & safe control locking
    this.syncStoryCinematicLock(prevStoryCinematic);

    const activeCinematic = this.storyFrame.vehicleEffects.cinematicActive;
    const driving = this.input.getDrivingInput();
    if (!activeCinematic) {
      this.updateVisionLock(driving.visionObscuredRequested);
    }

    const projBefore = this.worldRoute.projectWorldToRoute(
      this.vehiclePhysics.x,
      this.vehiclePhysics.z,
      this.journey.routeS,
    );
    const frameBefore = projBefore.frame;
    const roadHalfW = frameBefore.roadWidthM * 0.5;

    const barrier: RoadBarrierConstraint = {
      roadCenterX: frameBefore.x,
      halfWidthM: roadHalfW,
      barrierLimitM: frameBefore.fenceOffsetM - 0.35,
      roadTangentX: frameBefore.tx / Math.max(0.25, Math.abs(frameBefore.tz)),
      roadPointX: frameBefore.x,
      roadPointZ: frameBefore.z,
      rightX: frameBefore.rx,
      rightZ: frameBefore.rz,
      roadYawRad: projBefore.roadYawRad,
    };

    const steerRaw = (driving.steerRight ? 1 : 0) - (driving.steerLeft ? 1 : 0);
    // Optional gentle lane-keeping assist if enabled in Settings
    let steerCmd = steerRaw;
    if (this.session.settings.steeringAssist && steerRaw === 0) {
      let yawErr = projBefore.roadYawRad - this.vehiclePhysics.yaw;
      while (yawErr > Math.PI) yawErr -= Math.PI * 2;
      while (yawErr < -Math.PI) yawErr += Math.PI * 2;
      steerCmd = Math.max(-0.35, Math.min(0.35, -yawErr * 0.9));
    }

    const shiftUp = this.pendingShiftUp;
    const shiftDown = this.pendingShiftDown;
    this.pendingShiftUp = false;
    this.pendingShiftDown = false;

    const effectiveDrivingLocked =
      this.vehicle.controlLocks.drivingLocked || this.storyFrame.vehicleEffects.drivingInputLocked;
    const effectiveAutopilot = activeCinematic || driving.visionObscuredRequested;

    const physRes = stepVehiclePhysics(
      this.vehiclePhysics,
      fixedDt,
      {
        throttle: driving.accelerate ? 1 : 0,
        brake: driving.brake ? 1 : 0,
        steer: steerCmd,
        handbrake: driving.handbrake || this.cockpit.handbrakeEngaged,
        shiftUp,
        shiftDown,
        ignitionOn: this.cockpit.ignitionOn,
        autoShiftAssist: this.session.settings.autoShiftAssist,
        drivingLocked: effectiveDrivingLocked,
        visionAutopilot: effectiveAutopilot,
        autopilotTargetSpeedMps: activeCinematic ? 13.5 : 14.5,
        autopilotTargetLateralM: 1.25,
      },
      (wx, wz) => this.queryJourneySurface(wx, wz),
      barrier,
    );

    // Project vehicle onto authoritative 1:1 spline; prevent reversing behind route origin (s = 0)
    let projAfter = this.worldRoute.projectWorldToRoute(
      this.vehiclePhysics.x,
      this.vehiclePhysics.z,
      this.journey.routeS,
    );
    if (projAfter.s <= 0.05) {
      const originFrame = this.worldRoute.sampleAt(0);
      const fwdDot =
        (this.vehiclePhysics.x - originFrame.x) * originFrame.tx +
        (this.vehiclePhysics.z - originFrame.z) * originFrame.tz;
      if (fwdDot < 0) {
        this.vehiclePhysics.x -= originFrame.tx * fwdDot;
        this.vehiclePhysics.z -= originFrame.tz * fwdDot;
        const velDot =
          this.vehiclePhysics.vx * originFrame.tx + this.vehiclePhysics.vz * originFrame.tz;
        if (velDot < 0) {
          this.vehiclePhysics.vx -= originFrame.tx * velDot;
          this.vehiclePhysics.vz -= originFrame.tz * velDot;
        }
        this.vehiclePhysics.currPose.x = this.vehiclePhysics.x;
        this.vehiclePhysics.currPose.z = this.vehiclePhysics.z;
        projAfter = this.worldRoute.projectWorldToRoute(
          this.vehiclePhysics.x,
          this.vehiclePhysics.z,
          0,
        );
      }
    }

    const newRouteS = projAfter.s;
    const newLateral = projAfter.lateralOffsetM;
    this.currentLateralOffsetM = newLateral;
    this.currentChunkIndex = projAfter.frame.chunkIndex;

    const prevMaxMile = Math.min(
      12,
      Math.floor(this.journey.maxRouteS / CANONICAL_METERS_PER_MILE) + 1,
    );

    // Authoritative Phase 04/05 journey progression (routeS reverses cleanly; maxRouteS is strictly monotonic)
    this.journey.elapsedActiveS += fixedDt;
    this.journey.routeS = newRouteS;
    this.journey.maxRouteS = Math.max(this.journey.maxRouteS, newRouteS);
    this.journey.tripM += physRes.distanceDeltaM;
    this.journey.mileIndex = projAfter.frame.mileIndex;

    const newMaxMile = Math.min(
      12,
      Math.floor(this.journey.maxRouteS / CANONICAL_METERS_PER_MILE) + 1,
    );

    // Keep legacy SimulationState HUD telemetry synchronized while StoryDirector owns all Story Mode horror pacing
    const clampedMile = Math.min(11, Math.max(1, projAfter.frame.mileIndex));
    const mileStartM = (clampedMile - 1) * CANONICAL_METERS_PER_MILE;
    const mileFrac = Math.max(
      0,
      Math.min(0.992, (newRouteS - mileStartM) / CANONICAL_METERS_PER_MILE),
    );
    const simProxyDist = (clampedMile - 1 + mileFrac) * 300;

    this.sim.distanceMeters = simProxyDist;
    this.sim.currentMile = clampedMile;
    this.sim.speedKmh = this.vehiclePhysics.speedKmh;
    this.sim.lateralOffset = newLateral;
    this.sim.steerAngle = this.vehiclePhysics.steerInputSmoothed;
    this.sim.hazards.length = 0;

    const simInput: InputState = {
      accelerate: driving.accelerate,
      brake: driving.brake,
      steerLeft: driving.steerLeft,
      steerRight: driving.steerRight,
      closeEyes: effectiveAutopilot,
    };

    const eventRng = () => this.random.get('event').next();
    stepSimulation(this.sim, fixedDt, simInput, eventRng);

    // Story Mode atmospheric discipline: StoryDirector governs horror; suppress legacy prototype arcade hazards/banners/defeat
    this.sim.hazards.length = 0;
    this.sim.knockIntensity = 0;
    this.sim.warningMessage = '';
    this.sim.hull = 3;
    this.sim.sanity = 100;
    this.sim.phase = 'playing';
    this.sim.distanceMeters = simProxyDist;
    this.sim.currentMile = clampedMile;
    this.sim.lateralOffset = newLateral;
    this.sim.steerAngle = this.vehiclePhysics.steerInputSmoothed;
    this.sim.speedKmh = this.vehiclePhysics.speedKmh;
    this.sim.redLightProximity = this.storyFrame.visualEffects.redClimaxIntensity;
    this.sim.vhsGlitch = this.storyFrame.visualEffects.vhsDisturbance;

    // Smoothly blend StoryDirector's cabin thermal offset (Mile 1 cold onset, Mile 8 fictional frost) with heater control
    const heaterLiftC = this.cockpit.climate.heaterActive
      ? 6 + this.cockpit.climate.fanSpeed * 2.5
      : 0;
    const targetCabinC = Math.max(
      -9,
      Math.min(28, 15 + this.storyFrame.vehicleEffects.cabinTempOffsetC + heaterLiftC),
    );
    this.sim.cabinTempC += (targetCabinC - this.sim.cabinTempC) * Math.min(1, fixedDt * 0.65);

    // Reflect StoryDirector radio interference / opening motif non-destructively without locking user toggle
    this.syncSimSwitchesFromCockpit();

    // Step interactive cockpit gauges, wipers, physical mile trip meter & panel locks
    stepCockpitState(
      this.cockpit,
      {
        speedMps: this.vehiclePhysics.forwardSpeedMps,
        engineRPM: this.vehiclePhysics.engineRPM,
        fuelL: this.vehiclePhysics.fuelL,
        fuelCapacityL: this.vehiclePhysics.fuelCapacityL,
        coolantTempC: this.vehiclePhysics.coolantTempC,
        distanceDeltaM: physRes.distanceDeltaM,
        postDepartureLocked: true,
        radioCursed: this.storyFrame.vehicleEffects.radioInterference > 0.25,
        elapsedS: this.journey.elapsedActiveS,
      },
      fixedDt,
    );

    this.syncVehicleFromPhysics();

    if (physRes.shiftedGear) {
      this.audio.playGearShift();
    }

    if (physRes.barrierHit && physRes.barrierImpactSpeedMps > 2.2) {
      this.sim.cameraTrauma = Math.min(1, this.sim.cameraTrauma + 0.28);
      this.audio.playSuspensionThud(Math.min(1, physRes.barrierImpactSpeedMps / 6));
    }

    // Monotonic 1:1 mile crossing ledger triggers (never re-trigger when reversing)
    if (newMaxMile > prevMaxMile && newMaxMile <= 11) {
      const evtId = `evt_m${String(newMaxMile).padStart(2, '0')}_entered`;
      if (
        this.ledger.triggerOnce(
          evtId,
          newMaxMile,
          this.journey.routeS,
          this.journey.elapsedActiveS,
          this.bus,
        )
      ) {
        this.bus.emit('journey:mile_entered', {
          mileIndex: newMaxMile,
          routeS: this.journey.routeS,
        });
      }
    }

    // Canonical Mile 11 -> Final Stretch transition at 17,702.784 m
    if (
      this.journey.maxRouteS >= CANONICAL_ELEVEN_MILES_METERS &&
      this.stateMachine.getState() === 'JOURNEY'
    ) {
      this.ledger.triggerOnce(
        'evt_final_stretch_entered',
        12,
        this.journey.routeS,
        this.journey.elapsedActiveS,
        this.bus,
      );
      this.stateMachine.transition('FINAL_STRETCH', 'passed_mile_11_red_light');
    }

    // Canonical Journey Completion at 18,702.784 m (11 miles + 1,000 m Final Stretch)
    if (this.journey.maxRouteS >= CANONICAL_TOTAL_JOURNEY_METERS && this.sim.phase === 'playing') {
      this.sim.phase = 'victory';
      this.audio.playVictoryChord();
      this.ledger.triggerOnce(
        'evt_journey_complete',
        12,
        this.journey.routeS,
        this.journey.elapsedActiveS,
        this.bus,
      );
      this.stateMachine.transition('RESULTS', 'journey_victory_18702m');
    }
  }

  private syncVehicleFromPhysics(): void {
    const p = this.vehiclePhysics;

    this.vehicle.pose.position.x = p.x;
    this.vehicle.pose.position.y = p.y;
    this.vehicle.pose.position.z = p.z;
    this.vehicle.pose.rotation.x = p.pitch;
    this.vehicle.pose.rotation.y = p.yaw;
    this.vehicle.pose.rotation.z = p.roll;
    this.vehicle.pose.lateralOffsetM = this.currentLateralOffsetM;
    this.vehicle.pose.steerAngleRad = p.frontWheelSteerRad;

    this.vehicle.speedMps = Math.abs(p.forwardSpeedMps);
    this.vehicle.velocity.x = p.vx;
    this.vehicle.velocity.y = p.vy;
    this.vehicle.velocity.z = p.vz;
    this.vehicle.angularVelocity.x = p.pitchRate;
    this.vehicle.angularVelocity.y = p.yawRate;
    this.vehicle.angularVelocity.z = p.rollRate;
    this.vehicle.gear = p.gear;
    this.vehicle.engineRPM = Math.round(p.engineRPM);
    this.vehicle.fuelL = p.fuelL;
    this.vehicle.cabinTempC = this.sim.cabinTempC;
    this.vehicle.hullIntegrity = this.sim.hull;

    this.vehicle.electrical.ignitionOn = this.cockpit.ignitionOn;
    this.vehicle.electrical.headlightsOn = this.cockpit.headlightsMode !== 'off';
    this.vehicle.electrical.highBeamsOn = this.cockpit.headlightsMode === 'high';
    this.vehicle.electrical.heaterOn = this.cockpit.climate.heaterActive;
    this.vehicle.electrical.radioOn = this.cockpit.radio.power;
    this.vehicle.electrical.doorsLocked = this.cockpit.doorsLocked;
    this.vehicle.electrical.interiorLightOn = this.cockpit.interiorLightOn;
  }

  private handleRenderFrame(frameDt: number, interpolationAlpha = 1): void {
    if (this.scene3d.isContextLost()) return;
    const st = this.stateMachine.getState();
    const paused = this.stateMachine.isPaused();
    const effectiveDt = paused ? 0 : frameDt;

    // Dedicated Phase 03 Vehicle Inspection Showcase (Neutral Studio or Night Highway)
    if (this.vehicleInspect) {
      this.scene3d.renderVehicleInspection({
        preset: this.vehicleInspect.preset,
        lighting: this.vehicleInspect.lighting,
        showDiagnostics: this.vehicleInspect.showDiagnostics,
        physics: this.vehiclePhysics,
        cockpit: this.cockpit,
        dt: effectiveDt,
      });
      this.hudThrottleAcc += frameDt;
      if (this.hudThrottleAcc >= 0.25) {
        this.hudThrottleAcc = 0;
        this.pushAllSnapshotsNow();
      }
      return;
    }

    if (st === 'MENU' || st === 'BOOT') {
      this.audio.updatePreparationAudio({
        active: false,
        interiorRainMix: 0,
        factoryHumLevel: 0,
        inVehicle: false,
        speedMps: 0,
        transitionProgress: 0,
      });
      this.prepScene3d.renderMenuPreview(effectiveDt);
    } else if (st === 'OPENING') {
      const evalState = evaluateOpeningStoryboard(this.openingTimeS);
      this.audio.updatePreparationAudio({
        active: !paused,
        interiorRainMix: evalState.shot.interiorRainMix,
        factoryHumLevel: evalState.shot.factoryHumLevel,
        inVehicle: false,
        speedMps: 0,
        transitionProgress: 0,
      });
      this.prepScene3d.renderOpeningFrame(evalState, effectiveDt);
    } else if (
      st === 'PREPARATION_HOME' ||
      st === 'PREPARATION_STATION' ||
      st === 'DEPARTURE' ||
      st === 'FICTIONAL_TRANSITION'
    ) {
      const transitionProgress =
        st === 'FICTIONAL_TRANSITION'
          ? Math.min(1, this.transitionTimeS / FICTIONAL_TRANSITION_DURATION_S)
          : 0;
      const indoor =
        !this.prep.inVehicle &&
        this.prepCtrl.playerX > -5.5 &&
        this.prepCtrl.playerX < 9.5 &&
        this.prepCtrl.playerZ > -4.3 &&
        this.prepCtrl.playerZ < 7.6;
      const inStore =
        !this.prep.inVehicle &&
        this.prepCtrl.playerX > 9.4 &&
        this.prepCtrl.playerZ > 70.5 &&
        this.prepCtrl.playerZ < 83.5;

      this.audio.updatePreparationAudio({
        active: !paused,
        interiorRainMix: indoor || inStore ? 0.92 : this.prep.inVehicle ? 0.72 : 0.05,
        factoryHumLevel: 0,
        inVehicle: this.prep.inVehicle,
        speedMps: st === 'FICTIONAL_TRANSITION' ? 3.2 : this.prepCtrl.vehicleSpeedMps,
        transitionProgress,
      });

      const cam = computePrepCamera(this.prepCtrl, this.prep, transitionProgress);
      this.prepScene3d.renderPreparationFrame(
        this.prep,
        this.prepCtrl.vehicle,
        cam.position,
        cam.lookAt,
        cam.fov,
        effectiveDt,
        transitionProgress,
      );
    } else {
      const perms = this.stateMachine.getPermissions();
      const mileCfg = getMileConfig(this.sim.currentMile);

      // Update seated first-person cabin free-look (strictly clamped against seat/roof/pillars)
      const ptr = this.input.consumeCabinPointer();
      if (!paused && perms.cabinControlsAllowed) {
        if (ptr.lookDeltaX !== 0 || ptr.lookDeltaY !== 0) {
          const clamped = clampDriverCameraLook(
            this.cabinLookYawRad - ptr.lookDeltaX * 0.0026,
            this.cabinLookPitchRad - ptr.lookDeltaY * 0.0022,
          );
          this.cabinLookYawRad = clamped.yawRad;
          this.cabinLookPitchRad = clamped.pitchRad;
        }
        this.hoverRaycastAcc += frameDt;
        if (this.hoverRaycastAcc >= 0.055) {
          this.hoverRaycastAcc = 0;
          this.hoveredCockpitControl = ptr.insideCanvas
            ? this.scene3d.pickCockpitControl(ptr.ndcX, ptr.ndcY)
            : null;
        }
      } else {
        this.hoveredCockpitControl = null;
      }

      const audioTelem = extractVehicleAudioTelemetry(
        this.vehiclePhysics,
        this.cockpit.ignitionOn,
      );
      const blendedEnv = sampleBlendedEnvironment(this.journey.routeS);

      this.audio.updateContinuous({
        playing: perms.simulationActive && !paused,
        speedKmh: this.sim.speedKmh,
        heaterOn: this.sim.switches.heater,
        radioOn:
          this.sim.switches.radio ||
          Boolean(this.storyFrame && this.storyFrame.audioDirectives.radioStaticLevel > 0.08),
        radioCursed: Boolean(
          mileCfg.radioForbidden ||
            (this.storyFrame && this.storyFrame.vehicleEffects.radioInterference > 0.25),
        ),
        sanity: this.sim.sanity,
        eyesClosed:
          this.sim.switches.eyesClosed ||
          Boolean(this.storyFrame && this.storyFrame.visualEffects.visionObscurity > 0.25),
        dt: frameDt,
        engineRPM: audioTelem.engineRPM,
        engineLoad: audioTelem.engineLoad,
        ignitionOn: audioTelem.ignitionOn,
        surfaceType: audioTelem.surfaceType,
        maxSuspensionVel: audioTelem.maxSuspensionVel,
        radioVolume: this.cockpit.radio.volume,
        climateFanSpeed: this.cockpit.climate.fanSpeed,
        wiperActive: this.cockpit.wiperMode !== 'off',
        windIntensity: blendedEnv.windIntensity,
        waterAmbienceMix: blendedEnv.waterAmbienceMix,
        emberParticleMix: blendedEnv.emberParticleMix,
        storyAudio: this.storyFrame?.audioDirectives ?? null,
      });

      const pose = interpolateVehiclePose(this.vehiclePhysics, interpolationAlpha);
      this.scene3d.renderFrame(
        this.sim,
        effectiveDt,
        {
          physics: this.vehiclePhysics,
          cockpit: this.cockpit,
          pose,
          lookYawRad: this.cabinLookYawRad,
          lookPitchRad: this.cabinLookPitchRad,
          baseFovDeg: this.session.settings.fovDeg,
          cameraShakeScale: this.session.settings.cameraShakeScale,
        },
        {
          route: this.worldRoute,
          routeS: this.journey.routeS,
          lateralOffsetM: this.currentLateralOffsetM,
          blendedEnv,
          graphicsQuality: this.session.settings.graphicsQuality,
        },
        this.storyFrame,
        {
          vhsEnabled: this.session.settings.vhsEnabled,
          vhsIntensity: this.session.settings.vhsIntensity,
          vhsConfig: this.session.settings.vhsConfig ?? DEFAULT_VHS_EFFECT_CONFIG,
          reducedEffects: this.session.settings.reducedEffects,
        },
      );
    }

    this.hudThrottleAcc += frameDt;
    if (this.hudThrottleAcc >= 0.1) {
      this.hudThrottleAcc = 0;
      this.pushAllSnapshotsNow();
    }
  }

  private syncDomState(): void {
    if (typeof document !== 'undefined') {
      document.body.dataset.state = this.stateMachine.getBodyDatasetState();
    }
  }

  private buildPhase02Snapshot(): Phase02UiSnapshot {
    const st = this.stateMachine.getState();
    return {
      state: st,
      paused: this.stateMachine.isPaused(),
      settings: {
        ...this.session.settings,
        vhsConfig: {
          ...DEFAULT_VHS_EFFECT_CONFIG,
          ...(this.session.settings.vhsConfig ?? {}),
        },
      },
      opening: st === 'OPENING' ? evaluateOpeningStoryboard(this.openingTimeS) : null,
      prep: {
        ...this.prep,
        collected: { ...this.prep.collected },
        inspectedIds: [...this.prep.inspectedIds],
      },
      activeInteractable: this.activeInteractable,
      activeLore: this.activeLore,
      fuelModalOpen: this.fuelModalOpen,
      inventoryOpen: this.inventoryOpen,
      departureModalOpen: this.departureModalOpen,
      transitionProgress:
        st === 'FICTIONAL_TRANSITION'
          ? Math.min(1, this.transitionTimeS / FICTIONAL_TRANSITION_DURATION_S)
          : 0,
      noticeToast: this.noticeToast,
      cabinExitLocked: this.vehicle.controlLocks.cabinExitLocked,
      exteriorCameraLocked: this.vehicle.controlLocks.exteriorCameraLocked,
      prepSpeedKmh: Math.round(Math.abs(this.prepCtrl.vehicleSpeedMps) * 3.6),
      hoveredCockpitControl: this.hoveredCockpitControl,
      vehicleInspectActive: this.vehicleInspect !== null,
      vehicleGear: this.vehiclePhysics.gear,
      tripMiles: this.cockpit.tripMiles,
      fuelL: this.vehiclePhysics.fuelL,
      storyVisual: this.storyFrame ? { ...this.storyFrame.visualEffects } : null,
      storyCinematicActive: Boolean(this.storyFrame?.vehicleEffects.cinematicActive),
      storyCinematicId: this.storyFrame?.vehicleEffects.cinematicId ?? null,
      storyCinematicProgress: this.storyFrame?.vehicleEffects.cinematicProgress ?? 0,
      storyCinematicSubtitle: this.storyFrame?.cinematicSubtitle ?? null,
      storyDrivingLocked: this.vehicle.controlLocks.drivingLocked,
    };
  }

  private pushAllSnapshotsNow(): void {
    const snap = extractHudSnapshot(this.sim);
    const st = this.stateMachine.getState();
    if (this.stateMachine.isPaused()) {
      snap.phase = 'paused';
    } else if (st === 'MENU' || st === 'BOOT') {
      snap.phase = 'title';
    } else if (st === 'FAILED') {
      snap.phase = 'gameover';
    } else if (st === 'RESULTS' || st === 'ENDING') {
      snap.phase = 'victory';
    } else {
      snap.phase = 'playing';
    }
    this.callbacks.onHudUpdate(snap);
    this.callbacks.onPhase02Update?.(this.buildPhase02Snapshot());
    this.callbacks.onDiagnosticsUpdate?.(this.getDiagnostics());
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.loop.stop();
    this.input.dispose();
    for (const unsub of this.unsubscribers) {
      unsub();
    }
    this.unsubscribers.length = 0;
    this.scene3d.setResizeHook(null);
    this.scene3d.setOnVehicleLoaded(null);
    this.stateMachine.dispose();
    this.bus.dispose();
    this.assets.dispose();
    this.prepScene3d.dispose();
    this.scene3d.dispose();
    this.audio.dispose();
  }
}
