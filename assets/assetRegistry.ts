import { ASSET_MANIFEST, type AssetKind, type AssetManifestEntry } from './manifest';
import { AUDIO_ASSET_MANIFEST, type AudioAssetManifestEntry, type AudioBusId } from '../audio/audioTypes';
import type { GraphicsQualityPreset } from '../rendering/graphicsPresets';

export type AssetCategory =
  | 'vehicle'
  | 'vegetation'
  | 'prop'
  | 'terrain'
  | 'architecture'
  | 'texture'
  | 'audio'
  | 'video'
  | 'procedural'
  | 'story_entity';

export type AssetApprovalState =
  | 'approved'
  | 'protected'
  | 'procedural_internal'
  | 'review_required'
  | 'rejected';

export type AssetLifecycleState =
  | 'unloaded'
  | 'queued'
  | 'loading'
  | 'loaded'
  | 'fallback'
  | 'evicted'
  | 'error'
  | 'rejected';

/**
 * Flux Runtime Engine representation class (Contract §3 / FRE-04).
 * - `sourceMaster`: Unapproved raw external master file (ALWAYS blocked from runtime fetch/load).
 * - `runtimeDerivative`: Normalized runtime tier asset (subject to tier triangle/texture targets).
 * - `runtimeOriginalFidelity`: Explicitly approved original-fidelity runtime asset for Ultimate
 *   (no arbitrary 25K cap; governed by GPU capability and conservative peak-memory admission).
 * - `proceduralInternal`: Internal engine procedural resource.
 * - `protectedRuntime`: Protected ship asset (e.g., Volvo240.glb, flux-intro.mp4).
 */
export type AssetRepresentationClass =
  | 'sourceMaster'
  | 'runtimeDerivative'
  | 'runtimeOriginalFidelity'
  | 'proceduralInternal'
  | 'protectedRuntime';

export type AssetSchemaVersion = '10.2.2-a' | '10.2.2-b-fixed-quality';

export type LodLevel = 'LOD0' | 'LOD1' | 'LOD2' | 'LOD3' | 'impostor';

export const LOD_LEVEL_ORDER: readonly LodLevel[] = [
  'LOD0',
  'LOD1',
  'LOD2',
  'LOD3',
  'impostor',
];

export type AssetFileFormat =
  | 'glb'
  | 'gltf'
  | 'ktx2'
  | 'webp'
  | 'png'
  | 'jpg'
  | 'ogg'
  | 'mp3'
  | 'wav'
  | 'mp4'
  | 'procedural';

export type PivotAlignment = 'bottom_center' | 'center' | 'origin';

export interface AssetMaterialProfile {
  readonly pbr: boolean;
  readonly alphaMasked?: boolean;
  readonly alphaTest?: number;
  readonly doubleSided?: boolean;
  readonly externalTextures?: boolean;
  readonly embeddedTextures?: boolean;
}

export interface AssetMinGpuCapabilities {
  readonly maxTextureSize?: number;
  readonly requiresWebGL2?: boolean;
}

export interface AssetLodSource {
  readonly level: LodLevel;
  readonly path: string | null;
  readonly format: AssetFileFormat;
  readonly estimatedTriangles: number;
  readonly estimatedCpuBytes: number;
  readonly estimatedGpuBytes: number;
  readonly maxTextureDimension?: number;
  readonly drawCallEstimate?: number;
}

export interface AssetPresetRepresentation {
  readonly preset: GraphicsQualityPreset;
  readonly representationClass: AssetRepresentationClass;
  readonly path: string | null;
  readonly format: AssetFileFormat;
  readonly estimatedTriangles: number;
  readonly estimatedCpuBytes: number;
  readonly estimatedGpuBytes: number;
  readonly maxTextureDimension?: number;
  readonly dependencies?: readonly string[];
  readonly minGpuCapabilities?: AssetMinGpuCapabilities;
}

export interface AssetVariantDescriptor {
  readonly variantId: string;
  readonly label?: string;
  readonly weight: number;
  readonly instancingCompatible: boolean;
  readonly pivot: PivotAlignment;
  readonly lods: Partial<Record<LodLevel, AssetLodSource>>;
  readonly sharedTextureIds?: readonly string[];
  readonly materialProfile?: AssetMaterialProfile;
}

export interface SpatialAudioMetadata {
  readonly bus: AudioBusId;
  readonly channels: 1 | 2;
  readonly sampleRateHz: number;
  readonly durationS: number;
  readonly spatialized: boolean;
  readonly refDistanceM?: number;
  readonly maxDistanceM?: number;
}

export interface RuntimeAssetDescriptor {
  readonly id: string;
  readonly category: AssetCategory;
  readonly kind: AssetKind;
  readonly format: AssetFileFormat;
  readonly path: string | null;
  readonly approvalState: AssetApprovalState;
  readonly available: boolean;
  readonly schemaVersion?: AssetSchemaVersion;
  readonly manifestRevision?: number;
  readonly representationClass?: AssetRepresentationClass;
  readonly sourceHash?: string;
  readonly licenseRef?: string;
  readonly protectedResource?: boolean;
  readonly preserveOriginalGeometry?: boolean;
  readonly sha256?: string;
  readonly dependencies: readonly string[];
  readonly fallbackId?: string;
  readonly fallbackStrategy: string;
  readonly estimatedTriangles?: number;
  readonly estimatedCpuBytes: number;
  readonly estimatedGpuBytes: number;
  readonly instancingCompatible?: boolean;
  readonly pivot?: PivotAlignment;
  readonly lods?: Partial<Record<LodLevel, AssetLodSource>>;
  readonly variants?: readonly AssetVariantDescriptor[];
  readonly presetRepresentations?: Partial<Record<GraphicsQualityPreset, AssetPresetRepresentation>>;
  readonly minGpuCapabilities?: AssetMinGpuCapabilities;
  readonly sharedTextureIds?: readonly string[];
  readonly materialProfile?: AssetMaterialProfile;
  readonly spatialAudio?: SpatialAudioMetadata;
  readonly notes: string;
}

export type AssetValidationIssueCode =
  | 'INVALID_ID'
  | 'DUPLICATE_ID'
  | 'UNSAFE_PATH'
  | 'MISSING_DEPENDENCY'
  | 'CIRCULAR_DEPENDENCY'
  | 'UNAPPROVED_EXTERNAL_ASSET'
  | 'SOURCE_MASTER_BLOCKED'
  | 'VEGETATION_POLY_BUDGET_EXCEEDED'
  | 'LOD_ORDER_NON_MONOTONIC'
  | 'EMPTY_VARIANT_LODS'
  | 'NEGATIVE_MEMORY_ESTIMATE'
  | 'INVALID_MEMORY_ESTIMATE'
  | 'PROTECTED_ASSET_MUTATION';

export interface AssetValidationIssue {
  readonly assetId: string;
  readonly severity: 'error' | 'warning';
  readonly code: AssetValidationIssueCode;
  readonly message: string;
}

export interface AssetRegistryValidationReport {
  readonly valid: boolean;
  readonly totalAssets: number;
  readonly approvedRuntimeCount: number;
  readonly reviewRequiredCount: number;
  readonly rejectedCount: number;
  readonly protectedCount: number;
  readonly proceduralCount: number;
  readonly issues: readonly AssetValidationIssue[];
}

export type AssetLoadEligibilityReason =
  | 'eligible'
  | 'not_registered'
  | 'unavailable'
  | 'approval_required'
  | 'rejected'
  | 'quarantined_metadata_mismatch'
  | 'source_master_blocked'
  | 'vegetation_poly_budget_exceeded'
  | 'missing_preset_representation'
  | 'unsafe_path'
  | 'missing_dependency'
  | 'unapproved_dependency'
  | 'circular_dependency';

export interface AssetLoadEligibility {
  readonly allowed: boolean;
  readonly reason: AssetLoadEligibilityReason;
  readonly detail: string;
}

export interface DependencyClosureResult {
  readonly ok: boolean;
  readonly rootId: string;
  readonly preset: GraphicsQualityPreset | null;
  readonly manifestRevision: number;
  /** Deterministic bottom-up load order (dependencies first, root last). */
  readonly orderedIds: readonly string[];
  readonly directDependencies: readonly string[];
  readonly missingIds: readonly string[];
  readonly cyclePath: readonly string[] | null;
  readonly totalEstimatedCpuBytes: number;
  readonly totalEstimatedGpuBytes: number;
}

export interface ManifestRevisionLease {
  readonly leaseId: string;
  readonly ownerId: string;
  readonly revision: number;
  readonly acquiredAtMs: number;
  readonly released: boolean;
  release(): void;
}

export interface ManifestRevisionSwapResult {
  readonly applied: boolean;
  readonly previousRevision: number;
  readonly activeRevision: number;
  readonly issues: readonly AssetValidationIssue[];
  readonly reason: string;
}

export interface DecodedMetadataVerification {
  readonly valid: boolean;
  readonly assetId: string;
  readonly quarantined: boolean;
  readonly declaredTriangles: number;
  readonly observedTriangles: number;
  readonly declaredGpuBytes: number;
  readonly observedGpuBytes: number;
  readonly reason: string;
}

export interface AssetRegistryDiagnostics {
  readonly manifestRevision: number;
  readonly totalAssets: number;
  readonly activeRevisionLeases: number;
  readonly quarantinedAssetIds: readonly string[];
  readonly blockedMasterLoadCount: number;
  readonly blockedFetchAttempts: number;
  readonly validationReasonHistogram: Readonly<Record<string, number>>;
}

/**
 * Runtime hard safety ceiling for normalized foliage/vegetation derivative LOD0 meshes (High target).
 * Master source models (e.g., pine_tree_01_4k at 6,951,524 tris or fir_tree_01_4k at 4,176,819 tris)
 * MUST NEVER be loaded directly into gameplay runtime.
 * Approved `runtimeOriginalFidelity` Ultimate assets are governed by GPU capability + peak memory
 * admission rather than this derivative ceiling.
 */
export const MAX_RUNTIME_VEGETATION_LOD0_TRIANGLES = 25_000;

/**
 * Runtime soft/hard triangle ceiling for standard roadside props (non-hero-vehicle).
 */
export const MAX_RUNTIME_PROP_LOD0_TRIANGLES = 50_000;

const STABLE_ID_REGEX = /^[a-z0-9][a-z0-9_-]{1,95}$/;

const RAW_MASTER_PATH_PATTERN =
  /(?:^|\/)(?:source_?masters?|raw_?masters?|masters_?external|unapproved_?masters)(?:\/|$)/i;

/**
 * Strict static path sanitizer (FRE-04):
 * Rejects protocols, protocol-relative paths, raw or percent-encoded path traversal (`..`, `%2e%2e`,
 * `%252e`), backslashes (`\`, `%5c`), null bytes (`\0`, `%00`), Windows drive prefixes, and control chars.
 */
export function isSafeStaticAssetPath(assetPath: string | null): boolean {
  if (assetPath === null) return true;
  if (typeof assetPath !== 'string') return false;
  const trimmed = assetPath.trim();
  if (trimmed.length === 0) return false;
  if (/[\u0000-\u001f\u007f]/.test(trimmed)) return false;
  if (/^(https?:|file:|data:|javascript:|blob:|vbscript:|ftp:|\/\/)/i.test(trimmed)) return false;
  if (/^[a-zA-Z]:/.test(trimmed)) return false;
  if (trimmed.includes('..') || trimmed.includes('\\') || trimmed.includes('\0')) return false;
  if (/%00|%2e|%5c|%2f/i.test(trimmed)) return false;

  // Iterative percent-decoding guard against double/triple-encoded traversal
  let decoded = trimmed;
  for (let pass = 0; pass < 3; pass++) {
    let next: string;
    try {
      next = decodeURIComponent(decoded);
    } catch {
      return false;
    }
    if (next.includes('..') || next.includes('\\') || next.includes('\0') || /[\u0000-\u001f]/.test(next)) {
      return false;
    }
    if (next === decoded) break;
    decoded = next;
  }

  return trimmed.startsWith('/') || trimmed.startsWith('./') || trimmed.startsWith('assets/');
}

export function isSourceMasterDescriptor(desc: RuntimeAssetDescriptor, targetPath?: string | null): boolean {
  if (desc.representationClass === 'sourceMaster') return true;
  const p = targetPath ?? desc.path;
  if (p && RAW_MASTER_PATH_PATTERN.test(p)) return true;
  return false;
}

export function inferRepresentationClass(desc: RuntimeAssetDescriptor): AssetRepresentationClass {
  if (desc.representationClass) return desc.representationClass;
  if (desc.protectedResource || desc.approvalState === 'protected') return 'protectedRuntime';
  if (desc.approvalState === 'procedural_internal' || desc.format === 'procedural') {
    return 'proceduralInternal';
  }
  if (desc.path && RAW_MASTER_PATH_PATTERN.test(desc.path)) return 'sourceMaster';
  return 'runtimeDerivative';
}

function inferFormatFromPath(path: string | null, kind: AssetKind): AssetFileFormat {
  if (!path) return 'procedural';
  const lower = path.toLowerCase();
  if (lower.endsWith('.glb')) return 'glb';
  if (lower.endsWith('.gltf')) return 'gltf';
  if (lower.endsWith('.ktx2')) return 'ktx2';
  if (lower.endsWith('.webp')) return 'webp';
  if (lower.endsWith('.png')) return 'png';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'jpg';
  if (lower.endsWith('.ogg')) return 'ogg';
  if (lower.endsWith('.mp3')) return 'mp3';
  if (lower.endsWith('.wav')) return 'wav';
  if (lower.endsWith('.mp4')) return 'mp4';
  if (kind === 'procedural') return 'procedural';
  return 'glb';
}

function inferCategoryFromLegacy(entry: AssetManifestEntry): AssetCategory {
  if (entry.id.startsWith('volvo_')) return 'vehicle';
  if (entry.kind === 'video') return 'video';
  if (entry.kind === 'audio' || entry.id.startsWith('audio_')) return 'audio';
  if (entry.id.includes('forest')) return 'vegetation';
  if (entry.id.includes('road')) return 'terrain';
  if (entry.kind === 'texture' || entry.id.includes('texture')) return 'texture';
  return 'procedural';
}

export function descriptorFromLegacyManifest(entry: AssetManifestEntry): RuntimeAssetDescriptor {
  const category = inferCategoryFromLegacy(entry);
  const isProtected = entry.id === 'volvo_240_phase03' || entry.id === 'flux_intro_video';
  const approvalState: AssetApprovalState = isProtected
    ? 'protected'
    : entry.licenseStatus === 'procedural_internal'
      ? 'procedural_internal'
      : entry.available && entry.licenseStatus === 'verified_license'
        ? 'approved'
        : 'review_required';

  const isVolvo = entry.id === 'volvo_240_phase03';

  return {
    id: entry.id,
    category,
    kind: entry.kind,
    format: inferFormatFromPath(entry.path, entry.kind),
    path: entry.path,
    approvalState,
    available: entry.available,
    schemaVersion: '10.2.2-b-fixed-quality',
    manifestRevision: 1,
    representationClass: isProtected
      ? 'protectedRuntime'
      : approvalState === 'procedural_internal'
        ? 'proceduralInternal'
        : 'runtimeDerivative',
    protectedResource: isProtected,
    preserveOriginalGeometry: entry.preserveOriginalGeometry,
    sha256: entry.sha256,
    sourceHash: entry.sha256,
    licenseRef: entry.licenseStatus,
    dependencies: [],
    fallbackStrategy: entry.fallbackStrategy,
    estimatedTriangles: isVolvo ? 352_462 : 0,
    estimatedCpuBytes: isVolvo ? 21_130_228 : entry.id === 'flux_intro_video' ? 445_202 : 256 * 1024,
    estimatedGpuBytes: isVolvo ? 42 * 1024 * 1024 : 512 * 1024,
    instancingCompatible: false,
    pivot: 'origin',
    materialProfile:
      entry.kind === 'gltf'
        ? { pbr: true, embeddedTextures: isVolvo, externalTextures: !isVolvo }
        : undefined,
    notes: entry.notes,
  };
}

export function descriptorFromAudioManifest(entry: AudioAssetManifestEntry): RuntimeAssetDescriptor {
  const busMap: Record<AudioAssetManifestEntry['category'], AudioBusId> = {
    engine: 'vehicle',
    road: 'vehicle',
    environment: 'environment',
    cockpit: 'cabin',
    radio: 'radio',
    opening: 'cinematic',
    story: 'entity',
    music: 'music',
  };
  const estimatedDecodedBytes = Math.max(
    16_384,
    Math.round(entry.durationS * entry.sampleRateHz * entry.channels * 4),
  );
  const isProcedural = entry.runtimeSource === 'procedural_synthesized';
  return {
    id: `audio_${entry.id}`,
    category: 'audio',
    kind: 'audio',
    format: isProcedural ? 'procedural' : inferFormatFromPath(entry.localPath, 'audio'),
    path: isProcedural ? null : entry.localPath,
    approvalState: isProcedural ? 'procedural_internal' : 'review_required',
    available: isProcedural,
    schemaVersion: '10.2.2-b-fixed-quality',
    manifestRevision: 1,
    representationClass: isProcedural ? 'proceduralInternal' : 'runtimeDerivative',
    protectedResource: false,
    dependencies: [],
    fallbackStrategy: `Procedural WebAudio synthesis (${entry.originalFormat})`,
    estimatedCpuBytes: estimatedDecodedBytes,
    estimatedGpuBytes: 0,
    spatialAudio: {
      bus: busMap[entry.category],
      channels: entry.channels,
      sampleRateHz: entry.sampleRateHz,
      durationS: entry.durationS,
      spatialized: entry.category === 'story' || entry.category === 'environment',
      refDistanceM: entry.category === 'story' ? 4 : 8,
      maxDistanceM: entry.category === 'story' ? 140 : 180,
    },
    notes: `${entry.usage}. Future replacement: ${entry.phase10RecommendedReplacement}`,
  };
}

function collectLodTriangleCounts(
  desc: RuntimeAssetDescriptor,
): Array<{ tag: string; lods: Partial<Record<LodLevel, AssetLodSource>> }> {
  const sets: Array<{ tag: string; lods: Partial<Record<LodLevel, AssetLodSource>> }> = [];
  if (desc.lods) {
    sets.push({ tag: 'default', lods: desc.lods });
  }
  if (desc.variants) {
    for (const v of desc.variants) {
      sets.push({ tag: v.variantId, lods: v.lods });
    }
  }
  return sets;
}

export function getPeakTrianglesForDescriptor(desc: RuntimeAssetDescriptor): number {
  let peak = desc.estimatedTriangles ?? 0;
  for (const set of collectLodTriangleCounts(desc)) {
    for (const src of Object.values(set.lods)) {
      if (src && src.estimatedTriangles > peak) {
        peak = src.estimatedTriangles;
      }
    }
  }
  if (desc.presetRepresentations) {
    for (const rep of Object.values(desc.presetRepresentations)) {
      if (rep && rep.estimatedTriangles > peak) {
        peak = rep.estimatedTriangles;
      }
    }
  }
  return peak;
}

function collectDescriptorAllDependencies(
  desc: RuntimeAssetDescriptor,
  preset?: GraphicsQualityPreset,
): string[] {
  const deps = new Set<string>(desc.dependencies);
  if (desc.sharedTextureIds) {
    for (const texId of desc.sharedTextureIds) deps.add(texId);
  }
  if (desc.variants) {
    for (const v of desc.variants) {
      if (v.sharedTextureIds) {
        for (const texId of v.sharedTextureIds) deps.add(texId);
      }
    }
  }
  if (preset && desc.presetRepresentations?.[preset]?.dependencies) {
    for (const depId of desc.presetRepresentations[preset]!.dependencies!) {
      deps.add(depId);
    }
  } else if (!preset && desc.presetRepresentations) {
    for (const rep of Object.values(desc.presetRepresentations)) {
      if (rep?.dependencies) {
        for (const depId of rep.dependencies) deps.add(depId);
      }
    }
  }
  return Array.from(deps).sort();
}

export function validateAssetDescriptor(desc: RuntimeAssetDescriptor): AssetValidationIssue[] {
  const issues: AssetValidationIssue[] = [];

  if (!STABLE_ID_REGEX.test(desc.id)) {
    issues.push({
      assetId: desc.id,
      severity: 'error',
      code: 'INVALID_ID',
      message: `Asset ID "${desc.id}" must be 2–96 lowercase alphanumeric characters, underscores, or hyphens.`,
    });
  }

  if (!isSafeStaticAssetPath(desc.path)) {
    issues.push({
      assetId: desc.id,
      severity: 'error',
      code: 'UNSAFE_PATH',
      message: `Asset "${desc.id}" specifies an unsafe or non-static path "${String(desc.path)}".`,
    });
  }

  if (
    !Number.isFinite(desc.estimatedCpuBytes) ||
    !Number.isFinite(desc.estimatedGpuBytes) ||
    !Number.isSafeInteger(Math.round(desc.estimatedCpuBytes)) ||
    !Number.isSafeInteger(Math.round(desc.estimatedGpuBytes))
  ) {
    issues.push({
      assetId: desc.id,
      severity: 'error',
      code: 'INVALID_MEMORY_ESTIMATE',
      message: `Asset "${desc.id}" has non-finite or unsafe CPU/GPU byte estimate.`,
    });
  } else if (desc.estimatedCpuBytes < 0 || desc.estimatedGpuBytes < 0) {
    issues.push({
      assetId: desc.id,
      severity: 'error',
      code: 'NEGATIVE_MEMORY_ESTIMATE',
      message: `Asset "${desc.id}" has negative estimated CPU or GPU bytes.`,
    });
  }

  // Raw external sourceMaster paths are unconditionally blocked from runtime
  if (isSourceMasterDescriptor(desc)) {
    issues.push({
      assetId: desc.id,
      severity: 'error',
      code: 'SOURCE_MASTER_BLOCKED',
      message: `Asset "${desc.id}" references a raw sourceMaster asset and is unconditionally blocked from gameplay runtime.`,
    });
  }

  // Validate preset representations if present
  if (desc.presetRepresentations) {
    for (const [presetKey, rep] of Object.entries(desc.presetRepresentations)) {
      if (!rep) continue;
      if (!isSafeStaticAssetPath(rep.path)) {
        issues.push({
          assetId: desc.id,
          severity: 'error',
          code: 'UNSAFE_PATH',
          message: `Asset "${desc.id}" preset "${presetKey}" has unsafe path "${String(rep.path)}".`,
        });
      }
      if (rep.representationClass === 'sourceMaster' || (rep.path && RAW_MASTER_PATH_PATTERN.test(rep.path))) {
        issues.push({
          assetId: desc.id,
          severity: 'error',
          code: 'SOURCE_MASTER_BLOCKED',
          message: `Asset "${desc.id}" preset "${presetKey}" points to a raw sourceMaster asset.`,
        });
      }
      if (rep.estimatedCpuBytes < 0 || rep.estimatedGpuBytes < 0) {
        issues.push({
          assetId: desc.id,
          severity: 'error',
          code: 'NEGATIVE_MEMORY_ESTIMATE',
          message: `Asset "${desc.id}" preset "${presetKey}" has negative memory estimate.`,
        });
      }
    }
  }

  // Validate LOD sources & monotonicity
  for (const set of collectLodTriangleCounts(desc)) {
    const orderedTris: Array<{ level: LodLevel; tris: number }> = [];
    for (const level of LOD_LEVEL_ORDER) {
      const src = set.lods[level];
      if (!src) continue;
      if (!isSafeStaticAssetPath(src.path)) {
        issues.push({
          assetId: desc.id,
          severity: 'error',
          code: 'UNSAFE_PATH',
          message: `Asset "${desc.id}" (${set.tag}/${level}) has unsafe path "${String(src.path)}".`,
        });
      }
      if (src.estimatedCpuBytes < 0 || src.estimatedGpuBytes < 0) {
        issues.push({
          assetId: desc.id,
          severity: 'error',
          code: 'NEGATIVE_MEMORY_ESTIMATE',
          message: `Asset "${desc.id}" (${set.tag}/${level}) has negative memory estimate.`,
        });
      }
      orderedTris.push({ level, tris: src.estimatedTriangles });
    }
    if (desc.variants && set.tag !== 'default' && orderedTris.length === 0) {
      issues.push({
        assetId: desc.id,
        severity: 'error',
        code: 'EMPTY_VARIANT_LODS',
        message: `Variant "${set.tag}" on asset "${desc.id}" defines no LOD sources.`,
      });
    }
    for (let i = 1; i < orderedTris.length; i++) {
      if (orderedTris[i].tris > orderedTris[i - 1].tris) {
        issues.push({
          assetId: desc.id,
          severity: 'error',
          code: 'LOD_ORDER_NON_MONOTONIC',
          message: `Asset "${desc.id}" (${set.tag}) has ${orderedTris[i].level} (${orderedTris[i].tris} tris) > ${orderedTris[i - 1].level} (${orderedTris[i - 1].tris} tris).`,
        });
      }
    }
  }

  // Strict vegetation high-poly safety check for non-Ultimate derivative assets.
  // Explicitly approved `runtimeOriginalFidelity` Ultimate assets are exempt from the 25K derivative cap
  // (governed by GPU capability + conservative memory admission instead).
  const repClass = inferRepresentationClass(desc);
  if (
    desc.category === 'vegetation' &&
    desc.approvalState !== 'procedural_internal' &&
    repClass !== 'runtimeOriginalFidelity'
  ) {
    const peakTris = getPeakTrianglesForDescriptor(desc);
    if (peakTris > MAX_RUNTIME_VEGETATION_LOD0_TRIANGLES) {
      issues.push({
        assetId: desc.id,
        severity: 'error',
        code: 'VEGETATION_POLY_BUDGET_EXCEEDED',
        message: `Vegetation asset "${desc.id}" (${peakTris.toLocaleString()} tris) exceeds runtime derivative LOD0 ceiling (${MAX_RUNTIME_VEGETATION_LOD0_TRIANGLES.toLocaleString()} tris) and is blocked from runtime gameplay.`,
      });
    }
  }

  // Warn if an external asset is marked available while still review_required or rejected
  if (
    desc.available &&
    (desc.approvalState === 'review_required' || desc.approvalState === 'rejected')
  ) {
    issues.push({
      assetId: desc.id,
      severity: 'warning',
      code: 'UNAPPROVED_EXTERNAL_ASSET',
      message: `Asset "${desc.id}" has approvalState="${desc.approvalState}" and will be blocked from external loading until approved.`,
    });
  }

  return issues;
}

export function validateAssetRegistry(
  descriptors: readonly RuntimeAssetDescriptor[],
): AssetRegistryValidationReport {
  const issues: AssetValidationIssue[] = [];
  const byId = new Map<string, RuntimeAssetDescriptor>();

  let approvedRuntimeCount = 0;
  let reviewRequiredCount = 0;
  let rejectedCount = 0;
  let protectedCount = 0;
  let proceduralCount = 0;

  for (const desc of descriptors) {
    if (byId.has(desc.id)) {
      issues.push({
        assetId: desc.id,
        severity: 'error',
        code: 'DUPLICATE_ID',
        message: `Duplicate asset ID "${desc.id}" in registry.`,
      });
    } else {
      byId.set(desc.id, desc);
    }

    switch (desc.approvalState) {
      case 'approved':
        approvedRuntimeCount += 1;
        break;
      case 'review_required':
        reviewRequiredCount += 1;
        break;
      case 'rejected':
        rejectedCount += 1;
        break;
      case 'protected':
        protectedCount += 1;
        break;
      case 'procedural_internal':
        proceduralCount += 1;
        break;
    }

    issues.push(...validateAssetDescriptor(desc));
  }

  // Check dependency existence & shared texture references
  for (const desc of descriptors) {
    const allDeps = collectDescriptorAllDependencies(desc);
    for (const depId of allDeps) {
      if (!byId.has(depId)) {
        issues.push({
          assetId: desc.id,
          severity: 'error',
          code: 'MISSING_DEPENDENCY',
          message: `Asset "${desc.id}" depends on unknown asset "${depId}".`,
        });
      }
    }
  }

  // Deterministic 3-color DFS cycle detection across full dependency graph
  const visitState = new Map<string, 0 | 1 | 2>();
  const dfs = (id: string, trail: string[]): void => {
    visitState.set(id, 1);
    const desc = byId.get(id);
    if (desc) {
      for (const depId of collectDescriptorAllDependencies(desc)) {
        const st = visitState.get(depId) ?? 0;
        if (st === 1) {
          issues.push({
            assetId: id,
            severity: 'error',
            code: 'CIRCULAR_DEPENDENCY',
            message: `Circular dependency detected: ${[...trail, depId].join(' -> ')}.`,
          });
        } else if (st === 0 && byId.has(depId)) {
          dfs(depId, [...trail, depId]);
        }
      }
    }
    visitState.set(id, 2);
  };

  for (const id of Array.from(byId.keys()).sort()) {
    if ((visitState.get(id) ?? 0) === 0) {
      dfs(id, [id]);
    }
  }

  const hasError = issues.some((i) => i.severity === 'error');
  return {
    valid: !hasError,
    totalAssets: descriptors.length,
    approvedRuntimeCount,
    reviewRequiredCount,
    rejectedCount,
    protectedCount,
    proceduralCount,
    issues,
  };
}

/**
 * Centralized Runtime Asset Registry & Dependency Graph (Phase 10.2.2-A + A2 FRE-04).
 *
 * - Stores stable asset IDs, categories, dependencies, variants, LOD metadata, preset representations,
 *   approval states, representation classes, and lifecycle states.
 * - Enforces atomic manifest revisions with active revision leases.
 * - Provides deterministic O(V+E) topological dependency closure with cycle detection.
 * - Unconditionally blocks raw `sourceMaster` paths, path traversal, and tampered decoded metadata.
 */
export class AssetRegistry {
  private readonly descriptors = new Map<string, RuntimeAssetDescriptor>();
  private readonly lifecycleStates = new Map<string, AssetLifecycleState>();
  private readonly legacyEntries = new Map<string, AssetManifestEntry>();
  private readonly quarantinedAssets = new Map<string, string>();
  private readonly activeRevisionLeases = new Map<string, { ownerId: string; revision: number; acquiredAtMs: number }>();
  private readonly validationReasonHistogram = new Map<string, number>();

  private manifestRevision = 1;
  private leaseSeq = 1;
  private blockedMasterLoadCount = 0;
  private blockedFetchAttempts = 0;

  constructor(options?: {
    legacyManifest?: readonly AssetManifestEntry[];
    audioManifest?: readonly AudioAssetManifestEntry[];
    extraDescriptors?: readonly RuntimeAssetDescriptor[];
  }) {
    const legacy = options?.legacyManifest ?? ASSET_MANIFEST;
    for (const entry of legacy) {
      this.legacyEntries.set(entry.id, entry);
      const desc = descriptorFromLegacyManifest(entry);
      this.descriptors.set(desc.id, desc);
      this.lifecycleStates.set(desc.id, desc.available ? 'unloaded' : 'fallback');
    }

    const audio = options?.audioManifest ?? AUDIO_ASSET_MANIFEST;
    for (const entry of audio) {
      const desc = descriptorFromAudioManifest(entry);
      if (!this.descriptors.has(desc.id)) {
        this.descriptors.set(desc.id, desc);
        this.lifecycleStates.set(desc.id, 'unloaded');
      }
    }

    if (options?.extraDescriptors) {
      for (const desc of options.extraDescriptors) {
        this.register(desc);
      }
    }
  }

  private recordReason(code: string): void {
    this.validationReasonHistogram.set(code, (this.validationReasonHistogram.get(code) ?? 0) + 1);
  }

  public getManifestRevision(): number {
    return this.manifestRevision;
  }

  public acquireRevisionLease(ownerId: string): ManifestRevisionLease {
    const leaseId = `revlease_${this.leaseSeq++}`;
    const revision = this.manifestRevision;
    const acquiredAtMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    this.activeRevisionLeases.set(leaseId, { ownerId, revision, acquiredAtMs });
    let released = false;
    return {
      leaseId,
      ownerId,
      revision,
      acquiredAtMs,
      get released() {
        return released;
      },
      release: () => {
        if (released) return;
        released = true;
        this.activeRevisionLeases.delete(leaseId);
      },
    };
  }

  /**
   * Atomically validates and swaps an entire manifest revision (FRE-04).
   * If validation fails or a protected asset would be dropped/mutated, the previous revision
   * remains completely intact and no partial mutation occurs.
   */
  public applyManifestRevision(
    nextDescriptors: readonly RuntimeAssetDescriptor[],
    options?: { expectedRevision?: number },
  ): ManifestRevisionSwapResult {
    if (
      options?.expectedRevision !== undefined &&
      options.expectedRevision !== this.manifestRevision
    ) {
      this.recordReason('REVISION_MISMATCH');
      return {
        applied: false,
        previousRevision: this.manifestRevision,
        activeRevision: this.manifestRevision,
        issues: [],
        reason: `Expected revision ${options.expectedRevision}, active revision is ${this.manifestRevision}.`,
      };
    }

    // Ensure every protected asset from the current revision is preserved unmodified
    const nextById = new Map<string, RuntimeAssetDescriptor>();
    for (const desc of nextDescriptors) {
      nextById.set(desc.id, desc);
    }

    const protectedIssues: AssetValidationIssue[] = [];
    for (const existing of this.descriptors.values()) {
      if (!existing.protectedResource) continue;
      const candidate = nextById.get(existing.id);
      if (
        !candidate ||
        candidate.path !== existing.path ||
        candidate.sha256 !== existing.sha256 ||
        !candidate.protectedResource
      ) {
        protectedIssues.push({
          assetId: existing.id,
          severity: 'error',
          code: 'PROTECTED_ASSET_MUTATION',
          message: `Protected asset "${existing.id}" cannot be removed or altered by manifest revision.`,
        });
      }
    }

    const report = validateAssetRegistry(nextDescriptors);
    const allIssues = [...protectedIssues, ...report.issues];
    if (protectedIssues.length > 0 || !report.valid) {
      for (const issue of allIssues) {
        if (issue.severity === 'error') this.recordReason(issue.code);
      }
      return {
        applied: false,
        previousRevision: this.manifestRevision,
        activeRevision: this.manifestRevision,
        issues: allIssues,
        reason: 'Candidate manifest revision failed validation; previous revision preserved atomically.',
      };
    }

    const prevRevision = this.manifestRevision;
    const nextRevision = prevRevision + 1;

    // Atomic replacement of descriptor map
    this.descriptors.clear();
    for (const desc of nextDescriptors) {
      this.descriptors.set(desc.id, { ...desc, manifestRevision: nextRevision });
      if (!this.lifecycleStates.has(desc.id)) {
        this.lifecycleStates.set(desc.id, desc.available ? 'unloaded' : 'fallback');
      }
    }
    for (const key of Array.from(this.lifecycleStates.keys())) {
      if (!this.descriptors.has(key)) {
        this.lifecycleStates.delete(key);
      }
    }

    this.manifestRevision = nextRevision;
    return {
      applied: true,
      previousRevision: prevRevision,
      activeRevision: nextRevision,
      issues: allIssues,
      reason: `Applied manifest revision ${nextRevision} (${nextDescriptors.length} assets).`,
    };
  }

  public register(desc: RuntimeAssetDescriptor, options?: { overwrite?: boolean }): AssetValidationIssue[] {
    if (this.descriptors.has(desc.id) && !options?.overwrite) {
      this.recordReason('DUPLICATE_ID');
      return [
        {
          assetId: desc.id,
          severity: 'error',
          code: 'DUPLICATE_ID',
          message: `Asset "${desc.id}" is already registered.`,
        },
      ];
    }

    const existing = this.descriptors.get(desc.id);
    if (existing?.protectedResource) {
      this.recordReason('PROTECTED_ASSET_MUTATION');
      return [
        {
          assetId: desc.id,
          severity: 'error',
          code: 'DUPLICATE_ID',
          message: `Protected asset "${desc.id}" cannot be overwritten.`,
        },
      ];
    }

    const issues = validateAssetDescriptor(desc);
    for (const issue of issues) {
      if (issue.severity === 'error') this.recordReason(issue.code);
    }

    this.descriptors.set(desc.id, {
      ...desc,
      manifestRevision: desc.manifestRevision ?? this.manifestRevision,
    });
    const isRejected =
      desc.approvalState === 'rejected' ||
      issues.some(
        (i) => i.code === 'VEGETATION_POLY_BUDGET_EXCEEDED' || i.code === 'SOURCE_MASTER_BLOCKED',
      );
    this.lifecycleStates.set(desc.id, isRejected ? 'rejected' : 'unloaded');
    return issues;
  }

  public get(id: string): RuntimeAssetDescriptor | undefined {
    return this.descriptors.get(id);
  }

  public getLegacyEntry(id: string): AssetManifestEntry | undefined {
    return this.legacyEntries.get(id);
  }

  public listLegacyEntries(): readonly AssetManifestEntry[] {
    return Array.from(this.legacyEntries.values());
  }

  public listAll(): readonly RuntimeAssetDescriptor[] {
    return Array.from(this.descriptors.values());
  }

  public listByCategory(category: AssetCategory): readonly RuntimeAssetDescriptor[] {
    return Array.from(this.descriptors.values()).filter((d) => d.category === category);
  }

  public getLifecycleState(id: string): AssetLifecycleState {
    return this.lifecycleStates.get(id) ?? 'unloaded';
  }

  public setLifecycleState(id: string, state: AssetLifecycleState): void {
    if (this.descriptors.has(id)) {
      this.lifecycleStates.set(id, state);
    }
  }

  public isQuarantined(id: string): boolean {
    return this.quarantinedAssets.has(id);
  }

  public quarantineAsset(id: string, reason: string): void {
    this.quarantinedAssets.set(id, reason);
    this.recordReason('QUARANTINED_METADATA_MISMATCH');
    if (this.descriptors.has(id)) {
      this.lifecycleStates.set(id, 'rejected');
    }
  }

  public clearQuarantine(id: string): void {
    this.quarantinedAssets.delete(id);
    if (this.descriptors.has(id) && this.lifecycleStates.get(id) === 'rejected') {
      this.lifecycleStates.set(id, 'unloaded');
    }
  }

  /**
   * Post-decode geometry/memory verification (Contract §4 / FRE-04).
   * Detects underreported or tampered manifest metadata by comparing observed decoded
   * triangle count and GPU bytes against declared descriptor metadata.
   * Overruns beyond tolerance quarantine the asset and block subsequent loads.
   */
  public verifyDecodedGeometryMetadata(
    assetId: string,
    observed: { triangles: number; gpuBytes?: number; cpuBytes?: number },
    options?: {
      preset?: GraphicsQualityPreset;
      toleranceFactor?: number;
      minAbsoluteTriangleGrace?: number;
      minAbsoluteByteGrace?: number;
    },
  ): DecodedMetadataVerification {
    const desc = this.descriptors.get(assetId);
    const tolerance = Math.max(1.0, options?.toleranceFactor ?? 1.25);
    const triGrace = Math.max(0, options?.minAbsoluteTriangleGrace ?? 2048);
    const byteGrace = Math.max(0, options?.minAbsoluteByteGrace ?? 1024 * 1024);

    if (!desc) {
      return {
        valid: false,
        assetId,
        quarantined: false,
        declaredTriangles: 0,
        observedTriangles: observed.triangles,
        declaredGpuBytes: 0,
        observedGpuBytes: observed.gpuBytes ?? 0,
        reason: `Asset "${assetId}" is not registered.`,
      };
    }

    const presetRep = options?.preset ? desc.presetRepresentations?.[options.preset] : undefined;
    const declaredTriangles = presetRep?.estimatedTriangles ?? getPeakTrianglesForDescriptor(desc);
    const declaredGpuBytes = presetRep?.estimatedGpuBytes ?? desc.estimatedGpuBytes;
    const observedGpuBytes = observed.gpuBytes ?? declaredGpuBytes;

    const maxAllowedTris = Math.max(declaredTriangles * tolerance, declaredTriangles + triGrace);
    const maxAllowedGpu = Math.max(declaredGpuBytes * tolerance, declaredGpuBytes + byteGrace);

    if (observed.triangles > maxAllowedTris) {
      const reason = `Observed triangles (${observed.triangles.toLocaleString()}) exceed declared metadata (${declaredTriangles.toLocaleString()}) beyond ${tolerance}x tolerance; asset quarantined.`;
      this.quarantineAsset(assetId, reason);
      return {
        valid: false,
        assetId,
        quarantined: true,
        declaredTriangles,
        observedTriangles: observed.triangles,
        declaredGpuBytes,
        observedGpuBytes,
        reason,
      };
    }

    if (observedGpuBytes > maxAllowedGpu) {
      const reason = `Observed GPU bytes (${observedGpuBytes}) exceed declared metadata (${declaredGpuBytes}) beyond ${tolerance}x tolerance; asset quarantined.`;
      this.quarantineAsset(assetId, reason);
      return {
        valid: false,
        assetId,
        quarantined: true,
        declaredTriangles,
        observedTriangles: observed.triangles,
        declaredGpuBytes,
        observedGpuBytes,
        reason,
      };
    }

    return {
      valid: true,
      assetId,
      quarantined: false,
      declaredTriangles,
      observedTriangles: observed.triangles,
      declaredGpuBytes,
      observedGpuBytes,
      reason: 'Decoded geometry and memory match declared manifest metadata.',
    };
  }

  public getDependencies(id: string, recursive = false): string[] {
    const desc = this.descriptors.get(id);
    if (!desc) return [];
    if (!recursive) return [...desc.dependencies];

    const visited = new Set<string>();
    const order: string[] = [];
    const walk = (currId: string): void => {
      const curr = this.descriptors.get(currId);
      if (!curr) return;
      for (const dep of curr.dependencies) {
        if (visited.has(dep)) continue;
        visited.add(dep);
        walk(dep);
        order.push(dep);
      }
    };
    walk(id);
    return order;
  }

  /**
   * Deterministic O(V + E) topological dependency closure (FRE-04).
   * Returns dependencies before dependents (`orderedIds`), detects cycles without
   * infinite recursion, reports missing nodes, and aggregates total CPU/GPU bytes.
   */
  public resolveDependencyClosure(
    rootId: string,
    options?: { preset?: GraphicsQualityPreset },
  ): DependencyClosureResult {
    const preset = options?.preset ?? null;
    const rootDesc = this.descriptors.get(rootId);
    if (!rootDesc) {
      return {
        ok: false,
        rootId,
        preset,
        manifestRevision: this.manifestRevision,
        orderedIds: [],
        directDependencies: [],
        missingIds: [rootId],
        cyclePath: null,
        totalEstimatedCpuBytes: 0,
        totalEstimatedGpuBytes: 0,
      };
    }

    const directDependencies = collectDescriptorAllDependencies(rootDesc, preset ?? undefined);
    const missingIds = new Set<string>();
    const visitState = new Map<string, 0 | 1 | 2>();
    const orderedIds: string[] = [];
    let cyclePath: string[] | null = null;

    const dfs = (id: string, stack: string[]): void => {
      if (cyclePath) return;
      visitState.set(id, 1);
      const desc = this.descriptors.get(id);
      if (!desc) {
        missingIds.add(id);
        visitState.set(id, 2);
        return;
      }

      const deps = collectDescriptorAllDependencies(desc, preset ?? undefined);
      for (const depId of deps) {
        if (!this.descriptors.has(depId)) {
          missingIds.add(depId);
          continue;
        }
        const st = visitState.get(depId) ?? 0;
        if (st === 1) {
          const cycleStart = stack.indexOf(depId);
          cyclePath = [...stack.slice(Math.max(0, cycleStart)), depId];
          return;
        }
        if (st === 0) {
          dfs(depId, [...stack, depId]);
          if (cyclePath) return;
        }
      }

      visitState.set(id, 2);
      orderedIds.push(id);
    };

    dfs(rootId, [rootId]);

    let totalEstimatedCpuBytes = 0;
    let totalEstimatedGpuBytes = 0;
    for (const id of orderedIds) {
      const desc = this.descriptors.get(id);
      if (!desc) continue;
      const rep = preset ? desc.presetRepresentations?.[preset] : undefined;
      totalEstimatedCpuBytes += rep?.estimatedCpuBytes ?? desc.estimatedCpuBytes;
      totalEstimatedGpuBytes += rep?.estimatedGpuBytes ?? desc.estimatedGpuBytes;
    }

    const ok = cyclePath === null && missingIds.size === 0;
    return {
      ok,
      rootId,
      preset,
      manifestRevision: this.manifestRevision,
      orderedIds: ok ? orderedIds : [],
      directDependencies,
      missingIds: Array.from(missingIds).sort(),
      cyclePath,
      totalEstimatedCpuBytes: ok ? totalEstimatedCpuBytes : 0,
      totalEstimatedGpuBytes: ok ? totalEstimatedGpuBytes : 0,
    };
  }

  /**
   * Resolves a specific variant + LOD source for an asset descriptor.
   */
  public resolveLodSource(
    id: string,
    variantId?: string,
    requestedLevel: LodLevel = 'LOD0',
  ): { variantId: string | null; source: AssetLodSource } | null {
    const desc = this.descriptors.get(id);
    if (!desc) return null;

    if (desc.variants && desc.variants.length > 0) {
      const variant =
        (variantId ? desc.variants.find((v) => v.variantId === variantId) : undefined) ??
        desc.variants[0];
      const exact = variant.lods[requestedLevel];
      if (exact) return { variantId: variant.variantId, source: exact };
      for (const lvl of LOD_LEVEL_ORDER) {
        const candidate = variant.lods[lvl];
        if (candidate) return { variantId: variant.variantId, source: candidate };
      }
      return null;
    }

    if (desc.lods) {
      const exact = desc.lods[requestedLevel];
      if (exact) return { variantId: null, source: exact };
      for (const lvl of LOD_LEVEL_ORDER) {
        const candidate = desc.lods[lvl];
        if (candidate) return { variantId: null, source: candidate };
      }
    }

    return null;
  }

  /**
   * Resolves the preset-specific representation if configured on the descriptor.
   */
  public resolvePresetRepresentation(
    id: string,
    preset: GraphicsQualityPreset,
  ): AssetPresetRepresentation | null {
    const desc = this.descriptors.get(id);
    if (!desc?.presetRepresentations) return null;
    return desc.presetRepresentations[preset] ?? null;
  }

  /**
   * Enforces strict runtime load eligibility (Phase 10.2.2-A + A2 Contract §2/§3/§4):
   * - Must be registered and not quarantined for metadata tampering.
   * - Unconditionally blocks raw `sourceMaster` paths regardless of approvalState or preset.
   * - Must be `approved`, `protected`, or `procedural_internal`.
   * - For derivative vegetation, enforces MAX_RUNTIME_VEGETATION_LOD0_TRIANGLES (25,000 tris).
   * - For approved `runtimeOriginalFidelity` Ultimate assets, preserves original fidelity without
   *   imposing an arbitrary 25K cap.
   * - If `presetRepresentations` is declared on an asset and the selected preset is missing,
   *   returns explicit `missing_preset_representation` error (no silent tier downgrade).
   * - Validates full dependency closure (no missing, unapproved, or circular dependencies).
   */
  public evaluateLoadEligibility(
    id: string,
    options?: {
      variantId?: string;
      lodLevel?: LodLevel;
      preset?: GraphicsQualityPreset;
    },
  ): AssetLoadEligibility {
    const desc = this.descriptors.get(id);
    if (!desc) {
      this.blockedFetchAttempts += 1;
      this.recordReason('not_registered');
      return {
        allowed: false,
        reason: 'not_registered',
        detail: `Asset "${id}" is not registered in AssetRegistry.`,
      };
    }

    if (this.quarantinedAssets.has(id)) {
      this.blockedFetchAttempts += 1;
      this.recordReason('quarantined_metadata_mismatch');
      return {
        allowed: false,
        reason: 'quarantined_metadata_mismatch',
        detail: `Asset "${id}" is quarantined: ${this.quarantinedAssets.get(id)}`,
      };
    }

    // Check preset representation if requested and asset declares per-preset representations
    const presetRep =
      options?.preset && desc.presetRepresentations
        ? desc.presetRepresentations[options.preset] ?? null
        : null;
    if (options?.preset && desc.presetRepresentations && !presetRep) {
      this.blockedFetchAttempts += 1;
      this.recordReason('missing_preset_representation');
      return {
        allowed: false,
        reason: 'missing_preset_representation',
        detail: `Asset "${id}" has no approved representation for selected preset "${options.preset}"; silent preset substitution is forbidden.`,
      };
    }

    const resolvedLod = this.resolveLodSource(id, options?.variantId, options?.lodLevel ?? 'LOD0');
    const targetPath = presetRep?.path ?? resolvedLod?.source.path ?? desc.path;
    const effectiveRepClass = presetRep?.representationClass ?? inferRepresentationClass(desc);

    // Unconditional sourceMaster block (even on Ultimate or even if erroneously marked approved)
    if (effectiveRepClass === 'sourceMaster' || isSourceMasterDescriptor(desc, targetPath)) {
      this.blockedMasterLoadCount += 1;
      this.blockedFetchAttempts += 1;
      this.recordReason('source_master_blocked');
      return {
        allowed: false,
        reason: 'source_master_blocked',
        detail: `Asset "${id}" points to a raw sourceMaster asset and is unconditionally blocked from runtime fetch/load.`,
      };
    }

    if (desc.approvalState === 'rejected') {
      this.blockedFetchAttempts += 1;
      this.recordReason('rejected');
      return {
        allowed: false,
        reason: 'rejected',
        detail: `Asset "${id}" is marked rejected and cannot be loaded.`,
      };
    }

    if (desc.approvalState === 'review_required') {
      this.blockedFetchAttempts += 1;
      this.recordReason('approval_required');
      return {
        allowed: false,
        reason: 'approval_required',
        detail: `Asset "${id}" is still review_required (unapproved external asset); use procedural fallback.`,
      };
    }

    if (!desc.available) {
      this.blockedFetchAttempts += 1;
      this.recordReason('unavailable');
      return {
        allowed: false,
        reason: 'unavailable',
        detail: `Asset "${id}" is marked unavailable.`,
      };
    }

    if (!isSafeStaticAssetPath(targetPath)) {
      this.blockedFetchAttempts += 1;
      this.recordReason('unsafe_path');
      return {
        allowed: false,
        reason: 'unsafe_path',
        detail: `Asset "${id}" path "${String(targetPath)}" failed static path validation.`,
      };
    }

    // Derivative vegetation triangle gate (Ultimate approved `runtimeOriginalFidelity` is exempt)
    const isApprovedUltimateOriginal =
      effectiveRepClass === 'runtimeOriginalFidelity' &&
      desc.approvalState === 'approved' &&
      (options?.preset === undefined || options.preset === 'ultimate');

    if (
      desc.category === 'vegetation' &&
      desc.approvalState !== 'procedural_internal' &&
      !isApprovedUltimateOriginal
    ) {
      const tris =
        presetRep?.estimatedTriangles ??
        resolvedLod?.source.estimatedTriangles ??
        getPeakTrianglesForDescriptor(desc);
      if (tris > MAX_RUNTIME_VEGETATION_LOD0_TRIANGLES) {
        this.blockedMasterLoadCount += 1;
        this.blockedFetchAttempts += 1;
        this.recordReason('vegetation_poly_budget_exceeded');
        return {
          allowed: false,
          reason: 'vegetation_poly_budget_exceeded',
          detail: `Vegetation asset "${id}" (${tris.toLocaleString()} tris) exceeds runtime derivative ceiling (${MAX_RUNTIME_VEGETATION_LOD0_TRIANGLES.toLocaleString()} tris).`,
        };
      }
    }

    // Validate transitive dependency closure (missing, cyclic, or unapproved deps)
    const closure = this.resolveDependencyClosure(id, { preset: options?.preset });
    if (closure.cyclePath) {
      this.blockedFetchAttempts += 1;
      this.recordReason('circular_dependency');
      return {
        allowed: false,
        reason: 'circular_dependency',
        detail: `Asset "${id}" has circular dependency: ${closure.cyclePath.join(' -> ')}.`,
      };
    }
    if (closure.missingIds.length > 0) {
      this.blockedFetchAttempts += 1;
      this.recordReason('missing_dependency');
      return {
        allowed: false,
        reason: 'missing_dependency',
        detail: `Asset "${id}" is missing required dependency "${closure.missingIds[0]}".`,
      };
    }

    for (const depId of closure.orderedIds) {
      if (depId === id) continue;
      const dep = this.descriptors.get(depId);
      if (!dep) {
        this.blockedFetchAttempts += 1;
        this.recordReason('missing_dependency');
        return {
          allowed: false,
          reason: 'missing_dependency',
          detail: `Asset "${id}" is missing required dependency "${depId}".`,
        };
      }
      if (
        dep.approvalState === 'review_required' ||
        dep.approvalState === 'rejected' ||
        this.quarantinedAssets.has(depId) ||
        isSourceMasterDescriptor(dep)
      ) {
        this.blockedFetchAttempts += 1;
        this.recordReason('unapproved_dependency');
        return {
          allowed: false,
          reason: 'unapproved_dependency',
          detail: `Asset "${id}" depends on unapproved/quarantined asset "${depId}" (${dep.approvalState}).`,
        };
      }
    }

    return {
      allowed: true,
      reason: 'eligible',
      detail: `Asset "${id}" is eligible for runtime loading (${desc.approvalState}/${effectiveRepClass}).`,
    };
  }

  public getDiagnostics(): AssetRegistryDiagnostics {
    const histogram: Record<string, number> = {};
    for (const [k, v] of this.validationReasonHistogram.entries()) {
      histogram[k] = v;
    }
    return {
      manifestRevision: this.manifestRevision,
      totalAssets: this.descriptors.size,
      activeRevisionLeases: this.activeRevisionLeases.size,
      quarantinedAssetIds: Array.from(this.quarantinedAssets.keys()).sort(),
      blockedMasterLoadCount: this.blockedMasterLoadCount,
      blockedFetchAttempts: this.blockedFetchAttempts,
      validationReasonHistogram: histogram,
    };
  }

  public validate(): AssetRegistryValidationReport {
    return validateAssetRegistry(Array.from(this.descriptors.values()));
  }
}
