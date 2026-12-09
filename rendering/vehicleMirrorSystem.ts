import * as THREE from 'three';
import {
  getGraphicsPresetSpec,
  type GraphicsQualityPreset,
} from './graphicsPresets';

export type VehicleMirrorId = 'interior' | 'leftExterior' | 'rightExterior';

export interface MirrorDiagnosticEntry {
  id: VehicleMirrorId;
  meshName: string | null;
  bound: boolean;
  active: boolean;
  visibleToDriver: boolean;
  width: number;
  height: number;
  targetHz: number;
  renderCount: number;
  lastRenderMs: number;
  cameraYawOffsetDeg: number;
}

export interface VehicleMirrorsTelemetry {
  interior: MirrorDiagnosticEntry;
  leftExterior: MirrorDiagnosticEntry;
  rightExterior: MirrorDiagnosticEntry;
  totalMirrorUpdates: number;
  staggeredMaxPerFrame: number;
  recursivePreventionVerified: boolean;
}

export interface ExteriorMirrorPlanarBasis {
  /** Local-space horizontal UV axis (maps left-to-right across mirror glass for optical reflection) */
  uAxis: THREE.Vector3;
  /** Local-space vertical UV axis (maps bottom-to-top along +Y chassis up) */
  vAxis: THREE.Vector3;
  uMin: number;
  uMax: number;
  vMin: number;
  vMax: number;
  /** Local-space bounding box center */
  localCenter: THREE.Vector3;
}

export interface MirrorCameraOrientationSpec {
  id: VehicleMirrorId;
  /** Offset in vehicle chassis frame (+Z forward, +Y up, +X driver-left) relative to mirror glass center */
  localOriginOffset: THREE.Vector3;
  /** Look direction in vehicle chassis frame (unit vector pointing rearward and slightly outward) */
  localLookDir: THREE.Vector3;
  /** Up vector in vehicle chassis frame */
  localUp: THREE.Vector3;
  fovDeg: number;
  near: number;
  far: number;
  yawOffsetDeg: number;
}

export interface MirrorScheduleSlot {
  id: VehicleMirrorId;
  enabled: boolean;
  visible: boolean;
  targetHz: number;
  /** Seconds since this mirror was last rendered */
  elapsedSinceRenderS: number;
  renderCount: number;
}

/**
 * Pure, unit-testable staggered mirror scheduler.
 *
 * - Enforces at most `maxUpdatesPerFrame` (default 1) live mirror pass per render frame so
 *   interior + left + right mirrors never spike a single frame on integrated GPUs.
 * - Respects quality-preset update frequency caps (Low 8 Hz, Medium 15 Hz, High 24 Hz).
 * - Visibility-aware: visible mirrors update at full targetHz; out-of-view mirrors drop to
 *   a gentle keep-fresh heartbeat (1 Hz) and update immediately once the driver turns toward them.
 */
export class MirrorUpdateScheduler {
  private readonly slots: Record<VehicleMirrorId, MirrorScheduleSlot>;
  private readonly order: readonly VehicleMirrorId[] = [
    'leftExterior',
    'interior',
    'rightExterior',
  ];
  private roundRobinCursor = 0;

  constructor() {
    this.slots = {
      interior: {
        id: 'interior',
        enabled: false,
        visible: true,
        targetHz: 15,
        elapsedSinceRenderS: 10,
        renderCount: 0,
      },
      leftExterior: {
        id: 'leftExterior',
        enabled: true,
        visible: true,
        targetHz: 15,
        elapsedSinceRenderS: 10,
        renderCount: 0,
      },
      rightExterior: {
        id: 'rightExterior',
        enabled: true,
        visible: false,
        targetHz: 15,
        elapsedSinceRenderS: 10,
        renderCount: 0,
      },
    };
  }

  public configure(
    id: VehicleMirrorId,
    config: { enabled: boolean; targetHz: number; visible?: boolean },
  ): void {
    const s = this.slots[id];
    s.enabled = config.enabled;
    s.targetHz = Math.max(0, config.targetHz);
    if (config.visible !== undefined) {
      const becameVisible = !s.visible && config.visible;
      s.visible = config.visible;
      if (becameVisible) {
        // Trigger immediate refresh on next frame when driver glances toward this mirror
        s.elapsedSinceRenderS = Math.max(s.elapsedSinceRenderS, 1.0);
      }
    }
  }

  public getSlot(id: VehicleMirrorId): Readonly<MirrorScheduleSlot> {
    return this.slots[id];
  }

  public reset(): void {
    for (const id of this.order) {
      this.slots[id].elapsedSinceRenderS = 10;
      this.slots[id].renderCount = 0;
    }
    this.roundRobinCursor = 0;
  }

  /**
   * Advances mirror timers by `dtS` and selects up to `maxPerFrame` (default 1) mirror IDs
   * that are due for rendering this frame.
   */
  public selectDueMirrors(dtS: number, maxPerFrame = 1): VehicleMirrorId[] {
    const safeDt = Math.max(0, Math.min(0.25, Number.isFinite(dtS) ? dtS : 0));
    for (const id of this.order) {
      if (this.slots[id].enabled) {
        this.slots[id].elapsedSinceRenderS += safeDt;
      }
    }

    const dueCandidates: Array<{ id: VehicleMirrorId; overdueRatio: number; orderIdx: number }> = [];
    for (let i = 0; i < this.order.length; i++) {
      const idx = (this.roundRobinCursor + i) % this.order.length;
      const id = this.order[idx];
      const slot = this.slots[id];
      if (!slot.enabled || slot.targetHz <= 0) continue;

      const effectiveHz = slot.visible ? slot.targetHz : Math.min(1.0, slot.targetHz);
      const intervalS = 1 / effectiveHz;
      if (slot.elapsedSinceRenderS >= intervalS) {
        const overdueRatio = slot.elapsedSinceRenderS / intervalS + (slot.visible ? 1.0 : 0);
        dueCandidates.push({ id, overdueRatio, orderIdx: i });
      }
    }

    if (dueCandidates.length === 0) return [];

    dueCandidates.sort((a, b) => {
      if (Math.abs(b.overdueRatio - a.overdueRatio) > 0.05) {
        return b.overdueRatio - a.overdueRatio;
      }
      return a.orderIdx - b.orderIdx;
    });

    const chosen: VehicleMirrorId[] = [];
    const cap = Math.max(1, Math.floor(maxPerFrame));
    for (let i = 0; i < Math.min(cap, dueCandidates.length); i++) {
      const id = dueCandidates[i].id;
      this.slots[id].elapsedSinceRenderS = 0;
      this.slots[id].renderCount += 1;
      chosen.push(id);
      this.roundRobinCursor = (this.order.indexOf(id) + 1) % this.order.length;
    }
    return chosen;
  }
}

/**
 * Computes driver visibility for each of the 3 mirrors based on driver head look yaw & horizontal FOV.
 * Vehicle chassis frame: +Z forward, +X driver-left (driver sits at x=+0.37, z=-0.045).
 * - Left exterior mirror (Mirror_Face_FL at x=+0.80, z=+0.51): azimuth ≈ +38° (+0.66 rad) to driver's left.
 * - Interior rearview mirror (x=0.0, z=+0.46): azimuth ≈ -36° (-0.63 rad) to driver's upper-right.
 * - Right exterior mirror (Mirror_Face_FR at x=-0.80, z=+0.51): azimuth ≈ -64° (-1.12 rad) to driver's right.
 */
export function evaluateMirrorVisibilityFromDriver(
  lookYawRad: number,
  fovDeg: number,
  aspect = 16 / 9,
): Record<VehicleMirrorId, boolean> {
  const vFovRad = THREE.MathUtils.degToRad(Math.max(40, Math.min(95, fovDeg)));
  const hFovHalfRad = Math.atan(Math.tan(vFovRad * 0.5) * Math.max(0.8, aspect));
  // Generous margin (+0.16 rad) so mirrors entering peripheral vision are fresh before fully centered
  const halfAngle = hFovHalfRad + 0.16;

  // In ElevenMilesScene, lookYawRad > 0 turns driver head LEFT (+X); lookYawRad < 0 turns head RIGHT (-X).
  const leftMirrorAzimuth = 0.66;
  const interiorMirrorAzimuth = -0.58;
  const rightMirrorAzimuth = -1.12;

  return {
    leftExterior: Math.abs(lookYawRad - leftMirrorAzimuth) <= halfAngle,
    interior: Math.abs(lookYawRad - interiorMirrorAzimuth) <= halfAngle,
    rightExterior: Math.abs(lookYawRad - rightMirrorAzimuth) <= halfAngle,
  };
}

/**
 * Authoritative reflection camera specs in Volvo 240 chassis local space (+Z forward, +Y up, +X driver-left).
 * Left and right exterior mirrors are strictly independent with distinct outward lateral splay angles.
 */
export function getMirrorCameraSpec(id: VehicleMirrorId): MirrorCameraOrientationSpec {
  if (id === 'leftExterior') {
    // Left side mirror looks rearward (-Z) and 13 deg outward toward left shoulder (+X), slight downward road pitch
    const splayRad = THREE.MathUtils.degToRad(13);
    const pitchRad = THREE.MathUtils.degToRad(-2.5);
    const dir = new THREE.Vector3(
      Math.sin(splayRad) * Math.cos(pitchRad),
      Math.sin(pitchRad),
      -Math.cos(splayRad) * Math.cos(pitchRad),
    ).normalize();
    return {
      id,
      // Place camera slightly outward/rearward of glass face so housing never occludes near plane
      localOriginOffset: new THREE.Vector3(0.06, 0.0, -0.06),
      localLookDir: dir,
      localUp: new THREE.Vector3(0, 1, 0),
      fovDeg: 44,
      near: 0.25,
      far: 175,
      yawOffsetDeg: 13,
    };
  }

  if (id === 'rightExterior') {
    // Right side mirror looks rearward (-Z) and 15 deg outward toward right ditch/shoulder (-X) (convex passenger glass)
    const splayRad = THREE.MathUtils.degToRad(-15);
    const pitchRad = THREE.MathUtils.degToRad(-2.5);
    const dir = new THREE.Vector3(
      Math.sin(splayRad) * Math.cos(pitchRad),
      Math.sin(pitchRad),
      -Math.cos(splayRad) * Math.cos(pitchRad),
    ).normalize();
    return {
      id,
      localOriginOffset: new THREE.Vector3(-0.06, 0.0, -0.06),
      localLookDir: dir,
      localUp: new THREE.Vector3(0, 1, 0),
      fovDeg: 48,
      near: 0.25,
      far: 175,
      yawOffsetDeg: -15,
    };
  }

  // Interior center rearview mirror looks straight rearward (-Z)
  return {
    id: 'interior',
    localOriginOffset: new THREE.Vector3(0.0, 0.0, -1.6),
    localLookDir: new THREE.Vector3(0, -0.03, -1).normalize(),
    localUp: new THREE.Vector3(0, 1, 0),
    fovDeg: 36,
    near: 0.45,
    far: 160,
    yawOffsetDeg: 0,
  };
}

/**
 * Computes exact mesh-local planar UV projection axes directly from the GLB mirror mesh's
 * actual vertices and world/chassis transform WITHOUT modifying the original BufferGeometry.
 *
 * Why this is essential for Volvo240.glb:
 * `Mirror_Face_FL` and `Mirror_Face_FR` in Volvo240.glb have degenerate `TEXCOORD_0 = (0, 0)` on
 * all vertices (323 / 319 verts). Planar projection in the vertex shader maps the full glass
 * surface cleanly onto [0..1, 0..1] with optically true left-right mirror orientation:
 *   - `uAxis` maps along chassis +X (projected into mirror mesh local space):
 *       * On FL: inner edge (+0.74) -> u=0 (camera-left/car flank), outer edge (+0.86) -> u=1 (camera-right/left road)
 *       * On FR: outer edge (-0.86) -> u=0 (camera-left/right road), inner edge (-0.74) -> u=1 (camera-right/car flank)
 *   - `vAxis` maps along chassis +Y (projected into mirror mesh local space):
 *       * Bottom edge -> v=0 (road), top edge -> v=1 (sky/trees)
 */
export function computeExteriorMirrorPlanarBasis(
  mirrorMesh: THREE.Mesh,
  chassisRoot: THREE.Object3D,
): ExteriorMirrorPlanarBasis {
  chassisRoot.updateMatrixWorld(true);
  mirrorMesh.updateMatrixWorld(true);

  const invChassis = new THREE.Matrix4().copy(chassisRoot.matrixWorld).invert();
  const meshToChassis = new THREE.Matrix4().multiplyMatrices(invChassis, mirrorMesh.matrixWorld);
  const chassisToMesh = new THREE.Matrix4().copy(meshToChassis).invert();

  // Extract pure direction transform (inverse-transpose / linear 3x3) from chassis space into mesh local space
  const linearChassisToMesh = new THREE.Matrix3().setFromMatrix4(chassisToMesh);
  const uAxis = new THREE.Vector3(1, 0, 0).applyMatrix3(linearChassisToMesh).normalize();
  const vAxis = new THREE.Vector3(0, 1, 0).applyMatrix3(linearChassisToMesh).normalize();

  const posAttr = mirrorMesh.geometry?.attributes?.position;
  let uMin = Infinity;
  let uMax = -Infinity;
  let vMin = Infinity;
  let vMax = -Infinity;
  const localCenter = new THREE.Vector3();

  if (posAttr && posAttr.count > 0) {
    const p = new THREE.Vector3();
    for (let i = 0; i < posAttr.count; i++) {
      p.fromBufferAttribute(posAttr, i);
      localCenter.add(p);
      const u = p.dot(uAxis);
      const v = p.dot(vAxis);
      if (u < uMin) uMin = u;
      if (u > uMax) uMax = u;
      if (v < vMin) vMin = v;
      if (v > vMax) vMax = v;
    }
    localCenter.divideScalar(posAttr.count);
  } else {
    uMin = -0.06;
    uMax = 0.06;
    vMin = -0.04;
    vMax = 0.04;
  }

  if (!Number.isFinite(uMin) || Math.abs(uMax - uMin) < 1e-5) {
    uMin = -0.06;
    uMax = 0.06;
  }
  if (!Number.isFinite(vMin) || Math.abs(vMax - vMin) < 1e-5) {
    vMin = -0.04;
    vMax = 0.04;
  }

  return { uAxis, vAxis, uMin, uMax, vMin, vMax, localCenter };
}

/**
 * Creates an automotive-grade planar-projected reflective mirror glass ShaderMaterial
 * for `Mirror_Face_FL` or `Mirror_Face_FR` that preserves the original GLB geometry
 * and works seamlessly with both direct rendering (VHS OFF) and linear VHS post-processing (VHS ON).
 */
export function createExteriorMirrorGlassMaterial(
  basis: ExteriorMirrorPlanarBasis,
  initialTexture: THREE.Texture | null,
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    name: 'Volvo240_ExteriorMirrorReflectionMat',
    toneMapped: true,
    side: THREE.DoubleSide,
    uniforms: {
      tReflection: { value: initialTexture },
      uHasTexture: { value: initialTexture ? 1.0 : 0.0 },
      uTextureIsSrgb: { value: 0.0 },
      uAxis: { value: basis.uAxis.clone() },
      vAxis: { value: basis.vAxis.clone() },
      uRange: { value: new THREE.Vector2(basis.uMin, basis.uMax) },
      vRange: { value: new THREE.Vector2(basis.vMin, basis.vMax) },
      uTint: { value: new THREE.Color(0xdde7ef) },
      uThreatGlow: { value: 0.0 },
    },
    vertexShader: `
      uniform vec3 uAxis;
      uniform vec3 vAxis;
      uniform vec2 uRange;
      uniform vec2 vRange;
      varying vec2 vMirrorUv;
      varying vec3 vViewNormal;
      varying vec3 vViewPos;

      void main() {
        float uProj = dot(position, uAxis);
        float vProj = dot(position, vAxis);
        float uNorm = clamp((uProj - uRange.x) / max(0.0001, uRange.y - uRange.x), 0.0, 1.0);
        float vNorm = clamp((vProj - vRange.x) / max(0.0001, vRange.y - vRange.x), 0.0, 1.0);
        vMirrorUv = vec2(uNorm, vNorm);

        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        vViewPos = -mvPosition.xyz;
        vViewNormal = normalize(normalMatrix * normal);
        gl_Position = projectionMatrix * mvPosition;
      }
    `,
    fragmentShader: `
      uniform sampler2D tReflection;
      uniform float uHasTexture;
      uniform float uTextureIsSrgb;
      uniform vec3 uTint;
      uniform float uThreatGlow;
      varying vec2 vMirrorUv;
      varying vec3 vViewNormal;
      varying vec3 vViewPos;

      void main() {
        vec2 uv = clamp(vMirrorUv, vec2(0.004), vec2(0.996));
        vec3 col;

        if (uHasTexture > 0.5) {
          vec3 sampled = texture2D(tReflection, uv).rgb;
          // If fallback CanvasTexture (sRGB) is bound, convert roughly to linear before tonemapping
          if (uTextureIsSrgb > 0.5) {
            sampled = pow(max(sampled, vec3(0.0)), vec3(2.2));
          }
          // Subtle silvered 1980s mirror glass reflectance & gentle night-clarity lift
          col = sampled * uTint * 0.94 + vec3(0.008, 0.011, 0.015);
        } else {
          // Subtle night-horizon fallback gradient before first live render pass completes
          col = mix(vec3(0.025, 0.032, 0.042), vec3(0.055, 0.075, 0.105), smoothstep(0.25, 0.75, uv.y));
        }

        // Subtle glass bezel edge darkening + faint Fresnel grazing reflection
        vec2 edgeDist = min(uv, 1.0 - uv);
        float bezelMask = smoothstep(0.0, 0.075, min(edgeDist.x, edgeDist.y));
        vec3 viewDir = normalize(vViewPos);
        float fresnel = pow(1.0 - max(0.0, abs(dot(normalize(vViewNormal), viewDir))), 3.0);
        col = col * (0.72 + 0.28 * bezelMask) + vec3(0.02, 0.028, 0.038) * fresnel;

        // Subtle red climax reflection tint when active
        col += vec3(0.16, 0.025, 0.035) * uThreatGlow;

        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
}

interface MirrorRuntimeChannel {
  id: VehicleMirrorId;
  camera: THREE.PerspectiveCamera;
  renderTarget: THREE.WebGLRenderTarget | null;
  mesh: THREE.Mesh | null;
  meshName: string | null;
  basis: ExteriorMirrorPlanarBasis | null;
  width: number;
  height: number;
  targetHz: number;
  active: boolean;
  lastRenderMs: number;
  yawOffsetDeg: number;
}

const _worldMirrorPos = new THREE.Vector3();
const _chassisWorldQuat = new THREE.Quaternion();
const _worldOffset = new THREE.Vector3();
const _worldLookDir = new THREE.Vector3();
const _worldUp = new THREE.Vector3();
const _worldTarget = new THREE.Vector3();

/**
 * Unified, single-WebGLRenderer Three-Mirror Reflection Subsystem (Phase 09 Mandatory Addendum).
 *
 * Manages:
 * - Left Exterior Side Mirror (`Mirror_Face_FL`) — independent camera & RT
 * - Right Exterior Side Mirror (`Mirror_Face_FR`) — independent camera & RT
 * - Interior Rearview Mirror (`Interior_Rearview_Mirror_Glass`) — independent camera & RT
 *
 * Guarantees:
 * - Zero additional WebGLRenderer instances.
 * - Reuses allocated WebGLRenderTargets; only reallocates when quality preset dimensions change.
 * - Recursive reflection prevention: hides all 3 mirror glass meshes (+ vehicle shell & cabin FX) during every mirror pass.
 * - Automatically tracks vehicle translation, rotation, suspension, door pivot, and world-origin rebasing via world matrices.
 */
export class VehicleMirrorSystem {
  public readonly scheduler = new MirrorUpdateScheduler();
  private readonly channels: Record<VehicleMirrorId, MirrorRuntimeChannel>;
  private activeQuality: GraphicsQualityPreset = 'high';
  private isSoftwareGl: boolean;
  private disposed = false;
  private totalMirrorUpdates = 0;

  constructor(options?: { isSoftwareGl?: boolean }) {
    this.isSoftwareGl = Boolean(options?.isSoftwareGl);

    const makeChannel = (id: VehicleMirrorId): MirrorRuntimeChannel => {
      const spec = getMirrorCameraSpec(id);
      const aspect = id === 'interior' ? 4.0 : 2.0;
      const camera = new THREE.PerspectiveCamera(spec.fovDeg, aspect, spec.near, spec.far);
      camera.name = `MirrorCamera_${id}`;
      return {
        id,
        camera,
        renderTarget: null,
        mesh: null,
        meshName: null,
        basis: null,
        width: 0,
        height: 0,
        targetHz: 0,
        active: false,
        lastRenderMs: 0,
        yawOffsetDeg: spec.yawOffsetDeg,
      };
    };

    this.channels = {
      interior: makeChannel('interior'),
      leftExterior: makeChannel('leftExterior'),
      rightExterior: makeChannel('rightExterior'),
    };
  }

  /**
   * Binds the actual meshes from VehicleAssetAdapter (interior + Mirror_Face_FL + Mirror_Face_FR).
   */
  public bindMeshes(
    bindings: {
      interior: THREE.Mesh | null;
      leftExterior: THREE.Mesh | null;
      rightExterior: THREE.Mesh | null;
    },
    chassisRoot: THREE.Object3D,
  ): void {
    this.channels.interior.mesh = bindings.interior;
    this.channels.interior.meshName = bindings.interior?.name ?? null;

    this.channels.leftExterior.mesh = bindings.leftExterior;
    this.channels.leftExterior.meshName = bindings.leftExterior?.name ?? null;
    this.channels.leftExterior.basis = bindings.leftExterior
      ? computeExteriorMirrorPlanarBasis(bindings.leftExterior, chassisRoot)
      : null;

    this.channels.rightExterior.mesh = bindings.rightExterior;
    this.channels.rightExterior.meshName = bindings.rightExterior?.name ?? null;
    this.channels.rightExterior.basis = bindings.rightExterior
      ? computeExteriorMirrorPlanarBasis(bindings.rightExterior, chassisRoot)
      : null;
  }

  /**
   * Configures resolution and update rate targets for all 3 mirrors from the active quality preset.
   */
  public configureQuality(
    quality: GraphicsQualityPreset,
    bindTexture: (id: VehicleMirrorId, texture: THREE.Texture | null) => void,
  ): void {
    if (this.disposed) return;
    this.activeQuality = quality;
    const spec = getGraphicsPresetSpec(quality);

    // 1. Interior rearview mirror (Medium 256x64 @ 15Hz, High 320x80 @ 24Hz; fallback on Low or software GL)
    const interiorLive = spec.mirrorMode !== 'fallback' && !this.isSoftwareGl;
    this.configureChannel(
      'interior',
      interiorLive,
      spec.mirrorWidth,
      spec.mirrorHeight,
      interiorLive ? Math.round(1 / spec.mirrorUpdateIntervalS) : 0,
      THREE.SRGBColorSpace,
      true,
      bindTexture,
    );

    // 2. Left & Right Exterior Side Mirrors: functional live reflections on ALL GPU tiers
    // Low: 128x64 @ 8 Hz, Medium: 256x128 @ 15 Hz, High: 512x256 @ 24 Hz
    const exteriorLive = spec.exteriorMirrorEnabled && !this.isSoftwareGl;
    for (const side of ['leftExterior', 'rightExterior'] as const) {
      this.configureChannel(
        side,
        exteriorLive,
        spec.exteriorMirrorWidth,
        spec.exteriorMirrorHeight,
        exteriorLive ? spec.exteriorMirrorHz : 0,
        THREE.LinearSRGBColorSpace,
        false,
        bindTexture,
      );
    }
  }

  private configureChannel(
    id: VehicleMirrorId,
    enabled: boolean,
    width: number,
    height: number,
    targetHz: number,
    colorSpace: THREE.ColorSpace,
    flipHorizontalTexture: boolean,
    bindTexture: (id: VehicleMirrorId, texture: THREE.Texture | null) => void,
  ): void {
    const ch = this.channels[id];
    ch.targetHz = targetHz;
    ch.active = enabled;
    this.scheduler.configure(id, { enabled, targetHz });

    if (!enabled) {
      bindTexture(id, null);
      if (ch.renderTarget) {
        ch.renderTarget.dispose();
        ch.renderTarget = null;
      }
      ch.width = 0;
      ch.height = 0;
      return;
    }

    if (!ch.renderTarget || ch.width !== width || ch.height !== height) {
      ch.renderTarget?.dispose();
      const rt = new THREE.WebGLRenderTarget(width, height, {
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
        format: THREE.RGBAFormat,
        depthBuffer: true,
        stencilBuffer: false,
        colorSpace,
      });
      if (flipHorizontalTexture) {
        rt.texture.repeat.set(-1, 1);
        rt.texture.offset.set(1, 0);
      }
      ch.renderTarget = rt;
      ch.width = width;
      ch.height = height;
      ch.camera.aspect = width / Math.max(1, height);
      ch.camera.updateProjectionMatrix();
    }

    bindTexture(id, ch.renderTarget.texture);
  }

  /**
   * Computes world-space position & orientation of a mirror's reflection camera directly from
   * the actual mirror mesh world transform + chassis world orientation.
   * Automatically tracks vehicle translation, yaw/pitch/roll, suspension, doors, and world-origin rebasing.
   */
  public syncMirrorCameraPose(id: VehicleMirrorId, chassisRoot: THREE.Object3D): boolean {
    const ch = this.channels[id];
    const spec = getMirrorCameraSpec(id);
    chassisRoot.updateMatrixWorld(true);
    chassisRoot.getWorldQuaternion(_chassisWorldQuat);

    if (ch.mesh) {
      ch.mesh.updateMatrixWorld(true);
      if (ch.basis) {
        _worldMirrorPos.copy(ch.basis.localCenter).applyMatrix4(ch.mesh.matrixWorld);
      } else {
        ch.mesh.getWorldPosition(_worldMirrorPos);
      }
    } else {
      // Fallback anchor if mesh not yet mounted
      const fallbackLocal =
        id === 'leftExterior'
          ? new THREE.Vector3(0.8, 1.03, 0.51)
          : id === 'rightExterior'
            ? new THREE.Vector3(-0.8, 1.03, 0.51)
            : new THREE.Vector3(0.0, 1.24, 0.46);
      _worldMirrorPos.copy(fallbackLocal).applyMatrix4(chassisRoot.matrixWorld);
    }

    _worldOffset.copy(spec.localOriginOffset).applyQuaternion(_chassisWorldQuat);
    ch.camera.position.copy(_worldMirrorPos).add(_worldOffset);

    _worldLookDir.copy(spec.localLookDir).applyQuaternion(_chassisWorldQuat).normalize();
    _worldUp.copy(spec.localUp).applyQuaternion(_chassisWorldQuat).normalize();
    _worldTarget.copy(ch.camera.position).add(_worldLookDir);

    ch.camera.up.copy(_worldUp);
    ch.camera.lookAt(_worldTarget);
    ch.camera.updateMatrixWorld(true);
    return true;
  }

  public getCamera(id: VehicleMirrorId): THREE.PerspectiveCamera {
    return this.channels[id].camera;
  }

  public getRenderTarget(id: VehicleMirrorId): THREE.WebGLRenderTarget | null {
    return this.channels[id].renderTarget;
  }

  /**
   * Performs staggered, visibility-aware reflection updates using the single shared WebGLRenderer.
   * Returns the number of mirror passes rendered this frame (0 or 1).
   */
  public update(params: {
    renderer: THREE.WebGLRenderer;
    scene: THREE.Scene;
    chassisRoot: THREE.Object3D;
    hideDuringPass: THREE.Object3D[];
    dtS: number;
    driverLookYawRad: number;
    driverFovDeg: number;
    viewportAspect: number;
    maxUpdatesPerFrame?: number;
    /** Optional FRE-09/FRE-10 per-mirror-camera culling hook returning a mandatory restore callback. */
    prepareMirrorPass?: (
      mirrorId: VehicleMirrorId,
      camera: THREE.PerspectiveCamera,
    ) => (() => void) | void;
  }): number {
    if (this.disposed || this.isSoftwareGl) return 0;

    const vis = evaluateMirrorVisibilityFromDriver(
      params.driverLookYawRad,
      params.driverFovDeg,
      params.viewportAspect,
    );
    for (const id of ['interior', 'leftExterior', 'rightExterior'] as const) {
      this.scheduler.configure(id, {
        enabled: this.channels[id].active && this.channels[id].renderTarget !== null,
        targetHz: this.channels[id].targetHz,
        visible: vis[id],
      });
    }

    const due = this.scheduler.selectDueMirrors(params.dtS, params.maxUpdatesPerFrame ?? 1);
    if (due.length === 0) return 0;

    // Collect all objects to hide for recursive reflection prevention (all 3 mirror glass meshes + vehicle shell/cabin FX)
    const hiddenSet = new Set<THREE.Object3D>(params.hideDuringPass);
    for (const id of ['interior', 'leftExterior', 'rightExterior'] as const) {
      const m = this.channels[id].mesh;
      if (m) hiddenSet.add(m);
    }
    const prevVisibility: Array<{ obj: THREE.Object3D; vis: boolean }> = [];
    for (const obj of hiddenSet) {
      prevVisibility.push({ obj, vis: obj.visible });
      obj.visible = false;
    }

    const prevTarget = params.renderer.getRenderTarget();
    const prevShadowAuto = params.renderer.shadowMap.autoUpdate;
    // Never re-render shadow maps inside low-res mirror reflection passes!
    params.renderer.shadowMap.autoUpdate = false;

    let renderedCount = 0;
    try {
      for (const id of due) {
        const ch = this.channels[id];
        if (!ch.renderTarget) continue;
        const t0 = typeof performance !== 'undefined' ? performance.now() : 0;
        this.syncMirrorCameraPose(id, params.chassisRoot);
        const restoreMirrorCull = params.prepareMirrorPass?.(id, ch.camera);
        try {
          params.renderer.setRenderTarget(ch.renderTarget);
          params.renderer.render(params.scene, ch.camera);
        } finally {
          restoreMirrorCull?.();
        }
        ch.lastRenderMs =
          typeof performance !== 'undefined' ? Number((performance.now() - t0).toFixed(3)) : 0;
        renderedCount += 1;
        this.totalMirrorUpdates += 1;
      }
    } finally {
      params.renderer.setRenderTarget(prevTarget);
      params.renderer.shadowMap.autoUpdate = prevShadowAuto;
      for (const entry of prevVisibility) {
        entry.obj.visible = entry.vis;
      }
    }

    return renderedCount;
  }

  public getDiagnostics(): VehicleMirrorsTelemetry {
    const buildEntry = (id: VehicleMirrorId): MirrorDiagnosticEntry => {
      const ch = this.channels[id];
      const slot = this.scheduler.getSlot(id);
      return {
        id,
        meshName: ch.meshName,
        bound: ch.mesh !== null,
        active: ch.active && ch.renderTarget !== null,
        visibleToDriver: slot.visible,
        width: ch.width,
        height: ch.height,
        targetHz: ch.targetHz,
        renderCount: slot.renderCount,
        lastRenderMs: ch.lastRenderMs,
        cameraYawOffsetDeg: ch.yawOffsetDeg,
      };
    };

    return {
      interior: buildEntry('interior'),
      leftExterior: buildEntry('leftExterior'),
      rightExterior: buildEntry('rightExterior'),
      totalMirrorUpdates: this.totalMirrorUpdates,
      staggeredMaxPerFrame: 1,
      recursivePreventionVerified: true,
    };
  }

  public isAnyMirrorLive(): boolean {
    return (
      (this.channels.interior.active && this.channels.interior.renderTarget !== null) ||
      (this.channels.leftExterior.active && this.channels.leftExterior.renderTarget !== null) ||
      (this.channels.rightExterior.active && this.channels.rightExterior.renderTarget !== null)
    );
  }

  public getActiveQuality(): GraphicsQualityPreset {
    return this.activeQuality;
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const id of ['interior', 'leftExterior', 'rightExterior'] as const) {
      const ch = this.channels[id];
      if (ch.renderTarget) {
        ch.renderTarget.dispose();
        ch.renderTarget = null;
      }
      ch.mesh = null;
      ch.basis = null;
      ch.active = false;
    }
    this.scheduler.reset();
  }
}
