import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, beforeEach, describe, test } from 'node:test';
import { startFakeImageWorker, startFakeOllama, type CallLog } from './gpuFakes.ts';

// Nodo GPU finto (worker immagini + Ollama pesante) e Ollama locale finto, tutti su 127.0.0.1:3920-3990.
// I moduli del server aprono il DB all'import: cartella temporanea, nessun .env, nessun host reale.
const log: CallLog = { entries: [] };
const [worker, heavy, fast] = await Promise.all([
  startFakeImageWorker(log),
  startFakeOllama('heavy', log),
  startFakeOllama('fast', log),
]);

const HEAVY_MODEL = 'heavy-test:27b';
const FAST_MODEL = 'fast-test:4b';
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'living-table-gpu-unit-'));
process.chdir(tmpDir);
const CLOSED = 'http://127.0.0.1:9';
Object.assign(process.env, {
  DB_PATH: path.join(tmpDir, 'unit.db'),
  GENERATED_DIR: path.join(tmpDir, 'generated'),
  AUDIO_DIR: path.join(tmpDir, 'audio'),
  AI_MODE: 'local',
  VISUAL_ADAPTER: 'http',
  FLUX_HTTP_URL: worker.url,
  FLUX_UNLOAD_OLLAMA: 'true',
  OLLAMA_HEAVY_URL: heavy.url,
  OLLAMA_HEAVY_MODEL: HEAVY_MODEL,
  OLLAMA_FAST_URL: fast.url,
  OLLAMA_FAST_MODEL: FAST_MODEL,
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

const {
  GpuNodeArbiter,
  GpuWaitCancelledError,
  GpuWaitTimeoutError,
  probeFluxState,
  probeOllamaState,
  runWithGpuBatchContext,
  sameOllamaModel,
} = await import('../server/ai/gpuArbiter.ts');
const { chatJson } = await import('../server/ai/ollamaClient.ts');
const { generateSceneImage } = await import('../server/ai/visualAdapter.ts');
const { tr } = await import('../server/i18n.ts');

after(async () => {
  await Promise.all([worker.close(), heavy.close(), fast.close()]);
  process.chdir(os.tmpdir());
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

type Arbiter = InstanceType<typeof GpuNodeArbiter>;

/** Arbitro con orologio finto: ogni attesa fa avanzare l'orologio senza aspettare davvero. */
function makeArbiter(opts: { maxWaitMs?: number; probeTimeoutMs?: number; heavyModel?: string } = {}) {
  const clock = { now: 1_000_000, sleeps: [] as number[] };
  const arbiter = new GpuNodeArbiter({
    probeFlux: () => probeFluxState(opts.probeTimeoutMs ?? 400),
    probeHeavyOllama: () => probeOllamaState(heavy.url, opts.probeTimeoutMs ?? 400),
    maxBatchWaitMs: () => opts.maxWaitMs ?? 0,
    ...(opts.heavyModel ? { heavyModel: () => opts.heavyModel as string } : {}),
    now: () => clock.now,
    sleep: async (ms: number, signal?: AbortSignal) => {
      if (signal?.aborted) throw new GpuWaitCancelledError();
      clock.sleeps.push(ms);
      clock.now += ms;
      await new Promise((r) => setTimeout(r, 5));
      if (signal?.aborted) throw new GpuWaitCancelledError();
    },
  });
  return { arbiter, clock };
}

const heavyCall = () =>
  chatJson<{ answer?: string }>('heavy', 'SYSTEM PROMPT', 'USER PROMPT');

const fluxCall = async () => {
  const res = await fetch(`${worker.url}/generate`, { method: 'POST', body: '{}' });
  return res.status;
};

const imageCall = () =>
  generateSceneImage({
    campaignTitle: 'Test',
    stylePrompt: '',
    loraName: '',
    prompt: 'a quiet harbor at dusk',
    locationName: 'Harbor',
    mood: 'mystery',
    kind: 'scene',
  });

function onlyUnloads(calls: string[]) {
  return calls.filter((c) => c === 'POST /unload');
}

function heavyGenerateCalls() {
  return heavy.calls.filter((c) => c.startsWith('POST /api/chat') || c.startsWith('POST /api/generate'));
}

async function waitFor(cond: () => boolean, timeoutMs = 5000) {
  const start = Date.now();
  while (!cond()) {
    if (Date.now() - start > timeoutMs) throw new Error('waitFor: timeout');
    await new Promise((r) => setTimeout(r, 10));
  }
}

function resetFakes() {
  log.entries.length = 0;
  for (const s of [worker, heavy, fast]) s.calls.length = 0;
  heavy.bodies.length = 0;
  fast.bodies.length = 0;
  worker.mode = 'idle';
  heavy.psMode = 'ok';
  heavy.loaded = [];
  fast.loaded = [];
  heavy.chatReply = '{"answer":"heavy"}';
  fast.chatReply = '{"answer":"fast"}';
}

beforeEach(resetFakes);

describe('sonde del nodo GPU', () => {
  test('timeout o 5xx del worker = occupato; connessione rifiutata = offline', async () => {
    worker.mode = 'hang';
    assert.equal(await probeFluxState(200), 'busy');
    worker.mode = 'error';
    assert.equal(await probeFluxState(400), 'busy');
    worker.mode = 'busy';
    assert.equal(await probeFluxState(400), 'busy');
    worker.mode = 'idle';
    assert.equal(await probeFluxState(400), 'idle');
    assert.equal(await probeFluxState(400, CLOSED), 'offline');
  });

  test('Ollama: timeout o 5xx = occupato; connessione rifiutata = offline', async () => {
    heavy.psMode = 'hang';
    assert.equal((await probeOllamaState(heavy.url, 200)).state, 'busy');
    heavy.psMode = 'error';
    assert.equal((await probeOllamaState(heavy.url, 400)).state, 'busy');
    heavy.psMode = 'ok';
    heavy.loaded = ['other:7b'];
    assert.deepEqual(await probeOllamaState(heavy.url, 400), { state: 'ok', models: ['other:7b'] });
    assert.equal((await probeOllamaState(CLOSED, 400)).state, 'offline');
  });
});

describe('worker immagini occupato da un altro programma', () => {
  test('gioco dal vivo: LLM sul modello locale subito, nessuna generazione pesante, nessun /unload', async () => {
    worker.mode = 'busy';
    const { arbiter } = makeArbiter();
    const statuses: Array<{ status: string; fallback: string | null }> = [];
    arbiter.on('status', (_s: string, info: { status: string; fallback: string | null }) => statuses.push(info));

    const started = Date.now();
    const res = await arbiter.runHeavyLlm(heavyCall);
    const elapsed = Date.now() - started;

    assert.ok(elapsed < 1500, `troppo lento: ${elapsed} ms`);
    assert.deepEqual(res.data, { answer: 'fast' });
    assert.equal(res.usedTier, 'fast');
    assert.equal(res.gpuFallback, true);
    assert.deepEqual(heavyGenerateCalls(), []);
    assert.deepEqual(onlyUnloads(worker.calls), []);
    // Stesso prompt sul modello locale.
    const sent = fast.bodies.find((b) => b.url === '/api/chat')?.body as { model: string; messages: Array<{ content: string }> };
    assert.equal(sent.model, FAST_MODEL);
    assert.equal(sent.messages[0].content, 'SYSTEM PROMPT');
    assert.equal(sent.messages[1].content, 'USER PROMPT');
    // Stato per il pannello DM: occupato da un altro programma, modello locale in uso.
    assert.equal(arbiter.getStatus(), 'external_busy');
    assert.equal(arbiter.getStatusInfo().fallback, 'local');
    assert.ok(statuses.some((s) => s.status === 'external_busy' && s.fallback === 'local'));
  });

  test('gioco dal vivo: immagine sul segnaposto, nessuna generazione né /unload sul worker', async () => {
    worker.mode = 'busy';
    heavy.loaded = [HEAVY_MODEL];
    const { arbiter } = makeArbiter();
    const url = await arbiter.runFluxJob(imageCall);
    assert.match(url, /^\/generated\/.+\.svg$/);
    assert.deepEqual(worker.calls.filter((c) => c.startsWith('POST')), []);
    assert.deepEqual(heavyGenerateCalls(), []);
  });

  test('batch: resta in coda (external_busy) senza /unload, poi parte quando il worker si libera', async () => {
    worker.mode = 'busy';
    const { arbiter, clock } = makeArbiter();
    const waits: Array<{ waiting: boolean; elapsedMs: number }> = [];
    const job = runWithGpuBatchContext({ onWait: (i) => waits.push(i) }, () =>
      arbiter.runHeavyLlm(heavyCall, { priority: 'low' })
    );

    await waitFor(() => clock.sleeps.length >= 4);
    assert.equal(arbiter.getStatus(), 'external_busy');
    assert.equal(arbiter.getStatusInfo().waitingJobs, 1);
    assert.ok((arbiter.getStatusInfo().waitingMs ?? 0) > 0);
    assert.deepEqual(onlyUnloads(worker.calls), []);
    assert.deepEqual(heavyGenerateCalls(), []);
    assert.deepEqual(fast.calls.filter((c) => c.startsWith('POST')), []);
    // Attesa crescente: 3 s, 4.5 s, ... fino a 15 s.
    assert.deepEqual(clock.sleeps.slice(0, 4), [3000, 4500, 6750, 10125]);
    assert.ok(waits.some((w) => w.waiting && w.elapsedMs > 0));

    worker.mode = 'idle';
    const res = await job;
    assert.deepEqual(res.data, { answer: 'heavy' });
    assert.equal(res.usedTier, 'heavy');
    // Il worker ora è libero: lo scaricamento per far posto al modello pesante è ammesso.
    assert.equal(onlyUnloads(worker.calls).length, 1);
    assert.ok(waits.some((w) => !w.waiting));
    assert.equal(arbiter.getStatus(), 'idle');
    assert.ok(Math.max(...clock.sleeps) <= 15_000);
  });

  test('batch con GPU_BATCH_MAX_WAIT_MIN: errore localizzato dopo il limite, mai /unload', async () => {
    worker.mode = 'busy';
    const { arbiter, clock } = makeArbiter({ maxWaitMs: 60_000 });
    const startedAt = clock.now;
    await assert.rejects(arbiter.runFluxJob(fluxCall, { priority: 'low' }), (err: unknown) => {
      assert.ok(err instanceof GpuWaitTimeoutError);
      assert.equal(err.minutes, 1);
      return true;
    });
    assert.ok(clock.now - startedAt >= 60_000);
    assert.deepEqual(worker.calls.filter((c) => c.startsWith('POST')), []);
    assert.deepEqual(heavyGenerateCalls(), []);
    assert.equal(arbiter.getStatusInfo().waitingJobs, 0);
    const it = tr('it', 'prep.gpuWaitTimeout', { minutes: 1 });
    const en = tr('en', 'prep.gpuWaitTimeout', { minutes: 1 });
    assert.match(it, /1 min/);
    assert.match(en, /1 min/);
    assert.notEqual(it, en);
  });

  test('batch annullato durante l’attesa: rifiuta con GpuWaitCancelledError, nessun lavoro sulla GPU', async () => {
    worker.mode = 'busy';
    const { arbiter, clock } = makeArbiter();
    const controller = new AbortController();
    const job = runWithGpuBatchContext({ signal: controller.signal }, () =>
      arbiter.runHeavyLlm(heavyCall, { priority: 'low' })
    );
    await waitFor(() => clock.sleeps.length >= 2);
    controller.abort();
    await assert.rejects(job, GpuWaitCancelledError);
    assert.deepEqual(onlyUnloads(worker.calls), []);
    assert.deepEqual(heavyGenerateCalls(), []);
    assert.equal(arbiter.getStatusInfo().waitingJobs, 0);
  });

  test('un lavoro dal vivo non resta dietro a un batch in attesa', async () => {
    worker.mode = 'busy';
    const { arbiter, clock } = makeArbiter();
    const controller = new AbortController();
    const batch = runWithGpuBatchContext({ signal: controller.signal }, () =>
      arbiter.runHeavyLlm(heavyCall, { priority: 'low' })
    );
    await waitFor(() => clock.sleeps.length >= 1);
    const res = await arbiter.runHeavyLlm(heavyCall);
    assert.equal(res.gpuFallback, true);
    controller.abort();
    await assert.rejects(batch, GpuWaitCancelledError);
    assert.deepEqual(onlyUnloads(worker.calls), []);
  });

  test('sonda in timeout = occupato: ripiego dal vivo, nessun /unload', async () => {
    worker.mode = 'hang';
    const { arbiter } = makeArbiter({ probeTimeoutMs: 300 });
    const res = await arbiter.runHeavyLlm(heavyCall);
    assert.equal(res.gpuFallback, true);
    assert.deepEqual(onlyUnloads(worker.calls), []);
    assert.deepEqual(heavyGenerateCalls(), []);
  });

  test('worker spento (connessione rifiutata) = non disponibile: comportamento offline di sempre', async () => {
    const offline = new GpuNodeArbiter({
      probeFlux: () => probeFluxState(400, CLOSED),
      probeHeavyOllama: () => probeOllamaState(heavy.url, 400),
      now: () => 1_000_000,
    });
    const res = await offline.runHeavyLlm(heavyCall);
    assert.equal(res.usedTier, 'heavy');
    assert.equal(res.gpuFallback, undefined);
    assert.deepEqual(heavy.calls.filter((c) => c.startsWith('POST')), ['POST /api/chat']);
  });
});

describe('modello di un altro programma sull’Ollama pesante', () => {
  test('nessuno scaricamento; dal vivo ripiega, il batch aspetta', async () => {
    heavy.loaded = ['someone-else:13b'];
    const { arbiter, clock } = makeArbiter();

    const live = await arbiter.runHeavyLlm(heavyCall);
    assert.equal(live.gpuFallback, true);
    const liveImg = await arbiter.runFluxJob(imageCall);
    assert.match(liveImg, /\.svg$/);

    const batch = arbiter.runFluxJob(fluxCall, { priority: 'low' });
    await waitFor(() => clock.sleeps.length >= 3);
    assert.equal(arbiter.getStatus(), 'external_busy');
    assert.deepEqual(heavyGenerateCalls(), []);
    assert.deepEqual(worker.calls.filter((c) => c.startsWith('POST')), []);

    heavy.loaded = [];
    assert.equal(await batch, 200);
    assert.deepEqual(worker.calls.filter((c) => c.startsWith('POST')), ['POST /generate']);
    assert.deepEqual(heavyGenerateCalls(), []);
  });

  test('/api/ps che risponde 5xx = occupato', async () => {
    heavy.psMode = 'error';
    const { arbiter } = makeArbiter();
    const res = await arbiter.runHeavyLlm(heavyCall);
    assert.equal(res.gpuFallback, true);
    assert.deepEqual(heavyGenerateCalls(), []);
    assert.deepEqual(onlyUnloads(worker.calls), []);
  });
});

describe('nomi dei modelli Ollama: confronto esatto', () => {
  test('stesso nome, maiuscole e spazi ignorati', () => {
    assert.equal(sameOllamaModel('qwen3.8-unsloth:27b-ud-q4', 'qwen3.8-unsloth:27b-ud-q4'), true);
    assert.equal(sameOllamaModel('  Qwen3.8-Unsloth:27B-UD-Q4 ', 'qwen3.8-unsloth:27b-ud-q4'), true);
  });

  test('tag mancante = :latest', () => {
    assert.equal(sameOllamaModel('foo', 'foo:latest'), true);
    assert.equal(sameOllamaModel('FOO:Latest', 'foo'), true);
    assert.equal(sameOllamaModel('foo', 'foo:27b'), false);
  });

  test('un suffisso in più è un altro modello (niente prefissi)', () => {
    assert.equal(sameOllamaModel('qwen3.8-unsloth:27b-ud-q4-mtp', 'qwen3.8-unsloth:27b-ud-q4'), false);
    assert.equal(sameOllamaModel('qwen3.8-unsloth:27b-ud-q4', 'qwen3.8-unsloth:27b-ud-q4-mtp'), false);
    assert.equal(sameOllamaModel('foo:27b', 'foo:27b-x'), false);
    assert.equal(sameOllamaModel('foobar', 'foo'), false);
    assert.equal(sameOllamaModel('', ''), false);
  });

  test('nomi hf.co/... con tag di quantizzazione', () => {
    const hf = 'hf.co/unsloth/Qwen3.8-27B-GGUF:UD-Q4_K_M';
    assert.equal(sameOllamaModel(hf, 'hf.co/unsloth/qwen3.8-27b-gguf:ud-q4_k_m'), true);
    assert.equal(sameOllamaModel(hf, 'hf.co/unsloth/Qwen3.8-27B-GGUF:UD-Q4_K_XL'), false);
    assert.equal(sameOllamaModel('hf.co/unsloth/Qwen3.8-27B-GGUF', 'hf.co/unsloth/Qwen3.8-27B-GGUF:latest'), true);
    assert.equal(sameOllamaModel('hf.co/unsloth/Qwen3.8-27B-GGUF', hf), false);
  });
});

describe('modello con lo stesso prefisso di un altro programma', () => {
  const OURS = 'qwen3.8-unsloth:27b-ud-q4';
  const THEIRS = 'qwen3.8-unsloth:27b-ud-q4-mtp';

  test('dal vivo ripiega sul modello locale; il batch aspetta; nessuna generazione né scaricamento sul nodo GPU', async () => {
    heavy.loaded = [THEIRS];
    const { arbiter, clock } = makeArbiter({ heavyModel: OURS });

    const live = await arbiter.runHeavyLlm(heavyCall);
    assert.equal(live.gpuFallback, true);
    assert.equal(live.usedTier, 'fast');
    assert.deepEqual(live.data, { answer: 'fast' });
    assert.equal(arbiter.getStatus(), 'external_busy');

    const controller = new AbortController();
    const batch = runWithGpuBatchContext({ signal: controller.signal }, () =>
      arbiter.runHeavyLlm(heavyCall, { priority: 'low' })
    );
    await waitFor(() => clock.sleeps.length >= 3);
    assert.equal(arbiter.getStatusInfo().waitingJobs, 1);
    controller.abort();
    await assert.rejects(batch, GpuWaitCancelledError);

    assert.deepEqual(heavyGenerateCalls(), []);
    assert.deepEqual(onlyUnloads(worker.calls), []);
    assert.deepEqual(heavy.loaded, [THEIRS]);
  });
});

describe('nodo GPU non condiviso (sempre libero)', () => {
  // Sequenza del codice precedente (main) per LLM -> immagine -> LLM, per servizio.
  const EXPECTED_WORKER = ['GET /health', 'POST /unload', 'GET /health', 'POST /generate', 'GET /health', 'POST /unload'];
  const EXPECTED_HEAVY = [
    'GET /api/ps',
    'POST /api/chat',
    'GET /api/ps',
    'POST /api/generate keep_alive=0',
    'GET /api/ps',
    'POST /api/chat',
  ];

  async function runSequence(arbiter: Arbiter, priority: 'high' | 'low') {
    const a = await arbiter.runHeavyLlm(heavyCall, { priority });
    const b = await arbiter.runFluxJob(fluxCall, { priority });
    const c = await arbiter.runHeavyLlm(heavyCall, { priority });
    return [a, b, c] as const;
  }

  for (const priority of ['high', 'low'] as const) {
    test(`priorità ${priority}: stesse chiamate di prima, scaricamenti compresi`, async () => {
      const { arbiter, clock } = makeArbiter();
      const statuses: string[] = [];
      arbiter.on('status', (s: string) => statuses.push(s));
      const [a, b, c] = await runSequence(arbiter, priority);
      assert.equal(a.usedTier, 'heavy');
      assert.equal(b, 200);
      assert.equal(c.usedTier, 'heavy');
      assert.equal(a.gpuFallback, undefined);
      assert.deepEqual(worker.calls, EXPECTED_WORKER);
      assert.deepEqual(heavy.calls, EXPECTED_HEAVY);
      assert.deepEqual(fast.calls, []);
      assert.deepEqual(clock.sleeps, []);
      assert.ok(!statuses.includes('external_busy'));
      assert.deepEqual(
        statuses.filter((s) => s !== 'idle'),
        ['llm_busy', 'flux_busy', 'llm_busy']
      );
      assert.equal(arbiter.getStatus(), 'idle');
    });
  }
});
