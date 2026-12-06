import { SAVE_SCHEMA_VERSION, SETTINGS_STORAGE_KEY } from './constants';
import type { AccessibilitySettings, PersistedUserPrefs } from './schemas';

export const DEFAULT_ACCESSIBILITY_SETTINGS: AccessibilitySettings = {
  vhsEnabled: true,
  vhsIntensity: 0.75,
  steeringAssist: true,
  autoShiftAssist: true,
  fovDeg: 64,
  cameraShakeScale: 0.75,
  subtitlesEnabled: true,
  skipVisionLossSequences: false,
  masterVolume: 0.42,
  muted: false,
  graphicsQuality: 'high',
};

export function createDefaultPrefs(): PersistedUserPrefs {
  return {
    schemaVersion: SAVE_SCHEMA_VERSION,
    seenIntro: false,
    settings: { ...DEFAULT_ACCESSIBILITY_SETTINGS },
  };
}

/**
 * Loads persisted user settings and seenIntro flag safely.
 * Note: Mid-journey checkpoint saving is explicitly NOT supported in Phase 01.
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
        masterVolume:
          typeof parsed.settings.masterVolume === 'number'
            ? Math.max(0, Math.min(1, parsed.settings.masterVolume))
            : fallback.settings.masterVolume,
        muted:
          typeof parsed.settings.muted === 'boolean'
            ? parsed.settings.muted
            : fallback.settings.muted,
        graphicsQuality:
          parsed.settings.graphicsQuality === 'low' || parsed.settings.graphicsQuality === 'high'
            ? parsed.settings.graphicsQuality
            : fallback.settings.graphicsQuality,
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
      settings: { ...prefs.settings },
    };
    window.localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage quota / sandbox restrictions silently
  }
}
