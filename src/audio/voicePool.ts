export type VoiceTag = 'story' | 'cinematic' | 'foley' | 'opening' | 'radio' | 'env' | 'music' | 'ui';

export interface ActiveVoiceRecord {
  id: number;
  tag: VoiceTag;
  priority: number; // 0 (lowest) .. 10 (highest)
  startedAtMs: number;
  expiresAtMs: number;
  stopAndCleanup: () => void;
}

export interface VoicePoolStats {
  activeCount: number;
  maxVoices: number;
  createdNodes: number;
  disposedNodes: number;
  stolenCount: number;
  debouncedCount: number;
}

/**
 * Priority-based, bounded Web Audio voice pool with debounce/cooldown tracking
 * and deterministic cancellation on Skip Cinematic, Pause, or Restart (Phase 07 §6, §10, §27, §29).
 *
 * Guarantees:
 * - Concurrent active voices never exceed maxVoices.
 * - Lowest-priority oldest voice is gracefully stopped & disconnected when capacity is reached.
 * - Event debounce/cooldown prevents suspension/collision/foley spam on physics steps.
 * - cancelByTag('cinematic') / cancelAll() cleanly stops & disconnects every tracked node.
 */
export class AudioVoicePool {
  private readonly maxVoices: number;
  private readonly active = new Map<number, ActiveVoiceRecord>();
  private readonly cooldowns = new Map<string, number>();
  private nextId = 1;
  private createdNodes = 0;
  private disposedNodes = 0;
  private stolenCount = 0;
  private debouncedCount = 0;

  constructor(maxVoices = 24) {
    this.maxVoices = Math.max(4, Math.min(64, Math.round(maxVoices)));
  }

  public getMaxVoices(): number {
    return this.maxVoices;
  }

  /**
   * Checks whether a keyed event (e.g. 'suspension_thud', 'barrier_impact') is allowed
   * to fire at `nowMs` given its minimum `cooldownMs`.
   */
  public tryAcquireCooldown(key: string, cooldownMs: number, nowMs: number): boolean {
    const last = this.cooldowns.get(key);
    if (last !== undefined && nowMs - last < cooldownMs) {
      this.debouncedCount += 1;
      return false;
    }
    this.cooldowns.set(key, nowMs);
    return true;
  }

  public pruneExpired(nowMs: number): void {
    for (const [id, rec] of this.active.entries()) {
      if (nowMs >= rec.expiresAtMs) {
        this.active.delete(id);
        try {
          rec.stopAndCleanup();
        } catch {
          // Safe cleanup
        }
      }
    }
  }

  /**
   * Reserves a voice slot before constructing one-shot nodes.
   * Returns a voice ID if granted, or null if higher-priority voices occupy the pool.
   */
  public allocate(params: {
    tag: VoiceTag;
    priority: number;
    durationMs: number;
    nowMs: number;
    nodeCount: number;
    stopAndCleanup: () => void;
  }): number | null {
    this.pruneExpired(params.nowMs);

    if (this.active.size >= this.maxVoices) {
      // Find lowest-priority oldest voice eligible for preemption
      let victim: ActiveVoiceRecord | null = null;
      for (const rec of this.active.values()) {
        if (rec.priority <= params.priority) {
          if (
            !victim ||
            rec.priority < victim.priority ||
            (rec.priority === victim.priority && rec.startedAtMs < victim.startedAtMs)
          ) {
            victim = rec;
          }
        }
      }
      if (!victim) {
        return null;
      }
      this.active.delete(victim.id);
      this.stolenCount += 1;
      try {
        victim.stopAndCleanup();
      } catch {
        // Safe steal
      }
    }

    const id = this.nextId++;
    this.createdNodes += Math.max(1, params.nodeCount);
    let cleaned = false;
    const wrappedCleanup = () => {
      if (cleaned) return;
      cleaned = true;
      this.active.delete(id);
      this.disposedNodes += Math.max(1, params.nodeCount);
      try {
        params.stopAndCleanup();
      } catch {
        // Ignore already-stopped node errors
      }
    };

    this.active.set(id, {
      id,
      tag: params.tag,
      priority: params.priority,
      startedAtMs: params.nowMs,
      expiresAtMs: params.nowMs + Math.max(40, params.durationMs),
      stopAndCleanup: wrappedCleanup,
    });

    return id;
  }

  public release(id: number): void {
    const rec = this.active.get(id);
    if (!rec) return;
    rec.stopAndCleanup();
  }

  public cancelByTag(tag: VoiceTag): number {
    let count = 0;
    for (const rec of Array.from(this.active.values())) {
      if (rec.tag === tag) {
        rec.stopAndCleanup();
        count += 1;
      }
    }
    return count;
  }

  public cancelAll(): number {
    let count = 0;
    for (const rec of Array.from(this.active.values())) {
      rec.stopAndCleanup();
      count += 1;
    }
    this.cooldowns.clear();
    return count;
  }

  public getStats(): VoicePoolStats {
    return {
      activeCount: this.active.size,
      maxVoices: this.maxVoices,
      createdNodes: this.createdNodes,
      disposedNodes: this.disposedNodes,
      stolenCount: this.stolenCount,
      debouncedCount: this.debouncedCount,
    };
  }
}
