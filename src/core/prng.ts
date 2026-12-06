/**
 * Deterministic 32-bit FNV-1a string hash for seeding PRNG streams.
 */
export function hashSeed(input: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

export const hashString32 = hashSeed;

/**
 * Mulberry32 deterministic PRNG. Resettable and completely decoupled from Math.random().
 */
export class SeededRandom {
  private readonly initialState: number;
  private state: number;

  constructor(seed: string | number) {
    this.initialState = typeof seed === 'number' ? seed >>> 0 : hashSeed(seed);
    this.state = this.initialState;
  }

  public next(): number {
    let t = (this.state += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  public range(min: number, max: number): number {
    return min + this.next() * (max - min);
  }

  public int(minInclusive: number, maxInclusive: number): number {
    return Math.floor(this.range(minInclusive, maxInclusive + 1));
  }

  public chance(probability: number): boolean {
    return this.next() < probability;
  }

  public reset(): void {
    this.state = this.initialState;
  }
}

export type RandomStreamKey = 'terrain' | 'decor' | 'event' | 'audio';

/**
 * Isolated deterministic PRNG streams so render/audio randomness never perturbs terrain or story events.
 */
export class RandomStreams {
  private worldSeed: string;
  private streams: Record<RandomStreamKey, SeededRandom>;

  constructor(worldSeed: string) {
    this.worldSeed = worldSeed;
    this.streams = this.buildStreams(worldSeed);
  }

  private buildStreams(seed: string): Record<RandomStreamKey, SeededRandom> {
    return {
      terrain: new SeededRandom(`${seed}::terrain`),
      decor: new SeededRandom(`${seed}::decor`),
      event: new SeededRandom(`${seed}::event`),
      audio: new SeededRandom(`${seed}::audio`),
    };
  }

  public getSeed(): string {
    return this.worldSeed;
  }

  public get(stream: RandomStreamKey): SeededRandom {
    return this.streams[stream];
  }

  public reset(newSeed?: string): void {
    if (newSeed !== undefined) {
      this.worldSeed = newSeed;
    }
    this.streams = this.buildStreams(this.worldSeed);
  }
}

export { SeededRandom as SeededRng };
