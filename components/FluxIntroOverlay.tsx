import React, { useEffect, useRef, useState } from 'react';

export interface FluxIntroOverlayProps {
  /** Whether the intro video should attempt to play on startup */
  active: boolean;
  /** Optional override src for testing; defaults to relative-base `assets/flux-intro.mp4` */
  videoSrc?: string;
  /** Called immediately when video ends, errors, or is unavailable so startup is NEVER blocked */
  onComplete: (reason: 'ended' | 'missing_or_error' | 'bypassed') => void;
}

/**
 * Resolves a static public asset path safely under both root `/` and GitHub Pages subpaths.
 */
export function resolvePublicAssetPath(relativePath: string, baseUrl = './'): string {
  const cleanRel = relativePath.replace(/^\/+/, '');
  if (!baseUrl || baseUrl === '/' || baseUrl === './') {
    return `./${cleanRel}`;
  }
  const cleanBase = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
  return `${cleanBase}${cleanRel}`;
}

/**
 * Non-blocking Flux Studio Intro Video Overlay (Phase 08 §2).
 *
 * Rules strictly honored:
 * - Plays `public/assets/flux-intro.mp4` ONLY if the real file exists and loads.
 * - NEVER fabricates a fake Flux Studio logo or synthetic video when the file is missing.
 * - No visible playback controls, no skip button, no click-to-start overlay.
 * - Automatically falls back to muted autoplay if browser blocks audible autoplay.
 * - Fails open cleanly on missing/errored video so startup NEVER hangs.
 */
export const FluxIntroOverlay: React.FC<FluxIntroOverlayProps> = ({
  active,
  videoSrc,
  onComplete,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const completedRef = useRef(false);
  const [readyToShow, setReadyToShow] = useState(false);

  const finishOnce = (reason: 'ended' | 'missing_or_error' | 'bypassed') => {
    if (completedRef.current) return;
    completedRef.current = true;
    onComplete(reason);
  };

  useEffect(() => {
    if (!active) return;
    completedRef.current = false;

    const src =
      videoSrc ??
      resolvePublicAssetPath(
        'assets/flux-intro.mp4',
        typeof import.meta !== 'undefined' && import.meta.env?.BASE_URL
          ? import.meta.env.BASE_URL
          : './',
      );

    // Safety fail-open timeout if video metadata never resolves (e.g. missing 404 HTML fallback)
    const safetyTimer = window.setTimeout(() => {
      if (!readyToShow) {
        finishOnce('missing_or_error');
      }
    }, 2400);

    const video = videoRef.current;
    if (!video) {
      window.clearTimeout(safetyTimer);
      finishOnce('missing_or_error');
      return;
    }

    video.src = src;
    video.load();

    return () => {
      window.clearTimeout(safetyTimer);
    };
  }, [active, videoSrc]);

  if (!active) return null;

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black"
      style={{ opacity: readyToShow ? 1 : 0, pointerEvents: readyToShow ? 'auto' : 'none' }}
      data-testid="flux-intro-overlay"
    >
      <video
        ref={videoRef}
        className="h-full w-full object-cover"
        playsInline
        preload="auto"
        controls={false}
        onCanPlay={() => {
          const v = videoRef.current;
          if (!v || completedRef.current) return;
          setReadyToShow(true);
          const attempt = v.play();
          if (attempt && typeof attempt.catch === 'function') {
            attempt.catch(() => {
              // Browser blocked audible autoplay — retry muted cleanly without blocking startup
              if (!v || completedRef.current) return;
              v.muted = true;
              const mutedAttempt = v.play();
              if (mutedAttempt && typeof mutedAttempt.catch === 'function') {
                mutedAttempt.catch(() => finishOnce('missing_or_error'));
              }
            });
          }
        }}
        onEnded={() => finishOnce('ended')}
        onError={() => finishOnce('missing_or_error')}
        onAbort={() => finishOnce('missing_or_error')}
      />
    </div>
  );
};
