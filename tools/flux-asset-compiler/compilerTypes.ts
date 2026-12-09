import type { GraphicsQualityPreset } from '../../src/rendering/graphicsPresets';
import type { TextureSemanticRole } from '../../src/assets/bundleManifest';

export const COMPILER_VERSION = '1.0.0-a3' as const;

export interface PresetCompilePolicy {
  readonly preset: GraphicsQualityPreset;
  readonly maxTextureDimension: number | null; // null = original
  readonly vegetationLod0TargetTriangles: number | null; // null = original
  readonly allowGeometryDecimation: boolean;
  readonly allowLossyTextureCompression: boolean;
  readonly allowMeshoptQuantization: boolean;
  readonly preferLosslessMeshopt: boolean;
  readonly requireExactUltimateEquivalence: boolean;
  readonly ktx2ColorMode: 'etc1s' | 'uastc' | 'original_lossless';
  readonly ktx2NormalMode: 'uastc' | 'original_lossless';
}

export const PRESET_COMPILE_POLICIES: Readonly<Record<GraphicsQualityPreset, PresetCompilePolicy>> = {
  very_low: {
    preset: 'very_low',
    maxTextureDimension: 512,
    vegetationLod0TargetTriangles: 3_000,
    allowGeometryDecimation: true,
    allowLossyTextureCompression: true,
    allowMeshoptQuantization: false,
    preferLosslessMeshopt: true,
    requireExactUltimateEquivalence: false,
    ktx2ColorMode: 'etc1s',
    ktx2NormalMode: 'uastc',
  },
  low: {
    preset: 'low',
    maxTextureDimension: 1024,
    vegetationLod0TargetTriangles: 8_000,
    allowGeometryDecimation: true,
    allowLossyTextureCompression: true,
    allowMeshoptQuantization: false,
    preferLosslessMeshopt: true,
    requireExactUltimateEquivalence: false,
    ktx2ColorMode: 'etc1s',
    ktx2NormalMode: 'uastc',
  },
  medium: {
    preset: 'medium',
    maxTextureDimension: 2048,
    vegetationLod0TargetTriangles: 15_000,
    allowGeometryDecimation: true,
    allowLossyTextureCompression: true,
    allowMeshoptQuantization: false,
    preferLosslessMeshopt: true,
    requireExactUltimateEquivalence: false,
    ktx2ColorMode: 'etc1s',
    ktx2NormalMode: 'uastc',
  },
  high: {
    preset: 'high',
    maxTextureDimension: 2048,
    vegetationLod0TargetTriangles: 25_000,
    allowGeometryDecimation: true,
    allowLossyTextureCompression: true,
    allowMeshoptQuantization: false,
    preferLosslessMeshopt: true,
    requireExactUltimateEquivalence: false,
    ktx2ColorMode: 'uastc',
    ktx2NormalMode: 'uastc',
  },
  ultra: {
    preset: 'ultra',
    maxTextureDimension: 4096,
    vegetationLod0TargetTriangles: 60_000,
    allowGeometryDecimation: true,
    allowLossyTextureCompression: true,
    allowMeshoptQuantization: false,
    preferLosslessMeshopt: true,
    requireExactUltimateEquivalence: false,
    ktx2ColorMode: 'uastc',
    ktx2NormalMode: 'uastc',
  },
  ultimate: {
    preset: 'ultimate',
    maxTextureDimension: null,
    vegetationLod0TargetTriangles: null,
    allowGeometryDecimation: false,
    allowLossyTextureCompression: false,
    allowMeshoptQuantization: false,
    preferLosslessMeshopt: false, // Exact lossless uncompressed repack by default unless verified lossless equivalence requested
    requireExactUltimateEquivalence: true,
    ktx2ColorMode: 'original_lossless',
    ktx2NormalMode: 'original_lossless',
  },
};

export interface CompilerOptions {
  readonly masterDir: string;
  readonly outDir: string;
  readonly cacheDir: string;
  readonly presets: readonly GraphicsQualityPreset[];
  readonly memoryBudgetMb: number;
  readonly maxWorkers: number;
  readonly maxChunkBytes: number;
  readonly dryRun?: boolean;
  readonly resume?: boolean;
  readonly toktxPath?: string | null;
  readonly manifestRevision?: number;
  readonly signal?: AbortSignal;
  /** Optional hook for deterministic interruption/resume testing. */
  readonly abortAfterTasks?: number;
}

export interface ScannedSourceFile {
  readonly relativePath: string;
  readonly absolutePath: string;
  readonly ext: string;
  readonly byteLength: number;
  readonly sha256: string;
  readonly kind: 'model' | 'texture' | 'audio' | 'bin' | 'metadata' | 'unknown';
  readonly mapId: string;
  readonly assetGroupId: string;
  readonly textureRole?: TextureSemanticRole;
  readonly licenseRef: string;
  readonly licenseStatus: 'verified' | 'review_required' | 'missing';
}

export interface ScanInventoryReport {
  readonly masterDirCanonical: string;
  readonly totalFiles: number;
  readonly totalBytes: number;
  readonly models: number;
  readonly textures: number;
  readonly audio: number;
  readonly rejectedPaths: readonly { relativePath: string; reason: string }[];
  readonly files: readonly ScannedSourceFile[];
  readonly masterChecksums: Readonly<Record<string, string>>;
}

export interface PlannedCompileTask {
  readonly taskId: string;
  readonly assetId: string;
  readonly variantId: string;
  readonly sourceRelativePath: string;
  readonly sourceSha256: string;
  readonly kind: 'model' | 'texture';
  readonly preset: GraphicsQualityPreset;
  readonly mapId: string;
  readonly cacheKey: string;
  readonly estimatedPeakMemoryBytes: number;
  readonly blockedByMemoryBudget: boolean;
  readonly blockReason?: string;
}

export interface CompilePlanReport {
  readonly compilerVersion: string;
  readonly masterDirCanonical: string;
  readonly outDirCanonical: string;
  readonly cacheDirCanonical: string;
  readonly memoryBudgetBytes: number;
  readonly maxWorkers: number;
  readonly maxChunkBytes: number;
  readonly presets: readonly GraphicsQualityPreset[];
  readonly tasks: readonly PlannedCompileTask[];
  readonly blockedTasks: readonly PlannedCompileTask[];
  readonly estimatedCacheHits: number;
}

export interface CompileBuildReport {
  readonly ok: boolean;
  readonly dryRun: boolean;
  readonly resumed: boolean;
  readonly interrupted: boolean;
  readonly compilerVersion: string;
  readonly manifestPath: string | null;
  readonly totalTasks: number;
  readonly completedTasks: number;
  readonly cacheHits: number;
  readonly cacheMisses: number;
  readonly blockedTasks: number;
  readonly failedTasks: number;
  readonly uniquePhysicalPayloads: number;
  readonly payloadDedupReuseRatio: number;
  readonly masterChecksumDiffCount: number;
  readonly peakRssBytes: number;
  readonly toolVersions: Readonly<Record<string, string>>;
  readonly errors: readonly string[];
  readonly warnings: readonly string[];
}

export interface CompileVerifyReport {
  readonly valid: boolean;
  readonly manifestPath: string;
  readonly checkedPayloads: number;
  readonly missingPayloads: number;
  readonly hashMismatches: number;
  readonly schemaIssues: readonly string[];
  readonly masterChecksumDiffCount: number;
}
