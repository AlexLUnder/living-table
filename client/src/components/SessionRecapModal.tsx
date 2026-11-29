import React from 'react';
import { BookMarked, Check, Loader2, Play, Sparkles, Volume2, X } from 'lucide-react';
import type { Role, SessionRecap } from '../types';

interface SessionRecapModalProps {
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
}) => {
  const displayRecap = activeRecap ?? recaps[0] ?? null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-md p-4">
      <div className="grimoire-panel w-full max-w-3xl max-h-[88vh] flex flex-col rounded-2xl border border-amber-500/35 shadow-2xl overflow-hidden animate-fade-slide">
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-4">
          <div className="flex items-center gap-2.5">
            <BookMarked className="h-5 w-5 text-amber-400" />
            <div>
              <h2 className="font-display text-base font-bold text-amber-200">
                {mode === 'cinema'
                  ? 'Nelle puntate precedenti…'
                  : `Chiusura Sessione ${currentSessionNumber} & Cronache`}
              </h2>
              <p className="text-[11px] text-slate-400">
                {mode === 'cinema'
                  ? 'Riassunto narrativo della campagna'
                  : 'Genera il recap con Qwen 27B, proiettalo o leggilo ad alta voce al tavolo.'}
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-white cursor-pointer"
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
                Genera Recap Sessione {currentSessionNumber}
              </button>
              <button
                onClick={onAdvanceSession}
                className="rounded-xl border border-slate-700 bg-slate-950 hover:border-sky-500/50 px-3.5 py-2 text-xs font-semibold text-slate-200 cursor-pointer"
              >
                Passa a Sessione {currentSessionNumber + 1} →
              </button>
            </div>
          )}

          {displayRecap ? (
            <div className="grimoire-card rounded-2xl p-6 space-y-4 border border-amber-500/25">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="text-[10px] uppercase tracking-widest text-amber-400 font-semibold">
                    Sessione {displayRecap.sessionNumber}
                  </span>
                  <h3 className="font-display text-xl font-bold text-slate-50 mt-0.5">
                    {displayRecap.title}
                  </h3>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => onSpeakText(displayRecap.narrativeRecap, 'Cronista')}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-amber-500/40 bg-amber-500/15 hover:bg-amber-500/25 px-3 py-1.5 text-xs font-semibold text-amber-200 cursor-pointer"
                  >
                    <Volume2 className="h-3.5 w-3.5" /> Leggi (TTS)
                  </button>
                  {role === 'dm' && mode === 'studio' && (
                    <button
                      onClick={() => onPresentRecap(displayRecap)}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-sky-600 hover:bg-sky-500 px-3 py-1.5 text-xs font-semibold text-white cursor-pointer"
                    >
                      <Play className="h-3.5 w-3.5" /> Proietta al Tavolo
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
                    Eventi &amp; Decisioni Chiave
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
                    Aggiornamenti Fili Proposti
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
                        <Check className="h-3 w-3" /> Salva Filo
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <div className="rounded-xl border border-dashed border-slate-800 p-8 text-center text-xs text-slate-400">
              {role === 'dm'
                ? 'Nessun recap ancora generato. Premi "Genera Recap" per riassumere la sessione corrente.'
                : 'Nessun recap disponibile per questa sessione. Il Dungeon Master potrà generarlo e proiettarlo qui.'}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
