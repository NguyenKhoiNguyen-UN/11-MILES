import * as THREE from 'three';

export type ManagedResourceKind =
  | 'model_prototype'
  | 'geometry'
  | 'material'
  | 'texture'
  | 'audio_buffer'
  | 'other';

export type ResourceLeaseScope =
  | 'scene'
  | 'chunk'
  | 'job'
  | 'cache'
  | 'system'
  | 'dependency';

export type EvictionDomain = 'cpu' | 'gpu' | 'unified';

export interface ResourceLease {
  readonly leaseId: string;
  readonly key: string;
  readonly ownerId: string;
  readonly scope: ResourceLeaseScope;
  readonly contextGeneration: number;
  readonly acquiredAtMs: number;
  readonly released: boolean;
  release(): void;
}

export interface DependencyLeaseBundle {
  readonly ok: boolean;
  readonly primaryLease: ResourceLease | null;
  readonly dependencyLeases: readonly ResourceLease[];
  readonly failedDependencyKey?: string;
  releaseAll(): void;
}

export interface ManagedResourceSpec<T = unknown> {
  readonly key: string;
  readonly assetId: string;
  readonly kind: ManagedResourceKind;
  readonly resource: T;
  readonly estimatedCpuBytes: number;
  readonly estimatedGpuBytes: number;
  readonly shared?: boolean;
  readonly protectedResource?: boolean;
  readonly pinned?: boolean;
  readonly sceneTag?: string;
  readonly initialRefCount?: number;
  /** Optional shared backing buffer/texture allocation ID for alias protection (FRE-05). */
  readonly backingAllocationId?: string;
  /** Optional child dependency keys managed alongside this resource. */
  readonly dependencyKeys?: readonly string[];
  readonly disposeFn?: (resource: T) => void;
}

export interface ManagedResourceRecord<T = unknown> {
  readonly key: string;
  readonly assetId: string;
  readonly kind: ManagedResourceKind;
  readonly resource: T;
  readonly estimatedCpuBytes: number;
  readonly estimatedGpuBytes: number;
  readonly shared: boolean;
  protectedResource: boolean;
  pinned: boolean;
  readonly sceneTag: string | null;
  readonly backingAllocationId: string | null;
  readonly dependencyKeys: readonly string[];
  readonly owners: Map<string, { ownerId: string; scope: ResourceLeaseScope }>;
  refCount: number;
  inFlightCount: number;
  contextGeneration: number;
  contextInvalidated: boolean;
  accessSequence: number;
  lastAccessedAtMs: number;
  disposed: boolean;
  readonly disposeFn?: (resource: T) => void;
}

export interface DisposeAttemptResult {
  readonly key: string;
  readonly disposed: boolean;
  readonly reason: 'disposed' | 'in_use' | 'in_flight' | 'pinned' | 'protected' | 'backing_aliased' | 'not_found';
  readonly freedCpuBytes: number;
  readonly freedGpuBytes: number;
  readonly disposeError?: string;
}

export interface EvictionReport {
  readonly evictedKeys: readonly string[];
  readonly freedCpuBytes: number;
  readonly freedGpuBytes: number;
  readonly remainingEntries: number;
  readonly skippedInUseCount: number;
  readonly skippedInFlightCount: number;
  readonly skippedPinnedCount: number;
  readonly skippedProtectedCount: number;
  readonly scannedCount: number;
}

export interface SceneTransitionCleanupReport {
  readonly sceneTag: string;
  readonly evictedKeys: readonly string[];
  readonly retainedInUseKeys: readonly string[];
  readonly freedCpuBytes: number;
  readonly freedGpuBytes: number;
}

export interface RefCountIntegrityReport {
  readonly valid: boolean;
  readonly issues: readonly string[];
  readonly checkedEntries: number;
}

export interface ResourceLifecycleStats {
  readonly totalEntries: number;
  readonly activeReferencedEntries: number;
  readonly zeroRefEntries: number;
  readonly protectedEntries: number;
  readonly pinnedEntries: number;
  readonly inFlightEntries: number;
  readonly contextGeneration: number;
  readonly invalidatedContextEntries: number;
  readonly sharedTextureCount: number;
  readonly sharedGeometryCount: number;
  readonly sharedMaterialCount: number;
  readonly estimatedCpuBytes: number;
  readonly estimatedGpuBytes: number;
  readonly estimatedGeometryBytes: number;
  readonly estimatedTextureBytes: number;
  readonly estimatedAudioBytes: number;
  readonly totalDisposedCount: number;
  readonly totalEvictedCount: number;
  readonly blockedDisposeAttempts: number;
  readonly underflowReleaseWarnings: number;
  readonly disposeErrorCount: number;
}

function isImageBitmapLike(value: unknown): value is { close: () => void; width: number; height: number } {
  return (
    Boolean(value) &&
    typeof value === 'object' &&
    typeof (value as { close?: unknown }).close === 'function' &&
    typeof (value as { width?: unknown }).width === 'number' &&
    typeof (value as { height?: unknown }).height === 'number'
  );
}

function defaultDisposeThreeObject(
  resource: unknown,
  protectedRefs?: ReadonlySet<object>,
): void {
  if (!resource) return;

  // Support revoking object URLs when explicitly stored as `{ objectUrl: 'blob:...' }`
  if (typeof resource === 'object' && 'objectUrl' in resource) {
    const url = (resource as { objectUrl?: unknown }).objectUrl;
    if (typeof url === 'string' && url.startsWith('blob:') && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
      URL.revokeObjectURL(url);
    }
  }

  if (typeof resource !== 'object') return;
  if (protectedRefs?.has(resource)) return;

  if (isImageBitmapLike(resource)) {
    resource.close();
    return;
  }

  if (resource instanceof THREE.BufferGeometry) {
    resource.dispose();
    return;
  }

  if (resource instanceof THREE.Texture) {
    if (isImageBitmapLike(resource.image)) {
      try {
        resource.image.close();
      } catch {
        // Ignore already-closed ImageBitmap
      }
    }
    resource.dispose();
    return;
  }

  if (resource instanceof THREE.Material) {
    const std = resource as THREE.MeshStandardMaterial;
    for (const tex of [
      std.map,
      std.normalMap,
      std.roughnessMap,
      std.metalnessMap,
      std.emissiveMap,
      std.aoMap,
      std.alphaMap,
      std.bumpMap,
    ]) {
      if (tex && !protectedRefs?.has(tex)) {
        tex.dispose();
      }
    }
    resource.dispose();
    return;
  }

  if (resource instanceof THREE.Object3D) {
    disposeObject3DResources(resource, protectedRefs);
  }
}

/**
 * Safely disposes Three.js Object3D GPU resources while skipping any shared/protected
 * geometries, materials, or textures still referenced elsewhere.
 */
export function disposeObject3DResources(
  root: THREE.Object3D,
  protectedRefs?: ReadonlySet<object>,
): { disposedGeometries: number; disposedMaterials: number; disposedTextures: number } {
  const seenGeos = new Set<THREE.BufferGeometry>();
  const seenMats = new Set<THREE.Material>();
  const seenTex = new Set<THREE.Texture>();

  root.traverse((obj) => {
    if (obj instanceof THREE.InstancedMesh) {
      obj.dispose();
    }
    if (obj instanceof THREE.Mesh) {
      const geo = obj.geometry;
      if (geo && !seenGeos.has(geo) && !protectedRefs?.has(geo)) {
        seenGeos.add(geo);
        geo.dispose();
      }

      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const mat of mats) {
        if (!mat || seenMats.has(mat) || protectedRefs?.has(mat)) continue;
        seenMats.add(mat);
        const std = mat as THREE.MeshStandardMaterial;
        for (const tex of [
          std.map,
          std.normalMap,
          std.roughnessMap,
          std.metalnessMap,
          std.emissiveMap,
          std.aoMap,
          std.alphaMap,
          std.bumpMap,
        ]) {
          if (tex && !seenTex.has(tex) && !protectedRefs?.has(tex)) {
            seenTex.add(tex);
            tex.dispose();
          }
        }
        mat.dispose();
      }
    }
  });

  return {
    disposedGeometries: seenGeos.size,
    disposedMaterials: seenMats.size,
    disposedTextures: seenTex.size,
  };
}

export interface ResourceLifecycleOptions {
  readonly nowMs?: () => number;
  readonly onDisposed?: (record: ManagedResourceRecord) => void;
}

/**
 * Reference-Counted Resource Lifecycle & Deterministic LRU Eviction Manager
 * (Phase 10.2.2-A + A2 FRE-05 & FRE-08).
 *
 * - Supports both legacy `acquire`/`release` and idempotent lease handles (`acquireLease`,
 *   `acquireLeaseWithDependencies`).
 * - Tracks `inFlightCount`, `pinned`, `protectedResource`, `backingAllocationId` alias safety,
 *   and WebGL `contextGeneration` invalidation independently of owner leases.
 * - Deterministic domain-aware LRU eviction with stable `(accessSequence, key)` tie-breaker,
 *   bounded scan, and throwing-disposer resilience.
 */
export class ResourceLifecycleManager {
  private readonly records = new Map<string, ManagedResourceRecord>();
  private readonly clockFn: () => number;
  private readonly onDisposedCb?: (record: ManagedResourceRecord) => void;

  private accessClock = 1;
  private leaseSeq = 1;
  private contextGeneration = 1;
  private totalDisposedCount = 0;
  private totalEvictedCount = 0;
  private blockedDisposeAttempts = 0;
  private underflowReleaseWarnings = 0;
  private disposeErrorCount = 0;

  constructor(options?: ResourceLifecycleOptions) {
    this.clockFn =
      options?.nowMs ??
      (() => (typeof performance !== 'undefined' ? performance.now() : Date.now()));
    this.onDisposedCb = options?.onDisposed;
  }

  private nowMs(): number {
    return this.clockFn();
  }

  public getContextGeneration(): number {
    return this.contextGeneration;
  }

  /**
   * Advances WebGL context generation (e.g., on `webglcontextlost` / restore) and marks
   * stale GPU-backed resources invalid independently of owner leases (FRE-05).
   */
  public invalidateContextGeneration(nextGeneration?: number): number {
    this.contextGeneration =
      nextGeneration !== undefined && nextGeneration > this.contextGeneration
        ? nextGeneration
        : this.contextGeneration + 1;

    for (const rec of this.records.values()) {
      if (rec.disposed) continue;
      if (rec.estimatedGpuBytes > 0 && rec.contextGeneration < this.contextGeneration) {
        rec.contextInvalidated = true;
      }
    }
    return this.contextGeneration;
  }

  public register<T>(spec: ManagedResourceSpec<T>): ManagedResourceRecord<T> {
    const existing = this.records.get(spec.key) as ManagedResourceRecord<T> | undefined;
    if (existing && !existing.disposed) {
      existing.accessSequence = this.accessClock++;
      existing.lastAccessedAtMs = this.nowMs();
      if (spec.protectedResource) {
        existing.protectedResource = true;
      }
      if (spec.pinned) {
        existing.pinned = true;
      }
      return existing;
    }

    const record: ManagedResourceRecord<T> = {
      key: spec.key,
      assetId: spec.assetId,
      kind: spec.kind,
      resource: spec.resource,
      estimatedCpuBytes: Math.max(0, Math.round(spec.estimatedCpuBytes)),
      estimatedGpuBytes: Math.max(0, Math.round(spec.estimatedGpuBytes)),
      shared: spec.shared ?? true,
      protectedResource: spec.protectedResource ?? false,
      pinned: spec.pinned ?? false,
      sceneTag: spec.sceneTag ?? null,
      backingAllocationId: spec.backingAllocationId ?? null,
      dependencyKeys: spec.dependencyKeys ? [...spec.dependencyKeys] : [],
      owners: new Map(),
      refCount: Math.max(0, spec.initialRefCount ?? 0),
      inFlightCount: 0,
      contextGeneration: this.contextGeneration,
      contextInvalidated: false,
      accessSequence: this.accessClock++,
      lastAccessedAtMs: this.nowMs(),
      disposed: false,
      disposeFn: spec.disposeFn,
    };

    this.records.set(spec.key, record as ManagedResourceRecord);
    return record;
  }

  public has(key: string): boolean {
    const rec = this.records.get(key);
    return Boolean(rec && !rec.disposed);
  }

  public get<T = unknown>(key: string): ManagedResourceRecord<T> | undefined {
    const rec = this.records.get(key) as ManagedResourceRecord<T> | undefined;
    if (!rec || rec.disposed) return undefined;
    return rec;
  }

  /**
   * Acquires a reference to an existing managed resource and updates its LRU stamp.
   */
  public acquire<T = unknown>(key: string): T | null {
    const rec = this.records.get(key) as ManagedResourceRecord<T> | undefined;
    if (!rec || rec.disposed) return null;
    rec.refCount += 1;
    rec.accessSequence = this.accessClock++;
    rec.lastAccessedAtMs = this.nowMs();
    return rec.resource;
  }

  /**
   * Acquires an idempotent `ResourceLease` handle (FRE-05).
   * Calling `lease.release()` more than once is guaranteed to be a no-op and will never
   * decrement another owner's lease or underflow refCount.
   */
  public acquireLease(
    key: string,
    ownerId: string,
    scope: ResourceLeaseScope = 'scene',
  ): ResourceLease | null {
    const rec = this.records.get(key);
    if (!rec || rec.disposed) return null;

    const leaseId = `lease_${this.leaseSeq++}`;
    const acquiredAtMs = this.nowMs();
    rec.owners.set(leaseId, { ownerId, scope });
    rec.refCount += 1;
    rec.accessSequence = this.accessClock++;
    rec.lastAccessedAtMs = acquiredAtMs;

    let released = false;
    return {
      leaseId,
      key,
      ownerId,
      scope,
      contextGeneration: rec.contextGeneration,
      acquiredAtMs,
      get released() {
        return released;
      },
      release: () => {
        if (released) return;
        released = true;
        const current = this.records.get(key);
        if (!current || current.disposed) return;
        if (current.owners.delete(leaseId)) {
          current.refCount = Math.max(0, current.refCount - 1);
        }
      },
    };
  }

  /**
   * Acquires a parent resource lease together with all its declared child `dependencyKeys`.
   * If any dependency is missing or disposed, rolls back all already-acquired leases in reverse
   * order so zero leaked references remain (FRE-05).
   */
  public acquireLeaseWithDependencies(
    key: string,
    ownerId: string,
    scope: ResourceLeaseScope = 'scene',
  ): DependencyLeaseBundle {
    const rec = this.records.get(key);
    if (!rec || rec.disposed) {
      return {
        ok: false,
        primaryLease: null,
        dependencyLeases: [],
        failedDependencyKey: key,
        releaseAll: () => undefined,
      };
    }

    const acquiredDeps: ResourceLease[] = [];
    for (const depKey of rec.dependencyKeys) {
      const depLease = this.acquireLease(depKey, `${ownerId}:dep:${key}`, 'dependency');
      if (!depLease) {
        // Reverse-order rollback
        for (let i = acquiredDeps.length - 1; i >= 0; i--) {
          acquiredDeps[i].release();
        }
        return {
          ok: false,
          primaryLease: null,
          dependencyLeases: [],
          failedDependencyKey: depKey,
          releaseAll: () => undefined,
        };
      }
      acquiredDeps.push(depLease);
    }

    const primaryLease = this.acquireLease(key, ownerId, scope);
    if (!primaryLease) {
      for (let i = acquiredDeps.length - 1; i >= 0; i--) {
        acquiredDeps[i].release();
      }
      return {
        ok: false,
        primaryLease: null,
        dependencyLeases: [],
        failedDependencyKey: key,
        releaseAll: () => undefined,
      };
    }

    let released = false;
    return {
      ok: true,
      primaryLease,
      dependencyLeases: acquiredDeps,
      releaseAll: () => {
        if (released) return;
        released = true;
        primaryLease.release();
        for (let i = acquiredDeps.length - 1; i >= 0; i--) {
          acquiredDeps[i].release();
        }
      },
    };
  }

  /**
   * Releases one unmanaged reference to a resource. Clamps safely at 0 on double-release.
   */
  public release(key: string): number {
    const rec = this.records.get(key);
    if (!rec || rec.disposed) return 0;
    if (rec.refCount <= rec.owners.size) {
      // Never underflow below active lease owners
      if (rec.refCount <= 0) {
        this.underflowReleaseWarnings += 1;
        rec.refCount = 0;
        return 0;
      }
      if (rec.owners.size > 0) {
        this.underflowReleaseWarnings += 1;
        return rec.refCount;
      }
    }
    rec.refCount -= 1;
    return rec.refCount;
  }

  public beginInFlight(key: string): boolean {
    const rec = this.records.get(key);
    if (!rec || rec.disposed) return false;
    rec.inFlightCount += 1;
    return true;
  }

  public endInFlight(key: string): number {
    const rec = this.records.get(key);
    if (!rec || rec.disposed) return 0;
    rec.inFlightCount = Math.max(0, rec.inFlightCount - 1);
    return rec.inFlightCount;
  }

  public setPinned(key: string, pinned: boolean): boolean {
    const rec = this.records.get(key);
    if (!rec || rec.disposed) return false;
    rec.pinned = pinned;
    return true;
  }

  public getRefCount(key: string): number {
    return this.records.get(key)?.refCount ?? 0;
  }

  public setProtected(key: string, isProtected: boolean): boolean {
    const rec = this.records.get(key);
    if (!rec || rec.disposed) return false;
    rec.protectedResource = isProtected;
    return true;
  }

  /**
   * Checks whether any OTHER live record shares the same `backingAllocationId` and is
   * currently active (referenced, in-flight, pinned, or protected).
   */
  private hasLiveBackingAlias(record: ManagedResourceRecord): boolean {
    if (!record.backingAllocationId) return false;
    for (const other of this.records.values()) {
      if (other.key === record.key || other.disposed) continue;
      if (other.backingAllocationId !== record.backingAllocationId) continue;
      if (
        other.refCount > 0 ||
        other.inFlightCount > 0 ||
        other.pinned ||
        other.protectedResource
      ) {
        return true;
      }
    }
    return false;
  }

  /**
   * Collects the live set of GPU objects that MUST NOT be disposed because they are either
   * protected, pinned, in-flight, or still actively referenced (`refCount > 0`).
   */
  public getProtectedObjectSet(): Set<object> {
    const set = new Set<object>();
    for (const rec of this.records.values()) {
      if (rec.disposed) continue;
      if (rec.protectedResource || rec.pinned || rec.refCount > 0 || rec.inFlightCount > 0) {
        if (rec.resource && typeof rec.resource === 'object') {
          set.add(rec.resource as object);
        }
      }
    }
    return set;
  }

  /**
   * Attempts safe disposal of a single resource entry.
   * Refuses if `refCount > 0`, `inFlightCount > 0`, `pinned`, `protectedResource`,
   * or backing allocation is aliased by an active sibling, unless `forceProtected` is true (shutdown only).
   * Resilient to throwing `disposeFn` callbacks so accounting never corrupts.
   */
  public tryDispose(
    key: string,
    options?: { forceProtected?: boolean },
  ): DisposeAttemptResult {
    const rec = this.records.get(key);
    if (!rec || rec.disposed) {
      return {
        key,
        disposed: false,
        reason: 'not_found',
        freedCpuBytes: 0,
        freedGpuBytes: 0,
      };
    }

    if (!options?.forceProtected) {
      if (rec.protectedResource) {
        this.blockedDisposeAttempts += 1;
        return { key, disposed: false, reason: 'protected', freedCpuBytes: 0, freedGpuBytes: 0 };
      }
      if (rec.pinned) {
        this.blockedDisposeAttempts += 1;
        return { key, disposed: false, reason: 'pinned', freedCpuBytes: 0, freedGpuBytes: 0 };
      }
      if (rec.inFlightCount > 0) {
        this.blockedDisposeAttempts += 1;
        return { key, disposed: false, reason: 'in_flight', freedCpuBytes: 0, freedGpuBytes: 0 };
      }
      if (rec.refCount > 0) {
        this.blockedDisposeAttempts += 1;
        return { key, disposed: false, reason: 'in_use', freedCpuBytes: 0, freedGpuBytes: 0 };
      }
      if (this.hasLiveBackingAlias(rec)) {
        this.blockedDisposeAttempts += 1;
        return { key, disposed: false, reason: 'backing_aliased', freedCpuBytes: 0, freedGpuBytes: 0 };
      }
    }

    const protectedRefs = options?.forceProtected ? undefined : this.getProtectedObjectSet();
    protectedRefs?.delete(rec.resource as object);

    let disposeError: string | undefined;
    try {
      if (rec.disposeFn) {
        rec.disposeFn(rec.resource);
      } else {
        defaultDisposeThreeObject(rec.resource, protectedRefs);
      }
    } catch (err) {
      this.disposeErrorCount += 1;
      disposeError = err instanceof Error ? err.message : String(err);
    }

    rec.disposed = true;
    rec.refCount = 0;
    rec.inFlightCount = 0;
    rec.owners.clear();
    this.records.delete(key);
    this.totalDisposedCount += 1;

    if (this.onDisposedCb) {
      try {
        this.onDisposedCb(rec);
      } catch {
        // Keep disposal state consistent even if observer throws
      }
    }

    return {
      key,
      disposed: true,
      reason: 'disposed',
      freedCpuBytes: rec.estimatedCpuBytes,
      freedGpuBytes: rec.estimatedGpuBytes,
      disposeError,
    };
  }

  /**
   * Evicts unreferenced (`refCount === 0`), non-pinned, non-in-flight, non-protected resources
   * in deterministic LRU order (`(accessSequence, key)` stable tie-breaker, FRE-08)
   * until `targetGpuBytesToFree` and `targetCpuBytesToFree` (or domain target) are reclaimed.
   */
  public evictUnusedLRU(options?: {
    targetGpuBytesToFree?: number;
    targetCpuBytesToFree?: number;
    targetUnifiedBytesToFree?: number;
    domain?: EvictionDomain;
    maxEvictions?: number;
    maxScanCount?: number;
    sceneTagFilter?: string;
    onEvicted?: (record: ManagedResourceRecord) => void;
  }): EvictionReport {
    const domain: EvictionDomain = options?.domain ?? 'unified';
    const targetGpu = options?.targetGpuBytesToFree ?? (options?.targetUnifiedBytesToFree !== undefined ? 0 : Number.POSITIVE_INFINITY);
    const targetCpu = options?.targetCpuBytesToFree ?? 0;
    const targetUnified = options?.targetUnifiedBytesToFree ?? 0;
    const maxEvictions = options?.maxEvictions ?? Number.POSITIVE_INFINITY;
    const maxScanCount = options?.maxScanCount ?? Number.POSITIVE_INFINITY;

    let skippedInUseCount = 0;
    let skippedInFlightCount = 0;
    let skippedPinnedCount = 0;
    let skippedProtectedCount = 0;
    let scannedCount = 0;
    const candidates: ManagedResourceRecord[] = [];

    for (const rec of this.records.values()) {
      if (scannedCount >= maxScanCount) break;
      scannedCount += 1;

      if (rec.disposed) continue;
      if (options?.sceneTagFilter && rec.sceneTag !== options.sceneTagFilter) continue;
      if (rec.protectedResource) {
        skippedProtectedCount += 1;
        continue;
      }
      if (rec.pinned) {
        skippedPinnedCount += 1;
        continue;
      }
      if (rec.inFlightCount > 0) {
        skippedInFlightCount += 1;
        continue;
      }
      if (rec.refCount > 0) {
        skippedInUseCount += 1;
        continue;
      }
      if (domain === 'gpu' && rec.estimatedGpuBytes <= 0) continue;
      if (domain === 'cpu' && rec.estimatedCpuBytes <= 0) continue;

      candidates.push(rec);
    }

    // Deterministic LRU sort with stable lexical key tie-breaker
    candidates.sort((a, b) => a.accessSequence - b.accessSequence || a.key.localeCompare(b.key));

    const evictedKeys: string[] = [];
    let freedCpuBytes = 0;
    let freedGpuBytes = 0;

    for (const cand of candidates) {
      if (evictedKeys.length >= maxEvictions) break;
      const gpuSatisfied = freedGpuBytes >= targetGpu;
      const cpuSatisfied = freedCpuBytes >= targetCpu;
      const unifiedSatisfied = freedCpuBytes + freedGpuBytes >= targetUnified;
      if (gpuSatisfied && cpuSatisfied && unifiedSatisfied) break;

      const res = this.tryDispose(cand.key);
      if (res.disposed) {
        evictedKeys.push(cand.key);
        freedCpuBytes += res.freedCpuBytes;
        freedGpuBytes += res.freedGpuBytes;
        this.totalEvictedCount += 1;
        options?.onEvicted?.(cand);
      }
    }

    return {
      evictedKeys,
      freedCpuBytes,
      freedGpuBytes,
      remainingEntries: this.records.size,
      skippedInUseCount,
      skippedInFlightCount,
      skippedPinnedCount,
      skippedProtectedCount,
      scannedCount,
    };
  }

  /**
   * Scene transition leak guard: disposes unreferenced resources belonging to the exiting scene
   * and reports any still-referenced keys so callers can detect accidental leaks.
   */
  public onSceneTransition(exitingSceneTag: string): SceneTransitionCleanupReport {
    const retainedInUseKeys: string[] = [];
    for (const rec of this.records.values()) {
      if (rec.sceneTag === exitingSceneTag && rec.refCount > 0 && !rec.protectedResource) {
        retainedInUseKeys.push(rec.key);
      }
    }

    const report = this.evictUnusedLRU({
      sceneTagFilter: exitingSceneTag,
      targetGpuBytesToFree: Number.POSITIVE_INFINITY,
    });

    return {
      sceneTag: exitingSceneTag,
      evictedKeys: report.evictedKeys,
      retainedInUseKeys,
      freedCpuBytes: report.freedCpuBytes,
      freedGpuBytes: report.freedGpuBytes,
    };
  }

  /**
   * Invariant verification helper (FRE-05): checks refCount >= owner lease count,
   * non-negative counters, and absence of disposed records in active map.
   */
  public verifyRefCountIntegrity(): RefCountIntegrityReport {
    const issues: string[] = [];
    let checkedEntries = 0;

    for (const [key, rec] of this.records.entries()) {
      checkedEntries += 1;
      if (rec.disposed) {
        issues.push(`Active map still holds disposed record "${key}".`);
      }
      if (rec.refCount < 0) {
        issues.push(`Record "${key}" has negative refCount (${rec.refCount}).`);
      }
      if (rec.inFlightCount < 0) {
        issues.push(`Record "${key}" has negative inFlightCount (${rec.inFlightCount}).`);
      }
      if (rec.refCount < rec.owners.size) {
        issues.push(`Record "${key}" refCount (${rec.refCount}) < active lease owners (${rec.owners.size}).`);
      }
    }

    return {
      valid: issues.length === 0,
      issues,
      checkedEntries,
    };
  }

  public getStats(): ResourceLifecycleStats {
    let activeReferencedEntries = 0;
    let zeroRefEntries = 0;
    let protectedEntries = 0;
    let pinnedEntries = 0;
    let inFlightEntries = 0;
    let invalidatedContextEntries = 0;
    let sharedTextureCount = 0;
    let sharedGeometryCount = 0;
    let sharedMaterialCount = 0;
    let estimatedCpuBytes = 0;
    let estimatedGpuBytes = 0;
    let estimatedGeometryBytes = 0;
    let estimatedTextureBytes = 0;
    let estimatedAudioBytes = 0;

    for (const rec of this.records.values()) {
      if (rec.disposed) continue;
      if (rec.refCount > 0) activeReferencedEntries += 1;
      else zeroRefEntries += 1;
      if (rec.protectedResource) protectedEntries += 1;
      if (rec.pinned) pinnedEntries += 1;
      if (rec.inFlightCount > 0) inFlightEntries += 1;
      if (rec.contextInvalidated) invalidatedContextEntries += 1;

      if (rec.kind === 'texture' && rec.shared) sharedTextureCount += 1;
      if (rec.kind === 'geometry' && rec.shared) sharedGeometryCount += 1;
      if (rec.kind === 'material' && rec.shared) sharedMaterialCount += 1;

      estimatedCpuBytes += rec.estimatedCpuBytes;
      estimatedGpuBytes += rec.estimatedGpuBytes;

      if (rec.kind === 'geometry' || rec.kind === 'model_prototype') {
        estimatedGeometryBytes += rec.estimatedGpuBytes;
      } else if (rec.kind === 'texture') {
        estimatedTextureBytes += rec.estimatedGpuBytes;
      } else if (rec.kind === 'audio_buffer') {
        estimatedAudioBytes += rec.estimatedCpuBytes;
      }
    }

    return {
      totalEntries: this.records.size,
      activeReferencedEntries,
      zeroRefEntries,
      protectedEntries,
      pinnedEntries,
      inFlightEntries,
      contextGeneration: this.contextGeneration,
      invalidatedContextEntries,
      sharedTextureCount,
      sharedGeometryCount,
      sharedMaterialCount,
      estimatedCpuBytes,
      estimatedGpuBytes,
      estimatedGeometryBytes,
      estimatedTextureBytes,
      estimatedAudioBytes,
      totalDisposedCount: this.totalDisposedCount,
      totalEvictedCount: this.totalEvictedCount,
      blockedDisposeAttempts: this.blockedDisposeAttempts,
      underflowReleaseWarnings: this.underflowReleaseWarnings,
      disposeErrorCount: this.disposeErrorCount,
    };
  }

  /**
   * Engine shutdown cleanup: disposes ALL entries including protected resources cleanly.
   */
  public disposeAll(): void {
    const keys = Array.from(this.records.keys());
    for (const key of keys) {
      this.tryDispose(key, { forceProtected: true });
    }
    this.records.clear();
  }
}
