import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { ROUTE_POLICIES, matchRoutePolicy, normalizeRoutePath } from '../server/authz.ts';
import { newSessionPayload, signSession } from '../server/session.ts';
import {
  getFirstCampaignId,
  getJoinCode,
  joinTable,
  loginDm,
  loginDmLoopback,
  requestFrom,
  sessionCookieFrom,
  startServer,
  type TestServer,
} from './helpers.ts';

const serverSource = fs.readFileSync(
  path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'server', 'index.ts'),
  'utf8'
);
/** Tutte le route registrate in server/index.ts (metodo + percorso). */
const ROUTES = Array.from(
  serverSource.matchAll(/^app\.(get|post|put|patch|delete)\(\s*'([^']+)'/gm),
  (m) => ({ method: m[1].toUpperCase(), path: m[2] })
);
const PUBLIC = new Set(ROUTE_POLICIES.filter((p) => p.access === 'public').map((p) => `${p.method} ${p.path}`));

/** Percorso concreto: ogni parametro diventa 1. */
const concrete = (p: string) => p.replace(/:[A-Za-z]+/g, '1');

interface Snap {
  campaign: { id: number; dmNotes: string; joinCode?: string; hasDmPin: boolean; tension: number };
  characters: Array<{ id: number; name: string; hp: number; maxHp: number; secrets?: string }>;
  npcs: Array<{ id: number; secrets?: string }>;
  mapTokens: Array<{ id: number; entityType: string; entityId: number | null }>;
  campaignMonsters: unknown[];
}

describe('tabella delle autorizzazioni', () => {
  test('ogni route registrata ha una regola esplicita e ogni regola corrisponde a una route', () => {
    assert.ok(ROUTES.length > 80, `route trovate: ${ROUTES.length}`);
    const registered = new Set(ROUTES.map((r) => `${r.method} ${normalizeRoutePath(r.path)}`));
    const policies = new Set(ROUTE_POLICIES.map((p) => `${p.method} ${normalizeRoutePath(p.path)}`));
    for (const r of registered) assert.ok(policies.has(r), `route senza regola: ${r}`);
    for (const p of policies) assert.ok(registered.has(p), `regola senza route: ${p}`);
  });

  test('una route sconosciuta non ha regola (default: solo DM)', () => {
    assert.equal(matchRoutePolicy('POST', '/api/qualcosa/di/nuovo'), null);
    assert.equal(matchRoutePolicy('GET', '/api/campaigns/1/state')?.policy.access, 'member');
    assert.equal(matchRoutePolicy('HEAD', '/api/health')?.policy.access, 'public');
  });
});

describe('autenticazione e ruoli (senza DM_PIN, DM da loopback)', () => {
  let srv: TestServer;
  let dm: string;
  let campaignId: number;
  let joinCode: string;
  let snapDm: Snap;
  let pcA: number;
  let pcB: number;
  let player: string;

  const api = (urlPath: string, opts: { method?: string; body?: unknown; cookie?: string; localAddress?: string } = {}) =>
    requestFrom(srv.baseUrl, urlPath, opts);

  before(async () => {
    srv = await startServer();
    dm = await loginDmLoopback(srv.baseUrl);
    campaignId = await getFirstCampaignId(srv.baseUrl);
    joinCode = await getJoinCode(srv.baseUrl, dm, campaignId);
    snapDm = (await api(`/api/campaigns/${campaignId}/state?role=dm`, { cookie: dm })).body as unknown as Snap;
    [pcA, pcB] = snapDm.characters.map((c) => c.id);
    player = await joinTable(srv.baseUrl, { campaignId, joinCode, role: 'player', characterId: pcA });
  });
  after(async () => {
    await srv?.stop();
  });

  test('a. senza sessione: un campione di route di scrittura per area risponde 401', async () => {
    const samples: Array<[string, string, unknown?]> = [
      ['PATCH', `/api/campaigns/${campaignId}`, { dmPin: '' }],
      ['POST', '/api/campaigns', { title: 'Intrusa' }],
      ['PATCH', `/api/characters/${pcA}`, { hp: 1 }],
      ['PATCH', `/api/npcs/${snapDm.npcs[0].id}`, { secrets: 'x' }],
      ['POST', `/api/campaigns/${campaignId}/locations`, { name: 'X' }],
      ['PATCH', `/api/tokens/${snapDm.mapTokens[0].id}`, { x: 1 }],
      ['POST', `/api/campaigns/${campaignId}/prep/monsters`, { name: 'Goblin' }],
      ['POST', `/api/campaigns/${campaignId}/visuals/generate`, {}],
      ['PUT', '/api/ai/settings', { cloudLlmFastModel: 'x' }],
      ['POST', '/api/audio/upload', {}],
      ['GET', `/api/campaigns/${campaignId}/export`],
      ['GET', `/api/campaigns/${campaignId}/state?role=dm`],
      ['GET', '/api/audio/library'],
    ];
    for (const [method, urlPath, body] of samples) {
      const res = await api(urlPath, { method, body });
      assert.equal(res.status, 401, `${method} ${urlPath} -> ${res.status}`);
      assert.equal(res.body.code, 'auth_required');
    }
    const settings = await api('/api/ai/settings');
    assert.equal(settings.status, 401);
  });

  test('a. sweep: nessuna route non pubblica risponde 2xx senza sessione', async () => {
    for (const r of ROUTES) {
      if (PUBLIC.has(`${r.method} ${r.path}`)) continue;
      const res = await api(concrete(r.path), { method: r.method, body: r.method === 'GET' ? undefined : {} }).catch(
        (err: unknown) => {
          throw new Error(`${r.method} ${r.path}: ${String(err)}`);
        }
      );
      assert.ok(res.status === 401, `${r.method} ${r.path} -> ${res.status}`);
    }
    // Maiuscole e barre finali non aggirano il controllo (Express non distingue le maiuscole).
    for (const urlPath of [`/API/campaigns/${campaignId}/state?role=dm`, `/Api/Campaigns/${campaignId}/export`, `/api/campaigns/${campaignId}/state/`]) {
      assert.equal((await api(urlPath)).status, 401, urlPath);
    }
    assert.equal((await api('/API/campaigns', { method: 'POST', body: { title: 'x' } })).status, 401);
    assert.equal((await api('/GENERATED/x.png')).status, 401);
    // Statici protetti, Lobby pubblica.
    assert.equal((await api('/generated/qualsiasi.png')).status, 401);
    assert.equal((await api('/audio/music/x.mp3')).status, 401);
    assert.equal((await api('/api/campaigns')).status, 200);
    assert.equal((await api('/api/health')).status, 200);
  });

  test('a. la lista pubblica delle campagne non espone segreti né codici', async () => {
    const res = await api('/api/campaigns');
    const text = JSON.stringify(res.body);
    assert.ok(!text.includes(joinCode), 'nessun codice di accesso nella Lobby');
    const camp = (res.body.campaigns as Array<Record<string, unknown>>)[0];
    // lanJoin: solo un booleano calcolato per questa richiesta (ingresso senza codice dalla rete di casa).
    assert.deepEqual(Object.keys(camp).sort(), ['characters', 'hasDmPin', 'id', 'lanJoin', 'language', 'setting', 'title']);
    assert.equal(camp.lanJoin, false);
    const pc = (camp.characters as Array<Record<string, unknown>>)[0];
    assert.deepEqual(Object.keys(pc).sort(), ['charClass', 'id', 'level', 'name', 'portraitUrl', 'race']);
  });

  test('b. giocatore: le route DM rispondono 403', async () => {
    const dmRoutes: Array<[string, string, unknown?]> = [
      ['PATCH', `/api/npcs/${snapDm.npcs[0].id}`, { secrets: 'x' }],
      ['POST', `/api/campaigns/${campaignId}/combat/start`, {}],
      ['PUT', '/api/ai/settings', { cloudLlmFastModel: 'x' }],
      ['POST', '/api/ai/settings/test', {}],
      ['POST', '/api/campaigns', { title: 'X' }],
      ['GET', `/api/campaigns/${campaignId}/export`],
      ['POST', `/api/campaigns/${campaignId}/join-code/regenerate`, {}],
      ['DELETE', `/api/characters/${pcB}`],
      ['PATCH', `/api/campaigns/${campaignId}`, { dmPin: '' }],
      ['POST', `/api/campaigns/${campaignId}/characters`, { name: 'Clone' }],
      ['POST', '/api/tts/speak', { campaignId, text: 'ciao' }],
    ];
    for (const [method, urlPath, body] of dmRoutes) {
      const res = await api(urlPath, { method, body, cookie: player });
      assert.equal(res.status, 403, `${method} ${urlPath} -> ${res.status}`);
    }
  });

  test('b. giocatore: GET state ignora ?role=dm e non contiene segreti', async () => {
    const res = await api(`/api/campaigns/${campaignId}/state?role=dm&characterId=${pcB}`, { cookie: player });
    assert.equal(res.status, 200);
    const snap = res.body as unknown as Snap;
    assert.ok(snapDm.npcs.some((n) => (n.secrets ?? '').length > 0), 'il DM vede i segreti degli NPC');
    assert.ok(snap.npcs.every((n) => !n.secrets), 'nessun segreto NPC per il giocatore');
    assert.equal(snap.campaign.dmNotes, '');
    assert.equal(snap.campaign.joinCode, undefined);
    assert.deepEqual(snap.campaignMonsters, []);
    const settings = await api('/api/ai/settings', { cookie: player });
    assert.equal(settings.status, 200);
    assert.equal(settings.body.cloudLlmBaseUrl, undefined, 'nessun base URL per i giocatori');
    assert.equal(settings.body.cloudLlmApiKeyPreview, undefined);
  });

  test('b. giocatore: non legge un altra campagna', async () => {
    const created = await api('/api/campaigns', { method: 'POST', cookie: dm, body: { title: 'Altro tavolo' } });
    assert.equal(created.status, 200);
    const otherId = (created.body.campaign as { id: number }).id;
    const res = await api(`/api/campaigns/${otherId}/state`, { cookie: player });
    assert.equal(res.status, 403);
    assert.equal(res.body.code, 'other_campaign');
  });

  test('b. giocatore: modifica solo il proprio personaggio e solo i campi della scheda', async () => {
    const other = await api(`/api/characters/${pcB}`, { method: 'PATCH', cookie: player, body: { hp: 1 } });
    assert.equal(other.status, 403);
    const restOther = await api(`/api/characters/${pcB}/rest`, { method: 'POST', cookie: player, body: { kind: 'short' } });
    assert.equal(restOther.status, 403);

    const own = await api(`/api/characters/${pcA}`, {
      method: 'PATCH',
      cookie: player,
      body: { hp: 3, secrets: 'scritto dal giocatore', conditions: ['stordito'] },
    });
    assert.equal(own.status, 200, JSON.stringify(own.body));
    const after = (await api(`/api/campaigns/${campaignId}/state?role=dm`, { cookie: dm })).body as unknown as Snap;
    const pc = after.characters.find((c) => c.id === pcA)!;
    assert.equal(pc.hp, 3);
    assert.notEqual(pc.secrets, 'scritto dal giocatore');
    const rest = await api(`/api/characters/${pcA}/rest`, { method: 'POST', cookie: player, body: { kind: 'long' } });
    assert.equal(rest.status, 200);
  });

  test('c. TV: sola lettura', async () => {
    const tv = await joinTable(srv.baseUrl, { campaignId, joinCode, role: 'tv' });
    const state = await api(`/api/campaigns/${campaignId}/state?role=dm`, { cookie: tv });
    assert.equal(state.status, 200);
    assert.ok((state.body as unknown as Snap).npcs.every((n) => !n.secrets));
    for (const [method, urlPath, body] of [
      ['PATCH', `/api/characters/${pcA}`, { hp: 1 }],
      ['POST', `/api/characters/${pcA}/rest`, { kind: 'short' }],
      ['POST', `/api/campaigns/${campaignId}/characters`, { name: 'TV' }],
      ['POST', '/api/stt/transcribe', {}],
      ['POST', `/api/campaigns/${campaignId}/tv/overlay`, { overlay: null }],
    ] as Array<[string, string, unknown]>) {
      const res = await api(urlPath, { method, body, cookie: tv });
      assert.equal(res.status, 403, `${method} ${urlPath} -> ${res.status}`);
    }
  });

  test('e. codice di accesso: errato 401, giusto 200, rigenerato: il vecchio non vale, le sessioni restano', async () => {
    const wrong = await api('/api/auth/join', {
      method: 'POST',
      localAddress: '127.0.0.20',
      body: { campaignId, joinCode: 'ZZZZZZ', role: 'player', characterId: pcB },
    });
    assert.equal(wrong.status, 401);
    assert.equal(wrong.body.code, 'join_code_wrong');
    assert.equal(sessionCookieFrom(wrong.headers), null);

    const badChar = await api('/api/auth/join', {
      method: 'POST',
      localAddress: '127.0.0.20',
      body: { campaignId, joinCode, role: 'player', characterId: 999999 },
    });
    assert.equal(badChar.status, 400);

    const regen = await api(`/api/campaigns/${campaignId}/join-code/regenerate`, { method: 'POST', cookie: dm });
    assert.equal(regen.status, 200);
    const newCode = String(regen.body.joinCode);
    assert.match(newCode, /^[A-HJKMNP-Z2-9]{6}$/);
    assert.notEqual(newCode, joinCode);
    assert.equal(await getJoinCode(srv.baseUrl, dm, campaignId), newCode);

    const old = await api('/api/auth/join', {
      method: 'POST',
      localAddress: '127.0.0.21',
      body: { campaignId, joinCode, role: 'tv' },
    });
    assert.equal(old.status, 401);
    const fresh = await joinTable(srv.baseUrl, { campaignId, joinCode: newCode.toLowerCase(), role: 'tv', localAddress: '127.0.0.21' });
    assert.ok(fresh);
    // La sessione aperta con il vecchio codice resta valida.
    assert.equal((await api(`/api/campaigns/${campaignId}/state`, { cookie: player })).status, 200);
    joinCode = newCode;
  });

  test('e. 5 codici errati -> 429 (anche con il codice giusto)', async () => {
    const localAddress = '127.0.0.22';
    for (let i = 0; i < 5; i++) {
      const res = await api('/api/auth/join', {
        method: 'POST',
        localAddress,
        body: { campaignId, joinCode: `BAD00${i}`, role: 'tv' },
      });
      assert.equal(res.status, 401);
    }
    const locked = await api('/api/auth/join', { method: 'POST', localAddress, body: { campaignId, joinCode, role: 'tv' } });
    assert.equal(locked.status, 429);
    assert.ok(Number(locked.headers['retry-after']) > 0);
    assert.ok(Number(locked.body.retryAfter) > 0);
  });

  test('f. cookie manomesso (payload modificato, firma riusata) -> 401', async () => {
    const value = player.slice('lt_session='.length);
    const [body, sig] = value.split('.');
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as Record<string, unknown>;
    payload.role = 'dm';
    delete payload.campaignId;
    const forged = `lt_session=${Buffer.from(JSON.stringify(payload)).toString('base64url')}.${sig}`;
    const res = await api(`/api/campaigns/${campaignId}/state?role=dm`, { cookie: forged });
    assert.equal(res.status, 401);
    const dmRoute = await api(`/api/campaigns/${campaignId}/combat/start`, { method: 'POST', cookie: forged, body: {} });
    assert.equal(dmRoute.status, 401);
    const me = await api('/api/auth/me', { cookie: forged });
    assert.equal(me.body.session, null);
    // Firma troncata o assente.
    assert.equal((await api(`/api/campaigns/${campaignId}/state`, { cookie: `lt_session=${body}` })).status, 401);
    assert.equal((await api(`/api/campaigns/${campaignId}/state`, { cookie: `lt_session=${body}.${sig.slice(2)}` })).status, 401);
  });

  test('g. PIN di campagna: senza sblocco non si cambia, non si cancella e blocca le route DM', async () => {
    const set = await api(`/api/campaigns/${campaignId}`, { method: 'PATCH', cookie: dm, body: { dmPin: '4321' } });
    assert.equal(set.status, 200);
    const unlockedDm = sessionCookieFrom(set.headers);
    assert.ok(unlockedDm, 'chi imposta il PIN riceve la sessione con la campagna sbloccata');

    // Una nuova sessione DM (senza sblocco) non può toccare la campagna.
    const freshDm = await loginDmLoopback(srv.baseUrl);
    for (const body of [{ dmPin: '' }, { dmPin: '9999' }, { title: 'Rinominata' }]) {
      const res = await api(`/api/campaigns/${campaignId}`, { method: 'PATCH', cookie: freshDm, body });
      assert.equal(res.status, 403, JSON.stringify(body));
      assert.equal(res.body.code, 'campaign_locked');
    }
    assert.equal((await api(`/api/campaigns/${campaignId}/state?role=dm`, { cookie: freshDm })).status, 403);
    assert.equal(
      (await api(`/api/campaigns/${campaignId}/combat/start`, { method: 'POST', cookie: freshDm, body: {} })).status,
      403
    );
    // Giocatori e assenza di sessione: mai.
    assert.equal((await api(`/api/campaigns/${campaignId}`, { method: 'PATCH', cookie: player, body: { dmPin: '' } })).status, 403);
    assert.equal((await api(`/api/campaigns/${campaignId}`, { method: 'PATCH', body: { dmPin: '' } })).status, 401);
    // Un id codificato (%3X) non salta il controllo dello sblocco.
    const encodedId = campaignId < 10 ? `%3${campaignId}` : String(campaignId);
    assert.equal((await api(`/api/campaigns/${encodedId}/state?role=dm`, { cookie: freshDm })).status, 403);
    // Il PIN da solo non concede nulla: verify-dm senza sessione DM = 401.
    assert.equal((await api(`/api/campaigns/${campaignId}/verify-dm`, { method: 'POST', body: { pin: '4321' } })).status, 401);
    assert.equal(
      (await api(`/api/campaigns/${campaignId}/verify-dm`, { method: 'POST', cookie: player, body: { pin: '4321' } })).status,
      403
    );

    // Lo stato della campagna è invariato.
    const pub = (await api('/api/campaigns')).body.campaigns as Array<{ id: number; hasDmPin: boolean }>;
    assert.equal(pub.find((c) => c.id === campaignId)?.hasDmPin, true);

    // Sblocco con il PIN giusto -> il cookie aggiornato può cancellare il PIN.
    const verify = await api(`/api/campaigns/${campaignId}/verify-dm`, { method: 'POST', cookie: freshDm, body: { pin: '4321' } });
    assert.equal(verify.body.ok, true);
    const unlocked = sessionCookieFrom(verify.headers);
    assert.ok(unlocked);
    const clear = await api(`/api/campaigns/${campaignId}`, { method: 'PATCH', cookie: unlocked!, body: { dmPin: '' } });
    assert.equal(clear.status, 200);
    assert.equal((clear.body.campaign as { hasDmPin: boolean }).hasDmPin, false);
  });

  test('i. CORS: preflight da un altra origine senza Access-Control-Allow-Origin; POST da altra origine 403', async () => {
    const pre = await requestFrom(srv.baseUrl, '/api/campaigns', {
      method: 'OPTIONS',
      headers: { Origin: 'https://evil.example', 'Access-Control-Request-Method': 'PUT' },
    });
    assert.equal(pre.headers['access-control-allow-origin'], undefined);
    const cross = await requestFrom(srv.baseUrl, `/api/campaigns/${campaignId}/combat/end`, {
      method: 'POST',
      cookie: dm,
      headers: { Origin: 'https://evil.example' },
      body: {},
    });
    assert.equal(cross.status, 403);
    assert.equal(cross.body.code, 'origin_not_allowed');
    const same = await requestFrom(srv.baseUrl, `/api/campaigns/${campaignId}/combat/end`, {
      method: 'POST',
      cookie: dm,
      headers: { Origin: srv.baseUrl },
      body: {},
    });
    assert.equal(same.status, 200);
  });

  test('il logout cancella il cookie; il ritratto pubblico risponde 404 senza file', async () => {
    const out = await api('/api/auth/logout', { method: 'POST', cookie: player });
    assert.equal(out.status, 200);
    assert.match(String(out.headers['set-cookie']), /lt_session=;.*Max-Age=0/);
    assert.equal((await api(`/api/lobby/portraits/${pcA}`)).status, 404);
  });
});

describe('scadenza della sessione (SESSION_SECRET noto)', () => {
  const SECRET = 'test-secret-for-sessions-0123456789';
  let srv: TestServer;

  before(async () => {
    srv = await startServer({ SESSION_SECRET: SECRET });
  });
  after(async () => {
    await srv?.stop();
  });

  test('f. sessione scaduta -> 401; la stessa sessione valida -> 200', async () => {
    const campaignId = await getFirstCampaignId(srv.baseUrl);
    const key = Buffer.from(SECRET, 'utf8');
    const now = Math.floor(Date.now() / 1000);
    const valid = signSession(newSessionPayload('tv', { campaignId }, now), key);
    const expired = signSession({ ...newSessionPayload('tv', { campaignId }, now - 100), exp: now - 10 }, key);
    const ok = await requestFrom(srv.baseUrl, `/api/campaigns/${campaignId}/state`, { cookie: `lt_session=${valid}` });
    assert.equal(ok.status, 200);
    const res = await requestFrom(srv.baseUrl, `/api/campaigns/${campaignId}/state`, { cookie: `lt_session=${expired}` });
    assert.equal(res.status, 401);
    // Firmato con un altro segreto.
    const otherKey = signSession(newSessionPayload('dm', {}, now), Buffer.from('another-secret', 'utf8'));
    assert.equal((await requestFrom(srv.baseUrl, '/api/campaigns', { method: 'POST', cookie: `lt_session=${otherKey}`, body: { title: 'x' } })).status, 401);
  });
});

describe('h. login DM', () => {
  const PIN = 'Corretto-PIN-42';
  let srv: TestServer;
  let shortPin: TestServer;

  before(async () => {
    [srv, shortPin] = await Promise.all([startServer({ DM_PIN: PIN }), startServer({ DM_PIN: '1234567' })]);
  });
  after(async () => {
    await Promise.all([srv?.stop(), shortPin?.stop()]);
  });

  test('PIN errato limitato (5 errori -> 429), PIN giusto da un altro IP = sessione DM', async () => {
    const localAddress = '127.0.0.30';
    for (let i = 0; i < 5; i++) {
      const res = await requestFrom(srv.baseUrl, '/api/auth/dm', { method: 'POST', localAddress, body: { pin: `x${i}` } });
      assert.equal(res.status, 401);
      assert.equal(res.body.code, 'dm_pin_wrong');
    }
    const locked = await requestFrom(srv.baseUrl, '/api/auth/dm', { method: 'POST', localAddress, body: { pin: PIN } });
    assert.equal(locked.status, 429);
    const cookie = await loginDm(srv.baseUrl, PIN, '127.0.0.31');
    const me = await requestFrom(srv.baseUrl, '/api/auth/me', { cookie });
    assert.equal((me.body.session as { role: string }).role, 'dm');
    assert.equal(me.body.dmLogin, 'pin');
  });

  test('DM_PIN più corto di 8 caratteri = non impostato: solo loopback, senza PIN', async () => {
    const remote = await requestFrom(shortPin.baseUrl, '/api/auth/dm', {
      method: 'POST',
      localAddress: '127.0.0.2',
      body: { pin: '1234567' },
    });
    assert.equal(remote.status, 403);
    assert.equal(remote.body.code, 'dm_loopback_only');
    const viaProxy = await requestFrom(shortPin.baseUrl, '/api/auth/dm', {
      method: 'POST',
      headers: { 'X-Forwarded-For': '198.51.100.4' },
      body: {},
    });
    assert.equal(viaProxy.status, 403, 'una richiesta con X-Forwarded-For senza TRUST_PROXY non è loopback');
    const local = await loginDm(shortPin.baseUrl, '');
    assert.ok(local);
    const me = await requestFrom(shortPin.baseUrl, '/api/auth/me', { localAddress: '127.0.0.2' });
    assert.equal(me.body.dmLogin, 'disabled');
    assert.match(shortPin.output(), /DM_PIN non impostato/);
  });
});
