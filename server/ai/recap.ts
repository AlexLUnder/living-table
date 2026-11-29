import { getCampaignSnapshot, saveSessionRecap } from '../db.js';
import type { SessionRecap, ThreadUpdateProposal } from '../types.js';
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

export async function generateSessionRecap(campaignId: number): Promise<SessionRecap> {
  const snap = getCampaignSnapshot(campaignId, 'dm');
  if (!snap) throw new Error('Campagna non trovata');

  const contextJson = await buildCampaignContext(campaignId, 'riassunto sessione decisioni fili aperti');
  const sessionNumber = snap.campaign.currentSessionNumber;

  const systemPrompt = `Sei il Cronista Ufficiale di una campagna D&D 5e in italiano.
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

  let output: RecapLlmOutput;
  try {
    const res = await gpuArbiter.runHeavyLlm(() =>
      chatJson<RecapLlmOutput>('heavy', systemPrompt, `STATO CAMPAGNA:\n${contextJson}`)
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
