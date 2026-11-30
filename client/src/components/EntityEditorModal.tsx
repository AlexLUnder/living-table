import React, { useState } from 'react';
import { Plus, Save, Shield, Sparkles, Volume2, X } from 'lucide-react';
import type { Character, Npc, Role } from '../types';
import { useI18n } from '../i18n';

type EditorTarget = { kind: 'pc'; data: Character } | { kind: 'npc'; data: Npc };

interface EntityEditorModalProps {
  target: EditorTarget;
  role: Role;
  onClose: () => void;
  onSaveCharacter: (id: number, patch: Partial<Character>) => Promise<void>;
  onSaveNpc: (id: number, patch: Partial<Npc>) => Promise<void>;
}

// Voice ids are stored values; labels come from `entityEditor.voice.<id>`.
const VOICE_PRESETS = ['narrator', 'npc_male_deep', 'npc_female', 'npc_raspy', 'npc_neutral'] as const;

// NPC status values are stored as-is; labels come from `entityEditor.status.<value>`.
const NPC_STATUSES = ['vivo', 'ferito', 'ostile', 'morto', 'disperso'] as const;

function modString(score: number): string {
  const m = Math.floor((score - 10) / 2);
  return m >= 0 ? `+${m}` : `${m}`;
}

export const EntityEditorModal: React.FC<EntityEditorModalProps> = ({
  target,
  role,
  onClose,
  onSaveCharacter,
  onSaveNpc,
}) => {
  const { t, tOr } = useI18n();
  const [saving, setSaving] = useState(false);

  // PC state
  const pcInit = target.kind === 'pc' ? target.data : null;
  const [pcName, setPcName] = useState(pcInit?.name ?? '');
  const [pcRace, setPcRace] = useState(pcInit?.race ?? '');
  const [pcClass, setPcClass] = useState(pcInit?.charClass ?? '');
  const [pcLevel, setPcLevel] = useState(pcInit?.level ?? 1);
  const [pcHp, setPcHp] = useState(pcInit?.hp ?? 20);
  const [pcMaxHp, setPcMaxHp] = useState(pcInit?.maxHp ?? 20);
  const [pcAc, setPcAc] = useState(pcInit?.ac ?? 14);
  const [pcStats, setPcStats] = useState(
    pcInit?.stats ?? { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 }
  );
  const [pcInventory, setPcInventory] = useState<string[]>(pcInit?.inventory ?? []);
  const [pcSpells, setPcSpells] = useState<string[]>(pcInit?.spells ?? []);
  const [pcSpellSlots, setPcSpellSlots] = useState(
    pcInit?.spellSlots ?? { '1': { max: 2, used: 0 }, '2': { max: 1, used: 0 }, '3': { max: 0, used: 0 } }
  );
  const [pcTraits, setPcTraits] = useState(pcInit?.traits ?? '');
  const [pcIdeals, setPcIdeals] = useState(pcInit?.ideals ?? '');
  const [pcBonds, setPcBonds] = useState(pcInit?.bonds ?? '');
  const [pcFlaws, setPcFlaws] = useState(pcInit?.flaws ?? '');
  const [pcOaths, setPcOaths] = useState(pcInit?.oaths ?? '');
  const [pcSecrets, setPcSecrets] = useState(pcInit?.secrets ?? '');
  const [newItem, setNewItem] = useState('');
  const [newSpell, setNewSpell] = useState('');

  // NPC state
  const npcInit = target.kind === 'npc' ? target.data : null;
  const [npcName, setNpcName] = useState(npcInit?.name ?? '');
  const [npcRole, setNpcRole] = useState(npcInit?.role ?? '');
  const [npcStatus, setNpcStatus] = useState<Npc['status']>(npcInit?.status ?? 'vivo');
  const [npcVoice, setNpcVoice] = useState(npcInit?.voiceId ?? 'npc_neutral');
  const [npcPersonality, setNpcPersonality] = useState(npcInit?.personality ?? '');
  const [npcGoals, setNpcGoals] = useState(npcInit?.goals ?? '');
  const [npcSecrets, setNpcSecrets] = useState(npcInit?.secrets ?? '');

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      if (target.kind === 'pc') {
        await onSaveCharacter(target.data.id, {
          name: pcName,
          race: pcRace,
          charClass: pcClass,
          level: pcLevel,
          hp: pcHp,
          maxHp: pcMaxHp,
          ac: pcAc,
          stats: pcStats,
          inventory: pcInventory,
          spells: pcSpells,
          spellSlots: pcSpellSlots,
          traits: pcTraits,
          ideals: pcIdeals,
          bonds: pcBonds,
          flaws: pcFlaws,
          oaths: pcOaths,
          ...(role === 'dm' ? { secrets: pcSecrets } : {}),
        });
      } else {
        await onSaveNpc(target.data.id, {
          name: npcName,
          role: npcRole,
          status: npcStatus,
          voiceId: npcVoice,
          personality: npcPersonality,
          goals: npcGoals,
          secrets: npcSecrets,
        });
      }
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="sheet-overlay fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4">
      <div className="sheet-panel grimoire-panel w-full max-w-2xl max-h-[90dvh] flex flex-col rounded-2xl border shadow-2xl overflow-hidden animate-fade-slide">
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-3.5">
          <div className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-amber-400" />
            <h2 className="font-display text-base font-bold text-slate-100">
              {target.kind === 'pc'
                ? t('entityEditor.titlePc', { name: pcName })
                : t('entityEditor.titleNpc', { name: npcName })}
            </h2>
          </div>
          <button
            onClick={onClose}
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-white cursor-pointer pointer-coarse:min-h-11 pointer-coarse:min-w-11 pointer-coarse:flex pointer-coarse:items-center pointer-coarse:justify-center max-sm:min-h-11 max-sm:min-w-11 max-sm:flex max-sm:items-center max-sm:justify-center" aria-label={t('common.close')}
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={(e) => void handleSave(e)} className="flex-1 overflow-y-auto p-5 space-y-4 text-xs">
          {target.kind === 'pc' ? (
            <>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <label className="col-span-2 space-y-1">
                  <span className="text-slate-400">{t('entityEditor.name')}</span>
                  <input
                    value={pcName}
                    onChange={(e) => setPcName(e.target.value)}
                    className="w-full rounded-lg border border-slate-800 bg-slate-950 px-2.5 py-1.5 text-slate-100"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-slate-400">{t('entityEditor.race')}</span>
                  <input
                    value={pcRace}
                    onChange={(e) => setPcRace(e.target.value)}
                    className="w-full rounded-lg border border-slate-800 bg-slate-950 px-2.5 py-1.5 text-slate-100"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-slate-400">{t('entityEditor.level')}</span>
                  <input
                    type="number"
                    min={1}
                    max={20}
                    value={pcLevel}
                    onChange={(e) => setPcLevel(Number(e.target.value))}
                    className="w-full rounded-lg border border-slate-800 bg-slate-950 px-2.5 py-1.5 text-slate-100"
                  />
                </label>
                <label className="col-span-2 space-y-1">
                  <span className="text-slate-400">{t('entityEditor.charClass')}</span>
                  <input
                    value={pcClass}
                    onChange={(e) => setPcClass(e.target.value)}
                    className="w-full rounded-lg border border-slate-800 bg-slate-950 px-2.5 py-1.5 text-slate-100"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-slate-400">{t('entityEditor.hpMax')}</span>
                  <div className="flex gap-1">
                    <input
                      type="number"
                      value={pcHp}
                      onChange={(e) => setPcHp(Number(e.target.value))}
                      className="w-1/2 rounded-lg border border-slate-800 bg-slate-950 px-2 py-1.5 text-emerald-300"
                    />
                    <input
                      type="number"
                      value={pcMaxHp}
                      onChange={(e) => setPcMaxHp(Number(e.target.value))}
                      className="w-1/2 rounded-lg border border-slate-800 bg-slate-950 px-2 py-1.5 text-slate-100"
                    />
                  </div>
                </label>
                <label className="space-y-1">
                  <span className="text-slate-400 flex items-center gap-1"><Shield className="h-3 w-3" /> {t('entityEditor.ac')}</span>
                  <input
                    type="number"
                    value={pcAc}
                    onChange={(e) => setPcAc(Number(e.target.value))}
                    className="w-full rounded-lg border border-slate-800 bg-slate-950 px-2.5 py-1.5 text-sky-300"
                  />
                </label>
              </div>

              {/* 6 Caratteristiche 5e */}
              <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
                {(['str', 'dex', 'con', 'int', 'wis', 'cha'] as const).map((stat) => (
                  <div key={stat} className="grimoire-card rounded-xl p-2 text-center">
                    <div className="text-[10px] uppercase text-slate-400 font-semibold">{stat}</div>
                    <input
                      type="number"
                      min={1}
                      max={30}
                      value={pcStats[stat]}
                      onChange={(e) => setPcStats({ ...pcStats, [stat]: Number(e.target.value) })}
                      className="mt-1 w-full rounded bg-slate-950 text-center font-mono-num text-sm font-bold text-slate-100 border border-slate-800 py-0.5"
                    />
                    <div className="mt-0.5 font-mono-num text-[11px] text-amber-300">
                      {modString(pcStats[stat])}
                    </div>
                  </div>
                ))}
              </div>

              {/* Inventario & Incantesimi */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="grimoire-card rounded-xl p-3 space-y-2">
                  <div className="font-semibold text-slate-200">{t('entityEditor.inventory')}</div>
                  <div className="flex flex-wrap gap-1.5">
                    {pcInventory.map((it, i) => (
                      <span
                        key={i}
                        className="inline-flex items-center gap-1 rounded-lg bg-slate-900 border border-slate-800 px-2 py-0.5 text-[11px]"
                      >
                        {it}
                        <button
                          type="button"
                          onClick={() => setPcInventory(pcInventory.filter((_, idx) => idx !== i))}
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
                      placeholder={t('entityEditor.addItemPlaceholder')}
                      className="flex-1 rounded-lg border border-slate-800 bg-slate-950 px-2 py-1 text-slate-100"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        if (!newItem.trim()) return;
                        setPcInventory([...pcInventory, newItem.trim()]);
                        setNewItem('');
                      }}
                      className="rounded-lg bg-slate-800 px-2 text-amber-300 cursor-pointer"
                    >
                      <Plus className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                <div className="grimoire-card rounded-xl p-3 space-y-2">
                  <div className="font-semibold text-slate-200">{t('entityEditor.spells')}</div>
                  <div className="flex flex-wrap gap-1.5">
                    {pcSpells.map((sp, i) => (
                      <span
                        key={i}
                        className="inline-flex items-center gap-1 rounded-lg bg-sky-950/40 border border-sky-500/30 px-2 py-0.5 text-[11px] text-sky-200"
                      >
                        {sp}
                        <button
                          type="button"
                          onClick={() => setPcSpells(pcSpells.filter((_, idx) => idx !== i))}
                          className="text-sky-400 hover:text-rose-400 cursor-pointer"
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
                      placeholder={t('entityEditor.addSpellPlaceholder')}
                      className="flex-1 rounded-lg border border-slate-800 bg-slate-950 px-2 py-1 text-slate-100"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        if (!newSpell.trim()) return;
                        setPcSpells([...pcSpells, newSpell.trim()]);
                        setNewSpell('');
                      }}
                      className="rounded-lg bg-slate-800 px-2 text-sky-300 cursor-pointer"
                    >
                      <Plus className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  <div className="pt-2 border-t border-slate-800/80 flex items-center gap-2 text-[11px]">
                    <span className="text-slate-400">{t('entityEditor.slotsMax')}</span>
                    {(['1', '2', '3'] as const).map((lvl) => (
                      <label key={lvl} className="flex items-center gap-1 text-slate-300">
                        {t('entityEditor.slotLevel', { level: lvl })}
                        <input
                          type="number"
                          min={0}
                          max={6}
                          value={pcSpellSlots[lvl]?.max ?? 0}
                          onChange={(e) => {
                            const max = Math.max(0, Math.min(6, Number(e.target.value)));
                            setPcSpellSlots({
                              ...pcSpellSlots,
                              [lvl]: { max, used: Math.min(pcSpellSlots[lvl]?.used ?? 0, max) },
                            });
                          }}
                          className="w-10 rounded border border-slate-800 bg-slate-950 px-1 py-0.5 text-center text-sky-300"
                        />
                      </label>
                    ))}
                  </div>
                </div>
              </div>

              {/* Profilo di Coerenza */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <label className="space-y-1">
                  <span className="text-slate-400">{t('entityEditor.traits')}</span>
                  <textarea rows={2} value={pcTraits} onChange={(e) => setPcTraits(e.target.value)} className="w-full rounded-lg border border-slate-800 bg-slate-950 p-2 text-slate-100" />
                </label>
                <label className="space-y-1">
                  <span className="text-slate-400">{t('entityEditor.ideals')}</span>
                  <textarea rows={2} value={pcIdeals} onChange={(e) => setPcIdeals(e.target.value)} className="w-full rounded-lg border border-slate-800 bg-slate-950 p-2 text-slate-100" />
                </label>
                <label className="space-y-1">
                  <span className="text-slate-400">{t('entityEditor.bonds')}</span>
                  <textarea rows={2} value={pcBonds} onChange={(e) => setPcBonds(e.target.value)} className="w-full rounded-lg border border-slate-800 bg-slate-950 p-2 text-slate-100" />
                </label>
                <label className="space-y-1">
                  <span className="text-slate-400">{t('entityEditor.flaws')}</span>
                  <textarea rows={2} value={pcFlaws} onChange={(e) => setPcFlaws(e.target.value)} className="w-full rounded-lg border border-slate-800 bg-slate-950 p-2 text-slate-100" />
                </label>
                <label className="sm:col-span-2 space-y-1">
                  <span className="text-amber-300">{t('entityEditor.oaths')}</span>
                  <input value={pcOaths} onChange={(e) => setPcOaths(e.target.value)} className="w-full rounded-lg border border-amber-500/30 bg-slate-950 px-2.5 py-1.5 text-slate-100" />
                </label>
                {role === 'dm' && (
                  <label className="sm:col-span-2 space-y-1">
                    <span className="text-rose-300">{t('entityEditor.pcSecret')}</span>
                    <input value={pcSecrets} onChange={(e) => setPcSecrets(e.target.value)} className="w-full rounded-lg border border-rose-500/30 bg-slate-950 px-2.5 py-1.5 text-slate-100" />
                  </label>
                )}
              </div>
            </>
          ) : (
            <div className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="space-y-1">
                  <span className="text-slate-400">{t('entityEditor.npcName')}</span>
                  <input value={npcName} onChange={(e) => setNpcName(e.target.value)} className="w-full rounded-lg border border-slate-800 bg-slate-950 px-2.5 py-1.5 text-slate-100" />
                </label>
                <label className="space-y-1">
                  <span className="text-slate-400">{t('entityEditor.role')}</span>
                  <input value={npcRole} onChange={(e) => setNpcRole(e.target.value)} className="w-full rounded-lg border border-slate-800 bg-slate-950 px-2.5 py-1.5 text-slate-100" />
                </label>
                <label className="space-y-1">
                  <span className="text-slate-400">{t('entityEditor.status')}</span>
                  <select value={npcStatus} onChange={(e) => setNpcStatus(e.target.value as Npc['status'])} className="w-full rounded-lg border border-slate-800 bg-slate-950 px-2.5 py-1.5 text-slate-100">
                    {NPC_STATUSES.map((st) => (
                      <option key={st} value={st}>{tOr(`entityEditor.status.${st}`, st)}</option>
                    ))}
                  </select>
                </label>
                <label className="space-y-1">
                  <span className="text-slate-400 flex items-center gap-1"><Volume2 className="h-3 w-3 text-amber-400" /> {t('entityEditor.ttsVoice')}</span>
                  <select value={npcVoice} onChange={(e) => setNpcVoice(e.target.value)} className="w-full rounded-lg border border-slate-800 bg-slate-950 px-2.5 py-1.5 text-slate-100">
                    {VOICE_PRESETS.map((id) => (
                      <option key={id} value={id}>{tOr(`entityEditor.voice.${id}`, id)}</option>
                    ))}
                  </select>
                </label>
              </div>
              <label className="block space-y-1">
                <span className="text-slate-400">{t('entityEditor.personality')}</span>
                <textarea rows={2} value={npcPersonality} onChange={(e) => setNpcPersonality(e.target.value)} className="w-full rounded-lg border border-slate-800 bg-slate-950 p-2 text-slate-100" />
              </label>
              <label className="block space-y-1">
                <span className="text-slate-400">{t('entityEditor.goals')}</span>
                <textarea rows={2} value={npcGoals} onChange={(e) => setNpcGoals(e.target.value)} className="w-full rounded-lg border border-slate-800 bg-slate-950 p-2 text-slate-100" />
              </label>
              <label className="block space-y-1">
                <span className="text-amber-300">{t('entityEditor.npcSecret')}</span>
                <textarea rows={2} value={npcSecrets} onChange={(e) => setNpcSecrets(e.target.value)} className="w-full rounded-lg border border-amber-500/30 bg-slate-950 p-2 text-amber-100" />
              </label>
            </div>
          )}

          <div className="flex justify-end gap-2 pt-3 border-t border-slate-800">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-slate-700 bg-slate-950 px-4 py-2 text-slate-300 hover:text-white cursor-pointer"
            >
              {t('common.cancel')}
            </button>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 hover:bg-amber-400 px-4 py-2 font-bold text-slate-950 cursor-pointer disabled:opacity-50"
            >
              <Save className="h-3.5 w-3.5" /> {saving ? t('entityEditor.saving') : t('entityEditor.saveChanges')}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
