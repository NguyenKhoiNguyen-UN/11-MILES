import React, { useEffect, useState } from 'react';
import {
  BINDABLE_ACTION_ORDER,
  DEFAULT_KEY_BINDINGS,
  formatKeyCodeLabel,
  remapKeyBinding,
  type BindableAction,
  type KeyBindingMap,
} from '../core/keybindings';
import { getUiCopy, type AppLanguage } from '../core/localization';

interface ControlsModalProps {
  open: boolean;
  language: AppLanguage;
  keyBindings: KeyBindingMap;
  onUpdateBindings: (next: KeyBindingMap) => void;
  onClose: () => void;
}

const DRIVING_ACTIONS: BindableAction[] = [
  'accelerate',
  'brake',
  'steerLeft',
  'steerRight',
  'handbrake',
  'interact',
];

const CABIN_ACTIONS: BindableAction[] = [
  'headlights',
  'highBeams',
  'heater',
  'radio',
  'wipers',
  'doorsLocked',
  'shiftUp',
  'shiftDown',
];

const GENERAL_ACTIONS: BindableAction[] = ['inventory', 'pause', 'mute', 'skipCinematic'];

export const ControlsModal: React.FC<ControlsModalProps> = ({
  open,
  language,
  keyBindings,
  onUpdateBindings,
  onClose,
}) => {
  const copy = getUiCopy(language);
  const [capturingAction, setCapturingAction] = useState<BindableAction | null>(null);
  const [conflictMsg, setConflictMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      setCapturingAction(null);
      setConflictMsg(null);
      return;
    }

    const onKeyDown = (e: KeyboardEvent) => {
      if (capturingAction) {
        e.preventDefault();
        e.stopPropagation();
        if (e.code === 'Escape') {
          setCapturingAction(null);
          setConflictMsg(null);
          return;
        }
        const check = remapKeyBinding(keyBindings, capturingAction, e.code, {
          swapOnConflict: false,
        });
        if (check.conflictWith) {
          const otherLabel = copy.controls.actions[check.conflictWith];
          setConflictMsg(copy.controls.conflictWarning(otherLabel));
          return;
        }
        onUpdateBindings(check.bindings);
        setCapturingAction(null);
        setConflictMsg(null);
        return;
      }

      if (e.code === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };

    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [open, capturingAction, keyBindings, copy, onUpdateBindings, onClose]);

  if (!open) return null;

  const renderGroup = (title: string, actions: BindableAction[]) => (
    <div className="space-y-1.5">
      <h3 className="text-[11px] font-bold tracking-[0.2em] text-amber-200/75 border-b border-stone-800 pb-1">
        {title}
      </h3>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        {actions.map((action) => {
          const isCapturing = capturingAction === action;
          return (
            <div
              key={action}
              className="flex items-center justify-between gap-2 rounded-sm border border-stone-800/90 bg-stone-950/75 px-3 py-2"
            >
              <span className="text-xs text-stone-200">{copy.controls.actions[action]}</span>
              <button
                type="button"
                onClick={() => {
                  setConflictMsg(null);
                  setCapturingAction(isCapturing ? null : action);
                }}
                className={`min-w-[84px] rounded-sm border px-2.5 py-1 text-[11px] font-mono tracking-wider transition focus:outline-none focus:ring-2 focus:ring-amber-400 ${
                  isCapturing
                    ? 'border-amber-400 bg-amber-500/20 text-amber-200 animate-pulse'
                    : 'border-stone-700 bg-stone-900 text-stone-100 hover:border-amber-500/70 hover:text-amber-200'
                }`}
                aria-label={`${copy.controls.actions[action]}: ${formatKeyCodeLabel(keyBindings[action])}`}
              >
                {isCapturing ? copy.controls.pressAnyKey : formatKeyCodeLabel(keyBindings[action])}
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );

  const isDefault = BINDABLE_ACTION_ORDER.every(
    (act) => keyBindings[act] === DEFAULT_KEY_BINDINGS[act],
  );

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 px-4 py-6 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label={copy.controls.title}
    >
      <div className="flex max-h-[88vh] w-full max-w-2xl flex-col rounded-sm border border-stone-700/80 bg-[#0d1112]/95 font-mono text-stone-100 shadow-2xl">
        <div className="flex items-start justify-between gap-4 border-b border-stone-800 px-5 py-4">
          <div>
            <h2 className="text-base font-bold tracking-[0.22em] text-stone-100">
              {copy.controls.title}
            </h2>
            <p className="mt-1 text-[11px] text-stone-400">{copy.controls.subtitle}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-sm border border-stone-700 bg-stone-900 px-3 py-1.5 text-xs text-stone-200 hover:border-stone-500 focus:outline-none focus:ring-2 focus:ring-amber-400"
          >
            {copy.controls.close}
          </button>
        </div>

        <div className="flex-1 space-y-5 overflow-y-auto px-5 py-4">
          {conflictMsg && (
            <div
              role="alert"
              className="rounded-sm border border-red-700/80 bg-red-950/60 px-3 py-2 text-xs text-red-200"
            >
              {conflictMsg}
            </div>
          )}

          {renderGroup(copy.controls.categories.driving, DRIVING_ACTIONS)}
          {renderGroup(copy.controls.categories.cabin, CABIN_ACTIONS)}
          {renderGroup(copy.controls.categories.general, GENERAL_ACTIONS)}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-stone-800 px-5 py-3">
          <button
            type="button"
            disabled={isDefault}
            onClick={() => {
              setCapturingAction(null);
              setConflictMsg(null);
              onUpdateBindings({ ...DEFAULT_KEY_BINDINGS });
            }}
            className="rounded-sm border border-stone-700 bg-stone-900 px-3.5 py-2 text-xs text-stone-200 hover:border-amber-500/70 disabled:opacity-40 focus:outline-none focus:ring-2 focus:ring-amber-400"
          >
            {copy.controls.restoreDefaults}
          </button>

          <button
            type="button"
            onClick={onClose}
            className="rounded-sm border border-amber-500/60 bg-amber-950/40 px-4 py-2 text-xs font-bold tracking-[0.18em] text-amber-100 hover:bg-amber-900/50 focus:outline-none focus:ring-2 focus:ring-amber-400"
          >
            {copy.controls.close}
          </button>
        </div>
      </div>
    </div>
  );
};
