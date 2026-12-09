import * as THREE from 'three';

/**
 * Six fixed graphics quality presets mandated by Flux Runtime Engine v1.0 (`00_ENGINE_CONTRACT.md` §3).
 * Dynamic render resolution and automatic frame-rate downgrades are permanently OFF across all presets.
 */
export type GraphicsQualityPreset =
  | 'very_low'
  | 'low'
  | 'medium'
  | 'high'
  | 'ultra'
  | 'ultimate';

export const ALL_GRAPHICS_PRESETS: readonly GraphicsQualityPreset[] = [
  'very_low',
  'low',
  'medium',
  'high',
  'ultra',
  'ultimate',
];

/** Mandatory application boot preset: every new application boot starts at Medium. */
export const DEFAULT_BOOT_QUALITY_PRESET: GraphicsQualityPreset = 'medium';

export const QUALITY_PRESET_TABLE_VERSION = '10.2.2-a2';

export interface VhsEffectConfig {
  grain: boolean;
  scanlines: boolean;
  chromaBleed: boolean;
  softness: boolean;
  wobble: boolean;
  tracking: boolean;
  vignette: boolean;
  osdTimecode: boolean;
}

export const DEFAULT_VHS_EFFECT_CONFIG: VhsEffectConfig = {
  grain: true,
  scanlines: true,
  chromaBleed: true,
  softness: true,
  wobble: true,
  tracking: true,
  vignette: true,
  osdTimecode: true,
};

export type HlodImpostorPolicy =
  | 'aggressive'
  | 'standard'
  | 'balanced'
  | 'conservative'
  | 'far_only'
  | 'off';

export type ShadowCapabilityPolicy = 'fixed_target' | 'highest_supported_explicit';

export interface GraphicsPresetSpec {
  readonly id: GraphicsQualityPreset;
  readonly tierRank: number; // 0 (very_low) .. 5 (ultimate)
  readonly labelEn: string;
  readonly labelVi: string;
  readonly chunkLoadAhead: number;
  readonly chunkLoadBehind: number;
  readonly foliageDensityMult: number;
  readonly farRidgeSteps: number;
  readonly shadowMapEnabled: boolean;
  readonly shadowMapSize: number;
  readonly shadowCapabilityPolicy: ShadowCapabilityPolicy;
  readonly renderScaleMin: number;
  readonly renderScaleMax: number;
  readonly defaultRenderScale: number;
  readonly maxPixelRatio: number;
  /** Fixed Quality invariant: dynamic render resolution is strictly OFF across all 6 presets. */
  readonly dynamicRenderResolution: false;
  readonly mirrorMode: 'fallback' | 'live_15hz' | 'live_24hz';
  readonly mirrorUpdateIntervalS: number;
  readonly mirrorWidth: number;
  readonly mirrorHeight: number;
  // Phase 09 Mandatory Addendum: Independent exterior side mirrors (Mirror_Face_FL & Mirror_Face_FR)
  readonly exteriorMirrorEnabled: boolean;
  readonly exteriorMirrorWidth: number;
  readonly exteriorMirrorHeight: number;
  readonly exteriorMirrorHz: number;
  readonly lakeShaderDetail: 'simple' | 'standard' | 'high';
  readonly headlightVolumetricCone: boolean;
  readonly vhsShaderQuality: 'lite' | 'standard' | 'full';
  readonly anisotropyCap: number;
  readonly particleCount: number;
  // Flux Runtime Engine v1.0 fixed-quality derivative targets & fidelity policy (00_ENGINE_CONTRACT.md §3)
  /** Compiler derivative max texture dimension; `null` for Ultimate (preserves original texture dimensions). */
  readonly maxTextureDimension: number | null;
  /** Compiler derivative vegetation LOD0 triangle target; `null` for Ultimate (original authored meshes). */
  readonly vegetationLod0TargetTriangles: number | null;
  /** Distance-based geometry LOD enabled (`false` in Ultimate: zero geometry downgrade). */
  readonly geometryDistanceLodEnabled: boolean;
  /** HLOD / impostor policy (`'off'` in Ultimate to prevent fidelity change). */
  readonly hlodImpostorPolicy: HlodImpostorPolicy;
  /** Conservative culling and compatible instancing allowed without reducing visible fidelity. */
  readonly conservativeCullingAndInstancing: true;
  readonly lodDistanceScale: number;
  /** Historical Phase A reference value; actual runtime memory budget is decoupled via HardwareResourceProfile. */
  readonly maxEstimatedAssetGpuMb: number;
  readonly maxAssetLoadConcurrency: number;
}

export const GRAPHICS_PRESET_SPECS: Record<GraphicsQualityPreset, GraphicsPresetSpec> = {
  very_low: {
    id: 'very_low',
    tierRank: 0,
    labelEn: 'Very Low',
    labelVi: 'RẤT THẤP',
    chunkLoadAhead: 2,
    chunkLoadBehind: 1,
    foliageDensityMult: 0.42,
    farRidgeSteps: 5,
    shadowMapEnabled: false,
    shadowMapSize: 256,
    shadowCapabilityPolicy: 'fixed_target',
    renderScaleMin: 0.72,
    renderScaleMax: 0.72,
    defaultRenderScale: 0.72,
    maxPixelRatio: 1.0,
    dynamicRenderResolution: false,
    mirrorMode: 'fallback',
    mirrorUpdateIntervalS: Number.POSITIVE_INFINITY,
    mirrorWidth: 96,
    mirrorHeight: 24,
    exteriorMirrorEnabled: true,
    exteriorMirrorWidth: 96,
    exteriorMirrorHeight: 48,
    exteriorMirrorHz: 6,
    lakeShaderDetail: 'simple',
    headlightVolumetricCone: false,
    vhsShaderQuality: 'lite',
    anisotropyCap: 1,
    particleCount: 90,
    maxTextureDimension: 512,
    vegetationLod0TargetTriangles: 3_000,
    geometryDistanceLodEnabled: true,
    hlodImpostorPolicy: 'aggressive',
    conservativeCullingAndInstancing: true,
    lodDistanceScale: 0.55,
    maxEstimatedAssetGpuMb: 128,
    maxAssetLoadConcurrency: 2,
  },
  low: {
    id: 'low',
    tierRank: 1,
    labelEn: 'Low',
    labelVi: 'THẤP',
    chunkLoadAhead: 2,
    chunkLoadBehind: 1,
    foliageDensityMult: 0.56,
    farRidgeSteps: 7,
    shadowMapEnabled: false,
    shadowMapSize: 512,
    shadowCapabilityPolicy: 'fixed_target',
    renderScaleMin: 0.78,
    renderScaleMax: 0.78,
    defaultRenderScale: 0.78,
    maxPixelRatio: 1.0,
    dynamicRenderResolution: false,
    mirrorMode: 'fallback',
    mirrorUpdateIntervalS: Number.POSITIVE_INFINITY,
    mirrorWidth: 128,
    mirrorHeight: 32,
    exteriorMirrorEnabled: true,
    exteriorMirrorWidth: 128,
    exteriorMirrorHeight: 64,
    exteriorMirrorHz: 8,
    lakeShaderDetail: 'simple',
    headlightVolumetricCone: false,
    vhsShaderQuality: 'lite',
    anisotropyCap: 2,
    particleCount: 140,
    maxTextureDimension: 1024,
    vegetationLod0TargetTriangles: 8_000,
    geometryDistanceLodEnabled: true,
    hlodImpostorPolicy: 'standard',
    conservativeCullingAndInstancing: true,
    lodDistanceScale: 0.68,
    maxEstimatedAssetGpuMb: 160,
    maxAssetLoadConcurrency: 2,
  },
  medium: {
    id: 'medium',
    tierRank: 2,
    labelEn: 'Medium',
    labelVi: 'TRUNG BÌNH',
    chunkLoadAhead: 2,
    chunkLoadBehind: 2,
    foliageDensityMult: 0.78,
    farRidgeSteps: 10,
    shadowMapEnabled: true,
    shadowMapSize: 1024,
    shadowCapabilityPolicy: 'fixed_target',
    renderScaleMin: 0.9,
    renderScaleMax: 0.9,
    defaultRenderScale: 0.9,
    maxPixelRatio: 1.5,
    dynamicRenderResolution: false,
    mirrorMode: 'live_15hz',
    mirrorUpdateIntervalS: 1 / 15,
    mirrorWidth: 256,
    mirrorHeight: 64,
    exteriorMirrorEnabled: true,
    exteriorMirrorWidth: 256,
    exteriorMirrorHeight: 128,
    exteriorMirrorHz: 15,
    lakeShaderDetail: 'standard',
    headlightVolumetricCone: true,
    vhsShaderQuality: 'standard',
    anisotropyCap: 4,
    particleCount: 240,
    maxTextureDimension: 2048,
    vegetationLod0TargetTriangles: 15_000,
    geometryDistanceLodEnabled: true,
    hlodImpostorPolicy: 'balanced',
    conservativeCullingAndInstancing: true,
    lodDistanceScale: 0.88,
    maxEstimatedAssetGpuMb: 320,
    maxAssetLoadConcurrency: 3,
  },
  high: {
    id: 'high',
    tierRank: 3,
    labelEn: 'High',
    labelVi: 'CAO',
    chunkLoadAhead: 3,
    chunkLoadBehind: 2,
    foliageDensityMult: 1.0,
    farRidgeSteps: 12,
    shadowMapEnabled: true,
    shadowMapSize: 2048,
    shadowCapabilityPolicy: 'fixed_target',
    renderScaleMin: 1.0,
    renderScaleMax: 1.0,
    defaultRenderScale: 1.0,
    maxPixelRatio: 2.0,
    dynamicRenderResolution: false,
    mirrorMode: 'live_24hz',
    mirrorUpdateIntervalS: 1 / 24,
    mirrorWidth: 320,
    mirrorHeight: 80,
    exteriorMirrorEnabled: true,
    exteriorMirrorWidth: 512,
    exteriorMirrorHeight: 256,
    exteriorMirrorHz: 24,
    lakeShaderDetail: 'high',
    headlightVolumetricCone: true,
    vhsShaderQuality: 'full',
    anisotropyCap: 8,
    particleCount: 340,
    maxTextureDimension: 2048,
    vegetationLod0TargetTriangles: 25_000,
    geometryDistanceLodEnabled: true,
    hlodImpostorPolicy: 'conservative',
    conservativeCullingAndInstancing: true,
    lodDistanceScale: 1.0,
    maxEstimatedAssetGpuMb: 512,
    maxAssetLoadConcurrency: 4,
  },
  ultra: {
    id: 'ultra',
    tierRank: 4,
    labelEn: 'Ultra',
    labelVi: 'SIÊU CAO',
    chunkLoadAhead: 3,
    chunkLoadBehind: 2,
    foliageDensityMult: 1.15,
    farRidgeSteps: 14,
    shadowMapEnabled: true,
    shadowMapSize: 4096,
    shadowCapabilityPolicy: 'fixed_target',
    renderScaleMin: 1.0,
    renderScaleMax: 1.0,
    defaultRenderScale: 1.0,
    maxPixelRatio: 2.0,
    dynamicRenderResolution: false,
    mirrorMode: 'live_24hz',
    mirrorUpdateIntervalS: 1 / 24,
    mirrorWidth: 384,
    mirrorHeight: 96,
    exteriorMirrorEnabled: true,
    exteriorMirrorWidth: 512,
    exteriorMirrorHeight: 256,
    exteriorMirrorHz: 24,
    lakeShaderDetail: 'high',
    headlightVolumetricCone: true,
    vhsShaderQuality: 'full',
    anisotropyCap: 16,
    particleCount: 420,
    maxTextureDimension: 4096,
    vegetationLod0TargetTriangles: 60_000,
    geometryDistanceLodEnabled: true,
    hlodImpostorPolicy: 'far_only',
    conservativeCullingAndInstancing: true,
    lodDistanceScale: 1.25,
    maxEstimatedAssetGpuMb: 512,
    maxAssetLoadConcurrency: 4,
  },
  ultimate: {
    id: 'ultimate',
    tierRank: 5,
    labelEn: 'Ultimate',
    labelVi: 'TỐI THƯỢNG',
    chunkLoadAhead: 3,
    chunkLoadBehind: 2,
    foliageDensityMult: 1.25,
    farRidgeSteps: 14,
    shadowMapEnabled: true,
    shadowMapSize: 4096,
    shadowCapabilityPolicy: 'highest_supported_explicit',
    renderScaleMin: 1.0,
    renderScaleMax: 1.0,
    defaultRenderScale: 1.0,
    maxPixelRatio: 2.0,
    dynamicRenderResolution: false,
    mirrorMode: 'live_24hz',
    mirrorUpdateIntervalS: 1 / 24,
    mirrorWidth: 512,
    mirrorHeight: 128,
    exteriorMirrorEnabled: true,
    exteriorMirrorWidth: 512,
    exteriorMirrorHeight: 256,
    exteriorMirrorHz: 24,
    lakeShaderDetail: 'high',
    headlightVolumetricCone: true,
    vhsShaderQuality: 'full',
    anisotropyCap: 16,
    particleCount: 480,
    maxTextureDimension: null, // Original authored texture dimensions preserved
    vegetationLod0TargetTriangles: null, // Original authored geometry fidelity preserved
    geometryDistanceLodEnabled: false, // Zero geometry downgrade
    hlodImpostorPolicy: 'off', // No fidelity-changing impostors
    conservativeCullingAndInstancing: true,
    lodDistanceScale: Number.POSITIVE_INFINITY,
    maxEstimatedAssetGpuMb: 512,
    maxAssetLoadConcurrency: 4,
  },
};

export function isGraphicsQualityPreset(value: unknown): value is GraphicsQualityPreset {
  return (
    value === 'very_low' ||
    value === 'low' ||
    value === 'medium' ||
    value === 'high' ||
    value === 'ultra' ||
    value === 'ultimate'
  );
}

export function getGraphicsPresetSpec(preset: GraphicsQualityPreset): GraphicsPresetSpec {
  return GRAPHICS_PRESET_SPECS[preset] ?? GRAPHICS_PRESET_SPECS[DEFAULT_BOOT_QUALITY_PRESET];
}

/**
 * Resolves explicit shadow map size for a preset under GPU capability limits (never frame-rate adaptive).
 * For `ultimate` (`highest_supported_explicit`), uses the highest power-of-two <= min(4096, maxTextureSize).
 */
export function resolveExplicitShadowMapSize(
  preset: GraphicsQualityPreset,
  maxGpuTextureSize = 4096,
): number {
  const spec = getGraphicsPresetSpec(preset);
  if (!spec.shadowMapEnabled) return 0;
  const safeCap = Math.max(256, Math.min(4096, Math.floor(maxGpuTextureSize)));
  if (spec.shadowCapabilityPolicy === 'highest_supported_explicit') {
    let size = 4096;
    while (size > safeCap && size > 256) {
      size = size >> 1;
    }
    return size;
  }
  return Math.min(spec.shadowMapSize, safeCap);
}

/**
 * Versioned preset migration & normalization.
 * Supports all 6 canonical presets and legacy string aliases; falls back to `DEFAULT_BOOT_QUALITY_PRESET` ('medium').
 */
export function normalizeGraphicsQuality(value: unknown): GraphicsQualityPreset {
  if (isGraphicsQualityPreset(value)) {
    return value;
  }
  if (typeof value === 'string') {
    const cleaned = value.trim().toLowerCase().replace(/[\s-]+/g, '_');
    if (isGraphicsQualityPreset(cleaned)) {
      return cleaned;
    }
  }
  return DEFAULT_BOOT_QUALITY_PRESET;
}

export interface WebGLCapabilityReport {
  isWebGL2: boolean;
  isSoftwareGl: boolean;
  rendererString: string;
  vendorString: string;
  halfFloatRenderTargetSupported: boolean;
  maxTextureSize: number;
  maxAnisotropy: number;
}

export function detectWebGLCapabilities(renderer: THREE.WebGLRenderer): WebGLCapabilityReport {
  const gl = renderer.getContext();
  const isWebGL2 = renderer.capabilities.isWebGL2;
  let rendererString = 'unknown';
  let vendorString = 'unknown';

  try {
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    if (ext) {
      rendererString = String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) ?? 'unknown');
      vendorString = String(gl.getParameter(ext.UNMASKED_VENDOR_WEBGL) ?? 'unknown');
    } else {
      rendererString = String(gl.getParameter(gl.RENDERER) ?? 'unknown');
      vendorString = String(gl.getParameter(gl.VENDOR) ?? 'unknown');
    }
  } catch {
    // Fallback gracefully on restricted contexts
  }

  const isSoftwareGl = /swiftshader|llvmpipe|software|mesa offscreen|angle.*swiftshader/i.test(
    `${rendererString} ${vendorString}`,
  );

  let halfFloatRenderTargetSupported = false;
  try {
    if (isWebGL2) {
      halfFloatRenderTargetSupported = Boolean(
        gl.getExtension('EXT_color_buffer_float') ||
          gl.getExtension('EXT_color_buffer_half_float'),
      );
    } else {
      halfFloatRenderTargetSupported = Boolean(
        gl.getExtension('OES_texture_half_float') &&
          gl.getExtension('EXT_color_buffer_half_float'),
      );
    }
  } catch {
    halfFloatRenderTargetSupported = false;
  }

  return {
    isWebGL2,
    isSoftwareGl,
    rendererString,
    vendorString,
    halfFloatRenderTargetSupported,
    maxTextureSize: renderer.capabilities.maxTextureSize || 2048,
    maxAnisotropy: renderer.capabilities.getMaxAnisotropy?.() || 1,
  };
}

/**
 * Resolves a public asset path cleanly under both root hosting (`/`) and
 * static subpath deployments such as GitHub Pages (`/11-miles/` or `./`).
 */
export function resolveAssetUrl(assetPath: string, baseUrlOverride?: string): string {
  const cleaned = assetPath.replace(/^\/+/, '');
  const metaEnv =
    typeof import.meta !== 'undefined'
      ? ((import.meta as unknown as { env?: { BASE_URL?: string } }).env ?? undefined)
      : undefined;
  const base = baseUrlOverride ?? metaEnv?.BASE_URL ?? '/';
  if (base === './' || base === '.') {
    return `./${cleaned}`;
  }
  const normalizedBase = base.endsWith('/') ? base : `${base}/`;
  return `${normalizedBase}${cleaned}`;
}

export interface RenderTelemetrySnapshot {
  fps: number;
  medianFrameMs: number;
  p95FrameMs: number;
  p99FrameMs?: number;
  onePercentLowFps?: number;
  longFrameCount?: number;
  drawCalls: number;
  renderedTriangles: number;
  geometries: number;
  textures: number;
  renderScale: number;
  internalWidth?: number;
  internalHeight?: number;
  adaptiveResolutionEnabled: boolean;
  shadowMapSize: number;
  shadowMapEnabled: boolean;
  shadowUpdatesPerSec?: number;
  mirrorMode: 'fallback' | 'live_15hz' | 'live_24hz';
  mirrorPassActive: boolean;
  mirrors?: import('./vehicleMirrorSystem').VehicleMirrorsTelemetry;
  vhsPostPassActive: boolean;
  gpuRenderer: string;
  isSoftwareGl: boolean;
  hdrRenderTarget: boolean;
}
