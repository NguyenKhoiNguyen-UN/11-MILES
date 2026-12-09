import React from 'react';
import { getUiCopy, type AppLanguage, type SubtitleSize } from '../core/localization';
import type { GameStateId } from '../core/schemas';
import {
  CREDITS_SECTIONS,
  getEpilogueSubtitle,
  type EndingDirectorSnapshot,
} from '../story/endingDirector';

export interface EndingOverlayProps {
  gameState: GameStateId;
  ending: EndingDirectorSnapshot;
  language: AppLanguage;
  subtitlesEnabled: boolean;
  subtitleSize: SubtitleSize;
  highContrastPrompts: boolean;
  reducedMotion: boolean;
  tripMeters: number;
  fuelRemainingL: number;
  elapsedActiveS: number;
  worldSeed: string;
  onSkipStage: () => void;
  onReplayStory: () => void;
  onOpenCredits: () => void;
  onReturnToMenu: () => void;
}

function formatDuration(seconds: number): string {
  const safe = Math.max(0, Math.round(seconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

function getSubtitleClass(size: SubtitleSize, highContrast: boolean): string {
  const sizeCls =
    size === 'large'
      ? 'text-base sm:text-lg leading-relaxed'
      : size === 'small'
        ? 'text-xs sm:text-sm leading-normal'
        : 'text-sm sm:text-base leading-relaxed';
  const contrastCls = highContrast
    ? 'border-amber-300 bg-black text-white shadow-2xl'
    : 'border-stone-700/70 bg-black/80 text-stone-100';
  return `${sizeCls} ${contrastCls}`;
}

export const EndingOverlay: React.FC<EndingOverlayProps> = ({
  gameState,
  ending,
  language,
  subtitlesEnabled,
  subtitleSize,
  highContrastPrompts,
  reducedMotion,
  tripMeters,
  fuelRemainingL,
  elapsedActiveS,
  worldSeed,
  onSkipStage,
  onReplayStory,
  onOpenCredits,
  onReturnToMenu,
}) => {
  const copy = getUiCopy(language);

  if (gameState === 'ENDING' || gameState === 'EPILOGUE') {
    const evalState = ending.evaluation;
    const subtitle = getEpilogueSubtitle(evalState, language);
    const badge =
      gameState === 'ENDING' ? copy.ending.finalDestinationBadge : copy.ending.epilogueBadge;

    return (
      <div className="pointer-events-none fixed inset-0 z-30 flex flex-col justify-between font-mono">
        {/* Smooth cinematic fade-to-black curtain */}
        <div
          className="fixed inset-0 bg-black transition-opacity duration-300"
          style={{ opacity: Math.max(0, Math.min(1, evalState.fadeBlackAlpha)) }}
        />

        {/* Top 2.35:1 letterbox bar */}
        <div className="relative z-10 flex h-12 sm:h-16 w-full items-center justify-between bg-black/95 px-5 sm:px-8 border-b border-stone-900">
          <span className="text-[10px] sm:text-xs tracking-[0.26em] text-amber-200/80 uppercase">
            {badge}
          </span>
          <button
            type="button"
            onClick={onSkipStage}
            className="pointer-events-auto rounded-sm border border-stone-700/90 bg-stone-950/90 px-3 py-1.5 text-[11px] tracking-[0.16em] text-stone-200 hover:border-amber-400 hover:text-amber-100 focus:outline-none focus:ring-2 focus:ring-amber-400"
          >
            {copy.ending.skipToCredits}
          </button>
        </div>

        {/* Bottom 2.35:1 letterbox bar + accessible subtitles */}
        <div className="relative z-10 flex flex-col items-center">
          {subtitlesEnabled && subtitle && (
            <div className="mb-4 max-w-2xl px-4 text-center">
              <p
                className={`rounded-sm border px-4 py-2.5 font-sans ${getSubtitleClass(
                  subtitleSize,
                  highContrastPrompts,
                )}`}
              >
                {subtitle}
              </p>
            </div>
          )}

          <div className="flex h-12 sm:h-16 w-full items-center justify-between bg-black/95 px-5 sm:px-8 border-t border-stone-900">
            <div className="flex items-center gap-3 text-[10px] tracking-[0.2em] text-stone-500">
              <span>OCTOBER 2013</span>
              <span>·</span>
              <span>DANIEL MILLER</span>
            </div>
            <div className="h-1 w-28 sm:w-44 overflow-hidden rounded-full bg-stone-900">
              <div
                className={`h-full bg-amber-300/70 ${reducedMotion ? '' : 'transition-all duration-150'}`}
                style={{ width: `${Math.round(evalState.progress * 100)}%` }}
              />
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (gameState === 'CREDITS') {
    return (
      <div className="fixed inset-0 z-40 flex flex-col items-center justify-between bg-[#060809]/96 px-4 py-8 font-mono text-stone-100 overflow-y-auto">
        <div className="w-full max-w-2xl text-center">
          <p className="text-[11px] tracking-[0.35em] text-amber-300/75 uppercase">FLUX STUDIO</p>
          <h1 className="mt-2 text-3xl sm:text-4xl font-bold tracking-[0.3em] text-stone-100">
            {copy.ending.creditsTitle}
          </h1>
          <p className="mt-1.5 text-xs tracking-[0.18em] text-stone-400">
            {copy.ending.creditsSubtitle}
          </p>
        </div>

        <div className="my-6 w-full max-w-2xl space-y-5">
          {CREDITS_SECTIONS.map((section) => (
            <section
              key={section.id}
              className="rounded-sm border border-stone-800/80 bg-stone-950/70 px-5 py-4"
            >
              <h2 className="text-[11px] font-bold tracking-[0.24em] text-amber-200/80 border-b border-stone-800/80 pb-1.5">
                {language === 'en' ? section.headingEn : section.headingVi}
              </h2>
              <div className="mt-3 space-y-2.5">
                {section.entries.map((entry, idx) => (
                  <div key={`${section.id}_${idx}`} className="text-left">
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <span className="text-xs text-stone-400">
                        {language === 'en' ? entry.roleEn : entry.roleVi}
                      </span>
                      <span className="text-xs sm:text-sm font-semibold text-stone-100">
                        {entry.name}
                      </span>
                    </div>
                    {(entry.noteEn || entry.noteVi) && (
                      <p className="mt-1 text-[11px] text-stone-400/90 leading-relaxed">
                        {language === 'en' ? entry.noteEn : entry.noteVi}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            </section>
          ))}
        </div>

        <div className="flex flex-wrap items-center justify-center gap-3 pb-2">
          {ending.completionCommitted ? (
            <button
              type="button"
              onClick={onSkipStage}
              className="rounded-sm border border-amber-400/70 bg-amber-950/50 px-5 py-2.5 text-xs font-bold tracking-[0.2em] text-amber-100 hover:bg-amber-900/50 focus:outline-none focus:ring-2 focus:ring-amber-400"
            >
              {copy.ending.skipToResults}
            </button>
          ) : null}
          <button
            type="button"
            onClick={onReturnToMenu}
            className="rounded-sm border border-stone-700 bg-stone-900 px-5 py-2.5 text-xs tracking-[0.18em] text-stone-200 hover:border-stone-500 focus:outline-none focus:ring-2 focus:ring-amber-400"
          >
            {copy.ending.returnToMenu}
          </button>
        </div>
      </div>
    );
  }

  if (gameState === 'RESULTS') {
    const milesTraveled = (Math.max(0, tripMeters) / 1609.344).toFixed(2);
    return (
      <div className="fixed inset-0 z-40 flex items-center justify-center bg-[#070a0b]/92 px-4 py-6 font-mono text-stone-100 backdrop-blur-sm overflow-y-auto">
        <div className="w-full max-w-xl rounded-sm border border-stone-700/80 bg-[#0d1112]/95 p-6 sm:p-8 shadow-2xl">
          <p className="text-[11px] tracking-[0.28em] text-amber-300/80 uppercase">
            {copy.ending.resultsEyebrow}
          </p>
          <h1 className="mt-2 text-2xl sm:text-3xl font-bold tracking-[0.2em] text-stone-100">
            {copy.ending.resultsTitle}
          </h1>
          <p className="mt-2 text-xs sm:text-sm text-stone-300">{copy.ending.resultsSubtitle}</p>
          <p className="mt-4 rounded-sm border border-stone-800 bg-stone-950/75 px-4 py-3 font-sans text-xs sm:text-sm leading-relaxed text-stone-300">
            {copy.ending.resultsBody}
          </p>

          <div className="mt-5 grid grid-cols-2 gap-3 text-xs">
            <div className="rounded-sm border border-stone-800 bg-stone-950/60 p-3">
              <div className="text-[10px] tracking-[0.16em] text-stone-500">
                {copy.ending.distanceLabel}
              </div>
              <div className="mt-1 text-base font-bold text-stone-100">{milesTraveled} mi</div>
            </div>
            <div className="rounded-sm border border-stone-800 bg-stone-950/60 p-3">
              <div className="text-[10px] tracking-[0.16em] text-stone-500">
                {copy.ending.fuelRemainingLabel}
              </div>
              <div className="mt-1 text-base font-bold text-stone-100">
                {fuelRemainingL.toFixed(1)} L
              </div>
            </div>
            <div className="rounded-sm border border-stone-800 bg-stone-950/60 p-3">
              <div className="text-[10px] tracking-[0.16em] text-stone-500">
                {copy.ending.durationLabel}
              </div>
              <div className="mt-1 text-base font-bold text-stone-100">
                {formatDuration(elapsedActiveS)}
              </div>
            </div>
            <div className="rounded-sm border border-stone-800 bg-stone-950/60 p-3">
              <div className="text-[10px] tracking-[0.16em] text-stone-500">
                {copy.ending.seedLabel}
              </div>
              <div className="mt-1 truncate text-sm font-bold text-amber-200/90">{worldSeed}</div>
            </div>
          </div>

          <div className="mt-6 flex flex-col sm:flex-row gap-3">
            <button
              type="button"
              onClick={onReplayStory}
              className="flex-1 rounded-sm border border-amber-400/75 bg-amber-950/55 px-4 py-3 text-xs font-bold tracking-[0.2em] text-amber-100 hover:bg-amber-900/60 focus:outline-none focus:ring-2 focus:ring-amber-400"
            >
              {copy.ending.replayStory}
            </button>
            <button
              type="button"
              onClick={onOpenCredits}
              className="rounded-sm border border-stone-700 bg-stone-900 px-4 py-3 text-xs tracking-[0.16em] text-stone-200 hover:border-stone-500 focus:outline-none focus:ring-2 focus:ring-amber-400"
            >
              {copy.ending.viewCredits}
            </button>
            <button
              type="button"
              onClick={onReturnToMenu}
              className="rounded-sm border border-stone-700 bg-stone-900 px-4 py-3 text-xs tracking-[0.16em] text-stone-200 hover:border-stone-500 focus:outline-none focus:ring-2 focus:ring-amber-400"
            >
              {copy.ending.returnToMenu}
            </button>
          </div>
        </div>
      </div>
    );
  }

  return null;
};
