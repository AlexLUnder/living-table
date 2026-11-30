import React from 'react';
import { BookMarked, Check, Loader2, Play, Sparkles, Volume2, X } from 'lucide-react';
import type { Role, SessionRecap } from '../types';
import { translate, useI18n, type Lang } from '../i18n';

interface SessionRecapModalProps {
  /** Campaign language for text sent as game content (TTS speaker name). */
  campaignLang?: Lang;
  mode: 'studio' | 'cinema';
  role: Role;
  currentSessionNumber: number;
  recaps: SessionRecap[];
  activeRecap: SessionRecap | null;
  generating: boolean;
  onClose: () => void;
  onGenerateRecap: () => Promise<void>;
  onPresentRecap: (recap: SessionRecap) => void;
  onSpeakText: (text: string, speakerName: string) => void;
  onAdvanceSession: () => void;
  onApplyThreadUpdate: (title: string, detail: string) => void;
}

export const SessionRecapModal: React.FC<SessionRecapModalProps> = ({
  mode,
  role,
  currentSessionNumber,
  recaps,
  activeRecap,
  generating,
  onClose,
  onGenerateRecap,
  onPresentRecap,
  onSpeakText,
  onAdvanceSession,
  onApplyThreadUpdate,
  campaignLang = 'it',
}) => {
  const { t } = useI18n();
  const displayRecap = activeRecap ?? recaps[0] ?? null;

  return (
    <div className="sheet-overlay fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-md p-4">
      <div className="sheet-panel grimoire-panel w-full max-w-3xl max-h-[88dvh] flex flex-col rounded-2xl border border-amber-500/35 shadow-2xl overflow-hidden animate-fade-slide">
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-4">
          <div className="flex items-center gap-2.5">
            <BookMarked className="h-5 w-5 text-amber-400" />
            <div>
              <h2 className="font-display text-base font-bold text-amber-200">
                {mode === 'cinema'
                  ? t('recap.previouslyOn')
                  : t('recap.closeSessionTitle', { n: currentSessionNumber })}
              </h2>
              <p className="text-[11px] text-slate-400">
                {mode === 'cinema'
                  ? t('recap.cinemaSubtitle')
                  : t('recap.studioSubtitle')}
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-white cursor-pointer pointer-coarse:min-h-11 pointer-coarse:min-w-11 pointer-coarse:flex pointer-coarse:items-center pointer-coarse:justify-center max-sm:min-h-11 max-sm:min-w-11 max-sm:flex max-sm:items-center max-sm:justify-center" aria-label={t('common.close')}
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-6 space-y-5">
          {role === 'dm' && mode === 'studio' && (
            <div className="flex flex-wrap items-center gap-2.5">
              <button
                onClick={() => void onGenerateRecap()}
                disabled={generating}
                className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-amber-600 to-amber-500 hover:from-amber-500 hover:to-amber-400 px-4 py-2 text-xs font-bold text-slate-950 cursor-pointer disabled:opacity-50"
              >
                {generating ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
                {t('recap.generate', { n: currentSessionNumber })}
              </button>
              <button
                onClick={onAdvanceSession}
                className="rounded-xl border border-slate-700 bg-slate-950 hover:border-sky-500/50 px-3.5 py-2 text-xs font-semibold text-slate-200 cursor-pointer"
              >
                {t('recap.advance', { n: currentSessionNumber + 1 })}
              </button>
            </div>
          )}

          {displayRecap ? (
            <div className="grimoire-card rounded-2xl p-6 space-y-4 border border-amber-500/25">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="text-[10px] uppercase tracking-widest text-amber-400 font-semibold">
                    {t('recap.session', { n: displayRecap.sessionNumber })}
                  </span>
                  <h3 className="font-display text-xl font-bold text-slate-50 mt-0.5">
                    {displayRecap.title}
                  </h3>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => onSpeakText(displayRecap.narrativeRecap, translate(campaignLang, 'recap.chronicler'))}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-amber-500/40 bg-amber-500/15 hover:bg-amber-500/25 px-3 py-1.5 text-xs font-semibold text-amber-200 cursor-pointer"
                  >
                    <Volume2 className="h-3.5 w-3.5" /> {t('recap.readAloud')}
                  </button>
                  {role === 'dm' && mode === 'studio' && (
                    <button
                      onClick={() => onPresentRecap(displayRecap)}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-sky-600 hover:bg-sky-500 px-3 py-1.5 text-xs font-semibold text-white cursor-pointer"
                    >
                      <Play className="h-3.5 w-3.5" /> {t('recap.present')}
                    </button>
                  )}
                </div>
              </div>

              <p className="text-sm text-slate-200 leading-relaxed whitespace-pre-line">
                {displayRecap.narrativeRecap}
              </p>

              {displayRecap.keyDecisions.length > 0 && (
                <div className="pt-3 border-t border-slate-800/80 space-y-1.5">
                  <h4 className="text-xs font-bold uppercase tracking-wider text-slate-400">
                    {t('recap.keyDecisions')}
                  </h4>
                  <ul className="space-y-1 text-xs text-slate-300">
                    {displayRecap.keyDecisions.map((k, i) => (
                      <li key={i} className="flex gap-2">
                        <span className="text-amber-400">✦</span>
                        <span>{k}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {role === 'dm' && displayRecap.threadUpdates.length > 0 && (
                <div className="pt-3 border-t border-slate-800/80 space-y-2">
                  <h4 className="text-xs font-bold uppercase tracking-wider text-slate-400">
                    {t('recap.threadUpdates')}
                  </h4>
                  {displayRecap.threadUpdates.map((tu, i) => (
                    <div
                      key={i}
                      className="flex items-center justify-between gap-3 rounded-xl border border-slate-800 bg-slate-950/75 p-2.5 text-xs"
                    >
                      <div>
                        <div className="font-semibold text-amber-200">{tu.title}</div>
                        <div className="text-[11px] text-slate-400">{tu.detail}</div>
                      </div>
                      <button
                        onClick={() => onApplyThreadUpdate(tu.title, tu.detail)}
                        className="shrink-0 inline-flex items-center gap-1 rounded-lg bg-emerald-600/80 hover:bg-emerald-500 px-2.5 py-1 text-[11px] font-semibold text-white cursor-pointer"
                      >
                        <Check className="h-3 w-3" /> {t('recap.saveThread')}
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <div className="rounded-xl border border-dashed border-slate-800 p-8 text-center text-xs text-slate-400">
              {role === 'dm'
                ? t('recap.emptyDm')
                : t('recap.emptyPlayer')}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
