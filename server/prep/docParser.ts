import path from 'node:path';
import { extractText } from 'unpdf';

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

export interface ParsedChunk {
  chapterTitle: string;
  content: string;
}

const HEADING_RE =
  /^(?:#{1,3}\s+.+|(?:Capitolo|Chapter|Atto|Act|Scena|Scene|Parte|Part)\s+[\dIVX]+.*|[A-ZÀÈÉÌÒÙ][A-ZÀÈÉÌÒÙ0-9\s'’:-]{4,60})$/;

export function splitIntoChunks(rawText: string, fallbackTitle: string): ParsedChunk[] {
  const lines = rawText.split('\n');
  const sections: Array<{ title: string; body: string[] }> = [];
  let current: { title: string; body: string[] } = { title: fallbackTitle, body: [] };

  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed.length >= 3 && trimmed.length <= 90 && HEADING_RE.test(trimmed)) {
      if (current.body.join('\n').trim().length > 40) {
        sections.push(current);
      }
      current = { title: trimmed.replace(/^#+\s*/, ''), body: [] };
    } else {
      current.body.push(line);
    }
  }
  if (current.body.join('\n').trim().length > 0 || sections.length === 0) {
    sections.push(current);
  }

  const chunks: ParsedChunk[] = [];
  const MAX_CHARS = 2800;

  for (const sec of sections) {
    const text = sec.body.join('\n').trim();
    if (!text) continue;
    if (text.length <= MAX_CHARS) {
      chunks.push({ chapterTitle: sec.title, content: text });
    } else {
      const paragraphs = text.split(/\n{2,}/);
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
