import * as THREE from 'three';
import {
  DEFAULT_BOOT_QUALITY_PRESET,
  type GraphicsQualityPreset,
} from '../rendering/graphicsPresets';
import type { SpatialAabb } from '../world/spatialHashIndex';

export type HlodClusterState = 'SOURCE_ACTIVE' | 'PROXY_LOADING' | 'PROXY_ACTIVE' | 'UNLOADED';

export interface HlodPresetThresholdSpec {
  readonly enabled: boolean;
  /** Distance beyond which an authorized HLOD proxy may activate. */
  readonly enterProxyDistanceM: number;
  /** Closer hysteresis distance below which source children re-activate. */
  readonly exitProxyDistanceM: number;
  /** Optional screen-space projected height fraction below which proxy activates. */
  readonly enterScreenFraction: number;
  /** Higher hysteresis screen-space fraction above which source children re-activate. */
  readonly exitScreenFraction: number;
}

/**
 * Fixed preset-authorized HLOD policy.
 * - `ultimate`: STRICTLY DISABLED (`enabled: false`), zero HLOD proxy requests or display.
 * - Non-Ultimate tiers use fixed distance + screen-space hysteresis thresholds (NEVER FPS/memory driven).
 */
export const HLOD_PRESET_THRESHOLDS: Readonly<Record<GraphicsQualityPreset, HlodPresetThresholdSpec>> = {
  ultimate: {
    enabled: false,
    enterProxyDistanceM: Number.POSITIVE_INFINITY,
    exitProxyDistanceM: Number.POSITIVE_INFINITY,
    enterScreenFraction: 0,
    exitScreenFraction: 0,
  },
  ultra: {
    enabled: true,
    enterProxyDistanceM: 290,
    exitProxyDistanceM: 260,
    enterScreenFraction: 0.045,
    exitScreenFraction: 0.065,
  },
  high: {
    enabled: true,
    enterProxyDistanceM: 225,
    exitProxyDistanceM: 198,
    enterScreenFraction: 0.065,
    exitScreenFraction: 0.09,
  },
  medium: {
    enabled: true,
    enterProxyDistanceM: 170,
    exitProxyDistanceM: 148,
    enterScreenFraction: 0.085,
    exitScreenFraction: 0.115,
  },
  low: {
    enabled: true,
    enterProxyDistanceM: 125,
    exitProxyDistanceM: 108,
    enterScreenFraction: 0.11,
    exitScreenFraction: 0.145,
  },
  very_low: {
    enabled: true,
    enterProxyDistanceM: 92,
    exitProxyDistanceM: 78,
    enterScreenFraction: 0.14,
    exitScreenFraction: 0.18,
  },
};

export interface HlodProxyLoader {
  loadProxy(params: {
    readonly clusterId: string;
    readonly mapId: string;
    readonly proxyAssetId: string;
    readonly preset: GraphicsQualityPreset;
    readonly signal: AbortSignal;
  }): Promise<{
    readonly proxyObject: THREE.Object3D;
    readonly release: () => void;
  }>;
}

export interface HlodClusterRegistration {
  readonly clusterId: string;
  readonly mapId: string;
  readonly cellId: string;
  readonly proxyAssetId: string;
  readonly bounds: SpatialAabb;
  /** Child source visual renderables (collision/story logic remain untouched!). */
  readonly childRenderables: readonly THREE.Object3D[];
  /** Optional pre-created proxy renderable if already resident in chunk. */
  readonly prebuiltProxy?: THREE.Object3D | null;
  /** Protected hero/story clusters cannot be simplified by HLOD. */
  readonly neverHlod?: boolean;
}

export interface HlodEvaluationCamera {
  readonly positionX: number;
  readonly positionY: number;
  readonly positionZ: number;
  readonly fovDeg?: number;
}

export interface HlodClusterSnapshot {
  readonly clusterId: string;
  readonly mapId: string;
  readonly cellId: string;
  readonly state: HlodClusterState;
  readonly proxyVisible: boolean;
  readonly visibleChildCount: number;
  readonly totalChildCount: number;
}

export interface HlodManagerDiagnostics {
  readonly activePreset: GraphicsQualityPreset;
  readonly hlodAllowedForPreset: boolean;
  readonly generation: number;
  readonly registeredClusterCount: number;
  readonly sourceActiveCount: number;
  readonly proxyLoadingCount: number;
  readonly proxyActiveCount: number;
  readonly duplicateDrawViolations: number;
  readonly ultimateHlodRequests: number;
  readonly switchesToProxy: number;
  readonly switchesToSource: number;
  readonly failedProxyLoads: number;
  readonly proxyLoadCancelledCount: number;
}

interface InternalCluster {
  readonly reg: HlodClusterRegistration;
  state: HlodClusterState;
  proxyObject: THREE.Object3D | null;
  releaseProxy: (() => void) | null;
  abortController: AbortController | null;
  loadGeneration: number;
}

/**
 * Production Hierarchical LOD (HLOD) Manager (FRE-15).
 *
 * - Explicit parent-child cluster hierarchy with atomic ready-barrier switching:
 *   NEVER displays parent HLOD proxy and child source renderables simultaneously
 *   (`duplicateDrawViolations === 0`), and NEVER hides children before the proxy is ready.
 * - **Strictly bypassed in `ultimate`** (`ultimateHlodRequests === 0`): switching to `ultimate`
 *   immediately aborts in-flight proxy loads, releases active proxies, and restores full-fidelity
 *   source children.
 * - Driven strictly by fixed preset distance + screen-space hysteresis thresholds — NEVER by
 *   FPS, frame time, or memory pressure.
 * - Visual renderables only: collision geometry and story triggers stay on source objects.
 */
export class HlodManager {
  private preset: GraphicsQualityPreset;
  private generation = 1;
  private readonly clusters = new Map<string, InternalCluster>();
  private readonly proxyLoader: HlodProxyLoader | null;

  // Diagnostics
  private duplicateDrawViolations = 0;
  private ultimateHlodRequests = 0;
  private switchesToProxy = 0;
  private switchesToSource = 0;
  private failedProxyLoads = 0;
  private proxyLoadCancelledCount = 0;

  constructor(options?: {
    preset?: GraphicsQualityPreset;
    proxyLoader?: HlodProxyLoader | null;
  }) {
    this.preset = options?.preset ?? DEFAULT_BOOT_QUALITY_PRESET;
    this.proxyLoader = options?.proxyLoader ?? null;
  }

  public getGraphicsPreset(): GraphicsQualityPreset {
    return this.preset;
  }

  public isHlodAllowedForPreset(preset: GraphicsQualityPreset = this.preset): boolean {
    return HLOD_PRESET_THRESHOLDS[preset].enabled;
  }

  /**
   * Updates active preset. Switching to `ultimate` immediately restores all source children,
   * aborts in-flight proxy loads, and releases active proxies.
   */
  public setGraphicsPreset(preset: GraphicsQualityPreset): void {
    if (this.preset === preset) return;
    this.preset = preset;
    this.generation += 1;

    if (!this.isHlodAllowedForPreset(preset)) {
      for (const cluster of this.clusters.values()) {
        this.forceSourceActive(cluster);
      }
    }
  }

  public advanceGeneration(): number {
    this.generation += 1;
    return this.generation;
  }

  public registerCluster(reg: HlodClusterRegistration): void {
    if (this.clusters.has(reg.clusterId)) {
      this.unregisterCluster(reg.clusterId);
    }

    const proxy = reg.prebuiltProxy ?? null;
    if (proxy) {
      proxy.visible = false;
    }
    for (const child of reg.childRenderables) {
      child.visible = true;
    }

    this.clusters.set(reg.clusterId, {
      reg,
      state: 'SOURCE_ACTIVE',
      proxyObject: proxy,
      releaseProxy: null,
      abortController: null,
      loadGeneration: this.generation,
    });
  }

  public unregisterCluster(clusterId: string): boolean {
    const c = this.clusters.get(clusterId);
    if (!c) return false;
    this.cancelProxyLoad(c);
    if (c.proxyObject) {
      c.proxyObject.visible = false;
    }
    c.releaseProxy?.();
    c.releaseProxy = null;
    c.state = 'UNLOADED';
    this.clusters.delete(clusterId);
    return true;
  }

  public removeCell(cellId: string): number {
    let removed = 0;
    for (const [id, c] of Array.from(this.clusters.entries())) {
      if (c.reg.cellId === cellId) {
        if (this.unregisterCluster(id)) removed += 1;
      }
    }
    return removed;
  }

  public clearMap(mapId: string): number {
    let removed = 0;
    for (const [id, c] of Array.from(this.clusters.entries())) {
      if (c.reg.mapId === mapId) {
        if (this.unregisterCluster(id)) removed += 1;
      }
    }
    return removed;
  }

  public clearAll(): void {
    for (const id of Array.from(this.clusters.keys())) {
      this.unregisterCluster(id);
    }
    this.clusters.clear();
  }

  /**
   * Evaluates all registered clusters against the active camera using fixed preset
   * distance + screen-space hysteresis rules.
   */
  public evaluate(camera: HlodEvaluationCamera, mapId?: string): void {
    const spec = HLOD_PRESET_THRESHOLDS[this.preset];
    const fovRad = ((camera.fovDeg ?? 60) * Math.PI) / 180;
    const tanHalfFov = Math.max(0.05, Math.tan(fovRad * 0.5));

    for (const cluster of this.clusters.values()) {
      if (mapId && cluster.reg.mapId !== mapId) continue;

      if (!spec.enabled || cluster.reg.neverHlod) {
        if (cluster.state !== 'SOURCE_ACTIVE') {
          this.forceSourceActive(cluster);
        }
        this.verifyNoDuplicateDraws(cluster);
        continue;
      }

      const b = cluster.reg.bounds;
      const cx = (b.minX + b.maxX) * 0.5;
      const cy = (b.minY + b.maxY) * 0.5;
      const cz = (b.minZ + b.maxZ) * 0.5;
      const radius = Math.max(
        0.5,
        Math.hypot(b.maxX - b.minX, b.maxY - b.minY, b.maxZ - b.minZ) * 0.5,
      );
      const dist = Math.hypot(
        cx - camera.positionX,
        cy - camera.positionY,
        cz - camera.positionZ,
      );
      const screenFraction = radius / Math.max(1.0, dist * tanHalfFov);

      if (cluster.state === 'SOURCE_ACTIVE') {
        const shouldEnterProxy =
          dist >= spec.enterProxyDistanceM || screenFraction <= spec.enterScreenFraction;
        if (shouldEnterProxy) {
          this.requestProxyActivation(cluster);
        }
      } else if (cluster.state === 'PROXY_ACTIVE') {
        const shouldExitProxy =
          dist <= spec.exitProxyDistanceM && screenFraction >= spec.exitScreenFraction;
        if (shouldExitProxy) {
          this.activateSourceChildrenAtomic(cluster);
        }
      } else if (cluster.state === 'PROXY_LOADING') {
        const shouldExitProxy =
          dist <= spec.exitProxyDistanceM && screenFraction >= spec.exitScreenFraction;
        if (shouldExitProxy) {
          this.cancelProxyLoad(cluster);
          cluster.state = 'SOURCE_ACTIVE';
        }
      }

      this.verifyNoDuplicateDraws(cluster);
    }
  }

  public getClusterSnapshot(clusterId: string): HlodClusterSnapshot | null {
    const c = this.clusters.get(clusterId);
    if (!c) return null;
    let visibleChildren = 0;
    for (const ch of c.reg.childRenderables) {
      if (ch.visible) visibleChildren += 1;
    }
    return {
      clusterId: c.reg.clusterId,
      mapId: c.reg.mapId,
      cellId: c.reg.cellId,
      state: c.state,
      proxyVisible: Boolean(c.proxyObject?.visible),
      visibleChildCount: visibleChildren,
      totalChildCount: c.reg.childRenderables.length,
    };
  }

  public getDiagnostics(): HlodManagerDiagnostics {
    let sourceActiveCount = 0;
    let proxyLoadingCount = 0;
    let proxyActiveCount = 0;

    for (const c of this.clusters.values()) {
      if (c.state === 'SOURCE_ACTIVE') sourceActiveCount += 1;
      else if (c.state === 'PROXY_LOADING') proxyLoadingCount += 1;
      else if (c.state === 'PROXY_ACTIVE') proxyActiveCount += 1;
    }

    return {
      activePreset: this.preset,
      hlodAllowedForPreset: this.isHlodAllowedForPreset(this.preset),
      generation: this.generation,
      registeredClusterCount: this.clusters.size,
      sourceActiveCount,
      proxyLoadingCount,
      proxyActiveCount,
      duplicateDrawViolations: this.duplicateDrawViolations,
      ultimateHlodRequests: this.ultimateHlodRequests,
      switchesToProxy: this.switchesToProxy,
      switchesToSource: this.switchesToSource,
      failedProxyLoads: this.failedProxyLoads,
      proxyLoadCancelledCount: this.proxyLoadCancelledCount,
    };
  }

  private requestProxyActivation(cluster: InternalCluster): void {
    // Hard contract invariant: Ultimate NEVER requests or loads HLOD proxies
    if (this.preset === 'ultimate' || !this.isHlodAllowedForPreset(this.preset)) {
      return;
    }

    // Fast path: prebuilt or already-resident proxy object
    if (cluster.proxyObject) {
      this.activateProxyAtomic(cluster);
      return;
    }

    if (!this.proxyLoader) {
      // No proxy loader available -> keep authorized source children active (never blank gap)
      return;
    }

    if (this.preset === ('ultimate' as GraphicsQualityPreset)) {
      this.ultimateHlodRequests += 1;
      return;
    }

    const gen = this.generation;
    const ac = new AbortController();
    cluster.abortController = ac;
    cluster.loadGeneration = gen;
    cluster.state = 'PROXY_LOADING';

    // Source children remain visible while proxy loads (ready barrier!)
    for (const ch of cluster.reg.childRenderables) {
      ch.visible = true;
    }

    void this.proxyLoader
      .loadProxy({
        clusterId: cluster.reg.clusterId,
        mapId: cluster.reg.mapId,
        proxyAssetId: cluster.reg.proxyAssetId,
        preset: this.preset,
        signal: ac.signal,
      })
      .then((res) => {
        if (
          ac.signal.aborted ||
          gen !== this.generation ||
          this.preset === 'ultimate' ||
          !this.clusters.has(cluster.reg.clusterId)
        ) {
          res.proxyObject.visible = false;
          res.release();
          this.proxyLoadCancelledCount += 1;
          return;
        }
        cluster.abortController = null;
        cluster.proxyObject = res.proxyObject;
        cluster.releaseProxy = res.release;
        this.activateProxyAtomic(cluster);
      })
      .catch(() => {
        cluster.abortController = null;
        if (ac.signal.aborted) {
          this.proxyLoadCancelledCount += 1;
        } else {
          this.failedProxyLoads += 1;
        }
        if (this.clusters.has(cluster.reg.clusterId) && cluster.state === 'PROXY_LOADING') {
          cluster.state = 'SOURCE_ACTIVE';
          for (const ch of cluster.reg.childRenderables) {
            ch.visible = true;
          }
        }
      });
  }

  private activateProxyAtomic(cluster: InternalCluster): void {
    if (!cluster.proxyObject) return;
    for (const ch of cluster.reg.childRenderables) {
      ch.visible = false;
    }
    cluster.proxyObject.visible = true;
    cluster.state = 'PROXY_ACTIVE';
    this.switchesToProxy += 1;
  }

  private activateSourceChildrenAtomic(cluster: InternalCluster): void {
    if (cluster.proxyObject) {
      cluster.proxyObject.visible = false;
    }
    for (const ch of cluster.reg.childRenderables) {
      ch.visible = true;
    }
    cluster.state = 'SOURCE_ACTIVE';
    this.switchesToSource += 1;
  }

  private forceSourceActive(cluster: InternalCluster): void {
    this.cancelProxyLoad(cluster);
    if (cluster.proxyObject) {
      cluster.proxyObject.visible = false;
    }
    if (cluster.releaseProxy) {
      cluster.releaseProxy();
      cluster.releaseProxy = null;
      if (!cluster.reg.prebuiltProxy) {
        cluster.proxyObject = null;
      }
    }
    for (const ch of cluster.reg.childRenderables) {
      ch.visible = true;
    }
    cluster.state = 'SOURCE_ACTIVE';
  }

  private cancelProxyLoad(cluster: InternalCluster): void {
    if (cluster.abortController) {
      cluster.abortController.abort('hlod_cancelled');
      cluster.abortController = null;
      this.proxyLoadCancelledCount += 1;
    }
  }

  private verifyNoDuplicateDraws(cluster: InternalCluster): void {
    const proxyVis = Boolean(cluster.proxyObject?.visible);
    if (!proxyVis) return;
    for (const ch of cluster.reg.childRenderables) {
      if (ch.visible) {
        this.duplicateDrawViolations += 1;
        // Self-heal immediately: never leave parent + child both visible
        ch.visible = false;
      }
    }
  }
}
