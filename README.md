# Living Table — Piattaforma D&D con AI Co-DM (Self-Hosted)

> **Sito di presentazione & Demo:** [alexlunder.github.io/living-table](https://alexlunder.github.io/living-table/) *(pubblicabile via GitHub Pages da `Settings → Pages → Branch: main → /docs`)*

Piattaforma standalone multiplayer per giocare a D&D 5e al tavolo **in presenza (con Schermo TV e Smartphone)** o **da remoto**. Supporta 3 modalità intercambiabili dalla Lobby (**Configura AI**):
- **Locale (Ollama + FLUX):** 100% self-hosted su hardware locale (es. local server + GPU RTX con arbitraggio VRAM).
- **Cloud BYOK (API Key):** usa **Google Gemini**, **OpenAI**, **Groq** o **OpenRouter** senza GPU locale.
- **Solo Tavolo (No-AI):** mappe tattiche, Nebbia di Guerra, TV, audio 4 canali, schede 5e e dadi senza nessuna API.

## Funzionalità complete (Sprints 1–6)
- **Lobby, Multi-Campagna & PIN DM:** selettore campagne, creazione campagne, protezione cabina DM con PIN opzionale, stato live dei 5 nodi AI.
- **DM Prep Studio (Pre-Campagna & Pre-Serata):**
  - Upload **PDF / Markdown / TXT** con chunking per capitoli e **Sourcebook RAG** in SQLite.
  - Estrattore AI su `Qwen 3.8 27B`: trasforma un capitolo in **Luoghi, NPC, Correlazioni, Bestiario, Oggetti/Indizi, Fili Narrativi e Scaletta Serata**.
  - **Scaletta Serata** (attiva scena, party e mostri in 1 click), **Bestiario Custom** (spawn diretto su mappa), **Oggetti/Loot** (assegna a PG o rivela indizi) e **Batch FLUX** pre-partita.
- **World Graph Deterministico (SQLite `node:sqlite`):** PG, NPC con segreti solo DM e attitudini, Relazioni interattive (`WorldGraphModal`), Taccuino privato DM, Backup JSON e Timeline Canonica con embeddings.
- **Fast Loop (local server `Gemma 4 E4B`):** regia audio automatica, proposte di stato 1-click, Watchdog Coerenza PG.
- **AI Director (GPU node `Qwen 3.8 27B`):** Sacred Rails, Tension Meter, Whisper Cards, **BLIND DROP** live, e **Session Recap** (*"Nelle puntate precedenti..."*).
- **Mappa Tattica 2D & Combattimento:** griglia configurabile, `Focus Mappa` (sidebars collassabili), token drag & drop con ritratti, **Fog of War**, Righello, Ping, **Template AoE** (Sfera/Cono/Linea), **Tracker Iniziativa** con rinforzi live e condizioni 5e.
- **Audio Acustico & TTS:** Web Audio a 3 layer + upload MP3/OGG dal browser; voci TTS locali (Piper/Speaches con fallback browser IT) per NPC, Blind Drop e Recap.
- **Chat, Sussurri & Scheda Giocabile:** `/r 1d20+5`, `/gm` (tiri segreti DM), `/w Nome` (sussurri privati), tiri caratteristica 1-click, Ispirazione, Slot Incantesimi e Riposo Breve/Lungo.

---

## Avvio rapido in sviluppo (locale)
```bash
cp .env.example .env
npm install
npm run dev
```

## Deploy sul local server (Docker Compose)
```bash
cp .env.example .env
# Imposta OLLAMA_HEAVY_URL e FLUX_HTTP_URL sull'IP Tailscale dell'GPU node
docker compose up -d --build
```
Esporre la porta `3001` in HTTPS (Tailscale Serve o Cloudflare Tunnel) per abilitare il microfono su tutti i browser.
