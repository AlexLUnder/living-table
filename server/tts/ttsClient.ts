import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';
import type { TtsPlayEvent } from '../types.js';

const VOICE_MAP: Record<string, string> = {
  narrator: config.ttsVoiceDefault,
  npc_male_deep: 'it_IT-riccardo-x_low',
  npc_female: 'it_IT-paola-medium',
  npc_raspy: 'it_IT-riccardo-x_low',
  npc_neutral: config.ttsVoiceDefault,
};

export async function synthesizeSpeech(params: {
  text: string;
  speakerName: string;
  voiceId?: string;
}): Promise<TtsPlayEvent> {
  const voiceKey = params.voiceId || 'narrator';
  const modelVoice = VOICE_MAP[voiceKey] ?? config.ttsVoiceDefault;
  const id = crypto.randomUUID();
  const cleanText = params.text.trim().slice(0, 700);

  if (!cleanText) {
    return {
      id,
      speakerName: params.speakerName,
      text: '',
      voiceId: voiceKey,
      audioUrl: null,
      mode: 'browser_speech',
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetch(`${config.ttsUrl}/v1/audio/speech`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: 'piper',
        voice: modelVoice,
        input: cleanText,
        response_format: 'wav',
      }),
      signal: controller.signal,
    });
    clearTimeout(timer);

    if (res.ok) {
      const contentType = res.headers.get('content-type') ?? '';
      if (contentType.includes('audio') || contentType.includes('octet-stream')) {
        const buf = Buffer.from(await res.arrayBuffer());
        if (buf.length > 500) {
          fs.mkdirSync(config.generatedDir, { recursive: true });
          const ext = contentType.includes('mpeg') ? 'mp3' : 'wav';
          const filename = `tts_${Date.now()}_${crypto.randomBytes(3).toString('hex')}.${ext}`;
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

  // Fallback pulito su sintesi vocale italiana del browser
  return {
    id,
    speakerName: params.speakerName,
    text: cleanText,
    voiceId: voiceKey,
    audioUrl: null,
    mode: 'browser_speech',
  };
}
