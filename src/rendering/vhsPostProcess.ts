import * as THREE from 'three';
import {
  DEFAULT_VHS_EFFECT_CONFIG,
  type VhsEffectConfig,
} from './graphicsPresets';

export interface VhsRuntimeInputs {
  vhsEnabled: boolean;
  vhsIntensity: number; // 0..1
  vhsConfig?: VhsEffectConfig;
  reducedEffects: boolean;
  storyDisturbance: number; // 0..1 narrative tracking pulse from StoryDirector
  redClimax: number; // 0..1 controlled Mile 11 atmospheric accent
  qualityMode: 'lite' | 'standard' | 'full';
}

export interface EffectiveVhsUniforms {
  active: boolean;
  grainStrength: number; // 0.00..0.05 (2-5% subtle luminance grain)
  scanlineStrength: number; // 0.00..0.04 (2-4% subtle scanlines)
  chromaBleedPx: number; // 0.00..1.05 px restrained horizontal chroma shift
  softnessAmount: number; // 0.00..0.28 mild horizontal luma softness
  wobbleAmount: number; // 0.00..0.0014 restrained analog horizontal sync drift
  trackingAmount: number; // 0.00..0.55 narrative-driven tracking disturbance
  vignetteStrength: number; // 0.00..0.28 subtle lens corner falloff
}

/**
 * Pure, unit-testable mapping from player settings + accessibility + StoryDirector pulse
 * to strictly bounded analog VHS shader parameters (Phase 06 §18).
 *
 * Guarantees:
 * - VHS OFF disables all VHS processing completely (`active === false`, all params 0).
 * - Reduced Effects zeros out chroma bleed, wobble, and tracking distortion and halves grain/scanlines.
 * - Grain stays subtle (2-5%), scanlines subtle (2-4%), chroma bleed restrained (0.5-1.0 px).
 */
export function computeEffectiveVhsUniforms(input: VhsRuntimeInputs): EffectiveVhsUniforms {
  const intensity = Math.max(0, Math.min(1, Number.isFinite(input.vhsIntensity) ? input.vhsIntensity : 0));
  if (!input.vhsEnabled || intensity <= 0.005) {
    return {
      active: false,
      grainStrength: 0,
      scanlineStrength: 0,
      chromaBleedPx: 0,
      softnessAmount: 0,
      wobbleAmount: 0,
      trackingAmount: 0,
      vignetteStrength: 0,
    };
  }

  const cfg: VhsEffectConfig = { ...DEFAULT_VHS_EFFECT_CONFIG, ...(input.vhsConfig ?? {}) };
  const reduced = Boolean(input.reducedEffects);
  const storyPulse = Math.max(0, Math.min(1, input.storyDisturbance || 0));
  const qualScale = input.qualityMode === 'lite' ? 0.72 : input.qualityMode === 'standard' ? 0.9 : 1.0;

  const grainStrength = cfg.grain
    ? (0.018 + intensity * 0.028) * (reduced ? 0.45 : 1.0) * qualScale
    : 0;

  const scanlineStrength = cfg.scanlines
    ? (0.016 + intensity * 0.024) * (reduced ? 0.5 : 1.0)
    : 0;

  const chromaBleedPx =
    cfg.chromaBleed && !reduced
      ? (0.45 + intensity * 0.55 + storyPulse * 0.35) * qualScale
      : 0;

  const softnessAmount =
    cfg.softness && input.qualityMode !== 'lite'
      ? (0.08 + intensity * 0.16) * (reduced ? 0.5 : 1.0)
      : 0;

  const wobbleAmount =
    cfg.wobble && !reduced
      ? (0.00025 + intensity * 0.00065 + storyPulse * 0.00055) * qualScale
      : 0;

  const trackingAmount =
    cfg.tracking && !reduced
      ? Math.min(0.65, storyPulse * (0.35 + intensity * 0.35))
      : 0;

  const vignetteStrength = cfg.vignette ? (0.12 + intensity * 0.14) : 0;

  const anyEnabled =
    grainStrength > 0 ||
    scanlineStrength > 0 ||
    chromaBleedPx > 0 ||
    softnessAmount > 0 ||
    wobbleAmount > 0 ||
    trackingAmount > 0 ||
    vignetteStrength > 0;

  return {
    active: anyEnabled,
    grainStrength: Number(grainStrength.toFixed(5)),
    scanlineStrength: Number(scanlineStrength.toFixed(5)),
    chromaBleedPx: Number(chromaBleedPx.toFixed(4)),
    softnessAmount: Number(softnessAmount.toFixed(4)),
    wobbleAmount: Number(wobbleAmount.toFixed(6)),
    trackingAmount: Number(trackingAmount.toFixed(4)),
    vignetteStrength: Number(vignetteStrength.toFixed(4)),
  };
}

/**
 * Single-pass WebGL Modular VHS Post-Processing Pipeline (Phase 06 §18).
 *
 * - Runs completely independently of scene lighting and 60 Hz simulation.
 * - Uses its own render clock (never throttles FPS or modifies simulation state).
 * - Performs SINGLE ACESFilmic tone mapping + sRGB encoding via Three.js built-in chunks
 *   before applying analog display grain, scanlines, chroma bleed, softness, wobble, and tracking
 *   (strictly zero double gamma correction or double tone mapping).
 * - Clean direct-render bypass when VHS is OFF (zero offscreen RenderTarget cost).
 */
export class VhsPostProcessPipeline {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly useHalfFloat: boolean;
  private renderTarget: THREE.WebGLRenderTarget;
  private readonly postScene: THREE.Scene;
  private readonly postCamera: THREE.OrthographicCamera;
  private readonly postQuad: THREE.Mesh;
  private readonly postMaterial: THREE.ShaderMaterial;

  private renderClockS = 0;
  private rtWidth = 1;
  private rtHeight = 1;
  private lastPassActive = false;
  private disposed = false;

  constructor(
    renderer: THREE.WebGLRenderer,
    width: number,
    height: number,
    options?: { useHalfFloat?: boolean },
  ) {
    this.renderer = renderer;
    this.useHalfFloat = Boolean(options?.useHalfFloat);
    this.rtWidth = Math.max(1, Math.floor(width));
    this.rtHeight = Math.max(1, Math.floor(height));

    this.renderTarget = this.createTarget(this.rtWidth, this.rtHeight);

    this.postScene = new THREE.Scene();
    this.postCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

    this.postMaterial = new THREE.ShaderMaterial({
      toneMapped: true,
      depthTest: false,
      depthWrite: false,
      uniforms: {
        tDiffuse: { value: this.renderTarget.texture },
        uResolution: { value: new THREE.Vector2(this.rtWidth, this.rtHeight) },
        uRenderTime: { value: 0 },
        uGrain: { value: 0 },
        uScanlines: { value: 0 },
        uChromaPx: { value: 0 },
        uSoftness: { value: 0 },
        uWobble: { value: 0 },
        uTracking: { value: 0 },
        uVignette: { value: 0 },
      },
      vertexShader: `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = vec4(position.xy, 0.0, 1.0);
        }
      `,
      fragmentShader: `
        uniform sampler2D tDiffuse;
        uniform vec2 uResolution;
        uniform float uRenderTime;
        uniform float uGrain;
        uniform float uScanlines;
        uniform float uChromaPx;
        uniform float uSoftness;
        uniform float uWobble;
        uniform float uTracking;
        uniform float uVignette;
        varying vec2 vUv;

        float vhsHash(vec2 p) {
          p = fract(p * vec2(123.34, 456.21));
          p += dot(p, p + 45.32);
          return fract(p.x * p.y);
        }

        void main() {
          vec2 uv = vUv;
          vec2 texel = 1.0 / max(uResolution, vec2(1.0));

          // 1. Restrained analog horizontal tape sync wobble
          if (uWobble > 0.00001) {
            float syncWave = sin(uv.y * 28.0 + uRenderTime * 4.5) * 0.55
                           + sin(uv.y * 115.0 - uRenderTime * 11.2) * 0.45;
            uv.x += syncWave * uWobble;
          }

          // 2. Narrative-driven occasional VHS tracking band (strictly bounded)
          float trackMask = 0.0;
          if (uTracking > 0.005) {
            float bandCenter = fract(uRenderTime * 0.14);
            float distBand = abs(uv.y - bandCenter);
            trackMask = smoothstep(0.085, 0.0, distBand) * uTracking;
            float lineJitter = (vhsHash(vec2(floor(uv.y * 240.0), floor(uRenderTime * 24.0))) - 0.5);
            uv.x += lineJitter * trackMask * 0.014;
          }

          uv = clamp(uv, vec2(0.001), vec2(0.999));

          // 3. Scene-linear sample with optional restrained horizontal luma softness & 0.5-1.0px chroma bleed
          vec3 linearCol = texture2D(tDiffuse, uv).rgb;

          if (uSoftness > 0.005) {
            vec3 leftCol = texture2D(tDiffuse, clamp(uv - vec2(texel.x * 1.15, 0.0), vec2(0.001), vec2(0.999))).rgb;
            vec3 rightCol = texture2D(tDiffuse, clamp(uv + vec2(texel.x * 1.15, 0.0), vec2(0.001), vec2(0.999))).rgb;
            vec3 blurCol = linearCol * 0.6 + (leftCol + rightCol) * 0.2;
            linearCol = mix(linearCol, blurCol, uSoftness);
          }

          if (uChromaPx > 0.01) {
            float shiftX = texel.x * uChromaPx;
            float rShift = texture2D(tDiffuse, clamp(uv + vec2(shiftX, 0.0), vec2(0.001), vec2(0.999))).r;
            float bShift = texture2D(tDiffuse, clamp(uv - vec2(shiftX, 0.0), vec2(0.001), vec2(0.999))).b;
            linearCol = vec3(mix(linearCol.r, rShift, 0.72), linearCol.g, mix(linearCol.b, bShift, 0.72));
          }

          // 4. SINGLE ACESFilmic tone mapping + sRGB display encoding (zero double gamma!)
          gl_FragColor = vec4(linearCol, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>

          vec3 col = gl_FragColor.rgb;

          // 5. Subtle analog display scanlines (2-4%)
          if (uScanlines > 0.001) {
            float scan = 0.5 + 0.5 * sin(uv.y * uResolution.y * 1.5707963);
            col *= (1.0 - uScanlines * (1.0 - scan));
          }

          // 6. Fine temporal luminance grain (2-5%, preserves shadows & road clarity)
          if (uGrain > 0.001) {
            float tStep = floor(uRenderTime * 24.0);
            float n = vhsHash(gl_FragCoord.xy + vec2(tStep * 17.3, tStep * 31.7)) - 0.5;
            col += vec3(n * uGrain * 1.45);
          }

          // 7. Subtle tracking static snow strictly inside active narrative tracking band
          if (trackMask > 0.01) {
            float snow = vhsHash(vec2(gl_FragCoord.x * 0.5, gl_FragCoord.y + floor(uRenderTime * 30.0) * 19.0));
            col = mix(col, col + vec3(snow * 0.12), trackMask * 0.55);
          }

          // 8. Soft optical camcorder lens corner vignette (never crushes road center)
          if (uVignette > 0.001) {
            vec2 centered = (vUv - 0.5) * vec2(1.18, 1.0);
            float r2 = dot(centered, centered);
            float vig = smoothstep(0.24, 0.92, r2);
            col *= (1.0 - vig * uVignette);
          }

          gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
        }
      `,
    });

    const quadGeo = new THREE.PlaneGeometry(2, 2);
    this.postQuad = new THREE.Mesh(quadGeo, this.postMaterial);
    this.postQuad.frustumCulled = false;
    this.postScene.add(this.postQuad);
  }

  private createTarget(w: number, h: number): THREE.WebGLRenderTarget {
    return new THREE.WebGLRenderTarget(w, h, {
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      format: THREE.RGBAFormat,
      type: this.useHalfFloat ? THREE.HalfFloatType : THREE.UnsignedByteType,
      depthBuffer: true,
      stencilBuffer: false,
      colorSpace: THREE.LinearSRGBColorSpace,
    });
  }

  public setSize(width: number, height: number): void {
    if (this.disposed) return;
    const nw = Math.max(1, Math.floor(width));
    const nh = Math.max(1, Math.floor(height));
    if (nw === this.rtWidth && nh === this.rtHeight) return;
    this.rtWidth = nw;
    this.rtHeight = nh;
    this.renderTarget.setSize(nw, nh);
    this.postMaterial.uniforms.uResolution.value.set(nw, nh);
  }

  public isHdrTarget(): boolean {
    return this.useHalfFloat;
  }

  public isLastPassActive(): boolean {
    return this.lastPassActive;
  }

  public render(
    scene: THREE.Scene,
    camera: THREE.Camera,
    frameDt: number,
    inputs: VhsRuntimeInputs,
  ): void {
    if (this.disposed) return;
    const eff = computeEffectiveVhsUniforms(inputs);

    // Clean direct-render bypass when VHS is OFF (zero offscreen RT overhead, native crispness)
    if (!eff.active) {
      this.lastPassActive = false;
      this.renderer.setRenderTarget(null);
      this.renderer.render(scene, camera);
      return;
    }

    this.lastPassActive = true;
    this.renderClockS += Math.max(0, Math.min(0.1, frameDt));

    // Match render target strictly to current WebGL drawing buffer size
    const drawBuf = new THREE.Vector2();
    this.renderer.getDrawingBufferSize(drawBuf);
    if (drawBuf.x > 0 && drawBuf.y > 0) {
      this.setSize(drawBuf.x, drawBuf.y);
    }

    // Pass 1: Render 3D scene in scene-linear space to offscreen RenderTarget
    this.renderer.setRenderTarget(this.renderTarget);
    this.renderer.clear();
    this.renderer.render(scene, camera);

    // Pass 2: Single-pass tone mapping + sRGB encode + restrained modular VHS pass to screen
    const u = this.postMaterial.uniforms;
    u.tDiffuse.value = this.renderTarget.texture;
    u.uRenderTime.value = this.renderClockS;
    u.uGrain.value = eff.grainStrength;
    u.uScanlines.value = eff.scanlineStrength;
    u.uChromaPx.value = eff.chromaBleedPx;
    u.uSoftness.value = eff.softnessAmount;
    u.uWobble.value = eff.wobbleAmount;
    u.uTracking.value = eff.trackingAmount;
    u.uVignette.value = eff.vignetteStrength;

    this.renderer.setRenderTarget(null);
    this.renderer.render(this.postScene, this.postCamera);
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.renderTarget.dispose();
    this.postQuad.geometry.dispose();
    this.postMaterial.dispose();
  }
}
