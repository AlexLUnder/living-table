import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

// Senza Docker: legge il Dockerfile e controlla che nello stadio finale ogni file dell'app copiato
// con COPY diventi leggibile dall'utente `node` (COPY --chmod che dà la lettura a tutti, oppure un
// RUN chmod a+r / a+rX successivo che copre il percorso). Da un contesto di build con umask 077 COPY
// porterebbe file 600 e cartelle 700, illeggibili per `node` (ERR_INVALID_PACKAGE_CONFIG).

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

interface Instruction {
  op: string;
  args: string;
}

/** Istruzioni dello stadio finale (dopo l'ultimo FROM), righe con `\` già unite, commenti esclusi. */
function runtimeStage(dockerfile: string): Instruction[] {
  const joined = dockerfile
    .split('\n')
    .filter((l) => !/^\s*#/.test(l))
    .join('\n')
    .replace(/\\\n/g, ' ');
  const all = joined
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => {
      const m = /^(\S+)\s*(.*)$/.exec(l)!;
      return { op: m[1].toUpperCase(), args: m[2] };
    });
  const lastFrom = all.map((i) => i.op).lastIndexOf('FROM');
  return all.slice(lastFrom + 1);
}

function resolveIn(workdir: string, p: string): string {
  return path.posix.resolve(workdir, p);
}

function globToRegExp(glob: string): RegExp {
  const esc = glob.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]*').replace(/\?/g, '[^/]');
  return new RegExp(`^${esc}$`);
}

/** Un modo chmod che dà la lettura agli altri (a+r, o+r, +r, ottale con cifra finale >= 4). */
function grantsOthersRead(mode: string): boolean {
  if (/^0?[0-7]{3,4}$/.test(mode)) return (Number(mode.at(-1)) & 4) === 4;
  return mode.split(',').some((part) => /^[ao]*\+[rwxX]*r/.test(part) && !/^[ug]+\+/.test(part));
}

/** Un modo chmod che dà la scrittura agli altri (vietato). */
function grantsOthersWrite(mode: string): boolean {
  if (/^0?[0-7]{3,4}$/.test(mode)) return (Number(mode.at(-1)) & 2) === 2;
  return mode.split(',').some((part) => /^([ao]*)\+[rwxX]*w/.test(part) && !/^[ug]+\+/.test(part));
}

interface ChmodCall {
  mode: string;
  targets: string[];
}

function chmodCalls(run: string, workdir: string): ChmodCall[] {
  return run
    .split(/&&|;|\|\|/)
    .map((s) => s.trim().split(/\s+/))
    .filter((w) => w[0] === 'chmod')
    .map((w) => {
      const rest = w.slice(1).filter((a) => !a.startsWith('-'));
      return { mode: rest[0] ?? '', targets: rest.slice(1).map((t) => resolveIn(workdir, t)) };
    });
}

function covers(target: string, file: string): boolean {
  if (target.includes('*') || target.includes('?')) return globToRegExp(target).test(file);
  return file === target || file.startsWith(`${target}/`);
}

/**
 * Percorsi copiati nello stadio finale che `node` potrebbe non riuscire a leggere, più eventuali modi
 * che danno la scrittura a tutti. Lista vuota = Dockerfile a posto.
 */
function unreadableCopies(dockerfile: string): string[] {
  const problems: string[] = [];
  let workdir = '/';
  const copies: Array<{ index: number; files: string[] }> = [];
  const stage = runtimeStage(dockerfile);
  stage.forEach((ins, index) => {
    if (ins.op === 'WORKDIR') workdir = resolveIn(workdir, ins.args);
    if (ins.op === 'COPY' || ins.op === 'ADD') {
      const words = ins.args.split(/\s+/);
      const flags = words.filter((w) => w.startsWith('--'));
      const paths = words.filter((w) => !w.startsWith('--'));
      const dest = paths.pop()!;
      const chmodFlag = flags.find((f) => f.startsWith('--chmod='))?.slice('--chmod='.length);
      if (chmodFlag) {
        if (grantsOthersWrite(chmodFlag)) problems.push(`${ins.op} ${ins.args}: world-writable`);
        if (grantsOthersRead(chmodFlag)) return;
      }
      const destAbs = resolveIn(workdir, dest);
      const intoDir = dest.endsWith('/') || dest === '.' || paths.length > 1;
      const files = paths.map((src) => (intoDir ? path.posix.join(destAbs, path.posix.basename(src)) : destAbs));
      copies.push({ index, files: files.map((f) => f.replace(/\*$/, '')) });
    }
  });
  workdir = '/';
  const later: Array<{ index: number; calls: ChmodCall[] }> = [];
  stage.forEach((ins, index) => {
    if (ins.op === 'WORKDIR') workdir = resolveIn(workdir, ins.args);
    if (ins.op === 'RUN') {
      const calls = chmodCalls(ins.args, workdir);
      for (const c of calls) {
        if (grantsOthersWrite(c.mode)) problems.push(`RUN chmod ${c.mode}: world-writable`);
      }
      later.push({ index, calls });
    }
  });
  for (const copy of copies) {
    for (const file of copy.files) {
      const fixed = later.some(
        (r) => r.index > copy.index && r.calls.some((c) => grantsOthersRead(c.mode) && c.targets.some((t) => covers(t, file)))
      );
      if (!fixed) problems.push(file);
    }
  }
  return problems;
}

describe('Dockerfile: runtime image readable by the node user', () => {
  test('every app file copied into the runtime stage gets a permission fix', () => {
    const dockerfile = fs.readFileSync(path.join(repoRoot, 'Dockerfile'), 'utf-8');
    assert.deepEqual(unreadableCopies(dockerfile), []);
  });

  test('the runtime stage really copies the app files (the check is not vacuous)', () => {
    const dockerfile = fs.readFileSync(path.join(repoRoot, 'Dockerfile'), 'utf-8');
    const copies = runtimeStage(dockerfile).filter((i) => i.op === 'COPY');
    assert.ok(copies.some((c) => c.args.includes('package.json')));
    assert.ok(copies.some((c) => c.args.includes('dist-server')));
  });

  test('flags the Dockerfile from before the fix', () => {
    const before = `FROM node:24-slim AS builder
WORKDIR /app
COPY package.json ./
RUN npm ci

FROM node:24-slim AS runner
WORKDIR /app
COPY package.json package-lock.json* ./
RUN npm ci --omit=dev
COPY --from=builder /app/dist-client ./dist-client
COPY --from=builder /app/dist-server ./dist-server
COPY docker-entrypoint.sh /usr/local/bin/living-table-entrypoint
RUN chmod 0755 /usr/local/bin/living-table-entrypoint \\
  && mkdir -p /app/data
`;
    assert.deepEqual(unreadableCopies(before), [
      '/app/package.json',
      '/app/package-lock.json',
      '/app/dist-client',
      '/app/dist-server',
    ]);
  });

  test('a chmod before the COPY, or one that only adds owner read, does not count', () => {
    const df = `FROM node:24-slim
WORKDIR /app
RUN chmod -R a+rX /app
COPY server ./server
RUN chmod -R u+r /app/server
`;
    assert.deepEqual(unreadableCopies(df), ['/app/server']);
  });

  test('COPY --chmod with read for everyone is accepted, world-writable modes are refused', () => {
    assert.deepEqual(unreadableCopies('FROM x\nWORKDIR /app\nCOPY --chmod=0644 package.json ./\n'), []);
    assert.deepEqual(unreadableCopies('FROM x\nWORKDIR /app\nCOPY --chmod=0600 package.json ./\n'), ['/app/package.json']);
    assert.deepEqual(unreadableCopies('FROM x\nWORKDIR /app\nCOPY dist ./dist\nRUN chmod -R a+rwX /app/dist\n'), [
      'RUN chmod a+rwX: world-writable',
    ]);
    assert.deepEqual(unreadableCopies('FROM x\nWORKDIR /app\nCOPY --chmod=0666 package.json ./\n'), [
      'COPY --chmod=0666 package.json ./: world-writable',
    ]);
  });
});
