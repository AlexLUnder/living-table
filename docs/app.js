// Bilingual showcase (English / Italian), no libraries, no network loads.
// HTML markers:
//   data-i18n="key"             -> element textContent
//   data-i18n-html="key"        -> element innerHTML (trusted static markup from the dictionaries below only)
//   data-i18n-attr="attr:key;…" -> element attributes (alt, title, aria-label, content, …)
// Optional per-language media overrides (applied when present):
//   <img|source data-src-en/data-src-it>, <video data-poster-en/data-poster-it>
const LANGS = ['en', 'it'];
const LANG_STORAGE_KEY = 'living-table-site-lang';

const I18N = {
  en: {
    'meta.title': 'Living Table — Hybrid D&D Table with an AI Co-DM',
    'meta.description':
      'Open-source virtual tabletop for D&D 5e with an AI co-DM, an in-person TV screen, 3D audio, 2D tactical maps and 100% local or cloud BYOK AI.',
    'brand.tagline': 'AI Co-DM Studio',
    'nav.label': 'Main navigation',
    'nav.demo': 'Demo',
    'nav.views': 'The 4 Views',
    'nav.features': 'Features',
    'nav.aiMode': 'Local or Cloud',
    'nav.quickstart': 'Quick Start',
    'lang.label': 'Language',
    'cta.download': 'Get it on GitHub',
    'hero.eyebrow': 'Open Source • D&D 5e • Hybrid Table',
    'hero.title': 'The D&amp;D table with an AI co-DM.<br /><span>In person on the TV, or online.</span>',
    'hero.lead':
      'One self-hosted web studio for Dungeon Masters and players: turn PDFs into living campaigns, put scenes and tactical maps on the TV without spoilers, run 3D audio around the table and choose between <strong>Local AI (Ollama + FLUX)</strong>, your own <strong>Cloud API key (BYOK)</strong> or no AI at all.',
    'hero.explore': 'Explore the 4 views',
    'hero.pill1': 'Public TV Screen',
    'hero.pill2': 'Phone & Tablet Ready',
    'hero.pill3': 'Cloud BYOK (Gemini / OpenAI / Groq)',
    'hero.pill4': '100% Local or Table Only',
    'hero.videoTitle': 'Real walkthrough — The Shadows of Valdris',
    'hero.videoFallback': 'Your browser does not support HTML5 video.',
    'views.eyebrow': 'Built for every role at the table',
    'views.title': 'Four views, synced in real time',
    'views.sub': 'From the DM’s laptop to the living-room TV to every player’s phone.',
    'views.tablist': 'Living Table views',
    'views.tab.dm': '1. DM Booth (Desktop)',
    'views.tab.tv': '2. Public TV Screen',
    'views.tab.playerDesktop': '3. Player on Desktop',
    'views.tab.playerMobile': '4. Player on Phone',
    'view.dm.title': 'The Dungeon Master’s Booth',
    'view.dm.desc':
      'Prep in a private preview without showing anything to the table, run the cast and monsters in the scene or on the 2D tactical map, conduct music and 3D effects, and only trigger AI twists when you want them.',
    'view.dm.b1': '<strong>Private Preview (Private Sync / Live):</strong> browse locations and maps without spoiling anything for the players.',
    'view.dm.b2': '<strong>Scene Cast &amp; 2D Tokens:</strong> add PCs, NPCs and monsters in one click, then track HP and Fog of War.',
    'view.dm.b3': '<strong>Optional AI Director:</strong> Tension Meter, Whisper Cards and Blind Drops anchored to your Sacred Rails.',
    'view.dm.b4': '<strong>Phone Remote:</strong> run initiative, secret rolls, whispers, music and the TV from your phone while the booth stays on the computer.',
    'view.dm.shot1.label': 'Scene & Cast',
    'view.dm.shot1.alt': 'DM Booth showing the scene with the PC and NPC cast',
    'view.dm.shot2.label': '2D Tactical Map',
    'view.dm.shot2.alt': 'DM Booth showing the 2D tactical map with tokens',
    'view.dm.shot3.label': 'Phone Remote',
    'view.dm.shot3.alt': 'DM remote on a phone: initiative order, current turn, Next turn button and quick HP controls',
    'view.tv.title': 'Public TV Screen for In-Person Sessions',
    'view.tv.desc':
      'Open it on a second monitor or smart TV (/?view=tv): the players around the table only see the scenes, cast, revealed maps and handouts the DM puts up, never the secret notes.',
    'view.tv.b1': '<strong>Zero Spoilers:</strong> no DM panels, plot secrets or hidden tokens ever show up on the TV.',
    'view.tv.b2': '<strong>1-Click Cast to TV:</strong> show NPC, monster or item portraits straight from their card.',
    'view.tv.b3': '<strong>Room Audio:</strong> music and ambience play from the TV while 3D effects go to the phones.',
    'view.tv.shot1.label': 'TV — Scene',
    'view.tv.shot1.alt': 'TV Screen view in Scene mode',
    'view.tv.shot2.label': 'TV — Tactical Map',
    'view.tv.shot2.alt': 'TV Screen view in Tactical Map mode',
    'view.playerDesktop.title': 'Player View on Desktop (Remote or Laptop)',
    'view.playerDesktop.desc':
      'Each player picks their character in the Lobby and lands in a clean interface with the shared map, a full 5e character sheet, the journal and dice rolling.',
    'view.playerDesktop.b1': '<strong>Interactive 5e Sheet:</strong> ability scores, 1-click skill checks, HP, Inspiration, spell slots and rests.',
    'view.playerDesktop.b2': '<strong>Chat, Dice &amp; Whispers:</strong> /r 1d20+5, /w DM for secret messages, voice via Whisper or chat only.',
    'view.playerDesktop.b3': '<strong>Shared Journal:</strong> a canonical timeline of events and recaps of previous sessions.',
    'view.playerDesktop.shot1.label': 'Table + Character Sheet',
    'view.playerDesktop.shot1.alt': 'Player view on desktop with the map and character sheet',
    'view.playerMobile.title': 'Phone & Tablet View for Playing at the Table',
    'view.playerMobile.desc':
      'A dedicated mobile layout below 1024px with a 4-tab bottom bar: perfect when the group sits around a real table without laptops.',
    'view.playerMobile.b1': '<strong>4-Tab Navigation:</strong> Sheet, Table (the map opens centered on your token), Chat &amp; Dice, Journal.',
    'view.playerMobile.b2': '<strong>Direct 3D Audio:</strong> keep ambient audio muted on your phone and only get the sounds aimed at your PC.',
    'view.playerMobile.b3': '<strong>In-Person Mic Control:</strong> push-to-talk or automatic anti-echo dB arbitration.',
    'view.playerMobile.shot1.label': 'Phone 390×844',
    'view.playerMobile.shot1.alt': 'Player view on a phone',
    'features.eyebrow': 'Built for real game nights',
    'features.title': 'Everything your table needs, online or in the living room',
    'features.pdf.title': 'Prep Studio from PDF Books',
    'features.pdf.body':
      'Upload your sourcebook or notes: deterministic extraction of locations, maps from the PDF, NPCs, monsters, items, plot threads and a session run sheet.',
    'features.map.title': 'Tactical Map & Fog of War',
    'features.map.body':
      'Interactive grid, ruler, ping, AoE templates (sphere, cone, line), a 5e initiative tracker, and new maps stay covered by default until the DM reveals them.',
    'features.tv.title': 'In-Person Mode + TV Screen',
    'features.tv.body':
      'A clean TV display with portraits or handouts as overlays. No DM secrets on screen, and separate audio control for the room and each seat.',
    'features.audio.title': '4-Channel Audio & dB Mic Control',
    'features.audio.body':
      'Music + two ambience layers + SFX/TTS, spatial sounds sent to one specific player’s phone, and an anti-echo filter for microphones sitting close together.',
    'features.world.title': 'World Graph & Canon Memory',
    'features.world.body':
      'A relationship map with hidden secrets, a searchable canonical timeline, a DM notebook and an automatic “Previously on…” recap.',
    'features.sheet.title': 'Character Sheet & Mobile Touch UI',
    'features.sheet.body':
      '1-click d20 rolls, advantage, spell slots, short/long rests, secret `/w` whispers and 4-tab navigation on phones.',
    'ai.eyebrow': 'No GPU required',
    'ai.title': 'Pick your engine: Local, Cloud BYOK or No AI',
    'ai.sub': 'Switch modes at any time, straight from the Lobby, in the <strong>Configure AI</strong> panel.',
    'ai.cloud.badge': 'Best pick without a GPU',
    'ai.cloud.title': 'Cloud BYOK (API Key)',
    'ai.cloud.sub': 'Runs great on any laptop, mini-PC or small VPS.',
    'ai.cloud.b1':
      '1-click presets for <strong>Google Gemini</strong> (generous free tier), <strong>OpenAI</strong>, <strong>Groq</strong> and <strong>OpenRouter</strong>.',
    'ai.cloud.b2': 'Very low pay-as-you-go costs in practice (~€0.05–€0.25 per session for text).',
    'ai.cloud.b3': 'Optionally also for images, Whisper transcription and TTS voices.',
    'ai.local.badge': 'Full Privacy',
    'ai.local.title': '100% Local',
    'ai.local.sub': 'For anyone with a PC or server running Ollama, Whisper and FLUX.',
    'ai.local.b1': 'Ollama models (e.g. Gemma / Qwen) + FLUX worker + Piper TTS.',
    'ai.local.b2': 'Built-in VRAM queue arbitration for shared GPUs.',
    'ai.local.b3': 'No data leaves your network, no per-token costs.',
    'ai.none.badge': 'Zero Setup',
    'ai.none.title': 'Table Only (No AI)',
    'ai.none.sub': 'Ready in 30 seconds if you just want the digital table.',
    'ai.none.b1': 'Tactical maps, Fog of War, tokens, initiative, 5e character sheets and dice.',
    'ai.none.b2': 'TV screen, 4-channel music and the browser’s built-in TTS.',
    'ai.none.b3': 'No API key or AI server needed.',
    'dl.eyebrow': 'Open Source • Self-Hosted',
    'dl.title': 'Download and run it in 2 minutes',
    'dl.body':
      'Clone the repository from GitHub or download the ZIP. Runs on Windows, Linux and macOS with Node.js 22+ or Docker Compose.',
    'dl.github': 'Go to GitHub',
    'dl.zip': 'Download ZIP (.zip)',
    'dl.tab.node': 'Node.js (Quick)',
    'dl.tab.docker': 'Docker Compose',
    'dl.copy': 'Copy',
    'dl.copied': 'Copied!',
    'dl.dockerComment': '# Optional: set AI_MODE=cloud or use "Configure AI" in the Lobby',
    'footer.brand': '<strong>Living Table</strong> — AI Co-DM Studio',
    'footer.lobby': 'Lobby Preview',
    'footer.repo': 'GitHub Repository',
    'footer.legal':
      'Code licensed under the <a href="https://github.com/AlexLUnder/living-table/blob/main/LICENSE" target="_blank" rel="noopener noreferrer">MIT</a> license. Living Table is an independent project, not affiliated with, endorsed or sponsored by Wizards of the Coast. Dungeons &amp; Dragons and D&amp;D are trademarks of Wizards of the Coast LLC, mentioned here only to describe compatibility with the fifth edition rules.',
    'lightbox.close': 'Close preview',
    'lightbox.alt': 'Enlarged Living Table preview',
    'lightbox.fallbackAlt': 'Living Table preview',
  },
  it: {
    'meta.title': 'Living Table — Tavolo D&D Ibrido con Co-DM AI',
    'meta.description':
      'Tavolo virtuale open-source per D&D 5e con Co-DM AI, Schermo TV in presenza, Audio 3D, mappe tattiche 2D e supporto 100% Locale o Cloud BYOK.',
    'brand.tagline': 'AI Co-DM Studio',
    'nav.label': 'Navigazione principale',
    'nav.demo': 'Demo',
    'nav.views': 'Le 4 Viste',
    'nav.features': 'Funzionalità',
    'nav.aiMode': 'Locale o Cloud',
    'nav.quickstart': 'Avvio Rapido',
    'lang.label': 'Lingua',
    'cta.download': 'Scarica su GitHub',
    'hero.eyebrow': 'Open Source • D&D 5e • Tavolo Ibrido',
    'hero.title': 'Il tavolo D&amp;D con Co-DM AI.<br /><span>In presenza sulla TV o da remoto.</span>',
    'hero.lead':
      'Un unico studio web self-hosted per Dungeon Master e giocatori: trasforma i PDF in campagne vive, proietta scene e mappe tattiche sul televisore senza spoiler, gestisci l’audio 3D al tavolo e scegli se usare <strong>AI Locale (Ollama + FLUX)</strong>, la tua <strong>API Key Cloud (BYOK)</strong> oppure nessuna AI.',
    'hero.explore': 'Esplora le 4 viste',
    'hero.pill1': 'Schermo TV Pubblico',
    'hero.pill2': 'Smartphone & Tablet Ready',
    'hero.pill3': 'Cloud BYOK (Gemini / OpenAI / Groq)',
    'hero.pill4': '100% Locale o Solo Tavolo',
    'hero.videoTitle': 'Walkthrough reale — Le Ombre di Valdris',
    'hero.videoFallback': 'Il tuo browser non supporta i video HTML5.',
    'views.eyebrow': 'Esperienza su misura per ogni ruolo',
    'views.title': 'Quattro viste sincronizzate in tempo reale',
    'views.sub': 'Dal notebook del Master al televisore del salotto, fino allo smartphone di ogni giocatore.',
    'views.tablist': 'Viste Living Table',
    'views.tab.dm': '1. Regia DM (Desktop)',
    'views.tab.tv': '2. Schermo TV Pubblico',
    'views.tab.playerDesktop': '3. Giocatore Desktop',
    'views.tab.playerMobile': '4. Giocatore Smartphone',
    'view.dm.title': 'Cabina di Regia del Dungeon Master',
    'view.dm.desc':
      'Prepara la sessione in anteprima privata senza mostrare nulla al tavolo, controlla cast e mostri in scena o sulla mappa tattica 2D, orchestra musica ed effetti 3D e attiva gli imprevisti AI solo quando servono.',
    'view.dm.b1': '<strong>Anteprima Privata (Sync Privato / Live):</strong> esplora luoghi e mappe senza spoiler ai giocatori.',
    'view.dm.b2': '<strong>Cast Scena &amp; Token 2D:</strong> aggiungi PG, NPC e mostri con un clic e gestisci HP e Fog of War.',
    'view.dm.b3': '<strong>AI Director opzionale:</strong> Tension Meter, Whisper Cards e Blind Drop ancorati ai Sacred Rails.',
    'view.dm.b4': '<strong>Telecomando sul telefono:</strong> iniziativa, tiri segreti, sussurri, musica e TV dal telefono, mentre la regia resta sul computer.',
    'view.dm.shot1.label': 'Scena & Cast',
    'view.dm.shot1.alt': 'Regia DM Scena con Cast PG e NPC',
    'view.dm.shot2.label': 'Mappa Tattica 2D',
    'view.dm.shot2.alt': 'Regia DM Mappa Tattica 2D visibile con token',
    'view.dm.shot3.label': 'Telecomando su Smartphone',
    'view.dm.shot3.alt': 'Telecomando DM su smartphone: ordine di iniziativa, turno corrente, pulsante Turno successivo e PF rapidi',
    'view.tv.title': 'Schermo TV Pubblico per Sessioni in Presenza',
    'view.tv.desc':
      'Apri su un secondo monitor o smart TV (/?view=tv): mostra ai giocatori al tavolo solo scene, cast, mappe rivelate ed handout proiettati dal DM, senza note segrete.',
    'view.tv.b1': '<strong>Zero Spoiler:</strong> nessun pannello DM, segreto di trama o token nascosto compare sulla TV.',
    'view.tv.b2': '<strong>Proietta in TV 1-Click:</strong> mostra ritratti di NPC, mostri o oggetti direttamente dalla scheda.',
    'view.tv.b3': '<strong>Audio Centrale:</strong> musica e atmosfera suonano dalla TV mentre gli effetti 3D vanno sui telefoni.',
    'view.tv.shot1.label': 'TV — Scena',
    'view.tv.shot1.alt': 'Vista Schermo TV in modalità Scena',
    'view.tv.shot2.label': 'TV — Mappa Tattica',
    'view.tv.shot2.alt': 'Vista Schermo TV in modalità Mappa Tattica',
    'view.playerDesktop.title': 'Vista Giocatore Desktop (Remoto o Laptop)',
    'view.playerDesktop.desc':
      'Ogni giocatore sceglie il proprio personaggio dalla Lobby ed entra in un’interfaccia pulita con mappa condivisa, scheda 5e completa, diario e tiro dadi.',
    'view.playerDesktop.b1': '<strong>Scheda 5e Interattiva:</strong> caratteristiche, tiri abilità 1-click, HP, Ispirazione, slot e riposi.',
    'view.playerDesktop.b2': '<strong>Chat, Dadi &amp; Sussurri:</strong> /r 1d20+5, /w DM per messaggi segreti, parlato Whisper o solo chat.',
    'view.playerDesktop.b3': '<strong>Diario Condiviso:</strong> timeline canonica degli eventi e recap delle sessioni precedenti.',
    'view.playerDesktop.shot1.label': 'Tavolo + Scheda PG',
    'view.playerDesktop.shot1.alt': 'Vista Giocatore Desktop con mappa e scheda',
    'view.playerMobile.title': 'Vista Smartphone & Tablet per Giocare al Tavolo',
    'view.playerMobile.desc':
      'Layout mobile dedicato sotto i 1024px con barra inferiore a 4 tab: ideale quando il gruppo gioca intorno a un tavolo reale senza portatili.',
    'view.playerMobile.b1': '<strong>Navigazione a 4 Tab:</strong> Scheda, Tavolo (la mappa si apre centrata sul tuo token), Chat &amp; Dadi, Diario.',
    'view.playerMobile.b2': '<strong>Audio 3D Diretto:</strong> puoi tenere l’audio ambiente spento sul telefono e ricevere solo suoni mirati al tuo PG.',
    'view.playerMobile.b3': '<strong>Controllo Microfono in Presenza:</strong> Push-to-Talk o arbitraggio dB automatico anti-eco.',
    'view.playerMobile.shot1.label': 'Smartphone 390×844',
    'view.playerMobile.shot1.alt': 'Vista Giocatore su Smartphone',
    'features.eyebrow': 'Costruito per giocare davvero',
    'features.title': 'Tutto ciò che serve al tavolo, remoto o in salotto',
    'features.pdf.title': 'Prep Studio da Manuali PDF',
    'features.pdf.body':
      'Carica il tuo manuale o appunti: estrazione deterministica di luoghi, mappe dal PDF, NPC, mostri, oggetti, fili narrativi e scaletta serata.',
    'features.map.title': 'Mappa Tattica & Nebbia di Guerra',
    'features.map.body':
      'Griglia interattiva, righello, ping, template AoE (sfera, cono, linea), tracker iniziativa 5e e nuove mappe coperte di default finché il DM non le svela.',
    'features.tv.title': 'Modalità In Presenza + Schermo TV',
    'features.tv.body':
      'Proiezione pulita su TV con ritratti o handout in overlay. Zero segreti DM visibili, controllo audio separato per sala e postazioni.',
    'features.audio.title': 'Audio a 4 Canali & Microfono dB',
    'features.audio.body':
      'Musica + doppio ambiente + SFX/TTS e suoni spaziali indirizzati allo smartphone di un preciso giocatore, più filtro anti-eco tra microfoni vicini.',
    'features.world.title': 'World Graph & Memoria Canonica',
    'features.world.body':
      'Mappa delle relazioni con segreti nascosti, timeline canonica ricercabile, taccuino DM e recap automatico “Nelle puntate precedenti…”.',
    'features.sheet.title': 'Scheda PG & Mobile Touch UI',
    'features.sheet.body':
      'Tiri d20 1-click, vantaggio, slot incantesimi, riposi brevi/lunghi, sussurri segreti `/w` e navigazione a 4 tab su telefono.',
    'ai.eyebrow': 'Nessuna GPU obbligatoria',
    'ai.title': 'Scegli il tuo motore: Locale, Cloud BYOK o Senza AI',
    'ai.sub': 'Puoi cambiare modalità in qualsiasi momento direttamente dalla Lobby tramite il pannello <strong>Configura AI</strong>.',
    'ai.cloud.badge': 'Consigliato senza GPU',
    'ai.cloud.title': 'Cloud BYOK (API Key)',
    'ai.cloud.sub': 'Perfetto su qualsiasi portatile, mini-PC o VPS leggero.',
    'ai.cloud.b1':
      'Preset 1-click per <strong>Google Gemini</strong> (ottimo piano free), <strong>OpenAI</strong>, <strong>Groq</strong> e <strong>OpenRouter</strong>.',
    'ai.cloud.b2': 'Costi reali a consumo bassissimi (~€0,05–€0,25 a sessione per testo).',
    'ai.cloud.b3': 'Opzionale anche per immagini, trascrizione Whisper e voci TTS.',
    'ai.local.badge': 'Privacy Totale',
    'ai.local.title': '100% Locale',
    'ai.local.sub': 'Per chi ha un PC o server con Ollama, Whisper e FLUX.',
    'ai.local.b1': 'Modelli Ollama (es. Gemma / Qwen) + worker FLUX + Piper TTS.',
    'ai.local.b2': 'Arbitraggio coda VRAM incluso per GPU condivise.',
    'ai.local.b3': 'Zero dati inviati all’esterno, zero costi per token.',
    'ai.none.badge': 'Zero Configurazione',
    'ai.none.title': 'Solo Tavolo (No-AI)',
    'ai.none.sub': 'Pronto in 30 secondi se vuoi solo il tavolo digitale.',
    'ai.none.b1': 'Mappe tattiche, Fog of War, token, iniziativa, schede 5e e dadi.',
    'ai.none.b2': 'Schermo TV, musica a 4 canali e TTS integrato del browser.',
    'ai.none.b3': 'Nessuna API key o server AI richiesto.',
    'dl.eyebrow': 'Open Source • Self-Hosted',
    'dl.title': 'Scarica e avvia in 2 minuti',
    'dl.body':
      'Clona il repository da GitHub oppure scarica lo ZIP. Funziona su Windows, Linux e macOS con Node.js 22+ o Docker Compose.',
    'dl.github': 'Vai su GitHub',
    'dl.zip': 'Scarica ZIP (.zip)',
    'dl.tab.node': 'Node.js (Rapido)',
    'dl.tab.docker': 'Docker Compose',
    'dl.copy': 'Copia',
    'dl.copied': 'Copiato!',
    'dl.dockerComment': '# Opzionale: imposta AI_MODE=cloud o usa "Configura AI" nella Lobby',
    'footer.brand': '<strong>Living Table</strong> — AI Co-DM Studio',
    'footer.lobby': 'Anteprima Lobby',
    'footer.repo': 'GitHub Repository',
    'footer.legal':
      'Codice con licenza <a href="https://github.com/AlexLUnder/living-table/blob/main/LICENSE" target="_blank" rel="noopener noreferrer">MIT</a>. Living Table è un progetto indipendente, non affiliato, approvato o sponsorizzato da Wizards of the Coast. Dungeons &amp; Dragons e D&amp;D sono marchi di Wizards of the Coast LLC, citati qui solo per descrivere la compatibilità con le regole della quinta edizione.',
    'lightbox.close': 'Chiudi anteprima',
    'lightbox.alt': 'Anteprima ingrandita Living Table',
    'lightbox.fallbackAlt': 'Anteprima Living Table',
  },
};

// Text for each view comes from I18N via its key prefix. A shot may optionally carry
// per-language images as `srcEn` / `srcIt`; `src` is the shared default.
const VIEWS = {
  dm: {
    key: 'view.dm',
    bullets: ['b1', 'b2', 'b3', 'b4'],
    shots: [
      { key: 'shot1', src: 'assets/dm-scene.webp', srcEn: 'assets/en/dm-scene.webp' },
      { key: 'shot2', src: 'assets/dm-map.webp', srcEn: 'assets/en/dm-map.webp' },
      { key: 'shot3', src: 'assets/dm-remote.webp', srcEn: 'assets/en/dm-remote.webp', mobile: true },
    ],
  },
  tv: {
    key: 'view.tv',
    shots: [
      { key: 'shot1', src: 'assets/tv-scene.webp', srcEn: 'assets/en/tv-scene.webp' },
      { key: 'shot2', src: 'assets/tv-map.webp', srcEn: 'assets/en/tv-map.webp' },
    ],
  },
  'player-desktop': {
    key: 'view.playerDesktop',
    shots: [{ key: 'shot1', src: 'assets/player-desktop.webp', srcEn: 'assets/en/player-desktop.webp' }],
  },
  'player-mobile': {
    key: 'view.playerMobile',
    shots: [{ key: 'shot1', src: 'assets/player-mobile.webp', srcEn: 'assets/en/player-mobile.webp', mobile: true }],
  },
};

const SNIPPET_BASE = `git clone https://github.com/AlexLUnder/living-table.git
cd living-table
cp .env.example .env`;

const SNIPPETS = {
  node: () => `${SNIPPET_BASE}
npm install
npm run dev`,
  docker: () => `${SNIPPET_BASE}
${t('dl.dockerComment')}
docker compose up -d --build`,
};

function readStoredLang() {
  try {
    return localStorage.getItem(LANG_STORAGE_KEY);
  } catch {
    return null;
  }
}

function detectLang() {
  try {
    const fromUrl = new URLSearchParams(window.location.search).get('lang');
    if (fromUrl && LANGS.includes(fromUrl.toLowerCase())) return fromUrl.toLowerCase();
  } catch {
    // URL non leggibile: si passa alle altre fonti
  }
  const stored = readStoredLang();
  if (stored && LANGS.includes(stored)) return stored;
  const nav = (navigator.language || '').toLowerCase();
  return nav.startsWith('it') ? 'it' : 'en';
}

let currentLang = detectLang();
let currentView = 'dm';
let currentShotIdx = 0;
let currentSnippet = 'node';

function t(key) {
  const dict = I18N[currentLang] || I18N.en;
  if (key in dict) return dict[key];
  return key in I18N.en ? I18N.en[key] : key;
}

function langSuffix() {
  return currentLang.charAt(0).toUpperCase() + currentLang.slice(1);
}

// Swap an element attribute to a per-language override (data-<name>-<lang>) when present,
// otherwise restore the original value saved the first time an override was applied.
function applyLangOverride(el, attr) {
  const override = el.getAttribute(`data-${attr}-${currentLang}`);
  const defaultAttr = `data-${attr}-default`;
  if (override !== null) {
    if (!el.hasAttribute(defaultAttr)) el.setAttribute(defaultAttr, el.getAttribute(attr) || '');
    if (el.getAttribute(attr) === override) return false;
    el.setAttribute(attr, override);
    return true;
  }
  if (el.hasAttribute(defaultAttr)) {
    const original = el.getAttribute(defaultAttr) || '';
    if (el.getAttribute(attr) === original) return false;
    el.setAttribute(attr, original);
    return true;
  }
  return false;
}

function applyMediaOverrides() {
  document.querySelectorAll('img[data-src-en], img[data-src-it]').forEach((img) => {
    applyLangOverride(img, 'src');
  });
  document.querySelectorAll('video').forEach((video) => {
    let changed = applyLangOverride(video, 'poster');
    if (video.matches('[data-src-en], [data-src-it]')) changed = applyLangOverride(video, 'src') || changed;
    video.querySelectorAll('source[data-src-en], source[data-src-it]').forEach((source) => {
      changed = applyLangOverride(source, 'src') || changed;
    });
    if (changed && video.querySelector('source')) video.load();
  });
}

function applyTranslations() {
  document.documentElement.lang = currentLang;

  document.querySelectorAll('[data-i18n]').forEach((el) => {
    el.textContent = t(el.getAttribute('data-i18n'));
  });
  document.querySelectorAll('[data-i18n-html]').forEach((el) => {
    el.innerHTML = t(el.getAttribute('data-i18n-html'));
  });
  document.querySelectorAll('[data-i18n-attr]').forEach((el) => {
    (el.getAttribute('data-i18n-attr') || '').split(';').forEach((pair) => {
      const idx = pair.indexOf(':');
      if (idx < 1) return;
      const attr = pair.slice(0, idx).trim();
      const key = pair.slice(idx + 1).trim();
      if (attr && key) el.setAttribute(attr, t(key));
    });
  });

  document.querySelectorAll('[data-lang]').forEach((btn) => {
    const active = btn.getAttribute('data-lang') === currentLang;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-pressed', active ? 'true' : 'false');
  });

  applyMediaOverrides();
}

function setLang(lang, persist) {
  if (!LANGS.includes(lang)) return;
  currentLang = lang;
  if (persist) {
    try {
      localStorage.setItem(LANG_STORAGE_KEY, lang);
    } catch {
      // localStorage non disponibile
    }
    // Keep an explicit ?lang= in the URL in sync, so a reload shows the chosen language.
    try {
      const url = new URL(window.location.href);
      if (url.searchParams.has('lang')) {
        url.searchParams.set('lang', lang);
        history.replaceState(null, '', url.toString());
      }
    } catch {
      // history/URL non disponibili
    }
  }
  applyTranslations();
  renderView();
  renderSnippet();
}

const mediaBox = document.getElementById('view-media-box');
const subtoggle = document.getElementById('view-subtoggle');
const titleEl = document.getElementById('view-title');
const descEl = document.getElementById('view-desc');
const bulletsEl = document.getElementById('view-bullets');
const lightbox = document.getElementById('lightbox');
const lightboxImg = document.getElementById('lightbox-img');

function openLightbox(src, alt) {
  if (!lightbox || !lightboxImg) return;
  lightboxImg.src = src;
  lightboxImg.alt = alt || t('lightbox.fallbackAlt');
  lightbox.hidden = false;
}

function shotSrc(shot) {
  return shot[`src${langSuffix()}`] || shot.src;
}

function renderView() {
  const v = VIEWS[currentView];
  if (!v || !mediaBox || !subtoggle || !titleEl || !descEl || !bulletsEl) return;

  const shot = v.shots[currentShotIdx] || v.shots[0];
  const src = shotSrc(shot);
  const alt = t(`${v.key}.${shot.key}.alt`);
  mediaBox.innerHTML = '';
  const img = document.createElement('img');
  img.src = src;
  img.alt = alt;
  img.className = shot.mobile ? 'stage-img mobile-shot' : 'stage-img';
  img.addEventListener('click', () => openLightbox(src, alt));
  mediaBox.appendChild(img);

  subtoggle.innerHTML = '';
  if (v.shots.length > 1) {
    v.shots.forEach((s, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `sub-btn${idx === currentShotIdx ? ' active' : ''}`;
      btn.textContent = t(`${v.key}.${s.key}.label`);
      btn.addEventListener('click', () => {
        currentShotIdx = idx;
        renderView();
      });
      subtoggle.appendChild(btn);
    });
  }

  titleEl.textContent = t(`${v.key}.title`);
  descEl.textContent = t(`${v.key}.desc`);
  bulletsEl.innerHTML = (v.bullets || ['b1', 'b2', 'b3']).map((b) => `<li>${t(`${v.key}.${b}`)}</li>`).join('');
}

document.querySelectorAll('.tab-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    const viewKey = btn.getAttribute('data-view');
    if (!viewKey || !VIEWS[viewKey]) return;
    currentView = viewKey;
    currentShotIdx = 0;
    document.querySelectorAll('.tab-btn').forEach((b) => {
      const active = b === btn;
      b.classList.toggle('active', active);
      b.setAttribute('aria-selected', active ? 'true' : 'false');
    });
    renderView();
  });
});

const codeOut = document.querySelector('#code-output code');
const copyBtn = document.getElementById('copy-code-btn');
let copyResetTimer = null;

function renderSnippet() {
  if (codeOut && SNIPPETS[currentSnippet]) codeOut.textContent = SNIPPETS[currentSnippet]();
}

document.querySelectorAll('.code-tab').forEach((btn) => {
  btn.addEventListener('click', () => {
    const key = btn.getAttribute('data-snippet');
    if (!key || !SNIPPETS[key] || !codeOut) return;
    document.querySelectorAll('.code-tab').forEach((b) => b.classList.toggle('active', b === btn));
    currentSnippet = key;
    renderSnippet();
  });
});

if (copyBtn && codeOut) {
  copyBtn.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(codeOut.textContent || '');
      copyBtn.textContent = t('dl.copied');
      clearTimeout(copyResetTimer);
      copyResetTimer = setTimeout(() => {
        copyBtn.textContent = t('dl.copy');
      }, 1500);
    } catch {
      // Clipboard non disponibile
    }
  });
}

document.querySelectorAll('[data-zoomable-href]').forEach((link) => {
  link.addEventListener('click', (e) => {
    e.preventDefault();
    const href =
      link.getAttribute(`data-zoomable-href-${currentLang}`) || link.getAttribute('data-zoomable-href');
    if (href) openLightbox(href, link.textContent || 'Living Table');
  });
});

document.querySelectorAll('[data-lang]').forEach((btn) => {
  btn.addEventListener('click', () => setLang(btn.getAttribute('data-lang'), true));
});

document.getElementById('lightbox-close')?.addEventListener('click', () => {
  if (lightbox) lightbox.hidden = true;
});

lightbox?.addEventListener('click', (e) => {
  if (e.target === lightbox) lightbox.hidden = true;
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && lightbox && !lightbox.hidden) {
    lightbox.hidden = true;
  }
});

applyTranslations();
renderView();
renderSnippet();
