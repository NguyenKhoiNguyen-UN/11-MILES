/**
 * FRE-32 — Shared Chunked GLB / glTF Binary Structural Validator & Bounded Slice Reader.
 *
 * Pure TypeScript (zero Node.js imports) so it runs identically in both:
 * - Offline standalone Node.js/Windows Asset Compiler (`tools/flux-asset-compiler/`)
 * - Browser runtime verification (`AssetManager`)
 */

export const GLB_MAGIC = 0x46546c67; // 'glTF'
export const GLB_VERSION_2 = 2;
export const GLB_CHUNK_JSON = 0x4e4f534a; // 'JSON'
export const GLB_CHUNK_BIN = 0x004e4942; // 'BIN\0'

export const DEFAULT_MAX_CHUNK_BYTES = 1024 * 1024; // 1 MiB configurable bound

export const SUPPORTED_RUNTIME_GLTF_EXTENSIONS = new Set<string>([
  'KHR_materials_unlit',
  'KHR_materials_emissive_strength',
  'KHR_materials_ior',
  'KHR_materials_specular',
  'KHR_texture_transform',
  'KHR_texture_basisu',
  'KHR_mesh_quantization',
  'EXT_meshopt_compression',
  'EXT_texture_webp',
]);

export interface GlbHeaderInfo {
  readonly magic: number;
  readonly version: number;
  readonly totalLength: number;
  readonly jsonChunkLength: number;
  readonly jsonChunkOffset: number;
  readonly binChunkOffset: number | null;
  readonly binChunkLength: number;
}

export interface GltfBufferViewJson {
  buffer: number;
  byteOffset?: number;
  byteLength: number;
  byteStride?: number;
  target?: number;
  extensions?: Record<string, unknown>;
}

export interface GltfAccessorSparseJson {
  count: number;
  indices: {
    bufferView: number;
    byteOffset?: number;
    componentType: number;
  };
  values: {
    bufferView: number;
    byteOffset?: number;
  };
}

export interface GltfAccessorJson {
  bufferView?: number;
  byteOffset?: number;
  componentType: number;
  normalized?: boolean;
  count: number;
  type: 'SCALAR' | 'VEC2' | 'VEC3' | 'VEC4' | 'MAT2' | 'MAT3' | 'MAT4';
  max?: number[];
  min?: number[];
  sparse?: GltfAccessorSparseJson;
}

export interface GltfPrimitiveJson {
  attributes: Record<string, number>;
  indices?: number;
  material?: number;
  mode?: number;
  targets?: Record<string, number>[];
}

export interface GltfMeshJson {
  name?: string;
  primitives: GltfPrimitiveJson[];
  weights?: number[];
}

export interface GltfNodeJson {
  name?: string;
  mesh?: number;
  skin?: number;
  children?: number[];
  translation?: [number, number, number];
  rotation?: [number, number, number, number];
  scale?: [number, number, number];
  matrix?: number[];
}

export interface GltfDocumentJson {
  asset: { version: string; generator?: string };
  scene?: number;
  scenes?: { name?: string; nodes?: number[] }[];
  nodes?: GltfNodeJson[];
  meshes?: GltfMeshJson[];
  materials?: Record<string, unknown>[];
  textures?: { source?: number; sampler?: number; extensions?: Record<string, unknown> }[];
  images?: { uri?: string; mimeType?: string; bufferView?: number; name?: string }[];
  samplers?: Record<string, unknown>[];
  accessors?: GltfAccessorJson[];
  bufferViews?: GltfBufferViewJson[];
  buffers?: { uri?: string; byteLength: number }[];
  skins?: Record<string, unknown>[];
  animations?: Record<string, unknown>[];
  extensionsUsed?: string[];
  extensionsRequired?: string[];
}

export interface GlbValidationIssue {
  readonly code:
    | 'INVALID_HEADER'
    | 'UNSUPPORTED_REQUIRED_EXTENSION'
    | 'BUFFER_VIEW_OUT_OF_BOUNDS'
    | 'ACCESSOR_OUT_OF_BOUNDS'
    | 'INVALID_STRIDE'
    | 'SPARSE_OUT_OF_BOUNDS'
    | 'INDEX_OUT_OF_RANGE'
    | 'NON_FINITE_FLOAT';
  readonly message: string;
}

export interface GlbStructuralValidationResult {
  readonly valid: boolean;
  readonly issues: readonly GlbValidationIssue[];
  readonly totalTriangles: number;
  readonly hasSkinning: boolean;
  readonly hasMorphTargets: boolean;
  readonly extensionsUsed: readonly string[];
  readonly extensionsRequired: readonly string[];
}

export function getComponentByteSize(componentType: number): number {
  switch (componentType) {
    case 5120: // BYTE
    case 5121: // UNSIGNED_BYTE
      return 1;
    case 5122: // SHORT
    case 5123: // UNSIGNED_SHORT
      return 2;
    case 5125: // UNSIGNED_INT
    case 5126: // FLOAT
      return 4;
    default:
      return 0;
  }
}

export function getAccessorComponentCount(type: GltfAccessorJson['type']): number {
  switch (type) {
    case 'SCALAR':
      return 1;
    case 'VEC2':
      return 2;
    case 'VEC3':
      return 3;
    case 'VEC4':
    case 'MAT2':
      return 4;
    case 'MAT3':
      return 9;
    case 'MAT4':
      return 16;
    default:
      return 0;
  }
}

export function getAccessorElementByteSize(accessor: GltfAccessorJson): number {
  return getComponentByteSize(accessor.componentType) * getAccessorComponentCount(accessor.type);
}

/**
 * Parses the 20-byte GLB header + JSON chunk header without allocating or copying the BIN chunk.
 */
export function parseGlbHeaderFromPrefix(prefix: Uint8Array, actualFileByteLength: number): GlbHeaderInfo {
  if (prefix.byteLength < 20) {
    throw new Error(`GLB prefix too small (${prefix.byteLength} bytes; need at least 20).`);
  }
  const dv = new DataView(prefix.buffer, prefix.byteOffset, prefix.byteLength);
  const magic = dv.getUint32(0, true);
  const version = dv.getUint32(4, true);
  const totalLength = dv.getUint32(8, true);

  if (magic !== GLB_MAGIC) {
    throw new Error(`Invalid GLB magic 0x${magic.toString(16)} (expected 0x${GLB_MAGIC.toString(16)}).`);
  }
  if (version !== GLB_VERSION_2) {
    throw new Error(`Unsupported GLB version ${version} (expected 2).`);
  }
  if (totalLength > actualFileByteLength || totalLength < 20) {
    throw new Error(`GLB header totalLength (${totalLength}) invalid for file length (${actualFileByteLength}).`);
  }

  const jsonChunkLength = dv.getUint32(12, true);
  const jsonChunkType = dv.getUint32(16, true);
  if (jsonChunkType !== GLB_CHUNK_JSON) {
    throw new Error(`First GLB chunk is not JSON (got 0x${jsonChunkType.toString(16)}).`);
  }
  const jsonChunkOffset = 20;
  if (jsonChunkOffset + jsonChunkLength > totalLength) {
    throw new Error(`GLB JSON chunk (${jsonChunkLength} B) exceeds totalLength (${totalLength} B).`);
  }

  const afterJson = jsonChunkOffset + jsonChunkLength;
  let binChunkOffset: number | null = null;
  let binChunkLength = 0;

  if (afterJson + 8 <= totalLength && prefix.byteLength >= afterJson + 8) {
    const nextLen = dv.getUint32(afterJson, true);
    const nextType = dv.getUint32(afterJson + 4, true);
    if (nextType === GLB_CHUNK_BIN) {
      binChunkOffset = afterJson + 8;
      binChunkLength = nextLen;
      if (binChunkOffset + binChunkLength > totalLength) {
        throw new Error(`GLB BIN chunk exceeds totalLength (${binChunkOffset + binChunkLength} > ${totalLength}).`);
      }
    }
  }

  return {
    magic,
    version,
    totalLength,
    jsonChunkLength,
    jsonChunkOffset,
    binChunkOffset,
    binChunkLength,
  };
}

/**
 * Validates glTF JSON structural bounds, bufferViews, strides, sparse accessors, and extensions
 * BEFORE allocating decoder or GPU buffers (FRE-32).
 */
export function validateGltfJsonStructure(
  doc: GltfDocumentJson,
  bufferByteLengths: readonly number[],
  options?: { allowedExtensions?: ReadonlySet<string> },
): GlbStructuralValidationResult {
  const issues: GlbValidationIssue[] = [];
  const allowed = options?.allowedExtensions ?? SUPPORTED_RUNTIME_GLTF_EXTENSIONS;

  const extensionsUsed = [...(doc.extensionsUsed ?? [])];
  const extensionsRequired = [...(doc.extensionsRequired ?? [])];

  for (const ext of extensionsRequired) {
    if (!allowed.has(ext)) {
      issues.push({
        code: 'UNSUPPORTED_REQUIRED_EXTENSION',
        message: `Unsupported required glTF extension "${ext}" cannot be silently deleted.`,
      });
    }
  }

  const bufferViews = doc.bufferViews ?? [];
  for (let i = 0; i < bufferViews.length; i++) {
    const bv = bufferViews[i];
    const hasMeshopt = Boolean(bv.extensions && 'EXT_meshopt_compression' in bv.extensions);
    if (hasMeshopt) {
      // Compressed meshopt bufferView may point to a fallback/empty base buffer; validated separately.
      const ext = bv.extensions!.EXT_meshopt_compression as Record<string, unknown>;
      const compOffset = Number(ext.byteOffset ?? 0);
      const compLen = Number(ext.byteLength ?? -1);
      const compBuf = Number(ext.buffer ?? -1);
      const compBufLen = bufferByteLengths[compBuf];
      if (
        compBufLen === undefined ||
        !Number.isSafeInteger(compOffset) ||
        compOffset < 0 ||
        !Number.isSafeInteger(compLen) ||
        compLen <= 0 ||
        compOffset + compLen > compBufLen
      ) {
        issues.push({
          code: 'BUFFER_VIEW_OUT_OF_BOUNDS',
          message: `Meshopt bufferView[${i}] compressed range [${compOffset}, ${compOffset + compLen}) out of bounds for buffer[${compBuf}] (${compBufLen ?? 'missing'}).`,
        });
      }
      continue;
    }

    const bufLen = bufferByteLengths[bv.buffer];
    const offset = bv.byteOffset ?? 0;
    if (
      bufLen === undefined ||
      !Number.isSafeInteger(offset) ||
      offset < 0 ||
      !Number.isSafeInteger(bv.byteLength) ||
      bv.byteLength < 0 ||
      offset + bv.byteLength > bufLen
    ) {
      issues.push({
        code: 'BUFFER_VIEW_OUT_OF_BOUNDS',
        message: `bufferView[${i}] [${offset}, ${offset + bv.byteLength}) exceeds buffer[${bv.buffer}] (${bufLen ?? 'missing'}).`,
      });
    }
    if (bv.byteStride !== undefined && (!Number.isSafeInteger(bv.byteStride) || bv.byteStride < 4 || bv.byteStride > 252 || bv.byteStride % 4 !== 0)) {
      issues.push({
        code: 'INVALID_STRIDE',
        message: `bufferView[${i}] has invalid byteStride ${bv.byteStride}.`,
      });
    }
  }

  const accessors = doc.accessors ?? [];
  for (let i = 0; i < accessors.length; i++) {
    const acc = accessors[i];
    const elemSize = getAccessorElementByteSize(acc);
    if (elemSize <= 0 || !Number.isSafeInteger(acc.count) || acc.count < 0) {
      issues.push({
        code: 'ACCESSOR_OUT_OF_BOUNDS',
        message: `accessor[${i}] has invalid componentType/type/count.`,
      });
      continue;
    }

    if (acc.bufferView !== undefined) {
      const bv = bufferViews[acc.bufferView];
      if (!bv) {
        issues.push({
          code: 'ACCESSOR_OUT_OF_BOUNDS',
          message: `accessor[${i}] references missing bufferView[${acc.bufferView}].`,
        });
      } else {
        const accOffset = acc.byteOffset ?? 0;
        const stride = bv.byteStride ?? elemSize;
        if (stride < elemSize) {
          issues.push({
            code: 'INVALID_STRIDE',
            message: `accessor[${i}] element size (${elemSize}) exceeds bufferView[${acc.bufferView}] byteStride (${stride}).`,
          });
        } else if (acc.count > 0) {
          const requiredEnd = accOffset + (acc.count - 1) * stride + elemSize;
          if (accOffset < 0 || requiredEnd > bv.byteLength) {
            issues.push({
              code: 'ACCESSOR_OUT_OF_BOUNDS',
              message: `accessor[${i}] range [${accOffset}, ${requiredEnd}) exceeds bufferView[${acc.bufferView}] length (${bv.byteLength}).`,
            });
          }
        }
      }
    }

    if (acc.sparse) {
      const sp = acc.sparse;
      if (!Number.isSafeInteger(sp.count) || sp.count < 0 || sp.count > acc.count) {
        issues.push({
          code: 'SPARSE_OUT_OF_BOUNDS',
          message: `accessor[${i}].sparse.count (${sp.count}) invalid for accessor count (${acc.count}).`,
        });
      } else {
        const idxBv = bufferViews[sp.indices.bufferView];
        const valBv = bufferViews[sp.values.bufferView];
        const idxCompSize = getComponentByteSize(sp.indices.componentType);
        if (!idxBv || idxCompSize <= 0) {
          issues.push({
            code: 'SPARSE_OUT_OF_BOUNDS',
            message: `accessor[${i}].sparse.indices references invalid bufferView or componentType.`,
          });
        } else {
          const idxEnd = (sp.indices.byteOffset ?? 0) + sp.count * idxCompSize;
          if (idxEnd > idxBv.byteLength) {
            issues.push({
              code: 'SPARSE_OUT_OF_BOUNDS',
              message: `accessor[${i}].sparse.indices end (${idxEnd}) exceeds bufferView length (${idxBv.byteLength}).`,
            });
          }
        }
        if (!valBv) {
          issues.push({
            code: 'SPARSE_OUT_OF_BOUNDS',
            message: `accessor[${i}].sparse.values references missing bufferView.`,
          });
        } else {
          const valEnd = (sp.values.byteOffset ?? 0) + sp.count * elemSize;
          if (valEnd > valBv.byteLength) {
            issues.push({
              code: 'SPARSE_OUT_OF_BOUNDS',
              message: `accessor[${i}].sparse.values end (${valEnd}) exceeds bufferView length (${valBv.byteLength}).`,
            });
          }
        }
      }
    }
  }

  let totalTriangles = 0;
  let hasMorphTargets = false;
  for (const mesh of doc.meshes ?? []) {
    for (const prim of mesh.primitives ?? []) {
      if (prim.targets && prim.targets.length > 0) {
        hasMorphTargets = true;
      }
      const mode = prim.mode ?? 4; // 4 = TRIANGLES
      if (mode === 4) {
        if (prim.indices !== undefined && accessors[prim.indices]) {
          totalTriangles += Math.floor(accessors[prim.indices].count / 3);
        } else if (prim.attributes.POSITION !== undefined && accessors[prim.attributes.POSITION]) {
          totalTriangles += Math.floor(accessors[prim.attributes.POSITION].count / 3);
        }
      }
    }
  }

  return {
    valid: issues.length === 0,
    issues,
    totalTriangles,
    hasSkinning: Boolean((doc.skins?.length ?? 0) > 0 || (doc.nodes ?? []).some((n) => n.skin !== undefined)),
    hasMorphTargets,
    extensionsUsed,
    extensionsRequired,
  };
}

/**
 * Validates concrete index bounds and float finiteness on an already-materialized accessor buffer.
 */
export function validateAccessorPayloadValues(
  accessor: GltfAccessorJson,
  rawBytes: Uint8Array,
  byteStride?: number,
  options?: { maxVertexIndex?: number },
): GlbValidationIssue[] {
  const issues: GlbValidationIssue[] = [];
  const elemSize = getAccessorElementByteSize(accessor);
  const compCount = getAccessorComponentCount(accessor.type);
  const compSize = getComponentByteSize(accessor.componentType);
  const stride = byteStride ?? elemSize;
  const dv = new DataView(rawBytes.buffer, rawBytes.byteOffset, rawBytes.byteLength);

  for (let i = 0; i < accessor.count; i++) {
    const base = i * stride;
    if (base + elemSize > rawBytes.byteLength) {
      issues.push({
        code: 'ACCESSOR_OUT_OF_BOUNDS',
        message: `Element ${i} out of accessor byte range.`,
      });
      break;
    }

    if (accessor.componentType === 5126) {
      // FLOAT
      for (let c = 0; c < compCount; c++) {
        const val = dv.getFloat32(base + c * 4, true);
        if (!Number.isFinite(val)) {
          issues.push({
            code: 'NON_FINITE_FLOAT',
            message: `Non-finite float value (${val}) at element ${i}, component ${c}.`,
          });
          return issues;
        }
      }
    } else if (options?.maxVertexIndex !== undefined && compCount === 1) {
      let idx = 0;
      if (compSize === 1) idx = dv.getUint8(base);
      else if (compSize === 2) idx = dv.getUint16(base, true);
      else if (compSize === 4) idx = dv.getUint32(base, true);
      if (idx >= options.maxVertexIndex) {
        issues.push({
          code: 'INDEX_OUT_OF_RANGE',
          message: `Vertex index ${idx} at element ${i} exceeds vertex count ${options.maxVertexIndex}.`,
        });
        return issues;
      }
    }
  }

  return issues;
}

/**
 * Async bounded-chunk reader abstraction (FRE-32) used by compiler file streams and runtime chunk verifiers.
 */
export interface BoundedBinarySource {
  readonly byteLength: number;
  readRange(offset: number, length: number, signal?: AbortSignal): Promise<Uint8Array>;
}

/**
 * Copies a byte range from `source` to `onChunk` in bounded blocks (`<= maxChunkBytes`),
 * aligning each read to `alignmentBytes` when specified so interleaved strides never split records mid-chunk.
 */
export async function processBoundedBinaryRange(
  source: BoundedBinarySource,
  startOffset: number,
  totalBytes: number,
  onChunk: (chunk: Uint8Array, chunkOffsetInRange: number) => Promise<void> | void,
  options?: {
    maxChunkBytes?: number;
    alignmentBytes?: number;
    signal?: AbortSignal;
  },
): Promise<{
  readonly bytesProcessed: number;
  readonly chunkCount: number;
  readonly maxChunkObserved: number;
}> {
  const maxChunk = Math.max(16, Math.floor(options?.maxChunkBytes ?? DEFAULT_MAX_CHUNK_BYTES));
  const align = Math.max(1, Math.floor(options?.alignmentBytes ?? 1));
  const alignedBlock = maxChunk >= align ? Math.floor(maxChunk / align) * align : align;

  if (startOffset < 0 || totalBytes < 0 || startOffset + totalBytes > source.byteLength) {
    throw new Error(
      `Requested binary range [${startOffset}, ${startOffset + totalBytes}) exceeds source byteLength ${source.byteLength}.`,
    );
  }

  let processed = 0;
  let chunkCount = 0;
  let maxChunkObserved = 0;

  while (processed < totalBytes) {
    if (options?.signal?.aborted) {
      throw new Error('Chunked binary processing aborted.');
    }
    const remaining = totalBytes - processed;
    const len = Math.min(remaining, alignedBlock);
    const chunk = await source.readRange(startOffset + processed, len, options?.signal);
    if (chunk.byteLength !== len) {
      throw new Error(`Short read in bounded chunk processor (expected ${len}, got ${chunk.byteLength}).`);
    }
    await onChunk(chunk, processed);
    processed += len;
    chunkCount += 1;
    maxChunkObserved = Math.max(maxChunkObserved, len);
  }

  return {
    bytesProcessed: processed,
    chunkCount,
    maxChunkObserved,
  };
}
