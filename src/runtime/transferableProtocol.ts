import type { MemoryReservationLedger } from '../assets/memoryBudget';

export const TRANSFER_PROTOCOL_VERSION = 1 as const;

export type BufferOwnershipState =
  | 'owned'
  | 'shared_readonly'
  | 'transferred_detached'
  | 'lost_on_crash'
  | 'disposed';

export interface TransferBufferRange {
  readonly viewId: string;
  /** Index into the deduplicated `buffers` array of the message. */
  readonly bufferIndex: number;
  readonly byteOffset: number;
  readonly byteLength: number;
  readonly elementByteAlignment: number;
  readonly expectedSha256?: string;
}

export interface TransferableJobMessage<TMeta extends Record<string, unknown> = Record<string, unknown>> {
  readonly protocolVersion: typeof TRANSFER_PROTOCOL_VERSION;
  readonly jobId: string;
  readonly generation: number;
  readonly metadata: TMeta;
  readonly buffers: readonly ArrayBuffer[];
  readonly ranges: readonly TransferBufferRange[];
  readonly transferMode: 'zero_copy_transfer' | 'reserved_slice_copy' | 'fallback_clone';
  readonly totalBytes: number;
  readonly metadataEstimatedBytes: number;
}

export interface TransferableReplyEnvelope<TMeta extends Record<string, unknown> = Record<string, unknown>> {
  readonly protocolVersion: typeof TRANSFER_PROTOCOL_VERSION;
  readonly jobId: string;
  readonly generation: number;
  readonly ok: boolean;
  readonly metadata?: TMeta;
  readonly buffers?: readonly ArrayBuffer[];
  readonly ranges?: readonly TransferBufferRange[];
  readonly error?: string;
}

export interface BufferDescriptorInput {
  readonly viewId: string;
  readonly view: ArrayBufferView;
  readonly elementByteAlignment?: number;
  /** True when the underlying ArrayBuffer backs a shared/live scene geometry or texture buffer. */
  readonly sharedLiveResource?: boolean;
  /** True when sender must keep its own readable copy after dispatch. */
  readonly retainSenderCopy?: boolean;
  readonly expectedSha256?: string;
}

export interface TransferPrepareOptions {
  readonly jobId: string;
  readonly generation: number;
  readonly metadata?: Record<string, unknown>;
  /** Set false to exercise non-transferable structured-clone fallback environments. */
  readonly supportsTransferables?: boolean;
  /** Optional ledger to reserve peak copy bytes when slicing/copying shared buffers. */
  readonly ledger?: MemoryReservationLedger;
  /** Maximum bounded metadata JSON byte estimate (prevents sending large blobs in metadata). */
  readonly maxMetadataBytes?: number;
}

export interface PreparedTransferEnvelope {
  readonly message: TransferableJobMessage;
  readonly transferList: ArrayBuffer[];
  readonly copiedBytes: number;
  readonly transferredBytes: number;
  readonly copyReservationIds: readonly string[];
  readonly ownedBufferIds: readonly string[];
}

export interface TransferProtocolDiagnostics {
  readonly totalMessagesPrepared: number;
  readonly totalBytesTransferred: number;
  readonly totalBytesCopied: number;
  readonly detachedMisuseCount: number;
  readonly staleRepliesDropped: number;
  readonly failedOwnershipTransitions: number;
  readonly crashLostBuffers: number;
  readonly lastMessageMetadataBytes: number;
  readonly trackedBuffers: number;
}

export class TransferProtocolError extends Error {
  public readonly code:
    | 'DETACHED_BUFFER'
    | 'SHARED_BUFFER_TRANSFER_FORBIDDEN'
    | 'INVALID_RANGE'
    | 'MISALIGNED_OFFSET'
    | 'METADATA_TOO_LARGE'
    | 'COPY_RESERVATION_DENIED'
    | 'INVALID_ENVELOPE'
    | 'STALE_REPLY';

  constructor(
    code: TransferProtocolError['code'],
    message: string,
  ) {
    super(message);
    this.name = 'TransferProtocolError';
    this.code = code;
  }
}

interface TrackedBufferRecord {
  readonly bufferId: string;
  readonly byteLength: number;
  readonly sharedLive: boolean;
  state: BufferOwnershipState;
  ownerId: string;
  generation: number;
  jobId: string | null;
}

const DEFAULT_MAX_METADATA_BYTES = 16 * 1024;

function isSharedArrayBufferLike(buf: ArrayBufferLike): boolean {
  return typeof SharedArrayBuffer !== 'undefined' && buf instanceof SharedArrayBuffer;
}

function estimateJsonMetadataBytes(meta: Record<string, unknown>): number {
  try {
    return new TextEncoder().encode(JSON.stringify(meta)).byteLength;
  } catch {
    return Number.POSITIVE_INFINITY;
  }
}

/**
 * Validates buffer range and element alignment BEFORE any transfer or copy (FRE-22).
 */
export function validateTransferRange(
  bufferByteLength: number,
  byteOffset: number,
  byteLength: number,
  elementByteAlignment = 1,
): void {
  if (
    !Number.isSafeInteger(bufferByteLength) ||
    bufferByteLength < 0 ||
    !Number.isSafeInteger(byteOffset) ||
    byteOffset < 0 ||
    !Number.isSafeInteger(byteLength) ||
    byteLength < 0
  ) {
    throw new TransferProtocolError(
      'INVALID_RANGE',
      `Invalid transfer buffer range: offset=${byteOffset}, length=${byteLength}, backing=${bufferByteLength}.`,
    );
  }
  if (byteOffset + byteLength > bufferByteLength) {
    throw new TransferProtocolError(
      'INVALID_RANGE',
      `Transfer buffer range [${byteOffset}, ${byteOffset + byteLength}) exceeds backing byteLength ${bufferByteLength}.`,
    );
  }
  if (!Number.isSafeInteger(elementByteAlignment) || elementByteAlignment <= 0) {
    throw new TransferProtocolError(
      'MISALIGNED_OFFSET',
      `Invalid elementByteAlignment=${elementByteAlignment}.`,
    );
  }
  if (byteOffset % elementByteAlignment !== 0 || byteLength % elementByteAlignment !== 0) {
    throw new TransferProtocolError(
      'MISALIGNED_OFFSET',
      `Range offset=${byteOffset} / length=${byteLength} is not aligned to ${elementByteAlignment} bytes.`,
    );
  }
}

/**
 * Runtime & Compiler Transferable ArrayBuffer Ownership Coordinator (FRE-22).
 *
 * Guarantees:
 * - Only owned, standalone `ArrayBuffer` instances are placed in the transfer list.
 * - Shared live geometry/texture buffers are NEVER transferred directly; if needed they copy
 *   only the required slice after reserving copy peak bytes in `MemoryReservationLedger`.
 * - Multiple views sharing one owned `ArrayBuffer` produce exactly ONE transfer list entry.
 * - After transfer, sender records are marked `transferred_detached`; subsequent sender access
 *   is rejected and counted (`detachedMisuseCount`).
 * - Receiver adopts the same logical ownership without double-counting in memory ledgers.
 * - On worker crash/termination, in-flight transferred buffers are classified `lost_on_crash`
 *   so callers retry from verified source bytes rather than a detached buffer.
 * - No `SharedArrayBuffer` or cross-origin isolation (`COOP/COEP`) required.
 */
export class TransferableBufferCoordinator {
  private readonly bufferByObject = new WeakMap<ArrayBuffer, string>();
  private readonly records = new Map<string, TrackedBufferRecord>();
  private seq = 1;

  private totalMessagesPrepared = 0;
  private totalBytesTransferred = 0;
  private totalBytesCopied = 0;
  private detachedMisuseCount = 0;
  private staleRepliesDropped = 0;
  private failedOwnershipTransitions = 0;
  private crashLostBuffers = 0;
  private lastMessageMetadataBytes = 0;

  public registerBuffer(
    buffer: ArrayBuffer,
    options: {
      ownerId: string;
      sharedLive?: boolean;
      generation?: number;
    },
  ): string {
    const existingId = this.bufferByObject.get(buffer);
    if (existingId) {
      const rec = this.records.get(existingId);
      if (rec && rec.state === 'transferred_detached') {
        this.detachedMisuseCount += 1;
        this.failedOwnershipTransitions += 1;
        throw new TransferProtocolError(
          'DETACHED_BUFFER',
          `Cannot re-register detached ArrayBuffer (${existingId}).`,
        );
      }
      return existingId;
    }

    const bufferId = `abuf_${this.seq++}`;
    this.bufferByObject.set(buffer, bufferId);
    this.records.set(bufferId, {
      bufferId,
      byteLength: buffer.byteLength,
      sharedLive: Boolean(options.sharedLive),
      state: options.sharedLive ? 'shared_readonly' : 'owned',
      ownerId: options.ownerId,
      generation: options.generation ?? 1,
      jobId: null,
    });
    return bufferId;
  }

  public getBufferState(buffer: ArrayBuffer): BufferOwnershipState | 'untracked' {
    const id = this.bufferByObject.get(buffer);
    if (!id) return 'untracked';
    return this.records.get(id)?.state ?? 'untracked';
  }

  public assertSenderReadable(buffer: ArrayBuffer): void {
    const id = this.bufferByObject.get(buffer);
    if (!id) return;
    const rec = this.records.get(id);
    if (!rec) return;
    if (rec.state === 'transferred_detached' || rec.state === 'lost_on_crash' || rec.state === 'disposed') {
      this.detachedMisuseCount += 1;
      throw new TransferProtocolError(
        'DETACHED_BUFFER',
        `Sender attempted to read buffer ${id} in state "${rec.state}".`,
      );
    }
    if (buffer.byteLength === 0 && rec.byteLength > 0) {
      rec.state = 'transferred_detached';
      this.detachedMisuseCount += 1;
      throw new TransferProtocolError(
        'DETACHED_BUFFER',
        `ArrayBuffer ${id} is physically detached (byteLength=0, expected=${rec.byteLength}).`,
      );
    }
  }

  /**
   * Prepares a versioned transferable job message with deduplicated transfer list,
   * strict range/alignment checks, bounded metadata, and copy-peak reservation when needed.
   */
  public prepareOutgoingMessage(
    descriptors: readonly BufferDescriptorInput[],
    options: TransferPrepareOptions,
  ): PreparedTransferEnvelope {
    const metadata = options.metadata ?? {};
    const maxMeta = options.maxMetadataBytes ?? DEFAULT_MAX_METADATA_BYTES;
    const metaBytes = estimateJsonMetadataBytes(metadata);
    if (!Number.isFinite(metaBytes) || metaBytes > maxMeta) {
      this.failedOwnershipTransitions += 1;
      throw new TransferProtocolError(
        'METADATA_TOO_LARGE',
        `Structured metadata size (${metaBytes} B) exceeds bounded limit (${maxMeta} B). Never send large buffers via JSON metadata.`,
      );
    }

    const supportsTransfer = options.supportsTransferables ?? true;
    const buffers: ArrayBuffer[] = [];
    const transferList: ArrayBuffer[] = [];
    const ranges: TransferBufferRange[] = [];
    const copyReservationIds: string[] = [];
    const ownedBufferIds: string[] = [];
    const backingToIndex = new Map<ArrayBuffer, number>();
    const pendingTransferIds: string[] = [];

    let copiedBytes = 0;
    let transferredBytes = 0;
    let sawCopy = false;
    let sawTransfer = false;

    try {
      for (const desc of descriptors) {
        const backing = desc.view.buffer;
        if (isSharedArrayBufferLike(backing)) {
          this.failedOwnershipTransitions += 1;
          throw new TransferProtocolError(
            'SHARED_BUFFER_TRANSFER_FORBIDDEN',
            `View "${desc.viewId}" is backed by SharedArrayBuffer; zero-copy transfer is forbidden.`,
          );
        }

        const ab = backing as ArrayBuffer;
        const align = desc.elementByteAlignment ?? ('BYTES_PER_ELEMENT' in desc.view ? Number((desc.view as Uint8Array).BYTES_PER_ELEMENT) || 1 : 1);

        // Ensure tracked & not already detached
        const trackedId = this.bufferByObject.get(ab);
        if (trackedId) {
          this.assertSenderReadable(ab);
        }
        const rec = trackedId ? this.records.get(trackedId) : undefined;
        const isShared = Boolean(desc.sharedLiveResource || rec?.sharedLive);
        if (isShared && !trackedId) {
          this.registerBuffer(ab, {
            ownerId: 'shared_scene',
            sharedLive: true,
            generation: options.generation,
          });
        }

        validateTransferRange(ab.byteLength, desc.view.byteOffset, desc.view.byteLength, align);

        const mustCopySlice = isShared || Boolean(desc.retainSenderCopy) || !supportsTransfer;

        if (mustCopySlice) {
          // Copy ONLY the required view slice, reserving copy peak in ledger if provided!
          const sliceLen = desc.view.byteLength;
          if (options.ledger && sliceLen > 0) {
            const res = options.ledger.tryReserve({
              key: `transfer_copy:${options.jobId}:${desc.viewId}`,
              bytes: { cpu: sliceLen, gpu: 0, unified: sliceLen },
              ownerId: `transfer:${options.jobId}`,
            });
            if (!res.admitted || !res.reservation) {
              this.failedOwnershipTransitions += 1;
              throw new TransferProtocolError(
                'COPY_RESERVATION_DENIED',
                `Cannot reserve ${sliceLen} bytes for slice copy of "${desc.viewId}": ${res.reason}`,
              );
            }
            copyReservationIds.push(res.reservation.reservationId);
          }

          const sliceCopy = ab.slice(desc.view.byteOffset, desc.view.byteOffset + sliceLen);
          const bufferIndex = buffers.length;
          buffers.push(sliceCopy);
          if (supportsTransfer) {
            transferList.push(sliceCopy);
          }
          const copyId = this.registerBuffer(sliceCopy, {
            ownerId: `transfer:${options.jobId}`,
            sharedLive: false,
            generation: options.generation,
          });
          pendingTransferIds.push(copyId);
          ownedBufferIds.push(copyId);
          ranges.push({
            viewId: desc.viewId,
            bufferIndex,
            byteOffset: 0,
            byteLength: sliceLen,
            elementByteAlignment: align,
            expectedSha256: desc.expectedSha256,
          });
          copiedBytes += sliceLen;
          if (supportsTransfer) {
            transferredBytes += sliceLen;
          }
          sawCopy = true;
        } else {
          // Zero-copy transfer of owned standalone ArrayBuffer; multiple views share ONE entry!
          let bufferIndex = backingToIndex.get(ab);
          if (bufferIndex === undefined) {
            const bufId =
              trackedId ??
              this.registerBuffer(ab, {
                ownerId: `sender:${options.jobId}`,
                sharedLive: false,
                generation: options.generation,
              });
            bufferIndex = buffers.length;
            backingToIndex.set(ab, bufferIndex);
            buffers.push(ab);
            transferList.push(ab);
            pendingTransferIds.push(bufId);
            ownedBufferIds.push(bufId);
            transferredBytes += ab.byteLength;
            sawTransfer = true;
          }
          ranges.push({
            viewId: desc.viewId,
            bufferIndex,
            byteOffset: desc.view.byteOffset,
            byteLength: desc.view.byteLength,
            elementByteAlignment: align,
            expectedSha256: desc.expectedSha256,
          });
        }
      }
    } catch (err) {
      // Roll back any copy reservations on validation failure so ledger leaks zero bytes
      if (options.ledger) {
        for (const resId of copyReservationIds) {
          options.ledger.releaseReservation(resId);
        }
      }
      throw err;
    }

    // Commit sender ownership transition -> detached for every transferred buffer
    for (const bufId of pendingTransferIds) {
      const rec = this.records.get(bufId);
      if (rec) {
        rec.state = supportsTransfer ? 'transferred_detached' : 'owned';
        rec.jobId = options.jobId;
        rec.generation = options.generation;
      }
    }

    const transferMode: TransferableJobMessage['transferMode'] = !supportsTransfer
      ? 'fallback_clone'
      : sawCopy && !sawTransfer
        ? 'reserved_slice_copy'
        : 'zero_copy_transfer';

    const totalBytes = buffers.reduce((sum, b) => sum + b.byteLength, 0);
    this.totalMessagesPrepared += 1;
    this.totalBytesTransferred += transferredBytes;
    this.totalBytesCopied += copiedBytes;
    this.lastMessageMetadataBytes = metaBytes;

    return {
      message: {
        protocolVersion: TRANSFER_PROTOCOL_VERSION,
        jobId: options.jobId,
        generation: options.generation,
        metadata,
        buffers,
        ranges,
        transferMode,
        totalBytes,
        metadataEstimatedBytes: metaBytes,
      },
      transferList,
      copiedBytes,
      transferredBytes,
      copyReservationIds,
      ownedBufferIds,
    };
  }

  /**
   * Receiver adopts transferred buffers under the SAME logical allocation (no double-count)
   * after validating envelope version, generation, and buffer ranges.
   */
  public adoptReceivedReply(
    reply: TransferableReplyEnvelope,
    expected: { jobId: string; generation: number; receiverOwnerId: string },
  ): {
    accepted: boolean;
    stale: boolean;
    reason?: string;
    views: Map<string, Uint8Array>;
  } {
    if (!reply || reply.protocolVersion !== TRANSFER_PROTOCOL_VERSION) {
      this.failedOwnershipTransitions += 1;
      return { accepted: false, stale: false, reason: 'Unsupported transfer protocol version.', views: new Map() };
    }
    if (reply.jobId !== expected.jobId || reply.generation !== expected.generation) {
      this.staleRepliesDropped += 1;
      // Mark any buffers attached to stale reply as disposed so they are never adopted
      for (const buf of reply.buffers ?? []) {
        const id = this.bufferByObject.get(buf);
        if (id) {
          const rec = this.records.get(id);
          if (rec) rec.state = 'disposed';
        }
      }
      return {
        accepted: false,
        stale: true,
        reason: `Stale reply (got job=${reply.jobId} gen=${reply.generation}, expected job=${expected.jobId} gen=${expected.generation}).`,
        views: new Map(),
      };
    }

    const buffers = reply.buffers ?? [];
    const ranges = reply.ranges ?? [];
    const views = new Map<string, Uint8Array>();

    for (const r of ranges) {
      const buf = buffers[r.bufferIndex];
      if (!buf) {
        this.failedOwnershipTransitions += 1;
        return { accepted: false, stale: false, reason: `Missing bufferIndex ${r.bufferIndex}.`, views: new Map() };
      }
      validateTransferRange(buf.byteLength, r.byteOffset, r.byteLength, r.elementByteAlignment);
      const id = this.bufferByObject.get(buf);
      if (id) {
        const rec = this.records.get(id);
        if (rec) {
          rec.state = 'owned';
          rec.ownerId = expected.receiverOwnerId;
          rec.generation = expected.generation;
        }
      } else {
        this.registerBuffer(buf, {
          ownerId: expected.receiverOwnerId,
          sharedLive: false,
          generation: expected.generation,
        });
      }
      views.set(r.viewId, new Uint8Array(buf, r.byteOffset, r.byteLength));
    }

    return { accepted: true, stale: false, views };
  }

  /**
   * Classifies all buffers transferred for a crashed/terminated worker job as `lost_on_crash`
   * so the caller knows to retry from the verified source rather than a detached sender buffer.
   */
  public markJobBuffersLostOnCrash(jobId: string): number {
    let count = 0;
    for (const rec of this.records.values()) {
      if (rec.jobId === jobId && rec.state === 'transferred_detached') {
        rec.state = 'lost_on_crash';
        count += 1;
      }
    }
    this.crashLostBuffers += count;
    return count;
  }

  public disposeBuffer(buffer: ArrayBuffer): void {
    const id = this.bufferByObject.get(buffer);
    if (!id) return;
    const rec = this.records.get(id);
    if (rec) {
      rec.state = 'disposed';
    }
  }

  public getDiagnostics(): TransferProtocolDiagnostics {
    return {
      totalMessagesPrepared: this.totalMessagesPrepared,
      totalBytesTransferred: this.totalBytesTransferred,
      totalBytesCopied: this.totalBytesCopied,
      detachedMisuseCount: this.detachedMisuseCount,
      staleRepliesDropped: this.staleRepliesDropped,
      failedOwnershipTransitions: this.failedOwnershipTransitions,
      crashLostBuffers: this.crashLostBuffers,
      lastMessageMetadataBytes: this.lastMessageMetadataBytes,
      trackedBuffers: this.records.size,
    };
  }
}
