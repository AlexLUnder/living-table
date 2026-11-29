import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { loginDmLoopback, startCaptureServer, startServer, type CaptureServer, type TestServer } from './helpers.ts';

const FAKE_KEY = 'sk-FAKE-0000000000000000';

let srv: TestServer;
let storedHost: CaptureServer; // URL X: quello per cui il DM ha inserito la chiave
let otherHost: CaptureServer; // URL diverso, mai autorizzato a ricevere la chiave
let dm: string; // cookie della sessione DM (loopback, senza DM_PIN)

before(async () => {
  [srv, storedHost, otherHost] = await Promise.all([startServer(), startCaptureServer(), startCaptureServer()]);
  dm = await loginDmLoopback(srv.baseUrl);
});

after(async () => {
  await Promise.all([srv?.stop(), storedHost?.close(), otherHost?.close()]);
});

function sawFakeKey(c: CaptureServer): boolean {
  return c.requests.some((r) => (r.authorization ?? '').includes(FAKE_KEY));
}

async function putSettings(body: Record<string, unknown>) {
  const res = await fetch(`${srv.baseUrl}/api/ai/settings`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Cookie: dm },
    body: JSON.stringify(body),
  });
  assert.equal(res.status, 200);
  return (await res.json()) as { settings: Record<string, unknown> };
}

async function testConnection(body: Record<string, unknown>) {
  const res = await fetch(`${srv.baseUrl}/api/ai/settings/test`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: dm },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

test('la chiave salvata viene usata per l URL salvato', async () => {
  await putSettings({
    llmProvider: 'cloud',
    cloudLlmBaseUrl: storedHost.url,
    cloudLlmFastModel: 'test-model',
    cloudLlmApiKey: FAKE_KEY,
  });
  const out = await testConnection({ cloudLlmBaseUrl: storedHost.url });
  assert.equal(out.status, 200);
  assert.equal(out.body.ok, true, JSON.stringify(out.body));
  assert.ok(sawFakeKey(storedHost), 'il provider salvato deve ricevere la chiave salvata');
});

test('GET /api/ai/settings non espone i primi caratteri della chiave', async () => {
  const res = await fetch(`${srv.baseUrl}/api/ai/settings`, { headers: { Cookie: dm } });
  const text = await res.text();
  const json = JSON.parse(text) as Record<string, unknown>;
  assert.equal(json.hasCloudLlmApiKey, true);
  assert.ok(!text.includes('sk-F'), 'nessun prefisso della chiave nella risposta');
  assert.ok(!text.includes(FAKE_KEY));
  assert.equal(String(json.cloudLlmApiKeyPreview).endsWith('0000'), true);
});

test('test connessione verso un altro URL senza chiave: la chiave salvata non viene inviata', async () => {
  const out = await testConnection({ llmProvider: 'cloud', cloudLlmBaseUrl: otherHost.url });
  assert.notEqual(out.status, 500);
  assert.equal(sawFakeKey(otherHost), false);
  assert.ok(!JSON.stringify(out.body).includes(FAKE_KEY));
});

test('test connessione verso un host remoto diverso senza chiave: 400', async () => {
  // 127.0.0.2:9 non viene mai contattato: la richiesta deve fermarsi con 400 prima.
  const out = await testConnection({ llmProvider: 'cloud', cloudLlmBaseUrl: 'http://127.0.0.2:9/v1' });
  assert.equal(out.status, 400);
  assert.match(String(out.body.error), /API key/);
});

test('test connessione verso un altro URL con chiave nella richiesta usa solo quella chiave', async () => {
  const before = otherHost.requests.length;
  await testConnection({ llmProvider: 'cloud', cloudLlmBaseUrl: otherHost.url, cloudLlmApiKey: 'sk-OTHER-1111' });
  const newReqs = otherHost.requests.slice(before);
  assert.ok(newReqs.length > 0);
  assert.ok(newReqs.every((r) => r.authorization === 'Bearer sk-OTHER-1111'));
  assert.equal(sawFakeKey(otherHost), false);
});

test('PUT con un nuovo URL senza chiave cancella la chiave salvata', async () => {
  // Anche immagini/STT/TTS senza chiave propria non devono ereditare la chiave LLM verso altri host.
  const saved = await putSettings({ cloudLlmBaseUrl: otherHost.url });
  assert.equal(saved.settings.hasCloudLlmApiKey, false);
  assert.equal(saved.settings.cloudLlmBaseUrl, otherHost.url);

  const out = await testConnection({});
  assert.notEqual(out.status, 500);
  assert.equal(sawFakeKey(otherHost), false, 'il nuovo host non deve mai ricevere la chiave');
});

test('gli errori upstream non vengono riflessi al client', async () => {
  const failing = await startCaptureServer({ status: 401, body: '{"error":"UPSTREAM-SECRET-DETAIL"}' });
  try {
    const out = await testConnection({ cloudLlmBaseUrl: failing.url, cloudLlmApiKey: 'sk-X-2222' });
    assert.equal(out.status, 200);
    assert.equal(out.body.ok, false);
    assert.ok(failing.requests.length > 0);
    const text = JSON.stringify(out.body);
    assert.ok(!text.includes('UPSTREAM-SECRET'), text);
    assert.ok(!text.includes('sk-X-2222'), text);
  } finally {
    await failing.close();
  }
});
