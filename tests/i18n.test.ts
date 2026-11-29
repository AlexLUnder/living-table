import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import type { Socket } from 'socket.io-client';
import { connectSocket, getFirstCampaignId, loginDmLoopback, startServer, type TestServer } from './helpers.ts';

interface CampaignJson {
  id: number;
  title: string;
  language: string;
}

interface SnapshotJson {
  campaign: CampaignJson;
  locations: Array<{ name: string }>;
  characters: Array<{ id: number; name: string }>;
  messages: Array<{ senderName: string; source: string; content: string }>;
}

/** Cookie della sessione DM (loopback, senza DM_PIN) per server di test. */
const dmCookies = new WeakMap<TestServer, string>();

async function startWithDm(env: Record<string, string> = {}): Promise<TestServer> {
  const srv = await startServer(env);
  dmCookies.set(srv, await loginDmLoopback(srv.baseUrl));
  return srv;
}

function dm(srv: TestServer): string {
  return dmCookies.get(srv) ?? '';
}

async function json<T>(res: Response): Promise<T> {
  return (await res.json()) as T;
}

function post(srv: TestServer, path: string, body: unknown, headers: Record<string, string> = {}): Promise<Response> {
  return fetch(`${srv.baseUrl}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: dm(srv), ...headers },
    body: JSON.stringify(body),
  });
}

function patch(srv: TestServer, path: string, body: unknown): Promise<Response> {
  return fetch(`${srv.baseUrl}${path}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: dm(srv) },
    body: JSON.stringify(body),
  });
}

async function snapshot(srv: TestServer, campaignId: number): Promise<SnapshotJson> {
  const res = await fetch(`${srv.baseUrl}/api/campaigns/${campaignId}/state?role=dm`, {
    headers: { Cookie: dm(srv) },
  });
  assert.equal(res.status, 200);
  return json<SnapshotJson>(res);
}

async function createCampaign(srv: TestServer, body: Record<string, unknown>): Promise<CampaignJson> {
  const res = await post(srv, '/api/campaigns', body);
  assert.equal(res.status, 200);
  return (await json<{ campaign: CampaignJson }>(res)).campaign;
}

/** Tira un dado via socket nella campagna indicata e restituisce il messaggio di chat risultante. */
async function rollDice(srv: TestServer, campaignId: number, command: string): Promise<{ content: string }> {
  const s: Socket = await connectSocket(srv.baseUrl, dm(srv));
  try {
    const presence = new Promise((resolve) => s.once('room:presence', resolve));
    s.emit('room:join', { campaignId, role: 'player', characterId: null, displayName: 'Tester' });
    await presence;
    const message = new Promise<{ content: string; source: string }>((resolve) =>
      s.on('chat:message', (m: { content: string; source: string }) => {
        if (m.source === 'dice') resolve(m);
      })
    );
    s.emit('chat:send', {
      campaignId,
      senderName: 'Tester',
      senderRole: 'player',
      characterId: null,
      content: command,
      source: 'chat',
    });
    return await message;
  } finally {
    s.disconnect();
  }
}

describe('DEFAULT_LANGUAGE predefinito (en)', () => {
  let srv: TestServer;

  before(async () => {
    srv = await startWithDm();
  });

  after(async () => {
    await srv?.stop();
  });

  test('un DB vuoto riceve la campagna demo in inglese', async () => {
    const id = await getFirstCampaignId(srv.baseUrl);
    const snap = await snapshot(srv, id);
    assert.equal(snap.campaign.language, 'en');
    assert.equal(snap.campaign.title, 'The Shadows of Valdris');
    assert.ok(snap.locations.some((l) => l.name === 'The Blind Raven Inn'));
    assert.ok(snap.characters.some((c) => c.name === 'Thorek Ironstone'));
    const welcome = snap.messages.find((m) => m.source === 'system');
    assert.equal(welcome?.senderName, 'System');
    assert.match(String(welcome?.content), /^Welcome to Valdris\./);
  });

  test('una campagna creata senza language usa DEFAULT_LANGUAGE', async () => {
    const camp = await createCampaign(srv, { title: 'Default Lang' });
    assert.equal(camp.language, 'en');
    const snap = await snapshot(srv, camp.id);
    assert.equal(snap.locations[0]?.name, 'Starting Point');
    assert.ok(snap.messages.some((m) => m.content === 'New campaign "Default Lang" has begun.'));
  });

  test('language esplicito: en e it nello snapshot, valore non valido rifiutato', async () => {
    const en = await createCampaign(srv, { title: 'English Run', language: 'en' });
    assert.equal((await snapshot(srv, en.id)).campaign.language, 'en');

    const it = await createCampaign(srv, { title: 'Campagna Italiana', language: 'it' });
    const itSnap = await snapshot(srv, it.id);
    assert.equal(itSnap.campaign.language, 'it');
    assert.equal(itSnap.locations[0]?.name, 'Punto di Partenza');
    assert.ok(itSnap.messages.some((m) => m.content === 'Nuova campagna "Campagna Italiana" avviata.'));

    for (const bad of ['fr', 'EN', '', 1, null]) {
      const res = await post(srv, '/api/campaigns', { title: 'Bad', language: bad });
      assert.equal(res.status, 400, `language=${JSON.stringify(bad)}`);
    }
  });

  test('PATCH cambia la lingua e rifiuta valori non validi', async () => {
    const camp = await createCampaign(srv, { title: 'Switcher', language: 'en' });
    const ok = await patch(srv, `/api/campaigns/${camp.id}`, { language: 'it' });
    assert.equal(ok.status, 200);
    assert.equal((await json<{ campaign: CampaignJson }>(ok)).campaign.language, 'it');
    assert.equal((await snapshot(srv, camp.id)).campaign.language, 'it');

    const bad = await patch(srv, `/api/campaigns/${camp.id}`, { language: 'de' });
    assert.equal(bad.status, 400);
    assert.equal((await snapshot(srv, camp.id)).campaign.language, 'it');

    const other = await patch(srv, `/api/campaigns/${camp.id}`, { title: 'Switcher 2' });
    assert.equal(other.status, 200);
    assert.equal((await snapshot(srv, camp.id)).campaign.language, 'it', 'un PATCH senza language la lascia invariata');
  });

  test('errori HTTP: inglese di default, italiano con Accept-Language: it-IT', async () => {
    const en = await fetch(`${srv.baseUrl}/api/campaigns/999999/state`, { headers: { Cookie: dm(srv) } });
    assert.equal(en.status, 404);
    assert.equal((await json<{ error: string }>(en)).error, 'Campaign not found');

    const it = await fetch(`${srv.baseUrl}/api/campaigns/999999/state`, {
      headers: { 'Accept-Language': 'it-IT,it;q=0.9,en;q=0.8', Cookie: dm(srv) },
    });
    assert.equal(it.status, 404);
    assert.equal((await json<{ error: string }>(it)).error, 'Campagna non trovata');

    const missing = await post(srv, '/api/campaigns', { title: '' }, { 'Accept-Language': 'en-GB' });
    assert.equal((await json<{ error: string }>(missing)).error, 'Missing title');

    const badJson = await fetch(`${srv.baseUrl}/api/campaigns`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Accept-Language': 'it' },
      body: '{non json',
    });
    assert.equal(badJson.status, 400);
    assert.equal((await json<{ error: string }>(badJson)).error, 'Richiesta non valida');
  });

  test('tiro di dado e messaggi di sistema nella lingua della campagna', async () => {
    const en = await createCampaign(srv, { title: 'Dice EN', language: 'en' });
    assert.match((await rollDice(srv, en.id, '/r 1d20+2')).content, /^Roll 1d20 \+ 2: \[\d+\] \+ 2 = \*\*\d+\*\*/);

    const it = await createCampaign(srv, { title: 'Dadi IT', language: 'it' });
    assert.match((await rollDice(srv, it.id, '/r 1d20+2')).content, /^Tiro 1d20 \+ 2: /);

    // Riposo breve: messaggio di sistema scritto dal server nella lingua della campagna (non della richiesta).
    const pcRes = await post(srv, `/api/campaigns/${en.id}/characters`, { name: 'Mira', race: 'Elf', charClass: 'Ranger' });
    const pc = (await json<{ character: { id: number } }>(pcRes)).character;
    await post(srv, `/api/characters/${pc.id}/rest`, { kind: 'short' }, { 'Accept-Language': 'it-IT' });
    const snap = await snapshot(srv, en.id);
    const rest = snap.messages.find((m) => m.content.startsWith('Mira '));
    assert.equal(rest?.senderName, 'System');
    assert.match(String(rest?.content), /^Mira finishes a Short Rest \(HP \d+\/\d+\)\.$/);
  });
});

describe('DEFAULT_LANGUAGE=it', () => {
  let srv: TestServer;

  before(async () => {
    srv = await startWithDm({ DEFAULT_LANGUAGE: 'it' });
  });

  after(async () => {
    await srv?.stop();
  });

  test('un DB vuoto riceve la campagna demo in italiano e le nuove campagne sono in italiano', async () => {
    const id = await getFirstCampaignId(srv.baseUrl);
    const snap = await snapshot(srv, id);
    assert.equal(snap.campaign.language, 'it');
    assert.equal(snap.campaign.title, 'Le Ombre di Valdris');
    assert.ok(snap.locations.some((l) => l.name === 'La Locanda del Corvo Cieco'));
    const welcome = snap.messages.find((m) => m.source === 'system');
    assert.equal(welcome?.senderName, 'Sistema');
    assert.match(String(welcome?.content), /^Benvenuti a Valdris\./);

    const camp = await createCampaign(srv, { title: 'Nuova' });
    assert.equal(camp.language, 'it');
  });
});
