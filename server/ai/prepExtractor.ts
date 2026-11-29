import crypto from 'node:crypto';
import { getCampaignSnapshot } from '../db.js';
import type { PrepExtractionBundle } from '../types.js';
import { chatJson, OllamaOfflineError } from './ollamaClient.js';
import { gpuArbiter } from './gpuArbiter.js';

export function computeChapterExtractionSeed(chapterTitle: string, text: string): number {
  const normalized = `${chapterTitle.trim()}\n${text.slice(0, 6500).trim()}`;
  const hash = crypto.createHash('sha256').update(normalized).digest();
  return (hash.readUInt32BE(0) & 0x7fffffff) || 1;
}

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

const PREP_TIMEOUTS = {
  heavyTimeoutMs: 240_000,
  fastTimeoutMs: 90_000,
  cooperativeRetry: true,
  fastPriority: 'low' as const,
};

export interface PrepExtractResult {
  bundle: PrepExtractionBundle;
  usedFallback: boolean;
  usedTier: 'heavy' | 'fast' | 'fallback';
}

export async function extractPrepBundle(
  campaignId: number,
  chapterTitle: string,
  text: string,
  targetLanguage = 'Italiano'
): Promise<PrepExtractResult> {
  const snap = getCampaignSnapshot(campaignId, 'dm');
  const existingChars = snap?.characters.slice(0, 40).map((c) => c.name).join(', ') ?? '';
  const existingNpcs = snap?.npcs.slice(0, 40).map((n) => n.name).join(', ') ?? '';
  const existingLocs = snap?.locations.slice(0, 40).map((l) => l.name).join(', ') ?? '';
  const existingMonsters = snap?.campaignMonsters.slice(0, 40).map((m) => m.name).join(', ') ?? '';
  const existingItems = snap?.campaignItems.slice(0, 40).map((i) => i.name).join(', ') ?? '';
  const existingThreads = snap?.plotThreads.slice(0, 40).map((t) => t.title).join(', ') ?? '';
  const existingBeats = snap?.sessionPlanBeats.slice(0, 40).map((b) => b.title).join(', ') ?? '';

  const systemPrompt = `Sei l'Assistente di Preparazione Campagna per un Dungeon Master di D&D 5e.
Il testo sorgente del manuale/avventura può essere in QUALSIASI lingua (inglese, francese, spagnolo, tedesco, italiano, ecc.).
Analizza l'estratto fornito, TRADUCI e ADATTA integralmente TUTTI i contenuti estratti nella lingua di destinazione: "${targetLanguage}" (descrizioni, ruoli, obiettivi, segreti, capacità speciali, note tattiche, titoli e riassunti di scaletta).
Mantieni accurate le meccaniche e le formule di dado D&D 5e (HP, CA/AC, CR, 1d8+3, ecc.).

GLOSSARIO CANONICO GIA PRESENTE IN CAMPAGNA:
- PG: ${existingChars || 'nessuno'}
- Luoghi: ${existingLocs || 'nessuno'}
- NPC: ${existingNpcs || 'nessuno'}
- Mostri: ${existingMonsters || 'nessuno'}
- Oggetti e indizi: ${existingItems || 'nessuno'}
- Fili narrativi: ${existingThreads || 'nessuno'}
- Scene scaletta: ${existingBeats || 'nessuna'}

REGOLA OBBLIGATORIA ANTI-DOPPIONI:
- Se un'entità presente nel capitolo corrisponde (anche come variante ortografica, apostrofo o traduzione alternativa) a un nome nel GLOSSARIO CANONICO, DEVI riusare la grafia ESATTA del glossario senza inventare varianti (esempio: non usare "Faro di Saint Ombra" se nel glossario c'è già "Faro di Sant'Ombra").
- Se un'entità è già identica nel glossario e il capitolo non introduce una scheda nuova, non ricrearla inutilmente, ma riusa comunque il suo nome esatto in "relations" e "sessionBeats" ("locationName", "monsterNames", "itemNames").

DIVIETO META-REGOLE & TERMINOLOGIA D&D 5e:
- NON estrarre MAI meccaniche del regolamento, tabelle XP ("Ricompensa in XP", "400 XP"), fogli/regole di avanzamento di livello, consigli per il DM o paragrafi introduttivi editoriali come "items", "plotThreads" o "sessionBeats". Estrai ESCLUSIVAMENTE luoghi reali di gioco, NPC, mostri, oggetti fisici/magici, indizi narrativi in-world e scene giocabili.
- GLOSSARIO D&D 5e IN ${targetLanguage}: traduci sempre "DC" (Difficulty Class) con "CD" (Classe Difficoltà) e MAI con "CA" (che indica solo AC / Classe Armatura). Traduci fedelmente le tipologie di armi/oggetti (es. "mace Lightbringer" -> "Mazza Lightbringer (Portaluce)", MAI traduzioni letterali errate).
- SEGRETI DM NELLE RELAZIONI: imposta "secretDm": true ogni volta che una relazione riguarda spionaggio, tradimenti, identità nascoste o trame che i PG ancora non conoscono (es. spie che controllano i banditi o un ratto spia).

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
Estrai in modo deterministico, completo e ordinato per importanza tutti i luoghi, NPC, mostri, oggetti/indizi, fili narrativi e scene realmente nominati nel testo (fino a 6 elementi per lista), senza omettere entità principali.`;

  try {
    const extractionSeed = computeChapterExtractionSeed(chapterTitle, text);
    const res = await gpuArbiter.runHeavyLlm(
      () =>
        chatJson<PrepExtractionBundle>(
          'heavy',
          systemPrompt,
          `LINGUA TARGET: ${targetLanguage}\nTITOLO CAPITOLO: ${chapterTitle}\n\nTESTO:\n${text.slice(0, 6500)}`,
          { ...PREP_TIMEOUTS, temperature: 0, seed: extractionSeed }
        ),
      { priority: 'low' }
    );
    const d = res.data;
    return {
      bundle: {
        locations: Array.isArray(d.locations) ? d.locations : [],
        npcs: Array.isArray(d.npcs) ? d.npcs : [],
        relations: Array.isArray(d.relations) ? d.relations : [],
        monsters: Array.isArray(d.monsters) ? d.monsters : [],
        items: Array.isArray(d.items) ? d.items : [],
        plotThreads: Array.isArray(d.plotThreads) ? d.plotThreads : [],
        sessionBeats: Array.isArray(d.sessionBeats) ? d.sessionBeats : [],
      },
      usedFallback: false,
      usedTier: res.usedTier,
    };
  } catch (err) {
    if (!(err instanceof OllamaOfflineError)) {
      console.warn('[PrepExtractor] Fallback locale (bozza generica):', err);
    }
    return {
      bundle: fallbackExtraction(chapterTitle, text),
      usedFallback: true,
      usedTier: 'fallback',
    };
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
    const translationSeed = computeChapterExtractionSeed(chapterTitle, text);
    const res = await gpuArbiter.runHeavyLlm(
      () =>
        chatJson<{ translatedTitle?: string; translatedText?: string }>(
          'heavy',
          systemPrompt,
          `LINGUA DI DESTINAZIONE: ${targetLanguage}\nTITOLO: ${chapterTitle}\n\nTESTO:\n${text.slice(0, 6500)}`,
          { ...PREP_TIMEOUTS, temperature: 0, seed: translationSeed }
        ),
      { priority: 'low' }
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
