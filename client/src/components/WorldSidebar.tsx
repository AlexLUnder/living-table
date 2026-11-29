import React, { useEffect, useState } from 'react';
import {
  BookOpen,
  Copy,
  Download,
  Edit3,
  ExternalLink,
  Eye,
  ImagePlus,
  Loader2,
  Lock,
  MapPin,
  MessageSquare,
  Mic,
  Music,
  Palette,
  Plus,
  Radio,
  Save,
  Sliders,
  Trash2,
  Tv,
  Upload,
  UserPlus,
  Users,
  Volume2,
} from 'lucide-react';
import type {
  AudioAmbience,
  AudioLibrary,
  AudioMode,
  AudioMusic,
  AudioSfx,
  CampaignSnapshot,
  Character,
  ChatMessage,
  InPersonMicMode,
  Npc,
  SessionMode,
  SpatialAudioCue,
  TableAudioOutput,
} from '../types';
import type { InspectTarget } from './EntityInspectModal';

interface WorldSidebarProps {
  snapshot: CampaignSnapshot;
  audioLibrary: AudioLibrary;
  audioSuggestion: { music: AudioMusic; ambience: AudioAmbience; reason: string } | null;
  generatingScene: boolean;
  generatingPortraitKey: string | null;
  tvConnected: boolean;
  viewingLocationId?: number | null;
  onPublishLocationLive?: (locationId: number) => void;
  channelVolumes: { master: number; music: number; ambience: number; sfx: number };
  onChannelVolumesChange: (patch: {
    master?: number;
    music?: number;
    ambience?: number;
    sfx?: number;
  }) => void;
  onOpenTvView: () => void;
  onUpdateSessionSettings: (patch: {
    sessionMode?: SessionMode;
    tableAudioOutput?: TableAudioOutput;
    inPersonMicMode?: InPersonMicMode;
  }) => void;
  onSwitchLocation: (locationId: number) => void;
  onGenerateSceneImage: () => void;
  onCreateLocation: (name: string, description: string) => void;
  onDeleteLocation: (locationId: number) => void;
  onUpdateStyle: (stylePrompt: string, loraName: string, dmPin?: string) => void;
  onSaveDmNotes: (dmNotes: string) => void;
  onGeneratePortrait: (entityType: 'pc' | 'npc', entityId: number) => void;
  onInspectEntity: (target: InspectTarget) => void;
  onEditCharacter: (pc: Character) => void;
  onEditNpc: (npc: Npc) => void;
  onSpeakNpc: (npc: Npc, text: string) => void;
  onCreateNpc: (data: { name: string; role: string; personality: string; secrets: string }) => void;
  onDeleteNpc: (npcId: number) => void;
  onCreateCharacter: (data: { name: string; race: string; charClass: string; maxHp: number; ac: number }) => void;
  onOpenCharacterCreator?: () => void;
  onDeleteCharacter: (characterId: number) => void;
  onUpdateNpcAttitude: (npcId: number, pcId: number, delta: number) => void;
  onAddPlotThread: (title: string, description: string) => void;
  onDeletePlotThread: (threadId: number) => void;
  onAudioOverride: (patch: {
    mode?: AudioMode;
    music?: AudioMusic;
    ambience?: AudioAmbience;
    secondaryAmbience?: AudioAmbience;
    sfx?: AudioSfx;
  }) => void;
  onAcceptAudioSuggestion: () => void;
  onUploadAudio: (category: 'music' | 'ambience' | 'sfx', slot: string, file: File) => void;
  onDeleteAudio: (category: 'music' | 'ambience' | 'sfx', slot: string) => void;
  onSendSpatialCue: (cue: Omit<SpatialAudioCue, 'id' | 'campaignId'>) => Promise<void>;
}

const MUSICS: AudioMusic[] = [
  'calm',
  'tavern',
  'village',
  'mystery',
  'stealth',
  'tension',
  'dungeon',
  'combat',
  'boss',
  'victory',
  'sad',
];
const AMBIENCES: AudioAmbience[] = [
  'none',
  'rain',
  'storm',
  'fireplace',
  'forest_night',
  'dungeon_drips',
  'cave_echo',
  'tavern_murmur',
  'crowd',
  'market',
  'sea_waves',
  'wind',
];
const SFXS: Array<{ id: AudioSfx; label: string }> = [
  { id: 'thunder', label: 'Tuono' },
  { id: 'door_creak', label: 'Porta' },
  { id: 'sword_clash', label: 'Lame' },
  { id: 'arrow_shot', label: 'Freccia' },
  { id: 'fireball', label: 'Esplosione' },
  { id: 'magic_cast', label: 'Magia' },
  { id: 'monster_roar', label: 'Ruggito' },
  { id: 'footsteps', label: 'Passi' },
  { id: 'whisper_eerie', label: 'Sussurro' },
  { id: 'heartbeat', label: 'Battito' },
  { id: 'bell_toll', label: 'Campana' },
  { id: 'coins', label: 'Monete' },
  { id: 'glass_break', label: 'Vetri' },
  { id: 'horn_war', label: 'Corno' },
  { id: 'evil_laugh', label: 'Risata' },
  { id: 'blind_drop', label: 'Colpo' },
];

const STYLE_PRESETS: Array<{ label: string; prompt: string }> = [
  {
    label: 'High Fantasy Luminoso',
    prompt: 'vibrant high fantasy digital painting, warm golden sunlight, clear details, painterly brushwork',
  },
  {
    label: 'Dark Gotico',
    prompt: 'dark fantasy oil painting, moody chiaroscuro candlelight, gritty medieval gothic atmosphere, rich textures',
  },
  {
    label: 'Acquerello Epico',
    prompt: 'epic fantasy watercolor and ink illustration, airy lighting, hand-painted storybook style, clean linework',
  },
  {
    label: 'Cinematografico',
    prompt: 'cinematic fantasy concept art, dramatic volumetric lighting, sharp depth, realistic materials',
  },
];

export const WorldSidebar: React.FC<WorldSidebarProps> = ({
  snapshot,
  audioLibrary,
  audioSuggestion,
  generatingScene,
  generatingPortraitKey,
  tvConnected,
  viewingLocationId,
  onPublishLocationLive,
  channelVolumes,
  onChannelVolumesChange,
  onOpenTvView,
  onUpdateSessionSettings,
  onSwitchLocation,
  onGenerateSceneImage,
  onCreateLocation,
  onDeleteLocation,
  onUpdateStyle,
  onSaveDmNotes,
  onGeneratePortrait,
  onInspectEntity,
  onEditCharacter,
  onEditNpc,
  onSpeakNpc,
  onCreateNpc,
  onDeleteNpc,
  onCreateCharacter,
  onOpenCharacterCreator,
  onDeleteCharacter,
  onUpdateNpcAttitude,
  onAddPlotThread,
  onDeletePlotThread,
  onAudioOverride,
  onAcceptAudioSuggestion,
  onUploadAudio,
  onDeleteAudio,
  onSendSpatialCue,
}) => {
  const [tab, setTab] = useState<'scene' | 'graph' | 'audio' | 'log'>('scene');
  const [threadTitle, setThreadTitle] = useState('');
  const [threadDesc, setThreadDesc] = useState('');
  const [npcSpeechById, setNpcSpeechById] = useState<Record<number, string>>({});

  // Stile Visivo, LoRA & PIN DM + Appunti DM
  const [showStyleBox, setShowStyleBox] = useState(false);
  const [stylePrompt, setStylePrompt] = useState(snapshot.campaign.stylePrompt);
  const [loraName, setLoraName] = useState(snapshot.campaign.loraName);
  const [dmPinInput, setDmPinInput] = useState('');
  const [dmNotes, setDmNotes] = useState(snapshot.campaign.dmNotes ?? '');
  const [spatialTargetIds, setSpatialTargetIds] = useState<number[]>([]);
  const [spatialPlayOnTv, setSpatialPlayOnTv] = useState(true);
  const [spatialTargetVol, setSpatialTargetVol] = useState(0.95);
  const [spatialTvVol, setSpatialTvVol] = useState(0.22);
  const [spatialPan, setSpatialPan] = useState(0);
  const [spatialTtsText, setSpatialTtsText] = useState('');
  const [tvLinkCopied, setTvLinkCopied] = useState(false);
  useEffect(() => {
    setStylePrompt(snapshot.campaign.stylePrompt);
    setLoraName(snapshot.campaign.loraName);
    setDmNotes(snapshot.campaign.dmNotes ?? '');
  }, [
    snapshot.campaign.id,
    snapshot.campaign.stylePrompt,
    snapshot.campaign.loraName,
    snapshot.campaign.dmNotes,
  ]);

  // Creazione rapida Luogo / NPC / PG
  const [showLocForm, setShowLocForm] = useState(false);
  const [locName, setLocName] = useState('');
  const [locDesc, setLocDesc] = useState('');

  const [showNpcForm, setShowNpcForm] = useState(false);
  const [npcName, setNpcName] = useState('');
  const [npcRole, setNpcRole] = useState('');
  const [npcSecret, setNpcSecret] = useState('');

  const [showPcForm, setShowPcForm] = useState(false);
  const [pcName, setPcName] = useState('');
  const [pcRace, setPcRace] = useState('Elfo');
  const [pcClass, setPcClass] = useState('Ranger');

  const handleCreateThread = (e: React.FormEvent) => {
    e.preventDefault();
    if (!threadTitle.trim()) return;
    onAddPlotThread(threadTitle.trim(), threadDesc.trim() || threadTitle.trim());
    setThreadTitle('');
    setThreadDesc('');
  };

  const triggerAudioFilePicker = (category: 'music' | 'ambience' | 'sfx', slot: string) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'audio/*';
    input.onchange = () => {
      const f = input.files?.[0];
      if (f) onUploadAudio(category, slot, f);
    };
    input.click();
  };

  return (
    <aside className="grimoire-panel w-80 xl:w-96 shrink-0 flex flex-col border-r border-slate-800">
      <div className="grid grid-cols-4 border-b border-slate-800 text-[11px] font-semibold">
        {[
          { id: 'scene', label: 'Scena', icon: Users },
          { id: 'graph', label: 'World', icon: BookOpen },
          { id: 'audio', label: 'Audio', icon: Music },
          { id: 'log', label: 'Log', icon: MessageSquare },
        ].map((t) => {
          const Icon = t.icon;
          const active = tab === t.id;
          return (
            <button
              key={t.id}
              onClick={() => setTab(t.id as typeof tab)}
              className={`flex items-center justify-center gap-1 py-3 border-b-2 transition cursor-pointer ${
                active
                  ? 'border-amber-400 text-amber-300 bg-slate-950/50'
                  : 'border-transparent text-slate-400 hover:text-slate-200'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {t.label}
            </button>
          );
        })}
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-4">
        {tab === 'scene' && (
          <>
            {/* Stile Visivo & LoRA */}
            <div className="rounded-xl border border-slate-800 bg-slate-950/75 p-3 space-y-2">
              <button
                onClick={() => setShowStyleBox((v) => !v)}
                className="w-full flex items-center justify-between text-xs font-bold text-slate-200 cursor-pointer"
              >
                <span className="flex items-center gap-1.5 text-amber-300">
                  <Palette className="h-3.5 w-3.5" /> Stile FLUX & LoRA
                </span>
                <span className="text-[10px] text-slate-400">{showStyleBox ? 'Chiudi' : 'Modifica'}</span>
              </button>

              {showStyleBox && (
                <div className="space-y-2 pt-2 border-t border-slate-800/80 text-xs">
                  <div className="flex flex-wrap gap-1">
                    {STYLE_PRESETS.map((p) => (
                      <button
                        key={p.label}
                        type="button"
                        onClick={() => setStylePrompt(p.prompt)}
                        className="rounded bg-slate-800 hover:bg-slate-700 px-2 py-0.5 text-[10px] text-slate-200 cursor-pointer"
                      >
                        {p.label}
                      </button>
                    ))}
                  </div>
                  <textarea
                    rows={2}
                    value={stylePrompt}
                    onChange={(e) => setStylePrompt(e.target.value)}
                    placeholder="Style prompt globale..."
                    className="w-full rounded-lg border border-slate-800 bg-slate-900 p-2 text-[11px] text-slate-100"
                  />
                  <div className="flex gap-1.5">
                    <input
                      value={loraName}
                      onChange={(e) => setLoraName(e.target.value)}
                      placeholder="LoRA (vuoto = disattivata)"
                      className="flex-1 rounded-lg border border-slate-800 bg-slate-900 px-2 py-1 text-[11px] text-slate-100"
                    />
                    <button
                      type="button"
                      onClick={() => setLoraName('')}
                      className="rounded-lg border border-slate-700 px-2 py-1 text-[10px] text-slate-300 hover:text-white cursor-pointer"
                    >
                      Nessuna
                    </button>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Lock className="h-3.5 w-3.5 text-amber-400 shrink-0" />
                    <input
                      type="password"
                      value={dmPinInput}
                      onChange={(e) => setDmPinInput(e.target.value)}
                      placeholder={snapshot.campaign.hasDmPin ? 'Nuovo PIN DM (lascia vuoto per tenere)' : 'Imposta PIN DM (opzionale)'}
                      className="flex-1 rounded-lg border border-slate-800 bg-slate-900 px-2 py-1 text-[11px] text-slate-100"
                    />
                  </div>
                  <div className="flex gap-1.5">
                    <button
                      onClick={() => onUpdateStyle(stylePrompt, loraName, dmPinInput.trim() ? dmPinInput.trim() : undefined)}
                      className="flex-1 rounded-lg bg-amber-500/20 border border-amber-500/40 hover:bg-amber-500/30 py-1.5 text-[11px] font-semibold text-amber-200 cursor-pointer"
                    >
                      Salva Stile &amp; PIN
                    </button>
                    {snapshot.campaign.hasDmPin && (
                      <button
                        type="button"
                        onClick={() => {
                          setDmPinInput('');
                          onUpdateStyle(stylePrompt, loraName, '');
                        }}
                        className="rounded-lg border border-slate-700 px-2 py-1 text-[10px] text-rose-300 hover:text-rose-200 cursor-pointer"
                        title="Rimuovi PIN DM"
                      >
                        Togli PIN
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Luoghi */}
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-1">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-300 flex items-center gap-1.5">
                  <MapPin className="h-3.5 w-3.5 text-amber-400" /> Luoghi
                </h3>
                <div className="flex items-center gap-1.5">
                  <button
                    onClick={() => setShowLocForm((v) => !v)}
                    className="rounded-lg border border-slate-700 bg-slate-950 px-2 py-1 text-[11px] text-slate-300 hover:text-white cursor-pointer"
                    title="Nuovo luogo"
                  >
                    <Plus className="h-3 w-3" />
                  </button>
                  <button
                    onClick={onGenerateSceneImage}
                    disabled={generatingScene}
                    className="inline-flex items-center gap-1 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/40 px-2.5 py-1 text-[11px] font-semibold text-amber-200 cursor-pointer disabled:opacity-50"
                  >
                    {generatingScene ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <ImagePlus className="h-3 w-3" />
                    )}
                    Genera Scena
                  </button>
                </div>
              </div>

              {showLocForm && (
                <div className="rounded-xl border border-slate-800 bg-slate-950 p-2.5 space-y-1.5 text-xs">
                  <input
                    value={locName}
                    onChange={(e) => setLocName(e.target.value)}
                    placeholder="Nome luogo..."
                    className="w-full rounded-lg border border-slate-800 bg-slate-900 px-2 py-1 text-slate-100"
                  />
                  <input
                    value={locDesc}
                    onChange={(e) => setLocDesc(e.target.value)}
                    placeholder="Descrizione atmosferica..."
                    className="w-full rounded-lg border border-slate-800 bg-slate-900 px-2 py-1 text-slate-100"
                  />
                  <button
                    onClick={() => {
                      if (!locName.trim()) return;
                      onCreateLocation(locName.trim(), locDesc.trim());
                      setLocName('');
                      setLocDesc('');
                      setShowLocForm(false);
                    }}
                    className="w-full rounded-lg bg-sky-600 hover:bg-sky-500 py-1 font-semibold text-white cursor-pointer"
                  >
                    Aggiungi Luogo
                  </button>
                </div>
              )}

              <div className="space-y-1.5">
                {snapshot.locations.map((loc) => {
                  const isLive = loc.id === snapshot.campaign.activeLocationId;
                  const isViewing =
                    viewingLocationId !== undefined
                      ? loc.id === viewingLocationId
                      : isLive;
                  return (
                    <div
                      key={loc.id}
                      className={`flex items-start justify-between gap-1.5 rounded-xl border p-2.5 transition ${
                        isViewing
                          ? isLive
                            ? 'border-emerald-500/60 bg-emerald-500/10'
                            : 'border-amber-500/60 bg-amber-500/10'
                          : isLive
                            ? 'border-emerald-500/35 bg-emerald-950/20 hover:border-emerald-400/50'
                            : 'border-slate-800 bg-slate-950/60 hover:border-slate-700'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => onSwitchLocation(loc.id)}
                        className="flex-1 text-left cursor-pointer min-w-0"
                      >
                        <div className="flex items-center gap-1.5">
                          <span className="text-xs font-bold text-slate-100 truncate">{loc.name}</span>
                          {isLive && (
                            <span className="shrink-0 rounded bg-emerald-500/20 border border-emerald-500/40 px-1 py-0.2 text-[9px] font-bold text-emerald-300">
                              LIVE
                            </span>
                          )}
                          {isViewing && !isLive && (
                            <span className="shrink-0 rounded bg-amber-500/20 border border-amber-500/40 px-1 py-0.2 text-[9px] font-bold text-amber-200">
                              ANTEPRIMA
                            </span>
                          )}
                        </div>
                        <div className="mt-0.5 text-[11px] text-slate-400 line-clamp-2">{loc.description}</div>
                      </button>
                      <div className="flex flex-col items-end gap-1 shrink-0">
                        {!isLive && onPublishLocationLive && (
                          <button
                            type="button"
                            onClick={() => onPublishLocationLive(loc.id)}
                            className="inline-flex items-center gap-0.5 rounded bg-emerald-500/15 border border-emerald-500/35 hover:bg-emerald-500/30 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-200 cursor-pointer"
                            title="Manda questo luogo Live a giocatori e TV"
                          >
                            <Radio className="h-2.5 w-2.5" /> Live
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            if (window.confirm(`Eliminare il luogo "${loc.name}"?`)) {
                              onDeleteLocation(loc.id);
                            }
                          }}
                          className="rounded p-1 text-slate-500 hover:bg-slate-800 hover:text-rose-400 cursor-pointer"
                          title="Elimina luogo"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* PG del Party (Ritratti + Crea) */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-300">
                  Party PG ({snapshot.characters.length})
                </h3>
                <button
                  onClick={() => {
                    if (onOpenCharacterCreator) onOpenCharacterCreator();
                    else setShowPcForm((v) => !v);
                  }}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-950 px-2 py-0.5 text-[11px] text-slate-300 hover:text-white cursor-pointer"
                >
                  <UserPlus className="h-3 w-3" /> Nuovo PG
                </button>
              </div>

              {showPcForm && (
                <div className="rounded-xl border border-slate-800 bg-slate-950 p-2.5 space-y-1.5 text-xs">
                  <input
                    value={pcName}
                    onChange={(e) => setPcName(e.target.value)}
                    placeholder="Nome PG..."
                    className="w-full rounded-lg border border-slate-800 bg-slate-900 px-2 py-1 text-slate-100"
                  />
                  <div className="flex gap-1.5">
                    <input
                      value={pcRace}
                      onChange={(e) => setPcRace(e.target.value)}
                      placeholder="Razza"
                      className="w-1/2 rounded-lg border border-slate-800 bg-slate-900 px-2 py-1 text-slate-100"
                    />
                    <input
                      value={pcClass}
                      onChange={(e) => setPcClass(e.target.value)}
                      placeholder="Classe"
                      className="w-1/2 rounded-lg border border-slate-800 bg-slate-900 px-2 py-1 text-slate-100"
                    />
                  </div>
                  <button
                    onClick={() => {
                      if (!pcName.trim()) return;
                      onCreateCharacter({
                        name: pcName.trim(),
                        race: pcRace,
                        charClass: pcClass,
                        maxHp: 28,
                        ac: 15,
                      });
                      setPcName('');
                      setShowPcForm(false);
                    }}
                    className="w-full rounded-lg bg-sky-600 hover:bg-sky-500 py-1 font-semibold text-white cursor-pointer"
                  >
                    Crea PG
                  </button>
                </div>
              )}

              <div className="space-y-1.5">
                {snapshot.characters.map((pc) => (
                  <div
                    key={pc.id}
                    className="flex items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-950/75 px-2.5 py-2 text-xs"
                  >
                    <button
                      type="button"
                      onClick={() => onInspectEntity({ kind: 'pc', data: pc })}
                      className="flex items-center gap-2 min-w-0 text-left hover:opacity-90 cursor-pointer"
                      title="Vedi immagine e scheda completa"
                    >
                      {pc.referenceImagePath ? (
                        <img
                          src={pc.referenceImagePath}
                          alt={pc.name}
                          className="h-7 w-7 rounded-md object-cover border border-slate-700 shrink-0"
                        />
                      ) : (
                        <span className="h-7 w-7 rounded-md bg-sky-500/15 flex items-center justify-center text-[10px] font-bold text-sky-300 shrink-0">
                          {pc.name.slice(0, 2).toUpperCase()}
                        </span>
                      )}
                      <div className="truncate">
                        <div className="font-semibold text-slate-100 truncate">{pc.name}</div>
                        <div className="text-[10px] text-slate-400">{pc.charClass}</div>
                      </div>
                    </button>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        onClick={() => onInspectEntity({ kind: 'pc', data: pc })}
                        className="p-1 text-slate-400 hover:text-sky-300 cursor-pointer"
                        title="Vedi scheda e immagine"
                      >
                        <Eye className="h-3 w-3" />
                      </button>
                      <button
                        onClick={() => onEditCharacter(pc)}
                        className="p-1 text-slate-400 hover:text-amber-300 cursor-pointer"
                        title="Modifica Scheda PG"
                      >
                        <Edit3 className="h-3 w-3" />
                      </button>
                      <button
                        onClick={() => onGeneratePortrait('pc', pc.id)}
                        disabled={generatingPortraitKey === `pc-${pc.id}`}
                        className="rounded bg-slate-800 hover:bg-slate-700 px-2 py-1 text-[10px] text-amber-300 cursor-pointer disabled:opacity-50"
                        title="Genera ritratto FLUX"
                      >
                        {generatingPortraitKey === `pc-${pc.id}` ? '...' : 'Ritratto'}
                      </button>
                      <button
                        onClick={() => onDeleteCharacter(pc.id)}
                        className="p-1 text-slate-500 hover:text-rose-400 cursor-pointer"
                        title="Elimina PG"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* NPC & Segreti */}
            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-300">
                  NPC & Segreti (DM)
                </h3>
                <button
                  onClick={() => setShowNpcForm((v) => !v)}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-950 px-2 py-0.5 text-[11px] text-slate-300 hover:text-white cursor-pointer"
                >
                  <Plus className="h-3 w-3" /> Nuovo NPC
                </button>
              </div>

              {showNpcForm && (
                <div className="rounded-xl border border-slate-800 bg-slate-950 p-2.5 space-y-1.5 text-xs">
                  <input
                    value={npcName}
                    onChange={(e) => setNpcName(e.target.value)}
                    placeholder="Nome NPC..."
                    className="w-full rounded-lg border border-slate-800 bg-slate-900 px-2 py-1 text-slate-100"
                  />
                  <input
                    value={npcRole}
                    onChange={(e) => setNpcRole(e.target.value)}
                    placeholder="Ruolo (es. Mercante)..."
                    className="w-full rounded-lg border border-slate-800 bg-slate-900 px-2 py-1 text-slate-100"
                  />
                  <input
                    value={npcSecret}
                    onChange={(e) => setNpcSecret(e.target.value)}
                    placeholder="Segreto solo DM..."
                    className="w-full rounded-lg border border-slate-800 bg-slate-900 px-2 py-1 text-slate-100"
                  />
                  <button
                    onClick={() => {
                      if (!npcName.trim()) return;
                      onCreateNpc({
                        name: npcName.trim(),
                        role: npcRole.trim(),
                        personality: 'Prudente e attento.',
                        secrets: npcSecret.trim(),
                      });
                      setNpcName('');
                      setNpcRole('');
                      setNpcSecret('');
                      setShowNpcForm(false);
                    }}
                    className="w-full rounded-lg bg-emerald-600 hover:bg-emerald-500 py-1 font-semibold text-white cursor-pointer"
                  >
                    Crea NPC
                  </button>
                </div>
              )}

              {snapshot.npcs.map((npc) => (
                <div
                  key={npc.id}
                  className="rounded-xl border border-slate-800 bg-slate-950/75 p-3 space-y-2"
                >
                  <div className="flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => onInspectEntity({ kind: 'npc', data: npc })}
                      className="flex items-center gap-2 min-w-0 text-left hover:opacity-90 cursor-pointer"
                      title="Vedi immagine e scheda NPC"
                    >
                      {npc.referenceImagePath && (
                        <img
                          src={npc.referenceImagePath}
                          alt={npc.name}
                          className="h-8 w-8 rounded-md object-cover border border-slate-700 shrink-0"
                        />
                      )}
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-slate-100 truncate">{npc.name}</div>
                        <div className="text-[11px] text-slate-400 truncate">{npc.role}</div>
                      </div>
                    </button>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        onClick={() => onInspectEntity({ kind: 'npc', data: npc })}
                        className="p-1 text-slate-400 hover:text-sky-300 cursor-pointer"
                        title="Vedi scheda e immagine"
                      >
                        <Eye className="h-3 w-3" />
                      </button>
                      <button
                        onClick={() => onEditNpc(npc)}
                        className="p-1 text-slate-400 hover:text-amber-300 cursor-pointer"
                        title="Modifica NPC e Voce TTS"
                      >
                        <Edit3 className="h-3 w-3" />
                      </button>
                      <button
                        onClick={() => onGeneratePortrait('npc', npc.id)}
                        disabled={generatingPortraitKey === `npc-${npc.id}`}
                        className="rounded bg-slate-800 hover:bg-slate-700 px-1.5 py-0.5 text-[10px] text-amber-300 cursor-pointer disabled:opacity-50"
                      >
                        {generatingPortraitKey === `npc-${npc.id}` ? '...' : 'Ritratto'}
                      </button>
                      <button
                        onClick={() => onDeleteNpc(npc.id)}
                        className="p-1 text-slate-500 hover:text-rose-400 cursor-pointer"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  </div>
                  <p className="text-[11px] text-slate-300">{npc.personality}</p>
                  {npc.secrets && (
                    <div className="rounded-lg bg-amber-950/30 border border-amber-500/25 px-2.5 py-1.5 text-[11px] text-amber-200/90">
                      <strong>Segreto:</strong> {npc.secrets}
                    </div>
                  )}
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      const text = (npcSpeechById[npc.id] ?? '').trim();
                      if (!text) return;
                      onSpeakNpc(npc, text);
                      setNpcSpeechById((prev) => ({ ...prev, [npc.id]: '' }));
                    }}
                    className="flex gap-1"
                  >
                    <input
                      value={npcSpeechById[npc.id] ?? ''}
                      onChange={(e) =>
                        setNpcSpeechById((prev) => ({ ...prev, [npc.id]: e.target.value }))
                      }
                      placeholder={`Fai parlare ${npc.name.split(' ')[0]} (TTS)...`}
                      className="flex-1 rounded-lg border border-slate-800 bg-slate-900 px-2 py-1 text-[11px] text-slate-100 placeholder:text-slate-500"
                    />
                    <button
                      type="submit"
                      className="rounded-lg border border-amber-500/35 bg-amber-500/15 hover:bg-amber-500/25 px-2 text-amber-300 cursor-pointer"
                      title="Recita battuta al tavolo"
                    >
                      <Volume2 className="h-3 w-3" />
                    </button>
                  </form>
                  <div className="pt-1 border-t border-slate-800/80 space-y-1">
                    {snapshot.characters.map((pc) => {
                      const score = npc.attitudeByPc[String(pc.id)] ?? 0;
                      return (
                        <div key={pc.id} className="flex items-center justify-between text-[11px]">
                          <span className="text-slate-400 truncate max-w-[110px]">{pc.name.split(' ')[0]}</span>
                          <div className="flex items-center gap-1.5">
                            <button
                              onClick={() => onUpdateNpcAttitude(npc.id, pc.id, -10)}
                              className="rounded bg-slate-800 px-1.5 text-rose-300 hover:bg-slate-700 cursor-pointer"
                            >
                              -
                            </button>
                            <span
                              className={`w-8 text-center font-mono ${
                                score > 0 ? 'text-emerald-400' : score < 0 ? 'text-rose-400' : 'text-slate-400'
                              }`}
                            >
                              {score > 0 ? `+${score}` : score}
                            </span>
                            <button
                              onClick={() => onUpdateNpcAttitude(npc.id, pc.id, 10)}
                              className="rounded bg-slate-800 px-1.5 text-emerald-300 hover:bg-slate-700 cursor-pointer"
                            >
                              +
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          </>
        )}

        {tab === 'graph' && (
          <>
            <div className="space-y-2">
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-300">
                Fili Aperti (Carburante Director)
              </h3>
              {snapshot.plotThreads.map((t) => (
                <div
                  key={t.id}
                  className="rounded-xl border border-slate-800 bg-slate-950/75 p-3 space-y-1"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-amber-200">{t.title}</span>
                    <div className="flex items-center gap-1 shrink-0">
                      <span className="rounded bg-rose-500/15 px-1.5 py-0.5 text-[10px] text-rose-300">
                        Urg {t.urgency}/5
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          if (window.confirm(`Eliminare il filo narrativo "${t.title}"?`)) {
                            onDeletePlotThread(t.id);
                          }
                        }}
                        className="rounded p-1 text-slate-500 hover:bg-slate-800 hover:text-rose-400 cursor-pointer"
                        title="Elimina filo narrativo"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  </div>
                  <p className="text-[11px] text-slate-300 leading-relaxed">{t.description}</p>
                </div>
              ))}
              <form onSubmit={handleCreateThread} className="space-y-1.5 pt-1">
                <input
                  value={threadTitle}
                  onChange={(e) => setThreadTitle(e.target.value)}
                  placeholder="Nuovo filo narrativo..."
                  className="w-full rounded-lg border border-slate-800 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:border-amber-500 focus:outline-none"
                />
                <div className="flex gap-1.5">
                  <input
                    value={threadDesc}
                    onChange={(e) => setThreadDesc(e.target.value)}
                    placeholder="Dettagli..."
                    className="flex-1 rounded-lg border border-slate-800 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:border-amber-500 focus:outline-none"
                  />
                  <button
                    type="submit"
                    className="rounded-lg bg-amber-500/20 hover:bg-amber-500/30 px-2.5 text-amber-300 cursor-pointer"
                  >
                    <Plus className="h-4 w-4" />
                  </button>
                </div>
              </form>
            </div>

            <div className="space-y-2 pt-2 border-t border-slate-800">
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-300">
                Timeline Canonica ({snapshot.canonicalEvents.length})
              </h3>
              <div className="space-y-1.5">
                {snapshot.canonicalEvents.map((ev) => (
                  <div
                    key={ev.id}
                    className="rounded-lg border border-slate-800/80 bg-slate-950/60 p-2.5 text-[11px] text-slate-300"
                  >
                    {ev.summary}
                  </div>
                ))}
              </div>
            </div>

            <div className="space-y-2 pt-2 border-t border-slate-800">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-bold uppercase tracking-wider text-amber-300">
                  Taccuino Privato DM
                </h3>
                <a
                  href={`/api/campaigns/${snapshot.campaign.id}/export`}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-950 hover:border-amber-500/50 px-2 py-1 text-[10px] text-slate-200"
                >
                  <Download className="h-3 w-3 text-amber-400" /> Backup JSON
                </a>
              </div>
              <textarea
                rows={4}
                value={dmNotes}
                onChange={(e) => setDmNotes(e.target.value)}
                placeholder="Appunti segreti del DM per la sessione..."
                className="w-full rounded-xl border border-slate-800 bg-slate-950 p-2.5 text-xs text-slate-100 placeholder:text-slate-500 focus:border-amber-500 focus:outline-none"
              />
              <button
                onClick={() => onSaveDmNotes(dmNotes)}
                className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg bg-amber-500/20 border border-amber-500/40 hover:bg-amber-500/30 py-1.5 text-xs font-semibold text-amber-200 cursor-pointer"
              >
                <Save className="h-3.5 w-3.5" /> Salva Appunti DM
              </button>
            </div>
          </>
        )}

        {tab === 'audio' && (
          <div className="space-y-4">
            {/* Modalità Tavolo: Remota vs In Presenza */}
            <div className="rounded-xl border border-slate-800 bg-slate-950/80 p-3 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-bold uppercase tracking-wider text-amber-300 flex items-center gap-1.5">
                  <Radio className="h-3.5 w-3.5" /> Modalità Sessione
                </span>
                <span
                  className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                    tvConnected
                      ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                      : 'bg-slate-800 text-slate-400 border border-slate-700'
                  }`}
                >
                  <Tv className="h-3 w-3" /> {tvConnected ? 'TV ON' : 'TV OFF'}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-1.5">
                {(
                  [
                    { id: 'remote', label: 'Remota (Online)' },
                    { id: 'in_person', label: 'In Presenza (Tavolo)' },
                  ] as Array<{ id: SessionMode; label: string }>
                ).map((modeItem) => (
                  <button
                    key={modeItem.id}
                    type="button"
                    onClick={() => onUpdateSessionSettings({ sessionMode: modeItem.id })}
                    className={`rounded-lg border py-1.5 px-2 text-[11px] font-semibold cursor-pointer ${
                      snapshot.campaign.sessionMode === modeItem.id
                        ? 'border-amber-500 bg-amber-500/20 text-amber-200'
                        : 'border-slate-800 bg-slate-900 text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {modeItem.label}
                  </button>
                ))}
              </div>

              {snapshot.campaign.sessionMode === 'in_person' && (
                <div className="space-y-2 pt-1.5 border-t border-slate-800/80 text-[11px]">
                  <div>
                    <div className="text-[10px] uppercase tracking-wider text-slate-400 mb-1">
                      Audio Globale del Tavolo (giocatori muti)
                    </div>
                    <div className="grid grid-cols-3 gap-1">
                      {(
                        [
                          { id: 'tv', label: 'Solo TV' },
                          { id: 'dm', label: 'PC DM' },
                          { id: 'all', label: 'TV + DM' },
                        ] as Array<{ id: TableAudioOutput; label: string }>
                      ).map((out) => (
                        <button
                          key={out.id}
                          type="button"
                          onClick={() => onUpdateSessionSettings({ tableAudioOutput: out.id })}
                          className={`rounded border py-1 text-[10px] font-semibold cursor-pointer ${
                            snapshot.campaign.tableAudioOutput === out.id
                              ? 'border-fuchsia-400 bg-fuchsia-500/20 text-fuchsia-200'
                              : 'border-slate-800 bg-slate-900 text-slate-400 hover:text-slate-200'
                          }`}
                        >
                          {out.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div>
                    <div className="text-[10px] uppercase tracking-wider text-slate-400 mb-1 flex items-center gap-1">
                      <Mic className="h-3 w-3 text-emerald-400" /> Microfoni in Presenza
                    </div>
                    <div className="grid grid-cols-3 gap-1">
                      {(
                        [
                          { id: 'multi_db', label: 'Multi-dB Auto' },
                          { id: 'ptt_only', label: 'Solo PTT' },
                          { id: 'single_table', label: 'Mic Tavolo' },
                        ] as Array<{ id: InPersonMicMode; label: string }>
                      ).map((mm) => (
                        <button
                          key={mm.id}
                          type="button"
                          onClick={() => onUpdateSessionSettings({ inPersonMicMode: mm.id })}
                          className={`rounded border py-1 text-[10px] font-semibold cursor-pointer ${
                            snapshot.campaign.inPersonMicMode === mm.id
                              ? 'border-emerald-400 bg-emerald-500/20 text-emerald-200'
                              : 'border-slate-800 bg-slate-900 text-slate-400 hover:text-slate-200'
                          }`}
                        >
                          {mm.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              )}

              <div className="flex gap-1.5 pt-1">
                <button
                  type="button"
                  onClick={onOpenTvView}
                  className="flex-1 inline-flex items-center justify-center gap-1 rounded-lg border border-fuchsia-500/40 bg-fuchsia-500/15 hover:bg-fuchsia-500/25 py-1.5 text-[11px] font-semibold text-fuchsia-200 cursor-pointer"
                >
                  <ExternalLink className="h-3 w-3" /> Apri Schermo TV
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const tvUrl = `${window.location.origin}/?view=tv&campaign=${snapshot.campaign.id}`;
                    void navigator.clipboard?.writeText(tvUrl);
                    setTvLinkCopied(true);
                    window.setTimeout(() => setTvLinkCopied(false), 1800);
                  }}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900 hover:border-slate-600 px-2.5 py-1.5 text-[11px] text-slate-200 cursor-pointer"
                  title="Copia URL Schermo TV per browser sul televisore"
                >
                  <Copy className="h-3 w-3" /> {tvLinkCopied ? 'Copiato!' : 'Link TV'}
                </button>
              </div>
            </div>

            {/* Mixer Canali */}
            <div className="rounded-xl border border-slate-800 bg-slate-950/80 p-3 space-y-2">
              <div className="text-[11px] font-bold uppercase tracking-wider text-slate-300 flex items-center gap-1.5">
                <Sliders className="h-3.5 w-3.5 text-sky-400" /> Mixer Canali Audio
              </div>
              {(
                [
                  { key: 'master', label: 'Master', val: channelVolumes.master },
                  { key: 'music', label: 'Musica', val: channelVolumes.music },
                  { key: 'ambience', label: 'Ambiente', val: channelVolumes.ambience },
                  { key: 'sfx', label: 'SFX', val: channelVolumes.sfx },
                ] as const
              ).map((ch) => (
                <div key={ch.key} className="flex items-center gap-2 text-[11px]">
                  <span className="w-16 text-slate-400">{ch.label}</span>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.05}
                    value={ch.val}
                    onChange={(e) => onChannelVolumesChange({ [ch.key]: Number(e.target.value) })}
                    className="flex-1 accent-amber-400 cursor-pointer"
                  />
                  <span className="w-8 text-right font-mono text-[10px] text-slate-300">
                    {Math.round(ch.val * 100)}%
                  </span>
                </div>
              ))}
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-bold uppercase tracking-wider text-slate-300">
                Modalità Regia AI (Gemma 4)
              </label>
              <div className="grid grid-cols-3 gap-1.5">
                {(['auto', 'suggest', 'manual'] as AudioMode[]).map((m) => (
                  <button
                    key={m}
                    onClick={() => onAudioOverride({ mode: m })}
                    className={`rounded-lg border py-1.5 text-xs font-semibold capitalize cursor-pointer ${
                      snapshot.campaign.audioMode === m
                        ? 'border-amber-500 bg-amber-500/20 text-amber-200'
                        : 'border-slate-800 bg-slate-950 text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {m}
                  </button>
                ))}
              </div>
            </div>

            <p className="text-[11px] text-slate-400 leading-snug">
              Usa <Upload className="inline h-3 w-3" /> per caricare i tuoi MP3/OGG/WAV al posto del synth acustico (e <Trash2 className="inline h-3 w-3" /> per tornare al synth).
            </p>

            {audioSuggestion && (
              <div className="rounded-xl border border-sky-500/40 bg-sky-950/25 p-3 space-y-2 text-xs">
                <div className="font-semibold text-sky-300">Suggerimento AI Regia</div>
                <div className="text-slate-200">
                  Musica: <strong>{audioSuggestion.music}</strong> • Ambiente:{' '}
                  <strong>{audioSuggestion.ambience}</strong>
                </div>
                <div className="text-[11px] text-slate-400">{audioSuggestion.reason}</div>
                <button
                  onClick={onAcceptAudioSuggestion}
                  className="w-full rounded-lg bg-sky-600 hover:bg-sky-500 py-1.5 font-semibold text-white cursor-pointer"
                >
                  Applica al Tavolo
                </button>
              </div>
            )}

            <div className="space-y-1.5">
              <label className="text-xs font-bold uppercase tracking-wider text-slate-300">Musica</label>
              <div className="grid grid-cols-2 gap-1.5">
                {MUSICS.map((m) => {
                  const hasFile = Boolean(audioLibrary.music[m]);
                  return (
                    <div key={m} className="flex items-center gap-1">
                      <button
                        onClick={() => onAudioOverride({ music: m })}
                        className={`flex-1 min-w-0 rounded-lg border px-2 py-1.5 text-[11px] capitalize text-left flex items-center justify-between cursor-pointer ${
                          snapshot.campaign.currentMusic === m
                            ? 'border-emerald-500/60 bg-emerald-500/15 text-emerald-300 font-semibold'
                            : 'border-slate-800 bg-slate-950 text-slate-300 hover:border-slate-700'
                        }`}
                      >
                        <span className="truncate">{m}</span>
                        {hasFile && <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 shrink-0" title="File reale caricato" />}
                      </button>
                      <button
                        onClick={() => triggerAudioFilePicker('music', m)}
                        className="rounded-lg border border-slate-800 bg-slate-950 p-1.5 text-slate-400 hover:text-amber-300 cursor-pointer"
                        title={`Carica MP3/OGG per ${m}`}
                      >
                        <Upload className="h-3 w-3" />
                      </button>
                      {hasFile && (
                        <button
                          onClick={() => onDeleteAudio('music', m)}
                          className="rounded-lg border border-slate-800 bg-slate-950 p-1.5 text-slate-500 hover:text-rose-400 cursor-pointer"
                          title={`Rimuovi file custom per ${m}`}
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-bold uppercase tracking-wider text-slate-300">Ambiente Principale</label>
              <div className="grid grid-cols-2 gap-1.5">
                {AMBIENCES.map((a) => {
                  const hasFile = a !== 'none' && Boolean(audioLibrary.ambience[a]);
                  return (
                    <div key={a} className="flex items-center gap-1">
                      <button
                        onClick={() => onAudioOverride({ ambience: a })}
                        className={`flex-1 min-w-0 rounded-lg border px-2 py-1.5 text-[11px] text-left flex items-center justify-between cursor-pointer ${
                          snapshot.campaign.currentAmbience === a
                            ? 'border-sky-500/60 bg-sky-500/15 text-sky-300 font-semibold'
                            : 'border-slate-800 bg-slate-950 text-slate-300 hover:border-slate-700'
                        }`}
                      >
                        <span className="truncate">{a.replace('_', ' ')}</span>
                        {hasFile && <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 shrink-0" title="File reale caricato" />}
                      </button>
                      {a !== 'none' && (
                        <>
                          <button
                            onClick={() => triggerAudioFilePicker('ambience', a)}
                            className="rounded-lg border border-slate-800 bg-slate-950 p-1.5 text-slate-400 hover:text-amber-300 cursor-pointer"
                            title={`Carica MP3/OGG per ${a}`}
                          >
                            <Upload className="h-3 w-3" />
                          </button>
                          {hasFile && (
                            <button
                              onClick={() => onDeleteAudio('ambience', a)}
                              className="rounded-lg border border-slate-800 bg-slate-950 p-1.5 text-slate-500 hover:text-rose-400 cursor-pointer"
                              title={`Rimuovi file custom per ${a}`}
                            >
                              <Trash2 className="h-3 w-3" />
                            </button>
                          )}
                        </>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* Secondo Layer Ambiente sovrapposto */}
              <div className="pt-1 flex items-center gap-2 text-[11px]">
                <span className="text-slate-400 shrink-0">Layer 2:</span>
                <select
                  value={snapshot.campaign.secondaryAmbience ?? 'none'}
                  onChange={(e) => onAudioOverride({ secondaryAmbience: e.target.value as AudioAmbience })}
                  className="flex-1 rounded-lg border border-slate-800 bg-slate-950 px-2 py-1 text-xs text-slate-200"
                >
                  {AMBIENCES.map((a) => (
                    <option key={a} value={a}>
                      {a === 'none' ? 'Nessuno' : a.replace('_', ' ')}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-bold uppercase tracking-wider text-slate-300 flex items-center gap-1.5">
                <Volume2 className="h-3.5 w-3.5" /> SFX Istantanei (Tavolo)
              </label>
              <div className="grid grid-cols-2 gap-1.5">
                {SFXS.map((s) => {
                  const hasFile = Boolean(audioLibrary.sfx[s.id]);
                  return (
                    <div key={s.id} className="flex items-center gap-1">
                      <button
                        onClick={() => onAudioOverride({ sfx: s.id })}
                        className="flex-1 min-w-0 rounded-lg border border-slate-800 bg-slate-950 hover:border-amber-500/50 hover:text-amber-300 px-2 py-1.5 text-[11px] text-slate-300 flex items-center justify-between cursor-pointer"
                      >
                        <span className="truncate">{s.label}</span>
                        {hasFile && <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 shrink-0" />}
                      </button>
                      <button
                        onClick={() => triggerAudioFilePicker('sfx', s.id)}
                        className="rounded-lg border border-slate-800 bg-slate-950 p-1.5 text-slate-400 hover:text-amber-300 cursor-pointer"
                        title={`Carica MP3/OGG per ${s.label}`}
                      >
                        <Upload className="h-3 w-3" />
                      </button>
                      {hasFile && (
                        <button
                          onClick={() => onDeleteAudio('sfx', s.id)}
                          className="rounded-lg border border-slate-800 bg-slate-950 p-1.5 text-slate-500 hover:text-rose-400 cursor-pointer"
                          title={`Rimuovi file custom per ${s.label}`}
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Audio 3D / Teatrale verso postazioni giocatori */}
            <div className="rounded-xl border border-violet-500/35 bg-violet-950/15 p-3 space-y-2.5">
              <div className="text-[11px] font-bold uppercase tracking-wider text-violet-300">
                Audio 3D / Teatrale (Postazioni PG)
              </div>
              <p className="text-[10px] text-slate-400 leading-snug">
                Invia un suono o un sussurro solo al telefono dei giocatori selezionati (con eventuale eco leggero sulla TV).
              </p>

              <div className="flex flex-wrap gap-1.5">
                {snapshot.characters.map((pc) => {
                  const selected = spatialTargetIds.includes(pc.id);
                  return (
                    <button
                      key={pc.id}
                      type="button"
                      onClick={() =>
                        setSpatialTargetIds((prev) =>
                          prev.includes(pc.id) ? prev.filter((id) => id !== pc.id) : [...prev, pc.id]
                        )
                      }
                      className={`rounded-full border px-2.5 py-1 text-[10px] font-semibold cursor-pointer ${
                        selected
                          ? 'border-violet-400 bg-violet-500/25 text-violet-100'
                          : 'border-slate-700 bg-slate-900 text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {pc.name}
                    </button>
                  );
                })}
              </div>

              <div className="space-y-1 text-[10px] text-slate-300">
                <label className="flex items-center justify-between gap-2 cursor-pointer">
                  <span>Eco leggero anche su TV</span>
                  <input
                    type="checkbox"
                    checked={spatialPlayOnTv}
                    onChange={(e) => setSpatialPlayOnTv(e.target.checked)}
                    className="accent-violet-400"
                  />
                </label>
                <div className="flex items-center gap-2">
                  <span className="w-20 text-slate-400">Vol. PG ({Math.round(spatialTargetVol * 100)}%)</span>
                  <input
                    type="range"
                    min={0.1}
                    max={1}
                    step={0.05}
                    value={spatialTargetVol}
                    onChange={(e) => setSpatialTargetVol(Number(e.target.value))}
                    className="flex-1 accent-violet-400"
                  />
                </div>
                {spatialPlayOnTv && (
                  <div className="flex items-center gap-2">
                    <span className="w-20 text-slate-400">Vol. TV ({Math.round(spatialTvVol * 100)}%)</span>
                    <input
                      type="range"
                      min={0.05}
                      max={1}
                      step={0.05}
                      value={spatialTvVol}
                      onChange={(e) => setSpatialTvVol(Number(e.target.value))}
                      className="flex-1 accent-fuchsia-400"
                    />
                  </div>
                )}
                <div className="flex items-center gap-2">
                  <span className="w-20 text-slate-400">Pan Stereo ({spatialPan.toFixed(1)})</span>
                  <input
                    type="range"
                    min={-1}
                    max={1}
                    step={0.1}
                    value={spatialPan}
                    onChange={(e) => setSpatialPan(Number(e.target.value))}
                    className="flex-1 accent-sky-400"
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-1">
                {(
                  [
                    { id: 'whisper_eerie', label: 'Sussurro' },
                    { id: 'footsteps', label: 'Passi' },
                    { id: 'door_creak', label: 'Scricchiolio' },
                    { id: 'heartbeat', label: 'Battito' },
                    { id: 'bell_toll', label: 'Campana' },
                    { id: 'evil_laugh', label: 'Risata' },
                  ] as Array<{ id: AudioSfx; label: string }>
                ).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    disabled={spatialTargetIds.length === 0 && !spatialPlayOnTv}
                    onClick={() =>
                      void onSendSpatialCue({
                        kind: 'sfx',
                        sfx: item.id,
                        targetCharacterIds: spatialTargetIds,
                        playOnTv: spatialPlayOnTv,
                        tvVolume: spatialTvVol,
                        targetVolume: spatialTargetVol,
                        pan: spatialPan,
                        label: item.label,
                      })
                    }
                    className="rounded border border-violet-500/35 bg-slate-900/80 hover:bg-violet-500/20 py-1 text-[10px] font-semibold text-violet-200 cursor-pointer disabled:opacity-40"
                  >
                    {item.label}
                  </button>
                ))}
              </div>

              <div className="grid grid-cols-2 gap-1">
                {(
                  [
                    { id: 'tavern_murmur', label: '8s Chiacchiericcio' },
                    { id: 'crowd', label: '8s Folla vicina' },
                    { id: 'wind', label: '8s Folata vento' },
                    { id: 'cave_echo', label: '8s Eco grotta' },
                  ] as Array<{ id: AudioAmbience; label: string }>
                ).map((burst) => (
                  <button
                    key={burst.id}
                    type="button"
                    disabled={spatialTargetIds.length === 0 && !spatialPlayOnTv}
                    onClick={() =>
                      void onSendSpatialCue({
                        kind: 'ambience_burst',
                        ambience: burst.id,
                        durationMs: 8000,
                        targetCharacterIds: spatialTargetIds,
                        playOnTv: spatialPlayOnTv,
                        tvVolume: spatialTvVol,
                        targetVolume: spatialTargetVol,
                        pan: spatialPan,
                        label: burst.label,
                      })
                    }
                    className="rounded border border-sky-500/30 bg-slate-900/80 hover:bg-sky-500/20 py-1 text-[10px] font-semibold text-sky-200 cursor-pointer disabled:opacity-40"
                  >
                    {burst.label}
                  </button>
                ))}
              </div>

              <div className="flex gap-1.5">
                <input
                  value={spatialTtsText}
                  onChange={(e) => setSpatialTtsText(e.target.value)}
                  placeholder="Sussurro TTS mirato..."
                  className="flex-1 rounded-lg border border-slate-800 bg-slate-900 px-2 py-1 text-[11px] text-slate-100"
                />
                <button
                  type="button"
                  disabled={!spatialTtsText.trim() || (spatialTargetIds.length === 0 && !spatialPlayOnTv)}
                  onClick={async () => {
                    const txt = spatialTtsText.trim();
                    if (!txt) return;
                    setSpatialTtsText('');
                    await onSendSpatialCue({
                      kind: 'tts',
                      ttsText: txt,
                      speakerName: 'Sussurro',
                      voiceId: 'npc_raspy',
                      targetCharacterIds: spatialTargetIds,
                      playOnTv: spatialPlayOnTv,
                      tvVolume: spatialTvVol,
                      targetVolume: spatialTargetVol,
                      pan: spatialPan,
                      label: 'Sussurro TTS',
                    });
                  }}
                  className="rounded-lg bg-violet-600 hover:bg-violet-500 disabled:opacity-40 px-2.5 py-1 text-[10px] font-bold text-white cursor-pointer"
                >
                  Invia
                </button>
              </div>
            </div>
          </div>
        )}

        {tab === 'log' && (
          <div className="space-y-2">
            {snapshot.messages.map((m: ChatMessage) => {
              const isWhisper = Boolean(m.metadata?.isWhisper);
              const isSecretDm = Boolean(m.metadata?.secretDm);
              return (
                <div
                  key={m.id}
                  className={`rounded-xl border p-2.5 text-xs ${
                    isSecretDm
                      ? 'border-amber-400/50 bg-amber-950/35'
                      : isWhisper
                        ? 'border-violet-500/50 bg-violet-950/30'
                        : m.source === 'director'
                          ? 'border-rose-500/40 bg-rose-950/20'
                          : m.source === 'dice'
                            ? 'border-amber-500/30 bg-amber-950/15'
                            : m.source === 'voice'
                              ? 'border-emerald-500/25 bg-emerald-950/10'
                              : 'border-slate-800 bg-slate-950/70'
                  }`}
                >
                  <div className="flex items-center justify-between text-[10px] text-slate-400 mb-1">
                    <span className="font-bold text-slate-200">
                      {m.senderName}
                      {isWhisper && (
                        <span className="ml-1.5 text-violet-300">
                          → {String(m.metadata?.whisperToName ?? 'Privato')}
                        </span>
                      )}
                    </span>
                    <span className="uppercase">
                      {isSecretDm ? 'SEGRETO DM' : isWhisper ? 'SUSSURRO' : m.source}
                    </span>
                  </div>
                  <div className="text-slate-200 leading-relaxed">{m.content}</div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </aside>
  );
};
