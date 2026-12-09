import {
  ALL_AUDIO_BUS_IDS,
  DEFAULT_AUDIO_MIX_SETTINGS,
  clampVolume,
  type AudioBusId,
  type AudioMixSettings,
  type AudioOutputMode,
} from './audioTypes';

export interface DuckingState {
  cinematicDuck: number; // 0..1 (reduces environment & radio during Mile 9/11 cinematics)
  storyDuck: number; // 0..1 (gently clears space during sparse Mile 4/7 cues)
  tabHidden: boolean;
  paused: boolean;
}

export interface ComputedBusGains {
  master: number;
  music: number;
  environment: number;
  vehicle: number;
  cabin: number;
  radio: number;
  entity: number;
  ui: number;
  cinematic: number;
}

/**
 * Pure, unit-testable gain staging & selective ducking calculator (Phase 07 §5).
 *
 * Guarantees:
 * - Master mute or masterVolume === 0 drives master gain strictly to 0 (no scare can bypass mute).
 * - Tab hidden cleanly fades master gain to 0 to respect browser background suspension.
 * - Reduced Audio Intensity softly bounds entity/cinematic dynamic peaks while keeping vehicle/UI clear.
 * - All bus outputs stay safely clamped in [0, 1].
 */
export function computeBusTargetGains(
  settings: AudioMixSettings,
  ducking: DuckingState,
): ComputedBusGains {
  const masterBase = settings.muted || ducking.tabHidden ? 0 : clampVolume(settings.masterVolume, 0.65);
  // Master headroom scale (0.72 max linear) leaving generous room before DynamicsCompressor limiter
  const master = Number((masterBase * 0.72).toFixed(4));

  const reduced = Boolean(settings.reducedAudioIntensity);
  const cinDuck = Math.max(0, Math.min(1, ducking.cinematicDuck));
  const storyDuck = Math.max(0, Math.min(1, ducking.storyDuck));

  // Pausing lowers continuous world/vehicle buses smoothly while keeping UI clicks audible
  const pauseWorldScale = ducking.paused ? 0.0 : 1.0;

  const music = clampVolume(settings.musicVolume, 0.72) * (1 - cinDuck * 0.25) * pauseWorldScale;
  const environment =
    clampVolume(settings.environmentVolume, 0.8) *
    (1 - cinDuck * 0.55) *
    (1 - storyDuck * 0.25) *
    pauseWorldScale;
  const vehicle =
    clampVolume(settings.vehicleVolume, 0.82) * (1 - cinDuck * 0.35) * pauseWorldScale;
  const cabin =
    clampVolume(settings.vehicleVolume, 0.82) * (1 - cinDuck * 0.25) * pauseWorldScale;
  const radio =
    clampVolume(settings.radioVolume, 0.75) *
    (1 - cinDuck * 0.65) *
    (1 - storyDuck * 0.2) *
    pauseWorldScale;
  const entity =
    clampVolume(settings.environmentVolume, 0.8) *
    (reduced ? 0.62 : 0.92) *
    pauseWorldScale;
  const ui = clampVolume(settings.uiVolume, 0.78);
  const cinematic =
    clampVolume(settings.musicVolume, 0.72) * (reduced ? 0.68 : 0.92) * pauseWorldScale;

  return {
    master,
    music: Number(clampVolume(music, 0).toFixed(4)),
    environment: Number(clampVolume(environment, 0).toFixed(4)),
    vehicle: Number(clampVolume(vehicle, 0).toFixed(4)),
    cabin: Number(clampVolume(cabin, 0).toFixed(4)),
    radio: Number(clampVolume(radio, 0).toFixed(4)),
    entity: Number(clampVolume(entity, 0).toFixed(4)),
    ui: Number(clampVolume(ui, 0).toFixed(4)),
    cinematic: Number(clampVolume(cinematic, 0).toFixed(4)),
  };
}

/**
 * Authoritative single-AudioContext 9-bus mixer with selective ducking,
 * final compressor/peak-protection limiter, mono/stereo output folding,
 * and live peak metering (Phase 07 §5 & §31).
 */
export class AudioMixer {
  public readonly ctx: AudioContext;
  private readonly busNodes: Record<AudioBusId, GainNode>;
  private readonly monoFoldNode: GainNode;
  private readonly limiterNode: DynamicsCompressorNode;
  private readonly analyserNode: AnalyserNode | null;
  private readonly analyserBuf: Float32Array<ArrayBuffer> | null;

  private settings: AudioMixSettings;
  private ducking: DuckingState = {
    cinematicDuck: 0,
    storyDuck: 0,
    tabHidden: false,
    paused: false,
  };
  private lastTargets: ComputedBusGains;
  private createdNodes = 0;
  private disposedNodes = 0;
  private disposed = false;

  constructor(ctx: AudioContext, initialSettings?: Partial<AudioMixSettings>) {
    this.ctx = ctx;
    this.settings = { ...DEFAULT_AUDIO_MIX_SETTINGS, ...(initialSettings ?? {}) };

    // Final peak-protection compressor/limiter stage (prevents clipping & startling spikes)
    this.limiterNode = ctx.createDynamicsCompressor();
    this.createdNodes += 1;
    this.applyLimiterProfile();

    // Mono/Stereo output stage immediately before destination
    this.monoFoldNode = ctx.createGain();
    this.monoFoldNode.gain.value = 1.0;
    this.createdNodes += 1;

    // Optional peak meter analyser (zero audio modification)
    if (typeof ctx.createAnalyser === 'function') {
      this.analyserNode = ctx.createAnalyser();
      this.analyserNode.fftSize = 256;
      this.analyserBuf = new Float32Array(new ArrayBuffer(this.analyserNode.fftSize * 4));
      this.createdNodes += 1;
    } else {
      this.analyserNode = null;
      this.analyserBuf = null;
    }

    // Create all 9 independently controlled buses
    const buses = {} as Record<AudioBusId, GainNode>;
    for (const id of ALL_AUDIO_BUS_IDS) {
      const g = ctx.createGain();
      g.gain.value = 0;
      buses[id] = g;
      this.createdNodes += 1;
    }
    this.busNodes = buses;

    // Route all 8 sub-buses strictly into Master -> Limiter -> MonoFold -> (Analyser) -> Destination
    for (const id of ALL_AUDIO_BUS_IDS) {
      if (id !== 'master') {
        this.busNodes[id].connect(this.busNodes.master);
      }
    }
    this.busNodes.master.connect(this.limiterNode);
    this.limiterNode.connect(this.monoFoldNode);
    if (this.analyserNode) {
      this.monoFoldNode.connect(this.analyserNode);
      this.analyserNode.connect(ctx.destination);
    } else {
      this.monoFoldNode.connect(ctx.destination);
    }

    this.applyOutputMode(this.settings.outputMode);
    this.lastTargets = computeBusTargetGains(this.settings, this.ducking);
    this.applyTargets(0.01);
  }

  private applyLimiterProfile(): void {
    const reduced = this.settings.reducedAudioIntensity;
    this.limiterNode.threshold.value = reduced ? -14 : -9;
    this.limiterNode.knee.value = reduced ? 16 : 10;
    this.limiterNode.ratio.value = reduced ? 12 : 8;
    this.limiterNode.attack.value = 0.003;
    this.limiterNode.release.value = 0.14;
  }

  private applyOutputMode(mode: AudioOutputMode): void {
    try {
      if (mode === 'mono') {
        this.monoFoldNode.channelCount = 1;
        this.monoFoldNode.channelCountMode = 'explicit';
        this.monoFoldNode.channelInterpretation = 'speakers';
      } else {
        this.monoFoldNode.channelCount = 2;
        this.monoFoldNode.channelCountMode = 'max';
        this.monoFoldNode.channelInterpretation = 'speakers';
      }
    } catch {
      // Ignore browser channelCount quirks safely
    }
  }

  public getBus(id: AudioBusId): GainNode {
    return this.busNodes[id];
  }

  public getSettings(): AudioMixSettings {
    return { ...this.settings };
  }

  public getBusLevels(): Record<AudioBusId, number> {
    return { ...this.lastTargets };
  }

  public updateSettings(patch: Partial<AudioMixSettings>, rampS = 0.05): void {
    if (this.disposed) return;
    const prevMode = this.settings.outputMode;
    const prevReduced = this.settings.reducedAudioIntensity;
    this.settings = {
      ...this.settings,
      ...patch,
      masterVolume: clampVolume(patch.masterVolume ?? this.settings.masterVolume, 0.65),
      musicVolume: clampVolume(patch.musicVolume ?? this.settings.musicVolume, 0.72),
      environmentVolume: clampVolume(
        patch.environmentVolume ?? this.settings.environmentVolume,
        0.8,
      ),
      vehicleVolume: clampVolume(patch.vehicleVolume ?? this.settings.vehicleVolume, 0.82),
      radioVolume: clampVolume(patch.radioVolume ?? this.settings.radioVolume, 0.75),
      uiVolume: clampVolume(patch.uiVolume ?? this.settings.uiVolume, 0.78),
    };
    if (this.settings.outputMode !== prevMode) {
      this.applyOutputMode(this.settings.outputMode);
    }
    if (this.settings.reducedAudioIntensity !== prevReduced) {
      this.applyLimiterProfile();
    }
    this.lastTargets = computeBusTargetGains(this.settings, this.ducking);
    this.applyTargets(rampS);
  }

  public updateDucking(patch: Partial<DuckingState>, rampS = 0.12): void {
    if (this.disposed) return;
    this.ducking = { ...this.ducking, ...patch };
    this.lastTargets = computeBusTargetGains(this.settings, this.ducking);
    this.applyTargets(rampS);
  }

  private applyTargets(timeConstantS: number): void {
    if (this.disposed) return;
    const now = this.ctx.currentTime;
    const tc = Math.max(0.012, timeConstantS);
    for (const id of ALL_AUDIO_BUS_IDS) {
      const target = this.lastTargets[id];
      const param = this.busNodes[id].gain;
      if (typeof param.setTargetAtTime === 'function') {
        param.setTargetAtTime(target, now, tc);
      } else {
        param.value = target;
      }
    }
  }

  public samplePeakLevel(): { linear: number; db: number } {
    if (!this.analyserNode || !this.analyserBuf || this.disposed) {
      return { linear: 0, db: -96 };
    }
    try {
      this.analyserNode.getFloatTimeDomainData(this.analyserBuf);
      let peak = 0;
      for (let i = 0; i < this.analyserBuf.length; i++) {
        const a = Math.abs(this.analyserBuf[i]);
        if (a > peak) peak = a;
      }
      const db = peak > 0.00002 ? 20 * Math.log10(peak) : -96;
      return { linear: Number(peak.toFixed(4)), db: Number(db.toFixed(1)) };
    } catch {
      return { linear: 0, db: -96 };
    }
  }

  public getNodeCounts(): { created: number; disposed: number } {
    return { created: this.createdNodes, disposed: this.disposedNodes };
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const id of ALL_AUDIO_BUS_IDS) {
      try {
        this.busNodes[id].disconnect();
      } catch {
        // Already disconnected
      }
      this.disposedNodes += 1;
    }
    try {
      this.limiterNode.disconnect();
    } catch {
      // Ignore
    }
    this.disposedNodes += 1;
    try {
      this.monoFoldNode.disconnect();
    } catch {
      // Ignore
    }
    this.disposedNodes += 1;
    if (this.analyserNode) {
      try {
        this.analyserNode.disconnect();
      } catch {
        // Ignore
      }
      this.disposedNodes += 1;
    }
  }
}
