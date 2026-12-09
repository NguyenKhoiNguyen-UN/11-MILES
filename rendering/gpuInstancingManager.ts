import * as THREE from 'three';
import type { GraphicsQualityPreset } from '../rendering/graphicsPresets';
import type { MemoryReservationLedger } from '../assets/memoryBudget';

export interface InstancingCandidate {
  readonly placementId: string;
  readonly mapId: string;
  readonly cellId: string;
  readonly assetId: string;
  readonly preset: GraphicsQualityPreset;
  readonly lodLevel: string;
  readonly geometry: THREE.BufferGeometry;
  readonly material: THREE.Material;
  readonly matrix: THREE.Matrix4;
  readonly color?: THREE.Color;
  readonly castShadow: boolean;
  readonly receiveShadow: boolean;
  readonly layersMask?: number;
  readonly renderOrder?: number;
  readonly isSkinned?: boolean;
  readonly hasMorphTargets?: boolean;
  readonly isPerInstanceAnimated?: boolean;
  readonly orderIndependentTransparent?: boolean;
  readonly collisionOwnerId?: string;
  readonly storyOwnerId?: string;
}

export type InstancingRejectionReason =
  | 'skinned_mesh'
  | 'morph_targets'
  | 'per_instance_animated'
  | 'transparent_requires_depth_sort'
  | 'negative_determinant_mirrored'
  | 'invalid_matrix'
  | 'memory_budget_refused';

export interface InstancingPlacementResult {
  readonly accepted: boolean;
  readonly clusterKey?: string;
  readonly instanceIndex?: number;
  readonly rejectionReason?: InstancingRejectionReason;
}

export interface InstancePlacementMeta {
  readonly placementId: string;
  readonly cellId: string;
  readonly mapId: string;
  readonly collisionOwnerId?: string;
  readonly storyOwnerId?: string;
  readonly matrix: THREE.Matrix4;
  readonly color?: THREE.Color;
}

export interface InstancingClusterRecord {
  readonly clusterKey: string;
  readonly mapId: string;
  readonly cellId: string;
  readonly assetId: string;
  readonly preset: GraphicsQualityPreset;
  readonly lodLevel: string;
  readonly mesh: THREE.InstancedMesh;
  readonly placements: InstancePlacementMeta[];
  readonly placementIndexById: Map<string, number>;
  readonly capacity: number;
  readonly hasColorBuffer: boolean;
  readonly estimatedBytes: number;
  readonly ledgerKey: string;
}

export interface GpuInstancingDiagnostics {
  readonly clusterCount: number;
  readonly totalInstances: number;
  readonly drawCallsSaved: number;
  readonly rejectedCandidates: number;
  readonly rejectionCounts: Partial<Record<InstancingRejectionReason, number>>;
  readonly compactionsRun: number;
  readonly estimatedInstanceBufferBytes: number;
  readonly activeCellCount: number;
}

const _tmpBox = new THREE.Box3();
const _instBox = new THREE.Box3();
const _tmpSphere = new THREE.Sphere();

function getGeometryAttributeSignature(geo: THREE.BufferGeometry): string {
  const names = Object.keys(geo.attributes).sort();
  const parts: string[] = [];
  for (let i = 0; i < names.length; i++) {
    const name = names[i];
    const attr = geo.attributes[name];
    parts.push(`${name}:${attr.itemSize}:${attr.normalized ? 1 : 0}`);
  }
  const idx = geo.index ? `idx:${geo.index.array.BYTES_PER_ELEMENT}` : 'noidx';
  return `${geo.uuid}|${idx}|${parts.join(',')}`;
}

function getMaterialCompatibilitySignature(mat: THREE.Material): string {
  const std = mat as THREE.MeshStandardMaterial;
  const texParts = [
    std.map?.uuid ?? '-',
    std.normalMap?.uuid ?? '-',
    std.roughnessMap?.uuid ?? '-',
    std.metalnessMap?.uuid ?? '-',
    std.alphaMap?.uuid ?? '-',
    std.emissiveMap?.uuid ?? '-',
  ].join(',');
  return [
    mat.uuid,
    mat.type,
    mat.side,
    mat.transparent ? 1 : 0,
    mat.alphaTest.toFixed(3),
    mat.depthWrite ? 1 : 0,
    mat.blending,
    texParts,
  ].join('|');
}

export function buildInstancingCompatibilityKey(c: InstancingCandidate): string {
  return [
    c.mapId,
    c.cellId,
    c.preset,
    c.lodLevel,
    c.castShadow ? 1 : 0,
    c.receiveShadow ? 1 : 0,
    c.layersMask ?? 1,
    c.renderOrder ?? 0,
    getGeometryAttributeSignature(c.geometry),
    getMaterialCompatibilitySignature(c.material),
  ].join('::');
}

export function isMatrixFinite(m: THREE.Matrix4): boolean {
  const e = m.elements;
  for (let i = 0; i < 16; i++) {
    if (!Number.isFinite(e[i])) return false;
  }
  return true;
}

/**
 * Production GPU Instancing Manager (FRE-13).
 *
 * - Groups compatible static/repeated meshes into spatially-bounded `THREE.InstancedMesh`
 *   clusters keyed by exact geometry, vertex layout, material/shader/textures, shadow flags,
 *   layers, renderOrder, preset, LOD, and cellId.
 * - Cleanly rejects incompatible candidates (skinned, morph, animated, depth-sorted transparent,
 *   negative-determinant mirrored transforms) so callers retain exact non-instanced rendering
 *   with zero visual corruption or quality loss.
 * - Preserves per-instance matrix, optional color, stable placementId, collision/story owner IDs,
 *   and supports O(1) swap-pop removal, compaction, and tight bounding box/sphere updates.
 * - Accounts instance matrix/color buffers in `MemoryReservationLedger`.
 */
export class GpuInstancingManager {
  private readonly clusters = new Map<string, InstancingClusterRecord>();
  private readonly placementToCluster = new Map<string, string>();
  private readonly clustersByCell = new Map<string, Set<string>>();
  private readonly clustersByMap = new Map<string, Set<string>>();
  private readonly ledger: MemoryReservationLedger | null;

  private rejectedCandidates = 0;
  private readonly rejectionCounts: Partial<Record<InstancingRejectionReason, number>> = {};
  private compactionsRun = 0;

  constructor(options?: { ledger?: MemoryReservationLedger | null }) {
    this.ledger = options?.ledger ?? null;
  }

  /**
   * Validates whether a candidate is safely eligible for GPU instancing without any visual defect.
   */
  public evaluateEligibility(c: InstancingCandidate): {
    eligible: boolean;
    reason?: InstancingRejectionReason;
  } {
    if (c.isSkinned) return { eligible: false, reason: 'skinned_mesh' };
    if (c.hasMorphTargets) return { eligible: false, reason: 'morph_targets' };
    if (c.isPerInstanceAnimated) return { eligible: false, reason: 'per_instance_animated' };
    if (c.material.transparent && !c.orderIndependentTransparent) {
      return { eligible: false, reason: 'transparent_requires_depth_sort' };
    }
    if (!isMatrixFinite(c.matrix)) {
      return { eligible: false, reason: 'invalid_matrix' };
    }
    if (c.matrix.determinant() < 0) {
      return { eligible: false, reason: 'negative_determinant_mirrored' };
    }
    return { eligible: true };
  }

  /**
   * Builds a spatially bounded `THREE.InstancedMesh` cluster directly from a batch of compatible placements
   * (optimal path for `WorldChunkStreamer` chunk population).
   * Returns both the created cluster meshes and any rejected candidates that must render non-instanced.
   */
  public buildClustersForCell(
    candidates: readonly InstancingCandidate[],
  ): {
    readonly clusters: InstancingClusterRecord[];
    readonly rejected: Array<{ candidate: InstancingCandidate; reason: InstancingRejectionReason }>;
  } {
    const grouped = new Map<string, InstancingCandidate[]>();
    const rejected: Array<{ candidate: InstancingCandidate; reason: InstancingRejectionReason }> = [];

    for (let i = 0; i < candidates.length; i++) {
      const c = candidates[i];
      const check = this.evaluateEligibility(c);
      if (!check.eligible) {
        this.recordRejection(check.reason!);
        rejected.push({ candidate: c, reason: check.reason! });
        continue;
      }
      const key = buildInstancingCompatibilityKey(c);
      let list = grouped.get(key);
      if (!list) {
        list = [];
        grouped.set(key, list);
      }
      list.push(c);
    }

    const created: InstancingClusterRecord[] = [];
    for (const [clusterKey, items] of grouped.entries()) {
      const first = items[0];
      const hasColor = items.some((it) => it.color !== undefined);
      const capacity = items.length;
      const estimatedBytes = capacity * 64 + (hasColor ? capacity * 12 : 0);
      const ledgerKey = `fre13:inst:${clusterKey}`;

      // Reserve instance buffer memory upfront if ledger attached
      if (this.ledger) {
        const res = this.ledger.tryReserve({
          key: ledgerKey,
          ownerId: `instancing:${first.cellId}`,
          priority: 'high',
          bytes: { cpu: estimatedBytes, gpu: estimatedBytes, unified: estimatedBytes * 2 },
        });
        if (!res.admitted || !res.reservation) {
          for (const it of items) {
            this.recordRejection('memory_budget_refused');
            rejected.push({ candidate: it, reason: 'memory_budget_refused' });
          }
          continue;
        }
        this.ledger.commitReservation(res.reservation.reservationId, {
          cpu: estimatedBytes,
          gpu: estimatedBytes,
          unified: estimatedBytes * 2,
        });
      }

      const instMesh = new THREE.InstancedMesh(first.geometry, first.material, capacity);
      instMesh.castShadow = first.castShadow;
      instMesh.receiveShadow = first.receiveShadow;
      instMesh.layers.mask = first.layersMask ?? 1;
      instMesh.renderOrder = first.renderOrder ?? 0;
      instMesh.userData = {
        ...instMesh.userData,
        fre13InstancedCluster: true,
        clusterKey,
        cellId: first.cellId,
        mapId: first.mapId,
        assetId: first.assetId,
        preset: first.preset,
        lodLevel: first.lodLevel,
      };

      const placements: InstancePlacementMeta[] = [];
      const placementIndexById = new Map<string, number>();

      for (let i = 0; i < items.length; i++) {
        const it = items[i];
        instMesh.setMatrixAt(i, it.matrix);
        if (hasColor) {
          instMesh.setColorAt(i, it.color ?? new THREE.Color(0xffffff));
        }
        placements.push({
          placementId: it.placementId,
          cellId: it.cellId,
          mapId: it.mapId,
          collisionOwnerId: it.collisionOwnerId,
          storyOwnerId: it.storyOwnerId,
          matrix: it.matrix.clone(),
          color: it.color?.clone(),
        });
        placementIndexById.set(it.placementId, i);
        this.placementToCluster.set(it.placementId, clusterKey);
      }

      instMesh.count = items.length;
      instMesh.instanceMatrix.needsUpdate = true;
      if (instMesh.instanceColor) instMesh.instanceColor.needsUpdate = true;
      this.recomputeClusterBounds(instMesh, placements);

      // Dispose any existing cluster with exact same key before replacing
      if (this.clusters.has(clusterKey)) {
        this.disposeCluster(clusterKey);
      }

      const record: InstancingClusterRecord = {
        clusterKey,
        mapId: first.mapId,
        cellId: first.cellId,
        assetId: first.assetId,
        preset: first.preset,
        lodLevel: first.lodLevel,
        mesh: instMesh,
        placements,
        placementIndexById,
        capacity,
        hasColorBuffer: hasColor,
        estimatedBytes,
        ledgerKey,
      };

      this.clusters.set(clusterKey, record);
      this.trackCluster(record);
      created.push(record);
    }

    return { clusters: created, rejected };
  }

  /**
   * Updates an existing placement's transform (and optional color) in-place and refreshes cluster bounds.
   */
  public updatePlacementTransform(
    placementId: string,
    matrix: THREE.Matrix4,
    color?: THREE.Color,
  ): boolean {
    if (!isMatrixFinite(matrix) || matrix.determinant() < 0) return false;
    const clusterKey = this.placementToCluster.get(placementId);
    if (!clusterKey) return false;
    const rec = this.clusters.get(clusterKey);
    if (!rec) return false;
    const idx = rec.placementIndexById.get(placementId);
    if (idx === undefined) return false;

    const meta = rec.placements[idx];
    meta.matrix.copy(matrix);
    rec.mesh.setMatrixAt(idx, matrix);
    rec.mesh.instanceMatrix.needsUpdate = true;

    if (color && rec.hasColorBuffer) {
      if (meta.color) meta.color.copy(color);
      rec.mesh.setColorAt(idx, color);
      if (rec.mesh.instanceColor) rec.mesh.instanceColor.needsUpdate = true;
    }

    this.recomputeClusterBounds(rec.mesh, rec.placements);
    return true;
  }

  /**
   * Removes a single instance placement via O(1) swap-pop compaction and updates bounds.
   */
  public removePlacement(placementId: string): boolean {
    const clusterKey = this.placementToCluster.get(placementId);
    if (!clusterKey) return false;
    const rec = this.clusters.get(clusterKey);
    if (!rec) return false;
    const idx = rec.placementIndexById.get(placementId);
    if (idx === undefined) return false;

    const lastIdx = rec.placements.length - 1;
    if (idx !== lastIdx) {
      const moved = rec.placements[lastIdx];
      rec.placements[idx] = moved;
      rec.placementIndexById.set(moved.placementId, idx);
      rec.mesh.setMatrixAt(idx, moved.matrix);
      if (rec.hasColorBuffer) {
        rec.mesh.setColorAt(idx, moved.color ?? new THREE.Color(0xffffff));
      }
    }

    rec.placements.pop();
    rec.placementIndexById.delete(placementId);
    this.placementToCluster.delete(placementId);
    rec.mesh.count = rec.placements.length;
    rec.mesh.instanceMatrix.needsUpdate = true;
    if (rec.mesh.instanceColor) rec.mesh.instanceColor.needsUpdate = true;
    this.compactionsRun += 1;

    if (rec.placements.length === 0) {
      this.disposeCluster(clusterKey);
    } else {
      this.recomputeClusterBounds(rec.mesh, rec.placements);
    }
    return true;
  }

  public removeCell(cellId: string): number {
    const keys = this.clustersByCell.get(cellId);
    if (!keys || keys.size === 0) return 0;
    let removed = 0;
    for (const key of Array.from(keys)) {
      if (this.disposeCluster(key)) removed += 1;
    }
    this.clustersByCell.delete(cellId);
    return removed;
  }

  public clearMap(mapId: string): number {
    const keys = this.clustersByMap.get(mapId);
    if (!keys || keys.size === 0) return 0;
    let removed = 0;
    for (const key of Array.from(keys)) {
      if (this.disposeCluster(key)) removed += 1;
    }
    this.clustersByMap.delete(mapId);
    return removed;
  }

  public clearAll(): void {
    for (const key of Array.from(this.clusters.keys())) {
      this.disposeCluster(key);
    }
    this.clusters.clear();
    this.placementToCluster.clear();
    this.clustersByCell.clear();
    this.clustersByMap.clear();
  }

  public getCluster(clusterKey: string): InstancingClusterRecord | undefined {
    return this.clusters.get(clusterKey);
  }

  public listClusters(): InstancingClusterRecord[] {
    return Array.from(this.clusters.values());
  }

  public getDiagnostics(): GpuInstancingDiagnostics {
    let totalInstances = 0;
    let estimatedInstanceBufferBytes = 0;
    for (const rec of this.clusters.values()) {
      totalInstances += rec.placements.length;
      estimatedInstanceBufferBytes += rec.estimatedBytes;
    }
    const clusterCount = this.clusters.size;
    return {
      clusterCount,
      totalInstances,
      drawCallsSaved: Math.max(0, totalInstances - clusterCount),
      rejectedCandidates: this.rejectedCandidates,
      rejectionCounts: { ...this.rejectionCounts },
      compactionsRun: this.compactionsRun,
      estimatedInstanceBufferBytes,
      activeCellCount: this.clustersByCell.size,
    };
  }

  private recomputeClusterBounds(
    mesh: THREE.InstancedMesh,
    placements: readonly InstancePlacementMeta[],
  ): void {
    const geo = mesh.geometry;
    if (!geo.boundingBox) geo.computeBoundingBox();
    const baseBox = geo.boundingBox;
    if (!baseBox || baseBox.isEmpty() || placements.length === 0) {
      mesh.boundingBox = null;
      mesh.boundingSphere = null;
      return;
    }

    _tmpBox.makeEmpty();
    for (let i = 0; i < placements.length; i++) {
      _instBox.copy(baseBox).applyMatrix4(placements[i].matrix);
      _tmpBox.union(_instBox);
    }
    mesh.boundingBox = _tmpBox.clone();
    _tmpBox.getBoundingSphere(_tmpSphere);
    mesh.boundingSphere = _tmpSphere.clone();
  }

  private disposeCluster(clusterKey: string): boolean {
    const rec = this.clusters.get(clusterKey);
    if (!rec) return false;

    for (const p of rec.placements) {
      this.placementToCluster.delete(p.placementId);
    }
    // Dispose InstancedMesh's own instance buffers without touching shared library geometry/material
    rec.mesh.dispose();
    if (this.ledger) {
      this.ledger.releaseResident(rec.ledgerKey);
    }

    const cellSet = this.clustersByCell.get(rec.cellId);
    if (cellSet) {
      cellSet.delete(clusterKey);
      if (cellSet.size === 0) this.clustersByCell.delete(rec.cellId);
    }
    const mapSet = this.clustersByMap.get(rec.mapId);
    if (mapSet) {
      mapSet.delete(clusterKey);
      if (mapSet.size === 0) this.clustersByMap.delete(rec.mapId);
    }

    this.clusters.delete(clusterKey);
    return true;
  }

  private trackCluster(rec: InstancingClusterRecord): void {
    let cellSet = this.clustersByCell.get(rec.cellId);
    if (!cellSet) {
      cellSet = new Set();
      this.clustersByCell.set(rec.cellId, cellSet);
    }
    cellSet.add(rec.clusterKey);

    let mapSet = this.clustersByMap.get(rec.mapId);
    if (!mapSet) {
      mapSet = new Set();
      this.clustersByMap.set(rec.mapId, mapSet);
    }
    mapSet.add(rec.clusterKey);
  }

  private recordRejection(reason: InstancingRejectionReason): void {
    this.rejectedCandidates += 1;
    this.rejectionCounts[reason] = (this.rejectionCounts[reason] ?? 0) + 1;
  }
}
