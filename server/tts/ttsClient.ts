import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';
import { withRandomSuffix } from '../fileNames.js';
import { isLoopbackUrl } from '../localUrl.js';
import { getAiRuntimeSettings, resolveEffectiveKey } from '../ai/runtimeConfig.js';
import type { Language, TtsPlayEvent } from '../types.js';

/** Voci Piper locali per lingua della campagna. */
const VOICE_MAPS: Record<Language, Record<string, string>> = {
  it: {
    narrator: config.ttsVoiceDefault,
    npc_male_deep: 'it_IT-riccardo-x_low',
    npc_female: 'it_IT-paola-medium',
    npc_raspy: 'it_IT-riccardo-x_low',
    npc_neutral: config.ttsVoiceDefault,
  },
  en: {
    narrator: config.ttsVoiceDefaultEn,
    npc_male_deep: 'en_US-ryan-medium',
    npc_female: 'en_US-amy-medium',
    npc_raspy: 'en_GB-alan-medium',
    npc_neutral: config.ttsVoiceDefaultEn,
  },
};

const DEFAULT_LOCAL_VOICE: Record<Language, string> = {
  it: config.ttsVoiceDefault,
  en: config.ttsVoiceDefaultEn,
};

/** Voce Piper locale per una chiave voce (narrator, npc_female, ...) nella lingua indicata. */
export function resolveLocalVoice(voiceKey: string, language: Language = 'it'): string {
  return VOICE_MAPS[language][voiceKey] ?? DEFAULT_LOCAL_VOICE[language];
}

const CLOUD_VOICE_MAP: Record<string, string> = {
  narrator: 'fable',
  npc_male_deep: 'onyx',
  npc_female: 'nova',
  npc_raspy: 'echo',
  npc_neutral: 'alloy',
};

function buildSpeechUrl(baseUrl: string): string {
  const clean = baseUrl.replace(/\/+$/, '');
  if (clean.endsWith('/audio/speech')) return clean;
  if (clean.endsWith('/v1') || clean.endsWith('/openai/v1')) return `${clean}/audio/speech`;
  return `${clean}/v1/audio/speech`;
}

export async function synthesizeSpeech(params: {
  text: string;
  speakerName: string;
  voiceId?: string;
  /** Lingua della campagna: sceglie le voci Piper locali (le voci cloud sono multilingua). */
  language?: Language;
}): Promise<TtsPlayEvent> {
  const rt = getAiRuntimeSettings();
  const voiceKey = params.voiceId || 'narrator';
  const id = crypto.randomUUID();
  const cleanText = params.text.trim().slice(0, 700);

  if (!cleanText || rt.ttsProvider === 'browser') {
    return {
      id,
      speakerName: params.speakerName,
      text: cleanText,
      voiceId: voiceKey,
      audioUrl: null,
      mode: 'browser_speech',
    };
  }

  const isCloud = rt.ttsProvider === 'cloud';
  const endpoint = isCloud ? buildSpeechUrl(rt.cloudTtsBaseUrl) : `${config.ttsUrl}/v1/audio/speech`;
  const apiKey = isCloud ? resolveEffectiveKey(rt.cloudTtsApiKey, rt.cloudLlmApiKey, rt.cloudTtsBaseUrl, rt.cloudLlmBaseUrl) : '';

  if (isCloud && !apiKey && !isLoopbackUrl(endpoint)) {
    return {
      id,
      speakerName: params.speakerName,
      text: cleanText,
      voiceId: voiceKey,
      audioUrl: null,
      mode: 'browser_speech',
    };
  }

  const modelVoice = isCloud
    ? CLOUD_VOICE_MAP[voiceKey] ?? rt.cloudTtsVoice ?? 'alloy'
    : resolveLocalVoice(voiceKey, params.language ?? 'it');

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), isCloud ? 15000 : 8000);
  try {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (apiKey) headers['Authorization'] = `Bearer ${apiKey}`;

    const res = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model: isCloud ? rt.cloudTtsModel || 'tts-1' : 'piper',
        voice: modelVoice,
        input: cleanText,
        response_format: isCloud ? 'mp3' : 'wav',
      }),
      // Provider cloud: niente redirect verso altri host. Il servizio locale resta invariato.
      redirect: isCloud ? 'error' : 'follow',
      signal: controller.signal,
    });
    clearTimeout(timer);

    if (res.ok) {
      const contentType = res.headers.get('content-type') ?? '';
      if (contentType.includes('audio') || contentType.includes('octet-stream')) {
        const buf = Buffer.from(await res.arrayBuffer());
        if (buf.length > 500) {
          fs.mkdirSync(config.generatedDir, { recursive: true });
          const ext = contentType.includes('mpeg') || isCloud ? 'mp3' : 'wav';
          const filename = `${withRandomSuffix(`tts_${Date.now()}`)}.${ext}`;
          fs.writeFileSync(path.join(config.generatedDir, filename), buf);
          return {
            id,
            speakerName: params.speakerName,
            text: cleanText,
            voiceId: voiceKey,
            audioUrl: `/generated/${filename}`,
            mode: 'audio',
          };
        }
      }
    }
  } catch {
    clearTimeout(timer);
  }

  // Fallback pulito sulla sintesi vocale del browser
  return {
    id,
    speakerName: params.speakerName,
    text: cleanText,
    voiceId: voiceKey,
    audioUrl: null,
    mode: 'browser_speech',
  };
}
