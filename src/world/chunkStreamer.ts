import * as THREE from 'three';
import { SeededRng } from '../core/prng';
import {
  CANONICAL_ELEVEN_MILES_METERS,
  CANONICAL_TOTAL_JOURNEY_METERS,
} from '../core/constants';
import {
  ProceduralWorldRoute,
  TOTAL_LOGICAL_CHUNKS,
  fbm2D,
  getChunkIndexForRouteS,
  type LogicalChunkDescriptor,
} from './routeGenerator';
import {
  getGraphicsPresetSpec,
  type GraphicsQualityPreset,
} from '../rendering/graphicsPresets';
import { WorldAssetLibrary } from './worldAssetLibrary';

export type { GraphicsQualityPreset };

export interface StreamingDiagnostics {
  activeChunkCount: number;
  peakActiveChunkCount: number;
  loadedChunkIds: string[];
  pendingDecorChunks: number;
  lastChunkBuildMs: number;
  maxChunkBuildMs: number;
  totalChunksBuilt: number;
  totalChunksDisposed: number;
  renderOriginX: number;
  renderOriginY: number;
  renderOriginZ: number;
  renderOriginRebaseCount: number;
  graphicsQuality: GraphicsQualityPreset;
}

interface ActiveChunkRecord {
  chunkIndex: number;
  chunkId: string;
  descriptor: LogicalChunkDescriptor;
  group: THREE.Group;
  anchorX: number;
  anchorY: number;
  anchorZ: number;
  /** Per-chunk owned geometries disposed strictly when this chunk unloads (NEVER shared library assets). */
  ownedGeometries: THREE.BufferGeometry[];
  /** Per-chunk owned materials (e.g. unique milepost sign texture) disposed on unload. */
  ownedMaterials: THREE.Material[];
  decorBuilt: boolean;
}

const _dummy = new THREE.Object3D();
const _color = new THREE.Color();
const _baseColor = new THREE.Color();
const _up = new THREE.Vector3(0, 1, 0);
const _pA = new THREE.Vector3();
const _pB = new THREE.Vector3();
const _mid = new THREE.Vector3();
const _dir = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _zAxis = new THREE.Vector3(0, 0, 1);

/**
 * Seamless 93-Chunk World Streamer (Phase 04).
 *
 * - Streaming window: 3 chunks ahead + current + 2 behind (high), 2 ahead + current + 1 behind (low)
 * - Hysteresis prevents unload/rebuild thrash when reversing across seams.
 * - Priority 1 (Synchronous): Road deck, shoulders, terrain mesh, continuous left/right fences, Mile 5 lake, mileposts, Mile 11 portal.
 * - Priority 2 (Incremental per-frame budget): Layered near/mid/far forest, undergrowth ferns/shrubs, boulders, fallen logs.
 * - Origin Rebasing: Every chunk is authored in chunk-local float32 space around its anchor so even at 18.7 km
 *   there is zero floating-point vertex jitter.
 */
export class WorldChunkStreamer {
  public readonly worldRoot: THREE.Group;
  public readonly route: ProceduralWorldRoute;
  public readonly library: WorldAssetLibrary;

  private readonly mileSignTextures: Map<number, THREE.Texture>;
  private readonly activeChunks = new Map<number, ActiveChunkRecord>();
  private readonly decorQueue: number[] = [];

  private quality: GraphicsQualityPreset;
  private currentChunkIndex = 0;

  // Render origin rebasing (keeps camera & visible chunks within < 420 m of WebGL origin)
  private originX = 0;
  private originY = 0;
  private originZ = 0;
  private originRebaseCount = 0;

  // Performance & lifecycle counters
  private peakActiveChunkCount = 0;
  private lastChunkBuildMs = 0;
  private maxChunkBuildMs = 0;
  private totalChunksBuilt = 0;
  private totalChunksDisposed = 0;

  constructor(
    route: ProceduralWorldRoute,
    library: WorldAssetLibrary,
    mileSignTextures: Map<number, THREE.Texture>,
    quality: GraphicsQualityPreset = 'high',
  ) {
    this.route = route;
    this.library = library;
    this.mileSignTextures = mileSignTextures;
    this.quality = quality;

    this.worldRoot = new THREE.Group();
    this.worldRoot.name = 'Phase04_ProceduralWorldRoot';
  }

  public getRenderOrigin(): { x: number; y: number; z: number } {
    return { x: this.originX, y: this.originY, z: this.originZ };
  }

  public setGraphicsQuality(quality: GraphicsQualityPreset): void {
    if (this.quality === quality) return;
    this.quality = quality;
    // Rebuild active chunks cleanly with the new decorative density & streaming window
    const savedChunk = this.currentChunkIndex;
    this.clearAllChunks();
    this.updateStreaming(this.route.getChunkDescriptor(savedChunk).startS + 10, true);
  }

  public getGraphicsQuality(): GraphicsQualityPreset {
    return this.quality;
  }

  /**
   * Checks if the vehicle has moved > 400 m from the current WebGL render origin;
   * if so, shifts all active chunk positions seamlessly in O(activeChunks) with zero buffer rebuilds.
   */
  public syncRenderOrigin(worldX: number, worldY: number, worldZ: number, force = false): boolean {
    const dist = Math.hypot(worldX - this.originX, worldZ - this.originZ);
    if (!force && dist < 400) return false;

    this.originX = worldX;
    this.originY = worldY;
    this.originZ = worldZ;
    this.originRebaseCount += 1;

    for (const rec of this.activeChunks.values()) {
      rec.group.position.set(
        rec.anchorX - this.originX,
        rec.anchorY - this.originY,
        rec.anchorZ - this.originZ,
      );
    }
    return true;
  }

  /**
   * Streams chunks around `routeS`.
   * When `syncAllDecor` is true (initial boot or debug teleport), finishes decoration for
   * the immediate visible chunks synchronously so frame 1 is never bare.
   */
  public updateStreaming(routeS: number, syncAllDecor = false): void {
    const centerIdx = getChunkIndexForRouteS(routeS);
    this.currentChunkIndex = centerIdx;

    const spec = getGraphicsPresetSpec(this.quality);
    const loadBehind = spec.chunkLoadBehind;
    const loadAhead = spec.chunkLoadAhead;
    const keepBehind = loadBehind + 1; // Hysteresis prevents thrashing on reverse/seam crossing
    const keepAhead = loadAhead + 1;

    const minLoad = Math.max(0, centerIdx - loadBehind);
    const maxLoad = Math.min(TOTAL_LOGICAL_CHUNKS - 1, centerIdx + loadAhead);
    const minKeep = Math.max(0, centerIdx - keepBehind);
    const maxKeep = Math.min(TOTAL_LOGICAL_CHUNKS - 1, centerIdx + keepAhead);

    // 1. Unload out-of-window chunks with strict ownership disposal
    for (const [idx, rec] of this.activeChunks.entries()) {
      if (idx < minKeep || idx > maxKeep) {
        this.disposeChunkRecord(rec);
        this.activeChunks.delete(idx);
      }
    }

    // 2. Priority 1: Immediately build Road + Terrain + Fences + Lake + Critical Landmarks
    // Order: current -> ahead -> behind so camera NEVER sees a missing road or empty void
    const desiredOrder: number[] = [centerIdx];
    for (let off = 1; off <= Math.max(loadAhead, loadBehind); off++) {
      if (centerIdx + off <= maxLoad) desiredOrder.push(centerIdx + off);
      if (centerIdx - off >= minLoad) desiredOrder.push(centerIdx - off);
    }

    for (const idx of desiredOrder) {
      if (!this.activeChunks.has(idx)) {
        const rec = this.buildChunkCriticalGeometry(idx);
        this.activeChunks.set(idx, rec);
        this.worldRoot.add(rec.group);
        this.decorQueue.push(idx);
      }
    }

    this.peakActiveChunkCount = Math.max(this.peakActiveChunkCount, this.activeChunks.size);

    // 3. Priority 2: Build forest & decorative undergrowth layers
    // On normal driving, process at most 1 chunk decor pass per frame to keep frame times smooth;
    // on initial boot / teleport, finish current + ahead chunks immediately.
    const maxDecorPasses = syncAllDecor ? desiredOrder.length : 1;
    let processed = 0;

    // Prioritize current and closest ahead chunks first
    this.decorQueue.sort(
      (a, b) => Math.abs(a - centerIdx) - Math.abs(b - centerIdx),
    );

    while (this.decorQueue.length > 0 && processed < maxDecorPasses) {
      const idx = this.decorQueue.shift()!;
      const rec = this.activeChunks.get(idx);
      if (!rec || rec.decorBuilt) continue;
      this.populateChunkForestAndDecor(rec);
      rec.decorBuilt = true;
      processed += 1;
    }

    // Ensure current chunk ALWAYS has its forest ready even on sudden speed spikes
    const currRec = this.activeChunks.get(centerIdx);
    if (currRec && !currRec.decorBuilt) {
      this.populateChunkForestAndDecor(currRec);
      currRec.decorBuilt = true;
    }
  }

  private nowMs(): number {
    return typeof performance !== 'undefined' ? performance.now() : Date.now();
  }

  private buildChunkCriticalGeometry(chunkIndex: number): ActiveChunkRecord {
    const t0 = this.nowMs();
    const desc = this.route.getChunkDescriptor(chunkIndex);
    const midFrame = this.route.sampleAt((desc.startS + desc.endS) * 0.5);
    const anchorX = midFrame.x;
    const anchorY = midFrame.y;
    const anchorZ = midFrame.z;

    const group = new THREE.Group();
    group.name = `Chunk_${desc.chunkId}`;
    group.position.set(
      anchorX - this.originX,
      anchorY - this.originY,
      anchorZ - this.originZ,
    );

    const ownedGeometries: THREE.BufferGeometry[] = [];
    const ownedMaterials: THREE.Material[] = [];

    // 1. Authoritative Road Deck & Gravel Shoulders (generated from the EXACT route spline)
    const roadAndShoulder = this.createRoadAndShoulderGeometries(desc, anchorX, anchorY, anchorZ);
    ownedGeometries.push(roadAndShoulder.roadGeo, roadAndShoulder.shoulderGeo);

    const roadMesh = new THREE.Mesh(
      roadAndShoulder.roadGeo,
      this.library.roadMaterials[desc.roadSurface],
    );
    roadMesh.receiveShadow = true;
    group.add(roadMesh);

    const shoulderMesh = new THREE.Mesh(
      roadAndShoulder.shoulderGeo,
      this.library.shoulderMaterial,
    );
    shoulderMesh.receiveShadow = true;
    group.add(shoulderMesh);

    // 2. Continuous Vertex-Colored Terrain Strips on both flanks (seamless C0/C1 across chunks!)
    const terrainGeo = this.createTerrainGeometry(desc, anchorX, anchorY, anchorZ);
    ownedGeometries.push(terrainGeo);
    const terrainMesh = new THREE.Mesh(terrainGeo, this.library.terrainMaterial);
    terrainMesh.receiveShadow = true;
    group.add(terrainMesh);

    // 3. Continuous Detailed Roadside Fences (left & right edges, following terrain & curvature)
    this.buildChunkFences(desc, anchorX, anchorY, anchorZ, group);

    // 4. Mile 5 Moonlit Lake Water Sheet & Shoreline Boulders (fixed story landmark)
    if (desc.hasMoonlitLake || desc.chunkIndex === 31 || desc.chunkIndex === 40) {
      // Include gentle lakeside transition tails on chunk 31 (end of M4) and chunk 40 (start of M6)
      const lakeGeo = this.createLakeWaterGeometry(desc, anchorX, anchorY, anchorZ);
      if (lakeGeo) {
        ownedGeometries.push(lakeGeo);
        const waterMesh = new THREE.Mesh(lakeGeo, this.library.lakeWaterMaterial);
        waterMesh.renderOrder = 2;
        group.add(waterMesh);
      }
    }

    // 5. Physical Roadside Milepost Signboard at start of each main mile (M01_C00 .. M11_C00)
    if (desc.localChunkIndex === 0 && desc.mileIndex >= 1 && desc.mileIndex <= 11) {
      this.buildChunkMilepost(desc, anchorX, anchorY, anchorZ, group, ownedGeometries, ownedMaterials);
    }

    // 6. Mile 11 Red Light Threshold Monolith at exact 17,702.784 m (end of chunk 87)
    if (desc.chunkIndex === 87) {
      this.buildRedLightThreshold(desc, anchorX, anchorY, anchorZ, group, ownedGeometries, ownedMaterials);
    }

    const elapsed = this.nowMs() - t0;
    this.lastChunkBuildMs = Number(elapsed.toFixed(2));
    this.maxChunkBuildMs = Math.max(this.maxChunkBuildMs, this.lastChunkBuildMs);
    this.totalChunksBuilt += 1;

    return {
      chunkIndex,
      chunkId: desc.chunkId,
      descriptor: desc,
      group,
      anchorX,
      anchorY,
      anchorZ,
      ownedGeometries,
      ownedMaterials,
      decorBuilt: false,
    };
  }

  private createRoadAndShoulderGeometries(
    desc: LogicalChunkDescriptor,
    anchorX: number,
    anchorY: number,
    anchorZ: number,
  ): { roadGeo: THREE.BufferGeometry; shoulderGeo: THREE.BufferGeometry } {
    const segs = 36; // ~5.58 m longitudinal spacing -> silky smooth curves & Mile 2 rough bumps
    const ds = desc.lengthM / segs;

    // Road cross-section: 3 vertices across (left edge, center crown, right edge)
    const roadPos = new Float32Array((segs + 1) * 3 * 3);
    const roadNorm = new Float32Array((segs + 1) * 3 * 3);
    const roadUv = new Float32Array((segs + 1) * 3 * 2);
    const roadIdx: number[] = [];

    // Shoulders: left strip (2 verts) + right strip (2 verts) = 4 verts per slice
    const shPos = new Float32Array((segs + 1) * 4 * 3);
    const shNorm = new Float32Array((segs + 1) * 4 * 3);
    const shUv = new Float32Array((segs + 1) * 4 * 2);
    const shIdx: number[] = [];

    for (let i = 0; i <= segs; i++) {
      const s = i === segs ? desc.endS : desc.startS + i * ds;
      const f = this.route.sampleAt(s);
      const halfW = f.roadWidthM * 0.5;
      const shW = f.shoulderWidthM + 0.35;
      const rxH = Math.cos(f.headingRad);
      const rzH = Math.sin(f.headingRad);

      // Continuous world-space V coordinate so textures NEVER show a seam across chunks!
      const vRoad = s * 0.125;

      const lats = [-halfW, 0, halfW];
      const uVals = [0, 0.5, 1];
      for (let k = 0; k < 3; k++) {
        const lat = lats[k];
        const wx = f.x + rxH * lat;
        const wz = f.z + rzH * lat;
        const wy = this.route.computeRoadSurfaceHeight(f, lat) + 0.015;
        const vi = i * 3 + k;
        roadPos[vi * 3] = wx - anchorX;
        roadPos[vi * 3 + 1] = wy - anchorY;
        roadPos[vi * 3 + 2] = wz - anchorZ;
        roadNorm[vi * 3] = f.ux;
        roadNorm[vi * 3 + 1] = f.uy;
        roadNorm[vi * 3 + 2] = f.uz;
        roadUv[vi * 2] = uVals[k];
        roadUv[vi * 2 + 1] = vRoad;
      }

      // Shoulders: [-halfW - shW, -halfW + 0.04, halfW - 0.04, halfW + shW]
      const shLats = [-halfW - shW, -halfW + 0.04, halfW - 0.04, halfW + shW];
      const shUs = [0, 1, 0, 1];
      for (let k = 0; k < 4; k++) {
        const lat = shLats[k];
        const wx = f.x + rxH * lat;
        const wz = f.z + rzH * lat;
        const wy = this.route.computeRoadSurfaceHeight(f, lat) - (k === 0 || k === 3 ? 0.025 : 0.005);
        const vi = i * 4 + k;
        shPos[vi * 3] = wx - anchorX;
        shPos[vi * 3 + 1] = wy - anchorY;
        shPos[vi * 3 + 2] = wz - anchorZ;
        shNorm[vi * 3] = f.ux;
        shNorm[vi * 3 + 1] = f.uy;
        shNorm[vi * 3 + 2] = f.uz;
        shUv[vi * 2] = shUs[k];
        shUv[vi * 2 + 1] = s * 0.25;
      }

      if (i < segs) {
        // Road 2 quads per slice (CCW viewed from +Y; note +i advances along -Z forward!)
        const r0 = i * 3;
        const r1 = (i + 1) * 3;
        // Left lane quad: (r0+0, r0+1, r1+0), (r0+1, r1+1, r1+0)
        roadIdx.push(r0, r0 + 1, r1, r0 + 1, r1 + 1, r1);
        // Right lane quad
        roadIdx.push(r0 + 1, r0 + 2, r1 + 1, r0 + 2, r1 + 2, r1 + 1);

        // Left & right shoulder quads
        const s0 = i * 4;
        const s1 = (i + 1) * 4;
        shIdx.push(s0, s0 + 1, s1, s0 + 1, s1 + 1, s1);
        shIdx.push(s0 + 2, s0 + 3, s1 + 2, s0 + 3, s1 + 3, s1 + 2);
      }
    }

    const roadGeo = new THREE.BufferGeometry();
    roadGeo.setAttribute('position', new THREE.BufferAttribute(roadPos, 3));
    roadGeo.setAttribute('normal', new THREE.BufferAttribute(roadNorm, 3));
    roadGeo.setAttribute('uv', new THREE.BufferAttribute(roadUv, 2));
    roadGeo.setIndex(roadIdx);
    roadGeo.computeBoundingSphere();

    const shoulderGeo = new THREE.BufferGeometry();
    shoulderGeo.setAttribute('position', new THREE.BufferAttribute(shPos, 3));
    shoulderGeo.setAttribute('normal', new THREE.BufferAttribute(shNorm, 3));
    shoulderGeo.setAttribute('uv', new THREE.BufferAttribute(shUv, 2));
    shoulderGeo.setIndex(shIdx);
    shoulderGeo.computeBoundingSphere();

    return { roadGeo, shoulderGeo };
  }

  /**
   * Generates continuous organic terrain geometry extending up to 175 m on each flank
   * (wide enough for the Mile 5 Moonlit Lake basin + far-shore forested ridge!) with
   * biome-driven vertex colors (soil, moss, shoreline gravel, basalt rock, ash).
   */
  private createTerrainGeometry(
    desc: LogicalChunkDescriptor,
    anchorX: number,
    anchorY: number,
    anchorZ: number,
  ): THREE.BufferGeometry {
    const segs = 22; // ~9.1 m longitudinal steps, shared seamlessly at chunk startS / endS
    const ds = desc.lengthM / segs;

    // Lateral profile samples (non-uniform spacing: dense near road/ditch/shoreline, wide into forest/lake)
    const isLakeZone = desc.hasMoonlitLake || desc.chunkIndex === 31 || desc.chunkIndex === 40;
    const lateralOffsets = isLakeZone
      ? [-195, -152, -110, -68, -32, -14, -6.4, -3.9, 3.9, 6.4, 14, 30, 56, 94, 138]
      : [-135, -92, -56, -30, -14, -6.4, -3.9, 3.9, 6.4, 14, 30, 56, 92, 135];

    const cols = lateralOffsets.length;
    const vertCount = (segs + 1) * cols;
    const positions = new Float32Array(vertCount * 3);
    const uvs = new Float32Array(vertCount * 2);
    const colors = new Float32Array(vertCount * 3);
    const indices: number[] = [];

    const biomeTint = new THREE.Color(desc.biome.terrainTint);
    const mossTint = new THREE.Color(desc.mileIndex === 8 ? '#2b2019' : '#2a3d28');
    const rockTint = new THREE.Color('#474c50');
    const shoreTint = new THREE.Color('#3b3c35');

    for (let i = 0; i <= segs; i++) {
      const s = i === segs ? desc.endS : desc.startS + i * ds;
      const f = this.route.sampleAt(s);
      const rxH = Math.cos(f.headingRad);
      const rzH = Math.sin(f.headingRad);

      for (let c = 0; c < cols; c++) {
        const lat = lateralOffsets[c];
        const wx = f.x + rxH * lat;
        const wz = f.z + rzH * lat;
        const wy = this.route.computeTerrainElevation(f, lat, wx, wz);

        const vi = i * cols + c;
        positions[vi * 3] = wx - anchorX;
        positions[vi * 3 + 1] = wy - anchorY;
        positions[vi * 3 + 2] = wz - anchorZ;

        // World-space continuous tiling UVs -> zero seam across chunks!
        uvs[vi * 2] = lat * 0.14;
        uvs[vi * 2 + 1] = s * 0.14;

        // Rich organic vertex color variation (soil / moss / shoreline / steep rock)
        const n = 0.5 + 0.5 * fbm2D(wx * 0.055, wz * 0.055, this.route.terrainSeedHash + 99, 2);
        _color.copy(biomeTint).lerp(mossTint, n * 0.55);
        if (Math.abs(lat) < 7.0) {
          _color.lerp(shoreTint, 0.35);
        } else if (wy - f.y > 4.5) {
          _color.lerp(rockTint, Math.min(0.65, (wy - f.y - 4.5) * 0.1));
        } else if (isLakeZone && lat < -12 && wy < this.route.lake.waterLevelY + 0.6) {
          _color.lerp(shoreTint, 0.6);
        }
        colors[vi * 3] = _color.r;
        colors[vi * 3 + 1] = _color.g;
        colors[vi * 3 + 2] = _color.b;
      }

      if (i < segs) {
        for (let c = 0; c < cols - 1; c++) {
          const a = i * cols + c;
          const b = a + 1;
          const d = (i + 1) * cols + c;
          const e = d + 1;
          indices.push(a, b, d, b, e, d);
        }
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    geo.computeBoundingSphere();
    return geo;
  }

  /**
   * Builds continuous detailed roadside fences on BOTH sides of the road.
   * Connects seamlessly across chunk boundaries (posts placed at exact startS..endS)
   * and follows terrain elevation + road curvature cleanly with InstancedMesh!
   */
  private buildChunkFences(
    desc: LogicalChunkDescriptor,
    anchorX: number,
    anchorY: number,
    anchorZ: number,
    group: THREE.Group,
  ): void {
    const postSpacingM = 4.2;
    const spans = Math.max(12, Math.round(desc.lengthM / postSpacingM));
    const actualDs = desc.lengthM / spans;

    const postCount = (spans + 1) * 2;
    const railCount = spans * 2 * 2; // 2 rails per span (upper + lower) × 2 sides
    const wireCount = spans * 2;

    const fenceMat = this.library.fenceMaterials[desc.fenceStyle];
    const postInst = new THREE.InstancedMesh(this.library.fencePostGeo, fenceMat, postCount);
    const railInst = new THREE.InstancedMesh(this.library.fenceRailGeo, fenceMat, railCount);
    const wireInst = new THREE.InstancedMesh(
      this.library.fenceWireGeo,
      this.library.fenceWireMaterial,
      wireCount,
    );

    const rng = new SeededRng(`${this.route.seed}:fence:${desc.chunkIndex}`);
    let pIdx = 0;
    let rIdx = 0;
    let wIdx = 0;

    for (const side of [-1, 1] as const) {
      let prevX = 0;
      let prevY = 0;
      let prevZ = 0;

      for (let i = 0; i <= spans; i++) {
        const s = i === spans ? desc.endS : desc.startS + i * actualDs;
        const f = this.route.sampleAt(s);
        const rxH = Math.cos(f.headingRad);
        const rzH = Math.sin(f.headingRad);
        const lat = side * f.fenceOffsetM;
        const wx = f.x + rxH * lat;
        const wz = f.z + rzH * lat;
        const groundY = this.route.computeTerrainElevation(f, lat, wx, wz);
        const roadY = this.route.computeRoadSurfaceHeight(f, side * (f.roadWidthM * 0.5 + f.shoulderWidthM));
        const baseY = Math.max(groundY, roadY - 0.18);

        const lx = wx - anchorX;
        const ly = baseY - anchorY;
        const lz = wz - anchorZ;

        // Subtle weathered post lean (strictly 0 on seam boundary posts i===0 and i===spans for exact seam match!)
        const isBoundary = i === 0 || i === spans;
        const leanX = isBoundary ? 0 : rng.range(-0.045, 0.045);
        const leanZ = isBoundary ? 0 : rng.range(-0.045, 0.045);

        _dummy.position.set(lx, ly, lz);
        _dummy.rotation.set(leanX, -f.headingRad, leanZ);
        _dummy.scale.set(1, isBoundary ? 1 : rng.range(0.95, 1.05), 1);
        _dummy.updateMatrix();
        postInst.setMatrixAt(pIdx++, _dummy.matrix);

        if (i > 0) {
          // Connect upper rail (y+0.96), lower rail (y+0.50), and top tension wire (y+1.22)
          for (const railHeight of [0.96, 0.5]) {
            _pA.set(prevX, prevY + railHeight, prevZ);
            _pB.set(lx, ly + railHeight, lz);
            _mid.copy(_pA).add(_pB).multiplyScalar(0.5);
            _dir.copy(_pB).sub(_pA);
            const segLen = _dir.length();
            if (segLen > 0.01) {
              _dir.divideScalar(segLen);
              _quat.setFromUnitVectors(_zAxis, _dir);
              _dummy.position.copy(_mid);
              _dummy.quaternion.copy(_quat);
              _dummy.scale.set(1, 1, segLen);
              _dummy.updateMatrix();
              railInst.setMatrixAt(rIdx++, _dummy.matrix);
            }
          }

          _pA.set(prevX, prevY + 1.22, prevZ);
          _pB.set(lx, ly + 1.22, lz);
          _mid.copy(_pA).add(_pB).multiplyScalar(0.5);
          _dir.copy(_pB).sub(_pA);
          const wLen = _dir.length();
          if (wLen > 0.01) {
            _dir.divideScalar(wLen);
            _quat.setFromUnitVectors(_zAxis, _dir);
            _dummy.position.copy(_mid);
            _dummy.quaternion.copy(_quat);
            _dummy.scale.set(1, 1, wLen);
            _dummy.updateMatrix();
            wireInst.setMatrixAt(wIdx++, _dummy.matrix);
          }
        }

        prevX = lx;
        prevY = ly;
        prevZ = lz;
      }
    }

    postInst.count = pIdx;
    railInst.count = rIdx;
    wireInst.count = wIdx;
    postInst.instanceMatrix.needsUpdate = true;
    railInst.instanceMatrix.needsUpdate = true;
    wireInst.instanceMatrix.needsUpdate = true;
    postInst.castShadow = true;
    postInst.receiveShadow = true;
    railInst.receiveShadow = true;
    postInst.computeBoundingSphere();
    railInst.computeBoundingSphere();
    wireInst.computeBoundingSphere();

    group.add(postInst, railInst, wireInst);
  }

  /**
   * Builds the Mile 5 Moonlit Lake water plane strictly outside the left roadside fence.
   * Follows road curvature seamlessly without ever intersecting the playable highway.
   */
  private createLakeWaterGeometry(
    desc: LogicalChunkDescriptor,
    anchorX: number,
    anchorY: number,
    anchorZ: number,
  ): THREE.BufferGeometry | null {
    const segs = 18;
    const cols = 10;
    const ds = desc.lengthM / segs;
    const waterY = this.route.lake.waterLevelY;
    const innerEdgeLat = -(desc.startFrame.fenceOffsetM + this.route.lake.shorelineOffsetFromRoadEdgeM - 3.5);
    const outerEdgeLat = innerEdgeLat - this.route.lake.widthM;

    const vertCount = (segs + 1) * cols;
    const positions = new Float32Array(vertCount * 3);
    const normals = new Float32Array(vertCount * 3);
    const uvs = new Float32Array(vertCount * 2);
    const indices: number[] = [];

    for (let i = 0; i <= segs; i++) {
      const s = i === segs ? desc.endS : desc.startS + i * ds;
      const f = this.route.sampleAt(s);
      const rxH = Math.cos(f.headingRad);
      const rzH = Math.sin(f.headingRad);

      for (let c = 0; c < cols; c++) {
        const u = c / (cols - 1);
        const lat = outerEdgeLat + (innerEdgeLat - outerEdgeLat) * u;
        const wx = f.x + rxH * lat;
        const wz = f.z + rzH * lat;
        const vi = i * cols + c;
        positions[vi * 3] = wx - anchorX;
        positions[vi * 3 + 1] = waterY - anchorY;
        positions[vi * 3 + 2] = wz - anchorZ;
        normals[vi * 3] = 0;
        normals[vi * 3 + 1] = 1;
        normals[vi * 3 + 2] = 0;
        uvs[vi * 2] = u * 8;
        uvs[vi * 2 + 1] = s * 0.05;
      }

      if (i < segs) {
        for (let c = 0; c < cols - 1; c++) {
          const a = i * cols + c;
          const b = a + 1;
          const d = (i + 1) * cols + c;
          const e = d + 1;
          indices.push(a, b, d, b, e, d);
        }
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    geo.computeBoundingSphere();
    return geo;
  }

  private buildChunkMilepost(
    desc: LogicalChunkDescriptor,
    anchorX: number,
    anchorY: number,
    anchorZ: number,
    group: THREE.Group,
    ownedGeometries: THREE.BufferGeometry[],
    ownedMaterials: THREE.Material[],
  ): void {
    const signTex = this.mileSignTextures.get(desc.mileIndex);
    if (!signTex) return;

    const s = Math.min(desc.endS - 10, desc.startS + 26);
    const f = this.route.sampleAt(s);
    const rxH = Math.cos(f.headingRad);
    const rzH = Math.sin(f.headingRad);
    const lat = f.fenceOffsetM - 0.32;
    const wx = f.x + rxH * lat;
    const wz = f.z + rzH * lat;
    const wy = this.route.computeRoadSurfaceHeight(f, f.roadWidthM * 0.5 + f.shoulderWidthM);

    const postGroup = new THREE.Group();
    const postGeo = new THREE.CylinderGeometry(0.055, 0.075, 2.55, 6);
    const boardGeo = new THREE.BoxGeometry(1.05, 1.05, 0.07);
    const reflGeo = new THREE.BoxGeometry(0.16, 0.36, 0.08);
    ownedGeometries.push(postGeo, boardGeo, reflGeo);

    const postMat = new THREE.MeshStandardMaterial({
      color: 0x3b3f44,
      roughness: 0.68,
      metalness: 0.42,
    });
    const boardMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: signTex,
      roughness: 0.48,
      metalness: 0.1,
    });
    const reflMat = new THREE.MeshStandardMaterial({
      color: 0xd92626,
      emissive: 0x991616,
      emissiveIntensity: 0.9,
      roughness: 0.25,
    });
    ownedMaterials.push(postMat, boardMat, reflMat);

    const post = new THREE.Mesh(postGeo, postMat);
    post.position.y = 1.275;
    const board = new THREE.Mesh(boardGeo, boardMat);
    board.position.set(0, 2.15, 0.05);
    const refl = new THREE.Mesh(reflGeo, reflMat);
    refl.position.set(0, 1.15, 0.055);

    postGroup.add(post, board, refl);
    postGroup.position.set(wx - anchorX, wy - anchorY - 0.05, wz - anchorZ);
    postGroup.rotation.y = -f.headingRad - 0.16;
    group.add(postGroup);
  }

  private buildRedLightThreshold(
    desc: LogicalChunkDescriptor,
    anchorX: number,
    anchorY: number,
    anchorZ: number,
    group: THREE.Group,
    ownedGeometries: THREE.BufferGeometry[],
    ownedMaterials: THREE.Material[],
  ): void {
    const f = this.route.sampleAt(CANONICAL_ELEVEN_MILES_METERS - 2.0);
    const portal = new THREE.Group();

    const pillarGeo = new THREE.BoxGeometry(1.35, 14.5, 1.5);
    const lintelGeo = new THREE.BoxGeometry(12.8, 1.8, 1.7);
    const coreGeo = new THREE.CircleGeometry(4.8, 24);
    ownedGeometries.push(pillarGeo, lintelGeo, coreGeo);

    const pillarMat = new THREE.MeshStandardMaterial({
      color: 0x1e0609,
      roughness: 0.8,
      metalness: 0.2,
    });
    const coreMat = new THREE.MeshBasicMaterial({
      color: 0xff1e2d,
      transparent: true,
      opacity: 0.92,
    });
    ownedMaterials.push(pillarMat, coreMat);

    const leftP = new THREE.Mesh(pillarGeo, pillarMat);
    leftP.position.set(-5.4, 7.2, 0);
    const rightP = new THREE.Mesh(pillarGeo, pillarMat);
    rightP.position.set(5.4, 7.2, 0);
    const lintel = new THREE.Mesh(lintelGeo, pillarMat);
    lintel.position.set(0, 14.2, 0);
    const coreDisc = new THREE.Mesh(coreGeo, coreMat);
    coreDisc.position.set(0, 6.2, 0.25);

    const light = new THREE.PointLight(0xff1929, 55, 180, 1.3);
    light.position.set(0, 6.0, 5.5);

    portal.add(leftP, rightP, lintel, coreDisc, light);
    portal.position.set(f.x - anchorX, f.y - anchorY, f.z - anchorZ);
    portal.rotation.y = -f.headingRad;
    group.add(portal);
  }

  /**
   * Priority 2: Populates layered, noise-clustered forest & natural undergrowth for one chunk.
   * - Near layer (5.5 - 24 m): 4 detailed composite tree species (pine, spruce, birch, dead snag),
   *   multi-frond ferns, woodland shrubs, mossy boulders, and fallen logs.
   * - Mid layer (22 - 64 m): Instanced varied tree groves clustered by coherent 2D FBM noise.
   * - Far layer (62 - 135 m & Mile 5 far shore): Organic sculpted canopy ridge silhouettes.
   */
  private populateChunkForestAndDecor(rec: ActiveChunkRecord): void {
    const t0 = this.nowMs();
    const desc = rec.descriptor;
    const biome = desc.biome;
    const spec = getGraphicsPresetSpec(this.quality);
    const densityMult = spec.foliageDensityMult;
    const rng = new SeededRng(
      `${this.route.generatorVersion}:${this.route.seed}:decor:${desc.chunkIndex}`,
    );

    const pineMats: THREE.Matrix4[] = [];
    const pineCols: THREE.Color[] = [];
    const spruceMats: THREE.Matrix4[] = [];
    const spruceCols: THREE.Color[] = [];
    const birchMats: THREE.Matrix4[] = [];
    const birchCols: THREE.Color[] = [];
    const snagMats: THREE.Matrix4[] = [];
    const midMats: THREE.Matrix4[] = [];
    const midCols: THREE.Color[] = [];
    const farMats: THREE.Matrix4[] = [];
    const farCols: THREE.Color[] = [];
    const fernMats: THREE.Matrix4[] = [];
    const fernCols: THREE.Color[] = [];
    const shrubMats: THREE.Matrix4[] = [];
    const shrubCols: THREE.Color[] = [];
    const rockMats: THREE.Matrix4[] = [];
    const logMats: THREE.Matrix4[] = [];

    const wPine = biome.speciesWeights.pine;
    const wSpruce = wPine + biome.speciesWeights.spruce;
    const wBirch = wSpruce + biome.speciesWeights.birch;

    const foliageBase = new THREE.Color(biome.foliageTint);
    const birchLeafBase = new THREE.Color(desc.mileIndex === 9 ? '#525b55' : '#4a5a3a');
    const farBase = new THREE.Color(biome.foliageTint).multiplyScalar(0.62);

    // Helper to check if a point falls inside Mile 5 lake water (never spawn trees inside the water!)
    const isInLakeWater = (s: number, lat: number, fenceOff: number): boolean => {
      if (!desc.hasMoonlitLake && desc.chunkIndex !== 31 && desc.chunkIndex !== 40) return false;
      if (lat >= -(fenceOff + 4.5)) return false;
      const waterInner = -(fenceOff + this.route.lake.shorelineOffsetFromRoadEdgeM - 2.0);
      const waterOuter = waterInner - this.route.lake.widthM * 0.72;
      return lat < waterInner && lat > waterOuter && s >= this.route.lake.startS - 110 && s <= this.route.lake.endS + 110;
    };

    // 1. Near Forest Layer (5.5 - 24 m outside road edge, organic clustered groves)
    const nearTarget = Math.round(52 * biome.forestDensity * densityMult);
    for (let attempt = 0; attempt < nearTarget * 2 && (pineMats.length + spruceMats.length + birchMats.length + snagMats.length) < nearTarget; attempt++) {
      const s = rng.range(desc.startS + 2, desc.endS - 2);
      const side = rng.next() < 0.5 ? -1 : 1;
      // During Mile 5, keep the left lakeside shoreline open with only occasional scenic framing trees
      if (desc.hasMoonlitLake && side < 0 && rng.next() < 0.84) continue;

      const f = this.route.sampleAt(s);
      const distOut = f.fenceOffsetM + rng.range(1.6, 19.5);
      const lat = side * distOut;
      if (isInLakeWater(s, lat, f.fenceOffsetM)) continue;

      const rxH = Math.cos(f.headingRad);
      const rzH = Math.sin(f.headingRad);
      const wx = f.x + rxH * lat;
      const wz = f.z + rzH * lat;

      // Natural organic grove clustering via 2D FBM noise (never uniform random grid!)
      const groveNoise = fbm2D(wx * 0.042, wz * 0.042, this.route.decorSeedHash, 2);
      if (groveNoise < -0.28 && rng.next() < 0.75) continue;

      const wy = this.route.computeTerrainElevation(f, lat, wx, wz);
      const scale = biome.treeHeightScale * rng.range(0.76, 1.34);
      const leanX = rng.range(-0.075, 0.075);
      const leanZ = rng.range(-0.075, 0.075);

      _dummy.position.set(wx - rec.anchorX, wy - rec.anchorY - 0.14, wz - rec.anchorZ);
      _dummy.rotation.set(leanX, rng.range(0, Math.PI * 2), leanZ);
      _dummy.scale.set(scale * rng.range(0.9, 1.12), scale, scale * rng.range(0.9, 1.12));
      _dummy.updateMatrix();
      const mat = _dummy.matrix.clone();

      const pick = rng.next();
      const tintShift = rng.range(-0.08, 0.09);
      if (pick < wPine) {
        pineMats.push(mat);
        pineCols.push(foliageBase.clone().offsetHSL(tintShift * 0.25, 0, tintShift));
      } else if (pick < wSpruce) {
        spruceMats.push(mat);
        spruceCols.push(foliageBase.clone().offsetHSL(tintShift * 0.2, 0.03, tintShift - 0.02));
      } else if (pick < wBirch) {
        birchMats.push(mat);
        birchCols.push(birchLeafBase.clone().offsetHSL(tintShift * 0.4, 0, tintShift));
      } else {
        snagMats.push(mat);
      }
    }

    // 2. Middle Forest Layer (22 - 66 m outside road edge)
    const midTarget = Math.round(74 * biome.forestDensity * densityMult);
    for (let attempt = 0; attempt < midTarget * 2 && midMats.length < midTarget; attempt++) {
      const s = rng.range(desc.startS, desc.endS);
      const side = rng.next() < 0.5 ? -1 : 1;
      if (desc.hasMoonlitLake && side < 0) continue; // Keep lake water clear; far-shore ridge handles left horizon

      const f = this.route.sampleAt(s);
      const lat = side * (f.fenceOffsetM + rng.range(19, 62));
      const rxH = Math.cos(f.headingRad);
      const rzH = Math.sin(f.headingRad);
      const wx = f.x + rxH * lat;
      const wz = f.z + rzH * lat;

      const cluster = fbm2D(wx * 0.032, wz * 0.032, this.route.decorSeedHash + 503, 2);
      if (cluster < -0.22 && rng.next() < 0.72) continue;

      const wy = this.route.computeTerrainElevation(f, lat, wx, wz);
      const scale = biome.treeHeightScale * rng.range(0.85, 1.48);

      _dummy.position.set(wx - rec.anchorX, wy - rec.anchorY - 0.22, wz - rec.anchorZ);
      _dummy.rotation.set(rng.range(-0.05, 0.05), rng.range(0, Math.PI * 2), rng.range(-0.05, 0.05));
      _dummy.scale.set(scale * rng.range(0.92, 1.15), scale, scale * rng.range(0.92, 1.15));
      _dummy.updateMatrix();
      midMats.push(_dummy.matrix.clone());
      midCols.push(foliageBase.clone().offsetHSL(0, 0, rng.range(-0.06, 0.06)));
    }

    // 3. Far Canopy Silhouette Ridges (66 - 125 m flanks + Mile 5 far-shore wooded skyline)
    const farSteps = spec.farRidgeSteps;
    for (let i = 0; i < farSteps; i++) {
      const s = desc.startS + ((i + 0.5) / farSteps) * desc.lengthM;
      const f = this.route.sampleAt(s);
      const rxH = Math.cos(f.headingRad);
      const rzH = Math.sin(f.headingRad);

      for (const side of [-1, 1] as const) {
        const isLakeFarShore = desc.hasMoonlitLake && side < 0;
        const dist = isLakeFarShore
          ? f.fenceOffsetM + this.route.lake.shorelineOffsetFromRoadEdgeM + this.route.lake.widthM * 0.82 + rng.range(2, 18)
          : f.fenceOffsetM + rng.range(64, 108);
        const lat = side * dist;
        const wx = f.x + rxH * lat;
        const wz = f.z + rzH * lat;
        const wy = this.route.computeTerrainElevation(f, lat, wx, wz);

        _dummy.position.set(wx - rec.anchorX, wy - rec.anchorY - 0.8, wz - rec.anchorZ);
        _dummy.rotation.set(0, -f.headingRad + rng.range(-0.35, 0.35), 0);
        const sScale = isLakeFarShore ? rng.range(1.35, 1.85) : rng.range(1.1, 1.65);
        _dummy.scale.set(sScale, sScale * rng.range(0.9, 1.25), sScale);
        _dummy.updateMatrix();
        farMats.push(_dummy.matrix.clone());
        farCols.push(
          (isLakeFarShore ? new THREE.Color('#14252c') : farBase)
            .clone()
            .offsetHSL(0, 0, rng.range(-0.04, 0.04)),
        );
      }
    }

    // 4. Undergrowth: Ferns, Woodland Shrubs, Mossy Boulders & Fallen Logs (Near Corridor)
    const fernTarget = Math.round(58 * biome.undergrowthDensity * densityMult);
    for (let i = 0; i < fernTarget; i++) {
      const s = rng.range(desc.startS + 1, desc.endS - 1);
      const side = rng.next() < 0.5 ? -1 : 1;
      const f = this.route.sampleAt(s);
      const lat = side * (f.fenceOffsetM + rng.range(0.55, 13.5));
      if (isInLakeWater(s, lat, f.fenceOffsetM)) continue;

      const rxH = Math.cos(f.headingRad);
      const rzH = Math.sin(f.headingRad);
      const wx = f.x + rxH * lat;
      const wz = f.z + rzH * lat;
      const wy = this.route.computeTerrainElevation(f, lat, wx, wz);

      _dummy.position.set(wx - rec.anchorX, wy - rec.anchorY - 0.03, wz - rec.anchorZ);
      _dummy.rotation.set(0, rng.range(0, Math.PI * 2), 0);
      _dummy.scale.setScalar(rng.range(0.75, 1.45));
      _dummy.updateMatrix();
      fernMats.push(_dummy.matrix.clone());
      fernCols.push(foliageBase.clone().offsetHSL(0.02, 0.05, rng.range(0.02, 0.1)));
    }

    const shrubTarget = Math.round(32 * biome.undergrowthDensity * densityMult);
    for (let i = 0; i < shrubTarget; i++) {
      const s = rng.range(desc.startS + 1, desc.endS - 1);
      const side = rng.next() < 0.5 ? -1 : 1;
      const f = this.route.sampleAt(s);
      const lat = side * (f.fenceOffsetM + rng.range(0.85, 16.5));
      if (isInLakeWater(s, lat, f.fenceOffsetM)) continue;

      const rxH = Math.cos(f.headingRad);
      const rzH = Math.sin(f.headingRad);
      const wx = f.x + rxH * lat;
      const wz = f.z + rzH * lat;
      const wy = this.route.computeTerrainElevation(f, lat, wx, wz);

      _dummy.position.set(wx - rec.anchorX, wy - rec.anchorY - 0.08, wz - rec.anchorZ);
      _dummy.rotation.set(0, rng.range(0, Math.PI * 2), 0);
      const sc = rng.range(0.72, 1.42);
      _dummy.scale.set(sc * rng.range(0.85, 1.25), sc, sc * rng.range(0.85, 1.25));
      _dummy.updateMatrix();
      shrubMats.push(_dummy.matrix.clone());
      shrubCols.push(foliageBase.clone().offsetHSL(0, 0.02, rng.range(-0.04, 0.06)));
    }

    const rockTarget = Math.round(22 * biome.rockDensity * densityMult);
    for (let i = 0; i < rockTarget; i++) {
      const s = rng.range(desc.startS + 2, desc.endS - 2);
      const side = rng.next() < 0.5 ? -1 : 1;
      const f = this.route.sampleAt(s);
      const maxDist = desc.hasMoonlitLake && side < 0 ? this.route.lake.shorelineOffsetFromRoadEdgeM + 2.5 : 18;
      const lat = side * (f.fenceOffsetM + rng.range(0.75, maxDist));
      const rxH = Math.cos(f.headingRad);
      const rzH = Math.sin(f.headingRad);
      const wx = f.x + rxH * lat;
      const wz = f.z + rzH * lat;
      const wy = this.route.computeTerrainElevation(f, lat, wx, wz);

      _dummy.position.set(wx - rec.anchorX, wy - rec.anchorY - 0.14, wz - rec.anchorZ);
      _dummy.rotation.set(rng.range(-0.2, 0.2), rng.range(0, Math.PI * 2), rng.range(-0.2, 0.2));
      const rSc = rng.range(0.42, 1.65);
      _dummy.scale.set(rSc * rng.range(0.8, 1.3), rSc * rng.range(0.65, 1.05), rSc * rng.range(0.8, 1.25));
      _dummy.updateMatrix();
      rockMats.push(_dummy.matrix.clone());
    }

    const logTarget = Math.round(6 * biome.forestDensity * densityMult);
    for (let i = 0; i < logTarget; i++) {
      const s = rng.range(desc.startS + 5, desc.endS - 5);
      const side = rng.next() < 0.5 ? -1 : 1;
      const f = this.route.sampleAt(s);
      const lat = side * (f.fenceOffsetM + rng.range(2.2, 14.5));
      if (isInLakeWater(s, lat, f.fenceOffsetM)) continue;
      const rxH = Math.cos(f.headingRad);
      const rzH = Math.sin(f.headingRad);
      const wx = f.x + rxH * lat;
      const wz = f.z + rzH * lat;
      const wy = this.route.computeTerrainElevation(f, lat, wx, wz);

      _dummy.position.set(wx - rec.anchorX, wy - rec.anchorY - 0.06, wz - rec.anchorZ);
      _dummy.rotation.set(0, rng.range(0, Math.PI * 2), 0);
      _dummy.scale.setScalar(rng.range(0.82, 1.28));
      _dummy.updateMatrix();
      logMats.push(_dummy.matrix.clone());
    }

    // 5. Commit InstancedMeshes to chunk group using shared library geometries & materials
    const barkMat =
      desc.mileIndex === 8 || desc.mileIndex === 11
        ? this.library.barkCharredMaterial
        : this.library.barkDarkMaterial;

    this.addInstanced(rec.group, this.library.pineTrunkGeo, barkMat, pineMats, undefined, true);
    this.addInstanced(rec.group, this.library.pineFoliageGeo, this.library.foliageConiferMaterial, pineMats, pineCols);

    this.addInstanced(rec.group, this.library.spruceTrunkGeo, barkMat, spruceMats, undefined, true);
    this.addInstanced(rec.group, this.library.spruceFoliageGeo, this.library.foliageConiferMaterial, spruceMats, spruceCols);

    this.addInstanced(rec.group, this.library.birchTrunkGeo, this.library.barkBirchMaterial, birchMats, undefined, true);
    this.addInstanced(rec.group, this.library.birchFoliageGeo, this.library.foliageBirchMaterial, birchMats, birchCols);

    this.addInstanced(rec.group, this.library.snagTrunkGeo, barkMat, snagMats, undefined, true);

    this.addInstanced(rec.group, this.library.midTreeTrunkGeo, barkMat, midMats);
    this.addInstanced(rec.group, this.library.midTreeFoliageGeo, this.library.foliageConiferMaterial, midMats, midCols);

    this.addInstanced(rec.group, this.library.farCanopyClusterGeo, this.library.farCanopyMaterial, farMats, farCols);
    this.addInstanced(rec.group, this.library.fernGeo, this.library.undergrowthMaterial, fernMats, fernCols);
    this.addInstanced(rec.group, this.library.shrubGeo, this.library.undergrowthMaterial, shrubMats, shrubCols);
    this.addInstanced(rec.group, this.library.rockGeo, this.library.rockMaterial, rockMats);
    this.addInstanced(rec.group, this.library.fallenLogGeo, barkMat, logMats);

    const elapsed = this.nowMs() - t0;
    this.lastChunkBuildMs = Number(elapsed.toFixed(2));
    this.maxChunkBuildMs = Math.max(this.maxChunkBuildMs, this.lastChunkBuildMs);
  }

  private addInstanced(
    group: THREE.Group,
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    matrices: THREE.Matrix4[],
    colors?: THREE.Color[],
    castShadow = false,
  ): void {
    if (matrices.length === 0) return;
    const inst = new THREE.InstancedMesh(geo, mat, matrices.length);
    for (let i = 0; i < matrices.length; i++) {
      inst.setMatrixAt(i, matrices[i]);
      if (colors && colors[i]) {
        inst.setColorAt(i, colors[i]);
      }
    }
    inst.instanceMatrix.needsUpdate = true;
    if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
    inst.castShadow = castShadow;
    inst.receiveShadow = castShadow;
    inst.computeBoundingSphere();
    group.add(inst);
  }

  private disposeChunkRecord(rec: ActiveChunkRecord): void {
    this.worldRoot.remove(rec.group);
    // Dispose InstancedMesh instance buffers without touching shared library geometry/material
    rec.group.traverse((obj) => {
      if (obj instanceof THREE.InstancedMesh) {
        obj.dispose();
      }
    });
    for (const g of rec.ownedGeometries) g.dispose();
    for (const m of rec.ownedMaterials) m.dispose();
    rec.ownedGeometries.length = 0;
    rec.ownedMaterials.length = 0;
    this.totalChunksDisposed += 1;
  }

  public clearAllChunks(): void {
    for (const rec of this.activeChunks.values()) {
      this.disposeChunkRecord(rec);
    }
    this.activeChunks.clear();
    this.decorQueue.length = 0;
  }

  public getDiagnostics(): StreamingDiagnostics {
    const loadedIds = Array.from(this.activeChunks.values())
      .sort((a, b) => a.chunkIndex - b.chunkIndex)
      .map((r) => r.chunkId);
    return {
      activeChunkCount: this.activeChunks.size,
      peakActiveChunkCount: this.peakActiveChunkCount,
      loadedChunkIds: loadedIds,
      pendingDecorChunks: this.decorQueue.length,
      lastChunkBuildMs: this.lastChunkBuildMs,
      maxChunkBuildMs: this.maxChunkBuildMs,
      totalChunksBuilt: this.totalChunksBuilt,
      totalChunksDisposed: this.totalChunksDisposed,
      renderOriginX: Number(this.originX.toFixed(1)),
      renderOriginY: Number(this.originY.toFixed(1)),
      renderOriginZ: Number(this.originZ.toFixed(1)),
      renderOriginRebaseCount: this.originRebaseCount,
      graphicsQuality: this.quality,
    };
  }

  public dispose(): void {
    this.clearAllChunks();
  }
}

export { _baseColor, _up, CANONICAL_TOTAL_JOURNEY_METERS };
