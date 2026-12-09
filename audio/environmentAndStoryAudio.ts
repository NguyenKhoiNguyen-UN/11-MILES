import type { StoryAudioDirectives, ScheduledSpatialAudioCue } from '../story/storyDirector';
import type { AudioMixer } from './audioMixer';
import type { AudioSubtitleCue } from './audioTypes';
import type { SpatialEmitterSystem } from './spatialEmitterSystem';
import type { AudioVoicePool } from './voicePool';

export interface MileSoundscapeProfile {
  readonly mile: number; // 1..11, or 12 for Final Segment
  readonly profileId: string;
  readonly rainGain: number;
  readonly windGain: number;
  readonly windCutoffHz: number;
  readonly waterGain: number;
  readonly emberGain: number;
  readonly tensionBedGain: number;
  readonly wildlifeChancePerSec: number;
  readonly hollowness: number;
  readonly cinematicDuck: number;
  readonly storyDuck: number;
  readonly quietContrast: boolean;
}

export interface OpeningAudioInput {
  active: boolean;
  elapsedS: number;
  sceneId: string;
  nowMs: number;
}

export interface PreparationAudioInput {
  active: boolean;
  zone: 'house' | 'garage' | 'outdoors' | 'station' | 'transition';
  interiorRainMix: number; // 0 = outdoors, 1 = indoors
  factoryHumLevel: number;
  inVehicle: boolean;
  doorOpenness: number;
  windowOpenness: number;
  transitionProgress: number;
  nowMs: number;
}

export interface EndingAudioHookState {
  prepared: boolean;
  endingId: string | null;
  crossfadeS: number;
}

export interface EndingAudioInput {
  active: boolean;
  stage: 'FINAL_DESTINATION' | 'EPILOGUE' | 'CREDITS' | 'RESULTS';
  stageTimeS: number;
  shotId: string;
  nowMs: number;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

/**
 * Authoritative 12-segment Narrative Soundscape Profile Table (Phase 07 §§15–24).
 *
 * Pure and deterministic so tests can verify every single mile (Miles 1–11 + Final Segment),
 * including Mile 5 Moonlit Lake quiet beauty and Mile 10 Unnatural Silence (low floor, never dead mute).
 */
export function computeMileSoundscapeProfile(
  mileIndex: number,
  storyAudio?: StoryAudioDirectives | null,
  overrides?: {
    windIntensity?: number;
    waterAmbienceMix?: number;
    emberParticleMix?: number;
    cinematicActive?: boolean;
  },
): MileSoundscapeProfile {
  const m = Math.max(1, Math.min(12, Math.round(mileIndex || 1)));
  const sa = storyAudio ?? null;
  const ambMult = sa ? clamp(sa.ambienceGainMult, 0.14, 1.35) : 1.0;
  const hollow = sa ? clamp(sa.silenceHollowness, 0, 1) : 0;
  const windBoost = sa ? clamp(sa.windGustBoost, 0, 1) : 0;
  const wildlifeGap = sa ? clamp(sa.wildlifeGap, 0, 1) : 0;
  const extWind = clamp(overrides?.windIntensity ?? 0.3, 0, 1);
  const extWater = clamp(overrides?.waterAmbienceMix ?? 0, 0, 1);
  const extEmber = clamp(overrides?.emberParticleMix ?? 0, 0, 1);
  const cinActive = Boolean(overrides?.cinematicActive);

  let base: MileSoundscapeProfile;
  switch (m) {
    case 1:
      base = {
        mile: 1,
        profileId: 'mile_01_pine_entry',
        rainGain: 0.14,
        windGain: 0.11,
        windCutoffHz: 680,
        waterGain: 0,
        emberGain: 0,
        tensionBedGain: 0,
        wildlifeChancePerSec: 0.16,
        hollowness: 0,
        cinematicDuck: 0,
        storyDuck: 0,
        quietContrast: false,
      };
      break;
    case 2:
      base = {
        mile: 2,
        profileId: 'mile_02_rough_road',
        rainGain: 0.12,
        windGain: 0.14,
        windCutoffHz: 640,
        waterGain: 0,
        emberGain: 0,
        tensionBedGain: 0.02,
        wildlifeChancePerSec: 0.08,
        hollowness: 0.05,
        cinematicDuck: 0,
        storyDuck: 0.05,
        quietContrast: false,
      };
      break;
    case 3:
      base = {
        mile: 3,
        profileId: 'mile_03_eyes_in_woods',
        rainGain: 0.09,
        windGain: 0.13,
        windCutoffHz: 560,
        waterGain: 0,
        emberGain: 0,
        tensionBedGain: 0.05,
        wildlifeChancePerSec: 0.03,
        hollowness: 0.14,
        cinematicDuck: 0,
        storyDuck: 0.18,
        quietContrast: false,
      };
      break;
    case 4:
      base = {
        mile: 4,
        profileId: 'mile_04_unexplained_presence',
        rainGain: 0.08,
        windGain: 0.12,
        windCutoffHz: 510,
        waterGain: 0,
        emberGain: 0,
        tensionBedGain: 0.06,
        wildlifeChancePerSec: 0.015,
        hollowness: 0.22,
        cinematicDuck: 0,
        storyDuck: 0.24,
        quietContrast: false,
      };
      break;
    case 5:
      // Intentional Quiet Contrast: Moonlit Lake shoreline beauty, zero aggressive tension drone
      base = {
        mile: 5,
        profileId: 'mile_05_moonlit_lake',
        rainGain: 0.03,
        windGain: 0.09,
        windCutoffHz: 760,
        waterGain: 0.24,
        emberGain: 0,
        tensionBedGain: 0,
        wildlifeChancePerSec: 0.02,
        hollowness: 0.04,
        cinematicDuck: 0,
        storyDuck: 0,
        quietContrast: true,
      };
      break;
    case 6:
      base = {
        mile: 6,
        profileId: 'mile_06_radio_anomaly',
        rainGain: 0.1,
        windGain: 0.12,
        windCutoffHz: 600,
        waterGain: 0.02,
        emberGain: 0,
        tensionBedGain: 0.04,
        wildlifeChancePerSec: 0.01,
        hollowness: 0.15,
        cinematicDuck: 0,
        storyDuck: 0.22,
        quietContrast: false,
      };
      break;
    case 7:
      base = {
        mile: 7,
        profileId: 'mile_07_something_in_car',
        rainGain: 0.07,
        windGain: 0.09,
        windCutoffHz: 460,
        waterGain: 0,
        emberGain: 0,
        tensionBedGain: 0.06,
        wildlifeChancePerSec: 0,
        hollowness: 0.28,
        cinematicDuck: 0,
        storyDuck: 0.34,
        quietContrast: false,
      };
      break;
    case 8:
      base = {
        mile: 8,
        profileId: 'mile_08_frost_cold',
        rainGain: 0.025,
        windGain: 0.21,
        windCutoffHz: 1120,
        waterGain: 0,
        emberGain: 0,
        tensionBedGain: 0.07,
        wildlifeChancePerSec: 0,
        hollowness: 0.24,
        cinematicDuck: 0,
        storyDuck: 0.18,
        quietContrast: false,
      };
      break;
    case 9:
      base = {
        mile: 9,
        profileId: 'mile_09_blind_threshold',
        rainGain: 0.04,
        windGain: 0.16,
        windCutoffHz: 520,
        waterGain: 0,
        emberGain: 0.03,
        tensionBedGain: 0.1,
        wildlifeChancePerSec: 0,
        hollowness: 0.45,
        cinematicDuck: cinActive ? 0.68 : 0.18,
        storyDuck: 0.32,
        quietContrast: false,
      };
      break;
    case 10:
      // Intentional Negative Space: Unnatural Silence — low ambience floor, NEVER dead digital mute
      base = {
        mile: 10,
        profileId: 'mile_10_unnatural_silence',
        rainGain: 0.014,
        windGain: 0.026,
        windCutoffHz: 340,
        waterGain: 0,
        emberGain: 0.015,
        tensionBedGain: 0.018,
        wildlifeChancePerSec: 0,
        hollowness: 0.85,
        cinematicDuck: 0,
        storyDuck: 0.12,
        quietContrast: true,
      };
      break;
    case 11:
      base = {
        mile: 11,
        profileId: 'mile_11_final_convergence',
        rainGain: 0.03,
        windGain: 0.22,
        windCutoffHz: 880,
        waterGain: 0,
        emberGain: 0.16,
        tensionBedGain: 0.12,
        wildlifeChancePerSec: 0,
        hollowness: 0.22,
        cinematicDuck: cinActive ? 0.52 : 0.14,
        storyDuck: 0.25,
        quietContrast: false,
      };
      break;
    default:
      // Mile 12: Final Segment dawn-gray threshold recovery
      base = {
        mile: 12,
        profileId: 'final_segment_dawn_threshold',
        rainGain: 0.045,
        windGain: 0.11,
        windCutoffHz: 780,
        waterGain: 0.04,
        emberGain: 0,
        tensionBedGain: 0,
        wildlifeChancePerSec: 0.06,
        hollowness: 0.05,
        cinematicDuck: 0,
        storyDuck: 0,
        quietContrast: true,
      };
      break;
  }

  return {
    ...base,
    rainGain: Number(clamp(base.rainGain * ambMult, 0.008, 0.32).toFixed(4)),
    windGain: Number(
      clamp((base.windGain + extWind * 0.05 + windBoost * 0.08) * ambMult, 0.015, 0.36).toFixed(4),
    ),
    waterGain: Number(clamp(Math.max(base.waterGain, extWater * 0.24), 0, 0.32).toFixed(4)),
    emberGain: Number(clamp(Math.max(base.emberGain, extEmber * 0.15), 0, 0.24).toFixed(4)),
    tensionBedGain: Number(clamp(base.tensionBedGain, 0, 0.16).toFixed(4)),
    wildlifeChancePerSec: Number(
      clamp(base.wildlifeChancePerSec * (1 - wildlifeGap), 0, 0.25).toFixed(4),
    ),
    hollowness: Number(clamp(Math.max(base.hollowness, hollow), 0, 1).toFixed(4)),
  };
}

/**
 * Environment, Opening Cinematic, Daniel Miller Motif, and 12-Mile Story Audio Controller
 * (Phase 07 §§13–25).
 */
export class EnvironmentAndStoryAudioController {
  private readonly ctx: AudioContext;
  private readonly mixer: AudioMixer;
  private readonly voicePool: AudioVoicePool;
  private readonly spatial: SpatialEmitterSystem;
  private readonly noiseBuffer: AudioBuffer;
  private rngNext: () => number;

  // Persistent environment beds (zero per-frame node allocations)
  private readonly rainSrc: AudioBufferSourceNode;
  private readonly rainFilter: BiquadFilterNode;
  private readonly rainGain: GainNode;
  private readonly windSrc: AudioBufferSourceNode;
  private readonly windFilter: BiquadFilterNode;
  private readonly windGain: GainNode;
  private readonly waterSrc: AudioBufferSourceNode;
  private readonly waterFilter: BiquadFilterNode;
  private readonly waterGain: GainNode;
  private readonly factoryOsc: OscillatorNode;
  private readonly factoryFilter: BiquadFilterNode;
  private readonly factoryGain: GainNode;
  private readonly tensionOsc: OscillatorNode;
  private readonly tensionFilter: BiquadFilterNode;
  private readonly tensionGain: GainNode;

  private currentProfileId = 'idle';
  private currentStoryAudioEvent: string | null = null;
  private activeSubtitle: AudioSubtitleCue | null = null;
  private openingFiredKeys = new Set<string>();
  private endingFiredKeys = new Set<string>();
  private lastClockTickSec = -1;
  private mileMotifPlayed = new Set<number>();
  private wildlifeCooldownMs = 0;
  private endingHook: EndingAudioHookState = {
    prepared: false,
    endingId: null,
    crossfadeS: 1.5,
  };
  private createdNodes = 0;
  private disposedNodes = 0;
  private disposed = false;

  constructor(
    ctx: AudioContext,
    mixer: AudioMixer,
    voicePool: AudioVoicePool,
    spatial: SpatialEmitterSystem,
    noiseBuffer: AudioBuffer,
    rngNext?: () => number,
  ) {
    this.ctx = ctx;
    this.mixer = mixer;
    this.voicePool = voicePool;
    this.spatial = spatial;
    this.noiseBuffer = noiseBuffer;
    this.rngNext = rngNext ?? (() => 0.5);

    const envBus = mixer.getBus('environment');
    const cinBus = mixer.getBus('cinematic');

    // 1. Rain bed
    this.rainSrc = ctx.createBufferSource();
    this.rainSrc.buffer = noiseBuffer;
    this.rainSrc.loop = true;
    this.rainFilter = ctx.createBiquadFilter();
    this.rainFilter.type = 'lowpass';
    this.rainFilter.frequency.value = 1400;
    this.rainGain = ctx.createGain();
    this.rainGain.gain.value = 0;
    this.rainSrc.connect(this.rainFilter);
    this.rainFilter.connect(this.rainGain);
    this.rainGain.connect(envBus);
    this.rainSrc.start();

    // 2. Forest canopy wind / frost air bed
    this.windSrc = ctx.createBufferSource();
    this.windSrc.buffer = noiseBuffer;
    this.windSrc.loop = true;
    this.windFilter = ctx.createBiquadFilter();
    this.windFilter.type = 'bandpass';
    this.windFilter.frequency.value = 620;
    this.windFilter.Q.value = 1.05;
    this.windGain = ctx.createGain();
    this.windGain.gain.value = 0;
    this.windSrc.connect(this.windFilter);
    this.windFilter.connect(this.windGain);
    this.windGain.connect(envBus);
    this.windSrc.start();

    // 3. Mile 5 Moonlit Lake shoreline water / ember shimmer bed
    this.waterSrc = ctx.createBufferSource();
    this.waterSrc.buffer = noiseBuffer;
    this.waterSrc.loop = true;
    this.waterFilter = ctx.createBiquadFilter();
    this.waterFilter.type = 'bandpass';
    this.waterFilter.frequency.value = 540;
    this.waterFilter.Q.value = 0.9;
    this.waterGain = ctx.createGain();
    this.waterGain.gain.value = 0;
    this.waterSrc.connect(this.waterFilter);
    this.waterFilter.connect(this.waterGain);
    this.waterGain.connect(envBus);
    this.waterSrc.start();

    // 4. Industrial / garage fluorescent / Pinecrest station hum
    this.factoryOsc = ctx.createOscillator();
    this.factoryOsc.type = 'triangle';
    this.factoryOsc.frequency.value = 58;
    this.factoryFilter = ctx.createBiquadFilter();
    this.factoryFilter.type = 'lowpass';
    this.factoryFilter.frequency.value = 140;
    this.factoryGain = ctx.createGain();
    this.factoryGain.gain.value = 0;
    this.factoryOsc.connect(this.factoryFilter);
    this.factoryFilter.connect(this.factoryGain);
    this.factoryGain.connect(envBus);
    this.factoryOsc.start();

    // 5. Restrained low sub-harmonic tension/air-pressure floor (never loud, zero horror cliché screech)
    this.tensionOsc = ctx.createOscillator();
    this.tensionOsc.type = 'sine';
    this.tensionOsc.frequency.value = 55;
    this.tensionFilter = ctx.createBiquadFilter();
    this.tensionFilter.type = 'lowpass';
    this.tensionFilter.frequency.value = 110;
    this.tensionGain = ctx.createGain();
    this.tensionGain.gain.value = 0;
    this.tensionOsc.connect(this.tensionFilter);
    this.tensionFilter.connect(this.tensionGain);
    this.tensionGain.connect(cinBus);
    this.tensionOsc.start();

    this.createdNodes += 15;
  }

  public setDeterministicRng(rngNext: () => number): void {
    this.rngNext = rngNext;
  }

  public getCurrentProfileId(): string {
    return this.currentProfileId;
  }

  public getCurrentStoryAudioEvent(): string | null {
    return this.currentStoryAudioEvent;
  }

  public getActiveSubtitle(): AudioSubtitleCue | null {
    return this.activeSubtitle ? { ...this.activeSubtitle } : null;
  }

  public getEndingHookState(): EndingAudioHookState {
    return { ...this.endingHook };
  }

  public getNodeCounts(): { created: number; disposed: number } {
    return { created: this.createdNodes, disposed: this.disposedNodes };
  }

  public emitSubtitle(
    id: string,
    category: AudioSubtitleCue['category'],
    en: string,
    vi: string,
    durationS = 3.2,
  ): void {
    this.activeSubtitle = { id, category, en, vi, remainingS: Math.max(1.2, durationS) };
  }

  public tickSubtitle(dt: number): void {
    if (!this.activeSubtitle) return;
    this.activeSubtitle.remainingS -= Math.max(0, dt);
    if (this.activeSubtitle.remainingS <= 0) {
      this.activeSubtitle = null;
    }
  }

  public resetSession(): void {
    this.openingFiredKeys.clear();
    this.endingFiredKeys.clear();
    this.lastClockTickSec = -1;
    this.mileMotifPlayed.clear();
    this.currentStoryAudioEvent = null;
    this.activeSubtitle = null;
    this.endingHook = { prepared: false, endingId: null, crossfadeS: 1.5 };
    this.silenceBeds();
  }

  public silenceBeds(): void {
    if (this.disposed) return;
    const now = this.ctx.currentTime;
    const tc = 0.12;
    this.rainGain.gain.setTargetAtTime(0, now, tc);
    this.windGain.gain.setTargetAtTime(0, now, tc);
    this.waterGain.gain.setTargetAtTime(0, now, tc);
    this.factoryGain.gain.setTargetAtTime(0, now, tc);
    this.tensionGain.gain.setTargetAtTime(0, now, tc);
  }

  /**
   * Original Daniel Miller Piano/Rhodes Motif (Phase 07 §13 & §24).
   * - 'melancholy': Opening & Mile 5 gentle echo (D4 -> C4 -> A3 -> F3).
   * - 'distorted': Mile 6 radio recall (subtle analog detune).
   * - 'resolution': Final Segment dawn threshold (warm open D5/A4 fifth).
   */
  public playDanielMillerMotif(
    variant: 'melancholy' | 'distorted' | 'resolution',
    nowMs = Date.now(),
    tag: 'opening' | 'music' | 'story' = 'music',
  ): void {
    if (this.disposed) return;
    if (!this.voicePool.tryAcquireCooldown(`motif_${variant}`, 2800, nowMs)) return;

    const notes =
      variant === 'resolution'
        ? [146.83, 220.0, 293.66, 369.99] // D3 -> A3 -> D4 -> F#4 warm dawn resolution
        : variant === 'distorted'
          ? [291.5, 259.2, 217.8, 173.4]
          : [293.66, 261.63, 220.0, 174.61]; // D4 -> C4 -> A3 -> F3

    const spacing = variant === 'resolution' ? 0.62 : 0.72;
    const now = this.ctx.currentTime;
    const bus = this.mixer.getBus(tag === 'opening' ? 'cinematic' : 'music');
    const created: AudioNode[] = [];
    const oscs: OscillatorNode[] = [];

    notes.forEach((hz, idx) => {
      const t0 = now + idx * spacing;
      const osc = this.ctx.createOscillator();
      const lp = this.ctx.createBiquadFilter();
      const g = this.ctx.createGain();
      osc.type = idx % 2 === 0 ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(hz, t0);
      if (variant === 'distorted') {
        osc.frequency.linearRampToValueAtTime(hz * 0.985, t0 + 0.65);
      }
      lp.type = 'lowpass';
      lp.frequency.value = variant === 'resolution' ? 1650 : 1120;
      g.gain.setValueAtTime(0.0008, t0);
      g.gain.linearRampToValueAtTime(variant === 'resolution' ? 0.095 : 0.085, t0 + 0.09);
      g.gain.exponentialRampToValueAtTime(0.0008, t0 + 1.55);

      osc.connect(lp);
      lp.connect(g);
      g.connect(bus);
      oscs.push(osc);
      created.push(osc, lp, g);
    });

    const cleanup = () => {
      for (const o of oscs) {
        try {
          o.stop();
        } catch {
          // Ignore
        }
      }
      for (const n of created) {
        try {
          n.disconnect();
        } catch {
          // Ignore
        }
      }
    };

    const id = this.voicePool.allocate({
      tag,
      priority: 7,
      durationMs: Math.round((notes.length * spacing + 1.7) * 1000),
      nowMs,
      nodeCount: created.length,
      stopAndCleanup: cleanup,
    });
    if (id === null) {
      cleanup();
      return;
    }
    oscs.forEach((osc, idx) => {
      const t0 = now + idx * spacing;
      osc.start(t0);
      osc.stop(t0 + 1.6);
    });
  }

  /**
   * Synchronizes the 108-second Opening Cinematic Foley & Motif timeline (Phase 07 §13).
   */
  public updateOpeningAudio(input: OpeningAudioInput): void {
    if (this.disposed) return;
    if (!input.active) return;

    const now = this.ctx.currentTime;
    const t = Math.max(0, input.elapsedS);
    this.currentProfileId = `opening_${input.sceneId}`;

    // Continuous beds tailored to each scene of Daniel Miller's October 2013 night
    const isFactory = t < 14;
    const isIndoorDesk = t >= 14 && t < 86.5;
    const isGarage = t >= 86.5;

    this.rainFilter.frequency.setTargetAtTime(isIndoorDesk ? 620 : isGarage ? 820 : 1850, now, 0.2);
    this.rainGain.gain.setTargetAtTime(isFactory ? 0.13 : isIndoorDesk ? 0.055 : 0.075, now, 0.2);
    this.windGain.gain.setTargetAtTime(isFactory ? 0.09 : 0.03, now, 0.25);
    this.waterGain.gain.setTargetAtTime(0, now, 0.2);

    // Industrial hum in scene 1, PC fan hum in scene 3, garage fluorescent 120 Hz buzz in scene 5
    if (isFactory) {
      this.factoryOsc.frequency.setTargetAtTime(58, now, 0.15);
      this.factoryFilter.frequency.setTargetAtTime(135, now, 0.15);
      this.factoryGain.gain.setTargetAtTime(0.085, now, 0.2);
    } else if (t >= 32 && t < 74) {
      this.factoryOsc.frequency.setTargetAtTime(118, now, 0.15);
      this.factoryFilter.frequency.setTargetAtTime(220, now, 0.15);
      this.factoryGain.gain.setTargetAtTime(0.028, now, 0.2);
    } else if (isGarage) {
      this.factoryOsc.frequency.setTargetAtTime(120, now, 0.15);
      this.factoryFilter.frequency.setTargetAtTime(420, now, 0.15);
      this.factoryGain.gain.setTargetAtTime(0.045, now, 0.18);
    } else {
      this.factoryGain.gain.setTargetAtTime(0.012, now, 0.2);
    }
    this.tensionGain.gain.setTargetAtTime(0, now, 0.2);

    // Wall clock tick during indoor scenes (15s .. 78s)
    const secFloor = Math.floor(t);
    if (t >= 15 && t < 78 && secFloor !== this.lastClockTickSec) {
      this.lastClockTickSec = secFloor;
      this.playOpeningOneShot('clock_tick', input.nowMs, secFloor % 2 === 0 ? 1150 : 940, 0.038);
    }

    // Timestamped opening cinematic foley beats (never duplicated within one playback)
    const triggerOnce = (key: string, triggerS: number, fn: () => void) => {
      if (t >= triggerS && !this.openingFiredKeys.has(key)) {
        this.openingFiredKeys.add(key);
        fn();
      }
    };

    triggerOnce('paper_1', 15.8, () => {
      this.playPaperRustle(input.nowMs);
      this.emitSubtitle(
        'opening_paper',
        'cinematic',
        '[Foley] Unpaid utility notices rustle across the kitchen table.',
        '[Âm thanh] Tiếng giấy hóa đơn quá hạn sột soạt trên bàn bếp.',
      );
    });
    triggerOnce('motif_opening_1', 18.2, () => {
      this.playDanielMillerMotif('melancholy', input.nowMs, 'opening');
    });
    triggerOnce('paper_2', 24.0, () => this.playPaperRustle(input.nowMs));
    triggerOnce('pc_keys_1', 36.5, () => this.playKeyboardCluster(input.nowMs));
    triggerOnce('pc_keys_2', 49.0, () => this.playKeyboardCluster(input.nowMs));
    triggerOnce('pc_keys_3', 62.0, () => this.playKeyboardCluster(input.nowMs));
    triggerOnce('keys_lift', 81.2, () => {
      this.playMetallicKeysLift(input.nowMs);
      this.emitSubtitle(
        'opening_keys',
        'cinematic',
        '[Foley] Volvo car keys clink sharply as Daniel lifts them.',
        '[Âm thanh] Chùm chìa khóa chiếc Volvo leng keng khi Daniel cầm lên.',
      );
    });
    triggerOnce('door_latch', 85.0, () =>
      this.playOpeningOneShot('door_latch', input.nowMs, 260, 0.085),
    );
    triggerOnce('garage_flicker', 88.2, () => {
      this.playGarageFluorescentFlicker(input.nowMs);
      this.emitSubtitle(
        'opening_garage',
        'cinematic',
        '[Garage] Cold fluorescent tube buzzes and flickers overhead.',
        '[Nhà xe] Bóng đèn huỳnh quang lạnh lẽo rè lên và chớp sáng.',
      );
    });
    triggerOnce('motif_opening_2', 100.2, () => {
      this.playDanielMillerMotif('melancholy', input.nowMs, 'opening');
    });
  }

  /**
   * Updates interactive preparation zone acoustics (House, Garage, Outdoors, Pinecrest Station).
   */
  public updatePreparationAudio(input: PreparationAudioInput): void {
    if (this.disposed) return;
    if (!input.active) return;

    const now = this.ctx.currentTime;
    this.currentProfileId = `prep_${input.zone}`;
    const indoor = clamp(input.interiorRainMix, 0, 1);
    const openness = clamp(Math.max(input.doorOpenness, input.windowOpenness * 0.8), 0, 1);
    const effectiveIndoor = input.inVehicle ? clamp(0.75 - openness * 0.55, 0.15, 0.85) : indoor;

    const rainCutoff = 2200 - effectiveIndoor * 1550;
    this.rainFilter.frequency.setTargetAtTime(rainCutoff, now, 0.12);
    this.rainGain.gain.setTargetAtTime(0.115 - effectiveIndoor * 0.06, now, 0.14);
    this.windFilter.frequency.setTargetAtTime(580 + (1 - effectiveIndoor) * 280, now, 0.15);
    this.windGain.gain.setTargetAtTime(0.055 * (1 - effectiveIndoor * 0.55), now, 0.15);
    this.waterGain.gain.setTargetAtTime(0, now, 0.15);

    // Zone-specific ambient hum: garage fluorescent (120Hz) or Pinecrest gas station neon (100Hz)
    if (input.zone === 'garage') {
      this.factoryOsc.frequency.setTargetAtTime(120, now, 0.15);
      this.factoryFilter.frequency.setTargetAtTime(340, now, 0.15);
      this.factoryGain.gain.setTargetAtTime(0.036, now, 0.16);
    } else if (input.zone === 'station') {
      this.factoryOsc.frequency.setTargetAtTime(100, now, 0.15);
      this.factoryFilter.frequency.setTargetAtTime(280, now, 0.15);
      this.factoryGain.gain.setTargetAtTime(0.032, now, 0.16);
    } else {
      this.factoryOsc.frequency.setTargetAtTime(58, now, 0.15);
      this.factoryGain.gain.setTargetAtTime(input.factoryHumLevel * 0.065, now, 0.18);
    }

    this.tensionGain.gain.setTargetAtTime(
      input.transitionProgress > 0.05 ? Math.sin(input.transitionProgress * Math.PI) * 0.075 : 0,
      now,
      0.12,
    );
  }

  /**
   * Updates continuous 12-mile nocturnal forest, lake, cold, silence & convergence beds
   * and triggers deterministic sparse localized nocturnal wildlife.
   */
  public updateJourneyAudio(params: {
    mileIndex: number;
    storyAudio?: StoryAudioDirectives | null;
    activeStoryEventId?: string | null;
    inVehicle: boolean;
    doorOpenness: number;
    windowOpenness: number;
    windIntensity?: number;
    waterAmbienceMix?: number;
    emberParticleMix?: number;
    cinematicActive?: boolean;
    dt: number;
    nowMs: number;
  }): MileSoundscapeProfile {
    const profile = computeMileSoundscapeProfile(params.mileIndex, params.storyAudio, {
      windIntensity: params.windIntensity,
      waterAmbienceMix: params.waterAmbienceMix,
      emberParticleMix: params.emberParticleMix,
      cinematicActive: params.cinematicActive,
    });

    this.currentProfileId = profile.profileId;
    this.currentStoryAudioEvent = params.activeStoryEventId ?? null;
    this.tickSubtitle(params.dt);

    if (this.disposed) return profile;
    const now = this.ctx.currentTime;
    const openness = clamp(Math.max(params.doorOpenness, params.windowOpenness * 0.8), 0, 1);
    const cabinOccl = params.inVehicle ? 0.58 + openness * 0.42 : 1.0;

    // Update selective mixer ducking cleanly
    this.mixer.updateDucking(
      {
        cinematicDuck: profile.cinematicDuck,
        storyDuck: profile.storyDuck,
      },
      0.22,
    );

    // Rain / drizzle bed
    this.rainFilter.frequency.setTargetAtTime(
      profile.hollowness > 0.65 ? 390 : Math.round(1350 * cabinOccl),
      now,
      0.25,
    );
    this.rainGain.gain.setTargetAtTime(profile.rainGain * cabinOccl, now, 0.25);

    // Canopy / frost wind bed
    this.windFilter.frequency.setTargetAtTime(
      Math.round(profile.windCutoffHz * (0.7 + openness * 0.35)),
      now,
      0.25,
    );
    this.windGain.gain.setTargetAtTime(profile.windGain * cabinOccl, now, 0.25);

    // Mile 5 Moonlit Lake shoreline water or Mile 11 ember air crackle
    if (profile.waterGain > 0.01) {
      this.waterFilter.frequency.setTargetAtTime(520 + Math.sin(now * 0.42) * 95, now, 0.25);
      this.waterGain.gain.setTargetAtTime(profile.waterGain * cabinOccl, now, 0.25);
    } else if (profile.emberGain > 0.01) {
      this.waterFilter.frequency.setTargetAtTime(1680 + Math.sin(now * 2.1) * 220, now, 0.2);
      this.waterGain.gain.setTargetAtTime(profile.emberGain * 0.55 * cabinOccl, now, 0.2);
    } else {
      this.waterGain.gain.setTargetAtTime(0, now, 0.25);
    }

    this.factoryGain.gain.setTargetAtTime(0, now, 0.2);

    // Restrained sub-harmonic pressure floor (Mile 5 and Mile 12 stay completely free of tension drone)
    this.tensionOsc.frequency.setTargetAtTime(
      profile.mile === 10 ? 48 : profile.mile === 11 ? 73.42 : 55,
      now,
      0.4,
    );
    this.tensionGain.gain.setTargetAtTime(profile.tensionBedGain, now, 0.35);

    // Quiet motif moments on Mile 5 (Moonlit Lake) and Final Segment (Mile 12)
    if (profile.mile === 5 && !this.mileMotifPlayed.has(5)) {
      this.mileMotifPlayed.add(5);
      this.playDanielMillerMotif('melancholy', params.nowMs, 'music');
      this.emitSubtitle(
        'mile5_lake',
        'environment',
        '[Environment] Moonlight ripples across still water; the forest briefly grows calm.',
        '[Môi trường] Ánh trăng lấp lánh trên mặt hồ phẳng lặng; khu rừng thoáng chốc yên bình.',
        4.0,
      );
    } else if (profile.mile === 12 && !this.mileMotifPlayed.has(12)) {
      this.mileMotifPlayed.add(12);
      this.playDanielMillerMotif('resolution', params.nowMs, 'music');
      this.emitSubtitle(
        'final_dawn',
        'music',
        '[Threshold] Soft dawn breeze rises beyond the treeline as the final stretch opens.',
        '[Ngưỡng cửa] Làn gió bình minh nhẹ thổi qua tán thông khi đoạn đường cuối mở ra.',
        4.2,
      );
    } else if (profile.mile === 10 && !this.mileMotifPlayed.has(10)) {
      this.mileMotifPlayed.add(10);
      this.emitSubtitle(
        'mile10_silence',
        'environment',
        '[Unnatural Silence] Wind and forest sounds drop away into a hollow hush.',
        '[Im lặng bất thường] Tiếng gió và âm thanh rừng đột ngột lắng xuống trống rỗng.',
        3.8,
      );
    }

    // Sparse localized nocturnal wildlife driven by independent deterministic PRNG stream
    if (profile.wildlifeChancePerSec > 0 && params.nowMs >= this.wildlifeCooldownMs) {
      const roll = this.rngNext();
      if (roll < profile.wildlifeChancePerSec * Math.max(0.01, params.dt)) {
        this.wildlifeCooldownMs = params.nowMs + 5500 + Math.round(this.rngNext() * 6500);
        const side = this.rngNext() > 0.5 ? 1 : -1;
        this.playLocalizedWildlifeCue(side, params.nowMs);
      }
    }

    return profile;
  }

  /**
   * Plays a spatialized, peak-bounded, pooled Phase 05/07 StoryDirector audio cue
   * routed accurately through 3D SpatialEmitterSystem into 'entity' or 'cinematic' buses.
   */
  public playSpatialStoryCue(cue: ScheduledSpatialAudioCue, nowMs = Date.now()): void {
    if (this.disposed) return;
    if (!this.voicePool.tryAcquireCooldown(`story_${cue.kind}`, 350, nowMs)) return;

    this.currentStoryAudioEvent = cue.kind;

    // Convert azimuth + distance into cabin/vehicle-relative 3D position (+X right, +Z forward)
    const dist = Math.max(0.45, cue.distanceM);
    const isCabinInterior =
      cue.kind === 'rear_cabin_creak' ||
      cue.kind === 'rear_cabin_breath' ||
      cue.kind === 'hvac_frost_strain' ||
      cue.kind === 'radio_motif_fragment';

    const space = isCabinInterior ? 'cabin' : 'vehicle';
    const pos = isCabinInterior
      ? {
          x: Math.sin(cue.azimuthRad) * Math.min(1.1, dist * 0.55),
          y: cue.kind === 'rear_cabin_breath' ? 0.08 : -0.14,
          z: Math.cos(cue.azimuthRad) * Math.min(1.25, dist * 0.65),
        }
      : {
          x: Math.sin(cue.azimuthRad) * dist,
          y: 0.4,
          z: Math.cos(cue.azimuthRad) * dist,
        };

    const targetBus =
      cue.kind === 'climax_motif_resonance' || cue.kind === 'recovery_dawn_hum'
        ? 'cinematic'
        : 'entity';

    const chain = this.spatial.createOneShotChain({
      space,
      position: pos,
      bus: targetBus,
      refDistanceM: isCabinInterior ? 0.85 : 3.2,
      maxDistanceM: 95,
    });
    if (!chain) return;

    const now = this.ctx.currentTime;
    const safeGain = clamp(cue.gain, 0.04, 0.34);
    const created: AudioNode[] = [];
    const sources: Array<OscillatorNode | AudioBufferSourceNode> = [];

    const addNoise = (
      durationS: number,
      centerHz: number,
      q: number,
      peak: number,
      delayS = 0,
    ) => {
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(centerHz * cue.pitch, now + delayS);
      bp.Q.value = q;
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.0008, now + delayS);
      g.gain.linearRampToValueAtTime(peak, now + delayS + Math.min(0.18, durationS * 0.3));
      g.gain.exponentialRampToValueAtTime(0.0008, now + delayS + durationS);
      src.connect(bp);
      bp.connect(g);
      g.connect(chain.input);
      sources.push(src);
      created.push(src, bp, g);
      src.start(now + delayS);
      src.stop(now + delayS + durationS + 0.04);
    };

    const addTone = (
      type: OscillatorType,
      fStart: number,
      fEnd: number,
      durationS: number,
      peak: number,
      delayS = 0,
    ) => {
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(fStart * cue.pitch, now + delayS);
      if (fEnd !== fStart) {
        osc.frequency.exponentialRampToValueAtTime(Math.max(24, fEnd * cue.pitch), now + delayS + durationS);
      }
      g.gain.setValueAtTime(0.0008, now + delayS);
      g.gain.linearRampToValueAtTime(peak, now + delayS + Math.min(0.25, durationS * 0.28));
      g.gain.exponentialRampToValueAtTime(0.0008, now + delayS + durationS);
      osc.connect(g);
      g.connect(chain.input);
      sources.push(osc);
      created.push(osc, g);
      osc.start(now + delayS);
      osc.stop(now + delayS + durationS + 0.05);
    };

    let totalDurationMs = 1500;
    let voiceTag: 'story' | 'cinematic' = 'story';

    switch (cue.kind) {
      case 'distant_branch_rustle':
        addNoise(0.95, 760, 1.4, safeGain * 0.85, 0);
        addNoise(0.22, 1620, 2.5, safeGain * 0.52, 0.34);
        this.emitSubtitle(
          'cue_branch',
          'story',
          '[Forest] Branches shift softly just beyond the roadside treeline.',
          '[Rừng] Cành cây xào xạc nhẹ ngay ngoài bìa rừng ven đường.',
        );
        break;
      case 'exterior_cabin_tap':
        addTone('sine', 148, 48, 0.11, safeGain * 0.82, 0);
        addTone('sine', 132, 44, 0.11, safeGain * 0.72, 0.24);
        totalDurationMs = 600;
        this.emitSubtitle(
          'cue_tap',
          'story',
          '[Exterior] Two muted taps echo against the rear bodywork.',
          '[Bên ngoài] Hai tiếng gõ khẽ vang lên từ thân xe phía sau.',
        );
        break;
      case 'wildlife_cutoff_hush':
        addTone('sine', 74, 42, 1.4, safeGain * 0.48, 0);
        totalDurationMs = 1600;
        break;
      case 'radio_motif_fragment':
        [293.66, 261.63, 220.0].forEach((hz, idx) => {
          addTone('triangle', hz, hz * 0.985, 0.54, safeGain * 0.62, idx * 0.5);
        });
        addNoise(1.5, 1320, 2.0, safeGain * 0.3, 0);
        totalDurationMs = 2200;
        this.emitSubtitle(
          'cue_radio_motif',
          'radio',
          '[Radio] A faint October piano phrase drifts through the static.',
          '[Radio] Một đoạn piano tháng Mười mơ hồ vang lên giữa tiếng nhiễu.',
        );
        break;
      case 'rear_cabin_creak':
        addTone('sawtooth', 112, 74, 0.48, safeGain * 0.45, 0);
        totalDurationMs = 700;
        this.emitSubtitle(
          'cue_rear_creak',
          'story',
          '[Back Seat] Leather and upholstery creak softly behind the driver seat.',
          '[Ghế sau] Ghế da phía sau khẽ kẽo kẹt như có sức nặng đè lên.',
        );
        break;
      case 'rear_cabin_breath':
        addNoise(1.35, 560, 1.9, safeGain * 0.58, 0);
        totalDurationMs = 1550;
        this.emitSubtitle(
          'cue_rear_breath',
          'story',
          '[Back Seat] A slow, cold exhale lingers behind the headrest.',
          '[Ghế sau] Một hơi thở chậm và lạnh thoáng qua ngay sau tựa đầu.',
        );
        break;
      case 'hvac_frost_strain':
        addNoise(1.05, 1450, 2.3, safeGain * 0.48, 0);
        addNoise(0.2, 2650, 3.8, safeGain * 0.34, 0.45);
        totalDurationMs = 1350;
        this.emitSubtitle(
          'cue_frost',
          'story',
          '[Cabin] Heater blower strains as frost creeps along the windshield.',
          '[Khoang lái] Quạt sưởi gồng lên khi sương giá bám dọc kính chắn gió.',
        );
        break;
      case 'electrical_power_drop':
        voiceTag = 'cinematic';
        addTone('triangle', 162, 32, 0.9, safeGain * 0.72, 0);
        totalDurationMs = 1100;
        this.emitSubtitle(
          'cue_power_drop',
          'cinematic',
          '[Electrical] Relays click out and the dashboard power drops away.',
          '[Hệ thống điện] Rơ-le ngắt tiếng tách và điện bảng điều khiển sụt xuống.',
        );
        break;
      case 'hollow_silence_pulse':
        addTone('sine', 52, 48, 2.4, safeGain * 0.48, 0);
        totalDurationMs = 2600;
        break;
      case 'climax_motif_resonance':
        voiceTag = 'cinematic';
        [110, 164.81, 220].forEach((hz, idx) => {
          addTone(idx === 0 ? 'sine' : 'triangle', hz, hz, 2.7, safeGain * (idx === 0 ? 0.48 : 0.28), 0);
        });
        totalDurationMs = 3000;
        this.emitSubtitle(
          'cue_climax',
          'cinematic',
          '[Mile 11] Deep harmonic resonance swells as embers drift across the road.',
          '[Dặm 11] Âm vang trầm sâu dâng lên khi tàn lửa trôi ngang mặt đường.',
        );
        break;
      case 'recovery_dawn_hum':
        voiceTag = 'cinematic';
        [196, 293.66].forEach((hz) => {
          addTone('sine', hz, hz, 2.4, safeGain * 0.38, 0);
        });
        totalDurationMs = 2600;
        break;
    }

    const cleanup = () => {
      for (const s of sources) {
        try {
          s.stop();
        } catch {
          // Ignore
        }
      }
      for (const n of created) {
        try {
          n.disconnect();
        } catch {
          // Ignore
        }
      }
      chain.cleanup();
    };

    const id = this.voicePool.allocate({
      tag: voiceTag,
      priority: voiceTag === 'cinematic' ? 9 : 7,
      durationMs: totalDurationMs,
      nowMs,
      nodeCount: created.length + chain.nodeCount,
      stopAndCleanup: cleanup,
    });
    if (id === null) {
      cleanup();
    }
  }

  /**
   * Clean Phase 08 handoff hook: fades gameplay ambience smoothly for the ending sequence.
   */
  public prepareEndingAudioHook(endingId: string, crossfadeS = 1.5): EndingAudioHookState {
    this.endingHook = {
      prepared: true,
      endingId,
      crossfadeS: clamp(crossfadeS, 0.2, 6),
    };
    this.mixer.updateDucking({ cinematicDuck: 0.72, storyDuck: 0.4 }, this.endingHook.crossfadeS * 0.35);
    return { ...this.endingHook };
  }

  /**
   * Synchronizes Phase 08 Ending, 60-second Epilogue & Credits soundscape on the single AudioContext.
   * Restrained October morning room tone, keys-set-down Foley, and Daniel Miller motif resolution.
   */
  public updateEndingAudio(input: EndingAudioInput): void {
    if (this.disposed) return;
    if (!input.active) return;

    const now = this.ctx.currentTime;
    const t = Math.max(0, input.stageTimeS);
    this.currentProfileId = `ending_${input.stage.toLowerCase()}_${input.shotId}`;

    // Release any lingering gameplay tension drone immediately
    this.tensionGain.gain.setTargetAtTime(0, now, 0.25);
    this.waterGain.gain.setTargetAtTime(0, now, 0.25);
    this.factoryGain.gain.setTargetAtTime(0, now, 0.25);
    this.mixer.updateDucking({ cinematicDuck: 0.22, storyDuck: 0 }, 0.3);

    if (input.stage === 'FINAL_DESTINATION') {
      this.rainFilter.frequency.setTargetAtTime(640, now, 0.25);
      this.rainGain.gain.setTargetAtTime(0.025, now, 0.25);
      this.windFilter.frequency.setTargetAtTime(720, now, 0.25);
      this.windGain.gain.setTargetAtTime(0.085, now, 0.25);
    } else if (input.stage === 'EPILOGUE') {
      const isClearing = t < 10;
      const isFadingOut = t >= 55;
      this.rainFilter.frequency.setTargetAtTime(isClearing ? 620 : 480, now, 0.3);
      this.rainGain.gain.setTargetAtTime(isFadingOut ? 0 : isClearing ? 0.02 : 0.012, now, 0.3);
      this.windFilter.frequency.setTargetAtTime(isClearing ? 680 : 820, now, 0.3);
      this.windGain.gain.setTargetAtTime(isFadingOut ? 0.008 : isClearing ? 0.065 : 0.042, now, 0.3);

      const triggerOnce = (key: string, triggerS: number, fn: () => void) => {
        if (t >= triggerS && !this.endingFiredKeys.has(key)) {
          this.endingFiredKeys.add(key);
          fn();
        }
      };

      triggerOnce('epilogue_letter', 22.0, () => {
        this.playPaperRustle(input.nowMs);
      });
      triggerOnce('epilogue_keys_place', 36.8, () => {
        this.playMetallicKeysLift(input.nowMs);
      });
      triggerOnce('epilogue_motif_resolve', 46.5, () => {
        this.playDanielMillerMotif('resolution', input.nowMs, 'music');
      });
    } else if (input.stage === 'CREDITS') {
      this.rainGain.gain.setTargetAtTime(0, now, 0.4);
      this.windFilter.frequency.setTargetAtTime(760, now, 0.4);
      this.windGain.gain.setTargetAtTime(0.028, now, 0.4);
      if (!this.endingFiredKeys.has('credits_motif')) {
        this.endingFiredKeys.add('credits_motif');
        this.playDanielMillerMotif('resolution', input.nowMs, 'music');
      }
    } else {
      this.silenceBeds();
    }
  }

  private playLocalizedWildlifeCue(side: number, nowMs: number): void {
    const chain = this.spatial.createOneShotChain({
      space: 'vehicle',
      position: { x: side * (16 + this.rngNext() * 14), y: 2.8, z: 8 + this.rngNext() * 12 },
      bus: 'environment',
      refDistanceM: 6,
      maxDistanceM: 75,
    });
    if (!chain) return;

    const now = this.ctx.currentTime;
    // Soft distant owl double-hoot (subtle, non-intrusive nocturnal realism)
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sine';
    const base = 395 + this.rngNext() * 40;
    osc.frequency.setValueAtTime(base, now);
    osc.frequency.exponentialRampToValueAtTime(base * 0.9, now + 0.36);
    g.gain.setValueAtTime(0.0008, now);
    g.gain.linearRampToValueAtTime(0.042, now + 0.08);
    g.gain.exponentialRampToValueAtTime(0.0008, now + 0.4);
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
      tag: 'env',
      priority: 1,
      durationMs: 480,
      nowMs,
      nodeCount: 2 + chain.nodeCount,
      stopAndCleanup: cleanup,
    });
    if (id === null) {
      cleanup();
      return;
    }
    osc.start(now);
    osc.stop(now + 0.44);
  }

  private playOpeningOneShot(key: string, nowMs: number, hz: number, gainPeak: number): void {
    if (!this.voicePool.tryAcquireCooldown(`open_${key}`, 160, nowMs)) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(hz, now);
    osc.frequency.exponentialRampToValueAtTime(Math.max(80, hz * 0.38), now + 0.035);
    g.gain.setValueAtTime(gainPeak, now);
    g.gain.exponentialRampToValueAtTime(0.0008, now + 0.045);
    osc.connect(g);
    g.connect(this.mixer.getBus('cinematic'));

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
    };

    const id = this.voicePool.allocate({
      tag: 'opening',
      priority: 3,
      durationMs: 75,
      nowMs,
      nodeCount: 2,
      stopAndCleanup: cleanup,
    });
    if (id === null) {
      cleanup();
      return;
    }
    osc.start(now);
    osc.stop(now + 0.05);
  }

  private playPaperRustle(nowMs: number): void {
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 2150;
    bp.Q.value = 1.6;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0008, now);
    g.gain.linearRampToValueAtTime(0.065, now + 0.06);
    g.gain.exponentialRampToValueAtTime(0.0008, now + 0.34);
    src.connect(bp);
    bp.connect(g);
    g.connect(this.mixer.getBus('cinematic'));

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
      tag: 'opening',
      priority: 4,
      durationMs: 390,
      nowMs,
      nodeCount: 3,
      stopAndCleanup: cleanup,
    });
    if (id === null) {
      cleanup();
      return;
    }
    src.start(now);
    src.stop(now + 0.36);
  }

  private playKeyboardCluster(nowMs: number): void {
    const now = this.ctx.currentTime;
    const created: AudioNode[] = [];
    const oscs: OscillatorNode[] = [];
    [0, 0.11, 0.23, 0.38].forEach((offset, i) => {
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(840 + i * 75, now + offset);
      osc.frequency.exponentialRampToValueAtTime(220, now + offset + 0.025);
      g.gain.setValueAtTime(0.045, now + offset);
      g.gain.exponentialRampToValueAtTime(0.0008, now + offset + 0.032);
      osc.connect(g);
      g.connect(this.mixer.getBus('cinematic'));
      oscs.push(osc);
      created.push(osc, g);
    });
    const cleanup = () => {
      for (const o of oscs) {
        try {
          o.stop();
        } catch {
          // Ignore
        }
      }
      for (const n of created) {
        try {
          n.disconnect();
        } catch {
          // Ignore
        }
      }
    };
    const id = this.voicePool.allocate({
      tag: 'opening',
      priority: 3,
      durationMs: 460,
      nowMs,
      nodeCount: created.length,
      stopAndCleanup: cleanup,
    });
    if (id === null) {
      cleanup();
      return;
    }
    oscs.forEach((osc, i) => {
      const offset = [0, 0.11, 0.23, 0.38][i];
      osc.start(now + offset);
      osc.stop(now + offset + 0.038);
    });
  }

  private playMetallicKeysLift(nowMs: number): void {
    const now = this.ctx.currentTime;
    const created: AudioNode[] = [];
    const oscs: OscillatorNode[] = [];
    [2480, 3120, 2790].forEach((hz, i) => {
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sine';
      const t0 = now + i * 0.07;
      osc.frequency.setValueAtTime(hz, t0);
      g.gain.setValueAtTime(0.045, t0);
      g.gain.exponentialRampToValueAtTime(0.0008, t0 + 0.18);
      osc.connect(g);
      g.connect(this.mixer.getBus('cinematic'));
      oscs.push(osc);
      created.push(osc, g);
    });
    const cleanup = () => {
      for (const o of oscs) {
        try {
          o.stop();
        } catch {
          // Ignore
        }
      }
      for (const n of created) {
        try {
          n.disconnect();
        } catch {
          // Ignore
        }
      }
    };
    const id = this.voicePool.allocate({
      tag: 'opening',
      priority: 6,
      durationMs: 420,
      nowMs,
      nodeCount: created.length,
      stopAndCleanup: cleanup,
    });
    if (id === null) {
      cleanup();
      return;
    }
    oscs.forEach((osc, i) => {
      osc.start(now + i * 0.07);
      osc.stop(now + i * 0.07 + 0.2);
    });
  }

  private playGarageFluorescentFlicker(nowMs: number): void {
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const bp = this.ctx.createBiquadFilter();
    const g = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.value = 120;
    bp.type = 'bandpass';
    bp.frequency.value = 720;
    bp.Q.value = 2.4;
    g.gain.setValueAtTime(0.001, now);
    g.gain.setValueAtTime(0.07, now + 0.04);
    g.gain.setValueAtTime(0.004, now + 0.09);
    g.gain.setValueAtTime(0.08, now + 0.15);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.42);
    osc.connect(bp);
    bp.connect(g);
    g.connect(this.mixer.getBus('cinematic'));

    const cleanup = () => {
      try {
        osc.stop();
      } catch {
        // Ignore
      }
      try {
        osc.disconnect();
        bp.disconnect();
        g.disconnect();
      } catch {
        // Ignore
      }
    };
    const id = this.voicePool.allocate({
      tag: 'opening',
      priority: 5,
      durationMs: 480,
      nowMs,
      nodeCount: 3,
      stopAndCleanup: cleanup,
    });
    if (id === null) {
      cleanup();
      return;
    }
    osc.start(now);
    osc.stop(now + 0.44);
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    const sources: Array<AudioBufferSourceNode | OscillatorNode> = [
      this.rainSrc,
      this.windSrc,
      this.waterSrc,
      this.factoryOsc,
      this.tensionOsc,
    ];
    for (const s of sources) {
      try {
        s.stop();
      } catch {
        // Ignore
      }
    }
    const nodes: AudioNode[] = [
      this.rainSrc,
      this.rainFilter,
      this.rainGain,
      this.windSrc,
      this.windFilter,
      this.windGain,
      this.waterSrc,
      this.waterFilter,
      this.waterGain,
      this.factoryOsc,
      this.factoryFilter,
      this.factoryGain,
      this.tensionOsc,
      this.tensionFilter,
      this.tensionGain,
    ];
    for (const n of nodes) {
      try {
        n.disconnect();
      } catch {
        // Ignore
      }
    }
    this.disposedNodes = this.createdNodes;
  }
}
