import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { resolveAssetUrl } from '../rendering/graphicsPresets';
import { VOLVO_240_MAPPING } from './volvoMapping';

export type SharedVolvoLoadStatus = 'idle' | 'loading' | 'ready' | 'error';

export interface SharedVolvoAssetStats {
  assetId: string;
  assetPath: string;
  status: SharedVolvoLoadStatus;
  networkLoadCount: number;
  instanceCount: number;
  sharedGeometryCount: number;
  sharedTextureCount: number;
  lastError: string | null;
}

export type SharedGlbFetcher = (url: string) => Promise<THREE.Object3D>;

export const AUTHORITATIVE_VOLVO_ASSET_ID = 'volvo_240_phase03';

interface CachedVolvoPrototype {
  scene: THREE.Object3D;
  url: string;
  sharedGeometries: Set<THREE.BufferGeometry>;
  sharedTextures: Set<THREE.Texture>;
}

/**
 * Single Authoritative Volvo 240 Asset Cache & Instance Factory
 * (Phase 09 Mandatory Addendum §2 — Unified Volvo 240 Asset Integration).
 *
 * Guarantees:
 * - Downloads and parses `public/assets/model/Volvo240.glb` ONCE per session (in-flight deduplication).
 * - Instantiates independent scene clones (e.g. Opening/Preparation/Epilogue vs Journey) that
 *   SHARE immutable BufferGeometry and Texture GPU resources while keeping independent transforms
 *   and independent dynamic material shells (doors, headlights, gauges, side mirrors).
 * - Prevents duplicate GLB downloads and duplicate GPU geometry/texture uploads.
 * - Supports explicit cancellation-safe status reporting and clean full disposal.
 */
class SharedVolvoAssetCache {
  private status: SharedVolvoLoadStatus = 'idle';
  private prototype: CachedVolvoPrototype | null = null;
  private inflight: Promise<THREE.Object3D> | null = null;
  private inflightUrl: string | null = null;
  private networkLoadCount = 0;
  private instanceCount = 0;
  private lastError: string | null = null;
  private listeners = new Set<(stats: SharedVolvoAssetStats) => void>();

  private notify(): void {
    const snap = this.getStats();
    for (const cb of this.listeners) {
      cb(snap);
    }
  }

  public subscribe(cb: (stats: SharedVolvoAssetStats) => void): () => void {
    this.listeners.add(cb);
    return () => {
      this.listeners.delete(cb);
    };
  }

  public getStatus(): SharedVolvoLoadStatus {
    return this.status;
  }

  public isReady(): boolean {
    return this.status === 'ready' && this.prototype !== null;
  }

  public getStats(): SharedVolvoAssetStats {
    return {
      assetId: AUTHORITATIVE_VOLVO_ASSET_ID,
      assetPath: VOLVO_240_MAPPING.assetPath,
      status: this.status,
      networkLoadCount: this.networkLoadCount,
      instanceCount: this.instanceCount,
      sharedGeometryCount: this.prototype?.sharedGeometries.size ?? 0,
      sharedTextureCount: this.prototype?.sharedTextures.size ?? 0,
      lastError: this.lastError,
    };
  }

  /**
   * Loads and caches the authoritative Volvo240.glb prototype ONCE.
   * Concurrent callers share the exact same in-flight promise (zero duplicate downloads).
   */
  public async loadPrototype(options?: {
    url?: string;
    fetcher?: SharedGlbFetcher;
  }): Promise<THREE.Object3D> {
    const url = options?.url ?? resolveAssetUrl(VOLVO_240_MAPPING.assetPath);

    if (this.prototype && this.prototype.url === url) {
      return this.prototype.scene;
    }

    if (this.inflight && this.inflightUrl === url) {
      return this.inflight;
    }

    this.status = 'loading';
    this.lastError = null;
    this.inflightUrl = url;
    this.notify();

    const fetchFn: SharedGlbFetcher =
      options?.fetcher ??
      ((targetUrl: string) =>
        new Promise<THREE.Object3D>((resolve, reject) => {
          const loader = new GLTFLoader();
          loader.load(
            targetUrl,
            (gltf) => resolve(gltf.scene),
            undefined,
            (err) => reject(err instanceof Error ? err : new Error(String(err))),
          );
        }));

    this.networkLoadCount += 1;
    const p = fetchFn(url)
      .then((scene) => {
        const sharedGeometries = new Set<THREE.BufferGeometry>();
        const sharedTextures = new Set<THREE.Texture>();
        scene.traverse((obj) => {
          if (obj instanceof THREE.Mesh) {
            if (obj.geometry) {
              sharedGeometries.add(obj.geometry);
            }
            const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
            for (const mat of mats) {
              if (!mat) continue;
              const std = mat as THREE.MeshStandardMaterial;
              for (const tex of [
                std.map,
                std.normalMap,
                std.roughnessMap,
                std.metalnessMap,
                std.emissiveMap,
                std.aoMap,
              ]) {
                if (tex) sharedTextures.add(tex);
              }
            }
          }
        });

        this.prototype = {
          scene,
          url,
          sharedGeometries,
          sharedTextures,
        };
        this.status = 'ready';
        this.inflight = null;
        this.inflightUrl = null;
        this.notify();
        return scene;
      })
      .catch((err) => {
        this.status = 'error';
        this.lastError = err instanceof Error ? err.message : String(err);
        this.inflight = null;
        this.inflightUrl = null;
        this.notify();
        throw err;
      });

    this.inflight = p;
    return p;
  }

  /**
   * Instantiates a scene-independent clone of the cached Volvo240.glb prototype.
   * - Shares immutable BufferGeometry and Texture GPU buffers (zero duplication).
   * - Clones lightweight Material shells per instance so independent lights, gauges,
   *   and mirror bindings never cross-contaminate between scenes.
   */
  public instantiateClone(): THREE.Object3D | null {
    if (!this.prototype) return null;
    const cloned = this.prototype.scene.clone(true);
    const matCloneMap = new Map<THREE.Material, THREE.Material>();

    cloned.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.userData = {
          ...obj.userData,
          sharedGlbGeometry: true,
          sharedGlbTextures: true,
        };
        if (Array.isArray(obj.material)) {
          obj.material = obj.material.map((m) => {
            if (!m) return m;
            const existing = matCloneMap.get(m);
            if (existing) return existing;
            const clonedMat = m.clone();
            matCloneMap.set(m, clonedMat);
            return clonedMat;
          });
        } else if (obj.material) {
          const origMat = obj.material;
          const existing = matCloneMap.get(origMat);
          if (existing) {
            obj.material = existing;
          } else {
            const clonedMat = origMat.clone();
            matCloneMap.set(origMat, clonedMat);
            obj.material = clonedMat;
          }
        }
      }
    });

    this.instanceCount += 1;
    return cloned;
  }

  /**
   * Convenience helper: ensures prototype is loaded once and returns a fresh shared-resource clone.
   */
  public async acquireClone(options?: {
    url?: string;
    fetcher?: SharedGlbFetcher;
  }): Promise<THREE.Object3D> {
    await this.loadPrototype(options);
    const clone = this.instantiateClone();
    if (!clone) {
      throw new Error('Shared Volvo 240 prototype missing after load');
    }
    return clone;
  }

  /**
   * Disposes all cached prototype geometries, materials, and textures cleanly.
   * Intended for full app teardown or isolated unit-test cleanup.
   */
  public disposeAll(): void {
    if (this.prototype) {
      for (const geo of this.prototype.sharedGeometries) {
        geo.dispose();
      }
      for (const tex of this.prototype.sharedTextures) {
        tex.dispose();
      }
      const disposedMats = new Set<THREE.Material>();
      this.prototype.scene.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
          for (const m of mats) {
            if (m && !disposedMats.has(m)) {
              disposedMats.add(m);
              m.dispose();
            }
          }
        }
      });
      this.prototype = null;
    }
    this.inflight = null;
    this.inflightUrl = null;
    this.status = 'idle';
    this.networkLoadCount = 0;
    this.instanceCount = 0;
    this.lastError = null;
  }
}

export const sharedVolvoAssetCache = new SharedVolvoAssetCache();
