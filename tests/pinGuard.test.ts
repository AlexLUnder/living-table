import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pinLockRetryAfterSec, recordPinFailure } from '../server/pinGuard.ts';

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
