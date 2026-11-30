import React, { useState } from 'react';
import {
  Flame,
  LogOut,
  Maximize2,
  Minimize2,
  Sparkles,
  Tv,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type {
  BlindDropPublic,
  Campaign,
  CombatEntry,
  Location,
  MapAoeTemplate,
  MapToken,
  TvDisplayOverlay,
} from '../types';
import { useI18n } from '../i18n';
import { CombatRibbon } from './CombatRibbon';
import { TacticalMap } from './TacticalMap';
import { QrCode } from './QrCode';

interface TvDisplayViewProps {
  campaign: Campaign;
  location: Location | null;
  stageImageUrl: string | null;
  tokens: MapToken[];
  combatEntries: CombatEntry[];
  aoeTemplate: MapAoeTemplate | null;
  blindDrop: BlindDropPublic | null;
  mapPing: { locationId: number; x: number; y: number; color: string; senderName: string; ts: number } | null;
  tvOverlay: TvDisplayOverlay | null;
  /** Player invite projected by the DM (QR code drawn locally). `homeNetwork`: link without the join code, home Wi-Fi only. */
  tvInvite: { url: string; title: string; homeNetwork?: boolean } | null;
  onDismissInvite: () => void;
  volume: number;
  muted: boolean;
  audioUnlocked: boolean;
  onUnlockAudio: () => void;
  onVolumeChange: (v: number) => void;
  onToggleMute: () => void;
  onLeave: () => void;
}

const noop = () => {};

export const TvDisplayView: React.FC<TvDisplayViewProps> = ({
  campaign,
  location,
  stageImageUrl,
  tokens,
  combatEntries,
  aoeTemplate,
  blindDrop,
  mapPing,
  tvOverlay,
  tvInvite,
  onDismissInvite,
  volume,
  muted,
  audioUnlocked,
  onUnlockAudio,
  onVolumeChange,
  onToggleMute,
  onLeave,
}) => {
  const { t } = useI18n();
  const [isFullscreen, setIsFullscreen] = useState(false);

  const bgImage = stageImageUrl || location?.imageUrl || null;
  const visibleCast = (location?.sceneCast ?? []).filter((a) => !a.hiddenFromPlayers);
  const activeEntry =
    campaign.combatActive && combatEntries.length > 0
      ? combatEntries[campaign.combatTurnIndex % combatEntries.length]
      : null;
  const activeTurnTokenId = activeEntry?.tokenId ?? null;
  const isMapMode = campaign.stageMode === 'map';

  const toggleFullscreen = async () => {
    try {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen();
        setIsFullscreen(true);
      } else {
        await document.exitFullscreen();
        setIsFullscreen(false);
      }
    } catch {
      // Browser fullscreen may require direct gesture or be unsupported
    }
  };

  return (
    <div
      className="fixed inset-0 bg-[#05070c] text-slate-100 flex flex-col overflow-hidden select-none"
      onClick={() => {
        if (!audioUnlocked) onUnlockAudio();
      }}
    >
      {/* Initiative Ribbon (solo combattenti pubblici) */}
      {campaign.combatActive && combatEntries.length > 0 && (
        <div className="z-20 shrink-0">
          <CombatRibbon
            role="player"
            round={campaign.combatRound}
            turnIndex={campaign.combatTurnIndex}
            entries={combatEntries}
            onNextTurn={noop}
            onEndCombat={noop}
            onAddReinforcement={noop}
            onUpdateEntry={noop}
          />
        </div>
      )}

      {/* Main TV Viewport */}
      <div className="relative flex-1 min-h-0 overflow-hidden">
        {isMapMode ? (
          <div className="h-full w-full flex flex-col bg-[#070a11]">
            <TacticalMap
              role="player"
              activeCharacterId={null}
              location={location}
              tokens={tokens}
              campaignMonsters={[]}
              activeTurnTokenId={activeTurnTokenId}
              combatActive={campaign.combatActive}
              aoeTemplate={aoeTemplate}
              ping={mapPing}
              generatingMap={false}
              onMoveToken={noop}
              onCreateToken={noop}
              onUpdateToken={noop}
              onDeleteToken={noop}
              onUpdateFog={noop}
              onUpdateGrid={noop}
              onGenerateMap={noop}
              onUploadMap={noop}
              onPing={noop}
              onStartCombat={noop}
              onBringParty={noop}
              onUpdateAoe={noop}
            />
          </div>
        ) : (
          <div className="relative h-full w-full flex items-center justify-center bg-slate-950">
            {bgImage ? (
              <img
                src={bgImage}
                alt={location?.name ?? campaign.title}
                className="h-full w-full object-cover animate-fade-in"
              />
            ) : (
              <div className="text-center space-y-2 p-8">
                <Sparkles className="h-12 w-12 text-amber-400/70 mx-auto" />
                <div className="font-display text-2xl text-amber-200">{campaign.title}</div>
                <div className="text-sm text-slate-400">{location?.name ?? t('tv.waitingScene')}</div>
              </div>
            )}

            <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/85 via-transparent to-black/35" />

            {/* Cast di scena pubblico */}
            {visibleCast.length > 0 && (
              <div className="pointer-events-none absolute inset-x-0 bottom-0 top-16 z-10 overflow-hidden">
                {visibleCast.map((actor) => {
                  const basePx = Math.round(280 * Math.max(0.6, Math.min(1.5, actor.scale)));
                  return (
                    <div
                      key={actor.id}
                      style={{
                        left: `${actor.xPercent}%`,
                        bottom: '84px',
                        transform: 'translateX(-50%)',
                      }}
                      className="absolute flex flex-col items-center"
                    >
                      {actor.imageUrl ? (
                        <img
                          src={actor.imageUrl}
                          alt={actor.name}
                          style={{
                            height: `${basePx}px`,
                            transform: actor.flipped ? 'scaleX(-1)' : undefined,
                          }}
                          className="w-auto max-w-[260px] object-contain drop-shadow-[0_14px_26px_rgba(0,0,0,0.92)]"
                        />
                      ) : (
                        <div className="h-32 w-24 rounded-2xl border border-amber-400/50 bg-slate-900/90 flex items-center justify-center font-display text-xl font-bold text-amber-200">
                          {actor.name.slice(0, 2).toUpperCase()}
                        </div>
                      )}
                      <div className="mt-1 rounded-lg border border-slate-700/80 bg-slate-950/90 px-3 py-1 text-center shadow-lg">
                        <div className="text-xs font-bold text-slate-100 whitespace-nowrap">{actor.name}</div>
                        {actor.subtitle && (
                          <div className="text-[10px] text-amber-300/90 whitespace-nowrap">{actor.subtitle}</div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {/* Caption Luogo in basso */}
            {location && !blindDrop && !tvOverlay && (
              <div className="pointer-events-none absolute bottom-5 left-6 right-6 z-20 flex items-end justify-between">
                <div className="max-w-3xl rounded-2xl border border-amber-500/30 bg-black/70 backdrop-blur-md px-5 py-3 shadow-2xl">
                  <div className="text-[11px] uppercase tracking-widest text-amber-400 font-bold">
                    {campaign.title}
                  </div>
                  <div className="font-display text-2xl font-bold text-slate-50">{location.name}</div>
                  {location.description && (
                    <p className="mt-1 text-sm text-slate-200 line-clamp-2">{location.description}</p>
                  )}
                </div>
              </div>
            )}
          </div>
        )}

        {/* Overlay Blind Drop Pubblico */}
        {blindDrop && (
          <div className="absolute inset-0 z-30 flex items-end sm:items-center justify-center bg-black/55 backdrop-blur-[2px] p-6">
            <div className="w-full max-w-2xl rounded-2xl border border-rose-500/55 bg-slate-950/92 p-6 shadow-2xl space-y-3 animate-fade-in">
              <div className="inline-flex items-center gap-2 rounded-full border border-rose-500/40 bg-rose-500/15 px-3 py-1 text-xs font-bold uppercase tracking-wider text-rose-300">
                <Flame className="h-4 w-4" /> {t('tv.suddenEvent')}
              </div>
              <h2 className="font-display text-2xl font-bold text-slate-50">{blindDrop.title}</h2>
              <p className="text-base text-slate-200 leading-relaxed">{blindDrop.publicDescription}</p>
            </div>
          </div>
        )}

        {/* Overlay Proiezione DM (Ritratto / Mostro / Oggetto / Handout) */}
        {tvOverlay && (
          <div className="absolute inset-0 z-40 flex items-center justify-center bg-black/82 backdrop-blur-md p-6">
            <div className="w-full max-w-4xl max-h-[88vh] rounded-3xl border border-amber-500/45 bg-slate-950/95 p-6 shadow-2xl flex flex-col md:flex-row gap-6 items-center">
              <div className="w-full md:w-1/2 max-h-[68vh] rounded-2xl overflow-hidden border border-slate-800 bg-slate-900 flex items-center justify-center">
                <img
                  src={tvOverlay.imageUrl}
                  alt={tvOverlay.title}
                  className="max-h-[66vh] w-full object-contain"
                />
              </div>
              <div className="w-full md:w-1/2 space-y-3 text-left">
                <div className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/35 bg-amber-500/15 px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-amber-300">
                  <Tv className="h-3.5 w-3.5" /> {t('tv.tableProjection')}
                </div>
                <h2 className="font-display text-3xl font-bold text-amber-200">{tvOverlay.title}</h2>
                {tvOverlay.subtitle && (
                  <p className="text-sm uppercase tracking-wider text-sky-300 font-semibold">
                    {tvOverlay.subtitle}
                  </p>
                )}
                {tvOverlay.description && (
                  <p className="text-base text-slate-200 leading-relaxed whitespace-pre-wrap">
                    {tvOverlay.description}
                  </p>
                )}
              </div>
            </div>
          </div>
        )}

        {/* QR code d'invito proiettato dal DM: grande, leggibile da 2-3 metri; si chiude con un tocco */}
        {tvInvite && (
          <div
            className="absolute inset-0 z-[45] flex items-center justify-center bg-black/90 p-4 cursor-pointer"
            onClick={onDismissInvite}
            role="dialog"
            aria-label={t('tv.scanToJoin')}
          >
            <div className="flex flex-col items-center gap-4 text-center">
              <h2 className="font-display text-4xl font-bold text-amber-200">{tvInvite.title}</h2>
              <QrCode
                value={tvInvite.url}
                label={t('tv.scanToJoin')}
                tooLongText={tvInvite.url}
                className="h-[min(68vh,80vw)] w-[min(68vh,80vw)] rounded-2xl"
              />
              <div className="text-3xl font-semibold text-slate-50">{t('tv.scanToJoin')}</div>
              {tvInvite.homeNetwork && (
                <div className="text-xl text-amber-100/90">{t('tv.homeNetworkOnly')}</div>
              )}
              <div className="text-xs text-slate-500">{t('tv.closeQr')}</div>
            </div>
          </div>
        )}

        {/* Barra discreta controlli TV */}
        <div
          className="absolute top-3 right-3 z-50 flex items-center gap-2 rounded-xl border border-slate-700/80 bg-slate-950/80 backdrop-blur-md px-3 py-1.5 text-xs shadow-xl opacity-80 hover:opacity-100 transition"
          onClick={(e) => e.stopPropagation()}
        >
          <span className="inline-flex items-center gap-1 font-semibold text-amber-300">
            <Tv className="h-3.5 w-3.5" /> {t('tv.tv')}
          </span>

          {!audioUnlocked && (
            <button
              type="button"
              onClick={onUnlockAudio}
              className="rounded-lg bg-emerald-500 hover:bg-emerald-400 px-2.5 py-1 font-bold text-slate-950 animate-pulse cursor-pointer"
            >
              {t('tv.enableAudio')}
            </button>
          )}

          <button
            type="button"
            onClick={onToggleMute}
            className="rounded-lg border border-slate-700 bg-slate-900 p-1.5 text-slate-200 hover:text-amber-300 cursor-pointer"
            title={muted ? t('tv.unmuteTitle') : t('tv.muteTitle')}
          >
            {muted ? <VolumeX className="h-3.5 w-3.5 text-rose-400" /> : <Volume2 className="h-3.5 w-3.5" />}
          </button>

          <input
            type="range"
            min={0}
            max={1}
            step={0.05}
            value={volume}
            onChange={(e) => onVolumeChange(Number(e.target.value))}
            className="w-20 accent-amber-400 cursor-pointer"
            title={t('tv.volumeTitle')}
          />

          <button
            type="button"
            onClick={() => void toggleFullscreen()}
            className="rounded-lg border border-slate-700 bg-slate-900 p-1.5 text-slate-200 hover:text-sky-300 cursor-pointer"
            title={t('tv.fullscreen')}
          >
            {isFullscreen ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
          </button>

          <button
            type="button"
            onClick={onLeave}
            className="rounded-lg border border-slate-700 bg-slate-900 p-1.5 text-slate-300 hover:text-rose-300 cursor-pointer"
            title={t('common.backToLobby')}
          >
            <LogOut className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
};
