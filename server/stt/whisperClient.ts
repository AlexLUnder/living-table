import { config } from '../config.js';
import { isLoopbackUrl } from '../localUrl.js';
import { getAiRuntimeSettings, logUpstreamError, resolveEffectiveKey } from '../ai/runtimeConfig.js';
import { tr } from '../i18n.js';
import type { Language } from '../types.js';

export interface TranscriptionResult {
  ok: boolean;
  text: string;
  error?: string;
}

function buildTranscriptionsUrl(baseUrl: string): string {
  const clean = baseUrl.replace(/\/+$/, '');
  if (clean.endsWith('/audio/transcriptions')) return clean;
  if (clean.endsWith('/v1') || clean.endsWith('/openai/v1')) return `${clean}/audio/transcriptions`;
  return `${clean}/v1/audio/transcriptions`;
}

export async function transcribeAudioBuffer(
  buffer: Buffer,
  filename = 'speech.webm',
  mimeType = 'audio/webm',
  /** Lingua parlata (lingua della campagna), inviata a Whisper. */
  language: Language = 'it',
  /** Lingua dei messaggi d'errore restituiti al client. */
  messageLanguage: Language = language
): Promise<TranscriptionResult> {
  const rt = getAiRuntimeSettings();
  if (rt.sttProvider === 'none') {
    return { ok: false, text: '', error: tr(messageLanguage, 'err.sttDisabled') };
  }

  const isCloud = rt.sttProvider === 'cloud';
  const endpoint = isCloud
    ? buildTranscriptionsUrl(rt.cloudSttBaseUrl)
    : `${config.whisperUrl}/v1/audio/transcriptions`;
  const model = isCloud ? rt.cloudSttModel || 'whisper-1' : config.whisperModel;
  const apiKey = isCloud ? resolveEffectiveKey(rt.cloudSttApiKey, rt.cloudLlmApiKey, rt.cloudSttBaseUrl, rt.cloudLlmBaseUrl) : '';

  if (isCloud && !apiKey && !isLoopbackUrl(endpoint)) {
    return { ok: false, text: '', error: tr(messageLanguage, 'err.sttKeyMissing') };
  }

  try {
    const form = new FormData();
    const blob = new Blob([new Uint8Array(buffer)], { type: mimeType });
    form.append('file', blob, filename);
    form.append('model', model);
    form.append('language', language);
    form.append('response_format', 'json');

    const headers: Record<string, string> = {};
    if (apiKey) headers['Authorization'] = `Bearer ${apiKey}`;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), isCloud ? 18000 : 12000);

    const res = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: form,
      // Provider cloud: niente redirect verso altri host. Il servizio locale resta invariato.
      redirect: isCloud ? 'error' : 'follow',
      signal: controller.signal,
    });
    clearTimeout(timer);

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      const label = isCloud ? 'Cloud STT' : 'Whisper';
      logUpstreamError(label, res.status, errText, apiKey);
      return {
        ok: false,
        text: '',
        error: `${label} HTTP ${res.status}`,
      };
    }

    const data = (await res.json()) as { text?: string };
    const text = (data.text ?? '').trim();
    return { ok: true, text };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Whisper unreachable';
    return { ok: false, text: '', error: msg };
  }
}
