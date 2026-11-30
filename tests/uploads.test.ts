import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import { MAX_CHUNK_CHARS, splitIntoChunks } from '../server/prep/docParser.ts';
import {
  MEDIA_CSP,
  buildAppCsp,
  detectAudioType,
  detectImageType,
  isAudioCategory,
  isBlockedStaticPath,
  isSafeSlotName,
} from '../server/uploads.ts';
import {
  getFirstCampaignId,
  getJoinCode,
  joinTable,
  loginDmLoopback,
  requestFrom,
  startCaptureServer,
  startServer,
  type CaptureServer,
  type TestServer,
} from './helpers.ts';

// --- Piccoli file veri (solo intestazioni e pochi byte) ---
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
);
const JPEG = Buffer.concat([
  Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]),
  Buffer.from('JFIF\0', 'latin1'),
  Buffer.alloc(32, 1),
  Buffer.from([0xff, 0xd9]),
]);
function riff(kind: string, body: Buffer): Buffer {
  const size = Buffer.alloc(4);
  size.writeUInt32LE(4 + body.length);
  return Buffer.concat([Buffer.from('RIFF', 'latin1'), size, Buffer.from(kind, 'latin1'), body]);
}
const WEBP = riff('WEBP', Buffer.concat([Buffer.from('VP8 ', 'latin1'), Buffer.alloc(24, 2)]));
const WAV = riff('WAVE', Buffer.concat([Buffer.from('fmt ', 'latin1'), Buffer.alloc(40, 0)]));
const MP3 = Buffer.concat([Buffer.from('ID3', 'latin1'), Buffer.from([4, 0, 0, 0, 0, 0, 0]), Buffer.from([0xff, 0xfb, 0x90, 0x64]), Buffer.alloc(64, 0)]);
const OGG = Buffer.concat([Buffer.from('OggS', 'latin1'), Buffer.from([0, 2]), Buffer.alloc(64, 0)]);
const WEBM = Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81, 0x01]), Buffer.alloc(64, 0)]);
const HTML = Buffer.from('<!doctype html><html><body><script>alert(document.cookie)</script></body></html>');
const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><script>alert(2)</script></svg>');
const JS = Buffer.from('fetch("/api/campaigns").then((r) => r.text()).then(console.log);');

type Json = Record<string, unknown>;

async function postForm(
  srv: TestServer,
  urlPath: string,
  cookie: string,
  fields: Record<string, string>,
  file?: { field: string; data: Buffer; name: string; type?: string },
  lang = 'en'
): Promise<{ status: number; body: Json; text: string }> {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) form.append(k, v);
  if (file) form.append(file.field, new Blob([new Uint8Array(file.data)], { type: file.type ?? 'application/octet-stream' }), file.name);
  const res = await fetch(`${srv.baseUrl}${urlPath}`, {
    method: 'POST',
    headers: { Cookie: cookie, 'Accept-Language': lang },
    body: form,
  });
  const text = await res.text();
  let body: Json = {};
  try {
    body = JSON.parse(text) as Json;
  } catch {
    body = { raw: text };
  }
  return { status: res.status, body, text };
}

describe('unità: tipi dai primi byte, nomi, percorsi statici, CSP, capitoli', () => {
  test('immagini e audio riconosciuti dal contenuto', () => {
    assert.deepEqual(detectImageType(PNG), { ext: '.png', mime: 'image/png' });
    assert.equal(detectImageType(JPEG)?.ext, '.jpg');
    assert.equal(detectImageType(WEBP)?.ext, '.webp');
    for (const bad of [HTML, SVG, JS, WAV, Buffer.alloc(0)]) assert.equal(detectImageType(bad), null);
    assert.equal(detectAudioType(WAV)?.ext, '.wav');
    assert.equal(detectAudioType(MP3)?.ext, '.mp3');
    assert.equal(detectAudioType(OGG)?.ext, '.ogg');
    assert.equal(detectAudioType(WEBM)?.ext, '.webm');
    assert.equal(detectAudioType(Buffer.concat([Buffer.from([0, 0, 0, 0x20]), Buffer.from('ftypM4A ', 'latin1')]))?.ext, '.m4a');
    for (const bad of [HTML, SVG, JS, PNG, WEBP, Buffer.from([0xff, 0xf1, 0x50, 0x80])]) assert.equal(detectAudioType(bad), null);
  });

  test('categorie e slot audio: elenco fisso e modello rigido', () => {
    assert.ok(isAudioCategory('sfx'));
    for (const bad of ['../sfx', 'music/', 'Music', '', 5]) assert.equal(isAudioCategory(bad), false);
    assert.ok(isSafeSlotName('forest_night'));
    for (const bad of ['../evil', 'a.b', 'a/b', 'a\\b', '', 'x'.repeat(65), 'a b']) assert.equal(isSafeSlotName(bad), false);
  });

  test('estensioni statiche vietate anche codificate o in maiuscolo', () => {
    for (const p of ['/x.html', '/x.HTM', '/x%2ehtml', '/a/b.js', '/x.mjs', '/x.xhtml', '/x.xml', '/%E0%A4%A']) {
      assert.equal(isBlockedStaticPath(p), true, p);
    }
    for (const p of ['/x.png', '/x.svg', '/sfx/boom.wav', '/x.html.png']) assert.equal(isBlockedStaticPath(p), false, p);
  });

  test('CSP dell app: niente eval né script inline, WebSocket verso gli host della richiesta', () => {
    const csp = buildAppCsp(['table.lan:3001', 'evil host', '"bad']);
    assert.ok(!csp.includes('unsafe-eval'));
    const script = csp.split('; ').find((d) => d.startsWith('script-src'));
    assert.equal(script, "script-src 'self'");
    assert.ok(csp.includes("connect-src 'self' ws://table.lan:3001 wss://table.lan:3001"));
    assert.ok(!csp.includes('evil') && !csp.includes('"'));
    assert.ok(csp.includes("frame-ancestors 'none'"));
  });

  test('un testo senza righe vuote non diventa un capitolo gigante', () => {
    const chunks = splitIntoChunks('parola '.repeat(30_000), 'Titolo');
    assert.ok(chunks.length > 1);
    assert.ok(chunks.every((c) => c.content.length <= MAX_CHUNK_CHARS), 'ogni capitolo entro il limite');
    const noSpaces = splitIntoChunks('x'.repeat(20_000), 'T');
    assert.ok(noSpaces.every((c) => c.content.length <= MAX_CHUNK_CHARS));
  });
});

describe('documenti (A4): tipo, limiti, quota, un caricamento per volta, file temporanei', () => {
  let srv: TestServer;
  let dm: string;
  let campaignId: number;
  let uploadTmp: string;
  const docsUrl = () => `/api/campaigns/${campaignId}/prep/documents`;
  const docCount = async () =>
    ((await requestFrom(srv.baseUrl, `/api/campaigns/${campaignId}/state?role=dm`, { cookie: dm })).body.sourceDocuments as unknown[])
      .length;

  before(async () => {
    srv = await startServer(
      // ~51 KB per file, ~20 KB di testo, ~31 KB di testo salvato per campagna.
      { MAX_DOCUMENT_MB: '0.05', MAX_DOCUMENT_TEXT_MB: '0.02', MAX_CAMPAIGN_DOCUMENTS_MB: '0.03' },
      {
        beforeStart: (tmp) => fs.mkdirSync(path.join(tmp, 'upload-tmp')),
        envFor: (tmp) => ({ TMPDIR: path.join(tmp, 'upload-tmp') }),
      }
    );
    uploadTmp = path.join(srv.tmpDir, 'upload-tmp');
    dm = await loginDmLoopback(srv.baseUrl);
    const created = await requestFrom(srv.baseUrl, '/api/campaigns', { method: 'POST', cookie: dm, body: { title: 'Documenti' } });
    campaignId = (created.body.campaign as { id: number }).id;
  });
  after(async () => {
    await srv?.stop();
  });

  test('file oltre MAX_DOCUMENT_MB -> 413 localizzato', async () => {
    const big = Buffer.alloc(60 * 1024, 'a');
    const res = await postForm(srv, docsUrl(), dm, {}, { field: 'file', data: big, name: 'big.txt', type: 'text/plain' }, 'it-IT');
    assert.equal(res.status, 413);
    assert.equal(res.body.code, 'file_too_large');
    assert.match(String(res.body.error), /troppo grande.*0\.05 MB/);
  });

  test('HTML rinominato .txt con byte nulli o binari -> rifiutato', async () => {
    for (const data of [Buffer.concat([HTML, Buffer.from([0]), HTML]), Buffer.from([0xff, 0xfe, 0x3c, 0x68, 0xc3, 0x28, 0x80])]) {
      const res = await postForm(srv, docsUrl(), dm, {}, { field: 'file', data, name: 'notes.txt', type: 'text/plain' });
      assert.equal(res.status, 415, res.text);
      assert.equal(res.body.code, 'unsupported_type');
    }
    assert.equal(await docCount(), 0);
  });

  test('PDF falso (intestazione sbagliata) -> rifiutato; PDF con intestazione ma illeggibile -> 422', async () => {
    const fake = Buffer.concat([Buffer.from('PDF-1.7\n', 'latin1'), Buffer.from([0, 1, 2, 0xff, 0xfe, 0])]);
    const res = await postForm(srv, docsUrl(), dm, {}, { field: 'file', data: fake, name: 'manual.pdf', type: 'application/pdf' });
    assert.equal(res.status, 415);
    const broken = Buffer.concat([Buffer.from('%PDF-1.7\n', 'latin1'), Buffer.from([0, 1, 2, 0xff, 0xfe]), Buffer.alloc(200, 0x20)]);
    const res2 = await postForm(srv, docsUrl(), dm, {}, { field: 'file', data: broken, name: 'manual.pdf', type: 'application/pdf' });
    assert.equal(res2.status, 422, res2.text);
    assert.equal(res2.body.code, 'document_unreadable');
    assert.ok(!res2.text.toLowerCase().includes('exception'), 'nessun messaggio interno di pdf.js');
    assert.equal(await docCount(), 0);
  });

  test('testo oltre MAX_DOCUMENT_TEXT_MB -> 413 e nulla salvato (file e testo incollato)', async () => {
    const text = Buffer.from('Una riga di avventura.\n'.repeat(1200)); // ~27 KB
    const res = await postForm(srv, docsUrl(), dm, {}, { field: 'file', data: text, name: 'long.md' });
    assert.equal(res.status, 413);
    assert.equal(res.body.code, 'document_text_too_large');
    const pasted = await requestFrom(srv.baseUrl, docsUrl(), { method: 'POST', cookie: dm, body: { title: 'x', text: text.toString() } });
    assert.equal(pasted.status, 413);
    assert.equal(await docCount(), 0);
  });

  test('documento valido: la risposta non contiene il testo, solo id, titoli, dimensioni e conteggi', async () => {
    const marker = 'SEGRETO-DEL-CAPITOLO-42';
    const md = Buffer.from(`# Capitolo uno\n\n${marker} ${'testo '.repeat(200)}\n\n# Capitolo due\n\n${'altro '.repeat(200)}\n`);
    const res = await postForm(srv, docsUrl(), dm, {}, { field: 'file', data: md, name: 'avventura.md', type: 'text/markdown' });
    assert.equal(res.status, 200, res.text);
    assert.ok(!res.text.includes(marker), 'nessun testo nella risposta');
    const doc = res.body.document as { id: number; title: string; chunkCount: number; mimeType: string };
    assert.equal(doc.title, 'avventura');
    assert.equal(doc.mimeType, 'text/markdown');
    const chunks = res.body.chunks as Array<Record<string, unknown>>;
    assert.equal(chunks.length, doc.chunkCount);
    for (const c of chunks) {
      assert.deepEqual(Object.keys(c).sort(), ['chapterTitle', 'charCount', 'chunkIndex', 'id']);
    }
    // Il testo resta leggibile dove serve (Prep Studio).
    const full = await requestFrom(srv.baseUrl, `/api/prep/documents/${doc.id}/chunks`, { cookie: dm });
    assert.ok(JSON.stringify(full.body).includes(marker));
  });

  test('secondo caricamento in parallelo sulla stessa campagna -> 409', async () => {
    const boundary = '----lt-test-boundary';
    const head = Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="slow.txt"\r\nContent-Type: text/plain\r\n\r\n`
    );
    const tail = Buffer.from(`\r\n--${boundary}--\r\n`);
    const body = Buffer.from('Testo lento. '.repeat(100));
    const first = new Promise<{ status: number; text: string }>((resolve, reject) => {
      const req = http.request(new URL(docsUrl(), srv.baseUrl), {
        method: 'POST',
        headers: {
          Cookie: dm,
          'Content-Type': `multipart/form-data; boundary=${boundary}`,
          'Content-Length': String(head.length + body.length + tail.length),
        },
      });
      req.on('response', (res) => {
        let text = '';
        res.on('data', (c) => (text += c));
        res.on('end', () => resolve({ status: res.statusCode ?? 0, text }));
      });
      req.on('error', reject);
      req.write(head);
      req.write(body.subarray(0, 100));
      setTimeout(async () => {
        try {
          const second = await postForm(srv, docsUrl(), dm, {}, { field: 'file', data: Buffer.from('ciao'), name: 'b.txt' }, 'it');
          assert.equal(second.status, 409, second.text);
          assert.equal(second.body.code, 'document_busy');
          assert.match(String(second.body.error), /già in corso/);
          // Un'altra campagna non è bloccata.
          const other = await getFirstCampaignId(srv.baseUrl);
          const res3 = await requestFrom(srv.baseUrl, `/api/campaigns/${other}/prep/documents`, {
            method: 'POST',
            cookie: dm,
            body: { title: 'Note', text: 'Note brevi ma sufficienti per un capitolo di prova.' },
          });
          assert.equal(res3.status, 200);
        } catch (err) {
          reject(err);
          return;
        }
        req.write(body.subarray(100));
        req.end(tail);
      }, 400);
    });
    const res = await first;
    assert.equal(res.status, 200, res.text);
    // Dopo la fine del primo, il lucchetto è libero.
    const again = await requestFrom(srv.baseUrl, docsUrl(), { method: 'POST', cookie: dm, body: { title: 'Dopo', text: 'Ancora un breve appunto.' } });
    assert.equal(again.status, 200);
  });

  test('quota per campagna superata -> 413, documento non salvato', async () => {
    const before = await docCount();
    const chunk = Buffer.from('Paragrafo di prova per la quota.\n\n'.repeat(450)); // ~15 KB
    const ok = await postForm(srv, docsUrl(), dm, {}, { field: 'file', data: chunk, name: 'q1.txt' });
    assert.equal(ok.status, 200, ok.text);
    const over = await postForm(srv, docsUrl(), dm, {}, { field: 'file', data: chunk, name: 'q2.txt' }, 'it');
    assert.equal(over.status, 413, over.text);
    assert.equal(over.body.code, 'document_quota');
    assert.match(String(over.body.error), /spazio per i documenti/);
    assert.equal(await docCount(), before + 1);
  });

  test('file temporanei rimossi dopo successi ed errori', async () => {
    const left = fs.readdirSync(uploadTmp).filter((f) => f.startsWith('lt-doc-'));
    assert.deepEqual(left, []);
  });
});

describe('mappe, audio e STT (A5): tipo dal contenuto, estensione decisa dal server, id e slot', () => {
  let srv: TestServer;
  let whisper: CaptureServer;
  let dm: string;
  let campaignId: number;
  let locationId: number;

  before(async () => {
    whisper = await startCaptureServer({ status: 200, body: JSON.stringify({ text: 'Apro la porta della cripta.' }) });
    srv = await startServer({ AI_MODE: 'local', WHISPER_URL: whisper.url.replace(/\/v1$/, '') });
    dm = await loginDmLoopback(srv.baseUrl);
    campaignId = await getFirstCampaignId(srv.baseUrl);
    const state = (await requestFrom(srv.baseUrl, `/api/campaigns/${campaignId}/state?role=dm`, { cookie: dm })).body as {
      locations: Array<{ id: number }>;
    };
    locationId = state.locations[0].id;
  });
  after(async () => {
    await srv?.stop();
    await whisper?.close();
  });

  const mapUrl = () => `/api/locations/${locationId}/map-upload`;

  test('mappa: HTML, SVG e JS con nomi da immagine -> 415', async () => {
    for (const [data, name] of [
      [HTML, 'map.png'],
      [SVG, 'map.svg'],
      [JS, 'map.webp'],
      [HTML, 'map.html'],
    ] as const) {
      const res = await postForm(srv, mapUrl(), dm, {}, { field: 'image', data, name, type: 'image/png' });
      assert.equal(res.status, 415, `${name}: ${res.text}`);
      assert.equal(res.body.code, 'unsupported_type');
    }
    assert.deepEqual(
      fs.readdirSync(path.join(srv.tmpDir, 'generated')).filter((f) => f.startsWith('map_upload_')),
      [],
      'nessun file salvato'
    );
  });

  test('mappa: PNG, JPEG e WebP veri -> estensione scelta dal server (anche con nome .html)', async () => {
    for (const [data, name, ext] of [
      [PNG, 'evil.html', '.png'],
      [JPEG, 'photo.png', '.jpg'],
      [WEBP, 'map.gif', '.webp'],
    ] as const) {
      const res = await postForm(srv, mapUrl(), dm, {}, { field: 'image', data, name, type: 'text/html' });
      assert.equal(res.status, 200, res.text);
      const url = (res.body.location as { mapImageUrl: string }).mapImageUrl;
      assert.ok(url.endsWith(ext), url);
      const served = await fetch(`${srv.baseUrl}${url}`, { headers: { Cookie: dm } });
      assert.equal(served.status, 200);
      assert.equal(served.headers.get('content-security-policy'), MEDIA_CSP);
    }
  });

  test('mappa: id multipart non canonici -> 400', async () => {
    for (const [field, value] of [
      ['campaignId', '1e0'],
      ['characterId', '+1'],
      ['locationId', '0x1'],
    ]) {
      const res = await postForm(srv, mapUrl(), dm, { [field]: value }, { field: 'image', data: PNG, name: 'm.png' });
      assert.equal(res.status, 400, `${field}=${value}`);
      assert.equal(res.body.code, 'invalid_id');
    }
  });

  test('audio: HTML/SVG/JS con nomi audio -> 415; WAV, MP3, OGG veri -> accettati con l estensione del server', async () => {
    for (const [data, name] of [
      [HTML, 'boom.mp3'],
      [SVG, 'boom.ogg'],
      [JS, 'boom.wav'],
    ] as const) {
      const res = await postForm(srv, '/api/audio/upload', dm, { category: 'sfx', slot: 'boom' }, { field: 'file', data, name, type: 'audio/mpeg' });
      assert.equal(res.status, 415, name);
    }
    for (const [data, name, ext, slot] of [
      [WAV, 'boom.html', '.wav', 'thunder'],
      [MP3, 'track.wav', '.mp3', 'calm'],
      [OGG, 'rain.mp3', '.ogg', 'rain'],
    ] as const) {
      const category = slot === 'calm' ? 'music' : slot === 'rain' ? 'ambience' : 'sfx';
      const res = await postForm(srv, '/api/audio/upload', dm, { category, slot }, { field: 'file', data, name });
      assert.equal(res.status, 200, res.text);
      const lib = res.body as Record<string, Record<string, string>>;
      assert.equal(lib[category][slot], `/audio/${category}/${slot}${ext}`);
      const served = await fetch(`${srv.baseUrl}${lib[category][slot]}`, { headers: { Cookie: dm } });
      assert.equal(served.status, 200);
      assert.equal(served.headers.get('x-content-type-options'), 'nosniff');
      assert.equal(served.headers.get('content-security-policy'), MEDIA_CSP);
      assert.equal(served.headers.get('cross-origin-resource-policy'), 'same-origin');
    }
  });

  test('audio: categoria o slot non ammessi -> 400', async () => {
    for (const [category, slot] of [
      ['../sfx', 'boom'],
      ['sfx/..', 'boom'],
      ['videos', 'boom'],
      ['sfx', '../evil'],
      ['sfx', 'a.b'],
      ['sfx', 'a/b'],
      ['sfx', ''],
    ]) {
      const res = await postForm(srv, '/api/audio/upload', dm, { category, slot }, { field: 'file', data: WAV, name: 'x.wav' });
      assert.equal(res.status, 400, `${category}/${slot}`);
    }
    const bad = await requestFrom(srv.baseUrl, '/api/audio/sfx/a.b', { method: 'DELETE', cookie: dm });
    assert.equal(bad.status, 400);
  });

  test('STT: registrazione webm accettata e trascritta; HTML con nome .webm -> 415; oltre MAX_STT_MB -> 413', async () => {
    const ok = await postForm(srv, '/api/stt/transcribe', dm, { campaignId: String(campaignId), role: 'dm', speakerName: 'DM' }, {
      field: 'audio',
      data: WEBM,
      name: 'speech.webm',
      type: 'audio/webm;codecs=opus',
    });
    assert.equal(ok.status, 200, ok.text);
    assert.equal(ok.body.text, 'Apro la porta della cripta.');
    assert.ok(whisper.requests.some((r) => r.url.endsWith('/v1/audio/transcriptions')));
    const bad = await postForm(srv, '/api/stt/transcribe', dm, { campaignId: String(campaignId) }, { field: 'audio', data: HTML, name: 'speech.webm' });
    assert.equal(bad.status, 415);
    const big = await postForm(srv, '/api/stt/transcribe', dm, { campaignId: String(campaignId) }, {
      field: 'audio',
      data: Buffer.concat([WEBM, Buffer.alloc(16 * 1024 * 1024)]),
      name: 'speech.webm',
    });
    assert.equal(big.status, 413);
  });
});

describe('cartelle statiche e intestazioni dell app', () => {
  let srv: TestServer;
  let dm: string;
  const SHELL = '<!doctype html><html><head><script type="module" src="/assets/app.js"></script></head><body></body></html>';

  before(async () => {
    srv = await startServer(
      {},
      {
        beforeStart: (tmp) => {
          fs.mkdirSync(path.join(tmp, 'dist-client'), { recursive: true });
          fs.writeFileSync(path.join(tmp, 'dist-client', 'index.html'), SHELL);
        },
      }
    );
    dm = await loginDmLoopback(srv.baseUrl);
  });
  after(async () => {
    await srv?.stop();
  });

  test('app: CSP rigida e intestazioni di sicurezza sulla pagina', async () => {
    const res = await fetch(`${srv.baseUrl}/`);
    assert.equal(res.status, 200);
    assert.ok((await res.text()).includes('/assets/app.js'));
    const csp = res.headers.get('content-security-policy') ?? '';
    assert.ok(csp.includes("default-src 'self'"));
    assert.ok(csp.includes("script-src 'self'") && !/script-src[^;]*unsafe/.test(csp), csp);
    assert.ok(!csp.includes('unsafe-eval'));
    assert.ok(csp.includes('https://fonts.googleapis.com') && csp.includes('https://fonts.gstatic.com'));
    assert.ok(csp.includes(`ws://127.0.0.1:${srv.port}`));
    assert.ok(csp.includes("frame-ancestors 'none'") && csp.includes("base-uri 'self'") && csp.includes("form-action 'self'"));
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(res.headers.get('referrer-policy'), 'no-referrer');
    assert.equal(res.headers.get('x-frame-options'), 'DENY');
    assert.equal(res.headers.get('cross-origin-opener-policy'), 'same-origin');
    const pp = res.headers.get('permissions-policy') ?? '';
    assert.ok(pp.includes('microphone=(self)') && pp.includes('camera=()') && pp.includes('geolocation=()'), pp);
    const api = await fetch(`${srv.baseUrl}/api/campaigns`);
    assert.equal(api.headers.get('x-frame-options'), 'DENY');
  });

  test('/generated: intestazioni proprie, niente CSP dell app, .html/.js mai serviti', async () => {
    const gen = path.join(srv.tmpDir, 'generated');
    fs.writeFileSync(path.join(gen, 'ok.png'), PNG);
    fs.writeFileSync(path.join(gen, 'page.html'), HTML);
    fs.writeFileSync(path.join(gen, 'page.HTM'), HTML);
    fs.writeFileSync(path.join(gen, 'code.js'), JS);
    fs.writeFileSync(path.join(gen, 'data.xml'), '<x/>');
    fs.writeFileSync(path.join(gen, 'index.html'), HTML);
    fs.writeFileSync(path.join(gen, 'placeholder.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>');

    const ok = await fetch(`${srv.baseUrl}/generated/ok.png`, { headers: { Cookie: dm } });
    assert.equal(ok.status, 200);
    assert.equal(ok.headers.get('content-security-policy'), MEDIA_CSP);
    assert.equal(ok.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(ok.headers.get('cross-origin-resource-policy'), 'same-origin');

    for (const p of ['page.html', 'page.HTM', 'page%2Ehtml', 'code.js', 'data.xml', '', 'index.html']) {
      const res = await fetch(`${srv.baseUrl}/generated/${p}`, { headers: { Cookie: dm } });
      assert.notEqual(res.status, 200, p);
      assert.ok(!(await res.text()).includes('<script>'), p);
      assert.equal(res.headers.get('content-security-policy'), MEDIA_CSP, p);
    }
    const svg = await fetch(`${srv.baseUrl}/generated/placeholder.svg`, { headers: { Cookie: dm } });
    assert.equal(svg.status, 200);
    assert.match(svg.headers.get('content-type') ?? '', /^image\/svg\+xml/);

    const anon = await fetch(`${srv.baseUrl}/generated/ok.png`);
    assert.equal(anon.status, 401);
    assert.equal(anon.headers.get('content-security-policy'), MEDIA_CSP);
  });

  test('/audio e ritratto della Lobby: stesse intestazioni; il segnaposto SVG resta un immagine', async () => {
    fs.writeFileSync(path.join(srv.tmpDir, 'audio', 'sfx', 'boom.html'), HTML);
    const blocked = await fetch(`${srv.baseUrl}/audio/sfx/boom.html`, { headers: { Cookie: dm } });
    assert.equal(blocked.status, 404);
    assert.equal(blocked.headers.get('content-security-policy'), MEDIA_CSP);

    const campaignId = await getFirstCampaignId(srv.baseUrl);
    const lobby = (await (await fetch(`${srv.baseUrl}/api/campaigns`)).json()) as {
      campaigns: Array<{ id: number; characters: Array<{ id: number }> }>;
      aiCloudHosts: string[];
    };
    assert.deepEqual(lobby.aiCloudHosts, [], 'AI_MODE=none: niente avviso cloud');
    const pcId = lobby.campaigns.find((c) => c.id === campaignId)!.characters[0].id;
    const gen = await requestFrom(srv.baseUrl, `/api/campaigns/${campaignId}/visuals/portrait`, {
      method: 'POST',
      cookie: dm,
      body: { entityType: 'pc', entityId: pcId },
    });
    assert.equal(gen.status, 200, JSON.stringify(gen.body));
    const portrait = await fetch(`${srv.baseUrl}/api/lobby/portraits/${pcId}`);
    assert.equal(portrait.status, 200);
    assert.match(portrait.headers.get('content-type') ?? '', /^image\//);
    assert.equal(portrait.headers.get('content-security-policy'), MEDIA_CSP);
    assert.equal(portrait.headers.get('cross-origin-resource-policy'), 'same-origin');
  });
});

describe('cancellazione della cronologia (A8, B2)', () => {
  const PRIVATE_MARKER = 'MARCATORE-PRIVATO-Q7ZK41';
  let srv: TestServer;
  let whisper: CaptureServer;
  let dm: string;
  let A: number;
  let B: number;

  const state = async (id: number) =>
    (await requestFrom(srv.baseUrl, `/api/campaigns/${id}/state?role=dm`, { cookie: dm })).body as {
      messages: Array<{ source: string }>;
      characters: Array<{ id: number }>;
    };

  before(async () => {
    whisper = await startCaptureServer({ status: 200, body: JSON.stringify({ text: `Trascrizione di prova ${PRIVATE_MARKER}.` }) });
    srv = await startServer({
      AI_MODE: 'cloud',
      WHISPER_URL: whisper.url.replace(/\/v1$/, ''),
      CLOUD_LLM_BASE_URL: 'http://127.0.0.1:9/v1',
    });
    dm = await loginDmLoopback(srv.baseUrl);
    A = await getFirstCampaignId(srv.baseUrl);
    const created = await requestFrom(srv.baseUrl, '/api/campaigns', { method: 'POST', cookie: dm, body: { title: 'Tavolo B' } });
    B = (created.body.campaign as { id: number }).id;
    await requestFrom(srv.baseUrl, `/api/campaigns/${B}/characters`, { method: 'POST', cookie: dm, body: { name: 'Eroe B' } });
    // Una trascrizione vocale salvata in B (STT locale verso il server di cattura).
    await requestFrom(srv.baseUrl, '/api/ai/settings', { method: 'PUT', cookie: dm, body: { sttProvider: 'local' } });
    const stt = await postForm(srv, '/api/stt/transcribe', dm, { campaignId: String(B), role: 'dm' }, { field: 'audio', data: WEBM, name: 'speech.webm' });
    assert.equal(stt.status, 200, stt.text);
  });
  after(async () => {
    await srv?.stop();
    await whisper?.close();
  });

  test('avviso cloud: Lobby, giocatori e TV ricevono `custom` per un endpoint non noto, il DM il nome host (B1)', async () => {
    const lobby = (await (await fetch(`${srv.baseUrl}/api/campaigns`)).json()) as { aiCloudHosts: string[] };
    assert.deepEqual(lobby.aiCloudHosts, ['custom']);
    const code = await getJoinCode(srv.baseUrl, dm, B);
    const player = await joinTable(srv.baseUrl, { campaignId: B, joinCode: code, role: 'player' });
    const tv = await joinTable(srv.baseUrl, { campaignId: B, joinCode: code, role: 'tv' });
    for (const cookie of [player, tv]) {
      const settings = await requestFrom(srv.baseUrl, '/api/ai/settings', { cookie });
      assert.deepEqual(settings.body.cloudHosts, ['custom']);
      assert.ok(!JSON.stringify(settings.body).includes('127.0.0.1') && !JSON.stringify(settings.body).includes('http://'));
    }
    const dmSettings = await requestFrom(srv.baseUrl, '/api/ai/settings', { cookie: dm });
    assert.deepEqual(dmSettings.body.cloudHosts, ['127.0.0.1']);
  });

  test('solo il DM: giocatore e TV -> 403', async () => {
    const code = await getJoinCode(srv.baseUrl, dm, B);
    const pc = (await state(B)).characters[0].id;
    const player = await joinTable(srv.baseUrl, { campaignId: B, joinCode: code, role: 'player', characterId: pc });
    const tv = await joinTable(srv.baseUrl, { campaignId: B, joinCode: code, role: 'tv' });
    for (const cookie of [player, tv]) {
      const res = await requestFrom(srv.baseUrl, `/api/campaigns/${B}/sessions/clear-history`, { method: 'POST', cookie });
      assert.equal(res.status, 403);
    }
    const anon = await requestFrom(srv.baseUrl, `/api/campaigns/${B}/sessions/clear-history`, { method: 'POST' });
    assert.equal(anon.status, 401);
    assert.ok((await state(B)).messages.length > 0);
  });

  test('DM: cancella messaggi e trascrizioni della sola campagna indicata', async () => {
    const beforeB = await state(B);
    assert.ok(beforeB.messages.some((m) => m.source === 'voice'), 'c è una trascrizione');
    const beforeA = (await state(A)).messages.length;
    assert.ok(beforeA > 0);
    const res = await requestFrom(srv.baseUrl, `/api/campaigns/${B}/sessions/clear-history`, { method: 'POST', cookie: dm });
    assert.equal(res.status, 200);
    assert.equal(res.body.deleted, beforeB.messages.length);
    assert.equal((await state(B)).messages.length, 0);
    assert.equal((await state(A)).messages.length, beforeA, 'la campagna A non è toccata');
  });

  test('cancellazione fisica: il testo non resta né nel database né nel file -wal (B2)', async () => {
    const dbFile = path.join(srv.tmpDir, 'test.db');
    const fileHas = (file: string) => fs.existsSync(file) && fs.readFileSync(file).includes(PRIVATE_MARKER);
    // Una nuova trascrizione con il marcatore, poi la cancellazione.
    const stt = await postForm(srv, '/api/stt/transcribe', dm, { campaignId: String(B), role: 'dm' }, { field: 'audio', data: WEBM, name: 'speech.webm' });
    assert.equal(stt.status, 200, stt.text);
    assert.ok(fileHas(dbFile) || fileHas(`${dbFile}-wal`), 'prima della cancellazione il marcatore è nel database');
    const res = await requestFrom(srv.baseUrl, `/api/campaigns/${B}/sessions/clear-history`, { method: 'POST', cookie: dm });
    assert.equal(res.status, 200);
    assert.ok(Number(res.body.deleted) >= 1);
    assert.equal(fileHas(dbFile), false, 'marcatore ancora nel file del database');
    assert.equal(fileHas(`${dbFile}-wal`), false, 'marcatore ancora nel file -wal');
  });
});
