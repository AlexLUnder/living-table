import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

// Senza Docker: legge il Dockerfile e controlla che nello stadio finale ogni file dell'app copiato
// con COPY diventi leggibile dall'utente `node` e non resti scrivibile da gruppo o altri (COPY --chmod,
// oppure un RUN chmod successivo che copre il percorso, per esempio u=rwX,go=rX). Da un contesto di
// build con umask 077 COPY porterebbe file 600 e cartelle 700, illeggibili per `node`
// (ERR_INVALID_PACKAGE_CONFIG); da uno con umask 000 file scrivibili da tutti.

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

/** Stato di un permesso dopo un chmod: dato, tolto, oppure invariato/sconosciuto (quello di partenza). */
type Bit = boolean | undefined;

interface ModeEffect {
  groupWrite: Bit;
  othersRead: Bit;
  othersWrite: Bit;
}

/**
 * Effetto di un modo chmod (ottale o simbolico, es. `u=rwX,go=rX`, `a+rX,go-w`) sui permessi di gruppo
 * e altri. Un permesso copiato da un'altra classe (`go=u`) o un modo illeggibile resta sconosciuto.
 */
function modeEffect(mode: string): ModeEffect {
  if (/^0?[0-7]{3,4}$/.test(mode)) {
    const group = Number(mode.at(-2));
    const others = Number(mode.at(-1));
    return { groupWrite: (group & 2) === 2, othersRead: (others & 4) === 4, othersWrite: (others & 2) === 2 };
  }
  const state: Record<'g' | 'o', { r: Bit; w: Bit }> = { g: { r: undefined, w: undefined }, o: { r: undefined, w: undefined } };
  for (const clause of mode.split(',')) {
    const m = /^([ugoa]*)((?:[-+=][rwxXstugo]*)+)$/.exec(clause);
    if (!m) return { groupWrite: undefined, othersRead: undefined, othersWrite: undefined };
    // Senza classi (`+w`) vale per tutti, salvo umask: per prudenza si considera `a`.
    const who = m[1] === '' || m[1].includes('a') ? 'go' : m[1];
    for (const [, op, perms] of m[2].matchAll(/([-+=])([rwxXstugo]*)/g)) {
      const copied = /[ugo]/.test(perms);
      for (const cls of ['g', 'o'] as const) {
        if (!who.includes(cls)) continue;
        for (const bit of ['r', 'w'] as const) {
          const named = perms.includes(bit);
          if (op === '=') state[cls][bit] = copied ? undefined : named;
          else if (copied) state[cls][bit] = undefined;
          else if (named) state[cls][bit] = op === '+';
        }
      }
    }
  }
  return { groupWrite: state.g.w, othersRead: state.o.r, othersWrite: state.o.w };
}

/** Il modo rende il file leggibile da `node` e toglie con certezza la scrittura a gruppo e altri. */
function fixesPermissions(mode: string): boolean {
  const e = modeEffect(mode);
  return e.othersRead === true && e.groupWrite === false && e.othersWrite === false;
}

/** Un modo chmod che dà la scrittura a gruppo o altri (vietato). */
function grantsGroupOrOthersWrite(mode: string): boolean {
  const e = modeEffect(mode);
  return e.groupWrite === true || e.othersWrite === true;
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
        if (grantsGroupOrOthersWrite(chmodFlag)) problems.push(`${ins.op} ${ins.args}: group/world-writable`);
        if (fixesPermissions(chmodFlag)) return;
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
        if (grantsGroupOrOthersWrite(c.mode)) problems.push(`RUN chmod ${c.mode}: group/world-writable`);
      }
      later.push({ index, calls });
    }
  });
  for (const copy of copies) {
    for (const file of copy.files) {
      const fixed = later.some(
        (r) => r.index > copy.index && r.calls.some((c) => fixesPermissions(c.mode) && c.targets.some((t) => covers(t, file)))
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
      'RUN chmod a+rwX: group/world-writable',
      '/app/dist',
    ]);
    assert.deepEqual(unreadableCopies('FROM x\nWORKDIR /app\nCOPY --chmod=0666 package.json ./\n'), [
      'COPY --chmod=0666 package.json ./: group/world-writable',
      '/app/package.json',
    ]);
  });

  test('a chmod that only adds read leaves group/other write possible and does not count', () => {
    for (const mode of ['a+rX', 'a+r', 'o+r', '+r', 'go+rX', 'u=rwX,go+rX', 'a+rX,o-w', 'go=u']) {
      assert.deepEqual(
        unreadableCopies(`FROM x\nWORKDIR /app\nCOPY dist ./dist\nRUN chmod -R ${mode} /app/dist\n`),
        ['/app/dist'],
        mode
      );
    }
    assert.deepEqual(unreadableCopies('FROM x\nWORKDIR /app\nCOPY --chmod=0664 package.json ./\n'), [
      'COPY --chmod=0664 package.json ./: group/world-writable',
      '/app/package.json',
    ]);
  });

  test('modes that set read for everyone and remove group/other write are accepted', () => {
    for (const mode of ['u=rwX,go=rX', 'a+rX,go-w', 'go-w,a+r', 'a=rX,u+w', '0755', '644', 'go=r']) {
      assert.deepEqual(
        unreadableCopies(`FROM x\nWORKDIR /app\nCOPY dist ./dist\nRUN chmod -R ${mode} /app/dist\n`),
        [],
        mode
      );
    }
  });

  test('a later chmod that gives group or others write is refused', () => {
    const df = 'FROM x\nWORKDIR /app\nCOPY dist ./dist\nRUN chmod -R u=rwX,go=rX /app/dist && chmod g+w /app/dist\n';
    assert.deepEqual(unreadableCopies(df), ['RUN chmod g+w: group/world-writable']);
  });
});
