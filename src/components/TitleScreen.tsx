import React, { useState } from 'react';
import { BookOpen, Keyboard, Play, RotateCcw, Settings, ShieldAlert, Volume2, VolumeX } from 'lucide-react';
import { getUiCopy, type AppLanguage } from '../core/localization';
import { DANIEL_PROFILE } from '../story/phase02Data';

interface TitleScreenProps {
  language: AppLanguage;
  hasCheckpoint: boolean;
  onStartStory: () => void;
  onContinueStory: () => void;
  onOpenSettings: () => void;
  onOpenControls: () => void;
  onOpenCredits: () => void;
  onChangeLanguage: (lang: AppLanguage) => void;
  muted: boolean;
  onToggleMute: () => void;
}

export const TitleScreen: React.FC<TitleScreenProps> = ({
  language,
  hasCheckpoint,
  onStartStory,
  onContinueStory,
  onOpenSettings,
  onOpenControls,
  onOpenCredits,
  onChangeLanguage,
  muted,
  onToggleMute,
}) => {
  const copy = getUiCopy(language);
  const [noticeExpanded, setNoticeExpanded] = useState(false);

  return (
    <div className="fixed inset-0 z-20 flex flex-col justify-between p-5 sm:p-6 md:p-10 pointer-events-none select-none overflow-y-auto">
      {/* Top Bar: October 2013 Story Mode Marker, Language Toggle & Audio Controls */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="font-mono-hud text-[11px] sm:text-xs tracking-[0.22em] text-[#d6cec0]/90 bg-[#0a0e13]/82 border border-[#4a525a]/50 px-3 py-1.5">
          {copy.menu.subtitle} · {DANIEL_PROFILE.dateLabel.toUpperCase()}
        </div>

        <div className="flex flex-wrap items-center gap-2 pointer-events-auto">
          <div
            className="flex items-center border border-[#5e666e]/50 bg-[#0a0e13]/85 font-mono-hud text-xs"
            role="group"
            aria-label={copy.menu.languageLabel}
          >
            <button
              type="button"
              onClick={() => onChangeLanguage('vi')}
              className={`px-2.5 py-1.5 cursor-pointer transition-colors focus:outline-none focus:ring-2 focus:ring-amber-400 ${
                language === 'vi'
                  ? 'bg-[#c98b3c] text-[#0c0f13] font-bold'
                  : 'text-[#c8c0b3] hover:text-white'
              }`}
            >
              VI
            </button>
            <button
              type="button"
              onClick={() => onChangeLanguage('en')}
              className={`px-2.5 py-1.5 cursor-pointer transition-colors focus:outline-none focus:ring-2 focus:ring-amber-400 ${
                language === 'en'
                  ? 'bg-[#c98b3c] text-[#0c0f13] font-bold'
                  : 'text-[#c8c0b3] hover:text-white'
              }`}
            >
              EN
            </button>
          </div>

          <button
            type="button"
            onClick={onToggleMute}
            className="flex items-center gap-2 px-3 py-1.5 bg-[#0a0e13]/85 border border-[#5e666e]/50 text-[#d7d0c4] hover:border-[#d49a45] hover:text-[#f4ebd9] font-mono-hud text-xs tracking-wider cursor-pointer transition-colors focus:outline-none focus:ring-2 focus:ring-amber-400"
            aria-label={muted ? copy.menu.soundMuted : copy.menu.soundOn}
          >
            {muted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
            {muted ? copy.menu.soundMuted : copy.menu.soundOn}
          </button>
        </div>
      </div>

      {/* Bottom Composition: Story Mode Menu (Left) + Content Notice (Right) */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-5 mt-auto pt-6">
        <div className="w-full max-w-xl pointer-events-auto bg-[#090d12]/86 border-l-2 border-[#c98b3c] px-5 sm:px-6 py-5 shadow-2xl">
          <p className="font-mono-hud text-[11px] uppercase tracking-[0.26em] text-[#c99754]">
            FLUX STUDIO · PINECREST COUNTY · OCT 2013
          </p>
          <h1 className="font-vhs text-5xl sm:text-6xl md:text-7xl leading-none tracking-[0.08em] text-[#f0e9dc] mt-1 vhs-text-shadow">
            11 MILES
          </h1>
          <p className="font-mono-hud text-xs sm:text-[13px] leading-relaxed text-[#cfc7b8] mt-3">
            {language === 'en' ? (
              <>
                Daniel Miller — 32, four months unemployed after the local plant closed.{' '}
                <span className="text-[#e07a5f] font-semibold">$28,450</span> in debt,{' '}
                <span className="text-[#e5c07b] font-semibold">$47.50</span> in his wallet, and an
                aging Volvo 240 facing a rain-soaked October forest road.
              </>
            ) : (
              <>
                Daniel Miller — 32 tuổi, bốn tháng thất nghiệp sau khi nhà máy đóng cửa. Khoản nợ{' '}
                <span className="text-[#e07a5f] font-semibold">$28,450</span>, trong ví còn{' '}
                <span className="text-[#e5c07b] font-semibold">$47.50</span>, và chiếc Volvo 240 cũ
                trước đêm mưa tháng Mười.
              </>
            )}
          </p>

          {/* Primary Actions */}
          <div className="flex flex-wrap items-center gap-2.5 mt-5">
            <button
              type="button"
              data-start="true"
              onClick={onStartStory}
              className="flex items-center gap-2 px-6 py-3 bg-[#9c2824] hover:bg-[#b5322d] active:bg-[#7d1f1c] border border-[#df6d66]/65 text-[#f7f2e8] font-vhs text-2xl tracking-[0.14em] cursor-pointer transition-colors focus:outline-none focus:ring-2 focus:ring-amber-400"
            >
              <Play className="w-4 h-4 fill-current" />
              {copy.menu.startStory}
            </button>

            {hasCheckpoint && (
              <button
                type="button"
                data-testid="menu-continue-btn"
                onClick={onContinueStory}
                className="flex items-center gap-2 px-4 py-3 bg-[#17352b] hover:bg-[#1f493b] border border-[#4f9c7f]/70 text-[#e6f5ee] font-mono-hud text-xs font-bold tracking-[0.14em] uppercase cursor-pointer transition-colors focus:outline-none focus:ring-2 focus:ring-amber-400"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                {copy.menu.continueStory}
              </button>
            )}
          </div>

          {/* Secondary Menu Row */}
          <div className="flex flex-wrap items-center gap-2 mt-3">
            <button
              type="button"
              onClick={onOpenSettings}
              className="flex items-center gap-1.5 px-3.5 py-2 bg-[#121820] hover:bg-[#1a222d] border border-[#525d69]/60 text-[#d8d1c4] font-mono-hud text-xs tracking-[0.12em] uppercase cursor-pointer transition-colors focus:outline-none focus:ring-2 focus:ring-amber-400"
            >
              <Settings className="w-3.5 h-3.5" />
              {copy.menu.settings}
            </button>
            <button
              type="button"
              onClick={onOpenControls}
              className="flex items-center gap-1.5 px-3.5 py-2 bg-[#121820] hover:bg-[#1a222d] border border-[#525d69]/60 text-[#d8d1c4] font-mono-hud text-xs tracking-[0.12em] uppercase cursor-pointer transition-colors focus:outline-none focus:ring-2 focus:ring-amber-400"
            >
              <Keyboard className="w-3.5 h-3.5" />
              {copy.menu.controls}
            </button>
            <button
              type="button"
              onClick={onOpenCredits}
              className="flex items-center gap-1.5 px-3.5 py-2 bg-[#121820] hover:bg-[#1a222d] border border-[#525d69]/60 text-[#d8d1c4] font-mono-hud text-xs tracking-[0.12em] uppercase cursor-pointer transition-colors focus:outline-none focus:ring-2 focus:ring-amber-400"
            >
              <BookOpen className="w-3.5 h-3.5" />
              {copy.menu.credits}
            </button>
          </div>
        </div>

        {/* Concise Content Notice & Story Tagline (Right) */}
        <div className="w-full max-w-sm pointer-events-auto bg-[#090d12]/84 border border-[#424b54]/60 px-4 py-3 font-mono-hud text-[11px] text-[#c2bbb0] space-y-2">
          <button
            type="button"
            onClick={() => setNoticeExpanded((prev) => !prev)}
            className="flex w-full items-center justify-between text-left text-[#d9a459] uppercase tracking-[0.18em] cursor-pointer focus:outline-none focus:ring-2 focus:ring-amber-400"
            aria-expanded={noticeExpanded}
          >
            <span className="flex items-center gap-1.5">
              <ShieldAlert className="w-3.5 h-3.5" />
              {copy.menu.contentNoticeTitle}
            </span>
            <span className="text-[10px] text-[#9b9488]">{noticeExpanded ? '−' : '+'}</span>
          </button>
          <p className={`leading-relaxed text-[#bdb6a8] ${noticeExpanded ? '' : 'line-clamp-3'}`}>
            {copy.menu.contentNoticeBody}
          </p>
          <div className="border-t border-[#2a313a] pt-2 text-[10px] text-[#8f8a7d] tracking-wider">
            {copy.menu.storyTagline}
          </div>
        </div>
      </div>
    </div>
  );
};
