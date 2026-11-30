English | [Italiano](README.it.md)

# Living Table — Self-Hosted D&D Platform with an AI Co-DM

> **Showcase site & demo:** [alexlunder.github.io/living-table](https://alexlunder.github.io/living-table/) *(publish it with GitHub Pages from `Settings → Pages → Branch: main → /docs`)*

> [!WARNING]
> **Built for private networks.** Living Table has simple access control (a DM PIN plus a join code per campaign), but it is not hardened for the open internet. Set `DM_PIN` (8+ characters), run it on a LAN or a private tailnet, and never publish the port without an access layer in front of it. See [SECURITY.md](SECURITY.md).

A standalone multiplayer platform for playing D&D 5e **in person at the table (with a TV screen and smartphones)** or **remotely**. It supports 3 modes you can switch between from the Lobby (**Configure AI**):
- **Local (Ollama + FLUX):** 100% self-hosted on your own hardware (e.g. a mini-PC as the local server + a GPU node with VRAM arbitration).
- **Cloud BYOK (API key):** use **Google Gemini**, **OpenAI**, **Groq** or **OpenRouter** with no local GPU.
- **Table Only (No AI):** tactical maps, Fog of War, TV screen, 4-channel audio, 5e character sheets and dice, with no API at all.

## Full feature set (Sprints 1–6)
- **Lobby, multiple campaigns & DM PIN:** campaign picker, campaign creation, optional PIN to protect the DM booth, live status of the 5 AI nodes.
- **DM Prep Studio (before the campaign & before each session):**
  - Upload **PDF / Markdown / TXT**, chunked by chapter, with a **Sourcebook RAG** stored in SQLite.
  - AI extractor running on the large model (e.g. Qwen 27B): turns a chapter into **Locations, NPCs, Connections, Bestiary, Items/Clues, Plot Threads and a Session Run Sheet**.
  - **Session Run Sheet** (activate scene, party and monsters in 1 click), **Custom Bestiary** (spawn straight onto the map), **Items/Loot** (give to a PC or reveal as a clue) and pre-session **FLUX batch** image generation.
- **Deterministic World Graph (SQLite `node:sqlite`):** PCs, NPCs with DM-only secrets and attitudes, interactive Relationships (`WorldGraphModal`), private DM notebook, JSON backups and a Canonical Timeline with embeddings.
- **Fast Loop (small local model, e.g. Gemma):** automatic audio direction, 1-click state proposals, PC Consistency Watchdog.
- **AI Director (large model on a GPU node, e.g. Qwen 27B):** Sacred Rails, Tension Meter, Whisper Cards, live **BLIND DROP** and **Session Recap** (*"Previously on..."*).
- **2D Tactical Map & Combat:** configurable grid, `Map Focus` (collapsible sidebars), drag & drop tokens with portraits, **Fog of War**, ruler, ping, **AoE templates** (sphere/cone/line), **Initiative Tracker** with live reinforcements and 5e conditions.
- **Table Audio & TTS:** 3-layer Web Audio + MP3/OGG upload from the browser; local TTS voices (Piper/Speaches, with browser speech as a fallback) for NPCs, Blind Drops and Recaps.
- **Chat, Whispers & Playable Character Sheet:** `/r 1d20+5`, `/gm` (secret DM rolls), `/w Name` (private whispers), 1-click ability checks, Inspiration, Spell Slots and Short/Long Rests.
- **Phones and tablets:** players get a one-thumb phone layout (sheet, table, chat & dice, journal tabs); on the tactical map, drag with one finger to pan, pinch to zoom and drag your own token.

---

## Quick start for development (local)
```bash
cp .env.example .env
npm install
npm run dev
```

**Languages:** the interface is available in English and Italian. Pick a language from the selector in the Lobby; by default it follows your browser language. Each campaign also has its own language, which drives AI narration, speech-to-text and text-to-speech.

## Deploy with Docker Compose
```bash
cp .env.example .env
# Set OLLAMA_HEAVY_URL and FLUX_HTTP_URL to the address of your GPU node
docker compose up -d --build
```
The microphone requires HTTPS. Inside your tailnet, use **Tailscale Serve** (not Tailscale Funnel, which publishes to the internet). A Cloudflare Tunnel or any public reverse proxy should only be used with an access layer in front of it (e.g. Cloudflare Access). Never expose port `3001` in plain HTTP to the internet.

**Sharing the GPU node with other programs:** Living Table never unloads a model or stops an image job that another program is running on the GPU node (the image worker reports `busy`, Ollama has someone else's model loaded, or a service is reachable but not answering). During a live session, AI Director calls switch straight to the fast local model and images to the placeholder, and the DM panel says so. Prep Studio jobs wait in the queue until the GPU frees up, show the wait time and can be cancelled by the DM. `GPU_BATCH_MAX_WAIT_MIN` (default `0` = wait indefinitely) sets the longest wait before a prep job gives up with an error.

---

## Security and privacy
- **Access control:** the DM signs in with the global `DM_PIN` (at least 8 characters; a shorter value is ignored). Without `DM_PIN`, the DM booth only opens on the computer running the server. Players and the TV screen join a campaign with its **join code**, which the DM can copy (with ready-made invite links) and regenerate from the DM view. Roles are decided by the server through a signed, HttpOnly session cookie, not by the browser.
- **Campaign PIN:** a campaign can also have its own DM PIN, a second lock the DM must unlock before running that campaign.
- **Behind a proxy:** with Tailscale Serve or any reverse proxy on the same machine, set `TRUST_PROXY=loopback`, otherwise every player looks like the same address and wrong PINs or codes from one person can lock everyone out.
- **Tunnels and proxies:** whenever you reach the server through any tunnel or proxy (SSH port forwarding, Tailscale Serve, a reverse proxy, a Cloudflare Tunnel), always set `DM_PIN`. Without it, the PIN-free DM sign-in only accepts requests addressed to `localhost`, `127.0.0.1` or `[::1]`; `ALLOWED_HOSTS` (comma-separated hostnames) adds other names for this machine.
- **Signing people out:** "Sign everyone out" in the DM's *Table access* panel ends every player and TV session of that campaign (they must enter the join code again); changing `DM_PIN` and restarting signs every DM out.
- **Network:** cross-origin requests are refused (set `ALLOWED_ORIGINS` only for special setups); `HOST` picks the bind address. Living Table is still meant for private networks: it is not hardened for the open internet, so never publish the port without an access layer (e.g. Tailscale Serve inside your tailnet, or Cloudflare Access in front of a tunnel).
- **Docker publish address:** `docker-compose.yml` publishes port `3001` on every interface by default. Set `LT_PUBLISH=127.0.0.1` when everything goes through a reverse proxy (or Tailscale Serve) on the same machine.
- **Data is stored locally:** chat messages and voice transcripts stay in the local SQLite database until the DM deletes them with **Delete session history** (DM view, *Table access* panel), which erases that campaign's chat and transcripts for everyone, including the leftover copies in the database files (SQLite secure delete plus a WAL checkpoint). Session recaps and Canon Timeline events, which the AI may have drawn from the chat, are kept, as are characters, maps, notes and documents. Microphone audio is never stored: it is only held in memory while it is transcribed. Uploaded maps and audio, generated images and narration audio are files in `data/generated` and the audio folder.
- **Uploads:** documents are accepted only as PDF, plain text or Markdown, and maps only as PNG, JPEG or WebP; audio only as MP3, OGG, WAV, WebM or M4A. The type is checked from the file content, not from its name, and the server picks the stored extension. Limits (in MB, set in `.env`): `MAX_DOCUMENT_MB` (50) per document, `MAX_DOCUMENT_TEXT_MB` (5) of extracted text, `MAX_CAMPAIGN_DOCUMENTS_MB` (50) of stored document text per campaign, `MAX_IMAGE_MB` (20), `MAX_AUDIO_MB` (30), `MAX_STT_MB` (15) per voice clip, `MAX_UPLOADS_TOTAL_MB` (2000) for all uploaded maps, library audio and images taken from PDFs together (map and PDF images are counted by their file name prefix; the whole audio folder counts). Documents are read in a separate process that is stopped if it runs longer than `PDF_PARSE_TIMEOUT_S` (60 seconds) or uses more than `PDF_PARSE_MAX_MB` (512) of memory, so a booby-trapped PDF can't exhaust the server's RAM. Only one document is processed at a time across the whole server.
- **Response headers:** every page is served with a strict Content-Security-Policy (scripts only from the server itself, fonts from Google Fonts), `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer` and a `Permissions-Policy` that only allows the microphone, fullscreen, autoplay and clipboard for the app. Files under `/generated` and `/audio` get a sandboxed policy and are never served as web pages or scripts.
- **Cloud BYOK or hybrid mode:** game text, microphone audio (speech-to-text) and images are sent to the provider you configure. The Lobby shows players a notice naming the provider before they join (Google Gemini, OpenAI, Groq or OpenRouter; any other address appears only as "a custom cloud endpoint configured by your DM", never by its host name).
- **API keys in plain text:** cloud keys entered in "Configure AI" are stored unencrypted in the SQLite file under `data/`. Protect that folder and its backups.
- **FLUX worker:** the optional worker in `flux-worker/` accepts a shared token: set the same `FLUX_WORKER_TOKEN` on the worker and in the Living Table `.env`. Bind it to your private network address with `FLUX_BIND` and keep it off the internet. By default it listens on every interface (`0.0.0.0`) because it usually runs on another machine: without a token on a non-loopback address it prints a prominent warning at startup. Request bodies are capped by `FLUX_MAX_BODY_MB` (64) and reference images by a 40-megapixel limit.

## License and credits
- Code released under the MIT license: see [LICENSE](LICENSE).
- Living Table is an independent project, not affiliated with, endorsed or sponsored by Wizards of the Coast. Dungeons & Dragons and D&D are trademarks of Wizards of the Coast LLC, mentioned here only to describe compatibility with the fifth edition rules.
- The demo campaign shown in the screenshots and video, "Le Ombre di Valdris" (*The Shadows of Valdris*), is an original campaign bundled with the app.
