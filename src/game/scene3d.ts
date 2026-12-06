import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import type { CockpitState } from '../vehicle/cockpitState';
import {
  VehicleAssetAdapter,
  type VehicleAssetLoadReport,
  type VehicleCameraPresetId,
  type VehicleInteractionHitboxMeta,
} from '../vehicle/vehicleAssetAdapter';
import type { VehiclePhysicsState, VehiclePoseSnapshot } from '../vehicle/vehiclePhysics';
import { clampDriverCameraLook } from '../vehicle/volvoMapping';
import {
  WorldChunkStreamer,
  type GraphicsQualityPreset,
  type StreamingDiagnostics,
} from '../world/chunkStreamer';
import type { ProceduralWorldRoute } from '../world/routeGenerator';
import { WorldAssetLibrary } from '../world/worldAssetLibrary';
import type { BlendedWorldEnvironment } from '../world/worldEnvironment';
import { getMileConfig } from './miles';
import { createProceduralTextures, type ProceduralTextureSet } from './textures';
import type { HazardEntity, HazardType, SimulationState } from './types';

// Reusable scratch objects (zero GC in render loop)
const _dummy = new THREE.Object3D();
const _targetFogColor = new THREE.Color();
const _targetSkyColor = new THREE.Color();
const _targetHemiSky = new THREE.Color();
const _targetHemiGround = new THREE.Color();
const _targetMoonColor = new THREE.Color();
const _ndcVec = new THREE.Vector2();

const PARTICLE_COUNT = 120;

export function detectSoftwareGl(): boolean {
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param));
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

interface ParticleSlot {
  x: number; // lateral offset relative to road/car
  y: number; // vertical offset
  z: number; // forward offset along road tangent
  vx: number;
  vy: number;
  vz: number;
  size: number;
}

interface HazardVisual {
  group: THREE.Group;
  type: HazardType;
  eyeLeft?: THREE.Mesh;
  eyeRight?: THREE.Mesh;
}

export interface Phase04RenderContext {
  route: ProceduralWorldRoute;
  routeS: number;
  lateralOffsetM: number;
  blendedEnv: BlendedWorldEnvironment;
  graphicsQuality: GraphicsQualityPreset;
}

export class ElevenMilesScene {
  public readonly isSoftwareGl: boolean;
  public readonly renderer: THREE.WebGLRenderer;
  public readonly scene: THREE.Scene;
  public readonly camera: THREE.PerspectiveCamera;

  private container: HTMLElement;
  private textures: ProceduralTextureSet;
  private envRT: THREE.WebGLRenderTarget;

  // Lighting
  private fog: THREE.FogExp2;
  private hemiLight: THREE.HemisphereLight;
  private moonLight: THREE.DirectionalLight;
  private moonTarget: THREE.Object3D;

  // Phase 04 Authoritative Procedural World Asset Library & 93-Chunk Streamer
  private worldLibrary: WorldAssetLibrary;
  private chunkStreamer: WorldChunkStreamer | null = null;

  // Pooled atmospheric particle ring buffer (mist / frost / fire embers)
  private particleInst: THREE.InstancedMesh;
  private particleMat: THREE.MeshBasicMaterial;
  private particles: ParticleSlot[] = [];

  // Phase 03 High-Fidelity Volvo 240 Vehicle Asset Adapter + Window Knocker
  public readonly vehicleAdapter: VehicleAssetAdapter;
  private carRig: THREE.Group;
  private knockerGroup: THREE.Group;
  private vehicleMountedInInspect = false;
  private raycaster = new THREE.Raycaster();
  private onVehicleLoadedCallback: ((report: VehicleAssetLoadReport) => void) | null = null;

  // Dedicated Neutral / Night Inspection Showcase Scene (reuses single WebGLRenderer & envRT)
  private inspectScene: THREE.Scene;
  private inspectCamera: THREE.PerspectiveCamera;
  private inspectFloorNeutral: THREE.Mesh;
  private inspectGridNeutral: THREE.GridHelper;
  private inspectNightRoad: THREE.Group;
  private inspectHemi: THREE.HemisphereLight;
  private inspectKey: THREE.DirectionalLight;
  private inspectRim: THREE.DirectionalLight;
  private inspectCabinFill: THREE.PointLight;

  // Dynamic hazard visuals synced by entity id
  private hazardMap = new Map<number, HazardVisual>();

  // Smooth camera/state refs
  private currentFogDensity = 0.011;
  private currentFov = 64;
  private headSpringX = 0;
  private headSpringY = 0;
  private idleTime = 0;

  // Context loss flag
  private contextLost = false;
  private onContextLostBound: (e: Event) => void;
  private onContextRestoredBound: () => void;
  private resizeObserver: ResizeObserver;
  private onResizeCallback: ((w: number, h: number) => void) | null = null;

  constructor(container: HTMLElement) {
    this.container = container;
    this.isSoftwareGl = detectSoftwareGl();

    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.isSoftwareGl,
      powerPreference: 'high-performance',
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.18;
    this.renderer.setPixelRatio(
      this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2),
    );
    this.renderer.shadowMap.enabled = !this.isSoftwareGl;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    const w = container.clientWidth || window.innerWidth;
    const h = container.clientHeight || window.innerHeight;
    this.renderer.setSize(w, h);
    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#091321');
    this.fog = new THREE.FogExp2('#101d2d', 0.011);
    this.scene.fog = this.fog;

    // Extended far plane (420m) so Mile 5 Moonlit Lake & far canopy silhouettes read cleanly
    this.camera = new THREE.PerspectiveCamera(64, w / h, 0.08, 420);

    // Mandatory studio environment reflection map scaled down for midnight horror atmosphere
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.envRT = pmrem.fromScene(new RoomEnvironment(), 0.04);
    this.scene.environment = this.envRT.texture;
    this.scene.environmentIntensity = 0.22;
    pmrem.dispose();

    this.textures = createProceduralTextures(this.renderer);

    // Phase 04 shared PBR material + composite botanical geometry library (zero external 404s)
    this.worldLibrary = new WorldAssetLibrary(this.renderer);

    // Night hemisphere + moon directional lighting rig (balanced so terrain, forest & headlights read clearly)
    this.hemiLight = new THREE.HemisphereLight(0x3a5478, 0x0c1210, 0.36);
    this.scene.add(this.hemiLight);

    this.moonTarget = new THREE.Object3D();
    this.scene.add(this.moonTarget);

    this.moonLight = new THREE.DirectionalLight(0x88acd4, 0.42);
    this.moonLight.position.set(-28, 48, -24);
    this.moonLight.target = this.moonTarget;
    if (!this.isSoftwareGl) {
      this.moonLight.castShadow = true;
      this.moonLight.shadow.mapSize.set(1024, 1024);
      this.moonLight.shadow.camera.near = 4;
      this.moonLight.shadow.camera.far = 160;
      this.moonLight.shadow.camera.left = -45;
      this.moonLight.shadow.camera.right = 45;
      this.moonLight.shadow.camera.top = 45;
      this.moonLight.shadow.camera.bottom = -45;
      this.moonLight.shadow.bias = -0.0005;
      this.moonLight.shadow.normalBias = 0.02;
    }
    this.scene.add(this.moonLight);

    // Pooled Atmospheric Particle Ring Buffer (delicate mist / frost / fine embers)
    const pGeo = new THREE.DodecahedronGeometry(0.028, 0);
    this.particleMat = new THREE.MeshBasicMaterial({
      color: 0x9cb4c8,
      transparent: true,
      opacity: 0.24,
    });
    this.particleInst = new THREE.InstancedMesh(pGeo, this.particleMat, PARTICLE_COUNT);
    this.particleInst.frustumCulled = false;
    this.scene.add(this.particleInst);
    this.initParticles();

    // Phase 03 High-Fidelity Volvo 240 Vehicle Rig
    this.carRig = new THREE.Group();
    this.carRig.rotation.order = 'YXZ';
    this.scene.add(this.carRig);

    this.vehicleAdapter = new VehicleAssetAdapter({
      isSoftwareGl: this.isSoftwareGl,
      enableSpotlights: true,
    });
    this.vehicleAdapter.mountTemporaryFallback();
    this.vehicleAdapter.root.rotation.y = Math.PI;
    this.carRig.add(this.vehicleAdapter.root);

    // Parent driver-eye camera directly to vehicleAdapter.root (+Z forward inside chassis)
    this.camera.rotation.order = 'YXZ';
    this.vehicleAdapter.root.add(this.camera);
    this.camera.position.set(0.37, 1.135, -0.045);
    this.camera.rotation.set(0, Math.PI, 0);

    // Window knocker apparition outside passenger window (Mile 6/10)
    this.knockerGroup = this.buildWindowKnocker();
    this.carRig.add(this.knockerGroup);

    // Dedicated Neutral / Night Vehicle Inspection Showcase Scene (reuses single WebGLRenderer)
    this.inspectScene = new THREE.Scene();
    this.inspectScene.background = new THREE.Color('#bcc7d2');
    this.inspectScene.environment = this.envRT.texture;
    this.inspectScene.environmentIntensity = 0.85;
    this.inspectCamera = new THREE.PerspectiveCamera(48, w / h, 0.04, 240);

    this.inspectHemi = new THREE.HemisphereLight(0xf3f7fc, 0x626b75, 1.35);
    this.inspectKey = new THREE.DirectionalLight(0xfffaf0, 2.35);
    this.inspectKey.position.set(6.5, 9.5, 7.2);
    this.inspectRim = new THREE.DirectionalLight(0xd9e8ff, 1.05);
    this.inspectRim.position.set(-7.0, 5.5, -6.5);
    this.inspectCabinFill = new THREE.PointLight(0xfff5e8, 0.85, 3.8, 1.4);
    this.inspectCabinFill.position.set(0.05, 1.28, 0.15);
    this.inspectScene.add(
      this.inspectHemi,
      this.inspectKey,
      this.inspectRim,
      this.inspectCabinFill,
    );

    const floorGeo = new THREE.PlaneGeometry(80, 80);
    floorGeo.rotateX(-Math.PI / 2);
    this.inspectFloorNeutral = new THREE.Mesh(
      floorGeo,
      new THREE.MeshStandardMaterial({
        color: 0x8a929b,
        roughness: 0.88,
        metalness: 0.04,
      }),
    );
    this.inspectFloorNeutral.position.y = -0.002;
    this.inspectScene.add(this.inspectFloorNeutral);

    this.inspectGridNeutral = new THREE.GridHelper(32, 32, 0x4b5563, 0x6b7280);
    this.inspectGridNeutral.position.y = 0.002;
    this.inspectScene.add(this.inspectGridNeutral);

    this.inspectNightRoad = this.buildInspectNightRoad();
    this.inspectNightRoad.visible = false;
    this.inspectScene.add(this.inspectNightRoad);

    // Load supplied high-detail Volvo240.glb preserving 100% geometry & textures
    void this.vehicleAdapter.load().then((report) => {
      this.onVehicleLoadedCallback?.(report);
    });

    // Pre-warm shaders on GPU
    if (!this.isSoftwareGl) {
      this.renderer.compile(this.scene, this.camera);
    }

    // WebGL context loss listeners
    this.onContextLostBound = (e: Event) => {
      e.preventDefault();
      this.contextLost = true;
    };
    this.onContextRestoredBound = () => {
      this.contextLost = false;
    };
    this.renderer.domElement.addEventListener('webglcontextlost', this.onContextLostBound);
    this.renderer.domElement.addEventListener('webglcontextrestored', this.onContextRestoredBound);

    this.resizeObserver = new ResizeObserver(() => this.handleResize());
    this.resizeObserver.observe(container);
  }

  /**
   * Binds a deterministic Phase 04 ProceduralWorldRoute to the live 93-chunk streamer.
   */
  public attachWorldRoute(
    route: ProceduralWorldRoute,
    quality: GraphicsQualityPreset = 'high',
    initialRouteS = 0,
  ): void {
    if (this.chunkStreamer) {
      this.scene.remove(this.chunkStreamer.worldRoot);
      this.chunkStreamer.dispose();
      this.chunkStreamer = null;
    }

    this.chunkStreamer = new WorldChunkStreamer(
      route,
      this.worldLibrary,
      this.textures.mileSigns,
      quality,
    );
    this.scene.add(this.chunkStreamer.worldRoot);

    const startFrame = route.sampleAt(initialRouteS);
    this.chunkStreamer.syncRenderOrigin(startFrame.x, startFrame.y, startFrame.z, true);
    this.chunkStreamer.updateStreaming(initialRouteS, true);
  }

  public setGraphicsQuality(quality: GraphicsQualityPreset): void {
    this.chunkStreamer?.setGraphicsQuality(quality);
  }

  public syncWorldForTeleport(
    routeS: number,
    worldX: number,
    worldY: number,
    worldZ: number,
  ): void {
    if (!this.chunkStreamer) return;
    this.chunkStreamer.syncRenderOrigin(worldX, worldY, worldZ, true);
    this.chunkStreamer.updateStreaming(routeS, true);
  }

  public getWorldDiagnostics(): StreamingDiagnostics | null {
    return this.chunkStreamer ? this.chunkStreamer.getDiagnostics() : null;
  }

  private initParticles(): void {
    for (let i = 0; i < PARTICLE_COUNT; i++) {
      this.particles.push({
        x: (Math.random() - 0.5) * 28,
        y: 0.4 + Math.random() * 8,
        z: Math.random() * 65,
        vx: (Math.random() - 0.5) * 0.8,
        vy: -0.4 - Math.random() * 0.6,
        vz: 0,
        size: 0.55 + Math.random() * 0.9,
      });
    }
  }

  private updateParticles(
    carRenderX: number,
    carRenderY: number,
    carRenderZ: number,
    tx: number,
    tz: number,
    rx: number,
    rz: number,
    dt: number,
    mile: number,
    emberMix: number,
  ): void {
    const isEmbers = emberMix > 0.35 || mile === 8 || mile === 11;
    this.particleMat.color.setHex(
      mile === 8 ? 0xff7b33 : mile === 11 ? 0xff303d : mile === 5 ? 0x8be4f5 : 0x9cb4c8,
    );
    this.particleMat.opacity = isEmbers ? 0.78 : 0.22;

    for (let i = 0; i < PARTICLE_COUNT; i++) {
      const p = this.particles[i];
      p.x += p.vx * dt;
      p.y += (isEmbers ? Math.abs(p.vy) * 1.45 : p.vy) * dt;
      p.z -= (12 + (isEmbers ? 10 : 4)) * dt;

      if (p.z < -2 || p.y < 0.1 || p.y > 10) {
        p.x = (Math.random() - 0.5) * 28;
        p.y = isEmbers ? 0.3 + Math.random() * 3.5 : 1.0 + Math.random() * 7.5;
        p.z = 12 + Math.random() * 62;
      }

      const wx = carRenderX + rx * p.x + tx * p.z;
      const wz = carRenderZ + rz * p.x + tz * p.z;
      _dummy.position.set(wx, carRenderY + p.y, wz);
      _dummy.rotation.set(p.z * 0.2, p.x * 0.3, 0);
      _dummy.scale.setScalar(p.size * (isEmbers ? 1.05 : 0.65));
      _dummy.updateMatrix();
      this.particleInst.setMatrixAt(i, _dummy.matrix);
    }
    this.particleInst.instanceMatrix.needsUpdate = true;
  }

  private buildWindowKnocker(): THREE.Group {
    const knockerGroup = new THREE.Group();
    const shadowMat = new THREE.MeshStandardMaterial({
      color: 0x050507,
      roughness: 0.95,
    });
    const knockerHead = new THREE.Mesh(new THREE.SphereGeometry(0.18, 10, 10), shadowMat);
    knockerHead.scale.set(0.85, 1.3, 0.9);
    knockerHead.position.set(0, 0.22, 0);
    const knockerTorso = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.24, 0.72, 8), shadowMat);
    knockerTorso.position.set(0, -0.28, 0);
    const knockerEyeMat = new THREE.MeshBasicMaterial({ color: 0xffe4d6 });
    const kEyeL = new THREE.Mesh(new THREE.SphereGeometry(0.022, 6, 6), knockerEyeMat);
    kEyeL.position.set(-0.14, 0.24, -0.05);
    const kEyeR = new THREE.Mesh(new THREE.SphereGeometry(0.022, 6, 6), knockerEyeMat);
    kEyeR.position.set(-0.14, 0.24, 0.05);
    knockerGroup.add(knockerHead, knockerTorso, kEyeL, kEyeR);
    knockerGroup.position.set(1.26, 1.18, -0.58);
    knockerGroup.visible = false;
    return knockerGroup;
  }

  private buildInspectNightRoad(): THREE.Group {
    const group = new THREE.Group();
    const roadGeo = new THREE.PlaneGeometry(9.6, 140);
    roadGeo.rotateX(-Math.PI / 2);
    const roadMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: this.textures.roadColor,
      bumpMap: this.textures.roadBump,
      bumpScale: 0.08,
      roughness: 0.52,
      metalness: 0.14,
    });
    const road = new THREE.Mesh(roadGeo, roadMat);
    road.position.set(0, 0.0, 48);
    group.add(road);

    const floorGeo = new THREE.PlaneGeometry(160, 160);
    floorGeo.rotateX(-Math.PI / 2);
    const floor = new THREE.Mesh(
      floorGeo,
      new THREE.MeshStandardMaterial({
        color: 0x161d18,
        map: this.textures.groundColor,
        roughness: 0.96,
      }),
    );
    floor.position.set(0, -0.04, 48);
    group.add(floor);

    // Use composite Phase 04 pine meshes along the night inspection road (no cones)
    for (let i = 0; i < 20; i++) {
      const side = i % 2 === 0 ? -1 : 1;
      const z = 8 + Math.floor(i / 2) * 10.5;
      const x = side * (6.8 + (i % 3) * 2.1);
      const tree = new THREE.Group();
      const tr = new THREE.Mesh(this.worldLibrary.pineTrunkGeo, this.worldLibrary.barkDarkMaterial);
      const fo = new THREE.Mesh(
        this.worldLibrary.pineFoliageGeo,
        this.worldLibrary.foliageConiferMaterial,
      );
      tree.add(tr, fo);
      tree.position.set(x, 0, z);
      tree.rotation.y = (i * 1.1) % (Math.PI * 2);
      group.add(tree);
    }
    return group;
  }

  public setOnVehicleLoaded(cb: ((report: VehicleAssetLoadReport) => void) | null): void {
    this.onVehicleLoadedCallback = cb;
    if (cb && this.vehicleAdapter.getSource() !== 'loading') {
      cb(this.vehicleAdapter.getLoadReport());
    }
  }

  private ensureVehicleParent(inInspect: boolean): void {
    if (this.vehicleMountedInInspect === inInspect) return;
    this.vehicleMountedInInspect = inInspect;
    if (inInspect) {
      this.carRig.remove(this.vehicleAdapter.root);
      this.vehicleAdapter.root.position.set(0, 0, 0);
      this.vehicleAdapter.root.rotation.set(0, 0, 0);
      this.inspectScene.add(this.vehicleAdapter.root);
    } else {
      this.inspectScene.remove(this.vehicleAdapter.root);
      this.vehicleAdapter.root.position.set(0, 0, 0);
      this.vehicleAdapter.root.rotation.set(0, Math.PI, 0);
      this.carRig.add(this.vehicleAdapter.root);
    }
  }

  /**
   * Raycasts strictly against the lightweight invisible cockpit interaction hitboxes
   * (23 boxes instead of 352k visual triangles).
   */
  public pickCockpitControl(ndcX: number, ndcY: number): VehicleInteractionHitboxMeta | null {
    if (this.vehicleMountedInInspect) return null;
    this.vehicleAdapter.root.updateMatrixWorld(true);
    this.camera.updateMatrixWorld(true);
    _ndcVec.set(ndcX, ndcY);
    this.raycaster.setFromCamera(_ndcVec, this.camera);
    this.raycaster.far = 2.4;
    const hits = this.raycaster.intersectObjects(this.vehicleAdapter.interactionHitboxes, false);
    if (hits.length === 0) return null;
    return (hits[0].object.userData as VehicleInteractionHitboxMeta) ?? null;
  }

  /**
   * Renders the supplied Volvo 240 in neutral daylight studio OR night highway inspection mode
   * for visual validation of materials, gauges, headlights, and physics collision diagnostics.
   */
  public renderVehicleInspection(params: {
    preset: VehicleCameraPresetId;
    lighting: 'neutral' | 'night';
    showDiagnostics: boolean;
    physics: VehiclePhysicsState;
    cockpit: CockpitState;
    dt: number;
  }): void {
    if (this.contextLost) return;
    this.idleTime += params.dt;
    this.ensureVehicleParent(true);
    this.vehicleAdapter.setDiagnosticsVisible(params.showDiagnostics);
    this.vehicleAdapter.applyState(params.physics, params.cockpit, params.physics.currPose, {
      applyWorldTransform: false,
      headlightFlickerScale: 1,
      rearMirrorThreatGlow: 0,
    });

    const isNeutral = params.lighting === 'neutral';
    const isInterior =
      params.preset === 'driver' ||
      params.preset === 'cluster' ||
      params.preset === 'steering' ||
      params.preset === 'radio' ||
      params.preset === 'console' ||
      params.preset === 'rear';

    this.inspectFloorNeutral.visible = isNeutral;
    this.inspectGridNeutral.visible = isNeutral;
    this.inspectNightRoad.visible = !isNeutral;

    if (isNeutral) {
      this.inspectScene.background = new THREE.Color('#bcc7d2');
      this.inspectScene.fog = null;
      this.inspectScene.environmentIntensity = 0.85;
      this.inspectHemi.intensity = 1.4;
      this.inspectKey.intensity = 2.4;
      this.inspectRim.intensity = 1.1;
      this.inspectCabinFill.intensity = isInterior ? 1.55 : 0.35;
      this.renderer.toneMappingExposure = 1.12;
    } else {
      this.inspectScene.background = new THREE.Color('#050910');
      this.inspectScene.fog = new THREE.FogExp2('#070d16', 0.018);
      this.inspectScene.environmentIntensity = 0.16;
      this.inspectHemi.intensity = 0.22;
      this.inspectKey.intensity = 0.25;
      this.inspectRim.intensity = 0.18;
      this.inspectCabinFill.intensity = isInterior ? 0.22 : 0.06;
      this.renderer.toneMappingExposure = 1.18;
    }

    const camSpec = this.vehicleAdapter.getLocalCameraPreset(params.preset);
    this.inspectCamera.fov = camSpec.fov;
    this.inspectCamera.position.copy(camSpec.position);
    this.inspectCamera.lookAt(camSpec.lookAt);
    this.inspectCamera.updateProjectionMatrix();

    this.renderer.render(this.inspectScene, this.inspectCamera);
  }

  private createHazardMesh(entity: HazardEntity): HazardVisual {
    const group = new THREE.Group();

    if (entity.type === 'deadwood') {
      const barkMat = new THREE.MeshStandardMaterial({
        color: 0x2c2219,
        roughness: 0.95,
        metalness: 0.02,
      });
      const mossMat = new THREE.MeshStandardMaterial({
        color: 0x202d1d,
        roughness: 0.92,
      });
      const log = new THREE.Mesh(new THREE.CylinderGeometry(0.38, 0.52, 3.1, 8), barkMat);
      log.rotation.z = Math.PI / 2;
      log.position.y = 0.42;
      group.add(log);

      const branch1 = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.18, 1.5, 6), barkMat);
      branch1.position.set(-0.6, 0.95, 0.15);
      branch1.rotation.z = 0.52;
      branch1.rotation.x = 0.28;
      group.add(branch1);

      const branch2 = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.15, 1.25, 6), barkMat);
      branch2.position.set(0.75, 0.85, -0.18);
      branch2.rotation.z = -0.64;
      group.add(branch2);

      const rootBall = new THREE.Mesh(new THREE.DodecahedronGeometry(0.58, 0), mossMat);
      rootBall.position.set(1.45, 0.5, 0);
      group.add(rootBall);

      const shadowDisc = new THREE.Mesh(
        new THREE.CircleGeometry(1.75, 16),
        new THREE.MeshBasicMaterial({
          color: 0x000000,
          transparent: true,
          opacity: 0.45,
          depthWrite: false,
        }),
      );
      shadowDisc.rotation.x = -Math.PI / 2;
      shadowDisc.position.y = 0.035;
      group.add(shadowDisc);

      return { group, type: entity.type };
    }

    if (entity.type === 'crosser') {
      const bodyMat = new THREE.MeshStandardMaterial({
        color: 0x0a0b0e,
        roughness: 0.85,
        metalness: 0.08,
      });
      const body = new THREE.Mesh(new THREE.BoxGeometry(0.72, 0.62, 1.55), bodyMat);
      body.position.y = 1.05;
      group.add(body);

      const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.26, 0.72, 7), bodyMat);
      neck.position.set(0, 1.55, 0.58);
      neck.rotation.x = 0.45;
      group.add(neck);

      const head = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.34, 0.52), bodyMat);
      head.position.set(0, 1.88, 0.82);
      group.add(head);

      const legGeo = new THREE.CylinderGeometry(0.07, 0.05, 1.05, 6);
      const legPos = [
        [-0.25, 0.52, 0.52],
        [0.25, 0.52, 0.52],
        [-0.25, 0.52, -0.52],
        [0.25, 0.52, -0.52],
      ];
      for (const [lx, ly, lz] of legPos) {
        const leg = new THREE.Mesh(legGeo, bodyMat);
        leg.position.set(lx, ly, lz);
        group.add(leg);
      }

      const eyeMat = new THREE.MeshBasicMaterial({ color: 0xff5a26 });
      const eyeLeft = new THREE.Mesh(new THREE.SphereGeometry(0.06, 6, 6), eyeMat);
      eyeLeft.position.set(-0.1, 1.92, 1.08);
      const eyeRight = new THREE.Mesh(new THREE.SphereGeometry(0.06, 6, 6), eyeMat);
      eyeRight.position.set(0.1, 1.92, 1.08);
      group.add(eyeLeft, eyeRight);

      group.rotation.y = entity.facing > 0 ? Math.PI / 2 : -Math.PI / 2;
      return { group, type: entity.type, eyeLeft, eyeRight };
    }

    const isPale = entity.type === 'pale_entity';
    const figMat = new THREE.MeshStandardMaterial({
      color: isPale ? 0xd9dce2 : 0x090a0d,
      emissive: isPale ? 0x3b4452 : 0x000000,
      emissiveIntensity: isPale ? 0.55 : 0,
      roughness: isPale ? 0.42 : 0.92,
      metalness: 0.05,
    });

    const legsGeo = new THREE.CylinderGeometry(0.09, 0.07, 1.5, 7);
    const legL = new THREE.Mesh(legsGeo, figMat);
    legL.position.set(-0.16, 0.75, 0);
    const legR = new THREE.Mesh(legsGeo, figMat);
    legR.position.set(0.16, 0.75, 0);

    const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.18, 1.25, 8), figMat);
    torso.position.set(0, 2.02, 0);

    const head = new THREE.Mesh(new THREE.SphereGeometry(0.22, 10, 10), figMat);
    head.scale.set(0.84, 1.28, 0.9);
    head.position.set(0, 2.95, 0);

    const armGeo = new THREE.CylinderGeometry(0.06, 0.05, 1.38, 6);
    const armL = new THREE.Mesh(armGeo, figMat);
    armL.position.set(-0.34, 1.88, 0.05);
    armL.rotation.z = 0.09;
    const armR = new THREE.Mesh(armGeo, figMat);
    armR.position.set(0.34, 1.88, 0.05);
    armR.rotation.z = -0.09;

    const eyeColor = isPale ? 0x050608 : 0xded9c4;
    const eyeMat = new THREE.MeshBasicMaterial({ color: eyeColor });
    const eyeLeft = new THREE.Mesh(new THREE.SphereGeometry(isPale ? 0.048 : 0.032, 6, 6), eyeMat);
    eyeLeft.position.set(-0.075, 2.98, 0.18);
    const eyeRight = new THREE.Mesh(new THREE.SphereGeometry(isPale ? 0.048 : 0.032, 6, 6), eyeMat);
    eyeRight.position.set(0.075, 2.98, 0.18);

    group.add(legL, legR, torso, head, armL, armR, eyeLeft, eyeRight);
    group.scale.setScalar(entity.scale);
    return { group, type: entity.type, eyeLeft, eyeRight };
  }

  private syncHazards(
    state: SimulationState,
    time: number,
    route: ProceduralWorldRoute,
    currentRouteS: number,
    origin: { x: number; y: number; z: number },
  ): void {
    const activeIds = new Set<number>();

    for (const h of state.hazards) {
      if (!h.active) continue;
      activeIds.add(h.id);

      let visual = this.hazardMap.get(h.id);
      if (!visual) {
        visual = this.createHazardMesh(h);
        this.scene.add(visual.group);
        this.hazardMap.set(h.id, visual);
      }

      const relAheadM = h.z - state.distanceMeters;
      const hazardRouteS = Math.max(
        0,
        Math.min(route.validation.measuredArcLengthM, currentRouteS + relAheadM),
      );
      const hFrame = route.sampleAt(hazardRouteS);
      const hy = route.computeRoadSurfaceHeight(hFrame, h.laneOffset);
      visual.group.position.set(
        hFrame.x + hFrame.rx * h.laneOffset - origin.x,
        hy - origin.y + 0.02,
        hFrame.z + hFrame.rz * h.laneOffset - origin.z,
      );

      const roadYaw = Math.atan2(hFrame.tx, hFrame.tz);
      if (h.type === 'watcher' || h.type === 'pale_entity') {
        visual.group.rotation.y = roadYaw + Math.PI;
        visual.group.rotation.z = Math.sin(time * 1.9 + h.id) * 0.045;
      } else if (h.type === 'deadwood') {
        visual.group.rotation.y = roadYaw;
      } else if (h.type === 'crosser' && visual.eyeLeft && visual.eyeRight) {
        visual.group.rotation.y = roadYaw + (h.facing > 0 ? Math.PI / 2 : -Math.PI / 2);
        const flare = h.telegraphTimer > 0 ? 1.55 + Math.sin(time * 28) * 0.45 : 1.0;
        visual.eyeLeft.scale.setScalar(flare);
        visual.eyeRight.scale.setScalar(flare);
      }
    }

    for (const [id, vis] of this.hazardMap.entries()) {
      if (!activeIds.has(id)) {
        this.scene.remove(vis.group);
        vis.group.traverse((obj) => {
          if (obj instanceof THREE.Mesh) {
            obj.geometry.dispose();
            if (Array.isArray(obj.material)) {
              obj.material.forEach((m) => m.dispose());
            } else {
              obj.material.dispose();
            }
          }
        });
        this.hazardMap.delete(id);
      }
    }
  }

  public renderFrame(
    state: SimulationState,
    dt: number,
    phase03?: {
      physics: VehiclePhysicsState;
      cockpit: CockpitState;
      pose: VehiclePoseSnapshot;
      lookYawRad: number;
      lookPitchRad: number;
      baseFovDeg: number;
      cameraShakeScale: number;
      showDiagnostics?: boolean;
    },
    phase04?: Phase04RenderContext,
  ): void {
    if (this.contextLost) return;

    this.idleTime += dt;
    this.ensureVehicleParent(false);
    this.renderer.toneMappingExposure = 1.18;

    // Advance animated water surface ripples & moonlight shimmer
    this.worldLibrary.updateWaterTime(this.idleTime);

    let origin = { x: 0, y: 0, z: 0 };
    let carRenderX = 0;
    let carRenderY = 0;
    let carRenderZ = 0;
    let roadTx = 0;
    let roadTz = -1;
    let roadRx = 1;
    let roadRz = 0;

    if (phase04) {
      if (this.chunkStreamer) {
        this.chunkStreamer.setGraphicsQuality(phase04.graphicsQuality);
      }
      const curFrame = phase04.route.sampleAt(phase04.routeS);
      roadTx = curFrame.tx;
      roadTz = curFrame.tz;
      roadRx = curFrame.rx;
      roadRz = curFrame.rz;

      const worldX = phase03
        ? phase03.pose.x
        : curFrame.x + curFrame.rx * phase04.lateralOffsetM;
      const worldZ = phase03
        ? phase03.pose.z
        : curFrame.z + curFrame.rz * phase04.lateralOffsetM;
      const roadY = phase04.route.computeRoadSurfaceHeight(curFrame, phase04.lateralOffsetM);
      const heaveY = phase03 ? Math.max(-0.08, Math.min(0.12, phase03.pose.y - roadY)) : 0;
      const worldY = roadY + heaveY;

      if (this.chunkStreamer) {
        this.chunkStreamer.syncRenderOrigin(worldX, worldY, worldZ, false);
        this.chunkStreamer.updateStreaming(phase04.routeS, false);
        origin = this.chunkStreamer.getRenderOrigin();
      }

      carRenderX = worldX - origin.x;
      carRenderY = worldY - origin.y;
      carRenderZ = worldZ - origin.z;

      const pitch = phase03 ? phase03.pose.pitch : 0;
      const roll = phase03 ? phase03.pose.roll : -state.steerAngle * 0.018;
      const yaw = phase03
        ? phase03.pose.yaw - Math.PI
        : Math.atan2(curFrame.tx, curFrame.tz) - Math.PI;

      this.carRig.position.set(carRenderX, carRenderY, carRenderZ);
      this.carRig.rotation.set(-pitch, yaw, roll);
    }

    // Subtle spring-damped head motion + trauma shake (scaled by Settings cameraShakeScale)
    const speedRatio = Math.min(1, state.speedKmh / 115);
    const shakeScale = phase03 ? phase03.cameraShakeScale : 0.75;
    const targetHeadX = phase03 ? -phase03.physics.lateralSpeedMps * 0.008 : 0;
    const targetHeadY =
      Math.sin(this.idleTime * (15 + speedRatio * 28)) *
      (0.0014 + speedRatio * 0.0032) *
      shakeScale;
    const springLerp = 1 - Math.exp(-10 * Math.max(0.001, dt));
    this.headSpringX += (targetHeadX - this.headSpringX) * springLerp;
    this.headSpringY += (targetHeadY - this.headSpringY) * springLerp;

    const shakeAmp = state.cameraTrauma * state.cameraTrauma * 0.065 * shakeScale;
    const sx = (Math.random() - 0.5) * shakeAmp;
    const sy = (Math.random() - 0.5) * shakeAmp;

    const clampedLook = clampDriverCameraLook(
      phase03 ? phase03.lookYawRad : 0,
      phase03 ? phase03.lookPitchRad : -0.05,
      this.headSpringX + sx,
      this.headSpringY + sy,
      0,
    );

    this.camera.position.set(
      clampedLook.localEye.x,
      clampedLook.localEye.y,
      clampedLook.localEye.z,
    );
    this.camera.rotation.set(
      clampedLook.pitchRad + sy * 0.45,
      Math.PI + clampedLook.yawRad + sx * 0.45,
      sx * 0.25,
    );

    // Adjustable base FOV + subtle speed sensation
    const baseFov = phase03 ? phase03.baseFovDeg : 64;
    const targetFov = Math.min(82, baseFov + speedRatio * 5.0);
    this.currentFov += (targetFov - this.currentFov) * (1 - Math.exp(-5 * Math.max(0.001, dt)));
    if (Math.abs(this.camera.fov - this.currentFov) > 0.05) {
      this.camera.fov = this.currentFov;
      this.camera.updateProjectionMatrix();
    }

    // Apply live physics + cockpit state to the high-detail Volvo 240 adapter
    let flickerScale = 1.0;
    if (state.switches.headlights && state.currentMile === 9) {
      const flick = Math.sin(this.idleTime * 27) * Math.cos(this.idleTime * 13);
      if (flick > 0.72) flickerScale = 0.25;
    }
    const threatGlow =
      state.knockIntensity > 0.25 || state.currentMile === 11
        ? 0.55 + Math.sin(this.idleTime * 9) * 0.25
        : 0;

    if (phase03) {
      this.vehicleAdapter.setDiagnosticsVisible(Boolean(phase03.showDiagnostics));
      this.vehicleAdapter.applyState(phase03.physics, phase03.cockpit, phase03.pose, {
        applyWorldTransform: false,
        headlightFlickerScale: flickerScale,
        rearMirrorThreatGlow: threatGlow,
      });
    }

    // Window knocker apparition outside passenger window
    if (state.knockIntensity > 0.22 && state.phase === 'playing') {
      this.knockerGroup.visible = true;
      this.knockerGroup.position.x = 1.48 - state.knockIntensity * 0.26;
      this.knockerGroup.position.y = 1.15 + Math.sin(this.idleTime * 11) * 0.04;
    } else {
      this.knockerGroup.visible = false;
    }

    // Smooth atmospheric lighting & fog blending across all 11 miles + Final Stretch
    const atmLerp = dt <= 0 ? 1 : 1 - Math.exp(-2.8 * Math.max(0.001, dt));
    if (phase04) {
      const env = phase04.blendedEnv;
      _targetFogColor.setHex(env.fogColorHex);
      _targetSkyColor.setHex(env.skyColorHex);
      _targetHemiSky.setHex(env.hemiSkyHex);
      _targetHemiGround.setHex(env.hemiGroundHex);
      _targetMoonColor.setHex(env.moonColorHex);

      this.fog.color.lerp(_targetFogColor, atmLerp);
      if (this.scene.background instanceof THREE.Color) {
        this.scene.background.lerp(_targetSkyColor, atmLerp);
      }
      this.currentFogDensity += (env.fogDensity - this.currentFogDensity) * atmLerp;
      this.fog.density = this.currentFogDensity;

      this.hemiLight.color.lerp(_targetHemiSky, atmLerp);
      this.hemiLight.groundColor.lerp(_targetHemiGround, atmLerp);
      this.hemiLight.intensity += (env.hemiIntensity - this.hemiLight.intensity) * atmLerp;

      this.moonLight.color.lerp(_targetMoonColor, atmLerp);
      this.moonLight.intensity += (env.moonIntensity - this.moonLight.intensity) * atmLerp;
      this.moonTarget.position.set(carRenderX, carRenderY, carRenderZ);
      this.moonLight.position.set(carRenderX - 32, carRenderY + 46, carRenderZ - 26);
      this.moonTarget.updateMatrixWorld();

      this.updateParticles(
        carRenderX,
        carRenderY,
        carRenderZ,
        roadTx,
        roadTz,
        roadRx,
        roadRz,
        dt,
        env.mileIndex,
        env.emberParticleMix,
      );
      this.syncHazards(state, this.idleTime, phase04.route, phase04.routeS, origin);
    } else {
      const cfg = getMileConfig(state.currentMile);
      _targetFogColor.set(cfg.fogColor);
      _targetSkyColor.set(cfg.skyColor);
      this.fog.color.lerp(_targetFogColor, atmLerp);
      if (this.scene.background instanceof THREE.Color) {
        this.scene.background.lerp(_targetSkyColor, atmLerp);
      }
      this.currentFogDensity += (cfg.fogDensity - this.currentFogDensity) * atmLerp;
      this.fog.density = this.currentFogDensity;
    }

    this.renderer.render(this.scene, this.camera);
  }

  public getSharedEnvTexture(): THREE.Texture {
    return this.envRT.texture;
  }

  public isContextLost(): boolean {
    return this.contextLost;
  }

  public setResizeHook(cb: ((w: number, h: number) => void) | null): void {
    this.onResizeCallback = cb;
  }

  public handleResize(): void {
    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    if (w <= 0 || h <= 0) return;
    const aspect = w / h;
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
    this.inspectCamera.aspect = aspect;
    this.inspectCamera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    this.onResizeCallback?.(w, h);
  }

  public afterDraw(cb: () => void, setHandle: (id: number) => void): void {
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    if (!gl || typeof gl.fenceSync !== 'function') {
      setHandle(window.setTimeout(cb, 80));
      return;
    }
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    const poll = () => {
      const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
      if (state === gl.UNSIGNALED) {
        setHandle(window.setTimeout(poll, 5));
      } else {
        if (sync) gl.deleteSync(sync);
        setHandle(window.setTimeout(cb, 80));
      }
    };
    setHandle(window.setTimeout(poll, 5));
  }

  public dispose(): void {
    this.resizeObserver.disconnect();
    this.renderer.domElement.removeEventListener('webglcontextlost', this.onContextLostBound);
    this.renderer.domElement.removeEventListener('webglcontextrestored', this.onContextRestoredBound);

    // Detach and cleanly dispose streamed world chunks + shared library BEFORE generic scene sweep
    if (this.chunkStreamer) {
      this.scene.remove(this.chunkStreamer.worldRoot);
      this.chunkStreamer.dispose();
      this.chunkStreamer = null;
    }
    // Remove inspectNightRoad before generic sweep since it borrows shared worldLibrary pine meshes
    this.inspectScene.remove(this.inspectNightRoad);
    this.worldLibrary.dispose();

    this.vehicleAdapter.dispose();
    this.textures.dispose();
    this.envRT.dispose();

    const disposeSceneObjects = (s: THREE.Scene) => {
      s.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          obj.geometry?.dispose();
          if (Array.isArray(obj.material)) {
            obj.material.forEach((m) => m.dispose());
          } else {
            obj.material?.dispose();
          }
        }
      });
    };
    disposeSceneObjects(this.scene);
    disposeSceneObjects(this.inspectScene);

    this.renderer.dispose();
    if (this.renderer.domElement.parentNode === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
