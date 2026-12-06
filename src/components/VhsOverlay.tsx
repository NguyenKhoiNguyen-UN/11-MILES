import React from 'react';

interface VhsOverlayProps {
  glitch: number;
  sanity: number;
  eyesClosed: boolean;
  redLightProximity: number;
  isPlaying: boolean;
  vhsEnabled: boolean;
  vhsIntensity: number;
}

export const VhsOverlay: React.FC<VhsOverlayProps> = ({
  glitch,
  sanity,
  eyesClosed,
  redLightProximity,
  isPlaying,
  vhsEnabled,
  vhsIntensity,
}) => {
  const lowSanityAlpha = isPlaying && sanity < 40 ? ((40 - sanity) / 40) * 0.52 : 0;
  const redGlareAlpha =
    isPlaying && !eyesClosed && redLightProximity > 0.15
      ? Math.min(0.65, (redLightProximity - 0.15) * 0.85)
      : 0;
  const clampedIntensity = Math.max(0, Math.min(1, vhsIntensity));
  const glitchActive = vhsEnabled && glitch > 0.28 && clampedIntensity > 0.05;

  return (
    <div
      className="pointer-events-none fixed inset-0 z-10 overflow-hidden"
      aria-hidden="true"
    >
      {/* Vision-Obscured Automatic Control Sequence (Driving Input Disabled) */}
      <div
        className="absolute inset-0 bg-[#030304] transition-opacity duration-150 flex items-center justify-center"
        style={{ opacity: eyesClosed && isPlaying ? 0.96 : 0 }}
      >
        {eyesClosed && isPlaying && (
          <div className="text-center px-6">
            <p className="font-vhs text-2xl md:text-3xl tracking-[0.22em] text-[#c7c2b6]/85 vhs-text-shadow">
              TẦM NHÌN BỊ CHE PHỦ · ĐANG TỰ ĐỘNG GIỮ LÁI
            </p>
            <p className="font-mono-hud text-xs text-[#8f8a7d] mt-2">
              Điều khiển lái tạm khóa tự động · Thả phím [C] để mở mắt lại
            </p>
          </div>
        )}
      </div>

      {/* Mile 11 Red Light Glare when eyes are open */}
      {redGlareAlpha > 0 && (
        <div
          className="absolute inset-0"
          style={{
            background: `radial-gradient(circle at 50% 44%, rgba(220, 20, 36, ${redGlareAlpha}) 0%, rgba(90, 4, 12, ${redGlareAlpha * 0.7}) 48%, rgba(0,0,0,0) 85%)`,
          }}
        />
      )}

      {/* Low Sanity Crimson Edge Vignette */}
      {lowSanityAlpha > 0 && (
        <div
          className="absolute inset-0"
          style={{
            boxShadow: `inset 0 0 110px rgba(165, 16, 24, ${lowSanityAlpha})`,
          }}
        />
      )}

      {/* Restrained Analog VHS Film Layer (Toggleable ON/OFF in Settings) */}
      {vhsEnabled && clampedIntensity > 0.01 && (
        <div
          className="absolute inset-0"
          style={{ opacity: 0.3 + clampedIntensity * 0.7 }}
        >
          {glitchActive && (
            <div className="absolute inset-0 vhs-glitch-burst">
              <div
                className="absolute left-0 right-0 h-2.5 bg-[#e2e8f0]/15"
                style={{ top: `${Math.round(22 + glitch * 35)}%` }}
              />
              <div
                className="absolute left-0 right-0 h-1 bg-[#ef4444]/22"
                style={{ top: `${Math.round(64 - glitch * 25)}%` }}
              />
            </div>
          )}

          {/* Subtle Rolling VHS Tracking Band */}
          <div className="vhs-tracking-line absolute left-0 right-0 h-8 bg-gradient-to-b from-transparent via-white/[0.03] to-transparent" />

          {/* Restrained Scanlines (never hides 3D materials) */}
          <div className="vhs-scanlines absolute inset-0 opacity-45" />

          {/* Soft Lens Corner Vignette */}
          <div className="vhs-vignette absolute inset-0 opacity-65" />
        </div>
      )}
    </div>
  );
};
