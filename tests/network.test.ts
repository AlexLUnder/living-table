import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { io } from 'socket.io-client';
import { parseTrustProxy } from '../server/netConfig.ts';
import {
  connectSocket,
  loginDmLoopback,
  requestFrom,
  runServerUntilExit,
  startServer,
  type TestServer,
} from './helpers.ts';

const ALLOWED = 'https://table.example';

describe('i. CORS con ALLOWED_ORIGINS', () => {
  let srv: TestServer;

  before(async () => {
    srv = await startServer({ ALLOWED_ORIGINS: `${ALLOWED}, https://other.example/` });
  });
  after(async () => {
    await srv?.stop();
  });

  test('l origine ammessa riceve Access-Control-Allow-Origin, le altre no', async () => {
    const ok = await requestFrom(srv.baseUrl, '/api/campaigns', {
      method: 'OPTIONS',
      headers: { Origin: ALLOWED, 'Access-Control-Request-Method': 'PUT' },
    });
    assert.equal(ok.headers['access-control-allow-origin'], ALLOWED);
    assert.equal(ok.headers['access-control-allow-credentials'], 'true');

    const evil = await requestFrom(srv.baseUrl, '/api/campaigns', {
      method: 'OPTIONS',
      headers: { Origin: 'https://evil.example', 'Access-Control-Request-Method': 'PUT' },
    });
    assert.notEqual(evil.headers['access-control-allow-origin'], 'https://evil.example');
    assert.notEqual(evil.headers['access-control-allow-origin'], '*');
  });

  test('POST da un origine ammessa passa, da un altra 403', async () => {
    const dm = await loginDmLoopback(srv.baseUrl);
    const ok = await requestFrom(srv.baseUrl, '/api/campaigns', {
      method: 'POST',
      cookie: dm,
      headers: { Origin: ALLOWED },
      body: { title: 'Da origine ammessa' },
    });
    assert.equal(ok.status, 200);
    const evil = await requestFrom(srv.baseUrl, '/api/campaigns', {
      method: 'POST',
      cookie: dm,
      headers: { Origin: 'https://evil.example' },
      body: { title: 'Da origine estranea' },
    });
    assert.equal(evil.status, 403);
  });

  test('socket: origine estranea rifiutata anche con un cookie valido', async () => {
    const dm = await loginDmLoopback(srv.baseUrl);
    const s = await connectSocket(srv.baseUrl, dm);
    s.disconnect();
    await assert.rejects(
      new Promise((resolve, reject) => {
        const bad = io(srv.baseUrl, {
          transports: ['websocket'],
          reconnection: false,
          forceNew: true,
          extraHeaders: { Cookie: dm, Origin: 'https://evil.example' },
        });
        bad.once('connect', () => {
          bad.disconnect();
          resolve(true);
        });
        bad.once('connect_error', (err) => {
          bad.close();
          reject(err);
        });
      })
    );
  });
});

describe('j. TRUST_PROXY', () => {
  test('parseTrustProxy accetta solo loopback e IP/CIDR', () => {
    assert.deepEqual(parseTrustProxy(''), { ok: true, value: null });
    assert.deepEqual(parseTrustProxy('loopback'), { ok: true, value: 'loopback' });
    assert.deepEqual(parseTrustProxy('10.0.0.0/8, 127.0.0.1'), { ok: true, value: '10.0.0.0/8,127.0.0.1' });
    assert.equal(parseTrustProxy('fd7a:115c:a1e0::/48').ok, true);
    for (const bad of ['1', '2', 'true', 'false', 'yes', '10.0.0.0/33', 'uniquelocal', 'loopback,1']) {
      assert.equal(parseTrustProxy(bad).ok, false, bad);
    }
  });

  test('TRUST_PROXY=1 e TRUST_PROXY=true: uscita con codice 78 e messaggio chiaro', async () => {
    for (const value of ['1', 'true']) {
      const out = await runServerUntilExit({ TRUST_PROXY: value });
      assert.equal(out.code, 78, out.output);
      assert.match(out.output, /TRUST_PROXY/);
      assert.match(out.output, /loopback/);
    }
  });

  test('TRUST_PROXY=loopback: il client dietro il proxy locale non conta come loopback', async () => {
    const srv = await startServer({ TRUST_PROXY: 'loopback' });
    try {
      const remote = await requestFrom(srv.baseUrl, '/api/auth/dm', {
        method: 'POST',
        headers: { 'X-Forwarded-For': '203.0.113.9' },
        body: {},
      });
      assert.equal(remote.status, 403);
      const local = await requestFrom(srv.baseUrl, '/api/auth/dm', {
        method: 'POST',
        headers: { 'X-Forwarded-For': '127.0.0.1' },
        body: {},
      });
      assert.equal(local.status, 200);
    } finally {
      await srv.stop();
    }
  });
});

test('HOST: il log di avvio mostra l indirizzo reale', async () => {
  const srv = await startServer({ HOST: '127.0.0.1' });
  try {
    assert.match(srv.output(), new RegExp(`in ascolto su http://127\\.0\\.0\\.1:${srv.port}`));
  } finally {
    await srv.stop();
  }
});
