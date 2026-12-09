import React, { useEffect, useState } from 'react';
import { getUiCopy, type AppLanguage } from '../core/localization';
import type { HudSnapshot } from '../game/types';

interface StatusModalsProps {
  hud: HudSnapshot;
  language: AppLanguage;
  pauseReason?: string | null;
  canRecoverVehicle: boolean;
  recoveryFeedback?: string | null;
  onResume: () => void;
  onOpenControls: () => void;
  onOpenSettings: () => void;
  onRecoverVehicle: () => void;
  onRestart: () => void;
  onReturnTitle: () => void;
}

function formatDuration(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export const StatusModals: React.FC<StatusModalsProps> = ({
  hud,
  language,
  pauseReason = null,
  canRecoverVehicle,
  recoveryFeedback = null,
  onResume,
  onOpenControls,
  onOpenSettings,
  onRecoverVehicle,
  onRestart,
  onReturnTitle,
}) => {
  const copy = getUiCopy(language);
  const [confirmMode, setConfirmMode] = useState<'none' | 'restart' | 'menu'>('none');

  useEffect(() => {
    if (hud.phase !== 'paused') {
      setConfirmMode('none');
    }
  }, [hud.phase]);

  if (hud.phase === 'paused') {
    const reasonText =
      pauseReason === 'visibility'
        ? copy.pause.reasonVisibility
        : pauseReason === 'blur'
          ? copy.pause.reasonBlur
          : copy.pause.reasonUser;

    return (
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="pause-heading"
        className="fixed inset-0 z-30 flex items-center justify-center bg-[#040507]/82 p-4 sm:p-6"
      >
        <div className="w-full max-w-md bg-[#0b0d11] border border-[#e5e2d9]/24 p-6 sm:p-7 shadow-2xl">
          <div className="font-vhs text-lg tracking-[0.16em] text-[#c7c2b6] mb-1">
            PAUSE || · TAPE 11-M
          </div>
          <h2 id="pause-heading" className="font-display text-3xl tracking-wider text-[#f2efe6]">
            {copy.pause.title}
          </h2>
          <p className="mt-1 mb-4 font-mono-hud text-[11px] text-[#9a9488]">{reasonText}</p>

          {/* Grounded diegetic trip stats — ZERO arcade sanity/fear meter */}
          <div className="grid grid-cols-2 gap-3 mb-5 py-3 border-y border-[#e5e2d9]/14 font-mono-hud">
            <div>
              <div className="text-[11px] text-[#8f8a7d]">{copy.ending.distanceLabel}</div>
              <div className="text-lg font-bold text-[#f0ede4]">
                {hud.milesDecimal.toFixed(2)} MI
              </div>
            </div>
            <div>
              <div className="text-[11px] text-[#8f8a7d]">{copy.ending.durationLabel}</div>
              <div className="text-lg font-bold text-[#f0ede4]">
                {formatDuration(hud.elapsedTime)}
              </div>
            </div>
          </div>

          {recoveryFeedback && (
            <div
              role="status"
              className="mb-4 border border-[#4f9c7f]/60 bg-[#142d24] px-3 py-2 font-mono-hud text-xs text-[#dff5ec]"
            >
              {recoveryFeedback}
            </div>
          )}

          {confirmMode !== 'none' ? (
            <div className="space-y-4 border border-[#d49a45]/45 bg-[#121418] p-4 font-mono-hud">
              <div className="text-sm font-bold tracking-wider text-[#f3dca8]">
                {confirmMode === 'restart'
                  ? copy.pause.confirmRestartTitle
                  : copy.pause.confirmMenuTitle}
              </div>
              <p className="text-xs leading-relaxed text-[#cfc9bb]">
                {confirmMode === 'restart'
                  ? copy.pause.confirmRestartBody
                  : copy.pause.confirmMenuBody}
              </p>
              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  data-testid="pause-confirm-yes"
                  onClick={() => {
                    const action = confirmMode;
                    setConfirmMode('none');
                    if (action === 'restart') onRestart();
                    else onReturnTitle();
                  }}
                  className="flex-1 py-2.5 bg-[#b91c1c] hover:bg-[#dc2626] text-[#f8f6f0] text-xs font-bold tracking-[0.14em] cursor-pointer focus:outline-none focus:ring-2 focus:ring-amber-400"
                >
                  {copy.pause.confirmYes}
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmMode('none')}
                  className="flex-1 py-2.5 bg-[#1b2028] hover:bg-[#252c36] border border-[#e5e2d9]/20 text-[#e5e2d9] text-xs cursor-pointer focus:outline-none focus:ring-2 focus:ring-amber-400"
                >
                  {copy.pause.confirmCancel}
                </button>
              </div>
            </div>
          ) : (
            <div className="flex flex-col gap-2">
              <button
                type="button"
                onClick={onResume}
                className="w-full py-3 bg-[#b91c1c] hover:bg-[#dc2626] text-[#f8f6f0] font-display text-base tracking-[0.14em] uppercase transition-colors cursor-pointer focus:outline-none focus:ring-2 focus:ring-amber-400"
              >
                {copy.pause.resume}
              </button>

              <button
                type="button"
                onClick={onOpenSettings}
                className="w-full py-2.5 bg-[#15181e] hover:bg-[#1e232b] border border-[#e5e2d9]/20 text-[#e5e2d9] text-xs font-mono-hud tracking-[0.12em] uppercase transition-colors cursor-pointer focus:outline-none focus:ring-2 focus:ring-amber-400"
              >
                {copy.pause.settings}
              </button>

              <button
                type="button"
                onClick={onOpenControls}
                className="w-full py-2.5 bg-[#15181e] hover:bg-[#1e232b] border border-[#e5e2d9]/20 text-[#e5e2d9] text-xs font-mono-hud tracking-[0.12em] uppercase transition-colors cursor-pointer focus:outline-none focus:ring-2 focus:ring-amber-400"
              >
                {copy.pause.controls}
              </button>

              {canRecoverVehicle && (
                <button
                  type="button"
                  data-testid="pause-recover-vehicle"
                  onClick={onRecoverVehicle}
                  className="w-full py-2.5 bg-[#182621] hover:bg-[#20352d] border border-[#4f9c7f]/55 text-[#d7f0e6] text-xs font-mono-hud tracking-[0.12em] uppercase transition-colors cursor-pointer focus:outline-none focus:ring-2 focus:ring-amber-400"
                >
                  {copy.pause.recoverVehicle}
                </button>
              )}

              <button
                type="button"
                onClick={() => setConfirmMode('restart')}
                className="w-full py-2.5 bg-[#15181e] hover:bg-[#23191b] border border-[#e5e2d9]/20 text-[#e5d4d0] text-xs font-mono-hud tracking-[0.12em] uppercase transition-colors cursor-pointer focus:outline-none focus:ring-2 focus:ring-amber-400"
              >
                {copy.pause.restartStory}
              </button>

              <button
                type="button"
                onClick={() => setConfirmMode('menu')}
                className="w-full py-2 text-[#a8a395] hover:text-[#f0ede4] text-xs font-mono-hud tracking-[0.12em] uppercase transition-colors cursor-pointer focus:outline-none focus:ring-2 focus:ring-amber-400"
              >
                {copy.pause.mainMenu}
              </button>
            </div>
          )}
        </div>
      </div>
    );
  }

  if (hud.phase === 'gameover') {
    return (
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="gameover-heading"
        className="fixed inset-0 z-30 flex items-center justify-center bg-[#060203]/88 p-6"
      >
        <div className="w-full max-w-lg bg-[#0d0708] border border-[#dc2626]/45 p-7 shadow-2xl">
          <div className="font-vhs text-xl tracking-[0.18em] text-[#ef4444] mb-1">
            NO SIGNAL · TAPE STOPPED
          </div>
          <h2
            id="gameover-heading"
            className="font-display text-3xl sm:text-4xl tracking-wider text-[#f5ecea] mb-3"
          >
            {copy.ending.failedTitle}
          </h2>

          <p className="text-sm leading-relaxed text-[#d6bdb8] mb-6">
            {hud.defeatReason || copy.ending.failedDefaultReason}
          </p>

          <div className="grid grid-cols-2 gap-3 mb-7 py-3.5 border-y border-[#dc2626]/25 font-mono-hud">
            <div>
              <div className="text-[11px] text-[#a68682]">{copy.ending.distanceLabel}</div>
              <div className="text-xl font-bold text-[#f5ecea]">
                {hud.milesDecimal.toFixed(2)} MI
              </div>
            </div>
            <div>
              <div className="text-[11px] text-[#a68682]">{copy.ending.durationLabel}</div>
              <div className="text-xl font-bold text-[#f5ecea]">
                {formatDuration(hud.elapsedTime)}
              </div>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row gap-3">
            <button
              type="button"
              data-start="true"
              onClick={onRestart}
              className="flex-1 py-3 bg-[#b91c1c] hover:bg-[#dc2626] text-[#f8f6f0] font-display text-base tracking-[0.14em] uppercase transition-colors cursor-pointer focus:outline-none focus:ring-2 focus:ring-amber-400"
            >
              {copy.ending.retryStory}
            </button>
            <button
              type="button"
              onClick={onReturnTitle}
              className="px-5 py-3 bg-[#181214] hover:bg-[#241b1e] border border-[#e5e2d9]/20 text-[#d8d4c8] text-sm font-mono-hud transition-colors cursor-pointer focus:outline-none focus:ring-2 focus:ring-amber-400"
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
