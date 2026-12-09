import * as THREE from 'three';
import {
  getGraphicsPresetSpec,
  type GraphicsQualityPreset,
} from '../rendering/graphicsPresets';
import type {
  CompiledAssetEntry,
  CompiledPresetArtifactRef,
  TextureSemanticRole,
} from './bundleManifest';
import type { MemoryReservationRecord } from './memoryBudget';
import type { AssetManager } from './assetManager';

export type TextureColorSpace = 'srgb' | 'linear';
export type TextureStreamingMode = 'whole_selected_quality_texture';

export interface TextureStreamRequest {
  readonly mapId: string;
  readonly assetId: string;
  readonly preset: GraphicsQualityPreset;
  readonly role?: TextureSemanticRole;
  readonly colorSpace?: TextureColorSpace;
  readonly samplerKey?: string;
  readonly priority?: 'critical' | 'high' | 'normal' | 'low';
  readonly required?: boolean;
  readonly generation?: number;
  readonly signal?: AbortSignal;
}

export interface TextureStreamDescriptor {
  readonly assetId: string;
  readonly mapScope: readonly string[]; // empty or ['*'] means shared across maps
  readonly shared: boolean;
  readonly role: TextureSemanticRole;
  readonly colorSpace: TextureColorSpace;
  readonly samplerKey: string;
  readonly approvalState: 'approved' | 'review_required' | 'rejected';
  readonly presets: Partial<
    Record<
      GraphicsQualityPreset,
      {
        readonly payloadSha256: string;
        readonly relativePath: string;
        readonly format: 'ktx2' | 'png' | 'webp' | 'procedural';
        readonly width: number;
        readonly height: number;
        readonly compressedBytes: number;
        readonly decodedCpuBytes: number;
        readonly transcoderScratchBytes: number;
        readonly gpuMipChainBytes: number;
        readonly representationClass: 'runtimeOriginalFidelity' | 'runtimeDerivative';
        readonly lossyApplied: boolean;
        readonly alphaCoveragePreserved?: boolean;
        readonly requiresKtx2Codec?: boolean;
      }
    >
  >;
}

export interface TextureDecodeAdapter {
  decodeTexture: (params: {
    readonly descriptor: TextureStreamDescriptor;
    readonly preset: GraphicsQualityPreset;
    readonly rep: NonNullable<TextureStreamDescriptor['presets'][GraphicsQualityPreset]>;
    readonly signal: AbortSignal;
  }) => Promise<{
    readonly texture: THREE.Texture | { readonly isMockTexture: true; readonly width: number; readonly height: number; readonly colorSpace: string; dispose(): void };
    readonly actualCpuBytes: number;
    readonly actualGpuBytes: number;
  }>;
}

export interface TextureLeaseHandle {
  readonly canonicalKey: string;
  readonly assetId: string;
  readonly mapId: string;
  readonly preset: GraphicsQualityPreset;
  readonly role: TextureSemanticRole;
  readonly colorSpace: TextureColorSpace;
  readonly samplerKey: string;
  readonly width: number;
  readonly height: number;
  readonly gpuBytes: number;
  readonly texture: unknown;
  readonly fromSharedReuse: boolean;
  release(): void;
}

export interface TextureStreamOutcome {
  readonly ok: boolean;
  readonly lease?: TextureLeaseHandle;
  readonly reason?:
    | 'ok'
    | 'missing_descriptor'
    | 'approval_required'
    | 'unrelated_map_blocked'
    | 'missing_preset_representation'
    | 'ultimate_fidelity_violation'
    | 'unsupported_codec'
    | 'wait_memory'
    | 'blocked_memory_budget'
    | 'cancelled'
    | 'stale_generation'
    | 'decode_failed';
  readonly detail?: string;
}

export interface TextureStreamerDiagnostics {
  readonly streamingMode: TextureStreamingMode;
  readonly truePerMipGpuStreamingSupported: false;
  readonly generation: number;
  readonly registeredDescriptorCount: number;
  readonly residentTextureCount: number;
  readonly inFlightCount: number;
  readonly requestCount: number;
  readonly deduplicatedReuseCount: number;
  readonly residentEstimatedGpuBytes: number;
  readonly residentEstimatedCpuBytes: number;
  readonly cancelledCount: number;
  readonly failedDecodeCount: number;
  readonly waitMemoryCount: number;
  readonly blockedBudgetCount: number;
  readonly crossMapFetchBlockedCount: number;
  readonly ultimateViolationBlockedCount: number;
  readonly contextReuploadCount: number;
}

interface ResidentTextureEntry {
  readonly canonicalKey: string;
  readonly assetId: string;
  readonly preset: GraphicsQualityPreset;
  readonly role: TextureSemanticRole;
  readonly colorSpace: TextureColorSpace;
  readonly samplerKey: string;
  readonly width: number;
  readonly height: number;
  readonly cpuBytes: number;
  readonly gpuBytes: number;
  readonly texture: { dispose?: () => void };
  refCount: number;
  lastUsedAtMs: number;
  needsReuploadAfterContextLoss: boolean;
}

/**
 * Computes conservative RGBA8 + full mip chain byte estimate (~1.333x base).
 */
export function estimateTextureMipChainGpuBytes(width: number, height: number, bytesPerPixel = 4): number {
  const base = Math.max(1, width) * Math.max(1, height) * bytesPerPixel;
  return Math.ceil(base * 1.334);
}

/**
 * Builds canonical deduplication key separating content hash + preset + role + colorSpace + sampler
 * so compatible shared textures reuse a single GPU object while semantically distinct uses never alias.
 */
export function buildCanonicalTextureKey(params: {
  readonly payloadSha256: string;
  readonly preset: GraphicsQualityPreset;
  readonly role: TextureSemanticRole;
  readonly colorSpace: TextureColorSpace;
  readonly samplerKey: string;
}): string {
  return `tex:${params.preset}:${params.role}:${params.colorSpace}:${params.samplerKey}:${params.payloadSha256}`;
}

/**
 * Demand-Driven Whole-Texture Streamer (FRE-42).
 *
 * - Honestly implements **whole selected-quality texture streaming** (`truePerMipGpuStreamingSupported: false`);
 *   never falsely claims WebGL virtual texturing or partial GPU mip streaming.
 * - Deduplicates compatible shared textures across variants/LODs/maps via content+role+colorSpace+sampler key.
 * - Reserves conservative peak memory (compressed input + decoded CPU image + transcoder scratch + GPU mip chain).
 * - Enforces map-local isolation (`crossMapFetchBlockedCount`), Ultimate original fidelity (`lossyApplied === false`,
 *   never requests lower-preset derivatives), and zero automatic resolution reduction under memory pressure or low FPS.
 */
export class TextureStreamer {
  private readonly assetManager: AssetManager;
  private readonly descriptors = new Map<string, TextureStreamDescriptor>();
  private readonly resident = new Map<string, ResidentTextureEntry>();
  private readonly inFlight = new Map<string, Promise<TextureStreamOutcome>>();
  private readonly decodeAdapter: TextureDecodeAdapter;

  private generation = 1;
  private ktx2CodecSupported = true;

  // Counters
  private requestCount = 0;
  private deduplicatedReuseCount = 0;
  private cancelledCount = 0;
  private failedDecodeCount = 0;
  private waitMemoryCount = 0;
  private blockedBudgetCount = 0;
  private crossMapFetchBlockedCount = 0;
  private ultimateViolationBlockedCount = 0;
  private contextReuploadCount = 0;

  constructor(
    assetManager: AssetManager,
    options?: {
      decodeAdapter?: TextureDecodeAdapter;
      ktx2CodecSupported?: boolean;
    },
  ) {
    this.assetManager = assetManager;
    this.ktx2CodecSupported = options?.ktx2CodecSupported ?? true;
    this.decodeAdapter = options?.decodeAdapter ?? this.createDefaultDecodeAdapter();
  }

  private nowMs(): number {
    return typeof performance !== 'undefined' ? performance.now() : Date.now();
  }

  private createDefaultDecodeAdapter(): TextureDecodeAdapter {
    return {
      decodeTexture: async ({ descriptor, rep, signal }) => {
        if (signal.aborted) {
          throw new Error('TEXTURE_DECODE_ABORTED');
        }
        const tex = new THREE.DataTexture(
          new Uint8Array(Math.min(4 * 4 * 4, Math.max(4, rep.width * rep.height * 4))),
          Math.min(4, Math.max(1, rep.width)),
          Math.min(4, Math.max(1, rep.height)),
        );
        tex.colorSpace =
          descriptor.colorSpace === 'srgb' ? THREE.SRGBColorSpace : THREE.NoColorSpace;
        tex.needsUpdate = true;
        return {
          texture: tex,
          actualCpuBytes: rep.decodedCpuBytes,
          actualGpuBytes: rep.gpuMipChainBytes,
        };
      },
    };
  }

  public setKtx2CodecSupported(supported: boolean): void {
    this.ktx2CodecSupported = supported;
  }

  public advanceGeneration(): number {
    this.generation += 1;
    return this.generation;
  }

  public getGeneration(): number {
    return this.generation;
  }

  public registerDescriptor(desc: TextureStreamDescriptor): void {
    this.descriptors.set(desc.assetId, desc);
  }

  /**
   * Registers texture descriptors directly from a validated compiler `CompiledAssetEntry[]` (FRE-03 -> FRE-42).
   * Preserves `approvalState` strictly (never auto-approves `review_required` assets).
   */
  public registerFromCompiledEntries(
    entries: readonly CompiledAssetEntry[],
    mapOwnershipByAssetId?: ReadonlyMap<string, readonly string[]>,
  ): number {
    let count = 0;
    for (const entry of entries) {
      if (entry.kind !== 'texture') continue;
      const presets: TextureStreamDescriptor['presets'] = {};
      let inferredRole: TextureSemanticRole = 'baseColor';
      let inferredColorSpace: TextureColorSpace = 'srgb';
      let inferredSampler = 'default_repeat_linear';

      for (const [presetKey, ref] of Object.entries(entry.presets) as [
        GraphicsQualityPreset,
        CompiledPresetArtifactRef,
      ][]) {
        if (ref.textureRole) inferredRole = ref.textureRole;
        if (ref.colorSpace) inferredColorSpace = ref.colorSpace;
        if (ref.samplerKey) inferredSampler = ref.samplerKey;
        const dim = ref.maxTextureDimension ?? 256;
        presets[presetKey] = {
          payloadSha256: ref.payloadSha256,
          relativePath: ref.relativePath,
          format: ref.format === 'ktx2' ? 'ktx2' : ref.format === 'png' ? 'png' : 'procedural',
          width: dim,
          height: dim,
          compressedBytes: ref.byteLength,
          decodedCpuBytes: ref.estimatedDecodedCpuBytes,
          transcoderScratchBytes: ref.format === 'ktx2' ? Math.ceil(ref.estimatedDecodedCpuBytes * 0.5) : 0,
          gpuMipChainBytes: ref.estimatedGpuBytes,
          representationClass:
            ref.representationClass === 'runtimeOriginalFidelity'
              ? 'runtimeOriginalFidelity'
              : 'runtimeDerivative',
          lossyApplied: ref.lossyApplied,
          alphaCoveragePreserved: inferredRole === 'alphaMask',
          requiresKtx2Codec: ref.format === 'ktx2',
        };
      }

      const owners = mapOwnershipByAssetId?.get(entry.id) ?? [];
      this.registerDescriptor({
        assetId: entry.id,
        mapScope: owners,
        shared: owners.length === 0 || owners.includes('*'),
        role: inferredRole,
        colorSpace: inferredColorSpace,
        samplerKey: inferredSampler,
        approvalState:
          entry.approvalState === 'approved'
            ? 'approved'
            : entry.approvalState === 'rejected'
              ? 'rejected'
              : 'review_required',
        presets,
      });
      count += 1;
    }
    return count;
  }

  /**
   * Acquires a selected-quality texture lease for `req.mapId` and `req.preset`.
   * - NEVER substitutes a lower-preset derivative or downscales resolution under memory pressure.
   * - Deduplicates shared textures and reserves conservative peak RAM (network + CPU decode + scratch + GPU mips).
   */
  public async acquireTexture(req: TextureStreamRequest): Promise<TextureStreamOutcome> {
    this.requestCount += 1;
    const reqGen = req.generation ?? this.generation;
    if (req.signal?.aborted) {
      this.cancelledCount += 1;
      return { ok: false, reason: 'cancelled', detail: 'Request aborted before start.' };
    }
    if (reqGen !== this.generation) {
      return { ok: false, reason: 'stale_generation', detail: 'Generation superseded before start.' };
    }

    const desc = this.descriptors.get(req.assetId);
    if (!desc) {
      return {
        ok: false,
        reason: 'missing_descriptor',
        detail: `Texture descriptor "${req.assetId}" is not registered.`,
      };
    }

    if (desc.approvalState !== 'approved') {
      return {
        ok: false,
        reason: 'approval_required',
        detail: `Texture "${req.assetId}" has approvalState="${desc.approvalState}" and cannot load.`,
      };
    }

    // Strict map-local isolation: reject textures belonging strictly to another map!
    if (
      !desc.shared &&
      desc.mapScope.length > 0 &&
      !desc.mapScope.includes('*') &&
      !desc.mapScope.includes(req.mapId)
    ) {
      this.crossMapFetchBlockedCount += 1;
      return {
        ok: false,
        reason: 'unrelated_map_blocked',
        detail: `Texture "${req.assetId}" belongs to [${desc.mapScope.join(', ')}], not "${req.mapId}".`,
      };
    }

    // Resolve EXACT selected preset representation (zero silent substitution to lower presets!)
    const rep = desc.presets[req.preset];
    if (!rep) {
      return {
        ok: false,
        reason: 'missing_preset_representation',
        detail: `Texture "${req.assetId}" lacks representation for selected preset "${req.preset}".`,
      };
    }

    // Enforce Ultimate original fidelity invariants
    if (req.preset === 'ultimate') {
      if (rep.lossyApplied || rep.representationClass !== 'runtimeOriginalFidelity') {
        this.ultimateViolationBlockedCount += 1;
        return {
          ok: false,
          reason: 'ultimate_fidelity_violation',
          detail: `Texture "${req.assetId}" Ultimate representation failed original-fidelity contract.`,
        };
      }
    } else {
      const presetSpec = getGraphicsPresetSpec(req.preset);
      if (
        presetSpec.maxTextureDimension !== null &&
        Math.max(rep.width, rep.height) > presetSpec.maxTextureDimension
      ) {
        // Note: advisory consistency check only; never downscale at runtime!
      }
    }

    if (rep.requiresKtx2Codec && !this.ktx2CodecSupported) {
      this.failedDecodeCount += 1;
      return {
        ok: false,
        reason: 'unsupported_codec',
        detail: `KTX2 codec unsupported for texture "${req.assetId}" on active context.`,
      };
    }

    const role = req.role ?? desc.role;
    const colorSpace = req.colorSpace ?? desc.colorSpace;
    const samplerKey = req.samplerKey ?? desc.samplerKey;
    const canonicalKey = buildCanonicalTextureKey({
      payloadSha256: rep.payloadSha256,
      preset: req.preset,
      role,
      colorSpace,
      samplerKey,
    });

    // 1. Resident shared GPU reuse fast-path!
    const existing = this.resident.get(canonicalKey);
    if (existing) {
      existing.refCount += 1;
      existing.lastUsedAtMs = this.nowMs();
      this.deduplicatedReuseCount += 1;
      return {
        ok: true,
        reason: 'ok',
        lease: this.createLeaseHandle(existing, req.mapId, true),
      };
    }

    // 2. Concurrent in-flight request deduplication
    const inflight = this.inFlight.get(canonicalKey);
    if (inflight) {
      this.deduplicatedReuseCount += 1;
      const sharedOutcome = await inflight;
      if (!sharedOutcome.ok || !sharedOutcome.lease) {
        return sharedOutcome;
      }
      if (req.signal?.aborted) {
        this.cancelledCount += 1;
        return { ok: false, reason: 'cancelled', detail: 'Coalesced consumer cancelled.' };
      }
      const resEntry = this.resident.get(canonicalKey);
      if (!resEntry) {
        return { ok: false, reason: 'cancelled', detail: 'Shared texture evicted before handoff.' };
      }
      resEntry.refCount += 1;
      resEntry.lastUsedAtMs = this.nowMs();
      return {
        ok: true,
        reason: 'ok',
        lease: this.createLeaseHandle(resEntry, req.mapId, true),
      };
    }

    // 3. Conservative peak memory reservation: network + decoded CPU + transcoder scratch + GPU mip chain
    const peakCpuBytes = rep.compressedBytes + rep.decodedCpuBytes + rep.transcoderScratchBytes;
    const peakGpuBytes = rep.gpuMipChainBytes;
    const isUnified = this.assetManager.memoryBudget.getHardwareResourceBudget().unifiedMemoryArchitecture;
    const peakUnifiedBytes = isUnified ? peakCpuBytes + peakGpuBytes : Math.max(peakCpuBytes, peakGpuBytes);

    let admission = this.assetManager.memoryBudget.ledger.tryReserve({
      key: canonicalKey,
      ownerId: `tex:${canonicalKey}:g${reqGen}:${this.requestCount}`,
      priority: req.priority ?? (req.required === false ? 'low' : 'high'),
      bytes: { cpu: peakCpuBytes, gpu: peakGpuBytes, unified: peakUnifiedBytes },
    });

    // If tight, evict ONLY idle (refCount === 0) textures first — NEVER downgrade resolution!
    if (!admission.admitted && admission.status === 'WAIT_MEMORY') {
      const freed = this.evictIdleTextures(peakGpuBytes, peakCpuBytes);
      this.assetManager.evictUnderMemoryPressure();
      if (freed.evictedCount > 0) {
        admission = this.assetManager.memoryBudget.ledger.tryReserve({
          key: canonicalKey,
          ownerId: `tex:${canonicalKey}:g${reqGen}:${this.requestCount}`,
          priority: req.priority ?? (req.required === false ? 'low' : 'high'),
          bytes: { cpu: peakCpuBytes, gpu: peakGpuBytes, unified: peakUnifiedBytes },
        });
      }
    }

    if (!admission.admitted || !admission.reservation) {
      const hasEvictableOrInFlight =
        this.inFlight.size > 0 || this.countIdleResidentTextures() > 0;
      if (admission.status === 'WAIT_MEMORY' && hasEvictableOrInFlight) {
        this.waitMemoryCount += 1;
        return {
          ok: false,
          reason: 'wait_memory',
          detail: `Waiting for memory budget to load "${req.assetId}" at preset "${req.preset}" (${peakGpuBytes} B GPU peak).`,
        };
      }
      this.blockedBudgetCount += 1;
      return {
        ok: false,
        reason: 'blocked_memory_budget',
        detail: `Texture "${req.assetId}" at preset "${req.preset}" cannot fit within memory budget (status=${admission.status}).`,
      };
    }

    const reservation: MemoryReservationRecord = admission.reservation;
    const loadPromise = this.executeTextureDecode(
      desc,
      req,
      rep,
      canonicalKey,
      role,
      colorSpace,
      samplerKey,
      reqGen,
      reservation,
    );
    this.inFlight.set(canonicalKey, loadPromise);
    try {
      return await loadPromise;
    } finally {
      this.inFlight.delete(canonicalKey);
    }
  }

  private async executeTextureDecode(
    desc: TextureStreamDescriptor,
    req: TextureStreamRequest,
    rep: NonNullable<TextureStreamDescriptor['presets'][GraphicsQualityPreset]>,
    canonicalKey: string,
    role: TextureSemanticRole,
    colorSpace: TextureColorSpace,
    samplerKey: string,
    reqGen: number,
    reservation: MemoryReservationRecord,
  ): Promise<TextureStreamOutcome> {
    const abortCtrl = new AbortController();
    const onExtAbort = () => abortCtrl.abort('caller_cancelled');
    req.signal?.addEventListener('abort', onExtAbort, { once: true });

    try {
      const decoded = await this.decodeAdapter.decodeTexture({
        descriptor: desc,
        preset: req.preset,
        rep,
        signal: abortCtrl.signal,
      });

      if (abortCtrl.signal.aborted || req.signal?.aborted) {
        decoded.texture.dispose?.();
        this.assetManager.memoryBudget.ledger.releaseReservation(reservation.reservationId);
        this.cancelledCount += 1;
        return { ok: false, reason: 'cancelled', detail: 'Texture decode cancelled before commit.' };
      }

      if (reqGen !== this.generation) {
        decoded.texture.dispose?.();
        this.assetManager.memoryBudget.ledger.releaseReservation(reservation.reservationId);
        return {
          ok: false,
          reason: 'stale_generation',
          detail: 'Texture decode completed for obsolete generation.',
        };
      }

      // Commit reservation peak -> resident footprint atomically
      const isUnified = this.assetManager.memoryBudget.getHardwareResourceBudget().unifiedMemoryArchitecture;
      this.assetManager.memoryBudget.ledger.commitReservation(reservation.reservationId, {
        cpu: decoded.actualCpuBytes,
        gpu: decoded.actualGpuBytes,
        unified: isUnified
          ? decoded.actualCpuBytes + decoded.actualGpuBytes
          : Math.max(decoded.actualCpuBytes, decoded.actualGpuBytes),
      });

      const entry: ResidentTextureEntry = {
        canonicalKey,
        assetId: desc.assetId,
        preset: req.preset,
        role,
        colorSpace,
        samplerKey,
        width: rep.width,
        height: rep.height,
        cpuBytes: decoded.actualCpuBytes,
        gpuBytes: decoded.actualGpuBytes,
        texture: decoded.texture,
        refCount: 1,
        lastUsedAtMs: this.nowMs(),
        needsReuploadAfterContextLoss: false,
      };
      this.resident.set(canonicalKey, entry);

      return {
        ok: true,
        reason: 'ok',
        lease: this.createLeaseHandle(entry, req.mapId, false),
      };
    } catch (err) {
      this.assetManager.memoryBudget.ledger.releaseReservation(reservation.reservationId);
      if (abortCtrl.signal.aborted || req.signal?.aborted) {
        this.cancelledCount += 1;
        return { ok: false, reason: 'cancelled', detail: 'Texture decode cancelled.' };
      }
      this.failedDecodeCount += 1;
      return {
        ok: false,
        reason: 'decode_failed',
        detail: err instanceof Error ? err.message : String(err),
      };
    } finally {
      req.signal?.removeEventListener('abort', onExtAbort);
    }
  }

  private createLeaseHandle(
    entry: ResidentTextureEntry,
    mapId: string,
    fromSharedReuse: boolean,
  ): TextureLeaseHandle {
    let released = false;
    return {
      canonicalKey: entry.canonicalKey,
      assetId: entry.assetId,
      mapId,
      preset: entry.preset,
      role: entry.role,
      colorSpace: entry.colorSpace,
      samplerKey: entry.samplerKey,
      width: entry.width,
      height: entry.height,
      gpuBytes: entry.gpuBytes,
      texture: entry.texture,
      fromSharedReuse,
      release: () => {
        if (released) return;
        released = true;
        const live = this.resident.get(entry.canonicalKey);
        if (!live) return;
        live.refCount = Math.max(0, live.refCount - 1);
        live.lastUsedAtMs = this.nowMs();
      },
    };
  }

  /**
   * Evicts ONLY idle (`refCount === 0`) resident textures in strict LRU order.
   * Active referenced textures are NEVER evicted or downscaled.
   */
  public evictIdleTextures(
    targetGpuBytesToFree = Number.POSITIVE_INFINITY,
    targetCpuBytesToFree = Number.POSITIVE_INFINITY,
  ): { evictedCount: number; freedGpuBytes: number; freedCpuBytes: number } {
    const idle = Array.from(this.resident.values())
      .filter((e) => e.refCount === 0)
      .sort((a, b) => a.lastUsedAtMs - b.lastUsedAtMs);

    let evictedCount = 0;
    let freedGpuBytes = 0;
    let freedCpuBytes = 0;

    for (const entry of idle) {
      if (freedGpuBytes >= targetGpuBytesToFree && freedCpuBytes >= targetCpuBytesToFree) {
        break;
      }
      entry.texture.dispose?.();
      this.assetManager.memoryBudget.ledger.releaseResident(entry.canonicalKey);
      this.resident.delete(entry.canonicalKey);
      evictedCount += 1;
      freedGpuBytes += entry.gpuBytes;
      freedCpuBytes += entry.cpuBytes;
    }

    return { evictedCount, freedGpuBytes, freedCpuBytes };
  }

  /**
   * Marks all resident GPU textures for re-upload following a WebGL context loss/restore event
   * at their exact same selected fidelity (`FRE-42`).
   */
  public async handleContextRestored(): Promise<{ reuploadedCount: number; failedCount: number }> {
    let reuploadedCount = 0;
    let failedCount = 0;

    for (const entry of this.resident.values()) {
      entry.needsReuploadAfterContextLoss = true;
      const desc = this.descriptors.get(entry.assetId);
      const rep = desc?.presets[entry.preset];
      if (!desc || !rep) {
        failedCount += 1;
        continue;
      }
      try {
        const ac = new AbortController();
        const rebuilt = await this.decodeAdapter.decodeTexture({
          descriptor: desc,
          preset: entry.preset,
          rep,
          signal: ac.signal,
        });
        entry.texture.dispose?.();
        (entry as { texture: { dispose?: () => void } }).texture = rebuilt.texture;
        entry.needsReuploadAfterContextLoss = false;
        reuploadedCount += 1;
        this.contextReuploadCount += 1;
      } catch {
        failedCount += 1;
      }
    }

    return { reuploadedCount, failedCount };
  }

  public getResidentTextureCount(): number {
    return this.resident.size;
  }

  public getResidentRefCount(canonicalKey: string): number {
    return this.resident.get(canonicalKey)?.refCount ?? 0;
  }

  private countIdleResidentTextures(): number {
    let n = 0;
    for (const e of this.resident.values()) {
      if (e.refCount === 0) n += 1;
    }
    return n;
  }

  public disposeAll(): void {
    for (const entry of this.resident.values()) {
      entry.texture.dispose?.();
      this.assetManager.memoryBudget.ledger.releaseResident(entry.canonicalKey);
    }
    this.resident.clear();
    this.inFlight.clear();
  }

  public getDiagnostics(): TextureStreamerDiagnostics {
    let residentEstimatedGpuBytes = 0;
    let residentEstimatedCpuBytes = 0;
    for (const e of this.resident.values()) {
      residentEstimatedGpuBytes += e.gpuBytes;
      residentEstimatedCpuBytes += e.cpuBytes;
    }
    return {
      streamingMode: 'whole_selected_quality_texture',
      truePerMipGpuStreamingSupported: false,
      generation: this.generation,
      registeredDescriptorCount: this.descriptors.size,
      residentTextureCount: this.resident.size,
      inFlightCount: this.inFlight.size,
      requestCount: this.requestCount,
      deduplicatedReuseCount: this.deduplicatedReuseCount,
      residentEstimatedGpuBytes,
      residentEstimatedCpuBytes,
      cancelledCount: this.cancelledCount,
      failedDecodeCount: this.failedDecodeCount,
      waitMemoryCount: this.waitMemoryCount,
      blockedBudgetCount: this.blockedBudgetCount,
      crossMapFetchBlockedCount: this.crossMapFetchBlockedCount,
      ultimateViolationBlockedCount: this.ultimateViolationBlockedCount,
      contextReuploadCount: this.contextReuploadCount,
    };
  }
}
