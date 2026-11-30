import React, { useCallback, useEffect, useState } from 'react';
import { Copy, Eraser, Home, KeyRound, Link2, LogOut, QrCode as QrIcon, RefreshCw, Tv } from 'lucide-react';
import { useI18n } from '../i18n';
import { QrCode } from './QrCode';

/** Invite details from the DM-only endpoint (the join code never reaches players through it). */
interface InviteInfo {
  joinCode: string;
  baseUrls: Array<{ url: string; kind: 'tailscale' | 'home' | 'other' }>;
  lan: { configured: boolean; enabled: boolean };
  tvInvite: boolean;
}

interface TableAccessPanelProps {
  campaignId: number;
  joinCode: string;
  onRegenerate: () => Promise<void>;
  /** Called after the server made a new join code by itself (closing the table to the home network). */
  onRegenerated: () => Promise<void>;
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
  onRegenerated,
  onSignEveryoneOut,
  onClearHistory,
}) => {
  const { t } = useI18n();
  const [copied, setCopied] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [invite, setInvite] = useState<InviteInfo | null>(null);
  const [inviteError, setInviteError] = useState('');
  const [tvBusy, setTvBusy] = useState(false);
  const [lanBusy, setLanBusy] = useState(false);

  const currentOrigin = typeof window !== 'undefined' ? window.location.origin : '';
  const [base, setBase] = useState(currentOrigin);

  const loadInvite = useCallback(async () => {
    try {
      const res = await fetch(`/api/campaigns/${campaignId}/invite`);
      if (!res.ok) throw new Error(String(res.status));
      setInvite((await res.json()) as InviteInfo);
      setInviteError('');
    } catch {
      setInviteError(t('app.inviteError'));
    }
  }, [campaignId, t]);

  useEffect(() => {
    void loadInvite();
  }, [loadInvite, joinCode]);

  // Addresses the DM can pick for the QR codes: the one in use, plus INVITE_BASE_URLS from the server.
  const baseOptions = [
    { url: currentOrigin, label: t('app.inviteBaseCurrent') },
    ...(invite?.baseUrls ?? [])
      .filter((b) => b.url !== currentOrigin)
      .map((b) => ({
        url: b.url,
        label:
          b.kind === 'tailscale'
            ? t('app.inviteBaseTailscale')
            : b.kind === 'home'
              ? t('app.inviteBaseHome')
              : new URL(b.url).hostname,
      })),
  ];
  const origin = baseOptions.some((o) => o.url === base) ? base : currentOrigin;
  const playerLink = `${origin}/?campaign=${campaignId}&code=${encodeURIComponent(joinCode)}`;
  const tvLink = `${origin}/?view=tv&campaign=${campaignId}&code=${encodeURIComponent(joinCode)}`;

  const setTvQr = async (show: boolean) => {
    setTvBusy(true);
    try {
      const res = await fetch(`/api/campaigns/${campaignId}/tv/invite-qr`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(show ? { show: true, baseUrl: origin } : { show: false }),
      });
      if (res.ok) {
        const out = (await res.json()) as { tvInvite: boolean };
        setInvite((prev) => (prev ? { ...prev, tvInvite: out.tvInvite } : prev));
      }
    } finally {
      setTvBusy(false);
    }
  };

  const setLanJoin = async (enabled: boolean) => {
    // Turning it off: offer, in one click (OK is the default), a new join code plus signing everyone out,
    // so a code picked up while the table was open at home stops working.
    const resetAccess = !enabled && window.confirm(t('app.lanJoinOffResetConfirm'));
    setLanBusy(true);
    try {
      const res = await fetch(`/api/campaigns/${campaignId}/lan-join`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(resetAccess ? { enabled, resetAccess: true } : { enabled }),
      });
      if (res.ok) {
        setInvite((prev) => (prev ? { ...prev, lan: { ...prev.lan, enabled } } : prev));
        // New join code: the DM snapshot reloads on state:invalidate; refresh the invite details too.
        if (resetAccess) await onRegenerated();
      }
    } finally {
      setLanBusy(false);
    }
  };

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
    <div className="w-80 max-w-[calc(100vw-1.5rem)] max-h-[80vh] overflow-y-auto rounded-xl border border-slate-700 bg-slate-950/95 p-3 text-xs shadow-2xl space-y-2.5">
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
      <div className="border-t border-slate-800 pt-2.5 space-y-2">
        {baseOptions.length > 1 && (
          <label className="flex items-center justify-between gap-2 text-[11px] text-slate-300">
            <span className="uppercase tracking-wider text-slate-400">{t('app.inviteAddress')}</span>
            <select
              value={origin}
              onChange={(e) => setBase(e.target.value)}
              className="min-w-0 flex-1 rounded-md border border-slate-700 bg-slate-900 px-1.5 py-1 text-[11px] text-slate-100"
            >
              {baseOptions.map((o) => (
                <option key={o.url} value={o.url} title={o.url}>
                  {o.label}
                </option>
              ))}
            </select>
          </label>
        )}
        <div className="grid grid-cols-2 gap-2">
          <figure className="space-y-1 text-center">
            <QrCode
              value={playerLink}
              label={t('app.qrPlayer')}
              tooLongText={t('app.qrTooLong')}
              className="mx-auto w-full max-w-[9rem] rounded-md"
            />
            <figcaption className="text-[10px] text-slate-400">{t('app.qrPlayer')}</figcaption>
          </figure>
          <figure className="space-y-1 text-center">
            <QrCode
              value={tvLink}
              label={t('app.qrTv')}
              tooLongText={t('app.qrTooLong')}
              className="mx-auto w-full max-w-[9rem] rounded-md"
            />
            <figcaption className="text-[10px] text-slate-400">{t('app.qrTv')}</figcaption>
          </figure>
        </div>
        <div className="truncate text-[10px] text-slate-500" title={origin}>
          {origin}
        </div>
        <button
          type="button"
          disabled={tvBusy || !invite}
          className={buttonClass + ' disabled:opacity-50'}
          onClick={() => void setTvQr(!invite?.tvInvite)}
        >
          <QrIcon className="h-3.5 w-3.5" /> {invite?.tvInvite ? t('app.hideQrOnTv') : t('app.showQrOnTv')}
        </button>
        {inviteError && <p className="text-[11px] text-rose-300">{inviteError}</p>}
      </div>
      <div className="border-t border-slate-800 pt-2.5 space-y-1.5">
        <div className="flex items-center gap-1.5 text-[11px] uppercase tracking-wider text-slate-400">
          <Home className="h-3.5 w-3.5" /> {t('app.lanJoinTitle')}
        </div>
        {invite && !invite.lan.configured ? (
          <p className="text-[11px] leading-relaxed text-slate-400">{t('app.lanJoinNotConfigured')}</p>
        ) : (
          <>
            <label className="flex items-start gap-2 text-[11px] text-slate-200 cursor-pointer">
              <input
                type="checkbox"
                className="mt-0.5"
                checked={Boolean(invite?.lan.enabled)}
                disabled={lanBusy || !invite}
                onChange={(e) => void setLanJoin(e.target.checked)}
              />
              <span>{t('app.lanJoinToggle')}</span>
            </label>
            <p className="rounded-md border border-amber-500/40 bg-amber-950/30 p-2 text-[11px] leading-relaxed text-amber-200">
              {t('app.lanJoinWarning')}
            </p>
            <p className="text-[11px] leading-relaxed text-slate-400">{t('app.lanJoinGuestHint')}</p>
            {invite?.lan.enabled && (
              <p className="text-[11px] leading-relaxed text-slate-400">{t('app.lanJoinTvNote')}</p>
            )}
          </>
        )}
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
