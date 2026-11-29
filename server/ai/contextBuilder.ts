import {
  getCampaignSnapshot,
  getCanonicalEventsWithEmbeddings,
  getSourceChunksWithEmbeddings,
} from '../db.js';
import { embedText } from './ollamaClient.js';

function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length === 0 || a.length !== b.length) return 0;
  let dot = 0;
  let magA = 0;
  let magB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    magA += a[i] * a[i];
    magB += b[i] * b[i];
  }
  const denom = Math.sqrt(magA) * Math.sqrt(magB);
  return denom === 0 ? 0 : dot / denom;
}

export async function buildCampaignContext(campaignId: number, queryHint = ''): Promise<string> {
  const snap = getCampaignSnapshot(campaignId, 'dm');
  if (!snap) return '{}';

  const activeLocation =
    snap.locations.find((l) => l.id === snap.campaign.activeLocationId) ?? snap.locations[0] ?? null;

  const npcsInScene = snap.npcs.filter(
    (n) => !activeLocation || n.locationId === null || n.locationId === activeLocation.id
  );

  const allEvents = getCanonicalEventsWithEmbeddings(campaignId);
  let topEvents = allEvents.slice(0, 5);
  const allChunks = getSourceChunksWithEmbeddings(campaignId);
  let topChunks = allChunks.slice(0, 2);

  if (queryHint.trim() && (allEvents.length > 5 || allChunks.length > 2)) {
    const qEmbed = await embedText(queryHint);
    if (qEmbed) {
      topEvents = [...allEvents]
        .sort((a, b) => {
          const sa = a.embedding ? cosineSimilarity(qEmbed, a.embedding) : 0;
          const sb = b.embedding ? cosineSimilarity(qEmbed, b.embedding) : 0;
          return sb - sa;
        })
        .slice(0, 5);
      topChunks = [...allChunks]
        .sort((a, b) => {
          const sa = a.embedding ? cosineSimilarity(qEmbed, a.embedding) : 0;
          const sb = b.embedding ? cosineSimilarity(qEmbed, b.embedding) : 0;
          return sb - sa;
        })
        .slice(0, 2);
    } else {
      const terms = queryHint.toLowerCase().split(/\s+/).filter((w) => w.length > 3);
      const score = (txt: string) =>
        terms.reduce((acc, t) => acc + (txt.toLowerCase().includes(t) ? 1 : 0), 0);
      topEvents = [...allEvents].sort((a, b) => score(b.summary) - score(a.summary)).slice(0, 5);
      topChunks = [...allChunks]
        .sort((a, b) => score(b.translatedContent || b.content) - score(a.translatedContent || a.content))
        .slice(0, 2);
    }
  }

  const en = snap.campaign.language === 'en';
  const compactContext = en
    ? {
        campaign: {
          title: snap.campaign.title,
          setting: snap.campaign.setting,
          tension: snap.campaign.tension,
          chaosLevel: snap.campaign.chaosLevel,
          currentMusic: snap.campaign.currentMusic,
          currentAmbience: snap.campaign.currentAmbience,
        },
        currentScene: activeLocation
          ? {
              name: activeLocation.name,
              description: activeLocation.description,
            }
          : null,
        players: snap.characters.map((c) => ({
          name: c.name,
          class: `${c.race} ${c.charClass} Lv.${c.level}`,
          hp: `${c.hp}/${c.maxHp}`,
          traits: c.traits,
          ideals: c.ideals,
          bonds: c.bonds,
          flaws: c.flaws,
          oaths: c.oaths,
        })),
        npcsPresent: npcsInScene.map((n) => ({
          name: n.name,
          role: n.role,
          status: n.status,
          personality: n.personality,
          goals: n.goals,
          secret: n.secrets,
          attitudeByPc: n.attitudeByPc,
        })),
        openThreads: snap.plotThreads
          .filter((t) => t.status === 'active')
          .slice(0, 5)
          .map((t) => ({
            title: t.title,
            urgency: t.urgency,
            description: t.description,
            entities: t.linkedEntities,
          })),
        sacredRails: snap.sacredRails.filter((r) => r.enabled).map((r) => r.ruleText),
        keyRelationships: snap.entityRelations
          .slice(0, 8)
          .map((r) => `${r.sourceName} <-> ${r.targetName} (${r.relationType}): ${r.description}`),
        campaignBestiary: snap.campaignMonsters.slice(0, 6).map((m) => `${m.name} (HP ${m.hp}, AC ${m.ac}, ${m.attacks})`),
        relevantSourcebookExcerpts: topChunks.map(
          (c) => `[${c.chapterTitle}] ${(c.translatedContent || c.content).slice(0, 550)}`
        ),
        relevantCanonMemory: topEvents.map((e) => e.summary),
        recentMessages: snap.messages.slice(-8).map((m) => `${m.senderName} (${m.source}): ${m.content}`),
      }
    : {
        campagna: {
          titolo: snap.campaign.title,
          ambientazione: snap.campaign.setting,
          tensione: snap.campaign.tension,
          livelloCaos: snap.campaign.chaosLevel,
          musicaAttuale: snap.campaign.currentMusic,
          ambienteAttuale: snap.campaign.currentAmbience,
        },
        scenaAttuale: activeLocation
          ? {
              nome: activeLocation.name,
              descrizione: activeLocation.description,
            }
          : null,
        giocatori: snap.characters.map((c) => ({
          nome: c.name,
          classe: `${c.race} ${c.charClass} Lv.${c.level}`,
          hp: `${c.hp}/${c.maxHp}`,
          tratti: c.traits,
          ideali: c.ideals,
          legami: c.bonds,
          difetti: c.flaws,
          giuramenti: c.oaths,
        })),
        npcPresenti: npcsInScene.map((n) => ({
          nome: n.name,
          ruolo: n.role,
          stato: n.status,
          personalita: n.personality,
          obiettivi: n.goals,
          segreto: n.secrets,
          attitudiniPerPg: n.attitudeByPc,
        })),
        filiAperti: snap.plotThreads
          .filter((t) => t.status === 'active')
          .slice(0, 5)
          .map((t) => ({
            titolo: t.title,
            urgenza: t.urgency,
            descrizione: t.description,
            entita: t.linkedEntities,
          })),
        sacredRails: snap.sacredRails.filter((r) => r.enabled).map((r) => r.ruleText),
        correlazioniChiave: snap.entityRelations.slice(0, 8).map((r) => `${r.sourceName} <-> ${r.targetName} (${r.relationType}): ${r.description}`),
        bestiarioCampagna: snap.campaignMonsters.slice(0, 6).map((m) => `${m.name} (HP ${m.hp}, CA ${m.ac}, ${m.attacks})`),
        estrattiManualeRilevanti: topChunks.map(
          (c) => `[${c.chapterTitle}] ${(c.translatedContent || c.content).slice(0, 550)}`
        ),
        memoriaCanonicaRilevante: topEvents.map((e) => e.summary),
        ultimiMessaggi: snap.messages.slice(-8).map((m) => `${m.senderName} (${m.source}): ${m.content}`),
      };

  return JSON.stringify(compactContext, null, 2);
}
