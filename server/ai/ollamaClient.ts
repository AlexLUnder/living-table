import { config } from '../config.js';
import { tr } from '../i18n.js';
import { isLoopbackUrl } from '../localUrl.js';
import type { AiSettingsUpdatePayload, Language, NodeHealth, NodeServiceHealth, GpuNodeStatus } from '../types.js';
import {
  fluxWorkerHeaders,
  localArbiter,
  getGpuFallback,
  gpuArbiter,
  noteHeavyOllamaUse,
  probeFluxBusy,
  probeHeavyServerState,
  probeOllamaPs,
  safeUnloadHeavyOllama,
  sameOllamaModel,
  sleep,
  type HeavyServerProbe,
  type QueuePriority,
} from './gpuArbiter.js';
import {
  getAiRuntimeSettings,
  getArchitectureLabel,
  logUpstreamError,
  mergeAiSettings,
  resolveEffectiveKey,
} from './runtimeConfig.js';

export const getOllamaRunningModels = probeOllamaPs;
export const isFluxWorkerBusy = probeFluxBusy;
export const unloadHeavyModel = safeUnloadHeavyOllama;

export class OllamaOfflineError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'OllamaOfflineError';
  }
}

async function pingJson(url: string, timeoutMs = 1500, headers?: Record<string, string>): Promise<boolean> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { headers, signal: controller.signal });
    clearTimeout(timer);
    return res.ok;
  } catch {
    clearTimeout(timer);
    return false;
  }
}

function buildOpenAiEndpoint(baseUrl: string, suffix: string): string {
  const clean = baseUrl.replace(/\/+$/, '');
  if (clean.endsWith(suffix)) return clean;
  return `${clean}${suffix}`;
}

/**
 * Stato dei servizi AI. `showModels: false` (GET /api/health pubblica: giocatori, TV, anonimi) toglie nomi dei
 * modelli, modelli di altri programmi in VRAM e host SSH: etichette generiche, solo stato e code. Il DM li vede.
 */
export async function checkNodesHealth(
  gpuNodeStatus: GpuNodeStatus,
  language: Language = 'it',
  options: { showModels?: boolean } = {}
): Promise<NodeHealth> {
  const t = (key: Parameters<typeof tr>[1], vars?: Record<string, string | number>) => tr(language, key, vars);
  const showModels = options.showModels !== false;
  /** `Cloud Fast (modello)` per il DM, `Cloud Fast` per gli altri. */
  const withModel = (label: string, model: string) => (showModels ? `${label} (${model})` : label);
  const rt = getAiRuntimeSettings();
  const checkLocalFast = rt.llmProvider === 'local';
  const checkLocalHeavy = rt.llmProvider === 'local';
  // Modello pesante su un server OpenAI-compatibile: /health e /slots invece di Ollama.
  const heavyOpenAi = config.heavyLlm.provider === 'openai';
  const checkLocalWhisper = rt.sttProvider === 'local';
  const checkLocalTts = rt.ttsProvider === 'local';
  const checkLocalFlux = rt.imageProvider === 'local';

  let heavyServer: HeavyServerProbe | null = null;
  const [miniOk, gpuNodeOk, whisperOk, fluxHttpOk, ttsOk, miniPs, gpuNodePs, fluxExternalBusy] =
    await Promise.all([
      checkLocalFast ? pingJson(`${config.ollamaFastUrl}/api/tags`) : Promise.resolve(false),
      checkLocalHeavy
        ? heavyOpenAi
          ? probeHeavyServerState(config.heavyLlm, 1500).then((p) => {
              heavyServer = p;
              return p.state !== 'unavailable';
            })
          : pingJson(`${config.ollamaHeavyUrl}/api/tags`)
        : Promise.resolve(false),
      checkLocalWhisper ? pingJson(`${config.whisperUrl}/health`) : Promise.resolve(false),
      checkLocalFlux
        ? config.visualAdapter === 'http'
          ? pingJson(`${config.fluxHttpUrl}/health`, 1500, fluxWorkerHeaders())
          : Promise.resolve(config.visualAdapter === 'mock')
        : Promise.resolve(false),
      checkLocalTts ? pingJson(`${config.ttsUrl}/health`) : Promise.resolve(false),
      checkLocalFast ? probeOllamaPs(config.ollamaFastUrl) : Promise.resolve([] as string[]),
      checkLocalHeavy && !heavyOpenAi ? probeOllamaPs(config.ollamaHeavyUrl) : Promise.resolve([] as string[]),
      // Occupato "da altri": se la generazione in corso è di questo server non conta.
      checkLocalFlux
        ? probeFluxBusy().then((busy) => busy && !gpuArbiter.isRunningOwnFluxJob())
        : Promise.resolve(false),
    ]);

  const gpuNodePending = gpuArbiter.getPendingCount();
  const localPending = localArbiter.getPendingCount();

  const miniOther = miniPs.filter((m) => !sameOllamaModel(m, config.ollamaFastModel));
  const gpuNodeOther = gpuNodePs.filter((m) => !sameOllamaModel(m, config.ollamaHeavyModel));

  const hasCloudLlm = rt.llmProvider === 'cloud';
  const cloudLlmReady = Boolean(rt.cloudLlmBaseUrl && (rt.cloudLlmApiKey || isLoopbackUrl(rt.cloudLlmBaseUrl)));

  const localOllama: NodeServiceHealth =
    rt.llmProvider === 'none'
      ? { online: false, label: t('health.fastDisabled'), detail: t('health.tableOnlyNoAi') }
      : hasCloudLlm
        ? {
            online: cloudLlmReady,
            label: withModel('Cloud Fast', rt.cloudLlmFastModel || t('health.none')),
            detail: cloudLlmReady ? t('health.byokReady') : t('health.enterKey'),
          }
        : {
            online: miniOk,
            label: showModels ? t('health.localLabel', { model: config.ollamaFastModel }) : t('health.localGenericLabel'),
            detail: !miniOk
              ? t('health.miniOffline')
              : localPending > 0
                ? showModels
                  ? t('health.miniQueue', { pending: localPending, models: miniPs.join(', ') || t('health.none') })
                  : t('health.queuePublic', { pending: localPending })
                : miniOther.length > 0
                  ? showModels
                    ? t('health.otherModels', { models: miniOther.join(', ') })
                    : t('health.heavyServerBusy')
                  : t('health.miniOnline'),
          };

  const gpuNodeOllama: NodeServiceHealth =
    rt.llmProvider === 'none'
      ? { online: false, label: t('health.directorDisabled'), detail: t('health.tableOnly') }
      : hasCloudLlm
        ? {
            online: cloudLlmReady,
            label: withModel('Cloud Heavy', rt.cloudLlmHeavyModel || rt.cloudLlmFastModel || t('health.none')),
            detail: cloudLlmReady ? t('health.byokReady') : t('health.keyMissing'),
          }
        : heavyOpenAi
          ? {
              online: gpuNodeOk,
              label: showModels
                ? t('health.gpuNodeServerLabel', { model: config.heavyLlm.model })
                : t('health.gpuNodeGenericLabel'),
              detail: !gpuNodeOk
                ? t('health.heavyServerUnavailable')
                : gpuNodePending > 0
                  ? showModels
                    ? t('health.gpuNodeQueue', { pending: gpuNodePending, models: config.heavyLlm.model })
                    : t('health.queuePublic', { pending: gpuNodePending })
                  : (heavyServer as HeavyServerProbe | null)?.state === 'busy'
                    ? t('health.heavyServerBusy')
                    : t('health.gpuNodeOnline'),
            }
          : {
            online: gpuNodeOk,
            label: showModels ? t('health.gpuNodeLabel', { model: config.ollamaHeavyModel }) : t('health.gpuNodeGenericLabel'),
            detail: !gpuNodeOk
              ? t('health.gpuNodeOffline')
              : gpuNodePending > 0
                ? showModels
                  ? t('health.gpuNodeQueue', { pending: gpuNodePending, models: gpuNodePs.join(', ') || t('health.free') })
                  : t('health.queuePublic', { pending: gpuNodePending })
                : gpuNodeOther.length > 0
                  ? showModels
                    ? t('health.otherModels', { models: gpuNodeOther.join(', ') })
                    : t('health.heavyServerBusy')
                  : t('health.gpuNodeOnline'),
          };

  const sttKeyReady = Boolean(resolveEffectiveKey(rt.cloudSttApiKey, rt.cloudLlmApiKey, rt.cloudSttBaseUrl, rt.cloudLlmBaseUrl) || isLoopbackUrl(rt.cloudSttBaseUrl));
  const whisperStt: NodeServiceHealth =
    rt.sttProvider === 'none'
      ? { online: false, label: t('health.sttDisabled'), detail: t('health.sttDisabledDetail') }
      : rt.sttProvider === 'cloud'
        ? {
            online: sttKeyReady,
            label: withModel('Cloud STT', rt.cloudSttModel || 'whisper-1'),
            detail: sttKeyReady ? t('health.sttCloudReady') : t('health.sttKeyMissing'),
          }
        : {
            online: whisperOk,
            label: 'Whisper STT (CPU)',
            detail: whisperOk ? t('health.sttReady') : t('health.sttOffline'),
          };

  const imgKeyReady = Boolean(resolveEffectiveKey(rt.cloudImageApiKey, rt.cloudLlmApiKey, rt.cloudImageBaseUrl, rt.cloudLlmBaseUrl) || isLoopbackUrl(rt.cloudImageBaseUrl));
  const gpuNodeFlux: NodeServiceHealth =
    rt.imageProvider === 'mock'
      ? { online: true, label: t('health.imgMock'), detail: t('health.imgMockDetail') }
      : rt.imageProvider === 'cloud'
        ? {
            online: imgKeyReady,
            label: withModel('Cloud Img', rt.cloudImageModel || 'gpt-image-1-mini'),
            detail: imgKeyReady ? t('health.imgCloudReady') : t('health.imgKeyMissing'),
          }
        : {
            online: fluxHttpOk,
            label: `FLUX (${config.visualAdapter.toUpperCase()})`,
            detail:
              config.visualAdapter === 'mock'
                ? t('health.fluxMock')
                : config.visualAdapter === 'ssh'
                  ? showModels
                    ? `SSH Worker (${config.fluxSshHost})`
                    : 'SSH Worker'
                  : !fluxHttpOk
                    ? t('health.fluxOffline')
                    : fluxExternalBusy
                      ? t('health.fluxBusy')
                      : t('health.fluxReady'),
          };

  const ttsKeyReady = Boolean(resolveEffectiveKey(rt.cloudTtsApiKey, rt.cloudLlmApiKey, rt.cloudTtsBaseUrl, rt.cloudLlmBaseUrl) || isLoopbackUrl(rt.cloudTtsBaseUrl));
  const localTts: NodeServiceHealth =
    rt.ttsProvider === 'browser'
      ? { online: true, label: t('health.ttsBrowser'), detail: t('health.ttsBrowserDetail') }
      : rt.ttsProvider === 'cloud'
        ? {
            online: ttsKeyReady,
            label: withModel('Cloud TTS', rt.cloudTtsModel || 'tts-1'),
            detail: ttsKeyReady ? t('health.ttsCloudReady') : t('health.ttsKeyMissing'),
          }
        : {
            online: ttsOk,
            label: t('health.ttsLocal'),
            detail: ttsOk ? t('health.ttsLocalReady') : t('health.ttsLocalFallback'),
          };

  const resolvedStatus: GpuNodeStatus =
    rt.llmProvider === 'none'
      ? 'offline'
      : rt.llmProvider === 'cloud'
        ? cloudLlmReady
          ? 'idle'
          : 'offline'
        : !gpuNodeOk && gpuNodeStatus === 'idle'
          ? 'offline'
          : gpuNodeStatus;

  return {
    localOllama,
    gpuNodeOllama,
    whisperStt,
    gpuNodeFlux,
    localTts,
    gpuNodeStatus: resolvedStatus,
    aiMode: rt.aiMode,
    architectureLabel: getArchitectureLabel(rt, language),
    queue: {
      gpuNodePending,
      localPending,
      gpuNodeExternalModels: showModels ? gpuNodePs : [],
      localExternalModels: showModels ? miniPs : [],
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

/**
 * Toglie il ragionamento del modello dal testo: blocchi `<think>...</think>`, un `</think>` senza apertura
 * (tutto ciò che lo precede) e un `<think>` mai chiuso (tutto ciò che lo segue).
 */
export function stripThinkBlocks(raw: string): string {
  let out = raw.replace(/<think>[\s\S]*?<\/think>/gi, '');
  const close = out.toLowerCase().lastIndexOf('</think>');
  if (close !== -1) out = out.slice(close + '</think>'.length);
  const open = out.toLowerCase().indexOf('<think>');
  if (open !== -1) out = out.slice(0, open);
  return out.trim();
}

/** Modelli Ollama (per URL) che hanno rifiutato il campo `think`: per tutta la vita del processo non lo ricevono più. */
const ollamaNoThinkModels = new Set<string>();

/** Campo `think` e opzioni di campionamento comuni a tutte le richieste di generazione verso Ollama. */
function ollamaGenFields(baseUrl: string, model: string): { think?: boolean; options: { top_k: number; top_p: number } } {
  const s = config.ollamaSampling;
  const sendThink = s.think !== 'omit' && !ollamaNoThinkModels.has(`${baseUrl} ${model}`);
  return {
    ...(sendThink ? { think: s.think === 'true' } : {}),
    options: { top_k: s.topK, top_p: s.topP },
  };
}

/**
 * POST verso Ollama con i campi comuni. Se Ollama risponde 400 perché il modello non supporta il ragionamento,
 * riprova una sola volta senza `think` e se lo ricorda per quel modello.
 */
async function postOllamaGen(
  baseUrl: string,
  path: '/api/chat' | '/api/generate',
  model: string,
  body: Record<string, unknown> & { options?: Record<string, unknown> },
  signal: AbortSignal
): Promise<Response> {
  const send = () => {
    const gen = ollamaGenFields(baseUrl, model);
    return fetch(`${baseUrl}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model,
        ...body,
        ...(gen.think !== undefined ? { think: gen.think } : {}),
        options: { ...gen.options, ...body.options },
      }),
      signal,
    });
  };
  const sentThink = ollamaGenFields(baseUrl, model).think !== undefined;
  const res = await send();
  if (res.status !== 400 || !sentThink) return res;
  const errBody = await res.text().catch(() => '');
  if (!/does not support thinking/i.test(errBody)) {
    return new Response(errBody, { status: res.status, statusText: res.statusText, headers: res.headers });
  }
  ollamaNoThinkModels.add(`${baseUrl} ${model}`);
  console.warn(`[Ollama] ${model} does not support the think option: sending requests without it from now on.`);
  return send();
}

async function callOllamaChat(
  baseUrl: string,
  model: string,
  systemPrompt: string,
  userPrompt: string,
  timeoutMs: number,
  cooperativeRetry = false,
  genOptions?: { temperature?: number; seed?: number; keepAlive?: number | string }
): Promise<string> {
  const retryDelays = cooperativeRetry ? [3000, 6000, 10000, 15000] : [2000, 4000];
  let lastError: unknown;

  for (let attemptIdx = 0; attemptIdx <= retryDelays.length; attemptIdx++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await postOllamaGen(
        baseUrl,
        '/api/chat',
        model,
        {
          format: 'json',
          stream: false,
          ...(genOptions?.keepAlive !== undefined ? { keep_alive: genOptions.keepAlive } : {}),
          options: {
            temperature: genOptions?.temperature ?? 0.65,
            ...(genOptions?.seed !== undefined ? { seed: genOptions.seed } : {}),
          },
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt },
          ],
        },
        controller.signal
      );
      clearTimeout(timer);
      if (res.status === 429 || res.status === 503) {
        const bodyText = await res.text().catch(() => '');
        // Il corpo della risposta resta nel log del server, mai nel messaggio d'errore verso i client.
        logUpstreamError('Ollama', res.status, bodyText);
        lastError = new Error(`Ollama ${model} busy (${res.status})`);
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
        logUpstreamError('Ollama', res.status, errBody);
        throw new Error(`Ollama ${model} HTTP ${res.status}`);
      }
      // Solo `content`: un eventuale campo `thinking` separato viene ignorato.
      const payload = (await res.json()) as { message?: { content?: string } };
      return stripThinkBlocks(payload.message?.content ?? '');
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

function extractOpenAiContent(payload: unknown): string {
  const choices = (payload as { choices?: Array<{ message?: { content?: unknown } }> })?.choices;
  const content = choices?.[0]?.message?.content;
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => (typeof part === 'object' && part && 'text' in part ? String((part as { text?: unknown }).text ?? '') : ''))
      .join('');
  }
  return '';
}

/** Campi che un endpoint locale (HEAVY_LLM_*) ha rifiutato con 400: per tutta la vita del processo non li riceve più. */
const heavyRejectedFields = new Set<string>();

/**
 * Modello pesante su un endpoint locale OpenAI-compatibile (HEAVY_LLM_*): chiave facoltativa,
 * `chat_template_kwargs` inviato, campi rifiutati con 400 ricordati, ragionamento `<think>` tolto.
 */
interface LocalHeavyChatOptions {
  chatTemplateKwargs?: Record<string, unknown>;
}

async function callOpenAiCompatChat(
  baseUrl: string,
  apiKey: string,
  model: string,
  systemPrompt: string,
  userPrompt: string,
  timeoutMs: number,
  genOptions?: { temperature?: number; seed?: number; maxTokens?: number },
  localHeavy?: LocalHeavyChatOptions
): Promise<string> {
  if (!baseUrl) {
    throw new OllamaOfflineError('URL provider Cloud LLM non configurato');
  }
  if (!apiKey && !isLoopbackUrl(baseUrl) && !localHeavy) {
    throw new OllamaOfflineError('API key Cloud LLM mancante (configurala in Lobby → Configura AI)');
  }

  const endpoint = buildOpenAiEndpoint(baseUrl, '/chat/completions');
  const label = localHeavy ? 'Heavy LLM' : 'Cloud LLM';
  const fieldKey = (field: string) => `${endpoint} ${model} ${field}`;
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (apiKey) headers['Authorization'] = `Bearer ${apiKey}`;
  if (baseUrl.toLowerCase().includes('openrouter.ai')) {
    headers['HTTP-Referer'] = 'https://github.com/AlexLUnder/living-table';
    headers['X-Title'] = 'Living Table';
  }

  let useJsonResponseFormat = !(localHeavy && heavyRejectedFields.has(fieldKey('response_format')));
  let useTemplateKwargs = Boolean(
    localHeavy?.chatTemplateKwargs && !heavyRejectedFields.has(fieldKey('chat_template_kwargs'))
  );
  const retryDelays = [2000, 5000];
  let lastError: unknown;

  for (let attemptIdx = 0; attemptIdx <= retryDelays.length; attemptIdx++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const body: Record<string, unknown> = {
        model,
        stream: false,
        temperature: genOptions?.temperature ?? 0.65,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
      };
      if (useJsonResponseFormat) body.response_format = { type: 'json_object' };
      if (useTemplateKwargs) body.chat_template_kwargs = localHeavy?.chatTemplateKwargs;
      if (genOptions?.seed !== undefined) body.seed = genOptions.seed;
      if (genOptions?.maxTokens !== undefined) body.max_tokens = genOptions.maxTokens;

      const res = await fetch(endpoint, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        redirect: 'error',
        signal: controller.signal,
      });
      clearTimeout(timer);

      if (res.status === 400 && (useJsonResponseFormat || useTemplateKwargs)) {
        const errBody = await res.text().catch(() => '');
        const lower = errBody.toLowerCase();
        if (useTemplateKwargs && (lower.includes('chat_template_kwargs') || lower.includes('enable_thinking'))) {
          // Endpoint locale che non accetta chat_template_kwargs: una sola nuova richiesta senza, e lo si ricorda.
          useTemplateKwargs = false;
          heavyRejectedFields.add(fieldKey('chat_template_kwargs'));
          console.warn(`[${label}] ${model} rejected chat_template_kwargs: sending requests without it from now on.`);
          attemptIdx -= 1;
          continue;
        }
        if (useJsonResponseFormat && (lower.includes('response_format') || lower.includes('json_object'))) {
          useJsonResponseFormat = false;
          if (localHeavy) {
            heavyRejectedFields.add(fieldKey('response_format'));
            console.warn(`[${label}] ${model} rejected response_format: sending requests without it from now on.`);
            attemptIdx -= 1;
          }
          continue;
        }
        logUpstreamError(label, res.status, errBody, apiKey);
        throw new Error(`${label} ${model} HTTP 400`);
      }
      if (res.status === 429 || res.status === 503) {
        const errBody = await res.text().catch(() => '');
        logUpstreamError(label, res.status, errBody, apiKey);
        lastError = new Error(`${label} ${model} rate/busy (${res.status})`);
        if (attemptIdx < retryDelays.length) {
          await sleep(retryDelays[attemptIdx]);
          continue;
        }
        throw lastError;
      }
      if (!res.ok) {
        const errBody = await res.text().catch(() => '');
        logUpstreamError(label, res.status, errBody, apiKey);
        throw new Error(`${label} ${model} HTTP ${res.status}`);
      }
      const payload = await res.json();
      // Solo `content`: `reasoning_content` viene ignorato; dal modello pesante locale si toglie anche <think>.
      const content = extractOpenAiContent(payload);
      return localHeavy ? stripThinkBlocks(content) : content;
    } catch (err) {
      clearTimeout(timer);
      lastError = err;
      throw err;
    }
  }
  throw lastError instanceof Error ? lastError : new Error(`${label} request failed`);
}

/** Modello pesante sull'endpoint locale OpenAI-compatibile (HEAVY_LLM_PROVIDER=openai). */
function callHeavyOpenAiChat(
  systemPrompt: string,
  userPrompt: string,
  timeoutMs: number,
  genOptions?: { temperature?: number; seed?: number; maxTokens?: number }
): Promise<string> {
  const h = config.heavyLlm;
  // Stesso significato di OLLAMA_THINK: false (predefinito) spegne il ragionamento, true lo accende,
  // omit non invia il campo. top_k/top_p non si inviano: il server usa i propri.
  const think = config.ollamaSampling.think;
  return callOpenAiCompatChat(h.baseUrl, h.apiKey, h.model, systemPrompt, userPrompt, timeoutMs, genOptions, {
    chatTemplateKwargs: think === 'omit' ? undefined : { enable_thinking: think === 'true' },
  });
}

/** Nome del modello pesante locale (Ollama o endpoint OpenAI-compatibile). */
function localHeavyModelName(): string {
  return config.heavyLlm.provider === 'openai' ? config.heavyLlm.model : config.ollamaHeavyModel;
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
): Promise<{ data: T; usedTier: 'fast' | 'heavy'; gpuFallback?: true }> {
  const rt = getAiRuntimeSettings();
  if (rt.llmProvider === 'none') {
    throw new OllamaOfflineError('Modalità Solo Tavolo (senza AI) attiva');
  }

  if (rt.llmProvider === 'cloud') {
    const heavyModel = rt.cloudLlmHeavyModel || rt.cloudLlmFastModel;
    const fastModel = rt.cloudLlmFastModel || rt.cloudLlmHeavyModel;
    const key = rt.cloudLlmApiKey;

    const callCloudTier = async (t: 'fast' | 'heavy') => {
      const model = t === 'heavy' ? heavyModel : fastModel;
      const timeout = t === 'heavy' ? (options?.heavyTimeoutMs ?? 45000) : (options?.fastTimeoutMs ?? 20000);
      const content = await callOpenAiCompatChat(
        rt.cloudLlmBaseUrl,
        key,
        model,
        systemPrompt,
        userPrompt,
        timeout,
        { temperature: options?.temperature, seed: options?.seed }
      );
      return JSON.parse(stripMarkdownFences(content)) as T;
    };

    if (tier === 'heavy') {
      try {
        const data = await callCloudTier('heavy');
        return { data, usedTier: 'heavy' };
      } catch (err1) {
        if (fastModel && fastModel !== heavyModel) {
          try {
            const data = await callCloudTier('fast');
            return { data, usedTier: 'fast' };
          } catch (err2) {
            throw new OllamaOfflineError(
              `Cloud LLM non disponibile (${heavyModel} / ${fastModel}): ${
                err2 instanceof Error ? err2.message : String(err2)
              }`
            );
          }
        }
        throw new OllamaOfflineError(
          `Cloud LLM (${heavyModel}) errore: ${err1 instanceof Error ? err1.message : String(err1)}`
        );
      }
    }

    try {
      const data = await callCloudTier('fast');
      return { data, usedTier: 'fast' };
    } catch (err) {
      throw new OllamaOfflineError(
        `Cloud LLM (${fastModel}) errore: ${err instanceof Error ? err.message : String(err)}`
      );
    }
  }

  const attempt = async (t: 'fast' | 'heavy') => {
    const url = t === 'heavy' ? config.ollamaHeavyUrl : config.ollamaFastUrl;
    const model = t === 'heavy' ? config.ollamaHeavyModel : config.ollamaFastModel;
    const timeout =
      t === 'heavy'
        ? (options?.heavyTimeoutMs ?? 35000)
        : (options?.fastTimeoutMs ?? 14000);
    const exec = async () => {
      if (t === 'heavy' && config.heavyLlm.provider === 'openai') {
        const content = await callHeavyOpenAiChat(systemPrompt, userPrompt, timeout, {
          temperature: options?.temperature,
          seed: options?.seed,
        });
        return JSON.parse(stripMarkdownFences(content)) as T;
      }
      let content: string;
      try {
        content = await callOllamaChat(
          url,
          model,
          systemPrompt,
          userPrompt,
          timeout,
          Boolean(options?.cooperativeRetry),
          {
            temperature: options?.temperature,
            seed: options?.seed,
            // Modello pesante: keep_alive esplicito, così /api/ps dice se dopo di noi l'ha usato un altro programma.
            ...(t === 'heavy' ? { keepAlive: config.ollamaHeavyKeepAlive.value } : {}),
          }
        );
      } finally {
        if (t === 'heavy') noteHeavyOllamaUse(model);
      }
      const cleaned = stripMarkdownFences(content);
      return JSON.parse(cleaned) as T;
    };
    if (t === 'fast') {
      return localArbiter.run(exec, options?.fastPriority ?? 'high');
    }
    return exec();
  };

  if (tier === 'heavy' && getGpuFallback()?.kind === 'llm') {
    // Nodo GPU occupato da un altro programma (gioco dal vivo): stesso prompt sul modello locale,
    // senza toccare l'Ollama pesante. Se anche il locale non risponde, il chiamante usa il ripiego senza AI.
    try {
      const data = await attempt('fast');
      return { data, usedTier: 'fast', gpuFallback: true };
    } catch (err) {
      throw new OllamaOfflineError(
        `Nodo GPU occupato da un altro programma e Ollama locale (${config.ollamaFastModel}) non raggiungibile: ${
          err instanceof Error ? err.message : String(err)
        }`
      );
    }
  }

  if (tier === 'heavy') {
    try {
      const data = await attempt('heavy');
      return { data, usedTier: 'heavy' };
    } catch {
      // Fallback automatico sul modello fast locale se il nodo GPU è spento o occupato
      try {
        const data = await attempt('fast');
        return { data, usedTier: 'fast' };
      } catch (err2) {
        throw new OllamaOfflineError(
          `Né il nodo GPU (${localHeavyModelName()}) né il server locale (${config.ollamaFastModel}) sono raggiungibili: ${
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
      `Ollama locale (${config.ollamaFastModel}) non raggiungibile: ${
        err instanceof Error ? err.message : String(err)
      }`
    );
  }
}

export async function embedText(text: string, priority: QueuePriority = 'low'): Promise<number[] | null> {
  const rt = getAiRuntimeSettings();
  if (rt.llmProvider === 'none') return null;

  if (rt.llmProvider === 'cloud') {
    if (!rt.cloudLlmEmbedModel) return null;
    if (!rt.cloudLlmApiKey && !isLoopbackUrl(rt.cloudLlmBaseUrl)) return null;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (rt.cloudLlmApiKey) headers['Authorization'] = `Bearer ${rt.cloudLlmApiKey}`;
      const res = await fetch(buildOpenAiEndpoint(rt.cloudLlmBaseUrl, '/embeddings'), {
        method: 'POST',
        headers,
        body: JSON.stringify({ model: rt.cloudLlmEmbedModel, input: text }),
        redirect: 'error',
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (!res.ok) return null;
      const payload = (await res.json()) as { data?: Array<{ embedding?: number[] }> };
      const vec = payload.data?.[0]?.embedding;
      return Array.isArray(vec) ? vec : null;
    } catch {
      clearTimeout(timer);
      return null;
    }
  }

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
  const rt = getAiRuntimeSettings();
  if (rt.llmProvider === 'none') return null;

  if (rt.llmProvider === 'cloud') {
    if (!rt.cloudLlmApiKey && !isLoopbackUrl(rt.cloudLlmBaseUrl)) return null;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (rt.cloudLlmApiKey) headers['Authorization'] = `Bearer ${rt.cloudLlmApiKey}`;
      const res = await fetch(buildOpenAiEndpoint(rt.cloudLlmBaseUrl, '/chat/completions'), {
        method: 'POST',
        headers,
        body: JSON.stringify({
          model: rt.cloudLlmFastModel || rt.cloudLlmHeavyModel,
          temperature: 0.25,
          messages: [
            {
              role: 'user',
              content: [
                { type: 'text', text: prompt },
                { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${imageBase64}` } },
              ],
            },
          ],
        }),
        redirect: 'error',
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (!res.ok) return null;
      const raw = extractOpenAiContent(await res.json());
      const cleaned = raw
        .replace(/[\r\n]+/g, ' ')
        .replace(/^["'`]+|["'`]+$/g, '')
        .replace(/\s+/g, ' ')
        .trim();
      return cleaned ? cleaned.slice(0, 450) : null;
    } catch {
      clearTimeout(timer);
      return null;
    }
  }

  return localArbiter.run(async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await postOllamaGen(
        config.ollamaFastUrl,
        '/api/chat',
        config.ollamaFastModel,
        {
          stream: false,
          options: { temperature: 0.25 },
          messages: [
            {
              role: 'user',
              content: prompt,
              images: [imageBase64],
            },
          ],
        },
        controller.signal
      );
      clearTimeout(timer);
      if (!res.ok) return null;
      const data = (await res.json()) as { message?: { content?: string } };
      const cleaned = stripThinkBlocks(data.message?.content ?? '')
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

/**
 * True se il test punta a un URL LLM diverso da quello salvato senza fornire una chiave propria
 * (la chiave salvata non viene mai inviata a un altro host).
 */
export function testDraftNeedsOwnKey(draft: AiSettingsUpdatePayload): boolean {
  const current = getAiRuntimeSettings();
  const merged = mergeAiSettings(current, draft);
  if (merged.llmProvider !== 'cloud') return false;
  if (merged.cloudLlmBaseUrl === current.cloudLlmBaseUrl) return false;
  if (typeof draft.cloudLlmApiKey === 'string' && draft.cloudLlmApiKey.trim()) return false;
  return !isLoopbackUrl(merged.cloudLlmBaseUrl);
}

export async function testAiConnection(
  draft?: AiSettingsUpdatePayload,
  language: Language = 'it'
): Promise<{ ok: boolean; latencyMs: number; detail: string; model?: string }> {
  const effective = draft ? mergeAiSettings(getAiRuntimeSettings(), draft) : getAiRuntimeSettings();
  const started = Date.now();

  if (effective.llmProvider === 'none') {
    return {
      ok: true,
      latencyMs: 0,
      detail: tr(language, 'aiTest.tableOnly'),
    };
  }

  if (effective.llmProvider === 'local') {
    const [fastOk, heavyOk] = await Promise.all([
      pingJson(`${config.ollamaFastUrl}/api/tags`, 2500),
      config.heavyLlm.provider === 'openai'
        ? probeHeavyServerState(config.heavyLlm, 2500).then((p) => p.state !== 'unavailable')
        : pingJson(`${config.ollamaHeavyUrl}/api/tags`, 2500),
    ]);
    const latencyMs = Date.now() - started;
    if (fastOk || heavyOk) {
      return {
        ok: true,
        latencyMs,
        detail: tr(language, 'aiTest.localReachable', { fast: fastOk ? 'ON' : 'OFF', heavy: heavyOk ? 'ON' : 'OFF' }),
        model: fastOk ? config.ollamaFastModel : localHeavyModelName(),
      };
    }
    return {
      ok: false,
      latencyMs,
      detail: tr(language, 'aiTest.localUnreachable'),
    };
  }

  const model = effective.cloudLlmFastModel || effective.cloudLlmHeavyModel;
  try {
    await callOpenAiCompatChat(
      effective.cloudLlmBaseUrl,
      effective.cloudLlmApiKey,
      model,
      'Rispondi esclusivamente con un oggetto JSON valido {"ok":true}.',
      'Ping connettività.',
      15000,
      { temperature: 0, maxTokens: 32 }
    );
    return {
      ok: true,
      latencyMs: Date.now() - started,
      detail: tr(language, 'aiTest.cloudOk', { model }),
      model,
    };
  } catch (err) {
    return {
      ok: false,
      latencyMs: Date.now() - started,
      detail: err instanceof Error ? err.message : String(err),
      model,
    };
  }
}
