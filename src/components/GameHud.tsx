import React from 'react';
import type { HudSnapshot } from '../game/types';
import type { VehicleInteractionHitboxMeta } from '../vehicle/vehicleAssetAdapter';

interface GameHudProps {
  hud: HudSnapshot;
  muted: boolean;
  hoveredCockpitControl?: VehicleInteractionHitboxMeta | null;
  noticeToast?: string | null;
  vehicleGear?: number;
  tripMiles?: number;
  fuelL?: number;
  onToggleHeadlights: () => void;
  onToggleHeater: () => void;
  onToggleRadio: () => void;
  onToggleDoors: () => void;
  onEyesHoldStart: () => void;
  onEyesHoldEnd: () => void;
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

export const GameHud: React.FC<GameHudProps> = ({
  hud,
  muted,
  hoveredCockpitControl = null,
  noticeToast = null,
  vehicleGear = 1,
  tripMiles = 0,
  fuelL = 60,
  onToggleHeadlights,
  onToggleHeater,
  onToggleRadio,
  onToggleDoors,
  onEyesHoldStart,
  onEyesHoldEnd,
  onToggleMute,
  onOpenSettings,
  onPause,
  onRestart,
}) => {
  const tempDangerCold = hud.cabinTempC < 0;
  const tempDangerHot = hud.cabinTempC > 38;
  const sanityLow = hud.sanity < 35;

  return (
    <div className="pointer-events-none fixed inset-0 z-20 flex flex-col justify-between p-4 md:p-6">
      {/* TOP PERIMETER: VHS Camcorder OSD (Left) + Utility Icons (Right) */}
      <div className="flex items-start justify-between gap-4">
        {/* Top-Left Diegetic VHS Camcorder Corner Readout (No arcade mile counter in normal HUD) */}
        <div className="vhs-text-shadow">
          <div className="flex items-center gap-2.5 font-vhs text-xl md:text-2xl tracking-[0.12em] text-[#f0ede4]">
            <span className="inline-block w-2.5 h-2.5 rounded-full bg-[#dc2626]" aria-hidden="true" />
            <span>REC</span>
            <span className="text-[#a5a095]">·</span>
            <span className="font-mono-hud text-base md:text-lg">
              {formatTapeClock(hud.elapsedTime)}
            </span>
          </div>

          <div className="mt-1 flex items-center gap-2.5 font-mono-hud text-xs text-[#c7c2b4]">
            <span>OCT 2013</span>
            <span className="text-[#787368]">·</span>
            <span>TRIP {tripMiles.toFixed(1)} MI</span>
          </div>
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
              title="Cài đặt (FOV, Rung lắc, Hộp số, VHS)"
              className="w-10 h-10 flex items-center justify-center bg-[#090b0e]/85 border border-[#e5e2d9]/22 text-[#e5e2d9] hover:border-[#e5e2d9]/60 transition-colors cursor-pointer"
            >
              <svg viewBox="0 0 24 24" className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2">
                <circle cx="12" cy="12" r="3" />
                <path d="M19.4 15a1.65 1.65 0 00.33 1.82l.06.06a2 2 0 11-2.83 2.83l-.06-.06a1.65 1.65 0 00-1.82-.33 1.65 1.65 0 00-1 1.51V21a2 2 0 11-4 0v-.09A1.65 1.65 0 009 19.4a1.65 1.65 0 00-1.82.33l-.06.06a2 2 0 11-2.83-2.83l.06-.06a1.65 1.65 0 00.33-1.82 1.65 1.65 0 00-1.51-1H3a2 2 0 110-4h.09A1.65 1.65 0 004.6 9a1.65 1.65 0 00-.33-1.82l-.06-.06a2 2 0 112.83-2.83l.06.06a1.65 1.65 0 001.82.33H9a1.65 1.65 0 001-1.51V3a2 2 0 114 0v.09a1.65 1.65 0 001 1.51 1.65 1.65 0 001.82-.33l.06-.06a2 2 0 112.83 2.83l-.06.06a1.65 1.65 0 00-.33 1.82V9c.26.6.85 1 1.51 1H21a2 2 0 110 4h-.09a1.65 1.65 0 00-1.51 1z" />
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

      {/* UPPER-CENTER RULE TRANSMISSION / WARNING SUBTITLE (Never blocks center road) */}
      <div className="flex flex-col items-center gap-2 mt-2 mb-auto">
        {hud.warningMessage && (
          <div
            role="status"
            aria-live="polite"
            className={`px-4 py-2 text-center font-mono-hud text-xs md:text-sm tracking-wide max-w-xl border transition-colors ${
              hud.warningSeverity === 'danger'
                ? 'bg-[#2a0709]/92 border-[#ef4444]/75 text-[#fecaca]'
                : 'bg-[#090c10]/85 border-[#e5e2d9]/25 text-[#e8e4d8]'
            }`}
          >
            {hud.warningMessage}
          </div>
        )}
        {noticeToast && (
          <div
            role="status"
            className="px-3.5 py-1.5 text-center font-mono-hud text-xs tracking-wide bg-[#0b0e12]/90 border border-[#d6b36a]/45 text-[#f0e6cc]"
          >
            {noticeToast}
          </div>
        )}
      </div>

      {/* DIEGETIC 3D COCKPIT RAYCAST HOVER LABEL (Appears only while aiming at an interactive switch) */}
      {hoveredCockpitControl && (
        <div className="flex justify-center mb-2">
          <div className="px-3 py-1 bg-[#090b0e]/92 border border-[#e0a84b]/60 font-mono-hud text-xs text-[#f6e8c3] tracking-wide">
            CLICK · {hoveredCockpitControl.labelVi}
            {hoveredCockpitControl.hotkey ? ` [${hoveredCockpitControl.hotkey}]` : ''}
          </div>
        </div>
      )}

      {/* BOTTOM DIEGETIC CAR DASHBOARD STRIP */}
      <div className="flex flex-col md:flex-row items-stretch md:items-end justify-between gap-3">
        {/* Left Gauges: Speed, Gear, Fuel, Temp, Hull Sockets, Sanity Bar */}
        <div className="bg-[#090b0e]/88 border border-[#e5e2d9]/16 px-4 py-2.5 flex flex-wrap items-center gap-5">
          {/* Speedometer */}
          <div>
            <div className="text-[10px] font-mono-hud text-[#948f82] tracking-wider">TỐC ĐỘ</div>
            <div className="font-mono-hud text-2xl font-bold text-[#f0ede4] leading-none mt-0.5">
              {hud.speedKmh}
              <span className="text-xs font-normal text-[#9e998c] ml-1">km/h</span>
            </div>
          </div>

          {/* 5-Speed Gear + Fuel */}
          <div>
            <div className="text-[10px] font-mono-hud text-[#948f82] tracking-wider">SỐ · XĂNG</div>
            <div className="font-mono-hud text-xl font-bold text-[#e5e2d9] leading-none mt-0.5 flex items-baseline gap-2">
              <span className="text-[#f0c774]">{formatGear(vehicleGear)}</span>
              <span className="text-xs font-normal text-[#a5a095]">{fuelL.toFixed(1)}L</span>
            </div>
          </div>

          {/* Cabin Temperature */}
          <div>
            <div className="text-[10px] font-mono-hud text-[#948f82] tracking-wider">CABIN</div>
            <div
              className={`font-mono-hud text-2xl font-bold leading-none mt-0.5 ${
                tempDangerCold
                  ? 'text-[#7dd3fc]'
                  : tempDangerHot
                    ? 'text-[#fb923c]'
                    : 'text-[#e5e2d9]'
              }`}
            >
              {hud.cabinTempC}°C
            </div>
          </div>

          {/* Hull Integrity 3 Discrete Sockets */}
          <div>
            <div className="text-[10px] font-mono-hud text-[#948f82] tracking-wider mb-1">THÂN XE</div>
            <div className="flex items-center gap-1.5" aria-label={`Thân xe ${hud.hull} trên 3`}>
              {[1, 2, 3].map((slot) => {
                const intact = hud.hull >= slot;
                return (
                  <svg key={slot} viewBox="0 0 24 24" className="w-5 h-5" aria-hidden="true">
                    <path
                      d="M4 14l2-5h12l2 5v5h-3v-2H7v2H4v-5z"
                      fill={intact ? '#d9a44e' : 'none'}
                      stroke={intact ? '#f6d89c' : '#57534a'}
                      strokeWidth="1.8"
                    />
                  </svg>
                );
              })}
            </div>
          </div>

          {/* Sanity Meter */}
          <div className="min-w-[128px]">
            <div className="flex items-center justify-between text-[10px] font-mono-hud tracking-wider mb-1">
              <span className={sanityLow ? 'text-[#f87171]' : 'text-[#948f82]'}>TÂM TRÍ</span>
              <span className={sanityLow ? 'text-[#f87171] font-semibold' : 'text-[#d8d4c8]'}>
                {hud.sanity}%
              </span>
            </div>
            <div className="w-32 h-2 bg-[#1a1d22] border border-[#e5e2d9]/18 overflow-hidden">
              <div
                className={`h-full transition-all duration-150 ${
                  sanityLow ? 'bg-[#dc2626]' : 'bg-[#c5b99e]'
                }`}
                style={{ width: `${Math.max(0, Math.min(100, hud.sanity))}%` }}
              />
            </div>
          </div>
        </div>

        {/* Right Interactive Car Switches (Mouse/Touch + Keyboard Sync) */}
        <div className="pointer-events-auto bg-[#090b0e]/88 border border-[#e5e2d9]/16 p-1.5 flex items-center gap-1.5 overflow-x-auto">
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
          <button
            type="button"
            tabIndex={-1}
            onPointerDown={(e) => {
              e.currentTarget.blur();
              onEyesHoldStart();
            }}
            onPointerUp={onEyesHoldEnd}
            onPointerLeave={onEyesHoldEnd}
            onPointerCancel={onEyesHoldEnd}
            aria-pressed={hud.switches.eyesClosed}
            className={`px-3 py-2 text-xs font-mono-hud border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              hud.switches.eyesClosed
                ? 'bg-[#7f1d1d] border-[#ef4444] text-[#fef2f2]'
                : 'bg-[#12151a] border-[#e5e2d9]/18 text-[#c9c4b8] hover:border-[#e5e2d9]/50'
            }`}
          >
            [C] Nhắm mắt
          </button>
        </div>
      </div>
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
