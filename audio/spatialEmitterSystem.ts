import type { AudioMixer } from './audioMixer';
import type { AudioBusId, AudioOutputMode } from './audioTypes';

export type SpatialCoordinateSpace = 'world' | 'vehicle' | 'cabin';

export interface SpatialVec3 {
  x: number;
  y: number;
  z: number;
}

export interface SpatialListenerPose {
  /** Canonical world position in meters (invariant under Three.js render-origin rebasing). */
  worldPos: SpatialVec3;
  /** Vehicle or player yaw in radians (+yaw turns left around +Y, forward = (sin(yaw), 0, cos(yaw))). */
  bodyYawRad: number;
  /** Cabin head look yaw offset in radians relative to body forward (+left, -right). */
  lookYawRad: number;
  /** Cabin head look pitch offset in radians (+up, -down). */
  lookPitchRad: number;
  /** True when the player is seated inside the Volvo 240 cabin. */
  inVehicle: boolean;
  /** 0 = closed, 1 = open driver door. */
  doorOpenness: number;
  /** 0 = closed, 1 = open driver window. */
  windowOpenness: number;
  /** Driver head offset inside vehicle coordinates (+x right, +y up, +z forward). */
  driverHeadVehiclePos?: SpatialVec3;
}

export interface ListenerRelativeSpatialResult {
  /** Listener-local right (+X) in meters. */
  localX: number;
  /** Listener-local up (+Y) in meters. */
  localY: number;
  /** Web Audio listener-local Z (-Z is straight ahead, +Z is behind) in meters. */
  localZ: number;
  /** Euclidean distance in meters. */
  distanceM: number;
  /** Approximate stereo pan (-1 full left .. +1 full right). */
  stereoPan: number;
}

export interface SpatialEmitterSpec {
  id: string;
  tag: string;
  space: SpatialCoordinateSpace;
  position: SpatialVec3;
  bus: AudioBusId;
  priority: number;
  refDistanceM?: number;
  maxDistanceM?: number;
  rolloff?: number;
  baseGain?: number;
}

export interface SpatialEmitterStats {
  total: number;
  active: number;
  virtualized: number;
  createdNodes: number;
  disposedNodes: number;
}

const DEFAULT_DRIVER_HEAD_POS: SpatialVec3 = { x: -0.36, y: 1.18, z: -0.18 };

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

/**
 * Pure, unit-testable conversion from world, vehicle, or cabin coordinates into
 * Web Audio listener-local coordinates (+X right, +Y up, -Z forward, +Z behind).
 *
 * Strictly invariant under Three.js render-origin rebasing because world-space emitters
 * and the listener both operate in canonical world coordinates.
 */
export function computeListenerRelativePosition(
  space: SpatialCoordinateSpace,
  emitterPos: SpatialVec3,
  listener: SpatialListenerPose,
): ListenerRelativeSpatialResult {
  let bodyRelRight = 0;
  let bodyRelUp = 0;
  let bodyRelForward = 0;

  if (space === 'world') {
    const dx = emitterPos.x - listener.worldPos.x;
    const dy = emitterPos.y - listener.worldPos.y;
    const dz = emitterPos.z - listener.worldPos.z;

    // Canonical heading basis: forward = (sin(yaw), 0, cos(yaw)), right = (-cos(yaw), 0, sin(yaw))
    const sinY = Math.sin(listener.bodyYawRad);
    const cosY = Math.cos(listener.bodyYawRad);
    bodyRelForward = dx * sinY + dz * cosY;
    bodyRelRight = -dx * cosY + dz * sinY;
    bodyRelUp = dy;
  } else if (space === 'vehicle') {
    const head = listener.driverHeadVehiclePos ?? DEFAULT_DRIVER_HEAD_POS;
    bodyRelRight = emitterPos.x - head.x;
    bodyRelUp = emitterPos.y - head.y;
    bodyRelForward = emitterPos.z - head.z;
  } else {
    // 'cabin' space is already centered on the driver head (+x right, +y up, +z forward)
    bodyRelRight = emitterPos.x;
    bodyRelUp = emitterPos.y;
    bodyRelForward = emitterPos.z;
  }

  // Apply head look yaw (+lookYawRad looks left, so world moves right in listener view)
  const cosLook = Math.cos(listener.lookYawRad);
  const sinLook = Math.sin(listener.lookYawRad);
  const yawedRight = bodyRelRight * cosLook + bodyRelForward * sinLook;
  const yawedForward = -bodyRelRight * sinLook + bodyRelForward * cosLook;

  // Apply head look pitch (+lookPitchRad looks up)
  const cosPitch = Math.cos(listener.lookPitchRad);
  const sinPitch = Math.sin(listener.lookPitchRad);
  const localY = bodyRelUp * cosPitch - yawedForward * sinPitch;
  const localForward = bodyRelUp * sinPitch + yawedForward * cosPitch;

  const localX = yawedRight;
  const localZ = -localForward; // Web Audio forward is -Z
  const distanceM = Math.hypot(localX, localY, localZ);
  const horiz = Math.hypot(localX, localZ);
  const stereoPan = horiz > 0.001 ? clamp(localX / horiz, -1, 1) : 0;

  return {
    localX: Number(localX.toFixed(4)),
    localY: Number(localY.toFixed(4)),
    localZ: Number(localZ.toFixed(4)),
    distanceM: Number(distanceM.toFixed(4)),
    stereoPan: Number(stereoPan.toFixed(4)),
  };
}

/**
 * Pure inverse-distance attenuation curve clamped cleanly to [0, 1].
 * Returns 0 once distance reaches or exceeds maxDistanceM (used for virtualization).
 */
export function computeDistanceAttenuation(
  distanceM: number,
  refDistanceM = 2.0,
  maxDistanceM = 90.0,
  rolloff = 1.2,
): number {
  if (!Number.isFinite(distanceM) || distanceM < 0) return 1;
  if (distanceM >= maxDistanceM) return 0;
  const ref = Math.max(0.25, refDistanceM);
  const d = Math.max(ref, distanceM);
  const raw = ref / (ref + Math.max(0.1, rolloff) * (d - ref));
  // Smooth taper over final 15% of maxDistanceM so emitters never click out abruptly
  const taperStart = maxDistanceM * 0.85;
  if (distanceM > taperStart) {
    const t = 1 - (distanceM - taperStart) / Math.max(0.01, maxDistanceM - taperStart);
    return Number(clamp(raw * t, 0, 1).toFixed(4));
  }
  return Number(clamp(raw, 0, 1).toFixed(4));
}

/**
 * Computes physically believable lowpass cutoff for Volvo 240 cabin occlusion
 * and subtle front/back differentiation (Phase 07 §7 & §8).
 */
export function computeCabinOcclusionCutoff(
  space: SpatialCoordinateSpace,
  localZ: number,
  inVehicle: boolean,
  doorOpenness: number,
  windowOpenness: number,
): number {
  const openness = clamp(Math.max(doorOpenness, windowOpenness * 0.82), 0, 1);
  const isBehind = localZ > 0.15;

  if (space === 'cabin') {
    // Interior cabin sounds are clear, with a gentle pinna rolloff when behind the driver's headrest
    return isBehind ? 6800 : 12500;
  }

  if (space === 'vehicle') {
    if (!inVehicle) {
      return isBehind ? 8400 : 11200;
    }
    const base = isBehind ? 1650 : 2350;
    return Math.round(base + openness * 4400);
  }

  // 'world' exterior sounds: Volvo 240 steel body & laminated glass attenuate highs when sealed
  if (!inVehicle) {
    return isBehind ? 7800 : 11800;
  }
  const closedCutoff = isBehind ? 1050 : 1450;
  return Math.round(closedCutoff + openness * 6200);
}

interface TrackedEmitter {
  spec: Required<SpatialEmitterSpec>;
  active: boolean;
  lastRelative: ListenerRelativeSpatialResult;
  lastAttenuation: number;
  lastCutoffHz: number;
  gainNode: GainNode | null;
  filterNode: BiquadFilterNode | null;
  pannerNode: PannerNode | null;
}

export interface OneShotSpatialChain {
  input: AudioNode;
  nodeCount: number;
  relative: ListenerRelativeSpatialResult;
  attenuation: number;
  cleanup: () => void;
}

/**
 * Scalable 3D Spatial Emitter Manager (Phase 07 §7).
 *
 * - Supports world, vehicle, and cabin coordinate spaces.
 * - Prevents duplicate emitters across chunk streaming by keying emitters by unique ID.
 * - Virtualizes distant or low-priority emitters beyond `maxActiveEmitters` or `maxDistanceM`.
 * - Adapts seamlessly between Headphones (HRTF), Speakers (equalpower), and Mono modes.
 */
export class SpatialEmitterSystem {
  private readonly ctx: AudioContext | null;
  private readonly mixer: AudioMixer | null;
  private readonly maxActiveEmitters: number;
  private readonly emitters = new Map<string, TrackedEmitter>();

  private listener: SpatialListenerPose = {
    worldPos: { x: 0, y: 1.2, z: 0 },
    bodyYawRad: 0,
    lookYawRad: 0,
    lookPitchRad: 0,
    inVehicle: true,
    doorOpenness: 0,
    windowOpenness: 0,
  };
  private outputMode: AudioOutputMode = 'headphones';
  private createdNodes = 0;
  private disposedNodes = 0;

  constructor(ctx: AudioContext | null, mixer: AudioMixer | null, maxActiveEmitters = 12) {
    this.ctx = ctx;
    this.mixer = mixer;
    this.maxActiveEmitters = Math.max(4, Math.min(24, Math.round(maxActiveEmitters)));
  }

  public setOutputMode(mode: AudioOutputMode): void {
    if (this.outputMode === mode) return;
    this.outputMode = mode;
    for (const em of this.emitters.values()) {
      if (em.pannerNode) {
        this.configurePannerModel(em.pannerNode, mode);
      }
    }
  }

  private configurePannerModel(panner: PannerNode, mode: AudioOutputMode): void {
    try {
      panner.panningModel = mode === 'headphones' ? 'HRTF' : 'equalpower';
      panner.distanceModel = 'inverse';
    } catch {
      // Fallback safely on constrained Web Audio implementations
    }
  }

  public registerOrUpdateEmitter(spec: SpatialEmitterSpec): void {
    const normalized: Required<SpatialEmitterSpec> = {
      id: spec.id,
      tag: spec.tag,
      space: spec.space,
      position: { ...spec.position },
      bus: spec.bus,
      priority: spec.priority,
      refDistanceM: spec.refDistanceM ?? 2.2,
      maxDistanceM: spec.maxDistanceM ?? 85,
      rolloff: spec.rolloff ?? 1.15,
      baseGain: spec.baseGain ?? 1.0,
    };

    const existing = this.emitters.get(spec.id);
    if (existing) {
      existing.spec = normalized;
      return;
    }

    const rel = computeListenerRelativePosition(normalized.space, normalized.position, this.listener);
    const att = computeDistanceAttenuation(
      rel.distanceM,
      normalized.refDistanceM,
      normalized.maxDistanceM,
      normalized.rolloff,
    );
    const cutoff = computeCabinOcclusionCutoff(
      normalized.space,
      rel.localZ,
      this.listener.inVehicle,
      this.listener.doorOpenness,
      this.listener.windowOpenness,
    );

    this.emitters.set(spec.id, {
      spec: normalized,
      active: false,
      lastRelative: rel,
      lastAttenuation: att,
      lastCutoffHz: cutoff,
      gainNode: null,
      filterNode: null,
      pannerNode: null,
    });
  }

  public removeEmitter(id: string): boolean {
    const em = this.emitters.get(id);
    if (!em) return false;
    this.teardownEmitterNodes(em);
    this.emitters.delete(id);
    return true;
  }

  public clearByTag(tag: string): number {
    let removed = 0;
    for (const [id, em] of Array.from(this.emitters.entries())) {
      if (em.spec.tag === tag) {
        this.teardownEmitterNodes(em);
        this.emitters.delete(id);
        removed += 1;
      }
    }
    return removed;
  }

  public hasEmitter(id: string): boolean {
    return this.emitters.has(id);
  }

  public getEmitterState(
    id: string,
  ): {
    active: boolean;
    relative: ListenerRelativeSpatialResult;
    attenuation: number;
    cutoffHz: number;
  } | null {
    const em = this.emitters.get(id);
    if (!em) return null;
    return {
      active: em.active,
      relative: { ...em.lastRelative },
      attenuation: em.lastAttenuation,
      cutoffHz: em.lastCutoffHz,
    };
  }

  /**
   * Updates listener pose, recalculates relative emitter positions, applies priority/distance
   * virtualization, and smoothly updates active Web Audio Panner/Filter nodes.
   */
  public updateListener(pose: SpatialListenerPose, outputMode?: AudioOutputMode): void {
    this.listener = {
      ...pose,
      worldPos: { ...pose.worldPos },
      driverHeadVehiclePos: pose.driverHeadVehiclePos
        ? { ...pose.driverHeadVehiclePos }
        : DEFAULT_DRIVER_HEAD_POS,
    };
    if (outputMode) {
      this.setOutputMode(outputMode);
    }

    // Score all registered emitters
    const candidates: Array<{ em: TrackedEmitter; score: number }> = [];
    for (const em of this.emitters.values()) {
      const rel = computeListenerRelativePosition(em.spec.space, em.spec.position, this.listener);
      const att = computeDistanceAttenuation(
        rel.distanceM,
        em.spec.refDistanceM,
        em.spec.maxDistanceM,
        em.spec.rolloff,
      );
      const cutoff = computeCabinOcclusionCutoff(
        em.spec.space,
        rel.localZ,
        this.listener.inVehicle,
        this.listener.doorOpenness,
        this.listener.windowOpenness,
      );
      em.lastRelative = rel;
      em.lastAttenuation = att;
      em.lastCutoffHz = cutoff;

      if (att > 0.002) {
        // Priority dominates, attenuation breaks ties cleanly
        candidates.push({ em, score: em.spec.priority * 10 + att });
      } else {
        this.virtualizeEmitter(em);
      }
    }

    candidates.sort((a, b) => b.score - a.score);
    for (let i = 0; i < candidates.length; i++) {
      const { em } = candidates[i];
      if (i < this.maxActiveEmitters) {
        this.activateAndUpdateEmitter(em);
      } else {
        this.virtualizeEmitter(em);
      }
    }
  }

  private activateAndUpdateEmitter(em: TrackedEmitter): void {
    em.active = true;
    if (!this.ctx || !this.mixer) return;

    if (!em.gainNode || !em.filterNode || !em.pannerNode) {
      const filter = this.ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = em.lastCutoffHz;

      const gain = this.ctx.createGain();
      gain.gain.value = em.spec.baseGain * em.lastAttenuation;

      const panner = this.ctx.createPanner();
      this.configurePannerModel(panner, this.outputMode);
      panner.refDistance = em.spec.refDistanceM;
      panner.maxDistance = em.spec.maxDistanceM;
      panner.rolloffFactor = em.spec.rolloff;

      filter.connect(gain);
      gain.connect(panner);
      panner.connect(this.mixer.getBus(em.spec.bus));

      em.filterNode = filter;
      em.gainNode = gain;
      em.pannerNode = panner;
      this.createdNodes += 3;
    }

    const now = this.ctx.currentTime;
    const tc = 0.05;
    if (typeof em.filterNode.frequency.setTargetAtTime === 'function') {
      em.filterNode.frequency.setTargetAtTime(em.lastCutoffHz, now, tc);
    } else {
      em.filterNode.frequency.value = em.lastCutoffHz;
    }

    const targetGain = em.spec.baseGain * em.lastAttenuation;
    if (typeof em.gainNode.gain.setTargetAtTime === 'function') {
      em.gainNode.gain.setTargetAtTime(targetGain, now, tc);
    } else {
      em.gainNode.gain.value = targetGain;
    }

    const px = this.outputMode === 'mono' ? 0 : em.lastRelative.localX;
    const py = this.outputMode === 'mono' ? 0 : em.lastRelative.localY;
    const pz = this.outputMode === 'mono' ? -Math.max(1, em.lastRelative.distanceM) : em.lastRelative.localZ;
    this.setPannerPosition(em.pannerNode, px, py, pz, now);
  }

  private virtualizeEmitter(em: TrackedEmitter): void {
    em.active = false;
    this.teardownEmitterNodes(em);
  }

  private teardownEmitterNodes(em: TrackedEmitter): void {
    if (em.filterNode) {
      try {
        em.filterNode.disconnect();
      } catch {
        // Ignore
      }
      em.filterNode = null;
      this.disposedNodes += 1;
    }
    if (em.gainNode) {
      try {
        em.gainNode.disconnect();
      } catch {
        // Ignore
      }
      em.gainNode = null;
      this.disposedNodes += 1;
    }
    if (em.pannerNode) {
      try {
        em.pannerNode.disconnect();
      } catch {
        // Ignore
      }
      em.pannerNode = null;
      this.disposedNodes += 1;
    }
  }

  private setPannerPosition(
    panner: PannerNode,
    x: number,
    y: number,
    z: number,
    now: number,
  ): void {
    if (panner.positionX && typeof panner.positionX.setTargetAtTime === 'function') {
      panner.positionX.setTargetAtTime(x, now, 0.04);
      panner.positionY.setTargetAtTime(y, now, 0.04);
      panner.positionZ.setTargetAtTime(z, now, 0.04);
    } else if (typeof panner.setPosition === 'function') {
      panner.setPosition(x, y, z);
    }
  }

  /**
   * Builds a lightweight one-shot 3D spatial chain (`occlusionFilter -> panner -> bus`)
   * positioned accurately relative to the current listener orientation & cabin state.
   */
  public createOneShotChain(params: {
    space: SpatialCoordinateSpace;
    position: SpatialVec3;
    bus: AudioBusId;
    refDistanceM?: number;
    maxDistanceM?: number;
    rolloff?: number;
  }): OneShotSpatialChain | null {
    if (!this.ctx || !this.mixer) return null;

    const rel = computeListenerRelativePosition(params.space, params.position, this.listener);
    const refDist = params.refDistanceM ?? 1.8;
    const maxDist = params.maxDistanceM ?? 90;
    const rolloff = params.rolloff ?? 1.15;
    const att = computeDistanceAttenuation(rel.distanceM, refDist, maxDist, rolloff);
    const cutoff = computeCabinOcclusionCutoff(
      params.space,
      rel.localZ,
      this.listener.inVehicle,
      this.listener.doorOpenness,
      this.listener.windowOpenness,
    );

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = cutoff;

    const targetBus = this.mixer.getBus(params.bus);
    let panner: PannerNode | null = null;
    let nodeCount = 1;

    if (this.outputMode !== 'mono' && typeof this.ctx.createPanner === 'function') {
      panner = this.ctx.createPanner();
      this.configurePannerModel(panner, this.outputMode);
      panner.refDistance = refDist;
      panner.maxDistance = maxDist;
      panner.rolloffFactor = rolloff;
      this.setPannerPosition(panner, rel.localX, rel.localY, rel.localZ, this.ctx.currentTime);
      filter.connect(panner);
      panner.connect(targetBus);
      nodeCount = 2;
    } else {
      const monoAtt = this.ctx.createGain();
      monoAtt.gain.value = Math.max(0.05, att);
      filter.connect(monoAtt);
      monoAtt.connect(targetBus);
      nodeCount = 2;
      return {
        input: filter,
        nodeCount,
        relative: rel,
        attenuation: att,
        cleanup: () => {
          try {
            filter.disconnect();
          } catch {
            // Ignore
          }
          try {
            monoAtt.disconnect();
          } catch {
            // Ignore
          }
        },
      };
    }

    return {
      input: filter,
      nodeCount,
      relative: rel,
      attenuation: att,
      cleanup: () => {
        try {
          filter.disconnect();
        } catch {
          // Ignore
        }
        if (panner) {
          try {
            panner.disconnect();
          } catch {
            // Ignore
          }
        }
      },
    };
  }

  public getStats(): SpatialEmitterStats {
    let active = 0;
    for (const em of this.emitters.values()) {
      if (em.active) active += 1;
    }
    const total = this.emitters.size;
    return {
      total,
      active,
      virtualized: total - active,
      createdNodes: this.createdNodes,
      disposedNodes: this.disposedNodes,
    };
  }

  public dispose(): void {
    for (const em of this.emitters.values()) {
      this.teardownEmitterNodes(em);
    }
    this.emitters.clear();
  }
}
