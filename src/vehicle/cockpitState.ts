export type HeadlightMode = 'off' | 'low' | 'high';
export type WiperMode = 'off' | 'intermittent' | 'low' | 'high';
export type AirflowMode = 'vent' | 'floor' | 'defrost' | 'recirc';
export type RadioBand = 'FM' | 'AM';

export type CockpitControlId =
  | 'ignition'
  | 'headlights'
  | 'high_beams'
  | 'interior_light'
  | 'hazard_lights'
  | 'demist'
  | 'aux_switch'
  | 'wiper_stalk'
  | 'turn_signal'
  | 'radio_power'
  | 'radio_band'
  | 'radio_volume'
  | 'radio_tune'
  | 'radio_preset_1'
  | 'radio_preset_2'
  | 'radio_preset_3'
  | 'radio_preset_4'
  | 'radio_preset_5'
  | 'radio_preset_6'
  | 'tape_eject'
  | 'climate_fan'
  | 'climate_temp'
  | 'climate_vent'
  | 'climate_floor'
  | 'climate_defrost'
  | 'climate_recirc'
  | 'glovebox'
  | 'handbrake'
  | 'trip_reset'
  | 'door_lock'
  | 'door_fl'
  | 'door_fr'
  | 'window_fl'
  | 'window_fr'
  | 'hood'
  | 'trunk'
  | 'fuel_door'
  | 'mirror_rear';

export interface RadioState {
  power: boolean;
  band: RadioBand;
  frequency: number; // FM 88.1..107.9 or AM 540..1620
  volume: number; // 0..1
  activePreset: number; // 1..6
  presetsFm: number[];
  presetsAm: number[];
  cassetteInserted: boolean;
  cursedStatic: boolean;
}

export interface ClimateState {
  fanSpeed: 0 | 1 | 2 | 3;
  tempSlider: number; // 0 (cold) .. 1 (hot)
  airflow: AirflowMode;
  heaterActive: boolean;
}

export interface CockpitTelltales {
  battery: boolean;
  oil: boolean;
  coolantHot: boolean;
  brake: boolean;
  highBeam: boolean;
  fuelLow: boolean;
  hazard: boolean;
}

export interface CockpitGauges {
  speedMphNeedle: number; // 0..120 mph smoothed
  rpmNeedle: number; // 0..7000 rpm smoothed
  fuelNeedle: number; // 0..1 smoothed
  coolantNeedle: number; // 0..1 smoothed (0.5 = normal operating temp)
}

export interface CockpitState {
  ignitionOn: boolean;
  electricalPowered: boolean;
  starterCrankS: number;
  headlightsMode: HeadlightMode;
  interiorLightOn: boolean;
  hazardLightsOn: boolean;
  demistOn: boolean;
  auxSwitchOn: boolean;
  turnSignal: -1 | 0 | 1; // -1 left, 0 off, +1 right
  wiperMode: WiperMode;
  wiperPhaseS: number;
  wiperAngleRad: number; // 0 (parked) .. 1.18 (top sweep)
  radio: RadioState;
  climate: ClimateState;
  gloveboxOpen: boolean;
  gloveboxAnim: number; // 0..1
  handbrakeEngaged: boolean;
  handbrakeAnim: number; // 0..1
  doorsLocked: boolean;
  // Pre-departure movable panels (strictly closed & locked post-departure)
  doorTarget: { FL: number; FR: number; RL: number; RR: number };
  doorAnim: { FL: number; FR: number; RL: number; RR: number };
  windowTarget: { FL: number; FR: number; RL: number; RR: number };
  windowAnim: { FL: number; FR: number; RL: number; RR: number };
  hoodTarget: number;
  hoodAnim: number;
  trunkTarget: number;
  trunkAnim: number;
  fuelDoorTarget: number;
  fuelDoorAnim: number;
  // Physical mile trip meter (strictly separate from canonical routeS progression)
  tripMiles: number;
  odometerMiles: number;
  tripPlungerAnim: number;
  gauges: CockpitGauges;
  telltales: CockpitTelltales;
  lastInteractionLabel: string | null;
}

export interface CockpitTelemetryInput {
  speedMps: number;
  engineRPM: number;
  fuelL: number;
  fuelCapacityL: number;
  coolantTempC: number;
  distanceDeltaM: number;
  postDepartureLocked: boolean;
  electricalFault?: boolean;
  radioCursed?: boolean;
  elapsedS: number;
}

export interface CockpitActionResult {
  changed: boolean;
  sound: 'switch' | 'heavy_switch' | 'door' | 'ignition' | 'none';
  label: string;
  blockedReason?: string;
}

const METERS_TO_MILES = 1 / 1609.344;
const MPS_TO_MPH = 2.23693629;

export const DEFAULT_FM_PRESETS = [89.7, 93.5, 97.1, 101.3, 104.7, 107.5];
export const DEFAULT_AM_PRESETS = [620, 740, 880, 1010, 1180, 1490];

export function createInitialCockpitState(): CockpitState {
  return {
    ignitionOn: true,
    electricalPowered: true,
    starterCrankS: 0,
    headlightsMode: 'low',
    interiorLightOn: false,
    hazardLightsOn: false,
    demistOn: false,
    auxSwitchOn: false,
    turnSignal: 0,
    wiperMode: 'off',
    wiperPhaseS: 0,
    wiperAngleRad: 0,
    radio: {
      power: false,
      band: 'FM',
      frequency: DEFAULT_FM_PRESETS[0],
      volume: 0.55,
      activePreset: 1,
      presetsFm: [...DEFAULT_FM_PRESETS],
      presetsAm: [...DEFAULT_AM_PRESETS],
      cassetteInserted: true,
      cursedStatic: false,
    },
    climate: {
      fanSpeed: 0,
      tempSlider: 0.65,
      airflow: 'vent',
      heaterActive: false,
    },
    gloveboxOpen: false,
    gloveboxAnim: 0,
    handbrakeEngaged: false,
    handbrakeAnim: 0,
    doorsLocked: false,
    doorTarget: { FL: 0, FR: 0, RL: 0, RR: 0 },
    doorAnim: { FL: 0, FR: 0, RL: 0, RR: 0 },
    windowTarget: { FL: 0, FR: 0, RL: 0, RR: 0 },
    windowAnim: { FL: 0, FR: 0, RL: 0, RR: 0 },
    hoodTarget: 0,
    hoodAnim: 0,
    trunkTarget: 0,
    trunkAnim: 0,
    fuelDoorTarget: 0,
    fuelDoorAnim: 0,
    tripMiles: 0,
    odometerMiles: 142817.4,
    tripPlungerAnim: 0,
    gauges: {
      speedMphNeedle: 0,
      rpmNeedle: 820,
      fuelNeedle: 0.33,
      coolantNeedle: 0.45,
    },
    telltales: {
      battery: false,
      oil: false,
      coolantHot: false,
      brake: false,
      highBeam: false,
      fuelLow: false,
      hazard: false,
    },
    lastInteractionLabel: null,
  };
}

export function resetTripMeter(state: CockpitState): void {
  state.tripMiles = 0;
  state.tripPlungerAnim = 1;
}

export function enforcePostDeparturePanelLocks(state: CockpitState): void {
  state.doorTarget.FL = 0;
  state.doorTarget.FR = 0;
  state.doorTarget.RL = 0;
  state.doorTarget.RR = 0;
  state.windowTarget.FL = 0;
  state.windowTarget.FR = 0;
  state.windowTarget.RL = 0;
  state.windowTarget.RR = 0;
  state.hoodTarget = 0;
  state.trunkTarget = 0;
  state.fuelDoorTarget = 0;
}

export function triggerCockpitControl(
  state: CockpitState,
  controlId: CockpitControlId,
  postDepartureLocked: boolean,
): CockpitActionResult {
  const blockExitPanel = (label: string): CockpitActionResult => ({
    changed: false,
    sound: 'heavy_switch',
    label,
    blockedReason: 'Cửa và nắp xe đã khóa sau khi rời thị trấn.',
  });

  switch (controlId) {
    case 'ignition': {
      state.ignitionOn = !state.ignitionOn;
      if (state.ignitionOn) {
        state.starterCrankS = 0.48;
      }
      state.lastInteractionLabel = state.ignitionOn ? 'Khởi động máy (ON)' : 'Tắt khóa điện (OFF)';
      return { changed: true, sound: 'ignition', label: state.lastInteractionLabel };
    }
    case 'headlights': {
      state.headlightsMode =
        state.headlightsMode === 'off'
          ? 'low'
          : state.headlightsMode === 'low'
            ? 'high'
            : 'off';
      state.lastInteractionLabel =
        state.headlightsMode === 'off'
          ? 'Đèn pha: TẮT'
          : state.headlightsMode === 'low'
            ? 'Đèn pha: CỐT (Low)'
            : 'Đèn pha: PHA XA (High)';
      return { changed: true, sound: 'switch', label: state.lastInteractionLabel };
    }
    case 'high_beams': {
      state.headlightsMode = state.headlightsMode === 'high' ? 'low' : 'high';
      state.lastInteractionLabel =
        state.headlightsMode === 'high' ? 'Đèn pha xa: BẬT' : 'Đèn pha xa: TẮT';
      return { changed: true, sound: 'switch', label: state.lastInteractionLabel };
    }
    case 'interior_light': {
      state.interiorLightOn = !state.interiorLightOn;
      state.lastInteractionLabel = state.interiorLightOn ? 'Đèn trần cabin: BẬT' : 'Đèn trần cabin: TẮT';
      return { changed: true, sound: 'switch', label: state.lastInteractionLabel };
    }
    case 'hazard_lights': {
      state.hazardLightsOn = !state.hazardLightsOn;
      state.lastInteractionLabel = state.hazardLightsOn ? 'Đèn cảnh báo: BẬT' : 'Đèn cảnh báo: TẮT';
      return { changed: true, sound: 'switch', label: state.lastInteractionLabel };
    }
    case 'demist': {
      state.demistOn = !state.demistOn;
      state.lastInteractionLabel = state.demistOn ? 'Sấy kính sau: BẬT' : 'Sấy kính sau: TẮT';
      return { changed: true, sound: 'switch', label: state.lastInteractionLabel };
    }
    case 'aux_switch': {
      state.auxSwitchOn = !state.auxSwitchOn;
      state.lastInteractionLabel = state.auxSwitchOn ? 'Công tắc phụ AUX: BẬT' : 'Công tắc phụ AUX: TẮT';
      return { changed: true, sound: 'switch', label: state.lastInteractionLabel };
    }
    case 'wiper_stalk': {
      const order: WiperMode[] = ['off', 'intermittent', 'low', 'high'];
      const nextIdx = (order.indexOf(state.wiperMode) + 1) % order.length;
      state.wiperMode = order[nextIdx];
      const names: Record<WiperMode, string> = {
        off: 'Gạt mưa: TẮT',
        intermittent: 'Gạt mưa: GIÁN ĐOẠN',
        low: 'Gạt mưa: CHẬM',
        high: 'Gạt mưa: NHANH',
      };
      state.lastInteractionLabel = names[state.wiperMode];
      return { changed: true, sound: 'switch', label: state.lastInteractionLabel };
    }
    case 'turn_signal': {
      state.turnSignal = state.turnSignal === 0 ? -1 : state.turnSignal === -1 ? 1 : 0;
      state.lastInteractionLabel =
        state.turnSignal === -1 ? 'Xi-nhan: TRÁI' : state.turnSignal === 1 ? 'Xi-nhan: PHẢI' : 'Xi-nhan: TẮT';
      return { changed: true, sound: 'switch', label: state.lastInteractionLabel };
    }
    case 'radio_power': {
      state.radio.power = !state.radio.power;
      state.lastInteractionLabel = state.radio.power
        ? `Radio BẬT (${state.radio.band} ${state.radio.frequency.toFixed(state.radio.band === 'FM' ? 1 : 0)})`
        : 'Radio TẮT';
      return { changed: true, sound: 'switch', label: state.lastInteractionLabel };
    }
    case 'radio_band': {
      state.radio.band = state.radio.band === 'FM' ? 'AM' : 'FM';
      const idx = Math.max(0, Math.min(5, state.radio.activePreset - 1));
      state.radio.frequency =
        state.radio.band === 'FM' ? state.radio.presetsFm[idx] : state.radio.presetsAm[idx];
      state.lastInteractionLabel = `Băng tần: ${state.radio.band} ${state.radio.frequency.toFixed(state.radio.band === 'FM' ? 1 : 0)}`;
      return { changed: true, sound: 'switch', label: state.lastInteractionLabel };
    }
    case 'radio_volume': {
      const steps = [0.2, 0.45, 0.72, 1.0];
      const next = steps.find((v) => v > state.radio.volume + 0.05) ?? steps[0];
      state.radio.volume = next;
      if (!state.radio.power) state.radio.power = true;
      state.lastInteractionLabel = `Âm lượng Radio: ${Math.round(state.radio.volume * 100)}%`;
      return { changed: true, sound: 'switch', label: state.lastInteractionLabel };
    }
    case 'radio_tune': {
      if (state.radio.band === 'FM') {
        state.radio.frequency = Number((state.radio.frequency + 1.4).toFixed(1));
        if (state.radio.frequency > 107.9) state.radio.frequency = 88.1;
      } else {
        state.radio.frequency += 70;
        if (state.radio.frequency > 1620) state.radio.frequency = 540;
      }
      if (!state.radio.power) state.radio.power = true;
      state.lastInteractionLabel = `Dò đài: ${state.radio.band} ${state.radio.frequency.toFixed(state.radio.band === 'FM' ? 1 : 0)}`;
      return { changed: true, sound: 'switch', label: state.lastInteractionLabel };
    }
    case 'radio_preset_1':
    case 'radio_preset_2':
    case 'radio_preset_3':
    case 'radio_preset_4':
    case 'radio_preset_5':
    case 'radio_preset_6': {
      const preset = Number(controlId.slice(-1));
      state.radio.activePreset = preset;
      state.radio.power = true;
      state.radio.frequency =
        state.radio.band === 'FM'
          ? state.radio.presetsFm[preset - 1]
          : state.radio.presetsAm[preset - 1];
      state.lastInteractionLabel = `Kênh ${preset}: ${state.radio.band} ${state.radio.frequency.toFixed(state.radio.band === 'FM' ? 1 : 0)}`;
      return { changed: true, sound: 'switch', label: state.lastInteractionLabel };
    }
    case 'tape_eject': {
      state.radio.cassetteInserted = !state.radio.cassetteInserted;
      state.lastInteractionLabel = state.radio.cassetteInserted
        ? 'Băng Cassette: ĐÃ LẮP'
        : 'Băng Cassette: ĐÃ ĐẨY RA';
      return { changed: true, sound: 'heavy_switch', label: state.lastInteractionLabel };
    }
    case 'climate_fan': {
      state.climate.fanSpeed = (((state.climate.fanSpeed + 1) % 4) as 0 | 1 | 2 | 3);
      state.climate.heaterActive = state.climate.fanSpeed > 0 && state.climate.tempSlider >= 0.45;
      state.lastInteractionLabel = `Quạt gió cabin: Mức ${state.climate.fanSpeed}`;
      return { changed: true, sound: 'switch', label: state.lastInteractionLabel };
    }
    case 'climate_temp': {
      const nextTemp =
        state.climate.tempSlider < 0.35 ? 0.65 : state.climate.tempSlider < 0.85 ? 1.0 : 0.15;
      state.climate.tempSlider = nextTemp;
      state.climate.heaterActive = state.climate.fanSpeed > 0 && state.climate.tempSlider >= 0.45;
      state.lastInteractionLabel =
        nextTemp >= 0.85 ? 'Nhiệt độ sưởi: NÓNG' : nextTemp >= 0.45 ? 'Nhiệt độ sưởi: ẤM' : 'Nhiệt độ sưởi: MÁT';
      return { changed: true, sound: 'switch', label: state.lastInteractionLabel };
    }
    case 'climate_vent':
    case 'climate_floor':
    case 'climate_defrost':
    case 'climate_recirc': {
      const mode = controlId.replace('climate_', '') as AirflowMode;
      state.climate.airflow = mode;
      state.lastInteractionLabel = `Hướng gió: ${mode.toUpperCase()}`;
      return { changed: true, sound: 'switch', label: state.lastInteractionLabel };
    }
    case 'glovebox': {
      state.gloveboxOpen = !state.gloveboxOpen;
      state.lastInteractionLabel = state.gloveboxOpen ? 'Hộc đồ phụ: MỞ' : 'Hộc đồ phụ: ĐÓNG';
      return { changed: true, sound: 'heavy_switch', label: state.lastInteractionLabel };
    }
    case 'handbrake': {
      state.handbrakeEngaged = !state.handbrakeEngaged;
      state.lastInteractionLabel = state.handbrakeEngaged ? 'Phanh tay: ĐANG KÉO' : 'Phanh tay: ĐÃ NHẢ';
      return { changed: true, sound: 'heavy_switch', label: state.lastInteractionLabel };
    }
    case 'trip_reset': {
      resetTripMeter(state);
      state.lastInteractionLabel = 'Đồng hồ Trip: ĐÃ ĐẶT LẠI 000.0 MI';
      return { changed: true, sound: 'switch', label: state.lastInteractionLabel };
    }
    case 'door_lock': {
      state.doorsLocked = !state.doorsLocked;
      state.lastInteractionLabel = state.doorsLocked ? 'Chốt cửa: ĐÃ KHÓA' : 'Chốt cửa: ĐANG MỞ';
      return { changed: true, sound: 'heavy_switch', label: state.lastInteractionLabel };
    }
    case 'door_fl': {
      if (postDepartureLocked) return blockExitPanel('Cửa lái đã khóa chặt');
      state.doorTarget.FL = state.doorTarget.FL > 0.5 ? 0 : 1;
      state.lastInteractionLabel = state.doorTarget.FL > 0.5 ? 'Cửa lái: MỞ' : 'Cửa lái: ĐÓNG';
      return { changed: true, sound: 'door', label: state.lastInteractionLabel };
    }
    case 'door_fr': {
      if (postDepartureLocked) return blockExitPanel('Cửa phụ đã khóa chặt');
      state.doorTarget.FR = state.doorTarget.FR > 0.5 ? 0 : 1;
      state.lastInteractionLabel = state.doorTarget.FR > 0.5 ? 'Cửa phụ: MỞ' : 'Cửa phụ: ĐÓNG';
      return { changed: true, sound: 'door', label: state.lastInteractionLabel };
    }
    case 'window_fl': {
      if (postDepartureLocked) return blockExitPanel('Kính lái đã khóa sau khởi hành');
      state.windowTarget.FL = state.windowTarget.FL > 0.5 ? 0 : 1;
      state.lastInteractionLabel = state.windowTarget.FL > 0.5 ? 'Kính cửa lái: HẠ' : 'Kính cửa lái: KÉO LÊN';
      return { changed: true, sound: 'switch', label: state.lastInteractionLabel };
    }
    case 'window_fr': {
      if (postDepartureLocked) return blockExitPanel('Kính phụ đã khóa sau khởi hành');
      state.windowTarget.FR = state.windowTarget.FR > 0.5 ? 0 : 1;
      state.lastInteractionLabel = state.windowTarget.FR > 0.5 ? 'Kính cửa phụ: HẠ' : 'Kính cửa phụ: KÉO LÊN';
      return { changed: true, sound: 'switch', label: state.lastInteractionLabel };
    }
    case 'hood': {
      if (postDepartureLocked) return blockExitPanel('Nắp capo khóa sau khởi hành');
      state.hoodTarget = state.hoodTarget > 0.5 ? 0 : 1;
      state.lastInteractionLabel = state.hoodTarget > 0.5 ? 'Nắp capo: MỞ' : 'Nắp capo: ĐÓNG';
      return { changed: true, sound: 'door', label: state.lastInteractionLabel };
    }
    case 'trunk': {
      if (postDepartureLocked) return blockExitPanel('Cốp sau khóa sau khởi hành');
      state.trunkTarget = state.trunkTarget > 0.5 ? 0 : 1;
      state.lastInteractionLabel = state.trunkTarget > 0.5 ? 'Cốp sau: MỞ' : 'Cốp sau: ĐÓNG';
      return { changed: true, sound: 'door', label: state.lastInteractionLabel };
    }
    case 'fuel_door': {
      if (postDepartureLocked) return blockExitPanel('Nắp bình xăng khóa sau khởi hành');
      state.fuelDoorTarget = state.fuelDoorTarget > 0.5 ? 0 : 1;
      state.lastInteractionLabel = state.fuelDoorTarget > 0.5 ? 'Nắp xăng: MỞ' : 'Nắp xăng: ĐÓNG';
      return { changed: true, sound: 'switch', label: state.lastInteractionLabel };
    }
    case 'mirror_rear': {
      state.lastInteractionLabel = 'Gương chiếu hậu (chế độ đêm)';
      return { changed: true, sound: 'switch', label: state.lastInteractionLabel };
    }
  }
}

function approach(current: number, target: number, rate: number, dt: number): number {
  const t = 1 - Math.exp(-rate * dt);
  return current + (target - current) * t;
}

export function stepCockpitState(
  state: CockpitState,
  input: CockpitTelemetryInput,
  dt: number,
): void {
  const safeDt = Math.max(0, Math.min(0.05, dt));
  if (input.postDepartureLocked) {
    enforcePostDeparturePanelLocks(state);
  }

  state.electricalPowered = state.ignitionOn && !input.electricalFault;
  if (state.starterCrankS > 0) {
    state.starterCrankS = Math.max(0, state.starterCrankS - safeDt);
  }
  if (state.tripPlungerAnim > 0) {
    state.tripPlungerAnim = Math.max(0, state.tripPlungerAnim - safeDt * 4.5);
  }

  // Physical trip meter & odometer advance strictly by actual wheel/chassis travel (separate from routeS)
  if (input.distanceDeltaM > 0) {
    const dMiles = input.distanceDeltaM * METERS_TO_MILES;
    state.tripMiles = (state.tripMiles + dMiles) % 1000;
    state.odometerMiles = (state.odometerMiles + dMiles) % 1000000;
  }

  // Radio cursed static flag
  state.radio.cursedStatic = Boolean(input.radioCursed);

  // Climate heater sync
  state.climate.heaterActive =
    state.electricalPowered && state.climate.fanSpeed > 0 && state.climate.tempSlider >= 0.45;

  // Wiper sweep kinematics (smooth sine sweep, auto-parks cleanly when turned off or unpowered)
  const wiperActive = state.electricalPowered && state.wiperMode !== 'off';
  if (wiperActive) {
    if (state.wiperMode === 'intermittent') {
      state.wiperPhaseS = (state.wiperPhaseS + safeDt) % 3.6;
      const sweepRatio = state.wiperPhaseS < 1.05 ? Math.sin((state.wiperPhaseS / 1.05) * Math.PI) : 0;
      state.wiperAngleRad = approach(state.wiperAngleRad, sweepRatio * 1.12, 16, safeDt);
    } else {
      const freq = state.wiperMode === 'high' ? 5.8 : 3.4;
      state.wiperPhaseS += safeDt * freq;
      const targetAngle = (0.5 - 0.5 * Math.cos(state.wiperPhaseS)) * 1.14;
      state.wiperAngleRad = approach(state.wiperAngleRad, targetAngle, 18, safeDt);
    }
  } else {
    state.wiperAngleRad = approach(state.wiperAngleRad, 0, 8, safeDt);
    if (state.wiperAngleRad < 0.005) {
      state.wiperAngleRad = 0;
      state.wiperPhaseS = 0;
    }
  }

  // Mechanical panel & cabin control animations
  state.gloveboxAnim = approach(state.gloveboxAnim, state.gloveboxOpen ? 1 : 0, 9, safeDt);
  state.handbrakeAnim = approach(state.handbrakeAnim, state.handbrakeEngaged ? 1 : 0, 12, safeDt);
  state.doorAnim.FL = approach(state.doorAnim.FL, state.doorTarget.FL, 6.5, safeDt);
  state.doorAnim.FR = approach(state.doorAnim.FR, state.doorTarget.FR, 6.5, safeDt);
  state.doorAnim.RL = approach(state.doorAnim.RL, state.doorTarget.RL, 6.5, safeDt);
  state.doorAnim.RR = approach(state.doorAnim.RR, state.doorTarget.RR, 6.5, safeDt);
  state.windowAnim.FL = approach(state.windowAnim.FL, state.windowTarget.FL, 4.5, safeDt);
  state.windowAnim.FR = approach(state.windowAnim.FR, state.windowTarget.FR, 4.5, safeDt);
  state.windowAnim.RL = approach(state.windowAnim.RL, state.windowTarget.RL, 4.5, safeDt);
  state.windowAnim.RR = approach(state.windowAnim.RR, state.windowTarget.RR, 4.5, safeDt);
  state.hoodAnim = approach(state.hoodAnim, state.hoodTarget, 5.5, safeDt);
  state.trunkAnim = approach(state.trunkAnim, state.trunkTarget, 5.5, safeDt);
  state.fuelDoorAnim = approach(state.fuelDoorAnim, state.fuelDoorTarget, 9, safeDt);

  // Analog instrument gauges (return cleanly to 0 on power loss; responsive damping without sluggish lag)
  const powered = state.electricalPowered;
  const targetSpeedMph = powered ? Math.max(0, Math.min(120, Math.abs(input.speedMps) * MPS_TO_MPH)) : 0;
  const targetRpm = powered ? Math.max(0, Math.min(7000, input.engineRPM)) : 0;
  const targetFuel = powered
    ? Math.max(0, Math.min(1, input.fuelL / Math.max(1, input.fuelCapacityL)))
    : 0;
  const targetCoolant = powered
    ? Math.max(0, Math.min(1, (input.coolantTempC - 40) / 85))
    : 0;

  state.gauges.speedMphNeedle = approach(state.gauges.speedMphNeedle, targetSpeedMph, 12, safeDt);
  state.gauges.rpmNeedle = approach(state.gauges.rpmNeedle, targetRpm, 14, safeDt);
  state.gauges.fuelNeedle = approach(state.gauges.fuelNeedle, targetFuel, 5.5, safeDt);
  state.gauges.coolantNeedle = approach(state.gauges.coolantNeedle, targetCoolant, 4.5, safeDt);

  // Warning telltales
  const flash = Math.floor(input.elapsedS * 2.2) % 2 === 0;
  state.telltales.battery = !powered || state.starterCrankS > 0 || input.engineRPM < 500;
  state.telltales.oil = powered && input.engineRPM < 500;
  state.telltales.coolantHot = powered && input.coolantTempC > 102;
  state.telltales.brake = powered && state.handbrakeEngaged;
  state.telltales.highBeam = powered && state.headlightsMode === 'high';
  state.telltales.fuelLow = powered && input.fuelL < 10;
  state.telltales.hazard = powered && state.hazardLightsOn && flash;
}
