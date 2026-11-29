import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';

// I moduli del server aprono il DB all'import: cartella temporanea, nessun .env, nessun host reale.
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'living-table-i18n-unit-'));
process.chdir(tmpDir);
const CLOSED = 'http://127.0.0.1:9';
Object.assign(process.env, {
  DB_PATH: path.join(tmpDir, 'unit.db'),
  GENERATED_DIR: path.join(tmpDir, 'generated'),
  AUDIO_DIR: path.join(tmpDir, 'audio'),
  AI_MODE: 'local',
  OLLAMA_FAST_URL: CLOSED,
  OLLAMA_HEAVY_URL: CLOSED,
  WHISPER_URL: CLOSED,
  TTS_URL: CLOSED,
  FLUX_HTTP_URL: CLOSED,
  CLOUD_LLM_API_KEY: '',
  CLOUD_STT_API_KEY: '',
  CLOUD_TTS_API_KEY: '',
  CLOUD_IMAGE_API_KEY: '',
});
delete process.env.TTS_VOICE_DEFAULT;
delete process.env.TTS_VOICE_DEFAULT_EN;

const { FAST_LOOP_PROMPTS } = await import('../server/ai/fastLoop.ts');
const { WHISPER_PROMPTS, BLIND_DROP_PROMPTS } = await import('../server/ai/director.ts');
const { buildRecapPrompt } = await import('../server/ai/recap.ts');
const { buildPrepExtractionPrompt, buildTranslationPrompt, defaultTargetLanguage } = await import(
  '../server/ai/prepExtractor.ts'
);
const { resolveLocalVoice, synthesizeSpeech } = await import('../server/tts/ttsClient.ts');
const { transcribeAudioBuffer } = await import('../server/stt/whisperClient.ts');
const { parseDiceCommand } = await import('../server/dice.ts');
const { reqLang, tr } = await import('../server/i18n.ts');

const realFetch = globalThis.fetch;
after(() => {
  globalThis.fetch = realFetch;
  process.chdir(os.tmpdir());
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

/** Schema JSON di un prompt: dal primo "{" a inizio riga fino all'ultima "}". */
function schemaOf(prompt: string): string {
  const start = prompt.indexOf('\n{');
  return start >= 0 ? prompt.slice(start, prompt.lastIndexOf('}') + 1) : '';
}

/** Chiavi JSON ("chiave":) presenti nello schema di un prompt. */
function jsonKeys(prompt: string): string[] {
  return Array.from(new Set(Array.from(schemaOf(prompt).matchAll(/"(\w+)"\s*:/g), (m) => m[1]))).sort();
}

/** Valori enum ("a|b|c") presenti nello schema di un prompt, esclusi i testi liberi. */
function enumValues(prompt: string): string[] {
  return Array.from(schemaOf(prompt).matchAll(/"([\w ]+(?:\|[\w .]+)+)"/g), (m) => m[1])
    .filter((v) => !/^(Comune|Common)\|/.test(v))
    .sort();
}

const glossary = { characters: 'Lyra', locations: '', npcs: '', monsters: '', items: '', threads: '', beats: '' };
const PROMPT_PAIRS: Array<[string, string, string]> = [
  ['fast loop', FAST_LOOP_PROMPTS.it, FAST_LOOP_PROMPTS.en],
  ['whisper cards', WHISPER_PROMPTS.it, WHISPER_PROMPTS.en],
  ['blind drop', BLIND_DROP_PROMPTS.it, BLIND_DROP_PROMPTS.en],
  ['recap', buildRecapPrompt(3, 'it'), buildRecapPrompt(3, 'en')],
  [
    'prep extractor',
    buildPrepExtractionPrompt('Italiano', glossary, 'it'),
    buildPrepExtractionPrompt('English', glossary, 'en'),
  ],
  ['translation', buildTranslationPrompt('Italiano', 'it'), buildTranslationPrompt('English', 'en')],
];

test('prompt AI: la versione inglese è in inglese, quella italiana in italiano', () => {
  for (const [name, it, en] of PROMPT_PAIRS) {
    assert.notEqual(it, en, name);
    assert.match(en, /\b(You are|Reply ONLY|Translate)\b/, `${name}: prompt inglese`);
    assert.doesNotMatch(en, /\b(Sei |Rispondi SOLO)/, `${name}: niente italiano nel prompt inglese`);
    assert.match(it, /\b(Sei |Rispondi SOLO)/, `${name}: prompt italiano invariato`);
  }
});

test('prompt AI: chiavi JSON ed enum identici tra le due lingue', () => {
  for (const [name, it, en] of PROMPT_PAIRS) {
    assert.deepEqual(jsonKeys(en), jsonKeys(it), `${name}: chiavi JSON`);
    assert.ok(jsonKeys(it).length > 0, `${name}: schema trovato`);
    assert.deepEqual(enumValues(en), enumValues(it), `${name}: enum`);
  }
});

test('prompt AI: il recap riceve il numero di sessione, l estrattore la lingua di destinazione', () => {
  assert.match(buildRecapPrompt(7, 'en'), /Session 7/);
  assert.match(buildPrepExtractionPrompt('English', glossary, 'en'), /"English"/);
  assert.equal(defaultTargetLanguage('en'), 'English');
  assert.equal(defaultTargetLanguage('it'), 'Italiano');
});

test('TTS: voci Piper locali per lingua', () => {
  assert.equal(resolveLocalVoice('narrator', 'it'), 'it_IT-paola-medium');
  assert.equal(resolveLocalVoice('npc_male_deep', 'it'), 'it_IT-riccardo-x_low');
  assert.equal(resolveLocalVoice('narrator', 'en'), 'en_US-lessac-medium');
  assert.equal(resolveLocalVoice('npc_male_deep', 'en'), 'en_US-ryan-medium');
  assert.equal(resolveLocalVoice('npc_female', 'en'), 'en_US-amy-medium');
  assert.equal(resolveLocalVoice('npc_raspy', 'en'), 'en_GB-alan-medium');
  assert.equal(resolveLocalVoice('voce-sconosciuta', 'en'), 'en_US-lessac-medium');
  assert.equal(resolveLocalVoice('voce-sconosciuta'), 'it_IT-paola-medium');
});

test('TTS: synthesizeSpeech invia la voce della lingua della campagna', async () => {
  const voices: string[] = [];
  globalThis.fetch = (async (_url: unknown, init?: { body?: unknown }) => {
    voices.push(JSON.parse(String(init?.body)).voice);
    return new Response('no', { status: 503 });
  }) as typeof fetch;
  try {
    await synthesizeSpeech({ text: 'Hello', speakerName: 'Narrator', voiceId: 'npc_female', language: 'en' });
    await synthesizeSpeech({ text: 'Ciao', speakerName: 'Narratore', voiceId: 'npc_female', language: 'it' });
    await synthesizeSpeech({ text: 'Ciao', speakerName: 'Narratore', voiceId: 'npc_female' });
  } finally {
    globalThis.fetch = realFetch;
  }
  assert.deepEqual(voices, ['en_US-amy-medium', 'it_IT-paola-medium', 'it_IT-paola-medium']);
});

test('STT: la lingua inviata a Whisper è quella della campagna', async () => {
  const languages: string[] = [];
  globalThis.fetch = (async (_url: unknown, init?: { body?: unknown }) => {
    languages.push(String((init?.body as FormData).get('language')));
    return new Response(JSON.stringify({ text: 'ok' }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;
  try {
    const audio = Buffer.from('fake-audio');
    assert.equal((await transcribeAudioBuffer(audio, 'a.webm', 'audio/webm', 'en')).ok, true);
    assert.equal((await transcribeAudioBuffer(audio, 'a.webm', 'audio/webm', 'it')).ok, true);
    assert.equal((await transcribeAudioBuffer(audio)).ok, true);
  } finally {
    globalThis.fetch = realFetch;
  }
  assert.deepEqual(languages, ['en', 'it', 'it']);
});

test('dadi: testo del tiro nella lingua richiesta', () => {
  const en = parseDiceCommand('/r 1d20+3 advantage', 'en');
  assert.ok(en);
  assert.match(en.formatted, /^Roll 1d20 \+ 3 \[Advantage\]: /);
  const it = parseDiceCommand('/gm 2d6 - 1', 'it');
  assert.ok(it);
  assert.match(it.formatted, /^\[Segreto DM\] Tiro 2d6 - 1: /);
  assert.match(parseDiceCommand('/r d8')!.formatted, /^Tiro 1d8: /);
});

test('i18n: interpolazione e lingua della richiesta', () => {
  assert.equal(tr('en', 'rest.short', { name: 'Kael', hp: 5, maxHp: 27 }), 'Kael finishes a Short Rest (HP 5/27).');
  assert.equal(tr('it', 'err.campaignNotFound'), 'Campagna non trovata');
  assert.equal(reqLang({ headers: { 'accept-language': 'it-IT,it;q=0.9,en;q=0.8' } }), 'it');
  assert.equal(reqLang({ headers: { 'accept-language': 'en-US,it;q=0.5' } }), 'en');
  assert.equal(reqLang({ headers: {} }), 'en');
});
