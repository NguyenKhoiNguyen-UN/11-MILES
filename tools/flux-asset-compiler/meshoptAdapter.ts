import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer';
import {
  getAccessorElementByteSize,
  type GltfBufferViewJson,
  type GltfDocumentJson,
} from '../../src/assets/chunkedBinaryVerifier';
import type { GraphicsQualityPreset } from '../../src/rendering/graphicsPresets';
import type { MemoryReservationLedger } from '../../src/assets/memoryBudget';
import { buildGlbBinary } from './chunkedGlbProcessor';

export const MESHOPT_TOOL_VERSION = 'meshoptimizer@1.3.0 (MIT)' as const;

export interface MeshoptCompressionReport {
  readonly applied: boolean;
  readonly fallbackToUncompressed: boolean;
  readonly codecVersion: string;
  readonly preset: GraphicsQualityPreset;
  readonly quantizationUsed: boolean;
  readonly losslessVerified: boolean;
  readonly compressedBufferViewCount: number;
  readonly rawGeometryBytes: number;
  readonly compressedGeometryBytes: number;
  readonly compressionRatio: number;
  readonly estimatedDecodedPeakBytes: number;
  readonly decodeVerificationMs: number;
  readonly glbBytes: Uint8Array;
  readonly doc: GltfDocumentJson;
  readonly binBytes: Uint8Array;
  readonly notes: string;
}

export interface MeshoptDecodeRoundTripResult {
  readonly valid: boolean;
  readonly decodedBufferViews: number;
  readonly decodedTotalBytes: number;
  readonly decodeMs: number;
  readonly error?: string;
}

type MeshoptMode = 'ATTRIBUTES' | 'TRIANGLES' | 'INDICES';

/**
 * Classifies each bufferView for valid glTF `EXT_meshopt_compression` encoding.
 * Only encodes views with uniform, clean element sizes (`count * byteStride === byteLength`)
 * where `byteStride` is a multiple of 4 (for ATTRIBUTES) or 2/4 (for TRIANGLES/INDICES).
 */
function classifyBufferViewForMeshopt(
  doc: GltfDocumentJson,
  bvIndex: number,
  bv: GltfBufferViewJson,
): { eligible: true; mode: MeshoptMode; count: number; byteStride: number } | { eligible: false } {
  const accessors = (doc.accessors ?? []).filter((a) => a.bufferView === bvIndex);
  if (accessors.length === 0) return { eligible: false };

  // Check if this bufferView is used as triangle indices
  const indexAccIndices = new Set<number>();
  for (const mesh of doc.meshes ?? []) {
    for (const prim of mesh.primitives ?? []) {
      if (prim.indices !== undefined) indexAccIndices.add(prim.indices);
    }
  }

  const allAccessors = doc.accessors ?? [];
  const isIndexBv = accessors.every((acc) => indexAccIndices.has(allAccessors.indexOf(acc)));

  if (isIndexBv && accessors.length === 1) {
    const acc = accessors[0];
    const elemSize = getAccessorElementByteSize(acc);
    if ((elemSize === 2 || elemSize === 4) && acc.count > 0 && acc.count % 3 === 0 && (acc.byteOffset ?? 0) === 0 && acc.count * elemSize === bv.byteLength) {
      return {
        eligible: true,
        mode: 'TRIANGLES',
        count: acc.count,
        byteStride: elemSize,
      };
    }
    return { eligible: false };
  }

  // Vertex attributes: must have aligned 4-byte multiple stride and cover whole bufferView cleanly
  if (accessors.length === 1) {
    const acc = accessors[0];
    const elemSize = getAccessorElementByteSize(acc);
    const stride = bv.byteStride ?? elemSize;
    if (
      stride >= 4 &&
      stride <= 256 &&
      stride % 4 === 0 &&
      (acc.byteOffset ?? 0) === 0 &&
      acc.count > 0 &&
      acc.count * stride === bv.byteLength
    ) {
      return {
        eligible: true,
        mode: 'ATTRIBUTES',
        count: acc.count,
        byteStride: stride,
      };
    }
  } else if (bv.byteStride && bv.byteStride >= 4 && bv.byteStride <= 256 && bv.byteStride % 4 === 0) {
    const firstCount = accessors[0].count;
    const uniformCount = accessors.every((a) => a.count === firstCount);
    if (uniformCount && firstCount > 0 && firstCount * bv.byteStride === bv.byteLength) {
      return {
        eligible: true,
        mode: 'ATTRIBUTES',
        count: firstCount,
        byteStride: bv.byteStride,
      };
    }
  }

  return { eligible: false };
}

/**
 * Real `EXT_meshopt_compression` encoder + bit-exact round-trip verifier (FRE-41).
 *
 * - Uses `meshoptimizer@1.3.0` (`MeshoptEncoder.encodeGltfBuffer` + `MeshoptDecoder.decodeGltfBuffer`).
 * - Quantization is STRICTLY FORBIDDEN on `ultimate` (and disabled by default).
 * - Reserves decoded peak RAM via `MemoryReservationLedger` BEFORE encoding/decoding (never uses compressed size as RAM!).
 * - Verifies every single decoded byte against original source bytes; if ANY byte differs or Ultimate prefers
 *   uncompressed lossless repack, falls back cleanly to exact uncompressed GLB!
 */
export async function compressGlbWithMeshopt(
  sourceDoc: GltfDocumentJson,
  sourceBin: Uint8Array,
  options: {
    preset: GraphicsQualityPreset;
    allowQuantization?: boolean;
    /** When false on Ultimate, emits uncompressed exact GLB without invoking lossy paths. */
    enableOnUltimateLossless?: boolean;
    ledger?: MemoryReservationLedger;
  },
): Promise<MeshoptCompressionReport> {
  await MeshoptEncoder.ready;
  await MeshoptDecoder.ready;

  if (options.preset === 'ultimate' && options.allowQuantization) {
    throw new Error('FRE-41 invariant violation: quantization is strictly forbidden on Ultimate preset.');
  }

  // Reserve decoded peak memory before running encoder + decoder verification
  const decodedPeakBytes = sourceBin.byteLength * 2;
  let reservationId: string | null = null;
  if (options.ledger && decodedPeakBytes > 0) {
    const res = options.ledger.tryReserve({
      key: `meshopt_encode:${options.preset}`,
      bytes: { cpu: decodedPeakBytes, gpu: 0, unified: decodedPeakBytes },
      ownerId: 'compiler:meshopt',
    });
    if (!res.admitted || !res.reservation) {
      throw new Error(`BLOCKED_MEMORY_BUDGET: ${res.reason}`);
    }
    reservationId = res.reservation.reservationId;
  }

  try {
    if (options.preset === 'ultimate' && !options.enableOnUltimateLossless) {
      const uncompressedGlb = buildGlbBinary(sourceDoc, sourceBin);
      return {
        applied: false,
        fallbackToUncompressed: true,
        codecVersion: MESHOPT_TOOL_VERSION,
        preset: options.preset,
        quantizationUsed: false,
        losslessVerified: true,
        compressedBufferViewCount: 0,
        rawGeometryBytes: sourceBin.byteLength,
        compressedGeometryBytes: sourceBin.byteLength,
        compressionRatio: 1,
        estimatedDecodedPeakBytes: sourceBin.byteLength,
        decodeVerificationMs: 0,
        glbBytes: uncompressedGlb,
        doc: structuredClone(sourceDoc),
        binBytes: new Uint8Array(sourceBin),
        notes: 'Ultimate retained exact uncompressed lossless GLB payload.',
      };
    }

    const outDoc = structuredClone(sourceDoc);
    const srcBvs = sourceDoc.bufferViews ?? [];
    const outBvs = outDoc.bufferViews ?? [];

    const chunks: Uint8Array[] = [];
    let cursor = 0;
    let rawGeometryBytes = 0;
    let compressedGeometryBytes = 0;
    let compressedCount = 0;
    let decodeMs = 0;
    let allBitExact = true;

    const appendAligned = (data: Uint8Array): number => {
      const pad = (4 - (cursor % 4)) % 4;
      if (pad > 0) {
        chunks.push(new Uint8Array(pad));
        cursor += pad;
      }
      const offset = cursor;
      chunks.push(data);
      cursor += data.byteLength;
      return offset;
    };

    for (let i = 0; i < srcBvs.length; i++) {
      const bv = srcBvs[i];
      const srcOff = bv.byteOffset ?? 0;
      const rawSlice = sourceBin.subarray(srcOff, srcOff + bv.byteLength);
      const classification = classifyBufferViewForMeshopt(sourceDoc, i, bv);

      if (!classification.eligible) {
        const newOff = appendAligned(rawSlice);
        outBvs[i] = {
          ...outBvs[i],
          buffer: 0,
          byteOffset: newOff,
          byteLength: rawSlice.byteLength,
        };
        continue;
      }

      rawGeometryBytes += rawSlice.byteLength;

      // Real meshoptimizer EXT_meshopt_compression encode!
      const encoded = MeshoptEncoder.encodeGltfBuffer(
        rawSlice,
        classification.count,
        classification.byteStride,
        classification.mode,
      );

      // Immediate bit-exact round-trip decode verification!
      const t0 = performance.now();
      const decodedCheck = new Uint8Array(rawSlice.byteLength);
      MeshoptDecoder.decodeGltfBuffer(
        decodedCheck,
        classification.count,
        classification.byteStride,
        encoded,
        classification.mode,
      );
      decodeMs += performance.now() - t0;

      let exact = decodedCheck.byteLength === rawSlice.byteLength;
      if (exact) {
        for (let b = 0; b < rawSlice.byteLength; b++) {
          if (decodedCheck[b] !== rawSlice[b]) {
            exact = false;
            break;
          }
        }
      }

      if (!exact) {
        allBitExact = false;
        // Fallback for this bufferView to uncompressed exact bytes
        const newOff = appendAligned(rawSlice);
        outBvs[i] = {
          ...outBvs[i],
          buffer: 0,
          byteOffset: newOff,
          byteLength: rawSlice.byteLength,
        };
        compressedGeometryBytes += rawSlice.byteLength;
        continue;
      }

      const compOff = appendAligned(encoded);
      compressedGeometryBytes += encoded.byteLength;
      compressedCount += 1;

      // Per EXT_meshopt_compression spec: buffer 0 holds compressed payload; buffer 1 is fallback/virtual uncompressed buffer
      outBvs[i] = {
        ...outBvs[i],
        buffer: 1,
        byteOffset: 0,
        byteLength: rawSlice.byteLength,
        extensions: {
          ...(outBvs[i].extensions ?? {}),
          EXT_meshopt_compression: {
            buffer: 0,
            byteOffset: compOff,
            byteLength: encoded.byteLength,
            byteStride: classification.byteStride,
            count: classification.count,
            mode: classification.mode,
          },
        },
      };
    }

    // Concatenate output BIN chunk
    const outBin = new Uint8Array(cursor);
    let writePos = 0;
    for (const c of chunks) {
      outBin.set(c, writePos);
      writePos += c.byteLength;
    }

    if (compressedCount === 0 || (options.preset === 'ultimate' && !allBitExact)) {
      const uncompressedGlb = buildGlbBinary(sourceDoc, sourceBin);
      return {
        applied: false,
        fallbackToUncompressed: true,
        codecVersion: MESHOPT_TOOL_VERSION,
        preset: options.preset,
        quantizationUsed: false,
        losslessVerified: true,
        compressedBufferViewCount: 0,
        rawGeometryBytes: sourceBin.byteLength,
        compressedGeometryBytes: sourceBin.byteLength,
        compressionRatio: 1,
        estimatedDecodedPeakBytes: sourceBin.byteLength,
        decodeVerificationMs: Number(decodeMs.toFixed(3)),
        glbBytes: uncompressedGlb,
        doc: structuredClone(sourceDoc),
        binBytes: new Uint8Array(sourceBin),
        notes: 'No eligible bufferViews compressed or exactness check forced uncompressed fallback.',
      };
    }

    // Update buffers & extensions per EXT_meshopt_compression spec
    const maxUncompressedBv = Math.max(1, ...outBvs.map((b) => b.byteLength));
    outDoc.buffers = [
      { byteLength: outBin.byteLength },
      { byteLength: maxUncompressedBv, ...({ extensions: { EXT_meshopt_compression: { fallback: true } } } as Record<string, unknown>) },
    ];
    const extUsed = new Set(outDoc.extensionsUsed ?? []);
    const extReq = new Set(outDoc.extensionsRequired ?? []);
    extUsed.add('EXT_meshopt_compression');
    extReq.add('EXT_meshopt_compression');
    outDoc.extensionsUsed = Array.from(extUsed);
    outDoc.extensionsRequired = Array.from(extReq);

    const glbBytes = buildGlbBinary(outDoc, outBin);
    const ratio = rawGeometryBytes > 0 ? compressedGeometryBytes / rawGeometryBytes : 1;

    return {
      applied: true,
      fallbackToUncompressed: false,
      codecVersion: MESHOPT_TOOL_VERSION,
      preset: options.preset,
      quantizationUsed: false,
      losslessVerified: allBitExact,
      compressedBufferViewCount: compressedCount,
      rawGeometryBytes,
      compressedGeometryBytes,
      compressionRatio: Number(ratio.toFixed(4)),
      estimatedDecodedPeakBytes: sourceBin.byteLength,
      decodeVerificationMs: Number(decodeMs.toFixed(3)),
      glbBytes,
      doc: outDoc,
      binBytes: outBin,
      notes: `Encoded ${compressedCount} bufferView(s) with EXT_meshopt_compression (losslessVerified=${allBitExact}).`,
    };
  } finally {
    if (reservationId && options.ledger) {
      options.ledger.releaseReservation(reservationId);
    }
  }
}

/**
 * Decodes and validates all `EXT_meshopt_compression` bufferViews in a GLB document,
 * catching corrupted streams and invalid compressed metadata cleanly (FRE-41).
 */
export async function verifyMeshoptGlbDecode(
  doc: GltfDocumentJson,
  binBytes: Uint8Array,
): Promise<MeshoptDecodeRoundTripResult> {
  await MeshoptDecoder.ready;

  const t0 = performance.now();
  let decodedViews = 0;
  let decodedTotalBytes = 0;

  try {
    for (let i = 0; i < (doc.bufferViews ?? []).length; i++) {
      const bv = doc.bufferViews![i];
      const ext = bv.extensions?.EXT_meshopt_compression as
        | {
            buffer: number;
            byteOffset?: number;
            byteLength: number;
            byteStride: number;
            count: number;
            mode: MeshoptMode;
            filter?: 'NONE' | 'OCTAHEDRAL' | 'QUATERNION' | 'EXPONENTIAL';
          }
        | undefined;
      if (!ext) continue;

      const offset = ext.byteOffset ?? 0;
      if (
        !Number.isSafeInteger(offset) ||
        offset < 0 ||
        !Number.isSafeInteger(ext.byteLength) ||
        ext.byteLength <= 0 ||
        offset + ext.byteLength > binBytes.byteLength
      ) {
        return {
          valid: false,
          decodedBufferViews: decodedViews,
          decodedTotalBytes,
          decodeMs: Number((performance.now() - t0).toFixed(3)),
          error: `bufferView[${i}] EXT_meshopt_compression range out of bounds.`,
        };
      }

      const expectedOutBytes = ext.count * ext.byteStride;
      if (expectedOutBytes !== bv.byteLength) {
        return {
          valid: false,
          decodedBufferViews: decodedViews,
          decodedTotalBytes,
          decodeMs: Number((performance.now() - t0).toFixed(3)),
          error: `bufferView[${i}] count*byteStride (${expectedOutBytes}) != byteLength (${bv.byteLength}).`,
        };
      }

      const src = binBytes.subarray(offset, offset + ext.byteLength);
      const dst = new Uint8Array(expectedOutBytes);
      MeshoptDecoder.decodeGltfBuffer(dst, ext.count, ext.byteStride, src, ext.mode, ext.filter);
      decodedViews += 1;
      decodedTotalBytes += expectedOutBytes;
    }

    return {
      valid: true,
      decodedBufferViews: decodedViews,
      decodedTotalBytes,
      decodeMs: Number((performance.now() - t0).toFixed(3)),
    };
  } catch (err) {
    return {
      valid: false,
      decodedBufferViews: decodedViews,
      decodedTotalBytes,
      decodeMs: Number((performance.now() - t0).toFixed(3)),
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
