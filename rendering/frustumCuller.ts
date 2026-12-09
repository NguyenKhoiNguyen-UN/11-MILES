import * as THREE from 'three';
import {
  aabbIntersectsFrustum,
  isValidAabb,
  type FrustumPlaneLike,
  type SpatialAabb,
} from '../world/spatialHashIndex';

export type RenderVisibilityPassId =
  | 'main'
  | 'mirror_interior'
  | 'mirror_left'
  | 'mirror_right'
  | 'shadow_moon'
  | 'shadow_headlight_left'
  | 'shadow_headlight_right';

export interface FrustumPassStats {
  readonly passId: RenderVisibilityPassId;
  readonly enabled: boolean;
  readonly testedCount: number;
  readonly visibleCount: number;
  readonly culledCount: number;
  readonly invalidBoundFallbackCount: number;
  readonly protectedVisibleCount: number;
  readonly cpuMs: number;
}

export interface FrustumCullerDiagnostics {
  readonly enabled: boolean;
  readonly conservativeMarginM: number;
  readonly originRebaseGeneration: number;
  readonly cachedBoundEntries: number;
  readonly totalPassesRun: number;
  readonly passes: Partial<Record<RenderVisibilityPassId, FrustumPassStats>>;
}

interface CachedObjectBounds {
  readonly aabb: SpatialAabb;
  readonly valid: boolean;
  readonly originGeneration: number;
  readonly matrixSignature: number;
}

const _projScreenMatrix = new THREE.Matrix4();
const _tmpBox = new THREE.Box3();
const _tmpInstBox = new THREE.Box3();
const _tmpMat = new THREE.Matrix4();

/**
 * Extracts 6 normalized frustum planes directly from a view-projection matrix (`projection * viewInverse`).
 * Plane equation: `nx*x + ny*y + nz*z + d >= 0` is inside the frustum.
 */
export function extractFrustumPlanesFromMatrix(viewProjMatrix: THREE.Matrix4): FrustumPlaneLike[] {
  const me = viewProjMatrix.elements;
  const raw: Array<[number, number, number, number]> = [
    [me[3] - me[0], me[7] - me[4], me[11] - me[8], me[15] - me[12]], // right
    [me[3] + me[0], me[7] + me[4], me[11] + me[8], me[15] + me[12]], // left
    [me[3] + me[1], me[7] + me[5], me[11] + me[9], me[15] + me[13]], // bottom
    [me[3] - me[1], me[7] - me[5], me[11] - me[9], me[15] - me[13]], // top
    [me[3] - me[2], me[7] - me[6], me[11] - me[10], me[15] - me[14]], // far
    [me[3] + me[2], me[7] + me[6], me[11] + me[10], me[15] + me[14]], // near
  ];

  const planes: FrustumPlaneLike[] = [];
  for (let i = 0; i < 6; i++) {
    const [a, b, c, d] = raw[i];
    const len = Math.hypot(a, b, c);
    if (!Number.isFinite(len) || len < 1e-12) {
      // Degenerate plane -> conservatively always inside
      planes.push({ nx: 0, ny: 0, nz: 0, d: 1 });
    } else {
      const inv = 1 / len;
      planes.push({ nx: a * inv, ny: b * inv, nz: c * inv, d: d * inv });
    }
  }
  return planes;
}

/**
 * Extracts normalized frustum planes for any PerspectiveCamera or OrthographicCamera
 * (main camera, interior/exterior mirror cameras, or directional/spot shadow cameras).
 */
export function extractFrustumPlanesFromCamera(camera: THREE.Camera): FrustumPlaneLike[] {
  camera.updateMatrixWorld(false);
  _projScreenMatrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
  return extractFrustumPlanesFromMatrix(_projScreenMatrix);
}

/**
 * Arvo's exact conservative local-AABB -> world-AABB transformation.
 * Correctly handles arbitrary rotation, non-uniform scale, negative/mirrored scale,
 * and hierarchy transforms without ever shrinking the enclosing box.
 */
export function transformAabbConservative(
  local: SpatialAabb,
  matrixWorld: THREE.Matrix4,
): SpatialAabb {
  if (!isValidAabb(local)) {
    return {
      minX: Number.NaN,
      minY: Number.NaN,
      minZ: Number.NaN,
      maxX: Number.NaN,
      maxY: Number.NaN,
      maxZ: Number.NaN,
    };
  }

  const m = matrixWorld.elements;
  const cx = (local.minX + local.maxX) * 0.5;
  const cy = (local.minY + local.maxY) * 0.5;
  const cz = (local.minZ + local.maxZ) * 0.5;
  const ex = (local.maxX - local.minX) * 0.5;
  const ey = (local.maxY - local.minY) * 0.5;
  const ez = (local.maxZ - local.minZ) * 0.5;

  const wx = m[0] * cx + m[4] * cy + m[8] * cz + m[12];
  const wy = m[1] * cx + m[5] * cy + m[9] * cz + m[13];
  const wz = m[2] * cx + m[6] * cy + m[10] * cz + m[14];

  const wex = Math.abs(m[0]) * ex + Math.abs(m[4]) * ey + Math.abs(m[8]) * ez;
  const wey = Math.abs(m[1]) * ex + Math.abs(m[5]) * ey + Math.abs(m[9]) * ez;
  const wez = Math.abs(m[2]) * ex + Math.abs(m[6]) * ey + Math.abs(m[10]) * ez;

  return {
    minX: wx - wex,
    minY: wy - wey,
    minZ: wz - wez,
    maxX: wx + wex,
    maxY: wy + wey,
    maxZ: wz + wez,
  };
}

/**
 * Computes conservative world-space AABB for a Three.js Mesh or InstancedMesh.
 * Handles InstancedMesh instance bounds (using `boundingBox` or computing across instances)
 * and marks skinned/morph/unknown meshes with invalid bounds so they stay conservatively visible.
 */
export function computeConservativeObjectWorldAabb(obj: THREE.Object3D): {
  aabb: SpatialAabb;
  valid: boolean;
} {
  // Skinned or morph-animated meshes can deform outside static geometry bounds
  if ((obj as THREE.SkinnedMesh).isSkinnedMesh) {
    return {
      aabb: {
        minX: Number.NaN,
        minY: Number.NaN,
        minZ: Number.NaN,
        maxX: Number.NaN,
        maxY: Number.NaN,
        maxZ: Number.NaN,
      },
      valid: false,
    };
  }

  if (obj instanceof THREE.InstancedMesh) {
    const geo = obj.geometry;
    if (!geo) return { aabb: invalidAabb(), valid: false };
    if (!geo.boundingBox) {
      geo.computeBoundingBox();
    }
    const baseBox = geo.boundingBox;
    if (!baseBox || baseBox.isEmpty()) return { aabb: invalidAabb(), valid: false };

    if (!obj.boundingBox) {
      // Compute tight local bounding box over active instances
      _tmpBox.makeEmpty();
      for (let i = 0; i < obj.count; i++) {
        obj.getMatrixAt(i, _tmpMat);
        _tmpInstBox.copy(baseBox).applyMatrix4(_tmpMat);
        _tmpBox.union(_tmpInstBox);
      }
      if (!_tmpBox.isEmpty()) {
        obj.boundingBox = _tmpBox.clone();
      }
    }

    if (!obj.boundingBox || obj.boundingBox.isEmpty()) {
      return { aabb: invalidAabb(), valid: false };
    }
    const local: SpatialAabb = {
      minX: obj.boundingBox.min.x,
      minY: obj.boundingBox.min.y,
      minZ: obj.boundingBox.min.z,
      maxX: obj.boundingBox.max.x,
      maxY: obj.boundingBox.max.y,
      maxZ: obj.boundingBox.max.z,
    };
    const world = transformAabbConservative(local, obj.matrixWorld);
    return { aabb: world, valid: isValidAabb(world) };
  }

  if (obj instanceof THREE.Mesh) {
    if (obj.morphTargetInfluences && obj.morphTargetInfluences.length > 0) {
      return { aabb: invalidAabb(), valid: false };
    }
    const geo = obj.geometry;
    if (!geo) return { aabb: invalidAabb(), valid: false };
    if (!geo.boundingBox) {
      geo.computeBoundingBox();
    }
    const bb = geo.boundingBox;
    if (!bb || bb.isEmpty()) return { aabb: invalidAabb(), valid: false };
    const local: SpatialAabb = {
      minX: bb.min.x,
      minY: bb.min.y,
      minZ: bb.min.z,
      maxX: bb.max.x,
      maxY: bb.max.y,
      maxZ: bb.max.z,
    };
    const world = transformAabbConservative(local, obj.matrixWorld);
    return { aabb: world, valid: isValidAabb(world) };
  }

  return { aabb: invalidAabb(), valid: false };
}

function invalidAabb(): SpatialAabb {
  return {
    minX: Number.NaN,
    minY: Number.NaN,
    minZ: Number.NaN,
    maxX: Number.NaN,
    maxY: Number.NaN,
    maxZ: Number.NaN,
  };
}

function computeMatrixSignature(m: THREE.Matrix4): number {
  const e = m.elements;
  return (
    e[0] * 1.13 +
    e[5] * 2.27 +
    e[10] * 3.31 +
    e[12] * 7.19 +
    e[13] * 11.23 +
    e[14] * 13.37 +
    e[1] * 0.71 +
    e[4] * 0.53 +
    e[8] * 0.37
  );
}

/**
 * Conservative Per-Pass Frustum Culler (FRE-09).
 *
 * - Evaluates frustum visibility independently per pass (`main`, `mirror_interior`, `mirror_left`,
 *   `mirror_right`, `shadow_*`) and restores pre-pass `object.visible` via scoped tokens so
 *   culling in one pass NEVER hides an object required by a mirror or shadow pass.
 * - Conservative by construction: invalid/unknown/skinned/morph bounds are NEVER culled.
 * - Caches world AABBs per object and automatically invalidates on matrix changes or world-origin rebase.
 * - Supports an explicit A/B diagnostic toggle (`setEnabled(false)`) without mutating scene fidelity.
 */
export class ConservativeFrustumCuller {
  private enabled = true;
  private readonly conservativeMarginM: number;
  private originRebaseGeneration = 1;
  private totalPassesRun = 0;

  private readonly boundsCache = new WeakMap<THREE.Object3D, CachedObjectBounds>();
  private cachedBoundCount = 0;
  private readonly passStats: Partial<Record<RenderVisibilityPassId, FrustumPassStats>> = {};

  constructor(options?: { enabled?: boolean; conservativeMarginM?: number }) {
    this.enabled = options?.enabled ?? true;
    this.conservativeMarginM = Math.max(0, options?.conservativeMarginM ?? 0.05);
  }

  private nowMs(): number {
    return typeof performance !== 'undefined' ? performance.now() : Date.now();
  }

  public setEnabled(enabled: boolean): void {
    this.enabled = enabled;
  }

  public isEnabled(): boolean {
    return this.enabled;
  }

  /**
   * Invalidates all cached render-space bounds after world-origin rebasing.
   */
  public invalidateForOriginRebase(): void {
    this.originRebaseGeneration += 1;
  }

  public getWorldBounds(obj: THREE.Object3D): { aabb: SpatialAabb; valid: boolean } {
    const sig = computeMatrixSignature(obj.matrixWorld);
    const cached = this.boundsCache.get(obj);
    if (
      cached &&
      cached.originGeneration === this.originRebaseGeneration &&
      cached.matrixSignature === sig
    ) {
      return { aabb: cached.aabb, valid: cached.valid };
    }
    const computed = computeConservativeObjectWorldAabb(obj);
    if (!cached) this.cachedBoundCount += 1;
    this.boundsCache.set(obj, {
      aabb: computed.aabb,
      valid: computed.valid,
      originGeneration: this.originRebaseGeneration,
      matrixSignature: sig,
    });
    return computed;
  }

  /**
   * Pure conservative visibility test for an AABB against extracted frustum planes.
   */
  public isAabbVisible(aabb: SpatialAabb, planes: readonly FrustumPlaneLike[]): boolean {
    if (!this.enabled) return true;
    if (!isValidAabb(aabb)) return true;
    return aabbIntersectsFrustum(aabb, planes, this.conservativeMarginM);
  }

  /**
   * Applies per-pass conservative frustum culling across `candidates` for `camera`
   * and returns a mandatory `restore()` callback that resets every mutated object's
   * `visible` flag to its exact pre-pass state (call inside `try { ... } finally { restore(); }`).
   */
  public applyPassCulling(
    passId: RenderVisibilityPassId,
    camera: THREE.Camera,
    candidates: readonly THREE.Object3D[],
  ): {
    readonly stats: FrustumPassStats;
    readonly visibleObjects: THREE.Object3D[];
    restore(): void;
  } {
    const t0 = this.nowMs();
    const planes = extractFrustumPlanesFromCamera(camera);
    const mutated: Array<{ obj: THREE.Object3D; prevVisible: boolean }> = [];
    const visibleObjects: THREE.Object3D[] = [];

    let testedCount = 0;
    let visibleCount = 0;
    let culledCount = 0;
    let invalidBoundFallbackCount = 0;
    let protectedVisibleCount = 0;

    for (let i = 0; i < candidates.length; i++) {
      const obj = candidates[i];
      if (!obj.visible) continue;
      testedCount += 1;

      if (!this.enabled) {
        visibleCount += 1;
        visibleObjects.push(obj);
        continue;
      }

      if (obj.userData?.neverCull === true || obj.frustumCulled === false) {
        protectedVisibleCount += 1;
        visibleCount += 1;
        visibleObjects.push(obj);
        continue;
      }

      const { aabb, valid } = this.getWorldBounds(obj);
      if (!valid) {
        invalidBoundFallbackCount += 1;
        visibleCount += 1;
        visibleObjects.push(obj);
        continue;
      }

      if (aabbIntersectsFrustum(aabb, planes, this.conservativeMarginM)) {
        visibleCount += 1;
        visibleObjects.push(obj);
      } else {
        culledCount += 1;
        mutated.push({ obj, prevVisible: obj.visible });
        obj.visible = false;
      }
    }

    const stats: FrustumPassStats = {
      passId,
      enabled: this.enabled,
      testedCount,
      visibleCount,
      culledCount,
      invalidBoundFallbackCount,
      protectedVisibleCount,
      cpuMs: Number((this.nowMs() - t0).toFixed(3)),
    };

    this.passStats[passId] = stats;
    this.totalPassesRun += 1;

    let restored = false;
    return {
      stats,
      visibleObjects,
      restore: () => {
        if (restored) return;
        restored = true;
        for (let i = 0; i < mutated.length; i++) {
          mutated[i].obj.visible = mutated[i].prevVisible;
        }
      },
    };
  }

  public getPassStats(passId: RenderVisibilityPassId): FrustumPassStats | undefined {
    return this.passStats[passId];
  }

  public getDiagnostics(): FrustumCullerDiagnostics {
    return {
      enabled: this.enabled,
      conservativeMarginM: this.conservativeMarginM,
      originRebaseGeneration: this.originRebaseGeneration,
      cachedBoundEntries: this.cachedBoundCount,
      totalPassesRun: this.totalPassesRun,
      passes: { ...this.passStats },
    };
  }
}
