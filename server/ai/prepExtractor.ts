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
  text: string,
  targetLanguage = 'Italiano'
): Promise<PrepExtractionBundle> {
  const snap = getCampaignSnapshot(campaignId, 'dm');
  const existingChars = snap?.characters.map((c) => c.name).join(', ') ?? '';
  const existingNpcs = snap?.npcs.map((n) => n.name).join(', ') ?? '';

  const systemPrompt = `Sei l'Assistente di Preparazione Campagna per un Dungeon Master di D&D 5e.
Il testo sorgente del manuale/avventura può essere in QUALSIASI lingua (inglese, francese, spagnolo, tedesco, italiano, ecc.).
Analizza l'estratto fornito, TRADUCI e ADATTA integralmente TUTTI i contenuti estratti nella lingua di destinazione: "${targetLanguage}" (descrizioni, ruoli, obiettivi, segreti, capacità speciali, note tattiche, titoli e riassunti di scaletta).
Mantieni accurate le meccaniche e le formule di dado D&D 5e (HP, CA/AC, CR, 1d8+3, ecc.).
PG già in campagna: ${existingChars || 'nessuno'}
NPC già in campagna: ${existingNpcs || 'nessuno'}

Rispondi SOLO in JSON valido con esattamente queste chiavi:
{
  "locations": [
    { "name": "Nome luogo in ${targetLanguage}", "description": "Descrizione evocativa (2 frasi) in ${targetLanguage}", "mood": "calm|tavern|mystery|tension|combat|boss|sad", "ambience": "none|rain|fireplace|forest_night|dungeon_drips|crowd|wind" }
  ],
  "npcs": [
    { "name": "Nome NPC", "role": "Ruolo in ${targetLanguage}", "personality": "Tratti in ${targetLanguage}", "goals": "Obiettivo in ${targetLanguage}", "secrets": "Segreto solo DM in ${targetLanguage}" }
  ],
  "relations": [
    { "sourceName": "Nome A", "targetName": "Nome B", "relationType": "alleato|rivale|segreto|famiglia|debito|nemico|fazione", "description": "Legame in ${targetLanguage}", "secretDm": true }
  ],
  "monsters": [
    { "name": "Nome Creatura in ${targetLanguage}", "cr": "1|2|...", "hp": 26, "ac": 14, "sizeCells": 1, "attacks": "Attacco +5 (1d8+3)", "abilities": "Capacità speciali in ${targetLanguage}", "notes": "Tattica in ${targetLanguage}" }
  ],
  "items": [
    { "name": "Nome Oggetto/Indizio in ${targetLanguage}", "itemType": "arma|armatura|pozione|oggetto_magico|indizio|tesoro", "rarity": "Comune|Non Comune|Raro|Unico", "description": "Descrizione pubblica in ${targetLanguage}", "dmSecret": "Nota segreta DM in ${targetLanguage}" }
  ],
  "plotThreads": [
    { "title": "Titolo filo narrativo in ${targetLanguage}", "description": "Cosa può accadere in ${targetLanguage}", "urgency": 3 }
  ],
  "sessionBeats": [
    { "title": "Titolo scena scaletta in ${targetLanguage}", "summary": "Cosa succede in questa scena in ${targetLanguage}", "locationName": "Nome luogo collegato", "monsterNames": ["Nome Creatura"], "itemNames": ["Nome Oggetto/Indizio"], "dmNotes": "Consigli per il DM in ${targetLanguage}" }
  ]
}
Estrai solo ciò che è realmente presente o chiaramente deducibile dal testo (max 4 elementi per lista).`;

  try {
    const res = await gpuArbiter.runHeavyLlm(() =>
      chatJson<PrepExtractionBundle>(
        'heavy',
        systemPrompt,
        `LINGUA TARGET: ${targetLanguage}\nTITOLO CAPITOLO: ${chapterTitle}\n\nTESTO:\n${text.slice(0, 6500)}`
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

export async function translateSourceChunk(
  chapterTitle: string,
  text: string,
  targetLanguage = 'Italiano'
): Promise<{ translatedTitle: string; translatedText: string; usedFallback: boolean }> {
  const systemPrompt = `Sei un traduttore esperto di manuali e avventure di Giochi di Ruolo (D&D 5e).
Traduci integralmente e fedelmente il titolo e il testo del capitolo fornito nella lingua: "${targetLanguage}".
Preserva la struttura in paragrafi/elenchi, i box descrittivi e lascia accurate tutte le statistiche di gioco (CA/AC, HP, tiri salvezza, formule 1d8+3, CD/DC).
Rispondi SOLO in JSON valido con esattamente queste chiavi:
{
  "translatedTitle": "Titolo tradotto",
  "translatedText": "Testo completo tradotto con eventuali a capo"
}`;

  try {
    const res = await gpuArbiter.runHeavyLlm(() =>
      chatJson<{ translatedTitle?: string; translatedText?: string }>(
        'heavy',
        systemPrompt,
        `LINGUA DI DESTINAZIONE: ${targetLanguage}\nTITOLO: ${chapterTitle}\n\nTESTO:\n${text.slice(0, 6500)}`
      )
    );
    const translatedTitle = String(res.data.translatedTitle ?? '').trim() || chapterTitle;
    const translatedText = String(res.data.translatedText ?? '').trim();
    if (!translatedText) {
      return { translatedTitle: chapterTitle, translatedText: text, usedFallback: true };
    }
    return { translatedTitle, translatedText, usedFallback: false };
  } catch (err) {
    if (!(err instanceof OllamaOfflineError)) {
      console.warn('[PrepTranslator] Fallback locale:', err);
    }
    return { translatedTitle: chapterTitle, translatedText: text, usedFallback: true };
  }
}
