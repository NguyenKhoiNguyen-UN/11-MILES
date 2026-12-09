export type GpuTimerStatus = 'supported' | 'unsupported' | 'disjoint_skipped';

export interface BenchmarkFrameSample {
  frameMs: number;
  simCpuMs: number;
  streamingCpuMs: number;
  renderCpuMs: number;
  gpuMs: number | null;
  drawCalls: number;
  triangles: number;
  geometries: number;
  textures: number;
  activeChunks: number;
  audioVoices: number;
  mirrorUpdates: number;
  shadowUpdates: number;
}

export interface BenchmarkSessionMeta {
  sceneLabel: string;
  qualityPreset: string;
  vhsEnabled: boolean;
  adaptiveResolution: boolean;
  renderScale: number;
  internalWidth: number;
  internalHeight: number;
  gpuRenderer: string;
  isSoftwareGl: boolean;
  vehicleAssetSource: string;
}

export interface BenchmarkSummarySnapshot {
  running: boolean;
  startedAtIso: string | null;
  durationS: number;
  sampleCount: number;
  capacity: number;
  avgFps: number;
  meanFrameMs: number;
  medianFrameMs: number;
  p95FrameMs: number;
  p99FrameMs: number;
  /** Documented definition: 1000 / mean(slowest 1% of recorded frame times) */
  onePercentLowFps: number;
  longFrameCount: number; // > 33.33 ms (< 30 FPS)
  spikeFrameCount: number; // > 50.00 ms (< 20 FPS)
  avgSimCpuMs: number;
  avgStreamingCpuMs: number;
  avgRenderCpuMs: number;
  gpuTimerStatus: GpuTimerStatus;
  avgGpuMs: number | null;
  gpuSampleCount: number;
  gpuDisjointCount: number;
  avgDrawCalls: number;
  peakDrawCalls: number;
  avgTriangles: number;
  peakTriangles: number;
  lastGeometries: number;
  lastTextures: number;
  lastActiveChunks: number;
  lastAudioVoices: number;
  totalMirrorUpdates: number;
  totalShadowUpdates: number;
  meta: BenchmarkSessionMeta;
}

const DEFAULT_META: BenchmarkSessionMeta = {
  sceneLabel: 'unset',
  qualityPreset: 'high',
  vhsEnabled: true,
  adaptiveResolution: true,
  renderScale: 1.0,
  internalWidth: 0,
  internalHeight: 0,
  gpuRenderer: 'unknown',
  isSoftwareGl: false,
  vehicleAssetSource: 'loading',
};

/**
 * Pure percentile computation on a pre-sorted ascending numeric array.
 */
export function computeSortedPercentile(sorted: readonly number[], percentile01: number): number {
  if (sorted.length === 0) return 0;
  const clamped = Math.max(0, Math.min(1, percentile01));
  const idx = Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * clamped));
  return sorted[idx];
}

/**
 * Documented 1% low FPS definition:
 * Sort recorded frame times ascending, take the slowest ceil(N * 0.01) frames,
 * and return 1000 / mean(slowest 1% frame times).
 */
export function computeOnePercentLowFps(sortedFrameMsAsc: readonly number[]): number {
  const n = sortedFrameMsAsc.length;
  if (n === 0) return 0;
  const tailCount = Math.max(1, Math.ceil(n * 0.01));
  let tailSum = 0;
  for (let i = n - tailCount; i < n; i++) {
    tailSum += sortedFrameMsAsc[i];
  }
  const tailMeanMs = tailSum / tailCount;
  if (!Number.isFinite(tailMeanMs) || tailMeanMs <= 0) return 0;
  return 1000 / tailMeanMs;
}

/**
 * Lightweight, zero-per-frame-allocation development benchmark profiler (Phase 09).
 *
 * Uses fixed-size Float64Array ring buffers so recording never triggers GC pressure.
 * Supports start / stop / reset / snapshot / JSON export / CSV export.
 */
export class PerformanceBenchmarkRecorder {
  public readonly capacity: number;
  private readonly frameMsBuf: Float64Array;
  private readonly simCpuMsBuf: Float64Array;
  private readonly streamCpuMsBuf: Float64Array;
  private readonly renderCpuMsBuf: Float64Array;
  private readonly gpuMsBuf: Float64Array;
  private readonly drawCallsBuf: Uint32Array;
  private readonly trianglesBuf: Uint32Array;

  private running = false;
  private startedAtIso: string | null = null;
  private head = 0;
  private count = 0;
  private totalDurationMs = 0;
  private longFrameCount = 0;
  private spikeFrameCount = 0;
  private totalMirrorUpdates = 0;
  private totalShadowUpdates = 0;
  private lastGeometries = 0;
  private lastTextures = 0;
  private lastActiveChunks = 0;
  private lastAudioVoices = 0;
  private gpuTimerStatus: GpuTimerStatus = 'unsupported';
  private gpuDisjointCount = 0;
  private meta: BenchmarkSessionMeta = { ...DEFAULT_META };

  constructor(capacity = 1800) {
    this.capacity = Math.max(60, Math.floor(capacity));
    this.frameMsBuf = new Float64Array(this.capacity);
    this.simCpuMsBuf = new Float64Array(this.capacity);
    this.streamCpuMsBuf = new Float64Array(this.capacity);
    this.renderCpuMsBuf = new Float64Array(this.capacity);
    this.gpuMsBuf = new Float64Array(this.capacity);
    this.drawCallsBuf = new Uint32Array(this.capacity);
    this.trianglesBuf = new Uint32Array(this.capacity);
    this.gpuMsBuf.fill(Number.NaN);
  }

  public isRunning(): boolean {
    return this.running;
  }

  public setGpuTimerState(status: GpuTimerStatus, disjointCount = 0): void {
    this.gpuTimerStatus = status;
    this.gpuDisjointCount = disjointCount;
  }

  public updateMeta(patch: Partial<BenchmarkSessionMeta>): void {
    this.meta = { ...this.meta, ...patch };
  }

  public start(initialMeta?: Partial<BenchmarkSessionMeta>): void {
    this.reset();
    if (initialMeta) {
      this.meta = { ...this.meta, ...initialMeta };
    }
    this.running = true;
    this.startedAtIso = new Date().toISOString();
  }

  public stop(): BenchmarkSummarySnapshot {
    this.running = false;
    return this.getSnapshot();
  }

  public reset(): void {
    this.head = 0;
    this.count = 0;
    this.totalDurationMs = 0;
    this.longFrameCount = 0;
    this.spikeFrameCount = 0;
    this.totalMirrorUpdates = 0;
    this.totalShadowUpdates = 0;
    this.gpuMsBuf.fill(Number.NaN);
    this.startedAtIso = this.running ? new Date().toISOString() : null;
  }

  public recordFrame(sample: BenchmarkFrameSample): void {
    if (!Number.isFinite(sample.frameMs) || sample.frameMs <= 0) return;
    const clampedFrame = Math.min(500, Math.max(0.5, sample.frameMs));

    const idx = this.head;
    this.frameMsBuf[idx] = clampedFrame;
    this.simCpuMsBuf[idx] = Math.max(0, Number.isFinite(sample.simCpuMs) ? sample.simCpuMs : 0);
    this.streamCpuMsBuf[idx] = Math.max(
      0,
      Number.isFinite(sample.streamingCpuMs) ? sample.streamingCpuMs : 0,
    );
    this.renderCpuMsBuf[idx] = Math.max(
      0,
      Number.isFinite(sample.renderCpuMs) ? sample.renderCpuMs : 0,
    );
    this.gpuMsBuf[idx] =
      sample.gpuMs !== null && Number.isFinite(sample.gpuMs) && sample.gpuMs >= 0
        ? sample.gpuMs
        : Number.NaN;
    this.drawCallsBuf[idx] = Math.max(0, Math.round(sample.drawCalls || 0));
    this.trianglesBuf[idx] = Math.max(0, Math.round(sample.triangles || 0));

    this.head = (this.head + 1) % this.capacity;
    if (this.count < this.capacity) {
      this.count += 1;
    }

    this.totalDurationMs += clampedFrame;
    if (clampedFrame > 33.33) this.longFrameCount += 1;
    if (clampedFrame > 50.0) this.spikeFrameCount += 1;

    this.totalMirrorUpdates += Math.max(0, sample.mirrorUpdates || 0);
    this.totalShadowUpdates += Math.max(0, sample.shadowUpdates || 0);
    this.lastGeometries = Math.max(0, sample.geometries || 0);
    this.lastTextures = Math.max(0, sample.textures || 0);
    this.lastActiveChunks = Math.max(0, sample.activeChunks || 0);
    this.lastAudioVoices = Math.max(0, sample.audioVoices || 0);
  }

  public getSnapshot(): BenchmarkSummarySnapshot {
    const n = this.count;
    if (n === 0) {
      return {
        running: this.running,
        startedAtIso: this.startedAtIso,
        durationS: 0,
        sampleCount: 0,
        capacity: this.capacity,
        avgFps: 0,
        meanFrameMs: 0,
        medianFrameMs: 0,
        p95FrameMs: 0,
        p99FrameMs: 0,
        onePercentLowFps: 0,
        longFrameCount: 0,
        spikeFrameCount: 0,
        avgSimCpuMs: 0,
        avgStreamingCpuMs: 0,
        avgRenderCpuMs: 0,
        gpuTimerStatus: this.gpuTimerStatus,
        avgGpuMs: null,
        gpuSampleCount: 0,
        gpuDisjointCount: this.gpuDisjointCount,
        avgDrawCalls: 0,
        peakDrawCalls: 0,
        avgTriangles: 0,
        peakTriangles: 0,
        lastGeometries: this.lastGeometries,
        lastTextures: this.lastTextures,
        lastActiveChunks: this.lastActiveChunks,
        lastAudioVoices: this.lastAudioVoices,
        totalMirrorUpdates: this.totalMirrorUpdates,
        totalShadowUpdates: this.totalShadowUpdates,
        meta: { ...this.meta },
      };
    }

    const sortedFrames: number[] = new Array(n);
    let sumFrame = 0;
    let sumSim = 0;
    let sumStream = 0;
    let sumRender = 0;
    let sumGpu = 0;
    let gpuSamples = 0;
    let sumCalls = 0;
    let peakCalls = 0;
    let sumTris = 0;
    let peakTris = 0;

    for (let i = 0; i < n; i++) {
      const f = this.frameMsBuf[i];
      sortedFrames[i] = f;
      sumFrame += f;
      sumSim += this.simCpuMsBuf[i];
      sumStream += this.streamCpuMsBuf[i];
      sumRender += this.renderCpuMsBuf[i];
      const g = this.gpuMsBuf[i];
      if (Number.isFinite(g)) {
        sumGpu += g;
        gpuSamples += 1;
      }
      const c = this.drawCallsBuf[i];
      sumCalls += c;
      if (c > peakCalls) peakCalls = c;
      const t = this.trianglesBuf[i];
      sumTris += t;
      if (t > peakTris) peakTris = t;
    }

    sortedFrames.sort((a, b) => a - b);

    const meanFrameMs = sumFrame / n;
    const avgFps = meanFrameMs > 0 ? 1000 / meanFrameMs : 0;
    const medianFrameMs = computeSortedPercentile(sortedFrames, 0.5);
    const p95FrameMs = computeSortedPercentile(sortedFrames, 0.95);
    const p99FrameMs = computeSortedPercentile(sortedFrames, 0.99);
    const onePercentLowFps = computeOnePercentLowFps(sortedFrames);

    return {
      running: this.running,
      startedAtIso: this.startedAtIso,
      durationS: Number((this.totalDurationMs / 1000).toFixed(2)),
      sampleCount: n,
      capacity: this.capacity,
      avgFps: Number(avgFps.toFixed(1)),
      meanFrameMs: Number(meanFrameMs.toFixed(2)),
      medianFrameMs: Number(medianFrameMs.toFixed(2)),
      p95FrameMs: Number(p95FrameMs.toFixed(2)),
      p99FrameMs: Number(p99FrameMs.toFixed(2)),
      onePercentLowFps: Number(onePercentLowFps.toFixed(1)),
      longFrameCount: this.longFrameCount,
      spikeFrameCount: this.spikeFrameCount,
      avgSimCpuMs: Number((sumSim / n).toFixed(2)),
      avgStreamingCpuMs: Number((sumStream / n).toFixed(2)),
      avgRenderCpuMs: Number((sumRender / n).toFixed(2)),
      gpuTimerStatus: this.gpuTimerStatus,
      avgGpuMs: gpuSamples > 0 ? Number((sumGpu / gpuSamples).toFixed(2)) : null,
      gpuSampleCount: gpuSamples,
      gpuDisjointCount: this.gpuDisjointCount,
      avgDrawCalls: Math.round(sumCalls / n),
      peakDrawCalls: peakCalls,
      avgTriangles: Math.round(sumTris / n),
      peakTriangles: peakTris,
      lastGeometries: this.lastGeometries,
      lastTextures: this.lastTextures,
      lastActiveChunks: this.lastActiveChunks,
      lastAudioVoices: this.lastAudioVoices,
      totalMirrorUpdates: this.totalMirrorUpdates,
      totalShadowUpdates: this.totalShadowUpdates,
      meta: { ...this.meta },
    };
  }

  public exportJson(): string {
    return JSON.stringify(
      {
        schema: 'eleven-miles-benchmark-v1',
        exportedAtIso: new Date().toISOString(),
        summary: this.getSnapshot(),
      },
      null,
      2,
    );
  }

  public exportCsv(): string {
    const snap = this.getSnapshot();
    const header = [
      'sceneLabel',
      'qualityPreset',
      'vhsEnabled',
      'renderScale',
      'internalResolution',
      'sampleCount',
      'durationS',
      'avgFps',
      'medianFrameMs',
      'p95FrameMs',
      'p99FrameMs',
      'onePercentLowFps',
      'longFrameCount',
      'spikeFrameCount',
      'avgSimCpuMs',
      'avgStreamingCpuMs',
      'avgRenderCpuMs',
      'gpuTimerStatus',
      'avgGpuMs',
      'avgDrawCalls',
      'peakDrawCalls',
      'avgTriangles',
      'peakTriangles',
      'geometries',
      'textures',
      'activeChunks',
      'audioVoices',
      'totalMirrorUpdates',
      'totalShadowUpdates',
      'gpuRenderer',
    ];
    const row = [
      snap.meta.sceneLabel,
      snap.meta.qualityPreset,
      String(snap.meta.vhsEnabled),
      String(snap.meta.renderScale),
      `${snap.meta.internalWidth}x${snap.meta.internalHeight}`,
      String(snap.sampleCount),
      String(snap.durationS),
      String(snap.avgFps),
      String(snap.medianFrameMs),
      String(snap.p95FrameMs),
      String(snap.p99FrameMs),
      String(snap.onePercentLowFps),
      String(snap.longFrameCount),
      String(snap.spikeFrameCount),
      String(snap.avgSimCpuMs),
      String(snap.avgStreamingCpuMs),
      String(snap.avgRenderCpuMs),
      snap.gpuTimerStatus,
      snap.avgGpuMs === null ? 'unavailable' : String(snap.avgGpuMs),
      String(snap.avgDrawCalls),
      String(snap.peakDrawCalls),
      String(snap.avgTriangles),
      String(snap.peakTriangles),
      String(snap.lastGeometries),
      String(snap.lastTextures),
      String(snap.lastActiveChunks),
      String(snap.lastAudioVoices),
      String(snap.totalMirrorUpdates),
      String(snap.totalShadowUpdates),
      `"${snap.meta.gpuRenderer.replace(/"/g, '""')}"`,
    ];
    return `${header.join(',')}\n${row.join(',')}\n`;
  }
}

interface DisjointTimerExt {
  TIME_ELAPSED_EXT: number;
  GPU_DISJOINT_EXT: number;
}

/**
 * Optional, non-blocking WebGL2 GPU frame timer using EXT_disjoint_timer_query_webgl2.
 *
 * Strictly honest:
 * - Never substitutes CPU frame time when the extension is absent.
 * - Checks GPU_DISJOINT_EXT before accepting any GPU sample and discards invalid readings cleanly.
 */
export class WebGL2GpuTimer {
  private readonly gl: WebGL2RenderingContext | null;
  private readonly ext: DisjointTimerExt | null;
  private readonly pending: WebGLQuery[] = [];
  private activeQuery: WebGLQuery | null = null;
  private lastResolvedMs: number | null = null;
  private disjointCount = 0;
  private disposed = false;

  constructor(glContext: WebGLRenderingContext | WebGL2RenderingContext | null) {
    if (
      glContext &&
      typeof (glContext as WebGL2RenderingContext).createQuery === 'function' &&
      typeof (glContext as WebGL2RenderingContext).beginQuery === 'function'
    ) {
      const gl2 = glContext as WebGL2RenderingContext;
      const ext = gl2.getExtension('EXT_disjoint_timer_query_webgl2') as DisjointTimerExt | null;
      if (ext && typeof ext.TIME_ELAPSED_EXT === 'number') {
        this.gl = gl2;
        this.ext = ext;
        return;
      }
    }
    this.gl = null;
    this.ext = null;
  }

  public isSupported(): boolean {
    return this.gl !== null && this.ext !== null && !this.disposed;
  }

  public getStatus(): GpuTimerStatus {
    if (!this.isSupported()) return 'unsupported';
    return this.disjointCount > 0 && this.lastResolvedMs === null
      ? 'disjoint_skipped'
      : 'supported';
  }

  public getDisjointCount(): number {
    return this.disjointCount;
  }

  public beginFrame(): void {
    if (!this.gl || !this.ext || this.disposed) return;
    if (this.activeQuery || this.pending.length >= 4) return;
    try {
      const q = this.gl.createQuery();
      if (!q) return;
      this.gl.beginQuery(this.ext.TIME_ELAPSED_EXT, q);
      this.activeQuery = q;
    } catch {
      this.activeQuery = null;
    }
  }

  public endFrame(): void {
    if (!this.gl || !this.ext || !this.activeQuery || this.disposed) return;
    try {
      this.gl.endQuery(this.ext.TIME_ELAPSED_EXT);
      this.pending.push(this.activeQuery);
    } catch {
      this.gl.deleteQuery(this.activeQuery);
    } finally {
      this.activeQuery = null;
    }
  }

  /**
   * Polls oldest pending GPU timer query without stalling the pipeline.
   * Returns resolved GPU frame time in milliseconds, or null if unsupported/not-ready/disjoint.
   */
  public pollResultMs(): number | null {
    if (!this.gl || !this.ext || this.disposed || this.pending.length === 0) {
      return null;
    }

    const q = this.pending[0];
    try {
      const available = Boolean(this.gl.getQueryParameter(q, this.gl.QUERY_RESULT_AVAILABLE));
      if (!available) return null;

      this.pending.shift();
      const disjoint = Boolean(this.gl.getParameter(this.ext.GPU_DISJOINT_EXT));
      let resultMs: number | null = null;
      if (disjoint) {
        this.disjointCount += 1;
      } else {
        const ns = Number(this.gl.getQueryParameter(q, this.gl.QUERY_RESULT));
        if (Number.isFinite(ns) && ns >= 0) {
          resultMs = ns / 1e6;
          this.lastResolvedMs = resultMs;
        }
      }
      this.gl.deleteQuery(q);
      return resultMs;
    } catch {
      this.pending.shift();
      try {
        this.gl.deleteQuery(q);
      } catch {
        // ignore
      }
      return null;
    }
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.gl) {
      if (this.activeQuery) {
        try {
          if (this.ext) this.gl.endQuery(this.ext.TIME_ELAPSED_EXT);
          this.gl.deleteQuery(this.activeQuery);
        } catch {
          // ignore
        }
        this.activeQuery = null;
      }
      for (const q of this.pending) {
        try {
          this.gl.deleteQuery(q);
        } catch {
          // ignore
        }
      }
    }
    this.pending.length = 0;
  }
}
