import React from 'react';
import { Settings, Volume2, VolumeX } from 'lucide-react';
import { DANIEL_PROFILE } from '../story/phase02Data';

interface TitleScreenProps {
  onStartStory: () => void;
  onOpenSettings: () => void;
  muted: boolean;
  onToggleMute: () => void;
}

export const TitleScreen: React.FC<TitleScreenProps> = ({
  onStartStory,
  onOpenSettings,
  muted,
  onToggleMute,
}) => {
  return (
    <div className="fixed inset-0 z-20 flex flex-col justify-between p-6 md:p-10 pointer-events-none select-none">
      {/* Top Bar: October 2013 Story Mode Marker & Utility Actions */}
      <div className="flex items-start justify-between">
        <div className="font-mono-hud text-xs tracking-[0.22em] text-[#d6cec0]/90 bg-[#0a0e13]/75 border border-[#4a525a]/45 px-3 py-1.5">
          STORY MODE · {DANIEL_PROFILE.dateLabel.toUpperCase()}
        </div>

        <div className="flex items-center gap-2 pointer-events-auto">
          <button
            type="button"
            onClick={onOpenSettings}
            className="flex items-center gap-2 px-3 py-1.5 bg-[#0a0e13]/85 border border-[#5e666e]/50 text-[#d7d0c4] hover:border-[#d49a45] hover:text-[#f4ebd9] font-mono-hud text-xs tracking-wider cursor-pointer transition-colors"
          >
            <Settings className="w-3.5 h-3.5" />
            CÀI ĐẶT
          </button>
          <button
            type="button"
            onClick={onToggleMute}
            className="flex items-center gap-2 px-3 py-1.5 bg-[#0a0e13]/85 border border-[#5e666e]/50 text-[#d7d0c4] hover:border-[#d49a45] hover:text-[#f4ebd9] font-mono-hud text-xs tracking-wider cursor-pointer transition-colors"
            aria-label={muted ? 'Bật âm thanh' : 'Tắt âm thanh'}
          >
            {muted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
            {muted ? 'TẮT TIẾNG' : 'ÂM THANH'}
          </button>
        </div>
      </div>

      {/* Bottom-Left Editorial Title Composition (keeps rainy house & garage 3D preview wide open!) */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-6">
        <div className="max-w-lg pointer-events-auto bg-[#090d12]/82 border-l-2 border-[#c98b3c] px-6 py-5 shadow-2xl">
          <p className="font-mono-hud text-[11px] uppercase tracking-[0.26em] text-[#c99754]">
            PINECREST COUNTY · OCT 2013
          </p>
          <h1 className="font-vhs text-6xl md:text-7xl leading-none tracking-[0.08em] text-[#f0e9dc] mt-1 vhs-text-shadow">
            11 MILES
          </h1>
          <p className="font-mono-hud text-xs md:text-[13px] leading-relaxed text-[#cfc7b8] mt-3">
            Daniel Miller — 32 tuổi, bốn tháng thất nghiệp sau khi nhà máy đóng cửa. Khoản nợ{' '}
            <span className="text-[#e07a5f] font-semibold">$28,450</span>, trong ví còn{' '}
            <span className="text-[#e5c07b] font-semibold">$47.50</span>, và một chiếc sedan cũ
            trước đêm mưa tháng 10.
          </p>

          <div className="flex flex-wrap items-center gap-3 mt-5">
            <button
              type="button"
              data-start="true"
              onClick={onStartStory}
              className="px-6 py-3 bg-[#9c2824] hover:bg-[#b5322d] active:bg-[#7d1f1c] border border-[#df6d66]/60 text-[#f7f2e8] font-vhs text-2xl tracking-[0.16em] cursor-pointer transition-colors"
            >
              BẮT ĐẦU CÂU CHUYỆN
            </button>
            <button
              type="button"
              onClick={onOpenSettings}
              className="px-4 py-3 bg-[#121820] hover:bg-[#1a222d] border border-[#525d69]/60 text-[#d8d1c4] font-mono-hud text-xs tracking-[0.14em] uppercase cursor-pointer transition-colors"
            >
              VHS & PHỤ ĐỀ
            </button>
          </div>
        </div>

        {/* Compact Controls Legend (bottom-right) */}
        <div className="bg-[#090d12]/78 border border-[#424b54]/50 px-4 py-3 font-mono-hud text-[11px] text-[#b8b1a4] max-w-xs space-y-1">
          <div className="text-[#d9a459] uppercase tracking-[0.18em] mb-1">Điều khiển chuẩn bị</div>
          <div>WASD / Mũi tên · Di chuyển & Lái xe</div>
          <div>Chuột / Q-R · Xoay góc nhìn · [E] Tương tác</div>
          <div>[I] / Tab · Kho đồ xe · [P] / Esc · Tạm dừng</div>
        </div>
      </div>
    </div>
  );
};
