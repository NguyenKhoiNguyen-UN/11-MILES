import * as THREE from 'three';
import type { GraphicsQualityPreset } from './graphicsPresets';
import type { CooperativeMainThreadScheduler } from '../runtime/cooperativeScheduler';
import type { FamfGovernor } from '../runtime/famfController';

export type ShaderCompileBackendMode =
  | 'async_compile_api'
  | 'sync_bounded_compile'
  | 'injected_compiler'
  | 'cpu_plan_only';

export interface ShaderVariantDescriptor {
  readonly variantId: string;
  readonly mapId: string;
  readonly preset: GraphicsQualityPreset;
  readonly material: THREE.Material;
  readonly geometry?: THREE.BufferGeometry;
  readonly instanced?: boolean;
  readonly castShadow?: boolean;
  readonly receiveShadow?: boolean;
  readonly fogEnabled?: boolean;
  readonly lightSignature?: string;
}

export interface ShaderPrewarmRequest {
  readonly mapId: string;
  readonly preset: GraphicsQualityPreset;
  readonly scene?: THREE.Scene;
  readonly camera?: THREE.Camera;
  readonly variants?: readonly ShaderVariantDescriptor[];
  readonly maxVariants?: number;
  readonly generation?: number;
  readonly signal?: AbortSignal;
  readonly onProgress?: (completed: number, total: number) => void;
}

export interface ShaderPrewarmResult {
  readonly ok: boolean;
  readonly cancelled: boolean;
  readonly stale: boolean;
  readonly mode: ShaderCompileBackendMode;
  readonly discoveredCount: number;
  readonly compiledCount: number;
  readonly cacheHitCount: number;
  readonly failedCount: number;
  readonly totalMs: number;
  readonly worstStallMs: number;
  readonly failedVariantIds: readonly string[];
}

export interface ShaderPrewarmerDiagnostics {
  readonly compileMode: ShaderCompileBackendMode;
  readonly contextGeneration: number;
  readonly workGeneration: number;
  readonly warmCacheSize: number;
  readonly totalDiscovered: number;
  readonly totalCompiled: number;
  readonly totalCacheHits: number;
  readonly totalFailed: number;
  readonly totalCancelled: number;
  readonly totalCompileMs: number;
  readonly worstMainThreadStallMs: number;
  readonly unexpectedRuntimeCompiles: number;
  readonly lastMapId: string | null;
  readonly lastPreset: GraphicsQualityPreset | null;
}

export interface CustomShaderCompileAdapter {
  readonly mode: ShaderCompileBackendMode;
  compileVariant(variant: ShaderVariantDescriptor, signal: AbortSignal): Promise<void>;
}

/**
 * Builds a deterministic shader-program signature capturing material type, texture map presence,
 * alpha-test/transparency, instancing, shadows, fog, preset, and lighting configuration.
 */
export function buildShaderVariantSignature(v: ShaderVariantDescriptor): string {
  const mat = v.material as THREE.MeshStandardMaterial;
  const mapFlags = [
    mat.map ? 'M' : '-',
    mat.normalMap ? 'N' : '-',
    mat.roughnessMap ? 'R' : '-',
    mat.metalnessMap ? 'E' : '-',
    mat.alphaMap ? 'A' : '-',
    mat.emissiveMap ? 'X' : '-',
    mat.envMap ? 'V' : '-',
  ].join('');

  return [
    v.preset,
    mat.type,
    mat.transparent ? 'T' : 'O',
    mat.alphaTest > 0 ? `AT${mat.alphaTest.toFixed(2)}` : 'AT0',
    `S${mat.side}`,
    mat.flatShading ? 'FL' : 'SM',
    mat.vertexColors ? 'VC' : 'NC',
    v.instanced ? 'INST' : 'MESH',
    v.castShadow ? 'CS' : '-',
    v.receiveShadow ? 'RS' : '-',
    v.fogEnabled !== false && mat.fog !== false ? 'FOG' : 'NOFOG',
    mapFlags,
    v.lightSignature ?? 'default_lights',
  ].join('|');
}

/**
 * Discovers a bounded, deduplicated list of active shader variants from a Three.js Scene
 * without mutating scene materials or stripping any features (Ultimate fidelity preserved).
 */
export function discoverSceneShaderVariants(
  scene: THREE.Scene,
  mapId: string,
  preset: GraphicsQualityPreset,
  maxVariants = 64,
): ShaderVariantDescriptor[] {
  const seen = new Set<string>();
  const out: ShaderVariantDescriptor[] = [];

  // Build scene lighting signature so shadow/light count changes re-warm accurately
  let dirLights = 0;
  let spotLights = 0;
  let pointLights = 0;
  let hemiLights = 0;
  scene.traverse((obj) => {
    if (obj instanceof THREE.DirectionalLight) dirLights += 1;
    else if (obj instanceof THREE.SpotLight) spotLights += 1;
    else if (obj instanceof THREE.PointLight) pointLights += 1;
    else if (obj instanceof THREE.HemisphereLight) hemiLights += 1;
  });
  const lightSignature = `d${dirLights}_s${spotLights}_p${pointLights}_h${hemiLights}`;
  const fogEnabled = Boolean(scene.fog);

  scene.traverse((obj) => {
    if (out.length >= maxVariants) return;
    if (!(obj instanceof THREE.Mesh)) return;
    const materials = Array.isArray(obj.material) ? obj.material : [obj.material];
    const isInstanced = obj instanceof THREE.InstancedMesh;

    for (let i = 0; i < materials.length; i++) {
      if (out.length >= maxVariants) break;
      const mat = materials[i];
      if (!mat) continue;
      const candidate: ShaderVariantDescriptor = {
        variantId: `${mapId}:${mat.type}:${mat.uuid.slice(0, 8)}:${isInstanced ? 'inst' : 'mesh'}`,
        mapId,
        preset,
        material: mat,
        geometry: obj.geometry,
        instanced: isInstanced,
        castShadow: obj.castShadow,
        receiveShadow: obj.receiveShadow,
        fogEnabled,
        lightSignature,
      };
      const sig = buildShaderVariantSignature(candidate);
      if (seen.has(sig)) continue;
      seen.add(sig);
      out.push(candidate);
    }
  });

  return out;
}

/**
 * Production Shader Prewarmer (FRE-16).
 *
 * - Discovers required shader variants for active map + graphics preset.
 * - Uses Three.js `renderer.compileAsync` when supported, else bounded cooperative
 *   `renderer.compile` slices paced via `CooperativeMainThreadScheduler` and FAMF.
 * - Honestly reports whether GPU compilation ran asynchronously (`async_compile_api`),
 *   synchronously in bounded slices (`sync_bounded_compile`), via injected test adapter
 *   (`injected_compiler`), or CPU discovery only (`cpu_plan_only` when no WebGL context exists).
 * - Keys cache entries by `(contextGeneration, mapId, preset, variantSignature)` and invalidates
 *   automatically on WebGL context loss or preset/lighting changes.
 */
export class ShaderPrewarmer {
  private renderer: THREE.WebGLRenderer | null = null;
  private readonly scheduler: CooperativeMainThreadScheduler | null;
  private readonly famf: FamfGovernor | null;
  private readonly customAdapter: CustomShaderCompileAdapter | null;

  private contextGeneration = 1;
  private workGeneration = 1;
  private readonly warmCache = new Set<string>();
  private readonly fallbackGeo = new THREE.BoxGeometry(0.1, 0.1, 0.1);

  // Diagnostics
  private lastMode: ShaderCompileBackendMode = 'cpu_plan_only';
  private totalDiscovered = 0;
  private totalCompiled = 0;
  private totalCacheHits = 0;
  private totalFailed = 0;
  private totalCancelled = 0;
  private totalCompileMs = 0;
  private worstMainThreadStallMs = 0;
  private unexpectedRuntimeCompiles = 0;
  private lastMapId: string | null = null;
  private lastPreset: GraphicsQualityPreset | null = null;

  constructor(options?: {
    renderer?: THREE.WebGLRenderer | null;
    scheduler?: CooperativeMainThreadScheduler | null;
    famf?: FamfGovernor | null;
    customAdapter?: CustomShaderCompileAdapter | null;
  }) {
    this.renderer = options?.renderer ?? null;
    this.scheduler = options?.scheduler ?? null;
    this.famf = options?.famf ?? null;
    this.customAdapter = options?.customAdapter ?? null;
    this.lastMode = this.detectBackendMode();
  }

  private nowMs(): number {
    return typeof performance !== 'undefined' ? performance.now() : Date.now();
  }

  public attachRenderer(renderer: THREE.WebGLRenderer | null): void {
    this.renderer = renderer;
    this.contextGeneration += 1;
    this.warmCache.clear();
    this.lastMode = this.detectBackendMode();
  }

  public detectBackendMode(): ShaderCompileBackendMode {
    if (this.customAdapter) return this.customAdapter.mode;
    if (!this.renderer) return 'cpu_plan_only';
    if (typeof (this.renderer as { compileAsync?: unknown }).compileAsync === 'function') {
      return 'async_compile_api';
    }
    if (typeof this.renderer.compile === 'function') {
      return 'sync_bounded_compile';
    }
    return 'cpu_plan_only';
  }

  public advanceWorkGeneration(): number {
    this.workGeneration += 1;
    return this.workGeneration;
  }

  public handleContextLost(): void {
    this.contextGeneration += 1;
    this.workGeneration += 1;
    this.warmCache.clear();
  }

  public isVariantWarm(
    mapId: string,
    preset: GraphicsQualityPreset,
    variantSignature: string,
  ): boolean {
    return this.warmCache.has(this.buildCacheKey(mapId, preset, variantSignature));
  }

  public recordUnexpectedRuntimeCompile(): void {
    this.unexpectedRuntimeCompiles += 1;
  }

  /**
   * Executes bounded, cancellable shader prewarming for the target map and graphics preset.
   */
  public async prewarm(request: ShaderPrewarmRequest): Promise<ShaderPrewarmResult> {
    const tStart = this.nowMs();
    const gen = request.generation ?? this.workGeneration;
    const ctxGen = this.contextGeneration;
    const mode = this.detectBackendMode();
    this.lastMode = mode;
    this.lastMapId = request.mapId;
    this.lastPreset = request.preset;

    if (request.signal?.aborted) {
      this.totalCancelled += 1;
      return {
        ok: false,
        cancelled: true,
        stale: false,
        mode,
        discoveredCount: 0,
        compiledCount: 0,
        cacheHitCount: 0,
        failedCount: 0,
        totalMs: 0,
        worstStallMs: 0,
        failedVariantIds: [],
      };
    }

    const maxVariants = Math.max(1, request.maxVariants ?? 64);
    const variants: ShaderVariantDescriptor[] = request.variants
      ? Array.from(request.variants).slice(0, maxVariants)
      : request.scene
        ? discoverSceneShaderVariants(request.scene, request.mapId, request.preset, maxVariants)
        : [];

    this.totalDiscovered += variants.length;

    let compiledCount = 0;
    let cacheHitCount = 0;
    let failedCount = 0;
    let worstStallMs = 0;
    const failedVariantIds: string[] = [];

    // Fast path: live WebGLRenderer with compileAsync on full scene
    const uncached: Array<{ variant: ShaderVariantDescriptor; cacheKey: string }> = [];
    for (let i = 0; i < variants.length; i++) {
      const v = variants[i];
      const sig = buildShaderVariantSignature(v);
      const cacheKey = this.buildCacheKey(request.mapId, request.preset, sig);
      if (this.warmCache.has(cacheKey)) {
        cacheHitCount += 1;
        this.totalCacheHits += 1;
      } else {
        uncached.push({ variant: v, cacheKey });
      }
    }

    if (uncached.length === 0) {
      request.onProgress?.(variants.length, variants.length);
      return {
        ok: true,
        cancelled: false,
        stale: false,
        mode,
        discoveredCount: variants.length,
        compiledCount: 0,
        cacheHitCount,
        failedCount: 0,
        totalMs: Number((this.nowMs() - tStart).toFixed(3)),
        worstStallMs: 0,
        failedVariantIds: [],
      };
    }

    // If renderer supports compileAsync and a live scene + camera are supplied, compile asynchronously
    if (
      !this.customAdapter &&
      this.renderer &&
      request.scene &&
      request.camera &&
      typeof this.renderer.compileAsync === 'function'
    ) {
      try {
        const s0 = this.nowMs();
        await this.renderer.compileAsync(request.scene, request.camera);
        const elapsed = this.nowMs() - s0;
        worstStallMs = Math.max(worstStallMs, elapsed);
        this.worstMainThreadStallMs = Math.max(this.worstMainThreadStallMs, elapsed);

        if (request.signal?.aborted) {
          this.totalCancelled += uncached.length;
          return {
            ok: false,
            cancelled: true,
            stale: false,
            mode,
            discoveredCount: variants.length,
            compiledCount,
            cacheHitCount,
            failedCount,
            totalMs: Number((this.nowMs() - tStart).toFixed(3)),
            worstStallMs: Number(worstStallMs.toFixed(3)),
            failedVariantIds,
          };
        }
        if (gen !== this.workGeneration || ctxGen !== this.contextGeneration) {
          return {
            ok: false,
            cancelled: false,
            stale: true,
            mode,
            discoveredCount: variants.length,
            compiledCount,
            cacheHitCount,
            failedCount,
            totalMs: Number((this.nowMs() - tStart).toFixed(3)),
            worstStallMs: Number(worstStallMs.toFixed(3)),
            failedVariantIds,
          };
        }

        for (const item of uncached) {
          this.warmCache.add(item.cacheKey);
          compiledCount += 1;
          this.totalCompiled += 1;
        }
        request.onProgress?.(variants.length, variants.length);
        const totalMs = Number((this.nowMs() - tStart).toFixed(3));
        this.totalCompileMs += totalMs;
        return {
          ok: true,
          cancelled: false,
          stale: false,
          mode,
          discoveredCount: variants.length,
          compiledCount,
          cacheHitCount,
          failedCount: 0,
          totalMs,
          worstStallMs: Number(worstStallMs.toFixed(3)),
          failedVariantIds: [],
        };
      } catch {
        // Fall through to per-variant bounded compilation for resilience
      }
    }

    // Cooperative per-variant bounded slices
    const famfState = this.famf?.hysteresis.getState();
    const perSliceCap =
      famfState === 'CONGESTED' || famfState === 'SEVERE' || famfState === 'CRITICAL' || famfState === 'WAIT'
        ? 2
        : 4;
    let sliceOps = 0;

    for (let i = 0; i < uncached.length; i++) {
      if (request.signal?.aborted) {
        this.totalCancelled += uncached.length - i;
        return {
          ok: false,
          cancelled: true,
          stale: false,
          mode,
          discoveredCount: variants.length,
          compiledCount,
          cacheHitCount,
          failedCount,
          totalMs: Number((this.nowMs() - tStart).toFixed(3)),
          worstStallMs: Number(worstStallMs.toFixed(3)),
          failedVariantIds,
        };
      }
      if (gen !== this.workGeneration || ctxGen !== this.contextGeneration) {
        return {
          ok: false,
          cancelled: false,
          stale: true,
          mode,
          discoveredCount: variants.length,
          compiledCount,
          cacheHitCount,
          failedCount,
          totalMs: Number((this.nowMs() - tStart).toFixed(3)),
          worstStallMs: Number(worstStallMs.toFixed(3)),
          failedVariantIds,
        };
      }

      const { variant, cacheKey } = uncached[i];
      const opT0 = this.nowMs();
      try {
        if (this.customAdapter) {
          const ac = new AbortController();
          const onAbort = () => ac.abort('prewarm_cancelled');
          request.signal?.addEventListener('abort', onAbort, { once: true });
          try {
            await this.customAdapter.compileVariant(variant, ac.signal);
          } finally {
            request.signal?.removeEventListener('abort', onAbort);
          }
          if (request.signal?.aborted || gen !== this.workGeneration || ctxGen !== this.contextGeneration) {
            continue;
          }
          this.warmCache.add(cacheKey);
          compiledCount += 1;
          this.totalCompiled += 1;
        } else if (this.renderer && request.camera) {
          const tempScene = new THREE.Scene();
          if (request.scene?.fog) tempScene.fog = request.scene.fog;
          const geo = variant.geometry ?? this.fallbackGeo;
          const proxy = variant.instanced
            ? new THREE.InstancedMesh(geo, variant.material, 1)
            : new THREE.Mesh(geo, variant.material);
          proxy.castShadow = Boolean(variant.castShadow);
          proxy.receiveShadow = Boolean(variant.receiveShadow);
          tempScene.add(proxy);
          this.renderer.compile(tempScene, request.camera);
          if (proxy instanceof THREE.InstancedMesh) proxy.dispose();
          this.warmCache.add(cacheKey);
          compiledCount += 1;
          this.totalCompiled += 1;
        } else {
          // Honest cpu_plan_only mode: DO NOT claim GPU shader is compiled!
          // Leave cache untouched so when a real renderer attaches, variants will compile.
        }
      } catch {
        failedCount += 1;
        this.totalFailed += 1;
        failedVariantIds.push(variant.variantId);
      }

      const opMs = this.nowMs() - opT0;
      worstStallMs = Math.max(worstStallMs, opMs);
      this.worstMainThreadStallMs = Math.max(this.worstMainThreadStallMs, opMs);

      request.onProgress?.(cacheHitCount + i + 1, variants.length);
      sliceOps += 1;

      if (sliceOps >= perSliceCap && i + 1 < uncached.length) {
        sliceOps = 0;
        if (this.scheduler) {
          await this.scheduler.runResumable(
            {
              id: `shader_prewarm_yield_${gen}_${i}`,
              generation: this.scheduler.getGeneration(),
              signal: request.signal,
            },
            () => ({ done: true, value: undefined }),
          );
        } else {
          await Promise.resolve();
        }
      }
    }

    const totalMs = Number((this.nowMs() - tStart).toFixed(3));
    this.totalCompileMs += totalMs;

    return {
      ok: failedCount === 0,
      cancelled: false,
      stale: false,
      mode,
      discoveredCount: variants.length,
      compiledCount,
      cacheHitCount,
      failedCount,
      totalMs,
      worstStallMs: Number(worstStallMs.toFixed(3)),
      failedVariantIds,
    };
  }

  public getDiagnostics(): ShaderPrewarmerDiagnostics {
    return {
      compileMode: this.lastMode,
      contextGeneration: this.contextGeneration,
      workGeneration: this.workGeneration,
      warmCacheSize: this.warmCache.size,
      totalDiscovered: this.totalDiscovered,
      totalCompiled: this.totalCompiled,
      totalCacheHits: this.totalCacheHits,
      totalFailed: this.totalFailed,
      totalCancelled: this.totalCancelled,
      totalCompileMs: Number(this.totalCompileMs.toFixed(3)),
      worstMainThreadStallMs: Number(this.worstMainThreadStallMs.toFixed(3)),
      unexpectedRuntimeCompiles: this.unexpectedRuntimeCompiles,
      lastMapId: this.lastMapId,
      lastPreset: this.lastPreset,
    };
  }

  public dispose(): void {
    this.warmCache.clear();
    this.fallbackGeo.dispose();
    this.renderer = null;
  }

  private buildCacheKey(
    mapId: string,
    preset: GraphicsQualityPreset,
    variantSignature: string,
  ): string {
    return `ctx${this.contextGeneration}::${mapId}::${preset}::${variantSignature}`;
  }
}
