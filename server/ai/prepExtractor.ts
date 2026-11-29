import { getCampaignSnapshot } from '../db.js';
import type { PrepExtractionBundle } from '../types.js';
import { chatJson, OllamaOfflineError } from './ollamaClient.js';
import { gpuArbiter } from './gpuArbiter.js';

function fallbackExtraction(chapterTitle: string, text: string): PrepExtractionBundle {
  const sentences = text
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 15);
  const summary = sentences.slice(0, 2).join(' ') || text.slice(0, 220);

  return {
    locations: [
      {
        name: chapterTitle.slice(0, 60),
        description: summary,
        mood: 'mystery',
        ambience: 'wind',
      },
    ],
    npcs: [],
    relations: [],
    monsters: [
      {
        name: `Guardiano di ${chapterTitle.slice(0, 28)}`,
        cr: '2',
        hp: 32,
        ac: 14,
        sizeCells: 1,
        attacks: 'Arma da mischia +5 (1d8+3)',
        abilities: 'Allerta e imboscata',
        notes: 'Estratto automaticamente come bozza.',
      },
    ],
    items: [
      {
        name: `Indizio: ${chapterTitle.slice(0, 32)}`,
        itemType: 'indizio',
        rarity: 'Comune',
        description: sentences[0] ?? summary,
        dmSecret: 'Collegato al capitolo caricato.',
      },
    ],
    plotThreads: [
      {
        title: `Mistero di ${chapterTitle.slice(0, 40)}`,
        description: summary,
        urgency: 3,
      },
    ],
    sessionBeats: [
      {
        title: chapterTitle.slice(0, 60),
        summary,
        locationName: chapterTitle.slice(0, 60),
        monsterNames: [`Guardiano di ${chapterTitle.slice(0, 28)}`],
        itemNames: [`Indizio: ${chapterTitle.slice(0, 32)}`],
        dmNotes: 'Scena estratta dal testo sorgente.',
      },
    ],
  };
}

export async function extractPrepBundle(
  campaignId: number,
  chapterTitle: string,
  text: string
): Promise<PrepExtractionBundle> {
  const snap = getCampaignSnapshot(campaignId, 'dm');
  const existingChars = snap?.characters.map((c) => c.name).join(', ') ?? '';
  const existingNpcs = snap?.npcs.map((n) => n.name).join(', ') ?? '';

  const systemPrompt = `Sei l'Assistente di Preparazione Campagna per un Dungeon Master di D&D 5e.
Analizza l'estratto di libro/avventura/appunti fornito e trasforma il materiale in entità strutturate pronte per il gioco in italiano.
PG già in campagna: ${existingChars || 'nessuno'}
NPC già in campagna: ${existingNpcs || 'nessuno'}

Rispondi SOLO in JSON valido con esattamente queste chiavi:
{
  "locations": [
    { "name": "Nome luogo", "description": "Descrizione evocativa (2 frasi)", "mood": "calm|tavern|mystery|tension|combat|boss|sad", "ambience": "none|rain|fireplace|forest_night|dungeon_drips|crowd|wind" }
  ],
  "npcs": [
    { "name": "Nome NPC", "role": "Ruolo", "personality": "Tratti", "goals": "Obiettivo", "secrets": "Segreto solo DM" }
  ],
  "relations": [
    { "sourceName": "Nome A", "targetName": "Nome B", "relationType": "alleato|rivale|segreto|famiglia|debito|nemico|fazione", "description": "Legame", "secretDm": true }
  ],
  "monsters": [
    { "name": "Nome Creatura", "cr": "1|2|...", "hp": 26, "ac": 14, "sizeCells": 1, "attacks": "Attacco +5 (1d8+3)", "abilities": "Capacità speciali", "notes": "Tattica" }
  ],
  "items": [
    { "name": "Nome Oggetto/Indizio", "itemType": "arma|armatura|pozione|oggetto_magico|indizio|tesoro", "rarity": "Comune|Non Comune|Raro|Unico", "description": "Descrizione pubblica", "dmSecret": "Nota segreta DM" }
  ],
  "plotThreads": [
    { "title": "Titolo filo narrativo", "description": "Cosa può accadere", "urgency": 3 }
  ],
  "sessionBeats": [
    { "title": "Titolo scena scaletta", "summary": "Cosa succede in questa scena", "locationName": "Nome luogo collegato", "monsterNames": ["Nome Creatura"], "itemNames": ["Nome Oggetto/Indizio"], "dmNotes": "Consigli per il DM" }
  ]
}
Estrai solo ciò che è realmente presente o chiaramente deducibile dal testo (max 4 elementi per lista).`;

  try {
    const res = await gpuArbiter.runHeavyLlm(() =>
      chatJson<PrepExtractionBundle>(
        'heavy',
        systemPrompt,
        `TITOLO CAPITOLO: ${chapterTitle}\n\nTESTO:\n${text.slice(0, 6500)}`
      )
    );
    const d = res.data;
    return {
      locations: Array.isArray(d.locations) ? d.locations : [],
      npcs: Array.isArray(d.npcs) ? d.npcs : [],
      relations: Array.isArray(d.relations) ? d.relations : [],
      monsters: Array.isArray(d.monsters) ? d.monsters : [],
      items: Array.isArray(d.items) ? d.items : [],
      plotThreads: Array.isArray(d.plotThreads) ? d.plotThreads : [],
      sessionBeats: Array.isArray(d.sessionBeats) ? d.sessionBeats : [],
    };
  } catch (err) {
    if (!(err instanceof OllamaOfflineError)) {
      console.warn('[PrepExtractor] Fallback locale:', err);
    }
    return fallbackExtraction(chapterTitle, text);
  }
}
