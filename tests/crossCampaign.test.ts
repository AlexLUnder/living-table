import assert from 'node:assert/strict';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { after, before, describe, test } from 'node:test';
import type { Socket } from 'socket.io-client';
import { ENTITY_ID_FIELDS } from '../server/authz.ts';
import {
  connectSocket,
  getFirstCampaignId,
  getJoinCode,
  joinTable,
  loginDmLoopback,
  requestFrom,
  sessionCookieFrom,
  startServer,
  type RawResponse,
  type TestServer,
} from './helpers.ts';

interface Snap {
  campaign: { id: number; joinCode?: string };
  characters: Array<{ id: number; name: string; inventory: string[] }>;
  npcs: Array<{ id: number; name: string }>;
  locations: Array<{ id: number }>;
  mapTokens: Array<{ id: number }>;
  campaignMonsters: Array<{ id: number; name: string }>;
  campaignItems: Array<{ id: number; name: string }>;
  entityRelations: Array<{ id: number }>;
  sessionPlanBeats: Array<{ id: number }>;
  plotThreads: Array<{ id: number; title: string }>;
  sacredRails: Array<{ id: number }>;
  sourceDocuments: Array<{ id: number }>;
  messages: Array<{ content: string }>;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Parti dello stato DM che una richiesta respinta non deve aver cambiato. */
function stableState(s: Snap): string {
  return JSON.stringify({
    characters: s.characters,
    npcs: s.npcs,
    locations: s.locations,
    mapTokens: s.mapTokens,
    campaignMonsters: s.campaignMonsters,
    campaignItems: s.campaignItems,
    entityRelations: s.entityRelations,
    sessionPlanBeats: s.sessionPlanBeats,
    plotThreads: s.plotThreads,
    sacredRails: s.sacredRails,
    sourceDocuments: s.sourceDocuments,
    messages: s.messages.length,
  });
}

describe('B1: id di un altra campagna (DM sbloccato solo sulla campagna A)', () => {
  let srv: TestServer;
  let owner: string; // DM che ha impostato i PIN: sbloccato su A e B
  let dm2: string; // DM sbloccato solo su A
  let A: number;
  let B: number;
  let snapA: Snap;
  let snapB: Snap;
  let ids: {
    pcB: number;
    npcB: number;
    monB: number;
    itemB: number;
    locB: number;
    tokB: number;
    beatB: number;
    threadB: number;
    railB: number;
    relB: number;
    docB: number;
    chunkB: number;
    locA: number;
    npcA: number;
    itemA: number;
  };
  const sockets: Socket[] = [];

  const api = (urlPath: string, opts: { method?: string; body?: unknown; cookie?: string } = {}) =>
    requestFrom(srv.baseUrl, urlPath, opts);
  const state = async (campaignId: number, cookie = owner) =>
    (await api(`/api/campaigns/${campaignId}/state?role=dm`, { cookie })).body as unknown as Snap;
  /** Esegue una richiesta DM e aggiorna il cookie se il server lo riemette. */
  const asOwner = async (urlPath: string, method: string, body?: unknown): Promise<RawResponse> => {
    const res = await api(urlPath, { method, body, cookie: owner });
    owner = sessionCookieFrom(res.headers) ?? owner;
    assert.ok(res.status < 300, `${method} ${urlPath} -> ${res.status} ${JSON.stringify(res.body)}`);
    return res;
  };

  before(async () => {
    srv = await startServer();
    owner = await loginDmLoopback(srv.baseUrl);
    A = await getFirstCampaignId(srv.baseUrl);
    B = ((await asOwner('/api/campaigns', 'POST', { title: 'Campagna B' })).body.campaign as { id: number }).id;

    // Contenuti della campagna B.
    await asOwner(`/api/campaigns/${B}/characters`, 'POST', { name: 'Eroe di B', race: 'Elf', charClass: 'Ranger' });
    await asOwner(`/api/campaigns/${B}/npcs`, 'POST', { name: 'Oste di B', role: 'Oste', secrets: 'segreto di B' });
    await asOwner(`/api/campaigns/${B}/prep/monsters`, 'POST', { name: 'Drago segreto di B', hp: 77, ac: 19 });
    await asOwner(`/api/campaigns/${B}/prep/items`, 'POST', { name: 'Gemma di B' });
    const locB = ((await asOwner(`/api/campaigns/${B}/locations`, 'POST', { name: 'Grotta di B' })).body.location as { id: number }).id;
    await asOwner(`/api/campaigns/${B}/tokens`, 'POST', { label: 'Token di B', locationId: locB });
    await asOwner(`/api/campaigns/${B}/prep/beats`, 'POST', { title: 'Scena di B' });
    await asOwner(`/api/campaigns/${B}/threads`, 'POST', { title: 'Trama di B' });
    await asOwner(`/api/campaigns/${B}/rails`, 'POST', { ruleText: 'Vincolo di B' });
    await asOwner(`/api/campaigns/${B}/prep/relations`, 'POST', { sourceName: 'Oste di B', targetName: 'Eroe di B' });
    await asOwner(`/api/campaigns/${B}/prep/documents`, 'POST', { title: 'Note di B', text: 'Capitolo uno. '.repeat(30) });
    await asOwner(`/api/campaigns/${A}/prep/items`, 'POST', { name: 'Spada di A' });

    // PIN di campagna su A e B (chi li imposta resta sbloccato su entrambe).
    await asOwner(`/api/campaigns/${A}`, 'PATCH', { dmPin: '4321' });
    await asOwner(`/api/campaigns/${B}`, 'PATCH', { dmPin: '8765' });

    // Secondo DM: sbloccato solo su A.
    dm2 = await loginDmLoopback(srv.baseUrl);
    const unlock = await api(`/api/campaigns/${A}/verify-dm`, { method: 'POST', cookie: dm2, body: { pin: '4321' } });
    assert.equal(unlock.body.ok, true);
    dm2 = sessionCookieFrom(unlock.headers)!;
    assert.equal((await api(`/api/campaigns/${A}/state?role=dm`, { cookie: dm2 })).status, 200);
    assert.equal((await api(`/api/campaigns/${B}/state?role=dm`, { cookie: dm2 })).status, 403);

    snapA = await state(A);
    snapB = await state(B);
    const chunks = (await api(`/api/prep/documents/${snapB.sourceDocuments[0].id}/chunks`, { cookie: owner })).body
      .chunks as Array<{ id: number }>;
    ids = {
      pcB: snapB.characters.find((c) => c.name === 'Eroe di B')!.id,
      npcB: (snapB.npcs as Array<{ id: number; name?: string }>).find((n) => n.name === 'Oste di B')!.id,
      monB: snapB.campaignMonsters.find((m) => m.name === 'Drago segreto di B')!.id,
      itemB: snapB.campaignItems.find((i) => i.name === 'Gemma di B')!.id,
      locB,
      tokB: (snapB.mapTokens as Array<{ id: number; label?: string }>).find((t) => t.label === 'Token di B')!.id,
      beatB: snapB.sessionPlanBeats[0].id,
      threadB: snapB.plotThreads.find((t) => t.title === 'Trama di B')!.id,
      railB: snapB.sacredRails[0].id,
      relB: snapB.entityRelations[0].id,
      docB: snapB.sourceDocuments[0].id,
      chunkB: chunks[0].id,
      locA: snapA.locations[0].id,
      npcA: snapA.npcs[0].id,
      itemA: snapA.campaignItems.find((i) => i.name === 'Spada di A')!.id,
    };
  });

  after(async () => {
    for (const s of sockets) s.disconnect();
    await srv?.stop();
  });

  test('caso provato 1: spawn di un mostro di B in A -> 403, nessun dato del mostro, nessun token', async () => {
    const before = await state(A);
    const res = await api(`/api/campaigns/${A}/prep/monsters/${ids.monB}/spawn`, { method: 'POST', cookie: dm2, body: {} });
    assert.equal(res.status, 403);
    const text = JSON.stringify(res.body);
    assert.ok(!text.includes('Drago') && !text.includes('77') && !text.includes('19'), text);
    assert.equal((await state(A)).mapTokens.length, before.mapTokens.length);
    // Anche un DM sbloccato su entrambe non può incrociare le campagne.
    const owned = await api(`/api/campaigns/${A}/prep/monsters/${ids.monB}/spawn`, { method: 'POST', cookie: owner, body: {} });
    assert.equal(owned.status, 403);
    assert.equal(owned.body.code, 'entity_other_campaign');
  });

  test('caso provato 2: assegnare un oggetto a un personaggio di B -> 403, inventario di B invariato', async () => {
    const res = await api(`/api/prep/items/${ids.itemA}/assign`, { method: 'POST', cookie: dm2, body: { characterId: ids.pcB } });
    assert.equal(res.status, 403);
    const owned = await api(`/api/prep/items/${ids.itemA}/assign`, { method: 'POST', cookie: owner, body: { characterId: ids.pcB } });
    assert.equal(owned.status, 403);
    assert.equal(owned.body.code, 'entity_other_campaign');
    const pc = (await state(B)).characters.find((c) => c.id === ids.pcB)!;
    assert.ok(!pc.inventory.includes('Spada di A'), JSON.stringify(pc.inventory));
  });

  test('caso provato 3: room:join su B come player o tv -> rifiutato, nessun messaggio di B ricevuto', async () => {
    const codeB = await getJoinCode(srv.baseUrl, owner, B);
    const playerB = await joinTable(srv.baseUrl, { campaignId: B, joinCode: codeB, role: 'player', characterId: ids.pcB });
    const ownerSock = await connectSocket(srv.baseUrl, owner);
    const playerSock = await connectSocket(srv.baseUrl, playerB);
    const spy = await connectSocket(srv.baseUrl, dm2);
    sockets.push(ownerSock, playerSock, spy);

    const received: unknown[] = [];
    spy.on('chat:message', (m: unknown) => received.push(m));
    const presenceSeen: unknown[] = [];
    spy.on('room:presence', (p: unknown) => presenceSeen.push(p));
    for (const join of [
      { role: 'player', characterId: ids.pcB },
      { role: 'tv' },
      { role: 'dm' },
    ]) {
      const err = Promise.race([
        new Promise<{ code: string }>((resolve) => spy.once('auth:error', resolve)),
        sleep(2000).then(() => ({ code: 'nessun auth:error (join accettato?)' })),
      ]);
      spy.emit('room:join', { campaignId: B, ...join });
      assert.equal((await err).code, 'campaign_locked', JSON.stringify(join));
    }

    const seated = (s: Socket, join: Record<string, unknown>) =>
      new Promise((resolve) => {
        s.once('room:presence', resolve);
        s.emit('room:join', { campaignId: B, ...join });
      });
    await seated(ownerSock, { role: 'dm' });
    await seated(playerSock, { role: 'player' });
    playerSock.emit('chat:send', { campaignId: B, content: '/w DM sussurro privato di B' });
    ownerSock.emit('chat:send', { campaignId: B, content: `/w ${'Eroe'} sussurro al PG di B` });
    ownerSock.emit('chat:send', { campaignId: B, content: 'messaggio pubblico di B' });
    await sleep(500);
    assert.deepEqual(received, []);
    assert.deepEqual(presenceSeen, []);
  });

  test('GET state di B in qualsiasi ruolo senza sblocco -> 403', async () => {
    for (const role of ['dm', 'player', 'tv']) {
      const res = await api(`/api/campaigns/${B}/state?role=${role}&characterId=${ids.pcB}`, { cookie: dm2 });
      assert.equal(res.status, 403, role);
      assert.equal(res.body.code, 'campaign_locked');
      assert.ok(!JSON.stringify(res.body).includes('di B'));
    }
  });

  test('tabella: route con id di entità di B -> 403, nulla scritto in A o in B', async () => {
    const beforeA = stableState(await state(A));
    const beforeB = stableState(await state(B));
    const actor = { id: 'x', entityType: 'npc', entityId: ids.npcB, name: 'x', subtitle: '', imageUrl: null, xPercent: 50, scale: 1, flipped: false, hiddenFromPlayers: false };
    const cases: Array<[string, string, unknown?]> = [
      // Id di B nel percorso (riga di B).
      ['PATCH', `/api/characters/${ids.pcB}`, { hp: 1 }],
      ['POST', `/api/characters/${ids.pcB}/rest`, { kind: 'long' }],
      ['DELETE', `/api/characters/${ids.pcB}`],
      ['PATCH', `/api/npcs/${ids.npcB}`, { name: 'x' }],
      ['DELETE', `/api/npcs/${ids.npcB}`],
      ['PATCH', `/api/locations/${ids.locB}/map`, { gridCols: 10 }],
      ['PATCH', `/api/locations/${ids.locB}/scene-cast`, { sceneCast: [] }],
      ['POST', `/api/locations/${ids.locB}/assign-image`, { imageUrl: '/generated/x.png' }],
      ['DELETE', `/api/locations/${ids.locB}`],
      ['PATCH', `/api/tokens/${ids.tokB}`, { x: 1 }],
      ['DELETE', `/api/tokens/${ids.tokB}`],
      ['PATCH', `/api/rails/${ids.railB}`, { enabled: false }],
      ['DELETE', `/api/rails/${ids.railB}`],
      ['PATCH', `/api/threads/${ids.threadB}`, { status: 'resolved' }],
      ['DELETE', `/api/threads/${ids.threadB}`],
      ['DELETE', `/api/prep/monsters/${ids.monB}`],
      ['DELETE', `/api/prep/items/${ids.itemB}`],
      ['POST', `/api/prep/items/${ids.itemB}/assign`, { characterId: ids.pcB }],
      ['POST', `/api/prep/items/${ids.itemB}/reveal`, {}],
      ['PATCH', `/api/prep/relations/${ids.relB}`, { description: 'x' }],
      ['DELETE', `/api/prep/relations/${ids.relB}`],
      ['PATCH', `/api/prep/beats/${ids.beatB}`, { status: 'done' }],
      ['DELETE', `/api/prep/beats/${ids.beatB}`],
      ['GET', `/api/prep/documents/${ids.docB}/chunks`],
      ['DELETE', `/api/prep/documents/${ids.docB}`],
      ['POST', `/api/prep/chunks/${ids.chunkB}/translate`, {}],
      // Id di B dentro una richiesta sulla campagna A.
      ['POST', `/api/campaigns/${A}/prep/monsters/${ids.monB}/spawn`, {}],
      ['POST', `/api/campaigns/${A}/prep/beats/${ids.beatB}/activate`, {}],
      ['POST', `/api/campaigns/${A}/tokens`, { label: 'x', locationId: ids.locB }],
      ['POST', `/api/campaigns/${A}/tokens`, { label: 'x', locationId: ids.locA, entityType: 'pc', entityId: ids.pcB }],
      ['POST', `/api/campaigns/${A}/tokens/bring-party`, { locationId: ids.locB }],
      ['POST', `/api/campaigns/${A}/locations/active`, { locationId: ids.locB }],
      ['POST', `/api/campaigns/${A}/combat/start`, { locationId: ids.locB }],
      ['POST', `/api/campaigns/${A}/visuals/map`, { locationId: ids.locB }],
      ['POST', `/api/campaigns/${A}/visuals/generate`, { locationId: ids.locB }],
      ['POST', `/api/campaigns/${A}/visuals/entity`, { entityType: 'monster', entityId: ids.monB }],
      ['POST', `/api/campaigns/${A}/visuals/portrait`, { entityType: 'npc', entityId: ids.npcB }],
      ['POST', `/api/campaigns/${A}/prep/extract`, { chunkId: ids.chunkB }],
      ['POST', `/api/campaigns/${A}/prep/commit`, { bundle: {}, sourceDocId: ids.docB }],
      ['POST', `/api/campaigns/${A}/prep/auto-setup`, { documentId: ids.docB }],
      ['POST', `/api/campaigns/${A}/audio/spatial`, { kind: 'sfx', targetCharacterIds: [ids.pcB] }],
      ['PATCH', `/api/locations/${ids.locA}/scene-cast`, { sceneCast: [actor] }],
      ['PATCH', `/api/npcs/${ids.npcA}`, { locationId: ids.locB }],
      ['POST', `/api/prep/items/${ids.itemA}/assign`, { characterId: ids.pcB }],
      ['GET', `/api/campaigns/${A}/state?role=player&characterId=${ids.pcB}`],
      ['POST', '/api/tts/speak', { campaignId: B, text: 'ciao' }],
    ];
    for (const [method, urlPath, body] of cases) {
      const res = await api(urlPath, { method, body, cookie: dm2 });
      assert.equal(res.status, 403, `${method} ${urlPath} -> ${res.status} ${JSON.stringify(res.body)}`);
      assert.ok(
        res.body.code === 'campaign_locked' || res.body.code === 'entity_other_campaign',
        `${method} ${urlPath}: ${String(res.body.code)}`
      );
      assert.ok(!JSON.stringify(res.body).includes('di B'), `${method} ${urlPath} rivela dati di B`);
    }
    assert.equal(stableState(await state(A)), beforeA, 'A invariata');
    assert.equal(stableState(await state(B)), beforeB, 'B invariata');

    // Controllo: le stesse route con id di A funzionano per dm2.
    const ok = await api(`/api/campaigns/${A}/tokens`, { method: 'POST', cookie: dm2, body: { label: 'ok', locationId: ids.locA } });
    assert.equal(ok.status, 200);
  });

  /** Grafie dello stesso id che Number() accetta (o quasi) ma che non sono canoniche (B1-bis). */
  const spellings = (n: number): unknown[] => [
    `${n}e0`,
    [n],
    `+${n}`,
    `0x${n.toString(16)}`,
    `0${n}`,
    ` ${n}`,
    `${n}.0`,
    n + 0.5,
    true,
    {},
  ];
  /** Le stesse grafie come stringhe di query (elenco e oggetto con la sintassi di qs). */
  const querySpellings = (field: string, n: number): string[] => [
    `${field}=${n}e0`,
    `${field}[0]=${n}`,
    `${field}=%2B${n}`,
    `${field}=0x${n.toString(16)}`,
    `${field}=0${n}`,
    `${field}=%20${n}`,
    `${field}=${n}.0`,
    `${field}=${n}.5`,
    `${field}=true`,
    `${field}[a]=${n}`,
  ];
  const BODY_ID_FIELDS = [...Object.keys(ENTITY_ID_FIELDS), 'campaignId', 'entityId'];

  test('B1-bis tabella: ogni campo id con una grafia non canonica -> 400 invalid_id; canonico -> non 400', async () => {
    const route = `/api/campaigns/${A}/prep/auto-status`;
    const missing = 999999;
    for (const field of BODY_ID_FIELDS) {
      for (const bad of spellings(missing)) {
        const res = await api(route, { method: 'GET', cookie: dm2, body: { [field]: bad } });
        assert.equal(res.status, 400, `body.${field}=${JSON.stringify(bad)} -> ${res.status}`);
        assert.equal(res.body.code, 'invalid_id');
        assert.equal(typeof res.body.error, 'string');
      }
      for (const good of [missing, String(missing), null]) {
        const res = await api(route, { method: 'GET', cookie: dm2, body: { [field]: good } });
        assert.notEqual(res.status, 400, `body.${field}=${JSON.stringify(good)}`);
      }
    }
    for (const field of [...Object.keys(ENTITY_ID_FIELDS), 'campaignId']) {
      for (const qs of querySpellings(field, missing)) {
        const res = await api(`${route}?${qs}`, { cookie: dm2 });
        assert.equal(res.status, 400, `?${qs} -> ${res.status}`);
        assert.equal(res.body.code, 'invalid_id');
      }
      assert.notEqual((await api(`${route}?${field}=${missing}`, { cookie: dm2 })).status, 400, field);
    }
    for (const bad of spellings(missing)) {
      const cast = { sceneCast: [{ id: 'x', entityType: 'npc', entityId: bad }] };
      assert.equal((await api(route, { method: 'GET', cookie: dm2, body: cast })).status, 400, `sceneCast ${JSON.stringify(bad)}`);
      const list = { targetCharacterIds: [bad] };
      assert.equal((await api(route, { method: 'GET', cookie: dm2, body: list })).status, 400, `targetCharacterIds ${JSON.stringify(bad)}`);
    }
    assert.equal((await api(route, { method: 'GET', cookie: dm2, body: { targetCharacterIds: missing } })).status, 400);
    // Parametri del percorso.
    const paths = (v: string) => [
      ['GET', `/api/campaigns/${v}/prep/auto-status`],
      ['GET', `/api/prep/documents/${v}/chunks`],
      ['POST', `/api/prep/chunks/${v}/translate`],
      ['POST', `/api/campaigns/${A}/prep/monsters/${v}/spawn`],
      ['POST', `/api/campaigns/${A}/prep/beats/${v}/activate`],
    ];
    for (const raw of ['1e0', '%2B1', '0x1', '01', '%201', '1.0', '1.5', 'true']) {
      for (const [method, urlPath] of paths(raw)) {
        const res = await api(urlPath, { method, cookie: dm2, body: {} });
        assert.equal(res.status, 400, `${method} ${urlPath} -> ${res.status}`);
        assert.equal(res.body.code, 'invalid_id');
      }
    }
    for (const [method, urlPath] of paths(String(missing))) {
      assert.notEqual((await api(urlPath, { method, cookie: dm2, body: {} })).status, 400, urlPath);
    }
    // STT: corpo multipart (letto dopo il middleware), stesso controllo nel gestore.
    for (const [field, value] of [
      ['campaignId', `${A}e0`],
      ['campaignId', `0${A}`],
      ['characterId', `+${ids.pcB}`],
    ]) {
      const form = new FormData();
      form.append(field, value);
      const res = await fetch(`${srv.baseUrl}/api/stt/transcribe`, { method: 'POST', body: form, headers: { Cookie: dm2 } });
      assert.equal(res.status, 400, `${field}=${value}`);
      assert.equal(((await res.json()) as { code?: string }).code, 'invalid_id');
    }
  });

  test('B1-bis caso provato: prep/extract con un capitolo di B in ogni grafia -> nessun testo di B', async () => {
    const leaks = (res: RawResponse) => JSON.stringify(res.body).includes('Capitolo uno');
    for (const cookie of [dm2, owner]) {
      for (const chunkId of spellings(ids.chunkB)) {
        const res = await api(`/api/campaigns/${A}/prep/extract`, { method: 'POST', cookie, body: { chunkId } });
        assert.equal(res.status, 400, `${JSON.stringify(chunkId)} -> ${res.status}`);
        assert.equal(res.body.code, 'invalid_id');
        assert.ok(!leaks(res), JSON.stringify(chunkId));
      }
      for (const chunkId of [ids.chunkB, String(ids.chunkB)]) {
        const res = await api(`/api/campaigns/${A}/prep/extract`, { method: 'POST', cookie, body: { chunkId } });
        assert.equal(res.status, 403, `${JSON.stringify(chunkId)} -> ${res.status}`);
        assert.ok(!leaks(res));
      }
    }
  });

  test('B1-bis caso provato: items/:id/assign con ogni grafia -> 400 prima del database, inventario di B invariato', async () => {
    const before = stableState(await state(B));
    const beforeA = (await state(A)).messages.length;
    for (const cookie of [dm2, owner]) {
      for (const characterId of spellings(ids.pcB)) {
        const res = await api(`/api/prep/items/${ids.itemA}/assign`, { method: 'POST', cookie, body: { characterId } });
        assert.equal(res.status, 400, `${JSON.stringify(characterId)} -> ${res.status}`);
        assert.equal(res.body.code, 'invalid_id');
      }
      for (const itemPath of [`${ids.itemA}e0`, `0${ids.itemA}`, `%2B${ids.itemA}`, `0x${ids.itemA.toString(16)}`]) {
        const res = await api(`/api/prep/items/${itemPath}/assign`, { method: 'POST', cookie, body: { characterId: ids.pcB } });
        assert.equal(res.status, 400, `${itemPath} -> ${res.status}`);
        assert.equal(res.body.code, 'invalid_id');
      }
    }
    assert.equal(stableState(await state(B)), before, 'B invariata');
    assert.equal((await state(A)).messages.length, beforeA, 'nessun messaggio di sistema in A');
  });

  test('un giocatore non può usare id di un altra campagna nelle proprie route', async () => {
    // Il PIN di campagna non riguarda i giocatori: entrano col codice.
    const codeA = await getJoinCode(srv.baseUrl, owner, A);
    const player = await joinTable(srv.baseUrl, {
      campaignId: A,
      joinCode: codeA,
      role: 'player',
      characterId: snapA.characters[0].id,
    });
    const res = await api(`/api/campaigns/${A}/visuals/entity`, {
      method: 'POST',
      cookie: player,
      body: { entityType: 'pc', entityId: ids.pcB },
    });
    assert.equal(res.status, 403);
    assert.equal(res.body.code, 'entity_other_campaign');
    const patch = await api(`/api/characters/${snapA.characters[0].id}`, {
      method: 'PATCH',
      cookie: player,
      body: { hp: 5, locationId: ids.locB },
    });
    assert.equal(patch.status, 403);
    assert.equal(patch.body.code, 'entity_other_campaign');
  });
});

describe('B2 e B3: dati di pianificazione e «fai uscire tutti»', () => {
  let srv: TestServer;
  let dm: string;
  let campaignId: number;
  let joinCode: string;
  let pcA: number;
  const sockets: Socket[] = [];

  const api = (urlPath: string, opts: { method?: string; body?: unknown; cookie?: string } = {}) =>
    requestFrom(srv.baseUrl, urlPath, opts);

  before(async () => {
    srv = await startServer();
    dm = await loginDmLoopback(srv.baseUrl);
    campaignId = await getFirstCampaignId(srv.baseUrl);
    joinCode = await getJoinCode(srv.baseUrl, dm, campaignId);
    const snap = (await api(`/api/campaigns/${campaignId}/state?role=dm`, { cookie: dm })).body as unknown as Snap;
    pcA = snap.characters[0].id;
  });
  after(async () => {
    for (const s of sockets) s.disconnect();
    await srv?.stop();
  });

  test('B2: niente binari sacri né trame per giocatori e TV; il DM le vede ancora tutte', async () => {
    const dmSnap = (await api(`/api/campaigns/${campaignId}/state?role=dm`, { cookie: dm })).body as unknown as Snap;
    assert.ok(dmSnap.sacredRails.length > 0 && dmSnap.plotThreads.length > 0, 'il seme ha binari e trame');
    const npc = dmSnap.npcs[0];
    const pcName = dmSnap.characters[0].name;

    // Una trama con collegamenti, relazioni che la nominano, posizione nel World Graph ed evento canonico con tag.
    const title = 'Il Patto del Corvo Pallido';
    const description = 'Descrizione riservata della trama 7f3c';
    const created = await api(`/api/campaigns/${campaignId}/threads`, {
      method: 'POST',
      cookie: dm,
      body: { title, description, urgency: 5, linkedEntities: [npc.name, pcName] },
    });
    assert.equal(created.status, 200);
    const threadId = (created.body.thread as { id: number }).id;
    for (const body of [
      { sourceName: title, targetName: npc.name, relationType: 'segreto', description: 'Legame con la trama' },
      { sourceName: pcName, targetName: title.toUpperCase(), relationType: 'debito', description: 'Debito verso la trama' },
      { sourceName: pcName, targetName: npc.name, relationType: 'alleato', description: 'Legame pubblico 51ab' },
    ]) {
      assert.equal((await api(`/api/campaigns/${campaignId}/prep/relations`, { method: 'POST', cookie: dm, body })).status, 200);
    }
    const graph = await api(`/api/campaigns/${campaignId}/world-graph`, {
      method: 'PUT',
      cookie: dm,
      body: { positions: { [`thread-${threadId}`]: { x: 640, y: 200 }, [`pc-${pcA}`]: { x: 80, y: 100 } }, notes: [], groups: [] },
    });
    assert.equal(graph.status, 200);
    // Nessuna route crea eventi canonici senza AI: lo scriviamo direttamente nel DB del server di test.
    const sqlite = new DatabaseSync(path.join(srv.tmpDir, 'test.db'));
    sqlite
      .prepare('INSERT INTO canonical_events (campaign_id, session_number, summary, tags_json) VALUES (?, 1, ?, ?)')
      .run(campaignId, 'Evento pubblico 9d2e', JSON.stringify(['Blind Drop', title]));
    sqlite.close();

    const player = await joinTable(srv.baseUrl, { campaignId, joinCode, role: 'player', characterId: pcA });
    const tv = await joinTable(srv.baseUrl, { campaignId, joinCode, role: 'tv' });
    const views: Array<[string, string]> = [
      ['giocatore', JSON.stringify((await api(`/api/campaigns/${campaignId}/state`, { cookie: player })).body)],
      ['TV', JSON.stringify((await api(`/api/campaigns/${campaignId}/state`, { cookie: tv })).body)],
      // Anche l'anteprima del DM in vista TV/giocatore segue le stesse regole.
      ['DM come TV', JSON.stringify((await api(`/api/campaigns/${campaignId}/state?role=tv`, { cookie: dm })).body)],
      ['DM come giocatore', JSON.stringify((await api(`/api/campaigns/${campaignId}/state?role=player`, { cookie: dm })).body)],
    ];
    for (const [label, raw] of views) {
      const snap = JSON.parse(raw) as Snap;
      assert.deepEqual(snap.sacredRails, [], label);
      assert.deepEqual(snap.plotThreads, [], label);
      const lower = raw.toLowerCase();
      assert.ok(!lower.includes(title.toLowerCase()), `${label}: titolo della trama nello snapshot`);
      assert.ok(!raw.includes(description), `${label}: descrizione della trama nello snapshot`);
      assert.ok(!raw.includes(`thread-${threadId}`), `${label}: posizione del nodo trama nello snapshot`);
      for (const th of dmSnap.plotThreads) {
        assert.ok(!raw.includes(th.title), `${label}: titolo della trama del seme «${th.title}»`);
      }
      assert.ok(raw.includes('Legame pubblico 51ab'), `${label}: le relazioni normali restano`);
      assert.ok(raw.includes('Evento pubblico 9d2e'), `${label}: l'evento canonico resta, senza il tag della trama`);
    }

    const dmRaw = JSON.stringify((await api(`/api/campaigns/${campaignId}/state?role=dm`, { cookie: dm })).body);
    const dmAfter = JSON.parse(dmRaw) as Snap;
    assert.ok(dmAfter.plotThreads.some((th) => th.id === threadId && th.title === title));
    assert.ok(dmRaw.includes(description));
    assert.ok(dmRaw.includes('Legame con la trama') && dmRaw.includes('Debito verso la trama'));
    assert.ok(dmRaw.includes(`thread-${threadId}`));
    assert.equal(dmAfter.plotThreads.length, dmSnap.plotThreads.length + 1);
  });

  test('B3: revoca -> cookie giocatore/TV non validi, socket chiusi, DM ancora dentro, altre campagne intatte', async () => {
    const player = await joinTable(srv.baseUrl, { campaignId, joinCode, role: 'player', characterId: pcA });
    const tv = await joinTable(srv.baseUrl, { campaignId, joinCode, role: 'tv' });
    const other = ((await api('/api/campaigns', { method: 'POST', cookie: dm, body: { title: 'Altro tavolo' } })).body
      .campaign as { id: number }).id;
    const otherPlayer = await joinTable(srv.baseUrl, {
      campaignId: other,
      joinCode: await getJoinCode(srv.baseUrl, dm, other),
      role: 'tv',
    });

    // Solo il DM può revocare.
    assert.equal((await api(`/api/campaigns/${campaignId}/sessions/revoke`, { method: 'POST', cookie: player, body: {} })).status, 403);
    assert.equal((await api(`/api/campaigns/${campaignId}/sessions/revoke`, { method: 'POST', body: {} })).status, 401);

    const seat = async (cookie: string, join: Record<string, unknown>) => {
      const s = await connectSocket(srv.baseUrl, cookie);
      sockets.push(s);
      const presence = new Promise((resolve) => s.once('room:presence', resolve));
      s.emit('room:join', { campaignId, ...join });
      await presence;
      return s;
    };
    const dmSock = await seat(dm, { role: 'dm' });
    const playerSock = await seat(player, { role: 'player' });
    const tvSock = await seat(tv, { role: 'tv' });
    const watch = (s: Socket) => ({
      authError: new Promise<{ code?: string }>((resolve) => s.once('auth:error', resolve)),
      disconnected: new Promise<string>((resolve) => s.once('disconnect', resolve)),
    });
    const pw = watch(playerSock);
    const tw = watch(tvSock);
    let dmDisconnected = false;
    dmSock.on('disconnect', () => (dmDisconnected = true));

    const res = await api(`/api/campaigns/${campaignId}/sessions/revoke`, { method: 'POST', cookie: dm, body: {} });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.ok, true);
    assert.equal(res.body.disconnected, 2);

    assert.equal((await pw.authError).code, 'session_revoked');
    assert.equal((await tw.authError).code, 'session_revoked');
    assert.equal(await pw.disconnected, 'io server disconnect');
    assert.equal(await tw.disconnected, 'io server disconnect');
    await sleep(200);
    assert.equal(dmDisconnected, false);
    assert.equal(dmSock.connected, true);

    // HTTP: vecchi cookie giocatore e TV non valgono più; il DM sì.
    for (const cookie of [player, tv]) {
      const r = await api(`/api/campaigns/${campaignId}/state`, { cookie });
      assert.equal(r.status, 401);
      assert.equal(r.body.code, 'auth_required');
    }
    assert.equal((await api(`/api/characters/${pcA}`, { method: 'PATCH', cookie: player, body: { hp: 2 } })).status, 401);
    assert.equal((await api(`/api/campaigns/${campaignId}/state?role=dm`, { cookie: dm })).status, 200);
    // Socket: il vecchio cookie non apre più la connessione.
    await assert.rejects(connectSocket(srv.baseUrl, player), /unauthorized/);
    // Il cambio personaggio "senza codice" non vale più con la sessione revocata.
    const sameTable = await api('/api/auth/join', { method: 'POST', cookie: player, body: { campaignId, role: 'tv' } });
    assert.equal(sameTable.status, 401);

    // Altre campagne intatte; si rientra con il codice.
    assert.equal((await api(`/api/campaigns/${other}/state`, { cookie: otherPlayer })).status, 200);
    const again = await joinTable(srv.baseUrl, { campaignId, joinCode, role: 'player', characterId: pcA });
    assert.equal((await api(`/api/campaigns/${campaignId}/state`, { cookie: again })).status, 200);
    const s = await connectSocket(srv.baseUrl, again);
    s.disconnect();
  });
});
