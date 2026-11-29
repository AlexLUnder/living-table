import { tr } from './i18n.js';
import type { Language } from './types.js';

export interface DiceRollResult {
  expression: string;
  count: number;
  sides: number;
  modifier: number;
  mode: 'normal' | 'adv' | 'dis';
  rolls: number[];
  keptRolls: number[];
  total: number;
  isNat20: boolean;
  isNat1: boolean;
  isSecret: boolean;
  formatted: string;
}

export function parseDiceCommand(input: string, language: Language = 'it'): DiceRollResult | null {
  const trimmed = input.trim();
  const match = trimmed.match(/^\/(r|roll|gm)\s+(.+)$/i);
  if (!match) return null;

  const isSecret = match[1].toLowerCase() === 'gm';
  const rawExpr = match[2].trim();
  const exprMatch = rawExpr.match(
    /^(\d{1,2})?d(\d{1,3})\s*([+-]\s*\d+)?(?:\s+(adv|dis|vantaggio|svantaggio|advantage|disadvantage))?$/i
  );
  if (!exprMatch) return null;

  const count = Math.min(Math.max(Number(exprMatch[1] ?? 1), 1), 20);
  const sides = Math.min(Math.max(Number(exprMatch[2]), 2), 1000);
  const modifier = exprMatch[3] ? Number(exprMatch[3].replace(/\s+/g, '')) : 0;
  const modeToken = exprMatch[4]?.toLowerCase();
  const mode: 'normal' | 'adv' | 'dis' =
    modeToken === 'adv' || modeToken === 'vantaggio' || modeToken === 'advantage'
      ? 'adv'
      : modeToken === 'dis' || modeToken === 'svantaggio' || modeToken === 'disadvantage'
        ? 'dis'
        : 'normal';

  const rollOnce = () => Math.floor(Math.random() * sides) + 1;

  let rolls: number[] = [];
  let keptRolls: number[] = [];

  if (count === 1 && sides === 20 && mode !== 'normal') {
    const r1 = rollOnce();
    const r2 = rollOnce();
    rolls = [r1, r2];
    keptRolls = [mode === 'adv' ? Math.max(r1, r2) : Math.min(r1, r2)];
  } else {
    for (let i = 0; i < count; i++) {
      rolls.push(rollOnce());
    }
    keptRolls = [...rolls];
  }

  const sumKept = keptRolls.reduce((acc, n) => acc + n, 0);
  const total = sumKept + modifier;

  const isNat20 = count === 1 && sides === 20 && keptRolls[0] === 20;
  const isNat1 = count === 1 && sides === 20 && keptRolls[0] === 1;

  const modStr = modifier === 0 ? '' : modifier > 0 ? ` + ${modifier}` : ` - ${Math.abs(modifier)}`;
  const modeLabel =
    mode === 'adv' ? tr(language, 'dice.advantage') : mode === 'dis' ? tr(language, 'dice.disadvantage') : '';
  const critLabel = isNat20 ? tr(language, 'dice.crit') : isNat1 ? tr(language, 'dice.fumble') : '';
  const prefix = tr(language, isSecret ? 'dice.secretRoll' : 'dice.roll');

  return {
    expression: rawExpr,
    count,
    sides,
    modifier,
    mode,
    rolls,
    keptRolls,
    total,
    isNat20,
    isNat1,
    isSecret,
    formatted: `${prefix} ${count}d${sides}${modStr}${modeLabel}: [${rolls.join(', ')}]${modStr} = **${total}**${critLabel}`,
  };
}
