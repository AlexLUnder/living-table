// Limiti di frequenza per sessione sulle funzioni che costano (ritratti, trascrizione vocale):
// secchiello di gettoni in memoria, uno per chiave. Si ricarica in modo continuo: `capacity`
// gettoni ogni `windowMs`.

export interface TakeResult {
  ok: boolean;
  /** Secondi da attendere prima del prossimo gettone (0 se ok). */
  retryAfterSec: number;
}

/** Numero massimo di chiavi tenute in memoria (oltre, si scartano i secchielli già pieni). */
const MAX_KEYS = 5000;

export class TokenBucketLimiter {
  private readonly buckets = new Map<string, { tokens: number; at: number }>();

  constructor(
    readonly capacity: number,
    readonly windowMs: number
  ) {
    if (!(capacity > 0) || !(windowMs > 0)) throw new Error('TokenBucketLimiter: capacity and window must be positive');
  }

  private refill(key: string, now: number): { tokens: number; at: number } {
    const b = this.buckets.get(key) ?? { tokens: this.capacity, at: now };
    const elapsed = Math.max(0, now - b.at);
    b.tokens = Math.min(this.capacity, b.tokens + (elapsed * this.capacity) / this.windowMs);
    b.at = now;
    return b;
  }

  /** Consuma un gettone per ciascuna chiave: passa solo se tutte ne hanno uno (e allora li toglie tutti). */
  take(keys: readonly string[], now = Date.now()): TakeResult {
    const states = keys.map((k) => [k, this.refill(k, now)] as const);
    const short = states.filter(([, b]) => b.tokens < 1);
    if (short.length > 0) {
      const waitMs = Math.max(...short.map(([, b]) => ((1 - b.tokens) * this.windowMs) / this.capacity));
      for (const [k, b] of states) this.buckets.set(k, b);
      return { ok: false, retryAfterSec: Math.max(1, Math.ceil(waitMs / 1000)) };
    }
    for (const [k, b] of states) {
      b.tokens -= 1;
      this.buckets.set(k, b);
    }
    if (this.buckets.size > MAX_KEYS) this.prune(now);
    return { ok: true, retryAfterSec: 0 };
  }

  private prune(now: number): void {
    for (const [k, b] of this.buckets) {
      if (this.refill(k, now).tokens >= this.capacity) this.buckets.delete(k);
    }
  }
}

/** Intero positivo da una variabile d'ambiente; vuoto o non valido = predefinito. */
export function envPositiveInt(raw: string | undefined, fallback: number): number {
  const v = (raw ?? '').trim();
  if (!/^[1-9][0-9]{0,6}$/.test(v)) return fallback;
  return Number(v);
}
