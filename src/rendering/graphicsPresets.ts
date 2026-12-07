import * as THREE from 'three';

export type GraphicsQualityPreset = 'low' | 'medium' | 'high';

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

export interface GraphicsPresetSpec {
  readonly id: GraphicsQualityPreset;
  readonly labelEn: string;
  readonly labelVi: string;
  readonly chunkLoadAhead: number;
  readonly chunkLoadBehind: number;
  readonly foliageDensityMult: number;
  readonly farRidgeSteps: number;
  readonly shadowMapEnabled: boolean;
  readonly shadowMapSize: number;
  readonly renderScaleMin: number;
  readonly renderScaleMax: number;
  readonly defaultRenderScale: number;
  readonly maxPixelRatio: number;
  readonly mirrorMode: 'fallback' | 'live_15hz' | 'live_24hz';
  readonly mirrorUpdateIntervalS: number;
  readonly mirrorWidth: number;
  readonly mirrorHeight: number;
  readonly lakeShaderDetail: 'simple' | 'standard' | 'high';
  readonly headlightVolumetricCone: boolean;
  readonly vhsShaderQuality: 'lite' | 'standard' | 'full';
  readonly anisotropyCap: number;
  readonly particleCount: number;
}

export const GRAPHICS_PRESET_SPECS: Record<GraphicsQualityPreset, GraphicsPresetSpec> = {
  low: {
    id: 'low',
    labelEn: 'Low',
    labelVi: 'THẤP',
    chunkLoadAhead: 2,
    chunkLoadBehind: 1,
    foliageDensityMult: 0.56,
    farRidgeSteps: 7,
    shadowMapEnabled: false,
    shadowMapSize: 512,
    renderScaleMin: 0.65,
    renderScaleMax: 0.85,
    defaultRenderScale: 0.78,
    maxPixelRatio: 1.0,
    mirrorMode: 'fallback',
    mirrorUpdateIntervalS: Number.POSITIVE_INFINITY,
    mirrorWidth: 128,
    mirrorHeight: 32,
    lakeShaderDetail: 'simple',
    headlightVolumetricCone: false,
    vhsShaderQuality: 'lite',
    anisotropyCap: 2,
    particleCount: 140,
  },
  medium: {
    id: 'medium',
    labelEn: 'Medium',
    labelVi: 'TRUNG BÌNH',
    chunkLoadAhead: 2,
    chunkLoadBehind: 2,
    foliageDensityMult: 0.78,
    farRidgeSteps: 10,
    shadowMapEnabled: true,
    shadowMapSize: 1024,
    renderScaleMin: 0.72,
    renderScaleMax: 0.95,
    defaultRenderScale: 0.9,
    maxPixelRatio: 1.5,
    mirrorMode: 'live_15hz',
    mirrorUpdateIntervalS: 1 / 15,
    mirrorWidth: 256,
    mirrorHeight: 64,
    lakeShaderDetail: 'standard',
    headlightVolumetricCone: true,
    vhsShaderQuality: 'standard',
    anisotropyCap: 4,
    particleCount: 240,
  },
  high: {
    id: 'high',
    labelEn: 'High',
    labelVi: 'CAO',
    chunkLoadAhead: 3,
    chunkLoadBehind: 2,
    foliageDensityMult: 1.0,
    farRidgeSteps: 12,
    shadowMapEnabled: true,
    shadowMapSize: 2048,
    renderScaleMin: 0.8,
    renderScaleMax: 1.0,
    defaultRenderScale: 1.0,
    maxPixelRatio: 2.0,
    mirrorMode: 'live_24hz',
    mirrorUpdateIntervalS: 1 / 24,
    mirrorWidth: 320,
    mirrorHeight: 80,
    lakeShaderDetail: 'high',
    headlightVolumetricCone: true,
    vhsShaderQuality: 'full',
    anisotropyCap: 8,
    particleCount: 340,
  },
};

export function getGraphicsPresetSpec(preset: GraphicsQualityPreset): GraphicsPresetSpec {
  return GRAPHICS_PRESET_SPECS[preset] ?? GRAPHICS_PRESET_SPECS.medium;
}

export function normalizeGraphicsQuality(value: unknown): GraphicsQualityPreset {
  if (value === 'low' || value === 'medium' || value === 'high') {
    return value;
  }
  return 'high';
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
  drawCalls: number;
  renderedTriangles: number;
  geometries: number;
  textures: number;
  renderScale: number;
  adaptiveResolutionEnabled: boolean;
  shadowMapSize: number;
  shadowMapEnabled: boolean;
  mirrorMode: 'fallback' | 'live_15hz' | 'live_24hz';
  mirrorPassActive: boolean;
  vhsPostPassActive: boolean;
  gpuRenderer: string;
  isSoftwareGl: boolean;
  hdrRenderTarget: boolean;
}
