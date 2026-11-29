import React from 'react';
import { Eye, Flame, Grid, ImageIcon, Loader2, Sparkles, Volume2, X } from 'lucide-react';
import type {
  BlindDropDmAnchor,
  BlindDropPublic,
  CampaignMonster,
  Character,
  CombatEntry,
  Location,
  MapAoeTemplate,
  MapToken,
  Role,
  StageMode,
} from '../types';
import { CombatRibbon } from './CombatRibbon';
import { TacticalMap } from './TacticalMap';

interface StageProps {
  role: Role;
  activeCharacterId: number | null;
  location: Location | null;
  stageMode: StageMode;
  stageImageUrl: string | null;
  characters: Character[];
  tokens: MapToken[];
  campaignMonsters: CampaignMonster[];
  combatActive: boolean;
  combatRound: number;
  combatTurnIndex: number;
  combatEntries: CombatEntry[];
  aoeTemplate: MapAoeTemplate | null;
  speakingIds: Set<number>;
  blindDrop: BlindDropPublic | null;
  dmAnchor: BlindDropDmAnchor | null;
  mapPing: { locationId: number; x: number; y: number; color: string; senderName: string; ts: number } | null;
  generatingMap: boolean;
  onDismissBlindDrop: () => void;
  onChangeStageMode: (mode: StageMode) => void;
  onMoveToken: (tokenId: number, x: number, y: number) => void;
  onCreateToken: (data: {
    label: string;
    hp: number;
    ac: number;
    sizeCells: number;
    color: string;
    hiddenFromPlayers: boolean;
    addToCombat: boolean;
  }) => void;
  onUpdateToken: (tokenId: number, patch: { hp?: number; hiddenFromPlayers?: boolean }) => void;
  onDeleteToken: (tokenId: number) => void;
  onUpdateFog: (fogEnabled: boolean, fogRevealed: string[]) => void;
  onUpdateGrid: (gridCols: number, gridRows: number) => void;
  onGenerateMap: () => void;
  onUploadMap: (file: File) => void;
  onPingMap: (x: number, y: number) => void;
  onBringParty: () => void;
  onUpdateAoe: (aoe: MapAoeTemplate | null) => void;
  onStartCombat: () => void;
  onNextCombatTurn: () => void;
  onEndCombat: () => void;
  onAddReinforcement: (data: {
    name: string;
    hp: number;
    ac: number;
    initiative?: number;
    hiddenFromPlayers: boolean;
  }) => void;
  onUpdateCombatEntry: (
    entryId: number,
    patch: { initiative?: number; hp?: number; conditions?: string[]; hiddenFromPlayers?: boolean }
  ) => void;
  onSpeakBlindDrop: (text: string) => void;
}

export const Stage: React.FC<StageProps> = ({
  role,
  activeCharacterId,
  location,
  stageMode,
  stageImageUrl,
  characters,
  tokens,
  campaignMonsters,
  combatActive,
  combatRound,
  combatTurnIndex,
  combatEntries,
  aoeTemplate,
  speakingIds,
  blindDrop,
  dmAnchor,
  mapPing,
  generatingMap,
  onDismissBlindDrop,
  onChangeStageMode,
  onMoveToken,
  onCreateToken,
  onUpdateToken,
  onDeleteToken,
  onUpdateFog,
  onUpdateGrid,
  onGenerateMap,
  onUploadMap,
  onPingMap,
  onBringParty,
  onUpdateAoe,
  onStartCombat,
  onNextCombatTurn,
  onEndCombat,
  onAddReinforcement,
  onUpdateCombatEntry,
  onSpeakBlindDrop,
}) => {
  const activeImg = blindDrop?.imageUrl ?? stageImageUrl ?? location?.imageUrl ?? null;
  const activeCombatant =
    combatActive && combatEntries.length > 0
      ? combatEntries[combatTurnIndex % combatEntries.length]
      : null;

  return (
    <div className="relative flex-1 flex flex-col overflow-hidden bg-[#07090f] border-x border-slate-800/80">
      {/* Header Stage */}
      <div className="z-10 flex items-center justify-between border-b border-slate-800/80 bg-[#0b101b]/90 backdrop-blur px-4 py-2.5">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-amber-400">
              {stageMode === 'scene' ? 'Teatro della Mente' : 'Mappa Tattica 2D'}
            </span>
            <span className="text-slate-600">•</span>
            <h2 className="font-display truncate text-sm font-bold text-slate-100">
              {location?.name ?? 'Scena Aperta'}
            </h2>
          </div>
          {location?.description && (
            <p className="truncate text-xs text-slate-400">{location.description}</p>
          )}
        </div>

        {role === 'dm' && (
          <div className="flex items-center rounded-lg border border-slate-800 bg-slate-950 p-0.5 text-xs">
            <button
              onClick={() => onChangeStageMode('scene')}
              className={`flex items-center gap-1.5 rounded-md px-2.5 py-1 transition cursor-pointer ${
                stageMode === 'scene'
                  ? 'bg-amber-500/20 text-amber-300 font-semibold'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Eye className="h-3.5 w-3.5" /> Scena
            </button>
            <button
              onClick={() => onChangeStageMode('map')}
              className={`flex items-center gap-1.5 rounded-md px-2.5 py-1 transition cursor-pointer ${
                stageMode === 'map'
                  ? 'bg-sky-500/20 text-sky-300 font-semibold'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Grid className="h-3.5 w-3.5" /> Mappa
            </button>
          </div>
        )}
      </div>

      {/* Combat Initiative Ribbon */}
      {combatActive && (
        <CombatRibbon
          role={role}
          round={combatRound}
          turnIndex={combatTurnIndex}
          entries={combatEntries}
          onNextTurn={onNextCombatTurn}
          onEndCombat={onEndCombat}
          onAddReinforcement={onAddReinforcement}
          onUpdateEntry={onUpdateCombatEntry}
        />
      )}

      {/* Main Visual Area */}
      <div className="relative flex-1 overflow-hidden flex flex-col bg-gradient-to-b from-slate-900 to-[#07090f]">
        {stageMode === 'map' ? (
          <TacticalMap
            role={role}
            activeCharacterId={activeCharacterId}
            location={location}
            tokens={tokens}
            campaignMonsters={campaignMonsters}
            activeTurnTokenId={activeCombatant?.tokenId ?? null}
            combatActive={combatActive}
            aoeTemplate={aoeTemplate}
            ping={mapPing}
            generatingMap={generatingMap}
            onMoveToken={onMoveToken}
            onCreateToken={onCreateToken}
            onUpdateToken={onUpdateToken}
            onDeleteToken={onDeleteToken}
            onUpdateFog={onUpdateFog}
            onUpdateGrid={onUpdateGrid}
            onGenerateMap={onGenerateMap}
            onUploadMap={onUploadMap}
            onPing={onPingMap}
            onStartCombat={onStartCombat}
            onBringParty={onBringParty}
            onUpdateAoe={onUpdateAoe}
          />
        ) : (
          <div className="relative flex-1 overflow-hidden flex items-center justify-center">
            {activeImg ? (
              <img
                key={activeImg}
                src={activeImg}
                alt={location?.name ?? 'Scena'}
                className="h-full w-full object-cover transition-opacity duration-700"
              />
            ) : (
              <div className="flex flex-col items-center justify-center text-center px-6 max-w-lg">
                <div className="h-16 w-16 rounded-2xl border border-amber-500/25 bg-amber-500/10 flex items-center justify-center text-amber-300 mb-4">
                  <ImageIcon className="h-8 w-8" />
                </div>
                <h3 className="font-display text-xl font-bold text-slate-100">{location?.name ?? 'Valdris'}</h3>
                <p className="mt-2 text-sm text-slate-400 leading-relaxed">{location?.description}</p>
                <p className="mt-4 text-xs text-slate-500">
                  {role === 'dm'
                    ? 'Usa "Genera Scena" o lancia un Blind Drop per proiettare l’illustrazione live.'
                    : 'In attesa di proiezione visiva dal DM o dall’AI Director.'}
                </p>
              </div>
            )}

            <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-slate-950/55 via-transparent to-slate-950/15" />

            {/* Party Portrait Strip */}
            <div className="absolute bottom-3 inset-x-4 z-10 flex items-center justify-center gap-3 flex-wrap">
              {characters.map((pc) => {
                const isSpeaking = speakingIds.has(pc.id);
                const hpPct = Math.round((pc.hp / Math.max(1, pc.maxHp)) * 100);
                return (
                  <div
                    key={pc.id}
                    className={`flex items-center gap-2.5 rounded-xl border bg-slate-950/88 backdrop-blur px-3 py-2 transition ${
                      isSpeaking ? 'border-amber-400 speaking-ring' : 'border-slate-800/90'
                    }`}
                  >
                    {pc.referenceImagePath ? (
                      <img
                        src={pc.referenceImagePath}
                        alt={pc.name}
                        className={`h-9 w-9 rounded-lg object-cover border ${
                          isSpeaking ? 'border-amber-400' : 'border-slate-700'
                        }`}
                      />
                    ) : (
                      <div
                        className={`flex h-9 w-9 items-center justify-center rounded-lg text-xs font-bold ${
                          isSpeaking ? 'bg-amber-500 text-slate-950' : 'bg-slate-800 text-slate-200'
                        }`}
                      >
                        {pc.name.slice(0, 2).toUpperCase()}
                      </div>
                    )}
                    <div className="min-w-[100px]">
                      <div className="flex items-center justify-between gap-2 text-xs font-semibold text-slate-100">
                        <span className="truncate">{pc.name.split(' ')[0]}</span>
                        <span className="font-mono-num text-[11px] text-emerald-400">
                          {pc.hp}/{pc.maxHp}
                        </span>
                      </div>
                      <div className="mt-1 h-1.5 w-full rounded-full bg-slate-800 overflow-hidden">
                        <div
                          className={`h-full transition-all ${
                            hpPct > 50 ? 'bg-emerald-500' : hpPct > 25 ? 'bg-amber-500' : 'bg-rose-500'
                          }`}
                          style={{ width: `${hpPct}%` }}
                        />
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Blind Drop Overlay */}
        {blindDrop && (
          <div className="absolute inset-x-4 top-4 z-30 mx-auto max-w-2xl rounded-2xl border border-rose-500/60 bg-[#080b13]/94 backdrop-blur-md p-5 shadow-[0_0_45px_rgba(244,63,94,0.28)] animate-fade-slide">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2 text-rose-400 text-xs font-bold uppercase tracking-widest">
                <Flame className="h-4 w-4 animate-pulse" />
                Blind Drop — Imprevisto Live
                {blindDrop.imagePending && (
                  <span className="ml-2 inline-flex items-center gap-1 rounded-full bg-slate-800 px-2 py-0.5 text-[10px] font-medium text-amber-300">
                    <Loader2 className="h-3 w-3 animate-spin" /> Rendering scena FLUX...
                  </span>
                )}
              </div>
              <div className="flex items-center gap-1.5">
                {role === 'dm' && (
                  <button
                    onClick={() => onSpeakBlindDrop(`${blindDrop.title}. ${blindDrop.publicDescription}`)}
                    className="inline-flex items-center gap-1 rounded-lg border border-amber-500/40 bg-amber-500/15 px-2 py-1 text-[11px] font-semibold text-amber-200 hover:bg-amber-500/25 cursor-pointer"
                    title="Fai leggere al tavolo via TTS"
                  >
                    <Volume2 className="h-3.5 w-3.5" /> Recita TTS
                  </button>
                )}
                <button
                  onClick={onDismissBlindDrop}
                  className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-100 cursor-pointer"
                  title="Chiudi avviso"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>
            <h3 className="font-display mt-2 text-lg font-bold text-slate-50">{blindDrop.title}</h3>
            <p className="mt-1.5 text-sm text-slate-200 leading-relaxed">{blindDrop.publicDescription}</p>

            {role === 'dm' && dmAnchor && dmAnchor.id === blindDrop.id && (
              <div className="mt-4 rounded-xl border border-amber-500/40 bg-amber-950/35 p-3.5">
                <div className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-amber-300">
                  <Sparkles className="h-3.5 w-3.5" />
                  Ancora d’Improvvisazione (Solo DM)
                </div>
                <p className="mt-1 text-xs text-amber-100/90 leading-relaxed">
                  <strong>Perché ora:</strong> {dmAnchor.whyNow}
                </p>
                <p className="mt-1 text-[11px] text-amber-300/90">
                  <strong>Filo collegato:</strong> {dmAnchor.linkedThread}
                </p>
                {dmAnchor.exits.length > 0 && (
                  <ul className="mt-2 space-y-1 text-xs text-slate-200">
                    {dmAnchor.exits.map((ex, i) => (
                      <li key={i} className="flex gap-1.5">
                        <span className="text-amber-400">•</span>
                        <span>{ex}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
