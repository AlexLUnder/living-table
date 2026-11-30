[English](README.md) | Italiano

# Living Table — Piattaforma D&D con AI Co-DM (Self-Hosted)

> **Sito di presentazione & Demo:** [alexlunder.github.io/living-table](https://alexlunder.github.io/living-table/) *(pubblicabile via GitHub Pages da `Settings → Pages → Branch: main → /docs`)*

> [!WARNING]
> **Pensato per reti private.** Living Table ha un controllo di accesso semplice (PIN del DM più un codice di accesso per campagna), ma non è irrobustito per internet aperta. Imposta `DM_PIN` (almeno 8 caratteri), usalo in LAN o in una tailnet privata e non pubblicare mai la porta senza un livello di accesso davanti. Dettagli in [SECURITY.md](SECURITY.md).

Piattaforma standalone multiplayer per giocare a D&D 5e al tavolo **in presenza (con Schermo TV e Smartphone)** o **da remoto**. Supporta 3 modalità intercambiabili dalla Lobby (**Configura AI**):
- **Locale (Ollama + FLUX):** 100% self-hosted su hardware locale (es. un mini-PC come server locale + un nodo GPU con arbitraggio VRAM).
- **Cloud BYOK (API Key):** usa **Google Gemini**, **OpenAI**, **Groq** o **OpenRouter** senza GPU locale.
- **Solo Tavolo (No-AI):** mappe tattiche, Nebbia di Guerra, TV, audio 4 canali, schede 5e e dadi senza nessuna API.

## Funzionalità complete (Sprints 1–6)
- **Lobby, Multi-Campagna & PIN DM:** selettore campagne, creazione campagne, protezione cabina DM con PIN opzionale, stato live dei 5 nodi AI.
- **DM Prep Studio (Pre-Campagna & Pre-Serata):**
  - Upload **PDF / Markdown / TXT** con chunking per capitoli e **Sourcebook RAG** in SQLite.
  - Estrattore AI sul modello grande (es. Qwen 27B): trasforma un capitolo in **Luoghi, NPC, Correlazioni, Bestiario, Oggetti/Indizi, Fili Narrativi e Scaletta Serata**.
  - **Scaletta Serata** (attiva scena, party e mostri in 1 click), **Bestiario Custom** (spawn diretto su mappa), **Oggetti/Loot** (assegna a PG o rivela indizi) e **Batch FLUX** pre-partita.
- **World Graph Deterministico (SQLite `node:sqlite`):** PG, NPC con segreti solo DM e attitudini, Relazioni interattive (`WorldGraphModal`), Taccuino privato DM, Backup JSON e Timeline Canonica con embeddings.
- **Fast Loop (modello locale piccolo, es. Gemma):** regia audio automatica, proposte di stato 1-click, Watchdog Coerenza PG.
- **AI Director (modello grande su un nodo GPU, es. Qwen 27B):** Sacred Rails, Tension Meter, Whisper Cards, **BLIND DROP** live, e **Session Recap** (*"Nelle puntate precedenti..."*).
- **Mappa Tattica 2D & Combattimento:** griglia configurabile, `Focus Mappa` (sidebars collassabili), token drag & drop con ritratti, **Fog of War**, Righello, Ping, **Template AoE** (Sfera/Cono/Linea), **Tracker Iniziativa** con rinforzi live e condizioni 5e.
- **Audio Acustico & TTS:** Web Audio a 3 layer + upload MP3/OGG dal browser; voci TTS locali (Piper/Speaches con fallback browser IT) per NPC, Blind Drop e Recap.
- **Chat, Sussurri & Scheda Giocabile:** `/r 1d20+5`, `/gm` (tiri segreti DM), `/w Nome` (sussurri privati), tiri caratteristica 1-click, Ispirazione, Slot Incantesimi e Riposo Breve/Lungo.
- **Smartphone e tablet:** i giocatori hanno un layout da telefono usabile con un pollice (schede Scheda, Tavolo, Chat & Dadi, Diario); sulla mappa tattica si trascina con un dito per spostarsi, si pizzica per lo zoom e si trascina il proprio token.

---

## Avvio rapido in sviluppo (locale)
```bash
cp .env.example .env
npm install
npm run dev
```

**Lingue:** l'interfaccia è disponibile in italiano e in inglese. Scegli la lingua dal selettore nella Lobby; di default viene usata quella del browser. Ogni campagna ha inoltre una propria lingua, che guida la narrazione AI, la trascrizione vocale (speech-to-text) e le voci sintetiche (text-to-speech).

## Deploy con Docker Compose
```bash
cp .env.example .env
# Imposta OLLAMA_HEAVY_URL e FLUX_HTTP_URL sull'indirizzo del tuo nodo GPU
docker compose up -d --build
```
Il microfono richiede HTTPS. Dentro la tua tailnet usa **Tailscale Serve** (non Tailscale Funnel, che pubblica su internet). Un Cloudflare Tunnel o qualsiasi reverse proxy pubblico va usato solo con un livello di accesso davanti (es. Cloudflare Access). Mai esporre la porta `3001` in chiaro su internet.

**Nodo GPU condiviso con altri programmi:** Living Table non scarica mai un modello e non interrompe un lavoro di immagini che un altro programma sta eseguendo sul nodo GPU (il worker immagini risponde `busy`, Ollama ha caricato un modello non suo, oppure un servizio è raggiungibile ma non risponde). Durante la sessione dal vivo le chiamate dell'AI Director passano subito al modello veloce locale e le immagini al segnaposto, e il pannello DM lo segnala. I lavori del Prep Studio restano in coda finché la GPU non si libera, mostrano il tempo di attesa e il DM può annullarli. `GPU_BATCH_MAX_WAIT_MIN` (predefinito `0` = attesa senza limite) fissa l'attesa massima, oltre la quale il lavoro di preparazione si ferma con un errore.

---

## Sicurezza e privacy
- **Controllo di accesso:** il DM entra con il `DM_PIN` globale (almeno 8 caratteri; un valore più corto viene ignorato). Senza `DM_PIN` la cabina DM si apre solo dal computer che esegue il server. Giocatori e schermo TV entrano in una campagna con il suo **codice di accesso**, che il DM può copiare (con i link di invito già pronti) e rigenerare dalla vista DM. I ruoli li decide il server tramite un cookie di sessione firmato e HttpOnly, non il browser.
- **PIN di campagna:** una campagna può avere anche un proprio PIN DM, un secondo lucchetto che il DM deve sbloccare prima di gestirla.
- **Dietro un proxy:** con Tailscale Serve o un qualsiasi reverse proxy sulla stessa macchina imposta `TRUST_PROXY=loopback`, altrimenti tutti i giocatori sembrano lo stesso indirizzo e i PIN o codici sbagliati di una persona possono bloccare tutti.
- **Tunnel e proxy:** quando raggiungi il server attraverso un qualsiasi tunnel o proxy (inoltro di porte SSH, Tailscale Serve, un reverse proxy, un Cloudflare Tunnel), imposta sempre `DM_PIN`. Senza, l'accesso DM senza PIN accetta solo richieste indirizzate a `localhost`, `127.0.0.1` o `[::1]`; `ALLOWED_HOSTS` (nomi host separati da virgole) aggiunge altri nomi di questa macchina.
- **Far uscire le persone:** «Fai uscire tutti» nel pannello *Accesso al tavolo* del DM chiude tutte le sessioni di giocatori e TV di quella campagna (dovranno reinserire il codice di accesso); cambiare `DM_PIN` e riavviare fa uscire tutti i DM.
- **Rete:** le richieste da altre origini vengono rifiutate (imposta `ALLOWED_ORIGINS` solo per configurazioni particolari); `HOST` sceglie l'indirizzo di ascolto. Living Table resta pensato per reti private: non è irrobustito per internet aperta, quindi non pubblicare mai la porta senza un livello di accesso davanti (es. Tailscale Serve nella tua tailnet, o Cloudflare Access davanti a un tunnel).
- **Indirizzo pubblicato da Docker:** `docker-compose.yml` pubblica la porta `3001` su tutte le interfacce. Imposta `LT_PUBLISH=127.0.0.1` quando tutto passa da un reverse proxy (o da Tailscale Serve) sulla stessa macchina.
- **Dati conservati in locale:** messaggi di chat e trascrizioni vocali restano nel database SQLite locale finché il DM non li elimina con **Cancella cronologia sessione** (vista DM, pannello *Accesso al tavolo*), che cancella chat e trascrizioni di quella campagna per tutti, comprese le copie rimaste nei file del database (cancellazione sicura di SQLite e checkpoint del WAL). Restano i riepiloghi delle sessioni e gli eventi della Timeline Canonica, che l'AI può aver ricavato dalla chat, oltre a personaggi, mappe, note e documenti. L'audio del microfono non viene mai salvato: resta in memoria solo il tempo della trascrizione. Mappe e audio caricati, immagini generate e audio della narrazione sono file in `data/generated` e nella cartella audio.
- **Caricamenti:** i documenti sono accettati solo come PDF, testo semplice o Markdown, le mappe solo come PNG, JPEG o WebP, l'audio solo come MP3, OGG, WAV, WebM o M4A. Il tipo viene controllato dal contenuto del file, non dal nome, e l'estensione salvata la sceglie il server. Limiti (in MB, nel `.env`): `MAX_DOCUMENT_MB` (50) per documento, `MAX_DOCUMENT_TEXT_MB` (5) di testo estratto, `MAX_CAMPAIGN_DOCUMENTS_MB` (50) di testo dei documenti salvato per campagna, `MAX_IMAGE_MB` (20), `MAX_AUDIO_MB` (30), `MAX_STT_MB` (15) per frammento vocale, `MAX_UPLOADS_TOTAL_MB` (2000) per l'insieme di mappe caricate, audio della libreria e immagini estratte dai PDF (mappe e immagini dei PDF si riconoscono dal prefisso del nome; la cartella audio conta per intero). I documenti vengono letti in un processo separato, fermato se dura più di `PDF_PARSE_TIMEOUT_S` (60 secondi) o usa più di `PDF_PARSE_MAX_MB` (512) di memoria: un PDF costruito ad arte non può esaurire la RAM del server. Si elabora un solo documento alla volta in tutto il server.
- **Intestazioni delle risposte:** ogni pagina viene servita con una Content-Security-Policy rigida (script solo dal server stesso, font da Google Fonts), `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer` e una `Permissions-Policy` che consente all'app solo microfono, schermo intero, riproduzione automatica e appunti. I file sotto `/generated` e `/audio` hanno una policy in sandbox e non vengono mai serviti come pagine web o script.
- **Modalità Cloud BYOK o ibrida:** testo di gioco, audio del microfono (speech-to-text) e immagini vengono inviati al provider che configuri. La Lobby mostra ai giocatori un avviso con il nome del provider prima che entrino (Google Gemini, OpenAI, Groq o OpenRouter; qualunque altro indirizzo compare solo come «un endpoint cloud personalizzato configurato dal tuo DM», mai con il suo nome host).
- **Chiavi API in chiaro:** le chiavi cloud inserite in "Configura AI" sono salvate in chiaro nel file SQLite sotto `data/`. Proteggi quella cartella e i suoi backup.
- **Worker FLUX:** il worker opzionale in `flux-worker/` accetta un token condiviso: imposta lo stesso `FLUX_WORKER_TOKEN` sul worker e nel `.env` di Living Table. Collegalo all'indirizzo della tua rete privata con `FLUX_BIND` e tienilo lontano da internet. Per impostazione predefinita ascolta su tutte le interfacce (`0.0.0.0`), perché di solito gira su un'altra macchina: senza token e su un indirizzo non locale scrive un avviso ben visibile all'avvio. Il corpo delle richieste è limitato da `FLUX_MAX_BODY_MB` (64) e le immagini di riferimento a 40 megapixel.

## Licenza e crediti
- Codice rilasciato con licenza MIT: vedi [LICENSE](LICENSE).
- Living Table è un progetto indipendente, non affiliato, approvato o sponsorizzato da Wizards of the Coast. Dungeons & Dragons e D&D sono marchi di Wizards of the Coast LLC, citati qui solo per descrivere la compatibilità con le regole della quinta edizione.
- La campagna demo mostrata in screenshot e video, "Le Ombre di Valdris", è una campagna originale inclusa nell'app.
