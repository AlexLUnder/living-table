import crypto from 'node:crypto';

// Limitatore in memoria dei tentativi PIN falliti (per IP + contatore globale).
const MAX_FAILURES_PER_IP = 5;
const BASE_LOCK_MS = 60_000;
const MAX_LOCK_MS = 15 * 60_000;
const GLOBAL_WINDOW_MS = 60_000;
const GLOBAL_MAX_FAILURES = 30;

interface IpState {
  failures: number;
  lockUntil: number;
  lockLevel: number;
}

const ipStates = new Map<string, IpState>();
let globalFailures: number[] = [];

function pruneGlobal(now: number): void {
  globalFailures = globalFailures.filter((t) => now - t < GLOBAL_WINDOW_MS);
}

/** Confronto a tempo costante (hash a lunghezza fissa + timingSafeEqual). */
export function safePinEqual(provided: string, expected: string): boolean {
  const a = crypto.createHash('sha256').update(String(provided)).digest();
  const b = crypto.createHash('sha256').update(String(expected)).digest();
  return crypto.timingSafeEqual(a, b);
}

/** Ritorna i secondi di attesa se l'IP (o il limite globale) è bloccato, altrimenti 0. */
export function pinLockRetryAfterSec(ip: string, now = Date.now()): number {
  const st = ipStates.get(ip);
  if (st && st.lockUntil > now) {
    return Math.ceil((st.lockUntil - now) / 1000);
  }
  pruneGlobal(now);
  if (globalFailures.length >= GLOBAL_MAX_FAILURES) {
    return Math.max(1, Math.ceil((globalFailures[0] + GLOBAL_WINDOW_MS - now) / 1000));
  }
  return 0;
}

export function recordPinFailure(ip: string, now = Date.now()): void {
  pruneGlobal(now);
  globalFailures.push(now);
  const st = ipStates.get(ip) ?? { failures: 0, lockUntil: 0, lockLevel: 0 };
  st.failures += 1;
  if (st.failures >= MAX_FAILURES_PER_IP) {
    st.lockUntil = now + Math.min(BASE_LOCK_MS * 2 ** st.lockLevel, MAX_LOCK_MS);
    st.lockLevel += 1;
    st.failures = 0;
  }
  ipStates.set(ip, st);
}

export function recordPinSuccess(ip: string): void {
  ipStates.delete(ip);
}
