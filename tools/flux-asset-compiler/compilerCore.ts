import crypto from 'node:crypto';
import fsp from 'node:fs/promises';
import path from 'node:path';
import {
  ALL_GRAPHICS_PRESETS,
  type GraphicsQualityPreset,
} from '../../src/rendering/graphicsPresets';
import {
  BUNDLE_MANIFEST_SCHEMA_V2,
  validateBundleManifest,
  type CompiledAssetEntry,
  type CompiledPresetArtifactRef,
  type FluxBundleManifest,
  type MapBundleEntry,
  type PhysicalPayloadRecord,
  type TextureSemanticRole,
} from '../../src/assets/bundleManifest';
import { MemoryReservationLedger } from '../../src/assets/memoryBudget';
import {
  COMPILER_VERSION,
  PRESET_COMPILE_POLICIES,
  type CompileBuildReport,
  type CompilePlanReport,
  type CompileVerifyReport,
  type CompilerOptions,
  type PlannedCompileTask,
  type ScanInventoryReport,
  type ScannedSourceFile,
} from './compilerTypes';
import {
  discoverVariantGroups,
  hashFileChunked,
  openGltfStreaming,
  repackVariantChunked,
  resolveContainedRealPath,
} from './chunkedGlbProcessor';
import { AUTO_LOD_TOOL_VERSION, generatePresetLod } from './autoLodAdapter';
import { MESHOPT_TOOL_VERSION, compressGlbWithMeshopt } from './meshoptAdapter';
import {
  KTX_PARSE_TOOL_VERSION,
  PNGJS_TOOL_VERSION,
  compilePngTextureForPreset,
  detectToktxCli,
} from './textureKtx2Adapter';
import {
  BuildResumeJournal,
  CompilerDiskCache,
  computeCompilerCacheKey,
  writeFileAtomicVerified,
} from './diskContentCache';

function toPosixRelative(root: string, abs: string): string {
  return path.relative(root, abs).split(path.sep).join('/');
}

function inferTextureRole(relativePath: string): TextureSemanticRole {
  const lower = relativePath.toLowerCase();
  if (/(normal|nrm|nor|bump)/i.test(lower)) return 'normal';
  if (/(alpha|foliage|leaf|leaves|needle|mask|opacity)/i.test(lower)) return 'alphaMask';
  if (/(emissive|emit|glow)/i.test(lower)) return 'emissive';
  if (/(rough|metal|orm|arm|rma)/i.test(lower)) return 'metallicRoughness';
  if (/(ao|occlusion)/i.test(lower)) return 'occlusion';
  return 'baseColor';
}

function inferMapId(relativePath: string): string {
  const parts = relativePath.split('/');
  if (parts[0] === 'maps' && parts.length >= 2) {
    return parts[1].toLowerCase().replace(/[^a-z0-9_-]+/g, '_');
  }
  if (parts[0].toLowerCase().startsWith('map_') && parts.length >= 2) {
    return parts[0].toLowerCase().replace(/[^a-z0-9_-]+/g, '_');
  }
  if (parts[0] === 'shared') {
    return 'shared';
  }
  return 'default_map';
}

function makeStableAssetId(relativePath: string, variantId?: string): string {
  const noExt = relativePath.replace(/\.[^.]+$/, '');
  const base = noExt.toLowerCase().replace(/[^a-z0-9_.-]+/g, '_');
  if (variantId && variantId !== 'default') {
    return `${base}__${variantId}`;
  }
  return base;
}

/**
 * Verifies `--master` and `--out` are strictly separate canonical directory roots
 * (never nested inside each other so master assets can NEVER be mutated or overwritten).
 */
export async function assertSeparateMasterAndOutRoots(
  masterDir: string,
  outDir: string,
): Promise<{ masterCanonical: string; outCanonical: string }> {
  const masterCanonical = await fsp.realpath(path.resolve(masterDir));
  await fsp.mkdir(path.resolve(outDir), { recursive: true });
  const outCanonical = await fsp.realpath(path.resolve(outDir));

  const relOutFromMaster = path.relative(masterCanonical, outCanonical);
  const relMasterFromOut = path.relative(outCanonical, masterCanonical);

  if (
    masterCanonical.toLowerCase() === outCanonical.toLowerCase() ||
    (!relOutFromMaster.startsWith('..') && !path.isAbsolute(relOutFromMaster)) ||
    (!relMasterFromOut.startsWith('..') && !path.isAbsolute(relMasterFromOut))
  ) {
    throw new Error(
      `Invalid directory layout: --master ("${masterCanonical}") and --out ("${outCanonical}") MUST be separate non-overlapping canonical roots.`,
    );
  }

  return { masterCanonical, outCanonical };
}

/**
 * Read-only recursive scan of `--master` using bounded streaming SHA-256 hashing (FRE-03 / FRE-32).
 * Rejects symlink escapes, traversal paths, and Windows case-insensitive filename collisions!
 */
export async function scanMasterDirectory(
  masterDir: string,
  options?: { maxChunkBytes?: number; signal?: AbortSignal },
): Promise<ScanInventoryReport> {
  const masterCanonical = await fsp.realpath(path.resolve(masterDir));
  const files: ScannedSourceFile[] = [];
  const rejectedPaths: { relativePath: string; reason: string }[] = [];
  const masterChecksums: Record<string, string> = {};
  const seenLowercasePaths = new Map<string, string>();
  let totalBytes = 0;

  // Optional license manifest in master root (read-only metadata; never auto-approves!)
  let licenseTable: Record<string, { licenseRef?: string; verified?: boolean }> = {};
  try {
    const licRaw = await fsp.readFile(path.join(masterCanonical, 'licenses.json'), 'utf8');
    licenseTable = JSON.parse(licRaw) as Record<string, { licenseRef?: string; verified?: boolean }>;
  } catch {
    // Optional
  }

  const walk = async (currentDir: string) => {
    const entries = await fsp.readdir(currentDir, { withFileTypes: true });
    entries.sort((a, b) => a.name.localeCompare(b.name));

    for (const entry of entries) {
      if (options?.signal?.aborted) {
        throw new Error('Master scan aborted.');
      }
      const abs = path.join(currentDir, entry.name);
      const rel = toPosixRelative(masterCanonical, abs);

      // Reject symlinks escaping canonical master root!
      const contained = await resolveContainedRealPath(masterCanonical, abs);
      if (!contained.ok) {
        rejectedPaths.push({ relativePath: rel, reason: contained.reason });
        continue;
      }

      // Reject Windows case-insensitive path collisions!
      const lowerRel = rel.toLowerCase();
      const prior = seenLowercasePaths.get(lowerRel);
      if (prior && prior !== rel) {
        rejectedPaths.push({
          relativePath: rel,
          reason: `Case-insensitive path collision with "${prior}" (Windows-incompatible).`,
        });
        continue;
      }
      seenLowercasePaths.set(lowerRel, rel);

      const st = await fsp.stat(contained.realPath);
      if (st.isDirectory()) {
        await walk(contained.realPath);
        continue;
      }
      if (!st.isFile()) continue;

      const ext = path.extname(entry.name).toLowerCase();
      const hashed = await hashFileChunked(
        contained.realPath,
        options?.maxChunkBytes,
        options?.signal,
      );
      totalBytes += hashed.fileByteLength;
      masterChecksums[rel] = hashed.sha256;

      let kind: ScannedSourceFile['kind'] = 'unknown';
      if (ext === '.glb' || ext === '.gltf') kind = 'model';
      else if (ext === '.png' || ext === '.jpg' || ext === '.jpeg' || ext === '.webp') kind = 'texture';
      else if (ext === '.wav' || ext === '.ogg' || ext === '.mp3') kind = 'audio';
      else if (ext === '.bin') kind = 'bin';
      else if (ext === '.json' || ext === '.md' || ext === '.txt') kind = 'metadata';

      const lic = licenseTable[rel];
      files.push({
        relativePath: rel,
        absolutePath: contained.realPath,
        ext,
        byteLength: hashed.fileByteLength,
        sha256: hashed.sha256,
        kind,
        mapId: inferMapId(rel),
        assetGroupId: makeStableAssetId(rel),
        textureRole: kind === 'texture' ? inferTextureRole(rel) : undefined,
        licenseRef: lic?.licenseRef ?? 'UNVERIFIED_LICENSE_REVIEW_REQUIRED',
        licenseStatus: lic?.verified ? 'verified' : lic?.licenseRef ? 'review_required' : 'missing',
      });
    }
  };

  await walk(masterCanonical);

  return {
    masterDirCanonical: masterCanonical,
    totalFiles: files.length,
    totalBytes,
    models: files.filter((f) => f.kind === 'model').length,
    textures: files.filter((f) => f.kind === 'texture').length,
    audio: files.filter((f) => f.kind === 'audio').length,
    rejectedPaths,
    files,
    masterChecksums,
  };
}

export function getActiveCompilerToolVersions(toktxPath?: string | null): Record<string, string> {
  const toktx = detectToktxCli(toktxPath);
  return {
    compiler: COMPILER_VERSION,
    meshopt: MESHOPT_TOOL_VERSION,
    autoLod: AUTO_LOD_TOOL_VERSION,
    pngjs: PNGJS_TOOL_VERSION,
    ktxParse: KTX_PARSE_TOOL_VERSION,
    toktx: toktx.available ? (toktx.version ?? 'toktx-available') : 'UNAVAILABLE_LOCAL_CLI_NOT_INSTALLED',
    node: process.version,
  };
}

/**
 * Generates a deterministic compilation plan respecting `--memory-mb` without mutating `--master`
 * or reducing quality to bypass memory limits.
 */
export async function planCompilation(
  inventory: ScanInventoryReport,
  options: CompilerOptions,
): Promise<CompilePlanReport> {
  const { masterCanonical, outCanonical } = await assertSeparateMasterAndOutRoots(
    options.masterDir,
    options.outDir,
  );
  const cacheDirCanonical = path.resolve(options.cacheDir);
  const memoryBudgetBytes = Math.max(1, Math.floor(options.memoryBudgetMb * 1024 * 1024));
  const presets = options.presets.length > 0 ? options.presets : ALL_GRAPHICS_PRESETS;
  const toolVersions = getActiveCompilerToolVersions(options.toktxPath);
  const cache = new CompilerDiskCache(cacheDirCanonical);

  const tasks: PlannedCompileTask[] = [];
  const blockedTasks: PlannedCompileTask[] = [];
  let estimatedCacheHits = 0;

  for (const file of inventory.files) {
    if (file.kind !== 'model' && file.kind !== 'texture') continue;

    // For models, inspect variant groups cleanly via streaming header/JSON read
    let variantIds: string[] = ['default'];
    if (file.kind === 'model') {
      try {
        const handle = await openGltfStreaming(file.absolutePath, masterCanonical);
        try {
          if (handle.validation.valid) {
            variantIds = discoverVariantGroups(handle.doc).map((g) => g.variantId);
          }
        } finally {
          await handle.close();
        }
      } catch {
        // Invalid model will still produce a planned task so build reports exact validation failure
        variantIds = ['default'];
      }
    }

    for (const variantId of variantIds) {
      const assetId = makeStableAssetId(file.relativePath, variantId);
      for (const preset of presets) {
        const policy = PRESET_COMPILE_POLICIES[preset];
        // Conservative peak memory estimate for indivisible encode/decode stage
        const peakMultiplier = file.kind === 'model' ? 4 : 6;
        const estimatedPeakMemoryBytes = Math.max(4096, file.byteLength * peakMultiplier);
        const blockedByMemoryBudget = estimatedPeakMemoryBytes > memoryBudgetBytes;

        const cacheKey = computeCompilerCacheKey({
          sourceSha256: file.sha256,
          compilerVersion: COMPILER_VERSION,
          codecVersions: toolVersions,
          preset,
          presetPolicyJson: JSON.stringify(policy),
          variantId,
          extraConfigJson: JSON.stringify({ role: file.textureRole ?? null }),
          dependencyHashes: [],
        });

        const task: PlannedCompileTask = {
          taskId: `${assetId}::${preset}`,
          assetId,
          variantId,
          sourceRelativePath: file.relativePath,
          sourceSha256: file.sha256,
          kind: file.kind,
          preset,
          mapId: file.mapId,
          cacheKey,
          estimatedPeakMemoryBytes,
          blockedByMemoryBudget,
          blockReason: blockedByMemoryBudget
            ? `Indivisible peak estimate (${estimatedPeakMemoryBytes} B) exceeds configured memory budget (${memoryBudgetBytes} B). Quality NOT reduced.`
            : undefined,
        };

        tasks.push(task);
        if (blockedByMemoryBudget) {
          blockedTasks.push(task);
        } else if (await cache.hasValidEntry(cacheKey)) {
          estimatedCacheHits += 1;
        }
      }
    }
  }

  return {
    compilerVersion: COMPILER_VERSION,
    masterDirCanonical: masterCanonical,
    outDirCanonical: outCanonical,
    cacheDirCanonical,
    memoryBudgetBytes,
    maxWorkers: Math.max(1, Math.floor(options.maxWorkers)),
    maxChunkBytes: Math.max(4096, Math.floor(options.maxChunkBytes)),
    presets: [...presets],
    tasks,
    blockedTasks,
    estimatedCacheHits,
  };
}

/**
 * Full deterministic Flux Automatic Asset Compiler pipeline (FRE-03, 28, 32, 39, 40, 41):
 * - Enforces separate read-only `--master` and `--out` canonical roots.
 * - Uses A2 `MemoryReservationLedger` for bounded memory admission (blocks impossible jobs rather than degrading quality).
 * - Processes models & textures across all requested presets with content-addressed caching and safe `resume`.
 * - Deduplicates identical physical payloads while keeping distinct semantic roles separate.
 * - Atomically writes payloads & versioned `10.2.2-b-fixed-quality` manifest.
 * - Re-hashes `--master` after build to prove zero source mutation (`masterChecksumDiffCount === 0`).
 */
export async function executeCompilation(options: CompilerOptions): Promise<CompileBuildReport> {
  const { masterCanonical, outCanonical } = await assertSeparateMasterAndOutRoots(
    options.masterDir,
    options.outDir,
  );
  const cacheDirCanonical = path.resolve(options.cacheDir);
  const toolVersions = getActiveCompilerToolVersions(options.toktxPath);

  const inventory = await scanMasterDirectory(masterCanonical, {
    maxChunkBytes: options.maxChunkBytes,
    signal: options.signal,
  });
  const plan = await planCompilation(inventory, options);

  const warnings: string[] = [];
  const errors: string[] = [];
  if (toolVersions.toktx === 'UNAVAILABLE_LOCAL_CLI_NOT_INSTALLED') {
    warnings.push(
      'Khronos toktx CLI not detected: lower-preset textures emit verified KTX2 RGBA8 mipmapped containers instead of ETC1S/UASTC Basis Universal.',
    );
  }
  for (const rej of inventory.rejectedPaths) {
    warnings.push(`Rejected input path "${rej.relativePath}": ${rej.reason}`);
  }

  if (options.dryRun) {
    return {
      ok: plan.blockedTasks.length === 0,
      dryRun: true,
      resumed: false,
      interrupted: false,
      compilerVersion: COMPILER_VERSION,
      manifestPath: null,
      totalTasks: plan.tasks.length,
      completedTasks: 0,
      cacheHits: plan.estimatedCacheHits,
      cacheMisses: plan.tasks.length - plan.estimatedCacheHits - plan.blockedTasks.length,
      blockedTasks: plan.blockedTasks.length,
      failedTasks: 0,
      uniquePhysicalPayloads: 0,
      payloadDedupReuseRatio: 0,
      masterChecksumDiffCount: 0,
      peakRssBytes: process.memoryUsage().rss,
      toolVersions,
      errors,
      warnings,
    };
  }

  await fsp.mkdir(outCanonical, { recursive: true });
  await fsp.mkdir(cacheDirCanonical, { recursive: true });

  const cache = new CompilerDiskCache(cacheDirCanonical);
  const journal = new BuildResumeJournal(
    cacheDirCanonical,
    masterCanonical,
    outCanonical,
    COMPILER_VERSION,
  );
  const resumed = options.resume ? await journal.loadIfCompatible() : false;

  const ledger = new MemoryReservationLedger({
    limits: {
      cpu: plan.memoryBudgetBytes,
      gpu: plan.memoryBudgetBytes,
      unified: plan.memoryBudgetBytes,
    },
  });

  const fileByRel = new Map<string, ScannedSourceFile>();
  for (const f of inventory.files) {
    fileByRel.set(f.relativePath, f);
  }

  const payloads: Record<string, PhysicalPayloadRecord> = {};
  const assetEntriesMap = new Map<
    string,
    {
      file: ScannedSourceFile;
      variantId: string;
      presets: Partial<Record<GraphicsQualityPreset, CompiledPresetArtifactRef>>;
    }
  >();

  let completedTasks = 0;
  let cacheHits = 0;
  let cacheMisses = 0;
  let blockedCount = 0;
  let failedCount = 0;
  let interrupted = false;
  let executedThisRun = 0;
  let peakRssBytes = process.memoryUsage().rss;

  const publishPayload = async (
    bytes: Uint8Array,
    format: PhysicalPayloadRecord['format'],
    extra: Partial<PhysicalPayloadRecord>,
  ): Promise<{ sha256: string; relativePath: string; byteLength: number }> => {
    const sha256 = crypto.createHash('sha256').update(bytes).digest('hex');
    const relPath = `./payloads/${sha256.slice(0, 2)}/${sha256}.${format}`;
    const absPath = path.join(outCanonical, 'payloads', sha256.slice(0, 2), `${sha256}.${format}`);

    let alreadyValid = false;
    try {
      const existing = await fsp.readFile(absPath);
      if (
        existing.byteLength === bytes.byteLength &&
        crypto.createHash('sha256').update(existing).digest('hex') === sha256
      ) {
        alreadyValid = true;
      }
    } catch {
      alreadyValid = false;
    }

    if (!alreadyValid) {
      await writeFileAtomicVerified(absPath, bytes, sha256);
    }

    if (!payloads[sha256]) {
      payloads[sha256] = {
        sha256,
        byteLength: bytes.byteLength,
        relativePath: relPath,
        format,
        ...extra,
      };
    }

    return { sha256, relativePath: relPath, byteLength: bytes.byteLength };
  };

  for (const task of plan.tasks) {
    if (options.signal?.aborted) {
      interrupted = true;
      break;
    }
    if (
      options.abortAfterTasks !== undefined &&
      executedThisRun >= options.abortAfterTasks
    ) {
      interrupted = true;
      break;
    }

    if (task.blockedByMemoryBudget) {
      blockedCount += 1;
      await journal.recordBlocked(task.taskId, task.blockReason ?? 'Memory budget exceeded.');
      warnings.push(`Blocked task ${task.taskId}: ${task.blockReason}`);
      continue;
    }

    const srcFile = fileByRel.get(task.sourceRelativePath);
    if (!srcFile) {
      failedCount += 1;
      errors.push(`Missing source file for task ${task.taskId}`);
      continue;
    }

    const assetRec = assetEntriesMap.get(task.assetId) ?? {
      file: srcFile,
      variantId: task.variantId,
      presets: {},
    };
    assetEntriesMap.set(task.assetId, assetRec);

    // 1. Resume fast-path if journal says completed AND output payload is still valid on disk
    if (resumed) {
      const prevDone = journal.getCompleted(task.taskId);
      if (prevDone) {
        const outFile = path.join(outCanonical, prevDone.relativePath);
        try {
          const existing = await fsp.readFile(outFile);
          if (
            existing.byteLength === prevDone.byteLength &&
            crypto.createHash('sha256').update(existing).digest('hex') === prevDone.payloadSha256
          ) {
            const parsed = JSON.parse(prevDone.artifactJson) as
              | CompiledPresetArtifactRef
              | { artifactRef: CompiledPresetArtifactRef; payloadExtra?: Partial<PhysicalPayloadRecord> };
            const parsedRef = 'artifactRef' in parsed ? parsed.artifactRef : parsed;
            const parsedExtra = 'artifactRef' in parsed ? parsed.payloadExtra : undefined;
            assetRec.presets[task.preset] = parsedRef;
            if (!payloads[prevDone.payloadSha256]) {
              payloads[prevDone.payloadSha256] = {
                sha256: prevDone.payloadSha256,
                byteLength: prevDone.byteLength,
                relativePath: prevDone.relativePath,
                format: parsedRef.format,
                ...(parsedExtra ?? {
                  codec: parsedRef.codec,
                  codecVersion: parsedRef.codecVersion,
                  losslessVerified: !parsedRef.lossyApplied,
                  estimatedDecodedCpuBytes: parsedRef.estimatedDecodedCpuBytes,
                  estimatedGpuBytes: parsedRef.estimatedGpuBytes,
                }),
              };
            }
            completedTasks += 1;
            cacheHits += 1;
            continue;
          }
        } catch {
          // Corrupt or missing output file on disk -> safely rebuild below!
        }
      }
    }

    // 2. Content-addressed disk cache fast-path
    const cached = await cache.get(task.cacheKey);
    if (cached) {
      const cachedEnvelope = cached.meta.metadata as unknown as
        | CompiledPresetArtifactRef
        | { artifactRef: CompiledPresetArtifactRef; payloadExtra?: Partial<PhysicalPayloadRecord> };
      const artifactMeta = 'artifactRef' in cachedEnvelope ? cachedEnvelope.artifactRef : cachedEnvelope;
      const payloadExtra =
        ('artifactRef' in cachedEnvelope ? cachedEnvelope.payloadExtra : undefined) ?? {
          codec: artifactMeta.codec,
          codecVersion: artifactMeta.codecVersion,
          losslessVerified: !artifactMeta.lossyApplied,
          estimatedDecodedCpuBytes: artifactMeta.estimatedDecodedCpuBytes,
          estimatedGpuBytes: artifactMeta.estimatedGpuBytes,
        };
      const pub = await publishPayload(cached.bytes, artifactMeta.format, payloadExtra);
      const finalizedRef: CompiledPresetArtifactRef = {
        ...artifactMeta,
        payloadSha256: pub.sha256,
        relativePath: pub.relativePath,
        byteLength: pub.byteLength,
      };
      assetRec.presets[task.preset] = finalizedRef;
      await journal.recordCompleted(task.taskId, {
        payloadSha256: pub.sha256,
        byteLength: pub.byteLength,
        relativePath: pub.relativePath,
        artifactJson: JSON.stringify({ artifactRef: finalizedRef, payloadExtra }),
      });
      completedTasks += 1;
      cacheHits += 1;
      executedThisRun += 1;
      continue;
    }

    // 3. Cache miss -> run real format compiler backend!
    cacheMisses += 1;
    try {
      let compiledBytes: Uint8Array;
      let artifactRef: CompiledPresetArtifactRef;
      let payloadExtra: Partial<PhysicalPayloadRecord>;

      if (task.kind === 'texture') {
        const rawPng = new Uint8Array(await fsp.readFile(srcFile.absolutePath));
        const role = srcFile.textureRole ?? 'baseColor';
        const texOut = await compilePngTextureForPreset(rawPng, {
          preset: task.preset,
          role,
          preserveAlphaCoverage: role === 'alphaMask',
          toktxPath: options.toktxPath,
          ledger,
        });
        compiledBytes = texOut.bytes;
        payloadExtra = {
          codec: texOut.codec,
          codecVersion: texOut.codecVersion,
          losslessVerified: !texOut.lossyApplied,
          width: texOut.outputWidth,
          height: texOut.outputHeight,
          mipCount: texOut.mipCount,
          estimatedDecodedCpuBytes: texOut.outputWidth * texOut.outputHeight * 4,
          estimatedGpuBytes: texOut.estimatedGpuMipChainBytes,
        };
        const pub = await publishPayload(compiledBytes, texOut.format, payloadExtra);
        artifactRef = {
          preset: task.preset,
          representationClass:
            task.preset === 'ultimate' ? 'runtimeOriginalFidelity' : 'runtimeDerivative',
          payloadSha256: pub.sha256,
          relativePath: pub.relativePath,
          format: texOut.format,
          byteLength: pub.byteLength,
          triangleCount: 0,
          estimatedDecodedCpuBytes: texOut.outputWidth * texOut.outputHeight * 4,
          estimatedGpuBytes: texOut.estimatedGpuMipChainBytes,
          maxTextureDimension: Math.max(texOut.outputWidth, texOut.outputHeight),
          exactUltimateEquivalence: texOut.exactUltimateTexelEquivalence,
          lossyApplied: texOut.lossyApplied,
          visualReviewRequired: task.preset !== 'ultimate' && texOut.lossyApplied,
          dependencyIds: [],
          textureRole: role,
          colorSpace: texOut.colorSpace,
          samplerKey: `${role}:${texOut.colorSpace}:repeat_linear_mip`,
          codec: texOut.codec,
          codecVersion: texOut.codecVersion,
          minGpuCapabilities: {
            maxTextureSize: Math.max(texOut.outputWidth, texOut.outputHeight),
            requiresWebGL2: texOut.format === 'ktx2',
          },
        };
      } else {
        // Model (.glb / .gltf) -> chunked variant repack -> Auto-LOD -> Meshopt!
        const handle = await openGltfStreaming(srcFile.absolutePath, masterCanonical);
        try {
          if (!handle.validation.valid) {
            throw new Error(
              `Invalid glTF "${srcFile.relativePath}": ${handle.validation.issues.map((i) => i.message).join('; ')}`,
            );
          }

          const groups = discoverVariantGroups(handle.doc);
          const group = groups.find((g) => g.variantId === task.variantId) ?? groups[0];

          // Prefer authored LODs if present for lower presets!
          let chosenRoots = group.rootNodeIndices;
          let reusedAuthored = false;
          if (task.preset === 'ultimate' && group.authoredLods.LOD0) {
            chosenRoots = group.authoredLods.LOD0;
          } else if (task.preset === 'very_low' && (group.authoredLods.LOD3 || group.authoredLods.LOD2)) {
            chosenRoots = group.authoredLods.LOD3 ?? group.authoredLods.LOD2;
            reusedAuthored = true;
          } else if (task.preset === 'low' && (group.authoredLods.LOD2 || group.authoredLods.LOD1)) {
            chosenRoots = group.authoredLods.LOD2 ?? group.authoredLods.LOD1;
            reusedAuthored = true;
          } else if (task.preset === 'medium' && group.authoredLods.LOD1) {
            chosenRoots = group.authoredLods.LOD1;
            reusedAuthored = true;
          } else if (group.authoredLods.LOD0) {
            chosenRoots = group.authoredLods.LOD0;
          }

          const repacked = await repackVariantChunked(handle, chosenRoots, {
            maxChunkBytes: plan.maxChunkBytes,
            ledger,
            signal: options.signal,
            verifyExactAccessorEquality: task.preset === 'ultimate',
          });

          if (task.preset === 'ultimate' && !repacked.exactAccessorByteEquality) {
            throw new Error(`Ultimate exact accessor byte-equality verification failed on ${task.taskId}.`);
          }

          const lodOut = await generatePresetLod(repacked.doc, repacked.binBytes, {
            preset: task.preset,
            reusedAuthoredLod: reusedAuthored,
            ledger,
          });

          const policy = PRESET_COMPILE_POLICIES[task.preset];
          const meshoptOut = await compressGlbWithMeshopt(lodOut.doc, lodOut.binBytes, {
            preset: task.preset,
            allowQuantization: policy.allowMeshoptQuantization,
            enableOnUltimateLossless: policy.preferLosslessMeshopt,
            ledger,
          });

          compiledBytes = meshoptOut.glbBytes;
          payloadExtra = {
            codec: meshoptOut.applied ? 'ext_meshopt_compression' : 'glb_uncompressed_lossless',
            codecVersion: meshoptOut.codecVersion,
            losslessVerified: meshoptOut.losslessVerified && lodOut.geometricError === 0,
            estimatedDecodedCpuBytes: meshoptOut.estimatedDecodedPeakBytes,
            estimatedGpuBytes: Math.max(4096, meshoptOut.estimatedDecodedPeakBytes),
            extensionsUsed: meshoptOut.doc.extensionsUsed,
            extensionsRequired: meshoptOut.doc.extensionsRequired,
          };
          const pub = await publishPayload(compiledBytes, 'glb', payloadExtra);

          artifactRef = {
            preset: task.preset,
            representationClass:
              task.preset === 'ultimate' ? 'runtimeOriginalFidelity' : 'runtimeDerivative',
            payloadSha256: pub.sha256,
            relativePath: pub.relativePath,
            format: 'glb',
            byteLength: pub.byteLength,
            triangleCount: lodOut.outputTriangles,
            estimatedDecodedCpuBytes: meshoptOut.estimatedDecodedPeakBytes,
            estimatedGpuBytes: Math.max(4096, meshoptOut.estimatedDecodedPeakBytes),
            exactUltimateEquivalence:
              task.preset === 'ultimate'
                ? repacked.exactAccessorByteEquality && meshoptOut.losslessVerified
                : false,
            lossyApplied:
              task.preset === 'ultimate'
                ? false
                : lodOut.action === 'simplified_meshopt_qem' || meshoptOut.quantizationUsed,
            visualReviewRequired: lodOut.visualReviewRequired,
            dependencyIds: [],
            codec: meshoptOut.applied ? 'ext_meshopt_compression' : 'glb_uncompressed_lossless',
            codecVersion: meshoptOut.codecVersion,
            lodLevel: 'LOD0',
            geometricError: lodOut.geometricError,
            boundsMin: lodOut.boundsMin,
            boundsMax: lodOut.boundsMax,
            pivot: lodOut.preservedPivot,
            minGpuCapabilities: { requiresWebGL2: false },
          };
        } finally {
          await handle.close();
        }
      }

      await cache.put(task.cacheKey, artifactRef.format, compiledBytes, {
        artifactRef,
        payloadExtra,
      });
      assetRec.presets[task.preset] = artifactRef;
      await journal.recordCompleted(task.taskId, {
        payloadSha256: artifactRef.payloadSha256,
        byteLength: artifactRef.byteLength,
        relativePath: artifactRef.relativePath,
        artifactJson: JSON.stringify({ artifactRef, payloadExtra }),
      });
      completedTasks += 1;
      executedThisRun += 1;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.startsWith('BLOCKED_MEMORY_BUDGET:')) {
        blockedCount += 1;
        await journal.recordBlocked(task.taskId, msg);
        warnings.push(`Blocked task ${task.taskId}: ${msg}`);
      } else {
        failedCount += 1;
        await journal.recordFailed(task.taskId, msg);
        errors.push(`Failed task ${task.taskId}: ${msg}`);
      }
    }

    const rss = process.memoryUsage().rss;
    if (rss > peakRssBytes) peakRssBytes = rss;
  }

  // Re-verify master checksums are 100% untouched (masterChecksumDiffCount === 0)
  const postScan = await scanMasterDirectory(masterCanonical, {
    maxChunkBytes: options.maxChunkBytes,
  });
  let masterChecksumDiffCount = 0;
  for (const [rel, beforeSha] of Object.entries(inventory.masterChecksums)) {
    if (postScan.masterChecksums[rel] !== beforeSha) {
      masterChecksumDiffCount += 1;
    }
  }
  if (masterChecksumDiffCount > 0) {
    errors.push(`CRITICAL: Master directory mutated (${masterChecksumDiffCount} checksum mismatch(es)).`);
  }

  // Do NOT publish incomplete/interrupted manifest as valid runtime manifest!
  if (interrupted) {
    return {
      ok: false,
      dryRun: false,
      resumed,
      interrupted: true,
      compilerVersion: COMPILER_VERSION,
      manifestPath: null,
      totalTasks: plan.tasks.length,
      completedTasks,
      cacheHits,
      cacheMisses,
      blockedTasks: blockedCount,
      failedTasks: failedCount,
      uniquePhysicalPayloads: Object.keys(payloads).length,
      payloadDedupReuseRatio: 0,
      masterChecksumDiffCount,
      peakRssBytes,
      toolVersions,
      errors,
      warnings,
    };
  }

  // Assemble deterministic CompiledAssetEntry[] & MapBundleEntry[]
  const compiledAssets: CompiledAssetEntry[] = [];
  const mapBuckets = new Map<string, { required: string[]; shared: string[] }>();
  let totalLogicalRefs = 0;

  // Group textures by map so models in the same map can declare shared textures cleanly if present
  const textureIdsByMap = new Map<string, string[]>();
  for (const [assetId, rec] of Array.from(assetEntriesMap.entries()).sort(([a], [b]) => a.localeCompare(b))) {
    if (rec.file.kind === 'texture') {
      const list = textureIdsByMap.get(rec.file.mapId) ?? [];
      list.push(assetId);
      textureIdsByMap.set(rec.file.mapId, list);
    }
  }
  const sharedTextureIdsGlobal = textureIdsByMap.get('shared') ?? [];

  for (const [assetId, rec] of Array.from(assetEntriesMap.entries()).sort(([a], [b]) => a.localeCompare(b))) {
    const presetCount = Object.keys(rec.presets).length;
    if (presetCount === 0) continue;
    totalLogicalRefs += presetCount;

    const mapTextures = rec.file.kind === 'model' ? [...(textureIdsByMap.get(rec.file.mapId) ?? []), ...sharedTextureIdsGlobal] : [];
    const deps = Array.from(new Set(mapTextures)).filter((d) => d !== assetId).sort();

    // Update dependencyIds inside each preset ref for consistency
    const finalizedPresets: Partial<Record<GraphicsQualityPreset, CompiledPresetArtifactRef>> = {};
    for (const [presetKey, pref] of Object.entries(rec.presets) as [GraphicsQualityPreset, CompiledPresetArtifactRef][]) {
      finalizedPresets[presetKey] = {
        ...pref,
        dependencyIds: deps,
      };
    }

    compiledAssets.push({
      id: assetId,
      sourceRelativePath: rec.file.relativePath,
      sourceSha256: rec.file.sha256,
      variantId: rec.variantId,
      category: rec.file.kind === 'texture' ? 'texture' : 'prop',
      kind: rec.file.kind === 'texture' ? 'texture' : 'gltf',
      // Mandatory invariant: compiler NEVER auto-approves external assets!
      approvalState: 'review_required',
      licenseStatus: rec.file.licenseStatus,
      licenseRef: rec.file.licenseRef,
      dependencies: deps,
      sharedTextureIds: deps,
      presets: finalizedPresets,
      notes: `Compiled deterministically by Flux Automatic Asset Compiler ${COMPILER_VERSION}. Pending owner visual/license review.`,
    });

    const bucket = mapBuckets.get(rec.file.mapId) ?? { required: [], shared: [] };
    if (rec.file.mapId === 'shared') {
      bucket.shared.push(assetId);
    } else {
      bucket.required.push(assetId);
    }
    mapBuckets.set(rec.file.mapId, bucket);
  }

  const maps: Record<string, MapBundleEntry> = {};
  for (const [mapId, bucket] of Array.from(mapBuckets.entries()).sort(([a], [b]) => a.localeCompare(b))) {
    const sharedRefs = mapId === 'shared' ? bucket.shared : sharedTextureIdsGlobal;
    const perPresetBytes: Partial<Record<GraphicsQualityPreset, number>> = {};

    for (const preset of plan.presets) {
      const seenHashes = new Set<string>();
      let sum = 0;
      for (const a of compiledAssets) {
        if (bucket.required.includes(a.id) || sharedRefs.includes(a.id)) {
          const pref = a.presets[preset];
          if (pref && !seenHashes.has(pref.payloadSha256)) {
            seenHashes.add(pref.payloadSha256);
            sum += pref.byteLength;
          }
        }
      }
      perPresetBytes[preset] = sum;
    }

    maps[mapId] = {
      mapId,
      label: mapId,
      cellIds: [`${mapId}_cell_0`],
      requiredAssetIds: [...bucket.required].sort(),
      optionalAssetIds: [],
      sharedAssetIds: [...sharedRefs].sort(),
      perPresetClosureBytes: perPresetBytes,
    };
  }

  const uniquePhysicalPayloads = Object.keys(payloads).length;
  const payloadDedupReuseRatio =
    totalLogicalRefs > 0
      ? Number(((totalLogicalRefs - uniquePhysicalPayloads) / totalLogicalRefs).toFixed(4))
      : 0;

  // Sort payloads keys deterministically so repeat builds yield byte-identical manifest.json!
  const sortedPayloads: Record<string, PhysicalPayloadRecord> = {};
  for (const k of Object.keys(payloads).sort()) {
    sortedPayloads[k] = payloads[k];
  }

  const manifest: FluxBundleManifest = {
    schemaVersion: BUNDLE_MANIFEST_SCHEMA_V2,
    manifestRevision: options.manifestRevision ?? 1,
    compilerVersion: COMPILER_VERSION,
    toolVersions,
    payloadDedupReuseRatio,
    totalLogicalRefs,
    uniquePhysicalPayloads,
    payloads: sortedPayloads,
    assets: compiledAssets,
    maps,
  };

  // Validate manifest before atomic publish (when all 6 presets compiled cleanly)
  if (plan.presets.length === ALL_GRAPHICS_PRESETS.length && failedCount === 0 && blockedCount === 0) {
    const val = validateBundleManifest(manifest);
    if (!val.valid) {
      for (const issue of val.issues) {
        errors.push(`Manifest validation error [${issue.code}] on ${issue.target}: ${issue.message}`);
      }
    }
  }

  const manifestPath = path.join(outCanonical, 'manifest.json');
  await writeFileAtomicVerified(manifestPath, JSON.stringify(manifest, null, 2));

  // Write individual logical per-map bundle manifests (maps/<mapId>.bundle.json)
  for (const [mapId, bundle] of Object.entries(maps)) {
    const mapManifestPath = path.join(outCanonical, 'maps', `${mapId}.bundle.json`);
    await writeFileAtomicVerified(mapManifestPath, JSON.stringify(bundle, null, 2));
  }

  return {
    ok: errors.length === 0 && failedCount === 0 && blockedCount === 0 && masterChecksumDiffCount === 0,
    dryRun: false,
    resumed,
    interrupted: false,
    compilerVersion: COMPILER_VERSION,
    manifestPath,
    totalTasks: plan.tasks.length,
    completedTasks,
    cacheHits,
    cacheMisses,
    blockedTasks: blockedCount,
    failedTasks: failedCount,
    uniquePhysicalPayloads,
    payloadDedupReuseRatio,
    masterChecksumDiffCount,
    peakRssBytes,
    toolVersions,
    errors,
    warnings,
  };
}

/**
 * Verifies a compiled output directory: manifest schema/semantics, every physical payload's
 * existence & exact SHA-256 + byte length, and optional `--master` read-only integrity (FRE-03).
 */
export async function verifyCompiledOutput(
  outDir: string,
  masterDir?: string,
  expectedMasterChecksums?: Readonly<Record<string, string>>,
): Promise<CompileVerifyReport> {
  const outCanonical = await fsp.realpath(path.resolve(outDir));
  const manifestPath = path.join(outCanonical, 'manifest.json');
  const schemaIssues: string[] = [];
  let checkedPayloads = 0;
  let missingPayloads = 0;
  let hashMismatches = 0;
  let masterChecksumDiffCount = 0;

  let manifest: FluxBundleManifest;
  try {
    manifest = JSON.parse(await fsp.readFile(manifestPath, 'utf8')) as FluxBundleManifest;
  } catch (err) {
    return {
      valid: false,
      manifestPath,
      checkedPayloads: 0,
      missingPayloads: 0,
      hashMismatches: 0,
      schemaIssues: [`Failed to read/parse manifest.json: ${err instanceof Error ? err.message : String(err)}`],
      masterChecksumDiffCount: 0,
    };
  }

  const val = validateBundleManifest(manifest);
  for (const issue of val.issues) {
    schemaIssues.push(`[${issue.code}] ${issue.target}: ${issue.message}`);
  }

  for (const payload of Object.values(manifest.payloads)) {
    const abs = path.join(outCanonical, payload.relativePath);
    const contained = await resolveContainedRealPath(outCanonical, abs);
    if (!contained.ok) {
      missingPayloads += 1;
      schemaIssues.push(`Payload path missing or escaped outDir: ${payload.relativePath}`);
      continue;
    }
    try {
      const hashed = await hashFileChunked(contained.realPath);
      checkedPayloads += 1;
      if (hashed.fileByteLength !== payload.byteLength || hashed.sha256 !== payload.sha256) {
        hashMismatches += 1;
      }
    } catch {
      missingPayloads += 1;
    }
  }

  if (masterDir && expectedMasterChecksums) {
    const scan = await scanMasterDirectory(masterDir);
    for (const [rel, sha] of Object.entries(expectedMasterChecksums)) {
      if (scan.masterChecksums[rel] !== sha) {
        masterChecksumDiffCount += 1;
      }
    }
  }

  return {
    valid:
      schemaIssues.length === 0 &&
      missingPayloads === 0 &&
      hashMismatches === 0 &&
      masterChecksumDiffCount === 0,
    manifestPath,
    checkedPayloads,
    missingPayloads,
    hashMismatches,
    schemaIssues,
    masterChecksumDiffCount,
  };
}
