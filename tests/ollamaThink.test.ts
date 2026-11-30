import assert from 'node:assert/strict';
import fs from 'node:fs';
import type http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, beforeEach, describe, test } from 'node:test';
import { runServerUntilExit, startFakeHttp } from './helpers.ts';

// Ollama finto (veloce e pesante) su 127.0.0.1:3920-3990: registra i corpi di /api/chat e risponde secondo `mode`.
type Mode = 'ok' | 'rejectThink' | 'thinkBlock';
interface FakeChat {
  url: string;
  close: () => Promise<void>;
  mode: Mode;
  reply: string;
  bodies: Array<Record<string, unknown>>;
}

async function startFakeChat(): Promise<FakeChat> {
  const state = { mode: 'ok' as Mode, reply: '{"answer":"ok"}', bodies: [] as Array<Record<string, unknown>> };
  const srv = await startFakeHttp((req: http.IncomingMessage, res: http.ServerResponse) => {
    let raw = '';
    req.setEncoding('utf8');
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      const send = (status: number, body: unknown) => {
        res.statusCode = status;
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify(body));
      };
      if (req.method === 'GET') return send(200, { models: [] });
      const body = JSON.parse(raw || '{}') as Record<string, unknown>;
      state.bodies.push(body);
      if (state.mode === 'rejectThink' && 'think' in body) {
        return send(400, { error: `"${String(body.model)}" does not support thinking` });
      }
      if (state.mode === 'thinkBlock') {
        return send(200, {
          message: {
            role: 'assistant',
            thinking: 'Separate reasoning field {"answer":"wrong"}',
            content: '<think>The players want {"answer":"wrong"} so I will...</think>\n{"answer":"right"}',
          },
        });
      }
      return send(200, { message: { role: 'assistant', content: state.reply } });
    });
  });
  return Object.assign(state, srv);
}

const [heavy, fast] = await Promise.all([startFakeChat(), startFakeChat()]);
const HEAVY_MODEL = 'heavy-think:27b';
const FAST_MODEL = 'fast-think:4b';
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'living-table-think-unit-'));
process.chdir(tmpDir);
const CLOSED = 'http://127.0.0.1:9';
Object.assign(process.env, {
  DB_PATH: path.join(tmpDir, 'unit.db'),
  GENERATED_DIR: path.join(tmpDir, 'generated'),
  AUDIO_DIR: path.join(tmpDir, 'audio'),
  AI_MODE: 'local',
  VISUAL_ADAPTER: 'mock',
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
delete process.env.OLLAMA_THINK;
delete process.env.OLLAMA_TOP_K;
delete process.env.OLLAMA_TOP_P;
delete process.env.OLLAMA_HEAVY_KEEP_ALIVE;

const { config, parseOllamaKeepAlive, parseOllamaSampling } = await import('../server/config.ts');
const { chatJson, stripThinkBlocks } = await import('../server/ai/ollamaClient.ts');

after(async () => {
  await Promise.all([heavy.close(), fast.close()]);
  process.chdir(os.tmpdir());
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

beforeEach(() => {
  for (const f of [heavy, fast]) {
    f.mode = 'ok';
    f.reply = '{"answer":"ok"}';
    f.bodies.length = 0;
  }
  config.ollamaSampling = { think: 'false', topK: 20, topP: 0.95 };
});

describe('Ollama: think and sampling options', () => {
  test('heavy and fast requests carry think:false, top_k 20, top_p 0.95 and the temperature', async () => {
    assert.deepEqual(config.ollamaSampling, { think: 'false', topK: 20, topP: 0.95 });
    const h = await chatJson<{ answer: string }>('heavy', 'SYSTEM', 'USER');
    const f = await chatJson<{ answer: string }>('fast', 'SYSTEM', 'USER', { temperature: 0.3 });
    assert.equal(h.usedTier, 'heavy');
    assert.equal(f.usedTier, 'fast');
    for (const [srv, model, temperature] of [
      [heavy, HEAVY_MODEL, 0.65],
      [fast, FAST_MODEL, 0.3],
    ] as const) {
      assert.equal(srv.bodies.length, 1);
      const body = srv.bodies[0];
      assert.equal(body.model, model);
      assert.equal(body.think, false);
      assert.equal(body.format, 'json');
      assert.deepEqual(body.options, { top_k: 20, top_p: 0.95, temperature });
    }
    // keep_alive esplicito solo sul modello pesante.
    assert.equal(heavy.bodies[0].keep_alive, '5m');
    assert.equal('keep_alive' in fast.bodies[0], false);
  });

  test('OLLAMA_HEAVY_KEEP_ALIVE: the configured value goes out on every heavy request', async () => {
    const saved = config.ollamaHeavyKeepAlive;
    try {
      config.ollamaHeavyKeepAlive = { value: 600, ms: 600_000 };
      await chatJson('heavy', 'SYSTEM', 'USER');
      config.ollamaHeavyKeepAlive = { value: '1h30m', ms: 5_400_000 };
      await chatJson('heavy', 'SYSTEM', 'USER');
      assert.deepEqual(heavy.bodies.map((b) => b.keep_alive), [600, '1h30m']);
    } finally {
      config.ollamaHeavyKeepAlive = saved;
    }
  });

  test('parseOllamaKeepAlive: default, seconds, Ollama durations and invalid values', () => {
    assert.deepEqual(parseOllamaKeepAlive(undefined), { ok: true, value: { value: '5m', ms: 300_000 } });
    assert.deepEqual(parseOllamaKeepAlive('  '), { ok: true, value: { value: '5m', ms: 300_000 } });
    assert.deepEqual(parseOllamaKeepAlive('300'), { ok: true, value: { value: 300, ms: 300_000 } });
    assert.deepEqual(parseOllamaKeepAlive('0'), { ok: true, value: { value: 0, ms: 0 } });
    assert.deepEqual(parseOllamaKeepAlive(' 90s '), { ok: true, value: { value: '90s', ms: 90_000 } });
    assert.deepEqual(parseOllamaKeepAlive('1h30m'), { ok: true, value: { value: '1h30m', ms: 5_400_000 } });
    assert.deepEqual(parseOllamaKeepAlive('1.5h'), { ok: true, value: { value: '1.5h', ms: 5_400_000 } });
    assert.deepEqual(parseOllamaKeepAlive('1500ms'), { ok: true, value: { value: '1500ms', ms: 1500 } });
    for (const raw of ['-1', '-5m', '5 m', '5min', 'm', '1d', 'forever', '0x10', '5m-', '1e3']) {
      assert.equal(parseOllamaKeepAlive(raw).ok, false, raw);
    }
  });

  test('OLLAMA_THINK=true sends think:true; omit sends no think field', async () => {
    config.ollamaSampling = { think: 'true', topK: 40, topP: 0.9 };
    await chatJson('heavy', 'SYSTEM', 'USER');
    assert.equal(heavy.bodies[0].think, true);
    assert.deepEqual(heavy.bodies[0].options, { top_k: 40, top_p: 0.9, temperature: 0.65 });

    config.ollamaSampling = { think: 'omit', topK: 20, topP: 0.95 };
    await chatJson('heavy', 'SYSTEM', 'USER');
    assert.equal(heavy.bodies.length, 2);
    assert.equal('think' in heavy.bodies[1], false);
    assert.deepEqual(heavy.bodies[1].options, { top_k: 20, top_p: 0.95, temperature: 0.65 });
  });

  test('400 "does not support thinking": one retry without think, remembered for that model only', async () => {
    fast.mode = 'rejectThink';
    const res = await chatJson<{ answer: string }>('fast', 'SYSTEM', 'USER');
    assert.deepEqual(res.data, { answer: 'ok' });
    assert.equal(fast.bodies.length, 2, 'exactly one retry');
    assert.equal(fast.bodies[0].think, false);
    assert.equal('think' in fast.bodies[1], false);
    assert.deepEqual(fast.bodies[1].options, fast.bodies[0].options);
    assert.deepEqual(fast.bodies[1].messages, fast.bodies[0].messages);

    await chatJson('fast', 'SYSTEM', 'USER');
    assert.equal(fast.bodies.length, 3);
    assert.equal('think' in fast.bodies[2], false, 'the next request for that model omits think');

    // L'altro modello continua a ricevere think:false.
    await chatJson('heavy', 'SYSTEM', 'USER');
    assert.equal(heavy.bodies.length, 1);
    assert.equal(heavy.bodies[0].think, false);
  });

  test('a response with a <think> block and a thinking field parses to the right JSON', async () => {
    heavy.mode = 'thinkBlock';
    const res = await chatJson<{ answer: string }>('heavy', 'SYSTEM', 'USER');
    assert.equal(res.usedTier, 'heavy');
    assert.deepEqual(res.data, { answer: 'right' });
  });

  test('stripThinkBlocks drops closed, unopened and unclosed reasoning', () => {
    assert.equal(stripThinkBlocks('<think>a {"x":1}</think>{"y":2}'), '{"y":2}');
    assert.equal(stripThinkBlocks('<THINK>a</THINK> {"y":2} <think>b</think>'), '{"y":2}');
    assert.equal(stripThinkBlocks('reasoning {"x":1}</think>\n{"y":2}'), '{"y":2}');
    assert.equal(stripThinkBlocks('{"y":2}<think>never closed {"x":1}'), '{"y":2}');
    assert.equal(stripThinkBlocks('{"y":2}'), '{"y":2}');
  });

  test('parseOllamaSampling: defaults, valid and invalid values', () => {
    assert.deepEqual(parseOllamaSampling({}), { ok: true, value: { think: 'false', topK: 20, topP: 0.95 } });
    assert.deepEqual(parseOllamaSampling({ OLLAMA_THINK: ' Omit ', OLLAMA_TOP_K: '40', OLLAMA_TOP_P: '1' }), {
      ok: true,
      value: { think: 'omit', topK: 40, topP: 1 },
    });
    for (const env of [
      { OLLAMA_THINK: 'no' },
      { OLLAMA_THINK: '0' },
      { OLLAMA_TOP_K: '0' },
      { OLLAMA_TOP_K: '2.5' },
      { OLLAMA_TOP_K: '-1' },
      { OLLAMA_TOP_K: 'abc' },
      { OLLAMA_TOP_P: '0' },
      { OLLAMA_TOP_P: '1.01' },
      { OLLAMA_TOP_P: '0x1' },
      { OLLAMA_TOP_P: 'abc' },
    ]) {
      assert.equal(parseOllamaSampling(env).ok, false, JSON.stringify(env));
    }
  });
});

describe('Ollama: invalid env values stop the server', () => {
  const invalid: Array<Record<string, string>> = [
    { OLLAMA_THINK: 'maybe' },
    { OLLAMA_TOP_K: '0' },
    { OLLAMA_TOP_P: '1.5' },
    { OLLAMA_HEAVY_KEEP_ALIVE: '-1' },
    { OLLAMA_HEAVY_KEEP_ALIVE: 'forever' },
  ];
  for (const env of invalid) {
    test(`${JSON.stringify(env)} -> exit 78`, async () => {
      const out = await runServerUntilExit(env);
      assert.equal(out.code, 78, out.output);
      assert.match(out.output, new RegExp(Object.keys(env)[0]));
    });
  }
});
