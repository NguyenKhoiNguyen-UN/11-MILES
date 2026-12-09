import React from 'react';
import { FastForward } from 'lucide-react';
import {
  OPENING_TOTAL_DURATION_S,
  type OpeningEvaluation,
} from '../story/openingStoryboard';

interface OpeningOverlayProps {
  mode: 'OPENING' | 'FICTIONAL_TRANSITION';
  opening: OpeningEvaluation | null;
  transitionProgress: number;
  subtitlesEnabled: boolean;
  onSkipOpening: () => void;
}

export const OpeningOverlay: React.FC<OpeningOverlayProps> = ({
  mode,
  opening,
  transitionProgress,
  subtitlesEnabled,
  onSkipOpening,
}) => {
  const letterboxAlpha = mode === 'OPENING' ? (opening?.letterboxAlpha ?? 1) : 1;
  const barHeightVh = 10.5 * letterboxAlpha;

  const titleAlpha = mode === 'OPENING' ? (opening?.titleCardAlpha ?? 0) : 0;
  const subtitle = mode === 'OPENING' ? opening?.subtitle ?? null : null;

  const transitionFade =
    mode === 'FICTIONAL_TRANSITION'
      ? Math.max(0, (transitionProgress - 0.72) / 0.28)
      : 0;

  return (
    <div className="fixed inset-0 z-20 pointer-events-none select-none overflow-hidden">
      {/* 2.35:1 Cinematic Letterbox Top & Bottom Bars (Cinematic States Only) */}
      <div
        className="absolute top-0 left-0 right-0 bg-black transition-all duration-150"
        style={{ height: `${barHeightVh}vh` }}
      />
      <div
        className="absolute bottom-0 left-0 right-0 bg-black transition-all duration-150"
        style={{ height: `${barHeightVh}vh` }}
      />

      {/* Top Controls during Opening: Timestamp + Accessible Skip Button */}
      {mode === 'OPENING' && opening && (
        <div className="absolute top-3 left-5 right-5 flex items-center justify-between z-30">
          <div className="font-mono-hud text-[11px] tracking-[0.2em] text-[#c7c0b2]/85 tabular-nums">
            OCTOBER 2013 · {String(Math.floor(opening.timeS)).padStart(3, '0')}s /{' '}
            {OPENING_TOTAL_DURATION_S}s
          </div>
          <button
            type="button"
            data-testid="skip-opening-btn"
            onClick={onSkipOpening}
            className="pointer-events-auto flex items-center gap-2 px-3.5 py-1.5 bg-[#0e1217]/90 hover:bg-[#1a222b] border border-[#6c757d]/60 hover:border-[#d9a459] text-[#ebe5d8] font-mono-hud text-[11px] tracking-[0.14em] uppercase cursor-pointer transition-colors"
          >
            <FastForward className="w-3.5 h-3.5 text-[#d9a459]" />
            BỎ QUA ĐOẠN MỞ ĐẦU [SPACE]
          </button>
        </div>
      )}

      {/* 100–108s Cinematic 11 MILES Title Reveal */}
      {titleAlpha > 0.01 && (
        <div
          className="absolute inset-0 flex flex-col items-center justify-center text-center px-6"
          style={{ opacity: titleAlpha }}
        >
          <p className="font-mono-hud text-xs md:text-sm tracking-[0.38em] text-[#d9a459] uppercase mb-2">
            STORY MODE · OCTOBER 2013
          </p>
          <h1 className="font-vhs text-7xl md:text-8xl tracking-[0.16em] text-[#f5efe2] vhs-text-shadow">
            11 MILES
          </h1>
          <div className="w-32 h-px bg-[#c98b3c]/70 mt-4" />
        </div>
      )}

      {/* Fictional Transition Sequence Copy (Driving Input Automatically Locked) */}
      {mode === 'FICTIONAL_TRANSITION' && (
        <>
          <div className="absolute top-4 left-6 font-mono-hud text-[11px] tracking-[0.22em] text-[#d9a459] uppercase">
            RỜI KHỎI THỊ TRẤN · TỰ ĐỘNG CHUYỂN CẢNH (LÁI XE ĐANG TẠM KHÓA)
          </div>
          {subtitlesEnabled && (
            <div className="absolute bottom-[13vh] left-1/2 -translate-x-1/2 max-w-2xl w-[90%] text-center px-5 py-3 bg-[#080b10]/85 border border-[#46515c]/50">
              <p className="font-mono-hud text-sm md:text-base text-[#f3ece0]">
                Ánh đèn Pinecrest khuất dần sau màn mưa. Sóng radio nhiễu nhẹ khi ranh giới rừng
                thông khép lại hai bên đường.
              </p>
              <p className="font-mono-hud text-xs text-[#b7c0c8] mt-1">
                Town lights vanish behind the autumn rain. Radio static swells as the unmarked
                timber stretch closes ahead.
              </p>
            </div>
          )}
          <div
            className="absolute inset-0 bg-[#05070a]"
            style={{ opacity: transitionFade }}
          />
        </>
      )}

      {/* Bilingual EN/VI Subtitles during Opening Cinematic */}
      {mode === 'OPENING' && subtitlesEnabled && subtitle && (
        <div className="absolute bottom-[12.5vh] left-1/2 -translate-x-1/2 max-w-2xl w-[92%] text-center px-5 py-2.5 bg-[#080b10]/85 border border-[#454f59]/50">
          {subtitle.speaker && (
            <div className="font-mono-hud text-[10px] uppercase tracking-[0.24em] text-[#d9a459] mb-0.5">
              {subtitle.speaker}
            </div>
          )}
          <p className="font-mono-hud text-sm md:text-[15px] text-[#f4eee2] leading-snug">
            {subtitle.vi}
          </p>
          <p className="font-mono-hud text-[11px] md:text-xs text-[#aeb8c2] mt-1 leading-snug">
            {subtitle.en}
          </p>
        </div>
      )}

      {/* Subtle bottom cinematic timeline bar */}
      {mode === 'OPENING' && opening && (
        <div className="absolute bottom-2 left-6 right-6 h-1 bg-white/15">
          <div
            className="h-full bg-[#d9a459]"
            style={{ width: `${Math.min(100, opening.progress * 100)}%` }}
          />
        </div>
      )}
    </div>
  );
};
