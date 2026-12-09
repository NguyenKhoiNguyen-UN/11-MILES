import * as THREE from 'three';
import type { EpilogueEvaluation } from '../story/endingDirector';
import type { OpeningEvaluation } from '../story/openingStoryboard';
import type { PrepItemId } from '../story/phase02Data';
import type { PreparationState } from '../story/preparationState';
import { createInitialCockpitState, type CockpitState } from '../vehicle/cockpitState';
import {
  VehicleAssetAdapter,
  type VehicleAssetLoadReport,
  type VehicleAssetSource,
} from '../vehicle/vehicleAssetAdapter';
import { createVehiclePhysicsState, type VehiclePhysicsState } from '../vehicle/vehiclePhysics';
import { createPrepTextures, type PrepTextureSet } from './prepTextures';

export interface AABBCollider {
  id: string;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  active: boolean;
}

export type PrepInteractableKind =
  | 'door'
  | 'item'
  | 'lore'
  | 'vehicle_enter'
  | 'fuel_pump'
  | 'attendant'
  | 'departure_gate';

export interface PrepInteractable {
  id: string;
  kind: PrepInteractableKind;
  labelEn: string;
  labelVi: string;
  position: THREE.Vector3;
  radius: number;
  itemId?: PrepItemId;
  loreId?: string;
  doorId?: 'house_garage' | 'store_front';
}

export interface PrepVehicleTransform {
  x: number;
  z: number;
  yaw: number;
  steerAngle: number;
  wheelSpin: number;
  headlightsOn: boolean;
}

const RAIN_COUNT = 260;
const PINE_COUNT = 68;
const _dummy = new THREE.Object3D();

/**
 * High-craft 3D Opening Cinematic & Interactive Preparation World (Phase 02).
 * Uses the EngineFacade's single shared WebGLRenderer and RoomEnvironment map — never creates a second context.
 */
export class PrepScene3D {
  public readonly scene: THREE.Scene;
  public readonly camera: THREE.PerspectiveCamera;
  public readonly colliders: AABBCollider[] = [];
  public readonly interactables: PrepInteractable[] = [];

  private readonly renderer: THREE.WebGLRenderer;
  private readonly textures: PrepTextureSet;
  private readonly disposables: Array<THREE.BufferGeometry | THREE.Material> = [];

  // Dynamic lights & props driven by Opening Storyboard / Preparation state
  private readonly garageLight: THREE.PointLight;
  private readonly garageTubeMat: THREE.MeshStandardMaterial;
  private readonly monitorScreenMat: THREE.MeshStandardMaterial;
  private readonly keysPropGroup: THREE.Group;
  private readonly keysBasePos = new THREE.Vector3(8.05, 0.81, -3.25);
  private readonly factoryWalker: THREE.Group;
  private readonly houseDoorPivot: THREE.Group;
  private readonly storeDoorPivot: THREE.Group;
  private readonly attendantGroup: THREE.Group;
  private readonly fog: THREE.FogExp2;
  private readonly beaconLight: THREE.PointLight;
  private readonly beaconLensMat: THREE.MeshStandardMaterial;

  // Authoritative Volvo 240 vehicle adapter shared across Menu, Opening, Preparation, Station, Departure & Epilogue
  public readonly vehicleGroup: THREE.Group;
  public readonly vehicleAdapter: VehicleAssetAdapter;
  private readonly prepVehiclePhysics: VehiclePhysicsState;
  private readonly prepVehicleCockpit: CockpitState;
  private readonly cabinSlotVisuals = new Map<PrepItemId, THREE.Object3D>();
  private fuelDoorOpenAnim = 0;

  // Collectible world item meshes (hidden once picked up)
  private readonly worldItemMeshes = new Map<PrepItemId, THREE.Object3D>();

  // Instanced rain & roadside pines
  private readonly rainInst: THREE.InstancedMesh;
  private readonly rainData: Array<{ x: number; y: number; z: number; speed: number }> = [];
  private elapsed = 0;

  constructor(
    renderer: THREE.WebGLRenderer,
    envTexture: THREE.Texture,
    aspect: number,
    isSoftwareGl: boolean,
  ) {
    this.renderer = renderer;
    this.textures = createPrepTextures(renderer);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#091019');
    this.fog = new THREE.FogExp2('#0b131d', 0.015);
    this.scene.fog = this.fog;
    this.scene.environment = envTexture;
    this.scene.environmentIntensity = 0.24;

    this.camera = new THREE.PerspectiveCamera(64, aspect, 0.08, 180);

    // Base nocturnal overcast hemisphere + faint blue-slate moonlight rim
    const hemi = new THREE.HemisphereLight(0x3b5373, 0x16191e, 0.42);
    this.scene.add(hemi);

    const moon = new THREE.DirectionalLight(0x7ca2cc, 0.48);
    moon.position.set(16, 32, 24);
    if (!isSoftwareGl) {
      moon.castShadow = true;
      moon.shadow.mapSize.set(1024, 1024);
      moon.shadow.bias = -0.0005;
    }
    this.scene.add(moon);

    // 1. Build Factory Exterior Stage (x ≈ -110, z ≈ 0)
    this.factoryWalker = this.buildFactoryStage();

    // 2. Build Daniel's House (Exterior + Garage + Living/Desk + Kitchen + Bedroom)
    const houseRefs = this.buildHouseAndGarage();
    this.garageLight = houseRefs.garageLight;
    this.garageTubeMat = houseRefs.garageTubeMat;
    this.monitorScreenMat = houseRefs.monitorScreenMat;
    this.keysPropGroup = houseRefs.keysPropGroup;
    this.houseDoorPivot = houseRefs.houseDoorPivot;

    // 3. Mount Authoritative Unified Volvo 240 Asset (zero legacy prototype sedan!)
    this.vehicleGroup = new THREE.Group();
    this.vehicleGroup.name = 'DanielMiller_Volvo240_PrepRoot';
    this.vehicleAdapter = new VehicleAssetAdapter({
      isSoftwareGl,
      enableSpotlights: true,
    });
    this.prepVehiclePhysics = createVehiclePhysicsState({
      x: 0,
      y: 0,
      z: 0,
      yaw: 0,
      initialSpeedMps: 0,
      fuelL: 20,
    });
    this.prepVehicleCockpit = createInitialCockpitState();
    this.prepVehicleCockpit.ignitionOn = false;
    this.prepVehicleCockpit.electricalPowered = false;
    this.prepVehicleCockpit.headlightsMode = 'off';

    this.vehicleGroup.add(this.vehicleAdapter.root);
    this.mountPrepCabinProps(this.vehicleGroup);
    // Lightweight decoupled box collider for the parked Volvo 240 (4.80m x 1.72m footprint)
    this.addCollider('prop_parked_sedan', -3.16, -1.24, -2.25, 2.65, true);
    this.vehicleGroup.position.set(-2.2, 0, 0.2);
    this.scene.add(this.vehicleGroup);

    // Load authoritative Volvo240.glb through the single shared cache (zero duplicate downloads)
    void this.vehicleAdapter.load();

    // 4. Build Rainy Residential Street, Pinecrest Fuel & Mart, Attendant NPC, and Route 11 Gate
    const streetRefs = this.buildStreetAndStation();
    this.storeDoorPivot = streetRefs.storeDoorPivot;
    this.attendantGroup = streetRefs.attendantGroup;
    this.beaconLight = streetRefs.beaconLight;
    this.beaconLensMat = streetRefs.beaconLensMat;

    // 5. Build Instanced Falling Rain Streaks
    const rainGeo = this.track(new THREE.BoxGeometry(0.014, 0.55, 0.014));
    const rainMat = this.track(
      new THREE.MeshBasicMaterial({
        color: 0xa9c3db,
        transparent: true,
        opacity: 0.34,
        depthWrite: false,
      }),
    );
    this.rainInst = new THREE.InstancedMesh(rainGeo, rainMat, RAIN_COUNT);
    this.rainInst.frustumCulled = false;
    this.scene.add(this.rainInst);
    for (let i = 0; i < RAIN_COUNT; i++) {
      this.rainData.push({
        x: (Math.sin(i * 19.3) * 0.5) * 32,
        y: (i / RAIN_COUNT) * 12,
        z: (Math.cos(i * 31.7) * 0.5) * 32,
        speed: 13 + (i % 7) * 1.4,
      });
    }

    this.registerInteractables();
  }

  private track<T extends THREE.BufferGeometry | THREE.Material>(resource: T): T {
    this.disposables.push(resource);
    return resource;
  }

  private addContactShadow(parent: THREE.Object3D, x: number, y: number, z: number, w: number, d: number): void {
    const geo = this.track(new THREE.PlaneGeometry(w, d));
    geo.rotateX(-Math.PI / 2);
    const mat = this.track(
      new THREE.MeshBasicMaterial({
        map: this.textures.contactShadowTexture,
        transparent: true,
        opacity: 0.72,
        depthWrite: false,
      }),
    );
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(x, y, z);
    parent.add(mesh);
  }

  private addCollider(id: string, minX: number, maxX: number, minZ: number, maxZ: number, active = true): void {
    this.colliders.push({ id, minX, maxX, minZ, maxZ, active });
  }

  public setColliderActive(id: string, active: boolean): void {
    const c = this.colliders.find((entry) => entry.id === id);
    if (c) c.active = active;
  }

  // ---------------------------------------------------------------------------
  // 1. FACTORY EXTERIOR STAGE (00–12s Opening Cinematic)
  // ---------------------------------------------------------------------------
  private buildFactoryStage(): THREE.Group {
    const stage = new THREE.Group();
    stage.position.set(-110, 0, 0);
    this.scene.add(stage);

    const concreteMat = this.track(
      new THREE.MeshStandardMaterial({
        map: this.textures.concreteColor,
        bumpMap: this.textures.concreteBump,
        bumpScale: 0.04,
        roughness: 0.42, // damp rain sheen
        metalness: 0.14,
      }),
    );
    const steelMat = this.track(
      new THREE.MeshStandardMaterial({
        map: this.textures.corrugatedColor,
        bumpMap: this.textures.corrugatedBump,
        bumpScale: 0.08,
        roughness: 0.58,
        metalness: 0.55,
      }),
    );
    const darkMetalMat = this.track(
      new THREE.MeshStandardMaterial({
        color: 0x262c33,
        roughness: 0.52,
        metalness: 0.65,
      }),
    );
    const sodiumBulbMat = this.track(
      new THREE.MeshStandardMaterial({
        color: 0xffd18c,
        emissive: 0xff9f38,
        emissiveIntensity: 3.2,
        roughness: 0.2,
      }),
    );

    // Wet concrete lot
    const yard = new THREE.Mesh(this.track(new THREE.PlaneGeometry(42, 42)), concreteMat);
    yard.rotation.x = -Math.PI / 2;
    yard.position.set(0, 0, 6);
    stage.add(yard);

    // Main factory building facade
    const mainBlock = new THREE.Mesh(this.track(new THREE.BoxGeometry(28, 8.6, 10)), steelMat);
    mainBlock.position.set(0, 4.3, -9.5);
    stage.add(mainBlock);

    // Loading bay recessed doorway & yellow safety bollards
    const doorFrame = new THREE.Mesh(this.track(new THREE.BoxGeometry(4.4, 4.2, 0.5)), darkMetalMat);
    doorFrame.position.set(0, 2.1, -4.4);
    stage.add(doorFrame);

    const doorPanel = new THREE.Mesh(
      this.track(new THREE.BoxGeometry(3.6, 3.8, 0.3)),
      this.track(new THREE.MeshStandardMaterial({ color: 0x1b2128, roughness: 0.72, metalness: 0.4 })),
    );
    doorPanel.position.set(0, 1.9, -4.25);
    stage.add(doorPanel);

    // Clerestory lit industrial windows (dim amber interior)
    const winMat = this.track(
      new THREE.MeshStandardMaterial({
        color: 0x3b352a,
        emissive: 0x996b2e,
        emissiveIntensity: 0.65,
        roughness: 0.2,
      }),
    );
    for (let i = -2; i <= 2; i++) {
      if (i === 0) continue;
      const win = new THREE.Mesh(this.track(new THREE.BoxGeometry(3.1, 1.4, 0.16)), winMat);
      win.position.set(i * 4.8, 5.4, -4.45);
      stage.add(win);
    }

    // Distant smokestack silhouette
    const stack = new THREE.Mesh(this.track(new THREE.CylinderGeometry(0.65, 1.05, 16, 10)), darkMetalMat);
    stack.position.set(9.2, 8.0, -13.2);
    stage.add(stack);

    // Two sodium wall-pack fixtures flanking the bay door (clear of clerestory windows)
    for (const lx of [-2.85, 2.85]) {
      const fixture = new THREE.Mesh(this.track(new THREE.BoxGeometry(0.55, 0.24, 0.38)), darkMetalMat);
      fixture.position.set(lx, 4.35, -4.32);
      stage.add(fixture);
      const bulb = new THREE.Mesh(this.track(new THREE.BoxGeometry(0.42, 0.1, 0.24)), sodiumBulbMat);
      bulb.position.set(lx, 4.21, -4.28);
      stage.add(bulb);
      const pt = new THREE.PointLight(0xffa447, 26, 22, 1.6);
      pt.position.set(lx, 3.9, -3.4);
      stage.add(pt);
    }

    // Overhead exit lamp above doorway
    const exitLight = new THREE.PointLight(0xffb45c, 22, 16, 1.6);
    exitLight.position.set(0, 4.4, -2.5);
    stage.add(exitLight);

    // Chain-link fence posts flanking the wet lot
    const postGeo = this.track(new THREE.CylinderGeometry(0.06, 0.06, 2.8, 6));
    for (let z = -3; z <= 13; z += 4) {
      for (const fx of [-9.5, 9.5]) {
        const post = new THREE.Mesh(postGeo, darkMetalMat);
        post.position.set(fx, 1.4, z);
        stage.add(post);
      }
    }

    // Daniel silhouette carrying cardboard box of personal belongings
    const walker = new THREE.Group();
    const coatMat = this.track(new THREE.MeshStandardMaterial({ color: 0x262e36, roughness: 0.88 }));
    const pantsMat = this.track(new THREE.MeshStandardMaterial({ color: 0x1b1e23, roughness: 0.92 }));
    const skinMat = this.track(new THREE.MeshStandardMaterial({ color: 0x9c7b66, roughness: 0.78 }));
    const boxMat = this.track(new THREE.MeshStandardMaterial({ color: 0x8f6b47, roughness: 0.9 }));

    const legL = new THREE.Mesh(this.track(new THREE.CylinderGeometry(0.09, 0.08, 0.88, 8)), pantsMat);
    legL.position.set(-0.12, 0.44, 0);
    const legR = new THREE.Mesh(this.track(new THREE.CylinderGeometry(0.09, 0.08, 0.88, 8)), pantsMat);
    legR.position.set(0.12, 0.44, 0);
    const torso = new THREE.Mesh(this.track(new THREE.BoxGeometry(0.46, 0.68, 0.26)), coatMat);
    torso.position.set(0, 1.18, 0);
    const head = new THREE.Mesh(this.track(new THREE.SphereGeometry(0.13, 12, 10)), skinMat);
    head.position.set(0, 1.66, 0.02);
    const hair = new THREE.Mesh(
      this.track(new THREE.SphereGeometry(0.135, 10, 8, 0, Math.PI * 2, 0, Math.PI * 0.58)),
      this.track(new THREE.MeshStandardMaterial({ color: 0x1e1814, roughness: 0.9 })),
    );
    hair.position.set(0, 1.68, 0.01);

    // Arms holding cardboard box in front
    const armGeo = this.track(new THREE.CylinderGeometry(0.06, 0.055, 0.52, 8));
    const armL = new THREE.Mesh(armGeo, coatMat);
    armL.position.set(-0.25, 1.12, 0.16);
    armL.rotation.x = Math.PI / 3;
    const armR = new THREE.Mesh(armGeo, coatMat);
    armR.position.set(0.25, 1.12, 0.16);
    armR.rotation.x = Math.PI / 3;

    // Cardboard box + ceramic mug + manila folder poking out
    const box = new THREE.Mesh(this.track(new THREE.BoxGeometry(0.46, 0.32, 0.34)), boxMat);
    box.position.set(0, 1.06, 0.34);
    const mug = new THREE.Mesh(
      this.track(new THREE.CylinderGeometry(0.045, 0.045, 0.11, 10)),
      this.track(new THREE.MeshStandardMaterial({ color: 0xd9d4c7, roughness: 0.35 })),
    );
    mug.position.set(-0.11, 1.24, 0.34);
    const folder = new THREE.Mesh(
      this.track(new THREE.BoxGeometry(0.18, 0.14, 0.03)),
      this.track(new THREE.MeshStandardMaterial({ color: 0xd4b679, roughness: 0.85 })),
    );
    folder.position.set(0.09, 1.25, 0.32);
    folder.rotation.z = -0.15;

    walker.add(legL, legR, torso, head, hair, armL, armR, box, mug, folder);
    this.addContactShadow(walker, 0, 0.015, 0, 0.9, 0.9);
    walker.position.set(0.2, 0, 0.6);
    stage.add(walker);

    // Subtle key light highlighting Daniel's cardboard box in rain
    const walkFill = new THREE.PointLight(0xd9e4f2, 6, 10, 1.5);
    walkFill.position.set(1.5, 2.4, 5.5);
    stage.add(walkFill);

    return walker;
  }

  // ---------------------------------------------------------------------------
  // 2. DANIEL'S HOUSE & ATTACHED GARAGE (Exterior + Walkable Interior)
  // ---------------------------------------------------------------------------
  private buildHouseAndGarage(): {
    garageLight: THREE.PointLight;
    garageTubeMat: THREE.MeshStandardMaterial;
    monitorScreenMat: THREE.MeshStandardMaterial;
    keysPropGroup: THREE.Group;
    houseDoorPivot: THREE.Group;
  } {
    const root = new THREE.Group();
    this.scene.add(root);

    const plasterMat = this.track(
      new THREE.MeshStandardMaterial({
        map: this.textures.plasterColor,
        bumpMap: this.textures.plasterBump,
        bumpScale: 0.03,
        roughness: 0.88,
        metalness: 0.02,
      }),
    );
    const sidingMat = this.track(
      new THREE.MeshStandardMaterial({
        map: this.textures.sidingColor,
        bumpMap: this.textures.sidingBump,
        bumpScale: 0.06,
        roughness: 0.82,
        metalness: 0.04,
      }),
    );
    const woodFloorMat = this.track(
      new THREE.MeshStandardMaterial({
        map: this.textures.woodFloorColor,
        bumpMap: this.textures.woodFloorBump,
        bumpScale: 0.035,
        roughness: 0.64,
        metalness: 0.04,
      }),
    );
    const concreteMat = this.track(
      new THREE.MeshStandardMaterial({
        map: this.textures.concreteColor,
        bumpMap: this.textures.concreteBump,
        bumpScale: 0.045,
        roughness: 0.82,
        metalness: 0.06,
      }),
    );
    const darkWoodMat = this.track(
      new THREE.MeshStandardMaterial({
        color: 0x3a281c,
        roughness: 0.68,
        metalness: 0.05,
      }),
    );
    const trimMat = this.track(
      new THREE.MeshStandardMaterial({
        color: 0xc9c2b2,
        roughness: 0.78,
      }),
    );
    const fabricMat = this.track(
      new THREE.MeshStandardMaterial({
        color: 0x393c42,
        roughness: 0.94,
      }),
    );
    const metalMat = this.track(
      new THREE.MeshStandardMaterial({
        color: 0x3b4047,
        roughness: 0.36,
        metalness: 0.74,
      }),
    );
    const ceilingMat = this.track(
      new THREE.MeshStandardMaterial({
        color: 0x393732,
        roughness: 0.92,
      }),
    );

    // --- Floors ---
    // Garage concrete floor (x = -5.5..+1.5, z = -4.2..+5.4)
    const garageFloor = new THREE.Mesh(this.track(new THREE.PlaneGeometry(7.0, 9.6)), concreteMat);
    garageFloor.rotation.x = -Math.PI / 2;
    garageFloor.position.set(-2.0, 0.01, 0.6);
    root.add(garageFloor);

    // Living + Kitchen + Bedroom oak floor (x = +1.5..+9.5, z = -4.2..+7.5)
    const houseFloor = new THREE.Mesh(this.track(new THREE.PlaneGeometry(8.0, 11.7)), woodFloorMat);
    houseFloor.rotation.x = -Math.PI / 2;
    houseFloor.position.set(5.5, 0.02, 1.65);
    root.add(houseFloor);

    // Ceilings
    const garageCeil = new THREE.Mesh(this.track(new THREE.PlaneGeometry(7.0, 9.6)), ceilingMat);
    garageCeil.rotation.x = Math.PI / 2;
    garageCeil.position.set(-2.0, 3.15, 0.6);
    root.add(garageCeil);

    const houseCeil = new THREE.Mesh(this.track(new THREE.PlaneGeometry(8.0, 11.7)), ceilingMat);
    houseCeil.rotation.x = Math.PI / 2;
    houseCeil.position.set(5.5, 3.15, 1.65);
    root.add(houseCeil);

    // Pitched roof exterior silhouette (critical for 25-35s exterior house shot!)
    const roofMat = this.track(
      new THREE.MeshStandardMaterial({ color: 0x20242a, roughness: 0.9, metalness: 0.06 }),
    );
    const roofPeak = new THREE.Mesh(this.track(new THREE.ConeGeometry(10.8, 2.7, 4)), roofMat);
    roofPeak.rotation.y = Math.PI / 4;
    roofPeak.scale.set(1.15, 1.0, 0.92);
    roofPeak.position.set(2.0, 4.5, 1.7);
    root.add(roofPeak);

    // Helper to place solid walls + matching AABB collider
    const addWall = (
      id: string,
      x: number,
      z: number,
      w: number,
      d: number,
      mat: THREE.Material = plasterMat,
      h = 3.15,
      collide = true,
    ) => {
      const mesh = new THREE.Mesh(this.track(new THREE.BoxGeometry(w, h, d)), mat);
      mesh.position.set(x, h / 2, z);
      root.add(mesh);
      if (collide) {
        this.addCollider(id, x - w / 2, x + w / 2, z - d / 2, z + d / 2, true);
      }
    };

    // Exterior & Interior Perimeter Walls
    // Back wall (z = -4.2)
    addWall('wall_back', 2.0, -4.2, 15.2, 0.24, plasterMat);
    // Exterior cladding behind back wall
    addWall('wall_back_ext', 2.0, -4.35, 15.4, 0.1, sidingMat, 3.2, false);
    // Left garage wall (x = -5.5)
    addWall('wall_garage_left', -5.5, 0.6, 0.24, 9.8, plasterMat);
    addWall('wall_garage_left_ext', -5.66, 0.6, 0.1, 10.0, sidingMat, 3.2, false);
    // Right house wall (x = +9.5)
    addWall('wall_house_right', 9.5, 1.65, 0.24, 11.9, plasterMat);
    addWall('wall_house_right_ext', 9.66, 1.65, 0.1, 12.1, sidingMat, 3.2, false);
    // Front house wall (z = +7.5) with glowing front windows
    addWall('wall_house_front', 5.5, 7.5, 8.2, 0.24, sidingMat);
    // Garage front piers flanking open driveway bay (x = -5.5..+1.5 at z = +5.4)
    addWall('wall_garage_pier_l', -4.85, 5.4, 1.3, 0.28, sidingMat);
    addWall('wall_garage_pier_r', 0.85, 5.4, 1.3, 0.28, sidingMat);
    // Garage header above opening
    const garHeader = new THREE.Mesh(this.track(new THREE.BoxGeometry(4.6, 0.72, 0.3)), sidingMat);
    garHeader.position.set(-2.0, 2.8, 5.4);
    root.add(garHeader);
    // Rolled-up garage door slats tucked neatly under header
    const rolledDoor = new THREE.Mesh(this.track(new THREE.BoxGeometry(4.4, 0.24, 0.42)), trimMat);
    rolledDoor.position.set(-2.0, 2.48, 5.2);
    root.add(rolledDoor);

    // Dividing wall between Garage and House (x = +1.5) with doorway gap z = -2.2..-1.0
    addWall('wall_div_back', 1.5, -3.2, 0.22, 2.0, plasterMat);
    addWall('wall_div_front', 1.5, 3.25, 0.22, 8.5, plasterMat);
    const doorLintel = new THREE.Mesh(this.track(new THREE.BoxGeometry(0.24, 0.9, 1.3)), plasterMat);
    doorLintel.position.set(1.5, 2.7, -1.6);
    root.add(doorLintel);

    // Openable Wooden Door between Garage and Living Room (hinged at z = -2.18)
    const houseDoorPivot = new THREE.Group();
    houseDoorPivot.position.set(1.5, 0, -2.18);
    const doorLeaf = new THREE.Mesh(this.track(new THREE.BoxGeometry(0.08, 2.2, 1.14)), darkWoodMat);
    doorLeaf.position.set(0, 1.1, 0.57);
    const doorKnobL = new THREE.Mesh(this.track(new THREE.SphereGeometry(0.04, 8, 8)), metalMat);
    doorKnobL.position.set(-0.07, 1.02, 1.0);
    const doorKnobR = new THREE.Mesh(this.track(new THREE.SphereGeometry(0.04, 8, 8)), metalMat);
    doorKnobR.position.set(0.07, 1.02, 1.0);
    houseDoorPivot.add(doorLeaf, doorKnobL, doorKnobR);
    root.add(houseDoorPivot);
    this.addCollider('door_house_garage', 1.35, 1.65, -2.2, -1.0, true);

    // Partial room dividers for Kitchen & Bedroom Alcove (with wide walkable openings)
    addWall('wall_kitchen_div', 6.0, 5.8, 0.18, 3.4, plasterMat);
    addWall('wall_living_arch_l', 2.4, 3.2, 1.8, 0.18, plasterMat);
    addWall('wall_living_arch_r', 8.3, 3.2, 2.4, 0.18, plasterMat);

    // --- Front Porch & Illuminated Exterior Windows (Hero for 25–35s Shot!) ---
    const porchDeck = new THREE.Mesh(this.track(new THREE.BoxGeometry(7.2, 0.22, 2.2)), darkWoodMat);
    porchDeck.position.set(5.4, 0.11, 8.65);
    root.add(porchDeck);

    const porchRoof = new THREE.Mesh(this.track(new THREE.BoxGeometry(7.6, 0.16, 2.5)), roofMat);
    porchRoof.position.set(5.4, 2.95, 8.7);
    porchRoof.rotation.x = 0.08;
    root.add(porchRoof);

    for (const px of [2.1, 4.4, 6.6, 8.7]) {
      const col = new THREE.Mesh(this.track(new THREE.BoxGeometry(0.14, 2.75, 0.14)), trimMat);
      col.position.set(px, 1.5, 9.6);
      root.add(col);
    }

    // Front entry door exterior detail + warm porch lantern
    const frontDoorExt = new THREE.Mesh(this.track(new THREE.BoxGeometry(1.08, 2.15, 0.12)), darkWoodMat);
    frontDoorExt.position.set(5.5, 1.25, 7.62);
    root.add(frontDoorExt);

    const porchLantern = new THREE.Mesh(
      this.track(new THREE.BoxGeometry(0.22, 0.34, 0.22)),
      this.track(
        new THREE.MeshStandardMaterial({
          color: 0xffe4b3,
          emissive: 0xffa642,
          emissiveIntensity: 2.8,
          roughness: 0.2,
        }),
      ),
    );
    porchLantern.position.set(6.35, 2.15, 7.72);
    root.add(porchLantern);
    const porchLight = new THREE.PointLight(0xffa94d, 22, 18, 1.5);
    porchLight.position.set(6.1, 2.15, 8.4);
    root.add(porchLight);

    // Warm lit house windows visible from outside in the rain
    const warmWindowMat = this.track(
      new THREE.MeshStandardMaterial({
        color: 0xffd596,
        emissive: 0xe69c45,
        emissiveIntensity: 1.45,
        roughness: 0.18,
      }),
    );
    for (const wx of [3.2, 7.8]) {
      const frame = new THREE.Mesh(this.track(new THREE.BoxGeometry(1.58, 1.28, 0.12)), trimMat);
      frame.position.set(wx, 1.65, 7.64);
      const glass = new THREE.Mesh(this.track(new THREE.BoxGeometry(1.38, 1.08, 0.14)), warmWindowMat);
      glass.position.set(wx, 1.65, 7.66);
      const mullionV = new THREE.Mesh(this.track(new THREE.BoxGeometry(0.05, 1.08, 0.16)), trimMat);
      mullionV.position.set(wx, 1.65, 7.67);
      const mullionH = new THREE.Mesh(this.track(new THREE.BoxGeometry(1.38, 0.05, 0.16)), trimMat);
      mullionH.position.set(wx, 1.65, 7.67);
      root.add(frame, glass, mullionV, mullionH);
    }

    // Wet front lawn & walkway + mailbox
    const lawnMat = this.track(
      new THREE.MeshStandardMaterial({ color: 0x162218, roughness: 0.94, metalness: 0.02 }),
    );
    const lawn = new THREE.Mesh(this.track(new THREE.PlaneGeometry(58, 130)), lawnMat);
    lawn.rotation.x = -Math.PI / 2;
    lawn.position.set(4, -0.02, 54);
    root.add(lawn);

    const driveway = new THREE.Mesh(this.track(new THREE.PlaneGeometry(4.6, 12.5)), concreteMat);
    driveway.rotation.x = -Math.PI / 2;
    driveway.position.set(-2.2, 0.015, 11.2);
    root.add(driveway);

    // --- GARAGE PROPS & OVERHEAD FLUORESCENT ---
    const garageTubeMat = this.track(
      new THREE.MeshStandardMaterial({
        color: 0xe6f3f7,
        emissive: 0xcbe8f5,
        emissiveIntensity: 2.2,
        roughness: 0.25,
      }),
    );
    const fixtureBar = new THREE.Mesh(this.track(new THREE.BoxGeometry(1.8, 0.08, 0.28)), metalMat);
    fixtureBar.position.set(-2.1, 3.08, 0.2);
    const tube = new THREE.Mesh(this.track(new THREE.CylinderGeometry(0.03, 0.03, 1.65, 8)), garageTubeMat);
    tube.rotation.z = Math.PI / 2;
    tube.position.set(-2.1, 3.01, 0.2);
    root.add(fixtureBar, tube);

    const garageLight = new THREE.PointLight(0xd9edf5, 18, 15, 1.45);
    garageLight.position.set(-2.0, 2.85, 0.4);
    root.add(garageLight);

    // Garage workbench + pegboard + shelves
    const benchTop = new THREE.Mesh(this.track(new THREE.BoxGeometry(0.75, 0.08, 2.6)), darkWoodMat);
    benchTop.position.set(-4.95, 0.92, -1.7);
    const benchBase = new THREE.Mesh(this.track(new THREE.BoxGeometry(0.68, 0.9, 2.45)), metalMat);
    benchBase.position.set(-4.95, 0.45, -1.7);
    root.add(benchTop, benchBase);
    this.addCollider('prop_garage_bench', -5.4, -4.5, -3.05, -0.35, true);

    const redCan = new THREE.Mesh(
      this.track(new THREE.BoxGeometry(0.28, 0.38, 0.18)),
      this.track(new THREE.MeshStandardMaterial({ color: 0x992323, roughness: 0.48, metalness: 0.25 })),
    );
    redCan.position.set(-4.95, 1.15, -2.55);
    root.add(redCan);

    // Collectible Heavy Flashlight on garage workbench
    const flashlightGroup = new THREE.Group();
    const flBody = new THREE.Mesh(
      this.track(new THREE.CylinderGeometry(0.032, 0.03, 0.28, 10)),
      this.track(new THREE.MeshStandardMaterial({ color: 0x1d232b, roughness: 0.35, metalness: 0.8 })),
    );
    flBody.rotation.z = Math.PI / 2;
    const flHead = new THREE.Mesh(
      this.track(new THREE.CylinderGeometry(0.052, 0.034, 0.07, 10)),
      this.track(new THREE.MeshStandardMaterial({ color: 0xc9a35b, roughness: 0.25, metalness: 0.85 })),
    );
    flHead.rotation.z = Math.PI / 2;
    flHead.position.x = 0.16;
    flashlightGroup.add(flBody, flHead);
    flashlightGroup.position.set(-4.85, 1.0, -1.45);
    flashlightGroup.rotation.y = 0.45;
    root.add(flashlightGroup);
    this.worldItemMeshes.set('flashlight', flashlightGroup);

    // --- LIVING ROOM: COFFEE TABLE, OVERDUE BILLS, SOFA, WORK DESK, 2013 PC ---
    // Wool rug
    const rug = new THREE.Mesh(
      this.track(new THREE.PlaneGeometry(3.2, 2.3)),
      this.track(new THREE.MeshStandardMaterial({ color: 0x3b2a25, roughness: 0.96 })),
    );
    rug.rotation.x = -Math.PI / 2;
    rug.position.set(4.6, 0.03, 0.05);
    root.add(rug);

    // Sofa behind coffee table
    const sofaBase = new THREE.Mesh(this.track(new THREE.BoxGeometry(2.15, 0.46, 0.86)), fabricMat);
    sofaBase.position.set(4.6, 0.25, -1.35);
    const sofaBack = new THREE.Mesh(this.track(new THREE.BoxGeometry(2.15, 0.56, 0.22)), fabricMat);
    sofaBack.position.set(4.6, 0.72, -1.68);
    const sofaArmL = new THREE.Mesh(this.track(new THREE.BoxGeometry(0.2, 0.58, 0.86)), fabricMat);
    sofaArmL.position.set(3.6, 0.45, -1.35);
    const sofaArmR = new THREE.Mesh(this.track(new THREE.BoxGeometry(0.2, 0.58, 0.86)), fabricMat);
    sofaArmR.position.set(5.6, 0.45, -1.35);
    root.add(sofaBase, sofaBack, sofaArmL, sofaArmR);
    this.addContactShadow(root, 4.6, 0.035, -1.35, 2.35, 1.05);
    this.addCollider('prop_sofa', 3.45, 5.75, -1.85, -0.88, true);

    // Coffee Table + Readable $28,450 Overdue Bills & $47.50 Bank Slip (Hero for 35–50s!)
    const coffeeTop = new THREE.Mesh(this.track(new THREE.BoxGeometry(1.38, 0.06, 0.78)), darkWoodMat);
    coffeeTop.position.set(4.55, 0.48, 0.15);
    root.add(coffeeTop);
    for (const [lx, lz] of [
      [-0.58, -0.3],
      [0.58, -0.3],
      [-0.58, 0.3],
      [0.58, 0.3],
    ]) {
      const leg = new THREE.Mesh(this.track(new THREE.BoxGeometry(0.06, 0.46, 0.06)), darkWoodMat);
      leg.position.set(4.55 + lx, 0.23, 0.15 + lz);
      root.add(leg);
    }
    this.addContactShadow(root, 4.55, 0.035, 0.15, 1.5, 0.9);
    this.addCollider('prop_coffee_table', 3.85, 5.25, -0.25, 0.55, true);

    const billsSheet = new THREE.Mesh(
      this.track(new THREE.PlaneGeometry(0.56, 0.56)),
      this.track(
        new THREE.MeshStandardMaterial({
          map: this.textures.billsTexture,
          roughness: 0.92,
        }),
      ),
    );
    billsSheet.rotation.x = -Math.PI / 2;
    billsSheet.rotation.z = -0.08;
    billsSheet.position.set(4.52, 0.515, 0.14);
    root.add(billsSheet);

    // Red overdue envelope stack beside bills
    const envMat = this.track(new THREE.MeshStandardMaterial({ color: 0x8f2929, roughness: 0.88 }));
    for (let i = 0; i < 3; i++) {
      const env = new THREE.Mesh(this.track(new THREE.BoxGeometry(0.24, 0.012, 0.13)), envMat);
      env.position.set(4.94, 0.518 + i * 0.013, 0.24 - i * 0.02);
      env.rotation.y = 0.22 - i * 0.14;
      root.add(env);
    }

    // Warm living room lamp casting tungsten glow over coffee table & bills
    const floorLampPole = new THREE.Mesh(this.track(new THREE.CylinderGeometry(0.02, 0.025, 1.65, 8)), metalMat);
    floorLampPole.position.set(2.85, 0.82, -0.8);
    const floorLampShade = new THREE.Mesh(
      this.track(new THREE.CylinderGeometry(0.14, 0.24, 0.28, 14, 1, true)),
      this.track(
        new THREE.MeshStandardMaterial({
          color: 0xe6cfa8,
          emissive: 0xd99242,
          emissiveIntensity: 1.25,
          side: THREE.DoubleSide,
          roughness: 0.7,
        }),
      ),
    );
    floorLampShade.position.set(2.85, 1.64, -0.8);
    root.add(floorLampPole, floorLampShade);

    const livingLight = new THREE.PointLight(0xffb86b, 14, 11, 1.5);
    livingLight.position.set(4.1, 1.9, 0.25);
    root.add(livingLight);

    // --- WORK DESK & 2013 COMPUTER MONITOR (Hero for 12–25s, 50–75s, 75–88s) ---
    const deskTop = new THREE.Mesh(this.track(new THREE.BoxGeometry(2.6, 0.07, 0.92)), darkWoodMat);
    deskTop.position.set(7.35, 0.76, -3.55);
    const deskDrawerL = new THREE.Mesh(this.track(new THREE.BoxGeometry(0.48, 0.73, 0.82)), darkWoodMat);
    deskDrawerL.position.set(6.32, 0.37, -3.55);
    const deskDrawerR = new THREE.Mesh(this.track(new THREE.BoxGeometry(0.48, 0.73, 0.82)), darkWoodMat);
    deskDrawerR.position.set(8.38, 0.37, -3.55);
    root.add(deskTop, deskDrawerL, deskDrawerR);
    this.addCollider('prop_work_desk', 6.0, 8.75, -4.05, -3.05, true);

    // 2013 Flat LCD Monitor + Bezel + Stand + Keyboard + PC Tower
    const pcPlasticMat = this.track(new THREE.MeshStandardMaterial({ color: 0x1b1e23, roughness: 0.55 }));
    const monitorStand = new THREE.Mesh(this.track(new THREE.BoxGeometry(0.28, 0.03, 0.22)), pcPlasticMat);
    monitorStand.position.set(7.05, 0.81, -3.65);
    const monitorNeck = new THREE.Mesh(this.track(new THREE.BoxGeometry(0.08, 0.24, 0.06)), pcPlasticMat);
    monitorNeck.position.set(7.05, 0.95, -3.68);
    const monitorFrame = new THREE.Mesh(this.track(new THREE.BoxGeometry(0.84, 0.54, 0.06)), pcPlasticMat);
    monitorFrame.position.set(7.05, 1.24, -3.58);
    const monitorScreenMat = this.track(
      new THREE.MeshStandardMaterial({
        map: this.textures.forumScreenTexture,
        emissive: 0x8db6db,
        emissiveMap: this.textures.forumScreenTexture,
        emissiveIntensity: 1.15,
        roughness: 0.22,
      }),
    );
    const monitorScreen = new THREE.Mesh(this.track(new THREE.PlaneGeometry(0.76, 0.47)), monitorScreenMat);
    monitorScreen.position.set(7.05, 1.24, -3.545);
    const keyboard = new THREE.Mesh(this.track(new THREE.BoxGeometry(0.48, 0.025, 0.16)), pcPlasticMat);
    keyboard.position.set(7.05, 0.81, -3.28);
    const pcTower = new THREE.Mesh(this.track(new THREE.BoxGeometry(0.22, 0.46, 0.48)), pcPlasticMat);
    pcTower.position.set(6.25, 1.03, -3.65);
    root.add(monitorStand, monitorNeck, monitorFrame, monitorScreen, keyboard, pcTower);

    // Green banker's lamp on desk (base + brass stem + green shade)
    const brassMat = this.track(
      new THREE.MeshStandardMaterial({ color: 0xb89347, roughness: 0.28, metalness: 0.85 }),
    );
    const lampBase = new THREE.Mesh(this.track(new THREE.CylinderGeometry(0.08, 0.1, 0.04, 10)), brassMat);
    lampBase.position.set(8.35, 0.81, -3.68);
    const lampStem = new THREE.Mesh(this.track(new THREE.CylinderGeometry(0.015, 0.018, 0.3, 8)), brassMat);
    lampStem.position.set(8.35, 0.97, -3.68);
    const lampShade = new THREE.Mesh(
      this.track(new THREE.BoxGeometry(0.24, 0.1, 0.14)),
      this.track(
        new THREE.MeshStandardMaterial({
          color: 0x1e6b46,
          emissive: 0x2a7d4e,
          emissiveIntensity: 0.65,
          roughness: 0.25,
        }),
      ),
    );
    lampShade.position.set(8.35, 1.12, -3.64);
    root.add(lampBase, lampStem, lampShade);
    const deskLight = new THREE.PointLight(0xffc97d, 10, 6.5, 1.6);
    deskLight.position.set(7.85, 1.45, -3.15);
    root.add(deskLight);

    // Wall Calendar: OCTOBER 2013
    const calendar = new THREE.Mesh(
      this.track(new THREE.PlaneGeometry(0.46, 0.58)),
      this.track(new THREE.MeshStandardMaterial({ map: this.textures.calendarTexture, roughness: 0.9 })),
    );
    calendar.position.set(8.48, 1.62, -4.06);
    root.add(calendar);

    // Desk bills copy + Collectible Wallet + Handwritten Notes + Family Photo + Animated Car Keys
    const deskPaper = new THREE.Mesh(
      this.track(new THREE.PlaneGeometry(0.32, 0.32)),
      this.track(new THREE.MeshStandardMaterial({ map: this.textures.billsTexture, roughness: 0.92 })),
    );
    deskPaper.rotation.x = -Math.PI / 2;
    deskPaper.rotation.z = 0.12;
    deskPaper.position.set(7.65, 0.798, -3.45);
    root.add(deskPaper);

    // Car Keys prop (lifted smoothly during 81-87s, then hidden in prep since Daniel carries them)
    const keysPropGroup = new THREE.Group();
    const keyRing = new THREE.Mesh(
      this.track(new THREE.TorusGeometry(0.022, 0.004, 6, 14)),
      this.track(new THREE.MeshStandardMaterial({ color: 0xc9b47a, roughness: 0.25, metalness: 0.9 })),
    );
    keyRing.rotation.x = Math.PI / 2;
    const keyBlade = new THREE.Mesh(
      this.track(new THREE.BoxGeometry(0.015, 0.005, 0.075)),
      this.track(new THREE.MeshStandardMaterial({ color: 0xd4b66a, roughness: 0.25, metalness: 0.9 })),
    );
    keyBlade.position.set(0, 0, 0.048);
    const keyFob = new THREE.Mesh(
      this.track(new THREE.BoxGeometry(0.032, 0.01, 0.045)),
      this.track(new THREE.MeshStandardMaterial({ color: 0x1b2126, roughness: 0.6 })),
    );
    keyFob.position.set(0, 0, -0.038);
    keysPropGroup.add(keyRing, keyBlade, keyFob);
    keysPropGroup.position.copy(this.keysBasePos);
    root.add(keysPropGroup);

    // Collectible Wallet on desk
    const walletMesh = new THREE.Mesh(
      this.track(new THREE.BoxGeometry(0.14, 0.028, 0.1)),
      this.track(new THREE.MeshStandardMaterial({ color: 0x45281a, roughness: 0.78 })),
    );
    walletMesh.position.set(7.86, 0.81, -3.26);
    walletMesh.rotation.y = -0.25;
    root.add(walletMesh);
    this.worldItemMeshes.set('wallet', walletMesh);

    // Collectible Handwritten Narrative Notes on desk
    const notesGroup = new THREE.Group();
    const notesPad = new THREE.Mesh(
      this.track(new THREE.BoxGeometry(0.22, 0.018, 0.28)),
      this.track(new THREE.MeshStandardMaterial({ color: 0xe2d9be, roughness: 0.9 })),
    );
    const pen = new THREE.Mesh(
      this.track(new THREE.CylinderGeometry(0.006, 0.006, 0.16, 6)),
      this.track(new THREE.MeshStandardMaterial({ color: 0x1a3047, roughness: 0.4 })),
    );
    pen.rotation.z = Math.PI / 2;
    pen.rotation.y = 0.35;
    pen.position.set(0.04, 0.015, 0.04);
    notesGroup.add(notesPad, pen);
    notesGroup.position.set(6.42, 0.805, -3.26);
    notesGroup.rotation.y = 0.14;
    root.add(notesGroup);
    this.worldItemMeshes.set('narrative_notes', notesGroup);

    // Collectible Framed Family Photograph on desk right side
    const photoGroup = new THREE.Group();
    const photoFrame = new THREE.Mesh(this.track(new THREE.BoxGeometry(0.22, 0.24, 0.025)), darkWoodMat);
    const photoPic = new THREE.Mesh(
      this.track(new THREE.PlaneGeometry(0.18, 0.2)),
      this.track(new THREE.MeshStandardMaterial({ map: this.textures.familyPhotoTexture, roughness: 0.5 })),
    );
    photoPic.position.z = 0.014;
    photoGroup.add(photoFrame, photoPic);
    photoGroup.position.set(8.42, 0.915, -3.32);
    photoGroup.rotation.y = -0.45;
    photoGroup.rotation.x = -0.14;
    root.add(photoGroup);
    this.worldItemMeshes.set('family_photo', photoGroup);

    // --- KITCHEN NOOK (x = 1.5..6.0, z = 3.2..7.5) ---
    const counter = new THREE.Mesh(this.track(new THREE.BoxGeometry(3.2, 0.88, 0.68)), darkWoodMat);
    counter.position.set(4.1, 0.44, 7.0);
    const fridge = new THREE.Mesh(
      this.track(new THREE.BoxGeometry(0.82, 1.88, 0.78)),
      this.track(new THREE.MeshStandardMaterial({ color: 0xc2c5c2, roughness: 0.36, metalness: 0.2 })),
    );
    fridge.position.set(2.15, 0.94, 6.95);
    const kitchenTable = new THREE.Mesh(this.track(new THREE.BoxGeometry(1.15, 0.76, 0.78)), darkWoodMat);
    kitchenTable.position.set(3.85, 0.38, 5.15);
    root.add(counter, fridge, kitchenTable);
    this.addCollider('prop_kitchen_counter', 1.7, 5.8, 6.55, 7.45, true);
    this.addCollider('prop_kitchen_table', 3.25, 4.45, 4.75, 5.55, true);

    const kitchenLight = new THREE.PointLight(0xffd29e, 10, 9, 1.5);
    kitchenLight.position.set(3.8, 2.7, 5.3);
    root.add(kitchenLight);

    // Collectible Bottled Water on kitchen table
    const waterBottle = new THREE.Mesh(
      this.track(new THREE.CylinderGeometry(0.042, 0.045, 0.24, 10)),
      this.track(
        new THREE.MeshStandardMaterial({
          color: 0x89c4e1,
          transparent: true,
          opacity: 0.78,
          roughness: 0.14,
        }),
      ),
    );
    waterBottle.position.set(3.85, 0.88, 5.15);
    root.add(waterBottle);
    this.worldItemMeshes.set('water_bottle', waterBottle);

    // --- BEDROOM ALCOVE (x = 6.0..9.5, z = 3.2..7.5) ---
    const bedFrame = new THREE.Mesh(this.track(new THREE.BoxGeometry(1.45, 0.46, 2.05)), darkWoodMat);
    bedFrame.position.set(8.45, 0.24, 5.95);
    const mattress = new THREE.Mesh(
      this.track(new THREE.BoxGeometry(1.36, 0.22, 1.95)),
      this.track(new THREE.MeshStandardMaterial({ color: 0x35434f, roughness: 0.92 })),
    );
    mattress.position.set(8.45, 0.56, 5.95);
    const pillow = new THREE.Mesh(
      this.track(new THREE.BoxGeometry(0.68, 0.14, 0.42)),
      this.track(new THREE.MeshStandardMaterial({ color: 0xbcb8ad, roughness: 0.95 })),
    );
    pillow.position.set(8.45, 0.72, 6.65);
    root.add(bedFrame, mattress, pillow);
    this.addCollider('prop_bed', 7.7, 9.3, 4.9, 7.1, true);

    const bedroomChair = new THREE.Mesh(this.track(new THREE.BoxGeometry(0.54, 0.48, 0.54)), darkWoodMat);
    bedroomChair.position.set(6.65, 0.24, 4.45);
    root.add(bedroomChair);

    // Collectible Work Jacket draped on bedroom chair
    const jacketMesh = new THREE.Mesh(
      this.track(new THREE.BoxGeometry(0.48, 0.2, 0.46)),
      this.track(new THREE.MeshStandardMaterial({ color: 0x4b4232, roughness: 0.92 })),
    );
    jacketMesh.position.set(6.65, 0.58, 4.45);
    jacketMesh.rotation.y = 0.2;
    root.add(jacketMesh);
    this.worldItemMeshes.set('jacket', jacketMesh);

    const bedLight = new THREE.PointLight(0xffb469, 8, 8, 1.5);
    bedLight.position.set(7.4, 2.3, 5.6);
    root.add(bedLight);

    return {
      garageLight,
      garageTubeMat,
      monitorScreenMat,
      keysPropGroup,
      houseDoorPivot,
    };
  }

  // ---------------------------------------------------------------------------
  // 3. UNIFIED VOLVO 240 CABIN STORAGE PROPS (No Legacy Prototype Vehicle!)
  //    Daniel Miller's vehicle uses VehicleAssetAdapter + shared Volvo240.glb
  //    in ALL scenes (Menu, Opening, House, Garage, Station, Departure, Epilogue).
  // ---------------------------------------------------------------------------
  private mountPrepCabinProps(parent: THREE.Group): void {
    // Visible cabin item props aligned to real Volvo 240 interior coordinates (+Z forward, +X left)
    const cabinPhoto = new THREE.Mesh(
      this.track(new THREE.PlaneGeometry(0.13, 0.15)),
      this.track(
        new THREE.MeshStandardMaterial({
          map: this.textures.familyPhotoTexture,
          side: THREE.DoubleSide,
        }),
      ),
    );
    cabinPhoto.position.set(-0.08, 1.03, 0.56);
    cabinPhoto.rotation.y = Math.PI + 0.18;
    cabinPhoto.visible = false;
    parent.add(cabinPhoto);
    this.cabinSlotVisuals.set('family_photo', cabinPhoto);

    const cabinJacket = new THREE.Mesh(
      this.track(new THREE.BoxGeometry(0.4, 0.14, 0.36)),
      this.track(new THREE.MeshStandardMaterial({ color: 0x4b4232, roughness: 0.92 })),
    );
    cabinJacket.position.set(-0.37, 0.72, -0.14);
    cabinJacket.visible = false;
    parent.add(cabinJacket);
    this.cabinSlotVisuals.set('jacket', cabinJacket);

    const cabinWater = new THREE.Mesh(
      this.track(new THREE.CylinderGeometry(0.032, 0.035, 0.19, 8)),
      this.track(
        new THREE.MeshStandardMaterial({
          color: 0x89c4e1,
          transparent: true,
          opacity: 0.82,
        }),
      ),
    );
    cabinWater.position.set(0.02, 0.78, 0.32);
    cabinWater.visible = false;
    parent.add(cabinWater);
    this.cabinSlotVisuals.set('water_bottle', cabinWater);
  }

  public getVehicleAssetSource(): VehicleAssetSource {
    return this.vehicleAdapter.getSource();
  }

  public getVehicleLoadReport(): VehicleAssetLoadReport {
    return this.vehicleAdapter.getLoadReport();
  }

  private applyPrepVolvoState(options: {
    headlightsOn: boolean;
    steerAngle: number;
    wheelSpin: number;
    fuelL: number;
    inVehicle: boolean;
    refuelingOpen: boolean;
    dt: number;
  }): void {
    const p = this.prepVehiclePhysics;
    const c = this.prepVehicleCockpit;

    p.fuelL = options.fuelL;
    p.frontWheelSteerRad = options.steerAngle * 0.42;
    p.steeringWheelAngleRad = -options.steerAngle * 1.4;
    p.currPose.steerWheelAngleRad = p.steeringWheelAngleRad;
    for (const wid of ['FL', 'FR', 'RL', 'RR'] as const) {
      const steer = wid === 'FL' || wid === 'FR' ? p.frontWheelSteerRad : 0;
      p.wheels[wid].steerAngleRad = steer;
      p.wheels[wid].spinAngleRad = options.wheelSpin;
      p.currPose.wheelSteerRad[wid] = steer;
      p.currPose.wheelSpinRad[wid] = options.wheelSpin;
    }

    c.ignitionOn = options.inVehicle || options.headlightsOn;
    c.electricalPowered = c.ignitionOn;
    c.headlightsMode = options.headlightsOn ? 'low' : 'off';

    const targetFuelDoor = options.refuelingOpen ? 1 : 0;
    this.fuelDoorOpenAnim += (targetFuelDoor - this.fuelDoorOpenAnim) * Math.min(1, Math.max(0.016, options.dt) * 6);
    c.fuelDoorAnim = this.fuelDoorOpenAnim;

    this.vehicleAdapter.applyState(p, c, p.currPose, {
      applyWorldTransform: false,
      headlightFlickerScale: 1,
      rearMirrorThreatGlow: 0,
      elapsedTimeS: this.elapsed,
    });
  }

  // ---------------------------------------------------------------------------
  // 4. RESIDENTIAL STREET, PINECREST FUEL & MART, ATTENDANT & ROUTE 11 GATE
  // ---------------------------------------------------------------------------
  private buildStreetAndStation(): {
    storeDoorPivot: THREE.Group;
    attendantGroup: THREE.Group;
    beaconLight: THREE.PointLight;
    beaconLensMat: THREE.MeshStandardMaterial;
  } {
    const root = new THREE.Group();
    this.scene.add(root);

    const asphaltMat = this.track(
      new THREE.MeshStandardMaterial({
        map: this.textures.asphaltColor,
        bumpMap: this.textures.asphaltBump,
        bumpScale: 0.05,
        roughness: 0.42, // rain-slick sheen
        metalness: 0.16,
      }),
    );
    const concreteMat = this.track(
      new THREE.MeshStandardMaterial({
        map: this.textures.concreteColor,
        bumpMap: this.textures.concreteBump,
        bumpScale: 0.04,
        roughness: 0.72,
      }),
    );
    const poleMat = this.track(new THREE.MeshStandardMaterial({ color: 0x2c3035, roughness: 0.6, metalness: 0.5 }));
    const sodiumMat = this.track(
      new THREE.MeshStandardMaterial({
        color: 0xffdf9e,
        emissive: 0xffa63e,
        emissiveIntensity: 3.0,
        roughness: 0.2,
      }),
    );

    // Main residential street running along x = -2.2 from z = +14 to z = +116
    const road = new THREE.Mesh(this.track(new THREE.PlaneGeometry(8.2, 106)), asphaltMat);
    road.rotation.x = -Math.PI / 2;
    road.position.set(-2.2, 0.02, 65);
    root.add(road);

    // Warm streetlights along street
    for (const sz of [22, 42, 60, 92]) {
      const pole = new THREE.Mesh(this.track(new THREE.CylinderGeometry(0.08, 0.12, 6.2, 8)), poleMat);
      pole.position.set(-7.1, 3.1, sz);
      const arm = new THREE.Mesh(this.track(new THREE.BoxGeometry(1.8, 0.08, 0.08)), poleMat);
      arm.position.set(-6.2, 6.1, sz);
      const lamp = new THREE.Mesh(this.track(new THREE.BoxGeometry(0.42, 0.12, 0.22)), sodiumMat);
      lamp.position.set(-5.4, 6.02, sz);
      root.add(pole, arm, lamp);
      const light = new THREE.PointLight(0xffad52, 22, 22, 1.5);
      light.position.set(-5.2, 5.6, sz);
      root.add(light);
    }

    // Instanced roadside autumn pines framing the street and outskirts
    const trunkGeo = this.track(new THREE.CylinderGeometry(0.16, 0.3, 3.8, 7));
    trunkGeo.translate(0, 1.9, 0);
    const coneGeo = this.track(new THREE.ConeGeometry(2.1, 6.4, 7));
    coneGeo.translate(0, 5.5, 0);
    const trunkInst = new THREE.InstancedMesh(
      trunkGeo,
      this.track(new THREE.MeshStandardMaterial({ color: 0x261d17, roughness: 0.95 })),
      PINE_COUNT,
    );
    const foliageInst = new THREE.InstancedMesh(
      coneGeo,
      this.track(new THREE.MeshStandardMaterial({ color: 0x1a2d21, roughness: 0.88 })),
      PINE_COUNT,
    );
    let idx = 0;
    for (let i = 0; i < PINE_COUNT; i++) {
      const side = i % 2 === 0 ? -1 : 1;
      const z = 18 + (i / PINE_COUNT) * 96;
      // Leave clear space for Pinecrest Gas Station on right side z = 64..89
      if (side > 0 && z > 62 && z < 90) {
        _dummy.position.set(-14 - (i % 5) * 2.5, 0, z);
      } else {
        const x = side < 0 ? -9.5 - (i % 6) * 2.2 : 5.6 + (i % 6) * 2.2;
        _dummy.position.set(x, 0, z);
      }
      _dummy.rotation.set(0, i * 0.7, 0);
      _dummy.scale.setScalar(0.85 + (i % 4) * 0.18);
      _dummy.updateMatrix();
      trunkInst.setMatrixAt(idx, _dummy.matrix);
      foliageInst.setMatrixAt(idx, _dummy.matrix);
      idx++;
    }
    trunkInst.instanceMatrix.needsUpdate = true;
    foliageInst.instanceMatrix.needsUpdate = true;
    root.add(trunkInst, foliageInst);

    // --- PINECREST FUEL & MART (Gas Station + Store at z = 66..88, x = +2..+15) ---
    const forecourt = new THREE.Mesh(this.track(new THREE.PlaneGeometry(14.5, 22)), concreteMat);
    forecourt.rotation.x = -Math.PI / 2;
    forecourt.position.set(8.6, 0.025, 77);
    root.add(forecourt);

    // Illuminated Canopy Roof + Columns + Brand Fascia Sign
    const canopyMat = this.track(new THREE.MeshStandardMaterial({ color: 0x1a3029, roughness: 0.55, metalness: 0.25 }));
    const canopyTop = new THREE.Mesh(this.track(new THREE.BoxGeometry(7.2, 0.58, 12.2)), canopyMat);
    canopyTop.position.set(4.6, 4.45, 76.5);
    root.add(canopyTop);

    // Readable Pinecrest Sign facing approaching driver (-Z) and road (-X)
    const signMat = this.track(
      new THREE.MeshStandardMaterial({
        map: this.textures.stationSignTexture,
        emissive: 0xd9c291,
        emissiveMap: this.textures.stationSignTexture,
        emissiveIntensity: 0.95,
        roughness: 0.3,
      }),
    );
    const signFront = new THREE.Mesh(this.track(new THREE.PlaneGeometry(5.6, 1.35)), signMat);
    signFront.position.set(4.6, 4.48, 70.35);
    signFront.rotation.y = Math.PI; // faces -Z toward approaching car
    const signRoad = new THREE.Mesh(this.track(new THREE.PlaneGeometry(6.8, 1.35)), signMat);
    signRoad.position.set(0.95, 4.48, 76.5);
    signRoad.rotation.y = -Math.PI / 2; // faces -X toward road
    root.add(signFront, signRoad);

    // Two canopy steel pillars
    const canopyColGeo = this.track(new THREE.BoxGeometry(0.42, 4.2, 0.42));
    for (const cz of [73.4, 79.6]) {
      const col = new THREE.Mesh(canopyColGeo, this.track(new THREE.MeshStandardMaterial({ color: 0xd9d2c3, roughness: 0.5 })));
      col.position.set(4.6, 2.1, cz);
      root.add(col);
      this.addCollider(`station_col_${cz}`, 4.3, 4.9, cz - 0.3, cz + 0.3, true);
    }

    // Bright canopy fluorescent under-lights (cold-teal / warm-white contrast against wet night)
    const canopyLight1 = new THREE.PointLight(0xe4f5f0, 32, 22, 1.4);
    canopyLight1.position.set(4.6, 4.0, 74.5);
    const canopyLight2 = new THREE.PointLight(0xe4f5f0, 28, 22, 1.4);
    canopyLight2.position.set(4.6, 4.0, 78.5);
    root.add(canopyLight1, canopyLight2);

    // Concrete Fuel Island + Two Detailed Fuel Pumps (Pump 01 at z = 75.3, Pump 02 at z = 77.8)
    const island = new THREE.Mesh(this.track(new THREE.BoxGeometry(1.3, 0.18, 6.2)), concreteMat);
    island.position.set(4.6, 0.09, 76.5);
    root.add(island);
    const pumpBodyMat = this.track(new THREE.MeshStandardMaterial({ color: 0xc2b9a7, roughness: 0.48, metalness: 0.25 }));
    const pumpAccentMat = this.track(new THREE.MeshStandardMaterial({ color: 0x1c4a3c, roughness: 0.45 }));
    const pumpDisplayMat = this.track(
      new THREE.MeshStandardMaterial({
        color: 0x11241c,
        emissive: 0x3ec98c,
        emissiveIntensity: 1.2,
        roughness: 0.2,
      }),
    );
    for (const pz of [75.3, 77.7]) {
      const pBase = new THREE.Mesh(this.track(new THREE.BoxGeometry(0.68, 1.52, 0.52)), pumpBodyMat);
      pBase.position.set(4.6, 0.94, pz);
      const pHeader = new THREE.Mesh(this.track(new THREE.BoxGeometry(0.74, 0.26, 0.56)), pumpAccentMat);
      pHeader.position.set(4.6, 1.78, pz);
      const pScreen = new THREE.Mesh(this.track(new THREE.PlaneGeometry(0.46, 0.24)), pumpDisplayMat);
      pScreen.position.set(4.25, 1.32, pz);
      pScreen.rotation.y = -Math.PI / 2;
      root.add(pBase, pHeader, pScreen);
    }
    this.addCollider('station_island', 3.9, 5.3, 73.4, 79.6, true);

    // --- CONVENIENCE STORE BUILDING (x = 9.4..15.2, z = 70.5..83.5) ---
    const storeWallMat = this.track(new THREE.MeshStandardMaterial({ color: 0x5c5b54, roughness: 0.85 }));
    const storeBack = new THREE.Mesh(this.track(new THREE.BoxGeometry(0.24, 3.6, 13.0)), storeWallMat);
    storeBack.position.set(15.0, 1.8, 77.0);
    const storeSideN = new THREE.Mesh(this.track(new THREE.BoxGeometry(5.6, 3.6, 0.24)), storeWallMat);
    storeSideN.position.set(12.2, 1.8, 70.6);
    const storeSideS = new THREE.Mesh(this.track(new THREE.BoxGeometry(5.6, 3.6, 0.24)), storeWallMat);
    storeSideS.position.set(12.2, 1.8, 83.4);
    const storeRoof = new THREE.Mesh(this.track(new THREE.BoxGeometry(6.2, 0.35, 13.4)), canopyMat);
    storeRoof.position.set(12.2, 3.7, 77.0);
    const storeFloor = new THREE.Mesh(
      this.track(new THREE.PlaneGeometry(5.6, 12.8)),
      this.track(new THREE.MeshStandardMaterial({ color: 0x706c64, roughness: 0.55 })),
    );
    storeFloor.rotation.x = -Math.PI / 2;
    storeFloor.position.set(12.2, 0.04, 77.0);
    root.add(storeBack, storeSideN, storeSideS, storeRoof, storeFloor);

    this.addCollider('store_back', 14.8, 15.3, 70.4, 83.6, true);
    this.addCollider('store_n', 9.4, 15.1, 70.4, 70.9, true);
    this.addCollider('store_s', 9.4, 15.1, 83.1, 83.6, true);

    // Storefront glass walls flanking doorway at z = 75.8..77.2
    const storeGlassMat = this.track(
      new THREE.MeshStandardMaterial({
        color: 0xb7d4dc,
        transparent: true,
        opacity: 0.24,
        roughness: 0.1,
        depthWrite: false,
      }),
    );
    const frontLeft = new THREE.Mesh(this.track(new THREE.BoxGeometry(0.12, 3.0, 5.2)), storeGlassMat);
    frontLeft.position.set(9.45, 1.6, 73.2);
    const frontRight = new THREE.Mesh(this.track(new THREE.BoxGeometry(0.12, 3.0, 6.2)), storeGlassMat);
    frontRight.position.set(9.45, 1.6, 80.3);
    root.add(frontLeft, frontRight);
    this.addCollider('store_front_l', 9.3, 9.65, 70.6, 75.8, true);
    this.addCollider('store_front_r', 9.3, 9.65, 77.2, 83.4, true);

    // Openable Convenience Store Glass Door
    const storeDoorPivot = new THREE.Group();
    storeDoorPivot.position.set(9.45, 0, 75.8);
    const sDoorLeaf = new THREE.Mesh(this.track(new THREE.BoxGeometry(0.08, 2.35, 1.32)), storeGlassMat);
    sDoorLeaf.position.set(0, 1.18, 0.66);
    const sDoorFrame = new THREE.Mesh(this.track(new THREE.BoxGeometry(0.1, 2.38, 0.1)), poleMat);
    sDoorFrame.position.set(0, 1.19, 1.3);
    storeDoorPivot.add(sDoorLeaf, sDoorFrame);
    root.add(storeDoorPivot);
    this.addCollider('door_store_front', 9.3, 9.65, 75.8, 77.2, true);

    // Store interior lighting + checkout counter + shelves + Spare Batteries item
    const storeLight = new THREE.PointLight(0xfff1d6, 20, 15, 1.4);
    storeLight.position.set(12.2, 3.1, 77.0);
    root.add(storeLight);

    const counterMesh = new THREE.Mesh(
      this.track(new THREE.BoxGeometry(0.75, 1.02, 3.4)),
      this.track(new THREE.MeshStandardMaterial({ color: 0x3b352e, roughness: 0.72 })),
    );
    counterMesh.position.set(13.0, 0.51, 77.2);
    root.add(counterMesh);
    this.addCollider('store_counter', 12.6, 13.5, 75.4, 79.0, true);

    // Shelving rack with merchandise boxes
    const shelf = new THREE.Mesh(this.track(new THREE.BoxGeometry(0.58, 1.65, 3.6)), poleMat);
    shelf.position.set(11.3, 0.83, 80.5);
    root.add(shelf);
    this.addCollider('store_shelf', 10.95, 11.65, 78.6, 82.4, true);

    // Purchasable Spare Batteries ($3.50) sitting visibly on the counter edge
    const batteryPack = new THREE.Mesh(
      this.track(new THREE.BoxGeometry(0.16, 0.14, 0.1)),
      this.track(
        new THREE.MeshStandardMaterial({
          color: 0xd99b26,
          emissive: 0x523408,
          emissiveIntensity: 0.45,
          roughness: 0.4,
        }),
      ),
    );
    batteryPack.position.set(12.82, 1.09, 76.25);
    root.add(batteryPack);
    this.worldItemMeshes.set('spare_batteries', batteryPack);

    // Night Attendant NPC behind counter
    const attendantGroup = new THREE.Group();
    const vestMat = this.track(new THREE.MeshStandardMaterial({ color: 0x1d4d42, roughness: 0.85 }));
    const skinMat = this.track(new THREE.MeshStandardMaterial({ color: 0xb38d76, roughness: 0.78 }));
    const attTorso = new THREE.Mesh(this.track(new THREE.BoxGeometry(0.42, 0.68, 0.24)), vestMat);
    attTorso.position.set(0, 1.24, 0);
    const attHead = new THREE.Mesh(this.track(new THREE.SphereGeometry(0.135, 12, 10)), skinMat);
    attHead.position.set(0, 1.72, 0);
    const attCap = new THREE.Mesh(this.track(new THREE.CylinderGeometry(0.14, 0.145, 0.08, 10)), vestMat);
    attCap.position.set(0, 1.82, 0);
    attendantGroup.add(attTorso, attHead, attCap);
    attendantGroup.position.set(13.85, 0, 77.3);
    attendantGroup.rotation.y = -Math.PI / 2;
    root.add(attendantGroup);

    // --- COUNTY ROUTE 11 DEPARTURE OUTSKIRTS GATE (z ≈ +98) ---
    const hwPostL = new THREE.Mesh(this.track(new THREE.CylinderGeometry(0.08, 0.09, 3.8, 8)), poleMat);
    hwPostL.position.set(2.4, 1.9, 98.2);
    const hwPostR = new THREE.Mesh(this.track(new THREE.CylinderGeometry(0.08, 0.09, 3.8, 8)), poleMat);
    hwPostR.position.set(5.2, 1.9, 98.2);
    const hwBoard = new THREE.Mesh(
      this.track(new THREE.BoxGeometry(3.5, 1.75, 0.12)),
      this.track(
        new THREE.MeshStandardMaterial({
          map: this.textures.highwaySignTexture,
          roughness: 0.42,
          metalness: 0.12,
        }),
      ),
    );
    hwBoard.position.set(3.8, 2.85, 98.12);
    hwBoard.rotation.y = Math.PI; // readable facing -Z toward approaching car!
    root.add(hwPostL, hwPostR, hwBoard);

    const beaconLensMat = this.track(
      new THREE.MeshStandardMaterial({
        color: 0xffb338,
        emissive: 0xff8c1a,
        emissiveIntensity: 2.2,
        roughness: 0.2,
      }),
    );
    const beaconLens = new THREE.Mesh(this.track(new THREE.SphereGeometry(0.16, 10, 10)), beaconLensMat);
    beaconLens.position.set(3.8, 3.92, 98.12);
    root.add(beaconLens);
    const beaconLight = new THREE.PointLight(0xff9829, 14, 16, 1.5);
    beaconLight.position.set(3.8, 3.85, 97.6);
    root.add(beaconLight);

    return { storeDoorPivot, attendantGroup, beaconLight, beaconLensMat };
  }

  private registerInteractables(): void {
    this.interactables.push(
      {
        id: 'door_house_garage',
        kind: 'door',
        doorId: 'house_garage',
        labelEn: 'Open / Close House Door',
        labelVi: 'Mở / Đóng cửa vào nhà',
        position: new THREE.Vector3(1.5, 1.2, -1.6),
        radius: 2.3,
      },
      {
        id: 'door_store_front',
        kind: 'door',
        doorId: 'store_front',
        labelEn: 'Open / Close Store Door',
        labelVi: 'Mở / Đóng cửa tiệm Pinecrest',
        position: new THREE.Vector3(9.45, 1.2, 76.5),
        radius: 2.4,
      },
      {
        id: 'lore_overdue_bills',
        kind: 'lore',
        loreId: 'overdue_bills',
        labelEn: 'Inspect Overdue Bills ($28,450)',
        labelVi: 'Xem hóa đơn quá hạn ($28,450)',
        position: new THREE.Vector3(4.55, 0.75, 0.15),
        radius: 2.2,
      },
      {
        id: 'lore_computer_forum',
        kind: 'lore',
        loreId: 'computer_forum',
        labelEn: 'Read Archived Forum (2013)',
        labelVi: 'Đọc diễn đàn lưu trữ (2013)',
        position: new THREE.Vector3(7.05, 1.2, -3.45),
        radius: 2.2,
      },
      {
        id: 'item_wallet',
        kind: 'item',
        itemId: 'wallet',
        labelEn: 'Take Wallet ($47.50)',
        labelVi: 'Lấy ví tiền ($47.50)',
        position: new THREE.Vector3(7.86, 0.85, -3.26),
        radius: 2.1,
      },
      {
        id: 'item_narrative_notes',
        kind: 'item',
        itemId: 'narrative_notes',
        labelEn: 'Take Handwritten Notes',
        labelVi: 'Lấy sổ ghi chú cá nhân',
        position: new THREE.Vector3(6.42, 0.85, -3.26),
        radius: 2.1,
      },
      {
        id: 'item_family_photo',
        kind: 'item',
        itemId: 'family_photo',
        labelEn: 'Take Family Photo (Optional)',
        labelVi: 'Lấy ảnh gia đình (Tùy chọn)',
        position: new THREE.Vector3(8.42, 0.95, -3.32),
        radius: 2.1,
      },
      {
        id: 'item_flashlight',
        kind: 'item',
        itemId: 'flashlight',
        labelEn: 'Take Heavy Flashlight (Optional)',
        labelVi: 'Lấy đèn pin (Tùy chọn)',
        position: new THREE.Vector3(-4.85, 1.05, -1.45),
        radius: 2.2,
      },
      {
        id: 'item_water_bottle',
        kind: 'item',
        itemId: 'water_bottle',
        labelEn: 'Take Bottled Water (Optional)',
        labelVi: 'Lấy nước uống (Tùy chọn)',
        position: new THREE.Vector3(3.85, 0.9, 5.15),
        radius: 2.2,
      },
      {
        id: 'item_jacket',
        kind: 'item',
        itemId: 'jacket',
        labelEn: 'Take Work Jacket (Optional)',
        labelVi: 'Lấy áo khoác dày (Tùy chọn)',
        position: new THREE.Vector3(6.65, 0.7, 4.45),
        radius: 2.2,
      },
      {
        id: 'item_spare_batteries',
        kind: 'item',
        itemId: 'spare_batteries',
        labelEn: 'Buy Spare Batteries ($3.50)',
        labelVi: 'Mua pin dự phòng ($3.50)',
        position: new THREE.Vector3(12.82, 1.1, 76.25),
        radius: 2.4,
      },
      {
        id: 'vehicle_driver_door',
        kind: 'vehicle_enter',
        labelEn: 'Enter Sedan',
        labelVi: 'Lên xe sedan',
        position: new THREE.Vector3(-1.3, 1.1, 0.2),
        radius: 2.8,
      },
      {
        id: 'station_fuel_pump',
        kind: 'fuel_pump',
        labelEn: 'Use Fuel Pump ($0.90/L)',
        labelVi: 'Đổ xăng tại trụ bơm ($0.90/L)',
        position: new THREE.Vector3(3.6, 1.2, 75.3),
        radius: 3.6,
      },
      {
        id: 'station_attendant',
        kind: 'attendant',
        loreId: 'attendant_dialogue',
        labelEn: 'Talk to Night Attendant',
        labelVi: 'Nói chuyện với nhân viên trực đêm',
        position: new THREE.Vector3(12.4, 1.3, 77.3),
        radius: 2.8,
      },
      {
        id: 'departure_route_11',
        kind: 'departure_gate',
        labelEn: 'Depart onto County Route 11',
        labelVi: 'Xác nhận rời thị trấn vào Tuyến 11',
        position: new THREE.Vector3(-2.2, 1.2, 97.0),
        radius: 6.5,
      },
    );
  }

  public syncPreparationVisuals(
    prep: PreparationState,
    vehicle: PrepVehicleTransform,
    dt: number,
  ): void {
    // 1. Update door rotations & colliders smoothly
    const targetHouseRot = prep.houseDoorOpen ? -Math.PI * 0.48 : 0;
    this.houseDoorPivot.rotation.y += (targetHouseRot - this.houseDoorPivot.rotation.y) * Math.min(1, dt * 8);
    this.setColliderActive('door_house_garage', !prep.houseDoorOpen);

    const targetStoreRot = prep.storeDoorOpen ? Math.PI * 0.48 : 0;
    this.storeDoorPivot.rotation.y += (targetStoreRot - this.storeDoorPivot.rotation.y) * Math.min(1, dt * 8);
    this.setColliderActive('door_store_front', !prep.storeDoorOpen);

    // 2. Hide collected world props & show cabin props inside car
    for (const [itemId, mesh] of this.worldItemMeshes.entries()) {
      mesh.visible = !prep.collected[itemId];
    }
    this.keysPropGroup.visible = false; // Daniel already carries keys after opening

    for (const [itemId, cabinMesh] of this.cabinSlotVisuals.entries()) {
      const entry = prep.collected[itemId];
      cabinMesh.visible = Boolean(entry && entry.accessibleInCabin);
    }

    // 3. Position authoritative Volvo 240, sync mechanical pivots, and update parked collider
    this.vehicleGroup.position.set(vehicle.x, 0, vehicle.z);
    this.vehicleGroup.rotation.y = vehicle.yaw;

    const nearFuelPump =
      Math.hypot(vehicle.x - 3.6, vehicle.z - 75.3) < 4.8 && !prep.inVehicle;
    this.applyPrepVolvoState({
      headlightsOn: vehicle.headlightsOn,
      steerAngle: vehicle.steerAngle,
      wheelSpin: vehicle.wheelSpin,
      fuelL: prep.fuelL,
      inVehicle: prep.inVehicle,
      refuelingOpen: nearFuelPump,
      dt,
    });

    // Keep vehicle enter trigger attached to driver side (+X local -> left of car facing +Z)
    const enterInteract = this.interactables.find((i) => i.id === 'vehicle_driver_door');
    if (enterInteract) {
      const cos = Math.cos(vehicle.yaw);
      const sin = Math.sin(vehicle.yaw);
      enterInteract.position.set(vehicle.x + cos * 1.15, 1.1, vehicle.z - sin * 1.15);
    }

    // Update lightweight parked Volvo 240 box collider (4.80m x 1.72m) when walking
    const carCol = this.colliders.find((c) => c.id === 'prop_parked_sedan');
    if (carCol) {
      carCol.active = !prep.inVehicle;
      carCol.minX = vehicle.x - 0.96;
      carCol.maxX = vehicle.x + 0.96;
      carCol.minZ = vehicle.z - 2.45;
      carCol.maxZ = vehicle.z + 2.45;
    }
  }

  private updateRain(dt: number, anchorX: number, anchorZ: number): void {
    this.elapsed += dt;
    for (let i = 0; i < RAIN_COUNT; i++) {
      const r = this.rainData[i];
      r.y -= r.speed * dt;
      if (r.y < 0.1) {
        r.y = 10 + (i % 5) * 0.6;
      }
      const wx = anchorX + r.x;
      const wz = anchorZ + r.z;
      // Suppress rain inside house/garage roof footprint so interior stays dry!
      const underHouse = wx > -5.7 && wx < 9.7 && wz > -4.5 && wz < 7.7;
      const underStation = wx > 1.0 && wx < 15.2 && wz > 70.2 && wz < 83.6;
      _dummy.position.set(wx, underHouse || underStation ? -20 : r.y, wz);
      _dummy.rotation.set(0.06, 0, -0.05);
      _dummy.scale.setScalar(1);
      _dummy.updateMatrix();
      this.rainInst.setMatrixAt(i, _dummy.matrix);
    }
    this.rainInst.instanceMatrix.needsUpdate = true;

    // Subtle idle breathing for attendant & highway caution beacon blink
    this.attendantGroup.position.y = Math.sin(this.elapsed * 2.1) * 0.015;
    const blink = Math.sin(this.elapsed * 4.2) > 0 ? 1 : 0.18;
    this.beaconLight.intensity = 16 * blink;
    this.beaconLensMat.emissiveIntensity = 2.6 * blink;
  }

  public renderMenuPreview(dt: number): void {
    this.garageLight.intensity = 14;
    this.garageTubeMat.emissiveIntensity = 1.9;
    this.monitorScreenMat.map = this.textures.forumScreenTexture;
    this.monitorScreenMat.emissiveMap = this.textures.forumScreenTexture;
    this.monitorScreenMat.emissiveIntensity = 1.1;
    this.fog.density = 0.016;
    this.fog.color.set('#0b131d');

    // Keep authoritative Volvo 240 parked cleanly in Daniel's garage for the title screen preview
    this.vehicleGroup.position.set(-2.2, 0, 0.2);
    this.vehicleGroup.rotation.y = 0;
    this.applyPrepVolvoState({
      headlightsOn: false,
      steerAngle: 0,
      wheelSpin: 0,
      fuelL: 20,
      inVehicle: false,
      refuelingOpen: false,
      dt,
    });

    // Moody rainy exterior framing Daniel's lit house & open garage with Volvo 240 visible
    const sway = Math.sin(this.elapsed * 0.28);
    this.camera.fov = 48;
    this.camera.updateProjectionMatrix();
    this.camera.position.set(2.4 + sway * 1.1, 1.85 + Math.cos(this.elapsed * 0.35) * 0.08, 16.5);
    this.camera.lookAt(1.8, 1.55, 3.2);

    this.updateRain(dt, 2.0, 12.0);
    this.renderer.render(this.scene, this.camera);
  }

  public renderOpeningFrame(evalState: OpeningEvaluation, dt: number): void {
    // Animate factory walker during 0-12s
    if (evalState.shot.id === 'factory_exit') {
      const t = evalState.shotLocalT;
      this.factoryWalker.position.set(0.2 + t * 1.2, 0, -1.8 + t * 5.2);
      this.factoryWalker.rotation.y = 0.18;
      this.factoryWalker.position.y = Math.abs(Math.sin(evalState.timeS * 5.2)) * 0.035;
    }

    // Monitor switches between archived 2013 forum and dimmed standby desktop
    const wantMap = evalState.monitorLit
      ? this.textures.forumScreenTexture
      : this.textures.desktopDimTexture;
    if (this.monitorScreenMat.map !== wantMap) {
      this.monitorScreenMat.map = wantMap;
      this.monitorScreenMat.emissiveMap = wantMap;
      this.monitorScreenMat.needsUpdate = true;
    }
    this.monitorScreenMat.emissiveIntensity = evalState.monitorLit ? 1.35 : 0.28;

    // Keys prop visible and smoothly lifted between 81-87s
    this.keysPropGroup.visible = evalState.timeS < 88;
    this.keysPropGroup.position.set(
      this.keysBasePos.x,
      this.keysBasePos.y + evalState.keysLiftedProgress * 0.24,
      this.keysBasePos.z + evalState.keysLiftedProgress * 0.14,
    );
    this.keysPropGroup.rotation.x = evalState.keysLiftedProgress * 0.45;

    // Garage fluorescent warm-up flicker (88-92s)
    this.garageLight.intensity = 18 * evalState.garageLightIntensity;
    this.garageTubeMat.emissiveIntensity = 2.4 * evalState.garageLightIntensity;

    // Park authoritative Volvo 240 neatly in garage during opening cinematic
    this.vehicleGroup.position.set(-2.2, 0, 0.2);
    this.vehicleGroup.rotation.y = 0;
    this.applyPrepVolvoState({
      headlightsOn: false,
      steerAngle: 0,
      wheelSpin: 0,
      fuelL: 20,
      inVehicle: false,
      refuelingOpen: false,
      dt,
    });

    this.fog.density = evalState.shot.id === 'factory_exit' ? 0.02 : 0.015;
    this.fog.color.set('#0b131d');

    if (Math.abs(this.camera.fov - evalState.fov) > 0.05) {
      this.camera.fov = evalState.fov;
      this.camera.updateProjectionMatrix();
    }
    this.camera.position.set(evalState.cameraPos.x, evalState.cameraPos.y, evalState.cameraPos.z);
    this.camera.lookAt(evalState.cameraLookAt.x, evalState.cameraLookAt.y, evalState.cameraLookAt.z);

    this.updateRain(dt, evalState.cameraPos.x, evalState.cameraPos.z);
    this.renderer.render(this.scene, this.camera);
  }

  public renderPreparationFrame(
    prep: PreparationState,
    vehicle: PrepVehicleTransform,
    camPos: THREE.Vector3,
    camLookAt: THREE.Vector3,
    fov: number,
    dt: number,
    transitionProgress = 0,
  ): void {
    this.garageLight.intensity = 18;
    this.garageTubeMat.emissiveIntensity = 2.2;
    if (this.monitorScreenMat.map !== this.textures.forumScreenTexture) {
      this.monitorScreenMat.map = this.textures.forumScreenTexture;
      this.monitorScreenMat.emissiveMap = this.textures.forumScreenTexture;
      this.monitorScreenMat.needsUpdate = true;
    }
    this.monitorScreenMat.emissiveIntensity = 0.85;

    this.syncPreparationVisuals(prep, vehicle, dt);

    // During FICTIONAL_TRANSITION (0..1), fog thickens dramatically as town lights fade into forest mist
    this.fog.density = 0.014 + transitionProgress * 0.068;
    this.fog.color.set('#0b131d').lerp(new THREE.Color('#070d14'), transitionProgress);

    if (Math.abs(this.camera.fov - fov) > 0.05) {
      this.camera.fov = fov;
      this.camera.updateProjectionMatrix();
    }
    this.camera.position.copy(camPos);
    this.camera.lookAt(camLookAt);

    this.updateRain(dt, camPos.x, camPos.z);
    this.renderer.render(this.scene, this.camera);
  }

  /**
   * Renders Daniel Miller's ~60-second October 2013 Epilogue reusing the existing
   * house, kitchen table, Volvo keys, and single shared WebGLRenderer.
   */
  public renderEpilogueFrame(evalState: EpilogueEvaluation, dt: number): void {
    const isMorning = evalState.backdrop !== 'clearing_cabin';
    this.garageLight.intensity = isMorning ? 6 : 12;
    this.garageTubeMat.emissiveIntensity = isMorning ? 0.6 : 1.5;

    // Monitor stays dimmed in the quiet October morning
    if (this.monitorScreenMat.map !== this.textures.desktopDimTexture) {
      this.monitorScreenMat.map = this.textures.desktopDimTexture;
      this.monitorScreenMat.emissiveMap = this.textures.desktopDimTexture;
      this.monitorScreenMat.needsUpdate = true;
    }
    this.monitorScreenMat.emissiveIntensity = 0.22;

    // Keys gently settle back down on the wooden surface during shot_04_familiar_objects
    this.keysPropGroup.visible = true;
    const settlingT =
      evalState.shotId === 'shot_04_familiar_objects'
        ? Math.max(0, Math.min(1, (evalState.stageTimeS - 35) / 4.5))
        : evalState.stageTimeS > 39.5
          ? 1
          : 0;
    const liftOffset = (1 - settlingT) * 0.16;
    this.keysPropGroup.position.set(
      this.keysBasePos.x,
      this.keysBasePos.y + liftOffset,
      this.keysBasePos.z,
    );
    this.keysPropGroup.rotation.x = (1 - settlingT) * 0.22;

    // Park authoritative Volvo 240 peacefully back home in the garage/driveway
    this.vehicleGroup.position.set(-2.2, 0, 0.2);
    this.vehicleGroup.rotation.y = 0;
    this.applyPrepVolvoState({
      headlightsOn: false,
      steerAngle: 0,
      wheelSpin: 0,
      fuelL: 35,
      inVehicle: false,
      refuelingOpen: false,
      dt,
    });

    // Pale October morning mist vs quiet forest night air
    this.fog.density = isMorning ? 0.011 : 0.018;
    this.fog.color.set(isMorning ? '#4e5b66' : '#0c151e');

    if (Math.abs(this.camera.fov - evalState.camera.fov) > 0.05) {
      this.camera.fov = evalState.camera.fov;
      this.camera.updateProjectionMatrix();
    }

    // Frame Daniel's real kitchen table / interior coordinates cleanly
    if (evalState.shotId === 'shot_03_different_morning' || evalState.shotId === 'shot_04_familiar_objects') {
      const t = Math.max(0, Math.min(1, (evalState.stageTimeS - 21) / 25));
      this.camera.position.set(2.9 + t * 0.45, 1.32 - t * 0.06, 4.15 + t * 0.25);
      this.camera.lookAt(3.85, 0.82, 5.15);
    } else if (evalState.shotId === 'shot_02_return') {
      const t = Math.max(0, Math.min(1, (evalState.stageTimeS - 10) / 11));
      this.camera.position.set(1.6 + t * 1.1, 1.52, 2.8 + t * 1.0);
      this.camera.lookAt(3.85, 0.95, 5.15);
    } else if (evalState.shotId === 'shot_05_lingering_mystery' || evalState.shotId === 'shot_06_conclusion') {
      const t = Math.max(0, Math.min(1, (evalState.stageTimeS - 46) / 14));
      this.camera.position.set(1.8 + t * 0.8, 1.68, 12.2 + t * 2.4);
      this.camera.lookAt(1.2, 1.5, 2.5);
    } else {
      this.camera.position.set(evalState.camera.pos[0], evalState.camera.pos[1], evalState.camera.pos[2]);
      this.camera.lookAt(
        evalState.camera.lookAt[0],
        evalState.camera.lookAt[1],
        evalState.camera.lookAt[2],
      );
    }

    this.updateRain(isMorning ? dt * 0.15 : dt * 0.5, this.camera.position.x, this.camera.position.z);
    this.renderer.render(this.scene, this.camera);
  }

  public handleResize(width: number, height: number): void {
    if (width <= 0 || height <= 0) return;
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
  }

  public dispose(): void {
    this.vehicleAdapter.dispose();
    this.textures.dispose();
    for (const d of this.disposables) {
      d.dispose();
    }
    this.disposables.length = 0;
  }
}
