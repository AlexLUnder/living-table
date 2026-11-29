import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { requestFrom, startCaptureServer, startServer, type CaptureServer, type TestServer } from './helpers.ts';

const PIN = 'Abc12345xyz';
const REMOTE = '127.0.0.2';

async function getSettings(srv: TestServer): Promise<Record<string, unknown>> {
  const res = await requestFrom(srv.baseUrl, '/api/ai/settings');
  assert.equal(res.status, 200);
  return res.body;
}

describe('senza DM_PIN', () => {
  let srv: TestServer;
  let capture: CaptureServer;

  before(async () => {
    [srv, capture] = await Promise.all([startServer(), startCaptureServer(undefined, REMOTE)]);
  });
  after(async () => {
    await Promise.all([srv?.stop(), capture?.close()]);
  });

  test('R1: "/localhost" nel percorso non rende locale un host remoto (400, nessuna richiesta inviata)', async () => {
    const bypassUrl = capture.url.replace(/\/v1$/, '/localhost');
    assert.match(bypassUrl, /^http:\/\/127\.0\.0\.2:\d+\/localhost$/);
    const res = await requestFrom(srv.baseUrl, '/api/ai/settings/test', {
      method: 'POST',
      body: { llmProvider: 'cloud', cloudLlmBaseUrl: bypassUrl },
    });
    assert.equal(res.status, 400, JSON.stringify(res.body));
    assert.match(String(res.body.error), /API key/);
    assert.equal(capture.requests.length, 0, 'il server di cattura non deve ricevere richieste');
  });

  test('PUT e test da un indirizzo non loopback: 403 e impostazioni invariate', async () => {
    const beforeSettings = await getSettings(srv);
    const put = await requestFrom(srv.baseUrl, '/api/ai/settings', {
      method: 'PUT',
      localAddress: REMOTE,
      body: { cloudLlmFastModel: 'modello-remoto', cloudLlmBaseUrl: 'http://127.0.0.2:9/v1' },
    });
    assert.equal(put.status, 403);
    assert.match(String(put.body.error), /DM_PIN/);
    assert.match(String(put.body.error), /\.env/);

    const t = await requestFrom(srv.baseUrl, '/api/ai/settings/test', {
      method: 'POST',
      localAddress: REMOTE,
      body: {},
    });
    assert.equal(t.status, 403);
    assert.match(String(t.body.error), /DM_PIN/);

    assert.deepEqual(await getSettings(srv), beforeSettings);
    assert.equal(capture.requests.length, 0);
  });

  test('una richiesta inoltrata da un proxy locale (X-Forwarded-For) non conta come loopback', async () => {
    const res = await requestFrom(srv.baseUrl, '/api/ai/settings/test', {
      method: 'POST',
      headers: { 'X-Forwarded-For': '203.0.113.9' },
      body: {},
    });
    assert.equal(res.status, 403);
  });

  test('PUT e test da 127.0.0.1 funzionano', async () => {
    const put = await requestFrom(srv.baseUrl, '/api/ai/settings', {
      method: 'PUT',
      body: { cloudLlmFastModel: 'modello-locale' },
    });
    assert.equal(put.status, 200, JSON.stringify(put.body));
    assert.equal((await getSettings(srv)).cloudLlmFastModel, 'modello-locale');

    const t = await requestFrom(srv.baseUrl, '/api/ai/settings/test', { method: 'POST', body: {} });
    assert.equal(t.status, 200, JSON.stringify(t.body));
  });
});

describe('con DM_PIN', () => {
  let srv: TestServer;

  before(async () => {
    srv = await startServer({ DM_PIN: PIN });
  });
  after(async () => {
    await srv?.stop();
  });

  test('da un indirizzo non loopback: PIN giusto = 200, senza PIN = 403', async () => {
    const without = await requestFrom(srv.baseUrl, '/api/ai/settings', {
      method: 'PUT',
      localAddress: REMOTE,
      body: { cloudLlmFastModel: 'senza-pin' },
    });
    assert.equal(without.status, 403);

    const withPin = await requestFrom(srv.baseUrl, '/api/ai/settings', {
      method: 'PUT',
      localAddress: REMOTE,
      headers: { 'x-dm-pin': PIN },
      body: { cloudLlmFastModel: 'con-pin' },
    });
    assert.equal(withPin.status, 200, JSON.stringify(withPin.body));
    assert.equal((await getSettings(srv)).cloudLlmFastModel, 'con-pin');

    const t = await requestFrom(srv.baseUrl, '/api/ai/settings/test', {
      method: 'POST',
      localAddress: REMOTE,
      headers: { 'x-dm-pin': PIN },
      body: {},
    });
    assert.equal(t.status, 200);
  });

  test('il PIN vale anche da loopback', async () => {
    const res = await requestFrom(srv.baseUrl, '/api/ai/settings/test', { method: 'POST', body: {} });
    assert.equal(res.status, 403);
  });

  test('PIN corto (< 8 caratteri) non genera avviso con un PIN lungo', () => {
    assert.ok(!srv.output().includes('più corto di 8 caratteri'));
  });
});
