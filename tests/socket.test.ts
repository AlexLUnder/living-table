import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { io, type Socket } from 'socket.io-client';
import { getFirstCampaignId, startServer, type TestServer } from './helpers.ts';

const serverSource = fs.readFileSync(
  path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'server', 'index.ts'),
  'utf8'
);
const SOCKET_EVENTS = Array.from(serverSource.matchAll(/onSocket\(\s*socket,\s*'([^']+)'/g), (m) => m[1]);

let srv: TestServer;
const sockets: Socket[] = [];

function connect(): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const s = io(srv.baseUrl, { transports: ['websocket'], reconnection: false, forceNew: true });
    sockets.push(s);
    s.once('connect', () => resolve(s));
    s.once('connect_error', reject);
  });
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function assertServerAlive(): Promise<void> {
  assert.equal(srv.exited(), false, `il server è terminato:\n${srv.output()}`);
  const res = await fetch(`${srv.baseUrl}/api/campaigns`);
  assert.equal(res.status, 200);
}

before(async () => {
  srv = await startServer();
});

after(async () => {
  for (const s of sockets) s.disconnect();
  await srv?.stop();
});

test('il server registra i 16 eventi con schema', () => {
  assert.equal(SOCKET_EVENTS.length, 16, `eventi trovati: ${SOCKET_EVENTS.join(', ')}`);
});

test('i due payload che facevano crashare il processo vengono ignorati', async () => {
  const s = await connect();
  s.emit('tv:overlay_set', null);
  s.emit('audio:spatial_send', { campaignId: 1, kind: 'tts', ttsText: 5 });
  await sleep(500);
  await assertServerAlive();
  assert.equal(s.connected, true);
});

test('sweep: payload malformati su ogni evento socket non uccidono il processo', async () => {
  const s = await connect();
  const badPayloads: unknown[] = [null, undefined, 42, 'stringa', {}, [], [1, 2], { campaignId: 'x' }, { campaignId: 1 }];
  for (const event of SOCKET_EVENTS) {
    for (const p of badPayloads) {
      s.emit(event, p);
    }
    s.emit(event);
  }
  await sleep(1000);
  await assertServerAlive();
  assert.equal(s.connected, true);
});

test('room:join + chat:send validi funzionano ancora', async () => {
  const campaignId = await getFirstCampaignId(srv.baseUrl);
  const s = await connect();
  const presence = new Promise<unknown[]>((resolve) => s.once('room:presence', resolve));
  s.emit('room:join', { campaignId, role: 'player', characterId: null, displayName: 'Tester' });
  const members = await presence;
  assert.ok(Array.isArray(members) && members.length >= 1);

  const message = new Promise<{ content: string; senderName: string }>((resolve) =>
    s.on('chat:message', (m: { content: string; senderName: string }) => {
      if (m.content === 'Ciao dal test') resolve(m);
    })
  );
  s.emit('chat:send', {
    campaignId,
    senderName: 'Tester',
    senderRole: 'player',
    characterId: null,
    content: 'Ciao dal test',
    source: 'chat',
  });
  const msg = await message;
  assert.equal(msg.senderName, 'Tester');
  await assertServerAlive();
});

test('una route HTTP con JSON non valido risponde con errore generico senza crash', async () => {
  const res = await fetch(`${srv.baseUrl}/api/campaigns`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{non json',
  });
  assert.equal(res.status, 400);
  await assertServerAlive();
});
