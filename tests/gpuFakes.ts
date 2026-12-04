import type http from 'node:http';
import { startFakeHttp, type FakeHttpServer } from './helpers.ts';

/** Registro condiviso delle chiamate ricevute dai servizi finti del nodo GPU. */
export interface CallLog {
  entries: string[];
}

function readBody(req: http.IncomingMessage): Promise<string> {
  return new Promise((resolve) => {
    let body = '';
    req.setEncoding('utf8');
    req.on('data', (c) => (body += c));
    req.on('end', () => resolve(body));
  });
}

function sendJson(res: http.ServerResponse, status: number, body: unknown) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify(body));
}

// PNG 1x1 non nero (per il worker immagini finto).
const TINY_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC';

export interface FakeImageWorker extends FakeHttpServer {
  /** 'idle' | 'busy' = risposta di /health; 'hang' = non risponde; 'error' = 500. */
  mode: 'idle' | 'busy' | 'hang' | 'error';
  calls: string[];
  /** Con `token`: ogni chiamata con l'esito del controllo, es. 'POST /unload authorized' o '... refused'. */
  auth: string[];
  /** Campo `prompt` di ogni POST /generate ricevuto. */
  prompts: string[];
  /** Quante delle prossime POST /generate rispondono 503 + Retry-After (turno del server LLM in preparazione). */
  turn503: number;
  /** Valore di Retry-After per quelle risposte. */
  retryAfter: string;
  /** Intestazione X-Turn-Wait per quelle risposte ('' = assente). */
  turnWait: string;
  /** PNG restituito da /generate (base64). */
  pngBase64: string;
}

/**
 * Worker immagini finto: GET /health (busy controllabile), POST /unload e POST /generate registrati.
 * Con `token` si comporta come flux-worker/server.py con FLUX_WORKER_TOKEN: senza
 * `Authorization: Bearer <token>` rifiuta tutto con 401 tranne GET /health.
 */
export async function startFakeImageWorker(
  log?: CallLog,
  host = '127.0.0.1',
  token?: string
): Promise<FakeImageWorker> {
  const state = {
    mode: 'idle' as FakeImageWorker['mode'],
    calls: [] as string[],
    auth: [] as string[],
    prompts: [] as string[],
    turn503: 0,
    retryAfter: '1',
    turnWait: '',
    pngBase64: TINY_PNG_BASE64,
  };
  const srv = await startFakeHttp(async (req, res) => {
    const call = `${req.method} ${req.url}`;
    state.calls.push(call);
    log?.entries.push(`worker ${call}`);
    const raw = await readBody(req);
    if (req.method === 'POST' && req.url === '/generate') {
      try {
        state.prompts.push(String((JSON.parse(raw) as { prompt?: unknown }).prompt));
      } catch {
        state.prompts.push('');
      }
    }
    if (token) {
      const ok = req.headers.authorization === `Bearer ${token}`;
      state.auth.push(`${call} ${ok ? 'authorized' : 'refused'}`);
      if (!ok && !(req.method === 'GET' && req.url === '/health')) return sendJson(res, 401, { detail: 'unauthorized' });
    }
    if (req.method === 'GET' && req.url === '/health') {
      if (state.mode === 'hang') return; // nessuna risposta: la sonda va in timeout
      if (state.mode === 'error') return sendJson(res, 500, { error: 'boom' });
      return sendJson(res, 200, { status: 'ok', busy: state.mode === 'busy' });
    }
    if (req.method === 'POST' && req.url === '/unload') return sendJson(res, 200, { unloaded: true });
    if (req.method === 'POST' && req.url === '/generate') {
      if (state.turn503 > 0) {
        state.turn503 -= 1;
        res.setHeader('Retry-After', state.retryAfter);
        if (state.turnWait) res.setHeader('X-Turn-Wait', state.turnWait);
        return sendJson(res, 503, { detail: 'LLM server turn in progress, retry later' });
      }
      return sendJson(res, 200, { image_base64: state.pngBase64 });
    }
    return sendJson(res, 404, { error: 'not found' });
  }, host);
  return Object.assign(state, srv);
}

export interface FakeOllama extends FakeHttpServer {
  /** Modelli in VRAM restituiti da /api/ps. */
  loaded: string[];
  /** 'ok' = risponde; 'hang' = /api/ps non risponde; 'error' = /api/ps risponde 500. */
  psMode: 'ok' | 'hang' | 'error';
  calls: string[];
  /** Corpi JSON delle richieste POST ricevute. */
  bodies: Array<{ url: string; body: Record<string, unknown> }>;
  /** Contenuto JSON (stringa) restituito da /api/chat. */
  chatReply: string;
  /**
   * `expires_at` per modello, come Ollama: fine dell'ultima richiesta + il suo keep_alive (predefinito 5m).
   * I test possono impostarlo (stringa) o toglierlo (null = campo assente); senza voce il campo manca.
   */
  expiresAt: Record<string, string | null>;
  /** `digest` per modello, restituito da /api/ps e /api/tags (senza voce: campo assente / modello non elencato). */
  digests: Record<string, string>;
}

/** keep_alive come lo interpreta Ollama: numero = secondi, stringa = durata Go; assente = 5 minuti. */
function keepAliveMs(value: unknown): number {
  if (typeof value === 'number') return value * 1000;
  if (typeof value !== 'string' || !value) return 300_000;
  const units: Record<string, number> = { ms: 1, s: 1000, m: 60_000, h: 3_600_000 };
  let ms = 0;
  for (const m of value.matchAll(/(\d+(?:\.\d+)?)(ms|s|m|h)/g)) ms += Number(m[1]) * units[m[2]];
  return ms;
}

/** Ollama finto: GET /api/ps, POST /api/chat e /api/generate (anche keep_alive: 0) registrati. */
export async function startFakeOllama(name: string, log?: CallLog, host = '127.0.0.1'): Promise<FakeOllama> {
  const state = {
    loaded: [] as string[],
    psMode: 'ok' as FakeOllama['psMode'],
    calls: [] as string[],
    bodies: [] as FakeOllama['bodies'],
    chatReply: '{}',
    expiresAt: {} as Record<string, string | null>,
    digests: {} as Record<string, string>,
  };
  const touch = (model: string, keepAlive: unknown) => {
    state.expiresAt[model] = new Date(Date.now() + keepAliveMs(keepAlive)).toISOString();
  };
  const srv = await startFakeHttp(async (req, res) => {
    const raw = await readBody(req);
    let body: Record<string, unknown> = {};
    try {
      body = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
    } catch {
      body = {};
    }
    const call =
      req.url === '/api/generate' && body.keep_alive === 0 ? `${req.method} ${req.url} keep_alive=0` : `${req.method} ${req.url}`;
    state.calls.push(call);
    log?.entries.push(`${name} ${call}`);
    if (req.method === 'POST') state.bodies.push({ url: req.url ?? '', body });

    if (req.method === 'GET' && req.url === '/api/ps') {
      if (state.psMode === 'hang') return;
      if (state.psMode === 'error') return sendJson(res, 500, { error: 'boom' });
      return sendJson(res, 200, {
        models: state.loaded.map((m) => ({
          name: m,
          model: m,
          ...(state.digests[m] ? { digest: state.digests[m] } : {}),
          ...(state.expiresAt[m] ? { expires_at: state.expiresAt[m] } : {}),
        })),
      });
    }
    if (req.method === 'GET' && req.url === '/api/tags') {
      return sendJson(res, 200, {
        models: Object.entries(state.digests).map(([m, digest]) => ({ name: m, model: m, digest })),
      });
    }
    if (req.method === 'POST' && req.url === '/api/chat') {
      const model = String(body.model ?? '');
      if (model && !state.loaded.includes(model)) state.loaded.push(model);
      if (model) touch(model, body.keep_alive);
      return sendJson(res, 200, { message: { role: 'assistant', content: state.chatReply } });
    }
    if (req.method === 'POST' && req.url === '/api/generate') {
      const model = String(body.model ?? '');
      if (body.keep_alive === 0) {
        state.loaded = state.loaded.filter((m) => m !== model);
        delete state.expiresAt[model];
      } else if (model) {
        touch(model, body.keep_alive);
      }
      return sendJson(res, 200, { done: true });
    }
    return sendJson(res, 404, { error: 'not found' });
  }, host);
  return Object.assign(state, srv);
}

export interface FakeLlmServer extends FakeHttpServer {
  calls: string[];
  /** Corpi JSON di ogni POST /v1/chat/completions. */
  bodies: Array<Record<string, unknown>>;
  /** Intestazione Authorization di ogni richiesta (undefined = assente). */
  authorizations: Array<string | undefined>;
  /** Contenuto (`message.content`) restituito da /v1/chat/completions. */
  content: string;
  /** `reasoning_content` restituito accanto al contenuto (deve essere ignorato). */
  reasoning: string;
  /** Risposta di GET /health: 'ok' = 200 {"status":"ok"}, 'loading' = 503. */
  health: 'ok' | 'loading';
  /** `is_processing` dell'unico slot in GET /slots. */
  slotBusy: boolean;
  /** Campi che il server rifiuta con 400 (come un server che non li conosce). */
  rejectFields: string[];
}

/**
 * Server LLM finto OpenAI-compatibile con un solo slot, come llama-server: POST /v1/chat/completions,
 * GET /health (200 / 503 mentre carica) e GET /slots (`[{"id":0,"is_processing":bool}]`).
 */
export async function startFakeLlmServer(host = '127.0.0.1'): Promise<FakeLlmServer> {
  const state = {
    calls: [] as string[],
    bodies: [] as Array<Record<string, unknown>>,
    authorizations: [] as Array<string | undefined>,
    content: '{"answer":"heavy"}',
    reasoning: '',
    health: 'ok' as FakeLlmServer['health'],
    slotBusy: false,
    rejectFields: [] as string[],
  };
  const srv = await startFakeHttp(async (req, res) => {
    state.calls.push(`${req.method} ${req.url}`);
    state.authorizations.push(req.headers.authorization);
    const raw = await readBody(req);
    if (req.method === 'GET' && req.url === '/health') {
      return state.health === 'ok'
        ? sendJson(res, 200, { status: 'ok' })
        : sendJson(res, 503, { error: { code: 503, message: 'Loading model', type: 'unavailable_error' } });
    }
    if (req.method === 'GET' && req.url === '/slots') {
      return sendJson(res, 200, [{ id: 0, is_processing: state.slotBusy }]);
    }
    if (req.method === 'POST' && req.url === '/v1/chat/completions') {
      let body: Record<string, unknown> = {};
      try {
        body = JSON.parse(raw) as Record<string, unknown>;
      } catch {
        body = {};
      }
      state.bodies.push(body);
      const rejected = state.rejectFields.find((f) => f in body);
      if (rejected) {
        return sendJson(res, 400, { error: { code: 400, message: `Unsupported param: ${rejected}`, type: 'invalid_request_error' } });
      }
      return sendJson(res, 200, {
        choices: [
          {
            message: {
              role: 'assistant',
              content: state.content,
              ...(state.reasoning ? { reasoning_content: state.reasoning } : {}),
            },
          },
        ],
      });
    }
    return sendJson(res, 404, { error: 'not found' });
  }, host);
  return Object.assign(state, srv);
}
