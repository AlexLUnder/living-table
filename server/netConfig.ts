import net from 'node:net';

/** Codice di uscita per una configurazione non valida (EX_CONFIG di sysexits.h). */
export const EXIT_CONFIG = 78;

/**
 * Valida TRUST_PROXY. Valori ammessi: vuoto (nessun proxy), `loopback`, oppure un elenco
 * separato da virgole di IP o CIDR (anche misto con `loopback`). Numeri di hop, `true` e
 * qualsiasi altro valore vengono rifiutati: un numero di hop è aggirabile se il server è
 * raggiungibile direttamente.
 */
export function parseTrustProxy(raw: string): { ok: true; value: string | null } | { ok: false; error: string } {
  const value = raw.trim();
  if (!value) return { ok: true, value: null };
  const items = value.split(',').map((s) => s.trim());
  for (const item of items) {
    if (item === 'loopback') continue;
    const [addr, prefix, ...rest] = item.split('/');
    const family = net.isIP(addr ?? '');
    if (!family || rest.length > 0) {
      return { ok: false, error: `TRUST_PROXY: invalid value "${item}"` };
    }
    if (prefix !== undefined) {
      const max = family === 4 ? 32 : 128;
      if (!/^\d{1,3}$/.test(prefix) || Number(prefix) > max) {
        return { ok: false, error: `TRUST_PROXY: invalid CIDR prefix in "${item}"` };
      }
    }
  }
  return { ok: true, value: items.join(',') };
}
