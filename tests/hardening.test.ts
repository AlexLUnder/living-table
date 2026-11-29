import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import { io } from 'socket.io-client';
import {
  ENTITY_ID_FIELDS,
  ROUTE_POLICIES,
  collectEntityRefs,
  findNonCanonicalId,
  isCanonicalId,
  matchRoutePolicy,
} from '../server/authz.ts';
import { FILE_SUFFIX_BYTES, randomFileSuffix, withRandomSuffix } from '../server/fileNames.ts';
import { hostnameOf, loopbackHostsAllowed, parseAllowedHosts } from '../server/netConfig.ts';
import {
  NO_DM_PIN_FINGERPRINT,
  dmPinFingerprint,
  newSessionPayload,
  sessionSecretError,
  signSession,
  verifySession,
} from '../server/session.ts';
import {
  connectSocket,
  getFirstCampaignId,
  loginDm,
  loginDmLoopback,
  requestFrom,
  runServerUntilExit,
  sessionCookieFrom,
  startServer,
  type TestServer,
} from './helpers.ts';

const SECRET = 'hardening-test-secret-0123456789abcdef';

describe('unità: host, nomi file, segreto, impronta del PIN, id secondari', () => {
  test('hostnameOf / loopbackHostsAllowed (M1)', () => {
    assert.equal(hostnameOf('LocalHost:3001'), 'localhost');
    assert.equal(hostnameOf('[::1]:3001'), '[::1]');
    assert.equal(hostnameOf('127.0.0.1'), '127.0.0.1');
    assert.equal(hostnameOf('evil.example:80/x'), null);
    assert.equal(hostnameOf('user@localhost'), null);
    assert.deepEqual(parseAllowedHosts(' My.Table, ,other.lan. '), ['my.table', 'other.lan']);

    for (const h of ['localhost:3920', '127.0.0.1:3920', '[::1]:3920', 'localhost']) {
      assert.equal(loopbackHostsAllowed([h], undefined, []), true, h);
    }
    assert.equal(loopbackHostsAllowed(['evil.example:3920'], undefined, []), false);
    assert.equal(loopbackHostsAllowed([], undefined, []), false, 'Host assente');
    assert.equal(loopbackHostsAllowed(['localhost:3920'], 'http://evil.example:3920', []), false);
    assert.equal(loopbackHostsAllowed(['localhost:3920'], 'null', []), false);
    assert.equal(loopbackHostsAllowed(['localhost:3920'], 'http://localhost:5173', []), true);
    assert.equal(loopbackHostsAllowed(['localhost:5173', 'evil.example'], undefined, []), false, 'X-Forwarded-Host estraneo');
    assert.equal(loopbackHostsAllowed(['my.table:3920'], 'https://my.table', ['my.table']), true);
    assert.equal(loopbackHostsAllowed(['localhost.evil.example'], undefined, []), false);
  });

  test('withRandomSuffix: suffissi casuali da almeno 16 caratteri esadecimali, non ricavabili (B4)', () => {
    assert.ok(FILE_SUFFIX_BYTES * 2 >= 16);
    const a = withRandomSuffix('map_upload_3_1700000000000');
    const b = withRandomSuffix('map_upload_3_1700000000000');
    const re = /^map_upload_3_1700000000000_([0-9a-f]+)$/;
    assert.match(a, re);
    assert.match(b, re);
    assert.notEqual(a, b);
    const suffixes = new Set(Array.from({ length: 500 }, () => randomFileSuffix()));
    assert.equal(suffixes.size, 500);
    for (const s of suffixes) assert.match(s, /^[0-9a-f]{24}$/);
  });

  test('sessionSecretError: sotto i 32 caratteri errore, vuoto o lungo ok (B6)', () => {
    assert.equal(sessionSecretError(''), null);
    assert.equal(sessionSecretError('x'.repeat(32)), null);
    assert.match(String(sessionSecretError('x'.repeat(31))), /SESSION_SECRET.*32/);
  });

  test('dmPinFingerprint: cambia con il PIN e con il segreto, marcatore senza PIN; il cookie la conserva (B3)', () => {
    const key = Buffer.from(SECRET);
    const fp1 = dmPinFingerprint(key, 'primo-PIN-123');
    assert.notEqual(fp1, dmPinFingerprint(key, 'secondo-PIN-456'));
    assert.notEqual(fp1, dmPinFingerprint(Buffer.from(`${SECRET}x`), 'primo-PIN-123'));
    assert.equal(dmPinFingerprint(key, ''), NO_DM_PIN_FINGERPRINT);
    assert.ok(!fp1.includes('primo'));
    const token = signSession(newSessionPayload('dm', { pinFp: fp1 }), key);
    assert.equal(verifySession(token, key)?.pinFp, fp1);
    const table = signSession(newSessionPayload('tv', { campaignId: 2, epoch: 3 }), key);
    assert.equal(verifySession(table, key)?.epoch, 3);
    const badEpoch = signSession({ ...newSessionPayload('tv', { campaignId: 2 }), epoch: -1 }, key);
    assert.equal(verifySession(badEpoch, key), null);
  });

  test('collectEntityRefs: parametri, corpo, query, entityType/entityId, sceneCast, elenchi (B1)', () => {
    const spawn = matchRoutePolicy('POST', '/api/campaigns/1/prep/monsters/7/spawn')!;
    assert.deepEqual(
      collectEntityRefs(spawn.policy, spawn.params, { locationId: '9' }).map((r) => `${r.field}:${r.table}:${r.id}`),
      [':monsterId:campaign_monsters:7', 'body.locationId:locations:9']
    );
    const assign = matchRoutePolicy('POST', '/api/prep/items/4/assign')!;
    assert.deepEqual(
      collectEntityRefs(assign.policy, assign.params, { characterId: 5 }).map((r) => `${r.table}:${r.id}`),
      ['characters:5'],
      'l id della riga (fonte della campagna) non viene ricontato'
    );
    const tokens = matchRoutePolicy('POST', '/api/campaigns/1/tokens')!;
    const refs = collectEntityRefs(tokens.policy, tokens.params, {
      locationId: 2,
      entityType: 'npc',
      entityId: 3,
      sceneCast: [{ entityType: 'monster', entityId: 8 }],
      targetCharacterIds: [6, 'x', -1],
      characterId: 'abc',
    }, { characterId: '11' });
    assert.deepEqual(
      refs.map((r) => `${r.table}:${r.id}`).sort(),
      ['campaign_monsters:8', 'characters:11', 'characters:6', 'locations:2', 'npcs:3'].sort()
    );
  });
});

describe('unità: id in forma canonica (B1-bis)', () => {
  /** Grafie che Number() accetta (o quasi) ma che non sono un id canonico. */
  const BAD: unknown[] = ['1e0', [1], '+1', '0x1', '01', ' 1', '1 ', '1.0', 1.5, true, {}, '', 0, -1, '-1', 2 ** 53, 'abc'];
  const GOOD: unknown[] = [1, '1', 42, '42'];
  const SCALAR_FIELDS = [...Object.keys(ENTITY_ID_FIELDS), 'campaignId'];

  test('isCanonicalId', () => {
    for (const v of GOOD) assert.equal(isCanonicalId(v), true, JSON.stringify(v));
    for (const v of BAD) assert.equal(isCanonicalId(v), false, JSON.stringify(v));
  });

  test('campi id di corpo e query: non canonico -> campo segnalato; canonico, null o assente -> ok', () => {
    for (const field of [...SCALAR_FIELDS, 'entityId']) {
      for (const bad of BAD) {
        assert.equal(findNonCanonicalId(null, [], { [field]: bad }), `body.${field}`, `${field}=${JSON.stringify(bad)}`);
      }
      for (const good of [...GOOD, null, undefined]) {
        assert.equal(findNonCanonicalId(null, [], { [field]: good }), null, `${field}=${JSON.stringify(good)}`);
      }
    }
    for (const field of SCALAR_FIELDS) {
      for (const bad of BAD) {
        assert.equal(findNonCanonicalId(null, [], {}, { [field]: bad }), `query.${field}`, `${field}=${JSON.stringify(bad)}`);
      }
      for (const good of GOOD) assert.equal(findNonCanonicalId(null, [], {}, { [field]: good }), null);
    }
  });

  test('sceneCast[].entityId e targetCharacterIds[]', () => {
    for (const bad of BAD) {
      const actor = { id: 'a', entityType: 'npc', entityId: bad };
      assert.notEqual(findNonCanonicalId(null, [], { sceneCast: [actor] }), null, JSON.stringify(bad));
      assert.notEqual(findNonCanonicalId(null, [], { targetCharacterIds: [3, bad] }), null, JSON.stringify(bad));
    }
    // Un elenco dove serve un elenco, uno scalare dove serve un elenco no.
    assert.equal(findNonCanonicalId(null, [], { targetCharacterIds: 3 }), 'body.targetCharacterIds');
    assert.equal(findNonCanonicalId(null, [], { sceneCast: {} }), 'body.sceneCast');
    assert.equal(findNonCanonicalId(null, [], { targetCharacterIds: Array(201).fill(1) }), 'body.targetCharacterIds');
    assert.equal(
      findNonCanonicalId(null, [], {
        sceneCast: [{ id: 'a', entityType: 'npc', entityId: 3 }, { id: 'b', entityType: 'npc', entityId: null }],
        targetCharacterIds: [1, '2'],
      }),
      null
    );
  });

  test('parametri id di ogni route della tabella: grafie non canoniche -> segnalate', () => {
    const badPath = ['1e0', '+1', '0x1', '01', ' 1', '1.0', '1.5', 'true', '-1', '0'];
    let checked = 0;
    for (const policy of ROUTE_POLICIES) {
      const names = policy.path.split('/').filter((seg) => seg.startsWith(':')).map((seg) => seg.slice(1));
      const idNames = names.filter((n) => n === 'id' || n in ENTITY_ID_FIELDS);
      if (idNames.length === 0) continue;
      for (const target of idNames) {
        for (const bad of [...badPath, 'OK']) {
          const urlPath = policy.path
            .split('/')
            .map((seg) => (seg.startsWith(':') ? encodeURIComponent(seg.slice(1) === target && bad !== 'OK' ? bad : '7') : seg))
            .join('/');
          const m = matchRoutePolicy(policy.method, urlPath);
          assert.equal(m?.policy, policy, urlPath);
          const found = findNonCanonicalId(m!.policy, m!.params, {});
          if (bad === 'OK') assert.equal(found, null, urlPath);
          else assert.equal(found, `:${target}`, `${policy.method} ${urlPath}`);
          checked++;
        }
      }
    }
    assert.ok(checked > 400, `controllati ${checked}`);
    // :category / :slot non sono id.
    const audio = matchRoutePolicy('DELETE', '/api/audio/music/battle-01')!;
    assert.equal(findNonCanonicalId(audio.policy, audio.params, {}), null);
  });
});

describe('M1: login DM senza DM_PIN solo con Host e Origin locali', () => {
  let srv: TestServer;
  let allowed: TestServer;

  before(async () => {
    [srv, allowed] = await Promise.all([startServer(), startServer({ ALLOWED_HOSTS: 'my.table' })]);
  });
  after(async () => {
    await Promise.all([srv?.stop(), allowed?.stop()]);
  });

  const dmLogin = (s: TestServer, headers: Record<string, string>) =>
    requestFrom(s.baseUrl, '/api/auth/dm', { method: 'POST', body: {}, headers });

  test('Host estraneo da loopback (DNS rebinding / tunnel con un altro nome) -> 403', async () => {
    const res = await dmLogin(srv, { Host: 'evil.example' });
    assert.equal(res.status, 403);
    assert.equal(res.body.code, 'dm_loopback_only');
    assert.equal(sessionCookieFrom(res.headers), null);
    // Rebinding vero: Host e Origin sono entrambi il nome dell'attaccante (stessa origine).
    const rebound = await dmLogin(srv, {
      Host: `attacker.example:${srv.port}`,
      Origin: `http://attacker.example:${srv.port}`,
    });
    assert.equal(rebound.status, 403);
    assert.equal(rebound.body.code, 'dm_loopback_only');
    assert.equal(sessionCookieFrom(rebound.headers), null);
    const me = await requestFrom(srv.baseUrl, '/api/auth/me', { headers: { Host: 'evil.example' } });
    assert.equal(me.body.dmLogin, 'disabled');
  });

  test('Host locale senza Origin -> 200 (localhost, 127.0.0.1, [::1])', async () => {
    for (const host of [`localhost:${srv.port}`, `127.0.0.1:${srv.port}`, `[::1]:${srv.port}`]) {
      const res = await dmLogin(srv, { Host: host });
      assert.equal(res.status, 200, host);
      assert.ok(sessionCookieFrom(res.headers), host);
    }
    const me = await requestFrom(srv.baseUrl, '/api/auth/me', { headers: { Host: `localhost:${srv.port}` } });
    assert.equal(me.body.dmLogin, 'loopback');
  });

  test('Host locale con Origin estranea -> 403', async () => {
    const res = await dmLogin(srv, { Host: `localhost:${srv.port}`, Origin: 'http://evil.example' });
    assert.equal(res.status, 403);
    assert.equal(sessionCookieFrom(res.headers), null);
    // Stessa origine locale: ammessa.
    const ok = await dmLogin(srv, { Host: `localhost:${srv.port}`, Origin: `http://localhost:${srv.port}` });
    assert.equal(ok.status, 200);
  });

  test('X-Forwarded-Host non conta senza un proxy fidato', async () => {
    const res = await dmLogin(srv, {
      Host: `evil.example:${srv.port}`,
      'X-Forwarded-Host': `localhost:${srv.port}`,
    });
    assert.equal(res.status, 403);
  });

  test('ALLOWED_HOSTS=my.table: Host my.table -> 200, altri nomi -> 403', async () => {
    const ok = await dmLogin(allowed, { Host: `my.table:${allowed.port}` });
    assert.equal(ok.status, 200);
    const withOrigin = await dmLogin(allowed, { Host: `my.table:${allowed.port}`, Origin: `http://my.table:${allowed.port}` });
    assert.equal(withOrigin.status, 200);
    const other = await dmLogin(allowed, { Host: `other.table:${allowed.port}` });
    assert.equal(other.status, 403);
    assert.equal((await dmLogin(allowed, { Host: `localhost:${allowed.port}` })).status, 200);
  });

  test('richiesta di scrittura e handshake socket con Origin diversa da Host: rifiutati anche con sessione valida', async () => {
    const dm = await loginDmLoopback(srv.baseUrl);
    const campaignId = await getFirstCampaignId(srv.baseUrl);
    const foreign: Array<Record<string, string>> = [
      { Origin: 'http://evil.example' },
      { Origin: `http://evil.example:${srv.port}` },
      { Origin: `http://localhost:${srv.port + 1}` },
      { Origin: 'null' },
      // X-Forwarded-Host falso: senza TRUST_PROXY non rende "stessa origine" una richiesta estranea.
      { Origin: 'http://evil.example', 'X-Forwarded-Host': 'evil.example' },
    ];
    for (const headers of foreign) {
      const res = await requestFrom(srv.baseUrl, `/api/campaigns/${campaignId}/combat/end`, {
        method: 'POST',
        cookie: dm,
        headers,
        body: {},
      });
      assert.equal(res.status, 403, JSON.stringify(headers));
      assert.equal(res.body.code, 'origin_not_allowed');
    }
    const same = await requestFrom(srv.baseUrl, `/api/campaigns/${campaignId}/combat/end`, {
      method: 'POST',
      cookie: dm,
      headers: { Origin: srv.baseUrl },
      body: {},
    });
    assert.equal(same.status, 200);

    const good = await connectSocket(srv.baseUrl, dm);
    good.disconnect();
    for (const origin of ['http://evil.example', `http://evil.example:${srv.port}`]) {
      await assert.rejects(
        new Promise((resolve, reject) => {
          const bad = io(srv.baseUrl, {
            transports: ['websocket'],
            reconnection: false,
            forceNew: true,
            extraHeaders: { Cookie: dm, Origin: origin },
          });
          bad.once('connect', () => {
            bad.disconnect();
            resolve(true);
          });
          bad.once('connect_error', (err) => {
            bad.close();
            reject(err);
          });
        }),
        origin
      );
    }
  });
});

describe('B6: SESSION_SECRET corta', () => {
  test('SESSION_SECRET sotto i 32 caratteri: uscita 78 con messaggio chiaro', async () => {
    const out = await runServerUntilExit({ SESSION_SECRET: 'troppo-corta-0123456789' });
    assert.equal(out.code, 78, out.output);
    assert.match(out.output, /SESSION_SECRET is too short/);
    assert.match(out.output, /32/);
  });
});

describe('B3: cambiare DM_PIN fa uscire i DM', () => {
  const PIN1 = 'Primo-PIN-1234';
  const PIN2 = 'Secondo-PIN-5678';
  let first: TestServer;
  let changed: TestServer;
  let noPin: TestServer;

  before(async () => {
    [first, changed, noPin] = await Promise.all([
      startServer({ SESSION_SECRET: SECRET, DM_PIN: PIN1 }),
      startServer({ SESSION_SECRET: SECRET, DM_PIN: PIN2 }),
      startServer({ SESSION_SECRET: SECRET }),
    ]);
  });
  after(async () => {
    await Promise.all([first?.stop(), changed?.stop(), noPin?.stop()]);
  });

  const dmRoute = (s: TestServer, cookie: string) =>
    requestFrom(s.baseUrl, '/api/campaigns', { method: 'POST', cookie, body: { title: 'Prova' } });

  test('il cookie DM firmato con il vecchio PIN non vale col nuovo PIN (stesso segreto)', async () => {
    const oldCookie = await loginDm(first.baseUrl, PIN1);
    assert.equal((await dmRoute(first, oldCookie)).status, 200, 'valido con lo stesso PIN');

    const res = await dmRoute(changed, oldCookie);
    assert.equal(res.status, 401);
    assert.equal(res.body.code, 'auth_required');
    const me = await requestFrom(changed.baseUrl, '/api/auth/me', { cookie: oldCookie });
    assert.equal(me.body.session, null);
    await assert.rejects(connectSocket(changed.baseUrl, oldCookie), /unauthorized/);
    // Senza PIN (solo loopback) vale un'altra impronta: anche lì il vecchio cookie non vale.
    assert.equal((await dmRoute(noPin, oldCookie)).status, 401);

    // Il nuovo PIN dà una sessione valida solo con quel PIN.
    const newCookie = await loginDm(changed.baseUrl, PIN2);
    assert.equal((await dmRoute(changed, newCookie)).status, 200);
    assert.equal((await dmRoute(first, newCookie)).status, 401);

    // Un cookie DM senza impronta (firmato col segreto giusto) non vale.
    const bare = signSession(newSessionPayload('dm'), Buffer.from(SECRET));
    assert.equal((await dmRoute(first, `lt_session=${bare}`)).status, 401);
  });
});

describe('B4: nomi delle mappe caricate', () => {
  let srv: TestServer;

  before(async () => {
    srv = await startServer();
  });
  after(async () => {
    await srv?.stop();
  });

  test('due caricamenti sullo stesso luogo: nomi con suffisso casuale; file vecchi ancora serviti', async () => {
    const dm = await loginDmLoopback(srv.baseUrl);
    const campaignId = await getFirstCampaignId(srv.baseUrl);
    const state = (await requestFrom(srv.baseUrl, `/api/campaigns/${campaignId}/state?role=dm`, { cookie: dm })).body as {
      locations: Array<{ id: number }>;
    };
    const locationId = state.locations[0].id;
    const png = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
      'base64'
    );
    const names: string[] = [];
    for (let i = 0; i < 2; i++) {
      const form = new FormData();
      form.append('image', new Blob([png], { type: 'image/png' }), 'mappa.png');
      const res = await fetch(`${srv.baseUrl}/api/locations/${locationId}/map-upload`, {
        method: 'POST',
        headers: { Cookie: dm },
        body: form,
      });
      assert.equal(res.status, 200);
      const url = ((await res.json()) as { location: { mapImageUrl: string } }).location.mapImageUrl;
      const m = url.match(new RegExp(`^/generated/map_upload_${locationId}_\\d+_([0-9a-f]{24})\\.png$`));
      assert.ok(m, url);
      names.push(m![1]);
      const served = await fetch(`${srv.baseUrl}${url}`, { headers: { Cookie: dm } });
      assert.equal(served.status, 200, 'l URL salvato funziona');
    }
    assert.notEqual(names[0], names[1]);

    // Un file con il vecchio schema di nomi resta servito.
    fs.writeFileSync(path.join(srv.tmpDir, 'generated', `map_upload_${locationId}_1700000000000.png`), png);
    const legacy = await fetch(`${srv.baseUrl}/generated/map_upload_${locationId}_1700000000000.png`, { headers: { Cookie: dm } });
    assert.equal(legacy.status, 200);
  });
});
