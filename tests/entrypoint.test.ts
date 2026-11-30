import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

// Prova dell'entrypoint Docker senza Docker e senza root: `id`, `chown` e `setpriv` sono finti
// (script in PATH che registrano le chiamate), tutto il resto (find, chmod, mkdir) è vero e lavora
// solo in una cartella temporanea.

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const entrypoint = path.join(repoRoot, 'docker-entrypoint.sh');
const realUid = String(process.getuid?.() ?? 1000);

let root: string;
let stubs: string;
let log: string;

function writeStub(name: string, body: string): void {
  const file = path.join(stubs, name);
  fs.writeFileSync(file, `#!/bin/sh\n${body}\n`, { mode: 0o755 });
}

function setup(): { data: string; gen: string; audio: string; tmp: string } {
  const base = fs.mkdtempSync(path.join(root, 'case-'));
  const data = path.join(base, 'my data');
  const gen = path.join(data, 'generated');
  const audio = path.join(base, 'audio');
  const tmp = path.join(base, 'tmp');
  fs.mkdirSync(path.join(gen, 'sub'), { recursive: true });
  fs.mkdirSync(path.join(audio, 'music'), { recursive: true });
  fs.mkdirSync(tmp, { mode: 0o700 });
  fs.writeFileSync(path.join(data, 'living-table.db'), '');
  fs.writeFileSync(path.join(data, 'living-table.db-wal'), '');
  fs.writeFileSync(path.join(data, 'session-secret'), 'x'.repeat(32), { mode: 0o644 });
  fs.writeFileSync(path.join(data, 'unrelated.txt'), '');
  fs.writeFileSync(path.join(gen, 'sub', 'img.png'), '');
  fs.writeFileSync(path.join(audio, 'music', 'tavern.mp3'), '');
  fs.mkdirSync(path.join(tmp, 'lt-doc-img-abc'));
  fs.writeFileSync(path.join(tmp, 'other-app-file'), '');
  return { data, gen, audio, tmp };
}

function run(env: Record<string, string>, dirs: ReturnType<typeof setup>) {
  fs.writeFileSync(log, '');
  const res = spawnSync('/bin/sh', [entrypoint, 'sh', '-c', 'echo APP_STARTED uid-env=$HOME'], {
    cwd: root,
    env: {
      PATH: `${stubs}:/usr/bin:/bin`,
      DB_PATH: path.join(dirs.data, 'living-table.db'),
      GENERATED_DIR: dirs.gen,
      AUDIO_DIR: dirs.audio,
      TMPDIR: dirs.tmp,
      STUB_LOG: log,
      ...env,
    },
    encoding: 'utf8',
  });
  const calls = fs.readFileSync(log, 'utf8').split('\n').filter(Boolean);
  return { ...res, calls, chowned: calls.filter((c) => c.startsWith('chown ')), setpriv: calls.filter((c) => c.startsWith('setpriv ')) };
}

before(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'lt-entrypoint-test-'));
  stubs = path.join(root, 'bin');
  fs.mkdirSync(stubs);
  log = path.join(root, 'calls.log');
  writeStub(
    'id',
    'case "$*" in\n  "-u") echo "$FAKE_UID" ;;\n  "-u node") echo "$FAKE_NODE_UID" ;;\n  "-g node") echo "$FAKE_NODE_UID" ;;\n  *) exec /usr/bin/id "$@" ;;\nesac'
  );
  writeStub('chown', 'echo "chown $*" >> "$STUB_LOG"');
  writeStub(
    'setpriv',
    'echo "setpriv $*" >> "$STUB_LOG"\nwhile [ "$#" -gt 0 ] && [ "$1" != "--" ]; do shift; done\nshift\nexec "$@"'
  );
});
after(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

describe('docker-entrypoint.sh', () => {
  test('da root: sistema solo i percorsi dell app non di node, session-secret 600, poi setpriv', () => {
    const dirs = setup();
    const out = run({ FAKE_UID: '0', FAKE_NODE_UID: '4242' }, dirs);
    assert.equal(out.status, 0, out.stderr);
    assert.match(out.stdout, /APP_STARTED uid-env=\/home\/node/);
    const targets = out.chowned.map((c) => c.replace(/^chown (-R )?-h 4242:4242 /, ''));
    const expected = [
      dirs.data,
      path.join(dirs.data, 'living-table.db'),
      path.join(dirs.data, 'living-table.db-wal'),
      path.join(dirs.data, 'session-secret'),
      dirs.gen,
      path.join(dirs.gen, 'sub', 'img.png'),
      dirs.audio,
      path.join(dirs.audio, 'music', 'tavern.mp3'),
      dirs.tmp,
      path.join(dirs.tmp, 'lt-doc-img-abc'),
    ];
    const all = targets.join('\n');
    for (const p of expected) assert.ok(all.includes(p), `atteso chown di ${p}\n${all}`);
    assert.ok(!all.includes('unrelated.txt'), 'file non dell app intoccati');
    assert.ok(!all.includes('other-app-file'), 'file temporanei di altri intoccati');
    assert.ok(!all.includes('living-table.db-shm'), 'file assenti ignorati');
    assert.equal(fs.statSync(path.join(dirs.data, 'session-secret')).mode & 0o777, 0o600);
    assert.equal(out.setpriv.length, 1);
    assert.match(out.setpriv[0], /--reuid=4242 --regid=4242 --clear-groups --no-new-privs -- sh -c/);
  });

  test('da root con i file già di node: nessun chown, solo setpriv', () => {
    const dirs = setup();
    const out = run({ FAKE_UID: '0', FAKE_NODE_UID: realUid }, dirs);
    assert.equal(out.status, 0, out.stderr);
    assert.deepEqual(out.chowned, []);
    assert.equal(out.setpriv.length, 1);
    assert.match(out.stdout, /APP_STARTED/);
  });

  test('temp condivisa sticky e scrivibile da tutti (come /tmp): la cartella resta com è', () => {
    const dirs = setup();
    fs.chmodSync(dirs.tmp, 0o1777);
    const out = run({ FAKE_UID: '0', FAKE_NODE_UID: '4242' }, dirs);
    assert.equal(out.status, 0, out.stderr);
    assert.ok(!out.chowned.some((c) => c.endsWith(` ${dirs.tmp}`)));
    assert.ok(out.chowned.some((c) => c.includes('lt-doc-img-abc')));
  });

  test('non root: esegue l app e basta', () => {
    const dirs = setup();
    const out = run({ FAKE_UID: '1000', FAKE_NODE_UID: '4242' }, dirs);
    assert.equal(out.status, 0, out.stderr);
    assert.deepEqual(out.calls, []);
    assert.match(out.stdout, /APP_STARTED/);
  });

  test('percorsi di sistema rifiutati (uscita 78), nessun chown, app non avviata', () => {
    const dirs = setup();
    const unsafe: Array<Record<string, string>> = [
      { GENERATED_DIR: '/' },
      { AUDIO_DIR: '/usr/lib' },
      { DB_PATH: '/living-table.db' },
      { TMPDIR: '/etc' },
    ];
    for (const env of unsafe) {
      const out = run({ FAKE_UID: '0', FAKE_NODE_UID: '4242', ...env }, dirs);
      assert.equal(out.status, 78, JSON.stringify(env));
      assert.deepEqual(out.chowned, [], JSON.stringify(env));
      assert.doesNotMatch(out.stdout, /APP_STARTED/);
    }
  });

  test('senza setpriv non parte mai come root', () => {
    const dirs = setup();
    // PATH con gli stub e i soli comandi veri che servono allo script, senza setpriv.
    const bin = fs.mkdtempSync(path.join(root, 'nosetpriv-'));
    for (const stub of ['id', 'chown']) fs.copyFileSync(path.join(stubs, stub), path.join(bin, stub));
    for (const name of ['id', 'chown']) fs.chmodSync(path.join(bin, name), 0o755);
    for (const tool of ['find', 'mkdir', 'dirname', 'chmod']) {
      const real = ['/usr/bin', '/bin'].map((d) => path.join(d, tool)).find((f) => fs.existsSync(f));
      assert.ok(real, tool);
      fs.symlinkSync(real!, path.join(bin, tool));
    }
    const out = spawnSync('/bin/sh', [entrypoint, 'sh', '-c', 'echo APP_STARTED'], {
      cwd: root,
      env: {
        PATH: bin,
        DB_PATH: path.join(dirs.data, 'living-table.db'),
        GENERATED_DIR: dirs.gen,
        AUDIO_DIR: dirs.audio,
        TMPDIR: dirs.tmp,
        STUB_LOG: log,
        FAKE_UID: '0',
        FAKE_NODE_UID: realUid,
      },
      encoding: 'utf8',
    });
    assert.equal(out.status, 1, out.stderr);
    assert.match(out.stderr, /setpriv not found/);
    assert.doesNotMatch(out.stdout, /APP_STARTED/);
  });
});
