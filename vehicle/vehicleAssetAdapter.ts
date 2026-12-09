import * as THREE from 'three';
import { resolveAssetUrl } from '../rendering/graphicsPresets';
import {
  computeExteriorMirrorPlanarBasis,
  createExteriorMirrorGlassMaterial,
} from '../rendering/vehicleMirrorSystem';
import type { StoryVehicleEffects } from '../story/storyDirector';
import type { CockpitControlId, CockpitState } from './cockpitState';
import { sharedVolvoAssetCache, type SharedGlbFetcher } from './sharedVolvoAsset';
import {
  VOLVO_240_PHYSICS_CONFIG,
  type VehiclePhysicsState,
  type VehiclePoseSnapshot,
  type WheelId,
} from './vehiclePhysics';
import { VOLVO_240_MAPPING } from './volvoMapping';
import {
  calibrateVolvoMaterial,
  createHeadlightVolumetricMaterial,
  createUnderbodyContactShadowTexture,
  VOLVO_240_EXTERIOR_PAINT_HEX,
} from './volvoPbrMaterials';

export type VehicleAssetSource = 'loading' | 'supplied_volvo_240_glb' | 'temporary_fallback';

export type VehicleCameraPresetId =
  | 'exterior'
  | 'driver'
  | 'cluster'
  | 'steering'
  | 'radio'
  | 'console'
  | 'rear'
  | 'headlights'
  | 'diag';

export interface VehicleInteractionHitboxMeta {
  controlId: CockpitControlId;
  labelEn: string;
  labelVi: string;
  hotkey?: string;
}

export interface VehicleAssetLoadReport {
  source: VehicleAssetSource;
  assetPath: string;
  activeTriangles: number;
  archivedHiddenCount: number;
  boundControlNodes: number;
  missingControlNodes: string[];
  textureCount: number;
}

interface PivotRestTransform {
  object: THREE.Object3D;
  basePos: THREE.Vector3;
  baseQuat: THREE.Quaternion;
}

const _qDelta = new THREE.Quaternion();
const _axisX = new THREE.Vector3(1, 0, 0);
const _axisY = new THREE.Vector3(0, 1, 0);
const _axisZ = new THREE.Vector3(0, 0, 1);

/**
 * Modular VehicleAssetAdapter separating visual geometry, mechanical pivots,
 * physics collision proxy visualization, camera references, material assignments,
 * and interior interaction raycast hitboxes.
 *
 * Coordinate frame of adapter.root: +Z forward, +Y up, +X driver-left (meters).
 * Preserves 100% of supplied Volvo240.glb geometry and original textures without decimation.
 */
export class VehicleAssetAdapter {
  public readonly root: THREE.Group;
  public readonly visualRoot: THREE.Group;
  public readonly interactionRoot: THREE.Group;
  public readonly diagnosticsRoot: THREE.Group;
  public readonly interactionHitboxes: THREE.Mesh[] = [];

  private source: VehicleAssetSource = 'loading';
  private isSoftwareGl: boolean;
  private disposed = false;

  // Bound mechanical pivots with exact rest transforms preserved
  private pivots = new Map<string, PivotRestTransform>();
  private archivedHiddenCount = 0;
  private activeTriangles = 0;
  private textureCount = 0;
  private missingControlNodes: string[] = [];

  // Dynamic interior/exterior lighting & emissive materials
  private leftHeadlight: THREE.SpotLight;
  private rightHeadlight: THREE.SpotLight;
  private headlightNearFill: THREE.SpotLight;
  private leftBeamCone: THREE.Mesh | null = null;
  private rightBeamCone: THREE.Mesh | null = null;
  private beamConeMat: THREE.ShaderMaterial | null = null;
  private underbodyShadowMesh: THREE.Mesh | null = null;
  private underbodyShadowTex: THREE.CanvasTexture | null = null;
  private volumetricHeadlightsEnabled = true;
  private dashBacklight: THREE.PointLight;
  private domeLight: THREE.PointLight;
  private headlightLensMeshes: THREE.Mesh[] = [];
  private taillightRedMeshes: THREE.Mesh[] = [];
  private dialBacklightMats: THREE.MeshStandardMaterial[] = [];
  private pointerBacklightMats: THREE.MeshStandardMaterial[] = [];
  private radioDisplayMats: THREE.MeshStandardMaterial[] = [];
  private telltaleMats: THREE.MeshStandardMaterial[] = [];
  private interiorMirrorMat: THREE.MeshStandardMaterial | null = null;
  private interiorMirrorMesh: THREE.Mesh | null = null;
  private leftExteriorMirrorMesh: THREE.Mesh | null = null;
  private rightExteriorMirrorMesh: THREE.Mesh | null = null;
  private leftExteriorMirrorMat: THREE.ShaderMaterial | null = null;
  private rightExteriorMirrorMat: THREE.ShaderMaterial | null = null;
  private fallbackMirrorTex: THREE.CanvasTexture | null = null;
  private tripCanvas: HTMLCanvasElement | null = null;
  private tripTexture: THREE.CanvasTexture | null = null;
  private lastTripDisplayKey = '';

  // Phase 05 non-destructive interior windshield condensation & frost perimeter overlay
  private windshieldFxMesh: THREE.Mesh | null = null;
  private windshieldFxMat: THREE.MeshBasicMaterial | null = null;
  private windshieldCondTex: THREE.CanvasTexture | null = null;
  private windshieldFrostTex: THREE.CanvasTexture | null = null;

  // Diagnostic wheel strut lines & ground markers (hidden by default)
  private diagWheelStruts = new Map<WheelId, THREE.Mesh>();
  private diagWheelContacts = new Map<WheelId, THREE.Mesh>();

  constructor(options?: { isSoftwareGl?: boolean; enableSpotlights?: boolean }) {
    this.isSoftwareGl = Boolean(options?.isSoftwareGl);
    this.root = new THREE.Group();
    this.root.name = 'VehicleAssetAdapter_Root';

    this.visualRoot = new THREE.Group();
    this.visualRoot.name = 'Vehicle_VisualGeometry';
    this.root.add(this.visualRoot);

    this.interactionRoot = new THREE.Group();
    this.interactionRoot.name = 'Vehicle_InteractionHitboxes';
    this.root.add(this.interactionRoot);

    this.diagnosticsRoot = new THREE.Group();
    this.diagnosticsRoot.name = 'Vehicle_PhysicsDiagnostics';
    this.diagnosticsRoot.visible = false;
    this.root.add(this.diagnosticsRoot);

    // Mount dual-stage halogen headlights in +Z forward chassis frame (FL x=+0.64, FR x=-0.64, y=0.68, z=+2.24)
    this.leftHeadlight = new THREE.SpotLight(0xfff1d6, 0, 165, Math.PI / 4.2, 0.66, 1.22);
    this.leftHeadlight.position.set(0.64, 0.69, 2.24);
    this.leftHeadlight.target.position.set(0.45, -0.55, 34);

    this.rightHeadlight = new THREE.SpotLight(0xfff1d6, 0, 165, Math.PI / 4.2, 0.66, 1.22);
    this.rightHeadlight.position.set(-0.64, 0.69, 2.24);
    this.rightHeadlight.target.position.set(-0.45, -0.55, 34);

    // Broad near-road fill beam illuminating asphalt, shoulders, and fences right ahead of the hood
    this.headlightNearFill = new THREE.SpotLight(0xffe9c2, 0, 44, Math.PI / 2.6, 0.85, 1.35);
    this.headlightNearFill.position.set(0.0, 0.64, 2.28);
    this.headlightNearFill.target.position.set(0.0, -0.75, 12.5);

    if (options?.enableSpotlights !== false) {
      this.root.add(this.leftHeadlight, this.leftHeadlight.target);
      this.root.add(this.rightHeadlight, this.rightHeadlight.target);
      this.root.add(this.headlightNearFill, this.headlightNearFill.target);
    }

    // Subtle 1980s warm amber-green instrument binnacle illumination tucked into cluster recess (never floods steering wheel)
    this.dashBacklight = new THREE.PointLight(0xdfa250, 0.16, 0.62, 2.2);
    this.dashBacklight.position.set(0.35, 0.96, 0.64);
    this.root.add(this.dashBacklight);

    // Cabin interior dome light (ceiling center)
    this.domeLight = new THREE.PointLight(0xffd79e, 0.0, 2.4, 1.8);
    this.domeLight.position.set(0.0, 1.31, 0.05);
    this.root.add(this.domeLight);

    this.buildVolumetricHeadlightCones();
    this.buildUnderbodyContactShadow();
    this.buildInteractionHitboxes();
    this.buildDiagnosticsOverlay();
    this.buildWindshieldStoryOverlay();
  }

  private buildVolumetricHeadlightCones(): void {
    this.beamConeMat = createHeadlightVolumetricMaterial();
    // Tapered open cone pointing along +Z from each headlamp lens
    const coneLen = 19.5;
    const coneGeo = new THREE.CylinderGeometry(0.14, 2.45, coneLen, 18, 1, true);
    coneGeo.rotateX(Math.PI / 2);
    coneGeo.translate(0, 0, coneLen * 0.5);

    this.leftBeamCone = new THREE.Mesh(coneGeo, this.beamConeMat);
    this.leftBeamCone.position.set(0.64, 0.67, 2.28);
    this.leftBeamCone.rotation.set(0.045, 0.015, 0);
    this.leftBeamCone.visible = false;
    this.leftBeamCone.renderOrder = 6;

    this.rightBeamCone = new THREE.Mesh(coneGeo, this.beamConeMat);
    this.rightBeamCone.position.set(-0.64, 0.67, 2.28);
    this.rightBeamCone.rotation.set(0.045, -0.015, 0);
    this.rightBeamCone.visible = false;
    this.rightBeamCone.renderOrder = 6;

    this.root.add(this.leftBeamCone, this.rightBeamCone);
  }

  private buildUnderbodyContactShadow(): void {
    this.underbodyShadowTex = createUnderbodyContactShadowTexture();
    if (!this.underbodyShadowTex) return;
    const mat = new THREE.MeshBasicMaterial({
      map: this.underbodyShadowTex,
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    const geo = new THREE.PlaneGeometry(2.18, 5.15);
    geo.rotateX(-Math.PI / 2);
    this.underbodyShadowMesh = new THREE.Mesh(geo, mat);
    this.underbodyShadowMesh.name = 'Volvo240_UnderbodyContactShadow';
    this.underbodyShadowMesh.position.set(0, 0.018, 0.08);
    this.underbodyShadowMesh.renderOrder = 1;
    this.root.add(this.underbodyShadowMesh);
  }

  public configureRenderingQuality(options: {
    volumetricHeadlights: boolean;
    castHeadlightShadows: boolean;
    shadowMapSize: number;
  }): void {
    this.volumetricHeadlightsEnabled = options.volumetricHeadlights;
    const allowShadow = options.castHeadlightShadows && !this.isSoftwareGl;
    // Use right headlight as the single directional-tight shadow caster to keep shadow cost crisp & bounded
    this.rightHeadlight.castShadow = allowShadow;
    this.leftHeadlight.castShadow = false;
    if (allowShadow) {
      const sz = Math.max(512, Math.min(2048, options.shadowMapSize));
      if (this.rightHeadlight.shadow.mapSize.width !== sz) {
        this.rightHeadlight.shadow.mapSize.set(sz, sz);
        this.rightHeadlight.shadow.map?.dispose();
        this.rightHeadlight.shadow.map = null;
      }
      this.rightHeadlight.shadow.camera.near = 1.2;
      this.rightHeadlight.shadow.camera.far = 96;
      this.rightHeadlight.shadow.bias = -0.00045;
      this.rightHeadlight.shadow.normalBias = 0.03;
    }
  }

  /**
   * Binds a live rearview mirror RenderTarget texture (Medium/High hardware GPU)
   * or reverts cleanly to the period-accurate night-road fallback mirror texture.
   */
  public setRearviewMirrorTexture(texture: THREE.Texture | null): void {
    if (!this.interiorMirrorMat) return;
    if (texture) {
      this.interiorMirrorMat.map = texture;
      this.interiorMirrorMat.color.setHex(0xd6e0e6);
      this.interiorMirrorMat.roughness = 0.08;
      this.interiorMirrorMat.metalness = 0.15;
    } else {
      this.interiorMirrorMat.map = this.fallbackMirrorTex;
      this.interiorMirrorMat.color.setHex(0xb8c5cf);
      this.interiorMirrorMat.roughness = 0.14;
      this.interiorMirrorMat.metalness = 0.52;
    }
    this.interiorMirrorMat.needsUpdate = true;
  }

  public getInteriorMirrorMesh(): THREE.Mesh | null {
    return this.interiorMirrorMesh;
  }

  public getLeftExteriorMirrorMesh(): THREE.Mesh | null {
    return this.leftExteriorMirrorMesh;
  }

  public getRightExteriorMirrorMesh(): THREE.Mesh | null {
    return this.rightExteriorMirrorMesh;
  }

  /**
   * Binds a real-time reflection RenderTarget texture independently to either
   * `Mirror_Face_FL` (left) or `Mirror_Face_FR` (right) without altering original GLB geometry.
   */
  public setExteriorMirrorTexture(side: 'left' | 'right', texture: THREE.Texture | null): void {
    const mat = side === 'left' ? this.leftExteriorMirrorMat : this.rightExteriorMirrorMat;
    if (!mat) return;
    if (texture) {
      mat.uniforms.tReflection.value = texture;
      mat.uniforms.uHasTexture.value = 1.0;
      mat.uniforms.uTextureIsSrgb.value = texture.colorSpace === THREE.SRGBColorSpace ? 1.0 : 0.0;
    } else if (this.fallbackMirrorTex) {
      mat.uniforms.tReflection.value = this.fallbackMirrorTex;
      mat.uniforms.uHasTexture.value = 1.0;
      mat.uniforms.uTextureIsSrgb.value = 1.0;
    } else {
      mat.uniforms.tReflection.value = null;
      mat.uniforms.uHasTexture.value = 0.0;
    }
  }

  /**
   * Creates a restrained interior perimeter condensation / fictional frost layer aligned to
   * the Volvo 240 windshield inner plane. Keeps the center driver sightline clear for readability.
   */
  private buildWindshieldStoryOverlay(): void {
    if (typeof document === 'undefined') return;
    const makeEdgeTex = (mode: 'condensation' | 'frost'): THREE.CanvasTexture => {
      const c = document.createElement('canvas');
      c.width = 512;
      c.height = 256;
      const ctx = c.getContext('2d');
      if (ctx) {
        ctx.clearRect(0, 0, 512, 256);
        const grad = ctx.createRadialGradient(256, 128, 72, 256, 128, 268);
        if (mode === 'condensation') {
          grad.addColorStop(0.0, 'rgba(185, 206, 224, 0.0)');
          grad.addColorStop(0.56, 'rgba(176, 198, 218, 0.06)');
          grad.addColorStop(0.84, 'rgba(182, 204, 224, 0.36)');
          grad.addColorStop(1.0, 'rgba(196, 216, 234, 0.65)');
          ctx.fillStyle = grad;
          ctx.fillRect(0, 0, 512, 256);
        } else {
          // Soft translucent rime border keeping center driver view open
          grad.addColorStop(0.0, 'rgba(205, 232, 252, 0.0)');
          grad.addColorStop(0.52, 'rgba(195, 226, 248, 0.03)');
          grad.addColorStop(0.76, 'rgba(204, 232, 252, 0.34)');
          grad.addColorStop(0.92, 'rgba(220, 240, 255, 0.68)');
          grad.addColorStop(1.0, 'rgba(232, 246, 255, 0.86)');
          ctx.fillStyle = grad;
          ctx.fillRect(0, 0, 512, 256);

          // Organic frost cloudlets & micro-crystalline stippling along perimeter only
          let seed = 1337;
          const rand = () => {
            seed = (seed * 16807) % 2147483647;
            return (seed - 1) / 2147483646;
          };

          for (let i = 0; i < 180; i++) {
            const edge = i % 4;
            let x = 0;
            let y = 0;
            if (edge === 0) {
              x = rand() * 512;
              y = rand() * 52;
            } else if (edge === 1) {
              x = rand() * 512;
              y = 256 - rand() * 44;
            } else if (edge === 2) {
              x = rand() * 88;
              y = rand() * 256;
            } else {
              x = 512 - rand() * 88;
              y = rand() * 256;
            }
            const r = 6 + rand() * 22;
            const puff = ctx.createRadialGradient(x, y, 0, x, y, r);
            puff.addColorStop(0, `rgba(224, 242, 255, ${0.12 + rand() * 0.14})`);
            puff.addColorStop(1, 'rgba(200, 230, 250, 0)');
            ctx.fillStyle = puff;
            ctx.beginPath();
            ctx.arc(x, y, r, 0, Math.PI * 2);
            ctx.fill();
          }

          // Fine hair-thin dendritic ice needles strictly near glass frame edges
          ctx.strokeStyle = 'rgba(228, 246, 255, 0.32)';
          ctx.lineWidth = 0.75;
          for (let i = 0; i < 96; i++) {
            const edge = i % 4;
            let sx = 0;
            let sy = 0;
            let ang = 0;
            if (edge === 0) {
              sx = rand() * 512;
              sy = 1;
              ang = Math.PI * 0.5 + (rand() - 0.5) * 0.85;
            } else if (edge === 1) {
              sx = rand() * 512;
              sy = 255;
              ang = -Math.PI * 0.5 + (rand() - 0.5) * 0.85;
            } else if (edge === 2) {
              sx = 1;
              sy = rand() * 256;
              ang = (rand() - 0.5) * 0.85;
            } else {
              sx = 511;
              sy = rand() * 256;
              ang = Math.PI + (rand() - 0.5) * 0.85;
            }
            const len = 10 + rand() * 34;
            const ex = sx + Math.cos(ang) * len;
            const ey = sy + Math.sin(ang) * len;
            ctx.beginPath();
            ctx.moveTo(sx, sy);
            ctx.lineTo(ex, ey);
            for (const frac of [0.35, 0.68]) {
              const mx = sx + (ex - sx) * frac;
              const my = sy + (ey - sy) * frac;
              const bl = len * (0.34 - frac * 0.16);
              ctx.moveTo(mx, my);
              ctx.lineTo(mx + Math.cos(ang + 0.58) * bl, my + Math.sin(ang + 0.58) * bl);
              ctx.moveTo(mx, my);
              ctx.lineTo(mx + Math.cos(ang - 0.58) * bl, my + Math.sin(ang - 0.58) * bl);
            }
            ctx.stroke();
          }
        }
      }
      const tex = new THREE.CanvasTexture(c);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.needsUpdate = true;
      return tex;
    };

    this.windshieldCondTex = makeEdgeTex('condensation');
    this.windshieldFrostTex = makeEdgeTex('frost');
    this.windshieldFxMat = new THREE.MeshBasicMaterial({
      map: this.windshieldCondTex,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const geo = new THREE.PlaneGeometry(1.32, 0.56);
    this.windshieldFxMesh = new THREE.Mesh(geo, this.windshieldFxMat);
    // Positioned cleanly just inside the front Volvo 240 windshield rake (+Z forward)
    this.windshieldFxMesh.position.set(0.0, 1.155, 0.72);
    this.windshieldFxMesh.rotation.set(-0.56, Math.PI, 0);
    this.windshieldFxMesh.renderOrder = 11;
    this.windshieldFxMesh.visible = false;
    this.root.add(this.windshieldFxMesh);
  }

  public getSource(): VehicleAssetSource {
    return this.source;
  }

  public getLoadReport(): VehicleAssetLoadReport {
    return {
      source: this.source,
      assetPath: VOLVO_240_MAPPING.assetPath,
      activeTriangles: this.activeTriangles,
      archivedHiddenCount: this.archivedHiddenCount,
      boundControlNodes: this.pivots.size,
      missingControlNodes: [...this.missingControlNodes],
      textureCount: this.textureCount,
    };
  }

  /**
   * Loads the supplied high-detail Volvo240.glb via the single authoritative shared cache,
   * preserving 100% of original geometry, textures, and mechanical pivots without duplicate downloads.
   * Falls back transparently to the temporary sedan ONLY if forceFallback is set or loading fails.
   */
  public async load(options?: {
    url?: string;
    forceFallback?: boolean;
    fetcher?: SharedGlbFetcher;
  }): Promise<VehicleAssetLoadReport> {
    if (this.disposed) return this.getLoadReport();

    const url = options?.url ?? resolveAssetUrl(VOLVO_240_MAPPING.assetPath);
    if (options?.forceFallback) {
      this.mountTemporaryFallback();
      return this.getLoadReport();
    }

    try {
      const clonedScene = await sharedVolvoAssetCache.acquireClone({
        url,
        fetcher: options?.fetcher,
      });

      if (this.disposed) return this.getLoadReport();
      this.mountSuppliedGlb(clonedScene);
      return this.getLoadReport();
    } catch {
      if (this.disposed) return this.getLoadReport();
      this.mountTemporaryFallback();
      return this.getLoadReport();
    }
  }

  /**
   * Mounts a pre-loaded GLB scene (useful for caching or sharing cloned instances).
   */
  public mountSuppliedGlb(glbScene: THREE.Object3D): void {
    this.clearVisualRoot();
    this.source = 'supplied_volvo_240_glb';

    const archivedSet = new Set(VOLVO_240_MAPPING.archivedExcludedNodes);
    const seenTextures = new Set<THREE.Texture>();
    let triCount = 0;
    let archivedHidden = 0;

    // Preserve active Chassis scene while explicitly excluding/hiding any archived placeholder geometry
    // and legacy pure_black steering-ring duplicate overlapping the detailed Volvo 240 steering grip
    glbScene.traverse((obj) => {
      if (archivedSet.has(obj.name) || obj.name.toUpperCase().includes('SOURCE ARCHIVE')) {
        obj.visible = false;
        archivedHidden += 1;
        return;
      }

      // Hide legacy low-poly pure_black Steering Wheel duplicate sitting inside the high-detail grip
      if (
        (obj.name === 'Steering Wheel' || obj.name === 'Steering_Wheel') &&
        obj instanceof THREE.Mesh
      ) {
        obj.visible = false;
        archivedHidden += 1;
        return;
      }

      if (obj instanceof THREE.Mesh) {
        const geo = obj.geometry;
        if (geo) {
          if (geo.index) {
            triCount += Math.round(geo.index.count / 3);
          } else if (geo.attributes.position) {
            triCount += Math.round(geo.attributes.position.count / 3);
          }
        }

        const normObjName = this.normalizeNodeName(obj.name);
        const isGlassNode = VOLVO_240_MAPPING.nodes.glass.some(
          (g) => this.normalizeNodeName(g) === normObjName,
        );
        const isClusterGlassNode =
          normObjName === this.normalizeNodeName(VOLVO_240_MAPPING.nodes.gauges.clusterGlass);

        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const mat of mats) {
          if (!mat) continue;
          const std = mat as THREE.MeshStandardMaterial;
          if (std.map) seenTextures.add(std.map);
          if (std.normalMap) seenTextures.add(std.normalMap);
          if (std.roughnessMap) seenTextures.add(std.roughnessMap);
          if (std.metalnessMap) seenTextures.add(std.metalnessMap);

          // Apply authoritative Phase 06 October 2013 Volvo 240 PBR material & color-space calibration
          // (preserves 100% of original packed GLB geometry and texture resolutions)
          calibrateVolvoMaterial(mat, {
            isGlassNode,
            isClusterGlassNode,
            isSoftwareGl: this.isSoftwareGl,
            anisotropy: this.isSoftwareGl ? 1 : 4,
          });

          // Track emissive-capable materials for live backlighting & exterior lamps (using normalized GLTFLoader names)
          if (
            normObjName === this.normalizeNodeName(VOLVO_240_MAPPING.nodes.exteriorLights.headlampLensA) ||
            normObjName === this.normalizeNodeName(VOLVO_240_MAPPING.nodes.exteriorLights.headlampLensB)
          ) {
            this.headlightLensMeshes.push(obj);
          }
          if (normObjName === this.normalizeNodeName(VOLVO_240_MAPPING.nodes.exteriorLights.rearRed)) {
            this.taillightRedMeshes.push(obj);
          }
          if (
            normObjName === this.normalizeNodeName(VOLVO_240_MAPPING.nodes.gauges.dialSpeed) ||
            normObjName === this.normalizeNodeName(VOLVO_240_MAPPING.nodes.gauges.dialRpm) ||
            normObjName === this.normalizeNodeName(VOLVO_240_MAPPING.nodes.gauges.dialFuel) ||
            normObjName === this.normalizeNodeName(VOLVO_240_MAPPING.nodes.gauges.dialCoolant) ||
            normObjName === this.normalizeNodeName(VOLVO_240_MAPPING.nodes.hvac.legends)
          ) {
            if (std instanceof THREE.MeshStandardMaterial && !this.dialBacklightMats.includes(std)) {
              this.dialBacklightMats.push(std);
            }
          }
          if (
            std.name === '240 • Vermilion pointers' &&
            std instanceof THREE.MeshStandardMaterial &&
            !this.pointerBacklightMats.includes(std)
          ) {
            this.pointerBacklightMats.push(std);
          }
          if (
            normObjName === this.normalizeNodeName(VOLVO_240_MAPPING.nodes.radio.deck) &&
            std instanceof THREE.MeshStandardMaterial
          ) {
            if (!this.radioDisplayMats.includes(std)) {
              this.radioDisplayMats.push(std);
            }
          }
          if (
            normObjName === this.normalizeNodeName(VOLVO_240_MAPPING.nodes.gauges.telltales) &&
            std instanceof THREE.MeshStandardMaterial
          ) {
            if (!this.telltaleMats.includes(std)) {
              this.telltaleMats.push(std);
            }
          }
        }
      }
    });

    this.visualRoot.add(glbScene);
    this.mountInteriorRearviewMirror();
    this.bindExteriorSideMirrors(glbScene);
    this.mountLiveTripDisplay();
    this.activeTriangles = triCount;
    this.archivedHiddenCount = archivedHidden;
    this.textureCount = seenTextures.size;
    this.bindAllMappedPivots(glbScene);
  }

  /**
   * Locates and binds the actual left (`Mirror_Face_FL`) and right (`Mirror_Face_FR`)
   * exterior mirror glass surfaces inside Volvo240.glb independently, preserving original
   * mirror housings, mounting positions, and geometry while enabling planar-projected
   * real-time environmental reflections.
   */
  private bindExteriorSideMirrors(sceneRoot: THREE.Object3D): void {
    const leftNorm = this.normalizeNodeName(VOLVO_240_MAPPING.nodes.mirrors.leftFace);
    const rightNorm = this.normalizeNodeName(VOLVO_240_MAPPING.nodes.mirrors.rightFace);

    let foundLeft: THREE.Mesh | null = null;
    let foundRight: THREE.Mesh | null = null;
    this.leftExteriorMirrorMat = null;
    this.rightExteriorMirrorMat = null;

    sceneRoot.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      const norm = this.normalizeNodeName(obj.name);
      if (norm === leftNorm && !foundLeft) {
        foundLeft = obj;
      } else if (norm === rightNorm && !foundRight) {
        foundRight = obj;
      }
    });

    this.leftExteriorMirrorMesh = foundLeft;
    this.rightExteriorMirrorMesh = foundRight;

    this.root.updateMatrixWorld(true);

    if (foundLeft) {
      const leftMesh: THREE.Mesh = foundLeft;
      const basisL = computeExteriorMirrorPlanarBasis(leftMesh, this.root);
      const matL = createExteriorMirrorGlassMaterial(basisL, this.fallbackMirrorTex);
      if (this.fallbackMirrorTex) {
        matL.uniforms.uTextureIsSrgb.value = 1.0;
      }
      leftMesh.material = matL;
      this.leftExteriorMirrorMat = matL;
    }

    if (foundRight) {
      const rightMesh: THREE.Mesh = foundRight;
      const basisR = computeExteriorMirrorPlanarBasis(rightMesh, this.root);
      const matR = createExteriorMirrorGlassMaterial(basisR, this.fallbackMirrorTex);
      if (this.fallbackMirrorTex) {
        matR.uniforms.uTextureIsSrgb.value = 1.0;
      }
      rightMesh.material = matR;
      this.rightExteriorMirrorMat = matR;
    }
  }

  /**
   * Mounts a flush high-contrast mechanical digit strip inside the Volvo 240's speedometer
   * Trip Miles window (000.0 - 999.9 mi, white tenths wheel) while leaving original GLB
   * counter geometry intact and flush.
   */
  private mountLiveTripDisplay(): void {
    if (typeof document === 'undefined') return;
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 64;
    this.tripCanvas = canvas;
    this.lastTripDisplayKey = '';

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.minFilter = THREE.LinearFilter;
    tex.magFilter = THREE.LinearFilter;
    this.tripTexture = tex;

    const mat = new THREE.MeshBasicMaterial({
      map: tex,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    const plane = new THREE.Mesh(new THREE.PlaneGeometry(0.0245, 0.0074), mat);
    plane.name = 'Live_Trip_Miles_Overlay';
    // Match exact position and tilt of Trip miles counter window in Volvo240.glb, offset 0.8mm toward driver
    plane.position.set(0.433, 0.9322, 0.6494);
    plane.quaternion.set(0, -0.777146, 0.62932, 0);
    // Rotate plane local +Z normal to align with counter window's local +Y face normal
    plane.rotateX(-Math.PI / 2);
    this.visualRoot.add(plane);
    this.redrawTripCanvas(0);
  }

  private redrawTripCanvas(tripMiles: number): void {
    if (!this.tripCanvas || !this.tripTexture) return;
    const tenths = Math.max(0, Math.floor(tripMiles * 10 + 1e-4)) % 10000;
    const key = String(tenths);
    if (key === this.lastTripDisplayKey) return;
    this.lastTripDisplayKey = key;

    const ctx = this.tripCanvas.getContext('2d');
    if (!ctx) return;

    const digits = key.padStart(4, '0');
    ctx.fillStyle = '#181a1c';
    ctx.fillRect(0, 0, 256, 64);

    for (let i = 0; i < 4; i++) {
      const x = i * 64;
      const isTenths = i === 3;
      ctx.fillStyle = isTenths ? '#e4e0d4' : '#25282c';
      ctx.fillRect(x + 3, 4, 58, 56);
      ctx.strokeStyle = '#0f1012';
      ctx.lineWidth = 3;
      ctx.strokeRect(x + 2, 3, 60, 58);

      ctx.fillStyle = isTenths ? '#151719' : '#ebe7dc';
      ctx.font = 'bold 42px monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(digits[i], x + 32, 34);
    }
    this.tripTexture.needsUpdate = true;
  }

  /**
   * Adds a period-accurate interior rearview mirror mounted to the upper windshield header.
   * Supports both preset-scaled live reflection RenderTarget (Medium/High hardware GPU)
   * and an atmospheric night-road/treeline painted reflection fallback (Low / software GL).
   */
  private createFallbackMirrorTexture(): THREE.CanvasTexture | null {
    if (typeof document === 'undefined') return null;
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 64;
    const ctx = c.getContext('2d');
    if (ctx) {
      // Subtle night sky -> dark pine treeline -> receding asphalt ribbon
      const sky = ctx.createLinearGradient(0, 0, 0, 64);
      sky.addColorStop(0.0, '#0c1520');
      sky.addColorStop(0.45, '#13202e');
      sky.addColorStop(0.54, '#0c1216');
      sky.addColorStop(1.0, '#171c20');
      ctx.fillStyle = sky;
      ctx.fillRect(0, 0, 256, 64);

      // Faint receding highway trapezoid & dim red taillight bounce
      ctx.fillStyle = '#23282e';
      ctx.beginPath();
      ctx.moveTo(114, 34);
      ctx.lineTo(142, 34);
      ctx.lineTo(186, 64);
      ctx.lineTo(70, 64);
      ctx.closePath();
      ctx.fill();

      // Dashed faint yellow center line receding
      ctx.strokeStyle = 'rgba(155, 132, 74, 0.32)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(128, 36);
      ctx.lineTo(128, 62);
      ctx.stroke();

      // Subtle dark rear window / C-pillar framing vignette
      const vig = ctx.createRadialGradient(128, 32, 38, 128, 32, 134);
      vig.addColorStop(0, 'rgba(0,0,0,0)');
      vig.addColorStop(1, 'rgba(2,4,7,0.52)');
      ctx.fillStyle = vig;
      ctx.fillRect(0, 0, 256, 64);
    }
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    return tex;
  }

  private mountInteriorRearviewMirror(): void {
    const mirrorGroup = new THREE.Group();
    mirrorGroup.name = 'Interior_Rearview_Mirror_Assembly';
    const frameMat = new THREE.MeshStandardMaterial({
      color: 0x17191c,
      roughness: 0.72,
      metalness: 0.12,
    });
    const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.01, 0.085, 8), frameMat);
    stem.position.set(0.0, 1.285, 0.49);
    stem.rotation.x = 0.25;
    mirrorGroup.add(stem);

    const housing = new THREE.Mesh(new THREE.BoxGeometry(0.21, 0.056, 0.024), frameMat);
    housing.position.set(0.0, 1.242, 0.475);
    mirrorGroup.add(housing);

    this.fallbackMirrorTex = this.createFallbackMirrorTexture();
    const glassMat = new THREE.MeshStandardMaterial({
      color: 0xb8c5cf,
      map: this.fallbackMirrorTex,
      emissive: 0x000000,
      emissiveIntensity: 0,
      roughness: 0.14,
      metalness: 0.52,
      envMapIntensity: 0.65,
    });
    const face = new THREE.Mesh(new THREE.PlaneGeometry(0.194, 0.044), glassMat);
    face.name = 'Interior_Rearview_Mirror_Glass';
    face.position.set(0.0, 1.242, 0.462);
    face.rotation.y = Math.PI; // Faces -Z toward driver eyes
    mirrorGroup.add(face);
    this.interiorMirrorMat = glassMat;
    this.interiorMirrorMesh = face;
    this.visualRoot.add(mirrorGroup);
  }

  /**
   * Transparent temporary procedural boxy 1980s sedan fallback used ONLY if Volvo240.glb
   * cannot be loaded or during missing-asset fallback unit tests.
   */
  public mountTemporaryFallback(): void {
    this.clearVisualRoot();
    this.source = 'temporary_fallback';
    this.archivedHiddenCount = 0;

    const group = new THREE.Group();
    group.name = 'Chassis';

    const bodyMat = new THREE.MeshStandardMaterial({
      color: VOLVO_240_EXTERIOR_PAINT_HEX,
      roughness: 0.38,
      metalness: 0.22,
    });
    const darkMat = new THREE.MeshStandardMaterial({
      color: 0x1b1d20,
      roughness: 0.78,
      metalness: 0.1,
    });
    const needleMat = new THREE.MeshStandardMaterial({
      color: 0xd8432e,
      emissive: 0x6b1d12,
      emissiveIntensity: 0.3,
      roughness: 0.4,
    });

    // Simple boxy shell
    const lowerBody = new THREE.Mesh(new THREE.BoxGeometry(1.72, 0.56, 4.72), bodyMat);
    lowerBody.position.set(0, 0.58, 0.06);
    group.add(lowerBody);

    const roof = new THREE.Mesh(new THREE.BoxGeometry(1.48, 0.08, 2.0), bodyMat);
    roof.position.set(0, 1.38, -0.15);
    group.add(roof);

    const dash = new THREE.Mesh(new THREE.BoxGeometry(1.48, 0.28, 0.42), darkMat);
    dash.position.set(0, 0.86, 0.66);
    group.add(dash);

    // Mapped wheels
    const wheelPositions: Record<WheelId, [number, number, number]> = {
      FL: [0.727, 0.308, 1.448],
      FR: [-0.727, 0.308, 1.448],
      RL: [0.717, 0.308, -1.178],
      RR: [-0.717, 0.308, -1.178],
    };
    const tireGeo = new THREE.CylinderGeometry(0.308, 0.308, 0.21, 18);
    tireGeo.rotateZ(Math.PI / 2);
    for (const id of ['FL', 'FR', 'RL', 'RR'] as WheelId[]) {
      const steerNode = new THREE.Group();
      steerNode.name = VOLVO_240_MAPPING.nodes.wheels[id].steer;
      steerNode.position.set(...wheelPositions[id]);
      const rollNode = new THREE.Group();
      rollNode.name = VOLVO_240_MAPPING.nodes.wheels[id].roll;
      rollNode.add(new THREE.Mesh(tireGeo, darkMat));
      steerNode.add(rollNode);
      group.add(steerNode);
    }

    // Mapped steering column pivot
    const steerPivot = new THREE.Group();
    steerPivot.name = VOLVO_240_MAPPING.nodes.drivingControls.steeringColumn;
    steerPivot.position.set(0.37, 0.917, 0.477);
    steerPivot.quaternion.set(0, -0.839, 0.545, 0);
    const rim = new THREE.Mesh(new THREE.TorusGeometry(0.16, 0.018, 8, 24), darkMat);
    rim.rotation.x = Math.PI / 2;
    steerPivot.add(rim);
    group.add(steerPivot);

    // Mapped gauge needles
    const addNeedle = (name: string, pos: [number, number, number]) => {
      const n = new THREE.Mesh(new THREE.BoxGeometry(0.004, 0.003, 0.036), needleMat);
      n.name = name;
      n.position.set(...pos);
      n.quaternion.set(0, -0.777, 0.629, 0);
      group.add(n);
    };
    addNeedle(VOLVO_240_MAPPING.nodes.gauges.needleSpeed, [0.433, 0.961, 0.655]);
    addNeedle(VOLVO_240_MAPPING.nodes.gauges.needleRpm, [0.303, 0.961, 0.655]);
    addNeedle(VOLVO_240_MAPPING.nodes.gauges.needleFuel, [0.516, 0.967, 0.657]);
    addNeedle(VOLVO_240_MAPPING.nodes.gauges.needleCoolant, [0.22, 0.967, 0.657]);

    // Mapped wipers & mechanical levers
    const addPivot = (name: string, pos: [number, number, number], size: [number, number, number]) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(...size), darkMat);
      m.name = name;
      m.position.set(...pos);
      group.add(m);
    };
    addPivot(VOLVO_240_MAPPING.nodes.wipers.L, [0.554, 0.974, 0.964], [0.45, 0.015, 0.015]);
    addPivot(VOLVO_240_MAPPING.nodes.wipers.R, [-0.062, 0.99, 1.035], [0.45, 0.015, 0.015]);
    addPivot(VOLVO_240_MAPPING.nodes.drivingControls.gearLever, [-0.016, 0.515, 0.335], [0.03, 0.22, 0.03]);
    addPivot(VOLVO_240_MAPPING.nodes.drivingControls.handbrake, [0.063, 0.487, -0.215], [0.03, 0.05, 0.24]);
    addPivot(VOLVO_240_MAPPING.nodes.drivingControls.pedalAccelerator, [0.285, 0.639, 0.86], [0.04, 0.16, 0.02]);
    addPivot(VOLVO_240_MAPPING.nodes.drivingControls.pedalBrake, [0.4, 0.67, 0.832], [0.06, 0.16, 0.02]);
    addPivot(VOLVO_240_MAPPING.nodes.drivingControls.pedalClutch, [0.515, 0.666, 0.817], [0.05, 0.16, 0.02]);
    addPivot(VOLVO_240_MAPPING.nodes.panels.glovebox, [-0.372, 0.844, 0.697], [0.38, 0.12, 0.03]);

    // Trip drums
    VOLVO_240_MAPPING.nodes.gauges.tripDrums.forEach((name, idx) => {
      addPivot(name, [0.442 - idx * 0.006, 0.932, 0.65], [0.005, 0.008, 0.008]);
    });

    // Fallback exterior mirror face placeholders so mirror bindings remain testable even in fallback mode
    const fallbackMirrorGeo = new THREE.PlaneGeometry(0.14, 0.08);
    const mirrorFaceFL = new THREE.Mesh(fallbackMirrorGeo, darkMat);
    mirrorFaceFL.name = VOLVO_240_MAPPING.nodes.mirrors.leftFace;
    mirrorFaceFL.position.set(0.797, 1.03, 0.507);
    mirrorFaceFL.rotation.y = Math.PI + 0.36;
    group.add(mirrorFaceFL);

    const mirrorFaceFR = new THREE.Mesh(fallbackMirrorGeo.clone(), darkMat);
    mirrorFaceFR.name = VOLVO_240_MAPPING.nodes.mirrors.rightFace;
    mirrorFaceFR.position.set(-0.797, 1.03, 0.507);
    mirrorFaceFR.rotation.y = Math.PI - 0.36;
    group.add(mirrorFaceFR);

    this.visualRoot.add(group);
    this.mountInteriorRearviewMirror();
    this.bindExteriorSideMirrors(group);

    let tris = 0;
    group.traverse((o) => {
      if (o instanceof THREE.Mesh && o.geometry.index) {
        tris += Math.round(o.geometry.index.count / 3);
      }
    });
    this.activeTriangles = tris;
    this.textureCount = 0;
    this.bindAllMappedPivots(group);
  }

  private bindAllMappedPivots(sceneRoot: THREE.Object3D): void {
    this.pivots.clear();
    this.missingControlNodes = [];

    const m = VOLVO_240_MAPPING.nodes;
    const expectedNames: string[] = [
      m.wheels.FL.steer,
      m.wheels.FL.roll,
      m.wheels.FR.steer,
      m.wheels.FR.roll,
      m.wheels.RL.steer,
      m.wheels.RL.roll,
      m.wheels.RR.steer,
      m.wheels.RR.roll,
      m.doors.FL,
      m.doors.FR,
      m.doors.RL,
      m.doors.RR,
      m.doorLockPins.FL,
      m.doorLockPins.FR,
      m.windows.FL,
      m.windows.FR,
      m.wipers.L,
      m.wipers.R,
      m.panels.hood,
      m.panels.trunk,
      m.panels.fuelDoor,
      m.panels.glovebox,
      m.drivingControls.steeringColumn,
      m.drivingControls.gearLever,
      m.drivingControls.handbrake,
      m.drivingControls.pedalAccelerator,
      m.drivingControls.pedalBrake,
      m.drivingControls.pedalClutch,
      m.drivingControls.ignition,
      m.drivingControls.turnSignalStalk,
      m.drivingControls.wiperStalk,
      m.gauges.needleSpeed,
      m.gauges.needleRpm,
      m.gauges.needleFuel,
      m.gauges.needleCoolant,
      m.gauges.tripResetPlunger,
      ...m.gauges.tripDrums,
      ...m.gauges.odometerDrums,
      m.radio.power,
      m.radio.band,
      m.radio.volume,
      m.radio.tuning,
      m.radio.tapeEject,
      ...m.radio.presets,
      m.hvac.fanSpeed,
      m.hvac.tempSlider,
      m.hvac.vent,
      m.hvac.floor,
      m.hvac.defrost,
      m.hvac.recirc,
      m.dashSwitches.lights,
      m.dashSwitches.hazard,
      m.dashSwitches.demist,
      m.dashSwitches.aux,
    ];

    // Index every object by both exact and normalized name because GLTFLoader sanitizes spaces/dots
    const exactIndex = new Map<string, THREE.Object3D>();
    const normIndex = new Map<string, THREE.Object3D>();
    sceneRoot.traverse((obj) => {
      if (!obj.name) return;
      if (!exactIndex.has(obj.name)) exactIndex.set(obj.name, obj);
      const norm = this.normalizeNodeName(obj.name);
      if (norm && !normIndex.has(norm)) normIndex.set(norm, obj);
    });

    for (const name of expectedNames) {
      const obj = exactIndex.get(name) ?? normIndex.get(this.normalizeNodeName(name));
      if (obj) {
        this.pivots.set(name, {
          object: obj,
          basePos: obj.position.clone(),
          baseQuat: obj.quaternion.clone(),
        });
      } else {
        this.missingControlNodes.push(name);
      }
    }
  }

  private normalizeNodeName(name: string): string {
    return name.toLowerCase().replace(/[^a-z0-9]+/g, '');
  }

  private buildInteractionHitboxes(): void {
    const hitboxMat = new THREE.MeshBasicMaterial({
      visible: false,
    });

    const defs: Array<{
      pos: [number, number, number];
      size: [number, number, number];
      meta: VehicleInteractionHitboxMeta;
    }> = [
      {
        pos: [0.309, 0.877, 0.529],
        size: [0.065, 0.065, 0.065],
        meta: { controlId: 'ignition', labelEn: 'Ignition Key', labelVi: 'Khóa điện', hotkey: 'K' },
      },
      {
        pos: [-0.051, 0.643, 0.596],
        size: [0.05, 0.048, 0.05],
        meta: { controlId: 'headlights', labelEn: 'Headlights', labelVi: 'Đèn pha / Cốt', hotkey: 'F' },
      },
      {
        pos: [0.045, 0.643, 0.596],
        size: [0.05, 0.048, 0.05],
        meta: { controlId: 'hazard_lights', labelEn: 'Hazard Lights', labelVi: 'Đèn cảnh báo' },
      },
      {
        pos: [-0.003, 0.643, 0.596],
        size: [0.05, 0.048, 0.05],
        meta: { controlId: 'demist', labelEn: 'Rear Demist', labelVi: 'Sấy kính sau' },
      },
      {
        pos: [-0.099, 0.643, 0.596],
        size: [0.05, 0.048, 0.05],
        meta: { controlId: 'interior_light', labelEn: 'Dome Light', labelVi: 'Đèn trần cabin', hotkey: 'T' },
      },
      {
        pos: [0.327, 0.883, 0.552],
        size: [0.095, 0.065, 0.07],
        meta: { controlId: 'wiper_stalk', labelEn: 'Wipers', labelVi: 'Cần gạt mưa', hotkey: 'X' },
      },
      {
        pos: [0.413, 0.883, 0.552],
        size: [0.095, 0.065, 0.07],
        meta: { controlId: 'high_beams', labelEn: 'High Beams / Stalk', labelVi: 'Đèn pha xa', hotkey: 'B' },
      },
      {
        pos: [0.487, 0.918, 0.635],
        size: [0.055, 0.055, 0.06],
        meta: { controlId: 'trip_reset', labelEn: 'Reset Trip Meter', labelVi: 'Đặt lại Trip (mi)' },
      },
      {
        pos: [0.06, 0.797, 0.637],
        size: [0.05, 0.05, 0.05],
        meta: { controlId: 'radio_power', labelEn: 'Radio Power', labelVi: 'Nguồn Radio', hotkey: 'R' },
      },
      {
        pos: [-0.112, 0.797, 0.637],
        size: [0.05, 0.05, 0.05],
        meta: { controlId: 'radio_band', labelEn: 'Radio AM/FM', labelVi: 'Chuyển AM/FM' },
      },
      {
        pos: [0.059, 0.838, 0.645],
        size: [0.052, 0.052, 0.055],
        meta: { controlId: 'radio_volume', labelEn: 'Radio Volume', labelVi: 'Âm lượng Radio' },
      },
      {
        pos: [-0.114, 0.838, 0.645],
        size: [0.052, 0.052, 0.055],
        meta: { controlId: 'radio_tune', labelEn: 'Radio Tuning', labelVi: 'Dò sóng Radio' },
      },
      {
        pos: [-0.027, 0.793, 0.634],
        size: [0.12, 0.036, 0.05],
        meta: { controlId: 'radio_preset_2', labelEn: 'Radio Preset', labelVi: 'Kênh Radio' },
      },
      {
        pos: [-0.088, 0.818, 0.641],
        size: [0.048, 0.042, 0.05],
        meta: { controlId: 'tape_eject', labelEn: 'Cassette Eject', labelVi: 'Khay băng Cassette' },
      },
      {
        pos: [-0.106, 0.726, 0.609],
        size: [0.065, 0.06, 0.06],
        meta: { controlId: 'climate_fan', labelEn: 'Climate Fan', labelVi: 'Quạt sưởi cabin', hotkey: 'H' },
      },
      {
        pos: [-0.007, 0.725, 0.612],
        size: [0.11, 0.055, 0.06],
        meta: { controlId: 'climate_temp', labelEn: 'Climate Temp', labelVi: 'Nhiệt độ sưởi' },
      },
      {
        pos: [-0.05, 0.69, 0.6],
        size: [0.06, 0.04, 0.05],
        meta: { controlId: 'climate_defrost', labelEn: 'Airflow: Defrost', labelVi: 'Gió: Sấy kính' },
      },
      {
        pos: [0.043, 0.69, 0.6],
        size: [0.06, 0.04, 0.05],
        meta: { controlId: 'climate_floor', labelEn: 'Airflow: Floor', labelVi: 'Gió: Sàn xe' },
      },
      {
        pos: [-0.004, 0.69, 0.6],
        size: [0.05, 0.04, 0.05],
        meta: { controlId: 'climate_vent', labelEn: 'Airflow: Vent', labelVi: 'Gió: Cửa gió' },
      },
      {
        pos: [-0.372, 0.844, 0.697],
        size: [0.38, 0.14, 0.08],
        meta: { controlId: 'glovebox', labelEn: 'Glovebox', labelVi: 'Hộc đồ phụ', hotkey: 'G' },
      },
      {
        pos: [0.063, 0.54, -0.14],
        size: [0.08, 0.12, 0.28],
        meta: { controlId: 'handbrake', labelEn: 'Handbrake', labelVi: 'Phanh tay', hotkey: 'Space' },
      },
      {
        pos: [0.69, 0.93, -0.02],
        size: [0.09, 0.09, 0.11],
        meta: { controlId: 'door_lock', labelEn: 'Door Lock Pin', labelVi: 'Chốt khóa cửa', hotkey: 'L' },
      },
      {
        pos: [0.0, 1.242, 0.468],
        size: [0.22, 0.075, 0.06],
        meta: { controlId: 'mirror_rear', labelEn: 'Rearview Mirror', labelVi: 'Gương chiếu hậu' },
      },
    ];

    for (const def of defs) {
      const box = new THREE.Mesh(new THREE.BoxGeometry(...def.size), hitboxMat);
      box.position.set(...def.pos);
      box.name = `Hitbox_${def.meta.controlId}`;
      box.userData = def.meta;
      this.interactionRoot.add(box);
      this.interactionHitboxes.push(box);
    }
  }

  private buildDiagnosticsOverlay(): void {
    const cfg = VOLVO_240_PHYSICS_CONFIG;

    // 1. Separated Physics Collision Proxy Wireframe Box (4.80 x 1.7374 x 1.4309 m)
    const proxyGeo = new THREE.EdgesGeometry(
      new THREE.BoxGeometry(cfg.bodyWidthM, cfg.bodyHeightM, cfg.bodyLengthM),
    );
    const proxyLines = new THREE.LineSegments(
      proxyGeo,
      new THREE.LineBasicMaterial({ color: 0x38bdf8 }),
    );
    proxyLines.position.set(0, cfg.bodyHeightM * 0.5, 0.06);
    this.diagnosticsRoot.add(proxyLines);

    // 2. Coordinate Axis Verification Gizmo at Chassis Origin (+X Red = Left, +Y Green = Up, +Z Blue = Forward)
    const axisLen = 1.6;
    const addAxis = (to: [number, number, number], color: number) => {
      const g = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(0, 0.35, 0),
        new THREE.Vector3(to[0], 0.35 + to[1], to[2]),
      ]);
      this.diagnosticsRoot.add(new THREE.Line(g, new THREE.LineBasicMaterial({ color })));
    };
    addAxis([axisLen, 0, 0], 0xef4444); // +X Left
    addAxis([0, axisLen, 0], 0x22c55e); // +Y Up
    addAxis([0, 0, axisLen * 1.6], 0x3b82f6); // +Z Forward

    // 3. Independent 4-Wheel Suspension Struts & Contact Discs
    const wheelMounts: Record<WheelId, [number, number]> = {
      FL: [0.727, 1.448],
      FR: [-0.727, 1.448],
      RL: [0.717, -1.178],
      RR: [-0.717, -1.178],
    };
    const strutMat = new THREE.MeshBasicMaterial({ color: 0xfacc15, wireframe: true });
    const discMat = new THREE.MeshBasicMaterial({ color: 0x4ade80, side: THREE.DoubleSide });

    for (const id of ['FL', 'FR', 'RL', 'RR'] as WheelId[]) {
      const [wx, wz] = wheelMounts[id];
      const strut = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.42, 8), strutMat);
      strut.position.set(wx, 0.38, wz);
      this.diagnosticsRoot.add(strut);
      this.diagWheelStruts.set(id, strut);

      const disc = new THREE.Mesh(new THREE.RingGeometry(0.11, 0.16, 16), discMat);
      disc.rotation.x = -Math.PI / 2;
      disc.position.set(wx, 0.02, wz);
      this.diagnosticsRoot.add(disc);
      this.diagWheelContacts.set(id, disc);
    }
  }

  public setDiagnosticsVisible(visible: boolean): void {
    this.diagnosticsRoot.visible = visible;
  }

  private setLocalRotation(name: string, axis: THREE.Vector3, angleRad: number): void {
    const p = this.pivots.get(name);
    if (!p) return;
    _qDelta.setFromAxisAngle(axis, angleRad);
    p.object.quaternion.copy(p.baseQuat).multiply(_qDelta);
  }

  /**
   * Synchronizes all mapped Volvo 240 mechanical pivots, analog gauges, physical trip meter drums,
   * exterior lamps, interior dome light, wipers, and diagnostics from unified simulation state.
   */
  public applyState(
    physics: VehiclePhysicsState,
    cockpit: CockpitState,
    interpolatedPose?: VehiclePoseSnapshot,
    options?: {
      headlightFlickerScale?: number;
      rearMirrorThreatGlow?: number;
      applyWorldTransform?: boolean;
      storyEffects?: StoryVehicleEffects | null;
      elapsedTimeS?: number;
    },
  ): void {
    const pose = interpolatedPose ?? physics.currPose;
    const m = VOLVO_240_MAPPING.nodes;

    if (options?.applyWorldTransform) {
      this.root.position.set(pose.x, pose.y, pose.z);
      this.root.rotation.order = 'YXZ';
      this.root.rotation.set(pose.pitch, pose.yaw, pose.roll);
    }

    // 1. Four Independent Wheels (suspension Y offset, front steer Y, roll spin +X)
    const wheelIds: WheelId[] = ['FL', 'FR', 'RL', 'RR'];
    for (const id of wheelIds) {
      const steerPivot = this.pivots.get(m.wheels[id].steer);
      if (steerPivot) {
        steerPivot.object.position.set(
          steerPivot.basePos.x,
          steerPivot.basePos.y + pose.wheelOffsetY[id],
          steerPivot.basePos.z,
        );
        _qDelta.setFromAxisAngle(_axisY, pose.wheelSteerRad[id]);
        steerPivot.object.quaternion.copy(steerPivot.baseQuat).multiply(_qDelta);
      }
      this.setLocalRotation(m.wheels[id].roll, _axisX, pose.wheelSpinRad[id]);

      // Update diagnostic wheel contact visualizers if visible
      if (this.diagnosticsRoot.visible) {
        const w = physics.wheels[id];
        const strut = this.diagWheelStruts.get(id);
        const disc = this.diagWheelContacts.get(id);
        if (strut) {
          const compScale = Math.max(0.35, 1.15 - w.compressionM * 3.5);
          strut.scale.set(1, compScale, 1);
          strut.position.y = 0.34 + pose.wheelOffsetY[id] * 0.5;
        }
        if (disc) {
          disc.visible = w.grounded;
          disc.position.y = 0.025 + pose.wheelOffsetY[id] - w.compressionM * 0.25;
        }
      }
    }

    // 2. Steering Wheel (rotates around steering column local Y axis)
    this.setLocalRotation(m.drivingControls.steeringColumn, _axisY, pose.steerWheelAngleRad);

    // 3. Gear Lever (5-speed + R H-pattern)
    const gearPivot = this.pivots.get(m.drivingControls.gearLever);
    if (gearPivot) {
      const gearPitchMap: Record<number, [number, number]> = {
        [-1]: [-0.2, 0.16],
        0: [0, 0],
        1: [0.22, -0.15],
        2: [-0.22, -0.15],
        3: [0.22, 0.0],
        4: [-0.22, 0.0],
        5: [0.22, 0.15],
      };
      const [gx, gz] = gearPitchMap[physics.gear] ?? [0, 0];
      gearPivot.object.quaternion.copy(gearPivot.baseQuat);
      _qDelta.setFromEuler(new THREE.Euler(gx, 0, gz, 'XYZ'));
      gearPivot.object.quaternion.multiply(_qDelta);
    }

    // 4. Handbrake Lever & Foot Pedals
    this.setLocalRotation(m.drivingControls.handbrake, _axisX, -cockpit.handbrakeAnim * 0.42);
    this.setLocalRotation(m.drivingControls.pedalAccelerator, _axisX, -physics.throttlePedal * 0.28);
    this.setLocalRotation(m.drivingControls.pedalBrake, _axisX, -physics.brakePedal * 0.24);
    this.setLocalRotation(m.drivingControls.pedalClutch, _axisX, -physics.clutchPedal * 0.26);

    // 5. Ignition Key, Turn Signal Stalk, Wiper Stalk
    this.setLocalRotation(
      m.drivingControls.ignition,
      _axisY,
      cockpit.ignitionOn ? (cockpit.starterCrankS > 0 ? 0.85 : 0.52) : 0,
    );
    this.setLocalRotation(
      m.drivingControls.turnSignalStalk,
      _axisZ,
      cockpit.turnSignal * 0.16 + (cockpit.headlightsMode === 'high' ? 0.08 : 0),
    );
    const wiperStalkStep =
      cockpit.wiperMode === 'off'
        ? 0
        : cockpit.wiperMode === 'intermittent'
          ? 0.1
          : cockpit.wiperMode === 'low'
            ? 0.2
            : 0.3;
    this.setLocalRotation(m.drivingControls.wiperStalk, _axisZ, -wiperStalkStep);

    // 6. Windshield Wipers (local Z sweep across windshield glass)
    this.setLocalRotation(m.wipers.L, _axisZ, -cockpit.wiperAngleRad);
    this.setLocalRotation(m.wipers.R, _axisZ, -cockpit.wiperAngleRad);

    // 7. Analog Instrument Cluster Needles (sweep cleanly around dial-face normal local Y)
    // Speedometer rest pose is at 0 MPH; 0..120 mph -> ~240 deg clockwise (-4.18 rad)
    const speedRatio = Math.max(0, Math.min(1, cockpit.gauges.speedMphNeedle / 120));
    this.setLocalRotation(m.gauges.needleSpeed, _axisY, -speedRatio * 4.18);

    // Tachometer rest pose sits at ~900 RPM; offset cleanly so 0 RPM drops to 0 and 7000 hits redline
    const rpmOffsetRatio = (cockpit.gauges.rpmNeedle - 900) / 7000;
    this.setLocalRotation(m.gauges.needleRpm, _axisY, -rpmOffsetRatio * 4.1);

    // Fuel & Coolant sub-gauges (~105 deg sweep)
    this.setLocalRotation(m.gauges.needleFuel, _axisY, -(cockpit.gauges.fuelNeedle - 0.5) * 1.75);
    this.setLocalRotation(
      m.gauges.needleCoolant,
      _axisY,
      -(cockpit.gauges.coolantNeedle - 0.5) * 1.75,
    );

    // 8. Physical Mechanical Mile Trip Meter (000.0 -> 999.9 mi) + Reset Plunger
    // Keep original GLB flat counter tiles flush inside the recessed window and update live canvas strip
    this.redrawTripCanvas(cockpit.tripMiles);
    const plunger = this.pivots.get(m.gauges.tripResetPlunger);
    if (plunger) {
      plunger.object.position.copy(plunger.basePos);
      plunger.object.position.z += cockpit.tripPlungerAnim * 0.008;
    }

    // 9. Radio Knobs, HVAC Fan/Temp Slider, Glovebox Door
    this.setLocalRotation(m.radio.volume, _axisY, -cockpit.radio.volume * 3.8);
    const freqNorm =
      cockpit.radio.band === 'FM'
        ? (cockpit.radio.frequency - 88.1) / (107.9 - 88.1)
        : (cockpit.radio.frequency - 540) / (1620 - 540);
    this.setLocalRotation(m.radio.tuning, _axisY, -freqNorm * 4.2);

    this.setLocalRotation(m.hvac.fanSpeed, _axisY, -cockpit.climate.fanSpeed * 0.65);
    const tempSliderPivot = this.pivots.get(m.hvac.tempSlider);
    if (tempSliderPivot) {
      tempSliderPivot.object.position.copy(tempSliderPivot.basePos);
      tempSliderPivot.object.position.x -= (cockpit.climate.tempSlider - 0.5) * 0.068;
    }

    // Glovebox hinges downward around local X
    this.setLocalRotation(m.panels.glovebox, _axisX, cockpit.gloveboxAnim * 0.92);

    // 10. Pre-Departure Doors, Lock Pins, Windows, Hood, Trunk, Fuel Door
    this.setLocalRotation(m.doors.FL, _axisY, -cockpit.doorAnim.FL * 1.05);
    this.setLocalRotation(m.doors.FR, _axisY, cockpit.doorAnim.FR * 1.05);
    this.setLocalRotation(m.doors.RL, _axisY, -cockpit.doorAnim.RL * 1.0);
    this.setLocalRotation(m.doors.RR, _axisY, cockpit.doorAnim.RR * 1.0);

    const pinFL = this.pivots.get(m.doorLockPins.FL);
    if (pinFL) {
      pinFL.object.position.set(
        pinFL.basePos.x,
        pinFL.basePos.y - (cockpit.doorsLocked ? 0.02 : 0),
        pinFL.basePos.z,
      );
    }
    const pinFR = this.pivots.get(m.doorLockPins.FR);
    if (pinFR) {
      pinFR.object.position.set(
        pinFR.basePos.x,
        pinFR.basePos.y - (cockpit.doorsLocked ? 0.02 : 0),
        pinFR.basePos.z,
      );
    }

    const winFL = this.pivots.get(m.windows.FL);
    if (winFL) {
      winFL.object.position.set(
        winFL.basePos.x,
        winFL.basePos.y - cockpit.windowAnim.FL * 0.34,
        winFL.basePos.z,
      );
    }
    const winFR = this.pivots.get(m.windows.FR);
    if (winFR) {
      winFR.object.position.set(
        winFR.basePos.x,
        winFR.basePos.y - cockpit.windowAnim.FR * 0.34,
        winFR.basePos.z,
      );
    }

    this.setLocalRotation(m.panels.hood, _axisX, -cockpit.hoodAnim * 0.72);
    this.setLocalRotation(m.panels.trunk, _axisX, cockpit.trunkAnim * 0.85);
    this.setLocalRotation(m.panels.fuelDoor, _axisY, cockpit.fuelDoorAnim * 1.05);

    // 11. Headlights, High Beams, Taillights, Dashboard Backlighting & Interior Dome Light
    // Narrative StoryVehicleEffects layer applies reversible visual overrides cleanly on top
    const se = options?.storyEffects ?? null;
    const tNow = options?.elapsedTimeS ?? 0;
    const cutoutKeep = se ? Math.max(0, 1 - se.electricalCutout) : 1;
    const storyHeadlightMult = se ? se.headlightMultiplier : 1;
    const instFlickerWave =
      se && se.instrumentFlicker > 0.02
        ? 1 - se.instrumentFlicker * (0.28 + 0.24 * Math.sin(tNow * 9.5) * Math.cos(tNow * 4.3))
        : 1;
    const dashMult = (se ? se.instrumentDimFactor : 1) * instFlickerWave * cutoutKeep;

    const powered = cockpit.electricalPowered && cutoutKeep > 0.08;
    const flicker = (options?.headlightFlickerScale ?? 1) * storyHeadlightMult;
    const beamOn = powered && cockpit.headlightsMode !== 'off';
    const isHigh = beamOn && cockpit.headlightsMode === 'high';

    const beamIntensity = beamOn ? (isHigh ? 255 : 168) * flicker : 0;
    const beamAngle = isHigh ? Math.PI / 3.75 : Math.PI / 4.25;
    const beamPenumbra = isHigh ? 0.54 : 0.68;
    const beamDist = isHigh ? 240 : 165;
    const beamHex = isHigh ? 0xfff7e6 : 0xfff0d4;
    const targetY = isHigh ? -0.05 : -0.62;
    const targetZ = isHigh ? 56 : 34;

    this.leftHeadlight.color.setHex(beamHex);
    this.rightHeadlight.color.setHex(beamHex);
    this.leftHeadlight.intensity = beamIntensity;
    this.rightHeadlight.intensity = beamIntensity;
    this.leftHeadlight.angle = beamAngle;
    this.rightHeadlight.angle = beamAngle;
    this.leftHeadlight.penumbra = beamPenumbra;
    this.rightHeadlight.penumbra = beamPenumbra;
    this.leftHeadlight.distance = beamDist;
    this.rightHeadlight.distance = beamDist;
    this.leftHeadlight.target.position.set(0.52, targetY, targetZ);
    this.rightHeadlight.target.position.set(-0.52, targetY, targetZ);

    // Near-road wide fill eliminates the dark dead zone right past the front bumper
    this.headlightNearFill.color.setHex(0xffe9c2);
    this.headlightNearFill.intensity = beamOn ? (isHigh ? 60 : 48) * flicker : 0;

    // Subtle atmospheric volumetric headlight cones (never blocks road sightline; disabled on Low preset)
    if (this.leftBeamCone && this.rightBeamCone && this.beamConeMat) {
      const showVolumetric = beamOn && this.volumetricHeadlightsEnabled && flicker > 0.1;
      this.leftBeamCone.visible = showVolumetric;
      this.rightBeamCone.visible = showVolumetric;
      if (showVolumetric) {
        this.beamConeMat.uniforms.uColor.value.setHex(beamHex);
        this.beamConeMat.uniforms.uOpacity.value = (isHigh ? 0.072 : 0.042) * Math.min(1.2, flicker);
        const coneScaleZ = isHigh ? 1.38 : 1.0;
        const conePitch = isHigh ? 0.015 : 0.048;
        this.leftBeamCone.scale.set(1, 1, coneScaleZ);
        this.rightBeamCone.scale.set(1, 1, coneScaleZ);
        this.leftBeamCone.rotation.x = conePitch;
        this.rightBeamCone.rotation.x = conePitch;
      }
    }

    for (const mesh of this.headlightLensMeshes) {
      const mat = mesh.material as THREE.MeshStandardMaterial;
      if (mat && mat.emissive) {
        mat.emissive.setHex(beamHex);
        mat.emissiveIntensity = beamOn ? (isHigh ? 2.8 : 1.85) * flicker : 0;
      }
    }

    const brakeLit = powered && (physics.brakePedal > 0.1 || beamOn);
    for (const mesh of this.taillightRedMeshes) {
      const mat = mesh.material as THREE.MeshStandardMaterial;
      if (mat && mat.emissive) {
        mat.emissive.setHex(0xd61f1f);
        mat.emissiveIntensity = brakeLit ? (physics.brakePedal > 0.1 ? 2.1 : 0.72) : 0;
      }
    }

    // Instrument cluster & HVAC legends warm vintage illumination (reversible story dimming/flicker)
    const dashLit = powered && (beamOn || cockpit.interiorLightOn);
    this.dashBacklight.intensity = dashLit ? 0.16 * dashMult : 0.01 * cutoutKeep;
    for (const mat of this.dialBacklightMats) {
      mat.emissive.setHex(0xc4944e);
      mat.emissiveIntensity = dashLit ? 0.36 * dashMult : 0.0;
    }
    for (const mat of this.pointerBacklightMats) {
      mat.emissive.setHex(0xd94426);
      mat.emissiveIntensity = dashLit ? 0.48 * dashMult : 0.0;
    }

    // Radio display glow (supports scripted Mile 6 interference without mutating cockpit.radio.power)
    const radioInterf = se ? se.radioInterference : 0;
    const radioVisuallyActive =
      (powered && cockpit.radio.power) || (cutoutKeep > 0.15 && radioInterf > 0.25);
    for (const mat of this.radioDisplayMats) {
      mat.emissive.setHex(
        cockpit.radio.cursedStatic || radioInterf > 0.3 ? 0xc86438 : 0x58a862,
      );
      const radioFlick =
        radioInterf > 0.25 ? 0.6 + Math.sin(tNow * 11.2) * 0.25 * radioInterf : 1;
      mat.emissiveIntensity = radioVisuallyActive ? 0.72 * radioFlick * cutoutKeep : 0.0;
    }

    // Warning telltales stay dark smoked lenses during normal cruising and illuminate ONLY on genuine active warning or high-beam indicator
    const activeWarningTell =
      cockpit.telltales.coolantHot ||
      cockpit.telltales.fuelLow ||
      cockpit.telltales.hazard ||
      (cockpit.telltales.battery && !cockpit.ignitionOn) ||
      (cockpit.telltales.brake && cockpit.handbrakeEngaged) ||
      (se !== null && se.electricalCutout > 0.35);
    const highBeamTell = cockpit.telltales.highBeam && beamOn;
    const tellLit = activeWarningTell || highBeamTell;
    const tellHex =
      cockpit.telltales.coolantHot || (se && se.electricalCutout > 0.35)
        ? 0xd93025
        : highBeamTell && !activeWarningTell
          ? 0x3b82f6
          : 0xd98a26;
    for (const mat of this.telltaleMats) {
      mat.color.setHex(tellLit ? tellHex : 0x22252a);
      mat.emissive.setHex(tellHex);
      mat.emissiveIntensity = tellLit ? 0.62 * Math.max(0.2, cutoutKeep) : 0.0;
    }

    // Interior dome light (respects manual toggle + subtle Mile 7/11 narrative pulse)
    const storyDomeBoost = se ? se.interiorLightPulse * 0.55 : 0;
    this.domeLight.intensity = cockpit.interiorLightOn
      ? 0.95 * cutoutKeep
      : storyDomeBoost * cutoutKeep;

    // Interior windshield condensation & fictional frost perimeter layer
    if (this.windshieldFxMesh && this.windshieldFxMat) {
      const frost = se ? se.windshieldFrost : 0;
      const cond = se ? se.windshieldCondensation : 0;
      const useFrost = frost >= cond && frost > 0.04;
      const strength = useFrost ? frost : cond;
      if (strength > 0.04) {
        const targetTex = useFrost ? this.windshieldFrostTex : this.windshieldCondTex;
        if (this.windshieldFxMat.map !== targetTex) {
          this.windshieldFxMat.map = targetTex;
          this.windshieldFxMat.needsUpdate = true;
        }
        this.windshieldFxMesh.visible = true;
        this.windshieldFxMat.opacity = Math.min(useFrost ? 0.62 : 0.42, strength * 0.65);
      } else {
        this.windshieldFxMesh.visible = false;
        this.windshieldFxMat.opacity = 0;
      }
    }

    // Rearview & exterior side mirrors subtle atmospheric reflection tint
    const threat = options?.rearMirrorThreatGlow ?? 0;
    if (this.interiorMirrorMat) {
      this.interiorMirrorMat.emissive.setHex(0x6b1b22);
      this.interiorMirrorMat.emissiveIntensity = threat;
    }
    if (this.leftExteriorMirrorMat) {
      this.leftExteriorMirrorMat.uniforms.uThreatGlow.value = threat * 0.65;
    }
    if (this.rightExteriorMirrorMat) {
      this.rightExteriorMirrorMat.uniforms.uThreatGlow.value = threat * 0.65;
    }
  }

  /**
   * Computes deterministic inspection camera presets in Chassis local coordinates (+Z forward, +X left).
   */
  public getLocalCameraPreset(preset: VehicleCameraPresetId): {
    position: THREE.Vector3;
    lookAt: THREE.Vector3;
    fov: number;
  } {
    const eye = VOLVO_240_MAPPING.driverEyeLocal;
    switch (preset) {
      case 'exterior':
        return {
          position: new THREE.Vector3(3.35, 1.55, 3.85),
          lookAt: new THREE.Vector3(0.0, 0.72, 0.15),
          fov: 46,
        };
      case 'headlights':
        return {
          position: new THREE.Vector3(1.85, 1.05, 5.2),
          lookAt: new THREE.Vector3(0.0, 0.65, 1.4),
          fov: 48,
        };
      case 'diag':
        return {
          position: new THREE.Vector3(3.9, 2.0, 3.7),
          lookAt: new THREE.Vector3(0.0, 0.68, 0.1),
          fov: 48,
        };
      case 'driver':
        return {
          position: new THREE.Vector3(eye.x, eye.y, eye.z),
          lookAt: new THREE.Vector3(eye.x - 0.04, 0.99, 1.8),
          fov: 64,
        };
      case 'cluster':
        return {
          position: new THREE.Vector3(0.368, 0.968, 0.435),
          lookAt: new THREE.Vector3(0.368, 0.958, 0.665),
          fov: 48,
        };
      case 'steering':
        return {
          position: new THREE.Vector3(0.37, 1.055, 0.02),
          lookAt: new THREE.Vector3(0.37, 0.915, 0.5),
          fov: 50,
        };
      case 'radio':
        return {
          position: new THREE.Vector3(0.04, 0.89, 0.18),
          lookAt: new THREE.Vector3(-0.025, 0.76, 0.635),
          fov: 44,
        };
      case 'console':
        return {
          position: new THREE.Vector3(0.28, 0.98, -0.05),
          lookAt: new THREE.Vector3(0.0, 0.58, 0.34),
          fov: 52,
        };
      case 'rear':
        return {
          position: new THREE.Vector3(0.02, 1.12, 0.24),
          lookAt: new THREE.Vector3(0.0, 0.82, -0.95),
          fov: 62,
        };
    }
  }

  private clearVisualRoot(): void {
    this.pivots.clear();
    this.headlightLensMeshes.length = 0;
    this.taillightRedMeshes.length = 0;
    this.dialBacklightMats.length = 0;
    this.pointerBacklightMats.length = 0;
    this.radioDisplayMats.length = 0;
    this.telltaleMats.length = 0;
    this.interiorMirrorMat = null;
    this.interiorMirrorMesh = null;
    this.leftExteriorMirrorMesh = null;
    this.rightExteriorMirrorMesh = null;
    this.leftExteriorMirrorMat = null;
    this.rightExteriorMirrorMat = null;
    this.fallbackMirrorTex?.dispose();
    this.fallbackMirrorTex = null;
    this.tripCanvas = null;
    this.tripTexture = null;
    this.lastTripDisplayKey = '';

    while (this.visualRoot.children.length > 0) {
      const child = this.visualRoot.children[0];
      this.visualRoot.remove(child);
      this.disposeSubtree(child);
    }
  }

  private disposeSubtree(node: THREE.Object3D): void {
    const disposedGeos = new Set<THREE.BufferGeometry>();
    const disposedMats = new Set<THREE.Material>();
    const disposedTex = new Set<THREE.Texture>();

    node.traverse((obj) => {
      if (obj instanceof THREE.Mesh || obj instanceof THREE.Line || obj instanceof THREE.LineSegments) {
        const isSharedGeo = Boolean(obj.userData?.sharedGlbGeometry);
        const isSharedTex = Boolean(obj.userData?.sharedGlbTextures);
        if (!isSharedGeo && obj.geometry && !disposedGeos.has(obj.geometry)) {
          disposedGeos.add(obj.geometry);
          obj.geometry.dispose();
        }
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const mat of mats) {
          if (!mat || disposedMats.has(mat)) continue;
          disposedMats.add(mat);
          if (!isSharedTex) {
            const std = mat as THREE.MeshStandardMaterial;
            for (const tex of [std.map, std.normalMap, std.roughnessMap, std.metalnessMap, std.emissiveMap]) {
              if (tex && !disposedTex.has(tex)) {
                disposedTex.add(tex);
                tex.dispose();
              }
            }
          }
          mat.dispose();
        }
      }
    });
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.clearVisualRoot();
    if (this.leftBeamCone) {
      this.root.remove(this.leftBeamCone);
      this.leftBeamCone.geometry.dispose();
      this.leftBeamCone = null;
    }
    if (this.rightBeamCone) {
      this.root.remove(this.rightBeamCone);
      this.rightBeamCone = null;
    }
    this.beamConeMat?.dispose();
    this.beamConeMat = null;
    if (this.underbodyShadowMesh) {
      this.root.remove(this.underbodyShadowMesh);
      this.underbodyShadowMesh.geometry.dispose();
      (this.underbodyShadowMesh.material as THREE.Material).dispose();
      this.underbodyShadowMesh = null;
    }
    this.underbodyShadowTex?.dispose();
    this.underbodyShadowTex = null;
    if (this.windshieldFxMesh) {
      this.root.remove(this.windshieldFxMesh);
      this.windshieldFxMesh.geometry.dispose();
      this.windshieldFxMesh = null;
    }
    this.windshieldFxMat?.dispose();
    this.windshieldFxMat = null;
    this.windshieldCondTex?.dispose();
    this.windshieldCondTex = null;
    this.windshieldFrostTex?.dispose();
    this.windshieldFrostTex = null;
    this.disposeSubtree(this.interactionRoot);
    this.disposeSubtree(this.diagnosticsRoot);
    this.interactionHitboxes.length = 0;
    this.diagWheelStruts.clear();
    this.diagWheelContacts.clear();
  }
}
