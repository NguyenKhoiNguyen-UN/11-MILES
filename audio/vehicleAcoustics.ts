import type { AudioMixer } from './audioMixer';
import type { SpatialEmitterSystem } from './spatialEmitterSystem';
import type { AudioVoicePool } from './voicePool';

export type RoadSurfaceKind = 'asphalt' | 'wet_asphalt' | 'gravel' | 'shoulder';
export type HvacAirflowMode = 'vent' | 'floor' | 'defrost' | 'recirc';

export interface EngineLayerWeights {
  idle: number;
  lowRpm: number;
  midRpm: number;
  highRpm: number;
  loadGrowl: number;
  decelRumble: number;
  fundamentalHz: number;
  filterCutoffHz: number;
  activeLayers: string[];
}

export interface RoadSurfaceMix {
  asphaltGain: number;
  wetSprayGain: number;
  gravelGain: number;
  windGain: number;
  tireScrubGain: number;
  roadCutoffHz: number;
  surfaceLabel: string;
}

export interface VehicleAcousticsFrameInput {
  playing: boolean;
  inVehicle: boolean;
  ignitionOn: boolean;
  electricalCutout: boolean;
  engineRPM: number;
  engineLoad: number;
  throttle?: number;
  speedMps: number;
  surfaceType: RoadSurfaceKind;
  tireSlip: number;
  brakeForceNorm: number;
  maxSuspensionVel: number;
  isRoughMile2: boolean;
  hollowness: number;
  windIntensity: number;
  doorOpenness: number;
  windowOpenness: number;
  climateFanSpeed: number; // 0..3
  climateAirflow: HvacAirflowMode;
  hvacAnomaly: number; // 0..1 (Mile 8 frost strain)
  wiperMode: 'off' | 'int' | 'intermittent' | 'low' | 'high';
  wiperAngleRad: number;
  turnSignal: -1 | 0 | 1;
  nowMs: number;
  dt: number;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function triBand(x: number, start: number, peak: number, end: number): number {
  if (x <= start || x >= end) return 0;
  if (x < peak) return (x - start) / Math.max(1e-4, peak - start);
  return (end - x) / Math.max(1e-4, end - peak);
}

/**
 * Pure, unit-testable Volvo 240 B230F 2.3L inline-4 RPM/load layer crossfader (Phase 07 §9).
 *
 * Firing frequency of a 4-stroke inline-4 = (RPM / 60) * 2.
 * Smoothly crossfades idle, low, mid, high RPM, load growl, and overrun deceleration layers
 * with zero sudden oscillator jumps and clean taper on ignition-off or electrical cutout.
 */
export function computeEngineLayerWeights(params: {
  rpm: number;
  load: number;
  throttle?: number;
  ignitionOn: boolean;
  electricalCutout?: boolean;
  hollowness?: number;
}): EngineLayerWeights {
  if (!params.ignitionOn || params.electricalCutout || params.rpm < 220) {
    return {
      idle: 0,
      lowRpm: 0,
      midRpm: 0,
      highRpm: 0,
      loadGrowl: 0,
      decelRumble: 0,
      fundamentalHz: 26,
      filterCutoffHz: 140,
      activeLayers: [],
    };
  }

  const rpm = clamp(params.rpm, 450, 6400);
  const load = clamp(params.load, 0, 1);
  const throttle = clamp(params.throttle ?? load, 0, 1);
  const hollowScale = 1 - clamp(params.hollowness ?? 0, 0, 1) * 0.32;

  // 4-cylinder firing frequency (Hz): 800 RPM -> 26.7 Hz, 3000 RPM -> 100 Hz, 5500 RPM -> 183 Hz
  const fundamentalHz = Number(((rpm / 60) * 2).toFixed(2));
  const rpmNorm = clamp((rpm - 700) / 5100, 0, 1);

  const idle = Number((triBand(rpm, 350, 820, 1750) * 0.85 * hollowScale).toFixed(4));
  const lowRpm = Number((triBand(rpm, 1050, 1950, 3150) * 0.82 * hollowScale).toFixed(4));
  const midRpm = Number((triBand(rpm, 2250, 3400, 4700) * 0.78 * hollowScale).toFixed(4));
  const highRpm = Number((triBand(rpm, 3650, 5200, 6800) * 0.72 * hollowScale).toFixed(4));
  const loadGrowl = Number((load * (0.28 + rpmNorm * 0.62) * hollowScale).toFixed(4));
  // Overrun engine-braking rumble when RPM is elevated but driver lifted off throttle
  const decelRumble = Number(
    (rpm > 1800 && throttle < 0.14 ? clamp((rpm - 1800) / 2400, 0, 1) * 0.35 * hollowScale : 0).toFixed(4),
  );

  const filterCutoffHz = Math.round(165 + rpmNorm * 520 + load * 280);

  const activeLayers: string[] = [];
  if (idle > 0.05) activeLayers.push('engine_idle');
  if (lowRpm > 0.05) activeLayers.push('engine_low');
  if (midRpm > 0.05) activeLayers.push('engine_mid');
  if (highRpm > 0.05) activeLayers.push('engine_high');
  if (loadGrowl > 0.08) activeLayers.push('engine_load');
  if (decelRumble > 0.06) activeLayers.push('engine_decel');

  return {
    idle,
    lowRpm,
    midRpm,
    highRpm,
    loadGrowl,
    decelRumble,
    fundamentalHz,
    filterCutoffHz,
    activeLayers,
  };
}

/**
 * Pure, unit-testable road/tire/wind acoustic mixer differentiated by surface type (Phase 07 §10).
 */
export function computeRoadSurfaceMix(params: {
  speedMps: number;
  surfaceType: RoadSurfaceKind;
  tireSlip: number;
  isRoughMile2?: boolean;
  windIntensity?: number;
  doorOpenness?: number;
  windowOpenness?: number;
  inVehicle?: boolean;
}): RoadSurfaceMix {
  const absSpeed = Math.max(0, Math.abs(params.speedMps));
  const speedNorm = clamp(absSpeed / 30, 0, 1);
  const slip = clamp(params.tireSlip, 0, 1);
  const openness = clamp(Math.max(params.doorOpenness ?? 0, (params.windowOpenness ?? 0) * 0.8), 0, 1);
  const extScale = params.inVehicle === false ? 1.15 : 0.72 + openness * 0.38;

  const isGravel = params.surfaceType === 'gravel' || params.surfaceType === 'shoulder';
  const isWet = params.surfaceType === 'wet_asphalt';
  const roughBoost = params.isRoughMile2 ? 1.35 : 1.0;

  const asphaltGain = Number(
    (speedNorm * (isGravel ? 0.14 : 0.34) * roughBoost * extScale).toFixed(4),
  );
  const wetSprayGain = Number(
    (speedNorm * (isWet ? 0.3 : isGravel ? 0.08 : 0.06) * extScale).toFixed(4),
  );
  const gravelGain = Number(
    (speedNorm * (isGravel ? 0.42 : params.isRoughMile2 ? 0.11 : 0.0) * extScale).toFixed(4),
  );
  const windGain = Number(
    ((speedNorm * speedNorm * 0.24 + clamp(params.windIntensity ?? 0.2, 0, 1) * 0.07) * extScale).toFixed(4),
  );
  const tireScrubGain = Number(
    (absSpeed > 2.5 ? clamp((slip - 0.18) / 0.82, 0, 1) * 0.24 * extScale : 0).toFixed(4),
  );

  const baseCutoff = isGravel ? 1450 : isWet ? 1950 : params.isRoughMile2 ? 780 : 620;
  const roadCutoffHz = Math.round(
    baseCutoff * (params.inVehicle === false ? 1.45 : 0.78 + openness * 0.65),
  );

  return {
    asphaltGain,
    wetSprayGain,
    gravelGain,
    windGain,
    tireScrubGain,
    roadCutoffHz,
    surfaceLabel: isGravel
      ? 'gravel_shoulder'
      : isWet
        ? 'damp_asphalt'
        : params.isRoughMile2
          ? 'rough_asphalt'
          : 'dry_asphalt',
  };
}

/**
 * Persistent Volvo 240 Vehicle & Cabin Acoustics Controller (Phase 07 §8, §9, §10, §11).
 *
 * Uses zero per-frame node allocations for continuous engine, road, wind, cabin slapback,
 * and HVAC beds, and routes all transient foley through the bounded AudioVoicePool with debounce.
 */
export class VehicleAcousticsController {
  private readonly ctx: AudioContext;
  private readonly mixer: AudioMixer;
  private readonly voicePool: AudioVoicePool;
  private readonly spatial: SpatialEmitterSystem;
  private readonly noiseBuffer: AudioBuffer;

  // Persistent engine oscillators & gain stages
  private readonly engineBus: GainNode;
  private readonly engineFirewallFilter: BiquadFilterNode;
  private readonly idleOsc: OscillatorNode;
  private readonly idleGain: GainNode;
  private readonly lowOsc: OscillatorNode;
  private readonly lowFilter: BiquadFilterNode;
  private readonly lowGain: GainNode;
  private readonly midOsc: OscillatorNode;
  private readonly midFilter: BiquadFilterNode;
  private readonly midGain: GainNode;
  private readonly highOsc: OscillatorNode;
  private readonly highFilter: BiquadFilterNode;
  private readonly highGain: GainNode;
  private readonly loadOsc: OscillatorNode;
  private readonly loadFilter: BiquadFilterNode;
  private readonly loadGain: GainNode;

  // Short Volvo 240 cabin interior reflection (14ms slapback, lowpass 1800 Hz — NOT cathedral reverb)
  private readonly cabinSlapDelay: DelayNode;
  private readonly cabinSlapFilter: BiquadFilterNode;
  private readonly cabinSlapGain: GainNode;

  // Persistent road / tire / wind / HVAC sources
  private readonly roadNodes: AudioNode[] = [];
  private readonly asphaltGain: GainNode;
  private readonly asphaltFilter: BiquadFilterNode;
  private readonly wetSprayGain: GainNode;
  private readonly gravelGain: GainNode;
  private readonly windGain: GainNode;
  private readonly windFilter: BiquadFilterNode;
  private readonly tireScrubGain: GainNode;
  private readonly hvacFilter: BiquadFilterNode;
  private readonly hvacGain: GainNode;

  private lastWiperAngle = 0;
  private lastWiperDir = 0;
  private lastTurnTickMs = 0;
  private turnTickPhase = false;
  private activeLayerNames: string[] = [];
  private createdNodes = 0;
  private disposedNodes = 0;
  private disposed = false;

  constructor(
    ctx: AudioContext,
    mixer: AudioMixer,
    voicePool: AudioVoicePool,
    spatial: SpatialEmitterSystem,
    noiseBuffer: AudioBuffer,
  ) {
    this.ctx = ctx;
    this.mixer = mixer;
    this.voicePool = voicePool;
    this.spatial = spatial;
    this.noiseBuffer = noiseBuffer;

    const vehicleBus = mixer.getBus('vehicle');
    const cabinBus = mixer.getBus('cabin');

    // Cabin interior short slapback send (adds physical small-box presence to cabin switches & close layers)
    this.cabinSlapDelay = ctx.createDelay(0.1);
    this.cabinSlapDelay.delayTime.value = 0.014;
    this.cabinSlapFilter = ctx.createBiquadFilter();
    this.cabinSlapFilter.type = 'lowpass';
    this.cabinSlapFilter.frequency.value = 1800;
    this.cabinSlapGain = ctx.createGain();
    this.cabinSlapGain.gain.value = 0.16;
    this.cabinSlapDelay.connect(this.cabinSlapFilter);
    this.cabinSlapFilter.connect(this.cabinSlapGain);
    this.cabinSlapGain.connect(cabinBus);
    this.createdNodes += 3;

    // Engine firewall filter -> vehicle bus
    this.engineFirewallFilter = ctx.createBiquadFilter();
    this.engineFirewallFilter.type = 'lowpass';
    this.engineFirewallFilter.frequency.value = 420;
    this.engineBus = ctx.createGain();
    this.engineBus.gain.value = 0.24;
    this.engineBus.connect(this.engineFirewallFilter);
    this.engineFirewallFilter.connect(vehicleBus);
    this.createdNodes += 2;

    // Layer 1: Warm Idle thrum (triangle, 2x firing)
    this.idleOsc = ctx.createOscillator();
    this.idleOsc.type = 'triangle';
    this.idleOsc.frequency.value = 54;
    this.idleGain = ctx.createGain();
    this.idleGain.gain.value = 0;
    this.idleOsc.connect(this.idleGain);
    this.idleGain.connect(this.engineBus);
    this.idleOsc.start();

    // Layer 2: Low-RPM body (sawtooth -> lowpass)
    this.lowOsc = ctx.createOscillator();
    this.lowOsc.type = 'sawtooth';
    this.lowOsc.frequency.value = 68;
    this.lowFilter = ctx.createBiquadFilter();
    this.lowFilter.type = 'lowpass';
    this.lowFilter.frequency.value = 220;
    this.lowGain = ctx.createGain();
    this.lowGain.gain.value = 0;
    this.lowOsc.connect(this.lowFilter);
    this.lowFilter.connect(this.lowGain);
    this.lowGain.connect(this.engineBus);
    this.lowOsc.start();

    // Layer 3: Mid-RPM mechanical inline-4 voice (sawtooth -> bandpass)
    this.midOsc = ctx.createOscillator();
    this.midOsc.type = 'sawtooth';
    this.midOsc.frequency.value = 110;
    this.midFilter = ctx.createBiquadFilter();
    this.midFilter.type = 'bandpass';
    this.midFilter.frequency.value = 380;
    this.midFilter.Q.value = 1.2;
    this.midGain = ctx.createGain();
    this.midGain.gain.value = 0;
    this.midOsc.connect(this.midFilter);
    this.midFilter.connect(this.midGain);
    this.midGain.connect(this.engineBus);
    this.midOsc.start();

    // Layer 4: High-RPM upper harmonic (triangle -> bandpass)
    this.highOsc = ctx.createOscillator();
    this.highOsc.type = 'triangle';
    this.highOsc.frequency.value = 180;
    this.highFilter = ctx.createBiquadFilter();
    this.highFilter.type = 'bandpass';
    this.highFilter.frequency.value = 760;
    this.highFilter.Q.value = 1.1;
    this.highGain = ctx.createGain();
    this.highGain.gain.value = 0;
    this.highOsc.connect(this.highFilter);
    this.highFilter.connect(this.highGain);
    this.highGain.connect(this.engineBus);
    this.highOsc.start();

    // Layer 5: Throttle Load intake growl (sawtooth -> dynamic lowpass)
    this.loadOsc = ctx.createOscillator();
    this.loadOsc.type = 'sawtooth';
    this.loadOsc.frequency.value = 46;
    this.loadFilter = ctx.createBiquadFilter();
    this.loadFilter.type = 'lowpass';
    this.loadFilter.frequency.value = 190;
    this.loadFilter.Q.value = 2.0;
    this.loadGain = ctx.createGain();
    this.loadGain.gain.value = 0;
    this.loadOsc.connect(this.loadFilter);
    this.loadFilter.connect(this.loadGain);
    this.loadGain.connect(this.engineBus);
    this.loadOsc.start();
    this.createdNodes += 14;

    // Helper for persistent looping noise channels
    const createNoiseLoop = (
      type: BiquadFilterType,
      freq: number,
      q: number,
      dest: AudioNode,
    ): { filter: BiquadFilterNode; gain: GainNode } => {
      const src = ctx.createBufferSource();
      src.buffer = noiseBuffer;
      src.loop = true;
      const filter = ctx.createBiquadFilter();
      filter.type = type;
      filter.frequency.value = freq;
      filter.Q.value = q;
      const gain = ctx.createGain();
      gain.gain.value = 0;
      src.connect(filter);
      filter.connect(gain);
      gain.connect(dest);
      src.start();
      this.roadNodes.push(src, filter, gain);
      this.createdNodes += 3;
      return { filter, gain };
    };

    const asphalt = createNoiseLoop('lowpass', 240, 0.8, vehicleBus);
    this.asphaltFilter = asphalt.filter;
    this.asphaltGain = asphalt.gain;

    const wet = createNoiseLoop('bandpass', 1650, 0.9, vehicleBus);
    this.wetSprayGain = wet.gain;

    const gravel = createNoiseLoop('bandpass', 960, 1.35, vehicleBus);
    this.gravelGain = gravel.gain;

    const wind = createNoiseLoop('bandpass', 520, 0.75, vehicleBus);
    this.windFilter = wind.filter;
    this.windGain = wind.gain;

    const scrub = createNoiseLoop('bandpass', 1120, 2.6, vehicleBus);
    this.tireScrubGain = scrub.gain;

    const hvac = createNoiseLoop('bandpass', 480, 1.15, cabinBus);
    this.hvacFilter = hvac.filter;
    this.hvacGain = hvac.gain;
  }

  public getActiveLayers(): string[] {
    return [...this.activeLayerNames];
  }

  public getNodeCounts(): { created: number; disposed: number } {
    return { created: this.createdNodes, disposed: this.disposedNodes };
  }

  public silence(): void {
    if (this.disposed) return;
    const now = this.ctx.currentTime;
    const tc = 0.08;
    this.idleGain.gain.setTargetAtTime(0, now, tc);
    this.lowGain.gain.setTargetAtTime(0, now, tc);
    this.midGain.gain.setTargetAtTime(0, now, tc);
    this.highGain.gain.setTargetAtTime(0, now, tc);
    this.loadGain.gain.setTargetAtTime(0, now, tc);
    this.asphaltGain.gain.setTargetAtTime(0, now, tc);
    this.wetSprayGain.gain.setTargetAtTime(0, now, tc);
    this.gravelGain.gain.setTargetAtTime(0, now, tc);
    this.windGain.gain.setTargetAtTime(0, now, tc);
    this.tireScrubGain.gain.setTargetAtTime(0, now, tc);
    this.hvacGain.gain.setTargetAtTime(0, now, tc);
    this.activeLayerNames = [];
  }

  public update(input: VehicleAcousticsFrameInput): void {
    if (this.disposed) return;
    if (!input.playing) {
      this.silence();
      return;
    }

    const now = this.ctx.currentTime;
    const openness = clamp(Math.max(input.doorOpenness, input.windowOpenness * 0.8), 0, 1);

    // 1. Layered B230F engine sound
    const eng = computeEngineLayerWeights({
      rpm: input.engineRPM,
      load: input.engineLoad,
      throttle: input.throttle,
      ignitionOn: input.ignitionOn,
      electricalCutout: input.electricalCutout,
      hollowness: input.hollowness,
    });

    const f0 = eng.fundamentalHz;
    this.idleOsc.frequency.setTargetAtTime(f0 * 1.5, now, 0.05);
    this.lowOsc.frequency.setTargetAtTime(f0 * 1.0, now, 0.05);
    this.midOsc.frequency.setTargetAtTime(f0 * 2.0, now, 0.05);
    this.highOsc.frequency.setTargetAtTime(f0 * 3.0, now, 0.05);
    this.loadOsc.frequency.setTargetAtTime(f0 * 1.0, now, 0.05);

    this.idleGain.gain.setTargetAtTime(eng.idle * 0.42, now, 0.06);
    this.lowGain.gain.setTargetAtTime((eng.lowRpm + eng.decelRumble) * 0.24, now, 0.06);
    this.midGain.gain.setTargetAtTime(eng.midRpm * 0.16, now, 0.06);
    this.highGain.gain.setTargetAtTime(eng.highRpm * 0.09, now, 0.06);
    this.loadGain.gain.setTargetAtTime(eng.loadGrowl * 0.2, now, 0.06);

    const firewallHz = input.inVehicle
      ? eng.filterCutoffHz + openness * 1150
      : eng.filterCutoffHz * 2.1;
    this.engineFirewallFilter.frequency.setTargetAtTime(firewallHz, now, 0.07);
    this.loadFilter.frequency.setTargetAtTime(160 + input.engineLoad * 340, now, 0.06);

    // 2. Surface-differentiated road, tire & wind beds
    const road = computeRoadSurfaceMix({
      speedMps: input.speedMps,
      surfaceType: input.surfaceType,
      tireSlip: input.tireSlip,
      isRoughMile2: input.isRoughMile2,
      windIntensity: input.windIntensity,
      doorOpenness: input.doorOpenness,
      windowOpenness: input.windowOpenness,
      inVehicle: input.inVehicle,
    });

    const hollowScale = 1 - clamp(input.hollowness, 0, 1) * 0.28;
    this.asphaltFilter.frequency.setTargetAtTime(road.roadCutoffHz, now, 0.09);
    this.asphaltGain.gain.setTargetAtTime(road.asphaltGain * 0.28 * hollowScale, now, 0.08);
    this.wetSprayGain.gain.setTargetAtTime(road.wetSprayGain * 0.14 * hollowScale, now, 0.08);
    this.gravelGain.gain.setTargetAtTime(road.gravelGain * 0.22 * hollowScale, now, 0.07);
    this.windFilter.frequency.setTargetAtTime(
      420 + clamp(Math.abs(input.speedMps) / 30, 0, 1) * 540,
      now,
      0.1,
    );
    this.windGain.gain.setTargetAtTime(road.windGain * 0.16 * hollowScale, now, 0.1);
    this.tireScrubGain.gain.setTargetAtTime(road.tireScrubGain * 0.18, now, 0.06);

    // 3. HVAC blower fan shaped by airflow mode + Mile 8 frost strain
    const fanNorm = input.electricalCutout ? 0 : clamp(input.climateFanSpeed / 3, 0, 1);
    const airflowFreq =
      input.climateAirflow === 'defrost'
        ? 780
        : input.climateAirflow === 'floor'
          ? 340
          : input.climateAirflow === 'recirc'
            ? 430
            : 540;
    const frostJitter = input.hvacAnomaly > 0.1 ? Math.sin(now * 19.3) * 45 * input.hvacAnomaly : 0;
    this.hvacFilter.frequency.setTargetAtTime(airflowFreq + frostJitter, now, 0.09);
    this.hvacGain.gain.setTargetAtTime(
      fanNorm * (0.085 + input.hvacAnomaly * 0.045),
      now,
      0.1,
    );

    // 4. Synchronized wiper blade sweep on stroke reversal (debounced via voicePool)
    const wiperDelta = input.wiperAngleRad - this.lastWiperAngle;
    const wiperDir = Math.abs(wiperDelta) > 0.002 ? Math.sign(wiperDelta) : 0;
    if (
      input.wiperMode !== 'off' &&
      !input.electricalCutout &&
      wiperDir !== 0 &&
      this.lastWiperDir !== 0 &&
      wiperDir !== this.lastWiperDir
    ) {
      this.playWiperSweep(input.nowMs, wiperDir > 0);
    }
    this.lastWiperAngle = input.wiperAngleRad;
    if (wiperDir !== 0) this.lastWiperDir = wiperDir;

    // 5. Synchronized turn-signal thermal flasher relay tick-tock
    if (input.turnSignal !== 0 && !input.electricalCutout) {
      if (input.nowMs - this.lastTurnTickMs >= 420) {
        this.lastTurnTickMs = input.nowMs;
        this.turnTickPhase = !this.turnTickPhase;
        this.playTurnSignalRelay(input.nowMs, this.turnTickPhase);
      }
    }

    // 6. Debounced suspension thud & subtle Mile 2 cabin chassis rattle
    if (input.maxSuspensionVel > 1.38) {
      const intensity = clamp((input.maxSuspensionVel - 1.25) / 2.2, 0.15, 1.0);
      this.playSuspensionThud(intensity, input.nowMs);
    } else if (input.isRoughMile2 && Math.abs(input.speedMps) > 8 && input.maxSuspensionVel > 0.65) {
      this.playCabinRattle(clamp(input.maxSuspensionVel / 1.4, 0.15, 0.65), input.nowMs);
    }

    const active = [...eng.activeLayers];
    if (Math.abs(input.speedMps) > 1.2) active.push(`road_${road.surfaceLabel}`);
    if (fanNorm > 0.05) active.push(`hvac_${input.climateAirflow}`);
    if (input.wiperMode !== 'off') active.push('wipers');
    this.activeLayerNames = active;
  }

  private playWiperSweep(nowMs: number, forwardStroke: boolean): void {
    if (!this.voicePool.tryAcquireCooldown('wiper_sweep', 360, nowMs)) return;
    const chain = this.spatial.createOneShotChain({
      space: 'cabin',
      position: { x: 0.0, y: 0.18, z: 0.72 },
      bus: 'cabin',
      refDistanceM: 0.9,
      maxDistanceM: 8,
    });
    if (!chain) return;

    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(forwardStroke ? 680 : 540, now);
    bp.frequency.exponentialRampToValueAtTime(forwardStroke ? 420 : 660, now + 0.24);
    bp.Q.value = 2.4;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.055, now + 0.045);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.26);

    src.connect(bp);
    bp.connect(g);
    g.connect(chain.input);

    const cleanup = () => {
      try {
        src.stop();
      } catch {
        // Ignore
      }
      try {
        src.disconnect();
        bp.disconnect();
        g.disconnect();
      } catch {
        // Ignore
      }
      chain.cleanup();
    };

    const id = this.voicePool.allocate({
      tag: 'foley',
      priority: 2,
      durationMs: 310,
      nowMs,
      nodeCount: 3 + chain.nodeCount,
      stopAndCleanup: cleanup,
    });
    if (id === null) {
      cleanup();
      return;
    }
    src.start(now);
    src.stop(now + 0.28);
  }

  private playTurnSignalRelay(nowMs: number, highTick: boolean): void {
    if (!this.voicePool.tryAcquireCooldown('turn_relay', 360, nowMs)) return;
    const chain = this.spatial.createOneShotChain({
      space: 'cabin',
      position: { x: -0.18, y: -0.15, z: 0.52 },
      bus: 'cabin',
      refDistanceM: 0.7,
      maxDistanceM: 6,
    });
    if (!chain) return;

    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(highTick ? 960 : 720, now);
    osc.frequency.exponentialRampToValueAtTime(highTick ? 310 : 240, now + 0.028);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.075, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.032);
    osc.connect(g);
    g.connect(chain.input);

    const cleanup = () => {
      try {
        osc.stop();
      } catch {
        // Ignore
      }
      try {
        osc.disconnect();
        g.disconnect();
      } catch {
        // Ignore
      }
      chain.cleanup();
    };

    const id = this.voicePool.allocate({
      tag: 'foley',
      priority: 3,
      durationMs: 65,
      nowMs,
      nodeCount: 2 + chain.nodeCount,
      stopAndCleanup: cleanup,
    });
    if (id === null) {
      cleanup();
      return;
    }
    osc.start(now);
    osc.stop(now + 0.04);
  }

  public playSuspensionThud(intensity = 0.5, nowMs = Date.now()): void {
    if (this.disposed) return;
    if (!this.voicePool.tryAcquireCooldown('suspension_thud', 230, nowMs)) return;

    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const lp = this.ctx.createBiquadFilter();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(78 + intensity * 18, now);
    osc.frequency.exponentialRampToValueAtTime(32, now + 0.13);
    lp.type = 'lowpass';
    lp.frequency.value = 180;
    gain.gain.setValueAtTime(0.16 * clamp(intensity, 0.15, 1), now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.15);

    osc.connect(lp);
    lp.connect(gain);
    gain.connect(this.mixer.getBus('vehicle'));

    const cleanup = () => {
      try {
        osc.stop();
      } catch {
        // Ignore
      }
      try {
        osc.disconnect();
        lp.disconnect();
        gain.disconnect();
      } catch {
        // Ignore
      }
    };

    const id = this.voicePool.allocate({
      tag: 'foley',
      priority: 4,
      durationMs: 190,
      nowMs,
      nodeCount: 3,
      stopAndCleanup: cleanup,
    });
    if (id === null) {
      cleanup();
      return;
    }
    osc.start(now);
    osc.stop(now + 0.16);
  }

  private playCabinRattle(intensity: number, nowMs: number): void {
    if (!this.voicePool.tryAcquireCooldown('cabin_rattle', 650, nowMs)) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 440;
    bp.Q.value = 3.2;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.035 * intensity, now + 0.03);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.14);

    src.connect(bp);
    bp.connect(g);
    g.connect(this.mixer.getBus('cabin'));

    const cleanup = () => {
      try {
        src.stop();
      } catch {
        // Ignore
      }
      try {
        src.disconnect();
        bp.disconnect();
        g.disconnect();
      } catch {
        // Ignore
      }
    };

    const id = this.voicePool.allocate({
      tag: 'foley',
      priority: 1,
      durationMs: 180,
      nowMs,
      nodeCount: 3,
      stopAndCleanup: cleanup,
    });
    if (id === null) {
      cleanup();
      return;
    }
    src.start(now);
    src.stop(now + 0.16);
  }

  public playIgnitionCrank(nowMs = Date.now()): void {
    if (this.disposed) return;
    if (!this.voicePool.tryAcquireCooldown('ignition_crank', 450, nowMs)) return;

    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const lp = this.ctx.createBiquadFilter();
    const gain = this.ctx.createGain();
    osc.type = 'sawtooth';
    // Realistic 3-compression-stroke Volvo starter motor cadence
    osc.frequency.setValueAtTime(84, now);
    osc.frequency.setValueAtTime(68, now + 0.09);
    osc.frequency.setValueAtTime(92, now + 0.18);
    osc.frequency.setValueAtTime(72, now + 0.27);
    osc.frequency.setValueAtTime(98, now + 0.36);
    osc.frequency.exponentialRampToValueAtTime(52, now + 0.56);

    lp.type = 'lowpass';
    lp.frequency.value = 340;
    gain.gain.setValueAtTime(0.18, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.58);

    osc.connect(lp);
    lp.connect(gain);
    gain.connect(this.mixer.getBus('vehicle'));
    gain.connect(this.cabinSlapDelay);

    const cleanup = () => {
      try {
        osc.stop();
      } catch {
        // Ignore
      }
      try {
        osc.disconnect();
        lp.disconnect();
        gain.disconnect();
      } catch {
        // Ignore
      }
    };

    const id = this.voicePool.allocate({
      tag: 'foley',
      priority: 7,
      durationMs: 620,
      nowMs,
      nodeCount: 3,
      stopAndCleanup: cleanup,
    });
    if (id === null) {
      cleanup();
      return;
    }
    osc.start(now);
    osc.stop(now + 0.6);
  }

  public playGearShift(nowMs = Date.now()): void {
    if (this.disposed) return;
    if (!this.voicePool.tryAcquireCooldown('gear_shift', 140, nowMs)) return;
    const chain = this.spatial.createOneShotChain({
      space: 'cabin',
      position: { x: 0.28, y: -0.34, z: 0.25 },
      bus: 'cabin',
      refDistanceM: 0.8,
      maxDistanceM: 6,
    });
    if (!chain) return;

    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(220, now);
    osc.frequency.exponentialRampToValueAtTime(68, now + 0.085);
    gain.gain.setValueAtTime(0.17, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.095);

    osc.connect(gain);
    gain.connect(chain.input);
    gain.connect(this.cabinSlapDelay);

    const cleanup = () => {
      try {
        osc.stop();
      } catch {
        // Ignore
      }
      try {
        osc.disconnect();
        gain.disconnect();
      } catch {
        // Ignore
      }
      chain.cleanup();
    };

    const id = this.voicePool.allocate({
      tag: 'foley',
      priority: 5,
      durationMs: 140,
      nowMs,
      nodeCount: 2 + chain.nodeCount,
      stopAndCleanup: cleanup,
    });
    if (id === null) {
      cleanup();
      return;
    }
    osc.start(now);
    osc.stop(now + 0.11);
  }

  public playCockpitFoley(
    controlId: string,
    nowMs = Date.now(),
  ): void {
    if (this.disposed) return;
    if (controlId === 'ignition') {
      this.playIgnitionCrank(nowMs);
      return;
    }
    if (controlId === 'gear_shifter') {
      this.playGearShift(nowMs);
      return;
    }
    if (controlId === 'door_driver' || controlId === 'door_passenger') {
      this.playDoorCreak(nowMs);
      return;
    }

    const isHeavy =
      controlId === 'handbrake' ||
      controlId === 'glovebox' ||
      controlId === 'headlights' ||
      controlId === 'high_beams';

    const pos =
      controlId === 'glovebox'
        ? { x: 0.72, y: -0.18, z: 0.56 }
        : controlId === 'handbrake'
          ? { x: 0.3, y: -0.35, z: -0.05 }
          : controlId.startsWith('radio') || controlId.startsWith('climate')
            ? { x: 0.34, y: -0.08, z: 0.55 }
            : { x: -0.12, y: -0.06, z: 0.54 };

    const chain = this.spatial.createOneShotChain({
      space: 'cabin',
      position: pos,
      bus: 'cabin',
      refDistanceM: 0.7,
      maxDistanceM: 6,
    });
    if (!chain) return;

    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = isHeavy ? 'sawtooth' : 'triangle';
    const baseHz =
      controlId === 'handbrake'
        ? 165
        : controlId === 'glovebox'
          ? 145
          : controlId === 'headlights' || controlId === 'high_beams'
            ? 290
            : 540;
    osc.frequency.setValueAtTime(baseHz, now);
    osc.frequency.exponentialRampToValueAtTime(isHeavy ? 62 : 195, now + (isHeavy ? 0.08 : 0.045));
    gain.gain.setValueAtTime(isHeavy ? 0.16 : 0.11, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + (isHeavy ? 0.095 : 0.055));

    osc.connect(gain);
    gain.connect(chain.input);
    gain.connect(this.cabinSlapDelay);

    const cleanup = () => {
      try {
        osc.stop();
      } catch {
        // Ignore
      }
      try {
        osc.disconnect();
        gain.disconnect();
      } catch {
        // Ignore
      }
      chain.cleanup();
    };

    const id = this.voicePool.allocate({
      tag: 'foley',
      priority: 5,
      durationMs: 130,
      nowMs,
      nodeCount: 2 + chain.nodeCount,
      stopAndCleanup: cleanup,
    });
    if (id === null) {
      cleanup();
      return;
    }
    osc.start(now);
    osc.stop(now + 0.11);
  }

  public playDoorCreak(nowMs = Date.now()): void {
    if (this.disposed) return;
    if (!this.voicePool.tryAcquireCooldown('door_creak', 280, nowMs)) return;

    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const lp = this.ctx.createBiquadFilter();
    const gain = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(175, now);
    osc.frequency.exponentialRampToValueAtTime(94, now + 0.24);
    lp.type = 'lowpass';
    lp.frequency.value = 520;
    gain.gain.setValueAtTime(0.11, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.26);

    osc.connect(lp);
    lp.connect(gain);
    gain.connect(this.mixer.getBus('cabin'));
    gain.connect(this.cabinSlapDelay);

    const cleanup = () => {
      try {
        osc.stop();
      } catch {
        // Ignore
      }
      try {
        osc.disconnect();
        lp.disconnect();
        gain.disconnect();
      } catch {
        // Ignore
      }
    };

    const id = this.voicePool.allocate({
      tag: 'foley',
      priority: 6,
      durationMs: 310,
      nowMs,
      nodeCount: 3,
      stopAndCleanup: cleanup,
    });
    if (id === null) {
      cleanup();
      return;
    }
    osc.start(now);
    osc.stop(now + 0.28);
  }

  /**
   * Non-graphic, peak-bounded chassis/guardrail thud with strict debounce (Phase 07 §10).
   */
  public playBarrierImpact(impactSpeedMps = 6, nowMs = Date.now()): void {
    if (this.disposed) return;
    if (!this.voicePool.tryAcquireCooldown('barrier_impact', 320, nowMs)) return;

    const severity = clamp(impactSpeedMps / 16, 0.25, 1.0);
    const now = this.ctx.currentTime;

    const osc = this.ctx.createOscillator();
    const lp = this.ctx.createBiquadFilter();
    const g = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(112 * (0.85 + severity * 0.25), now);
    osc.frequency.exponentialRampToValueAtTime(28, now + 0.28);
    lp.type = 'lowpass';
    lp.frequency.value = 320 + severity * 260;
    g.gain.setValueAtTime(0.28 * severity, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.32);

    const scrapeSrc = this.ctx.createBufferSource();
    scrapeSrc.buffer = this.noiseBuffer;
    const scrapeBp = this.ctx.createBiquadFilter();
    scrapeBp.type = 'bandpass';
    scrapeBp.frequency.value = 680;
    scrapeBp.Q.value = 1.6;
    const scrapeGain = this.ctx.createGain();
    scrapeGain.gain.setValueAtTime(0.12 * severity, now);
    scrapeGain.gain.exponentialRampToValueAtTime(0.001, now + 0.24);

    osc.connect(lp);
    lp.connect(g);
    g.connect(this.mixer.getBus('vehicle'));

    scrapeSrc.connect(scrapeBp);
    scrapeBp.connect(scrapeGain);
    scrapeGain.connect(this.mixer.getBus('vehicle'));

    const cleanup = () => {
      try {
        osc.stop();
        scrapeSrc.stop();
      } catch {
        // Ignore
      }
      try {
        osc.disconnect();
        lp.disconnect();
        g.disconnect();
        scrapeSrc.disconnect();
        scrapeBp.disconnect();
        scrapeGain.disconnect();
      } catch {
        // Ignore
      }
    };

    const id = this.voicePool.allocate({
      tag: 'foley',
      priority: 8,
      durationMs: 360,
      nowMs,
      nodeCount: 6,
      stopAndCleanup: cleanup,
    });
    if (id === null) {
      cleanup();
      return;
    }
    osc.start(now);
    osc.stop(now + 0.34);
    scrapeSrc.start(now);
    scrapeSrc.stop(now + 0.26);
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    const oscs = [this.idleOsc, this.lowOsc, this.midOsc, this.highOsc, this.loadOsc];
    for (const o of oscs) {
      try {
        o.stop();
        o.disconnect();
      } catch {
        // Ignore
      }
    }
    const nodes: AudioNode[] = [
      this.idleGain,
      this.lowFilter,
      this.lowGain,
      this.midFilter,
      this.midGain,
      this.highFilter,
      this.highGain,
      this.loadFilter,
      this.loadGain,
      this.engineBus,
      this.engineFirewallFilter,
      this.cabinSlapDelay,
      this.cabinSlapFilter,
      this.cabinSlapGain,
      ...this.roadNodes,
    ];
    for (const n of nodes) {
      try {
        if ('stop' in n && typeof (n as AudioBufferSourceNode).stop === 'function') {
          (n as AudioBufferSourceNode).stop();
        }
      } catch {
        // Ignore
      }
      try {
        n.disconnect();
      } catch {
        // Ignore
      }
    }
    this.disposedNodes = this.createdNodes;
  }
}
