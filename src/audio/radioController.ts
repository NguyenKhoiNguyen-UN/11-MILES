import type { AudioMixer } from './audioMixer';

export interface FictionalRadioStation {
  readonly id: string;
  readonly band: 'FM' | 'AM';
  readonly frequency: number;
  readonly callsign: string;
  readonly label: string;
  readonly notesHz: readonly number[];
  readonly tempoS: number;
  readonly maxMileReception: number;
  readonly subtitleEn: string;
  readonly subtitleVi: string;
}

/**
 * Fictional October 2013 Timber County / Pinecrest local radio stations (Phase 07 §12).
 * Completely original harmonic progressions — zero copyrighted broadcasts or songs.
 */
export const OCTOBER_2013_RADIO_STATIONS: readonly FictionalRadioStation[] = [
  {
    id: 'fm_897_wpcr',
    band: 'FM',
    frequency: 89.7,
    callsign: 'WPCR 89.7',
    label: 'WPCR 89.7 Pinecrest Public',
    notesHz: [220.0, 261.63, 293.66, 246.94],
    tempoS: 1.45,
    maxMileReception: 6,
    subtitleEn: '[Radio 89.7 FM] Soft late-night acoustic hum drifts through the dash speaker...',
    subtitleVi: '[Radio 89.7 FM] Giai điệu đêm muộn êm dịu vang qua loa bảng điều khiển...',
  },
  {
    id: 'fm_935_kmlr',
    band: 'FM',
    frequency: 93.5,
    callsign: 'KMLR 93.5',
    label: 'KMLR 93.5 Timber County',
    notesHz: [196.0, 246.94, 293.66, 220.0],
    tempoS: 1.25,
    maxMileReception: 5,
    subtitleEn: '[Radio 93.5 FM] Faint country chords fade in and out along the timber line...',
    subtitleVi: '[Radio 93.5 FM] Hợp âm đồng quê mờ nhạt chập chờn dọc bìa rừng...',
  },
  {
    id: 'fm_971_advisory',
    band: 'FM',
    frequency: 97.1,
    callsign: '97.1 ADV',
    label: '97.1 County Road Advisory',
    notesHz: [329.63, 329.63, 293.66, 329.63],
    tempoS: 1.6,
    maxMileReception: 7,
    subtitleEn: '[Radio 97.1 FM] Automated weather tone: heavy valley fog past milepost four...',
    subtitleVi: '[Radio 97.1 FM] Tín hiệu thời tiết tự động: sương mù dày đặc sau cột mốc bốn...',
  },
  {
    id: 'fm_1013_lateshift',
    band: 'FM',
    frequency: 101.3,
    callsign: '101.3 FM',
    label: '101.3 Late-Shift Relay',
    notesHz: [174.61, 220.0, 261.63, 220.0],
    tempoS: 1.5,
    maxMileReception: 4,
    subtitleEn: '[Radio 101.3 FM] Quiet electric-piano cadence from the distant county relay...',
    subtitleVi: '[Radio 101.3 FM] Tiếng đàn điện trầm lắng từ trạm phát sóng xa...',
  },
  {
    id: 'fm_1047_noaa',
    band: 'FM',
    frequency: 104.7,
    callsign: '104.7 WX',
    label: '104.7 October Rain Carrier',
    notesHz: [261.63, 261.63, 246.94, 261.63],
    tempoS: 1.85,
    maxMileReception: 8,
    subtitleEn: '[Radio 104.7 FM] Distant weather carrier steadies against rain static...',
    subtitleVi: '[Radio 104.7 FM] Tín hiệu dự báo thời tiết vang đều lẫn trong tiếng nhiễu mưa...',
  },
  {
    id: 'am_620_valley',
    band: 'AM',
    frequency: 620,
    callsign: '620 AM',
    label: '620 AM Pinecrest Valley',
    notesHz: [164.81, 196.0, 220.0, 196.0],
    tempoS: 1.7,
    maxMileReception: 9,
    subtitleEn: '[Radio 620 AM] Nighttime skywave signal wavers gently across the pines...',
    subtitleVi: '[Radio 620 AM] Sóng trung ban đêm chập chờn qua những tán thông...',
  },
  {
    id: 'am_980_highway',
    band: 'AM',
    frequency: 980,
    callsign: '980 AM',
    label: '980 AM Timber Highway',
    notesHz: [146.83, 174.61, 220.0, 174.61],
    tempoS: 1.65,
    maxMileReception: 8,
    subtitleEn: '[Radio 980 AM] Low highway advisory carrier drifts through night static...',
    subtitleVi: '[Radio 980 AM] Tín hiệu giao thông đêm trôi lẫn trong tiếng nhiễu...',
  },
  {
    id: 'am_1340_milltown',
    band: 'AM',
    frequency: 1340,
    callsign: '1340 AM',
    label: '1340 AM Milltown Night',
    notesHz: [196.0, 220.0, 174.61, 164.81],
    tempoS: 1.55,
    maxMileReception: 7,
    subtitleEn: '[Radio 1340 AM] Distant Milltown night broadcast fades in the valley...',
    subtitleVi: '[Radio 1340 AM] Đài đêm Milltown mờ dần khi đi sâu vào thung lũng...',
  },
];

export interface RadioEvaluationInput {
  power: boolean;
  band: 'FM' | 'AM';
  frequency: number;
  volume: number; // 0..1
  cassetteInserted: boolean;
  mileIndex: number;
  storyStaticLevel: number; // 0..1 (Mile 6 StoryDirector override)
  storyMotifLevel: number; // 0..1 (Mile 6 Daniel Miller motif recall)
  cursedStatic: boolean;
  electricalCutout: boolean;
}

export interface RadioEvaluationResult {
  audible: boolean;
  stationId: string;
  stationLabel: string;
  signalStrength: number; // 0..1
  staticLevel: number; // 0..1
  toneGain: number; // 0..1
  notesHz: readonly number[];
  tempoS: number;
  storyOverrideActive: boolean;
  subtitleEn: string | null;
  subtitleVi: string | null;
}

const DANIEL_CASSETTE_NOTES: readonly number[] = [293.66, 261.63, 220.0, 174.61]; // D4 -> C4 -> A3 -> F3
const MILE6_ANOMALY_NOTES: readonly number[] = [293.66, 261.63, 220.0, 207.65];

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

/**
 * Pure, unit-testable October 2013 radio tuning, reception, cassette & Mile 6 StoryDirector
 * override evaluator (Phase 07 §12 & §20).
 *
 * Guarantees:
 * - Electrical cutout immediately silences dashboard radio.
 * - Mile 6 StoryDirector anomaly overrides static & weaves Daniel Miller's motif through
 *   controlled analog interference, and cleanly restores ordinary station behavior afterwards.
 */
export function evaluateRadioTuning(input: RadioEvaluationInput): RadioEvaluationResult {
  if (input.electricalCutout) {
    return {
      audible: false,
      stationId: 'power_cut',
      stationLabel: 'Off (Power Cut)',
      signalStrength: 0,
      staticLevel: 0,
      toneGain: 0,
      notesHz: [],
      tempoS: 1.5,
      storyOverrideActive: false,
      subtitleEn: null,
      subtitleVi: null,
    };
  }

  const storyStatic = clamp(input.storyStaticLevel, 0, 1);
  const storyMotif = clamp(input.storyMotifLevel, 0, 1);
  const storyOverrideActive = storyStatic > 0.1 || storyMotif > 0.1;

  if (!input.power && !storyOverrideActive) {
    return {
      audible: false,
      stationId: 'off',
      stationLabel: 'Off',
      signalStrength: 0,
      staticLevel: 0,
      toneGain: 0,
      notesHz: [],
      tempoS: 1.5,
      storyOverrideActive: false,
      subtitleEn: null,
      subtitleVi: null,
    };
  }

  const vol = clamp(input.volume, 0.1, 1);

  // Reversible Mile 6 StoryDirector interference override
  if (storyOverrideActive) {
    return {
      audible: true,
      stationId: 'mile6_anomaly',
      stationLabel: 'Signal Drift (Mile 6)',
      signalStrength: Number((0.25 + storyMotif * 0.55).toFixed(3)),
      staticLevel: Number(clamp((0.22 + storyStatic * 0.52) * vol, 0, 0.78).toFixed(3)),
      toneGain: Number(clamp((0.18 + storyMotif * 0.55) * vol, 0, 0.72).toFixed(3)),
      notesHz: MILE6_ANOMALY_NOTES,
      tempoS: 1.15,
      storyOverrideActive: true,
      subtitleEn: '[Radio Interference] Static drifts across the dial... an old October piano phrase echoes faintly.',
      subtitleVi: '[Nhiễu Radio] Sóng nhiễu trôi qua mặt đồng hồ... giai điệu piano tháng Mười cũ vang lên mơ hồ.',
    };
  }

  // Cassette deck playback (immune to forest reception drop, warm tape hiss floor)
  if (input.cassetteInserted) {
    return {
      audible: true,
      stationId: 'cassette_daniel_2013',
      stationLabel: 'Cassette · Daniel (2013)',
      signalStrength: 0.94,
      staticLevel: Number((0.06 * vol).toFixed(3)),
      toneGain: Number((0.46 * vol).toFixed(3)),
      notesHz: DANIEL_CASSETTE_NOTES,
      tempoS: 1.55,
      storyOverrideActive: false,
      subtitleEn: '[Cassette Deck] Daniel’s worn cassette plays a quiet, familiar melody.',
      subtitleVi: '[Băng Cassette] Cuốn băng cũ của Daniel phát lên một giai điệu trầm ấm quen thuộc.',
    };
  }

  // Match closest fictional FM or AM station
  const bandStations = OCTOBER_2013_RADIO_STATIONS.filter((s) => s.band === input.band);
  const tolerance = input.band === 'FM' ? 0.35 : 28;
  let best: FictionalRadioStation | null = null;
  let bestDelta = Infinity;
  for (const st of bandStations) {
    const delta = Math.abs(st.frequency - input.frequency);
    if (delta < bestDelta) {
      bestDelta = delta;
      best = st;
    }
  }

  if (best && bestDelta <= tolerance) {
    const tuneProximity = 1 - bestDelta / tolerance;
    // Deep forest miles attenuate ordinary FM/AM reception realistically
    const milePenalty =
      input.mileIndex <= 1
        ? 1.0
        : input.mileIndex >= 10
          ? 0.14
          : clamp(1 - Math.max(0, input.mileIndex - 2) / (best.maxMileReception + 2), 0.18, 1.0);
    const signalStrength = Number(clamp(tuneProximity * milePenalty, 0, 1).toFixed(3));
    const staticBase = (1 - signalStrength) * 0.42 + (input.cursedStatic ? 0.14 : 0.05);
    return {
      audible: true,
      stationId: best.id,
      stationLabel: best.label,
      signalStrength,
      staticLevel: Number(clamp(staticBase * vol, 0.02, 0.56).toFixed(3)),
      toneGain: Number(clamp(signalStrength * 0.44 * vol, 0, 0.5).toFixed(3)),
      notesHz: best.notesHz,
      tempoS: best.tempoS,
      storyOverrideActive: false,
      subtitleEn: signalStrength > 0.28 ? best.subtitleEn : '[Radio] Weak station fades beneath forest static...',
      subtitleVi: signalStrength > 0.28 ? best.subtitleVi : '[Radio] Tín hiệu đài yếu dần dưới tiếng nhiễu rừng...',
    };
  }

  // Between stations: realistic tuning static only
  return {
    audible: true,
    stationId: `static_${input.band.toLowerCase()}_${input.frequency.toFixed(input.band === 'FM' ? 1 : 0)}`,
    stationLabel: `${input.band} ${input.band === 'FM' ? input.frequency.toFixed(1) : Math.round(input.frequency)} (Static)`,
    signalStrength: 0,
    staticLevel: Number(clamp((input.cursedStatic ? 0.44 : 0.28) * vol, 0.04, 0.52).toFixed(3)),
    toneGain: 0,
    notesHz: [],
    tempoS: 1.5,
    storyOverrideActive: false,
    subtitleEn: '[Radio] Soft analog static between frequencies...',
    subtitleVi: '[Radio] Tiếng nhiễu analog nhẹ giữa các tần số...',
  };
}

/**
 * Persistent Volvo 240 Dashboard Speaker Radio Controller (Phase 07 §12).
 *
 * Routed strictly through a dashboard-speaker bandpass (320 Hz highpass -> 3.4 kHz lowpass)
 * into `mixer.getBus('radio')` with zero per-frame node creation.
 */
export class RadioAudioController {
  private readonly ctx: AudioContext;
  private readonly staticSrc: AudioBufferSourceNode;
  private readonly staticFilter: BiquadFilterNode;
  private readonly staticGain: GainNode;
  private readonly toneOscA: OscillatorNode;
  private readonly toneOscB: OscillatorNode;
  private readonly toneGain: GainNode;
  private readonly speakerHp: BiquadFilterNode;
  private readonly speakerLp: BiquadFilterNode;
  private readonly speakerPanner: StereoPannerNode | null;

  private notePhaseS = 0;
  private noteIndex = 0;
  private lastResult: RadioEvaluationResult = evaluateRadioTuning({
    power: false,
    band: 'FM',
    frequency: 89.7,
    volume: 0.65,
    cassetteInserted: false,
    mileIndex: 0,
    storyStaticLevel: 0,
    storyMotifLevel: 0,
    cursedStatic: false,
    electricalCutout: false,
  });
  private createdNodes = 0;
  private disposedNodes = 0;
  private disposed = false;

  constructor(ctx: AudioContext, mixer: AudioMixer, noiseBuffer: AudioBuffer) {
    this.ctx = ctx;

    // Automotive dashboard speaker bandpass coloration (320 Hz - 3400 Hz)
    this.speakerHp = ctx.createBiquadFilter();
    this.speakerHp.type = 'highpass';
    this.speakerHp.frequency.value = 320;
    this.speakerLp = ctx.createBiquadFilter();
    this.speakerLp.type = 'lowpass';
    this.speakerLp.frequency.value = 3400;

    this.speakerHp.connect(this.speakerLp);
    if (typeof ctx.createStereoPanner === 'function') {
      this.speakerPanner = ctx.createStereoPanner();
      // Slightly right of driver head (center console speaker in LHD Volvo 240)
      this.speakerPanner.pan.value = 0.22;
      this.speakerLp.connect(this.speakerPanner);
      this.speakerPanner.connect(mixer.getBus('radio'));
      this.createdNodes += 3;
    } else {
      this.speakerPanner = null;
      this.speakerLp.connect(mixer.getBus('radio'));
      this.createdNodes += 2;
    }

    // Continuous analog static layer
    this.staticSrc = ctx.createBufferSource();
    this.staticSrc.buffer = noiseBuffer;
    this.staticSrc.loop = true;
    this.staticFilter = ctx.createBiquadFilter();
    this.staticFilter.type = 'bandpass';
    this.staticFilter.frequency.value = 1480;
    this.staticFilter.Q.value = 1.1;
    this.staticGain = ctx.createGain();
    this.staticGain.gain.value = 0;
    this.staticSrc.connect(this.staticFilter);
    this.staticFilter.connect(this.staticGain);
    this.staticGain.connect(this.speakerHp);
    this.staticSrc.start();
    this.createdNodes += 3;

    // Warm dual-oscillator original broadcast / cassette voice
    this.toneOscA = ctx.createOscillator();
    this.toneOscA.type = 'triangle';
    this.toneOscA.frequency.value = 220;
    this.toneOscB = ctx.createOscillator();
    this.toneOscB.type = 'sine';
    this.toneOscB.frequency.value = 330;
    this.toneGain = ctx.createGain();
    this.toneGain.gain.value = 0;
    this.toneOscA.connect(this.toneGain);
    this.toneOscB.connect(this.toneGain);
    this.toneGain.connect(this.speakerHp);
    this.toneOscA.start();
    this.toneOscB.start();
    this.createdNodes += 3;
  }

  public getLastEvaluation(): RadioEvaluationResult {
    return this.lastResult;
  }

  public getNodeCounts(): { created: number; disposed: number } {
    return { created: this.createdNodes, disposed: this.disposedNodes };
  }

  public silence(): void {
    if (this.disposed) return;
    const now = this.ctx.currentTime;
    this.staticGain.gain.setTargetAtTime(0, now, 0.08);
    this.toneGain.gain.setTargetAtTime(0, now, 0.08);
  }

  public update(input: RadioEvaluationInput, dt: number, lookYawRad = 0): RadioEvaluationResult {
    const res = evaluateRadioTuning(input);
    this.lastResult = res;
    if (this.disposed) return res;

    const now = this.ctx.currentTime;
    if (!res.audible) {
      this.silence();
      return res;
    }

    // Subtle head-turn stereo pan relative to center console dash speaker
    if (this.speakerPanner) {
      const targetPan = clamp(0.24 + Math.sin(lookYawRad) * 0.45, -0.75, 0.75);
      this.speakerPanner.pan.setTargetAtTime(targetPan, now, 0.06);
    }

    this.staticGain.gain.setTargetAtTime(res.staticLevel * 0.16, now, 0.08);
    this.staticFilter.frequency.setTargetAtTime(
      res.storyOverrideActive ? 1120 + Math.sin(now * 2.7) * 260 : input.band === 'AM' ? 1240 : 1720,
      now,
      0.08,
    );

    if (res.notesHz.length > 0 && res.toneGain > 0.005) {
      this.notePhaseS += Math.max(0, Math.min(0.1, dt));
      if (this.notePhaseS >= res.tempoS) {
        this.notePhaseS -= res.tempoS;
        this.noteIndex = (this.noteIndex + 1) % res.notesHz.length;
      }
      const baseHz = res.notesHz[this.noteIndex % res.notesHz.length];
      // Controlled analog tape/skywave pitch drift (pronounced subtly during Mile 6 anomaly)
      const drift = res.storyOverrideActive
        ? Math.sin(now * 3.4) * 5.2 + Math.cos(now * 7.1) * 2.1
        : Math.sin(now * 1.1) * 0.65;
      this.toneOscA.frequency.setTargetAtTime(baseHz + drift, now, 0.06);
      this.toneOscB.frequency.setTargetAtTime(
        (res.storyOverrideActive ? baseHz * 1.49 : baseHz * 1.5) - drift * 0.5,
        now,
        0.06,
      );
      // Gentle envelope breathing per phrase step so it sounds musical rather than a flat drone
      const stepNorm = clamp(this.notePhaseS / Math.max(0.1, res.tempoS), 0, 1);
      const env = Math.sin(stepNorm * Math.PI) * 0.65 + 0.35;
      this.toneGain.gain.setTargetAtTime(res.toneGain * 0.13 * env, now, 0.07);
    } else {
      this.toneGain.gain.setTargetAtTime(0, now, 0.08);
    }

    return res;
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    try {
      this.staticSrc.stop();
      this.toneOscA.stop();
      this.toneOscB.stop();
    } catch {
      // Ignore
    }
    const nodes: Array<AudioNode | null> = [
      this.staticSrc,
      this.staticFilter,
      this.staticGain,
      this.toneOscA,
      this.toneOscB,
      this.toneGain,
      this.speakerHp,
      this.speakerLp,
      this.speakerPanner,
    ];
    for (const n of nodes) {
      if (!n) continue;
      try {
        n.disconnect();
      } catch {
        // Ignore
      }
    }
    this.disposedNodes = this.createdNodes;
  }
}
