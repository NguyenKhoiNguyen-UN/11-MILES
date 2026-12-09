import * as THREE from 'three';
import {
  DEFAULT_BOOT_QUALITY_PRESET,
  getGraphicsPresetSpec,
  type GraphicsQualityPreset,
} from '../rendering/graphicsPresets';
import {
  LOD_LEVEL_ORDER,
  type AssetCategory,
  type LodLevel,
  type PivotAlignment,
} from './assetRegistry';

export type ActiveLodState = LodLevel | 'culled';

export interface LodDistanceThresholds {
  /** Max distance (meters) where LOD0 remains active before transitioning to LOD1. */
  readonly lod0ToLod1M: number;
  /** Max distance (meters) where LOD1 remains active before transitioning to LOD2. */
  readonly lod1ToLod2M: number;
  /** Max distance (meters) where LOD2 remains active before transitioning to LOD3. */
  readonly lod2ToLod3M: number;
  /** Max distance (meters) where LOD3 remains active before transitioning to impostor. */
  readonly lod3ToImpostorM: number;
  /** Optional max draw/cull distance (meters). `null` disables culling. */
  readonly cullDistanceM: number | null;
  /** Fractional hysteresis band (e.g. 0.12 = ±12% around each threshold). */
  readonly hysteresisRatio: number;
  /** Minimum hysteresis half-band in meters so near thresholds never flicker. */
  readonly minHysteresisM: number;
  /** True for Ultimate: bypasses distance-based geometry LOD downgrade completely. */
  readonly bypassGeometryLod?: boolean;
}

export interface LodPresetProfile {
  readonly preset: GraphicsQualityPreset;
  readonly distanceScale: number;
  readonly bypassGeometryLod: boolean;
  readonly vegetation: LodDistanceThresholds;
  readonly prop: LodDistanceThresholds;
  readonly architecture: LodDistanceThresholds;
  readonly defaultThresholds: LodDistanceThresholds;
}

function scaleThresholds(
  base: LodDistanceThresholds,
  scale: number,
  bypassGeometryLod = false,
): LodDistanceThresholds {
  if (bypassGeometryLod) {
    return {
      lod0ToLod1M: Number.POSITIVE_INFINITY,
      lod1ToLod2M: Number.POSITIVE_INFINITY,
      lod2ToLod3M: Number.POSITIVE_INFINITY,
      lod3ToImpostorM: Number.POSITIVE_INFINITY,
      cullDistanceM: base.cullDistanceM === null ? null : Math.round(base.cullDistanceM * 1.5 * 10) / 10,
      hysteresisRatio: base.hysteresisRatio,
      minHysteresisM: base.minHysteresisM,
      bypassGeometryLod: true,
    };
  }
  return {
    lod0ToLod1M: Math.round(base.lod0ToLod1M * scale * 10) / 10,
    lod1ToLod2M: Math.round(base.lod1ToLod2M * scale * 10) / 10,
    lod2ToLod3M: Math.round(base.lod2ToLod3M * scale * 10) / 10,
    lod3ToImpostorM: Math.round(base.lod3ToImpostorM * scale * 10) / 10,
    cullDistanceM:
      base.cullDistanceM === null ? null : Math.round(base.cullDistanceM * scale * 10) / 10,
    hysteresisRatio: base.hysteresisRatio,
    minHysteresisM: base.minHysteresisM,
    bypassGeometryLod: false,
  };
}

const BASE_VEGETATION_THRESHOLDS: LodDistanceThresholds = {
  lod0ToLod1M: 28,
  lod1ToLod2M: 64,
  lod2ToLod3M: 120,
  lod3ToImpostorM: 195,
  cullDistanceM: 340,
  hysteresisRatio: 0.12,
  minHysteresisM: 2.5,
  bypassGeometryLod: false,
};

const BASE_PROP_THRESHOLDS: LodDistanceThresholds = {
  lod0ToLod1M: 22,
  lod1ToLod2M: 52,
  lod2ToLod3M: 96,
  lod3ToImpostorM: 150,
  cullDistanceM: 260,
  hysteresisRatio: 0.12,
  minHysteresisM: 2.0,
  bypassGeometryLod: false,
};

const BASE_ARCHITECTURE_THRESHOLDS: LodDistanceThresholds = {
  lod0ToLod1M: 48,
  lod1ToLod2M: 115,
  lod2ToLod3M: 210,
  lod3ToImpostorM: 320,
  cullDistanceM: null,
  hysteresisRatio: 0.1,
  minHysteresisM: 4.0,
  bypassGeometryLod: false,
};

/**
 * Six fixed graphics preset LOD profiles (FRE-33 & `00_ENGINE_CONTRACT.md` §3).
 * - Fixed by preset distance ONLY (never shifted by FAMF memory pressure or FPS!).
 * - `ultimate` bypasses geometry distance LOD (`bypassGeometryLod: true`), keeping original `LOD0` mesh intact.
 */
export const LOD_PRESET_PROFILES: Record<GraphicsQualityPreset, LodPresetProfile> = {
  very_low: {
    preset: 'very_low',
    distanceScale: 0.55,
    bypassGeometryLod: false,
    vegetation: scaleThresholds(BASE_VEGETATION_THRESHOLDS, 0.55),
    prop: scaleThresholds(BASE_PROP_THRESHOLDS, 0.55),
    architecture: scaleThresholds(BASE_ARCHITECTURE_THRESHOLDS, 0.65),
    defaultThresholds: scaleThresholds(BASE_PROP_THRESHOLDS, 0.58),
  },
  low: {
    preset: 'low',
    distanceScale: 0.68,
    bypassGeometryLod: false,
    vegetation: scaleThresholds(BASE_VEGETATION_THRESHOLDS, 0.68),
    prop: scaleThresholds(BASE_PROP_THRESHOLDS, 0.68),
    architecture: scaleThresholds(BASE_ARCHITECTURE_THRESHOLDS, 0.78),
    defaultThresholds: scaleThresholds(BASE_PROP_THRESHOLDS, 0.72),
  },
  medium: {
    preset: 'medium',
    distanceScale: 0.88,
    bypassGeometryLod: false,
    vegetation: scaleThresholds(BASE_VEGETATION_THRESHOLDS, 0.88),
    prop: scaleThresholds(BASE_PROP_THRESHOLDS, 0.88),
    architecture: scaleThresholds(BASE_ARCHITECTURE_THRESHOLDS, 0.92),
    defaultThresholds: scaleThresholds(BASE_PROP_THRESHOLDS, 0.9),
  },
  high: {
    preset: 'high',
    distanceScale: 1.0,
    bypassGeometryLod: false,
    vegetation: BASE_VEGETATION_THRESHOLDS,
    prop: BASE_PROP_THRESHOLDS,
    architecture: BASE_ARCHITECTURE_THRESHOLDS,
    defaultThresholds: BASE_PROP_THRESHOLDS,
  },
  ultra: {
    preset: 'ultra',
    distanceScale: 1.25,
    bypassGeometryLod: false,
    vegetation: scaleThresholds(BASE_VEGETATION_THRESHOLDS, 1.25),
    prop: scaleThresholds(BASE_PROP_THRESHOLDS, 1.25),
    architecture: scaleThresholds(BASE_ARCHITECTURE_THRESHOLDS, 1.3),
    defaultThresholds: scaleThresholds(BASE_PROP_THRESHOLDS, 1.25),
  },
  ultimate: {
    preset: 'ultimate',
    distanceScale: Number.POSITIVE_INFINITY,
    bypassGeometryLod: true,
    vegetation: scaleThresholds(BASE_VEGETATION_THRESHOLDS, 1.0, true),
    prop: scaleThresholds(BASE_PROP_THRESHOLDS, 1.0, true),
    architecture: scaleThresholds(BASE_ARCHITECTURE_THRESHOLDS, 1.0, true),
    defaultThresholds: scaleThresholds(BASE_PROP_THRESHOLDS, 1.0, true),
  },
};

export function getLodThresholdsForPreset(
  preset: GraphicsQualityPreset,
  category: AssetCategory = 'vegetation',
): LodDistanceThresholds {
  const profile = LOD_PRESET_PROFILES[preset] ?? LOD_PRESET_PROFILES[DEFAULT_BOOT_QUALITY_PRESET];
  if (category === 'vegetation') return profile.vegetation;
  if (category === 'prop' || category === 'story_entity') return profile.prop;
  if (category === 'architecture' || category === 'terrain') return profile.architecture;
  return profile.defaultThresholds;
}

const FULL_STATE_ORDER: readonly ActiveLodState[] = [
  'LOD0',
  'LOD1',
  'LOD2',
  'LOD3',
  'impostor',
  'culled',
];

function getThresholdBetween(
  lowerRankIndex: number,
  thresholds: LodDistanceThresholds,
): number {
  switch (lowerRankIndex) {
    case 0:
      return thresholds.lod0ToLod1M;
    case 1:
      return thresholds.lod1ToLod2M;
    case 2:
      return thresholds.lod2ToLod3M;
    case 3:
      return thresholds.lod3ToImpostorM;
    case 4:
      return thresholds.cullDistanceM ?? Number.POSITIVE_INFINITY;
    default:
      return Number.POSITIVE_INFINITY;
  }
}

function getHysteresisMargin(thresholdM: number, thresholds: LodDistanceThresholds): number {
  if (!Number.isFinite(thresholdM)) return 0;
  return Math.max(thresholds.minHysteresisM, thresholdM * thresholds.hysteresisRatio);
}

export interface LodSelectionInput {
  readonly distanceM: number;
  readonly availableLevels: readonly LodLevel[];
  readonly currentState?: ActiveLodState | null;
  readonly thresholds: LodDistanceThresholds;
  readonly allowCull?: boolean;
}

/**
 * Pure deterministic LOD selector with symmetric hysteresis bands (FRE-33).
 *
 * - Supports externally prepared `LOD0`, `LOD1`, `LOD2`, `LOD3`, and optional `impostor`.
 * - In Ultimate (`bypassGeometryLod: true`), always retains the highest-fidelity available level
 *   (typically `LOD0`), with conservative far culling only when enabled.
 * - Never shifts thresholds based on memory pressure or FPS.
 */
export function selectLodLevel(input: LodSelectionInput): ActiveLodState {
  const dist = Math.max(0, Number.isFinite(input.distanceM) ? input.distanceM : 0);
  const availSet = new Set<LodLevel>(input.availableLevels);
  const orderedAvail: ActiveLodState[] = LOD_LEVEL_ORDER.filter((lvl) => availSet.has(lvl));

  if (orderedAvail.length === 0) {
    return 'culled';
  }

  const allowCull = input.allowCull ?? input.thresholds.cullDistanceM !== null;

  // Ultimate invariant: bypass geometry distance LOD downgrade completely!
  if (input.thresholds.bypassGeometryLod) {
    const highestFidelity = orderedAvail[0];
    if (!allowCull || input.thresholds.cullDistanceM === null) {
      return highestFidelity;
    }
    const cullM = input.thresholds.cullDistanceM;
    const margin = getHysteresisMargin(cullM, input.thresholds);
    if (input.currentState === 'culled') {
      return dist < Math.max(0, cullM - margin) ? highestFidelity : 'culled';
    }
    if (input.currentState === highestFidelity) {
      return dist > cullM + margin ? 'culled' : highestFidelity;
    }
    return dist <= cullM ? highestFidelity : 'culled';
  }

  if (allowCull && input.thresholds.cullDistanceM !== null) {
    orderedAvail.push('culled');
  }

  const boundaryForPair = (pairIdx: number): number => {
    const lowerState = orderedAvail[pairIdx];
    const upperState = orderedAvail[pairIdx + 1];
    if (upperState === 'culled') {
      return input.thresholds.cullDistanceM ?? Number.POSITIVE_INFINITY;
    }
    const canonicalIdx = FULL_STATE_ORDER.indexOf(lowerState);
    return getThresholdBetween(canonicalIdx, input.thresholds);
  };

  const curr = input.currentState;
  const currIdx = curr ? orderedAvail.indexOf(curr) : -1;
  if (currIdx < 0) {
    for (let i = 0; i < orderedAvail.length - 1; i++) {
      if (dist <= boundaryForPair(i)) {
        return orderedAvail[i];
      }
    }
    return orderedAvail[orderedAvail.length - 1];
  }

  let idx = currIdx;

  while (idx < orderedAvail.length - 1) {
    const threshold = boundaryForPair(idx);
    const margin = getHysteresisMargin(threshold, input.thresholds);
    if (dist > threshold + margin) {
      idx += 1;
    } else {
      break;
    }
  }

  while (idx > 0) {
    const threshold = boundaryForPair(idx - 1);
    const margin = getHysteresisMargin(threshold, input.thresholds);
    if (dist < Math.max(0, threshold - margin)) {
      idx -= 1;
    } else {
      break;
    }
  }

  return orderedAvail[idx];
}

/**
 * Aligns an externally loaded mesh/group inside a normalized pivot container without mutating
 * the underlying BufferGeometry vertices (preserving shared GPU geometry buffers intact).
 */
export function applyConsistentPivotOffset(
  object: THREE.Object3D,
  pivot: PivotAlignment,
): THREE.Vector3 {
  if (pivot === 'origin') {
    return new THREE.Vector3(0, 0, 0);
  }
  object.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(object);
  if (box.isEmpty()) {
    return new THREE.Vector3(0, 0, 0);
  }
  const center = new THREE.Vector3();
  box.getCenter(center);

  const offset = new THREE.Vector3();
  if (pivot === 'bottom_center') {
    offset.set(-center.x, -box.min.y, -center.z);
  } else {
    offset.set(-center.x, -center.y, -center.z);
  }
  object.position.add(offset);
  return offset;
}

export interface ManagedLodInstanceOptions {
  readonly id: string;
  readonly assetId: string;
  readonly category: AssetCategory;
  readonly pivot?: PivotAlignment;
  readonly customThresholds?: LodDistanceThresholds;
  readonly allowCull?: boolean;
}

/**
 * Scene-graph LOD container managing externally prepared LOD levels under a single shared pivot.
 *
 * - Strictly ensures ONLY ONE LOD child is visible at any time.
 * - Never generates or decimates geometry.
 * - Keeps world transform and pivot consistent across every LOD transition.
 */
export class ManagedLodInstance {
  public readonly id: string;
  public readonly assetId: string;
  public readonly category: AssetCategory;
  public readonly pivot: PivotAlignment;
  public readonly root: THREE.Group;

  private readonly lodNodes = new Map<LodLevel, THREE.Object3D>();
  private readonly customThresholds: LodDistanceThresholds | null;
  private readonly allowCull: boolean;
  private activeState: ActiveLodState = 'culled';
  private lastDistanceM = 0;
  private transitionCount = 0;

  constructor(options: ManagedLodInstanceOptions) {
    this.id = options.id;
    this.assetId = options.assetId;
    this.category = options.category;
    this.pivot = options.pivot ?? 'bottom_center';
    this.customThresholds = options.customThresholds ?? null;
    this.allowCull = options.allowCull ?? true;

    this.root = new THREE.Group();
    this.root.name = `LODRoot_${options.id}`;
  }

  public attachLodObject(
    level: LodLevel,
    object: THREE.Object3D,
    options?: { normalizePivot?: boolean },
  ): void {
    const existing = this.lodNodes.get(level);
    if (existing) {
      this.root.remove(existing);
    }

    const holder = new THREE.Group();
    holder.name = `${this.id}_${level}`;
    holder.add(object);
    if (options?.normalizePivot) {
      applyConsistentPivotOffset(object, this.pivot);
    }

    holder.visible = false;
    this.lodNodes.set(level, holder);
    this.root.add(holder);

    if (this.lodNodes.size === 1) {
      this.applyActiveState(level);
    }
  }

  public getAvailableLevels(): LodLevel[] {
    return LOD_LEVEL_ORDER.filter((lvl) => this.lodNodes.has(lvl));
  }

  public getActiveState(): ActiveLodState {
    return this.activeState;
  }

  public getTransitionCount(): number {
    return this.transitionCount;
  }

  public getLastDistanceM(): number {
    return this.lastDistanceM;
  }

  public updateForDistance(distanceM: number, preset: GraphicsQualityPreset): ActiveLodState {
    this.lastDistanceM = distanceM;
    const spec = getGraphicsPresetSpec(preset);
    const thresholds =
      this.customThresholds ?? getLodThresholdsForPreset(preset, this.category);
    const effectiveThresholds: LodDistanceThresholds = spec.geometryDistanceLodEnabled
      ? thresholds
      : { ...thresholds, bypassGeometryLod: true };

    const nextState = selectLodLevel({
      distanceM,
      availableLevels: this.getAvailableLevels(),
      currentState: this.activeState,
      thresholds: effectiveThresholds,
      allowCull: this.allowCull,
    });

    if (nextState !== this.activeState) {
      this.applyActiveState(nextState);
      this.transitionCount += 1;
    }
    return this.activeState;
  }

  public getVisibleLodCount(): number {
    let count = 0;
    for (const node of this.lodNodes.values()) {
      if (node.visible) count += 1;
    }
    return count;
  }

  private applyActiveState(next: ActiveLodState): void {
    this.activeState = next;
    for (const [level, node] of this.lodNodes.entries()) {
      node.visible = next !== 'culled' && level === next;
    }
    this.root.visible = next !== 'culled';
  }
}

export interface LodManagerStats {
  readonly preset: GraphicsQualityPreset;
  readonly bypassGeometryLod: boolean;
  readonly registeredInstances: number;
  readonly countsByState: Record<ActiveLodState, number>;
  readonly totalTransitions: number;
}

const _worldPos = new THREE.Vector3();

/**
 * Coordinates distance-based LOD selection across registered `ManagedLodInstance` containers
 * with fixed 6-preset thresholds (strictly decoupled from FAMF memory pressure and FPS).
 */
export class LodManager {
  private preset: GraphicsQualityPreset;
  private readonly instances = new Map<string, ManagedLodInstance>();
  private cursor = 0;

  constructor(preset: GraphicsQualityPreset = DEFAULT_BOOT_QUALITY_PRESET) {
    this.preset = preset;
  }

  public setGraphicsPreset(preset: GraphicsQualityPreset): void {
    this.preset = preset;
  }

  public getGraphicsPreset(): GraphicsQualityPreset {
    return this.preset;
  }

  public registerInstance(instance: ManagedLodInstance): void {
    this.instances.set(instance.id, instance);
  }

  public unregisterInstance(id: string): boolean {
    return this.instances.delete(id);
  }

  public getInstance(id: string): ManagedLodInstance | undefined {
    return this.instances.get(id);
  }

  public update(
    cameraWorldPosition: THREE.Vector3,
    maxUpdatesPerFrame = Number.POSITIVE_INFINITY,
  ): number {
    const list = Array.from(this.instances.values());
    if (list.length === 0) return 0;

    const count = Math.min(list.length, Math.max(1, Math.floor(maxUpdatesPerFrame)));
    let updated = 0;

    for (let i = 0; i < count; i++) {
      const idx = (this.cursor + i) % list.length;
      const inst = list[idx];
      inst.root.getWorldPosition(_worldPos);
      const dist = _worldPos.distanceTo(cameraWorldPosition);
      inst.updateForDistance(dist, this.preset);
      updated += 1;
    }

    this.cursor = (this.cursor + updated) % list.length;
    return updated;
  }

  public getStats(): LodManagerStats {
    const countsByState: Record<ActiveLodState, number> = {
      LOD0: 0,
      LOD1: 0,
      LOD2: 0,
      LOD3: 0,
      impostor: 0,
      culled: 0,
    };
    let totalTransitions = 0;

    for (const inst of this.instances.values()) {
      countsByState[inst.getActiveState()] += 1;
      totalTransitions += inst.getTransitionCount();
    }

    return {
      preset: this.preset,
      bypassGeometryLod: !getGraphicsPresetSpec(this.preset).geometryDistanceLodEnabled,
      registeredInstances: this.instances.size,
      countsByState,
      totalTransitions,
    };
  }

  public clear(): void {
    this.instances.clear();
    this.cursor = 0;
  }
}
