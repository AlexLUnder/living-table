import crypto from 'node:crypto';

// Limitatore in memoria dei tentativi PIN falliti (per IP + contatore globale), separato per ambito:
// 'dm' = PIN DM globale (impostazioni AI), 'campaign' = PIN delle campagne (verify-dm).
const MAX_FAILURES_PER_IP = 5;
const BASE_LOCK_MS = 60_000;
const MAX_LOCK_MS = 15 * 60_000;
const GLOBAL_WINDOW_MS = 60_000;
const GLOBAL_MAX_FAILURES = 30;
/** Dopo 30 minuti senza errori un IP torna al primo gradino del blocco e la sua voce viene rimossa. */
const IP_STATE_IDLE_MS = 30 * 60_000;
const PRUNE_EVERY_MS = 60_000;

/**
 * Ritardo fisso applicato a ogni verifica PIN (giusta o sbagliata) finché il tetto globale è superato.
 * PIN_GLOBAL_CAP_DELAY_MS serve solo ai test per accorciarlo: non va impostata in produzione.
 */
function globalCapDelayMs(): number {
  const raw = Number(process.env.PIN_GLOBAL_CAP_DELAY_MS);
  return Number.isFinite(raw) && raw >= 0 ? raw : 1000;
}

export type PinScope = 'dm' | 'campaign';

interface IpState {
  failures: number;
  lockUntil: number;
  lockLevel: number;
  lastFailureAt: number;
}

interface ScopeState {
  ipStates: Map<string, IpState>;
  globalFailures: number[];
  lastPruneAt: number;
  capWarned: boolean;
}

const scopes: Record<PinScope, ScopeState> = {
  dm: { ipStates: new Map(), globalFailures: [], lastPruneAt: 0, capWarned: false },
  campaign: { ipStates: new Map(), globalFailures: [], lastPruneAt: 0, capWarned: false },
};

function isIdle(st: IpState, now: number): boolean {
  return st.lockUntil <= now && now - st.lastFailureAt >= IP_STATE_IDLE_MS;
}

function prune(s: ScopeState, now: number): void {
  s.globalFailures = s.globalFailures.filter((t) => now - t < GLOBAL_WINDOW_MS);
  if (now - s.lastPruneAt < PRUNE_EVERY_MS) return;
  s.lastPruneAt = now;
  for (const [ip, st] of s.ipStates) {
    if (isIdle(st, now)) s.ipStates.delete(ip);
  }
}

function getIpState(s: ScopeState, ip: string, now: number): IpState | undefined {
  const st = s.ipStates.get(ip);
  if (st && isIdle(st, now)) {
    s.ipStates.delete(ip);
    return undefined;
  }
  return st;
}

/** Confronto a tempo costante (hash a lunghezza fissa + timingSafeEqual). */
export function safePinEqual(provided: string, expected: string): boolean {
  const a = crypto.createHash('sha256').update(String(provided)).digest();
  const b = crypto.createHash('sha256').update(String(expected)).digest();
  return crypto.timingSafeEqual(a, b);
}

/** Ritorna i secondi di attesa se questo IP è bloccato nell'ambito indicato, altrimenti 0. */
export function pinLockRetryAfterSec(scope: PinScope, ip: string, now = Date.now()): number {
  const s = scopes[scope];
  prune(s, now);
  const st = getIpState(s, ip, now);
  if (st && st.lockUntil > now) {
    return Math.ceil((st.lockUntil - now) / 1000);
  }
  return 0;
}

/**
 * Millisecondi di attesa prima di verificare un PIN: > 0 solo se il tetto globale di errori
 * dell'ambito è superato. Il tetto rallenta i tentativi ma non respinge chi ha il PIN giusto.
 */
export function pinGlobalDelayMs(scope: PinScope, now = Date.now()): number {
  const s = scopes[scope];
  prune(s, now);
  if (s.globalFailures.length < GLOBAL_MAX_FAILURES) {
    s.capWarned = false;
    return 0;
  }
  if (!s.capWarned) {
    s.capWarned = true;
    console.warn(
      `[PinGuard] Più di ${GLOBAL_MAX_FAILURES} PIN errati in un minuto (ambito ${scope}): verifiche PIN rallentate.`
    );
  }
  return globalCapDelayMs();
}

export function recordPinFailure(scope: PinScope, ip: string, now = Date.now()): void {
  const s = scopes[scope];
  prune(s, now);
  s.globalFailures.push(now);
  const st = getIpState(s, ip, now) ?? { failures: 0, lockUntil: 0, lockLevel: 0, lastFailureAt: now };
  st.failures += 1;
  st.lastFailureAt = now;
  if (st.failures >= MAX_FAILURES_PER_IP) {
    st.lockUntil = now + Math.min(BASE_LOCK_MS * 2 ** st.lockLevel, MAX_LOCK_MS);
    st.lockLevel += 1;
    st.failures = 0;
  }
  s.ipStates.set(ip, st);
}

export function recordPinSuccess(scope: PinScope, ip: string): void {
  scopes[scope].ipStates.delete(ip);
}
