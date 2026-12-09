import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import {
  DEFAULT_MAX_CHUNK_BYTES,
  GLB_CHUNK_BIN,
  GLB_CHUNK_JSON,
  GLB_MAGIC,
  GLB_VERSION_2,
  getAccessorElementByteSize,
  parseGlbHeaderFromPrefix,
  processBoundedBinaryRange,
  validateAccessorPayloadValues,
  validateGltfJsonStructure,
  type BoundedBinarySource,
  type GlbHeaderInfo,
  type GlbStructuralValidationResult,
  type GltfAccessorJson,
  type GltfBufferViewJson,
  type GltfDocumentJson,
  type GltfMeshJson,
  type GltfNodeJson,
} from '../../src/assets/chunkedBinaryVerifier';
import { isSafeStaticAssetPath } from '../../src/assets/assetRegistry';
import type { MemoryReservationLedger } from '../../src/assets/memoryBudget';

export interface NodeFileChunkStats {
  readonly fileByteLength: number;
  readonly sha256: string;
  readonly chunkCount: number;
  readonly maxChunkReadBytes: number;
}

export interface ParsedSourceGltfHandle {
  readonly sourcePath: string;
  readonly format: 'glb' | 'gltf';
  readonly header: GlbHeaderInfo | null;
  readonly doc: GltfDocumentJson;
  readonly bufferSources: readonly BoundedBinarySource[];
  readonly validation: GlbStructuralValidationResult;
  close(): Promise<void>;
}

export interface DiscoveredVariantGroup {
  readonly variantId: string;
  readonly label: string;
  readonly rootNodeIndices: readonly number[];
  readonly authoredLods: Readonly<Record<string, readonly number[]>>;
}

export interface ChunkedVariantRepackResult {
  readonly glbBytes: Uint8Array;
  readonly doc: GltfDocumentJson;
  readonly binBytes: Uint8Array;
  readonly totalBytesCopied: number;
  readonly maxChunkReadBytes: number;
  readonly chunkCount: number;
  readonly exactAccessorByteEquality: boolean;
  readonly accessorComparisons: number;
  readonly triangleCount: number;
  readonly boundsMin: [number, number, number];
  readonly boundsMax: [number, number, number];
}

/**
 * Low-memory streaming SHA-256 hash using bounded `<= maxChunkBytes` reads (FRE-32).
 * Never loads the entire file into memory.
 */
export async function hashFileChunked(
  filePath: string,
  maxChunkBytes = DEFAULT_MAX_CHUNK_BYTES,
  signal?: AbortSignal,
): Promise<NodeFileChunkStats> {
  const stat = await fsp.stat(filePath);
  const blockSize = Math.max(4096, Math.floor(maxChunkBytes));
  const hash = crypto.createHash('sha256');
  const handle = await fsp.open(filePath, 'r');
  let offset = 0;
  let chunkCount = 0;
  let maxChunkReadBytes = 0;
  const scratch = Buffer.allocUnsafe(Math.min(blockSize, Math.max(1, stat.size)));

  try {
    while (offset < stat.size) {
      if (signal?.aborted) {
        throw new Error(`Aborted chunked hash of ${filePath}`);
      }
      const toRead = Math.min(scratch.byteLength, stat.size - offset);
      const { bytesRead } = await handle.read(scratch, 0, toRead, offset);
      if (bytesRead <= 0) break;
      hash.update(scratch.subarray(0, bytesRead));
      offset += bytesRead;
      chunkCount += 1;
      maxChunkReadBytes = Math.max(maxChunkReadBytes, bytesRead);
    }
  } finally {
    await handle.close();
  }

  return {
    fileByteLength: stat.size,
    sha256: hash.digest('hex'),
    chunkCount,
    maxChunkReadBytes,
  };
}

/**
 * File-backed `BoundedBinarySource` reading arbitrary byte slices directly from disk
 * via `FileHandle.read` without loading the whole file into RAM (FRE-32).
 */
export class FileRangeBinarySource implements BoundedBinarySource {
  public readonly byteLength: number;
  private readonly handle: fsp.FileHandle;
  private readonly baseOffset: number;

  constructor(handle: fsp.FileHandle, baseOffset: number, byteLength: number) {
    this.handle = handle;
    this.baseOffset = baseOffset;
    this.byteLength = byteLength;
  }

  public async readRange(offset: number, length: number, signal?: AbortSignal): Promise<Uint8Array> {
    if (signal?.aborted) {
      throw new Error('FileRangeBinarySource read aborted.');
    }
    if (offset < 0 || length < 0 || offset + length > this.byteLength) {
      throw new Error(
        `FileRangeBinarySource range [${offset}, ${offset + length}) out of bounds (${this.byteLength}).`,
      );
    }
    const buf = Buffer.allocUnsafe(length);
    let totalRead = 0;
    while (totalRead < length) {
      const { bytesRead } = await this.handle.read(
        buf,
        totalRead,
        length - totalRead,
        this.baseOffset + offset + totalRead,
      );
      if (bytesRead <= 0) {
        throw new Error(`Unexpected EOF reading range [${offset}, ${offset + length}).`);
      }
      totalRead += bytesRead;
    }
    return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  }
}

/**
 * Resolves a relative path inside `canonicalRoot`, strictly rejecting traversal,
 * encoded traversal, absolute escapes, and symlink escapes outside `canonicalRoot`!
 */
export async function resolveContainedRealPath(
  canonicalRoot: string,
  candidatePath: string,
): Promise<{ ok: true; realPath: string } | { ok: false; reason: string }> {
  const normalizedRoot = await fsp.realpath(canonicalRoot);
  let resolved: string;
  try {
    resolved = await fsp.realpath(candidatePath);
  } catch (err) {
    return { ok: false, reason: `Path does not exist or cannot be resolved: ${err instanceof Error ? err.message : String(err)}` };
  }

  const rel = path.relative(normalizedRoot, resolved);
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    return {
      ok: false,
      reason: `Path escapes canonical root "${normalizedRoot}" (resolved to "${resolved}").`,
    };
  }
  return { ok: true, realPath: resolved };
}

/**
 * Opens a `.glb` or `.gltf` (+ external `.bin`) file and parses ONLY header + JSON chunk first,
 * validating bufferViews, accessors, strides, sparse accessors, and extensions BEFORE any full binary read (FRE-32).
 */
export async function openGltfStreaming(
  filePath: string,
  canonicalMasterRoot: string,
  options?: { allowedExtensions?: ReadonlySet<string> },
): Promise<ParsedSourceGltfHandle> {
  const contained = await resolveContainedRealPath(canonicalMasterRoot, filePath);
  if (!contained.ok) {
    throw new Error(`Security rejection: ${contained.reason}`);
  }

  const ext = path.extname(contained.realPath).toLowerCase();
  const openedHandles: fsp.FileHandle[] = [];

  try {
    if (ext === '.glb') {
      const stat = await fsp.stat(contained.realPath);
      const handle = await fsp.open(contained.realPath, 'r');
      openedHandles.push(handle);

      // Step 1: Read 20-byte header + JSON chunk header
      const headerBuf = Buffer.allocUnsafe(Math.min(20, stat.size));
      await handle.read(headerBuf, 0, headerBuf.byteLength, 0);
      const header = parseGlbHeaderFromPrefix(
        new Uint8Array(headerBuf.buffer, headerBuf.byteOffset, headerBuf.byteLength),
        stat.size,
      );

      // Step 2: Read ONLY JSON chunk (bounded) + optional 8-byte BIN header
      const afterJson = header.jsonChunkOffset + header.jsonChunkLength;
      const hasBinProbe = afterJson + 8 <= header.totalLength;
      const jsonAndBinHdr = Buffer.allocUnsafe(header.jsonChunkLength + (hasBinProbe ? 8 : 0));
      await handle.read(jsonAndBinHdr, 0, jsonAndBinHdr.byteLength, header.jsonChunkOffset);

      const jsonText = jsonAndBinHdr
        .subarray(0, header.jsonChunkLength)
        .toString('utf8')
        .replace(/\0+$/, '')
        .trim();
      const doc = JSON.parse(jsonText) as GltfDocumentJson;

      let binOffset: number | null = null;
      let binLength = 0;
      if (hasBinProbe) {
        const dv = new DataView(
          jsonAndBinHdr.buffer,
          jsonAndBinHdr.byteOffset + header.jsonChunkLength,
          8,
        );
        const len = dv.getUint32(0, true);
        const type = dv.getUint32(4, true);
        if (type === GLB_CHUNK_BIN) {
          binOffset = afterJson + 8;
          binLength = len;
          if (binOffset + binLength > header.totalLength) {
            throw new Error(`GLB BIN chunk (${binOffset + binLength}) exceeds file totalLength (${header.totalLength}).`);
          }
        }
      }

      const fullHeader: GlbHeaderInfo = {
        ...header,
        binChunkOffset: binOffset,
        binChunkLength: binLength,
      };

      const bufferSources: BoundedBinarySource[] = [];
      const bufferLengths: number[] = [];
      if (binOffset !== null) {
        bufferSources.push(new FileRangeBinarySource(handle, binOffset, binLength));
        bufferLengths.push(binLength);
      }

      const validation = validateGltfJsonStructure(doc, bufferLengths, {
        allowedExtensions: options?.allowedExtensions,
      });

      return {
        sourcePath: contained.realPath,
        format: 'glb',
        header: fullHeader,
        doc,
        bufferSources,
        validation,
        close: async () => {
          for (const h of openedHandles) {
            await h.close();
          }
        },
      };
    }

    if (ext === '.gltf') {
      const jsonText = await fsp.readFile(contained.realPath, 'utf8');
      const doc = JSON.parse(jsonText) as GltfDocumentJson;
      const baseDir = path.dirname(contained.realPath);

      const bufferSources: BoundedBinarySource[] = [];
      const bufferLengths: number[] = [];

      for (const bufDef of doc.buffers ?? []) {
        if (!bufDef.uri) {
          throw new Error('glTF external buffer missing uri.');
        }
        if (bufDef.uri.startsWith('data:')) {
          const commaIdx = bufDef.uri.indexOf(',');
          const raw = Buffer.from(bufDef.uri.slice(commaIdx + 1), 'base64');
          const u8 = new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength);
          bufferSources.push({
            byteLength: u8.byteLength,
            readRange: async (off, len) => u8.slice(off, off + len),
          });
          bufferLengths.push(u8.byteLength);
          continue;
        }
        if (!isSafeStaticAssetPath(`/${bufDef.uri.replace(/^\.?\//, '')}`)) {
          throw new Error(`Unsafe external .bin URI rejected: "${bufDef.uri}"`);
        }
        const candidateBin = path.resolve(baseDir, bufDef.uri);
        const binContained = await resolveContainedRealPath(canonicalMasterRoot, candidateBin);
        if (!binContained.ok) {
          throw new Error(`External buffer escape rejected: ${binContained.reason}`);
        }
        const binStat = await fsp.stat(binContained.realPath);
        const binHandle = await fsp.open(binContained.realPath, 'r');
        openedHandles.push(binHandle);
        bufferSources.push(new FileRangeBinarySource(binHandle, 0, binStat.size));
        bufferLengths.push(binStat.size);
      }

      const validation = validateGltfJsonStructure(doc, bufferLengths, {
        allowedExtensions: options?.allowedExtensions,
      });

      return {
        sourcePath: contained.realPath,
        format: 'gltf',
        header: null,
        doc,
        bufferSources,
        validation,
        close: async () => {
          for (const h of openedHandles) {
            await h.close();
          }
        },
      };
    }

    throw new Error(`Unsupported model extension "${ext}" (expected .glb or .gltf).`);
  } catch (err) {
    for (const h of openedHandles) {
      await h.close().catch(() => {});
    }
    throw err;
  }
}

const LOD_SUFFIX_RE = /(?:^|[_\-.])(LOD[0-3]|impostor)$/i;
const VARIANT_PREFIX_RE = /^(.*?)(?:[_\-.](?:var(?:iant)?[_\-.]?[a-z0-9]+|v\d+|[a-z]))$/i;

/**
 * Detects multi-variant packs and authored LOD groups inside a glTF scene graph
 * so distinct variants (e.g., Tree_A / Tree_B) are NEVER accidentally merged into one model!
 */
export function discoverVariantGroups(doc: GltfDocumentJson): DiscoveredVariantGroup[] {
  const nodes = doc.nodes ?? [];
  const defaultSceneIdx = doc.scene ?? 0;
  const sceneNodes = doc.scenes?.[defaultSceneIdx]?.nodes ?? nodes.map((_, i) => i);

  // Check if root nodes contain explicit LOD naming or distinct named variant roots
  const groupsByBase = new Map<string, { roots: number[]; lods: Record<string, number[]> }>();

  for (const nodeIdx of sceneNodes) {
    const node = nodes[nodeIdx];
    const rawName = (node?.name ?? `node_${nodeIdx}`).trim();
    const lodMatch = rawName.match(LOD_SUFFIX_RE);
    if (lodMatch) {
      const lodKey = lodMatch[1].toUpperCase() === 'IMPOSTOR' ? 'impostor' : lodMatch[1].toUpperCase();
      const base = rawName.replace(LOD_SUFFIX_RE, '') || 'default';
      const entry = groupsByBase.get(base) ?? { roots: [], lods: {} };
      entry.lods[lodKey] = [...(entry.lods[lodKey] ?? []), nodeIdx];
      if (!entry.roots.includes(nodeIdx)) entry.roots.push(nodeIdx);
      groupsByBase.set(base, entry);
      continue;
    }

    const isExplicitVariant =
      sceneNodes.length > 1 &&
      (/(?:var(?:iant)?|tree|pine|fir|birch|rock|prop)[_\-.]?[a-z0-9]+/i.test(rawName) ||
        VARIANT_PREFIX_RE.test(rawName));

    const key = isExplicitVariant ? rawName : 'default';
    const entry = groupsByBase.get(key) ?? { roots: [], lods: {} };
    entry.roots.push(nodeIdx);
    groupsByBase.set(key, entry);
  }

  // If a variant group has authored lower LODs (e.g. _LOD1) alongside an unsuffixed base node,
  // classify the unsuffixed base node(s) as LOD0 so presets never mix LOD0 and LOD1 together.
  for (const val of groupsByBase.values()) {
    const lodKeys = Object.keys(val.lods);
    if (lodKeys.length > 0 && !val.lods.LOD0) {
      const taggedNodes = new Set<number>();
      for (const arr of Object.values(val.lods)) {
        for (const n of arr) taggedNodes.add(n);
      }
      const baseOnly = val.roots.filter((n) => !taggedNodes.has(n));
      if (baseOnly.length > 0) {
        val.lods.LOD0 = baseOnly;
      }
    }
  }

  if (groupsByBase.size === 0) {
    return [
      {
        variantId: 'default',
        label: 'default',
        rootNodeIndices: sceneNodes,
        authoredLods: {},
      },
    ];
  }

  return Array.from(groupsByBase.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, val]) => ({
      variantId: key.toLowerCase().replace(/[^a-z0-9_.-]+/g, '_'),
      label: key,
      rootNodeIndices: val.roots,
      authoredLods: val.lods,
    }));
}

/**
 * Serializes a glTF JSON document + single BIN buffer into a valid 4-byte-aligned GLB v2 binary.
 */
export function buildGlbBinary(doc: GltfDocumentJson, binBytes: Uint8Array): Uint8Array {
  const jsonStr = JSON.stringify(doc);
  const jsonRaw = Buffer.from(jsonStr, 'utf8');
  const jsonPad = (4 - (jsonRaw.byteLength % 4)) % 4;
  const jsonChunkLen = jsonRaw.byteLength + jsonPad;

  const binPad = (4 - (binBytes.byteLength % 4)) % 4;
  const binChunkLen = binBytes.byteLength + binPad;
  const hasBin = binChunkLen > 0;

  const totalLength = 12 + 8 + jsonChunkLen + (hasBin ? 8 + binChunkLen : 0);
  const out = new Uint8Array(totalLength);
  const dv = new DataView(out.buffer);

  dv.setUint32(0, GLB_MAGIC, true);
  dv.setUint32(4, GLB_VERSION_2, true);
  dv.setUint32(8, totalLength, true);

  // JSON chunk
  dv.setUint32(12, jsonChunkLen, true);
  dv.setUint32(16, GLB_CHUNK_JSON, true);
  out.set(jsonRaw, 20);
  for (let i = 0; i < jsonPad; i++) {
    out[20 + jsonRaw.byteLength + i] = 0x20; // ASCII space padding per GLB spec
  }

  if (hasBin) {
    const binHdrOff = 20 + jsonChunkLen;
    dv.setUint32(binHdrOff, binChunkLen, true);
    dv.setUint32(binHdrOff + 4, GLB_CHUNK_BIN, true);
    out.set(binBytes, binHdrOff + 8);
  }

  return out;
}

function collectReachableSubgraph(
  doc: GltfDocumentJson,
  rootNodeIndices: readonly number[],
): {
  nodeIndices: number[];
  meshIndices: number[];
  materialIndices: number[];
  accessorIndices: number[];
  bufferViewIndices: number[];
} {
  const nodes = doc.nodes ?? [];
  const meshes = doc.meshes ?? [];
  const accessors = doc.accessors ?? [];

  const nodeSet = new Set<number>();
  const meshSet = new Set<number>();
  const matSet = new Set<number>();
  const accSet = new Set<number>();
  const bvSet = new Set<number>();

  const walkNode = (idx: number) => {
    if (nodeSet.has(idx)) return;
    const node = nodes[idx];
    if (!node) return;
    nodeSet.add(idx);
    if (node.mesh !== undefined) meshSet.add(node.mesh);
    for (const child of node.children ?? []) {
      walkNode(child);
    }
  };

  for (const r of rootNodeIndices) {
    walkNode(r);
  }

  for (const mIdx of meshSet) {
    const mesh = meshes[mIdx];
    if (!mesh) continue;
    for (const prim of mesh.primitives ?? []) {
      if (prim.material !== undefined) matSet.add(prim.material);
      if (prim.indices !== undefined) accSet.add(prim.indices);
      for (const aIdx of Object.values(prim.attributes)) {
        accSet.add(aIdx);
      }
      for (const target of prim.targets ?? []) {
        for (const aIdx of Object.values(target)) {
          accSet.add(aIdx);
        }
      }
    }
  }

  for (const aIdx of accSet) {
    const acc = accessors[aIdx];
    if (!acc) continue;
    if (acc.bufferView !== undefined) bvSet.add(acc.bufferView);
    if (acc.sparse) {
      bvSet.add(acc.sparse.indices.bufferView);
      bvSet.add(acc.sparse.values.bufferView);
    }
  }

  // Also keep embedded images referenced by reachable materials
  const materials = doc.materials ?? [];
  const textures = doc.textures ?? [];
  const images = doc.images ?? [];
  const collectImageBvsFromMaterial = (mat: Record<string, unknown>) => {
    const visit = (val: unknown) => {
      if (!val || typeof val !== 'object') return;
      if (Array.isArray(val)) {
        val.forEach(visit);
        return;
      }
      const obj = val as Record<string, unknown>;
      if (typeof obj.index === 'number' && textures[obj.index]) {
        const tex = textures[obj.index];
        if (tex.source !== undefined && images[tex.source]?.bufferView !== undefined) {
          bvSet.add(images[tex.source].bufferView!);
        }
      }
      Object.values(obj).forEach(visit);
    };
    visit(mat);
  };
  for (const mIdx of matSet) {
    if (materials[mIdx]) collectImageBvsFromMaterial(materials[mIdx]);
  }

  return {
    nodeIndices: Array.from(nodeSet).sort((a, b) => a - b),
    meshIndices: Array.from(meshSet).sort((a, b) => a - b),
    materialIndices: Array.from(matSet).sort((a, b) => a - b),
    accessorIndices: Array.from(accSet).sort((a, b) => a - b),
    bufferViewIndices: Array.from(bvSet).sort((a, b) => a - b),
  };
}

/**
 * Extracts ONLY reachable meshes/bufferViews for `rootNodeIndices` using bounded `<= maxChunkBytes`
 * streaming reads, preserving exact strides, sparse accessors, extensions, transforms, and verifying
 * exact byte-for-byte accessor payload equality for Ultimate (FRE-32).
 */
export async function repackVariantChunked(
  source: ParsedSourceGltfHandle,
  rootNodeIndices: readonly number[],
  options?: {
    maxChunkBytes?: number;
    ledger?: MemoryReservationLedger;
    signal?: AbortSignal;
    verifyExactAccessorEquality?: boolean;
  },
): Promise<ChunkedVariantRepackResult> {
  if (!source.validation.valid) {
    throw new Error(
      `Cannot repack structurally invalid glTF: ${source.validation.issues.map((i) => i.message).join('; ')}`,
    );
  }

  const maxChunkBytes = options?.maxChunkBytes ?? DEFAULT_MAX_CHUNK_BYTES;
  const sub = collectReachableSubgraph(source.doc, rootNodeIndices);

  const srcNodes = source.doc.nodes ?? [];
  const srcMeshes = source.doc.meshes ?? [];
  const srcAccessors = source.doc.accessors ?? [];
  const srcBufferViews = source.doc.bufferViews ?? [];

  // Compute exact output BIN byte length before allocating, and reserve via A2 ledger if provided!
  let totalBinLen = 0;
  const bvOutputOffsets = new Map<number, number>();
  for (const oldBvIdx of sub.bufferViewIndices) {
    const bv = srcBufferViews[oldBvIdx];
    const alignedOff = Math.ceil(totalBinLen / 4) * 4;
    bvOutputOffsets.set(oldBvIdx, alignedOff);
    totalBinLen = alignedOff + bv.byteLength;
  }
  totalBinLen = Math.ceil(totalBinLen / 4) * 4;

  let reservationId: string | null = null;
  if (options?.ledger && totalBinLen > 0) {
    const peakBytes = totalBinLen + Math.min(maxChunkBytes, totalBinLen);
    const res = options.ledger.tryReserve({
      key: `compiler_repack:${source.sourcePath}:${rootNodeIndices.join(',')}`,
      bytes: { cpu: peakBytes, gpu: 0, unified: peakBytes },
      ownerId: 'compiler:chunkedRepack',
    });
    if (!res.admitted || !res.reservation) {
      throw new Error(`BLOCKED_MEMORY_BUDGET: ${res.reason}`);
    }
    reservationId = res.reservation.reservationId;
  }

  try {
    const outBin = new Uint8Array(totalBinLen);
    let totalBytesCopied = 0;
    let maxChunkReadBytes = 0;
    let chunkCount = 0;

    // Copy each reachable bufferView in bounded chunks aligned to stride!
    const newBufferViews: GltfBufferViewJson[] = [];
    const oldToNewBv = new Map<number, number>();

    for (const oldBvIdx of sub.bufferViewIndices) {
      const bv = srcBufferViews[oldBvIdx];
      const binSrc = source.bufferSources[bv.buffer];
      if (!binSrc) {
        throw new Error(`Missing source buffer[${bv.buffer}] for bufferView[${oldBvIdx}].`);
      }
      const dstBase = bvOutputOffsets.get(oldBvIdx)!;
      const srcOffset = bv.byteOffset ?? 0;

      const copyReport = await processBoundedBinaryRange(
        binSrc,
        srcOffset,
        bv.byteLength,
        (chunk, relOff) => {
          outBin.set(chunk, dstBase + relOff);
        },
        {
          maxChunkBytes,
          alignmentBytes: bv.byteStride ?? 4,
          signal: options?.signal,
        },
      );

      totalBytesCopied += copyReport.bytesProcessed;
      maxChunkReadBytes = Math.max(maxChunkReadBytes, copyReport.maxChunkObserved);
      chunkCount += copyReport.chunkCount;

      const newIdx = newBufferViews.length;
      oldToNewBv.set(oldBvIdx, newIdx);
      newBufferViews.push({
        buffer: 0,
        byteOffset: dstBase,
        byteLength: bv.byteLength,
        ...(bv.byteStride !== undefined ? { byteStride: bv.byteStride } : {}),
        ...(bv.target !== undefined ? { target: bv.target } : {}),
        ...(bv.extensions ? { extensions: structuredClone(bv.extensions) } : {}),
      });
    }

    // Remap accessors
    const newAccessors: GltfAccessorJson[] = [];
    const oldToNewAcc = new Map<number, number>();
    for (const oldAccIdx of sub.accessorIndices) {
      const acc = srcAccessors[oldAccIdx];
      const newIdx = newAccessors.length;
      oldToNewAcc.set(oldAccIdx, newIdx);
      const remapped: GltfAccessorJson = {
        ...structuredClone(acc),
        ...(acc.bufferView !== undefined ? { bufferView: oldToNewBv.get(acc.bufferView) } : {}),
      };
      if (remapped.sparse) {
        remapped.sparse.indices.bufferView = oldToNewBv.get(remapped.sparse.indices.bufferView)!;
        remapped.sparse.values.bufferView = oldToNewBv.get(remapped.sparse.values.bufferView)!;
      }
      newAccessors.push(remapped);
    }

    // Remap meshes & validate values (finite floats, valid indices)
    const newMeshes: GltfMeshJson[] = [];
    const oldToNewMesh = new Map<number, number>();
    let triangleCount = 0;
    const boundsMin: [number, number, number] = [Infinity, Infinity, Infinity];
    const boundsMax: [number, number, number] = [-Infinity, -Infinity, -Infinity];

    for (const oldMeshIdx of sub.meshIndices) {
      const mesh = srcMeshes[oldMeshIdx];
      const newIdx = newMeshes.length;
      oldToNewMesh.set(oldMeshIdx, newIdx);

      const primitives = mesh.primitives.map((prim) => {
        const attributes: Record<string, number> = {};
        for (const [sem, oldA] of Object.entries(prim.attributes)) {
          attributes[sem] = oldToNewAcc.get(oldA)!;
        }
        const indices = prim.indices !== undefined ? oldToNewAcc.get(prim.indices) : undefined;
        const targets = prim.targets?.map((t) => {
          const nt: Record<string, number> = {};
          for (const [sem, oldA] of Object.entries(t)) {
            nt[sem] = oldToNewAcc.get(oldA)!;
          }
          return nt;
        });

        // Validate POSITION finiteness & compute bounds, plus index bounds
        const posAccIdx = attributes.POSITION;
        let vertexCount = 0;
        if (posAccIdx !== undefined) {
          const posAcc = newAccessors[posAccIdx];
          vertexCount = posAcc.count;
          if (posAcc.bufferView !== undefined) {
            const bv = newBufferViews[posAcc.bufferView];
            const slice = outBin.subarray(
              (bv.byteOffset ?? 0) + (posAcc.byteOffset ?? 0),
              (bv.byteOffset ?? 0) + bv.byteLength,
            );
            const valIssues = validateAccessorPayloadValues(posAcc, slice, bv.byteStride);
            if (valIssues.length > 0) {
              throw new Error(`Invalid POSITION data: ${valIssues[0].message}`);
            }
            const stride = bv.byteStride ?? 12;
            const dv = new DataView(slice.buffer, slice.byteOffset, slice.byteLength);
            for (let v = 0; v < posAcc.count; v++) {
              const x = dv.getFloat32(v * stride, true);
              const y = dv.getFloat32(v * stride + 4, true);
              const z = dv.getFloat32(v * stride + 8, true);
              if (x < boundsMin[0]) boundsMin[0] = x;
              if (y < boundsMin[1]) boundsMin[1] = y;
              if (z < boundsMin[2]) boundsMin[2] = z;
              if (x > boundsMax[0]) boundsMax[0] = x;
              if (y > boundsMax[1]) boundsMax[1] = y;
              if (z > boundsMax[2]) boundsMax[2] = z;
            }
          }
        }
        if (indices !== undefined) {
          const idxAcc = newAccessors[indices];
          triangleCount += Math.floor(idxAcc.count / 3);
          if (idxAcc.bufferView !== undefined) {
            const bv = newBufferViews[idxAcc.bufferView];
            const slice = outBin.subarray(
              (bv.byteOffset ?? 0) + (idxAcc.byteOffset ?? 0),
              (bv.byteOffset ?? 0) + bv.byteLength,
            );
            const idxIssues = validateAccessorPayloadValues(idxAcc, slice, bv.byteStride, {
              maxVertexIndex: vertexCount,
            });
            if (idxIssues.length > 0) {
              throw new Error(`Invalid index data: ${idxIssues[0].message}`);
            }
          }
        } else {
          triangleCount += Math.floor(vertexCount / 3);
        }

        return {
          ...prim,
          attributes,
          ...(indices !== undefined ? { indices } : {}),
          ...(targets ? { targets } : {}),
        };
      });

      newMeshes.push({
        ...(mesh.name ? { name: mesh.name } : {}),
        primitives,
        ...(mesh.weights ? { weights: [...mesh.weights] } : {}),
      });
    }

    // Remap nodes
    const newNodes: GltfNodeJson[] = [];
    const oldToNewNode = new Map<number, number>();
    for (const oldNodeIdx of sub.nodeIndices) {
      oldToNewNode.set(oldNodeIdx, newNodes.length);
      newNodes.push(structuredClone(srcNodes[oldNodeIdx]));
    }
    for (let i = 0; i < newNodes.length; i++) {
      const n = newNodes[i];
      if (n.mesh !== undefined) n.mesh = oldToNewMesh.get(n.mesh);
      if (n.children) {
        n.children = n.children
          .filter((c) => oldToNewNode.has(c))
          .map((c) => oldToNewNode.get(c)!);
      }
    }

    const newRootNodes = rootNodeIndices
      .filter((r) => oldToNewNode.has(r))
      .map((r) => oldToNewNode.get(r)!);

    // Remap embedded images if present
    const newImages = source.doc.images?.map((img) => {
      const clone = structuredClone(img);
      if (clone.bufferView !== undefined && oldToNewBv.has(clone.bufferView)) {
        clone.bufferView = oldToNewBv.get(clone.bufferView);
      }
      return clone;
    });

    const outDoc: GltfDocumentJson = {
      asset: {
        version: source.doc.asset?.version ?? '2.0',
        generator: 'Flux Automatic Asset Compiler 1.0.0-a3',
      },
      scene: 0,
      scenes: [{ name: 'Scene', nodes: newRootNodes }],
      nodes: newNodes,
      meshes: newMeshes,
      ...(source.doc.materials ? { materials: structuredClone(source.doc.materials) } : {}),
      ...(source.doc.textures ? { textures: structuredClone(source.doc.textures) } : {}),
      ...(newImages ? { images: newImages } : {}),
      ...(source.doc.samplers ? { samplers: structuredClone(source.doc.samplers) } : {}),
      accessors: newAccessors,
      bufferViews: newBufferViews,
      buffers: totalBinLen > 0 ? [{ byteLength: totalBinLen }] : [],
      ...(source.doc.extensionsUsed ? { extensionsUsed: [...source.doc.extensionsUsed] } : {}),
      ...(source.doc.extensionsRequired ? { extensionsRequired: [...source.doc.extensionsRequired] } : {}),
    };

    // Exact byte-for-byte accessor payload verification (FRE-32 / Ultimate UFF)
    let exactEquality = true;
    let accessorComparisons = 0;
    if (options?.verifyExactAccessorEquality !== false) {
      for (const oldAccIdx of sub.accessorIndices) {
        const srcAcc = srcAccessors[oldAccIdx];
        const dstAcc = newAccessors[oldToNewAcc.get(oldAccIdx)!];
        if (srcAcc.bufferView === undefined || dstAcc.bufferView === undefined) continue;

        const srcBv = srcBufferViews[srcAcc.bufferView];
        const dstBv = newBufferViews[dstAcc.bufferView];
        const elemSize = getAccessorElementByteSize(srcAcc);
        const srcStride = srcBv.byteStride ?? elemSize;
        const dstStride = dstBv.byteStride ?? elemSize;
        const srcLen = srcAcc.count > 0 ? (srcAcc.count - 1) * srcStride + elemSize : 0;

        const srcRaw = await source.bufferSources[srcBv.buffer].readRange(
          (srcBv.byteOffset ?? 0) + (srcAcc.byteOffset ?? 0),
          srcLen,
          options?.signal,
        );
        const dstOff = (dstBv.byteOffset ?? 0) + (dstAcc.byteOffset ?? 0);
        const dstRaw = outBin.subarray(dstOff, dstOff + srcLen);

        if (srcStride !== dstStride || srcRaw.byteLength !== dstRaw.byteLength) {
          exactEquality = false;
        } else {
          for (let b = 0; b < srcRaw.byteLength; b++) {
            if (srcRaw[b] !== dstRaw[b]) {
              exactEquality = false;
              break;
            }
          }
        }
        accessorComparisons += 1;
      }
    }

    const glbBytes = buildGlbBinary(outDoc, outBin);

    return {
      glbBytes,
      doc: outDoc,
      binBytes: outBin,
      totalBytesCopied,
      maxChunkReadBytes,
      chunkCount,
      exactAccessorByteEquality: exactEquality,
      accessorComparisons,
      triangleCount,
      boundsMin: Number.isFinite(boundsMin[0]) ? boundsMin : [0, 0, 0],
      boundsMax: Number.isFinite(boundsMax[0]) ? boundsMax : [0, 0, 0],
    };
  } finally {
    if (reservationId && options?.ledger) {
      options.ledger.releaseReservation(reservationId);
    }
  }
}
