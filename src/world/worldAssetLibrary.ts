import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { FenceWeatheringStyle, RoadSurfaceStyle } from './worldEnvironment';

/**
 * Shared procedural PBR texture & composite botanical geometry library for Phase 04.
 *
 * Ownership rule:
 * - Every geometry, texture, and material here is created ONCE and shared across all 93 chunks.
 * - Individual chunks MUST NEVER dispose shared assets from this library.
 * - Calling `library.dispose()` cleanly frees all shared GPU resources on engine shutdown.
 */
export class WorldAssetLibrary {
  private readonly textures: THREE.Texture[] = [];
  private readonly materials: THREE.Material[] = [];
  private readonly geometries: THREE.BufferGeometry[] = [];

  // Shared PBR Materials
  public readonly roadMaterials: Record<RoadSurfaceStyle, THREE.MeshStandardMaterial>;
  public readonly shoulderMaterial: THREE.MeshStandardMaterial;
  public readonly terrainMaterial: THREE.MeshStandardMaterial;
  public readonly barkDarkMaterial: THREE.MeshStandardMaterial;
  public readonly barkBirchMaterial: THREE.MeshStandardMaterial;
  public readonly barkCharredMaterial: THREE.MeshStandardMaterial;
  public readonly foliageConiferMaterial: THREE.MeshStandardMaterial;
  public readonly foliageBirchMaterial: THREE.MeshStandardMaterial;
  public readonly undergrowthMaterial: THREE.MeshStandardMaterial;
  public readonly rockMaterial: THREE.MeshStandardMaterial;
  public readonly farCanopyMaterial: THREE.MeshStandardMaterial;
  public readonly fenceMaterials: Record<FenceWeatheringStyle, THREE.MeshStandardMaterial>;
  public readonly fenceWireMaterial: THREE.MeshStandardMaterial;
  public readonly lakeWaterMaterial: THREE.MeshStandardMaterial;
  public readonly lakeWaterUniforms: {
    uTime: { value: number };
    uMoonDir: { value: THREE.Vector3 };
    uDetailLevel: { value: number };
  };
  public readonly envUniforms: {
    uTime: { value: number };
    uWindStrength: { value: number };
  };

  // Composite Multi-Part Botanical & Prop Geometries (pivoted at bottom-center y=0)
  public readonly pineTrunkGeo: THREE.BufferGeometry;
  public readonly pineFoliageGeo: THREE.BufferGeometry;
  public readonly spruceTrunkGeo: THREE.BufferGeometry;
  public readonly spruceFoliageGeo: THREE.BufferGeometry;
  public readonly birchTrunkGeo: THREE.BufferGeometry;
  public readonly birchFoliageGeo: THREE.BufferGeometry;
  public readonly snagTrunkGeo: THREE.BufferGeometry;

  // Mid-LOD Tree Geometries (lighter vertex count for 24-70m distance)
  public readonly midTreeTrunkGeo: THREE.BufferGeometry;
  public readonly midTreeFoliageGeo: THREE.BufferGeometry;

  // Far Canopy Ridge Cluster (organic scalloped crowns, zero square billboards)
  public readonly farCanopyClusterGeo: THREE.BufferGeometry;

  // Undergrowth, Rocks, Fallen Logs & Fence Components
  public readonly fernGeo: THREE.BufferGeometry;
  public readonly shrubGeo: THREE.BufferGeometry;
  public readonly rockGeo: THREE.BufferGeometry;
  public readonly fallenLogGeo: THREE.BufferGeometry;
  public readonly fencePostGeo: THREE.BufferGeometry;
  public readonly fenceRailGeo: THREE.BufferGeometry;
  public readonly fenceWireGeo: THREE.BufferGeometry;

  private readonly maxAnisotropy: number;

  constructor(renderer?: THREE.WebGLRenderer) {
    this.maxAnisotropy = renderer ? Math.min(8, renderer.capabilities.getMaxAnisotropy()) : 1;
    this.envUniforms = {
      uTime: { value: 0 },
      uWindStrength: { value: 0.35 },
    };

    // 1. Procedural PBR Textures & Materials (sRGB albedo + linear tangent normal + linear roughness)
    this.roadMaterials = {
      damp_asphalt: this.createRoadMaterial('damp_asphalt'),
      rough_patched: this.createRoadMaterial('rough_patched'),
      cracked_asphalt: this.createRoadMaterial('cracked_asphalt'),
      ash_asphalt: this.createRoadMaterial('ash_asphalt'),
    };

    const gravelTex = this.createGravelTexture();
    const gravelNormal = this.createNormalMapFromHeightTex(gravelTex.bump, 2.2);
    this.shoulderMaterial = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xffffff,
        map: gravelTex.color,
        normalMap: gravelNormal,
        normalScale: new THREE.Vector2(0.95, 0.95),
        bumpMap: gravelTex.bump,
        bumpScale: 0.05,
        roughness: 0.93,
        metalness: 0.02,
      }),
    );
    this.injectWorldMacroVariation(this.shoulderMaterial, 'terrain', 0.14, 0.08);

    const floorTex = this.createForestFloorTexture();
    const floorNormal = this.createNormalMapFromHeightTex(floorTex.bump, 2.5);
    this.terrainMaterial = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xffffff,
        vertexColors: true,
        map: floorTex.color,
        normalMap: floorNormal,
        normalScale: new THREE.Vector2(1.15, 1.15),
        roughness: 0.95,
        metalness: 0.0,
      }),
    );
    this.injectWorldMacroVariation(this.terrainMaterial, 'terrain', 0.22, 0.1);

    const barkTex = this.createBarkTexture(false);
    const barkNormal = this.createNormalMapFromHeightTex(barkTex.bump, 2.8);
    this.barkDarkMaterial = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xffffff,
        map: barkTex.color,
        normalMap: barkNormal,
        normalScale: new THREE.Vector2(1.25, 1.25),
        roughness: 0.93,
        metalness: 0.02,
      }),
    );

    const birchTex = this.createBarkTexture(true);
    const birchNormal = this.createNormalMapFromHeightTex(birchTex.bump, 1.9);
    this.barkBirchMaterial = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xffffff,
        map: birchTex.color,
        normalMap: birchNormal,
        normalScale: new THREE.Vector2(0.95, 0.95),
        roughness: 0.84,
        metalness: 0.02,
      }),
    );

    this.barkCharredMaterial = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x3b322d,
        map: barkTex.color,
        normalMap: barkNormal,
        normalScale: new THREE.Vector2(1.3, 1.3),
        roughness: 0.96,
        metalness: 0.03,
      }),
    );

    const needleTex = this.createFoliageTexture('conifer');
    this.foliageConiferMaterial = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xffffff,
        map: needleTex,
        roughness: 0.86,
        metalness: 0.01,
        side: THREE.DoubleSide,
      }),
    );
    this.injectFoliageWindSway(this.foliageConiferMaterial, 0.085, 0.95);

    const leafTex = this.createFoliageTexture('birch');
    this.foliageBirchMaterial = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xffffff,
        map: leafTex,
        roughness: 0.82,
        metalness: 0.01,
        side: THREE.DoubleSide,
      }),
    );
    this.injectFoliageWindSway(this.foliageBirchMaterial, 0.11, 1.15);

    this.undergrowthMaterial = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xffffff,
        map: needleTex,
        roughness: 0.88,
        metalness: 0.01,
        side: THREE.DoubleSide,
      }),
    );
    this.injectFoliageWindSway(this.undergrowthMaterial, 0.06, 1.55);

    const rockTex = this.createRockTexture();
    const rockNormal = this.createNormalMapFromHeightTex(rockTex.bump, 3.0);
    this.rockMaterial = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xffffff,
        map: rockTex.color,
        normalMap: rockNormal,
        normalScale: new THREE.Vector2(1.3, 1.3),
        roughness: 0.88,
        metalness: 0.04,
      }),
    );

    this.farCanopyMaterial = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xffffff,
        roughness: 0.94,
        metalness: 0.0,
      }),
    );

    const fenceWoodTex = this.createWeatheredWoodTexture();
    const fenceWoodNormal = this.createNormalMapFromHeightTex(fenceWoodTex.bump, 2.2);
    this.fenceMaterials = {
      weathered_timber: this.trackMat(
        new THREE.MeshStandardMaterial({
          color: 0xb6a895,
          map: fenceWoodTex.color,
          normalMap: fenceWoodNormal,
          normalScale: new THREE.Vector2(1.05, 1.05),
          roughness: 0.9,
          metalness: 0.03,
        }),
      ),
      mossy_post_rail: this.trackMat(
        new THREE.MeshStandardMaterial({
          color: 0x909a84,
          map: fenceWoodTex.color,
          normalMap: fenceWoodNormal,
          normalScale: new THREE.Vector2(1.1, 1.1),
          roughness: 0.92,
          metalness: 0.03,
        }),
      ),
      charred_post: this.trackMat(
        new THREE.MeshStandardMaterial({
          color: 0x564942,
          map: fenceWoodTex.color,
          normalMap: fenceWoodNormal,
          normalScale: new THREE.Vector2(1.2, 1.2),
          roughness: 0.95,
          metalness: 0.04,
        }),
      ),
      lake_guardrail: this.trackMat(
        new THREE.MeshStandardMaterial({
          color: 0xb0bac2,
          map: fenceWoodTex.color,
          normalMap: fenceWoodNormal,
          normalScale: new THREE.Vector2(0.9, 0.9),
          roughness: 0.82,
          metalness: 0.08,
        }),
      ),
    };

    this.fenceWireMaterial = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x4b5258,
        roughness: 0.62,
        metalness: 0.65,
      }),
    );

    this.lakeWaterUniforms = {
      uTime: { value: 0 },
      uMoonDir: { value: new THREE.Vector3(-0.76, 0.28, -0.58).normalize() },
      uDetailLevel: { value: 2 },
    };
    this.lakeWaterMaterial = this.createMoonlitLakeMaterial();

    // 2. Composite Multi-Part Botanical & Prop Geometries
    const pine = this.buildTallPineGeometries();
    this.pineTrunkGeo = this.trackGeo(pine.trunk);
    this.pineFoliageGeo = this.trackGeo(pine.foliage);

    const spruce = this.buildSpruceGeometries();
    this.spruceTrunkGeo = this.trackGeo(spruce.trunk);
    this.spruceFoliageGeo = this.trackGeo(spruce.foliage);

    const birch = this.buildBirchGeometries();
    this.birchTrunkGeo = this.trackGeo(birch.trunk);
    this.birchFoliageGeo = this.trackGeo(birch.foliage);

    this.snagTrunkGeo = this.trackGeo(this.buildDeadSnagGeometry());

    const midTree = this.buildMidLodTreeGeometries();
    this.midTreeTrunkGeo = this.trackGeo(midTree.trunk);
    this.midTreeFoliageGeo = this.trackGeo(midTree.foliage);

    this.farCanopyClusterGeo = this.trackGeo(this.buildFarCanopyClusterGeometry());
    this.fernGeo = this.trackGeo(this.buildFernRosetteGeometry());
    this.shrubGeo = this.trackGeo(this.buildShrubClusterGeometry());
    this.rockGeo = this.trackGeo(this.buildBoulderGeometry());
    this.fallenLogGeo = this.trackGeo(this.buildFallenLogGeometry());
    this.fencePostGeo = this.trackGeo(this.buildFencePostGeometry());
    this.fenceRailGeo = this.trackGeo(this.buildFenceRailGeometry());
    this.fenceWireGeo = this.trackGeo(this.buildFenceWireGeometry());
  }

  private trackTex<T extends THREE.Texture>(t: T): T {
    this.textures.push(t);
    return t;
  }

  private trackMat<T extends THREE.Material>(m: T): T {
    this.materials.push(m);
    return m;
  }

  private trackGeo<T extends THREE.BufferGeometry>(g: T): T {
    this.geometries.push(g);
    return g;
  }

  private makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] | null {
    if (typeof document === 'undefined') return null;
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d');
    if (!ctx) return null;
    return [c, ctx];
  }

  private finalizeTex(
    canvas: HTMLCanvasElement,
    isColor: boolean,
    repeatX = 1,
    repeatY = 1,
  ): THREE.CanvasTexture {
    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(repeatX, repeatY);
    tex.anisotropy = this.maxAnisotropy;
    tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    tex.needsUpdate = true;
    return this.trackTex(tex);
  }

  /**
   * Synthesizes a linear tangent-space Normal Map (NoColorSpace) from a grayscale height CanvasTexture
   * via wrap-seamless Sobel filtering so bark, asphalt, soil, rock, and wood catch oblique headlight relief.
   */
  private createNormalMapFromHeightTex(
    heightTex: THREE.Texture | null,
    strength = 2.4,
  ): THREE.CanvasTexture | null {
    if (!heightTex || typeof document === 'undefined') return null;
    const srcCanvas = heightTex.image as HTMLCanvasElement | undefined;
    if (!srcCanvas || typeof srcCanvas.getContext !== 'function') return null;
    const w = srcCanvas.width;
    const h = srcCanvas.height;
    const srcCtx = srcCanvas.getContext('2d');
    if (!srcCtx) return null;
    const srcData = srcCtx.getImageData(0, 0, w, h).data;

    const dst = document.createElement('canvas');
    dst.width = w;
    dst.height = h;
    const dstCtx = dst.getContext('2d');
    if (!dstCtx) return null;
    const outImg = dstCtx.createImageData(w, h);
    const out = outImg.data;

    const sample = (x: number, y: number): number => {
      const wx = ((x % w) + w) % w;
      const wy = ((y % h) + h) % h;
      return srcData[(wy * w + wx) * 4] / 255;
    };

    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const tl = sample(x - 1, y - 1);
        const t = sample(x, y - 1);
        const tr = sample(x + 1, y - 1);
        const l = sample(x - 1, y);
        const r = sample(x + 1, y);
        const bl = sample(x - 1, y + 1);
        const b = sample(x, y + 1);
        const br = sample(x + 1, y + 1);

        const dx = (tr + 2 * r + br - (tl + 2 * l + bl)) * strength;
        const dy = (bl + 2 * b + br - (tl + 2 * t + tr)) * strength;
        const dz = 1.0;
        const invLen = 1 / Math.hypot(dx, dy, dz);

        const idx = (y * w + x) * 4;
        out[idx] = Math.round((-dx * invLen * 0.5 + 0.5) * 255);
        out[idx + 1] = Math.round((-dy * invLen * 0.5 + 0.5) * 255);
        out[idx + 2] = Math.round((dz * invLen * 0.5 + 0.5) * 255);
        out[idx + 3] = 255;
      }
    }

    dstCtx.putImageData(outImg, 0, 0);
    return this.finalizeTex(dst, false, heightTex.repeat.x, heightTex.repeat.y);
  }

  /**
   * Injects world-space low-frequency anti-tiling macro variation (moisture puddles on asphalt,
   * mossy humus breakup on forest floor) without increasing draw calls or geometry count (§10-§12).
   */
  private injectWorldMacroVariation(
    mat: THREE.MeshStandardMaterial,
    mode: 'road' | 'terrain',
    albedoVar = 0.16,
    puddleStrength = 0.35,
  ): void {
    mat.customProgramCacheKey = () => `p06_world_macro_${mode}_${albedoVar.toFixed(2)}_${puddleStrength.toFixed(2)}`;
    mat.onBeforeCompile = (shader) => {
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
          varying vec3 vMacroWorldPos;`,
        )
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
          vMacroWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;`,
        );

      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
          varying vec3 vMacroWorldPos;
          float p06MacroNoise(vec2 p) {
            float n = sin(p.x * 0.11 + cos(p.y * 0.09)) * 0.5 + 0.5;
            float n2 = sin(p.x * 0.27 - p.y * 0.23 + 1.7) * 0.5 + 0.5;
            float n3 = cos(p.x * 0.055 + p.y * 0.068 - 0.8) * 0.5 + 0.5;
            return n * 0.48 + n2 * 0.32 + n3 * 0.20;
          }`,
        )
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
          float macroN = p06MacroNoise(vMacroWorldPos.xz);
          float macroMod = mix(${(1 - albedoVar).toFixed(3)}, ${(1 + albedoVar * 0.7).toFixed(3)}, macroN);
          diffuseColor.rgb *= macroMod;
          ${
            mode === 'road'
              ? `float puddleMask = smoothstep(0.58, 0.82, macroN);
                 diffuseColor.rgb *= mix(1.0, 0.72, puddleMask * ${puddleStrength.toFixed(3)});`
              : `float leafPatch = smoothstep(0.62, 0.86, p06MacroNoise(vMacroWorldPos.xz * 1.45 + vec2(17.0, -9.0)));
                 diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(1.12, 0.96, 0.78), leafPatch * 0.35);`
          }`,
        )
        .replace(
          '#include <roughnessmap_fragment>',
          `#include <roughnessmap_fragment>
          ${
            mode === 'road'
              ? `float macroWet = smoothstep(0.54, 0.80, p06MacroNoise(vMacroWorldPos.xz));
                 roughnessFactor = clamp(mix(roughnessFactor, 0.18, macroWet * ${puddleStrength.toFixed(3)}), 0.14, 0.98);`
              : `float macroDamp = p06MacroNoise(vMacroWorldPos.xz * 0.8);
                 roughnessFactor = clamp(roughnessFactor - macroDamp * ${puddleStrength.toFixed(3)}, 0.72, 0.99);`
          }`,
        );
    };
  }

  /**
   * Injects subtle, coherent nocturnal wind sway into conifer boughs, birch crowns, and forest ferns (§14).
   */
  private injectFoliageWindSway(
    mat: THREE.MeshStandardMaterial,
    amplitude = 0.08,
    speed = 1.0,
  ): void {
    mat.customProgramCacheKey = () => `p06_foliage_sway_${amplitude.toFixed(3)}_${speed.toFixed(2)}`;
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uEnvTime = this.envUniforms.uTime;
      shader.uniforms.uWindStrength = this.envUniforms.uWindStrength;
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
          uniform float uEnvTime;
          uniform float uWindStrength;`,
        )
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
          float swayH = clamp(position.y * 0.16, 0.0, 1.4);
          #ifdef USE_INSTANCING
            vec3 instOrigin = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]);
            float swayPhase = instOrigin.x * 0.27 + instOrigin.z * 0.31;
          #else
            float swayPhase = position.x * 0.4 + position.z * 0.4;
          #endif
          float gust = sin(uEnvTime * ${speed.toFixed(2)} + swayPhase) * 0.65 + sin(uEnvTime * ${(speed * 1.9).toFixed(2)} + swayPhase * 1.7) * 0.35;
          transformed.x += gust * swayH * ${amplitude.toFixed(4)} * (0.45 + uWindStrength);
          transformed.z += cos(uEnvTime * ${(speed * 0.85).toFixed(2)} + swayPhase) * swayH * ${(amplitude * 0.55).toFixed(4)} * (0.45 + uWindStrength);`,
        );
    };
  }

  private createRoadMaterial(style: RoadSurfaceStyle): THREE.MeshStandardMaterial {
    const pair = this.makeCanvas(512, 512);
    const bumpPair = this.makeCanvas(256, 256);

    if (!pair || !bumpPair) {
      return this.trackMat(
        new THREE.MeshStandardMaterial({
          color: style === 'ash_asphalt' ? 0x26201f : 0x2d3238,
          roughness: style === 'damp_asphalt' ? 0.56 : 0.78,
          metalness: 0.08,
        }),
      );
    }

    const [c, ctx] = pair;
    const [bc, bctx] = bumpPair;

    // Base aged forest highway asphalt
    const baseHex =
      style === 'ash_asphalt'
        ? '#262120'
        : style === 'rough_patched'
          ? '#303236'
          : style === 'cracked_asphalt'
            ? '#2a2d32'
            : '#282d33';
    ctx.fillStyle = baseHex;
    ctx.fillRect(0, 0, 512, 512);

    bctx.fillStyle = '#808080';
    bctx.fillRect(0, 0, 256, 256);

    // Subtle darker polished tire tracks in left and right lanes
    for (const laneX of [135, 200, 312, 377]) {
      const grad = ctx.createLinearGradient(laneX - 24, 0, laneX + 24, 0);
      grad.addColorStop(0, 'rgba(0,0,0,0)');
      grad.addColorStop(0.5, style === 'damp_asphalt' ? 'rgba(10,14,18,0.28)' : 'rgba(12,12,14,0.18)');
      grad.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = grad;
      ctx.fillRect(laneX - 24, 0, 48, 512);
    }

    // Fine aggregate mineral grain (deterministic pseudo-random)
    let rng = style === 'rough_patched' ? 9123 : style === 'ash_asphalt' ? 4411 : 1777;
    const next = () => {
      rng = (Math.imul(rng, 1664525) + 1013904223) >>> 0;
      return rng / 0xffffffff;
    };

    for (let i = 0; i < 12000; i++) {
      const x = next() * 512;
      const y = next() * 512;
      const v = 30 + Math.floor(next() * 34);
      const a = 0.25 + next() * 0.35;
      ctx.fillStyle = `rgba(${v},${v + 1},${v + 3},${a})`;
      ctx.fillRect(x, y, 2, 2);

      if (i < 4200) {
        const bv = 95 + Math.floor(next() * 65);
        bctx.fillStyle = `rgb(${bv},${bv},${bv})`;
        bctx.fillRect(x * 0.5, y * 0.5, 1.5, 1.5);
      }
    }

    // Repaired tar patches on rough_patched (Mile 2) & cracked_asphalt
    if (style === 'rough_patched' || style === 'cracked_asphalt') {
      const patchCount = style === 'rough_patched' ? 7 : 3;
      for (let p = 0; p < patchCount; p++) {
        const px = 42 + next() * 340;
        const py = next() * 440;
        const pw = 44 + next() * 92;
        const ph = 34 + next() * 76;
        ctx.fillStyle = 'rgba(20,22,25,0.55)';
        ctx.fillRect(px, py, pw, ph);
        ctx.strokeStyle = 'rgba(12,13,15,0.85)';
        ctx.lineWidth = 3;
        ctx.strokeRect(px, py, pw, ph);

        bctx.fillStyle = '#9c9c9c';
        bctx.fillRect(px * 0.5, py * 0.5, pw * 0.5, ph * 0.5);
        bctx.strokeStyle = '#383838';
        bctx.lineWidth = 2;
        bctx.strokeRect(px * 0.5, py * 0.5, pw * 0.5, ph * 0.5);
      }
    }

    // Organic frost-heave cracks
    const crackCount = style === 'rough_patched' ? 18 : style === 'cracked_asphalt' ? 14 : 6;
    ctx.strokeStyle = 'rgba(12,13,16,0.75)';
    bctx.strokeStyle = '#2c2c2c';
    for (let k = 0; k < crackCount; k++) {
      let cx = 24 + next() * 464;
      let cy = next() * 512;
      ctx.lineWidth = style === 'rough_patched' ? 2.2 : 1.5;
      bctx.lineWidth = 1.5;
      ctx.beginPath();
      bctx.beginPath();
      ctx.moveTo(cx, cy);
      bctx.moveTo(cx * 0.5, cy * 0.5);
      for (let seg = 0; seg < 7; seg++) {
        cx += (next() - 0.5) * 42;
        cy += (next() - 0.3) * 34;
        ctx.lineTo(cx, cy);
        bctx.lineTo(cx * 0.5, cy * 0.5);
      }
      ctx.stroke();
      bctx.stroke();
    }

    // Ash / soot streaks for Mile 8 & Mile 11
    if (style === 'ash_asphalt') {
      for (let i = 0; i < 160; i++) {
        ctx.fillStyle = `rgba(92,82,76,${0.06 + next() * 0.1})`;
        ctx.fillRect(next() * 512, next() * 512, 18 + next() * 48, 3 + next() * 6);
      }
    }

    // Encroaching mossy dirt edges near the shoulders
    for (const edgeX of [0, 488]) {
      const grad = ctx.createLinearGradient(edgeX, 0, edgeX === 0 ? 34 : 478, 0);
      grad.addColorStop(0, style === 'ash_asphalt' ? 'rgba(42,32,26,0.75)' : 'rgba(34,44,30,0.72)');
      grad.addColorStop(1, 'rgba(34,44,30,0)');
      ctx.fillStyle = grad;
      ctx.fillRect(edgeX === 0 ? 0 : 478, 0, 34, 512);
    }

    // Road markings: weathered white edge lines + faded amber double-dashed centerline
    const lineAlpha =
      style === 'ash_asphalt' ? 0.22 : style === 'rough_patched' ? 0.44 : style === 'cracked_asphalt' ? 0.52 : 0.78;
    ctx.fillStyle = `rgba(218,214,202,${lineAlpha * 0.85})`;
    ctx.fillRect(28, 0, 7, 512);
    ctx.fillRect(477, 0, 7, 512);

    ctx.fillStyle = `rgba(212,164,62,${lineAlpha})`;
    for (let y = 14; y < 512; y += 92) {
      ctx.fillRect(249, y, 5, 56);
      ctx.fillRect(258, y, 5, 56);
    }

    // Wear chips over paint so markings feel genuinely aged
    for (let i = 0; i < 420; i++) {
      ctx.fillStyle = baseHex;
      ctx.fillRect(246 + next() * 20, next() * 512, 3 + next() * 5, 3 + next() * 7);
    }

    const colorMap = this.finalizeTex(c, true, 1, 1);
    const bumpMap = this.finalizeTex(bc, false, 1, 1);
    const normalMap = this.createNormalMapFromHeightTex(bumpMap, style === 'rough_patched' ? 2.6 : 1.9);

    const mat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xffffff,
        map: colorMap,
        normalMap,
        normalScale: new THREE.Vector2(
          style === 'rough_patched' ? 1.15 : 0.85,
          style === 'rough_patched' ? 1.15 : 0.85,
        ),
        roughness: style === 'damp_asphalt' ? 0.56 : style === 'ash_asphalt' ? 0.86 : 0.74,
        metalness: style === 'damp_asphalt' ? 0.08 : 0.03,
      }),
    );
    const puddleAmt =
      style === 'damp_asphalt' ? 0.62 : style === 'cracked_asphalt' ? 0.38 : style === 'rough_patched' ? 0.28 : 0.14;
    this.injectWorldMacroVariation(mat, 'road', 0.15, puddleAmt);
    return mat;
  }

  private createGravelTexture(): { color: THREE.Texture | null; bump: THREE.Texture | null } {
    const pair = this.makeCanvas(256, 256);
    const bumpPair = this.makeCanvas(256, 256);
    if (!pair || !bumpPair) return { color: null, bump: null };
    const [c, ctx] = pair;
    const [bc, bctx] = bumpPair;

    ctx.fillStyle = '#3c3831';
    ctx.fillRect(0, 0, 256, 256);
    bctx.fillStyle = '#787878';
    bctx.fillRect(0, 0, 256, 256);

    let rng = 6619;
    const next = () => {
      rng = (Math.imul(rng, 1664525) + 1013904223) >>> 0;
      return rng / 0xffffffff;
    };

    for (let i = 0; i < 4200; i++) {
      const x = next() * 256;
      const y = next() * 256;
      const r = 1 + next() * 3.2;
      const lum = 44 + Math.floor(next() * 52);
      ctx.fillStyle = `rgb(${lum + 6},${lum + 2},${lum - 5})`;
      ctx.fillRect(x, y, r, r);
      const bl = 75 + Math.floor(next() * 115);
      bctx.fillStyle = `rgb(${bl},${bl},${bl})`;
      bctx.fillRect(x, y, r, r);
    }

    return {
      color: this.finalizeTex(c, true, 1, 1),
      bump: this.finalizeTex(bc, false, 1, 1),
    };
  }

  private createForestFloorTexture(): { color: THREE.Texture | null; bump: THREE.Texture | null } {
    const pair = this.makeCanvas(512, 512);
    const bumpPair = this.makeCanvas(256, 256);
    if (!pair || !bumpPair) return { color: null, bump: null };
    const [c, ctx] = pair;
    const [bc, bctx] = bumpPair;

    // Deep damp woodland humus + moss + fallen pine needles + autumn leaf litter
    ctx.fillStyle = '#1f231b';
    ctx.fillRect(0, 0, 512, 512);
    bctx.fillStyle = '#7c7c7c';
    bctx.fillRect(0, 0, 256, 256);

    let rng = 3091;
    const next = () => {
      rng = (Math.imul(rng, 1664525) + 1013904223) >>> 0;
      return rng / 0xffffffff;
    };

    // Deep forest moss & damp soil patches
    for (let i = 0; i < 190; i++) {
      const x = next() * 512;
      const y = next() * 512;
      const rad = 14 + next() * 42;
      const grad = ctx.createRadialGradient(x, y, 2, x, y, rad);
      grad.addColorStop(0, i % 3 === 0 ? 'rgba(20,34,20,0.55)' : 'rgba(30,48,26,0.42)');
      grad.addColorStop(1, 'rgba(22,36,20,0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(x, y, rad, 0, Math.PI * 2);
      ctx.fill();
    }

    // Fallen autumn leaves & pine needles
    for (let i = 0; i < 6500; i++) {
      const x = next() * 512;
      const y = next() * 512;
      const pick = next();
      if (pick < 0.48) {
        // Dark pine needle litter
        ctx.fillStyle = `rgba(48,38,24,${0.42 + next() * 0.35})`;
        ctx.fillRect(x, y, 5, 1.5);
      } else if (pick < 0.72) {
        // Subtle muted autumn leaf speck (dark ochre / russet)
        ctx.fillStyle = `rgba(${72 + Math.floor(next() * 28)},${46 + Math.floor(next() * 18)},${24 + Math.floor(next() * 10)},0.52)`;
        ctx.fillRect(x, y, 3.5, 2.5);
      } else {
        // Dark humus clod
        ctx.fillStyle = 'rgba(15,14,12,0.6)';
        ctx.fillRect(x, y, 3, 3);
      }
      if (i < 2500) {
        const bv = 70 + Math.floor(next() * 110);
        bctx.fillStyle = `rgb(${bv},${bv},${bv})`;
        bctx.fillRect(x * 0.5, y * 0.5, 2.5, 2.5);
      }
    }

    return {
      color: this.finalizeTex(c, true, 1, 1),
      bump: this.finalizeTex(bc, false, 1, 1),
    };
  }

  private createBarkTexture(isBirch: boolean): { color: THREE.Texture | null; bump: THREE.Texture | null } {
    const pair = this.makeCanvas(256, 512);
    const bumpPair = this.makeCanvas(256, 256);
    if (!pair || !bumpPair) return { color: null, bump: null };
    const [c, ctx] = pair;
    const [bc, bctx] = bumpPair;

    let rng = isBirch ? 8112 : 4419;
    const next = () => {
      rng = (Math.imul(rng, 1664525) + 1013904223) >>> 0;
      return rng / 0xffffffff;
    };

    if (isBirch) {
      ctx.fillStyle = '#c9c4ba';
      ctx.fillRect(0, 0, 256, 512);
      bctx.fillStyle = '#909090';
      bctx.fillRect(0, 0, 256, 256);
      // Subtle papery shading bands
      for (let i = 0; i < 90; i++) {
        ctx.fillStyle = `rgba(145,138,128,${0.12 + next() * 0.18})`;
        ctx.fillRect(0, next() * 512, 256, 4 + next() * 18);
      }
      // Classic dark horizontal birch lenticels & bark scars
      for (let i = 0; i < 220; i++) {
        const x = next() * 256;
        const y = next() * 512;
        const w = 10 + next() * 44;
        const h = 1.5 + next() * 4;
        ctx.fillStyle = `rgba(38,34,30,${0.55 + next() * 0.4})`;
        ctx.fillRect(x, y, w, h);
        bctx.fillStyle = '#404040';
        bctx.fillRect(x, y * 0.5, w, h * 0.7);
      }
    } else {
      ctx.fillStyle = '#3d3026';
      ctx.fillRect(0, 0, 256, 512);
      bctx.fillStyle = '#707070';
      bctx.fillRect(0, 0, 256, 256);
      // Deep vertical furrowed pine/spruce bark plates
      for (let i = 0; i < 240; i++) {
        const x = next() * 256;
        const y = next() * 512;
        const w = 3 + next() * 9;
        const h = 40 + next() * 150;
        const dark = next() < 0.48;
        ctx.fillStyle = dark ? 'rgba(22,16,12,0.72)' : 'rgba(84,67,52,0.52)';
        ctx.fillRect(x, y, w, h);
        bctx.fillStyle = dark ? '#343434' : '#b8b8b8';
        bctx.fillRect(x, y * 0.5, w, h * 0.5);
      }
      // Subtle moss streaks near base
      for (let i = 0; i < 45; i++) {
        ctx.fillStyle = 'rgba(54,74,46,0.28)';
        ctx.fillRect(next() * 256, 320 + next() * 190, 8 + next() * 16, 22 + next() * 55);
      }
    }

    return {
      color: this.finalizeTex(c, true, 1, 2),
      bump: this.finalizeTex(bc, false, 1, 2),
    };
  }

  private createFoliageTexture(kind: 'conifer' | 'birch'): THREE.Texture | null {
    const pair = this.makeCanvas(256, 256);
    if (!pair) return null;
    const [c, ctx] = pair;

    ctx.fillStyle = kind === 'conifer' ? '#243a29' : '#3a4a32';
    ctx.fillRect(0, 0, 256, 256);

    let rng = kind === 'conifer' ? 5121 : 7331;
    const next = () => {
      rng = (Math.imul(rng, 1664525) + 1013904223) >>> 0;
      return rng / 0xffffffff;
    };

    if (kind === 'conifer') {
      // Layered radiating pine needle clusters
      for (let i = 0; i < 2600; i++) {
        const x = next() * 256;
        const y = next() * 256;
        const ang = next() * Math.PI * 2;
        const len = 5 + next() * 12;
        const g = 46 + Math.floor(next() * 44);
        ctx.strokeStyle = `rgba(${Math.floor(g * 0.55)},${g},${Math.floor(g * 0.62)},0.75)`;
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x + Math.cos(ang) * len, y + Math.sin(ang) * len);
        ctx.stroke();
      }
    } else {
      // Autumnal muted birch foliage dapple
      for (let i = 0; i < 1800; i++) {
        const x = next() * 256;
        const y = next() * 256;
        const r = 2 + next() * 5;
        const warm = next() < 0.35;
        ctx.fillStyle = warm
          ? `rgba(${98 + Math.floor(next() * 38)},${86 + Math.floor(next() * 30)},40,0.68)`
          : `rgba(${50 + Math.floor(next() * 28)},${74 + Math.floor(next() * 34)},46,0.72)`;
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    return this.finalizeTex(c, true, 1, 1);
  }

  private createRockTexture(): { color: THREE.Texture | null; bump: THREE.Texture | null } {
    const pair = this.makeCanvas(256, 256);
    const bumpPair = this.makeCanvas(256, 256);
    if (!pair || !bumpPair) return { color: null, bump: null };
    const [c, ctx] = pair;
    const [bc, bctx] = bumpPair;

    ctx.fillStyle = '#53585b';
    ctx.fillRect(0, 0, 256, 256);
    bctx.fillStyle = '#808080';
    bctx.fillRect(0, 0, 256, 256);

    let rng = 2917;
    const next = () => {
      rng = (Math.imul(rng, 1664525) + 1013904223) >>> 0;
      return rng / 0xffffffff;
    };

    for (let i = 0; i < 1600; i++) {
      const x = next() * 256;
      const y = next() * 256;
      const w = 3 + next() * 14;
      const h = 3 + next() * 10;
      const lum = 56 + Math.floor(next() * 58);
      ctx.fillStyle = `rgba(${lum},${lum + 2},${lum + 3},0.45)`;
      ctx.fillRect(x, y, w, h);
      const bl = 50 + Math.floor(next() * 155);
      bctx.fillStyle = `rgb(${bl},${bl},${bl})`;
      bctx.fillRect(x, y, w, h);
    }
    // Mossy lichen flecks
    for (let i = 0; i < 95; i++) {
      ctx.fillStyle = 'rgba(66,86,58,0.42)';
      ctx.beginPath();
      ctx.arc(next() * 256, next() * 256, 4 + next() * 10, 0, Math.PI * 2);
      ctx.fill();
    }

    return {
      color: this.finalizeTex(c, true, 1, 1),
      bump: this.finalizeTex(bc, false, 1, 1),
    };
  }

  private createWeatheredWoodTexture(): { color: THREE.Texture | null; bump: THREE.Texture | null } {
    const pair = this.makeCanvas(256, 256);
    const bumpPair = this.makeCanvas(256, 256);
    if (!pair || !bumpPair) return { color: null, bump: null };
    const [c, ctx] = pair;
    const [bc, bctx] = bumpPair;

    ctx.fillStyle = '#685b4c';
    ctx.fillRect(0, 0, 256, 256);
    bctx.fillStyle = '#808080';
    bctx.fillRect(0, 0, 256, 256);

    let rng = 5507;
    const next = () => {
      rng = (Math.imul(rng, 1664525) + 1013904223) >>> 0;
      return rng / 0xffffffff;
    };

    for (let i = 0; i < 240; i++) {
      const y = next() * 256;
      const h = 1.5 + next() * 4.5;
      const dark = next() < 0.5;
      ctx.fillStyle = dark ? 'rgba(34,29,24,0.48)' : 'rgba(138,125,108,0.34)';
      ctx.fillRect(0, y, 256, h);
      bctx.fillStyle = dark ? '#454545' : '#b4b4b4';
      bctx.fillRect(0, y, 256, h);
    }

    return {
      color: this.finalizeTex(c, true, 1, 1),
      bump: this.finalizeTex(bc, false, 1, 1),
    };
  }

  /**
   * Overhauled Mile 5 Moonlit Lake Water Material (Phase 06 §16):
   * - Multi-octave animated normal ripples (scalable via uDetailLevel for Low/Medium/High)
   * - Realistic deep nocturnal lake absorption + soft shoreline feathering
   * - Schlick Fresnel grazing night-sky & pine-silhouette reflection approximation
   * - Crisp, non-banded silver-blue moonlight specular shimmer path (no multi-pass world re-render).
   */
  private createMoonlitLakeMaterial(): THREE.MeshStandardMaterial {
    const mat = new THREE.MeshStandardMaterial({
      color: 0x07151f,
      emissive: 0x041018,
      emissiveIntensity: 0.32,
      roughness: 0.11,
      metalness: 0.32,
      transparent: true,
      opacity: 0.94,
    });

    mat.customProgramCacheKey = () => 'p06_moonlit_lake_v2';
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = this.lakeWaterUniforms.uTime;
      shader.uniforms.uMoonDir = this.lakeWaterUniforms.uMoonDir;
      shader.uniforms.uDetailLevel = this.lakeWaterUniforms.uDetailLevel;

      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
          uniform float uTime;
          varying vec3 vWaterWorldPos;
          varying vec2 vWaterUv;`,
        )
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
          vWaterUv = uv;
          vec4 wpInit = modelMatrix * vec4(transformed, 1.0);
          float w1 = sin(wpInit.x * 0.19 + wpInit.z * 0.13 + uTime * 0.85);
          float w2 = cos(wpInit.x * 0.31 - wpInit.z * 0.27 - uTime * 1.15);
          transformed.y += (w1 * 0.036 + w2 * 0.018);
          vWaterWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;`,
        );

      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
          uniform float uTime;
          uniform vec3 uMoonDir;
          uniform float uDetailLevel;
          varying vec3 vWaterWorldPos;
          varying vec2 vWaterUv;`,
        )
        .replace(
          '#include <emissivemap_fragment>',
          `#include <emissivemap_fragment>
          vec3 viewDirW = normalize(cameraPosition - vWaterWorldPos);
          vec2 p = vWaterWorldPos.xz;
          // Multi-octave organic capillary & swell normals (diagonal axes eliminate horizontal banding)
          float a1 = p.x * 0.55 + p.y * 0.42 + uTime * 0.92;
          float a2 = -p.x * 0.88 + p.y * 0.71 - uTime * 1.24;
          vec2 grad = vec2(cos(a1) * 0.55 - cos(a2) * 0.65, cos(a1) * 0.42 + cos(a2) * 0.52) * 0.048;
          if (uDetailLevel > 0.5) {
            float a3 = p.x * 1.95 - p.y * 1.48 + uTime * 1.75;
            float a4 = p.x * 1.32 + p.y * 2.25 - uTime * 1.52;
            grad += vec2(cos(a3) * 0.9 + cos(a4) * 0.6, -cos(a3) * 0.7 + cos(a4) * 1.0) * 0.028;
          }
          if (uDetailLevel > 1.5) {
            float a5 = p.x * 3.8 + p.y * 2.9 + uTime * 2.35;
            grad += vec2(cos(a5), sin(a5)) * 0.016;
          }
          vec3 nWater = normalize(vec3(-grad.x, 1.0, -grad.y));
          float NdotV = max(dot(nWater, viewDirW), 0.001);
          float fresnel = 0.04 + 0.96 * pow(1.0 - NdotV, 4.2);

          // Grazing reflection blends deep nocturnal sky + subtle far-shore pine darkness
          vec3 skyRefl = vec3(0.11, 0.20, 0.28);
          vec3 deepWater = vec3(0.025, 0.065, 0.095);
          vec3 waterCol = mix(deepWater, skyRefl, fresnel * 0.78);

          // Crisp broken moonlight glitter path across ripples (clamped to never blow out white)
          vec3 halfVec = normalize(normalize(uMoonDir) + viewDirW);
          float specBroad = pow(max(dot(nWater, halfVec), 0.0), 28.0) * 0.24;
          float specSharp = pow(max(dot(nWater, halfVec), 0.0), 140.0) * 0.78;
          vec3 moonColor = vec3(0.62, 0.78, 0.92);

          // Soft shoreline shallow tint & smooth edge alpha feather
          float shoreFrac = smoothstep(7.2, 8.0, vWaterUv.x);
          vec3 shoreTint = vec3(0.06, 0.11, 0.13);
          waterCol = mix(waterCol, shoreTint, shoreFrac * 0.55);

          totalEmissiveRadiance += waterCol + moonColor * (specBroad + specSharp);
          diffuseColor.a *= (1.0 - shoreFrac * 0.45);`,
        );
    };

    return this.trackMat(mat);
  }

  public setLakeDetailLevel(level: 'simple' | 'standard' | 'high'): void {
    this.lakeWaterUniforms.uDetailLevel.value = level === 'simple' ? 0 : level === 'standard' ? 1 : 2;
  }

  public updateWaterTime(elapsedS: number, windStrength = 0.35): void {
    this.lakeWaterUniforms.uTime.value = elapsedS;
    this.envUniforms.uTime.value = elapsedS;
    this.envUniforms.uWindStrength.value = Math.max(0.05, Math.min(1.2, windStrength));
  }

  // ---------------------------------------------------------------------------
  // COMPOSITE MULTI-PART BOTANICAL GEOMETRY BUILDERS (NO SIMPLE CONES!)
  // ---------------------------------------------------------------------------

  private normalizeForMerge(raw: THREE.BufferGeometry): THREE.BufferGeometry {
    const g = raw.index ? raw.toNonIndexed() : raw.clone();
    if (!g.attributes.normal) g.computeVertexNormals();
    if (!g.attributes.uv) {
      const count = g.attributes.position.count;
      g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
    }
    return g;
  }

  private safeMerge(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
    const normalized = parts.map((p) => this.normalizeForMerge(p));
    parts.forEach((p) => p.dispose());
    const merged = mergeGeometries(normalized, false);
    normalized.forEach((p) => p.dispose());
    if (!merged) {
      throw new Error('Failed to merge procedural world geometry');
    }
    merged.computeBoundingSphere();
    return merged;
  }

  /**
   * Builds a sculpted, organically curved trunk with flared exposed root buttresses and upper limbs.
   */
  private buildCurvedTrunkWithRoots(opts: {
    height: number;
    baseRadius: number;
    topRadius: number;
    bendX: number;
    bendZ: number;
    rootCount: number;
    branchStubs: number;
    seed: number;
  }): THREE.BufferGeometry {
    const parts: THREE.BufferGeometry[] = [];
    const segs = 6;
    const radSegs = 7;

    // Multi-segment organically bent trunk
    const trunk = new THREE.CylinderGeometry(
      opts.topRadius,
      opts.baseRadius,
      opts.height,
      radSegs,
      segs,
    );
    trunk.translate(0, opts.height * 0.5, 0);
    const pos = trunk.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      const y = pos.getY(i);
      const t = Math.max(0, Math.min(1, y / opts.height));
      const flare = t < 0.16 ? 1 + (1 - t / 0.16) ** 2 * 0.42 : 1;
      const swayX = Math.sin(t * Math.PI * 1.15 + opts.seed) * opts.bendX * t;
      const swayZ = Math.cos(t * Math.PI * 0.95 + opts.seed) * opts.bendZ * t;
      pos.setXYZ(i, pos.getX(i) * flare + swayX, y, pos.getZ(i) * flare + swayZ);
    }
    trunk.computeVertexNormals();
    parts.push(trunk);

    // Flared exposed root buttresses anchoring the trunk into the forest floor
    for (let r = 0; r < opts.rootCount; r++) {
      const ang = (r / opts.rootCount) * Math.PI * 2 + opts.seed * 0.7;
      const rootLen = opts.baseRadius * 2.5 + 0.35;
      const root = new THREE.CylinderGeometry(
        opts.baseRadius * 0.22,
        opts.baseRadius * 0.48,
        rootLen,
        5,
      );
      root.rotateZ(Math.PI * 0.34);
      root.rotateY(ang);
      root.translate(
        Math.cos(ang) * opts.baseRadius * 1.05,
        opts.baseRadius * 0.52,
        Math.sin(ang) * opts.baseRadius * 1.05,
      );
      parts.push(root);
    }

    // Irregular jutting branches / dead lower limbs
    for (let b = 0; b < opts.branchStubs; b++) {
      const frac = 0.3 + (b / Math.max(1, opts.branchStubs)) * 0.58;
      const y = opts.height * frac;
      const ang = b * 2.399 + opts.seed;
      const len = (1.15 - frac * 0.45) * (1.2 + opts.baseRadius * 2.1);
      const radBase = opts.baseRadius * (0.34 - frac * 0.12);
      const br = new THREE.CylinderGeometry(radBase * 0.35, radBase, len, 5);
      br.translate(0, len * 0.5, 0);
      br.rotateZ(1.08 + (b % 2) * 0.2);
      br.rotateY(ang);
      const swayX = Math.sin(frac * Math.PI * 1.15 + opts.seed) * opts.bendX * frac;
      const swayZ = Math.cos(frac * Math.PI * 0.95 + opts.seed) * opts.bendZ * frac;
      br.translate(swayX, y, swayZ);
      parts.push(br);
    }

    return this.safeMerge(parts);
  }

  /**
   * Sculpted 3D volumetric drooping evergreen bough whorl (angled tented boughs + hanging needle skirts,
   * thick and lush from driver eye-level, NEVER flat paddles or primitive cones).
   */
  private buildDroopingBoughTier(
    y: number,
    radius: number,
    frondCount: number,
    droopRad: number,
    seed: number,
    offsetX = 0,
    offsetZ = 0,
  ): THREE.BufferGeometry[] {
    const parts: THREE.BufferGeometry[] = [];
    for (let f = 0; f < frondCount; f++) {
      const jitter = Math.sin(seed * 7.3 + f * 3.1) * 0.24;
      const ang = (f / frondCount) * Math.PI * 2 + seed + jitter;
      const len = radius * (0.86 + (Math.sin(f * 5.7 + seed) + 1) * 0.16);
      const wid = len * 0.64;
      const yJitter = Math.sin(f * 2.9 + seed) * 0.22;

      // Build paired V-tented folded bough halves so every branch has genuine 3D thickness from eye level
      for (const rollSide of [-0.46, 0.46]) {
        const pad = new THREE.PlaneGeometry(wid * 0.72, len, 2, 3);
        const p = pad.attributes.position as THREE.BufferAttribute;
        for (let i = 0; i < p.count; i++) {
          const lx = p.getX(i);
          const ly = p.getY(i);
          const u = Math.max(0, Math.min(1, (ly + len * 0.5) / len));
          const widthProfile = Math.sin(Math.pow(u, 0.68) * Math.PI) * 0.92 + 0.12;
          const archZ = Math.sin(u * Math.PI) * 0.34 - u * u * 0.42 - Math.abs(lx) * 0.44;
          p.setXYZ(i, lx * widthProfile, ly + len * 0.46, archZ);
        }
        pad.computeVertexNormals();
        pad.rotateZ(rollSide);
        // Steeper downward conifer pitch so silhouettes read full and natural from the windshield
        pad.rotateX(-Math.PI * 0.5 + droopRad + 0.26);
        pad.rotateY(ang + rollSide * 0.14);
        pad.translate(offsetX, y + yJitter, offsetZ);
        parts.push(pad);
      }
    }
    return parts;
  }

  private buildTallPineGeometries(): { trunk: THREE.BufferGeometry; foliage: THREE.BufferGeometry } {
    const height = 13.8;
    const trunk = this.buildCurvedTrunkWithRoots({
      height,
      baseRadius: 0.34,
      topRadius: 0.07,
      bendX: 0.32,
      bendZ: 0.22,
      rootCount: 4,
      branchStubs: 6,
      seed: 1.3,
    });

    const foliageParts: THREE.BufferGeometry[] = [];
    const tiers = [
      { y: 5.2, r: 3.1, count: 6, droop: 0.28 },
      { y: 7.0, r: 2.75, count: 6, droop: 0.24 },
      { y: 8.8, r: 2.35, count: 5, droop: 0.2 },
      { y: 10.5, r: 1.85, count: 5, droop: 0.16 },
      { y: 12.1, r: 1.3, count: 4, droop: 0.1 },
      { y: 13.4, r: 0.75, count: 4, droop: -0.15 },
    ];
    for (let t = 0; t < tiers.length; t++) {
      const tr = tiers[t];
      const frac = tr.y / height;
      const sx = Math.sin(frac * Math.PI * 1.15 + 1.3) * 0.32 * frac;
      const sz = Math.cos(frac * Math.PI * 0.95 + 1.3) * 0.22 * frac;
      foliageParts.push(
        ...this.buildDroopingBoughTier(tr.y, tr.r, tr.count, tr.droop, 1.3 + t * 1.7, sx, sz),
      );
    }
    return { trunk, foliage: this.safeMerge(foliageParts) };
  }

  private buildSpruceGeometries(): { trunk: THREE.BufferGeometry; foliage: THREE.BufferGeometry } {
    const height = 12.2;
    const trunk = this.buildCurvedTrunkWithRoots({
      height,
      baseRadius: 0.3,
      topRadius: 0.06,
      bendX: -0.25,
      bendZ: 0.28,
      rootCount: 4,
      branchStubs: 5,
      seed: 4.1,
    });

    const foliageParts: THREE.BufferGeometry[] = [];
    const tiers = [
      { y: 3.1, r: 2.85, count: 6, droop: 0.34 },
      { y: 4.8, r: 2.55, count: 6, droop: 0.3 },
      { y: 6.4, r: 2.2, count: 5, droop: 0.26 },
      { y: 8.0, r: 1.8, count: 5, droop: 0.22 },
      { y: 9.5, r: 1.35, count: 4, droop: 0.18 },
      { y: 11.0, r: 0.9, count: 4, droop: 0.05 },
    ];
    for (let t = 0; t < tiers.length; t++) {
      const tr = tiers[t];
      const frac = tr.y / height;
      const sx = Math.sin(frac * Math.PI * 1.15 + 4.1) * -0.25 * frac;
      const sz = Math.cos(frac * Math.PI * 0.95 + 4.1) * 0.28 * frac;
      foliageParts.push(
        ...this.buildDroopingBoughTier(tr.y, tr.r, tr.count, tr.droop, 4.1 + t * 2.1, sx, sz),
      );
    }
    return { trunk, foliage: this.safeMerge(foliageParts) };
  }

  private buildBirchGeometries(): { trunk: THREE.BufferGeometry; foliage: THREE.BufferGeometry } {
    const height = 10.6;
    const trunk = this.buildCurvedTrunkWithRoots({
      height,
      baseRadius: 0.21,
      topRadius: 0.055,
      bendX: 0.45,
      bendZ: -0.26,
      rootCount: 3,
      branchStubs: 5,
      seed: 7.4,
    });

    // Organic irregular multi-lobe birch leaf clusters (layered smooth woodland bough pads)
    const foliageParts: THREE.BufferGeometry[] = [];
    const crownSpecs = [
      { x: 0.22, y: 6.2, z: -0.18, rx: 1.55, ry: 0.92, rz: 1.4 },
      { x: -1.05, y: 6.9, z: 0.62, rx: 1.25, ry: 0.85, rz: 1.18 },
      { x: 1.18, y: 7.5, z: 0.32, rx: 1.28, ry: 0.84, rz: 1.22 },
      { x: -0.35, y: 8.3, z: -0.78, rx: 1.38, ry: 0.92, rz: 1.25 },
      { x: 0.72, y: 8.9, z: -0.42, rx: 1.15, ry: 0.82, rz: 1.1 },
      { x: -0.52, y: 9.5, z: 0.45, rx: 1.08, ry: 0.78, rz: 1.05 },
      { x: 0.28, y: 10.2, z: -0.08, rx: 1.12, ry: 0.85, rz: 1.04 },
    ];
    for (let c = 0; c < crownSpecs.length; c++) {
      const sp = crownSpecs[c];
      const lobe = new THREE.IcosahedronGeometry(1.0, 2);
      const p = lobe.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < p.count; i++) {
        const vx = p.getX(i);
        const vy = p.getY(i);
        const vz = p.getZ(i);
        const ruff =
          0.86 +
          Math.sin(vx * 4.5 + c * 1.7) * Math.cos(vz * 4.2 - vy * 3.1) * 0.18 +
          Math.sin(vy * 5.2 + vx * 2.8) * 0.08;
        p.setXYZ(i, vx * sp.rx * ruff, vy * sp.ry * ruff, vz * sp.rz * ruff);
      }
      lobe.computeVertexNormals();
      lobe.translate(sp.x, sp.y, sp.z);
      foliageParts.push(lobe);
    }

    return { trunk, foliage: this.safeMerge(foliageParts) };
  }

  private buildDeadSnagGeometry(): THREE.BufferGeometry {
    return this.buildCurvedTrunkWithRoots({
      height: 11.4,
      baseRadius: 0.36,
      topRadius: 0.08,
      bendX: 0.62,
      bendZ: 0.44,
      rootCount: 5,
      branchStubs: 8,
      seed: 11.2,
    });
  }

  private buildMidLodTreeGeometries(): {
    trunk: THREE.BufferGeometry;
    foliage: THREE.BufferGeometry;
  } {
    const trunk = new THREE.CylinderGeometry(0.1, 0.3, 11.5, 5, 1);
    trunk.translate(0, 5.75, 0);

    const foliageParts: THREE.BufferGeometry[] = [];
    foliageParts.push(...this.buildDroopingBoughTier(4.2, 2.9, 5, 0.28, 2.2));
    foliageParts.push(...this.buildDroopingBoughTier(6.8, 2.35, 4, 0.22, 3.9));
    foliageParts.push(...this.buildDroopingBoughTier(9.4, 1.65, 4, 0.14, 5.4));
    return { trunk, foliage: this.safeMerge(foliageParts) };
  }

  /**
   * Sculpted multi-crown far forest ridge silhouette (irregular rounded & conifer spires,
   * NEVER flat rectangular billboard quads).
   */
  private buildFarCanopyClusterGeometry(): THREE.BufferGeometry {
    const parts: THREE.BufferGeometry[] = [];
    const crowns = [
      { x: -6.5, h: 16.5, r: 4.8 },
      { x: -2.2, h: 20.5, r: 5.4 },
      { x: 2.6, h: 18.2, r: 4.9 },
      { x: 6.8, h: 15.6, r: 4.4 },
    ];
    for (let i = 0; i < crowns.length; i++) {
      const c = crowns[i];
      const spire = new THREE.IcosahedronGeometry(1.0, 1);
      const p = spire.attributes.position as THREE.BufferAttribute;
      for (let v = 0; v < p.count; v++) {
        const vx = p.getX(v);
        const vy = p.getY(v);
        const vz = p.getZ(v);
        const y01 = (vy + 1) * 0.5;
        const taper = 1.15 - y01 * 0.72;
        const jitter = 0.88 + Math.sin(vx * 3.1 + i * 2.4) * 0.16;
        p.setXYZ(v, vx * c.r * taper * jitter, y01 * c.h, vz * c.r * 0.85 * taper * jitter);
      }
      spire.computeVertexNormals();
      spire.translate(c.x, -0.5, (i % 2 === 0 ? -1.4 : 1.4));
      parts.push(spire);
    }
    return this.safeMerge(parts);
  }

  private buildFernRosetteGeometry(): THREE.BufferGeometry {
    const parts: THREE.BufferGeometry[] = [];
    const frondCount = 6;
    for (let f = 0; f < frondCount; f++) {
      const ang = (f / frondCount) * Math.PI * 2 + (f % 2) * 0.18;
      const len = 0.85 + (f % 2) * 0.22;
      const blade = new THREE.PlaneGeometry(0.32, len, 1, 4);
      const p = blade.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < p.count; i++) {
        const lx = p.getX(i);
        const ly = p.getY(i);
        const u = Math.max(0, Math.min(1, (ly + len * 0.5) / len)); // 0 base -> 1 tip
        const taper = Math.sin(Math.pow(u, 0.65) * Math.PI);
        const archY = Math.sin(u * Math.PI * 0.72) * 0.52;
        const reachZ = u * len;
        p.setXYZ(i, lx * taper, archY, reachZ);
      }
      blade.computeVertexNormals();
      blade.rotateY(ang);
      parts.push(blade);
    }
    return this.safeMerge(parts);
  }

  private buildShrubClusterGeometry(): THREE.BufferGeometry {
    const parts: THREE.BufferGeometry[] = [];
    const lobes = [
      { x: 0, y: 0.55, z: 0, sx: 0.95, sy: 0.68, sz: 0.88 },
      { x: 0.58, y: 0.42, z: 0.28, sx: 0.68, sy: 0.52, sz: 0.65 },
      { x: -0.52, y: 0.46, z: -0.25, sx: 0.72, sy: 0.55, sz: 0.68 },
      { x: 0.12, y: 0.36, z: -0.52, sx: 0.62, sy: 0.45, sz: 0.62 },
    ];
    for (let k = 0; k < lobes.length; k++) {
      const l = lobes[k];
      const g = new THREE.IcosahedronGeometry(1.0, 1);
      const p = g.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < p.count; i++) {
        const vx = p.getX(i);
        const vy = p.getY(i);
        const vz = p.getZ(i);
        const j = 0.82 + Math.sin(vx * 5 + k) * Math.cos(vz * 4.5 + vy * 3) * 0.22;
        p.setXYZ(i, vx * l.sx * j, Math.max(0.02, vy * l.sy * j + l.y), vz * l.sz * j);
      }
      g.computeVertexNormals();
      g.translate(l.x, 0, l.z);
      parts.push(g);
    }
    return this.safeMerge(parts);
  }

  private buildBoulderGeometry(): THREE.BufferGeometry {
    const g = new THREE.IcosahedronGeometry(1.0, 1);
    const p = g.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < p.count; i++) {
      const vx = p.getX(i);
      const vy = p.getY(i);
      const vz = p.getZ(i);
      const crag =
        0.78 +
        Math.sin(vx * 3.1 + vz * 2.4) * 0.18 +
        Math.cos(vy * 4.2 - vx * 2.1) * 0.12;
      const squashY = vy < 0 ? 0.48 : 0.74;
      p.setXYZ(i, vx * 1.15 * crag, vy * squashY * crag + 0.36, vz * 0.95 * crag);
    }
    g.computeVertexNormals();
    return g;
  }

  private buildFallenLogGeometry(): THREE.BufferGeometry {
    const parts: THREE.BufferGeometry[] = [];
    const mainLog = new THREE.CylinderGeometry(0.24, 0.34, 3.6, 7, 3);
    mainLog.rotateZ(Math.PI / 2);
    mainLog.translate(0, 0.26, 0);
    parts.push(mainLog);

    const stub = new THREE.CylinderGeometry(0.06, 0.11, 0.85, 5);
    stub.rotateZ(0.65);
    stub.rotateX(0.35);
    stub.translate(-0.75, 0.56, 0.12);
    parts.push(stub);

    const rootFlare = new THREE.DodecahedronGeometry(0.42, 0);
    rootFlare.scale(0.85, 0.8, 1.0);
    rootFlare.translate(1.75, 0.32, 0);
    parts.push(rootFlare);

    return this.safeMerge(parts);
  }

  private buildFencePostGeometry(): THREE.BufferGeometry {
    const parts: THREE.BufferGeometry[] = [];
    // Main sturdy timber post (pivoted at ground y=0, buried 0.25m into slope so zero floating!)
    const post = new THREE.BoxGeometry(0.13, 1.55, 0.13);
    post.translate(0, 0.525, 0);
    parts.push(post);

    // Beveled weathered cap
    const cap = new THREE.CylinderGeometry(0.04, 0.095, 0.09, 4);
    cap.rotateY(Math.PI / 4);
    cap.translate(0, 1.34, 0);
    parts.push(cap);

    return this.safeMerge(parts);
  }

  private buildFenceRailGeometry(): THREE.BufferGeometry {
    // Unit-length (1.0 m along +Z) weathered horizontal split rail, scaled by segment length
    const rail = new THREE.BoxGeometry(0.075, 0.12, 1.02);
    return rail;
  }

  private buildFenceWireGeometry(): THREE.BufferGeometry {
    const wire = new THREE.BoxGeometry(0.018, 0.018, 1.01);
    return wire;
  }

  public dispose(): void {
    for (const g of this.geometries) g.dispose();
    for (const m of this.materials) m.dispose();
    for (const t of this.textures) t.dispose();
    this.geometries.length = 0;
    this.materials.length = 0;
    this.textures.length = 0;
  }
}
