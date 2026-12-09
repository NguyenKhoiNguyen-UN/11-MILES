import React from 'react';
import type { StoryVisualEffects } from '../story/storyDirector';

import { getUiCopy, type AppLanguage, type SubtitleSize } from '../core/localization';

interface VhsOverlayProps {
  glitch: number;
  sanity: number;
  eyesClosed: boolean;
  redLightProximity: number;
  isPlaying: boolean;
  vhsEnabled: boolean;
  vhsIntensity: number;
  webglVhsActive?: boolean;
  reducedEffects?: boolean;
  reducedMotion?: boolean;
  disableFlashing?: boolean;
  subtitleSize?: SubtitleSize;
  highContrastPrompts?: boolean;
  language?: AppLanguage;
  storyVisual?: StoryVisualEffects | null;
  cinematicActive?: boolean;
  cinematicSubtitle?: { en: string; vi: string } | null;
  subtitlesEnabled?: boolean;
  onSkipCinematic?: () => void;
}

export const VhsOverlay: React.FC<VhsOverlayProps> = ({
  glitch,
  eyesClosed,
  redLightProximity,
  isPlaying,
  vhsEnabled,
  vhsIntensity,
  webglVhsActive = false,
  reducedEffects = false,
  reducedMotion = false,
  disableFlashing = false,
  subtitleSize = 'medium',
  highContrastPrompts = false,
  language = 'vi',
  storyVisual = null,
  cinematicActive = false,
  cinematicSubtitle = null,
  subtitlesEnabled = true,
  onSkipCinematic,
}) => {
  const copy = getUiCopy(language);
  const clampedIntensity = Math.max(0, Math.min(1, vhsIntensity));
  const reducedScale = reducedEffects || disableFlashing ? 0.5 : 1.0;

  // Authoritative Phase 05 story visual overrides (strictly bounded, zero rapid flashing)
  const storyObscurity = isPlaying && storyVisual ? Math.max(0, Math.min(1, storyVisual.visionObscurity)) : 0;
  const storyAbstract = isPlaying && storyVisual ? Math.max(0, Math.min(1, storyVisual.abstractFieldIntensity)) : 0;
  const storyRedClimax = isPlaying && storyVisual ? Math.max(0, Math.min(1, storyVisual.redClimaxIntensity)) : 0;
  const storyVhsPulse = isPlaying && storyVisual ? Math.max(0, Math.min(1, storyVisual.vhsDisturbance)) : 0;

  // Automated Mile 9 cinematic obscurity only (zero manual close-eyes-to-autopilot)
  const obscurityAlpha = isPlaying
    ? Math.min(
        reducedEffects || disableFlashing ? 0.72 : 0.94,
        Math.max(storyObscurity, eyesClosed ? 0.92 : 0),
      )
    : 0;

  // Controlled Mile 11 crimson horizon bloom — never solid red, never rapid flashing, works even with VHS OFF
  const effectiveRedAlpha = isPlaying
    ? Math.min(
        reducedEffects || disableFlashing ? 0.2 : 0.42,
        Math.max(storyRedClimax * 0.42, redLightProximity > 0.25 ? (redLightProximity - 0.25) * 0.26 : 0),
      )
    : 0;

  const combinedGlitch = Math.min(1, Math.max(glitch * 0.55, storyVhsPulse));
  const glitchActive =
    vhsEnabled &&
    combinedGlitch > 0.26 &&
    clampedIntensity > 0.05 &&
    !reducedEffects &&
    !disableFlashing &&
    !reducedMotion;
  const subtitleCls =
    subtitleSize === 'large'
      ? 'text-sm md:text-base'
      : subtitleSize === 'small'
        ? 'text-[11px] md:text-xs'
        : 'text-xs md:text-sm';

  return (
    <div className="pointer-events-none fixed inset-0 z-10 overflow-hidden">
      {/* Mile 9 Automated Loss-of-Control / Vision Obscurity Veil (Driving Input Locked) */}
      {obscurityAlpha > 0.01 && (
        <div
          className="absolute inset-0 transition-opacity duration-300 flex items-center justify-center"
          style={{
            opacity: obscurityAlpha,
            background:
              'radial-gradient(circle at 50% 48%, rgba(8, 12, 18, 0.86) 0%, rgba(3, 5, 8, 0.98) 72%)',
          }}
          aria-hidden="true"
        >
          {/* Calm non-flashing abstract horizon rings during Mile 9 automated sequence */}
          {storyAbstract > 0.04 && (
            <div
              className="absolute inset-0 flex items-center justify-center"
              style={{ opacity: storyAbstract * (reducedEffects ? 0.35 : 0.58) }}
            >
              <div className="w-[46vmin] h-[46vmin] rounded-full border border-[#9fb2c7]/18" />
              <div className="absolute w-[74vmin] h-[74vmin] rounded-full border border-[#7f93a8]/12" />
              <div className="absolute w-[108vmin] h-[1px] bg-gradient-to-r from-transparent via-[#9fb2c7]/20 to-transparent" />
            </div>
          )}
        </div>
      )}

      {/* Mile 11 Controlled Supernatural Red Horizon Bloom (Works with VHS ON or OFF) */}
      {effectiveRedAlpha > 0.01 && (
        <div
          className="absolute inset-0 transition-opacity duration-300"
          aria-hidden="true"
          style={{
            background: `radial-gradient(ellipse at 50% 38%, rgba(168, 22, 32, ${effectiveRedAlpha}) 0%, rgba(74, 8, 14, ${effectiveRedAlpha * 0.62}) 48%, rgba(0, 0, 0, 0) 84%)`,
          }}
        />
      )}

      {/* Subtle Cinematic Letterbox & Accessible Skip Control during Automated STORY_CINEMATIC */}
      {isPlaying && cinematicActive && (
        <>
          <div
            className="absolute top-0 left-0 right-0 h-10 bg-gradient-to-b from-black/80 to-transparent"
            aria-hidden="true"
          />
          <div
            className="absolute bottom-0 left-0 right-0 h-20 bg-gradient-to-t from-black/85 to-transparent"
            aria-hidden="true"
          />
        </>
      )}

      {/* Restrained Narrative Subtitle (Optional via Accessibility Subtitles toggle) */}
      {isPlaying && subtitlesEnabled && cinematicSubtitle && (
        <div className="absolute bottom-24 left-1/2 -translate-x-1/2 z-20 max-w-2xl px-4 text-center">
          <div
            className={`px-5 py-2.5 ${
              highContrastPrompts
                ? 'bg-black border-2 border-amber-300 text-white'
                : 'bg-[#07090d]/82 border border-[#e5e2d9]/18'
            }`}
          >
            <p className={`font-mono-hud ${subtitleCls} text-[#f0ede4] tracking-wide leading-relaxed`}>
              {language === 'en' ? cinematicSubtitle.en : cinematicSubtitle.vi}
            </p>
            <p className="font-mono-hud text-[11px] text-[#9e998c] mt-0.5 tracking-wide">
              {language === 'en' ? cinematicSubtitle.vi : cinematicSubtitle.en}
            </p>
          </div>
        </div>
      )}

      {/* Accessible Skip Cinematic Action (Strictly clickable & keyboard-accessible during STORY_CINEMATIC) */}
      {isPlaying && cinematicActive && onSkipCinematic && (
        <div className="pointer-events-auto absolute bottom-6 right-6 z-30 flex items-center gap-3">
          <span className="hidden sm:inline font-mono-hud text-[11px] text-[#b8b3a6] tracking-wider bg-[#080a0e]/85 border border-[#e5e2d9]/16 px-3 py-1.5">
            {copy.hud.autopilotActive}
          </span>
          <button
            type="button"
            data-testid="skip-cinematic-btn"
            onClick={(e) => {
              e.currentTarget.blur();
              onSkipCinematic();
            }}
            className="px-3.5 py-2 bg-[#0b0e13]/92 border border-[#e5e2d9]/35 hover:border-[#f0c774] text-[#f0ede4] font-mono-hud text-xs tracking-wider transition-colors cursor-pointer"
          >
            {copy.hud.skipCinematic}
          </button>
        </div>
      )}

      {/* Restrained Analog VHS CSS Fallback Layer (Only on non-driving scenes; driving canvas uses single-pass WebGL VhsPostProcessPipeline to avoid double scanlines/vignette) */}
      {!webglVhsActive && vhsEnabled && clampedIntensity > 0.01 && (
        <div
          className="absolute inset-0"
          aria-hidden="true"
          style={{ opacity: (0.28 + clampedIntensity * 0.68) * reducedScale }}
        >
          {glitchActive && (
            <div className="absolute inset-0 vhs-glitch-burst">
              <div
                className="absolute left-0 right-0 h-2 bg-[#e2e8f0]/12"
                style={{ top: `${Math.round(24 + combinedGlitch * 30)}%` }}
              />
              <div
                className="absolute left-0 right-0 h-0.5 bg-[#ef4444]/18"
                style={{ top: `${Math.round(62 - combinedGlitch * 20)}%` }}
              />
            </div>
          )}

          {/* Subtle Rolling VHS Tracking Band (disabled when Reduced Motion is active) */}
          {!reducedMotion && (
            <div className="vhs-tracking-line absolute left-0 right-0 h-8 bg-gradient-to-b from-transparent via-white/[0.025] to-transparent" />
          )}

          {/* Restrained Scanlines (never hides 3D materials or road readability) */}
          <div className="vhs-scanlines absolute inset-0 opacity-40" />

          {/* Soft Lens Corner Vignette */}
          <div className="vhs-vignette absolute inset-0 opacity-60" />
        </div>
      )}
    </div>
  );
};
