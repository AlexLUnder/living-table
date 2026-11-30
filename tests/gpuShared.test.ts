import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, test } from 'node:test';
import type { Socket } from 'socket.io-client';
import { startFakeImageWorker, startFakeOllama, type FakeImageWorker, type FakeOllama } from './gpuFakes.ts';
import {
  connectSocket,
  getFirstCampaignId,
  getJoinCode,
  joinTable,
  loginDmLoopback,
  requestFrom,
  startServer,
  type TestServer,
} from './helpers.ts';

// End-to-end: server reale, nodo GPU finto (worker immagini + Ollama pesante) e Ollama locale finto.
const HEAVY_MODEL = 'heavy-test:27b';
const FAST_MODEL = 'fast-test:4b';

interface GpuStatusPayload {
  status: string;
  fallback?: string | null;
  waitingJobs?: number;
  waitingMs?: number | null;
}

describe('nodo GPU condiviso con un altro programma (HTTP API)', () => {
  let srv: TestServer;
  let worker: FakeImageWorker;
  let heavy: FakeOllama;
  let fast: FakeOllama;
  let dm: string;
  let player: string;
  let tv: string;
  let campaignId: number;
  let socket: Socket;
  const statuses: GpuStatusPayload[] = [];

  const heavyWork = () => heavy.calls.filter((c) => c.startsWith('POST'));
  const unloads = () => worker.calls.filter((c) => c === 'POST /unload');

  before(async () => {
    [worker, heavy, fast] = await Promise.all([
      startFakeImageWorker(),
      startFakeOllama('heavy'),
      startFakeOllama('fast'),
    ]);
    srv = await startServer({
      AI_MODE: 'local',
      VISUAL_ADAPTER: 'http',
      FLUX_HTTP_URL: worker.url,
      OLLAMA_HEAVY_URL: heavy.url,
      OLLAMA_HEAVY_MODEL: HEAVY_MODEL,
      OLLAMA_FAST_URL: fast.url,
      OLLAMA_FAST_MODEL: FAST_MODEL,
      // 0.1 min = 6 s: abbastanza per annullare prima, abbastanza breve per il test del limite.
      GPU_BATCH_MAX_WAIT_MIN: '0.1',
    });
    dm = await loginDmLoopback(srv.baseUrl);
    campaignId = await getFirstCampaignId(srv.baseUrl);
    const code = await getJoinCode(srv.baseUrl, dm, campaignId);
    const snap = (await requestFrom(srv.baseUrl, `/api/campaigns/${campaignId}/state?role=dm`, { cookie: dm })).body as {
      characters: Array<{ id: number }>;
    };
    player = await joinTable(srv.baseUrl, { campaignId, joinCode: code, role: 'player', characterId: snap.characters[0].id });
    tv = await joinTable(srv.baseUrl, { campaignId, joinCode: code, role: 'tv' });
    socket = await connectSocket(srv.baseUrl, dm);
    socket.on('gpu:status', (p: GpuStatusPayload) => statuses.push(p));
  });

  after(async () => {
    socket?.disconnect();
    await srv?.stop();
    await Promise.all([worker?.close(), heavy?.close(), fast?.close()]);
  });

  beforeEach(() => {
    for (const s of [worker, heavy, fast]) s.calls.length = 0;
    worker.mode = 'busy';
    heavy.loaded = [];
    statuses.length = 0;
  });

  test('Whisper Cards dal vivo: modello locale subito, nessuna chiamata al modello pesante né /unload', async () => {
    fast.chatReply = JSON.stringify({
      cards: [
        {
          category: 'Ambientale',
          title: 'Local card',
          description: 'Fog rolls in.',
          dmNote: 'Raise the stakes.',
          linkedThread: '',
          suggestedSfx: 'heartbeat',
        },
      ],
    });
    const started = Date.now();
    const res = await requestFrom(srv.baseUrl, `/api/campaigns/${campaignId}/director/whispers`, {
      method: 'POST',
      cookie: dm,
    });
    const elapsed = Date.now() - started;
    assert.equal(res.status, 200);
    assert.ok(elapsed < 2000, `troppo lento: ${elapsed} ms`);
    const cards = res.body.cards as Array<{ title: string }>;
    assert.equal(cards[0].title, 'Local card');
    assert.ok(fast.calls.includes('POST /api/chat'));
    assert.deepEqual(heavyWork(), []);
    assert.deepEqual(unloads(), []);
    // Il pannello DM riceve lo stato "occupato da un altro programma: modello locale".
    const deadline = Date.now() + 2000;
    while (!statuses.some((s) => s.status === 'external_busy' && s.fallback === 'local') && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 20));
    }
    assert.ok(statuses.some((s) => s.status === 'external_busy' && s.fallback === 'local'), JSON.stringify(statuses));
  });

  test('Prep Studio: estrazione in attesa, annullabile solo dal DM (giocatore e TV 403)', async () => {
    const extract = requestFrom(srv.baseUrl, `/api/campaigns/${campaignId}/prep/extract`, {
      method: 'POST',
      cookie: dm,
      headers: { 'Accept-Language': 'en' },
      body: { title: 'Chapter One', text: 'The party reaches a fog-bound harbor where smugglers trade in secrets. '.repeat(4) },
    });
    const deadline = Date.now() + 4000;
    while (!statuses.some((s) => (s.waitingJobs ?? 0) > 0) && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 20));
    }
    assert.ok(statuses.some((s) => s.status === 'external_busy' && (s.waitingJobs ?? 0) === 1), JSON.stringify(statuses));

    for (const cookie of [player, tv]) {
      const denied = await requestFrom(srv.baseUrl, `/api/campaigns/${campaignId}/prep/cancel`, { method: 'POST', cookie });
      assert.equal(denied.status, 403);
    }
    const cancel = await requestFrom(srv.baseUrl, `/api/campaigns/${campaignId}/prep/cancel`, { method: 'POST', cookie: dm });
    assert.equal(cancel.status, 200);
    assert.equal(cancel.body.cancelled, 1);

    const res = await extract;
    assert.equal(res.status, 409);
    assert.equal(res.body.error, 'Cancelled by the DM');
    assert.deepEqual(heavyWork(), []);
    assert.deepEqual(unloads(), []);
  });

  test('Prep Studio con GPU_BATCH_MAX_WAIT_MIN: errore localizzato dopo il limite, nessun /unload', async () => {
    const started = Date.now();
    const res = await requestFrom(srv.baseUrl, `/api/campaigns/${campaignId}/prep/extract`, {
      method: 'POST',
      cookie: dm,
      headers: { 'Accept-Language': 'it' },
      body: { title: 'Capitolo Uno', text: 'Il gruppo raggiunge un porto avvolto nella nebbia dove i contrabbandieri commerciano segreti. '.repeat(3) },
    });
    assert.equal(res.status, 503);
    assert.match(String(res.body.error), /GPU.*altro programma.*0\.1 min/);
    assert.ok(Date.now() - started >= 5500);
    assert.deepEqual(heavyWork(), []);
    assert.deepEqual(unloads(), []);
  });
});
