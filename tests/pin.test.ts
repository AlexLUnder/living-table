import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { getFirstCampaignId, loginDm, requestFrom, startServer, type TestServer } from './helpers.ts';

// DM_PIN globale (almeno 8 caratteri) e PIN proprio della campagna (secondo lucchetto).
const PIN = '73914682';
const CAMPAIGN_PIN = '5521';
const started: TestServer[] = [];

after(async () => {
  await Promise.all(started.map((s) => s.stop()));
});

async function verify(srv: TestServer, cookie: string, campaignId: number, pin: string, localAddress?: string) {
  const res = await requestFrom(srv.baseUrl, `/api/campaigns/${campaignId}/verify-dm`, {
    method: 'POST',
    cookie,
    localAddress,
    body: { pin },
  });
  return { status: res.status, retryAfter: res.headers['retry-after'], body: res.body as { ok?: boolean } };
}

function dmLogin(srv: TestServer, pin: string, localAddress?: string) {
  return requestFrom(srv.baseUrl, '/api/auth/dm', { method: 'POST', body: { pin }, localAddress });
}

/** Avvia un server con DM_PIN e imposta il PIN proprio della prima campagna. */
async function startWithCampaignPin(extraEnv: Record<string, string> = {}) {
  const srv = await startServer({ DM_PIN: PIN, ...extraEnv });
  started.push(srv);
  const campaignId = await getFirstCampaignId(srv.baseUrl);
  const cookie = await loginDm(srv.baseUrl, PIN);
  const set = await requestFrom(srv.baseUrl, `/api/campaigns/${campaignId}`, {
    method: 'PATCH',
    cookie,
    body: { dmPin: CAMPAIGN_PIN },
  });
  assert.equal(set.status, 200, JSON.stringify(set.body));
  return { srv, campaignId, cookie };
}

test('un server nuovo accetta il PIN corretto al primo tentativo', async () => {
  const { srv, campaignId, cookie } = await startWithCampaignPin();
  const login = await dmLogin(srv, PIN);
  assert.equal(login.status, 200);
  const out = await verify(srv, cookie, campaignId, CAMPAIGN_PIN);
  assert.equal(out.status, 200);
  assert.equal(out.body.ok, true);
});

test('5 PIN errati bloccano l IP: anche il PIN corretto riceve 429 con Retry-After', async () => {
  const { srv, campaignId, cookie } = await startWithCampaignPin();
  for (let i = 0; i < 5; i++) {
    const out = await verify(srv, cookie, campaignId, String(100000 + i));
    assert.equal(out.status, 200);
    assert.equal(out.body.ok, false);
  }
  const locked = await verify(srv, cookie, campaignId, CAMPAIGN_PIN);
  assert.equal(locked.status, 429);
  assert.ok(Number(locked.retryAfter) > 0 && Number(locked.retryAfter) <= 60);

  // I contatori sono separati: gli errori sul PIN campagna non bloccano il PIN DM globale.
  const res = await dmLogin(srv, PIN);
  assert.equal(res.status, 200);
  const aiTest = await requestFrom(srv.baseUrl, '/api/ai/settings/test', { method: 'POST', cookie, body: {} });
  assert.equal(aiTest.status, 200);
});

test('impostazioni AI: PIN globale errato = rifiutato, corretto = 200', async () => {
  const srv = await startServer({ DM_PIN: PIN });
  started.push(srv);
  const bad = await dmLogin(srv, '00000000');
  assert.equal(bad.status, 401);
  assert.equal(bad.headers['set-cookie'], undefined, 'nessuna sessione con un PIN errato');
  const noSession = await requestFrom(srv.baseUrl, '/api/ai/settings/test', { method: 'POST', body: {} });
  assert.equal(noSession.status, 401);
  const cookie = await loginDm(srv.baseUrl, PIN);
  const good = await requestFrom(srv.baseUrl, '/api/ai/settings/test', { method: 'POST', cookie, body: {} });
  assert.equal(good.status, 200);
});

test('5 PIN globali errati bloccano l IP sul login DM (429), ma non sul PIN campagna', async () => {
  const { srv, campaignId, cookie } = await startWithCampaignPin();
  for (let i = 0; i < 5; i++) {
    const bad = await dmLogin(srv, String(20000000 + i));
    assert.equal(bad.status, 401);
  }
  const locked = await dmLogin(srv, PIN);
  assert.equal(locked.status, 429);
  const campaign = await verify(srv, cookie, campaignId, CAMPAIGN_PIN);
  assert.equal(campaign.status, 200);
  assert.equal(campaign.body.ok, true);
});

test('tetto globale superato da molti IP: il PIN corretto da un IP nuovo passa (rallentato, non 429)', async () => {
  const DELAY_MS = 150;
  const { srv, campaignId, cookie } = await startWithCampaignPin({ PIN_GLOBAL_CAP_DELAY_MS: String(DELAY_MS) });

  // 7 indirizzi x 5 errori = 35 errori in meno di un minuto (tetto: 30), sia sul PIN globale sia su quello campagna.
  for (let host = 2; host <= 8; host++) {
    const localAddress = `127.0.0.${host}`;
    for (let i = 0; i < 5; i++) {
      const bad = await dmLogin(srv, String(30000000 + i), localAddress);
      assert.equal(bad.status, 401);
      const badCampaign = await verify(srv, cookie, campaignId, String(300000 + i), localAddress);
      assert.equal(badCampaign.status, 200);
      assert.equal(badCampaign.body.ok, false);
    }
  }

  // Ogni IP che ha sbagliato 5 volte resta bloccato.
  const stillLocked = await dmLogin(srv, PIN, '127.0.0.2');
  assert.equal(stillLocked.status, 429);

  // Un IP nuovo con il PIN giusto passa, dopo il proprio turno nella coda seriale.
  const t0 = Date.now();
  const good = await dmLogin(srv, PIN, '127.0.0.9');
  assert.equal(good.status, 200, JSON.stringify(good.body));
  assert.ok(Date.now() - t0 >= DELAY_MS - 20, 'la verifica deve essere rallentata');

  const goodCampaign = await verify(srv, cookie, campaignId, CAMPAIGN_PIN, '127.0.0.9');
  assert.equal(goodCampaign.status, 200);
  assert.equal(goodCampaign.body.ok, true);

  // Un PIN errato da un IP nuovo riceve la risposta normale (401), non 429.
  const wrong = await dmLogin(srv, '99999999', '127.0.0.10');
  assert.equal(wrong.status, 401);
  assert.match(srv.output(), /verifiche PIN rallentate/);
});

test('avviso all avvio se DM_PIN è più corto di 8 caratteri (e il PIN viene ignorato)', async () => {
  const srv = await startServer({ DM_PIN: '739146' });
  started.push(srv);
  assert.match(srv.output(), /DM_PIN è più corto di 8 caratteri/);
  // Trattato come non impostato: niente login con quel PIN da un altro indirizzo.
  const remote = await dmLogin(srv, '739146', '127.0.0.2');
  assert.equal(remote.status, 403);
  assert.match(String(remote.body.error), /DM_PIN/);
});
