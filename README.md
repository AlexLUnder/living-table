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

## Image worker on the GPU node
`flux-worker/server.py` is the image worker that `VISUAL_ADAPTER=http` talks to (`FLUX_HTTP_URL`). It keeps FLUX.2-klein loaded in VRAM between images ("warm") and gives the memory back as soon as something else needs it.

- **Requirements:** Python 3.10+, PyTorch with CUDA on an NVIDIA GPU (`nvidia-smi` on the PATH), a checkout of [ai-toolkit](https://github.com/ostris/ai-toolkit) with its requirements installed, and `pip install -r flux-worker/requirements.txt` (FastAPI, uvicorn, Pydantic, Pillow) in the same environment. The model is read from the Hugging Face cache (offline by default; set `HF_HUB_OFFLINE=0` for the first download).
- **Run it:** `cd flux-worker && FLUX_TOOLKIT_DIR=/path/to/ai-toolkit python server.py`. As a service, run the same command from a systemd unit (or a Windows service or logon task) with the variables below and restart on failure. Run one worker per GPU.
- **How it behaves:** the first image starts a child process that loads FLUX (and the LoRA, through ai-toolkit) and keeps it ready. It is unloaded after `FLUX_IDLE_UNLOAD_S` seconds without requests, when another job takes the shared GPU lock, when Ollama on the same machine loads a model, and when Living Table calls `POST /unload` before loading its large LLM. While Ollama has a model in memory or the GPU is busy, `/generate` answers `503` and Living Table retries or falls back to the placeholder.
- **Settings (environment only):** `FLUX_TOOLKIT_DIR` (ai-toolkit checkout, required), `FLUX_MODEL` (default `black-forest-labs/FLUX.2-klein-base-4B`), `LORA_DIR` (default `./loras`, files named `<name>.safetensors`), `DEFAULT_LORA` (empty = no LoRA unless a campaign asks for one), `FLUX_GPU_LOCK` (default `gpu.lock` in the system temp folder), `FLUX_IDLE_UNLOAD_S` (120), `FLUX_TIMEOUT_S` (220), `FLUX_LOAD_TIMEOUT_S` (180), `OLLAMA_URL` (default `http://127.0.0.1:11434`; empty on a machine without Ollama), `FLUX_BIND` (default `127.0.0.1`), `FLUX_PORT` (11436), `FLUX_WORKER_TOKEN`, `FLUX_MAX_BODY_MB` (64). The header of `server.py` lists them all, including `FLUX_ARCH` and `FLUX_LORA_RANK`/`FLUX_LORA_ALPHA` for other models and LoRA files.
- **Shared GPU lock:** if other programs use the same GPU (training, other image tools), point all of them at the same lock file as `FLUX_GPU_LOCK`. The contract: create the file atomically (exclusive create), write who you are, delete it when you're done and only if it's still yours; if it already exists, the GPU is busy. The worker reports `busy` while the file exists and unloads FLUX as soon as someone else holds it. A lock left behind by a crashed job has to be deleted by hand.
- **Token:** set the same `FLUX_WORKER_TOKEN` on the worker and in the Living Table `.env`. Living Table sends it on every call (`/health`, `/generate`, `/unload`); without it the worker refuses `/generate` and `/unload`, and `/health` only says whether it's up and busy.

---

## Security and privacy
- **Access control:** the DM signs in with the global `DM_PIN` (at least 8 characters; a shorter value is ignored). Without `DM_PIN`, the DM booth only opens on the computer running the server. Players and the TV screen join a campaign with its **join code**, which the DM can copy (with ready-made invite links), share as a **QR code** and regenerate from the DM view. Roles are decided by the server through a signed, HttpOnly session cookie, not by the browser.
- **Campaign PIN:** a campaign can also have its own DM PIN, a second lock the DM must unlock before running that campaign.
- **Behind a proxy:** with Tailscale Serve or any reverse proxy on the same machine, set `TRUST_PROXY=loopback`, otherwise every player looks like the same address and wrong PINs or codes from one person can lock everyone out.
- **Tunnels and proxies:** whenever you reach the server through any tunnel or proxy (SSH port forwarding, Tailscale Serve, a reverse proxy, a Cloudflare Tunnel), always set `DM_PIN`. Without it, the PIN-free DM sign-in only accepts requests addressed to `localhost`, `127.0.0.1` or `[::1]`; `ALLOWED_HOSTS` (comma-separated hostnames) adds other names for this machine.
- **Signing people out:** "Sign everyone out" in the DM's *Table access* panel ends every player and TV session of that campaign (they must enter the join code again); changing `DM_PIN` and restarting signs every DM out.
- **Network:** cross-origin requests are refused (set `ALLOWED_ORIGINS` only for special setups); `HOST` picks the bind address. Living Table is still meant for private networks: it is not hardened for the open internet, so never publish the port without an access layer (e.g. Tailscale Serve inside your tailnet, or Cloudflare Access in front of a tunnel).
- **Docker publish address:** `docker-compose.yml` publishes port `3001` on `127.0.0.1` only by default (`LT_PUBLISH`), which is what you want behind Tailscale Serve or a local reverse proxy. To open it to your home network, set `LT_PUBLISH` to this machine's home-network IP, never `0.0.0.0` on a machine that faces the internet. With `network_mode: host` the `ports:` section is ignored and `HOST` decides where the server listens.
- **Invite QR codes:** the *Table access* panel shows a QR code of the player invite link and one for the TV link, and **Show QR on TV** puts a big player QR code (with the campaign title and "Scan to join") on the TV until the DM hides it or someone taps the screen. QR codes are drawn in the browser, nothing is sent to an outside service. By default they point to the address the DM is using; set `INVITE_BASE_URLS` (comma-separated, scheme, host and optional port only, e.g. `https://table.your-tailnet.ts.net,http://192.168.1.20:3001`) to let the DM pick another one, labelled *Tailscale*, *Home Wi-Fi* or by host name. A TV that joined from home without a code never gets the join code: its QR shows the plain campaign link (no code) on a home address: the one the DM picked if it's a home address, otherwise the first home address in `INVITE_BASE_URLS`, otherwise the address the TV itself is connected to (or no QR at all if that's only `localhost`). Players on the home Wi-Fi join from it without a code.
- **Joining from home without a code (off by default):** if you set `TRUSTED_LAN_CIDRS` (for example `192.168.1.0/24`: private IPv4 ranges only, `/16` or narrower), the DM can turn on **Open to the home network** for a campaign in *Table access*. Then **anyone on your home Wi-Fi can join that campaign as a player or as the TV without a code, read the chat and voice transcripts and play any character.** Put guests on a separate guest network (outside `TRUSTED_LAN_CIDRS`), and add your router to `LAN_EXCLUDE_IPS`. What the server checks:
  - only the real address of the connection counts: requests that went through a proxy (`X-Forwarded-For`, `Forwarded`, `X-Real-IP`), from loopback (Tailscale Serve) or from a `TRUST_PROXY` address always need the code;
  - the `Host` header must be one of this machine's names or addresses (`localhost`, the `HOST` addresses, `ALLOWED_HOSTS`, the `INVITE_BASE_URLS` hosts), and `Origin`, when present, must match it;
  - `HOST` must list explicit addresses, e.g. `HOST=127.0.0.1,192.168.1.20` (loopback for Tailscale Serve plus the home-network IP); the server refuses to start with `0.0.0.0`, `::` or an empty `HOST`. In Docker this only works with `network_mode: host` (on the bridge network every client looks like the Docker gateway);
  - these sessions last 12 hours, keep working only from the home network, and end at once when the DM turns the option off, uses **Sign everyone out**, or `TRUSTED_LAN_CIDRS`/`LAN_EXCLUDE_IPS` change. They can never become DM: the DM always needs the PIN;
  - when the DM turns the option off, the app offers (and recommends) making a new join code and signing everyone out in the same click, so a code someone picked up while the table was open at home stops working too;
  - make sure no port forwarding or UPnP rule on your router exposes the port to the internet.
- **Voice over the home network:** browsers only allow the microphone on HTTPS (or `localhost`), so over plain `http://192.168.x.y` players can join and play but not talk. For voice, connect through Tailscale (Tailscale Serve gives you HTTPS).
- **Rate limits:** the players of a campaign share one allowance of `RATE_PORTRAITS_PER_HOUR` (12) portraits per hour and `RATE_STT_CHUNKS_PER_10MIN` (240) voice clips every 10 minutes; the TV has its own allowance of the same size, and devices that joined from home without a code are also limited one by one. Switching or creating characters, or signing in again, doesn't reset it. Players can create up to `MAX_PLAYER_CHARACTERS_PER_DAY` (12) characters per campaign in any 24 hours, all together. Past a limit the server answers "try again later". The DM isn't limited. The defaults suit a table of about six players.
- **Container user:** the Docker image runs the app as the unprivileged `node` user (UID 1000). On first start as root, the entrypoint hands over to `node` only the files that still belong to root (database and its `-wal`/`-shm`, `session-secret`, `generated/`, audio folder, leftover temp files), then drops root for good with `setpriv`. Every folder is resolved first (`..` and symlinks included) and must be inside `/app/data` or `/app/public/audio` (temp folder: `/tmp`, `/tmp/living-table` or inside `/app/data`); anything else stops the container with a clear error before any ownership change. If you start the container directly as a non-root user, do that once yourself: `sudo chown -R 1000:1000 data audio`.
- **Data is stored locally:** chat messages and voice transcripts stay in the local SQLite database until the DM deletes them with **Delete session history** (DM view, *Table access* panel), which erases that campaign's chat and transcripts for everyone, including the leftover copies in the database files (SQLite secure delete plus a WAL checkpoint). Session recaps and Canon Timeline events, which the AI may have drawn from the chat, are kept, as are characters, maps, notes and documents. Microphone audio is never stored: it is only held in memory while it is transcribed. Uploaded maps and audio, generated images and narration audio are files in `data/generated` and the audio folder.
- **Uploads:** documents are accepted only as PDF, plain text or Markdown, and maps only as PNG, JPEG or WebP; audio only as MP3, OGG, WAV, WebM or M4A. The type is checked from the file content, not from its name, and the server picks the stored extension. Limits (in MB, set in `.env`): `MAX_DOCUMENT_MB` (50) per document, `MAX_DOCUMENT_TEXT_MB` (5) of extracted text, `MAX_CAMPAIGN_DOCUMENTS_MB` (50) of stored document text per campaign, `MAX_IMAGE_MB` (20), `MAX_AUDIO_MB` (30), `MAX_STT_MB` (15) per voice clip, `MAX_UPLOADS_TOTAL_MB` (2000) for all uploaded maps, library audio and images taken from PDFs together (map and PDF images are counted by their file name prefix; the whole audio folder counts). Documents are read in a separate process that is stopped if it runs longer than `PDF_PARSE_TIMEOUT_S` (60 seconds) or uses more than `PDF_PARSE_MAX_MB` (512) of memory, so a booby-trapped PDF can't exhaust the server's RAM. Only one document is processed at a time across the whole server.
- **Response headers:** every page is served with a strict Content-Security-Policy (scripts only from the server itself, fonts from Google Fonts), `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer` and a `Permissions-Policy` that only allows the microphone, fullscreen, autoplay and clipboard for the app. Files under `/generated` and `/audio` get a sandboxed policy and are never served as web pages or scripts.
- **Cloud BYOK or hybrid mode:** game text, microphone audio (speech-to-text) and images are sent to the provider you configure. The Lobby shows players a notice naming the provider before they join (Google Gemini, OpenAI, Groq or OpenRouter; any other address appears only as "a custom cloud endpoint configured by your DM", never by its host name).
- **API keys in plain text:** cloud keys entered in "Configure AI" are stored unencrypted in the SQLite file under `data/`. Protect that folder and its backups.
- **Image worker:** the optional worker in `flux-worker/` accepts a shared token: set the same `FLUX_WORKER_TOKEN` on the worker and in the Living Table `.env`. It listens on `127.0.0.1` by default; when Living Table runs on another machine, set `FLUX_BIND` to the GPU node's private network address and keep it off the internet. Without a token on a non-loopback address it prints a prominent warning at startup. Request bodies are capped by `FLUX_MAX_BODY_MB` (64), reference images travel only as image data (never as file paths) and are limited to 40 megapixels, and errors never reveal paths or details to the caller.

## License and credits
- Code released under the MIT license: see [LICENSE](LICENSE).
- Living Table is an independent project, not affiliated with, endorsed or sponsored by Wizards of the Coast. Dungeons & Dragons and D&D are trademarks of Wizards of the Coast LLC, mentioned here only to describe compatibility with the fifth edition rules.
- The demo campaign shown in the screenshots and video, "Le Ombre di Valdris" (*The Shadows of Valdris*), is an original campaign bundled with the app.
