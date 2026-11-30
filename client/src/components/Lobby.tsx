import React, { useState } from 'react';
import {
  CloudUpload,
  Crown,
  Cpu,
  KeyRound,
  HardDrive,
  Loader2,
  Lock,
  Mic,
  Palette,
  Plus,
  Settings,
  Sparkles,
  Trash2,
  Tv,
  UserPlus,
  Users,
} from 'lucide-react';
import type { AuthResult, AuthState } from '../auth';
import type { Language, LobbyCampaign, LobbyCharacter, NodeHealth, Role } from '../types';
import { useI18n } from '../i18n';
import { LanguageToggle } from '../i18n/LanguageToggle';
import { CharacterCreatorModal, type CreateCharacterPayload } from './CharacterCreatorModal';

type AuthFailure = Extract<AuthResult, { ok: false }>;

interface LobbyProps {
  campaigns: LobbyCampaign[];
  selectedCampaignId: number;
  characters: LobbyCharacter[];
  health: NodeHealth | null;
  auth: AuthState | null;
  /** Cloud AI hosts that receive game text, microphone audio and images (empty = all local). */
  aiCloudHosts: string[];
  /** Short message shown at the top (e.g. session expired). */
  notice: string | null;
  /** Join code from an invite link, used to prefill the code field. */
  initialJoinCode: string;
  describeAuthError: (out: AuthFailure) => string;
  onSelectCampaign: (id: number) => void;
  onCreateCampaign: (data: {
    title: string;
    setting: string;
    stylePrompt: string;
    language: Language;
  }) => Promise<void>;
  onDeleteCampaign: (id: number) => Promise<void>;
  onCreateCharacter: (
    campaignId: number,
    data: CreateCharacterPayload,
    options: { generatePortrait: boolean; joinAfter: boolean }
  ) => Promise<void>;
  onDeleteCharacter: (characterId: number) => Promise<void>;
  onSeedStarterParty: (campaignId: number) => Promise<void>;
  onDmLogin: (pin: string) => Promise<AuthResult>;
  onTableJoin: (
    campaignId: number,
    role: 'player' | 'tv',
    characterId: number | null,
    joinCode: string
  ) => Promise<AuthResult>;
  onVerifyDmPin: (campaignId: number, pin: string) => Promise<AuthResult>;
  onSignOut: () => Promise<void>;
  onJoin: (role: Role, character: LobbyCharacter | null) => void;
  onOpenAiSettings?: () => void;
}

/** What the Lobby is asking for right now. */
type Prompt =
  | { kind: 'dmPin' }
  | { kind: 'campaignPin' }
  | { kind: 'joinCode'; role: 'player' | 'tv'; character: LobbyCharacter | null; then: 'join' | 'create' };

function HealthPill({ online, label, detail }: { online: boolean; label: string; detail: string }) {
  return (
    <div
      title={detail}
      className="flex items-center gap-2 rounded-lg border border-slate-800 bg-slate-900/80 px-3 py-2 text-xs"
    >
      <span className={`h-2.5 w-2.5 rounded-full ${online ? 'bg-emerald-400 shadow-[0_0_8px_#34d399]' : 'bg-amber-400/80'}`} />
      <div className="min-w-0">
        <div className="font-medium text-slate-200">{label}</div>
        <div className="hidden sm:block text-[11px] text-slate-400">{detail}</div>
      </div>
    </div>
  );
}

export const Lobby: React.FC<LobbyProps> = ({
  campaigns,
  selectedCampaignId,
  characters,
  health,
  auth,
  aiCloudHosts,
  notice,
  initialJoinCode,
  describeAuthError,
  onSelectCampaign,
  onCreateCampaign,
  onDeleteCampaign,
  onCreateCharacter,
  onDeleteCharacter,
  onSeedStarterParty,
  onDmLogin,
  onTableJoin,
  onVerifyDmPin,
  onSignOut,
  onJoin,
  onOpenAiSettings,
}) => {
  const { t, lang } = useI18n();
  const campaign = campaigns.find((c) => c.id === selectedCampaignId) ?? campaigns[0];
  const [creating, setCreating] = useState(false);
  const [showCreator, setShowCreator] = useState(false);
  const [seedingParty, setSeedingParty] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newSetting, setNewSetting] = useState('');
  const [newLanguage, setNewLanguage] = useState<Language>(lang);
  const [newStyle, setNewStyle] = useState(
    'high fantasy digital painting, warm daylight, vivid colors, crisp brushwork'
  );

  const [prompt, setPrompt] = useState<Prompt | null>(null);
  const [pinInput, setPinInput] = useState('');
  const [codeInput, setCodeInput] = useState(initialJoinCode);
  const [authError, setAuthError] = useState('');
  const [busy, setBusy] = useState(false);

  const session = auth?.session ?? null;
  const isDm = session?.role === 'dm';

  const closePrompt = () => {
    setPrompt(null);
    setPinInput('');
    setAuthError('');
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTitle.trim()) return;
    await onCreateCampaign({
      title: newTitle.trim(),
      setting: newSetting.trim(),
      stylePrompt: newStyle.trim(),
      language: newLanguage,
    });
    setNewTitle('');
    setNewSetting('');
    setCreating(false);
  };

  /** With a DM session: unlock the campaign PIN if needed, then open the DM booth. */
  const continueAsDm = (unlocked: number[]) => {
    if (!campaign) return;
    if (campaign.hasDmPin && !unlocked.includes(campaign.id)) {
      setPinInput('');
      setAuthError('');
      setPrompt({ kind: 'campaignPin' });
      return;
    }
    closePrompt();
    onJoin('dm', null);
  };

  const handleDmClick = async () => {
    setAuthError('');
    if (isDm) {
      continueAsDm(session?.dmUnlocked ?? []);
      return;
    }
    if (auth?.dmLogin === 'pin') {
      setPinInput('');
      setPrompt({ kind: 'dmPin' });
      return;
    }
    if (auth?.dmLogin === 'disabled') {
      setPrompt(null);
      setAuthError(t('lobby.dmLoopbackOnly'));
      return;
    }
    // DM_PIN not set and this browser runs on the server machine: no PIN needed.
    setBusy(true);
    try {
      const out = await onDmLogin('');
      if (out.ok) continueAsDm(out.session?.dmUnlocked ?? []);
      else setAuthError(describeAuthError(out));
    } finally {
      setBusy(false);
    }
  };

  const submitPin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!campaign || !prompt) return;
    setBusy(true);
    try {
      if (prompt.kind === 'dmPin') {
        const out = await onDmLogin(pinInput);
        if (out.ok) {
          setPinInput('');
          continueAsDm(out.session?.dmUnlocked ?? []);
        } else {
          setAuthError(describeAuthError(out));
        }
      } else if (prompt.kind === 'campaignPin') {
        const out = await onVerifyDmPin(campaign.id, pinInput);
        if (out.ok) {
          closePrompt();
          onJoin('dm', null);
        } else {
          setAuthError(describeAuthError(out));
        }
      }
    } finally {
      setBusy(false);
    }
  };

  /** After access to the table is granted: join with the chosen seat, or open the character creator. */
  const proceed = (role: 'player' | 'tv', character: LobbyCharacter | null, then: 'join' | 'create') => {
    closePrompt();
    if (then === 'create') setShowCreator(true);
    else onJoin(role, character);
  };

  /** Player seat, TV screen or new character: asks for the join code when there is no session for this table. */
  const handleTableEnter = async (
    role: 'player' | 'tv',
    character: LobbyCharacter | null,
    then: 'join' | 'create'
  ) => {
    if (!campaign) return;
    setAuthError('');
    if (isDm) {
      proceed(role, character, then);
      return;
    }
    const sameTable = Boolean(session && session.campaignId === campaign.id);
    if (sameTable || campaign.lanJoin) {
      // Same table: switch seat without the code. Home network with the campaign open to it: no code either.
      setBusy(true);
      try {
        const out = await onTableJoin(campaign.id, role, character?.id ?? null, '');
        if (out.ok) proceed(role, character, then);
        else if (!sameTable && out.code === 'join_code_wrong') setPrompt({ kind: 'joinCode', role, character, then });
        else setAuthError(describeAuthError(out));
      } finally {
        setBusy(false);
      }
      return;
    }
    setPrompt({ kind: 'joinCode', role, character, then });
  };

  const submitJoinCode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!campaign || prompt?.kind !== 'joinCode') return;
    setBusy(true);
    try {
      const out = await onTableJoin(
        campaign.id,
        prompt.role,
        prompt.character?.id ?? null,
        codeInput.trim().toUpperCase()
      );
      if (out.ok) proceed(prompt.role, prompt.character, prompt.then);
      else setAuthError(describeAuthError(out));
    } finally {
      setBusy(false);
    }
  };

  const joinCodeForm = prompt?.kind === 'joinCode' && (
    <form
      onSubmit={(e) => void submitJoinCode(e)}
      className="mb-4 rounded-xl border border-sky-500/40 bg-slate-950/80 p-3 space-y-2 text-xs max-sm:text-sm scroll-mt-4"
    >
      <label htmlFor="lobby-join-code" className="flex items-start gap-1.5 font-semibold text-sky-200">
        <KeyRound className="h-3.5 w-3.5 mt-0.5 shrink-0" />
        {prompt.role === 'tv' ? t('lobby.joinCodePromptTv') : t('lobby.joinCodePrompt')}
      </label>
      <div className="flex flex-wrap gap-2">
        <input
          id="lobby-join-code"
          autoFocus
          value={codeInput}
          onChange={(e) => setCodeInput(e.target.value.toUpperCase())}
          placeholder={t('lobby.joinCodePlaceholder')}
          // One-time-code lets phones offer a code from a message; the code is letters + digits, so no numeric keypad.
          autoComplete="one-time-code"
          autoCapitalize="characters"
          autoCorrect="off"
          inputMode="text"
          enterKeyHint="go"
          spellCheck={false}
          maxLength={12}
          className="min-w-0 flex-1 basis-full sm:basis-0 rounded-lg border border-sky-500/40 bg-slate-950 px-3 py-2 max-sm:min-h-11 max-sm:text-base font-mono tracking-widest text-slate-100"
        />
        <button
          type="submit"
          disabled={busy || !codeInput.trim()}
          className="max-sm:flex-1 max-sm:min-h-11 pointer-coarse:min-h-11 rounded-lg bg-sky-500 hover:bg-sky-400 px-3 py-2 font-bold text-slate-950 cursor-pointer disabled:opacity-50"
        >
          {t('lobby.join')}
        </button>
        <button
          type="button"
          onClick={closePrompt}
          className="max-sm:flex-1 max-sm:min-h-11 pointer-coarse:min-h-11 rounded-lg border border-slate-700 px-3 py-2 text-slate-300 cursor-pointer"
        >
          {t('common.cancel')}
        </button>
      </div>
      {authError && <div className="text-rose-400 font-semibold">{authError}</div>}
    </form>
  );

  return (
    <div className="min-h-dvh bg-[radial-gradient(ellipse_at_top,_rgba(245,158,11,0.09),_#07090f_60%)] text-slate-100 flex flex-col items-center justify-center p-6 max-sm:px-[max(0.75rem,env(safe-area-inset-left))] max-sm:pt-[max(0.75rem,env(safe-area-inset-top))] max-sm:pb-[max(0.75rem,env(safe-area-inset-bottom))]">
      <div className="w-full max-w-5xl space-y-6 max-sm:space-y-4">
        <div className="grimoire-panel rounded-2xl border border-amber-500/25 p-6 md:p-8 max-sm:p-4 shadow-2xl">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <div className="inline-flex items-center gap-2 rounded-full border border-amber-500/30 bg-amber-500/10 px-3 py-1 text-xs font-semibold uppercase tracking-wider text-amber-300">
                <Sparkles className="h-3.5 w-3.5" />
                {t('lobby.brand')}
              </div>
              <h1 className="font-display mt-3 text-3xl md:text-4xl font-bold tracking-tight text-slate-50">
                {campaign?.title ?? t('lobby.defaultTitle')}
                {campaign && (
                  <span
                    title={t('lobby.campaignLanguageBadgeTitle', {
                      language: (campaign.language ?? 'it') === 'en' ? t('common.langEn') : t('common.langIt'),
                    })}
                    className="ml-3 inline-flex items-center rounded-md border border-slate-700 bg-slate-950/70 px-1.5 py-0.5 align-middle font-sans text-[11px] font-semibold uppercase tracking-wider text-slate-300"
                  >
                    {campaign.language ?? 'it'}
                  </span>
                )}
              </h1>
              <p className="mt-2 max-w-2xl text-sm text-slate-300 leading-relaxed">
                {campaign?.setting ??
                  t('lobby.defaultSetting')}
              </p>
            </div>
            <div className="rounded-xl border border-slate-800 bg-slate-950/70 px-4 py-3 text-right">
              <div className="text-xs uppercase tracking-wider text-slate-400">{t('lobby.aiArchitecture')}</div>
              <div className="mt-1 flex items-center justify-end gap-2 text-sm font-medium text-amber-300">
                <HardDrive className="h-4 w-4" /> {health?.architectureLabel ?? t('app.configureAiLocal')}
              </div>
              <div className="mt-2 flex items-center justify-end gap-2">
              <LanguageToggle />
              {isDm && (
                <button
                  type="button"
                  onClick={() => void onSignOut()}
                  title={t('lobby.signOutTitle')}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 hover:border-rose-400/60 px-2.5 py-1 text-[11px] font-semibold text-slate-200 cursor-pointer"
                >
                  <Crown className="h-3 w-3 text-amber-300" /> {t('lobby.signedInAsDm')} · {t('lobby.signOut')}
                </button>
              )}
              {isDm && onOpenAiSettings && (
                <button
                  type="button"
                  onClick={onOpenAiSettings}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/35 bg-amber-500/10 hover:bg-amber-500/20 px-2.5 py-1 text-[11px] font-semibold text-amber-200 cursor-pointer"
                >
                  <Settings className="h-3 w-3" /> {t('lobby.configureAi')}
                </button>
              )}
              </div>
            </div>
          </div>

          {notice && (
            <div className="mt-4 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs font-semibold text-amber-200">
              {notice}
            </div>
          )}

          {/* Selettore Campagna + Nuova Campagna */}
          <div className="mt-5 flex flex-wrap items-center gap-2">
            {campaigns.map((c) => (
              <button
                key={c.id}
                onClick={() => {
                  closePrompt();
                  onSelectCampaign(c.id);
                }}
                aria-pressed={c.id === campaign?.id}
                className={`rounded-lg border px-3 py-1.5 text-xs font-semibold transition cursor-pointer pointer-coarse:min-h-11 ${
                  c.id === campaign?.id
                    ? 'border-amber-400 bg-amber-500/20 text-amber-200'
                    : 'border-slate-800 bg-slate-950/70 text-slate-400 hover:text-slate-200'
                }`}
              >
                {c.title}
              </button>
            ))}
            {isDm && (
            <button
              onClick={() => {
                setNewLanguage(lang);
                setCreating((v) => !v);
              }}
              className="inline-flex items-center gap-1 rounded-lg border border-dashed border-slate-700 px-3 py-1.5 text-xs text-slate-300 hover:border-amber-400 hover:text-amber-300 cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" /> {t('lobby.newCampaign')}
            </button>
            )}
            {isDm && campaigns.length > 1 && campaign && (
              <button
                type="button"
                onClick={async () => {
                  if (
                    window.confirm(
                      t('lobby.deleteCampaignConfirm', { title: campaign.title })
                    )
                  ) {
                    await onDeleteCampaign(campaign.id);
                  }
                }}
                className="inline-flex items-center gap-1 rounded-lg border border-rose-500/35 bg-rose-950/30 hover:bg-rose-900/40 px-3 py-1.5 text-xs font-semibold text-rose-200 cursor-pointer"
                title={t('lobby.deleteCampaignTitle')}
              >
                <Trash2 className="h-3.5 w-3.5" /> {t('lobby.deleteCampaign')}
              </button>
            )}
          </div>

          {isDm && creating && (
            <form
              onSubmit={(e) => void handleCreate(e)}
              className="mt-4 rounded-xl border border-slate-800 bg-slate-950/80 p-4 grid grid-cols-1 md:grid-cols-3 gap-3 text-xs"
            >
              <input
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                placeholder={t('lobby.campaignTitlePlaceholder')}
                className="rounded-lg border border-slate-800 bg-slate-900 px-3 py-2 text-slate-100"
              />
              <input
                value={newSetting}
                onChange={(e) => setNewSetting(e.target.value)}
                placeholder={t('lobby.settingPlaceholder')}
                className="rounded-lg border border-slate-800 bg-slate-900 px-3 py-2 text-slate-100"
              />
              <div className="flex gap-2">
                <input
                  value={newStyle}
                  onChange={(e) => setNewStyle(e.target.value)}
                  placeholder={t('lobby.stylePlaceholder')}
                  className="flex-1 rounded-lg border border-slate-800 bg-slate-900 px-3 py-2 text-slate-100"
                />
                <button
                  type="submit"
                  className="rounded-lg bg-amber-500 hover:bg-amber-400 px-3 py-2 font-bold text-slate-950 cursor-pointer"
                >
                  {t('lobby.create')}
                </button>
              </div>
              <div className="md:col-span-3 flex items-center gap-2 text-slate-400">
                <span>{t('lobby.campaignLanguage')}</span>
                <div
                  role="radiogroup"
                  aria-label={t('lobby.campaignLanguage')}
                  title={t('lobby.campaignLanguageHint')}
                  className="inline-flex items-center rounded-lg border border-slate-800 bg-slate-900 p-0.5"
                >
                  {(['it', 'en'] as const).map((l) => (
                    <button
                      key={l}
                      type="button"
                      role="radio"
                      aria-checked={newLanguage === l}
                      onClick={() => setNewLanguage(l)}
                      title={l === 'it' ? t('common.langIt') : t('common.langEn')}
                      className={`rounded-md px-2 py-0.5 text-[11px] font-semibold uppercase cursor-pointer ${
                        newLanguage === l ? 'bg-amber-500/20 text-amber-200' : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {l}
                    </button>
                  ))}
                </div>
              </div>
            </form>
          )}

          {health && (
            <div className="mt-5 grid grid-cols-2 lg:grid-cols-5 gap-2.5 max-sm:gap-2">
              <HealthPill {...health.localOllama} />
              <HealthPill {...health.gpuNodeOllama} />
              <HealthPill {...health.whisperStt} />
              <HealthPill {...health.gpuNodeFlux} />
              <HealthPill {...health.localTts} />
            </div>
          )}
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* Card DM */}
          <div className="flex flex-col justify-between rounded-2xl border border-amber-500/40 bg-gradient-to-b from-amber-950/30 to-slate-900 p-6 max-sm:p-4 text-left">
            <div>
              <div className="flex items-center justify-between">
                <span className="inline-flex h-11 w-11 items-center justify-center rounded-xl bg-amber-500/20 text-amber-300">
                  <Crown className="h-6 w-6" />
                </span>
                <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/20 px-2.5 py-0.5 text-xs font-semibold text-amber-300">
                  {campaign?.hasDmPin && <Lock className="h-3 w-3" />}
                  {t('lobby.dmBooth')}
                </span>
              </div>
              <h2 className="mt-4 text-xl font-bold text-slate-50">{t('lobby.enterAsDm')}</h2>
              <p className="mt-2 text-sm text-slate-300 leading-relaxed">
                {t('lobby.dmDescription')}
              </p>
            </div>

            {prompt?.kind === 'dmPin' || prompt?.kind === 'campaignPin' ? (
              <form onSubmit={(e) => void submitPin(e)} className="mt-5 pt-4 border-t border-slate-800/80 space-y-2 text-xs max-sm:text-sm">
                <label htmlFor="lobby-dm-pin" className="block text-amber-200 font-semibold">
                  {prompt.kind === 'dmPin' ? t('lobby.enterDmPin') : t('lobby.campaignPinPrompt')}
                </label>
                <div className="flex flex-wrap gap-2">
                  <input
                    id="lobby-dm-pin"
                    type="password"
                    autoFocus
                    value={pinInput}
                    onChange={(e) => setPinInput(e.target.value)}
                    placeholder={prompt.kind === 'dmPin' ? t('lobby.dmPinPlaceholder') : t('lobby.campaignPinPlaceholder')}
                    autoComplete="current-password"
                    autoCapitalize="off"
                    autoCorrect="off"
                    enterKeyHint="go"
                    spellCheck={false}
                    className="min-w-0 flex-1 rounded-lg border border-amber-500/40 bg-slate-950 px-3 py-2 max-sm:min-h-11 max-sm:text-base text-slate-100"
                  />
                  <button
                    type="submit"
                    disabled={busy}
                    className="max-sm:min-h-11 pointer-coarse:min-h-11 rounded-lg bg-amber-500 hover:bg-amber-400 px-3 py-2 font-bold text-slate-950 cursor-pointer disabled:opacity-50"
                  >
                    {prompt.kind === 'dmPin' ? t('lobby.enter') : t('lobby.unlock')}
                  </button>
                  <button
                    type="button"
                    onClick={closePrompt}
                    className="max-sm:min-h-11 pointer-coarse:min-h-11 rounded-lg border border-slate-700 px-3 py-2 text-slate-300 cursor-pointer"
                  >
                    {t('common.cancel')}
                  </button>
                </div>
                {authError && <div className="text-rose-400 font-semibold">{authError}</div>}
              </form>
            ) : (
              <>
                <button
                  onClick={() => void handleDmClick()}
                  disabled={busy}
                  className="mt-6 flex items-center justify-between border-t border-slate-800/80 pt-4 text-sm font-semibold text-amber-300 hover:text-amber-200 cursor-pointer disabled:opacity-50 pointer-coarse:min-h-14"
                >
                  <span>{t('lobby.openDmBooth')}</span>
                  <span>→</span>
                </button>
                {authError && prompt === null && (
                  <div className="mt-2 text-[11px] font-semibold text-rose-300 leading-relaxed">{authError}</div>
                )}
              </>
            )}
            <button
              type="button"
              onClick={() => void handleTableEnter('tv', null, 'join')}
              className="mt-3 flex items-center justify-between rounded-xl border border-fuchsia-500/35 bg-fuchsia-500/10 hover:bg-fuchsia-500/20 px-3 py-2 text-xs font-semibold text-fuchsia-200 cursor-pointer pointer-coarse:min-h-11"
              title={t('lobby.openTvTitle')}
            >
              <span className="inline-flex items-center gap-1.5">
                <Tv className="h-4 w-4" /> {t('lobby.openTv')}
              </span>
              <span>→</span>
            </button>
          </div>

          {/* Cards Giocatori */}
          {/* On phones and tablets the character list comes first: most people opening the Lobby there are players. */}
          <div className="lg:col-span-2 rounded-2xl border border-slate-800 bg-slate-900/70 p-6 max-sm:p-4 order-first lg:order-none">
            <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
              <div>
                <h2 className="text-lg font-bold text-slate-100">{t('lobby.chooseCharacter')}</h2>
                <p className="text-xs text-slate-400">{t('lobby.chooseCharacterHint')}</p>
              </div>
              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
                <span className="hidden xl:inline-flex items-center gap-1"><Mic className="h-3.5 w-3.5 text-emerald-400" /> {t('lobby.featureVoice')}</span>
                <span className="hidden xl:inline-flex items-center gap-1"><Palette className="h-3.5 w-3.5 text-sky-400" /> {t('lobby.featureMapScenes')}</span>
                <span className="hidden xl:inline-flex items-center gap-1"><Cpu className="h-3.5 w-3.5 text-amber-400" /> {t('lobby.featureCoDm')}</span>
                {campaign && (
                  <button
                    type="button"
                    onClick={() => void handleTableEnter('player', null, 'create')}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-sky-500/45 bg-sky-500/15 hover:bg-sky-500/25 px-3 py-1.5 text-xs font-semibold text-sky-200 cursor-pointer pointer-coarse:min-h-11"
                  >
                    <UserPlus className="h-3.5 w-3.5" /> {t('lobby.newPc')}
                  </button>
                )}
              </div>
            </div>

            {aiCloudHosts.length > 0 && (
              <div
                role="note"
                className="mb-4 flex items-start gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-100 leading-relaxed"
              >
                <CloudUpload className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
                <span>
                  {t('lobby.cloudNotice', {
                    // `custom`: endpoint non preimpostato, il server non ne rivela il nome host (B1).
                    hosts: aiCloudHosts.map((h) => (h === 'custom' ? t('lobby.cloudCustomEndpoint') : h)).join(', '),
                  })}
                </span>
              </div>
            )}

            {joinCodeForm}

            {characters.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-700 bg-slate-950/50 p-6 text-center space-y-4">
                <p className="text-xs text-slate-300 leading-relaxed max-w-md mx-auto">
                  {t('lobby.noCharacters')}
                </p>
                {campaign && (
                  <div className="flex flex-wrap items-center justify-center gap-3">
                    <button
                      type="button"
                      onClick={() => void handleTableEnter('player', null, 'create')}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-sky-500 hover:bg-sky-400 px-4 py-2 text-xs font-bold text-slate-950 cursor-pointer"
                    >
                      <UserPlus className="h-4 w-4" /> {t('lobby.createCharacter')}
                    </button>
                    {isDm && (
                    <button
                      type="button"
                      disabled={seedingParty}
                      onClick={async () => {
                        setSeedingParty(true);
                        try {
                          await onSeedStarterParty(campaign.id);
                        } finally {
                          setSeedingParty(false);
                        }
                      }}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-amber-500/45 bg-amber-500/15 hover:bg-amber-500/25 px-4 py-2 text-xs font-semibold text-amber-200 cursor-pointer disabled:opacity-50"
                    >
                      {seedingParty ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Users className="h-4 w-4" />
                      )}
                      {t('lobby.createStarterParty')}
                    </button>
                    )}
                  </div>
                )}
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                {characters.map((pc) => (
                  <div
                    key={pc.id}
                    onClick={() => void handleTableEnter('player', pc, 'join')}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        void handleTableEnter('player', pc, 'join');
                      }
                    }}
                    className="group relative flex flex-col justify-between rounded-xl border border-slate-800 bg-slate-950/75 p-4 text-left transition hover:border-sky-400/60 hover:bg-slate-900 cursor-pointer"
                  >
                    <div>
                      <div className="flex items-center justify-between gap-2">
                        {pc.portraitUrl ? (
                          <img
                            src={pc.portraitUrl}
                            alt={pc.name}
                            className="h-10 w-10 rounded-lg object-cover border border-slate-700"
                          />
                        ) : (
                          <span className="inline-flex h-9 w-9 items-center justify-center rounded-lg bg-sky-500/15 font-bold text-sky-300">
                            {pc.name.slice(0, 2).toUpperCase()}
                          </span>
                        )}
                        <div className="flex items-center gap-1.5">
                          {isDm && (
                          <button
                            type="button"
                            onClick={async (e) => {
                              e.stopPropagation();
                              if (window.confirm(t('lobby.deleteCharacterConfirm', { name: pc.name }))) {
                                await onDeleteCharacter(pc.id);
                              }
                            }}
                            className="rounded p-1 text-slate-500 hover:bg-slate-800 hover:text-rose-400 cursor-pointer opacity-70 group-hover:opacity-100 pointer-coarse:opacity-100 pointer-coarse:p-3 pointer-coarse:-m-2"
                            aria-label={t('lobby.deleteCharacterTitle', { name: pc.name })}
                            title={t('lobby.deleteCharacterTitle', { name: pc.name })}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                          )}
                        </div>
                      </div>
                      <h3 className="mt-3 font-bold text-slate-100 group-hover:text-sky-200">{pc.name}</h3>
                      <p className="text-xs text-slate-400">
                        {t('common.raceClassLevel', { race: pc.race, charClass: pc.charClass, level: pc.level })}
                      </p>
                    </div>

                    <div className="mt-4 pt-3 border-t border-slate-800/80 flex items-center justify-end text-xs">
                      <span className="text-sky-300 font-semibold group-hover:translate-x-0.5 transition-transform">
                        {t('lobby.play')}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {showCreator && campaign && (
        <CharacterCreatorModal
          campaignTitle={campaign.title}
          campaignLanguage={campaign.language ?? 'it'}
          role="lobby"
          onCreate={(data, options) => onCreateCharacter(campaign.id, data, options)}
          onClose={() => setShowCreator(false)}
        />
      )}
    </div>
  );
};
