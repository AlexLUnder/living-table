import crypto from 'node:crypto';
import net from 'node:net';

// Limitatore in memoria dei tentativi PIN falliti (per IP + contatore globale), separato per ambito:
// 'dm' = PIN DM globale (login DM), 'campaign' = PIN delle campagne (verify-dm),
// 'join' = codici di accesso al tavolo (giocatori e TV).
const MAX_FAILURES_PER_IP = 5;
const BASE_LOCK_MS = 60_000;
const MAX_LOCK_MS = 15 * 60_000;
const GLOBAL_WINDOW_MS = 60_000;
const GLOBAL_MAX_FAILURES = 30;
/** Dopo 30 minuti senza errori un IP torna al primo gradino del blocco e la sua voce viene rimossa. */
const IP_STATE_IDLE_MS = 30 * 60_000;
const PRUNE_EVERY_MS = 60_000;

/** Verifiche in attesa nella coda seriale oltre le quali si risponde 429. */
export const PIN_QUEUE_MAX_WAITING = 20;

/**
 * Intervallo fra due verifiche PIN (giuste o sbagliate) finché il tetto globale è superato:
 * le verifiche passano una alla volta. PIN_GLOBAL_CAP_DELAY_MS serve solo ai test per accorciarlo.
 */
function globalCapDelayMs(): number {
  const raw = Number(process.env.PIN_GLOBAL_CAP_DELAY_MS);
  return Number.isFinite(raw) && raw >= 0 ? raw : 1000;
}

export type PinScope = 'dm' | 'campaign' | 'join';

/**
 * Chiave del limitatore per un indirizzo: IPv4 (anche mappato in IPv6) così com'è,
 * IPv6 raggruppato per /64 (un singolo host di solito controlla tutto il proprio /64).
 */
export function pinLimiterKey(ip: string): string {
  const raw = String(ip ?? '').trim();
  const mapped = raw.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i);
  if (mapped) return mapped[1];
  if (net.isIPv6(raw)) {
    const groups = expandIpv6(raw);
    if (groups) return `${groups.slice(0, 4).join(':')}::/64`;
  }
  return raw;
}

function expandIpv6(ip: string): string[] | null {
  let addr = ip.split('%')[0].toLowerCase();
  // Coda IPv4 (es. 64:ff9b::1.2.3.4): convertita in due gruppi esadecimali.
  const v4 = addr.match(/(\d+\.\d+\.\d+\.\d+)$/);
  if (v4) {
    const p = v4[1].split('.').map(Number);
    addr = addr.slice(0, -v4[1].length) + `${((p[0] << 8) | p[1]).toString(16)}:${((p[2] << 8) | p[3]).toString(16)}`;
  }
  const halves = addr.split('::');
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(':') : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  const fill = halves.length === 2 ? 8 - head.length - tail.length : 0;
  if (fill < 0) return null;
  const groups = [...head, ...Array(fill).fill('0'), ...tail];
  if (groups.length !== 8) return null;
  return groups.map((g) => (parseInt(g, 16) || 0).toString(16));
}

/**
 * Coda seriale limitata: le verifiche entrano una alla volta, con `delayMs` fra l'una e l'altra.
 * `enter()` risolve true quando è il proprio turno, false subito se in attesa ci sono già `maxWaiting` verifiche.
 */
export class SerialPinQueue {
  private chain: Promise<void> = Promise.resolve();
  private waitingCount = 0;

  constructor(
    private readonly opts: {
      maxWaiting: number;
      delayMs: () => number;
      sleep?: (ms: number) => Promise<void>;
    }
  ) {}

  get waiting(): number {
    return this.waitingCount;
  }

  enter(): Promise<boolean> {
    if (this.waitingCount >= this.opts.maxWaiting) return Promise.resolve(false);
    this.waitingCount += 1;
    const sleep = this.opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
    const turn = this.chain.then(() => sleep(this.opts.delayMs()));
    this.chain = turn.catch(() => undefined);
    return turn.then(
      () => {
        this.waitingCount -= 1;
        return true;
      },
      () => {
        this.waitingCount -= 1;
        return false;
      }
    );
  }
}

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

function newScope(): ScopeState {
  return { ipStates: new Map(), globalFailures: [], lastPruneAt: 0, capWarned: false };
}

const scopes: Record<PinScope, ScopeState> = {
  dm: newScope(),
  campaign: newScope(),
  join: newScope(),
};

const queues: Record<PinScope, SerialPinQueue> = {
  dm: new SerialPinQueue({ maxWaiting: PIN_QUEUE_MAX_WAITING, delayMs: globalCapDelayMs }),
  campaign: new SerialPinQueue({ maxWaiting: PIN_QUEUE_MAX_WAITING, delayMs: globalCapDelayMs }),
  join: new SerialPinQueue({ maxWaiting: PIN_QUEUE_MAX_WAITING, delayMs: globalCapDelayMs }),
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
  const st = getIpState(s, pinLimiterKey(ip), now);
  if (st && st.lockUntil > now) {
    return Math.ceil((st.lockUntil - now) / 1000);
  }
  return 0;
}

/** True se il tetto globale di errori dell'ambito è superato (verifiche da mettere in coda). */
export function pinGlobalCapExceeded(scope: PinScope, now = Date.now()): boolean {
  const s = scopes[scope];
  prune(s, now);
  if (s.globalFailures.length < GLOBAL_MAX_FAILURES) {
    s.capWarned = false;
    return false;
  }
  if (!s.capWarned) {
    s.capWarned = true;
    console.warn(
      `[PinGuard] Più di ${GLOBAL_MAX_FAILURES} PIN errati in un minuto (ambito ${scope}): verifiche PIN rallentate, una alla volta.`
    );
  }
  return true;
}

/**
 * Attende il proprio turno prima di verificare un PIN. Sotto il tetto globale passa subito;
 * oltre il tetto le verifiche passano una alla volta (coda limitata). False = coda piena (rispondere 429).
 */
export async function awaitPinTurn(scope: PinScope, now = Date.now()): Promise<boolean> {
  if (!pinGlobalCapExceeded(scope, now)) return true;
  return queues[scope].enter();
}

export function recordPinFailure(scope: PinScope, rawIp: string, now = Date.now()): void {
  const s = scopes[scope];
  const ip = pinLimiterKey(rawIp);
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
  scopes[scope].ipStates.delete(pinLimiterKey(ip));
}
