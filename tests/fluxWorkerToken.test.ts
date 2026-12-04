import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, beforeEach, describe, test } from 'node:test';
import { startFakeImageWorker, startFakeOllama } from './gpuFakes.ts';

// Worker immagini finto che, come flux-worker/server.py con FLUX_WORKER_TOKEN, rifiuta senza token
// /generate e /unload: ogni chiamata del server al worker deve portare lo stesso Bearer.
const TOKEN = 'test-worker-token-1234';
const [worker, heavy, fast] = await Promise.all([
  startFakeImageWorker(undefined, '127.0.0.1', TOKEN),
  startFakeOllama('heavy'),
  startFakeOllama('fast'),
]);

// Le porte 3920-3990 sono condivise con altri processi locali: una richiesta estranea (es. `GET /`) può
// arrivare al worker finto. Le asserzioni contano solo le rotte che il server usa davvero.
const RELEVANT_PATHS = new Set(['/unload', '/generate', '/health']);
/** Voci di `calls`/`auth` ('METHOD /path ...') limitate a /unload, /generate e /health. */
const relevant = (entries: string[]) =>
  entries.filter((e) => RELEVANT_PATHS.has((e.split(' ')[1] ?? '').split('?')[0]));

const HEAVY_MODEL = 'heavy-test:27b';
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'living-table-flux-token-'));
process.chdir(tmpDir);
const CLOSED = 'http://127.0.0.1:9';
Object.assign(process.env, {
  DB_PATH: path.join(tmpDir, 'unit.db'),
  GENERATED_DIR: path.join(tmpDir, 'generated'),
  AUDIO_DIR: path.join(tmpDir, 'audio'),
  AI_MODE: 'local',
  VISUAL_ADAPTER: 'http',
  FLUX_HTTP_URL: worker.url,
  FLUX_WORKER_TOKEN: TOKEN,
  FLUX_RETRY_DELAYS_MS: '1',
  FLUX_UNLOAD_OLLAMA: 'true',
  OLLAMA_HEAVY_URL: heavy.url,
  OLLAMA_HEAVY_MODEL: HEAVY_MODEL,
  OLLAMA_FAST_URL: fast.url,
  OLLAMA_FAST_MODEL: 'fast-test:4b',
  WHISPER_URL: CLOSED,
  TTS_URL: CLOSED,
  CLOUD_LLM_BASE_URL: CLOSED,
  CLOUD_LLM_API_KEY: '',
  CLOUD_IMAGE_BASE_URL: CLOSED,
  CLOUD_IMAGE_API_KEY: '',
  CLOUD_STT_BASE_URL: CLOSED,
  CLOUD_STT_API_KEY: '',
  CLOUD_TTS_BASE_URL: CLOSED,
  CLOUD_TTS_API_KEY: '',
});
delete process.env.GPU_BATCH_MAX_WAIT_MIN;

const { GpuNodeArbiter, probeFluxState, safeUnloadFlux } = await import('../server/ai/gpuArbiter.ts');
const { chatJson } = await import('../server/ai/ollamaClient.ts');
const { generateSceneImage } = await import('../server/ai/visualAdapter.ts');

after(async () => {
  await Promise.all([worker.close(), heavy.close(), fast.close()]);
  process.chdir(os.tmpdir());
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

beforeEach(() => {
  worker.calls.length = 0;
  worker.auth.length = 0;
  worker.mode = 'idle';
  heavy.loaded = [];
  heavy.chatReply = '{"answer":"heavy"}';
});

describe('FLUX_WORKER_TOKEN on every call to the image worker', () => {
  test('the fake worker refuses /unload without the token (what happened before the fix)', async () => {
    const res = await fetch(`${worker.url}/unload`, { method: 'POST' });
    assert.equal(res.status, 401);
    assert.deepEqual(relevant(worker.auth), ['POST /unload refused']);
  });

  test('safeUnloadFlux sends the Bearer token', async () => {
    await safeUnloadFlux();
    assert.deepEqual(relevant(worker.auth), ['POST /unload authorized']);
  });

  test('the /health probe sends the Bearer token', async () => {
    worker.mode = 'busy';
    assert.equal(await probeFluxState(1000), 'busy');
    assert.deepEqual(relevant(worker.auth), ['GET /health authorized']);
  });

  test('/generate sends the Bearer token on every attempt', async () => {
    await generateSceneImage({
      campaignTitle: 'Test',
      stylePrompt: '',
      loraName: 'style',
      prompt: 'a quiet harbor at dusk',
      locationName: 'Harbor',
      mood: 'mystery',
      kind: 'scene',
    });
    const generates = relevant(worker.auth).filter((a) => a.startsWith('POST /generate'));
    assert.ok(generates.length >= 1);
    assert.deepEqual(new Set(generates), new Set(['POST /generate authorized']));
  });

  test('before the large LLM loads, the arbiter unloads FLUX with the token', async () => {
    const arbiter = new GpuNodeArbiter();
    const res = await arbiter.runHeavyLlm(() => chatJson<{ answer?: string }>('heavy', 'SYSTEM', 'USER'));
    assert.equal(res.usedTier, 'heavy');
    assert.ok(relevant(worker.calls).includes('POST /unload'));
    const auth = relevant(worker.auth);
    assert.ok(auth.length > 0);
    assert.deepEqual(new Set(auth.map((a) => a.split(' ').pop())), new Set(['authorized']));
  });
});
