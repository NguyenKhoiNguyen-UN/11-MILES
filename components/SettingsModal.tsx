import React, { useState } from 'react';
import { X } from 'lucide-react';
import type { AccessibilitySettings } from '../core/schemas';
import {
  DEFAULT_AUDIO_MIX_SETTINGS,
  type AudioOutputMode,
} from '../audio/audioTypes';
import {
  DEFAULT_VHS_EFFECT_CONFIG,
  type GraphicsQualityPreset,
  type VhsEffectConfig,
} from '../rendering/graphicsPresets';
import type { HardwareCapabilityWarning } from '../runtime/qualityPolicy';

import { getUiCopy, normalizeAppLanguage, normalizeSubtitleSize, type SubtitleSize } from '../core/localization';

interface SettingsModalProps {
  open: boolean;
  settings: AccessibilitySettings;
  onUpdate: (patch: Partial<AccessibilitySettings>) => void;
  evaluatePresetWarning?: (preset: GraphicsQualityPreset) => HardwareCapabilityWarning | null;
  onOpenControls?: () => void;
  onClose: () => void;
}

const QUALITY_OPTIONS: Array<{ id: GraphicsQualityPreset; label: string; hint: string }> = [
  { id: 'very_low', label: 'RẤT THẤP', hint: 'Very Low · 512px tex, tắt bóng đổ, tối ưu phần cứng yếu' },
  { id: 'low', label: 'THẤP', hint: 'Low · 1024px tex, tắt bóng đổ, gương ngoài 8Hz' },
  { id: 'medium', label: 'TRUNG BÌNH', hint: 'Medium (Mặc định khởi động) · 2048px tex, bóng 1024px, gương 15Hz' },
  { id: 'high', label: 'CAO', hint: 'High · 2048px tex, bóng 2048px, gương 24Hz, mặt hồ chi tiết' },
  { id: 'ultra', label: 'RẤT CAO', hint: 'Ultra · 4096px tex, bóng 2048px, tầm nhìn mở rộng, gương 30Hz' },
  { id: 'ultimate', label: 'TỐI ĐA', hint: 'Ultimate · Nguyên bản chất lượng gốc (Original Fidelity), không hạ LOD hình học' },
];

const VHS_TOGGLES: Array<{ key: keyof VhsEffectConfig; label: string }> = [
  { key: 'grain', label: 'Nhiễu phim (Grain)' },
  { key: 'scanlines', label: 'Đường quét (Scanlines)' },
  { key: 'chromaBleed', label: 'Lệch sắc (Chroma)' },
  { key: 'softness', label: 'Độ mềm băng (Softness)' },
  { key: 'wobble', label: 'Rung ngang (Wobble)' },
  { key: 'tracking', label: 'Nhiễu dải (Tracking)' },
  { key: 'vignette', label: 'Tối góc (Vignette)' },
  { key: 'osdTimecode', label: 'Dấu thời gian (REC)' },
];

const OUTPUT_MODE_OPTIONS: Array<{ id: AudioOutputMode; label: string }> = [
  { id: 'headphones', label: 'TAI NGHE (HRTF)' },
  { id: 'speakers', label: 'LOA NGOÀI' },
  { id: 'mono', label: 'ĐƠN KÊNH (MONO)' },
];

export const SettingsModal: React.FC<SettingsModalProps> = ({
  open,
  settings,
  onUpdate,
  evaluatePresetWarning,
  onOpenControls,
  onClose,
}) => {
  const [pendingWarning, setPendingWarning] = useState<HardwareCapabilityWarning | null>(null);

  if (!open) return null;

  const language = normalizeAppLanguage(settings.language);
  const subtitleSize = normalizeSubtitleSize(settings.subtitleSize);
  const copy = getUiCopy(language);
  const brightnessGamma = settings.brightnessGamma ?? 1.0;
  const mouseSensitivity = settings.mouseSensitivity ?? 1.0;

  const vhsConfig: VhsEffectConfig = {
    ...DEFAULT_VHS_EFFECT_CONFIG,
    ...(settings.vhsConfig ?? {}),
  };
  const manualScale = settings.manualRenderScale ?? 1.0;
  const activeQualityHint =
    QUALITY_OPTIONS.find((q) => q.id === settings.graphicsQuality)?.hint ?? QUALITY_OPTIONS[2].hint;

  const handleRequestPreset = (preset: GraphicsQualityPreset) => {
    if (preset === settings.graphicsQuality) {
      setPendingWarning(null);
      return;
    }
    const warning = evaluatePresetWarning?.(preset) ?? null;
    if (warning && warning.shouldWarn) {
      setPendingWarning(warning);
      return;
    }
    setPendingWarning(null);
    onUpdate({ graphicsQuality: preset, adaptiveResolution: false });
  };

  const handleConfirmPendingPreset = () => {
    if (!pendingWarning) return;
    const chosen = pendingWarning.requestedPreset;
    setPendingWarning(null);
    onUpdate({ graphicsQuality: chosen, adaptiveResolution: false });
  };

  const toggleVhsChannel = (key: keyof VhsEffectConfig) => {
    onUpdate({
      vhsConfig: {
        ...vhsConfig,
        [key]: !vhsConfig[key],
      },
    });
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/78 p-4">
      <div
        data-testid="settings-modal"
        className="w-full max-w-lg max-h-[88vh] overflow-y-auto bg-[#0e1217] border border-[#5a636d]/70 p-6 shadow-2xl text-[#e6dfd2]"
      >
        <div className="flex items-center justify-between border-b border-[#3a424b] pb-3">
          <div>
            <p className="font-mono-hud text-[10px] uppercase tracking-[0.24em] text-[#c99754]">
              11 MILES · SETTINGS
            </p>
            <h2 className="font-vhs text-3xl tracking-[0.12em] text-[#f3ece0]">
              CÀI ĐẶT HIỂN THỊ &amp; ÂM THANH
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng cài đặt"
            className="p-1.5 border border-[#4a535e] text-[#c8c0b3] hover:text-white hover:border-[#d49a45] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="space-y-4 mt-5 font-mono-hud text-xs">
          {/* Phase 08 Language Switcher (VI default / EN) & Key Remapping Shortcut */}
          <div className="space-y-3 border-b border-[#252c34] pb-4">
            <div className="flex items-center justify-between gap-4">
              <span className="text-[#f0e9dc] font-semibold">{copy.settings.language}</span>
              <div className="flex items-center gap-1.5">
                {(['vi', 'en'] as const).map((lang) => (
                  <button
                    key={lang}
                    type="button"
                    onClick={() => onUpdate({ language: lang })}
                    className={`px-3 py-1 border font-semibold cursor-pointer ${
                      language === lang
                        ? 'bg-[#1f4236] border-[#4f9c7f] text-[#e6f5ee]'
                        : 'bg-[#171c22] border-[#434b54] text-[#b4bcc4]'
                    }`}
                  >
                    {lang.toUpperCase()}
                  </button>
                ))}
              </div>
            </div>

            {onOpenControls && (
              <button
                type="button"
                onClick={onOpenControls}
                className="w-full py-2 border border-[#c98b3c]/60 bg-[#1a1813] hover:bg-[#262118] text-[#f0dbb2] font-semibold tracking-wider uppercase cursor-pointer"
              >
                {copy.settings.openControls}
              </button>
            )}
          </div>

          {/* 6 Fixed Graphics Quality Presets (Very Low .. Ultimate) */}
          <div className="space-y-2 border-b border-[#252c34] pb-4">
            <div className="flex items-center justify-between gap-2">
              <div>
                <div className="text-[#f0e9dc] font-semibold">Chất lượng đồ họa cố định (Fixed Graphics Preset)</div>
                <div className="text-[#9fa7b0] text-[11px]">{activeQualityHint}</div>
              </div>
            </div>
            <div className="grid grid-cols-3 gap-2">
              {QUALITY_OPTIONS.map((opt) => {
                const active = settings.graphicsQuality === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    data-testid={`quality-preset-${opt.id}`}
                    onClick={() => handleRequestPreset(opt.id)}
                    className={`px-2.5 py-1.5 border font-semibold cursor-pointer transition-colors ${
                      active
                        ? 'bg-[#1f4236] border-[#4f9c7f] text-[#e6f5ee]'
                        : 'bg-[#171c22] border-[#434b54] text-[#b4bcc4] hover:border-[#858e98]'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
            {pendingWarning && (
              <div
                data-testid="hardware-capability-warning"
                className="mt-2 p-3 border border-[#c98b3c]/70 bg-[#1c160f] space-y-2 text-[11px]"
              >
                <div className="text-[#f5c77e] font-semibold uppercase tracking-wider">
                  {language === 'en'
                    ? `Advisory Hardware Warning — ${pendingWarning.requestedPreset.toUpperCase()}`
                    : `Cảnh báo phần cứng tham khảo — ${pendingWarning.requestedPreset.toUpperCase()}`}
                </div>
                <p className="text-[#e6dfd2] leading-relaxed">
                  {language === 'en' ? pendingWarning.summaryEn : pendingWarning.summaryVi}
                </p>
                {pendingWarning.knownCapabilityLimits.length > 0 && (
                  <div className="text-[#cbd5e1]">
                    <span className="text-[#9fa7b0]">
                      {language === 'en' ? 'Detected: ' : 'Đã nhận diện: '}
                    </span>
                    {pendingWarning.knownCapabilityLimits.join(' · ')}
                  </div>
                )}
                {pendingWarning.unknownMeasurements.length > 0 && (
                  <div className="text-[#9fa7b0]">
                    {language === 'en' ? 'Unmeasured by browser: ' : 'Trình duyệt không đo được: '}
                    {pendingWarning.unknownMeasurements.join('; ')}
                  </div>
                )}
                <div className="flex items-center justify-end gap-2 pt-1">
                  <button
                    type="button"
                    data-testid="hardware-warning-cancel"
                    onClick={() => setPendingWarning(null)}
                    className="px-3 py-1 border border-[#525a64] bg-[#171c22] text-[#cbd5e1] hover:border-[#858e98] cursor-pointer"
                  >
                    {language === 'en' ? 'Cancel' : 'Hủy'}
                  </button>
                  <button
                    type="button"
                    data-testid="hardware-warning-continue"
                    onClick={handleConfirmPendingPreset}
                    className="px-3 py-1 border border-[#c98b3c] bg-[#362614] text-[#fde68a] font-semibold hover:bg-[#4a3319] cursor-pointer"
                  >
                    {language === 'en' ? 'Continue' : 'Tiếp tục'}
                  </button>
                </div>
              </div>
            )}
            <div className="text-[10px] text-[#7f8892]">
              Khởi động mặc định ở mức Trung bình (Medium). Động cơ không bao giờ tự động hạ chất lượng đồ họa.
            </div>
          </div>

          {/* Fixed Render Resolution (No Dynamic Downgrades) & Manual Render Scale */}
          <div className="space-y-2.5 border-b border-[#252c34] pb-4">
            <div className="flex items-center justify-between gap-4">
              <div>
                <div className="text-[#f0e9dc] font-semibold">
                  Độ phân giải cố định (Fixed Render Resolution)
                </div>
                <div className="text-[#9fa7b0] text-[11px]">
                  Tự hạ độ phân giải bị tắt cố định để giữ nguyên chất lượng hiển thị bạn đã chọn.
                </div>
              </div>
              <span className="px-3 py-1.5 border bg-[#1c2128] border-[#525a64] text-[#b4bcc4] font-semibold">
                CỐ ĐỊNH
              </span>
            </div>

            <div className="space-y-1">
              <div className="flex items-center justify-between">
                <span className="text-[#d6cfc2]">Tỷ lệ độ phân giải thủ công (Render Scale)</span>
                <span className="text-[#d9a459] tabular-nums">{Math.round(manualScale * 100)}%</span>
              </div>
              <input
                type="range"
                min={65}
                max={100}
                step={5}
                value={Math.round(manualScale * 100)}
                onChange={(e) =>
                  onUpdate({
                    adaptiveResolution: false,
                    manualRenderScale: Number(e.target.value) / 100,
                  })
                }
                className="w-full accent-[#c98b3c] cursor-pointer"
              />
            </div>
          </div>

          {/* VHS Filter Toggle + Modular Channel Controls */}
          <div className="space-y-3 border-b border-[#252c34] pb-4">
            <div className="flex items-center justify-between gap-4">
              <div>
                <div className="text-[#f0e9dc] font-semibold">Bộ lọc VHS WebGL (VHS Pipeline)</div>
                <div className="text-[#9fa7b0] text-[11px]">
                  Tắt hoàn toàn để dựng trực tiếp hình ảnh 3D PBR gốc không qua hậu kỳ.
                </div>
              </div>
              <button
                type="button"
                data-testid="settings-vhs-toggle"
                onClick={() => onUpdate({ vhsEnabled: !settings.vhsEnabled })}
                className={`px-3 py-1.5 border font-semibold cursor-pointer transition-colors ${
                  settings.vhsEnabled
                    ? 'bg-[#1f4236] border-[#4f9c7f] text-[#e6f5ee]'
                    : 'bg-[#1c2128] border-[#525a64] text-[#b4bcc4]'
                }`}
              >
                {settings.vhsEnabled ? 'BẬT' : 'TẮT'}
              </button>
            </div>

            {/* VHS Intensity Slider */}
            <div className="space-y-1">
              <div className="flex items-center justify-between">
                <span className="text-[#d6cfc2]">Cường độ VHS (Intensity)</span>
                <span className="text-[#d9a459] tabular-nums">
                  {Math.round(settings.vhsIntensity * 100)}%
                </span>
              </div>
              <input
                type="range"
                min={0}
                max={100}
                disabled={!settings.vhsEnabled}
                value={Math.round(settings.vhsIntensity * 100)}
                onChange={(e) => onUpdate({ vhsIntensity: Number(e.target.value) / 100 })}
                className="w-full accent-[#c98b3c] disabled:opacity-40 cursor-pointer"
              />
            </div>

            {/* Individual Modular VHS Toggles */}
            {settings.vhsEnabled && (
              <div className="grid grid-cols-2 gap-1.5 pt-1">
                {VHS_TOGGLES.map((item) => {
                  const active = vhsConfig[item.key];
                  return (
                    <button
                      key={item.key}
                      type="button"
                      onClick={() => toggleVhsChannel(item.key)}
                      className={`px-2 py-1.5 text-[11px] text-left border flex items-center justify-between cursor-pointer transition-colors ${
                        active
                          ? 'bg-[#172c26] border-[#3d7a64] text-[#dff2ea]'
                          : 'bg-[#14181e] border-[#353c45] text-[#8d96a0]'
                      }`}
                    >
                      <span className="truncate">{item.label}</span>
                      <span className="ml-1 font-bold">{active ? 'ON' : 'OFF'}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Bilingual Subtitles Toggle & Size */}
          <div className="space-y-2.5 border-b border-[#252c34] pb-4">
            <div className="flex items-center justify-between gap-4">
              <div>
                <div className="text-[#f0e9dc] font-semibold">Phụ đề song ngữ (EN / VI)</div>
                <div className="text-[#9fa7b0] text-[11px]">
                  Hiển thị phụ đề tiếng Việt &amp; tiếng Anh trong các phân đoạn cốt truyện.
                </div>
              </div>
              <button
                type="button"
                onClick={() => onUpdate({ subtitlesEnabled: !settings.subtitlesEnabled })}
                className={`px-3 py-1.5 border font-semibold cursor-pointer ${
                  settings.subtitlesEnabled
                    ? 'bg-[#1f4236] border-[#4f9c7f] text-[#e6f5ee]'
                    : 'bg-[#1c2128] border-[#525a64] text-[#b4bcc4]'
                }`}
              >
                {settings.subtitlesEnabled ? 'BẬT' : 'TẮT'}
              </button>
            </div>

            <div className="flex items-center justify-between gap-4">
              <span className="text-[#d6cfc2]">{copy.settings.subtitleSize}</span>
              <div className="flex items-center gap-1.5">
                {(
                  [
                    { id: 'small', label: copy.settings.subtitleSmall },
                    { id: 'medium', label: copy.settings.subtitleMedium },
                    { id: 'large', label: copy.settings.subtitleLarge },
                  ] as Array<{ id: SubtitleSize; label: string }>
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    disabled={!settings.subtitlesEnabled}
                    onClick={() => onUpdate({ subtitleSize: opt.id })}
                    className={`px-2.5 py-1 border text-[11px] font-semibold cursor-pointer disabled:opacity-40 ${
                      subtitleSize === opt.id
                        ? 'bg-[#1f4236] border-[#4f9c7f] text-[#e6f5ee]'
                        : 'bg-[#171c22] border-[#434b54] text-[#b4bcc4]'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Camera FOV Slider */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-[#d6cfc2]">Góc nhìn cabin (FOV)</span>
              <span className="text-[#d9a459] tabular-nums">{Math.round(settings.fovDeg)}°</span>
            </div>
            <input
              type="range"
              min={54}
              max={78}
              value={Math.round(settings.fovDeg)}
              onChange={(e) => onUpdate({ fovDeg: Number(e.target.value) })}
              className="w-full accent-[#c98b3c] cursor-pointer"
            />
          </div>

          {/* Camera Shake Slider */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-[#d6cfc2]">Rung camera (Camera Shake)</span>
              <span className="text-[#d9a459] tabular-nums">
                {Math.round(settings.cameraShakeScale * 100)}%
              </span>
            </div>
            <input
              type="range"
              min={0}
              max={100}
              value={Math.round(settings.cameraShakeScale * 100)}
              onChange={(e) => onUpdate({ cameraShakeScale: Number(e.target.value) / 100 })}
              className="w-full accent-[#c98b3c] cursor-pointer"
            />
          </div>

          {/* Automatic Shift Assist Toggle */}
          <div className="flex items-center justify-between gap-4">
            <div>
              <div className="text-[#f0e9dc] font-semibold">Hỗ trợ sang số (Auto-Shift Assist)</div>
              <div className="text-[#9fa7b0] text-[11px]">
                Tự động chuyển số 5 cấp; tắt để sang số tay [E/Q].
              </div>
            </div>
            <button
              type="button"
              onClick={() => onUpdate({ autoShiftAssist: !settings.autoShiftAssist })}
              className={`px-3 py-1.5 border font-semibold cursor-pointer ${
                settings.autoShiftAssist
                  ? 'bg-[#1f4236] border-[#4f9c7f] text-[#e6f5ee]'
                  : 'bg-[#1c2128] border-[#525a64] text-[#b4bcc4]'
              }`}
            >
              {settings.autoShiftAssist ? 'BẬT' : 'THỦ CÔNG'}
            </button>
          </div>

          {/* Reduced Effects (Accessibility) */}
          <div className="flex items-center justify-between gap-4">
            <div>
              <div className="text-[#f0e9dc] font-semibold">Giảm hiệu ứng mạnh (Reduced Effects)</div>
              <div className="text-[#9fa7b0] text-[11px]">
                Tắt rung/tracking/lệch sắc VHS và giảm cường độ ánh sáng dặm 9 &amp; 11.
              </div>
            </div>
            <button
              type="button"
              onClick={() => onUpdate({ reducedEffects: !settings.reducedEffects })}
              className={`px-3 py-1.5 border font-semibold cursor-pointer ${
                settings.reducedEffects
                  ? 'bg-[#1f4236] border-[#4f9c7f] text-[#e6f5ee]'
                  : 'bg-[#1c2128] border-[#525a64] text-[#b4bcc4]'
              }`}
            >
              {settings.reducedEffects ? 'BẬT' : 'TẮT'}
            </button>
          </div>

          {/* Skip Vision-Loss Cinematics (Accessibility) */}
          <div className="flex items-center justify-between gap-4">
            <div>
              <div className="text-[#f0e9dc] font-semibold">
                Tự bỏ qua cảnh tối/cao trào (Skip Intense Cinematics)
              </div>
              <div className="text-[#9fa7b0] text-[11px]">
                Chuyển nhanh qua các đoạn cinematic dặm 9 &amp; 11 an toàn, không kẹt điều khiển.
              </div>
            </div>
            <button
              type="button"
              onClick={() =>
                onUpdate({ skipVisionLossSequences: !settings.skipVisionLossSequences })
              }
              className={`px-3 py-1.5 border font-semibold cursor-pointer ${
                settings.skipVisionLossSequences
                  ? 'bg-[#1f4236] border-[#4f9c7f] text-[#e6f5ee]'
                  : 'bg-[#1c2128] border-[#525a64] text-[#b4bcc4]'
              }`}
            >
              {settings.skipVisionLossSequences ? 'BẬT' : 'TẮT'}
            </button>
          </div>

          {/* Phase 08 Extended Accessibility & Look Controls */}
          <div className="space-y-3 border-t border-[#252c34] pt-4">
            <div className="flex items-center justify-between gap-4">
              <span className="text-[#f0e9dc] font-semibold">{copy.settings.reducedMotion}</span>
              <button
                type="button"
                data-testid="settings-reduced-motion"
                onClick={() => onUpdate({ reducedMotion: !(settings.reducedMotion ?? false) })}
                className={`px-3 py-1.5 border font-semibold cursor-pointer ${
                  settings.reducedMotion
                    ? 'bg-[#1f4236] border-[#4f9c7f] text-[#e6f5ee]'
                    : 'bg-[#1c2128] border-[#525a64] text-[#b4bcc4]'
                }`}
              >
                {settings.reducedMotion ? 'BẬT' : 'TẮT'}
              </button>
            </div>

            <div className="flex items-center justify-between gap-4">
              <span className="text-[#f0e9dc] font-semibold">{copy.settings.disableFlashing}</span>
              <button
                type="button"
                data-testid="settings-disable-flashing"
                onClick={() => onUpdate({ disableFlashing: !(settings.disableFlashing ?? false) })}
                className={`px-3 py-1.5 border font-semibold cursor-pointer ${
                  settings.disableFlashing
                    ? 'bg-[#1f4236] border-[#4f9c7f] text-[#e6f5ee]'
                    : 'bg-[#1c2128] border-[#525a64] text-[#b4bcc4]'
                }`}
              >
                {settings.disableFlashing ? 'BẬT' : 'TẮT'}
              </button>
            </div>

            <div className="flex items-center justify-between gap-4">
              <span className="text-[#f0e9dc] font-semibold">
                {copy.settings.highContrastPrompts}
              </span>
              <button
                type="button"
                onClick={() =>
                  onUpdate({ highContrastPrompts: !(settings.highContrastPrompts ?? false) })
                }
                className={`px-3 py-1.5 border font-semibold cursor-pointer ${
                  settings.highContrastPrompts
                    ? 'bg-[#1f4236] border-[#4f9c7f] text-[#e6f5ee]'
                    : 'bg-[#1c2128] border-[#525a64] text-[#b4bcc4]'
                }`}
              >
                {settings.highContrastPrompts ? 'BẬT' : 'TẮT'}
              </button>
            </div>

            <div className="flex items-center justify-between gap-4">
              <span className="text-[#f0e9dc] font-semibold">
                {copy.settings.showRouteProgressText}
              </span>
              <button
                type="button"
                data-testid="settings-route-progress"
                onClick={() =>
                  onUpdate({ showRouteProgressText: !(settings.showRouteProgressText ?? false) })
                }
                className={`px-3 py-1.5 border font-semibold cursor-pointer ${
                  settings.showRouteProgressText
                    ? 'bg-[#1f4236] border-[#4f9c7f] text-[#e6f5ee]'
                    : 'bg-[#1c2128] border-[#525a64] text-[#b4bcc4]'
                }`}
              >
                {settings.showRouteProgressText ? 'BẬT' : 'TẮT'}
              </button>
            </div>

            <div className="space-y-1">
              <div className="flex items-center justify-between">
                <span className="text-[#d6cfc2]">{copy.settings.brightnessGamma}</span>
                <span className="text-[#d9a459] tabular-nums">
                  {Math.round(brightnessGamma * 100)}%
                </span>
              </div>
              <input
                type="range"
                min={75}
                max={135}
                step={5}
                value={Math.round(brightnessGamma * 100)}
                onChange={(e) => onUpdate({ brightnessGamma: Number(e.target.value) / 100 })}
                className="w-full accent-[#c98b3c] cursor-pointer"
              />
            </div>

            <div className="space-y-1">
              <div className="flex items-center justify-between">
                <span className="text-[#d6cfc2]">{copy.settings.mouseSensitivity}</span>
                <span className="text-[#d9a459] tabular-nums">
                  {Math.round(mouseSensitivity * 100)}%
                </span>
              </div>
              <input
                type="range"
                min={30}
                max={220}
                step={5}
                value={Math.round(mouseSensitivity * 100)}
                onChange={(e) => onUpdate({ mouseSensitivity: Number(e.target.value) / 100 })}
                className="w-full accent-[#c98b3c] cursor-pointer"
              />
            </div>

            <div className="flex items-center justify-between gap-4">
              <span className="text-[#f0e9dc] font-semibold">{copy.settings.invertLookY}</span>
              <button
                type="button"
                onClick={() => onUpdate({ invertLookY: !(settings.invertLookY ?? false) })}
                className={`px-3 py-1.5 border font-semibold cursor-pointer ${
                  settings.invertLookY
                    ? 'bg-[#1f4236] border-[#4f9c7f] text-[#e6f5ee]'
                    : 'bg-[#1c2128] border-[#525a64] text-[#b4bcc4]'
                }`}
              >
                {settings.invertLookY ? 'BẬT' : 'TẮT'}
              </button>
            </div>
          </div>

          {/* Phase 07 Audio Controls: Master, Sub-Buses, Output Mode, Reduced Audio Intensity */}
          <div className="space-y-3 border-t border-[#252c34] pt-4">
            <div className="flex items-center justify-between gap-4">
              <div>
                <div className="text-[#f0e9dc] font-semibold">Âm thanh &amp; Không gian 3D (Audio)</div>
                <div className="text-[#9fa7b0] text-[11px]">
                  Mưa đêm, động cơ Volvo 240, radio 2013 &amp; âm thanh không gian.
                </div>
              </div>
              <button
                type="button"
                data-testid="settings-audio-mute"
                onClick={() => onUpdate({ muted: !settings.muted })}
                className={`px-3 py-1.5 border font-semibold cursor-pointer ${
                  !settings.muted
                    ? 'bg-[#1f4236] border-[#4f9c7f] text-[#e6f5ee]'
                    : 'bg-[#3b1c1c] border-[#9c4444] text-[#f2d0d0]'
                }`}
              >
                {settings.muted ? 'ĐANG TẮT' : 'ĐANG BẬT'}
              </button>
            </div>

            {/* Output Mode (Headphones HRTF / Speakers / Mono Accessibility) */}
            <div className="space-y-1.5">
              <div className="text-[#d6cfc2]">Chế độ đầu ra (Output Mode)</div>
              <div className="grid grid-cols-3 gap-1.5">
                {OUTPUT_MODE_OPTIONS.map((opt) => {
                  const active = (settings.audioOutputMode ?? 'headphones') === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      data-testid={`audio-output-${opt.id}`}
                      onClick={() => onUpdate({ audioOutputMode: opt.id })}
                      className={`px-2 py-1.5 text-[10px] border font-semibold cursor-pointer transition-colors ${
                        active
                          ? 'bg-[#1f4236] border-[#4f9c7f] text-[#e6f5ee]'
                          : 'bg-[#171c22] border-[#434b54] text-[#b4bcc4] hover:border-[#858e98]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Reduced Audio Intensity (Accessibility) */}
            <div className="flex items-center justify-between gap-4">
              <div>
                <div className="text-[#f0e9dc] font-semibold">
                  Giảm cường độ âm thanh (Reduced Audio Intensity)
                </div>
                <div className="text-[#9fa7b0] text-[11px]">
                  Giới hạn dải động mềm hơn và giảm đỉnh âm thanh tâm lý.
                </div>
              </div>
              <button
                type="button"
                data-testid="settings-reduced-audio"
                onClick={() =>
                  onUpdate({ reducedAudioIntensity: !(settings.reducedAudioIntensity ?? false) })
                }
                className={`px-3 py-1.5 border font-semibold cursor-pointer ${
                  settings.reducedAudioIntensity
                    ? 'bg-[#1f4236] border-[#4f9c7f] text-[#e6f5ee]'
                    : 'bg-[#1c2128] border-[#525a64] text-[#b4bcc4]'
                }`}
              >
                {settings.reducedAudioIntensity ? 'BẬT' : 'TẮT'}
              </button>
            </div>

            {/* Individual Volume Sliders */}
            {(
              [
                {
                  key: 'masterVolume',
                  label: 'Âm lượng tổng (Master)',
                  val: settings.masterVolume,
                },
                {
                  key: 'vehicleVolume',
                  label: 'Động cơ & Khoang lái (Vehicle / Cabin)',
                  val: settings.vehicleVolume ?? DEFAULT_AUDIO_MIX_SETTINGS.vehicleVolume,
                },
                {
                  key: 'environmentVolume',
                  label: 'Môi trường & Rừng đêm (Environment)',
                  val: settings.environmentVolume ?? DEFAULT_AUDIO_MIX_SETTINGS.environmentVolume,
                },
                {
                  key: 'radioVolume',
                  label: 'Radio & Cassette (Radio)',
                  val: settings.radioVolume ?? DEFAULT_AUDIO_MIX_SETTINGS.radioVolume,
                },
                {
                  key: 'musicVolume',
                  label: 'Nhạc chủ đề & Phân cảnh (Music / Cinematic)',
                  val: settings.musicVolume ?? DEFAULT_AUDIO_MIX_SETTINGS.musicVolume,
                },
                {
                  key: 'uiVolume',
                  label: 'Giao diện & Công tắc (UI)',
                  val: settings.uiVolume ?? DEFAULT_AUDIO_MIX_SETTINGS.uiVolume,
                },
              ] as const
            ).map((slider) => (
              <div key={slider.key} className="space-y-1">
                <div className="flex items-center justify-between">
                  <span className="text-[#d6cfc2]">{slider.label}</span>
                  <span className="text-[#d9a459] tabular-nums">
                    {Math.round(slider.val * 100)}%
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={100}
                  disabled={settings.muted}
                  value={Math.round(slider.val * 100)}
                  onChange={(e) => onUpdate({ [slider.key]: Number(e.target.value) / 100 })}
                  className="w-full accent-[#c98b3c] disabled:opacity-40 cursor-pointer"
                />
              </div>
            ))}
          </div>
        </div>

        <div className="mt-6 flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="px-5 py-2 bg-[#c98b3c] hover:bg-[#da9a49] text-[#0c0f13] font-mono-hud text-xs font-bold tracking-[0.14em] uppercase cursor-pointer"
          >
            LƯU &amp; ĐÓNG
          </button>
        </div>
      </div>
    </div>
  );
};

