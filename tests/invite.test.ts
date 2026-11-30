import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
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

type Invite = { url: string; title: string } | null;

const TAILSCALE = 'https://table.tail1234.ts.net';
const HOME = 'http://192.168.1.20:3001';

/** Prossimo evento tv:invite_qr sul socket (o null se non arriva entro il tempo). */
function nextInvite(s: Socket, ms = 1500): Promise<Invite | 'none'> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      s.off('tv:invite_qr', on);
      resolve('none');
    }, ms);
    const on = (p: { invite: Invite }) => {
      clearTimeout(timer);
      resolve(p.invite);
    };
    s.once('tv:invite_qr', on);
  });
}

async function seat(srv: TestServer, cookie: string, campaignId: number, role: string): Promise<Socket> {
  const s = await connectSocket(srv.baseUrl, cookie);
  const presence = new Promise((r) => s.once('room:presence', r));
  s.emit('room:join', { campaignId, role });
  await presence;
  return s;
}

describe('QR code d invito', () => {
  let srv: TestServer;
  let dm: string;
  let campaignId: number;
  let player: string;
  let tv: string;
  let code: string;

  before(async () => {
    srv = await startServer({ INVITE_BASE_URLS: `${TAILSCALE}, ${HOME}/` });
    dm = await loginDmLoopback(srv.baseUrl);
    campaignId = await getFirstCampaignId(srv.baseUrl);
    code = await getJoinCode(srv.baseUrl, dm, campaignId);
    player = await joinTable(srv.baseUrl, { campaignId, joinCode: code, role: 'player' });
    tv = await joinTable(srv.baseUrl, { campaignId, joinCode: code, role: 'tv' });
  });
  after(async () => {
    await srv?.stop();
  });

  test('dati d invito solo per il DM: giocatore e TV non leggono il codice da qui', async () => {
    const ok = await requestFrom(srv.baseUrl, `/api/campaigns/${campaignId}/invite`, { cookie: dm });
    assert.equal(ok.status, 200);
    assert.equal(ok.body.joinCode, code);
    assert.deepEqual(ok.body.baseUrls, [
      { url: TAILSCALE, kind: 'tailscale' },
      { url: HOME, kind: 'home' },
    ]);
    assert.deepEqual(ok.body.lan, { configured: false, enabled: false });
    for (const cookie of [player, tv]) {
      const res = await requestFrom(srv.baseUrl, `/api/campaigns/${campaignId}/invite`, { cookie });
      assert.equal(res.status, 403);
      assert.ok(!JSON.stringify(res.body).includes(code));
    }
    assert.equal((await requestFrom(srv.baseUrl, `/api/campaigns/${campaignId}/invite`)).status, 401);
  });

  test('«Mostra sulla TV»: solo la TV riceve il link, solo da indirizzi ammessi, solo dal DM', async () => {
    const tvSock = await seat(srv, tv, campaignId, 'tv');
    const playerSock = await seat(srv, player, campaignId, 'player');
    try {
      const evil = await requestFrom(srv.baseUrl, `/api/campaigns/${campaignId}/tv/invite-qr`, {
        method: 'POST',
        cookie: dm,
        body: { show: true, baseUrl: 'https://evil.example' },
      });
      assert.equal(evil.status, 400);
      assert.equal(evil.body.code, 'invite_base_not_allowed');
      const withPath = await requestFrom(srv.baseUrl, `/api/campaigns/${campaignId}/tv/invite-qr`, {
        method: 'POST',
        cookie: dm,
        body: { show: true, baseUrl: `${srv.baseUrl}/x` },
      });
      assert.equal(withPath.status, 400);
      for (const cookie of [player, tv]) {
        const res = await requestFrom(srv.baseUrl, `/api/campaigns/${campaignId}/tv/invite-qr`, {
          method: 'POST',
          cookie,
          body: { show: true, baseUrl: srv.baseUrl },
        });
        assert.equal(res.status, 403);
      }

      // Indirizzo in uso dal DM (stesso host e porta della richiesta).
      const tvGets = nextInvite(tvSock);
      const playerGets = nextInvite(playerSock);
      const show = await requestFrom(srv.baseUrl, `/api/campaigns/${campaignId}/tv/invite-qr`, {
        method: 'POST',
        cookie: dm,
        body: { show: true, baseUrl: srv.baseUrl },
      });
      assert.equal(show.status, 200);
      const got = await tvGets;
      assert.ok(got && got !== 'none');
      assert.equal(got.url, `${srv.baseUrl}/?campaign=${campaignId}&code=${code}`);
      assert.ok(got.title.length > 0);
      assert.equal(String(await playerGets), 'none', 'i giocatori non ricevono il QR');

      // Uno degli INVITE_BASE_URLS.
      const tvGets2 = nextInvite(tvSock);
      await requestFrom(srv.baseUrl, `/api/campaigns/${campaignId}/tv/invite-qr`, {
        method: 'POST',
        cookie: dm,
        body: { show: true, baseUrl: TAILSCALE },
      });
      const got2 = await tvGets2;
      assert.ok(got2 && got2 !== 'none' && got2.url.startsWith(`${TAILSCALE}/?campaign=`));

      // Una TV che si collega dopo lo riceve subito; un nuovo codice aggiorna il QR.
      const lateTv = await connectSocket(srv.baseUrl, tv);
      const lateGets = nextInvite(lateTv);
      lateTv.emit('room:join', { campaignId, role: 'tv' });
      assert.ok((await lateGets) !== 'none');
      const renewed = nextInvite(tvSock);
      const regen = await requestFrom(srv.baseUrl, `/api/campaigns/${campaignId}/join-code/regenerate`, { method: 'POST', cookie: dm });
      const newCode = String(regen.body.joinCode);
      const got3 = await renewed;
      assert.ok(got3 && got3 !== 'none' && got3.url.endsWith(`code=${newCode}`));
      lateTv.disconnect();

      const hidden = nextInvite(tvSock);
      const hide = await requestFrom(srv.baseUrl, `/api/campaigns/${campaignId}/tv/invite-qr`, {
        method: 'POST',
        cookie: dm,
        body: { show: false },
      });
      assert.equal(hide.status, 200);
      assert.equal(await hidden, null);
    } finally {
      tvSock.disconnect();
      playerSock.disconnect();
    }
  });

  test('senza TRUSTED_LAN_CIDRS l opzione «aperta in casa» non si accende', async () => {
    const res = await requestFrom(srv.baseUrl, `/api/campaigns/${campaignId}/lan-join`, {
      method: 'PUT',
      cookie: dm,
      body: { enabled: true },
    });
    assert.equal(res.status, 400);
    assert.equal(res.body.code, 'lan_not_configured');
  });
});

describe('limiti di frequenza per giocatori e TV', () => {
  let srv: TestServer;
  let dm: string;
  let campaignId: number;
  let player: string;
  let characterId: number;

  before(async () => {
    srv = await startServer({ RATE_PORTRAITS_PER_HOUR: '2', RATE_STT_CHUNKS_PER_10MIN: '2' });
    dm = await loginDmLoopback(srv.baseUrl);
    campaignId = await getFirstCampaignId(srv.baseUrl);
    const state = await requestFrom(srv.baseUrl, `/api/campaigns/${campaignId}/state?role=dm`, { cookie: dm });
    characterId = (state.body.characters as Array<{ id: number }>)[0].id;
    const code = await getJoinCode(srv.baseUrl, dm, campaignId);
    player = await joinTable(srv.baseUrl, { campaignId, joinCode: code, role: 'player', characterId });
  });
  after(async () => {
    await srv?.stop();
  });

  test('ritratti: 429 localizzato dopo il limite; il DM non è limitato', async () => {
    const statuses: number[] = [];
    let last: Awaited<ReturnType<typeof requestFrom>> | null = null;
    for (let i = 0; i < 3; i++) {
      last = await requestFrom(srv.baseUrl, `/api/campaigns/${campaignId}/visuals/entity`, {
        method: 'POST',
        cookie: player,
        headers: { 'Accept-Language': 'it' },
        body: { entityType: 'pc', entityId: characterId },
      });
      statuses.push(last.status);
    }
    assert.notEqual(statuses[0], 429);
    assert.notEqual(statuses[1], 429);
    assert.equal(statuses[2], 429);
    assert.equal(last?.body.code, 'rate_limited');
    assert.match(String(last?.body.error), /ritratti/);
    assert.ok(Number(last?.headers['retry-after']) > 0);
    for (let i = 0; i < 3; i++) {
      const res = await requestFrom(srv.baseUrl, `/api/campaigns/${campaignId}/visuals/entity`, {
        method: 'POST',
        cookie: dm,
        body: { entityType: 'pc', entityId: characterId },
      });
      assert.notEqual(res.status, 429);
    }
  });

  test('trascrizione vocale: 429 dopo il limite per la sessione del giocatore', async () => {
    const WEBM = Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81, 0x01]), Buffer.alloc(64, 0)]);
    const statuses: number[] = [];
    let body: Record<string, unknown> = {};
    for (let i = 0; i < 3; i++) {
      const form = new FormData();
      form.append('audio', new Blob([new Uint8Array(WEBM)], { type: 'audio/webm' }), 'speech.webm');
      const res = await fetch(`${srv.baseUrl}/api/stt/transcribe`, {
        method: 'POST',
        headers: { Cookie: player, 'Accept-Language': 'en' },
        body: form,
      });
      statuses.push(res.status);
      body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    }
    assert.notEqual(statuses[0], 429);
    assert.notEqual(statuses[1], 429);
    assert.equal(statuses[2], 429);
    assert.equal(body.code, 'rate_limited');
    assert.match(String(body.error), /voice messages/);
  });
});
