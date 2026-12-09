export type BackpressureChannelId =
  | 'io_to_decode'
  | 'decode_to_upload'
  | 'upload_to_commit';

export interface BackpressureChannelConfig {
  readonly id: BackpressureChannelId;
  readonly maxItems: number;
  readonly lowItems: number;
  readonly maxBytes: number;
  readonly lowBytes: number;
}

export interface BackpressureCredit {
  readonly creditId: string;
  readonly channelId: BackpressureChannelId;
  readonly bytes: number;
  readonly bypassed: boolean;
  readonly released: boolean;
  release(): void;
}

export interface BackpressureChannelSnapshot {
  readonly id: BackpressureChannelId;
  readonly paused: boolean;
  readonly inFlightItems: number;
  readonly inFlightBytes: number;
  readonly maxItems: number;
  readonly lowItems: number;
  readonly maxBytes: number;
  readonly lowBytes: number;
  readonly availableItemCredits: number;
  readonly availableByteCredits: number;
  readonly pauseCount: number;
  readonly resumeCount: number;
  readonly rejectedAcquires: number;
  readonly peakInFlightBytes: number;
}

/**
 * Dual-Watermark Hysteretic Backpressure Channel (FRE-21).
 *
 * - Enforces BOTH item count AND buffered byte high/low watermarks so producers cannot
 *   flood downstream decode/upload stages.
 * - Enters `paused = true` at high watermark; resumes ONLY when BOTH items <= lowItems
 *   AND bytes <= lowBytes (prevents boundary flapping).
 * - Cleanup/release control operations bypass backpressure unconditionally.
 */
export class BackpressureChannel {
  public readonly id: BackpressureChannelId;
  private readonly maxItems: number;
  private readonly lowItems: number;
  private readonly maxBytes: number;
  private readonly lowBytes: number;

  private inFlightItems = 0;
  private inFlightBytes = 0;
  private paused = false;
  private pauseCount = 0;
  private resumeCount = 0;
  private rejectedAcquires = 0;
  private peakInFlightBytes = 0;
  private creditSeq = 1;

  private readonly resumeWaiters: Array<() => void> = [];

  constructor(config: BackpressureChannelConfig) {
    this.id = config.id;
    this.maxItems = Math.max(1, config.maxItems);
    this.lowItems = Math.max(0, Math.min(this.maxItems - 1, config.lowItems));
    this.maxBytes = Math.max(1024, config.maxBytes);
    this.lowBytes = Math.max(0, Math.min(this.maxBytes - 1, config.lowBytes));
  }

  public isPaused(): boolean {
    return this.paused;
  }

  public getAvailableItemCredits(): number {
    if (this.paused) return 0;
    return Math.max(0, this.maxItems - this.inFlightItems);
  }

  public getAvailableByteCredits(): number {
    if (this.paused) return 0;
    return Math.max(0, this.maxBytes - this.inFlightBytes);
  }

  /**
   * Attempts to acquire a downstream pipeline credit for `bytes`.
   * Returns `null` if paused or if admitting `bytes` would breach item/byte ceilings
   * (unless the channel is completely empty, in which case a single oversized item is allowed
   * exclusively and pauses downstream until drained so large valid assets never deadlock).
   */
  public tryAcquireCredit(
    bytes: number,
    options?: { isCleanup?: boolean },
  ): BackpressureCredit | null {
    const safeBytes = Math.max(0, Math.round(Number.isFinite(bytes) ? bytes : 0));

    if (options?.isCleanup) {
      let released = false;
      return {
        creditId: `bp_cleanup_${this.creditSeq++}`,
        channelId: this.id,
        bytes: 0,
        bypassed: true,
        get released() {
          return released;
        },
        release: () => {
          released = true;
        },
      };
    }

    if (this.paused) {
      this.rejectedAcquires += 1;
      return null;
    }

    const isEmptyExclusive = this.inFlightItems === 0 && this.inFlightBytes === 0;
    const fitsItems = this.inFlightItems + 1 <= this.maxItems;
    const fitsBytes = this.inFlightBytes + safeBytes <= this.maxBytes;

    if (!isEmptyExclusive && (!fitsItems || !fitsBytes)) {
      this.enterPausedState();
      this.rejectedAcquires += 1;
      return null;
    }

    this.inFlightItems += 1;
    this.inFlightBytes += safeBytes;
    if (this.inFlightBytes > this.peakInFlightBytes) {
      this.peakInFlightBytes = this.inFlightBytes;
    }

    if (this.inFlightItems >= this.maxItems || this.inFlightBytes >= this.maxBytes) {
      this.enterPausedState();
    }

    const creditId = `bp_${this.id}_${this.creditSeq++}`;
    let released = false;
    return {
      creditId,
      channelId: this.id,
      bytes: safeBytes,
      bypassed: false,
      get released() {
        return released;
      },
      release: () => {
        if (released) return;
        released = true;
        this.inFlightItems = Math.max(0, this.inFlightItems - 1);
        this.inFlightBytes = Math.max(0, this.inFlightBytes - safeBytes);
        this.checkResume();
      },
    };
  }

  /**
   * Waits asynchronously until the channel resumes (or aborts cleanly via `AbortSignal`).
   */
  public waitUntilResumed(signal?: AbortSignal): Promise<void> {
    if (!this.paused) return Promise.resolve();
    if (signal?.aborted) {
      return Promise.reject(new Error(`Backpressure wait on "${this.id}" aborted.`));
    }

    return new Promise<void>((resolve, reject) => {
      const onResume = (): void => {
        signal?.removeEventListener('abort', onAbort);
        resolve();
      };
      const onAbort = (): void => {
        const idx = this.resumeWaiters.indexOf(onResume);
        if (idx >= 0) this.resumeWaiters.splice(idx, 1);
        reject(new Error(`Backpressure wait on "${this.id}" aborted.`));
      };
      this.resumeWaiters.push(onResume);
      signal?.addEventListener('abort', onAbort, { once: true });
    });
  }

  private enterPausedState(): void {
    if (!this.paused) {
      this.paused = true;
      this.pauseCount += 1;
    }
  }

  private checkResume(): void {
    if (!this.paused) return;
    if (this.inFlightItems <= this.lowItems && this.inFlightBytes <= this.lowBytes) {
      this.paused = false;
      this.resumeCount += 1;
      const waiters = this.resumeWaiters.splice(0, this.resumeWaiters.length);
      for (const w of waiters) {
        w();
      }
    }
  }

  public getSnapshot(): BackpressureChannelSnapshot {
    return {
      id: this.id,
      paused: this.paused,
      inFlightItems: this.inFlightItems,
      inFlightBytes: this.inFlightBytes,
      maxItems: this.maxItems,
      lowItems: this.lowItems,
      maxBytes: this.maxBytes,
      lowBytes: this.lowBytes,
      availableItemCredits: this.getAvailableItemCredits(),
      availableByteCredits: this.getAvailableByteCredits(),
      pauseCount: this.pauseCount,
      resumeCount: this.resumeCount,
      rejectedAcquires: this.rejectedAcquires,
      peakInFlightBytes: this.peakInFlightBytes,
    };
  }
}

export interface BoundedStreamConsumeResult {
  readonly chunksProcessed: number;
  readonly bytesProcessed: number;
  readonly aborted: boolean;
  readonly pauseEventsObserved: number;
}

/**
 * Bounded stream consumer that respects `BackpressureChannel` watermarks and `AbortSignal`
 * cancellation, guaranteeing zero leaked credits on completion, error, or abort (FRE-21).
 */
export async function consumeBoundedStream<TChunk extends { byteLength: number }>(
  source: AsyncIterable<TChunk> | Iterable<TChunk>,
  channel: BackpressureChannel,
  onChunk: (chunk: TChunk, credit: BackpressureCredit) => Promise<void> | void,
  options?: { signal?: AbortSignal },
): Promise<BoundedStreamConsumeResult> {
  let chunksProcessed = 0;
  let bytesProcessed = 0;
  let pauseEventsObserved = 0;

  for await (const chunk of source) {
    if (options?.signal?.aborted) {
      return {
        chunksProcessed,
        bytesProcessed,
        aborted: true,
        pauseEventsObserved,
      };
    }

    let credit = channel.tryAcquireCredit(chunk.byteLength);
    while (!credit) {
      pauseEventsObserved += 1;
      try {
        await channel.waitUntilResumed(options?.signal);
      } catch {
        return {
          chunksProcessed,
          bytesProcessed,
          aborted: true,
          pauseEventsObserved,
        };
      }
      credit = channel.tryAcquireCredit(chunk.byteLength);
    }

    try {
      await onChunk(chunk, credit);
      chunksProcessed += 1;
      bytesProcessed += chunk.byteLength;
    } finally {
      credit.release();
    }
  }

  return {
    chunksProcessed,
    bytesProcessed,
    aborted: false,
    pauseEventsObserved,
  };
}

export interface BackpressurePipelineSnapshot {
  readonly anyPaused: boolean;
  readonly channels: Readonly<Record<BackpressureChannelId, BackpressureChannelSnapshot>>;
}

const MB = 1024 * 1024;

/**
 * Pipeline coordinator uniting `io_to_decode`, `decode_to_upload`, and `upload_to_commit`
 * backpressure channels (FRE-21).
 */
export class BackpressurePipeline {
  public readonly channels: Readonly<Record<BackpressureChannelId, BackpressureChannel>>;

  constructor(overrides?: Partial<Record<BackpressureChannelId, Partial<BackpressureChannelConfig>>>) {
    this.channels = {
      io_to_decode: new BackpressureChannel({
        id: 'io_to_decode',
        maxItems: 4,
        lowItems: 2,
        maxBytes: 24 * MB,
        lowBytes: 12 * MB,
        ...overrides?.io_to_decode,
      }),
      decode_to_upload: new BackpressureChannel({
        id: 'decode_to_upload',
        maxItems: 3,
        lowItems: 1,
        maxBytes: 32 * MB,
        lowBytes: 16 * MB,
        ...overrides?.decode_to_upload,
      }),
      upload_to_commit: new BackpressureChannel({
        id: 'upload_to_commit',
        maxItems: 3,
        lowItems: 1,
        maxBytes: 32 * MB,
        lowBytes: 16 * MB,
        ...overrides?.upload_to_commit,
      }),
    };
  }

  public isAnyPaused(): boolean {
    return (
      this.channels.io_to_decode.isPaused() ||
      this.channels.decode_to_upload.isPaused() ||
      this.channels.upload_to_commit.isPaused()
    );
  }

  public getSnapshot(): BackpressurePipelineSnapshot {
    return {
      anyPaused: this.isAnyPaused(),
      channels: {
        io_to_decode: this.channels.io_to_decode.getSnapshot(),
        decode_to_upload: this.channels.decode_to_upload.getSnapshot(),
        upload_to_commit: this.channels.upload_to_commit.getSnapshot(),
      },
    };
  }
}
