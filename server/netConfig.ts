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

// --- Rete di casa: ingresso senza codice per giocatori e TV (TRUSTED_LAN_CIDRS) ---

/** Intervallo IPv4 come intero senza segno e lunghezza del prefisso. */
export interface Ipv4Cidr {
  /** Forma canonica `a.b.c.d/nn`. */
  text: string;
  network: number;
  prefix: number;
}

/** Prefisso più largo ammesso in TRUSTED_LAN_CIDRS (/16 o più stretto). */
export const LAN_CIDR_MIN_PREFIX = 16;

/** IPv4 in notazione decimale puntata stretta (niente zeri iniziali, niente forme abbreviate). Null se non valido. */
export function parseIpv4(text: string): number | null {
  const parts = text.split('.');
  if (parts.length !== 4) return null;
  let n = 0;
  for (const p of parts) {
    if (!/^(0|[1-9][0-9]{0,2})$/.test(p)) return null;
    const v = Number(p);
    if (v > 255) return null;
    n = n * 256 + v;
  }
  return n;
}

export function formatIpv4(n: number): string {
  return [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join('.');
}

function maskOf(prefix: number): number {
  return prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
}

function inRange(ip: number, network: number, prefix: number): boolean {
  const mask = maskOf(prefix);
  return ((ip & mask) >>> 0) === ((network & mask) >>> 0);
}

/** Blocchi privati RFC 1918. */
const RFC1918: ReadonlyArray<[number, number]> = [
  [parseIpv4('10.0.0.0')!, 8],
  [parseIpv4('172.16.0.0')!, 12],
  [parseIpv4('192.168.0.0')!, 16],
];

/**
 * Valida TRUSTED_LAN_CIDRS: vuota (funzione spenta) oppure un elenco separato da virgole di intervalli
 * IPv4 privati RFC 1918 con prefisso esplicito da /16 a /32 e senza bit di host. Rifiuta tutto il resto
 * (0.0.0.0/0, intervalli pubblici, loopback, 100.64.0.0/10 di Tailscale, link-local, IPv6, valori
 * malformati, 10.0.0.0/8 e 172.16.0.0/12 interi perché troppo larghi).
 */
export function parseTrustedLanCidrs(raw: string): { ok: true; value: Ipv4Cidr[] } | { ok: false; error: string } {
  const value = raw.trim();
  if (!value) return { ok: true, value: [] };
  const out: Ipv4Cidr[] = [];
  for (const rawItem of value.split(',')) {
    const item = rawItem.trim();
    const fail = (why: string) => ({ ok: false as const, error: `TRUSTED_LAN_CIDRS: "${item}" ${why}` });
    if (!item) return fail('is empty (check for a stray comma)');
    if (item.includes(':')) return fail('is IPv6: only IPv4 home-network ranges are accepted');
    const m = item.match(/^([0-9.]+)\/([0-9]{1,2})$/);
    if (!m) return fail('is not an IPv4 range written as a.b.c.d/nn');
    const network = parseIpv4(m[1]);
    const prefix = Number(m[2]);
    if (network === null || prefix > 32) return fail('is not a valid IPv4 range');
    if (inRange(network, parseIpv4('127.0.0.0')!, 8)) return fail('is loopback: it can never be the home network');
    if (inRange(network, parseIpv4('100.64.0.0')!, 10)) return fail('is in 100.64.0.0/10 (Tailscale / carrier-grade NAT), not the home network');
    if (inRange(network, parseIpv4('169.254.0.0')!, 16)) return fail('is link-local, not the home network');
    if (!RFC1918.some(([net, p]) => inRange(network, net, p) && prefix >= p)) {
      return fail('is not a private home-network range (only 10.x, 172.16-31.x and 192.168.x are accepted)');
    }
    if (prefix < LAN_CIDR_MIN_PREFIX) {
      return fail(`is too wide: use /${LAN_CIDR_MIN_PREFIX} or narrower (for example 192.168.1.0/24)`);
    }
    if (((network & ~maskOf(prefix)) >>> 0) !== 0) {
      return fail(`has host bits set: did you mean ${formatIpv4((network & maskOf(prefix)) >>> 0)}/${prefix}?`);
    }
    const text = `${formatIpv4(network)}/${prefix}`;
    if (!out.some((c) => c.text === text)) out.push({ text, network, prefix });
  }
  return { ok: true, value: out };
}

/** True se l'intervallo sta in 172.16.0.0/12, dove Docker crea le sue reti bridge. */
export function cidrOverlapsDockerRange(c: Ipv4Cidr): boolean {
  return inRange(c.network, parseIpv4('172.16.0.0')!, 12);
}

/** LAN_EXCLUDE_IPS: indirizzi IPv4 mai considerati di casa (es. il router). */
export function parseLanExcludeIps(raw: string): { ok: true; value: string[] } | { ok: false; error: string } {
  const value = raw.trim();
  if (!value) return { ok: true, value: [] };
  const out: string[] = [];
  for (const rawItem of value.split(',')) {
    const item = rawItem.trim();
    const n = parseIpv4(item);
    if (n === null) return { ok: false, error: `LAN_EXCLUDE_IPS: "${item}" is not an IPv4 address` };
    const text = formatIpv4(n);
    if (!out.includes(text)) out.push(text);
  }
  return { ok: true, value: out };
}

/** Indirizzo del peer TCP normalizzato: `::ffff:a.b.c.d` -> `a.b.c.d`, minuscolo. */
export function normalizePeerAddress(addr: string | undefined): string {
  if (!addr) return '';
  const lower = addr.trim().toLowerCase();
  const m = lower.match(/^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/);
  return m ? m[1] : lower;
}

/** True per 127.0.0.0/8 e ::1 (dopo la normalizzazione). */
export function isLoopbackAddress(addr: string): boolean {
  if (addr === '::1') return true;
  const n = parseIpv4(addr);
  return n !== null && inRange(n, parseIpv4('127.0.0.0')!, 8);
}

/** True se l'indirizzo (IPv4 normalizzato) cade in uno degli intervalli. */
export function ipv4InCidrs(addr: string, cidrs: readonly Ipv4Cidr[]): boolean {
  const n = parseIpv4(addr);
  return n !== null && cidrs.some((c) => inRange(n, c.network, c.prefix));
}

/** Intestazioni che indicano una richiesta inoltrata da un proxy: con una di queste niente ingresso senza codice. */
export const FORWARDING_HEADERS = ['x-forwarded-for', 'forwarded', 'x-real-ip'] as const;

/**
 * Decisione «rete di casa» sull'indirizzo reale della connessione (mai req.ip): niente intestazioni di
 * inoltro, peer non loopback, non un proxy fidato, non escluso e dentro TRUSTED_LAN_CIDRS. `testAlias`
 * (solo test, vedi testLanAliasFromEnv) tratta un indirizzo loopback preciso come se fosse di casa.
 */
export function isTrustedLanPeer(opts: {
  remoteAddress: string | undefined;
  headers: Record<string, string | string[] | undefined>;
  cidrs: readonly Ipv4Cidr[];
  excludeIps: readonly string[];
  isTrustedProxy: (addr: string) => boolean;
  testAlias?: string | null;
}): boolean {
  if (opts.cidrs.length === 0) return false;
  if (FORWARDING_HEADERS.some((h) => opts.headers[h] !== undefined)) return false;
  const rawPeer = opts.remoteAddress ?? '';
  const peer = normalizePeerAddress(rawPeer);
  if (!peer || opts.excludeIps.includes(peer)) return false;
  if (opts.isTrustedProxy(rawPeer) || opts.isTrustedProxy(peer)) return false;
  if (opts.testAlias && peer === opts.testAlias) return true;
  if (isLoopbackAddress(peer)) return false;
  return ipv4InCidrs(peer, opts.cidrs);
}

/**
 * Host per l'ingresso senza codice (contro il DNS rebinding): una sola intestazione Host, con un nome
 * nell'elenco ammesso; l'Origin, se presente, deve indicare lo stesso host e la stessa porta.
 */
export function lanHostAllowed(
  host: string | string[] | undefined,
  origin: string | undefined,
  allowedHostnames: readonly string[]
): boolean {
  if (typeof host !== 'string' || !host.trim()) return false;
  const hostname = hostnameOf(host);
  if (!hostname || !allowedHostnames.includes(hostname)) return false;
  if (origin === undefined) return true;
  try {
    const url = new URL(origin);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return false;
    return url.host.toLowerCase() === host.trim().toLowerCase().replace(/\.(:\d+)?$/, '$1');
  } catch {
    return false;
  }
}

/** Nome host di un indirizzo di ascolto, come compare in un'intestazione Host (IPv6 tra parentesi). */
function hostnameForListenAddress(addr: string): string {
  return net.isIP(addr) === 6 ? `[${addr.toLowerCase()}]` : addr.toLowerCase();
}

/**
 * Nomi host ammessi per l'ingresso senza codice: gli stessi della regola loopback del DM (localhost,
 * 127.0.0.1, [::1], ALLOWED_HOSTS), più gli IP su cui il server ascolta (HOST) e gli host di
 * INVITE_BASE_URLS. Un nome DNS esterno scelto da un sito qualsiasi non c'è: il DNS rebinding si ferma.
 */
export function lanHostnameAllowlist(
  allowedHosts: readonly string[],
  listenHosts: readonly string[],
  inviteHostnames: readonly string[]
): string[] {
  const out = new Set<string>(LOCAL_HOSTNAMES);
  for (const h of allowedHosts) out.add(h);
  for (const h of listenHosts) if (net.isIP(h)) out.add(hostnameForListenAddress(h));
  for (const h of inviteHostnames) out.add(h);
  return [...out];
}

// --- HOST: uno o più indirizzi di ascolto ---

const UNSPECIFIED_ADDRESSES = new Set(['0.0.0.0', '::', '[::]', '::0', '0:0:0:0:0:0:0:0']);

/**
 * HOST come elenco separato da virgole (es. `127.0.0.1,192.168.1.20`). Vuoto = tutte le interfacce,
 * come prima. Con TRUSTED_LAN_CIDRS impostata servono indirizzi IP espliciti: niente vuoto, 0.0.0.0 o ::.
 */
export function parseListenHosts(
  raw: string,
  lanEnabled: boolean
): { ok: true; value: string[] } | { ok: false; error: string } {
  const items = raw
    .split(',')
    .map((s) => s.trim().replace(/^\[(.*)\]$/, '$1'))
    .filter(Boolean);
  const unique = [...new Set(items)];
  for (const item of unique) {
    if (!net.isIP(item) && !/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$/i.test(item)) {
      return { ok: false, error: `HOST: "${item}" is not an IP address or host name` };
    }
  }
  if (lanEnabled) {
    const explain =
      'With TRUSTED_LAN_CIDRS set, HOST must list explicit IP addresses, e.g. HOST=127.0.0.1,192.168.1.20 ' +
      '(loopback for the local reverse proxy plus this machine\'s home-network address), never 0.0.0.0 or ::';
    if (unique.length === 0) return { ok: false, error: `HOST is empty (all interfaces). ${explain}` };
    for (const item of unique) {
      if (UNSPECIFIED_ADDRESSES.has(item.toLowerCase())) return { ok: false, error: `HOST contains "${item}". ${explain}` };
      if (!net.isIP(item)) return { ok: false, error: `HOST contains the name "${item}". ${explain}` };
    }
  }
  return { ok: true, value: unique };
}

// --- INVITE_BASE_URLS: indirizzi da proporre nei QR code d'invito ---

export type InviteUrlKind = 'tailscale' | 'home' | 'other';

export interface InviteBaseUrl {
  /** Origine senza barra finale (es. `https://table.tail1234.ts.net`). */
  url: string;
  hostname: string;
  kind: InviteUrlKind;
}

/** Etichetta dedotta dall'indirizzo: Tailscale (.ts.net, 100.64.0.0/10), rete di casa (IP privati, .local, .lan, .home.arpa) o altro. */
export function inviteUrlKind(hostname: string): InviteUrlKind {
  const h = hostname.toLowerCase();
  const ip = parseIpv4(h);
  if (h.endsWith('.ts.net') || (ip !== null && inRange(ip, parseIpv4('100.64.0.0')!, 10))) return 'tailscale';
  if (ip !== null && RFC1918.some(([net, p]) => inRange(ip, net, p))) return 'home';
  if (/\.(local|lan|home|home\.arpa|internal)$/.test(h)) return 'home';
  return 'other';
}

/**
 * Valida INVITE_BASE_URLS: URL assoluti http/https separati da virgole, senza credenziali, percorso,
 * query o frammento (al massimo una barra finale).
 */
export function parseInviteBaseUrls(raw: string): { ok: true; value: InviteBaseUrl[] } | { ok: false; error: string } {
  const value = raw.trim();
  if (!value) return { ok: true, value: [] };
  const out: InviteBaseUrl[] = [];
  for (const rawItem of value.split(',')) {
    const item = rawItem.trim();
    const fail = (why: string) => ({ ok: false as const, error: `INVITE_BASE_URLS: "${item}" ${why}` });
    let url: URL;
    try {
      url = new URL(item);
    } catch {
      return fail('is not an absolute URL');
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return fail('must start with http:// or https://');
    if (url.username || url.password || /@/.test(item.split('//')[1] ?? '')) return fail('must not contain credentials');
    if (url.pathname !== '/' || url.search || url.hash || /[?#]/.test(item)) {
      return fail('must be just scheme, host and optional port (no path, query or fragment)');
    }
    if (!/^https?:\/\/[^/]+\/?$/i.test(item)) return fail('must be just scheme, host and optional port');
    const hostname = url.hostname.toLowerCase().replace(/\.$/, '');
    if (!hostname) return fail('has no host');
    const origin = url.origin;
    if (!out.some((u) => u.url === origin)) out.push({ url: origin, hostname, kind: inviteUrlKind(hostname) });
  }
  return { ok: true, value: out };
}

// --- Solo test ---

/** Variabile che, SOLO nei test, fa trattare un indirizzo loopback preciso come «rete di casa». */
export const TEST_LAN_PEER_ENV = 'LT_TEST_LAN_PEER';

/**
 * SOLO TEST. I test girano tutti su 127.0.0.x e il loopback non è mai «rete di casa»: per provare
 * l'ingresso senza codice serve un alias. È attivo solo se TUTTE le condizioni valgono:
 * NODE_ENV=test, LT_TEST_LAN_PEER impostata a un indirizzo 127.x.y.z diverso da 127.0.0.1, e il server
 * eseguito dai sorgenti TypeScript (tsx): la build di produzione (dist-server/*.js, Docker con
 * NODE_ENV=production) lo ignora sempre. Ritorna l'alias, oppure null con un motivo se è ignorato.
 */
export function testLanAliasFromEnv(
  env: Record<string, string | undefined>,
  runningFromTsSource: boolean
): { alias: string | null; ignoredReason: string | null } {
  const raw = (env[TEST_LAN_PEER_ENV] ?? '').trim();
  if (!raw) return { alias: null, ignoredReason: null };
  if (env.NODE_ENV !== 'test') return { alias: null, ignoredReason: 'NODE_ENV is not "test"' };
  if (!runningFromTsSource) return { alias: null, ignoredReason: 'not running from the TypeScript sources (production build)' };
  const n = parseIpv4(raw);
  if (n === null || !inRange(n, parseIpv4('127.0.0.0')!, 8) || raw === '127.0.0.1') {
    return { alias: null, ignoredReason: 'it must be a loopback alias like 127.0.0.2' };
  }
  return { alias: raw, ignoredReason: null };
}
