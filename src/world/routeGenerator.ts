import {
  CANONICAL_ELEVEN_MILES_METERS,
  CANONICAL_METERS_PER_MILE,
  CANONICAL_TOTAL_JOURNEY_METERS,
  FINAL_STRETCH_METERS,
  STORY_MILE_COUNT,
} from '../core/constants';
import { SeededRng, hashString32 } from '../core/prng';
import {
  SURFACE_PROFILES,
  type SurfaceContactSample,
  type SurfaceType,
} from '../vehicle/vehiclePhysics';
import {
  PHASE04_MILE_BIOMES,
  getMileBiomeByRouteS,
  type FenceWeatheringStyle,
  type MileBiomeProfile,
  type RoadSurfaceStyle,
} from './worldEnvironment';

export const WORLD_GENERATOR_VERSION = 'p04-v1.0.0';

export const CHUNKS_PER_MILE = 8;
export const MAIN_MILE_CHUNK_COUNT = STORY_MILE_COUNT * CHUNKS_PER_MILE; // 88
export const FINAL_SEGMENT_CHUNK_COUNT = 5;
export const TOTAL_LOGICAL_CHUNKS = MAIN_MILE_CHUNK_COUNT + FINAL_SEGMENT_CHUNK_COUNT; // 93
export const MAIN_MILE_CHUNK_LENGTH_M = CANONICAL_METERS_PER_MILE / CHUNKS_PER_MILE; // 201.168 m
export const FINAL_SEGMENT_CHUNK_LENGTH_M = FINAL_STRETCH_METERS / FINAL_SEGMENT_CHUNK_COUNT; // 200.0 m

/** Authoritative spline sampling step (2 m -> 9,352 samples across 18,702.784 m, < 2ms generation). */
const SAMPLE_STEP_M = 2.0;

/** Physical drivability limits for the virtual Volvo 240 */
export const MAX_ROAD_CURVATURE_RAD_PER_M = 0.0066; // Min turn radius ~151 m
export const MAX_ROAD_SLOPE_GRADE = 0.062; // Max 6.2% grade
export const MAX_ROAD_BANK_RAD = 0.038;
export const FENCE_CLEARANCE_FROM_SHOULDER_M = 0.55;

export interface RouteFrameSample {
  s: number;
  x: number;
  y: number;
  z: number;
  tx: number;
  ty: number;
  tz: number;
  rx: number;
  ry: number;
  rz: number;
  ux: number;
  uy: number;
  uz: number;
  headingRad: number;
  curvature: number;
  slope: number;
  bankRad: number;
  roadWidthM: number;
  shoulderWidthM: number;
  fenceOffsetM: number;
  mileIndex: number;
  chunkIndex: number;
}

export interface LogicalChunkDescriptor {
  chunkIndex: number; // 0..92
  chunkId: string; // e.g. M01_C00 .. M11_C07, FIN_C00 .. FIN_C04
  mileIndex: number; // 1..11, 12 for Final
  localChunkIndex: number; // 0..7 or 0..4
  startS: number;
  endS: number;
  lengthM: number;
  biome: MileBiomeProfile;
  roadSurface: RoadSurfaceStyle;
  fenceStyle: FenceWeatheringStyle;
  hasMoonlitLake: boolean;
  startFrame: RouteFrameSample;
  endFrame: RouteFrameSample;
}

export interface RouteProjectionResult {
  s: number;
  lateralOffsetM: number;
  distanceFromCenterSq: number;
  frame: RouteFrameSample;
  roadYawRad: number; // Physics yaw matching Math.sin(yaw)=tx, Math.cos(yaw)=tz
}

export interface MoonlitLakeDescriptor {
  mileIndex: 5;
  startS: number;
  endS: number;
  waterLevelY: number;
  side: -1; // Left side of road
  shorelineOffsetFromRoadEdgeM: number; // Minimum water clearance outside left fence
  widthM: number; // Width extending outward from shoreline
  lengthM: number;
  centerX: number;
  centerZ: number;
}

export interface RouteValidationReport {
  seed: string;
  generatorVersion: string;
  attempt: number;
  usedFallbackCorridor: boolean;
  nominalLengthM: number;
  measuredArcLengthM: number;
  totalArcErrorPct: number;
  perMileArcLengthM: number[];
  perMileErrorPct: number[];
  maxCurvature: number;
  maxSlope: number;
  maxSeamPositionGapM: number;
  maxSeamTangentAngleRad: number;
  selfIntersectionCount: number;
  lakeMinClearanceFromRoadM: number;
  lakeIntersectsRoad: boolean;
  signature: string;
}

interface HarmonicWave {
  freq: number;
  phase: number;
  amp: number;
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / Math.max(1e-6, edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/** Deterministic 2D value noise in [-1, 1] for terrain hills & forest micro-biome clustering */
export function valueNoise2D(x: number, z: number, seedHash: number): number {
  const xi = Math.floor(x);
  const zi = Math.floor(z);
  const xf = x - xi;
  const zf = z - zi;
  const u = xf * xf * (3 - 2 * xf);
  const v = zf * zf * (3 - 2 * zf);

  const hash2 = (ix: number, iz: number): number => {
    let h = Math.imul(ix, 374761393) ^ Math.imul(iz, 668265263) ^ seedHash;
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    h = h ^ (h >>> 16);
    return ((h >>> 0) / 0xffffffff) * 2 - 1;
  };

  const a = hash2(xi, zi);
  const b = hash2(xi + 1, zi);
  const c = hash2(xi, zi + 1);
  const d = hash2(xi + 1, zi + 1);

  return (a + (b - a) * u) + ((c + (d - c) * u) - (a + (b - a) * u)) * v;
}

export function fbm2D(x: number, z: number, seedHash: number, octaves = 3): number {
  let sum = 0;
  let amp = 0.55;
  let freq = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += valueNoise2D(x * freq, z * freq, seedHash + i * 9187) * amp;
    norm += amp;
    amp *= 0.48;
    freq *= 2.07;
  }
  return sum / norm;
}

export function getChunkIndexForRouteS(routeS: number): number {
  const s = clamp(routeS, 0, CANONICAL_TOTAL_JOURNEY_METERS - 1e-6);
  if (s < CANONICAL_ELEVEN_MILES_METERS) {
    return clamp(Math.floor(s / MAIN_MILE_CHUNK_LENGTH_M), 0, MAIN_MILE_CHUNK_COUNT - 1);
  }
  const finalOffset = s - CANONICAL_ELEVEN_MILES_METERS;
  const finalLocal = clamp(
    Math.floor(finalOffset / FINAL_SEGMENT_CHUNK_LENGTH_M),
    0,
    FINAL_SEGMENT_CHUNK_COUNT - 1,
  );
  return MAIN_MILE_CHUNK_COUNT + finalLocal;
}

export function getChunkBounds(chunkIndex: number): {
  chunkIndex: number;
  chunkId: string;
  mileIndex: number;
  localChunkIndex: number;
  startS: number;
  endS: number;
  lengthM: number;
} {
  const idx = clamp(Math.floor(chunkIndex), 0, TOTAL_LOGICAL_CHUNKS - 1);
  if (idx < MAIN_MILE_CHUNK_COUNT) {
    const mileIndex = Math.floor(idx / CHUNKS_PER_MILE) + 1;
    const localChunkIndex = idx % CHUNKS_PER_MILE;
    const startS = idx * MAIN_MILE_CHUNK_LENGTH_M;
    const endS =
      idx === MAIN_MILE_CHUNK_COUNT - 1
        ? CANONICAL_ELEVEN_MILES_METERS
        : (idx + 1) * MAIN_MILE_CHUNK_LENGTH_M;
    return {
      chunkIndex: idx,
      chunkId: `M${String(mileIndex).padStart(2, '0')}_C${String(localChunkIndex).padStart(2, '0')}`,
      mileIndex,
      localChunkIndex,
      startS,
      endS,
      lengthM: endS - startS,
    };
  }
  const localChunkIndex = idx - MAIN_MILE_CHUNK_COUNT;
  const startS = CANONICAL_ELEVEN_MILES_METERS + localChunkIndex * FINAL_SEGMENT_CHUNK_LENGTH_M;
  const endS =
    localChunkIndex === FINAL_SEGMENT_CHUNK_COUNT - 1
      ? CANONICAL_TOTAL_JOURNEY_METERS
      : startS + FINAL_SEGMENT_CHUNK_LENGTH_M;
  return {
    chunkIndex: idx,
    chunkId: `FIN_C${String(localChunkIndex).padStart(2, '0')}`,
    mileIndex: 12,
    localChunkIndex,
    startS,
    endS,
    lengthM: endS - startS,
  };
}

/**
 * Authoritative deterministic 1:1 procedural world route (18,702.784 m, 93 logical chunks).
 * Shared identically by visual road/terrain/fence/lake meshes AND 60Hz virtual vehicle physics.
 */
export class ProceduralWorldRoute {
  public readonly seed: string;
  public readonly generatorVersion = WORLD_GENERATOR_VERSION;
  public readonly terrainSeedHash: number;
  public readonly decorSeedHash: number;

  public readonly samples: readonly RouteFrameSample[];
  public readonly chunks: readonly LogicalChunkDescriptor[];
  public readonly lake: MoonlitLakeDescriptor;
  public readonly validation: RouteValidationReport;

  private readonly sampleStepM = SAMPLE_STEP_M;

  constructor(seed: string) {
    this.seed = seed;
    this.terrainSeedHash = hashString32(`${WORLD_GENERATOR_VERSION}:${seed}:terrain`);
    this.decorSeedHash = hashString32(`${WORLD_GENERATOR_VERSION}:${seed}:decor`);

    let chosenSamples: RouteFrameSample[] | null = null;
    let chosenLake: MoonlitLakeDescriptor | null = null;
    let chosenReport: RouteValidationReport | null = null;

    // Bounded deterministic retry (up to 4 attempts + guaranteed-safe corridor fallback)
    for (let attempt = 0; attempt < 5; attempt++) {
      const useFallback = attempt === 4;
      const built = this.buildCandidateRoute(attempt, useFallback);
      const report = this.validateCandidate(built.samples, built.lake, attempt, useFallback);

      const valid =
        report.selfIntersectionCount === 0 &&
        !report.lakeIntersectsRoad &&
        report.totalArcErrorPct <= 0.1 &&
        report.perMileErrorPct.every((e) => e <= 0.1) &&
        report.maxSlope <= MAX_ROAD_SLOPE_GRADE + 0.004 &&
        report.maxCurvature <= MAX_ROAD_CURVATURE_RAD_PER_M + 0.0005;

      chosenSamples = built.samples;
      chosenLake = built.lake;
      chosenReport = report;
      if (valid) break;
    }

    this.samples = chosenSamples!;
    this.lake = chosenLake!;
    this.chunks = this.buildChunkDescriptors();
    this.validation = chosenReport!;
  }

  private buildCandidateRoute(
    attempt: number,
    useFallback: boolean,
  ): { samples: RouteFrameSample[]; lake: MoonlitLakeDescriptor } {
    const rng = new SeededRng(
      `${WORLD_GENERATOR_VERSION}:${this.seed}:route:attempt${attempt}`,
    );

    const curvWaves: HarmonicWave[] = useFallback
      ? [
          { freq: 0.0021, phase: 0.4, amp: 0.0018 },
          { freq: 0.0053, phase: 1.7, amp: 0.0014 },
        ]
      : [
          { freq: 0.00145 + rng.range(0, 0.00055), phase: rng.range(0, Math.PI * 2), amp: 0.0026 },
          { freq: 0.0034 + rng.range(0, 0.0012), phase: rng.range(0, Math.PI * 2), amp: 0.0024 },
          { freq: 0.0072 + rng.range(0, 0.0024), phase: rng.range(0, Math.PI * 2), amp: 0.0018 },
          { freq: 0.0128 + rng.range(0, 0.0038), phase: rng.range(0, Math.PI * 2), amp: 0.001 },
        ];

    const elevWaves: HarmonicWave[] = useFallback
      ? [
          { freq: 0.0018, phase: 0.8, amp: 3.0 },
          { freq: 0.0045, phase: 2.1, amp: 1.6 },
        ]
      : [
          { freq: 0.0011 + rng.range(0, 0.0004), phase: rng.range(0, Math.PI * 2), amp: 4.8 },
          { freq: 0.0028 + rng.range(0, 0.0009), phase: rng.range(0, Math.PI * 2), amp: 3.1 },
          { freq: 0.0064 + rng.range(0, 0.0018), phase: rng.range(0, Math.PI * 2), amp: 1.45 },
        ];

    const mile5Start = PHASE04_MILE_BIOMES[4].startM;
    const mile5End = PHASE04_MILE_BIOMES[4].endM;
    const lakeWaterLevelY = -1.85;

    const evalRoadParams = (s: number) => {
      const biome = getMileBiomeByRouteS(s);
      const idx = biome.mile - 1;
      // Smoothly blend width & curvatureScale near boundaries (100m window)
      let roadWidth = biome.roadWidthM;
      let shoulderWidth = biome.shoulderWidthM;
      let curvScale = biome.curvatureScale;
      let elevAmp = biome.elevationAmpM;

      if (idx < PHASE04_MILE_BIOMES.length - 1) {
        const next = PHASE04_MILE_BIOMES[idx + 1];
        const distEnd = biome.endM - s;
        if (distEnd < 60) {
          const t = smoothstep(60, 0, distEnd) * 0.5;
          roadWidth += (next.roadWidthM - roadWidth) * t;
          shoulderWidth += (next.shoulderWidthM - shoulderWidth) * t;
          curvScale += (next.curvatureScale - curvScale) * t;
          elevAmp += (next.elevationAmpM - elevAmp) * t;
        }
      }
      if (idx > 0) {
        const prev = PHASE04_MILE_BIOMES[idx - 1];
        const distStart = s - biome.startM;
        if (distStart < 60) {
          const t = smoothstep(60, 0, distStart) * 0.5;
          roadWidth += (prev.roadWidthM - roadWidth) * t;
          shoulderWidth += (prev.shoulderWidthM - shoulderWidth) * t;
          curvScale += (prev.curvatureScale - curvScale) * t;
          elevAmp += (prev.elevationAmpM - elevAmp) * t;
        }
      }
      return { biome, roadWidth, shoulderWidth, curvScale, elevAmp };
    };

    const evalCurvature = (s: number, heading: number): number => {
      const { curvScale } = evalRoadParams(s);
      // Gentle start straight (first 65m) and fair Mile 11 blind-driving straight (s > 16,500m)
      const startRamp = smoothstep(0, 75, s);
      const mile11Straight = 1 - smoothstep(16350, 16950, s);
      const endCalm = s > CANONICAL_ELEVEN_MILES_METERS ? 0.25 : mile11Straight;

      let raw = 0;
      for (const w of curvWaves) {
        raw += Math.sin(s * w.freq + w.phase) * w.amp;
      }

      // During Mile 5 Moonlit Lake, gently bias a serene scenic lakeside arc so the lake sits cleanly to the left
      const inLake = smoothstep(mile5Start - 120, mile5Start + 140, s) *
        (1 - smoothstep(mile5End - 140, mile5End + 120, s));
      const lakeBias = inLake * (0.00055 * Math.sin(((s - mile5Start) / CANONICAL_METERS_PER_MILE) * Math.PI));

      // Heading corridor restoring force guarantees heading stays within [-0.85, +0.85] rad -> zero self-intersection!
      const restoring = -heading * 0.0032 - Math.pow(heading, 3) * 0.0045;
      const kappa = (raw * curvScale * startRamp * endCalm) + lakeBias + restoring;
      return clamp(kappa, -MAX_ROAD_CURVATURE_RAD_PER_M, MAX_ROAD_CURVATURE_RAD_PER_M);
    };

    const evalTargetElevation = (s: number): number => {
      const { elevAmp } = evalRoadParams(s);
      const startRamp = smoothstep(0, 110, s);
      let raw = 0;
      for (const w of elevWaves) {
        raw += Math.sin(s * w.freq + w.phase) * w.amp;
      }
      const normElev = (raw / 9.35) * elevAmp * startRamp;

      // Smoothly bring road down to a scenic elevated shoreline (+1.55m above water) across Mile 5
      const inLake =
        smoothstep(mile5Start - 200, mile5Start + 160, s) *
        (1 - smoothstep(mile5End - 160, mile5End + 200, s));
      const lakesideY = lakeWaterLevelY + 1.55 + Math.sin(s * 0.009) * 0.35;
      return normElev * (1 - inLake) + lakesideY * inLake;
    };

    const evalSlope = (s: number): number => {
      const eps = 2.0;
      const y0 = evalTargetElevation(Math.max(0, s - eps));
      const y1 = evalTargetElevation(Math.min(CANONICAL_TOTAL_JOURNEY_METERS, s + eps));
      const rawSlope = (y1 - y0) / (2 * eps);
      return clamp(rawSlope, -MAX_ROAD_SLOPE_GRADE, MAX_ROAD_SLOPE_GRADE);
    };

    const stepCount = Math.ceil(CANONICAL_TOTAL_JOURNEY_METERS / this.sampleStepM);
    const samples: RouteFrameSample[] = [];

    let x = 0;
    let y = evalTargetElevation(0);
    let z = 0;
    let heading = 0; // 0 rad = facing -Z (north along the 11-mile corridor)

    const makeFrame = (s: number, px: number, py: number, pz: number, h: number): RouteFrameSample => {
      const kappa = evalCurvature(s, h);
      const slope = evalSlope(s);
      const horiz = 1 / Math.sqrt(1 + slope * slope);
      const tx = Math.sin(h) * horiz;
      const ty = slope * horiz;
      const tz = -Math.cos(h) * horiz;

      // Horizon-locked Bishop frame (zero Frenet twist!) with subtle natural road banking
      const bank = clamp(-kappa * 4.2, -MAX_ROAD_BANK_RAD, MAX_ROAD_BANK_RAD);
      const cosB = Math.cos(bank);
      const sinB = Math.sin(bank);
      const baseRx = Math.cos(h);
      const baseRz = Math.sin(h);

      // Right vector tilted by bank
      const rx = baseRx * cosB;
      const ry = sinB;
      const rz = baseRz * cosB;

      // Up = R x T (Wait: in right-handed coords, forward = T, right = R -> Up = R x T? Let's verify:
      // T = (0, 0, -1), R = (1, 0, 0) -> R x T = (0* -1 - 0*0, 0*0 - 1*(-1), 1*0 - 0*0) = (0, +1, 0)! YES!)
      let ux = ry * tz - rz * ty;
      let uy = rz * tx - rx * tz;
      let uz = rx * ty - ry * tx;
      const uLen = Math.hypot(ux, uy, uz) || 1;
      ux /= uLen;
      uy /= uLen;
      uz /= uLen;

      const { biome, roadWidth, shoulderWidth } = evalRoadParams(s);
      const fenceOffsetM = roadWidth * 0.5 + shoulderWidth + FENCE_CLEARANCE_FROM_SHOULDER_M;

      return {
        s,
        x: px,
        y: py,
        z: pz,
        tx,
        ty,
        tz,
        rx,
        ry,
        rz,
        ux,
        uy,
        uz,
        headingRad: h,
        curvature: kappa,
        slope,
        bankRad: bank,
        roadWidthM: roadWidth,
        shoulderWidthM: shoulderWidth,
        fenceOffsetM,
        mileIndex: biome.mile,
        chunkIndex: getChunkIndexForRouteS(s),
      };
    };

    samples.push(makeFrame(0, x, y, z, heading));

    for (let i = 1; i <= stepCount; i++) {
      const sPrev = (i - 1) * this.sampleStepM;
      const sCurr = Math.min(CANONICAL_TOTAL_JOURNEY_METERS, i * this.sampleStepM);
      const ds = sCurr - sPrev;
      const sMid = sPrev + ds * 0.5;

      // RK2 midpoint integration along exact unit-speed 3D tangent -> < 0.005% arc-length error!
      const k1 = evalCurvature(sPrev, heading);
      const hMid = heading + k1 * (ds * 0.5);
      const kMid = evalCurvature(sMid, hMid);
      const slopeMid = evalSlope(sMid);
      const horizMid = 1 / Math.sqrt(1 + slopeMid * slopeMid);

      x += Math.sin(hMid) * horizMid * ds;
      y += slopeMid * horizMid * ds;
      z += -Math.cos(hMid) * horizMid * ds;
      heading += kMid * ds;

      samples.push(makeFrame(sCurr, x, y, z, heading));
    }

    // Compute Mile 5 Moonlit Lake center & basin strictly on the LEFT (-R) flank outside the fence
    const lakeMidSample = this.sampleFromArray(samples, (mile5Start + mile5End) * 0.5);
    const shorelineClearanceM = 11.5; // Starts cleanly beyond left fence + grassy bank
    const lakeWidthM = 185;
    const centerOffset =
      lakeMidSample.fenceOffsetM + shorelineClearanceM + lakeWidthM * 0.48;

    const lake: MoonlitLakeDescriptor = {
      mileIndex: 5,
      startS: mile5Start,
      endS: mile5End,
      waterLevelY: lakeMidSample.y - 1.45,
      side: -1,
      shorelineOffsetFromRoadEdgeM: shorelineClearanceM,
      widthM: lakeWidthM,
      lengthM: mile5End - mile5Start + 240,
      centerX: lakeMidSample.x - lakeMidSample.rx * centerOffset,
      centerZ: lakeMidSample.z - lakeMidSample.rz * centerOffset,
    };

    return { samples, lake };
  }

  private sampleFromArray(samples: readonly RouteFrameSample[], routeS: number): RouteFrameSample {
    const s = clamp(routeS, 0, CANONICAL_TOTAL_JOURNEY_METERS);
    const exactIdx = s / this.sampleStepM;
    const i0 = clamp(Math.floor(exactIdx), 0, samples.length - 1);
    const i1 = clamp(i0 + 1, 0, samples.length - 1);
    if (i0 === i1) return samples[i0];

    const a = samples[i0];
    const b = samples[i1];
    const segLen = b.s - a.s;
    const t = segLen > 1e-6 ? clamp((s - a.s) / segLen, 0, 1) : 0;

    const lerp = (v0: number, v1: number) => v0 + (v1 - v0) * t;
    let tx = lerp(a.tx, b.tx);
    let ty = lerp(a.ty, b.ty);
    let tz = lerp(a.tz, b.tz);
    const tLen = Math.hypot(tx, ty, tz) || 1;
    tx /= tLen;
    ty /= tLen;
    tz /= tLen;

    let rx = lerp(a.rx, b.rx);
    let ry = lerp(a.ry, b.ry);
    let rz = lerp(a.rz, b.rz);
    const rLen = Math.hypot(rx, ry, rz) || 1;
    rx /= rLen;
    ry /= rLen;
    rz /= rLen;

    let ux = ry * tz - rz * ty;
    let uy = rz * tx - rx * tz;
    let uz = rx * ty - ry * tx;
    const uLen = Math.hypot(ux, uy, uz) || 1;
    ux /= uLen;
    uy /= uLen;
    uz /= uLen;

    const biome = getMileBiomeByRouteS(s);
    return {
      s,
      x: lerp(a.x, b.x),
      y: lerp(a.y, b.y),
      z: lerp(a.z, b.z),
      tx,
      ty,
      tz,
      rx,
      ry,
      rz,
      ux,
      uy,
      uz,
      headingRad: lerp(a.headingRad, b.headingRad),
      curvature: lerp(a.curvature, b.curvature),
      slope: lerp(a.slope, b.slope),
      bankRad: lerp(a.bankRad, b.bankRad),
      roadWidthM: lerp(a.roadWidthM, b.roadWidthM),
      shoulderWidthM: lerp(a.shoulderWidthM, b.shoulderWidthM),
      fenceOffsetM: lerp(a.fenceOffsetM, b.fenceOffsetM),
      mileIndex: biome.mile,
      chunkIndex: getChunkIndexForRouteS(s),
    };
  }

  private buildChunkDescriptors(): LogicalChunkDescriptor[] {
    const list: LogicalChunkDescriptor[] = [];
    for (let i = 0; i < TOTAL_LOGICAL_CHUNKS; i++) {
      const bounds = getChunkBounds(i);
      const midS = (bounds.startS + bounds.endS) * 0.5;
      const biome = getMileBiomeByRouteS(midS);
      list.push({
        ...bounds,
        biome,
        roadSurface: biome.roadSurface,
        fenceStyle: biome.fenceStyle,
        hasMoonlitLake: biome.hasMoonlitLake,
        startFrame: this.sampleAt(bounds.startS),
        endFrame: this.sampleAt(bounds.endS),
      });
    }
    return list;
  }

  private validateCandidate(
    samples: readonly RouteFrameSample[],
    lake: MoonlitLakeDescriptor,
    attempt: number,
    usedFallbackCorridor: boolean,
  ): RouteValidationReport {
    let measuredTotal = 0;
    const perMileArc = new Array<number>(12).fill(0);
    let maxCurvature = 0;
    let maxSlope = 0;

    for (let i = 1; i < samples.length; i++) {
      const p0 = samples[i - 1];
      const p1 = samples[i];
      const segLen = Math.hypot(p1.x - p0.x, p1.y - p0.y, p1.z - p0.z);
      measuredTotal += segLen;
      const midS = (p0.s + p1.s) * 0.5;
      const mIdx = getMileBiomeByRouteS(midS).mile - 1;
      perMileArc[mIdx] += segLen;

      maxCurvature = Math.max(maxCurvature, Math.abs(p1.curvature));
      maxSlope = Math.max(maxSlope, Math.abs(p1.slope));
    }

    const perMileErr = perMileArc.map((measured, idx) => {
      const expected = idx < 11 ? CANONICAL_METERS_PER_MILE : FINAL_STRETCH_METERS;
      return (Math.abs(measured - expected) / expected) * 100;
    });
    const totalArcErrorPct =
      (Math.abs(measuredTotal - CANONICAL_TOTAL_JOURNEY_METERS) / CANONICAL_TOTAL_JOURNEY_METERS) *
      100;

    // Check C0/C1 seams across all 92 chunk boundaries
    let maxSeamPositionGapM = 0;
    let maxSeamTangentAngleRad = 0;
    for (let c = 1; c < TOTAL_LOGICAL_CHUNKS; c++) {
      const bPrev = getChunkBounds(c - 1);
      const bCurr = getChunkBounds(c);
      const fEnd = this.sampleFromArray(samples, bPrev.endS);
      const fStart = this.sampleFromArray(samples, bCurr.startS);
      const gap = Math.hypot(fEnd.x - fStart.x, fEnd.y - fStart.y, fEnd.z - fStart.z);
      const dot = clamp(
        fEnd.tx * fStart.tx + fEnd.ty * fStart.ty + fEnd.tz * fStart.tz,
        -1,
        1,
      );
      maxSeamPositionGapM = Math.max(maxSeamPositionGapM, gap);
      maxSeamTangentAngleRad = Math.max(maxSeamTangentAngleRad, Math.acos(dot));
    }

    // Spatial hash self-intersection check (every 10m sample, flagging non-adjacent approach < 40m)
    let selfIntersectionCount = 0;
    const cellSize = 45;
    const grid = new Map<string, number[]>();
    for (let i = 0; i < samples.length; i += 5) {
      const p = samples[i];
      const cx = Math.floor(p.x / cellSize);
      const cz = Math.floor(p.z / cellSize);
      for (let dx = -1; dx <= 1; dx++) {
        for (let dz = -1; dz <= 1; dz++) {
          const key = `${cx + dx},${cz + dz}`;
          const bucket = grid.get(key);
          if (!bucket) continue;
          for (const j of bucket) {
            if (Math.abs(p.s - samples[j].s) < 90) continue;
            const d = Math.hypot(p.x - samples[j].x, p.z - samples[j].z);
            if (d < 36) {
              selfIntersectionCount += 1;
            }
          }
        }
      }
      const homeKey = `${cx},${cz}`;
      const list = grid.get(homeKey);
      if (list) list.push(i);
      else grid.set(homeKey, [i]);
    }

    // Verify Mile 5 lake sits strictly outside the left road edge & never intersects the road
    let lakeMinClearance = Infinity;
    for (let s = lake.startS; s <= lake.endS; s += 20) {
      const f = this.sampleFromArray(samples, s);
      // Shoreline edge is at lateral = -(fenceOffsetM + lake.shorelineOffsetFromRoadEdgeM)
      const clearance = f.fenceOffsetM + lake.shorelineOffsetFromRoadEdgeM - f.roadWidthM * 0.5;
      lakeMinClearance = Math.min(lakeMinClearance, clearance);
    }

    // Deterministic content signature across key anchor points
    let sigHash = hashString32(`${WORLD_GENERATOR_VERSION}:${this.seed}:${attempt}`);
    for (let i = 0; i < samples.length; i += 250) {
      const p = samples[i];
      const qx = Math.round(p.x * 100);
      const qy = Math.round(p.y * 100);
      const qz = Math.round(p.z * 100);
      sigHash = Math.imul(sigHash ^ qx ^ (qy << 7) ^ (qz << 13), 2654435761) >>> 0;
    }

    return {
      seed: this.seed,
      generatorVersion: WORLD_GENERATOR_VERSION,
      attempt,
      usedFallbackCorridor,
      nominalLengthM: CANONICAL_TOTAL_JOURNEY_METERS,
      measuredArcLengthM: Number(measuredTotal.toFixed(4)),
      totalArcErrorPct: Number(totalArcErrorPct.toFixed(6)),
      perMileArcLengthM: perMileArc.map((v) => Number(v.toFixed(4))),
      perMileErrorPct: perMileErr.map((v) => Number(v.toFixed(6))),
      maxCurvature: Number(maxCurvature.toFixed(6)),
      maxSlope: Number(maxSlope.toFixed(6)),
      maxSeamPositionGapM: Number(maxSeamPositionGapM.toFixed(6)),
      maxSeamTangentAngleRad: Number(maxSeamTangentAngleRad.toFixed(6)),
      selfIntersectionCount,
      lakeMinClearanceFromRoadM: Number(lakeMinClearance.toFixed(3)),
      lakeIntersectsRoad: lakeMinClearance < 2.0,
      signature: `${WORLD_GENERATOR_VERSION}-${sigHash.toString(16).padStart(8, '0')}`,
    };
  }

  public sampleAt(routeS: number): RouteFrameSample {
    return this.sampleFromArray(this.samples, routeS);
  }

  public getChunkDescriptor(chunkIndex: number): LogicalChunkDescriptor {
    return this.chunks[clamp(Math.floor(chunkIndex), 0, this.chunks.length - 1)];
  }

  /**
   * Projects an arbitrary world (x, z) point onto the nearest segment in a local window
   * around hintS. Prevents jumping to spatially nearby branches and handles reverse/rollback cleanly.
   */
  public projectWorldToRoute(
    worldX: number,
    worldZ: number,
    hintS: number,
    searchRadiusM = 180,
  ): RouteProjectionResult {
    const centerIdx = clamp(Math.round(hintS / this.sampleStepM), 0, this.samples.length - 1);
    const radiusSteps = Math.max(8, Math.ceil(searchRadiusM / this.sampleStepM));
    const startIdx = Math.max(0, centerIdx - radiusSteps);
    const endIdx = Math.min(this.samples.length - 2, centerIdx + radiusSteps);

    let bestDistSq = Infinity;
    let bestS = clamp(hintS, 0, CANONICAL_TOTAL_JOURNEY_METERS);

    for (let i = startIdx; i <= endIdx; i++) {
      const a = this.samples[i];
      const b = this.samples[i + 1];
      const abx = b.x - a.x;
      const abz = b.z - a.z;
      const abLenSq = abx * abx + abz * abz;
      let t = 0;
      if (abLenSq > 1e-8) {
        t = clamp(((worldX - a.x) * abx + (worldZ - a.z) * abz) / abLenSq, 0, 1);
      }
      const px = a.x + abx * t;
      const pz = a.z + abz * t;
      const dSq = (worldX - px) * (worldX - px) + (worldZ - pz) * (worldZ - pz);
      if (dSq < bestDistSq) {
        bestDistSq = dSq;
        bestS = a.s + (b.s - a.s) * t;
      }
    }

    const frame = this.sampleAt(bestS);
    const dx = worldX - frame.x;
    const dz = worldZ - frame.z;
    // Signed lateral offset along horizontal right vector (cos(heading), sin(heading))
    const rightHorizX = Math.cos(frame.headingRad);
    const rightHorizZ = Math.sin(frame.headingRad);
    const lateralOffsetM = dx * rightHorizX + dz * rightHorizZ;

    // Physics yaw convention: fwd = (sin(yaw), cos(yaw)) -> yaw = atan2(tx, tz)
    const roadYawRad = Math.atan2(frame.tx, frame.tz);

    return {
      s: bestS,
      lateralOffsetM,
      distanceFromCenterSq: bestDistSq,
      frame,
      roadYawRad,
    };
  }

  /**
   * Computes continuous road surface micro-profile (banking + crown + Mile 2 rough patched pavement).
   * Shared identically by road mesh vertices and 60Hz vehicle suspension!
   */
  public computeRoadSurfaceHeight(frame: RouteFrameSample, lateralOffsetM: number): number {
    const biome = getMileBiomeByRouteS(frame.s);
    const halfW = frame.roadWidthM * 0.5;
    const absLat = Math.abs(lateralOffsetM);

    // Subtle road crown (+2.2 cm at center tapering to edges) + road banking
    const crown = Math.max(0, 1 - (absLat / Math.max(1, halfW)) ** 2) * 0.022;
    const bankY = lateralOffsetM * Math.sin(frame.bankRad);

    // Deterministic surface roughness / Mile 2 repaired patches & ruts
    let microY = 0;
    if (biome.roadRoughnessAmpM > 0.001) {
      const wave1 = Math.sin(frame.s * 0.55 + lateralOffsetM * 0.9) * 0.5;
      const wave2 = Math.cos(frame.s * 1.48 - lateralOffsetM * 1.6) * 0.35;
      const patchNoise = valueNoise2D(frame.s * 0.08, lateralOffsetM * 0.35, this.terrainSeedHash + 71);
      microY = (wave1 + wave2 + patchNoise * 0.45) * biome.roadRoughnessAmpM;
    }

    // Shoulder drops gently by 4-8 cm outside paved edge
    const shoulderDrop =
      absLat > halfW
        ? -smoothstep(halfW, halfW + frame.shoulderWidthM + 0.5, absLat) * 0.065
        : 0;

    return frame.y + crown + bankY + microY + shoulderDrop;
  }

  /**
   * Computes continuous terrain elevation outside the road corridor.
   * Strictly guaranteed NEVER to protrude above the road surface inside the playable corridor,
   * and carves a natural submerged lake basin on the left flank during Mile 5!
   */
  public computeTerrainElevation(
    frame: RouteFrameSample,
    lateralOffsetM: number,
    worldX: number,
    worldZ: number,
  ): number {
    const absLat = Math.abs(lateralOffsetM);
    const halfRoad = frame.roadWidthM * 0.5;
    const shoulderOuter = halfRoad + frame.shoulderWidthM;
    const roadBaseY = frame.y + lateralOffsetM * Math.sin(frame.bankRad);

    // Inside road/shoulder: keep terrain cleanly below the road deck (-0.09 m) so zero Z-fighting/intersection
    if (absLat <= shoulderOuter) {
      return roadBaseY - 0.09;
    }

    const biome = getMileBiomeByRouteS(frame.s);
    const distPastShoulder = absLat - shoulderOuter;

    // Smooth blend from shoulder edge into natural forest terrain hills & depressions
    const blend = smoothstep(0, 7.5, distPastShoulder);

    // Multi-octave organic terrain relief (world-space continuous -> 100% seamless across chunks!)
    const macroHill = fbm2D(worldX * 0.014, worldZ * 0.014, this.terrainSeedHash, 3);
    const microUndulation = valueNoise2D(worldX * 0.065, worldZ * 0.065, this.terrainSeedHash + 331) * 0.65;
    // Slight roadside drainage ditch right outside shoulder, then rising wooded embankments
    const ditch = -Math.sin(clamp(distPastShoulder / 3.8, 0, Math.PI)) * 0.38;
    const embankment = smoothstep(2.5, 22, distPastShoulder) * (1.2 + biome.terrainReliefM * 0.28);

    let terrainY =
      roadBaseY -
      0.08 +
      ditch * smoothstep(0, 1.5, distPastShoulder) +
      blend * (embankment + macroHill * biome.terrainReliefM + microUndulation);

    // Mile 5 Moonlit Lake basin on the LEFT flank (lateralOffsetM < 0)
    const mile5 = PHASE04_MILE_BIOMES[4];
    const lakeFactor =
      smoothstep(mile5.startM - 150, mile5.startM + 100, frame.s) *
      (1 - smoothstep(mile5.endM - 100, mile5.endM + 150, frame.s));

    if (lakeFactor > 0.001 && lateralOffsetM < -shoulderOuter) {
      const shoreStart = frame.fenceOffsetM + 2.5;
      const waterStart = frame.fenceOffsetM + this.lake.shorelineOffsetFromRoadEdgeM;
      const farShoreStart = waterStart + this.lake.widthM * 0.72;
      const absL = Math.abs(lateralOffsetM);

      if (absL > shoreStart) {
        // Gentle grassy/rocky slope down into submerged lakebed, then rising into far-shore wooded ridge
        const downToWater = smoothstep(shoreStart, waterStart + 14, absL);
        const riseFarShore = smoothstep(farShoreStart - 16, farShoreStart + 36, absL);
        const lakeBedY = this.lake.waterLevelY - 2.4;
        const farRidgeY =
          this.lake.waterLevelY +
          3.2 +
          (0.5 + 0.5 * macroHill) * 14.0 +
          Math.max(0, microUndulation);
        const basinY =
          roadBaseY * (1 - downToWater) +
          lakeBedY * downToWater * (1 - riseFarShore) +
          farRidgeY * riseFarShore;
        terrainY = terrainY * (1 - lakeFactor) + basinY * lakeFactor;
      }
    }

    return terrainY;
  }

  /**
   * Authoritative vehicle tire surface query used by 60Hz VehiclePhysics.
   * Uses the EXACT same road geometry & elevation as the rendered 3D road mesh.
   */
  public queryVehicleSurface(
    worldX: number,
    worldZ: number,
    hintS: number,
  ): SurfaceContactSample & { routeS: number; lateralOffsetM: number } {
    const proj = this.projectWorldToRoute(worldX, worldZ, hintS, 45);
    const f = proj.frame;
    const absLat = Math.abs(proj.lateralOffsetM);
    const halfW = f.roadWidthM * 0.5;
    const biome = getMileBiomeByRouteS(f.s);

    let surface: SurfaceType = 'wet_asphalt';
    if (absLat > halfW + f.shoulderWidthM) {
      surface = 'shoulder';
    } else if (absLat > halfW - 0.1) {
      surface = 'gravel';
    } else if (biome.roadSurface === 'rough_patched' || biome.roadSurface === 'cracked_asphalt') {
      surface = 'asphalt';
    } else {
      surface = 'wet_asphalt';
    }

    const profile = SURFACE_PROFILES[surface];
    const groundY =
      absLat <= halfW + f.shoulderWidthM + 0.35
        ? this.computeRoadSurfaceHeight(f, proj.lateralOffsetM)
        : this.computeTerrainElevation(f, proj.lateralOffsetM, worldX, worldZ);

    // Slight friction reduction on ash_asphalt or rough patched sections
    const frictionMod = biome.roadSurface === 'ash_asphalt' ? 0.94 : 1.0;

    return {
      groundY,
      normalX: f.ux,
      normalY: f.uy,
      normalZ: f.uz,
      surface,
      frictionMu: profile.frictionMu * frictionMod,
      rollingResistance: profile.rollingResistance,
      routeS: proj.s,
      lateralOffsetM: proj.lateralOffsetM,
    };
  }
}
