import * as THREE from 'three';
import type { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { read as readKtx2Container } from 'three/addons/libs/ktx-parse.module.js';
import { resolveAssetUrl } from '../rendering/graphicsPresets';
import type { HardwareResourceProfileId } from '../runtime/qualityPolicy';

export const RUNTIME_CODEC_VERSIONS = Object.freeze({
  threeVersion: '0.187.0',
  meshoptDecoder: 'three-bundled-meshoptimizer-1.1-wasm',
  ktx2Loader: 'three-0.187.0-KTX2Loader',
  basisTranscoder: 'three-0.187.0-basis_transcoder.wasm',
  ktxParse: '1.0.1',
});

export interface Ktx2ContainerHeaderSummary {
  readonly valid: boolean;
  readonly width: number;
  readonly height: number;
  readonly mipCount: number;
  readonly vkFormat: number;
  readonly supercompressionScheme: number;
  readonly isBasisUniversal: boolean;
  readonly isSrgb: boolean;
  readonly estimatedGpuMipChainBytes: number;
  readonly error?: string;
}

export interface RuntimeCodecDiagnostics {
  readonly versions: typeof RUNTIME_CODEC_VERSIONS;
  readonly meshoptDecoderSupported: boolean;
  readonly meshoptDecoderAttached: boolean;
  readonly ktx2LoaderAttached: boolean;
  readonly ktx2TranscoderPath: string;
  readonly ktx2WorkerLimit: number;
  readonly ktx2SupportDetected: boolean;
  readonly codecFailures: number;
  readonly lastCodecError: string | null;
}

/**
 * Estimates total GPU VRAM bytes for a 2D mip chain across block-compressed or RGBA8 formats (FRE-40).
 */
export function estimateKtx2GpuMipChainBytes(
  width: number,
  height: number,
  mipCount: number,
  bytesPerBlockOrPixel: number,
  blockDim = 1,
): number {
  let total = 0;
  let w = Math.max(1, Math.floor(width));
  let h = Math.max(1, Math.floor(height));
  const levels = Math.max(1, Math.floor(mipCount));

  for (let level = 0; level < levels; level++) {
    const bw = Math.max(1, Math.ceil(w / blockDim));
    const bh = Math.max(1, Math.ceil(h / blockDim));
    total += bw * bh * bytesPerBlockOrPixel;
    w = Math.max(1, w >> 1);
    h = Math.max(1, h >> 1);
  }
  return total;
}

/**
 * Parses and validates a KTX2 binary buffer before GPU upload or transcode (FRE-40).
 * Rejects corrupted containers cleanly without crashing loaders.
 */
export function inspectKtx2Container(bytes: Uint8Array): Ktx2ContainerHeaderSummary {
  try {
    const container = readKtx2Container(bytes);
    const width = container.pixelWidth;
    const height = container.pixelHeight;
    const mipCount = Math.max(1, container.levels.length);
    const dfd = container.dataFormatDescriptor[0];
    // KHR_DF_TRANSFER_SRGB = 2
    const isSrgb = Boolean(dfd && dfd.transferFunction === 2);
    // vkFormat === 0 (VK_FORMAT_UNDEFINED) indicates Basis Universal ETC1S / UASTC supercompressed payload
    const isBasisUniversal = container.vkFormat === 0;
    // Conservative GPU VRAM estimate: BC7/ASTC4x4 = 16 B per 4x4 block; RGBA8 = 4 B/px
    const estimatedGpuMipChainBytes = isBasisUniversal
      ? estimateKtx2GpuMipChainBytes(width, height, mipCount, 16, 4)
      : estimateKtx2GpuMipChainBytes(width, height, mipCount, 4, 1);

    return {
      valid: width > 0 && height > 0,
      width,
      height,
      mipCount,
      vkFormat: container.vkFormat,
      supercompressionScheme: container.supercompressionScheme,
      isBasisUniversal,
      isSrgb,
      estimatedGpuMipChainBytes,
    };
  } catch (err) {
    return {
      valid: false,
      width: 0,
      height: 0,
      mipCount: 0,
      vkFormat: 0,
      supercompressionScheme: 0,
      isBasisUniversal: false,
      isSrgb: false,
      estimatedGpuMipChainBytes: 0,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

/**
 * Single runtime codec adapter owned by `AssetManager` (FRE-40 & FRE-41).
 *
 * - Attaches Three.js's local `MeshoptDecoder` (meshoptimizer 1.1 WASM) to `GLTFLoader`.
 * - Configures Three.js's `KTX2Loader` with local `/assets/codecs/basis/` transcoder files
 *   (zero external CDN requests), enforces hardware-bounded `setWorkerLimit`, and runs
 *   `detectSupport(renderer)` when the single `WebGLRenderer` attaches.
 */
export class RuntimeCodecAdapter {
  private readonly transcoderPath: string;
  private ktx2Loader: KTX2Loader | null = null;
  private ktx2WorkerLimit = 1;
  private ktx2SupportDetected = false;
  private meshoptAttached = false;
  private ktx2Attached = false;
  private codecFailures = 0;
  private lastCodecError: string | null = null;

  constructor(options?: { hardwareProfile?: HardwareResourceProfileId; transcoderPath?: string }) {
    this.transcoderPath = options?.transcoderPath ?? resolveAssetUrl('/assets/codecs/basis/');
    this.ktx2WorkerLimit = this.computeWorkerLimit(options?.hardwareProfile ?? 'baseline_low');
  }

  private computeWorkerLimit(profile: HardwareResourceProfileId): number {
    if (profile === 'baseline_low') return 1;
    if (profile === 'mid_tier') return 2;
    return 2;
  }

  public setHardwareProfile(profile: HardwareResourceProfileId): void {
    this.ktx2WorkerLimit = this.computeWorkerLimit(profile);
    if (this.ktx2Loader && typeof this.ktx2Loader.setWorkerLimit === 'function') {
      this.ktx2Loader.setWorkerLimit(this.ktx2WorkerLimit);
    }
  }

  public isMeshoptSupported(): boolean {
    return Boolean(MeshoptDecoder && (MeshoptDecoder as { supported?: boolean }).supported !== false);
  }

  /**
   * Configures a `GLTFLoader` instance with local Meshopt and KTX2 decoders.
   */
  public configureGltfLoader(loader: GLTFLoader, loadingManager?: THREE.LoadingManager): void {
    if (this.isMeshoptSupported() && typeof loader.setMeshoptDecoder === 'function') {
      loader.setMeshoptDecoder(MeshoptDecoder);
      this.meshoptAttached = true;
    }

    if (!this.ktx2Loader) {
      this.ktx2Loader = new KTX2Loader(loadingManager);
      this.ktx2Loader.setTranscoderPath(this.transcoderPath);
      if (typeof this.ktx2Loader.setWorkerLimit === 'function') {
        this.ktx2Loader.setWorkerLimit(this.ktx2WorkerLimit);
      }
    }

    if (typeof loader.setKTX2Loader === 'function') {
      loader.setKTX2Loader(this.ktx2Loader);
      this.ktx2Attached = true;
    }
  }

  /**
   * Calls `KTX2Loader.detectSupport(renderer)` once the single `WebGLRenderer` is created.
   */
  public attachRenderer(renderer: THREE.WebGLRenderer): void {
    if (!this.ktx2Loader) {
      this.ktx2Loader = new KTX2Loader();
      this.ktx2Loader.setTranscoderPath(this.transcoderPath);
      if (typeof this.ktx2Loader.setWorkerLimit === 'function') {
        this.ktx2Loader.setWorkerLimit(this.ktx2WorkerLimit);
      }
    }
    try {
      this.ktx2Loader.detectSupport(renderer);
      this.ktx2SupportDetected = true;
    } catch (err) {
      this.recordFailure(err instanceof Error ? err.message : String(err));
    }
  }

  public getKtx2Loader(): KTX2Loader | null {
    return this.ktx2Loader;
  }

  public recordFailure(reason: string): void {
    this.codecFailures += 1;
    this.lastCodecError = reason;
  }

  public dispose(): void {
    if (this.ktx2Loader) {
      this.ktx2Loader.dispose();
      this.ktx2Loader = null;
    }
    this.ktx2Attached = false;
    this.ktx2SupportDetected = false;
  }

  public getDiagnostics(): RuntimeCodecDiagnostics {
    return {
      versions: RUNTIME_CODEC_VERSIONS,
      meshoptDecoderSupported: this.isMeshoptSupported(),
      meshoptDecoderAttached: this.meshoptAttached,
      ktx2LoaderAttached: this.ktx2Attached,
      ktx2TranscoderPath: this.transcoderPath,
      ktx2WorkerLimit: this.ktx2WorkerLimit,
      ktx2SupportDetected: this.ktx2SupportDetected,
      codecFailures: this.codecFailures,
      lastCodecError: this.lastCodecError,
    };
  }
}
