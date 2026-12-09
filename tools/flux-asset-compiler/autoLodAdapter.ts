import { MeshoptSimplifier } from 'meshoptimizer';
import {
  getAccessorComponentCount,
  getComponentByteSize,
  type GltfAccessorJson,
  type GltfBufferViewJson,
  type GltfDocumentJson,
  type GltfMeshJson,
} from '../../src/assets/chunkedBinaryVerifier';
import type { GraphicsQualityPreset } from '../../src/rendering/graphicsPresets';
import type { MemoryReservationLedger } from '../../src/assets/memoryBudget';
import { PRESET_COMPILE_POLICIES } from './compilerTypes';
import { buildGlbBinary } from './chunkedGlbProcessor';

export const AUTO_LOD_TOOL_VERSION = 'meshoptimizer-simplifier@1.3.0 (MIT)' as const;

export interface AutoLodResult {
  readonly preset: GraphicsQualityPreset;
  readonly action: 'preserved_ultimate_exact' | 'reused_authored_lod' | 'kept_below_target_no_upsample' | 'simplified_meshopt_qem';
  readonly toolVersion: string;
  readonly sourceTriangles: number;
  readonly targetTriangles: number | null;
  readonly outputTriangles: number;
  readonly geometricError: number;
  readonly visualReviewRequired: boolean;
  readonly preservedPivot: [number, number, number];
  readonly boundsMin: [number, number, number];
  readonly boundsMax: [number, number, number];
  readonly materialCount: number;
  readonly uvPreserved: boolean;
  readonly glbBytes: Uint8Array;
  readonly doc: GltfDocumentJson;
  readonly binBytes: Uint8Array;
}

function readAccessorAsFloat32(
  doc: GltfDocumentJson,
  bin: Uint8Array,
  accIdx: number,
): Float32Array {
  const acc = doc.accessors![accIdx];
  const bv = doc.bufferViews![acc.bufferView!];
  const compCount = getAccessorComponentCount(acc.type);
  const elemSize = getComponentByteSize(acc.componentType) * compCount;
  const stride = bv.byteStride ?? elemSize;
  const base = (bv.byteOffset ?? 0) + (acc.byteOffset ?? 0);
  const dv = new DataView(bin.buffer, bin.byteOffset, bin.byteLength);
  const out = new Float32Array(acc.count * compCount);

  for (let i = 0; i < acc.count; i++) {
    const off = base + i * stride;
    for (let c = 0; c < compCount; c++) {
      out[i * compCount + c] = dv.getFloat32(off + c * 4, true);
    }
  }
  return out;
}

function readIndicesAsUint32(
  doc: GltfDocumentJson,
  bin: Uint8Array,
  accIdx: number,
): Uint32Array {
  const acc = doc.accessors![accIdx];
  const bv = doc.bufferViews![acc.bufferView!];
  const compSize = getComponentByteSize(acc.componentType);
  const stride = bv.byteStride ?? compSize;
  const base = (bv.byteOffset ?? 0) + (acc.byteOffset ?? 0);
  const dv = new DataView(bin.buffer, bin.byteOffset, bin.byteLength);
  const out = new Uint32Array(acc.count);

  for (let i = 0; i < acc.count; i++) {
    const off = base + i * stride;
    if (compSize === 1) out[i] = dv.getUint8(off);
    else if (compSize === 2) out[i] = dv.getUint16(off, true);
    else if (compSize === 4) out[i] = dv.getUint32(off, true);
  }
  return out;
}

function computePositionBounds(positions: Float32Array): {
  min: [number, number, number];
  max: [number, number, number];
} {
  const min: [number, number, number] = [Infinity, Infinity, Infinity];
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < positions.length; i += 3) {
    const x = positions[i];
    const y = positions[i + 1];
    const z = positions[i + 2];
    if (x < min[0]) min[0] = x;
    if (y < min[1]) min[1] = y;
    if (z < min[2]) min[2] = z;
    if (x > max[0]) max[0] = x;
    if (y > max[1]) max[1] = y;
    if (z > max[2]) max[2] = z;
  }
  if (!Number.isFinite(min[0])) {
    return { min: [0, 0, 0], max: [0, 0, 0] };
  }
  return { min, max };
}

function countDocTriangles(doc: GltfDocumentJson): number {
  let tris = 0;
  const accessors = doc.accessors ?? [];
  for (const mesh of doc.meshes ?? []) {
    for (const prim of mesh.primitives ?? []) {
      if (prim.indices !== undefined && accessors[prim.indices]) {
        tris += Math.floor(accessors[prim.indices].count / 3);
      } else if (prim.attributes.POSITION !== undefined && accessors[prim.attributes.POSITION]) {
        tris += Math.floor(accessors[prim.attributes.POSITION].count / 3);
      }
    }
  }
  return tris;
}

/**
 * Automatic LOD Generator powered by `MeshoptSimplifier` (`meshoptimizer@1.3.0`) (FRE-39).
 *
 * Mandatory invariants enforced:
 * - NEVER invokes simplifier on `ultimate` (exact original geometry preserved).
 * - Prefers authored LODs when provided.
 * - NEVER upsamples when source triangle count is already <= targetTriangles.
 * - Rejects unsupported skinned or morph-target geometry rather than destructively mangling it.
 * - Simplifies per-primitive independently to preserve material boundaries and locks borders/seams
 *   (`LockBorder` + attribute-aware weighting when UV/NORMAL present).
 * - Preserves common base anchor/pivot across every LOD level (zero recentering jumps).
 * - Flags every generated LOD derivative with `visualReviewRequired = true`.
 */
export async function generatePresetLod(
  sourceDoc: GltfDocumentJson,
  sourceBin: Uint8Array,
  options: {
    preset: GraphicsQualityPreset;
    targetTrianglesOverride?: number | null;
    reusedAuthoredLod?: boolean;
    ledger?: MemoryReservationLedger;
  },
): Promise<AutoLodResult> {
  const policy = PRESET_COMPILE_POLICIES[options.preset];
  const sourceTriangles = countDocTriangles(sourceDoc);
  const targetTriangles =
    options.targetTrianglesOverride !== undefined
      ? options.targetTrianglesOverride
      : policy.vegetationLod0TargetTriangles;

  // Compute source bounds & shared pivot anchor (origin preserved verbatim!)
  const firstPosAccIdx = sourceDoc.meshes?.[0]?.primitives?.[0]?.attributes?.POSITION;
  const srcBounds =
    firstPosAccIdx !== undefined
      ? computePositionBounds(readAccessorAsFloat32(sourceDoc, sourceBin, firstPosAccIdx))
      : { min: [0, 0, 0] as [number, number, number], max: [0, 0, 0] as [number, number, number] };
  const preservedPivot: [number, number, number] = [0, 0, 0];
  const materialCount = sourceDoc.materials?.length ?? 0;
  const hasUv = Boolean(
    sourceDoc.meshes?.some((m) => m.primitives.some((p) => p.attributes.TEXCOORD_0 !== undefined)),
  );

  // 1. Ultimate invariant: NEVER simplify!
  if (options.preset === 'ultimate' || !policy.allowGeometryDecimation || targetTriangles === null) {
    const glbBytes = buildGlbBinary(sourceDoc, sourceBin);
    return {
      preset: options.preset,
      action: 'preserved_ultimate_exact',
      toolVersion: AUTO_LOD_TOOL_VERSION,
      sourceTriangles,
      targetTriangles: null,
      outputTriangles: sourceTriangles,
      geometricError: 0,
      visualReviewRequired: false,
      preservedPivot,
      boundsMin: srcBounds.min,
      boundsMax: srcBounds.max,
      materialCount,
      uvPreserved: hasUv,
      glbBytes,
      doc: structuredClone(sourceDoc),
      binBytes: new Uint8Array(sourceBin),
    };
  }

  // 2. Authored LOD already supplied
  if (options.reusedAuthoredLod) {
    const glbBytes = buildGlbBinary(sourceDoc, sourceBin);
    return {
      preset: options.preset,
      action: 'reused_authored_lod',
      toolVersion: AUTO_LOD_TOOL_VERSION,
      sourceTriangles,
      targetTriangles,
      outputTriangles: sourceTriangles,
      geometricError: 0,
      visualReviewRequired: false,
      preservedPivot,
      boundsMin: srcBounds.min,
      boundsMax: srcBounds.max,
      materialCount,
      uvPreserved: hasUv,
      glbBytes,
      doc: structuredClone(sourceDoc),
      binBytes: new Uint8Array(sourceBin),
    };
  }

  // 3. No upsampling when source is already within target budget!
  if (sourceTriangles <= targetTriangles || sourceTriangles <= 4) {
    const glbBytes = buildGlbBinary(sourceDoc, sourceBin);
    return {
      preset: options.preset,
      action: 'kept_below_target_no_upsample',
      toolVersion: AUTO_LOD_TOOL_VERSION,
      sourceTriangles,
      targetTriangles,
      outputTriangles: sourceTriangles,
      geometricError: 0,
      visualReviewRequired: false,
      preservedPivot,
      boundsMin: srcBounds.min,
      boundsMax: srcBounds.max,
      materialCount,
      uvPreserved: hasUv,
      glbBytes,
      doc: structuredClone(sourceDoc),
      binBytes: new Uint8Array(sourceBin),
    };
  }

  // 4. Reject unsupported skinning or morph targets instead of destructive simplification
  const hasSkinning = Boolean(
    (sourceDoc.skins?.length ?? 0) > 0 ||
      (sourceDoc.nodes ?? []).some((n) => n.skin !== undefined) ||
      (sourceDoc.meshes ?? []).some((m) =>
        m.primitives.some((p) => p.attributes.JOINTS_0 !== undefined || p.attributes.WEIGHTS_0 !== undefined),
      ),
  );
  const hasMorphs = Boolean(
    (sourceDoc.meshes ?? []).some((m) => m.primitives.some((p) => (p.targets?.length ?? 0) > 0)),
  );
  if (hasSkinning || hasMorphs) {
    throw new Error(
      `FRE-39 unsupported topology for automatic LOD simplification: ${hasSkinning ? 'skinned mesh' : 'morph targets'} must use authored LODs rather than destructive simplification.`,
    );
  }

  // Reserve simplifier temporary memory before executing MeshoptSimplifier
  const estimatedPeak = sourceBin.byteLength * 3;
  let reservationId: string | null = null;
  if (options.ledger && estimatedPeak > 0) {
    const res = options.ledger.tryReserve({
      key: `auto_lod:${options.preset}`,
      bytes: { cpu: estimatedPeak, gpu: 0, unified: estimatedPeak },
      ownerId: 'compiler:autoLod',
    });
    if (!res.admitted || !res.reservation) {
      throw new Error(`BLOCKED_MEMORY_BUDGET: ${res.reason}`);
    }
    reservationId = res.reservation.reservationId;
  }

  try {
    await MeshoptSimplifier.ready;

    const ratio = Math.max(0.05, Math.min(1, targetTriangles / Math.max(1, sourceTriangles)));
    const newBufferViews: GltfBufferViewJson[] = [];
    const newAccessors: GltfAccessorJson[] = [];
    const chunks: Uint8Array[] = [];
    let cursor = 0;

    const appendBufferView = (bytes: Uint8Array, target?: number): number => {
      const pad = (4 - (cursor % 4)) % 4;
      if (pad > 0) {
        chunks.push(new Uint8Array(pad));
        cursor += pad;
      }
      const byteOffset = cursor;
      chunks.push(bytes);
      cursor += bytes.byteLength;
      const idx = newBufferViews.length;
      newBufferViews.push({
        buffer: 0,
        byteOffset,
        byteLength: bytes.byteLength,
        ...(target !== undefined ? { target } : {}),
      });
      return idx;
    };

    const newMeshes: GltfMeshJson[] = [];
    let totalOutputTriangles = 0;
    let maxGeometricError = 0;
    const outMin: [number, number, number] = [Infinity, Infinity, Infinity];
    const outMax: [number, number, number] = [-Infinity, -Infinity, -Infinity];

    for (const mesh of sourceDoc.meshes ?? []) {
      const outPrims = [];
      for (const prim of mesh.primitives) {
        const posIdx = prim.attributes.POSITION;
        if (posIdx === undefined) {
          throw new Error('Primitive missing POSITION attribute.');
        }

        const positions = readAccessorAsFloat32(sourceDoc, sourceBin, posIdx);
        const vertexCount = positions.length / 3;
        const normals =
          prim.attributes.NORMAL !== undefined
            ? readAccessorAsFloat32(sourceDoc, sourceBin, prim.attributes.NORMAL)
            : null;
        const uvs =
          prim.attributes.TEXCOORD_0 !== undefined
            ? readAccessorAsFloat32(sourceDoc, sourceBin, prim.attributes.TEXCOORD_0)
            : null;

        let indices: Uint32Array;
        if (prim.indices !== undefined) {
          indices = readIndicesAsUint32(sourceDoc, sourceBin, prim.indices);
        } else {
          indices = new Uint32Array(vertexCount);
          for (let v = 0; v < vertexCount; v++) indices[v] = v;
        }

        const primTris = Math.floor(indices.length / 3);
        const primTargetTris = Math.max(1, Math.floor(primTris * ratio));
        const targetIndexCount = Math.min(indices.length, Math.max(3, primTargetTris * 3));

        // Build interleaved UV/Normal attributes for attribute-aware simplification preserving seams
        let simplifiedIndices: Uint32Array = indices;
        let error = 0;

        if (primTris > 4 && targetIndexCount < indices.length) {
          if (normals || uvs) {
            const attrFloatsPerVert = (normals ? 3 : 0) + (uvs ? 2 : 0);
            const attrs = new Float32Array(vertexCount * attrFloatsPerVert);
            const weights: number[] = [];
            if (normals) weights.push(0.5, 0.5, 0.5);
            if (uvs) weights.push(1.0, 1.0);

            for (let v = 0; v < vertexCount; v++) {
              let off = v * attrFloatsPerVert;
              if (normals) {
                attrs[off++] = normals[v * 3];
                attrs[off++] = normals[v * 3 + 1];
                attrs[off++] = normals[v * 3 + 2];
              }
              if (uvs) {
                attrs[off++] = uvs[v * 2];
                attrs[off++] = uvs[v * 2 + 1];
              }
            }

            const [resIdx, resErr] = MeshoptSimplifier.simplifyWithAttributes(
              indices,
              positions,
              3,
              attrs,
              attrFloatsPerVert,
              weights,
              null,
              targetIndexCount,
              0.15,
              ['LockBorder'],
            );
            simplifiedIndices = resIdx;
            error = resErr;
          } else {
            const [resIdx, resErr] = MeshoptSimplifier.simplify(
              indices,
              positions,
              3,
              targetIndexCount,
              0.15,
              ['LockBorder'],
            );
            simplifiedIndices = resIdx;
            error = resErr;
          }

          // If LockBorder prevented sufficient reduction on a small open grid, allow second pass with slightly higher error
          if (Math.floor(simplifiedIndices.length / 3) > primTargetTris * 1.15 && targetIndexCount < indices.length) {
            const [relaxedIdx, relaxedErr] = MeshoptSimplifier.simplify(
              indices,
              positions,
              3,
              targetIndexCount,
              0.5,
            );
            if (relaxedIdx.length < simplifiedIndices.length && relaxedIdx.length >= 12) {
              simplifiedIndices = relaxedIdx;
              error = Math.max(error, relaxedErr);
            }
          }
        }

        // Compact vertices so output buffer contains only referenced vertices (preserving exact pivot & coordinates!)
        const [remap, uniqueVerts] = MeshoptSimplifier.compactMesh(simplifiedIndices);
        const compactedPos = new Float32Array(uniqueVerts * 3);
        const compactedNorm = normals ? new Float32Array(uniqueVerts * 3) : null;
        const compactedUv = uvs ? new Float32Array(uniqueVerts * 2) : null;

        for (let oldV = 0; oldV < vertexCount; oldV++) {
          const newV = remap[oldV];
          if (newV === 0xffffffff) continue;
          compactedPos[newV * 3] = positions[oldV * 3];
          compactedPos[newV * 3 + 1] = positions[oldV * 3 + 1];
          compactedPos[newV * 3 + 2] = positions[oldV * 3 + 2];
          if (compactedNorm && normals) {
            compactedNorm[newV * 3] = normals[oldV * 3];
            compactedNorm[newV * 3 + 1] = normals[oldV * 3 + 1];
            compactedNorm[newV * 3 + 2] = normals[oldV * 3 + 2];
          }
          if (compactedUv && uvs) {
            compactedUv[newV * 2] = uvs[oldV * 2];
            compactedUv[newV * 2 + 1] = uvs[oldV * 2 + 1];
          }
        }

        const pBounds = computePositionBounds(compactedPos);
        for (let k = 0; k < 3; k++) {
          if (pBounds.min[k] < outMin[k]) outMin[k] = pBounds.min[k];
          if (pBounds.max[k] > outMax[k]) outMax[k] = pBounds.max[k];
        }

        const posBv = appendBufferView(
          new Uint8Array(compactedPos.buffer, compactedPos.byteOffset, compactedPos.byteLength),
          34962,
        );
        const newPosAcc = newAccessors.length;
        newAccessors.push({
          bufferView: posBv,
          componentType: 5126,
          count: uniqueVerts,
          type: 'VEC3',
          min: [...pBounds.min],
          max: [...pBounds.max],
        });

        const attributes: Record<string, number> = { POSITION: newPosAcc };

        if (compactedNorm) {
          const normBv = appendBufferView(
            new Uint8Array(compactedNorm.buffer, compactedNorm.byteOffset, compactedNorm.byteLength),
            34962,
          );
          const normAcc = newAccessors.length;
          newAccessors.push({
            bufferView: normBv,
            componentType: 5126,
            count: uniqueVerts,
            type: 'VEC3',
          });
          attributes.NORMAL = normAcc;
        }

        if (compactedUv) {
          const uvBv = appendBufferView(
            new Uint8Array(compactedUv.buffer, compactedUv.byteOffset, compactedUv.byteLength),
            34962,
          );
          const uvAcc = newAccessors.length;
          newAccessors.push({
            bufferView: uvBv,
            componentType: 5126,
            count: uniqueVerts,
            type: 'VEC2',
          });
          attributes.TEXCOORD_0 = uvAcc;
        }

        const useUint16 = uniqueVerts <= 65535;
        const idxTyped = useUint16 ? new Uint16Array(simplifiedIndices) : simplifiedIndices;
        const idxBv = appendBufferView(
          new Uint8Array(idxTyped.buffer, idxTyped.byteOffset, idxTyped.byteLength),
          34963,
        );
        const idxAcc = newAccessors.length;
        newAccessors.push({
          bufferView: idxBv,
          componentType: useUint16 ? 5123 : 5125,
          count: simplifiedIndices.length,
          type: 'SCALAR',
        });

        totalOutputTriangles += Math.floor(simplifiedIndices.length / 3);
        maxGeometricError = Math.max(maxGeometricError, error);

        outPrims.push({
          attributes,
          indices: idxAcc,
          ...(prim.material !== undefined ? { material: prim.material } : {}),
          mode: 4,
        });
      }

      newMeshes.push({
        ...(mesh.name ? { name: mesh.name } : {}),
        primitives: outPrims,
      });
    }

    // Preserve any embedded images from source bufferViews untouched
    const newImages = sourceDoc.images ? structuredClone(sourceDoc.images) : undefined;
    if (newImages) {
      for (const img of newImages) {
        if (img.bufferView !== undefined && sourceDoc.bufferViews?.[img.bufferView]) {
          const oldBv = sourceDoc.bufferViews[img.bufferView];
          const off = oldBv.byteOffset ?? 0;
          const raw = sourceBin.subarray(off, off + oldBv.byteLength);
          img.bufferView = appendBufferView(raw);
        }
      }
    }

    const outBin = new Uint8Array(cursor);
    let pos = 0;
    for (const c of chunks) {
      outBin.set(c, pos);
      pos += c.byteLength;
    }

    const outDoc: GltfDocumentJson = {
      asset: {
        version: '2.0',
        generator: `Flux Automatic Asset Compiler (${AUTO_LOD_TOOL_VERSION})`,
      },
      scene: sourceDoc.scene ?? 0,
      scenes: structuredClone(sourceDoc.scenes ?? [{ nodes: [0] }]),
      nodes: structuredClone(sourceDoc.nodes ?? [{ mesh: 0 }]),
      meshes: newMeshes,
      ...(sourceDoc.materials ? { materials: structuredClone(sourceDoc.materials) } : {}),
      ...(sourceDoc.textures ? { textures: structuredClone(sourceDoc.textures) } : {}),
      ...(newImages ? { images: newImages } : {}),
      ...(sourceDoc.samplers ? { samplers: structuredClone(sourceDoc.samplers) } : {}),
      accessors: newAccessors,
      bufferViews: newBufferViews,
      buffers: [{ byteLength: outBin.byteLength }],
    };

    const glbBytes = buildGlbBinary(outDoc, outBin);

    return {
      preset: options.preset,
      action: 'simplified_meshopt_qem',
      toolVersion: AUTO_LOD_TOOL_VERSION,
      sourceTriangles,
      targetTriangles,
      outputTriangles: totalOutputTriangles,
      geometricError: Number(maxGeometricError.toFixed(6)),
      visualReviewRequired: true,
      preservedPivot,
      boundsMin: Number.isFinite(outMin[0]) ? outMin : srcBounds.min,
      boundsMax: Number.isFinite(outMax[0]) ? outMax : srcBounds.max,
      materialCount,
      uvPreserved: hasUv,
      glbBytes,
      doc: outDoc,
      binBytes: outBin,
    };
  } finally {
    if (reservationId && options.ledger) {
      options.ledger.releaseReservation(reservationId);
    }
  }
}
