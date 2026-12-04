import 'dotenv/config';
import path from 'node:path';
import { parseAllowedHosts } from './netConfig.js';
import { envPositiveInt } from './rateLimit.js';
import type { Language } from './types.js';

/** Lunghezza minima di DM_PIN: un valore più corto viene trattato come non impostato. */
export const DM_PIN_MIN_LENGTH = 8;
const rawDmPin = (process.env.DM_PIN ?? '').trim();

/** Limite in byte da una variabile in MB (anche decimale); valori assenti o non validi -> predefinito. */
export function envMegabytes(raw: string | undefined, defaultMb: number): number {
  const n = Number((raw ?? '').trim());
  const mb = (raw ?? '').trim() !== '' && Number.isFinite(n) && n > 0 ? n : defaultMb;
  return Math.floor(mb * 1024 * 1024);
}

/** Secondi (anche decimali) da una variabile d'ambiente, in millisecondi; vuoto o non valido = predefinito. */
export function envSecondsMs(raw: string | undefined, defaultSeconds: number): number {
  const n = Number((raw ?? '').trim());
  const seconds = (raw ?? '').trim() !== '' && Number.isFinite(n) && n > 0 ? n : defaultSeconds;
  return Math.floor(seconds * 1000);
}

/** Ragionamento ("thinking") dei modelli Ollama: false/true = campo `think` inviato, omit = campo non inviato. */
export type OllamaThinkMode = 'false' | 'true' | 'omit';
export interface OllamaSampling {
  think: OllamaThinkMode;
  topK: number;
  topP: number;
}
export const OLLAMA_SAMPLING_DEFAULTS: OllamaSampling = { think: 'false', topK: 20, topP: 0.95 };

/** OLLAMA_THINK, OLLAMA_TOP_K, OLLAMA_TOP_P: vuoti = predefiniti; valori non validi = errore (avvio rifiutato). */
export function parseOllamaSampling(
  env: Record<string, string | undefined>
): { ok: true; value: OllamaSampling } | { ok: false; error: string } {
  const value = { ...OLLAMA_SAMPLING_DEFAULTS };
  const think = (env.OLLAMA_THINK ?? '').trim().toLowerCase();
  if (think) {
    if (think !== 'false' && think !== 'true' && think !== 'omit') {
      return { ok: false, error: `Invalid OLLAMA_THINK "${env.OLLAMA_THINK}": use false (default), true or omit` };
    }
    value.think = think;
  }
  const topK = (env.OLLAMA_TOP_K ?? '').trim();
  if (topK) {
    const n = Number(topK);
    if (!/^\d+$/.test(topK) || !Number.isSafeInteger(n) || n < 1) {
      return { ok: false, error: `Invalid OLLAMA_TOP_K "${env.OLLAMA_TOP_K}": use a whole number of 1 or more (default 20)` };
    }
    value.topK = n;
  }
  const topP = (env.OLLAMA_TOP_P ?? '').trim();
  if (topP) {
    const p = Number(topP);
    if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(topP) || !(p > 0 && p <= 1)) {
      return { ok: false, error: `Invalid OLLAMA_TOP_P "${env.OLLAMA_TOP_P}": use a number above 0 and up to 1 (default 0.95)` };
    }
    value.topP = p;
  }
  return { ok: true, value };
}
const ollamaSamplingParsed = parseOllamaSampling(process.env);

/** `keep_alive` inviato a Ollama: `value` come va nel JSON (numero = secondi, stringa = durata Go), `ms` in millisecondi. */
export interface OllamaKeepAlive {
  value: number | string;
  ms: number;
}
export const OLLAMA_HEAVY_KEEP_ALIVE_DEFAULT: OllamaKeepAlive = { value: '5m', ms: 300_000 };
const GO_DURATION_UNIT_MS: Record<string, number> = { ns: 1e-6, us: 1e-3, 'µs': 1e-3, ms: 1, s: 1000, m: 60_000, h: 3_600_000 };

/**
 * OLLAMA_HEAVY_KEEP_ALIVE: secondi (es. `300`) o durata Ollama/Go (es. `5m`, `1h30m`, `90s`); vuoto = `5m`.
 * I valori negativi ("per sempre") sono rifiutati: Living Table deve sapere quando scade la propria sessione.
 */
export function parseOllamaKeepAlive(
  raw: string | undefined
): { ok: true; value: OllamaKeepAlive } | { ok: false; error: string } {
  const s = (raw ?? '').trim();
  if (!s) return { ok: true, value: { ...OLLAMA_HEAVY_KEEP_ALIVE_DEFAULT } };
  const invalid = {
    ok: false as const,
    error: `Invalid OLLAMA_HEAVY_KEEP_ALIVE "${raw}": use seconds (e.g. 300) or an Ollama duration such as 5m, 90s or 1h30m (default 5m, no negative values)`,
  };
  if (/^\d+(?:\.\d+)?$/.test(s)) {
    const seconds = Number(s);
    return Number.isFinite(seconds) ? { ok: true, value: { value: seconds, ms: seconds * 1000 } } : invalid;
  }
  if (!/^(?:\d+(?:\.\d+)?(?:ns|us|µs|ms|s|m|h))+$/.test(s)) return invalid;
  let ms = 0;
  for (const m of s.matchAll(/(\d+(?:\.\d+)?)(ns|us|µs|ms|s|m|h)/g)) ms += Number(m[1]) * GO_DURATION_UNIT_MS[m[2]];
  return Number.isFinite(ms) ? { ok: true, value: { value: s, ms } } : invalid;
}
const ollamaHeavyKeepAliveParsed = parseOllamaKeepAlive(process.env.OLLAMA_HEAVY_KEEP_ALIVE);

/** OLLAMA_HEAVY_MODEL_ALIASES: nomi esatti separati da virgole (vuoti ignorati). */
export function parseModelAliases(raw: string | undefined): string[] {
  return (raw ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

/** Dove gira il modello pesante: `ollama` (OLLAMA_HEAVY_*) o un endpoint locale OpenAI-compatibile (HEAVY_LLM_*). */
export type HeavyLlmProvider = 'ollama' | 'openai';
export interface HeavyLlmConfig {
  provider: HeavyLlmProvider;
  /** Solo con `openai`: base URL (es. http://gpu-node.local:11450/v1), modello e chiave (facoltativa). */
  baseUrl: string;
  model: string;
  apiKey: string;
  /** GET che elenca gli slot (`[{is_processing}]`); vuoto = nessuna sonda "occupato". */
  slotsUrl: string;
  /** GET che risponde 200 `{"status":"ok"}` quando il server è pronto. */
  healthUrl: string;
}
export const HEAVY_LLM_DEFAULTS: HeavyLlmConfig = {
  provider: 'ollama',
  baseUrl: '',
  model: '',
  apiKey: '',
  slotsUrl: '',
  healthUrl: '',
};

function parseHttpUrl(raw: string): URL | null {
  try {
    const url = new URL(raw);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url : null;
  } catch {
    return null;
  }
}

/**
 * HEAVY_LLM_PROVIDER (ollama | openai) e, con `openai`, HEAVY_LLM_BASE_URL, HEAVY_LLM_MODEL (obbligatori),
 * HEAVY_LLM_API_KEY, HEAVY_LLM_SLOTS_URL (assente = origine + /slots, vuoto = nessuna sonda) e
 * HEAVY_LLM_HEALTH_URL (assente o vuoto = origine + /health). Valori non validi = avvio rifiutato.
 */
export function parseHeavyLlm(
  env: Record<string, string | undefined>
): { ok: true; value: HeavyLlmConfig } | { ok: false; error: string } {
  const provider = (env.HEAVY_LLM_PROVIDER ?? '').trim().toLowerCase();
  if (!provider || provider === 'ollama') return { ok: true, value: { ...HEAVY_LLM_DEFAULTS } };
  if (provider !== 'openai') {
    return { ok: false, error: `Invalid HEAVY_LLM_PROVIDER "${env.HEAVY_LLM_PROVIDER}": use ollama (default) or openai` };
  }
  const rawBase = (env.HEAVY_LLM_BASE_URL ?? '').trim().replace(/\/+$/, '');
  const base = rawBase ? parseHttpUrl(rawBase) : null;
  if (!base) {
    return {
      ok: false,
      error: `Invalid HEAVY_LLM_BASE_URL "${env.HEAVY_LLM_BASE_URL ?? ''}": with HEAVY_LLM_PROVIDER=openai set an http(s) URL such as http://gpu-node.local:11450/v1`,
    };
  }
  const model = (env.HEAVY_LLM_MODEL ?? '').trim();
  if (!model) return { ok: false, error: 'HEAVY_LLM_MODEL is required with HEAVY_LLM_PROVIDER=openai' };

  const probeUrl = (name: 'HEAVY_LLM_SLOTS_URL' | 'HEAVY_LLM_HEALTH_URL', fallback: string, emptyDisables: boolean) => {
    const raw = env[name];
    if (raw === undefined) return { ok: true as const, value: fallback };
    const trimmed = raw.trim().replace(/\/+$/, '');
    if (!trimmed) return { ok: true as const, value: emptyDisables ? '' : fallback };
    return parseHttpUrl(trimmed)
      ? { ok: true as const, value: trimmed }
      : { ok: false as const, error: `Invalid ${name} "${raw}": use an http(s) URL` };
  };
  const slots = probeUrl('HEAVY_LLM_SLOTS_URL', `${base.origin}/slots`, true);
  if (!slots.ok) return slots;
  const health = probeUrl('HEAVY_LLM_HEALTH_URL', `${base.origin}/health`, false);
  if (!health.ok) return health;
  return {
    ok: true,
    value: {
      provider: 'openai',
      baseUrl: rawBase,
      model,
      apiKey: (env.HEAVY_LLM_API_KEY ?? '').trim(),
      slotsUrl: slots.value,
      healthUrl: health.value,
    },
  };
}
const heavyLlmParsed = parseHeavyLlm(process.env);

export const config = {
  port: Number(process.env.PORT ?? 3001),
  // Indirizzi di ascolto separati da virgole (vuoto = tutte le interfacce, come prima). Validato all'avvio.
  host: (process.env.HOST ?? '').trim(),
  // Rete di casa da cui giocatori e TV possono entrare senza codice (vuoto = funzione spenta). Validata all'avvio.
  trustedLanCidrs: (process.env.TRUSTED_LAN_CIDRS ?? '').trim(),
  // Indirizzi IPv4 mai considerati di casa (es. il router). Validati all'avvio.
  lanExcludeIps: (process.env.LAN_EXCLUDE_IPS ?? '').trim(),
  // Indirizzi da proporre nei QR code d'invito (es. URL Tailscale e URL della rete di casa). Validati all'avvio.
  inviteBaseUrls: (process.env.INVITE_BASE_URLS ?? '').trim(),
  // Limiti per campagna su ritratti e trascrizione vocale: un conto condiviso da tutti i giocatori,
  // uno separato per la TV (più uno per dispositivo per le sessioni `lan`). Il DM non ha limiti.
  ratePortraitsPerHour: envPositiveInt(process.env.RATE_PORTRAITS_PER_HOUR, 12),
  rateSttChunksPer10Min: envPositiveInt(process.env.RATE_STT_CHUNKS_PER_10MIN, 240),
  // Personaggi che giocatori e TV possono creare in una campagna nell'arco di 24 ore (il DM non ha limiti).
  playerCharactersPerDay: envPositiveInt(process.env.MAX_PLAYER_CHARACTERS_PER_DAY, 12),
  // PIN DM globale effettivo: vuoto se assente o più corto di DM_PIN_MIN_LENGTH.
  dmPin: rawDmPin.length >= DM_PIN_MIN_LENGTH ? rawDmPin : '',
  /** True se DM_PIN è impostato ma troppo corto (e quindi ignorato). */
  dmPinTooShort: rawDmPin.length > 0 && rawDmPin.length < DM_PIN_MIN_LENGTH,
  // Segreto HMAC dei cookie di sessione; vuoto = generato e salvato accanto al database.
  sessionSecret: (process.env.SESSION_SECRET ?? '').trim(),
  // Origini ammesse per CORS (elenco separato da virgole); vuoto = solo stessa origine.
  allowedOrigins: (process.env.ALLOWED_ORIGINS ?? '')
    .split(',')
    .map((o) => o.trim().replace(/\/$/, ''))
    .filter(Boolean),
  // Nomi host (senza porta) ammessi, oltre a localhost/127.0.0.1/[::1], per il login DM senza PIN.
  allowedHosts: parseAllowedHosts(process.env.ALLOWED_HOSTS ?? ''),
  // 'loopback' oppure un elenco di IP/CIDR (validato all'avvio). Vuoto = non fidarsi di X-Forwarded-For.
  trustProxy: (process.env.TRUST_PROXY ?? '').trim(),
  // Lingua delle nuove campagne e della campagna demo iniziale: 'it' | 'en' (valori non validi -> 'en').
  defaultLanguage: ((process.env.DEFAULT_LANGUAGE ?? 'en').trim().toLowerCase() === 'it' ? 'it' : 'en') as Language,
  dbPath: path.resolve(process.cwd(), process.env.DB_PATH ?? './data/living-table.db'),
  generatedDir: path.resolve(process.cwd(), process.env.GENERATED_DIR ?? './data/generated'),
  audioDir: path.resolve(process.cwd(), process.env.AUDIO_DIR ?? './public/audio'),
  clientDistDir: path.resolve(process.cwd(), './dist-client'),

  ollamaFastUrl: (process.env.OLLAMA_FAST_URL ?? 'http://127.0.0.1:11434').replace(/\/$/, ''),
  ollamaFastModel: process.env.OLLAMA_FAST_MODEL ?? 'gemma4:e4b',
  ollamaEmbedModel: process.env.OLLAMA_EMBED_MODEL ?? 'nomic-embed-text',

  ollamaHeavyUrl: (process.env.OLLAMA_HEAVY_URL ?? 'http://gpu-node.local:11435').replace(/\/$/, ''),
  ollamaHeavyModel: process.env.OLLAMA_HEAVY_MODEL ?? 'qwen3.8:27b',
  // Altri nomi dello stesso modello (contano come nostri solo per il controllo "occupato", mai scaricati).
  ollamaHeavyModelAliases: parseModelAliases(process.env.OLLAMA_HEAVY_MODEL_ALIASES),
  // keep_alive inviato con ogni richiesta al modello pesante. Validato all'avvio.
  ollamaHeavyKeepAlive: ollamaHeavyKeepAliveParsed.ok ? ollamaHeavyKeepAliveParsed.value : { ...OLLAMA_HEAVY_KEEP_ALIVE_DEFAULT },
  ollamaHeavyKeepAliveError: ollamaHeavyKeepAliveParsed.ok ? '' : ollamaHeavyKeepAliveParsed.error,
  // `think` e top_k/top_p inviati a Ollama (modello veloce e pesante). Validati all'avvio.
  ollamaSampling: ollamaSamplingParsed.ok ? ollamaSamplingParsed.value : { ...OLLAMA_SAMPLING_DEFAULTS },
  ollamaSamplingError: ollamaSamplingParsed.ok ? '' : ollamaSamplingParsed.error,
  // Modello pesante su Ollama (predefinito) o su un endpoint locale OpenAI-compatibile. Validato all'avvio.
  heavyLlm: heavyLlmParsed.ok ? heavyLlmParsed.value : { ...HEAVY_LLM_DEFAULTS },
  heavyLlmError: heavyLlmParsed.ok ? '' : heavyLlmParsed.error,

  whisperUrl: (process.env.WHISPER_URL ?? 'http://127.0.0.1:8000').replace(/\/$/, ''),
  whisperModel: process.env.WHISPER_MODEL ?? 'Systran/faster-whisper-small',

  ttsUrl: (process.env.TTS_URL ?? 'http://127.0.0.1:8000').replace(/\/$/, ''),
  ttsVoiceDefault: process.env.TTS_VOICE_DEFAULT ?? 'it_IT-paola-medium',
  ttsVoiceDefaultEn: process.env.TTS_VOICE_DEFAULT_EN ?? 'en_US-lessac-medium',

  visualAdapter: (process.env.VISUAL_ADAPTER ?? 'mock') as 'mock' | 'http' | 'ssh',
  fluxHttpUrl: (process.env.FLUX_HTTP_URL ?? 'http://gpu-node.local:11436').replace(/\/$/, ''),
  fluxUnloadOllama: (process.env.FLUX_UNLOAD_OLLAMA ?? 'true') === 'true',

  fluxSshHost: process.env.FLUX_SSH_HOST ?? 'gpu-node.local',
  fluxSshUser: process.env.FLUX_SSH_USER ?? '',
  fluxJobWorkdir: process.env.FLUX_JOB_WORKDIR ?? '',
  fluxJobScript: process.env.FLUX_JOB_SCRIPT ?? '',
  // Token condiviso con il worker FLUX (Authorization: Bearer); vuoto = nessun token inviato.
  fluxWorkerToken: (process.env.FLUX_WORKER_TOKEN ?? '').trim(),

  // Limiti dei caricamenti (A4/A5), in byte.
  maxDocumentBytes: envMegabytes(process.env.MAX_DOCUMENT_MB, 50),
  maxDocumentTextBytes: envMegabytes(process.env.MAX_DOCUMENT_TEXT_MB, 5),
  maxCampaignDocumentsBytes: envMegabytes(process.env.MAX_CAMPAIGN_DOCUMENTS_MB, 50),
  maxImageBytes: envMegabytes(process.env.MAX_IMAGE_MB, 20),
  maxAudioBytes: envMegabytes(process.env.MAX_AUDIO_MB, 30),
  maxSttBytes: envMegabytes(process.env.MAX_STT_MB, 15),
  // Totale dei file caricati (mappe, immagini estratte dai PDF, libreria audio) (B3).
  maxUploadsTotalBytes: envMegabytes(process.env.MAX_UPLOADS_TOTAL_MB, 2000),
  // Analisi dei documenti nel processo figlio (M1): tempo massimo e memoria residente massima.
  docParseTimeoutMs: envSecondsMs(process.env.PDF_PARSE_TIMEOUT_S, 60),
  docParseMaxRssBytes: envMegabytes(process.env.PDF_PARSE_MAX_MB, 512),

  // AI Mode & Cloud BYOK (OpenAI-compatible defaults, optional)
  aiMode: (process.env.AI_MODE ?? 'local') as 'local' | 'cloud' | 'hybrid' | 'none',
  cloudLlmBaseUrl: (
    process.env.CLOUD_LLM_BASE_URL ?? 'https://generativelanguage.googleapis.com/v1beta/openai'
  ).replace(/\/$/, ''),
  cloudLlmApiKey: (process.env.CLOUD_LLM_API_KEY ?? '').trim(),
  cloudLlmFastModel: process.env.CLOUD_LLM_FAST_MODEL ?? 'gemini-2.5-flash',
  cloudLlmHeavyModel: process.env.CLOUD_LLM_HEAVY_MODEL ?? 'gemini-2.5-flash',
  cloudLlmEmbedModel: (process.env.CLOUD_LLM_EMBED_MODEL ?? '').trim(),

  cloudImageBaseUrl: (process.env.CLOUD_IMAGE_BASE_URL ?? 'https://api.openai.com/v1').replace(/\/$/, ''),
  cloudImageApiKey: (process.env.CLOUD_IMAGE_API_KEY ?? '').trim(),
  cloudImageModel: process.env.CLOUD_IMAGE_MODEL ?? 'gpt-image-1-mini',

  cloudSttBaseUrl: (process.env.CLOUD_STT_BASE_URL ?? 'https://api.openai.com/v1').replace(/\/$/, ''),
  cloudSttApiKey: (process.env.CLOUD_STT_API_KEY ?? '').trim(),
  cloudSttModel: process.env.CLOUD_STT_MODEL ?? 'whisper-1',

  cloudTtsBaseUrl: (process.env.CLOUD_TTS_BASE_URL ?? 'https://api.openai.com/v1').replace(/\/$/, ''),
  cloudTtsApiKey: (process.env.CLOUD_TTS_API_KEY ?? '').trim(),
  cloudTtsModel: process.env.CLOUD_TTS_MODEL ?? 'tts-1',
  cloudTtsVoice: process.env.CLOUD_TTS_VOICE ?? 'alloy',
};
