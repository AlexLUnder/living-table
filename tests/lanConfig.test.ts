import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  isTrustedLanPeer,
  lanHostAllowed,
  lanHostnameAllowlist,
  normalizePeerAddress,
  parseInviteBaseUrls,
  parseLanExcludeIps,
  parseListenHosts,
  parseTrustedLanCidrs,
  testLanAliasFromEnv,
} from '../server/netConfig.ts';
import {
  LAN_SESSION_TTL_SEC,
  TABLE_SESSION_TTL_SEC,
  newSessionPayload,
  signSession,
  verifySession,
} from '../server/session.ts';
import { TokenBucketLimiter, envPositiveInt } from '../server/rateLimit.ts';
import {
  alignmentPositions,
  dataCodewordsM,
  encodeQr,
  formatBits,
  pickVersion,
  rsDivisor,
  rsRemainder,
  versionBits,
} from '../client/src/qr.ts';

describe('TRUSTED_LAN_CIDRS', () => {
  test('accetta solo intervalli privati IPv4 da /16 in giù', () => {
    for (const ok of ['192.168.1.0/24', '192.168.0.0/16', '10.1.0.0/16', '10.0.5.0/24', '172.20.0.0/16', '192.168.1.20/32']) {
      const r = parseTrustedLanCidrs(ok);
      assert.ok(r.ok, ok);
    }
    const multi = parseTrustedLanCidrs(' 192.168.1.0/24 , 10.0.5.0/24 ,192.168.1.0/24');
    assert.ok(multi.ok);
    if (multi.ok) assert.deepEqual(multi.value.map((c) => c.text), ['192.168.1.0/24', '10.0.5.0/24']);
    const empty = parseTrustedLanCidrs('   ');
    assert.ok(empty.ok && empty.value.length === 0);
  });

  test('rifiuta tutto il resto con un messaggio chiaro', () => {
    const cases: Array<[string, RegExp]> = [
      ['0.0.0.0/0', /not a private/],
      ['10.0.0.0/8', /too wide/],
      ['172.16.0.0/12', /too wide/],
      ['192.168.0.0/15', /not a private|too wide/],
      ['100.64.0.0/10', /Tailscale/],
      ['100.100.1.0/24', /Tailscale/],
      ['127.0.0.0/24', /loopback/],
      ['127.0.0.0/8', /loopback/],
      ['169.254.0.0/16', /link-local/],
      ['8.8.8.0/24', /not a private/],
      ['172.32.0.0/16', /not a private/],
      ['fd00::/64', /IPv6/],
      ['::ffff:192.168.1.0/120', /IPv6/],
      ['192.168.1.0', /a\.b\.c\.d\/nn/],
      ['192.168.1.0/33', /not a valid/],
      ['192.168.1.256/24', /not a valid/],
      ['192.168.01.0/24', /not a valid/],
      ['192.168.1.5/24', /host bits/],
      ['garbage', /a\.b\.c\.d\/nn/],
      ['192.168.1.0/24,', /empty/],
      ['192.168.1.0/24;10.0.0.0/24', /a\.b\.c\.d\/nn/],
    ];
    for (const [value, re] of cases) {
      const r = parseTrustedLanCidrs(value);
      assert.equal(r.ok, false, value);
      if (!r.ok) assert.match(r.error, re, value);
    }
  });

  test('LAN_EXCLUDE_IPS: solo IPv4', () => {
    const ok = parseLanExcludeIps('192.168.1.1, 192.168.1.254');
    assert.ok(ok.ok && ok.value.length === 2);
    assert.equal(parseLanExcludeIps('router').ok, false);
    assert.equal(parseLanExcludeIps('192.168.1.0/24').ok, false);
    assert.equal(parseLanExcludeIps('fe80::1').ok, false);
  });
});

describe('HOST come elenco', () => {
  test('elenco di indirizzi, duplicati rimossi', () => {
    const r = parseListenHosts('127.0.0.1, 192.168.1.20,127.0.0.1', true);
    assert.ok(r.ok);
    if (r.ok) assert.deepEqual(r.value, ['127.0.0.1', '192.168.1.20']);
    const v6 = parseListenHosts('[::1],127.0.0.1', true);
    assert.ok(v6.ok && v6.value[0] === '::1');
  });

  test('senza rete di casa: vuoto e 0.0.0.0 restano ammessi (comportamento di prima)', () => {
    assert.ok(parseListenHosts('', false).ok);
    assert.ok(parseListenHosts('0.0.0.0', false).ok);
    assert.ok(parseListenHosts('::', false).ok);
    assert.ok(parseListenHosts('myhost.lan', false).ok);
    assert.equal(parseListenHosts('bad host!', false).ok, false);
  });

  test('con TRUSTED_LAN_CIDRS: vuoto, 0.0.0.0, :: e nomi rifiutati', () => {
    for (const bad of ['', '  ', '0.0.0.0', '::', '[::]', '127.0.0.1,0.0.0.0', 'myhost.lan']) {
      const r = parseListenHosts(bad, true);
      assert.equal(r.ok, false, bad);
      if (!r.ok) assert.match(r.error, /explicit IP addresses/);
    }
  });
});

describe('decisione «rete di casa» sul peer TCP', () => {
  const cidrs = (() => {
    const r = parseTrustedLanCidrs('192.168.1.0/24');
    assert.ok(r.ok);
    return r.ok ? r.value : [];
  })();
  const base = { cidrs, excludeIps: ['192.168.1.1'], isTrustedProxy: () => false, headers: {} };

  test('normalizza gli IPv4 mappati', () => {
    assert.equal(normalizePeerAddress('::ffff:192.168.1.30'), '192.168.1.30');
    assert.equal(normalizePeerAddress('::FFFF:10.0.0.1'), '10.0.0.1');
    assert.equal(normalizePeerAddress('fe80::1'), 'fe80::1');
  });

  test('peer dentro l intervallo: fidato; fuori, escluso, loopback, IPv6, proxy: no', () => {
    assert.equal(isTrustedLanPeer({ ...base, remoteAddress: '192.168.1.30' }), true);
    assert.equal(isTrustedLanPeer({ ...base, remoteAddress: '::ffff:192.168.1.30' }), true);
    assert.equal(isTrustedLanPeer({ ...base, remoteAddress: '192.168.2.30' }), false);
    assert.equal(isTrustedLanPeer({ ...base, remoteAddress: '192.168.1.1' }), false);
    assert.equal(isTrustedLanPeer({ ...base, remoteAddress: '127.0.0.1' }), false);
    assert.equal(isTrustedLanPeer({ ...base, remoteAddress: '::1' }), false);
    assert.equal(isTrustedLanPeer({ ...base, remoteAddress: 'fd00::30' }), false);
    assert.equal(isTrustedLanPeer({ ...base, remoteAddress: undefined }), false);
    assert.equal(
      isTrustedLanPeer({ ...base, remoteAddress: '192.168.1.30', isTrustedProxy: (a) => a === '192.168.1.30' }),
      false
    );
    assert.equal(isTrustedLanPeer({ ...base, cidrs: [], remoteAddress: '192.168.1.30' }), false);
  });

  test('intestazioni di inoltro: mai senza codice', () => {
    for (const h of ['x-forwarded-for', 'forwarded', 'x-real-ip']) {
      assert.equal(isTrustedLanPeer({ ...base, remoteAddress: '192.168.1.30', headers: { [h]: '192.168.1.31' } }), false, h);
    }
  });

  test('alias di test: solo l indirizzo indicato, e non scavalca intestazioni o esclusioni', () => {
    assert.equal(isTrustedLanPeer({ ...base, remoteAddress: '127.0.0.2', testAlias: '127.0.0.2' }), true);
    assert.equal(isTrustedLanPeer({ ...base, remoteAddress: '127.0.0.3', testAlias: '127.0.0.2' }), false);
    assert.equal(
      isTrustedLanPeer({ ...base, remoteAddress: '127.0.0.2', testAlias: '127.0.0.2', headers: { 'x-forwarded-for': '1.2.3.4' } }),
      false
    );
  });

  test('alias di test attivo solo con NODE_ENV=test e dai sorgenti', () => {
    assert.deepEqual(testLanAliasFromEnv({ NODE_ENV: 'test', LT_TEST_LAN_PEER: '127.0.0.2' }, true), {
      alias: '127.0.0.2',
      ignoredReason: null,
    });
    assert.equal(testLanAliasFromEnv({ NODE_ENV: 'production', LT_TEST_LAN_PEER: '127.0.0.2' }, true).alias, null);
    assert.equal(testLanAliasFromEnv({ LT_TEST_LAN_PEER: '127.0.0.2' }, true).alias, null);
    assert.equal(testLanAliasFromEnv({ NODE_ENV: 'test', LT_TEST_LAN_PEER: '127.0.0.2' }, false).alias, null);
    assert.equal(testLanAliasFromEnv({ NODE_ENV: 'test', LT_TEST_LAN_PEER: '192.168.1.2' }, true).alias, null);
    assert.equal(testLanAliasFromEnv({ NODE_ENV: 'test', LT_TEST_LAN_PEER: '127.0.0.1' }, true).alias, null);
    assert.deepEqual(testLanAliasFromEnv({ NODE_ENV: 'test' }, true), { alias: null, ignoredReason: null });
  });

  test('Host ammesso e Origin coerente (DNS rebinding)', () => {
    const allow = lanHostnameAllowlist(['table.home'], ['127.0.0.1', '192.168.1.20'], ['table.tail1.ts.net']);
    assert.ok(allow.includes('192.168.1.20') && allow.includes('localhost') && allow.includes('table.tail1.ts.net'));
    assert.equal(lanHostAllowed('192.168.1.20:3001', undefined, allow), true);
    assert.equal(lanHostAllowed('table.home:3001', 'http://table.home:3001', allow), true);
    assert.equal(lanHostAllowed('evil.example:3001', undefined, allow), false);
    assert.equal(lanHostAllowed('192.168.1.99:3001', undefined, allow), false);
    assert.equal(lanHostAllowed(undefined, undefined, allow), false);
    assert.equal(lanHostAllowed(['192.168.1.20:3001', 'x'], undefined, allow), false);
    assert.equal(lanHostAllowed('192.168.1.20:3001', 'http://evil.example', allow), false);
    assert.equal(lanHostAllowed('192.168.1.20:3001', 'http://192.168.1.20:4000', allow), false);
    assert.equal(lanHostAllowed('192.168.1.20:3001', 'null', allow), false);
  });
});

describe('INVITE_BASE_URLS', () => {
  test('URL assoluti http/https con etichetta dedotta', () => {
    const r = parseInviteBaseUrls('https://table.tail1234.ts.net, http://192.168.1.20:3001/, http://minis.local:3001');
    assert.ok(r.ok);
    if (r.ok) {
      assert.deepEqual(
        r.value.map((u) => [u.url, u.kind]),
        [
          ['https://table.tail1234.ts.net', 'tailscale'],
          ['http://192.168.1.20:3001', 'home'],
          ['http://minis.local:3001', 'home'],
        ]
      );
    }
  });

  test('rifiuta percorsi, credenziali, query, schemi diversi e valori malformati', () => {
    for (const bad of [
      'https://table.example/path',
      'https://user:pw@table.example',
      'https://user@table.example',
      'https://table.example/?x=1',
      'https://table.example/#x',
      'ftp://table.example',
      'javascript:alert(1)',
      'table.example',
      '/relative',
      'https://',
    ]) {
      assert.equal(parseInviteBaseUrls(bad).ok, false, bad);
    }
  });
});

describe('sessioni lan', () => {
  const secret = Buffer.alloc(32, 7);

  test('durata 12 ore con orologio iniettato, poi scade', () => {
    const now = 1_800_000_000;
    const p = newSessionPayload('player', { campaignId: 1, lanFp: 'abcDEF123_-x' }, now);
    assert.equal(p.kind, 'lan');
    assert.equal(p.exp - p.iat, LAN_SESSION_TTL_SEC);
    assert.equal(LAN_SESSION_TTL_SEC, 12 * 60 * 60);
    const token = signSession(p, secret);
    assert.ok(verifySession(token, secret, now + LAN_SESSION_TTL_SEC - 1));
    assert.equal(verifySession(token, secret, now + LAN_SESSION_TTL_SEC), null);
    const normal = newSessionPayload('player', { campaignId: 1 }, now);
    assert.equal(normal.exp - normal.iat, TABLE_SESSION_TTL_SEC);
    assert.equal(normal.kind, undefined);
  });

  test('una sessione lan non può essere DM', () => {
    assert.throws(() => newSessionPayload('dm', { lanFp: 'abc' }));
    const forged = signSession({ role: 'dm', kind: 'lan', lanFp: 'abc', iat: 1, exp: 4_000_000_000 }, secret);
    assert.equal(verifySession(forged, secret), null);
    const noFp = signSession({ role: 'player', campaignId: 1, kind: 'lan', iat: 1, exp: 4_000_000_000 }, secret);
    assert.equal(verifySession(noFp, secret), null);
    const fpWithoutKind = signSession({ role: 'player', campaignId: 1, lanFp: 'abc', iat: 1, exp: 4_000_000_000 }, secret);
    assert.equal(verifySession(fpWithoutKind, secret), null);
  });
});

describe('limiti di frequenza', () => {
  test('secchiello: N richieste, poi attesa; si ricarica col tempo', () => {
    const lim = new TokenBucketLimiter(3, 60_000);
    const t0 = 1_000_000;
    for (let i = 0; i < 3; i++) assert.equal(lim.take(['a'], t0).ok, true);
    const blocked = lim.take(['a'], t0);
    assert.equal(blocked.ok, false);
    assert.equal(blocked.retryAfterSec, 20);
    assert.equal(lim.take(['b'], t0).ok, true);
    assert.equal(lim.take(['a'], t0 + 20_000).ok, true);
    // Più chiavi: serve un gettone in tutte.
    assert.equal(lim.take(['b', 'a'], t0 + 20_000).ok, false);
  });

  test('variabili d ambiente: interi positivi, altrimenti predefinito', () => {
    assert.equal(envPositiveInt('10', 6), 10);
    assert.equal(envPositiveInt('', 6), 6);
    assert.equal(envPositiveInt('0', 6), 6);
    assert.equal(envPositiveInt('-1', 6), 6);
    assert.equal(envPositiveInt('abc', 6), 6);
  });
});

describe('QR code locale', () => {
  test('Reed-Solomon: vettore noto (1-M, "HELLO WORLD")', () => {
    const data = [32, 91, 11, 120, 209, 114, 220, 77, 67, 64, 236, 17, 236, 17, 236, 17];
    assert.deepEqual(rsRemainder(data, rsDivisor(10)), [196, 35, 39, 119, 235, 215, 231, 226, 93, 23]);
  });

  test('informazioni di formato e versione dalle tabelle dello standard', () => {
    assert.equal(formatBits(0, 0).toString(2).padStart(15, '0'), '101010000010010'); // M, maschera 0
    assert.equal(formatBits(1, 4).toString(2).padStart(15, '0'), '110011000101111'); // L, maschera 4
    assert.equal(versionBits(7).toString(2).padStart(18, '0'), '000111110010010100');
    assert.deepEqual(alignmentPositions(7), [6, 22, 38]);
    assert.deepEqual(alignmentPositions(10), [6, 28, 50]);
  });

  test('capacità in byte al livello M (versioni 1-10)', () => {
    const expected = [14, 26, 42, 62, 84, 106, 122, 152, 180, 213];
    expected.forEach((cap, i) => {
      assert.equal(pickVersion(cap), i + 1, `v${i + 1}`);
      if (i < 9) assert.equal(pickVersion(cap + 1), i + 2);
    });
    assert.equal(dataCodewordsM(1), 16);
    assert.equal(pickVersion(214), null);
  });

  test('un link d invito diventa una matrice con i pattern di posizione', () => {
    const qr = encodeQr('http://192.168.1.20:3001/?campaign=3&code=K7M2QX');
    assert.ok(qr);
    if (!qr) return;
    assert.equal(qr.version, 4);
    assert.equal(qr.size, 33);
    const finderRow = [true, true, true, true, true, true, true, false];
    assert.deepEqual(qr.modules[0].slice(0, 8), finderRow);
    assert.deepEqual(qr.modules[0].slice(qr.size - 7), finderRow.slice(0, 7));
    assert.equal(qr.modules[qr.size - 8][8], true); // modulo sempre scuro
    assert.equal(encodeQr('x'.repeat(300)), null);
  });
});
