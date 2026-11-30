/**
 * Analisi dei documenti caricati in un processo figlio con limiti imposti dal server (M1):
 * - tempo massimo (timeoutMs, da PDF_PARSE_TIMEOUT_S);
 * - memoria residente massima del figlio (maxRssBytes, da PDF_PARSE_MAX_MB): letta da /proc/<pid>/status
 *   ogni 100 ms sul Linux, altrimenti dal valore che il figlio riporta ogni 200 ms. --max-old-space-size
 *   da solo non basta: pdf.js alloca anche fuori dallo heap di V8.
 * Superato un limite, il figlio viene ucciso (SIGKILL sul suo PID) e la cartella delle immagini rimossa.
 * Funziona sia da dist-server/*.js (node) sia da TypeScript con tsx: il worker si trova accanto a questo
 * modulo con la stessa estensione e il figlio riceve gli stessi execArgv (es. il loader di tsx).
 */
import { fork } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ExtractedDocImage } from '../types.js';
import type { DocumentError } from './docParser.js';

const thisFile = fileURLToPath(import.meta.url);
const workerEntry = path.join(path.dirname(thisFile), `docParseWorker${path.extname(thisFile)}`);

export type DocParseFailure = DocumentError['code'] | 'tooHeavy' | 'timeout' | 'aborted';

export type DocParseOutcome =
  | { ok: true; mimeType: string; text: string; images: ExtractedDocImage[]; stagingDir: string }
  | { ok: false; code: DocParseFailure };

export interface DocParseOptions {
  maxTextBytes: number;
  textMimeType: string;
  timeoutMs: number;
  maxRssBytes: number;
  /** Testo estratto, prima delle immagini: false = rifiutato (es. quota), il figlio viene fermato. */
  onText: (text: string, mimeType: string) => boolean | Promise<boolean>;
}

/** Memoria residente di un processo dal /proc del Linux; null se non disponibile. */
export function readProcRss(pid: number): number | null {
  try {
    const m = /^VmRSS:\s+(\d+)\s+kB/m.exec(fs.readFileSync(`/proc/${pid}/status`, 'utf8'));
    return m ? Number(m[1]) * 1024 : null;
  } catch {
    return null;
  }
}

/** execArgv del server senza debugger, watch e limite di heap (il figlio ha il suo). */
function childExecArgv(maxRssBytes: number): string[] {
  const skip = ['--inspect', '--debug', '--watch', '--max-old-space-size'];
  const kept = process.execArgv.filter((arg) => !skip.some((p) => arg.startsWith(p)));
  const heapMb = Math.max(32, Math.floor(maxRssBytes / (1024 * 1024)));
  return [...kept, `--max-old-space-size=${heapMb}`];
}

/** Sposta le immagini estratte dalla cartella temporanea alla cartella dei file generati. */
export function moveStagedImages(stagingDir: string, images: ExtractedDocImage[], generatedDir: string): void {
  fs.mkdirSync(generatedDir, { recursive: true });
  for (const img of images) {
    const name = path.basename(img.url);
    const from = path.join(stagingDir, name);
    const to = path.join(generatedDir, name);
    try {
      fs.renameSync(from, to);
    } catch {
      fs.copyFileSync(from, to);
      fs.rmSync(from, { force: true });
    }
  }
}

/** Byte totali delle immagini estratte nella cartella temporanea. */
export function stagedImagesBytes(stagingDir: string, images: ExtractedDocImage[]): number {
  let total = 0;
  for (const img of images) {
    try {
      total += fs.statSync(path.join(stagingDir, path.basename(img.url))).size;
    } catch {
      // file mancante: non conta
    }
  }
  return total;
}

export function removeStagingDir(stagingDir: string | null | undefined): void {
  if (!stagingDir) return;
  try {
    fs.rmSync(stagingDir, { recursive: true, force: true });
  } catch (err) {
    console.warn('[DocParse] Cartella temporanea non rimossa:', err);
  }
}

/**
 * Analizza il file in un processo figlio. Risolve solo quando il figlio è terminato. In caso di
 * errore la cartella temporanea delle immagini è già stata rimossa; in caso di successo la rimuove
 * chi chiama (dopo aver spostato le immagini).
 */
export function parseDocumentInChild(filePath: string, opts: DocParseOptions): Promise<DocParseOutcome> {
  // Prefisso lt-doc-: come i file temporanei del caricamento.
  const stagingDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lt-doc-img-'));
  return new Promise<DocParseOutcome>((resolve) => {
    let outcome: DocParseOutcome | null = null;
    let pending: { text: string; mimeType: string } | null = null;
    let exited = false;
    let finished = false;
    let peakRss = 0;
    const child = fork(workerEntry, [], {
      execArgv: childExecArgv(opts.maxRssBytes),
      stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
      serialization: 'json',
    });

    const finish = () => {
      if (finished) return;
      finished = true;
      clearInterval(memTimer);
      clearTimeout(timeoutTimer);
      const result = outcome ?? { ok: false, code: 'tooHeavy' as const };
      if (!result.ok) removeStagingDir(stagingDir);
      resolve(result);
    };
    const stop = (result: DocParseOutcome) => {
      if (!outcome) outcome = result;
      if (exited) return;
      if (result.ok) {
        // Lavoro finito: il figlio esce da solo alla disconnessione; SIGKILL se non lo fa.
        try {
          child.disconnect();
        } catch {
          // già disconnesso
        }
        setTimeout(() => {
          if (!exited) child.kill('SIGKILL');
        }, 2000).unref();
      } else {
        child.kill('SIGKILL');
      }
    };
    const checkRss = (rss: number | null) => {
      if (rss === null) return;
      peakRss = Math.max(peakRss, rss);
      if (rss > opts.maxRssBytes && !outcome) {
        console.warn(`[DocParse] Analisi fermata: memoria ${Math.round(rss / 1048576)} MB oltre il limite`);
        stop({ ok: false, code: 'tooHeavy' });
      }
    };

    const memTimer = setInterval(() => {
      if (child.pid !== undefined && !exited) checkRss(readProcRss(child.pid));
    }, 100);
    const timeoutTimer = setTimeout(() => {
      if (!outcome) {
        console.warn('[DocParse] Analisi fermata: tempo scaduto');
        stop({ ok: false, code: 'timeout' });
      }
    }, opts.timeoutMs);

    child.on('message', (msg: { type?: string; rss?: number; text?: unknown; mimeType?: unknown; images?: unknown; code?: unknown }) => {
      if (outcome) return;
      if (msg?.type === 'rss') {
        checkRss(typeof msg.rss === 'number' ? msg.rss : null);
      } else if (msg?.type === 'text') {
        const text = typeof msg.text === 'string' ? msg.text : '';
        const mimeType = typeof msg.mimeType === 'string' ? msg.mimeType : opts.textMimeType;
        // Limite del testo controllato anche qui, non solo nel figlio.
        if (Buffer.byteLength(text, 'utf8') > opts.maxTextBytes) {
          stop({ ok: false, code: 'textTooLarge' });
          return;
        }
        void Promise.resolve(opts.onText(text, mimeType)).then(
          (ok) => {
            if (outcome) return;
            if (!ok) {
              stop({ ok: false, code: 'aborted' });
              return;
            }
            pending = { text, mimeType };
            try {
              child.send({ type: 'continue', ok: true });
            } catch {
              stop({ ok: false, code: 'tooHeavy' });
            }
          },
          () => stop({ ok: false, code: 'aborted' })
        );
      } else if (msg?.type === 'done' && pending) {
        const images = (Array.isArray(msg.images) ? msg.images : []).slice(0, 24) as ExtractedDocImage[];
        stop({ ok: true, mimeType: pending.mimeType, text: pending.text, images, stagingDir });
      } else if (msg?.type === 'error') {
        const code = msg.code === 'unsupported' || msg.code === 'textTooLarge' ? msg.code : 'unreadable';
        stop({ ok: false, code });
      }
    });
    child.on('error', (err) => {
      console.warn('[DocParse] Errore del processo di analisi:', err);
      if (!outcome) outcome = { ok: false, code: 'unreadable' };
      if (child.pid === undefined) {
        exited = true;
        finish();
      } else if (!exited) {
        child.kill('SIGKILL');
      }
    });
    child.on('exit', (code, signal) => {
      exited = true;
      // Uscita inattesa (es. heap di V8 esaurito) senza risultato: trattata come documento troppo pesante.
      if (!outcome) {
        console.warn(`[DocParse] Processo di analisi terminato (code=${code}, signal=${signal})`);
        outcome = { ok: false, code: 'tooHeavy' };
      }
      if (peakRss > 0 && process.env.NODE_ENV === 'test') {
        console.log(`[DocParse] picco memoria figlio ${Math.round(peakRss / 1048576)} MB`);
      }
      finish();
    });

    child.send({
      type: 'parse',
      filePath,
      maxTextBytes: opts.maxTextBytes,
      stagingDir,
      textMimeType: opts.textMimeType,
    });
  });
}
