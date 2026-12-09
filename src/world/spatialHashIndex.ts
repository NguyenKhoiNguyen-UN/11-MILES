import type { MemoryReservationLedger } from '../assets/memoryBudget';

export interface SpatialAabb {
  readonly minX: number;
  readonly minY: number;
  readonly minZ: number;
  readonly maxX: number;
  readonly maxY: number;
  readonly maxZ: number;
}

export interface SpatialHashEntry<T = unknown> {
  readonly id: string;
  readonly mapId: string;
  readonly ownerCellId: string;
  readonly bounds: SpatialAabb;
  readonly isStatic: boolean;
  readonly payload: T;
}

export interface SpatialHashConfig {
  /** Cell edge length in meters (global world space). Default: 32m. */
  readonly cellSize?: number;
  /** Maximum grid cells a single object may span before routing to overflow list. Default: 64. */
  readonly maxCellsPerEntry?: number;
  /** Optional memory reservation ledger for accounting index structures. */
  readonly ledger?: MemoryReservationLedger | null;
  /** Ledger key when accounting memory. */
  readonly ledgerKey?: string;
}

export interface SpatialHashDiagnostics {
  readonly cellSize: number;
  readonly maxCellsPerEntry: number;
  readonly entryCount: number;
  readonly activeCellCount: number;
  readonly overflowCount: number;
  readonly totalCellReferences: number;
  readonly maxBucketOccupancy: number;
  readonly averageBucketOccupancy: number;
  readonly queryCount: number;
  readonly totalCandidatesVisited: number;
  readonly totalUniqueReturned: number;
  readonly estimatedBytes: number;
  readonly revision: number;
}

export interface FrustumPlaneLike {
  readonly nx: number;
  readonly ny: number;
  readonly nz: number;
  readonly d: number;
}

interface InternalEntry<T> {
  entry: SpatialHashEntry<T>;
  cellKeys: string[];
  inOverflow: boolean;
  lastVisitStamp: number;
}

export function isValidAabb(aabb: SpatialAabb): boolean {
  return (
    Number.isFinite(aabb.minX) &&
    Number.isFinite(aabb.minY) &&
    Number.isFinite(aabb.minZ) &&
    Number.isFinite(aabb.maxX) &&
    Number.isFinite(aabb.maxY) &&
    Number.isFinite(aabb.maxZ) &&
    aabb.minX <= aabb.maxX &&
    aabb.minY <= aabb.maxY &&
    aabb.minZ <= aabb.maxZ
  );
}

export function aabbIntersectsAabb(a: SpatialAabb, b: SpatialAabb): boolean {
  return (
    a.minX <= b.maxX &&
    a.maxX >= b.minX &&
    a.minY <= b.maxY &&
    a.maxY >= b.minY &&
    a.minZ <= b.maxZ &&
    a.maxZ >= b.minZ
  );
}

export function aabbIntersectsSphere(
  a: SpatialAabb,
  cx: number,
  cy: number,
  cz: number,
  radius: number,
): boolean {
  const dx = cx < a.minX ? a.minX - cx : cx > a.maxX ? cx - a.maxX : 0;
  const dy = cy < a.minY ? a.minY - cy : cy > a.maxY ? cy - a.maxY : 0;
  const dz = cz < a.minZ ? a.minZ - cz : cz > a.maxZ ? cz - a.maxZ : 0;
  return dx * dx + dy * dy + dz * dz <= radius * radius;
}

export function aabbIntersectsFrustum(
  a: SpatialAabb,
  planes: readonly FrustumPlaneLike[],
  margin = 0,
): boolean {
  for (let i = 0; i < planes.length; i++) {
    const p = planes[i];
    const px = p.nx >= 0 ? a.maxX : a.minX;
    const py = p.ny >= 0 ? a.maxY : a.minY;
    const pz = p.nz >= 0 ? a.maxZ : a.minZ;
    if (p.nx * px + p.ny * py + p.nz * pz + p.d < -margin) {
      return false;
    }
  }
  return true;
}

/**
 * Deterministic Global-Coordinate Spatial Hash Index (FRE-11).
 *
 * - Operates in canonical global world coordinates, making it strictly invariant under
 *   world-origin rebasing.
 * - Uses `Math.floor(coord / cellSize)` so negative coordinates never collide symmetrically
 *   with positive coordinates around zero.
 * - Supports multi-cell insertion for objects straddling boundaries, plus a deterministic
 *   overflow list for oversized or invalid-bound objects so no query ever silently misses them.
 * - Deduplicates multi-cell query hits via monotonic visit stamps (zero per-query Set churn).
 * - Enforces map-ID namespace isolation and exact owner-cell (`chunkId`) cleanup.
 */
export class SpatialHashIndex<T = unknown> {
  public readonly cellSize: number;
  public readonly maxCellsPerEntry: number;

  private readonly buckets = new Map<string, Set<InternalEntry<T>>>();
  private readonly entries = new Map<string, InternalEntry<T>>();
  private readonly overflow = new Set<InternalEntry<T>>();
  private readonly byOwnerCell = new Map<string, Set<string>>();
  private readonly byMap = new Map<string, Set<string>>();

  private readonly ledger: MemoryReservationLedger | null;
  private readonly ledgerKey: string;

  private visitStamp = 1;
  private revision = 1;
  private totalCellReferences = 0;

  // Diagnostics counters
  private queryCount = 0;
  private totalCandidatesVisited = 0;
  private totalUniqueReturned = 0;

  constructor(config?: SpatialHashConfig) {
    this.cellSize = Math.max(0.5, config?.cellSize ?? 32);
    this.maxCellsPerEntry = Math.max(1, Math.floor(config?.maxCellsPerEntry ?? 64));
    this.ledger = config?.ledger ?? null;
    this.ledgerKey = config?.ledgerKey ?? 'fre11:spatial_hash_index';
  }

  public getRevision(): number {
    return this.revision;
  }

  public cellCoord(worldCoord: number): number {
    return Math.floor(worldCoord / this.cellSize);
  }

  public makeBucketKey(mapId: string, cx: number, cy: number, cz: number): string {
    return `${mapId}:${cx},${cy},${cz}`;
  }

  public insert(entry: SpatialHashEntry<T>): void {
    if (this.entries.has(entry.id)) {
      this.update(entry);
      return;
    }

    const internal: InternalEntry<T> = {
      entry,
      cellKeys: [],
      inOverflow: false,
      lastVisitStamp: 0,
    };

    this.entries.set(entry.id, internal);
    this.trackOwnership(entry);
    this.placeIntoBuckets(internal);
    this.revision += 1;
    this.syncLedgerMemory();
  }

  public update(entry: SpatialHashEntry<T>): void {
    const existing = this.entries.get(entry.id);
    if (!existing) {
      this.insert(entry);
      return;
    }

    const prevOwner = existing.entry.ownerCellId;
    const prevMap = existing.entry.mapId;

    this.removeFromBuckets(existing);
    if (prevOwner !== entry.ownerCellId || prevMap !== entry.mapId) {
      this.untrackOwnership(existing.entry);
      this.trackOwnership(entry);
    }

    existing.entry = entry;
    this.placeIntoBuckets(existing);
    this.revision += 1;
    this.syncLedgerMemory();
  }

  public remove(id: string): boolean {
    const existing = this.entries.get(id);
    if (!existing) return false;

    this.removeFromBuckets(existing);
    this.untrackOwnership(existing.entry);
    this.entries.delete(id);
    this.revision += 1;
    this.syncLedgerMemory();
    return true;
  }

  public removeByOwnerCell(ownerCellId: string): number {
    const ids = this.byOwnerCell.get(ownerCellId);
    if (!ids || ids.size === 0) return 0;

    let removed = 0;
    for (const id of Array.from(ids)) {
      if (this.remove(id)) removed += 1;
    }
    this.byOwnerCell.delete(ownerCellId);
    return removed;
  }

  public clearMap(mapId: string): number {
    const ids = this.byMap.get(mapId);
    if (!ids || ids.size === 0) return 0;

    let removed = 0;
    for (const id of Array.from(ids)) {
      if (this.remove(id)) removed += 1;
    }
    this.byMap.delete(mapId);
    return removed;
  }

  public clear(): void {
    this.buckets.clear();
    this.entries.clear();
    this.overflow.clear();
    this.byOwnerCell.clear();
    this.byMap.clear();
    this.totalCellReferences = 0;
    this.revision += 1;
    if (this.ledger) {
      this.ledger.releaseResident(this.ledgerKey);
    }
  }

  public has(id: string): boolean {
    return this.entries.has(id);
  }

  public get(id: string): SpatialHashEntry<T> | undefined {
    return this.entries.get(id)?.entry;
  }

  public size(): number {
    return this.entries.size;
  }

  /**
   * Queries all entries intersecting the given global-space AABB within `mapId`.
   * Overflow/invalid-bound entries in `mapId` are always checked conservatively.
   */
  public queryAabb(mapId: string, aabb: SpatialAabb): SpatialHashEntry<T>[] {
    this.queryCount += 1;
    const stamp = this.nextVisitStamp();
    const results: SpatialHashEntry<T>[] = [];

    if (!isValidAabb(aabb)) {
      // Conservative fallback: return all entries in mapId
      for (const internal of this.entries.values()) {
        if (internal.entry.mapId !== mapId) continue;
        this.totalCandidatesVisited += 1;
        results.push(internal.entry);
      }
      this.totalUniqueReturned += results.length;
      return results;
    }

    const minCx = this.cellCoord(aabb.minX);
    const maxCx = this.cellCoord(aabb.maxX);
    const minCy = this.cellCoord(aabb.minY);
    const maxCy = this.cellCoord(aabb.maxY);
    const minCz = this.cellCoord(aabb.minZ);
    const maxCz = this.cellCoord(aabb.maxZ);

    const spanX = maxCx - minCx + 1;
    const spanY = maxCy - minCy + 1;
    const spanZ = maxCz - minCz + 1;
    const cellVolume = spanX * spanY * spanZ;

    // If query spans more cells than active buckets, iterate active buckets directly for bounded CPU
    if (cellVolume > Math.max(256, this.buckets.size * 2)) {
      for (const internal of this.entries.values()) {
        if (internal.entry.mapId !== mapId) continue;
        this.totalCandidatesVisited += 1;
        if (!isValidAabb(internal.entry.bounds) || aabbIntersectsAabb(internal.entry.bounds, aabb)) {
          results.push(internal.entry);
        }
      }
      this.totalUniqueReturned += results.length;
      return results;
    }

    for (let cx = minCx; cx <= maxCx; cx++) {
      for (let cy = minCy; cy <= maxCy; cy++) {
        for (let cz = minCz; cz <= maxCz; cz++) {
          const bucket = this.buckets.get(this.makeBucketKey(mapId, cx, cy, cz));
          if (!bucket) continue;
          for (const internal of bucket) {
            this.totalCandidatesVisited += 1;
            if (internal.lastVisitStamp === stamp) continue;
            internal.lastVisitStamp = stamp;
            if (aabbIntersectsAabb(internal.entry.bounds, aabb)) {
              results.push(internal.entry);
            }
          }
        }
      }
    }

    // Check overflow entries (oversized or invalid bounds)
    for (const internal of this.overflow) {
      if (internal.entry.mapId !== mapId) continue;
      this.totalCandidatesVisited += 1;
      if (internal.lastVisitStamp === stamp) continue;
      internal.lastVisitStamp = stamp;
      if (!isValidAabb(internal.entry.bounds) || aabbIntersectsAabb(internal.entry.bounds, aabb)) {
        results.push(internal.entry);
      }
    }

    this.totalUniqueReturned += results.length;
    return results;
  }

  public queryRadius(
    mapId: string,
    cx: number,
    cy: number,
    cz: number,
    radius: number,
  ): SpatialHashEntry<T>[] {
    const r = Math.max(0, radius);
    const candidates = this.queryAabb(mapId, {
      minX: cx - r,
      minY: cy - r,
      minZ: cz - r,
      maxX: cx + r,
      maxY: cy + r,
      maxZ: cz + r,
    });
    const out: SpatialHashEntry<T>[] = [];
    for (const c of candidates) {
      if (!isValidAabb(c.bounds) || aabbIntersectsSphere(c.bounds, cx, cy, cz, r)) {
        out.push(c);
      }
    }
    return out;
  }

  /**
   * Queries entries inside a frustum bounded by `frustumAabb` in global coordinates.
   */
  public queryFrustum(
    mapId: string,
    planes: readonly FrustumPlaneLike[],
    frustumAabb: SpatialAabb,
    margin = 0,
  ): SpatialHashEntry<T>[] {
    const broad = this.queryAabb(mapId, frustumAabb);
    const out: SpatialHashEntry<T>[] = [];
    for (const entry of broad) {
      if (!isValidAabb(entry.bounds) || aabbIntersectsFrustum(entry.bounds, planes, margin)) {
        out.push(entry);
      }
    }
    return out;
  }

  public getDiagnostics(): SpatialHashDiagnostics {
    let maxBucketOccupancy = 0;
    for (const bucket of this.buckets.values()) {
      if (bucket.size > maxBucketOccupancy) {
        maxBucketOccupancy = bucket.size;
      }
    }
    const activeCellCount = this.buckets.size;
    const averageBucketOccupancy =
      activeCellCount > 0 ? Number((this.totalCellReferences / activeCellCount).toFixed(2)) : 0;

    return {
      cellSize: this.cellSize,
      maxCellsPerEntry: this.maxCellsPerEntry,
      entryCount: this.entries.size,
      activeCellCount,
      overflowCount: this.overflow.size,
      totalCellReferences: this.totalCellReferences,
      maxBucketOccupancy,
      averageBucketOccupancy,
      queryCount: this.queryCount,
      totalCandidatesVisited: this.totalCandidatesVisited,
      totalUniqueReturned: this.totalUniqueReturned,
      estimatedBytes: this.estimateMemoryBytes(),
      revision: this.revision,
    };
  }

  private estimateMemoryBytes(): number {
    // Conservative JS Map/Set + entry descriptor overhead estimate
    return (
      this.entries.size * 160 +
      this.buckets.size * 96 +
      this.totalCellReferences * 32 +
      this.overflow.size * 48
    );
  }

  private syncLedgerMemory(): void {
    if (!this.ledger) return;
    const bytes = this.estimateMemoryBytes();
    if (bytes <= 0) {
      this.ledger.releaseResident(this.ledgerKey);
    } else {
      this.ledger.recordResidentEntry(this.ledgerKey, { cpu: bytes, gpu: 0 });
    }
  }

  private nextVisitStamp(): number {
    this.visitStamp += 1;
    if (this.visitStamp >= 0x7fffffff) {
      this.visitStamp = 1;
      for (const internal of this.entries.values()) {
        internal.lastVisitStamp = 0;
      }
    }
    return this.visitStamp;
  }

  private trackOwnership(entry: SpatialHashEntry<T>): void {
    let cellSet = this.byOwnerCell.get(entry.ownerCellId);
    if (!cellSet) {
      cellSet = new Set<string>();
      this.byOwnerCell.set(entry.ownerCellId, cellSet);
    }
    cellSet.add(entry.id);

    let mapSet = this.byMap.get(entry.mapId);
    if (!mapSet) {
      mapSet = new Set<string>();
      this.byMap.set(entry.mapId, mapSet);
    }
    mapSet.add(entry.id);
  }

  private untrackOwnership(entry: SpatialHashEntry<T>): void {
    const cellSet = this.byOwnerCell.get(entry.ownerCellId);
    if (cellSet) {
      cellSet.delete(entry.id);
      if (cellSet.size === 0) this.byOwnerCell.delete(entry.ownerCellId);
    }
    const mapSet = this.byMap.get(entry.mapId);
    if (mapSet) {
      mapSet.delete(entry.id);
      if (mapSet.size === 0) this.byMap.delete(entry.mapId);
    }
  }

  private placeIntoBuckets(internal: InternalEntry<T>): void {
    const { bounds, mapId } = internal.entry;
    if (!isValidAabb(bounds)) {
      internal.inOverflow = true;
      this.overflow.add(internal);
      return;
    }

    const minCx = this.cellCoord(bounds.minX);
    const maxCx = this.cellCoord(bounds.maxX);
    const minCy = this.cellCoord(bounds.minY);
    const maxCy = this.cellCoord(bounds.maxY);
    const minCz = this.cellCoord(bounds.minZ);
    const maxCz = this.cellCoord(bounds.maxZ);

    const spanCount = (maxCx - minCx + 1) * (maxCy - minCy + 1) * (maxCz - minCz + 1);
    if (spanCount <= 0 || spanCount > this.maxCellsPerEntry) {
      internal.inOverflow = true;
      this.overflow.add(internal);
      return;
    }

    internal.inOverflow = false;
    const keys: string[] = [];
    for (let cx = minCx; cx <= maxCx; cx++) {
      for (let cy = minCy; cy <= maxCy; cy++) {
        for (let cz = minCz; cz <= maxCz; cz++) {
          const key = this.makeBucketKey(mapId, cx, cy, cz);
          let bucket = this.buckets.get(key);
          if (!bucket) {
            bucket = new Set<InternalEntry<T>>();
            this.buckets.set(key, bucket);
          }
          bucket.add(internal);
          keys.push(key);
          this.totalCellReferences += 1;
        }
      }
    }
    internal.cellKeys = keys;
  }

  private removeFromBuckets(internal: InternalEntry<T>): void {
    if (internal.inOverflow) {
      this.overflow.delete(internal);
      internal.inOverflow = false;
    }
    for (let i = 0; i < internal.cellKeys.length; i++) {
      const key = internal.cellKeys[i];
      const bucket = this.buckets.get(key);
      if (!bucket) continue;
      if (bucket.delete(internal)) {
        this.totalCellReferences = Math.max(0, this.totalCellReferences - 1);
      }
      if (bucket.size === 0) {
        this.buckets.delete(key);
      }
    }
    internal.cellKeys.length = 0;
  }
}
