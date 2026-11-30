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
- **Controllo di accesso:** il DM entra con il `DM_PIN` globale (almeno 8 caratteri; un valore più corto viene ignorato). Senza `DM_PIN` la cabina DM si apre solo dal computer che esegue il server. Giocatori e schermo TV entrano in una campagna con il suo **codice di accesso**, che il DM può copiare (con i link di invito già pronti), condividere come **QR code** e rigenerare dalla vista DM. I ruoli li decide il server tramite un cookie di sessione firmato e HttpOnly, non il browser.
- **PIN di campagna:** una campagna può avere anche un proprio PIN DM, un secondo lucchetto che il DM deve sbloccare prima di gestirla.
- **Dietro un proxy:** con Tailscale Serve o un qualsiasi reverse proxy sulla stessa macchina imposta `TRUST_PROXY=loopback`, altrimenti tutti i giocatori sembrano lo stesso indirizzo e i PIN o codici sbagliati di una persona possono bloccare tutti.
- **Tunnel e proxy:** quando raggiungi il server attraverso un qualsiasi tunnel o proxy (inoltro di porte SSH, Tailscale Serve, un reverse proxy, un Cloudflare Tunnel), imposta sempre `DM_PIN`. Senza, l'accesso DM senza PIN accetta solo richieste indirizzate a `localhost`, `127.0.0.1` o `[::1]`; `ALLOWED_HOSTS` (nomi host separati da virgole) aggiunge altri nomi di questa macchina.
- **Far uscire le persone:** «Fai uscire tutti» nel pannello *Accesso al tavolo* del DM chiude tutte le sessioni di giocatori e TV di quella campagna (dovranno reinserire il codice di accesso); cambiare `DM_PIN` e riavviare fa uscire tutti i DM.
- **Rete:** le richieste da altre origini vengono rifiutate (imposta `ALLOWED_ORIGINS` solo per configurazioni particolari); `HOST` sceglie l'indirizzo di ascolto. Living Table resta pensato per reti private: non è irrobustito per internet aperta, quindi non pubblicare mai la porta senza un livello di accesso davanti (es. Tailscale Serve nella tua tailnet, o Cloudflare Access davanti a un tunnel).
- **Indirizzo pubblicato da Docker:** per impostazione predefinita `docker-compose.yml` pubblica la porta `3001` solo su `127.0.0.1` (`LT_PUBLISH`), che è quello che serve dietro Tailscale Serve o un reverse proxy locale. Per aprirla alla rete di casa imposta `LT_PUBLISH` sull'IP di questa macchina nella rete di casa, mai `0.0.0.0` su una macchina esposta a internet. Con `network_mode: host` la sezione `ports:` viene ignorata e l'ascolto lo decide `HOST`.
- **QR code d'invito:** il pannello *Accesso al tavolo* mostra il QR code del link d'invito dei giocatori e quello del link TV; **Mostra QR sulla TV** porta sulla TV un grande QR code per i giocatori (con il titolo della campagna e «Inquadra per entrare») finché il DM non lo nasconde o qualcuno tocca lo schermo. I QR code vengono disegnati nel browser: nessun servizio esterno. Per impostazione predefinita puntano all'indirizzo che il DM sta usando; con `INVITE_BASE_URLS` (separati da virgole, solo schema, host e porta, es. `https://tavolo.tua-tailnet.ts.net,http://192.168.1.20:3001`) il DM può sceglierne un altro, etichettato *Tailscale*, *Wi-Fi di casa* o con il nome dell'host. Una TV entrata da casa senza codice non riceve mai il codice di accesso: il suo QR mostra il link semplice della campagna (senza codice) su un indirizzo di casa: quello scelto dal DM se è di casa, altrimenti il primo indirizzo di casa di `INVITE_BASE_URLS`, altrimenti l'indirizzo con cui è collegata la TV stessa (nessun QR se è solo `localhost`). I giocatori sul Wi-Fi di casa entrano da lì senza codice.
- **Entrare da casa senza codice (spento di default):** se imposti `TRUSTED_LAN_CIDRS` (per esempio `192.168.1.0/24`: solo intervalli IPv4 privati, `/16` o più stretti), il DM può attivare **Aperta in casa** per una campagna in *Accesso al tavolo*. Da quel momento **chiunque sia sul Wi-Fi di casa può entrare in quella campagna come giocatore o come TV senza codice, leggere la chat e le trascrizioni vocali e giocare con qualsiasi personaggio.** Metti gli ospiti su una rete ospiti separata (fuori da `TRUSTED_LAN_CIDRS`) e aggiungi il router a `LAN_EXCLUDE_IPS`. Cosa controlla il server:
  - conta solo l'indirizzo reale della connessione: le richieste passate da un proxy (`X-Forwarded-For`, `Forwarded`, `X-Real-IP`), dal loopback (Tailscale Serve) o da un indirizzo di `TRUST_PROXY` chiedono sempre il codice;
  - l'intestazione `Host` deve essere uno dei nomi o indirizzi di questa macchina (`localhost`, gli indirizzi di `HOST`, `ALLOWED_HOSTS`, gli host di `INVITE_BASE_URLS`) e l'`Origin`, se c'è, deve corrispondere;
  - `HOST` deve elencare indirizzi espliciti, es. `HOST=127.0.0.1,192.168.1.20` (loopback per Tailscale Serve più l'IP nella rete di casa): con `0.0.0.0`, `::` o `HOST` vuoto il server non parte. In Docker funziona solo con `network_mode: host` (con la rete bridge tutti i client sembrano il gateway di Docker);
  - queste sessioni durano 12 ore, funzionano solo dalla rete di casa e finiscono subito quando il DM spegne l'opzione, usa **Fai uscire tutti**, o cambiano `TRUSTED_LAN_CIDRS`/`LAN_EXCLUDE_IPS`. Non possono mai diventare DM: il DM ha sempre bisogno del PIN;
  - quando il DM spegne l'opzione, l'app propone (e consiglia) di generare anche un nuovo codice e far uscire tutti con lo stesso clic, così smette di valere anche un codice preso mentre il tavolo era aperto in casa;
  - assicurati che nessun port forwarding o regola UPnP del router esponga la porta su internet.
- **Voce sulla rete di casa:** i browser permettono il microfono solo in HTTPS (o su `localhost`), quindi in `http://192.168.x.y` semplice i giocatori entrano e giocano ma non parlano. Per la voce collegati tramite Tailscale (Tailscale Serve offre HTTPS).
- **Limiti di frequenza:** i giocatori di una campagna condividono un unico conto di `RATE_PORTRAITS_PER_HOUR` (12) ritratti all'ora e `RATE_STT_CHUNKS_PER_10MIN` (240) frammenti vocali ogni 10 minuti; la TV ha un conto suo della stessa misura, e i dispositivi entrati da casa senza codice sono limitati anche uno per uno. Cambiare o creare personaggi, o rientrare, non azzera il conto. I giocatori possono creare in tutto al massimo `MAX_PLAYER_CHARACTERS_PER_DAY` (12) personaggi per campagna in 24 ore. Oltre un limite il server risponde «riprova più tardi». Il DM non ha limiti. I valori predefiniti vanno bene per un tavolo di circa sei giocatori.
- **Utente del container:** l'immagine Docker esegue l'app come utente non privilegiato `node` (UID 1000). Al primo avvio come root, l'entrypoint passa a `node` solo i file ancora di root (database con `-wal`/`-shm`, `session-secret`, `generated/`, cartella audio, file temporanei rimasti), poi lascia root per sempre con `setpriv`. Ogni cartella viene prima risolta (anche `..` e symlink) e deve stare dentro `/app/data` o `/app/public/audio` (cartella temporanea: `/tmp`, `/tmp/living-table` o dentro `/app/data`); altrimenti il container si ferma con un errore chiaro prima di cambiare qualsiasi proprietario. Se avvii il container direttamente con un utente non root, fallo tu una volta: `sudo chown -R 1000:1000 data audio`.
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
