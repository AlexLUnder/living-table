import crypto from 'node:crypto';
import zlib from 'node:zlib';

/** PDF minimo di una pagina, costruito a mano con la tabella xref corretta (solo per i test). */
export function buildPdf(opts: {
  /** Flusso dei contenuti della pagina (già compresso se deflated = true). */
  content: Buffer;
  deflated?: boolean;
  /** Immagine RGB width×height con pixel casuali, disegnata sulla pagina. */
  image?: { width: number; height: number };
}): Buffer {
  const objects: Buffer[] = [];
  const add = (body: Buffer | string) => objects.push(typeof body === 'string' ? Buffer.from(body, 'latin1') : body);
  const stream = (dict: string, data: Buffer) =>
    Buffer.concat([Buffer.from(`<< ${dict} /Length ${data.length} >>\nstream\n`, 'latin1'), data, Buffer.from('\nendstream', 'latin1')]);

  let content = opts.content;
  let contentDict = '';
  if (opts.deflated) contentDict = '/Filter /FlateDecode';
  const xobject = opts.image ? '/XObject << /Im1 6 0 R >>' : '';
  if (opts.image && !opts.deflated) {
    content = Buffer.concat([
      Buffer.from(`q ${opts.image.width} 0 0 ${opts.image.height} 40 300 cm /Im1 Do Q\n`, 'latin1'),
      content,
    ]);
  }

  add('<< /Type /Catalog /Pages 2 0 R >>');
  add('<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
  add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> ${xobject} >> >>`);
  add(stream(contentDict, content));
  add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  if (opts.image) {
    const { width, height } = opts.image;
    const pixels = zlib.deflateSync(crypto.randomBytes(width * height * 3));
    add(stream(`/Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode`, pixels));
  }

  const parts: Buffer[] = [Buffer.from('%PDF-1.7\n%\xe2\xe3\xcf\xd3\n', 'latin1')];
  const offsets: number[] = [];
  let pos = parts[0].length;
  objects.forEach((body, i) => {
    const chunk = Buffer.concat([Buffer.from(`${i + 1} 0 obj\n`, 'latin1'), body, Buffer.from('\nendobj\n', 'latin1')]);
    offsets.push(pos);
    parts.push(chunk);
    pos += chunk.length;
  });
  const xref = [`xref\n0 ${objects.length + 1}\n`, '0000000000 65535 f \n', ...offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`)].join('');
  parts.push(Buffer.from(`${xref}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${pos}\n%%EOF\n`, 'latin1'));
  return Buffer.concat(parts);
}

/** Pagina di testo semplice (stringhe senza parentesi né barre rovesciate). */
export function textPdf(lines: string[], image?: { width: number; height: number }): Buffer {
  const ops = lines.map((line, i) => `BT /F1 12 Tf 72 ${740 - i * 16} Td (${line}) Tj ET`).join('\n');
  return buildPdf({ content: Buffer.from(ops, 'latin1'), image });
}

/**
 * PDF piccolo sul disco ma con un flusso compresso che pdf.js espande in `inflatedMb` MB di spazi:
 * pochi KB da caricare, molta memoria per analizzarlo. Compresso in streaming dallo stesso blocco di
 * 1 MB, senza mai tenere in memoria i MB espansi.
 */
export async function heavyPdf(inflatedMb: number): Promise<Buffer> {
  const block = Buffer.alloc(1024 * 1024, 0x20);
  const deflate = zlib.createDeflate({ level: 9 });
  const out: Buffer[] = [];
  deflate.on('data', (d: Buffer) => out.push(d));
  const done = new Promise<void>((resolve, reject) => {
    deflate.on('end', resolve);
    deflate.on('error', reject);
  });
  deflate.write(Buffer.from('BT /F1 12 Tf 72 720 Td (Peso) Tj ET\n', 'latin1'));
  for (let i = 0; i < inflatedMb; i++) {
    if (!deflate.write(block)) await new Promise((r) => deflate.once('drain', r));
  }
  deflate.end();
  await done;
  return buildPdf({ content: Buffer.concat(out), deflated: true });
}
