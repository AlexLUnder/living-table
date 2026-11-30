import fs from 'node:fs';
import path from 'node:path';
import { extractImages, extractText, getDocumentProxy } from 'unpdf';
import { withRandomSuffix } from '../fileNames.js';
import type { ExtractedDocImage } from '../types.js';
import { decodeUtf8Text, isUtf8TextPrefix, looksLikePdf } from '../uploads.js';

type PdfProxy = Awaited<ReturnType<typeof getDocumentProxy>>;

async function extractPdfImagesFromProxy(
  pdf: PdfProxy,
  generatedDir: string,
  pageTexts?: string[],
  maxPagesLimit = 64,
  maxImages = 24,
  timeBudgetMs = 35000
): Promise<ExtractedDocImage[]> {
  const results: ExtractedDocImage[] = [];
  const startedAt = Date.now();
  fs.mkdirSync(generatedDir, { recursive: true });
  const maxPages = Math.min(pdf.numPages, maxPagesLimit);
  const seen = new Set<string>();

  for (let page = 1; page <= maxPages && results.length < maxImages; page++) {
    if (Date.now() - startedAt > timeBudgetMs) break;
    try {
      let pageArea = 612 * 792;
      try {
        const pdfPage = await pdf.getPage(page);
        if (typeof (pdfPage as unknown as { getViewport?: (opts: { scale: number }) => { width: number; height: number } }).getViewport === 'function') {
          const vp = (pdfPage as unknown as { getViewport: (opts: { scale: number }) => { width: number; height: number } }).getViewport({ scale: 1 });
          pageArea = Math.max(1, vp.width * vp.height);
        } else if (Array.isArray(pdfPage.view) && pdfPage.view.length === 4) {
          pageArea = Math.max(1, Math.abs((pdfPage.view[2] - pdfPage.view[0]) * (pdfPage.view[3] - pdfPage.view[1])));
        }
      } catch {
        // Fallback standard Letter area
      }
      const pageTextLen = (pageTexts?.[page - 1] ?? '').trim().length;

      const imgs = await extractImages(pdf, page, { format: 'png' });
      for (const img of imgs) {
        if (results.length >= maxImages) break;
        if (img.width < 260 || img.height < 200 || img.data.byteLength <= 2000) continue;
        const ratio = img.width / Math.max(1, img.height);
        if (ratio > 3.2 || ratio < 0.31) continue;

        const imgArea = (img.bounds?.width ?? 0) * (img.bounds?.height ?? 0);
        const coverage = pageArea > 0 ? imgArea / pageArea : 0;
        // Scarta sfondi/pagine full-page di testo del libro (pergamene, pagine scansionate con OCR)
        if (pageTextLen > 80 && coverage >= 0.72) continue;
        if (img.height > img.width * 1.15 && img.width >= 1500 && img.height >= 1900 && pageTextLen > 40) {
          continue;
        }

        const dedupKey = img.key ?? `${img.width}x${img.height}:${img.data.byteLength}`;
        if (seen.has(dedupKey)) continue;
        seen.add(dedupKey);

        const filename = `${withRandomSuffix(`pdf_${Date.now()}_${page}`)}.png`;
        const outPath = path.join(generatedDir, filename);
        fs.writeFileSync(outPath, Buffer.from(img.data));
        results.push({
          url: `/generated/${filename}`,
          page,
          width: img.width,
          height: img.height,
        });
      }
    } catch (pageErr) {
      console.warn(`[DocParser] Immagini pagina ${page} saltate:`, pageErr);
    }
  }
  return results;
}

export async function extractPdfImages(
  buffer: Buffer,
  generatedDir: string
): Promise<ExtractedDocImage[]> {
  let pdf: PdfProxy | null = null;
  try {
    pdf = await getDocumentProxy(new Uint8Array(buffer));
    return await extractPdfImagesFromProxy(pdf, generatedDir);
  } catch (err) {
    console.warn('[DocParser] Estrazione immagini PDF saltata:', err);
    return [];
  } finally {
    const maybeDestroyable = pdf as unknown as { destroy?: () => Promise<void> } | null;
    if (maybeDestroyable && typeof maybeDestroyable.destroy === 'function') {
      await maybeDestroyable.destroy().catch(() => undefined);
    }
  }
}

export async function extractDocumentText(
  buffer: Buffer,
  filename: string,
  mimeType: string
): Promise<string> {
  const ext = path.extname(filename).toLowerCase();
  if (ext === '.pdf' || mimeType === 'application/pdf') {
    const result = await extractText(new Uint8Array(buffer), { mergePages: false });
    const pages = Array.isArray(result.text) ? result.text : [String(result.text ?? '')];
    return pages.join('\n\n').replace(/\r\n/g, '\n').trim();
  }
  return buffer.toString('utf-8').replace(/\r\n/g, '\n').trim();
}

/** Errore di caricamento documento con un codice che il server traduce (A4). */
export class DocumentError extends Error {
  constructor(readonly code: 'unsupported' | 'textTooLarge' | 'unreadable') {
    super(code);
    this.name = 'DocumentError';
  }
}

function readHead(filePath: string, bytes: number): Buffer {
  const fd = fs.openSync(filePath, 'r');
  try {
    const buf = Buffer.alloc(bytes);
    const n = fs.readSync(fd, buf, 0, bytes, 0);
    return buf.subarray(0, n);
  } finally {
    fs.closeSync(fd);
  }
}

/** Testo di un PDF pagina per pagina, fermandosi appena supera il limite (in byte UTF-8). */
async function extractPdfPagesCapped(pdf: PdfProxy, maxTextBytes: number): Promise<string[]> {
  const pages: string[] = [];
  let total = 0;
  for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
    const content = await (await pdf.getPage(pageNumber)).getTextContent();
    const text = content.items
      .filter((item) => 'str' in item && item.str != null)
      .map((item) => {
        const it = item as { str: string; hasEOL?: boolean };
        return it.str + (it.hasEOL ? '\n' : '');
      })
      .join('');
    total += Buffer.byteLength(text, 'utf8') + 2;
    if (total > maxTextBytes) throw new DocumentError('textTooLarge');
    pages.push(text);
  }
  return pages;
}

/**
 * Documento caricato su disco: il tipo lo decide il contenuto (intestazione PDF, oppure testo UTF-8
 * senza byte nulli), non il nome né il tipo dichiarato. Il testo estratto non supera maxTextBytes.
 * Va eseguito solo nel processo figlio (docParseWorker), mai nel server (M1).
 * beforeImages: chiamato con il testo di un PDF prima di estrarne le immagini; false = niente immagini
 * (il server controlla prima la quota, B3).
 */
export async function parseDocumentFromDisk(
  filePath: string,
  opts: {
    maxTextBytes: number;
    generatedDir: string;
    textMimeType: string;
    beforeImages?: (text: string) => Promise<boolean>;
  }
): Promise<{ mimeType: string; text: string; extractedImages: ExtractedDocImage[] }> {
  const size = fs.statSync(filePath).size;
  const head = readHead(filePath, 1024);
  if (looksLikePdf(head)) {
    let pdf: PdfProxy | null = null;
    try {
      try {
        pdf = await getDocumentProxy(new Uint8Array(fs.readFileSync(filePath)));
      } catch {
        throw new DocumentError('unreadable');
      }
      let pages: string[];
      try {
        pages = await extractPdfPagesCapped(pdf, opts.maxTextBytes);
      } catch (err) {
        if (err instanceof DocumentError) throw err;
        throw new DocumentError('unreadable');
      }
      const text = pages.join('\n\n').replace(/\r\n/g, '\n').trim();
      let extractedImages: ExtractedDocImage[] = [];
      if (opts.beforeImages && !(await opts.beforeImages(text))) {
        return { mimeType: 'application/pdf', text, extractedImages };
      }
      try {
        extractedImages = await extractPdfImagesFromProxy(pdf, opts.generatedDir, pages);
      } catch (imgErr) {
        console.warn('[DocParser] Estrazione immagini PDF saltata:', imgErr);
      }
      return { mimeType: 'application/pdf', text, extractedImages };
    } finally {
      const maybeDestroyable = pdf as unknown as { destroy?: () => Promise<void> } | null;
      if (maybeDestroyable && typeof maybeDestroyable.destroy === 'function') {
        await maybeDestroyable.destroy().catch(() => undefined);
      }
    }
  }
  // Testo: il primo blocco deve già essere testo, poi il limite prima di leggere tutto il file.
  if (!isUtf8TextPrefix(head, size <= head.length)) throw new DocumentError('unsupported');
  if (size > opts.maxTextBytes) throw new DocumentError('textTooLarge');
  const decoded = decodeUtf8Text(fs.readFileSync(filePath));
  if (decoded === null) throw new DocumentError('unsupported');
  return {
    mimeType: opts.textMimeType,
    text: decoded.replace(/^﻿/, '').replace(/\r\n/g, '\n').trim(),
    extractedImages: [],
  };
}

export interface ParsedChunk {
  chapterTitle: string;
  content: string;
}

const HEADING_RE =
  /^(?:#{1,3}\s+.+|(?:Capitolo|Chapter|Atto|Act|Scena|Scene|Parte|Part)\s+[\dIVX]+(?:\s*[:.\-–—]\s*.*)?$|[A-ZÀÈÉÌÒÙ][A-ZÀÈÉÌÒÙ0-9\s'’:-]{4,58})$/;

function isCleanSectionHeading(trimmed: string): boolean {
  if (trimmed.length < 3 || trimmed.length > 82) return false;
  if (!HEADING_RE.test(trimmed)) return false;
  // Evita frammenti di frasi narrative tipo `Part 3, "The Spider's Web," provides the characters`
  if (/[,;]\s*["“]/.test(trimmed) || /[.;,]\s*$/.test(trimmed)) return false;
  if (/^(?:Capitolo|Chapter|Atto|Act|Scena|Scene|Parte|Part)\b/i.test(trimmed)) {
    const words = trimmed.split(/\s+/);
    if (words.length > 8 || (trimmed.includes(',') && /[a-z]{3,}/.test(trimmed))) {
      return false;
    }
  }
  return true;
}

/** Dimensione massima di un capitolo salvato (caratteri). */
export const MAX_CHUNK_CHARS = 4200;

/** Spezza un testo in pezzi di al più `max` caratteri, preferendo a capo o spazi come punto di taglio. */
function splitOversized(text: string, max: number): string[] {
  if (text.length <= max) return [text];
  const out: string[] = [];
  let rest = text;
  while (rest.length > max) {
    const window = rest.slice(0, max);
    let cut = Math.max(window.lastIndexOf('\n'), window.lastIndexOf(' '));
    if (cut < max / 2) cut = max;
    out.push(rest.slice(0, cut));
    rest = rest.slice(cut).replace(/^[ \n]+/, '');
  }
  if (rest) out.push(rest);
  return out;
}

export function splitIntoChunks(rawText: string, fallbackTitle: string): ParsedChunk[] {
  const lines = rawText.split('\n');
  const sections: Array<{ title: string; body: string[] }> = [];
  let current: { title: string; body: string[] } = { title: fallbackTitle, body: [] };

  for (const line of lines) {
    const trimmed = line.trim();
    if (isCleanSectionHeading(trimmed)) {
      const cleanTitle = trimmed.replace(/^#+\s*/, '').trim();
      // Unisce le intestazioni correnti ripetute a piè/testa di pagina (es. INTRODUCTION, PART 1)
      if (cleanTitle.toLowerCase() === current.title.toLowerCase()) {
        continue;
      }
      if (current.body.join('\n').trim().length > 40) {
        sections.push(current);
        current = { title: cleanTitle, body: [] };
      } else {
        current.title = cleanTitle;
      }
    } else {
      current.body.push(line);
    }
  }
  if (current.body.join('\n').trim().length > 0 || sections.length === 0) {
    sections.push(current);
  }

  const chunks: ParsedChunk[] = [];
  const MAX_CHARS = MAX_CHUNK_CHARS;

  for (const sec of sections) {
    const text = sec.body.join('\n').trim();
    if (!text) continue;
    if (text.length <= MAX_CHARS) {
      chunks.push({ chapterTitle: sec.title, content: text });
    } else {
      // Un paragrafo più lungo del limite (testo senza righe vuote) viene spezzato: mai un capitolo gigante (A4).
      const paragraphs = text.split(/\n{2,}/).flatMap((p) => splitOversized(p, MAX_CHARS));
      let buf = '';
      let part = 1;
      for (const p of paragraphs) {
        if ((buf + '\n\n' + p).length > MAX_CHARS && buf.trim().length > 0) {
          chunks.push({ chapterTitle: `${sec.title} (${part})`, content: buf.trim() });
          part += 1;
          buf = p;
        } else {
          buf = buf ? `${buf}\n\n${p}` : p;
        }
      }
      if (buf.trim()) {
        chunks.push({
          chapterTitle: part > 1 ? `${sec.title} (${part})` : sec.title,
          content: buf.trim(),
        });
      }
    }
    if (chunks.length >= 120) break;
  }

  return chunks.slice(0, 120);
}
