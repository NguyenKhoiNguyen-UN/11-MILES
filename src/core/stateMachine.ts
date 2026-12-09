import type { EventBus } from './eventBus';
import type { GameStateId, StatePermissions } from './schemas';

export const STATE_PERMISSIONS: Record<GameStateId, StatePermissions> = {
  BOOT: {
    simulationActive: false,
    drivingInputAllowed: false,
    walkingInputAllowed: false,
    cabinControlsAllowed: false,
    allowPauseOverlay: false,
    cameraMode: 'menu_preview',
    audioChannel: 'menu',
  },
  MENU: {
    simulationActive: false,
    drivingInputAllowed: false,
    walkingInputAllowed: false,
    cabinControlsAllowed: false,
    allowPauseOverlay: false,
    cameraMode: 'menu_preview',
    audioChannel: 'menu',
  },
  OPENING: {
    simulationActive: true,
    drivingInputAllowed: false,
    walkingInputAllowed: false,
    cabinControlsAllowed: false,
    allowPauseOverlay: true,
    cameraMode: 'cinematic',
    audioChannel: 'cinematic',
  },
  PREPARATION_HOME: {
    simulationActive: true,
    drivingInputAllowed: false,
    walkingInputAllowed: true,
    cabinControlsAllowed: false,
    allowPauseOverlay: true,
    cameraMode: 'first_person_walk',
    audioChannel: 'preparation',
  },
  PREPARATION_STATION: {
    simulationActive: true,
    drivingInputAllowed: false,
    walkingInputAllowed: true,
    cabinControlsAllowed: false,
    allowPauseOverlay: true,
    cameraMode: 'first_person_walk',
    audioChannel: 'preparation',
  },
  DEPARTURE: {
    simulationActive: true,
    drivingInputAllowed: true,
    walkingInputAllowed: false,
    cabinControlsAllowed: true,
    allowPauseOverlay: true,
    cameraMode: 'cabin_locked',
    audioChannel: 'gameplay',
  },
  FICTIONAL_TRANSITION: {
    simulationActive: true,
    drivingInputAllowed: false,
    walkingInputAllowed: false,
    cabinControlsAllowed: false,
    allowPauseOverlay: true,
    cameraMode: 'cinematic',
    audioChannel: 'cinematic',
  },
  JOURNEY: {
    simulationActive: true,
    drivingInputAllowed: true,
    walkingInputAllowed: false,
    cabinControlsAllowed: true,
    allowPauseOverlay: true,
    cameraMode: 'cabin_locked',
    audioChannel: 'gameplay',
  },
  STORY_CINEMATIC: {
    simulationActive: true,
    drivingInputAllowed: false,
    walkingInputAllowed: false,
    cabinControlsAllowed: false,
    allowPauseOverlay: true,
    cameraMode: 'cinematic',
    audioChannel: 'cinematic',
  },
  FINAL_STRETCH: {
    simulationActive: true,
    drivingInputAllowed: true,
    walkingInputAllowed: false,
    cabinControlsAllowed: true,
    allowPauseOverlay: true,
    cameraMode: 'cabin_locked',
    audioChannel: 'gameplay',
  },
  ENDING: {
    simulationActive: true,
    drivingInputAllowed: false,
    walkingInputAllowed: false,
    cabinControlsAllowed: false,
    allowPauseOverlay: true,
    cameraMode: 'cinematic',
    audioChannel: 'ending',
  },
  EPILOGUE: {
    simulationActive: true,
    drivingInputAllowed: false,
    walkingInputAllowed: false,
    cabinControlsAllowed: false,
    allowPauseOverlay: true,
    cameraMode: 'cinematic',
    audioChannel: 'ending',
  },
  CREDITS: {
    simulationActive: true,
    drivingInputAllowed: false,
    walkingInputAllowed: false,
    cabinControlsAllowed: false,
    allowPauseOverlay: true,
    cameraMode: 'cinematic',
    audioChannel: 'ending',
  },
  RESULTS: {
    simulationActive: false,
    drivingInputAllowed: false,
    walkingInputAllowed: false,
    cabinControlsAllowed: false,
    allowPauseOverlay: false,
    cameraMode: 'cinematic',
    audioChannel: 'ending',
  },
  FAILED: {
    simulationActive: false,
    drivingInputAllowed: false,
    walkingInputAllowed: false,
    cabinControlsAllowed: false,
    allowPauseOverlay: false,
    cameraMode: 'cabin_locked',
    audioChannel: 'ending',
  },
};

/**
 * Validated transition table matching Master GDD loop + Phase 08 Ending/Epilogue/Credits flow.
 */
export const ALLOWED_TRANSITIONS: Record<GameStateId, readonly GameStateId[]> = {
  BOOT: ['MENU', 'OPENING', 'PREPARATION_HOME', 'PREPARATION_STATION', 'JOURNEY'],
  MENU: [
    'OPENING',
    'PREPARATION_HOME',
    'PREPARATION_STATION',
    'JOURNEY',
    'FINAL_STRETCH',
    'CREDITS',
  ],
  OPENING: ['PREPARATION_HOME', 'DEPARTURE', 'JOURNEY', 'MENU'],
  PREPARATION_HOME: ['PREPARATION_STATION', 'DEPARTURE', 'MENU'],
  PREPARATION_STATION: ['PREPARATION_HOME', 'DEPARTURE', 'MENU'],
  DEPARTURE: ['FICTIONAL_TRANSITION', 'PREPARATION_STATION', 'PREPARATION_HOME', 'JOURNEY', 'MENU'],
  FICTIONAL_TRANSITION: ['JOURNEY', 'MENU'],
  JOURNEY: ['STORY_CINEMATIC', 'FINAL_STRETCH', 'ENDING', 'RESULTS', 'FAILED', 'MENU', 'JOURNEY'],
  STORY_CINEMATIC: ['JOURNEY', 'FINAL_STRETCH', 'ENDING', 'FAILED', 'MENU'],
  FINAL_STRETCH: ['STORY_CINEMATIC', 'ENDING', 'RESULTS', 'FAILED', 'MENU'],
  ENDING: ['EPILOGUE', 'CREDITS', 'RESULTS', 'MENU'],
  EPILOGUE: ['CREDITS', 'RESULTS', 'MENU'],
  CREDITS: ['RESULTS', 'MENU'],
  RESULTS: ['MENU', 'JOURNEY', 'OPENING', 'CREDITS'],
  FAILED: ['MENU', 'JOURNEY', 'OPENING', 'DEPARTURE'],
};

type StateHook = (from: GameStateId, to: GameStateId) => void;

export class GameStateMachine {
  private current: GameStateId = 'BOOT';
  private paused = false;
  private settingsOpen = false;
  private readonly bus?: EventBus;
  private readonly onExitHooks = new Map<GameStateId, Set<StateHook>>();
  private readonly onEnterHooks = new Map<GameStateId, Set<StateHook>>();

  constructor(bus?: EventBus, initialState: GameStateId = 'BOOT') {
    this.bus = bus;
    this.current = initialState;
  }

  public getState(): GameStateId {
    return this.current;
  }

  public isPaused(): boolean {
    return this.paused;
  }

  public isSettingsOpen(): boolean {
    return this.settingsOpen;
  }

  public getPermissions(): StatePermissions {
    const base = STATE_PERMISSIONS[this.current];
    if (!this.paused) {
      return base;
    }
    return {
      ...base,
      simulationActive: false,
      drivingInputAllowed: false,
      walkingInputAllowed: false,
      cabinControlsAllowed: false,
    };
  }

  public canTransition(next: GameStateId): boolean {
    return ALLOWED_TRANSITIONS[this.current].includes(next);
  }

  public transition(next: GameStateId, reason?: string): boolean {
    if (!this.canTransition(next)) {
      return false;
    }
    const prev = this.current;

    // Exit cleanup hooks for leaving state
    const exitSet = this.onExitHooks.get(prev);
    if (exitSet) {
      for (const hook of Array.from(exitSet)) {
        hook(prev, next);
      }
    }

    // Clear pause overlay when changing top-level state
    if (this.paused) {
      this.paused = false;
      this.bus?.emit('overlay:paused', { paused: false });
    }

    this.current = next;

    const enterSet = this.onEnterHooks.get(next);
    if (enterSet) {
      for (const hook of Array.from(enterSet)) {
        hook(prev, next);
      }
    }

    this.bus?.emit('state:changed', { from: prev, to: next, reason });
    return true;
  }

  public setPaused(nextPaused: boolean): boolean {
    const base = STATE_PERMISSIONS[this.current];
    if (nextPaused && !base.allowPauseOverlay) {
      return false;
    }
    if (this.paused === nextPaused) {
      return true;
    }
    this.paused = nextPaused;
    this.bus?.emit('overlay:paused', { paused: nextPaused });
    return true;
  }

  public setSettingsOpen(open: boolean): void {
    if (this.settingsOpen === open) return;
    this.settingsOpen = open;
    this.bus?.emit('overlay:settings', { open });
  }

  public onExit(state: GameStateId, hook: StateHook): () => void {
    let set = this.onExitHooks.get(state);
    if (!set) {
      set = new Set();
      this.onExitHooks.set(state, set);
    }
    set.add(hook);
    return () => set?.delete(hook);
  }

  public onEnter(state: GameStateId, hook: StateHook): () => void {
    let set = this.onEnterHooks.get(state);
    if (!set) {
      set = new Set();
      this.onEnterHooks.set(state, set);
    }
    set.add(hook);
    return () => set?.delete(hook);
  }

  /**
   * Maps architectural GameStateId + pause overlay onto DOM dataset state for UI/test compatibility.
   */
  public getBodyDatasetState(): 'title' | 'playing' | 'paused' | 'gameover' {
    if (this.paused) return 'paused';
    switch (this.current) {
      case 'BOOT':
      case 'MENU':
        return 'title';
      case 'FAILED':
      case 'RESULTS':
        return 'gameover';
      default:
        return 'playing';
    }
  }

  public dispose(): void {
    this.onExitHooks.clear();
    this.onEnterHooks.clear();
  }
}
