import {
  DEFAULT_AUDIO_MIX_SETTINGS,
  clampVolume,
  normalizeAudioOutputMode,
} from '../audio/audioTypes';
import { SAVE_SCHEMA_VERSION, SETTINGS_STORAGE_KEY } from './constants';
import {
  DEFAULT_BOOT_QUALITY_PRESET,
  DEFAULT_VHS_EFFECT_CONFIG,
  type VhsEffectConfig,
} from '../rendering/graphicsPresets';
import { DEFAULT_KEY_BINDINGS, sanitizeKeyBindings } from './keybindings';
import { normalizeAppLanguage, normalizeSubtitleSize } from './localization';
import type { AccessibilitySettings, PersistedUserPrefs } from './schemas';

export const DEFAULT_ACCESSIBILITY_SETTINGS: AccessibilitySettings = {
  vhsEnabled: true,
  vhsIntensity: 0.72,
  vhsConfig: { ...DEFAULT_VHS_EFFECT_CONFIG },
  steeringAssist: true,
  autoShiftAssist: true,
  fovDeg: 64,
  cameraShakeScale: 0.75,
  subtitlesEnabled: true,
  skipVisionLossSequences: false,
  reducedEffects: false,
  masterVolume: DEFAULT_AUDIO_MIX_SETTINGS.masterVolume,
  musicVolume: DEFAULT_AUDIO_MIX_SETTINGS.musicVolume,
  environmentVolume: DEFAULT_AUDIO_MIX_SETTINGS.environmentVolume,
  vehicleVolume: DEFAULT_AUDIO_MIX_SETTINGS.vehicleVolume,
  radioVolume: DEFAULT_AUDIO_MIX_SETTINGS.radioVolume,
  uiVolume: DEFAULT_AUDIO_MIX_SETTINGS.uiVolume,
  reducedAudioIntensity: DEFAULT_AUDIO_MIX_SETTINGS.reducedAudioIntensity,
  audioOutputMode: DEFAULT_AUDIO_MIX_SETTINGS.outputMode,
  muted: false,
  graphicsQuality: DEFAULT_BOOT_QUALITY_PRESET,
  adaptiveResolution: false,
  manualRenderScale: 1.0,
  language: 'vi',
  subtitleSize: 'medium',
  reducedMotion: false,
  disableFlashing: false,
  brightnessGamma: 1.0,
  highContrastPrompts: false,
  showRouteProgressText: false,
  mouseSensitivity: 1.0,
  invertLookY: false,
  keyBindings: { ...DEFAULT_KEY_BINDINGS },
};

function sanitizeVhsConfig(raw: unknown): VhsEffectConfig {
  const src = (raw && typeof raw === 'object' ? raw : {}) as Partial<VhsEffectConfig>;
  return {
    grain: typeof src.grain === 'boolean' ? src.grain : DEFAULT_VHS_EFFECT_CONFIG.grain,
    scanlines:
      typeof src.scanlines === 'boolean' ? src.scanlines : DEFAULT_VHS_EFFECT_CONFIG.scanlines,
    chromaBleed:
      typeof src.chromaBleed === 'boolean'
        ? src.chromaBleed
        : DEFAULT_VHS_EFFECT_CONFIG.chromaBleed,
    softness:
      typeof src.softness === 'boolean' ? src.softness : DEFAULT_VHS_EFFECT_CONFIG.softness,
    wobble: typeof src.wobble === 'boolean' ? src.wobble : DEFAULT_VHS_EFFECT_CONFIG.wobble,
    tracking:
      typeof src.tracking === 'boolean' ? src.tracking : DEFAULT_VHS_EFFECT_CONFIG.tracking,
    vignette:
      typeof src.vignette === 'boolean' ? src.vignette : DEFAULT_VHS_EFFECT_CONFIG.vignette,
    osdTimecode:
      typeof src.osdTimecode === 'boolean'
        ? src.osdTimecode
        : DEFAULT_VHS_EFFECT_CONFIG.osdTimecode,
  };
}

export function createDefaultPrefs(): PersistedUserPrefs {
  return {
    schemaVersion: SAVE_SCHEMA_VERSION,
    seenIntro: false,
    settings: {
      ...DEFAULT_ACCESSIBILITY_SETTINGS,
      vhsConfig: { ...DEFAULT_VHS_EFFECT_CONFIG },
      keyBindings: { ...DEFAULT_KEY_BINDINGS },
    },
  };
}

/**
 * Loads persisted user settings and seenIntro flag safely.
 * Note: Mid-journey checkpoint saving is explicitly NOT supported in Story Mode.
 */
export function loadUserPrefs(): PersistedUserPrefs {
  const fallback = createDefaultPrefs();
  if (typeof window === 'undefined' || !window.localStorage) {
    return fallback;
  }

  try {
    const raw = window.localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<PersistedUserPrefs>;
    if (parsed.schemaVersion !== SAVE_SCHEMA_VERSION || !parsed.settings) {
      return fallback;
    }

    return {
      schemaVersion: SAVE_SCHEMA_VERSION,
      seenIntro: Boolean(parsed.seenIntro),
      settings: {
        vhsEnabled:
          typeof parsed.settings.vhsEnabled === 'boolean'
            ? parsed.settings.vhsEnabled
            : fallback.settings.vhsEnabled,
        vhsIntensity:
          typeof parsed.settings.vhsIntensity === 'number'
            ? Math.max(0, Math.min(1, parsed.settings.vhsIntensity))
            : fallback.settings.vhsIntensity,
        vhsConfig: sanitizeVhsConfig(parsed.settings.vhsConfig),
        steeringAssist:
          typeof parsed.settings.steeringAssist === 'boolean'
            ? parsed.settings.steeringAssist
            : fallback.settings.steeringAssist,
        autoShiftAssist:
          typeof parsed.settings.autoShiftAssist === 'boolean'
            ? parsed.settings.autoShiftAssist
            : fallback.settings.autoShiftAssist,
        fovDeg:
          typeof parsed.settings.fovDeg === 'number'
            ? Math.max(54, Math.min(78, parsed.settings.fovDeg))
            : fallback.settings.fovDeg,
        cameraShakeScale:
          typeof parsed.settings.cameraShakeScale === 'number'
            ? Math.max(0, Math.min(1, parsed.settings.cameraShakeScale))
            : fallback.settings.cameraShakeScale,
        subtitlesEnabled:
          typeof parsed.settings.subtitlesEnabled === 'boolean'
            ? parsed.settings.subtitlesEnabled
            : fallback.settings.subtitlesEnabled,
        skipVisionLossSequences:
          typeof parsed.settings.skipVisionLossSequences === 'boolean'
            ? parsed.settings.skipVisionLossSequences
            : fallback.settings.skipVisionLossSequences,
        reducedEffects:
          typeof parsed.settings.reducedEffects === 'boolean'
            ? parsed.settings.reducedEffects
            : fallback.settings.reducedEffects,
        masterVolume: clampVolume(parsed.settings.masterVolume, fallback.settings.masterVolume),
        musicVolume: clampVolume(
          parsed.settings.musicVolume,
          DEFAULT_AUDIO_MIX_SETTINGS.musicVolume,
        ),
        environmentVolume: clampVolume(
          parsed.settings.environmentVolume,
          DEFAULT_AUDIO_MIX_SETTINGS.environmentVolume,
        ),
        vehicleVolume: clampVolume(
          parsed.settings.vehicleVolume,
          DEFAULT_AUDIO_MIX_SETTINGS.vehicleVolume,
        ),
        radioVolume: clampVolume(
          parsed.settings.radioVolume,
          DEFAULT_AUDIO_MIX_SETTINGS.radioVolume,
        ),
        uiVolume: clampVolume(parsed.settings.uiVolume, DEFAULT_AUDIO_MIX_SETTINGS.uiVolume),
        reducedAudioIntensity:
          typeof parsed.settings.reducedAudioIntensity === 'boolean'
            ? parsed.settings.reducedAudioIntensity
            : DEFAULT_AUDIO_MIX_SETTINGS.reducedAudioIntensity,
        audioOutputMode: normalizeAudioOutputMode(parsed.settings.audioOutputMode),
        muted:
          typeof parsed.settings.muted === 'boolean'
            ? parsed.settings.muted
            : fallback.settings.muted,
        // Flux Runtime Engine Contract §2: Every new application boot starts at Medium with dynamic render resolution OFF.
        graphicsQuality: DEFAULT_BOOT_QUALITY_PRESET,
        adaptiveResolution: false,
        manualRenderScale:
          typeof parsed.settings.manualRenderScale === 'number'
            ? Math.max(0.65, Math.min(1.0, parsed.settings.manualRenderScale))
            : fallback.settings.manualRenderScale,
        language: normalizeAppLanguage(parsed.settings.language),
        subtitleSize: normalizeSubtitleSize(parsed.settings.subtitleSize),
        reducedMotion:
          typeof parsed.settings.reducedMotion === 'boolean'
            ? parsed.settings.reducedMotion
            : fallback.settings.reducedMotion,
        disableFlashing:
          typeof parsed.settings.disableFlashing === 'boolean'
            ? parsed.settings.disableFlashing
            : fallback.settings.disableFlashing,
        brightnessGamma:
          typeof parsed.settings.brightnessGamma === 'number' &&
          Number.isFinite(parsed.settings.brightnessGamma)
            ? Math.max(0.75, Math.min(1.35, parsed.settings.brightnessGamma))
            : fallback.settings.brightnessGamma,
        highContrastPrompts:
          typeof parsed.settings.highContrastPrompts === 'boolean'
            ? parsed.settings.highContrastPrompts
            : fallback.settings.highContrastPrompts,
        showRouteProgressText:
          typeof parsed.settings.showRouteProgressText === 'boolean'
            ? parsed.settings.showRouteProgressText
            : false,
        mouseSensitivity:
          typeof parsed.settings.mouseSensitivity === 'number' &&
          Number.isFinite(parsed.settings.mouseSensitivity)
            ? Math.max(0.3, Math.min(2.2, parsed.settings.mouseSensitivity))
            : fallback.settings.mouseSensitivity,
        invertLookY:
          typeof parsed.settings.invertLookY === 'boolean'
            ? parsed.settings.invertLookY
            : false,
        keyBindings: sanitizeKeyBindings(parsed.settings.keyBindings),
      },
    };
  } catch {
    return fallback;
  }
}

export function saveUserPrefs(prefs: PersistedUserPrefs): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    const payload: PersistedUserPrefs = {
      schemaVersion: SAVE_SCHEMA_VERSION,
      seenIntro: Boolean(prefs.seenIntro),
      settings: {
        ...prefs.settings,
        vhsConfig: sanitizeVhsConfig(prefs.settings.vhsConfig),
        keyBindings: sanitizeKeyBindings(prefs.settings.keyBindings),
        language: normalizeAppLanguage(prefs.settings.language),
        subtitleSize: normalizeSubtitleSize(prefs.settings.subtitleSize),
      },
    };
    window.localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage quota / sandbox restrictions silently
  }
}
