import type { GameStateId, StoryEventRecord } from './schemas';

export interface EngineEventMap {
  'state:changed': { from: GameStateId; to: GameStateId; reason?: string };
  'overlay:paused': { paused: boolean };
  'overlay:settings': { open: boolean };
  'journey:mile_entered': { mileIndex: number; routeS: number };
  'story:event_triggered': StoryEventRecord;
  'story:lifecycle_changed': {
    eventId: string;
    mileIndex: number;
    state: string;
    routeS: number;
  };
  'story:cinematic_changed': {
    active: boolean;
    cinematicId: string | null;
    mileIndex: number;
    skipped?: boolean;
  };
  'vehicle:switch_toggled': {
    control: 'headlights' | 'heater' | 'radio' | 'doorsLocked';
    value: boolean;
  };
  'vehicle:collision': { severity: number; hazardType: string };
  'vehicle:vision_lock_changed': { locked: boolean; reason: string | null };
  'session:restarted': { worldSeed: string };
}

type EventHandler<T> = (payload: T) => void;

/**
 * Strictly typed event bus with explicit unsubscribe disposers to prevent listener leaks.
 */
export class EventBus {
  private listeners = new Map<keyof EngineEventMap, Set<EventHandler<unknown>>>();

  public on<K extends keyof EngineEventMap>(
    event: K,
    handler: EventHandler<EngineEventMap[K]>,
  ): () => void {
    let set = this.listeners.get(event);
    if (!set) {
      set = new Set();
      this.listeners.set(event, set);
    }
    set.add(handler as EventHandler<unknown>);
    return () => this.off(event, handler);
  }

  public once<K extends keyof EngineEventMap>(
    event: K,
    handler: EventHandler<EngineEventMap[K]>,
  ): () => void {
    const wrapped: EventHandler<EngineEventMap[K]> = (payload) => {
      this.off(event, wrapped);
      handler(payload);
    };
    return this.on(event, wrapped);
  }

  public off<K extends keyof EngineEventMap>(
    event: K,
    handler: EventHandler<EngineEventMap[K]>,
  ): void {
    const set = this.listeners.get(event);
    if (!set) return;
    set.delete(handler as EventHandler<unknown>);
    if (set.size === 0) {
      this.listeners.delete(event);
    }
  }

  public emit<K extends keyof EngineEventMap>(event: K, payload: EngineEventMap[K]): void {
    const set = this.listeners.get(event);
    if (!set) return;
    for (const handler of Array.from(set)) {
      (handler as EventHandler<EngineEventMap[K]>)(payload);
    }
  }

  public getListenerCount(): number {
    let count = 0;
    for (const set of this.listeners.values()) {
      count += set.size;
    }
    return count;
  }

  public dispose(): void {
    this.listeners.clear();
  }
}

/**
 * Idempotent story event ledger: guarantees each milestone / story beat runs at most once per run.
 */
export class StoryEventLedger {
  private entries: Record<string, StoryEventRecord> = {};

  public triggerOnce(
    eventId: string,
    mileIndex: number,
    routeS: number,
    elapsedActiveS: number,
    bus?: EventBus,
  ): boolean {
    if (this.entries[eventId]) {
      return false;
    }
    const record: StoryEventRecord = {
      eventId,
      mileIndex,
      triggeredAtRouteS: routeS,
      triggeredAtElapsedS: elapsedActiveS,
    };
    this.entries[eventId] = record;
    bus?.emit('story:event_triggered', record);
    return true;
  }

  public hasTriggered(eventId: string): boolean {
    return Boolean(this.entries[eventId]);
  }

  public getIds(): string[] {
    return Object.keys(this.entries);
  }

  public snapshot(): Record<string, StoryEventRecord> {
    return { ...this.entries };
  }

  public reset(): void {
    this.entries = {};
  }
}
