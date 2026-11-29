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

/** Nomi con cui si raggiunge la macchina stessa: gli unici ammessi per il login DM senza PIN. */
export const LOCAL_HOSTNAMES: readonly string[] = ['localhost', '127.0.0.1', '[::1]'];

/** ALLOWED_HOSTS: nomi host (senza porta) separati da virgole, in minuscolo. */
export function parseAllowedHosts(raw: string): string[] {
  return raw
    .split(',')
    .map((h) => h.trim().toLowerCase().replace(/\.$/, ''))
    .filter(Boolean);
}

/** Nome host (senza porta, IPv6 tra parentesi quadre) da un'intestazione Host o dall'host di un URL. */
export function hostnameOf(hostHeader: string | undefined): string | null {
  if (!hostHeader || hostHeader.length > 255) return null;
  try {
    const url = new URL(`http://${hostHeader.trim()}`);
    if (url.username || url.password || url.pathname !== '/' || url.search || url.hash) return null;
    return url.hostname.toLowerCase().replace(/\.$/, '') || null;
  } catch {
    return null;
  }
}

/** Nome host di un'intestazione Origin (null se assente, `null` o non valida). */
export function originHostname(origin: string | undefined): string | null {
  if (!origin) return null;
  try {
    const url = new URL(origin);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    return url.hostname.toLowerCase().replace(/\.$/, '') || null;
  } catch {
    return null;
  }
}

/** True se il nome host è locale (localhost, 127.0.0.1, [::1]) o in ALLOWED_HOSTS. */
export function isLocalOrAllowedHostname(hostname: string | null, allowedHosts: readonly string[]): boolean {
  if (!hostname) return false;
  return LOCAL_HOSTNAMES.includes(hostname) || allowedHosts.includes(hostname);
}

/**
 * Regola del login DM senza PIN contro DNS rebinding e tunnel locali: tutte le intestazioni Host
 * (più X-Forwarded-Host se inoltrata da un proxy fidato) e l'Origin, se presente, devono indicare
 * un nome locale o in ALLOWED_HOSTS.
 */
export function loopbackHostsAllowed(
  hosts: Array<string | undefined>,
  origin: string | undefined,
  allowedHosts: readonly string[]
): boolean {
  const present = hosts.filter((h): h is string => typeof h === 'string' && h.trim() !== '');
  if (present.length === 0) return false;
  if (!present.every((h) => isLocalOrAllowedHostname(hostnameOf(h), allowedHosts))) return false;
  if (origin !== undefined && !isLocalOrAllowedHostname(originHostname(origin), allowedHosts)) return false;
  return true;
}
