import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import { heavyPdf, textPdf } from './pdfFixtures.ts';
import { getFirstCampaignId, loginDmLoopback, requestFrom, startServer, type TestServer } from './helpers.ts';

type Json = Record<string, unknown>;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const hasProc = fs.existsSync('/proc/self/status');

async function postFile(
  srv: TestServer,
  urlPath: string,
  cookie: string,
  file: { data: Buffer; name: string; type?: string },
  opts: { lang?: string; signal?: AbortSignal; fields?: Record<string, string> } = {}
): Promise<{ status: number; body: Json; text: string }> {
  const form = new FormData();
  for (const [k, v] of Object.entries(opts.fields ?? {})) form.append(k, v);
  form.append('file', new Blob([new Uint8Array(file.data)], { type: file.type ?? 'application/octet-stream' }), file.name);
  const res = await fetch(`${srv.baseUrl}${urlPath}`, {
    method: 'POST',
    headers: { Cookie: cookie, 'Accept-Language': opts.lang ?? 'en' },
    body: form,
    signal: opts.signal,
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

/** Memoria residente di un processo (Linux). */
function rssOf(pid: number): number {
  const m = /^VmRSS:\s+(\d+)\s+kB/m.exec(fs.readFileSync(`/proc/${pid}/status`, 'utf8'));
  return m ? Number(m[1]) * 1024 : 0;
}

/**
 * PID dei processi di analisi figli diretti di `pid` (Linux, da /proc/<n>/stat e cmdline). Solo quelli
 * del worker: con tsx il server ha anche il processo di servizio di esbuild.
 */
function childrenOf(pid: number): number[] {
  const out: number[] = [];
  for (const name of fs.readdirSync('/proc')) {
    if (!/^\d+$/.test(name)) continue;
    try {
      const stat = fs.readFileSync(`/proc/${name}/stat`, 'utf8');
      const fields = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
      if (Number(fields[1]) !== pid) continue;
      if (fs.readFileSync(`/proc/${name}/cmdline`, 'utf8').includes('docParseWorker')) out.push(Number(name));
    } catch {
      // processo già terminato
    }
  }
  return out;
}

async function newCampaign(srv: TestServer, dm: string, title: string): Promise<number> {
  const created = await requestFrom(srv.baseUrl, '/api/campaigns', { method: 'POST', cookie: dm, body: { title } });
  return (created.body.campaign as { id: number }).id;
}

const docsUrl = (campaignId: number) => `/api/campaigns/${campaignId}/prep/documents`;

async function docCount(srv: TestServer, dm: string, campaignId: number): Promise<number> {
  const state = await requestFrom(srv.baseUrl, `/api/campaigns/${campaignId}/state?role=dm`, { cookie: dm });
  return (state.body.sourceDocuments as unknown[]).length;
}

function leftoverTemp(uploadTmp: string): string[] {
  return fs.readdirSync(uploadTmp).filter((f) => f.startsWith('lt-doc-'));
}

function generatedPdfImages(srv: TestServer): string[] {
  return fs.readdirSync(path.join(srv.tmpDir, 'generated')).filter((f) => f.startsWith('pdf_'));
}

const tmpEnv = {
  beforeStart: (tmp: string) => fs.mkdirSync(path.join(tmp, 'upload-tmp')),
  envFor: (tmp: string) => ({ TMPDIR: path.join(tmp, 'upload-tmp') }),
};

describe('documenti analizzati in un processo figlio con limite di memoria (M1)', () => {
  let srv: TestServer;
  let dm: string;
  let campaignId: number;
  let uploadTmp: string;

  before(async () => {
    // Limite basso apposta: un PDF normale resta sotto (~90 MB), quello "pesante" lo supera presto.
    srv = await startServer({ PDF_PARSE_MAX_MB: '160', MAX_DOCUMENT_MB: '2' }, tmpEnv);
    uploadTmp = path.join(srv.tmpDir, 'upload-tmp');
    dm = await loginDmLoopback(srv.baseUrl);
    campaignId = await newCampaign(srv, dm, 'Processo figlio');
  });
  after(async () => {
    await srv?.stop();
  });

  test('PDF piccolo con testo e immagine: importato tramite il processo figlio', async () => {
    const pdf = textPdf(['Capitolo uno', 'MARCATORE-PDF-NEL-FIGLIO la cripta si apre nella notte.'], { width: 300, height: 220 });
    const res = await postFile(srv, docsUrl(campaignId), dm, { data: pdf, name: 'manuale.pdf', type: 'application/pdf' });
    assert.equal(res.status, 200, res.text);
    const doc = res.body.document as { id: number; mimeType: string; extractedImages?: Array<{ url: string }> };
    assert.equal(doc.mimeType, 'application/pdf');
    const full = await requestFrom(srv.baseUrl, `/api/prep/documents/${doc.id}/chunks`, { cookie: dm });
    assert.ok(JSON.stringify(full.body).includes('MARCATORE-PDF-NEL-FIGLIO'));
    // L'immagine estratta è passata dalla cartella temporanea a /generated ed è servita.
    const images = generatedPdfImages(srv);
    assert.equal(images.length, 1, String(images));
    const served = await fetch(`${srv.baseUrl}/generated/${images[0]}`, { headers: { Cookie: dm } });
    assert.equal(served.status, 200);
    assert.deepEqual(leftoverTemp(uploadTmp), []);
  });

  test('file di testo: importato tramite il processo figlio', async () => {
    const res = await postFile(srv, docsUrl(campaignId), dm, {
      data: Buffer.from('# Appunti\n\nLa locanda del ponte ha tre stanze libere e un oste sospettoso.\n'),
      name: 'appunti.md',
    });
    assert.equal(res.status, 200, res.text);
    assert.equal((res.body.document as { mimeType: string }).mimeType, 'text/markdown');
  });

  test('PDF piccolo che si espande troppo: 413 localizzato, figlio ucciso, server leggero, nulla salvato', async (t) => {
    if (!hasProc) {
      t.skip('serve /proc (Linux)');
      return;
    }
    // ~80 KB sul disco, 80 MB di flusso espanso: senza limite il figlio arriverebbe a ~270 MB.
    const pdf = await heavyPdf(80);
    assert.ok(pdf.length < 200 * 1024, String(pdf.length));
    const before = await docCount(srv, dm, campaignId);
    const imagesBefore = generatedPdfImages(srv).length;
    const serverPid = srv.child.pid!;
    const baseRss = rssOf(serverPid);
    let peakRss = baseRss;
    const childPids = new Set<number>();
    let sampling = true;
    const sampler = (async () => {
      while (sampling) {
        peakRss = Math.max(peakRss, rssOf(serverPid));
        for (const pid of childrenOf(serverPid)) childPids.add(pid);
        await sleep(25);
      }
    })();
    const res = await postFile(srv, docsUrl(campaignId), dm, { data: pdf, name: 'bomba.pdf', type: 'application/pdf' }, { lang: 'it' });
    sampling = false;
    await sampler;

    t.diagnostic(`RSS del server: +${Math.round((peakRss - baseRss) / 1048576)} MB; figli visti: ${childPids.size}`);
    assert.ok(srv.output().includes('memoria'), 'fermato dal controllo della memoria');
    assert.equal(res.status, 413, res.text);
    assert.equal(res.body.code, 'document_too_heavy');
    assert.match(String(res.body.error), /troppa memoria.*160 MB/);
    assert.ok(peakRss - baseRss < 150 * 1024 * 1024, `RSS del server cresciuto di ${Math.round((peakRss - baseRss) / 1048576)} MB`);
    assert.ok(childPids.size >= 1, 'il processo figlio è stato visto');
    // Il figlio non c'è più (la risposta arriva solo dopo la sua uscita).
    for (const pid of childPids) assert.equal(fs.existsSync(`/proc/${pid}`), false, `processo ${pid} ancora vivo`);
    assert.deepEqual(childrenOf(serverPid), []);
    assert.equal(await docCount(srv, dm, campaignId), before);
    assert.equal(generatedPdfImages(srv).length, imagesBefore);
    assert.deepEqual(leftoverTemp(uploadTmp), []);
    // Il server risponde ancora e accetta un altro documento.
    const ok = await postFile(srv, docsUrl(campaignId), dm, { data: Buffer.from('Dopo la bomba, una nota breve.'), name: 'dopo.txt' });
    assert.equal(ok.status, 200, ok.text);
  });
});

describe('analisi lenta: un solo documento alla volta per tutto il server, timeout (M1)', () => {
  let srv: TestServer;
  let dm: string;
  let A: number;
  let B: number;
  let uploadTmp: string;

  before(async () => {
    // LT_TEST_DOC_PARSE_DELAY_MS: ritardo solo per i test, letto dal processo figlio (docParseWorker.ts).
    srv = await startServer({ LT_TEST_DOC_PARSE_DELAY_MS: '2500', PDF_PARSE_TIMEOUT_S: '20' }, tmpEnv);
    uploadTmp = path.join(srv.tmpDir, 'upload-tmp');
    dm = await loginDmLoopback(srv.baseUrl);
    A = await newCampaign(srv, dm, 'Campagna A');
    B = await newCampaign(srv, dm, 'Campagna B');
  });
  after(async () => {
    await srv?.stop();
  });

  test('due caricamenti su campagne diverse: il secondo -> 409; il blocco resta dopo la chiusura della risposta', async () => {
    const note = (s: string) => ({ data: Buffer.from(`Appunti della campagna ${s}: la torre crolla all'alba.`), name: `${s}.txt` });
    // Il primo caricamento viene abbandonato dal client mentre il figlio sta ancora lavorando.
    const controller = new AbortController();
    const first = postFile(srv, docsUrl(A), dm, note('A'), { signal: controller.signal }).catch((err: Error) => err);
    await sleep(600);
    const second = await postFile(srv, docsUrl(B), dm, note('B'), { lang: 'it' });
    assert.equal(second.status, 409, second.text);
    assert.equal(second.body.code, 'document_busy');
    assert.match(String(second.body.error), /già in corso/);
    controller.abort();
    assert.ok((await first) instanceof Error, 'risposta chiusa dal client');
    await sleep(300);
    const afterClose = await postFile(srv, docsUrl(B), dm, note('B'));
    assert.equal(afterClose.status, 409, 'analisi ancora in corso: il blocco non si libera alla chiusura della risposta');
    // Il testo incollato non avvia analisi e non aspetta.
    const pasted = await requestFrom(srv.baseUrl, docsUrl(B), { method: 'POST', cookie: dm, body: { title: 'Nota', text: 'Una nota incollata.' } });
    assert.equal(pasted.status, 200);
    // Finita l'analisi (e salvato il documento di A), il blocco è libero.
    let status = 0;
    for (let i = 0; i < 40 && status !== 200; i++) {
      await sleep(250);
      if ((await docCount(srv, dm, A)) === 0) continue;
      status = (await postFile(srv, docsUrl(B), dm, note('B'))).status;
    }
    assert.equal(status, 200);
    assert.equal(await docCount(srv, dm, A), 1, 'il documento abbandonato dal client è stato comunque completato');
    assert.deepEqual(childrenOf(srv.child.pid!), []);
    assert.deepEqual(leftoverTemp(uploadTmp), []);
  });

  test('la campagna di partenza non conta: anche un secondo caricamento sulla stessa campagna -> 409', async () => {
    const first = postFile(srv, docsUrl(A), dm, { data: Buffer.from('Primo.'), name: 'uno.txt' });
    await sleep(500);
    const again = await postFile(srv, docsUrl(A), dm, { data: Buffer.from('Secondo.'), name: 'due.txt' });
    assert.equal(again.status, 409);
    assert.equal((await first).status, 200);
  });
});

describe('analisi oltre PDF_PARSE_TIMEOUT_S (M1)', () => {
  let srv: TestServer;
  let dm: string;
  let campaignId: number;
  let uploadTmp: string;

  before(async () => {
    srv = await startServer({ LT_TEST_DOC_PARSE_DELAY_MS: '10000', PDF_PARSE_TIMEOUT_S: '1' }, tmpEnv);
    uploadTmp = path.join(srv.tmpDir, 'upload-tmp');
    dm = await loginDmLoopback(srv.baseUrl);
    campaignId = await getFirstCampaignId(srv.baseUrl);
  });
  after(async () => {
    await srv?.stop();
  });

  test('timeout: 422 localizzato, figlio ucciso, nulla salvato, file temporanei rimossi', async () => {
    const before = await docCount(srv, dm, campaignId);
    const started = Date.now();
    const res = await postFile(srv, docsUrl(campaignId), dm, { data: textPdf(['Lento']), name: 'lento.pdf' }, { lang: 'it' });
    assert.equal(res.status, 422, res.text);
    assert.equal(res.body.code, 'document_timeout');
    assert.match(String(res.body.error), /troppo tempo.*1 secondi/);
    assert.ok(Date.now() - started < 8000, 'non aspetta la fine del ritardo');
    if (hasProc) assert.deepEqual(childrenOf(srv.child.pid!), []);
    assert.equal(await docCount(srv, dm, campaignId), before);
    assert.deepEqual(leftoverTemp(uploadTmp), []);
    const en = await postFile(srv, docsUrl(campaignId), dm, { data: Buffer.from('Ancora lento.'), name: 'lento.txt' });
    assert.equal(en.status, 422);
    assert.match(String(en.body.error), /took too long/);
  });
});

describe('quote dei file: immagini dei PDF dopo la quota, totale dei caricamenti (B3)', () => {
  let srv: TestServer;
  let dm: string;
  let campaignId: number;
  let locationId: number;
  let uploadTmp: string;
  const imagePdf = (label: string) =>
    // ~1 KB di testo e un'immagine casuale 300x220 (~200 KB di PNG).
    textPdf([`Tavola ${label}`, ...Array.from({ length: 20 }, (_, i) => `Riga ${i}: una mappa disegnata a mano dal cartografo.`)], {
      width: 300,
      height: 220,
    });

  before(async () => {
    // ~100 KB per tutti i file caricati; ~6 KB di testo dei documenti per campagna.
    srv = await startServer({ MAX_UPLOADS_TOTAL_MB: '0.1', MAX_CAMPAIGN_DOCUMENTS_MB: '0.006' }, tmpEnv);
    uploadTmp = path.join(srv.tmpDir, 'upload-tmp');
    dm = await loginDmLoopback(srv.baseUrl);
    campaignId = await newCampaign(srv, dm, 'Quote');
    const state = (await requestFrom(srv.baseUrl, `/api/campaigns/${campaignId}/state?role=dm`, { cookie: dm })).body as {
      locations: Array<{ id: number }>;
    };
    locationId = state.locations[0].id;
  });
  after(async () => {
    await srv?.stop();
  });

  test('quota dei documenti superata: 413 prima di estrarre le immagini, nessun file orfano', async () => {
    const fill = await requestFrom(srv.baseUrl, docsUrl(campaignId), {
      method: 'POST',
      cookie: dm,
      body: { title: 'Riempitivo', text: 'Paragrafo di prova per la quota.\n\n'.repeat(170) },
    });
    assert.equal(fill.status, 200, JSON.stringify(fill.body));
    const res = await postFile(srv, docsUrl(campaignId), dm, { data: imagePdf('uno'), name: 'tavola.pdf' }, { lang: 'it' });
    assert.equal(res.status, 413, res.text);
    assert.equal(res.body.code, 'document_quota');
    assert.deepEqual(generatedPdfImages(srv), []);
    assert.deepEqual(leftoverTemp(uploadTmp), []);
  });

  test('immagini dei PDF oltre MAX_UPLOADS_TOTAL_MB: 413 localizzato, nulla salvato', async () => {
    const other = await newCampaign(srv, dm, 'Quote immagini');
    // Immagine casuale 300x220: ~200 KB di PNG, oltre il totale di ~100 KB.
    const res = await postFile(srv, docsUrl(other), dm, { data: imagePdf('due'), name: 'tavola.pdf' }, { lang: 'it' });
    assert.equal(res.status, 413, res.text);
    assert.equal(res.body.code, 'uploads_quota');
    assert.match(String(res.body.error), /file caricati.*0\.1 MB/);
    assert.equal(await docCount(srv, dm, other), 0);
    assert.deepEqual(generatedPdfImages(srv), []);
    assert.deepEqual(leftoverTemp(uploadTmp), []);
  });

  test('mappe e audio oltre MAX_UPLOADS_TOTAL_MB: 413 localizzato', async () => {
    const PNG = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
      'base64'
    );
    const mapForm = (data: Buffer) => {
      const form = new FormData();
      form.append('image', new Blob([new Uint8Array(data)], { type: 'image/png' }), 'map.png');
      return form;
    };
    const small = await fetch(`${srv.baseUrl}/api/locations/${locationId}/map-upload`, { method: 'POST', headers: { Cookie: dm }, body: mapForm(PNG) });
    assert.equal(small.status, 200);
    const big = await fetch(`${srv.baseUrl}/api/locations/${locationId}/map-upload`, {
      method: 'POST',
      headers: { Cookie: dm, 'Accept-Language': 'en' },
      body: mapForm(Buffer.concat([PNG, Buffer.alloc(120 * 1024)])),
    });
    assert.equal(big.status, 413);
    const bigBody = (await big.json()) as Json;
    assert.equal(bigBody.code, 'uploads_quota');
    assert.match(String(bigBody.error), /Storage for uploaded files is full/);
    const maps = fs.readdirSync(path.join(srv.tmpDir, 'generated')).filter((f) => f.startsWith('map_upload_'));
    assert.equal(maps.length, 1, 'solo la mappa piccola');

    const wav = (pad: number) => {
      const body = Buffer.concat([Buffer.from('fmt ', 'latin1'), Buffer.alloc(40 + pad, 0)]);
      const size = Buffer.alloc(4);
      size.writeUInt32LE(4 + body.length);
      return Buffer.concat([Buffer.from('RIFF', 'latin1'), size, Buffer.from('WAVE', 'latin1'), body]);
    };
    const audio = (data: Buffer, slot: string) =>
      postFile(srv, '/api/audio/upload', dm, { data, name: 'x.wav' }, { fields: { category: 'sfx', slot }, lang: 'it' });
    assert.equal((await audio(wav(0), 'tuono')).status, 200);
    // Sostituire lo stesso slot con un file di dimensione simile resta possibile.
    assert.equal((await audio(wav(10), 'tuono')).status, 200);
    const over = await audio(wav(120 * 1024), 'pioggia');
    assert.equal(over.status, 413);
    assert.equal(over.body.code, 'uploads_quota');
    assert.ok(!fs.existsSync(path.join(srv.tmpDir, 'audio', 'sfx', 'pioggia.wav')));
  });
});
