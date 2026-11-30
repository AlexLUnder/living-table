import React, { useState } from 'react';
import {
  AlertTriangle,
  Check,
  Flame,
  Loader2,
  Plus,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import type {
  CoherenceAlert,
  GpuNodeStatus,
  PendingProposal,
  SacredRail,
  WhisperCard,
} from '../types';
import { useI18n } from '../i18n';

interface DmPanelProps {
  tension: number;
  gpuNodeStatus: GpuNodeStatus;
  /** True right after a live job fell back to the local model because another program is using the GPU. */
  gpuFallback?: boolean;
  sacredRails: SacredRail[];
  whispers: WhisperCard[];
  loadingWhispers: boolean;
  loadingBlindDrop: boolean;
  proposals: PendingProposal[];
  coherenceAlerts: CoherenceAlert[];
  onTensionChange: (val: number) => void;
  onAddRail: (ruleText: string) => void;
  onToggleRail: (id: number, enabled: boolean) => void;
  onDeleteRail: (id: number) => void;
  onRefreshWhispers: () => void;
  onPlayWhisper: (card: WhisperCard) => void;
  onTriggerBlindDrop: () => void;
  onResolveProposal: (id: number, action: 'accept' | 'reject', summary?: string) => void;
  onDismissAlert: (id: string) => void;
}

export const DmPanel: React.FC<DmPanelProps> = ({
  tension,
  gpuNodeStatus,
  gpuFallback = false,
  sacredRails,
  whispers,
  loadingWhispers,
  loadingBlindDrop,
  proposals,
  coherenceAlerts,
  onTensionChange,
  onAddRail,
  onToggleRail,
  onDeleteRail,
  onRefreshWhispers,
  onPlayWhisper,
  onTriggerBlindDrop,
  onResolveProposal,
  onDismissAlert,
}) => {
  const { t, tOr } = useI18n();
  const [newRail, setNewRail] = useState('');

  const handleAddRail = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newRail.trim()) return;
    onAddRail(newRail.trim());
    setNewRail('');
  };

  const gpuNodeBadge =
    gpuNodeStatus === 'llm_busy'
      ? { text: t('dmPanel.gpuNodeLlmBusy'), cls: 'text-amber-300 border-amber-500/40 bg-amber-500/10' }
      : gpuNodeStatus === 'flux_busy'
        ? { text: t('dmPanel.gpuNodeFluxBusy'), cls: 'text-purple-300 border-purple-500/40 bg-purple-500/10' }
        : gpuNodeStatus === 'queued'
          ? { text: t('dmPanel.gpuNodeQueued'), cls: 'text-sky-300 border-sky-500/40 bg-sky-500/10' }
          : gpuNodeStatus === 'external_busy'
            ? { text: t(gpuFallback ? 'dmPanel.gpuNodeExternalFallback' : 'dmPanel.gpuNodeExternalBusy'), cls: 'text-orange-300 border-orange-500/40 bg-orange-500/10' }
            : gpuNodeStatus === 'offline'
              ? { text: t('dmPanel.gpuNodeOffline'), cls: 'text-slate-400 border-slate-700 bg-slate-800/60' }
              : { text: t('dmPanel.gpuNodeReady'), cls: 'text-emerald-300 border-emerald-500/40 bg-emerald-500/10' };

  return (
    <aside className="grimoire-panel w-80 xl:w-96 shrink-0 flex flex-col border-l border-slate-800 overflow-y-auto">
      <div className="p-4 border-b border-slate-800/80 flex items-center justify-between">
        <div className="font-display flex items-center gap-2 font-bold text-sm text-amber-300">
          <Sparkles className="h-4 w-4" /> {t('dmPanel.aiDirector')}
        </div>
        <span className={`rounded-full border px-2 py-0.5 text-[10px] font-medium ${gpuNodeBadge.cls}`}>
          {gpuNodeBadge.text}
        </span>
      </div>

      <div className="p-4 space-y-5">
        {/* Tension & Blind Drop */}
        <section className="grimoire-card rounded-xl p-3.5 space-y-3">
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold text-slate-300 uppercase tracking-wider">{t('dmPanel.tensionMeter')}</span>
            <span
              className={`font-mono-num font-bold ${
                tension >= 75 ? 'text-rose-400' : tension >= 45 ? 'text-amber-400' : 'text-emerald-400'
              }`}
            >
              {tension}%
            </span>
          </div>
          <div className="h-2 w-full rounded-full bg-slate-900 border border-slate-800 overflow-hidden">
            <div
              className="h-full bg-gradient-to-r from-emerald-500 via-amber-500 to-rose-600 transition-all duration-300"
              style={{ width: `${tension}%` }}
            />
          </div>
          <input
            type="range"
            min={0}
            max={100}
            value={tension}
            onChange={(e) => onTensionChange(Number(e.target.value))}
            className="w-full accent-rose-500 cursor-pointer"
          />
          <button
            onClick={onTriggerBlindDrop}
            disabled={loadingBlindDrop}
            className="w-full flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-rose-700 to-amber-600 hover:from-rose-600 hover:to-amber-500 disabled:opacity-60 px-4 py-2.5 text-sm font-bold text-white shadow-lg shadow-rose-950/50 transition cursor-pointer"
          >
            {loadingBlindDrop ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" /> {t('dmPanel.generatingTwist')}
              </>
            ) : (
              <>
                <Flame className="h-4 w-4" /> {t('dmPanel.launchBlindDrop')}
              </>
            )}
          </button>
          <p className="text-[11px] text-slate-400 leading-snug">
            {t('dmPanel.blindDropHint')}
          </p>
        </section>

        {/* Whisper Cards */}
        <section className="space-y-2.5">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-300">
              {t('dmPanel.whisperCardsTitle')}
            </h3>
            <button
              onClick={onRefreshWhispers}
              disabled={loadingWhispers}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800/80 px-2 py-1 text-[11px] text-slate-200 hover:bg-slate-700 cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`h-3 w-3 ${loadingWhispers ? 'animate-spin' : ''}`} />
              {t('dmPanel.regenerate')}
            </button>
          </div>

          {whispers.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-800 p-3 text-center text-xs text-slate-500">
              {t('dmPanel.whispersEmpty')}
            </div>
          ) : (
            <div className="space-y-2">
              {whispers.map((w) => (
                <div
                  key={w.id}
                  className="rounded-xl border border-slate-800 bg-slate-950/75 p-3 space-y-1.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-amber-300">
                      {w.category}
                    </span>
                    <button
                      onClick={() => onPlayWhisper(w)}
                      className="inline-flex items-center gap-1 rounded bg-sky-500/15 px-2 py-0.5 text-[10px] font-semibold text-sky-300 hover:bg-sky-500/25 cursor-pointer"
                    >
                      <Zap className="h-3 w-3" /> {t('dmPanel.playWhisper')}
                    </button>
                  </div>
                  <div className="text-xs font-bold text-slate-100">{w.title}</div>
                  <p className="text-[11px] text-slate-300 leading-relaxed">{w.description}</p>
                  <p className="text-[10px] text-amber-300/85 italic">{t('dmPanel.dmNote', { note: w.dmNote })}</p>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Proposte di Stato (1-Click) */}
        <section className="space-y-2">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-300">
              {t('dmPanel.proposalsTitle', { count: proposals.length })}
            </h3>
          </div>
          {proposals.length === 0 ? (
            <p className="text-[11px] text-slate-500">
              {t('dmPanel.proposalsEmpty')}
            </p>
          ) : (
            <div className="space-y-2">
              {proposals.map((p) => (
                <div
                  key={p.id}
                  className="rounded-xl border border-emerald-500/30 bg-emerald-950/15 p-2.5 space-y-2"
                >
                  <div className="text-[10px] uppercase tracking-wider text-emerald-400 font-semibold">
                    {tOr(`dmPanel.proposalType.${p.type}`, p.type.replace('_', ' '))}
                  </div>
                  <div className="text-xs text-slate-100 font-medium">{p.title}</div>
                  <div className="flex gap-2">
                    <button
                      onClick={() =>
                        onResolveProposal(
                          p.id,
                          'accept',
                          typeof p.payload.summary === 'string' ? p.payload.summary : p.title
                        )
                      }
                      className="flex-1 flex items-center justify-center gap-1 rounded-lg bg-emerald-600/80 hover:bg-emerald-500 py-1 text-[11px] font-semibold text-white cursor-pointer"
                    >
                      <Check className="h-3 w-3" /> {t('dmPanel.confirm')}
                    </button>
                    <button
                      onClick={() => onResolveProposal(p.id, 'reject')}
                      className="flex items-center justify-center gap-1 rounded-lg bg-slate-800 hover:bg-slate-700 px-2.5 py-1 text-[11px] text-slate-300 cursor-pointer"
                    >
                      <X className="h-3 w-3" /> {t('dmPanel.discard')}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Alert Coerenza PG */}
        {coherenceAlerts.length > 0 && (
          <section className="space-y-2">
            <h3 className="text-xs font-bold uppercase tracking-wider text-amber-300 flex items-center gap-1.5">
              <AlertTriangle className="h-3.5 w-3.5" /> {t('dmPanel.coherenceWatchdog')}
            </h3>
            <div className="space-y-2">
              {coherenceAlerts.map((a) => (
                <div
                  key={a.id}
                  className="rounded-xl border border-amber-500/40 bg-amber-950/25 p-2.5 text-xs space-y-1"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-amber-200">{a.characterName}</span>
                    <button
                      onClick={() => onDismissAlert(a.id)}
                      className="text-slate-400 hover:text-slate-200 cursor-pointer"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  <div className="text-[11px] text-slate-200">{a.note}</div>
                  <div className="text-[10px] text-amber-300/90 italic">{a.suggestion}</div>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* Sacred Rails */}
        <section className="space-y-2">
          <h3 className="text-xs font-bold uppercase tracking-wider text-slate-300 flex items-center gap-1.5">
            <ShieldAlert className="h-3.5 w-3.5 text-sky-400" /> {t('dmPanel.sacredRailsTitle')}
          </h3>
          <div className="space-y-1.5">
            {sacredRails.map((r) => (
              <div
                key={r.id}
                className="flex items-start gap-2 rounded-lg border border-slate-800 bg-slate-950/70 px-2.5 py-2 text-xs"
              >
                <input
                  type="checkbox"
                  checked={r.enabled}
                  onChange={(e) => onToggleRail(r.id, e.target.checked)}
                  className="mt-0.5 accent-sky-500 cursor-pointer"
                />
                <span className={`flex-1 ${r.enabled ? 'text-slate-200' : 'text-slate-500 line-through'}`}>
                  {r.ruleText}
                </span>
                <button
                  onClick={() => onDeleteRail(r.id)}
                  className="text-slate-500 hover:text-rose-400 cursor-pointer"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>
          <form onSubmit={handleAddRail} className="flex gap-1.5">
            <input
              value={newRail}
              onChange={(e) => setNewRail(e.target.value)}
              placeholder={t('dmPanel.newRailPlaceholder')}
              className="flex-1 rounded-lg border border-slate-800 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:border-sky-500 focus:outline-none"
            />
            <button
              type="submit"
              className="rounded-lg bg-slate-800 hover:bg-slate-700 px-2.5 text-slate-200 cursor-pointer"
              title={t('dmPanel.addRailTitle')}
            >
              <Plus className="h-4 w-4" />
            </button>
          </form>
        </section>
      </div>
    </aside>
  );
};
