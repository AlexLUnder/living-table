import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { after, beforeEach, describe, test } from 'node:test';
import { startFakeImageWorker, startFakeLlmServer, startFakeOllama } from './gpuFakes.ts';
import { runServerUntilExit } from './helpers.ts';

// Modello pesante su un server locale OpenAI-compatibile (HEAVY_LLM_PROVIDER=openai, come llama-server con
// un solo slot), modello veloce sull'Ollama locale, worker immagini con i turni. Tutto su 127.0.0.1:3920-3990.
const [llm, worker, fast, heavyOllama] = await Promise.all([
  startFakeLlmServer(),
  startFakeImageWorker(),
  startFakeOllama('fast'),
  startFakeOllama('heavy-ollama'),
]);

const HEAVY_MODEL = 'qwen-test-unsloth';
const FAST_MODEL = 'fast-test:4b';
const CLOSED = 'http://127.0.0.1:9';
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'living-table-heavy-openai-'));
process.chdir(tmpDir);
Object.assign(process.env, {
  DB_PATH: path.join(tmpDir, 'unit.db'),
  GENERATED_DIR: path.join(tmpDir, 'generated'),
  AUDIO_DIR: path.join(tmpDir, 'audio'),
  AI_MODE: 'local',
  VISUAL_ADAPTER: 'http',
  FLUX_HTTP_URL: worker.url,
  FLUX_RETRY_DELAYS_MS: '50,50',
  FLUX_TURN_LIVE_WAIT_S: '2.5',
  HEAVY_LLM_PROVIDER: 'openai',
  HEAVY_LLM_BASE_URL: `${llm.url}/v1`,
  HEAVY_LLM_MODEL: HEAVY_MODEL,
  HEAVY_LLM_API_KEY: '',
  // Un Ollama "pesante" finto: con il provider openai non deve mai ricevere nulla.
  OLLAMA_HEAVY_URL: heavyOllama.url,
  OLLAMA_HEAVY_MODEL: 'heavy-ollama:27b',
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
delete process.env.HEAVY_LLM_SLOTS_URL;
delete process.env.HEAVY_LLM_HEALTH_URL;
delete process.env.OLLAMA_THINK;

const {
  GpuNodeArbiter,
  GpuWaitCancelledError,
  GpuWaitTimeoutError,
  probeFluxState,
  parseTurnWaitReason,
  probeHeavyServerState,
  runWithGpuBatchContext,
} = await import('../server/ai/gpuArbiter.ts');
const { chatJson, checkNodesHealth } = await import('../server/ai/ollamaClient.ts');
const { generateSceneImage } = await import('../server/ai/visualAdapter.ts');
const { config, parseHeavyLlm } = await import('../server/config.ts');

after(async () => {
  await Promise.all([llm.close(), worker.close(), fast.close(), heavyOllama.close()]);
  process.chdir(os.tmpdir());
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

/** PNG valido, non nero e oltre 12 KB (rumore casuale), come un'immagine vera del worker. */
function noisePngBase64(size = 96): string {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc32 = (buf: Buffer) => {
    let c = 0xffffffff;
    for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(td));
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  const rows: Buffer[] = [];
  for (let y = 0; y < size; y++) rows.push(Buffer.concat([Buffer.from([0]), crypto.randomBytes(size * 3)]));
  const png = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(Buffer.concat(rows))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
  return png.toString('base64');
}
const REAL_PNG = noisePngBase64();

/** Arbitro con orologio finto per le attese del batch; sonde vere verso i servizi finti. */
function makeArbiter(opts: { heavyServerUrl?: string } = {}) {
  const clock = { now: 1_000_000, sleeps: [] as number[] };
  const base = opts.heavyServerUrl;
  const arbiter = new GpuNodeArbiter({
    probeFlux: () => probeFluxState(400),
    ...(base
      ? { probeHeavyServer: () => probeHeavyServerState({ healthUrl: `${base}/health`, slotsUrl: `${base}/slots` }, 400) }
      : {}),
    maxBatchWaitMs: () => 0,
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

const heavyCall = () => chatJson<{ answer?: string }>('heavy', 'SYSTEM PROMPT', 'USER PROMPT');
const imageCall = () =>
  generateSceneImage({
    campaignTitle: 'Test',
    stylePrompt: '',
    loraName: '',
    prompt: 'a lantern-lit crypt entrance',
    locationName: 'Crypt',
    mood: 'mystery',
    kind: 'scene',
  });

const chatPosts = () => llm.calls.filter((c) => c === 'POST /v1/chat/completions');
const generatePosts = () => worker.calls.filter((c) => c === 'POST /generate');

async function waitFor(cond: () => boolean, timeoutMs = 5000) {
  const start = Date.now();
  while (!cond()) {
    if (Date.now() - start > timeoutMs) throw new Error('waitFor: timeout');
    await new Promise((r) => setTimeout(r, 10));
  }
}

/** Righe di console.info scritte durante `fn`. */
async function captureInfo<T>(fn: () => Promise<T>): Promise<{ result: T; lines: string[] }> {
  const lines: string[] = [];
  const original = console.info;
  console.info = (...args: unknown[]) => {
    lines.push(args.map(String).join(' '));
  };
  try {
    return { result: await fn(), lines };
  } finally {
    console.info = original;
  }
}

beforeEach(() => {
  for (const list of [llm.calls, llm.bodies, llm.authorizations, worker.calls, fast.calls, fast.bodies, heavyOllama.calls]) {
    list.length = 0;
  }
  llm.content = '{"answer":"heavy"}';
  llm.reasoning = '';
  llm.health = 'ok';
  llm.slotBusy = false;
  llm.rejectFields = [];
  worker.mode = 'idle';
  worker.turn503 = 0;
  worker.retryAfter = '1';
  worker.turnWait = '';
  worker.pngBase64 = REAL_PNG;
  fast.chatReply = '{"answer":"fast"}';
  config.heavyLlm.model = HEAVY_MODEL;
  config.ollamaSampling = { think: 'false', topK: 20, topP: 0.95 };
});

describe('HEAVY_LLM_PROVIDER=openai: requests', () => {
  test('heavy request: right model, response_format json_object, enable_thinking false, temperature, no top_k/top_p', async () => {
    assert.equal(config.heavyLlm.provider, 'openai');
    assert.equal(config.heavyLlm.slotsUrl, `${llm.url}/slots`);
    assert.equal(config.heavyLlm.healthUrl, `${llm.url}/health`);
    const res = await chatJson<{ answer: string }>('heavy', 'SYSTEM', 'USER', { temperature: 0.4 });
    assert.equal(res.usedTier, 'heavy');
    assert.deepEqual(res.data, { answer: 'heavy' });
    assert.equal(llm.bodies.length, 1);
    const body = llm.bodies[0];
    assert.equal(body.model, HEAVY_MODEL);
    assert.deepEqual(body.response_format, { type: 'json_object' });
    assert.deepEqual(body.chat_template_kwargs, { enable_thinking: false });
    assert.equal(body.temperature, 0.4);
    assert.equal(body.stream, false);
    for (const field of ['top_k', 'top_p', 'think', 'options', 'keep_alive', 'format']) {
      assert.equal(field in body, false, field);
    }
    assert.deepEqual(body.messages, [
      { role: 'system', content: 'SYSTEM' },
      { role: 'user', content: 'USER' },
    ]);
    assert.equal(llm.authorizations[0], undefined);
    // Nessuna chiamata all'Ollama pesante (né /api/ps, né keep_alive) e al modello veloce.
    assert.deepEqual(heavyOllama.calls, []);
    assert.deepEqual(fast.calls, []);
  });

  test('OLLAMA_THINK=true turns reasoning on, omit sends no chat_template_kwargs', async () => {
    config.ollamaSampling = { think: 'true', topK: 20, topP: 0.95 };
    await chatJson('heavy', 'S', 'U');
    config.ollamaSampling = { think: 'omit', topK: 20, topP: 0.95 };
    await chatJson('heavy', 'S', 'U');
    assert.deepEqual(llm.bodies[0].chat_template_kwargs, { enable_thinking: true });
    assert.equal('chat_template_kwargs' in llm.bodies[1], false);
  });

  test('reasoning_content is ignored and <think> blocks are stripped', async () => {
    llm.reasoning = 'I should answer with {"answer":"wrong"}';
    llm.content = '<think>{"answer":"wrong"}</think>{"answer":"heavy"}';
    const res = await chatJson<{ answer: string }>('heavy', 'S', 'U');
    assert.deepEqual(res.data, { answer: 'heavy' });
  });

  test('HEAVY_LLM_API_KEY goes out as a Bearer token on chat and probes', async () => {
    const saved = config.heavyLlm.apiKey;
    try {
      config.heavyLlm.apiKey = 'test-local-key';
      await chatJson('heavy', 'S', 'U');
      await probeHeavyServerState(config.heavyLlm, 400);
      assert.ok(llm.authorizations.length >= 3);
      assert.ok(llm.authorizations.every((a) => a === 'Bearer test-local-key'));
    } finally {
      config.heavyLlm.apiKey = saved;
    }
  });

  for (const field of ['chat_template_kwargs', 'response_format'] as const) {
    test(`400 on ${field}: one retry without it, remembered for the next requests`, async () => {
      config.heavyLlm.model = `${HEAVY_MODEL}-no-${field}`;
      llm.rejectFields = [field];
      const warned: string[] = [];
      const originalWarn = console.warn;
      console.warn = (...args: unknown[]) => void warned.push(args.map(String).join(' '));
      try {
        const first = await chatJson<{ answer: string }>('heavy', 'S', 'U');
        assert.equal(first.usedTier, 'heavy');
        assert.equal(llm.bodies.length, 2);
        assert.ok(field in llm.bodies[0]);
        assert.equal(field in llm.bodies[1], false);
        const other = field === 'response_format' ? 'chat_template_kwargs' : 'response_format';
        assert.ok(other in llm.bodies[1], `${other} still sent`);
        await chatJson('heavy', 'S', 'U');
        assert.equal(llm.bodies.length, 3);
        assert.equal(field in llm.bodies[2], false);
      } finally {
        console.warn = originalWarn;
      }
      assert.equal(warned.filter((w) => w.includes(`rejected ${field}`)).length, 1, warned.join('\n'));
      assert.deepEqual(fast.calls, []);
    });
  }

  test('both fields rejected: still answered by the heavy model', async () => {
    config.heavyLlm.model = `${HEAVY_MODEL}-strict`;
    llm.rejectFields = ['chat_template_kwargs', 'response_format'];
    const originalWarn = console.warn;
    console.warn = () => {};
    try {
      const res = await chatJson('heavy', 'S', 'U');
      assert.equal(res.usedTier, 'heavy');
    } finally {
      console.warn = originalWarn;
    }
    assert.equal(llm.bodies.length, 3);
    assert.deepEqual(Object.keys(llm.bodies[2]).filter((k) => k === 'chat_template_kwargs' || k === 'response_format'), []);
  });
});

describe('HEAVY_LLM_PROVIDER=openai: GPU arbiter', () => {
  test('probe: idle, slot busy, loading, refused', async () => {
    assert.deepEqual(await probeHeavyServerState(config.heavyLlm, 400), { state: 'idle', cause: 'ok' });
    llm.slotBusy = true;
    assert.deepEqual(await probeHeavyServerState(config.heavyLlm, 400), { state: 'busy', cause: 'slot-busy' });
    llm.slotBusy = false;
    llm.health = 'loading';
    assert.deepEqual(await probeHeavyServerState(config.heavyLlm, 400), { state: 'unavailable', cause: 'health-not-ok' });
    assert.deepEqual(
      await probeHeavyServerState({ healthUrl: `${CLOSED}/health`, slotsUrl: `${CLOSED}/slots` }, 400),
      { state: 'unavailable', cause: 'unreachable' }
    );
    // Senza URL degli slot: solo /health.
    llm.health = 'ok';
    llm.calls.length = 0;
    assert.equal((await probeHeavyServerState({ ...config.heavyLlm, slotsUrl: '' }, 400)).state, 'idle');
    assert.deepEqual(llm.calls, ['GET /health']);
  });

  test('server free: heavy call on the server, no Ollama unload or keep_alive', async () => {
    const { arbiter } = makeArbiter();
    const res = await arbiter.runHeavyLlm(heavyCall);
    assert.equal(res.usedTier, 'heavy');
    assert.equal(res.gpuFallback, undefined);
    assert.deepEqual(chatPosts(), ['POST /v1/chat/completions']);
    assert.deepEqual(heavyOllama.calls, []);
    assert.equal(arbiter.getStatus(), 'idle');
  });

  test('/slots busy: live falls back to the fast model at once, batch waits then runs', async () => {
    llm.slotBusy = true;
    const { arbiter, clock } = makeArbiter();
    const { result: live, lines } = await captureInfo(() => arbiter.runHeavyLlm(heavyCall));
    assert.equal(live.gpuFallback, true);
    assert.equal(live.usedTier, 'fast');
    assert.deepEqual(live.data, { answer: 'fast' });
    assert.deepEqual(chatPosts(), []);
    assert.equal(arbiter.getStatus(), 'external_busy');
    assert.equal(arbiter.getStatusInfo().fallback, 'local');
    assert.ok(
      lines.includes('[gpu] llm-job fallback: heavy LLM not available reason=llm-server-slot-busy (using the fast model)'),
      lines.join('\n')
    );
    const sent = fast.bodies.find((b) => b.url === '/api/chat')?.body as { model: string };
    assert.equal(sent.model, FAST_MODEL);

    const waits: Array<{ waiting: boolean; reason: string | null }> = [];
    const batch = runWithGpuBatchContext({ onWait: (i) => waits.push(i) }, () =>
      arbiter.runHeavyLlm(heavyCall, { priority: 'low' })
    );
    await waitFor(() => clock.sleeps.length >= 3);
    assert.deepEqual(chatPosts(), []);
    assert.equal(arbiter.getStatusInfo().waitingJobs, 1);
    assert.ok(waits.some((w) => w.waiting && w.reason === 'llm-server'));
    llm.slotBusy = false;
    const res = await batch;
    assert.equal(res.usedTier, 'heavy');
    assert.equal(res.gpuFallback, undefined);
    assert.deepEqual(chatPosts(), ['POST /v1/chat/completions']);
    assert.deepEqual(heavyOllama.calls, []);
  });

  test('server refused (image turn in progress): live falls back to the fast model', async () => {
    const { arbiter } = makeArbiter({ heavyServerUrl: CLOSED });
    const { result, lines } = await captureInfo(() => arbiter.runHeavyLlm(heavyCall));
    assert.equal(result.gpuFallback, true);
    assert.equal(result.usedTier, 'fast');
    assert.deepEqual(chatPosts(), []);
    assert.equal(arbiter.getStatus(), 'external_busy');
    assert.ok(lines.some((l) => l.includes('reason=llm-server-unreachable')), lines.join('\n'));
  });

  test('server loading (health 503): live falls back, batch waits; batch cancel works', async () => {
    llm.health = 'loading';
    const { arbiter, clock } = makeArbiter();
    assert.equal((await arbiter.runHeavyLlm(heavyCall)).gpuFallback, true);
    const controller = new AbortController();
    const batch = runWithGpuBatchContext({ signal: controller.signal }, () =>
      arbiter.runHeavyLlm(heavyCall, { priority: 'low' })
    );
    await waitFor(() => clock.sleeps.length >= 2);
    controller.abort();
    await assert.rejects(batch, GpuWaitCancelledError);
    assert.deepEqual(chatPosts(), []);
  });

  test('batch LLM after our own image: asks the worker to end its turn once', async () => {
    const { arbiter, clock } = makeArbiter();
    await captureInfo(() => arbiter.runFluxJob(imageCall, { priority: 'low' }));
    worker.calls.length = 0;
    llm.health = 'loading'; // the LLM server is still stopped or restarting
    const batch = arbiter.runHeavyLlm(heavyCall, { priority: 'low' });
    await waitFor(() => clock.sleeps.length >= 3);
    assert.deepEqual(worker.calls.filter((c) => c === 'POST /unload'), ['POST /unload']);
    llm.health = 'ok';
    assert.equal((await batch).usedTier, 'heavy');
  });

  test('image job: no Ollama probe or unload, the worker is just called', async () => {
    const { arbiter } = makeArbiter();
    const { result, lines } = await captureInfo(() => arbiter.runFluxJob(imageCall));
    assert.match(result, /^\/generated\/.+\.png$/);
    assert.deepEqual(generatePosts(), ['POST /generate']);
    assert.deepEqual(heavyOllama.calls, []);
    assert.deepEqual(llm.calls, []);
    assert.ok(lines.some((l) => l.startsWith('[gpu] image-job start:')), lines.join('\n'));
  });
});

describe('HEAVY_LLM_PROVIDER=openai: worker 503 + Retry-After while a turn is prepared', () => {
  test('live: waits up to FLUX_TURN_LIVE_WAIT_S, then placeholder and "busy with another program"', async () => {
    worker.turn503 = 100;
    const { arbiter } = makeArbiter();
    const started = Date.now();
    const { result, lines } = await captureInfo(() => arbiter.runFluxJob(imageCall));
    const elapsed = Date.now() - started;
    assert.match(result, /\.svg$/);
    assert.ok(elapsed >= 2400 && elapsed < 6000, `elapsed ${elapsed} ms`);
    // Retry-After 1 s: about one request per second for 2.5 s.
    assert.ok(generatePosts().length >= 3 && generatePosts().length <= 5, String(generatePosts().length));
    assert.equal(arbiter.getStatus(), 'external_busy');
    assert.equal(arbiter.getStatusInfo().fallback, 'local');
    assert.equal(lines.filter((l) => l.startsWith('[gpu] image-job wait: image worker is preparing a turn')).length, 1);
    assert.ok(
      lines.some((l) => /^\[gpu\] image-job placeholder: GPU node busy with another program reason=llm-turn-not-ready waited=\d+s$/.test(l)),
      lines.join('\n')
    );
  });

  test('live: the turn gets ready within the wait -> real image', async () => {
    worker.turn503 = 2;
    const { arbiter } = makeArbiter();
    const { result } = await captureInfo(() => arbiter.runFluxJob(imageCall));
    assert.match(result, /\.png$/);
    assert.equal(generatePosts().length, 3);
    assert.equal(arbiter.getStatusInfo().fallback, null);
  });

  test('batch: keeps retrying past the live limit, then renders', async () => {
    worker.turn503 = 4; // about 4 s of 503, more than FLUX_TURN_LIVE_WAIT_S
    const { arbiter } = makeArbiter();
    const waits: boolean[] = [];
    const { result } = await captureInfo(() =>
      runWithGpuBatchContext({ onWait: (i) => waits.push(i.waiting) }, () =>
        arbiter.runFluxJob(imageCall, { priority: 'low' })
      )
    );
    assert.match(result, /\.png$/);
    assert.equal(generatePosts().length, 5);
    assert.ok(waits.includes(true) && waits.at(-1) === false);
  });

  test('batch: GPU_BATCH_MAX_WAIT_MIN still applies', async () => {
    worker.turn503 = 100;
    process.env.GPU_BATCH_MAX_WAIT_MIN = String(1.5 / 60); // 1.5 s
    try {
      const { arbiter } = makeArbiter();
      await captureInfo(() =>
        assert.rejects(arbiter.runFluxJob(imageCall, { priority: 'low' }), GpuWaitTimeoutError)
      );
    } finally {
      delete process.env.GPU_BATCH_MAX_WAIT_MIN;
    }
    assert.ok(generatePosts().length >= 2);
  });
});

describe('HEAVY_LLM_PROVIDER=openai: worker 503 during the LLM share after a turn (X-Turn-Wait: cooldown)', () => {
  test('parseTurnWaitReason', () => {
    assert.equal(parseTurnWaitReason('cooldown'), 'cooldown');
    assert.equal(parseTurnWaitReason(' Preparing '), 'preparing');
    assert.equal(parseTurnWaitReason('restoring'), 'restoring');
    assert.equal(parseTurnWaitReason('something'), null);
    assert.equal(parseTurnWaitReason(null), null);
  });

  test('live: a Retry-After longer than FLUX_TURN_LIVE_WAIT_S gives the placeholder at once', async () => {
    worker.turn503 = 100;
    worker.retryAfter = '540';
    worker.turnWait = 'cooldown';
    const { arbiter } = makeArbiter();
    const started = Date.now();
    const { result, lines } = await captureInfo(() => arbiter.runFluxJob(imageCall));
    assert.match(result, /\.svg$/);
    assert.ok(Date.now() - started < 2000, `waited ${Date.now() - started} ms`);
    assert.equal(generatePosts().length, 1);
    assert.equal(arbiter.getStatus(), 'external_busy');
    assert.ok(lines.includes('[gpu] image-job wait reason=llm-turn-cooldown retry_after=540s'), lines.join('\n'));
    assert.ok(
      lines.some((l) => /^\[gpu\] image-job placeholder: .* reason=llm-turn-cooldown waited=\d+s$/.test(l)),
      lines.join('\n')
    );
  });

  test('live: a short cooldown is waited for, then the real image', async () => {
    worker.turn503 = 1;
    worker.retryAfter = '1';
    worker.turnWait = 'cooldown';
    const { arbiter } = makeArbiter();
    const { result, lines } = await captureInfo(() => arbiter.runFluxJob(imageCall));
    assert.match(result, /\.png$/);
    assert.equal(generatePosts().length, 2);
    assert.ok(lines.includes('[gpu] image-job wait reason=llm-turn-cooldown retry_after=1s'), lines.join('\n'));
  });

  test('batch: honours a Retry-After of minutes without asking the worker again, shows the waiting state, cancel works', async () => {
    worker.turn503 = 100;
    worker.retryAfter = '600';
    worker.turnWait = 'cooldown';
    const { arbiter } = makeArbiter();
    const waits: Array<{ waiting: boolean; reason: string | null }> = [];
    const controller = new AbortController();
    const { lines } = await captureInfo(async () => {
      const batch = runWithGpuBatchContext({ signal: controller.signal, onWait: (i) => waits.push(i) }, () =>
        arbiter.runFluxJob(imageCall, { priority: 'low' })
      );
      await waitFor(() => waits.length > 0);
      await new Promise((r) => setTimeout(r, 1500));
      // One request, then a quiet wait: no polling of the worker every second.
      assert.equal(generatePosts().length, 1);
      assert.ok(waits.every((w) => w.waiting && w.reason === 'llm-server'), JSON.stringify(waits));
      controller.abort();
      await assert.rejects(batch, GpuWaitCancelledError);
    });
    assert.ok(lines.includes('[gpu] image-job wait reason=llm-turn-cooldown retry_after=600s'), lines.join('\n'));
    assert.equal(generatePosts().length, 1);
  });

  test('batch: GPU_BATCH_MAX_WAIT_MIN still bounds a long Retry-After', async () => {
    worker.turn503 = 100;
    worker.retryAfter = '600';
    worker.turnWait = 'cooldown';
    process.env.GPU_BATCH_MAX_WAIT_MIN = String(1 / 60); // 1 s
    try {
      const { arbiter } = makeArbiter();
      const started = Date.now();
      await captureInfo(() =>
        assert.rejects(arbiter.runFluxJob(imageCall, { priority: 'low' }), GpuWaitTimeoutError)
      );
      assert.ok(Date.now() - started < 4000, `waited ${Date.now() - started} ms`);
    } finally {
      delete process.env.GPU_BATCH_MAX_WAIT_MIN;
    }
    assert.equal(generatePosts().length, 2);
  });
});

describe('HEAVY_LLM_PROVIDER=openai: health panel', () => {
  test('label shows the model and the provider; unavailable while the server is stopped', async () => {
    const ok = await checkNodesHealth('idle', 'en');
    assert.equal(ok.gpuNodeOllama.online, true);
    assert.equal(ok.gpuNodeOllama.label, `GPU node (${HEAVY_MODEL} · OpenAI-compatible server)`);
    llm.slotBusy = true;
    assert.equal((await checkNodesHealth('idle', 'en')).gpuNodeOllama.detail, 'Online · in use by another program');
    llm.health = 'loading';
    const down = await checkNodesHealth('idle', 'it');
    assert.equal(down.gpuNodeOllama.online, false);
    assert.match(down.gpuNodeOllama.label, /OpenAI-compatibile/);
    assert.deepEqual(heavyOllama.calls, []);
  });
});

describe('HEAVY_LLM_* configuration', () => {
  test('parseHeavyLlm: defaults, derived probe URLs, empty slots URL', () => {
    assert.deepEqual(parseHeavyLlm({}), {
      ok: true,
      value: { provider: 'ollama', baseUrl: '', model: '', apiKey: '', slotsUrl: '', healthUrl: '' },
    });
    assert.equal(parseHeavyLlm({ HEAVY_LLM_PROVIDER: 'Ollama' }).ok, true);
    assert.deepEqual(
      parseHeavyLlm({
        HEAVY_LLM_PROVIDER: 'openai',
        HEAVY_LLM_BASE_URL: 'http://gpu-node.local:11450/v1/',
        HEAVY_LLM_MODEL: ' qwen4-unsloth ',
      }),
      {
        ok: true,
        value: {
          provider: 'openai',
          baseUrl: 'http://gpu-node.local:11450/v1',
          model: 'qwen4-unsloth',
          apiKey: '',
          slotsUrl: 'http://gpu-node.local:11450/slots',
          healthUrl: 'http://gpu-node.local:11450/health',
        },
      }
    );
    const custom = parseHeavyLlm({
      HEAVY_LLM_PROVIDER: 'openai',
      HEAVY_LLM_BASE_URL: 'https://llm.example.test/v1',
      HEAVY_LLM_MODEL: 'm',
      HEAVY_LLM_SLOTS_URL: '',
      HEAVY_LLM_HEALTH_URL: 'https://llm.example.test/ready',
    });
    assert.ok(custom.ok);
    assert.equal(custom.value.slotsUrl, '');
    assert.equal(custom.value.healthUrl, 'https://llm.example.test/ready');
  });

  test('parseHeavyLlm: invalid values', () => {
    for (const env of [
      { HEAVY_LLM_PROVIDER: 'vllm' },
      { HEAVY_LLM_PROVIDER: 'openai', HEAVY_LLM_MODEL: 'm' },
      { HEAVY_LLM_PROVIDER: 'openai', HEAVY_LLM_BASE_URL: 'gpu-node:11450/v1', HEAVY_LLM_MODEL: 'm' },
      { HEAVY_LLM_PROVIDER: 'openai', HEAVY_LLM_BASE_URL: 'ftp://gpu-node/v1', HEAVY_LLM_MODEL: 'm' },
      { HEAVY_LLM_PROVIDER: 'openai', HEAVY_LLM_BASE_URL: 'http://gpu-node:11450/v1' },
      { HEAVY_LLM_PROVIDER: 'openai', HEAVY_LLM_BASE_URL: 'http://gpu-node:11450/v1', HEAVY_LLM_MODEL: 'm', HEAVY_LLM_SLOTS_URL: 'slots' },
      { HEAVY_LLM_PROVIDER: 'openai', HEAVY_LLM_BASE_URL: 'http://gpu-node:11450/v1', HEAVY_LLM_MODEL: 'm', HEAVY_LLM_HEALTH_URL: 'file:///x' },
    ]) {
      assert.equal(parseHeavyLlm(env).ok, false, JSON.stringify(env));
    }
  });

  const invalid: Array<Record<string, string>> = [
    { HEAVY_LLM_PROVIDER: 'llamacpp' },
    { HEAVY_LLM_PROVIDER: 'openai', HEAVY_LLM_MODEL: 'm' },
    { HEAVY_LLM_PROVIDER: 'openai', HEAVY_LLM_BASE_URL: 'http://127.0.0.1:9/v1' },
    { HEAVY_LLM_PROVIDER: 'openai', HEAVY_LLM_BASE_URL: 'http://127.0.0.1:9/v1', HEAVY_LLM_MODEL: 'm', HEAVY_LLM_SLOTS_URL: 'nope' },
  ];
  for (const env of invalid) {
    test(`${JSON.stringify(env)} -> exit 78`, async () => {
      const out = await runServerUntilExit(env);
      assert.equal(out.code, 78, out.output);
      assert.match(out.output, /HEAVY_LLM_/);
    });
  }
});
