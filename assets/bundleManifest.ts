import {
  ALL_GRAPHICS_PRESETS,
  resolveAssetUrl,
  type GraphicsQualityPreset,
} from '../rendering/graphicsPresets';
import {
  isSafeStaticAssetPath,
  type AssetApprovalState,
  type AssetFileFormat,
  type AssetRepresentationClass,
  type AssetSchemaVersion,
  type RuntimeAssetDescriptor,
} from './assetRegistry';

export const BUNDLE_MANIFEST_SCHEMA_V1 = '10.2.2-a' as const;
export const BUNDLE_MANIFEST_SCHEMA_V2 = '10.2.2-b-fixed-quality' as const;

export type TextureSemanticRole =
  | 'baseColor'
  | 'normal'
  | 'metallicRoughness'
  | 'occlusion'
  | 'emissive'
  | 'alphaMask'
  | 'data';

export interface PhysicalPayloadRecord {
  readonly sha256: string;
  readonly byteLength: number;
  readonly relativePath: string;
  readonly format: AssetFileFormat;
  readonly codec?: string;
  readonly codecVersion?: string;
  readonly losslessVerified?: boolean;
  readonly width?: number;
  readonly height?: number;
  readonly mipCount?: number;
  readonly estimatedDecodedCpuBytes?: number;
  readonly estimatedGpuBytes?: number;
  readonly extensionsUsed?: readonly string[];
  readonly extensionsRequired?: readonly string[];
}

export interface CompiledPresetArtifactRef {
  readonly preset: GraphicsQualityPreset;
  readonly representationClass: AssetRepresentationClass;
  readonly payloadSha256: string;
  readonly relativePath: string;
  readonly format: AssetFileFormat;
  readonly byteLength: number;
  readonly triangleCount: number;
  readonly estimatedDecodedCpuBytes: number;
  readonly estimatedGpuBytes: number;
  readonly maxTextureDimension?: number;
  readonly exactUltimateEquivalence?: boolean;
  readonly lossyApplied: boolean;
  readonly visualReviewRequired: boolean;
  readonly dependencyIds: readonly string[];
  readonly textureRole?: TextureSemanticRole;
  readonly colorSpace?: 'srgb' | 'linear';
  readonly samplerKey?: string;
  readonly codec?: string;
  readonly codecVersion?: string;
  readonly lodLevel?: 'LOD0' | 'LOD1' | 'LOD2' | 'LOD3' | 'impostor';
  readonly geometricError?: number;
  readonly boundsMin?: readonly [number, number, number];
  readonly boundsMax?: readonly [number, number, number];
  readonly pivot?: readonly [number, number, number];
  readonly minGpuCapabilities?: {
    readonly maxTextureSize?: number;
    readonly requiresWebGL2?: boolean;
  };
}

export interface CompiledAssetEntry {
  readonly id: string;
  readonly sourceRelativePath: string;
  readonly sourceSha256: string;
  readonly variantId: string;
  readonly category: RuntimeAssetDescriptor['category'];
  readonly kind: RuntimeAssetDescriptor['kind'];
  /** Compiler NEVER auto-approves external assets; defaults to 'review_required'. */
  readonly approvalState: AssetApprovalState;
  readonly licenseStatus: 'verified' | 'review_required' | 'missing';
  readonly licenseRef: string;
  readonly dependencies: readonly string[];
  readonly sharedTextureIds: readonly string[];
  readonly presets: Partial<Record<GraphicsQualityPreset, CompiledPresetArtifactRef>>;
  readonly notes: string;
}

export interface MapBundleEntry {
  readonly mapId: string;
  readonly label: string;
  readonly cellIds: readonly string[];
  readonly requiredAssetIds: readonly string[];
  readonly optionalAssetIds: readonly string[];
  readonly sharedAssetIds: readonly string[];
  readonly perPresetClosureBytes: Partial<Record<GraphicsQualityPreset, number>>;
}

export interface FluxBundleManifest {
  readonly schemaVersion: AssetSchemaVersion;
  readonly manifestRevision: number;
  readonly compilerVersion: string;
  readonly toolVersions: Readonly<Record<string, string>>;
  readonly payloadDedupReuseRatio: number;
  readonly totalLogicalRefs: number;
  readonly uniquePhysicalPayloads: number;
  readonly payloads: Readonly<Record<string, PhysicalPayloadRecord>>;
  readonly assets: readonly CompiledAssetEntry[];
  readonly maps: Readonly<Record<string, MapBundleEntry>>;
}

export interface BundleValidationIssue {
  readonly code:
    | 'UNSUPPORTED_SCHEMA'
    | 'UNSAFE_PATH'
    | 'SOURCE_MASTER_PATH'
    | 'INVALID_SHA256'
    | 'INVALID_BYTE_LENGTH'
    | 'MISSING_PAYLOAD_REF'
    | 'ORPHAN_PAYLOAD'
    | 'MISSING_MAP_ASSET_REF'
    | 'MISSING_DEPENDENCY_REF'
    | 'ULTIMATE_LOSSY_FORBIDDEN'
    | 'ULTIMATE_NOT_ORIGINAL_FIDELITY'
    | 'AUTO_APPROVAL_FORBIDDEN'
    | 'DUPLICATE_ASSET_ID'
    | 'MISSING_PRESET_ENTRY';
  readonly target: string;
  readonly message: string;
}

export interface BundleValidationResult {
  readonly valid: boolean;
  readonly issues: readonly BundleValidationIssue[];
  readonly stats: {
    readonly assetCount: number;
    readonly mapCount: number;
    readonly uniquePayloads: number;
    readonly totalPayloadBytes: number;
  };
}

/**
 * Platform-neutral asset URL / path resolver (Contract §10 Steam portability boundary).
 */
export interface AssetResolverAdapter {
  readonly platform: 'browser_web' | 'native_file';
  resolve(relativePath: string): string;
}

export class BrowserSubpathAssetResolver implements AssetResolverAdapter {
  public readonly platform = 'browser_web' as const;
  private readonly basePrefix: string;

  constructor(basePrefix = '') {
    this.basePrefix = basePrefix.replace(/\/+$/, '');
  }

  public resolve(relativePath: string): string {
    if (!isSafeStaticAssetPath(relativePath)) {
      throw new Error(`Unsafe static asset path rejected by resolver: "${relativePath}"`);
    }
    const clean = relativePath.replace(/^(?:\.\/|\/)+/, '');
    if (this.basePrefix) {
      return `${this.basePrefix}/${clean}`;
    }
    return resolveAssetUrl(`/${clean}`);
  }
}

export class NativeFileAssetResolver implements AssetResolverAdapter {
  public readonly platform = 'native_file' as const;
  private readonly rootUri: string;

  constructor(rootUri: string) {
    this.rootUri = rootUri.replace(/[\\/]+$/, '');
  }

  public resolve(relativePath: string): string {
    if (!isSafeStaticAssetPath(relativePath)) {
      throw new Error(`Unsafe static asset path rejected by native resolver: "${relativePath}"`);
    }
    const clean = relativePath.replace(/^(?:\.\/|\/)+/, '');
    return `${this.rootUri}/${clean}`;
  }
}

const SHA256_RE = /^[a-f0-9]{64}$/i;

function looksLikeRawMasterPath(p: string): boolean {
  return /(^|\/)(source_masters?|raw_masters?|master_assets?)(\/|$)/i.test(p);
}

/**
 * Validates schema and semantic invariants of a compiled FluxBundleManifest (FRE-03).
 * Never approves assets automatically; rejects traversal, raw master refs, orphan payloads,
 * lossy Ultimate representations, and broken map/dependency references.
 */
export function validateBundleManifest(
  manifest: FluxBundleManifest,
  options?: { allowApprovedExternal?: boolean },
): BundleValidationResult {
  const issues: BundleValidationIssue[] = [];

  if (
    manifest.schemaVersion !== BUNDLE_MANIFEST_SCHEMA_V1 &&
    manifest.schemaVersion !== BUNDLE_MANIFEST_SCHEMA_V2
  ) {
    issues.push({
      code: 'UNSUPPORTED_SCHEMA',
      target: 'manifest.schemaVersion',
      message: `Unsupported manifest schemaVersion "${String(manifest.schemaVersion)}".`,
    });
  }

  const referencedPayloadHashes = new Set<string>();
  let totalPayloadBytes = 0;

  for (const [hashKey, payload] of Object.entries(manifest.payloads ?? {})) {
    if (!SHA256_RE.test(hashKey) || hashKey.toLowerCase() !== payload.sha256.toLowerCase()) {
      issues.push({
        code: 'INVALID_SHA256',
        target: `payloads.${hashKey}`,
        message: `Payload key "${hashKey}" is not a valid matching SHA-256 hex digest.`,
      });
    }
    if (!Number.isSafeInteger(payload.byteLength) || payload.byteLength <= 0) {
      issues.push({
        code: 'INVALID_BYTE_LENGTH',
        target: `payloads.${hashKey}`,
        message: `Invalid payload byteLength: ${payload.byteLength}.`,
      });
    } else {
      totalPayloadBytes += payload.byteLength;
    }
    if (!isSafeStaticAssetPath(payload.relativePath)) {
      issues.push({
        code: 'UNSAFE_PATH',
        target: `payloads.${hashKey}`,
        message: `Unsafe payload relativePath "${payload.relativePath}".`,
      });
    }
    if (looksLikeRawMasterPath(payload.relativePath)) {
      issues.push({
        code: 'SOURCE_MASTER_PATH',
        target: `payloads.${hashKey}`,
        message: `Runtime manifest must never reference raw master path "${payload.relativePath}".`,
      });
    }
  }

  const assetIds = new Set<string>();
  for (const asset of manifest.assets ?? []) {
    if (assetIds.has(asset.id)) {
      issues.push({
        code: 'DUPLICATE_ASSET_ID',
        target: asset.id,
        message: `Duplicate compiled asset ID "${asset.id}".`,
      });
    }
    assetIds.add(asset.id);

    if (!SHA256_RE.test(asset.sourceSha256)) {
      issues.push({
        code: 'INVALID_SHA256',
        target: `${asset.id}.sourceSha256`,
        message: `Invalid sourceSha256 on asset "${asset.id}".`,
      });
    }

    if (!options?.allowApprovedExternal && asset.approvalState === 'approved' && asset.licenseStatus !== 'verified') {
      issues.push({
        code: 'AUTO_APPROVAL_FORBIDDEN',
        target: asset.id,
        message: `Asset "${asset.id}" cannot be approved without verified license status.`,
      });
    }

    for (const preset of ALL_GRAPHICS_PRESETS) {
      const ref = asset.presets[preset];
      if (!ref) {
        issues.push({
          code: 'MISSING_PRESET_ENTRY',
          target: `${asset.id}.presets.${preset}`,
          message: `Asset "${asset.id}" is missing compiled representation for preset "${preset}".`,
        });
        continue;
      }

      if (!isSafeStaticAssetPath(ref.relativePath)) {
        issues.push({
          code: 'UNSAFE_PATH',
          target: `${asset.id}.presets.${preset}`,
          message: `Unsafe preset path "${ref.relativePath}".`,
        });
      }
      if (looksLikeRawMasterPath(ref.relativePath)) {
        issues.push({
          code: 'SOURCE_MASTER_PATH',
          target: `${asset.id}.presets.${preset}`,
          message: `Preset "${preset}" on "${asset.id}" illegally references raw master path "${ref.relativePath}".`,
        });
      }
      const payload = manifest.payloads[ref.payloadSha256];
      if (!payload) {
        issues.push({
          code: 'MISSING_PAYLOAD_REF',
          target: `${asset.id}.presets.${preset}`,
          message: `Payload hash "${ref.payloadSha256}" not found in manifest.payloads.`,
        });
      } else {
        referencedPayloadHashes.add(ref.payloadSha256);
        if (payload.byteLength !== ref.byteLength) {
          issues.push({
            code: 'INVALID_BYTE_LENGTH',
            target: `${asset.id}.presets.${preset}`,
            message: `Artifact byteLength (${ref.byteLength}) disagrees with payload record (${payload.byteLength}).`,
          });
        }
      }

      if (preset === 'ultimate') {
        if (ref.lossyApplied) {
          issues.push({
            code: 'ULTIMATE_LOSSY_FORBIDDEN',
            target: `${asset.id}.presets.ultimate`,
            message: `Ultimate representation for "${asset.id}" MUST NOT have lossyApplied=true.`,
          });
        }
        if (ref.representationClass !== 'runtimeOriginalFidelity') {
          issues.push({
            code: 'ULTIMATE_NOT_ORIGINAL_FIDELITY',
            target: `${asset.id}.presets.ultimate`,
            message: `Ultimate representation for "${asset.id}" must use representationClass='runtimeOriginalFidelity'.`,
          });
        }
      }
    }
  }

  // Validate asset dependencies exist
  for (const asset of manifest.assets ?? []) {
    for (const depId of asset.dependencies) {
      if (!assetIds.has(depId)) {
        issues.push({
          code: 'MISSING_DEPENDENCY_REF',
          target: `${asset.id}.dependencies`,
          message: `Dependency "${depId}" of "${asset.id}" is missing from manifest.assets.`,
        });
      }
    }
  }

  // Detect orphan payloads not referenced by any asset preset
  for (const hashKey of Object.keys(manifest.payloads ?? {})) {
    if (!referencedPayloadHashes.has(hashKey)) {
      issues.push({
        code: 'ORPHAN_PAYLOAD',
        target: `payloads.${hashKey}`,
        message: `Payload "${hashKey}" is an orphan not referenced by any compiled asset representation.`,
      });
    }
  }

  // Validate map bundle references
  for (const [mapId, bundle] of Object.entries(manifest.maps ?? {})) {
    const allRefs = [...bundle.requiredAssetIds, ...bundle.optionalAssetIds, ...bundle.sharedAssetIds];
    for (const refId of allRefs) {
      if (!assetIds.has(refId)) {
        issues.push({
          code: 'MISSING_MAP_ASSET_REF',
          target: `maps.${mapId}`,
          message: `Map bundle "${mapId}" references unknown asset ID "${refId}".`,
        });
      }
    }
  }

  return {
    valid: issues.length === 0,
    issues,
    stats: {
      assetCount: manifest.assets?.length ?? 0,
      mapCount: Object.keys(manifest.maps ?? {}).length,
      uniquePayloads: Object.keys(manifest.payloads ?? {}).length,
      totalPayloadBytes,
    },
  };
}

/**
 * Resolves the exact dependency closure and unique physical payload list for a single map
 * at a single selected graphics preset (ensures partial map loading never fetches unrelated maps).
 */
export function resolveMapBundleClosure(
  manifest: FluxBundleManifest,
  mapId: string,
  preset: GraphicsQualityPreset,
  resolver?: AssetResolverAdapter,
): {
  readonly ok: boolean;
  readonly mapId: string;
  readonly preset: GraphicsQualityPreset;
  readonly assetIds: readonly string[];
  readonly uniquePayloadHashes: readonly string[];
  readonly resolvedUrls: readonly string[];
  readonly totalUniqueBytes: number;
  readonly error?: string;
} {
  const bundle = manifest.maps[mapId];
  if (!bundle) {
    return {
      ok: false,
      mapId,
      preset,
      assetIds: [],
      uniquePayloadHashes: [],
      resolvedUrls: [],
      totalUniqueBytes: 0,
      error: `Map bundle "${mapId}" not found in manifest.`,
    };
  }

  const byId = new Map<string, CompiledAssetEntry>();
  for (const a of manifest.assets) {
    byId.set(a.id, a);
  }

  const visited = new Set<string>();
  const ordered: string[] = [];

  const visit = (id: string): string | null => {
    if (visited.has(id)) return null;
    const entry = byId.get(id);
    if (!entry) return `Missing asset "${id}" in map closure.`;
    visited.add(id);
    for (const dep of entry.dependencies) {
      const err = visit(dep);
      if (err) return err;
    }
    ordered.push(id);
    return null;
  };

  for (const rootId of [...bundle.requiredAssetIds, ...bundle.sharedAssetIds]) {
    const err = visit(rootId);
    if (err) {
      return {
        ok: false,
        mapId,
        preset,
        assetIds: [],
        uniquePayloadHashes: [],
        resolvedUrls: [],
        totalUniqueBytes: 0,
        error: err,
      };
    }
  }

  const uniqueHashes = new Set<string>();
  const urls: string[] = [];
  let totalUniqueBytes = 0;

  for (const id of ordered) {
    const entry = byId.get(id)!;
    const rep = entry.presets[preset];
    if (!rep) {
      return {
        ok: false,
        mapId,
        preset,
        assetIds: ordered,
        uniquePayloadHashes: [],
        resolvedUrls: [],
        totalUniqueBytes: 0,
        error: `Asset "${id}" lacks representation for preset "${preset}".`,
      };
    }
    if (!uniqueHashes.has(rep.payloadSha256)) {
      uniqueHashes.add(rep.payloadSha256);
      totalUniqueBytes += rep.byteLength;
      urls.push(resolver ? resolver.resolve(rep.relativePath) : rep.relativePath);
    }
  }

  return {
    ok: true,
    mapId,
    preset,
    assetIds: ordered,
    uniquePayloadHashes: Array.from(uniqueHashes),
    resolvedUrls: urls,
    totalUniqueBytes,
  };
}

/**
 * Converts a validated `FluxBundleManifest` into `RuntimeAssetDescriptor[]` compatible with
 * the existing `AssetRegistry` (FRE-04) without automatically approving external assets!
 */
export function convertBundleManifestToRegistryDescriptors(
  manifest: FluxBundleManifest,
): RuntimeAssetDescriptor[] {
  const result: RuntimeAssetDescriptor[] = [];

  for (const entry of manifest.assets) {
    const mediumRep = entry.presets.medium ?? entry.presets.high ?? Object.values(entry.presets)[0];
    const presetRepresentations: NonNullable<RuntimeAssetDescriptor['presetRepresentations']> = {};

    for (const preset of ALL_GRAPHICS_PRESETS) {
      const ref = entry.presets[preset];
      if (!ref) continue;
      presetRepresentations[preset] = {
        preset,
        representationClass: ref.representationClass,
        path: ref.relativePath,
        format: ref.format,
        estimatedTriangles: ref.triangleCount,
        estimatedCpuBytes: ref.estimatedDecodedCpuBytes,
        estimatedGpuBytes: ref.estimatedGpuBytes,
        maxTextureDimension: ref.maxTextureDimension,
        dependencies: ref.dependencyIds,
        minGpuCapabilities: ref.minGpuCapabilities,
      };
    }

    result.push({
      id: entry.id,
      category: entry.category,
      kind: entry.kind,
      format: mediumRep?.format ?? 'glb',
      path: mediumRep?.relativePath ?? null,
      // Strict invariant: preserve explicit approvalState (compiler outputs review_required).
      approvalState: entry.approvalState,
      available: true,
      schemaVersion: BUNDLE_MANIFEST_SCHEMA_V2,
      manifestRevision: manifest.manifestRevision,
      representationClass: mediumRep?.representationClass ?? 'runtimeDerivative',
      sourceHash: entry.sourceSha256,
      licenseRef: entry.licenseRef,
      sha256: mediumRep?.payloadSha256,
      dependencies: [...entry.dependencies],
      sharedTextureIds: [...entry.sharedTextureIds],
      fallbackStrategy: 'explicit_error_or_legacy_procedural',
      estimatedTriangles: mediumRep?.triangleCount ?? 0,
      estimatedCpuBytes: mediumRep?.estimatedDecodedCpuBytes ?? 0,
      estimatedGpuBytes: mediumRep?.estimatedGpuBytes ?? 0,
      presetRepresentations,
      notes: entry.notes,
    });
  }

  return result;
}
