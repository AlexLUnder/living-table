import crypto from 'node:crypto';
import type { Server } from 'socket.io';
import {
  createProposal,
  getCampaignSnapshot,
  updateCampaignAudio,
  updateTension,
} from '../db.js';
import { tr } from '../i18n.js';
import type {
  AudioAmbience,
  AudioMusic,
  AudioSfx,
  CoherenceAlert,
  Language,
  ProposalType,
} from '../types.js';
import { buildCampaignContext } from './contextBuilder.js';
import { chatJson, OllamaOfflineError } from './ollamaClient.js';

interface FastLoopResponse {
  audio?: {
    music?: AudioMusic;
    ambience?: AudioAmbience;
    sfx?: AudioSfx | null;
    reason?: string;
  };
  proposals?: Array<{
    type: ProposalType;
    title: string;
    payload: Record<string, unknown>;
  }>;
  coherenceAlerts?: Array<{
    characterName: string;
    traitOrOath: string;
    note: string;
    suggestion: string;
  }>;
  tensionDelta?: number;
}

const VALID_MUSIC = new Set<AudioMusic>(['calm', 'tavern', 'mystery', 'tension', 'combat', 'boss', 'sad']);
const VALID_AMBIENCE = new Set<AudioAmbience>([
  'none',
  'rain',
  'fireplace',
  'forest_night',
  'dungeon_drips',
  'crowd',
  'wind',
]);
const VALID_SFX = new Set<AudioSfx>([
  'sword_clash',
  'thunder',
  'door_creak',
  'dice_crit',
  'dice_fumble',
  'heartbeat',
  'magic_cast',
  'blind_drop',
]);

const debounceTimers = new Map<number, NodeJS.Timeout>();

/** Parole chiave del fallback euristico per lingua della campagna. */
const HEURISTIC_PATTERNS: Record<
  Language,
  { combat: RegExp; storm: RegExp; explore: RegExp; magic: RegExp; deceit: RegExp; pact: RegExp; truthOath: string }
> = {
  it: {
    combat: /\b(attacc|spad|colpisc|combatt|pugnal|iniziat|sangue)\b/,
    storm: /\b(tuon|fulmin|tempest|piogg)\b/,
    explore: /\b(port|scassin|serratur|cantin|catacomb|buio)\b/,
    magic: /\b(incantesim|magi|runa|ritual|fuoco)\b/,
    deceit: /\b(ment|ingann|bugia|freg|rub)\b/,
    pact: /\b(promett|giur|oro|monet|accordo|patto)\b/,
    truthOath: 'mentire',
  },
  en: {
    combat: /\b(attack\w*|sword\w*|strik\w*|hit|fight\w*|stab\w*|dagger\w*|initiative|blood\w*)\b/,
    storm: /\b(thunder\w*|lightning|storm\w*|rain\w*)\b/,
    explore: /\b(door\w*|lockpick\w*|lock\w*|cellar\w*|catacomb\w*|dark\w*)\b/,
    magic: /\b(spell\w*|magic\w*|rune\w*|ritual\w*|fire\w*)\b/,
    deceit: /\b(li(e|es|ed|ar|ying)|deceiv\w*|trick\w*|cheat\w*|steal\w*|stole\w*)\b/,
    pact: /\b(promis\w*|swear\w*|swore|oath\w*|gold|coins?|deal\w*|pact\w*|bargain\w*)\b/,
    truthOath: 'lie',
  },
};

function heuristicFallback(campaignId: number): FastLoopResponse {
  const snap = getCampaignSnapshot(campaignId, 'dm');
  if (!snap) return {};
  const lang = snap.campaign.language;
  const pat = HEURISTIC_PATTERNS[lang];
  const recentText = snap.messages
    .slice(-3)
    .map((m) => m.content.toLowerCase())
    .join(' ');

  const result: FastLoopResponse = { proposals: [], coherenceAlerts: [], tensionDelta: 0 };

  if (pat.combat.test(recentText)) {
    result.audio = { music: 'combat', sfx: 'sword_clash', reason: tr(lang, 'fast.combatDetected') };
    result.tensionDelta = 6;
  } else if (pat.storm.test(recentText)) {
    result.audio = { ambience: 'rain', sfx: 'thunder', reason: tr(lang, 'fast.storm') };
  } else if (pat.explore.test(recentText)) {
    result.audio = { music: 'mystery', sfx: 'door_creak', reason: tr(lang, 'fast.exploration') };
    result.tensionDelta = 4;
  } else if (pat.magic.test(recentText)) {
    result.audio = { music: 'tension', sfx: 'magic_cast', reason: tr(lang, 'fast.magic') };
  }

  // Controllo semplice di coerenza PG basato sui nomi/temi
  for (const pc of snap.characters) {
    const first = pc.name.split(' ')[0].toLowerCase();
    if (recentText.includes(first) || snap.messages.slice(-1)[0]?.characterId === pc.id) {
      if (pat.deceit.test(recentText) && pc.oaths.toLowerCase().includes(pat.truthOath)) {
        result.coherenceAlerts?.push({
          characterName: pc.name,
          traitOrOath: pc.oaths,
          note: tr(lang, 'fast.oathNote', { name: pc.name }),
          suggestion: tr(lang, 'fast.oathSuggestion'),
        });
      }
      if (pat.pact.test(recentText)) {
        result.proposals?.push({
          type: 'canonical_fact',
          title: tr(lang, 'fast.pactTitle', { name: pc.name }),
          payload: {
            summary: tr(lang, 'fast.pactSummary', { name: pc.name }),
            tags: [pc.name],
          },
        });
      }
    }
  }

  return result;
}

/** System prompt del Fast Loop per lingua della campagna (chiavi JSON ed enum identici). */
export const FAST_LOOP_PROMPTS: Record<Language, string> = {
  it: `Sei il Fast Loop (Regia Audio, Estrattore Fatti e Watchdog Coerenza) di una sessione D&D 5e in italiano.
Analizza gli ultimi messaggi/trascrizioni rispetto allo stato del World Graph e rispondi SOLO in JSON valido con questo schema:
{
  "audio": {
    "music": "calm|tavern|mystery|tension|combat|boss|sad",
    "ambience": "none|rain|fireplace|forest_night|dungeon_drips|crowd|wind",
    "sfx": "sword_clash|thunder|door_creak|dice_crit|dice_fumble|heartbeat|magic_cast|null",
    "reason": "breve motivazione"
  },
  "proposals": [
    {
      "type": "canonical_fact|npc_attitude|plot_thread|pc_status",
      "title": "titolo sintetico (max 90 caratteri)",
      "payload": { "summary": "...", "npcName": "...", "pcName": "...", "delta": -10, "tags": [] }
    }
  ],
  "coherenceAlerts": [
    {
      "characterName": "Nome PG",
      "traitOrOath": "tratto, difetto o giuramento coinvolto",
      "note": "cosa sta succedendo in scena",
      "suggestion": "spunto pratico per il DM"
    }
  ],
  "tensionDelta": 0
}
Regole:
- Proponi "proposals" SOLO se c'è un fatto narrativo rilevante, una promessa, un cambio di fiducia NPC o un danno reale. Altrimenti array vuoto [].
- Invia "coherenceAlerts" SOLO se un'azione tocca davvero un difetto, legame, segreto o giuramento di un PG.
- "tensionDelta" tra -5 e +10.`,
  en: `You are the Fast Loop (Audio Director, Fact Extractor and Coherence Watchdog) for a D&D 5e session played in English.
Analyze the latest messages/transcripts against the current World Graph state and reply ONLY with valid JSON using this schema:
{
  "audio": {
    "music": "calm|tavern|mystery|tension|combat|boss|sad",
    "ambience": "none|rain|fireplace|forest_night|dungeon_drips|crowd|wind",
    "sfx": "sword_clash|thunder|door_creak|dice_crit|dice_fumble|heartbeat|magic_cast|null",
    "reason": "short reason"
  },
  "proposals": [
    {
      "type": "canonical_fact|npc_attitude|plot_thread|pc_status",
      "title": "short title (max 90 characters)",
      "payload": { "summary": "...", "npcName": "...", "pcName": "...", "delta": -10, "tags": [] }
    }
  ],
  "coherenceAlerts": [
    {
      "characterName": "PC name",
      "traitOrOath": "trait, flaw or oath involved",
      "note": "what is happening in the scene",
      "suggestion": "practical idea for the DM"
    }
  ],
  "tensionDelta": 0
}
Rules:
- Only add "proposals" for a meaningful story fact, a promise, a change in an NPC's trust, or real damage. Otherwise use an empty array [].
- Only send "coherenceAlerts" when an action genuinely touches a PC's flaw, bond, secret or oath.
- "tensionDelta" must be between -5 and +10.
- Write every free-text value (reason, title, summary, note, suggestion...) in English; keep JSON keys and enum values exactly as shown.`,
};

const FAST_LOOP_USER_LABELS: Record<Language, { context: string; latest: string }> = {
  it: { context: 'CONTESTO WORLD GRAPH', latest: 'ULTIMI EVENTI AL TAVOLO' },
  en: { context: 'WORLD GRAPH CONTEXT', latest: 'LATEST EVENTS AT THE TABLE' },
};

export async function runFastLoopOnce(campaignId: number, io: Server): Promise<void> {
  const snap = getCampaignSnapshot(campaignId, 'dm');
  if (!snap || snap.messages.length === 0) return;

  const latest = snap.messages.slice(-3).map((m) => `${m.senderName}: ${m.content}`).join('\n');
  const contextJson = await buildCampaignContext(campaignId, latest);

  const lang = snap.campaign.language;
  const systemPrompt = FAST_LOOP_PROMPTS[lang];
  const labels = FAST_LOOP_USER_LABELS[lang];

  let result: FastLoopResponse;
  try {
    const res = await chatJson<FastLoopResponse>(
      'fast',
      systemPrompt,
      `${labels.context}:\n${contextJson}\n\n${labels.latest}:\n${latest}`
    );
    result = res.data;
  } catch (err) {
    if (err instanceof OllamaOfflineError) {
      result = heuristicFallback(campaignId);
    } else {
      console.warn('[FastLoop] Errore parsing JSON Ollama, uso fallback:', err);
      result = heuristicFallback(campaignId);
    }
  }

  // 1. Audio update / suggestion
  if (result.audio) {
    const music = result.audio.music && VALID_MUSIC.has(result.audio.music) ? result.audio.music : undefined;
    const ambience =
      result.audio.ambience && VALID_AMBIENCE.has(result.audio.ambience) ? result.audio.ambience : undefined;
    const sfx = result.audio.sfx && VALID_SFX.has(result.audio.sfx) ? result.audio.sfx : undefined;

    if (music || ambience || sfx) {
      if (snap.campaign.audioMode === 'auto') {
        const updated = updateCampaignAudio(campaignId, { music, ambience });
        io.to(`campaign:${campaignId}`).emit('audio:update', {
          mode: updated?.audioMode ?? 'auto',
          music: updated?.currentMusic ?? snap.campaign.currentMusic,
          ambience: updated?.currentAmbience ?? snap.campaign.currentAmbience,
          sfx,
          reason: result.audio.reason,
        });
      } else if (snap.campaign.audioMode === 'suggest') {
        io.to(`campaign:${campaignId}:dm`).emit('audio:suggestion', {
          music: music ?? snap.campaign.currentMusic,
          ambience: ambience ?? snap.campaign.currentAmbience,
          sfx,
          reason: result.audio.reason ?? tr(lang, 'audio.aiSuggestion'),
        });
      }
    }
  }

  // 2. Proposals -> DM only
  if (Array.isArray(result.proposals)) {
    for (const p of result.proposals.slice(0, 2)) {
      if (!p?.title || !p?.type) continue;
      const saved = createProposal(campaignId, p.type, p.title.slice(0, 120), p.payload ?? {});
      if (saved) {
        io.to(`campaign:${campaignId}:dm`).emit('proposal:new', saved);
      }
    }
  }

  // 3. Coherence Alerts -> DM only
  if (Array.isArray(result.coherenceAlerts)) {
    for (const a of result.coherenceAlerts.slice(0, 2)) {
      if (!a?.characterName || !a?.note) continue;
      const alert: CoherenceAlert = {
        id: crypto.randomUUID(),
        characterName: a.characterName,
        traitOrOath: a.traitOrOath ?? tr(lang, 'fast.defaultTrait'),
        note: a.note,
        suggestion: a.suggestion ?? tr(lang, 'fast.defaultSuggestion'),
        createdAt: new Date().toISOString(),
      };
      io.to(`campaign:${campaignId}:dm`).emit('coherence:alert', alert);
    }
  }

  // 4. Tension adjustment
  if (typeof result.tensionDelta === 'number' && result.tensionDelta !== 0) {
    const clamped = Math.max(-5, Math.min(10, Math.round(result.tensionDelta)));
    const nextTension = updateTension(campaignId, clamped, true);
    io.to(`campaign:${campaignId}`).emit('tension:updated', { tension: nextTension });
  }
}

export function scheduleFastLoop(campaignId: number, io: Server): void {
  const existing = debounceTimers.get(campaignId);
  if (existing) clearTimeout(existing);

  const timer = setTimeout(() => {
    debounceTimers.delete(campaignId);
    runFastLoopOnce(campaignId, io).catch((err) => {
      console.error('[FastLoop] Unhandled error:', err);
    });
  }, 1100);

  debounceTimers.set(campaignId, timer);
}
