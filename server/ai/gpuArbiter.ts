import { AsyncLocalStorage } from 'node:async_hooks';
import { EventEmitter } from 'node:events';
import { config } from '../config.js';
import type { GpuNodeStatus } from '../types.js';
import { getAiRuntimeSettings } from './runtimeConfig.js';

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

/** Come sleep, ma si interrompe subito (rifiutando) se il segnale viene annullato. */
function sleepCancellable(ms: number, signal?: AbortSignal): Promise<void> {
  if (!signal) return sleep(ms);
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new GpuWaitCancelledError());
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      reject(new GpuWaitCancelledError());
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

function getEffectiveVisualAdapter(): string {
  return process.env.VISUAL_ADAPTER ?? config.visualAdapter;
}

function getEffectiveFluxUrl(): string {
  return (process.env.FLUX_HTTP_URL ?? config.fluxHttpUrl).replace(/\/$/, '');
}

/**
 * Intestazioni per ogni chiamata al worker immagini (/health, /generate, /unload): con
 * FLUX_WORKER_TOKEN impostato aggiungono `Authorization: Bearer <token>`, altrimenti il worker
 * rifiuta /generate e /unload con 401.
 */
export function fluxWorkerHeaders(extra: Record<string, string> = {}): Record<string, string> {
  const headers: Record<string, string> = { ...extra };
  if (config.fluxWorkerToken) headers.Authorization = `Bearer ${config.fluxWorkerToken}`;
  return headers;
}

/**
 * Esito di una sonda verso un servizio del nodo GPU:
 * - 'idle': risponde e non è occupato;
 * - 'busy': risponde "occupato", oppure è raggiungibile ma non risponde in tempo / risponde 5xx;
 * - 'offline': connessione rifiutata o host irraggiungibile (servizio non attivo);
 * - 'disabled': servizio non configurato (es. VISUAL_ADAPTER diverso da 'http').
 */
export type GpuProbeState = 'idle' | 'busy' | 'offline' | 'disabled';

/** Errori di un servizio raggiungibile che non riesce a rispondere (connessione accettata e poi interrotta). */
const BUSY_ERROR_CODES = new Set([
  'ECONNRESET',
  'EPIPE',
  'UND_ERR_SOCKET',
  'UND_ERR_HEADERS_TIMEOUT',
  'UND_ERR_BODY_TIMEOUT',
]);

/**
 * Timeout e connessioni interrotte = servizio occupato; connessione rifiutata, host
 * sconosciuto o irraggiungibile = servizio non disponibile (offline).
 */
function classifyProbeError(err: unknown): 'busy' | 'offline' {
  if (err instanceof Error && (err.name === 'AbortError' || err.name === 'TimeoutError')) return 'busy';
  const cause = (err as { cause?: { code?: unknown } } | null)?.cause;
  const code = typeof cause?.code === 'string' ? cause.code : '';
  return BUSY_ERROR_CODES.has(code) ? 'busy' : 'offline';
}

/** Sonda GET /health del worker immagini. */
export async function probeFluxState(timeoutMs = 1800, baseUrl?: string): Promise<GpuProbeState> {
  if (baseUrl === undefined && getEffectiveVisualAdapter() !== 'http') return 'disabled';
  const url = (baseUrl ?? getEffectiveFluxUrl()).replace(/\/$/, '');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${url}/health`, { headers: fluxWorkerHeaders(), signal: controller.signal });
    if (res.status >= 500) return 'busy';
    if (!res.ok) return 'idle';
    try {
      const data = (await res.json()) as { busy?: boolean };
      return data?.busy ? 'busy' : 'idle';
    } catch (err) {
      // Corpo non JSON: il worker ha risposto, quindi non è occupato; il timeout durante la lettura sì.
      return err instanceof Error && err.name === 'AbortError' ? 'busy' : 'idle';
    }
  } catch (err) {
    return classifyProbeError(err);
  } finally {
    clearTimeout(timer);
  }
}

/** True se il worker immagini è occupato (anche se non risponde in tempo o risponde 5xx). */
export async function probeFluxBusy(timeoutMs = 1800): Promise<boolean> {
  return (await probeFluxState(timeoutMs)) === 'busy';
}

export interface OllamaProbe {
  state: 'ok' | 'busy' | 'offline';
  models: string[];
}

/** Sonda GET /api/ps di Ollama, distinguendo "occupato/non risponde" da "spento". */
export async function probeOllamaState(baseUrl: string, timeoutMs = 1800): Promise<OllamaProbe> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${baseUrl.replace(/\/$/, '')}/api/ps`, { signal: controller.signal });
    if (res.status >= 500) return { state: 'busy', models: [] };
    if (!res.ok) return { state: 'ok', models: [] };
    const data = (await res.json().catch(() => ({}))) as { models?: Array<{ name?: string; model?: string }> };
    const models = Array.isArray(data.models)
      ? data.models.map((m) => String(m.name ?? m.model ?? '').trim()).filter(Boolean)
      : [];
    return { state: 'ok', models };
  } catch (err) {
    return { state: classifyProbeError(err), models: [] };
  } finally {
    clearTimeout(timer);
  }
}

export async function probeOllamaPs(baseUrl: string, timeoutMs = 1800): Promise<string[]> {
  const probe = await probeOllamaState(baseUrl, timeoutMs);
  return probe.models;
}

/** Nome Ollama normalizzato: minuscolo, senza spazi, con `:latest` se manca il tag. */
function normalizeOllamaModel(name: string): string {
  const n = name.trim().toLowerCase();
  if (!n) return n;
  // Il tag è dopo l'ultimo ':' dell'ultimo segmento (es. `hf.co/org/repo:UD-Q4_K_M`).
  const lastSegment = n.slice(n.lastIndexOf('/') + 1);
  return lastSegment.includes(':') ? n : `${n}:latest`;
}

/**
 * Stesso modello Ollama? Confronto esatto dopo la normalizzazione: `foo` == `foo:latest`,
 * ma `foo:27b` != `foo:27b-x` (un modello di un altro programma non conta come nostro).
 */
export function sameOllamaModel(a: string, b: string): boolean {
  const na = normalizeOllamaModel(a);
  return na !== '' && na === normalizeOllamaModel(b);
}

/** True se il modello caricato non è il modello pesante di questo server. */
export function isForeignModel(name: string, heavyModel: string): boolean {
  return !sameOllamaModel(name, heavyModel);
}

/**
 * Scarica il modello pesante sul nodo GPU solo se effettivamente in VRAM e se
 * non ci sono altri modelli esterni in esecuzione. `knownModels` evita una seconda
 * sonda quando l'elenco è appena stato letto.
 */
export async function safeUnloadHeavyOllama(knownModels?: string[]): Promise<void> {
  if (!config.fluxUnloadOllama) return;
  const runningModels = knownModels ?? (await probeOllamaPs(config.ollamaHeavyUrl));
  if (runningModels.length === 0) return;

  const hasOurModel = runningModels.some((m) => !isForeignModel(m, config.ollamaHeavyModel));
  const hasOtherExternal = runningModels.some((m) => isForeignModel(m, config.ollamaHeavyModel));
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
    // L'Ollama del nodo GPU potrebbe essere già spento o in scaricamento
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Chiede al worker FLUX persistente sul nodo GPU di liberare subito la VRAM prima
 * di caricare Qwen 27B. Ignora errori o assenza dell'endpoint (es. 404).
 * Il GpuNodeArbiter la chiama solo dopo aver verificato che il worker non è occupato da altri.
 */
export async function safeUnloadFlux(timeoutMs = 3500): Promise<void> {
  if (getEffectiveVisualAdapter() !== 'http') return;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    await fetch(`${getEffectiveFluxUrl()}/unload`, {
      method: 'POST',
      headers: fluxWorkerHeaders(),
      signal: controller.signal,
    });
  } catch {
    // Il worker FLUX potrebbe essere spento, già scarico o senza endpoint /unload
  } finally {
    clearTimeout(timer);
  }
}

// --- Nodo GPU condiviso con altri programmi ---

/** Il batch (Prep Studio) ha superato GPU_BATCH_MAX_WAIT_MIN in attesa del nodo GPU. */
export class GpuWaitTimeoutError extends Error {
  readonly minutes: number;
  constructor(minutes: number) {
    super(`GPU node busy with another program for more than ${minutes} min`);
    this.name = 'GpuWaitTimeoutError';
    this.minutes = minutes;
  }
}

/** Il DM ha annullato il batch mentre aspettava il nodo GPU. */
export class GpuWaitCancelledError extends Error {
  constructor() {
    super('GPU batch cancelled');
    this.name = 'GpuWaitCancelledError';
  }
}

export function isGpuWaitError(err: unknown): err is GpuWaitTimeoutError | GpuWaitCancelledError {
  return err instanceof GpuWaitTimeoutError || err instanceof GpuWaitCancelledError;
}

export type GpuExternalReason = 'flux' | 'ollama';

export interface GpuWaitInfo {
  /** true mentre il lavoro aspetta il nodo GPU; false quando riparte. */
  waiting: boolean;
  elapsedMs: number;
  reason: GpuExternalReason | null;
}

/** Contesto di un batch a bassa priorità: annullamento e notifica dell'attesa. */
export interface GpuBatchContext {
  signal?: AbortSignal;
  onWait?: (info: GpuWaitInfo) => void;
}

const batchContextStore = new AsyncLocalStorage<GpuBatchContext>();

/** Esegue `fn` con un contesto di batch: i lavori a bassa priorità avviati dentro `fn` lo usano. */
export function runWithGpuBatchContext<T>(ctx: GpuBatchContext, fn: () => Promise<T>): Promise<T> {
  return batchContextStore.run(ctx, fn);
}

/**
 * Ripiego in gioco dal vivo quando il nodo GPU è occupato da un altro programma:
 * chatJson('heavy') usa il modello veloce locale e generateSceneImage il segnaposto.
 */
export interface GpuFallbackContext {
  kind: 'llm' | 'flux';
  reason: GpuExternalReason;
}

const fallbackStore = new AsyncLocalStorage<GpuFallbackContext>();

export function getGpuFallback(): GpuFallbackContext | null {
  return fallbackStore.getStore() ?? null;
}

export interface GpuStatusInfo {
  status: GpuNodeStatus;
  /** 'local' se un lavoro dal vivo è appena passato al modello locale / segnaposto. */
  fallback: 'local' | null;
  /** Lavori batch in attesa che il nodo GPU si liberi. */
  waitingJobs: number;
  /** Da quanto (ms) il lavoro in attesa più vecchio aspetta il nodo GPU. */
  waitingMs: number | null;
}

export interface GpuArbiterDeps {
  probeFlux: () => Promise<GpuProbeState>;
  probeHeavyOllama: () => Promise<OllamaProbe>;
  heavyModel: () => string;
  unloadFlux: () => Promise<void>;
  unloadHeavyOllama: (knownModels?: string[]) => Promise<void>;
  /** Il modello pesante gira sull'Ollama del nodo GPU (provider LLM locale). */
  llmOnGpuNode: () => boolean;
  /** Le immagini passano dal worker del nodo GPU (provider immagini locale, adapter non mock). */
  fluxOnGpuNode: () => boolean;
  /** Attesa massima di un batch (ms); 0 = nessun limite. */
  maxBatchWaitMs: () => number;
  now: () => number;
  sleep: (ms: number, signal?: AbortSignal) => Promise<void>;
}

function readMaxBatchWaitMs(): number {
  const minutes = Number(process.env.GPU_BATCH_MAX_WAIT_MIN ?? 0);
  return Number.isFinite(minutes) && minutes > 0 ? minutes * 60_000 : 0;
}

function defaultDeps(): GpuArbiterDeps {
  return {
    probeFlux: () => probeFluxState(),
    probeHeavyOllama: () => probeOllamaState(config.ollamaHeavyUrl),
    heavyModel: () => config.ollamaHeavyModel,
    unloadFlux: () => safeUnloadFlux(),
    unloadHeavyOllama: (known) => safeUnloadHeavyOllama(known),
    llmOnGpuNode: () => getAiRuntimeSettings().llmProvider === 'local',
    fluxOnGpuNode: () => getAiRuntimeSettings().imageProvider === 'local' && getEffectiveVisualAdapter() !== 'mock',
    maxBatchWaitMs: readMaxBatchWaitMs,
    now: () => Date.now(),
    sleep: sleepCancellable,
  };
}

const BATCH_POLL_START_MS = 3000;
const BATCH_POLL_MAX_MS = 15_000;
/** Per quanto il badge "occupato da un altro programma: modello locale" resta visibile dopo un ripiego. */
const FALLBACK_STATUS_MS = 60_000;

const RETRY = Symbol('gpu-retry');
const FALLBACK = Symbol('gpu-fallback');

interface ExternalCheck {
  busy: boolean;
  reason: GpuExternalReason | null;
  /** Modelli in VRAM sull'Ollama pesante (null se non noti). */
  ollamaModels: string[] | null;
}

export class GpuNodeArbiter extends EventEmitter {
  private status: GpuNodeStatus = 'idle';
  private queue = new PriorityQueue();
  private lastGpuWorkload: 'none' | 'llm' | 'flux' = 'none';
  private lastFluxFinishedAt = 0;
  private deps: GpuArbiterDeps;
  private ownFluxJobs = 0;
  private waiters = new Map<symbol, number>();
  private fallbackActive = false;
  private fallbackTimer: ReturnType<typeof setTimeout> | null = null;
  private lastPublished = '';

  constructor(deps: Partial<GpuArbiterDeps> = {}) {
    super();
    this.deps = { ...defaultDeps(), ...deps };
  }

  getStatus(): GpuNodeStatus {
    return this.status;
  }

  getStatusInfo(): GpuStatusInfo {
    let oldest: number | null = null;
    for (const since of this.waiters.values()) {
      oldest = oldest === null ? since : Math.min(oldest, since);
    }
    return {
      status: this.status,
      fallback: this.fallbackActive ? 'local' : null,
      waitingJobs: this.waiters.size,
      waitingMs: oldest === null ? null : Math.max(0, this.deps.now() - oldest),
    };
  }

  getPendingCount(): number {
    return this.queue.getPendingCount() + this.waiters.size;
  }

  /** True mentre questo server sta generando un'immagine sul worker del nodo GPU. */
  isRunningOwnFluxJob(): boolean {
    return this.ownFluxJobs > 0;
  }

  private publish(force = false) {
    const info = this.getStatusInfo();
    const key = `${info.status}|${info.fallback}|${info.waitingJobs}`;
    if (force || key !== this.lastPublished) {
      this.lastPublished = key;
      this.emit('status', info.status, info);
    }
  }

  private setStatus(next: GpuNodeStatus) {
    this.status = next;
    this.publish();
  }

  private restingStatus(): GpuNodeStatus {
    if (this.queue.getWaitingCount() > 0) return 'queued';
    if (this.waiters.size > 0 || this.fallbackActive) return 'external_busy';
    return 'idle';
  }

  private markFallback() {
    this.fallbackActive = true;
    if (this.fallbackTimer) clearTimeout(this.fallbackTimer);
    this.fallbackTimer = setTimeout(() => {
      this.fallbackTimer = null;
      this.fallbackActive = false;
      if (this.status === 'external_busy') this.setStatus(this.restingStatus());
      else this.publish();
    }, FALLBACK_STATUS_MS);
    this.fallbackTimer.unref?.();
    this.setStatus('external_busy');
  }

  private clearFallback() {
    if (this.fallbackTimer) clearTimeout(this.fallbackTimer);
    this.fallbackTimer = null;
    this.fallbackActive = false;
  }

  /** Il nodo GPU è occupato da un altro programma? (worker immagini o Ollama pesante) */
  private async checkExternal(): Promise<ExternalCheck> {
    const [flux, ollama] = await Promise.all([this.deps.probeFlux(), this.deps.probeHeavyOllama()]);
    const heavyModel = this.deps.heavyModel();
    if (flux === 'busy' && this.ownFluxJobs === 0) {
      return { busy: true, reason: 'flux', ollamaModels: null };
    }
    if (ollama.state === 'busy' || ollama.models.some((m) => isForeignModel(m, heavyModel))) {
      return { busy: true, reason: 'ollama', ollamaModels: null };
    }
    return { busy: false, reason: null, ollamaModels: ollama.state === 'ok' ? ollama.models : [] };
  }

  /** Esegue il lavoro sul nodo GPU, già verificato libero da altri programmi. */
  private async runOnGpu<T>(kind: 'llm' | 'flux', fn: () => Promise<T>, check: ExternalCheck): Promise<T> {
    this.clearFallback();
    if (kind === 'llm') {
      try {
        if (this.lastGpuWorkload !== 'llm') {
          await this.deps.unloadFlux();
        }
        this.lastGpuWorkload = 'llm';
        this.setStatus('llm_busy');
        return await fn();
      } finally {
        this.setStatus(this.restingStatus());
      }
    }
    this.ownFluxJobs += 1;
    try {
      const recentFluxBatch =
        this.lastGpuWorkload === 'flux' && this.deps.now() - this.lastFluxFinishedAt < 90_000;
      if (!recentFluxBatch) {
        await this.deps.unloadHeavyOllama(check.ollamaModels ?? undefined);
      }
      this.lastGpuWorkload = 'flux';
      this.setStatus('flux_busy');
      return await fn();
    } finally {
      this.ownFluxJobs -= 1;
      this.lastFluxFinishedAt = this.deps.now();
      this.setStatus(this.restingStatus());
    }
  }

  /** Lavoro che non tocca il nodo GPU (provider cloud o mock): solo coda e stato. */
  private async runOffNode<T>(kind: 'llm' | 'flux', fn: () => Promise<T>): Promise<T> {
    try {
      this.setStatus(kind === 'llm' ? 'llm_busy' : 'flux_busy');
      return await fn();
    } finally {
      if (kind === 'flux') this.lastFluxFinishedAt = this.deps.now();
      this.setStatus(this.restingStatus());
    }
  }

  private schedule<T>(kind: 'llm' | 'flux', fn: () => Promise<T>, priority: QueuePriority): Promise<T> {
    if (this.queue.isRunning() || this.queue.getWaitingCount() > 0) {
      if (this.status === 'idle' || this.status === 'external_busy') this.setStatus('queued');
    }

    const onNode = kind === 'llm' ? this.deps.llmOnGpuNode() : this.deps.fluxOnGpuNode();
    if (!onNode) {
      return this.queue.enqueue(() => this.runOffNode(kind, fn), priority, kind);
    }
    return priority === 'high' ? this.runLive(kind, fn) : this.runBatch(kind, fn);
  }

  /**
   * Gioco dal vivo: se il nodo GPU è occupato da un altro programma non si aspetta e non si
   * scarica nulla; il lavoro ripiega subito sul modello locale / segnaposto.
   */
  private async runLive<T>(kind: 'llm' | 'flux', fn: () => Promise<T>): Promise<T> {
    let reason: GpuExternalReason = 'flux';
    const out = await this.queue.enqueue<T | typeof FALLBACK>(
      async () => {
        const check = await this.checkExternal();
        if (check.busy) {
          reason = check.reason ?? 'flux';
          return FALLBACK;
        }
        return this.runOnGpu(kind, fn, check);
      },
      'high',
      kind
    );
    if (out !== FALLBACK) return out as T;
    this.markFallback();
    return fallbackStore.run({ kind, reason }, fn);
  }

  /**
   * Batch (Prep Studio): resta in attesa finché il nodo GPU non si libera, con sonde a
   * intervalli crescenti (3 s → 15 s). Non procede mai mentre è occupato da altri.
   */
  private async runBatch<T>(kind: 'llm' | 'flux', fn: () => Promise<T>): Promise<T> {
    const ctx = batchContextStore.getStore();
    const signal = ctx?.signal;
    const startedAt = this.deps.now();
    const waitKey = Symbol('gpu-wait');
    let delay = BATCH_POLL_START_MS;
    let reason: GpuExternalReason | null = null;
    let waited = false;

    const notify = (waiting: boolean) => {
      try {
        ctx?.onWait?.({ waiting, elapsedMs: this.deps.now() - startedAt, reason });
      } catch {
        // la notifica non deve interrompere il lavoro
      }
    };

    try {
      for (;;) {
        if (signal?.aborted) throw new GpuWaitCancelledError();
        const out = await this.queue.enqueue<T | typeof RETRY>(
          async () => {
            if (signal?.aborted) throw new GpuWaitCancelledError();
            const check = await this.checkExternal();
            if (check.busy) {
              reason = check.reason;
              return RETRY;
            }
            if (waited) {
              this.waiters.delete(waitKey);
              notify(false);
            }
            return this.runOnGpu(kind, fn, check);
          },
          'low',
          kind
        );
        if (out !== RETRY) return out as T;

        // Occupato da un altro programma: attesa fuori dalla coda (i lavori dal vivo passano avanti).
        waited = true;
        this.waiters.set(waitKey, startedAt);
        this.setStatus(this.restingStatus());
        for (;;) {
          const elapsed = this.deps.now() - startedAt;
          notify(true);
          this.publish(true);
          const maxWait = this.deps.maxBatchWaitMs();
          if (maxWait > 0 && elapsed >= maxWait) {
            throw new GpuWaitTimeoutError(maxWait / 60_000);
          }
          await this.deps.sleep(maxWait > 0 ? Math.min(delay, Math.max(1, maxWait - elapsed)) : delay, signal);
          delay = Math.min(BATCH_POLL_MAX_MS, Math.round(delay * 1.5));
          if (signal?.aborted) throw new GpuWaitCancelledError();
          const check = await this.checkExternal();
          if (!check.busy) break;
          reason = check.reason;
        }
      }
    } finally {
      if (this.waiters.delete(waitKey)) {
        this.setStatus(this.restingStatus());
      }
    }
  }

  runHeavyLlm<T>(fn: () => Promise<T>, options?: { priority?: QueuePriority }): Promise<T> {
    return this.schedule('llm', fn, options?.priority ?? 'high');
  }

  runFluxJob<T>(fn: () => Promise<T>, options?: { priority?: QueuePriority }): Promise<T> {
    return this.schedule('flux', fn, options?.priority ?? 'high');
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
