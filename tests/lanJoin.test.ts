import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import { io, type Socket } from 'socket.io-client';
import {
  getFirstCampaignId,
  getJoinCode,
  loginDmLoopback,
  requestFrom,
  runServerUntilExit,
  sessionCookieFrom,
  startServer,
  type TestServer,
} from './helpers.ts';

// I test girano su 127.0.0.x: il loopback non è mai «rete di casa». LT_TEST_LAN_PEER (solo con
// NODE_ENV=test e dai sorgenti TypeScript) fa trattare 127.0.0.2 come un dispositivo di casa.
const LAN_PEER = '127.0.0.2';
const OTHER_PEER = '127.0.0.3';
const LAN_ENV = {
  TRUSTED_LAN_CIDRS: '192.168.77.0/24',
  HOST: '127.0.0.1',
  LT_TEST_LAN_PEER: LAN_PEER,
};

type Json = Record<string, unknown>;

async function lobby(srv: TestServer, localAddress?: string, headers?: Record<string, string>) {
  const res = await requestFrom(srv.baseUrl, '/api/campaigns', { localAddress, headers });
  return (res.body.campaigns as Array<{ id: number; lanJoin?: boolean }>) ?? [];
}

async function setLanJoin(srv: TestServer, dm: string, campaignId: number, enabled: boolean) {
  const res = await requestFrom(srv.baseUrl, `/api/campaigns/${campaignId}/lan-join`, {
    method: 'PUT',
    cookie: dm,
    body: { enabled },
  });
  assert.equal(res.status, 200, JSON.stringify(res.body));
}

function join(
  srv: TestServer,
  campaignId: number,
  role: 'player' | 'tv',
  opts: { localAddress?: string; headers?: Record<string, string>; joinCode?: string; cookie?: string; characterId?: number } = {}
) {
  return requestFrom(srv.baseUrl, '/api/auth/join', {
    method: 'POST',
    localAddress: opts.localAddress,
    headers: opts.headers,
    cookie: opts.cookie,
    body: { campaignId, role, joinCode: opts.joinCode ?? '', characterId: opts.characterId },
  });
}

/**
 * Ingresso rifiutato: nessuna sessione. 401 (codice richiesto) oppure 429 se l'indirizzo ha già
 * accumulato troppi codici errati in questo file (il limitatore dei PIN è per indirizzo).
 */
function assertRefused(res: { status: number; headers: import('node:http').IncomingHttpHeaders }, label = ''): void {
  assert.ok(res.status === 401 || res.status === 429, `${label}: ${res.status}`);
  assert.equal(sessionCookieFrom(res.headers), null, label);
}

function socketFrom(srv: TestServer, cookie: string, localAddress: string): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const s = io(srv.baseUrl, {
      transports: ['websocket'],
      reconnection: false,
      forceNew: true,
      localAddress,
      extraHeaders: { Cookie: cookie },
    } as Parameters<typeof io>[1]);
    s.once('connect', () => resolve(s));
    s.once('connect_error', (err) => {
      s.close();
      reject(err);
    });
  });
}

describe('avvio: configurazione della rete di casa', () => {
  const cases: Array<[string, Record<string, string>, RegExp]> = [
    ['loopback in TRUSTED_LAN_CIDRS', { TRUSTED_LAN_CIDRS: '127.0.0.0/24' }, /loopback/],
    ['0.0.0.0/0', { TRUSTED_LAN_CIDRS: '0.0.0.0/0' }, /not a private/],
    ['10.0.0.0/8 troppo largo', { TRUSTED_LAN_CIDRS: '10.0.0.0/8' }, /too wide/],
    ['172.16.0.0/12 intero', { TRUSTED_LAN_CIDRS: '172.16.0.0/12' }, /too wide/],
    ['Tailscale', { TRUSTED_LAN_CIDRS: '100.64.0.0/10' }, /Tailscale/],
    ['IPv6', { TRUSTED_LAN_CIDRS: 'fd00::/64' }, /IPv6/],
    ['HOST vuoto con la rete di casa', { TRUSTED_LAN_CIDRS: '192.168.1.0/24', HOST: '' }, /explicit IP addresses/],
    ['HOST 0.0.0.0 con la rete di casa', { TRUSTED_LAN_CIDRS: '192.168.1.0/24', HOST: '0.0.0.0' }, /explicit IP addresses/],
    ['HOST :: con la rete di casa', { TRUSTED_LAN_CIDRS: '192.168.1.0/24', HOST: '127.0.0.1,::' }, /explicit IP addresses/],
    ['LAN_EXCLUDE_IPS malformata', { LAN_EXCLUDE_IPS: 'router' }, /LAN_EXCLUDE_IPS/],
    ['INVITE_BASE_URLS con percorso', { INVITE_BASE_URLS: 'https://table.example/app' }, /INVITE_BASE_URLS/],
    ['INVITE_BASE_URLS con credenziali', { INVITE_BASE_URLS: 'https://u:p@table.example' }, /credentials/],
    ['INVITE_BASE_URLS non http', { INVITE_BASE_URLS: 'ftp://table.example' }, /http/],
  ];
  for (const [name, env, re] of cases) {
    test(`${name} -> uscita 78`, async () => {
      const { code, output } = await runServerUntilExit(env);
      assert.equal(code, 78, output);
      assert.match(output, re);
    });
  }
});

describe('ingresso senza codice dalla rete di casa', () => {
  let srv: TestServer;
  let dm: string;
  let campaignId: number;
  let characterId: number;

  before(async () => {
    srv = await startServer(LAN_ENV);
    dm = await loginDmLoopback(srv.baseUrl);
    campaignId = await getFirstCampaignId(srv.baseUrl);
    const state = await requestFrom(srv.baseUrl, `/api/campaigns/${campaignId}/state?role=dm`, { cookie: dm });
    characterId = (state.body.characters as Array<{ id: number }>)[0].id;
  });
  after(async () => {
    await srv?.stop();
  });

  test('l alias di test viene annunciato a voce alta nel log', () => {
    assert.match(srv.output(), /TEST MODE: LT_TEST_LAN_PEER=127\.0\.0\.2/);
  });

  test('opzione spenta (predefinito): serve il codice anche dalla rete di casa', async () => {
    const invite = await requestFrom(srv.baseUrl, `/api/campaigns/${campaignId}/invite`, { cookie: dm });
    assert.deepEqual(invite.body.lan, { configured: true, enabled: false });
    assert.equal((await lobby(srv, LAN_PEER))[0].lanJoin, false);
    const res = await join(srv, campaignId, 'player', { localAddress: LAN_PEER });
    assert.equal(res.status, 401);
    assert.equal(res.body.code, 'join_code_wrong');
  });

  test('opzione accesa: giocatore e TV entrano senza codice, sessione lan di 12 ore, mai DM', async () => {
    await setLanJoin(srv, dm, campaignId, true);
    const list = await lobby(srv, LAN_PEER);
    assert.equal(list[0].lanJoin, true);
    // Il flag dipende dalla richiesta: da fuori, dal loopback o con un Origin incoerente è falso.
    assert.equal((await lobby(srv, OTHER_PEER))[0].lanJoin, false);
    assert.equal((await lobby(srv, '127.0.0.1'))[0].lanJoin, false);
    assert.equal((await lobby(srv, LAN_PEER, { Origin: 'http://evil.example' }))[0].lanJoin, false);
    assert.ok(!JSON.stringify(list).includes('192.168.77'), 'gli intervalli non vengono mai esposti');

    const player = await join(srv, campaignId, 'player', { localAddress: LAN_PEER, characterId });
    assert.equal(player.status, 200, JSON.stringify(player.body));
    const cookie = sessionCookieFrom(player.headers);
    assert.ok(cookie);
    const session = player.body.session as Json;
    assert.equal(session.role, 'player');
    assert.equal(session.kind, 'lan');
    const ttl = Number(session.expiresAt) - Math.floor(Date.now() / 1000);
    assert.ok(ttl > 12 * 3600 - 60 && ttl <= 12 * 3600, String(ttl));
    assert.match(String(player.headers['set-cookie']), /Max-Age=43\d\d\d/);

    const state = await requestFrom(srv.baseUrl, `/api/campaigns/${campaignId}/state`, { cookie: cookie!, localAddress: LAN_PEER });
    assert.equal(state.status, 200);

    const tv = await join(srv, campaignId, 'tv', { localAddress: LAN_PEER });
    assert.equal(tv.status, 200);
    assert.equal((tv.body.session as Json).role, 'tv');
    assert.equal((tv.body.session as Json).kind, 'lan');

    // Mai DM: le route DM rispondono 403, e il login DM senza PIN resta solo per la macchina stessa.
    const dmRoute = await requestFrom(srv.baseUrl, `/api/campaigns/${campaignId}/invite`, { cookie: cookie!, localAddress: LAN_PEER });
    assert.equal(dmRoute.status, 403);
    const dmLogin = await requestFrom(srv.baseUrl, '/api/auth/dm', { method: 'POST', body: { pin: '' }, cookie: cookie!, localAddress: LAN_PEER });
    assert.equal(dmLogin.status, 403);
    const badRole = await requestFrom(srv.baseUrl, '/api/auth/join', {
      method: 'POST',
      localAddress: LAN_PEER,
      body: { campaignId, role: 'dm', joinCode: '' },
    });
    assert.equal(badRole.status, 400);

    // Cambiare posto resta una sessione lan (non diventa una sessione piena di 30 giorni).
    const again = await join(srv, campaignId, 'tv', { localAddress: LAN_PEER, cookie: cookie! });
    assert.equal(again.status, 200);
    assert.equal((again.body.session as Json).kind, 'lan');
  });

  test('intestazioni di inoltro, peer non fidato o Host estraneo: serve il codice', async () => {
    for (const h of ['X-Forwarded-For', 'Forwarded', 'X-Real-IP']) {
      const res = await join(srv, campaignId, 'player', { localAddress: LAN_PEER, headers: { [h]: '192.168.77.5' } });
      assertRefused(res, h);
    }
    assertRefused(await join(srv, campaignId, 'player', { localAddress: OTHER_PEER }), 'other');
    assertRefused(await join(srv, campaignId, 'player', { localAddress: '127.0.0.1' }), 'loopback');
    const rebinding = await join(srv, campaignId, 'player', {
      localAddress: LAN_PEER,
      headers: { Host: `evil.example:${srv.port}` },
    });
    assertRefused(rebinding, 'rebinding');
    // Con il codice giusto si entra comunque (sessione normale).
    const code = await getJoinCode(srv.baseUrl, dm, campaignId);
    const withCode = await join(srv, campaignId, 'player', { localAddress: OTHER_PEER, joinCode: code });
    assert.equal(withCode.status, 200);
    assert.equal((withCode.body.session as Json).kind, undefined);
  });

  test('sessione lan usata da un altro indirizzo, con inoltro o con Host estraneo -> 401; socket idem', async () => {
    const res = await join(srv, campaignId, 'player', { localAddress: LAN_PEER });
    const cookie = sessionCookieFrom(res.headers)!;
    const path = `/api/campaigns/${campaignId}/state`;
    assert.equal((await requestFrom(srv.baseUrl, path, { cookie, localAddress: LAN_PEER })).status, 200);
    assert.equal((await requestFrom(srv.baseUrl, path, { cookie, localAddress: OTHER_PEER })).status, 401);
    assert.equal((await requestFrom(srv.baseUrl, path, { cookie, localAddress: '127.0.0.1' })).status, 401);
    assert.equal(
      (await requestFrom(srv.baseUrl, path, { cookie, localAddress: LAN_PEER, headers: { 'X-Forwarded-For': '1.2.3.4' } })).status,
      401
    );
    assert.equal(
      (await requestFrom(srv.baseUrl, path, { cookie, localAddress: LAN_PEER, headers: { Host: `evil.example:${srv.port}` } })).status,
      401
    );

    const ok = await socketFrom(srv, cookie, LAN_PEER);
    ok.disconnect();
    await assert.rejects(socketFrom(srv, cookie, OTHER_PEER), /unauthorized/);
  });

  test('«Fai uscire tutti» invalida subito le sessioni lan', async () => {
    const res = await join(srv, campaignId, 'player', { localAddress: LAN_PEER });
    const cookie = sessionCookieFrom(res.headers)!;
    const revoke = await requestFrom(srv.baseUrl, `/api/campaigns/${campaignId}/sessions/revoke`, { method: 'POST', cookie: dm });
    assert.equal(revoke.status, 200);
    assert.equal(
      (await requestFrom(srv.baseUrl, `/api/campaigns/${campaignId}/state`, { cookie, localAddress: LAN_PEER })).status,
      401
    );
  });

  test('spegnere l opzione invalida subito le sessioni lan e chiude i loro socket', async () => {
    const res = await join(srv, campaignId, 'player', { localAddress: LAN_PEER });
    const cookie = sessionCookieFrom(res.headers)!;
    const code = await getJoinCode(srv.baseUrl, dm, campaignId);
    const normal = sessionCookieFrom((await join(srv, campaignId, 'player', { localAddress: OTHER_PEER, joinCode: code })).headers)!;
    const sock = await socketFrom(srv, cookie, LAN_PEER);
    const closed = new Promise<string>((resolve) => sock.once('auth:error', (p: { code: string }) => resolve(p.code)));
    await setLanJoin(srv, dm, campaignId, false);
    assert.equal(await closed, 'session_revoked');
    sock.close();
    assert.equal(
      (await requestFrom(srv.baseUrl, `/api/campaigns/${campaignId}/state`, { cookie, localAddress: LAN_PEER })).status,
      401
    );
    // Le sessioni entrate con il codice non cambiano.
    assert.equal(
      (await requestFrom(srv.baseUrl, `/api/campaigns/${campaignId}/state`, { cookie: normal, localAddress: OTHER_PEER })).status,
      200
    );
    assertRefused(await join(srv, campaignId, 'player', { localAddress: LAN_PEER }), 'after off');
  });

  test('l opzione si cambia solo da DM', async () => {
    const code = await getJoinCode(srv.baseUrl, dm, campaignId);
    const player = sessionCookieFrom((await join(srv, campaignId, 'player', { joinCode: code })).headers)!;
    const res = await requestFrom(srv.baseUrl, `/api/campaigns/${campaignId}/lan-join`, {
      method: 'PUT',
      cookie: player,
      body: { enabled: true },
    });
    assert.equal(res.status, 403);
    const anon = await requestFrom(srv.baseUrl, `/api/campaigns/${campaignId}/lan-join`, { method: 'PUT', body: { enabled: true } });
    assert.equal(anon.status, 401);
  });
});

describe('cambiare TRUSTED_LAN_CIDRS fa uscire le sessioni lan', () => {
  const shared = fs.mkdtempSync(path.join(os.tmpdir(), 'living-table-lan-'));
  const secret = 'x'.repeat(40);
  const envFor = () => ({ DB_PATH: path.join(shared, 'shared.db'), SESSION_SECRET: secret });
  after(() => {
    fs.rmSync(shared, { recursive: true, force: true });
  });

  test('stessa configurazione dopo il riavvio: valida; configurazione diversa: 401', async () => {
    let srv = await startServer(LAN_ENV, { envFor });
    let cookie = '';
    let campaignId = 0;
    try {
      const dm = await loginDmLoopback(srv.baseUrl);
      campaignId = await getFirstCampaignId(srv.baseUrl);
      await setLanJoin(srv, dm, campaignId, true);
      cookie = sessionCookieFrom((await join(srv, campaignId, 'tv', { localAddress: LAN_PEER })).headers)!;
      assert.ok(cookie);
    } finally {
      await srv.stop();
    }
    srv = await startServer(LAN_ENV, { envFor });
    try {
      const res = await requestFrom(srv.baseUrl, `/api/campaigns/${campaignId}/state`, { cookie, localAddress: LAN_PEER });
      assert.equal(res.status, 200);
    } finally {
      await srv.stop();
    }
    srv = await startServer({ ...LAN_ENV, TRUSTED_LAN_CIDRS: '192.168.78.0/24' }, { envFor });
    try {
      const res = await requestFrom(srv.baseUrl, `/api/campaigns/${campaignId}/state`, { cookie, localAddress: LAN_PEER });
      assert.equal(res.status, 401);
    } finally {
      await srv.stop();
    }
  });
});

describe('alias di test ignorato fuori da NODE_ENV=test', () => {
  let srv: TestServer;
  before(async () => {
    srv = await startServer({ ...LAN_ENV, NODE_ENV: 'production' });
  });
  after(async () => {
    await srv?.stop();
  });

  test('con NODE_ENV=production l alias non vale: serve il codice', async () => {
    assert.match(srv.output(), /LT_TEST_LAN_PEER ignored/);
    assert.doesNotMatch(srv.output(), /TEST MODE/);
    const dm = await loginDmLoopback(srv.baseUrl);
    const campaignId = await getFirstCampaignId(srv.baseUrl);
    await setLanJoin(srv, dm, campaignId, true);
    const res = await join(srv, campaignId, 'player', { localAddress: LAN_PEER });
    assert.equal(res.status, 401);
  });
});

describe('HOST con più indirizzi', () => {
  let srv: TestServer;
  before(async () => {
    srv = await startServer({ HOST: '127.0.0.1,127.0.0.5' });
  });
  after(async () => {
    await srv?.stop();
  });

  test('risponde su ogni indirizzo indicato', async () => {
    const res = await fetch(`http://127.0.0.5:${srv.port}/api/campaigns`);
    assert.equal(res.status, 200);
    assert.match(srv.output(), new RegExp(`127\\.0\\.0\\.5:${srv.port}`));
    await assert.rejects(fetch(`http://127.0.0.6:${srv.port}/api/campaigns`));
  });
});
