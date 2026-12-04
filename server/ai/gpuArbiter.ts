import { AsyncLocalStorage } from 'node:async_hooks';
import { EventEmitter } from 'node:events';
import { config, type HeavyLlmProvider } from '../config.js';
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

/** Un modello in VRAM secondo /api/ps (`digest` e `expiresAt` vuoti/null se mancanti). */
export interface OllamaPsEntry {
  name: string;
  digest: string;
  expiresAt: string | null;
}

export interface OllamaProbe {
  state: 'ok' | 'busy' | 'offline';
  models: string[];
  entries: OllamaPsEntry[];
}

/** Sonda GET /api/ps di Ollama, distinguendo "occupato/non risponde" da "spento". */
export async function probeOllamaState(baseUrl: string, timeoutMs = 1800): Promise<OllamaProbe> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${baseUrl.replace(/\/$/, '')}/api/ps`, { signal: controller.signal });
    if (res.status >= 500) return { state: 'busy', models: [], entries: [] };
    if (!res.ok) return { state: 'ok', models: [], entries: [] };
    const data = (await res.json().catch(() => ({}))) as {
      models?: Array<{ name?: string; model?: string; digest?: unknown; expires_at?: unknown }>;
    };
    const entries: OllamaPsEntry[] = Array.isArray(data.models)
      ? data.models
          .map((m) => ({
            name: String(m?.name ?? m?.model ?? '').trim(),
            digest: typeof m?.digest === 'string' ? m.digest : '',
            expiresAt: typeof m?.expires_at === 'string' ? m.expires_at : null,
          }))
          .filter((e) => e.name)
      : [];
    return { state: 'ok', models: entries.map((e) => e.name), entries };
  } catch (err) {
    return { state: classifyProbeError(err), models: [], entries: [] };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Server LLM pesante OpenAI-compatibile (HEAVY_LLM_PROVIDER=openai, es. llama-server con un solo slot):
 * - 'idle': /health ok e nessuno slot in elaborazione;
 * - 'busy': uno slot è in elaborazione (lo usa un altro programma) o la sonda non risponde in tempo;
 * - 'unavailable': /health non ok (in caricamento) o server irraggiungibile (anche connessione rifiutata:
 *   durante un turno immagini il server viene fermato apposta).
 */
export interface HeavyServerProbe {
  state: 'idle' | 'busy' | 'unavailable';
  cause: 'ok' | 'slot-busy' | 'unresponsive' | 'health-not-ok' | 'unreachable';
}

export async function probeHeavyServerState(
  opts: { healthUrl: string; slotsUrl: string; apiKey?: string },
  timeoutMs = 1800
): Promise<HeavyServerProbe> {
  const headers: Record<string, string> = opts.apiKey ? { Authorization: `Bearer ${opts.apiKey}` } : {};
  const get = async (url: string): Promise<{ res: Response; body: unknown } | { error: 'busy' | 'offline' }> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, { headers, redirect: 'error', signal: controller.signal });
      const body = await res.json().catch(() => null);
      return { res, body };
    } catch (err) {
      return { error: classifyProbeError(err) };
    } finally {
      clearTimeout(timer);
    }
  };

  const health = await get(opts.healthUrl);
  if ('error' in health) {
    return health.error === 'busy' ? { state: 'busy', cause: 'unresponsive' } : { state: 'unavailable', cause: 'unreachable' };
  }
  const status = (health.body as { status?: unknown } | null)?.status;
  if (!health.res.ok || (typeof status === 'string' && status.toLowerCase() !== 'ok')) {
    return { state: 'unavailable', cause: 'health-not-ok' };
  }
  if (!opts.slotsUrl) return { state: 'idle', cause: 'ok' };

  const slots = await get(opts.slotsUrl);
  if ('error' in slots) {
    return slots.error === 'busy' ? { state: 'busy', cause: 'unresponsive' } : { state: 'unavailable', cause: 'unreachable' };
  }
  // /slots non disponibile (es. disattivato sul server): non si può sapere se è occupato, si procede.
  if (!slots.res.ok || !Array.isArray(slots.body)) return { state: 'idle', cause: 'ok' };
  const processing = slots.body.some((s) => (s as { is_processing?: unknown } | null)?.is_processing === true);
  return processing ? { state: 'busy', cause: 'slot-busy' } : { state: 'idle', cause: 'ok' };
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

/** Digest Ollama confrontabile: minuscolo, senza prefisso `sha256:`. */
function normalizeDigest(digest: string | null | undefined): string {
  return String(digest ?? '').trim().toLowerCase().replace(/^sha256:/, '');
}

export interface HeavyModelIdentity {
  model: string;
  /** OLLAMA_HEAVY_MODEL_ALIASES: altri nomi esatti dello stesso modello. */
  aliases: string[];
  /** Digest di OLLAMA_HEAVY_MODEL secondo /api/tags (null se non noto). */
  digest: string | null;
}

/**
 * Il modello caricato è il nostro modello pesante (stesso nome, un alias configurato o lo stesso digest)?
 * Vale solo per il controllo "occupato da un altro programma": lo scaricamento segue decideHeavyUnload.
 */
export function isOurHeavyModel(entry: Pick<OllamaPsEntry, 'name' | 'digest'>, id: HeavyModelIdentity): boolean {
  if (sameOllamaModel(entry.name, id.model)) return true;
  if (id.aliases.some((alias) => sameOllamaModel(entry.name, alias))) return true;
  const ours = normalizeDigest(id.digest);
  return ours !== '' && normalizeDigest(entry.digest) === ours;
}

/** Margine (ms) tra la scadenza attesa della nostra sessione e `expires_at` di /api/ps (rete, orologi). */
export const HEAVY_EXPIRY_TOLERANCE_MS = 10_000;

export type HeavyUnloadDecision =
  | { unload: true; reason: 'last-used-by-us' }
  | { unload: false; reason: 'never-used-by-us' | 'no-expiry' | 'used-by-another-program' };

/**
 * Si può scaricare il modello pesante prima di FLUX? Solo se l'istanza in VRAM è stata usata per ultima
 * da Living Table: `expires_at` deve coincidere (± tolleranza) con la fine della nostra ultima richiesta
 * più il nostro keep_alive, e la nostra sessione non deve essere già scaduta. Altrimenti un altro
 * programma l'ha usata dopo di noi (o non lo possiamo dimostrare) e non la si tocca.
 */
export function decideHeavyUnload(input: {
  entry: Pick<OllamaPsEntry, 'expiresAt'>;
  /** Ora (ms, orologio di sistema) in cui è finita la nostra ultima richiesta a questo modello; null = mai. */
  lastFinishedAt: number | null;
  keepAliveMs: number;
  now: number;
  toleranceMs?: number;
}): HeavyUnloadDecision {
  const tolerance = input.toleranceMs ?? HEAVY_EXPIRY_TOLERANCE_MS;
  if (input.lastFinishedAt === null) return { unload: false, reason: 'never-used-by-us' };
  const expiresAt = parseOllamaTime(input.entry.expiresAt);
  if (expiresAt === null) return { unload: false, reason: 'no-expiry' };
  const ourExpiry = input.lastFinishedAt + input.keepAliveMs;
  if (Math.abs(expiresAt - ourExpiry) > tolerance || input.now > ourExpiry + tolerance) {
    return { unload: false, reason: 'used-by-another-program' };
  }
  return { unload: true, reason: 'last-used-by-us' };
}

/** Data RFC 3339 di Ollama (anche con frazioni di secondo oltre i millisecondi) in ms; null se non valida. */
function parseOllamaTime(raw: string | null): number | null {
  if (!raw) return null;
  // Date.parse non accetta sempre più di 3 cifre decimali: si tronca ai millisecondi.
  const ms = Date.parse(raw.trim().replace(/(\.\d{3})\d+/, '$1'));
  return Number.isFinite(ms) ? ms : null;
}

// --- Ultimo uso del modello pesante da parte di questo processo ---

/** Nome richiesto -> ora (orologio di sistema) in cui è finita la nostra ultima richiesta a quel modello. */
const heavyLastUse = new Map<string, { model: string; at: number }>();

/** Da chiamare alla fine di ogni richiesta al modello pesante (anche se fallita: Ollama può averla eseguita). */
export function noteHeavyOllamaUse(model: string, at = Date.now()): void {
  heavyLastUse.set(model.trim().toLowerCase(), { model, at });
}

/** Fine della nostra ultima richiesta al modello caricato con questo nome; null = mai da quando il processo è partito. */
export function getHeavyOllamaLastUse(name: string): number | null {
  for (const rec of heavyLastUse.values()) {
    if (sameOllamaModel(rec.model, name)) return rec.at;
  }
  return null;
}

/** Dimentica l'ultimo uso (dopo uno scaricamento, o senza argomenti per tutti i modelli). */
export function clearHeavyOllamaUse(model?: string): void {
  if (model === undefined) {
    heavyLastUse.clear();
    return;
  }
  for (const [key, rec] of heavyLastUse) {
    if (sameOllamaModel(rec.model, model)) heavyLastUse.delete(key);
  }
}

/** Decisione di scaricamento per una voce di /api/ps con la configurazione corrente e l'orologio di sistema. */
export function decideHeavyUnloadNow(entry: OllamaPsEntry): HeavyUnloadDecision {
  return decideHeavyUnload({
    entry,
    lastFinishedAt: getHeavyOllamaLastUse(entry.name),
    keepAliveMs: config.ollamaHeavyKeepAlive.ms,
    now: Date.now(),
  });
}

// --- Log della decisione sul modello pesante prima di FLUX ---

/** Codice del motivo nel log `[gpu] heavy-model` (solo per gli operatori; non cambia la decisione). */
export type HeavyUnloadLogReason =
  | 'last-use-ours'
  | 'used-by-other-after-us'
  | 'never-used-by-us'
  | 'expires-at-missing'
  | 'alias-instance'
  | 'unload-disabled'
  | 'not-loaded';

const HEAVY_LOG_REASON: Record<HeavyUnloadDecision['reason'], HeavyUnloadLogReason> = {
  'last-used-by-us': 'last-use-ours',
  'used-by-another-program': 'used-by-other-after-us',
  'never-used-by-us': 'never-used-by-us',
  'no-expiry': 'expires-at-missing',
};

export interface HeavyUnloadLogRecord {
  decision: 'unload' | 'keep';
  reason: HeavyUnloadLogReason;
  /** Istanza in VRAM considerata (null = nessuna). */
  entry: OllamaPsEntry | null;
}

/** Motivo per il log: un alias o un digest uguale con un altro nome non è mai stato chiesto da noi con quel nome. */
export function heavyUnloadLogRecord(
  entry: OllamaPsEntry,
  decision: HeavyUnloadDecision,
  heavyModel: string
): HeavyUnloadLogRecord {
  const reason: HeavyUnloadLogReason =
    decision.reason === 'never-used-by-us' && !sameOllamaModel(entry.name, heavyModel)
      ? 'alias-instance'
      : HEAVY_LOG_REASON[decision.reason];
  return { decision: decision.unload ? 'unload' : 'keep', reason, entry };
}

function isoOrDash(ms: number | null): string {
  return ms === null ? '-' : new Date(ms).toISOString();
}

/**
 * Una riga per ogni decisione sul modello pesante prima di FLUX: decisione, motivo, modello e tempi
 * (fine della nostra ultima richiesta, nostro keep_alive, `expires_at` di Ollama e lo scarto in secondi).
 */
export function logHeavyUnloadDecision(rec: HeavyUnloadLogRecord, heavyModel: string): void {
  const name = rec.entry?.name ?? heavyModel;
  const lastFinish = rec.entry ? getHeavyOllamaLastUse(rec.entry.name) : null;
  const keepAliveMs = config.ollamaHeavyKeepAlive.ms;
  const expiresAt = rec.entry ? parseOllamaTime(rec.entry.expiresAt) : null;
  const delta =
    lastFinish !== null && expiresAt !== null
      ? `${((expiresAt - (lastFinish + keepAliveMs)) / 1000).toFixed(1)}s`
      : '-';
  console.info(
    `[gpu] heavy-model decision=${rec.decision} reason=${rec.reason} model=${name}` +
      ` last_finish=${isoOrDash(lastFinish)} keep_alive=${Math.round(keepAliveMs / 1000)}s` +
      ` expires_at=${isoOrDash(expiresAt)} delta=${delta}`
  );
}

// --- Digest del modello pesante (da /api/tags, in cache per 10 minuti) ---

const DIGEST_CACHE_MS = 10 * 60_000;
const digestCache = new Map<string, { digest: string | null; at: number }>();

export function clearHeavyDigestCache(): void {
  digestCache.clear();
}

/** Digest di `model` secondo GET /api/tags; null se il modello non c'è o Ollama non risponde (errori non in cache). */
export async function getOllamaModelDigest(baseUrl: string, model: string, timeoutMs = 1800): Promise<string | null> {
  const key = `${baseUrl} ${model}`;
  const cached = digestCache.get(key);
  if (cached && Date.now() - cached.at < DIGEST_CACHE_MS) return cached.digest;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${baseUrl.replace(/\/$/, '')}/api/tags`, { signal: controller.signal });
    if (!res.ok) return null;
    const data = (await res.json()) as { models?: Array<{ name?: unknown; model?: unknown; digest?: unknown }> };
    const found = (Array.isArray(data.models) ? data.models : []).find((m) =>
      sameOllamaModel(String(m?.name ?? m?.model ?? ''), model)
    );
    const digest = typeof found?.digest === 'string' && normalizeDigest(found.digest) ? found.digest : null;
    digestCache.set(key, { digest, at: Date.now() });
    return digest;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Divide i modelli caricati in nostri (nome, alias o digest del modello pesante) e di altri programmi.
 * Il digest si chiede a /api/tags solo se un nome non basta a riconoscerlo.
 */
export async function splitHeavyOllamaEntries(
  entries: OllamaPsEntry[],
  model: string,
  aliases: string[],
  heavyDigest: () => Promise<string | null>
): Promise<{ ours: OllamaPsEntry[]; foreign: OllamaPsEntry[] }> {
  const byName: HeavyModelIdentity = { model, aliases, digest: null };
  const needsDigest = entries.some((e) => !isOurHeavyModel(e, byName) && normalizeDigest(e.digest) !== '');
  const id: HeavyModelIdentity = needsDigest ? { ...byName, digest: await heavyDigest() } : byName;
  const ours: OllamaPsEntry[] = [];
  const foreign: OllamaPsEntry[] = [];
  for (const e of entries) (isOurHeavyModel(e, id) ? ours : foreign).push(e);
  return { ours, foreign };
}

function defaultHeavyDigest(): Promise<string | null> {
  return getOllamaModelDigest(config.ollamaHeavyUrl, config.ollamaHeavyModel);
}

/**
 * Prima di FLUX scarica il modello pesante, solo se FLUX_UNLOAD_OLLAMA è attivo, non c'è in VRAM il
 * modello di un altro programma e ogni istanza nostra è stata usata per ultima da Living Table
 * (decideHeavyUnload). Un modello condiviso usato da un altro programma dopo di noi non si tocca.
 * `knownEntries` evita una seconda sonda quando /api/ps è appena stato letto.
 */
export async function safeUnloadHeavyOllama(knownEntries?: OllamaPsEntry[]): Promise<void> {
  if (!config.fluxUnloadOllama) return;
  const entries = knownEntries ?? (await probeOllamaState(config.ollamaHeavyUrl)).entries;
  if (entries.length === 0) return;

  const { ours, foreign } = await splitHeavyOllamaEntries(
    entries,
    config.ollamaHeavyModel,
    config.ollamaHeavyModelAliases,
    defaultHeavyDigest
  );
  if (ours.length === 0 || foreign.length > 0) return;
  if (!ours.every((e) => decideHeavyUnloadNow(e).unload)) return;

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
    clearHeavyOllamaUse(config.ollamaHeavyModel);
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

/** 'llm-server': il server LLM pesante OpenAI-compatibile è occupato o non disponibile (es. turno immagini). */
export type GpuExternalReason = 'flux' | 'ollama' | 'llm-server';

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

/** Contesto del lavoro in corso sul nodo GPU: priorità e segnalazione "occupato da un altro programma". */
export interface GpuJobContext {
  priority: QueuePriority;
  /** Solo dal vivo: il lavoro ha ripiegato (segnaposto) perché il nodo GPU era occupato. */
  markExternalBusy: () => void;
}

const jobContextStore = new AsyncLocalStorage<GpuJobContext>();

export function getGpuJobContext(): GpuJobContext | null {
  return jobContextStore.getStore() ?? null;
}

function readFluxTurnLiveWaitMs(): number {
  const seconds = Number((process.env.FLUX_TURN_LIVE_WAIT_S ?? '').trim() || 240);
  return Number.isFinite(seconds) && seconds >= 0 ? seconds * 1000 : 240_000;
}

/** Retry-After (secondi interi o data HTTP) in ms; null se assente o illeggibile. */
export function parseRetryAfterMs(raw: string | null, now = Date.now()): number | null {
  const value = (raw ?? '').trim();
  if (!value) return null;
  if (/^\d+$/.test(value)) return Number(value) * 1000;
  const at = Date.parse(value);
  return Number.isFinite(at) ? Math.max(0, at - now) : null;
}

/** Attesa più lunga onorata per un solo Retry-After del worker immagini (difesa da valori assurdi). */
const MAX_TURN_RETRY_AFTER_MS = 15 * 60_000;
/** Durante un'attesa lunga di un batch, ogni quanto si aggiorna lo stato "in attesa" (senza richieste al worker). */
const TURN_WAIT_NOTIFY_MS = 30_000;

/**
 * Motivo dell'attesa dichiarato dal worker immagini nell'intestazione X-Turn-Wait:
 * 'cooldown' = il server LLM ha la GPU per il tempo minimo garantito dopo un turno (FLUX_TURN_MIN_LLM_S),
 * 'preparing' / 'restoring' = turno in preparazione o server LLM in riavvio; null se assente o sconosciuto.
 */
export type ImageTurnWaitReason = 'cooldown' | 'preparing' | 'restoring';

export function parseTurnWaitReason(raw: string | null): ImageTurnWaitReason | null {
  const value = (raw ?? '').trim().toLowerCase();
  return value === 'cooldown' || value === 'preparing' || value === 'restoring' ? value : null;
}

/**
 * Il worker immagini ha risposto 503 con Retry-After mentre prepara un turno (ferma il server LLM) o
 * mentre il server LLM ha il suo tempo minimo dopo un turno (X-Turn-Wait: cooldown, anche minuti).
 * Dal vivo si aspetta al massimo FLUX_TURN_LIVE_WAIT_S (240 s) dalla prima risposta, poi segnaposto
 * ('give-up'); se il Retry-After supera già il tempo che resta, segnaposto subito. Un batch aspetta
 * tutto il Retry-After (al massimo 15 minuti per volta, senza richieste al worker nel frattempo, con lo
 * stato "in attesa" aggiornato ogni 30 s) con le regole di attesa di sempre (annullamento e
 * GPU_BATCH_MAX_WAIT_MIN, che lanciano GpuWaitCancelledError / GpuWaitTimeoutError). Ritorna 'retry'
 * dopo aver aspettato.
 */
export async function waitForImageTurn(
  retryAfterMs: number,
  turn: { firstSeenAt: number; logged?: boolean; loggedCooldown?: boolean },
  waitReason: ImageTurnWaitReason | null = null
): Promise<'retry' | 'give-up'> {
  const job = getGpuJobContext();
  const elapsed = Date.now() - turn.firstSeenAt;
  const delay = Math.min(Math.max(retryAfterMs, 250), MAX_TURN_RETRY_AFTER_MS);
  const cooldown = waitReason === 'cooldown';
  const logWait = () => {
    if (cooldown) {
      if (turn.loggedCooldown) return;
      turn.loggedCooldown = true;
      console.info(`[gpu] image-job wait reason=llm-turn-cooldown retry_after=${Math.round(delay / 1000)}s`);
      return;
    }
    if (turn.logged) return;
    turn.logged = true;
    console.info(`[gpu] image-job wait: image worker is preparing a turn retry_after=${Math.round(delay / 1000)}s`);
  };
  if (job?.priority === 'low') {
    const ctx = batchContextStore.getStore();
    const maxWait = readMaxBatchWaitMs();
    if (ctx?.signal?.aborted) throw new GpuWaitCancelledError();
    if (maxWait > 0 && elapsed >= maxWait) {
      console.info(`[gpu] image-job stop: image worker turn not ready after ${Math.round(elapsed / 1000)}s`);
      throw new GpuWaitTimeoutError(maxWait / 60_000);
    }
    const notify = (waiting: boolean) => {
      try {
        ctx?.onWait?.({ waiting, elapsedMs: Date.now() - turn.firstSeenAt, reason: 'llm-server' });
      } catch {
        // la notifica non deve interrompere il lavoro
      }
    };
    logWait();
    let left = maxWait > 0 ? Math.min(delay, Math.max(1, maxWait - elapsed)) : delay;
    while (left > 0) {
      notify(true);
      const step = Math.min(left, TURN_WAIT_NOTIFY_MS);
      await sleepCancellable(step, ctx?.signal);
      left -= step;
    }
    notify(false);
    return 'retry';
  }
  const limit = readFluxTurnLiveWaitMs();
  if (elapsed >= limit || (cooldown && elapsed + delay > limit)) {
    if (cooldown) logWait();
    console.info(
      `[gpu] image-job placeholder: GPU node busy with another program reason=${cooldown ? 'llm-turn-cooldown' : 'llm-turn-not-ready'} waited=${Math.round(elapsed / 1000)}s`
    );
    job?.markExternalBusy();
    return 'give-up';
  }
  logWait();
  await sleep(Math.min(delay, Math.max(1, limit - elapsed)));
  return 'retry';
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
  unloadHeavyOllama: (knownEntries?: OllamaPsEntry[]) => Promise<void>;
  /** OLLAMA_HEAVY_MODEL_ALIASES. */
  heavyAliases: () => string[];
  /** Digest di OLLAMA_HEAVY_MODEL (da /api/tags, in cache). */
  heavyDigest: () => Promise<string | null>;
  /** FLUX_UNLOAD_OLLAMA: false = il modello pesante non si scarica mai prima di FLUX. */
  unloadHeavyEnabled: () => boolean;
  /** Si può scaricare questa istanza del modello pesante? (decideHeavyUnload con l'orologio di sistema) */
  decideHeavyUnload: (entry: OllamaPsEntry) => HeavyUnloadDecision;
  /** Il modello pesante gira sull'Ollama del nodo GPU (provider LLM locale). */
  llmOnGpuNode: () => boolean;
  /** Le immagini passano dal worker del nodo GPU (provider immagini locale, adapter non mock). */
  fluxOnGpuNode: () => boolean;
  /** Attesa massima di un batch (ms); 0 = nessun limite. */
  maxBatchWaitMs: () => number;
  now: () => number;
  sleep: (ms: number, signal?: AbortSignal) => Promise<void>;
  /** HEAVY_LLM_PROVIDER: con 'openai' il modello pesante non è su Ollama (mai scaricato né sondato via /api/ps). */
  heavyProvider: () => HeavyLlmProvider;
  /** Sonda del server LLM pesante OpenAI-compatibile (/health e /slots). */
  probeHeavyServer: () => Promise<HeavyServerProbe>;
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
    heavyAliases: () => config.ollamaHeavyModelAliases,
    heavyDigest: defaultHeavyDigest,
    unloadHeavyEnabled: () => config.fluxUnloadOllama,
    decideHeavyUnload: decideHeavyUnloadNow,
    llmOnGpuNode: () => getAiRuntimeSettings().llmProvider === 'local',
    fluxOnGpuNode: () => getAiRuntimeSettings().imageProvider === 'local' && getEffectiveVisualAdapter() !== 'mock',
    maxBatchWaitMs: readMaxBatchWaitMs,
    now: () => Date.now(),
    sleep: sleepCancellable,
    heavyProvider: () => config.heavyLlm.provider,
    probeHeavyServer: () => probeHeavyServerState(config.heavyLlm),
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
  ollamaModels: OllamaPsEntry[] | null;
  /** Solo per il log: perché il nodo è occupato da un altro programma. */
  cause?:
    | 'image-worker-busy'
    | 'ollama-unresponsive'
    | 'foreign-model'
    | 'heavy-model-kept'
    | `llm-server-${HeavyServerProbe['cause']}`;
  /** Solo per il log: decisione sul modello pesante prima di un'immagine. */
  heavy?: HeavyUnloadLogRecord;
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

  /**
   * Il nodo GPU è occupato da un altro programma? (worker immagini o Ollama pesante)
   * Per un'immagine conta anche il nostro modello pesante (stesso nome, alias o digest) se non si può
   * scaricare perché un altro programma l'ha usato dopo di noi (o non l'abbiamo mai usato noi).
   */
  private async checkExternal(kind: 'llm' | 'flux'): Promise<ExternalCheck> {
    if (this.deps.heavyProvider() === 'openai') return this.checkExternalOpenAi(kind);
    const [flux, ollama] = await Promise.all([this.deps.probeFlux(), this.deps.probeHeavyOllama()]);
    if (flux === 'busy' && this.ownFluxJobs === 0) {
      return { busy: true, reason: 'flux', ollamaModels: null, cause: 'image-worker-busy' };
    }
    if (ollama.state === 'busy') {
      return { busy: true, reason: 'ollama', ollamaModels: null, cause: 'ollama-unresponsive' };
    }
    const entries = ollama.state === 'ok' ? ollama.entries : [];
    const { ours, foreign } = await splitHeavyOllamaEntries(
      entries,
      this.deps.heavyModel(),
      this.deps.heavyAliases(),
      this.deps.heavyDigest
    );
    if (foreign.length > 0) {
      return { busy: true, reason: 'ollama', ollamaModels: null, cause: 'foreign-model' };
    }
    if (kind !== 'flux') return { busy: false, reason: null, ollamaModels: entries };

    const heavyModel = this.deps.heavyModel();
    let heavy: HeavyUnloadLogRecord;
    if (ours.length === 0) {
      heavy = { decision: 'keep', reason: 'not-loaded', entry: null };
    } else if (!this.deps.unloadHeavyEnabled()) {
      heavy = { decision: 'keep', reason: 'unload-disabled', entry: ours[0] };
    } else {
      const records = ours.map((e) => heavyUnloadLogRecord(e, this.deps.decideHeavyUnload(e), heavyModel));
      const kept = records.find((r) => r.decision === 'keep');
      if (kept) {
        logHeavyUnloadDecision(kept, heavyModel);
        return { busy: true, reason: 'ollama', ollamaModels: null, cause: 'heavy-model-kept' };
      }
      heavy = records[0];
    }
    return { busy: false, reason: null, ollamaModels: entries, heavy };
  }

  /**
   * Modello pesante su un server OpenAI-compatibile: per le immagini conta solo il worker (è lui a fermare
   * e riavviare il server LLM nei turni); per l'LLM il server deve essere pronto e con lo slot libero.
   * Non disponibile (anche connessione rifiutata, es. turno immagini in corso) = occupato.
   */
  private async checkExternalOpenAi(kind: 'llm' | 'flux'): Promise<ExternalCheck> {
    const [flux, server] = await Promise.all([
      this.deps.probeFlux(),
      kind === 'llm' ? this.deps.probeHeavyServer() : Promise.resolve(null),
    ]);
    if (flux === 'busy' && this.ownFluxJobs === 0) {
      return { busy: true, reason: 'flux', ollamaModels: null, cause: 'image-worker-busy' };
    }
    if (server && server.state !== 'idle') {
      return { busy: true, reason: 'llm-server', ollamaModels: null, cause: `llm-server-${server.cause}` };
    }
    return { busy: false, reason: null, ollamaModels: null };
  }

  /** Con 'openai': il server LLM è fermo e l'ultimo lavoro sul nodo GPU era una nostra immagine. */
  private ownImageTurnBlocksLlm(check: ExternalCheck): boolean {
    return (
      this.deps.heavyProvider() === 'openai' &&
      this.lastGpuWorkload === 'flux' &&
      this.ownFluxJobs === 0 &&
      (check.cause === 'llm-server-unreachable' || check.cause === 'llm-server-health-not-ok')
    );
  }

  private logLlmBusy(action: 'fallback' | 'wait', check: ExternalCheck) {
    if (this.deps.heavyProvider() !== 'openai') return;
    console.info(
      `[gpu] llm-job ${action}: heavy LLM not available reason=${check.cause ?? check.reason ?? 'unknown'}` +
        (action === 'fallback' ? ' (using the fast model)' : '')
    );
  }

  private logImageBusy(action: 'placeholder' | 'wait', check: ExternalCheck) {
    console.info(
      `[gpu] image-job ${action}: GPU node busy with another program reason=${check.cause ?? check.reason ?? 'unknown'}`
    );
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
      if (this.deps.heavyProvider() === 'openai') {
        // Il modello pesante non è su Ollama: niente scaricamento, il worker gestisce il turno del server LLM.
        if (!recentFluxBatch) console.info('[gpu] image-job start: the image worker takes its turn on the GPU (LLM server)');
      } else if (!recentFluxBatch) {
        if (check.heavy) logHeavyUnloadDecision(check.heavy, this.deps.heavyModel());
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

    const job: GpuJobContext = { priority, markExternalBusy: () => this.markFallback() };
    const run = () => jobContextStore.run(job, fn);
    const onNode = kind === 'llm' ? this.deps.llmOnGpuNode() : this.deps.fluxOnGpuNode();
    if (!onNode) {
      return this.queue.enqueue(() => this.runOffNode(kind, run), priority, kind);
    }
    return priority === 'high' ? this.runLive(kind, run) : this.runBatch(kind, run);
  }

  /**
   * Gioco dal vivo: se il nodo GPU è occupato da un altro programma non si aspetta e non si
   * scarica nulla; il lavoro ripiega subito sul modello locale / segnaposto.
   */
  private async runLive<T>(kind: 'llm' | 'flux', fn: () => Promise<T>): Promise<T> {
    let reason: GpuExternalReason = 'flux';
    const out = await this.queue.enqueue<T | typeof FALLBACK>(
      async () => {
        const check = await this.checkExternal(kind);
        if (check.busy) {
          reason = check.reason ?? 'flux';
          if (kind === 'flux') this.logImageBusy('placeholder', check);
          else this.logLlmBusy('fallback', check);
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
    let endTurnAsked = false;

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
            const check = await this.checkExternal(kind);
            if (check.busy) {
              reason = check.reason;
              if (kind === 'flux' && !waited) this.logImageBusy('wait', check);
              if (kind === 'llm' && !waited) this.logLlmBusy('wait', check);
              if (kind === 'llm' && !endTurnAsked && this.ownImageTurnBlocksLlm(check)) {
                // Le ultime immagini erano nostre: il turno può finire subito invece di aspettare l'inattività.
                endTurnAsked = true;
                console.info('[gpu] llm-job: asking the image worker to end its turn (/unload)');
                await this.deps.unloadFlux();
              }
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
          const check = await this.checkExternal(kind);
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
