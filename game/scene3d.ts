import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { AdaptiveResolutionController } from '../rendering/adaptiveResolution';
import {
  DEFAULT_BOOT_QUALITY_PRESET,
  DEFAULT_VHS_EFFECT_CONFIG,
  detectWebGLCapabilities,
  getGraphicsPresetSpec,
  resolveExplicitShadowMapSize,
  type GraphicsQualityPreset,
  type RenderTelemetrySnapshot,
  type VhsEffectConfig,
  type WebGLCapabilityReport,
} from '../rendering/graphicsPresets';
import {
  PerformanceBenchmarkRecorder,
  WebGL2GpuTimer,
  type BenchmarkFrameSample,
  type BenchmarkSummarySnapshot,
} from '../rendering/performanceBenchmark';
import {
  VehicleMirrorSystem,
  type VehicleMirrorsTelemetry,
} from '../rendering/vehicleMirrorSystem';
import { VhsPostProcessPipeline } from '../rendering/vhsPostProcess';
import {
  ConservativeFrustumCuller,
  extractFrustumPlanesFromCamera,
  type FrustumCullerDiagnostics,
  type RenderVisibilityPassId,
} from '../rendering/frustumCuller';
import {
  ConservativeOcclusionCuller,
  type OcclusionCandidateDescriptor,
  type OcclusionCullerDiagnostics,
} from '../rendering/occlusionCuller';
import {
  ShaderPrewarmer,
  type ShaderPrewarmerDiagnostics,
  type ShaderPrewarmResult,
} from '../rendering/shaderPrewarmer';
import {
  SafeMaterialSorter,
  type MaterialSorterDiagnostics,
} from '../rendering/materialSorter';
import {
  ShadowCasterCuller,
  type ShadowCasterCullerDiagnostics,
} from '../rendering/shadowCasterCuller';
import type { GpuUploadSchedulerDiagnostics } from '../rendering/gpuUploadScheduler';
import type { SpatialHashDiagnostics } from '../world/spatialHashIndex';
import type { ChunkBvhRegistryDiagnostics } from '../world/bvhIndex';
import type { GpuInstancingDiagnostics } from '../rendering/gpuInstancingManager';
import type { StaticBatchingDiagnostics } from '../rendering/staticBatchingManager';
import type { HlodManagerDiagnostics } from '../assets/hlodManager';
import { AtmosphericEntitySystem } from '../story/entitySystem';
import type { StoryDirectorFrame } from '../story/storyDirector';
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
  type StreamingDiagnostics,
} from '../world/chunkStreamer';
import type { AssetManager } from '../assets/assetManager';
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
const _storyTintColor = new THREE.Color();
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

export interface Phase06RenderContext {
  vhsEnabled: boolean;
  vhsIntensity: number;
  vhsConfig?: VhsEffectConfig;
  reducedEffects: boolean;
}

export interface RenderingOptimizationDiagnostics {
  readonly frustumCulling: FrustumCullerDiagnostics;
  readonly occlusionCulling: OcclusionCullerDiagnostics;
  readonly spatialHash: SpatialHashDiagnostics | null;
  readonly bvh: ChunkBvhRegistryDiagnostics | null;
  readonly instancing: GpuInstancingDiagnostics | null;
  readonly staticBatching: StaticBatchingDiagnostics | null;
  readonly hlod: HlodManagerDiagnostics | null;
  readonly shaderPrewarming: ShaderPrewarmerDiagnostics;
  readonly materialSorting: MaterialSorterDiagnostics;
  readonly shadowCasterCulling: ShadowCasterCullerDiagnostics;
  readonly gpuUpload: GpuUploadSchedulerDiagnostics | null;
}

export class ElevenMilesScene {
  public readonly isSoftwareGl: boolean;
  public readonly capabilities: WebGLCapabilityReport;
  public readonly renderer: THREE.WebGLRenderer;
  public readonly scene: THREE.Scene;
  public readonly camera: THREE.PerspectiveCamera;

  private container: HTMLElement;
  private textures: ProceduralTextureSet;
  private envRT: THREE.WebGLRenderTarget;

  // Phase 06/09 Modular VHS Post-Process, Adaptive Resolution, Three-Mirror System & Benchmark Profiler
  private vhsPipeline: VhsPostProcessPipeline;
  private adaptiveRes: AdaptiveResolutionController;
  // Phase 10.2.2-A5 Rendering Optimization Subsystems (FRE-09, FRE-10, FRE-16, FRE-17, FRE-18)
  public readonly frustumCuller: ConservativeFrustumCuller;
  public readonly occlusionCuller: ConservativeOcclusionCuller;
  public readonly shaderPrewarmer: ShaderPrewarmer;
  public readonly materialSorter: SafeMaterialSorter;
  public readonly shadowCasterCuller: ShadowCasterCuller;
  public readonly mirrorSystem: VehicleMirrorSystem;
  private readonly benchmarkRecorder = new PerformanceBenchmarkRecorder(1800);
  private readonly gpuTimer: WebGL2GpuTimer;
  private activeQuality: GraphicsQualityPreset = DEFAULT_BOOT_QUALITY_PRESET;
  private lastRenderPerfMs = 0;
  private lastDrawCalls = 0;
  private lastRenderedTriangles = 0;
  private lastStreamingCpuMs = 0;
  private lastRenderCpuMs = 0;
  private lastGpuMs: number | null = null;
  private lastFrameMirrorUpdates = 0;
  private lastFrameShadowUpdates = 0;
  private lastShadowX = Number.NaN;
  private lastShadowZ = Number.NaN;
  private lastShadowYaw = Number.NaN;
  private shadowAccS = 0;
  private shadowUpdatesInWindow = 0;
  private shadowWindowS = 0;
  private shadowUpdatesPerSec = 0;

  // Lighting
  private fog: THREE.FogExp2;
  private hemiLight: THREE.HemisphereLight;
  private moonLight: THREE.DirectionalLight;
  private moonTarget: THREE.Object3D;

  // Phase 04 Authoritative Procedural World Asset Library & 93-Chunk Streamer
  private worldLibrary: WorldAssetLibrary;
  private chunkStreamer: WorldChunkStreamer | null = null;
  private assetManager: AssetManager | null = null;

  // Phase 05 Modular Atmospheric EntitySystem (owns all story silhouettes & mirror/cabin anomalies)
  public readonly entitySystem: AtmosphericEntitySystem;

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
  private inspectGrayReference: THREE.Group;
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

  // Context loss flag & hooks
  private contextLost = false;
  private onContextLostBound: (e: Event) => void;
  private onContextRestoredBound: () => void;
  private onContextLostHook: (() => void) | null = null;
  private onContextRestoredHook: (() => void) | null = null;
  private resizeObserver: ResizeObserver;
  private onResizeCallback: ((w: number, h: number) => void) | null = null;

  constructor(container: HTMLElement) {
    this.container = container;
    this.isSoftwareGl = detectSoftwareGl();

    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.isSoftwareGl,
      powerPreference: 'high-performance',
    });
    this.capabilities = detectWebGLCapabilities(this.renderer);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.12;
    this.renderer.shadowMap.enabled = !this.isSoftwareGl;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.shadowMap.needsUpdate = !this.isSoftwareGl;
    this.gpuTimer = new WebGL2GpuTimer(this.renderer.getContext());
    this.benchmarkRecorder.setGpuTimerState(this.gpuTimer.getStatus(), 0);

    this.adaptiveRes = new AdaptiveResolutionController({
      enabled: !this.isSoftwareGl,
      minScale: 0.65,
      maxScale: 1.0,
      initialScale: 1.0,
      manualScale: 1.0,
    });

    const w = container.clientWidth || window.innerWidth;
    const h = container.clientHeight || window.innerHeight;
    this.applyEffectivePixelRatio();
    this.renderer.setSize(w, h);
    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    container.appendChild(this.renderer.domElement);

    const drawSize = new THREE.Vector2();
    this.renderer.getDrawingBufferSize(drawSize);
    this.vhsPipeline = new VhsPostProcessPipeline(
      this.renderer,
      Math.max(1, drawSize.x),
      Math.max(1, drawSize.y),
      { useHalfFloat: this.capabilities.halfFloatRenderTargetSupported && !this.isSoftwareGl },
    );
    this.mirrorSystem = new VehicleMirrorSystem({ isSoftwareGl: this.isSoftwareGl });

    // Phase 10.2.2-A5 Rendering Optimization Pipeline attached to the single WebGLRenderer
    this.frustumCuller = new ConservativeFrustumCuller({ enabled: true, conservativeMarginM: 0.25 });
    this.occlusionCuller = new ConservativeOcclusionCuller({ enabled: true });
    this.occlusionCuller.attachWebGLContext(this.renderer.getContext());
    this.shaderPrewarmer = new ShaderPrewarmer({ renderer: this.renderer });
    this.materialSorter = new SafeMaterialSorter({ enabled: true });
    this.materialSorter.attachRenderer(this.renderer);
    this.shadowCasterCuller = new ShadowCasterCuller({ enabled: true, conservativeMarginM: 0.75 });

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

    // Bind initial fallback mirror meshes until Volvo240.glb finishes loading
    this.bindMirrorMeshesFromVehicle();

    // Phase 05 Atmospheric EntitySystem (world silhouettes + non-destructive cabin mirror/shadow overlays)
    this.entitySystem = new AtmosphericEntitySystem();
    this.scene.add(this.entitySystem.worldRoot);
    this.vehicleAdapter.root.add(this.entitySystem.cabinRoot);

    // Legacy window knocker kept hidden when Phase 05 StoryDirector is active
    this.knockerGroup = this.buildWindowKnocker();
    this.carRig.add(this.knockerGroup);

    // Dedicated Neutral / Night Vehicle Inspection Showcase Scene (reuses single WebGLRenderer)
    this.inspectScene = new THREE.Scene();
    this.inspectScene.background = new THREE.Color('#bcc7d2');
    this.inspectScene.environment = this.envRT.texture;
    this.inspectScene.environmentIntensity = 0.72;
    this.inspectCamera = new THREE.PerspectiveCamera(48, w / h, 0.04, 240);

    this.inspectHemi = new THREE.HemisphereLight(0xf3f7fc, 0x525a63, 1.12);
    this.inspectKey = new THREE.DirectionalLight(0xfffaf0, 2.15);
    this.inspectKey.position.set(6.5, 9.5, 7.2);
    this.inspectRim = new THREE.DirectionalLight(0xd9e8ff, 0.92);
    this.inspectRim.position.set(-7.0, 5.5, -6.5);
    this.inspectCabinFill = new THREE.PointLight(0xfff5e8, 0.62, 3.6, 1.5);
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
        color: 0x828b94,
        roughness: 0.88,
        metalness: 0.04,
      }),
    );
    this.inspectFloorNeutral.position.y = -0.002;
    this.inspectScene.add(this.inspectFloorNeutral);

    this.inspectGridNeutral = new THREE.GridHelper(32, 32, 0x4b5563, 0x6b7280);
    this.inspectGridNeutral.position.y = 0.002;
    this.inspectScene.add(this.inspectGridNeutral);

    // 18% neutral gray + chrome reference spheres (shown strictly in ?diag=1 color-pipeline validation)
    this.inspectGrayReference = new THREE.Group();
    const graySphere = new THREE.Mesh(
      new THREE.SphereGeometry(0.18, 20, 16),
      new THREE.MeshStandardMaterial({ color: 0x737373, roughness: 0.82, metalness: 0.0 }),
    );
    graySphere.position.set(1.55, 0.22, 2.15);
    const chromeSphere = new THREE.Mesh(
      new THREE.SphereGeometry(0.18, 20, 16),
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.06, metalness: 1.0 }),
    );
    chromeSphere.position.set(1.55, 0.22, 1.72);
    this.inspectGrayReference.add(graySphere, chromeSphere);
    this.inspectGrayReference.visible = false;
    this.inspectScene.add(this.inspectGrayReference);

    this.inspectNightRoad = this.buildInspectNightRoad();
    this.inspectNightRoad.visible = false;
    this.inspectScene.add(this.inspectNightRoad);

    // Load supplied high-detail Volvo240.glb preserving 100% geometry & textures (via shared singleton cache)
    void this.vehicleAdapter.load().then((report) => {
      this.bindMirrorMeshesFromVehicle();
      this.applyGraphicsPreset(this.activeQuality);
      this.onVehicleLoadedCallback?.(report);
    });

    // Pre-warm shaders through bounded FRE-16 ShaderPrewarmer
    if (!this.isSoftwareGl) {
      void this.shaderPrewarmer.prewarm({
        mapId: 'MAP_JOURNEY_11M',
        preset: this.activeQuality,
        scene: this.scene,
        camera: this.camera,
      });
    }

    // WebGL context loss listeners with safe simulation/audio/A5 GPU recovery hooks
    this.onContextLostBound = (e: Event) => {
      e.preventDefault();
      this.contextLost = true;
      this.occlusionCuller.handleContextLost();
      this.shaderPrewarmer.handleContextLost();
      this.assetManager?.gpuUploadScheduler.handleContextLost();
      this.onContextLostHook?.();
    };
    this.onContextRestoredBound = () => {
      this.contextLost = false;
      this.occlusionCuller.attachWebGLContext(this.renderer.getContext());
      this.shaderPrewarmer.attachRenderer(this.renderer);
      this.materialSorter.attachRenderer(this.renderer);
      this.assetManager?.gpuUploadScheduler.attachRenderer(this.renderer);
      this.assetManager?.gpuUploadScheduler.handleContextRestored();
      this.renderer.shadowMap.needsUpdate = this.renderer.shadowMap.enabled;
      this.applyGraphicsPreset(this.activeQuality);
      void this.prewarmActiveSceneShaders('MAP_JOURNEY_11M', this.activeQuality);
      this.onContextRestoredHook?.();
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
    assetManager?: AssetManager,
  ): void {
    if (this.chunkStreamer) {
      this.scene.remove(this.chunkStreamer.worldRoot);
      this.chunkStreamer.dispose();
      this.chunkStreamer = null;
    }

    if (assetManager) {
      this.assetManager = assetManager;
    }

    this.chunkStreamer = new WorldChunkStreamer(
      route,
      this.worldLibrary,
      this.textures.mileSigns,
      quality,
      this.assetManager ?? undefined,
    );
    this.scene.add(this.chunkStreamer.worldRoot);

    const startFrame = route.sampleAt(initialRouteS);
    this.chunkStreamer.syncRenderOrigin(startFrame.x, startFrame.y, startFrame.z, true);
    this.chunkStreamer.updateStreaming(initialRouteS, true);
    this.frustumCuller.invalidateForOriginRebase();
    this.occlusionCuller.invalidate('world_route_attached');
    this.shadowCasterCuller.invalidateForOriginRebase();
    if (!this.isSoftwareGl) {
      void this.prewarmActiveSceneShaders('MAP_JOURNEY_11M', quality);
    }
  }

  public prewarmActiveSceneShaders(
    mapId: string,
    preset: GraphicsQualityPreset = this.activeQuality,
    signal?: AbortSignal,
  ): Promise<ShaderPrewarmResult> {
    return this.shaderPrewarmer.prewarm({
      mapId,
      preset,
      scene: this.scene,
      camera: this.camera,
      signal,
    });
  }

  public setGraphicsQuality(quality: GraphicsQualityPreset): void {
    this.applyGraphicsPreset(quality);
    this.chunkStreamer?.setGraphicsQuality(quality);
    if (!this.isSoftwareGl) {
      void this.prewarmActiveSceneShaders('MAP_JOURNEY_11M', quality);
    }
  }

  public setAdaptiveResolution(_enabled: boolean, manualScale?: number): void {
    // Flux Runtime Engine Contract §2/§3: Dynamic render resolution stays permanently OFF
    // so runtime never silently downgrades visual quality or internal resolution.
    this.adaptiveRes.setEnabled(false);
    if (manualScale !== undefined) {
      this.adaptiveRes.setManualScale(manualScale);
    }
    this.applyEffectivePixelRatio();
  }

  public getCapabilities(): WebGLCapabilityReport {
    return this.capabilities;
  }

  public setAdaptiveGameplayActive(active: boolean): void {
    this.adaptiveRes.setGameplayActive(active);
  }

  public setContextLostHooks(
    onLost: (() => void) | null,
    onRestored: (() => void) | null,
  ): void {
    this.onContextLostHook = onLost;
    this.onContextRestoredHook = onRestored;
  }

  private bindMirrorMeshesFromVehicle(): void {
    this.mirrorSystem.bindMeshes(
      {
        interior: this.vehicleAdapter.getInteriorMirrorMesh(),
        leftExterior: this.vehicleAdapter.getLeftExteriorMirrorMesh(),
        rightExterior: this.vehicleAdapter.getRightExteriorMirrorMesh(),
      },
      this.vehicleAdapter.root,
    );
  }

  private applyGraphicsPreset(quality: GraphicsQualityPreset): void {
    this.activeQuality = quality;
    const spec = getGraphicsPresetSpec(quality);

    this.adaptiveRes.setBounds(spec.renderScaleMin, spec.renderScaleMax, spec.defaultRenderScale);
    this.applyEffectivePixelRatio();

    // Explicit preset-scaled shadow maps (disabled on Very Low / Low & software WebGL;
    // explicit capability-capped size on Ultimate without arbitrary downgrade).
    const shadowsOn = spec.shadowMapEnabled && !this.isSoftwareGl;
    const explicitShadowSize = resolveExplicitShadowMapSize(
      quality,
      this.capabilities.maxTextureSize,
    );
    this.renderer.shadowMap.enabled = shadowsOn;
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.shadowMap.needsUpdate = shadowsOn;
    this.moonLight.castShadow = shadowsOn;
    if (shadowsOn && explicitShadowSize > 0 && this.moonLight.shadow.mapSize.width !== explicitShadowSize) {
      this.moonLight.shadow.mapSize.set(explicitShadowSize, explicitShadowSize);
      this.moonLight.shadow.map?.dispose();
      this.moonLight.shadow.map = null;
    }

    // Configure Volvo headlight shadow caster & subtle volumetric mist scatter cones
    this.vehicleAdapter.configureRenderingQuality({
      volumetricHeadlights: spec.headlightVolumetricCone,
      castHeadlightShadows: shadowsOn,
      shadowMapSize: Math.min(2048, explicitShadowSize || spec.shadowMapSize),
    });

    // Configure Mile 5 Moonlit Lake shader detail
    this.worldLibrary.setLakeDetailLevel(spec.lakeShaderDetail);

    // Configure unified three-mirror subsystem (interior rearview + left & right exterior side mirrors)
    this.mirrorSystem.configureQuality(quality, (id, texture) => {
      if (id === 'interior') {
        this.vehicleAdapter.setRearviewMirrorTexture(texture);
      } else if (id === 'leftExterior') {
        this.vehicleAdapter.setExteriorMirrorTexture('left', texture);
      } else {
        this.vehicleAdapter.setExteriorMirrorTexture('right', texture);
      }
    });
  }

  private applyEffectivePixelRatio(): void {
    const spec = getGraphicsPresetSpec(this.activeQuality);
    const scale = this.adaptiveRes.getRenderScale();
    const dpr = this.isSoftwareGl
      ? Math.max(0.65, Math.min(1.0, scale))
      : Math.min(window.devicePixelRatio || 1, spec.maxPixelRatio) * scale;
    this.renderer.setPixelRatio(Math.max(0.5, dpr));
  }

  private evaluateShadowMapUpdate(dt: number, x: number, z: number, yaw: number): number {
    if (!this.renderer.shadowMap.enabled || this.isSoftwareGl) {
      return 0;
    }
    this.shadowAccS += Math.max(0, dt);
    this.shadowWindowS += Math.max(0, dt);
    const movedSq =
      Number.isFinite(this.lastShadowX) && Number.isFinite(this.lastShadowZ)
        ? (x - this.lastShadowX) ** 2 + (z - this.lastShadowZ) ** 2
        : Infinity;
    const rotated = Number.isFinite(this.lastShadowYaw)
      ? Math.abs(yaw - this.lastShadowYaw)
      : Infinity;

    const shouldUpdate =
      this.renderer.shadowMap.needsUpdate ||
      movedSq > 0.0225 || // > 0.15 m translation
      rotated > 0.015 || // > ~0.85 deg yaw
      this.shadowAccS >= 0.25;

    let updated = 0;
    if (shouldUpdate) {
      this.renderer.shadowMap.needsUpdate = true;
      this.lastShadowX = x;
      this.lastShadowZ = z;
      this.lastShadowYaw = yaw;
      this.shadowAccS = 0;
      this.shadowUpdatesInWindow += 1;
      updated = 1;
    }
    if (this.shadowWindowS >= 1.0) {
      this.shadowUpdatesPerSec = Number(
        (this.shadowUpdatesInWindow / this.shadowWindowS).toFixed(1),
      );
      this.shadowUpdatesInWindow = 0;
      this.shadowWindowS = 0;
    }
    return updated;
  }

  public getInternalResolution(): { width: number; height: number } {
    const size = new THREE.Vector2();
    this.renderer.getDrawingBufferSize(size);
    return {
      width: Math.max(1, Math.round(size.x)),
      height: Math.max(1, Math.round(size.y)),
    };
  }

  public getMirrorDiagnostics(): VehicleMirrorsTelemetry {
    return this.mirrorSystem.getDiagnostics();
  }

  public getBenchmarkRecorder(): PerformanceBenchmarkRecorder {
    return this.benchmarkRecorder;
  }

  public getBenchmarkSummary(): BenchmarkSummarySnapshot {
    return this.benchmarkRecorder.getSnapshot();
  }

  public recordExternalFrameTelemetry(params: {
    frameMs: number;
    simCpuMs: number;
    streamingCpuMs?: number;
    renderCpuMs?: number;
    sceneLabel: string;
    vhsEnabled: boolean;
    audioVoices: number;
  }): void {
    const res = this.getInternalResolution();
    const adaptive = this.adaptiveRes.getMetrics();
    const worldDiag = this.getWorldDiagnostics();
    this.benchmarkRecorder.setGpuTimerState(
      this.gpuTimer.getStatus(),
      this.gpuTimer.getDisjointCount(),
    );
    this.assetManager?.recordFrameTelemetry(adaptive.fps, params.frameMs);
    this.benchmarkRecorder.updateMeta({
      sceneLabel: params.sceneLabel,
      qualityPreset: this.activeQuality,
      vhsEnabled: params.vhsEnabled,
      adaptiveResolution: adaptive.enabled,
      renderScale: adaptive.renderScale,
      internalWidth: res.width,
      internalHeight: res.height,
      gpuRenderer: this.capabilities.rendererString,
      isSoftwareGl: this.isSoftwareGl,
      vehicleAssetSource: this.vehicleAdapter.getSource(),
    });

    if (this.benchmarkRecorder.isRunning()) {
      const sample: BenchmarkFrameSample = {
        frameMs: params.frameMs,
        simCpuMs: params.simCpuMs,
        streamingCpuMs: params.streamingCpuMs ?? this.lastStreamingCpuMs,
        renderCpuMs: params.renderCpuMs ?? this.lastRenderCpuMs,
        gpuMs: this.lastGpuMs,
        drawCalls: this.renderer.info.render.calls,
        triangles: this.renderer.info.render.triangles,
        geometries: this.renderer.info.memory.geometries,
        textures: this.renderer.info.memory.textures,
        activeChunks: worldDiag?.activeChunkCount ?? 0,
        audioVoices: params.audioVoices,
        mirrorUpdates: this.lastFrameMirrorUpdates,
        shadowUpdates: this.lastFrameShadowUpdates,
      };
      this.benchmarkRecorder.recordFrame(sample);
    }
    this.lastFrameMirrorUpdates = 0;
    this.lastFrameShadowUpdates = 0;
    this.lastStreamingCpuMs = 0;
    this.lastGpuMs = null;
  }

  public getRenderTelemetry(): RenderTelemetrySnapshot {
    const spec = getGraphicsPresetSpec(this.activeQuality);
    const adaptive = this.adaptiveRes.getMetrics();
    const res = this.getInternalResolution();
    const bench = this.benchmarkRecorder.getSnapshot();
    const mirrors = this.mirrorSystem.getDiagnostics();
    return {
      fps: adaptive.fps,
      medianFrameMs: adaptive.medianFrameMs,
      p95FrameMs: adaptive.p95FrameMs,
      p99FrameMs: bench.sampleCount > 0 ? bench.p99FrameMs : adaptive.p95FrameMs,
      onePercentLowFps: bench.sampleCount > 0 ? bench.onePercentLowFps : adaptive.fps,
      longFrameCount: bench.longFrameCount,
      drawCalls: this.lastDrawCalls,
      renderedTriangles: this.lastRenderedTriangles,
      geometries: this.renderer.info.memory.geometries,
      textures: this.renderer.info.memory.textures,
      renderScale: adaptive.renderScale,
      internalWidth: res.width,
      internalHeight: res.height,
      adaptiveResolutionEnabled: adaptive.enabled,
      shadowMapSize: spec.shadowMapEnabled && !this.isSoftwareGl ? spec.shadowMapSize : 0,
      shadowMapEnabled: this.renderer.shadowMap.enabled,
      shadowUpdatesPerSec: this.shadowUpdatesPerSec,
      mirrorMode: this.isSoftwareGl ? 'fallback' : spec.mirrorMode,
      mirrorPassActive: this.mirrorSystem.isAnyMirrorLive(),
      mirrors,
      vhsPostPassActive: this.vhsPipeline.isLastPassActive(),
      gpuRenderer: this.capabilities.rendererString,
      isSoftwareGl: this.isSoftwareGl,
      hdrRenderTarget: this.vhsPipeline.isHdrTarget(),
    };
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
    this.frustumCuller.invalidateForOriginRebase();
    this.occlusionCuller.invalidate('teleport');
    this.shadowCasterCuller.invalidateForOriginRebase();
  }

  public getWorldDiagnostics(): StreamingDiagnostics | null {
    return this.chunkStreamer ? this.chunkStreamer.getDiagnostics() : null;
  }

  public getRenderingOptimizationDiagnostics(): RenderingOptimizationDiagnostics {
    const worldDiag = this.getWorldDiagnostics();
    return {
      frustumCulling: this.frustumCuller.getDiagnostics(),
      occlusionCulling: this.occlusionCuller.getDiagnostics(),
      spatialHash: worldDiag?.spatialHash ?? null,
      bvh: worldDiag?.bvh ?? null,
      instancing: worldDiag?.instancing ?? null,
      staticBatching: worldDiag?.staticBatching ?? null,
      hlod: worldDiag?.hlod ?? this.assetManager?.hlodManager.getDiagnostics() ?? null,
      shaderPrewarming: this.shaderPrewarmer.getDiagnostics(),
      materialSorting: this.materialSorter.getDiagnostics(),
      shadowCasterCulling: this.shadowCasterCuller.getDiagnostics(),
      gpuUpload: this.assetManager?.gpuUploadScheduler.getDiagnostics() ?? null,
    };
  }

  public clearStoryEntities(): void {
    this.entitySystem.clearAll();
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
    this.inspectGrayReference.visible = isNeutral && params.showDiagnostics;
    this.inspectNightRoad.visible = !isNeutral;

    if (isNeutral) {
      this.inspectScene.background = new THREE.Color('#b6c1cc');
      this.inspectScene.fog = null;
      this.inspectScene.environmentIntensity = 0.72;
      this.inspectHemi.intensity = 1.12;
      this.inspectKey.intensity = 2.15;
      this.inspectRim.intensity = 0.92;
      this.inspectCabinFill.intensity = isInterior ? 0.68 : 0.22;
      this.renderer.toneMappingExposure = 1.04;
    } else {
      this.inspectScene.background = new THREE.Color('#050910');
      this.inspectScene.fog = new THREE.FogExp2('#070d16', 0.018);
      this.inspectScene.environmentIntensity = 0.14;
      this.inspectHemi.intensity = 0.2;
      this.inspectKey.intensity = 0.22;
      this.inspectRim.intensity = 0.16;
      this.inspectCabinFill.intensity = isInterior ? 0.18 : 0.05;
      this.renderer.toneMappingExposure = 1.12;
    }

    const camSpec = this.vehicleAdapter.getLocalCameraPreset(params.preset);
    this.inspectCamera.fov = camSpec.fov;
    this.inspectCamera.position.copy(camSpec.position);
    this.inspectCamera.lookAt(camSpec.lookAt);
    this.inspectCamera.updateProjectionMatrix();

    this.renderer.setRenderTarget(null);
    this.renderer.render(this.inspectScene, this.inspectCamera);
    this.lastDrawCalls = this.renderer.info.render.calls;
    this.lastRenderedTriangles = this.renderer.info.render.triangles;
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
    phase05?: StoryDirectorFrame | null,
    phase06?: Phase06RenderContext,
  ): void {
    if (this.contextLost) return;

    const nowPerf = typeof performance !== 'undefined' ? performance.now() : Date.now();
    if (this.lastRenderPerfMs > 0) {
      const realFrameMs = nowPerf - this.lastRenderPerfMs;
      if (this.adaptiveRes.recordFrame(realFrameMs)) {
        this.applyEffectivePixelRatio();
      }
    }
    this.lastRenderPerfMs = nowPerf;

    this.idleTime += dt;
    this.ensureVehicleParent(false);
    const storyVis = phase05?.visualEffects ?? null;
    const storyVeh = phase05?.vehicleEffects ?? null;

    this.renderer.toneMappingExposure = 1.12 + (storyVis ? storyVis.exposureOffset : 0);

    // Advance animated water surface ripples & nocturnal forest wind sway
    this.worldLibrary.updateWaterTime(
      this.idleTime,
      phase04 ? phase04.blendedEnv.windIntensity : 0.35,
    );

    let origin = { x: 0, y: 0, z: 0 };
    let carRenderX = 0;
    let carRenderY = 0;
    let carRenderZ = 0;
    let roadTx = 0;
    let roadTz = -1;
    let roadRx = 1;
    let roadRz = 0;

    if (phase04) {
      if (phase04.graphicsQuality !== this.activeQuality) {
        this.applyGraphicsPreset(phase04.graphicsQuality);
      }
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
        const streamT0 = typeof performance !== 'undefined' ? performance.now() : 0;
        const didRebase = this.chunkStreamer.syncRenderOrigin(worldX, worldY, worldZ, false);
        if (didRebase) {
          this.frustumCuller.invalidateForOriginRebase();
          this.occlusionCuller.invalidate('origin_rebase');
          this.shadowCasterCuller.invalidateForOriginRebase();
        }
        this.chunkStreamer.updateStreaming(phase04.routeS, false);
        this.assetManager?.lodManager.update(this.camera.position, 24);
        this.lastStreamingCpuMs =
          typeof performance !== 'undefined' ? performance.now() - streamT0 : 0;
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
      this.lastFrameShadowUpdates = this.evaluateShadowMapUpdate(dt, carRenderX, carRenderZ, yaw);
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

    const shakeAmp = state.cameraTrauma * state.cameraTrauma * 0.055 * shakeScale;
    const sx = (Math.random() - 0.5) * shakeAmp;
    const sy = (Math.random() - 0.5) * shakeAmp;

    // Controlled cinematic camera framing ONLY during automated STORY_CINEMATIC (never forces camera in manual play!)
    let desiredYaw = phase03 ? phase03.lookYawRad : 0;
    let desiredPitch = phase03 ? phase03.lookPitchRad : -0.05;
    if (storyVis && storyVis.cameraPolicy !== 'free_cabin' && storyVis.cameraFramingBlend > 0.01) {
      const blend = storyVis.cameraFramingBlend;
      const cinYaw =
        storyVis.cameraPolicy === 'cinematic_m9_powerloss'
          ? Math.sin(this.idleTime * 0.42) * 0.14
          : Math.sin(this.idleTime * 0.35) * 0.08;
      const cinPitch =
        storyVis.cameraPolicy === 'cinematic_m9_powerloss'
          ? -0.08 + Math.cos(this.idleTime * 0.36) * 0.03
          : 0.02 + Math.sin(this.idleTime * 0.28) * 0.025;
      desiredYaw = desiredYaw * (1 - blend) + cinYaw * blend;
      desiredPitch = desiredPitch * (1 - blend) + cinPitch * blend;
    }

    const clampedLook = clampDriverCameraLook(
      desiredYaw,
      desiredPitch,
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
      sx * 0.2,
    );

    // Adjustable base FOV + subtle speed sensation + restrained cinematic compression
    const baseFov = phase03 ? phase03.baseFovDeg : 64;
    const climaxFovShift = storyVis ? -storyVis.worldDistortion * 3.5 : 0;
    const targetFov = Math.max(52, Math.min(82, baseFov + speedRatio * 5.0 + climaxFovShift));
    this.currentFov += (targetFov - this.currentFov) * (1 - Math.exp(-5 * Math.max(0.001, dt)));
    if (Math.abs(this.camera.fov - this.currentFov) > 0.05) {
      this.camera.fov = this.currentFov;
      this.camera.updateProjectionMatrix();
    }

    // Apply live physics + cockpit state + reversible StoryVehicleEffects to the high-detail Volvo 240 adapter
    const threatGlow = storyVis
      ? storyVis.redClimaxIntensity * 0.35 + storyVis.rearMirrorAnomaly * 0.18
      : 0;

    if (phase03) {
      this.vehicleAdapter.setDiagnosticsVisible(Boolean(phase03.showDiagnostics));
      this.vehicleAdapter.applyState(phase03.physics, phase03.cockpit, phase03.pose, {
        applyWorldTransform: false,
        headlightFlickerScale: 1,
        rearMirrorThreatGlow: threatGlow,
        storyEffects: storyVeh,
        elapsedTimeS: this.idleTime,
      });
    }

    // Legacy arcade window knocker stays hidden in Phase 05 Story Mode (replaced by EntitySystem)
    this.knockerGroup.visible = false;

    // Smooth atmospheric lighting & fog blending across all 11 miles + Final Stretch + StoryVisualEffects
    const atmLerp = dt <= 0 ? 1 : 1 - Math.exp(-2.8 * Math.max(0.001, dt));
    if (phase04) {
      const env = phase04.blendedEnv;
      _targetFogColor.setHex(env.fogColorHex);
      _targetSkyColor.setHex(env.skyColorHex);
      _targetHemiSky.setHex(env.hemiSkyHex);
      _targetHemiGround.setHex(env.hemiGroundHex);
      _targetMoonColor.setHex(env.moonColorHex);

      if (storyVis && storyVis.fogColorBlend > 0.01) {
        _storyTintColor.setHex(storyVis.fogColorTintHex);
        _targetFogColor.lerp(_storyTintColor, storyVis.fogColorBlend);
        _targetSkyColor.lerp(_storyTintColor, storyVis.fogColorBlend * 0.85);
      }

      if (storyVis && storyVis.redClimaxIntensity > 0.02) {
        _storyTintColor.setHex(0x6e1019);
        _targetHemiSky.lerp(_storyTintColor, storyVis.redClimaxIntensity * 0.72);
        _targetMoonColor.lerp(_storyTintColor, storyVis.redClimaxIntensity * 0.8);
      }

      this.fog.color.lerp(_targetFogColor, atmLerp);
      if (this.scene.background instanceof THREE.Color) {
        this.scene.background.lerp(_targetSkyColor, atmLerp);
      }
      const targetFogDensity = env.fogDensity * (storyVis ? storyVis.fogDensityMult : 1);
      this.currentFogDensity += (targetFogDensity - this.currentFogDensity) * atmLerp;
      this.fog.density = this.currentFogDensity;

      this.hemiLight.color.lerp(_targetHemiSky, atmLerp);
      this.hemiLight.groundColor.lerp(_targetHemiGround, atmLerp);
      const targetHemi = env.hemiIntensity * (storyVis ? storyVis.ambientLightMult : 1);
      this.hemiLight.intensity += (targetHemi - this.hemiLight.intensity) * atmLerp;

      this.moonLight.color.lerp(_targetMoonColor, atmLerp);
      const targetMoon = env.moonIntensity * (storyVis ? storyVis.moonLightMult : 1);
      this.moonLight.intensity += (targetMoon - this.moonLight.intensity) * atmLerp;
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

      // Sync modular Phase 05 Atmospheric EntitySystem (cleanly clears legacy hazards when StoryDirector runs)
      if (phase05) {
        this.entitySystem.sync({
          directives: phase05.entities,
          visualEffects: phase05.visualEffects,
          route: phase04.route,
          routeS: phase04.routeS,
          renderOrigin: origin,
          timeS: this.idleTime,
        });
        if (this.hazardMap.size > 0) {
          this.clearLegacyHazards();
        }
      } else {
        this.syncHazards(state, this.idleTime, phase04.route, phase04.routeS, origin);
      }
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

    // Advance bounded per-frame incremental GPU upload slice (FRE-23)
    this.assetManager?.gpuUploadScheduler.processFrameSlice();

    // Evaluate non-Ultimate HLOD clusters against global camera position (FRE-15; strictly bypassed in Ultimate)
    if (this.chunkStreamer && phase04) {
      const origin = this.chunkStreamer.getRenderOrigin();
      const camGlobal = new THREE.Vector3();
      this.camera.getWorldPosition(camGlobal);
      this.chunkStreamer.hlodManager.evaluate(
        {
          positionX: camGlobal.x + origin.x,
          positionY: camGlobal.y + origin.y,
          positionZ: camGlobal.z + origin.z,
          fovDeg: this.camera.fov,
        },
        'MAP_JOURNEY_11M',
      );
    }

    const optTargets = this.chunkStreamer?.getOptimizationTargets() ?? {
      renderables: [],
      shadowCasters: [],
      occluders: [],
    };

    // Staggered, visibility-aware three-mirror reflection pass with independent per-mirror frustum culling (FRE-09)
    const renderT0 = typeof performance !== 'undefined' ? performance.now() : 0;
    this.lastFrameMirrorUpdates = this.mirrorSystem.update({
      renderer: this.renderer,
      scene: this.scene,
      chassisRoot: this.vehicleAdapter.root,
      hideDuringPass: [this.vehicleAdapter.visualRoot, this.entitySystem.cabinRoot],
      dtS: dt,
      driverLookYawRad: clampedLook.yawRad,
      driverFovDeg: this.camera.fov,
      viewportAspect: this.camera.aspect,
      maxUpdatesPerFrame: 1,
      prepareMirrorPass: (mirrorId, mirrorCamera) => {
        if (optTargets.renderables.length === 0) return;
        const passId: RenderVisibilityPassId =
          mirrorId === 'interior'
            ? 'mirror_interior'
            : mirrorId === 'leftExterior'
              ? 'mirror_left'
              : 'mirror_right';
        const pass = this.frustumCuller.applyPassCulling(
          passId,
          mirrorCamera,
          optTargets.renderables,
        );
        return pass.restore;
      },
    });

    // Main-pass visibility culling (FRE-09 Frustum + FRE-10 Conservative Occlusion + FRE-18 Shadow Caster Culling)
    const mainPlanes = extractFrustumPlanesFromCamera(this.camera);
    const shadowDir = new THREE.Vector3()
      .subVectors(this.moonTarget.position, this.moonLight.position)
      .normalize();
    const shadowPass =
      this.renderer.shadowMap.enabled &&
      this.renderer.shadowMap.needsUpdate &&
      optTargets.shadowCasters.length > 0
        ? this.shadowCasterCuller.applyShadowPassCulling(
            {
              lightCamera: this.moonLight.shadow.camera,
              lightDirection: shadowDir,
              maxShadowProjectionLengthM: 64,
              mainCameraPlanes: mainPlanes,
            },
            optTargets.shadowCasters,
          )
        : null;

    const mainFrustum =
      optTargets.renderables.length > 0
        ? this.frustumCuller.applyPassCulling('main', this.camera, optTargets.renderables)
        : null;

    const occCandidates: OcclusionCandidateDescriptor[] = [];
    if (mainFrustum && optTargets.occluders.length > 0) {
      for (const obj of mainFrustum.visibleObjects) {
        const b = this.frustumCuller.getWorldBounds(obj);
        occCandidates.push({
          id: `mesh_${obj.id}`,
          bounds: b.aabb,
          isProtected: obj.userData?.neverCull === true,
          isDynamic: false,
          object3d: obj,
        });
      }
    }
    const mainOcclusion =
      occCandidates.length > 0
        ? this.occlusionCuller.applyPassOcclusion(
            'main',
            this.camera,
            optTargets.occluders,
            occCandidates,
          )
        : null;

    // Render scene cleanly through modular WebGL VHS pipeline (direct bypass when VHS OFF)
    const spec = getGraphicsPresetSpec(this.activeQuality);
    this.gpuTimer.beginFrame();
    try {
      this.vhsPipeline.render(this.scene, this.camera, dt, {
        vhsEnabled: phase06 ? phase06.vhsEnabled : false,
        vhsIntensity: phase06 ? phase06.vhsIntensity : 0,
        vhsConfig: phase06?.vhsConfig ?? DEFAULT_VHS_EFFECT_CONFIG,
        reducedEffects: phase06 ? phase06.reducedEffects : false,
        storyDisturbance: storyVis ? storyVis.vhsDisturbance : 0,
        redClimax: storyVis ? storyVis.redClimaxIntensity : 0,
        qualityMode: this.isSoftwareGl ? 'lite' : spec.vhsShaderQuality,
      });
    } finally {
      mainOcclusion?.restore();
      mainFrustum?.restore();
      shadowPass?.restore();
    }
    this.gpuTimer.endFrame();
    this.lastGpuMs = this.gpuTimer.pollResultMs();
    this.lastRenderCpuMs =
      typeof performance !== 'undefined' ? performance.now() - renderT0 : 0;

    this.lastDrawCalls = this.renderer.info.render.calls;
    this.lastRenderedTriangles = this.renderer.info.render.triangles;
  }

  private clearLegacyHazards(): void {
    for (const [id, vis] of this.hazardMap.entries()) {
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
    // Detach and cleanly dispose Phase 05 EntitySystem before generic scene sweep
    this.scene.remove(this.entitySystem.worldRoot);
    this.vehicleAdapter.root.remove(this.entitySystem.cabinRoot);
    this.entitySystem.dispose();

    // Remove inspectNightRoad before generic sweep since it borrows shared worldLibrary pine meshes
    this.inspectScene.remove(this.inspectNightRoad);
    this.worldLibrary.dispose();

    this.vhsPipeline.dispose();
    this.mirrorSystem.dispose();
    this.occlusionCuller.dispose();
    this.shaderPrewarmer.dispose();
    this.gpuTimer.dispose();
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
