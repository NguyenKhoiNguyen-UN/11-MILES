/**
 * Cross-System Typed Fault Classification & Bounded Diagnostic History
 * (Phase 10.2.2-A6 — Section 6 Crash Prevention & Failure Matrix).
 *
 * Guarantees:
 * - Every cross-system fault maps to an explicit typed `EngineFaultCode` (all 15 mandatory classes).
 * - Never swallows exceptions or converts failures into fake success.
 * - Keeps bounded ring-buffer fault history so diagnostics never leak memory during soak runs.
 */

export type EngineFaultCode =
  | 'MANIFEST_INVALID'
  | 'DEPENDENCY_MISSING'
  | 'CACHE_CORRUPT'
  | 'NETWORK_FAILURE'
  | 'DECODE_FAILURE'
  | 'WORKER_CRASH'
  | 'CODEC_UNSUPPORTED'
  | 'MEMORY_ADMISSION_REFUSED'
  | 'JOB_CANCELLED'
  | 'STALE_GENERATION'
  | 'GPU_UPLOAD_FAILURE'
  | 'SHADER_COMPILE_FAILURE'
  | 'WEBGL_CONTEXT_LOST'
  | 'STORAGE_QUOTA_ERROR'
  | 'CHECKPOINT_CORRUPT';

export type EngineFaultSeverity =
  | 'recoverable'
  | 'degraded_blocked'
  | 'critical_unrecoverable';

export type EngineFaultRecoveryStrategy =
  | 'reject_and_report'
  | 'rollback_transaction'
  | 'evict_and_refetch'
  | 'retry_bounded'
  | 'restart_worker_bounded'
  | 'block_without_downgrade'
  | 'wait_for_memory_or_fail'
  | 'cancel_and_cleanup'
  | 'discard_stale_result'
  | 'quiesce_and_restore_context'
  | 'fallback_memory_only_no_fake_save'
  | 'reject_checkpoint_fallback_safe_start';

export interface EngineFaultRecord {
  readonly id: string;
  readonly code: EngineFaultCode;
  readonly severity: EngineFaultSeverity;
  readonly strategy: EngineFaultRecoveryStrategy;
  readonly subsystem: string;
  readonly message: string;
  readonly timestampMs: number;
  readonly generation?: number;
  readonly resourceKey?: string;
  readonly retryable: boolean;
  readonly preservesVisualPreset: true;
  readonly metadata?: Readonly<Record<string, string | number | boolean | null>>;
}

export interface EngineFaultMatrixEntry {
  readonly code: EngineFaultCode;
  readonly defaultSeverity: EngineFaultSeverity;
  readonly defaultStrategy: EngineFaultRecoveryStrategy;
  readonly retryable: boolean;
  readonly preservesVisualPreset: true;
  readonly description: string;
}

export const ENGINE_FAULT_MATRIX: Readonly<Record<EngineFaultCode, EngineFaultMatrixEntry>> = {
  MANIFEST_INVALID: {
    code: 'MANIFEST_INVALID',
    defaultSeverity: 'critical_unrecoverable',
    defaultStrategy: 'reject_and_report',
    retryable: false,
    preservesVisualPreset: true,
    description: 'Asset or bundle manifest failed schema, version, or integrity validation.',
  },
  DEPENDENCY_MISSING: {
    code: 'DEPENDENCY_MISSING',
    defaultSeverity: 'recoverable',
    defaultStrategy: 'rollback_transaction',
    retryable: true,
    preservesVisualPreset: true,
    description: 'Required asset dependency missing or unresolved; transaction rolled back without partial commit.',
  },
  CACHE_CORRUPT: {
    code: 'CACHE_CORRUPT',
    defaultSeverity: 'recoverable',
    defaultStrategy: 'evict_and_refetch',
    retryable: true,
    preservesVisualPreset: true,
    description: 'Content-addressed cache payload failed SHA-256 verification; corrupted entry purged.',
  },
  NETWORK_FAILURE: {
    code: 'NETWORK_FAILURE',
    defaultSeverity: 'recoverable',
    defaultStrategy: 'retry_bounded',
    retryable: true,
    preservesVisualPreset: true,
    description: 'Network or asset fetch failed or timed out; bounded retries without hanging.',
  },
  DECODE_FAILURE: {
    code: 'DECODE_FAILURE',
    defaultSeverity: 'recoverable',
    defaultStrategy: 'rollback_transaction',
    retryable: false,
    preservesVisualPreset: true,
    description: 'Asset, geometry, texture, or audio payload failed binary decoding.',
  },
  WORKER_CRASH: {
    code: 'WORKER_CRASH',
    defaultSeverity: 'recoverable',
    defaultStrategy: 'restart_worker_bounded',
    retryable: true,
    preservesVisualPreset: true,
    description: 'Background worker terminated unexpectedly; in-flight jobs failed cleanly and leases released.',
  },
  CODEC_UNSUPPORTED: {
    code: 'CODEC_UNSUPPORTED',
    defaultSeverity: 'degraded_blocked',
    defaultStrategy: 'block_without_downgrade',
    retryable: false,
    preservesVisualPreset: true,
    description: 'Required GPU/compression codec unavailable on active hardware; reported honestly without silent downgrade.',
  },
  MEMORY_ADMISSION_REFUSED: {
    code: 'MEMORY_ADMISSION_REFUSED',
    defaultSeverity: 'degraded_blocked',
    defaultStrategy: 'wait_for_memory_or_fail',
    retryable: true,
    preservesVisualPreset: true,
    description: 'Allocation exceeds available or total safe hardware budget; refused or deferred without auto-downgrade.',
  },
  JOB_CANCELLED: {
    code: 'JOB_CANCELLED',
    defaultSeverity: 'recoverable',
    defaultStrategy: 'cancel_and_cleanup',
    retryable: true,
    preservesVisualPreset: true,
    description: 'In-flight async job cancelled via AbortSignal or superseding transition; all leases released.',
  },
  STALE_GENERATION: {
    code: 'STALE_GENERATION',
    defaultSeverity: 'recoverable',
    defaultStrategy: 'discard_stale_result',
    retryable: false,
    preservesVisualPreset: true,
    description: 'Async completion arrived for an obsolete scene, chunk, or WebGL context generation and was discarded.',
  },
  GPU_UPLOAD_FAILURE: {
    code: 'GPU_UPLOAD_FAILURE',
    defaultSeverity: 'recoverable',
    defaultStrategy: 'retry_bounded',
    retryable: true,
    preservesVisualPreset: true,
    description: 'Incremental GPU upload failed or was invalidated; GPU reservation released safely.',
  },
  SHADER_COMPILE_FAILURE: {
    code: 'SHADER_COMPILE_FAILURE',
    defaultSeverity: 'critical_unrecoverable',
    defaultStrategy: 'reject_and_report',
    retryable: true,
    preservesVisualPreset: true,
    description: 'Shader compilation or program link failed; reported explicitly without corrupting render state.',
  },
  WEBGL_CONTEXT_LOST: {
    code: 'WEBGL_CONTEXT_LOST',
    defaultSeverity: 'recoverable',
    defaultStrategy: 'quiesce_and_restore_context',
    retryable: true,
    preservesVisualPreset: true,
    description: 'WebGL rendering context lost; GPU work quiesced and dependency-ordered restoration initiated.',
  },
  STORAGE_QUOTA_ERROR: {
    code: 'STORAGE_QUOTA_ERROR',
    defaultSeverity: 'degraded_blocked',
    defaultStrategy: 'fallback_memory_only_no_fake_save',
    retryable: true,
    preservesVisualPreset: true,
    description: 'Browser persistent storage quota exceeded or denied; reported cleanly without fabricating persistence.',
  },
  CHECKPOINT_CORRUPT: {
    code: 'CHECKPOINT_CORRUPT',
    defaultSeverity: 'recoverable',
    defaultStrategy: 'reject_checkpoint_fallback_safe_start',
    retryable: false,
    preservesVisualPreset: true,
    description: 'Checkpoint failed schema/checksum validation and was rejected in favor of verified fallback.',
  },
};

export class EngineFaultError extends Error {
  public readonly code: EngineFaultCode;
  public readonly severity: EngineFaultSeverity;
  public readonly strategy: EngineFaultRecoveryStrategy;
  public readonly subsystem: string;
  public readonly retryable: boolean;
  public readonly generation?: number;
  public readonly resourceKey?: string;
  public readonly causeError?: unknown;

  constructor(options: {
    code: EngineFaultCode;
    subsystem: string;
    message: string;
    severity?: EngineFaultSeverity;
    strategy?: EngineFaultRecoveryStrategy;
    retryable?: boolean;
    generation?: number;
    resourceKey?: string;
    cause?: unknown;
  }) {
    super(options.message);
    this.name = 'EngineFaultError';
    const entry = ENGINE_FAULT_MATRIX[options.code];
    this.code = options.code;
    this.severity = options.severity ?? entry.defaultSeverity;
    this.strategy = options.strategy ?? entry.defaultStrategy;
    this.subsystem = options.subsystem;
    this.retryable = options.retryable ?? entry.retryable;
    this.generation = options.generation;
    this.resourceKey = options.resourceKey;
    this.causeError = options.cause;
  }
}

export function isEngineFaultError(err: unknown): err is EngineFaultError {
  return err instanceof EngineFaultError;
}

/**
 * Classifies an arbitrary unknown runtime error into a canonical typed `EngineFaultCode`.
 */
export function classifyUnknownFault(
  err: unknown,
  fallbackCode: EngineFaultCode = 'DECODE_FAILURE',
): EngineFaultCode {
  if (isEngineFaultError(err)) {
    return err.code;
  }
  const msg = (err instanceof Error ? `${err.name}: ${err.message}` : String(err ?? '')).toLowerCase();

  if (msg.includes('context_lost') || msg.includes('webgl context lost') || msg.includes('context lost')) {
    return 'WEBGL_CONTEXT_LOST';
  }
  if (msg.includes('quotaexceeded') || msg.includes('quota') || msg.includes('storage')) {
    return 'STORAGE_QUOTA_ERROR';
  }
  if (msg.includes('checkpoint') || msg.includes('rollback_snapshot_corrupt')) {
    return 'CHECKPOINT_CORRUPT';
  }
  if (msg.includes('stale') || msg.includes('superseded') || msg.includes('obsolete generation')) {
    return 'STALE_GENERATION';
  }
  if (msg.includes('abort') || msg.includes('cancel')) {
    return 'JOB_CANCELLED';
  }
  if (msg.includes('impossible_single_allocation') || msg.includes('wait_memory') || msg.includes('memory_admission') || msg.includes('budget')) {
    return 'MEMORY_ADMISSION_REFUSED';
  }
  if (msg.includes('incompatible_gpu') || msg.includes('codec') || msg.includes('ktx2') || msg.includes('transcoder') || msg.includes('unsupported')) {
    return 'CODEC_UNSUPPORTED';
  }
  if (msg.includes('worker')) {
    return 'WORKER_CRASH';
  }
  if (msg.includes('shader') || msg.includes('program link') || msg.includes('glsl')) {
    return 'SHADER_COMPILE_FAILURE';
  }
  if (msg.includes('gpu upload') || msg.includes('teximage') || msg.includes('bufferdata')) {
    return 'GPU_UPLOAD_FAILURE';
  }
  if (msg.includes('sha-256') || msg.includes('checksum') || msg.includes('hash mismatch') || msg.includes('cache corrupt')) {
    return 'CACHE_CORRUPT';
  }
  if (msg.includes('manifest')) {
    return 'MANIFEST_INVALID';
  }
  if (msg.includes('dependency') || msg.includes('missing required') || msg.includes('not found in registry')) {
    return 'DEPENDENCY_MISSING';
  }
  if (msg.includes('network') || msg.includes('fetch') || msg.includes('timeout') || msg.includes('http ')) {
    return 'NETWORK_FAILURE';
  }
  if (msg.includes('decode') || msg.includes('parse') || msg.includes('invalid glb') || msg.includes('malformed')) {
    return 'DECODE_FAILURE';
  }
  return fallbackCode;
}

export interface FaultDiagnosticsSnapshot {
  readonly totalRecorded: number;
  readonly retainedCount: number;
  readonly maxHistorySize: number;
  readonly countsByCode: Readonly<Partial<Record<EngineFaultCode, number>>>;
  readonly countsBySeverity: Readonly<Record<EngineFaultSeverity, number>>;
  readonly recentFaults: readonly EngineFaultRecord[];
  readonly lastCriticalFault: EngineFaultRecord | null;
}

/**
 * Bounded ring-buffer cross-system fault registry.
 * Never allows unbounded diagnostic growth during long gameplay or soak tests.
 */
export class EngineFaultRegistry {
  private readonly maxHistorySize: number;
  private readonly nowMs: () => number;
  private readonly history: EngineFaultRecord[] = [];
  private readonly countsByCode = new Map<EngineFaultCode, number>();
  private readonly countsBySeverity: Record<EngineFaultSeverity, number> = {
    recoverable: 0,
    degraded_blocked: 0,
    critical_unrecoverable: 0,
  };
  private totalRecorded = 0;
  private lastCriticalFault: EngineFaultRecord | null = null;
  private seq = 1;

  constructor(options?: { maxHistorySize?: number; nowMs?: () => number }) {
    this.maxHistorySize = Math.max(16, Math.min(512, Math.floor(options?.maxHistorySize ?? 128)));
    this.nowMs =
      options?.nowMs ??
      (() => (typeof performance !== 'undefined' ? performance.now() : Date.now()));
  }

  public record(input: {
    code: EngineFaultCode;
    subsystem: string;
    message: string;
    severity?: EngineFaultSeverity;
    strategy?: EngineFaultRecoveryStrategy;
    retryable?: boolean;
    generation?: number;
    resourceKey?: string;
    metadata?: Readonly<Record<string, string | number | boolean | null>>;
  }): EngineFaultRecord {
    const entry = ENGINE_FAULT_MATRIX[input.code];
    const severity = input.severity ?? entry.defaultSeverity;
    const record: EngineFaultRecord = {
      id: `fault_${this.seq++}`,
      code: input.code,
      severity,
      strategy: input.strategy ?? entry.defaultStrategy,
      subsystem: input.subsystem,
      message: input.message,
      timestampMs: Number(this.nowMs().toFixed(2)),
      generation: input.generation,
      resourceKey: input.resourceKey,
      retryable: input.retryable ?? entry.retryable,
      preservesVisualPreset: true,
      metadata: input.metadata,
    };

    this.totalRecorded += 1;
    this.countsByCode.set(record.code, (this.countsByCode.get(record.code) ?? 0) + 1);
    this.countsBySeverity[severity] += 1;
    if (severity === 'critical_unrecoverable') {
      this.lastCriticalFault = record;
    }

    this.history.push(record);
    if (this.history.length > this.maxHistorySize) {
      this.history.splice(0, this.history.length - this.maxHistorySize);
    }

    return record;
  }

  public recordError(
    err: unknown,
    subsystem: string,
    fallbackCode: EngineFaultCode = 'DECODE_FAILURE',
    extra?: {
      generation?: number;
      resourceKey?: string;
      metadata?: Readonly<Record<string, string | number | boolean | null>>;
    },
  ): EngineFaultRecord {
    const code = classifyUnknownFault(err, fallbackCode);
    const message = err instanceof Error ? err.message : String(err ?? 'Unknown engine fault');
    return this.record({
      code,
      subsystem,
      message,
      severity: isEngineFaultError(err) ? err.severity : undefined,
      strategy: isEngineFaultError(err) ? err.strategy : undefined,
      retryable: isEngineFaultError(err) ? err.retryable : undefined,
      generation: extra?.generation ?? (isEngineFaultError(err) ? err.generation : undefined),
      resourceKey: extra?.resourceKey ?? (isEngineFaultError(err) ? err.resourceKey : undefined),
      metadata: extra?.metadata,
    });
  }

  public getDiagnostics(maxRecent = 20): FaultDiagnosticsSnapshot {
    const countsObj: Partial<Record<EngineFaultCode, number>> = {};
    for (const [k, v] of this.countsByCode.entries()) {
      countsObj[k] = v;
    }
    return {
      totalRecorded: this.totalRecorded,
      retainedCount: this.history.length,
      maxHistorySize: this.maxHistorySize,
      countsByCode: countsObj,
      countsBySeverity: { ...this.countsBySeverity },
      recentFaults: this.history.slice(-Math.max(1, maxRecent)),
      lastCriticalFault: this.lastCriticalFault,
    };
  }

  public reset(): void {
    this.history.length = 0;
    this.countsByCode.clear();
    this.countsBySeverity.recoverable = 0;
    this.countsBySeverity.degraded_blocked = 0;
    this.countsBySeverity.critical_unrecoverable = 0;
    this.totalRecorded = 0;
    this.lastCriticalFault = null;
  }
}
