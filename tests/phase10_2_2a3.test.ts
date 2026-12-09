import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { PNG } from 'pngjs';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { AssetManager } from '../assets/assetManager';
import { MemoryReservationLedger } from '../assets/memoryBudget';
import {
  BrowserSubpathAssetResolver,
  NativeFileAssetResolver,
  resolveMapBundleClosure,
  validateBundleManifest,
  type FluxBundleManifest,
} from '../assets/bundleManifest';
import {
  GLB_CHUNK_BIN,
  GLB_CHUNK_JSON,
  GLB_MAGIC,
  GLB_VERSION_2,
  parseGlbHeaderFromPrefix,
  processBoundedBinaryRange,
  validateAccessorPayloadValues,
  validateGltfJsonStructure,
  type GltfDocumentJson,
} from '../assets/chunkedBinaryVerifier';
import {
  RuntimeCodecAdapter,
  estimateKtx2GpuMipChainBytes,
  inspectKtx2Container,
} from '../assets/codecAdapters';
import {
  TransferProtocolError,
  TransferableBufferCoordinator,
  validateTransferRange,
} from '../runtime/transferableProtocol';
import {
  ContentAddressedCache,
  InMemoryContentCacheStorage,
  buildPayloadCacheKey,
  buildRuntimeSemanticObjectKey,
  sha256HexAsync,
  sha256HexSync,
} from '../runtime/contentAddressedCache';
import { BoundedWorkerPool } from '../runtime/workerPool';
import {
  buildGlbBinary,
  discoverVariantGroups,
  hashFileChunked,
  openGltfStreaming,
  repackVariantChunked,
  resolveContainedRealPath,
} from '../../tools/flux-asset-compiler/chunkedGlbProcessor';
import {
  compressGlbWithMeshopt,
  verifyMeshoptGlbDecode,
} from '../../tools/flux-asset-compiler/meshoptAdapter';
import { generatePresetLod } from '../../tools/flux-asset-compiler/autoLodAdapter';
import {
  compilePngTextureForPreset,
  computeAlphaCoverage,
  detectToktxCli,
} from '../../tools/flux-asset-compiler/textureKtx2Adapter';
import {
  CompilerDiskCache,
  computeCompilerCacheKey,
} from '../../tools/flux-asset-compiler/diskContentCache';
import {
  assertSeparateMasterAndOutRoots,
  executeCompilation,
  planCompilation,
  scanMasterDirectory,
  verifyCompiledOutput,
} from '../../tools/flux-asset-compiler/compilerCore';
import { runCli } from '../../tools/flux-asset-compiler/cli';
import { ALL_GRAPHICS_PRESETS } from '../rendering/graphicsPresets';

// ---------------------------------------------------------------------------
// Deterministic synthetic fixture builders (zero external master assets!)
// ---------------------------------------------------------------------------

async function withTempDir<T>(prefix: string, fn: (dir: string) => Promise<T>): Promise<T> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), `flux-a3-${prefix}-`));
  try {
    return await fn(dir);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

/**
 * Generates a synthetic multi-segment UV-mapped undulating grid mesh (exact deterministic geometry).
 * With gridN = 64 -> 64*64*2 = 8,192 triangles, 4,225 vertices, POSITION + NORMAL + TEXCOORD_0 + indices.
 */
function buildSyntheticGridGlb(options?: {
  gridN?: number;
  nodeName?: string;
  secondVariantName?: string;
  authoredLod1Name?: string;
  includeSkin?: boolean;
  includeMorphTarget?: boolean;
  interleavedStride?: boolean;
  sparsePosition?: boolean;
  nanVertex?: boolean;
  outOfRangeIndex?: boolean;
  unsupportedExtension?: string;
}): { doc: GltfDocumentJson; bin: Uint8Array; glb: Uint8Array; triangleCount: number } {
  const n = options?.gridN ?? 48;
  const cols = n + 1;
  const vertCount = cols * cols;
  const triCount = n * n * 2;
  const idxCount = triCount * 3;

  const positions = new Float32Array(vertCount * 3);
  const normals = new Float32Array(vertCount * 3);
  const uvs = new Float32Array(vertCount * 2);

  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;

  for (let row = 0; row < cols; row++) {
    for (let col = 0; col < cols; col++) {
      const vi = row * cols + col;
      const u = col / n;
      const v = row / n;
      const x = (u - 0.5) * 4.0;
      const z = (v - 0.5) * 4.0;
      const y = 0.25 * Math.sin(u * Math.PI * 3) * Math.cos(v * Math.PI * 2) + 0.5;

      positions[vi * 3 + 0] = x;
      positions[vi * 3 + 1] = options?.nanVertex && vi === 5 ? Number.NaN : y;
      positions[vi * 3 + 2] = z;

      normals[vi * 3 + 0] = 0;
      normals[vi * 3 + 1] = 1;
      normals[vi * 3 + 2] = 0;

      uvs[vi * 2 + 0] = u;
      uvs[vi * 2 + 1] = v;

      if (Number.isFinite(x)) {
        minX = Math.min(minX, x);
        maxX = Math.max(maxX, x);
      }
      if (Number.isFinite(y)) {
        minY = Math.min(minY, y);
        maxY = Math.max(maxY, y);
      }
      if (Number.isFinite(z)) {
        minZ = Math.min(minZ, z);
        maxZ = Math.max(maxZ, z);
      }
    }
  }

  const indices = new Uint32Array(idxCount);
  let ptr = 0;
  for (let row = 0; row < n; row++) {
    for (let col = 0; col < n; col++) {
      const a = row * cols + col;
      const b = a + 1;
      const c = a + cols;
      const d = c + 1;
      indices[ptr++] = a;
      indices[ptr++] = c;
      indices[ptr++] = b;
      indices[ptr++] = b;
      indices[ptr++] = c;
      indices[ptr++] = d;
    }
  }
  if (options?.outOfRangeIndex) {
    indices[0] = vertCount + 99;
  }

  const chunks: Uint8Array[] = [];
  const bufferViews: GltfDocumentJson['bufferViews'] = [];
  const accessors: GltfDocumentJson['accessors'] = [];
  let offset = 0;

  const pushView = (bytes: Uint8Array, byteStride?: number, target?: number): number => {
    const padded = Math.ceil(bytes.byteLength / 4) * 4;
    const out = new Uint8Array(padded);
    out.set(bytes);
    chunks.push(out);
    const idx = bufferViews.length;
    bufferViews.push({
      buffer: 0,
      byteOffset: offset,
      byteLength: bytes.byteLength,
      ...(byteStride ? { byteStride } : {}),
      ...(target ? { target } : {}),
    });
    offset += padded;
    return idx;
  };

  let posAccIdx = 0;
  let normAccIdx = 1;
  let uvAccIdx = 2;
  let idxAccIdx = 3;

  if (options?.interleavedStride) {
    // Interleaved [pos(3f), norm(3f), uv(2f)] = 32 bytes/vertex
    const interleaved = new Float32Array(vertCount * 8);
    for (let i = 0; i < vertCount; i++) {
      interleaved[i * 8 + 0] = positions[i * 3 + 0];
      interleaved[i * 8 + 1] = positions[i * 3 + 1];
      interleaved[i * 8 + 2] = positions[i * 3 + 2];
      interleaved[i * 8 + 3] = normals[i * 3 + 0];
      interleaved[i * 8 + 4] = normals[i * 3 + 1];
      interleaved[i * 8 + 5] = normals[i * 3 + 2];
      interleaved[i * 8 + 6] = uvs[i * 2 + 0];
      interleaved[i * 8 + 7] = uvs[i * 2 + 1];
    }
    const bv = pushView(
      new Uint8Array(interleaved.buffer, interleaved.byteOffset, interleaved.byteLength),
      32,
      34962,
    );
    posAccIdx = accessors.length;
    accessors.push({
      bufferView: bv,
      byteOffset: 0,
      componentType: 5126,
      count: vertCount,
      type: 'VEC3',
      min: [minX, minY, minZ],
      max: [maxX, maxY, maxZ],
    });
    normAccIdx = accessors.length;
    accessors.push({
      bufferView: bv,
      byteOffset: 12,
      componentType: 5126,
      count: vertCount,
      type: 'VEC3',
    });
    uvAccIdx = accessors.length;
    accessors.push({
      bufferView: bv,
      byteOffset: 24,
      componentType: 5126,
      count: vertCount,
      type: 'VEC2',
    });
  } else {
    const posBv = pushView(new Uint8Array(positions.buffer), undefined, 34962);
    const normBv = pushView(new Uint8Array(normals.buffer), undefined, 34962);
    const uvBv = pushView(new Uint8Array(uvs.buffer), undefined, 34962);

    let sparseBlock: NonNullable<GltfDocumentJson['accessors']>[number]['sparse'] | undefined;
    if (options?.sparsePosition) {
      const sIdx = new Uint16Array([0, 2]);
      const sVal = new Float32Array([0.1, 0.9, 0.1, -0.1, 1.1, -0.1]);
      const sIdxBv = pushView(new Uint8Array(sIdx.buffer));
      const sValBv = pushView(new Uint8Array(sVal.buffer));
      sparseBlock = {
        count: 2,
        indices: { bufferView: sIdxBv, byteOffset: 0, componentType: 5123 },
        values: { bufferView: sValBv, byteOffset: 0 },
      };
    }

    posAccIdx = accessors.length;
    accessors.push({
      bufferView: posBv,
      componentType: 5126,
      count: vertCount,
      type: 'VEC3',
      min: [minX, minY, minZ],
      max: [maxX, maxY, maxZ],
      ...(sparseBlock ? { sparse: sparseBlock } : {}),
    });
    normAccIdx = accessors.length;
    accessors.push({
      bufferView: normBv,
      componentType: 5126,
      count: vertCount,
      type: 'VEC3',
    });
    uvAccIdx = accessors.length;
    accessors.push({
      bufferView: uvBv,
      componentType: 5126,
      count: vertCount,
      type: 'VEC2',
    });
  }

  const idxBv = pushView(new Uint8Array(indices.buffer), undefined, 34963);
  idxAccIdx = accessors.length;
  accessors.push({
    bufferView: idxBv,
    componentType: 5125,
    count: idxCount,
    type: 'SCALAR',
  });

  const primitive: NonNullable<GltfDocumentJson['meshes']>[number]['primitives'][number] = {
    attributes: {
      POSITION: posAccIdx,
      NORMAL: normAccIdx,
      TEXCOORD_0: uvAccIdx,
    },
    indices: idxAccIdx,
    material: 0,
    mode: 4,
    ...(options?.includeMorphTarget ? { targets: [{ POSITION: posAccIdx }] } : {}),
  };

  const meshes: NonNullable<GltfDocumentJson['meshes']> = [
    { name: 'SyntheticGridMesh', primitives: [primitive] },
  ];
  const nodes: NonNullable<GltfDocumentJson['nodes']> = [
    {
      name: options?.nodeName ?? 'PineTree_VarA',
      mesh: 0,
      ...(options?.includeSkin ? { skin: 0 } : {}),
    },
  ];
  const sceneNodes: number[] = [0];

  if (options?.secondVariantName) {
    // Second distinct variant with tiny 2-tri geometry
    const v2Pos = new Float32Array([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0]);
    const v2Idx = new Uint16Array([0, 1, 2, 0, 2, 3]);
    const v2PosBv = pushView(new Uint8Array(v2Pos.buffer), undefined, 34962);
    const v2IdxBv = pushView(new Uint8Array(v2Idx.buffer), undefined, 34963);
    const v2PosAcc = accessors.length;
    accessors.push({
      bufferView: v2PosBv,
      componentType: 5126,
      count: 4,
      type: 'VEC3',
      min: [0, 0, 0],
      max: [1, 1, 0],
    });
    const v2IdxAcc = accessors.length;
    accessors.push({
      bufferView: v2IdxBv,
      componentType: 5123,
      count: 6,
      type: 'SCALAR',
    });
    meshes.push({
      name: 'VariantBMesh',
      primitives: [{ attributes: { POSITION: v2PosAcc }, indices: v2IdxAcc, material: 0, mode: 4 }],
    });
    nodes.push({ name: options.secondVariantName, mesh: 1 });
    sceneNodes.push(1);
  }

  if (options?.authoredLod1Name) {
    // Authored LOD1 node with 2 triangles
    const lPos = new Float32Array([0, 0, 0, 2, 0, 0, 2, 2, 0, 0, 2, 0]);
    const lIdx = new Uint16Array([0, 1, 2, 0, 2, 3]);
    const lPosBv = pushView(new Uint8Array(lPos.buffer), undefined, 34962);
    const lIdxBv = pushView(new Uint8Array(lIdx.buffer), undefined, 34963);
    const lPosAcc = accessors.length;
    accessors.push({
      bufferView: lPosBv,
      componentType: 5126,
      count: 4,
      type: 'VEC3',
      min: [0, 0, 0],
      max: [2, 2, 0],
    });
    const lIdxAcc = accessors.length;
    accessors.push({
      bufferView: lIdxBv,
      componentType: 5123,
      count: 6,
      type: 'SCALAR',
    });
    const meshIdx = meshes.length;
    meshes.push({
      name: 'AuthoredLod1Mesh',
      primitives: [{ attributes: { POSITION: lPosAcc }, indices: lIdxAcc, material: 0, mode: 4 }],
    });
    const nodeIdx = nodes.length;
    nodes.push({ name: options.authoredLod1Name, mesh: meshIdx });
    sceneNodes.push(nodeIdx);
  }

  const bin = new Uint8Array(offset);
  let writeOff = 0;
  for (const c of chunks) {
    bin.set(c, writeOff);
    writeOff += c.byteLength;
  }

  const doc: GltfDocumentJson = {
    asset: { version: '2.0', generator: 'flux-a3-synthetic-test' },
    scene: 0,
    scenes: [{ nodes: sceneNodes }],
    nodes,
    meshes,
    materials: [{ name: 'SyntheticMat', pbrMetallicRoughness: { baseColorFactor: [0.4, 0.5, 0.35, 1] } }],
    accessors,
    bufferViews,
    buffers: [{ byteLength: bin.byteLength }],
    ...(options?.includeSkin ? { skins: [{ joints: [0] }] } : {}),
    ...(options?.unsupportedExtension
      ? {
          extensionsUsed: [options.unsupportedExtension],
          extensionsRequired: [options.unsupportedExtension],
        }
      : {}),
  };

  const glb = buildGlbBinary(doc, bin);
  return { doc, bin, glb, triangleCount: triCount };
}

function buildSyntheticPng(
  width: number,
  height: number,
  pattern: 'color' | 'normal' | 'foliage_alpha',
): Uint8Array {
  const png = new PNG({ width, height });
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 4;
      if (pattern === 'color') {
        png.data[idx + 0] = (x * 7 + y * 3) & 0xff;
        png.data[idx + 1] = (x * 2 + y * 5 + 40) & 0xff;
        png.data[idx + 2] = (x * 3 + y * 2 + 80) & 0xff;
        png.data[idx + 3] = 255;
      } else if (pattern === 'normal') {
        // Tangent-space normal tilted deterministically
        const nx = 0.45 * Math.sin((x / width) * Math.PI * 4);
        const ny = 0.45 * Math.cos((y / height) * Math.PI * 4);
        const nz = Math.sqrt(Math.max(0.01, 1 - nx * nx - ny * ny));
        png.data[idx + 0] = Math.round((nx * 0.5 + 0.5) * 255);
        png.data[idx + 1] = Math.round((ny * 0.5 + 0.5) * 255);
        png.data[idx + 2] = Math.round((nz * 0.5 + 0.5) * 255);
        png.data[idx + 3] = 255;
      } else {
        // Multi-scale pine-branch silhouette (~50% coverage, non-degenerate across mip levels)
        const nx = (x / width) * 2 - 1;
        const ny = (y / height) * 2 - 1;
        const branch =
          Math.sin(nx * Math.PI * 3.0) * 0.45 +
          Math.cos(ny * Math.PI * 5.0) * 0.35 +
          Math.sin((nx + ny) * Math.PI * 9.0) * 0.2;
        png.data[idx + 0] = 48;
        png.data[idx + 1] = 88;
        png.data[idx + 2] = 52;
        png.data[idx + 3] = branch > 0.0 ? 235 : 18;
      }
    }
  }
  const buf = PNG.sync.write(png);
  return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
}

// ---------------------------------------------------------------------------
// FRE-22: Transferable ArrayBuffer Protocol & BoundedWorkerPool Integration
// ---------------------------------------------------------------------------

test('A3-FRE-22: TransferableBufferCoordinator zero-copy transfer, detached misuse guard, multi-view dedup, shared buffer copy reservation, stale reply & crash recovery', async () => {
  const coord = new TransferableBufferCoordinator();
  const ledger = new MemoryReservationLedger({
    limits: { cpu: 1024 * 1024, gpu: 1024 * 1024, unified: 1024 * 1024 },
  });

  // 1. Exclusive owned buffer with 2 non-overlapping views -> SINGLE transferList entry, zero copied bytes
  const ownedBuf = new ArrayBuffer(256);
  new Uint8Array(ownedBuf).fill(0x5a);
  const viewA = new Uint8Array(ownedBuf, 0, 128);
  const viewB = new Float32Array(ownedBuf, 128, 32);

  const prepared = coord.prepareOutgoingMessage(
    [
      { viewId: 'pos', view: viewA, elementByteAlignment: 4 },
      { viewId: 'uv', view: viewB, elementByteAlignment: 4 },
    ],
    { jobId: 'job_zero_copy', generation: 1, metadata: { assetId: 'pine_01' } },
  );
  assert.equal(prepared.transferList.length, 1, 'Multi-view on same buffer must deduplicate transferList');
  assert.equal(prepared.transferredBytes, 256);
  assert.equal(prepared.copiedBytes, 0);
  assert.equal(prepared.message.transferMode, 'zero_copy_transfer');
  assert.equal(coord.getBufferState(ownedBuf), 'transferred_detached');

  // 2. Attempting to reuse detached buffer throws DETACHED_BUFFER and increments detachedMisuseCount
  assert.throws(
    () =>
      coord.prepareOutgoingMessage([{ viewId: 'reuse', view: viewA }], {
        jobId: 'job_reuse_bad',
        generation: 2,
      }),
    (err: unknown) => err instanceof TransferProtocolError && err.code === 'DETACHED_BUFFER',
  );
  assert.ok(coord.getDiagnostics().detachedMisuseCount >= 1);

  // 3. Shared live buffer MUST NOT be directly transferred -> reserves slice copy in MemoryReservationLedger
  const sharedBuf = new ArrayBuffer(512);
  new Uint8Array(sharedBuf).fill(0x33);
  const sharedView = new Uint8Array(sharedBuf, 64, 128);
  const sharedPrep = coord.prepareOutgoingMessage(
    [{ viewId: 'shared_slice', view: sharedView, sharedLiveResource: true }],
    { jobId: 'job_shared', generation: 1, ledger },
  );
  assert.equal(sharedPrep.message.transferMode, 'reserved_slice_copy');
  assert.equal(sharedPrep.copiedBytes, 128);
  assert.equal(sharedPrep.copyReservationIds.length, 1);
  assert.notEqual(sharedPrep.transferList[0], sharedBuf, 'Original shared buffer must remain intact');
  assert.equal(coord.getBufferState(sharedBuf), 'shared_readonly');
  for (const rId of sharedPrep.copyReservationIds) {
    ledger.releaseReservation(rId);
  }

  // 4. Non-transferable fallback environment uses structured clone cleanly
  const cloneBuf = new ArrayBuffer(64);
  const clonePrep = coord.prepareOutgoingMessage(
    [{ viewId: 'fallback', view: new Uint8Array(cloneBuf) }],
    { jobId: 'job_clone', generation: 1, supportsTransferables: false },
  );
  assert.equal(clonePrep.message.transferMode, 'fallback_clone');
  assert.equal(clonePrep.transferList.length, 0);

  // 5. Invalid range / misaligned offset / oversized metadata are rejected
  assert.throws(
    () => validateTransferRange(64, 3, 16, 4),
    (err: unknown) => err instanceof TransferProtocolError && err.code === 'MISALIGNED_OFFSET',
  );
  assert.throws(
    () => validateTransferRange(64, 48, 32, 4),
    (err: unknown) => err instanceof TransferProtocolError && err.code === 'INVALID_RANGE',
  );
  assert.throws(
    () =>
      coord.prepareOutgoingMessage([], {
        jobId: 'job_huge_meta',
        generation: 1,
        metadata: { blob: 'x'.repeat(20_000) },
        maxMetadataBytes: 4096,
      }),
    (err: unknown) => err instanceof TransferProtocolError && err.code === 'METADATA_TOO_LARGE',
  );

  // 6. Stale reply discard vs valid adoption
  const staleRes = coord.adoptReceivedReply(
    {
      protocolVersion: 1,
      jobId: 'job_zero_copy',
      generation: 1,
      ok: true,
      buffers: [ownedBuf],
      ranges: [{ viewId: 'pos', bufferIndex: 0, byteOffset: 0, byteLength: 128, elementByteAlignment: 4 }],
    },
    { jobId: 'job_zero_copy', generation: 2, receiverOwnerId: 'main' },
  );
  assert.equal(staleRes.accepted, false);
  assert.equal(staleRes.stale, true);
  assert.equal(coord.getDiagnostics().staleRepliesDropped, 1);

  // 7. Worker crash marks in-flight transferred buffers as `lost_on_crash` inside BoundedWorkerPool
  const pool = new BoundedWorkerPool({
    maxWorkers: 1,
    cooperativeHandler: () => {
      const err = new Error('Simulated worker OOM crash');
      err.name = 'WorkerCrashError';
      throw err;
    },
  });
  const crashBuf = new ArrayBuffer(128);
  const crashPrep = pool.transferCoordinator.prepareOutgoingMessage(
    [{ viewId: 'mesh', view: new Uint8Array(crashBuf) }],
    { jobId: 'crash_job_1', generation: 1 },
  );
  await assert.rejects(() =>
    pool.execute({
      jobKey: 'crash_job_1',
      kind: 'decode_glb',
      payload: crashPrep.message,
      transfer: crashPrep.transferList,
    }),
  );
  assert.equal(pool.transferCoordinator.getBufferState(crashBuf), 'lost_on_crash');
  assert.equal(pool.getDiagnostics().transferProtocol.crashLostBuffers, 1);
  pool.dispose();
});

// ---------------------------------------------------------------------------
// FRE-28: Content-Addressed Runtime & Offline Disk Cache
// ---------------------------------------------------------------------------

test('A3-FRE-28: Runtime ContentAddressedCache dedup, semantic key separation, corruption quarantine, quota/private-mode fallback & manifest revision invalidation', async () => {
  const bytes = new TextEncoder().encode('flux-compiled-payload-v1');
  const hashSync = sha256HexSync(bytes);
  const hashAsync = await sha256HexAsync(bytes);
  assert.equal(hashSync, hashAsync);
  assert.equal(hashSync.length, 64);

  const storage = new InMemoryContentCacheStorage();
  const cache = new ContentAddressedCache({
    storage,
    maxDiskBytes: 2048,
  });

  const keyParts = {
    contentSha256: hashSync,
    schemaVersion: '10.2.2-b-fixed-quality',
    toolVersion: '1.0.0-a3',
    decoderVersion: 'three-0.187.0',
  };

  // Same physical payload SHA-256 reused across two semantic texture roles -> distinct semantic keys!
  const semKeyAlbedo = buildRuntimeSemanticObjectKey({
    contentSha256: hashSync,
    assetId: 'pine_bark',
    role: 'baseColor',
    colorSpace: 'srgb',
    samplerKey: 'repeat_aniso4',
    representationClass: 'runtimeDerivative',
    preset: 'medium',
  });
  const semKeyMask = buildRuntimeSemanticObjectKey({
    contentSha256: hashSync,
    assetId: 'pine_bark',
    role: 'alphaMask',
    colorSpace: 'linear',
    samplerKey: 'repeat_aniso4',
    representationClass: 'runtimeDerivative',
    preset: 'medium',
  });
  assert.notEqual(semKeyAlbedo, semKeyMask, 'Same bytes with different roles must have distinct runtime semantic keys');

  // Key changes when schema/tool/decoder version changes
  const keyV1 = buildPayloadCacheKey(keyParts);
  const keyV2 = buildPayloadCacheKey({
    ...keyParts,
    toolVersion: '1.0.1-a3',
  });
  assert.notEqual(keyV1, keyV2);

  // Store & verified hit
  const putRes = await cache.putVerifiedPayload(keyParts, bytes, {
    logicalAssetId: 'pine_bark',
    manifestRevision: 1,
    approvalState: 'review_required',
  });
  assert.equal(putRes.stored, true);

  const hit = await cache.getVerifiedPayload(keyParts);
  assert.equal(hit.hit, true);
  assert.equal(Boolean(hit.quarantinedCorrupt), false);
  assert.deepEqual(hit.bytes, bytes);
  assert.equal(cache.getDiagnostics().diskHits, 1);

  // Corrupt stored bytes -> verified read detects hash mismatch, quarantines & removes entry cleanly!
  const corrupted = new Uint8Array(bytes);
  corrupted[0] ^= 0xff;
  storage.corruptEntryForTest(putRes.payloadKey, corrupted);
  const corruptHit = await cache.getVerifiedPayload(keyParts);
  assert.equal(corruptHit.hit, false);
  assert.equal(corruptHit.quarantinedCorrupt, true);
  assert.equal(cache.getDiagnostics().quarantinedCount, 1);

  // Re-populate after quarantine
  cache.clearQuarantine(putRes.payloadKey);
  await cache.putVerifiedPayload(keyParts, bytes, {
    logicalAssetId: 'pine_bark',
    manifestRevision: 1,
    approvalState: 'review_required',
  });
  const rebuiltHit = await cache.getVerifiedPayload(keyParts);
  assert.equal(rebuiltHit.hit, true);

  // Quota failure & private-mode unavailable degrade cleanly without crashing
  storage.setSimulateQuotaExceeded(true);
  const quotaRes = await cache.putVerifiedPayload(keyParts, bytes, {
    manifestRevision: 1,
    approvalState: 'review_required',
  });
  assert.equal(quotaRes.stored, false);
  assert.equal(cache.getDiagnostics().quotaFailureCount, 1);
  storage.setSimulateQuotaExceeded(false);

  storage.setAvailable(false);
  const privGet = await cache.getVerifiedPayload(keyParts);
  assert.equal(privGet.hit, false);
  storage.setAvailable(true);

  // Stale manifest revision invalidation removes outdated entries
  const removed = await cache.invalidateStaleRevisions(2);
  assert.equal(removed, 1);
  assert.equal((await cache.getVerifiedPayload(keyParts)).hit, false);
});

// ---------------------------------------------------------------------------
// FRE-32: Chunked Processing, Streaming GLB Repack & Validation
// ---------------------------------------------------------------------------

test('A3-FRE-32: Streaming chunked hash, <=32 KiB GLB repack crossing chunk boundaries, interleaved stride, sparse, external .bin, malformed rejection, low-memory block & cancellation', async () => {
  await withTempDir('fre32', async (tmpDir) => {
    // 1. Multi-variant + interleaved-stride GLB exceeding 128 KiB (gridN=60 -> ~200 KiB)
    const { glb: interleavedGlb } = buildSyntheticGridGlb({
      gridN: 60,
      nodeName: 'Spruce_VarA',
      secondVariantName: 'Spruce_VarB',
      interleavedStride: true,
    });
    assert.ok(interleavedGlb.byteLength > 128 * 1024, 'Synthetic GLB must span multiple 32 KiB chunks');

    const glbPath = path.join(tmpDir, 'spruce_interleaved.glb');
    await fs.writeFile(glbPath, interleavedGlb);

    // Bounded chunked SHA-256 hash matches Node whole-file SHA-256
    const streamedHash = await hashFileChunked(glbPath, 32 * 1024);
    const expectedHash = crypto.createHash('sha256').update(interleavedGlb).digest('hex');
    assert.equal(streamedHash.sha256, expectedHash);
    assert.ok(streamedHash.chunkCount >= 4);
    assert.ok(streamedHash.maxChunkReadBytes <= 32 * 1024);

    // Open streaming + discover variant groups
    const handle = await openGltfStreaming(glbPath, tmpDir);
    try {
      assert.equal(handle.validation.valid, true);
      const groups = discoverVariantGroups(handle.doc);
      assert.equal(groups.length, 2);

      // Repack Variant A with bounded 32 KiB reads + exact byte-for-byte accessor verification
      const repackA = await repackVariantChunked(handle, groups[0].rootNodeIndices, {
        maxChunkBytes: 32 * 1024,
        verifyExactAccessorEquality: true,
      });
      assert.equal(repackA.exactAccessorByteEquality, true);
      assert.ok(repackA.chunkCount >= 3, 'Must read binary in bounded chunks');
      assert.ok(repackA.maxChunkReadBytes <= 32 * 1024, 'Single read must never exceed chunk ceiling');

      // Repack Variant B should be much smaller than Variant A (proving unreachable bufferViews dropped)
      const repackB = await repackVariantChunked(handle, groups[1].rootNodeIndices, {
        maxChunkBytes: 32 * 1024,
        verifyExactAccessorEquality: true,
      });
      assert.equal(repackB.exactAccessorByteEquality, true);
      assert.ok(repackB.glbBytes.byteLength < repackA.glbBytes.byteLength / 5);

      // Low-memory budget blocks impossible allocation cleanly WITHOUT reducing quality!
      const tinyLedger = new MemoryReservationLedger({
        limits: { cpu: 4096, gpu: 4096, unified: 4096 },
      });
      await assert.rejects(
        () =>
          repackVariantChunked(handle, groups[0].rootNodeIndices, {
            maxChunkBytes: 32 * 1024,
            ledger: tinyLedger,
          }),
        /BLOCKED_MEMORY_BUDGET/,
      );
    } finally {
      await handle.close();
    }

    // 2. Sparse accessor GLB passes structural & chunked repack verification
    const { glb: sparseGlb } = buildSyntheticGridGlb({ gridN: 10, sparsePosition: true });
    const sparsePath = path.join(tmpDir, 'sparse.glb');
    await fs.writeFile(sparsePath, sparseGlb);
    const sparseHandle = await openGltfStreaming(sparsePath, tmpDir);
    try {
      assert.equal(sparseHandle.validation.valid, true);
      const sparseRepack = await repackVariantChunked(sparseHandle, [0], {
        maxChunkBytes: 16 * 1024,
        verifyExactAccessorEquality: true,
      });
      assert.equal(sparseRepack.exactAccessorByteEquality, true);
    } finally {
      await sparseHandle.close();
    }

    // 3. External .gltf + .bin streaming support
    const { doc: extDoc, bin: extBin } = buildSyntheticGridGlb({ gridN: 12 });
    const extDocCopy: GltfDocumentJson = {
      ...extDoc,
      buffers: [{ uri: 'mesh_data.bin', byteLength: extBin.byteLength }],
    };
    const extGltfPath = path.join(tmpDir, 'external_mesh.gltf');
    await fs.writeFile(extGltfPath, JSON.stringify(extDocCopy));
    await fs.writeFile(path.join(tmpDir, 'mesh_data.bin'), extBin);
    const extHandle = await openGltfStreaming(extGltfPath, tmpDir);
    try {
      assert.equal(extHandle.validation.valid, true);
      const extRepack = await repackVariantChunked(extHandle, [0], {
        maxChunkBytes: 8 * 1024,
        verifyExactAccessorEquality: true,
      });
      assert.equal(extRepack.exactAccessorByteEquality, true);
    } finally {
      await extHandle.close();
    }

    // 4. Negative tests: NaN float, out-of-range index, unsupported required extension, truncated GLB
    const { doc: nanDoc, bin: nanBin } = buildSyntheticGridGlb({ gridN: 4, nanVertex: true });
    const nanAcc = nanDoc.accessors![0];
    const nanBv = nanDoc.bufferViews![nanAcc.bufferView!];
    const nanSlice = nanBin.subarray(nanBv.byteOffset ?? 0, (nanBv.byteOffset ?? 0) + nanBv.byteLength);
    const nanIssues = validateAccessorPayloadValues(nanAcc, nanSlice, nanBv.byteStride);
    assert.ok(nanIssues.some((i) => i.code === 'NON_FINITE_FLOAT'));

    const { doc: badIdxDoc, bin: badIdxBin } = buildSyntheticGridGlb({ gridN: 4, outOfRangeIndex: true });
    const idxAcc = badIdxDoc.accessors![3];
    const idxBv = badIdxDoc.bufferViews![idxAcc.bufferView!];
    const idxSlice = badIdxBin.subarray(idxBv.byteOffset ?? 0, (idxBv.byteOffset ?? 0) + idxBv.byteLength);
    const badIdxIssues = validateAccessorPayloadValues(idxAcc, idxSlice, idxBv.byteStride, {
      maxVertexIndex: badIdxDoc.accessors![0].count,
    });
    assert.ok(badIdxIssues.some((i) => i.code === 'INDEX_OUT_OF_RANGE'));

    const { doc: badExtDoc } = buildSyntheticGridGlb({
      gridN: 4,
      unsupportedExtension: 'VENDOR_unknown_proprietary_mesh',
    });
    const badExtVal = validateGltfJsonStructure(badExtDoc, [1024 * 1024]);
    assert.equal(badExtVal.valid, false);
    assert.ok(badExtVal.issues.some((i) => i.code === 'UNSUPPORTED_REQUIRED_EXTENSION'));

    assert.throws(() => parseGlbHeaderFromPrefix(new Uint8Array(20), 20));

    // 5. Cancellation stops chunked processing cleanly
    const abortCtrl = new AbortController();
    abortCtrl.abort();
    await assert.rejects(() =>
      processBoundedBinaryRange(
        { byteLength: 64 * 1024, readRange: async (_o, l) => new Uint8Array(l) },
        0,
        64 * 1024,
        () => {},
        { maxChunkBytes: 4096, signal: abortCtrl.signal },
      ),
    );

    // 6. Symlink escape outside master root is blocked
    const outsideFile = path.join(os.tmpdir(), `flux-outside-${Date.now()}.txt`);
    await fs.writeFile(outsideFile, 'outside');
    const linkPath = path.join(tmpDir, 'escape_link.glb');
    try {
      await fs.symlink(outsideFile, linkPath);
      const check = await resolveContainedRealPath(tmpDir, linkPath);
      assert.equal(check.ok, false);
    } finally {
      await fs.rm(outsideFile, { force: true });
    }
  });
});

// ---------------------------------------------------------------------------
// FRE-39: Automatic LOD Generation (Real MeshoptSimplifier QEM)
// ---------------------------------------------------------------------------

test('A3-FRE-39: Real MeshoptSimplifier monotonic preset LODs, Ultimate exact preservation, authored LOD reuse, zero upsampling, skin/morph rejection', async () => {
  // Dense 64x64 grid -> 8,192 triangles
  const { doc, bin, triangleCount } = buildSyntheticGridGlb({ gridN: 64 });
  assert.equal(triangleCount, 8192);

  // Ultimate MUST NOT invoke simplifier and must preserve exact triangle count
  const ult = await generatePresetLod(doc, bin, { preset: 'ultimate' });
  assert.equal(ult.action, 'preserved_ultimate_exact');
  assert.equal(ult.outputTriangles, triangleCount);
  assert.equal(ult.geometricError, 0);
  assert.equal(ult.visualReviewRequired, false);

  // Lower presets produce monotonic triangle counts <= target with visualReviewRequired: true
  const vl = await generatePresetLod(doc, bin, { preset: 'very_low', targetTrianglesOverride: 800 });
  const low = await generatePresetLod(doc, bin, { preset: 'low', targetTrianglesOverride: 1600 });
  const med = await generatePresetLod(doc, bin, { preset: 'medium', targetTrianglesOverride: 3200 });
  const high = await generatePresetLod(doc, bin, { preset: 'high', targetTrianglesOverride: 5500 });

  assert.equal(vl.action, 'simplified_meshopt_qem');
  assert.equal(low.action, 'simplified_meshopt_qem');
  assert.equal(med.action, 'simplified_meshopt_qem');
  assert.equal(high.action, 'simplified_meshopt_qem');
  assert.equal(vl.visualReviewRequired, true);
  assert.equal(med.visualReviewRequired, true);
  assert.equal(vl.uvPreserved, true);
  assert.equal(vl.materialCount, 1);
  assert.deepEqual(vl.preservedPivot, [0, 0, 0]);
  assert.deepEqual(ult.preservedPivot, [0, 0, 0]);

  assert.ok(vl.outputTriangles <= low.outputTriangles, `very_low (${vl.outputTriangles}) <= low (${low.outputTriangles})`);
  assert.ok(low.outputTriangles <= med.outputTriangles, `low (${low.outputTriangles}) <= medium (${med.outputTriangles})`);
  assert.ok(med.outputTriangles <= high.outputTriangles, `medium (${med.outputTriangles}) <= high (${high.outputTriangles})`);
  assert.ok(high.outputTriangles < ult.outputTriangles, `high (${high.outputTriangles}) < ultimate (${ult.outputTriangles})`);

  // Zero upsampling when source is already below target
  const small = buildSyntheticGridGlb({ gridN: 4 }); // 32 triangles
  const noUpsample = await generatePresetLod(small.doc, small.bin, {
    preset: 'medium',
    targetTrianglesOverride: 5000,
  });
  assert.equal(noUpsample.action, 'kept_below_target_no_upsample');
  assert.equal(noUpsample.outputTriangles, small.triangleCount);

  // Authored LOD reuse path
  const authored = await generatePresetLod(small.doc, small.bin, {
    preset: 'low',
    reusedAuthoredLod: true,
  });
  assert.equal(authored.action, 'reused_authored_lod');
  assert.equal(authored.visualReviewRequired, false);

  // Skinned and morph-target geometry MUST be cleanly rejected rather than destructively mangled
  const skinned = buildSyntheticGridGlb({ gridN: 10, includeSkin: true });
  await assert.rejects(
    () =>
      generatePresetLod(skinned.doc, skinned.bin, {
        preset: 'low',
        targetTrianglesOverride: 50,
      }),
    /skinned mesh/i,
  );

  const morphed = buildSyntheticGridGlb({ gridN: 10, includeMorphTarget: true });
  await assert.rejects(
    () =>
      generatePresetLod(morphed.doc, morphed.bin, {
        preset: 'low',
        targetTrianglesOverride: 50,
      }),
    /morph targets/i,
  );
});

// ---------------------------------------------------------------------------
// FRE-40: KTX2 Container, Color/Normal/Alpha Mip Fidelity & RuntimeCodecAdapter
// ---------------------------------------------------------------------------

test('A3-FRE-40: Texture role-aware KTX2 mip chain (sRGB, linear normal renormalization, foliage alpha coverage), Ultimate lossless PNG preservation & corrupted KTX2 rejection', async () => {
  // Confirm honest local toktx probe (never fabricates toktx availability)
  const toktxProbe = detectToktxCli();
  assert.equal(typeof toktxProbe.available, 'boolean');

  const colorPng = buildSyntheticPng(128, 128, 'color');
  const normalPng = buildSyntheticPng(128, 128, 'normal');
  const foliagePng = buildSyntheticPng(128, 128, 'foliage_alpha');

  // 1. Ultimate preserves exact original PNG bytes & texels (ZERO lossy compression!)
  const ultColor = await compilePngTextureForPreset(colorPng, {
    preset: 'ultimate',
    role: 'baseColor',
  });
  assert.equal(ultColor.format, 'png');
  assert.equal(ultColor.lossyApplied, false);
  assert.equal(ultColor.exactUltimateTexelEquivalence, true);
  assert.equal(ultColor.outputWidth, 128);
  assert.equal(ultColor.outputHeight, 128);
  assert.deepEqual(ultColor.bytes, colorPng);

  // 2. Medium compiles verified Khronos KTX 2.0 mipmapped container with sRGB transfer for baseColor
  const medColor = await compilePngTextureForPreset(colorPng, {
    preset: 'medium',
    role: 'baseColor',
  });
  assert.equal(medColor.format, 'ktx2');
  assert.equal(medColor.colorSpace, 'srgb');
  assert.ok(medColor.mipCount >= 7);
  const colorHeader = inspectKtx2Container(medColor.bytes);
  assert.equal(colorHeader.valid, true);
  assert.equal(colorHeader.width, 128);
  assert.equal(colorHeader.height, 128);
  assert.equal(colorHeader.isSrgb, true);
  assert.equal(colorHeader.mipCount, medColor.mipCount);

  // 3. Normal map uses linear color space and preserves unit-length normal renormalization across mips
  const medNormal = await compilePngTextureForPreset(normalPng, {
    preset: 'medium',
    role: 'normal',
  });
  assert.equal(medNormal.format, 'ktx2');
  assert.equal(medNormal.colorSpace, 'linear');
  assert.ok(
    medNormal.normalUnitLengthMaxError !== null && medNormal.normalUnitLengthMaxError < 0.03,
    `Expected renormalized normal max length error < 0.03, got ${medNormal.normalUnitLengthMaxError}`,
  );
  const normalHeader = inspectKtx2Container(medNormal.bytes);
  assert.equal(normalHeader.valid, true);
  assert.equal(normalHeader.isSrgb, false);

  // 4. Alpha-masked foliage preserves alpha coverage across mip chain
  const medFoliage = await compilePngTextureForPreset(foliagePng, {
    preset: 'medium',
    role: 'alphaMask',
    preserveAlphaCoverage: true,
    alphaCutoff: 0.5,
  });
  assert.equal(medFoliage.format, 'ktx2');
  assert.ok(
    medFoliage.alphaCoverageMaxMipDelta !== null && medFoliage.alphaCoverageMaxMipDelta <= 0.15,
    `Expected preserved foliage alpha coverage delta <= 0.15, got ${medFoliage.alphaCoverageMaxMipDelta}`,
  );
  const decodedFoliage = PNG.sync.read(Buffer.from(foliagePng));
  const baseCov = computeAlphaCoverage(new Uint8Array(decodedFoliage.data), 0.5);
  assert.ok(baseCov > 0.4 && baseCov < 0.6);

  // 5. Corrupted KTX2 buffer is cleanly rejected without throwing
  const corruptKtx2 = new Uint8Array(medColor.bytes);
  corruptKtx2[0] = 0x00;
  corruptKtx2[1] = 0x00;
  const corruptSummary = inspectKtx2Container(corruptKtx2);
  assert.equal(corruptSummary.valid, false);
  assert.ok(corruptSummary.error);

  // 6. GPU mip chain VRAM estimator & RuntimeCodecAdapter worker limits + local Basis transcoder path
  const gpuBytesBc7 = estimateKtx2GpuMipChainBytes(1024, 1024, 11, 16, 4);
  assert.ok(gpuBytesBc7 > 1_048_576 && gpuBytesBc7 < 1_600_000);

  const codecAdapter = new RuntimeCodecAdapter({ hardwareProfile: 'baseline_low' });
  assert.equal(codecAdapter.getDiagnostics().ktx2WorkerLimit, 1);
  assert.ok(codecAdapter.getDiagnostics().ktx2TranscoderPath.includes('assets/codecs/basis/'));
  const loader = new GLTFLoader();
  codecAdapter.configureGltfLoader(loader);
  assert.equal(codecAdapter.getDiagnostics().meshoptDecoderAttached, true);
  assert.equal(codecAdapter.getDiagnostics().ktx2LoaderAttached, true);
  codecAdapter.setHardwareProfile('high_tier');
  assert.equal(codecAdapter.getDiagnostics().ktx2WorkerLimit, 2);
  codecAdapter.dispose();
});

// ---------------------------------------------------------------------------
// FRE-41: Real Meshopt Geometry Compression (`meshoptimizer@1.3.0`)
// ---------------------------------------------------------------------------

test('A3-FRE-41: Real MeshoptEncoder + MeshoptDecoder EXT_meshopt_compression bit-exact round-trip, compression gain, Ultimate quantization ban, corrupted stream rejection & peak RAM reservation', async () => {
  const { doc, bin } = buildSyntheticGridGlb({ gridN: 48 });
  const ledger = new MemoryReservationLedger({
    limits: { cpu: 64 * 1024 * 1024, gpu: 64 * 1024 * 1024, unified: 64 * 1024 * 1024 },
  });

  // 1. Medium preset encodes real EXT_meshopt_compression with bit-exact decoded verification!
  const compressed = await compressGlbWithMeshopt(doc, bin, {
    preset: 'medium',
    ledger,
  });
  assert.equal(compressed.applied, true);
  assert.equal(compressed.losslessVerified, true);
  assert.ok(
    compressed.compressionRatio < 0.85,
    `Expected real Meshopt compression ratio < 0.85, got ${compressed.compressionRatio.toFixed(3)}`,
  );
  assert.ok(compressed.compressedGeometryBytes < compressed.rawGeometryBytes);
  assert.equal(ledger.getSnapshot().activeReservationCount, 0, 'Peak RAM reservation must be released');

  // 2. Verify independent round-trip decode on produced doc + binBytes
  const verified = await verifyMeshoptGlbDecode(compressed.doc, compressed.binBytes);
  assert.equal(verified.valid, true);
  assert.ok(verified.decodedBufferViews >= 4);
  assert.equal(verified.decodedTotalBytes, bin.byteLength);

  // 3. Corrupted compressed stream MUST fail verification cleanly
  const corruptedBin = new Uint8Array(compressed.binBytes);
  corruptedBin[corruptedBin.byteLength - 20] ^= 0xff;
  corruptedBin[corruptedBin.byteLength - 19] ^= 0xaa;
  const corruptCheck = await verifyMeshoptGlbDecode(compressed.doc, corruptedBin);
  assert.equal(corruptCheck.valid, false);

  // 4. Ultimate forbids quantization unconditionally
  await assert.rejects(
    () =>
      compressGlbWithMeshopt(doc, bin, {
        preset: 'ultimate',
        allowQuantization: true,
      }),
    /quantization is strictly forbidden on Ultimate/i,
  );

  // 5. Ultimate lossless default emits exact uncompressed GLB with losslessVerified = true
  const ultExact = await compressGlbWithMeshopt(doc, bin, { preset: 'ultimate' });
  assert.equal(ultExact.applied, false);
  assert.equal(ultExact.losslessVerified, true);

  // 6. Insufficient decoded-peak memory budget blocks compression cleanly
  const tinyLedger = new MemoryReservationLedger({
    limits: { cpu: 1024, gpu: 1024, unified: 1024 },
  });
  await assert.rejects(
    () =>
      compressGlbWithMeshopt(doc, bin, {
        preset: 'medium',
        ledger: tinyLedger,
      }),
    /BLOCKED_MEMORY_BUDGET/,
  );
});

// ---------------------------------------------------------------------------
// FRE-03 + FRE-28 Offline Compiler End-to-End Pipeline, Dedup, Resume & CLI
// ---------------------------------------------------------------------------

test('A3-FRE-03 & FRE-28: Standalone compiler scan/plan/dry-run/build/resume/verify, repeat-build determinism, master read-only integrity, physical dedup across maps, partial closure & AssetManager import', async () => {
  await withTempDir('compiler-e2e', async (rootDir) => {
    const masterDir = path.join(rootDir, 'master_readonly');
    const outDir1 = path.join(rootDir, 'compiled_out_1');
    const outDir2 = path.join(rootDir, 'compiled_out_2');
    const cacheDir = path.join(rootDir, 'flux_cache');

    // Populate synthetic external master directory with 2 maps sharing identical physical bark PNG
    await fs.mkdir(path.join(masterDir, 'map_mile01', 'trees'), { recursive: true });
    await fs.mkdir(path.join(masterDir, 'map_mile02', 'props'), { recursive: true });

    const { glb: treeGlb } = buildSyntheticGridGlb({
      gridN: 42,
      nodeName: 'PineTree_01',
      authoredLod1Name: 'PineTree_01_LOD1',
    });
    const sharedBarkPng = buildSyntheticPng(64, 64, 'color');
    const normalPng = buildSyntheticPng(64, 64, 'normal');

    await fs.writeFile(path.join(masterDir, 'map_mile01', 'trees', 'pine_tree.glb'), treeGlb);
    await fs.writeFile(path.join(masterDir, 'map_mile01', 'trees', 'pine_albedo.png'), sharedBarkPng);
    await fs.writeFile(path.join(masterDir, 'map_mile01', 'trees', 'pine_normal.png'), normalPng);
    // Identical bytes placed in map_mile02 with a different filename -> must deduplicate physical payload!
    await fs.writeFile(path.join(masterDir, 'map_mile02', 'props', 'shared_bark_basecolor.png'), sharedBarkPng);

    // 1. Separate master/out root guard blocks same or nested outDir
    await assert.rejects(() => assertSeparateMasterAndOutRoots(masterDir, masterDir));
    await assert.rejects(() =>
      assertSeparateMasterAndOutRoots(masterDir, path.join(masterDir, 'nested_out')),
    );

    // 2. Scan + Plan + Dry-run write ZERO compiled payloads
    const scan = await scanMasterDirectory(masterDir);
    assert.equal(scan.models, 1);
    assert.equal(scan.textures, 3);
    assert.equal(scan.totalFiles, 4);

    const baseOpts = {
      masterDir,
      outDir: outDir1,
      cacheDir,
      presets: ALL_GRAPHICS_PRESETS,
      memoryBudgetMb: 256,
      maxWorkers: 1,
      maxChunkBytes: 64 * 1024,
    };

    const plan = await planCompilation(scan, baseOpts);
    assert.ok(plan.tasks.length >= 18);

    const dryRun = await executeCompilation({ ...baseOpts, dryRun: true });
    assert.equal(dryRun.dryRun, true);
    assert.equal(dryRun.manifestPath, null);

    // 3. First full build across all 6 fixed presets
    const build1 = await executeCompilation(baseOpts);
    assert.equal(build1.ok, true, `build1 failed: ${build1.errors.join(' | ')}`);
    assert.equal(build1.failedTasks, 0);
    assert.equal(build1.masterChecksumDiffCount, 0, 'Master directory MUST remain byte-identical!');
    assert.ok(build1.manifestPath);
    assert.ok(build1.uniquePhysicalPayloads < build1.totalTasks, 'Shared PNG across maps must deduplicate');

    // 4. Verify compiled output & manifest schema/hashes
    const verify1 = await verifyCompiledOutput(outDir1, masterDir);
    assert.equal(verify1.valid, true, `Verify issues: ${verify1.schemaIssues.join('; ')}`);
    assert.equal(verify1.checkedPayloads, build1.uniquePhysicalPayloads);

    const manifestRaw1 = await fs.readFile(build1.manifestPath!, 'utf8');
    const manifest1: FluxBundleManifest = JSON.parse(manifestRaw1);
    const val1 = validateBundleManifest(manifest1);
    assert.equal(val1.valid, true);

    // Strict invariants: EVERY compiled asset has approvalState === 'review_required', and Ultimate is original fidelity lossless!
    for (const asset of manifest1.assets) {
      assert.equal(asset.approvalState, 'review_required');
      const ult = asset.presets.ultimate;
      assert.ok(ult, `Asset ${asset.id} must have ultimate preset entry`);
      assert.equal(ult!.representationClass, 'runtimeOriginalFidelity');
      assert.equal(ult!.lossyApplied, false);
    }

    // 5. Repeat build into outDir2 sharing cacheDir -> 100% cache hits & IDENTICAL manifest SHA-256!
    const build2 = await executeCompilation({ ...baseOpts, outDir: outDir2 });
    assert.equal(build2.ok, true);
    assert.equal(build2.failedTasks, 0);
    assert.equal(build2.cacheHits, build2.totalTasks, 'Repeat build must hit 100% content cache');
    const manifestRaw2 = await fs.readFile(build2.manifestPath!, 'utf8');
    const sha1 = crypto.createHash('sha256').update(manifestRaw1).digest('hex');
    const sha2 = crypto.createHash('sha256').update(manifestRaw2).digest('hex');
    assert.equal(sha2, sha1, 'Repeat build must produce deterministic byte-identical manifest');

    // 6. Interrupted build + safe resume recovery (FRE-28) across all 6 fixed presets
    const outDirResume = path.join(rootDir, 'compiled_resume');
    const cacheDirResume = path.join(rootDir, 'flux_cache_resume');
    const interrupted = await executeCompilation({
      ...baseOpts,
      outDir: outDirResume,
      cacheDir: cacheDirResume,
      abortAfterTasks: 5,
    });
    assert.equal(interrupted.interrupted, true);
    assert.equal(interrupted.manifestPath, null, 'Interrupted build must NOT publish half-written manifest');

    const resumed = await executeCompilation({
      ...baseOpts,
      outDir: outDirResume,
      cacheDir: cacheDirResume,
      resume: true,
    });
    assert.equal(resumed.resumed, true);
    assert.equal(resumed.ok, true);
    assert.equal(resumed.failedTasks, 0);
    assert.ok(resumed.manifestPath);
    const verifyResumed = await verifyCompiledOutput(outDirResume, masterDir);
    assert.equal(
      verifyResumed.valid,
      true,
      `Resumed build verification failed: ${verifyResumed.schemaIssues.join('; ')}`,
    );
    const manifestRawResumed = await fs.readFile(resumed.manifestPath!, 'utf8');
    const shaResumed = crypto.createHash('sha256').update(manifestRawResumed).digest('hex');
    assert.equal(shaResumed, sha1, 'Resumed build must produce deterministic byte-identical manifest');

    // 7. Partial map bundle closure + GitHub Pages subpath & Steam native resolvers (FRE-03)
    const webResolver = new BrowserSubpathAssetResolver('/11-miles-web-edition');
    const steamResolver = new NativeFileAssetResolver('file:///C:/Games/11Miles');
    const closure = resolveMapBundleClosure(manifest1, 'map_mile01', 'medium', webResolver);
    assert.equal(closure.ok, true);
    assert.ok(closure.resolvedUrls.every((u) => u.startsWith('/11-miles-web-edition/')));
    const steamUrl = steamResolver.resolve('assets/compiled/payloads/aa/test.glb');
    assert.equal(steamUrl, 'file:///C:/Games/11Miles/assets/compiled/payloads/aa/test.glb');

    // 8. Wire into AssetManager -> imports as review_required (NEVER auto-approved, NEVER loads into gameplay!)
    const manager = new AssetManager();
    const imp = manager.importCompiledBundleManifest(manifest1);
    assert.equal(imp.valid, true);
    assert.equal(imp.importedCount, manifest1.assets.length);
    const firstId = manifest1.assets[0].id;
    const elig = manager.registry.evaluateLoadEligibility(firstId, { preset: 'medium' });
    assert.equal(elig.allowed, false);
    assert.equal(elig.reason, 'approval_required');
    const diag = manager.getRuntimeDiagnostics();
    assert.ok(diag.codecs);
    assert.ok(diag.contentCache);
    assert.ok(diag.transferProtocol);
    manager.dispose();

    // 9. CompilerDiskCache corruption quarantine test
    const diskCache = new CompilerDiskCache(path.join(rootDir, 'corrupt_cache_test'));
    const cKey = computeCompilerCacheKey({
      sourceSha256: 'a'.repeat(64),
      compilerVersion: '1.0.0-a3',
      codecVersions: { meshopt: 'meshoptimizer@1.3.0' },
      preset: 'medium',
      presetPolicyJson: '{}',
      variantId: 'default',
      dependencyHashes: [],
    });
    const meta = await diskCache.put(cKey, 'glb', new Uint8Array([1, 2, 3, 4]), { test: true });
    const firstLookup = await diskCache.get(cKey);
    assert.ok(firstLookup);
    // Tamper payload blob on disk
    const blobFile = path.join(
      rootDir,
      'corrupt_cache_test',
      'blobs',
      meta.payloadSha256.slice(0, 2),
      `${meta.payloadSha256}.glb`,
    );
    await fs.writeFile(blobFile, new Uint8Array([9, 9, 9, 9]));
    const afterTamper = await diskCache.get(cKey);
    assert.equal(afterTamper, null);
    assert.equal(diskCache.getStats().corruptedCount, 1);

    // 10. Standalone CLI entry point works end-to-end (`help`, `verify`)
    const exitHelp = await runCli(['help']);
    assert.equal(exitHelp, 0);
    const exitVerify = await runCli(['verify', '--master', masterDir, '--out', outDir1]);
    assert.equal(exitVerify, 0);
  });
});

// ---------------------------------------------------------------------------
// Protected Asset Immutability Verification (Volvo240.glb & flux-intro.mp4)
// ---------------------------------------------------------------------------

test('A3-PROTECTED: Volvo240.glb and flux-intro.mp4 remain byte-identical with exact canonical SHA-256', async () => {
  const volvoPath = path.resolve(process.cwd(), 'public/assets/model/Volvo240.glb');
  const introPath = path.resolve(process.cwd(), 'public/assets/flux-intro.mp4');

  const volvo = await hashFileChunked(volvoPath);
  const intro = await hashFileChunked(introPath);

  assert.equal(volvo.fileByteLength, 21_130_228);
  assert.equal(
    volvo.sha256,
    '20fbd9fd11260a981c26b6dd409dcf407e88a630e31a55b22948debaa60caa22',
  );
  assert.equal(intro.fileByteLength, 445_202);
  assert.equal(
    intro.sha256,
    'fde5b8bca622377ab2f57be6bd8e01955a6e0b83cec776c7c3e3c84fe636867b',
  );
});
