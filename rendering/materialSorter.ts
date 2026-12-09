import * as THREE from 'three';

export type RenderMaterialCategory = 'opaque' | 'alpha_tested' | 'transparent' | 'special_order';

export interface SortableRenderItem {
  readonly id: number;
  readonly renderOrder: number;
  readonly groupOrder: number;
  readonly material: THREE.Material;
  readonly geometryId: number;
  readonly programId: number;
  readonly z: number; // Camera depth (smaller = closer to camera)
}

export interface MaterialSortPassReport {
  readonly enabled: boolean;
  readonly opaqueCount: number;
  readonly alphaTestedCount: number;
  readonly transparentCount: number;
  readonly specialOrderCount: number;
  readonly materialSwitchesBefore: number;
  readonly materialSwitchesAfter: number;
  readonly programSwitchesBefore: number;
  readonly programSwitchesAfter: number;
  readonly textureSwitchesBefore: number;
  readonly textureSwitchesAfter: number;
  readonly renderOrderViolations: number;
  readonly transparentDepthViolations: number;
  readonly cpuMs: number;
}

export interface MaterialSorterDiagnostics {
  readonly enabled: boolean;
  readonly attachedToRenderer: boolean;
  readonly cachedKeyCount: number;
  readonly totalSortsMeasured: number;
  readonly lastReport: MaterialSortPassReport | null;
}

interface CachedMaterialKey {
  readonly category: RenderMaterialCategory;
  readonly categoryRank: number;
  readonly materialStateRank: number;
  readonly textureHash: number;
  readonly version: number;
}

function hashString32(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function classifyMaterialCategory(
  material: THREE.Material,
  renderOrder = 0,
): RenderMaterialCategory {
  if (renderOrder !== 0) return 'special_order';
  if (material.transparent) return 'transparent';
  if (material.alphaTest > 0) return 'alpha_tested';
  return 'opaque';
}

function getPrimaryTextureHash(material: THREE.Material): number {
  const std = material as THREE.MeshStandardMaterial;
  const sig = `${std.map?.id ?? 0}:${std.normalMap?.id ?? 0}:${std.roughnessMap?.id ?? 0}:${std.alphaMap?.id ?? 0}`;
  return hashString32(sig);
}

/**
 * Safe Material Sorting Subsystem (FRE-17).
 *
 * - Partitions renderables into explicit categories (`opaque`, `alpha_tested`, `transparent`, `special_order`).
 * - Integrates natively with Three.js's official `renderer.setOpaqueSort` and `renderer.setTransparentSort`
 *   hooks without breaking Three.js internal state or transparent back-to-front correctness.
 * - Opaque & alpha-tested draws sort by:
 *   `groupOrder -> renderOrder -> category (opaque before alpha_tested) -> program/material/texture state -> front-to-back z`
 * - Transparent draws ALWAYS sort strictly by:
 *   `groupOrder -> renderOrder -> back-to-front z -> stable id` (NEVER material-grouped across overlapping depth!).
 * - Caches material sort keys with version-based dirty invalidation and reports engine-side
 *   material/program/texture state-switch proxy reductions.
 */
export class SafeMaterialSorter {
  private enabled: boolean;
  private attachedRenderer: THREE.WebGLRenderer | null = null;
  private readonly keyCache = new WeakMap<THREE.Material, CachedMaterialKey>();
  private cachedKeyCount = 0;
  private totalSortsMeasured = 0;
  private lastReport: MaterialSortPassReport | null = null;

  constructor(options?: { enabled?: boolean }) {
    this.enabled = options?.enabled ?? true;
  }

  private nowMs(): number {
    return typeof performance !== 'undefined' ? performance.now() : Date.now();
  }

  public setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (this.attachedRenderer) {
      this.applyRendererHooks(this.attachedRenderer);
    }
  }

  public isEnabled(): boolean {
    return this.enabled;
  }

  /**
   * Attaches official Three.js `setOpaqueSort` / `setTransparentSort` callbacks.
   */
  public attachRenderer(renderer: THREE.WebGLRenderer | null): void {
    this.attachedRenderer = renderer;
    if (renderer) {
      this.applyRendererHooks(renderer);
    }
  }

  public invalidateMaterial(material: THREE.Material): void {
    this.keyCache.delete(material);
  }

  public getCachedKey(material: THREE.Material, renderOrder = 0): CachedMaterialKey {
    const existing = this.keyCache.get(material);
    if (existing && existing.version === material.version && renderOrder === 0) {
      return existing;
    }

    const category = classifyMaterialCategory(material, renderOrder);
    const categoryRank =
      category === 'opaque'
        ? 0
        : category === 'alpha_tested'
          ? 1
          : category === 'transparent'
            ? 2
            : 3;
    const textureHash = getPrimaryTextureHash(material);
    const stateSig = `${material.type}|${material.side}|${material.blending}|${material.alphaTest.toFixed(2)}|${material.id}`;
    const entry: CachedMaterialKey = {
      category,
      categoryRank,
      materialStateRank: hashString32(stateSig),
      textureHash,
      version: material.version,
    };

    if (renderOrder === 0) {
      if (!existing) this.cachedKeyCount += 1;
      this.keyCache.set(material, entry);
    }
    return entry;
  }

  /**
   * Comparator for Three.js opaque/alpha-tested RenderItems.
   */
  public compareOpaqueItems = (a: THREE.RenderItem, b: THREE.RenderItem): number => {
    if (a.groupOrder !== b.groupOrder) return a.groupOrder - b.groupOrder;
    if (a.renderOrder !== b.renderOrder) return a.renderOrder - b.renderOrder;

    const ka = this.getCachedKey(a.material, 0);
    const kb = this.getCachedKey(b.material, 0);

    // Draw fully opaque before alpha-tested so early-Z rejects alpha-tested fragments
    if (ka.categoryRank !== kb.categoryRank) return ka.categoryRank - kb.categoryRank;

    // Group by material & primary texture state to minimize WebGL state/program switches
    if (a.material.id !== b.material.id) {
      if (ka.textureHash !== kb.textureHash) return ka.textureHash - kb.textureHash;
      if (ka.materialStateRank !== kb.materialStateRank) {
        return ka.materialStateRank - kb.materialStateRank;
      }
      return a.material.id - b.material.id;
    }

    // Front-to-back depth tiebreak for early-Z rejection
    if (a.z !== b.z) return a.z - b.z;
    return a.id - b.id;
  };

  /**
   * Comparator for Three.js transparent RenderItems: strictly preserves renderOrder & back-to-front depth.
   */
  public compareTransparentItems = (a: THREE.RenderItem, b: THREE.RenderItem): number => {
    if (a.groupOrder !== b.groupOrder) return a.groupOrder - b.groupOrder;
    if (a.renderOrder !== b.renderOrder) return a.renderOrder - b.renderOrder;
    if (a.z !== b.z) return b.z - a.z;
    return a.id - b.id;
  };

  /**
   * Deterministic engine-side sorting & state-switch proxy measurement on an arbitrary render list.
   * Safe for both production telemetry and deterministic unit/benchmark verification.
   */
  public sortAndMeasure(items: readonly SortableRenderItem[]): {
    readonly opaqueSorted: SortableRenderItem[];
    readonly transparentSorted: SortableRenderItem[];
    readonly report: MaterialSortPassReport;
  } {
    const t0 = this.nowMs();

    const opaqueBucket: SortableRenderItem[] = [];
    const transparentBucket: SortableRenderItem[] = [];
    let opaqueCount = 0;
    let alphaTestedCount = 0;
    let transparentCount = 0;
    let specialOrderCount = 0;

    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      const cat = classifyMaterialCategory(it.material, it.renderOrder);
      if (cat === 'special_order') specialOrderCount += 1;
      if (it.material.transparent) {
        transparentCount += 1;
        transparentBucket.push(it);
      } else {
        if (it.material.alphaTest > 0) alphaTestedCount += 1;
        else opaqueCount += 1;
        opaqueBucket.push(it);
      }
    }

    const beforeOpaque = this.countStateSwitches(opaqueBucket);

    const opaqueSorted = opaqueBucket.slice();
    const transparentSorted = transparentBucket.slice();

    if (this.enabled) {
      opaqueSorted.sort((a, b) => {
        if (a.groupOrder !== b.groupOrder) return a.groupOrder - b.groupOrder;
        if (a.renderOrder !== b.renderOrder) return a.renderOrder - b.renderOrder;
        const ka = this.getCachedKey(a.material, 0);
        const kb = this.getCachedKey(b.material, 0);
        if (ka.categoryRank !== kb.categoryRank) return ka.categoryRank - kb.categoryRank;
        if (a.programId !== b.programId) return a.programId - b.programId;
        if (ka.textureHash !== kb.textureHash) return ka.textureHash - kb.textureHash;
        if (a.material.id !== b.material.id) return a.material.id - b.material.id;
        if (a.geometryId !== b.geometryId) return a.geometryId - b.geometryId;
        if (a.z !== b.z) return a.z - b.z;
        return a.id - b.id;
      });
    } else {
      // Unsorted opaque baseline still obeys explicit renderOrder
      opaqueSorted.sort((a, b) => {
        if (a.groupOrder !== b.groupOrder) return a.groupOrder - b.groupOrder;
        if (a.renderOrder !== b.renderOrder) return a.renderOrder - b.renderOrder;
        return a.id - b.id;
      });
    }

    // Transparent objects ALWAYS preserve renderOrder + back-to-front order (regardless of opaque sort toggle)
    transparentSorted.sort((a, b) => {
      if (a.groupOrder !== b.groupOrder) return a.groupOrder - b.groupOrder;
      if (a.renderOrder !== b.renderOrder) return a.renderOrder - b.renderOrder;
      if (a.z !== b.z) return b.z - a.z;
      return a.id - b.id;
    });

    const afterOpaque = this.countStateSwitches(opaqueSorted);

    // Verify zero ordering violations
    let renderOrderViolations = 0;
    for (let i = 1; i < opaqueSorted.length; i++) {
      if (
        opaqueSorted[i].groupOrder === opaqueSorted[i - 1].groupOrder &&
        opaqueSorted[i].renderOrder < opaqueSorted[i - 1].renderOrder
      ) {
        renderOrderViolations += 1;
      }
    }
    let transparentDepthViolations = 0;
    for (let i = 1; i < transparentSorted.length; i++) {
      const prev = transparentSorted[i - 1];
      const curr = transparentSorted[i];
      if (curr.groupOrder === prev.groupOrder && curr.renderOrder < prev.renderOrder) {
        renderOrderViolations += 1;
      } else if (
        curr.groupOrder === prev.groupOrder &&
        curr.renderOrder === prev.renderOrder &&
        curr.z > prev.z + 1e-6
      ) {
        transparentDepthViolations += 1;
      }
    }

    const report: MaterialSortPassReport = {
      enabled: this.enabled,
      opaqueCount,
      alphaTestedCount,
      transparentCount,
      specialOrderCount,
      materialSwitchesBefore: beforeOpaque.materialSwitches,
      materialSwitchesAfter: afterOpaque.materialSwitches,
      programSwitchesBefore: beforeOpaque.programSwitches,
      programSwitchesAfter: afterOpaque.programSwitches,
      textureSwitchesBefore: beforeOpaque.textureSwitches,
      textureSwitchesAfter: afterOpaque.textureSwitches,
      renderOrderViolations,
      transparentDepthViolations,
      cpuMs: Number((this.nowMs() - t0).toFixed(3)),
    };

    this.totalSortsMeasured += 1;
    this.lastReport = report;
    return { opaqueSorted, transparentSorted, report };
  }

  public getDiagnostics(): MaterialSorterDiagnostics {
    return {
      enabled: this.enabled,
      attachedToRenderer: this.attachedRenderer !== null,
      cachedKeyCount: this.cachedKeyCount,
      totalSortsMeasured: this.totalSortsMeasured,
      lastReport: this.lastReport,
    };
  }

  private applyRendererHooks(renderer: THREE.WebGLRenderer): void {
    if (typeof renderer.setOpaqueSort === 'function') {
      renderer.setOpaqueSort(this.enabled ? this.compareOpaqueItems : null);
    }
    if (typeof renderer.setTransparentSort === 'function') {
      renderer.setTransparentSort(this.compareTransparentItems);
    }
  }

  private countStateSwitches(list: readonly SortableRenderItem[]): {
    materialSwitches: number;
    programSwitches: number;
    textureSwitches: number;
  } {
    let materialSwitches = 0;
    let programSwitches = 0;
    let textureSwitches = 0;

    let prevMatId = -1;
    let prevProgId = -1;
    let prevTexHash = -1;

    for (let i = 0; i < list.length; i++) {
      const it = list[i];
      const texHash = this.getCachedKey(it.material, 0).textureHash;
      if (i > 0) {
        if (it.material.id !== prevMatId) materialSwitches += 1;
        if (it.programId !== prevProgId) programSwitches += 1;
        if (texHash !== prevTexHash) textureSwitches += 1;
      }
      prevMatId = it.material.id;
      prevProgId = it.programId;
      prevTexHash = texHash;
    }

    return { materialSwitches, programSwitches, textureSwitches };
  }
}
