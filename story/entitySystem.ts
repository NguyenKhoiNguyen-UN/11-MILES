import * as THREE from 'three';
import type { ProceduralWorldRoute } from '../world/routeGenerator';
import type { ActiveEntityDirective, StoryVisualEffects } from './storyDirector';
import type { AtmosphericEntityArchetype } from './storyProfiles';

interface ManagedEntityInstance {
  entityId: string;
  eventId: string;
  archetype: AtmosphericEntityArchetype;
  group: THREE.Group;
  materials: THREE.Material[];
}

/**
 * Generates a subtle procedural reflection silhouette CanvasTexture for the Volvo rearview mirror.
 * Restrained and ambiguous — never a graphic face or full-screen monster.
 */
function createMirrorAnomalyTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, 256, 64);

    // Pale moonlight glow through the rear windshield framing the cabin silhouette
    const bg = ctx.createLinearGradient(0, 0, 0, 64);
    bg.addColorStop(0, 'rgba(68, 88, 114, 0.42)');
    bg.addColorStop(0.55, 'rgba(28, 38, 52, 0.58)');
    bg.addColorStop(1, 'rgba(6, 9, 14, 0.85)');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, 256, 64);

    // Ambiguous hunched head & shoulder silhouette off-center in rear seat
    ctx.fillStyle = 'rgba(4, 6, 9, 0.96)';
    ctx.beginPath();
    ctx.ellipse(144, 58, 38, 25, 0, Math.PI, Math.PI * 2);
    ctx.fill();

    ctx.beginPath();
    ctx.ellipse(144, 26, 12, 15, 0.08, 0, Math.PI * 2);
    ctx.fill();

    // Subtle cool moonlight rim along shoulder and crown edge
    ctx.strokeStyle = 'rgba(176, 206, 232, 0.48)';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.arc(144, 26, 12.6, -2.5, -0.7);
    ctx.stroke();

    // Faint specular reflection glints
    ctx.fillStyle = 'rgba(224, 238, 248, 0.48)';
    ctx.beginPath();
    ctx.arc(139.5, 24, 1.4, 0, Math.PI * 2);
    ctx.arc(148.5, 24.5, 1.4, 0, Math.PI * 2);
    ctx.fill();
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Generates a composite multi-part coat/torso silhouette geometry using LatheGeometry + sculpted limbs
 * so atmospheric figures have organic human posture and never look like primitive capsules or boxes.
 */
function buildCompositeSilhouetteGeometries(): {
  coatGeo: THREE.BufferGeometry;
  shoulderGeo: THREE.BufferGeometry;
  collarGeo: THREE.BufferGeometry;
  headGeo: THREE.BufferGeometry;
  armGeo: THREE.BufferGeometry;
  legGeo: THREE.BufferGeometry;
  mistBaseGeo: THREE.BufferGeometry;
} {
  // Draped weathered overcoat profile (bottom hem y=0.22 -> neck y=1.54)
  const coatPoints = [
    new THREE.Vector2(0.01, 0.2),
    new THREE.Vector2(0.32, 0.22),
    new THREE.Vector2(0.28, 0.56),
    new THREE.Vector2(0.22, 0.96),
    new THREE.Vector2(0.24, 1.28),
    new THREE.Vector2(0.27, 1.48),
    new THREE.Vector2(0.14, 1.56),
    new THREE.Vector2(0.01, 1.58),
  ];
  const coatGeo = new THREE.LatheGeometry(coatPoints, 14);
  coatGeo.scale(1.0, 1.0, 0.68);
  coatGeo.computeVertexNormals();

  // Slightly hunched shoulder mantle
  const shoulderGeo = new THREE.SphereGeometry(0.28, 12, 10);
  shoulderGeo.scale(1.18, 0.44, 0.68);

  // Upturned coat collar
  const collarGeo = new THREE.CylinderGeometry(0.115, 0.145, 0.14, 12, 1, true);

  // Elongated shadowed head (subtle tilt)
  const headGeo = new THREE.SphereGeometry(0.135, 14, 12);
  headGeo.scale(0.86, 1.16, 0.92);

  // Hanging sleeves (tapered cylinders)
  const armGeo = new THREE.CylinderGeometry(0.068, 0.048, 0.78, 8);

  // Boots/trousers beneath coat hem
  const legGeo = new THREE.CylinderGeometry(0.072, 0.056, 0.44, 8);

  // Ground mist disc beneath silhouette feet
  const mistBaseGeo = new THREE.CircleGeometry(0.95, 16);
  mistBaseGeo.rotateX(-Math.PI / 2);

  return { coatGeo, shoulderGeo, collarGeo, headGeo, armGeo, legGeo, mistBaseGeo };
}

/**
 * Modular Phase 05 Atmospheric EntitySystem.
 * Renders all four required archetypes (distant_silhouette, peripheral_forest_presence,
 * reflected_anomaly, ambiguous_cabin_presence) plus Mile 11 abstract crimson horizon geometry.
 * Strictly owns and disposes all GPU resources without altering Volvo240.glb geometry.
 */
export class AtmosphericEntitySystem {
  public readonly worldRoot = new THREE.Group();
  public readonly cabinRoot = new THREE.Group();

  private readonly sharedGeos: ReturnType<typeof buildCompositeSilhouetteGeometries>;
  private readonly mirrorAnomalyTex: THREE.CanvasTexture;
  private readonly mirrorOverlayMesh: THREE.Mesh;
  private readonly mirrorOverlayMat: THREE.MeshBasicMaterial;
  private readonly backseatPresenceGroup: THREE.Group;
  private readonly backseatPresenceMat: THREE.MeshStandardMaterial;

  // Mile 11 controlled crimson abstract horizon rings + Mile 9 abstract dark mist veil
  private readonly climaxHorizonGroup = new THREE.Group();
  private readonly climaxRingMeshes: THREE.Mesh[] = [];
  private readonly climaxRingMat: THREE.MeshBasicMaterial;
  private readonly climaxPointLight: THREE.PointLight;

  private readonly activeOutdoor = new Map<string, ManagedEntityInstance>();
  private disposed = false;

  constructor() {
    this.worldRoot.name = 'Phase05_AtmosphericEntities_World';
    this.cabinRoot.name = 'Phase05_AtmosphericEntities_Cabin';

    this.sharedGeos = buildCompositeSilhouetteGeometries();
    this.mirrorAnomalyTex = createMirrorAnomalyTexture();

    // 1. Interior rearview mirror reflected anomaly plane (flush 1.5mm in front of mirror glass)
    this.mirrorOverlayMat = new THREE.MeshBasicMaterial({
      map: this.mirrorAnomalyTex,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      toneMapped: false,
      side: THREE.DoubleSide,
    });
    this.mirrorOverlayMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(0.205, 0.052),
      this.mirrorOverlayMat,
    );
    this.mirrorOverlayMesh.position.set(0.0, 1.244, 0.452);
    this.mirrorOverlayMesh.rotation.y = Math.PI; // Faces -Z toward driver eye
    this.mirrorOverlayMesh.renderOrder = 14;
    this.mirrorOverlayMesh.visible = false;
    this.cabinRoot.add(this.mirrorOverlayMesh);

    // 2. Ambiguous backseat peripheral shadow presence (never clips driver view or front glass)
    this.backseatPresenceMat = new THREE.MeshStandardMaterial({
      color: 0x050608,
      roughness: 0.94,
      metalness: 0.04,
      transparent: true,
      opacity: 0,
      depthWrite: false,
    });
    this.backseatPresenceGroup = this.createSilhouetteAssembly(this.backseatPresenceMat, false);
    this.backseatPresenceGroup.scale.setScalar(0.68);
    this.backseatPresenceGroup.position.set(-0.34, 0.14, -0.82); // Rear-right seat, behind driver
    this.backseatPresenceGroup.rotation.y = 0.25;
    this.backseatPresenceGroup.visible = false;
    this.cabinRoot.add(this.backseatPresenceGroup);

    // 3. Mile 11 abstract crimson horizon arches & localized red light (strictly non-graphic)
    this.climaxRingMat = new THREE.MeshBasicMaterial({
      color: 0xc91e2b,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const ringGeo = new THREE.TorusGeometry(14.5, 0.22, 10, 48, Math.PI);
    for (let i = 0; i < 3; i++) {
      const arch = new THREE.Mesh(ringGeo, this.climaxRingMat);
      arch.position.set(0, -1.5 + i * 0.6, i * 18);
      arch.scale.setScalar(1 + i * 0.24);
      this.climaxRingMeshes.push(arch);
      this.climaxHorizonGroup.add(arch);
    }
    this.climaxPointLight = new THREE.PointLight(0xc81c28, 0, 145, 1.35);
    this.climaxPointLight.position.set(0, 9.5, 14);
    this.climaxHorizonGroup.add(this.climaxPointLight);
    this.climaxHorizonGroup.visible = false;
    this.worldRoot.add(this.climaxHorizonGroup);
  }

  private createSilhouetteAssembly(
    bodyMat: THREE.MeshStandardMaterial,
    includeGroundMist: boolean,
  ): THREE.Group {
    const group = new THREE.Group();

    const coat = new THREE.Mesh(this.sharedGeos.coatGeo, bodyMat);
    const shoulders = new THREE.Mesh(this.sharedGeos.shoulderGeo, bodyMat);
    shoulders.position.set(0, 1.46, 0.02);

    const collar = new THREE.Mesh(this.sharedGeos.collarGeo, bodyMat);
    collar.position.set(0, 1.56, 0.0);

    const head = new THREE.Mesh(this.sharedGeos.headGeo, bodyMat);
    head.position.set(0.015, 1.74, 0.03);
    head.rotation.z = 0.08;

    const armL = new THREE.Mesh(this.sharedGeos.armGeo, bodyMat);
    armL.position.set(-0.27, 1.08, 0.02);
    armL.rotation.z = 0.07;

    const armR = new THREE.Mesh(this.sharedGeos.armGeo, bodyMat);
    armR.position.set(0.27, 1.08, 0.02);
    armR.rotation.z = -0.07;

    const legL = new THREE.Mesh(this.sharedGeos.legGeo, bodyMat);
    legL.position.set(-0.11, 0.22, 0);

    const legR = new THREE.Mesh(this.sharedGeos.legGeo, bodyMat);
    legR.position.set(0.11, 0.22, 0);

    group.add(coat, shoulders, collar, head, armL, armR, legL, legR);

    if (includeGroundMist) {
      const mistMat = new THREE.MeshBasicMaterial({
        color: 0x05080d,
        transparent: true,
        opacity: 0.35,
        depthWrite: false,
      });
      const mist = new THREE.Mesh(this.sharedGeos.mistBaseGeo, mistMat);
      mist.position.y = 0.04;
      mist.name = 'ground_mist';
      group.add(mist);
    }

    return group;
  }

  /**
   * Synchronizes all active atmospheric entities, mirror reflections, and Mile 11 abstract horizon.
   */
  public sync(params: {
    directives: ActiveEntityDirective[];
    visualEffects: StoryVisualEffects;
    route: ProceduralWorldRoute;
    routeS: number;
    renderOrigin: { x: number; y: number; z: number };
    timeS: number;
  }): void {
    if (this.disposed) return;

    const { directives, visualEffects, route, routeS, renderOrigin, timeS } = params;
    const seenOutdoorIds = new Set<string>();

    let backseatOpacity = 0;
    let mirrorEntityBoost = 0;

    for (const dir of directives) {
      if (dir.archetype === 'reflected_anomaly') {
        mirrorEntityBoost = Math.max(mirrorEntityBoost, dir.opacity);
        continue;
      }
      if (dir.archetype === 'ambiguous_cabin_presence') {
        backseatOpacity = Math.max(backseatOpacity, dir.opacity * 0.52);
        continue;
      }

      // Outdoor silhouettes (distant_silhouette / peripheral_forest_presence)
      seenOutdoorIds.add(dir.entityId);
      let inst = this.activeOutdoor.get(dir.entityId);
      if (!inst) {
        const isPeripheral = dir.archetype === 'peripheral_forest_presence';
        const bodyMat = new THREE.MeshStandardMaterial({
          color: isPeripheral ? 0x090c11 : 0x0c1016,
          emissive: 0x080c12,
          emissiveIntensity: 0.14,
          roughness: isPeripheral ? 0.88 : 0.72,
          metalness: 0.06,
          transparent: true,
          opacity: 0,
        });
        const group = this.createSilhouetteAssembly(bodyMat, true);
        const heightScale = isPeripheral ? 1.18 : 1.24;
        group.scale.set(1.02, heightScale, 1.02);

        const mats: THREE.Material[] = [bodyMat];
        const mistMesh = group.getObjectByName('ground_mist');
        if (mistMesh instanceof THREE.Mesh && mistMesh.material instanceof THREE.Material) {
          mats.push(mistMesh.material);
        }

        this.worldRoot.add(group);
        inst = {
          entityId: dir.entityId,
          eventId: dir.eventId,
          archetype: dir.archetype,
          group,
          materials: mats,
        };
        this.activeOutdoor.set(dir.entityId, inst);
      }

      // Position strictly outside road boundary on sloped forest terrain
      const clampedS = Math.max(
        0,
        Math.min(route.validation.measuredArcLengthM - 2, dir.spawnRouteS),
      );
      const frame = route.sampleAt(clampedS);

      // Subtle lateral glide for peripheral_forest_presence so it slips deeper behind pines
      const glideOffset =
        dir.animationProfile === 'forest_glide'
          ? Math.sign(dir.lateralOffsetM || 1) * Math.sin(dir.ageS * 0.45) * 1.85
          : 0;
      const lat = dir.lateralOffsetM + glideOffset;
      const wx = frame.x + frame.rx * lat;
      const wz = frame.z + frame.rz * lat;
      const wy = route.computeTerrainElevation(frame, lat, wx, wz);

      inst.group.position.set(wx - renderOrigin.x, wy - renderOrigin.y, wz - renderOrigin.z);

      // Face obliquely toward road without breaking silhouette ambiguity
      const roadYaw = Math.atan2(frame.tx, frame.tz);
      const oblique = dir.side === 'left' ? -Math.PI * 0.42 : Math.PI * 0.42;
      inst.group.rotation.y = roadYaw + Math.PI + oblique;
      inst.group.rotation.z = Math.sin(timeS * 1.1 + dir.ageS) * 0.025;

      const bodyMat = inst.materials[0] as THREE.MeshStandardMaterial;
      bodyMat.opacity = Math.max(0, Math.min(0.94, dir.opacity));
      if (inst.materials[1] instanceof THREE.MeshBasicMaterial) {
        inst.materials[1].opacity = Math.max(0, Math.min(0.36, dir.opacity * 0.36));
      }
      inst.group.visible = dir.opacity > 0.015;
    }

    // Cleanly remove and dispose materials for any despawned outdoor entity
    for (const [id, inst] of this.activeOutdoor.entries()) {
      if (!seenOutdoorIds.has(id)) {
        this.worldRoot.remove(inst.group);
        for (const m of inst.materials) {
          m.dispose();
        }
        this.activeOutdoor.delete(id);
      }
    }

    // Update interior rearview mirror anomaly reflection
    const mirrorAlpha = Math.max(visualEffects.rearMirrorAnomaly, mirrorEntityBoost);
    if (mirrorAlpha > 0.02) {
      this.mirrorOverlayMesh.visible = true;
      this.mirrorOverlayMat.opacity = Math.min(0.76, mirrorAlpha * 0.76);
      this.mirrorOverlayMesh.position.x = visualEffects.rearMirrorSilhouetteOffset * 0.018;
    } else {
      this.mirrorOverlayMesh.visible = false;
      this.mirrorOverlayMat.opacity = 0;
    }

    // Update ambiguous rear-compartment shadow presence
    if (backseatOpacity > 0.02) {
      this.backseatPresenceGroup.visible = true;
      this.backseatPresenceMat.opacity = backseatOpacity;
      this.backseatPresenceGroup.rotation.z = Math.sin(timeS * 0.85) * 0.02;
    } else {
      this.backseatPresenceGroup.visible = false;
      this.backseatPresenceMat.opacity = 0;
    }

    // Update Mile 11 controlled crimson abstract horizon arches & localized light
    const climax = Math.max(visualEffects.redClimaxIntensity, visualEffects.worldDistortion);
    if (climax > 0.04) {
      const aheadS = Math.min(route.validation.measuredArcLengthM - 1, routeS + 78);
      const aheadFrame = route.sampleAt(aheadS);
      const roadY = route.computeRoadSurfaceHeight(aheadFrame, 0);
      this.climaxHorizonGroup.visible = true;
      this.climaxHorizonGroup.position.set(
        aheadFrame.x - renderOrigin.x,
        roadY - renderOrigin.y,
        aheadFrame.z - renderOrigin.z,
      );
      this.climaxHorizonGroup.rotation.y = Math.atan2(aheadFrame.tx, aheadFrame.tz);
      const gentlePulse = 0.86 + Math.sin(timeS * 1.4) * 0.14; // Slow, never rapid flashing
      this.climaxRingMat.opacity = Math.min(0.46, climax * 0.48 * gentlePulse);
      this.climaxPointLight.intensity = climax * 38 * gentlePulse;
      for (let i = 0; i < this.climaxRingMeshes.length; i++) {
        this.climaxRingMeshes[i].rotation.z = Math.sin(timeS * 0.45 + i * 1.2) * 0.06 * climax;
      }
    } else {
      this.climaxHorizonGroup.visible = false;
      this.climaxRingMat.opacity = 0;
      this.climaxPointLight.intensity = 0;
    }
  }

  public clearAll(): void {
    for (const [, inst] of this.activeOutdoor.entries()) {
      this.worldRoot.remove(inst.group);
      for (const m of inst.materials) {
        m.dispose();
      }
    }
    this.activeOutdoor.clear();
    this.mirrorOverlayMesh.visible = false;
    this.mirrorOverlayMat.opacity = 0;
    this.backseatPresenceGroup.visible = false;
    this.backseatPresenceMat.opacity = 0;
    this.climaxHorizonGroup.visible = false;
    this.climaxRingMat.opacity = 0;
    this.climaxPointLight.intensity = 0;
  }

  public getActiveCount(): number {
    let count = this.activeOutdoor.size;
    if (this.mirrorOverlayMesh.visible) count += 1;
    if (this.backseatPresenceGroup.visible) count += 1;
    return count;
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.clearAll();

    this.sharedGeos.coatGeo.dispose();
    this.sharedGeos.shoulderGeo.dispose();
    this.sharedGeos.collarGeo.dispose();
    this.sharedGeos.headGeo.dispose();
    this.sharedGeos.armGeo.dispose();
    this.sharedGeos.legGeo.dispose();
    this.sharedGeos.mistBaseGeo.dispose();

    this.mirrorOverlayMesh.geometry.dispose();
    this.mirrorOverlayMat.dispose();
    this.mirrorAnomalyTex.dispose();

    this.backseatPresenceMat.dispose();

    if (this.climaxRingMeshes.length > 0) {
      this.climaxRingMeshes[0].geometry.dispose();
    }
    this.climaxRingMat.dispose();
  }
}
