import React, { useEffect, useRef, useState } from 'react';
import {
  BookOpen,
  Coffee,
  Edit3,
  Eye,
  Flame,
  Maximize2,
  MessageSquare,
  Minus,
  Package,
  Plus,
  Shield,
  Sparkles,
  Star,
  User,
} from 'lucide-react';
import { ChatText } from './ChatText';
import type {
  CampaignItem,
  CanonicalEvent,
  Character,
  ChatMessage,
  SpellSlotLevel,
} from '../types';
import type { InspectTarget } from './EntityInspectModal';
import { useI18n } from '../i18n';

interface PlayerDrawerProps {
  character: Character | null;
  campaignItems?: CampaignItem[];
  events: CanonicalEvent[];
  messages: ChatMessage[];
  onAdjustHp: (characterId: number, nextHp: number) => void;
  onEditCharacter: (character: Character) => void;
  onInspectEntity?: (target: InspectTarget) => void;
  onRollExpression: (expr: string) => void;
  onToggleInspiration: (characterId: number, inspiration: boolean) => void;
  onUpdateSpellSlots: (characterId: number, spellSlots: Record<string, SpellSlotLevel>) => void;
  onRest: (characterId: number, kind: 'short' | 'long') => void;
  mobileSection?: 'sheet' | 'log' | 'diary';
}

function abilityMod(score: number): string {
  const m = Math.floor((score - 10) / 2);
  return m >= 0 ? `+${m}` : `${m}`;
}

export const PlayerDrawer: React.FC<PlayerDrawerProps> = ({
  character,
  campaignItems = [],
  events,
  messages,
  onAdjustHp,
  onEditCharacter,
  onInspectEntity,
  onRollExpression,
  onToggleInspiration,
  onUpdateSpellSlots,
  onRest,
  mobileSection,
}) => {
  const { t, tOr } = useI18n();
  const [tab, setTab] = useState<'sheet' | 'diary' | 'log'>('log');
  const effectiveTab = mobileSection ?? tab;
  /** Phone layout: bigger text and 44px touch targets. The desktop drawer keeps its compact look. */
  const phone = Boolean(mobileSection);
  const scrollRef = useRef<HTMLDivElement>(null);
  // Phone chat: keep the newest message in view.
  useEffect(() => {
    if (mobileSection !== 'log') return;
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [mobileSection, messages.length]);
  const heroImg = character?.referenceImagePath || character?.fullBodyImageUrl || null;
  const sheetHeroImg = character?.fullBodyImageUrl || character?.referenceImagePath || null;
  const visibleItems = campaignItems.filter(
    (it) => it.revealedToPlayers || (character && it.assignedCharacterId === character.id)
  );

  return (
    <aside
      className={
        mobileSection
          ? 'grimoire-panel w-full flex-1 min-h-0 flex flex-col'
          : 'grimoire-panel w-80 xl:w-96 shrink-0 flex flex-col border-l border-slate-800'
      }
    >
      {character && !mobileSection && (
        <div className="border-b border-slate-800/90 bg-gradient-to-r from-slate-950 via-slate-900/90 to-slate-950 p-3">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => onInspectEntity?.({ kind: 'pc', data: character })}
              className="relative h-16 w-16 rounded-xl overflow-hidden border-2 border-amber-500/50 bg-slate-900 shrink-0 group cursor-pointer shadow-lg"
              title={t('playerDrawer.enlargeTitle')}
            >
              {heroImg ? (
                <img
                  src={heroImg}
                  alt={character.name}
                  className="h-full w-full object-cover group-hover:scale-105 transition"
                />
              ) : (
                <div className="h-full w-full flex items-center justify-center text-sm font-bold text-amber-200">
                  {character.name.slice(0, 2).toUpperCase()}
                </div>
              )}
              <span className="absolute bottom-1 right-1 rounded bg-slate-950/85 p-0.5 text-amber-300 opacity-85 group-hover:opacity-100">
                <Maximize2 className="h-2.5 w-2.5" />
              </span>
            </button>
            <div className="min-w-0 flex-1">
              <div className="font-display text-sm font-bold text-amber-200 truncate">
                {character.name}
              </div>
              <div className="text-[11px] text-slate-400 truncate">
                {t('common.raceClassLevel', {
                  race: character.race,
                  charClass: character.charClass,
                  level: character.level,
                })}
              </div>
              <div className="mt-1.5 flex items-center gap-1.5 text-[10px] font-semibold">
                <span className="rounded bg-emerald-950/60 border border-emerald-500/35 px-1.5 py-0.5 text-emerald-300 font-mono-num">
                  {t('common.hpValue', { hp: character.hp, maxHp: character.maxHp })}
                </span>
                <span className="rounded bg-sky-950/60 border border-sky-500/35 px-1.5 py-0.5 text-sky-300 font-mono-num">
                  {t('common.acValue', { ac: character.ac })}
                </span>
                {onInspectEntity && (
                  <button
                    type="button"
                    onClick={() => onInspectEntity({ kind: 'pc', data: character })}
                    className="ml-auto inline-flex items-center gap-1 rounded border border-amber-500/35 bg-amber-500/10 hover:bg-amber-500/20 px-1.5 py-0.5 text-amber-200 cursor-pointer"
                    title={t('playerDrawer.openSheetTitle')}
                  >
                    <Eye className="h-2.5 w-2.5" /> {t('playerDrawer.view')}
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {!mobileSection && (
        <div className="grid grid-cols-3 border-b border-slate-800 text-[11px] font-semibold">
          {[
            { id: 'log', label: t('playerDrawer.tabTable'), icon: MessageSquare },
            { id: 'sheet', label: t('playerDrawer.tabSheet'), icon: User },
            { id: 'diary', label: t('playerDrawer.tabDiary'), icon: BookOpen },
          ].map((tabDef) => {
            const Icon = tabDef.icon;
            const active = effectiveTab === tabDef.id;
            return (
              <button
                key={tabDef.id}
                onClick={() => setTab(tabDef.id as typeof tab)}
                className={`flex items-center justify-center gap-1.5 py-3 border-b-2 transition cursor-pointer ${
                  active
                    ? 'border-sky-400 text-sky-300 bg-slate-950/50'
                    : 'border-transparent text-slate-400 hover:text-slate-200'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {tabDef.label}
              </button>
            );
          })}
        </div>
      )}

      <div ref={scrollRef} className={`flex-1 overflow-y-auto space-y-3 ${phone ? 'p-3 overscroll-contain' : 'p-4'}`}>
        {effectiveTab === 'log' && (
          <div className="space-y-2">
            {messages.map((m) => {
              const isWhisper = Boolean(m.metadata?.isWhisper);
              return (
                <div
                  key={m.id}
                  className={`rounded-xl border p-2.5 ${phone ? 'text-sm' : 'text-xs'} ${
                    isWhisper
                      ? 'border-violet-500/50 bg-violet-950/30'
                      : m.source === 'director'
                        ? 'border-rose-500/45 bg-rose-950/25'
                        : m.source === 'dice'
                          ? 'border-amber-500/35 bg-amber-950/20'
                          : m.source === 'voice'
                            ? 'border-emerald-500/25 bg-emerald-950/15'
                            : 'border-slate-800 bg-slate-950/70'
                  }`}
                >
                  <div className={`flex items-center justify-between gap-2 text-slate-400 mb-1 ${phone ? 'text-[11px]' : 'text-[10px]'}`}>
                    <span className="font-bold text-slate-200">
                      {m.senderName}
                      {isWhisper && (
                        <span className="ml-1.5 text-violet-300">
                          → {String(m.metadata?.whisperToName ?? t('playerDrawer.privateRecipient'))}
                        </span>
                      )}
                    </span>
                    <span className="uppercase">{isWhisper ? t('playerDrawer.whisperTag') : m.source}</span>
                  </div>
                  <div className="text-slate-200 leading-relaxed"><ChatText text={m.content} /></div>
                </div>
              );
            })}
          </div>
        )}

        {effectiveTab === 'sheet' && character && (
          <div className="space-y-4">
            {sheetHeroImg && (
              <button
                type="button"
                onClick={() => onInspectEntity?.({ kind: 'pc', data: character })}
                className="relative w-full h-52 rounded-xl overflow-hidden border border-amber-500/35 bg-slate-950 group cursor-pointer block"
                title={t('playerDrawer.sheetHeroTitle')}
              >
                <img
                  src={sheetHeroImg}
                  alt={character.name}
                  className={`h-full w-full transition duration-300 group-hover:scale-105 ${
                    character.fullBodyImageUrl ? 'object-contain' : 'object-cover'
                  }`}
                />
                <span className="absolute bottom-2 right-2 inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-950/85 px-2 py-1 text-[10px] font-semibold text-amber-200">
                  <Maximize2 className="h-3 w-3" /> {t('playerDrawer.enlarge')}
                </span>
              </button>
            )}

            <div className="grimoire-card rounded-xl p-3.5">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <h3 className={`font-display font-bold text-slate-100 truncate ${phone ? 'text-base' : 'text-sm'}`}>{character.name}</h3>
                  <p className={`text-slate-400 ${phone ? 'text-sm' : 'text-xs'}`}>
                    {t('common.raceClassLevel', {
                      race: character.race,
                      charClass: character.charClass,
                      level: character.level,
                    })}
                  </p>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    onClick={() => onEditCharacter(character)}
                    className={`rounded-lg border border-slate-700 bg-slate-900 hover:border-amber-400 text-amber-300 cursor-pointer ${
                      phone ? 'h-11 w-11 flex items-center justify-center' : 'p-1.5'
                    }`}
                    title={t('playerDrawer.editSheetTitle')}
                    aria-label={t('playerDrawer.editSheetTitle')}
                  >
                    <Edit3 className={phone ? 'h-4 w-4' : 'h-3.5 w-3.5'} />
                  </button>
                  <span className={`inline-flex items-center gap-1 rounded-lg bg-slate-800 px-2.5 font-bold text-sky-300 ${phone ? 'py-2 text-sm' : 'py-1 text-xs'}`}>
                    <Shield className="h-3.5 w-3.5" /> {t('common.acValue', { ac: character.ac })}
                  </span>
                </div>
              </div>

              <div className="mt-3 flex items-center justify-between rounded-lg bg-slate-900 px-3 py-2">
                <span className={`text-slate-300 font-semibold ${phone ? 'text-sm' : 'text-xs'}`}>{t('playerDrawer.hitPoints')}</span>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => onAdjustHp(character.id, character.hp - 1)}
                    className={`rounded bg-slate-800 text-rose-300 hover:bg-slate-700 cursor-pointer ${
                      phone ? 'h-11 w-11 flex items-center justify-center rounded-lg' : 'p-1'
                    }`}
                    aria-label={t('playerDrawer.hpMinus')}
                    title={t('playerDrawer.hpMinus')}
                  >
                    <Minus className={phone ? 'h-5 w-5' : 'h-3.5 w-3.5'} />
                  </button>
                  <span className={`font-mono-num font-bold text-emerald-400 min-w-[54px] text-center ${phone ? 'text-base' : 'text-sm'}`}>
                    {character.hp}/{character.maxHp}
                  </span>
                  <button
                    onClick={() => onAdjustHp(character.id, character.hp + 1)}
                    className={`rounded bg-slate-800 text-emerald-300 hover:bg-slate-700 cursor-pointer ${
                      phone ? 'h-11 w-11 flex items-center justify-center rounded-lg' : 'p-1'
                    }`}
                    aria-label={t('playerDrawer.hpPlus')}
                    title={t('playerDrawer.hpPlus')}
                  >
                    <Plus className={phone ? 'h-5 w-5' : 'h-3.5 w-3.5'} />
                  </button>
                </div>
              </div>

              <div className={`mt-3 grid gap-1.5 text-center ${phone ? 'grid-cols-3 min-[480px]:grid-cols-6' : 'grid-cols-6'}`}>
                {Object.entries(character.stats).map(([k, v]) => {
                  const mod = abilityMod(v);
                  return (
                    <button
                      key={k}
                      type="button"
                      onClick={() => onRollExpression(`/r 1d20${mod === '+0' ? '' : mod}`)}
                      className={`rounded-lg border border-slate-800 bg-slate-900 hover:border-amber-500/60 hover:bg-slate-800 transition cursor-pointer active:bg-amber-500/20 ${
                        phone ? 'py-2' : 'py-1.5'
                      }`}
                      title={t('playerDrawer.rollAbilityTitle', { ability: k.toUpperCase(), mod })}
                      aria-label={t('playerDrawer.rollAbilityTitle', { ability: k.toUpperCase(), mod })}
                    >
                      <div className={`uppercase text-slate-400 ${phone ? 'text-[11px]' : 'text-[9px]'}`}>{k}</div>
                      <div className={`font-mono-num font-bold text-slate-100 ${phone ? 'text-base' : 'text-xs'}`}>{v}</div>
                      <div className={`font-mono-num text-amber-300 ${phone ? 'text-xs' : 'text-[10px]'}`}>{mod}</div>
                    </button>
                  );
                })}
              </div>

              {/* Ispirazione & Riposo */}
              {phone && <p className="mt-1.5 text-[11px] text-slate-500">{t('playerDrawer.tapToRollHint')}</p>}
              <div className={`mt-3 flex flex-wrap items-center justify-between gap-2 pt-2.5 border-t border-slate-800/80 ${phone ? 'text-sm' : 'text-[11px]'}`}>
                <button
                  type="button"
                  onClick={() => onToggleInspiration(character.id, !character.inspiration)}
                  aria-pressed={character.inspiration}
                  className={`inline-flex items-center gap-1 rounded-lg border px-2 font-semibold cursor-pointer ${phone ? 'min-h-11 px-3' : 'py-1'} ${
                    character.inspiration
                      ? 'border-amber-400 bg-amber-500/20 text-amber-200'
                      : 'border-slate-800 bg-slate-900 text-slate-400'
                  }`}
                >
                  <Star className={`h-3 w-3 ${character.inspiration ? 'fill-amber-400 text-amber-400' : ''}`} />
                  {t('playerDrawer.inspiration')}
                </button>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => onRest(character.id, 'short')}
                    className={`inline-flex items-center gap-1 rounded-lg border border-slate-800 bg-slate-900 hover:border-emerald-500/50 px-2 text-slate-300 cursor-pointer ${phone ? 'min-h-11 px-3' : 'py-1'}`}
                    title={t('playerDrawer.shortRestTitle')}
                  >
                    <Coffee className="h-3 w-3 text-emerald-400" /> {t('playerDrawer.shortRest')}
                  </button>
                  <button
                    type="button"
                    onClick={() => onRest(character.id, 'long')}
                    className={`inline-flex items-center gap-1 rounded-lg border border-slate-800 bg-slate-900 hover:border-sky-500/50 px-2 text-slate-300 cursor-pointer ${phone ? 'min-h-11 px-3' : 'py-1'}`}
                    title={t('playerDrawer.longRestTitle')}
                  >
                    <Flame className="h-3 w-3 text-amber-400" /> {t('playerDrawer.longRest')}
                  </button>
                </div>
              </div>

              {/* Slot Incantesimi Cliccabili */}
              {Object.values(character.spellSlots ?? {}).some((s) => s.max > 0) && (
                <div className={`mt-2.5 pt-2.5 border-t border-slate-800/80 space-y-1.5 ${phone ? 'text-sm' : 'text-[11px]'}`}>
                  <div className="text-[10px] uppercase tracking-wider text-slate-400 font-semibold">
                    {t('playerDrawer.spellSlots')}
                  </div>
                  {Object.entries(character.spellSlots)
                    .filter(([, val]) => val.max > 0)
                    .map(([lvl, val]) => (
                      <div key={lvl} className="flex items-center justify-between">
                        <span className="text-slate-300">{t('playerDrawer.slotLevel', { level: lvl })}</span>
                        <div className={phone ? 'flex flex-wrap justify-end' : 'flex gap-1.5'}>
                          {Array.from({ length: val.max }).map((_, i) => {
                            const isUsed = i < val.used;
                            return (
                              <button
                                key={i}
                                type="button"
                                onClick={() => {
                                  const nextUsed = isUsed ? i : i + 1;
                                  onUpdateSpellSlots(character.id, {
                                    ...character.spellSlots,
                                    [lvl]: { max: val.max, used: nextUsed },
                                  });
                                }}
                                className={
                                  phone
                                    ? 'h-11 w-11 flex items-center justify-center cursor-pointer'
                                    : `h-3.5 w-3.5 rounded-full border transition cursor-pointer ${
                                        isUsed
                                          ? 'border-slate-700 bg-slate-900'
                                          : 'border-sky-400 bg-sky-400 shadow-[0_0_6px_rgba(56,189,248,0.5)]'
                                      }`
                                }
                                title={isUsed ? t('playerDrawer.restoreSlot') : t('playerDrawer.useSlot')}
                                aria-label={isUsed ? t('playerDrawer.restoreSlot') : t('playerDrawer.useSlot')}
                              >
                                {phone && (
                                  <span
                                    className={`h-5 w-5 rounded-full border transition ${
                                      isUsed
                                        ? 'border-slate-700 bg-slate-900'
                                        : 'border-sky-400 bg-sky-400 shadow-[0_0_6px_rgba(56,189,248,0.5)]'
                                    }`}
                                  />
                                )}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    ))}
                </div>
              )}

              {character.conditions.length > 0 && (
                <div className="mt-2.5 flex flex-wrap gap-1">
                  {character.conditions.map((c) => (
                    <span
                      key={c}
                      className="rounded bg-purple-500/20 border border-purple-500/35 px-2 py-0.5 text-[10px] text-purple-200"
                    >
                      {tOr(`combat.condition.${c.toLowerCase()}`, c)}
                    </span>
                  ))}
                </div>
              )}
            </div>

            {character.spells.length > 0 && (
              <div className="grimoire-card rounded-xl p-3.5 space-y-1.5">
                <h4 className="text-[11px] font-bold uppercase tracking-wider text-sky-300 flex items-center gap-1.5">
                  <Sparkles className="h-3.5 w-3.5" /> {t('playerDrawer.spellsAbilities')}
                </h4>
                <div className="flex flex-wrap gap-1.5">
                  {character.spells.map((sp, i) => (
                    <span
                      key={i}
                      className={`rounded-lg border border-sky-500/30 bg-sky-950/35 px-2 py-0.5 text-sky-200 ${phone ? 'text-sm' : 'text-[11px]'}`}
                    >
                      {sp}
                    </span>
                  ))}
                </div>
              </div>
            )}

            <div className={`rounded-xl border border-amber-500/25 bg-amber-950/15 p-3.5 space-y-2 ${phone ? 'text-sm leading-relaxed' : 'text-xs'}`}>
              <h4 className="font-bold uppercase tracking-wider text-amber-300 text-[11px]">
                {t('playerDrawer.coherenceProfile')}
              </h4>
              <p><strong className="text-slate-200">{t('playerDrawer.traits')}</strong> <span className="text-slate-300">{character.traits}</span></p>
              <p><strong className="text-slate-200">{t('playerDrawer.ideals')}</strong> <span className="text-slate-300">{character.ideals}</span></p>
              <p><strong className="text-slate-200">{t('playerDrawer.bonds')}</strong> <span className="text-slate-300">{character.bonds}</span></p>
              <p><strong className="text-slate-200">{t('playerDrawer.flaws')}</strong> <span className="text-slate-300">{character.flaws}</span></p>
              {character.oaths && (
                <p><strong className="text-amber-300">{t('playerDrawer.oaths')}</strong> <span className="text-amber-100">{character.oaths}</span></p>
              )}
            </div>

            <div className="rounded-xl border border-slate-800 bg-slate-950/80 p-3.5 space-y-1.5">
              <h4 className="text-[11px] font-bold uppercase tracking-wider text-slate-300">{t('playerDrawer.inventory')}</h4>
              <ul className={`space-y-1 text-slate-300 ${phone ? 'text-sm' : 'text-xs'}`}>
                {character.inventory.map((item, idx) => (
                  <li key={idx} className="flex items-center gap-2">
                    <span className="h-1.5 w-1.5 rounded-full bg-sky-400" />
                    {item}
                  </li>
                ))}
              </ul>
            </div>

            {visibleItems.length > 0 && (
              <div className="rounded-xl border border-amber-500/25 bg-slate-950/80 p-3.5 space-y-2">
                <h4 className="text-[11px] font-bold uppercase tracking-wider text-amber-300 flex items-center gap-1.5">
                  <Package className="h-3.5 w-3.5" /> {t('playerDrawer.itemsClues')}
                </h4>
                <div className="space-y-1.5">
                  {visibleItems.map((it) => (
                    <button
                      key={it.id}
                      type="button"
                      onClick={() => onInspectEntity?.({ kind: 'item', data: it })}
                      className="w-full flex items-center gap-2.5 rounded-lg border border-slate-800 bg-slate-900/75 hover:border-amber-500/45 p-2 text-left transition cursor-pointer"
                    >
                      {it.imageUrl ? (
                        <img
                          src={it.imageUrl}
                          alt={it.name}
                          className="h-9 w-9 rounded-md object-cover border border-slate-700 shrink-0"
                        />
                      ) : (
                        <span className="h-9 w-9 rounded-md bg-amber-500/10 border border-amber-500/30 flex items-center justify-center text-amber-300 shrink-0">
                          <Package className="h-4 w-4" />
                        </span>
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="text-xs font-semibold text-slate-100 truncate">{it.name}</div>
                        <div className="text-[10px] text-slate-400 truncate">
                          {tOr(`playerDrawer.itemType.${it.itemType}`, it.itemType.replace('_', ' '))} • {it.rarity}
                        </div>
                      </div>
                      <Eye className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {effectiveTab === 'diary' && (
          <div className="space-y-2">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-300">
              {t('playerDrawer.diaryHeading')}
            </h3>
            {events.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-800 p-4 text-center text-xs text-slate-400 leading-relaxed">
                {t('playerDrawer.diaryEmpty')}
              </div>
            ) : (
              events.map((ev) => (
                <div
                  key={ev.id}
                  className={`rounded-xl border border-slate-800 bg-slate-950/70 p-3 text-slate-200 leading-relaxed ${phone ? 'text-sm' : 'text-xs'}`}
                >
                  {ev.summary}
                </div>
              ))
            )}
          </div>
        )}
      </div>
    </aside>
  );
};
