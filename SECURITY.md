# Security Policy

## English

### Status
Living Table is early software built for private, trusted networks. It has simple, server-side access control: the DM signs in with the global `DM_PIN` (8+ characters; without it the DM booth only opens on the server machine), players and the TV screen join with a per-campaign join code, and roles come from a signed HttpOnly session cookie. It is **not hardened for the open internet**: run it on a LAN or a private tailnet, set `TRUST_PROXY=loopback` behind Tailscale Serve or a local reverse proxy, and never publish the port without an access layer in front of it.

### Reporting a vulnerability
Please use GitHub private vulnerability reporting on this repository: open the **Security** tab and click **Report a vulnerability**. Do not open public issues for security problems.

### Supported versions
Only the latest commit on `main` is supported.

## Italiano

### Stato
Living Table è un software giovane, pensato per reti private e fidate. Ha un controllo di accesso semplice, applicato dal server: il DM entra con il `DM_PIN` globale (almeno 8 caratteri; senza, la cabina DM si apre solo dalla macchina del server), giocatori e schermo TV entrano con un codice di accesso per campagna e i ruoli vengono da un cookie di sessione firmato e HttpOnly. **Non è irrobustito per internet aperta**: usalo in LAN o in una tailnet privata, imposta `TRUST_PROXY=loopback` dietro Tailscale Serve o un reverse proxy locale e non pubblicare mai la porta senza un livello di accesso davanti.

### Segnalare una vulnerabilità
Usa la segnalazione privata delle vulnerabilità di GitHub su questo repository: apri la scheda **Security** e clicca **Report a vulnerability**. Non aprire issue pubbliche per problemi di sicurezza.

### Versioni supportate
È supportato solo l'ultimo commit su `main`.
