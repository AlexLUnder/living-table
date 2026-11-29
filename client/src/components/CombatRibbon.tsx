import React, { useState } from 'react';
import { ChevronRight, Eye, EyeOff, Flag, Plus, Shield, Swords } from 'lucide-react';
import type { CombatEntry, Role } from '../types';
import { useI18n } from '../i18n';

interface CombatRibbonProps {
  role: Role;
  round: number;
  turnIndex: number;
  entries: CombatEntry[];
  onNextTurn: () => void;
  onEndCombat: () => void;
  onAddReinforcement: (data: {
    name: string;
    hp: number;
    ac: number;
    initiative?: number;
    hiddenFromPlayers: boolean;
  }) => void;
  onUpdateEntry: (
    entryId: number,
    patch: { initiative?: number; hp?: number; conditions?: string[]; hiddenFromPlayers?: boolean }
  ) => void;
}

// Stored values (sent to the server): keep in Italian; display via combat.condition.<lowercased>.
const CONDITIONS = ['Prono', 'Avvelenato', 'Concentrazione', 'Stordito', 'Accecato', 'Spaventato'];

export const CombatRibbon: React.FC<CombatRibbonProps> = ({
  role,
  round,
  turnIndex,
  entries,
  onNextTurn,
  onEndCombat,
  onAddReinforcement,
  onUpdateEntry,
}) => {
  const { t, tOr } = useI18n();
  const [editingEntryId, setEditingEntryId] = useState<number | null>(null);
  const [showAddForm, setShowAddForm] = useState(false);
  const [reinfName, setReinfName] = useState(() => t('combat.reinforcement'));
  const [reinfHp, setReinfHp] = useState(22);
  const [reinfAc, setReinfAc] = useState(14);
  const [reinfInit, setReinfInit] = useState('');
  const [reinfHidden, setReinfHidden] = useState(false);

  const safeIdx = entries.length > 0 ? turnIndex % entries.length : 0;

  return (
    <div className="z-20 border-b border-amber-500/30 bg-[#0b101b]/95 backdrop-blur-md px-3 py-2 space-y-2">
      <div className="flex items-center gap-3 overflow-x-auto">
        {/* Round Badge */}
        <div className="shrink-0 flex items-center gap-2 rounded-xl border border-rose-500/40 bg-rose-950/35 px-3 py-1.5">
          <Swords className="h-4 w-4 text-rose-400" />
          <div>
            <div className="text-[10px] uppercase tracking-wider text-rose-300 font-semibold">{t('combat.combat')}</div>
            <div className="font-display text-xs font-bold text-slate-100">{t('combat.round', { round })}</div>
          </div>
        </div>

        {/* Initiative Cards */}
        <div className="flex-1 flex items-center gap-2 overflow-x-auto py-0.5">
          {entries.map((entry, idx) => {
            const isTurn = idx === safeIdx;
            const hpPct = Math.max(0, Math.min(100, Math.round((entry.hp / Math.max(1, entry.maxHp)) * 100)));
            const isOpen = editingEntryId === entry.id;

            return (
              <div
                key={entry.id}
                className={`relative shrink-0 rounded-xl border px-3 py-1.5 min-w-[155px] transition ${
                  isTurn
                    ? 'border-amber-400 bg-amber-500/15 shadow-[0_0_16px_rgba(245,158,11,0.22)]'
                    : 'border-slate-800 bg-slate-950/80'
                } ${entry.hiddenFromPlayers ? 'opacity-70 border-dashed border-rose-500/50' : ''}`}
              >
                <div className="flex items-center justify-between gap-2 text-xs">
                  <button
                    type="button"
                    onClick={() => role === 'dm' && setEditingEntryId(isOpen ? null : entry.id)}
                    className={`truncate font-bold text-left ${
                      isTurn ? 'text-amber-200' : 'text-slate-100'
                    } ${role === 'dm' ? 'cursor-pointer hover:underline' : ''}`}
                  >
                    {entry.name}
                  </button>
                  <span className="font-mono-num rounded bg-slate-900 px-1.5 py-0.5 text-[10px] text-amber-300 border border-slate-800">
                    {entry.initiative}
                  </span>
                </div>

                <div className="mt-1 flex items-center justify-between text-[10px] text-slate-400">
                  <span className="inline-flex items-center gap-1">
                    <Shield className="h-2.5 w-2.5 text-sky-400" /> {t('combat.acValue', { ac: entry.ac })}
                  </span>
                  <span className="font-mono-num text-emerald-400">
                    {role === 'dm' || entry.isPlayer
                      ? `${entry.hp}/${entry.maxHp}`
                      : hpPct > 50
                        ? t('combat.statusUnhurt')
                        : hpPct > 20
                          ? t('combat.statusWounded')
                          : t('combat.statusCritical')}
                  </span>
                </div>

                <div className="mt-1 h-1 w-full rounded-full bg-slate-800 overflow-hidden">
                  <div
                    className={`h-full transition-all ${
                      hpPct > 50 ? 'bg-emerald-500' : hpPct > 20 ? 'bg-amber-500' : 'bg-rose-500'
                    }`}
                    style={{ width: `${hpPct}%` }}
                  />
                </div>

                {entry.conditions.length > 0 && (
                  <div className="mt-1 flex flex-wrap gap-1">
                    {entry.conditions.map((c) => (
                      <span
                        key={c}
                        className="rounded bg-purple-500/20 border border-purple-500/35 px-1 text-[9px] text-purple-200"
                      >
                        {tOr(`combat.condition.${c.toLowerCase()}`, c)}
                      </span>
                    ))}
                  </div>
                )}

                {role === 'dm' && isOpen && (
                  <div className="mt-2 pt-2 border-t border-slate-800 space-y-1.5 text-[10px]">
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-slate-400">{t('combat.initiativeShort')}</span>
                      <input
                        type="number"
                        defaultValue={entry.initiative}
                        onBlur={(e) => {
                          const val = Number(e.target.value);
                          if (!Number.isNaN(val) && val !== entry.initiative) {
                            onUpdateEntry(entry.id, { initiative: val });
                          }
                        }}
                        className="w-12 rounded border border-slate-700 bg-slate-900 px-1 py-0.5 text-center font-mono-num text-amber-300"
                      />
                      <button
                        onClick={() => onUpdateEntry(entry.id, { hiddenFromPlayers: !entry.hiddenFromPlayers })}
                        className="rounded bg-slate-800 p-1 text-slate-300 cursor-pointer"
                        title={t('combat.toggleHidden')}
                      >
                        {entry.hiddenFromPlayers ? <EyeOff className="h-3 w-3 text-rose-400" /> : <Eye className="h-3 w-3" />}
                      </button>
                    </div>
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-slate-400">{t('combat.hpShort')}</span>
                      <div className="flex gap-1">
                        {[-5, -1, 1, 5].map((d) => (
                          <button
                            key={d}
                            onClick={() => onUpdateEntry(entry.id, { hp: entry.hp + d })}
                            className={`rounded px-1.5 py-0.5 font-semibold cursor-pointer ${
                              d < 0 ? 'bg-rose-500/20 text-rose-300' : 'bg-emerald-500/20 text-emerald-300'
                            }`}
                          >
                            {d > 0 ? `+${d}` : d}
                          </button>
                        ))}
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-1">
                      {CONDITIONS.map((cond) => {
                        const has = entry.conditions.includes(cond);
                        return (
                          <button
                            key={cond}
                            onClick={() => {
                              const next = has
                                ? entry.conditions.filter((x) => x !== cond)
                                : [...entry.conditions, cond];
                              onUpdateEntry(entry.id, { conditions: next });
                            }}
                            className={`rounded px-1.5 py-0.5 border cursor-pointer ${
                              has
                                ? 'border-purple-400 bg-purple-500/25 text-purple-200'
                                : 'border-slate-800 bg-slate-900 text-slate-400'
                            }`}
                          >
                            {tOr(`combat.condition.${cond.toLowerCase()}`, cond)}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {/* DM Turn Controls */}
        {role === 'dm' && (
          <div className="shrink-0 flex items-center gap-1.5">
            <button
              onClick={() => setShowAddForm((v) => !v)}
              className="inline-flex items-center gap-1 rounded-xl border border-rose-500/40 bg-rose-950/35 hover:bg-rose-900/40 px-2.5 py-2 text-xs font-semibold text-rose-200 cursor-pointer"
              title={t('combat.addReinforcementTitle')}
            >
              <Plus className="h-3.5 w-3.5" /> {t('combat.reinforcement')}
            </button>
            <button
              onClick={onNextTurn}
              className="inline-flex items-center gap-1 rounded-xl bg-amber-500 hover:bg-amber-400 px-3 py-2 text-xs font-bold text-slate-950 shadow cursor-pointer"
            >
              {t('combat.nextTurn')} <ChevronRight className="h-3.5 w-3.5" />
            </button>
            <button
              onClick={onEndCombat}
              className="inline-flex items-center gap-1 rounded-xl border border-slate-700 bg-slate-950 hover:border-rose-500/60 hover:text-rose-300 px-2.5 py-2 text-xs text-slate-300 cursor-pointer"
              title={t('combat.endCombatTitle')}
            >
              <Flag className="h-3.5 w-3.5" /> {t('combat.endCombat')}
            </button>
          </div>
        )}
      </div>

      {role === 'dm' && showAddForm && (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-800 bg-slate-950/90 px-3 py-2 text-xs">
          <input
            value={reinfName}
            onChange={(e) => setReinfName(e.target.value)}
            placeholder={t('combat.reinforcementNamePlaceholder')}
            className="w-36 rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-slate-100"
          />
          <label className="flex items-center gap-1 text-slate-400">
            {t('combat.hpLabel')}
            <input
              type="number"
              value={reinfHp}
              onChange={(e) => setReinfHp(Number(e.target.value))}
              className="w-14 rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-slate-100"
            />
          </label>
          <label className="flex items-center gap-1 text-slate-400">
            {t('combat.acLabel')}
            <input
              type="number"
              value={reinfAc}
              onChange={(e) => setReinfAc(Number(e.target.value))}
              className="w-14 rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-slate-100"
            />
          </label>
          <input
            value={reinfInit}
            onChange={(e) => setReinfInit(e.target.value)}
            placeholder={t('combat.initiativeAutoPlaceholder')}
            className="w-24 rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-slate-100"
          />
          <label className="flex items-center gap-1 text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={reinfHidden}
              onChange={(e) => setReinfHidden(e.target.checked)}
              className="accent-rose-500"
            />
            {t('combat.hidden')}
          </label>
          <button
            onClick={() => {
              if (!reinfName.trim()) return;
              onAddReinforcement({
                name: reinfName.trim(),
                hp: reinfHp,
                ac: reinfAc,
                initiative: reinfInit.trim() ? Number(reinfInit) : undefined,
                hiddenFromPlayers: reinfHidden,
              });
              setShowAddForm(false);
            }}
            className="rounded-lg bg-rose-600 hover:bg-rose-500 px-3 py-1 font-semibold text-white cursor-pointer"
          >
            {t('combat.addToInitiative')}
          </button>
        </div>
      )}
    </div>
  );
};
