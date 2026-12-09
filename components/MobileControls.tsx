import React, { useEffect, useRef, useState } from 'react';
import type { VirtualDrivingPatch } from '../core/inputRouter';
import { getUiCopy, type AppLanguage } from '../core/localization';
import type { GameStateId } from '../core/schemas';

export interface MobileControlsProps {
  gameState: GameStateId;
  paused: boolean;
  dialogOpen: boolean;
  language: AppLanguage;
  onVirtualDrivingChange: (patch: VirtualDrivingPatch) => void;
  onVirtualLookDelta: (dx: number, dy: number) => void;
  onInteract: () => void;
  onToggleHeadlights: () => void;
}

/**
 * Responsive touch controls shown only on coarse-pointer / narrow touch viewports during
 * active preparation or driving. Uses dedicated pointer capture and `touch-action: none`
 * so steering, gas/brake, and look drag work simultaneously without colliding.
 */
export const MobileControls: React.FC<MobileControlsProps> = ({
  gameState,
  paused,
  dialogOpen,
  language,
  onVirtualDrivingChange,
  onVirtualLookDelta,
  onInteract,
  onToggleHeadlights,
}) => {
  const [isTouchViewport, setIsTouchViewport] = useState(false);
  const lookPointerIdRef = useRef<number | null>(null);
  const lastLookPosRef = useRef<{ x: number; y: number } | null>(null);
  const copy = getUiCopy(language);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const check = () => {
      const coarse =
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(pointer: coarse)').matches;
      const narrowTouch = 'ontouchstart' in window && window.innerWidth <= 1024;
      setIsTouchViewport(Boolean(coarse || narrowTouch));
    };
    check();
    window.addEventListener('resize', check);
    return () => window.removeEventListener('resize', check);
  }, []);

  const isWalking = gameState === 'PREPARATION_HOME' || gameState === 'PREPARATION_STATION';
  const isDriving =
    gameState === 'DEPARTURE' || gameState === 'JOURNEY' || gameState === 'FINAL_STRETCH';
  const visible = isTouchViewport && !paused && !dialogOpen && (isWalking || isDriving);

  useEffect(() => {
    if (!visible) {
      onVirtualDrivingChange({
        accelerate: false,
        brake: false,
        steerLeft: false,
        steerRight: false,
        handbrake: false,
      });
    }
  }, [visible, onVirtualDrivingChange]);

  if (!visible) return null;

  const bindHoldButton = (field: keyof VirtualDrivingPatch) => ({
    onPointerDown: (e: React.PointerEvent<HTMLButtonElement>) => {
      e.preventDefault();
      e.currentTarget.setPointerCapture?.(e.pointerId);
      onVirtualDrivingChange({ [field]: true });
    },
    onPointerUp: (e: React.PointerEvent<HTMLButtonElement>) => {
      e.preventDefault();
      onVirtualDrivingChange({ [field]: false });
    },
    onPointerCancel: () => {
      onVirtualDrivingChange({ [field]: false });
    },
    onLostPointerCapture: () => {
      onVirtualDrivingChange({ [field]: false });
    },
  });

  return (
    <div
      className="pointer-events-none fixed inset-0 z-20 flex flex-col justify-end select-none"
      style={{ touchAction: 'none' }}
    >
      {/* Dedicated look drag zone in upper-middle band so it never blocks bottom buttons */}
      <div
        className="pointer-events-auto mx-auto mb-auto mt-16 h-36 w-3/5 max-w-md rounded-sm border border-transparent"
        style={{ touchAction: 'none' }}
        onPointerDown={(e) => {
          if (lookPointerIdRef.current !== null) return;
          lookPointerIdRef.current = e.pointerId;
          lastLookPosRef.current = { x: e.clientX, y: e.clientY };
          e.currentTarget.setPointerCapture?.(e.pointerId);
        }}
        onPointerMove={(e) => {
          if (lookPointerIdRef.current !== e.pointerId || !lastLookPosRef.current) return;
          const dx = e.clientX - lastLookPosRef.current.x;
          const dy = e.clientY - lastLookPosRef.current.y;
          lastLookPosRef.current = { x: e.clientX, y: e.clientY };
          onVirtualLookDelta(dx * 1.35, dy * 1.35);
        }}
        onPointerUp={(e) => {
          if (lookPointerIdRef.current === e.pointerId) {
            lookPointerIdRef.current = null;
            lastLookPosRef.current = null;
          }
        }}
        onPointerCancel={() => {
          lookPointerIdRef.current = null;
          lastLookPosRef.current = null;
        }}
        aria-label={copy.mobile.lookPadHint}
      />

      {/* Bottom steering + pedal controls (>=48px touch targets) */}
      <div className="flex items-end justify-between px-4 pb-5 sm:px-6">
        <div className="pointer-events-auto flex items-center gap-2.5">
          <button
            type="button"
            className="flex h-14 w-14 items-center justify-center rounded-sm border border-stone-600/80 bg-black/65 font-mono text-xs font-bold text-stone-100 active:border-amber-400 active:bg-amber-950/70"
            style={{ touchAction: 'none' }}
            {...bindHoldButton('steerLeft')}
          >
            {copy.mobile.steerLeft}
          </button>
          <button
            type="button"
            className="flex h-14 w-14 items-center justify-center rounded-sm border border-stone-600/80 bg-black/65 font-mono text-xs font-bold text-stone-100 active:border-amber-400 active:bg-amber-950/70"
            style={{ touchAction: 'none' }}
            {...bindHoldButton('steerRight')}
          >
            {copy.mobile.steerRight}
          </button>
        </div>

        <div className="pointer-events-auto flex items-center gap-2.5">
          {isWalking ? (
            <button
              type="button"
              onClick={onInteract}
              className="flex h-12 px-4 items-center justify-center rounded-sm border border-amber-400/80 bg-amber-950/70 font-mono text-xs font-bold text-amber-100 active:bg-amber-900"
            >
              {copy.mobile.interact}
            </button>
          ) : (
            <button
              type="button"
              onClick={onToggleHeadlights}
              className="flex h-12 w-12 items-center justify-center rounded-sm border border-stone-600/80 bg-black/65 font-mono text-[11px] font-bold text-amber-200 active:border-amber-400"
            >
              {copy.mobile.lights}
            </button>
          )}
          <button
            type="button"
            className="flex h-14 w-14 items-center justify-center rounded-sm border border-red-800/80 bg-black/65 font-mono text-xs font-bold text-red-200 active:bg-red-950/80"
            style={{ touchAction: 'none' }}
            {...bindHoldButton('brake')}
          >
            {copy.mobile.brake}
          </button>
          <button
            type="button"
            className="flex h-14 w-16 items-center justify-center rounded-sm border border-emerald-700/80 bg-black/65 font-mono text-xs font-bold text-emerald-200 active:bg-emerald-950/80"
            style={{ touchAction: 'none' }}
            {...bindHoldButton('accelerate')}
          >
            {copy.mobile.gas}
          </button>
        </div>
      </div>
    </div>
  );
};
