import React, { useState } from 'react';
import {
  Crown,
  Cpu,
  HardDrive,
  Loader2,
  Lock,
  Mic,
  Palette,
  Plus,
  Settings,
  Shield,
  Sparkles,
  Trash2,
  Tv,
  UserPlus,
  Users,
} from 'lucide-react';
import type { Campaign, Character, Language, NodeHealth, Role } from '../types';
import { useI18n } from '../i18n';
import { LanguageToggle } from '../i18n/LanguageToggle';
import { CharacterCreatorModal, type CreateCharacterPayload } from './CharacterCreatorModal';

interface LobbyProps {
  campaigns: Campaign[];
  selectedCampaignId: number;
  characters: Character[];
  health: NodeHealth | null;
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
  onVerifyDmPin: (campaignId: number, pin: string) => Promise<boolean>;
  onJoin: (role: Role, character: Character | null) => void;
  onOpenAiSettings?: () => void;
}

function HealthPill({ online, label, detail }: { online: boolean; label: string; detail: string }) {
  return (
    <div
      title={detail}
      className="flex items-center gap-2 rounded-lg border border-slate-800 bg-slate-900/80 px-3 py-2 text-xs"
    >
      <span className={`h-2.5 w-2.5 rounded-full ${online ? 'bg-emerald-400 shadow-[0_0_8px_#34d399]' : 'bg-amber-400/80'}`} />
      <div>
        <div className="font-medium text-slate-200">{label}</div>
        <div className="text-[11px] text-slate-400">{detail}</div>
      </div>
    </div>
  );
}

export const Lobby: React.FC<LobbyProps> = ({
  campaigns,
  selectedCampaignId,
  characters,
  health,
  onSelectCampaign,
  onCreateCampaign,
  onDeleteCampaign,
  onCreateCharacter,
  onDeleteCharacter,
  onSeedStarterParty,
  onVerifyDmPin,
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

  const [askingPin, setAskingPin] = useState(false);
  const [pinInput, setPinInput] = useState('');
  const [pinError, setPinError] = useState('');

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

  const handleDmClick = () => {
    if (campaign?.hasDmPin) {
      setAskingPin(true);
      setPinError('');
      return;
    }
    onJoin('dm', null);
  };

  const submitPin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!campaign) return;
    const ok = await onVerifyDmPin(campaign.id, pinInput);
    if (ok) {
      setAskingPin(false);
      setPinInput('');
      setPinError('');
      onJoin('dm', null);
    } else {
      setPinError(t('lobby.pinWrong'));
    }
  };

  return (
    <div className="min-h-screen bg-[radial-gradient(ellipse_at_top,_rgba(245,158,11,0.09),_#07090f_60%)] text-slate-100 flex flex-col items-center justify-center p-6">
      <div className="w-full max-w-5xl space-y-6">
        <div className="grimoire-panel rounded-2xl border border-amber-500/25 p-6 md:p-8 shadow-2xl">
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
                <HardDrive className="h-4 w-4" /> {health?.architectureLabel ?? 'local server + GPU node 4090'}
              </div>
              <div className="mt-2 flex items-center justify-end gap-2">
              <LanguageToggle />
              {onOpenAiSettings && (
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

          {/* Selettore Campagna + Nuova Campagna */}
          <div className="mt-5 flex flex-wrap items-center gap-2">
            {campaigns.map((c) => (
              <button
                key={c.id}
                onClick={() => {
                  setAskingPin(false);
                  onSelectCampaign(c.id);
                }}
                className={`rounded-lg border px-3 py-1.5 text-xs font-semibold transition cursor-pointer ${
                  c.id === campaign?.id
                    ? 'border-amber-400 bg-amber-500/20 text-amber-200'
                    : 'border-slate-800 bg-slate-950/70 text-slate-400 hover:text-slate-200'
                }`}
              >
                {c.title}
              </button>
            ))}
            <button
              onClick={() => {
                setNewLanguage(lang);
                setCreating((v) => !v);
              }}
              className="inline-flex items-center gap-1 rounded-lg border border-dashed border-slate-700 px-3 py-1.5 text-xs text-slate-300 hover:border-amber-400 hover:text-amber-300 cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" /> {t('lobby.newCampaign')}
            </button>
            {campaigns.length > 1 && campaign && (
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

          {creating && (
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
            <div className="mt-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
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
          <div className="flex flex-col justify-between rounded-2xl border border-amber-500/40 bg-gradient-to-b from-amber-950/30 to-slate-900 p-6 text-left">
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

            {askingPin ? (
              <form onSubmit={(e) => void submitPin(e)} className="mt-5 pt-4 border-t border-slate-800/80 space-y-2 text-xs">
                <div className="text-amber-200 font-semibold">{t('lobby.enterDmPin')}</div>
                <div className="flex gap-2">
                  <input
                    type="password"
                    autoFocus
                    value={pinInput}
                    onChange={(e) => setPinInput(e.target.value)}
                    placeholder={t('lobby.dmPinPlaceholder')}
                    className="flex-1 rounded-lg border border-amber-500/40 bg-slate-950 px-3 py-2 text-slate-100"
                  />
                  <button
                    type="submit"
                    className="rounded-lg bg-amber-500 hover:bg-amber-400 px-3 py-2 font-bold text-slate-950 cursor-pointer"
                  >
                    {t('lobby.enter')}
                  </button>
                </div>
                {pinError && <div className="text-rose-400 font-semibold">{pinError}</div>}
              </form>
            ) : (
              <button
                onClick={handleDmClick}
                className="mt-6 flex items-center justify-between border-t border-slate-800/80 pt-4 text-sm font-semibold text-amber-300 hover:text-amber-200 cursor-pointer"
              >
                <span>{t('lobby.openDmBooth')}</span>
                <span>→</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => onJoin('tv', null)}
              className="mt-3 flex items-center justify-between rounded-xl border border-fuchsia-500/35 bg-fuchsia-500/10 hover:bg-fuchsia-500/20 px-3 py-2 text-xs font-semibold text-fuchsia-200 cursor-pointer"
              title={t('lobby.openTvTitle')}
            >
              <span className="inline-flex items-center gap-1.5">
                <Tv className="h-4 w-4" /> {t('lobby.openTv')}
              </span>
              <span>→</span>
            </button>
          </div>

          {/* Cards Giocatori */}
          <div className="lg:col-span-2 rounded-2xl border border-slate-800 bg-slate-900/70 p-6">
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
                    onClick={() => setShowCreator(true)}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-sky-500/45 bg-sky-500/15 hover:bg-sky-500/25 px-3 py-1.5 text-xs font-semibold text-sky-200 cursor-pointer"
                  >
                    <UserPlus className="h-3.5 w-3.5" /> {t('lobby.newPc')}
                  </button>
                )}
              </div>
            </div>

            {characters.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-700 bg-slate-950/50 p-6 text-center space-y-4">
                <p className="text-xs text-slate-300 leading-relaxed max-w-md mx-auto">
                  {t('lobby.noCharacters')}
                </p>
                {campaign && (
                  <div className="flex flex-wrap items-center justify-center gap-3">
                    <button
                      type="button"
                      onClick={() => setShowCreator(true)}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-sky-500 hover:bg-sky-400 px-4 py-2 text-xs font-bold text-slate-950 cursor-pointer"
                    >
                      <UserPlus className="h-4 w-4" /> {t('lobby.createCharacter')}
                    </button>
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
                  </div>
                )}
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                {characters.map((pc) => (
                  <div
                    key={pc.id}
                    onClick={() => onJoin('player', pc)}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        onJoin('player', pc);
                      }
                    }}
                    className="group relative flex flex-col justify-between rounded-xl border border-slate-800 bg-slate-950/75 p-4 text-left transition hover:border-sky-400/60 hover:bg-slate-900 cursor-pointer"
                  >
                    <div>
                      <div className="flex items-center justify-between gap-2">
                        {pc.referenceImagePath ? (
                          <img
                            src={pc.referenceImagePath}
                            alt={pc.name}
                            className="h-10 w-10 rounded-lg object-cover border border-slate-700"
                          />
                        ) : (
                          <span className="inline-flex h-9 w-9 items-center justify-center rounded-lg bg-sky-500/15 font-bold text-sky-300">
                            {pc.name.slice(0, 2).toUpperCase()}
                          </span>
                        )}
                        <div className="flex items-center gap-1.5">
                          <span className="inline-flex items-center gap-1 text-xs text-slate-400">
                            <Shield className="h-3.5 w-3.5 text-slate-400" /> {t('common.acValue', { ac: pc.ac })}
                          </span>
                          <button
                            type="button"
                            onClick={async (e) => {
                              e.stopPropagation();
                              if (window.confirm(t('lobby.deleteCharacterConfirm', { name: pc.name }))) {
                                await onDeleteCharacter(pc.id);
                              }
                            }}
                            className="rounded p-1 text-slate-500 hover:bg-slate-800 hover:text-rose-400 cursor-pointer opacity-70 group-hover:opacity-100"
                            title={t('lobby.deleteCharacterTitle', { name: pc.name })}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                      <h3 className="mt-3 font-bold text-slate-100 group-hover:text-sky-200">{pc.name}</h3>
                      <p className="text-xs text-slate-400">
                        {t('common.raceClassLevel', { race: pc.race, charClass: pc.charClass, level: pc.level })}
                      </p>
                      <p className="mt-2 line-clamp-2 text-[11px] text-slate-400 italic">"{pc.traits}"</p>
                    </div>

                    <div className="mt-4 pt-3 border-t border-slate-800/80 flex items-center justify-between text-xs">
                      <span className="text-emerald-400 font-medium">
                        {t('common.hpValue', { hp: pc.hp, maxHp: pc.maxHp })}
                      </span>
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
