import type { MemoryReservationLedger } from '../assets/memoryBudget';
import {
  aabbIntersectsAabb,
  aabbIntersectsFrustum,
  isValidAabb,
  type FrustumPlaneLike,
  type SpatialAabb,
} from './spatialHashIndex';

export interface BvhPrimitiveInput<T = unknown> {
  readonly id: string;
  readonly mapId: string;
  readonly ownerCellId: string;
  readonly bounds: SpatialAabb;
  readonly payload: T;
}

export interface BvhConfig {
  /** Maximum primitives per leaf node. Default: 4. */
  readonly maxLeafSize?: number;
  /** Surface area inflation threshold triggering rebuild recommendation. Default: 1.35. */
  readonly rebuildSurfaceAreaRatio?: number;
  /** Refit mutation count threshold triggering rebuild recommendation. Default: 64. */
  readonly maxRefitsBeforeRebuild?: number;
}

export interface BvhTreeDiagnostics {
  readonly primitiveCount: number;
  readonly validPrimitiveCount: number;
  readonly invalidBoundCount: number;
  readonly nodeCount: number;
  readonly maxDepth: number;
  readonly buildCount: number;
  readonly lastBuildMs: number;
  readonly refitCount: number;
  readonly rebuildCount: number;
  readonly surfaceAreaRatio: number;
  readonly queryCount: number;
  readonly totalNodesVisited: number;
  readonly totalLeavesTested: number;
  readonly totalPrimitivesReturned: number;
  readonly estimatedBytes: number;
}

export interface ChunkBvhRegistryDiagnostics {
  readonly activeTreeCount: number;
  readonly totalPrimitives: number;
  readonly totalNodes: number;
  readonly totalInvalidBounds: number;
  readonly totalBuilds: number;
  readonly totalRefits: number;
  readonly totalRebuilds: number;
  readonly totalQueries: number;
  readonly totalNodesVisited: number;
  readonly totalEstimatedBytes: number;
  readonly generation: number;
  readonly staleBuildsRejected: number;
}

function aabbSurfaceArea(
  minX: number,
  minY: number,
  minZ: number,
  maxX: number,
  maxY: number,
  maxZ: number,
): number {
  const dx = Math.max(0, maxX - minX);
  const dy = Math.max(0, maxY - minY);
  const dz = Math.max(0, maxZ - minZ);
  return 2 * (dx * dy + dy * dz + dz * dx);
}

function rayIntersectsAabb(
  ox: number,
  oy: number,
  oz: number,
  invDx: number,
  invDy: number,
  invDz: number,
  maxDist: number,
  minX: number,
  minY: number,
  minZ: number,
  maxX: number,
  maxY: number,
  maxZ: number,
): boolean {
  const tx1 = (minX - ox) * invDx;
  const tx2 = (maxX - ox) * invDx;
  let tmin = Math.min(tx1, tx2);
  let tmax = Math.max(tx1, tx2);

  const ty1 = (minY - oy) * invDy;
  const ty2 = (maxY - oy) * invDy;
  tmin = Math.max(tmin, Math.min(ty1, ty2));
  tmax = Math.min(tmax, Math.max(ty1, ty2));

  const tz1 = (minZ - oz) * invDz;
  const tz2 = (maxZ - oz) * invDz;
  tmin = Math.max(tmin, Math.min(tz1, tz2));
  tmax = Math.min(tmax, Math.max(tz1, tz2));

  return tmax >= Math.max(0, tmin) && tmin <= maxDist;
}

/**
 * Deterministic Flat-Array Bounding Volume Hierarchy (FRE-12).
 *
 * - Stores node bounds and links in compact typed arrays (`Float32Array` / `Int32Array`),
 *   enabling deterministic worker-compatible serialization and cache-friendly traversal.
 * - Deterministic median split along longest centroid axis with stable ID tie-breaking so
 *   degenerate identical centroids never produce stack overflow or unbalanced pathological trees.
 * - Invalid/non-finite bounds are kept in an explicit `invalidEntries` list and conservatively
 *   returned by queries so they never corrupt tree bounds or silently disappear.
 * - Iterative stack traversal (zero recursion risk) for AABB, frustum, and ray queries.
 * - Supports dynamic bottom-up bound refitting and explicit SAH surface-area rebuild criteria.
 */
export class FlatBvhIndex<T = unknown> {
  public readonly maxLeafSize: number;
  public readonly rebuildSurfaceAreaRatio: number;
  public readonly maxRefitsBeforeRebuild: number;

  // Ordered valid primitives stored in leaf order
  private primitives: BvhPrimitiveInput<T>[] = [];
  private invalidEntries: BvhPrimitiveInput<T>[] = [];
  private primIndexById = new Map<string, number>();

  // Flat typed-array node representation
  private nodeMinX = new Float32Array(0);
  private nodeMinY = new Float32Array(0);
  private nodeMinZ = new Float32Array(0);
  private nodeMaxX = new Float32Array(0);
  private nodeMaxY = new Float32Array(0);
  private nodeMaxZ = new Float32Array(0);
  private nodeLeft = new Int32Array(0); // >= 0 for internal node, -1 for leaf
  private nodeRight = new Int32Array(0);
  private nodeParent = new Int32Array(0);
  private nodeFirstPrim = new Int32Array(0); // start index in `primitives` for leaf
  private nodePrimCount = new Int32Array(0); // > 0 for leaf, 0 for internal
  private primToLeafNode = new Int32Array(0);

  // Reusable iterative traversal stack (grows if ever needed, never recursive)
  private traversalStack = new Int32Array(128);

  private nodeCount = 0;
  private maxDepth = 0;
  private initialTotalSurfaceArea = 0;
  private currentTotalSurfaceArea = 0;
  private buildCount = 0;
  private lastBuildMs = 0;
  private refitCount = 0;
  private refitsSinceBuild = 0;
  private rebuildCount = 0;
  private queryCount = 0;
  private totalNodesVisited = 0;
  private totalLeavesTested = 0;
  private totalPrimitivesReturned = 0;

  constructor(config?: BvhConfig) {
    this.maxLeafSize = Math.max(1, Math.floor(config?.maxLeafSize ?? 4));
    this.rebuildSurfaceAreaRatio = Math.max(1.05, config?.rebuildSurfaceAreaRatio ?? 1.35);
    this.maxRefitsBeforeRebuild = Math.max(4, Math.floor(config?.maxRefitsBeforeRebuild ?? 64));
  }

  private nowMs(): number {
    return typeof performance !== 'undefined' ? performance.now() : Date.now();
  }

  /**
   * Deterministically builds the BVH from input primitives.
   */
  public build(inputs: readonly BvhPrimitiveInput<T>[], isRebuild = false): void {
    const t0 = this.nowMs();
    const valid: BvhPrimitiveInput<T>[] = [];
    const invalid: BvhPrimitiveInput<T>[] = [];

    for (let i = 0; i < inputs.length; i++) {
      const item = inputs[i];
      if (isValidAabb(item.bounds)) {
        valid.push(item);
      } else {
        invalid.push(item);
      }
    }

    // Stable deterministic baseline order by ID before building
    valid.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    invalid.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

    this.primitives = valid;
    this.invalidEntries = invalid;
    this.primIndexById.clear();

    const n = valid.length;
    if (n === 0) {
      this.allocateNodes(0);
      this.primToLeafNode = new Int32Array(0);
      this.nodeCount = 0;
      this.maxDepth = 0;
      this.initialTotalSurfaceArea = 0;
      this.currentTotalSurfaceArea = 0;
      this.buildCount += 1;
      if (isRebuild) this.rebuildCount += 1;
      this.refitsSinceBuild = 0;
      this.lastBuildMs = Number((this.nowMs() - t0).toFixed(3));
      return;
    }

    // Upper bound on nodes for a binary tree with n primitives is 2*n - 1
    const maxNodes = Math.max(1, 2 * n);
    this.allocateNodes(maxNodes);
    this.primToLeafNode = new Int32Array(n);
    this.nodeCount = 0;
    this.maxDepth = 0;

    // Iterative build queue (avoids JS call stack limits even for large trees)
    interface BuildTask {
      nodeIdx: number;
      start: number;
      end: number;
      depth: number;
      parentIdx: number;
    }

    const rootIdx = this.allocNode(-1);
    const stack: BuildTask[] = [{ nodeIdx: rootIdx, start: 0, end: n, depth: 1, parentIdx: -1 }];

    while (stack.length > 0) {
      const task = stack.pop()!;
      const { nodeIdx, start, end, depth } = task;
      if (depth > this.maxDepth) this.maxDepth = depth;

      let minX = Number.POSITIVE_INFINITY;
      let minY = Number.POSITIVE_INFINITY;
      let minZ = Number.POSITIVE_INFINITY;
      let maxX = Number.NEGATIVE_INFINITY;
      let maxY = Number.NEGATIVE_INFINITY;
      let maxZ = Number.NEGATIVE_INFINITY;

      let cMinX = Number.POSITIVE_INFINITY;
      let cMinY = Number.POSITIVE_INFINITY;
      let cMinZ = Number.POSITIVE_INFINITY;
      let cMaxX = Number.NEGATIVE_INFINITY;
      let cMaxY = Number.NEGATIVE_INFINITY;
      let cMaxZ = Number.NEGATIVE_INFINITY;

      for (let i = start; i < end; i++) {
        const b = this.primitives[i].bounds;
        if (b.minX < minX) minX = b.minX;
        if (b.minY < minY) minY = b.minY;
        if (b.minZ < minZ) minZ = b.minZ;
        if (b.maxX > maxX) maxX = b.maxX;
        if (b.maxY > maxY) maxY = b.maxY;
        if (b.maxZ > maxZ) maxZ = b.maxZ;

        const cx = (b.minX + b.maxX) * 0.5;
        const cy = (b.minY + b.maxY) * 0.5;
        const cz = (b.minZ + b.maxZ) * 0.5;
        if (cx < cMinX) cMinX = cx;
        if (cy < cMinY) cMinY = cy;
        if (cz < cMinZ) cMinZ = cz;
        if (cx > cMaxX) cMaxX = cx;
        if (cy > cMaxY) cMaxY = cy;
        if (cz > cMaxZ) cMaxZ = cz;
      }

      this.nodeMinX[nodeIdx] = minX;
      this.nodeMinY[nodeIdx] = minY;
      this.nodeMinZ[nodeIdx] = minZ;
      this.nodeMaxX[nodeIdx] = maxX;
      this.nodeMaxY[nodeIdx] = maxY;
      this.nodeMaxZ[nodeIdx] = maxZ;

      const count = end - start;
      if (count <= this.maxLeafSize) {
        this.nodeLeft[nodeIdx] = -1;
        this.nodeRight[nodeIdx] = -1;
        this.nodeFirstPrim[nodeIdx] = start;
        this.nodePrimCount[nodeIdx] = count;
        for (let i = start; i < end; i++) {
          this.primToLeafNode[i] = nodeIdx;
          this.primIndexById.set(this.primitives[i].id, i);
        }
        continue;
      }

      // Longest centroid extent axis
      const extX = cMaxX - cMinX;
      const extY = cMaxY - cMinY;
      const extZ = cMaxZ - cMinZ;
      const axis = extX >= extY && extX >= extZ ? 0 : extY >= extZ ? 1 : 2;
      const maxExtent = axis === 0 ? extX : axis === 1 ? extY : extZ;

      // Sort slice deterministically when centroids vary; median index split handles degenerate centroids cleanly
      if (maxExtent > 1e-6) {
        const slice = this.primitives.slice(start, end);
        slice.sort((a, b) => {
          const ca =
            axis === 0
              ? (a.bounds.minX + a.bounds.maxX) * 0.5
              : axis === 1
                ? (a.bounds.minY + a.bounds.maxY) * 0.5
                : (a.bounds.minZ + a.bounds.maxZ) * 0.5;
          const cb =
            axis === 0
              ? (b.bounds.minX + b.bounds.maxX) * 0.5
              : axis === 1
                ? (b.bounds.minY + b.bounds.maxY) * 0.5
                : (b.bounds.minZ + b.bounds.maxZ) * 0.5;
          if (ca !== cb) return ca - cb;
          return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
        });
        for (let i = 0; i < slice.length; i++) {
          this.primitives[start + i] = slice[i];
        }
      }

      const mid = start + (count >> 1);
      const leftIdx = this.allocNode(nodeIdx);
      const rightIdx = this.allocNode(nodeIdx);

      this.nodeLeft[nodeIdx] = leftIdx;
      this.nodeRight[nodeIdx] = rightIdx;
      this.nodeFirstPrim[nodeIdx] = -1;
      this.nodePrimCount[nodeIdx] = 0;

      // Push right then left so left is processed first deterministically
      stack.push({ nodeIdx: rightIdx, start: mid, end, depth: depth + 1, parentIdx: nodeIdx });
      stack.push({ nodeIdx: leftIdx, start, end: mid, depth: depth + 1, parentIdx: nodeIdx });
    }

    this.compactNodes(this.nodeCount);
    this.initialTotalSurfaceArea = this.computeTotalSurfaceArea();
    this.currentTotalSurfaceArea = this.initialTotalSurfaceArea;
    this.buildCount += 1;
    if (isRebuild) this.rebuildCount += 1;
    this.refitsSinceBuild = 0;
    this.lastBuildMs = Number((this.nowMs() - t0).toFixed(3));
  }

  /**
   * Updates a dynamic primitive's bounds and refits ancestor bounding boxes conservatively.
   * Returns whether the tree quality has degraded enough to warrant a full `rebuild()`.
   */
  public updatePrimitiveBounds(id: string, nextBounds: SpatialAabb): {
    updated: boolean;
    needsRebuild: boolean;
  } {
    const idx = this.primIndexById.get(id);
    if (idx === undefined) {
      return { updated: false, needsRebuild: false };
    }

    if (!isValidAabb(nextBounds)) {
      // Move to invalid list conservatively via rebuild
      const existing = this.primitives[idx];
      const all = [...this.primitives, ...this.invalidEntries];
      all[idx] = { ...existing, bounds: nextBounds };
      this.build(all, true);
      return { updated: true, needsRebuild: false };
    }

    const old = this.primitives[idx];
    this.primitives[idx] = { ...old, bounds: nextBounds };

    const leafIdx = this.primToLeafNode[idx];
    this.refitFromNode(leafIdx);
    this.refitCount += 1;
    this.refitsSinceBuild += 1;
    this.currentTotalSurfaceArea = this.computeTotalSurfaceArea();

    return {
      updated: true,
      needsRebuild: this.needsRebuild(),
    };
  }

  public needsRebuild(): boolean {
    if (this.nodeCount <= 1) return false;
    if (this.refitsSinceBuild >= this.maxRefitsBeforeRebuild) return true;
    if (this.initialTotalSurfaceArea > 1e-6) {
      const ratio = this.currentTotalSurfaceArea / this.initialTotalSurfaceArea;
      if (ratio >= this.rebuildSurfaceAreaRatio) return true;
    }
    return false;
  }

  public rebuild(): void {
    const all = [...this.primitives, ...this.invalidEntries];
    this.build(all, true);
  }

  public queryAabb(query: SpatialAabb): BvhPrimitiveInput<T>[] {
    this.queryCount += 1;
    const out: BvhPrimitiveInput<T>[] = [];

    if (!isValidAabb(query)) {
      out.push(...this.primitives, ...this.invalidEntries);
      this.totalPrimitivesReturned += out.length;
      return out;
    }

    if (this.nodeCount > 0) {
      let sp = 0;
      this.traversalStack[sp++] = 0;

      while (sp > 0) {
        const nodeIdx = this.traversalStack[--sp];
        this.totalNodesVisited += 1;

        if (
          this.nodeMaxX[nodeIdx] < query.minX ||
          this.nodeMinX[nodeIdx] > query.maxX ||
          this.nodeMaxY[nodeIdx] < query.minY ||
          this.nodeMinY[nodeIdx] > query.maxY ||
          this.nodeMaxZ[nodeIdx] < query.minZ ||
          this.nodeMinZ[nodeIdx] > query.maxZ
        ) {
          continue;
        }

        const primCount = this.nodePrimCount[nodeIdx];
        if (primCount > 0) {
          this.totalLeavesTested += 1;
          const first = this.nodeFirstPrim[nodeIdx];
          for (let i = first; i < first + primCount; i++) {
            const p = this.primitives[i];
            if (aabbIntersectsAabb(p.bounds, query)) {
              out.push(p);
            }
          }
        } else {
          this.ensureStackCapacity(sp + 2);
          const right = this.nodeRight[nodeIdx];
          const left = this.nodeLeft[nodeIdx];
          if (right >= 0) this.traversalStack[sp++] = right;
          if (left >= 0) this.traversalStack[sp++] = left;
        }
      }
    }

    // Conservatively include all invalid-bound primitives
    for (let i = 0; i < this.invalidEntries.length; i++) {
      out.push(this.invalidEntries[i]);
    }

    this.totalPrimitivesReturned += out.length;
    return out;
  }

  public queryFrustum(planes: readonly FrustumPlaneLike[], margin = 0): BvhPrimitiveInput<T>[] {
    this.queryCount += 1;
    const out: BvhPrimitiveInput<T>[] = [];

    if (this.nodeCount > 0) {
      let sp = 0;
      this.traversalStack[sp++] = 0;

      while (sp > 0) {
        const nodeIdx = this.traversalStack[--sp];
        this.totalNodesVisited += 1;

        if (!this.nodeIntersectsFrustum(nodeIdx, planes, margin)) {
          continue;
        }

        const primCount = this.nodePrimCount[nodeIdx];
        if (primCount > 0) {
          this.totalLeavesTested += 1;
          const first = this.nodeFirstPrim[nodeIdx];
          for (let i = first; i < first + primCount; i++) {
            const p = this.primitives[i];
            if (aabbIntersectsFrustum(p.bounds, planes, margin)) {
              out.push(p);
            }
          }
        } else {
          this.ensureStackCapacity(sp + 2);
          const right = this.nodeRight[nodeIdx];
          const left = this.nodeLeft[nodeIdx];
          if (right >= 0) this.traversalStack[sp++] = right;
          if (left >= 0) this.traversalStack[sp++] = left;
        }
      }
    }

    for (let i = 0; i < this.invalidEntries.length; i++) {
      out.push(this.invalidEntries[i]);
    }

    this.totalPrimitivesReturned += out.length;
    return out;
  }

  public queryRay(
    ox: number,
    oy: number,
    oz: number,
    dx: number,
    dy: number,
    dz: number,
    maxDist = Number.POSITIVE_INFINITY,
  ): BvhPrimitiveInput<T>[] {
    this.queryCount += 1;
    const out: BvhPrimitiveInput<T>[] = [];
    const invDx = dx === 0 ? Number.POSITIVE_INFINITY : 1 / dx;
    const invDy = dy === 0 ? Number.POSITIVE_INFINITY : 1 / dy;
    const invDz = dz === 0 ? Number.POSITIVE_INFINITY : 1 / dz;

    if (this.nodeCount > 0) {
      let sp = 0;
      this.traversalStack[sp++] = 0;

      while (sp > 0) {
        const nodeIdx = this.traversalStack[--sp];
        this.totalNodesVisited += 1;

        if (
          !rayIntersectsAabb(
            ox,
            oy,
            oz,
            invDx,
            invDy,
            invDz,
            maxDist,
            this.nodeMinX[nodeIdx],
            this.nodeMinY[nodeIdx],
            this.nodeMinZ[nodeIdx],
            this.nodeMaxX[nodeIdx],
            this.nodeMaxY[nodeIdx],
            this.nodeMaxZ[nodeIdx],
          )
        ) {
          continue;
        }

        const primCount = this.nodePrimCount[nodeIdx];
        if (primCount > 0) {
          this.totalLeavesTested += 1;
          const first = this.nodeFirstPrim[nodeIdx];
          for (let i = first; i < first + primCount; i++) {
            const p = this.primitives[i];
            if (
              rayIntersectsAabb(
                ox,
                oy,
                oz,
                invDx,
                invDy,
                invDz,
                maxDist,
                p.bounds.minX,
                p.bounds.minY,
                p.bounds.minZ,
                p.bounds.maxX,
                p.bounds.maxY,
                p.bounds.maxZ,
              )
            ) {
              out.push(p);
            }
          }
        } else {
          this.ensureStackCapacity(sp + 2);
          const right = this.nodeRight[nodeIdx];
          const left = this.nodeLeft[nodeIdx];
          if (right >= 0) this.traversalStack[sp++] = right;
          if (left >= 0) this.traversalStack[sp++] = left;
        }
      }
    }

    for (let i = 0; i < this.invalidEntries.length; i++) {
      out.push(this.invalidEntries[i]);
    }

    this.totalPrimitivesReturned += out.length;
    return out;
  }

  public getRootBounds(): SpatialAabb | null {
    if (this.nodeCount === 0) return null;
    return {
      minX: this.nodeMinX[0],
      minY: this.nodeMinY[0],
      minZ: this.nodeMinZ[0],
      maxX: this.nodeMaxX[0],
      maxY: this.nodeMaxY[0],
      maxZ: this.nodeMaxZ[0],
    };
  }

  /**
   * Verifies structural invariant: every parent node strictly encloses both children
   * and every leaf encloses all its primitives.
   */
  public verifyTreeInvariants(): { valid: boolean; error: string | null } {
    for (let i = 0; i < this.nodeCount; i++) {
      const primCount = this.nodePrimCount[i];
      if (primCount > 0) {
        const first = this.nodeFirstPrim[i];
        for (let p = first; p < first + primCount; p++) {
          const b = this.primitives[p].bounds;
          if (
            b.minX < this.nodeMinX[i] - 1e-4 ||
            b.minY < this.nodeMinY[i] - 1e-4 ||
            b.minZ < this.nodeMinZ[i] - 1e-4 ||
            b.maxX > this.nodeMaxX[i] + 1e-4 ||
            b.maxY > this.nodeMaxY[i] + 1e-4 ||
            b.maxZ > this.nodeMaxZ[i] + 1e-4
          ) {
            return { valid: false, error: `Leaf ${i} does not enclose primitive ${this.primitives[p].id}` };
          }
        }
      } else {
        const left = this.nodeLeft[i];
        const right = this.nodeRight[i];
        for (const c of [left, right]) {
          if (c < 0 || c >= this.nodeCount) {
            return { valid: false, error: `Internal node ${i} has invalid child ${c}` };
          }
          if (
            this.nodeMinX[c] < this.nodeMinX[i] - 1e-4 ||
            this.nodeMinY[c] < this.nodeMinY[i] - 1e-4 ||
            this.nodeMinZ[c] < this.nodeMinZ[i] - 1e-4 ||
            this.nodeMaxX[c] > this.nodeMaxX[i] + 1e-4 ||
            this.nodeMaxY[c] > this.nodeMaxY[i] + 1e-4 ||
            this.nodeMaxZ[c] > this.nodeMaxZ[i] + 1e-4
          ) {
            return { valid: false, error: `Parent node ${i} does not enclose child ${c}` };
          }
        }
      }
    }
    return { valid: true, error: null };
  }

  public estimateMemoryBytes(): number {
    return (
      this.nodeMinX.byteLength * 6 +
      this.nodeLeft.byteLength * 5 +
      this.primToLeafNode.byteLength +
      this.traversalStack.byteLength +
      (this.primitives.length + this.invalidEntries.length) * 96
    );
  }

  public getDiagnostics(): BvhTreeDiagnostics {
    const saRatio =
      this.initialTotalSurfaceArea > 1e-6
        ? Number((this.currentTotalSurfaceArea / this.initialTotalSurfaceArea).toFixed(3))
        : 1;
    return {
      primitiveCount: this.primitives.length + this.invalidEntries.length,
      validPrimitiveCount: this.primitives.length,
      invalidBoundCount: this.invalidEntries.length,
      nodeCount: this.nodeCount,
      maxDepth: this.maxDepth,
      buildCount: this.buildCount,
      lastBuildMs: this.lastBuildMs,
      refitCount: this.refitCount,
      rebuildCount: this.rebuildCount,
      surfaceAreaRatio: saRatio,
      queryCount: this.queryCount,
      totalNodesVisited: this.totalNodesVisited,
      totalLeavesTested: this.totalLeavesTested,
      totalPrimitivesReturned: this.totalPrimitivesReturned,
      estimatedBytes: this.estimateMemoryBytes(),
    };
  }

  public dispose(): void {
    this.primitives = [];
    this.invalidEntries = [];
    this.primIndexById.clear();
    this.allocateNodes(0);
    this.primToLeafNode = new Int32Array(0);
    this.nodeCount = 0;
    this.maxDepth = 0;
  }

  private allocNode(parentIdx: number): number {
    const idx = this.nodeCount++;
    this.nodeParent[idx] = parentIdx;
    this.nodeLeft[idx] = -1;
    this.nodeRight[idx] = -1;
    this.nodeFirstPrim[idx] = -1;
    this.nodePrimCount[idx] = 0;
    return idx;
  }

  private allocateNodes(capacity: number): void {
    this.nodeMinX = new Float32Array(capacity);
    this.nodeMinY = new Float32Array(capacity);
    this.nodeMinZ = new Float32Array(capacity);
    this.nodeMaxX = new Float32Array(capacity);
    this.nodeMaxY = new Float32Array(capacity);
    this.nodeMaxZ = new Float32Array(capacity);
    this.nodeLeft = new Int32Array(capacity);
    this.nodeRight = new Int32Array(capacity);
    this.nodeParent = new Int32Array(capacity);
    this.nodeFirstPrim = new Int32Array(capacity);
    this.nodePrimCount = new Int32Array(capacity);
  }

  private compactNodes(used: number): void {
    if (used === this.nodeMinX.length) return;
    this.nodeMinX = this.nodeMinX.slice(0, used);
    this.nodeMinY = this.nodeMinY.slice(0, used);
    this.nodeMinZ = this.nodeMinZ.slice(0, used);
    this.nodeMaxX = this.nodeMaxX.slice(0, used);
    this.nodeMaxY = this.nodeMaxY.slice(0, used);
    this.nodeMaxZ = this.nodeMaxZ.slice(0, used);
    this.nodeLeft = this.nodeLeft.slice(0, used);
    this.nodeRight = this.nodeRight.slice(0, used);
    this.nodeParent = this.nodeParent.slice(0, used);
    this.nodeFirstPrim = this.nodeFirstPrim.slice(0, used);
    this.nodePrimCount = this.nodePrimCount.slice(0, used);
  }

  private ensureStackCapacity(needed: number): void {
    if (needed <= this.traversalStack.length) return;
    const next = new Int32Array(Math.max(needed, this.traversalStack.length * 2));
    next.set(this.traversalStack);
    this.traversalStack = next;
  }

  private nodeIntersectsFrustum(
    nodeIdx: number,
    planes: readonly FrustumPlaneLike[],
    margin: number,
  ): boolean {
    const minX = this.nodeMinX[nodeIdx];
    const minY = this.nodeMinY[nodeIdx];
    const minZ = this.nodeMinZ[nodeIdx];
    const maxX = this.nodeMaxX[nodeIdx];
    const maxY = this.nodeMaxY[nodeIdx];
    const maxZ = this.nodeMaxZ[nodeIdx];
    for (let i = 0; i < planes.length; i++) {
      const p = planes[i];
      const px = p.nx >= 0 ? maxX : minX;
      const py = p.ny >= 0 ? maxY : minY;
      const pz = p.nz >= 0 ? maxZ : minZ;
      if (p.nx * px + p.ny * py + p.nz * pz + p.d < -margin) {
        return false;
      }
    }
    return true;
  }

  private refitFromNode(leafIdx: number): void {
    // Recompute leaf node bounds
    const first = this.nodeFirstPrim[leafIdx];
    const count = this.nodePrimCount[leafIdx];
    let minX = Number.POSITIVE_INFINITY;
    let minY = Number.POSITIVE_INFINITY;
    let minZ = Number.POSITIVE_INFINITY;
    let maxX = Number.NEGATIVE_INFINITY;
    let maxY = Number.NEGATIVE_INFINITY;
    let maxZ = Number.NEGATIVE_INFINITY;
    for (let i = first; i < first + count; i++) {
      const b = this.primitives[i].bounds;
      if (b.minX < minX) minX = b.minX;
      if (b.minY < minY) minY = b.minY;
      if (b.minZ < minZ) minZ = b.minZ;
      if (b.maxX > maxX) maxX = b.maxX;
      if (b.maxY > maxY) maxY = b.maxY;
      if (b.maxZ > maxZ) maxZ = b.maxZ;
    }
    this.nodeMinX[leafIdx] = minX;
    this.nodeMinY[leafIdx] = minY;
    this.nodeMinZ[leafIdx] = minZ;
    this.nodeMaxX[leafIdx] = maxX;
    this.nodeMaxY[leafIdx] = maxY;
    this.nodeMaxZ[leafIdx] = maxZ;

    // Walk up ancestors
    let curr = this.nodeParent[leafIdx];
    while (curr >= 0) {
      const l = this.nodeLeft[curr];
      const r = this.nodeRight[curr];
      this.nodeMinX[curr] = Math.min(this.nodeMinX[l], this.nodeMinX[r]);
      this.nodeMinY[curr] = Math.min(this.nodeMinY[l], this.nodeMinY[r]);
      this.nodeMinZ[curr] = Math.min(this.nodeMinZ[l], this.nodeMinZ[r]);
      this.nodeMaxX[curr] = Math.max(this.nodeMaxX[l], this.nodeMaxX[r]);
      this.nodeMaxY[curr] = Math.max(this.nodeMaxY[l], this.nodeMaxY[r]);
      this.nodeMaxZ[curr] = Math.max(this.nodeMaxZ[l], this.nodeMaxZ[r]);
      curr = this.nodeParent[curr];
    }
  }

  private computeTotalSurfaceArea(): number {
    let sum = 0;
    for (let i = 0; i < this.nodeCount; i++) {
      sum += aabbSurfaceArea(
        this.nodeMinX[i],
        this.nodeMinY[i],
        this.nodeMinZ[i],
        this.nodeMaxX[i],
        this.nodeMaxY[i],
        this.nodeMaxZ[i],
      );
    }
    return sum;
  }
}

/**
 * Chunk-Local BVH Registry (FRE-12).
 *
 * Manages per-chunk static BVHs with generation tokens so stale/cancelled async builds
 * are never published, disposes cleanly on chunk unload or map transition, and accounts
 * flat-array memory in `MemoryReservationLedger`.
 */
export class ChunkBvhRegistry<T = unknown> {
  private readonly trees = new Map<string, { mapId: string; tree: FlatBvhIndex<T>; generation: number }>();
  private readonly ledger: MemoryReservationLedger | null;
  private readonly ledgerKey: string;
  private readonly bvhConfig: BvhConfig;

  private generation = 1;
  private staleBuildsRejected = 0;

  constructor(options?: {
    ledger?: MemoryReservationLedger | null;
    ledgerKey?: string;
    bvhConfig?: BvhConfig;
  }) {
    this.ledger = options?.ledger ?? null;
    this.ledgerKey = options?.ledgerKey ?? 'fre12:chunk_bvh_registry';
    this.bvhConfig = options?.bvhConfig ?? {};
  }

  public advanceGeneration(): number {
    this.generation += 1;
    return this.generation;
  }

  public getGeneration(): number {
    return this.generation;
  }

  /**
   * Builds and atomically publishes a static chunk BVH if `buildGeneration` matches active generation.
   * Rejects stale/cancelled builds without leaving partial trees behind.
   */
  public publishChunkBvh(
    chunkId: string,
    mapId: string,
    primitives: readonly BvhPrimitiveInput<T>[],
    buildGeneration = this.generation,
    signal?: AbortSignal,
  ): { published: boolean; reason?: 'cancelled' | 'stale_generation' } {
    if (signal?.aborted) {
      this.staleBuildsRejected += 1;
      return { published: false, reason: 'cancelled' };
    }
    if (buildGeneration !== this.generation) {
      this.staleBuildsRejected += 1;
      return { published: false, reason: 'stale_generation' };
    }

    const staged = new FlatBvhIndex<T>(this.bvhConfig);
    staged.build(primitives, false);

    if (signal?.aborted) {
      staged.dispose();
      this.staleBuildsRejected += 1;
      return { published: false, reason: 'cancelled' };
    }
    if (buildGeneration !== this.generation) {
      staged.dispose();
      this.staleBuildsRejected += 1;
      return { published: false, reason: 'stale_generation' };
    }

    const existing = this.trees.get(chunkId);
    if (existing) {
      existing.tree.dispose();
    }
    this.trees.set(chunkId, { mapId, tree: staged, generation: buildGeneration });
    this.syncLedgerMemory();
    return { published: true };
  }

  public removeChunk(chunkId: string): boolean {
    const rec = this.trees.get(chunkId);
    if (!rec) return false;
    rec.tree.dispose();
    this.trees.delete(chunkId);
    this.syncLedgerMemory();
    return true;
  }

  public clearMap(mapId: string): number {
    let removed = 0;
    for (const [chunkId, rec] of Array.from(this.trees.entries())) {
      if (rec.mapId === mapId) {
        rec.tree.dispose();
        this.trees.delete(chunkId);
        removed += 1;
      }
    }
    if (removed > 0) this.syncLedgerMemory();
    return removed;
  }

  public clear(): void {
    for (const rec of this.trees.values()) {
      rec.tree.dispose();
    }
    this.trees.clear();
    if (this.ledger) {
      this.ledger.releaseResident(this.ledgerKey);
    }
  }

  public getChunkTree(chunkId: string): FlatBvhIndex<T> | undefined {
    return this.trees.get(chunkId)?.tree;
  }

  public queryFrustumAcrossMap(
    mapId: string,
    planes: readonly FrustumPlaneLike[],
    margin = 0,
  ): BvhPrimitiveInput<T>[] {
    const results: BvhPrimitiveInput<T>[] = [];
    for (const rec of this.trees.values()) {
      if (rec.mapId !== mapId) continue;
      const hits = rec.tree.queryFrustum(planes, margin);
      for (let i = 0; i < hits.length; i++) {
        results.push(hits[i]);
      }
    }
    return results;
  }

  public queryAabbAcrossMap(mapId: string, query: SpatialAabb): BvhPrimitiveInput<T>[] {
    const results: BvhPrimitiveInput<T>[] = [];
    for (const rec of this.trees.values()) {
      if (rec.mapId !== mapId) continue;
      const hits = rec.tree.queryAabb(query);
      for (let i = 0; i < hits.length; i++) {
        results.push(hits[i]);
      }
    }
    return results;
  }

  public getDiagnostics(): ChunkBvhRegistryDiagnostics {
    let totalPrimitives = 0;
    let totalNodes = 0;
    let totalInvalidBounds = 0;
    let totalBuilds = 0;
    let totalRefits = 0;
    let totalRebuilds = 0;
    let totalQueries = 0;
    let totalNodesVisited = 0;
    let totalEstimatedBytes = 0;

    for (const rec of this.trees.values()) {
      const d = rec.tree.getDiagnostics();
      totalPrimitives += d.primitiveCount;
      totalNodes += d.nodeCount;
      totalInvalidBounds += d.invalidBoundCount;
      totalBuilds += d.buildCount;
      totalRefits += d.refitCount;
      totalRebuilds += d.rebuildCount;
      totalQueries += d.queryCount;
      totalNodesVisited += d.totalNodesVisited;
      totalEstimatedBytes += d.estimatedBytes;
    }

    return {
      activeTreeCount: this.trees.size,
      totalPrimitives,
      totalNodes,
      totalInvalidBounds,
      totalBuilds,
      totalRefits,
      totalRebuilds,
      totalQueries,
      totalNodesVisited,
      totalEstimatedBytes,
      generation: this.generation,
      staleBuildsRejected: this.staleBuildsRejected,
    };
  }

  private syncLedgerMemory(): void {
    if (!this.ledger) return;
    let bytes = 0;
    for (const rec of this.trees.values()) {
      bytes += rec.tree.estimateMemoryBytes();
    }
    if (bytes <= 0) {
      this.ledger.releaseResident(this.ledgerKey);
    } else {
      this.ledger.recordResidentEntry(this.ledgerKey, { cpu: bytes, gpu: 0 });
    }
  }
}
