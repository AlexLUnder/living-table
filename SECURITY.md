# Security Policy

## English

### Status
Living Table is early software built for private, trusted networks. It has simple, server-side access control: the DM signs in with the global `DM_PIN` (8+ characters; without it the DM booth only opens on the server machine), players and the TV screen join with a per-campaign join code, and roles come from a signed HttpOnly session cookie. It is **not hardened for the open internet**: run it on a LAN or a private tailnet, set `TRUST_PROXY=loopback` behind Tailscale Serve or a local reverse proxy, and never publish the port without an access layer in front of it. Whenever the server is reached through a tunnel or proxy, always set `DM_PIN`.

### Sessions and sign-out
Sessions are stateless signed cookies. Signing out only clears the cookie in that browser: a copied cookie stays valid until it expires (7 days for the DM, 30 for players and the TV) or until the DM uses **Sign everyone out** (players and TV of that campaign) or changes `DM_PIN` (every DM session). Replacing `SESSION_SECRET` (or deleting the generated `session-secret` file) and restarting signs everyone out.

### Uploads, served files and privacy
Uploaded files are accepted by content, not by name: PDF, plain text or Markdown documents, PNG/JPEG/WebP maps, MP3/OGG/WAV/WebM/M4A audio, with size limits set through `MAX_DOCUMENT_MB`, `MAX_DOCUMENT_TEXT_MB`, `MAX_CAMPAIGN_DOCUMENTS_MB`, `MAX_IMAGE_MB`, `MAX_AUDIO_MB`, `MAX_STT_MB` and `MAX_UPLOADS_TOTAL_MB`; documents are parsed one at a time in a separate process bounded by `PDF_PARSE_TIMEOUT_S` and `PDF_PARSE_MAX_MB`. Files under `/generated` and `/audio` are served with `nosniff` and a sandboxed Content-Security-Policy, and never as HTML or scripts; the app itself is served with a strict Content-Security-Policy. The DM can delete a campaign's chat and voice transcripts with **Delete session history**; microphone audio is never stored. In cloud or hybrid AI mode the Lobby tells players which provider receives game data (custom endpoints are not named). The optional FLUX worker supports a shared `FLUX_WORKER_TOKEN`.

### Reporting a vulnerability
Please use GitHub private vulnerability reporting on this repository: open the **Security** tab and click **Report a vulnerability**. Do not open public issues for security problems.

### Supported versions
Only the latest commit on `main` is supported.

## Italiano

### Stato
Living Table è un software giovane, pensato per reti private e fidate. Ha un controllo di accesso semplice, applicato dal server: il DM entra con il `DM_PIN` globale (almeno 8 caratteri; senza, la cabina DM si apre solo dalla macchina del server), giocatori e schermo TV entrano con un codice di accesso per campagna e i ruoli vengono da un cookie di sessione firmato e HttpOnly. **Non è irrobustito per internet aperta**: usalo in LAN o in una tailnet privata, imposta `TRUST_PROXY=loopback` dietro Tailscale Serve o un reverse proxy locale e non pubblicare mai la porta senza un livello di accesso davanti. Quando il server si raggiunge attraverso un tunnel o un proxy, imposta sempre `DM_PIN`.

### Sessioni e uscita
Le sessioni sono cookie firmati senza stato sul server. Uscire cancella il cookie solo in quel browser: una copia del cookie resta valida fino alla scadenza (7 giorni per il DM, 30 per giocatori e TV) o finché il DM non usa **Fai uscire tutti** (giocatori e TV di quella campagna) o cambia `DM_PIN` (tutte le sessioni DM). Sostituire `SESSION_SECRET` (o cancellare il file `session-secret` generato) e riavviare fa uscire tutti.

### Caricamenti, file serviti e privacy
I file caricati sono accettati in base al contenuto, non al nome: documenti PDF, di testo o Markdown, mappe PNG/JPEG/WebP, audio MP3/OGG/WAV/WebM/M4A, con limiti di dimensione impostati da `MAX_DOCUMENT_MB`, `MAX_DOCUMENT_TEXT_MB`, `MAX_CAMPAIGN_DOCUMENTS_MB`, `MAX_IMAGE_MB`, `MAX_AUDIO_MB`, `MAX_STT_MB` e `MAX_UPLOADS_TOTAL_MB`; i documenti vengono letti uno alla volta in un processo separato limitato da `PDF_PARSE_TIMEOUT_S` e `PDF_PARSE_MAX_MB`. I file sotto `/generated` e `/audio` vengono serviti con `nosniff` e una Content-Security-Policy in sandbox, mai come HTML o script; l'app stessa viene servita con una Content-Security-Policy rigida. Il DM può cancellare chat e trascrizioni vocali di una campagna con **Cancella cronologia sessione**; l'audio del microfono non viene mai salvato. In modalità AI cloud o ibrida la Lobby indica ai giocatori quale provider riceve i dati di gioco (gli endpoint personalizzati non vengono nominati). Il worker FLUX opzionale supporta un token condiviso `FLUX_WORKER_TOKEN`.

### Segnalare una vulnerabilità
Usa la segnalazione privata delle vulnerabilità di GitHub su questo repository: apri la scheda **Security** e clicca **Report a vulnerability**. Non aprire issue pubbliche per problemi di sicurezza.

### Versioni supportate
È supportato solo l'ultimo commit su `main`.
