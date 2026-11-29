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

---

## Security and privacy
- **Access control:** the DM signs in with the global `DM_PIN` (at least 8 characters; a shorter value is ignored). Without `DM_PIN`, the DM booth only opens on the computer running the server. Players and the TV screen join a campaign with its **join code**, which the DM can copy (with ready-made invite links) and regenerate from the DM view. Roles are decided by the server through a signed, HttpOnly session cookie, not by the browser.
- **Campaign PIN:** a campaign can also have its own DM PIN, a second lock the DM must unlock before running that campaign.
- **Behind a proxy:** with Tailscale Serve or any reverse proxy on the same machine, set `TRUST_PROXY=loopback`, otherwise every player looks like the same address and wrong PINs or codes from one person can lock everyone out.
- **Tunnels and proxies:** whenever you reach the server through any tunnel or proxy (SSH port forwarding, Tailscale Serve, a reverse proxy, a Cloudflare Tunnel), always set `DM_PIN`. Without it, the PIN-free DM sign-in only accepts requests addressed to `localhost`, `127.0.0.1` or `[::1]`; `ALLOWED_HOSTS` (comma-separated hostnames) adds other names for this machine.
- **Signing people out:** "Sign everyone out" in the DM's *Table access* panel ends every player and TV session of that campaign (they must enter the join code again); changing `DM_PIN` and restarting signs every DM out.
- **Network:** cross-origin requests are refused (set `ALLOWED_ORIGINS` only for special setups); `HOST` picks the bind address. Living Table is still meant for private networks: it is not hardened for the open internet, so never publish the port without an access layer (e.g. Tailscale Serve inside your tailnet, or Cloudflare Access in front of a tunnel).
- **Data is stored locally:** chat messages, voice transcripts and uploaded audio stay in the local SQLite database, with no expiry.
- **Cloud BYOK or hybrid mode:** game text, microphone audio (speech-to-text) and images are sent to the provider you configure. Let your players know.
- **API keys in plain text:** cloud keys entered in "Configure AI" are stored unencrypted in the SQLite file under `data/`. Protect that folder and its backups.
- **Unauthenticated FLUX worker:** the optional worker in `flux-worker/` does not require authentication. Make it reachable only from your private network.

## License and credits
- Code released under the MIT license: see [LICENSE](LICENSE).
- Living Table is an independent project, not affiliated with, endorsed or sponsored by Wizards of the Coast. Dungeons & Dragons and D&D are trademarks of Wizards of the Coast LLC, mentioned here only to describe compatibility with the fifth edition rules.
- The demo campaign shown in the screenshots and video, "Le Ombre di Valdris" (*The Shadows of Valdris*), is an original campaign bundled with the app.
