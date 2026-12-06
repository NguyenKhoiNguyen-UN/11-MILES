import React from 'react';
import { X } from 'lucide-react';
import type { AccessibilitySettings } from '../core/schemas';

interface SettingsModalProps {
  open: boolean;
  settings: AccessibilitySettings;
  onUpdate: (patch: Partial<AccessibilitySettings>) => void;
  onClose: () => void;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  open,
  settings,
  onUpdate,
  onClose,
}) => {
  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/78 p-4">
      <div className="w-full max-w-md bg-[#0e1217] border border-[#5a636d]/70 p-6 shadow-2xl text-[#e6dfd2]">
        <div className="flex items-center justify-between border-b border-[#3a424b] pb-3">
          <div>
            <p className="font-mono-hud text-[10px] uppercase tracking-[0.24em] text-[#c99754]">
              11 MILES · SETTINGS
            </p>
            <h2 className="font-vhs text-3xl tracking-[0.12em] text-[#f3ece0]">
              CÀI ĐẶT HIỂN THỊ & ÂM THANH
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
          {/* VHS Filter Toggle */}
          <div className="flex items-center justify-between gap-4">
            <div>
              <div className="text-[#f0e9dc] font-semibold">Bộ lọc VHS (VHS Aesthetic)</div>
              <div className="text-[#9fa7b0] text-[11px]">
                Tắt để xem hình ảnh 3D gốc rõ nét hoàn toàn.
              </div>
            </div>
            <button
              type="button"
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
          <div className="space-y-1.5">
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

          {/* Bilingual Subtitles Toggle */}
          <div className="flex items-center justify-between gap-4">
            <div>
              <div className="text-[#f0e9dc] font-semibold">Phụ đề song ngữ (EN / VI)</div>
              <div className="text-[#9fa7b0] text-[11px]">
                Hiển thị phụ đề tiếng Việt & tiếng Anh trong đoạn mở đầu.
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

          {/* Graphics Quality Preset (High vs Low-End) */}
          <div className="flex items-center justify-between gap-4">
            <div>
              <div className="text-[#f0e9dc] font-semibold">Chất lượng môi trường (World Quality)</div>
              <div className="text-[#9fa7b0] text-[11px]">
                Điều chỉnh mật độ rừng & tầm tải chunk (giữ nguyên độ chi tiết xe).
              </div>
            </div>
            <button
              type="button"
              onClick={() =>
                onUpdate({
                  graphicsQuality: settings.graphicsQuality === 'high' ? 'low' : 'high',
                })
              }
              className={`px-3 py-1.5 border font-semibold cursor-pointer ${
                settings.graphicsQuality === 'high'
                  ? 'bg-[#1f4236] border-[#4f9c7f] text-[#e6f5ee]'
                  : 'bg-[#1c2128] border-[#525a64] text-[#b4bcc4]'
              }`}
            >
              {settings.graphicsQuality === 'high' ? 'CAO' : 'THẤP'}
            </button>
          </div>

          {/* Audio Mute */}
          <div className="flex items-center justify-between gap-4">
            <div>
              <div className="text-[#f0e9dc] font-semibold">Âm thanh nền (Audio)</div>
              <div className="text-[#9fa7b0] text-[11px]">Mưa đêm, động cơ, tương tác & nhạc nền.</div>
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
            LƯU & ĐÓNG
          </button>
        </div>
      </div>
    </div>
  );
};
