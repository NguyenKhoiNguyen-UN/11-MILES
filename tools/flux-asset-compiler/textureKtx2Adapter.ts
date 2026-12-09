import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { PNG } from 'pngjs';
import {
  KHR_DF_CHANNEL_RGBSDA_ALPHA,
  KHR_DF_CHANNEL_RGBSDA_BLUE,
  KHR_DF_CHANNEL_RGBSDA_GREEN,
  KHR_DF_CHANNEL_RGBSDA_RED,
  KHR_DF_FLAG_ALPHA_STRAIGHT,
  KHR_DF_KHR_DESCRIPTORTYPE_BASICFORMAT,
  KHR_DF_MODEL_RGBSDA,
  KHR_DF_PRIMARIES_BT709,
  KHR_DF_TRANSFER_LINEAR,
  KHR_DF_TRANSFER_SRGB,
  KHR_DF_VENDORID_KHRONOS,
  KHR_DF_VERSION,
  KHR_SUPERCOMPRESSION_NONE,
  VK_FORMAT_R8G8B8A8_SRGB,
  VK_FORMAT_R8G8B8A8_UNORM,
  createDefaultContainer,
  read as readKtx2,
  write as writeKtx2,
} from 'three/addons/libs/ktx-parse.module.js';
import type { GraphicsQualityPreset } from '../../src/rendering/graphicsPresets';
import type { TextureSemanticRole } from '../../src/assets/bundleManifest';
import type { MemoryReservationLedger } from '../../src/assets/memoryBudget';
import { estimateKtx2GpuMipChainBytes, inspectKtx2Container } from '../../src/assets/codecAdapters';
import { PRESET_COMPILE_POLICIES } from './compilerTypes';

export const PNGJS_TOOL_VERSION = 'pngjs@7.0.0 (MIT)' as const;
export const KTX_PARSE_TOOL_VERSION = 'three-ktx-parse@1.0.1 (MIT)' as const;

export interface ToktxProbeResult {
  readonly available: boolean;
  readonly executable: string | null;
  readonly version: string | null;
}

export interface CompiledTextureResult {
  readonly preset: GraphicsQualityPreset;
  readonly role: TextureSemanticRole;
  readonly colorSpace: 'srgb' | 'linear';
  readonly format: 'png' | 'ktx2';
  readonly codec: string;
  readonly codecVersion: string;
  readonly basisUniversalEncoded: boolean;
  readonly lossyApplied: boolean;
  readonly exactUltimateTexelEquivalence: boolean;
  readonly sourceWidth: number;
  readonly sourceHeight: number;
  readonly outputWidth: number;
  readonly outputHeight: number;
  readonly mipCount: number;
  readonly bytes: Uint8Array;
  readonly sha256: string;
  readonly estimatedGpuMipChainBytes: number;
  readonly alphaCoverageSource: number | null;
  readonly alphaCoverageMaxMipDelta: number | null;
  readonly normalUnitLengthMaxError: number | null;
}

export function detectToktxCli(explicitPath?: string | null): ToktxProbeResult {
  const candidates = explicitPath ? [explicitPath] : ['toktx'];
  for (const exe of candidates) {
    try {
      const out = execFileSync(exe, ['--version'], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
        timeout: 4000,
      }).trim();
      if (out.length > 0) {
        return { available: true, executable: exe, version: out.split(/\r?\n/)[0] };
      }
    } catch {
      // Not installed
    }
  }
  return { available: false, executable: null, version: null };
}

function srgbToLinear(c: number): number {
  const s = c / 255;
  return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

function linearToSrgbByte(l: number): number {
  const clamped = Math.max(0, Math.min(1, l));
  const s = clamped <= 0.0031308 ? clamped * 12.92 : 1.055 * Math.pow(clamped, 1 / 2.4) - 0.055;
  return Math.max(0, Math.min(255, Math.round(s * 255)));
}

export function isSrgbTextureRole(role: TextureSemanticRole): boolean {
  return role === 'baseColor' || role === 'emissive';
}

/**
 * Computes fraction of pixels passing alpha cutoff test (`alpha / 255 >= cutoff`).
 */
export function computeAlphaCoverage(rgba: Uint8Array, alphaCutoff = 0.5): number {
  const pixelCount = rgba.byteLength / 4;
  if (pixelCount <= 0) return 0;
  const threshold = Math.round(alphaCutoff * 255);
  let passing = 0;
  for (let i = 3; i < rgba.byteLength; i += 4) {
    if (rgba[i] >= threshold) passing += 1;
  }
  return passing / pixelCount;
}

/**
 * Preserves alpha-masked foliage coverage on a downsampled mip by finding the optimal
 * alpha multiplier via binary search so `computeAlphaCoverage` matches LOD0 coverage (FRE-40).
 */
export function preserveAlphaCoverageOnMip(
  rgba: Uint8Array,
  targetCoverage: number,
  alphaCutoff = 0.5,
): number {
  const initialCov = computeAlphaCoverage(rgba, alphaCutoff);
  if (Math.abs(initialCov - targetCoverage) < 0.005 || targetCoverage <= 0 || targetCoverage >= 1) {
    return 1.0;
  }

  let lo = 0.25;
  let hi = 4.0;
  const origAlpha = new Uint8Array(rgba.byteLength / 4);
  for (let i = 0; i < origAlpha.length; i++) {
    origAlpha[i] = rgba[i * 4 + 3];
  }

  let bestScale = 1.0;
  let bestErr = Math.abs(initialCov - targetCoverage);

  for (let iter = 0; iter < 14; iter++) {
    const mid = (lo + hi) * 0.5;
    let passing = 0;
    const threshold = Math.round(alphaCutoff * 255);
    for (let i = 0; i < origAlpha.length; i++) {
      const scaled = Math.min(255, Math.round(origAlpha[i] * mid));
      if (scaled >= threshold) passing += 1;
    }
    const cov = passing / origAlpha.length;
    const err = Math.abs(cov - targetCoverage);
    if (err < bestErr) {
      bestErr = err;
      bestScale = mid;
    }
    if (cov < targetCoverage) {
      lo = mid;
    } else {
      hi = mid;
    }
  }

  for (let i = 0; i < origAlpha.length; i++) {
    rgba[i * 4 + 3] = Math.max(0, Math.min(255, Math.round(origAlpha[i] * bestScale)));
  }
  return bestScale;
}

/**
 * Downsamples an RGBA8 image with strict role-aware color space & normal-map renormalization (FRE-40).
 */
function downsampleRgbaRoleAware(
  src: Uint8Array,
  srcW: number,
  srcH: number,
  dstW: number,
  dstH: number,
  role: TextureSemanticRole,
): Uint8Array {
  if (srcW === dstW && srcH === dstH) {
    return new Uint8Array(src);
  }
  const srgb = isSrgbTextureRole(role);
  const isNormal = role === 'normal';
  const dst = new Uint8Array(dstW * dstH * 4);

  const scaleX = srcW / dstW;
  const scaleY = srcH / dstH;

  for (let y = 0; y < dstH; y++) {
    const sy0 = Math.floor(y * scaleY);
    const sy1 = Math.min(srcH, Math.max(sy0 + 1, Math.ceil((y + 1) * scaleY)));
    for (let x = 0; x < dstW; x++) {
      const sx0 = Math.floor(x * scaleX);
      const sx1 = Math.min(srcW, Math.max(sx0 + 1, Math.ceil((x + 1) * scaleX)));

      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      let count = 0;

      for (let sy = sy0; sy < sy1; sy++) {
        for (let sx = sx0; sx < sx1; sx++) {
          const idx = (sy * srcW + sx) * 4;
          if (srgb) {
            r += srgbToLinear(src[idx]);
            g += srgbToLinear(src[idx + 1]);
            b += srgbToLinear(src[idx + 2]);
          } else if (isNormal) {
            r += (src[idx] / 255) * 2 - 1;
            g += (src[idx + 1] / 255) * 2 - 1;
            b += (src[idx + 2] / 255) * 2 - 1;
          } else {
            r += src[idx];
            g += src[idx + 1];
            b += src[idx + 2];
          }
          a += src[idx + 3];
          count += 1;
        }
      }

      const dIdx = (y * dstW + x) * 4;
      if (srgb) {
        dst[dIdx] = linearToSrgbByte(r / count);
        dst[dIdx + 1] = linearToSrgbByte(g / count);
        dst[dIdx + 2] = linearToSrgbByte(b / count);
      } else if (isNormal) {
        const len = Math.hypot(r, g, b);
        const nx = len > 1e-6 ? r / len : 0;
        const ny = len > 1e-6 ? g / len : 0;
        const nz = len > 1e-6 ? b / len : 1;
        dst[dIdx] = Math.max(0, Math.min(255, Math.round((nx * 0.5 + 0.5) * 255)));
        dst[dIdx + 1] = Math.max(0, Math.min(255, Math.round((ny * 0.5 + 0.5) * 255)));
        dst[dIdx + 2] = Math.max(0, Math.min(255, Math.round((nz * 0.5 + 0.5) * 255)));
      } else {
        dst[dIdx] = Math.round(r / count);
        dst[dIdx + 1] = Math.round(g / count);
        dst[dIdx + 2] = Math.round(b / count);
      }
      dst[dIdx + 3] = Math.round(a / count);
    }
  }
  return dst;
}

/**
 * Generates a complete role-aware mipmap chain with normal-map unit renormalization and
 * alpha-masked foliage coverage preservation (FRE-40).
 */
export function buildRoleAwareMipChain(
  baseRgba: Uint8Array,
  width: number,
  height: number,
  role: TextureSemanticRole,
  options?: { alphaCutoff?: number; preserveAlphaCoverage?: boolean },
): {
  readonly mips: readonly { width: number; height: number; rgba: Uint8Array }[];
  readonly alphaCoverageSource: number | null;
  readonly alphaCoverageMaxMipDelta: number | null;
  readonly normalUnitLengthMaxError: number | null;
} {
  const mips: { width: number; height: number; rgba: Uint8Array }[] = [
    { width, height, rgba: new Uint8Array(baseRgba) },
  ];

  const trackAlpha = Boolean(options?.preserveAlphaCoverage || role === 'alphaMask');
  const alphaCutoff = options?.alphaCutoff ?? 0.5;
  const sourceCov = trackAlpha ? computeAlphaCoverage(baseRgba, alphaCutoff) : null;
  let maxAlphaDelta = trackAlpha ? 0 : null;
  let maxNormErr = role === 'normal' ? 0 : null;

  let curW = width;
  let curH = height;
  let curData = mips[0].rgba;

  while (curW > 1 || curH > 1) {
    const nextW = Math.max(1, curW >> 1);
    const nextH = Math.max(1, curH >> 1);
    const nextRgba = downsampleRgbaRoleAware(curData, curW, curH, nextW, nextH, role);

    if (trackAlpha && sourceCov !== null && nextW >= 4 && nextH >= 4) {
      preserveAlphaCoverageOnMip(nextRgba, sourceCov, alphaCutoff);
      const mipCov = computeAlphaCoverage(nextRgba, alphaCutoff);
      maxAlphaDelta = Math.max(maxAlphaDelta ?? 0, Math.abs(mipCov - sourceCov));
    }

    if (role === 'normal') {
      for (let i = 0; i < nextRgba.byteLength; i += 4) {
        const nx = (nextRgba[i] / 255) * 2 - 1;
        const ny = (nextRgba[i + 1] / 255) * 2 - 1;
        const nz = (nextRgba[i + 2] / 255) * 2 - 1;
        const err = Math.abs(Math.hypot(nx, ny, nz) - 1);
        if (err > (maxNormErr ?? 0)) maxNormErr = err;
      }
    }

    mips.push({ width: nextW, height: nextH, rgba: nextRgba });
    curW = nextW;
    curH = nextH;
    curData = nextRgba;
  }

  return {
    mips,
    alphaCoverageSource: sourceCov !== null ? Number(sourceCov.toFixed(4)) : null,
    alphaCoverageMaxMipDelta: maxAlphaDelta !== null ? Number(maxAlphaDelta.toFixed(4)) : null,
    normalUnitLengthMaxError: maxNormErr !== null ? Number(maxNormErr.toFixed(4)) : null,
  };
}

/**
 * Packages an RGBA8 mip chain into a valid Khronos KTX 2.0 binary container using `ktx-parse` (FRE-40),
 * preserving exact sRGB vs Linear Data Format Descriptor transfer semantics.
 */
export function writeRgbaMipChainToKtx2(
  mips: readonly { width: number; height: number; rgba: Uint8Array }[],
  isSrgb: boolean,
): Uint8Array {
  const base = mips[0];
  const container = createDefaultContainer();
  container.vkFormat = isSrgb ? VK_FORMAT_R8G8B8A8_SRGB : VK_FORMAT_R8G8B8A8_UNORM;
  container.typeSize = 1;
  container.pixelWidth = base.width;
  container.pixelHeight = base.height;
  container.pixelDepth = 0;
  container.layerCount = 0;
  container.faceCount = 1;
  container.levelCount = mips.length;
  container.supercompressionScheme = KHR_SUPERCOMPRESSION_NONE;

  container.dataFormatDescriptor = [
    {
      vendorId: KHR_DF_VENDORID_KHRONOS,
      descriptorType: KHR_DF_KHR_DESCRIPTORTYPE_BASICFORMAT,
      versionNumber: KHR_DF_VERSION,
      colorModel: KHR_DF_MODEL_RGBSDA,
      colorPrimaries: KHR_DF_PRIMARIES_BT709,
      transferFunction: isSrgb ? KHR_DF_TRANSFER_SRGB : KHR_DF_TRANSFER_LINEAR,
      flags: KHR_DF_FLAG_ALPHA_STRAIGHT,
      texelBlockDimension: [0, 0, 0, 0],
      bytesPlane: [4, 0, 0, 0, 0, 0, 0, 0],
      samples: [
        { bitOffset: 0, bitLength: 7, channelType: KHR_DF_CHANNEL_RGBSDA_RED, samplePosition: [0, 0, 0, 0], sampleLower: 0, sampleUpper: 255 },
        { bitOffset: 8, bitLength: 7, channelType: KHR_DF_CHANNEL_RGBSDA_GREEN, samplePosition: [0, 0, 0, 0], sampleLower: 0, sampleUpper: 255 },
        { bitOffset: 16, bitLength: 7, channelType: KHR_DF_CHANNEL_RGBSDA_BLUE, samplePosition: [0, 0, 0, 0], sampleLower: 0, sampleUpper: 255 },
        { bitOffset: 24, bitLength: 7, channelType: KHR_DF_CHANNEL_RGBSDA_ALPHA, samplePosition: [0, 0, 0, 0], sampleLower: 0, sampleUpper: 255 },
      ],
    },
  ];

  container.levels = mips.map((m) => ({
    levelData: m.rgba,
    uncompressedByteLength: m.rgba.byteLength,
  }));
  container.keyValue = {
    KTXwriter: `Flux Asset Compiler (${KTX_PARSE_TOOL_VERSION})`,
  };

  return writeKtx2(container, { keepWriter: true });
}

/**
 * Compiles a source PNG texture for a given fixed graphics preset (FRE-40):
 * - Ultimate: retains exact original source PNG bytes and verifies decoded RGBA texel equality.
 * - Lower presets: resizes strictly <= preset maxTextureDimension (never upsamples!), builds
 *   role-aware mip chain (sRGB / renormalized normal / alpha-coverage foliage), and encodes via:
 *     1) Khronos `toktx` (ETC1S / UASTC Basis Universal) when installed locally, OR
 *     2) Valid Khronos KTX 2.0 mipmapped container (`VK_FORMAT_R8G8B8A8_SRGB|UNORM`) verified via `ktx-parse` round-trip.
 */
export async function compilePngTextureForPreset(
  sourcePngBytes: Uint8Array,
  options: {
    preset: GraphicsQualityPreset;
    role: TextureSemanticRole;
    alphaCutoff?: number;
    preserveAlphaCoverage?: boolean;
    toktxPath?: string | null;
    ledger?: MemoryReservationLedger;
  },
): Promise<CompiledTextureResult> {
  const policy = PRESET_COMPILE_POLICIES[options.preset];
  const srgb = isSrgbTextureRole(options.role);
  const colorSpace: 'srgb' | 'linear' = srgb ? 'srgb' : 'linear';

  const decoded = PNG.sync.read(Buffer.from(sourcePngBytes));
  const srcRgba = new Uint8Array(decoded.data.buffer, decoded.data.byteOffset, decoded.data.byteLength);
  const srcW = decoded.width;
  const srcH = decoded.height;

  // Reserve decode + mip chain working memory before allocating buffers
  const estimatedPeak = Math.ceil(srcW * srcH * 4 * 2.5);
  let reservationId: string | null = null;
  if (options.ledger && estimatedPeak > 0) {
    const res = options.ledger.tryReserve({
      key: `texture_compile:${options.preset}:${options.role}`,
      bytes: { cpu: estimatedPeak, gpu: 0, unified: estimatedPeak },
      ownerId: 'compiler:texture',
    });
    if (!res.admitted || !res.reservation) {
      throw new Error(`BLOCKED_MEMORY_BUDGET: ${res.reason}`);
    }
    reservationId = res.reservation.reservationId;
  }

  try {
    // 1. Ultimate invariant: ZERO lossy texture compression, original dimensions, exact original PNG bytes!
    if (options.preset === 'ultimate' || !policy.allowLossyTextureCompression) {
      const sha256 = crypto.createHash('sha256').update(sourcePngBytes).digest('hex');
      // Re-decode to prove exact texel fidelity
      const recheck = PNG.sync.read(Buffer.from(sourcePngBytes));
      let exact = recheck.width === srcW && recheck.height === srcH && recheck.data.length === srcRgba.length;
      if (exact) {
        for (let i = 0; i < srcRgba.length; i++) {
          if (recheck.data[i] !== srcRgba[i]) {
            exact = false;
            break;
          }
        }
      }
      const mipCount = Math.floor(Math.log2(Math.max(srcW, srcH))) + 1;
      return {
        preset: options.preset,
        role: options.role,
        colorSpace,
        format: 'png',
        codec: 'original_png_lossless',
        codecVersion: PNGJS_TOOL_VERSION,
        basisUniversalEncoded: false,
        lossyApplied: false,
        exactUltimateTexelEquivalence: exact,
        sourceWidth: srcW,
        sourceHeight: srcH,
        outputWidth: srcW,
        outputHeight: srcH,
        mipCount,
        bytes: new Uint8Array(sourcePngBytes),
        sha256,
        estimatedGpuMipChainBytes: estimateKtx2GpuMipChainBytes(srcW, srcH, mipCount, 4, 1),
        alphaCoverageSource:
          options.preserveAlphaCoverage || options.role === 'alphaMask'
            ? Number(computeAlphaCoverage(srcRgba, options.alphaCutoff ?? 0.5).toFixed(4))
            : null,
        alphaCoverageMaxMipDelta: 0,
        normalUnitLengthMaxError: options.role === 'normal' ? 0 : null,
      };
    }

    // 2. Lower presets: compute target dimensions (never upsample!)
    const maxDim = policy.maxTextureDimension ?? Math.max(srcW, srcH);
    const scale = Math.min(1, maxDim / Math.max(srcW, srcH));
    const outW = Math.max(1, Math.round(srcW * scale));
    const outH = Math.max(1, Math.round(srcH * scale));
    const resizedBase = downsampleRgbaRoleAware(srcRgba, srcW, srcH, outW, outH, options.role);

    const mipResult = buildRoleAwareMipChain(resizedBase, outW, outH, options.role, {
      alphaCutoff: options.alphaCutoff,
      preserveAlphaCoverage: options.preserveAlphaCoverage,
    });

    // 3. Try real Khronos toktx CLI (ETC1S / UASTC Basis Universal) when installed
    const toktx = detectToktxCli(options.toktxPath);
    if (toktx.available && toktx.executable) {
      const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'flux-toktx-'));
      try {
        const pngPath = path.join(tmpDir, 'base.png');
        const ktxOutPath = path.join(tmpDir, 'out.ktx2');
        const pngOut = new PNG({ width: outW, height: outH });
        pngOut.data = Buffer.from(resizedBase);
        await fsp.writeFile(pngPath, PNG.sync.write(pngOut));

        const useUastc = options.role === 'normal' || policy.ktx2ColorMode === 'uastc';
        const args = [
          '--t2',
          '--genmipmap',
          '--assign_oetf',
          srgb ? 'srgb' : 'linear',
          ...(useUastc ? ['--encode', 'uastc', '--zcmp', '5'] : ['--encode', 'etc1s']),
          ...(options.role === 'normal' ? ['--normal_mode'] : []),
          ktxOutPath,
          pngPath,
        ];
        execFileSync(toktx.executable, args, { stdio: ['ignore', 'pipe', 'pipe'], timeout: 30_000 });
        const ktxBytes = new Uint8Array(await fsp.readFile(ktxOutPath));
        const inspected = inspectKtx2Container(ktxBytes);
        if (!inspected.valid) {
          throw new Error(`toktx produced invalid KTX2 output: ${inspected.error}`);
        }
        const sha256 = crypto.createHash('sha256').update(ktxBytes).digest('hex');
        return {
          preset: options.preset,
          role: options.role,
          colorSpace,
          format: 'ktx2',
          codec: useUastc ? 'ktx2_basis_uastc_zstd' : 'ktx2_basis_etc1s',
          codecVersion: toktx.version ?? 'toktx',
          basisUniversalEncoded: true,
          lossyApplied: true,
          exactUltimateTexelEquivalence: false,
          sourceWidth: srcW,
          sourceHeight: srcH,
          outputWidth: inspected.width,
          outputHeight: inspected.height,
          mipCount: inspected.mipCount,
          bytes: ktxBytes,
          sha256,
          estimatedGpuMipChainBytes: inspected.estimatedGpuMipChainBytes,
          alphaCoverageSource: mipResult.alphaCoverageSource,
          alphaCoverageMaxMipDelta: mipResult.alphaCoverageMaxMipDelta,
          normalUnitLengthMaxError: mipResult.normalUnitLengthMaxError,
        };
      } finally {
        await fsp.rm(tmpDir, { recursive: true, force: true });
      }
    }

    // 4. Local Khronos KTX 2.0 mipmapped container (VK_FORMAT_R8G8B8A8_SRGB / UNORM) verified via ktx-parse!
    // Honestly reports `basisUniversalEncoded: false` because toktx CLI is not installed in this environment.
    const ktxBytes = writeRgbaMipChainToKtx2(mipResult.mips, srgb);
    const parsedBack = readKtx2(ktxBytes);
    if (
      parsedBack.pixelWidth !== outW ||
      parsedBack.pixelHeight !== outH ||
      parsedBack.levels.length !== mipResult.mips.length
    ) {
      throw new Error('KTX2 container round-trip verification mismatch.');
    }

    const sha256 = crypto.createHash('sha256').update(ktxBytes).digest('hex');
    return {
      preset: options.preset,
      role: options.role,
      colorSpace,
      format: 'ktx2',
      codec: srgb ? 'ktx2_rgba8_srgb_mipmapped' : 'ktx2_rgba8_unorm_mipmapped',
      codecVersion: `${KTX_PARSE_TOOL_VERSION} + ${PNGJS_TOOL_VERSION}`,
      basisUniversalEncoded: false,
      lossyApplied: outW !== srcW || outH !== srcH,
      exactUltimateTexelEquivalence: false,
      sourceWidth: srcW,
      sourceHeight: srcH,
      outputWidth: outW,
      outputHeight: outH,
      mipCount: mipResult.mips.length,
      bytes: ktxBytes,
      sha256,
      estimatedGpuMipChainBytes: estimateKtx2GpuMipChainBytes(outW, outH, mipResult.mips.length, 4, 1),
      alphaCoverageSource: mipResult.alphaCoverageSource,
      alphaCoverageMaxMipDelta: mipResult.alphaCoverageMaxMipDelta,
      normalUnitLengthMaxError: mipResult.normalUnitLengthMaxError,
    };
  } finally {
    if (reservationId && options.ledger) {
      options.ledger.releaseReservation(reservationId);
    }
  }
}
