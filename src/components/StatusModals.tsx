import React from 'react';
import type { HudSnapshot } from '../game/types';

interface StatusModalsProps {
  hud: HudSnapshot;
  onResume: () => void;
  onRestart: () => void;
  onReturnTitle: () => void;
}

function formatDuration(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export const StatusModals: React.FC<StatusModalsProps> = ({
  hud,
  onResume,
  onRestart,
  onReturnTitle,
}) => {
  if (hud.phase === 'paused') {
    return (
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="pause-heading"
        className="fixed inset-0 z-30 flex items-center justify-center bg-[#040507]/80 p-6"
      >
        <div className="w-full max-w-md bg-[#0b0d11] border border-[#e5e2d9]/22 p-7">
          <div className="font-vhs text-xl tracking-[0.16em] text-[#c7c2b6] mb-1">
            PAUSE || · TAPE 11-M
          </div>
          <h2 id="pause-heading" className="font-display text-3xl tracking-wider text-[#f2efe6] mb-5">
            TẠM DỪNG
          </h2>

          <div className="grid grid-cols-3 gap-3 mb-6 py-3 border-y border-[#e5e2d9]/14 font-mono-hud">
            <div>
              <div className="text-[11px] text-[#8f8a7d]">QUÃNG ĐƯỜNG</div>
              <div className="text-lg font-bold text-[#f0ede4]">
                {hud.milesDecimal.toFixed(2)} MI
              </div>
            </div>
            <div>
              <div className="text-[11px] text-[#8f8a7d]">TÂM TRÍ</div>
              <div className="text-lg font-bold text-[#f0ede4]">{hud.sanity}%</div>
            </div>
            <div>
              <div className="text-[11px] text-[#8f8a7d]">THỜI GIAN</div>
              <div className="text-lg font-bold text-[#f0ede4]">
                {formatDuration(hud.elapsedTime)}
              </div>
            </div>
          </div>

          <div className="flex flex-col gap-2.5">
            <button
              type="button"
              onClick={onResume}
              className="w-full py-3 bg-[#b91c1c] hover:bg-[#dc2626] text-[#f8f6f0] font-display text-base tracking-[0.14em] uppercase transition-colors cursor-pointer"
            >
              Tiếp Tục
            </button>
            <button
              type="button"
              onClick={onRestart}
              className="w-full py-2.5 bg-[#15181e] hover:bg-[#1e232b] border border-[#e5e2d9]/20 text-[#e5e2d9] text-sm font-mono-hud transition-colors cursor-pointer"
            >
              Chơi Lại
            </button>
            <button
              type="button"
              onClick={onReturnTitle}
              className="w-full py-2.5 text-[#a8a395] hover:text-[#f0ede4] text-sm font-mono-hud transition-colors cursor-pointer"
            >
              Về Màn Hình Chính
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (hud.phase === 'gameover') {
    return (
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="gameover-heading"
        className="fixed inset-0 z-30 flex items-center justify-center bg-[#060203]/88 p-6"
      >
        <div className="w-full max-w-lg bg-[#0d0708] border border-[#dc2626]/45 p-7">
          <div className="font-vhs text-xl tracking-[0.18em] text-[#ef4444] mb-1">
            NO SIGNAL · BĂNG GHI HÌNH BỊ CẮT NGANG
          </div>
          <h2
            id="gameover-heading"
            className="font-display text-4xl tracking-wider text-[#f5ecea] mb-3"
          >
            CON ĐƯỜNG ĐÃ GIỮ BẠN LẠI
          </h2>

          <p className="text-sm leading-relaxed text-[#d6bdb8] mb-6">
            {hud.defeatReason || 'Băng từ VHS kết thúc đột ngột giữa màn sương đặc quánh.'}
          </p>

          <div className="grid grid-cols-3 gap-3 mb-7 py-3.5 border-y border-[#dc2626]/25 font-mono-hud">
            <div>
              <div className="text-[11px] text-[#a68682]">DẶM ĐẠT ĐƯỢC</div>
              <div className="text-xl font-bold text-[#f5ecea]">
                {hud.currentMile}/11
              </div>
            </div>
            <div>
              <div className="text-[11px] text-[#a68682]">QUÃNG ĐƯỜNG</div>
              <div className="text-xl font-bold text-[#f5ecea]">
                {hud.milesDecimal.toFixed(2)} MI
              </div>
            </div>
            <div>
              <div className="text-[11px] text-[#a68682]">THỜI GIAN</div>
              <div className="text-xl font-bold text-[#f5ecea]">
                {formatDuration(hud.elapsedTime)}
              </div>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row gap-3">
            <button
              type="button"
              data-start="true"
              onClick={onRestart}
              className="flex-1 py-3 bg-[#b91c1c] hover:bg-[#dc2626] text-[#f8f6f0] font-display text-base tracking-[0.14em] uppercase transition-colors cursor-pointer"
            >
              Thử Lại Hành Trình
            </button>
            <button
              type="button"
              onClick={onReturnTitle}
              className="px-5 py-3 bg-[#181214] hover:bg-[#241b1e] border border-[#e5e2d9]/20 text-[#d8d4c8] text-sm font-mono-hud transition-colors cursor-pointer"
            >
              Màn Hình Chính
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (hud.phase === 'victory') {
    return (
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="victory-heading"
        className="fixed inset-0 z-30 flex items-center justify-center bg-[#06080b]/86 p-6"
      >
        <div className="w-full max-w-lg bg-[#0d1015] border border-[#d6b26f]/45 p-7">
          <div className="font-vhs text-xl tracking-[0.18em] text-[#e5c485] mb-1">
            END OF TAPE · 11.00 MILES CLEARED
          </div>
          <h2
            id="victory-heading"
            className="font-display text-4xl tracking-wider text-[#f7f4ec] mb-3"
          >
            BẠN ĐÃ VƯỢT QUA 11 DẶM ĐƯỜNG
          </h2>

          <p className="text-sm leading-relaxed text-[#cfc9bb] mb-4">
            Khi bạn mở mắt ra, Ánh Sáng Đỏ đã biến mất. Chiếc xe dừng lại bên lề một con đường quê
            yên ắng lúc bình minh, còn tờ giấy trên táp-lô đã hóa thành tro bụi.
          </p>

          <div className="mb-6 p-3.5 bg-[#141820] border border-[#d6b26f]/28">
            <div className="text-[11px] font-mono-hud text-[#b89f6e] mb-1">
              ĐIỀU ƯỚC ĐƯỢC CHẤP THUẬN
            </div>
            <div className="text-base font-medium text-[#f5f1e6]">
              “{hud.wishText}”
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3 mb-7 py-3.5 border-y border-[#e5e2d9]/14 font-mono-hud">
            <div>
              <div className="text-[11px] text-[#948f82]">THỜI GIAN</div>
              <div className="text-xl font-bold text-[#f5f1e6]">
                {formatDuration(hud.elapsedTime)}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-[#948f82]">TÂM TRÍ CÒN</div>
              <div className="text-xl font-bold text-[#f5f1e6]">{hud.sanity}%</div>
            </div>
            <div>
              <div className="text-[11px] text-[#948f82]">THÂN XE</div>
              <div className="text-xl font-bold text-[#f5f1e6]">{hud.hull}/3</div>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row gap-3">
            <button
              type="button"
              data-start="true"
              onClick={onRestart}
              className="flex-1 py-3 bg-[#b91c1c] hover:bg-[#dc2626] text-[#f8f6f0] font-display text-base tracking-[0.14em] uppercase transition-colors cursor-pointer"
            >
              Lái Lại 11 Dặm Đường
            </button>
            <button
              type="button"
              onClick={onReturnTitle}
              className="px-5 py-3 bg-[#15181e] hover:bg-[#1e232b] border border-[#e5e2d9]/20 text-[#d8d4c8] text-sm font-mono-hud transition-colors cursor-pointer"
            >
              Màn Hình Chính
            </button>
          </div>
        </div>
      </div>
    );
  }

  return null;
};
