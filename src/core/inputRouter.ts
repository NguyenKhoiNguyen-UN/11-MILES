import type { StatePermissions, VehicleControlLocks } from './schemas';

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

export interface InputRouterCallbacks {
  getPermissions: () => StatePermissions;
  getControlLocks: () => VehicleControlLocks;
  isMenuState: () => boolean;
  isOpeningState?: () => boolean;
  isCinematicState?: () => boolean;
  isPaused: () => boolean;
  onAction: (action: OneShotAction) => void;
  onCabinCanvasClick?: (ndcX: number, ndcY: number) => void;
  onVisibilityHidden?: () => void;
}

/**
 * Single-listener centralized input router enforcing state permissions and automatic driving locks.
 * Guarantees zero duplicate window/document listeners across Start/Restart cycles.
 */
export class InputRouter {
  private readonly callbacks: InputRouterCallbacks;
  private readonly heldKeys = new Set<string>();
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

  constructor(callbacks: InputRouterCallbacks) {
    this.callbacks = callbacks;
    this.onKeyDownBound = (e) => this.handleKeyDown(e);
    this.onKeyUpBound = (e) => this.handleKeyUp(e);
    this.onBlurBound = () => this.clearHeld();
    this.onVisibilityBound = () => {
      if (typeof document !== 'undefined' && document.hidden) {
        this.clearHeld();
        this.callbacks.onVisibilityHidden?.();
      }
    };
    this.onMouseDownBound = (e) => {
      const target = e.target as HTMLElement | null;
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

      if (wasDragging && !moved && e.button === 0 && !this.callbacks.isPaused()) {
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

      if (this.callbacks.isPaused()) return;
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
        this.pendingLookX += e.movementX || 0;
        this.pendingLookY += e.movementY || 0;
      }
    };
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
    }
    this.attached = true;
  }

  public dispose(): void {
    if (!this.attached || typeof window === 'undefined') return;
    window.removeEventListener('keydown', this.onKeyDownBound);
    window.removeEventListener('keyup', this.onKeyUpBound);
    window.removeEventListener('blur', this.onBlurBound);
    window.removeEventListener('mousedown', this.onMouseDownBound);
    window.removeEventListener('mouseup', this.onMouseUpBound);
    window.removeEventListener('mousemove', this.onMouseMoveBound);
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.onVisibilityBound);
    }
    this.heldKeys.clear();
    this.pointerVisionHold = false;
    this.draggingLook = false;
    this.dragMoved = false;
    this.pendingLookX = 0;
    this.pendingLookY = 0;
    this.pointerInsideCanvas = false;
    this.attached = false;
  }

  public getActiveListenerCount(): number {
    return this.attached ? 7 : 0;
  }

  public clearHeld(): void {
    this.heldKeys.clear();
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
   * Resolves current driving controls strictly filtered by state permissions and control locks.
   * When drivingLocked is true (e.g., STORY_CINEMATIC or loss-of-vision autopilot), driving inputs are disabled.
   */
  public getDrivingInput(): DrivingInputFrame {
    const perms = this.callbacks.getPermissions();
    const locks = this.callbacks.getControlLocks();
    const visionObscuredRequested =
      perms.cabinControlsAllowed && (this.heldKeys.has('KeyC') || this.pointerVisionHold);

    if (!perms.drivingInputAllowed || locks.drivingLocked || visionObscuredRequested) {
      return {
        accelerate: false,
        brake: false,
        steerLeft: false,
        steerRight: false,
        handbrake: false,
        visionObscuredRequested,
      };
    }

    return {
      accelerate: this.heldKeys.has('KeyW') || this.heldKeys.has('ArrowUp'),
      brake: this.heldKeys.has('KeyS') || this.heldKeys.has('ArrowDown'),
      steerLeft: this.heldKeys.has('KeyA') || this.heldKeys.has('ArrowLeft'),
      steerRight: this.heldKeys.has('KeyD') || this.heldKeys.has('ArrowRight'),
      handbrake: this.heldKeys.has('Space'),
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
    const perms = this.callbacks.getPermissions();
    const lookDeltaX = this.pendingLookX;
    const lookDeltaY = this.pendingLookY;
    this.pendingLookX = 0;
    this.pendingLookY = 0;

    if (!perms.walkingInputAllowed || this.callbacks.isPaused()) {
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

    return {
      forward: this.heldKeys.has('KeyW') || this.heldKeys.has('ArrowUp'),
      backward: this.heldKeys.has('KeyS') || this.heldKeys.has('ArrowDown'),
      left: this.heldKeys.has('KeyA') || this.heldKeys.has('ArrowLeft'),
      right: this.heldKeys.has('KeyD') || this.heldKeys.has('ArrowRight'),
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
          target.isContentEditable),
    );

    if (isTyping) {
      if (e.code === 'Enter' && this.callbacks.isMenuState()) {
        e.preventDefault();
        target?.blur();
        this.callbacks.onAction('start_primary');
      }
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
    if (this.callbacks.isMenuState() && (code === 'Enter' || code === 'Space')) {
      this.callbacks.onAction('start_primary');
      return true;
    }

    if (this.callbacks.isOpeningState?.() && !repeat && (code === 'Space' || code === 'Enter')) {
      this.callbacks.onAction('skip_opening');
      return true;
    }

    if (this.callbacks.isCinematicState?.() && !repeat && (code === 'Space' || code === 'Enter')) {
      this.callbacks.onAction('skip_cinematic');
      return true;
    }

    if (code === 'KeyM' && !repeat) {
      this.callbacks.onAction('toggle_mute');
      return true;
    }

    if ((code === 'KeyP' || code === 'Escape') && !repeat) {
      const perms = this.callbacks.getPermissions();
      if (perms.allowPauseOverlay || this.callbacks.isPaused()) {
        this.callbacks.onAction('toggle_pause');
        return true;
      }
      return false;
    }

    const perms = this.callbacks.getPermissions();
    if (!perms.simulationActive) {
      return false;
    }

    if (!repeat && perms.walkingInputAllowed) {
      if (code === 'KeyE') {
        this.callbacks.onAction('interact');
        return true;
      }
      if (code === 'Tab' || code === 'KeyI') {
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
      if (code === 'KeyF') {
        this.callbacks.onAction('toggle_headlights');
        return true;
      }
      if (code === 'KeyB') {
        this.callbacks.onAction('toggle_high_beams');
        return true;
      }
      if (code === 'KeyH') {
        this.callbacks.onAction('toggle_heater');
        return true;
      }
      if (code === 'KeyR') {
        this.callbacks.onAction('toggle_radio');
        return true;
      }
      if (code === 'KeyL') {
        this.callbacks.onAction('toggle_doors');
        return true;
      }
      if (code === 'KeyX') {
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
      if (code === 'KeyE' || code === 'ShiftLeft') {
        this.callbacks.onAction('shift_up');
        return true;
      }
      if (code === 'KeyQ' || code === 'ControlLeft') {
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
