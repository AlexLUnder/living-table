import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  SerialPinQueue,
  awaitPinTurn,
  pinGlobalCapExceeded,
  pinLimiterKey,
  pinLockRetryAfterSec,
  recordPinFailure,
} from '../server/pinGuard.ts';

const MIN = 60_000;

test('il blocco per IP torna al primo gradino dopo 30 minuti senza errori', () => {
  const ip = '198.51.100.7';
  let now = 1_000_000_000;
  const fail5 = () => {
    for (let i = 0; i < 5; i++) recordPinFailure('dm', ip, now);
  };

  fail5();
  assert.equal(pinLockRetryAfterSec('dm', ip, now), 60);
  now += 61_000;
  fail5();
  assert.equal(pinLockRetryAfterSec('dm', ip, now), 120, 'secondo gradino senza pausa');

  now += 31 * MIN;
  assert.equal(pinLockRetryAfterSec('dm', ip, now), 0);
  fail5();
  assert.equal(pinLockRetryAfterSec('dm', ip, now), 60, 'dopo la pausa si riparte dal primo gradino');
});

test('i contatori del PIN DM e dei PIN campagna sono separati', () => {
  const ip = '198.51.100.8';
  const now = 2_000_000_000;
  for (let i = 0; i < 5; i++) recordPinFailure('campaign', ip, now);
  assert.ok(pinLockRetryAfterSec('campaign', ip, now) > 0);
  assert.equal(pinLockRetryAfterSec('dm', ip, now), 0);
});

test('k. IPv6: indirizzi dello stesso /64 condividono il blocco, IPv4 mappato = IPv4', () => {
  assert.equal(pinLimiterKey('2001:db8:1:2:aaaa::1'), '2001:db8:1:2::/64');
  assert.equal(pinLimiterKey('2001:0db8:0001:0002:ffff:ffff:ffff:ffff'), '2001:db8:1:2::/64');
  assert.equal(pinLimiterKey('::ffff:198.51.100.9'), '198.51.100.9');
  assert.equal(pinLimiterKey('198.51.100.9'), '198.51.100.9');
  assert.equal(pinLimiterKey('::1'), '0:0:0:0::/64');

  const now = 3_000_000_000;
  for (let i = 0; i < 5; i++) recordPinFailure('join', `2001:db8:1:2::${i + 1}`, now);
  assert.ok(pinLockRetryAfterSec('join', '2001:db8:1:2:ffff:ffff:ffff:fffe', now) > 0, 'stesso /64: bloccato');
  assert.equal(pinLockRetryAfterSec('join', '2001:db8:1:3::1', now), 0, 'altro /64: libero');
  assert.equal(pinLockRetryAfterSec('dm', '2001:db8:1:2::1', now), 0, 'ambiti separati');
});

test('k. coda seriale: una verifica alla volta, al massimo N in attesa, poi rifiuto', async () => {
  const pending: Array<() => void> = [];
  const fakeSleep = () => new Promise<void>((resolve) => pending.push(resolve));
  const q = new SerialPinQueue({ maxWaiting: 3, delayMs: () => 1000, sleep: fakeSleep });
  const order: number[] = [];
  const entries = [1, 2, 3].map((n) => q.enter().then((ok) => order.push(ok ? n : -n)));
  assert.equal(q.waiting, 3);
  assert.equal(await q.enter(), false, 'coda piena: rifiuto immediato');

  const flush = () => new Promise((r) => setImmediate(r));
  await flush();
  assert.equal(pending.length, 1, 'solo la prima verifica sta aspettando il proprio turno');
  pending.shift()!();
  await flush();
  assert.deepEqual(order, [1]);
  assert.equal(pending.length, 1, 'la seconda parte solo dopo la prima');
  pending.shift()!();
  await flush();
  pending.shift()!();
  await Promise.all(entries);
  assert.deepEqual(order, [1, 2, 3]);
  assert.equal(q.waiting, 0);
  assert.equal(await Promise.race([q.enter(), flush().then(() => 'in attesa')]), 'in attesa');
});

test('k. sotto il tetto globale la verifica non aspetta; sopra il tetto passa dalla coda', async () => {
  const now = Date.now();
  assert.equal(pinGlobalCapExceeded('campaign', now), false);
  assert.equal(await awaitPinTurn('campaign', now), true);
  for (let i = 0; i < 30; i++) recordPinFailure('campaign', `203.0.113.${i}`, now);
  assert.equal(pinGlobalCapExceeded('campaign', now), true);
});
