import * as THREE from 'three';
import {
  aabbIntersectsFrustum,
  isValidAabb,
  type FrustumPlaneLike,
  type SpatialAabb,
} from '../world/spatialHashIndex';
import {
  computeConservativeObjectWorldAabb,
  extractFrustumPlanesFromCamera,
} from './frustumCuller';

export interface ShadowCasterEvaluationInput {
  readonly lightCamera: THREE.Camera;
  /** Direction vector FROM light TOWARD scene (normalized). */
  readonly lightDirection: THREE.Vector3;
  /** Maximum shadow projection distance from a caster along lightDirection (meters). */
  readonly maxShadowProjectionLengthM?: number;
  /** Optional main camera planes to track how many off-camera casters were preserved. */
  readonly mainCameraPlanes?: readonly FrustumPlaneLike[] | null;
  /** Optional visible receiver region AABB in render/world space for conservative intersection. */
  readonly receiverVolumeAabb?: SpatialAabb | null;
}

export interface ShadowCasterPassStats {
  readonly enabled: boolean;
  readonly testedCasters: number;
  readonly keptCasters: number;
  readonly culledCasters: number;
  readonly offCameraCastersPreserved: number;
  readonly invalidBoundFallbackCount: number;
  readonly alphaMaskedCastersKept: number;
  readonly cpuMs: number;
}

export interface ShadowCasterCullerDiagnostics {
  readonly enabled: boolean;
  readonly conservativeMarginM: number;
  readonly originRebaseGeneration: number;
  readonly totalShadowPasses: number;
  readonly lastPass: ShadowCasterPassStats | null;
}

/**
 * Sweeps a caster's AABB conservatively along `lightDirection * projectionLengthM`,
 * forming the conservative shadow-extrusion AABB that encloses the caster AND its cast shadow volume.
 */
export function extrudeCasterShadowVolumeAabb(
  caster: SpatialAabb,
  lightDir: THREE.Vector3,
  projectionLengthM: number,
): SpatialAabb {
  const dx = lightDir.x * projectionLengthM;
  const dy = lightDir.y * projectionLengthM;
  const dz = lightDir.z * projectionLengthM;

  return {
    minX: Math.min(caster.minX, caster.minX + dx),
    minY: Math.min(caster.minY, caster.minY + dy),
    minZ: Math.min(caster.minZ, caster.minZ + dz),
    maxX: Math.max(caster.maxX, caster.maxX + dx),
    maxY: Math.max(caster.maxY, caster.maxY + dy),
    maxZ: Math.max(caster.maxZ, caster.maxZ + dz),
  };
}

function hasAlphaMaskedMaterial(obj: THREE.Object3D): boolean {
  if (!(obj instanceof THREE.Mesh)) return false;
  const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
  for (let i = 0; i < mats.length; i++) {
    if (mats[i] && mats[i].alphaTest > 0) return true;
  }
  return false;
}

/**
 * Conservative Shadow Caster Culler (FRE-18).
 *
 * - Culls shadow casters strictly against the active light's shadow camera frustum
 *   and swept shadow-volume receiver influence — COMPLETELY INDEPENDENT of main-camera culling.
 * - Preserves off-camera casters whose cast shadow projects into the visible scene or shadow frustum.
 * - Preserves alpha-masked foliage shadow cutouts and protected/unknown-bound casters.
 * - Scopes temporary `castShadow` deactivation per shadow pass and restores exact original
 *   `castShadow` flags via `restore()`, never altering preset shadow resolution or disabling shadows.
 */
export class ShadowCasterCuller {
  private enabled: boolean;
  private readonly conservativeMarginM: number;
  private originRebaseGeneration = 1;
  private totalShadowPasses = 0;
  private lastPass: ShadowCasterPassStats | null = null;

  constructor(options?: { enabled?: boolean; conservativeMarginM?: number }) {
    this.enabled = options?.enabled ?? true;
    this.conservativeMarginM = Math.max(0.05, options?.conservativeMarginM ?? 0.5);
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

  public invalidateForOriginRebase(): void {
    this.originRebaseGeneration += 1;
  }

  /**
   * Evaluates whether a single caster AABB can cast shadows into the light shadow camera
   * (or into visible receivers along `lightDirection`).
   */
  public shouldKeepCasterAabb(
    casterAabb: SpatialAabb,
    lightPlanes: readonly FrustumPlaneLike[],
    lightDirection: THREE.Vector3,
    projectionLengthM: number,
    receiverVolumeAabb?: SpatialAabb | null,
  ): boolean {
    if (!this.enabled) return true;
    if (!isValidAabb(casterAabb)) return true;

    // 1. Direct intersection with light shadow camera frustum
    if (aabbIntersectsFrustum(casterAabb, lightPlanes, this.conservativeMarginM)) {
      return true;
    }

    // 2. Conservative swept shadow volume along light direction
    const swept = extrudeCasterShadowVolumeAabb(casterAabb, lightDirection, projectionLengthM);
    if (!aabbIntersectsFrustum(swept, lightPlanes, this.conservativeMarginM)) {
      return false;
    }

    // 3. If receiver volume provided, verify swept shadow volume can reach visible receivers
    if (receiverVolumeAabb && isValidAabb(receiverVolumeAabb)) {
      const overlapsReceiver =
        swept.minX <= receiverVolumeAabb.maxX + this.conservativeMarginM &&
        swept.maxX >= receiverVolumeAabb.minX - this.conservativeMarginM &&
        swept.minY <= receiverVolumeAabb.maxY + this.conservativeMarginM &&
        swept.maxY >= receiverVolumeAabb.minY - this.conservativeMarginM &&
        swept.minZ <= receiverVolumeAabb.maxZ + this.conservativeMarginM &&
        swept.maxZ >= receiverVolumeAabb.minZ - this.conservativeMarginM;
      return overlapsReceiver;
    }

    return true;
  }

  /**
   * Applies per-shadow-pass conservative caster culling across `candidates`.
   * Returns a mandatory `restore()` callback that resets every temporarily disabled `castShadow` flag.
   */
  public applyShadowPassCulling(
    input: ShadowCasterEvaluationInput,
    candidates: readonly THREE.Object3D[],
  ): {
    readonly stats: ShadowCasterPassStats;
    readonly keptObjects: THREE.Object3D[];
    restore(): void;
  } {
    const t0 = this.nowMs();
    const lightPlanes = extractFrustumPlanesFromCamera(input.lightCamera);
    const lightDir = input.lightDirection.clone();
    if (lightDir.lengthSq() > 1e-8) {
      lightDir.normalize();
    } else {
      lightDir.set(0, -1, 0);
    }
    const projLen = Math.max(5, input.maxShadowProjectionLengthM ?? 48);

    const mutated: Array<{ obj: THREE.Object3D; prevCastShadow: boolean }> = [];
    const keptObjects: THREE.Object3D[] = [];

    let testedCasters = 0;
    let keptCasters = 0;
    let culledCasters = 0;
    let offCameraCastersPreserved = 0;
    let invalidBoundFallbackCount = 0;
    let alphaMaskedCastersKept = 0;

    for (let i = 0; i < candidates.length; i++) {
      const obj = candidates[i];
      if (!obj.castShadow) continue;
      testedCasters += 1;

      if (!this.enabled || obj.userData?.neverCullShadow === true || obj.userData?.neverCull === true) {
        keptCasters += 1;
        keptObjects.push(obj);
        if (hasAlphaMaskedMaterial(obj)) alphaMaskedCastersKept += 1;
        continue;
      }

      const { aabb, valid } = computeConservativeObjectWorldAabb(obj);
      if (!valid) {
        invalidBoundFallbackCount += 1;
        keptCasters += 1;
        keptObjects.push(obj);
        if (hasAlphaMaskedMaterial(obj)) alphaMaskedCastersKept += 1;
        continue;
      }

      const keep = this.shouldKeepCasterAabb(
        aabb,
        lightPlanes,
        lightDir,
        projLen,
        input.receiverVolumeAabb,
      );

      if (keep) {
        keptCasters += 1;
        keptObjects.push(obj);
        if (hasAlphaMaskedMaterial(obj)) alphaMaskedCastersKept += 1;
        if (
          input.mainCameraPlanes &&
          !aabbIntersectsFrustum(aabb, input.mainCameraPlanes, 0.05)
        ) {
          offCameraCastersPreserved += 1;
        }
      } else {
        culledCasters += 1;
        mutated.push({ obj, prevCastShadow: obj.castShadow });
        obj.castShadow = false;
      }
    }

    const stats: ShadowCasterPassStats = {
      enabled: this.enabled,
      testedCasters,
      keptCasters,
      culledCasters,
      offCameraCastersPreserved,
      invalidBoundFallbackCount,
      alphaMaskedCastersKept,
      cpuMs: Number((this.nowMs() - t0).toFixed(3)),
    };

    this.totalShadowPasses += 1;
    this.lastPass = stats;

    let restored = false;
    return {
      stats,
      keptObjects,
      restore: () => {
        if (restored) return;
        restored = true;
        for (let i = 0; i < mutated.length; i++) {
          mutated[i].obj.castShadow = mutated[i].prevCastShadow;
        }
      },
    };
  }

  public getDiagnostics(): ShadowCasterCullerDiagnostics {
    return {
      enabled: this.enabled,
      conservativeMarginM: this.conservativeMarginM,
      originRebaseGeneration: this.originRebaseGeneration,
      totalShadowPasses: this.totalShadowPasses,
      lastPass: this.lastPass,
    };
  }
}
