import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';

// runtimeConfig importa db.ts, che apre il DB all'import: usa una cartella temporanea.
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'living-table-unit-'));
process.env.DB_PATH = path.join(tmpDir, 'unit.db');
process.env.GENERATED_DIR = path.join(tmpDir, 'generated');
process.env.AUDIO_DIR = path.join(tmpDir, 'audio');
process.env.AI_MODE = 'none';

const rc = await import('../server/ai/runtimeConfig.ts');

after(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

const KEY = 'sk-FAKE-0000000000000000';

function base(): ReturnType<typeof rc.getAiRuntimeSettings> {
  return {
    ...rc.getAiRuntimeSettings(),
    cloudLlmBaseUrl: 'https://llm.example.test/v1',
    cloudLlmApiKey: KEY,
    cloudImageBaseUrl: 'https://img.example.test/v1',
    cloudImageApiKey: 'sk-IMG-00000000000',
    cloudSttBaseUrl: 'https://llm.example.test/v1',
    cloudSttApiKey: '',
    cloudTtsBaseUrl: 'https://llm.example.test/v1',
    cloudTtsApiKey: 'sk-TTS-00000000000',
  };
}

test('mergeAiSettings: cambio URL senza nuova chiave cancella la chiave di quel provider', () => {
  const next = rc.mergeAiSettings(base(), {
    cloudLlmBaseUrl: 'https://evil.example.test/v1',
    cloudImageBaseUrl: 'https://evil.example.test/v1',
    cloudTtsBaseUrl: 'https://llm.example.test/v1/',
  });
  assert.equal(next.cloudLlmApiKey, '');
  assert.equal(next.cloudImageApiKey, '');
  // stesso URL (a meno della slash finale): chiave mantenuta
  assert.equal(next.cloudTtsApiKey, 'sk-TTS-00000000000');
});

test('mergeAiSettings: cambio URL con nuova chiave usa la nuova chiave', () => {
  const next = rc.mergeAiSettings(base(), { cloudLlmBaseUrl: 'https://other.example.test/v1', cloudLlmApiKey: 'sk-NEW-1234567890' });
  assert.equal(next.cloudLlmApiKey, 'sk-NEW-1234567890');
});

test('resolveEffectiveKey: il fallback sulla chiave LLM vale solo per lo stesso host', () => {
  const s = base();
  assert.equal(rc.resolveEffectiveKey('', s.cloudLlmApiKey, 'https://llm.example.test/v1', s.cloudLlmBaseUrl), KEY);
  assert.equal(rc.resolveEffectiveKey('', s.cloudLlmApiKey, 'https://evil.example.test/v1', s.cloudLlmBaseUrl), '');
  assert.equal(rc.resolveEffectiveKey('', s.cloudLlmApiKey, 'not a url', s.cloudLlmBaseUrl), '');
  assert.equal(rc.resolveEffectiveKey('sk-OWN', s.cloudLlmApiKey, 'https://evil.example.test/v1', s.cloudLlmBaseUrl), 'sk-OWN');
});

test('maskApiKey mostra al massimo le ultime 4 cifre', () => {
  assert.equal(rc.maskApiKey(KEY), '••••0000');
  assert.equal(rc.maskApiKey('short'), '••••');
  assert.equal(rc.maskApiKey(''), '');
});

test('nomi pubblici dei provider cloud: solo provider noti per nome host esatto, `custom` per il resto (B1)', () => {
  const cloud = (urls: Partial<Record<'llm' | 'image' | 'stt' | 'tts', string>>) => ({
    ...base(),
    aiMode: 'cloud' as const,
    llmProvider: urls.llm ? ('cloud' as const) : ('none' as const),
    imageProvider: urls.image ? ('cloud' as const) : ('mock' as const),
    sttProvider: urls.stt ? ('cloud' as const) : ('none' as const),
    ttsProvider: urls.tts ? ('cloud' as const) : ('browser' as const),
    cloudLlmBaseUrl: urls.llm ?? '',
    cloudImageBaseUrl: urls.image ?? '',
    cloudSttBaseUrl: urls.stt ?? '',
    cloudTtsBaseUrl: urls.tts ?? '',
  });
  assert.deepEqual(rc.getAiCloudProviderNames(cloud({ llm: 'https://generativelanguage.googleapis.com/v1beta/openai' })), ['Google Gemini']);
  assert.deepEqual(
    rc.getAiCloudProviderNames(
      cloud({ llm: 'https://api.openai.com/v1', image: 'https://api.openai.com/v1', stt: 'https://api.groq.com/openai/v1', tts: 'https://openrouter.ai/api/v1' })
    ),
    ['OpenAI', 'Groq', 'OpenRouter']
  );
  const custom = cloud({ llm: 'http://llm-interno.corp.example:8080/v1', stt: 'https://api.openai.com.evil.example/v1', tts: 'https://openai.com/v1' });
  assert.deepEqual(rc.getAiCloudProviderNames(custom), ['custom']);
  assert.ok(!JSON.stringify(rc.getAiCloudProviderNames(custom)).includes('corp.example'));
  // Il DM continua a vedere i nomi host veri.
  assert.deepEqual(rc.getAiCloudHosts(custom), ['llm-interno.corp.example', 'api.openai.com.evil.example', 'openai.com']);
  assert.deepEqual(rc.getAiCloudProviderNames({ ...custom, aiMode: 'none' }), []);
});
