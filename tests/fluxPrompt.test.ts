import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, beforeEach, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { startFakeImageWorker } from './gpuFakes.ts';

// Il worker FLUX rifiuta (400) i prompt oltre MAX_PROMPT_CHARS: il server non deve mai mandarne di
// più lunghi, qualunque sia la lunghezza della descrizione della scena.
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const worker = await startFakeImageWorker();

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'living-table-flux-prompt-'));
process.chdir(tmpDir);
const CLOSED = 'http://127.0.0.1:9';
Object.assign(process.env, {
  DB_PATH: path.join(tmpDir, 'unit.db'),
  GENERATED_DIR: path.join(tmpDir, 'generated'),
  AUDIO_DIR: path.join(tmpDir, 'audio'),
  AI_MODE: 'local',
  VISUAL_ADAPTER: 'http',
  FLUX_HTTP_URL: worker.url,
  FLUX_WORKER_TOKEN: '',
  FLUX_RETRY_DELAYS_MS: '1',
  OLLAMA_HEAVY_URL: CLOSED,
  OLLAMA_FAST_URL: CLOSED,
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

const { FLUX_MAX_PROMPT_CHARS, buildFluxPrompt, buildVisualPrompt, generateSceneImage, trimPromptAtWord } =
  await import('../server/ai/visualAdapter.ts');
type VisualGenRequest = Parameters<typeof buildVisualPrompt>[0];

after(async () => {
  await worker.close();
  process.chdir(os.tmpdir());
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

beforeEach(() => {
  worker.prompts.length = 0;
});

function request(prompt: string, kind: VisualGenRequest['kind'] = 'scene', stylePrompt = ''): VisualGenRequest {
  return { campaignTitle: 'Test', stylePrompt, loraName: '', prompt, locationName: 'Harbor', mood: 'mystery', kind };
}

const longScene = Array.from({ length: 3000 }, (_, i) => `harbor${i}`).join(' ');

describe('trimPromptAtWord', () => {
  test('leaves short text untouched', () => {
    assert.equal(trimPromptAtWord('a quiet harbor', 100), 'a quiet harbor');
    assert.equal(trimPromptAtWord('abc', 3), 'abc');
  });

  test('cuts at the last word boundary, never mid-word', () => {
    assert.equal(trimPromptAtWord('a quiet harbor at dusk', 12), 'a quiet');
    assert.equal(trimPromptAtWord('a quiet harbor at dusk', 14), 'a quiet harbor');
    assert.equal(trimPromptAtWord('a quiet harbor at dusk', 15), 'a quiet harbor');
  });

  test('hard cut when there is no space, without splitting a surrogate pair', () => {
    assert.equal(trimPromptAtWord('x'.repeat(50), 10), 'x'.repeat(10));
    assert.equal(trimPromptAtWord('abc😀def', 4), 'abc');
    assert.equal(trimPromptAtWord('anything', 0), '');
  });
});

describe('prompts sent to the FLUX worker', () => {
  test('the server limit matches MAX_PROMPT_CHARS in flux-worker/validation.py', () => {
    const src = fs.readFileSync(path.join(repoRoot, 'flux-worker', 'validation.py'), 'utf-8');
    const match = /^MAX_PROMPT_CHARS = (\d+)$/m.exec(src);
    assert.ok(match, 'MAX_PROMPT_CHARS not found in validation.py');
    assert.equal(FLUX_MAX_PROMPT_CHARS, Number(match[1]));
    assert.equal(FLUX_MAX_PROMPT_CHARS, 12000);
  });

  test('normal prompts are unchanged', () => {
    for (const kind of ['scene', 'map', 'standee', 'item', 'portrait'] as const) {
      const req = request('a quiet harbor at dusk', kind, 'oil painting');
      assert.equal(buildFluxPrompt(req), buildVisualPrompt(req));
    }
  });

  test('long scene descriptions are trimmed at a word boundary, fixed instructions kept', () => {
    for (const kind of ['scene', 'map', 'standee', 'item', 'portrait'] as const) {
      const req = request(longScene, kind, 'oil painting');
      assert.ok(buildVisualPrompt(req).length > FLUX_MAX_PROMPT_CHARS);
      const out = buildFluxPrompt(req);
      assert.ok(out.length <= FLUX_MAX_PROMPT_CHARS, `${kind}: ${out.length}`);
      assert.ok(out.length > FLUX_MAX_PROMPT_CHARS - 20, `${kind}: trimmed too much (${out.length})`);
      assert.match(out, /no watermark/);
      // Ogni parola della descrizione rimasta è intera.
      const words = out.match(/harbor\d+/g) ?? [];
      assert.ok(words.length > 0);
      words.forEach((w, i) => assert.equal(w, `harbor${i}`));
    }
    const scene = buildFluxPrompt(request(longScene, 'scene'));
    assert.ok(scene.endsWith('no watermark, no UI.'));
  });

  test('a huge style prompt alone is still capped', () => {
    const out = buildFluxPrompt(request('a quiet harbor', 'scene', longScene + ' ' + longScene));
    assert.ok(out.length <= FLUX_MAX_PROMPT_CHARS);
    assert.ok(out.length > FLUX_MAX_PROMPT_CHARS - 20);
    const words = out.split(' ');
    words.forEach((w, i) => assert.equal(w, `harbor${i}`));
  });

  test('generateSceneImage never posts a prompt over the limit', async () => {
    await generateSceneImage(request(longScene));
    assert.ok(worker.prompts.length >= 1);
    for (const p of worker.prompts) {
      assert.ok(p.length <= FLUX_MAX_PROMPT_CHARS, `prompt of ${p.length} characters sent`);
      assert.ok(p.startsWith('harbor0 harbor1 '));
    }
  });
});
