import React from 'react';
import type { AudioSubtitleCue } from '../audio/audioTypes';
import type { HudSnapshot } from '../game/types';
import type { VehicleInteractionHitboxMeta } from '../vehicle/vehicleAssetAdapter';

import {
  formatRouteSegmentLabel,
  getUiCopy,
  type AppLanguage,
  type SubtitleSize,
} from '../core/localization';
import type { PointerLockStatus } from '../core/inputRouter';

interface GameHudProps {
  hud: HudSnapshot;
  muted: boolean;
  language?: AppLanguage;
  hoveredCockpitControl?: VehicleInteractionHitboxMeta | null;
  noticeToast?: string | null;
  audioSubtitle?: AudioSubtitleCue | null;
  subtitlesEnabled?: boolean;
  subtitleSize?: SubtitleSize;
  highContrastPrompts?: boolean;
  showRouteProgressText?: boolean;
  mileIndex?: number;
  pointerLockStatus?: PointerLockStatus;
  vehicleGear?: number;
  tripMiles?: number;
  fuelL?: number;
  cinematicActive?: boolean;
  showOsdTimecode?: boolean;
  onToggleHeadlights: () => void;
  onToggleHeater: () => void;
  onToggleRadio: () => void;
  onToggleDoors: () => void;
  onToggleMute: () => void;
  onOpenSettings?: () => void;
  onPause: () => void;
  onRestart: () => void;
}

function formatGear(gear: number): string {
  if (gear < 0) return 'R';
  if (gear === 0) return 'N';
  return String(gear);
}

function formatTapeClock(elapsedSec: number): string {
  const totalSec = 3 * 3600 + 11 * 60 + Math.floor(elapsedSec);
  const hh = String(Math.floor(totalSec / 3600) % 24).padStart(2, '0');
  const mm = String(Math.floor((totalSec % 3600) / 60)).padStart(2, '0');
  const ss = String(totalSec % 60).padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
}

/**
 * Diegetic Story Mode HUD.
 * Phase 05 §18 strict immersion rules:
 * - ZERO visible tension/fear/sanity meter.
 * - ZERO arcade horror rule banners or scare prompts.
 * - ZERO manual blind-driving button (vision loss is strictly automated STORY_CINEMATIC).
 */
export const GameHud: React.FC<GameHudProps> = ({
  hud,
  muted,
  language = 'vi',
  hoveredCockpitControl = null,
  noticeToast = null,
  audioSubtitle = null,
  subtitlesEnabled = true,
  subtitleSize = 'medium',
  highContrastPrompts = false,
  showRouteProgressText = false,
  mileIndex = 1,
  pointerLockStatus = 'unlocked',
  vehicleGear = 1,
  tripMiles = 0,
  fuelL = 60,
  cinematicActive = false,
  showOsdTimecode = true,
  onToggleHeadlights,
  onToggleHeater,
  onToggleRadio,
  onToggleDoors,
  onToggleMute,
  onOpenSettings,
  onPause,
  onRestart,
}) => {
  const copy = getUiCopy(language);
  const tempCold = hud.cabinTempC <= 4;
  const tempWarm = hud.cabinTempC >= 26;
  const subtitleTextCls =
    subtitleSize === 'large'
      ? 'text-sm md:text-base'
      : subtitleSize === 'small'
        ? 'text-[11px]'
        : 'text-xs md:text-[13px]';

  return (
    <div className="pointer-events-none fixed inset-0 z-20 flex flex-col justify-between p-4 md:p-6">
      {/* TOP PERIMETER: Diegetic VHS Camcorder OSD (Left) + Utility Icons (Right) */}
      <div className="flex items-start justify-between gap-4">
        <div className="vhs-text-shadow">
          {showOsdTimecode && (
            <div
              data-testid="vhs-osd-timecode"
              className="flex items-center gap-2.5 font-vhs text-xl md:text-2xl tracking-[0.12em] text-[#f0ede4]"
            >
              <span
                className="inline-block w-2.5 h-2.5 rounded-full bg-[#dc2626]"
                aria-hidden="true"
              />
              <span>REC</span>
              <span className="text-[#a5a095]">·</span>
              <span className="font-mono-hud text-base md:text-lg">
                {formatTapeClock(hud.elapsedTime)}
              </span>
            </div>
          )}

          <div
            className={`${showOsdTimecode ? 'mt-1' : ''} flex items-center gap-2.5 font-mono-hud text-xs text-[#c7c2b4]`}
          >
            <span>OCT 2013</span>
            <span className="text-[#787368]">·</span>
            <span>TRIP {tripMiles.toFixed(1)} MI</span>
            {showRouteProgressText && (
              <>
                <span className="text-[#787368]">·</span>
                <span
                  data-testid="optional-route-progress"
                  className="text-[#e7c580] font-semibold"
                >
                  {formatRouteSegmentLabel(mileIndex, language)}
                </span>
              </>
            )}
          </div>
          {pointerLockStatus === 'fallback_drag' && !cinematicActive && (
            <div className="mt-1 font-mono-hud text-[10px] text-[#a7a295]">
              {copy.hud.pointerLockFallbackHint}
            </div>
          )}
        </div>

        {/* Top-Right Compact Utility Icon Buttons */}
        <div className="pointer-events-auto flex items-center gap-2">
          <button
            type="button"
            tabIndex={-1}
            onClick={(e) => {
              e.currentTarget.blur();
              onToggleMute();
            }}
            aria-label={muted ? 'Bật âm thanh (M)' : 'Tắt âm thanh (M)'}
            title="Âm thanh [M]"
            className="w-10 h-10 flex items-center justify-center bg-[#090b0e]/85 border border-[#e5e2d9]/22 text-[#e5e2d9] hover:border-[#e5e2d9]/60 transition-colors cursor-pointer"
          >
            <svg viewBox="0 0 24 24" className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M11 5L6 9H2v6h4l5 4V5z" />
              {muted ? (
                <path d="M22 9l-6 6M16 9l6 6" />
              ) : (
                <path d="M15.5 8.5a5 5 0 010 7M19 5a9 9 0 010 14" />
              )}
            </svg>
          </button>

          {onOpenSettings && (
            <button
              type="button"
              tabIndex={-1}
              onClick={(e) => {
                e.currentTarget.blur();
                onOpenSettings();
              }}
              aria-label="Cài đặt"
              title="Cài đặt (FOV, Rung lắc, Hộp số, VHS, Reduced Effects)"
              className="w-10 h-10 flex items-center justify-center bg-[#090b0e]/85 border border-[#e5e2d9]/22 text-[#e5e2d9] hover:border-[#e5e2d9]/60 transition-colors cursor-pointer"
            >
              <svg viewBox="0 0 24 24" className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2">
                <circle cx="12" cy="12" r="3" />
                <path d="M19.4 15a1.65 1.65 0 00.33 1.82l.06.06a2 2 0 11-2.83 2.83l-.06-.06a1.65 1.65 0 00-1.82-.33 1.65 1.65 0 00-1 1.51V21a2 2 0 11-4 0v-.09A1.65 1.65 0 009 19.4a1.65 1.65 0 00-1.82.33l-.06.06a2 2 0 11-2.83-2.83l-.06-.06a1.65 1.65 0 00.33-1.82 1.65 1.65 0 00-1.51-1H3a2 2 0 110-4h.09A1.65 1.65 0 004.6 9a1.65 1.65 0 00-.33-1.82l-.06-.06a2 2 0 112.83-2.83l.06.06a1.65 1.65 0 001.82.33H9a1.65 1.65 0 001-1.51V3a2 2 0 114 0v.09a1.65 1.65 0 001 1.51 1.65 1.65 0 001.82-.33l.06-.06a2 2 0 112.83 2.83l-.06.06a1.65 1.65 0 00-.33 1.82V9c.26.6.85 1 1.51 1H21a2 2 0 110 4h-.09a1.65 1.65 0 00-1.51 1z" />
              </svg>
            </button>
          )}

          <button
            type="button"
            tabIndex={-1}
            onClick={(e) => {
              e.currentTarget.blur();
              onPause();
            }}
            aria-label="Tạm dừng (P)"
            title="Tạm dừng [P]"
            className="w-10 h-10 flex items-center justify-center bg-[#090b0e]/85 border border-[#e5e2d9]/22 text-[#e5e2d9] hover:border-[#e5e2d9]/60 transition-colors cursor-pointer"
          >
            <svg viewBox="0 0 24 24" className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2">
              <rect x="6" y="4" width="4" height="16" />
              <rect x="14" y="4" width="4" height="16" />
            </svg>
          </button>

          <button
            type="button"
            tabIndex={-1}
            onClick={(e) => {
              e.currentTarget.blur();
              onRestart();
            }}
            aria-label="Chơi lại từ đầu"
            title="Chơi lại"
            className="w-10 h-10 flex items-center justify-center bg-[#090b0e]/85 border border-[#e5e2d9]/22 text-[#e5e2d9] hover:border-[#dc2626] transition-colors cursor-pointer"
          >
            <svg viewBox="0 0 24 24" className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M3 12a9 9 0 109-9 9.75 9.75 0 00-6.74 2.74L3 8" />
              <path d="M3 3v5h5" />
            </svg>
          </button>
        </div>
      </div>

      {/* USER-TRIGGERED COCKPIT FEEDBACK TOAST ONLY (No arcade horror rule banners) */}
      <div className="flex flex-col items-center gap-2 mt-2 mb-auto">
        {noticeToast && !cinematicActive && (
          <div
            role="status"
            className="px-3.5 py-1.5 text-center font-mono-hud text-xs tracking-wide bg-[#0b0e12]/90 border border-[#d6b36a]/45 text-[#f0e6cc]"
          >
            {noticeToast}
          </div>
        )}
      </div>

      {/* RESTRAINED AUDIO CUE SUBTITLE (Accessible fallback when muted or subtitles enabled) */}
      {audioSubtitle && (muted || subtitlesEnabled) && !cinematicActive && (
        <div className="flex justify-center mb-2 px-4">
          <div
            data-testid="audio-subtitle-cue"
            className={`max-w-xl px-4 py-1.5 text-center font-mono-hud ${subtitleTextCls} ${
              highContrastPrompts
                ? 'bg-black border-2 border-amber-300 text-white'
                : 'bg-[#07090c]/88 border border-[#e5e2d9]/22 text-[#e8e2d5]'
            }`}
          >
            <div>{language === 'en' ? audioSubtitle.en : audioSubtitle.vi}</div>
            <div className="text-[11px] text-[#a7a295] mt-0.5">
              {language === 'en' ? audioSubtitle.vi : audioSubtitle.en}
            </div>
          </div>
        </div>
      )}

      {/* DIEGETIC 3D COCKPIT RAYCAST HOVER LABEL */}
      {hoveredCockpitControl && !cinematicActive && (
        <div className="flex justify-center mb-2">
          <div
            className={`px-3 py-1 font-mono-hud text-xs tracking-wide ${
              highContrastPrompts
                ? 'bg-black border-2 border-amber-300 text-white font-bold'
                : 'bg-[#090b0e]/92 border border-[#e0a84b]/60 text-[#f6e8c3]'
            }`}
          >
            CLICK · {hoveredCockpitControl.labelVi}
            {hoveredCockpitControl.hotkey ? ` [${hoveredCockpitControl.hotkey}]` : ''}
          </div>
        </div>
      )}

      {/* BOTTOM DIEGETIC VEHICLE TELEMETRY & CABIN SWITCHES (Hidden cleanly during automated cinematics) */}
      {!cinematicActive && (
        <div className="flex flex-col md:flex-row items-stretch md:items-end justify-between gap-3">
          {/* Left Diegetic Vehicle Readout: Speed, Gear/Fuel, Cabin Temp */}
          <div className="bg-[#090b0e]/84 border border-[#e5e2d9]/14 px-4 py-2.5 flex flex-wrap items-center gap-5">
            <div>
              <div className="text-[10px] font-mono-hud text-[#948f82] tracking-wider">TỐC ĐỘ</div>
              <div className="font-mono-hud text-2xl font-bold text-[#f0ede4] leading-none mt-0.5">
                {hud.speedKmh}
                <span className="text-xs font-normal text-[#9e998c] ml-1">km/h</span>
              </div>
            </div>

            <div>
              <div className="text-[10px] font-mono-hud text-[#948f82] tracking-wider">SỐ · XĂNG</div>
              <div className="font-mono-hud text-xl font-bold text-[#e5e2d9] leading-none mt-0.5 flex items-baseline gap-2">
                <span className="text-[#f0c774]">{formatGear(vehicleGear)}</span>
                <span className="text-xs font-normal text-[#a5a095]">{fuelL.toFixed(1)}L</span>
              </div>
            </div>

            <div>
              <div className="text-[10px] font-mono-hud text-[#948f82] tracking-wider">CABIN</div>
              <div
                className={`font-mono-hud text-2xl font-bold leading-none mt-0.5 ${
                  tempCold
                    ? 'text-[#93c5fd]'
                    : tempWarm
                      ? 'text-[#fdba74]'
                      : 'text-[#e5e2d9]'
                }`}
              >
                {hud.cabinTempC}°C
              </div>
            </div>
          </div>

          {/* Right Interactive Car Switches (Mouse/Touch + Keyboard Sync) */}
          <div className="pointer-events-auto bg-[#090b0e]/84 border border-[#e5e2d9]/14 p-1.5 flex items-center gap-1.5 overflow-x-auto">
            <SwitchButton
              hotkey="F"
              label="Đèn pha"
              active={hud.switches.headlights}
              accent="amber"
              onClick={onToggleHeadlights}
            />
            <SwitchButton
              hotkey="H"
              label="Máy sưởi"
              active={hud.switches.heater}
              accent="orange"
              onClick={onToggleHeater}
            />
            <SwitchButton
              hotkey="R"
              label="Radio"
              active={hud.switches.radio}
              accent="red"
              onClick={onToggleRadio}
            />
            <SwitchButton
              hotkey="L"
              label="Khóa cửa"
              active={hud.switches.doorsLocked}
              accent="emerald"
              onClick={onToggleDoors}
            />
          </div>
        </div>
      )}
    </div>
  );
};

interface SwitchButtonProps {
  hotkey: string;
  label: string;
  active: boolean;
  accent: 'amber' | 'orange' | 'red' | 'emerald';
  onClick: () => void;
}

const ACCENT_STYLES: Record<SwitchButtonProps['accent'], string> = {
  amber: 'bg-[#3b2d12] border-[#e0a84b] text-[#fde68a]',
  orange: 'bg-[#3f1e0e] border-[#f97316] text-[#fed7aa]',
  red: 'bg-[#451014] border-[#ef4444] text-[#fecaca]',
  emerald: 'bg-[#103324] border-[#34d399] text-[#bbf7d0]',
};

const SwitchButton: React.FC<SwitchButtonProps> = ({
  hotkey,
  label,
  active,
  accent,
  onClick,
}) => (
  <button
    type="button"
    tabIndex={-1}
    onClick={(e) => {
      e.currentTarget.blur();
      onClick();
    }}
    aria-pressed={active}
    className={`px-3 py-2 text-xs font-mono-hud border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
      active
        ? ACCENT_STYLES[accent]
        : 'bg-[#12151a] border-[#e5e2d9]/18 text-[#9f9a8d] hover:border-[#e5e2d9]/45 hover:text-[#e5e2d9]'
    }`}
  >
    [{hotkey}] {label} {active ? 'BẬT' : 'TẮT'}
  </button>
);
