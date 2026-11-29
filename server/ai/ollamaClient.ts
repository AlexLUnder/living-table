import { config } from '../config.js';
import type { NodeHealth, NodeServiceHealth, GpuNodeStatus } from '../types.js';

export class OllamaOfflineError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'OllamaOfflineError';
  }
}

async function pingJson(url: string, timeoutMs = 1500): Promise<boolean> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: controller.signal });
    clearTimeout(timer);
    return res.ok;
  } catch {
    clearTimeout(timer);
    return false;
  }
}

export async function checkNodesHealth(gpuNodeStatus: GpuNodeStatus): Promise<NodeHealth> {
  const [miniOk, gpuNodeOk, whisperOk, fluxHttpOk, ttsOk] = await Promise.all([
    pingJson(`${config.ollamaFastUrl}/api/tags`),
    pingJson(`${config.ollamaHeavyUrl}/api/tags`),
    pingJson(`${config.whisperUrl}/health`),
    config.visualAdapter === 'http'
      ? pingJson(`${config.gpuNodeFluxHttpUrl}/health`)
      : Promise.resolve(config.visualAdapter === 'mock'),
    pingJson(`${config.ttsUrl}/health`),
  ]);

  const localOllama: NodeServiceHealth = {
    online: miniOk,
    label: `local server (${config.ollamaFastModel})`,
    detail: miniOk ? 'Online (Fast Loop + Embeddings)' : 'Offline (attivo fallback locale)',
  };

  const gpuNodeOllama: NodeServiceHealth = {
    online: gpuNodeOk,
    label: `GPU node 4090 (${config.ollamaHeavyModel})`,
    detail: gpuNodeOk ? 'Online via Tailscale' : 'Offline (fallback su local server/locale)',
  };

  const whisperStt: NodeServiceHealth = {
    online: whisperOk,
    label: 'Whisper STT (CPU)',
    detail: whisperOk ? 'Pronto (IT)' : 'Offline (usa chat o simula parlato)',
  };

  const gpuNodeFlux: NodeServiceHealth = {
    online: fluxHttpOk,
    label: `FLUX (${config.visualAdapter.toUpperCase()})`,
    detail:
      config.visualAdapter === 'mock'
        ? 'Mock SVG attivo'
        : config.visualAdapter === 'ssh'
          ? `SSH Worker (${config.gpuNodeSshHost})`
          : fluxHttpOk
            ? 'HTTP Worker pronto'
            : 'HTTP Worker offline (fallback SVG)',
  };

  const localTts: NodeServiceHealth = {
    online: ttsOk,
    label: 'Voce TTS (Locale)',
    detail: ttsOk ? 'Piper/Speaches attivo' : 'Browser Speech fallback (IT)',
  };

  return {
    localOllama,
    gpuNodeOllama,
    whisperStt,
    gpuNodeFlux,
    localTts,
    gpuNodeStatus: !gpuNodeOk && gpuNodeStatus === 'idle' ? 'offline' : gpuNodeStatus,
  };
}

function stripMarkdownFences(raw: string): string {
  const trimmed = raw.trim();
  const fenceMatch = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  if (fenceMatch) return fenceMatch[1].trim();
  const firstBrace = trimmed.indexOf('{');
  const lastBrace = trimmed.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    return trimmed.slice(firstBrace, lastBrace + 1);
  }
  return trimmed;
}

async function callOllamaChat(
  baseUrl: string,
  model: string,
  systemPrompt: string,
  userPrompt: string,
  timeoutMs: number
): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model,
        format: 'json',
        stream: false,
        options: { temperature: 0.65 },
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
      }),
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!res.ok) {
      throw new Error(`Ollama ${model} HTTP ${res.status}`);
    }
    const payload = (await res.json()) as { message?: { content?: string } };
    return payload.message?.content ?? '';
  } catch (err) {
    clearTimeout(timer);
    throw err;
  }
}

export async function chatJson<T>(
  tier: 'fast' | 'heavy',
  systemPrompt: string,
  userPrompt: string,
  options?: { heavyTimeoutMs?: number; fastTimeoutMs?: number }
): Promise<{ data: T; usedTier: 'fast' | 'heavy' }> {
  const attempt = async (t: 'fast' | 'heavy') => {
    const url = t === 'heavy' ? config.ollamaHeavyUrl : config.ollamaFastUrl;
    const model = t === 'heavy' ? config.ollamaHeavyModel : config.ollamaFastModel;
    const timeout =
      t === 'heavy'
        ? (options?.heavyTimeoutMs ?? 35000)
        : (options?.fastTimeoutMs ?? 14000);
    const content = await callOllamaChat(url, model, systemPrompt, userPrompt, timeout);
    const cleaned = stripMarkdownFences(content);
    return JSON.parse(cleaned) as T;
  };

  if (tier === 'heavy') {
    try {
      const data = await attempt('heavy');
      return { data, usedTier: 'heavy' };
    } catch {
      // Fallback automatico su local server Gemma 4 E4B se GPU node e spento o occupato
      try {
        const data = await attempt('fast');
        return { data, usedTier: 'fast' };
      } catch (err2) {
        throw new OllamaOfflineError(
          `Sia GPU node (${config.ollamaHeavyModel}) che local server (${config.ollamaFastModel}) non raggiungibili: ${
            err2 instanceof Error ? err2.message : String(err2)
          }`
        );
      }
    }
  }

  try {
    const data = await attempt('fast');
    return { data, usedTier: 'fast' };
  } catch (err) {
    throw new OllamaOfflineError(
      `local server Ollama (${config.ollamaFastModel}) non raggiungibile: ${
        err instanceof Error ? err.message : String(err)
      }`
    );
  }
}

export async function embedText(text: string): Promise<number[] | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch(`${config.ollamaFastUrl}/api/embeddings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: config.ollamaEmbedModel,
        prompt: text,
      }),
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!res.ok) return null;
    const data = (await res.json()) as { embedding?: number[] };
    return Array.isArray(data.embedding) ? data.embedding : null;
  } catch {
    clearTimeout(timer);
    return null;
  }
}

export async function unloadGpuNodeModel(): Promise<void> {
  if (!config.gpuNodeUnloadOllamaForFlux) return;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4000);
  try {
    await fetch(`${config.ollamaHeavyUrl}/api/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: config.ollamaHeavyModel,
        keep_alive: 0,
      }),
      signal: controller.signal,
    });
  } catch {
    // GPU node Ollama might already be idle/offline
  } finally {
    clearTimeout(timer);
  }
}
