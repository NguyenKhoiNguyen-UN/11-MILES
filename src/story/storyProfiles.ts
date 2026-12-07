import {
  CANONICAL_ELEVEN_MILES_METERS,
  CANONICAL_METERS_PER_MILE,
  CANONICAL_TOTAL_JOURNEY_METERS,
} from '../core/constants';

export type AtmosphericEntityArchetype =
  | 'distant_silhouette'
  | 'peripheral_forest_presence'
  | 'reflected_anomaly'
  | 'ambiguous_cabin_presence';

export type StoryCameraPolicy =
  | 'free_cabin'
  | 'cinematic_m9_powerloss'
  | 'cinematic_m11_climax';

export type StoryVehicleInteractionPolicy =
  | 'full_cabin'
  | 'scripted_radio_window'
  | 'unstable_electrics'
  | 'locked_cinematic';

export type StorySpatialAudioKind =
  | 'distant_branch_rustle'
  | 'exterior_cabin_tap'
  | 'wildlife_cutoff_hush'
  | 'radio_motif_fragment'
  | 'rear_cabin_creak'
  | 'rear_cabin_breath'
  | 'hvac_frost_strain'
  | 'electrical_power_drop'
  | 'hollow_silence_pulse'
  | 'climax_motif_resonance'
  | 'recovery_dawn_hum';

export interface StoryBeatAudioCue {
  kind: StorySpatialAudioKind;
  triggerPhase: 'FORESHADOW' | 'REVEAL' | 'HOLD' | 'RECOVERY';
  azimuthRad: number; // -PI/2 left, 0 front, +PI/2 right, PI rear
  distanceM: number;
  gain: number; // strictly bounded <= 0.42
  pitch: number;
}

export interface StoryBeatVehicleOverrideSpec {
  radioInterference?: number; // 0..1
  radioMotifActive?: boolean;
  instrumentFlicker?: number; // 0..1
  instrumentDimFactor?: number; // 0..1 (1 = normal, 0 = dark)
  interiorLightPulse?: number; // 0..1
  hvacAnomaly?: number; // 0..1
  electricalCutout?: number; // 0..1
  headlightMultiplier?: number; // 0.35..1 when manual driving; 0 allowed ONLY during locked cinematic
  windshieldCondensation?: number; // 0..1
  windshieldFrost?: number; // 0..1
  cabinTempOffsetC?: number;
}

export interface StoryBeatVisualSpec {
  fogDensityMult?: number;
  fogColorTintHex?: number;
  fogColorBlend?: number; // 0..1
  ambientLightMult?: number;
  moonLightMult?: number;
  exposureOffset?: number;
  vhsDisturbance?: number; // 0..1 (temporary, never permanent)
  redClimaxIntensity?: number; // 0..1
  visionObscurity?: number; // 0..1 (ONLY > 0 when driving input is locked)
  abstractFieldIntensity?: number; // 0..1
  rearMirrorAnomaly?: number; // 0..1
  worldDistortion?: number; // 0..1
}

export interface StoryEntitySpawnSpec {
  archetype: AtmosphericEntityArchetype;
  aheadDistanceM: number; // distance ahead of player along routeS
  lateralMinM: number; // strictly >= 9.5m for outdoor silhouettes so never on road
  lateralMaxM: number;
  preferredSide: 'left' | 'right' | 'either' | 'cabin';
  visibilityMask: 'peripheral_occluded' | 'rearview_mirror' | 'cabin_rear' | 'distant_horizon';
  animationProfile: 'still_sway' | 'forest_glide' | 'mirror_glimpse' | 'cabin_shadow';
  despawnDistanceM: number; // naturally disappears behind foliage before passing
}

export interface StoryBeatDefinition {
  eventId: string;
  mile: number; // 1..12 (12 = Final Segment)
  mandatory: boolean;
  title: string;
  triggerRouteS: number; // authoritative canonical route arc length trigger
  windowEndRouteS: number;
  foreshadowS: number;
  revealS: number;
  holdS: number;
  recoveryS: number;
  cooldownAfterS: number;
  tensionDelta: number;
  isCinematic: boolean;
  cameraPolicy: StoryCameraPolicy;
  vehicleInteractionPolicy: StoryVehicleInteractionPolicy;
  entitySpawn?: StoryEntitySpawnSpec;
  audioCues: StoryBeatAudioCue[];
  vehicleOverrides: StoryBeatVehicleOverrideSpec;
  visualEffects: StoryBeatVisualSpec;
  subtitle?: {
    phase: 'FORESHADOW' | 'REVEAL' | 'HOLD' | 'RECOVERY';
    en: string;
    vi: string;
  };
  cleanupPolicy: 'immediate_reset' | 'smooth_fade_restore';
  recoveryPolicy: 'restore_baseline' | 'restore_control_and_clear_inputs';
}

export interface StoryMileProfile {
  id: string;
  mile: number; // 1..11, or 12 for Final Segment
  startM: number;
  endM: number;
  theme: string;
  themeVi: string;
  baselineTension: number; // 0..10 internal pacing scale (never shown on HUD)
  relativeLight: number; // 0..100 spec scale (0 ambient at M9, local red at M11)
  localRedLighting: boolean;
  lightingCurve: {
    ambientMult: number;
    moonMult: number;
    fogDensityMult: number;
    exposureOffset: number;
    tintHex: number;
    tintBlend: number;
  };
  audioCurve: {
    ambienceGainMult: number;
    wildlifeGap: number; // 0..1 (1 = eerie absence of forest wildlife)
    silenceHollowness: number; // 0..1 (Mile 10 unnatural negative space)
    windGustBoost: number; // 0..1
  };
  baselineVehicleEffects: {
    windshieldCondensation: number;
    windshieldFrost: number;
    cabinTempOffsetC: number;
    instrumentDimFactor: number;
  };
  allowedEntityArchetypes: AtmosphericEntityArchetype[];
  cooldownS: number;
  cameraPolicy: StoryCameraPolicy;
  vehicleInteractionPolicy: StoryVehicleInteractionPolicy;
  requiredBeats: StoryBeatDefinition[];
  optionalVariations: StoryBeatDefinition[];
}

const M = CANONICAL_METERS_PER_MILE; // 1609.344 m

function mileStart(mile: number): number {
  return mile <= 11 ? (mile - 1) * M : CANONICAL_ELEVEN_MILES_METERS;
}

function mileEnd(mile: number): number {
  return mile <= 11 ? mile * M : CANONICAL_TOTAL_JOURNEY_METERS;
}

/**
 * Authoritative 12-segment Story Mode profiles (Miles 01–11 + 1,000 m Final Segment).
 * Strictly fictional psychological horror pacing adapted for Daniel Miller's October 2013 journey.
 * Contains zero copyrighted source prose, zero Normal Mode loot/encounters, and zero manual blind-driving challenges.
 */
export const STORY_MILE_PROFILES: readonly StoryMileProfile[] = [
  // =========================================================================
  // MILE 01 — THE FIRST DEVIATION (Tension 1.0, RelLight 65)
  // =========================================================================
  {
    id: 'story_mile_01',
    mile: 1,
    startM: mileStart(1),
    endM: mileEnd(1),
    theme: 'The First Deviation — Cold Air & Growing Emptiness',
    themeVi: 'Dặm 1 — Khí lạnh và sự tĩnh lặng dần khác thường',
    baselineTension: 1.0,
    relativeLight: 65,
    localRedLighting: false,
    lightingCurve: {
      ambientMult: 1.0,
      moonMult: 1.0,
      fogDensityMult: 1.0,
      exposureOffset: 0.0,
      tintHex: 0x0e1926,
      tintBlend: 0.0,
    },
    audioCurve: {
      ambienceGainMult: 1.0,
      wildlifeGap: 0.15,
      silenceHollowness: 0.0,
      windGustBoost: 0.05,
    },
    baselineVehicleEffects: {
      windshieldCondensation: 0.28,
      windshieldFrost: 0.0,
      cabinTempOffsetC: -4.0,
      instrumentDimFactor: 1.0,
    },
    allowedEntityArchetypes: [],
    cooldownS: 8.0,
    cameraPolicy: 'free_cabin',
    vehicleInteractionPolicy: 'full_cabin',
    requiredBeats: [
      {
        eventId: 'story_m01_cold_baseline',
        mile: 1,
        mandatory: true,
        title: 'First Chill & Windshield Condensation',
        triggerRouteS: mileStart(1) + 280,
        windowEndRouteS: mileEnd(1) - 180,
        foreshadowS: 4.0,
        revealS: 3.5,
        holdS: 5.0,
        recoveryS: 4.0,
        cooldownAfterS: 6.0,
        tensionDelta: 0.5,
        isCinematic: false,
        cameraPolicy: 'free_cabin',
        vehicleInteractionPolicy: 'full_cabin',
        audioCues: [
          {
            kind: 'wildlife_cutoff_hush',
            triggerPhase: 'REVEAL',
            azimuthRad: 0,
            distanceM: 28,
            gain: 0.14,
            pitch: 1.0,
          },
        ],
        vehicleOverrides: {
          windshieldCondensation: 0.48,
          cabinTempOffsetC: -7.5,
          hvacAnomaly: 0.12,
        },
        visualEffects: {
          fogDensityMult: 1.08,
          vhsDisturbance: 0.04,
        },
        cleanupPolicy: 'smooth_fade_restore',
        recoveryPolicy: 'restore_baseline',
      },
    ],
    optionalVariations: [
      {
        eventId: 'story_m01_opt_wind_draft',
        mile: 1,
        mandatory: false,
        title: 'Pine Canopy Wind Draft',
        triggerRouteS: mileStart(1) + 980,
        windowEndRouteS: mileEnd(1) - 120,
        foreshadowS: 2.5,
        revealS: 2.5,
        holdS: 3.0,
        recoveryS: 2.5,
        cooldownAfterS: 6.0,
        tensionDelta: 0.25,
        isCinematic: false,
        cameraPolicy: 'free_cabin',
        vehicleInteractionPolicy: 'full_cabin',
        audioCues: [
          {
            kind: 'distant_branch_rustle',
            triggerPhase: 'REVEAL',
            azimuthRad: -0.75,
            distanceM: 24,
            gain: 0.12,
            pitch: 0.92,
          },
        ],
        vehicleOverrides: {
          windshieldCondensation: 0.36,
        },
        visualEffects: {
          fogDensityMult: 1.05,
        },
        cleanupPolicy: 'smooth_fade_restore',
        recoveryPolicy: 'restore_baseline',
      },
    ],
  },

  // =========================================================================
  // MILE 02 — ENVIRONMENTAL DISCOMFORT (Tension 2.0, RelLight 55)
  // =========================================================================
  {
    id: 'story_mile_02',
    mile: 2,
    startM: mileStart(2),
    endM: mileEnd(2),
    theme: 'Environmental Discomfort — Rough Surface & Wildlife Silence',
    themeVi: 'Dặm 2 — Mặt đường gồ ghề, rừng dày và khoảng lặng bất thường',
    baselineTension: 2.0,
    relativeLight: 55,
    localRedLighting: false,
    lightingCurve: {
      ambientMult: 0.92,
      moonMult: 0.9,
      fogDensityMult: 1.08,
      exposureOffset: -0.02,
      tintHex: 0x0c1620,
      tintBlend: 0.12,
    },
    audioCurve: {
      ambienceGainMult: 0.95,
      wildlifeGap: 0.52,
      silenceHollowness: 0.1,
      windGustBoost: 0.22,
    },
    baselineVehicleEffects: {
      windshieldCondensation: 0.34,
      windshieldFrost: 0.0,
      cabinTempOffsetC: -5.5,
      instrumentDimFactor: 1.0,
    },
    allowedEntityArchetypes: [],
    cooldownS: 8.0,
    cameraPolicy: 'free_cabin',
    vehicleInteractionPolicy: 'full_cabin',
    requiredBeats: [
      {
        eventId: 'story_m02_wildlife_gap',
        mile: 2,
        mandatory: true,
        title: 'Sudden Wildlife Gap & Rough Road Resonance',
        triggerRouteS: mileStart(2) + 340,
        windowEndRouteS: mileEnd(2) - 180,
        foreshadowS: 4.0,
        revealS: 3.5,
        holdS: 5.5,
        recoveryS: 4.0,
        cooldownAfterS: 7.0,
        tensionDelta: 0.7,
        isCinematic: false,
        cameraPolicy: 'free_cabin',
        vehicleInteractionPolicy: 'full_cabin',
        audioCues: [
          {
            kind: 'wildlife_cutoff_hush',
            triggerPhase: 'REVEAL',
            azimuthRad: 0.35,
            distanceM: 32,
            gain: 0.16,
            pitch: 0.88,
          },
          {
            kind: 'distant_branch_rustle',
            triggerPhase: 'HOLD',
            azimuthRad: 0.95,
            distanceM: 22,
            gain: 0.15,
            pitch: 0.84,
          },
        ],
        vehicleOverrides: {
          windshieldCondensation: 0.42,
        },
        visualEffects: {
          fogDensityMult: 1.14,
          vhsDisturbance: 0.06,
        },
        cleanupPolicy: 'smooth_fade_restore',
        recoveryPolicy: 'restore_baseline',
      },
    ],
    optionalVariations: [
      {
        eventId: 'story_m02_opt_canopy_creak',
        mile: 2,
        mandatory: false,
        title: 'Distant Timber Creak',
        triggerRouteS: mileStart(2) + 1040,
        windowEndRouteS: mileEnd(2) - 120,
        foreshadowS: 2.5,
        revealS: 2.5,
        holdS: 2.5,
        recoveryS: 2.5,
        cooldownAfterS: 6.0,
        tensionDelta: 0.35,
        isCinematic: false,
        cameraPolicy: 'free_cabin',
        vehicleInteractionPolicy: 'full_cabin',
        audioCues: [
          {
            kind: 'distant_branch_rustle',
            triggerPhase: 'REVEAL',
            azimuthRad: -1.1,
            distanceM: 26,
            gain: 0.14,
            pitch: 0.78,
          },
        ],
        vehicleOverrides: {},
        visualEffects: {},
        cleanupPolicy: 'smooth_fade_restore',
        recoveryPolicy: 'restore_baseline',
      },
    ],
  },

  // =========================================================================
  // MILE 03 — DISTANT PRESENCE (Tension 4.0, RelLight 40)
  // =========================================================================
  {
    id: 'story_mile_03',
    mile: 3,
    startM: mileStart(3),
    endM: mileEnd(3),
    theme: 'Distant Presence — Ambiguous Occluded Silhouettes Beyond the Trees',
    themeVi: 'Dặm 3 — Bóng người xa mờ sau tán rừng ngoại vi',
    baselineTension: 4.0,
    relativeLight: 40,
    localRedLighting: false,
    lightingCurve: {
      ambientMult: 0.8,
      moonMult: 0.82,
      fogDensityMult: 1.15,
      exposureOffset: -0.04,
      tintHex: 0x0b151e,
      tintBlend: 0.18,
    },
    audioCurve: {
      ambienceGainMult: 0.88,
      wildlifeGap: 0.65,
      silenceHollowness: 0.18,
      windGustBoost: 0.18,
    },
    baselineVehicleEffects: {
      windshieldCondensation: 0.25,
      windshieldFrost: 0.0,
      cabinTempOffsetC: -6.0,
      instrumentDimFactor: 0.96,
    },
    allowedEntityArchetypes: ['distant_silhouette', 'peripheral_forest_presence'],
    cooldownS: 9.0,
    cameraPolicy: 'free_cabin',
    vehicleInteractionPolicy: 'full_cabin',
    requiredBeats: [
      {
        eventId: 'story_m03_distant_silhouette',
        mile: 3,
        mandatory: true,
        title: 'Distant Treeline Silhouette',
        triggerRouteS: mileStart(3) + 380,
        windowEndRouteS: mileEnd(3) - 180,
        foreshadowS: 5.0,
        revealS: 4.0,
        holdS: 6.5,
        recoveryS: 4.5,
        cooldownAfterS: 9.0,
        tensionDelta: 1.2,
        isCinematic: false,
        cameraPolicy: 'free_cabin',
        vehicleInteractionPolicy: 'full_cabin',
        entitySpawn: {
          archetype: 'distant_silhouette',
          aheadDistanceM: 58,
          lateralMinM: 10.2,
          lateralMaxM: 14.5,
          preferredSide: 'either',
          visibilityMask: 'peripheral_occluded',
          animationProfile: 'still_sway',
          despawnDistanceM: 14,
        },
        audioCues: [
          {
            kind: 'wildlife_cutoff_hush',
            triggerPhase: 'FORESHADOW',
            azimuthRad: 0,
            distanceM: 35,
            gain: 0.14,
            pitch: 0.9,
          },
          {
            kind: 'distant_branch_rustle',
            triggerPhase: 'REVEAL',
            azimuthRad: 0.85,
            distanceM: 30,
            gain: 0.18,
            pitch: 0.82,
          },
        ],
        vehicleOverrides: {
          instrumentDimFactor: 0.92,
        },
        visualEffects: {
          fogDensityMult: 1.18,
          vhsDisturbance: 0.1,
        },
        cleanupPolicy: 'smooth_fade_restore',
        recoveryPolicy: 'restore_baseline',
      },
    ],
    optionalVariations: [
      {
        eventId: 'story_m03_opt_peripheral_drift',
        mile: 3,
        mandatory: false,
        title: 'Peripheral Forest Drift',
        triggerRouteS: mileStart(3) + 1080,
        windowEndRouteS: mileEnd(3) - 120,
        foreshadowS: 3.5,
        revealS: 3.0,
        holdS: 4.5,
        recoveryS: 3.5,
        cooldownAfterS: 8.0,
        tensionDelta: 0.6,
        isCinematic: false,
        cameraPolicy: 'free_cabin',
        vehicleInteractionPolicy: 'full_cabin',
        entitySpawn: {
          archetype: 'peripheral_forest_presence',
          aheadDistanceM: 50,
          lateralMinM: 11.5,
          lateralMaxM: 16.0,
          preferredSide: 'either',
          visibilityMask: 'peripheral_occluded',
          animationProfile: 'forest_glide',
          despawnDistanceM: 16,
        },
        audioCues: [
          {
            kind: 'distant_branch_rustle',
            triggerPhase: 'REVEAL',
            azimuthRad: -0.95,
            distanceM: 28,
            gain: 0.16,
            pitch: 0.86,
          },
        ],
        vehicleOverrides: {},
        visualEffects: {
          vhsDisturbance: 0.08,
        },
        cleanupPolicy: 'smooth_fade_restore',
        recoveryPolicy: 'restore_baseline',
      },
    ],
  },

  // =========================================================================
  // MILE 04 — UNEXPLAINED SOUND (Tension 5.0, RelLight 30)
  // =========================================================================
  {
    id: 'story_mile_04',
    mile: 4,
    startM: mileStart(4),
    endM: mileEnd(4),
    theme: 'Unexplained Sound — Spatial Movement & Unnatural Quiet',
    themeVi: 'Dặm 4 — Âm thanh không rõ nguồn và những khoảng lặng',
    baselineTension: 5.0,
    relativeLight: 30,
    localRedLighting: false,
    lightingCurve: {
      ambientMult: 0.72,
      moonMult: 0.74,
      fogDensityMult: 1.22,
      exposureOffset: -0.05,
      tintHex: 0x09121a,
      tintBlend: 0.24,
    },
    audioCurve: {
      ambienceGainMult: 0.78,
      wildlifeGap: 0.8,
      silenceHollowness: 0.32,
      windGustBoost: 0.12,
    },
    baselineVehicleEffects: {
      windshieldCondensation: 0.28,
      windshieldFrost: 0.0,
      cabinTempOffsetC: -7.0,
      instrumentDimFactor: 0.94,
    },
    allowedEntityArchetypes: ['peripheral_forest_presence'],
    cooldownS: 9.0,
    cameraPolicy: 'free_cabin',
    vehicleInteractionPolicy: 'full_cabin',
    requiredBeats: [
      {
        eventId: 'story_m04_spatial_sound_anomaly',
        mile: 4,
        mandatory: true,
        title: 'Unexplained Spatial Movement Outside Cabin',
        triggerRouteS: mileStart(4) + 340,
        windowEndRouteS: mileEnd(4) - 180,
        foreshadowS: 5.0,
        revealS: 4.0,
        holdS: 6.0,
        recoveryS: 4.5,
        cooldownAfterS: 9.0,
        tensionDelta: 1.3,
        isCinematic: false,
        cameraPolicy: 'free_cabin',
        vehicleInteractionPolicy: 'full_cabin',
        entitySpawn: {
          archetype: 'peripheral_forest_presence',
          aheadDistanceM: 46,
          lateralMinM: 11.0,
          lateralMaxM: 15.0,
          preferredSide: 'left',
          visibilityMask: 'peripheral_occluded',
          animationProfile: 'forest_glide',
          despawnDistanceM: 15,
        },
        audioCues: [
          {
            kind: 'wildlife_cutoff_hush',
            triggerPhase: 'FORESHADOW',
            azimuthRad: 0,
            distanceM: 25,
            gain: 0.14,
            pitch: 0.85,
          },
          {
            kind: 'distant_branch_rustle',
            triggerPhase: 'REVEAL',
            azimuthRad: -1.25,
            distanceM: 18,
            gain: 0.22,
            pitch: 0.8,
          },
          {
            kind: 'exterior_cabin_tap',
            triggerPhase: 'HOLD',
            azimuthRad: 1.35,
            distanceM: 3.5,
            gain: 0.2,
            pitch: 0.94,
          },
        ],
        vehicleOverrides: {
          instrumentDimFactor: 0.88,
        },
        visualEffects: {
          fogDensityMult: 1.24,
          vhsDisturbance: 0.12,
        },
        cleanupPolicy: 'smooth_fade_restore',
        recoveryPolicy: 'restore_baseline',
      },
    ],
    optionalVariations: [
      {
        eventId: 'story_m04_opt_far_echo',
        mile: 4,
        mandatory: false,
        title: 'Distant Hollow Timber Knock',
        triggerRouteS: mileStart(4) + 1080,
        windowEndRouteS: mileEnd(4) - 120,
        foreshadowS: 3.0,
        revealS: 2.5,
        holdS: 3.5,
        recoveryS: 3.0,
        cooldownAfterS: 7.0,
        tensionDelta: 0.5,
        isCinematic: false,
        cameraPolicy: 'free_cabin',
        vehicleInteractionPolicy: 'full_cabin',
        audioCues: [
          {
            kind: 'distant_branch_rustle',
            triggerPhase: 'REVEAL',
            azimuthRad: 1.15,
            distanceM: 24,
            gain: 0.17,
            pitch: 0.74,
          },
        ],
        vehicleOverrides: {},
        visualEffects: {},
        cleanupPolicy: 'smooth_fade_restore',
        recoveryPolicy: 'restore_baseline',
      },
    ],
  },

  // =========================================================================
  // MILE 05 — THE MOONLIT LAKE (Tension 2.5, RelLight 95 — Emotional Relief Contrast)
  // =========================================================================
  {
    id: 'story_mile_05',
    mile: 5,
    startM: mileStart(5),
    endM: mileEnd(5),
    theme: 'The Moonlit Lake — Calm Silver-Blue Beauty & Temporary Relief',
    themeVi: 'Dặm 5 — Hồ trăng sáng yên bình, khoảng thở trước bóng tối',
    baselineTension: 2.5,
    relativeLight: 95,
    localRedLighting: false,
    lightingCurve: {
      ambientMult: 1.32,
      moonMult: 1.48,
      fogDensityMult: 0.72,
      exposureOffset: 0.08,
      tintHex: 0x1a344c,
      tintBlend: 0.25,
    },
    audioCurve: {
      ambienceGainMult: 1.05,
      wildlifeGap: 0.05,
      silenceHollowness: 0.0,
      windGustBoost: 0.16,
    },
    baselineVehicleEffects: {
      windshieldCondensation: 0.08,
      windshieldFrost: 0.0,
      cabinTempOffsetC: 1.5,
      instrumentDimFactor: 1.0,
    },
    allowedEntityArchetypes: [], // Intentional calm beauty: NO jumpscare or entity intrusion
    cooldownS: 10.0,
    cameraPolicy: 'free_cabin',
    vehicleInteractionPolicy: 'full_cabin',
    requiredBeats: [
      {
        eventId: 'story_m05_moonlit_lake_reprieve',
        mile: 5,
        mandatory: true,
        title: 'Moonlit Lake Reflection & Quiet Reprieve',
        triggerRouteS: mileStart(5) + 320,
        windowEndRouteS: mileEnd(5) - 180,
        foreshadowS: 4.5,
        revealS: 5.0,
        holdS: 7.5,
        recoveryS: 4.0,
        cooldownAfterS: 10.0,
        tensionDelta: -0.9,
        isCinematic: false,
        cameraPolicy: 'free_cabin',
        vehicleInteractionPolicy: 'full_cabin',
        audioCues: [
          {
            kind: 'recovery_dawn_hum',
            triggerPhase: 'REVEAL',
            azimuthRad: -0.9,
            distanceM: 32,
            gain: 0.13,
            pitch: 1.0,
          },
        ],
        vehicleOverrides: {
          windshieldCondensation: 0.04,
          instrumentDimFactor: 1.0,
        },
        visualEffects: {
          fogDensityMult: 0.68,
          moonLightMult: 1.55,
          exposureOffset: 0.1,
          vhsDisturbance: 0.0,
        },
        cleanupPolicy: 'smooth_fade_restore',
        recoveryPolicy: 'restore_baseline',
      },
    ],
    optionalVariations: [],
  },

  // =========================================================================
  // MILE 06 — THE RADIO (Tension 6.5, RelLight 15)
  // =========================================================================
  {
    id: 'story_mile_06',
    mile: 6,
    startM: mileStart(6),
    endM: mileEnd(6),
    theme: 'The Radio — Starless Drop, Electrical Instability & Opening Motif',
    themeVi: 'Dặm 6 — Bầu trời mất ánh sao và tín hiệu radio kỳ lạ',
    baselineTension: 6.5,
    relativeLight: 15,
    localRedLighting: false,
    lightingCurve: {
      ambientMult: 0.56,
      moonMult: 0.36,
      fogDensityMult: 1.28,
      exposureOffset: -0.06,
      tintHex: 0x070c14,
      tintBlend: 0.35,
    },
    audioCurve: {
      ambienceGainMult: 0.82,
      wildlifeGap: 0.88,
      silenceHollowness: 0.35,
      windGustBoost: 0.2,
    },
    baselineVehicleEffects: {
      windshieldCondensation: 0.24,
      windshieldFrost: 0.08,
      cabinTempOffsetC: -8.0,
      instrumentDimFactor: 0.9,
    },
    allowedEntityArchetypes: ['distant_silhouette'],
    cooldownS: 9.0,
    cameraPolicy: 'free_cabin',
    vehicleInteractionPolicy: 'scripted_radio_window',
    requiredBeats: [
      {
        eventId: 'story_m06_radio_interference',
        mile: 6,
        mandatory: true,
        title: 'Controlled Radio Interference & Daniel Motif Echo',
        triggerRouteS: mileStart(6) + 320,
        windowEndRouteS: mileEnd(6) - 180,
        foreshadowS: 4.5,
        revealS: 4.5,
        holdS: 7.0,
        recoveryS: 4.5,
        cooldownAfterS: 9.0,
        tensionDelta: 1.4,
        isCinematic: false,
        cameraPolicy: 'free_cabin',
        vehicleInteractionPolicy: 'scripted_radio_window',
        audioCues: [
          {
            kind: 'radio_motif_fragment',
            triggerPhase: 'REVEAL',
            azimuthRad: 0.28,
            distanceM: 1.4,
            gain: 0.24,
            pitch: 0.92,
          },
          {
            kind: 'radio_motif_fragment',
            triggerPhase: 'HOLD',
            azimuthRad: 0.28,
            distanceM: 1.4,
            gain: 0.2,
            pitch: 0.84,
          },
        ],
        vehicleOverrides: {
          radioInterference: 0.82,
          radioMotifActive: true,
          instrumentFlicker: 0.38,
          instrumentDimFactor: 0.82,
          headlightMultiplier: 0.88,
        },
        visualEffects: {
          fogDensityMult: 1.32,
          vhsDisturbance: 0.26,
        },
        subtitle: {
          phase: 'REVEAL',
          en: '[Radio static — a warped clock chime from October 2013 drifts through the speaker...]',
          vi: '[Nhiễu radio — nhịp chuông ca đêm tháng 10/2013 vọng lại méo mó qua loa xe...]',
        },
        cleanupPolicy: 'smooth_fade_restore',
        recoveryPolicy: 'restore_baseline',
      },
    ],
    optionalVariations: [
      {
        eventId: 'story_m06_opt_dash_surge',
        mile: 6,
        mandatory: false,
        title: 'Brief Instrument Cluster Dip',
        triggerRouteS: mileStart(6) + 1100,
        windowEndRouteS: mileEnd(6) - 120,
        foreshadowS: 2.5,
        revealS: 2.0,
        holdS: 3.0,
        recoveryS: 3.0,
        cooldownAfterS: 7.0,
        tensionDelta: 0.5,
        isCinematic: false,
        cameraPolicy: 'free_cabin',
        vehicleInteractionPolicy: 'unstable_electrics',
        audioCues: [
          {
            kind: 'electrical_power_drop',
            triggerPhase: 'REVEAL',
            azimuthRad: 0,
            distanceM: 1.2,
            gain: 0.14,
            pitch: 1.0,
          },
        ],
        vehicleOverrides: {
          instrumentFlicker: 0.28,
          radioInterference: 0.42,
        },
        visualEffects: {
          vhsDisturbance: 0.15,
        },
        cleanupPolicy: 'smooth_fade_restore',
        recoveryPolicy: 'restore_baseline',
      },
    ],
  },

  // =========================================================================
  // MILE 07 — CABIN PRESENCE (Tension 7.5, RelLight 12)
  // =========================================================================
  {
    id: 'story_mile_07',
    mile: 7,
    startM: mileStart(7),
    endM: mileEnd(7),
    theme: 'Cabin Presence — Rear Compartment Sounds & Mirror Reflection',
    themeVi: 'Dặm 7 — Cảm giác không còn một mình trong khoang xe',
    baselineTension: 7.5,
    relativeLight: 12,
    localRedLighting: false,
    lightingCurve: {
      ambientMult: 0.52,
      moonMult: 0.34,
      fogDensityMult: 1.32,
      exposureOffset: -0.07,
      tintHex: 0x070b12,
      tintBlend: 0.38,
    },
    audioCurve: {
      ambienceGainMult: 0.72,
      wildlifeGap: 0.92,
      silenceHollowness: 0.45,
      windGustBoost: 0.14,
    },
    baselineVehicleEffects: {
      windshieldCondensation: 0.32,
      windshieldFrost: 0.14,
      cabinTempOffsetC: -10.5,
      instrumentDimFactor: 0.88,
    },
    allowedEntityArchetypes: ['reflected_anomaly', 'ambiguous_cabin_presence'],
    cooldownS: 9.0,
    cameraPolicy: 'free_cabin',
    vehicleInteractionPolicy: 'full_cabin',
    requiredBeats: [
      {
        eventId: 'story_m07_cabin_mirror_presence',
        mile: 7,
        mandatory: true,
        title: 'Rear Compartment Sound & Rearview Mirror Anomaly',
        triggerRouteS: mileStart(7) + 360,
        windowEndRouteS: mileEnd(7) - 180,
        foreshadowS: 5.0,
        revealS: 4.5,
        holdS: 6.5,
        recoveryS: 4.5,
        cooldownAfterS: 9.0,
        tensionDelta: 1.4,
        isCinematic: false,
        cameraPolicy: 'free_cabin', // Never forces driver camera!
        vehicleInteractionPolicy: 'full_cabin',
        entitySpawn: {
          archetype: 'reflected_anomaly',
          aheadDistanceM: 0,
          lateralMinM: 0,
          lateralMaxM: 0,
          preferredSide: 'cabin',
          visibilityMask: 'rearview_mirror',
          animationProfile: 'mirror_glimpse',
          despawnDistanceM: 0,
        },
        audioCues: [
          {
            kind: 'rear_cabin_creak',
            triggerPhase: 'FORESHADOW',
            azimuthRad: 2.65, // Rear-right passenger seat
            distanceM: 1.5,
            gain: 0.2,
            pitch: 0.92,
          },
          {
            kind: 'rear_cabin_breath',
            triggerPhase: 'REVEAL',
            azimuthRad: -2.75, // Rear-left behind driver shoulder
            distanceM: 1.2,
            gain: 0.19,
            pitch: 0.88,
          },
        ],
        vehicleOverrides: {
          interiorLightPulse: 0.24,
          windshieldCondensation: 0.44,
          cabinTempOffsetC: -12.0,
        },
        visualEffects: {
          rearMirrorAnomaly: 0.86,
          vhsDisturbance: 0.18,
        },
        cleanupPolicy: 'smooth_fade_restore',
        recoveryPolicy: 'restore_baseline',
      },
    ],
    optionalVariations: [
      {
        eventId: 'story_m07_opt_backseat_shift',
        mile: 7,
        mandatory: false,
        title: 'Ambiguous Backseat Weight Shift',
        triggerRouteS: mileStart(7) + 1090,
        windowEndRouteS: mileEnd(7) - 120,
        foreshadowS: 3.0,
        revealS: 3.0,
        holdS: 4.0,
        recoveryS: 3.0,
        cooldownAfterS: 8.0,
        tensionDelta: 0.65,
        isCinematic: false,
        cameraPolicy: 'free_cabin',
        vehicleInteractionPolicy: 'full_cabin',
        entitySpawn: {
          archetype: 'ambiguous_cabin_presence',
          aheadDistanceM: 0,
          lateralMinM: 0,
          lateralMaxM: 0,
          preferredSide: 'cabin',
          visibilityMask: 'cabin_rear',
          animationProfile: 'cabin_shadow',
          despawnDistanceM: 0,
        },
        audioCues: [
          {
            kind: 'rear_cabin_creak',
            triggerPhase: 'REVEAL',
            azimuthRad: 2.85,
            distanceM: 1.6,
            gain: 0.18,
            pitch: 0.82,
          },
        ],
        vehicleOverrides: {
          interiorLightPulse: 0.16,
        },
        visualEffects: {
          rearMirrorAnomaly: 0.45,
        },
        cleanupPolicy: 'smooth_fade_restore',
        recoveryPolicy: 'restore_baseline',
      },
    ],
  },

  // =========================================================================
  // MILE 08 — ESCALATION (Tension 8.5, RelLight 8)
  // =========================================================================
  {
    id: 'story_mile_08',
    mile: 8,
    startM: mileStart(8),
    endM: mileEnd(8),
    theme: 'Escalation — Fictional Frost, Unstable Instruments & Cabin Contrast',
    themeVi: 'Dặm 8 — Băng giá giả tưởng và hệ thống điện chập chờn',
    baselineTension: 8.5,
    relativeLight: 8,
    localRedLighting: false,
    lightingCurve: {
      ambientMult: 0.48,
      moonMult: 0.28,
      fogDensityMult: 1.38,
      exposureOffset: -0.06,
      tintHex: 0x0b1622,
      tintBlend: 0.42,
    },
    audioCurve: {
      ambienceGainMult: 0.85,
      wildlifeGap: 0.96,
      silenceHollowness: 0.3,
      windGustBoost: 0.42,
    },
    baselineVehicleEffects: {
      windshieldCondensation: 0.25,
      windshieldFrost: 0.56,
      cabinTempOffsetC: -16.5,
      instrumentDimFactor: 0.84,
    },
    allowedEntityArchetypes: ['peripheral_forest_presence'],
    cooldownS: 9.0,
    cameraPolicy: 'free_cabin',
    vehicleInteractionPolicy: 'unstable_electrics',
    requiredBeats: [
      {
        eventId: 'story_m08_fictional_frost_surge',
        mile: 8,
        mandatory: true,
        title: 'Fictional Windshield Frost & Instrument Instability',
        triggerRouteS: mileStart(8) + 340,
        windowEndRouteS: mileEnd(8) - 180,
        foreshadowS: 4.5,
        revealS: 4.5,
        holdS: 7.0,
        recoveryS: 4.5,
        cooldownAfterS: 9.0,
        tensionDelta: 1.1,
        isCinematic: false,
        cameraPolicy: 'free_cabin',
        vehicleInteractionPolicy: 'unstable_electrics',
        entitySpawn: {
          archetype: 'peripheral_forest_presence',
          aheadDistanceM: 52,
          lateralMinM: 11.2,
          lateralMaxM: 15.5,
          preferredSide: 'right',
          visibilityMask: 'peripheral_occluded',
          animationProfile: 'forest_glide',
          despawnDistanceM: 16,
        },
        audioCues: [
          {
            kind: 'hvac_frost_strain',
            triggerPhase: 'FORESHADOW',
            azimuthRad: 0.12,
            distanceM: 1.2,
            gain: 0.2,
            pitch: 0.9,
          },
          {
            kind: 'electrical_power_drop',
            triggerPhase: 'REVEAL',
            azimuthRad: 0,
            distanceM: 1.0,
            gain: 0.18,
            pitch: 0.86,
          },
        ],
        vehicleOverrides: {
          windshieldFrost: 0.82,
          hvacAnomaly: 0.78,
          instrumentFlicker: 0.52,
          instrumentDimFactor: 0.74,
          headlightMultiplier: 0.86, // Keeps road clearly readable during manual driving
          cabinTempOffsetC: -20.0,
        },
        visualEffects: {
          fogDensityMult: 1.44,
          vhsDisturbance: 0.24,
        },
        cleanupPolicy: 'smooth_fade_restore',
        recoveryPolicy: 'restore_baseline',
      },
    ],
    optionalVariations: [
      {
        eventId: 'story_m08_opt_frost_crack',
        mile: 8,
        mandatory: false,
        title: 'Windshield Edge Frost Crackle',
        triggerRouteS: mileStart(8) + 1120,
        windowEndRouteS: mileEnd(8) - 120,
        foreshadowS: 2.5,
        revealS: 2.5,
        holdS: 3.5,
        recoveryS: 3.0,
        cooldownAfterS: 7.0,
        tensionDelta: 0.45,
        isCinematic: false,
        cameraPolicy: 'free_cabin',
        vehicleInteractionPolicy: 'unstable_electrics',
        audioCues: [
          {
            kind: 'hvac_frost_strain',
            triggerPhase: 'REVEAL',
            azimuthRad: -0.25,
            distanceM: 1.1,
            gain: 0.16,
            pitch: 1.08,
          },
        ],
        vehicleOverrides: {
          windshieldFrost: 0.68,
          instrumentFlicker: 0.3,
        },
        visualEffects: {
          vhsDisturbance: 0.14,
        },
        cleanupPolicy: 'smooth_fade_restore',
        recoveryPolicy: 'restore_baseline',
      },
    ],
  },

  // =========================================================================
  // MILE 09 — LOSS OF CONTROL (Tension 9.5, RelLight 0 ambient — AUTOMATED CINEMATIC)
  // =========================================================================
  {
    id: 'story_mile_09',
    mile: 9,
    startM: mileStart(9),
    endM: mileEnd(9),
    theme: 'Loss of Control — Automated Electrical Cutout & Vision-Loss Cinematic',
    themeVi: 'Dặm 9 — Mất nguồn điện và tầm nhìn (Cinematic tự động)',
    baselineTension: 9.5,
    relativeLight: 0,
    localRedLighting: false,
    lightingCurve: {
      ambientMult: 0.34, // Headlights remain bright & readable during manual portions!
      moonMult: 0.18,
      fogDensityMult: 1.36,
      exposureOffset: -0.06,
      tintHex: 0x05070b,
      tintBlend: 0.5,
    },
    audioCurve: {
      ambienceGainMult: 0.68,
      wildlifeGap: 1.0,
      silenceHollowness: 0.6,
      windGustBoost: 0.25,
    },
    baselineVehicleEffects: {
      windshieldCondensation: 0.2,
      windshieldFrost: 0.36,
      cabinTempOffsetC: -14.0,
      instrumentDimFactor: 0.78,
    },
    allowedEntityArchetypes: ['reflected_anomaly'],
    cooldownS: 10.0,
    cameraPolicy: 'free_cabin',
    vehicleInteractionPolicy: 'unstable_electrics',
    requiredBeats: [
      {
        eventId: 'story_m09_loss_of_control_cinematic',
        mile: 9,
        mandatory: true,
        title: 'Automated Loss of Control & Electrical Blackout Cinematic',
        triggerRouteS: mileStart(9) + 420,
        windowEndRouteS: mileEnd(9) - 240,
        foreshadowS: 3.2, // Input locks BEFORE vision obscures
        revealS: 3.0,
        holdS: 5.5,
        recoveryS: 3.5, // Visibility restores completely BEFORE control returns
        cooldownAfterS: 10.0,
        tensionDelta: 0.5,
        isCinematic: true,
        cameraPolicy: 'cinematic_m9_powerloss',
        vehicleInteractionPolicy: 'locked_cinematic',
        audioCues: [
          {
            kind: 'electrical_power_drop',
            triggerPhase: 'FORESHADOW',
            azimuthRad: 0,
            distanceM: 1.0,
            gain: 0.24,
            pitch: 0.78,
          },
          {
            kind: 'radio_motif_fragment',
            triggerPhase: 'REVEAL',
            azimuthRad: -0.45,
            distanceM: 2.0,
            gain: 0.22,
            pitch: 0.76,
          },
          {
            kind: 'hollow_silence_pulse',
            triggerPhase: 'HOLD',
            azimuthRad: 0,
            distanceM: 6.0,
            gain: 0.2,
            pitch: 0.82,
          },
          {
            kind: 'recovery_dawn_hum',
            triggerPhase: 'RECOVERY',
            azimuthRad: 0,
            distanceM: 4.0,
            gain: 0.16,
            pitch: 0.94,
          },
        ],
        vehicleOverrides: {
          electricalCutout: 0.96,
          instrumentDimFactor: 0.08,
          headlightMultiplier: 0.12, // Allowed ONLY because driving is auto-locked
          radioInterference: 0.72,
          windshieldFrost: 0.48,
        },
        visualEffects: {
          ambientLightMult: 0.12,
          moonLightMult: 0.08,
          visionObscurity: 0.88,
          abstractFieldIntensity: 0.78,
          vhsDisturbance: 0.34,
          rearMirrorAnomaly: 0.42,
        },
        subtitle: {
          phase: 'REVEAL',
          en: '[All cabin electrics fail. The Volvo glides forward on autopilot through hollow dark static...]',
          vi: '[Toàn bộ điện xe vụt tắt. Chiếc xe tự trôi qua khoảng tối tĩnh lặng — tay lái tạm khóa an toàn...]',
        },
        cleanupPolicy: 'immediate_reset',
        recoveryPolicy: 'restore_control_and_clear_inputs',
      },
    ],
    optionalVariations: [],
  },

  // =========================================================================
  // MILE 10 — UNNATURAL SILENCE (Tension 4.5, RelLight 5 — Negative Space Before Climax)
  // =========================================================================
  {
    id: 'story_mile_10',
    mile: 10,
    startM: mileStart(10),
    endM: mileEnd(10),
    theme: 'Unnatural Silence — Hollow Stillness & Sparse Far Silhouettes',
    themeVi: 'Dặm 10 — Im lặng rỗng bất thường trước cao trào',
    baselineTension: 4.5,
    relativeLight: 5,
    localRedLighting: false,
    lightingCurve: {
      ambientMult: 0.42,
      moonMult: 0.24,
      fogDensityMult: 1.24,
      exposureOffset: -0.04,
      tintHex: 0x090c12,
      tintBlend: 0.44,
    },
    audioCurve: {
      ambienceGainMult: 0.32, // Distinct negative space, NOT dead zero mute
      wildlifeGap: 1.0,
      silenceHollowness: 0.88,
      windGustBoost: 0.02,
    },
    baselineVehicleEffects: {
      windshieldCondensation: 0.14,
      windshieldFrost: 0.16,
      cabinTempOffsetC: -9.0,
      instrumentDimFactor: 0.82,
    },
    allowedEntityArchetypes: ['distant_silhouette'],
    cooldownS: 10.0,
    cameraPolicy: 'free_cabin',
    vehicleInteractionPolicy: 'full_cabin',
    requiredBeats: [
      {
        eventId: 'story_m10_unnatural_silence',
        mile: 10,
        mandatory: true,
        title: 'Hollow Silence & Far Horizon Silhouette',
        triggerRouteS: mileStart(10) + 380,
        windowEndRouteS: mileEnd(10) - 180,
        foreshadowS: 5.5,
        revealS: 4.5,
        holdS: 7.0,
        recoveryS: 4.5,
        cooldownAfterS: 10.0,
        tensionDelta: 0.8,
        isCinematic: false,
        cameraPolicy: 'free_cabin',
        vehicleInteractionPolicy: 'full_cabin',
        entitySpawn: {
          archetype: 'distant_silhouette',
          aheadDistanceM: 68,
          lateralMinM: 12.5,
          lateralMaxM: 17.5,
          preferredSide: 'either',
          visibilityMask: 'distant_horizon',
          animationProfile: 'still_sway',
          despawnDistanceM: 22,
        },
        audioCues: [
          {
            kind: 'hollow_silence_pulse',
            triggerPhase: 'REVEAL',
            azimuthRad: 0,
            distanceM: 42,
            gain: 0.15,
            pitch: 0.72,
          },
        ],
        vehicleOverrides: {
          instrumentDimFactor: 0.76,
        },
        visualEffects: {
          fogDensityMult: 1.28,
          vhsDisturbance: 0.06,
        },
        cleanupPolicy: 'smooth_fade_restore',
        recoveryPolicy: 'restore_baseline',
      },
    ],
    optionalVariations: [
      {
        eventId: 'story_m10_opt_second_watcher',
        mile: 10,
        mandatory: false,
        title: 'Opposite Ridge Silhouette',
        triggerRouteS: mileStart(10) + 1120,
        windowEndRouteS: mileEnd(10) - 120,
        foreshadowS: 3.5,
        revealS: 3.0,
        holdS: 4.5,
        recoveryS: 3.0,
        cooldownAfterS: 8.0,
        tensionDelta: 0.4,
        isCinematic: false,
        cameraPolicy: 'free_cabin',
        vehicleInteractionPolicy: 'full_cabin',
        entitySpawn: {
          archetype: 'distant_silhouette',
          aheadDistanceM: 64,
          lateralMinM: 13.0,
          lateralMaxM: 18.0,
          preferredSide: 'either',
          visibilityMask: 'distant_horizon',
          animationProfile: 'still_sway',
          despawnDistanceM: 20,
        },
        audioCues: [],
        vehicleOverrides: {},
        visualEffects: {},
        cleanupPolicy: 'smooth_fade_restore',
        recoveryPolicy: 'restore_baseline',
      },
    ],
  },

  // =========================================================================
  // MILE 11 — SUPERNATURAL CLIMAX (Tension 10.0, Local Red Lighting — AUTOMATED CINEMATIC)
  // =========================================================================
  {
    id: 'story_mile_11',
    mile: 11,
    startM: mileStart(11),
    endM: mileEnd(11),
    theme: 'Supernatural Climax — Controlled Red Horizon & Abstract Distortion',
    themeVi: 'Dặm 11 — Cao trào ánh đỏ siêu nhiên (Cinematic tự động)',
    baselineTension: 10.0,
    relativeLight: 25,
    localRedLighting: true,
    lightingCurve: {
      ambientMult: 0.78,
      moonMult: 0.62,
      fogDensityMult: 1.3,
      exposureOffset: 0.02,
      tintHex: 0x3b0b10,
      tintBlend: 0.58,
    },
    audioCurve: {
      ambienceGainMult: 0.9,
      wildlifeGap: 1.0,
      silenceHollowness: 0.25,
      windGustBoost: 0.45,
    },
    baselineVehicleEffects: {
      windshieldCondensation: 0.1,
      windshieldFrost: 0.08,
      cabinTempOffsetC: 6.0,
      instrumentDimFactor: 0.9,
    },
    allowedEntityArchetypes: ['distant_silhouette', 'reflected_anomaly'],
    cooldownS: 10.0,
    cameraPolicy: 'free_cabin',
    vehicleInteractionPolicy: 'unstable_electrics',
    requiredBeats: [
      {
        eventId: 'story_m11_red_climax_cinematic',
        mile: 11,
        mandatory: true,
        title: 'Controlled Crimson Horizon Climax Cinematic',
        triggerRouteS: mileStart(11) + 460,
        windowEndRouteS: mileEnd(11) - 220,
        foreshadowS: 3.5, // Driving locks smoothly before peak crimson veil
        revealS: 3.5,
        holdS: 6.0,
        recoveryS: 3.8,
        cooldownAfterS: 10.0,
        tensionDelta: 0.0,
        isCinematic: true,
        cameraPolicy: 'cinematic_m11_climax',
        vehicleInteractionPolicy: 'locked_cinematic',
        entitySpawn: {
          archetype: 'reflected_anomaly',
          aheadDistanceM: 0,
          lateralMinM: 0,
          lateralMaxM: 0,
          preferredSide: 'cabin',
          visibilityMask: 'rearview_mirror',
          animationProfile: 'mirror_glimpse',
          despawnDistanceM: 0,
        },
        audioCues: [
          {
            kind: 'climax_motif_resonance',
            triggerPhase: 'FORESHADOW',
            azimuthRad: 0,
            distanceM: 18,
            gain: 0.24,
            pitch: 1.0,
          },
          {
            kind: 'radio_motif_fragment',
            triggerPhase: 'REVEAL',
            azimuthRad: 0.15,
            distanceM: 1.6,
            gain: 0.25,
            pitch: 0.96,
          },
          {
            kind: 'climax_motif_resonance',
            triggerPhase: 'HOLD',
            azimuthRad: 0,
            distanceM: 10,
            gain: 0.26,
            pitch: 0.88,
          },
          {
            kind: 'recovery_dawn_hum',
            triggerPhase: 'RECOVERY',
            azimuthRad: 0,
            distanceM: 15,
            gain: 0.18,
            pitch: 1.04,
          },
        ],
        vehicleOverrides: {
          radioInterference: 0.65,
          radioMotifActive: true,
          instrumentFlicker: 0.32,
          interiorLightPulse: 0.34,
          headlightMultiplier: 0.72,
          cabinTempOffsetC: 11.0,
        },
        visualEffects: {
          fogDensityMult: 1.38,
          fogColorTintHex: 0x5c0f17,
          fogColorBlend: 0.74,
          redClimaxIntensity: 0.86,
          visionObscurity: 0.42,
          abstractFieldIntensity: 0.82,
          worldDistortion: 0.76,
          rearMirrorAnomaly: 0.64,
          vhsDisturbance: 0.36,
        },
        subtitle: {
          phase: 'REVEAL',
          en: '[Crimson light saturates the treeline as the final mile folds inward. Hold steady — autopilot engaged.]',
          vi: '[Ánh đỏ phủ kín hàng cây ở dặm cuối. Chiếc xe tự giữ hướng đi qua vùng biến dạng...]',
        },
        cleanupPolicy: 'immediate_reset',
        recoveryPolicy: 'restore_control_and_clear_inputs',
      },
    ],
    optionalVariations: [],
  },

  // =========================================================================
  // FINAL SEGMENT — 1,000 M RECOVERY (Tension 0.5, Recovering Light)
  // =========================================================================
  {
    id: 'story_final_segment',
    mile: 12,
    startM: mileStart(12),
    endM: mileEnd(12),
    theme: 'Final 1,000m Recovery — Ordinary World Returns',
    themeVi: '1 km cuối — Ánh sáng, âm thanh và thiết bị trở lại bình thường',
    baselineTension: 0.5,
    relativeLight: 75,
    localRedLighting: false,
    lightingCurve: {
      ambientMult: 1.24,
      moonMult: 1.26,
      fogDensityMult: 0.76,
      exposureOffset: 0.08,
      tintHex: 0x1b2738,
      tintBlend: 0.2,
    },
    audioCurve: {
      ambienceGainMult: 1.0,
      wildlifeGap: 0.0,
      silenceHollowness: 0.0,
      windGustBoost: 0.08,
    },
    baselineVehicleEffects: {
      windshieldCondensation: 0.0,
      windshieldFrost: 0.0,
      cabinTempOffsetC: 2.0,
      instrumentDimFactor: 1.0,
    },
    allowedEntityArchetypes: [],
    cooldownS: 10.0,
    cameraPolicy: 'free_cabin',
    vehicleInteractionPolicy: 'full_cabin',
    requiredBeats: [
      {
        eventId: 'story_m12_ordinary_world_recovery',
        mile: 12,
        mandatory: true,
        title: 'Final 1,000m Gradual Restoration',
        triggerRouteS: mileStart(12) + 80,
        windowEndRouteS: mileEnd(12) - 40,
        foreshadowS: 3.0,
        revealS: 4.0,
        holdS: 5.0,
        recoveryS: 4.0,
        cooldownAfterS: 8.0,
        tensionDelta: -0.4,
        isCinematic: false,
        cameraPolicy: 'free_cabin',
        vehicleInteractionPolicy: 'full_cabin',
        audioCues: [
          {
            kind: 'recovery_dawn_hum',
            triggerPhase: 'REVEAL',
            azimuthRad: 0,
            distanceM: 24,
            gain: 0.16,
            pitch: 1.06,
          },
        ],
        vehicleOverrides: {
          radioInterference: 0.0,
          instrumentFlicker: 0.0,
          instrumentDimFactor: 1.0,
          windshieldCondensation: 0.0,
          windshieldFrost: 0.0,
          electricalCutout: 0.0,
          headlightMultiplier: 1.0,
        },
        visualEffects: {
          fogDensityMult: 0.72,
          redClimaxIntensity: 0.0,
          visionObscurity: 0.0,
          abstractFieldIntensity: 0.0,
          worldDistortion: 0.0,
          rearMirrorAnomaly: 0.0,
          vhsDisturbance: 0.0,
          exposureOffset: 0.08,
        },
        cleanupPolicy: 'smooth_fade_restore',
        recoveryPolicy: 'restore_baseline',
      },
    ],
    optionalVariations: [],
  },
];

export const ALL_MANDATORY_STORY_BEATS: readonly StoryBeatDefinition[] =
  STORY_MILE_PROFILES.flatMap((p) => p.requiredBeats);

export const ALL_OPTIONAL_STORY_BEATS: readonly StoryBeatDefinition[] =
  STORY_MILE_PROFILES.flatMap((p) => p.optionalVariations);

export function getStoryProfileForRouteS(routeS: number): StoryMileProfile {
  const clamped = Math.max(0, Math.min(CANONICAL_TOTAL_JOURNEY_METERS, routeS));
  for (let i = 0; i < STORY_MILE_PROFILES.length; i++) {
    const profile = STORY_MILE_PROFILES[i];
    if (clamped < profile.endM || i === STORY_MILE_PROFILES.length - 1) {
      return profile;
    }
  }
  return STORY_MILE_PROFILES[0];
}

export function getStoryProfileByMile(mile: number): StoryMileProfile {
  const clamped = Math.max(1, Math.min(12, Math.round(mile)));
  return STORY_MILE_PROFILES[clamped - 1];
}
