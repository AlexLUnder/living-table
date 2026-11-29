import crypto from 'node:crypto';
import type { Server } from 'socket.io';
import {
  addCanonicalEvent,
  addMessage,
  getCampaignSnapshot,
  updateCampaignAudio,
  updateTension,
} from '../db.js';
import type {
  AudioMusic,
  AudioSfx,
  BlindDropDmAnchor,
  BlindDropPublic,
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
    imagePrompt: `dramatic entrance of a wounded cloaked messenger collapsing onto a tavern floor under flickering candlelight in ${loc?.name ?? 'gothic tavern'}, tense dark fantasy scene`,
  };
}

export async function generateWhisperCards(campaignId: number): Promise<WhisperCard[]> {
  const contextJson = await buildCampaignContext(campaignId, 'imprevisti complicazioni scena attuale');
  const systemPrompt = `Sei l'AI Director (Regista di Imprevisti) per un Dungeon Master di D&D 5e.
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
}`;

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
  if (!snap) throw new Error('Campagna non trovata');

  const activeLoc = snap.locations.find((l) => l.id === snap.campaign.activeLocationId) ?? snap.locations[0];
  const contextJson = await buildCampaignContext(campaignId, 'colpo di scena blind drop plot thread');

  const systemPrompt = `Sei l'AI Director nella modalità "BLIND DROP": stai lanciando un evento imprevisto LIVE che sorprenderà sia i giocatori SIA il Dungeon Master.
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
}`;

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
    senderName: 'AI Director',
    senderRole: 'dm',
    source: 'director',
    content: `⚡ BLIND DROP — ${publicEvent.title}: ${publicEvent.publicDescription}`,
    metadata: { dropId },
  });

  // Registra nei fatti canonici
  const embedding = await embedText(`${publicEvent.title}: ${publicEvent.publicDescription}`);
  addCanonicalEvent(
    campaignId,
    `[Blind Drop] ${publicEvent.title}: ${publicEvent.publicDescription}`,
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
    reason: `Blind Drop: ${publicEvent.title}`,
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
