import * as THREE from 'three';
import type { GraphicsQualityPreset } from '../rendering/graphicsPresets';
import type { AssetLoadPriority, QueuedRequestHandle } from './loadingQueue';
import type { LodLevel } from './assetRegistry';
import { ASSET_MEMORY_BUDGETS } from './memoryBudget';

export interface ChunkAssetBinding {
  readonly assetId: string;
  readonly variantId?: string;
  readonly lodLevel?: LodLevel;
  readonly instanced?: boolean;
  readonly instanceCount?: number;
}

export interface StreamingChunkState {
  readonly chunkIndex: number;
  readonly chunkId: string;
  readonly resourceKeys: Set<string>;
  readonly pendingHandles: Map<string, QueuedRequestHandle<unknown>>;
  readonly instancedBatches: Map<string, InstancedAssetBatchSummary>;
  status: 'queued' | 'loading' | 'ready' | 'unloaded';
}

export interface InstancedAssetBatchSummary {
  readonly batchKey: string;
  readonly assetId: string;
  readonly variantId: string | null;
  readonly lodLevel: LodLevel;
  readonly instanceCount: number;
  readonly drawCalls: number;
  readonly usesFallbackProcedural: boolean;
}

export interface WorldAssetStreamerStats {
  readonly preset: GraphicsQualityPreset;
  readonly currentChunkIndex: number;
  readonly trackedChunkCount: number;
  readonly pendingPreloadTasks: number;
  readonly activeResourceBindings: number;
  readonly instancedBatchCount: number;
  readonly totalInstancedObjects: number;
  readonly preloadedChunkCount: number;
  readonly unloadedChunkCount: number;
  readonly cancelledPreloadCount: number;
  readonly lastFrameStepMs: number;
  readonly maxFrameStepMs: number;
  readonly frameBudgetMs: number;
  readonly maxOpsPerFrame: number;
}

export interface WorldAssetStreamerHooks {
  /** Acquires/loads a chunk asset (typically backed by AssetManager.loadAssetModel or procedural fallback). */
  readonly loadBinding: (
    chunkIndex: number,
    binding: ChunkAssetBinding,
    priority: AssetLoadPriority,
    distanceChunks: number,
  ) => QueuedRequestHandle<{ resourceKey: string; usedFallback: boolean }>;
  /** Releases a previously acquired resource key when its owning chunk unloads. */
  readonly releaseResource: (resourceKey: string) => void;
  /** Optional memory-pressure maintenance hook called after chunk unloads. */
  readonly onPostUnload?: () => void;
}

interface DeferredPreloadTask {
  readonly chunkIndex: number;
  readonly chunkId: string;
  readonly binding: ChunkAssetBinding;
  readonly taskKey: string;
  priority: AssetLoadPriority;
  distanceChunks: number;
}

const PRIORITY_RANK: Record<AssetLoadPriority, number> = {
  critical: 0,
  high: 1,
  normal: 2,
  low: 3,
};

/**
 * Computes deterministic player-centered streaming priority for a chunk relative to `currentChunkIndex`.
 * Forward travel direction (`chunkIndex > currentChunkIndex`) receives higher priority than chunks behind.
 */
export function computeChunkAssetPriority(
  chunkIndex: number,
  currentChunkIndex: number,
  travelDirection: 1 | -1 = 1,
): { priority: AssetLoadPriority; distanceChunks: number } {
  const delta = (chunkIndex - currentChunkIndex) * travelDirection;
  const absDist = Math.abs(delta);

  if (absDist === 0) {
    return { priority: 'critical', distanceChunks: 0 };
  }
  if (delta > 0 && absDist <= 1) {
    return { priority: 'high', distanceChunks: absDist };
  }
  if (delta > 0 && absDist <= 2) {
    return { priority: 'normal', distanceChunks: absDist };
  }
  if (delta < 0 && absDist <= 1) {
    return { priority: 'normal', distanceChunks: absDist + 0.5 };
  }
  return { priority: 'low', distanceChunks: absDist + (delta < 0 ? 0.5 : 0) };
}

/**
 * World Asset Streaming Coordinator (Phase 10.2.2-A).
 *
 * Integrates cleanly alongside the existing `WorldChunkStreamer` (93 logical chunks):
 * - Tracks per-chunk asset bindings & `InstancedMesh` batch summaries.
 * - Prioritizes asset preloading around the player with forward travel bias.
 * - Bounds pending preload queue depth and processes work incrementally within a per-frame CPU budget
 *   to avoid large main-thread stalls.
 * - Automatically cancels stale preload requests and releases chunk resource references on chunk unload.
 */
export class WorldAssetStreamer {
  private preset: GraphicsQualityPreset;
  private readonly hooks: WorldAssetStreamerHooks;
  private readonly chunks = new Map<number, StreamingChunkState>();
  private readonly deferredTasks: DeferredPreloadTask[] = [];
  private readonly deferredTaskKeys = new Set<string>();

  private currentChunkIndex = 0;
  private travelDirection: 1 | -1 = 1;
  private maxDeferredQueueSize: number;
  private maxOpsPerFrame: number;
  private frameBudgetMs: number;

  // Counters
  private preloadedChunkCount = 0;
  private unloadedChunkCount = 0;
  private cancelledPreloadCount = 0;
  private lastFrameStepMs = 0;
  private maxFrameStepMs = 0;

  constructor(
    hooks: WorldAssetStreamerHooks,
    preset: GraphicsQualityPreset = 'high',
    overrides?: {
      maxDeferredQueueSize?: number;
      maxOpsPerFrame?: number;
      frameBudgetMs?: number;
    },
  ) {
    this.hooks = hooks;
    this.preset = preset;
    const budget = ASSET_MEMORY_BUDGETS[preset];
    this.maxDeferredQueueSize = overrides?.maxDeferredQueueSize ?? budget.maxLoadingQueueSize;
    this.maxOpsPerFrame = overrides?.maxOpsPerFrame ?? budget.maxStreamingOpsPerFrame;
    this.frameBudgetMs = overrides?.frameBudgetMs ?? budget.maxFrameStreamingBudgetMs;
  }

  private nowMs(): number {
    return typeof performance !== 'undefined' ? performance.now() : Date.now();
  }

  public setGraphicsPreset(preset: GraphicsQualityPreset): void {
    this.preset = preset;
    const budget = ASSET_MEMORY_BUDGETS[preset];
    this.maxDeferredQueueSize = budget.maxLoadingQueueSize;
    this.maxOpsPerFrame = budget.maxStreamingOpsPerFrame;
    this.frameBudgetMs = budget.maxFrameStreamingBudgetMs;
  }

  public updatePlayerChunk(chunkIndex: number): void {
    if (chunkIndex !== this.currentChunkIndex) {
      this.travelDirection = chunkIndex >= this.currentChunkIndex ? 1 : -1;
      this.currentChunkIndex = chunkIndex;
      this.reprioritizeDeferredTasks();
    }
  }

  /**
   * Registers a chunk and schedules its external/procedural asset bindings for incremental loading.
   */
  public onChunkLoaded(
    chunkIndex: number,
    chunkId: string,
    bindings: readonly ChunkAssetBinding[],
  ): void {
    let state = this.chunks.get(chunkIndex);
    if (!state) {
      state = {
        chunkIndex,
        chunkId,
        resourceKeys: new Set<string>(),
        pendingHandles: new Map(),
        instancedBatches: new Map(),
        status: 'queued',
      };
      this.chunks.set(chunkIndex, state);
    }

    const { priority, distanceChunks } = computeChunkAssetPriority(
      chunkIndex,
      this.currentChunkIndex,
      this.travelDirection,
    );

    for (const binding of bindings) {
      const taskKey = `${chunkIndex}:${binding.assetId}:${binding.variantId ?? 'default'}:${binding.lodLevel ?? 'LOD0'}`;
      if (this.deferredTaskKeys.has(taskKey) || state.pendingHandles.has(taskKey)) {
        continue;
      }

      // Bounded queue enforcement: drop lowest-priority far preload if saturated
      if (this.deferredTasks.length >= this.maxDeferredQueueSize) {
        this.sortDeferredTasks();
        const tail = this.deferredTasks[this.deferredTasks.length - 1];
        if (tail && PRIORITY_RANK[priority] < PRIORITY_RANK[tail.priority]) {
          this.deferredTasks.pop();
          this.deferredTaskKeys.delete(tail.taskKey);
          this.cancelledPreloadCount += 1;
        } else {
          continue;
        }
      }

      this.deferredTaskKeys.add(taskKey);
      this.deferredTasks.push({
        chunkIndex,
        chunkId,
        binding,
        taskKey,
        priority,
        distanceChunks,
      });
    }

    if (bindings.length === 0) {
      state.status = 'ready';
    }
    this.sortDeferredTasks();
  }

  /**
   * Records an InstancedMesh batch committed inside a chunk (procedural fallback or normalized external mesh).
   */
  public recordInstancedBatch(chunkIndex: number, summary: InstancedAssetBatchSummary): void {
    const state = this.chunks.get(chunkIndex);
    if (!state) return;
    state.instancedBatches.set(summary.batchKey, summary);
  }

  /**
   * Helper to build an InstancedMesh cleanly for repeated compatible assets while tagging
   * shared-resource metadata so chunk disposal never frees shared prototype geometry/materials.
   */
  public createInstancedBatchMesh(
    geometry: THREE.BufferGeometry,
    material: THREE.Material,
    matrices: readonly THREE.Matrix4[],
    options?: {
      colors?: readonly THREE.Color[];
      castShadow?: boolean;
      receiveShadow?: boolean;
      assetId?: string;
      lodLevel?: LodLevel;
    },
  ): THREE.InstancedMesh | null {
    if (matrices.length === 0) return null;
    const mesh = new THREE.InstancedMesh(geometry, material, matrices.length);
    for (let i = 0; i < matrices.length; i++) {
      mesh.setMatrixAt(i, matrices[i]);
      if (options?.colors && options.colors[i]) {
        mesh.setColorAt(i, options.colors[i]);
      }
    }
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.castShadow = options?.castShadow ?? false;
    mesh.receiveShadow = options?.receiveShadow ?? false;
    mesh.userData = {
      ...mesh.userData,
      sharedRuntimeGeometry: true,
      sharedRuntimeMaterial: true,
      assetId: options?.assetId ?? null,
      lodLevel: options?.lodLevel ?? 'LOD0',
    };
    mesh.computeBoundingSphere();
    return mesh;
  }

  /**
   * Processes at most `maxOpsPerFrame` deferred preload tasks within `frameBudgetMs`
   * so streaming work stays smooth and never causes synchronous main-thread stalls.
   */
  public processFrameBudget(options?: {
    maxOps?: number;
    maxMs?: number;
  }): number {
    if (this.deferredTasks.length === 0) {
      this.lastFrameStepMs = 0;
      return 0;
    }

    const t0 = this.nowMs();
    const maxOps = Math.max(1, options?.maxOps ?? this.maxOpsPerFrame);
    const maxMs = Math.max(0.25, options?.maxMs ?? this.frameBudgetMs);
    let processed = 0;

    this.sortDeferredTasks();

    while (this.deferredTasks.length > 0 && processed < maxOps) {
      if (processed > 0 && this.nowMs() - t0 >= maxMs) {
        break;
      }

      const task = this.deferredTasks.shift()!;
      this.deferredTaskKeys.delete(task.taskKey);

      const chunkState = this.chunks.get(task.chunkIndex);
      if (!chunkState || chunkState.status === 'unloaded') {
        continue;
      }

      chunkState.status = 'loading';
      const handle = this.hooks.loadBinding(
        task.chunkIndex,
        task.binding,
        task.priority,
        task.distanceChunks,
      );
      chunkState.pendingHandles.set(task.taskKey, handle);

      handle.promise
        .then((res) => {
          const live = this.chunks.get(task.chunkIndex);
          if (!live || live.status === 'unloaded') {
            // Chunk unloaded while request was resolving: release immediately to prevent leaks
            this.hooks.releaseResource(res.resourceKey);
            return;
          }
          live.pendingHandles.delete(task.taskKey);
          live.resourceKeys.add(res.resourceKey);
          if (live.pendingHandles.size === 0) {
            live.status = 'ready';
            this.preloadedChunkCount += 1;
          }
        })
        .catch(() => {
          const live = this.chunks.get(task.chunkIndex);
          if (live) {
            live.pendingHandles.delete(task.taskKey);
            if (live.pendingHandles.size === 0 && live.status !== 'unloaded') {
              live.status = 'ready';
            }
          }
        });

      processed += 1;
    }

    const elapsed = Number((this.nowMs() - t0).toFixed(3));
    this.lastFrameStepMs = elapsed;
    this.maxFrameStepMs = Math.max(this.maxFrameStepMs, elapsed);
    return processed;
  }

  /**
   * Unloads a chunk cleanly:
   * - Removes any queued deferred tasks for the chunk.
   * - Cancels in-flight loading requests for the chunk.
   * - Releases all acquired resource references so ResourceLifecycleManager can evict unused GPU memory.
   */
  public onChunkUnloaded(chunkIndex: number): {
    cancelledRequests: number;
    releasedResources: number;
  } {
    let cancelledRequests = 0;
    let releasedResources = 0;

    // 1. Purge deferred tasks belonging to this chunk
    for (let i = this.deferredTasks.length - 1; i >= 0; i--) {
      if (this.deferredTasks[i].chunkIndex === chunkIndex) {
        const [removed] = this.deferredTasks.splice(i, 1);
        this.deferredTaskKeys.delete(removed.taskKey);
        cancelledRequests += 1;
      }
    }

    // 2. Cancel in-flight handles & release owned refs
    const state = this.chunks.get(chunkIndex);
    if (state) {
      state.status = 'unloaded';
      for (const handle of state.pendingHandles.values()) {
        handle.cancel(`Chunk ${chunkIndex} unloaded`);
        cancelledRequests += 1;
      }
      state.pendingHandles.clear();

      for (const resourceKey of state.resourceKeys) {
        this.hooks.releaseResource(resourceKey);
        releasedResources += 1;
      }
      state.resourceKeys.clear();
      state.instancedBatches.clear();
      this.chunks.delete(chunkIndex);
      this.unloadedChunkCount += 1;
    }

    this.cancelledPreloadCount += cancelledRequests;
    if (releasedResources > 0) {
      this.hooks.onPostUnload?.();
    }

    return { cancelledRequests, releasedResources };
  }

  public clearAll(): void {
    const indices = Array.from(this.chunks.keys());
    for (const idx of indices) {
      this.onChunkUnloaded(idx);
    }
    this.deferredTasks.length = 0;
    this.deferredTaskKeys.clear();
  }

  public getChunkState(chunkIndex: number): StreamingChunkState | undefined {
    return this.chunks.get(chunkIndex);
  }

  public getStats(): WorldAssetStreamerStats {
    let activeResourceBindings = 0;
    let instancedBatchCount = 0;
    let totalInstancedObjects = 0;

    for (const chunk of this.chunks.values()) {
      activeResourceBindings += chunk.resourceKeys.size;
      instancedBatchCount += chunk.instancedBatches.size;
      for (const batch of chunk.instancedBatches.values()) {
        totalInstancedObjects += batch.instanceCount;
      }
    }

    return {
      preset: this.preset,
      currentChunkIndex: this.currentChunkIndex,
      trackedChunkCount: this.chunks.size,
      pendingPreloadTasks: this.deferredTasks.length,
      activeResourceBindings,
      instancedBatchCount,
      totalInstancedObjects,
      preloadedChunkCount: this.preloadedChunkCount,
      unloadedChunkCount: this.unloadedChunkCount,
      cancelledPreloadCount: this.cancelledPreloadCount,
      lastFrameStepMs: this.lastFrameStepMs,
      maxFrameStepMs: this.maxFrameStepMs,
      frameBudgetMs: this.frameBudgetMs,
      maxOpsPerFrame: this.maxOpsPerFrame,
    };
  }

  private reprioritizeDeferredTasks(): void {
    for (const task of this.deferredTasks) {
      const next = computeChunkAssetPriority(
        task.chunkIndex,
        this.currentChunkIndex,
        this.travelDirection,
      );
      task.priority = next.priority;
      task.distanceChunks = next.distanceChunks;
    }
    this.sortDeferredTasks();
  }

  private sortDeferredTasks(): void {
    this.deferredTasks.sort((a, b) => {
      const pa = PRIORITY_RANK[a.priority];
      const pb = PRIORITY_RANK[b.priority];
      if (pa !== pb) return pa - pb;
      return a.distanceChunks - b.distanceChunks;
    });
  }
}
