import { config } from '../config.js';
import { getAppSetting, setAppSetting } from '../db.js';
import type {
  AiMode,
  AiSettingsPublic,
  AiSettingsUpdatePayload,
  ImageProvider,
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
  return `${k.slice(0, 4)}...${k.slice(-4)}`;
}

export function resolveEffectiveKey(specificKey: string, fallbackLlmKey: string): string {
  const s = specificKey.trim();
  return s || fallbackLlmKey.trim();
}

export function mergeAiSettings(
  current: AiRuntimeSettings,
  patch: AiSettingsUpdatePayload
): AiRuntimeSettings {
  const nextMode: AiMode = patch.aiMode ?? current.aiMode;
  const next: AiRuntimeSettings = {
    aiMode: nextMode,
    presetId: typeof patch.presetId === 'string' ? patch.presetId.trim() || nextMode : current.presetId,
    llmProvider: patch.llmProvider ?? current.llmProvider,
    cloudLlmBaseUrl:
      typeof patch.cloudLlmBaseUrl === 'string'
        ? normalizeBaseUrl(patch.cloudLlmBaseUrl, current.cloudLlmBaseUrl)
        : current.cloudLlmBaseUrl,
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
    cloudLlmApiKey: patch.clearCloudLlmApiKey
      ? ''
      : typeof patch.cloudLlmApiKey === 'string' && patch.cloudLlmApiKey.trim().length > 0
        ? patch.cloudLlmApiKey.trim()
        : current.cloudLlmApiKey,
    imageProvider: patch.imageProvider ?? current.imageProvider,
    cloudImageBaseUrl:
      typeof patch.cloudImageBaseUrl === 'string'
        ? normalizeBaseUrl(patch.cloudImageBaseUrl, current.cloudImageBaseUrl)
        : current.cloudImageBaseUrl,
    cloudImageModel:
      typeof patch.cloudImageModel === 'string'
        ? patch.cloudImageModel.trim()
        : current.cloudImageModel,
    cloudImageApiKey: patch.clearCloudImageApiKey
      ? ''
      : typeof patch.cloudImageApiKey === 'string' && patch.cloudImageApiKey.trim().length > 0
        ? patch.cloudImageApiKey.trim()
        : current.cloudImageApiKey,
    sttProvider: patch.sttProvider ?? current.sttProvider,
    cloudSttBaseUrl:
      typeof patch.cloudSttBaseUrl === 'string'
        ? normalizeBaseUrl(patch.cloudSttBaseUrl, current.cloudSttBaseUrl)
        : current.cloudSttBaseUrl,
    cloudSttModel:
      typeof patch.cloudSttModel === 'string'
        ? patch.cloudSttModel.trim()
        : current.cloudSttModel,
    cloudSttApiKey: patch.clearCloudSttApiKey
      ? ''
      : typeof patch.cloudSttApiKey === 'string' && patch.cloudSttApiKey.trim().length > 0
        ? patch.cloudSttApiKey.trim()
        : current.cloudSttApiKey,
    ttsProvider: patch.ttsProvider ?? current.ttsProvider,
    cloudTtsBaseUrl:
      typeof patch.cloudTtsBaseUrl === 'string'
        ? normalizeBaseUrl(patch.cloudTtsBaseUrl, current.cloudTtsBaseUrl)
        : current.cloudTtsBaseUrl,
    cloudTtsModel:
      typeof patch.cloudTtsModel === 'string'
        ? patch.cloudTtsModel.trim()
        : current.cloudTtsModel,
    cloudTtsVoice:
      typeof patch.cloudTtsVoice === 'string'
        ? patch.cloudTtsVoice.trim() || 'alloy'
        : current.cloudTtsVoice,
    cloudTtsApiKey: patch.clearCloudTtsApiKey
      ? ''
      : typeof patch.cloudTtsApiKey === 'string' && patch.cloudTtsApiKey.trim().length > 0
        ? patch.cloudTtsApiKey.trim()
        : current.cloudTtsApiKey,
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

export function saveAiRuntimeSettings(patch: AiSettingsUpdatePayload): AiSettingsPublic {
  const current = getAiRuntimeSettings();
  const next = mergeAiSettings(current, patch);
  setAppSetting(APP_SETTING_KEY, next);
  cachedSettings = next;
  return toPublicAiSettings(next);
}

export function getArchitectureLabel(s: AiRuntimeSettings): string {
  if (s.aiMode === 'none' || (s.llmProvider === 'none' && s.imageProvider === 'mock')) {
    return 'Solo Tavolo (No-AI)';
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
    return 'Ibrido (Locale + Cloud)';
  }
  return 'local server + GPU node 4090';
}
