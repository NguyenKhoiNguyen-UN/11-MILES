import * as THREE from 'three';

export interface VolvoMaterialCalibration {
  readonly colorHex?: number;
  readonly roughness?: number;
  readonly metalness?: number;
  readonly clearcoat?: number;
  readonly clearcoatRoughness?: number;
  readonly envMapIntensity?: number;
  readonly normalScale?: number;
  readonly transparent?: boolean;
  readonly opacity?: number;
  readonly depthWrite?: boolean;
}

/**
 * Authoritative October 2013 used Volvo 240 PBR material calibration profiles (Phase 06 §6-§8).
 * Preserves 100% of original packed GLB geometry and texture resolutions without downscaling.
 *
 * Key identity:
 * - Exterior paint: authentic dark moss green (#4E5A46) with aged, restrained clearcoat
 * - Exterior trim: matte charcoal bumpers, brushed silver alloys, true non-metallic matte rubber tires
 * - Cabin: dark charcoal Volvo 240 padded vinyl & ABS, tactile grey seat broadcloth,
 *   aged walnut accent, crisp ivory gauge print, and clear green-tinted automotive glass.
 */
export const VOLVO_240_EXTERIOR_PAINT_HEX = 0x4e5a46;

export const VOLVO_240_PBR_CALIBRATIONS: Readonly<Record<string, VolvoMaterialCalibration>> = {
  // Exterior dark moss green paint (used October 2013 sedan, balanced weathered clearcoat)
  Base_Color: {
    colorHex: VOLVO_240_EXTERIOR_PAINT_HEX,
    roughness: 0.38,
    metalness: 0.22,
    clearcoat: 0.42,
    clearcoatRoughness: 0.26,
    envMapIntensity: 0.85,
  },
  // Exterior matte black bumpers, window moldings, mirror housings, grille surround
  Black: {
    colorHex: 0x1e2124,
    roughness: 0.78,
    metalness: 0.04,
    envMapIntensity: 0.45,
  },
  // Exterior chrome trim, badges, grille diagonal, door handles
  Chrome: {
    colorHex: 0xc9d0d6,
    roughness: 0.2,
    metalness: 0.88,
    envMapIntensity: 1.05,
  },
  // Alloy wheels / brushed exterior metallic trim (was over-darkened metallic in raw GLB)
  material: {
    colorHex: 0xb2b9c0,
    roughness: 0.28,
    metalness: 0.82,
    envMapIntensity: 0.95,
  },
  // Road-worn matte rubber tires (fixes raw GLB metalness=0.46 artifact while preserving 2K maps)
  tire: {
    colorHex: 0xd0d3d6,
    roughness: 0.88,
    metalness: 0.03,
    normalScale: 1.1,
    envMapIntensity: 0.35,
  },
  // Matte black inner cavities
  pure_black: {
    colorHex: 0x111315,
    roughness: 0.9,
    metalness: 0.0,
    envMapIntensity: 0.25,
  },

  // --- Cabin Interior PBR Materials (preserving all packed 512x512 grain/weave/veneer maps) ---
  '240 • Smoked charcoal ABS': {
    colorHex: 0x1e2126,
    roughness: 0.64,
    metalness: 0.02,
    normalScale: 0.26,
    envMapIntensity: 0.42,
  },
  '240 • Graphite padded vinyl': {
    colorHex: 0x22262c,
    roughness: 0.72,
    metalness: 0.02,
    normalScale: 0.28,
    envMapIntensity: 0.36,
  },
  '240 • Molded rubber': {
    colorHex: 0x16181c,
    roughness: 0.84,
    metalness: 0.02,
    normalScale: 0.24,
    envMapIntensity: 0.28,
  },
  '240 • Polished vinyl grain high points': {
    colorHex: 0x202429,
    roughness: 0.52,
    metalness: 0.03,
    normalScale: 0.26,
    envMapIntensity: 0.46,
  },
  '240 • Bakelite and switchgear': {
    colorHex: 0x1d2025,
    roughness: 0.48,
    metalness: 0.04,
    normalScale: 0.25,
    envMapIntensity: 0.48,
  },
  '240 • Instrument black': {
    colorHex: 0x15181b,
    roughness: 0.84,
    metalness: 0.0,
    envMapIntensity: 0.22,
  },
  '240 • Warm ivory screen print': {
    colorHex: 0xeae2cc,
    roughness: 0.52,
    metalness: 0.0,
    envMapIntensity: 0.35,
  },
  '240 • Aged ochre print': {
    colorHex: 0xd0b878,
    roughness: 0.55,
    metalness: 0.0,
    envMapIntensity: 0.35,
  },
  '240 • Cold control enamel': {
    colorHex: 0x3574a8,
    roughness: 0.42,
    metalness: 0.02,
    envMapIntensity: 0.5,
  },
  '240 • Vermilion pointers': {
    colorHex: 0xe34024,
    roughness: 0.42,
    metalness: 0.02,
    envMapIntensity: 0.45,
  },
  '240 • Satin hardware': {
    colorHex: 0x565c62,
    roughness: 0.36,
    metalness: 0.74,
    envMapIntensity: 0.85,
  },
  '240 • Brushed nickel': {
    colorHex: 0xaab0ac,
    roughness: 0.3,
    metalness: 0.82,
    envMapIntensity: 0.9,
  },
  '240 • Aged walnut trim': {
    colorHex: 0x704628,
    roughness: 0.38,
    metalness: 0.0,
    normalScale: 0.9,
    envMapIntensity: 0.62,
  },
  '240 • Blue grey seat broadcloth': {
    colorHex: 0x5d6773,
    roughness: 0.94,
    metalness: 0.0,
    normalScale: 1.25,
    envMapIntensity: 0.28,
  },
  '240 • Woven bolster binding': {
    colorHex: 0x454d57,
    roughness: 0.88,
    metalness: 0.0,
    normalScale: 1.15,
    envMapIntensity: 0.3,
  },
  '240 • Heathered graphite carpet': {
    colorHex: 0x2b2f35,
    roughness: 0.98,
    metalness: 0.0,
    normalScale: 1.2,
    envMapIntensity: 0.22,
  },
  '240 • Graphite belt webbing': {
    colorHex: 0x30353c,
    roughness: 0.84,
    metalness: 0.0,
    normalScale: 1.1,
    envMapIntensity: 0.3,
  },
  '240 • Smoked olive display': {
    colorHex: 0x2b3a29,
    roughness: 0.24,
    metalness: 0.05,
    envMapIntensity: 0.55,
  },
  '240 • Amber vacuum display': {
    colorHex: 0xd98736,
    roughness: 0.38,
    metalness: 0.02,
    envMapIntensity: 0.45,
  },

  // --- Automotive Glazing (§8): clear translucent view, restrained grazing reflection ---
  glass: {
    colorHex: 0xc5dad2,
    roughness: 0.06,
    metalness: 0.08,
    clearcoat: 0.68,
    clearcoatRoughness: 0.05,
    envMapIntensity: 0.46,
    transparent: true,
    opacity: 0.14,
    depthWrite: false,
  },
  '240 • Clear instrument acrylic': {
    colorHex: 0xd8e5e8,
    roughness: 0.08,
    metalness: 0.04,
    envMapIntensity: 0.22,
    transparent: true,
    opacity: 0.08,
    depthWrite: false,
  },
};

/**
 * Enforces strict sRGB vs linear data-map color spaces and applies calibrated PBR properties
 * to a loaded Volvo 240 GLB material in place without replacing or downscaling any texture.
 */
export function calibrateVolvoMaterial(
  mat: THREE.Material,
  options?: { isGlassNode?: boolean; isClusterGlassNode?: boolean; isSoftwareGl?: boolean; anisotropy?: number },
): void {
  const std = mat as THREE.MeshStandardMaterial & {
    clearcoat?: number;
    clearcoatRoughness?: number;
    transmission?: number;
  };
  const aniso = Math.max(1, options?.anisotropy ?? 4);

  // Enforce strict Phase 06 §5 color management on every bound texture
  if (std.map) {
    std.map.colorSpace = THREE.SRGBColorSpace;
    std.map.anisotropy = Math.max(std.map.anisotropy || 1, aniso);
  }
  if (std.emissiveMap) {
    std.emissiveMap.colorSpace = THREE.SRGBColorSpace;
  }
  if (std.normalMap) {
    std.normalMap.colorSpace = THREE.NoColorSpace;
    std.normalMap.anisotropy = Math.max(std.normalMap.anisotropy || 1, aniso);
  }
  if (std.roughnessMap) {
    std.roughnessMap.colorSpace = THREE.NoColorSpace;
  }
  if (std.metalnessMap) {
    std.metalnessMap.colorSpace = THREE.NoColorSpace;
  }
  if (std.aoMap) {
    std.aoMap.colorSpace = THREE.NoColorSpace;
  }

  // Disable expensive multi-pass glTF transmission on lenses/glass (prevents full-scene re-render)
  if (typeof std.transmission === 'number' && std.transmission > 0) {
    std.transmission = 0;
    std.transparent = true;
    std.opacity = Math.min(std.opacity || 1, options?.isSoftwareGl ? 0.84 : 0.88);
  }

  const key = options?.isClusterGlassNode
    ? '240 • Clear instrument acrylic'
    : options?.isGlassNode
      ? 'glass'
      : std.name;

  const cal = VOLVO_240_PBR_CALIBRATIONS[key];
  if (!cal) return;

  if (cal.colorHex !== undefined && std.color) {
    std.color.setHex(cal.colorHex);
  }
  if (cal.roughness !== undefined) {
    std.roughness = cal.roughness;
  }
  if (cal.metalness !== undefined) {
    std.metalness = cal.metalness;
  }
  if (cal.clearcoat !== undefined && 'clearcoat' in std) {
    std.clearcoat = cal.clearcoat;
  }
  if (cal.clearcoatRoughness !== undefined && 'clearcoatRoughness' in std) {
    std.clearcoatRoughness = cal.clearcoatRoughness;
  }
  if (cal.envMapIntensity !== undefined) {
    std.envMapIntensity = cal.envMapIntensity;
  }
  if (cal.normalScale !== undefined && std.normalScale) {
    std.normalScale.set(cal.normalScale, cal.normalScale);
  }
  if (cal.transparent !== undefined) {
    std.transparent = cal.transparent;
  }
  if (cal.opacity !== undefined) {
    std.opacity = cal.opacity;
  }
  if (cal.depthWrite !== undefined) {
    std.depthWrite = cal.depthWrite;
  }

  std.needsUpdate = true;
}

/**
 * Generates a soft, grounded elliptical underbody contact shadow texture so the Volvo 240
 * never appears to float on neutral studio floors or night asphalt (§17).
 */
export function createUnderbodyContactShadowTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 512;
  const ctx = c.getContext('2d');
  if (!ctx) return null;

  ctx.clearRect(0, 0, 256, 512);
  // Outer soft ambient occlusion penumbra
  ctx.save();
  ctx.translate(128, 256);
  ctx.scale(1.0, 2.05);
  const outer = ctx.createRadialGradient(0, 0, 18, 0, 0, 118);
  outer.addColorStop(0.0, 'rgba(0, 0, 0, 0.78)');
  outer.addColorStop(0.55, 'rgba(0, 0, 0, 0.56)');
  outer.addColorStop(0.82, 'rgba(0, 0, 0, 0.18)');
  outer.addColorStop(1.0, 'rgba(0, 0, 0, 0.0)');
  ctx.fillStyle = outer;
  ctx.beginPath();
  ctx.arc(0, 0, 118, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // Four tire contact patches for crisp wheel grounding
  const tireCenters: Array<[number, number]> = [
    [54, 112],
    [202, 112],
    [54, 396],
    [202, 396],
  ];
  for (const [tx, ty] of tireCenters) {
    const g = ctx.createRadialGradient(tx, ty, 3, tx, ty, 30);
    g.addColorStop(0, 'rgba(0, 0, 0, 0.72)');
    g.addColorStop(1, 'rgba(0, 0, 0, 0.0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(tx, ty, 30, 0, Math.PI * 2);
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Creates a restrained atmospheric headlight scatter cone material using view-angle Fresnel
 * and longitudinal fade so headlights feel volumetric in mist without opaque geometric cones (§9).
 */
export function createHeadlightVolumetricMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.FrontSide,
    uniforms: {
      uColor: { value: new THREE.Color(0xfff1d6) },
      uOpacity: { value: 0.0 },
    },
    vertexShader: `
      varying vec2 vUv;
      varying vec3 vViewNormal;
      varying vec3 vViewDir;
      void main() {
        vUv = uv;
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        vViewNormal = normalize(normalMatrix * normal);
        vViewDir = normalize(-mvPos.xyz);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: `
      uniform vec3 uColor;
      uniform float uOpacity;
      varying vec2 vUv;
      varying vec3 vViewNormal;
      varying vec3 vViewDir;
      void main() {
        // vUv.y = 1 near lamp lens, 0 at far tip of cone
        float edgeFade = pow(max(0.0, abs(dot(normalize(vViewNormal), normalize(vViewDir)))), 1.65);
        float nearFade = smoothstep(0.99, 0.84, vUv.y);
        float farFade = pow(clamp(vUv.y, 0.0, 1.0), 1.85);
        float alpha = uOpacity * edgeFade * nearFade * farFade;
        gl_FragColor = vec4(uColor, alpha);
      }
    `,
  });
}
