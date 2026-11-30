import React, { useMemo, useState } from 'react';
import { Dices, Loader2, Plus, Shield, Sparkles, UserPlus, Wand2, X } from 'lucide-react';
import type { SpellSlotLevel } from '../types';
import { translate, useI18n, type Lang, type TKey } from '../i18n';

export interface CreateCharacterPayload {
  name: string;
  playerName: string;
  race: string;
  charClass: string;
  level: number;
  maxHp: number;
  ac: number;
  stats: { str: number; dex: number; con: number; int: number; wis: number; cha: number };
  inventory: string[];
  spells: string[];
  spellSlots: Record<string, SpellSlotLevel>;
  traits: string;
  ideals: string;
  bonds: string;
  flaws: string;
  oaths: string;
  secrets?: string;
}

interface CharacterCreatorModalProps {
  campaignTitle: string;
  /**
   * Campaign language (`campaign.language ?? 'it'`): presets and default values
   * of the new character are written in it. Falls back to the UI language.
   */
  campaignLanguage?: Lang;
  role: 'lobby' | 'dm';
  onCreate: (
    data: CreateCharacterPayload,
    options: { generatePortrait: boolean; joinAfter: boolean }
  ) => Promise<void>;
  onClose: () => void;
}

type ClassId = 'fighter' | 'wizard' | 'rogue' | 'cleric' | 'paladin' | 'ranger' | 'bard' | 'barbarian';
type RaceId =
  | 'Human'
  | 'HighElf'
  | 'WoodElf'
  | 'Dwarf'
  | 'Halfling'
  | 'Dragonborn'
  | 'Tiefling'
  | 'HalfElf'
  | 'HalfOrc'
  | 'Gnome';

const CLASS_LABEL_KEYS: Record<ClassId, TKey> = {
  fighter: 'characterCreator.classFighter',
  wizard: 'characterCreator.classWizard',
  rogue: 'characterCreator.classRogue',
  cleric: 'characterCreator.classCleric',
  paladin: 'characterCreator.classPaladin',
  ranger: 'characterCreator.classRanger',
  bard: 'characterCreator.classBard',
  barbarian: 'characterCreator.classBarbarian',
};

interface ClassPresetData {
  id: ClassId;
  race: RaceId;
  hpPerLevel: number;
  hitDieFirst: number;
  ac: number;
  stats: { str: number; dex: number; con: number; int: number; wis: number; cha: number };
  spellSlots: Record<string, SpellSlotLevel>;
}

/** A class preset with its texts resolved in the campaign language. */
interface ClassPreset extends Omit<ClassPresetData, 'race'> {
  label: string;
  race: string;
  inventory: string[];
  spells: string[];
  traits: string;
  ideals: string;
  bonds: string;
  flaws: string;
  oaths: string;
}

const CLASS_PRESET_DATA: ClassPresetData[] = [
  {
    id: 'fighter',
    race: 'Human',
    hitDieFirst: 10,
    hpPerLevel: 6,
    ac: 16,
    stats: { str: 16, dex: 13, con: 15, int: 10, wis: 12, cha: 10 },
    spellSlots: { '1': { max: 0, used: 0 }, '2': { max: 0, used: 0 }, '3': { max: 0, used: 0 } },
  },
  {
    id: 'wizard',
    race: 'HighElf',
    hitDieFirst: 6,
    hpPerLevel: 4,
    ac: 12,
    stats: { str: 8, dex: 14, con: 13, int: 16, wis: 12, cha: 10 },
    spellSlots: { '1': { max: 4, used: 0 }, '2': { max: 2, used: 0 }, '3': { max: 0, used: 0 } },
  },
  {
    id: 'rogue',
    race: 'Halfling',
    hitDieFirst: 8,
    hpPerLevel: 5,
    ac: 15,
    stats: { str: 10, dex: 16, con: 13, int: 13, wis: 12, cha: 14 },
    spellSlots: { '1': { max: 0, used: 0 }, '2': { max: 0, used: 0 }, '3': { max: 0, used: 0 } },
  },
  {
    id: 'cleric',
    race: 'Dwarf',
    hitDieFirst: 8,
    hpPerLevel: 5,
    ac: 16,
    stats: { str: 14, dex: 10, con: 14, int: 10, wis: 16, cha: 12 },
    spellSlots: { '1': { max: 4, used: 0 }, '2': { max: 2, used: 0 }, '3': { max: 0, used: 0 } },
  },
  {
    id: 'paladin',
    race: 'Dragonborn',
    hitDieFirst: 10,
    hpPerLevel: 6,
    ac: 17,
    stats: { str: 16, dex: 10, con: 14, int: 9, wis: 12, cha: 15 },
    spellSlots: { '1': { max: 3, used: 0 }, '2': { max: 0, used: 0 }, '3': { max: 0, used: 0 } },
  },
  {
    id: 'ranger',
    race: 'WoodElf',
    hitDieFirst: 10,
    hpPerLevel: 6,
    ac: 15,
    stats: { str: 12, dex: 16, con: 14, int: 10, wis: 15, cha: 9 },
    spellSlots: { '1': { max: 3, used: 0 }, '2': { max: 0, used: 0 }, '3': { max: 0, used: 0 } },
  },
  {
    id: 'bard',
    race: 'HalfElf',
    hitDieFirst: 8,
    hpPerLevel: 5,
    ac: 14,
    stats: { str: 8, dex: 15, con: 13, int: 12, wis: 10, cha: 16 },
    spellSlots: { '1': { max: 4, used: 0 }, '2': { max: 2, used: 0 }, '3': { max: 0, used: 0 } },
  },
  {
    id: 'barbarian',
    race: 'HalfOrc',
    hitDieFirst: 12,
    hpPerLevel: 7,
    ac: 15,
    stats: { str: 17, dex: 14, con: 16, int: 8, wis: 11, cha: 10 },
    spellSlots: { '1': { max: 0, used: 0 }, '2': { max: 0, used: 0 }, '3': { max: 0, used: 0 } },
  },
];

const RACE_IDS: RaceId[] = ['Human', 'HighElf', 'WoodElf', 'Dwarf', 'Halfling', 'Dragonborn', 'Tiefling', 'HalfElf', 'HalfOrc', 'Gnome'];

function raceLabel(lang: Lang, race: RaceId): string {
  return translate(lang, `characterCreator.race${race}`);
}

function classLabel(lang: Lang, id: ClassId): string {
  return translate(lang, CLASS_LABEL_KEYS[id]);
}

function splitList(text: string): string[] {
  return text ? text.split('|') : [];
}

/** Resolves the preset texts (labels, gear, spells, personality) in the given language. */
function buildClassPresets(lang: Lang): ClassPreset[] {
  return CLASS_PRESET_DATA.map((p) => ({
    ...p,
    label: classLabel(lang, p.id),
    race: raceLabel(lang, p.race),
    inventory: splitList(translate(lang, `characterCreator.${p.id}Inventory`)),
    spells: splitList(translate(lang, `characterCreator.${p.id}Spells`)),
    traits: translate(lang, `characterCreator.${p.id}Traits`),
    ideals: translate(lang, `characterCreator.${p.id}Ideals`),
    bonds: translate(lang, `characterCreator.${p.id}Bonds`),
    flaws: translate(lang, `characterCreator.${p.id}Flaws`),
    oaths: translate(lang, `characterCreator.${p.id}Oaths`),
  }));
}

function modStr(score: number): string {
  const m = Math.floor((score - 10) / 2);
  return m >= 0 ? `+${m}` : `${m}`;
}

function calcRecommendedHp(preset: ClassPreset, level: number, conScore: number): number {
  const conMod = Math.floor((conScore - 10) / 2);
  return Math.max(4, preset.hitDieFirst + conMod + Math.max(0, level - 1) * (preset.hpPerLevel + conMod));
}

function roll4d6DropLowest(): number {
  const rolls = Array.from({ length: 4 }, () => Math.floor(Math.random() * 6) + 1).sort((a, b) => a - b);
  return rolls[1] + rolls[2] + rolls[3];
}

export const CharacterCreatorModal: React.FC<CharacterCreatorModalProps> = ({
  campaignTitle,
  campaignLanguage,
  role,
  onCreate,
  onClose,
}) => {
  const { t, lang } = useI18n();
  const contentLang: Lang = campaignLanguage ?? lang;
  const classPresets = useMemo(() => buildClassPresets(contentLang), [contentLang]);
  const raceOptions = useMemo(() => RACE_IDS.map((r) => raceLabel(contentLang, r)), [contentLang]);
  const defaultPreset = classPresets[0];
  const [name, setName] = useState('');
  const [playerName, setPlayerName] = useState('');
  const [race, setRace] = useState(defaultPreset.race);
  const [charClass, setCharClass] = useState(defaultPreset.label);
  const [level, setLevel] = useState(3);
  const [stats, setStats] = useState(defaultPreset.stats);
  const [maxHp, setMaxHp] = useState(calcRecommendedHp(defaultPreset, 3, defaultPreset.stats.con));
  const [ac, setAc] = useState(defaultPreset.ac);
  const [inventory, setInventory] = useState<string[]>(defaultPreset.inventory);
  const [spells, setSpells] = useState<string[]>(defaultPreset.spells);
  const [spellSlots, setSpellSlots] = useState<Record<string, SpellSlotLevel>>(defaultPreset.spellSlots);
  const [traits, setTraits] = useState(defaultPreset.traits);
  const [ideals, setIdeals] = useState(defaultPreset.ideals);
  const [bonds, setBonds] = useState(defaultPreset.bonds);
  const [flaws, setFlaws] = useState(defaultPreset.flaws);
  const [oaths, setOaths] = useState(defaultPreset.oaths);
  const [secrets, setSecrets] = useState('');
  const [newItem, setNewItem] = useState('');
  const [newSpell, setNewSpell] = useState('');
  const [generatePortrait, setGeneratePortrait] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const applyPreset = (preset: ClassPreset) => {
    setCharClass(preset.label);
    setRace(preset.race);
    setStats(preset.stats);
    setMaxHp(calcRecommendedHp(preset, level, preset.stats.con));
    setAc(preset.ac);
    setInventory(preset.inventory);
    setSpells(preset.spells);
    setSpellSlots(preset.spellSlots);
    setTraits(preset.traits);
    setIdeals(preset.ideals);
    setBonds(preset.bonds);
    setFlaws(preset.flaws);
    setOaths(preset.oaths);
  };

  const handleSubmit = async (joinAfter: boolean) => {
    if (!name.trim()) {
      setError(t('characterCreator.nameRequired'));
      return;
    }
    setError('');
    setSaving(true);
    try {
      await onCreate(
        {
          name: name.trim(),
          playerName: playerName.trim() || translate(contentLang, 'characterCreator.defaultPlayerName'),
          race: race.trim() || raceLabel(contentLang, 'Human'),
          charClass: charClass.trim() || classLabel(contentLang, 'fighter'),
          level,
          maxHp,
          ac,
          stats,
          inventory,
          spells,
          spellSlots,
          traits: traits.trim(),
          ideals: ideals.trim(),
          bonds: bonds.trim(),
          flaws: flaws.trim(),
          oaths: oaths.trim(),
          ...(role === 'dm' ? { secrets: secrets.trim() } : {}),
        },
        { generatePortrait, joinAfter }
      );
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : t('characterCreator.createError'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="sheet-overlay fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-3 sm:p-4"
      onClick={onClose}
    >
      <div
        className="sheet-panel grimoire-panel w-full max-w-3xl max-h-[92dvh] flex flex-col rounded-2xl border border-slate-700 shadow-2xl overflow-hidden animate-fade-slide"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-3.5 bg-slate-950/75">
          <div className="flex items-center gap-2 min-w-0">
            <UserPlus className="h-4 w-4 text-sky-400 shrink-0" />
            <h2 className="font-display text-base font-bold text-slate-100 truncate">
              {t('characterCreator.title', { campaignTitle })}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-white cursor-pointer pointer-coarse:min-h-11 pointer-coarse:min-w-11 pointer-coarse:flex pointer-coarse:items-center pointer-coarse:justify-center max-sm:min-h-11 max-sm:min-w-11 max-sm:flex max-sm:items-center max-sm:justify-center" aria-label={t('common.close')}
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-4 text-xs">
          {/* Archetipi 5e rapidi */}
          <div className="space-y-1.5">
            <div className="text-[10px] font-bold uppercase tracking-wider text-amber-300 flex items-center gap-1.5">
              <Sparkles className="h-3.5 w-3.5" /> {t('characterCreator.quickArchetype')}
            </div>
            <div className="flex flex-wrap gap-1.5">
              {classPresets.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => applyPreset(p)}
                  className={`rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition cursor-pointer ${
                    charClass === p.label
                      ? 'border-sky-400 bg-sky-500/20 text-sky-200'
                      : 'border-slate-800 bg-slate-900/75 text-slate-300 hover:border-slate-600'
                  }`}
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>

          {error && (
            <div className="rounded-lg border border-rose-500/40 bg-rose-950/40 px-3 py-2 text-rose-200 font-semibold">
              {error}
            </div>
          )}

          {/* Identità & Statistiche Combat */}
          <div className="grid grid-cols-2 sm:grid-cols-6 gap-2.5">
            <label className="col-span-2 sm:col-span-3 space-y-1">
              <span className="text-slate-400 font-semibold">{t('characterCreator.characterName')}</span>
              <input
                autoFocus
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={t('characterCreator.characterNamePlaceholder')}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-slate-100 focus:border-sky-400 focus:outline-none"
              />
            </label>
            <label className="col-span-2 sm:col-span-3 space-y-1">
              <span className="text-slate-400">{t('characterCreator.player')}</span>
              <input
                value={playerName}
                onChange={(e) => setPlayerName(e.target.value)}
                placeholder={t('characterCreator.playerNamePlaceholder')}
                className="w-full rounded-lg border border-slate-800 bg-slate-950 px-2.5 py-1.5 text-slate-100"
              />
            </label>
            <label className="col-span-1 sm:col-span-2 space-y-1">
              <span className="text-slate-400">{t('characterCreator.race')}</span>
              <input
                list="lt-race-list"
                value={race}
                onChange={(e) => setRace(e.target.value)}
                className="w-full rounded-lg border border-slate-800 bg-slate-950 px-2.5 py-1.5 text-slate-100"
              />
              <datalist id="lt-race-list">
                {raceOptions.map((r) => (
                  <option key={r} value={r} />
                ))}
              </datalist>
            </label>
            <label className="col-span-1 sm:col-span-2 space-y-1">
              <span className="text-slate-400">{t('characterCreator.charClass')}</span>
              <input
                value={charClass}
                onChange={(e) => setCharClass(e.target.value)}
                className="w-full rounded-lg border border-slate-800 bg-slate-950 px-2.5 py-1.5 text-slate-100"
              />
            </label>
            <label className="space-y-1">
              <span className="text-slate-400">{t('characterCreator.level')}</span>
              <input
                type="number"
                min={1}
                max={20}
                value={level}
                onChange={(e) => {
                  const nextLvl = Math.max(1, Math.min(20, Number(e.target.value) || 1));
                  setLevel(nextLvl);
                  const matched = classPresets.find((p) => p.label === charClass);
                  if (matched) setMaxHp(calcRecommendedHp(matched, nextLvl, stats.con));
                }}
                className="w-full rounded-lg border border-slate-800 bg-slate-950 px-2.5 py-1.5 text-slate-100 font-mono-num"
              />
            </label>
            <div className="grid grid-cols-2 gap-1.5">
              <label className="space-y-1">
                <span className="text-slate-400">{t('characterCreator.hp')}</span>
                <input
                  type="number"
                  min={1}
                  value={maxHp}
                  onChange={(e) => setMaxHp(Math.max(1, Number(e.target.value) || 1))}
                  className="w-full rounded-lg border border-slate-800 bg-slate-950 px-2 py-1.5 text-emerald-300 font-mono-num"
                />
              </label>
              <label className="space-y-1">
                <span className="text-slate-400 flex items-center gap-0.5"><Shield className="h-2.5 w-2.5" />{t('characterCreator.ac')}</span>
                <input
                  type="number"
                  min={8}
                  max={30}
                  value={ac}
                  onChange={(e) => setAc(Math.max(8, Number(e.target.value) || 10))}
                  className="w-full rounded-lg border border-slate-800 bg-slate-950 px-2 py-1.5 text-sky-300 font-mono-num"
                />
              </label>
            </div>
          </div>

          {/* 6 Caratteristiche */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                {t('characterCreator.abilityScores')}
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setStats({ str: 15, dex: 14, con: 13, int: 12, wis: 10, cha: 8 })}
                  className="rounded-lg border border-slate-800 bg-slate-900 hover:border-slate-600 px-2 py-0.5 text-[10px] text-slate-300 cursor-pointer"
                >
                  {t('characterCreator.standardArray')}
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setStats({
                      str: roll4d6DropLowest(),
                      dex: roll4d6DropLowest(),
                      con: roll4d6DropLowest(),
                      int: roll4d6DropLowest(),
                      wis: roll4d6DropLowest(),
                      cha: roll4d6DropLowest(),
                    })
                  }
                  className="inline-flex items-center gap-1 rounded-lg border border-amber-500/40 bg-amber-500/15 hover:bg-amber-500/25 px-2 py-0.5 text-[10px] font-semibold text-amber-200 cursor-pointer"
                >
                  <Dices className="h-3 w-3" /> {t('characterCreator.roll4d6')}
                </button>
              </div>
            </div>
            <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
              {(['str', 'dex', 'con', 'int', 'wis', 'cha'] as const).map((stat) => (
                <div key={stat} className="grimoire-card rounded-xl p-2 text-center">
                  <div className="text-[10px] uppercase text-slate-400 font-semibold">{stat}</div>
                  <input
                    type="number"
                    min={1}
                    max={30}
                    value={stats[stat]}
                    onChange={(e) =>
                      setStats({
                        ...stats,
                        [stat]: Math.max(1, Math.min(30, Number(e.target.value) || 10)),
                      })
                    }
                    className="mt-1 w-full rounded bg-slate-950 text-center font-mono-num text-sm font-bold text-slate-100 border border-slate-800 py-0.5"
                  />
                  <div className="mt-0.5 font-mono-num text-[11px] text-amber-300">
                    {modStr(stats[stat])}
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Inventario & Incantesimi */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="grimoire-card rounded-xl p-3 space-y-2">
              <div className="font-semibold text-slate-200">{t('characterCreator.startingEquipment')}</div>
              <div className="flex flex-wrap gap-1.5">
                {inventory.map((it, i) => (
                  <span
                    key={i}
                    className="inline-flex items-center gap-1 rounded-lg bg-slate-900 border border-slate-800 px-2 py-0.5 text-[11px]"
                  >
                    {it}
                    <button
                      type="button"
                      onClick={() => setInventory(inventory.filter((_, idx) => idx !== i))}
                      className="text-slate-500 hover:text-rose-400 cursor-pointer"
                    >
                      ×
                    </button>
                  </span>
                ))}
              </div>
              <div className="flex gap-1">
                <input
                  value={newItem}
                  onChange={(e) => setNewItem(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      if (!newItem.trim()) return;
                      setInventory([...inventory, newItem.trim()]);
                      setNewItem('');
                    }
                  }}
                  placeholder={t('characterCreator.addItemPlaceholder')}
                  className="flex-1 rounded-lg border border-slate-800 bg-slate-950 px-2 py-1 text-slate-100"
                />
                <button
                  type="button"
                  onClick={() => {
                    if (!newItem.trim()) return;
                    setInventory([...inventory, newItem.trim()]);
                    setNewItem('');
                  }}
                  className="rounded-lg bg-slate-800 hover:bg-slate-700 px-2 text-slate-200 cursor-pointer"
                >
                  <Plus className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            <div className="grimoire-card rounded-xl p-3 space-y-2">
              <div className="font-semibold text-sky-200">{t('characterCreator.spellsAndFeatures')}</div>
              <div className="flex flex-wrap gap-1.5">
                {spells.map((sp, i) => (
                  <span
                    key={i}
                    className="inline-flex items-center gap-1 rounded-lg bg-sky-950/40 border border-sky-500/30 px-2 py-0.5 text-[11px] text-sky-200"
                  >
                    {sp}
                    <button
                      type="button"
                      onClick={() => setSpells(spells.filter((_, idx) => idx !== i))}
                      className="text-slate-400 hover:text-rose-400 cursor-pointer"
                    >
                      ×
                    </button>
                  </span>
                ))}
              </div>
              <div className="flex gap-1">
                <input
                  value={newSpell}
                  onChange={(e) => setNewSpell(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      if (!newSpell.trim()) return;
                      setSpells([...spells, newSpell.trim()]);
                      setNewSpell('');
                    }
                  }}
                  placeholder={t('characterCreator.addSpellPlaceholder')}
                  className="flex-1 rounded-lg border border-slate-800 bg-slate-950 px-2 py-1 text-slate-100"
                />
                <button
                  type="button"
                  onClick={() => {
                    if (!newSpell.trim()) return;
                    setSpells([...spells, newSpell.trim()]);
                    setNewSpell('');
                  }}
                  className="rounded-lg bg-slate-800 hover:bg-slate-700 px-2 text-slate-200 cursor-pointer"
                >
                  <Plus className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          </div>

          {/* Profilo Narrativo */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <label className="space-y-1">
              <span className="text-slate-400">{t('characterCreator.traits')}</span>
              <input
                value={traits}
                onChange={(e) => setTraits(e.target.value)}
                className="w-full rounded-lg border border-slate-800 bg-slate-950 px-2.5 py-1.5 text-slate-100"
              />
            </label>
            <label className="space-y-1">
              <span className="text-slate-400">{t('characterCreator.ideals')}</span>
              <input
                value={ideals}
                onChange={(e) => setIdeals(e.target.value)}
                className="w-full rounded-lg border border-slate-800 bg-slate-950 px-2.5 py-1.5 text-slate-100"
              />
            </label>
            <label className="space-y-1">
              <span className="text-slate-400">{t('characterCreator.bonds')}</span>
              <input
                value={bonds}
                onChange={(e) => setBonds(e.target.value)}
                className="w-full rounded-lg border border-slate-800 bg-slate-950 px-2.5 py-1.5 text-slate-100"
              />
            </label>
            <label className="space-y-1">
              <span className="text-slate-400">{t('characterCreator.flaws')}</span>
              <input
                value={flaws}
                onChange={(e) => setFlaws(e.target.value)}
                className="w-full rounded-lg border border-slate-800 bg-slate-950 px-2.5 py-1.5 text-slate-100"
              />
            </label>
            <label className="sm:col-span-2 space-y-1">
              <span className="text-amber-300">{t('characterCreator.oaths')}</span>
              <input
                value={oaths}
                onChange={(e) => setOaths(e.target.value)}
                placeholder={t('characterCreator.optionalPlaceholder')}
                className="w-full rounded-lg border border-slate-800 bg-slate-950 px-2.5 py-1.5 text-slate-100"
              />
            </label>
            {role === 'dm' && (
              <label className="sm:col-span-2 space-y-1">
                <span className="text-amber-300">{t('characterCreator.pcSecret')}</span>
                <input
                  value={secrets}
                  onChange={(e) => setSecrets(e.target.value)}
                  placeholder={t('characterCreator.pcSecretPlaceholder')}
                  className="w-full rounded-lg border border-amber-500/30 bg-amber-950/20 px-2.5 py-1.5 text-amber-100"
                />
              </label>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-800 bg-slate-950/90 px-5 py-3 text-xs max-sm:px-4 max-sm:text-sm">
          <label className="flex items-center gap-2 text-slate-300 cursor-pointer max-sm:min-h-11">
            <input
              type="checkbox"
              checked={generatePortrait}
              onChange={(e) => setGeneratePortrait(e.target.checked)}
              className="accent-amber-500"
            />
            <Wand2 className="h-3.5 w-3.5 text-amber-300" />
            <span>{t('characterCreator.generatePortrait')}</span>
          </label>

          <div className="flex items-center gap-2 max-sm:w-full max-sm:grid max-sm:grid-cols-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-slate-700 bg-slate-900 px-3.5 py-2 font-semibold text-slate-300 hover:text-white cursor-pointer max-sm:min-h-11 pointer-coarse:min-h-11"
            >
              {t('common.cancel')}
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleSubmit(false)}
              className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-amber-500 hover:bg-amber-400 px-4 py-2 font-bold text-slate-950 cursor-pointer disabled:opacity-50 max-sm:min-h-11 pointer-coarse:min-h-11"
            >
              {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
              {t('characterCreator.createCharacter')}
            </button>
            {role === 'lobby' && (
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleSubmit(true)}
                className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-sky-500 hover:bg-sky-400 px-4 py-2 font-bold text-slate-950 cursor-pointer disabled:opacity-50 max-sm:min-h-11 max-sm:col-span-2 max-sm:order-first pointer-coarse:min-h-11"
              >
                {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                {t('characterCreator.createAndPlay')}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
