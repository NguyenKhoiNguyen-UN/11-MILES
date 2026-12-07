import React from 'react';
import { X } from 'lucide-react';
import type { AccessibilitySettings } from '../core/schemas';
import {
  DEFAULT_VHS_EFFECT_CONFIG,
  type GraphicsQualityPreset,
  type VhsEffectConfig,
} from '../rendering/graphicsPresets';

interface SettingsModalProps {
  open: boolean;
  settings: AccessibilitySettings;
  onUpdate: (patch: Partial<AccessibilitySettings>) => void;
  onClose: () => void;
}

const QUALITY_OPTIONS: Array<{ id: GraphicsQualityPreset; label: string; hint: string }> = [
  { id: 'low', label: 'THẤP', hint: 'Low · Tắt bóng đổ, tối ưu GPU tích hợp' },
  { id: 'medium', label: 'TRUNG BÌNH', hint: 'Medium · Bóng 1024px, gương chiếu hậu 15Hz' },
  { id: 'high', label: 'CAO', hint: 'High · Bóng 2048px, gương 24Hz, mặt hồ chi tiết' },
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

export const SettingsModal: React.FC<SettingsModalProps> = ({
  open,
  settings,
  onUpdate,
  onClose,
}) => {
  if (!open) return null;

  const vhsConfig: VhsEffectConfig = {
    ...DEFAULT_VHS_EFFECT_CONFIG,
    ...(settings.vhsConfig ?? {}),
  };
  const adaptiveEnabled = settings.adaptiveResolution ?? true;
  const manualScale = settings.manualRenderScale ?? 1.0;
  const activeQualityHint =
    QUALITY_OPTIONS.find((q) => q.id === settings.graphicsQuality)?.hint ?? QUALITY_OPTIONS[2].hint;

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
          {/* 3-Tier Graphics Quality Preset (Low / Medium / High) */}
          <div className="space-y-2 border-b border-[#252c34] pb-4">
            <div className="flex items-center justify-between gap-2">
              <div>
                <div className="text-[#f0e9dc] font-semibold">Chất lượng đồ họa (Graphics Preset)</div>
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
                    onClick={() => onUpdate({ graphicsQuality: opt.id })}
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
            <div className="text-[10px] text-[#7f8892]">
              Giữ nguyên 100% chi tiết khung xe và khoang lái Volvo 240 ở mọi mức đồ họa.
            </div>
          </div>

          {/* Adaptive Resolution & Manual Render Scale */}
          <div className="space-y-2.5 border-b border-[#252c34] pb-4">
            <div className="flex items-center justify-between gap-4">
              <div>
                <div className="text-[#f0e9dc] font-semibold">
                  Tự động cân bằng độ phân giải (Adaptive Resolution)
                </div>
                <div className="text-[#9fa7b0] text-[11px]">
                  Tự điều chỉnh tỷ lệ dựng hình (65%–100%) để giữ khung hình ổn định.
                </div>
              </div>
              <button
                type="button"
                onClick={() => onUpdate({ adaptiveResolution: !adaptiveEnabled })}
                className={`px-3 py-1.5 border font-semibold cursor-pointer transition-colors ${
                  adaptiveEnabled
                    ? 'bg-[#1f4236] border-[#4f9c7f] text-[#e6f5ee]'
                    : 'bg-[#1c2128] border-[#525a64] text-[#b4bcc4]'
                }`}
              >
                {adaptiveEnabled ? 'TỰ ĐỘNG' : 'THỦ CÔNG'}
              </button>
            </div>

            <div className="space-y-1">
              <div className="flex items-center justify-between">
                <span className="text-[#d6cfc2]">
                  Tỷ lệ độ phân giải {adaptiveEnabled ? '(Khóa khi bật Tự động)' : '(Render Scale)'}
                </span>
                <span className="text-[#d9a459] tabular-nums">{Math.round(manualScale * 100)}%</span>
              </div>
              <input
                type="range"
                min={65}
                max={100}
                step={5}
                disabled={adaptiveEnabled}
                value={Math.round(manualScale * 100)}
                onChange={(e) => onUpdate({ manualRenderScale: Number(e.target.value) / 100 })}
                className="w-full accent-[#c98b3c] disabled:opacity-40 cursor-pointer"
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

          {/* Bilingual Subtitles Toggle */}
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

          {/* Audio Mute */}
          <div className="flex items-center justify-between gap-4">
            <div>
              <div className="text-[#f0e9dc] font-semibold">Âm thanh nền (Audio)</div>
              <div className="text-[#9fa7b0] text-[11px]">
                Mưa đêm, động cơ, tương tác &amp; nhạc nền.
              </div>
            </div>
            <button
              type="button"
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

