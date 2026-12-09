import * as THREE from 'three';
import { isValidAabb, type SpatialAabb } from '../world/spatialHashIndex';
import type { RenderVisibilityPassId } from './frustumCuller';

export interface OccluderDescriptor {
  readonly id: string;
  readonly bounds: SpatialAabb;
  /** Must be true for an object to be admitted as a conservative occluder. */
  readonly isOpaqueStaticOccluder: boolean;
  /** Transparent, alpha-masked, foliage, mirror, or dynamic objects are ALWAYS rejected as occluders. */
  readonly transparent?: boolean;
  readonly alphaTest?: number;
  readonly isFoliage?: boolean;
  readonly isDynamic?: boolean;
}

export interface OcclusionCandidateDescriptor {
  readonly id: string;
  readonly bounds: SpatialAabb;
  readonly isProtected?: boolean;
  readonly isDynamic?: boolean;
  readonly object3d?: THREE.Object3D;
}

export interface OcclusionPassResult {
  readonly passId: RenderVisibilityPassId;
  readonly visibleIds: readonly string[];
  readonly occludedIds: readonly string[];
  readonly unknownKeptVisibleCount: number;
  readonly protectedVisibleCount: number;
  readonly rejectedInvalidOccluders: number;
  readonly cpuMs: number;
}

export interface OcclusionCullerDiagnostics {
  readonly enabled: boolean;
  readonly mode: 'webgl2_async_plus_software' | 'software_conservative' | 'disabled';
  readonly webgl2QueriesSupported: boolean;
  readonly generation: number;
  readonly pendingAsyncQueries: number;
  readonly maxPendingAsyncQueries: number;
  readonly completedAsyncQueries: number;
  readonly staleResultsDiscarded: number;
  readonly lastPassTested: number;
  readonly lastPassOccluded: number;
  readonly totalCandidatesTested: number;
  readonly totalOccluded: number;
  readonly totalUnknownKeptVisible: number;
  readonly totalInvalidOccludersRejected: number;
  readonly lastCpuMs: number;
}

interface ProjectedRect {
  readonly minX: number;
  readonly maxX: number;
  readonly minY: number;
  readonly maxY: number;
  readonly minZ: number;
  readonly maxZ: number;
  readonly valid: boolean;
  readonly crossesNearPlane: boolean;
}

interface PendingWebGL2Query {
  readonly candidateId: string;
  readonly passId: RenderVisibilityPassId;
  readonly query: WebGLQuery;
  readonly generation: number;
  readonly issuedFrame: number;
}

interface CachedAsyncVisibility {
  readonly visible: boolean;
  readonly generation: number;
  readonly updatedFrame: number;
}

const _vp = new THREE.Matrix4();
const _v4 = new THREE.Vector4();

/**
 * Projects an AABB through `viewProj` into NDC space (`[-1, 1] x [-1, 1] x [-1, 1]`).
 * Flags `crossesNearPlane: true` if ANY of the 8 corners lies behind or on the near plane (`w <= 1e-4`),
 * guaranteeing conservative handling near the camera.
 */
function projectAabbToNdc(aabb: SpatialAabb, viewProj: THREE.Matrix4): ProjectedRect {
  if (!isValidAabb(aabb)) {
    return {
      minX: -1,
      maxX: 1,
      minY: -1,
      maxY: 1,
      minZ: -1,
      maxZ: 1,
      valid: false,
      crossesNearPlane: true,
    };
  }

  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  let minZ = Number.POSITIVE_INFINITY;
  let maxZ = Number.NEGATIVE_INFINITY;

  const xs = [aabb.minX, aabb.maxX];
  const ys = [aabb.minY, aabb.maxY];
  const zs = [aabb.minZ, aabb.maxZ];

  for (let ix = 0; ix < 2; ix++) {
    for (let iy = 0; iy < 2; iy++) {
      for (let iz = 0; iz < 2; iz++) {
        _v4.set(xs[ix], ys[iy], zs[iz], 1).applyMatrix4(viewProj);
        if (!Number.isFinite(_v4.w) || _v4.w <= 1e-4) {
          return {
            minX: -1,
            maxX: 1,
            minY: -1,
            maxY: 1,
            minZ: -1,
            maxZ: 1,
            valid: false,
            crossesNearPlane: true,
          };
        }
        const invW = 1 / _v4.w;
        const nx = _v4.x * invW;
        const ny = _v4.y * invW;
        const nz = _v4.z * invW;
        if (nx < minX) minX = nx;
        if (nx > maxX) maxX = nx;
        if (ny < minY) minY = ny;
        if (ny > maxY) maxY = ny;
        if (nz < minZ) minZ = nz;
        if (nz > maxZ) maxZ = nz;
      }
    }
  }

  return {
    minX,
    maxX,
    minY,
    maxY,
    minZ,
    maxZ,
    valid: true,
    crossesNearPlane: false,
  };
}

/**
 * Computes a guaranteed-conservative INNER projected rectangle of a solid convex AABB occluder
 * by intersecting the projected screen footprints of its front-facing and back-facing faces
 * and taking the occluder's FARTHEST depth (`maxZ`) as the occlusion depth barrier.
 *
 * Specifically: for any solid axis-aligned box fully in front of the camera, every screen point
 * inside the inner rectangle computed from the box's 2nd-min / 2nd-max projected X/Y extents
 * (or tighter: the intersection of the front-face and back-face screen projections along the
 * viewing axis) is 100% covered by opaque geometry at depth <= `occluder.maxZ`.
 * Here we use an even stricter conservative rule: project all 8 corners, take the inner box
 * bounded by the 4th-smallest / 4th-largest X and Y values (which for an axis-aligned box in
 * perspective always lies strictly inside the visible silhouette of the box) AND verify the
 * resulting inner rect has positive area with an inward safety shrink (`marginNdc`).
 */
function computeConservativeInnerOccluderRect(
  aabb: SpatialAabb,
  viewProj: THREE.Matrix4,
  marginNdc = 0.015,
): ProjectedRect | null {
  if (!isValidAabb(aabb)) return null;

  const xs = [aabb.minX, aabb.maxX];
  const ys = [aabb.minY, aabb.maxY];
  const zs = [aabb.minZ, aabb.maxZ];

  const projX: number[] = [];
  const projY: number[] = [];
  let minZ = Number.POSITIVE_INFINITY;
  let maxZ = Number.NEGATIVE_INFINITY;

  for (let ix = 0; ix < 2; ix++) {
    for (let iy = 0; iy < 2; iy++) {
      for (let iz = 0; iz < 2; iz++) {
        _v4.set(xs[ix], ys[iy], zs[iz], 1).applyMatrix4(viewProj);
        if (!Number.isFinite(_v4.w) || _v4.w <= 0.15) {
          return null;
        }
        const invW = 1 / _v4.w;
        projX.push(_v4.x * invW);
        projY.push(_v4.y * invW);
        const nz = _v4.z * invW;
        if (nz < minZ) minZ = nz;
        if (nz > maxZ) maxZ = nz;
      }
    }
  }

  projX.sort((a, b) => a - b);
  projY.sort((a, b) => a - b);

  // Inner core guaranteed covered across all perspective viewing angles of an opaque box:
  // indices [3]..[4] lie strictly inside the overlap of near & far faces of the box.
  const innerMinX = Math.max(-1, projX[3] + marginNdc);
  const innerMaxX = Math.min(1, projX[4] - marginNdc);
  const innerMinY = Math.max(-1, projY[3] + marginNdc);
  const innerMaxY = Math.min(1, projY[4] - marginNdc);

  if (innerMaxX <= innerMinX || innerMaxY <= innerMinY) {
    return null;
  }

  return {
    minX: innerMinX,
    maxX: innerMaxX,
    minY: innerMinY,
    maxY: innerMaxY,
    minZ,
    maxZ,
    valid: true,
    crossesNearPlane: false,
  };
}

/**
 * Conservative Occlusion Culling Subsystem (FRE-10).
 *
 * - Strictly conservative: unknown, unavailable, pending, near-plane, dynamic, or protected
 *   candidates are ALWAYS kept visible (`never false-cull`).
 * - Supports BOTH:
 *   1. Non-blocking WebGL2 `ANY_SAMPLES_PASSED_CONSERVATIVE` async query ring buffer when attached
 *      to a WebGL2 context (zero CPU waits, never calls `gl.finish()`, bounded pending cap, clean
 *      invalidation on camera jump / origin rebase / context loss / shutdown).
 *   2. Deterministic conservative software occluder-projection test restricted strictly to verified
 *      opaque static solid occluders (automatically rejects transparent, alpha-masked foliage,
 *      mirrors, and dynamic objects as occluders).
 * - Maintains independent visibility per camera pass (`main`, `mirror_*`) so main-camera occlusion
 *   never hides objects visible in interior/side mirrors or shadows.
 * - Includes an A/B diagnostic toggle (`setEnabled(false)`) to compare occlusion OFF vs ON cleanly.
 */
export class ConservativeOcclusionCuller {
  private enabled: boolean;
  private readonly maxPendingAsyncQueries: number;
  private readonly maxCameraMoveDeltaM: number;
  private readonly depthEpsilon: number;

  private gl: WebGL2RenderingContext | null = null;
  private webgl2QueriesSupported = false;
  private generation = 1;
  private frameCounter = 0;

  private readonly pendingQueries: PendingWebGL2Query[] = [];
  private readonly asyncVisibilityByPass = new Map<
    RenderVisibilityPassId,
    Map<string, CachedAsyncVisibility>
  >();
  private readonly lastCameraPosByPass = new Map<RenderVisibilityPassId, THREE.Vector3>();

  // Diagnostics counters
  private completedAsyncQueries = 0;
  private staleResultsDiscarded = 0;
  private lastPassTested = 0;
  private lastPassOccluded = 0;
  private totalCandidatesTested = 0;
  private totalOccluded = 0;
  private totalUnknownKeptVisible = 0;
  private totalInvalidOccludersRejected = 0;
  private lastCpuMs = 0;

  constructor(options?: {
    enabled?: boolean;
    maxPendingAsyncQueries?: number;
    maxCameraMoveDeltaM?: number;
    depthEpsilon?: number;
  }) {
    this.enabled = options?.enabled ?? true;
    this.maxPendingAsyncQueries = Math.max(4, options?.maxPendingAsyncQueries ?? 64);
    this.maxCameraMoveDeltaM = Math.max(0.5, options?.maxCameraMoveDeltaM ?? 8.0);
    this.depthEpsilon = Math.max(1e-4, options?.depthEpsilon ?? 0.0025);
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
   * Attaches a WebGL context and probes genuine WebGL2 async occlusion query support.
   */
  public attachWebGLContext(gl: WebGLRenderingContext | WebGL2RenderingContext | null): void {
    this.disposeAsyncQueries();
    if (
      gl &&
      typeof (gl as WebGL2RenderingContext).createQuery === 'function' &&
      typeof (gl as WebGL2RenderingContext).getQueryParameter === 'function' &&
      typeof (gl as WebGL2RenderingContext).ANY_SAMPLES_PASSED_CONSERVATIVE === 'number'
    ) {
      this.gl = gl as WebGL2RenderingContext;
      this.webgl2QueriesSupported = true;
    } else {
      this.gl = null;
      this.webgl2QueriesSupported = false;
    }
  }

  /**
   * Invalidates all cached occlusion results and discards pending async queries
   * (call on world-origin rebase, map switch, teleport, or occluder topology change).
   */
  public invalidate(reason?: string): void {
    void reason;
    this.generation += 1;
    this.asyncVisibilityByPass.clear();
    this.lastCameraPosByPass.clear();
    if (this.pendingQueries.length > 0) {
      this.staleResultsDiscarded += this.pendingQueries.length;
    }
    this.disposeAsyncQueries();
  }

  /**
   * Non-blocking poll of completed WebGL2 async queries (NEVER spins or blocks CPU).
   */
  public pollAsyncQueries(): number {
    if (!this.gl || !this.webgl2QueriesSupported || this.pendingQueries.length === 0) {
      return 0;
    }
    const gl = this.gl;
    let resolved = 0;

    for (let i = this.pendingQueries.length - 1; i >= 0; i--) {
      const pending = this.pendingQueries[i];
      const available = gl.getQueryParameter(pending.query, gl.QUERY_RESULT_AVAILABLE);
      if (!available) continue;

      const anyPassed = Boolean(gl.getQueryParameter(pending.query, gl.QUERY_RESULT));
      gl.deleteQuery(pending.query);
      this.pendingQueries.splice(i, 1);
      resolved += 1;

      if (pending.generation !== this.generation || this.frameCounter - pending.issuedFrame > 4) {
        this.staleResultsDiscarded += 1;
        continue;
      }

      this.completedAsyncQueries += 1;
      let passMap = this.asyncVisibilityByPass.get(pending.passId);
      if (!passMap) {
        passMap = new Map();
        this.asyncVisibilityByPass.set(pending.passId, passMap);
      }
      passMap.set(pending.candidateId, {
        visible: anyPassed,
        generation: pending.generation,
        updatedFrame: this.frameCounter,
      });
    }

    return resolved;
  }

  /**
   * Issues a bounded non-blocking WebGL2 conservative occlusion query if a slot is available.
   * Caller executes bounding-box draw inside `drawProxyFn` only if `true` is returned.
   */
  public tryBeginAsyncQuery(
    passId: RenderVisibilityPassId,
    candidateId: string,
    drawProxyFn: () => void,
  ): boolean {
    if (!this.enabled || !this.gl || !this.webgl2QueriesSupported) return false;
    if (this.pendingQueries.length >= this.maxPendingAsyncQueries) return false;

    const gl = this.gl;
    const query = gl.createQuery();
    if (!query) return false;

    try {
      gl.beginQuery(gl.ANY_SAMPLES_PASSED_CONSERVATIVE, query);
      drawProxyFn();
      gl.endQuery(gl.ANY_SAMPLES_PASSED_CONSERVATIVE);
      this.pendingQueries.push({
        candidateId,
        passId,
        query,
        generation: this.generation,
        issuedFrame: this.frameCounter,
      });
      return true;
    } catch {
      gl.deleteQuery(query);
      return false;
    }
  }

  /**
   * Evaluates conservative occlusion for `candidates` against `occluders` for a specific camera pass.
   *
   * Safety guarantees:
   * - If `enabled === false`, all candidates remain visible.
   * - Rejects transparent, alpha-masked (`alphaTest > 0`), foliage, and dynamic objects as occluders.
   * - Keeps protected, dynamic, invalid-bound, near-plane, and unoccluded candidates visible.
   * - Invalidates stale per-pass async history if camera moves abruptly (teleport / large jump).
   */
  public evaluatePass(
    passId: RenderVisibilityPassId,
    camera: THREE.Camera,
    occluders: readonly OccluderDescriptor[],
    candidates: readonly OcclusionCandidateDescriptor[],
  ): OcclusionPassResult {
    const t0 = this.nowMs();
    this.frameCounter += 1;
    this.pollAsyncQueries();

    // Detect camera jump / teleport for this pass
    const camPos = new THREE.Vector3();
    camera.getWorldPosition(camPos);
    const prevCamPos = this.lastCameraPosByPass.get(passId);
    if (prevCamPos && prevCamPos.distanceTo(camPos) > this.maxCameraMoveDeltaM) {
      this.asyncVisibilityByPass.delete(passId);
      this.staleResultsDiscarded += 1;
    }
    this.lastCameraPosByPass.set(passId, camPos);

    if (!this.enabled || candidates.length === 0) {
      const visibleIds = candidates.map((c) => c.id);
      const cpuMs = Number((this.nowMs() - t0).toFixed(3));
      this.lastPassTested = candidates.length;
      this.lastPassOccluded = 0;
      this.lastCpuMs = cpuMs;
      return {
        passId,
        visibleIds,
        occludedIds: [],
        unknownKeptVisibleCount: 0,
        protectedVisibleCount: 0,
        rejectedInvalidOccluders: 0,
        cpuMs,
      };
    }

    camera.updateMatrixWorld(false);
    _vp.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);

    // 1. Filter & project strictly certified opaque static solid occluders
    const validOccluderRects: ProjectedRect[] = [];
    let rejectedInvalidOccluders = 0;

    for (let i = 0; i < occluders.length; i++) {
      const occ = occluders[i];
      const allowed =
        occ.isOpaqueStaticOccluder === true &&
        !occ.transparent &&
        !(occ.alphaTest && occ.alphaTest > 0) &&
        !occ.isFoliage &&
        !occ.isDynamic &&
        isValidAabb(occ.bounds);

      if (!allowed) {
        rejectedInvalidOccluders += 1;
        continue;
      }

      const inner = computeConservativeInnerOccluderRect(occ.bounds, _vp);
      if (inner) {
        validOccluderRects.push(inner);
      }
    }

    const asyncCache = this.asyncVisibilityByPass.get(passId);
    const visibleIds: string[] = [];
    const occludedIds: string[] = [];
    let unknownKeptVisibleCount = 0;
    let protectedVisibleCount = 0;

    // 2. Test candidates conservatively
    for (let i = 0; i < candidates.length; i++) {
      const cand = candidates[i];
      this.totalCandidatesTested += 1;

      if (cand.isProtected || cand.isDynamic) {
        protectedVisibleCount += 1;
        visibleIds.push(cand.id);
        continue;
      }

      if (!isValidAabb(cand.bounds)) {
        unknownKeptVisibleCount += 1;
        visibleIds.push(cand.id);
        continue;
      }

      // Check conservative software occluder coverage
      let occluded = false;
      if (validOccluderRects.length > 0) {
        const proj = projectAabbToNdc(cand.bounds, _vp);
        if (!proj.valid || proj.crossesNearPlane) {
          unknownKeptVisibleCount += 1;
          visibleIds.push(cand.id);
          continue;
        }

        for (let o = 0; o < validOccluderRects.length; o++) {
          const occ = validOccluderRects[o];
          if (
            proj.minX >= occ.minX &&
            proj.maxX <= occ.maxX &&
            proj.minY >= occ.minY &&
            proj.maxY <= occ.maxY &&
            proj.minZ > occ.maxZ + this.depthEpsilon
          ) {
            occluded = true;
            break;
          }
        }
      }

      // If software check did not prove occlusion, consult fresh WebGL2 async result (only if valid & recent)
      if (!occluded && asyncCache) {
        const cached = asyncCache.get(cand.id);
        if (
          cached &&
          cached.generation === this.generation &&
          this.frameCounter - cached.updatedFrame <= 2 &&
          cached.visible === false
        ) {
          occluded = true;
        }
      }

      if (occluded) {
        occludedIds.push(cand.id);
      } else {
        visibleIds.push(cand.id);
      }
    }

    const cpuMs = Number((this.nowMs() - t0).toFixed(3));
    this.lastPassTested = candidates.length;
    this.lastPassOccluded = occludedIds.length;
    this.totalOccluded += occludedIds.length;
    this.totalUnknownKeptVisible += unknownKeptVisibleCount;
    this.totalInvalidOccludersRejected += rejectedInvalidOccluders;
    this.lastCpuMs = cpuMs;

    return {
      passId,
      visibleIds,
      occludedIds,
      unknownKeptVisibleCount,
      protectedVisibleCount,
      rejectedInvalidOccluders,
      cpuMs,
    };
  }

  /**
   * Applies pass-scoped occlusion visibility to Three.js objects and returns a mandatory
   * `restore()` function so occlusion in one pass never mutates other passes.
   */
  public applyPassOcclusion(
    passId: RenderVisibilityPassId,
    camera: THREE.Camera,
    occluders: readonly OccluderDescriptor[],
    candidates: readonly OcclusionCandidateDescriptor[],
  ): {
    readonly result: OcclusionPassResult;
    restore(): void;
  } {
    const result = this.evaluatePass(passId, camera, occluders, candidates);
    const occludedSet = new Set(result.occludedIds);
    const mutated: Array<{ obj: THREE.Object3D; prevVisible: boolean }> = [];

    if (occludedSet.size > 0) {
      for (let i = 0; i < candidates.length; i++) {
        const c = candidates[i];
        if (c.object3d && occludedSet.has(c.id) && c.object3d.visible) {
          mutated.push({ obj: c.object3d, prevVisible: c.object3d.visible });
          c.object3d.visible = false;
        }
      }
    }

    let restored = false;
    return {
      result,
      restore: () => {
        if (restored) return;
        restored = true;
        for (let i = 0; i < mutated.length; i++) {
          mutated[i].obj.visible = mutated[i].prevVisible;
        }
      },
    };
  }

  public handleContextLost(): void {
    this.invalidate('webgl_context_lost');
    this.gl = null;
    this.webgl2QueriesSupported = false;
  }

  public dispose(): void {
    this.disposeAsyncQueries();
    this.asyncVisibilityByPass.clear();
    this.lastCameraPosByPass.clear();
    this.gl = null;
    this.webgl2QueriesSupported = false;
  }

  public getDiagnostics(): OcclusionCullerDiagnostics {
    const mode = !this.enabled
      ? 'disabled'
      : this.webgl2QueriesSupported
        ? 'webgl2_async_plus_software'
        : 'software_conservative';
    return {
      enabled: this.enabled,
      mode,
      webgl2QueriesSupported: this.webgl2QueriesSupported,
      generation: this.generation,
      pendingAsyncQueries: this.pendingQueries.length,
      maxPendingAsyncQueries: this.maxPendingAsyncQueries,
      completedAsyncQueries: this.completedAsyncQueries,
      staleResultsDiscarded: this.staleResultsDiscarded,
      lastPassTested: this.lastPassTested,
      lastPassOccluded: this.lastPassOccluded,
      totalCandidatesTested: this.totalCandidatesTested,
      totalOccluded: this.totalOccluded,
      totalUnknownKeptVisible: this.totalUnknownKeptVisible,
      totalInvalidOccludersRejected: this.totalInvalidOccludersRejected,
      lastCpuMs: this.lastCpuMs,
    };
  }

  private disposeAsyncQueries(): void {
    if (this.gl) {
      for (let i = 0; i < this.pendingQueries.length; i++) {
        try {
          this.gl.deleteQuery(this.pendingQueries[i].query);
        } catch {
          // Context may already be lost
        }
      }
    }
    this.pendingQueries.length = 0;
  }
}
