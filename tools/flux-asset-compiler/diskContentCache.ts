import crypto from 'node:crypto';
import fsp from 'node:fs/promises';
import path from 'node:path';

export interface CompilerCacheKeyInput {
  readonly sourceSha256: string;
  readonly compilerVersion: string;
  readonly codecVersions: Readonly<Record<string, string>>;
  readonly preset: string;
  readonly presetPolicyJson: string;
  readonly variantId: string;
  readonly extraConfigJson?: string;
  readonly dependencyHashes: readonly string[];
}

export interface DiskCacheEntryMeta {
  readonly cacheKey: string;
  readonly payloadSha256: string;
  readonly byteLength: number;
  readonly format: string;
  readonly metadata: Record<string, unknown>;
}

export interface BuildJournalState {
  readonly compilerVersion: string;
  readonly masterDirCanonical: string;
  readonly outDirCanonical: string;
  readonly completedTaskIds: Record<string, { payloadSha256: string; byteLength: number; relativePath: string; artifactJson: string }>;
  readonly failedTaskIds: Record<string, string>;
  readonly blockedTaskIds: Record<string, string>;
}

let tempCounter = 1;

/**
 * Atomically writes bytes to `targetPath` via a sibling `.tmp.<pid>.<seq>` file,
 * verifies written byte length and SHA-256, and renames into place (FRE-03 / FRE-28).
 * Prevents half-written or corrupt artifacts from ever appearing as valid outputs.
 */
export async function writeFileAtomicVerified(
  targetPath: string,
  bytes: Uint8Array | string,
  expectedSha256?: string,
): Promise<{ sha256: string; byteLength: number }> {
  const dir = path.dirname(targetPath);
  await fsp.mkdir(dir, { recursive: true });

  const buf = typeof bytes === 'string' ? Buffer.from(bytes, 'utf8') : Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const actualSha = crypto.createHash('sha256').update(buf).digest('hex');
  if (expectedSha256 && actualSha.toLowerCase() !== expectedSha256.toLowerCase()) {
    throw new Error(
      `Atomic write SHA-256 mismatch for "${targetPath}" (expected=${expectedSha256}, actual=${actualSha}).`,
    );
  }

  const tmpPath = `${targetPath}.tmp.${process.pid}.${tempCounter++}`;
  try {
    const fh = await fsp.open(tmpPath, 'w');
    try {
      await fh.writeFile(buf);
      await fh.sync();
    } finally {
      await fh.close();
    }

    // Verify temp file size before atomic publish
    const st = await fsp.stat(tmpPath);
    if (st.size !== buf.byteLength) {
      throw new Error(`Temp file size mismatch (${st.size} !== ${buf.byteLength}).`);
    }

    await fsp.rename(tmpPath, targetPath);
    return { sha256: actualSha, byteLength: buf.byteLength };
  } catch (err) {
    await fsp.rm(tmpPath, { force: true }).catch(() => {});
    throw err;
  }
}

/**
 * Deterministic SHA-256 cache key (excludes timestamps so repeat builds match byte-for-byte).
 */
export function computeCompilerCacheKey(input: CompilerCacheKeyInput): string {
  const canonicalCodecEntries = Object.entries(input.codecVersions)
    .sort(([a], [b]) => a.localeCompare(b));
  const payload = JSON.stringify({
    sourceSha256: input.sourceSha256.toLowerCase(),
    compilerVersion: input.compilerVersion,
    codecVersions: canonicalCodecEntries,
    preset: input.preset,
    presetPolicyJson: input.presetPolicyJson,
    variantId: input.variantId,
    extraConfigJson: input.extraConfigJson ?? '',
    dependencyHashes: [...input.dependencyHashes].sort(),
  });
  return crypto.createHash('sha256').update(payload).digest('hex');
}

/**
 * Offline content-addressed compiler disk cache with corruption detection & quarantine (FRE-28).
 */
export class CompilerDiskCache {
  private readonly cacheRoot: string;
  private hits = 0;
  private misses = 0;
  private corruptedCount = 0;

  constructor(cacheRoot: string) {
    this.cacheRoot = path.resolve(cacheRoot);
  }

  private getMetaPath(cacheKey: string): string {
    return path.join(this.cacheRoot, 'index', cacheKey.slice(0, 2), `${cacheKey}.json`);
  }

  private getBlobPath(payloadSha256: string, ext: string): string {
    return path.join(this.cacheRoot, 'blobs', payloadSha256.slice(0, 2), `${payloadSha256}.${ext}`);
  }

  public async hasValidEntry(cacheKey: string): Promise<boolean> {
    const res = await this.get(cacheKey);
    return res !== null;
  }

  /**
   * Reads and verifies cached artifact bytes + metadata; automatically quarantines corrupted blobs.
   */
  public async get(
    cacheKey: string,
  ): Promise<{ meta: DiskCacheEntryMeta; bytes: Uint8Array } | null> {
    const metaPath = this.getMetaPath(cacheKey);
    try {
      const rawMeta = await fsp.readFile(metaPath, 'utf8');
      const meta = JSON.parse(rawMeta) as DiskCacheEntryMeta;
      if (meta.cacheKey !== cacheKey || !meta.payloadSha256 || !Number.isSafeInteger(meta.byteLength)) {
        this.corruptedCount += 1;
        await fsp.rm(metaPath, { force: true }).catch(() => {});
        this.misses += 1;
        return null;
      }

      const blobPath = this.getBlobPath(meta.payloadSha256, meta.format);
      const rawBytes = await fsp.readFile(blobPath);
      const actualSha = crypto.createHash('sha256').update(rawBytes).digest('hex');
      if (rawBytes.byteLength !== meta.byteLength || actualSha !== meta.payloadSha256.toLowerCase()) {
        // Corrupt cache entry: quarantine and treat as miss so compiler safely rebuilds!
        this.corruptedCount += 1;
        await fsp.rm(metaPath, { force: true }).catch(() => {});
        await fsp.rm(blobPath, { force: true }).catch(() => {});
        this.misses += 1;
        return null;
      }

      this.hits += 1;
      return {
        meta,
        bytes: new Uint8Array(rawBytes.buffer, rawBytes.byteOffset, rawBytes.byteLength),
      };
    } catch {
      this.misses += 1;
      return null;
    }
  }

  public async put(
    cacheKey: string,
    format: string,
    bytes: Uint8Array,
    metadata: Record<string, unknown>,
  ): Promise<DiskCacheEntryMeta> {
    const sha256 = crypto.createHash('sha256').update(bytes).digest('hex');
    const blobPath = this.getBlobPath(sha256, format);

    // Avoid redundant blob rewrite if exact verified blob already exists
    let blobExistsValid = false;
    try {
      const st = await fsp.stat(blobPath);
      if (st.size === bytes.byteLength) {
        const existing = await fsp.readFile(blobPath);
        if (crypto.createHash('sha256').update(existing).digest('hex') === sha256) {
          blobExistsValid = true;
        }
      }
    } catch {
      blobExistsValid = false;
    }

    if (!blobExistsValid) {
      await writeFileAtomicVerified(blobPath, bytes, sha256);
    }

    const meta: DiskCacheEntryMeta = {
      cacheKey,
      payloadSha256: sha256,
      byteLength: bytes.byteLength,
      format,
      metadata,
    };
    await writeFileAtomicVerified(this.getMetaPath(cacheKey), JSON.stringify(meta, null, 2));
    return meta;
  }

  public getStats(): { hits: number; misses: number; corruptedCount: number } {
    return {
      hits: this.hits,
      misses: this.misses,
      corruptedCount: this.corruptedCount,
    };
  }
}

/**
 * Atomic per-artifact build journal enabling safe `resume` after interruption (FRE-03 / FRE-32).
 */
export class BuildResumeJournal {
  private readonly journalPath: string;
  private state: BuildJournalState;

  constructor(cacheDir: string, masterDirCanonical: string, outDirCanonical: string, compilerVersion: string) {
    this.journalPath = path.join(path.resolve(cacheDir), 'build-journal.json');
    this.state = {
      compilerVersion,
      masterDirCanonical,
      outDirCanonical,
      completedTaskIds: {},
      failedTaskIds: {},
      blockedTaskIds: {},
    };
  }

  public async loadIfCompatible(): Promise<boolean> {
    try {
      const raw = await fsp.readFile(this.journalPath, 'utf8');
      const parsed = JSON.parse(raw) as BuildJournalState;
      if (
        parsed.compilerVersion === this.state.compilerVersion &&
        parsed.masterDirCanonical === this.state.masterDirCanonical &&
        parsed.outDirCanonical === this.state.outDirCanonical
      ) {
        this.state = parsed;
        return true;
      }
      return false;
    } catch {
      return false;
    }
  }

  public getCompleted(taskId: string) {
    return this.state.completedTaskIds[taskId] ?? null;
  }

  public async recordCompleted(
    taskId: string,
    record: { payloadSha256: string; byteLength: number; relativePath: string; artifactJson: string },
  ): Promise<void> {
    this.state.completedTaskIds[taskId] = record;
    delete this.state.failedTaskIds[taskId];
    delete this.state.blockedTaskIds[taskId];
    await this.flush();
  }

  public async recordFailed(taskId: string, reason: string): Promise<void> {
    this.state.failedTaskIds[taskId] = reason;
    await this.flush();
  }

  public async recordBlocked(taskId: string, reason: string): Promise<void> {
    this.state.blockedTaskIds[taskId] = reason;
    await this.flush();
  }

  public async flush(): Promise<void> {
    await writeFileAtomicVerified(this.journalPath, JSON.stringify(this.state, null, 2));
  }

  public async clear(): Promise<void> {
    await fsp.rm(this.journalPath, { force: true }).catch(() => {});
  }
}
