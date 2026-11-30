import { config } from '../config.js';
import { getAppSetting, setAppSetting } from '../db.js';
import { tr } from '../i18n.js';
import type {
  AiMode,
  AiSettingsPublic,
  AiSettingsUpdatePayload,
  ImageProvider,
  Language,
  LlmProvider,
  SttProvider,
  TtsProvider,
} from '../types.js';

export interface AiRuntimeSettings {
  aiMode: AiMode;
  presetId: string;
  llmProvider: LlmProvider;
  cloudLlmBaseUrl: string;
  cloudLlmFastModel: string;
  cloudLlmHeavyModel: string;
  cloudLlmEmbedModel: string;
  cloudLlmApiKey: string;
  imageProvider: ImageProvider;
  cloudImageBaseUrl: string;
  cloudImageModel: string;
  cloudImageApiKey: string;
  sttProvider: SttProvider;
  cloudSttBaseUrl: string;
  cloudSttModel: string;
  cloudSttApiKey: string;
  ttsProvider: TtsProvider;
  cloudTtsBaseUrl: string;
  cloudTtsModel: string;
  cloudTtsVoice: string;
  cloudTtsApiKey: string;
}

const APP_SETTING_KEY = 'ai_settings';

let cachedSettings: AiRuntimeSettings | null = null;

function defaultProvidersForMode(mode: AiMode): {
  llmProvider: LlmProvider;
  imageProvider: ImageProvider;
  sttProvider: SttProvider;
  ttsProvider: TtsProvider;
  presetId: string;
} {
  if (mode === 'none') {
    return {
      llmProvider: 'none',
      imageProvider: 'mock',
      sttProvider: 'none',
      ttsProvider: 'browser',
      presetId: 'none',
    };
  }
  if (mode === 'cloud') {
    const hasImgKey = Boolean(config.cloudImageApiKey || config.cloudLlmApiKey);
    const hasOpenAiImg = config.cloudImageBaseUrl.includes('openai') && hasImgKey;
    return {
      llmProvider: 'cloud',
      imageProvider: config.cloudImageApiKey || hasOpenAiImg ? 'cloud' : 'mock',
      sttProvider: config.cloudSttApiKey ? 'cloud' : 'none',
      ttsProvider: config.cloudTtsApiKey ? 'cloud' : 'browser',
      presetId: 'custom_cloud',
    };
  }
  if (mode === 'hybrid') {
    return {
      llmProvider: 'cloud',
      imageProvider: 'local',
      sttProvider: 'local',
      ttsProvider: 'local',
      presetId: 'hybrid',
    };
  }
  return {
    llmProvider: 'local',
    imageProvider: 'local',
    sttProvider: 'local',
    ttsProvider: 'local',
    presetId: 'local',
  };
}

function buildEnvDefaultSettings(): AiRuntimeSettings {
  const aiMode = config.aiMode;
  const prov = defaultProvidersForMode(aiMode);
  return {
    aiMode,
    presetId: prov.presetId,
    llmProvider: prov.llmProvider,
    cloudLlmBaseUrl: config.cloudLlmBaseUrl,
    cloudLlmFastModel: config.cloudLlmFastModel,
    cloudLlmHeavyModel: config.cloudLlmHeavyModel,
    cloudLlmEmbedModel: config.cloudLlmEmbedModel,
    cloudLlmApiKey: config.cloudLlmApiKey,
    imageProvider: prov.imageProvider,
    cloudImageBaseUrl: config.cloudImageBaseUrl,
    cloudImageModel: config.cloudImageModel,
    cloudImageApiKey: config.cloudImageApiKey,
    sttProvider: prov.sttProvider,
    cloudSttBaseUrl: config.cloudSttBaseUrl,
    cloudSttModel: config.cloudSttModel,
    cloudSttApiKey: config.cloudSttApiKey,
    ttsProvider: prov.ttsProvider,
    cloudTtsBaseUrl: config.cloudTtsBaseUrl,
    cloudTtsModel: config.cloudTtsModel,
    cloudTtsVoice: config.cloudTtsVoice,
    cloudTtsApiKey: config.cloudTtsApiKey,
  };
}

export function normalizeBaseUrl(raw: string, fallback: string): string {
  const cleaned = String(raw ?? '').trim().replace(/\/+$/, '');
  return cleaned || fallback;
}

export function maskApiKey(key: string): string {
  const k = key.trim();
  if (!k) return '';
  if (k.length < 10) return '••••';
  return `••••${k.slice(-4)}`;
}

/** Logga lato server il corpo di errore di un provider esterno, senza la API key. */
export function logUpstreamError(label: string, status: number, body: string, apiKey = ''): void {
  let text = body.slice(0, 500);
  if (apiKey) text = text.split(apiKey).join('[redacted]');
  console.warn(`[${label}] HTTP ${status}: ${text}`);
}

function urlHost(url: string): string {
  try {
    return new URL(url).host.toLowerCase();
  } catch {
    return '';
  }
}

/**
 * Chiave effettiva per un servizio: la sua chiave dedicata, altrimenti quella LLM
 * solo se il servizio punta allo stesso host del provider LLM.
 */
export function resolveEffectiveKey(
  specificKey: string,
  fallbackLlmKey: string,
  baseUrl: string,
  llmBaseUrl: string
): string {
  const s = specificKey.trim();
  if (s) return s;
  const host = urlHost(baseUrl);
  if (!host || host !== urlHost(llmBaseUrl)) return '';
  return fallbackLlmKey.trim();
}

/** Una chiave salvata resta valida solo per l'URL per cui è stata inserita. */
function mergeApiKey(
  currentKey: string,
  currentUrl: string,
  nextUrl: string,
  patchKey: unknown,
  clear: boolean | undefined
): string {
  if (clear) return '';
  if (typeof patchKey === 'string' && patchKey.trim().length > 0) return patchKey.trim();
  if (nextUrl !== currentUrl) return '';
  return currentKey;
}

export function mergeAiSettings(
  current: AiRuntimeSettings,
  patch: AiSettingsUpdatePayload
): AiRuntimeSettings {
  const nextMode: AiMode = patch.aiMode ?? current.aiMode;
  const cloudLlmBaseUrl =
    typeof patch.cloudLlmBaseUrl === 'string'
      ? normalizeBaseUrl(patch.cloudLlmBaseUrl, current.cloudLlmBaseUrl)
      : current.cloudLlmBaseUrl;
  const cloudImageBaseUrl =
    typeof patch.cloudImageBaseUrl === 'string'
      ? normalizeBaseUrl(patch.cloudImageBaseUrl, current.cloudImageBaseUrl)
      : current.cloudImageBaseUrl;
  const cloudSttBaseUrl =
    typeof patch.cloudSttBaseUrl === 'string'
      ? normalizeBaseUrl(patch.cloudSttBaseUrl, current.cloudSttBaseUrl)
      : current.cloudSttBaseUrl;
  const cloudTtsBaseUrl =
    typeof patch.cloudTtsBaseUrl === 'string'
      ? normalizeBaseUrl(patch.cloudTtsBaseUrl, current.cloudTtsBaseUrl)
      : current.cloudTtsBaseUrl;
  const next: AiRuntimeSettings = {
    aiMode: nextMode,
    presetId: typeof patch.presetId === 'string' ? patch.presetId.trim() || nextMode : current.presetId,
    llmProvider: patch.llmProvider ?? current.llmProvider,
    cloudLlmBaseUrl,
    cloudLlmFastModel:
      typeof patch.cloudLlmFastModel === 'string'
        ? patch.cloudLlmFastModel.trim()
        : current.cloudLlmFastModel,
    cloudLlmHeavyModel:
      typeof patch.cloudLlmHeavyModel === 'string'
        ? patch.cloudLlmHeavyModel.trim()
        : current.cloudLlmHeavyModel,
    cloudLlmEmbedModel:
      typeof patch.cloudLlmEmbedModel === 'string'
        ? patch.cloudLlmEmbedModel.trim()
        : current.cloudLlmEmbedModel,
    cloudLlmApiKey: mergeApiKey(
      current.cloudLlmApiKey,
      current.cloudLlmBaseUrl,
      cloudLlmBaseUrl,
      patch.cloudLlmApiKey,
      patch.clearCloudLlmApiKey
    ),
    imageProvider: patch.imageProvider ?? current.imageProvider,
    cloudImageBaseUrl,
    cloudImageModel:
      typeof patch.cloudImageModel === 'string'
        ? patch.cloudImageModel.trim()
        : current.cloudImageModel,
    cloudImageApiKey: mergeApiKey(
      current.cloudImageApiKey,
      current.cloudImageBaseUrl,
      cloudImageBaseUrl,
      patch.cloudImageApiKey,
      patch.clearCloudImageApiKey
    ),
    sttProvider: patch.sttProvider ?? current.sttProvider,
    cloudSttBaseUrl,
    cloudSttModel:
      typeof patch.cloudSttModel === 'string'
        ? patch.cloudSttModel.trim()
        : current.cloudSttModel,
    cloudSttApiKey: mergeApiKey(
      current.cloudSttApiKey,
      current.cloudSttBaseUrl,
      cloudSttBaseUrl,
      patch.cloudSttApiKey,
      patch.clearCloudSttApiKey
    ),
    ttsProvider: patch.ttsProvider ?? current.ttsProvider,
    cloudTtsBaseUrl,
    cloudTtsModel:
      typeof patch.cloudTtsModel === 'string'
        ? patch.cloudTtsModel.trim()
        : current.cloudTtsModel,
    cloudTtsVoice:
      typeof patch.cloudTtsVoice === 'string'
        ? patch.cloudTtsVoice.trim() || 'alloy'
        : current.cloudTtsVoice,
    cloudTtsApiKey: mergeApiKey(
      current.cloudTtsApiKey,
      current.cloudTtsBaseUrl,
      cloudTtsBaseUrl,
      patch.cloudTtsApiKey,
      patch.clearCloudTtsApiKey
    ),
  };
  return next;
}

export function getAiRuntimeSettings(): AiRuntimeSettings {
  if (cachedSettings) return cachedSettings;
  const base = buildEnvDefaultSettings();
  const stored = getAppSetting<Partial<AiRuntimeSettings>>(APP_SETTING_KEY);
  cachedSettings = stored ? { ...base, ...stored } : base;
  return cachedSettings;
}

export function invalidateAiRuntimeSettingsCache(): void {
  cachedSettings = null;
}

export function toPublicAiSettings(s: AiRuntimeSettings): AiSettingsPublic {
  return {
    aiMode: s.aiMode,
    presetId: s.presetId,
    llmProvider: s.llmProvider,
    cloudLlmBaseUrl: s.cloudLlmBaseUrl,
    cloudLlmFastModel: s.cloudLlmFastModel,
    cloudLlmHeavyModel: s.cloudLlmHeavyModel,
    cloudLlmEmbedModel: s.cloudLlmEmbedModel,
    hasCloudLlmApiKey: Boolean(s.cloudLlmApiKey),
    cloudLlmApiKeyPreview: maskApiKey(s.cloudLlmApiKey),
    imageProvider: s.imageProvider,
    cloudImageBaseUrl: s.cloudImageBaseUrl,
    cloudImageModel: s.cloudImageModel,
    hasCloudImageApiKey: Boolean(s.cloudImageApiKey),
    cloudImageApiKeyPreview: maskApiKey(s.cloudImageApiKey),
    sttProvider: s.sttProvider,
    cloudSttBaseUrl: s.cloudSttBaseUrl,
    cloudSttModel: s.cloudSttModel,
    hasCloudSttApiKey: Boolean(s.cloudSttApiKey),
    cloudSttApiKeyPreview: maskApiKey(s.cloudSttApiKey),
    ttsProvider: s.ttsProvider,
    cloudTtsBaseUrl: s.cloudTtsBaseUrl,
    cloudTtsModel: s.cloudTtsModel,
    cloudTtsVoice: s.cloudTtsVoice,
    hasCloudTtsApiKey: Boolean(s.cloudTtsApiKey),
    cloudTtsApiKeyPreview: maskApiKey(s.cloudTtsApiKey),
  };
}

export function getPublicAiSettings(): AiSettingsPublic {
  return toPublicAiSettings(getAiRuntimeSettings());
}

function hostOf(url: string): string | null {
  try {
    return new URL(url).hostname.toLowerCase() || null;
  } catch {
    return null;
  }
}

/**
 * Host dei provider cloud a cui il server invia dati di gioco (testo, audio del microfono, immagini)
 * con le impostazioni attuali; vuoto se tutto resta locale. Solo nomi host: niente percorsi né chiavi.
 */
export function getAiCloudHosts(s: AiRuntimeSettings = getAiRuntimeSettings()): string[] {
  if (s.aiMode === 'none') return [];
  const urls = [
    s.llmProvider === 'cloud' ? s.cloudLlmBaseUrl : '',
    s.imageProvider === 'cloud' ? s.cloudImageBaseUrl : '',
    s.sttProvider === 'cloud' ? s.cloudSttBaseUrl : '',
    s.ttsProvider === 'cloud' ? s.cloudTtsBaseUrl : '',
  ];
  return [...new Set(urls.filter(Boolean).map(hostOf).filter((h): h is string => Boolean(h)))];
}

/** Nomi dei provider cloud preimpostati nella finestra delle impostazioni AI, per nome host esatto. */
const KNOWN_CLOUD_PROVIDERS: Record<string, string> = {
  'generativelanguage.googleapis.com': 'Google Gemini',
  'api.openai.com': 'OpenAI',
  'api.groq.com': 'Groq',
  'openrouter.ai': 'OpenRouter',
};

/** Voce generica per un endpoint cloud non preimpostato (il client la traduce). */
export const CUSTOM_CLOUD_PROVIDER = 'custom';

/**
 * Versione pubblica di getAiCloudHosts (Lobby, giocatori, TV): nomi dei provider noti e `custom` per
 * tutto il resto, mai il nome host di un endpoint personalizzato (B1). Il DM vede i nomi host veri.
 */
export function getAiCloudProviderNames(s: AiRuntimeSettings = getAiRuntimeSettings()): string[] {
  return [...new Set(getAiCloudHosts(s).map((host) => KNOWN_CLOUD_PROVIDERS[host] ?? CUSTOM_CLOUD_PROVIDER))];
}

export function saveAiRuntimeSettings(patch: AiSettingsUpdatePayload): AiSettingsPublic {
  const current = getAiRuntimeSettings();
  const next = mergeAiSettings(current, patch);
  setAppSetting(APP_SETTING_KEY, next);
  cachedSettings = next;
  return toPublicAiSettings(next);
}

export function getArchitectureLabel(s: AiRuntimeSettings, language: Language = 'it'): string {
  if (s.aiMode === 'none' || (s.llmProvider === 'none' && s.imageProvider === 'mock')) {
    return tr(language, 'health.archTableOnly');
  }
  if (s.aiMode === 'cloud' || (s.llmProvider === 'cloud' && s.imageProvider !== 'local')) {
    const url = s.cloudLlmBaseUrl.toLowerCase();
    let vendor = 'API BYOK';
    if (url.includes('generativelanguage.googleapis.com')) vendor = 'Gemini';
    else if (url.includes('api.openai.com')) vendor = 'OpenAI';
    else if (url.includes('api.groq.com')) vendor = 'Groq';
    else if (url.includes('openrouter.ai')) vendor = 'OpenRouter';
    return `Cloud BYOK (${vendor})`;
  }
  if (
    s.aiMode === 'hybrid' ||
    s.llmProvider !== s.imageProvider ||
    (s.llmProvider === 'cloud' && (s.imageProvider === 'local' || s.sttProvider === 'local'))
  ) {
    return tr(language, 'health.archHybrid');
  }
  return tr(language, 'health.archLocal');
}
