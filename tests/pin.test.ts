import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { getFirstCampaignId, requestFrom, startServer, type TestServer } from './helpers.ts';

const PIN = '739146';
const started: TestServer[] = [];

after(async () => {
  await Promise.all(started.map((s) => s.stop()));
});

async function verify(srv: TestServer, campaignId: number, pin: string) {
  const res = await fetch(`${srv.baseUrl}/api/campaigns/${campaignId}/verify-dm`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pin }),
  });
  return { status: res.status, retryAfter: res.headers.get('retry-after'), body: (await res.json()) as { ok?: boolean } };
}

test('un server nuovo accetta il PIN corretto al primo tentativo', async () => {
  const srv = await startServer({ DM_PIN: PIN });
  started.push(srv);
  const campaignId = await getFirstCampaignId(srv.baseUrl);
  const out = await verify(srv, campaignId, PIN);
  assert.equal(out.status, 200);
  assert.equal(out.body.ok, true);
});

test('5 PIN errati bloccano l IP: anche il PIN corretto riceve 429 con Retry-After', async () => {
  const srv = await startServer({ DM_PIN: PIN });
  started.push(srv);
  const campaignId = await getFirstCampaignId(srv.baseUrl);
  for (let i = 0; i < 5; i++) {
    const out = await verify(srv, campaignId, String(100000 + i));
    assert.equal(out.status, 200);
    assert.equal(out.body.ok, false);
  }
  const locked = await verify(srv, campaignId, PIN);
  assert.equal(locked.status, 429);
  assert.ok(Number(locked.retryAfter) > 0 && Number(locked.retryAfter) <= 60);

  // I contatori sono separati: gli errori sul PIN campagna non bloccano il PIN globale delle impostazioni AI.
  const res = await fetch(`${srv.baseUrl}/api/ai/settings/test`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-dm-pin': PIN },
    body: '{}',
  });
  assert.equal(res.status, 200);
});

test('impostazioni AI: PIN globale errato = 403, corretto = 200', async () => {
  const srv = await startServer({ DM_PIN: PIN });
  started.push(srv);
  const bad = await fetch(`${srv.baseUrl}/api/ai/settings/test`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-dm-pin': '000000' },
    body: '{}',
  });
  assert.equal(bad.status, 403);
  const good = await fetch(`${srv.baseUrl}/api/ai/settings/test`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-dm-pin': PIN },
    body: '{}',
  });
  assert.equal(good.status, 200);
});

test('5 PIN globali errati bloccano l IP sulle impostazioni AI (429), ma non sul PIN campagna', async () => {
  const srv = await startServer({ DM_PIN: PIN });
  started.push(srv);
  const campaignId = await getFirstCampaignId(srv.baseUrl);
  for (let i = 0; i < 5; i++) {
    const bad = await requestFrom(srv.baseUrl, '/api/ai/settings/test', {
      method: 'POST',
      headers: { 'x-dm-pin': String(200000 + i) },
      body: {},
    });
    assert.equal(bad.status, 403);
  }
  const locked = await requestFrom(srv.baseUrl, '/api/ai/settings/test', {
    method: 'POST',
    headers: { 'x-dm-pin': PIN },
    body: {},
  });
  assert.equal(locked.status, 429);
  const campaign = await verify(srv, campaignId, PIN);
  assert.equal(campaign.status, 200);
  assert.equal(campaign.body.ok, true);
});

test('tetto globale superato da molti IP: il PIN corretto da un IP nuovo passa (rallentato, non 429)', async () => {
  const DELAY_MS = 300;
  const srv = await startServer({ DM_PIN: PIN, PIN_GLOBAL_CAP_DELAY_MS: String(DELAY_MS) });
  started.push(srv);
  const campaignId = await getFirstCampaignId(srv.baseUrl);

  // 7 indirizzi x 5 errori = 35 errori in meno di un minuto (tetto: 30), sia sul PIN globale sia su quello campagna.
  for (let host = 2; host <= 8; host++) {
    const localAddress = `127.0.0.${host}`;
    for (let i = 0; i < 5; i++) {
      const bad = await requestFrom(srv.baseUrl, '/api/ai/settings/test', {
        method: 'POST',
        localAddress,
        headers: { 'x-dm-pin': String(300000 + i) },
        body: {},
      });
      assert.equal(bad.status, 403);
      const badCampaign = await requestFrom(srv.baseUrl, `/api/campaigns/${campaignId}/verify-dm`, {
        method: 'POST',
        localAddress,
        body: { pin: String(300000 + i) },
      });
      assert.equal(badCampaign.status, 200);
      assert.equal(badCampaign.body.ok, false);
    }
  }

  // Ogni IP che ha sbagliato 5 volte resta bloccato.
  const stillLocked = await requestFrom(srv.baseUrl, '/api/ai/settings/test', {
    method: 'POST',
    localAddress: '127.0.0.2',
    headers: { 'x-dm-pin': PIN },
    body: {},
  });
  assert.equal(stillLocked.status, 429);

  // Un IP nuovo con il PIN giusto passa, con il ritardo fisso.
  const t0 = Date.now();
  const good = await requestFrom(srv.baseUrl, '/api/ai/settings/test', {
    method: 'POST',
    localAddress: '127.0.0.9',
    headers: { 'x-dm-pin': PIN },
    body: {},
  });
  assert.equal(good.status, 200, JSON.stringify(good.body));
  assert.ok(Date.now() - t0 >= DELAY_MS - 20, 'la verifica deve essere rallentata');

  const goodCampaign = await requestFrom(srv.baseUrl, `/api/campaigns/${campaignId}/verify-dm`, {
    method: 'POST',
    localAddress: '127.0.0.9',
    body: { pin: PIN },
  });
  assert.equal(goodCampaign.status, 200);
  assert.equal(goodCampaign.body.ok, true);

  // Un PIN errato da un IP nuovo riceve la risposta normale (403), non 429.
  const wrong = await requestFrom(srv.baseUrl, '/api/ai/settings/test', {
    method: 'POST',
    localAddress: '127.0.0.10',
    headers: { 'x-dm-pin': '999999' },
    body: {},
  });
  assert.equal(wrong.status, 403);
  assert.match(srv.output(), /verifiche PIN rallentate/);
});

test('avviso all avvio se DM_PIN è più corto di 8 caratteri', async () => {
  const srv = await startServer({ DM_PIN: PIN });
  started.push(srv);
  assert.match(srv.output(), /DM_PIN è più corto di 8 caratteri/);
});
