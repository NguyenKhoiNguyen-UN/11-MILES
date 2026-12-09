import { CANONICAL_TOTAL_JOURNEY_METERS } from './constants';
import {
  DEFAULT_BOOT_QUALITY_PRESET,
  isGraphicsQualityPreset,
  type GraphicsQualityPreset,
} from '../rendering/graphicsPresets';
import type { GameStateId } from './schemas';

export const CHECKPOINT_STORAGE_KEY = 'eleven_miles_story_checkpoint_v1';
export const CHECKPOINT_BACKUP_STORAGE_KEY = 'eleven_miles_story_checkpoint_v1_backup';
export const CHECKPOINT_SCHEMA_VERSION = 2;
export const LEGACY_CHECKPOINT_SCHEMA_VERSION = 1;

export type CheckpointSafeState =
  | 'PREPARATION_HOME'
  | 'PREPARATION_STATION'
  | 'JOURNEY'
  | 'FINAL_STRETCH';

const ALLOWED_CHECKPOINT_STATES = new Set<string>([
  'PREPARATION_HOME',
  'PREPARATION_STATION',
  'JOURNEY',
  'FINAL_STRETCH',
]);

export interface StoryCheckpoint {
  schemaVersion: number;
  savedAtMs: number;
  worldSeed: string;
  state: CheckpointSafeState;
  mapId?: string;
  cellId?: string;
  rngPlacementSeed?: string;
  audioEventCursor?: number;
  /** Informational session preset at save time; NEVER overrides Medium on a fresh boot. */
  sessionGraphicsPreset?: GraphicsQualityPreset;
  routeS: number;
  maxRouteS: number;
  tripM: number;
  mileIndex: number;
  fuelL: number;
  elapsedActiveS: number;
  triggeredEventIds: string[];
  completedMandatoryIds: string[];
  vehiclePose: {
    x: number;
    y: number;
    z: number;
    yaw: number;
    lateralOffsetM: number;
  };
  /** Deterministic integrity checksum over canonical checkpoint payload (schema v2). */
  integrityChecksum?: string;
}

/**
 * In-memory pre-transition snapshot used ONLY for same-session transaction rollback & context recovery (FRE-38).
 * Strictly separated from persistent player checkpoints so transaction rollback NEVER creates manual save exploits
 * and NEVER serializes GPU objects, live workers, or transient asset handles.
 */
export interface TransactionRollbackSnapshot {
  readonly snapshotId: string;
  readonly capturedAtMs: number;
  readonly transactionGeneration: number;
  readonly mapId: string;
  readonly cellId: string;
  readonly state: GameStateId;
  readonly committedPreset: GraphicsQualityPreset;
  readonly worldSeed: string;
  readonly routeS: number;
  readonly maxRouteS: number;
  readonly tripM: number;
  readonly mileIndex: number;
  readonly fuelL: number;
  readonly elapsedActiveS: number;
  readonly audioEventCursor: number;
  readonly triggeredEventIds: readonly string[];
  readonly completedMandatoryIds: readonly string[];
  readonly vehiclePose: {
    readonly x: number;
    readonly y: number;
    readonly z: number;
    readonly yaw: number;
    readonly lateralOffsetM: number;
    readonly forwardSpeedMps: number;
  };
  readonly activeAssetLeaseKeys: readonly string[];
  readonly integrityChecksum: string;
}

export interface CheckpointValidationDetail {
  readonly checkpoint: StoryCheckpoint | null;
  readonly valid: boolean;
  readonly reason:
    | 'ok'
    | 'ok_migrated_v1'
    | 'empty'
    | 'json_parse_error'
    | 'schema_version_mismatch'
    | 'checksum_mismatch'
    | 'unauthorized_state'
    | 'invalid_field_range'
    | 'forbidden_runtime_object';
  readonly restoredFromBackup: boolean;
}

export interface CheckpointDiagnostics {
  readonly schemaVersion: number;
  readonly lastSaveStatus: 'none' | 'saved' | 'blocked_unauthorized' | 'storage_quota_or_error' | 'validation_failed';
  readonly lastValidationReason: CheckpointValidationDetail['reason'];
  readonly lastSnapshotBytes: number;
  readonly lastSaveDurationMs: number;
  readonly lastRestoreDurationMs: number;
  readonly corruptedRejectedCount: number;
  readonly unauthorizedBlockedCount: number;
  readonly backupRecoveryCount: number;
  readonly replayDuplicateCount: number;
}

export function isCheckpointSafeState(state: GameStateId): state is CheckpointSafeState {
  return ALLOWED_CHECKPOINT_STATES.has(state);
}

/**
 * Deterministic pure-JS FNV-1a 64-bit hex digest (browser-safe, synchronous, zero Node deps)
 * used to detect torn writes or field tampering in persisted checkpoints and rollback snapshots.
 */
export function computeCheckpointChecksum(payload: Record<string, unknown>): string {
  const canonical = canonicalizeForChecksum(payload);
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < canonical.length; i++) {
    const c = canonical.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= c ^ ((i & 0xff) << 3);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  const hex1 = (h1 >>> 0).toString(16).padStart(8, '0');
  const hex2 = (h2 >>> 0).toString(16).padStart(8, '0');
  return `fnv64:${hex1}${hex2}`;
}

function canonicalizeForChecksum(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((v) => canonicalizeForChecksum(v)).join(',')}]`;
  }
  const rec = value as Record<string, unknown>;
  const keys = Object.keys(rec)
    .filter((k) => k !== 'integrityChecksum' && rec[k] !== undefined)
    .sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalizeForChecksum(rec[k])}`).join(',')}}`;
}

function containsForbiddenRuntimeHandle(raw: unknown, depth = 0): boolean {
  if (!raw || typeof raw !== 'object' || depth > 5) return false;
  const rec = raw as Record<string, unknown>;
  if (
    rec.isTexture === true ||
    rec.isBufferGeometry === true ||
    rec.isObject3D === true ||
    rec.isMaterial === true ||
    rec.isScene === true ||
    rec.isWebGLRenderer === true ||
    typeof rec.isContextLost === 'function' ||
    typeof rec.postMessage === 'function' ||
    typeof rec.terminate === 'function'
  ) {
    return true;
  }
  for (const val of Object.values(rec)) {
    if (val && typeof val === 'object' && containsForbiddenRuntimeHandle(val, depth + 1)) {
      return true;
    }
  }
  return false;
}

const checkpointDiagState = {
  lastSaveStatus: 'none' as CheckpointDiagnostics['lastSaveStatus'],
  lastValidationReason: 'empty' as CheckpointValidationDetail['reason'],
  lastSnapshotBytes: 0,
  lastSaveDurationMs: 0,
  lastRestoreDurationMs: 0,
  corruptedRejectedCount: 0,
  unauthorizedBlockedCount: 0,
  backupRecoveryCount: 0,
  replayDuplicateCount: 0,
};

export function getCheckpointDiagnostics(): CheckpointDiagnostics {
  return {
    schemaVersion: CHECKPOINT_SCHEMA_VERSION,
    ...checkpointDiagState,
  };
}

export function resetCheckpointDiagnostics(): void {
  checkpointDiagState.lastSaveStatus = 'none';
  checkpointDiagState.lastValidationReason = 'empty';
  checkpointDiagState.lastSnapshotBytes = 0;
  checkpointDiagState.lastSaveDurationMs = 0;
  checkpointDiagState.lastRestoreDurationMs = 0;
  checkpointDiagState.corruptedRejectedCount = 0;
  checkpointDiagState.unauthorizedBlockedCount = 0;
  checkpointDiagState.backupRecoveryCount = 0;
  checkpointDiagState.replayDuplicateCount = 0;
}

/**
 * Validates a persisted checkpoint with detailed diagnostic reason (supports v2 checksummed records
 * and safe backward-compatible v1 migration). Rejects torn writes, tampered fields, wrong schema versions,
 * unauthorized states (cinematics/ending/failed), and forbidden runtime GPU/worker handles. Never throws.
 */
export function validateCheckpointDetailed(raw: unknown): CheckpointValidationDetail {
  if (!raw || typeof raw !== 'object') {
    return { checkpoint: null, valid: false, reason: 'invalid_field_range', restoredFromBackup: false };
  }
  if (containsForbiddenRuntimeHandle(raw)) {
    return {
      checkpoint: null,
      valid: false,
      reason: 'forbidden_runtime_object',
      restoredFromBackup: false,
    };
  }

  const src = raw as Partial<StoryCheckpoint>;

  const isV1 = src.schemaVersion === LEGACY_CHECKPOINT_SCHEMA_VERSION;
  const isV2 = src.schemaVersion === CHECKPOINT_SCHEMA_VERSION;
  if (!isV1 && !isV2) {
    return {
      checkpoint: null,
      valid: false,
      reason: 'schema_version_mismatch',
      restoredFromBackup: false,
    };
  }

  if (typeof src.worldSeed !== 'string' || src.worldSeed.trim().length < 2 || src.worldSeed.length > 64) {
    return { checkpoint: null, valid: false, reason: 'invalid_field_range', restoredFromBackup: false };
  }
  if (typeof src.state !== 'string' || !ALLOWED_CHECKPOINT_STATES.has(src.state)) {
    return { checkpoint: null, valid: false, reason: 'unauthorized_state', restoredFromBackup: false };
  }

  const routeS = src.routeS;
  const maxRouteS = src.maxRouteS;
  const tripM = src.tripM;
  const mileIndex = src.mileIndex;
  const fuelL = src.fuelL;
  const elapsedActiveS = src.elapsedActiveS;
  const savedAtMs = src.savedAtMs;

  if (
    typeof routeS !== 'number' ||
    !Number.isFinite(routeS) ||
    routeS < 0 ||
    routeS >= CANONICAL_TOTAL_JOURNEY_METERS
  ) {
    return { checkpoint: null, valid: false, reason: 'invalid_field_range', restoredFromBackup: false };
  }
  if (
    typeof maxRouteS !== 'number' ||
    !Number.isFinite(maxRouteS) ||
    maxRouteS < routeS ||
    maxRouteS >= CANONICAL_TOTAL_JOURNEY_METERS
  ) {
    return { checkpoint: null, valid: false, reason: 'invalid_field_range', restoredFromBackup: false };
  }
  if (typeof tripM !== 'number' || !Number.isFinite(tripM) || tripM < 0) {
    return { checkpoint: null, valid: false, reason: 'invalid_field_range', restoredFromBackup: false };
  }
  if (
    typeof mileIndex !== 'number' ||
    !Number.isInteger(mileIndex) ||
    mileIndex < 0 ||
    mileIndex > 12
  ) {
    return { checkpoint: null, valid: false, reason: 'invalid_field_range', restoredFromBackup: false };
  }
  if (typeof fuelL !== 'number' || !Number.isFinite(fuelL) || fuelL < 0 || fuelL > 65) {
    return { checkpoint: null, valid: false, reason: 'invalid_field_range', restoredFromBackup: false };
  }
  if (
    typeof elapsedActiveS !== 'number' ||
    !Number.isFinite(elapsedActiveS) ||
    elapsedActiveS < 0
  ) {
    return { checkpoint: null, valid: false, reason: 'invalid_field_range', restoredFromBackup: false };
  }
  if (typeof savedAtMs !== 'number' || !Number.isFinite(savedAtMs) || savedAtMs < 0) {
    return { checkpoint: null, valid: false, reason: 'invalid_field_range', restoredFromBackup: false };
  }

  if (!Array.isArray(src.triggeredEventIds) || !Array.isArray(src.completedMandatoryIds)) {
    return { checkpoint: null, valid: false, reason: 'invalid_field_range', restoredFromBackup: false };
  }
  if (
    !src.triggeredEventIds.every((id) => typeof id === 'string' && id.length > 0 && id.length <= 64)
  ) {
    return { checkpoint: null, valid: false, reason: 'invalid_field_range', restoredFromBackup: false };
  }
  if (
    !src.completedMandatoryIds.every(
      (id) => typeof id === 'string' && id.length > 0 && id.length <= 64,
    )
  ) {
    return { checkpoint: null, valid: false, reason: 'invalid_field_range', restoredFromBackup: false };
  }

  const pose = src.vehiclePose;
  if (!pose || typeof pose !== 'object') {
    return { checkpoint: null, valid: false, reason: 'invalid_field_range', restoredFromBackup: false };
  }
  if (
    typeof pose.x !== 'number' ||
    !Number.isFinite(pose.x) ||
    typeof pose.y !== 'number' ||
    !Number.isFinite(pose.y) ||
    typeof pose.z !== 'number' ||
    !Number.isFinite(pose.z) ||
    typeof pose.yaw !== 'number' ||
    !Number.isFinite(pose.yaw) ||
    typeof pose.lateralOffsetM !== 'number' ||
    !Number.isFinite(pose.lateralOffsetM) ||
    Math.abs(pose.lateralOffsetM) > 12
  ) {
    return { checkpoint: null, valid: false, reason: 'invalid_field_range', restoredFromBackup: false };
  }

  if (src.audioEventCursor !== undefined) {
    if (
      typeof src.audioEventCursor !== 'number' ||
      !Number.isInteger(src.audioEventCursor) ||
      src.audioEventCursor < 0
    ) {
      return { checkpoint: null, valid: false, reason: 'invalid_field_range', restoredFromBackup: false };
    }
  }

  // Schema v2 MUST carry a valid matching integrityChecksum (detects torn/corrupt writes)
  if (isV2) {
    if (typeof src.integrityChecksum !== 'string' || !src.integrityChecksum.startsWith('fnv64:')) {
      return { checkpoint: null, valid: false, reason: 'checksum_mismatch', restoredFromBackup: false };
    }
    const expected = computeCheckpointChecksum(src as Record<string, unknown>);
    if (src.integrityChecksum !== expected) {
      return { checkpoint: null, valid: false, reason: 'checksum_mismatch', restoredFromBackup: false };
    }
  }

  const normalized: StoryCheckpoint = {
    schemaVersion: CHECKPOINT_SCHEMA_VERSION,
    savedAtMs,
    worldSeed: src.worldSeed.trim(),
    state: src.state as CheckpointSafeState,
    mapId: typeof src.mapId === 'string' && src.mapId.length > 0 ? src.mapId : undefined,
    cellId: typeof src.cellId === 'string' && src.cellId.length > 0 ? src.cellId : undefined,
    rngPlacementSeed:
      typeof src.rngPlacementSeed === 'string' && src.rngPlacementSeed.length > 0
        ? src.rngPlacementSeed
        : src.worldSeed.trim(),
    audioEventCursor: src.audioEventCursor ?? src.triggeredEventIds.length,
    sessionGraphicsPreset: isGraphicsQualityPreset(src.sessionGraphicsPreset)
      ? src.sessionGraphicsPreset
      : undefined,
    routeS,
    maxRouteS,
    tripM,
    mileIndex,
    fuelL,
    elapsedActiveS,
    triggeredEventIds: [...new Set(src.triggeredEventIds)],
    completedMandatoryIds: [...new Set(src.completedMandatoryIds)],
    vehiclePose: {
      x: pose.x,
      y: pose.y,
      z: pose.z,
      yaw: pose.yaw,
      lateralOffsetM: pose.lateralOffsetM,
    },
  };
  normalized.integrityChecksum = computeCheckpointChecksum(
    normalized as unknown as Record<string, unknown>,
  );

  return {
    checkpoint: normalized,
    valid: true,
    reason: isV1 ? 'ok_migrated_v1' : 'ok',
    restoredFromBackup: false,
  };
}

/**
 * Strictly validates a persisted checkpoint payload (preserved Phase 08 API signature).
 */
export function validateCheckpoint(raw: unknown): StoryCheckpoint | null {
  return validateCheckpointDetailed(raw).checkpoint;
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

function getDefaultStorage(): StorageLike | null {
  if (typeof window === 'undefined' || !window.localStorage) return null;
  return window.localStorage;
}

function nowMs(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

/**
 * Safely publishes a versioned, checksummed Story Mode checkpoint with dual-slot backup preservation:
 * - Blocks unauthorized states (`STORY_CINEMATIC`, `ENDING`, `FAILED`, etc.) and records counter.
 * - Preserves the previous valid checkpoint in backup slot before updating primary so quota or torn writes
 *   never destroy the last known valid checkpoint.
 */
export function saveCheckpoint(
  checkpoint: Omit<StoryCheckpoint, 'schemaVersion' | 'savedAtMs' | 'integrityChecksum'> & {
    savedAtMs?: number;
  },
  storage: StorageLike | null = getDefaultStorage(),
  options?: { authorized?: boolean },
): boolean {
  const t0 = nowMs();
  if (options?.authorized === false || !ALLOWED_CHECKPOINT_STATES.has(checkpoint.state)) {
    checkpointDiagState.lastSaveStatus = 'blocked_unauthorized';
    checkpointDiagState.unauthorizedBlockedCount += 1;
    return false;
  }

  const candidateWithoutChecksum: StoryCheckpoint = {
    ...checkpoint,
    schemaVersion: CHECKPOINT_SCHEMA_VERSION,
    savedAtMs: checkpoint.savedAtMs ?? Date.now(),
    rngPlacementSeed: checkpoint.rngPlacementSeed ?? checkpoint.worldSeed,
    audioEventCursor: checkpoint.audioEventCursor ?? checkpoint.triggeredEventIds.length,
    triggeredEventIds: [...new Set(checkpoint.triggeredEventIds)],
    completedMandatoryIds: [...new Set(checkpoint.completedMandatoryIds)],
  };
  candidateWithoutChecksum.integrityChecksum = computeCheckpointChecksum(
    candidateWithoutChecksum as unknown as Record<string, unknown>,
  );

  const valid = validateCheckpointDetailed(candidateWithoutChecksum);
  if (!valid.valid || !valid.checkpoint || !storage) {
    checkpointDiagState.lastSaveStatus = 'validation_failed';
    checkpointDiagState.lastValidationReason = valid.reason;
    return false;
  }

  const serialized = JSON.stringify(valid.checkpoint);
  try {
    // Preserve previous valid primary record in backup slot before overwriting primary (atomic rollback safety!)
    const prevRaw = storage.getItem(CHECKPOINT_STORAGE_KEY);
    if (prevRaw) {
      try {
        const prevParsed = JSON.parse(prevRaw);
        if (validateCheckpointDetailed(prevParsed).valid) {
          storage.setItem(CHECKPOINT_BACKUP_STORAGE_KEY, prevRaw);
        }
      } catch {
        // Ignore corrupt previous primary
      }
    }

    storage.setItem(CHECKPOINT_STORAGE_KEY, serialized);
    checkpointDiagState.lastSaveStatus = 'saved';
    checkpointDiagState.lastSnapshotBytes = serialized.length;
    checkpointDiagState.lastSaveDurationMs = Number((nowMs() - t0).toFixed(2));
    return true;
  } catch {
    checkpointDiagState.lastSaveStatus = 'storage_quota_or_error';
    return false;
  }
}

/**
 * Loads and validates the last coherent persisted checkpoint.
 * If the primary slot is torn/corrupted, automatically falls back to the validated backup slot!
 */
export function loadCheckpointDetailed(
  storage: StorageLike | null = getDefaultStorage(),
): CheckpointValidationDetail {
  const t0 = nowMs();
  if (!storage) {
    return { checkpoint: null, valid: false, reason: 'empty', restoredFromBackup: false };
  }

  const tryKey = (key: string): CheckpointValidationDetail => {
    let raw: string | null = null;
    try {
      raw = storage.getItem(key);
    } catch {
      return { checkpoint: null, valid: false, reason: 'empty', restoredFromBackup: false };
    }
    if (!raw) {
      return { checkpoint: null, valid: false, reason: 'empty', restoredFromBackup: false };
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return { checkpoint: null, valid: false, reason: 'json_parse_error', restoredFromBackup: false };
    }
    return validateCheckpointDetailed(parsed);
  };

  const primary = tryKey(CHECKPOINT_STORAGE_KEY);
  if (primary.valid && primary.checkpoint) {
    checkpointDiagState.lastValidationReason = primary.reason;
    checkpointDiagState.lastRestoreDurationMs = Number((nowMs() - t0).toFixed(2));
    return primary;
  }

  if (primary.reason !== 'empty') {
    checkpointDiagState.corruptedRejectedCount += 1;
    checkpointDiagState.lastValidationReason = primary.reason;
  }

  // Fallback to backup slot if primary was torn/corrupted
  const backup = tryKey(CHECKPOINT_BACKUP_STORAGE_KEY);
  if (backup.valid && backup.checkpoint) {
    checkpointDiagState.backupRecoveryCount += 1;
    checkpointDiagState.lastValidationReason = backup.reason;
    checkpointDiagState.lastRestoreDurationMs = Number((nowMs() - t0).toFixed(2));
    return {
      ...backup,
      restoredFromBackup: true,
    };
  }

  if (backup.reason !== 'empty') {
    checkpointDiagState.corruptedRejectedCount += 1;
  }
  return primary;
}

export function loadCheckpoint(
  storage: StorageLike | null = getDefaultStorage(),
): StoryCheckpoint | null {
  return loadCheckpointDetailed(storage).checkpoint;
}

export function clearCheckpoint(storage: StorageLike | null = getDefaultStorage()): void {
  if (!storage) return;
  try {
    storage.removeItem(CHECKPOINT_STORAGE_KEY);
    storage.removeItem(CHECKPOINT_BACKUP_STORAGE_KEY);
  } catch {
    // Ignore storage errors silently
  }
}

export function hasValidCheckpoint(storage: StorageLike | null = getDefaultStorage()): boolean {
  return loadCheckpoint(storage) !== null;
}

/**
 * Resolves the active graphics quality preset after checkpoint restoration:
 * - On a **fresh application boot**, ALWAYS returns `'medium'` (`DEFAULT_BOOT_QUALITY_PRESET`)
 *   even if the checkpoint recorded `ultimate` or `low`.
 * - Within the **same session**, preserves the user's `currentSessionPreset` without silently
 *   overriding it from the checkpoint!
 */
export function resolveGraphicsPresetForCheckpointRestore(params: {
  readonly isFreshApplicationBoot: boolean;
  readonly currentSessionPreset: GraphicsQualityPreset;
}): GraphicsQualityPreset {
  if (params.isFreshApplicationBoot) {
    return DEFAULT_BOOT_QUALITY_PRESET;
  }
  return params.currentSessionPreset;
}

/**
 * Creates a validated, checksummed in-memory rollback snapshot for `SceneTransactionManager` (FRE-25/38).
 * Contains pure deterministic data only — zero GPU handles, zero workers, zero Three.js objects.
 */
export function createTransactionRollbackSnapshot(
  input: Omit<TransactionRollbackSnapshot, 'integrityChecksum'>,
): TransactionRollbackSnapshot {
  if (containsForbiddenRuntimeHandle(input)) {
    throw new Error('TransactionRollbackSnapshot MUST NOT contain GPU objects or live worker handles.');
  }
  const deduplicatedTriggered = [...new Set(input.triggeredEventIds)];
  const deduplicatedMandatory = [...new Set(input.completedMandatoryIds)];
  const base = {
    ...input,
    triggeredEventIds: deduplicatedTriggered,
    completedMandatoryIds: deduplicatedMandatory,
  };
  return {
    ...base,
    integrityChecksum: computeCheckpointChecksum(base as unknown as Record<string, unknown>),
  };
}

export function verifyTransactionRollbackSnapshot(snapshot: TransactionRollbackSnapshot): boolean {
  if (!snapshot || typeof snapshot !== 'object') return false;
  if (containsForbiddenRuntimeHandle(snapshot)) return false;
  const expected = computeCheckpointChecksum(snapshot as unknown as Record<string, unknown>);
  return snapshot.integrityChecksum === expected;
}

/**
 * Computes which story event IDs are genuinely new vs already triggered on checkpoint restoration,
 * guaranteeing `replayDuplicateCount === 0` (no duplicate one-shot story events or repeated rewards).
 */
export function filterNewStoryEventsAfterRestore(
  restoredTriggeredIds: readonly string[],
  candidateEventIds: readonly string[],
): { readonly toFire: readonly string[]; readonly skippedAlreadyTriggered: readonly string[] } {
  const seen = new Set(restoredTriggeredIds);
  const toFire: string[] = [];
  const skippedAlreadyTriggered: string[] = [];
  for (const id of candidateEventIds) {
    if (seen.has(id)) {
      skippedAlreadyTriggered.push(id);
    } else {
      seen.add(id);
      toFire.push(id);
    }
  }
  return { toFire, skippedAlreadyTriggered };
}
