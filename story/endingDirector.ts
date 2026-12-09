import { CANONICAL_TOTAL_JOURNEY_METERS } from '../core/constants';
import type { AppLanguage } from '../core/localization';

export type EndingStage = 'INACTIVE' | 'FINAL_DESTINATION' | 'EPILOGUE' | 'CREDITS' | 'RESULTS';

export type EpilogueShotId =
  | 'shot_00_clearing_arrival'
  | 'shot_01_recovery'
  | 'shot_02_return'
  | 'shot_03_different_morning'
  | 'shot_04_familiar_objects'
  | 'shot_05_lingering_mystery'
  | 'shot_06_conclusion';

export type EpilogueBackdropMode = 'clearing_cabin' | 'morning_house' | 'kitchen_table' | 'black';

export interface EpilogueCameraPose {
  pos: [number, number, number];
  lookAt: [number, number, number];
  fov: number;
}

export interface EpilogueShotSpec {
  id: EpilogueShotId;
  startS: number;
  endS: number;
  backdrop: EpilogueBackdropMode;
  subtitleVi: string;
  subtitleEn: string;
  speakerVi?: string;
  speakerEn?: string;
  camStart: EpilogueCameraPose;
  camEnd: EpilogueCameraPose;
  audioCue?: 'clearing_settle' | 'morning_room' | 'letter_paper' | 'keys_place' | 'motif_resolve' | 'wind_fade';
}

export interface EpilogueEvaluation {
  stage: EndingStage;
  shotId: EpilogueShotId;
  backdrop: EpilogueBackdropMode;
  stageTimeS: number;
  stageDurationS: number;
  progress: number; // 0..1
  fadeBlackAlpha: number; // 0..1
  subtitleVi: string;
  subtitleEn: string;
  camera: EpilogueCameraPose;
  audioCue: EpilogueShotSpec['audioCue'] | null;
  dawnLightFactor: number; // 0..1
}

export interface EndingTriggerCheck {
  routeS: number;
  maxRouteS: number;
  cinematicActive: boolean;
  mile11CompletedOrSkipped: boolean;
}

export interface CreditsSection {
  id: string;
  headingVi: string;
  headingEn: string;
  entries: Array<{
    roleVi: string;
    roleEn: string;
    name: string;
    noteVi?: string;
    noteEn?: string;
  }>;
}

export const FINAL_DESTINATION_DURATION_S = 6.5;
export const EPILOGUE_DURATION_S = 60.0;
export const CREDITS_DURATION_S = 24.0;
export const CANONICAL_ENDING_EVENT_ID = 'evt_story_ending_daniel_oct2013';

/**
 * Daniel Miller's ~60-second Story Mode Epilogue (October 2013).
 * Grounded psychological relief with restrained lingering mystery —
 * zero wish-granting UI, zero real-world ritual claims, zero loud jumpscares.
 */
export const EPILOGUE_SHOTS: readonly EpilogueShotSpec[] = [
  {
    id: 'shot_01_recovery',
    startS: 0,
    endS: 10,
    backdrop: 'clearing_cabin',
    subtitleVi:
      'Chiếc Volvo 240 dừng hẳn trước khoảng đất trống cuối rừng. Tiếng động cơ hạ dần, để lại màn đêm yên ắng bình thường.',
    subtitleEn:
      'The Volvo 240 rolls to a halt in the timber clearing. The engine settles, leaving ordinary October night air.',
    camStart: { pos: [-0.32, 1.14, -0.05], lookAt: [0, 1.08, 12], fov: 56 },
    camEnd: { pos: [-0.32, 1.15, -0.08], lookAt: [0.15, 1.12, 12], fov: 54 },
    audioCue: 'clearing_settle',
  },
  {
    id: 'shot_02_return',
    startS: 10,
    endS: 21,
    backdrop: 'morning_house',
    subtitleVi:
      'Ánh sáng xám lạnh của buổi sáng tháng Mười năm 2013 len qua rèm cửa căn nhà nhỏ của Daniel Miller.',
    subtitleEn:
      'Pale gray October 2013 morning light filters past the curtains of Daniel Miller’s quiet house.',
    camStart: { pos: [-2.6, 1.52, -0.6], lookAt: [0.2, 1.05, -2.5], fov: 55 },
    camEnd: { pos: [-1.45, 1.46, -1.2], lookAt: [0.35, 0.98, -2.5], fov: 52 },
    audioCue: 'morning_room',
  },
  {
    id: 'shot_03_different_morning',
    startS: 21,
    endS: 35,
    backdrop: 'kitchen_table',
    subtitleVi:
      'Trên bàn bếp, cạnh chồng thông báo hóa đơn cũ là một phong thư mời nhận ca mới từ xưởng cơ khí vùng bên — cơ hội bắt đầu lại bình thường.',
    subtitleEn:
      'On the kitchen table, beside the old unpaid notices, rests a regional workshop callback letter—an ordinary chance to start over.',
    camStart: { pos: [-0.9, 1.32, -1.8], lookAt: [0.3, 0.84, -2.42], fov: 47 },
    camEnd: { pos: [-0.32, 1.24, -1.96], lookAt: [0.32, 0.83, -2.44], fov: 44 },
    audioCue: 'letter_paper',
  },
  {
    id: 'shot_04_familiar_objects',
    startS: 35,
    endS: 46,
    backdrop: 'kitchen_table',
    subtitleVi:
      'Daniel đặt chùm chìa khóa chiếc Volvo 240 xuống mặt bàn gỗ. Tay anh đã hết run.',
    subtitleEn:
      'Daniel sets the Volvo 240 keys down slowly onto the wooden table. His hands are steady again.',
    camStart: { pos: [-0.25, 1.2, -1.95], lookAt: [0.46, 0.83, -2.44], fov: 44 },
    camEnd: { pos: [0.12, 1.18, -1.92], lookAt: [0.44, 0.84, -2.45], fov: 42 },
    audioCue: 'keys_place',
  },
  {
    id: 'shot_05_lingering_mystery',
    startS: 46,
    endS: 55,
    backdrop: 'morning_house',
    subtitleVi:
      'Ngoài ô cửa sổ, gió thông lướt qua hàng cây rất khẽ. Không có lời giải thích nào cho con đường đêm qua — chỉ còn dư âm rất mảnh.',
    subtitleEn:
      'Beyond the window, pine wind brushes the yard. Nothing explains the road from last night—only a quiet, lingering echo remains.',
    camStart: { pos: [0.4, 1.36, -1.5], lookAt: [2.2, 1.35, -3.2], fov: 50 },
    camEnd: { pos: [0.85, 1.4, -1.15], lookAt: [2.6, 1.4, -3.5], fov: 52 },
    audioCue: 'motif_resolve',
  },
  {
    id: 'shot_06_conclusion',
    startS: 55,
    endS: 60,
    backdrop: 'black',
    subtitleVi: 'Tháng 10 năm 2013 — Con đường 11 dặm đã ở lại phía sau.',
    subtitleEn: 'October 2013 — Eleven miles left behind in the timber.',
    camStart: { pos: [0.85, 1.4, -1.15], lookAt: [2.6, 1.4, -3.5], fov: 52 },
    camEnd: { pos: [0.95, 1.42, -1.0], lookAt: [2.6, 1.42, -3.6], fov: 52 },
    audioCue: 'wind_fade',
  },
];

/**
 * Verified, honest credits and attributions (Phase 08 §14).
 * Never fabricates authors or licenses for unverified third-party files.
 */
export const CREDITS_SECTIONS: readonly CreditsSection[] = [
  {
    id: 'studio',
    headingVi: 'SẢN XUẤT & PHÁT TRIỂN',
    headingEn: 'CREATED BY',
    entries: [
      {
        roleVi: 'Studio',
        roleEn: 'Studio',
        name: 'Flux Studio',
      },
      {
        roleVi: 'Tựa game',
        roleEn: 'Title',
        name: '11 MILES — Web Edition (Story Mode)',
      },
    ],
  },
  {
    id: 'narrative',
    headingVi: 'CỐT TRUYỆN & ĐẠO DIỄN',
    headingEn: 'STORY & DIRECTION',
    entries: [
      {
        roleVi: 'Thiết kế kịch bản & Hệ thống kinh dị tâm lý',
        roleEn: 'Narrative Design & Story Director',
        name: 'Flux Studio Narrative Team',
        noteVi: 'Tác phẩm hư cấu hoàn toàn, bối cảnh tháng 10 năm 2013.',
        noteEn: 'Entirely fictional October 2013 story. No real-world claims.',
      },
    ],
  },
  {
    id: 'audio',
    headingVi: 'ÂM THANH & KỸ THUẬT ÂM HỌC',
    headingEn: 'AUDIO & ACOUSTICS',
    entries: [
      {
        roleVi: 'Hệ thống tổng hợp Web Audio & Mô phỏng âm học khoang lái',
        roleEn: 'Procedural Web Audio Synthesis & Cabin Acoustics',
        name: 'Flux Studio Audio Engine',
        noteVi: 'Âm thanh động cơ, môi trường rừng và giai điệu Daniel Miller tổng hợp nguyên bản.',
        noteEn: 'Original procedural engine, forest acoustics, and Daniel Miller motif.',
      },
    ],
  },
  {
    id: 'assets',
    headingVi: 'GHI NHẬN TÀI NGUYÊN & PHÁP LÝ',
    headingEn: 'ASSET ATTRIBUTIONS & NOTICES',
    entries: [
      {
        roleVi: 'Mô hình xe Volvo 240 (Volvo240.glb)',
        roleEn: 'Volvo 240 3D Model (Volvo240.glb)',
        name: 'External GLB Asset',
        noteVi:
          'Tác giả / giấy phép gốc cần xác minh lại trước khi phát hành chính thức. Không liên kết chính thức với Volvo Car Corporation.',
        noteEn:
          'Original author/license requires final pre-release verification. Unofficial fictional depiction; no affiliation with Volvo Car Corporation.',
      },
      {
        roleVi: 'Môi trường 3D & Bề mặt thủ tục',
        roleEn: '3D World & Procedural PBR Textures',
        name: 'Flux Studio Technical Art',
      },
    ],
  },
  {
    id: 'technology',
    headingVi: 'CÔNG NGHỆ MÃ NGUỒN MỞ',
    headingEn: 'TECHNOLOGY',
    entries: [
      { roleVi: 'Đồ họa 3D WebGL', roleEn: '3D WebGL Engine', name: 'Three.js' },
      { roleVi: 'Giao diện & Ứng dụng Web', roleEn: 'UI & Web Application', name: 'React · TypeScript · Vite · Tailwind CSS' },
    ],
  },
];

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function smoothstep(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return c * c * (3 - 2 * c);
}

/**
 * Pure deterministic evaluator for Daniel Miller's Final Destination & 60s Epilogue.
 */
export function evaluateEndingSequence(
  stage: EndingStage,
  stageTimeS: number,
  reducedMotion = false,
): EpilogueEvaluation {
  if (stage === 'FINAL_DESTINATION') {
    const t = Math.max(0, Math.min(FINAL_DESTINATION_DURATION_S, stageTimeS));
    const p = t / FINAL_DESTINATION_DURATION_S;
    const fadeOut = p > 0.72 ? (p - 0.72) / 0.28 : 0;
    const fadeIn = p < 0.14 ? 1 - p / 0.14 : 0;
    return {
      stage,
      shotId: 'shot_00_clearing_arrival',
      backdrop: 'clearing_cabin',
      stageTimeS: t,
      stageDurationS: FINAL_DESTINATION_DURATION_S,
      progress: p,
      fadeBlackAlpha: Math.max(fadeIn * 0.4, fadeOut),
      subtitleVi:
        'Hàng thông mở ra thành một khoảng trống đất cuối đường. Ánh đèn pha chiếu lên thanh gỗ chắn cũ — không còn lối đi nào nữa.',
      subtitleEn:
        'The pines open into a dead-end timber clearing. Headlights catch the weathered barrier ahead—there is no road beyond.',
      camera: {
        pos: [-0.32, 1.15, -0.05],
        lookAt: [0, 1.1, 14],
        fov: 58,
      },
      audioCue: 'clearing_settle',
      dawnLightFactor: 0.22 + p * 0.2,
    };
  }

  const t = Math.max(0, Math.min(EPILOGUE_DURATION_S, stageTimeS));
  const shot =
    EPILOGUE_SHOTS.find((s) => t >= s.startS && t < s.endS) ??
    EPILOGUE_SHOTS[EPILOGUE_SHOTS.length - 1];
  const localDur = Math.max(0.1, shot.endS - shot.startS);
  const rawLocalT = Math.max(0, Math.min(1, (t - shot.startS) / localDur));
  const eased = reducedMotion ? 0.5 : smoothstep(rawLocalT);

  let fadeBlackAlpha = 0;
  if (t < 1.2) {
    fadeBlackAlpha = 1 - t / 1.2;
  } else if (shot.id === 'shot_02_return' && t - shot.startS < 0.9) {
    fadeBlackAlpha = 1 - (t - shot.startS) / 0.9;
  } else if (shot.id === 'shot_01_recovery' && shot.endS - t < 0.9) {
    fadeBlackAlpha = 1 - (shot.endS - t) / 0.9;
  } else if (shot.id === 'shot_06_conclusion') {
    fadeBlackAlpha = Math.min(1, rawLocalT * 1.15);
  }

  return {
    stage,
    shotId: shot.id,
    backdrop: shot.backdrop,
    stageTimeS: t,
    stageDurationS: EPILOGUE_DURATION_S,
    progress: t / EPILOGUE_DURATION_S,
    fadeBlackAlpha: Math.max(0, Math.min(1, fadeBlackAlpha)),
    subtitleVi: shot.subtitleVi,
    subtitleEn: shot.subtitleEn,
    camera: {
      pos: [
        lerp(shot.camStart.pos[0], shot.camEnd.pos[0], eased),
        lerp(shot.camStart.pos[1], shot.camEnd.pos[1], eased),
        lerp(shot.camStart.pos[2], shot.camEnd.pos[2], eased),
      ],
      lookAt: [
        lerp(shot.camStart.lookAt[0], shot.camEnd.lookAt[0], eased),
        lerp(shot.camStart.lookAt[1], shot.camEnd.lookAt[1], eased),
        lerp(shot.camStart.lookAt[2], shot.camEnd.lookAt[2], eased),
      ],
      fov: lerp(shot.camStart.fov, shot.camEnd.fov, eased),
    },
    audioCue: shot.audioCue ?? null,
    dawnLightFactor: shot.backdrop === 'clearing_cabin' ? 0.35 : 0.88,
  };
}

export function getEpilogueSubtitle(evalState: EpilogueEvaluation, language: AppLanguage): string {
  return language === 'en' ? evalState.subtitleEn : evalState.subtitleVi;
}

export interface EndingDirectorSnapshot {
  stage: EndingStage;
  stageTimeS: number;
  totalEndingTimeS: number;
  endingTriggerCount: number;
  cinematicSkipped: boolean;
  completionCommitted: boolean;
  evaluation: EpilogueEvaluation;
}

/**
 * Authoritative Ending Director for 11 MILES Story Mode (Phase 08).
 * Guarantees:
 * - Ending triggers ONLY after completing the full 18,702.784 m journey (11 miles + 1,000 m Final Stretch)
 * - Never triggers prematurely during Miles 1..11 or active cinematics
 * - Triggers at most ONCE per session (endingTriggerCount <= 1)
 * - Pauses cleanly when paused or tab hidden (0 clock drift)
 * - Supports idempotent Skip to Credits / Results with zero progression penalty
 */
export class EndingDirector {
  private stage: EndingStage = 'INACTIVE';
  private stageTimeS = 0;
  private totalEndingTimeS = 0;
  private endingTriggerCount = 0;
  private cinematicSkipped = false;
  private completionCommitted = false;

  public reset(): void {
    this.stage = 'INACTIVE';
    this.stageTimeS = 0;
    this.totalEndingTimeS = 0;
    this.endingTriggerCount = 0;
    this.cinematicSkipped = false;
    this.completionCommitted = false;
  }

  public getStage(): EndingStage {
    return this.stage;
  }

  public getTriggerCount(): number {
    return this.endingTriggerCount;
  }

  public isSkipped(): boolean {
    return this.cinematicSkipped;
  }

  public isCompletionCommitted(): boolean {
    return this.completionCommitted;
  }

  public canTriggerEnding(check: EndingTriggerCheck): boolean {
    if (this.endingTriggerCount > 0 || this.stage !== 'INACTIVE') return false;
    if (check.cinematicActive) return false;
    if (!check.mile11CompletedOrSkipped) return false;
    return check.maxRouteS >= CANONICAL_TOTAL_JOURNEY_METERS && check.routeS >= CANONICAL_TOTAL_JOURNEY_METERS - 2;
  }

  /**
   * Starts the authoritative Story Mode ending sequence. Idempotent: returns false if already triggered.
   */
  public triggerEnding(options?: { forceDebug?: boolean }): boolean {
    if (this.endingTriggerCount > 0 && !options?.forceDebug) {
      return false;
    }
    this.endingTriggerCount += 1;
    this.stage = 'FINAL_DESTINATION';
    this.stageTimeS = 0;
    this.totalEndingTimeS = 0;
    this.cinematicSkipped = false;
    this.completionCommitted = true;
    return true;
  }

  public step(
    dt: number,
    options: { paused: boolean; tabHidden: boolean; reducedMotion?: boolean },
  ): { prevStage: EndingStage; nextStage: EndingStage; stageChanged: boolean } {
    const prevStage = this.stage;
    if (
      this.stage === 'INACTIVE' ||
      this.stage === 'RESULTS' ||
      options.paused ||
      options.tabHidden
    ) {
      return { prevStage, nextStage: this.stage, stageChanged: false };
    }

    const safeDt = Math.max(0, Math.min(0.1, dt));
    this.stageTimeS += safeDt;
    this.totalEndingTimeS += safeDt;

    if (this.stage === 'FINAL_DESTINATION' && this.stageTimeS >= FINAL_DESTINATION_DURATION_S) {
      this.stage = 'EPILOGUE';
      this.stageTimeS = 0;
    } else if (this.stage === 'EPILOGUE' && this.stageTimeS >= EPILOGUE_DURATION_S) {
      this.stage = 'CREDITS';
      this.stageTimeS = 0;
    } else if (this.stage === 'CREDITS' && this.stageTimeS >= CREDITS_DURATION_S) {
      this.stage = 'RESULTS';
      this.stageTimeS = 0;
    }

    return {
      prevStage,
      nextStage: this.stage,
      stageChanged: prevStage !== this.stage,
    };
  }

  /**
   * Skips the current ending stage safely and idempotently without losing completion status.
   */
  public skipCurrentStage(): EndingStage {
    if (this.stage === 'FINAL_DESTINATION' || this.stage === 'EPILOGUE') {
      this.cinematicSkipped = true;
      this.completionCommitted = true;
      this.stage = 'CREDITS';
      this.stageTimeS = 0;
      return this.stage;
    }
    if (this.stage === 'CREDITS') {
      this.cinematicSkipped = true;
      this.completionCommitted = true;
      this.stage = 'RESULTS';
      this.stageTimeS = 0;
      return this.stage;
    }
    return this.stage;
  }

  public openCreditsFromResults(): void {
    this.stage = 'CREDITS';
    this.stageTimeS = 0;
  }

  public jumpToResults(): void {
    this.completionCommitted = true;
    this.stage = 'RESULTS';
    this.stageTimeS = 0;
  }

  public getSnapshot(reducedMotion = false): EndingDirectorSnapshot {
    return {
      stage: this.stage,
      stageTimeS: this.stageTimeS,
      totalEndingTimeS: this.totalEndingTimeS,
      endingTriggerCount: this.endingTriggerCount,
      cinematicSkipped: this.cinematicSkipped,
      completionCommitted: this.completionCommitted,
      evaluation: evaluateEndingSequence(this.stage, this.stageTimeS, reducedMotion),
    };
  }
}
