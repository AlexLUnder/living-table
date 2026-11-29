import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isLoopbackUrl } from '../server/localUrl.ts';

test('isLoopbackUrl: solo hostname esattamente loopback', () => {
  const cases: Array<[string, boolean]> = [
    ['http://localhost:11434', true],
    ['http://127.0.0.1:1', true],
    ['http://[::1]:1', true],
    ['http://evil.example/localhost', false],
    ['http://localhost.evil.example', false],
    ['http://127.0.0.1.evil.example', false],
    ['http://user@127.0.0.1@evil.example/', false],
    ['http://evil.example/?x=127.0.0.1', false],
    ['http://127.0.0.2:3923/localhost', false],
    ['not a url', false],
    ['', false],
  ];
  for (const [url, expected] of cases) {
    assert.equal(isLoopbackUrl(url), expected, url);
  }
});
