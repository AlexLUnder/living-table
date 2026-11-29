import { EventEmitter } from 'node:events';
import { config } from '../config.js';
import type { GpuNodeStatus } from '../types.js';

export type QueuePriority = 'high' | 'low';

interface QueuedTask<T> {
  priority: QueuePriority;
  affinity?: string;
  run: () => Promise<T>;
  resolve: (value: T | PromiseLike<T>) => void;
  reject: (reason?: unknown) => void;
}

/**
 * Coda con corsia preferenziale ('high' prima di 'low') e affinità per tipo di carico
 * (es. 'llm' vs 'flux') per evitare ping-pong di modelli in VRAM tra Qwen 27B e FLUX.
 */
export class PriorityQueue {
  private high: Array<QueuedTask<unknown>> = [];
  private low: Array<QueuedTask<unknown>> = [];
  private running = false;
  private lastAffinity: string | null = null;
  private sameAffinityStreak = 0;

  getPendingCount(): number {
    return this.high.length + this.low.length + (this.running ? 1 : 0);
  }

  getWaitingCount(): number {
    return this.high.length + this.low.length;
  }

  isRunning(): boolean {
    return this.running;
  }

  enqueue<T>(
    fn: () => Promise<T>,
    priority: QueuePriority = 'high',
    affinity?: string
  ): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const item: QueuedTask<unknown> = {
        priority,
        affinity,
        run: fn as () => Promise<unknown>,
        resolve: resolve as (v: unknown) => void,
        reject,
      };
      if (priority === 'high') {
        this.high.push(item);
      } else {
        this.low.push(item);
      }
      void this.drain();
    });
  }

  private pickNext(
    list: Array<QueuedTask<unknown>>,
    maxStreak: number
  ): QueuedTask<unknown> {
    if (this.lastAffinity && this.sameAffinityStreak < maxStreak) {
      const matchIdx = list.findIndex((item) => item.affinity === this.lastAffinity);
      if (matchIdx >= 0) {
        const picked = list.splice(matchIdx, 1)[0];
        this.sameAffinityStreak += 1;
        return picked;
      }
    }

    const picked = list.shift()!;
    if (picked.affinity && picked.affinity === this.lastAffinity) {
      this.sameAffinityStreak += 1;
    } else {
      this.lastAffinity = picked.affinity ?? null;
      this.sameAffinityStreak = picked.affinity ? 1 : 0;
    }
    return picked;
  }

  private async drain(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      while (this.high.length > 0 || this.low.length > 0) {
        const next =
          this.high.length > 0
            ? this.pickNext(this.high, 6)
            : this.pickNext(this.low, Number.POSITIVE_INFINITY);
        try {
          const out = await next.run();
          next.resolve(out);
        } catch (err) {
          next.reject(err);
        }

        if (
          this.high.length === 0 &&
          this.low.length > 0 &&
          this.lastAffinity !== null &&
          !this.low.some((item) => item.affinity === this.lastAffinity)
        ) {
          await new Promise<void>((resolve) => setImmediate(resolve));
        }
      }
    } finally {
      this.running = false;
    }
  }
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function getEffectiveVisualAdapter(): string {
  return process.env.VISUAL_ADAPTER ?? config.visualAdapter;
}

function getEffectiveFluxUrl(): string {
  return (process.env.FLUX_HTTP_URL ?? config.gpuNodeFluxHttpUrl).replace(/\/$/, '');
}

export async function probeFluxBusy(timeoutMs = 1800): Promise<boolean> {
  if (getEffectiveVisualAdapter() !== 'http') return false;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${getEffectiveFluxUrl()}/health`, { signal: controller.signal });
    if (!res.ok) return false;
    const data = (await res.json()) as { busy?: boolean };
    return Boolean(data.busy);
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

export async function probeOllamaPs(baseUrl: string, timeoutMs = 1800): Promise<string[]> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${baseUrl.replace(/\/$/, '')}/api/ps`, { signal: controller.signal });
    if (!res.ok) return [];
    const data = (await res.json()) as { models?: Array<{ name?: string; model?: string }> };
    if (!Array.isArray(data.models)) return [];
    return data.models
      .map((m) => String(m.name ?? m.model ?? '').trim())
      .filter(Boolean);
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Scarica il modello pesante su GPU node solo se effettivamente in VRAM e se
 * non ci sono altri modelli esterni in esecuzione.
 */
export async function safeUnloadGpuNodeOllama(): Promise<void> {
  if (!config.gpuNodeUnloadOllamaForFlux) return;
  const runningModels = await probeOllamaPs(config.ollamaHeavyUrl);
  if (runningModels.length === 0) return;

  const targetLower = config.ollamaHeavyModel.toLowerCase();
  const hasOurModel = runningModels.some(
    (m) => m.toLowerCase() === targetLower || m.toLowerCase().startsWith(targetLower)
  );
  const hasOtherExternal = runningModels.some(
    (m) => m.toLowerCase() !== targetLower && !m.toLowerCase().startsWith(targetLower)
  );
  if (!hasOurModel || hasOtherExternal) {
    return;
  }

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
    // GPU node Ollama potrebbe essere già spento o in scaricamento
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Chiede al worker FLUX persistente sull'GPU node di liberare subito la VRAM prima
 * di caricare Qwen 27B. Ignora errori o assenza dell'endpoint (es. 404).
 */
export async function safeUnloadGpuNodeFlux(timeoutMs = 3500): Promise<void> {
  if (getEffectiveVisualAdapter() !== 'http') return;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    await fetch(`${getEffectiveFluxUrl()}/unload`, {
      method: 'POST',
      signal: controller.signal,
    });
  } catch {
    // Il worker FLUX potrebbe essere spento, già scarico o senza endpoint /unload
  } finally {
    clearTimeout(timer);
  }
}

async function waitUntilFluxFree(maxWaitMs: number, onBusy: () => void): Promise<void> {
  if (getEffectiveVisualAdapter() !== 'http') return;
  const deadline = Date.now() + maxWaitMs;
  while (Date.now() < deadline) {
    const busy = await probeFluxBusy();
    if (!busy) return;
    onBusy();
    await sleep(2000);
  }
}

export class GpuNodeArbiter extends EventEmitter {
  private status: GpuNodeStatus = 'idle';
  private queue = new PriorityQueue();
  private lastGpuWorkload: 'none' | 'llm' | 'flux' = 'none';
  private lastFluxFinishedAt = 0;

  getStatus(): GpuNodeStatus {
    return this.status;
  }

  getPendingCount(): number {
    return this.queue.getPendingCount();
  }

  private setStatus(next: GpuNodeStatus) {
    if (this.status !== next) {
      this.status = next;
      this.emit('status', next);
    }
  }

  runHeavyLlm<T>(fn: () => Promise<T>, options?: { priority?: QueuePriority }): Promise<T> {
    const priority = options?.priority ?? 'high';
    if (this.queue.isRunning() || this.queue.getWaitingCount() > 0) {
      if (this.status === 'idle') this.setStatus('queued');
    }

    return this.queue.enqueue(
      async () => {
        try {
          await waitUntilFluxFree(priority === 'high' ? 15_000 : 90_000, () => {
            this.setStatus('external_busy');
          });
          if (this.lastGpuWorkload !== 'llm') {
            await safeUnloadGpuNodeFlux();
          }
          const running = await probeOllamaPs(config.ollamaHeavyUrl);
          const targetLower = config.ollamaHeavyModel.toLowerCase();
          const otherActive = running.some(
            (m) => m.toLowerCase() !== targetLower && !m.toLowerCase().startsWith(targetLower)
          );
          if (otherActive) {
            this.setStatus('external_busy');
            await sleep(600);
          }
          this.lastGpuWorkload = 'llm';
          this.setStatus('llm_busy');
          return await fn();
        } finally {
          this.setStatus(this.queue.getWaitingCount() > 0 ? 'queued' : 'idle');
        }
      },
      priority,
      'llm'
    );
  }

  runFluxJob<T>(fn: () => Promise<T>, options?: { priority?: QueuePriority }): Promise<T> {
    const priority = options?.priority ?? 'high';
    if (this.queue.isRunning() || this.queue.getWaitingCount() > 0) {
      if (this.status === 'idle') this.setStatus('queued');
    }

    return this.queue.enqueue(
      async () => {
        try {
          await waitUntilFluxFree(priority === 'high' ? 45_000 : 120_000, () => {
            this.setStatus('external_busy');
          });
          const recentFluxBatch =
            this.lastGpuWorkload === 'flux' && Date.now() - this.lastFluxFinishedAt < 90_000;
          if (getEffectiveVisualAdapter() !== 'mock' && !recentFluxBatch) {
            await safeUnloadGpuNodeOllama();
          }
          this.lastGpuWorkload = 'flux';
          this.setStatus('flux_busy');
          return await fn();
        } finally {
          this.lastFluxFinishedAt = Date.now();
          this.setStatus(this.queue.getWaitingCount() > 0 ? 'queued' : 'idle');
        }
      },
      priority,
      'flux'
    );
  }
}

class LocalArbiter {
  private queue = new PriorityQueue();

  run<T>(fn: () => Promise<T>, priority: QueuePriority = 'high'): Promise<T> {
    return this.queue.enqueue(fn, priority);
  }

  getPendingCount(): number {
    return this.queue.getPendingCount();
  }
}

export const gpuArbiter = new GpuNodeArbiter();
export const localArbiter = new LocalArbiter();
