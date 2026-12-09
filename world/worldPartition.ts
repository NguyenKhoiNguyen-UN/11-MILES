import {
  getGraphicsPresetSpec,
  type GraphicsQualityPreset,
} from '../rendering/graphicsPresets';
import {
  TOTAL_LOGICAL_CHUNKS,
  getChunkIndexForRouteS,
  type LogicalChunkDescriptor,
  type ProceduralWorldRoute,
} from './routeGenerator';
import type { GameStateId } from '../core/schemas';

export type PartitionAssetScope = 'map_local' | 'shared' | 'global';

export interface WorldBounds3D {
  readonly minX: number;
  readonly maxX: number;
  readonly minY: number;
  readonly maxY: number;
  readonly minZ: number;
  readonly maxZ: number;
}

export interface WorldPlacementDescriptor {
  readonly placementId: string;
  readonly assetId: string;
  readonly primaryCellId: string;
  readonly spanningCellIds: readonly string[];
  readonly worldX: number;
  readonly worldY: number;
  readonly worldZ: number;
  readonly required: boolean;
  readonly hasCollision: boolean;
  readonly isBoundaryShared: boolean;
}

export interface WorldPartitionCell {
  readonly mapId: string;
  readonly cellId: string;
  readonly chunkIndex: number;
  readonly mileIndex: number;
  readonly startS: number;
  readonly endS: number;
  readonly lengthM: number;
  readonly bounds: WorldBounds3D;
  readonly adjacentCellIds: readonly string[];
  readonly prevCellId: string | null;
  readonly nextCellId: string | null;
  readonly requiredAssetIds: readonly string[];
  readonly optionalAssetIds: readonly string[];
  readonly sharedAssetIds: readonly string[];
  readonly textureAssetIds: readonly string[];
  readonly collisionDependencyIds: readonly string[];
  readonly audioDependencyIds: readonly string[];
  readonly storyDependencyIds: readonly string[];
  readonly placements: readonly WorldPlacementDescriptor[];
  readonly isIndoor: boolean;
  readonly transitionTargets: readonly {
    readonly targetMapId: string;
    readonly targetCellId: string;
    readonly authoredTransitionId: string;
  }[];
}

export interface WorldMapPartitionManifest {
  readonly mapId: string;
  readonly label: string;
  readonly kind: 'journey_route' | 'interior_exterior' | 'menu' | 'cinematic';
  readonly worldSeed: string;
  readonly persistentGlobalAssetIds: readonly string[];
  readonly sharedAssetIds: readonly string[];
  readonly mapLocalAssetIds: readonly string[];
  readonly cells: readonly WorldPartitionCell[];
}

export interface PartitionValidationIssue {
  readonly code:
    | 'INVALID_MAP_ID'
    | 'EMPTY_CELLS'
    | 'DUPLICATE_CELL_ID'
    | 'INVALID_BOUNDS'
    | 'MISSING_ADJACENT_CELL'
    | 'DUPLICATE_PLACEMENT_ID'
    | 'MISSING_DEPENDENCY'
    | 'UNRELATED_MAP_DEPENDENCY';
  readonly target: string;
  readonly message: string;
}

export interface PartitionValidationResult {
  readonly valid: boolean;
  readonly issues: readonly PartitionValidationIssue[];
}

export interface PartitionWindowRequest {
  readonly mapId: string;
  readonly routeS: number;
  readonly preset: GraphicsQualityPreset;
  readonly travelDirection?: 1 | -1;
  readonly includeMirrorAdjoining?: boolean;
  readonly previousActiveCellIds?: readonly string[];
  readonly collisionMarginCells?: number;
}

export interface PartitionWindowResolution {
  readonly mapId: string;
  readonly preset: GraphicsQualityPreset;
  readonly anchorCellId: string;
  readonly anchorChunkIndex: number;
  /** Authoritative active visual cells (ordered deterministically: anchor -> forward -> rear). */
  readonly activeCellIds: readonly string[];
  /** Rearward/lateral adjoining cells required for exterior/interior mirror reflections. */
  readonly mirrorAdjoiningCellIds: readonly string[];
  /** Cells whose collision/gameplay/story simulation state MUST stay active (separate from render culling). */
  readonly simulationCellIds: readonly string[];
  /** Visual render residency cell set (distinct from simulation set). */
  readonly renderCellIds: readonly string[];
  /** Hysteresis keep window preventing seam thrash during reverse/oscillation. */
  readonly keepCellIds: readonly string[];
  readonly enterCellIds: readonly string[];
  readonly leaveCellIds: readonly string[];
  /** Deduplicated placements active across activeCellIds (primary-owner deduplicated). */
  readonly activePlacements: readonly WorldPlacementDescriptor[];
  readonly duplicatePlacementCount: number;
  /** Strictly map-local + declared shared + global asset IDs (zero unrelated-map IDs). */
  readonly requiredAssetClosure: readonly string[];
  readonly textureAssetClosure: readonly string[];
  readonly collisionDependencyClosure: readonly string[];
  readonly storyDependencyClosure: readonly string[];
}

export interface WorldPartitionDiagnostics {
  readonly registeredMapIds: readonly string[];
  readonly activeMapId: string | null;
  readonly activeCells: readonly string[];
  readonly prefetchedCells: readonly string[];
  readonly perCellDependencyCount: Readonly<Record<string, number>>;
  readonly unrelatedFetchCount: number;
  readonly duplicatePlacementCount: number;
  readonly lastAnchorRouteS: number;
  readonly lastOriginRebaseInvariantChecks: number;
}

export const CANONICAL_MAP_IDS = {
  MENU: 'map_menu',
  OPENING: 'map_opening',
  PREP_HOME: 'map_prep_home',
  PREP_STATION: 'map_prep_station',
  JOURNEY: 'map_journey_eleven_miles',
  ENDING: 'map_ending',
} as const;

export function mapGameStateToCanonicalMapId(state: GameStateId): string {
  switch (state) {
    case 'BOOT':
    case 'MENU':
    case 'RESULTS':
      return CANONICAL_MAP_IDS.MENU;
    case 'OPENING':
      return CANONICAL_MAP_IDS.OPENING;
    case 'PREPARATION_HOME':
      return CANONICAL_MAP_IDS.PREP_HOME;
    case 'PREPARATION_STATION':
    case 'DEPARTURE':
    case 'FICTIONAL_TRANSITION':
      return CANONICAL_MAP_IDS.PREP_STATION;
    case 'ENDING':
    case 'EPILOGUE':
    case 'CREDITS':
      return CANONICAL_MAP_IDS.ENDING;
    case 'JOURNEY':
    case 'STORY_CINEMATIC':
    case 'FINAL_STRETCH':
    case 'FAILED':
    default:
      return CANONICAL_MAP_IDS.JOURNEY;
  }
}

function buildChunkBounds(route: ProceduralWorldRoute, desc: LogicalChunkDescriptor): WorldBounds3D {
  const f0 = desc.startFrame;
  const fm = route.sampleAt((desc.startS + desc.endS) * 0.5);
  const f1 = desc.endFrame;
  const padLat = desc.hasMoonlitLake ? 200 : 140;
  const xs = [f0.x, fm.x, f1.x];
  const ys = [f0.y, fm.y, f1.y];
  const zs = [f0.z, fm.z, f1.z];
  return {
    minX: Math.min(...xs) - padLat,
    maxX: Math.max(...xs) + padLat,
    minY: Math.min(...ys) - 20,
    maxY: Math.max(...ys) + 45,
    minZ: Math.min(...zs) - padLat,
    maxZ: Math.max(...zs) + padLat,
  };
}

/**
 * Builds the canonical immutable 93-chunk Journey MapManifest directly from the existing
 * authoritative `ProceduralWorldRoute` without altering route geometry, seeds, or mile timing.
 */
export function buildJourneyPartitionManifest(
  route: ProceduralWorldRoute,
  mapId: string = CANONICAL_MAP_IDS.JOURNEY,
): WorldMapPartitionManifest {
  const cells: WorldPartitionCell[] = [];
  const allDescriptors = Array.from({ length: TOTAL_LOGICAL_CHUNKS }, (_, i) =>
    route.getChunkDescriptor(i),
  );
  const mapLocalAssets = new Set<string>([
    'forest_ground_procedural',
    'road_asphalt_procedural',
  ]);
  const sharedAssets = new Set<string>([
    'shared_bark_procedural',
    'shared_foliage_procedural',
  ]);

  for (let i = 0; i < allDescriptors.length; i++) {
    const desc = allDescriptors[i];
    const prevId = i > 0 ? allDescriptors[i - 1].chunkId : null;
    const nextId = i < allDescriptors.length - 1 ? allDescriptors[i + 1].chunkId : null;
    const adjacent: string[] = [];
    if (prevId) adjacent.push(prevId);
    if (nextId) adjacent.push(nextId);

    const mid = route.sampleAt((desc.startS + desc.endS) * 0.5);
    const placements: WorldPlacementDescriptor[] = [
      {
        placementId: `${mapId}:${desc.chunkId}:road_deck`,
        assetId: 'road_asphalt_procedural',
        primaryCellId: desc.chunkId,
        spanningCellIds: [desc.chunkId],
        worldX: mid.x,
        worldY: mid.y,
        worldZ: mid.z,
        required: true,
        hasCollision: true,
        isBoundaryShared: false,
      },
      {
        placementId: `${mapId}:${desc.chunkId}:forest_corridor`,
        assetId: 'forest_ground_procedural',
        primaryCellId: desc.chunkId,
        spanningCellIds: [desc.chunkId],
        worldX: mid.x,
        worldY: mid.y,
        worldZ: mid.z,
        required: true,
        hasCollision: false,
        isBoundaryShared: false,
      },
    ];

    // Boundary seam landmark (milepost / threshold) owned strictly by ONE primary cell even when visible from prev cell
    if (desc.localChunkIndex === 0 && desc.mileIndex >= 1 && desc.mileIndex <= 11) {
      placements.push({
        placementId: `${mapId}:milepost_M${String(desc.mileIndex).padStart(2, '0')}`,
        assetId: 'road_asphalt_procedural',
        primaryCellId: desc.chunkId,
        spanningCellIds: prevId ? [desc.chunkId, prevId] : [desc.chunkId],
        worldX: desc.startFrame.x,
        worldY: desc.startFrame.y,
        worldZ: desc.startFrame.z,
        required: true,
        hasCollision: false,
        isBoundaryShared: prevId !== null,
      });
    }

    const storyDeps: string[] = [];
    if (desc.localChunkIndex === 0 && desc.mileIndex >= 1 && desc.mileIndex <= 11) {
      storyDeps.push(`story_mile_${String(desc.mileIndex).padStart(2, '0')}`);
    }
    if (desc.chunkIndex === 87) {
      storyDeps.push('story_mile_11_red_light_threshold');
    }
    if (desc.chunkIndex === TOTAL_LOGICAL_CHUNKS - 1) {
      storyDeps.push('story_final_clearing_ending');
    }

    const audioDeps = [`audio_biome_${desc.biome.id}`];
    if (desc.hasMoonlitLake) {
      audioDeps.push('audio_mile05_moonlit_lake');
    }

    cells.push({
      mapId,
      cellId: desc.chunkId,
      chunkIndex: desc.chunkIndex,
      mileIndex: desc.mileIndex,
      startS: desc.startS,
      endS: desc.endS,
      lengthM: desc.lengthM,
      bounds: buildChunkBounds(route, desc),
      adjacentCellIds: adjacent,
      prevCellId: prevId,
      nextCellId: nextId,
      requiredAssetIds: ['road_asphalt_procedural', 'forest_ground_procedural'],
      optionalAssetIds: [],
      sharedAssetIds: Array.from(sharedAssets),
      textureAssetIds: [],
      collisionDependencyIds: [`collision_road_${desc.chunkId}`, `collision_fence_${desc.chunkId}`],
      audioDependencyIds: audioDeps,
      storyDependencyIds: storyDeps,
      placements,
      isIndoor: false,
      transitionTargets:
        desc.chunkIndex === TOTAL_LOGICAL_CHUNKS - 1
          ? [
              {
                targetMapId: CANONICAL_MAP_IDS.ENDING,
                targetCellId: 'END_C00',
                authoredTransitionId: 'transition_final_stretch_to_ending',
              },
            ]
          : [],
    });
  }

  return {
    mapId,
    label: '11 Miles Continuous Journey (93 Chunks)',
    kind: 'journey_route',
    worldSeed: route.seed,
    persistentGlobalAssetIds: ['volvo_240_hero'],
    sharedAssetIds: Array.from(sharedAssets),
    mapLocalAssetIds: Array.from(mapLocalAssets),
    cells,
  };
}

/**
 * Builds static descriptors for existing non-driving Story Mode scenes (Menu, Opening, Prep Home,
 * Prep Gas Station, Ending) so every scene participates in map-scoped partition & transactions.
 */
export function buildCanonicalNonDrivingManifests(worldSeed: string): WorldMapPartitionManifest[] {
  const mkSingleCell = (
    mapId: string,
    label: string,
    kind: WorldMapPartitionManifest['kind'],
    cellId: string,
    isIndoor: boolean,
    localAssets: string[],
    transitionTargets: WorldPartitionCell['transitionTargets'] = [],
  ): WorldMapPartitionManifest => ({
    mapId,
    label,
    kind,
    worldSeed,
    persistentGlobalAssetIds: ['volvo_240_hero'],
    sharedAssetIds: ['shared_bark_procedural'],
    mapLocalAssetIds: localAssets,
    cells: [
      {
        mapId,
        cellId,
        chunkIndex: 0,
        mileIndex: 0,
        startS: 0,
        endS: 100,
        lengthM: 100,
        bounds: { minX: -60, maxX: 60, minY: -5, maxY: 25, minZ: -60, maxZ: 120 },
        adjacentCellIds: [],
        prevCellId: null,
        nextCellId: null,
        requiredAssetIds: localAssets,
        optionalAssetIds: [],
        sharedAssetIds: ['shared_bark_procedural'],
        textureAssetIds: [],
        collisionDependencyIds: [`collision_${cellId}`],
        audioDependencyIds: [`audio_${mapId}`],
        storyDependencyIds: [`story_${mapId}`],
        placements: localAssets.map((assetId, idx) => ({
          placementId: `${mapId}:${cellId}:p${idx}`,
          assetId,
          primaryCellId: cellId,
          spanningCellIds: [cellId],
          worldX: 0,
          worldY: 0,
          worldZ: idx * 4,
          required: true,
          hasCollision: idx === 0,
          isBoundaryShared: false,
        })),
        isIndoor,
        transitionTargets,
      },
    ],
  });

  return [
    mkSingleCell(CANONICAL_MAP_IDS.MENU, 'Main Menu Scene', 'menu', 'MENU_C00', false, [
      'road_asphalt_procedural',
    ]),
    mkSingleCell(CANONICAL_MAP_IDS.OPENING, 'Opening Cinematic', 'cinematic', 'OPEN_C00', true, [
      'road_asphalt_procedural',
    ]),
    mkSingleCell(
      CANONICAL_MAP_IDS.PREP_HOME,
      'Preparation — Home Interior & Driveway',
      'interior_exterior',
      'PREP_HOME_C00',
      true,
      ['road_asphalt_procedural'],
      [
        {
          targetMapId: CANONICAL_MAP_IDS.PREP_STATION,
          targetCellId: 'PREP_STATION_C00',
          authoredTransitionId: 'transition_home_to_station',
        },
      ],
    ),
    mkSingleCell(
      CANONICAL_MAP_IDS.PREP_STATION,
      'Preparation — Pinecrest Gas Station',
      'interior_exterior',
      'PREP_STATION_C00',
      false,
      ['road_asphalt_procedural'],
      [
        {
          targetMapId: CANONICAL_MAP_IDS.PREP_HOME,
          targetCellId: 'PREP_HOME_C00',
          authoredTransitionId: 'transition_station_to_home',
        },
        {
          targetMapId: CANONICAL_MAP_IDS.JOURNEY,
          targetCellId: 'M01_C00',
          authoredTransitionId: 'transition_departure_to_journey',
        },
      ],
    ),
    mkSingleCell(CANONICAL_MAP_IDS.ENDING, 'Ending / Epilogue / Credits', 'cinematic', 'END_C00', false, [
      'road_asphalt_procedural',
    ]),
  ];
}

/**
 * Validates a WorldMapPartitionManifest before admission into WorldPartitionIndex (FRE-01).
 */
export function validateWorldMapManifest(
  manifest: WorldMapPartitionManifest,
  knownAssetIds?: ReadonlySet<string>,
): PartitionValidationResult {
  const issues: PartitionValidationIssue[] = [];

  if (!manifest.mapId || !/^[a-z0-9_-]{2,64}$/i.test(manifest.mapId)) {
    issues.push({
      code: 'INVALID_MAP_ID',
      target: String(manifest.mapId),
      message: `Invalid mapId "${manifest.mapId}".`,
    });
  }

  if (!Array.isArray(manifest.cells) || manifest.cells.length === 0) {
    issues.push({
      code: 'EMPTY_CELLS',
      target: manifest.mapId,
      message: `Map "${manifest.mapId}" must declare at least one partition cell.`,
    });
    return { valid: false, issues };
  }

  const cellIds = new Set<string>();
  for (const cell of manifest.cells) {
    if (cellIds.has(cell.cellId)) {
      issues.push({
        code: 'DUPLICATE_CELL_ID',
        target: `${manifest.mapId}:${cell.cellId}`,
        message: `Duplicate cellId "${cell.cellId}" in map "${manifest.mapId}".`,
      });
    }
    cellIds.add(cell.cellId);

    const b = cell.bounds;
    if (
      !Number.isFinite(b.minX) ||
      !Number.isFinite(b.maxX) ||
      !Number.isFinite(b.minY) ||
      !Number.isFinite(b.maxY) ||
      !Number.isFinite(b.minZ) ||
      !Number.isFinite(b.maxZ) ||
      b.minX > b.maxX ||
      b.minY > b.maxY ||
      b.minZ > b.maxZ ||
      !Number.isFinite(cell.startS) ||
      !Number.isFinite(cell.endS) ||
      cell.endS < cell.startS
    ) {
      issues.push({
        code: 'INVALID_BOUNDS',
        target: `${manifest.mapId}:${cell.cellId}`,
        message: `Cell "${cell.cellId}" has invalid world bounds or route interval.`,
      });
    }
  }

  const globalPlacementIds = new Set<string>();
  for (const cell of manifest.cells) {
    for (const adj of cell.adjacentCellIds) {
      if (!cellIds.has(adj)) {
        issues.push({
          code: 'MISSING_ADJACENT_CELL',
          target: `${manifest.mapId}:${cell.cellId}`,
          message: `Cell "${cell.cellId}" references unknown adjacent cell "${adj}".`,
        });
      }
    }

    const localPlacementIds = new Set<string>();
    for (const p of cell.placements) {
      if (localPlacementIds.has(p.placementId)) {
        issues.push({
          code: 'DUPLICATE_PLACEMENT_ID',
          target: `${manifest.mapId}:${cell.cellId}:${p.placementId}`,
          message: `Duplicate placementId "${p.placementId}" inside cell "${cell.cellId}".`,
        });
      }
      localPlacementIds.add(p.placementId);

      // Primary ownership must be unique across the whole map
      if (p.primaryCellId === cell.cellId) {
        if (globalPlacementIds.has(p.placementId)) {
          issues.push({
            code: 'DUPLICATE_PLACEMENT_ID',
            target: `${manifest.mapId}:${p.placementId}`,
            message: `Placement "${p.placementId}" claims primary ownership in multiple cells.`,
          });
        }
        globalPlacementIds.add(p.placementId);
      }
    }

    if (knownAssetIds) {
      const deps = [
        ...cell.requiredAssetIds,
        ...cell.optionalAssetIds,
        ...cell.sharedAssetIds,
        ...cell.textureAssetIds,
      ];
      for (const dep of deps) {
        if (!knownAssetIds.has(dep)) {
          issues.push({
            code: 'MISSING_DEPENDENCY',
            target: `${manifest.mapId}:${cell.cellId}:${dep}`,
            message: `Cell "${cell.cellId}" references unregistered asset dependency "${dep}".`,
          });
        }
      }
    }
  }

  return { valid: issues.length === 0, issues };
}

/**
 * Authoritative World Partition Index (FRE-01).
 *
 * - Single source of truth for map -> cell -> asset/collision/audio/story ownership.
 * - Resolves cells strictly from authoritative global world coordinates (`routeS`), never rebased render origin.
 * - Guarantees zero unrelated-map asset inclusion and zero duplicate boundary placement spawns.
 */
export class WorldPartitionIndex {
  private readonly maps = new Map<string, WorldMapPartitionManifest>();
  private readonly cellsByMapAndId = new Map<string, Map<string, WorldPartitionCell>>();
  private readonly cellsByMapAndChunk = new Map<string, Map<number, WorldPartitionCell>>();
  private readonly assetOwnershipMap = new Map<string, Set<string>>();
  private readonly sharedAssets = new Set<string>();
  private readonly globalAssets = new Set<string>();

  private activeMapId: string | null = null;
  private activeCellIds: string[] = [];
  private prefetchedCellIds: string[] = [];
  private unrelatedFetchCount = 0;
  private duplicatePlacementCount = 0;
  private lastAnchorRouteS = 0;
  private originRebaseInvariantChecks = 0;

  constructor(initialManifests?: readonly WorldMapPartitionManifest[]) {
    if (initialManifests) {
      for (const m of initialManifests) {
        this.registerMap(m);
      }
    }
  }

  public registerMap(
    manifest: WorldMapPartitionManifest,
    knownAssetIds?: ReadonlySet<string>,
  ): PartitionValidationResult {
    const validation = validateWorldMapManifest(manifest, knownAssetIds);
    if (!validation.valid) {
      return validation;
    }

    const byId = new Map<string, WorldPartitionCell>();
    const byChunk = new Map<number, WorldPartitionCell>();
    for (const cell of manifest.cells) {
      byId.set(cell.cellId, cell);
      byChunk.set(cell.chunkIndex, cell);
      for (const aid of [
        ...cell.requiredAssetIds,
        ...cell.optionalAssetIds,
        ...cell.textureAssetIds,
      ]) {
        if (!manifest.sharedAssetIds.includes(aid) && !manifest.persistentGlobalAssetIds.includes(aid)) {
          let owners = this.assetOwnershipMap.get(aid);
          if (!owners) {
            owners = new Set<string>();
            this.assetOwnershipMap.set(aid, owners);
          }
          owners.add(manifest.mapId);
        }
      }
    }

    for (const aid of manifest.mapLocalAssetIds) {
      let owners = this.assetOwnershipMap.get(aid);
      if (!owners) {
        owners = new Set<string>();
        this.assetOwnershipMap.set(aid, owners);
      }
      owners.add(manifest.mapId);
    }
    for (const sid of manifest.sharedAssetIds) {
      this.sharedAssets.add(sid);
    }
    for (const gid of manifest.persistentGlobalAssetIds) {
      this.globalAssets.add(gid);
    }

    this.maps.set(manifest.mapId, manifest);
    this.cellsByMapAndId.set(manifest.mapId, byId);
    this.cellsByMapAndChunk.set(manifest.mapId, byChunk);
    return validation;
  }

  public getMap(mapId: string): WorldMapPartitionManifest | undefined {
    return this.maps.get(mapId);
  }

  public listMapIds(): string[] {
    return Array.from(this.maps.keys()).sort();
  }

  public getCell(mapId: string, cellId: string): WorldPartitionCell | undefined {
    return this.cellsByMapAndId.get(mapId)?.get(cellId);
  }

  public getCellByChunkIndex(mapId: string, chunkIndex: number): WorldPartitionCell | undefined {
    return this.cellsByMapAndChunk.get(mapId)?.get(chunkIndex);
  }

  /**
   * Resolves the authoritative cell containing `routeS` in global meter coordinates
   * (strictly invariant to render origin rebasing).
   */
  public resolveCellAtRouteS(mapId: string, routeS: number): WorldPartitionCell | null {
    const manifest = this.maps.get(mapId);
    if (!manifest || manifest.cells.length === 0) return null;

    if (manifest.kind === 'journey_route' && manifest.cells.length === TOTAL_LOGICAL_CHUNKS) {
      const idx = getChunkIndexForRouteS(routeS);
      return this.cellsByMapAndChunk.get(mapId)?.get(idx) ?? manifest.cells[0];
    }

    const clampedS = Number.isFinite(routeS) ? Math.max(0, routeS) : 0;
    for (const cell of manifest.cells) {
      if (clampedS >= cell.startS && clampedS < cell.endS) {
        return cell;
      }
    }
    return clampedS >= manifest.cells[manifest.cells.length - 1].endS
      ? manifest.cells[manifest.cells.length - 1]
      : manifest.cells[0];
  }

  /**
   * Checks whether an asset ID is authorized for loading within `mapId`.
   * Rejects map-local assets belonging strictly to an unrelated map (`unrelatedFetchCount`).
   */
  public isAssetAllowedInMap(mapId: string, assetId: string): {
    readonly allowed: boolean;
    readonly scope: PartitionAssetScope | 'unrelated_map';
  } {
    if (this.globalAssets.has(assetId)) {
      return { allowed: true, scope: 'global' };
    }
    const manifest = this.maps.get(mapId);
    if (manifest?.persistentGlobalAssetIds.includes(assetId)) {
      return { allowed: true, scope: 'global' };
    }
    if (this.sharedAssets.has(assetId) || manifest?.sharedAssetIds.includes(assetId)) {
      return { allowed: true, scope: 'shared' };
    }
    const owners = this.assetOwnershipMap.get(assetId);
    if (!owners) {
      // Unpartitioned procedural/test asset -> allow if explicitly declared by map cell
      if (manifest) {
        for (const cell of manifest.cells) {
          if (
            cell.requiredAssetIds.includes(assetId) ||
            cell.optionalAssetIds.includes(assetId) ||
            cell.textureAssetIds.includes(assetId)
          ) {
            return { allowed: true, scope: 'map_local' };
          }
        }
      }
      return { allowed: false, scope: 'unrelated_map' };
    }
    if (owners.has(mapId)) {
      return { allowed: true, scope: 'map_local' };
    }
    return { allowed: false, scope: 'unrelated_map' };
  }

  public recordUnrelatedFetchBlocked(): void {
    this.unrelatedFetchCount += 1;
  }

  public recordOriginRebaseCheck(): void {
    this.originRebaseInvariantChecks += 1;
  }

  public setPrefetchedCellsSnapshot(cellIds: readonly string[]): void {
    this.prefetchedCellIds = [...cellIds];
  }

  /**
   * Deterministically computes active visual cells, mirror-visible adjoining rear cells,
   * simulation/collision cells (separate from render set), enter/leave deltas, and deduplicated
   * primary-owner placements from authoritative global `routeS`.
   */
  public resolvePartitionWindow(request: PartitionWindowRequest): PartitionWindowResolution {
    const manifest = this.maps.get(request.mapId);
    if (!manifest) {
      throw new Error(`WorldPartitionIndex: unknown mapId "${request.mapId}".`);
    }

    const anchorCell = this.resolveCellAtRouteS(request.mapId, request.routeS);
    if (!anchorCell) {
      throw new Error(`WorldPartitionIndex: map "${request.mapId}" has no cells.`);
    }

    const spec = getGraphicsPresetSpec(request.preset);
    const travelDir = request.travelDirection ?? 1;
    const includeMirror = request.includeMirrorAdjoining ?? true;
    const aheadCount = spec.chunkLoadAhead;
    const behindCount = Math.max(spec.chunkLoadBehind, includeMirror ? 1 : 0);
    const keepAhead = aheadCount + 1;
    const keepBehind = behindCount + 1;
    const collisionMargin = Math.max(1, request.collisionMarginCells ?? 1);

    const byChunk = this.cellsByMapAndChunk.get(request.mapId)!;
    const maxChunk = manifest.cells.length - 1;
    const center = anchorCell.chunkIndex;

    // Deterministic ordering: anchor -> forward (in travelDir) -> rear
    const activeCellIds: string[] = [anchorCell.cellId];
    const activeSet = new Set<string>([anchorCell.cellId]);
    const maxSpan = Math.max(aheadCount, behindCount);

    for (let off = 1; off <= maxSpan; off++) {
      const fwdIdx = center + off * travelDir;
      if (off <= aheadCount && fwdIdx >= 0 && fwdIdx <= maxChunk) {
        const c = byChunk.get(fwdIdx);
        if (c && !activeSet.has(c.cellId)) {
          activeSet.add(c.cellId);
          activeCellIds.push(c.cellId);
        }
      }
      const rearIdx = center - off * travelDir;
      if (off <= behindCount && rearIdx >= 0 && rearIdx <= maxChunk) {
        const c = byChunk.get(rearIdx);
        if (c && !activeSet.has(c.cellId)) {
          activeSet.add(c.cellId);
          activeCellIds.push(c.cellId);
        }
      }
    }

    // Mirror-visible rear adjoining cell (for Volvo 240 exterior side & interior mirrors)
    const mirrorAdjoiningCellIds: string[] = [];
    if (includeMirror) {
      const rearIdx = center - travelDir;
      if (rearIdx >= 0 && rearIdx <= maxChunk) {
        const rearCell = byChunk.get(rearIdx);
        if (rearCell) mirrorAdjoiningCellIds.push(rearCell.cellId);
      }
    }

    // Hysteresis keep set
    const keepCellIds: string[] = [];
    const keepSet = new Set<string>();
    const minKeep = Math.max(0, center - (travelDir === 1 ? keepBehind : keepAhead));
    const maxKeep = Math.min(maxChunk, center + (travelDir === 1 ? keepAhead : keepBehind));
    for (let idx = minKeep; idx <= maxKeep; idx++) {
      const c = byChunk.get(idx);
      if (c && !keepSet.has(c.cellId)) {
        keepSet.add(c.cellId);
        keepCellIds.push(c.cellId);
      }
    }

    // Simulation/collision cells (always includes anchor + collisionMargin neighbors, independent of render culling)
    const simulationCellIds: string[] = [];
    for (
      let idx = Math.max(0, center - collisionMargin);
      idx <= Math.min(maxChunk, center + collisionMargin);
      idx++
    ) {
      const c = byChunk.get(idx);
      if (c) simulationCellIds.push(c.cellId);
    }

    const prevSet = new Set(request.previousActiveCellIds ?? []);
    const enterCellIds = activeCellIds.filter((id) => !prevSet.has(id));
    const leaveCellIds = (request.previousActiveCellIds ?? []).filter((id) => !keepSet.has(id));

    // Deduplicate placements across active cells by stable placementId (strictly 1 owner per placement!)
    const seenPlacements = new Set<string>();
    const activePlacements: WorldPlacementDescriptor[] = [];
    let dupCount = 0;

    const requiredAssets = new Set<string>(manifest.persistentGlobalAssetIds);
    const textureAssets = new Set<string>();
    const collisionDeps = new Set<string>();
    const storyDeps = new Set<string>();

    for (const cid of activeCellIds) {
      const cell = this.getCell(request.mapId, cid);
      if (!cell) continue;
      for (const a of [...cell.requiredAssetIds, ...cell.sharedAssetIds]) {
        if (this.isAssetAllowedInMap(request.mapId, a).allowed) {
          requiredAssets.add(a);
        } else {
          this.unrelatedFetchCount += 1;
        }
      }
      for (const t of cell.textureAssetIds) {
        if (this.isAssetAllowedInMap(request.mapId, t).allowed) {
          textureAssets.add(t);
        } else {
          this.unrelatedFetchCount += 1;
        }
      }
      for (const p of cell.placements) {
        if (seenPlacements.has(p.placementId)) {
          // Boundary-shared placement referenced in adjoining cell -> deduplicated cleanly, never spawned twice
          if (!p.isBoundaryShared) {
            dupCount += 1;
          }
          continue;
        }
        seenPlacements.add(p.placementId);
        activePlacements.push(p);
      }
    }

    for (const cid of simulationCellIds) {
      const cell = this.getCell(request.mapId, cid);
      if (!cell) continue;
      for (const col of cell.collisionDependencyIds) collisionDeps.add(col);
      for (const st of cell.storyDependencyIds) storyDeps.add(st);
    }

    this.activeMapId = request.mapId;
    this.activeCellIds = [...activeCellIds];
    this.duplicatePlacementCount += dupCount;
    this.lastAnchorRouteS = request.routeS;

    return {
      mapId: request.mapId,
      preset: request.preset,
      anchorCellId: anchorCell.cellId,
      anchorChunkIndex: anchorCell.chunkIndex,
      activeCellIds,
      mirrorAdjoiningCellIds,
      simulationCellIds,
      renderCellIds: [...activeCellIds],
      keepCellIds,
      enterCellIds,
      leaveCellIds,
      activePlacements,
      duplicatePlacementCount: dupCount,
      requiredAssetClosure: Array.from(requiredAssets).sort(),
      textureAssetClosure: Array.from(textureAssets).sort(),
      collisionDependencyClosure: Array.from(collisionDeps).sort(),
      storyDependencyClosure: Array.from(storyDeps).sort(),
    };
  }

  public getDiagnostics(): WorldPartitionDiagnostics {
    const perCellDeps: Record<string, number> = {};
    if (this.activeMapId) {
      for (const cid of this.activeCellIds) {
        const c = this.getCell(this.activeMapId, cid);
        if (c) {
          perCellDeps[cid] =
            c.requiredAssetIds.length +
            c.sharedAssetIds.length +
            c.textureAssetIds.length +
            c.collisionDependencyIds.length +
            c.storyDependencyIds.length;
        }
      }
    }

    return {
      registeredMapIds: this.listMapIds(),
      activeMapId: this.activeMapId,
      activeCells: [...this.activeCellIds],
      prefetchedCells: [...this.prefetchedCellIds],
      perCellDependencyCount: perCellDeps,
      unrelatedFetchCount: this.unrelatedFetchCount,
      duplicatePlacementCount: this.duplicatePlacementCount,
      lastAnchorRouteS: this.lastAnchorRouteS,
      lastOriginRebaseInvariantChecks: this.originRebaseInvariantChecks,
    };
  }
}
