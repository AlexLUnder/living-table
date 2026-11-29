import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { getFirstCampaignId, startServer, type TestServer } from './helpers.ts';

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

  // Il limitatore è condiviso con il PIN globale delle impostazioni AI.
  const res = await fetch(`${srv.baseUrl}/api/ai/settings/test`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-dm-pin': PIN },
    body: '{}',
  });
  assert.equal(res.status, 429);
  assert.ok(res.headers.get('retry-after'));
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
