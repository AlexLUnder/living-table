import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import type { Socket } from 'socket.io-client';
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

interface ChatMsg {
  content: string;
  senderName: string;
  senderRole: string;
  characterId: number | null;
}

let srv: TestServer;
let campaignId: number;
let dm: string;
let playerA: string;
let playerB: string;
let pcA: { id: number; name: string };
let pcB: { id: number; name: string };
let tokenA: number;
let tokenB: number;
let npcToken: number;
const sockets: Socket[] = [];

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function seat(cookie: string, join: Record<string, unknown>): Promise<Socket> {
  const s = await connectSocket(srv.baseUrl, cookie);
  sockets.push(s);
  const presence = new Promise((resolve) => s.once('room:presence', resolve));
  s.emit('room:join', { campaignId, ...join });
  await presence;
  return s;
}

/** Raccoglie i messaggi di chat ricevuti da un socket. */
function collect(s: Socket, event = 'chat:message'): unknown[] {
  const out: unknown[] = [];
  s.on(event, (m: unknown) => out.push(m));
  return out;
}

async function dmState(): Promise<{
  campaign: { tension: number; stageMode: string };
  mapTokens: Array<{ id: number; x: number; y: number; entityType: string; entityId: number | null }>;
}> {
  const res = await requestFrom(srv.baseUrl, `/api/campaigns/${campaignId}/state?role=dm`, { cookie: dm });
  return res.body as never;
}

before(async () => {
  srv = await startServer();
  dm = await loginDmLoopback(srv.baseUrl);
  campaignId = await getFirstCampaignId(srv.baseUrl);
  const code = await getJoinCode(srv.baseUrl, dm, campaignId);
  const snap = (await requestFrom(srv.baseUrl, `/api/campaigns/${campaignId}/state?role=dm`, { cookie: dm })).body as {
    characters: Array<{ id: number; name: string }>;
    mapTokens: Array<{ id: number; entityType: string; entityId: number | null }>;
  };
  [pcA, pcB] = snap.characters;
  tokenA = snap.mapTokens.find((t) => t.entityType === 'pc' && t.entityId === pcA.id)!.id;
  tokenB = snap.mapTokens.find((t) => t.entityType === 'pc' && t.entityId === pcB.id)!.id;
  npcToken = snap.mapTokens.find((t) => t.entityType !== 'pc')!.id;
  playerA = await joinTable(srv.baseUrl, { campaignId, joinCode: code, role: 'player', characterId: pcA.id });
  playerB = await joinTable(srv.baseUrl, { campaignId, joinCode: code, role: 'player', characterId: pcB.id });
});

after(async () => {
  for (const s of sockets) s.disconnect();
  await srv?.stop();
});

test('d. connessione senza cookie (o con cookie non valido) rifiutata', async () => {
  await assert.rejects(connectSocket(srv.baseUrl), /unauthorized/);
  await assert.rejects(connectSocket(srv.baseUrl, 'lt_session=abc.def'), /unauthorized/);
});

test('d. un giocatore che dichiara role dm resta giocatore e non riceve i sussurri al DM', async () => {
  const dmSock = await seat(dm, { role: 'dm', displayName: 'DM' });
  const a = await seat(playerA, { role: 'dm', characterId: pcB.id, displayName: 'Finto DM' });
  const b = await seat(playerB, { role: 'player', characterId: pcB.id });
  const toA = collect(a);
  const toDm = collect(dmSock);

  b.emit('chat:send', { campaignId, senderName: pcB.name, senderRole: 'player', content: '/w dm segreto per il DM' });
  await sleep(400);
  assert.ok(
    toDm.some((m) => (m as ChatMsg).content === 'segreto per il DM'),
    'il DM riceve il sussurro'
  );
  assert.ok(!toA.some((m) => (m as ChatMsg).content === 'segreto per il DM'), 'il giocatore A non lo riceve');

  // A si era dichiarato DM e con il personaggio di B: un sussurro a B non deve arrivargli.
  dmSock.emit('chat:send', { campaignId, senderName: 'DM', content: `/w ${pcB.name.split(' ')[0]} solo per B` });
  await sleep(400);
  assert.ok(!toA.some((m) => (m as ChatMsg).content === 'solo per B'));
});

test('d. chat:send con senderRole dm da un giocatore viene salvato come giocatore', async () => {
  const a = await seat(playerA, { role: 'player' });
  const received = new Promise<ChatMsg>((resolve) =>
    a.on('chat:message', (m: ChatMsg) => {
      if (m.content === 'Sono il DM, fidatevi') resolve(m);
    })
  );
  a.emit('chat:send', {
    campaignId,
    senderName: 'Dungeon Master',
    senderRole: 'dm',
    characterId: pcB.id,
    content: 'Sono il DM, fidatevi',
  });
  const msg = await received;
  assert.equal(msg.senderRole, 'player');
  assert.equal(msg.senderName, pcA.name);
  assert.equal(msg.characterId, pcA.id);

  // Un tiro segreto (/r ... dm) da un giocatore non diventa segreto: arriva a tutti.
  const roll = new Promise<ChatMsg & { metadata?: { secretDm?: boolean } }>((resolve) =>
    a.on('chat:message', (m: ChatMsg & { metadata?: { secretDm?: boolean } }) => {
      if (m.content.includes('1d20')) resolve(m);
    })
  );
  a.emit('chat:send', { campaignId, senderRole: 'dm', content: '/r 1d20' });
  const r = await roll;
  assert.equal(r.senderRole, 'player');
  assert.notEqual(r.metadata?.secretDm, true);
});

test('d. gli eventi solo DM inviati da un giocatore vengono ignorati', async () => {
  const before = await dmState();
  const dmSock = await seat(dm, { role: 'dm' });
  const a = await seat(playerA, { role: 'dm' });
  const tension = collect(dmSock, 'tension:updated');
  const overlay = collect(dmSock, 'tv:overlay');
  const stage = collect(dmSock, 'stage:mode_updated');
  const recap = collect(dmSock, 'recap:show');

  a.emit('tension:set', { campaignId, tension: 99 });
  a.emit('stage:mode', { campaignId, stageMode: before.campaign.stageMode === 'map' ? 'scene' : 'map' });
  a.emit('tv:overlay_set', { campaignId, overlay: { kind: 'image', title: 'x', imageUrl: '/generated/a.png' } });
  a.emit('recap:present', { campaignId, recap: { title: 'x' } });
  a.emit('map:aoe_update', { campaignId, aoe: null });
  a.emit('audio:dm_override', { campaignId, music: 'combat' });
  await sleep(500);
  assert.equal(tension.length, 0);
  assert.equal(overlay.length, 0);
  assert.equal(stage.length, 0);
  assert.equal(recap.length, 0);
  const after = await dmState();
  assert.equal(after.campaign.tension, before.campaign.tension);
  assert.equal(after.campaign.stageMode, before.campaign.stageMode);

  // Il DM invece può; e l'overlay TV accetta solo immagini locali (A14).
  dmSock.emit('tv:overlay_set', { campaignId, overlay: { kind: 'image', title: 'x', imageUrl: 'https://evil.example/x.png' } });
  dmSock.emit('tension:set', { campaignId, tension: 42 });
  await sleep(400);
  assert.equal(overlay.length, 0, 'overlay con URL esterno ignorato');
  assert.deepEqual(tension, [{ tension: 42 }]);
  const httpOverlay = await requestFrom(srv.baseUrl, `/api/campaigns/${campaignId}/tv/overlay`, {
    method: 'POST',
    cookie: dm,
    body: { overlay: { kind: 'image', title: 'x', imageUrl: 'https://evil.example/x.png' } },
  });
  assert.equal(httpOverlay.status, 400);
});

test('d. map:token_move: il giocatore muove solo il token del proprio PG, il DM qualsiasi token', async () => {
  const a = await seat(playerA, { role: 'player' });
  const dmSock = await seat(dm, { role: 'dm' });
  a.emit('map:token_move', { campaignId, tokenId: tokenB, x: 1, y: 1 });
  a.emit('map:token_move', { campaignId, tokenId: npcToken, x: 1, y: 2 });
  a.emit('map:token_move', { campaignId, tokenId: tokenA, x: 3, y: 3 });
  await sleep(400);
  let state = await dmState();
  const pos = (id: number) => state.mapTokens.find((t) => t.id === id)!;
  assert.notDeepEqual([pos(tokenB).x, pos(tokenB).y], [1, 1]);
  assert.notDeepEqual([pos(npcToken).x, pos(npcToken).y], [1, 2]);
  assert.deepEqual([pos(tokenA).x, pos(tokenA).y], [3, 3]);

  dmSock.emit('map:token_move', { campaignId, tokenId: npcToken, x: 5, y: 5 });
  await sleep(400);
  state = await dmState();
  assert.deepEqual([pos(npcToken).x, pos(npcToken).y], [5, 5]);
});

test('d. un giocatore non entra nella stanza di un altra campagna', async () => {
  const created = await requestFrom(srv.baseUrl, '/api/campaigns', { method: 'POST', cookie: dm, body: { title: 'Altro' } });
  const otherId = (created.body.campaign as { id: number }).id;
  const s = await connectSocket(srv.baseUrl, playerA);
  sockets.push(s);
  const err = new Promise<{ code: string }>((resolve) => s.once('auth:error', resolve));
  s.emit('room:join', { campaignId: otherId, role: 'player' });
  assert.equal((await err).code, 'other_campaign');
});
