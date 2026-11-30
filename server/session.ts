import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

// Sessioni senza stato: cookie firmato con HMAC-SHA256, nessun account utente.

export const SESSION_COOKIE = 'lt_session';
export const DM_SESSION_TTL_SEC = 7 * 24 * 60 * 60;
export const TABLE_SESSION_TTL_SEC = 30 * 24 * 60 * 60;
/** Sessioni «lan» (ingresso senza codice dalla rete di casa): 12 ore. */
export const LAN_SESSION_TTL_SEC = 12 * 60 * 60;

export type SessionRole = 'dm' | 'player' | 'tv';

export interface SessionPayload {
  role: SessionRole;
  /** Campagna della sessione (giocatore/TV). Assente per il DM, che può entrare in qualsiasi campagna. */
  campaignId?: number;
  /** Personaggio del giocatore. */
  characterId?: number;
  /** Campagne con PIN proprio sbloccate dal DM in questa sessione. */
  dmUnlocked?: number[];
  /** DM: impronta del DM_PIN in vigore alla firma (cambiare DM_PIN fa uscire tutti i DM). */
  pinFp?: string;
  /** Giocatore/TV: epoca delle sessioni della campagna alla firma («fai uscire tutti» la incrementa). */
  epoch?: number;
  /**
   * `lan`: giocatore/TV entrato senza codice dalla rete di casa. Vale solo finché le richieste arrivano
   * ancora direttamente da un indirizzo fidato e solo con la configurazione LAN in vigore alla firma.
   */
  kind?: 'lan';
  /** Sessione `lan`: impronta di TRUSTED_LAN_CIDRS + LAN_EXCLUDE_IPS alla firma (cambiarle fa uscire tutti). */
  lanFp?: string;
  iat: number;
  exp: number;
}

/** Lunghezza minima di SESSION_SECRET impostata a mano (un segreto corto si trova per forza bruta). */
export const SESSION_SECRET_MIN_LENGTH = 32;

/** Errore di configurazione se SESSION_SECRET è impostata ma troppo corta; null se va bene (o è vuota). */
export function sessionSecretError(envSecret: string): string | null {
  if (!envSecret || envSecret.length >= SESSION_SECRET_MIN_LENGTH) return null;
  return `SESSION_SECRET is too short (${envSecret.length} characters, at least ${SESSION_SECRET_MIN_LENGTH} required)`;
}

/**
 * Segreto HMAC: SESSION_SECRET se impostata, altrimenti 32 byte casuali generati una volta e
 * salvati in `<cartella del database>/session-secret` (permessi 0600).
 */
export function loadSessionSecret(envSecret: string, dbPath: string): Buffer {
  const err = sessionSecretError(envSecret);
  if (err) throw new Error(err);
  if (envSecret) return Buffer.from(envSecret, 'utf8');
  const file = path.join(path.dirname(dbPath), 'session-secret');
  try {
    const existing = fs.readFileSync(file);
    if (existing.length >= 32) return existing;
  } catch {
    // File assente: lo crea sotto.
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const secret = crypto.randomBytes(32);
  fs.writeFileSync(file, secret, { mode: 0o600 });
  try {
    fs.chmodSync(file, 0o600);
  } catch {
    // Filesystem senza permessi POSIX: ignora.
  }
  return secret;
}

function b64url(buf: Buffer): string {
  return buf.toString('base64url');
}

function hmac(secret: Buffer, data: string): Buffer {
  return crypto.createHmac('sha256', secret).update(data).digest();
}

/** Marcatore dell'impronta quando DM_PIN non è impostato (solo loopback). */
export const NO_DM_PIN_FINGERPRINT = 'nopin';

/**
 * Impronta breve del DM_PIN legata al segreto di sessione: i primi 9 byte di un HMAC, in base64url.
 * Non rivela il PIN (serve il segreto) e cambia quando cambia il PIN.
 */
export function dmPinFingerprint(secret: Buffer, dmPin: string): string {
  if (!dmPin) return NO_DM_PIN_FINGERPRINT;
  return b64url(hmac(secret, `dm-pin:${dmPin}`).subarray(0, 9));
}

/** Impronta breve di un valore di configurazione legata al segreto di sessione (come dmPinFingerprint). */
export function configFingerprint(secret: Buffer, label: string, value: string): string {
  return b64url(hmac(secret, `${label}:${value}`).subarray(0, 9));
}

export function signSession(payload: SessionPayload, secret: Buffer): string {
  const body = b64url(Buffer.from(JSON.stringify(payload), 'utf8'));
  return `${body}.${b64url(hmac(secret, body))}`;
}

function isPositiveInt(v: unknown): v is number {
  return typeof v === 'number' && Number.isInteger(v) && v > 0;
}

/** Verifica firma (a tempo costante), forma e scadenza. Ritorna null se il cookie non è valido. */
export function verifySession(token: string | undefined, secret: Buffer, nowSec = Math.floor(Date.now() / 1000)): SessionPayload | null {
  if (!token || token.length > 4096) return null;
  const dot = token.indexOf('.');
  if (dot <= 0 || dot !== token.lastIndexOf('.')) return null;
  const body = token.slice(0, dot);
  const sig = Buffer.from(token.slice(dot + 1), 'base64url');
  const expected = hmac(secret, body);
  if (sig.length !== expected.length || !crypto.timingSafeEqual(sig, expected)) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object') return null;
  const p = parsed as Record<string, unknown>;
  if (p.role !== 'dm' && p.role !== 'player' && p.role !== 'tv') return null;
  if (typeof p.iat !== 'number' || typeof p.exp !== 'number' || p.exp <= nowSec) return null;
  if (p.role !== 'dm' && !isPositiveInt(p.campaignId)) return null;
  if (p.campaignId !== undefined && !isPositiveInt(p.campaignId)) return null;
  if (p.characterId !== undefined && !isPositiveInt(p.characterId)) return null;
  if (p.dmUnlocked !== undefined && (!Array.isArray(p.dmUnlocked) || !p.dmUnlocked.every(isPositiveInt))) return null;
  if (p.pinFp !== undefined && (typeof p.pinFp !== 'string' || !/^[A-Za-z0-9_-]{1,32}$/.test(p.pinFp))) return null;
  if (p.epoch !== undefined && (typeof p.epoch !== 'number' || !Number.isInteger(p.epoch) || p.epoch < 0)) return null;
  if (p.kind !== undefined && p.kind !== 'lan') return null;
  // Una sessione «lan» non è mai DM e porta sempre l'impronta della configurazione LAN.
  if (p.kind === 'lan' && (p.role === 'dm' || typeof p.lanFp !== 'string')) return null;
  if (p.lanFp !== undefined && (p.kind !== 'lan' || typeof p.lanFp !== 'string' || !/^[A-Za-z0-9_-]{1,32}$/.test(p.lanFp))) return null;
  return {
    role: p.role,
    ...(p.campaignId !== undefined ? { campaignId: p.campaignId as number } : {}),
    ...(p.characterId !== undefined ? { characterId: p.characterId as number } : {}),
    ...(p.dmUnlocked !== undefined ? { dmUnlocked: p.dmUnlocked as number[] } : {}),
    ...(p.pinFp !== undefined ? { pinFp: p.pinFp as string } : {}),
    ...(p.epoch !== undefined ? { epoch: p.epoch as number } : {}),
    ...(p.kind === 'lan' ? { kind: 'lan' as const, lanFp: p.lanFp as string } : {}),
    iat: p.iat,
    exp: p.exp,
  };
}

/** Legge un cookie dall'intestazione Cookie (senza dipendenze esterne). */
export function readCookie(header: string | undefined, name: string): string | undefined {
  if (!header) return undefined;
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq < 0) continue;
    if (part.slice(0, eq).trim() !== name) continue;
    let value = part.slice(eq + 1).trim();
    if (value.startsWith('"') && value.endsWith('"')) value = value.slice(1, -1);
    try {
      return decodeURIComponent(value);
    } catch {
      return undefined;
    }
  }
  return undefined;
}

export function newSessionPayload(
  role: SessionRole,
  fields: {
    campaignId?: number;
    characterId?: number;
    dmUnlocked?: number[];
    pinFp?: string;
    epoch?: number;
    /** Solo giocatore/TV: sessione nata senza codice dalla rete di casa (12 ore). */
    lanFp?: string;
  } = {},
  nowSec = Math.floor(Date.now() / 1000)
): SessionPayload {
  if (role === 'dm' && fields.lanFp !== undefined) throw new Error('A DM session can never be a LAN session');
  const isLan = fields.lanFp !== undefined;
  const ttl = role === 'dm' ? DM_SESSION_TTL_SEC : isLan ? LAN_SESSION_TTL_SEC : TABLE_SESSION_TTL_SEC;
  return {
    role,
    ...(fields.campaignId !== undefined ? { campaignId: fields.campaignId } : {}),
    ...(fields.characterId !== undefined ? { characterId: fields.characterId } : {}),
    ...(fields.dmUnlocked?.length ? { dmUnlocked: fields.dmUnlocked } : {}),
    ...(fields.pinFp !== undefined ? { pinFp: fields.pinFp } : {}),
    ...(fields.epoch !== undefined ? { epoch: fields.epoch } : {}),
    ...(isLan ? { kind: 'lan' as const, lanFp: fields.lanFp } : {}),
    iat: nowSec,
    exp: nowSec + ttl,
  };
}

/** Intestazione Set-Cookie per la sessione (HttpOnly, SameSite=Strict, Path=/, Secure su https). */
export function sessionCookieHeader(token: string, maxAgeSec: number, secure: boolean): string {
  return [
    `${SESSION_COOKIE}=${token}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Strict',
    `Max-Age=${Math.max(0, Math.floor(maxAgeSec))}`,
    ...(secure ? ['Secure'] : []),
  ].join('; ');
}

export function clearSessionCookieHeader(secure: boolean): string {
  return sessionCookieHeader('', 0, secure);
}
