import crypto from 'node:crypto';
import { getCampaignSnapshot } from '../db.js';
import { tr } from '../i18n.js';
import type { Language, PrepExtractionBundle } from '../types.js';
import { chatJson, OllamaOfflineError } from './ollamaClient.js';
import { gpuArbiter, isGpuWaitError } from './gpuArbiter.js';

export function computeChapterExtractionSeed(chapterTitle: string, text: string): number {
  const normalized = `${chapterTitle.trim()}\n${text.slice(0, 6500).trim()}`;
  const hash = crypto.createHash('sha256').update(normalized).digest();
  return (hash.readUInt32BE(0) & 0x7fffffff) || 1;
}

function fallbackExtraction(chapterTitle: string, text: string, language: Language = 'it'): PrepExtractionBundle {
  const sentences = text
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 15);
  const summary = sentences.slice(0, 2).join(' ') || text.slice(0, 220);
  const guardianName = tr(language, 'prepFallback.guardian', { chapter: chapterTitle.slice(0, 28) });
  const clueName = tr(language, 'prepFallback.clue', { chapter: chapterTitle.slice(0, 32) });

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
        name: guardianName,
        cr: '2',
        hp: 32,
        ac: 14,
        sizeCells: 1,
        attacks: tr(language, 'prepFallback.guardianAttacks'),
        abilities: tr(language, 'prepFallback.guardianAbilities'),
        notes: tr(language, 'prepFallback.guardianNotes'),
      },
    ],
    items: [
      {
        name: clueName,
        itemType: 'indizio',
        rarity: tr(language, 'prepFallback.clueRarity'),
        description: sentences[0] ?? summary,
        dmSecret: tr(language, 'prepFallback.clueSecret'),
      },
    ],
    plotThreads: [
      {
        title: tr(language, 'prepFallback.mystery', { chapter: chapterTitle.slice(0, 40) }),
        description: summary,
        urgency: 3,
      },
    ],
    sessionBeats: [
      {
        title: chapterTitle.slice(0, 60),
        summary,
        locationName: chapterTitle.slice(0, 60),
        monsterNames: [guardianName],
        itemNames: [clueName],
        dmNotes: tr(language, 'prepFallback.beatNotes'),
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

export interface PrepGlossary {
  characters: string;
  locations: string;
  npcs: string;
  monsters: string;
  items: string;
  threads: string;
  beats: string;
}

/** Lingua di destinazione predefinita dell'estrazione: segue la lingua della campagna. */
export function defaultTargetLanguage(language: Language): string {
  return tr(language, 'prep.targetLanguage');
}

/** System prompt dell'estrattore Prep per lingua (chiavi JSON ed enum identici). */
export function buildPrepExtractionPrompt(
  targetLanguage: string,
  glossary: PrepGlossary,
  language: Language = 'it'
): string {
  if (language === 'en') {
    return `You are the Campaign Prep Assistant for a D&D 5e Dungeon Master.
The source text of the book/adventure may be in ANY language (English, French, Spanish, German, Italian, etc.).
Analyze the excerpt provided, then TRANSLATE and ADAPT ALL extracted content into the target language: "${targetLanguage}" (descriptions, roles, goals, secrets, special abilities, tactical notes, titles and scene summaries).
Keep D&D 5e mechanics and dice formulas accurate (HP, AC, CR, 1d8+3, etc.).

CANONICAL GLOSSARY ALREADY IN THE CAMPAIGN:
- PCs: ${glossary.characters || 'none'}
- Locations: ${glossary.locations || 'none'}
- NPCs: ${glossary.npcs || 'none'}
- Monsters: ${glossary.monsters || 'none'}
- Items and clues: ${glossary.items || 'none'}
- Plot threads: ${glossary.threads || 'none'}
- Planned scenes: ${glossary.beats || 'none'}

MANDATORY NO-DUPLICATES RULE:
- If an entity in the chapter matches a name in the CANONICAL GLOSSARY (even as a spelling variant, with a different apostrophe, or as an alternative translation), you MUST reuse the glossary's EXACT spelling instead of inventing a variant (for example: do not write "St. Shade Lighthouse" if the glossary already has "Saint Shade Lighthouse").
- If an entity is already identical in the glossary and the chapter does not introduce a new stat block or profile, do not recreate it needlessly, but still reuse its exact name in "relations" and "sessionBeats" ("locationName", "monsterNames", "itemNames").

NO META-RULES & D&D 5e TERMINOLOGY:
- NEVER extract rules mechanics, XP tables ("XP Reward", "400 XP"), level advancement sheets/rules, advice for the DM or editorial introductions as "items", "plotThreads" or "sessionBeats". Extract ONLY real in-game locations, NPCs, monsters, physical/magic items, in-world story clues and playable scenes.
- D&D 5e GLOSSARY IN ${targetLanguage}: use the standard 5e terms of that language. Keep DC (Difficulty Class) and AC (Armor Class) distinct and never swap them (in Italian, DC is "CD" and AC is "CA"). Translate weapon/item types faithfully (e.g. Italian "balestra a mano" -> "hand crossbow", NEVER clumsy literal translations).
- DM SECRETS IN RELATIONS: set "secretDm": true whenever a relationship involves spying, betrayal, hidden identities or plots the PCs don't know about yet (e.g. spies controlling the bandits, or a spy rat).

Reply ONLY with valid JSON with exactly these keys (keep every enum value exactly as listed):
{
  "locations": [
    { "name": "Location name in ${targetLanguage}", "description": "Evocative description (2 sentences) in ${targetLanguage}", "mood": "calm|tavern|mystery|tension|combat|boss|sad", "ambience": "none|rain|fireplace|forest_night|dungeon_drips|crowd|wind" }
  ],
  "npcs": [
    { "name": "NPC name", "role": "Role in ${targetLanguage}", "personality": "Traits in ${targetLanguage}", "goals": "Goal in ${targetLanguage}", "secrets": "DM-only secret in ${targetLanguage}" }
  ],
  "relations": [
    { "sourceName": "Name A", "targetName": "Name B", "relationType": "alleato|rivale|segreto|famiglia|debito|nemico|fazione", "description": "Relationship in ${targetLanguage}", "secretDm": true }
  ],
  "monsters": [
    { "name": "Creature name in ${targetLanguage}", "cr": "1|2|...", "hp": 26, "ac": 14, "sizeCells": 1, "attacks": "Attack +5 (1d8+3)", "abilities": "Special abilities in ${targetLanguage}", "notes": "Tactics in ${targetLanguage}" }
  ],
  "items": [
    { "name": "Item/clue name in ${targetLanguage}", "itemType": "arma|armatura|pozione|oggetto_magico|indizio|tesoro", "rarity": "Common|Uncommon|Rare|Unique", "description": "Public description in ${targetLanguage}", "dmSecret": "Secret DM note in ${targetLanguage}" }
  ],
  "plotThreads": [
    { "title": "Plot thread title in ${targetLanguage}", "description": "What could happen, in ${targetLanguage}", "urgency": 3 }
  ],
  "sessionBeats": [
    { "title": "Planned scene title in ${targetLanguage}", "summary": "What happens in this scene, in ${targetLanguage}", "locationName": "Linked location name", "monsterNames": ["Creature name"], "itemNames": ["Item/clue name"], "dmNotes": "Tips for the DM in ${targetLanguage}" }
  ]
}
The itemType values are fixed identifiers (arma = weapon, armatura = armor, pozione = potion, oggetto_magico = magic item, indizio = clue, tesoro = treasure) and the relationType values are too (alleato = ally, rivale = rival, segreto = secret, famiglia = family, debito = debt, nemico = enemy, fazione = faction): never translate them.
Extract deterministically, completely and in order of importance every location, NPC, monster, item/clue, plot thread and scene actually named in the text (up to 6 entries per list), without leaving out any major entity.`;
  }
  return `Sei l'Assistente di Preparazione Campagna per un Dungeon Master di D&D 5e.
Il testo sorgente del manuale/avventura può essere in QUALSIASI lingua (inglese, francese, spagnolo, tedesco, italiano, ecc.).
Analizza l'estratto fornito, TRADUCI e ADATTA integralmente TUTTI i contenuti estratti nella lingua di destinazione: "${targetLanguage}" (descrizioni, ruoli, obiettivi, segreti, capacità speciali, note tattiche, titoli e riassunti di scaletta).
Mantieni accurate le meccaniche e le formule di dado D&D 5e (HP, CA/AC, CR, 1d8+3, ecc.).

GLOSSARIO CANONICO GIA PRESENTE IN CAMPAGNA:
- PG: ${glossary.characters || 'nessuno'}
- Luoghi: ${glossary.locations || 'nessuno'}
- NPC: ${glossary.npcs || 'nessuno'}
- Mostri: ${glossary.monsters || 'nessuno'}
- Oggetti e indizi: ${glossary.items || 'nessuno'}
- Fili narrativi: ${glossary.threads || 'nessuno'}
- Scene scaletta: ${glossary.beats || 'nessuna'}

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
}

export async function extractPrepBundle(
  campaignId: number,
  chapterTitle: string,
  text: string,
  targetLanguage?: string
): Promise<PrepExtractResult> {
  const snap = getCampaignSnapshot(campaignId, 'dm');
  const language: Language = snap?.campaign.language ?? 'it';
  const target = targetLanguage?.trim() || defaultTargetLanguage(language);
  const glossary: PrepGlossary = {
    characters: snap?.characters.slice(0, 40).map((c) => c.name).join(', ') ?? '',
    npcs: snap?.npcs.slice(0, 40).map((n) => n.name).join(', ') ?? '',
    locations: snap?.locations.slice(0, 40).map((l) => l.name).join(', ') ?? '',
    monsters: snap?.campaignMonsters.slice(0, 40).map((m) => m.name).join(', ') ?? '',
    items: snap?.campaignItems.slice(0, 40).map((i) => i.name).join(', ') ?? '',
    threads: snap?.plotThreads.slice(0, 40).map((t) => t.title).join(', ') ?? '',
    beats: snap?.sessionPlanBeats.slice(0, 40).map((b) => b.title).join(', ') ?? '',
  };

  const systemPrompt = buildPrepExtractionPrompt(target, glossary, language);
  const userLabels =
    language === 'en'
      ? { target: 'TARGET LANGUAGE', title: 'CHAPTER TITLE', text: 'TEXT' }
      : { target: 'LINGUA TARGET', title: 'TITOLO CAPITOLO', text: 'TESTO' };

  try {
    const extractionSeed = computeChapterExtractionSeed(chapterTitle, text);
    const res = await gpuArbiter.runHeavyLlm(
      () =>
        chatJson<PrepExtractionBundle>(
          'heavy',
          systemPrompt,
          `${userLabels.target}: ${target}\n${userLabels.title}: ${chapterTitle}\n\n${userLabels.text}:\n${text.slice(0, 6500)}`,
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
    // Attesa del nodo GPU scaduta o annullata dal DM: il batch si ferma, niente bozza generica.
    if (isGpuWaitError(err)) throw err;
    if (!(err instanceof OllamaOfflineError)) {
      console.warn('[PrepExtractor] Fallback locale (bozza generica):', err);
    }
    return {
      bundle: fallbackExtraction(chapterTitle, text, language),
      usedFallback: true,
      usedTier: 'fallback',
    };
  }
}

/** System prompt del traduttore di capitoli per lingua (chiavi JSON identiche). */
export function buildTranslationPrompt(targetLanguage: string, language: Language = 'it'): string {
  if (language === 'en') {
    return `You are an expert translator of tabletop roleplaying game books and adventures (D&D 5e).
Translate the provided chapter title and text completely and faithfully into: "${targetLanguage}".
Preserve the paragraph/list structure and read-aloud boxes, and keep every game statistic accurate (AC, HP, saving throws, 1d8+3 formulas, DC).
Reply ONLY with valid JSON with exactly these keys:
{
  "translatedTitle": "Translated title",
  "translatedText": "Full translated text, with line breaks where needed"
}`;
  }
  return `Sei un traduttore esperto di manuali e avventure di Giochi di Ruolo (D&D 5e).
Traduci integralmente e fedelmente il titolo e il testo del capitolo fornito nella lingua: "${targetLanguage}".
Preserva la struttura in paragrafi/elenchi, i box descrittivi e lascia accurate tutte le statistiche di gioco (CA/AC, HP, tiri salvezza, formule 1d8+3, CD/DC).
Rispondi SOLO in JSON valido con esattamente queste chiavi:
{
  "translatedTitle": "Titolo tradotto",
  "translatedText": "Testo completo tradotto con eventuali a capo"
}`;
}

export async function translateSourceChunk(
  chapterTitle: string,
  text: string,
  targetLanguage?: string,
  /** Lingua della campagna: sceglie il prompt e la lingua di destinazione predefinita. */
  language: Language = 'it'
): Promise<{ translatedTitle: string; translatedText: string; usedFallback: boolean }> {
  const target = targetLanguage?.trim() || defaultTargetLanguage(language);
  const systemPrompt = buildTranslationPrompt(target, language);
  const userLabels =
    language === 'en'
      ? { target: 'TARGET LANGUAGE', title: 'TITLE', text: 'TEXT' }
      : { target: 'LINGUA DI DESTINAZIONE', title: 'TITOLO', text: 'TESTO' };

  try {
    const translationSeed = computeChapterExtractionSeed(chapterTitle, text);
    const res = await gpuArbiter.runHeavyLlm(
      () =>
        chatJson<{ translatedTitle?: string; translatedText?: string }>(
          'heavy',
          systemPrompt,
          `${userLabels.target}: ${target}\n${userLabels.title}: ${chapterTitle}\n\n${userLabels.text}:\n${text.slice(0, 6500)}`,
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
    if (isGpuWaitError(err)) throw err;
    if (!(err instanceof OllamaOfflineError)) {
      console.warn('[PrepTranslator] Fallback locale:', err);
    }
    return { translatedTitle: chapterTitle, translatedText: text, usedFallback: true };
  }
}
