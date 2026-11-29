import 'dotenv/config';
import path from 'node:path';
import { parseAllowedHosts } from './netConfig.js';
import type { Language } from './types.js';

/** Lunghezza minima di DM_PIN: un valore più corto viene trattato come non impostato. */
export const DM_PIN_MIN_LENGTH = 8;
const rawDmPin = (process.env.DM_PIN ?? '').trim();

export const config = {
  port: Number(process.env.PORT ?? 3001),
  // Indirizzo di ascolto (vuoto = tutte le interfacce, come prima).
  host: (process.env.HOST ?? '').trim(),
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

  whisperUrl: (process.env.WHISPER_URL ?? 'http://127.0.0.1:8000').replace(/\/$/, ''),
  whisperModel: process.env.WHISPER_MODEL ?? 'Systran/faster-whisper-small',

  ttsUrl: (process.env.TTS_URL ?? 'http://127.0.0.1:8000').replace(/\/$/, ''),
  ttsVoiceDefault: process.env.TTS_VOICE_DEFAULT ?? 'it_IT-paola-medium',
  ttsVoiceDefaultEn: process.env.TTS_VOICE_DEFAULT_EN ?? 'en_US-lessac-medium',

  visualAdapter: (process.env.VISUAL_ADAPTER ?? 'mock') as 'mock' | 'http' | 'ssh',
  gpuNodeFluxHttpUrl: (process.env.FLUX_HTTP_URL ?? 'http://gpu-node.local:11436').replace(/\/$/, ''),
  gpuNodeUnloadOllamaForFlux: (process.env.FLUX_UNLOAD_OLLAMA ?? 'true') === 'true',

  gpuNodeSshHost: process.env.FLUX_SSH_HOST ?? 'gpu-node.local',
  gpuNodeSshUser: process.env.FLUX_SSH_USER ?? '',
  gpuNodeJobWorkdir: process.env.FLUX_JOB_WORKDIR ?? 'C:/Users/your-user/flux-jobs',
  gpuNodeJobScript: process.env.FLUX_JOB_SCRIPT ?? 'C:/Users/your-user/flux-jobs/run_job.py',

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
