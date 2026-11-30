/**
 * Processo figlio che analizza un documento caricato (M1). Il server lo avvia con fork() per ogni
 * caricamento e lo uccide se supera il tempo o la memoria consentiti (vedi docParseRunner.ts): pdf.js
 * può espandere un PDF piccolo in gigabyte di dati, e qui non tocca la memoria del server.
 *
 * Protocollo IPC:
 *   server -> figlio  { type: 'parse', filePath, maxTextBytes, stagingDir, textMimeType }
 *   figlio -> server  { type: 'rss', rss }                       ogni 200 ms
 *   figlio -> server  { type: 'text', mimeType, text }           testo estratto (al massimo maxTextBytes)
 *   server -> figlio  { type: 'continue', ok }                   ok = quota libera, estrai le immagini
 *   figlio -> server  { type: 'done', images }                   immagini scritte in stagingDir
 *   figlio -> server  { type: 'error', code }                    unsupported | textTooLarge | unreadable
 */
import { DocumentError, parseDocumentFromDisk } from './docParser.js';
import type { ExtractedDocImage } from '../types.js';

interface ParseRequest {
  type: 'parse';
  filePath: string;
  maxTextBytes: number;
  stagingDir: string;
  textMimeType: string;
}

type ChildMessage =
  | { type: 'rss'; rss: number }
  | { type: 'text'; mimeType: string; text: string }
  | { type: 'done'; images: ExtractedDocImage[] }
  | { type: 'error'; code: DocumentError['code'] };

function send(msg: ChildMessage): void {
  process.send?.(msg);
}

// Memoria residente riportata al server: serve dove non c'è /proc (sul Linux il server legge /proc).
setInterval(() => send({ type: 'rss', rss: process.memoryUsage().rss }), 200).unref();
// Server chiuso o processo terminato: il figlio non resta orfano.
process.on('disconnect', () => process.exit(0));

let continueWaiter: ((ok: boolean) => void) | null = null;

function askToContinue(mimeType: string, text: string): Promise<boolean> {
  return new Promise((resolve) => {
    continueWaiter = resolve;
    send({ type: 'text', mimeType, text });
  });
}

async function handleParse(req: ParseRequest): Promise<void> {
  // SOLO PER I TEST: LT_TEST_DOC_PARSE_DELAY_MS ritarda l'analisi (letto solo qui, nel processo figlio)
  // per provare il timeout e il blocco globale senza un PDF pesante. Non impostarlo in produzione.
  const delayMs = Number(process.env.LT_TEST_DOC_PARSE_DELAY_MS ?? 0);
  if (Number.isFinite(delayMs) && delayMs > 0) await new Promise((r) => setTimeout(r, delayMs));
  try {
    let textSent = false;
    const parsed = await parseDocumentFromDisk(req.filePath, {
      maxTextBytes: req.maxTextBytes,
      generatedDir: req.stagingDir,
      textMimeType: req.textMimeType,
      beforeImages: (text) => {
        textSent = true;
        return askToContinue('application/pdf', text);
      },
    });
    if (!textSent && !(await askToContinue(parsed.mimeType, parsed.text))) return;
    send({ type: 'done', images: parsed.extractedImages });
  } catch (err) {
    send({ type: 'error', code: err instanceof DocumentError ? err.code : 'unreadable' });
  }
}

process.on('message', (msg: { type?: string; ok?: boolean }) => {
  if (msg?.type === 'continue') {
    const waiter = continueWaiter;
    continueWaiter = null;
    waiter?.(msg.ok === true);
    return;
  }
  if (msg?.type === 'parse') void handleParse(msg as unknown as ParseRequest);
});
