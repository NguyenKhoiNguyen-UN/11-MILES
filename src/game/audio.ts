import type {
  ActiveEntityDirective,
  ScheduledSpatialAudioCue,
  StoryAudioDirectives,
} from '../story/storyDirector';
import { AudioMixer } from '../audio/audioMixer';
import {
  DEFAULT_AUDIO_MIX_SETTINGS,
  type AudioDiagnosticsSnapshot,
  type AudioMixSettings,
  type AudioSubtitleCue,
} from '../audio/audioTypes';
import {
  EnvironmentAndStoryAudioController,
  type EndingAudioHookState,
} from '../audio/environmentAndStoryAudio';
import { RadioAudioController } from '../audio/radioController';
import {
  SpatialEmitterSystem,
  type SpatialListenerPose,
} from '../audio/spatialEmitterSystem';
import {
  VehicleAcousticsController,
  type HvacAirflowMode,
  type RoadSurfaceKind,
} from '../audio/vehicleAcoustics';
import { AudioVoicePool } from '../audio/voicePool';

export interface ContinuousAudioUpdateParams {
  playing: boolean;
  speedKmh: number;
  heaterOn: boolean;
  radioOn: boolean;
  radioCursed: boolean;
  sanity: number;
  eyesClosed: boolean;
  dt: number;
  engineRPM?: number;
  engineLoad?: number;
  throttle?: number;
  ignitionOn?: boolean;
  electricalCutout?: boolean;
  surfaceType?: RoadSurfaceKind;
  maxSuspensionVel?: number;
  tireSlip?: number;
  brakeForceNorm?: number;
  radioBand?: 'FM' | 'AM';
  radioFrequency?: number;
  radioVolume?: number;
  cassetteInserted?: boolean;
  climateFanSpeed?: number;
  climateAirflow?: HvacAirflowMode;
  hvacAnomaly?: number;
  wiperActive?: boolean;
  wiperMode?: 'off' | 'int' | 'intermittent' | 'low' | 'high';
  wiperAngleRad?: number;
  turnSignal?: -1 | 0 | 1;
  windIntensity?: number;
  waterAmbienceMix?: number;
  emberParticleMix?: number;
  mileIndex?: number;
  inVehicle?: boolean;
  doorOpenness?: number;
  windowOpenness?: number;
  worldPos?: { x: number; y: number; z: number };
  bodyYawRad?: number;
  lookYawRad?: number;
  lookPitchRad?: number;
  cinematicActive?: boolean;
  activeStoryEventId?: string | null;
  storyAudio?: StoryAudioDirectives | null;
}

export interface PreparationAudioUpdateParams {
  active: boolean;
  interiorRainMix: number;
  factoryHumLevel: number;
  inVehicle: boolean;
  speedMps: number;
  transitionProgress: number;
  zone?: 'house' | 'garage' | 'outdoors' | 'station' | 'transition';
  doorOpenness?: number;
  windowOpenness?: number;
  engineRPM?: number;
  ignitionOn?: boolean;
  dt?: number;
}

export interface OpeningAudioUpdateParams {
  active: boolean;
  elapsedS: number;
  sceneId: string;
}

export interface EndingAudioUpdateParams {
  active: boolean;
  stage: 'FINAL_DESTINATION' | 'EPILOGUE' | 'CREDITS' | 'RESULTS';
  stageTimeS: number;
  shotId: string;
}

/**
 * Authoritative Single-AudioContext Engine for 11 MILES Web Edition (Phase 07).
 *
 * Owns ONE AudioContext per session, orchestrating:
 * - 9-bus AudioMixer with selective ducking, DynamicsCompressor limiter & mono folding
 * - Bounded priority AudioVoicePool with debounce & tagged cancellation
 * - 3D SpatialEmitterSystem (world/vehicle/cabin, render-origin rebasing invariant)
 * - Layered Volvo 240 B230F VehicleAcousticsController
 * - Fictional October 2013 RadioAudioController with reversible Mile 6 override
 * - Synchronized 108s Opening, Preparation, Daniel Miller Motif & 12-Mile EnvironmentAndStoryAudioController
 *
 * Browser policy guarantee:
 * - Never constructs AudioContext before an explicit user gesture (`fromUserGesture = true`)
 *   so headless/autostart sessions emit zero browser autoplay warnings.
 * - Automatically fades & suspends on tab visibilitychange/blur and resumes safely on return.
 */
export class HorrorAudioEngine {
  private readonly audioContextFactory: (() => AudioContext | null) | null;
  private ctx: AudioContext | null = null;
  private mixer: AudioMixer | null = null;
  private readonly voicePool = new AudioVoicePool(24);
  private spatial: SpatialEmitterSystem = new SpatialEmitterSystem(null, null, 12);
  private vehicleAcoustics: VehicleAcousticsController | null = null;
  private radioController: RadioAudioController | null = null;
  private envStoryController: EnvironmentAndStoryAudioController | null = null;
  private sharedNoiseBuffer: AudioBuffer | null = null;

  private settings: AudioMixSettings = { ...DEFAULT_AUDIO_MIX_SETTINGS };
  private initialized = false;
  private paused = false;
  private tabHidden = false;
  private heartbeatAcc = 0;
  private decodedBufferCount = 0;
  private estimatedMemoryBytes = 0;
  private lastError: string | null = null;
  private errorCount = 0;
  private activeRadioStation = 'Off';
  private activeRadioOverride = false;
  private currentEnvProfile = 'idle';
  private currentStoryAudioEvent: string | null = null;
  private rngNext: () => number = () => 0.5;
  private boundVisibilityHandler: (() => void) | null = null;
  private boundGestureUnlockHandler: (() => void) | null = null;
  private listenersAttached = false;

  constructor(options?: {
    audioContextFactory?: () => AudioContext | null;
    initialSettings?: Partial<AudioMixSettings>;
    rngNext?: () => number;
  }) {
    this.audioContextFactory = options?.audioContextFactory ?? null;
    if (options?.initialSettings) {
      this.settings = { ...this.settings, ...options.initialSettings };
    }
    if (options?.rngNext) {
      this.rngNext = options.rngNext;
    }
    this.attachLifecycleListeners();
  }

  public setDeterministicRng(rngNext: () => number): void {
    this.rngNext = rngNext;
    this.envStoryController?.setDeterministicRng(rngNext);
  }

  private attachLifecycleListeners(): void {
    if (this.listenersAttached || typeof window === 'undefined' || typeof document === 'undefined') {
      return;
    }
    this.listenersAttached = true;

    this.boundVisibilityHandler = () => {
      this.setTabHidden(document.visibilityState === 'hidden');
    };
    document.addEventListener('visibilitychange', this.boundVisibilityHandler);

    this.boundGestureUnlockHandler = () => {
      this.unlock(true);
    };
    window.addEventListener('pointerdown', this.boundGestureUnlockHandler, { passive: true });
    window.addEventListener('keydown', this.boundGestureUnlockHandler, { passive: true });
  }

  private detachLifecycleListeners(): void {
    if (!this.listenersAttached) return;
    this.listenersAttached = false;
    if (typeof document !== 'undefined' && this.boundVisibilityHandler) {
      document.removeEventListener('visibilitychange', this.boundVisibilityHandler);
    }
    if (typeof window !== 'undefined' && this.boundGestureUnlockHandler) {
      window.removeEventListener('pointerdown', this.boundGestureUnlockHandler);
      window.removeEventListener('keydown', this.boundGestureUnlockHandler);
    }
    this.boundVisibilityHandler = null;
    this.boundGestureUnlockHandler = null;
  }

  /**
   * Unlocks/initializes the single AudioContext.
   * Pass `fromUserGesture = false` for non-gesture boot calls so autoplay warnings are never triggered.
   */
  public unlock(fromUserGesture = true): boolean {
    if (!fromUserGesture && !this.initialized) {
      return false;
    }

    if (this.initialized && this.ctx) {
      if (this.ctx.state === 'suspended' && !this.tabHidden && typeof this.ctx.resume === 'function') {
        void this.ctx.resume().catch(() => {
          // Ignore browser resume denial cleanly
        });
      }
      return true;
    }

    let ctx: AudioContext | null = null;
    try {
      if (this.audioContextFactory) {
        ctx = this.audioContextFactory();
      } else if (typeof window !== 'undefined') {
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (AudioCtx) {
          ctx = new AudioCtx();
        }
      }
    } catch (err) {
      this.recordError(`AudioContext init failed: ${String(err)}`);
      return false;
    }

    if (!ctx) return false;

    try {
      this.ctx = ctx;
      this.mixer = new AudioMixer(ctx, this.settings);
      this.mixer.updateDucking({ paused: this.paused, tabHidden: this.tabHidden }, 0.02);

      // Shared seamless 3-second warm noise buffer (zero external fetch, zero per-frame allocation)
      const sampleRate = ctx.sampleRate || 44100;
      const length = Math.round(sampleRate * 3);
      const noiseBuffer = ctx.createBuffer(1, length, sampleRate);
      const data = noiseBuffer.getChannelData(0);
      let b0 = 0;
      let b1 = 0;
      // Deterministic pink/brown blend so buffer generation is repeatable and seam-free
      let seed = 0x11a511a5;
      const nextRand = () => {
        seed = (seed * 1664525 + 1013904223) >>> 0;
        return (seed / 0xffffffff) * 2 - 1;
      };
      for (let i = 0; i < length; i++) {
        const w = nextRand();
        b0 = 0.96 * b0 + 0.04 * w;
        b1 = 0.84 * b1 + 0.16 * w;
        // Crossfade loop ends over final 512 samples for completely click-free looping
        const fade = i > length - 512 ? (length - i) / 512 : i < 512 ? i / 512 : 1;
        data[i] = (b0 * 2.1 + b1 * 0.55 + w * 0.14) * (0.2 + 0.8 * fade);
      }
      this.sharedNoiseBuffer = noiseBuffer;
      this.decodedBufferCount = 1;
      this.estimatedMemoryBytes = length * 4;

      this.spatial.dispose();
      this.spatial = new SpatialEmitterSystem(ctx, this.mixer, 12);
      this.spatial.setOutputMode(this.settings.outputMode);

      this.vehicleAcoustics = new VehicleAcousticsController(
        ctx,
        this.mixer,
        this.voicePool,
        this.spatial,
        noiseBuffer,
      );
      this.radioController = new RadioAudioController(ctx, this.mixer, noiseBuffer);
      this.envStoryController = new EnvironmentAndStoryAudioController(
        ctx,
        this.mixer,
        this.voicePool,
        this.spatial,
        noiseBuffer,
        this.rngNext,
      );

      this.initialized = true;
      if (ctx.state === 'suspended' && !this.tabHidden && typeof ctx.resume === 'function') {
        void ctx.resume().catch(() => {
          // Ignore
        });
      }
      return true;
    } catch (err) {
      this.recordError(`Audio graph build failed: ${String(err)}`);
      return false;
    }
  }

  private recordError(msg: string): void {
    this.lastError = msg;
    this.errorCount += 1;
  }

  public getAudioContext(): AudioContext | null {
    return this.ctx;
  }

  public getVoicePool(): AudioVoicePool {
    return this.voicePool;
  }

  public getSpatialSystem(): SpatialEmitterSystem {
    return this.spatial;
  }

  public updateAudioSettings(patch: Partial<AudioMixSettings>): void {
    this.settings = { ...this.settings, ...patch };
    this.mixer?.updateSettings(this.settings, 0.04);
    this.spatial.setOutputMode(this.settings.outputMode);
  }

  public getAudioSettings(): AudioMixSettings {
    return { ...this.settings };
  }

  public setMuted(muted: boolean): void {
    this.updateAudioSettings({ muted });
  }

  public isMuted(): boolean {
    return this.settings.muted;
  }

  public setPaused(paused: boolean): void {
    if (this.paused === paused) return;
    this.paused = paused;
    this.mixer?.updateDucking({ paused }, 0.08);
    if (paused) {
      this.voicePool.pruneExpired(Date.now());
    }
  }

  public setTabHidden(hidden: boolean): void {
    if (this.tabHidden === hidden) return;
    this.tabHidden = hidden;
    this.mixer?.updateDucking({ tabHidden: hidden }, 0.05);
    if (this.ctx) {
      if (hidden && this.ctx.state === 'running' && typeof this.ctx.suspend === 'function') {
        void this.ctx.suspend().catch(() => {
          // Ignore
        });
      } else if (!hidden && this.ctx.state === 'suspended' && typeof this.ctx.resume === 'function') {
        void this.ctx.resume().catch(() => {
          // Ignore
        });
      }
    }
  }

  /**
   * Immediately stops active opening & story cinematic voices (e.g., Skip Opening / Skip Cinematic)
   * without leaving lingering nodes or breaking vehicle/world ambience.
   */
  public cancelCinematicAudio(): void {
    this.voicePool.cancelByTag('opening');
    this.voicePool.cancelByTag('cinematic');
    this.mixer?.updateDucking({ cinematicDuck: 0, storyDuck: 0 }, 0.08);
  }

  /**
   * Cleanly resets all transient voices, spatial story emitters, and per-session audio state
   * for Replay / Restart / Return to Menu without leaking AudioContexts or nodes.
   */
  public resetSession(): void {
    this.voicePool.cancelAll();
    this.spatial.clearByTag('story');
    this.spatial.clearByTag('chunk');
    this.vehicleAcoustics?.silence();
    this.radioController?.silence();
    this.envStoryController?.resetSession();
    this.mixer?.updateDucking({ cinematicDuck: 0, storyDuck: 0, paused: false }, 0.08);
    this.heartbeatAcc = 0;
    this.currentEnvProfile = 'idle';
    this.currentStoryAudioEvent = null;
    this.activeRadioStation = 'Off';
    this.activeRadioOverride = false;
  }

  /**
   * Synchronizes active StoryDirector spatial entities into the 3D SpatialEmitterSystem
   * using canonical world/vehicle coordinates (duplicate-safe by entity ID).
   */
  public syncSpatialEntities(
    entities: readonly ActiveEntityDirective[],
    routeS: number,
  ): void {
    const activeIds = new Set<string>();
    for (const ent of entities) {
      const id = `story_entity_${ent.entityId}`;
      activeIds.add(id);
      const aheadM = ent.spawnRouteS - routeS;
      const latM = ent.lateralOffsetM;
      const isRearCabin = ent.entityId.includes('rear') || ent.entityId.includes('cabin');
      this.spatial.registerOrUpdateEmitter({
        id,
        tag: 'story',
        space: isRearCabin ? 'cabin' : 'vehicle',
        position: isRearCabin
          ? { x: latM * 0.2, y: 0.05, z: -0.95 }
          : { x: latM, y: 1.2, z: aheadM },
        bus: 'entity',
        priority: 8,
        refDistanceM: isRearCabin ? 0.8 : 4.0,
        maxDistanceM: 95,
        baseGain: Math.max(0.2, ent.opacity),
      });
    }
    // Remove stale story emitters that are no longer active
    const knownStats = this.spatial.getStats();
    if (knownStats.total > activeIds.size && entities.length === 0) {
      this.spatial.clearByTag('story');
    }
  }

  public updateOpeningAudio(params: OpeningAudioUpdateParams): void {
    this.currentEnvProfile = params.active ? `opening_${params.sceneId}` : this.currentEnvProfile;
    if (!this.initialized || !this.envStoryController) return;
    const nowMs = Date.now();
    this.voicePool.pruneExpired(nowMs);
    if (!params.active) return;
    this.vehicleAcoustics?.silence();
    this.radioController?.silence();
    this.envStoryController.updateOpeningAudio({
      active: true,
      elapsedS: params.elapsedS,
      sceneId: params.sceneId,
      nowMs,
    });
  }

  public updateEndingAudio(params: EndingAudioUpdateParams): void {
    if (params.active) {
      this.currentEnvProfile = `ending_${params.stage.toLowerCase()}_${params.shotId}`;
    }
    if (!this.initialized || !this.envStoryController) return;
    const nowMs = Date.now();
    this.voicePool.pruneExpired(nowMs);
    if (!params.active) return;
    this.vehicleAcoustics?.silence();
    this.radioController?.silence();
    this.envStoryController.updateEndingAudio({
      active: true,
      stage: params.stage,
      stageTimeS: params.stageTimeS,
      shotId: params.shotId,
      nowMs,
    });
  }

  public updatePreparationAudio(params: PreparationAudioUpdateParams): void {
    const zone = params.zone ?? (params.interiorRainMix > 0.5 ? 'house' : 'outdoors');
    if (params.active) {
      this.currentEnvProfile = `prep_${zone}`;
    }
    if (!this.initialized || !this.envStoryController || !this.vehicleAcoustics) return;
    const nowMs = Date.now();
    this.voicePool.pruneExpired(nowMs);

    if (!params.active) {
      this.envStoryController.silenceBeds();
      this.vehicleAcoustics.silence();
      this.radioController?.silence();
      return;
    }

    this.envStoryController.updatePreparationAudio({
      active: true,
      zone,
      interiorRainMix: params.interiorRainMix,
      factoryHumLevel: params.factoryHumLevel,
      inVehicle: params.inVehicle,
      doorOpenness: params.doorOpenness ?? 0,
      windowOpenness: params.windowOpenness ?? 0,
      transitionProgress: params.transitionProgress,
      nowMs,
    });

    if (params.inVehicle) {
      this.vehicleAcoustics.update({
        playing: true,
        inVehicle: true,
        ignitionOn: params.ignitionOn ?? true,
        electricalCutout: false,
        engineRPM: params.engineRPM ?? 820 + Math.abs(params.speedMps) * 110,
        engineLoad: Math.min(1, Math.abs(params.speedMps) / 14),
        speedMps: params.speedMps,
        surfaceType: 'wet_asphalt',
        tireSlip: 0,
        brakeForceNorm: 0,
        maxSuspensionVel: 0,
        isRoughMile2: false,
        hollowness: 0,
        windIntensity: 0.2,
        doorOpenness: params.doorOpenness ?? 0,
        windowOpenness: params.windowOpenness ?? 0,
        climateFanSpeed: 0,
        climateAirflow: 'vent',
        hvacAnomaly: 0,
        wiperMode: 'off',
        wiperAngleRad: 0,
        turnSignal: 0,
        nowMs,
        dt: params.dt ?? 1 / 60,
      });
    } else {
      this.vehicleAcoustics.silence();
    }
  }

  public updateContinuous(params: ContinuousAudioUpdateParams): void {
    const nowMs = Date.now();
    this.voicePool.pruneExpired(nowMs);

    // Update listener pose even if context isn't unlocked yet (keeps diagnostics & tests accurate)
    const listenerPose: SpatialListenerPose = {
      worldPos: params.worldPos ?? { x: 0, y: 1.2, z: 0 },
      bodyYawRad: params.bodyYawRad ?? 0,
      lookYawRad: params.lookYawRad ?? 0,
      lookPitchRad: params.lookPitchRad ?? 0,
      inVehicle: params.inVehicle ?? true,
      doorOpenness: params.doorOpenness ?? 0,
      windowOpenness: params.windowOpenness ?? 0,
    };
    this.spatial.updateListener(listenerPose, this.settings.outputMode);

    if (!this.initialized || !this.vehicleAcoustics || !this.radioController || !this.envStoryController) {
      return;
    }

    if (!params.playing) {
      this.vehicleAcoustics.silence();
      this.radioController.silence();
      this.envStoryController.silenceBeds();
      this.heartbeatAcc = 0;
      return;
    }

    const mileIndex = params.mileIndex ?? 1;
    const sa = params.storyAudio ?? null;

    // 1. 12-mile environment & story beds
    const profile = this.envStoryController.updateJourneyAudio({
      mileIndex,
      storyAudio: sa,
      activeStoryEventId: params.activeStoryEventId ?? null,
      inVehicle: listenerPose.inVehicle,
      doorOpenness: listenerPose.doorOpenness,
      windowOpenness: listenerPose.windowOpenness,
      windIntensity: params.windIntensity,
      waterAmbienceMix: params.waterAmbienceMix,
      emberParticleMix: params.emberParticleMix,
      cinematicActive: params.cinematicActive,
      dt: params.dt,
      nowMs,
    });
    this.currentEnvProfile = profile.profileId;
    this.currentStoryAudioEvent = this.envStoryController.getCurrentStoryAudioEvent();

    // 2. Layered Volvo 240 engine, road, HVAC & synchronized mechanisms
    const speedMps = params.speedKmh / 3.6;
    const electricalCutout = Boolean(params.electricalCutout);
    const rpm =
      params.engineRPM !== undefined
        ? params.engineRPM
        : 780 + Math.min(1, params.speedKmh / 115) * 3200;
    this.vehicleAcoustics.update({
      playing: true,
      inVehicle: listenerPose.inVehicle,
      ignitionOn: params.ignitionOn ?? true,
      electricalCutout,
      engineRPM: rpm,
      engineLoad: params.engineLoad ?? 0.32,
      throttle: params.throttle,
      speedMps,
      surfaceType: params.surfaceType ?? 'asphalt',
      tireSlip: params.tireSlip ?? 0,
      brakeForceNorm: params.brakeForceNorm ?? 0,
      maxSuspensionVel: params.maxSuspensionVel ?? 0,
      isRoughMile2: mileIndex === 2,
      hollowness: profile.hollowness,
      windIntensity: params.windIntensity ?? 0.25,
      doorOpenness: listenerPose.doorOpenness,
      windowOpenness: listenerPose.windowOpenness,
      climateFanSpeed:
        params.climateFanSpeed !== undefined ? params.climateFanSpeed : params.heaterOn ? 2 : 0,
      climateAirflow: params.climateAirflow ?? 'vent',
      hvacAnomaly: params.hvacAnomaly ?? 0,
      wiperMode: params.wiperMode ?? (params.wiperActive ? 'low' : 'off'),
      wiperAngleRad: params.wiperAngleRad ?? 0,
      turnSignal: params.turnSignal ?? 0,
      nowMs,
      dt: params.dt,
    });

    // 3. Fictional October 2013 Radio & reversible Mile 6 StoryDirector override
    const prevStation = this.activeRadioStation;
    const prevOverride = this.activeRadioOverride;
    const radioRes = this.radioController.update(
      {
        power: params.radioOn,
        band: params.radioBand ?? 'FM',
        frequency: params.radioFrequency ?? 89.7,
        volume: params.radioVolume ?? 0.65,
        cassetteInserted: Boolean(params.cassetteInserted),
        mileIndex,
        storyStaticLevel: sa ? sa.radioStaticLevel : 0,
        storyMotifLevel: sa ? sa.radioMotifLevel : 0,
        cursedStatic: params.radioCursed,
        electricalCutout,
      },
      params.dt,
      listenerPose.lookYawRad,
    );
    this.activeRadioStation = radioRes.stationLabel;
    this.activeRadioOverride = radioRes.storyOverrideActive;

    // Emit subtitle when station changes or Mile 6 radio anomaly begins
    if (
      radioRes.audible &&
      radioRes.subtitleEn &&
      radioRes.subtitleVi &&
      (radioRes.stationLabel !== prevStation || (radioRes.storyOverrideActive && !prevOverride))
    ) {
      this.envStoryController.emitSubtitle(
        `radio_${radioRes.stationId}`,
        'radio',
        radioRes.subtitleEn,
        radioRes.subtitleVi,
        3.6,
      );
    }

    // 4. Subtle physiological heartbeat only during genuine sustained high stress (never loud)
    const stress = params.eyesClosed ? 0.52 : params.sanity < 34 ? (34 - params.sanity) / 34 : 0;
    if (stress > 0.18 && !this.settings.reducedAudioIntensity) {
      this.heartbeatAcc += params.dt * (0.9 + stress * 0.75);
      if (this.heartbeatAcc >= 1) {
        this.heartbeatAcc = 0;
        this.playHeartbeat(0.11 + stress * 0.1);
      }
    } else {
      this.heartbeatAcc = 0;
    }
  }

  public playSpatialStoryCue(cue: ScheduledSpatialAudioCue, _listenerYawRad = 0): void {
    if (!this.initialized || !this.envStoryController) return;
    this.envStoryController.playSpatialStoryCue(cue, Date.now());
  }

  public playCockpitFoley(controlId: string): void {
    if (!this.initialized || !this.vehicleAcoustics) return;
    this.vehicleAcoustics.playCockpitFoley(controlId, Date.now());
  }

  public playIgnitionCrank(): void {
    this.vehicleAcoustics?.playIgnitionCrank(Date.now());
  }

  public playGearShift(): void {
    this.vehicleAcoustics?.playGearShift(Date.now());
  }

  public playSuspensionThud(intensity = 0.5): void {
    this.vehicleAcoustics?.playSuspensionThud(intensity, Date.now());
  }

  public playDoorCreak(): void {
    this.vehicleAcoustics?.playDoorCreak(Date.now());
  }

  public playBarrierImpact(impactSpeedMps = 6): void {
    this.vehicleAcoustics?.playBarrierImpact(impactSpeedMps, Date.now());
  }

  public playItemPickup(): void {
    if (!this.initialized || !this.ctx || !this.mixer) return;
    const now = this.ctx.currentTime;
    const nowMs = Date.now();
    if (!this.voicePool.tryAcquireCooldown('item_pickup', 120, nowMs)) return;

    const created: AudioNode[] = [];
    const oscs: OscillatorNode[] = [];
    [440, 587.33].forEach((hz, idx) => {
      if (!this.ctx || !this.mixer) return;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'triangle';
      const t0 = now + idx * 0.055;
      osc.frequency.setValueAtTime(hz, t0);
      g.gain.setValueAtTime(0.095, t0);
      g.gain.exponentialRampToValueAtTime(0.001, t0 + 0.11);
      osc.connect(g);
      g.connect(this.mixer.getBus('ui'));
      oscs.push(osc);
      created.push(osc, g);
    });

    const cleanup = () => {
      for (const o of oscs) {
        try {
          o.stop();
        } catch {
          // Ignore
        }
      }
      for (const n of created) {
        try {
          n.disconnect();
        } catch {
          // Ignore
        }
      }
    };
    const id = this.voicePool.allocate({
      tag: 'ui',
      priority: 5,
      durationMs: 220,
      nowMs,
      nodeCount: created.length,
      stopAndCleanup: cleanup,
    });
    if (id === null) {
      cleanup();
      return;
    }
    oscs.forEach((osc, idx) => {
      osc.start(now + idx * 0.055);
      osc.stop(now + idx * 0.055 + 0.12);
    });
  }

  public playTransitionSweep(): void {
    if (!this.initialized || !this.ctx || !this.mixer) return;
    const nowMs = Date.now();
    if (!this.voicePool.tryAcquireCooldown('transition_sweep', 800, nowMs)) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(118, now);
    osc.frequency.exponentialRampToValueAtTime(52, now + 2.1);
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.15, now + 0.45);
    g.gain.exponentialRampToValueAtTime(0.001, now + 2.3);
    osc.connect(g);
    g.connect(this.mixer.getBus('cinematic'));

    const cleanup = () => {
      try {
        osc.stop();
      } catch {
        // Ignore
      }
      try {
        osc.disconnect();
        g.disconnect();
      } catch {
        // Ignore
      }
    };
    const id = this.voicePool.allocate({
      tag: 'cinematic',
      priority: 8,
      durationMs: 2450,
      nowMs,
      nodeCount: 2,
      stopAndCleanup: cleanup,
    });
    if (id === null) {
      cleanup();
      return;
    }
    osc.start(now);
    osc.stop(now + 2.35);
  }

  public playSwitchClick(heavy = false): void {
    if (!this.initialized || !this.ctx || !this.mixer) return;
    const nowMs = Date.now();
    if (!this.voicePool.tryAcquireCooldown('switch_click', 45, nowMs)) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = heavy ? 'sawtooth' : 'triangle';
    osc.frequency.setValueAtTime(heavy ? 148 : 540, now);
    osc.frequency.exponentialRampToValueAtTime(heavy ? 54 : 185, now + 0.06);
    g.gain.setValueAtTime(heavy ? 0.16 : 0.11, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.07);
    osc.connect(g);
    g.connect(this.mixer.getBus('ui'));

    const cleanup = () => {
      try {
        osc.stop();
      } catch {
        // Ignore
      }
      try {
        osc.disconnect();
        g.disconnect();
      } catch {
        // Ignore
      }
    };
    const id = this.voicePool.allocate({
      tag: 'ui',
      priority: 4,
      durationMs: 95,
      nowMs,
      nodeCount: 2,
      stopAndCleanup: cleanup,
    });
    if (id === null) {
      cleanup();
      return;
    }
    osc.start(now);
    osc.stop(now + 0.075);
  }

  public playWindowKnock(): void {
    this.playSpatialStoryCue({
      cueInstanceId: `knock_${Date.now()}`,
      eventId: 'manual_window_knock',
      triggerPhase: 'REVEAL',
      kind: 'exterior_cabin_tap',
      azimuthRad: -Math.PI * 0.55,
      distanceM: 1.4,
      gain: 0.26,
      pitch: 1.0,
    });
  }

  public playHeartbeat(volume = 0.2): void {
    if (!this.initialized || !this.ctx || !this.mixer) return;
    const nowMs = Date.now();
    if (!this.voicePool.tryAcquireCooldown('heartbeat', 450, nowMs)) return;
    const now = this.ctx.currentTime;
    const created: AudioNode[] = [];
    const oscs: OscillatorNode[] = [];
    [0, 0.19].forEach((offset, idx) => {
      if (!this.ctx || !this.mixer) return;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(idx === 0 ? 62 : 50, now + offset);
      osc.frequency.exponentialRampToValueAtTime(28, now + offset + 0.14);
      g.gain.setValueAtTime(Math.min(0.24, volume) * (idx === 0 ? 1 : 0.72), now + offset);
      g.gain.exponentialRampToValueAtTime(0.001, now + offset + 0.16);
      osc.connect(g);
      g.connect(this.mixer.getBus('cabin'));
      oscs.push(osc);
      created.push(osc, g);
    });
    const cleanup = () => {
      for (const o of oscs) {
        try {
          o.stop();
        } catch {
          // Ignore
        }
      }
      for (const n of created) {
        try {
          n.disconnect();
        } catch {
          // Ignore
        }
      }
    };
    const id = this.voicePool.allocate({
      tag: 'story',
      priority: 3,
      durationMs: 420,
      nowMs,
      nodeCount: created.length,
      stopAndCleanup: cleanup,
    });
    if (id === null) {
      cleanup();
      return;
    }
    oscs.forEach((osc, idx) => {
      const off = idx === 0 ? 0 : 0.19;
      osc.start(now + off);
      osc.stop(now + off + 0.17);
    });
  }

  public playCollision(impactSpeedMps = 8): void {
    this.playBarrierImpact(impactSpeedMps);
  }

  public playTelegraphCue(): void {
    if (!this.initialized || !this.ctx || !this.mixer) return;
    const nowMs = Date.now();
    if (!this.voicePool.tryAcquireCooldown('telegraph', 500, nowMs)) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(260, now);
    osc.frequency.exponentialRampToValueAtTime(420, now + 0.24);
    g.gain.setValueAtTime(0.08, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.28);
    osc.connect(g);
    g.connect(this.mixer.getBus('entity'));
    const cleanup = () => {
      try {
        osc.stop();
      } catch {
        // Ignore
      }
      try {
        osc.disconnect();
        g.disconnect();
      } catch {
        // Ignore
      }
    };
    const id = this.voicePool.allocate({
      tag: 'story',
      priority: 4,
      durationMs: 320,
      nowMs,
      nodeCount: 2,
      stopAndCleanup: cleanup,
    });
    if (id === null) {
      cleanup();
      return;
    }
    osc.start(now);
    osc.stop(now + 0.3);
  }

  public playMileSting(mile: number): void {
    // Mile 5 (Moonlit Lake) and Mile 10 (Unnatural Silence) honor quiet contrast without intrusive stings
    if (mile === 5 || mile === 10) return;
    if (!this.initialized || !this.ctx || !this.mixer) return;
    const nowMs = Date.now();
    if (!this.voicePool.tryAcquireCooldown(`mile_sting_${mile}`, 2500, nowMs)) return;

    const now = this.ctx.currentTime;
    const base = mile >= 9 ? 98 : 146.83;
    const created: AudioNode[] = [];
    const oscs: OscillatorNode[] = [];
    [base, base * 1.498].forEach((hz) => {
      if (!this.ctx || !this.mixer) return;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(hz, now);
      g.gain.setValueAtTime(0.001, now);
      g.gain.linearRampToValueAtTime(0.075, now + 0.24);
      g.gain.exponentialRampToValueAtTime(0.001, now + 1.5);
      osc.connect(g);
      g.connect(this.mixer.getBus('music'));
      oscs.push(osc);
      created.push(osc, g);
    });
    const cleanup = () => {
      for (const o of oscs) {
        try {
          o.stop();
        } catch {
          // Ignore
        }
      }
      for (const n of created) {
        try {
          n.disconnect();
        } catch {
          // Ignore
        }
      }
    };
    const id = this.voicePool.allocate({
      tag: 'music',
      priority: 5,
      durationMs: 1650,
      nowMs,
      nodeCount: created.length,
      stopAndCleanup: cleanup,
    });
    if (id === null) {
      cleanup();
      return;
    }
    oscs.forEach((osc) => {
      osc.start(now);
      osc.stop(now + 1.55);
    });
  }

  public playVictoryChord(): void {
    this.envStoryController?.playDanielMillerMotif('resolution', Date.now(), 'music');
  }

  public prepareEndingAudioHook(endingId: string, crossfadeS = 1.5): EndingAudioHookState {
    if (!this.envStoryController) {
      return { prepared: true, endingId, crossfadeS };
    }
    return this.envStoryController.prepareEndingAudioHook(endingId, crossfadeS);
  }

  public getActiveSubtitleCue(): AudioSubtitleCue | null {
    return this.envStoryController?.getActiveSubtitle() ?? null;
  }

  public getDiagnostics(): AudioDiagnosticsSnapshot {
    const vp = this.voicePool.getStats();
    const sp = this.spatial.getStats();
    const peak = this.mixer ? this.mixer.samplePeakLevel() : { linear: 0, db: -96 };
    const mixerNodes = this.mixer ? this.mixer.getNodeCounts() : { created: 0, disposed: 0 };
    const vehNodes = this.vehicleAcoustics
      ? this.vehicleAcoustics.getNodeCounts()
      : { created: 0, disposed: 0 };
    const radNodes = this.radioController
      ? this.radioController.getNodeCounts()
      : { created: 0, disposed: 0 };
    const envNodes = this.envStoryController
      ? this.envStoryController.getNodeCounts()
      : { created: 0, disposed: 0 };

    const createdNodeCount =
      mixerNodes.created +
      vehNodes.created +
      radNodes.created +
      envNodes.created +
      vp.createdNodes +
      sp.createdNodes;
    const disposedNodeCount =
      mixerNodes.disposed +
      vehNodes.disposed +
      radNodes.disposed +
      envNodes.disposed +
      vp.disposedNodes +
      sp.disposedNodes;

    return {
      contextState: this.ctx
        ? (this.ctx.state as AudioDiagnosticsSnapshot['contextState'])
        : 'uninitialized',
      unlocked: this.initialized,
      tabHidden: this.tabHidden,
      paused: this.paused,
      muted: this.settings.muted,
      outputMode: this.settings.outputMode,
      reducedAudioIntensity: this.settings.reducedAudioIntensity,
      busLevels: this.mixer
        ? this.mixer.getBusLevels()
        : {
            master: 0,
            music: 0,
            environment: 0,
            vehicle: 0,
            cabin: 0,
            radio: 0,
            entity: 0,
            ui: 0,
            cinematic: 0,
          },
      activeVoiceCount: vp.activeCount,
      pooledVoiceLimit: vp.maxVoices,
      decodedBufferCount: this.decodedBufferCount,
      spatialEmitterTotal: sp.total,
      spatialEmitterActive: sp.active,
      spatialEmitterVirtualized: sp.virtualized,
      currentEnvProfile: this.currentEnvProfile,
      currentStoryAudioEvent: this.currentStoryAudioEvent,
      activeVehicleLayers: this.vehicleAcoustics?.getActiveLayers() ?? [],
      activeRadioStation: this.activeRadioStation,
      activeRadioOverride: this.activeRadioOverride,
      estimatedMemoryBytes: this.estimatedMemoryBytes,
      peakLevelLinear: peak.linear,
      peakLevelDb: peak.db,
      createdNodeCount,
      disposedNodeCount,
      lastError: this.lastError,
      errorCount: this.errorCount,
    };
  }

  public dispose(): void {
    this.detachLifecycleListeners();
    this.voicePool.cancelAll();
    this.vehicleAcoustics?.dispose();
    this.vehicleAcoustics = null;
    this.radioController?.dispose();
    this.radioController = null;
    this.envStoryController?.dispose();
    this.envStoryController = null;
    this.spatial.dispose();
    this.mixer?.dispose();
    this.mixer = null;
    this.sharedNoiseBuffer = null;
    this.decodedBufferCount = 0;
    this.estimatedMemoryBytes = 0;
    if (this.ctx) {
      if (typeof this.ctx.close === 'function') {
        void this.ctx.close().catch(() => {
          // Ignore close errors
        });
      }
      this.ctx = null;
    }
    this.initialized = false;
  }
}
