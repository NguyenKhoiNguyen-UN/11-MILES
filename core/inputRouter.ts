import {
  DEFAULT_KEY_BINDINGS,
  sanitizeKeyBindings,
  type KeyBindingMap,
} from './keybindings';
import type { StatePermissions, VehicleControlLocks } from './schemas';

export type InputContext =
  | 'menu'
  | 'walking'
  | 'driving'
  | 'cinematic'
  | 'paused'
  | 'dialog'
  | 'ending';

export type PointerLockStatus = 'unlocked' | 'locked' | 'fallback_drag' | 'error';

export type OneShotAction =
  | 'start_primary'
  | 'toggle_pause'
  | 'toggle_mute'
  | 'toggle_headlights'
  | 'toggle_high_beams'
  | 'toggle_heater'
  | 'toggle_radio'
  | 'toggle_doors'
  | 'toggle_wipers'
  | 'toggle_interior_light'
  | 'toggle_glovebox'
  | 'toggle_ignition'
  | 'reset_trip'
  | 'shift_up'
  | 'shift_down'
  | 'interact'
  | 'toggle_exterior_cam'
  | 'toggle_inventory'
  | 'skip_opening'
  | 'skip_cinematic';

export interface DrivingInputFrame {
  accelerate: boolean;
  brake: boolean;
  steerLeft: boolean;
  steerRight: boolean;
  handbrake: boolean;
  visionObscuredRequested: boolean;
}

export interface PrepInputFrame {
  forward: boolean;
  backward: boolean;
  left: boolean;
  right: boolean;
  turnLeft: boolean;
  turnRight: boolean;
  lookDeltaX: number;
  lookDeltaY: number;
}

export interface CabinPointerState {
  ndcX: number;
  ndcY: number;
  insideCanvas: boolean;
  lookDeltaX: number;
  lookDeltaY: number;
}

export interface VirtualDrivingPatch {
  accelerate?: boolean;
  brake?: boolean;
  steerLeft?: boolean;
  steerRight?: boolean;
  handbrake?: boolean;
}

export interface InputRouterCallbacks {
  getPermissions: () => StatePermissions;
  getControlLocks: () => VehicleControlLocks;
  isMenuState: () => boolean;
  isOpeningState?: () => boolean;
  isCinematicState?: () => boolean;
  isEndingState?: () => boolean;
  isDialogOpen?: () => boolean;
  isPaused: () => boolean;
  onAction: (action: OneShotAction) => void;
  onCabinCanvasClick?: (ndcX: number, ndcY: number) => void;
  onVisibilityHidden?: () => void;
  onWindowBlur?: () => void;
  onPointerLockStatusChange?: (status: PointerLockStatus) => void;
}

/**
 * Single-listener centralized input router enforcing explicit contexts, configurable keybindings,
 * pointer-lock lifecycle with automatic drag fallback, touch virtual inputs, and automatic driving locks.
 * Guarantees zero duplicate window/document listeners across Start/Restart cycles.
 */
export class InputRouter {
  private readonly callbacks: InputRouterCallbacks;
  private readonly heldKeys = new Set<string>();
  private keyBindings: KeyBindingMap = { ...DEFAULT_KEY_BINDINGS };
  private mouseSensitivity = 1.0;
  private invertLookY = false;
  private pointerLockStatus: PointerLockStatus = 'unlocked';
  private virtualDriving: Required<VirtualDrivingPatch> = {
    accelerate: false,
    brake: false,
    steerLeft: false,
    steerRight: false,
    handbrake: false,
  };
  private pointerVisionHold = false;
  private draggingLook = false;
  private dragStartX = 0;
  private dragStartY = 0;
  private dragMoved = false;
  private pendingLookX = 0;
  private pendingLookY = 0;
  private pointerNdcX = 0;
  private pointerNdcY = 0;
  private pointerInsideCanvas = false;
  private attached = false;

  private readonly onKeyDownBound: (e: KeyboardEvent) => void;
  private readonly onKeyUpBound: (e: KeyboardEvent) => void;
  private readonly onBlurBound: () => void;
  private readonly onVisibilityBound: () => void;
  private readonly onMouseDownBound: (e: MouseEvent) => void;
  private readonly onMouseUpBound: (e: MouseEvent) => void;
  private readonly onMouseMoveBound: (e: MouseEvent) => void;
  private readonly onPointerLockChangeBound: () => void;
  private readonly onPointerLockErrorBound: () => void;

  constructor(callbacks: InputRouterCallbacks) {
    this.callbacks = callbacks;
    this.onKeyDownBound = (e) => this.handleKeyDown(e);
    this.onKeyUpBound = (e) => this.handleKeyUp(e);
    this.onBlurBound = () => {
      this.clearHeld();
      this.releasePointerLock();
      this.callbacks.onWindowBlur?.();
    };
    this.onVisibilityBound = () => {
      if (typeof document !== 'undefined' && document.hidden) {
        this.clearHeld();
        this.releasePointerLock();
        this.callbacks.onVisibilityHidden?.();
      }
    };
    this.onPointerLockChangeBound = () => {
      if (typeof document === 'undefined') return;
      const locked = document.pointerLockElement !== null;
      this.setPointerLockStatus(locked ? 'locked' : 'unlocked');
    };
    this.onPointerLockErrorBound = () => {
      this.setPointerLockStatus('fallback_drag');
    };
    this.onMouseDownBound = (e) => {
      const target = e.target as HTMLElement | null;
      if (this.callbacks.isDialogOpen?.() || this.callbacks.isPaused()) return;
      if (target && target.tagName === 'CANVAS' && e.button === 0) {
        this.draggingLook = true;
        this.dragStartX = e.clientX;
        this.dragStartY = e.clientY;
        this.dragMoved = false;
        this.updatePointerNdc(e, target as HTMLCanvasElement);
      }
    };
    this.onMouseUpBound = (e) => {
      const wasDragging = this.draggingLook;
      const moved = this.dragMoved;
      this.draggingLook = false;
      this.dragMoved = false;

      if (
        wasDragging &&
        !moved &&
        e.button === 0 &&
        !this.callbacks.isPaused() &&
        !this.callbacks.isDialogOpen?.()
      ) {
        const target = e.target as HTMLElement | null;
        const perms = this.callbacks.getPermissions();
        if (target && target.tagName === 'CANVAS' && perms.cabinControlsAllowed) {
          this.updatePointerNdc(e, target as HTMLCanvasElement);
          this.callbacks.onCabinCanvasClick?.(this.pointerNdcX, this.pointerNdcY);
        }
      }
    };
    this.onMouseMoveBound = (e) => {
      const target = e.target as HTMLElement | null;
      if (target && target.tagName === 'CANVAS') {
        this.updatePointerNdc(e, target as HTMLCanvasElement);
      } else {
        this.pointerInsideCanvas = false;
      }

      if (this.callbacks.isPaused() || this.callbacks.isDialogOpen?.()) return;
      const perms = this.callbacks.getPermissions();
      const canLook = perms.walkingInputAllowed || perms.cabinControlsAllowed;
      if (!canLook) return;

      if (this.draggingLook) {
        if (
          Math.abs(e.clientX - this.dragStartX) > 5 ||
          Math.abs(e.clientY - this.dragStartY) > 5
        ) {
          this.dragMoved = true;
        }
      }

      const locked =
        typeof document !== 'undefined' && document.pointerLockElement !== null;
      if (locked || this.draggingLook) {
        const dySign = this.invertLookY ? -1 : 1;
        this.pendingLookX += (e.movementX || 0) * this.mouseSensitivity;
        this.pendingLookY += (e.movementY || 0) * this.mouseSensitivity * dySign;
      }
    };
  }

  private setPointerLockStatus(status: PointerLockStatus): void {
    if (this.pointerLockStatus === status) return;
    this.pointerLockStatus = status;
    this.callbacks.onPointerLockStatusChange?.(status);
  }

  public getPointerLockStatus(): PointerLockStatus {
    return this.pointerLockStatus;
  }

  /**
   * Requests Pointer Lock strictly during active gameplay contexts (walking/driving) on a user gesture.
   * Never attempts pointer lock in menus, dialogs, or paused overlays. Falls back cleanly to drag-to-look.
   */
  public requestPointerLock(canvas: HTMLCanvasElement | null): boolean {
    const ctx = this.getActiveContext();
    if (ctx !== 'walking' && ctx !== 'driving') {
      return false;
    }
    if (!canvas || typeof canvas.requestPointerLock !== 'function') {
      this.setPointerLockStatus('fallback_drag');
      return false;
    }
    try {
      const res = canvas.requestPointerLock() as unknown as Promise<void> | undefined;
      if (res && typeof res.catch === 'function') {
        void res.catch(() => {
          this.setPointerLockStatus('fallback_drag');
        });
      }
      return true;
    } catch {
      this.setPointerLockStatus('fallback_drag');
      return false;
    }
  }

  public releasePointerLock(): void {
    if (typeof document === 'undefined') return;
    try {
      if (document.pointerLockElement && typeof document.exitPointerLock === 'function') {
        document.exitPointerLock();
      }
    } catch {
      // Ignore browser exitPointerLock errors cleanly
    }
    if (this.pointerLockStatus === 'locked') {
      this.setPointerLockStatus('unlocked');
    }
  }

  public setKeyBindings(bindings: Partial<KeyBindingMap> | undefined): void {
    this.keyBindings = sanitizeKeyBindings(bindings);
  }

  public getKeyBindings(): KeyBindingMap {
    return { ...this.keyBindings };
  }

  public setMouseSensitivity(sensitivity: number): void {
    if (Number.isFinite(sensitivity)) {
      this.mouseSensitivity = Math.max(0.3, Math.min(2.2, sensitivity));
    }
  }

  public setInvertLookY(invert: boolean): void {
    this.invertLookY = Boolean(invert);
  }

  public setVirtualDrivingInput(patch: VirtualDrivingPatch): void {
    this.virtualDriving = {
      ...this.virtualDriving,
      ...patch,
    };
  }

  public addVirtualLookDelta(dx: number, dy: number): void {
    if (this.callbacks.isPaused() || this.callbacks.isDialogOpen?.()) return;
    const perms = this.callbacks.getPermissions();
    if (!perms.walkingInputAllowed && !perms.cabinControlsAllowed) return;
    const dySign = this.invertLookY ? -1 : 1;
    this.pendingLookX += dx * this.mouseSensitivity;
    this.pendingLookY += dy * this.mouseSensitivity * dySign;
  }

  public clearVirtualInputs(): void {
    this.virtualDriving = {
      accelerate: false,
      brake: false,
      steerLeft: false,
      steerRight: false,
      handbrake: false,
    };
  }

  public getActiveContext(): InputContext {
    if (this.callbacks.isDialogOpen?.()) return 'dialog';
    if (this.callbacks.isPaused()) return 'paused';
    if (this.callbacks.isMenuState()) return 'menu';
    if (this.callbacks.isEndingState?.()) return 'ending';
    if (this.callbacks.isOpeningState?.() || this.callbacks.isCinematicState?.()) {
      return 'cinematic';
    }
    const perms = this.callbacks.getPermissions();
    if (perms.walkingInputAllowed) return 'walking';
    if (perms.drivingInputAllowed) return 'driving';
    return 'cinematic';
  }

  private updatePointerNdc(e: MouseEvent, canvas: HTMLCanvasElement): void {
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    this.pointerNdcX = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    this.pointerNdcY = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    this.pointerInsideCanvas = true;
  }

  public attach(): void {
    if (this.attached || typeof window === 'undefined') return;
    window.addEventListener('keydown', this.onKeyDownBound);
    window.addEventListener('keyup', this.onKeyUpBound);
    window.addEventListener('blur', this.onBlurBound);
    window.addEventListener('mousedown', this.onMouseDownBound);
    window.addEventListener('mouseup', this.onMouseUpBound);
    window.addEventListener('mousemove', this.onMouseMoveBound);
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', this.onVisibilityBound);
      document.addEventListener('pointerlockchange', this.onPointerLockChangeBound);
      document.addEventListener('pointerlockerror', this.onPointerLockErrorBound);
    }
    this.attached = true;
  }

  public dispose(): void {
    if (!this.attached || typeof window === 'undefined') return;
    this.releasePointerLock();
    window.removeEventListener('keydown', this.onKeyDownBound);
    window.removeEventListener('keyup', this.onKeyUpBound);
    window.removeEventListener('blur', this.onBlurBound);
    window.removeEventListener('mousedown', this.onMouseDownBound);
    window.removeEventListener('mouseup', this.onMouseUpBound);
    window.removeEventListener('mousemove', this.onMouseMoveBound);
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.onVisibilityBound);
      document.removeEventListener('pointerlockchange', this.onPointerLockChangeBound);
      document.removeEventListener('pointerlockerror', this.onPointerLockErrorBound);
    }
    this.clearHeld();
    this.pointerInsideCanvas = false;
    this.attached = false;
  }

  public getActiveListenerCount(): number {
    return this.attached ? 9 : 0;
  }

  public clearHeld(): void {
    this.heldKeys.clear();
    this.clearVirtualInputs();
    this.pointerVisionHold = false;
    this.draggingLook = false;
    this.dragMoved = false;
    this.pendingLookX = 0;
    this.pendingLookY = 0;
  }

  public setPointerVisionHold(active: boolean): void {
    this.pointerVisionHold = active;
  }

  /**
   * Resolves current driving controls strictly filtered by state permissions, dialog isolation,
   * and control locks. Never leaks driving inputs during menus, dialogs, pause, or cinematics.
   */
  public getDrivingInput(): DrivingInputFrame {
    const ctx = this.getActiveContext();
    const perms = this.callbacks.getPermissions();
    const locks = this.callbacks.getControlLocks();
    const visionObscuredRequested =
      ctx === 'driving' &&
      perms.cabinControlsAllowed &&
      (this.heldKeys.has('KeyC') || this.pointerVisionHold);

    if (
      ctx !== 'driving' ||
      !perms.drivingInputAllowed ||
      locks.drivingLocked ||
      visionObscuredRequested
    ) {
      return {
        accelerate: false,
        brake: false,
        steerLeft: false,
        steerRight: false,
        handbrake: false,
        visionObscuredRequested,
      };
    }

    const kb = this.keyBindings;
    return {
      accelerate:
        this.heldKeys.has(kb.accelerate) ||
        this.heldKeys.has('ArrowUp') ||
        this.virtualDriving.accelerate,
      brake:
        this.heldKeys.has(kb.brake) ||
        this.heldKeys.has('ArrowDown') ||
        this.virtualDriving.brake,
      steerLeft:
        this.heldKeys.has(kb.steerLeft) ||
        this.heldKeys.has('ArrowLeft') ||
        this.virtualDriving.steerLeft,
      steerRight:
        this.heldKeys.has(kb.steerRight) ||
        this.heldKeys.has('ArrowRight') ||
        this.virtualDriving.steerRight,
      handbrake: this.heldKeys.has(kb.handbrake) || this.virtualDriving.handbrake,
      visionObscuredRequested,
    };
  }

  /**
   * Consumes cabin free-look deltas & current hover NDC coordinates for 3D cockpit raycasting.
   */
  public consumeCabinPointer(): CabinPointerState {
    const lookDeltaX = this.pendingLookX;
    const lookDeltaY = this.pendingLookY;
    this.pendingLookX = 0;
    this.pendingLookY = 0;
    return {
      ndcX: this.pointerNdcX,
      ndcY: this.pointerNdcY,
      insideCanvas: this.pointerInsideCanvas,
      lookDeltaX,
      lookDeltaY,
    };
  }

  /**
   * Resolves first-person walking & preparation-street driving inputs + consumes mouse-look deltas.
   */
  public consumePrepInput(): PrepInputFrame {
    const ctx = this.getActiveContext();
    const perms = this.callbacks.getPermissions();
    const lookDeltaX = this.pendingLookX;
    const lookDeltaY = this.pendingLookY;
    this.pendingLookX = 0;
    this.pendingLookY = 0;

    if (ctx !== 'walking' || !perms.walkingInputAllowed || this.callbacks.isPaused()) {
      return {
        forward: false,
        backward: false,
        left: false,
        right: false,
        turnLeft: false,
        turnRight: false,
        lookDeltaX: 0,
        lookDeltaY: 0,
      };
    }

    const kb = this.keyBindings;
    return {
      forward:
        this.heldKeys.has(kb.accelerate) ||
        this.heldKeys.has('ArrowUp') ||
        this.virtualDriving.accelerate,
      backward:
        this.heldKeys.has(kb.brake) ||
        this.heldKeys.has('ArrowDown') ||
        this.virtualDriving.brake,
      left:
        this.heldKeys.has(kb.steerLeft) ||
        this.heldKeys.has('ArrowLeft') ||
        this.virtualDriving.steerLeft,
      right:
        this.heldKeys.has(kb.steerRight) ||
        this.heldKeys.has('ArrowRight') ||
        this.virtualDriving.steerRight,
      turnLeft: this.heldKeys.has('KeyQ'),
      turnRight: this.heldKeys.has('KeyR'),
      lookDeltaX,
      lookDeltaY,
    };
  }

  /**
   * Direct key simulation helper for deterministic headless regression tests.
   */
  public simulateKeyEvent(code: string, down: boolean, repeat = false): void {
    if (down) {
      this.processKeyDown(code, repeat, false);
    } else {
      this.heldKeys.delete(code);
    }
  }

  private handleKeyDown(e: KeyboardEvent): void {
    const target = e.target as HTMLElement | null;
    const isTyping = Boolean(
      target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable),
    );

    if (this.callbacks.isDialogOpen?.()) {
      // Dialogs handle their own focus & remapping key capture; never leak to gameplay
      return;
    }

    if (isTyping) {
      if (e.code === 'Enter' && this.callbacks.isMenuState()) {
        e.preventDefault();
        target?.blur();
        this.callbacks.onAction('start_primary');
      }
      return;
    }

    // Do not hijack Enter/Space when keyboard user explicitly focuses a UI button
    if (target && target.tagName === 'BUTTON' && (e.code === 'Enter' || e.code === 'Space')) {
      return;
    }

    const handled = this.processKeyDown(e.code, e.repeat, true);
    if (
      handled ||
      e.code === 'ArrowUp' ||
      e.code === 'ArrowDown' ||
      e.code === 'ArrowLeft' ||
      e.code === 'ArrowRight' ||
      e.code === 'Space' ||
      e.code === 'Tab'
    ) {
      e.preventDefault();
    }
  }

  private processKeyDown(code: string, repeat: boolean, _isDom: boolean): boolean {
    if (this.callbacks.isDialogOpen?.()) {
      return false;
    }

    const kb = this.keyBindings;

    if (this.callbacks.isMenuState() && (code === 'Enter' || code === 'Space')) {
      this.callbacks.onAction('start_primary');
      return true;
    }

    if (code === kb.mute && !repeat) {
      this.callbacks.onAction('toggle_mute');
      return true;
    }

    if ((code === kb.pause || code === 'Escape' || code === 'KeyP') && !repeat) {
      const perms = this.callbacks.getPermissions();
      if (perms.allowPauseOverlay || this.callbacks.isPaused()) {
        this.clearHeld();
        this.releasePointerLock();
        this.callbacks.onAction('toggle_pause');
        return true;
      }
      return false;
    }

    if (this.callbacks.isPaused()) {
      return false;
    }

    // Opening, story cinematics, and ending/epilogue/credits skip cleanly WITHOUT leaking keys to driving
    if (
      this.callbacks.isOpeningState?.() &&
      !repeat &&
      (code === kb.skipCinematic || code === 'Space' || code === 'Enter')
    ) {
      this.clearHeld();
      this.callbacks.onAction('skip_opening');
      return true;
    }

    if (
      (this.callbacks.isCinematicState?.() || this.callbacks.isEndingState?.()) &&
      !repeat &&
      (code === kb.skipCinematic || code === 'Space' || code === 'Enter')
    ) {
      this.clearHeld();
      this.callbacks.onAction('skip_cinematic');
      return true;
    }

    const perms = this.callbacks.getPermissions();
    if (!perms.simulationActive) {
      return false;
    }

    if (!repeat && perms.walkingInputAllowed) {
      if (code === kb.interact) {
        this.callbacks.onAction('interact');
        return true;
      }
      if (code === 'Tab' || code === kb.inventory) {
        this.callbacks.onAction('toggle_inventory');
        return true;
      }
      if (code === 'KeyV') {
        const locks = this.callbacks.getControlLocks();
        if (!locks.exteriorCameraLocked) {
          this.callbacks.onAction('toggle_exterior_cam');
          return true;
        }
        return false;
      }
    }

    if (!repeat && perms.cabinControlsAllowed) {
      if (code === kb.headlights) {
        this.callbacks.onAction('toggle_headlights');
        return true;
      }
      if (code === kb.highBeams) {
        this.callbacks.onAction('toggle_high_beams');
        return true;
      }
      if (code === kb.heater) {
        this.callbacks.onAction('toggle_heater');
        return true;
      }
      if (code === kb.radio) {
        this.callbacks.onAction('toggle_radio');
        return true;
      }
      if (code === kb.doorsLocked) {
        this.callbacks.onAction('toggle_doors');
        return true;
      }
      if (code === kb.wipers) {
        this.callbacks.onAction('toggle_wipers');
        return true;
      }
      if (code === 'KeyT') {
        this.callbacks.onAction('toggle_interior_light');
        return true;
      }
      if (code === 'KeyG') {
        this.callbacks.onAction('toggle_glovebox');
        return true;
      }
      if (code === 'KeyK') {
        this.callbacks.onAction('toggle_ignition');
        return true;
      }
      if (code === kb.shiftUp || code === 'KeyE') {
        this.callbacks.onAction('shift_up');
        return true;
      }
      if (code === kb.shiftDown || code === 'KeyQ') {
        this.callbacks.onAction('shift_down');
        return true;
      }
    }

    this.heldKeys.add(code);
    return false;
  }

  private handleKeyUp(e: KeyboardEvent): void {
    this.heldKeys.delete(e.code);
  }
}
