import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import zlib from 'node:zlib';
import { config } from '../config.js';
import { withRandomSuffix } from '../fileNames.js';
import { isLoopbackUrl } from '../localUrl.js';
import { tr } from '../i18n.js';
import type { AudioMusic } from '../types.js';
import {
  fluxWorkerHeaders,
  getGpuFallback,
  isGpuWaitError,
  parseRetryAfterMs,
  parseTurnWaitReason,
  waitForImageTurn,
} from './gpuArbiter.js';
import { getAiRuntimeSettings, logUpstreamError, resolveEffectiveKey } from './runtimeConfig.js';

const execFileAsync = promisify(execFile);

export interface VisualGenRequest {
  campaignTitle: string;
  stylePrompt: string;
  loraName: string;
  prompt: string;
  locationName: string;
  mood: AudioMusic;
  referencePaths?: string[];
  referenceImageUrls?: string[];
  seed?: number;
  kind: 'scene' | 'blind_drop' | 'portrait' | 'map' | 'standee' | 'item';
}

function moodPalette(mood: AudioMusic, kind: VisualGenRequest['kind']): [string, string, string] {
  if (kind === 'blind_drop') return ['#2a080c', '#7f1d1d', '#f59e0b'];
  switch (mood) {
    case 'tavern':
      return ['#1c1008', '#78350f', '#fbbf24'];
    case 'combat':
    case 'boss':
      return ['#1f070a', '#991b1b', '#fb923c'];
    case 'mystery':
      return ['#09121e', '#1e3a5f', '#38bdf8'];
    case 'tension':
      return ['#180b1f', '#581c87', '#f43f5e'];
    case 'sad':
      return ['#0f172a', '#334155', '#94a3b8'];
    default:
      return ['#0c1916', '#115e59', '#34d399'];
  }
}

function createAtmosphericSvg(req: VisualGenRequest): string {
  const [c1, c2, accent] = moodPalette(req.mood, req.kind);

  if (req.kind === 'map') {
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1280 768" width="1280" height="768">
  <rect width="1280" height="768" fill="#181512" />
  <rect x="70" y="60" width="1140" height="648" rx="14" fill="#29231d" stroke="#57483a" stroke-width="10" />
  <rect x="420" y="60" width="440" height="260" fill="#322a23" stroke="#57483a" stroke-width="6" />
  <rect x="110" y="390" width="380" height="270" fill="#231e19" stroke="#57483a" stroke-width="6" />
  <rect x="790" y="360" width="360" height="300" fill="#24201b" stroke="#57483a" stroke-width="6" />
  <circle cx="640" cy="490" r="56" fill="#3a2f26" stroke="${accent}" stroke-opacity="0.45" stroke-width="3" />
  <rect x="520" y="130" width="240" height="65" rx="8" fill="#4b3624" />
</svg>`;
  }

  if (req.kind === 'standee') {
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 576 1024" width="576" height="1024">
  <defs>
    <radialGradient id="sglow" cx="50%" cy="34%" r="60%">
      <stop offset="0%" stop-color="${accent}" stop-opacity="0.35" />
      <stop offset="100%" stop-color="${c1}" />
    </radialGradient>
  </defs>
  <rect width="576" height="1024" fill="url(#sglow)" />
  <ellipse cx="288" cy="955" rx="145" ry="24" fill="#04060a" opacity="0.7" />
  <circle cx="288" cy="180" r="64" fill="#1e293b" stroke="${accent}" stroke-width="4" />
  <path d="M190,340 C190,265 386,265 386,340 L416,660 L352,660 L342,935 L298,935 L288,690 L278,935 L234,935 L224,660 L160,660 Z" fill="#0f172a" stroke="${accent}" stroke-width="3" />
</svg>`;
  }

  if (req.kind === 'item') {
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 768 768" width="768" height="768">
  <defs>
    <radialGradient id="iglow" cx="50%" cy="50%" r="52%">
      <stop offset="0%" stop-color="${accent}" stop-opacity="0.4" />
      <stop offset="100%" stop-color="${c1}" />
    </radialGradient>
  </defs>
  <rect width="768" height="768" fill="url(#iglow)" />
  <polygon points="384,130 480,384 384,638 288,384" fill="#111827" stroke="${accent}" stroke-width="5" />
  <circle cx="384" cy="384" r="54" fill="${accent}" fill-opacity="0.28" stroke="${accent}" stroke-width="3" />
</svg>`;
  }

  if (req.kind === 'portrait') {
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 768 768" width="768" height="768">
  <defs>
    <radialGradient id="pglow" cx="50%" cy="40%" r="55%">
      <stop offset="0%" stop-color="${accent}" stop-opacity="0.45" />
      <stop offset="100%" stop-color="${c1}" />
    </radialGradient>
  </defs>
  <rect width="768" height="768" fill="url(#pglow)" />
  <circle cx="384" cy="295" r="115" fill="#1e293b" stroke="${accent}" stroke-width="4" />
  <path d="M185,768 C195,510 573,510 583,768 Z" fill="#0f172a" stroke="${accent}" stroke-width="3" />
</svg>`;
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1280 720" width="1280" height="720">
  <defs>
    <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="${c1}" />
      <stop offset="65%" stop-color="${c2}" stop-opacity="0.72" />
      <stop offset="100%" stop-color="#07090d" />
    </linearGradient>
    <radialGradient id="glow" cx="50%" cy="42%" r="48%">
      <stop offset="0%" stop-color="${accent}" stop-opacity="0.34" />
      <stop offset="100%" stop-color="${accent}" stop-opacity="0" />
    </radialGradient>
    <filter id="blur"><feGaussianBlur stdDeviation="18" /></filter>
  </defs>
  <rect width="1280" height="720" fill="url(#sky)" />
  <circle cx="640" cy="295" r="340" fill="url(#glow)" />
  <circle cx="640" cy="240" r="74" fill="${accent}" opacity="0.16" filter="url(#blur)" />
  <circle cx="640" cy="240" r="44" fill="${accent}" opacity="0.22" />
  <path d="M0,560 L140,460 L260,515 L410,390 L530,490 L640,350 L780,470 L920,405 L1080,495 L1280,430 L1280,720 L0,720 Z" fill="#090b10" opacity="0.88" />
  <path d="M0,610 Q320,565 640,605 T1280,585 L1280,720 L0,720 Z" fill="#050608" />
  <g opacity="0.22" stroke="${accent}" stroke-width="1.2" fill="none">
    <circle cx="640" cy="240" r="115" stroke-dasharray="6 10" />
    <circle cx="640" cy="240" r="165" stroke-dasharray="2 14" />
  </g>
</svg>`;
}

async function generateViaMock(req: VisualGenRequest, id: string): Promise<string> {
  const filename = `${id}.svg`;
  const target = path.join(config.generatedDir, filename);
  fs.writeFileSync(target, createAtmosphericSvg(req), 'utf-8');
  return `/generated/${filename}`;
}

export function buildVisualPrompt(req: VisualGenRequest): string {
  const stylePrefix = req.stylePrompt.trim() ? `${req.stylePrompt.trim()}. ` : '';
  if (req.kind === 'map') {
    return `top-down 2D RPG battlemap, orthographic overhead view, clear walkable stone and wood floor plan, no perspective distortion, clean environmental art, strictly no text, no labels, no titles, no room numbers, no letters, no compass rose text, no grid numbers, no captions, no watermark, no UI. ${req.prompt}`;
  }
  if (req.kind === 'standee') {
    const refLock =
      req.referenceImageUrls && req.referenceImageUrls.length > 0
        ? 'exact same character identity, facial features, hair, outfit palette and art style as the reference portrait, '
        : '';
    return `${stylePrefix}${refLock}full-body fantasy character illustration standing pose, complete figure from head to boots, centered vertical composition, dark atmospheric vignette studio backdrop, dramatic rim lighting, strictly no text, no letters, no labels, no titles, no watermark, no UI. ${req.prompt}`;
  }
  if (req.kind === 'item') {
    return `${stylePrefix}fantasy RPG item artwork, single artifact centered on dark velvet surface, dramatic studio lighting, crisp painterly detail, strictly no text, no letters, no labels, no titles, no watermark, no UI. ${req.prompt}`;
  }
  return `${stylePrefix}${req.prompt}. Pure visual artwork, strictly no text, no letters, no words, no titles, no captions, no signs, no logos, no watermark, no UI.`;
}

function getVisualDimensions(req: VisualGenRequest): { width: number; height: number } {
  if (req.kind === 'standee') return { width: 576, height: 1024 };
  if (req.kind === 'portrait' || req.kind === 'item') return { width: 768, height: 768 };
  if (req.kind === 'map') return { width: 1280, height: 768 };
  return { width: 1280, height: 720 };
}

function getFluxRetryDelaysMs(): number[] {
  const raw = (process.env.FLUX_RETRY_DELAYS_MS ?? '').trim();
  if (raw) {
    const parsed = raw
      .split(',')
      .map((s) => Number(s.trim()))
      .filter((n) => Number.isFinite(n) && n >= 0);
    if (parsed.length > 0) return parsed;
  }
  return [2500, 5000, 8000, 12000];
}

function getFluxHttpUrl(): string {
  return (process.env.FLUX_HTTP_URL ?? config.fluxHttpUrl).replace(/\/$/, '');
}

const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

export function isCorruptOrBlackPng(buf: Buffer): boolean {
  if (!buf || buf.length < 24 || !buf.subarray(0, 8).equals(PNG_SIG)) {
    return true;
  }
  if (buf.length < 12000) {
    return true;
  }
  try {
    const idatChunks: Buffer[] = [];
    let pos = 8;
    while (pos + 8 <= buf.length) {
      const len = buf.readUInt32BE(pos);
      const chunkType = buf.subarray(pos + 4, pos + 8).toString('ascii');
      const dataStart = pos + 8;
      const dataEnd = dataStart + len;
      if (dataEnd > buf.length) break;
      if (chunkType === 'IDAT') {
        idatChunks.push(buf.subarray(dataStart, dataEnd));
      } else if (chunkType === 'IEND') {
        break;
      }
      pos = dataEnd + 4;
    }
    if (idatChunks.length === 0) return true;
    const raw = zlib.inflateSync(Buffer.concat(idatChunks));
    if (raw.length === 0) return true;
    const step = Math.max(1, Math.floor(raw.length / 4096));
    let maxByte = 0;
    let nonZero = 0;
    let samples = 0;
    for (let i = 1; i < raw.length; i += step) {
      const b = raw[i];
      if (b > maxByte) maxByte = b;
      if (b > 6) nonZero += 1;
      samples += 1;
    }
    if (samples > 16 && (maxByte < 8 || nonZero === 0)) {
      return true;
    }
  } catch {
    // Se lo zlib stream usa formati insoliti ma supera 12KB con firma PNG valida, non blocchiamo
    return false;
  }
  return false;
}

export function isAssetMissingOrPlaceholder(
  url: string | null | undefined,
  options?: { treatSvgAsMissing?: boolean; checkDisk?: boolean }
): boolean {
  if (!url) return true;
  const trimmed = url.trim();
  if (!trimmed) return true;
  const treatSvg = options?.treatSvgAsMissing !== false;
  if (treatSvg && trimmed.toLowerCase().endsWith('.svg')) {
    return true;
  }
  if (options?.checkDisk !== false && trimmed.startsWith('/generated/')) {
    const filePath = path.join(config.generatedDir, path.basename(trimmed));
    if (!fs.existsSync(filePath)) return true;
    try {
      const stat = fs.statSync(filePath);
      if (trimmed.toLowerCase().endsWith('.png') && stat.size < 12000) {
        return true;
      }
    } catch {
      return true;
    }
  }
  return false;
}

export function computeEntityVisualSeed(
  campaignId: number,
  entityType: string,
  entityId: number
): number {
  const hash = crypto
    .createHash('sha256')
    .update(`${campaignId}:${entityType}:${entityId}`)
    .digest();
  return (hash.readUInt32BE(0) % 2_147_483_645) + 1;
}

export function readLocalGeneratedImageBase64(url: string | null | undefined): string | null {
  if (!url) return null;
  const trimmed = url.trim();
  if (!trimmed.startsWith('/generated/')) return null;
  const lower = trimmed.toLowerCase();
  if (!lower.endsWith('.png') && !lower.endsWith('.jpg') && !lower.endsWith('.jpeg') && !lower.endsWith('.webp')) {
    return null;
  }
  const filePath = path.join(config.generatedDir, path.basename(trimmed));
  if (!fs.existsSync(filePath)) return null;
  try {
    const stat = fs.statSync(filePath);
    if (stat.size <= 0 || stat.size > 8 * 1024 * 1024) return null;
    const buf = fs.readFileSync(filePath);
    if (lower.endsWith('.png') && isCorruptOrBlackPng(buf)) return null;
    return buf.toString('base64');
  } catch {
    return null;
  }
}

/** Numero massimo di immagini di riferimento inviate al worker FLUX (lo stesso limite del worker). */
const FLUX_MAX_REFERENCE_IMAGES = 3;

/** Lunghezza massima del prompt per il worker FLUX (MAX_PROMPT_CHARS in flux-worker/validation.py). */
export const FLUX_MAX_PROMPT_CHARS = 12000;

/**
 * Accorcia `text` a non più di `max` caratteri, tagliando all'ultimo spazio (se ce n'è uno) per non
 * spezzare una parola. Senza spazi taglia a `max`, senza lasciare a metà una coppia surrogata.
 */
export function trimPromptAtWord(text: string, max: number): string {
  if (text.length <= max) return text;
  if (max <= 0) return '';
  let cut = text.slice(0, max);
  if (!/\s/.test(text[max])) {
    const lastSpace = cut.search(/\s\S*$/);
    if (lastSpace > 0) cut = cut.slice(0, lastSpace);
  }
  const last = cut.charCodeAt(cut.length - 1);
  if (last >= 0xd800 && last <= 0xdbff) cut = cut.slice(0, -1);
  return cut.trimEnd();
}

/**
 * Prompt per il worker FLUX, mai più lungo di FLUX_MAX_PROMPT_CHARS (oltre il worker risponde 400).
 * Si accorcia prima la descrizione della scena, così le istruzioni fisse (niente testo, inquadratura)
 * restano intere; se non basta si accorcia il prompt completo.
 */
export function buildFluxPrompt(req: VisualGenRequest, max = FLUX_MAX_PROMPT_CHARS): string {
  const full = buildVisualPrompt(req);
  if (full.length <= max) return full;
  const room = req.prompt.length - (full.length - max);
  const shorter = room > 0 ? buildVisualPrompt({ ...req, prompt: trimPromptAtWord(req.prompt, room) }) : full;
  return trimPromptAtWord(shorter, max);
}

async function generateViaHttp(req: VisualGenRequest, id: string): Promise<string> {
  const fullPrompt = buildFluxPrompt(req);
  const { width, height } = getVisualDimensions(req);
  const retryDelays = getFluxRetryDelaysMs();
  const fluxUrl = getFluxHttpUrl();
  // Riferimenti inviati come byte (immagini di /generated), mai come percorsi di file: il worker non
  // apre file indicati dal client (A12). Al massimo FLUX_MAX_REFERENCE_IMAGES immagini.
  const referenceImagesBase64 = [...new Set([...(req.referenceImageUrls ?? []), ...(req.referencePaths ?? [])])]
    .map((u) => readLocalGeneratedImageBase64(u))
    .filter((b): b is string => Boolean(b))
    .slice(0, FLUX_MAX_REFERENCE_IMAGES);
  const fluxHeaders = fluxWorkerHeaders({ 'Content-Type': 'application/json' });
  let skipLoraAfterBlack = false;
  let timeoutRetried = false;
  // Turno del server LLM sul nodo GPU (HEAVY_LLM_PROVIDER=openai): 503 + Retry-After mentre il worker lo
  // prepara o mentre il server LLM ha il suo tempo minimo dopo un turno (X-Turn-Wait: cooldown).
  let turn: { firstSeenAt: number; logged?: boolean; loggedCooldown?: boolean } | null = null;

  for (let attemptIdx = 0; attemptIdx <= retryDelays.length; attemptIdx++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 180_000);
    try {
      const effectiveLora = !skipLoraAfterBlack && req.loraName.trim() ? req.loraName.trim() : null;
      const res = await fetch(`${fluxUrl}/generate`, {
        method: 'POST',
        headers: fluxHeaders,
        body: JSON.stringify({
          prompt: fullPrompt,
          lora_name: effectiveLora,
          reference_images_base64: referenceImagesBase64,
          ...(req.seed ? { seed: req.seed } : {}),
          width,
          height,
        }),
        signal: controller.signal,
      });
      clearTimeout(timer);

      const retryAfterMs = res.status === 503 ? parseRetryAfterMs(res.headers.get('retry-after')) : null;
      if (retryAfterMs !== null && config.heavyLlm.provider === 'openai') {
        await res.body?.cancel().catch(() => {});
        turn ??= { firstSeenAt: Date.now() };
        const waitReason = parseTurnWaitReason(res.headers.get('x-turn-wait'));
        if ((await waitForImageTurn(retryAfterMs, turn, waitReason)) === 'give-up') return generateViaMock(req, id);
        // L'attesa del turno non consuma i tentativi normali.
        attemptIdx -= 1;
        continue;
      }

      if ((res.status === 503 || res.status === 429) && attemptIdx < retryDelays.length) {
        const delayMs = retryDelays[attemptIdx];
        console.warn(
          `[VisualAdapter:http] GPU FLUX occupata (${res.status}), nuovo tentativo tra ${delayMs} ms...`
        );
        await new Promise((r) => setTimeout(r, delayMs));
        continue;
      }

      if (!res.ok) throw new Error(`FLUX HTTP ${res.status}`);

      const data = (await res.json()) as { image_base64?: string };
      if (!data.image_base64) throw new Error('Missing image_base64 in FLUX HTTP response');

      const pngBuf = Buffer.from(data.image_base64, 'base64');
      if (isCorruptOrBlackPng(pngBuf)) {
        if (!skipLoraAfterBlack) {
          skipLoraAfterBlack = true;
          console.warn(
            `[VisualAdapter:http] Immagine FLUX nera/corrotta (${pngBuf.length}B), riprovo senza LoRA...`
          );
          await new Promise((r) => setTimeout(r, 1500));
          continue;
        }
        throw new Error('FLUX ha restituito un PNG nero/vuoto anche senza LoRA');
      }

      const filename = `${id}.png`;
      fs.writeFileSync(path.join(config.generatedDir, filename), pngBuf);
      return `/generated/${filename}`;
    } catch (err) {
      clearTimeout(timer);
      // Batch annullato o oltre GPU_BATCH_MAX_WAIT_MIN durante l'attesa del turno: lo gestisce Prep Studio.
      if (isGpuWaitError(err)) throw err;
      const isAbort = err instanceof Error && err.name === 'AbortError';
      if (isAbort && !timeoutRetried) {
        timeoutRetried = true;
        console.warn('[VisualAdapter:http] Timeout FLUX 180s, riprovo una volta...');
        await new Promise((r) => setTimeout(r, 2000));
        continue;
      }
      const msg = err instanceof Error ? err.message : String(err);
      if (
        (msg.includes('503') || msg.includes('429') || msg.includes('occupata')) &&
        attemptIdx < retryDelays.length
      ) {
        await new Promise((r) => setTimeout(r, retryDelays[attemptIdx]));
        continue;
      }
      console.warn('[VisualAdapter:http] Fallback su Mock SVG:', msg);
      return generateViaMock(req, id);
    }
  }
  return generateViaMock(req, id);
}

async function generateViaSsh(req: VisualGenRequest, id: string): Promise<string> {
  const tmpDir = path.join(config.generatedDir, `job-${id}`);
  fs.mkdirSync(tmpDir, { recursive: true });
  const reqFile = path.join(tmpDir, 'richieste.json');
  const remoteTarget = `${config.fluxSshUser}@${config.fluxSshHost}`;

  const { width, height } = getVisualDimensions(req);
  const payload = {
    job_id: id,
    prompt: buildVisualPrompt(req),
    lora_name: req.loraName,
    width,
    height,
    references: req.referencePaths ?? [],
  };
  fs.writeFileSync(reqFile, JSON.stringify(payload, null, 2), 'utf-8');

  try {
    if (!config.fluxSshUser || !config.fluxSshHost || !config.fluxJobWorkdir || !config.fluxJobScript) {
      throw new Error(tr(config.defaultLanguage, 'visual.sshNotConfigured'));
    }
    const remoteDir = `${config.fluxJobWorkdir}/${id}`;
    await execFileAsync('ssh', [remoteTarget, `powershell -Command "New-Item -ItemType Directory -Force -Path '${remoteDir}'"`], {
      timeout: 15000,
    });
    await execFileAsync('scp', [reqFile, `${remoteTarget}:${remoteDir}/richieste.json`], { timeout: 15000 });
    await execFileAsync(
      'ssh',
      [remoteTarget, `powershell -Command "python '${config.fluxJobScript}' --job-dir '${remoteDir}'"`],
      { timeout: 120000 }
    );
    const localPng = path.join(config.generatedDir, `${id}.png`);
    await execFileAsync('scp', [`${remoteTarget}:${remoteDir}/output.png`, localPng], { timeout: 20000 });
    if (fs.existsSync(localPng)) {
      return `/generated/${id}.png`;
    }
    throw new Error('output.png non trovato dopo run_job.py');
  } catch (err) {
    console.warn('[VisualAdapter:ssh] Fallback su Mock SVG:', err instanceof Error ? err.message : err);
    return generateViaMock(req, id);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

function pickCloudImageSize(kind: VisualGenRequest['kind'], model: string): string {
  const m = model.toLowerCase();
  if (kind === 'portrait' || kind === 'item') return '1024x1024';
  if (m.includes('dall-e-3')) {
    return kind === 'standee' ? '1024x1792' : '1792x1024';
  }
  if (m.includes('gpt-image')) {
    return kind === 'standee' ? '1024x1536' : '1536x1024';
  }
  return '1024x1024';
}

function extFromImageBytes(buf: Buffer, fallbackContentType = ''): string {
  if (buf.length >= 8 && buf.subarray(0, 8).equals(PNG_SIG)) return 'png';
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg';
  if (buf.length >= 12 && buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') {
    return 'webp';
  }
  if (fallbackContentType.includes('jpeg')) return 'jpg';
  if (fallbackContentType.includes('webp')) return 'webp';
  return 'png';
}

const MAX_CLOUD_IMAGE_BYTES = 15 * 1024 * 1024;

/**
 * Scarica un'immagine restituita come URL dal provider: solo https, stesso host del base URL
 * configurato, nessun redirect, content-type immagine e dimensione massima 15 MB.
 */
async function downloadCloudImageUrl(rawUrl: string, baseUrl: string): Promise<{ buf: Buffer; ctype: string }> {
  let target: URL;
  let base: URL;
  try {
    target = new URL(rawUrl);
    base = new URL(baseUrl);
  } catch {
    throw new Error('URL immagine Cloud non valido');
  }
  if (target.protocol !== 'https:' || target.host.toLowerCase() !== base.host.toLowerCase()) {
    throw new Error(`URL immagine Cloud rifiutato (host non consentito: ${target.host})`);
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 60_000);
  try {
    const imgRes = await fetch(target, { redirect: 'error', signal: controller.signal });
    if (!imgRes.ok) throw new Error(`Download immagine Cloud HTTP ${imgRes.status}`);
    const ctype = imgRes.headers.get('content-type') ?? '';
    if (!ctype.toLowerCase().startsWith('image/')) {
      throw new Error('Download immagine Cloud: content-type non immagine');
    }
    const declared = Number(imgRes.headers.get('content-length') ?? 0);
    if (declared > MAX_CLOUD_IMAGE_BYTES) throw new Error('Immagine Cloud troppo grande');
    if (!imgRes.body) throw new Error('Download immagine Cloud vuoto');
    const chunks: Buffer[] = [];
    let total = 0;
    const reader = imgRes.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_CLOUD_IMAGE_BYTES) {
        await reader.cancel().catch(() => {});
        throw new Error('Immagine Cloud troppo grande');
      }
      chunks.push(Buffer.from(value));
    }
    return { buf: Buffer.concat(chunks), ctype };
  } finally {
    clearTimeout(timer);
  }
}

async function generateViaOpenAiCompat(
  req: VisualGenRequest,
  id: string,
  baseUrl: string,
  apiKey: string,
  model: string
): Promise<string> {
  if (!baseUrl || (!apiKey && !isLoopbackUrl(baseUrl))) {
    console.warn('[VisualAdapter:cloud] API key Cloud Immagini mancante, uso Mock SVG');
    return generateViaMock(req, id);
  }

  const endpoint = baseUrl.endsWith('/images/generations')
    ? baseUrl
    : `${baseUrl.replace(/\/+$/, '')}/images/generations`;
  const prompt = buildVisualPrompt(req);
  const preferredSize = pickCloudImageSize(req.kind, model);
  const sizesToTry = preferredSize === '1024x1024' ? ['1024x1024'] : [preferredSize, '1024x1024'];

  for (const size of sizesToTry) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 90_000);
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (apiKey) headers['Authorization'] = `Bearer ${apiKey}`;

      const res = await fetch(endpoint, {
        method: 'POST',
        headers,
        // dall-e-* accetta response_format; i modelli gpt-image restituiscono già b64_json.
        body: JSON.stringify({
          model,
          prompt,
          n: 1,
          size,
          ...(model.toLowerCase().startsWith('dall-e') ? { response_format: 'b64_json' } : {}),
        }),
        redirect: 'error',
        signal: controller.signal,
      });
      clearTimeout(timer);

      if (res.status === 400 && size !== '1024x1024') {
        continue;
      }
      if (!res.ok) {
        const errBody = await res.text().catch(() => '');
        logUpstreamError('Cloud Image', res.status, errBody, apiKey);
        throw new Error(`Cloud Image HTTP ${res.status}`);
      }

      const payload = (await res.json()) as {
        data?: Array<{ b64_json?: string; url?: string }>;
      };
      const first = payload.data?.[0];
      let buf: Buffer | null = null;
      let ctype = '';
      if (first?.b64_json) {
        buf = Buffer.from(first.b64_json, 'base64');
      } else if (first?.url) {
        const downloaded = await downloadCloudImageUrl(first.url, baseUrl);
        buf = downloaded.buf;
        ctype = downloaded.ctype;
      }

      if (!buf || buf.length < 1000) {
        throw new Error('Risposta immagine vuota dal provider Cloud');
      }
      const ext = extFromImageBytes(buf, ctype);
      const filename = `${id}.${ext}`;
      fs.writeFileSync(path.join(config.generatedDir, filename), buf);
      return `/generated/${filename}`;
    } catch (err) {
      clearTimeout(timer);
      console.warn('[VisualAdapter:cloud] Fallback su Mock SVG:', err instanceof Error ? err.message : err);
      return generateViaMock(req, id);
    }
  }
  return generateViaMock(req, id);
}

export async function generateSceneImage(req: VisualGenRequest): Promise<string> {
  fs.mkdirSync(config.generatedDir, { recursive: true });
  const id = withRandomSuffix(`${req.kind}_${Date.now()}`);
  const rt = getAiRuntimeSettings();

  if (rt.imageProvider === 'mock') {
    return generateViaMock(req, id);
  }
  if (rt.imageProvider === 'cloud') {
    const key = resolveEffectiveKey(rt.cloudImageApiKey, rt.cloudLlmApiKey, rt.cloudImageBaseUrl, rt.cloudLlmBaseUrl);
    return generateViaOpenAiCompat(
      req,
      id,
      rt.cloudImageBaseUrl,
      key,
      rt.cloudImageModel || 'gpt-image-1-mini'
    );
  }

  // Gioco dal vivo con il nodo GPU occupato da un altro programma: segnaposto, senza accodarsi.
  if (getGpuFallback()?.kind === 'flux') {
    return generateViaMock(req, id);
  }

  const adapter = process.env.VISUAL_ADAPTER ?? config.visualAdapter;
  if (adapter === 'http') {
    return generateViaHttp(req, id);
  }
  if (adapter === 'ssh') {
    return generateViaSsh(req, id);
  }
  return generateViaMock(req, id);
}
