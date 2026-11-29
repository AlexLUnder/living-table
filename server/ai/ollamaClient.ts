import { config } from '../config.js';
import type { NodeHealth, NodeServiceHealth, GpuNodeStatus } from '../types.js';
import {
  localArbiter,
  gpuArbiter,
  probeFluxBusy,
  probeOllamaPs,
  safeUnloadGpuNodeOllama,
  sleep,
  type QueuePriority,
} from './gpuArbiter.js';

export const getOllamaRunningModels = probeOllamaPs;
export const isFluxWorkerBusy = probeFluxBusy;
export const unloadGpuNodeModel = safeUnloadGpuNodeOllama;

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
  const [miniOk, gpuNodeOk, whisperOk, fluxHttpOk, ttsOk, miniPs, gpuNodePs, fluxExternalBusy] =
    await Promise.all([
      pingJson(`${config.ollamaFastUrl}/api/tags`),
      pingJson(`${config.ollamaHeavyUrl}/api/tags`),
      pingJson(`${config.whisperUrl}/health`),
      config.visualAdapter === 'http'
        ? pingJson(`${config.gpuNodeFluxHttpUrl}/health`)
        : Promise.resolve(config.visualAdapter === 'mock'),
      pingJson(`${config.ttsUrl}/health`),
      probeOllamaPs(config.ollamaFastUrl),
      probeOllamaPs(config.ollamaHeavyUrl),
      probeFluxBusy(),
    ]);

  const gpuNodePending = gpuArbiter.getPendingCount();
  const localPending = localArbiter.getPendingCount();

  const miniOther = miniPs.filter((m) => !m.toLowerCase().includes(config.ollamaFastModel.toLowerCase()));
  const gpuNodeOther = gpuNodePs.filter((m) => !m.toLowerCase().includes(config.ollamaHeavyModel.toLowerCase()));

  const localOllama: NodeServiceHealth = {
    online: miniOk,
    label: `local server (${config.ollamaFastModel})`,
    detail: !miniOk
      ? 'Offline (attivo fallback locale)'
      : localPending > 0
        ? `Coda interna: ${localPending} · Attivi: ${miniPs.join(', ') || 'nessuno'}`
        : miniOther.length > 0
          ? `Online · Altri modelli in VRAM: ${miniOther.join(', ')}`
          : 'Online (Fast Loop + Embeddings)',
  };

  const gpuNodeOllama: NodeServiceHealth = {
    online: gpuNodeOk,
    label: `GPU node 4090 (${config.ollamaHeavyModel})`,
    detail: !gpuNodeOk
      ? 'Offline (fallback su local server/locale)'
      : gpuNodePending > 0
        ? `Coda GPU node: ${gpuNodePending} · VRAM: ${gpuNodePs.join(', ') || 'libera'}`
        : gpuNodeOther.length > 0
          ? `Online · Altri modelli in VRAM: ${gpuNodeOther.join(', ')}`
          : 'Online via Tailscale',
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
          : !fluxHttpOk
            ? 'HTTP Worker offline (fallback SVG)'
            : fluxExternalBusy
              ? 'GPU occupata (attesa cooperativa)'
              : 'HTTP Worker pronto',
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
    queue: {
      gpuNodePending,
      localPending,
      gpuNodeExternalModels: gpuNodePs,
      localExternalModels: miniPs,
      fluxExternalBusy,
    },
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
  timeoutMs: number,
  cooperativeRetry = false,
  genOptions?: { temperature?: number; seed?: number }
): Promise<string> {
  const retryDelays = cooperativeRetry ? [3000, 6000, 10000, 15000] : [2000, 4000];
  let lastError: unknown;

  for (let attemptIdx = 0; attemptIdx <= retryDelays.length; attemptIdx++) {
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
          options: {
            temperature: genOptions?.temperature ?? 0.65,
            ...(genOptions?.seed !== undefined ? { seed: genOptions.seed } : {}),
          },
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt },
          ],
        }),
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (res.status === 429 || res.status === 503) {
        const bodyText = await res.text().catch(() => '');
        lastError = new Error(`Ollama ${model} busy (${res.status}): ${bodyText.slice(0, 120)}`);
        if (attemptIdx < retryDelays.length) {
          await sleep(retryDelays[attemptIdx]);
          continue;
        }
        throw lastError;
      }
      if (!res.ok) {
        const errBody = await res.text().catch(() => '');
        if ((errBody.includes('busy') || errBody.includes('queue')) && attemptIdx < retryDelays.length) {
          await sleep(retryDelays[attemptIdx]);
          continue;
        }
        throw new Error(`Ollama ${model} HTTP ${res.status}`);
      }
      const payload = (await res.json()) as { message?: { content?: string } };
      return payload.message?.content ?? '';
    } catch (err) {
      clearTimeout(timer);
      lastError = err;
      const msg = err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase();
      if ((msg.includes('busy') || msg.includes('queue')) && attemptIdx < retryDelays.length) {
        await sleep(retryDelays[attemptIdx]);
        continue;
      }
      throw err;
    }
  }
  throw lastError instanceof Error ? lastError : new Error('Ollama request failed');
}

export async function chatJson<T>(
  tier: 'fast' | 'heavy',
  systemPrompt: string,
  userPrompt: string,
  options?: {
    heavyTimeoutMs?: number;
    fastTimeoutMs?: number;
    cooperativeRetry?: boolean;
    fastPriority?: QueuePriority;
    temperature?: number;
    seed?: number;
  }
): Promise<{ data: T; usedTier: 'fast' | 'heavy' }> {
  const attempt = async (t: 'fast' | 'heavy') => {
    const url = t === 'heavy' ? config.ollamaHeavyUrl : config.ollamaFastUrl;
    const model = t === 'heavy' ? config.ollamaHeavyModel : config.ollamaFastModel;
    const timeout =
      t === 'heavy'
        ? (options?.heavyTimeoutMs ?? 35000)
        : (options?.fastTimeoutMs ?? 14000);
    const exec = async () => {
      const content = await callOllamaChat(
        url,
        model,
        systemPrompt,
        userPrompt,
        timeout,
        Boolean(options?.cooperativeRetry),
        { temperature: options?.temperature, seed: options?.seed }
      );
      const cleaned = stripMarkdownFences(content);
      return JSON.parse(cleaned) as T;
    };
    if (t === 'fast') {
      return localArbiter.run(exec, options?.fastPriority ?? 'high');
    }
    return exec();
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

export async function embedText(text: string, priority: QueuePriority = 'low'): Promise<number[] | null> {
  return localArbiter.run(async () => {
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
  }, priority);
}

export async function describeImageWithFastVision(
  imageBase64: string,
  prompt: string,
  timeoutMs = 25_000
): Promise<string | null> {
  if (!imageBase64) return null;
  return localArbiter.run(async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(`${config.ollamaFastUrl}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: config.ollamaFastModel,
          stream: false,
          options: { temperature: 0.25 },
          messages: [
            {
              role: 'user',
              content: prompt,
              images: [imageBase64],
            },
          ],
        }),
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (!res.ok) return null;
      const data = (await res.json()) as { message?: { content?: string } };
      const cleaned = (data.message?.content ?? '')
        .replace(/[\r\n]+/g, ' ')
        .replace(/^["'`]+|["'`]+$/g, '')
        .replace(/\s+/g, ' ')
        .trim();
      return cleaned ? cleaned.slice(0, 450) : null;
    } catch {
      clearTimeout(timer);
      return null;
    }
  }, 'high');
}
