import { getCampaignSnapshot, saveSessionRecap } from '../db.js';
import type { Language, SessionRecap, ThreadUpdateProposal } from '../types.js';
import { buildCampaignContext } from './contextBuilder.js';
import { chatJson, OllamaOfflineError } from './ollamaClient.js';
import { gpuArbiter } from './gpuArbiter.js';

interface RecapLlmOutput {
  title: string;
  narrativeRecap: string;
  keyDecisions: string[];
  threadUpdates: ThreadUpdateProposal[];
}

function fallbackRecap(campaignId: number): RecapLlmOutput {
  const snap = getCampaignSnapshot(campaignId, 'dm');
  const sessionNum = snap?.campaign.currentSessionNumber ?? 1;
  const recentEvents = snap?.canonicalEvents.slice(0, 4).map((e) => e.summary) ?? [];
  const activeThreads = snap?.plotThreads.filter((t) => t.status === 'active').slice(0, 3) ?? [];

  if (snap?.campaign.language === 'en') {
    return {
      title: `Chronicle of Session ${sessionNum}: ${snap.campaign.title}`,
      narrativeRecap:
        recentEvents.length > 0
          ? `Previously on our adventure... ${recentEvents.join(' ')} Tensions around our heroes are still running high, and new secrets wait in the shadows.`
          : `Previously on our adventure, the party took its first steps in ${snap.locations[0]?.name ?? 'Valdris'}, forging fragile alliances and uncovering signs of a deeper threat.`,
      keyDecisions:
        recentEvents.length > 0
          ? recentEvents
          : ['The party explored the opening scene and gathered its first clues.'],
      threadUpdates: activeThreads.map((t) => ({
        title: t.title,
        action: 'update' as const,
        detail: `Still open: ${t.description}`,
      })),
    };
  }

  return {
    title: `Cronaca della Sessione ${sessionNum}: ${snap?.campaign.title ?? 'Valdris'}`,
    narrativeRecap:
      recentEvents.length > 0
        ? `Nelle puntate precedenti... ${recentEvents.join(' ')} Le tensioni intorno ai protagonisti restano alte mentre nuovi segreti attendono nell'ombra.`
        : `Nelle puntate precedenti, il gruppo ha mosso i primi passi in ${snap?.locations[0]?.name ?? 'Valdris'}, stringendo alleanze fragili e scoprendo tracce di una minaccia più profonda.`,
    keyDecisions:
      recentEvents.length > 0
        ? recentEvents
        : ['Il gruppo ha esplorato la scena iniziale e raccolto i primi indizi.'],
    threadUpdates: activeThreads.map((t) => ({
      title: t.title,
      action: 'update' as const,
      detail: `Resta aperto: ${t.description}`,
    })),
  };
}

/** System prompt del Cronista per lingua (chiavi JSON ed enum identici). */
export function buildRecapPrompt(sessionNumber: number, language: Language = 'it'): string {
  if (language === 'en') {
    return `You are the Official Chronicler of a D&D 5e campaign played in English.
Write a cinematic "Previously on..." style recap for Session ${sessionNumber}.
Analyze the canonical events, recent messages and open threads, write every free-text value in English, and reply ONLY with valid JSON:
{
  "title": "Epic session title (e.g. The Pact in the Rain)",
  "narrativeRecap": "Evocative narrative text, ready to read aloud to the players (4-6 sentences).",
  "keyDecisions": ["Key decision or event 1", "Decision 2", "Decision 3"],
  "threadUpdates": [
    {
      "title": "Plot thread title",
      "action": "update|new|resolve",
      "detail": "How it develops, or the new thread that emerged"
    }
  ]
}`;
  }
  return `Sei il Cronista Ufficiale di una campagna D&D 5e in italiano.
Genera un riassunto cinematografico stile "Nelle puntate precedenti..." per la Sessione ${sessionNumber}.
Analizza gli eventi canonici, i messaggi recenti e i fili aperti, e rispondi SOLO in JSON valido:
{
  "title": "Titolo epico della sessione (es. Il Patto Sotto la Pioggia)",
  "narrativeRecap": "Testo narrativo evocativo pronto da leggere ad alta voce ai giocatori (4-6 frasi).",
  "keyDecisions": ["Decisione o evento chiave 1", "Decisione 2", "Decisione 3"],
  "threadUpdates": [
    {
      "title": "Titolo filo narrativo",
      "action": "update|new|resolve",
      "detail": "Come evolve o nuovo filo emerso"
    }
  ]
}`;
}

export async function generateSessionRecap(campaignId: number): Promise<SessionRecap> {
  const snap = getCampaignSnapshot(campaignId, 'dm');
  if (!snap) throw new Error('Campaign not found');

  const lang = snap.campaign.language;
  const contextJson = await buildCampaignContext(
    campaignId,
    lang === 'en' ? 'session recap decisions open threads' : 'riassunto sessione decisioni fili aperti'
  );
  const sessionNumber = snap.campaign.currentSessionNumber;
  const systemPrompt = buildRecapPrompt(sessionNumber, lang);

  let output: RecapLlmOutput;
  try {
    const res = await gpuArbiter.runHeavyLlm(() =>
      chatJson<RecapLlmOutput>(
        'heavy',
        systemPrompt,
        `${lang === 'en' ? 'CAMPAIGN STATE' : 'STATO CAMPAGNA'}:\n${contextJson}`
      )
    );
    output = res.data;
    if (!output?.title || !output?.narrativeRecap) {
      output = fallbackRecap(campaignId);
    }
  } catch (err) {
    if (!(err instanceof OllamaOfflineError)) {
      console.warn('[Recap] Fallback locale:', err);
    }
    output = fallbackRecap(campaignId);
  }

  return saveSessionRecap({
    campaignId,
    sessionNumber,
    title: output.title,
    narrativeRecap: output.narrativeRecap,
    keyDecisions: Array.isArray(output.keyDecisions) ? output.keyDecisions.slice(0, 6) : [],
    threadUpdates: Array.isArray(output.threadUpdates) ? output.threadUpdates.slice(0, 5) : [],
  });
}
