# Security Policy

## English

### Status
Living Table is early software built for private, trusted networks. It has simple, server-side access control: the DM signs in with the global `DM_PIN` (8+ characters; without it the DM booth only opens on the server machine), players and the TV screen join with a per-campaign join code, and roles come from a signed HttpOnly session cookie. It is **not hardened for the open internet**: run it on a LAN or a private tailnet, set `TRUST_PROXY=loopback` behind Tailscale Serve or a local reverse proxy, and never publish the port without an access layer in front of it. Whenever the server is reached through a tunnel or proxy, always set `DM_PIN`.

### Sessions and sign-out
Sessions are stateless signed cookies. Signing out only clears the cookie in that browser: a copied cookie stays valid until it expires (7 days for the DM, 30 for players and the TV, 12 hours for sessions opened without a code from the home network) or until the DM uses **Sign everyone out** (players and TV of that campaign) or changes `DM_PIN` (every DM session). Replacing `SESSION_SECRET` (or deleting the generated `session-secret` file) and restarting signs everyone out.

### Joining from the home network without a code
Off unless you set `TRUSTED_LAN_CIDRS` (private IPv4 ranges, `/16` or narrower, written by hand) **and** the DM turns on **Open to the home network** for a campaign. Then anyone whose device is on that network (family, guests on the main Wi-Fi, a compromised smart TV or camera) can join that campaign as a player or the TV without a code, read the chat and voice transcripts and play any character. Keep guests and IoT devices on a separate network outside `TRUSTED_LAN_CIDRS`, exclude the router with `LAN_EXCLUDE_IPS`, and make sure no port forwarding or UPnP rule exposes the port. The decision uses only the real TCP peer address (never forwarded headers): requests through a proxy, from loopback or from `TRUST_PROXY` always need the code; the `Host` header must name this machine and `Origin` must match it (against DNS rebinding); the server must listen on explicit addresses (`HOST`, never `0.0.0.0` or `::`). These sessions last 12 hours, are re-checked on every request and socket connection, end immediately when the DM turns the option off, uses **Sign everyone out** or the network settings change, and can never become DM: the DM PIN is always required. Players and TV sessions are rate-limited on portraits and speech-to-text. Over plain `http` on the home network the browser blocks the microphone: voice needs HTTPS (Tailscale Serve). In Docker, the app runs as the unprivileged `node` user.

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
Le sessioni sono cookie firmati senza stato sul server. Uscire cancella il cookie solo in quel browser: una copia del cookie resta valida fino alla scadenza (7 giorni per il DM, 30 per giocatori e TV, 12 ore per le sessioni aperte senza codice dalla rete di casa) o finché il DM non usa **Fai uscire tutti** (giocatori e TV di quella campagna) o cambia `DM_PIN` (tutte le sessioni DM). Sostituire `SESSION_SECRET` (o cancellare il file `session-secret` generato) e riavviare fa uscire tutti.

### Ingresso dalla rete di casa senza codice
Spento, a meno che tu non imposti `TRUSTED_LAN_CIDRS` (intervalli IPv4 privati, `/16` o più stretti, scritti a mano) **e** il DM non attivi **Aperta in casa** per una campagna. Da quel momento chiunque abbia un dispositivo su quella rete (familiari, ospiti sul Wi-Fi principale, una smart TV o una telecamera compromessa) può entrare in quella campagna come giocatore o come TV senza codice, leggere la chat e le trascrizioni vocali e giocare con qualsiasi personaggio. Tieni ospiti e dispositivi IoT su una rete separata fuori da `TRUSTED_LAN_CIDRS`, escludi il router con `LAN_EXCLUDE_IPS` e assicurati che nessun port forwarding o regola UPnP esponga la porta. La decisione usa solo l'indirizzo reale della connessione TCP (mai le intestazioni di inoltro): le richieste passate da un proxy, dal loopback o da `TRUST_PROXY` chiedono sempre il codice; l'intestazione `Host` deve indicare questa macchina e l'`Origin` deve corrispondere (contro il DNS rebinding); il server deve ascoltare su indirizzi espliciti (`HOST`, mai `0.0.0.0` o `::`). Queste sessioni durano 12 ore, vengono ricontrollate a ogni richiesta e connessione socket, finiscono subito quando il DM spegne l'opzione, usa **Fai uscire tutti** o cambiano le impostazioni di rete, e non possono mai diventare DM: il PIN del DM serve sempre. Le sessioni di giocatori e TV hanno limiti di frequenza su ritratti e trascrizione vocale. In `http` semplice sulla rete di casa il browser blocca il microfono: per la voce serve HTTPS (Tailscale Serve). In Docker l'app gira come utente non privilegiato `node`.

### Caricamenti, file serviti e privacy
I file caricati sono accettati in base al contenuto, non al nome: documenti PDF, di testo o Markdown, mappe PNG/JPEG/WebP, audio MP3/OGG/WAV/WebM/M4A, con limiti di dimensione impostati da `MAX_DOCUMENT_MB`, `MAX_DOCUMENT_TEXT_MB`, `MAX_CAMPAIGN_DOCUMENTS_MB`, `MAX_IMAGE_MB`, `MAX_AUDIO_MB`, `MAX_STT_MB` e `MAX_UPLOADS_TOTAL_MB`; i documenti vengono letti uno alla volta in un processo separato limitato da `PDF_PARSE_TIMEOUT_S` e `PDF_PARSE_MAX_MB`. I file sotto `/generated` e `/audio` vengono serviti con `nosniff` e una Content-Security-Policy in sandbox, mai come HTML o script; l'app stessa viene servita con una Content-Security-Policy rigida. Il DM può cancellare chat e trascrizioni vocali di una campagna con **Cancella cronologia sessione**; l'audio del microfono non viene mai salvato. In modalità AI cloud o ibrida la Lobby indica ai giocatori quale provider riceve i dati di gioco (gli endpoint personalizzati non vengono nominati). Il worker FLUX opzionale supporta un token condiviso `FLUX_WORKER_TOKEN`.

### Segnalare una vulnerabilità
Usa la segnalazione privata delle vulnerabilità di GitHub su questo repository: apri la scheda **Security** e clicca **Report a vulnerability**. Non aprire issue pubbliche per problemi di sicurezza.

### Versioni supportate
È supportato solo l'ultimo commit su `main`.
