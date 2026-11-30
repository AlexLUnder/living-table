import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { io, type Socket } from 'socket.io-client';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const serverEntry = path.join(repoRoot, 'server', 'index.ts');
const tsxLoader = pathToFileURL(path.join(repoRoot, 'node_modules', 'tsx', 'dist', 'loader.mjs')).href;
const CLOSED = 'http://127.0.0.1:9';

export interface TestServer {
  baseUrl: string;
  port: number;
  child: ChildProcess;
  tmpDir: string;
  output: () => string;
  exited: () => boolean;
  stop: () => Promise<void>;
}

function portIsFree(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.once('error', () => resolve(false));
    srv.listen(port, () => srv.close(() => resolve(true)));
  });
}

async function pickPort(): Promise<number> {
  const start = 3920 + Math.floor(Math.random() * 71);
  for (let i = 0; i < 71; i++) {
    const port = 3920 + ((start - 3920 + i) % 71);
    if (await portIsFree(port)) return port;
  }
  throw new Error('Nessuna porta libera in 3920-3990');
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function serverEnv(port: number, tmpDir: string, extraEnv: Record<string, string>): Record<string, string> {
  return {
    PATH: process.env.PATH ?? '',
    NODE_ENV: 'test',
    PORT: String(port),
    HOST: '127.0.0.1',
    DB_PATH: path.join(tmpDir, 'test.db'),
    GENERATED_DIR: path.join(tmpDir, 'generated'),
    AUDIO_DIR: path.join(tmpDir, 'audio'),
    AI_MODE: 'none',
    DM_PIN: '',
    OLLAMA_FAST_URL: CLOSED,
    OLLAMA_HEAVY_URL: CLOSED,
    WHISPER_URL: CLOSED,
    TTS_URL: CLOSED,
    FLUX_HTTP_URL: CLOSED,
    VISUAL_ADAPTER: 'mock',
    FLUX_SSH_HOST: '127.0.0.1',
    CLOUD_LLM_BASE_URL: CLOSED,
    CLOUD_LLM_API_KEY: '',
    CLOUD_IMAGE_BASE_URL: CLOSED,
    CLOUD_IMAGE_API_KEY: '',
    CLOUD_STT_BASE_URL: CLOSED,
    CLOUD_STT_API_KEY: '',
    CLOUD_TTS_BASE_URL: CLOSED,
    CLOUD_TTS_API_KEY: '',
    ...extraEnv,
  };
}

export interface StartOptions {
  /** Prepara la cartella temporanea prima dell'avvio (es. dist-client, cartelle per TMPDIR). */
  beforeStart?: (tmpDir: string) => void;
  /** Variabili d'ambiente che dipendono dalla cartella temporanea. */
  envFor?: (tmpDir: string) => Record<string, string>;
}

async function startOnce(extraEnv: Record<string, string>, opts: StartOptions = {}): Promise<TestServer | null> {
  const port = await pickPort();
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'living-table-test-'));
  opts.beforeStart?.(tmpDir);
  const env = serverEnv(port, tmpDir, { ...extraEnv, ...(opts.envFor?.(tmpDir) ?? {}) });
  // cwd = cartella temporanea: nessun .env del repo viene caricato da dotenv.
  const child = spawn(process.execPath, ['--import', tsxLoader, serverEntry], {
    cwd: tmpDir,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let out = '';
  let hasExited = false;
  child.stdout?.on('data', (d) => (out += d.toString()));
  child.stderr?.on('data', (d) => (out += d.toString()));
  child.on('exit', () => (hasExited = true));

  const baseUrl = `http://127.0.0.1:${port}`;
  const stop = async () => {
    if (!hasExited) {
      const done = new Promise<void>((r) => child.once('exit', () => r()));
      child.kill('SIGTERM');
      await Promise.race([done, sleep(5000)]);
      if (!hasExited) child.kill('SIGKILL');
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  };

  for (let i = 0; i < 150; i++) {
    if (hasExited) {
      if (out.includes('EADDRINUSE')) {
        fs.rmSync(tmpDir, { recursive: true, force: true });
        return null;
      }
      throw new Error(`Il server di test è terminato all'avvio:\n${out}`);
    }
    try {
      const res = await fetch(`${baseUrl}/api/campaigns`);
      if (res.ok && out.includes(`:${port}`)) {
        return { baseUrl, port, child, tmpDir, output: () => out, exited: () => hasExited, stop };
      }
    } catch {
      // non ancora pronto
    }
    await sleep(200);
  }
  await stop();
  throw new Error(`Timeout avvio server di test:\n${out}`);
}

export async function startServer(extraEnv: Record<string, string> = {}, opts: StartOptions = {}): Promise<TestServer> {
  for (let attempt = 0; attempt < 5; attempt++) {
    const srv = await startOnce(extraEnv, opts);
    if (srv) return srv;
  }
  throw new Error('Impossibile avviare il server di test (porte occupate)');
}

/** Avvia il server con una configurazione che deve farlo uscire all'avvio: ritorna codice di uscita e output. */
export async function runServerUntilExit(
  extraEnv: Record<string, string>,
  timeoutMs = 20_000
): Promise<{ code: number | null; output: string }> {
  const port = await pickPort();
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'living-table-test-'));
  const child = spawn(process.execPath, ['--import', tsxLoader, serverEntry], {
    cwd: tmpDir,
    env: serverEnv(port, tmpDir, extraEnv),
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let out = '';
  child.stdout?.on('data', (d) => (out += d.toString()));
  child.stderr?.on('data', (d) => (out += d.toString()));
  try {
    const code = await new Promise<number | null>((resolve) => {
      const timer = setTimeout(() => {
        child.kill('SIGKILL');
        resolve(null);
      }, timeoutMs);
      child.once('exit', (c) => {
        clearTimeout(timer);
        resolve(c);
      });
    });
    return { code, output: out };
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

/** Mette in ascolto un server su una porta libera in 3920-3990. */
async function listenInRange(srv: http.Server, host: string): Promise<void> {
  const start = Math.floor(Math.random() * 71);
  for (let i = 0; i < 71; i++) {
    const port = 3920 + ((start + i) % 71);
    const ok = await new Promise<boolean>((resolve) => {
      const onError = () => resolve(false);
      srv.once('error', onError);
      srv.listen(port, host, () => {
        srv.off('error', onError);
        resolve(true);
      });
    });
    if (ok) return;
  }
  throw new Error('Nessuna porta libera in 3920-3990 per il server di cattura');
}

export interface CaptureServer {
  url: string;
  requests: Array<{ method: string; url: string; authorization: string | undefined }>;
  close: () => Promise<void>;
}

/** Piccolo server HTTP locale che registra le richieste e risponde come un endpoint chat OpenAI-compatibile. */
export async function startCaptureServer(
  reply: { status: number; body: string } = {
    status: 200,
    body: JSON.stringify({ choices: [{ message: { content: '{"ok":true}' } }] }),
  },
  host = '127.0.0.1'
): Promise<CaptureServer> {
  const requests: CaptureServer['requests'] = [];
  const srv = http.createServer((req, res) => {
    requests.push({ method: req.method ?? '', url: req.url ?? '', authorization: req.headers.authorization });
    req.resume();
    req.on('end', () => {
      res.statusCode = reply.status;
      res.setHeader('Content-Type', 'application/json');
      res.end(reply.body);
    });
  });
  await listenInRange(srv, host);
  const addr = srv.address() as net.AddressInfo;
  return {
    url: `http://${host}:${addr.port}/v1`,
    requests,
    close: () => new Promise<void>((r) => srv.close(() => r())),
  };
}

export async function getFirstCampaignId(baseUrl: string): Promise<number> {
  const res = await fetch(`${baseUrl}/api/campaigns`);
  const body = (await res.json()) as unknown;
  const list = (Array.isArray(body) ? body : (body as { campaigns?: unknown[] }).campaigns ?? []) as Array<{
    id: number;
  }>;
  if (!list.length) throw new Error('Nessuna campagna seed');
  return list[0].id;
}

export interface RawResponse {
  status: number;
  headers: http.IncomingHttpHeaders;
  body: Record<string, unknown>;
}

/** Richiesta JSON al server di test con un indirizzo sorgente scelto (es. 127.0.0.2) e un cookie opzionale. */
export function requestFrom(
  baseUrl: string,
  urlPath: string,
  opts: { method?: string; body?: unknown; headers?: Record<string, string>; localAddress?: string; cookie?: string } = {}
): Promise<RawResponse> {
  const payload = opts.body === undefined ? undefined : JSON.stringify(opts.body);
  return new Promise((resolve, reject) => {
    const req = http.request(
      new URL(urlPath, baseUrl),
      {
        method: opts.method ?? 'GET',
        localAddress: opts.localAddress,
        headers: {
          // Content-Length esplicito: per DELETE Node non usa il chunked di default e il corpo
          // finirebbe interpretato come inizio della richiesta successiva sulla connessione keep-alive.
          ...(payload !== undefined
            ? { 'Content-Type': 'application/json', 'Content-Length': String(Buffer.byteLength(payload)) }
            : {}),
          ...(opts.cookie ? { Cookie: opts.cookie } : {}),
          ...(opts.headers ?? {}),
        },
      },
      (res) => {
        let text = '';
        res.setEncoding('utf8');
        res.on('data', (c) => (text += c));
        res.on('end', () => {
          let body: Record<string, unknown> = {};
          try {
            body = JSON.parse(text) as Record<string, unknown>;
          } catch {
            body = { raw: text };
          }
          resolve({ status: res.statusCode ?? 0, headers: res.headers, body });
        });
      }
    );
    req.on('error', reject);
    if (payload !== undefined) req.write(payload);
    req.end();
  });
}

// --- Sessioni ---

/** Estrae `lt_session=<valore>` da Set-Cookie (null se assente o se il cookie viene cancellato). */
export function sessionCookieFrom(headers: http.IncomingHttpHeaders | Headers): string | null {
  const raw =
    headers instanceof Headers
      ? headers.getSetCookie()
      : ((headers['set-cookie'] ?? []) as string[]);
  for (const line of raw) {
    const m = line.match(/^lt_session=([^;]*)/);
    if (m && m[1]) return `lt_session=${m[1]}`;
  }
  return null;
}

/** Sessione DM con il PIN globale (o senza PIN da loopback se `pin` è vuoto). Lancia un errore se fallisce. */
export async function loginDm(baseUrl: string, pin = '', localAddress?: string): Promise<string> {
  const res = await requestFrom(baseUrl, '/api/auth/dm', { method: 'POST', body: { pin }, localAddress });
  const cookie = sessionCookieFrom(res.headers);
  if (res.status !== 200 || !cookie) throw new Error(`login DM fallito: ${res.status} ${JSON.stringify(res.body)}`);
  return cookie;
}

/** Sessione DM da loopback senza DM_PIN. */
export function loginDmLoopback(baseUrl: string): Promise<string> {
  return loginDm(baseUrl, '');
}

/** Codice di accesso della campagna, letto dallo snapshot DM. */
export async function getJoinCode(baseUrl: string, dmCookie: string, campaignId: number): Promise<string> {
  const res = await requestFrom(baseUrl, `/api/campaigns/${campaignId}/state?role=dm`, { cookie: dmCookie });
  const code = (res.body.campaign as { joinCode?: string } | undefined)?.joinCode;
  if (!code) throw new Error(`joinCode assente: ${res.status}`);
  return code;
}

/** Sessione giocatore o TV con il codice di accesso. Lancia un errore se fallisce. */
export async function joinTable(
  baseUrl: string,
  opts: { campaignId: number; joinCode: string; role: 'player' | 'tv'; characterId?: number; localAddress?: string }
): Promise<string> {
  const res = await requestFrom(baseUrl, '/api/auth/join', {
    method: 'POST',
    localAddress: opts.localAddress,
    body: { campaignId: opts.campaignId, joinCode: opts.joinCode, role: opts.role, characterId: opts.characterId },
  });
  const cookie = sessionCookieFrom(res.headers);
  if (res.status !== 200 || !cookie) throw new Error(`join fallito: ${res.status} ${JSON.stringify(res.body)}`);
  return cookie;
}

/** Socket.IO verso il server di test, con il cookie di sessione nel handshake (se indicato). */
export function connectSocket(baseUrl: string, cookie?: string): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const s = io(baseUrl, {
      transports: ['websocket'],
      reconnection: false,
      forceNew: true,
      ...(cookie ? { extraHeaders: { Cookie: cookie } } : {}),
    });
    s.once('connect', () => resolve(s));
    s.once('connect_error', (err) => {
      s.close();
      reject(err);
    });
  });
}

export interface FakeHttpServer {
  url: string;
  close: () => Promise<void>;
}

/** Server HTTP finto su 127.0.0.x, porta libera in 3920-3990 (chiude anche le connessioni appese). */
export async function startFakeHttp(handler: http.RequestListener, host = '127.0.0.1'): Promise<FakeHttpServer> {
  const srv = http.createServer(handler);
  await listenInRange(srv, host);
  const addr = srv.address() as net.AddressInfo;
  return {
    url: `http://${host}:${addr.port}`,
    close: () =>
      new Promise<void>((r) => {
        srv.closeAllConnections();
        srv.close(() => r());
      }),
  };
}
