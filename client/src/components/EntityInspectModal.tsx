import React, { useEffect, useState } from 'react';
import {
  Edit3,
  Heart,
  Image as ImageIcon,
  Loader2,
  MapPin,
  Package,
  Shield,
  Skull,
  Sparkles,
  Tv,
  User,
  UserPlus,
  Wand2,
  X,
} from 'lucide-react';
import type { CampaignItem, CampaignMonster, Character, Npc, Role, TvDisplayOverlay } from '../types';

export type InspectTarget =
  | { kind: 'pc'; data: Character }
  | { kind: 'npc'; data: Npc }
  | { kind: 'monster'; data: CampaignMonster }
  | { kind: 'item'; data: CampaignItem };

interface EntityInspectModalProps {
  target: InspectTarget;
  role: Role;
  generatingVisualKey: string | null;
  onGenerateVisual?: (
    entityType: 'pc' | 'npc' | 'monster' | 'item',
    entityId: number,
    variant?: 'portrait' | 'standee'
  ) => Promise<void>;
  onAddToScene?: (entityType: 'pc' | 'npc' | 'monster', entityId: number) => void;
  onAddToMap?: (entityType: 'pc' | 'npc' | 'monster', entityId: number) => void;
  onEditEntity?: (target: { kind: 'pc'; data: Character } | { kind: 'npc'; data: Npc }) => void;
  onProjectToTv?: (overlay: TvDisplayOverlay) => void;
  onClose: () => void;
}

function abilityMod(score: number): string {
  const m = Math.floor((score - 10) / 2);
  return m >= 0 ? `+${m}` : `${m}`;
}

export const EntityInspectModal: React.FC<EntityInspectModalProps> = ({
  target,
  role,
  generatingVisualKey,
  onGenerateVisual,
  onAddToScene,
  onAddToMap,
  onEditEntity,
  onProjectToTv,
  onClose,
}) => {
  const [viewVariant, setViewVariant] = useState<'portrait' | 'standee'>('portrait');

  useEffect(() => {
    if (target.kind === 'item') {
      setViewVariant('portrait');
      return;
    }
    const standeeUrl = target.data.fullBodyImageUrl ?? null;
    const portraitUrl =
      target.kind === 'monster' ? target.data.imageUrl : target.data.referenceImagePath;
    if (standeeUrl && !portraitUrl) {
      setViewVariant('standee');
    } else {
      setViewVariant('portrait');
    }
  }, [target.kind, target.data.id]);

  const portraitUrl =
    target.kind === 'item'
      ? target.data.imageUrl ?? null
      : target.kind === 'monster'
        ? target.data.imageUrl ?? null
        : target.data.referenceImagePath ?? null;

  const standeeUrl = target.kind === 'item' ? null : target.data.fullBodyImageUrl ?? null;
  const activeImageUrl =
    target.kind === 'item'
      ? portraitUrl
      : viewVariant === 'standee'
        ? standeeUrl || portraitUrl
        : portraitUrl || standeeUrl;

  const isGeneratingPortrait = generatingVisualKey === `${target.kind}-${target.data.id}-portrait`;
  const isGeneratingStandee = generatingVisualKey === `${target.kind}-${target.data.id}-standee`;
  const isGeneratingItem = generatingVisualKey === `item-${target.data.id}-portrait`;
  const isBusy = isGeneratingPortrait || isGeneratingStandee || isGeneratingItem;

  const title = target.data.name;
  const subtitle =
    target.kind === 'pc'
      ? `${target.data.race} • ${target.data.charClass} Lv.${target.data.level}`
      : target.kind === 'npc'
        ? target.data.role || 'PNG'
        : target.kind === 'monster'
          ? `Creatura • GS ${target.data.cr}`
          : `${target.data.itemType.replace('_', ' ')} • ${target.data.rarity}`;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-4xl max-h-[90vh] flex flex-col rounded-2xl border border-slate-700 bg-slate-950 shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-3.5 bg-slate-900/70">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="h-8 w-8 rounded-lg border border-amber-500/40 bg-amber-500/15 flex items-center justify-center text-amber-300 shrink-0">
              {target.kind === 'monster' ? (
                <Skull className="h-4 w-4 text-rose-300" />
              ) : target.kind === 'item' ? (
                <Package className="h-4 w-4 text-amber-300" />
              ) : (
                <User className="h-4 w-4 text-sky-300" />
              )}
            </span>
            <div className="min-w-0">
              <h2 className="font-display text-base font-bold text-amber-200 truncate">{title}</h2>
              <p className="text-[11px] uppercase tracking-wider text-slate-400 truncate">
                {subtitle}
              </p>
            </div>
          </div>

          <button
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white cursor-pointer"
            title="Chiudi"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* 2-Column Body */}
        <div className="flex-1 min-h-0 overflow-y-auto grid grid-cols-1 md:grid-cols-12">
          {/* Left Visual Column */}
          <div className="md:col-span-5 border-b md:border-b-0 md:border-r border-slate-800 bg-slate-900/50 p-4 flex flex-col gap-3">
            {target.kind !== 'item' && (
              <div className="grid grid-cols-2 gap-1.5 rounded-xl bg-slate-950 p-1 border border-slate-800 text-[11px] font-semibold">
                <button
                  type="button"
                  onClick={() => setViewVariant('portrait')}
                  className={`rounded-lg py-1.5 transition cursor-pointer ${
                    viewVariant === 'portrait'
                      ? 'bg-amber-500/20 text-amber-200 border border-amber-500/40'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  Ritratto {portraitUrl ? '•' : ''}
                </button>
                <button
                  type="button"
                  onClick={() => setViewVariant('standee')}
                  className={`rounded-lg py-1.5 transition cursor-pointer ${
                    viewVariant === 'standee'
                      ? 'bg-sky-500/20 text-sky-200 border border-sky-500/40'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  Figura Intera {standeeUrl ? '•' : ''}
                </button>
              </div>
            )}

            <div className="relative flex-1 min-h-[300px] md:min-h-[360px] rounded-xl border border-slate-800 bg-gradient-to-b from-slate-900 to-slate-950 overflow-hidden flex items-center justify-center p-2">
              {activeImageUrl ? (
                <img
                  src={activeImageUrl}
                  alt={title}
                  className={`max-h-[420px] w-full rounded-lg ${
                    viewVariant === 'standee' || target.kind === 'item'
                      ? 'object-contain'
                      : 'object-cover h-full'
                  }`}
                />
              ) : (
                <div className="flex flex-col items-center justify-center text-center px-6 py-10 gap-2 text-slate-500">
                  <ImageIcon className="h-10 w-10 opacity-40" />
                  <p className="text-xs font-medium text-slate-400">
                    {target.kind === 'item'
                      ? 'Nessuna illustrazione disponibile'
                      : viewVariant === 'standee'
                        ? 'Nessuna figura intera generata'
                        : 'Nessun ritratto disponibile'}
                  </p>
                  {role === 'dm' && onGenerateVisual && (
                    <p className="text-[11px] text-slate-500">
                      Usa i pulsanti FLUX in basso per generare l&apos;immagine su GPU node.
                    </p>
                  )}
                </div>
              )}
              {isBusy && (
                <div className="absolute inset-0 bg-slate-950/75 backdrop-blur-xs flex flex-col items-center justify-center gap-2 text-amber-200 text-xs">
                  <Loader2 className="h-6 w-6 animate-spin" />
                  <span>Generazione FLUX in corso...</span>
                </div>
              )}
            </div>
          </div>

          {/* Right Sheet Column */}
          <div className="md:col-span-7 p-5 space-y-4 text-xs">
            {target.kind === 'pc' && (
              <>
                <div className="grid grid-cols-3 gap-2">
                  <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-2.5">
                    <div className="text-[10px] uppercase text-slate-400">Punti Ferita</div>
                    <div className="mt-0.5 flex items-center gap-1.5 text-sm font-bold text-emerald-300 font-mono-num">
                      <Heart className="h-3.5 w-3.5 text-rose-400" />
                      {target.data.hp} / {target.data.maxHp}
                    </div>
                  </div>
                  <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-2.5">
                    <div className="text-[10px] uppercase text-slate-400">Classe Armatura</div>
                    <div className="mt-0.5 flex items-center gap-1.5 text-sm font-bold text-sky-300 font-mono-num">
                      <Shield className="h-3.5 w-3.5 text-sky-400" />
                      CA {target.data.ac}
                    </div>
                  </div>
                  <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-2.5">
                    <div className="text-[10px] uppercase text-slate-400">Giocatore</div>
                    <div className="mt-0.5 text-xs font-semibold text-slate-200 truncate">
                      {target.data.playerName || '—'}
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-6 gap-1.5 text-center">
                  {Object.entries(target.data.stats).map(([k, v]) => (
                    <div
                      key={k}
                      className="rounded-lg border border-slate-800 bg-slate-900 py-1.5"
                    >
                      <div className="text-[9px] uppercase text-slate-400">{k}</div>
                      <div className="font-mono-num text-xs font-bold text-slate-100">{v}</div>
                      <div className="font-mono-num text-[10px] text-amber-300">
                        {abilityMod(v)}
                      </div>
                    </div>
                  ))}
                </div>

                {target.data.conditions.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {target.data.conditions.map((c) => (
                      <span
                        key={c}
                        className="rounded border border-purple-500/40 bg-purple-950/30 px-2 py-0.5 text-[10px] text-purple-200"
                      >
                        {c}
                      </span>
                    ))}
                  </div>
                )}

                <div className="rounded-xl border border-amber-500/25 bg-amber-950/15 p-3.5 space-y-1.5">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-amber-300">
                    Profilo &amp; Coerenza
                  </div>
                  {target.data.traits && (
                    <p><strong className="text-slate-200">Tratti:</strong> <span className="text-slate-300">{target.data.traits}</span></p>
                  )}
                  {target.data.ideals && (
                    <p><strong className="text-slate-200">Ideali:</strong> <span className="text-slate-300">{target.data.ideals}</span></p>
                  )}
                  {target.data.bonds && (
                    <p><strong className="text-slate-200">Legami:</strong> <span className="text-slate-300">{target.data.bonds}</span></p>
                  )}
                  {target.data.flaws && (
                    <p><strong className="text-slate-200">Difetti:</strong> <span className="text-slate-300">{target.data.flaws}</span></p>
                  )}
                  {target.data.oaths && (
                    <p><strong className="text-amber-300">Giuramenti:</strong> <span className="text-amber-100">{target.data.oaths}</span></p>
                  )}
                  {role === 'dm' && target.data.secrets && (
                    <p className="pt-1 border-t border-amber-500/20 text-amber-200">
                      <strong>Segreti (DM):</strong> {target.data.secrets}
                    </p>
                  )}
                </div>

                {target.data.spells.length > 0 && (
                  <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-3 space-y-1.5">
                    <div className="text-[10px] font-bold uppercase tracking-wider text-sky-300 flex items-center gap-1">
                      <Sparkles className="h-3 w-3" /> Incantesimi &amp; Capacità
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {target.data.spells.map((sp, i) => (
                        <span
                          key={i}
                          className="rounded border border-sky-500/30 bg-sky-950/35 px-2 py-0.5 text-[11px] text-sky-200"
                        >
                          {sp}
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                {target.data.inventory.length > 0 && (
                  <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-3 space-y-1.5">
                    <div className="text-[10px] font-bold uppercase tracking-wider text-slate-300">
                      Inventario
                    </div>
                    <ul className="space-y-1 text-slate-300">
                      {target.data.inventory.map((it, idx) => (
                        <li key={idx} className="flex items-center gap-2">
                          <span className="h-1.5 w-1.5 rounded-full bg-sky-400" />
                          {it}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </>
            )}

            {target.kind === 'npc' && (
              <>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 text-[11px] font-semibold text-slate-200">
                    Stato: <span className="text-emerald-300 capitalize">{target.data.status}</span>
                  </span>
                  <span className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 text-[11px] text-slate-300">
                    Voce TTS: {target.data.voiceId || 'standard'}
                  </span>
                </div>

                <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-3.5 space-y-2">
                  <div>
                    <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                      Personalità
                    </div>
                    <p className="mt-0.5 text-slate-200 leading-relaxed">
                      {target.data.personality || 'Nessuna descrizione.'}
                    </p>
                  </div>
                  {target.data.goals && (
                    <div>
                      <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                        Obiettivi
                      </div>
                      <p className="mt-0.5 text-slate-300 leading-relaxed">{target.data.goals}</p>
                    </div>
                  )}
                </div>

                {role === 'dm' && target.data.secrets && (
                  <div className="rounded-xl border border-amber-500/35 bg-amber-950/25 p-3.5 text-amber-100">
                    <div className="text-[10px] font-bold uppercase tracking-wider text-amber-300 mb-1">
                      Segreti (Solo DM)
                    </div>
                    <p className="leading-relaxed">{target.data.secrets}</p>
                  </div>
                )}
              </>
            )}

            {target.kind === 'monster' && (
              <>
                <div className="grid grid-cols-4 gap-2">
                  <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-2.5">
                    <div className="text-[10px] uppercase text-slate-400">GS</div>
                    <div className="text-sm font-bold text-rose-300 font-mono-num">{target.data.cr}</div>
                  </div>
                  <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-2.5">
                    <div className="text-[10px] uppercase text-slate-400">HP</div>
                    <div className="text-sm font-bold text-emerald-300 font-mono-num">{target.data.hp}</div>
                  </div>
                  <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-2.5">
                    <div className="text-[10px] uppercase text-slate-400">CA</div>
                    <div className="text-sm font-bold text-sky-300 font-mono-num">{target.data.ac}</div>
                  </div>
                  <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-2.5">
                    <div className="text-[10px] uppercase text-slate-400">Taglia</div>
                    <div className="text-sm font-bold text-slate-200 font-mono-num">
                      {target.data.sizeCells}x{target.data.sizeCells}
                    </div>
                  </div>
                </div>

                <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-3.5 space-y-2.5">
                  <div>
                    <div className="text-[10px] font-bold uppercase tracking-wider text-rose-300">
                      Attacchi &amp; Azioni
                    </div>
                    <p className="mt-0.5 text-slate-200 leading-relaxed">
                      {target.data.attacks || 'Nessun attacco specificato.'}
                    </p>
                  </div>
                  {target.data.abilities && (
                    <div>
                      <div className="text-[10px] font-bold uppercase tracking-wider text-amber-300">
                        Capacità Speciali
                      </div>
                      <p className="mt-0.5 text-slate-300 leading-relaxed">{target.data.abilities}</p>
                    </div>
                  )}
                  {role === 'dm' && target.data.notes && (
                    <div className="pt-2 border-t border-slate-800">
                      <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                        Note DM
                      </div>
                      <p className="mt-0.5 text-slate-300 leading-relaxed">{target.data.notes}</p>
                    </div>
                  )}
                </div>
              </>
            )}

            {target.kind === 'item' && (
              <>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded-lg border border-amber-500/35 bg-amber-950/30 px-2.5 py-1 text-[11px] font-semibold text-amber-200 uppercase">
                    {target.data.itemType.replace('_', ' ')}
                  </span>
                  <span className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 text-[11px] text-slate-200">
                    Rarità: {target.data.rarity}
                  </span>
                  <span
                    className={`rounded-lg border px-2.5 py-1 text-[11px] ${
                      target.data.revealedToPlayers
                        ? 'border-emerald-500/40 bg-emerald-950/30 text-emerald-200'
                        : 'border-slate-700 bg-slate-900 text-slate-400'
                    }`}
                  >
                    {target.data.revealedToPlayers ? 'Visibile ai giocatori' : 'Nascosto (DM)'}
                  </span>
                </div>

                <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1">
                    Descrizione
                  </div>
                  <p className="text-slate-200 leading-relaxed whitespace-pre-wrap">
                    {target.data.description || 'Nessuna descrizione.'}
                  </p>
                </div>

                {role === 'dm' && target.data.dmSecret && (
                  <div className="rounded-xl border border-amber-500/35 bg-amber-950/25 p-3.5 text-amber-100">
                    <div className="text-[10px] font-bold uppercase tracking-wider text-amber-300 mb-1">
                      Segreto DM
                    </div>
                    <p className="leading-relaxed whitespace-pre-wrap">{target.data.dmSecret}</p>
                  </div>
                )}
              </>
            )}
          </div>
        </div>

        {/* Footer DM Actions */}
        {role === 'dm' && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-800 bg-slate-900/75 px-5 py-3 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              {target.kind !== 'item' && onGenerateVisual && (
                <>
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => void onGenerateVisual(target.kind, target.data.id, 'portrait')}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/15 hover:bg-amber-500/25 px-3 py-1.5 font-semibold text-amber-200 cursor-pointer disabled:opacity-50"
                  >
                    {isGeneratingPortrait ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Wand2 className="h-3.5 w-3.5" />
                    )}
                    Genera Ritratto FLUX
                  </button>
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => void onGenerateVisual(target.kind, target.data.id, 'standee')}
                    title={
                      portraitUrl && !portraitUrl.toLowerCase().endsWith('.svg')
                        ? 'Genera la figura intera usando il ritratto attuale come riferimento visivo per mantenere volto e stile coerenti'
                        : 'Genera prima il ritratto (o genera direttamente la figura intera)'
                    }
                    className="inline-flex items-center gap-1.5 rounded-lg border border-sky-500/40 bg-sky-500/15 hover:bg-sky-500/25 px-3 py-1.5 font-semibold text-sky-200 cursor-pointer disabled:opacity-50"
                  >
                    {isGeneratingStandee ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Sparkles className="h-3.5 w-3.5" />
                    )}
                    Genera Figura Intera FLUX
                  </button>
                </>
              )}

              {target.kind === 'item' && onGenerateVisual && (
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => void onGenerateVisual('item', target.data.id, 'portrait')}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/15 hover:bg-amber-500/25 px-3 py-1.5 font-semibold text-amber-200 cursor-pointer disabled:opacity-50"
                >
                  {isGeneratingItem ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Wand2 className="h-3.5 w-3.5" />
                  )}
                  Genera Immagine FLUX
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {activeImageUrl && onProjectToTv && (
                <button
                  type="button"
                  onClick={() =>
                    onProjectToTv({
                      kind: target.kind === 'item' ? 'handout' : 'entity',
                      title,
                      subtitle,
                      description:
                        target.kind === 'item'
                          ? target.data.description
                          : target.kind === 'npc'
                            ? target.data.personality
                            : target.kind === 'monster'
                              ? `${target.data.attacks}`
                              : target.data.traits,
                      imageUrl: activeImageUrl,
                      ts: Date.now(),
                    })
                  }
                  className="inline-flex items-center gap-1.5 rounded-lg border border-fuchsia-500/40 bg-fuchsia-500/15 hover:bg-fuchsia-500/25 px-3 py-1.5 font-semibold text-fuchsia-200 cursor-pointer"
                  title="Mostra immagine e dettagli pubblici sulla TV di sala"
                >
                  <Tv className="h-3.5 w-3.5" />
                  Proietta in TV
                </button>
              )}

              {target.kind !== 'item' && onAddToMap && (
                <button
                  type="button"
                  onClick={() => onAddToMap(target.kind, target.data.id)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-sky-500/40 bg-sky-500/15 hover:bg-sky-500/25 px-3 py-1.5 font-semibold text-sky-200 cursor-pointer"
                  title="Aggiungi token nella mappa attuale"
                >
                  <MapPin className="h-3.5 w-3.5" />
                  Metti in Mappa
                </button>
              )}

              {target.kind !== 'item' && onAddToScene && (
                <button
                  type="button"
                  onClick={() => onAddToScene(target.kind, target.data.id)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/15 hover:bg-emerald-500/25 px-3 py-1.5 font-semibold text-emerald-200 cursor-pointer"
                >
                  <UserPlus className="h-3.5 w-3.5" />
                  Aggiungi in Scena
                </button>
              )}

              {(target.kind === 'pc' || target.kind === 'npc') && onEditEntity && (
                <button
                  type="button"
                  onClick={() => {
                    onEditEntity(target);
                    onClose();
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 hover:bg-slate-700 px-3 py-1.5 font-semibold text-slate-200 cursor-pointer"
                >
                  <Edit3 className="h-3.5 w-3.5" />
                  Modifica Scheda
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
