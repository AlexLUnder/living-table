// Regole sui file caricati e sui file serviti (A4/A5): tipo deciso dai primi byte, nomi ammessi,
// intestazioni delle cartelle statiche e dell'app.
import path from 'node:path';
import type express from 'express';

export interface DetectedType {
  ext: string;
  mime: string;
}

function ascii(buf: Buffer, start: number, end: number): string {
  return buf.length >= end ? buf.subarray(start, end).toString('latin1') : '';
}

/** PNG, JPEG o WebP dai primi byte; null per tutto il resto (SVG, HTML, ...). */
export function detectImageType(buf: Buffer): DetectedType | null {
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return { ext: '.png', mime: 'image/png' };
  }
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return { ext: '.jpg', mime: 'image/jpeg' };
  }
  if (ascii(buf, 0, 4) === 'RIFF' && ascii(buf, 8, 12) === 'WEBP') {
    return { ext: '.webp', mime: 'image/webp' };
  }
  return null;
}

/** MP3, OGG, WAV, WebM o M4A/MP4 dai primi byte; null per tutto il resto. */
export function detectAudioType(buf: Buffer): DetectedType | null {
  if (ascii(buf, 0, 4) === 'OggS') return { ext: '.ogg', mime: 'audio/ogg' };
  if (ascii(buf, 0, 4) === 'RIFF' && ascii(buf, 8, 12) === 'WAVE') return { ext: '.wav', mime: 'audio/wav' };
  if (buf.length >= 4 && buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) {
    return { ext: '.webm', mime: 'audio/webm' };
  }
  if (ascii(buf, 4, 8) === 'ftyp') return { ext: '.m4a', mime: 'audio/mp4' };
  if (ascii(buf, 0, 3) === 'ID3') return { ext: '.mp3', mime: 'audio/mpeg' };
  // Frame MPEG audio: sync a 11 bit, layer diverso da 00 (00 = AAC ADTS, non MP3).
  if (buf.length >= 2 && buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0 && (buf[1] & 0x06) !== 0) {
    return { ext: '.mp3', mime: 'audio/mpeg' };
  }
  return null;
}

/** True se i primi byte contengono l'intestazione PDF (pdf.js la accetta entro i primi 1024 byte). */
export function looksLikePdf(head: Buffer): boolean {
  return head.subarray(0, 1024).includes('%PDF-', 0, 'latin1');
}

/**
 * Testo UTF-8 valido e senza byte NUL, senza BOM iniziale; null se il contenuto non è testo
 * (binario, HTML con byte nulli, altre codifiche).
 */
export function decodeUtf8Text(buf: Buffer): string | null {
  if (buf.includes(0)) return null;
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buf);
  } catch {
    return null;
  }
}

/** True se l'inizio di un file è testo UTF-8 senza NUL (complete=false: l'ultimo carattere può essere troncato). */
export function isUtf8TextPrefix(buf: Buffer, complete: boolean): boolean {
  if (buf.includes(0)) return false;
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(buf, { stream: !complete });
    return true;
  } catch {
    return false;
  }
}

/** Categorie della libreria audio. */
export const AUDIO_CATEGORIES = ['music', 'ambience', 'sfx'] as const;
export type AudioCategory = (typeof AUDIO_CATEGORIES)[number];

export function isAudioCategory(v: unknown): v is AudioCategory {
  return typeof v === 'string' && (AUDIO_CATEGORIES as readonly string[]).includes(v);
}

/** Nome di uno slot audio: lettere, cifre, `_` e `-`; niente punti né separatori di percorso. */
export function isSafeSlotName(v: unknown): v is string {
  return typeof v === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(v);
}

/** Estensioni mai servite da /generated e /audio (pagine e script sull'origine dell'app). */
export const BLOCKED_STATIC_EXTENSIONS = new Set(['.html', '.htm', '.js', '.mjs', '.xhtml', '.xml']);

/** CSP dei file caricati o generati: nessuno script, documento in sandbox. */
export const MEDIA_CSP = "default-src 'none'; style-src 'unsafe-inline'; sandbox";

/** Intestazioni dei file serviti da /generated, /audio e dei ritratti della Lobby. */
export function setMediaHeaders(res: express.Response): void {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', MEDIA_CSP);
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
}

/** True se il percorso richiesto (anche codificato) ha un'estensione vietata o non si decodifica. */
export function isBlockedStaticPath(urlPath: string): boolean {
  let decoded: string;
  try {
    decoded = decodeURIComponent(urlPath);
  } catch {
    return true;
  }
  return BLOCKED_STATIC_EXTENSIONS.has(path.extname(decoded).toLowerCase());
}

/** Middleware delle cartelle statiche: intestazioni sempre, 404 per le estensioni vietate. */
export function mediaGuard(req: express.Request, res: express.Response, next: express.NextFunction): void {
  setMediaHeaders(res);
  if (isBlockedStaticPath(req.path)) {
    res.status(404).end();
    return;
  }
  next();
}

const GOOGLE_FONTS_CSS = 'https://fonts.googleapis.com';
const GOOGLE_FONTS_FILES = 'https://fonts.gstatic.com';

/** Host accettabile in una direttiva CSP (nome o IP, porta facoltativa). */
function isCspSafeHost(h: string): boolean {
  return /^[A-Za-z0-9.-]{1,253}(:\d{1,5})?$/.test(h) || /^\[[0-9A-Fa-f:.]{2,45}\](:\d{1,5})?$/.test(h);
}

/**
 * CSP dell'app: solo script dello stesso server (nessuno script inline, niente eval), stili propri
 * più il foglio di Google Fonts, WebSocket verso gli stessi host della richiesta.
 */
export function buildAppCsp(hosts: string[]): string {
  const wsHosts = [...new Set(hosts.map((h) => h.trim().toLowerCase()).filter(isCspSafeHost))].flatMap((h) => [
    `ws://${h}`,
    `wss://${h}`,
  ]);
  return [
    "default-src 'self'",
    "script-src 'self'",
    `style-src 'self' 'unsafe-inline' ${GOOGLE_FONTS_CSS}`,
    `font-src 'self' ${GOOGLE_FONTS_FILES}`,
    "img-src 'self' data: blob:",
    "media-src 'self' blob:",
    ['connect-src', "'self'", ...wsHosts].join(' '),
    "object-src 'none'",
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ].join('; ');
}

/**
 * Funzioni del browser: microfono (voce), schermo intero (TV), riproduzione automatica (audio del
 * tavolo) e scrittura negli appunti (link d'invito) solo per l'app stessa; il resto negato.
 */
export const PERMISSIONS_POLICY = [
  'microphone=(self)',
  'fullscreen=(self)',
  'autoplay=(self)',
  'clipboard-write=(self)',
  'camera=()',
  'geolocation=()',
  'payment=()',
  'usb=()',
  'serial=()',
  'hid=()',
  'midi=()',
  'display-capture=()',
  'accelerometer=()',
  'gyroscope=()',
  'magnetometer=()',
  'screen-wake-lock=()',
  'xr-spatial-tracking=()',
  'publickey-credentials-get=()',
].join(', ');

/** Intestazioni comuni a ogni risposta. */
export function setAppHeaders(res: express.Response, hosts: string[]): void {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Permissions-Policy', PERMISSIONS_POLICY);
  res.setHeader('Content-Security-Policy', buildAppCsp(hosts));
}
