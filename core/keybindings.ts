export type BindableAction =
  | 'accelerate'
  | 'brake'
  | 'steerLeft'
  | 'steerRight'
  | 'handbrake'
  | 'interact'
  | 'headlights'
  | 'highBeams'
  | 'heater'
  | 'radio'
  | 'wipers'
  | 'doorsLocked'
  | 'shiftUp'
  | 'shiftDown'
  | 'inventory'
  | 'pause'
  | 'mute'
  | 'skipCinematic';

export type KeyBindingMap = Record<BindableAction, string>;

export const BINDABLE_ACTION_ORDER: readonly BindableAction[] = [
  'accelerate',
  'brake',
  'steerLeft',
  'steerRight',
  'handbrake',
  'interact',
  'headlights',
  'highBeams',
  'heater',
  'radio',
  'wipers',
  'doorsLocked',
  'shiftUp',
  'shiftDown',
  'inventory',
  'pause',
  'mute',
  'skipCinematic',
];

export const DEFAULT_KEY_BINDINGS: Readonly<KeyBindingMap> = Object.freeze({
  accelerate: 'KeyW',
  brake: 'KeyS',
  steerLeft: 'KeyA',
  steerRight: 'KeyD',
  handbrake: 'Space',
  interact: 'KeyE',
  headlights: 'KeyF',
  highBeams: 'KeyB',
  heater: 'KeyH',
  radio: 'KeyR',
  wipers: 'KeyX',
  doorsLocked: 'KeyL',
  shiftUp: 'ShiftLeft',
  shiftDown: 'ControlLeft',
  inventory: 'KeyI',
  pause: 'Escape',
  mute: 'KeyM',
  skipCinematic: 'Enter',
});

/**
 * Actions that can never overlap safely because they share an active input context.
 * Separate contexts (for example skipCinematic in cinematic vs driving actions) still
 * warn if the exact same key is bound so skipping never leaks into driving.
 */
export function detectKeyBindingConflict(
  bindings: KeyBindingMap,
  action: BindableAction,
  candidateCode: string,
): BindableAction | null {
  if (!candidateCode) return null;
  for (const existingAction of BINDABLE_ACTION_ORDER) {
    if (existingAction === action) continue;
    if (bindings[existingAction] === candidateCode) {
      return existingAction;
    }
  }
  return null;
}

export interface RemapResult {
  bindings: KeyBindingMap;
  conflictWith: BindableAction | null;
  changed: boolean;
}

/**
 * Remaps an action to a new key code. If a conflict exists, it rejects by default unless
 * `swapOnConflict` is true, in which case it swaps the two bindings cleanly without duplicates.
 */
export function remapKeyBinding(
  bindings: KeyBindingMap,
  action: BindableAction,
  newCode: string,
  options?: { swapOnConflict?: boolean },
): RemapResult {
  const sanitizedCode = typeof newCode === 'string' ? newCode.trim() : '';
  if (!sanitizedCode) {
    return { bindings: { ...bindings }, conflictWith: null, changed: false };
  }

  const conflict = detectKeyBindingConflict(bindings, action, sanitizedCode);
  if (conflict && !options?.swapOnConflict) {
    return {
      bindings: { ...bindings },
      conflictWith: conflict,
      changed: false,
    };
  }

  const next: KeyBindingMap = { ...bindings };
  const prevCode = bindings[action];
  next[action] = sanitizedCode;
  if (conflict && options?.swapOnConflict) {
    next[conflict] = prevCode;
  }

  return {
    bindings: next,
    conflictWith: conflict,
    changed: prevCode !== sanitizedCode,
  };
}

export function sanitizeKeyBindings(raw: unknown): KeyBindingMap {
  const src = (raw && typeof raw === 'object' ? raw : {}) as Partial<Record<BindableAction, unknown>>;
  const result: KeyBindingMap = { ...DEFAULT_KEY_BINDINGS };
  const used = new Set<string>();

  for (const action of BINDABLE_ACTION_ORDER) {
    const candidate = src[action];
    if (
      typeof candidate === 'string' &&
      candidate.trim().length > 0 &&
      candidate.length <= 24 &&
      !used.has(candidate)
    ) {
      result[action] = candidate;
      used.add(candidate);
    } else if (!used.has(DEFAULT_KEY_BINDINGS[action])) {
      result[action] = DEFAULT_KEY_BINDINGS[action];
      used.add(DEFAULT_KEY_BINDINGS[action]);
    }
  }

  return result;
}

export function formatKeyCodeLabel(code: string): string {
  if (!code) return '---';
  if (code.startsWith('Key') && code.length === 4) return code.slice(3);
  if (code.startsWith('Digit') && code.length === 6) return code.slice(5);
  switch (code) {
    case 'Space':
      return 'SPACE';
    case 'Escape':
      return 'ESC';
    case 'Enter':
      return 'ENTER';
    case 'ShiftLeft':
      return 'L-SHIFT';
    case 'ShiftRight':
      return 'R-SHIFT';
    case 'ControlLeft':
      return 'L-CTRL';
    case 'ControlRight':
      return 'R-CTRL';
    case 'ArrowUp':
      return '↑';
    case 'ArrowDown':
      return '↓';
    case 'ArrowLeft':
      return '←';
    case 'ArrowRight':
      return '→';
    case 'Tab':
      return 'TAB';
    case 'Backspace':
      return 'BKSP';
    default:
      return code.toUpperCase();
  }
}
