import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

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

async function startOnce(extraEnv: Record<string, string>): Promise<TestServer | null> {
  const port = await pickPort();
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'living-table-test-'));
  const env: Record<string, string> = {
    PATH: process.env.PATH ?? '',
    NODE_ENV: 'test',
    PORT: String(port),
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

export async function startServer(extraEnv: Record<string, string> = {}): Promise<TestServer> {
  for (let attempt = 0; attempt < 5; attempt++) {
    const srv = await startOnce(extraEnv);
    if (srv) return srv;
  }
  throw new Error('Impossibile avviare il server di test (porte occupate)');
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

/** Richiesta JSON al server di test con un indirizzo sorgente scelto (es. 127.0.0.2). */
export function requestFrom(
  baseUrl: string,
  urlPath: string,
  opts: { method?: string; body?: unknown; headers?: Record<string, string>; localAddress?: string } = {}
): Promise<RawResponse> {
  const payload = opts.body === undefined ? undefined : JSON.stringify(opts.body);
  return new Promise((resolve, reject) => {
    const req = http.request(
      new URL(urlPath, baseUrl),
      {
        method: opts.method ?? 'GET',
        localAddress: opts.localAddress,
        headers: {
          ...(payload !== undefined ? { 'Content-Type': 'application/json' } : {}),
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
