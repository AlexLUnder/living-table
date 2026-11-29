import { config } from '../config.js';

export interface TranscriptionResult {
  ok: boolean;
  text: string;
  error?: string;
}

export async function transcribeAudioBuffer(
  buffer: Buffer,
  filename = 'speech.webm',
  mimeType = 'audio/webm'
): Promise<TranscriptionResult> {
  try {
    const form = new FormData();
    const blob = new Blob([new Uint8Array(buffer)], { type: mimeType });
    form.append('file', blob, filename);
    form.append('model', config.whisperModel);
    form.append('language', 'it');
    form.append('response_format', 'json');

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);

    const res = await fetch(`${config.whisperUrl}/v1/audio/transcriptions`, {
      method: 'POST',
      body: form,
      signal: controller.signal,
    });
    clearTimeout(timer);

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      return { ok: false, text: '', error: `Whisper HTTP ${res.status}: ${errText.slice(0, 120)}` };
    }

    const data = (await res.json()) as { text?: string };
    const text = (data.text ?? '').trim();
    return { ok: true, text };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Whisper unreachable';
    return { ok: false, text: '', error: msg };
  }
}
