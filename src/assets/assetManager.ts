import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { ASSET_MANIFEST, type AssetManifestEntry } from './manifest';

export interface LoadedAssetRecord<T> {
  id: string;
  asset: T;
  usedFallback: boolean;
}

/**
 * Centralized asset manager for GLTF/GLB models, textures, and procedural fallbacks.
 * Prevents random unverified external fetches, caches loaded entries, and disposes GPU resources cleanly.
 */
export class AssetManager {
  private readonly manifest = new Map<string, AssetManifestEntry>();
  private readonly models = new Map<string, THREE.Object3D>();
  private readonly textures = new Map<string, THREE.Texture>();
  private readonly fallbackIds = new Set<string>();
  private readonly loadingManager: THREE.LoadingManager;
  private gltfLoader: GLTFLoader | null = null;
  private textureLoader: THREE.TextureLoader | null = null;

  constructor(entries: readonly AssetManifestEntry[] = ASSET_MANIFEST) {
    this.loadingManager = new THREE.LoadingManager();
    for (const entry of entries) {
      this.manifest.set(entry.id, entry);
      if (!entry.available) {
        this.fallbackIds.add(entry.id);
      }
    }
  }

  public getManifestEntry(id: string): AssetManifestEntry | undefined {
    return this.manifest.get(id);
  }

  public listManifest(): readonly AssetManifestEntry[] {
    return Array.from(this.manifest.values());
  }

  public getStats(): { total: number; fallbackCount: number; cachedModels: number; cachedTextures: number } {
    return {
      total: this.manifest.size,
      fallbackCount: this.fallbackIds.size,
      cachedModels: this.models.size,
      cachedTextures: this.textures.size,
    };
  }

  /**
   * Loads a registered GLB/GLTF asset when marked available in the manifest, preserving original
   * geometry and textures without decimation. Returns procedural fallback cleanly if unavailable or failed.
   */
  public async loadModel(
    id: string,
    createFallback: () => THREE.Object3D,
  ): Promise<LoadedAssetRecord<THREE.Object3D>> {
    const cached = this.models.get(id);
    if (cached) {
      return {
        id,
        asset: cached.clone(true),
        usedFallback: this.fallbackIds.has(id),
      };
    }

    const entry = this.manifest.get(id);
    if (!entry || !entry.available || !entry.path) {
      this.fallbackIds.add(id);
      const fallback = createFallback();
      this.models.set(id, fallback);
      return { id, asset: fallback.clone(true), usedFallback: true };
    }

    try {
      if (!this.gltfLoader) {
        this.gltfLoader = new GLTFLoader(this.loadingManager);
      }
      const gltf = await new Promise<{ scene: THREE.Group }>((resolve, reject) => {
        this.gltfLoader!.load(entry.path!, resolve, undefined, reject);
      });
      this.fallbackIds.delete(id);
      this.models.set(id, gltf.scene);
      return { id, asset: gltf.scene.clone(true), usedFallback: false };
    } catch {
      this.fallbackIds.add(id);
      const fallback = createFallback();
      this.models.set(id, fallback);
      return { id, asset: fallback.clone(true), usedFallback: true };
    }
  }

  public async loadTexture(
    id: string,
    createFallback: () => THREE.Texture,
    colorSpace: THREE.ColorSpace = THREE.SRGBColorSpace,
  ): Promise<LoadedAssetRecord<THREE.Texture>> {
    const cached = this.textures.get(id);
    if (cached) {
      return {
        id,
        asset: cached,
        usedFallback: this.fallbackIds.has(id),
      };
    }

    const entry = this.manifest.get(id);
    if (!entry || !entry.available || !entry.path) {
      this.fallbackIds.add(id);
      const fallback = createFallback();
      this.textures.set(id, fallback);
      return { id, asset: fallback, usedFallback: true };
    }

    try {
      if (!this.textureLoader) {
        this.textureLoader = new THREE.TextureLoader(this.loadingManager);
      }
      const tex = await new Promise<THREE.Texture>((resolve, reject) => {
        this.textureLoader!.load(entry.path!, resolve, undefined, reject);
      });
      tex.colorSpace = colorSpace;
      this.fallbackIds.delete(id);
      this.textures.set(id, tex);
      return { id, asset: tex, usedFallback: false };
    } catch {
      this.fallbackIds.add(id);
      const fallback = createFallback();
      this.textures.set(id, fallback);
      return { id, asset: fallback, usedFallback: true };
    }
  }

  public dispose(): void {
    for (const tex of this.textures.values()) {
      tex.dispose();
    }
    this.textures.clear();

    for (const root of this.models.values()) {
      root.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          obj.geometry?.dispose();
          if (Array.isArray(obj.material)) {
            obj.material.forEach((m) => m.dispose());
          } else {
            obj.material?.dispose();
          }
        }
      });
    }
    this.models.clear();
  }
}
