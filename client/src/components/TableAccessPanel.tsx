import React, { useState } from 'react';
import { Copy, Eraser, KeyRound, Link2, LogOut, RefreshCw, Tv } from 'lucide-react';
import { useI18n } from '../i18n';

interface TableAccessPanelProps {
  campaignId: number;
  joinCode: string;
  onRegenerate: () => Promise<void>;
  /** Signs out every player and TV session of this campaign (they must enter the code again). */
  onSignEveryoneOut: () => Promise<void>;
  /** Deletes this campaign's chat messages and voice transcripts. */
  onClearHistory: () => Promise<void>;
}

/** DM-only panel: campaign join code, invite links for players and the TV, code regeneration and sign-out of everyone. */
export const TableAccessPanel: React.FC<TableAccessPanelProps> = ({
  campaignId,
  joinCode,
  onRegenerate,
  onSignEveryoneOut,
  onClearHistory,
}) => {
  const { t } = useI18n();
  const [copied, setCopied] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [clearing, setClearing] = useState(false);

  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const playerLink = `${origin}/?campaign=${campaignId}&code=${encodeURIComponent(joinCode)}`;
  const tvLink = `${origin}/?view=tv&campaign=${campaignId}&code=${encodeURIComponent(joinCode)}`;

  const copy = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      // Clipboard API unavailable (plain http on a LAN address): fall back to a prompt the DM can copy from.
      window.prompt(t('app.copyCode'), text);
    }
    setCopied(key);
    window.setTimeout(() => setCopied((k) => (k === key ? null : k)), 1600);
  };

  const buttonClass =
    'inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 hover:border-amber-400/60 px-2.5 py-1.5 text-[11px] font-semibold text-slate-200 cursor-pointer';

  return (
    <div className="w-80 rounded-xl border border-slate-700 bg-slate-950/95 p-3 text-xs shadow-2xl space-y-2.5">
      <div className="flex items-center gap-1.5 font-semibold text-amber-200">
        <KeyRound className="h-3.5 w-3.5" /> {t('app.tableAccess')}
      </div>
      <div>
        <div className="text-[11px] uppercase tracking-wider text-slate-400">{t('app.joinCodeLabel')}</div>
        <div className="mt-1 font-mono text-2xl font-bold tracking-[0.3em] text-slate-50">{joinCode}</div>
      </div>
      <p className="text-[11px] leading-relaxed text-slate-400">{t('app.joinCodeHint')}</p>
      <div className="flex flex-wrap gap-1.5">
        <button type="button" className={buttonClass} onClick={() => void copy('code', joinCode)}>
          <Copy className="h-3.5 w-3.5" /> {copied === 'code' ? t('app.copied') : t('app.copyCode')}
        </button>
        <button type="button" className={buttonClass} onClick={() => void copy('player', playerLink)}>
          <Link2 className="h-3.5 w-3.5" /> {copied === 'player' ? t('app.copied') : t('app.copyPlayerLink')}
        </button>
        <button type="button" className={buttonClass} onClick={() => void copy('tv', tvLink)}>
          <Tv className="h-3.5 w-3.5" /> {copied === 'tv' ? t('app.copied') : t('app.copyTvLink')}
        </button>
        <button
          type="button"
          disabled={busy}
          className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/40 bg-rose-950/30 hover:bg-rose-900/40 px-2.5 py-1.5 text-[11px] font-semibold text-rose-200 cursor-pointer disabled:opacity-50"
          onClick={async () => {
            if (!window.confirm(t('app.regenerateConfirm'))) return;
            setBusy(true);
            try {
              await onRegenerate();
            } finally {
              setBusy(false);
            }
          }}
        >
          <RefreshCw className={`h-3.5 w-3.5 ${busy ? 'animate-spin' : ''}`} /> {t('app.regenerateCode')}
        </button>
        <button
          type="button"
          disabled={signingOut}
          className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/40 bg-rose-950/30 hover:bg-rose-900/40 px-2.5 py-1.5 text-[11px] font-semibold text-rose-200 cursor-pointer disabled:opacity-50"
          onClick={async () => {
            if (!window.confirm(t('app.signEveryoneOutConfirm'))) return;
            setSigningOut(true);
            try {
              await onSignEveryoneOut();
            } finally {
              setSigningOut(false);
            }
          }}
        >
          <LogOut className="h-3.5 w-3.5" /> {t('app.signEveryoneOut')}
        </button>
      </div>
      <div className="border-t border-slate-800 pt-2.5 space-y-1.5">
        <div className="text-[11px] uppercase tracking-wider text-slate-400">{t('app.privacy')}</div>
        <p className="text-[11px] leading-relaxed text-slate-400">{t('app.clearHistoryHint')}</p>
        <button
          type="button"
          disabled={clearing}
          className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/40 bg-rose-950/30 hover:bg-rose-900/40 px-2.5 py-1.5 text-[11px] font-semibold text-rose-200 cursor-pointer disabled:opacity-50"
          onClick={async () => {
            if (!window.confirm(t('app.clearHistoryConfirm'))) return;
            setClearing(true);
            try {
              await onClearHistory();
            } finally {
              setClearing(false);
            }
          }}
        >
          <Eraser className="h-3.5 w-3.5" /> {t('app.clearHistory')}
        </button>
      </div>
    </div>
  );
};
