import React, { useEffect, useMemo, useState } from 'react';
import {
  BookOpen,
  ChevronDown,
  ChevronRight,
  Dices,
  Eye,
  EyeOff,
  Flag,
  Grid,
  Loader2,
  Lock,
  LogOut,
  MessageSquare,
  Monitor,
  Music,
  QrCode as QrIcon,
  Radio,
  Save,
  Send,
  Sparkles,
  Swords,
  Tv,
  Users,
  Volume2,
  Wand2,
} from 'lucide-react';
import { soundEngine } from '../audio/soundEngine';
import { useI18n, type TKey } from '../i18n';
import type {
  AudioAmbience,
  AudioMode,
  AudioMusic,
  CampaignSnapshot,
  ChatMessage,
  Location,
  Npc,
  PresenceMember,
  StageMode,
  WhisperCard,
} from '../types';
import { AMBIENCES, MUSICS } from './WorldSidebar';

type RemoteTab = 'combat' | 'dice' | 'whispers' | 'table' | 'scene';

// Stored values (sent to the server): keep in Italian, like the booth's combat ribbon.
const CONDITIONS = ['Prono', 'Avvelenato', 'Concentrazione', 'Stordito', 'Accecato', 'Spaventato'];

interface DmRemoteProps {
  snapshot: CampaignSnapshot;
  campaignId: number;
  liveLocation: Location | null;
  presence: PresenceMember[];
  tvConnected: boolean;
  whispers: WhisperCard[];
  loadingWhispers: boolean;
  loadingBlindDrop: boolean;
  onSendChat: (content: string) => void;
  onAudioOverride: (patch: { mode?: AudioMode; music?: AudioMusic; ambience?: AudioAmbience }) => void;
  onPublishLive: (locationId: number | null, stageMode: StageMode) => Promise<void>;
  onRefreshWhispers: () => Promise<void>;
  onPlayWhisper: (card: WhisperCard) => void;
  onTriggerBlindDrop: () => Promise<void>;
  onSpeakNpc: (npc: Npc, text: string) => void;
  onSaveDmNotes: (notes: string) => Promise<void>;
  onOpenBooth: () => void;
  onLeave: () => void;
}

const card = 'rounded-2xl border border-slate-800 bg-slate-950/80 p-3 space-y-3';
const heading = 'text-[11px] font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1.5';
const touchBtn =
  'min-h-11 inline-flex items-center justify-center gap-1.5 rounded-xl border px-3 text-sm font-semibold active:scale-[0.98] transition disabled:opacity-50';

/** Lowercased, space-free word of `name` that the server's `/w` lookup resolves to this character. */
function whisperToken(name: string, id: number, all: Array<{ id: number; name: string }>): string {
  const words = name.toLowerCase().split(/\s+/).filter(Boolean);
  for (const w of words) {
    const first = all.find((c) => c.name.toLowerCase().includes(w));
    if (first?.id === id) return w;
  }
  return words[0] ?? name;
}

/**
 * DM remote: the phone companion to the DM booth. Every action goes through the same
 * REST routes and socket events as the booth, under the DM session.
 */
export const DmRemote: React.FC<DmRemoteProps> = ({
  snapshot,
  campaignId,
  liveLocation,
  presence,
  tvConnected,
  whispers,
  loadingWhispers,
  loadingBlindDrop,
  onSendChat,
  onAudioOverride,
  onPublishLive,
  onRefreshWhispers,
  onPlayWhisper,
  onTriggerBlindDrop,
  onSpeakNpc,
  onSaveDmNotes,
  onOpenBooth,
  onLeave,
}) => {
  const { t, tOr } = useI18n();
  const campaign = snapshot.campaign;
  const [tab, setTab] = useState<RemoteTab>(() => (campaign.combatActive ? 'combat' : 'table'));

  // Combat
  const [openEntryId, setOpenEntryId] = useState<number | null>(null);
  const [combatBusy, setCombatBusy] = useState(false);

  // Dice
  const [secretRoll, setSecretRoll] = useState(true);
  const [modifier, setModifier] = useState(0);
  const [customRoll, setCustomRoll] = useState('');
  const [rollError, setRollError] = useState(false);

  // Whispers
  const [whisperTargetId, setWhisperTargetId] = useState<number | null>(snapshot.characters[0]?.id ?? null);
  const [whisperText, setWhisperText] = useState('');

  // Table
  const [pickLocationId, setPickLocationId] = useState<number | null>(liveLocation?.id ?? null);
  const [pickMode, setPickMode] = useState<StageMode>(campaign.stageMode);
  const [publishing, setPublishing] = useState(false);
  const [tvQrShown, setTvQrShown] = useState<boolean | null>(null);
  const [tvQrBusy, setTvQrBusy] = useState(false);

  // Scene
  const [lineByNpc, setLineByNpc] = useState<Record<number, string>>({});
  const [notes, setNotes] = useState(campaign.dmNotes ?? '');
  const [notesSaved, setNotesSaved] = useState(false);
  const [savingNotes, setSavingNotes] = useState(false);

  // Follow what is live (changed from the booth or another device).
  useEffect(() => {
    setPickLocationId(liveLocation?.id ?? null);
  }, [liveLocation?.id]);
  useEffect(() => {
    setPickMode(campaign.stageMode);
  }, [campaign.stageMode]);
  useEffect(() => {
    setNotes(campaign.dmNotes ?? '');
  }, [campaign.dmNotes]);
  useEffect(() => {
    if (whisperTargetId === null || !snapshot.characters.some((c) => c.id === whisperTargetId)) {
      setWhisperTargetId(snapshot.characters[0]?.id ?? null);
    }
  }, [snapshot.characters, whisperTargetId]);

  useEffect(() => {
    if (tab !== 'table') return;
    let active = true;
    void (async () => {
      const res = await fetch(`/api/campaigns/${campaignId}/invite`).catch(() => null);
      if (!active || !res?.ok) return;
      const data = (await res.json()) as { tvInvite?: boolean };
      setTvQrShown(Boolean(data.tvInvite));
    })();
    return () => {
      active = false;
    };
  }, [tab, campaignId]);

  const entries = snapshot.combatEntries;
  const turnIdx = entries.length > 0 ? campaign.combatTurnIndex % entries.length : 0;
  const current = campaign.combatActive ? entries[turnIdx] ?? null : null;
  const onDeck = campaign.combatActive && entries.length > 1 ? entries[(turnIdx + 1) % entries.length] : null;

  const patchEntry = async (
    entryId: number,
    patch: { hp?: number; conditions?: string[]; hiddenFromPlayers?: boolean }
  ) => {
    await fetch(`/api/combat/${entryId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    });
  };

  const combatAction = async (path: 'start' | 'next-turn' | 'end') => {
    setCombatBusy(true);
    try {
      await fetch(`/api/campaigns/${campaignId}/combat/${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: path === 'start' ? JSON.stringify({ locationId: liveLocation?.id }) : undefined,
      });
    } finally {
      setCombatBusy(false);
    }
  };

  const roll = (expr: string) => {
    const trimmed = expr.trim().replace(/\s+/g, ' ');
    if (!/^(\d{1,2})?d\d{1,3}(\s*[+-]\s*\d+)?(\s+(adv|dis))?$/i.test(trimmed)) {
      setRollError(true);
      return;
    }
    setRollError(false);
    soundEngine.unlock();
    onSendChat(`${secretRoll ? '/gm' : '/r'} ${trimmed}`);
  };

  const withModifier = (die: string, mode?: 'adv' | 'dis') => {
    const mod = modifier === 0 ? '' : modifier > 0 ? `+${modifier}` : `${modifier}`;
    return `${die}${mod}${mode ? ` ${mode}` : ''}`;
  };

  const recentRolls = useMemo(
    () => snapshot.messages.filter((m) => m.source === 'dice').slice(-6).reverse(),
    [snapshot.messages]
  );
  const recentWhispers = useMemo(
    () => snapshot.messages.filter((m) => Boolean(m.metadata?.isWhisper)).slice(-8).reverse(),
    [snapshot.messages]
  );

  const whisperTarget = snapshot.characters.find((c) => c.id === whisperTargetId) ?? null;
  const sendWhisper = () => {
    const text = whisperText.trim();
    if (!whisperTarget || !text) return;
    onSendChat(`/w ${whisperToken(whisperTarget.name, whisperTarget.id, snapshot.characters)} ${text}`);
    setWhisperText('');
  };

  const setTvQr = async (show: boolean) => {
    setTvQrBusy(true);
    try {
      const res = await fetch(`/api/campaigns/${campaignId}/tv/invite-qr`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(show ? { show: true, baseUrl: window.location.origin } : { show: false }),
      });
      if (res.ok) setTvQrShown(((await res.json()) as { tvInvite: boolean }).tvInvite);
    } finally {
      setTvQrBusy(false);
    }
  };

  const sceneNpcs = useMemo(() => {
    if (!liveLocation) return [];
    const castIds = new Set(
      (liveLocation.sceneCast ?? []).filter((a) => a.entityType === 'npc').map((a) => a.entityId)
    );
    return snapshot.npcs.filter((n) => n.locationId === liveLocation.id || castIds.has(n.id));
  }, [liveLocation, snapshot.npcs]);

  const isPickLive = pickLocationId === (liveLocation?.id ?? null) && pickMode === campaign.stageMode;
  const onlineCharacterIds = new Set(presence.filter((p) => p.role === 'player').map((p) => p.characterId));

  const tabs: Array<{ id: RemoteTab; label: string; icon: typeof Swords }> = [
    { id: 'combat', label: t('remote.tabCombat'), icon: Swords },
    { id: 'dice', label: t('remote.tabDice'), icon: Dices },
    { id: 'whispers', label: t('remote.tabWhispers'), icon: MessageSquare },
    { id: 'table', label: t('remote.tabTable'), icon: Tv },
    { id: 'scene', label: t('remote.tabScene'), icon: Users },
  ];

  const hpTone = (hp: number, max: number) => {
    const pct = (hp / Math.max(1, max)) * 100;
    return pct > 50 ? 'bg-emerald-500' : pct > 20 ? 'bg-amber-500' : 'bg-rose-500';
  };

  const renderCombat = () => {
    if (!campaign.combatActive) {
      return (
        <section className={card}>
          <div className="flex items-center gap-2 text-slate-100 font-display font-bold">
            <Swords className="h-5 w-5 text-rose-400" /> {t('remote.combatIdle')}
          </div>
          <p className="text-sm text-slate-400 leading-relaxed">
            {t('remote.combatIdleHint', { location: liveLocation?.name ?? '—' })}
          </p>
          <button
            type="button"
            disabled={combatBusy}
            onClick={() => void combatAction('start')}
            className={`${touchBtn} w-full min-h-12 border-rose-500/50 bg-rose-600 text-white`}
          >
            {combatBusy ? <Loader2 className="h-5 w-5 animate-spin" /> : <Swords className="h-5 w-5" />}
            {t('remote.startCombat')}
          </button>
        </section>
      );
    }
    return (
      <>
        <section className="rounded-2xl border border-amber-500/50 bg-amber-500/10 p-3 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <span className="rounded-lg border border-rose-500/40 bg-rose-950/40 px-2 py-1 text-xs font-bold text-rose-200">
              {t('combat.round', { round: campaign.combatRound })}
            </span>
            {onDeck && <span className="truncate text-xs text-slate-400">{t('remote.nextUp', { name: onDeck.name })}</span>}
          </div>
          <div>
            <div className="text-[11px] uppercase tracking-wider text-amber-300/80 font-semibold">{t('remote.upNow')}</div>
            <div className="font-display text-2xl font-bold text-amber-100 truncate">{current?.name ?? '—'}</div>
          </div>
          <div className="grid grid-cols-[1fr_auto] gap-2">
            <button
              type="button"
              disabled={combatBusy || entries.length === 0}
              onClick={() => void combatAction('next-turn')}
              className={`${touchBtn} min-h-12 border-amber-400 bg-amber-500 text-slate-950 text-base`}
            >
              {t('remote.nextTurn')} <ChevronRight className="h-5 w-5" />
            </button>
            <button
              type="button"
              disabled={combatBusy}
              onClick={() => {
                if (window.confirm(t('remote.endCombatConfirm'))) void combatAction('end');
              }}
              className={`${touchBtn} min-h-12 border-slate-700 bg-slate-900 text-slate-200`}
            >
              <Flag className="h-4 w-4" /> {t('remote.endCombat')}
            </button>
          </div>
        </section>

        <section className={card}>
          <h3 className={heading}>{t('remote.initiativeOrder')}</h3>
          {entries.length === 0 && <p className="text-sm text-slate-400">{t('remote.noCombatants')}</p>}
          <ol className="space-y-2">
            {entries.map((entry, idx) => {
              const isTurn = idx === turnIdx;
              const isOpen = openEntryId === entry.id;
              return (
                <li
                  key={entry.id}
                  className={`rounded-xl border p-2.5 space-y-2 ${
                    isTurn ? 'border-amber-400/70 bg-amber-500/10' : 'border-slate-800 bg-slate-900/60'
                  } ${entry.hiddenFromPlayers ? 'border-dashed' : ''}`}
                >
                  <button
                    type="button"
                    onClick={() => setOpenEntryId(isOpen ? null : entry.id)}
                    aria-expanded={isOpen}
                    aria-label={t('remote.details', { name: entry.name })}
                    className="w-full min-h-11 flex items-center gap-2 text-left"
                  >
                    <span className="w-8 shrink-0 rounded-md bg-slate-950 border border-slate-800 py-1 text-center font-mono text-xs text-amber-300">
                      {entry.initiative}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className={`block truncate text-sm font-bold ${isTurn ? 'text-amber-100' : 'text-slate-100'}`}>
                        {entry.name}
                        {entry.hiddenFromPlayers && (
                          <span className="ml-1.5 rounded bg-rose-500/20 px-1 text-[10px] font-semibold text-rose-300">
                            {t('remote.hiddenBadge')}
                          </span>
                        )}
                      </span>
                      <span className="mt-1 flex items-center gap-2">
                        <span className="h-1.5 flex-1 rounded-full bg-slate-800 overflow-hidden">
                          <span
                            className={`block h-full ${hpTone(entry.hp, entry.maxHp)}`}
                            style={{ width: `${Math.max(0, Math.min(100, (entry.hp / Math.max(1, entry.maxHp)) * 100))}%` }}
                          />
                        </span>
                        <span className="font-mono text-xs text-emerald-300">
                          {entry.hp}/{entry.maxHp}
                        </span>
                        <span className="text-[11px] text-slate-400">{t('combat.acValue', { ac: entry.ac })}</span>
                      </span>
                    </span>
                    {isOpen ? (
                      <ChevronDown className="h-4 w-4 text-slate-400 shrink-0" />
                    ) : (
                      <ChevronRight className="h-4 w-4 text-slate-500 shrink-0" />
                    )}
                  </button>
                  {entry.conditions.length > 0 && !isOpen && (
                    <div className="flex flex-wrap gap-1">
                      {entry.conditions.map((c) => (
                        <span key={c} className="rounded bg-purple-500/20 border border-purple-500/35 px-1.5 text-[11px] text-purple-200">
                          {tOr(`combat.condition.${c.toLowerCase()}`, c)}
                        </span>
                      ))}
                    </div>
                  )}
                  <div className="grid grid-cols-4 gap-1.5">
                    {[-5, -1, 1, 5].map((d) => (
                      <button
                        key={d}
                        type="button"
                        onClick={() => void patchEntry(entry.id, { hp: Math.max(0, Math.min(entry.maxHp, entry.hp + d)) })}
                        aria-label={
                          d < 0
                            ? t('remote.damage', { n: -d, name: entry.name })
                            : t('remote.heal', { n: d, name: entry.name })
                        }
                        className={`${touchBtn} px-0 font-mono ${
                          d < 0
                            ? 'border-rose-500/40 bg-rose-500/15 text-rose-200'
                            : 'border-emerald-500/40 bg-emerald-500/15 text-emerald-200'
                        }`}
                      >
                        {d > 0 ? `+${d}` : `−${-d}`}
                      </button>
                    ))}
                  </div>
                  {isOpen && (
                    <div className="space-y-2 pt-1">
                      <div className="text-[11px] uppercase tracking-wider text-slate-400">{t('remote.conditions')}</div>
                      <div className="grid grid-cols-2 gap-1.5">
                        {CONDITIONS.map((cond) => {
                          const has = entry.conditions.includes(cond);
                          return (
                            <button
                              key={cond}
                              type="button"
                              aria-pressed={has}
                              onClick={() =>
                                void patchEntry(entry.id, {
                                  conditions: has ? entry.conditions.filter((x) => x !== cond) : [...entry.conditions, cond],
                                })
                              }
                              className={`${touchBtn} text-xs ${
                                has
                                  ? 'border-purple-400 bg-purple-500/25 text-purple-100'
                                  : 'border-slate-800 bg-slate-950 text-slate-400'
                              }`}
                            >
                              {tOr(`combat.condition.${cond.toLowerCase()}`, cond)}
                            </button>
                          );
                        })}
                      </div>
                      <button
                        type="button"
                        onClick={() => void patchEntry(entry.id, { hiddenFromPlayers: !entry.hiddenFromPlayers })}
                        className={`${touchBtn} w-full border-slate-700 bg-slate-900 text-slate-200`}
                      >
                        {entry.hiddenFromPlayers ? <Eye className="h-4 w-4" /> : <EyeOff className="h-4 w-4" />}
                        {entry.hiddenFromPlayers ? t('remote.showToPlayers') : t('remote.hideFromPlayers')}
                      </button>
                    </div>
                  )}
                </li>
              );
            })}
          </ol>
        </section>
      </>
    );
  };

  const renderDice = () => (
    <>
      <section className={card}>
        <div className="grid grid-cols-2 gap-1.5 rounded-xl bg-slate-900 p-1" role="group">
          {[true, false].map((secret) => (
            <button
              key={String(secret)}
              type="button"
              aria-pressed={secretRoll === secret}
              onClick={() => setSecretRoll(secret)}
              className={`${touchBtn} border-transparent ${
                secretRoll === secret
                  ? secret
                    ? 'bg-violet-500/25 border-violet-400/60 text-violet-100'
                    : 'bg-sky-500/20 border-sky-400/50 text-sky-100'
                  : 'text-slate-400'
              }`}
            >
              {secret ? <Lock className="h-4 w-4" /> : <Users className="h-4 w-4" />}
              {secret ? t('remote.rollSecret') : t('remote.rollPublic')}
            </button>
          ))}
        </div>
        <div className="flex items-center justify-between gap-2">
          <span className="text-sm text-slate-300">{t('remote.modifier')}</span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              aria-label={t('remote.modifierDown')}
              onClick={() => setModifier((m) => Math.max(-20, m - 1))}
              className={`${touchBtn} w-11 px-0 border-slate-700 bg-slate-900 text-slate-200 text-lg`}
            >
              −
            </button>
            <span className="w-12 text-center font-mono text-lg font-bold text-amber-200">
              {modifier > 0 ? `+${modifier}` : modifier}
            </span>
            <button
              type="button"
              aria-label={t('remote.modifierUp')}
              onClick={() => setModifier((m) => Math.min(20, m + 1))}
              className={`${touchBtn} w-11 px-0 border-slate-700 bg-slate-900 text-slate-200 text-lg`}
            >
              +
            </button>
          </div>
        </div>
        <div className="grid grid-cols-3 gap-2">
          {(
            [
              { key: 'd20', label: 'd20', sub: '', expr: withModifier('1d20') },
              { key: 'adv', label: 'd20', sub: t('remote.advShort'), expr: withModifier('1d20', 'adv') },
              { key: 'dis', label: 'd20', sub: t('remote.disShort'), expr: withModifier('1d20', 'dis') },
              { key: 'd12', label: 'd12', sub: '', expr: withModifier('1d12') },
              { key: 'd10', label: 'd10', sub: '', expr: withModifier('1d10') },
              { key: 'd8', label: 'd8', sub: '', expr: withModifier('1d8') },
              { key: 'd6', label: 'd6', sub: '', expr: withModifier('1d6') },
              { key: 'd4', label: 'd4', sub: '', expr: withModifier('1d4') },
              { key: 'd100', label: 'd100', sub: '', expr: withModifier('1d100') },
            ] as const
          ).map((d) => (
            <button
              key={d.key}
              type="button"
              onClick={() => roll(d.expr)}
              aria-label={`${d.label}${d.sub ? ` ${d.sub}` : ''}${modifier !== 0 ? ` ${modifier > 0 ? '+' : ''}${modifier}` : ''}`}
              className={`${touchBtn} min-h-14 flex-col gap-0 border-amber-500/35 bg-amber-500/10 text-amber-100`}
            >
              <span className="text-base font-bold">
                {d.label}
                {modifier !== 0 && (
                  <span className="ml-0.5 text-xs font-mono text-amber-300/80">{modifier > 0 ? `+${modifier}` : modifier}</span>
                )}
              </span>
              {d.sub && <span className="text-[11px] font-medium text-amber-300/80">{d.sub}</span>}
            </button>
          ))}
        </div>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!customRoll.trim()) return;
            roll(customRoll);
            setCustomRoll('');
          }}
          className="flex gap-2"
        >
          <input
            value={customRoll}
            onChange={(e) => {
              setCustomRoll(e.target.value);
              setRollError(false);
            }}
            aria-label={t('remote.customLabel')}
            placeholder={t('remote.customPlaceholder')}
            autoComplete="off"
            className="min-w-0 flex-1 h-11 rounded-xl border border-slate-800 bg-slate-900 px-3 text-base text-slate-100 placeholder:text-slate-500"
          />
          <button type="submit" className={`${touchBtn} border-amber-400 bg-amber-500 text-slate-950`}>
            <Dices className="h-4 w-4" /> {t('remote.roll')}
          </button>
        </form>
        {rollError && <p className="text-xs text-rose-300">{t('remote.invalidRoll')}</p>}
      </section>

      <section className={card}>
        <h3 className={heading}>{t('remote.lastRolls')}</h3>
        {recentRolls.length === 0 ? (
          <p className="text-sm text-slate-400">{t('remote.noRolls')}</p>
        ) : (
          <ul className="space-y-1.5">
            {recentRolls.map((m) => (
              <RollRow key={m.id} message={m} secretLabel={t('remote.secretBadge')} />
            ))}
          </ul>
        )}
      </section>
    </>
  );

  const renderWhispers = () => (
    <>
      <section className={card}>
        <h3 className={heading}>{t('remote.whisperTo')}</h3>
        {snapshot.characters.length === 0 ? (
          <p className="text-sm text-slate-400">{t('remote.noCharacters')}</p>
        ) : (
          <>
            <div className="flex flex-wrap gap-1.5">
              {snapshot.characters.map((pc) => {
                const selected = pc.id === whisperTargetId;
                const online = onlineCharacterIds.has(pc.id);
                return (
                  <button
                    key={pc.id}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => setWhisperTargetId(pc.id)}
                    className={`${touchBtn} pl-1.5 ${
                      selected ? 'border-sky-400 bg-sky-500/20 text-sky-100' : 'border-slate-800 bg-slate-900 text-slate-300'
                    }`}
                  >
                    {pc.referenceImagePath ? (
                      <img src={pc.referenceImagePath} alt="" className="h-8 w-8 rounded-lg object-cover" />
                    ) : (
                      <span className="h-8 w-8 rounded-lg bg-slate-800 flex items-center justify-center text-xs">
                        {pc.name.slice(0, 2).toUpperCase()}
                      </span>
                    )}
                    <span className="max-w-[8.5rem] truncate">{pc.name.split(' ')[0]}</span>
                    {online && (
                      <span className="h-2 w-2 rounded-full bg-emerald-400" title={t('remote.online')} aria-label={t('remote.online')} />
                    )}
                  </button>
                );
              })}
            </div>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                sendWhisper();
              }}
              className="space-y-2"
            >
              <textarea
                rows={3}
                value={whisperText}
                onChange={(e) => setWhisperText(e.target.value)}
                placeholder={t('remote.whisperPlaceholder', { name: whisperTarget?.name.split(' ')[0] ?? '' })}
                className="w-full rounded-xl border border-slate-800 bg-slate-900 p-3 text-base text-slate-100 placeholder:text-slate-500"
              />
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs text-slate-400">
                  {t('remote.whisperHint', { name: whisperTarget?.name.split(' ')[0] ?? '' })}
                </span>
                <button
                  type="submit"
                  disabled={!whisperText.trim() || !whisperTarget}
                  className={`${touchBtn} shrink-0 border-sky-400 bg-sky-600 text-white`}
                >
                  <Send className="h-4 w-4" /> {t('remote.send')}
                </button>
              </div>
            </form>
          </>
        )}
      </section>
      <section className={card}>
        <h3 className={heading}>{t('remote.recentWhispers')}</h3>
        {recentWhispers.length === 0 ? (
          <p className="text-sm text-slate-400">{t('remote.noWhispers')}</p>
        ) : (
          <ul className="space-y-1.5">
            {recentWhispers.map((m) => (
              <li key={m.id} className="rounded-xl border border-slate-800 bg-slate-900/70 px-3 py-2 text-sm">
                <div className="text-[11px] text-sky-300 font-semibold">
                  {m.senderName}{' '}
                  <span className="text-slate-400 font-normal">
                    {t('remote.whisperToName', { name: String(m.metadata?.whisperToName ?? '') })}
                  </span>
                </div>
                <div className="text-slate-200 break-words">{m.content}</div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );

  const renderTable = () => (
    <>
      <section className={card}>
        <h3 className={heading}>
          <Radio className="h-3.5 w-3.5 text-emerald-400" /> {t('remote.onTheTv')}
        </h3>
        <label className="block space-y-1">
          <span className="text-xs text-slate-400">{t('remote.location')}</span>
          <select
            value={pickLocationId ?? ''}
            onChange={(e) => setPickLocationId(e.target.value ? Number(e.target.value) : null)}
            className="w-full h-11 rounded-xl border border-slate-800 bg-slate-900 px-3 text-base text-slate-100"
          >
            {snapshot.locations.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </select>
        </label>
        <div className="grid grid-cols-2 gap-1.5 rounded-xl bg-slate-900 p-1">
          {(['scene', 'map'] as const).map((m) => (
            <button
              key={m}
              type="button"
              aria-pressed={pickMode === m}
              onClick={() => setPickMode(m)}
              className={`${touchBtn} border-transparent ${
                pickMode === m ? 'bg-amber-500/20 border-amber-400/60 text-amber-100' : 'text-slate-400'
              }`}
            >
              {m === 'scene' ? <Eye className="h-4 w-4" /> : <Grid className="h-4 w-4" />}
              {m === 'scene' ? t('remote.modeScene') : t('remote.modeMap')}
            </button>
          ))}
        </div>
        <button
          type="button"
          disabled={isPickLive || publishing}
          onClick={async () => {
            setPublishing(true);
            try {
              await onPublishLive(pickLocationId, pickMode);
            } finally {
              setPublishing(false);
            }
          }}
          className={`${touchBtn} w-full min-h-12 ${
            isPickLive ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200' : 'border-emerald-400 bg-emerald-500 text-slate-950'
          }`}
        >
          {publishing ? <Loader2 className="h-5 w-5 animate-spin" /> : <Radio className="h-5 w-5" />}
          {isPickLive ? t('remote.alreadyLive') : t('remote.sendLive')}
        </button>
        <div className="flex items-center justify-between gap-2 border-t border-slate-800 pt-3">
          <div className="min-w-0">
            <div className="text-sm font-semibold text-slate-200 flex items-center gap-1.5">
              <QrIcon className="h-4 w-4 text-amber-300" /> {t('remote.inviteQr')}
            </div>
            <p className="text-xs text-slate-400">{t('remote.inviteQrHint')}</p>
          </div>
          <button
            type="button"
            disabled={tvQrBusy || tvQrShown === null}
            onClick={() => void setTvQr(!tvQrShown)}
            className={`${touchBtn} shrink-0 ${
              tvQrShown ? 'border-amber-400/60 bg-amber-500/20 text-amber-100' : 'border-slate-700 bg-slate-900 text-slate-200'
            }`}
          >
            {tvQrShown ? t('app.hideQrOnTv') : t('app.showQrOnTv')}
          </button>
        </div>
      </section>

      <section className={card}>
        <h3 className={heading}>
          <Music className="h-3.5 w-3.5 text-sky-400" /> {t('remote.audio')}
        </h3>
        <div className="rounded-xl border border-slate-800 bg-slate-900/70 px-3 py-2 text-sm">
          <span className="text-slate-400">{t('remote.nowPlaying')}: </span>
          <span className="font-semibold text-emerald-300">{tOr(`remote.music.${campaign.currentMusic}`, campaign.currentMusic)}</span>
          <span className="text-slate-500"> · </span>
          <span className="font-semibold text-sky-300">
            {tOr(`remote.ambience.${campaign.currentAmbience}`, campaign.currentAmbience)}
          </span>
        </div>
        <div>
          <div className="text-xs text-slate-400 mb-1">{t('remote.audioMode')}</div>
          <div className="grid grid-cols-3 gap-1.5">
            {(['auto', 'suggest', 'manual'] as AudioMode[]).map((m) => (
              <button
                key={m}
                type="button"
                aria-pressed={campaign.audioMode === m}
                onClick={() => {
                  soundEngine.unlock();
                  onAudioOverride({ mode: m });
                }}
                className={`${touchBtn} px-1 text-xs ${
                  campaign.audioMode === m
                    ? 'border-amber-400 bg-amber-500/20 text-amber-100'
                    : 'border-slate-800 bg-slate-900 text-slate-400'
                }`}
              >
                {t(`remote.audioMode.${m}` as TKey)}
              </button>
            ))}
          </div>
        </div>
        <div>
          <div className="text-xs text-slate-400 mb-1">{t('remote.music')}</div>
          <div className="grid grid-cols-3 gap-1.5">
            {MUSICS.map((m) => (
              <button
                key={m}
                type="button"
                aria-pressed={campaign.currentMusic === m}
                onClick={() => {
                  soundEngine.unlock();
                  onAudioOverride({ music: m });
                }}
                className={`${touchBtn} px-1 text-xs ${
                  campaign.currentMusic === m
                    ? 'border-emerald-400/70 bg-emerald-500/15 text-emerald-200'
                    : 'border-slate-800 bg-slate-900 text-slate-300'
                }`}
              >
                <span className="truncate">{tOr(`remote.music.${m}`, m)}</span>
              </button>
            ))}
          </div>
        </div>
        <div>
          <div className="text-xs text-slate-400 mb-1">{t('remote.ambience')}</div>
          <div className="grid grid-cols-2 gap-1.5">
            {AMBIENCES.map((a) => (
              <button
                key={a}
                type="button"
                aria-pressed={campaign.currentAmbience === a}
                onClick={() => {
                  soundEngine.unlock();
                  onAudioOverride({ ambience: a });
                }}
                className={`${touchBtn} px-1 text-xs ${
                  campaign.currentAmbience === a
                    ? 'border-sky-400/70 bg-sky-500/15 text-sky-200'
                    : 'border-slate-800 bg-slate-900 text-slate-300'
                }`}
              >
                <span className="truncate">{tOr(`remote.ambience.${a}`, a)}</span>
              </button>
            ))}
          </div>
        </div>
      </section>

      <section className={card}>
        <h3 className={heading}>
          <Wand2 className="h-3.5 w-3.5 text-fuchsia-300" /> {t('remote.director')}
        </h3>
        <button
          type="button"
          disabled={loadingBlindDrop}
          onClick={() => {
            soundEngine.unlock();
            void onTriggerBlindDrop();
          }}
          className={`${touchBtn} w-full min-h-12 border-fuchsia-400/60 bg-fuchsia-600 text-white`}
        >
          {loadingBlindDrop ? <Loader2 className="h-5 w-5 animate-spin" /> : <Sparkles className="h-5 w-5" />}
          {loadingBlindDrop ? t('dmPanel.generatingTwist') : t('remote.launchBlindDrop')}
        </button>
        <p className="text-xs text-slate-400">{t('remote.blindDropHint')}</p>
        <div className="flex items-center justify-between gap-2 border-t border-slate-800 pt-3">
          <span className="text-sm font-semibold text-amber-200">{t('remote.whisperCards')}</span>
          <button
            type="button"
            disabled={loadingWhispers}
            onClick={() => void onRefreshWhispers()}
            className={`${touchBtn} border-amber-500/40 bg-amber-500/10 text-amber-200`}
          >
            {loadingWhispers ? <Loader2 className="h-4 w-4 animate-spin" /> : <Wand2 className="h-4 w-4" />}
            {t('remote.generateCards')}
          </button>
        </div>
        {whispers.length === 0 ? (
          <p className="text-xs text-slate-400">{t('remote.cardsEmpty')}</p>
        ) : (
          <ul className="space-y-2">
            {whispers.map((w) => (
              <li key={w.id} className="rounded-xl border border-slate-800 bg-slate-900/70 p-3 space-y-1.5">
                <div className="text-sm font-bold text-slate-100">{w.title}</div>
                <p className="text-sm text-slate-300 leading-snug">{w.description}</p>
                {w.dmNote && <p className="text-xs italic text-amber-300/85">{t('dmPanel.dmNote', { note: w.dmNote })}</p>}
                <button
                  type="button"
                  onClick={() => onPlayWhisper(w)}
                  className={`${touchBtn} w-full border-amber-400 bg-amber-500 text-slate-950`}
                >
                  <Volume2 className="h-4 w-4" /> {t('remote.playCard')}
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <FullBoothCard text={t('remote.fullBoothHint')} label={t('remote.openBooth')} onOpenBooth={onOpenBooth} />
    </>
  );

  const renderScene = () => (
    <>
      <section className={card}>
        <h3 className={heading}>
          <Users className="h-3.5 w-3.5 text-emerald-400" /> {t('remote.npcsHere')}
        </h3>
        {sceneNpcs.length === 0 ? (
          <p className="text-sm text-slate-400">{t('remote.noNpcsHere')}</p>
        ) : (
          <ul className="space-y-2.5">
            {sceneNpcs.map((npc) => {
              const first = npc.name.split(' ')[0];
              const line = lineByNpc[npc.id] ?? '';
              return (
                <li key={npc.id} className="rounded-xl border border-slate-800 bg-slate-900/70 p-3 space-y-2">
                  <div className="flex items-center gap-2.5">
                    {npc.referenceImagePath ? (
                      <img src={npc.referenceImagePath} alt="" className="h-11 w-11 rounded-lg object-cover border border-slate-700" />
                    ) : (
                      <span className="h-11 w-11 rounded-lg bg-slate-800 flex items-center justify-center text-sm font-bold text-slate-300">
                        {npc.name.slice(0, 2).toUpperCase()}
                      </span>
                    )}
                    <div className="min-w-0">
                      <div className="text-sm font-bold text-slate-100 truncate">{npc.name}</div>
                      <div className="text-xs text-slate-400 truncate">{npc.role}</div>
                    </div>
                  </div>
                  {npc.personality && <p className="text-xs text-slate-300 leading-snug">{npc.personality}</p>}
                  {npc.secrets && (
                    <div className="rounded-lg border border-amber-500/30 bg-amber-950/30 px-2.5 py-1.5 text-xs text-amber-100/90">
                      <span className="inline-flex items-center gap-1 font-bold text-amber-300">
                        <Lock className="h-3 w-3" /> {t('remote.secret')}:
                      </span>{' '}
                      {npc.secrets}
                    </div>
                  )}
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (!line.trim()) return;
                      soundEngine.unlock();
                      onSpeakNpc(npc, line.trim());
                      setLineByNpc((prev) => ({ ...prev, [npc.id]: '' }));
                    }}
                    className="flex gap-2"
                  >
                    <input
                      value={line}
                      onChange={(e) => setLineByNpc((prev) => ({ ...prev, [npc.id]: e.target.value }))}
                      placeholder={t('remote.speakPlaceholder')}
                      aria-label={t('remote.speak', { name: first })}
                      className="min-w-0 flex-1 h-11 rounded-xl border border-slate-800 bg-slate-950 px-3 text-base text-slate-100 placeholder:text-slate-500"
                    />
                    <button
                      type="submit"
                      disabled={!line.trim()}
                      aria-label={t('remote.speak', { name: first })}
                      title={t('remote.speak', { name: first })}
                      className={`${touchBtn} w-12 px-0 border-amber-500/40 bg-amber-500/15 text-amber-200`}
                    >
                      <Volume2 className="h-5 w-5" />
                    </button>
                  </form>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section className={card}>
        <h3 className={heading}>
          <BookOpen className="h-3.5 w-3.5 text-amber-300" /> {t('remote.notebook')}
        </h3>
        <textarea
          rows={7}
          value={notes}
          onChange={(e) => {
            setNotes(e.target.value);
            setNotesSaved(false);
          }}
          placeholder={t('worldSidebar.dmNotesPlaceholder')}
          className="w-full rounded-xl border border-slate-800 bg-slate-900 p-3 text-base text-slate-100 placeholder:text-slate-500"
        />
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs text-slate-400">
            {notesSaved ? t('remote.saved') : notes !== (campaign.dmNotes ?? '') ? t('remote.unsaved') : ''}
          </span>
          <button
            type="button"
            disabled={savingNotes || notes === (campaign.dmNotes ?? '')}
            onClick={async () => {
              setSavingNotes(true);
              try {
                await onSaveDmNotes(notes);
                setNotesSaved(true);
              } finally {
                setSavingNotes(false);
              }
            }}
            className={`${touchBtn} border-amber-500/40 bg-amber-500/15 text-amber-200`}
          >
            {savingNotes ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
            {t('remote.saveNotes')}
          </button>
        </div>
      </section>
    </>
  );

  return (
    <div
      className="fixed inset-x-0 flex flex-col bg-[#07090f] text-slate-100 overflow-hidden pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)]"
      style={{ top: 'var(--app-vvtop, 0px)', height: 'var(--app-vvh, 100dvh)' }}
    >
      <header className="shrink-0 border-b border-slate-800/90 bg-[#0b101b]/95 px-3 pb-2 pt-[max(0.5rem,env(safe-area-inset-top))] space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="text-[10px] font-bold uppercase tracking-wider text-amber-400">{t('remote.title')}</div>
            <div className="font-display text-sm font-bold text-slate-100 truncate">{campaign.title}</div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={onOpenBooth}
              title={t('remote.openBoothTitle')}
              className={`${touchBtn} px-2.5 text-xs border-slate-700 bg-slate-950 text-slate-200`}
            >
              <Monitor className="h-4 w-4" /> {t('remote.openBooth')}
            </button>
            <button
              type="button"
              onClick={onLeave}
              title={t('remote.leave')}
              aria-label={t('remote.leave')}
              className={`${touchBtn} w-11 px-0 border-slate-800 bg-slate-950 text-slate-300`}
            >
              <LogOut className="h-5 w-5" />
            </button>
          </div>
        </div>
        <div className="flex items-center gap-1.5 text-xs min-w-0">
          <span
            className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 font-semibold ${
              tvConnected
                ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-200'
                : 'border-slate-700 bg-slate-900 text-slate-400'
            }`}
          >
            <Tv className="h-3 w-3" /> {tvConnected ? t('remote.tvOn') : t('remote.tvOff')}
          </span>
          <span className="inline-flex min-w-0 items-center gap-1 rounded-full border border-slate-800 bg-slate-900 px-2 py-0.5 text-slate-300">
            <Radio className="h-3 w-3 shrink-0 text-rose-400" />
            <span className="shrink-0 text-slate-400">{t('remote.liveNow')}:</span>
            <span className="truncate font-semibold">
              {liveLocation?.name ?? '—'} · {campaign.stageMode === 'map' ? t('remote.modeMap') : t('remote.modeScene')}
            </span>
          </span>
        </div>
      </header>

      <main className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-3 py-3 space-y-3">
        {tab === 'combat' && renderCombat()}
        {tab === 'dice' && renderDice()}
        {tab === 'whispers' && renderWhispers()}
        {tab === 'table' && renderTable()}
        {tab === 'scene' && renderScene()}
      </main>

      <nav
        className="shrink-0 grid grid-cols-5 border-t border-slate-800 bg-[#0b101b] text-[11px] font-semibold pb-[env(safe-area-inset-bottom)]"
        aria-label={t('remote.navLabel')}
      >
        {tabs.map((item) => {
          const Icon = item.icon;
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              aria-current={active ? 'page' : undefined}
              className={`relative flex min-h-14 flex-col items-center justify-center gap-1 px-0.5 py-2 leading-tight border-t-2 ${
                active ? 'text-amber-300 bg-amber-500/10 border-amber-400' : 'text-slate-400 border-transparent'
              }`}
            >
              <Icon className="h-5 w-5 shrink-0" />
              <span className="truncate max-w-full">{item.label}</span>
              {item.id === 'combat' && campaign.combatActive && !active && (
                <span className="absolute top-1.5 right-[calc(50%-1rem)] h-2 w-2 rounded-full bg-rose-500" />
              )}
            </button>
          );
        })}
      </nav>
    </div>
  );
};

const RollRow: React.FC<{ message: ChatMessage; secretLabel: string }> = ({ message, secretLabel }) => {
  const meta = message.metadata as {
    total?: number;
    secretDm?: boolean;
    expression?: string;
    rolls?: number[];
  } | null;
  const secret = Boolean(meta?.secretDm);
  const detail =
    meta?.expression && Array.isArray(meta.rolls)
      ? `${meta.expression} · [${meta.rolls.join(', ')}]`
      : message.content.replace(/\*\*/g, '');
  return (
    <li
      className={`flex items-center gap-3 rounded-xl border px-3 py-2 ${
        secret ? 'border-violet-500/40 bg-violet-950/30' : 'border-slate-800 bg-slate-900/70'
      }`}
    >
      <span className="w-12 shrink-0 text-center font-display text-2xl font-bold text-amber-200">{meta?.total ?? '?'}</span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-xs text-slate-400">
          {message.senderName}
          {secret && (
            <span className="ml-1.5 inline-flex items-center gap-0.5 rounded bg-violet-500/25 px-1 text-[10px] font-semibold text-violet-200">
              <Lock className="h-2.5 w-2.5" /> {secretLabel}
            </span>
          )}
        </span>
        <span className="block truncate font-mono text-sm text-slate-200">{detail}</span>
      </span>
    </li>
  );
};

const FullBoothCard: React.FC<{ text: string; label: string; onOpenBooth: () => void }> = ({ text, label, onOpenBooth }) => (
  <section className="rounded-2xl border border-dashed border-slate-700 bg-slate-950/50 p-3 space-y-2">
    <p className="text-xs text-slate-400 leading-relaxed">{text}</p>
    <button
      type="button"
      onClick={onOpenBooth}
      className={`${touchBtn} w-full border-slate-700 bg-slate-900 text-slate-200`}
    >
      <Monitor className="h-4 w-4" /> {label}
    </button>
  </section>
);
