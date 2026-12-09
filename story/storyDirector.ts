import { CANONICAL_ELEVEN_MILES_METERS, FINAL_STRETCH_METERS } from '../core/constants';
import type { EventBus, StoryEventLedger } from '../core/eventBus';
import { RandomStreams } from '../core/prng';
import type { StoryEventLifecycleState } from '../core/schemas';
import {
  ALL_MANDATORY_STORY_BEATS,
  getStoryProfileForRouteS,
  STORY_MILE_PROFILES,
  type AtmosphericEntityArchetype,
  type StoryBeatAudioCue,
  type StoryBeatDefinition,
  type StoryCameraPolicy,
  type StoryMileProfile,
  type StoryVehicleInteractionPolicy,
} from './storyProfiles';

/**
 * Separate narrative vehicle override layer (never corrupts authoritative CockpitState or VehiclePhysicsState).
 */
export interface StoryVehicleEffects {
  radioInterference: number; // 0..1
  radioMotifActive: boolean;
  instrumentFlicker: number; // 0..1
  instrumentDimFactor: number; // 0..1 (1 = normal)
  interiorLightPulse: number; // 0..1
  hvacAnomaly: number; // 0..1
  electricalCutout: number; // 0..1
  headlightMultiplier: number; // 0..1 (never < 0.72 during manual driving!)
  windshieldCondensation: number; // 0..1
  windshieldFrost: number; // 0..1
  cabinTempOffsetC: number;
  drivingInputLocked: boolean;
  lockReason: string | null;
  cinematicActive: boolean;
  cinematicId: string | null;
  cinematicProgress: number; // 0..1
  cinematicPhase: StoryEventLifecycleState;
}

/**
 * Event-specific visual parameters applied over Phase 04's blended environment.
 * Always reversible and strictly coherent when VHS is disabled or Reduced Effects is enabled.
 */
export interface StoryVisualEffects {
  fogDensityMult: number;
  fogColorTintHex: number;
  fogColorBlend: number;
  ambientLightMult: number;
  moonLightMult: number;
  exposureOffset: number;
  vhsDisturbance: number; // 0..1 temporary pulse only
  redClimaxIntensity: number; // 0..1
  visionObscurity: number; // 0..1 (guaranteed 0 when manual driving is unlocked)
  abstractFieldIntensity: number; // 0..1
  rearMirrorAnomaly: number; // 0..1
  rearMirrorSilhouetteOffset: number; // -1..1 subtle drift
  worldDistortion: number; // 0..1
  cameraPolicy: StoryCameraPolicy;
  cameraFramingBlend: number; // 0..1
}

export interface ScheduledSpatialAudioCue extends StoryBeatAudioCue {
  cueInstanceId: string;
  eventId: string;
}

export interface StoryAudioDirectives {
  ambienceGainMult: number;
  wildlifeGap: number; // 0..1
  silenceHollowness: number; // 0..1
  windGustBoost: number; // 0..1
  radioStaticLevel: number; // 0..1
  radioMotifLevel: number; // 0..1
  masterLimiterScale: number; // <= 1.0 safety cap
  oneShotCues: ScheduledSpatialAudioCue[];
}

export interface ActiveEntityDirective {
  entityId: string;
  eventId: string;
  mile: number;
  archetype: AtmosphericEntityArchetype;
  spawnRouteS: number;
  lateralOffsetM: number; // signed; |lat| >= 9.5m for outdoor archetypes
  side: 'left' | 'right' | 'cabin';
  visibilityMask: 'peripheral_occluded' | 'rearview_mirror' | 'cabin_rear' | 'distant_horizon';
  animationProfile: 'still_sway' | 'forest_glide' | 'mirror_glimpse' | 'cabin_shadow';
  opacity: number; // 0..1 smooth fade in/out
  ageS: number;
  lifetimeS: number;
  despawnDistanceM: number;
}

export interface StoryDirectorDiagnostics {
  currentMile: number;
  activeProfileId: string;
  activeProfileTheme: string;
  currentEventId: string | null;
  eventLifecycleState: StoryEventLifecycleState;
  completedMandatoryIds: string[];
  pendingMandatoryIds: string[];
  totalMandatoryCount: number;
  activeEntities: string[];
  internalTension: number;
  activeVehicleOverrides: string[];
  cameraPolicy: StoryCameraPolicy;
  vehicleInteractionPolicy: StoryVehicleInteractionPolicy;
  cleanupCount: number;
  cancelledCount: number;
  cinematicActive: boolean;
  cinematicId: string | null;
}

export interface StoryDirectorStepInput {
  routeS: number; // Authoritative canonical arc length (meters)
  maxRouteS: number; // Monotonic furthest arc length reached
  elapsedActiveS: number; // Unpaused gameplay seconds
  dt: number; // Unpaused fixed step (0 when paused or hidden)
  reducedEffects: boolean;
  skipVisionLossSequences: boolean;
}

export interface StoryDirectorFrame {
  profile: StoryMileProfile;
  activeEventId: string | null;
  lifecycleState: StoryEventLifecycleState;
  internalTension: number;
  vehicleEffects: StoryVehicleEffects;
  visualEffects: StoryVisualEffects;
  audioDirectives: StoryAudioDirectives;
  entities: ActiveEntityDirective[];
  cinematicSubtitle: { en: string; vi: string } | null;
  enteredCinematicId: string | null;
  exitedCinematicId: string | null;
  shouldClearStaleInputs: boolean;
  diagnostics: StoryDirectorDiagnostics;
}

interface ActiveBeatRuntime {
  def: StoryBeatDefinition;
  state: StoryEventLifecycleState;
  phaseElapsedS: number;
  totalElapsedS: number;
  firedCueIndices: Set<number>;
  entity: ActiveEntityDirective | null;
  variationSeedVal: number;
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  if (edge1 <= edge0) return x >= edge1 ? 1 : 0;
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

export function createNeutralVehicleEffects(): StoryVehicleEffects {
  return {
    radioInterference: 0,
    radioMotifActive: false,
    instrumentFlicker: 0,
    instrumentDimFactor: 1,
    interiorLightPulse: 0,
    hvacAnomaly: 0,
    electricalCutout: 0,
    headlightMultiplier: 1,
    windshieldCondensation: 0,
    windshieldFrost: 0,
    cabinTempOffsetC: 0,
    drivingInputLocked: false,
    lockReason: null,
    cinematicActive: false,
    cinematicId: null,
    cinematicProgress: 0,
    cinematicPhase: 'PENDING',
  };
}

export function createNeutralVisualEffects(): StoryVisualEffects {
  return {
    fogDensityMult: 1,
    fogColorTintHex: 0x0e1926,
    fogColorBlend: 0,
    ambientLightMult: 1,
    moonLightMult: 1,
    exposureOffset: 0,
    vhsDisturbance: 0,
    redClimaxIntensity: 0,
    visionObscurity: 0,
    abstractFieldIntensity: 0,
    rearMirrorAnomaly: 0,
    rearMirrorSilhouetteOffset: 0,
    worldDistortion: 0,
    cameraPolicy: 'free_cabin',
    cameraFramingBlend: 0,
  };
}

/**
 * Data-driven Story Director (Phase 05).
 * Governs all 11 miles + 1,000 m Final Segment using canonical routeS progression,
 * idempotent StoryEventLedger records, explicit lifecycle state transitions,
 * deterministic optional variations, and safe automated cinematic locking/restoration.
 */
export class StoryDirector {
  private readonly ledger: StoryEventLedger;
  private readonly random: RandomStreams;
  private readonly bus?: EventBus;

  private activeBeat: ActiveBeatRuntime | null = null;
  private cooldownRemainingS = 0;
  private completedIds = new Set<string>();
  private lastOptionalVariationKind: string | null = null;
  private cleanupCount = 0;
  private cancelledCount = 0;
  private entitySerial = 0;
  private cueSerial = 0;

  private lastProfile: StoryMileProfile = STORY_MILE_PROFILES[0];
  private lastFrame: StoryDirectorFrame | null = null;
  private pendingClearStaleInputs = false;
  private pendingExitedCinematicId: string | null = null;

  constructor(ledger: StoryEventLedger, random: RandomStreams, bus?: EventBus) {
    this.ledger = ledger;
    this.random = random;
    this.bus = bus;
  }

  public reset(): void {
    if (this.activeBeat) {
      this.cleanupActiveBeat('CANCELLED');
    }
    this.cooldownRemainingS = 0;
    this.completedIds.clear();
    this.lastOptionalVariationKind = null;
    this.cleanupCount = 0;
    this.cancelledCount = 0;
    this.entitySerial = 0;
    this.cueSerial = 0;
    this.lastProfile = STORY_MILE_PROFILES[0];
    this.lastFrame = null;
    this.pendingClearStaleInputs = false;
    this.pendingExitedCinematicId = null;
  }

  /**
   * Cancels any active event cleanly (used on restart, exit to menu, or debug mile jump).
   */
  public cancelActiveEvent(reason: 'restart' | 'exit' | 'skip' | 'debug_jump' = 'skip'): boolean {
    if (!this.activeBeat) return false;
    const wasCinematic = this.activeBeat.def.isCinematic;
    const oldId = this.activeBeat.def.eventId;
    const oldMile = this.activeBeat.def.mile;

    this.completedIds.add(oldId);
    this.cleanupActiveBeat('CANCELLED');
    this.cancelledCount += 1;

    if (wasCinematic) {
      this.pendingClearStaleInputs = true;
      this.pendingExitedCinematicId = oldId;
      this.bus?.emit('story:cinematic_changed', {
        active: false,
        cinematicId: oldId,
        mileIndex: oldMile,
        skipped: reason === 'skip',
      });
    }
    return true;
  }

  /**
   * Accessible skip for currently running high-intensity cinematics (Mile 9 / Mile 11).
   * Restores visibility & clears stale input immediately on next frame.
   */
  public skipActiveCinematic(): boolean {
    if (!this.activeBeat || !this.activeBeat.def.isCinematic) {
      return false;
    }
    return this.cancelActiveEvent('skip');
  }

  /**
   * Debug jump helper: cancels any stale active event/entities and prepares the director at targetRouteS
   * without re-triggering already-completed ledger events.
   */
  public syncForDebugTeleport(targetRouteS: number): void {
    if (this.activeBeat) {
      this.cancelActiveEvent('debug_jump');
    }
    this.cooldownRemainingS = 0;
    this.lastProfile = getStoryProfileForRouteS(targetRouteS);
  }

  public isCinematicActive(): boolean {
    return Boolean(this.activeBeat && this.activeBeat.def.isCinematic);
  }

  public getLastFrame(): StoryDirectorFrame | null {
    return this.lastFrame;
  }

  public step(input: StoryDirectorStepInput): StoryDirectorFrame {
    const dt = Math.max(0, input.dt);
    const profile = getStoryProfileForRouteS(input.routeS);
    this.lastProfile = profile;

    const oneShotCues: ScheduledSpatialAudioCue[] = [];
    let enteredCinematicId: string | null = null;
    let exitedCinematicId: string | null = this.pendingExitedCinematicId;
    let shouldClearStaleInputs = this.pendingClearStaleInputs;
    this.pendingExitedCinematicId = null;
    this.pendingClearStaleInputs = false;

    // 1. Advance cooldown only on unpaused simulation time
    if (dt > 0 && this.cooldownRemainingS > 0 && !this.activeBeat) {
      this.cooldownRemainingS = Math.max(0, this.cooldownRemainingS - dt);
    }

    // 2. If no beat is active, evaluate mandatory beats first (in strict canonical order),
    //    then optional deterministic variations for the current mile.
    //    Trigger strictly on canonical routeS/maxRouteS (never tripM!) and check StoryEventLedger.
    if (!this.activeBeat && dt >= 0) {
      const candidate = this.findNextEligibleBeat(profile, input.routeS, input.maxRouteS);
      if (candidate) {
        // Respect skipVisionLossSequences accessibility setting before launching intense cinematics
        if (candidate.isCinematic && input.skipVisionLossSequences) {
          this.ledger.triggerOnce(
            candidate.eventId,
            candidate.mile,
            input.routeS,
            input.elapsedActiveS,
            this.bus,
          );
          this.completedIds.add(candidate.eventId);
          this.cancelledCount += 1;
          this.cleanupCount += 1;
          shouldClearStaleInputs = true;
          this.bus?.emit('story:lifecycle_changed', {
            eventId: candidate.eventId,
            mileIndex: candidate.mile,
            state: 'COMPLETED',
            routeS: input.routeS,
          });
        } else {
          const started = this.startBeat(
            candidate,
            input.routeS,
            input.elapsedActiveS,
            oneShotCues,
          );
          if (started && candidate.isCinematic) {
            enteredCinematicId = candidate.eventId;
            this.bus?.emit('story:cinematic_changed', {
              active: true,
              cinematicId: candidate.eventId,
              mileIndex: candidate.mile,
              skipped: false,
            });
          }
        }
      }
    }

    // 3. Advance active beat lifecycle strictly on unpaused dt (frozen when paused or tab hidden)
    if (this.activeBeat && dt > 0) {
      const completed = this.advanceActiveBeat(
        this.activeBeat,
        dt,
        input.routeS,
        oneShotCues,
      );
      if (completed) {
        const wasCinematic = this.activeBeat.def.isCinematic;
        const doneId = this.activeBeat.def.eventId;
        const doneMile = this.activeBeat.def.mile;
        const cooldown = this.activeBeat.def.cooldownAfterS;
        const clearInputs =
          this.activeBeat.def.recoveryPolicy === 'restore_control_and_clear_inputs';

        this.completedIds.add(doneId);
        this.cleanupActiveBeat('COMPLETED');
        this.cooldownRemainingS = cooldown;

        if (clearInputs) {
          shouldClearStaleInputs = true;
        }
        if (wasCinematic) {
          exitedCinematicId = doneId;
          this.bus?.emit('story:cinematic_changed', {
            active: false,
            cinematicId: doneId,
            mileIndex: doneMile,
            skipped: false,
          });
        }
      }
    }

    // 4. Compute smoothly blended baseline + active beat overrides (strictly respecting reducedEffects)
    const frame = this.composeFrame(
      profile,
      input,
      oneShotCues,
      enteredCinematicId,
      exitedCinematicId,
      shouldClearStaleInputs,
    );
    this.lastFrame = frame;
    return frame;
  }

  private findNextEligibleBeat(
    profile: StoryMileProfile,
    routeS: number,
    maxRouteS: number,
  ): StoryBeatDefinition | null {
    // Authoritative arc-length check: mandatory beats NEVER skipped by randomness,
    // NEVER re-triggered when reversing (checked against StoryEventLedger),
    // and ALWAYS evaluated in canonical route order.
    for (const beat of ALL_MANDATORY_STORY_BEATS) {
      if (this.completedIds.has(beat.eventId) || this.ledger.hasTriggered(beat.eventId)) {
        continue;
      }
      // Must be in the current mile profile OR caught up if player crossed past trigger in current mile
      if (beat.mile === profile.mile) {
        const crossed = maxRouteS >= beat.triggerRouteS && routeS >= beat.triggerRouteS - 15;
        const insideWindow = routeS <= beat.windowEndRouteS + 140;
        if (crossed && insideWindow) {
          return beat;
        }
      }
    }

    // Optional variations obey post-beat cooldown and deterministic seeded pacing
    if (this.cooldownRemainingS > 0) {
      return null;
    }

    for (const opt of profile.optionalVariations) {
      if (this.completedIds.has(opt.eventId) || this.ledger.hasTriggered(opt.eventId)) {
        continue;
      }
      if (maxRouteS >= opt.triggerRouteS && routeS >= opt.triggerRouteS && routeS <= opt.windowEndRouteS) {
        // Avoid repeating the exact same optional variation flavor back-to-back
        const variationKey = opt.entitySpawn?.archetype ?? opt.audioCues[0]?.kind ?? opt.eventId;
        if (variationKey === this.lastOptionalVariationKind) {
          continue;
        }
        this.lastOptionalVariationKind = variationKey;
        return opt;
      }
    }

    return null;
  }

  private startBeat(
    def: StoryBeatDefinition,
    routeS: number,
    elapsedActiveS: number,
    oneShotCues: ScheduledSpatialAudioCue[],
  ): boolean {
    // Authoritative idempotency gate through StoryEventLedger
    const recorded = this.ledger.triggerOnce(
      def.eventId,
      def.mile,
      routeS,
      elapsedActiveS,
      this.bus,
    );
    if (!recorded) {
      this.completedIds.add(def.eventId);
      return false;
    }

    const rng = this.random.get('event');
    const variationSeedVal = rng.next();

    let entity: ActiveEntityDirective | null = null;
    if (def.entitySpawn) {
      const sp = def.entitySpawn;
      this.entitySerial += 1;
      const side: 'left' | 'right' | 'cabin' =
        sp.preferredSide === 'cabin'
          ? 'cabin'
          : sp.preferredSide === 'either'
            ? variationSeedVal < 0.5
              ? 'left'
              : 'right'
            : sp.preferredSide;

      // Enforce outdoor spawn strictly outside playable road boundary (>= 9.5 m)
      const rawMag =
        sp.preferredSide === 'cabin'
          ? 0
          : Math.max(9.5, sp.lateralMinM + (sp.lateralMaxM - sp.lateralMinM) * rng.next());
      const signedLat = side === 'left' ? -rawMag : side === 'right' ? rawMag : 0;

      const totalLife = def.foreshadowS + def.revealS + def.holdS + def.recoveryS;
      entity = {
        entityId: `ent_${def.mile}_${this.entitySerial}_${sp.archetype}`,
        eventId: def.eventId,
        mile: def.mile,
        archetype: sp.archetype,
        spawnRouteS: routeS + sp.aheadDistanceM,
        lateralOffsetM: signedLat,
        side,
        visibilityMask: sp.visibilityMask,
        animationProfile: sp.animationProfile,
        opacity: 0,
        ageS: 0,
        lifetimeS: totalLife,
        despawnDistanceM: sp.despawnDistanceM,
      };
    }

    const runtime: ActiveBeatRuntime = {
      def,
      state: 'FORESHADOW',
      phaseElapsedS: 0,
      totalElapsedS: 0,
      firedCueIndices: new Set<number>(),
      entity,
      variationSeedVal,
    };
    this.activeBeat = runtime;

    this.bus?.emit('story:lifecycle_changed', {
      eventId: def.eventId,
      mileIndex: def.mile,
      state: 'FORESHADOW',
      routeS,
    });

    this.firePhaseAudioCues(runtime, 'FORESHADOW', oneShotCues);
    return true;
  }

  private advanceActiveBeat(
    rt: ActiveBeatRuntime,
    dt: number,
    routeS: number,
    oneShotCues: ScheduledSpatialAudioCue[],
  ): boolean {
    rt.phaseElapsedS += dt;
    rt.totalElapsedS += dt;

    const advancePhase = (next: StoryEventLifecycleState) => {
      rt.state = next;
      rt.phaseElapsedS = 0;
      this.bus?.emit('story:lifecycle_changed', {
        eventId: rt.def.eventId,
        mileIndex: rt.def.mile,
        state: next,
        routeS,
      });
      if (next === 'REVEAL' || next === 'HOLD' || next === 'RECOVERY') {
        this.firePhaseAudioCues(rt, next, oneShotCues);
      }
    };

    if (rt.state === 'FORESHADOW' && rt.phaseElapsedS >= rt.def.foreshadowS) {
      advancePhase('REVEAL');
    } else if (rt.state === 'REVEAL' && rt.phaseElapsedS >= rt.def.revealS) {
      advancePhase('HOLD');
    } else if (rt.state === 'HOLD' && rt.phaseElapsedS >= rt.def.holdS) {
      advancePhase('RECOVERY');
    } else if (rt.state === 'RECOVERY' && rt.phaseElapsedS >= rt.def.recoveryS) {
      return true;
    }

    // Update atmospheric entity opacity & natural occlusion despawn before player passes
    if (rt.entity) {
      rt.entity.ageS += dt;
      const envWeight = this.computeBeatEnvelope(rt);
      if (rt.entity.side !== 'cabin') {
        const distAhead = rt.entity.spawnRouteS - routeS;
        if (distAhead < rt.entity.despawnDistanceM) {
          // Smooth natural disappearance behind treeline foliage
          const fadeOut = clamp01(distAhead / Math.max(1, rt.entity.despawnDistanceM));
          rt.entity.opacity = envWeight * fadeOut;
        } else {
          rt.entity.opacity = envWeight;
        }
      } else {
        rt.entity.opacity = envWeight;
      }
    }

    return false;
  }

  private firePhaseAudioCues(
    rt: ActiveBeatRuntime,
    phase: 'FORESHADOW' | 'REVEAL' | 'HOLD' | 'RECOVERY',
    out: ScheduledSpatialAudioCue[],
  ): void {
    const audioRng = this.random.get('audio');
    rt.def.audioCues.forEach((cue, idx) => {
      if (cue.triggerPhase === phase && !rt.firedCueIndices.has(idx)) {
        rt.firedCueIndices.add(idx);
        this.cueSerial += 1;
        // Subtle deterministic pitch/azimuth variation (+/- 4%) so ambience feels organic
        const pitchJitter = 1 + (audioRng.next() - 0.5) * 0.08;
        const azJitter = (audioRng.next() - 0.5) * 0.14;
        const sideFlip =
          rt.entity && rt.entity.side === 'left'
            ? -Math.abs(cue.azimuthRad)
            : rt.entity && rt.entity.side === 'right'
              ? Math.abs(cue.azimuthRad)
              : cue.azimuthRad;
        out.push({
          ...cue,
          azimuthRad: sideFlip + azJitter,
          pitch: cue.pitch * pitchJitter,
          gain: Math.min(0.4, cue.gain),
          cueInstanceId: `cue_${this.cueSerial}_${cue.kind}`,
          eventId: rt.def.eventId,
        });
      }
    });
  }

  private cleanupActiveBeat(terminalState: 'COMPLETED' | 'CANCELLED'): void {
    if (!this.activeBeat) return;
    const oldDef = this.activeBeat.def;
    this.activeBeat.entity = null;
    this.activeBeat = null;
    this.cleanupCount += 1;
    this.bus?.emit('story:lifecycle_changed', {
      eventId: oldDef.eventId,
      mileIndex: oldDef.mile,
      state: terminalState,
      routeS: oldDef.triggerRouteS,
    });
  }

  private computeBeatEnvelope(rt: ActiveBeatRuntime): number {
    const d = rt.def;
    switch (rt.state) {
      case 'FORESHADOW':
        return smoothstep(0, Math.max(0.1, d.foreshadowS), rt.phaseElapsedS) * 0.35;
      case 'REVEAL':
        return 0.35 + smoothstep(0, Math.max(0.1, d.revealS), rt.phaseElapsedS) * 0.65;
      case 'HOLD':
        return 1.0;
      case 'RECOVERY':
        return 1.0 - smoothstep(0, Math.max(0.1, d.recoveryS), rt.phaseElapsedS);
      default:
        return 0;
    }
  }

  private composeFrame(
    profile: StoryMileProfile,
    input: StoryDirectorStepInput,
    oneShotCues: ScheduledSpatialAudioCue[],
    enteredCinematicId: string | null,
    exitedCinematicId: string | null,
    shouldClearStaleInputs: boolean,
  ): StoryDirectorFrame {
    const reducedScale = input.reducedEffects ? 0.38 : 1.0;
    const rt = this.activeBeat;
    const env = rt ? this.computeBeatEnvelope(rt) : 0;

    // Final Segment smooth recovery ramp (0 at 17,702.784 m -> 1 at 18,702.784 m)
    const finalRecoveryT =
      profile.mile === 12
        ? smoothstep(0, FINAL_STRETCH_METERS * 0.8, input.routeS - CANONICAL_ELEVEN_MILES_METERS)
        : 0;

    const vehicleEffects = createNeutralVehicleEffects();
    const visualEffects = createNeutralVisualEffects();

    // Baseline profile vehicle effects
    vehicleEffects.windshieldCondensation =
      profile.baselineVehicleEffects.windshieldCondensation * (1 - finalRecoveryT);
    vehicleEffects.windshieldFrost =
      profile.baselineVehicleEffects.windshieldFrost * (1 - finalRecoveryT);
    vehicleEffects.cabinTempOffsetC = profile.baselineVehicleEffects.cabinTempOffsetC;
    vehicleEffects.instrumentDimFactor =
      profile.mile === 12
        ? profile.baselineVehicleEffects.instrumentDimFactor +
          (1 - profile.baselineVehicleEffects.instrumentDimFactor) * finalRecoveryT
        : profile.baselineVehicleEffects.instrumentDimFactor;

    // Baseline profile visual effects
    visualEffects.fogDensityMult = profile.lightingCurve.fogDensityMult;
    visualEffects.fogColorTintHex = profile.lightingCurve.tintHex;
    visualEffects.fogColorBlend = profile.lightingCurve.tintBlend * (1 - finalRecoveryT * 0.5);
    visualEffects.ambientLightMult = profile.lightingCurve.ambientMult;
    visualEffects.moonLightMult = profile.lightingCurve.moonMult;
    visualEffects.exposureOffset = profile.lightingCurve.exposureOffset;

    if (profile.localRedLighting) {
      visualEffects.redClimaxIntensity = (input.reducedEffects ? 0.24 : 0.42);
    }

    // Baseline audio directives
    const audioDirectives: StoryAudioDirectives = {
      ambienceGainMult: profile.audioCurve.ambienceGainMult,
      wildlifeGap: profile.audioCurve.wildlifeGap,
      silenceHollowness: profile.audioCurve.silenceHollowness,
      windGustBoost: profile.audioCurve.windGustBoost,
      radioStaticLevel: 0,
      radioMotifLevel: 0,
      masterLimiterScale: input.reducedEffects ? 0.82 : 1.0,
      oneShotCues,
    };

    let internalTension = profile.baselineTension;
    let cameraPolicy: StoryCameraPolicy = profile.cameraPolicy;
    let interactionPolicy: StoryVehicleInteractionPolicy = profile.vehicleInteractionPolicy;
    let cinematicSubtitle: { en: string; vi: string } | null = null;
    const entities: ActiveEntityDirective[] = [];

    // Layer active beat overrides cleanly (always reversible!)
    if (rt) {
      const def = rt.def;
      const vo = def.vehicleOverrides;
      const vx = def.visualEffects;
      const totalDur = Math.max(0.1, def.foreshadowS + def.revealS + def.holdS + def.recoveryS);

      internalTension = Math.max(0, Math.min(10, internalTension + def.tensionDelta * env));
      cameraPolicy = def.cameraPolicy;
      interactionPolicy = def.vehicleInteractionPolicy;

      // Vehicle overrides
      if (vo.radioInterference !== undefined) {
        vehicleEffects.radioInterference = clamp01(vo.radioInterference * env);
        audioDirectives.radioStaticLevel = vehicleEffects.radioInterference;
      }
      if (vo.radioMotifActive) {
        vehicleEffects.radioMotifActive = env > 0.25;
        audioDirectives.radioMotifLevel = clamp01(env * 0.85);
      }
      if (vo.instrumentFlicker !== undefined) {
        vehicleEffects.instrumentFlicker = clamp01(vo.instrumentFlicker * env * reducedScale);
      }
      if (vo.instrumentDimFactor !== undefined) {
        vehicleEffects.instrumentDimFactor =
          vehicleEffects.instrumentDimFactor +
          (vo.instrumentDimFactor - vehicleEffects.instrumentDimFactor) * env;
      }
      if (vo.interiorLightPulse !== undefined) {
        vehicleEffects.interiorLightPulse = clamp01(vo.interiorLightPulse * env * reducedScale);
      }
      if (vo.hvacAnomaly !== undefined) {
        vehicleEffects.hvacAnomaly = clamp01(vo.hvacAnomaly * env);
      }
      if (vo.electricalCutout !== undefined) {
        vehicleEffects.electricalCutout = clamp01(vo.electricalCutout * env);
      }
      if (vo.headlightMultiplier !== undefined) {
        const rawMult = 1 + (vo.headlightMultiplier - 1) * env;
        // Safety rule: when manual driving is active, headlights never drop below 0.72 readability!
        vehicleEffects.headlightMultiplier = def.isCinematic ? rawMult : Math.max(0.72, rawMult);
      }
      if (vo.windshieldCondensation !== undefined) {
        vehicleEffects.windshieldCondensation = Math.max(
          vehicleEffects.windshieldCondensation,
          vo.windshieldCondensation * env,
        );
      }
      if (vo.windshieldFrost !== undefined) {
        vehicleEffects.windshieldFrost = Math.max(
          vehicleEffects.windshieldFrost,
          vo.windshieldFrost * env,
        );
      }
      if (vo.cabinTempOffsetC !== undefined) {
        vehicleEffects.cabinTempOffsetC += (vo.cabinTempOffsetC - vehicleEffects.cabinTempOffsetC) * env;
      }

      // Automated Cinematic Lock: lock driving input IMMEDIATELY on FORESHADOW before any obscurity!
      if (def.isCinematic) {
        vehicleEffects.cinematicActive = true;
        vehicleEffects.cinematicId = def.eventId;
        vehicleEffects.cinematicProgress = clamp01(rt.totalElapsedS / totalDur);
        vehicleEffects.cinematicPhase = rt.state;
        vehicleEffects.drivingInputLocked = true;
        vehicleEffects.lockReason = `story_cinematic_${def.eventId}`;

        // Ensure visibility is completely clear during final 30% of RECOVERY before control restores
        const recoveryVisibilityClear =
          rt.state === 'RECOVERY'
            ? 1 - smoothstep(0, Math.max(0.1, def.recoveryS * 0.7), rt.phaseElapsedS)
            : 1;
        const obscurityEnvelope =
          rt.state === 'FORESHADOW'
            ? smoothstep(def.foreshadowS * 0.35, def.foreshadowS, rt.phaseElapsedS) * 0.55
            : rt.state === 'RECOVERY'
              ? recoveryVisibilityClear
              : 1.0;

        if (vx.visionObscurity !== undefined) {
          visualEffects.visionObscurity = clamp01(
            vx.visionObscurity * obscurityEnvelope * (input.reducedEffects ? 0.65 : 1.0),
          );
        }
        visualEffects.cameraPolicy = def.cameraPolicy;
        visualEffects.cameraFramingBlend = clamp01(env * (input.reducedEffects ? 0.55 : 1.0));
      } else {
        // Non-cinematic beats NEVER obscure vision or lock driving
        visualEffects.visionObscurity = 0;
        visualEffects.cameraPolicy = 'free_cabin';
        visualEffects.cameraFramingBlend = 0;
      }

      // Visual effect blending
      if (vx.fogDensityMult !== undefined) {
        visualEffects.fogDensityMult += (vx.fogDensityMult - visualEffects.fogDensityMult) * env;
      }
      if (vx.fogColorTintHex !== undefined && vx.fogColorBlend !== undefined) {
        visualEffects.fogColorTintHex = vx.fogColorTintHex;
        visualEffects.fogColorBlend = clamp01(
          visualEffects.fogColorBlend +
            (vx.fogColorBlend - visualEffects.fogColorBlend) * env * (input.reducedEffects ? 0.6 : 1.0),
        );
      }
      if (vx.ambientLightMult !== undefined) {
        visualEffects.ambientLightMult += (vx.ambientLightMult - visualEffects.ambientLightMult) * env;
      }
      if (vx.moonLightMult !== undefined) {
        visualEffects.moonLightMult += (vx.moonLightMult - visualEffects.moonLightMult) * env;
      }
      if (vx.exposureOffset !== undefined) {
        visualEffects.exposureOffset += vx.exposureOffset * env;
      }
      if (vx.vhsDisturbance !== undefined) {
        visualEffects.vhsDisturbance = clamp01(vx.vhsDisturbance * env * reducedScale);
      }
      if (vx.redClimaxIntensity !== undefined) {
        visualEffects.redClimaxIntensity = Math.max(
          visualEffects.redClimaxIntensity,
          clamp01(vx.redClimaxIntensity * env * (input.reducedEffects ? 0.45 : 1.0)),
        );
      }
      if (vx.abstractFieldIntensity !== undefined) {
        visualEffects.abstractFieldIntensity = clamp01(
          vx.abstractFieldIntensity * env * (input.reducedEffects ? 0.42 : 1.0),
        );
      }
      if (vx.rearMirrorAnomaly !== undefined) {
        visualEffects.rearMirrorAnomaly = clamp01(vx.rearMirrorAnomaly * env);
        visualEffects.rearMirrorSilhouetteOffset = Math.sin(rt.totalElapsedS * 0.85) * 0.22;
      }
      if (vx.worldDistortion !== undefined) {
        visualEffects.worldDistortion = clamp01(vx.worldDistortion * env * reducedScale);
      }

      if (def.subtitle && (rt.state === def.subtitle.phase || rt.state === 'HOLD')) {
        cinematicSubtitle = { en: def.subtitle.en, vi: def.subtitle.vi };
      }

      if (rt.entity && rt.entity.opacity > 0.01) {
        entities.push({ ...rt.entity });
      }
    }

    // Build developer-only diagnostic snapshot (NEVER rendered in release HUD)
    const activeVehicleOverrides: string[] = [];
    if (vehicleEffects.radioInterference > 0.05) activeVehicleOverrides.push('radio_interference');
    if (vehicleEffects.radioMotifActive) activeVehicleOverrides.push('radio_motif');
    if (vehicleEffects.instrumentFlicker > 0.05) activeVehicleOverrides.push('instrument_flicker');
    if (vehicleEffects.instrumentDimFactor < 0.95) activeVehicleOverrides.push('instrument_dim');
    if (vehicleEffects.interiorLightPulse > 0.05) activeVehicleOverrides.push('interior_light');
    if (vehicleEffects.hvacAnomaly > 0.05) activeVehicleOverrides.push('hvac_anomaly');
    if (vehicleEffects.electricalCutout > 0.05) activeVehicleOverrides.push('electrical_cutout');
    if (vehicleEffects.windshieldCondensation > 0.05) activeVehicleOverrides.push('condensation');
    if (vehicleEffects.windshieldFrost > 0.05) activeVehicleOverrides.push('frost');
    if (vehicleEffects.drivingInputLocked) activeVehicleOverrides.push('cinematic_lock');

    const completedMandatoryIds = ALL_MANDATORY_STORY_BEATS.filter(
      (b) => this.completedIds.has(b.eventId) || this.ledger.hasTriggered(b.eventId),
    ).map((b) => b.eventId);

    const pendingMandatoryIds = ALL_MANDATORY_STORY_BEATS.filter(
      (b) => !this.completedIds.has(b.eventId) && !this.ledger.hasTriggered(b.eventId),
    ).map((b) => b.eventId);

    const diagnostics: StoryDirectorDiagnostics = {
      currentMile: profile.mile,
      activeProfileId: profile.id,
      activeProfileTheme: profile.theme,
      currentEventId: rt ? rt.def.eventId : null,
      eventLifecycleState: rt ? rt.state : 'PENDING',
      completedMandatoryIds,
      pendingMandatoryIds,
      totalMandatoryCount: ALL_MANDATORY_STORY_BEATS.length,
      activeEntities: entities.map((e) => `${e.archetype}(${e.entityId})`),
      internalTension: Number(internalTension.toFixed(2)),
      activeVehicleOverrides,
      cameraPolicy,
      vehicleInteractionPolicy: interactionPolicy,
      cleanupCount: this.cleanupCount,
      cancelledCount: this.cancelledCount,
      cinematicActive: vehicleEffects.cinematicActive,
      cinematicId: vehicleEffects.cinematicId,
    };

    return {
      profile,
      activeEventId: rt ? rt.def.eventId : null,
      lifecycleState: rt ? rt.state : 'PENDING',
      internalTension,
      vehicleEffects,
      visualEffects,
      audioDirectives,
      entities,
      cinematicSubtitle,
      enteredCinematicId,
      exitedCinematicId,
      shouldClearStaleInputs,
      diagnostics,
    };
  }
}
