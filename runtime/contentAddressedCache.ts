import type { GraphicsQualityPreset } from '../rendering/graphicsPresets';
import type { AssetApprovalState, AssetRepresentationClass } from '../assets/assetRegistry';

export interface ContentCacheKeyComponents {
  readonly contentSha256: string;
  readonly schemaVersion: string;
  readonly toolVersion: string;
  readonly decoderVersion: string;
}

export interface RuntimeObjectSemanticKeyComponents {
  readonly contentSha256: string;
  readonly assetId: string;
  readonly role: string;
  readonly colorSpace: string;
  readonly samplerKey: string;
  readonly representationClass: AssetRepresentationClass;
  readonly preset: GraphicsQualityPreset;
  readonly materialFlags?: string;
}

export interface ContentCacheEntryMetadata {
  readonly payloadKey: string;
  readonly contentSha256: string;
  readonly byteLength: number;
  readonly schemaVersion: string;
  readonly toolVersion: string;
  readonly decoderVersion: string;
  readonly manifestRevision: number;
  /** Approval & license metadata are strictly advisory records; cache NEVER promotes unapproved assets! */
  readonly approvalStateAtWrite: AssetApprovalState;
  readonly storedAtMs: number;
  lastAccessedAtMs: number;
  readonly dependencyHashes: readonly string[];
}

export interface StoredCacheRecord {
  readonly metadata: ContentCacheEntryMetadata;
  readonly bytes: Uint8Array;
}

export interface ContentCacheStorageAdapter {
  readonly adapterName: string;
  isAvailable(): boolean;
  get(payloadKey: string): Promise<StoredCacheRecord | null>;
  put(payloadKey: string, record: StoredCacheRecord): Promise<{ ok: boolean; quotaExceeded?: boolean; error?: string }>;
  delete(payloadKey: string): Promise<void>;
  listKeys(): Promise<string[]>;
  clear(): Promise<void>;
}

export interface ContentCacheDiagnostics {
  readonly adapterName: string;
  readonly storageAvailable: boolean;
  readonly maxDiskBytes: number;
  readonly estimatedDiskBytes: number;
  readonly entryCount: number;
  readonly diskHits: number;
  readonly diskMisses: number;
  readonly bytesReused: number;
  readonly quarantinedCount: number;
  readonly quotaFailureCount: number;
  readonly invalidationCount: number;
  readonly totalVerificationMs: number;
}

export type HashVerifyFn = (bytes: Uint8Array) => Promise<string>;

/**
 * Pure deterministic JS SHA-256 fallback (FIPS 180-4) used when WebCrypto `crypto.subtle`
 * is unavailable (e.g., insecure HTTP origins or constrained runtimes).
 * Zero Node.js imports so browser bundle remains 100% platform-agnostic.
 */
const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

export function sha256HexSync(data: Uint8Array): string {
  const bitLen = data.byteLength * 8;
  const paddedLen = Math.ceil((data.byteLength + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(data, 0);
  padded[data.byteLength] = 0x80;
  const dv = new DataView(padded.buffer);
  const hi = Math.floor(bitLen / 0x100000000);
  const lo = bitLen >>> 0;
  dv.setUint32(paddedLen - 8, hi, false);
  dv.setUint32(paddedLen - 4, lo, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;

  const w = new Uint32Array(64);
  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) {
      w[i] = dv.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i++) {
      const s0 = ((w[i - 15] >>> 7) | (w[i - 15] << 25)) ^ ((w[i - 15] >>> 18) | (w[i - 15] << 14)) ^ (w[i - 15] >>> 3);
      const s1 = ((w[i - 2] >>> 17) | (w[i - 2] << 15)) ^ ((w[i - 2] >>> 19) | (w[i - 2] << 13)) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let i = 0; i < 64; i++) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  return [h0, h1, h2, h3, h4, h5, h6, h7]
    .map((v) => v.toString(16).padStart(8, '0'))
    .join('');
}

export async function sha256HexAsync(bytes: Uint8Array): Promise<string> {
  if (typeof crypto !== 'undefined' && crypto.subtle && typeof crypto.subtle.digest === 'function') {
    // Note (FRE-32): WebCrypto digest consumes a whole ArrayBuffer view; callers must account peak bytes.
    const viewCopy = bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength
      ? bytes
      : bytes.slice();
    const digest = await crypto.subtle.digest('SHA-256', viewCopy as unknown as BufferSource);
    const arr = new Uint8Array(digest);
    let hex = '';
    for (let i = 0; i < arr.length; i++) {
      hex += arr[i].toString(16).padStart(2, '0');
    }
    return hex;
  }
  return sha256HexSync(bytes);
}

export function buildPayloadCacheKey(parts: ContentCacheKeyComponents): string {
  return [
    'v1',
    parts.contentSha256.toLowerCase(),
    parts.schemaVersion,
    parts.toolVersion,
    parts.decoderVersion,
  ].join(':');
}

/**
 * Semantic runtime object cache key (FRE-28).
 * Guarantees that identical physical bytes used for different roles, color spaces, samplers,
 * representations, or material flags NEVER alias to the same GPU object!
 */
export function buildRuntimeSemanticObjectKey(parts: RuntimeObjectSemanticKeyComponents): string {
  return [
    parts.contentSha256.toLowerCase(),
    parts.assetId,
    parts.role,
    parts.colorSpace,
    parts.samplerKey,
    parts.representationClass,
    parts.preset,
    parts.materialFlags ?? 'default',
  ].join('|');
}

/**
 * In-memory bounded storage adapter (deterministic tests, private-browsing fallback, headless mode).
 */
export class InMemoryContentCacheStorage implements ContentCacheStorageAdapter {
  public readonly adapterName = 'memory_fallback';
  private readonly store = new Map<string, StoredCacheRecord>();
  private readonly maxBytes: number;
  private simulateQuotaExceeded = false;
  private available = true;

  constructor(options?: { maxBytes?: number; available?: boolean }) {
    this.maxBytes = options?.maxBytes ?? 64 * 1024 * 1024;
    this.available = options?.available ?? true;
  }

  public setSimulateQuotaExceeded(flag: boolean): void {
    this.simulateQuotaExceeded = flag;
  }

  public setAvailable(flag: boolean): void {
    this.available = flag;
  }

  public isAvailable(): boolean {
    return this.available;
  }

  public async get(payloadKey: string): Promise<StoredCacheRecord | null> {
    if (!this.available) return null;
    const hit = this.store.get(payloadKey);
    if (!hit) return null;
    // Return a defensive copy of metadata + bytes view
    return {
      metadata: { ...hit.metadata },
      bytes: hit.bytes,
    };
  }

  public async put(
    payloadKey: string,
    record: StoredCacheRecord,
  ): Promise<{ ok: boolean; quotaExceeded?: boolean; error?: string }> {
    if (!this.available) {
      return { ok: false, error: 'Storage unavailable (private mode or disabled).' };
    }
    if (this.simulateQuotaExceeded) {
      return { ok: false, quotaExceeded: true, error: 'QuotaExceededError (simulated).' };
    }
    let currentBytes = 0;
    for (const [k, v] of this.store.entries()) {
      if (k !== payloadKey) currentBytes += v.bytes.byteLength;
    }
    if (currentBytes + record.bytes.byteLength > this.maxBytes) {
      return {
        ok: false,
        quotaExceeded: true,
        error: `Storage quota exceeded (${currentBytes + record.bytes.byteLength} > ${this.maxBytes}).`,
      };
    }
    this.store.set(payloadKey, {
      metadata: { ...record.metadata },
      bytes: new Uint8Array(record.bytes),
    });
    return { ok: true };
  }

  public async delete(payloadKey: string): Promise<void> {
    this.store.delete(payloadKey);
  }

  public async listKeys(): Promise<string[]> {
    return Array.from(this.store.keys());
  }

  public async clear(): Promise<void> {
    this.store.clear();
  }

  /** Test-only helper to inject corruption into stored bytes without updating metadata. */
  public corruptEntryForTest(payloadKey: string, corruptedBytes: Uint8Array): void {
    const existing = this.store.get(payloadKey);
    if (existing) {
      this.store.set(payloadKey, {
        metadata: existing.metadata,
        bytes: corruptedBytes,
      });
    }
  }
}

/**
 * Browser Cache API adapter with graceful private-mode / quota handling (FRE-28).
 * Falls back transparently when Cache API is unavailable.
 */
export class BrowserCacheApiStorage implements ContentCacheStorageAdapter {
  public readonly adapterName = 'browser_cache_api';
  private readonly cacheName: string;
  private readonly metaIndex = new Map<string, ContentCacheEntryMetadata>();

  constructor(cacheName = 'flux-runtime-content-cache-v1') {
    this.cacheName = cacheName;
  }

  public isAvailable(): boolean {
    return typeof caches !== 'undefined' && typeof Response !== 'undefined';
  }

  private toUrl(payloadKey: string): string {
    return `https://flux-cache.local/${encodeURIComponent(payloadKey)}`;
  }

  public async get(payloadKey: string): Promise<StoredCacheRecord | null> {
    if (!this.isAvailable()) return null;
    try {
      const cache = await caches.open(this.cacheName);
      const resp = await cache.match(this.toUrl(payloadKey));
      if (!resp) return null;
      const metaHeader = resp.headers.get('X-Flux-Cache-Meta');
      const metadata: ContentCacheEntryMetadata | null = metaHeader
        ? (JSON.parse(metaHeader) as ContentCacheEntryMetadata)
        : (this.metaIndex.get(payloadKey) ?? null);
      if (!metadata) return null;
      const buf = await resp.arrayBuffer();
      return { metadata, bytes: new Uint8Array(buf) };
    } catch {
      return null;
    }
  }

  public async put(
    payloadKey: string,
    record: StoredCacheRecord,
  ): Promise<{ ok: boolean; quotaExceeded?: boolean; error?: string }> {
    if (!this.isAvailable()) {
      return { ok: false, error: 'Browser Cache API unavailable.' };
    }
    try {
      const cache = await caches.open(this.cacheName);
      const copy = new Uint8Array(record.bytes.byteLength);
      copy.set(record.bytes);
      const resp = new Response(copy.buffer, {
        headers: {
          'Content-Type': 'application/octet-stream',
          'X-Flux-Cache-Meta': JSON.stringify(record.metadata),
        },
      });
      await cache.put(this.toUrl(payloadKey), resp);
      this.metaIndex.set(payloadKey, record.metadata);
      return { ok: true };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const quotaExceeded = /quota/i.test(msg);
      return { ok: false, quotaExceeded, error: msg };
    }
  }

  public async delete(payloadKey: string): Promise<void> {
    this.metaIndex.delete(payloadKey);
    if (!this.isAvailable()) return;
    try {
      const cache = await caches.open(this.cacheName);
      await cache.delete(this.toUrl(payloadKey));
    } catch {
      // Ignore storage teardown errors
    }
  }

  public async listKeys(): Promise<string[]> {
    return Array.from(this.metaIndex.keys());
  }

  public async clear(): Promise<void> {
    this.metaIndex.clear();
    if (!this.isAvailable()) return;
    try {
      await caches.delete(this.cacheName);
    } catch {
      // Ignore
    }
  }
}

/**
 * Runtime Content-Addressed Cache Manager (FRE-28).
 *
 * - Separates physical byte payload caching (keyed by SHA-256 + schema/tool/decoder versions)
 *   from semantic GPU object keys (role + colorSpace + sampler + preset).
 * - Always verifies byte length AND SHA-256 before returning cached bytes.
 * - Quarantines corrupted entries automatically and forces re-fetch.
 * - Never promotes cached payloads to `approved`; callers MUST still enforce `AssetRegistry` approval.
 * - Enforces bounded disk LRU independently of RAM/VRAM eviction (`ResourceLifecycleManager`).
 * - Supports manifest revision invalidation without disrupting active in-use leases.
 */
export class ContentAddressedCache {
  private readonly storage: ContentCacheStorageAdapter;
  private readonly maxDiskBytes: number;
  private readonly hashFn: HashVerifyFn;
  private readonly nowMs: () => number;

  private readonly lruIndex = new Map<string, ContentCacheEntryMetadata>();
  private readonly logicalToPayloadKey = new Map<string, string>();
  private readonly quarantinedKeys = new Set<string>();

  private estimatedDiskBytes = 0;
  private diskHits = 0;
  private diskMisses = 0;
  private bytesReused = 0;
  private quotaFailureCount = 0;
  private invalidationCount = 0;
  private totalVerificationMs = 0;

  constructor(options?: {
    storage?: ContentCacheStorageAdapter;
    maxDiskBytes?: number;
    hashFn?: HashVerifyFn;
    nowMs?: () => number;
  }) {
    this.maxDiskBytes = options?.maxDiskBytes ?? 96 * 1024 * 1024;
    this.storage =
      options?.storage ??
      (typeof caches !== 'undefined'
        ? new BrowserCacheApiStorage()
        : new InMemoryContentCacheStorage({ maxBytes: this.maxDiskBytes }));
    this.hashFn = options?.hashFn ?? sha256HexAsync;
    this.nowMs =
      options?.nowMs ??
      (() => (typeof performance !== 'undefined' ? performance.now() : Date.now()));
  }

  public isQuarantined(payloadKey: string): boolean {
    return this.quarantinedKeys.has(payloadKey);
  }

  public clearQuarantine(payloadKey: string): void {
    this.quarantinedKeys.delete(payloadKey);
  }

  /**
   * Stores a verified payload in the content-addressed cache after confirming byte length
   * and SHA-256 match, evicting LRU disk entries if needed.
   */
  public async putVerifiedPayload(
    keyParts: ContentCacheKeyComponents,
    bytes: Uint8Array,
    options: {
      logicalAssetId?: string;
      manifestRevision: number;
      approvalState: AssetApprovalState;
      dependencyHashes?: readonly string[];
      signal?: AbortSignal;
    },
  ): Promise<{ stored: boolean; payloadKey: string; quotaExceeded?: boolean; error?: string }> {
    const payloadKey = buildPayloadCacheKey(keyParts);
    if (options.signal?.aborted) {
      return { stored: false, payloadKey, error: 'Aborted before cache write.' };
    }
    if (!this.storage.isAvailable()) {
      return { stored: false, payloadKey, error: 'Cache storage unavailable.' };
    }

    const t0 = this.nowMs();
    const actualSha = await this.hashFn(bytes);
    this.totalVerificationMs += Math.max(0, this.nowMs() - t0);

    if (actualSha.toLowerCase() !== keyParts.contentSha256.toLowerCase()) {
      this.quarantinedKeys.add(payloadKey);
      return {
        stored: false,
        payloadKey,
        error: `Refusing to cache payload with mismatched SHA-256 (expected=${keyParts.contentSha256}, actual=${actualSha}).`,
      };
    }

    if (bytes.byteLength > this.maxDiskBytes) {
      this.quotaFailureCount += 1;
      return {
        stored: false,
        payloadKey,
        quotaExceeded: true,
        error: `Single payload (${bytes.byteLength} B) exceeds maxDiskBytes (${this.maxDiskBytes} B).`,
      };
    }

    // Evict LRU disk entries until this payload fits
    await this.evictDiskLruToFit(bytes.byteLength, payloadKey);

    const now = this.nowMs();
    const metadata: ContentCacheEntryMetadata = {
      payloadKey,
      contentSha256: keyParts.contentSha256.toLowerCase(),
      byteLength: bytes.byteLength,
      schemaVersion: keyParts.schemaVersion,
      toolVersion: keyParts.toolVersion,
      decoderVersion: keyParts.decoderVersion,
      manifestRevision: options.manifestRevision,
      approvalStateAtWrite: options.approvalState,
      storedAtMs: now,
      lastAccessedAtMs: now,
      dependencyHashes: [...(options.dependencyHashes ?? [])],
    };

    const res = await this.storage.put(payloadKey, { metadata, bytes });
    if (!res.ok) {
      if (res.quotaExceeded) {
        this.quotaFailureCount += 1;
      }
      return { stored: false, payloadKey, quotaExceeded: res.quotaExceeded, error: res.error };
    }

    const prev = this.lruIndex.get(payloadKey);
    if (prev) {
      this.estimatedDiskBytes = Math.max(0, this.estimatedDiskBytes - prev.byteLength);
    }
    this.lruIndex.set(payloadKey, metadata);
    this.estimatedDiskBytes += bytes.byteLength;
    this.quarantinedKeys.delete(payloadKey);

    if (options.logicalAssetId) {
      this.logicalToPayloadKey.set(
        `${options.logicalAssetId}@r${options.manifestRevision}`,
        payloadKey,
      );
    }

    return { stored: true, payloadKey };
  }

  /**
   * Retrieves a payload ONLY after verifying exact byte length and SHA-256 digest.
   * Corrupted entries are deleted, quarantined, and reported as a miss.
   */
  public async getVerifiedPayload(
    keyParts: ContentCacheKeyComponents,
    options?: {
      expectedByteLength?: number;
      signal?: AbortSignal;
    },
  ): Promise<{
    hit: boolean;
    payloadKey: string;
    bytes: Uint8Array | null;
    metadata: ContentCacheEntryMetadata | null;
    quarantinedCorrupt?: boolean;
  }> {
    const payloadKey = buildPayloadCacheKey(keyParts);
    if (options?.signal?.aborted || !this.storage.isAvailable() || this.quarantinedKeys.has(payloadKey)) {
      this.diskMisses += 1;
      return { hit: false, payloadKey, bytes: null, metadata: null };
    }

    const record = await this.storage.get(payloadKey);
    if (!record) {
      this.diskMisses += 1;
      return { hit: false, payloadKey, bytes: null, metadata: null };
    }

    // Verify expected byte length before hashing
    if (
      record.bytes.byteLength !== record.metadata.byteLength ||
      (options?.expectedByteLength !== undefined && record.bytes.byteLength !== options.expectedByteLength)
    ) {
      await this.quarantineAndPurge(payloadKey);
      this.diskMisses += 1;
      return { hit: false, payloadKey, bytes: null, metadata: null, quarantinedCorrupt: true };
    }

    const t0 = this.nowMs();
    const actualSha = await this.hashFn(record.bytes);
    this.totalVerificationMs += Math.max(0, this.nowMs() - t0);

    if (actualSha.toLowerCase() !== keyParts.contentSha256.toLowerCase()) {
      await this.quarantineAndPurge(payloadKey);
      this.diskMisses += 1;
      return { hit: false, payloadKey, bytes: null, metadata: null, quarantinedCorrupt: true };
    }

    // Update LRU recency
    const tracked = this.lruIndex.get(payloadKey);
    if (tracked) {
      tracked.lastAccessedAtMs = this.nowMs();
      this.lruIndex.delete(payloadKey);
      this.lruIndex.set(payloadKey, tracked);
    }

    this.diskHits += 1;
    this.bytesReused += record.bytes.byteLength;
    return {
      hit: true,
      payloadKey,
      bytes: record.bytes,
      metadata: record.metadata,
    };
  }

  /**
   * Invalidates cached manifest index entries older than `minRevision` while allowing
   * active in-memory leases to keep running cleanly.
   */
  public async invalidateStaleRevisions(
    minRevision: number,
    activeProtectedPayloadKeys?: ReadonlySet<string>,
  ): Promise<number> {
    let removed = 0;
    for (const [key, meta] of Array.from(this.lruIndex.entries())) {
      if (meta.manifestRevision < minRevision && !activeProtectedPayloadKeys?.has(key)) {
        await this.storage.delete(key);
        this.lruIndex.delete(key);
        this.estimatedDiskBytes = Math.max(0, this.estimatedDiskBytes - meta.byteLength);
        removed += 1;
      }
    }
    this.invalidationCount += removed;
    return removed;
  }

  private async quarantineAndPurge(payloadKey: string): Promise<void> {
    this.quarantinedKeys.add(payloadKey);
    const meta = this.lruIndex.get(payloadKey);
    if (meta) {
      this.estimatedDiskBytes = Math.max(0, this.estimatedDiskBytes - meta.byteLength);
      this.lruIndex.delete(payloadKey);
    }
    await this.storage.delete(payloadKey);
  }

  private async evictDiskLruToFit(incomingBytes: number, preserveKey: string): Promise<void> {
    while (this.estimatedDiskBytes + incomingBytes > this.maxDiskBytes && this.lruIndex.size > 0) {
      let oldestKey: string | null = null;
      let oldestTime = Number.POSITIVE_INFINITY;
      for (const [k, meta] of this.lruIndex.entries()) {
        if (k === preserveKey) continue;
        if (meta.lastAccessedAtMs < oldestTime) {
          oldestTime = meta.lastAccessedAtMs;
          oldestKey = k;
        }
      }
      if (!oldestKey) break;
      const meta = this.lruIndex.get(oldestKey)!;
      await this.storage.delete(oldestKey);
      this.lruIndex.delete(oldestKey);
      this.estimatedDiskBytes = Math.max(0, this.estimatedDiskBytes - meta.byteLength);
    }
  }

  public getDiagnostics(): ContentCacheDiagnostics {
    return {
      adapterName: this.storage.adapterName,
      storageAvailable: this.storage.isAvailable(),
      maxDiskBytes: this.maxDiskBytes,
      estimatedDiskBytes: this.estimatedDiskBytes,
      entryCount: this.lruIndex.size,
      diskHits: this.diskHits,
      diskMisses: this.diskMisses,
      bytesReused: this.bytesReused,
      quarantinedCount: this.quarantinedKeys.size,
      quotaFailureCount: this.quotaFailureCount,
      invalidationCount: this.invalidationCount,
      totalVerificationMs: Number(this.totalVerificationMs.toFixed(2)),
    };
  }
}
