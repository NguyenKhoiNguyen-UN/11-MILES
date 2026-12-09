import {
  CANONICAL_ELEVEN_MILES_METERS,
  CANONICAL_METERS_PER_MILE,
  CANONICAL_TOTAL_JOURNEY_METERS,
} from '../core/constants';

export type RoadSurfaceStyle = 'damp_asphalt' | 'rough_patched' | 'cracked_asphalt' | 'ash_asphalt';

export type FenceWeatheringStyle = 'weathered_timber' | 'mossy_post_rail' | 'charred_post' | 'lake_guardrail';

export interface MileBiomeProfile {
  mile: number; // 1..11, 12 = Final Stretch
  id: string;
  label: string;
  startM: number;
  endM: number;
  /** Transition half-width in meters at the start boundary (50..150m full width; smaller for abrupt story shifts). */
  entryTransitionWidthM: number;
  /** Preserve crisp story atmosphere on entry (e.g., Mile 5 Lake, Mile 6 Ravine, Mile 8 Furnace). */
  abruptEntry: boolean;

  // Atmospheric & lighting
  fogColor: string;
  skyColor: string;
  horizonColor: string;
  fogDensity: number;
  hemiSkyColor: string;
  hemiGroundColor: string;
  hemiIntensity: number;
  moonColor: string;
  moonIntensity: number;
  ambientTempC: number;

  // Road geometry & surface
  roadWidthM: number; // Working width 5.6 - 6.4 m
  shoulderWidthM: number; // Working shoulder 0.75 - 0.95 m per side
  curvatureScale: number;
  elevationAmpM: number;
  roadSurface: RoadSurfaceStyle;
  roadRoughnessAmpM: number; // Micro-undulation / rough patch height amplitude
  centerLineVisibility: number; // 0..1 worn markings
  asphaltTint: string;
  fenceStyle: FenceWeatheringStyle;

  // Terrain & Forest ecology
  terrainReliefM: number; // Hill/depression amplitude beside road
  terrainTint: string;
  forestDensity: number; // 0.35..1.25 relative tree count
  undergrowthDensity: number; // 0.25..1.25 ferns/shrubs/grass
  rockDensity: number; // 0.2..1.2 boulders/outcrops
  treeHeightScale: number;
  speciesWeights: {
    pine: number;
    spruce: number;
    birch: number;
    snag: number;
  };
  foliageTint: string;
  barkTint: string;

  // Landmark & audio hooks for Phase 05 Story Director
  hasMoonlitLake: boolean;
  audioProfile: string;
  windIntensity: number; // 0..1
  insectOrWaterMix: number; // 0..1 (lake shoreline ambience in Mile 5)
  emberParticleMix: number; // 0..1 (Mile 8 / Mile 11 embers)
}

export interface BlendedWorldEnvironment {
  mileIndex: number;
  nextMileIndex: number;
  blendAlpha: number;
  fogColorHex: number;
  skyColorHex: number;
  horizonColorHex: number;
  fogDensity: number;
  hemiSkyHex: number;
  hemiGroundHex: number;
  hemiIntensity: number;
  moonColorHex: number;
  moonIntensity: number;
  ambientTempC: number;
  windIntensity: number;
  waterAmbienceMix: number;
  emberParticleMix: number;
  foliageTintHex: number;
  asphaltTintHex: number;
  audioProfile: string;
  lakeVisibility: number;
}

export const PHASE04_MILE_BIOMES: readonly MileBiomeProfile[] = [
  {
    mile: 1,
    id: 'mile_01',
    label: 'Mile 01 · Frost Pines',
    startM: 0,
    endM: CANONICAL_METERS_PER_MILE * 1,
    entryTransitionWidthM: 80,
    abruptEntry: false,
    fogColor: '#0e1722',
    skyColor: '#070c14',
    horizonColor: '#132030',
    fogDensity: 0.0115,
    hemiSkyColor: '#364f6e',
    hemiGroundColor: '#0b120e',
    hemiIntensity: 0.42,
    moonColor: '#9db8db',
    moonIntensity: 0.48,
    ambientTempC: -4,
    roadWidthM: 6.2,
    shoulderWidthM: 0.85,
    curvatureScale: 0.72,
    elevationAmpM: 4.5,
    roadSurface: 'damp_asphalt',
    roadRoughnessAmpM: 0.012,
    centerLineVisibility: 0.85,
    asphaltTint: '#2b3036',
    fenceStyle: 'weathered_timber',
    terrainReliefM: 5.5,
    terrainTint: '#253126',
    forestDensity: 0.92,
    undergrowthDensity: 0.9,
    rockDensity: 0.45,
    treeHeightScale: 1.05,
    speciesWeights: { pine: 0.52, spruce: 0.3, birch: 0.12, snag: 0.06 },
    foliageTint: '#233b2d',
    barkTint: '#3e3229',
    hasMoonlitLake: false,
    audioProfile: 'pine_wind_cold',
    windIntensity: 0.42,
    insectOrWaterMix: 0.0,
    emberParticleMix: 0.0,
  },
  {
    mile: 2,
    id: 'mile_02',
    label: 'Mile 02 · Rough Timberland',
    startM: CANONICAL_METERS_PER_MILE * 1,
    endM: CANONICAL_METERS_PER_MILE * 2,
    entryTransitionWidthM: 110,
    abruptEntry: false,
    fogColor: '#0d161f',
    skyColor: '#060b12',
    horizonColor: '#111d29',
    fogDensity: 0.013,
    hemiSkyColor: '#2f4560',
    hemiGroundColor: '#0d100c',
    hemiIntensity: 0.36,
    moonColor: '#8aa6c9',
    moonIntensity: 0.4,
    ambientTempC: -12,
    roadWidthM: 5.9,
    shoulderWidthM: 0.8,
    curvatureScale: 0.88,
    elevationAmpM: 6.2,
    roadSurface: 'rough_patched',
    roadRoughnessAmpM: 0.052, // Tactile Mile 2 rough patched pavement for 4-wheel suspension
    centerLineVisibility: 0.48,
    asphaltTint: '#323438',
    fenceStyle: 'mossy_post_rail',
    terrainReliefM: 7.4,
    terrainTint: '#2c2f24',
    forestDensity: 1.0,
    undergrowthDensity: 0.82,
    rockDensity: 0.95,
    treeHeightScale: 1.08,
    speciesWeights: { pine: 0.36, spruce: 0.34, birch: 0.16, snag: 0.14 },
    foliageTint: '#213426',
    barkTint: '#3c3027',
    hasMoonlitLake: false,
    audioProfile: 'deep_cold_hush',
    windIntensity: 0.48,
    insectOrWaterMix: 0.0,
    emberParticleMix: 0.0,
  },
  {
    mile: 3,
    id: 'mile_03',
    label: 'Mile 03 · Birch & Pine Hollow',
    startM: CANONICAL_METERS_PER_MILE * 2,
    endM: CANONICAL_METERS_PER_MILE * 3,
    entryTransitionWidthM: 110,
    abruptEntry: false,
    fogColor: '#10151e',
    skyColor: '#070a10',
    horizonColor: '#151c27',
    fogDensity: 0.0145,
    hemiSkyColor: '#313f55',
    hemiGroundColor: '#0c100d',
    hemiIntensity: 0.34,
    moonColor: '#8497b8',
    moonIntensity: 0.36,
    ambientTempC: -10,
    roadWidthM: 5.85,
    shoulderWidthM: 0.78,
    curvatureScale: 0.96,
    elevationAmpM: 7.0,
    roadSurface: 'cracked_asphalt',
    roadRoughnessAmpM: 0.024,
    centerLineVisibility: 0.42,
    asphaltTint: '#2a2d33',
    fenceStyle: 'weathered_timber',
    terrainReliefM: 8.8,
    terrainTint: '#273026',
    forestDensity: 1.08,
    undergrowthDensity: 1.05,
    rockDensity: 0.62,
    treeHeightScale: 1.12,
    speciesWeights: { pine: 0.28, spruce: 0.24, birch: 0.36, snag: 0.12 },
    foliageTint: '#263829',
    barkTint: '#443a31',
    hasMoonlitLake: false,
    audioProfile: 'radio_interference',
    windIntensity: 0.35,
    insectOrWaterMix: 0.0,
    emberParticleMix: 0.0,
  },
  {
    mile: 4,
    id: 'mile_04',
    label: 'Mile 04 · Moonless Old-Growth Canopy',
    startM: CANONICAL_METERS_PER_MILE * 3,
    endM: CANONICAL_METERS_PER_MILE * 4,
    entryTransitionWidthM: 100,
    abruptEntry: false,
    fogColor: '#090c11',
    skyColor: '#040608',
    horizonColor: '#0c1118',
    fogDensity: 0.017,
    hemiSkyColor: '#1f2b3a',
    hemiGroundColor: '#070a08',
    hemiIntensity: 0.26,
    moonColor: '#5f738f',
    moonIntensity: 0.22,
    ambientTempC: -8,
    roadWidthM: 5.7,
    shoulderWidthM: 0.75,
    curvatureScale: 1.02,
    elevationAmpM: 6.5,
    roadSurface: 'cracked_asphalt',
    roadRoughnessAmpM: 0.022,
    centerLineVisibility: 0.32,
    asphaltTint: '#25282c',
    fenceStyle: 'mossy_post_rail',
    terrainReliefM: 8.2,
    terrainTint: '#1d281e',
    forestDensity: 1.22,
    undergrowthDensity: 1.18,
    rockDensity: 0.72,
    treeHeightScale: 1.26,
    speciesWeights: { pine: 0.42, spruce: 0.38, birch: 0.06, snag: 0.14 },
    foliageTint: '#182b1f',
    barkTint: '#332820',
    hasMoonlitLake: false,
    audioProfile: 'heavy_canopy_silence',
    windIntensity: 0.22,
    insectOrWaterMix: 0.0,
    emberParticleMix: 0.0,
  },
  {
    mile: 5,
    id: 'mile_05',
    label: 'Mile 05 · Moonlit Lake',
    startM: CANONICAL_METERS_PER_MILE * 4,
    endM: CANONICAL_METERS_PER_MILE * 5,
    entryTransitionWidthM: 65,
    abruptEntry: true, // Preserve crisp emotional contrast opening onto the Moonlit Lake
    fogColor: '#102634',
    skyColor: '#071522',
    horizonColor: '#1a3b4e',
    fogDensity: 0.0085, // Clearer atmospheric depth so the moonlit lake & far forest ridge shine
    hemiSkyColor: '#4c7596',
    hemiGroundColor: '#0d1a1f',
    hemiIntensity: 0.56,
    moonColor: '#c9e2ff',
    moonIntensity: 0.78,
    ambientTempC: -4,
    roadWidthM: 6.2,
    shoulderWidthM: 0.9,
    curvatureScale: 0.65,
    elevationAmpM: 1.8, // Hugs the serene shoreline above lake water level
    roadSurface: 'damp_asphalt',
    roadRoughnessAmpM: 0.01,
    centerLineVisibility: 0.78,
    asphaltTint: '#2c343d',
    fenceStyle: 'lake_guardrail',
    terrainReliefM: 6.2,
    terrainTint: '#23352f',
    forestDensity: 0.78,
    undergrowthDensity: 0.92,
    rockDensity: 0.85,
    treeHeightScale: 1.06,
    speciesWeights: { pine: 0.46, spruce: 0.26, birch: 0.22, snag: 0.06 },
    foliageTint: '#213f36',
    barkTint: '#3b322b',
    hasMoonlitLake: true,
    audioProfile: 'lake_water_echo',
    windIntensity: 0.38,
    insectOrWaterMix: 0.9,
    emberParticleMix: 0.0,
  },
  {
    mile: 6,
    id: 'mile_06',
    label: 'Mile 06 · Wet Cedar Ravine',
    startM: CANONICAL_METERS_PER_MILE * 5,
    endM: CANONICAL_METERS_PER_MILE * 6,
    entryTransitionWidthM: 70,
    abruptEntry: true,
    fogColor: '#1a1114',
    skyColor: '#0d080a',
    horizonColor: '#24161a',
    fogDensity: 0.0148,
    hemiSkyColor: '#3f2e34',
    hemiGroundColor: '#0f0c0b',
    hemiIntensity: 0.34,
    moonColor: '#9c848a',
    moonIntensity: 0.34,
    ambientTempC: 6,
    roadWidthM: 5.8,
    shoulderWidthM: 0.78,
    curvatureScale: 0.96,
    elevationAmpM: 7.2,
    roadSurface: 'cracked_asphalt',
    roadRoughnessAmpM: 0.022,
    centerLineVisibility: 0.4,
    asphaltTint: '#2b282b',
    fenceStyle: 'weathered_timber',
    terrainReliefM: 9.4,
    terrainTint: '#2a2621',
    forestDensity: 1.12,
    undergrowthDensity: 0.88,
    rockDensity: 0.78,
    treeHeightScale: 1.16,
    speciesWeights: { pine: 0.32, spruce: 0.44, birch: 0.08, snag: 0.16 },
    foliageTint: '#1f2b22',
    barkTint: '#3a2b25',
    hasMoonlitLake: false,
    audioProfile: 'cabin_knock_tension',
    windIntensity: 0.56,
    insectOrWaterMix: 0.0,
    emberParticleMix: 0.0,
  },
  {
    mile: 7,
    id: 'mile_07',
    label: 'Mile 07 · Windfall Ridge',
    startM: CANONICAL_METERS_PER_MILE * 6,
    endM: CANONICAL_METERS_PER_MILE * 7,
    entryTransitionWidthM: 110,
    abruptEntry: false,
    fogColor: '#13131b',
    skyColor: '#08080e',
    horizonColor: '#1a1a26',
    fogDensity: 0.0155,
    hemiSkyColor: '#37384d',
    hemiGroundColor: '#0d0d10',
    hemiIntensity: 0.32,
    moonColor: '#8d92b0',
    moonIntensity: 0.34,
    ambientTempC: 12,
    roadWidthM: 5.75,
    shoulderWidthM: 0.76,
    curvatureScale: 1.06,
    elevationAmpM: 8.2,
    roadSurface: 'cracked_asphalt',
    roadRoughnessAmpM: 0.028,
    centerLineVisibility: 0.35,
    asphaltTint: '#2a2a30',
    fenceStyle: 'mossy_post_rail',
    terrainReliefM: 10.2,
    terrainTint: '#262824',
    forestDensity: 1.02,
    undergrowthDensity: 0.95,
    rockDensity: 1.05,
    treeHeightScale: 1.1,
    speciesWeights: { pine: 0.32, spruce: 0.28, birch: 0.12, snag: 0.28 },
    foliageTint: '#1e2c24',
    barkTint: '#38322c',
    hasMoonlitLake: false,
    audioProfile: 'distant_howls',
    windIntensity: 0.72,
    insectOrWaterMix: 0.0,
    emberParticleMix: 0.0,
  },
  {
    mile: 8,
    id: 'mile_08',
    label: 'Mile 08 · Ember Burned Corridor',
    startM: CANONICAL_METERS_PER_MILE * 7,
    endM: CANONICAL_METERS_PER_MILE * 8,
    entryTransitionWidthM: 75,
    abruptEntry: true,
    fogColor: '#2d120a',
    skyColor: '#170804',
    horizonColor: '#451c0d',
    fogDensity: 0.014,
    hemiSkyColor: '#66301b',
    hemiGroundColor: '#1c0c06',
    hemiIntensity: 0.46,
    moonColor: '#e88b4f',
    moonIntensity: 0.45,
    ambientTempC: 42,
    roadWidthM: 6.0,
    shoulderWidthM: 0.85,
    curvatureScale: 0.92,
    elevationAmpM: 6.8,
    roadSurface: 'ash_asphalt',
    roadRoughnessAmpM: 0.024,
    centerLineVisibility: 0.2,
    asphaltTint: '#2b2421',
    fenceStyle: 'charred_post',
    terrainReliefM: 8.6,
    terrainTint: '#291e19',
    forestDensity: 0.72,
    undergrowthDensity: 0.3,
    rockDensity: 1.15,
    treeHeightScale: 1.05,
    speciesWeights: { pine: 0.18, spruce: 0.12, birch: 0.04, snag: 0.66 },
    foliageTint: '#362317',
    barkTint: '#241c19',
    hasMoonlitLake: false,
    audioProfile: 'furnace_crackle',
    windIntensity: 0.65,
    insectOrWaterMix: 0.0,
    emberParticleMix: 0.95,
  },
  {
    mile: 9,
    id: 'mile_09',
    label: 'Mile 09 · Pale Birch Clearing',
    startM: CANONICAL_METERS_PER_MILE * 8,
    endM: CANONICAL_METERS_PER_MILE * 9,
    entryTransitionWidthM: 100,
    abruptEntry: false,
    fogColor: '#12141a',
    skyColor: '#08090d',
    horizonColor: '#1c2029',
    fogDensity: 0.016,
    hemiSkyColor: '#414756',
    hemiGroundColor: '#101215',
    hemiIntensity: 0.34,
    moonColor: '#b5bfd1',
    moonIntensity: 0.42,
    ambientTempC: 16,
    roadWidthM: 6.0,
    shoulderWidthM: 0.82,
    curvatureScale: 0.86,
    elevationAmpM: 5.4,
    roadSurface: 'cracked_asphalt',
    roadRoughnessAmpM: 0.018,
    centerLineVisibility: 0.36,
    asphaltTint: '#303338',
    fenceStyle: 'weathered_timber',
    terrainReliefM: 6.0,
    terrainTint: '#282d2b',
    forestDensity: 0.84,
    undergrowthDensity: 0.72,
    rockDensity: 0.58,
    treeHeightScale: 1.04,
    speciesWeights: { pine: 0.16, spruce: 0.14, birch: 0.54, snag: 0.16 },
    foliageTint: '#2b3430',
    barkTint: '#78756e',
    hasMoonlitLake: false,
    audioProfile: 'headlight_hum',
    windIntensity: 0.28,
    insectOrWaterMix: 0.0,
    emberParticleMix: 0.0,
  },
  {
    mile: 10,
    id: 'mile_10',
    label: 'Mile 10 · Hollow Silence Ravine',
    startM: CANONICAL_METERS_PER_MILE * 9,
    endM: CANONICAL_METERS_PER_MILE * 10,
    entryTransitionWidthM: 110,
    abruptEntry: false,
    fogColor: '#180c0f',
    skyColor: '#0b0507',
    horizonColor: '#261116',
    fogDensity: 0.0165,
    hemiSkyColor: '#3d252b',
    hemiGroundColor: '#0d0809',
    hemiIntensity: 0.3,
    moonColor: '#a67b83',
    moonIntensity: 0.3,
    ambientTempC: 4,
    roadWidthM: 5.9,
    shoulderWidthM: 0.8,
    curvatureScale: 0.74,
    elevationAmpM: 7.4,
    roadSurface: 'cracked_asphalt',
    roadRoughnessAmpM: 0.018,
    centerLineVisibility: 0.28,
    asphaltTint: '#262326',
    fenceStyle: 'charred_post',
    terrainReliefM: 10.6,
    terrainTint: '#231f20',
    forestDensity: 0.94,
    undergrowthDensity: 0.42,
    rockDensity: 0.92,
    treeHeightScale: 1.24,
    speciesWeights: { pine: 0.34, spruce: 0.2, birch: 0.04, snag: 0.42 },
    foliageTint: '#1c2122',
    barkTint: '#2c2524',
    hasMoonlitLake: false,
    audioProfile: 'vacuum_heartbeat',
    windIntensity: 0.14,
    insectOrWaterMix: 0.0,
    emberParticleMix: 0.12,
  },
  {
    mile: 11,
    id: 'mile_11',
    label: 'Mile 11 · The Red Light Avenue',
    startM: CANONICAL_METERS_PER_MILE * 10,
    endM: CANONICAL_ELEVEN_MILES_METERS,
    entryTransitionWidthM: 80,
    abruptEntry: true,
    fogColor: '#330b10',
    skyColor: '#1c0508',
    horizonColor: '#4f1018',
    fogDensity: 0.0135,
    hemiSkyColor: '#73232c',
    hemiGroundColor: '#1c0709',
    hemiIntensity: 0.48,
    moonColor: '#ff5263',
    moonIntensity: 0.52,
    ambientTempC: 22,
    roadWidthM: 6.3,
    shoulderWidthM: 0.9,
    curvatureScale: 0.24, // Straightens cleanly for blind driving through the Red Light
    elevationAmpM: 2.2,
    roadSurface: 'ash_asphalt',
    roadRoughnessAmpM: 0.01,
    centerLineVisibility: 0.5,
    asphaltTint: '#2c2022',
    fenceStyle: 'charred_post',
    terrainReliefM: 6.8,
    terrainTint: '#291a1c',
    forestDensity: 1.05,
    undergrowthDensity: 0.38,
    rockDensity: 0.65,
    treeHeightScale: 1.28,
    speciesWeights: { pine: 0.48, spruce: 0.22, birch: 0.0, snag: 0.3 },
    foliageTint: '#29191c',
    barkTint: '#291d1d',
    hasMoonlitLake: false,
    audioProfile: 'red_threshold_drone',
    windIntensity: 0.45,
    insectOrWaterMix: 0.0,
    emberParticleMix: 0.85,
  },
  {
    mile: 12,
    id: 'final_stretch',
    label: 'Final Stretch · Return Road',
    startM: CANONICAL_ELEVEN_MILES_METERS,
    endM: CANONICAL_TOTAL_JOURNEY_METERS,
    entryTransitionWidthM: 90,
    abruptEntry: true,
    fogColor: '#182433',
    skyColor: '#0e1826',
    horizonColor: '#293e54',
    fogDensity: 0.0085,
    hemiSkyColor: '#6989ab',
    hemiGroundColor: '#161e1a',
    hemiIntensity: 0.62,
    moonColor: '#d7e6fa',
    moonIntensity: 0.66,
    ambientTempC: 11,
    roadWidthM: 6.4,
    shoulderWidthM: 0.95,
    curvatureScale: 0.2,
    elevationAmpM: 2.8,
    roadSurface: 'damp_asphalt',
    roadRoughnessAmpM: 0.008,
    centerLineVisibility: 0.92,
    asphaltTint: '#333a42',
    fenceStyle: 'weathered_timber',
    terrainReliefM: 5.0,
    terrainTint: '#2c3a2d',
    forestDensity: 0.74,
    undergrowthDensity: 0.8,
    rockDensity: 0.35,
    treeHeightScale: 1.0,
    speciesWeights: { pine: 0.46, spruce: 0.24, birch: 0.26, snag: 0.04 },
    foliageTint: '#284231',
    barkTint: '#42362c',
    hasMoonlitLake: false,
    audioProfile: 'dawn_aftermath',
    windIntensity: 0.25,
    insectOrWaterMix: 0.1,
    emberParticleMix: 0.0,
  },
];

function parseHexColor(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const n = parseInt(clean, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function lerpHexColor(a: string, b: string, t: number): number {
  const [ar, ag, ab] = parseHexColor(a);
  const [br, bg, bb] = parseHexColor(b);
  const r = Math.round(ar + (br - ar) * t);
  const g = Math.round(ag + (bg - ag) * t);
  const bl = Math.round(ab + (bb - ab) * t);
  return (r << 16) | (g << 8) | bl;
}

function lerpNum(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function smoothstep01(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return c * c * (3 - 2 * c);
}

export function getMileBiomeByRouteS(routeS: number): MileBiomeProfile {
  const s = Math.max(0, Math.min(CANONICAL_TOTAL_JOURNEY_METERS - 0.001, routeS));
  for (const profile of PHASE04_MILE_BIOMES) {
    if (s >= profile.startM && s < profile.endM) {
      return profile;
    }
  }
  return PHASE04_MILE_BIOMES[PHASE04_MILE_BIOMES.length - 1];
}

export function getMileBiomeByIndex(mileIndex: number): MileBiomeProfile {
  const clamped = Math.max(1, Math.min(PHASE04_MILE_BIOMES.length, Math.floor(mileIndex)));
  return PHASE04_MILE_BIOMES[clamped - 1];
}

/**
 * Smoothly blends environmental parameters across mile boundaries (50–150 m transition range)
 * while preserving crisp landmark boundaries for Mile 5 (Lake), Mile 6, Mile 8 (Ember), and Mile 11.
 */
export function sampleBlendedEnvironment(routeS: number): BlendedWorldEnvironment {
  const s = Math.max(0, Math.min(CANONICAL_TOTAL_JOURNEY_METERS, routeS));
  const current = getMileBiomeByRouteS(s);
  const idx = current.mile - 1;

  let other = current;
  let alpha = 0;

  // Check transition toward the NEXT mile near the end of current mile
  if (idx < PHASE04_MILE_BIOMES.length - 1) {
    const next = PHASE04_MILE_BIOMES[idx + 1];
    const halfBand = next.entryTransitionWidthM * 0.5;
    const distToEnd = current.endM - s;
    if (distToEnd < halfBand) {
      other = next;
      // At distToEnd = halfBand -> 0; at boundary (distToEnd = 0) -> 0.5
      alpha = smoothstep01((halfBand - distToEnd) / (halfBand * 2));
    }
  }

  // Check transition from the PREVIOUS mile near the start of current mile
  if (alpha === 0 && idx > 0) {
    const prev = PHASE04_MILE_BIOMES[idx - 1];
    const halfBand = current.entryTransitionWidthM * 0.5;
    const distFromStart = s - current.startM;
    if (distFromStart < halfBand) {
      other = prev;
      // At boundary (distFromStart = 0) -> 0.5 toward prev; at distFromStart = halfBand -> 0
      alpha = smoothstep01((halfBand - distFromStart) / (halfBand * 2));
    }
  }

  // Compute Mile 5 lake visibility factor (peaks cleanly across Mile 5, fades gently across +/- 160m)
  const mile5 = PHASE04_MILE_BIOMES[4];
  let lakeVisibility = 0;
  if (s >= mile5.startM - 160 && s <= mile5.endM + 160) {
    const enter = smoothstep01((s - (mile5.startM - 160)) / 180);
    const exit = smoothstep01((mile5.endM + 160 - s) / 180);
    lakeVisibility = Math.min(enter, exit);
  }

  return {
    mileIndex: current.mile,
    nextMileIndex: other.mile,
    blendAlpha: alpha,
    fogColorHex: lerpHexColor(current.fogColor, other.fogColor, alpha),
    skyColorHex: lerpHexColor(current.skyColor, other.skyColor, alpha),
    horizonColorHex: lerpHexColor(current.horizonColor, other.horizonColor, alpha),
    fogDensity: lerpNum(current.fogDensity, other.fogDensity, alpha),
    hemiSkyHex: lerpHexColor(current.hemiSkyColor, other.hemiSkyColor, alpha),
    hemiGroundHex: lerpHexColor(current.hemiGroundColor, other.hemiGroundColor, alpha),
    hemiIntensity: lerpNum(current.hemiIntensity, other.hemiIntensity, alpha),
    moonColorHex: lerpHexColor(current.moonColor, other.moonColor, alpha),
    moonIntensity: lerpNum(current.moonIntensity, other.moonIntensity, alpha),
    ambientTempC: lerpNum(current.ambientTempC, other.ambientTempC, alpha),
    windIntensity: lerpNum(current.windIntensity, other.windIntensity, alpha),
    waterAmbienceMix: lerpNum(current.insectOrWaterMix, other.insectOrWaterMix, alpha),
    emberParticleMix: lerpNum(current.emberParticleMix, other.emberParticleMix, alpha),
    foliageTintHex: lerpHexColor(current.foliageTint, other.foliageTint, alpha),
    asphaltTintHex: lerpHexColor(current.asphaltTint, other.asphaltTint, alpha),
    audioProfile: current.audioProfile,
    lakeVisibility,
  };
}
