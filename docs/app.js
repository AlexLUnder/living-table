const VIEWS = {
  dm: {
    title: 'Cabina di Regia del Dungeon Master',
    desc: 'Prepara la sessione in anteprima privata senza mostrare nulla al tavolo, controlla cast e mostri in scena o sulla mappa tattica 2D, orchestra musica ed effetti 3D e attiva gli imprevisti AI solo quando servono.',
    bullets: [
      '<strong>Anteprima Privata (Sync Privato / Live):</strong> esplora luoghi e mappe senza spoiler ai giocatori.',
      '<strong>Cast Scena &amp; Token 2D:</strong> aggiungi PG, NPC e mostri con un clic e gestisci HP e Fog of War.',
      '<strong>AI Director opzionale:</strong> Tension Meter, Whisper Cards e Blind Drop ancorati ai Sacred Rails.',
    ],
    shots: [
      { label: 'Scena & Cast', src: 'assets/dm-scene.webp', alt: 'Regia DM Scena con Cast PG e NPC' },
      { label: 'Mappa Tattica 2D', src: 'assets/dm-map.webp', alt: 'Regia DM Mappa Tattica 2D visibile con token' },
    ],
  },
  tv: {
    title: 'Schermo TV Pubblico per Sessioni in Presenza',
    desc: 'Apri su un secondo monitor o smart TV (/?view=tv): mostra ai giocatori al tavolo solo scene, cast, mappe rivelate ed handout proiettati dal DM, senza note segrete.',
    bullets: [
      '<strong>Zero Spoiler:</strong> nessun pannello DM, segreto di trama o token nascosto compare sulla TV.',
      '<strong>Proietta in TV 1-Click:</strong> mostra ritratti di NPC, mostri o oggetti direttamente dalla scheda.',
      '<strong>Audio Centrale:</strong> musica e atmosfera suonano dalla TV mentre gli effetti 3D vanno sui telefoni.',
    ],
    shots: [
      { label: 'TV — Scena', src: 'assets/tv-scene.webp', alt: 'Vista Schermo TV in modalità Scena' },
      { label: 'TV — Mappa Tattica', src: 'assets/tv-map.webp', alt: 'Vista Schermo TV in modalità Mappa Tattica' },
    ],
  },
  'player-desktop': {
    title: 'Vista Giocatore Desktop (Remoto o Laptop)',
    desc: 'Ogni giocatore sceglie il proprio personaggio dalla Lobby ed entra in un’interfaccia pulita con mappa condivisa, scheda 5e completa, diario e tiro dadi.',
    bullets: [
      '<strong>Scheda 5e Interattiva:</strong> caratteristiche, tiri abilità 1-click, HP, Ispirazione, slot e riposi.',
      '<strong>Chat, Dadi &amp; Sussurri:</strong> /r 1d20+5, /w DM per messaggi segreti, parlato Whisper o solo chat.',
      '<strong>Diario Condiviso:</strong> timeline canonica degli eventi e recap delle sessioni precedenti.',
    ],
    shots: [
      { label: 'Tavolo + Scheda PG', src: 'assets/player-desktop.webp', alt: 'Vista Giocatore Desktop con mappa e scheda' },
    ],
  },
  'player-mobile': {
    title: 'Vista Smartphone & Tablet per Giocare al Tavolo',
    desc: 'Layout mobile dedicato sotto i 1024px con barra inferiore a 4 tab: ideale quando il gruppo gioca intorno a un tavolo reale senza portatili.',
    bullets: [
      '<strong>Navigazione a 4 Tab:</strong> Scheda, Tavolo (mappa zoom/pan), Chat &amp; Dadi, Diario.',
      '<strong>Audio 3D Diretto:</strong> puoi tenere l’audio ambiente spento sul telefono e ricevere solo suoni mirati al tuo PG.',
      '<strong>Controllo Microfono in Presenza:</strong> Push-to-Talk o arbitraggio dB automatico anti-eco.',
    ],
    shots: [
      { label: 'Smartphone 390×844', src: 'assets/player-mobile.webp', alt: 'Vista Giocatore su Smartphone', mobile: true },
    ],
  },
};

const SNIPPETS = {
  node: `git clone https://github.com/AlexLUnder/living-table.git
cd living-table
cp .env.example .env
npm install
npm run dev`,
  docker: `git clone https://github.com/AlexLUnder/living-table.git
cd living-table
cp .env.example .env
# Opzionale: imposta AI_MODE=cloud o usa "Configura AI" nella Lobby
docker compose up -d --build`,
};

let currentView = 'dm';
let currentShotIdx = 0;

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
  lightboxImg.alt = alt || 'Anteprima Living Table';
  lightbox.hidden = false;
}

function renderView() {
  const v = VIEWS[currentView];
  if (!v || !mediaBox || !subtoggle || !titleEl || !descEl || !bulletsEl) return;

  const shot = v.shots[currentShotIdx] || v.shots[0];
  mediaBox.innerHTML = '';
  const img = document.createElement('img');
  img.src = shot.src;
  img.alt = shot.alt;
  img.className = shot.mobile ? 'stage-img mobile-shot' : 'stage-img';
  img.addEventListener('click', () => openLightbox(shot.src, shot.alt));
  mediaBox.appendChild(img);

  subtoggle.innerHTML = '';
  if (v.shots.length > 1) {
    v.shots.forEach((s, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `sub-btn${idx === currentShotIdx ? ' active' : ''}`;
      btn.textContent = s.label;
      btn.addEventListener('click', () => {
        currentShotIdx = idx;
        renderView();
      });
      subtoggle.appendChild(btn);
    });
  }

  titleEl.textContent = v.title;
  descEl.textContent = v.desc;
  bulletsEl.innerHTML = v.bullets.map((b) => `<li>${b}</li>`).join('');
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

document.querySelectorAll('.code-tab').forEach((btn) => {
  btn.addEventListener('click', () => {
    const key = btn.getAttribute('data-snippet');
    if (!key || !SNIPPETS[key] || !codeOut) return;
    document.querySelectorAll('.code-tab').forEach((b) => b.classList.toggle('active', b === btn));
    codeOut.textContent = SNIPPETS[key];
  });
});

if (copyBtn && codeOut) {
  copyBtn.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(codeOut.textContent || '');
      const prev = copyBtn.textContent;
      copyBtn.textContent = 'Copiato!';
      setTimeout(() => {
        copyBtn.textContent = prev || 'Copia';
      }, 1500);
    } catch {
      // Clipboard non disponibile
    }
  });
}

document.querySelectorAll('[data-zoomable-href]').forEach((link) => {
  link.addEventListener('click', (e) => {
    e.preventDefault();
    const href = link.getAttribute('data-zoomable-href');
    if (href) openLightbox(href, link.textContent || 'Living Table');
  });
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

renderView();
