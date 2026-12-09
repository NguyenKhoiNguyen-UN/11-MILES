import * as THREE from 'three';
import type { GraphicsQualityPreset } from '../rendering/graphicsPresets';
import type { HardwareCapabilityProbe, HardwareResourceProfileId } from '../runtime/qualityPolicy';
import type { AssetLoadPriority } from './loadingQueue';
import type { ResourceLifecycleStats } from './resourceLifecycle';

export type MemoryPressureLevel = 'normal' | 'elevated' | 'critical';

/**
 * Multi-domain memory ledger (FRE-07 & FRE-31).
 * `unified` tracks shared CPU+GPU pools (critical for integrated GPUs like Intel HD 620).
 */
export interface BytesLedger {
  readonly cpu: number;
  readonly gpu: number;
  readonly unified: number;
}

export const ZERO_BYTES_LEDGER: BytesLedger = Object.freeze({
  cpu: 0,
  gpu: 0,
  unified: 0,
});

export function isValidSafeBytes(value: number): boolean {
  return (
    typeof value === 'number' &&
    Number.isFinite(value) &&
    Number.isSafeInteger(value) &&
    value >= 0
  );
}

export function normalizeBytesLedger(input: {
  cpu: number;
  gpu: number;
  unified?: number;
}): BytesLedger | null {
  if (!Number.isFinite(input.cpu) || !Number.isFinite(input.gpu)) return null;
  if (input.cpu < 0 || input.gpu < 0) return null;
  const cpu = Math.round(input.cpu);
  const gpu = Math.round(input.gpu);
  const unifiedRaw = input.unified !== undefined ? input.unified : cpu + gpu;
  if (!Number.isFinite(unifiedRaw) || unifiedRaw < 0) return null;
  const unified = Math.round(unifiedRaw);
  if (!isValidSafeBytes(cpu) || !isValidSafeBytes(gpu) || !isValidSafeBytes(unified)) {
    return null;
  }
  return { cpu, gpu, unified };
}

export interface StagePeakMemoryInput {
  readonly compressedFetchBytes: number;
  readonly decodedCpuBytes: number;
  readonly transientUploadBytes?: number;
  readonly residentGpuBytes: number;
  readonly unifiedMemoryArchitecture?: boolean;
}

/**
 * Estimates peak CPU/GPU/Unified memory across fetch -> decode -> upload -> resident stages (FRE-07).
 */
export function estimateStagePeakBytes(input: StagePeakMemoryInput): BytesLedger | null {
  if (
    !Number.isFinite(input.compressedFetchBytes) ||
    !Number.isFinite(input.decodedCpuBytes) ||
    !Number.isFinite(input.residentGpuBytes) ||
    input.compressedFetchBytes < 0 ||
    input.decodedCpuBytes < 0 ||
    input.residentGpuBytes < 0
  ) {
    return null;
  }
  const transientUpload = Math.max(0, input.transientUploadBytes ?? Math.round(input.residentGpuBytes * 0.25));
  const peakCpu = Math.round(
    Math.max(
      input.compressedFetchBytes + input.decodedCpuBytes,
      input.decodedCpuBytes + transientUpload,
    ),
  );
  const peakGpu = Math.round(input.residentGpuBytes);
  const unified = input.unifiedMemoryArchitecture ? peakCpu + peakGpu : Math.max(peakCpu, peakGpu);
  return normalizeBytesLedger({ cpu: peakCpu, gpu: peakGpu, unified });
}

export interface HardwareResourceBudgetSpec {
  readonly hardwareProfile: HardwareResourceProfileId;
  readonly label: string;
  readonly limits: BytesLedger;
  readonly unifiedMemoryArchitecture: boolean;
  readonly softEvictionRatio: number;
  readonly criticalEvictionRatio: number;
  readonly maxIoConcurrency: number;
  readonly maxDecodeConcurrency: number;
  readonly maxUploadConcurrency: number;
  readonly maxLoadingQueueSize: number;
  readonly maxStreamingOpsPerFrame: number;
  readonly maxFrameStreamingBudgetMs: number;
  readonly maxLoadingScreenBudgetMs: number;
}

export interface HardwareAssetBudgetSpec {
  readonly preset: GraphicsQualityPreset;
  readonly targetProfileLabel: string;
  /** Conservative estimated GPU budget in bytes (shared RAM on Intel HD 620 integrated graphics for baseline). */
  readonly maxEstimatedGpuBytes: number;
  /** Conservative estimated CPU heap budget for asset buffers & metadata in bytes. */
  readonly maxEstimatedCpuBytes: number;
  readonly maxEstimatedUnifiedBytes: number;
  readonly softEvictionRatio: number;
  readonly criticalEvictionRatio: number;
  readonly maxLoadingConcurrency: number;
  readonly maxLoadingQueueSize: number;
  readonly maxStreamingOpsPerFrame: number;
  readonly maxFrameStreamingBudgetMs: number;
  readonly maxTextureDimension: number;
  readonly drawCallSoftTarget: number;
  readonly renderedTriangleSoftTarget: number;
}

const MB = 1024 * 1024;

/**
 * Hardware-profile-decoupled physical memory & concurrency budgets (Contract §2/§5, FRE-07, FRE-31).
 * Selecting Ultra or Ultimate visual quality NEVER increases these physical hardware budgets.
 */
export const HARDWARE_RESOURCE_BUDGETS: Record<HardwareResourceProfileId, HardwareResourceBudgetSpec> = {
  baseline_low: {
    hardwareProfile: 'baseline_low',
    label: 'i3-7020U / Intel HD 620 / 8 GB Shared RAM (Baseline)',
    limits: {
      cpu: 128 * MB,
      gpu: 160 * MB,
      unified: 224 * MB,
    },
    unifiedMemoryArchitecture: true,
    softEvictionRatio: 0.78,
    criticalEvictionRatio: 0.9,
    maxIoConcurrency: 2,
    maxDecodeConcurrency: 1,
    maxUploadConcurrency: 1,
    maxLoadingQueueSize: 48,
    maxStreamingOpsPerFrame: 2,
    maxFrameStreamingBudgetMs: 2.5,
    maxLoadingScreenBudgetMs: 8.0,
  },
  mid_tier: {
    hardwareProfile: 'mid_tier',
    label: 'Mid-Tier Laptop / Integrated or Entry Discrete GPU',
    limits: {
      cpu: 256 * MB,
      gpu: 320 * MB,
      unified: 480 * MB,
    },
    unifiedMemoryArchitecture: false,
    softEvictionRatio: 0.8,
    criticalEvictionRatio: 0.92,
    maxIoConcurrency: 3,
    maxDecodeConcurrency: 2,
    maxUploadConcurrency: 1,
    maxLoadingQueueSize: 64,
    maxStreamingOpsPerFrame: 3,
    maxFrameStreamingBudgetMs: 3.5,
    maxLoadingScreenBudgetMs: 8.0,
  },
  high_tier: {
    hardwareProfile: 'high_tier',
    label: 'Desktop / Dedicated GPU (High Hardware Headroom)',
    limits: {
      cpu: 512 * MB,
      gpu: 768 * MB,
      unified: 1024 * MB,
    },
    unifiedMemoryArchitecture: false,
    softEvictionRatio: 0.82,
    criticalEvictionRatio: 0.94,
    maxIoConcurrency: 4,
    maxDecodeConcurrency: 3,
    maxUploadConcurrency: 2,
    maxLoadingQueueSize: 96,
    maxStreamingOpsPerFrame: 4,
    maxFrameStreamingBudgetMs: 4.5,
    maxLoadingScreenBudgetMs: 8.0,
  },
};

/**
 * Six-preset visual tier reference table preserved for backwards compatibility with Phase 10.2.2-A.
 * Note: Live admission and reservation limits in `AssetMemoryBudgetManager` are driven by
 * `HARDWARE_RESOURCE_BUDGETS[hardwareProfile]`, NOT by visual quality preset!
 */
export const ASSET_MEMORY_BUDGETS: Record<GraphicsQualityPreset, HardwareAssetBudgetSpec> = {
  very_low: {
    preset: 'very_low',
    targetProfileLabel: 'Very Low Visual Tier (i3-7020U / Intel HD 620)',
    maxEstimatedGpuBytes: 128 * MB,
    maxEstimatedCpuBytes: 96 * MB,
    maxEstimatedUnifiedBytes: 192 * MB,
    softEvictionRatio: 0.78,
    criticalEvictionRatio: 0.9,
    maxLoadingConcurrency: 2,
    maxLoadingQueueSize: 32,
    maxStreamingOpsPerFrame: 2,
    maxFrameStreamingBudgetMs: 2.5,
    maxTextureDimension: 512,
    drawCallSoftTarget: 140,
    renderedTriangleSoftTarget: 320_000,
  },
  low: {
    preset: 'low',
    targetProfileLabel: 'i3-7020U / Intel HD 620 / 8 GB RAM (Baseline Low)',
    maxEstimatedGpuBytes: 160 * MB,
    maxEstimatedCpuBytes: 128 * MB,
    maxEstimatedUnifiedBytes: 224 * MB,
    softEvictionRatio: 0.78,
    criticalEvictionRatio: 0.9,
    maxLoadingConcurrency: 2,
    maxLoadingQueueSize: 32,
    maxStreamingOpsPerFrame: 2,
    maxFrameStreamingBudgetMs: 2.5,
    maxTextureDimension: 1024,
    drawCallSoftTarget: 180,
    renderedTriangleSoftTarget: 480_000,
  },
  medium: {
    preset: 'medium',
    targetProfileLabel: 'Default Boot Visual Tier (Medium Fixed Preset)',
    maxEstimatedGpuBytes: 320 * MB,
    maxEstimatedCpuBytes: 256 * MB,
    maxEstimatedUnifiedBytes: 480 * MB,
    softEvictionRatio: 0.8,
    criticalEvictionRatio: 0.92,
    maxLoadingConcurrency: 3,
    maxLoadingQueueSize: 48,
    maxStreamingOpsPerFrame: 3,
    maxFrameStreamingBudgetMs: 3.5,
    maxTextureDimension: 2048,
    drawCallSoftTarget: 260,
    renderedTriangleSoftTarget: 750_000,
  },
  high: {
    preset: 'high',
    targetProfileLabel: 'Desktop / Dedicated GPU (High Visual Fidelity)',
    maxEstimatedGpuBytes: 512 * MB,
    maxEstimatedCpuBytes: 384 * MB,
    maxEstimatedUnifiedBytes: 768 * MB,
    softEvictionRatio: 0.82,
    criticalEvictionRatio: 0.94,
    maxLoadingConcurrency: 4,
    maxLoadingQueueSize: 64,
    maxStreamingOpsPerFrame: 4,
    maxFrameStreamingBudgetMs: 4.5,
    maxTextureDimension: 2048,
    drawCallSoftTarget: 360,
    renderedTriangleSoftTarget: 1_100_000,
  },
  ultra: {
    preset: 'ultra',
    targetProfileLabel: 'High-End Dedicated GPU (Ultra Visual Fidelity)',
    maxEstimatedGpuBytes: 768 * MB,
    maxEstimatedCpuBytes: 512 * MB,
    maxEstimatedUnifiedBytes: 1024 * MB,
    softEvictionRatio: 0.82,
    criticalEvictionRatio: 0.94,
    maxLoadingConcurrency: 4,
    maxLoadingQueueSize: 96,
    maxStreamingOpsPerFrame: 4,
    maxFrameStreamingBudgetMs: 4.5,
    maxTextureDimension: 4096,
    drawCallSoftTarget: 480,
    renderedTriangleSoftTarget: 1_800_000,
  },
  ultimate: {
    preset: 'ultimate',
    targetProfileLabel: 'Original Approved Asset Fidelity (Ultimate Fixed Preset)',
    maxEstimatedGpuBytes: 768 * MB,
    maxEstimatedCpuBytes: 512 * MB,
    maxEstimatedUnifiedBytes: 1024 * MB,
    softEvictionRatio: 0.82,
    criticalEvictionRatio: 0.94,
    maxLoadingConcurrency: 4,
    maxLoadingQueueSize: 96,
    maxStreamingOpsPerFrame: 4,
    maxFrameStreamingBudgetMs: 4.5,
    maxTextureDimension: 8192,
    drawCallSoftTarget: 640,
    renderedTriangleSoftTarget: 4_000_000,
  },
};

export type StrictAdmissionStatus =
  | 'ADMITTED'
  | 'WAIT_MEMORY'
  | 'IMPOSSIBLE_SINGLE_ALLOCATION'
  | 'INCOMPATIBLE_GPU'
  | 'INVALID_ESTIMATE'
  | 'QUARANTINED_OVERRUN';

export interface ReservationRequest {
  readonly key: string;
  readonly bytes: { readonly cpu: number; readonly gpu: number; readonly unified?: number };
  readonly ownerId?: string;
  readonly priority?: AssetLoadPriority;
  readonly requiredMaxTextureSize?: number;
  readonly requiresWebGL2?: boolean;
}

export interface MemoryReservationRecord {
  readonly reservationId: string;
  readonly key: string;
  readonly ownerId: string;
  bytes: BytesLedger;
  readonly createdAtMs: number;
  state: 'reserved' | 'committed' | 'released';
}

export interface ReservationAttemptResult {
  readonly status: StrictAdmissionStatus;
  readonly admitted: boolean;
  readonly reservation: MemoryReservationRecord | null;
  readonly shortfall: BytesLedger;
  readonly projectedUtilizationRatio: number;
  readonly reason: string;
}

export interface CommitReservationResult {
  readonly committed: boolean;
  readonly overrunDetected: boolean;
  readonly quarantinedKey: string | null;
  readonly residentBytes: BytesLedger;
  readonly reason: string;
}

export interface MemoryLedgerSnapshot {
  readonly limits: BytesLedger;
  readonly resident: BytesLedger;
  readonly reserved: BytesLedger;
  readonly totalCommitted: BytesLedger;
  readonly available: BytesLedger;
  readonly utilizationRatio: number;
  readonly cpuUtilizationRatio: number;
  readonly gpuUtilizationRatio: number;
  readonly unifiedUtilizationRatio: number;
  readonly activeReservationCount: number;
  readonly activeResidentCount: number;
  readonly quarantinedKeys: readonly string[];
  readonly totalReservationsGranted: number;
  readonly totalReservationsDeniedWait: number;
  readonly totalReservationsImpossible: number;
  readonly totalOverrunsDetected: number;
  readonly peakUtilizationRatio: number;
}

interface ResidentAllocationEntry {
  readonly key: string;
  readonly backingAllocationId: string | null;
  readonly bytes: BytesLedger;
  readonly accountedInLedger: boolean;
}

/**
 * Atomic Memory Reservation & Admission Control Ledger (FRE-07 & FRE-31).
 *
 * Enforces strict byte conservation:
 * - `resident + reserved <= limits` for all admitted allocations (CPU, GPU, and Unified).
 * - Atomic `tryReserve`, `growReservation`, `commitReservation`, `releaseReservation`, and `releaseResident`.
 * - Shared `backingAllocationId` aliases are counted once so unified/GPU accounting never double-counts.
 * - Allows fitting small jobs even at 95–99% utilization and guarantees already-reserved jobs can commit.
 * - Quarantines keys whose actual resident allocation drastically overruns their reservation.
 */
export class MemoryReservationLedger {
  private limits: BytesLedger;
  private resident: { cpu: number; gpu: number; unified: number } = { cpu: 0, gpu: 0, unified: 0 };
  private reserved: { cpu: number; gpu: number; unified: number } = { cpu: 0, gpu: 0, unified: 0 };

  private readonly activeReservations = new Map<string, MemoryReservationRecord>();
  private readonly residentEntries = new Map<string, ResidentAllocationEntry>();
  private readonly backingRefCounts = new Map<string, { count: number; bytes: BytesLedger }>();
  private readonly quarantinedKeys = new Map<string, string>();

  private readonly nowMs: () => number;
  private gpuCapabilities: HardwareCapabilityProbe | null;
  private reservationSeq = 1;
  private totalReservationsGranted = 0;
  private totalReservationsDeniedWait = 0;
  private totalReservationsImpossible = 0;
  private totalOverrunsDetected = 0;
  private peakUtilizationRatio = 0;

  constructor(options: {
    limits: BytesLedger;
    gpuCapabilities?: HardwareCapabilityProbe | null;
    nowMs?: () => number;
  }) {
    const normalized = normalizeBytesLedger(options.limits);
    if (!normalized) {
      throw new Error('MemoryReservationLedger requires valid non-negative integer limits.');
    }
    this.limits = normalized;
    this.gpuCapabilities = options.gpuCapabilities ?? null;
    this.nowMs =
      options.nowMs ??
      (() => (typeof performance !== 'undefined' ? performance.now() : Date.now()));
  }

  public setLimits(limits: BytesLedger): void {
    const normalized = normalizeBytesLedger(limits);
    if (!normalized) return;
    this.limits = normalized;
    this.updatePeakUtilization();
  }

  public setGpuCapabilities(capabilities: HardwareCapabilityProbe | null): void {
    this.gpuCapabilities = capabilities;
  }

  public getLimits(): BytesLedger {
    return { ...this.limits };
  }

  public isQuarantined(key: string): boolean {
    return this.quarantinedKeys.has(key);
  }

  public clearQuarantine(key: string): void {
    this.quarantinedKeys.delete(key);
  }

  public getUtilizationRatios(): {
    cpu: number;
    gpu: number;
    unified: number;
    peak: number;
  } {
    const cpu = this.limits.cpu > 0 ? (this.resident.cpu + this.reserved.cpu) / this.limits.cpu : 0;
    const gpu = this.limits.gpu > 0 ? (this.resident.gpu + this.reserved.gpu) / this.limits.gpu : 0;
    const unified =
      this.limits.unified > 0
        ? (this.resident.unified + this.reserved.unified) / this.limits.unified
        : 0;
    return {
      cpu,
      gpu,
      unified,
      peak: Math.max(cpu, gpu, unified),
    };
  }

  private updatePeakUtilization(): void {
    const ratios = this.getUtilizationRatios();
    if (ratios.peak > this.peakUtilizationRatio) {
      this.peakUtilizationRatio = ratios.peak;
    }
  }

  /**
   * Evaluates admission and atomically reserves CPU/GPU/Unified bytes if admitted (FRE-07 + FRE-31).
   */
  public tryReserve(request: ReservationRequest): ReservationAttemptResult {
    const normalized = normalizeBytesLedger(request.bytes);
    if (!normalized) {
      return {
        status: 'INVALID_ESTIMATE',
        admitted: false,
        reservation: null,
        shortfall: ZERO_BYTES_LEDGER,
        projectedUtilizationRatio: this.getUtilizationRatios().peak,
        reason: `Invalid memory estimate for "${request.key}".`,
      };
    }

    if (this.quarantinedKeys.has(request.key)) {
      return {
        status: 'QUARANTINED_OVERRUN',
        admitted: false,
        reservation: null,
        shortfall: ZERO_BYTES_LEDGER,
        projectedUtilizationRatio: this.getUtilizationRatios().peak,
        reason: `Asset "${request.key}" is quarantined due to previous memory overrun: ${this.quarantinedKeys.get(request.key)}`,
      };
    }

    // Explicit GPU capability check (never silently downgrade; report incompatibility clearly)
    if (this.gpuCapabilities) {
      if (request.requiresWebGL2 && !this.gpuCapabilities.isWebGL2) {
        return {
          status: 'INCOMPATIBLE_GPU',
          admitted: false,
          reservation: null,
          shortfall: ZERO_BYTES_LEDGER,
          projectedUtilizationRatio: this.getUtilizationRatios().peak,
          reason: `Asset "${request.key}" requires WebGL2, which is unavailable on this GPU.`,
        };
      }
      if (
        request.requiredMaxTextureSize !== undefined &&
        this.gpuCapabilities.maxTextureSize !== null &&
        request.requiredMaxTextureSize > this.gpuCapabilities.maxTextureSize
      ) {
        return {
          status: 'INCOMPATIBLE_GPU',
          admitted: false,
          reservation: null,
          shortfall: ZERO_BYTES_LEDGER,
          projectedUtilizationRatio: this.getUtilizationRatios().peak,
          reason: `Asset "${request.key}" requires texture size ${request.requiredMaxTextureSize}px, exceeding GPU MAX_TEXTURE_SIZE (${this.gpuCapabilities.maxTextureSize}px).`,
        };
      }
    }

    // Single allocation impossible even on empty ledger
    if (
      normalized.cpu > this.limits.cpu ||
      normalized.gpu > this.limits.gpu ||
      normalized.unified > this.limits.unified
    ) {
      this.totalReservationsImpossible += 1;
      return {
        status: 'IMPOSSIBLE_SINGLE_ALLOCATION',
        admitted: false,
        reservation: null,
        shortfall: {
          cpu: Math.max(0, normalized.cpu - this.limits.cpu),
          gpu: Math.max(0, normalized.gpu - this.limits.gpu),
          unified: Math.max(0, normalized.unified - this.limits.unified),
        },
        projectedUtilizationRatio: Math.max(
          this.limits.cpu > 0 ? normalized.cpu / this.limits.cpu : 0,
          this.limits.gpu > 0 ? normalized.gpu / this.limits.gpu : 0,
          this.limits.unified > 0 ? normalized.unified / this.limits.unified : 0,
        ),
        reason: `Single allocation for "${request.key}" exceeds total hardware memory limits.`,
      };
    }

    const projectedCpu = this.resident.cpu + this.reserved.cpu + normalized.cpu;
    const projectedGpu = this.resident.gpu + this.reserved.gpu + normalized.gpu;
    const projectedUnified = this.resident.unified + this.reserved.unified + normalized.unified;

    const projectedPeak = Math.max(
      this.limits.cpu > 0 ? projectedCpu / this.limits.cpu : 0,
      this.limits.gpu > 0 ? projectedGpu / this.limits.gpu : 0,
      this.limits.unified > 0 ? projectedUnified / this.limits.unified : 0,
    );

    if (
      projectedCpu > this.limits.cpu ||
      projectedGpu > this.limits.gpu ||
      projectedUnified > this.limits.unified
    ) {
      this.totalReservationsDeniedWait += 1;
      return {
        status: 'WAIT_MEMORY',
        admitted: false,
        reservation: null,
        shortfall: {
          cpu: Math.max(0, projectedCpu - this.limits.cpu),
          gpu: Math.max(0, projectedGpu - this.limits.gpu),
          unified: Math.max(0, projectedUnified - this.limits.unified),
        },
        projectedUtilizationRatio: projectedPeak,
        reason: `Insufficient available memory for "${request.key}"; wait for eviction or in-flight completion.`,
      };
    }

    // Atomic reservation commit
    this.reserved.cpu += normalized.cpu;
    this.reserved.gpu += normalized.gpu;
    this.reserved.unified += normalized.unified;

    const record: MemoryReservationRecord = {
      reservationId: `res_${this.reservationSeq++}`,
      key: request.key,
      ownerId: request.ownerId ?? 'runtime',
      bytes: normalized,
      createdAtMs: this.nowMs(),
      state: 'reserved',
    };
    this.activeReservations.set(record.reservationId, record);
    this.totalReservationsGranted += 1;
    this.updatePeakUtilization();

    return {
      status: 'ADMITTED',
      admitted: true,
      reservation: record,
      shortfall: ZERO_BYTES_LEDGER,
      projectedUtilizationRatio: projectedPeak,
      reason: 'Memory reservation admitted.',
    };
  }

  /**
   * Atomically grows an existing reservation (e.g., when decode stage expands beyond fetch).
   */
  public growReservation(
    reservationId: string,
    delta: { readonly cpu: number; readonly gpu: number; readonly unified?: number },
  ): { ok: boolean; status: StrictAdmissionStatus; reason: string } {
    const rec = this.activeReservations.get(reservationId);
    if (!rec || rec.state !== 'reserved') {
      return { ok: false, status: 'INVALID_ESTIMATE', reason: `Reservation "${reservationId}" is not active.` };
    }
    const normalizedDelta = normalizeBytesLedger(delta);
    if (!normalizedDelta) {
      return { ok: false, status: 'INVALID_ESTIMATE', reason: 'Invalid reservation growth delta.' };
    }

    const projectedCpu = this.resident.cpu + this.reserved.cpu + normalizedDelta.cpu;
    const projectedGpu = this.resident.gpu + this.reserved.gpu + normalizedDelta.gpu;
    const projectedUnified = this.resident.unified + this.reserved.unified + normalizedDelta.unified;

    if (
      projectedCpu > this.limits.cpu ||
      projectedGpu > this.limits.gpu ||
      projectedUnified > this.limits.unified
    ) {
      return {
        ok: false,
        status: 'WAIT_MEMORY',
        reason: `Cannot grow reservation "${reservationId}" within active hardware limits.`,
      };
    }

    this.reserved.cpu += normalizedDelta.cpu;
    this.reserved.gpu += normalizedDelta.gpu;
    this.reserved.unified += normalizedDelta.unified;
    rec.bytes = {
      cpu: rec.bytes.cpu + normalizedDelta.cpu,
      gpu: rec.bytes.gpu + normalizedDelta.gpu,
      unified: rec.bytes.unified + normalizedDelta.unified,
    };
    this.updatePeakUtilization();

    return { ok: true, status: 'ADMITTED', reason: 'Reservation expanded atomically.' };
  }

  /**
   * Transitions an active reservation into resident memory accounting (FRE-31).
   * Guaranteed to succeed even when total utilization is at 100% because the bytes were
   * already reserved upfront. Detects severe overruns and quarantines offending keys.
   */
  public commitReservation(
    reservationId: string,
    actualResident?: { readonly cpu: number; readonly gpu: number; readonly unified?: number },
    options?: {
      backingAllocationId?: string | null;
      overrunToleranceRatio?: number;
      overrunGraceBytes?: number;
    },
  ): CommitReservationResult {
    const rec = this.activeReservations.get(reservationId);
    if (!rec || rec.state !== 'reserved') {
      return {
        committed: false,
        overrunDetected: false,
        quarantinedKey: null,
        residentBytes: ZERO_BYTES_LEDGER,
        reason: `Reservation "${reservationId}" is not active.`,
      };
    }

    const actual = actualResident ? normalizeBytesLedger(actualResident) : rec.bytes;
    if (!actual) {
      this.releaseReservation(reservationId);
      return {
        committed: false,
        overrunDetected: false,
        quarantinedKey: null,
        residentBytes: ZERO_BYTES_LEDGER,
        reason: `Invalid actual resident byte count for reservation "${reservationId}".`,
      };
    }

    // Release reserved bytes first (exact subtraction of what was reserved)
    this.reserved.cpu = Math.max(0, this.reserved.cpu - rec.bytes.cpu);
    this.reserved.gpu = Math.max(0, this.reserved.gpu - rec.bytes.gpu);
    this.reserved.unified = Math.max(0, this.reserved.unified - rec.bytes.unified);
    rec.state = 'committed';
    this.activeReservations.delete(reservationId);

    const tolerance = Math.max(1.0, options?.overrunToleranceRatio ?? 1.25);
    const grace = Math.max(0, options?.overrunGraceBytes ?? 256 * 1024);
    const overrun =
      actual.cpu > Math.max(rec.bytes.cpu * tolerance, rec.bytes.cpu + grace) ||
      actual.gpu > Math.max(rec.bytes.gpu * tolerance, rec.bytes.gpu + grace) ||
      actual.unified > Math.max(rec.bytes.unified * tolerance, rec.bytes.unified + grace);

    if (overrun) {
      this.totalOverrunsDetected += 1;
      const reason = `Actual allocation (${actual.cpu}B CPU / ${actual.gpu}B GPU) overran reservation (${rec.bytes.cpu}B CPU / ${rec.bytes.gpu}B GPU).`;
      this.quarantinedKeys.set(rec.key, reason);
    }

    // Account resident bytes (with backingAllocationId deduplication so shared buffers count once)
    this.recordResidentEntry(rec.key, actual, options?.backingAllocationId ?? null);
    this.updatePeakUtilization();

    return {
      committed: true,
      overrunDetected: overrun,
      quarantinedKey: overrun ? rec.key : null,
      residentBytes: actual,
      reason: overrun ? 'Committed with overrun quarantine flagged.' : 'Reservation committed to resident ledger.',
    };
  }

  /**
   * Directly registers already-resident bytes (e.g., pre-existing protected resources) with
   * optional shared `backingAllocationId` deduplication.
   */
  public recordResidentEntry(
    key: string,
    bytesInput: { readonly cpu: number; readonly gpu: number; readonly unified?: number },
    backingAllocationId: string | null = null,
  ): boolean {
    const bytes = normalizeBytesLedger(bytesInput);
    if (!bytes) return false;

    if (this.residentEntries.has(key)) {
      this.releaseResident(key);
    }

    let accountedInLedger = true;
    if (backingAllocationId) {
      const existingBacking = this.backingRefCounts.get(backingAllocationId);
      if (existingBacking) {
        existingBacking.count += 1;
        accountedInLedger = false;
      } else {
        this.backingRefCounts.set(backingAllocationId, { count: 1, bytes });
      }
    }

    if (accountedInLedger) {
      this.resident.cpu += bytes.cpu;
      this.resident.gpu += bytes.gpu;
      this.resident.unified += bytes.unified;
    }

    this.residentEntries.set(key, {
      key,
      backingAllocationId,
      bytes,
      accountedInLedger,
    });
    this.updatePeakUtilization();
    return true;
  }

  /**
   * Idempotently releases an uncommitted reservation (safe on cancel, error, or double-release).
   */
  public releaseReservation(reservationId: string): boolean {
    const rec = this.activeReservations.get(reservationId);
    if (!rec || rec.state !== 'reserved') return false;

    this.reserved.cpu = Math.max(0, this.reserved.cpu - rec.bytes.cpu);
    this.reserved.gpu = Math.max(0, this.reserved.gpu - rec.bytes.gpu);
    this.reserved.unified = Math.max(0, this.reserved.unified - rec.bytes.unified);
    rec.state = 'released';
    this.activeReservations.delete(reservationId);
    return true;
  }

  /**
   * Idempotently releases a resident entry (respecting shared backing alias counts).
   */
  public releaseResident(key: string): boolean {
    const entry = this.residentEntries.get(key);
    if (!entry) return false;
    this.residentEntries.delete(key);

    if (entry.backingAllocationId) {
      const backing = this.backingRefCounts.get(entry.backingAllocationId);
      if (backing) {
        backing.count -= 1;
        if (backing.count <= 0) {
          this.backingRefCounts.delete(entry.backingAllocationId);
          this.resident.cpu = Math.max(0, this.resident.cpu - backing.bytes.cpu);
          this.resident.gpu = Math.max(0, this.resident.gpu - backing.bytes.gpu);
          this.resident.unified = Math.max(0, this.resident.unified - backing.bytes.unified);
        }
      }
      return true;
    }

    if (entry.accountedInLedger) {
      this.resident.cpu = Math.max(0, this.resident.cpu - entry.bytes.cpu);
      this.resident.gpu = Math.max(0, this.resident.gpu - entry.bytes.gpu);
      this.resident.unified = Math.max(0, this.resident.unified - entry.bytes.unified);
    }
    return true;
  }

  /**
   * Exact byte-conservation audit (FRE-31): verifies that running totals equal the exact sum
   * of active reservations and unique resident backing allocations, with zero negatives.
   */
  public verifyConservation(): { valid: boolean; issues: readonly string[] } {
    const issues: string[] = [];

    let sumResCpu = 0;
    let sumResGpu = 0;
    let sumResUni = 0;
    for (const r of this.activeReservations.values()) {
      sumResCpu += r.bytes.cpu;
      sumResGpu += r.bytes.gpu;
      sumResUni += r.bytes.unified;
    }

    let sumLiveCpu = 0;
    let sumLiveGpu = 0;
    let sumLiveUni = 0;
    const seenBackings = new Set<string>();
    for (const e of this.residentEntries.values()) {
      if (e.backingAllocationId) {
        if (seenBackings.has(e.backingAllocationId)) continue;
        seenBackings.add(e.backingAllocationId);
        const backing = this.backingRefCounts.get(e.backingAllocationId);
        if (backing) {
          sumLiveCpu += backing.bytes.cpu;
          sumLiveGpu += backing.bytes.gpu;
          sumLiveUni += backing.bytes.unified;
        }
      } else {
        sumLiveCpu += e.bytes.cpu;
        sumLiveGpu += e.bytes.gpu;
        sumLiveUni += e.bytes.unified;
      }
    }

    if (this.reserved.cpu !== sumResCpu || this.reserved.gpu !== sumResGpu || this.reserved.unified !== sumResUni) {
      issues.push(
        `Reserved drift: ledger=(${this.reserved.cpu},${this.reserved.gpu},${this.reserved.unified}) vs sum=(${sumResCpu},${sumResGpu},${sumResUni}).`,
      );
    }
    if (this.resident.cpu !== sumLiveCpu || this.resident.gpu !== sumLiveGpu || this.resident.unified !== sumLiveUni) {
      issues.push(
        `Resident drift: ledger=(${this.resident.cpu},${this.resident.gpu},${this.resident.unified}) vs sum=(${sumLiveCpu},${sumLiveGpu},${sumLiveUni}).`,
      );
    }
    if (this.resident.cpu < 0 || this.resident.gpu < 0 || this.resident.unified < 0) {
      issues.push('Negative resident bytes detected.');
    }
    if (this.reserved.cpu < 0 || this.reserved.gpu < 0 || this.reserved.unified < 0) {
      issues.push('Negative reserved bytes detected.');
    }

    return { valid: issues.length === 0, issues };
  }

  public getSnapshot(): MemoryLedgerSnapshot {
    const ratios = this.getUtilizationRatios();
    const totalCpu = this.resident.cpu + this.reserved.cpu;
    const totalGpu = this.resident.gpu + this.reserved.gpu;
    const totalUnified = this.resident.unified + this.reserved.unified;

    return {
      limits: { ...this.limits },
      resident: { ...this.resident },
      reserved: { ...this.reserved },
      totalCommitted: { cpu: totalCpu, gpu: totalGpu, unified: totalUnified },
      available: {
        cpu: Math.max(0, this.limits.cpu - totalCpu),
        gpu: Math.max(0, this.limits.gpu - totalGpu),
        unified: Math.max(0, this.limits.unified - totalUnified),
      },
      utilizationRatio: Number(ratios.peak.toFixed(4)),
      cpuUtilizationRatio: Number(ratios.cpu.toFixed(4)),
      gpuUtilizationRatio: Number(ratios.gpu.toFixed(4)),
      unifiedUtilizationRatio: Number(ratios.unified.toFixed(4)),
      activeReservationCount: this.activeReservations.size,
      activeResidentCount: this.residentEntries.size,
      quarantinedKeys: Array.from(this.quarantinedKeys.keys()).sort(),
      totalReservationsGranted: this.totalReservationsGranted,
      totalReservationsDeniedWait: this.totalReservationsDeniedWait,
      totalReservationsImpossible: this.totalReservationsImpossible,
      totalOverrunsDetected: this.totalOverrunsDetected,
      peakUtilizationRatio: Number(this.peakUtilizationRatio.toFixed(4)),
    };
  }

  public getActiveReservations(): readonly MemoryReservationRecord[] {
    return Array.from(this.activeReservations.values()).map((r) => ({
      ...r,
      bytes: { ...r.bytes },
    }));
  }

  public getResidentEntries(): ReadonlyArray<{
    readonly key: string;
    readonly backingAllocationId: string | null;
    readonly bytes: BytesLedger;
    readonly accountedInLedger: boolean;
  }> {
    return Array.from(this.residentEntries.values()).map((e) => ({
      key: e.key,
      backingAllocationId: e.backingAllocationId,
      bytes: { ...e.bytes },
      accountedInLedger: e.accountedInLedger,
    }));
  }

  /**
   * FRE-26: Releases invalidated GPU resident accounting when a WebGL context is lost,
   * while preserving valid CPU resident bytes so restoration never double-counts dead GPU memory
   * and exact byte conservation (`verifyConservation()`) remains valid.
   */
  public invalidateGpuResidentForContextLoss(): {
    readonly invalidatedKeys: readonly string[];
    readonly releasedGpuBytes: number;
    readonly releasedUnifiedBytes: number;
    readonly preservedCpuBytes: number;
  } {
    const invalidatedKeys: string[] = [];
    const prevGpu = this.resident.gpu;
    const prevUnified = this.resident.unified;

    const entriesSnapshot = Array.from(this.residentEntries.values());
    for (const entry of entriesSnapshot) {
      if (entry.bytes.gpu <= 0) continue;
      invalidatedKeys.push(entry.key);
      // Release old resident entry completely (respecting shared backing aliases)
      this.releaseResident(entry.key);
      // Re-record CPU-only portion if the CPU-side payload/cache remains valid
      if (entry.bytes.cpu > 0) {
        this.recordResidentEntry(
          entry.key,
          { cpu: entry.bytes.cpu, gpu: 0, unified: entry.bytes.cpu },
          entry.backingAllocationId ? `${entry.backingAllocationId}:cpu` : null,
        );
      }
    }

    return {
      invalidatedKeys,
      releasedGpuBytes: Math.max(0, prevGpu - this.resident.gpu),
      releasedUnifiedBytes: Math.max(0, prevUnified - this.resident.unified),
      preservedCpuBytes: this.resident.cpu,
    };
  }

  public reset(): void {
    this.activeReservations.clear();
    this.residentEntries.clear();
    this.backingRefCounts.clear();
    this.quarantinedKeys.clear();
    this.resident = { cpu: 0, gpu: 0, unified: 0 };
    this.reserved = { cpu: 0, gpu: 0, unified: 0 };
  }
}

export interface EstimatedAssetMemoryReport {
  readonly source: 'estimated_descriptor_and_buffer_accounting';
  readonly cpuBytes: number;
  readonly gpuBytes: number;
  readonly geometryGpuBytes: number;
  readonly textureGpuBytes: number;
  readonly audioCpuBytes: number;
  readonly gpuBudgetBytes: number;
  readonly cpuBudgetBytes: number;
  readonly gpuUtilizationRatio: number;
  readonly cpuUtilizationRatio: number;
  readonly pressure: MemoryPressureLevel;
}

export interface MeasuredRuntimeMemoryReport {
  /** Direct Three.js renderer.info.memory.geometries (null when renderer unavailable, e.g., headless tests). */
  readonly webglGeometries: number | null;
  /** Direct Three.js renderer.info.memory.textures (null when renderer unavailable). */
  readonly webglTextures: number | null;
  /** Direct Three.js renderer.info.render.calls (null when renderer unavailable). */
  readonly drawCalls: number | null;
  /** Direct Three.js renderer.info.render.triangles (null when renderer unavailable). */
  readonly renderedTriangles: number | null;
  /** Chromium-only performance.memory.usedJSHeapSize in bytes (null when unsupported by browser). */
  readonly jsHeapUsedBytes: number | null;
  /** Chromium-only performance.memory.jsHeapSizeLimit in bytes (null when unsupported). */
  readonly jsHeapLimitBytes: number | null;
  readonly jsHeapMeasurementStatus: 'measured_chromium_performance_memory' | 'unavailable_in_runtime';
  readonly gpuVramMeasurementStatus: 'not_exposed_by_webgl_api_use_estimated_and_object_counts';
}

export interface AssetMemoryTelemetrySnapshot {
  readonly preset: GraphicsQualityPreset;
  readonly hardwareProfile: HardwareResourceProfileId;
  readonly budget: HardwareAssetBudgetSpec;
  readonly hardwareBudget: HardwareResourceBudgetSpec;
  readonly ledger: MemoryLedgerSnapshot;
  readonly estimated: EstimatedAssetMemoryReport;
  readonly measured: MeasuredRuntimeMemoryReport;
}

export interface MemoryAdmissionDecision {
  readonly allowed: boolean;
  readonly status: StrictAdmissionStatus;
  readonly shouldEvictFirst: boolean;
  readonly targetGpuBytesToEvict: number;
  readonly targetCpuBytesToEvict: number;
  readonly resultingPressure: MemoryPressureLevel;
  readonly reason: string;
}

export function estimateGeometryGpuBytes(geo: THREE.BufferGeometry): number {
  let bytes = 0;
  for (const attr of Object.values(geo.attributes)) {
    if (attr && 'array' in attr && attr.array && typeof attr.array.byteLength === 'number') {
      bytes += attr.array.byteLength;
    }
  }
  if (geo.index?.array && typeof geo.index.array.byteLength === 'number') {
    bytes += geo.index.array.byteLength;
  }
  return bytes;
}

export function estimateTextureGpuBytes(tex: THREE.Texture): number {
  const img = tex.image as { width?: number; height?: number } | undefined;
  const w = img?.width ?? 256;
  const h = img?.height ?? 256;
  const mipFactor = tex.generateMipmaps ? 1.333 : 1.0;
  return Math.round(w * h * 4 * mipFactor);
}

export function estimateObject3DGpuBytes(root: THREE.Object3D): {
  geometryBytes: number;
  textureBytes: number;
  totalGpuBytes: number;
} {
  const seenGeos = new Set<THREE.BufferGeometry>();
  const seenTex = new Set<THREE.Texture>();
  let geometryBytes = 0;
  let textureBytes = 0;

  root.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      if (obj.geometry && !seenGeos.has(obj.geometry)) {
        seenGeos.add(obj.geometry);
        geometryBytes += estimateGeometryGpuBytes(obj.geometry);
      }
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of mats) {
        if (!m) continue;
        const std = m as THREE.MeshStandardMaterial;
        for (const t of [
          std.map,
          std.normalMap,
          std.roughnessMap,
          std.metalnessMap,
          std.emissiveMap,
          std.aoMap,
          std.alphaMap,
          std.bumpMap,
        ]) {
          if (t && !seenTex.has(t)) {
            seenTex.add(t);
            textureBytes += estimateTextureGpuBytes(t);
          }
        }
      }
    }
  });

  return {
    geometryBytes,
    textureBytes,
    totalGpuBytes: geometryBytes + textureBytes,
  };
}

export interface RendererInfoLike {
  readonly memory: {
    readonly geometries: number;
    readonly textures: number;
  };
  readonly render: {
    readonly calls: number;
    readonly triangles: number;
  };
}

interface PerformanceMemoryLike {
  readonly usedJSHeapSize: number;
  readonly jsHeapSizeLimit: number;
}

function hardwareProfileFromLegacyPreset(preset: GraphicsQualityPreset): HardwareResourceProfileId {
  if (preset === 'very_low' || preset === 'low') return 'baseline_low';
  if (preset === 'medium') return 'mid_tier';
  return 'high_tier';
}

/**
 * Configurable CPU/GPU/Unified Asset Memory Budget, Reservation Ledger & Telemetry Manager
 * (Phase 10.2.2-A + A2 FRE-07 & FRE-31).
 *
 * - Decouples physical hardware memory budgets (`HardwareResourceProfileId`) from visual quality presets:
 *   once bound to a detected hardware profile (`decoupleHardwareBudget = true`), switching the visual
 *   preset to `ultra` or `ultimate` NEVER inflates physical RAM/VRAM caps!
 * - Always keeps estimated accounting strictly separated from measured runtime counters.
 */
export class AssetMemoryBudgetManager {
  private preset: GraphicsQualityPreset;
  private hardwareProfile: HardwareResourceProfileId;
  private readonly decoupleFromVisualPreset: boolean;
  private customBudgetOverride: Partial<HardwareAssetBudgetSpec> | null = null;
  public readonly ledger: MemoryReservationLedger;

  constructor(
    preset: GraphicsQualityPreset = 'medium',
    override?: Partial<HardwareAssetBudgetSpec>,
    options?: {
      hardwareProfile?: HardwareResourceProfileId;
      decoupleFromVisualPreset?: boolean;
      gpuCapabilities?: HardwareCapabilityProbe | null;
      nowMs?: () => number;
    },
  ) {
    this.preset = preset;
    this.hardwareProfile = options?.hardwareProfile ?? hardwareProfileFromLegacyPreset(preset);
    this.decoupleFromVisualPreset = options?.decoupleFromVisualPreset ?? Boolean(options?.hardwareProfile);
    this.customBudgetOverride = override ?? null;

    const initialLimits = this.computeLedgerLimits();
    this.ledger = new MemoryReservationLedger({
      limits: initialLimits,
      gpuCapabilities: options?.gpuCapabilities ?? null,
      nowMs: options?.nowMs,
    });
  }

  private computeLedgerLimits(): BytesLedger {
    if (this.decoupleFromVisualPreset) {
      const hw = HARDWARE_RESOURCE_BUDGETS[this.hardwareProfile];
      const cpu = this.customBudgetOverride?.maxEstimatedCpuBytes ?? hw.limits.cpu;
      const gpu = this.customBudgetOverride?.maxEstimatedGpuBytes ?? hw.limits.gpu;
      const unified = this.customBudgetOverride?.maxEstimatedUnifiedBytes ?? hw.limits.unified;
      return { cpu, gpu, unified };
    }
    const spec = this.getActiveBudget();
    return {
      cpu: spec.maxEstimatedCpuBytes,
      gpu: spec.maxEstimatedGpuBytes,
      unified: spec.maxEstimatedUnifiedBytes,
    };
  }

  public setHardwareProfile(profile: HardwareResourceProfileId): void {
    this.hardwareProfile = profile;
    this.ledger.setLimits(this.computeLedgerLimits());
  }

  public getHardwareProfile(): HardwareResourceProfileId {
    return this.hardwareProfile;
  }

  public getHardwareResourceBudget(): HardwareResourceBudgetSpec {
    return HARDWARE_RESOURCE_BUDGETS[this.hardwareProfile];
  }

  public setPreset(preset: GraphicsQualityPreset): void {
    this.preset = preset;
    if (!this.decoupleFromVisualPreset) {
      this.hardwareProfile = hardwareProfileFromLegacyPreset(preset);
      this.ledger.setLimits(this.computeLedgerLimits());
    }
  }

  public setBudgetOverride(override: Partial<HardwareAssetBudgetSpec> | null): void {
    this.customBudgetOverride = override;
    this.ledger.setLimits(this.computeLedgerLimits());
  }

  public getPreset(): GraphicsQualityPreset {
    return this.preset;
  }

  public getActiveBudget(): HardwareAssetBudgetSpec {
    const presetBase = ASSET_MEMORY_BUDGETS[this.preset] ?? ASSET_MEMORY_BUDGETS.medium;
    if (this.decoupleFromVisualPreset) {
      const hw = HARDWARE_RESOURCE_BUDGETS[this.hardwareProfile];
      const merged: HardwareAssetBudgetSpec = {
        ...presetBase,
        targetProfileLabel: `${presetBase.targetProfileLabel} [HW: ${hw.label}]`,
        maxEstimatedCpuBytes: hw.limits.cpu,
        maxEstimatedGpuBytes: hw.limits.gpu,
        maxEstimatedUnifiedBytes: hw.limits.unified,
        softEvictionRatio: hw.softEvictionRatio,
        criticalEvictionRatio: hw.criticalEvictionRatio,
        maxLoadingConcurrency: hw.maxIoConcurrency,
        maxLoadingQueueSize: hw.maxLoadingQueueSize,
        maxStreamingOpsPerFrame: hw.maxStreamingOpsPerFrame,
        maxFrameStreamingBudgetMs: hw.maxFrameStreamingBudgetMs,
      };
      return this.customBudgetOverride ? { ...merged, ...this.customBudgetOverride } : merged;
    }
    if (!this.customBudgetOverride) return presetBase;
    return { ...presetBase, ...this.customBudgetOverride };
  }

  public computePressure(
    estimatedGpuBytes: number,
    estimatedCpuBytes: number,
  ): MemoryPressureLevel {
    const budget = this.getActiveBudget();
    const gpuRatio = budget.maxEstimatedGpuBytes > 0 ? estimatedGpuBytes / budget.maxEstimatedGpuBytes : 0;
    const cpuRatio = budget.maxEstimatedCpuBytes > 0 ? estimatedCpuBytes / budget.maxEstimatedCpuBytes : 0;
    const peak = Math.max(gpuRatio, cpuRatio);

    if (peak >= budget.criticalEvictionRatio) return 'critical';
    if (peak >= budget.softEvictionRatio) return 'elevated';
    return 'normal';
  }

  /**
   * Evaluates whether a prospective asset load fits inside active hardware budgets
   * or requires pre-eviction of unreferenced cached assets.
   */
  public evaluateAdmission(
    currentGpuBytes: number,
    currentCpuBytes: number,
    additionalGpuBytes: number,
    additionalCpuBytes: number,
    priority: AssetLoadPriority = 'normal',
  ): MemoryAdmissionDecision {
    if (
      !Number.isFinite(additionalGpuBytes) ||
      !Number.isFinite(additionalCpuBytes) ||
      additionalGpuBytes < 0 ||
      additionalCpuBytes < 0
    ) {
      return {
        allowed: false,
        status: 'INVALID_ESTIMATE',
        shouldEvictFirst: false,
        targetGpuBytesToEvict: 0,
        targetCpuBytesToEvict: 0,
        resultingPressure: 'critical',
        reason: 'Invalid or negative memory estimate.',
      };
    }

    const budget = this.getActiveBudget();
    const projectedGpu = currentGpuBytes + additionalGpuBytes;
    const projectedCpu = currentCpuBytes + additionalCpuBytes;
    const resultingPressure = this.computePressure(projectedGpu, projectedCpu);

    const softGpuLimit = Math.floor(budget.maxEstimatedGpuBytes * budget.softEvictionRatio);
    const softCpuLimit = Math.floor(budget.maxEstimatedCpuBytes * budget.softEvictionRatio);

    const gpuOverflow = Math.max(0, projectedGpu - softGpuLimit);
    const cpuOverflow = Math.max(0, projectedCpu - softCpuLimit);

    // Non-critical speculative loads are denied if single asset itself exceeds total hardware budget
    if (
      priority !== 'critical' &&
      (additionalGpuBytes > budget.maxEstimatedGpuBytes || additionalCpuBytes > budget.maxEstimatedCpuBytes)
    ) {
      return {
        allowed: false,
        status: 'IMPOSSIBLE_SINGLE_ALLOCATION',
        shouldEvictFirst: false,
        targetGpuBytesToEvict: 0,
        targetCpuBytesToEvict: 0,
        resultingPressure: 'critical',
        reason: `Single asset exceeds active ${budget.preset} tier budget.`,
      };
    }

    if (gpuOverflow > 0 || cpuOverflow > 0) {
      return {
        allowed: true,
        status: 'ADMITTED',
        shouldEvictFirst: true,
        targetGpuBytesToEvict: gpuOverflow,
        targetCpuBytesToEvict: cpuOverflow,
        resultingPressure,
        reason: `Projected usage exceeds ${Math.round(budget.softEvictionRatio * 100)}% soft budget threshold; evict unreferenced LRU assets first.`,
      };
    }

    return {
      allowed: true,
      status: 'ADMITTED',
      shouldEvictFirst: false,
      targetGpuBytesToEvict: 0,
      targetCpuBytesToEvict: 0,
      resultingPressure,
      reason: 'Within active hardware memory budget.',
    };
  }

  public collectMeasuredTelemetry(rendererInfo?: RendererInfoLike | null): MeasuredRuntimeMemoryReport {
    const perfMemory =
      typeof performance !== 'undefined'
        ? (performance as unknown as { memory?: PerformanceMemoryLike }).memory
        : undefined;

    const hasJsHeap =
      Boolean(perfMemory) &&
      typeof perfMemory?.usedJSHeapSize === 'number' &&
      Number.isFinite(perfMemory.usedJSHeapSize);

    return {
      webglGeometries: rendererInfo ? rendererInfo.memory.geometries : null,
      webglTextures: rendererInfo ? rendererInfo.memory.textures : null,
      drawCalls: rendererInfo ? rendererInfo.render.calls : null,
      renderedTriangles: rendererInfo ? rendererInfo.render.triangles : null,
      jsHeapUsedBytes: hasJsHeap ? perfMemory!.usedJSHeapSize : null,
      jsHeapLimitBytes: hasJsHeap ? perfMemory!.jsHeapSizeLimit : null,
      jsHeapMeasurementStatus: hasJsHeap
        ? 'measured_chromium_performance_memory'
        : 'unavailable_in_runtime',
      gpuVramMeasurementStatus: 'not_exposed_by_webgl_api_use_estimated_and_object_counts',
    };
  }

  public createTelemetrySnapshot(
    lifecycleStats: ResourceLifecycleStats,
    rendererInfo?: RendererInfoLike | null,
  ): AssetMemoryTelemetrySnapshot {
    const budget = this.getActiveBudget();
    const hardwareBudget = this.getHardwareResourceBudget();
    const gpuUtil =
      budget.maxEstimatedGpuBytes > 0
        ? lifecycleStats.estimatedGpuBytes / budget.maxEstimatedGpuBytes
        : 0;
    const cpuUtil =
      budget.maxEstimatedCpuBytes > 0
        ? lifecycleStats.estimatedCpuBytes / budget.maxEstimatedCpuBytes
        : 0;

    return {
      preset: this.preset,
      hardwareProfile: this.hardwareProfile,
      budget,
      hardwareBudget,
      ledger: this.ledger.getSnapshot(),
      estimated: {
        source: 'estimated_descriptor_and_buffer_accounting',
        cpuBytes: lifecycleStats.estimatedCpuBytes,
        gpuBytes: lifecycleStats.estimatedGpuBytes,
        geometryGpuBytes: lifecycleStats.estimatedGeometryBytes,
        textureGpuBytes: lifecycleStats.estimatedTextureBytes,
        audioCpuBytes: lifecycleStats.estimatedAudioBytes,
        gpuBudgetBytes: budget.maxEstimatedGpuBytes,
        cpuBudgetBytes: budget.maxEstimatedCpuBytes,
        gpuUtilizationRatio: Number(gpuUtil.toFixed(4)),
        cpuUtilizationRatio: Number(cpuUtil.toFixed(4)),
        pressure: this.computePressure(
          lifecycleStats.estimatedGpuBytes,
          lifecycleStats.estimatedCpuBytes,
        ),
      },
      measured: this.collectMeasuredTelemetry(rendererInfo),
    };
  }
}
