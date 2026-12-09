import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import {
  DEFAULT_BOOT_QUALITY_PRESET,
  resolveAssetUrl,
  type GraphicsQualityPreset,
} from '../rendering/graphicsPresets';
import {
  QualityPolicyController,
  classifyHardwareCapabilities,
  probeBrowserHardwareCapabilities,
  type HardwareCapabilityProbe,
  type HardwareResourceProfileId,
  type QualityPolicySnapshot,
} from '../runtime/qualityPolicy';
import { FamfGovernor, type FamfGovernorSnapshot } from '../runtime/famfController';
import { BoundedWorkerPool, type WorkerPoolDiagnostics } from '../runtime/workerPool';
import { BackpressurePipeline, type BackpressurePipelineSnapshot } from '../runtime/backpressure';
import {
  CooperativeMainThreadScheduler,
  type CooperativeSchedulerStats,
} from '../runtime/cooperativeScheduler';
import {
  DeadlockDetector,
  JobWatchdog,
  type DeadlockEvaluationReport,
  type WatchdogStats,
} from '../runtime/watchdogAndDeadlock';
import { ASSET_MANIFEST, type AssetManifestEntry } from './manifest';
import {
  AssetRegistry,
  type AssetLoadEligibility,
  type AssetRegistryDiagnostics,
  type LodLevel,
  type RuntimeAssetDescriptor,
} from './assetRegistry';
import {
  AsyncAssetLoadingQueue,
  type AssetLoadPriority,
  type LoadingQueueMetrics,
  type QueuedRequestHandle,
} from './loadingQueue';
import {
  ResourceLifecycleManager,
  type EvictionReport,
  type ResourceLifecycleStats,
  type SceneTransitionCleanupReport,
} from './resourceLifecycle';
import {
  AssetMemoryBudgetManager,
  estimateObject3DGpuBytes,
  estimateTextureGpuBytes,
  type AssetMemoryTelemetrySnapshot,
  type RendererInfoLike,
} from './memoryBudget';
import { LodManager, type LodManagerStats } from './lodManager';
import {
  ContentAddressedCache,
  type ContentCacheDiagnostics,
  type ContentCacheStorageAdapter,
} from '../runtime/contentAddressedCache';
import {
  BrowserSubpathAssetResolver,
  convertBundleManifestToRegistryDescriptors,
  validateBundleManifest,
  type AssetResolverAdapter,
  type BundleValidationIssue,
  type FluxBundleManifest,
} from './bundleManifest';
import {
  RuntimeCodecAdapter,
  type RuntimeCodecDiagnostics,
} from './codecAdapters';
import {
  TextureStreamer,
  type TextureLeaseHandle,
  type TextureStreamerDiagnostics,
} from './textureStreamer';
import { HlodManager, type HlodManagerDiagnostics } from './hlodManager';
import {
  IncrementalGpuUploadScheduler,
  type GpuUploadPriority,
  type GpuUploadReceipt,
  type GpuUploadSchedulerDiagnostics,
} from '../rendering/gpuUploadScheduler';
import type { TransferProtocolDiagnostics } from '../runtime/transferableProtocol';

export interface LoadedAssetRecord<T> {
  id: string;
  asset: T;
  usedFallback: boolean;
  /** Canonical lifecycle resource key (use with releaseResource when acquired via loadAssetModel / acquireSharedTexture). */
  resourceKey?: string;
  /** Reason fallback was used or asset was rejected (null when primary asset loaded). */
  rejectionReason?: string | null;
}

export interface LoadAssetModelOptions {
  readonly variantId?: string;
  readonly lodLevel?: LodLevel;
  readonly priority?: AssetLoadPriority;
  readonly distanceScore?: number;
  readonly timeoutMs?: number;
  readonly signal?: AbortSignal;
  readonly sceneTag?: string;
  readonly acquireRef?: boolean;
  /** Optional injectable loader for deterministic testing or custom fetchers without network I/O. */
  readonly customModelLoader?: (url: string, signal: AbortSignal) => Promise<THREE.Object3D>;
}

export interface LoadSharedTextureOptions {
  readonly colorSpace?: THREE.ColorSpace;
  readonly priority?: AssetLoadPriority;
  readonly timeoutMs?: number;
  readonly signal?: AbortSignal;
  readonly sceneTag?: string;
  readonly protectedResource?: boolean;
  readonly customTextureLoader?: (url: string, signal: AbortSignal) => Promise<THREE.Texture>;
}

export interface LoadAudioAssetOptions {
  readonly priority?: AssetLoadPriority;
  readonly timeoutMs?: number;
  readonly signal?: AbortSignal;
  readonly sceneTag?: string;
  readonly customAudioLoader?: (url: string, signal: AbortSignal) => Promise<ArrayBuffer>;
}

export interface AssetRuntimeDiagnosticsSnapshot {
  readonly qualityPolicy: QualityPolicySnapshot;
  readonly registry: {
    readonly totalRegistered: number;
    readonly valid: boolean;
    readonly approvedRuntimeCount: number;
    readonly reviewRequiredCount: number;
    readonly rejectedCount: number;
    readonly protectedCount: number;
    readonly proceduralCount: number;
    readonly details: AssetRegistryDiagnostics;
  };
  readonly queue: LoadingQueueMetrics;
  readonly lifecycle: ResourceLifecycleStats;
  readonly memory: AssetMemoryTelemetrySnapshot;
  readonly famf: FamfGovernorSnapshot;
  readonly backpressure: BackpressurePipelineSnapshot;
  readonly workerPool: WorkerPoolDiagnostics;
  readonly cooperativeScheduler: CooperativeSchedulerStats;
  readonly watchdog: WatchdogStats;
  readonly deadlock: {
    readonly trackedJobs: number;
    readonly evaluationsRun: number;
    readonly deadlocksDetected: number;
    readonly lastEvaluation: DeadlockEvaluationReport;
  };
  readonly lod: LodManagerStats;
  readonly contentCache: ContentCacheDiagnostics;
  readonly codecs: RuntimeCodecDiagnostics;
  readonly textureStreaming: TextureStreamerDiagnostics;
  readonly hlod: HlodManagerDiagnostics;
  readonly gpuUpload: GpuUploadSchedulerDiagnostics;
  readonly transferProtocol: TransferProtocolDiagnostics;
  readonly legacyStats: {
    readonly total: number;
    readonly fallbackCount: number;
    readonly cachedModels: number;
    readonly cachedTextures: number;
  };
}

function countObject3DTriangles(root: THREE.Object3D): number {
  let triangles = 0;
  root.traverse((obj) => {
    if (obj instanceof THREE.Mesh && obj.geometry) {
      const geo = obj.geometry;
      if (geo.index) {
        triangles += Math.floor(geo.index.count / 3);
      } else if (geo.attributes.position) {
        triangles += Math.floor(geo.attributes.position.count / 3);
      }
    }
  });
  return triangles;
}

/**
 * Centralized Flux Runtime Asset Manager (Phase 10.2.2-A + A2).
 *
 * Single authoritative runtime owner integrating ALL 16 Phase A2 techniques:
 * - QualityPolicyController (6 fixed presets, Medium boot invariant, zero auto-downgrade)
 * - AssetRegistry (`FRE-04` deterministic dependency graph, revision swaps, sourceMaster block, tamper quarantine)
 * - ResourceLifecycleManager (`FRE-05` idempotent leases/ref counting, `FRE-08` deterministic domain LRU eviction)
 * - AssetMemoryBudgetManager & MemoryReservationLedger (`FRE-07` admission control, `FRE-31` atomic reservations)
 * - AsyncAssetLoadingQueue (`FRE-20` priority scheduling, aging, generation tokens, feasible-job scanning)
 * - FamfGovernor (`FRE-29` AIMD, `FRE-30` Token Bucket, `FRE-33` Hysteresis, `FRE-35` Adaptive Concurrency)
 * - BackpressurePipeline (`FRE-21` dual-watermark item+byte channels)
 * - BoundedWorkerPool (`FRE-19` bounded worker pool, `FRE-36` worker isolation & quarantine)
 * - CooperativeMainThreadScheduler (`FRE-24` time-sliced main-thread budgets)
 * - JobWatchdog & DeadlockDetector (`FRE-37` stall watchdog with memory-wait pause, `FRE-34` cycle/liveness detector)
 * - LodManager (distance hysteresis decoupled from FAMF, Ultimate geometry LOD bypass)
 */
export class AssetManager {
  public readonly qualityPolicy: QualityPolicyController;
  public readonly registry: AssetRegistry;
  public readonly queue: AsyncAssetLoadingQueue;
  public readonly lifecycle: ResourceLifecycleManager;
  public readonly memoryBudget: AssetMemoryBudgetManager;
  public readonly famf: FamfGovernor;
  public readonly backpressure: BackpressurePipeline;
  public readonly workerPool: BoundedWorkerPool;
  public readonly cooperativeScheduler: CooperativeMainThreadScheduler;
  public readonly watchdog: JobWatchdog;
  public readonly deadlockDetector: DeadlockDetector;
  public readonly lodManager: LodManager;
  public readonly contentCache: ContentAddressedCache;
  public readonly codecs: RuntimeCodecAdapter;
  public readonly textureStreamer: TextureStreamer;
  public readonly hlodManager: HlodManager;
  public readonly gpuUploadScheduler: IncrementalGpuUploadScheduler;
  public readonly assetResolver: AssetResolverAdapter;

  private readonly manifest = new Map<string, AssetManifestEntry>();
  private readonly fallbackKeys = new Set<string>();
  private readonly loadingManager: THREE.LoadingManager;
  private gltfLoader: GLTFLoader | null = null;
  private textureLoader: THREE.TextureLoader | null = null;
  private jobSeq = 1;

  constructor(
    entries: readonly AssetManifestEntry[] = ASSET_MANIFEST,
    options?: {
      graphicsPreset?: GraphicsQualityPreset;
      hardwareProfile?: HardwareResourceProfileId;
      hardwareCapabilities?: HardwareCapabilityProbe;
      decoupleHardwareBudget?: boolean;
      extraDescriptors?: readonly RuntimeAssetDescriptor[];
      contentCacheStorage?: ContentCacheStorageAdapter;
      assetResolver?: AssetResolverAdapter;
    },
  ) {
    const capabilities = options?.hardwareCapabilities ?? probeBrowserHardwareCapabilities();
    const detectedHardwareProfile =
      options?.hardwareProfile ?? classifyHardwareCapabilities(capabilities).profileId;

    // Every new application boot starts at Medium unless an explicit test/init preset is supplied.
    this.qualityPolicy = new QualityPolicyController(capabilities);
    const bootPreset = options?.graphicsPreset ?? DEFAULT_BOOT_QUALITY_PRESET;
    if (bootPreset !== DEFAULT_BOOT_QUALITY_PRESET) {
      this.qualityPolicy.commitPresetImmediate(bootPreset);
    }

    this.loadingManager = new THREE.LoadingManager();

    for (const entry of entries) {
      this.manifest.set(entry.id, entry);
      if (!entry.available) {
        this.fallbackKeys.add(entry.id);
      }
    }

    this.registry = new AssetRegistry({
      legacyManifest: entries,
      extraDescriptors: options?.extraDescriptors,
    });

    const decoupleHardware = options?.decoupleHardwareBudget ?? true;
    this.memoryBudget = new AssetMemoryBudgetManager(bootPreset, undefined, {
      hardwareProfile: detectedHardwareProfile,
      decoupleFromVisualPreset: decoupleHardware,
      gpuCapabilities: capabilities,
    });

    this.famf = new FamfGovernor({ hardwareProfile: detectedHardwareProfile });
    this.backpressure = new BackpressurePipeline();
    this.workerPool = new BoundedWorkerPool({ hardwareProfile: detectedHardwareProfile });
    this.cooperativeScheduler = new CooperativeMainThreadScheduler({
      hardwareProfile: detectedHardwareProfile,
      mode: 'gameplay',
    });
    this.watchdog = new JobWatchdog();
    this.deadlockDetector = new DeadlockDetector();

    this.lifecycle = new ResourceLifecycleManager({
      onDisposed: (rec) => {
        this.memoryBudget.ledger.releaseResident(rec.key);
        this.syncFamfTelemetry(true);
      },
    });

    const activeBudget = this.memoryBudget.getActiveBudget();
    this.queue = new AsyncAssetLoadingQueue({
      maxConcurrency: activeBudget.maxLoadingConcurrency,
      maxQueueSize: activeBudget.maxLoadingQueueSize,
      defaultTimeoutMs: 15_000,
      canDispatch: (candidate) => {
        if (candidate.isCleanup) return true;
        const pressureState = this.famf.hysteresis.getState();
        if (pressureState === 'WAIT') return false;
        if (candidate.estimatedBytes > 0) {
          const avail = this.memoryBudget.ledger.getSnapshot().available.unified;
          if (candidate.estimatedBytes > avail && this.memoryBudget.ledger.getSnapshot().activeReservationCount > 0) {
            return false;
          }
        }
        return true;
      },
    });

    this.lodManager = new LodManager(bootPreset);
    this.contentCache = new ContentAddressedCache({
      storage: options?.contentCacheStorage,
    });
    this.codecs = new RuntimeCodecAdapter({
      hardwareProfile: detectedHardwareProfile,
    });
    this.textureStreamer = new TextureStreamer(this);
    this.hlodManager = new HlodManager({ preset: bootPreset });
    this.gpuUploadScheduler = new IncrementalGpuUploadScheduler({
      ledger: this.memoryBudget.ledger,
      famf: this.famf,
      hardwareProfile: detectedHardwareProfile,
    });
    this.assetResolver = options?.assetResolver ?? new BrowserSubpathAssetResolver();
  }

  /**
   * Attaches the single WebGLRenderer to runtime codecs (FRE-40) and incremental GPU upload scheduler (FRE-23).
   */
  public attachRendererForCodecs(renderer: THREE.WebGLRenderer): void {
    this.codecs.attachRenderer(renderer);
    this.gpuUploadScheduler.attachRenderer(renderer);
  }

  /**
   * Connects TextureStreamer (FRE-42) directly into material readiness and IncrementalGpuUploadScheduler (FRE-23):
   * acquires the selected-quality texture lease for `mapId`, schedules bounded GPU upload, binds it to the
   * target PBR material slot (`map`, `normalMap`, `roughnessMap`, `alphaMap`), and returns a clean release handle.
   */
  public async acquireMaterialTexture(params: {
    readonly mapId: string;
    readonly assetId: string;
    readonly material: THREE.MeshStandardMaterial;
    readonly slot: 'map' | 'normalMap' | 'roughnessMap' | 'alphaMap';
    readonly priority?: GpuUploadPriority;
    readonly signal?: AbortSignal;
    readonly processImmediateSlice?: boolean;
  }): Promise<{
    readonly ok: boolean;
    readonly lease?: TextureLeaseHandle;
    readonly uploadReceipt?: GpuUploadReceipt;
    readonly reason?: string;
  }> {
    const preset = this.qualityPolicy.getCommittedPreset();
    const outcome = await this.textureStreamer.acquireTexture({
      mapId: params.mapId,
      assetId: params.assetId,
      preset,
      priority:
        params.priority === 'critical'
          ? 'critical'
          : params.priority === 'required'
            ? 'high'
            : params.priority === 'speculative'
              ? 'low'
              : 'normal',
      required: params.priority !== 'speculative',
      signal: params.signal,
    });

    if (!outcome.ok || !outcome.lease) {
      return { ok: false, reason: outcome.reason ?? 'texture_acquire_failed' };
    }

    const lease = outcome.lease;
    const tex = lease.texture instanceof THREE.Texture ? lease.texture : undefined;
    const uploadPromise = this.gpuUploadScheduler.enqueueUpload({
      resourceKey: lease.canonicalKey,
      kind: 'texture',
      priority: params.priority ?? 'required',
      estimatedGpuBytes: lease.gpuBytes,
      indivisible: true,
      signal: params.signal,
      texture: tex,
    });

    if (params.processImmediateSlice) {
      this.gpuUploadScheduler.processFrameSlice();
    }

    const uploadReceipt = await uploadPromise;
    if (uploadReceipt.state !== 'gpu_ready') {
      lease.release();
      return {
        ok: false,
        uploadReceipt,
        reason: uploadReceipt.reason ?? `gpu_upload_${uploadReceipt.state}`,
      };
    }

    if (tex) {
      params.material[params.slot] = tex;
      params.material.needsUpdate = true;
    }

    return { ok: true, lease, uploadReceipt };
  }

  /**
   * Validates and imports a compiled Flux Bundle Manifest (FRE-03) into the single AssetRegistry.
   * Preserves explicit `approvalState` (compiler outputs `review_required`) and never mutates
   * protected ship assets.
   */
  public importCompiledBundleManifest(
    manifest: FluxBundleManifest,
    options?: { overwrite?: boolean; allowApprovedExternal?: boolean },
  ): {
    readonly valid: boolean;
    readonly importedCount: number;
    readonly bundleIssues: readonly BundleValidationIssue[];
    readonly registryIssues: readonly { assetId: string; code: string; message: string }[];
  } {
    const validation = validateBundleManifest(manifest, {
      allowApprovedExternal: options?.allowApprovedExternal ?? false,
    });
    if (!validation.valid) {
      return {
        valid: false,
        importedCount: 0,
        bundleIssues: validation.issues,
        registryIssues: [],
      };
    }

    const descriptors = convertBundleManifestToRegistryDescriptors(manifest);
    const registryIssues: Array<{ assetId: string; code: string; message: string }> = [];
    let importedCount = 0;

    for (const desc of descriptors) {
      const issues = this.registry.register(desc, { overwrite: options?.overwrite });
      const hasBlockingError = issues.some((i) => i.severity === 'error');
      for (const issue of issues) {
        registryIssues.push({
          assetId: issue.assetId,
          code: issue.code,
          message: issue.message,
        });
      }
      if (!hasBlockingError) {
        importedCount += 1;
      }
    }

    // Register compiled texture descriptors with TextureStreamer (FRE-42) preserving approval state
    this.textureStreamer.registerFromCompiledEntries(manifest.assets);

    return {
      valid: registryIssues.length === 0 || importedCount > 0,
      importedCount,
      bundleIssues: validation.issues,
      registryIssues,
    };
  }

  /**
   * Updates detected hardware capabilities (e.g., once WebGLRenderer is initialized)
   * and recalculates hardware resource budgets WITHOUT altering the user's selected visual preset.
   */
  public updateHardwareCapabilities(capabilities: HardwareCapabilityProbe): void {
    const classification = this.qualityPolicy.updateHardwareProbe(capabilities);
    const hwProfile = classification.profileId;
    this.memoryBudget.setHardwareProfile(hwProfile);
    this.memoryBudget.ledger.setGpuCapabilities(capabilities);
    this.famf.setHardwareProfile(hwProfile);
    this.cooperativeScheduler.setHardwareProfile(hwProfile);
    this.codecs.setHardwareProfile(hwProfile);
    this.gpuUploadScheduler.setHardwareProfile(hwProfile);
    const budget = this.memoryBudget.getActiveBudget();
    this.queue.updateConfig({
      maxConcurrency: budget.maxLoadingConcurrency,
      maxQueueSize: budget.maxLoadingQueueSize,
    });
  }

  /**
   * Applies an explicit user-chosen visual quality preset across QualityPolicy, LodManager, HLOD, and
   * budget metadata. Physical hardware budgets and FAMF caps stay decoupled from visual tier.
   */
  public setGraphicsPreset(preset: GraphicsQualityPreset): void {
    if (this.qualityPolicy.getCommittedPreset() !== preset) {
      this.qualityPolicy.commitPresetImmediate(preset);
    }
    this.memoryBudget.setPreset(preset);
    this.lodManager.setGraphicsPreset(preset);
    this.hlodManager.setGraphicsPreset(preset);
    const budget = this.memoryBudget.getActiveBudget();
    this.queue.updateConfig({
      maxConcurrency: budget.maxLoadingConcurrency,
      maxQueueSize: budget.maxLoadingQueueSize,
    });
    this.evictUnderMemoryPressure();
  }

  /**
   * Feeds runtime frame telemetry to QualityPolicy (strictly advisory/diagnostic) and FAMF
   * (background prefetch pacing only). NEVER triggers automatic graphics downgrade.
   */
  public recordFrameTelemetry(fps: number, frameTimeMs?: number): void {
    this.qualityPolicy.recordFrameTelemetry(fps);
    this.syncFamfTelemetry(true, frameTimeMs);
  }

  public syncFamfTelemetry(madeProgress: boolean, frameTimeMs?: number): void {
    const ratios = this.memoryBudget.ledger.getUtilizationRatios();
    const bpSnap = this.backpressure.getSnapshot();
    this.famf.setDownstreamCreditCap('io', bpSnap.channels.io_to_decode.availableItemCredits);
    this.famf.setDownstreamCreditCap('decode', bpSnap.channels.decode_to_upload.availableItemCredits);
    this.famf.setDownstreamCreditCap('upload', bpSnap.channels.upload_to_commit.availableItemCredits);
    this.famf.updateFromTelemetry({
      memoryUtilizationRatio: ratios.peak,
      madeProgress,
      backpressurePaused: bpSnap.anyPaused,
      frameTimeMs,
    });
  }

  public getManifestEntry(id: string): AssetManifestEntry | undefined {
    return this.manifest.get(id);
  }

  public listManifest(): readonly AssetManifestEntry[] {
    return Array.from(this.manifest.values());
  }

  public getStats(): {
    total: number;
    fallbackCount: number;
    cachedModels: number;
    cachedTextures: number;
  } {
    let cachedModels = 0;
    let cachedTextures = 0;
    const stats = this.lifecycle.getStats();
    for (const desc of this.registry.listAll()) {
      if (this.lifecycle.has(this.buildModelResourceKey(desc.id))) {
        cachedModels += 1;
      }
      if (this.lifecycle.has(this.buildTextureResourceKey(desc.id))) {
        cachedTextures += 1;
      }
    }
    if (stats.totalEntries > cachedModels + cachedTextures) {
      cachedModels = Math.max(cachedModels, this.countManagedByKind('model_prototype'));
      cachedTextures = Math.max(cachedTextures, this.countManagedByKind('texture'));
    }

    return {
      total: this.manifest.size,
      fallbackCount: this.fallbackKeys.size,
      cachedModels,
      cachedTextures,
    };
  }

  public buildModelResourceKey(id: string, variantId?: string, lodLevel?: LodLevel): string {
    if (!variantId && !lodLevel) return `model:${id}`;
    return `model:${id}:${variantId ?? 'default'}:${lodLevel ?? 'LOD0'}`;
  }

  public buildTextureResourceKey(id: string): string {
    return `texture:${id}`;
  }

  public buildAudioResourceKey(id: string): string {
    return `audio:${id}`;
  }

  /**
   * Backward-compatible Phase 01–09 model loader.
   */
  public async loadModel(
    id: string,
    createFallback: () => THREE.Object3D,
  ): Promise<LoadedAssetRecord<THREE.Object3D>> {
    return this.loadAssetModel(id, createFallback, { acquireRef: false });
  }

  /**
   * Full Phase 10.2.2-A + A2 async model loader wired through:
   * - AssetRegistry eligibility & dependency closure (`FRE-04`)
   * - MemoryReservationLedger atomic reservation & admission (`FRE-07`, `FRE-31`)
   * - ResourceLifecycleManager LRU pre-eviction & ref-counted caching (`FRE-05`, `FRE-08`)
   * - FAMF Governor, BackpressurePipeline, JobWatchdog, DeadlockDetector & Priority Queue
   *   (`FRE-20`, `FRE-21`, `FRE-29`, `FRE-30`, `FRE-33`, `FRE-34`, `FRE-35`, `FRE-37`)
   * - Post-decode geometry metadata tamper verification (`FRE-04`)
   */
  public async loadAssetModel(
    id: string,
    createFallback: () => THREE.Object3D,
    options?: LoadAssetModelOptions,
  ): Promise<LoadedAssetRecord<THREE.Object3D>> {
    const activePreset = this.qualityPolicy.getCommittedPreset();
    const resourceKey = this.buildModelResourceKey(id, options?.variantId, options?.lodLevel);

    // 1. Cache hit (fast path)
    const cached = this.lifecycle.get<THREE.Object3D>(resourceKey);
    if (cached) {
      if (options?.acquireRef) {
        this.lifecycle.acquire<THREE.Object3D>(resourceKey);
      }
      return {
        id,
        asset: this.cloneModelPreservingSharedGeometry(cached.resource),
        usedFallback: this.fallbackKeys.has(resourceKey) || this.fallbackKeys.has(id),
        resourceKey,
        rejectionReason: null,
      };
    }

    // 2. Registry validation & strict approval / sourceMaster / preset gate (FRE-04)
    const eligibility = this.registry.evaluateLoadEligibility(id, {
      variantId: options?.variantId,
      lodLevel: options?.lodLevel,
      preset: activePreset,
    });
    const desc = this.registry.get(id);
    const presetRep = this.registry.resolvePresetRepresentation(id, activePreset);
    const resolvedLod = this.registry.resolveLodSource(id, options?.variantId, options?.lodLevel);
    const targetPath = presetRep?.path ?? resolvedLod?.source.path ?? desc?.path ?? null;

    if (!eligibility.allowed || !targetPath || desc?.format === 'procedural') {
      return this.storeAndReturnFallbackModel(
        id,
        resourceKey,
        createFallback,
        eligibility,
        options,
      );
    }

    // 3. Conservative memory admission & atomic upfront reservation (FRE-07 & FRE-31)
    const estGpu = presetRep?.estimatedGpuBytes ?? resolvedLod?.source.estimatedGpuBytes ?? desc?.estimatedGpuBytes ?? 2 * 1024 * 1024;
    const estCpu = presetRep?.estimatedCpuBytes ?? resolvedLod?.source.estimatedCpuBytes ?? desc?.estimatedCpuBytes ?? 1 * 1024 * 1024;
    const isUnified = this.memoryBudget.getHardwareResourceBudget().unifiedMemoryArchitecture;
    const estUnified = isUnified ? estCpu + estGpu : Math.max(estCpu, estGpu);

    let reserveRes = this.memoryBudget.ledger.tryReserve({
      key: resourceKey,
      bytes: { cpu: estCpu, gpu: estGpu, unified: estUnified },
      ownerId: `loadModel:${id}`,
      priority: options?.priority ?? 'normal',
      requiredMaxTextureSize: presetRep?.maxTextureDimension ?? desc?.minGpuCapabilities?.maxTextureSize,
      requiresWebGL2: presetRep?.minGpuCapabilities?.requiresWebGL2 ?? desc?.minGpuCapabilities?.requiresWebGL2,
    });

    if (reserveRes.status === 'WAIT_MEMORY') {
      // Reclaim unreferenced LRU resources first, then retry atomic reservation
      this.lifecycle.evictUnusedLRU({
        targetGpuBytesToFree: Math.max(reserveRes.shortfall.gpu, estGpu),
        targetCpuBytesToFree: Math.max(reserveRes.shortfall.cpu, estCpu),
      });
      reserveRes = this.memoryBudget.ledger.tryReserve({
        key: resourceKey,
        bytes: { cpu: estCpu, gpu: estGpu, unified: estUnified },
        ownerId: `loadModel:${id}`,
        priority: options?.priority ?? 'normal',
        requiredMaxTextureSize: presetRep?.maxTextureDimension ?? desc?.minGpuCapabilities?.maxTextureSize,
        requiresWebGL2: presetRep?.minGpuCapabilities?.requiresWebGL2 ?? desc?.minGpuCapabilities?.requiresWebGL2,
      });
    }

    if (!reserveRes.admitted || !reserveRes.reservation) {
      this.syncFamfTelemetry(false);
      this.registry.setLifecycleState(id, 'fallback');
      return this.storeAndReturnFallbackModel(
        id,
        resourceKey,
        createFallback,
        {
          allowed: false,
          reason: 'unavailable',
          detail: reserveRes.reason,
        },
        options,
      );
    }

    const reservationId = reserveRes.reservation.reservationId;
    const jobId = `job_${this.jobSeq++}`;
    this.watchdog.registerJob(jobId, resourceKey, 'queued');
    this.deadlockDetector.updateJob({
      jobId,
      key: resourceKey,
      waitReason: 'none',
      waitingOnIds: [],
      reservedBytes: estUnified,
      requestedBytes: estUnified,
      isPrefetch: options?.priority === 'low',
    });

    // 4. Enqueue with duplicate coalescing, priority, concurrency cap, backpressure, cancellation & timeout
    this.registry.setLifecycleState(id, 'queued');
    const url = resolveAssetUrl(targetPath);

    let famfAcquired = false;
    let bpCredit = this.backpressure.channels.io_to_decode.tryAcquireCredit(estCpu);

    const handle = this.queue.enqueue<THREE.Object3D>(
      resourceKey,
      async (signal) => {
        const famfSlot = this.famf.tryAcquireLaneSlot('io', {
          isPrefetch: options?.priority === 'low',
          fitsRemainingMemory: true,
        });
        famfAcquired = famfSlot.allowed;
        this.watchdog.setStage(jobId, 'io');
        this.registry.setLifecycleState(id, 'loading');
        try {
          if (options?.customModelLoader) {
            return await options.customModelLoader(url, signal);
          }
          return await this.loadGltfWithSignal(url, signal);
        } finally {
          if (famfAcquired) {
            this.famf.releaseLaneSlot('io');
            famfAcquired = false;
          }
        }
      },
      {
        priority: options?.priority ?? 'normal',
        lane: 'io',
        distanceScore: options?.distanceScore ?? 0,
        estimatedBytes: estUnified,
        timeoutMs: options?.timeoutMs,
        signal: options?.signal,
      },
    );

    try {
      const loadedScene = await handle.promise;
      this.watchdog.setStage(jobId, 'commit');

      // Post-decode tamper/overrun verification (Contract §4 / FRE-04)
      const observedTris = countObject3DTriangles(loadedScene);
      const measuredEst = estimateObject3DGpuBytes(loadedScene);
      const gpuBytes = Math.max(estGpu, measuredEst.totalGpuBytes);

      if (observedTris > 0 && desc && !desc.protectedResource && desc.approvalState !== 'procedural_internal') {
        const verification = this.registry.verifyDecodedGeometryMetadata(
          id,
          { triangles: observedTris, gpuBytes, cpuBytes: estCpu },
          { preset: activePreset },
        );
        if (!verification.valid) {
          this.memoryBudget.ledger.releaseReservation(reservationId);
          return this.storeAndReturnFallbackModel(
            id,
            resourceKey,
            createFallback,
            {
              allowed: false,
              reason: 'quarantined_metadata_mismatch',
              detail: verification.reason,
            },
            options,
          );
        }
      }

      if (!this.lifecycle.has(resourceKey)) {
        this.memoryBudget.ledger.commitReservation(reservationId, {
          cpu: estCpu,
          gpu: gpuBytes,
          unified: isUnified ? estCpu + gpuBytes : Math.max(estCpu, gpuBytes),
        });
        this.lifecycle.register({
          key: resourceKey,
          assetId: id,
          kind: 'model_prototype',
          resource: loadedScene,
          estimatedCpuBytes: estCpu,
          estimatedGpuBytes: gpuBytes,
          shared: true,
          protectedResource: Boolean(desc?.protectedResource),
          sceneTag: options?.sceneTag,
          initialRefCount: 0,
        });
      } else {
        this.memoryBudget.ledger.releaseReservation(reservationId);
      }

      if (options?.acquireRef) {
        this.lifecycle.acquire<THREE.Object3D>(resourceKey);
      }

      this.fallbackKeys.delete(resourceKey);
      this.fallbackKeys.delete(id);
      this.registry.setLifecycleState(id, 'loaded');
      this.syncFamfTelemetry(true);

      const proto = this.lifecycle.get<THREE.Object3D>(resourceKey)?.resource ?? loadedScene;
      return {
        id,
        asset: this.cloneModelPreservingSharedGeometry(proto),
        usedFallback: false,
        resourceKey,
        rejectionReason: null,
      };
    } catch (err) {
      this.memoryBudget.ledger.releaseReservation(reservationId);
      this.famf.recordFailureSignal();
      if (options?.signal?.aborted) {
        throw err;
      }
      this.registry.setLifecycleState(id, 'fallback');
      return this.storeAndReturnFallbackModel(
        id,
        resourceKey,
        createFallback,
        {
          allowed: false,
          reason: 'unavailable',
          detail: err instanceof Error ? err.message : String(err),
        },
        options,
      );
    } finally {
      bpCredit?.release();
      bpCredit = null;
      if (famfAcquired) {
        this.famf.releaseLaneSlot('io');
      }
      this.watchdog.completeJob(jobId);
      this.deadlockDetector.removeJob(jobId);
      this.queue.triggerPump();
    }
  }

  /**
   * Queue-handle returning variant for streaming callers that need per-request cancellation.
   */
  public enqueueAssetModel(
    id: string,
    createFallback: () => THREE.Object3D,
    options?: LoadAssetModelOptions,
  ): QueuedRequestHandle<LoadedAssetRecord<THREE.Object3D>> {
    const controller = new AbortController();
    const resourceKey = this.buildModelResourceKey(id, options?.variantId, options?.lodLevel);
    const promise = this.loadAssetModel(id, createFallback, {
      ...options,
      signal: controller.signal,
    });
    return {
      handleId: Math.floor(Math.random() * 1_000_000),
      requestKey: resourceKey,
      promise,
      cancel: () => controller.abort(),
    };
  }

  /**
   * Backward-compatible Phase 01–09 texture loader.
   */
  public async loadTexture(
    id: string,
    createFallback: () => THREE.Texture,
    colorSpace: THREE.ColorSpace = THREE.SRGBColorSpace,
  ): Promise<LoadedAssetRecord<THREE.Texture>> {
    return this.acquireSharedTexture(id, createFallback, { colorSpace });
  }

  /**
   * Shared, ref-counted texture loader with duplicate request elimination, approval gating,
   * memory reservation, and procedural fallback.
   */
  public async acquireSharedTexture(
    id: string,
    createFallback: () => THREE.Texture,
    options?: LoadSharedTextureOptions,
  ): Promise<LoadedAssetRecord<THREE.Texture>> {
    const resourceKey = this.buildTextureResourceKey(id);
    const colorSpace = options?.colorSpace ?? THREE.SRGBColorSpace;

    const existing = this.lifecycle.acquire<THREE.Texture>(resourceKey);
    if (existing) {
      return {
        id,
        asset: existing,
        usedFallback: this.fallbackKeys.has(resourceKey) || this.fallbackKeys.has(id),
        resourceKey,
        rejectionReason: null,
      };
    }

    const eligibility = this.registry.evaluateLoadEligibility(id, {
      preset: this.qualityPolicy.getCommittedPreset(),
    });
    const desc = this.registry.get(id);
    const targetPath = desc?.path ?? null;

    if (!eligibility.allowed || !targetPath || desc?.format === 'procedural') {
      const fallback = createFallback();
      const gpuBytes = estimateTextureGpuBytes(fallback);
      const cpuBytes = Math.round(gpuBytes * 0.25);
      this.lifecycle.register({
        key: resourceKey,
        assetId: id,
        kind: 'texture',
        resource: fallback,
        estimatedCpuBytes: cpuBytes,
        estimatedGpuBytes: gpuBytes,
        shared: true,
        protectedResource: Boolean(options?.protectedResource || desc?.protectedResource),
        sceneTag: options?.sceneTag,
        initialRefCount: 1,
      });
      this.memoryBudget.ledger.recordResidentEntry(resourceKey, { cpu: cpuBytes, gpu: gpuBytes });
      this.fallbackKeys.add(resourceKey);
      this.fallbackKeys.add(id);
      return {
        id,
        asset: fallback,
        usedFallback: true,
        resourceKey,
        rejectionReason: eligibility.allowed ? null : eligibility.detail,
      };
    }

    const url = resolveAssetUrl(targetPath);
    const handle = this.queue.enqueue<THREE.Texture>(
      resourceKey,
      async (signal) => {
        if (options?.customTextureLoader) {
          return options.customTextureLoader(url, signal);
        }
        return this.loadTextureWithSignal(url, colorSpace, signal);
      },
      {
        priority: options?.priority ?? 'normal',
        lane: 'io',
        timeoutMs: options?.timeoutMs,
        signal: options?.signal,
      },
    );

    try {
      const tex = await handle.promise;
      tex.colorSpace = colorSpace;
      if (!this.lifecycle.has(resourceKey)) {
        const gpuBytes = estimateTextureGpuBytes(tex);
        const cpuBytes = Math.round(gpuBytes * 0.25);
        this.lifecycle.register({
          key: resourceKey,
          assetId: id,
          kind: 'texture',
          resource: tex,
          estimatedCpuBytes: cpuBytes,
          estimatedGpuBytes: gpuBytes,
          shared: true,
          protectedResource: Boolean(options?.protectedResource || desc?.protectedResource),
          sceneTag: options?.sceneTag,
          initialRefCount: 0,
        });
        this.memoryBudget.ledger.recordResidentEntry(resourceKey, { cpu: cpuBytes, gpu: gpuBytes });
      }
      this.lifecycle.acquire<THREE.Texture>(resourceKey);
      this.fallbackKeys.delete(resourceKey);
      this.fallbackKeys.delete(id);
      this.registry.setLifecycleState(id, 'loaded');
      this.syncFamfTelemetry(true);

      return {
        id,
        asset: this.lifecycle.get<THREE.Texture>(resourceKey)?.resource ?? tex,
        usedFallback: false,
        resourceKey,
        rejectionReason: null,
      };
    } catch (err) {
      if (options?.signal?.aborted) throw err;
      const fallback = createFallback();
      const gpuBytes = estimateTextureGpuBytes(fallback);
      const cpuBytes = Math.round(gpuBytes * 0.25);
      this.lifecycle.register({
        key: resourceKey,
        assetId: id,
        kind: 'texture',
        resource: fallback,
        estimatedCpuBytes: cpuBytes,
        estimatedGpuBytes: gpuBytes,
        shared: true,
        protectedResource: Boolean(options?.protectedResource),
        sceneTag: options?.sceneTag,
        initialRefCount: 1,
      });
      this.memoryBudget.ledger.recordResidentEntry(resourceKey, { cpu: cpuBytes, gpu: gpuBytes });
      this.fallbackKeys.add(resourceKey);
      this.fallbackKeys.add(id);
      return {
        id,
        asset: fallback,
        usedFallback: true,
        resourceKey,
        rejectionReason: err instanceof Error ? err.message : String(err),
      };
    }
  }

  /**
   * Spatial & ambient audio asset loader contract.
   */
  public async loadAudioAsset(
    id: string,
    createProceduralFallback: () => ArrayBuffer,
    options?: LoadAudioAssetOptions,
  ): Promise<LoadedAssetRecord<ArrayBuffer>> {
    const resourceKey = this.buildAudioResourceKey(id);
    const cached = this.lifecycle.acquire<ArrayBuffer>(resourceKey);
    if (cached) {
      return {
        id,
        asset: cached,
        usedFallback: this.fallbackKeys.has(resourceKey),
        resourceKey,
        rejectionReason: null,
      };
    }

    const eligibility = this.registry.evaluateLoadEligibility(id);
    const desc = this.registry.get(id);
    const targetPath = desc?.path ?? null;

    if (!eligibility.allowed || !targetPath || desc?.format === 'procedural') {
      const fb = createProceduralFallback();
      this.lifecycle.register({
        key: resourceKey,
        assetId: id,
        kind: 'audio_buffer',
        resource: fb,
        estimatedCpuBytes: fb.byteLength,
        estimatedGpuBytes: 0,
        shared: true,
        sceneTag: options?.sceneTag,
        initialRefCount: 1,
        disposeFn: () => {},
      });
      this.memoryBudget.ledger.recordResidentEntry(resourceKey, { cpu: fb.byteLength, gpu: 0 });
      this.fallbackKeys.add(resourceKey);
      return {
        id,
        asset: fb,
        usedFallback: true,
        resourceKey,
        rejectionReason: eligibility.allowed ? null : eligibility.detail,
      };
    }

    const url = resolveAssetUrl(targetPath);
    const handle = this.queue.enqueue<ArrayBuffer>(
      resourceKey,
      async (signal) => {
        if (options?.customAudioLoader) {
          return options.customAudioLoader(url, signal);
        }
        const resp = await fetch(url, { signal });
        if (!resp.ok) {
          throw new Error(`HTTP ${resp.status} while loading audio asset "${id}"`);
        }
        return resp.arrayBuffer();
      },
      {
        priority: options?.priority ?? 'normal',
        lane: 'io',
        timeoutMs: options?.timeoutMs,
        signal: options?.signal,
      },
    );

    try {
      const buf = await handle.promise;
      if (!this.lifecycle.has(resourceKey)) {
        this.lifecycle.register({
          key: resourceKey,
          assetId: id,
          kind: 'audio_buffer',
          resource: buf,
          estimatedCpuBytes: buf.byteLength,
          estimatedGpuBytes: 0,
          shared: true,
          sceneTag: options?.sceneTag,
          initialRefCount: 0,
          disposeFn: () => {},
        });
        this.memoryBudget.ledger.recordResidentEntry(resourceKey, { cpu: buf.byteLength, gpu: 0 });
      }
      this.lifecycle.acquire<ArrayBuffer>(resourceKey);
      this.fallbackKeys.delete(resourceKey);
      this.registry.setLifecycleState(id, 'loaded');
      return {
        id,
        asset: buf,
        usedFallback: false,
        resourceKey,
        rejectionReason: null,
      };
    } catch (err) {
      if (options?.signal?.aborted) throw err;
      const fb = createProceduralFallback();
      this.lifecycle.register({
        key: resourceKey,
        assetId: id,
        kind: 'audio_buffer',
        resource: fb,
        estimatedCpuBytes: fb.byteLength,
        estimatedGpuBytes: 0,
        shared: true,
        sceneTag: options?.sceneTag,
        initialRefCount: 1,
        disposeFn: () => {},
      });
      this.memoryBudget.ledger.recordResidentEntry(resourceKey, { cpu: fb.byteLength, gpu: 0 });
      this.fallbackKeys.add(resourceKey);
      return {
        id,
        asset: fb,
        usedFallback: true,
        resourceKey,
        rejectionReason: err instanceof Error ? err.message : String(err),
      };
    }
  }

  public acquireResource<T = unknown>(resourceKey: string): T | null {
    return this.lifecycle.acquire<T>(resourceKey);
  }

  public releaseResource(resourceKey: string): number {
    return this.lifecycle.release(resourceKey);
  }

  /**
   * Triggers memory-aware LRU eviction of unreferenced (`refCount === 0`), non-protected resources
   * whenever estimated usage exceeds the active hardware budget's soft threshold (or an explicit target).
   */
  public evictUnderMemoryPressure(forceTargetGpuBytes?: number): EvictionReport {
    const stats = this.lifecycle.getStats();
    const budget = this.memoryBudget.getActiveBudget();
    const softGpuLimit = Math.floor(budget.maxEstimatedGpuBytes * budget.softEvictionRatio);
    const softCpuLimit = Math.floor(budget.maxEstimatedCpuBytes * budget.softEvictionRatio);

    const targetGpu =
      forceTargetGpuBytes ?? Math.max(0, stats.estimatedGpuBytes - softGpuLimit);
    const targetCpu = Math.max(0, stats.estimatedCpuBytes - softCpuLimit);

    if (targetGpu <= 0 && targetCpu <= 0) {
      return {
        evictedKeys: [],
        freedCpuBytes: 0,
        freedGpuBytes: 0,
        remainingEntries: stats.totalEntries,
        skippedInUseCount: stats.activeReferencedEntries,
        skippedInFlightCount: stats.inFlightEntries,
        skippedPinnedCount: stats.pinnedEntries,
        skippedProtectedCount: stats.protectedEntries,
        scannedCount: 0,
      };
    }

    const report = this.lifecycle.evictUnusedLRU({
      targetGpuBytesToFree: targetGpu,
      targetCpuBytesToFree: targetCpu,
    });
    for (const evictedKey of report.evictedKeys) {
      this.fallbackKeys.delete(evictedKey);
      const assetId = evictedKey.split(':')[1];
      if (assetId) {
        this.registry.setLifecycleState(assetId, 'evicted');
      }
    }
    this.syncFamfTelemetry(true);
    this.queue.triggerPump();
    return report;
  }

  public onSceneTransition(exitingSceneTag: string): SceneTransitionCleanupReport {
    this.queue.advanceGeneration();
    this.cooperativeScheduler.advanceGeneration();
    this.gpuUploadScheduler.advanceGeneration();
    this.hlodManager.advanceGeneration();
    const report = this.lifecycle.onSceneTransition(exitingSceneTag);
    this.syncFamfTelemetry(true);
    return report;
  }

  public getRuntimeDiagnostics(rendererInfo?: RendererInfoLike | null): AssetRuntimeDiagnosticsSnapshot {
    const regVal = this.registry.validate();
    const lifecycleStats = this.lifecycle.getStats();
    const ledgerSnap = this.memoryBudget.ledger.getSnapshot();
    const lastDeadlockEval = this.deadlockDetector.evaluate({
      availableMemoryBytes: ledgerSnap.available.unified,
      evictableIdleBytes: lifecycleStats.zeroRefEntries > 0 ? lifecycleStats.estimatedGpuBytes : 0,
      totalMemoryLimitBytes: ledgerSnap.limits.unified,
    });

    return {
      qualityPolicy: this.qualityPolicy.getSnapshot(),
      registry: {
        totalRegistered: regVal.totalAssets,
        valid: regVal.valid,
        approvedRuntimeCount: regVal.approvedRuntimeCount,
        reviewRequiredCount: regVal.reviewRequiredCount,
        rejectedCount: regVal.rejectedCount,
        protectedCount: regVal.protectedCount,
        proceduralCount: regVal.proceduralCount,
        details: this.registry.getDiagnostics(),
      },
      queue: this.queue.getMetrics(),
      lifecycle: lifecycleStats,
      memory: this.memoryBudget.createTelemetrySnapshot(lifecycleStats, rendererInfo),
      famf: this.famf.getSnapshot(),
      backpressure: this.backpressure.getSnapshot(),
      workerPool: this.workerPool.getDiagnostics(),
      cooperativeScheduler: this.cooperativeScheduler.getStats(),
      watchdog: this.watchdog.getStats(),
      deadlock: {
        ...this.deadlockDetector.getStats(),
        lastEvaluation: lastDeadlockEval,
      },
      lod: this.lodManager.getStats(),
      contentCache: this.contentCache.getDiagnostics(),
      codecs: this.codecs.getDiagnostics(),
      textureStreaming: this.textureStreamer.getDiagnostics(),
      hlod: this.hlodManager.getDiagnostics(),
      gpuUpload: this.gpuUploadScheduler.getDiagnostics(),
      transferProtocol: this.workerPool.transferCoordinator.getDiagnostics(),
      legacyStats: this.getStats(),
    };
  }

  public dispose(): void {
    this.queue.dispose();
    this.workerPool.dispose();
    this.textureStreamer.disposeAll();
    this.hlodManager.clearAll();
    this.gpuUploadScheduler.dispose();
    this.codecs.dispose();
    this.cooperativeScheduler.dispose();
    this.watchdog.dispose();
    this.deadlockDetector.clear();
    this.lifecycle.disposeAll();
    this.memoryBudget.ledger.reset();
    this.lodManager.clear();
    this.fallbackKeys.clear();
  }

  private storeAndReturnFallbackModel(
    id: string,
    resourceKey: string,
    createFallback: () => THREE.Object3D,
    eligibility: AssetLoadEligibility,
    options?: LoadAssetModelOptions,
  ): LoadedAssetRecord<THREE.Object3D> {
    const fallback = createFallback();
    const est = estimateObject3DGpuBytes(fallback);
    const cpuBytes = Math.max(4096, est.geometryBytes);
    this.lifecycle.register({
      key: resourceKey,
      assetId: id,
      kind: 'model_prototype',
      resource: fallback,
      estimatedCpuBytes: cpuBytes,
      estimatedGpuBytes: est.totalGpuBytes,
      shared: true,
      protectedResource: false,
      sceneTag: options?.sceneTag,
      initialRefCount: options?.acquireRef ? 1 : 0,
    });
    this.memoryBudget.ledger.recordResidentEntry(resourceKey, {
      cpu: cpuBytes,
      gpu: est.totalGpuBytes,
    });
    this.fallbackKeys.add(resourceKey);
    this.fallbackKeys.add(id);

    if (
      eligibility.reason === 'rejected' ||
      eligibility.reason === 'vegetation_poly_budget_exceeded' ||
      eligibility.reason === 'source_master_blocked' ||
      eligibility.reason === 'quarantined_metadata_mismatch'
    ) {
      this.registry.setLifecycleState(id, 'rejected');
    } else {
      this.registry.setLifecycleState(id, 'fallback');
    }

    return {
      id,
      asset: this.cloneModelPreservingSharedGeometry(fallback),
      usedFallback: true,
      resourceKey,
      rejectionReason: eligibility.allowed ? null : eligibility.detail,
    };
  }

  /**
   * Clones scene graph hierarchy while keeping immutable BufferGeometry and Texture GPU buffers shared.
   */
  private cloneModelPreservingSharedGeometry(proto: THREE.Object3D): THREE.Object3D {
    const cloned = proto.clone(true);
    cloned.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.userData = {
          ...obj.userData,
          sharedRuntimeGeometry: true,
          sharedRuntimeTextures: true,
        };
      }
    });
    return cloned;
  }

  private countManagedByKind(kind: 'model_prototype' | 'texture'): number {
    const s = this.lifecycle.getStats();
    if (s.totalEntries === 0) return 0;
    let count = 0;
    const seen = new Set<string>();
    const check = (key: string) => {
      if (seen.has(key)) return;
      seen.add(key);
      const rec = this.lifecycle.get(key);
      if (rec && rec.kind === kind) count += 1;
    };
    for (const d of this.registry.listAll()) {
      check(
        kind === 'model_prototype'
          ? this.buildModelResourceKey(d.id)
          : this.buildTextureResourceKey(d.id),
      );
    }
    for (const key of this.fallbackKeys) {
      check(key);
      check(
        kind === 'model_prototype'
          ? this.buildModelResourceKey(key)
          : this.buildTextureResourceKey(key),
      );
    }
    return count;
  }

  private loadGltfWithSignal(url: string, signal: AbortSignal): Promise<THREE.Object3D> {
    if (!this.gltfLoader) {
      this.gltfLoader = new GLTFLoader(this.loadingManager);
      this.codecs.configureGltfLoader(this.gltfLoader, this.loadingManager);
    }
    return new Promise<THREE.Object3D>((resolve, reject) => {
      if (signal.aborted) {
        reject(new Error('GLTF load aborted before start'));
        return;
      }
      const onAbort = () => reject(new Error('GLTF load aborted'));
      signal.addEventListener('abort', onAbort, { once: true });
      this.gltfLoader!.load(
        url,
        (gltf) => {
          signal.removeEventListener('abort', onAbort);
          if (signal.aborted) {
            reject(new Error('GLTF load aborted after decode'));
            return;
          }
          resolve(gltf.scene);
        },
        undefined,
        (err) => {
          signal.removeEventListener('abort', onAbort);
          reject(err instanceof Error ? err : new Error(String(err)));
        },
      );
    });
  }

  private loadTextureWithSignal(
    url: string,
    colorSpace: THREE.ColorSpace,
    signal: AbortSignal,
  ): Promise<THREE.Texture> {
    if (!this.textureLoader) {
      this.textureLoader = new THREE.TextureLoader(this.loadingManager);
    }
    return new Promise<THREE.Texture>((resolve, reject) => {
      if (signal.aborted) {
        reject(new Error('Texture load aborted before start'));
        return;
      }
      const onAbort = () => reject(new Error('Texture load aborted'));
      signal.addEventListener('abort', onAbort, { once: true });
      this.textureLoader!.load(
        url,
        (tex) => {
          signal.removeEventListener('abort', onAbort);
          if (signal.aborted) {
            tex.dispose();
            reject(new Error('Texture load aborted after decode'));
            return;
          }
          tex.colorSpace = colorSpace;
          resolve(tex);
        },
        undefined,
        (err) => {
          signal.removeEventListener('abort', onAbort);
          reject(err instanceof Error ? err : new Error(String(err)));
        },
      );
    });
  }
}
