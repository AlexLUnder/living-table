import React, { useEffect, useRef, useState } from 'react';
import {
  Eye,
  EyeOff,
  Flame,
  FlipHorizontal2,
  Grid,
  ImageIcon,
  Loader2,
  Minus,
  Plus,
  Sparkles,
  Trash2,
  UserCheck,
  UserPlus,
  Users,
  Volume2,
  X,
} from 'lucide-react';
import type {
  BlindDropDmAnchor,
  BlindDropPublic,
  CampaignMonster,
  Character,
  CombatEntry,
  Location,
  MapAoeTemplate,
  MapToken,
  Npc,
  Role,
  SceneActor,
  StageMode,
} from '../types';
import { CombatRibbon } from './CombatRibbon';
import type { InspectTarget } from './EntityInspectModal';
import { TacticalMap } from './TacticalMap';
import { translate, useI18n, type Lang } from '../i18n';

interface StageProps {
  role: Role;
  activeCharacterId: number | null;
  location: Location | null;
  stageMode: StageMode;
  stageImageUrl: string | null;
  characters: Character[];
  npcs: Npc[];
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
  generatingEntityKey: string | null;
  onDismissBlindDrop: () => void;
  onChangeStageMode: (mode: StageMode) => void;
  onUpdateSceneCast: (locationId: number, sceneCast: SceneActor[]) => void;
  onInspectEntity: (target: InspectTarget) => void;
  onGenerateEntityVisual: (
    entityType: 'pc' | 'npc' | 'monster' | 'item',
    entityId: number,
    variant?: 'portrait' | 'standee'
  ) => Promise<void>;
  onMoveToken: (tokenId: number, x: number, y: number) => void;
  onCreateToken: (data: {
    label: string;
    hp: number;
    ac: number;
    sizeCells: number;
    color: string;
    hiddenFromPlayers: boolean;
    addToCombat: boolean;
    entityType?: 'pc' | 'npc' | 'monster';
    entityId?: number | null;
    imageUrl?: string | null;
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
  /** Campaign content language (for labels saved into scene data). Missing -> 'it'. */
  campaignLang?: Lang;
}

export const Stage: React.FC<StageProps> = ({
  role,
  activeCharacterId,
  location,
  stageMode,
  stageImageUrl,
  characters,
  npcs,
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
  generatingEntityKey,
  onDismissBlindDrop,
  onChangeStageMode,
  onUpdateSceneCast,
  onInspectEntity,
  onGenerateEntityVisual,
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
  campaignLang = 'it',
}) => {
  const { t } = useI18n();
  const activeImg = blindDrop?.imageUrl ?? stageImageUrl ?? location?.imageUrl ?? null;
  const activeCombatant =
    combatActive && combatEntries.length > 0
      ? combatEntries[combatTurnIndex % combatEntries.length]
      : null;

  const sceneContainerRef = useRef<HTMLDivElement | null>(null);
  const sceneCast = location?.sceneCast ?? [];
  const [selectedActorId, setSelectedActorId] = useState<string | null>(null);
  const [addPick, setAddPick] = useState<string>('');
  const [dragState, setDragState] = useState<{
    id: string;
    startClientX: number;
    origPercent: number;
    moved: boolean;
  } | null>(null);
  const [draftXById, setDraftXById] = useState<Record<string, number>>({});

  const selectedActor = sceneCast.find((a) => a.id === selectedActorId) ?? null;

  useEffect(() => {
    if (!addPick) {
      if (characters[0]) setAddPick(`pc:${characters[0].id}`);
      else if (npcs[0]) setAddPick(`npc:${npcs[0].id}`);
      else if (campaignMonsters[0]) setAddPick(`monster:${campaignMonsters[0].id}`);
    }
  }, [addPick, characters, npcs, campaignMonsters]);

  const resolveActorVisual = (actor: SceneActor): string | null => {
    if (actor.entityType === 'pc') {
      const pc = characters.find((c) => c.id === actor.entityId);
      return pc?.fullBodyImageUrl || pc?.referenceImagePath || actor.imageUrl || null;
    }
    if (actor.entityType === 'npc') {
      const npc = npcs.find((n) => n.id === actor.entityId);
      return npc?.fullBodyImageUrl || npc?.referenceImagePath || actor.imageUrl || null;
    }
    const monster = campaignMonsters.find((m) => m.id === actor.entityId);
    return monster?.fullBodyImageUrl || monster?.imageUrl || actor.imageUrl || null;
  };

  const inspectActor = (actor: SceneActor) => {
    if (actor.entityType === 'pc') {
      const pc = characters.find((c) => c.id === actor.entityId);
      if (pc) onInspectEntity({ kind: 'pc', data: pc });
    } else if (actor.entityType === 'npc') {
      const npc = npcs.find((n) => n.id === actor.entityId);
      if (npc) onInspectEntity({ kind: 'npc', data: npc });
    } else {
      const monster = campaignMonsters.find((m) => m.id === actor.entityId);
      if (monster) onInspectEntity({ kind: 'monster', data: monster });
    }
  };

  const commitCast = (nextCast: SceneActor[]) => {
    if (!location) return;
    onUpdateSceneCast(location.id, nextCast);
  };

  const buildActorFromRef = (
    entityType: 'pc' | 'npc' | 'monster',
    entityId: number,
    indexHint: number
  ): SceneActor | null => {
    const slots = [20, 36, 52, 68, 82, 28, 44, 60, 74];
    const xPercent = slots[indexHint % slots.length];
    if (entityType === 'pc') {
      const pc = characters.find((c) => c.id === entityId);
      if (!pc) return null;
      return {
        id: `pc-${pc.id}-${Date.now()}`,
        entityType: 'pc',
        entityId: pc.id,
        name: pc.name,
        subtitle: pc.charClass,
        imageUrl: pc.fullBodyImageUrl || pc.referenceImagePath || null,
        xPercent,
        scale: 1,
        flipped: false,
        hiddenFromPlayers: false,
      };
    }
    if (entityType === 'npc') {
      const npc = npcs.find((n) => n.id === entityId);
      if (!npc) return null;
      return {
        id: `npc-${npc.id}-${Date.now()}`,
        entityType: 'npc',
        entityId: npc.id,
        name: npc.name,
        subtitle: npc.role || translate(campaignLang, 'stage.npcSubtitleFallback'),
        imageUrl: npc.fullBodyImageUrl || npc.referenceImagePath || null,
        xPercent,
        scale: 1,
        flipped: false,
        hiddenFromPlayers: false,
      };
    }
    const monster = campaignMonsters.find((m) => m.id === entityId);
    if (!monster) return null;
    return {
      id: `monster-${monster.id}-${Date.now()}`,
      entityType: 'monster',
      entityId: monster.id,
      name: monster.name,
      subtitle: translate(campaignLang, 'stage.monsterSubtitle', { cr: monster.cr }),
      imageUrl: monster.fullBodyImageUrl || monster.imageUrl || null,
      xPercent,
      scale: 1.05,
      flipped: true,
      hiddenFromPlayers: false,
    };
  };

  const handleAddPickedActor = () => {
    if (!location || !addPick) return;
    const [rawType, rawId] = addPick.split(':');
    const entityId = Number(rawId);
    if (!['pc', 'npc', 'monster'].includes(rawType) || !Number.isFinite(entityId)) return;
    const entityType = rawType as 'pc' | 'npc' | 'monster';
    const next = buildActorFromRef(entityType, entityId, sceneCast.length);
    if (!next) return;
    commitCast([...sceneCast, next]);
    setSelectedActorId(next.id);
  };

  const handleBringPartyToScene = () => {
    if (!location) return;
    const existingPcIds = new Set(
      sceneCast.filter((a) => a.entityType === 'pc').map((a) => a.entityId)
    );
    const additions: SceneActor[] = [];
    characters.forEach((pc, idx) => {
      if (existingPcIds.has(pc.id)) return;
      const built = buildActorFromRef('pc', pc.id, sceneCast.length + idx);
      if (built) additions.push(built);
    });
    if (additions.length === 0) return;
    commitCast([...sceneCast, ...additions]);
  };

  const updateSelectedActor = (patch: Partial<SceneActor>) => {
    if (!selectedActor) return;
    commitCast(sceneCast.map((a) => (a.id === selectedActor.id ? { ...a, ...patch } : a)));
  };

  const removeSelectedActor = () => {
    if (!selectedActor) return;
    commitCast(sceneCast.filter((a) => a.id !== selectedActor.id));
    setSelectedActorId(null);
  };

  return (
    <div className="relative flex-1 min-w-0 flex flex-col overflow-hidden bg-[#07090f] border-x border-slate-800/80">
      {/* Header Stage */}
      <div className="z-10 flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/80 bg-[#0b101b]/90 backdrop-blur px-4 py-2.5 max-sm:px-3 max-sm:py-2">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-amber-400 shrink-0">
              {stageMode === 'scene' ? t('stage.modeScene') : t('stage.modeMap')}
            </span>
            <span className="text-slate-600">•</span>
            <h2 className="font-display truncate text-sm font-bold text-slate-100">
              {location?.name ?? t('stage.openScene')}
            </h2>
          </div>
          {location?.description && (
            <p className="truncate text-xs text-slate-400 max-sm:hidden">{location.description}</p>
          )}
        </div>

        {role === 'dm' && (
          <div className="flex items-center shrink-0 rounded-lg border border-slate-800 bg-slate-950 p-0.5 text-xs">
            <button
              onClick={() => onChangeStageMode('scene')}
              className={`flex items-center gap-1.5 rounded-md px-2.5 py-1 transition cursor-pointer pointer-coarse:min-h-11 pointer-coarse:px-3.5 ${
                stageMode === 'scene'
                  ? 'bg-amber-500/20 text-amber-300 font-semibold'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Eye className="h-3.5 w-3.5" /> {t('stage.tabScene')}
            </button>
            <button
              onClick={() => onChangeStageMode('map')}
              className={`flex items-center gap-1.5 rounded-md px-2.5 py-1 transition cursor-pointer pointer-coarse:min-h-11 pointer-coarse:px-3.5 ${
                stageMode === 'map'
                  ? 'bg-sky-500/20 text-sky-300 font-semibold'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Grid className="h-3.5 w-3.5" /> {t('stage.tabMap')}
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
            campaignLang={campaignLang}
            role={role}
            activeCharacterId={activeCharacterId}
            location={location}
            tokens={tokens}
            characters={characters}
            npcs={npcs}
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
          <div
            ref={sceneContainerRef}
            onPointerMove={(e) => {
              if (!dragState || role !== 'dm' || !sceneContainerRef.current) return;
              const rect = sceneContainerRef.current.getBoundingClientRect();
              if (rect.width <= 0) return;
              const deltaPx = e.clientX - dragState.startClientX;
              const deltaPct = (deltaPx / rect.width) * 100;
              const nextPct = Math.max(6, Math.min(94, Math.round((dragState.origPercent + deltaPct) * 10) / 10));
              setDraftXById((prev) => ({ ...prev, [dragState.id]: nextPct }));
              if (Math.abs(deltaPx) > 4 && !dragState.moved) {
                setDragState((prev) => (prev ? { ...prev, moved: true } : null));
              }
            }}
            onPointerUp={() => {
              if (!dragState) return;
              const finalX = draftXById[dragState.id];
              if (dragState.moved && typeof finalX === 'number') {
                commitCast(
                  sceneCast.map((a) => (a.id === dragState.id ? { ...a, xPercent: finalX } : a))
                );
              }
              setDraftXById((prev) => {
                const next = { ...prev };
                delete next[dragState.id];
                return next;
              });
              setDragState(null);
            }}
            onPointerLeave={() => {
              if (!dragState) return;
              const finalX = draftXById[dragState.id];
              if (dragState.moved && typeof finalX === 'number') {
                commitCast(
                  sceneCast.map((a) => (a.id === dragState.id ? { ...a, xPercent: finalX } : a))
                );
              }
              setDraftXById({});
              setDragState(null);
            }}
            onClick={() => {
              if (role === 'dm') setSelectedActorId(null);
            }}
            className="relative flex-1 overflow-hidden flex items-center justify-center select-none"
          >
            {activeImg ? (
              <img
                key={activeImg}
                src={activeImg}
                alt={location?.name ?? t('stage.sceneAlt')}
                className="h-full w-full object-cover transition-opacity duration-700"
                draggable={false}
              />
            ) : (
              <div className="flex flex-col items-center justify-center text-center px-6 max-w-lg max-sm:pb-20">
                <div className="h-16 w-16 rounded-2xl border border-amber-500/25 bg-amber-500/10 flex items-center justify-center text-amber-300 mb-4">
                  <ImageIcon className="h-8 w-8" />
                </div>
                <h3 className="font-display text-xl font-bold text-slate-100">{location?.name ?? 'Valdris'}</h3>
                <p className="mt-2 text-sm text-slate-400 leading-relaxed">{location?.description}</p>
                <p className="mt-4 text-xs text-slate-500">
                  {role === 'dm'
                    ? t('stage.emptyHintDm')
                    : t('stage.emptyHintPlayer')}
                </p>
              </div>
            )}

            <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-slate-950/65 via-transparent to-slate-950/20" />

            {/* DM Cast in Scena Bar */}
            {role === 'dm' && location && (
              <div
                className="absolute top-3 left-3 right-3 z-20 flex flex-wrap items-center justify-between gap-2 pointer-events-none"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="pointer-events-auto flex flex-wrap items-center gap-1.5 rounded-xl border border-slate-800/90 bg-slate-950/88 backdrop-blur px-2.5 py-1.5 text-[11px] shadow-lg">
                  <span className="font-semibold text-amber-300 px-1">{t('stage.castLabel')}</span>
                  <select
                    value={addPick}
                    onChange={(e) => setAddPick(e.target.value)}
                    className="max-w-[175px] rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] text-slate-100"
                  >
                    {characters.length > 0 && (
                      <optgroup label={t('stage.groupPcs')}>
                        {characters.map((pc) => (
                          <option key={`pc:${pc.id}`} value={`pc:${pc.id}`}>
                            {pc.name}
                          </option>
                        ))}
                      </optgroup>
                    )}
                    {npcs.length > 0 && (
                      <optgroup label={t('stage.groupNpcs')}>
                        {npcs.map((npc) => (
                          <option key={`npc:${npc.id}`} value={`npc:${npc.id}`}>
                            {npc.name}
                          </option>
                        ))}
                      </optgroup>
                    )}
                    {campaignMonsters.length > 0 && (
                      <optgroup label={t('stage.groupBestiary')}>
                        {campaignMonsters.map((m) => (
                          <option key={`monster:${m.id}`} value={`monster:${m.id}`}>
                            {t('stage.monsterOption', { name: m.name, cr: m.cr })}
                          </option>
                        ))}
                      </optgroup>
                    )}
                  </select>
                  <button
                    type="button"
                    onClick={handleAddPickedActor}
                    className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 px-2 py-1 font-semibold text-white cursor-pointer"
                    title={t('stage.addActorTitle')}
                  >
                    <UserPlus className="h-3 w-3" /> {t('stage.addActor')}
                  </button>
                  <button
                    type="button"
                    onClick={handleBringPartyToScene}
                    className="inline-flex items-center gap-1 rounded-lg border border-sky-500/40 bg-sky-500/15 hover:bg-sky-500/25 px-2 py-1 font-semibold text-sky-200 cursor-pointer"
                    title={t('stage.bringPartyTitle')}
                  >
                    <Users className="h-3 w-3" /> {t('stage.bringParty')}
                  </button>
                </div>

                {selectedActor && (
                  <div className="pointer-events-auto flex flex-wrap items-center gap-1 rounded-xl border border-amber-500/40 bg-slate-950/92 backdrop-blur px-2.5 py-1.5 text-[11px] shadow-lg">
                    <span className="font-bold text-amber-200 px-1 max-w-[120px] truncate">
                      {selectedActor.name}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        updateSelectedActor({
                          scale: Math.max(0.6, Math.round((selectedActor.scale - 0.1) * 10) / 10),
                        })
                      }
                      className="rounded border border-slate-700 bg-slate-900 p-1 text-slate-300 hover:text-white cursor-pointer"
                      title={t('stage.shrinkTitle')}
                    >
                      <Minus className="h-3 w-3" />
                    </button>
                    <span className="font-mono-num text-[10px] text-slate-300 px-0.5">
                      {Math.round(selectedActor.scale * 100)}%
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        updateSelectedActor({
                          scale: Math.min(1.6, Math.round((selectedActor.scale + 0.1) * 10) / 10),
                        })
                      }
                      className="rounded border border-slate-700 bg-slate-900 p-1 text-slate-300 hover:text-white cursor-pointer"
                      title={t('stage.enlargeTitle')}
                    >
                      <Plus className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() => updateSelectedActor({ flipped: !selectedActor.flipped })}
                      className={`rounded border p-1 cursor-pointer ${
                        selectedActor.flipped
                          ? 'border-sky-400 bg-sky-500/20 text-sky-200'
                          : 'border-slate-700 bg-slate-900 text-slate-300 hover:text-white'
                      }`}
                      title={t('stage.flipTitle')}
                    >
                      <FlipHorizontal2 className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        updateSelectedActor({ hiddenFromPlayers: !selectedActor.hiddenFromPlayers })
                      }
                      className={`rounded border p-1 cursor-pointer ${
                        selectedActor.hiddenFromPlayers
                          ? 'border-amber-400 bg-amber-500/20 text-amber-200'
                          : 'border-slate-700 bg-slate-900 text-slate-300 hover:text-white'
                      }`}
                      title={
                        selectedActor.hiddenFromPlayers
                          ? t('stage.hiddenTitle')
                          : t('stage.visibleTitle')
                      }
                    >
                      {selectedActor.hiddenFromPlayers ? (
                        <EyeOff className="h-3 w-3" />
                      ) : (
                        <Eye className="h-3 w-3" />
                      )}
                    </button>
                    <button
                      type="button"
                      disabled={
                        generatingEntityKey ===
                        `${selectedActor.entityType}-${selectedActor.entityId}-standee`
                      }
                      onClick={() =>
                        void onGenerateEntityVisual(
                          selectedActor.entityType,
                          selectedActor.entityId,
                          'standee'
                        )
                      }
                      className="inline-flex items-center gap-1 rounded border border-sky-500/40 bg-sky-500/15 hover:bg-sky-500/25 px-2 py-0.5 font-semibold text-sky-200 cursor-pointer disabled:opacity-50"
                      title={t('stage.standeeTitle')}
                    >
                      {generatingEntityKey ===
                      `${selectedActor.entityType}-${selectedActor.entityId}-standee` ? (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      ) : (
                        <Sparkles className="h-3 w-3" />
                      )}
                      {t('stage.standee')}
                    </button>
                    <button
                      type="button"
                      onClick={() => inspectActor(selectedActor)}
                      className="inline-flex items-center gap-1 rounded border border-amber-500/40 bg-amber-500/15 hover:bg-amber-500/25 px-2 py-0.5 font-semibold text-amber-200 cursor-pointer"
                      title={t('stage.sheetTitle')}
                    >
                      <UserCheck className="h-3 w-3" /> {t('stage.sheet')}
                    </button>
                    <button
                      type="button"
                      onClick={removeSelectedActor}
                      className="rounded border border-rose-500/40 bg-rose-950/40 p-1 text-rose-300 hover:bg-rose-900/50 cursor-pointer"
                      title={t('stage.removeTitle')}
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* Full-Body Scene Standees */}
            {sceneCast.map((actor) => {
              const xPct = draftXById[actor.id] ?? actor.xPercent;
              const isSelected = role === 'dm' && selectedActorId === actor.id;
              const isSpeaking = actor.entityType === 'pc' && speakingIds.has(actor.entityId);
              const imgUrl = resolveActorVisual(actor);
              const accentBorder =
                actor.entityType === 'pc'
                  ? 'border-sky-400/75'
                  : actor.entityType === 'npc'
                    ? 'border-emerald-400/75'
                    : 'border-rose-400/75';
              const badgeColor =
                actor.entityType === 'pc'
                  ? 'text-sky-200'
                  : actor.entityType === 'npc'
                    ? 'text-emerald-200'
                    : 'text-rose-200';

              return (
                <div
                  key={actor.id}
                  onPointerDown={(e) => {
                    if (role !== 'dm') return;
                    e.stopPropagation();
                    setSelectedActorId(actor.id);
                    setDragState({
                      id: actor.id,
                      startClientX: e.clientX,
                      origPercent: actor.xPercent,
                      moved: false,
                    });
                  }}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (role === 'dm') {
                      setSelectedActorId(actor.id);
                    } else {
                      inspectActor(actor);
                    }
                  }}
                  onDoubleClick={(e) => {
                    e.stopPropagation();
                    inspectActor(actor);
                  }}
                  style={{
                    left: `${xPct}%`,
                    bottom: '74px',
                    transform: `translateX(-50%) scale(${actor.scale})`,
                    transformOrigin: 'bottom center',
                  }}
                  className={`absolute z-10 flex flex-col items-center transition-[filter] ${
                    role === 'dm' ? 'cursor-grab active:cursor-grabbing' : 'cursor-pointer'
                  } ${actor.hiddenFromPlayers ? 'opacity-55' : ''}`}
                  title={
                    role === 'dm'
                      ? t('stage.actorTitleDm', { name: actor.name })
                      : t('stage.actorTitlePlayer', { name: actor.name })
                  }
                >
                  <div
                    className={`relative flex flex-col items-center rounded-2xl border-2 p-1 bg-slate-950/45 backdrop-blur-xs shadow-[0_14px_28px_rgba(0,0,0,0.8)] transition ${
                      isSelected
                        ? 'border-amber-400 ring-2 ring-amber-400/50'
                        : isSpeaking
                          ? 'border-amber-400 speaking-ring'
                          : `${accentBorder} ${actor.hiddenFromPlayers ? 'border-dashed' : ''}`
                    }`}
                  >
                    {imgUrl ? (
                      <img
                        src={imgUrl}
                        alt={actor.name}
                        draggable={false}
                        style={{
                          transform: actor.flipped ? 'scaleX(-1)' : undefined,
                          height: 'clamp(145px, 28vh, 270px)',
                        }}
                        className="w-auto max-w-[175px] rounded-xl object-contain"
                      />
                    ) : (
                      <div
                        style={{ height: 'clamp(145px, 28vh, 210px)' }}
                        className="w-28 rounded-xl bg-slate-900/90 flex flex-col items-center justify-center gap-1.5 px-2 text-center"
                      >
                        <span className="h-12 w-12 rounded-full bg-slate-800 border border-slate-700 flex items-center justify-center text-sm font-bold text-slate-200">
                          {actor.name.slice(0, 2).toUpperCase()}
                        </span>
                        <span className="text-[10px] text-slate-400 line-clamp-2">
                          {actor.subtitle}
                        </span>
                      </div>
                    )}

                    <div className="mt-1 px-2 py-0.5 rounded-full bg-slate-950/90 border border-slate-800 flex items-center gap-1 max-w-[155px]">
                      <span className={`text-[11px] font-bold truncate ${badgeColor}`}>
                        {actor.name}
                      </span>
                      {actor.hiddenFromPlayers && (
                        <EyeOff className="h-3 w-3 text-amber-300 shrink-0" />
                      )}
                    </div>
                  </div>
                </div>
              );
            })}

            {/* Party Portrait Strip */}
            <div className="absolute bottom-3 inset-x-4 z-10 flex items-center justify-center gap-3 flex-wrap max-sm:inset-x-0 max-sm:px-3 max-sm:justify-start max-sm:flex-nowrap max-sm:overflow-x-auto max-sm:overscroll-x-contain max-sm:gap-2">
              {characters.map((pc) => {
                const isSpeaking = speakingIds.has(pc.id);
                const hpPct = Math.round((pc.hp / Math.max(1, pc.maxHp)) * 100);
                return (
                  <button
                    key={pc.id}
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onInspectEntity({ kind: 'pc', data: pc });
                    }}
                    className={`flex items-center gap-2.5 rounded-xl border bg-slate-950/88 hover:bg-slate-900/95 backdrop-blur px-3 py-2 text-left transition cursor-pointer max-sm:shrink-0 max-sm:min-h-11 ${
                      isSpeaking
                        ? 'border-amber-400 speaking-ring'
                        : 'border-slate-800/90 hover:border-amber-500/50'
                    }`}
                    title={t('stage.partyPortraitTitle', { name: pc.name })}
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
                  </button>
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
                {t('stage.blindDropHeader')}
                {blindDrop.imagePending && (
                  <span className="ml-2 inline-flex items-center gap-1 rounded-full bg-slate-800 px-2 py-0.5 text-[10px] font-medium text-amber-300">
                    <Loader2 className="h-3 w-3 animate-spin" /> {t('stage.renderingFlux')}
                  </span>
                )}
              </div>
              <div className="flex items-center gap-1.5">
                {role === 'dm' && (
                  <button
                    onClick={() => onSpeakBlindDrop(`${blindDrop.title}. ${blindDrop.publicDescription}`)}
                    className="inline-flex items-center gap-1 rounded-lg border border-amber-500/40 bg-amber-500/15 px-2 py-1 text-[11px] font-semibold text-amber-200 hover:bg-amber-500/25 cursor-pointer"
                    title={t('stage.speakTtsTitle')}
                  >
                    <Volume2 className="h-3.5 w-3.5" /> {t('stage.speakTts')}
                  </button>
                )}
                <button
                  onClick={onDismissBlindDrop}
                  className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-100 cursor-pointer"
                  title={t('stage.dismissTitle')}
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
                  {t('stage.anchorTitle')}
                </div>
                <p className="mt-1 text-xs text-amber-100/90 leading-relaxed">
                  <strong>{t('stage.whyNow')}</strong> {dmAnchor.whyNow}
                </p>
                <p className="mt-1 text-[11px] text-amber-300/90">
                  <strong>{t('stage.linkedThread')}</strong> {dmAnchor.linkedThread}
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
