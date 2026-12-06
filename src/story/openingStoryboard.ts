export type OpeningShotId =
  | 'factory_exit'
  | 'four_months_montage'
  | 'house_rain_exterior'
  | 'overdue_bills_closeup'
  | 'forum_discovery'
  | 'hesitation_keys'
  | 'garage_reveal'
  | 'title_reveal_handoff';

export interface Vec3Tuple {
  x: number;
  y: number;
  z: number;
}

export interface OpeningSubtitle {
  startS: number;
  endS: number;
  en: string;
  vi: string;
  speaker?: string;
}

export interface OpeningShotDefinition {
  id: OpeningShotId;
  startS: number;
  endS: number;
  camStart: Vec3Tuple;
  camEnd: Vec3Tuple;
  lookStart: Vec3Tuple;
  lookEnd: Vec3Tuple;
  fovStart: number;
  fovEnd: number;
  interiorRainMix: number; // 0 = outdoor rain, 1 = muffled indoor rain
  factoryHumLevel: number; // 0..1
  garageLightProgress: boolean;
  monitorActive: boolean;
  showTitleCard: boolean;
  vhsPulse: number;
}

export const OPENING_TOTAL_DURATION_S = 108;

/**
 * Complete 108-second Opening Storyboard mapped directly onto staged 3D coordinates inside PrepScene3D:
 * - Factory Exterior Stage: centered around x = -110, z = 0
 * - Daniel's House Living / Work Desk: x = +1.5..+9.5, z = -4..+3
 * - Daniel's House Exterior Front Yard: x = +4, z = +16 looking toward z = +3
 * - Daniel's Garage & Aging Sedan: x = -2.2, z = 0
 */
export const OPENING_SHOTS: readonly OpeningShotDefinition[] = [
  {
    id: 'factory_exit',
    startS: 0,
    endS: 12,
    camStart: { x: -115.8, y: 1.85, z: 12.2 },
    camEnd: { x: -109.2, y: 1.65, z: 8.6 },
    lookStart: { x: -110.0, y: 1.55, z: -2.0 },
    lookEnd: { x: -108.4, y: 1.35, z: 3.4 },
    fovStart: 52,
    fovEnd: 46,
    interiorRainMix: 0.0,
    factoryHumLevel: 1.0,
    garageLightProgress: false,
    monitorActive: false,
    showTitleCard: false,
    vhsPulse: 0.12,
  },
  {
    id: 'four_months_montage',
    startS: 12,
    endS: 25,
    camStart: { x: 6.4, y: 1.95, z: -0.9 },
    camEnd: { x: 7.45, y: 1.52, z: -2.15 },
    lookStart: { x: 7.35, y: 0.92, z: -3.2 },
    lookEnd: { x: 7.95, y: 0.86, z: -3.35 },
    fovStart: 44,
    fovEnd: 38,
    interiorRainMix: 0.85,
    factoryHumLevel: 0.15,
    garageLightProgress: false,
    monitorActive: false,
    showTitleCard: false,
    vhsPulse: 0.18,
  },
  {
    id: 'house_rain_exterior',
    startS: 25,
    endS: 35,
    camStart: { x: 6.5, y: 2.05, z: 21.0 },
    camEnd: { x: 5.4, y: 1.72, z: 11.4 },
    lookStart: { x: 4.5, y: 2.2, z: 3.0 },
    lookEnd: { x: 5.2, y: 1.65, z: 5.2 },
    fovStart: 54,
    fovEnd: 46,
    interiorRainMix: 0.25,
    factoryHumLevel: 0.0,
    garageLightProgress: false,
    monitorActive: false,
    showTitleCard: false,
    vhsPulse: 0.1,
  },
  {
    id: 'overdue_bills_closeup',
    startS: 35,
    endS: 50,
    camStart: { x: 3.55, y: 1.24, z: 1.15 },
    camEnd: { x: 4.18, y: 1.04, z: 0.72 },
    lookStart: { x: 4.45, y: 0.56, z: 0.2 },
    lookEnd: { x: 4.58, y: 0.52, z: 0.05 },
    fovStart: 40,
    fovEnd: 34,
    interiorRainMix: 0.95,
    factoryHumLevel: 0.0,
    garageLightProgress: false,
    monitorActive: false,
    showTitleCard: false,
    vhsPulse: 0.1,
  },
  {
    id: 'forum_discovery',
    startS: 50,
    endS: 75,
    camStart: { x: 6.35, y: 1.48, z: -1.65 },
    camEnd: { x: 6.95, y: 1.3, z: -2.42 },
    lookStart: { x: 7.05, y: 1.22, z: -3.45 },
    lookEnd: { x: 7.05, y: 1.24, z: -3.5 },
    fovStart: 42,
    fovEnd: 32,
    interiorRainMix: 0.95,
    factoryHumLevel: 0.0,
    garageLightProgress: false,
    monitorActive: true,
    showTitleCard: false,
    vhsPulse: 0.14,
  },
  {
    id: 'hesitation_keys',
    startS: 75,
    endS: 88,
    camStart: { x: 7.15, y: 1.32, z: -2.25 },
    camEnd: { x: 8.15, y: 1.22, z: -2.35 },
    lookStart: { x: 7.25, y: 1.15, z: -3.45 },
    lookEnd: { x: 8.05, y: 0.86, z: -3.28 },
    fovStart: 36,
    fovEnd: 34,
    interiorRainMix: 1.0,
    factoryHumLevel: 0.0,
    garageLightProgress: false,
    monitorActive: false,
    showTitleCard: false,
    vhsPulse: 0.08,
  },
  {
    id: 'garage_reveal',
    startS: 88,
    endS: 100,
    camStart: { x: 0.85, y: 1.78, z: -3.2 },
    camEnd: { x: 0.72, y: 1.56, z: 4.15 },
    lookStart: { x: -2.2, y: 1.0, z: 0.2 },
    lookEnd: { x: -2.2, y: 0.96, z: 0.25 },
    fovStart: 50,
    fovEnd: 46,
    interiorRainMix: 0.65,
    factoryHumLevel: 0.0,
    garageLightProgress: true,
    monitorActive: false,
    showTitleCard: false,
    vhsPulse: 0.12,
  },
  {
    id: 'title_reveal_handoff',
    startS: 100,
    endS: 108,
    camStart: { x: 0.72, y: 1.56, z: 4.15 },
    camEnd: { x: 0.35, y: 1.65, z: -1.8 },
    lookStart: { x: -2.2, y: 0.98, z: 0.25 },
    lookEnd: { x: -2.1, y: 1.08, z: 0.4 },
    fovStart: 48,
    fovEnd: 66,
    interiorRainMix: 0.6,
    factoryHumLevel: 0.0,
    garageLightProgress: true,
    monitorActive: false,
    showTitleCard: true,
    vhsPulse: 0.34,
  },
];

export const OPENING_SUBTITLES: readonly OpeningSubtitle[] = [
  {
    startS: 2.0,
    endS: 10.5,
    en: 'October 2013. Four months since the mill closed its third shift.',
    vi: 'Tháng 10 năm 2013. Đã bốn tháng kể từ khi nhà máy đóng cửa ca ba.',
  },
  {
    startS: 14.0,
    endS: 23.5,
    en: 'Thirty-two applications. No callbacks. Only red envelopes stacking on the desk.',
    vi: 'Ba mươi hai bộ hồ sơ xin việc. Không một cuộc gọi lại. Chỉ còn những phong bì báo nợ chất chồng.',
  },
  {
    startS: 27.0,
    endS: 33.5,
    en: 'Rain falls across the quiet street outside Daniel Miller’s house.',
    vi: 'Cơn mưa tháng 10 rơi xuống con phố vắng trước căn nhà nhỏ của Daniel Miller.',
  },
  {
    startS: 37.5,
    endS: 44.0,
    en: '$28,450 overdue. $47.50 left to his name.',
    vi: 'Khoản nợ quá hạn $28,450. Trong ví chỉ còn lại đúng $47.50.',
  },
  {
    startS: 45.2,
    endS: 49.4,
    speaker: 'Daniel Miller',
    en: '“There has to be another way.”',
    vi: '“Phải có một con đường khác.”',
  },
  {
    startS: 53.0,
    endS: 63.0,
    en: 'An archived 2013 thread mentions a local legend: an unmarked stretch of timber road beyond the county line.',
    vi: 'Một chủ đề diễn đàn cũ năm 2013 nhắc đến lời đồn về một đoạn đường rừng vô danh nằm ngoài ranh giới hạt.',
  },
  {
    startS: 64.5,
    endS: 73.5,
    en: 'They say whoever finishes eleven miles in the dark leaves with what they need most.',
    vi: 'Người ta đồn rằng ai đi hết mười một dặm trong màn đêm sẽ tìm thấy điều họ khao khát nhất.',
  },
  {
    startS: 77.5,
    endS: 85.5,
    speaker: 'Daniel Miller',
    en: '“Just a normal life. That’s all I’m asking for.”',
    vi: '“Chỉ cần một cuộc sống bình thường trở lại. Tôi không cầu gì hơn.”',
  },
  {
    startS: 90.0,
    endS: 98.5,
    en: 'The old sedan still runs. Check the house, fill the tank at Pinecrest, and decide before leaving town.',
    vi: 'Chiếc sedan cũ vẫn còn chạy tốt. Kiểm tra đồ trong nhà, đổ đầy bình ở trạm Pinecrest rồi mới quyết định lên đường.',
  },
];

export interface OpeningEvaluation {
  timeS: number;
  progress: number; // 0..1
  finished: boolean;
  shot: OpeningShotDefinition;
  shotLocalT: number; // eased 0..1
  cameraPos: Vec3Tuple;
  cameraLookAt: Vec3Tuple;
  fov: number;
  subtitle: OpeningSubtitle | null;
  letterboxAlpha: number; // 1 during cinematic, fades smoothly 104-108s
  titleCardAlpha: number; // visible 100.5-106.5s
  garageLightIntensity: number; // flickers on 88-92s
  keysLiftedProgress: number; // 0..1 during 81-87s
  monitorLit: boolean;
}

function smootherstep(t: number): number {
  const x = Math.max(0, Math.min(1, t));
  return x * x * x * (x * (x * 6 - 15) + 10);
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function evaluateOpeningStoryboard(rawTimeS: number): OpeningEvaluation {
  const timeS = Math.max(0, Math.min(OPENING_TOTAL_DURATION_S, rawTimeS));
  const finished = timeS >= OPENING_TOTAL_DURATION_S;

  let shot = OPENING_SHOTS[OPENING_SHOTS.length - 1];
  for (const s of OPENING_SHOTS) {
    if (timeS >= s.startS && timeS < s.endS) {
      shot = s;
      break;
    }
  }

  const span = Math.max(0.001, shot.endS - shot.startS);
  const linearT = Math.max(0, Math.min(1, (timeS - shot.startS) / span));
  const easedT = smootherstep(linearT);

  // Subtle organic camera breathing (zero jitter/clipping)
  const breathY = Math.sin(timeS * 1.1) * 0.015;
  const breathX = Math.cos(timeS * 0.7) * 0.012;

  const cameraPos: Vec3Tuple = {
    x: lerp(shot.camStart.x, shot.camEnd.x, easedT) + breathX,
    y: lerp(shot.camStart.y, shot.camEnd.y, easedT) + breathY,
    z: lerp(shot.camStart.z, shot.camEnd.z, easedT),
  };

  const cameraLookAt: Vec3Tuple = {
    x: lerp(shot.lookStart.x, shot.lookEnd.x, easedT),
    y: lerp(shot.lookStart.y, shot.lookEnd.y, easedT),
    z: lerp(shot.lookStart.z, shot.lookEnd.z, easedT),
  };

  const fov = lerp(shot.fovStart, shot.fovEnd, easedT);

  let subtitle: OpeningSubtitle | null = null;
  for (const sub of OPENING_SUBTITLES) {
    if (timeS >= sub.startS && timeS <= sub.endS) {
      subtitle = sub;
      break;
    }
  }

  // Smooth letterbox fade out in the last 3.5 seconds as camera blends to first-person
  const letterboxAlpha =
    timeS > 104.5 ? Math.max(0, 1 - (timeS - 104.5) / 3.5) : 1;

  // Title reveal 100.4s -> 106.5s
  let titleCardAlpha = 0;
  if (timeS >= 100.4 && timeS <= 106.8) {
    if (timeS < 101.6) {
      titleCardAlpha = (timeS - 100.4) / 1.2;
    } else if (timeS > 105.4) {
      titleCardAlpha = Math.max(0, 1 - (timeS - 105.4) / 1.4);
    } else {
      titleCardAlpha = 1;
    }
  }

  // Fluorescent garage light warm-up flicker between 88s and 91s
  let garageLightIntensity = 0.08;
  if (shot.garageLightProgress) {
    const dtG = timeS - 88;
    if (dtG < 0.8) {
      garageLightIntensity = dtG > 0.2 && dtG < 0.35 ? 0.85 : dtG > 0.55 ? 0.6 : 0.12;
    } else if (dtG < 2.2) {
      garageLightIntensity = lerp(0.6, 1.0, (dtG - 0.8) / 1.4);
    } else {
      garageLightIntensity = 1.0;
    }
  }

  const keysLiftedProgress =
    timeS < 81 ? 0 : timeS > 86.5 ? 1 : smootherstep((timeS - 81) / 5.5);

  return {
    timeS,
    progress: timeS / OPENING_TOTAL_DURATION_S,
    finished,
    shot,
    shotLocalT: easedT,
    cameraPos,
    cameraLookAt,
    fov,
    subtitle,
    letterboxAlpha,
    titleCardAlpha,
    garageLightIntensity,
    keysLiftedProgress,
    monitorLit: shot.monitorActive,
  };
}
