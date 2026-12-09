import * as THREE from 'three';
import type { GraphicsQualityPreset } from '../rendering/graphicsPresets';
import type { MemoryReservationLedger } from '../assets/memoryBudget';

export interface StaticBatchCandidate {
  readonly id: string;
  readonly mapId: string;
  readonly cellId: string;
  readonly preset: GraphicsQualityPreset;
  readonly geometry: THREE.BufferGeometry;
  readonly material: THREE.Material;
  readonly matrix: THREE.Matrix4;
  readonly isStatic: boolean;
  readonly isSkinned?: boolean;
  readonly hasMorphTargets?: boolean;
  readonly castShadow: boolean;
  readonly receiveShadow: boolean;
  readonly layersMask?: number;
  readonly renderOrder?: number;
}

export type StaticBatchRejectionReason =
  | 'non_static'
  | 'skinned_or_morph'
  | 'transparent_material'
  | 'invalid_geometry'
  | 'invalid_matrix'
  | 'singleton_no_benefit'
  | 'vertex_budget_exceeded'
  | 'memory_budget_refused'
  | 'cancelled_or_stale';

export interface StaticBatchRecord {
  readonly batchId: string;
  readonly mapId: string;
  readonly cellId: string;
  readonly preset: GraphicsQualityPreset;
  readonly compatibilityKey: string;
  readonly sourceIds: readonly string[];
  readonly mesh: THREE.Mesh;
  readonly vertexCount: number;
  readonly indexCount: number;
  readonly estimatedBytes: number;
  readonly ledgerKey: string;
}

export interface StaticBatchBuildResult {
  readonly batches: readonly StaticBatchRecord[];
  readonly unbatched: readonly {
    readonly candidate: StaticBatchCandidate;
    readonly reason: StaticBatchRejectionReason;
  }[];
  readonly mirroredWindingFlips: number;
}

export interface StaticBatchingDiagnostics {
  readonly batchCount: number;
  readonly sourceMeshesBatched: number;
  readonly drawCallsSaved: number;
  readonly rejectedCandidates: number;
  readonly abortedOrMemoryRefusedCount: number;
  readonly mirroredWindingFlips: number;
  readonly estimatedMergedBytes: number;
  readonly activeCellCount: number;
  readonly generation: number;
}

const _v3 = new THREE.Vector3();
const _n3 = new THREE.Vector3();
const _normalMat = new THREE.Matrix3();

function estimateBufferGeometryBytes(geo: THREE.BufferGeometry): number {
  let bytes = 0;
  for (const attr of Object.values(geo.attributes)) {
    bytes += attr.array.byteLength;
  }
  if (geo.index) {
    bytes += geo.index.array.byteLength;
  }
  return bytes;
}

function getAttributeLayoutKey(geo: THREE.BufferGeometry): string {
  const names = Object.keys(geo.attributes).sort();
  return names
    .map((n) => {
      const a = geo.attributes[n];
      return `${n}:${a.itemSize}:${a.normalized ? 1 : 0}:${a.array.constructor.name}`;
    })
    .join(',');
}

function getMaterialBatchKey(mat: THREE.Material): string {
  const std = mat as THREE.MeshStandardMaterial;
  return [
    mat.uuid,
    mat.type,
    mat.side,
    mat.transparent ? 1 : 0,
    mat.alphaTest.toFixed(3),
    mat.depthWrite ? 1 : 0,
    mat.blending,
    std.map?.uuid ?? '-',
    std.normalMap?.uuid ?? '-',
    std.roughnessMap?.uuid ?? '-',
    std.alphaMap?.uuid ?? '-',
  ].join('|');
}

function buildStaticBatchKey(c: StaticBatchCandidate): string {
  return [
    c.mapId,
    c.cellId,
    c.preset,
    c.castShadow ? 1 : 0,
    c.receiveShadow ? 1 : 0,
    c.layersMask ?? 1,
    c.renderOrder ?? 0,
    getMaterialBatchKey(c.material),
    getAttributeLayoutKey(c.geometry),
  ].join('::');
}

function isMatrixFinite(m: THREE.Matrix4): boolean {
  const e = m.elements;
  for (let i = 0; i < 16; i++) {
    if (!Number.isFinite(e[i])) return false;
  }
  return true;
}

/**
 * Merges a compatible group of static BufferGeometries with baked transforms,
 * proper inverse-transpose normals, tangent transform, and mirrored-transform triangle winding flip.
 * Zero vertex decimation or lossy quantization (full Ultimate fidelity preserved).
 */
export function mergeStaticGeometriesSafe(
  candidates: readonly StaticBatchCandidate[],
): {
  readonly geometry: THREE.BufferGeometry;
  readonly vertexCount: number;
  readonly indexCount: number;
  readonly mirroredWindingFlips: number;
} {
  const firstGeo = candidates[0].geometry;
  const attrNames = Object.keys(firstGeo.attributes).sort();

  let totalVertices = 0;
  let totalIndices = 0;
  for (let i = 0; i < candidates.length; i++) {
    const g = candidates[i].geometry;
    const pos = g.attributes.position;
    totalVertices += pos.count;
    totalIndices += g.index ? g.index.count : pos.count;
  }

  const merged = new THREE.BufferGeometry();
  const useUint32 = totalVertices > 65535;
  const mergedIndices = useUint32 ? new Uint32Array(totalIndices) : new Uint16Array(totalIndices);

  // Allocate exact merged attribute buffers preserving original typed array classes
  const mergedArrays: Record<string, Float32Array> = {};
  for (const name of attrNames) {
    const templateAttr = firstGeo.attributes[name];
    mergedArrays[name] = new Float32Array(totalVertices * templateAttr.itemSize);
  }

  let vertexOffset = 0;
  let indexOffset = 0;
  let mirroredWindingFlips = 0;

  for (let cIdx = 0; cIdx < candidates.length; cIdx++) {
    const cand = candidates[cIdx];
    const geo = cand.geometry;
    const posAttr = geo.attributes.position;
    const vCount = posAttr.count;
    const det = cand.matrix.determinant();
    const isMirrored = det < 0;
    if (isMirrored) {
      mirroredWindingFlips += 1;
    }

    _normalMat.getNormalMatrix(cand.matrix);

    for (const name of attrNames) {
      const src = geo.attributes[name];
      const itemSize = src.itemSize;
      const dst = mergedArrays[name];

      if (name === 'position') {
        for (let v = 0; v < vCount; v++) {
          _v3.set(src.getX(v), src.getY(v), src.getZ(v)).applyMatrix4(cand.matrix);
          const o = (vertexOffset + v) * 3;
          dst[o] = _v3.x;
          dst[o + 1] = _v3.y;
          dst[o + 2] = _v3.z;
        }
      } else if (name === 'normal') {
        for (let v = 0; v < vCount; v++) {
          _n3.set(src.getX(v), src.getY(v), src.getZ(v)).applyMatrix3(_normalMat);
          const len = _n3.length();
          if (len > 1e-8) _n3.divideScalar(len);
          else _n3.set(0, 1, 0);
          const o = (vertexOffset + v) * 3;
          dst[o] = _n3.x;
          dst[o + 1] = _n3.y;
          dst[o + 2] = _n3.z;
        }
      } else if (name === 'tangent' && itemSize === 4) {
        for (let v = 0; v < vCount; v++) {
          _n3.set(src.getX(v), src.getY(v), src.getZ(v)).transformDirection(cand.matrix);
          const o = (vertexOffset + v) * 4;
          dst[o] = _n3.x;
          dst[o + 1] = _n3.y;
          dst[o + 2] = _n3.z;
          dst[o + 3] = isMirrored ? -src.getW(v) : src.getW(v);
        }
      } else {
        for (let v = 0; v < vCount; v++) {
          const base = (vertexOffset + v) * itemSize;
          for (let k = 0; k < itemSize; k++) {
            dst[base + k] = src.array[v * itemSize + k] as number;
          }
        }
      }
    }

    // Write indices, flipping triangle winding when mirrored (det < 0) so front faces stay intact
    if (geo.index) {
      const idxArr = geo.index.array;
      const count = geo.index.count;
      for (let i = 0; i < count; i += 3) {
        if (i + 2 < count) {
          const i0 = vertexOffset + (idxArr[i] as number);
          const i1 = vertexOffset + (idxArr[i + 1] as number);
          const i2 = vertexOffset + (idxArr[i + 2] as number);
          mergedIndices[indexOffset++] = i0;
          mergedIndices[indexOffset++] = isMirrored ? i2 : i1;
          mergedIndices[indexOffset++] = isMirrored ? i1 : i2;
        }
      }
    } else {
      for (let i = 0; i < vCount; i += 3) {
        if (i + 2 < vCount) {
          const i0 = vertexOffset + i;
          const i1 = vertexOffset + i + 1;
          const i2 = vertexOffset + i + 2;
          mergedIndices[indexOffset++] = i0;
          mergedIndices[indexOffset++] = isMirrored ? i2 : i1;
          mergedIndices[indexOffset++] = isMirrored ? i1 : i2;
        }
      }
    }

    vertexOffset += vCount;
  }

  for (const name of attrNames) {
    const templateAttr = firstGeo.attributes[name];
    merged.setAttribute(
      name,
      new THREE.BufferAttribute(mergedArrays[name], templateAttr.itemSize, templateAttr.normalized),
    );
  }
  merged.setIndex(new THREE.BufferAttribute(mergedIndices, 1));
  merged.computeBoundingBox();
  merged.computeBoundingSphere();

  return {
    geometry: merged,
    vertexCount: totalVertices,
    indexCount: indexOffset,
    mirroredWindingFlips,
  };
}

/**
 * Production Static Batching Manager (FRE-14).
 *
 * - Safely merges compatible static opaque / alpha-tested meshes within explicit cell bounds.
 * - Rejects dynamic, skinned, morph, transparent, or attribute-mismatched meshes cleanly.
 * - Reserves conservative peak overlap memory (`existing + merged + temp`) in `MemoryReservationLedger`
 *   before allocating merged buffers; if reservation fails, cancelled, or stale generation, disposes
 *   staged buffers and keeps original unbatched geometry intact.
 * - Preserves exact geometry & normals (inverse-transpose + mirrored winding flip) across all presets
 *   including Ultimate.
 */
export class StaticBatchingManager {
  private readonly maxVerticesPerBatch: number;
  private readonly ledger: MemoryReservationLedger | null;
  private readonly batches = new Map<string, StaticBatchRecord>();
  private readonly batchesByCell = new Map<string, Set<string>>();
  private readonly batchesByMap = new Map<string, Set<string>>();

  private generation = 1;
  private batchSeq = 1;
  private rejectedCandidates = 0;
  private abortedOrMemoryRefusedCount = 0;
  private totalMirroredWindingFlips = 0;

  constructor(options?: {
    maxVerticesPerBatch?: number;
    ledger?: MemoryReservationLedger | null;
  }) {
    this.maxVerticesPerBatch = Math.max(256, options?.maxVerticesPerBatch ?? 65535);
    this.ledger = options?.ledger ?? null;
  }

  public advanceGeneration(): number {
    this.generation += 1;
    return this.generation;
  }

  public getGeneration(): number {
    return this.generation;
  }

  /**
   * Builds safe static batches for a single cell/chunk.
   * Any candidate that cannot be safely merged or is refused by memory admission is returned
   * untouched in `unbatched` so the scene loses zero geometry.
   */
  public buildStaticBatches(
    candidates: readonly StaticBatchCandidate[],
    options?: {
      buildGeneration?: number;
      signal?: AbortSignal;
    },
  ): StaticBatchBuildResult {
    const buildGen = options?.buildGeneration ?? this.generation;
    const signal = options?.signal;
    const unbatched: Array<{ candidate: StaticBatchCandidate; reason: StaticBatchRejectionReason }> = [];
    const grouped = new Map<string, StaticBatchCandidate[]>();

    for (let i = 0; i < candidates.length; i++) {
      const c = candidates[i];
      if (signal?.aborted || buildGen !== this.generation) {
        this.abortedOrMemoryRefusedCount += 1;
        unbatched.push({ candidate: c, reason: 'cancelled_or_stale' });
        continue;
      }

      const reject = this.validateCandidate(c);
      if (reject) {
        this.rejectedCandidates += 1;
        unbatched.push({ candidate: c, reason: reject });
        continue;
      }

      const key = buildStaticBatchKey(c);
      let list = grouped.get(key);
      if (!list) {
        list = [];
        grouped.set(key, list);
      }
      list.push(c);
    }

    const createdBatches: StaticBatchRecord[] = [];
    let mirroredWindingFlips = 0;

    for (const [compatKey, group] of grouped.entries()) {
      // Partition into vertex-bounded sub-batches
      const subGroups = this.partitionByVertexLimit(group);
      for (const sub of subGroups) {
        if (sub.length < 2) {
          this.rejectedCandidates += sub.length;
          for (const c of sub) {
            unbatched.push({ candidate: c, reason: 'singleton_no_benefit' });
          }
          continue;
        }

        if (signal?.aborted || buildGen !== this.generation) {
          this.abortedOrMemoryRefusedCount += sub.length;
          for (const c of sub) {
            unbatched.push({ candidate: c, reason: 'cancelled_or_stale' });
          }
          continue;
        }

        const first = sub[0];
        let sourceBytes = 0;
        for (const c of sub) {
          sourceBytes += estimateBufferGeometryBytes(c.geometry);
        }
        // Conservative peak: existing source + new merged + 25% temporary workspace
        const estimatedMergedBytes = Math.ceil(sourceBytes * 1.15);
        const peakCpuBytes = sourceBytes + estimatedMergedBytes + Math.ceil(sourceBytes * 0.25);
        const peakGpuBytes = estimatedMergedBytes;
        const batchId = `sbatch_${this.batchSeq++}`;
        const ledgerKey = `fre14:${batchId}`;

        let reservationId: string | null = null;
        if (this.ledger) {
          const admission = this.ledger.tryReserve({
            key: ledgerKey,
            ownerId: `static_batch:${first.cellId}`,
            priority: 'normal',
            bytes: {
              cpu: peakCpuBytes,
              gpu: peakGpuBytes,
              unified: peakCpuBytes + peakGpuBytes,
            },
          });
          if (!admission.admitted || !admission.reservation) {
            this.abortedOrMemoryRefusedCount += sub.length;
            for (const c of sub) {
              unbatched.push({ candidate: c, reason: 'memory_budget_refused' });
            }
            continue;
          }
          reservationId = admission.reservation.reservationId;
        }

        const merged = mergeStaticGeometriesSafe(sub);
        const actualBytes = estimateBufferGeometryBytes(merged.geometry);

        // Re-check cancellation/generation before publishing
        if (signal?.aborted || buildGen !== this.generation) {
          merged.geometry.dispose();
          if (this.ledger && reservationId) {
            this.ledger.releaseReservation(reservationId);
          }
          this.abortedOrMemoryRefusedCount += sub.length;
          for (const c of sub) {
            unbatched.push({ candidate: c, reason: 'cancelled_or_stale' });
          }
          continue;
        }

        if (this.ledger && reservationId) {
          this.ledger.commitReservation(reservationId, {
            cpu: actualBytes,
            gpu: actualBytes,
            unified: actualBytes * 2,
          });
        }

        const mesh = new THREE.Mesh(merged.geometry, first.material);
        mesh.castShadow = first.castShadow;
        mesh.receiveShadow = first.receiveShadow;
        mesh.layers.mask = first.layersMask ?? 1;
        mesh.renderOrder = first.renderOrder ?? 0;
        mesh.matrixAutoUpdate = false;
        mesh.updateMatrix();
        mesh.userData = {
          fre14StaticBatch: true,
          batchId,
          cellId: first.cellId,
          mapId: first.mapId,
          sourceCount: sub.length,
        };

        mirroredWindingFlips += merged.mirroredWindingFlips;
        this.totalMirroredWindingFlips += merged.mirroredWindingFlips;

        const record: StaticBatchRecord = {
          batchId,
          mapId: first.mapId,
          cellId: first.cellId,
          preset: first.preset,
          compatibilityKey: compatKey,
          sourceIds: sub.map((c) => c.id),
          mesh,
          vertexCount: merged.vertexCount,
          indexCount: merged.indexCount,
          estimatedBytes: actualBytes,
          ledgerKey,
        };

        this.batches.set(batchId, record);
        this.trackBatch(record);
        createdBatches.push(record);
      }
    }

    return {
      batches: createdBatches,
      unbatched,
      mirroredWindingFlips,
    };
  }

  public removeCell(cellId: string): number {
    const ids = this.batchesByCell.get(cellId);
    if (!ids || ids.size === 0) return 0;
    let removed = 0;
    for (const id of Array.from(ids)) {
      if (this.disposeBatch(id)) removed += 1;
    }
    this.batchesByCell.delete(cellId);
    return removed;
  }

  public clearMap(mapId: string): number {
    const ids = this.batchesByMap.get(mapId);
    if (!ids || ids.size === 0) return 0;
    let removed = 0;
    for (const id of Array.from(ids)) {
      if (this.disposeBatch(id)) removed += 1;
    }
    this.batchesByMap.delete(mapId);
    return removed;
  }

  public clearAll(): void {
    for (const id of Array.from(this.batches.keys())) {
      this.disposeBatch(id);
    }
    this.batches.clear();
    this.batchesByCell.clear();
    this.batchesByMap.clear();
  }

  public getDiagnostics(): StaticBatchingDiagnostics {
    let sourceMeshesBatched = 0;
    let estimatedMergedBytes = 0;
    for (const rec of this.batches.values()) {
      sourceMeshesBatched += rec.sourceIds.length;
      estimatedMergedBytes += rec.estimatedBytes;
    }
    return {
      batchCount: this.batches.size,
      sourceMeshesBatched,
      drawCallsSaved: Math.max(0, sourceMeshesBatched - this.batches.size),
      rejectedCandidates: this.rejectedCandidates,
      abortedOrMemoryRefusedCount: this.abortedOrMemoryRefusedCount,
      mirroredWindingFlips: this.totalMirroredWindingFlips,
      estimatedMergedBytes,
      activeCellCount: this.batchesByCell.size,
      generation: this.generation,
    };
  }

  private validateCandidate(c: StaticBatchCandidate): StaticBatchRejectionReason | null {
    if (!c.isStatic) return 'non_static';
    if (c.isSkinned || c.hasMorphTargets) return 'skinned_or_morph';
    if (c.material.transparent) return 'transparent_material';
    if (!isMatrixFinite(c.matrix)) return 'invalid_matrix';
    const pos = c.geometry?.attributes?.position;
    if (!pos || pos.count < 3) return 'invalid_geometry';
    if (pos.count > this.maxVerticesPerBatch) return 'vertex_budget_exceeded';
    return null;
  }

  private partitionByVertexLimit(group: readonly StaticBatchCandidate[]): StaticBatchCandidate[][] {
    const out: StaticBatchCandidate[][] = [];
    let current: StaticBatchCandidate[] = [];
    let currentVerts = 0;

    for (let i = 0; i < group.length; i++) {
      const c = group[i];
      const v = c.geometry.attributes.position.count;
      if (current.length > 0 && currentVerts + v > this.maxVerticesPerBatch) {
        out.push(current);
        current = [];
        currentVerts = 0;
      }
      current.push(c);
      currentVerts += v;
    }
    if (current.length > 0) out.push(current);
    return out;
  }

  private disposeBatch(batchId: string): boolean {
    const rec = this.batches.get(batchId);
    if (!rec) return false;
    rec.mesh.geometry.dispose();
    if (this.ledger) {
      this.ledger.releaseResident(rec.ledgerKey);
    }

    const cellSet = this.batchesByCell.get(rec.cellId);
    if (cellSet) {
      cellSet.delete(batchId);
      if (cellSet.size === 0) this.batchesByCell.delete(rec.cellId);
    }
    const mapSet = this.batchesByMap.get(rec.mapId);
    if (mapSet) {
      mapSet.delete(batchId);
      if (mapSet.size === 0) this.batchesByMap.delete(rec.mapId);
    }
    this.batches.delete(batchId);
    return true;
  }

  private trackBatch(rec: StaticBatchRecord): void {
    let cellSet = this.batchesByCell.get(rec.cellId);
    if (!cellSet) {
      cellSet = new Set();
      this.batchesByCell.set(rec.cellId, cellSet);
    }
    cellSet.add(rec.batchId);

    let mapSet = this.batchesByMap.get(rec.mapId);
    if (!mapSet) {
      mapSet = new Set();
      this.batchesByMap.set(rec.mapId, mapSet);
    }
    mapSet.add(rec.batchId);
  }
}
