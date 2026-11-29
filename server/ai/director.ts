import crypto from 'node:crypto';
import type { Server } from 'socket.io';
import {
  addCanonicalEvent,
  addMessage,
  getCampaignSnapshot,
  updateCampaignAudio,
  updateTension,
} from '../db.js';
import { tr } from '../i18n.js';
import type {
  AudioMusic,
  AudioSfx,
  BlindDropDmAnchor,
  BlindDropPublic,
  Language,
  WhisperCard,
} from '../types.js';
import { buildCampaignContext } from './contextBuilder.js';
import { chatJson, embedText, OllamaOfflineError } from './ollamaClient.js';
import { gpuArbiter } from './gpuArbiter.js';
import { generateSceneImage } from './visualAdapter.js';

interface WhisperLlmOutput {
  cards: Array<{
    category: 'Ambientale' | 'Sociale' | 'Ritorno dal Passato';
    title: string;
    description: string;
    dmNote: string;
    linkedThread?: string;
    suggestedSfx?: AudioSfx;
  }>;
}

interface BlindDropLlmOutput {
  title: string;
  publicDescription: string;
  sfx: AudioSfx;
  musicMood: AudioMusic;
  tensionResetTo?: number;
  dmAnchor: {
    whyNow: string;
    linkedThread: string;
    exits: string[];
  };
  imagePrompt: string;
}

function fallbackWhispers(campaignId: number): WhisperCard[] {
  const snap = getCampaignSnapshot(campaignId, 'dm');
  const thread1 = snap?.plotThreads.find((t) => t.status === 'active');
  const npc1 = snap?.npcs[0];
  const loc = snap?.locations.find((l) => l.id === snap.campaign.activeLocationId) ?? snap?.locations[0];

  if (snap?.campaign.language === 'en') {
    return [
      {
        id: crypto.randomUUID(),
        category: 'Ambientale',
        title: 'Collapse and Foreboding',
        description: `A cold shiver runs through ${loc?.name ?? 'the room'}: the torches gutter all at once as a dull thud strikes the shutters from outside.`,
        dmNote: 'Raise the tension and make the party check who, or what, is watching from outside.',
        suggestedSfx: 'thunder',
      },
      {
        id: crypto.randomUUID(),
        category: 'Sociale',
        title: `${npc1?.name ?? 'Someone Nearby'} Betrays Their Nerves`,
        description: `${npc1?.name ?? 'The innkeeper'} drops a glass while staring at a detail of one PC's gear, then hurries to change the subject.`,
        dmNote: npc1?.secrets || 'Call for a DC 13 Insight check to notice they are hiding something.',
        suggestedSfx: 'heartbeat',
      },
      {
        id: crypto.randomUUID(),
        category: 'Ritorno dal Passato',
        title: thread1?.title ?? 'Echo of an Old Debt',
        description:
          thread1?.description ??
          'A rain-soaked messenger walks in and hands over a folded note bearing a seal you have seen before.',
        dmNote: `Tie the "${thread1?.title ?? 'open'}" thread directly into the current scene.`,
        linkedThread: thread1?.title,
        suggestedSfx: 'door_creak',
      },
    ];
  }

  return [
    {
      id: crypto.randomUUID(),
      category: 'Ambientale',
      title: 'Cedimento e Presagio',
      description: `Un brivido freddo attraversa ${loc?.name ?? 'la sala'}: le torce si abbassano all'unisono mentre dall'esterno giunge un colpo sordo contro le imposte.`,
      dmNote: 'Alza la tensione e costringi il gruppo a controllare chi o cosa sta osservando da fuori.',
      suggestedSfx: 'thunder',
    },
    {
      id: crypto.randomUUID(),
      category: 'Sociale',
      title: `${npc1?.name ?? 'Un presente'} Tradisce Nervosismo`,
      description: `${npc1?.name ?? 'Il locandiere'} lascia cadere un bicchiere fissando un dettaglio dell'equipaggiamento di uno dei PG, poi cerca subito di cambiare discorso.`,
      dmNote: npc1?.secrets || 'Usa una prova di Intuizione CD 13 per far notare che nasconde qualcosa.',
      suggestedSfx: 'heartbeat',
    },
    {
      id: crypto.randomUUID(),
      category: 'Ritorno dal Passato',
      title: thread1?.title ?? 'Eco di un Vecchio Debito',
      description:
        thread1?.description ??
        'Un messaggero zuppo di pioggia entra e consegna un biglietto piegato con un sigillo già visto.',
      dmNote: `Aggancia direttamente il filo "${thread1?.title ?? 'aperto'}" alla scena corrente.`,
      linkedThread: thread1?.title,
      suggestedSfx: 'door_creak',
    },
  ];
}

function fallbackBlindDrop(campaignId: number): BlindDropLlmOutput {
  const snap = getCampaignSnapshot(campaignId, 'dm');
  const thread = snap?.plotThreads.find((t) => t.status === 'active');
  const pc = snap?.characters[0];
  const loc = snap?.locations.find((l) => l.id === snap.campaign.activeLocationId) ?? snap?.locations[0];
  const imagePrompt = `dramatic entrance of a wounded cloaked messenger collapsing onto a tavern floor under flickering candlelight in ${loc?.name ?? 'gothic tavern'}, tense dark fantasy scene`;

  if (snap?.campaign.language === 'en') {
    return {
      title: thread ? `Twist: ${thread.title}` : 'The Shadow Knocks at the Door',
      publicDescription: `Just when things seem under control in ${loc?.name ?? 'the scene'}, the side door bursts open: a hooded figure throws a seal stained with fresh blood onto the table and collapses to their knees, gasping the name of ${pc?.name ?? 'one of you'}.`,
      sfx: 'blind_drop',
      musicMood: 'tension',
      tensionResetTo: 45,
      dmAnchor: {
        whyNow: `Tie the scene directly to the open thread "${thread?.title ?? 'in play'}" without breaking any Sacred Rails.`,
        linkedThread: thread?.title ?? 'Active plot thread',
        exits: [
          'If healed (DC 12 Medicine), the wounded figure can reveal a clue before passing out.',
          'Two pursuers are already closing in on the back exit: a stealthy escape or an ambush.',
        ],
      },
      imagePrompt,
    };
  }

  return {
    title: thread ? `Imprevisto: ${thread.title}` : 'L’Ombra Bussa alla Porta',
    publicDescription: `Proprio quando la situazione sembra sotto controllo in ${loc?.name ?? 'scena'}, la porta laterale si spalanca di colpo: una figura incappucciata getta sul tavolo un sigillo macchiato di sangue fresco e crolla in ginocchio ansimando il nome di ${pc?.name ?? 'uno di voi'}.`,
    sfx: 'blind_drop',
    musicMood: 'tension',
    tensionResetTo: 45,
    dmAnchor: {
      whyNow: `Collega direttamente la scena al filo aperto "${thread?.title ?? 'in corso'}" senza violare i Sacred Rails.`,
      linkedThread: thread?.title ?? 'Filo narrativo attivo',
      exits: [
        'Il ferito può rivelare un indizio prima di perdere i sensi se viene curato (Medicina CD 12).',
        'Due inseguitori stanno già circondando l’uscita posteriore: fuga stealth o imboscata.',
      ],
    },
    imagePrompt,
  };
}

/** System prompt delle Whisper Cards per lingua (categorie, chiavi JSON ed enum identici). */
export const WHISPER_PROMPTS: Record<Language, string> = {
  it: `Sei l'AI Director (Regista di Imprevisti) per un Dungeon Master di D&D 5e.
Genera ESATTAMENTE 3 "Whisper Cards" private per il DM in italiano, una per ciascuna categoria:
1) "Ambientale"
2) "Sociale"
3) "Ritorno dal Passato" (ripesca obbligatoriamente uno dei filiAperti o un legame/difetto dei PG!)
Rispetta rigorosamente tutti i sacredRails.
Rispondi SOLO in JSON valido:
{
  "cards": [
    {
      "category": "Ambientale|Sociale|Ritorno dal Passato",
      "title": "titolo evocativo",
      "description": "cosa succede al tavolo (2 frasi max)",
      "dmNote": "consiglio pratico/CD per il DM",
      "linkedThread": "nome del filo o null",
      "suggestedSfx": "thunder|door_creak|heartbeat|sword_clash|magic_cast"
    }
  ]
}`,
  en: `You are the AI Director (the twist-maker) for a D&D 5e Dungeon Master.
Generate EXACTLY 3 private "Whisper Cards" for the DM, written in English, one for each category:
1) "Ambientale" (environmental)
2) "Sociale" (social)
3) "Ritorno dal Passato" (callback: it MUST bring back one of the openThreads or a PC's bond/flaw!)
Use the category values exactly as written above (they are fixed identifiers, do not translate them).
Strictly respect every one of the sacredRails.
Reply ONLY with valid JSON:
{
  "cards": [
    {
      "category": "Ambientale|Sociale|Ritorno dal Passato",
      "title": "evocative title",
      "description": "what happens at the table (2 sentences max)",
      "dmNote": "practical tip/DC for the DM",
      "linkedThread": "thread name or null",
      "suggestedSfx": "thunder|door_creak|heartbeat|sword_clash|magic_cast"
    }
  ]
}`,
};

/** System prompt del Blind Drop per lingua (chiavi JSON ed enum identici). */
export const BLIND_DROP_PROMPTS: Record<Language, string> = {
  it: `Sei l'AI Director nella modalità "BLIND DROP": stai lanciando un evento imprevisto LIVE che sorprenderà sia i giocatori SIA il Dungeon Master.
REGOLE FERREE:
1. Rispetta al 100% tutti i "sacredRails": NON uccidere personaggi protetti e NON violare i vincoli di trama o tono.
2. Aggancia l'imprevisto a uno dei "filiAperti" esistenti o a un legame/difetto reale di un PG.
3. Fornisci al DM un'Ancora d'Improvvisazione immediata (perché succede ora + 2 vie d'uscita giocabili).
4. Rispondi SOLO in JSON valido:
{
  "title": "Titolo drammatico dell'evento",
  "publicDescription": "Descrizione vivida e oggettiva di cosa accade ora in scena (visibile a tutti i giocatori, 2-3 frasi).",
  "sfx": "blind_drop|thunder|door_creak|sword_clash|heartbeat|magic_cast",
  "musicMood": "tension|combat|mystery|boss|sad",
  "tensionResetTo": 40,
  "dmAnchor": {
    "whyNow": "Spiegazione dietro le quinte coerente col World Graph (solo DM).",
    "linkedThread": "Titolo del filo narrativo o difetto PG collegato",
    "exits": ["Prima possibile evoluzione/prova", "Seconda possibile evoluzione"]
  },
  "imagePrompt": "Detailed English visual prompt describing the exact scene for FLUX image generation"
}`,
  en: `You are the AI Director in "BLIND DROP" mode: you are unleashing a LIVE twist that will surprise the players AND the Dungeon Master.
IRONCLAD RULES:
1. Respect every one of the "sacredRails" 100%: do NOT kill protected characters and do NOT break plot or tone constraints.
2. Hook the twist to one of the existing "openThreads" or to a PC's real bond/flaw.
3. Give the DM an immediate Improv Anchor (why it happens now + 2 playable ways forward).
4. Write every free-text value in English, and reply ONLY with valid JSON:
{
  "title": "Dramatic title of the event",
  "publicDescription": "Vivid, objective description of what is happening in the scene right now (visible to all players, 2-3 sentences).",
  "sfx": "blind_drop|thunder|door_creak|sword_clash|heartbeat|magic_cast",
  "musicMood": "tension|combat|mystery|boss|sad",
  "tensionResetTo": 40,
  "dmAnchor": {
    "whyNow": "Behind-the-scenes explanation consistent with the World Graph (DM only).",
    "linkedThread": "Title of the linked plot thread or PC flaw",
    "exits": ["First possible development/check", "Second possible development"]
  },
  "imagePrompt": "Detailed English visual prompt describing the exact scene for FLUX image generation"
}`,
};

const DIRECTOR_QUERY_HINTS: Record<Language, { whispers: string; blindDrop: string }> = {
  it: { whispers: 'imprevisti complicazioni scena attuale', blindDrop: 'colpo di scena blind drop plot thread' },
  en: { whispers: 'twists complications current scene', blindDrop: 'plot twist blind drop plot thread' },
};

export async function generateWhisperCards(campaignId: number): Promise<WhisperCard[]> {
  const lang = getCampaignSnapshot(campaignId, 'dm')?.campaign.language ?? 'it';
  const contextJson = await buildCampaignContext(campaignId, DIRECTOR_QUERY_HINTS[lang].whispers);
  const systemPrompt = WHISPER_PROMPTS[lang];

  try {
    const res = await gpuArbiter.runHeavyLlm(() =>
      chatJson<WhisperLlmOutput>('heavy', systemPrompt, `WORLD GRAPH:\n${contextJson}`)
    );
    if (!Array.isArray(res.data.cards) || res.data.cards.length === 0) {
      return fallbackWhispers(campaignId);
    }
    return res.data.cards.slice(0, 3).map((c) => ({
      id: crypto.randomUUID(),
      category: c.category ?? 'Ambientale',
      title: c.title,
      description: c.description,
      dmNote: c.dmNote,
      linkedThread: c.linkedThread,
      suggestedSfx: c.suggestedSfx ?? 'heartbeat',
    }));
  } catch (err) {
    if (!(err instanceof OllamaOfflineError)) {
      console.warn('[Director] Fallback Whisper Cards:', err);
    }
    return fallbackWhispers(campaignId);
  }
}

export async function triggerBlindDrop(
  campaignId: number,
  io: Server
): Promise<{ publicEvent: BlindDropPublic; dmAnchor: BlindDropDmAnchor }> {
  const snap = getCampaignSnapshot(campaignId, 'dm');
  if (!snap) throw new Error('Campaign not found');

  const lang = snap.campaign.language;
  const contextJson = await buildCampaignContext(campaignId, DIRECTOR_QUERY_HINTS[lang].blindDrop);
  const systemPrompt = BLIND_DROP_PROMPTS[lang];

  let output: BlindDropLlmOutput;
  try {
    const res = await gpuArbiter.runHeavyLlm(() =>
      chatJson<BlindDropLlmOutput>('heavy', systemPrompt, `WORLD GRAPH:\n${contextJson}`)
    );
    output = res.data;
    if (!output?.title || !output?.publicDescription || !output?.dmAnchor) {
      output = fallbackBlindDrop(campaignId);
    }
  } catch (err) {
    if (!(err instanceof OllamaOfflineError)) {
      console.warn('[Director] Fallback Blind Drop:', err);
    }
    output = fallbackBlindDrop(campaignId);
  }

  const dropId = crypto.randomUUID();
  const publicEvent: BlindDropPublic = {
    id: dropId,
    title: output.title,
    publicDescription: output.publicDescription,
    sfx: output.sfx ?? 'blind_drop',
    musicMood: output.musicMood ?? 'tension',
    imageUrl: null,
    imagePending: true,
    createdAt: new Date().toISOString(),
  };

  const dmAnchor: BlindDropDmAnchor = {
    id: dropId,
    whyNow: output.dmAnchor.whyNow,
    linkedThread: output.dmAnchor.linkedThread,
    exits: Array.isArray(output.dmAnchor.exits) ? output.dmAnchor.exits.slice(0, 3) : [],
  };

  // Aggiorna stato audio & tensione e invia SUBITO il testo + SFX al tavolo (zero attesa immagine!)
  const nextMusic = output.musicMood ?? 'tension';
  const nextTension = updateTension(campaignId, output.tensionResetTo ?? 45, false);
  const updatedCamp = updateCampaignAudio(campaignId, { music: nextMusic });

  const msg = addMessage({
    campaignId,
    senderName: tr(lang, 'director.senderName'),
    senderRole: 'dm',
    source: 'director',
    content: tr(lang, 'director.blindDropMessage', {
      title: publicEvent.title,
      description: publicEvent.publicDescription,
    }),
    metadata: { dropId },
  });

  // Registra nei fatti canonici
  const embedding = await embedText(`${publicEvent.title}: ${publicEvent.publicDescription}`);
  addCanonicalEvent(
    campaignId,
    tr(lang, 'director.blindDropEvent', { title: publicEvent.title, description: publicEvent.publicDescription }),
    ['Blind Drop', dmAnchor.linkedThread].filter(Boolean),
    embedding
  );

  io.to(`campaign:${campaignId}`).emit('chat:message', msg);
  io.to(`campaign:${campaignId}`).emit('tension:updated', { tension: nextTension });
  io.to(`campaign:${campaignId}`).emit('audio:update', {
    mode: updatedCamp?.audioMode ?? snap.campaign.audioMode,
    music: nextMusic,
    ambience: updatedCamp?.currentAmbience ?? snap.campaign.currentAmbience,
    sfx: publicEvent.sfx,
    reason: tr(lang, 'audio.blindDrop', { title: publicEvent.title }),
  });
  io.to(`campaign:${campaignId}`).emit('director:blind_drop_public', publicEvent);
  io.to(`campaign:${campaignId}:dm`).emit('director:blind_drop_dm', dmAnchor);

  // Generazione immagine asincrona tramite GpuNodeArbiter (fade-in quando pronta)
  const referencePaths = [
    ...snap.characters.map((c) => c.referenceImagePath),
    ...snap.npcs.map((n) => n.referenceImagePath),
  ].filter((p): p is string => Boolean(p));

  gpuArbiter
    .runFluxJob(() =>
      generateSceneImage({
        campaignTitle: snap.campaign.title,
        stylePrompt: snap.campaign.stylePrompt,
        loraName: snap.campaign.loraName,
        prompt: output.imagePrompt || publicEvent.publicDescription,
        locationName: publicEvent.title,
        mood: nextMusic,
        referencePaths,
        kind: 'blind_drop',
      })
    )
    .then((imageUrl) => {
      io.to(`campaign:${campaignId}`).emit('stage:image_updated', {
        dropId,
        imageUrl,
        title: publicEvent.title,
      });
    })
    .catch((err) => {
      console.error('[Director] Errore generazione immagine Blind Drop:', err);
    });

  return { publicEvent, dmAnchor };
}
