import { resolveAssetUrl } from '../rendering/graphicsPresets';

export type AudioBusId =
  | 'master'
  | 'music'
  | 'environment'
  | 'vehicle'
  | 'cabin'
  | 'radio'
  | 'entity'
  | 'ui'
  | 'cinematic';

export const ALL_AUDIO_BUS_IDS: readonly AudioBusId[] = [
  'master',
  'music',
  'environment',
  'vehicle',
  'cabin',
  'radio',
  'entity',
  'ui',
  'cinematic',
];

export type AudioOutputMode = 'headphones' | 'speakers' | 'mono';

export interface AudioMixSettings {
  masterVolume: number; // 0..1
  musicVolume: number; // 0..1
  environmentVolume: number; // 0..1
  vehicleVolume: number; // 0..1
  radioVolume: number; // 0..1
  uiVolume: number; // 0..1
  muted: boolean;
  reducedAudioIntensity: boolean;
  outputMode: AudioOutputMode;
}

export const DEFAULT_AUDIO_MIX_SETTINGS: AudioMixSettings = {
  masterVolume: 0.65,
  musicVolume: 0.72,
  environmentVolume: 0.8,
  vehicleVolume: 0.82,
  radioVolume: 0.75,
  uiVolume: 0.78,
  muted: false,
  reducedAudioIntensity: false,
  outputMode: 'headphones',
};

export interface AudioSubtitleCue {
  id: string;
  category: 'radio' | 'story' | 'environment' | 'cinematic' | 'music';
  en: string;
  vi: string;
  remainingS: number;
}

export interface AudioDiagnosticsSnapshot {
  contextState: 'uninitialized' | 'suspended' | 'running' | 'closed' | 'interrupted';
  unlocked: boolean;
  tabHidden: boolean;
  paused: boolean;
  muted: boolean;
  outputMode: AudioOutputMode;
  reducedAudioIntensity: boolean;
  busLevels: Record<AudioBusId, number>;
  activeVoiceCount: number;
  pooledVoiceLimit: number;
  decodedBufferCount: number;
  spatialEmitterTotal: number;
  spatialEmitterActive: number;
  spatialEmitterVirtualized: number;
  currentEnvProfile: string;
  currentStoryAudioEvent: string | null;
  activeVehicleLayers: string[];
  activeRadioStation: string;
  activeRadioOverride: boolean;
  estimatedMemoryBytes: number;
  peakLevelLinear: number;
  peakLevelDb: number;
  createdNodeCount: number;
  disposedNodeCount: number;
  lastError: string | null;
  errorCount: number;
}

export interface AudioAssetManifestEntry {
  readonly id: string;
  readonly category:
    | 'engine'
    | 'road'
    | 'environment'
    | 'cockpit'
    | 'radio'
    | 'opening'
    | 'story'
    | 'music';
  readonly runtimeSource: 'procedural_synthesized' | 'external_cc0';
  readonly sourceUrl: string | null;
  readonly author: string;
  readonly license: string;
  readonly attributionRequired: boolean;
  readonly durationS: number;
  readonly sampleRateHz: number;
  readonly channels: 1 | 2;
  readonly originalFormat: string;
  readonly runtimeFormat: string;
  readonly localPath: string;
  readonly usage: string;
  readonly phase10RecommendedReplacement: string;
}

/**
 * Authoritative Audio Asset Manifest (Phase 07 §28 & Phase 10 Asset Overhaul readiness).
 *
 * Honesty note: In this offline sandbox environment, zero external audio files were downloaded;
 * all Phase 07 runtime sound buffers and instruments are original procedural Web Audio synthesis.
 * Each entry reserves its deterministic relative deployment path for seamless Phase 10 drop-in
 * replacement with recorded/CC0 audio files while keeping guaranteed procedural fallbacks.
 */
export const AUDIO_ASSET_MANIFEST: readonly AudioAssetManifestEntry[] = [
  {
    id: 'veh_volvo240_b230f_engine',
    category: 'engine',
    runtimeSource: 'procedural_synthesized',
    sourceUrl: null,
    author: 'Flux Studio (Procedural Web Audio)',
    license: 'Original Project Synthesis',
    attributionRequired: false,
    durationS: 0,
    sampleRateHz: 44100,
    channels: 1,
    originalFormat: 'WebAudio Multi-Band Harmonic Synth',
    runtimeFormat: 'Real-time WebAudio Graph',
    localPath: '/assets/audio/vehicle/volvo240_b230f_layers.ogg',
    usage: 'Layered idle, low, mid, high RPM, load growl, starter crank & overrun',
    phase10RecommendedReplacement: '4-cylinder inline-4 interior/exterior RPM loop set (CC0/recorded)',
  },
  {
    id: 'veh_tires_surface_beds',
    category: 'road',
    runtimeSource: 'procedural_synthesized',
    sourceUrl: null,
    author: 'Flux Studio (Procedural Web Audio)',
    license: 'Original Project Synthesis',
    attributionRequired: false,
    durationS: 4.0,
    sampleRateHz: 44100,
    channels: 1,
    originalFormat: 'Procedural Seamless Noise Buffer',
    runtimeFormat: 'Decoded Float32 AudioBuffer',
    localPath: '/assets/audio/vehicle/tire_road_surfaces.ogg',
    usage: 'Dry asphalt, damp asphalt spray, gravel shoulder, Mile 2 rough tarmac & slip',
    phase10RecommendedReplacement: 'Dedicated asphalt, wet spray, and gravel rolling tire loops',
  },
  {
    id: 'veh_cockpit_foley_bank',
    category: 'cockpit',
    runtimeSource: 'procedural_synthesized',
    sourceUrl: null,
    author: 'Flux Studio (Procedural Web Audio)',
    license: 'Original Project Synthesis',
    attributionRequired: false,
    durationS: 0.35,
    sampleRateHz: 44100,
    channels: 1,
    originalFormat: 'Procedural Transient Synth',
    runtimeFormat: 'Pooled One-Shot WebAudio Voice',
    localPath: '/assets/audio/cockpit/volvo240_switches_foley.ogg',
    usage: 'Ignition key, switches, relays, turn blinkers, wipers, HVAC, glovebox, gear shift, doors',
    phase10RecommendedReplacement: 'Recorded vintage mechanical switch, relay, wiper & latch Foley pack',
  },
  {
    id: 'env_forest_weather_beds',
    category: 'environment',
    runtimeSource: 'procedural_synthesized',
    sourceUrl: null,
    author: 'Flux Studio (Procedural Web Audio)',
    license: 'Original Project Synthesis',
    attributionRequired: false,
    durationS: 6.0,
    sampleRateHz: 44100,
    channels: 2,
    originalFormat: 'Procedural Multi-Color Noise & Filter Bank',
    runtimeFormat: 'Decoded Stereo AudioBuffer',
    localPath: '/assets/audio/environment/pine_forest_night_beds.ogg',
    usage: 'October rain, canopy wind, distant wildlife, Mile 5 Moonlit Lake shoreline, indoor/garage/station beds',
    phase10RecommendedReplacement: 'Stereo CC0 nocturnal conifer wind, light rain, and calm lake shore recordings',
  },
  {
    id: 'radio_october2013_fictional',
    category: 'radio',
    runtimeSource: 'procedural_synthesized',
    sourceUrl: null,
    author: 'Flux Studio (Original Composition)',
    license: 'Original Project Composition',
    attributionRequired: false,
    durationS: 0,
    sampleRateHz: 44100,
    channels: 1,
    originalFormat: 'Procedural Harmonic Sequencer + Bandpass',
    runtimeFormat: 'Real-time Cabin-Filtered Synth',
    localPath: '/assets/audio/radio/pinecrest_2013_stations.ogg',
    usage: 'Fictional FM/AM stations, cassette deck tape, tuning static & Mile 6 StoryDirector anomaly',
    phase10RecommendedReplacement: 'Original voice-acted Pinecrest October 2013 radio broadcasts & folk instrumental tracks',
  },
  {
    id: 'music_daniel_miller_motif',
    category: 'music',
    runtimeSource: 'procedural_synthesized',
    sourceUrl: null,
    author: 'Flux Studio (Original Composition)',
    license: 'Original Project Composition',
    attributionRequired: false,
    durationS: 8.5,
    sampleRateHz: 44100,
    channels: 2,
    originalFormat: 'Original Felt-Piano / Rhodes Harmonic Motif (D minor -> D open fifth)',
    runtimeFormat: 'Pooled Harmonic Voice Sequencer',
    localPath: '/assets/audio/music/daniel_miller_motif.ogg',
    usage: 'Opening montage statement, Mile 5 gentle echo, Mile 6 distorted radio recall, Final Segment resolution',
    phase10RecommendedReplacement: 'Live-recorded acoustic felt piano / weathered upright piano stems',
  },
  {
    id: 'story_spatial_horror_cues',
    category: 'story',
    runtimeSource: 'procedural_synthesized',
    sourceUrl: null,
    author: 'Flux Studio (Procedural Sound Design)',
    license: 'Original Project Synthesis',
    attributionRequired: false,
    durationS: 2.5,
    sampleRateHz: 44100,
    channels: 1,
    originalFormat: 'Procedural Spatialized WebAudio Cues',
    runtimeFormat: '3D PannerNode Pooled Voices',
    localPath: '/assets/audio/story/spatial_anomalies_pack.ogg',
    usage: 'Miles 2–11 StoryDirector spatial forest rustles, rear-cabin creak/breath, frost strain, Mile 9 cutout & Mile 11 harmonic climax',
    phase10RecommendedReplacement: 'Bespoke organic Foley (wood creaks, distant branches, subtle breath) & analog tape recordings',
  },
];

export function resolveAudioAssetUrl(assetId: string, baseUrlOverride?: string): string | null {
  const entry = AUDIO_ASSET_MANIFEST.find((item) => item.id === assetId);
  if (!entry) return null;
  return resolveAssetUrl(entry.localPath, baseUrlOverride);
}

export function normalizeAudioOutputMode(value: unknown): AudioOutputMode {
  if (value === 'headphones' || value === 'speakers' || value === 'mono') {
    return value;
  }
  return 'headphones';
}

export function clampVolume(value: unknown, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.max(0, Math.min(1, value));
}
