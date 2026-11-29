import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import cors from 'cors';
import express from 'express';
import multer from 'multer';
import { Server as SocketIOServer } from 'socket.io';
import { generateWhisperCards, triggerBlindDrop } from './ai/director.js';
import { scheduleFastLoop } from './ai/fastLoop.js';
import {
  checkNodesHealth,
  describeImageWithFastVision,
  embedText,
  testAiConnection,
  testDraftNeedsOwnKey,
} from './ai/ollamaClient.js';
import { gpuArbiter } from './ai/gpuArbiter.js';
import { getPublicAiSettings, saveAiRuntimeSettings } from './ai/runtimeConfig.js';
import { extractPrepBundle, translateSourceChunk } from './ai/prepExtractor.js';
import { inPersonMicArbiter } from './ai/micArbiter.js';
import { generateSessionRecap } from './ai/recap.js';
import {
  computeEntityVisualSeed,
  generateSceneImage,
  isAssetMissingOrPlaceholder,
  readLocalGeneratedImageBase64,
  type VisualGenRequest,
} from './ai/visualAdapter.js';
import { config } from './config.js';
import {
  activateSessionBeat,
  addCombatEntryFromToken,
  addCombatReinforcement,
  addMessage,
  addPlotThread,
  addSacredRail,
  advanceCombatTurn,
  advanceSessionNumber,
  assignCampaignItem,
  bringPartyToLocation,
  commitPrepBundle,
  createCampaign,
  createCampaignItem,
  createCampaignMonster,
  createCharacter,
  createEntityRelation,
  createLocation,
  createMapToken,
  createNpc,
  createSessionBeat,
  createSourceDocument,
  db,
  deleteCampaign,
  deleteCampaignItem,
  deleteCampaignMonster,
  deleteCharacter,
  deleteEntityRelation,
  deleteLocation,
  deleteMapToken,
  deleteNpc,
  deletePlotThread,
  deleteSacredRail,
  deleteSessionBeat,
  deleteSourceDocument,
  endCombat,
  exportCampaignBundle,
  getCampaign,
  getCampaignLanguage,
  getCampaignMonster,
  getCampaignSnapshot,
  getEntityRelationCampaignId,
  getMapToken,
  getSourceChunkById,
  getSourceChunks,
  getSourceDocumentById,
  listCampaigns,
  moveMapToken,
  pushUndoSnapshot,
  redoCampaign,
  resolveProposal,
  restCharacter,
  revealCampaignItem,
  seedDefaultCampaignIfEmpty,
  setActiveLocation,
  setCampaignItemImage,
  setCampaignMonsterImage,
  setCharacterFullBody,
  setCharacterPortrait,
  setLocationImage,
  setNpcFullBody,
  setNpcPortrait,
  setStageMode,
  startCombat,
  toggleSacredRail,
  undoCampaign,
  updateCampaign,
  updateCampaignAudio,
  updateCampaignSessionSettings,
  updateCampaignWorldGraph,
  updateCharacter,
  updateCombatEntry,
  updateEntityRelation,
  updateLocationMap,
  updateLocationSceneCast,
  updateMapToken,
  updateNpc,
  updatePlotThreadStatus,
  updateSessionBeatStatus,
  updateSourceChunkEmbedding,
  updateSourceChunkTranslation,
  updateTension,
  verifyCampaignDmPin,
} from './db.js';
import { parseDiceCommand } from './dice.js';
import { isLanguage, reqLang, tr, type I18nKey } from './i18n.js';
import {
  pinGlobalDelayMs,
  pinLockRetryAfterSec,
  recordPinFailure,
  recordPinSuccess,
  safePinEqual,
  type PinScope,
} from './pinGuard.js';
import {
  aoeUpdateSchema,
  audioDmOverrideSchema,
  audioSpatialSendSchema,
  campaignOnlySchema,
  chatSendSchema,
  fogUpdateSchema,
  mapPingSchema,
  onSocket,
  playWhisperSchema,
  recapPresentSchema,
  roomJoinSchema,
  runSocketHandler,
  stageModeSchema,
  tensionSetSchema,
  tokenMoveSchema,
  tvOverlaySetSchema,
  voiceSpeakingSchema,
} from './socketSchemas.js';
import { parseDocumentFile, splitIntoChunks } from './prep/docParser.js';
import { transcribeAudioBuffer } from './stt/whisperClient.js';
import { synthesizeSpeech } from './tts/ttsClient.js';
import type {
  AiSettingsUpdatePayload,
  AudioAmbience,
  AudioLibrary,
  AudioMusic,
  AudioSfx,
  Campaign,
  CampaignSnapshot,
  InPersonMicMode,
  Language,
  PrepAutoProgress,
  Role,
  SceneActor,
  SessionMode,
  SpatialAudioCue,
  StickyNoteColor,
  TableAudioOutput,
  TvDisplayOverlay,
  WorldGraphGroup,
  WorldGraphNodePos,
  WorldGraphState,
  WorldGraphStickyNote,
} from './types.js';

process.on('unhandledRejection', (reason) => {
  console.error('[unhandledRejection]', reason);
});

seedDefaultCampaignIfEmpty();

type I18nVars = Record<string, string | number>;

/** Testo scritto dal server in una campagna, nella lingua della campagna. */
function ct(campaignId: number | null | undefined, key: I18nKey, vars?: I18nVars): string {
  return tr(getCampaignLanguage(campaignId), key, vars);
}

/** Messaggio HTTP (errori/info) nella lingua della richiesta (Accept-Language). */
function ht(req: express.Request, key: I18nKey, vars?: I18nVars): string {
  return tr(reqLang(req), key, vars);
}

const app = express();
if (config.trustProxy) {
  // Numero di hop ("1") come numero; altrimenti stringa Express (loopback, lista IP/CIDR, ...).
  const hops = Number(config.trustProxy);
  app.set('trust proxy', Number.isInteger(hops) && hops >= 0 ? hops : config.trustProxy);
}
if (config.dmPin && config.dmPin.length < 8) {
  console.warn('[Living Table] DM_PIN è più corto di 8 caratteri: si consiglia un PIN di almeno 8 caratteri.');
}
const server = http.createServer(app);
const io = new SocketIOServer(server, {
  cors: { origin: '*' },
});

app.use(cors());
app.use(express.json({ limit: '4mb' }));

fs.mkdirSync(config.generatedDir, { recursive: true });
for (const sub of ['music', 'ambience', 'sfx']) {
  fs.mkdirSync(path.join(config.audioDir, sub), { recursive: true });
}

app.use('/generated', express.static(config.generatedDir));
app.use('/audio', express.static(config.audioDir));

function scanAudioLibrary(): AudioLibrary {
  const lib: AudioLibrary = { music: {}, ambience: {}, sfx: {} };
  const validExt = new Set(['.mp3', '.ogg', '.wav', '.m4a', '.webm']);
  for (const category of ['music', 'ambience', 'sfx'] as const) {
    const dir = path.join(config.audioDir, category);
    if (!fs.existsSync(dir)) continue;
    for (const file of fs.readdirSync(dir)) {
      const ext = path.extname(file).toLowerCase();
      if (!validExt.has(ext)) continue;
      const slot = path.basename(file, ext);
      lib[category][slot] = `/audio/${category}/${encodeURIComponent(file)}`;
    }
  }
  return lib;
}

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 30 * 1024 * 1024 },
});

const docUpload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, os.tmpdir()),
    filename: (_req, file, cb) =>
      cb(
        null,
        `lt-doc-${Date.now()}-${Math.random().toString(36).slice(2)}${path.extname(file.originalname || '')}`
      ),
  }),
  limits: { fileSize: 200 * 1024 * 1024 },
});

gpuArbiter.on('status', (status) => {
  io.emit('gpu:status', { status });
});

function broadcastSnapshotRefresh(campaignId: number) {
  const dmSnap = getCampaignSnapshot(campaignId, 'dm');
  const playerSnap = getCampaignSnapshot(campaignId, 'player');
  if (dmSnap) io.to(`campaign:${campaignId}:dm`).emit('state:sync', dmSnap);
  if (playerSnap) {
    // Invia ai non-DM nella stanza pubblica solo se usano state:sync controllando ruolo client-side,
    // oppure emettiamo un segnale state:invalidate così ogni client refetcha col proprio ruolo.
    io.to(`campaign:${campaignId}`).emit('state:invalidate', { campaignId });
  }
}

const CAMPAIGN_ID_TABLES = {
  locations: 'locations',
  characters: 'characters',
  npcs: 'npcs',
  sacred_rails: 'sacred_rails',
  plot_threads: 'plot_threads',
  campaign_monsters: 'campaign_monsters',
  campaign_items: 'campaign_items',
  session_beats: 'session_beats',
  combat_entries: 'combat_entries',
  map_tokens: 'map_tokens',
} as const;

function getRowCampaignId(table: keyof typeof CAMPAIGN_ID_TABLES, id: number): number | null {
  const safeTable = CAMPAIGN_ID_TABLES[table];
  const row = db.prepare(`SELECT campaign_id FROM ${safeTable} WHERE id = ?`).get(id) as
    | { campaign_id?: number }
    | undefined;
  return typeof row?.campaign_id === 'number' ? row.campaign_id : null;
}

const lastTokenMoveUndoAt = new Map<number, number>();
const portraitAppearanceCache = new Map<string, string>();

async function getPortraitAppearanceSummary(imageUrl: string | null | undefined): Promise<string | null> {
  if (!imageUrl) return null;
  const cached = portraitAppearanceCache.get(imageUrl);
  if (cached) return cached;
  const b64 = readLocalGeneratedImageBase64(imageUrl);
  if (!b64) return null;
  const visionPrompt =
    "Describe ONLY the character's physical appearance in English in one concise comma-separated paragraph (40-55 words max) for an AI illustrator: apparent gender/age, skin tone, face shape, eye color, exact hair color/length/style, beard/facial hair, scars/horns/ears, headwear, visible armor/clothing colors and materials, and painting lighting style. No backstory, no intro text.";
  const summary = await describeImageWithFastVision(b64, visionPrompt);
  if (summary) {
    if (portraitAppearanceCache.size > 200) portraitAppearanceCache.clear();
    portraitAppearanceCache.set(imageUrl, summary);
  }
  return summary;
}

async function buildEntityVisualGenRequest(params: {
  campaignId: number;
  camp: Campaign;
  snap: CampaignSnapshot;
  entityType: 'pc' | 'npc' | 'monster' | 'item';
  entityId: number;
  variant: 'portrait' | 'standee';
  customPrompt?: string;
}): Promise<{ entityName: string; req: VisualGenRequest } | null> {
  const { campaignId, camp, snap, entityType, entityId, variant, customPrompt } = params;
  const seed = computeEntityVisualSeed(campaignId, entityType, entityId);
  let entityName = '';
  let promptDesc = '';
  let counterpartUrl: string | null = null;
  let mood = camp.currentMusic;

  if (entityType === 'pc') {
    const pc = snap.characters.find((c) => c.id === entityId);
    if (!pc) return null;
    entityName = pc.name;
    counterpartUrl = variant === 'standee' ? pc.referenceImagePath : pc.fullBodyImageUrl ?? null;
    const gear = pc.inventory.slice(0, 3).join(', ');
    promptDesc =
      variant === 'standee'
        ? `full body heroic character standee from head to boots, ${pc.race} ${pc.charClass}${gear ? `, wearing/holding ${gear}` : ''}, ${pc.traits}`
        : `fantasy character portrait, head and shoulders, ${pc.race} ${pc.charClass}${gear ? `, wearing ${gear}` : ''}, ${pc.traits}`;
  } else if (entityType === 'npc') {
    const npc = snap.npcs.find((n) => n.id === entityId);
    if (!npc) return null;
    entityName = npc.name;
    counterpartUrl = variant === 'standee' ? npc.referenceImagePath : npc.fullBodyImageUrl ?? null;
    promptDesc =
      variant === 'standee'
        ? `full body character standee from head to boots, ${npc.role}, ${npc.personality}`
        : `fantasy character portrait, head and shoulders, ${npc.role}, ${npc.personality}`;
  } else if (entityType === 'monster') {
    const monster = snap.campaignMonsters.find((m) => m.id === entityId);
    if (!monster) return null;
    entityName = monster.name;
    mood = 'combat';
    counterpartUrl = variant === 'standee' ? monster.imageUrl : monster.fullBodyImageUrl ?? null;
    const monsterDesc =
      [monster.abilities, monster.attacks, monster.notes].filter(Boolean).join(', ') || monster.name;
    promptDesc =
      variant === 'standee'
        ? `full body RPG monster standee from head to ground, ${monster.name}, ${monsterDesc}`
        : `fantasy creature portrait bust, ${monster.name}, ${monsterDesc}`;
  } else {
    const item = snap.campaignItems.find((it) => it.id === entityId);
    if (!item) return null;
    entityName = item.name;
    promptDesc = `detailed RPG artifact illustration, ${item.itemType}, ${item.name}, ${item.description}`;
  }

  let referenceImageUrls: string[] | undefined;
  let finalPrompt = customPrompt?.trim() ? `${promptDesc}, ${customPrompt.trim()}` : promptDesc;
  if (entityType !== 'item' && counterpartUrl && readLocalGeneratedImageBase64(counterpartUrl)) {
    referenceImageUrls = [counterpartUrl];
    const visionDesc = await getPortraitAppearanceSummary(counterpartUrl);
    if (visionDesc) {
      finalPrompt = `SAME CHARACTER AS REFERENCE: ${visionDesc}. ${finalPrompt}`;
    }
  }

  const kind: VisualGenRequest['kind'] =
    entityType === 'item' ? 'item' : variant === 'standee' ? 'standee' : 'portrait';

  return {
    entityName,
    req: {
      campaignTitle: camp.title,
      stylePrompt: camp.stylePrompt,
      loraName: camp.loraName,
      prompt: finalPrompt,
      locationName: entityName,
      mood,
      kind,
      seed,
      ...(referenceImageUrls ? { referenceImageUrls } : {}),
    },
  };
}

// --- Health, AI Runtime Settings & Campaigns ---
app.get('/api/health', asyncRoute(async (req, res) => {
  const health = await checkNodesHealth(gpuArbiter.getStatus(), reqLang(req));
  res.json(health);
}));

app.get('/api/ai/settings', (_req, res) => {
  res.json(getPublicAiSettings());
});

function clientIp(req: express.Request): string {
  return req.ip || req.socket.remoteAddress || 'unknown';
}

const LOOPBACK_IPS = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

/**
 * True se la richiesta arriva dalla macchina stessa. Senza TRUST_PROXY, una richiesta con
 * intestazioni di inoltro è passata da un proxy locale e non viene considerata loopback.
 */
function isLoopbackRequest(req: express.Request): boolean {
  if (!config.trustProxy && (req.headers['x-forwarded-for'] || req.headers['forwarded'])) return false;
  return LOOPBACK_IPS.has(req.ip ?? '');
}

const sleepMs = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Limitatore PIN: 429 se questo IP è bloccato; se il tetto globale è superato, attende un ritardo
 * fisso prima della verifica. Ritorna false se la risposta 429 è già stata inviata.
 */
async function passPinLimiter(scope: PinScope, req: express.Request, res: express.Response): Promise<boolean> {
  const retryAfter = pinLockRetryAfterSec(scope, clientIp(req));
  if (retryAfter > 0) {
    res.setHeader('Retry-After', String(retryAfter));
    res.status(429).json({ error: ht(req, 'err.pinLocked', { seconds: retryAfter }) });
    return false;
  }
  const delay = pinGlobalDelayMs(scope);
  if (delay > 0) await sleepMs(delay);
  return true;
}

/**
 * Autorizza la modifica delle impostazioni AI. Con DM_PIN: PIN obbligatorio da qualsiasi indirizzo.
 * Senza DM_PIN: solo dalla macchina stessa (loopback). Invia 403/429 e ritorna false se non autorizzato.
 */
async function requireGlobalDmPin(req: express.Request, res: express.Response, errorKey: I18nKey): Promise<boolean> {
  if (!config.dmPin) {
    if (isLoopbackRequest(req)) return true;
    res.status(403).json({ error: ht(req, 'err.aiSettingsLoopbackOnly') });
    return false;
  }
  if (!(await passPinLimiter('dm', req, res))) return false;
  const pin = String(req.headers['x-dm-pin'] ?? req.body?.dmPin ?? '').trim();
  if (!safePinEqual(pin, config.dmPin)) {
    recordPinFailure('dm', clientIp(req));
    res.status(403).json({ error: ht(req, errorKey) });
    return false;
  }
  recordPinSuccess('dm', clientIp(req));
  return true;
}

function asyncRoute(
  fn: (req: express.Request, res: express.Response, next: express.NextFunction) => Promise<unknown>
): express.RequestHandler {
  return (req, res, next) => {
    fn(req, res, next).catch(next);
  };
}

app.put('/api/ai/settings', asyncRoute(async (req, res) => {
  if (!(await requireGlobalDmPin(req, res, 'err.aiSettingsPin'))) return;
  const settings = saveAiRuntimeSettings(req.body ?? {});
  const health = await checkNodesHealth(gpuArbiter.getStatus(), reqLang(req));
  res.json({ settings, health });
}));

app.post('/api/ai/settings/test', asyncRoute(async (req, res) => {
  if (!(await requireGlobalDmPin(req, res, 'err.dmPinRequired'))) return;
  const draft = (req.body ?? {}) as AiSettingsUpdatePayload;
  if (testDraftNeedsOwnKey(draft)) {
    res.status(400).json({ error: ht(req, 'err.testNeedsOwnKey') });
    return;
  }
  const result = await testAiConnection(draft, reqLang(req));
  res.json(result);
}));

app.get('/api/campaigns', (_req, res) => {
  res.json({ campaigns: listCampaigns() });
});

app.post('/api/campaigns', (req, res) => {
  const title = String(req.body?.title ?? '').trim();
  if (!title) {
    res.status(400).json({ error: ht(req, 'err.titleMissing') });
    return;
  }
  const rawLanguage = req.body?.language;
  if (rawLanguage !== undefined && !isLanguage(rawLanguage)) {
    res.status(400).json({ error: ht(req, 'err.invalidLanguage') });
    return;
  }
  const language: Language = rawLanguage ?? config.defaultLanguage;
  const campaign = createCampaign({
    title,
    setting: String(req.body?.setting ?? ''),
    stylePrompt: typeof req.body?.stylePrompt === 'string' ? req.body.stylePrompt : undefined,
    loraName: typeof req.body?.loraName === 'string' ? req.body.loraName : undefined,
    chaosLevel: req.body?.chaosLevel ? Number(req.body.chaosLevel) : undefined,
    language,
  });
  res.json({ campaign });
});

app.patch('/api/campaigns/:id', (req, res) => {
  const id = Number(req.params.id);
  if (req.body?.language !== undefined && !isLanguage(req.body.language)) {
    res.status(400).json({ error: ht(req, 'err.invalidLanguage') });
    return;
  }
  const updated = updateCampaign(id, req.body ?? {});
  if (!updated) {
    res.status(404).json({ error: ht(req, 'err.campaignNotFound') });
    return;
  }
  io.to(`campaign:${id}`).emit('state:invalidate', { campaignId: id });
  res.json({ campaign: updated });
});

app.delete('/api/campaigns/:id', (req, res) => {
  const id = Number(req.params.id);
  const all = listCampaigns();
  if (all.length <= 1) {
    res.status(400).json({ error: ht(req, 'err.lastCampaign') });
    return;
  }
  const ok = deleteCampaign(id);
  if (!ok) {
    res.status(404).json({ error: ht(req, 'err.campaignNotFound') });
    return;
  }
  autoProgressByCampaign.delete(id);
  res.json({ ok: true, campaigns: listCampaigns() });
});

// --- Audio Library & Upload ---
app.get('/api/audio/library', (_req, res) => {
  res.json(scanAudioLibrary());
});

app.post('/api/audio/upload', upload.single('file'), (req, res) => {
  const category = String(req.body?.category ?? '');
  const slot = String(req.body?.slot ?? '').replace(/[^a-zA-Z0-9_-]/g, '');
  if (!['music', 'ambience', 'sfx'].includes(category) || !slot || !req.file) {
    res.status(400).json({ error: ht(req, 'err.invalidAudioUpload') });
    return;
  }
  const dir = path.join(config.audioDir, category);
  fs.mkdirSync(dir, { recursive: true });
  const ext = path.extname(req.file.originalname).toLowerCase() || '.mp3';
  // Rimuove eventuali vecchi file per lo stesso slot
  for (const existing of fs.readdirSync(dir)) {
    if (path.basename(existing, path.extname(existing)) === slot) {
      fs.rmSync(path.join(dir, existing), { force: true });
    }
  }
  fs.writeFileSync(path.join(dir, `${slot}${ext}`), req.file.buffer);
  const lib = scanAudioLibrary();
  io.emit('audio:library_updated', lib);
  res.json(lib);
});

app.delete('/api/audio/:category/:slot', (req, res) => {
  const category = String(req.params.category ?? '');
  const slot = String(req.params.slot ?? '').replace(/[^a-zA-Z0-9_-]/g, '');
  if (!['music', 'ambience', 'sfx'].includes(category) || !slot) {
    res.status(400).json({ error: ht(req, 'err.invalidParams') });
    return;
  }
  const dir = path.join(config.audioDir, category);
  if (fs.existsSync(dir)) {
    for (const existing of fs.readdirSync(dir)) {
      if (path.basename(existing, path.extname(existing)) === slot) {
        fs.rmSync(path.join(dir, existing), { force: true });
      }
    }
  }
  const lib = scanAudioLibrary();
  io.emit('audio:library_updated', lib);
  res.json(lib);
});

const tvOverlayByCampaign = new Map<number, TvDisplayOverlay | null>();

async function dispatchSpatialAudioCue(cue: SpatialAudioCue): Promise<SpatialAudioCue> {
  const enriched: SpatialAudioCue = {
    ...cue,
    id: cue.id || `cue-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
  };
  if (enriched.kind === 'tts' && enriched.ttsText?.trim()) {
    const language = getCampaignLanguage(enriched.campaignId);
    enriched.ttsEvent = await synthesizeSpeech({
      text: enriched.ttsText.trim(),
      speakerName: enriched.speakerName || tr(language, 'tts.whisperSpeaker'),
      voiceId: enriched.voiceId || 'narrator',
      language,
    });
  }

  const targets = Array.isArray(enriched.targetCharacterIds) ? enriched.targetCharacterIds : [];
  for (const charId of targets) {
    io.to(`campaign:${enriched.campaignId}:char:${charId}`).emit('audio:spatial_cue', {
      ...enriched,
      effectiveVolume: enriched.targetVolume,
    });
  }

  if (enriched.playOnTv || targets.length === 0) {
    const camp = getCampaign(enriched.campaignId);
    const outVolume = targets.length === 0 ? enriched.targetVolume : enriched.tvVolume;
    io.to(`campaign:${enriched.campaignId}:tv`).emit('audio:spatial_cue', {
      ...enriched,
      effectiveVolume: outVolume,
    });
    if (camp?.tableAudioOutput === 'dm' || camp?.tableAudioOutput === 'all') {
      io.to(`campaign:${enriched.campaignId}:dm`).emit('audio:spatial_cue', {
        ...enriched,
        effectiveVolume: outVolume,
      });
    }
  }

  return enriched;
}

app.patch('/api/campaigns/:id/session-settings', (req, res) => {
  const campaignId = Number(req.params.id);
  const rawMode = req.body?.sessionMode;
  const rawOut = req.body?.tableAudioOutput;
  const rawMic = req.body?.inPersonMicMode;

  const sessionMode: SessionMode | undefined =
    rawMode === 'in_person' || rawMode === 'remote' ? rawMode : undefined;
  const tableAudioOutput: TableAudioOutput | undefined =
    rawOut === 'tv' || rawOut === 'dm' || rawOut === 'all' ? rawOut : undefined;
  const inPersonMicMode: InPersonMicMode | undefined =
    rawMic === 'multi_db' || rawMic === 'ptt_only' || rawMic === 'single_table' ? rawMic : undefined;

  const updated = updateCampaignSessionSettings(campaignId, {
    sessionMode,
    tableAudioOutput,
    inPersonMicMode,
  });
  if (!updated) {
    res.status(404).json({ error: ht(req, 'err.campaignNotFound') });
    return;
  }
  io.to(`campaign:${campaignId}`).emit('campaign:settings_updated', {
    sessionMode: updated.sessionMode,
    tableAudioOutput: updated.tableAudioOutput,
    inPersonMicMode: updated.inPersonMicMode,
  });
  res.json({ campaign: updated });
});

app.post('/api/campaigns/:id/audio/spatial', asyncRoute(async (req, res) => {
  const campaignId = Number(req.params.id);
  const camp = getCampaign(campaignId);
  if (!camp) {
    res.status(404).json({ error: ht(req, 'err.campaignNotFound') });
    return;
  }
  const body = req.body ?? {};
  const kind: SpatialAudioCue['kind'] =
    body.kind === 'ambience_burst' || body.kind === 'tts' ? body.kind : 'sfx';
  const cue: SpatialAudioCue = {
    id: `cue-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    campaignId,
    kind,
    sfx: body.sfx,
    ambience: body.ambience,
    durationMs: Number(body.durationMs ?? 8000),
    ttsText: typeof body.ttsText === 'string' ? body.ttsText : undefined,
    speakerName: typeof body.speakerName === 'string' ? body.speakerName : undefined,
    voiceId: typeof body.voiceId === 'string' ? body.voiceId : undefined,
    targetCharacterIds: Array.isArray(body.targetCharacterIds)
      ? body.targetCharacterIds.map((id: unknown) => Number(id)).filter((n: number) => Number.isFinite(n))
      : [],
    playOnTv: Boolean(body.playOnTv),
    tvVolume: Math.max(0, Math.min(1, Number(body.tvVolume ?? 0.25))),
    targetVolume: Math.max(0, Math.min(1, Number(body.targetVolume ?? 1))),
    pan: Number.isFinite(Number(body.pan)) ? Math.max(-1, Math.min(1, Number(body.pan))) : 0,
    label: typeof body.label === 'string' ? body.label : undefined,
  };
  const sent = await dispatchSpatialAudioCue(cue);
  res.json({ ok: true, cue: sent });
}));

app.post('/api/campaigns/:id/tv/overlay', (req, res) => {
  const campaignId = Number(req.params.id);
  const overlay = (req.body?.overlay as TvDisplayOverlay | null | undefined) ?? null;
  const cleanOverlay: TvDisplayOverlay | null =
    overlay && overlay.imageUrl
      ? {
          kind: overlay.kind === 'entity' || overlay.kind === 'handout' ? overlay.kind : 'image',
          title: String(overlay.title ?? ct(campaignId, 'tv.overlayTitle')).slice(0, 120),
          subtitle: overlay.subtitle ? String(overlay.subtitle).slice(0, 160) : undefined,
          description: overlay.description ? String(overlay.description).slice(0, 500) : undefined,
          imageUrl: String(overlay.imageUrl),
          ts: Date.now(),
        }
      : null;
  tvOverlayByCampaign.set(campaignId, cleanOverlay);
  io.to(`campaign:${campaignId}`).emit('tv:overlay', { overlay: cleanOverlay });
  res.json({ ok: true, overlay: cleanOverlay });
});

app.post('/api/campaigns/:id/verify-dm', asyncRoute(async (req, res) => {
  const campaignId = Number(req.params.id);
  const pin = String(req.body?.pin ?? '');
  if (!(await passPinLimiter('campaign', req, res))) return;
  const ok = verifyCampaignDmPin(campaignId, pin);
  if (ok) recordPinSuccess('campaign', clientIp(req));
  else recordPinFailure('campaign', clientIp(req));
  res.json({ ok });
}));

app.get('/api/campaigns/:id/export', (req, res) => {
  const campaignId = Number(req.params.id);
  const bundle = exportCampaignBundle(campaignId);
  if (!bundle) {
    res.status(404).json({ error: ht(req, 'err.campaignNotFound') });
    return;
  }
  res.setHeader('Content-Disposition', `attachment; filename="living-table-campaign-${campaignId}.json"`);
  res.json(bundle);
});

app.get('/api/campaigns/:id/state', (req, res) => {
  const campaignId = Number(req.params.id);
  const role: Role = req.query.role === 'dm' ? 'dm' : req.query.role === 'tv' ? 'tv' : 'player';
  const charId = req.query.characterId ? Number(req.query.characterId) : null;
  const snapshot = getCampaignSnapshot(campaignId, role, Number.isFinite(charId) ? charId : null);
  if (!snapshot) {
    res.status(404).json({ error: ht(req, 'err.campaignNotFound') });
    return;
  }
  res.json(snapshot);
});

app.post('/api/campaigns/:id/undo', (req, res) => {
  const campaignId = Number(req.params.id);
  const result = undoCampaign(campaignId);
  if (result.ok) {
    const camp = getCampaign(campaignId);
    if (camp) {
      io.to(`campaign:${campaignId}`).emit('stage:mode_updated', { stageMode: camp.stageMode });
    }
    io.to(`campaign:${campaignId}`).emit('state:invalidate', { campaignId });
  }
  res.json(result);
});

app.post('/api/campaigns/:id/redo', (req, res) => {
  const campaignId = Number(req.params.id);
  const result = redoCampaign(campaignId);
  if (result.ok) {
    const camp = getCampaign(campaignId);
    if (camp) {
      io.to(`campaign:${campaignId}`).emit('stage:mode_updated', { stageMode: camp.stageMode });
    }
    io.to(`campaign:${campaignId}`).emit('state:invalidate', { campaignId });
  }
  res.json(result);
});

const VALID_STICKY_COLORS = new Set<StickyNoteColor>(['amber', 'sky', 'emerald', 'rose', 'violet']);

app.put('/api/campaigns/:id/world-graph', (req, res) => {
  const campaignId = Number(req.params.id);
  const camp = getCampaign(campaignId);
  if (!camp) {
    res.status(404).json({ error: ht(req, 'err.campaignNotFound') });
    return;
  }

  const rawPos = req.body?.positions && typeof req.body.positions === 'object' ? req.body.positions : {};
  const positions: Record<string, WorldGraphNodePos> = {};
  for (const [key, val] of Object.entries(rawPos)) {
    if (!val || typeof val !== 'object') continue;
    const x = Number((val as { x?: unknown }).x);
    const y = Number((val as { y?: unknown }).y);
    if (Number.isFinite(x) && Number.isFinite(y)) {
      positions[key] = { x: Math.round(x), y: Math.round(y) };
    }
  }

  const rawNotes = Array.isArray(req.body?.notes) ? req.body.notes : [];
  const notes: WorldGraphStickyNote[] = rawNotes
    .filter((n: unknown) => n && typeof n === 'object')
    .map((n: Record<string, unknown>, idx: number) => {
      const colorRaw = String(n.color ?? 'amber') as StickyNoteColor;
      const x = Number(n.x);
      const y = Number(n.y);
      return {
        id: String(n.id ?? `note-${Date.now()}-${idx}`),
        text: String(n.text ?? '').slice(0, 1000),
        x: Number.isFinite(x) ? Math.round(x) : 120,
        y: Number.isFinite(y) ? Math.round(y) : 120,
        color: VALID_STICKY_COLORS.has(colorRaw) ? colorRaw : 'amber',
        secretDm: Boolean(n.secretDm),
      };
    });

  const rawGroups = Array.isArray(req.body?.groups) ? req.body.groups : [];
  const groups: WorldGraphGroup[] = rawGroups
    .filter((g: unknown) => g && typeof g === 'object')
    .map((g: Record<string, unknown>, idx: number) => {
      const colorRaw = String(g.color ?? 'sky') as StickyNoteColor;
      const x = Number(g.x);
      const y = Number(g.y);
      const width = Number(g.width);
      const height = Number(g.height);
      return {
        id: String(g.id ?? `group-${Date.now()}-${idx}`),
        title: String(g.title ?? ct(campaignId, 'worldGraph.groupTitle')).slice(0, 120),
        x: Number.isFinite(x) ? Math.round(x) : 80,
        y: Number.isFinite(y) ? Math.round(y) : 80,
        width: Number.isFinite(width) ? Math.max(180, Math.round(width)) : 360,
        height: Number.isFinite(height) ? Math.max(120, Math.round(height)) : 280,
        color: VALID_STICKY_COLORS.has(colorRaw) ? colorRaw : 'sky',
        secretDm: Boolean(g.secretDm),
      };
    });

  const cleanState: WorldGraphState = { positions, notes, groups };
  if (req.body?.skipUndo !== true) {
    pushUndoSnapshot(campaignId, ct(campaignId, 'undo.worldGraph'));
  }
  const saved = updateCampaignWorldGraph(campaignId, cleanState);
  io.to(`campaign:${campaignId}`).emit('state:invalidate', { campaignId });
  res.json({ worldGraph: saved });
});

// --- Locations, Portraits & Tactical Map ---
app.post('/api/campaigns/:id/locations', (req, res) => {
  const campaignId = Number(req.params.id);
  const name = String(req.body?.name ?? '').trim();
  if (!name) {
    res.status(400).json({ error: ht(req, 'err.nameMissing') });
    return;
  }
  pushUndoSnapshot(campaignId, ct(campaignId, 'undo.newLocation', { name }));
  const location = createLocation(campaignId, {
    name,
    description: String(req.body?.description ?? ''),
    mood: req.body?.mood,
    ambience: req.body?.ambience,
  });
  io.to(`campaign:${campaignId}`).emit('state:invalidate', { campaignId });
  res.json({ location });
});

app.patch('/api/locations/:id/map', (req, res) => {
  const locationId = Number(req.params.id);
  const existingCampId = getRowCampaignId('locations', locationId);
  if (existingCampId !== null) pushUndoSnapshot(existingCampId, ct(existingCampId, 'undo.mapEdit'));
  const loc = updateLocationMap(locationId, req.body ?? {});
  if (!loc) {
    res.status(404).json({ error: ht(req, 'err.locationNotFound') });
    return;
  }
  io.to(`campaign:${loc.campaignId}`).emit('state:invalidate', { campaignId: loc.campaignId });
  res.json({ location: loc });
});

app.patch('/api/locations/:id/scene-cast', (req, res) => {
  const locationId = Number(req.params.id);
  if (!Array.isArray(req.body?.sceneCast)) {
    res.status(400).json({ error: ht(req, 'err.sceneCastArray') });
    return;
  }
  const existingCampId = getRowCampaignId('locations', locationId);
  if (existingCampId === null) {
    res.status(404).json({ error: ht(req, 'err.locationNotFound') });
    return;
  }
  pushUndoSnapshot(existingCampId, ct(existingCampId, 'undo.sceneCast'));
  const loc = updateLocationSceneCast(locationId, req.body.sceneCast as SceneActor[]);
  if (!loc) {
    res.status(404).json({ error: ht(req, 'err.locationNotFound') });
    return;
  }
  io.to(`campaign:${loc.campaignId}`).emit('state:invalidate', { campaignId: loc.campaignId });
  res.json({ location: loc });
});

app.post('/api/locations/:id/map-upload', upload.single('image'), (req, res) => {
  const locationId = Number(req.params.id);
  if (!req.file) {
    res.status(400).json({ error: ht(req, 'err.imageMissing') });
    return;
  }
  const existingCampId = getRowCampaignId('locations', locationId);
  if (existingCampId === null) {
    res.status(404).json({ error: ht(req, 'err.locationNotFound') });
    return;
  }
  pushUndoSnapshot(existingCampId, ct(existingCampId, 'undo.mapUpload'));
  const ext = path.extname(req.file.originalname).toLowerCase() || '.png';
  const filename = `map_upload_${locationId}_${Date.now()}${ext}`;
  fs.writeFileSync(path.join(config.generatedDir, filename), req.file.buffer);
  const mapImageUrl = `/generated/${filename}`;
  const snapBefore = getCampaignSnapshot(existingCampId, 'dm');
  const prevLoc = snapBefore?.locations.find((l) => l.id === locationId);
  const enableFog = prevLoc && !prevLoc.mapImageUrl && prevLoc.fogRevealed.length === 0 ? true : undefined;

  const loc = updateLocationMap(locationId, {
    mapImageUrl,
    ...(enableFog !== undefined ? { fogEnabled: enableFog } : {}),
  });
  if (!loc) {
    res.status(404).json({ error: ht(req, 'err.locationNotFound') });
    return;
  }
  io.to(`campaign:${loc.campaignId}`).emit('state:invalidate', { campaignId: loc.campaignId });
  res.json({ location: loc });
});

app.post('/api/campaigns/:id/visuals/portrait', asyncRoute(async (req, res) => {
  const campaignId = Number(req.params.id);
  const camp = getCampaign(campaignId);
  const snap = getCampaignSnapshot(campaignId, 'dm');
  if (!camp || !snap) {
    res.status(404).json({ error: ht(req, 'err.campaignNotFound') });
    return;
  }
  const entityType = req.body?.entityType === 'npc' ? 'npc' : 'pc';
  const entityId = Number(req.body?.entityId);

  const built = await buildEntityVisualGenRequest({
    campaignId,
    camp,
    snap,
    entityType,
    entityId,
    variant: 'portrait',
  });
  if (!built) {
    res.status(404).json({ error: ht(req, entityType === 'pc' ? 'err.pcNotFound' : 'err.npcNotFound') });
    return;
  }

  try {
    const imageUrl = await gpuArbiter.runFluxJob(() => generateSceneImage(built.req));
    pushUndoSnapshot(campaignId, ct(campaignId, 'undo.portrait', { name: built.entityName }));
    if (entityType === 'pc') setCharacterPortrait(entityId, imageUrl);
    else setNpcPortrait(entityId, imageUrl);
    io.to(`campaign:${campaignId}`).emit('state:invalidate', { campaignId });
    res.json({ imageUrl });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : ht(req, 'err.portrait') });
  }
}));

app.post('/api/campaigns/:id/visuals/entity', asyncRoute(async (req, res) => {
  const campaignId = Number(req.params.id);
  const camp = getCampaign(campaignId);
  const snap = getCampaignSnapshot(campaignId, 'dm');
  if (!camp || !snap) {
    res.status(404).json({ error: ht(req, 'err.campaignNotFound') });
    return;
  }

  const rawType = String(req.body?.entityType ?? 'pc');
  const entityType: 'pc' | 'npc' | 'monster' | 'item' =
    rawType === 'npc' || rawType === 'monster' || rawType === 'item' ? rawType : 'pc';
  const entityId = Number(req.body?.entityId);
  const variant: 'portrait' | 'standee' = req.body?.variant === 'standee' ? 'standee' : 'portrait';
  const customPrompt = typeof req.body?.customPrompt === 'string' ? req.body.customPrompt.trim() : '';

  const built = await buildEntityVisualGenRequest({
    campaignId,
    camp,
    snap,
    entityType,
    entityId,
    variant,
    customPrompt,
  });
  if (!built) {
    res.status(404).json({ error: ht(req, 'err.entityNotFound') });
    return;
  }

  try {
    const imageUrl = await gpuArbiter.runFluxJob(() => generateSceneImage(built.req));

    const actionLabel = ct(
      campaignId,
      entityType === 'item' ? 'undo.itemIllustration' : variant === 'standee' ? 'undo.fullBody' : 'undo.portrait',
      { name: built.entityName }
    );
    pushUndoSnapshot(campaignId, actionLabel);

    if (entityType === 'pc') {
      if (variant === 'standee') setCharacterFullBody(entityId, imageUrl);
      else setCharacterPortrait(entityId, imageUrl);
    } else if (entityType === 'npc') {
      if (variant === 'standee') setNpcFullBody(entityId, imageUrl);
      else setNpcPortrait(entityId, imageUrl);
    } else if (entityType === 'monster') {
      setCampaignMonsterImage(entityId, imageUrl, variant);
    } else {
      setCampaignItemImage(entityId, imageUrl);
    }

    io.to(`campaign:${campaignId}`).emit('state:invalidate', { campaignId });
    res.json({ imageUrl, variant, kind: built.req.kind });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : ht(req, 'err.entityVisual') });
  }
}));

app.post('/api/campaigns/:id/visuals/map', asyncRoute(async (req, res) => {
  const campaignId = Number(req.params.id);
  const camp = getCampaign(campaignId);
  const snap = getCampaignSnapshot(campaignId, 'dm');
  if (!camp || !snap) {
    res.status(404).json({ error: ht(req, 'err.campaignNotFound') });
    return;
  }
  const loc =
    snap.locations.find((l) => l.id === Number(req.body?.locationId ?? camp.activeLocationId)) ??
    snap.locations[0];
  if (!loc) {
    res.status(404).json({ error: ht(req, 'err.locationNotFound') });
    return;
  }
  const customPrompt = typeof req.body?.prompt === 'string' ? req.body.prompt.trim() : '';
  const prompt = customPrompt || loc.description?.trim() || loc.name;

  try {
    const mapImageUrl = await gpuArbiter.runFluxJob(() =>
      generateSceneImage({
        campaignTitle: camp.title,
        stylePrompt: camp.stylePrompt,
        loraName: '',
        prompt,
        locationName: loc.name,
        mood: loc.mood,
        kind: 'map',
      })
    );
    pushUndoSnapshot(campaignId, ct(campaignId, 'undo.fluxMap', { name: loc.name }));
    const enableFog = !loc.mapImageUrl && loc.fogRevealed.length === 0 ? true : undefined;
    updateLocationMap(loc.id, {
      mapImageUrl,
      ...(enableFog !== undefined ? { fogEnabled: enableFog } : {}),
    });
    io.to(`campaign:${campaignId}`).emit('state:invalidate', { campaignId });
    res.json({ mapImageUrl });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : ht(req, 'err.fluxMap') });
  }
}));

app.post('/api/campaigns/:id/tokens', (req, res) => {
  const campaignId = Number(req.params.id);
  const label = String(req.body?.label ?? '').trim();
  const locationId = Number(req.body?.locationId);
  if (!label || !locationId) {
    res.status(400).json({ error: ht(req, 'err.labelOrLocationMissing') });
    return;
  }
  pushUndoSnapshot(campaignId, ct(campaignId, 'undo.newToken', { label }));
  const token = createMapToken({
    campaignId,
    locationId,
    entityType: req.body?.entityType ?? 'monster',
    entityId: req.body?.entityId ?? null,
    label,
    x: Number(req.body?.x ?? 8),
    y: Number(req.body?.y ?? 6),
    sizeCells: Number(req.body?.sizeCells ?? 1),
    color: String(req.body?.color ?? '#ef4444'),
    hp: Number(req.body?.hp ?? 20),
    maxHp: Number(req.body?.maxHp ?? req.body?.hp ?? 20),
    ac: Number(req.body?.ac ?? 13),
    imageUrl: req.body?.imageUrl ?? null,
    hiddenFromPlayers: Boolean(req.body?.hiddenFromPlayers),
  });
  const camp = getCampaign(campaignId);
  if (camp?.combatActive && req.body?.addToCombat !== false) {
    addCombatEntryFromToken(token);
  }
  io.to(`campaign:${campaignId}`).emit('state:invalidate', { campaignId });
  res.json({ token });
});

app.post('/api/campaigns/:id/tokens/bring-party', (req, res) => {
  const campaignId = Number(req.params.id);
  const camp = getCampaign(campaignId);
  const locationId = Number(req.body?.locationId ?? camp?.activeLocationId ?? 1);
  pushUndoSnapshot(campaignId, ct(campaignId, 'undo.bringParty'));
  const tokens = bringPartyToLocation(campaignId, locationId);
  io.to(`campaign:${campaignId}`).emit('state:invalidate', { campaignId });
  res.json({ tokens });
});

app.patch('/api/tokens/:id', (req, res) => {
  const tokenId = Number(req.params.id);
  const existingCampId = getRowCampaignId('map_tokens', tokenId);
  if (existingCampId !== null) pushUndoSnapshot(existingCampId, ct(existingCampId, 'undo.tokenEdit'));
  const token = updateMapToken(tokenId, req.body ?? {});
  if (!token) {
    res.status(404).json({ error: ht(req, 'err.tokenNotFound') });
    return;
  }
  io.to(`campaign:${token.campaignId}`).emit('state:invalidate', { campaignId: token.campaignId });
  res.json({ token });
});

app.delete('/api/tokens/:id', (req, res) => {
  const existing = getMapToken(Number(req.params.id));
  if (existing) pushUndoSnapshot(existing.campaignId, ct(existing.campaignId, 'undo.tokenRemoved', { label: existing.label }));
  const ok = deleteMapToken(Number(req.params.id));
  if (existing) {
    io.to(`campaign:${existing.campaignId}`).emit('state:invalidate', { campaignId: existing.campaignId });
  }
  res.json({ ok });
});

app.delete('/api/locations/:id', (req, res) => {
  const locId = Number(req.params.id);
  const existingCampId = getRowCampaignId('locations', locId);
  if (existingCampId !== null) pushUndoSnapshot(existingCampId, ct(existingCampId, 'undo.locationDeleted'));
  const result = deleteLocation(locId);
  if (!result.ok || result.campaignId === null) {
    res.status(404).json({ error: ht(req, 'err.locationNotFound') });
    return;
  }
  io.to(`campaign:${result.campaignId}`).emit('state:invalidate', { campaignId: result.campaignId });
  res.json({ ok: true });
});

app.post('/api/campaigns/:id/locations/active', (req, res) => {
  const campaignId = Number(req.params.id);
  const locationId = Number(req.body?.locationId);
  pushUndoSnapshot(campaignId, ct(campaignId, 'undo.activeLocation'));
  const loc = setActiveLocation(campaignId, locationId);
  if (!loc) {
    res.status(404).json({ error: ht(req, 'err.locationNotFound') });
    return;
  }
  const camp = getCampaign(campaignId);
  io.to(`campaign:${campaignId}`).emit('audio:update', {
    mode: camp?.audioMode ?? 'auto',
    music: loc.mood,
    ambience: loc.ambience,
    reason: ct(campaignId, 'audio.sceneChange', { name: loc.name }),
  });
  io.to(`campaign:${campaignId}`).emit('state:invalidate', { campaignId });
  res.json({ location: loc });
});

app.post('/api/campaigns/:id/visuals/generate', asyncRoute(async (req, res) => {
  const campaignId = Number(req.params.id);
  const camp = getCampaign(campaignId);
  if (!camp) {
    res.status(404).json({ error: ht(req, 'err.campaignNotFound') });
    return;
  }
  const snap = getCampaignSnapshot(campaignId, 'dm');
  const activeLoc =
    snap?.locations.find((l) => l.id === Number(req.body?.locationId ?? camp.activeLocationId)) ??
    snap?.locations[0];
  const customPrompt = typeof req.body?.prompt === 'string' ? req.body.prompt.trim() : '';
  const prompt =
    customPrompt ||
    (activeLoc ? activeLoc.description?.trim() || activeLoc.name : camp.setting?.trim() || camp.title);

  try {
    const imageUrl = await gpuArbiter.runFluxJob(() =>
      generateSceneImage({
        campaignTitle: camp.title,
        stylePrompt: camp.stylePrompt,
        loraName: camp.loraName,
        prompt,
        locationName: activeLoc?.name ?? camp.title,
        mood: activeLoc?.mood ?? camp.currentMusic,
        kind: 'scene',
      })
    );
    if (activeLoc) {
      pushUndoSnapshot(campaignId, ct(campaignId, 'undo.fluxScene', { name: activeLoc.name }));
      setLocationImage(activeLoc.id, imageUrl);
    }
    io.to(`campaign:${campaignId}`).emit('stage:image_updated', {
      locationId: activeLoc?.id ?? null,
      imageUrl,
      title: activeLoc?.name ?? camp.title,
    });
    io.to(`campaign:${campaignId}`).emit('state:invalidate', { campaignId });
    res.json({ imageUrl });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : ht(req, 'err.imageGeneration') });
  }
}));

// --- Characters & NPCs ---
app.post('/api/campaigns/:id/characters', (req, res) => {
  const campaignId = Number(req.params.id);
  const name = String(req.body?.name ?? '').trim();
  if (!name) {
    res.status(400).json({ error: ht(req, 'err.nameMissing') });
    return;
  }
  pushUndoSnapshot(campaignId, ct(campaignId, 'undo.newPc', { name }));
  const character = createCharacter(campaignId, req.body);
  io.to(`campaign:${campaignId}`).emit('state:invalidate', { campaignId });
  res.json({ character });
});

app.delete('/api/characters/:id', (req, res) => {
  const charId = Number(req.params.id);
  const existingCampId = getRowCampaignId('characters', charId);
  if (existingCampId !== null) pushUndoSnapshot(existingCampId, ct(existingCampId, 'undo.pcDeleted'));
  const ok = deleteCharacter(charId);
  if (ok && existingCampId !== null) {
    io.to(`campaign:${existingCampId}`).emit('state:invalidate', { campaignId: existingCampId });
  }
  res.json({ ok });
});

app.patch('/api/characters/:id', (req, res) => {
  const id = Number(req.params.id);
  const existingCampId = getRowCampaignId('characters', id);
  if (existingCampId !== null) pushUndoSnapshot(existingCampId, ct(existingCampId, 'undo.pcEdit'));
  const updated = updateCharacter(id, req.body ?? {});
  if (!updated) {
    res.status(404).json({ error: ht(req, 'err.characterNotFound') });
    return;
  }
  io.to(`campaign:${updated.campaignId}`).emit('state:invalidate', { campaignId: updated.campaignId });
  res.json({ character: updated });
});

app.post('/api/characters/:id/rest', (req, res) => {
  const id = Number(req.params.id);
  const existingCampId = getRowCampaignId('characters', id);
  if (existingCampId !== null) pushUndoSnapshot(existingCampId, ct(existingCampId, 'undo.pcRest'));
  const kind = req.body?.kind === 'short' ? 'short' : 'long';
  const updated = restCharacter(id, kind);
  if (!updated) {
    res.status(404).json({ error: ht(req, 'err.characterNotFound') });
    return;
  }
  const msg = addMessage({
    campaignId: updated.campaignId,
    senderName: ct(updated.campaignId, 'sys.senderName'),
    senderRole: 'dm',
    source: 'system',
    content: ct(updated.campaignId, kind === 'long' ? 'rest.long' : 'rest.short', {
      name: updated.name,
      hp: updated.hp,
      maxHp: updated.maxHp,
    }),
  });
  io.to(`campaign:${updated.campaignId}`).emit('chat:message', msg);
  io.to(`campaign:${updated.campaignId}`).emit('state:invalidate', { campaignId: updated.campaignId });
  res.json({ character: updated });
});

app.post('/api/campaigns/:id/npcs', (req, res) => {
  const campaignId = Number(req.params.id);
  const name = String(req.body?.name ?? '').trim();
  if (!name) {
    res.status(400).json({ error: ht(req, 'err.nameMissing') });
    return;
  }
  pushUndoSnapshot(campaignId, ct(campaignId, 'undo.newNpc', { name }));
  const npc = createNpc(campaignId, req.body);
  io.to(`campaign:${campaignId}`).emit('state:invalidate', { campaignId });
  res.json({ npc });
});

app.delete('/api/npcs/:id', (req, res) => {
  const npcId = Number(req.params.id);
  const existingCampId = getRowCampaignId('npcs', npcId);
  if (existingCampId !== null) pushUndoSnapshot(existingCampId, ct(existingCampId, 'undo.npcDeleted'));
  const ok = deleteNpc(npcId);
  if (ok && existingCampId !== null) {
    io.to(`campaign:${existingCampId}`).emit('state:invalidate', { campaignId: existingCampId });
  }
  res.json({ ok });
});

app.patch('/api/npcs/:id', (req, res) => {
  const id = Number(req.params.id);
  const existingCampId = getRowCampaignId('npcs', id);
  if (existingCampId !== null) pushUndoSnapshot(existingCampId, ct(existingCampId, 'undo.npcEdit'));
  const updated = updateNpc(id, req.body ?? {});
  if (!updated) {
    res.status(404).json({ error: ht(req, 'err.npcNotFound') });
    return;
  }
  io.to(`campaign:${updated.campaignId}`).emit('state:invalidate', { campaignId: updated.campaignId });
  res.json({ npc: updated });
});

// --- Sacred Rails & Plot Threads ---
app.post('/api/campaigns/:id/rails', (req, res) => {
  const campaignId = Number(req.params.id);
  const ruleText = String(req.body?.ruleText ?? '').trim();
  if (!ruleText) {
    res.status(400).json({ error: ht(req, 'err.ruleTextMissing') });
    return;
  }
  pushUndoSnapshot(campaignId, ct(campaignId, 'undo.newRail'));
  const rail = addSacredRail(campaignId, ruleText);
  io.to(`campaign:${campaignId}`).emit('state:invalidate', { campaignId });
  res.json({ rail });
});

app.patch('/api/rails/:id', (req, res) => {
  const railId = Number(req.params.id);
  const existingCampId = getRowCampaignId('sacred_rails', railId);
  if (existingCampId !== null) pushUndoSnapshot(existingCampId, ct(existingCampId, 'undo.railUpdated'));
  const enabled = Boolean(req.body?.enabled);
  const rail = toggleSacredRail(railId, enabled);
  if (!rail) {
    res.status(404).json({ error: ht(req, 'err.railNotFound') });
    return;
  }
  io.to(`campaign:${rail.campaignId}`).emit('state:invalidate', { campaignId: rail.campaignId });
  res.json({ rail });
});

app.delete('/api/rails/:id', (req, res) => {
  const railId = Number(req.params.id);
  const existingCampId = getRowCampaignId('sacred_rails', railId);
  if (existingCampId !== null) pushUndoSnapshot(existingCampId, ct(existingCampId, 'undo.railDeleted'));
  const ok = deleteSacredRail(railId);
  if (ok && existingCampId !== null) {
    io.to(`campaign:${existingCampId}`).emit('state:invalidate', { campaignId: existingCampId });
  }
  res.json({ ok });
});

app.post('/api/campaigns/:id/threads', (req, res) => {
  const campaignId = Number(req.params.id);
  const title = String(req.body?.title ?? '').trim();
  const description = String(req.body?.description ?? '').trim();
  if (!title) {
    res.status(400).json({ error: ht(req, 'err.titleMissing') });
    return;
  }
  pushUndoSnapshot(campaignId, ct(campaignId, 'undo.newThread', { title }));
  const thread = addPlotThread(campaignId, {
    title,
    description: description || title,
    urgency: Number(req.body?.urgency ?? 3),
    linkedEntities: Array.isArray(req.body?.linkedEntities) ? req.body.linkedEntities : [],
  });
  io.to(`campaign:${campaignId}`).emit('state:invalidate', { campaignId });
  res.json({ thread });
});

app.patch('/api/threads/:id', (req, res) => {
  const threadId = Number(req.params.id);
  const status = req.body?.status;
  if (!['active', 'dormant', 'resolved'].includes(status)) {
    res.status(400).json({ error: ht(req, 'err.invalidStatus') });
    return;
  }
  const existingCampId = getRowCampaignId('plot_threads', threadId);
  if (existingCampId !== null) pushUndoSnapshot(existingCampId, ct(existingCampId, 'undo.threadStatus'));
  const thread = updatePlotThreadStatus(threadId, status);
  if (!thread) {
    res.status(404).json({ error: ht(req, 'err.threadNotFound') });
    return;
  }
  io.to(`campaign:${thread.campaignId}`).emit('state:invalidate', { campaignId: thread.campaignId });
  res.json({ thread });
});

app.delete('/api/threads/:id', (req, res) => {
  const threadId = Number(req.params.id);
  const existingCampId = getRowCampaignId('plot_threads', threadId);
  if (existingCampId !== null) pushUndoSnapshot(existingCampId, ct(existingCampId, 'undo.threadDeleted'));
  const result = deletePlotThread(threadId);
  if (!result.ok || result.campaignId === null) {
    res.status(404).json({ error: ht(req, 'err.threadNotFound') });
    return;
  }
  io.to(`campaign:${result.campaignId}`).emit('state:invalidate', { campaignId: result.campaignId });
  res.json({ ok: true });
});

// --- Proposals ---
app.post('/api/proposals/:id/resolve', asyncRoute(async (req, res) => {
  const proposalId = Number(req.params.id);
  const action = req.body?.action === 'accept' ? 'accept' : 'reject';
  let embedding: number[] | null = null;
  if (action === 'accept' && typeof req.body?.summary === 'string') {
    embedding = await embedText(req.body.summary);
  }
  const result = resolveProposal(proposalId, action, embedding);
  if (!result) {
    res.status(404).json({ error: ht(req, 'err.proposalNotFound') });
    return;
  }
  broadcastSnapshotRefresh(result.proposal.campaignId);
  res.json(result);
}));

// --- AI Director ---
app.post('/api/campaigns/:id/director/whispers', asyncRoute(async (req, res) => {
  const campaignId = Number(req.params.id);
  try {
    const cards = await generateWhisperCards(campaignId);
    res.json({ cards });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : ht(req, 'err.whisperCards') });
  }
}));

app.post('/api/campaigns/:id/director/blind-drop', asyncRoute(async (req, res) => {
  const campaignId = Number(req.params.id);
  try {
    const result = await triggerBlindDrop(campaignId, io);
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : ht(req, 'err.blindDrop') });
  }
}));

// --- Combat Initiative Tracker ---
app.post('/api/campaigns/:id/combat/start', (req, res) => {
  const campaignId = Number(req.params.id);
  const locationId = req.body?.locationId ? Number(req.body.locationId) : null;
  pushUndoSnapshot(campaignId, ct(campaignId, 'undo.combatStart'));
  const entries = startCombat(campaignId, locationId);
  const camp = getCampaign(campaignId);
  if (camp && camp.audioMode === 'auto') {
    const updated = updateCampaignAudio(campaignId, { music: 'combat' });
    io.to(`campaign:${campaignId}`).emit('audio:update', {
      mode: updated?.audioMode ?? 'auto',
      music: 'combat',
      ambience: updated?.currentAmbience ?? camp.currentAmbience,
      sfx: 'sword_clash' as AudioSfx,
      reason: ct(campaignId, 'audio.combatStart'),
    });
  }
  io.to(`campaign:${campaignId}`).emit('state:invalidate', { campaignId });
  res.json({ entries });
});

app.post('/api/campaigns/:id/combat/next-turn', (req, res) => {
  const campaignId = Number(req.params.id);
  const camp = advanceCombatTurn(campaignId);
  if (!camp) {
    res.status(404).json({ error: ht(req, 'err.campaignNotFound') });
    return;
  }
  io.to(`campaign:${campaignId}`).emit('state:invalidate', { campaignId });
  res.json({ campaign: camp });
});

app.post('/api/campaigns/:id/combat/end', (req, res) => {
  const campaignId = Number(req.params.id);
  pushUndoSnapshot(campaignId, ct(campaignId, 'undo.combatEnd'));
  const camp = endCombat(campaignId);
  if (!camp) {
    res.status(404).json({ error: ht(req, 'err.campaignNotFound') });
    return;
  }
  io.to(`campaign:${campaignId}`).emit('state:invalidate', { campaignId });
  res.json({ campaign: camp });
});

app.patch('/api/combat/:id', (req, res) => {
  const entryId = Number(req.params.id);
  const existingCampId = getRowCampaignId('combat_entries', entryId);
  if (existingCampId !== null) pushUndoSnapshot(existingCampId, ct(existingCampId, 'undo.combatantEdit'));
  const entry = updateCombatEntry(entryId, req.body ?? {});
  if (!entry) {
    res.status(404).json({ error: ht(req, 'err.combatantNotFound') });
    return;
  }
  io.to(`campaign:${entry.campaignId}`).emit('state:invalidate', { campaignId: entry.campaignId });
  res.json({ entry });
});

app.post('/api/campaigns/:id/combat/add', (req, res) => {
  const campaignId = Number(req.params.id);
  const name = String(req.body?.name ?? '').trim();
  if (!name) {
    res.status(400).json({ error: ht(req, 'err.nameMissing') });
    return;
  }
  pushUndoSnapshot(campaignId, ct(campaignId, 'undo.reinforcement', { name }));
  const entry = addCombatReinforcement(campaignId, {
    name,
    hp: req.body?.hp ? Number(req.body.hp) : undefined,
    ac: req.body?.ac ? Number(req.body.ac) : undefined,
    initiative: req.body?.initiative !== undefined ? Number(req.body.initiative) : undefined,
    hiddenFromPlayers: Boolean(req.body?.hiddenFromPlayers),
  });
  io.to(`campaign:${campaignId}`).emit('state:invalidate', { campaignId });
  res.json({ entry });
});

// --- Session Recaps ---
app.post('/api/campaigns/:id/sessions/recap', asyncRoute(async (req, res) => {
  const campaignId = Number(req.params.id);
  try {
    const recap = await generateSessionRecap(campaignId);
    io.to(`campaign:${campaignId}`).emit('state:invalidate', { campaignId });
    res.json({ recap });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : ht(req, 'err.recap') });
  }
}));

app.post('/api/campaigns/:id/sessions/advance', (req, res) => {
  const campaignId = Number(req.params.id);
  const camp = advanceSessionNumber(campaignId);
  if (!camp) {
    res.status(404).json({ error: ht(req, 'err.campaignNotFound') });
    return;
  }
  io.to(`campaign:${campaignId}`).emit('state:invalidate', { campaignId });
  res.json({ campaign: camp });
});

// --- Local TTS ---
app.post('/api/tts/speak', asyncRoute(async (req, res) => {
  const campaignId = Number(req.body?.campaignId ?? 1);
  const text = String(req.body?.text ?? '').trim();
  const language = getCampaignLanguage(campaignId);
  const speakerName = String(req.body?.speakerName ?? tr(language, 'tts.narrator'));
  const voiceId = String(req.body?.voiceId ?? 'narrator');
  const broadcast = Boolean(req.body?.broadcast ?? true);

  if (!text) {
    res.status(400).json({ error: ht(req, 'err.textMissing') });
    return;
  }
  const ttsEvent = await synthesizeSpeech({ text, speakerName, voiceId, language });
  if (broadcast) {
    io.to(`campaign:${campaignId}`).emit('tts:play', ttsEvent);
  }
  res.json(ttsEvent);
}));

// --- DM Prep Studio: Sourcebooks, AI Extraction, Bestiary, Items, Relations, Beats & Batch Visuals ---
app.post('/api/campaigns/:id/prep/documents', docUpload.single('file'), asyncRoute(async (req, res) => {
  const campaignId = Number(req.params.id);
  const uploadedPath = req.file?.path;
  try {
    let title = String(req.body?.title ?? '').trim();
    const language = getCampaignLanguage(campaignId);
    let filename = tr(language, 'prep.notesFilename');
    let mimeType = 'text/plain';
    let rawText = '';
    let extractedImages: Awaited<ReturnType<typeof parseDocumentFile>>['extractedImages'] = [];

    if (req.file) {
      filename = req.file.originalname || tr(language, 'prep.manualFilename');
      mimeType = req.file.mimetype || 'application/octet-stream';
      if (!title) title = path.basename(filename, path.extname(filename));
      const fileBuffer = uploadedPath ? fs.readFileSync(uploadedPath) : req.file.buffer;
      const parsed = await parseDocumentFile(fileBuffer, filename, mimeType, config.generatedDir);
      rawText = parsed.text;
      extractedImages = parsed.extractedImages;
      if (!rawText && extractedImages.length > 0) {
        rawText = tr(language, 'prep.scannedPdf');
      }
    } else {
      rawText = String(req.body?.text ?? '').trim();
      if (!title) title = tr(language, 'prep.notesTitle');
    }

    if (!rawText) {
      res.status(400).json({
        error: ht(req, 'err.documentEmpty'),
      });
      return;
    }

    const parsedChunks = splitIntoChunks(rawText, title);
    const created = createSourceDocument(
      campaignId,
      { title, filename, mimeType, charCount: rawText.length, extractedImages },
      parsedChunks
    );

    // Calcola embeddings dei primi 25 chunk in background per il Sourcebook RAG
    void (async () => {
      for (const ch of created.chunks.slice(0, 25)) {
        const emb = await embedText(`${ch.chapterTitle}\n${ch.content.slice(0, 1200)}`);
        if (emb) updateSourceChunkEmbedding(ch.id, emb);
      }
    })();

    io.to(`campaign:${campaignId}:dm`).emit('state:invalidate', { campaignId });
    res.json(created);
  } catch (err) {
    console.error('[PrepUpload] Errore caricamento documento:', err);
    res.status(500).json({ error: err instanceof Error ? err.message : ht(req, 'err.documentIngest') });
  } finally {
    if (uploadedPath) {
      try {
        if (fs.existsSync(uploadedPath)) fs.unlinkSync(uploadedPath);
      } catch {
        // Ignora cleanup temp
      }
    }
  }
}));

app.get('/api/prep/documents/:docId/chunks', (req, res) => {
  const chunks = getSourceChunks(Number(req.params.docId));
  res.json({ chunks });
});

app.delete('/api/prep/documents/:docId', (req, res) => {
  const ok = deleteSourceDocument(Number(req.params.docId));
  res.json({ ok });
});

app.post('/api/campaigns/:id/prep/extract', asyncRoute(async (req, res) => {
  const campaignId = Number(req.params.id);
  const language = getCampaignLanguage(campaignId);
  let title = String(req.body?.title ?? tr(language, 'prep.extractTitle'));
  let text = String(req.body?.text ?? '');
  const targetLanguage =
    String(req.body?.targetLanguage ?? '').trim() || tr(language, 'prep.targetLanguage');

  if (req.body?.chunkId) {
    const chunk = getSourceChunkById(Number(req.body.chunkId));
    if (!chunk) {
      res.status(404).json({ error: ht(req, 'err.chapterNotFound') });
      return;
    }
    title = chunk.chapterTitle;
    text = chunk.translatedContent || chunk.content;
  }

  if (!text.trim()) {
    res.status(400).json({ error: ht(req, 'err.extractTextMissing') });
    return;
  }

  try {
    const { bundle, usedFallback, usedTier } = await extractPrepBundle(
      campaignId,
      title,
      text,
      targetLanguage
    );
    res.json({ bundle, usedFallback, usedTier });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : ht(req, 'err.extraction') });
  }
}));

app.post('/api/prep/chunks/:chunkId/translate', asyncRoute(async (req, res) => {
  const chunkId = Number(req.params.chunkId);
  const chunk = getSourceChunkById(chunkId);
  if (!chunk) {
    res.status(404).json({ error: ht(req, 'err.chapterNotFound') });
    return;
  }
  const language = getCampaignLanguage(chunk.campaignId);
  const targetLanguage =
    String(req.body?.targetLanguage ?? '').trim() || tr(language, 'prep.targetLanguage');

  try {
    const result = await translateSourceChunk(chunk.chapterTitle, chunk.content, targetLanguage, language);
    let updated = chunk;
    if (!result.usedFallback) {
      updated = updateSourceChunkTranslation(chunkId, result.translatedText, targetLanguage) ?? chunk;
      void (async () => {
        const emb = await embedText(`${result.translatedTitle}\n${result.translatedText.slice(0, 1200)}`);
        if (emb) updateSourceChunkEmbedding(chunkId, emb);
      })();
      io.to(`campaign:${chunk.campaignId}:dm`).emit('state:invalidate', { campaignId: chunk.campaignId });
    }
    res.json({ chunk: updated, ...result });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : ht(req, 'err.translation') });
  }
}));

app.post('/api/locations/:id/assign-image', (req, res) => {
  const locId = Number(req.params.id);
  const imageUrl = String(req.body?.imageUrl ?? '').trim();
  const target = req.body?.target === 'scene' ? 'scene' : 'map';
  if (!imageUrl.startsWith('/generated/') && !imageUrl.startsWith('/uploads/')) {
    res.status(400).json({ error: ht(req, 'err.invalidImageUrl') });
    return;
  }

  const existing = updateLocationMap(locId, {});
  if (!existing) {
    res.status(404).json({ error: ht(req, 'err.locationNotFound') });
    return;
  }

  pushUndoSnapshot(existing.campaignId, ct(existing.campaignId, 'undo.assignLocationImage'));
  let updated = existing;
  if (target === 'scene') {
    setLocationImage(locId, imageUrl);
    updated = updateLocationMap(locId, {}) ?? existing;
    io.to(`campaign:${existing.campaignId}`).emit('stage:image_updated', {
      locationId: locId,
      imageUrl,
      title: existing.name,
    });
  } else {
    updated = updateLocationMap(locId, { mapImageUrl: imageUrl }) ?? existing;
  }

  io.to(`campaign:${existing.campaignId}`).emit('state:invalidate', { campaignId: existing.campaignId });
  res.json({ location: updated });
});

app.post('/api/campaigns/:id/prep/commit', (req, res) => {
  const campaignId = Number(req.params.id);
  const bundle = req.body?.bundle;
  if (!bundle) {
    res.status(400).json({ error: ht(req, 'err.bundleMissing') });
    return;
  }
  const sourceDocId = req.body?.sourceDocId ? Number(req.body.sourceDocId) : null;
  pushUndoSnapshot(campaignId, ct(campaignId, 'undo.prepImport'));
  const result = commitPrepBundle(campaignId, bundle, sourceDocId);
  io.to(`campaign:${campaignId}`).emit('state:invalidate', { campaignId });
  res.json(result);
});

const autoProgressByCampaign = new Map<number, PrepAutoProgress>();

function emitAutoProgress(campaignId: number, state: PrepAutoProgress): void {
  const snapshotCopy: PrepAutoProgress = {
    ...state,
    totals: { ...state.totals },
  };
  autoProgressByCampaign.set(campaignId, snapshotCopy);
  io.to(`campaign:${campaignId}:dm`).emit('prep:auto_progress', snapshotCopy);
}

app.get('/api/campaigns/:id/prep/auto-status', (req, res) => {
  const campaignId = Number(req.params.id);
  res.json({ progress: autoProgressByCampaign.get(campaignId) ?? null });
});

app.post('/api/campaigns/:id/prep/auto-setup', (req, res) => {
  const campaignId = Number(req.params.id);
  const activeAuto = autoProgressByCampaign.get(campaignId);
  if (activeAuto && !activeAuto.finished) {
    res.status(409).json({
      error: ht(req, 'err.autoPrepRunning'),
      progress: activeAuto,
    });
    return;
  }

  const documentId = Number(req.body?.documentId);
  const language = getCampaignLanguage(campaignId);
  const targetLanguage =
    String(req.body?.targetLanguage ?? '').trim() || tr(language, 'prep.targetLanguage');
  const autoGenerateVisuals = req.body?.autoGenerateVisuals !== false;
  const analyzeAll = req.body?.analyzeAll === true || req.body?.maxChapters === 'all';

  const doc = getSourceDocumentById(documentId);
  if (!doc || doc.campaignId !== campaignId) {
    res.status(404).json({ error: ht(req, 'err.sourceDocNotFound') });
    return;
  }
  const allChunks = getSourceChunks(documentId);
  if (allChunks.length === 0) {
    res.status(400).json({ error: ht(req, 'err.documentNoSections') });
    return;
  }

  const useful = allChunks.filter((c) => c.content.trim().length >= 80);
  const pool = useful.length > 0 ? useful : allChunks;
  const limit = analyzeAll
    ? pool.length
    : Math.max(1, Math.min(pool.length, Number(req.body?.maxChapters ?? 5) || 5));
  const selected =
    pool.length <= limit
      ? pool
      : Array.from({ length: limit }, (_, idx) => {
          const pick = Math.floor((idx * pool.length) / limit);
          return pool[pick];
        });

  const state: PrepAutoProgress = {
    documentId,
    documentTitle: doc.title,
    step: 'extracting',
    percent: 5,
    currentLabel: tr(language, selected.length === 1 ? 'prep.autoStartOne' : 'prep.autoStartMany', {
      count: selected.length,
      total: allChunks.length,
    }),
    chaptersProcessed: 0,
    chaptersTotal: selected.length,
    totalDocumentChunks: allChunks.length,
    fallbackChapters: 0,
    totals: {
      locations: 0,
      npcs: 0,
      relations: 0,
      monsters: 0,
      items: 0,
      plotThreads: 0,
      sessionBeats: 0,
      pdfMapsAssigned: 0,
      visualsGenerated: 0,
    },
    finished: false,
  };

  emitAutoProgress(campaignId, state);
  res.status(202).json({ started: true, progress: state });

  void (async () => {
    const allCreatedLocIds: number[] = [];
    let fallbackVisuals = 0;
    try {
      for (let i = 0; i < selected.length; i++) {
        const ch = selected[i];
        state.step = 'extracting';
        state.percent = Math.round(10 + (i / selected.length) * 55);
        state.currentLabel = tr(language, 'prep.autoAnalyzing', {
          chapter: ch.chapterTitle,
          index: i + 1,
          count: selected.length,
        });
        emitAutoProgress(campaignId, state);

        const extracted = await extractPrepBundle(
          campaignId,
          ch.chapterTitle,
          ch.translatedContent || ch.content,
          targetLanguage
        );
        if (extracted.usedFallback) {
          state.fallbackChapters += 1;
          state.currentLabel = tr(language, 'prep.autoChapterFallback', {
            chapter: ch.chapterTitle,
            index: i + 1,
            count: selected.length,
          });
        }

        const committed = commitPrepBundle(campaignId, extracted.bundle, documentId);
        state.totals.locations += committed.createdCounts.locations ?? 0;
        state.totals.npcs += committed.createdCounts.npcs ?? 0;
        state.totals.relations += committed.createdCounts.relations ?? 0;
        state.totals.monsters += committed.createdCounts.monsters ?? 0;
        state.totals.items += committed.createdCounts.items ?? 0;
        state.totals.plotThreads += committed.createdCounts.plotThreads ?? 0;
        state.totals.sessionBeats += committed.createdCounts.sessionBeats ?? 0;
        allCreatedLocIds.push(...committed.createdLocationIds);

        state.chaptersProcessed = i + 1;
        state.percent = Math.round(10 + ((i + 1) / selected.length) * 55);
        emitAutoProgress(campaignId, state);
        io.to(`campaign:${campaignId}`).emit('state:invalidate', { campaignId });
      }

      if (autoGenerateVisuals) {
        const snapVis = getCampaignSnapshot(campaignId, 'dm');
        if (snapVis) {
          const treatSvg = config.visualAdapter !== 'mock';
          const needsVis = (u?: string | null) =>
            isAssetMissingOrPlaceholder(u, { treatSvgAsMissing: treatSvg });
          const createdSet = new Set(allCreatedLocIds);
          const orderedLocs = [
            ...snapVis.locations.filter((l) => createdSet.has(l.id)),
            ...snapVis.locations.filter((l) => !createdSet.has(l.id)),
          ];

          const jobs: Array<{ label: string; run: () => Promise<void> }> = [];
          const trackVisualResult = (url: string) => {
            if (treatSvg && url.toLowerCase().endsWith('.svg')) {
              fallbackVisuals += 1;
            }
          };

          for (const loc of orderedLocs) {
            if (needsVis(loc.mapImageUrl)) {
              jobs.push({
                label: tr(language, 'prep.autoMapJob', { name: loc.name }),
                run: async () => {
                  const url = await gpuArbiter.runFluxJob(
                    () =>
                      generateSceneImage({
                        campaignTitle: snapVis.campaign.title,
                        stylePrompt: snapVis.campaign.stylePrompt,
                        loraName: '',
                        prompt: loc.description?.trim() || loc.name,
                        locationName: loc.name,
                        mood: loc.mood,
                        kind: 'map',
                      }),
                    { priority: 'low' }
                  );
                  trackVisualResult(url);
                  updateLocationMap(loc.id, { mapImageUrl: url });
                },
              });
            }
            if (needsVis(loc.imageUrl)) {
              jobs.push({
                label: tr(language, 'prep.autoSceneJob', { name: loc.name }),
                run: async () => {
                  const url = await gpuArbiter.runFluxJob(
                    () =>
                      generateSceneImage({
                        campaignTitle: snapVis.campaign.title,
                        stylePrompt: snapVis.campaign.stylePrompt,
                        loraName: snapVis.campaign.loraName,
                        prompt: loc.description?.trim() || loc.name,
                        locationName: loc.name,
                        mood: loc.mood,
                        kind: 'scene',
                      }),
                    { priority: 'low' }
                  );
                  trackVisualResult(url);
                  setLocationImage(loc.id, url);
                },
              });
            }
          }

          for (const pc of snapVis.characters.filter((c) => needsVis(c.referenceImagePath))) {
            jobs.push({
              label: tr(language, 'prep.autoPcPortraitJob', { name: pc.name }),
              run: async () => {
                const built = await buildEntityVisualGenRequest({
                  campaignId,
                  camp: snapVis.campaign,
                  snap: snapVis,
                  entityType: 'pc',
                  entityId: pc.id,
                  variant: 'portrait',
                });
                if (!built) return;
                const url = await gpuArbiter.runFluxJob(
                  () => generateSceneImage(built.req),
                  { priority: 'low' }
                );
                trackVisualResult(url);
                setCharacterPortrait(pc.id, url);
              },
            });
          }

          for (const npc of snapVis.npcs.filter((n) => needsVis(n.referenceImagePath))) {
            jobs.push({
              label: tr(language, 'prep.autoNpcPortraitJob', { name: npc.name }),
              run: async () => {
                const built = await buildEntityVisualGenRequest({
                  campaignId,
                  camp: snapVis.campaign,
                  snap: snapVis,
                  entityType: 'npc',
                  entityId: npc.id,
                  variant: 'portrait',
                });
                if (!built) return;
                const url = await gpuArbiter.runFluxJob(
                  () => generateSceneImage(built.req),
                  { priority: 'low' }
                );
                trackVisualResult(url);
                setNpcPortrait(npc.id, url);
              },
            });
          }

          for (const m of snapVis.campaignMonsters.filter((mon) => needsVis(mon.imageUrl))) {
            jobs.push({
              label: tr(language, 'prep.autoMonsterPortraitJob', { name: m.name }),
              run: async () => {
                const built = await buildEntityVisualGenRequest({
                  campaignId,
                  camp: snapVis.campaign,
                  snap: snapVis,
                  entityType: 'monster',
                  entityId: m.id,
                  variant: 'portrait',
                });
                if (!built) return;
                const url = await gpuArbiter.runFluxJob(
                  () => generateSceneImage(built.req),
                  { priority: 'low' }
                );
                trackVisualResult(url);
                setCampaignMonsterImage(m.id, url, 'portrait');
              },
            });
          }

          for (const it of snapVis.campaignItems.filter((item) => needsVis(item.imageUrl))) {
            jobs.push({
              label: tr(language, 'prep.autoItemJob', { name: it.name }),
              run: async () => {
                const url = await gpuArbiter.runFluxJob(
                  () =>
                    generateSceneImage({
                      campaignTitle: snapVis.campaign.title,
                      stylePrompt: snapVis.campaign.stylePrompt,
                      loraName: snapVis.campaign.loraName,
                      prompt: `detailed RPG artifact illustration, ${it.itemType}, ${it.name}, ${it.description}`,
                      locationName: it.name,
                      mood: snapVis.campaign.currentMusic,
                      kind: 'item',
                    }),
                  { priority: 'low' }
                );
                trackVisualResult(url);
                setCampaignItemImage(it.id, url);
              },
            });
          }

          for (let j = 0; j < jobs.length; j++) {
            state.step = 'visuals';
            state.percent = Math.round(70 + (j / Math.max(1, jobs.length)) * 25);
            state.currentLabel = jobs[j].label;
            emitAutoProgress(campaignId, state);
            await jobs[j].run();
            state.totals.visualsGenerated += 1;
            io.to(`campaign:${campaignId}`).emit('state:invalidate', { campaignId });
          }
        }
      }

      state.step = 'done';
      state.percent = 100;
      state.finished = true;
      const visWarning =
        fallbackVisuals > 0 ? tr(language, 'prep.autoVisualWarning', { count: fallbackVisuals }) : '';
      if (state.fallbackChapters === state.chaptersTotal) {
        state.currentLabel = tr(language, 'prep.autoAllFallback');
      } else if (state.fallbackChapters > 0) {
        state.currentLabel = tr(language, 'prep.autoDoneWithWarnings', {
          fallback: state.fallbackChapters,
          count: state.chaptersTotal,
          warning: visWarning,
        });
      } else if (state.chaptersTotal < state.totalDocumentChunks) {
        state.currentLabel = tr(language, 'prep.autoDonePartial', {
          count: state.chaptersTotal,
          total: state.totalDocumentChunks,
          warning: visWarning,
        });
      } else {
        state.currentLabel = tr(language, 'prep.autoDoneAll', { count: state.chaptersTotal, warning: visWarning });
      }
      emitAutoProgress(campaignId, state);
      io.to(`campaign:${campaignId}`).emit('state:invalidate', { campaignId });
    } catch (err) {
      console.error('[PrepAutoSetup] Errore pipeline:', err);
      state.step = 'error';
      state.finished = true;
      state.currentLabel = tr(language, 'prep.autoErrorLabel');
      state.error = err instanceof Error ? err.message : tr(language, 'prep.autoError');
      emitAutoProgress(campaignId, state);
    }
  })();
});

app.post('/api/campaigns/:id/prep/monsters', (req, res) => {
  const campaignId = Number(req.params.id);
  const name = String(req.body?.name ?? '').trim();
  if (!name) {
    res.status(400).json({ error: ht(req, 'err.nameMissing') });
    return;
  }
  pushUndoSnapshot(campaignId, ct(campaignId, 'undo.newMonster', { name }));
  const monster = createCampaignMonster(campaignId, req.body);
  io.to(`campaign:${campaignId}:dm`).emit('state:invalidate', { campaignId });
  res.json({ monster });
});

app.delete('/api/prep/monsters/:id', (req, res) => {
  const monsterId = Number(req.params.id);
  const existingCampId = getRowCampaignId('campaign_monsters', monsterId);
  if (existingCampId !== null) pushUndoSnapshot(existingCampId, ct(existingCampId, 'undo.monsterDeleted'));
  const ok = deleteCampaignMonster(monsterId);
  if (ok && existingCampId !== null) {
    io.to(`campaign:${existingCampId}:dm`).emit('state:invalidate', { campaignId: existingCampId });
  }
  res.json({ ok });
});

app.post('/api/campaigns/:id/prep/monsters/:monsterId/spawn', (req, res) => {
  const campaignId = Number(req.params.id);
  const m = getCampaignMonster(Number(req.params.monsterId));
  const camp = getCampaign(campaignId);
  if (!m || !camp) {
    res.status(404).json({ error: ht(req, 'err.monsterOrCampaignNotFound') });
    return;
  }
  pushUndoSnapshot(campaignId, ct(campaignId, 'undo.monsterToken', { name: m.name }));
  const locationId = Number(req.body?.locationId ?? camp.activeLocationId ?? 1);
  const token = createMapToken({
    campaignId,
    locationId,
    entityType: 'monster',
    label: m.name,
    x: 11,
    y: 6,
    sizeCells: m.sizeCells,
    color: m.color,
    hp: m.hp,
    maxHp: m.hp,
    ac: m.ac,
    imageUrl: m.imageUrl,
    hiddenFromPlayers: Boolean(req.body?.hiddenFromPlayers ?? true),
  });
  if (camp.combatActive) {
    addCombatEntryFromToken(token);
  }
  io.to(`campaign:${campaignId}`).emit('state:invalidate', { campaignId });
  res.json({ token });
});

app.post('/api/campaigns/:id/prep/items', (req, res) => {
  const campaignId = Number(req.params.id);
  const name = String(req.body?.name ?? '').trim();
  if (!name) {
    res.status(400).json({ error: ht(req, 'err.nameMissing') });
    return;
  }
  pushUndoSnapshot(campaignId, ct(campaignId, 'undo.newItem', { name }));
  const item = createCampaignItem(campaignId, req.body);
  io.to(`campaign:${campaignId}`).emit('state:invalidate', { campaignId });
  res.json({ item });
});

app.delete('/api/prep/items/:id', (req, res) => {
  const itemId = Number(req.params.id);
  const existingCampId = getRowCampaignId('campaign_items', itemId);
  if (existingCampId !== null) pushUndoSnapshot(existingCampId, ct(existingCampId, 'undo.itemDeleted'));
  const ok = deleteCampaignItem(itemId);
  if (ok && existingCampId !== null) {
    io.to(`campaign:${existingCampId}`).emit('state:invalidate', { campaignId: existingCampId });
  }
  res.json({ ok });
});

app.post('/api/prep/items/:id/assign', (req, res) => {
  const itemId = Number(req.params.id);
  const characterId = Number(req.body?.characterId);
  const existingCampId = getRowCampaignId('campaign_items', itemId);
  if (existingCampId !== null) pushUndoSnapshot(existingCampId, ct(existingCampId, 'undo.itemAssigned'));
  const item = assignCampaignItem(itemId, characterId);
  if (!item) {
    res.status(404).json({ error: ht(req, 'err.itemOrPcNotFound') });
    return;
  }
  const snap = getCampaignSnapshot(item.campaignId, 'dm');
  const pc = snap?.characters.find((c) => c.id === characterId);
  const msg = addMessage({
    campaignId: item.campaignId,
    senderName: ct(item.campaignId, 'sys.senderName'),
    senderRole: 'dm',
    source: 'system',
    content: ct(item.campaignId, 'item.obtained', {
      name: pc?.name ?? ct(item.campaignId, 'item.somePc'),
      item: item.name,
      rarity: item.rarity,
    }),
  });
  io.to(`campaign:${item.campaignId}`).emit('chat:message', msg);
  io.to(`campaign:${item.campaignId}`).emit('state:invalidate', { campaignId: item.campaignId });
  res.json({ item });
});

app.post('/api/prep/items/:id/reveal', (req, res) => {
  const itemId = Number(req.params.id);
  const existingCampId = getRowCampaignId('campaign_items', itemId);
  if (existingCampId !== null) pushUndoSnapshot(existingCampId, ct(existingCampId, 'undo.itemRevealed'));
  const item = revealCampaignItem(itemId);
  if (!item) {
    res.status(404).json({ error: ht(req, 'err.itemNotFound') });
    return;
  }
  const msg = addMessage({
    campaignId: item.campaignId,
    senderName: ct(item.campaignId, 'sys.senderName'),
    senderRole: 'dm',
    source: 'system',
    content: ct(item.campaignId, 'item.revealed', { item: item.name, description: item.description }),
  });
  io.to(`campaign:${item.campaignId}`).emit('chat:message', msg);
  io.to(`campaign:${item.campaignId}`).emit('state:invalidate', { campaignId: item.campaignId });
  res.json({ item });
});

app.post('/api/campaigns/:id/prep/relations', (req, res) => {
  const campaignId = Number(req.params.id);
  const sourceName = String(req.body?.sourceName ?? '').trim();
  const targetName = String(req.body?.targetName ?? '').trim();
  if (!sourceName || !targetName) {
    res.status(400).json({ error: ht(req, 'err.relationNamesMissing') });
    return;
  }
  pushUndoSnapshot(campaignId, ct(campaignId, 'undo.newRelation', { source: sourceName, target: targetName }));
  const relation = createEntityRelation(campaignId, req.body);
  io.to(`campaign:${campaignId}`).emit('state:invalidate', { campaignId });
  res.json({ relation });
});

app.patch('/api/prep/relations/:id', (req, res) => {
  const id = Number(req.params.id);
  const campaignId = getEntityRelationCampaignId(id);
  if (campaignId === null) {
    res.status(404).json({ error: ht(req, 'err.relationNotFound') });
    return;
  }
  pushUndoSnapshot(campaignId, ct(campaignId, 'undo.relationEdit'));
  const relation = updateEntityRelation(id, req.body ?? {});
  if (!relation) {
    res.status(404).json({ error: ht(req, 'err.relationNotFound') });
    return;
  }
  io.to(`campaign:${campaignId}`).emit('state:invalidate', { campaignId });
  res.json({ relation });
});

app.delete('/api/prep/relations/:id', (req, res) => {
  const id = Number(req.params.id);
  const campaignId = getEntityRelationCampaignId(id);
  if (campaignId !== null) pushUndoSnapshot(campaignId, ct(campaignId, 'undo.relationDeleted'));
  const ok = deleteEntityRelation(id);
  if (ok && campaignId !== null) {
    io.to(`campaign:${campaignId}`).emit('state:invalidate', { campaignId });
  }
  res.json({ ok });
});

app.post('/api/campaigns/:id/prep/beats', (req, res) => {
  const campaignId = Number(req.params.id);
  const title = String(req.body?.title ?? '').trim();
  if (!title) {
    res.status(400).json({ error: ht(req, 'err.titleMissing') });
    return;
  }
  pushUndoSnapshot(campaignId, ct(campaignId, 'undo.newBeat', { title }));
  const beat = createSessionBeat(campaignId, req.body);
  io.to(`campaign:${campaignId}:dm`).emit('state:invalidate', { campaignId });
  res.json({ beat });
});

app.patch('/api/prep/beats/:id', (req, res) => {
  const status = req.body?.status;
  if (!['planned', 'active', 'done'].includes(status)) {
    res.status(400).json({ error: ht(req, 'err.invalidStatus') });
    return;
  }
  const beatId = Number(req.params.id);
  const existingCampId = getRowCampaignId('session_beats', beatId);
  if (existingCampId !== null) pushUndoSnapshot(existingCampId, ct(existingCampId, 'undo.beatStatus'));
  const beat = updateSessionBeatStatus(beatId, status);
  if (!beat) {
    res.status(404).json({ error: ht(req, 'err.beatNotFound') });
    return;
  }
  io.to(`campaign:${beat.campaignId}:dm`).emit('state:invalidate', { campaignId: beat.campaignId });
  res.json({ beat });
});

app.delete('/api/prep/beats/:id', (req, res) => {
  const beatId = Number(req.params.id);
  const existingCampId = getRowCampaignId('session_beats', beatId);
  if (existingCampId !== null) pushUndoSnapshot(existingCampId, ct(existingCampId, 'undo.beatDeleted'));
  const ok = deleteSessionBeat(beatId);
  if (ok && existingCampId !== null) {
    io.to(`campaign:${existingCampId}:dm`).emit('state:invalidate', { campaignId: existingCampId });
  }
  res.json({ ok });
});

app.post('/api/campaigns/:id/prep/beats/:id/activate', (req, res) => {
  const campaignId = Number(req.params.id);
  pushUndoSnapshot(campaignId, ct(campaignId, 'undo.beatActivated'));
  const beat = activateSessionBeat(campaignId, Number(req.params.id));
  if (!beat) {
    res.status(404).json({ error: ht(req, 'err.beatNotFound') });
    return;
  }
  io.to(`campaign:${campaignId}`).emit('state:invalidate', { campaignId });
  res.json({ beat });
});

app.post('/api/campaigns/:id/prep/batch-visuals', asyncRoute(async (req, res) => {
  const campaignId = Number(req.params.id);
  const snap = getCampaignSnapshot(campaignId, 'dm');
  if (!snap) {
    res.status(404).json({ error: ht(req, 'err.campaignNotFound') });
    return;
  }

  const language = snap.campaign.language;
  const includeScenes = req.body?.includeScenes !== false;
  const includeMaps = req.body?.includeMaps !== false;
  const includePortraits = req.body?.includePortraits !== false;
  const includeMonsters = req.body?.includeMonsters !== false;
  const includeItems = req.body?.includeItems !== false;
  const includeStandees = req.body?.includeStandees === true;
  const regeneratePlaceholders = req.body?.regeneratePlaceholders !== false;

  const needsGen = (url?: string | null) =>
    isAssetMissingOrPlaceholder(url, { treatSvgAsMissing: regeneratePlaceholders });

  let fallbackCount = 0;
  const trackUrl = (url: string) => {
    if (config.visualAdapter !== 'mock' && url.toLowerCase().endsWith('.svg')) {
      fallbackCount += 1;
    }
  };

  const jobs: Array<{ label: string; run: () => Promise<void> }> = [];

  if (includeScenes) {
    for (const loc of snap.locations.filter((l) => needsGen(l.imageUrl))) {
      jobs.push({
        label: tr(language, 'prep.batchScene', { name: loc.name }),
        run: async () => {
          const url = await gpuArbiter.runFluxJob(
            () =>
              generateSceneImage({
                campaignTitle: snap.campaign.title,
                stylePrompt: snap.campaign.stylePrompt,
                loraName: snap.campaign.loraName,
                prompt: loc.description?.trim() || loc.name,
                locationName: loc.name,
                mood: loc.mood,
                kind: 'scene',
              }),
            { priority: 'low' }
          );
          trackUrl(url);
          setLocationImage(loc.id, url);
        },
      });
    }
  }

  if (includeMaps) {
    for (const loc of snap.locations.filter((l) => needsGen(l.mapImageUrl))) {
      jobs.push({
        label: tr(language, 'prep.batchMap', { name: loc.name }),
        run: async () => {
          const url = await gpuArbiter.runFluxJob(
            () =>
              generateSceneImage({
                campaignTitle: snap.campaign.title,
                stylePrompt: snap.campaign.stylePrompt,
                loraName: '',
                prompt: loc.description?.trim() || loc.name,
                locationName: loc.name,
                mood: loc.mood,
                kind: 'map',
              }),
            { priority: 'low' }
          );
          trackUrl(url);
          updateLocationMap(loc.id, { mapImageUrl: url });
        },
      });
    }
  }

  if (includePortraits) {
    for (const pc of snap.characters.filter((c) => needsGen(c.referenceImagePath))) {
      jobs.push({
        label: tr(language, 'prep.batchPcPortrait', { name: pc.name }),
        run: async () => {
          const freshSnap = getCampaignSnapshot(campaignId, 'dm') ?? snap;
          const built = await buildEntityVisualGenRequest({
            campaignId,
            camp: freshSnap.campaign,
            snap: freshSnap,
            entityType: 'pc',
            entityId: pc.id,
            variant: 'portrait',
          });
          if (!built) return;
          const url = await gpuArbiter.runFluxJob(
            () => generateSceneImage(built.req),
            { priority: 'low' }
          );
          trackUrl(url);
          setCharacterPortrait(pc.id, url);
        },
      });
    }
    for (const npc of snap.npcs.filter((n) => needsGen(n.referenceImagePath))) {
      jobs.push({
        label: tr(language, 'prep.batchNpcPortrait', { name: npc.name }),
        run: async () => {
          const freshSnap = getCampaignSnapshot(campaignId, 'dm') ?? snap;
          const built = await buildEntityVisualGenRequest({
            campaignId,
            camp: freshSnap.campaign,
            snap: freshSnap,
            entityType: 'npc',
            entityId: npc.id,
            variant: 'portrait',
          });
          if (!built) return;
          const url = await gpuArbiter.runFluxJob(
            () => generateSceneImage(built.req),
            { priority: 'low' }
          );
          trackUrl(url);
          setNpcPortrait(npc.id, url);
        },
      });
    }
  }

  if (includeMonsters) {
    for (const m of snap.campaignMonsters.filter((mon) => needsGen(mon.imageUrl))) {
      jobs.push({
        label: tr(language, 'prep.batchMonsterPortrait', { name: m.name }),
        run: async () => {
          const freshSnap = getCampaignSnapshot(campaignId, 'dm') ?? snap;
          const built = await buildEntityVisualGenRequest({
            campaignId,
            camp: freshSnap.campaign,
            snap: freshSnap,
            entityType: 'monster',
            entityId: m.id,
            variant: 'portrait',
          });
          if (!built) return;
          const url = await gpuArbiter.runFluxJob(
            () => generateSceneImage(built.req),
            { priority: 'low' }
          );
          trackUrl(url);
          setCampaignMonsterImage(m.id, url, 'portrait');
        },
      });
    }
  }

  if (includeItems) {
    for (const it of snap.campaignItems.filter((item) => needsGen(item.imageUrl))) {
      jobs.push({
        label: tr(language, 'prep.batchItem', { name: it.name }),
        run: async () => {
          const url = await gpuArbiter.runFluxJob(
            () =>
              generateSceneImage({
                campaignTitle: snap.campaign.title,
                stylePrompt: snap.campaign.stylePrompt,
                loraName: snap.campaign.loraName,
                prompt: `detailed RPG artifact illustration, ${it.itemType}, ${it.name}, ${it.description}`,
                locationName: it.name,
                mood: snap.campaign.currentMusic,
                kind: 'item',
              }),
            { priority: 'low' }
          );
          trackUrl(url);
          setCampaignItemImage(it.id, url);
        },
      });
    }
  }

  if (includeStandees) {
    for (const pc of snap.characters.filter((c) => needsGen(c.fullBodyImageUrl))) {
      jobs.push({
        label: tr(language, 'prep.batchPcFullBody', { name: pc.name }),
        run: async () => {
          const freshSnap = getCampaignSnapshot(campaignId, 'dm') ?? snap;
          const built = await buildEntityVisualGenRequest({
            campaignId,
            camp: freshSnap.campaign,
            snap: freshSnap,
            entityType: 'pc',
            entityId: pc.id,
            variant: 'standee',
          });
          if (!built) return;
          const url = await gpuArbiter.runFluxJob(
            () => generateSceneImage(built.req),
            { priority: 'low' }
          );
          trackUrl(url);
          setCharacterFullBody(pc.id, url);
        },
      });
    }
    for (const npc of snap.npcs.filter((n) => needsGen(n.fullBodyImageUrl))) {
      jobs.push({
        label: tr(language, 'prep.batchNpcFullBody', { name: npc.name }),
        run: async () => {
          const freshSnap = getCampaignSnapshot(campaignId, 'dm') ?? snap;
          const built = await buildEntityVisualGenRequest({
            campaignId,
            camp: freshSnap.campaign,
            snap: freshSnap,
            entityType: 'npc',
            entityId: npc.id,
            variant: 'standee',
          });
          if (!built) return;
          const url = await gpuArbiter.runFluxJob(
            () => generateSceneImage(built.req),
            { priority: 'low' }
          );
          trackUrl(url);
          setNpcFullBody(npc.id, url);
        },
      });
    }
    for (const m of snap.campaignMonsters.filter((mon) => needsGen(mon.fullBodyImageUrl))) {
      jobs.push({
        label: tr(language, 'prep.batchMonsterFullBody', { name: m.name }),
        run: async () => {
          const freshSnap = getCampaignSnapshot(campaignId, 'dm') ?? snap;
          const built = await buildEntityVisualGenRequest({
            campaignId,
            camp: freshSnap.campaign,
            snap: freshSnap,
            entityType: 'monster',
            entityId: m.id,
            variant: 'standee',
          });
          if (!built) return;
          const url = await gpuArbiter.runFluxJob(
            () => generateSceneImage(built.req),
            { priority: 'low' }
          );
          trackUrl(url);
          setCampaignMonsterImage(m.id, url, 'standee');
        },
      });
    }
  }

  let done = 0;
  for (const job of jobs) {
    io.to(`campaign:${campaignId}:dm`).emit('prep:batch_progress', {
      done,
      total: jobs.length,
      currentLabel: job.label,
      finished: false,
    });
    await job.run();
    done += 1;
    io.to(`campaign:${campaignId}`).emit('state:invalidate', { campaignId });
  }

  io.to(`campaign:${campaignId}:dm`).emit('prep:batch_progress', {
    done,
    total: jobs.length,
    currentLabel: tr(language, 'prep.batchDone'),
    finished: true,
  });

  res.json({ queued: jobs.length, generated: done, fallbackCount });
}));

// --- Speech-to-Text ---
app.post('/api/stt/transcribe', upload.single('audio'), asyncRoute(async (req, res) => {
  const campaignId = Number(req.body?.campaignId ?? 1);
  const language = getCampaignLanguage(campaignId);
  const speakerName = String(req.body?.speakerName ?? tr(language, 'pc.defaultPlayer'));
  const senderRole: Role = req.body?.role === 'dm' ? 'dm' : 'player';
  const characterId = req.body?.characterId ? Number(req.body.characterId) : null;
  const deviceId = String(req.body?.deviceId ?? `${senderRole}-${speakerName}`);
  const startedAt = Number(req.body?.startedAt ?? 0);
  const endedAt = Number(req.body?.endedAt ?? 0);
  const rmsDb = Number(req.body?.rmsDb ?? -60);
  const peakDb = Number(req.body?.peakDb ?? rmsDb);

  if (!req.file) {
    res.status(400).json({ error: ht(req, 'err.audioFileMissing') });
    return;
  }

  const camp = getCampaign(campaignId);
  if (camp?.sessionMode === 'in_person') {
    if (camp.inPersonMicMode === 'single_table' && senderRole !== 'dm') {
      res.json({
        ok: true,
        text: '',
        suppressedByArbiter: true,
        winnerSpeaker: tr(language, 'stt.tableDm'),
      });
      return;
    }

    if (camp.inPersonMicMode === 'multi_db') {
      const arb = await inPersonMicArbiter.arbitrate({
        campaignId,
        deviceId,
        speakerName,
        characterId,
        startedAt,
        endedAt,
        rmsDb,
        peakDb,
      });
      if (!arb.accepted) {
        res.json({
          ok: true,
          text: '',
          suppressedByArbiter: true,
          winnerDeviceId: arb.winnerDeviceId,
          winnerSpeaker: arb.winnerSpeaker,
        });
        return;
      }
    }
  }

  const stt = await transcribeAudioBuffer(
    req.file.buffer,
    req.file.originalname,
    req.file.mimetype,
    language,
    reqLang(req)
  );
  if (!stt.ok) {
    res.status(503).json({ ok: false, error: stt.error ?? ht(req, 'err.whisperUnavailable') });
    return;
  }

  if (!stt.text) {
    res.json({ ok: true, text: '' });
    return;
  }

  if (
    camp?.sessionMode === 'in_person' &&
    camp.inPersonMicMode === 'multi_db' &&
    inPersonMicArbiter.shouldSuppressDuplicateTranscript(
      campaignId,
      stt.text,
      deviceId,
      rmsDb,
      Date.now(),
      speakerName
    )
  ) {
    res.json({ ok: true, text: '', suppressedByArbiter: true });
    return;
  }

  const msg = addMessage({
    campaignId,
    senderName: speakerName,
    senderRole,
    characterId,
    source: 'voice',
    content: stt.text,
  });

  io.to(`campaign:${campaignId}`).emit('chat:message', msg);
  scheduleFastLoop(campaignId, io);
  res.json({ ok: true, text: stt.text, message: msg });
}));

app.use((err: unknown, req: express.Request, res: express.Response, next: express.NextFunction) => {
  if (res.headersSent) {
    console.error('[HTTP Error] (risposta già inviata)', err);
    next(err);
    return;
  }
  if (err instanceof multer.MulterError) {
    if (err.code === 'LIMIT_FILE_SIZE') {
      res.status(413).json({ error: ht(req, 'err.fileTooLarge') });
      return;
    }
    res.status(400).json({ error: ht(req, 'err.upload', { message: err.message }) });
    return;
  }
  const status = Number((err as { status?: unknown } | null)?.status);
  if (status >= 400 && status < 500) {
    res.status(status).json({ error: ht(req, 'err.badRequest') });
    return;
  }
  console.error('[HTTP Error]', err);
  res.status(500).json({ error: ht(req, 'err.internal') });
});

// --- Static SPA fallback in production ---
if (fs.existsSync(config.clientDistDir)) {
  app.use(express.static(config.clientDistDir));
  app.get('/{*splat}', (req, res, next) => {
    if (req.path.startsWith('/api') || req.path.startsWith('/socket.io') || req.path.startsWith('/generated')) {
      next();
      return;
    }
    res.sendFile(path.join(config.clientDistDir, 'index.html'));
  });
}

// --- Socket.IO Realtime ---
const presenceByCampaign = new Map<number, Map<string, { displayName: string; role: Role; characterId: number | null }>>();

io.on('connection', (socket) => {
  let joinedCampaignId: number | null = null;

  onSocket(
    socket,
    'room:join',
    roomJoinSchema,
    (payload) => {
      const campaignId = Number(payload.campaignId);
      const role: Role = payload.role === 'dm' ? 'dm' : payload.role === 'tv' ? 'tv' : 'player';
      joinedCampaignId = campaignId;

      socket.join(`campaign:${campaignId}`);
      if (role === 'dm') {
        socket.join(`campaign:${campaignId}:dm`);
        socket.leave(`campaign:${campaignId}:tv`);
      } else if (role === 'tv') {
        socket.join(`campaign:${campaignId}:tv`);
        socket.leave(`campaign:${campaignId}:dm`);
      } else {
        socket.leave(`campaign:${campaignId}:dm`);
        socket.leave(`campaign:${campaignId}:tv`);
      }
      if (payload.characterId) {
        socket.join(`campaign:${campaignId}:char:${payload.characterId}`);
      }

      if (!presenceByCampaign.has(campaignId)) {
        presenceByCampaign.set(campaignId, new Map());
      }
      presenceByCampaign.get(campaignId)!.set(socket.id, {
        displayName:
          payload.displayName ||
          ct(campaignId, role === 'dm' ? 'presence.dm' : role === 'tv' ? 'presence.tv' : 'presence.player'),
        role,
        characterId: payload.characterId ?? null,
      });

      io.to(`campaign:${campaignId}`).emit(
        'room:presence',
        Array.from(presenceByCampaign.get(campaignId)!.values())
      );
      socket.emit('gpu:status', { status: gpuArbiter.getStatus() });

      const activeOverlay = tvOverlayByCampaign.get(campaignId) ?? null;
      if (activeOverlay) {
        socket.emit('tv:overlay', { overlay: activeOverlay });
      }
    }
  );

  onSocket(
    socket,
    'chat:send',
    chatSendSchema,
    (payload) => {
      const campaignId = Number(payload.campaignId);
      const content = String(payload.content ?? '').trim();
      if (!content) return;

      const dice = parseDiceCommand(content, getCampaignLanguage(campaignId));
      if (dice) {
        const isSecretDm = dice.isSecret && payload.senderRole === 'dm';
        const msg = addMessage({
          campaignId,
          senderName: payload.senderName,
          senderRole: payload.senderRole,
          characterId: payload.characterId ?? null,
          source: 'dice',
          content: dice.formatted,
          metadata: { ...dice, secretDm: isSecretDm },
        });
        if (isSecretDm) {
          io.to(`campaign:${campaignId}:dm`).emit('chat:message', msg);
          return;
        }
        io.to(`campaign:${campaignId}`).emit('chat:message', msg);

        if (dice.isNat1) {
          const nextTension = updateTension(campaignId, 12, true);
          io.to(`campaign:${campaignId}`).emit('tension:updated', { tension: nextTension });
          io.to(`campaign:${campaignId}`).emit('audio:sfx', { sfx: 'dice_fumble' as AudioSfx });
        } else if (dice.isNat20) {
          const nextTension = updateTension(campaignId, -5, true);
          io.to(`campaign:${campaignId}`).emit('tension:updated', { tension: nextTension });
          io.to(`campaign:${campaignId}`).emit('audio:sfx', { sfx: 'dice_crit' as AudioSfx });
        }
        scheduleFastLoop(campaignId, io);
        return;
      }

      // Sussurro privato: /w <Nome|DM> <testo>
      const whisperMatch = content.match(/^\/(?:w|whisper)\s+(\S+)\s+([\s\S]+)$/i);
      if (whisperMatch) {
        const targetToken = whisperMatch[1].toLowerCase();
        const whisperBody = whisperMatch[2].trim();
        const snap = getCampaignSnapshot(campaignId, 'dm');
        const targetPc =
          targetToken === 'dm'
            ? null
            : snap?.characters.find((c) => c.name.toLowerCase().includes(targetToken)) ?? null;
        const targetName = targetPc ? targetPc.name : ct(campaignId, 'presence.dm');

        const msg = addMessage({
          campaignId,
          senderName: payload.senderName,
          senderRole: payload.senderRole,
          characterId: payload.characterId ?? null,
          source: 'chat',
          content: whisperBody,
          metadata: {
            isWhisper: true,
            whisperToCharacterId: targetPc?.id ?? null,
            whisperToName: targetName,
          },
        });

        const recipients = new Set<string>([`campaign:${campaignId}:dm`]);
        if (targetPc) recipients.add(`campaign:${campaignId}:char:${targetPc.id}`);
        if (payload.characterId) recipients.add(`campaign:${campaignId}:char:${payload.characterId}`);
        for (const r of recipients) io.to(r).emit('chat:message', msg);
        if (payload.senderRole !== 'dm' && !payload.characterId) {
          socket.emit('chat:message', msg);
        }
        return;
      }

      const msg = addMessage({
        campaignId,
        senderName: payload.senderName,
        senderRole: payload.senderRole,
        characterId: payload.characterId ?? null,
        source: payload.source === 'voice' ? 'voice' : 'chat',
        content,
      });
      io.to(`campaign:${campaignId}`).emit('chat:message', msg);
      scheduleFastLoop(campaignId, io);
    }
  );

  onSocket(
    socket,
    'voice:speaking',
    voiceSpeakingSchema,
    (payload) => {
      io.to(`campaign:${payload.campaignId}`).emit('voice:speaking', payload);
    }
  );

  onSocket(
    socket,
    'audio:dm_override',
    audioDmOverrideSchema,
    (payload) => {
      const updated = updateCampaignAudio(payload.campaignId, {
        mode: payload.mode,
        music: payload.music as AudioMusic | undefined,
        ambience: payload.ambience as AudioAmbience | undefined,
        secondaryAmbience: payload.secondaryAmbience as AudioAmbience | undefined,
      });
      if (updated) {
        io.to(`campaign:${payload.campaignId}`).emit('audio:update', {
          mode: updated.audioMode,
          music: updated.currentMusic,
          ambience: updated.currentAmbience,
          secondaryAmbience: updated.secondaryAmbience ?? 'none',
          sfx: payload.sfx,
          reason: ct(payload.campaignId, 'audio.dmDirection'),
        });
      } else if (payload.sfx) {
        io.to(`campaign:${payload.campaignId}`).emit('audio:sfx', { sfx: payload.sfx });
      }
    }
  );

  onSocket(socket, 'audio:spatial_send', audioSpatialSendSchema, async (payload) => {
    await dispatchSpatialAudioCue({ ...payload, id: payload.id ?? '' } as SpatialAudioCue);
  });

  onSocket(
    socket,
    'tv:overlay_set',
    tvOverlaySetSchema,
    (payload) => {
      const cleanOverlay: TvDisplayOverlay | null =
        payload.overlay && payload.overlay.imageUrl
          ? {
              ...payload.overlay,
              imageUrl: payload.overlay.imageUrl,
              ts: Date.now(),
            }
          : null;
      tvOverlayByCampaign.set(payload.campaignId, cleanOverlay);
      io.to(`campaign:${payload.campaignId}`).emit('tv:overlay', { overlay: cleanOverlay });
    }
  );

  onSocket(socket, 'tv:overlay_clear', campaignOnlySchema, (payload) => {
    tvOverlayByCampaign.set(payload.campaignId, null);
    io.to(`campaign:${payload.campaignId}`).emit('tv:overlay', { overlay: null });
  });

  onSocket(socket, 'tension:set', tensionSetSchema, (payload) => {
    const next = updateTension(payload.campaignId, Number(payload.tension), false);
    io.to(`campaign:${payload.campaignId}`).emit('tension:updated', { tension: next });
  });

  onSocket(socket, 'stage:mode', stageModeSchema, (payload) => {
    const camp = setStageMode(payload.campaignId, payload.stageMode);
    if (camp) {
      io.to(`campaign:${payload.campaignId}`).emit('stage:mode_updated', { stageMode: camp.stageMode });
    }
  });

  onSocket(socket, 'map:token_move', tokenMoveSchema, (payload) => {
    const tokenId = Number(payload.tokenId);
    const now = Date.now();
    const lastUndo = lastTokenMoveUndoAt.get(tokenId) ?? 0;
    const pushedUndo = now - lastUndo > 900;
    if (pushedUndo) {
      pushUndoSnapshot(payload.campaignId, ct(payload.campaignId, 'undo.tokenMove'));
      lastTokenMoveUndoAt.set(tokenId, now);
    }
    const moved = moveMapToken(tokenId, Number(payload.x), Number(payload.y));
    if (!moved) return;
    if (moved.hiddenFromPlayers) {
      io.to(`campaign:${payload.campaignId}:dm`).emit('map:token_moved', moved);
    } else {
      io.to(`campaign:${payload.campaignId}`).emit('map:token_moved', moved);
    }
    if (pushedUndo) {
      io.to(`campaign:${payload.campaignId}:dm`).emit('state:invalidate', { campaignId: payload.campaignId });
    }
  });

  onSocket(
    socket,
    'map:fog_update',
    fogUpdateSchema,
    (payload) => {
      pushUndoSnapshot(payload.campaignId, ct(payload.campaignId, 'undo.fog'));
      const loc = updateLocationMap(Number(payload.locationId), {
        fogEnabled: Boolean(payload.fogEnabled),
        fogRevealed: Array.isArray(payload.fogRevealed) ? payload.fogRevealed : [],
      });
      if (!loc) return;
      io.to(`campaign:${payload.campaignId}`).emit('map:fog_updated', {
        locationId: loc.id,
        fogEnabled: loc.fogEnabled,
        fogRevealed: loc.fogRevealed,
      });
      // Rende subito visibili/nascosti i token coperti dalla nebbia ai client player
      io.to(`campaign:${payload.campaignId}`).emit('state:invalidate', { campaignId: payload.campaignId });
    }
  );

  onSocket(
    socket,
    'map:ping',
    mapPingSchema,
    (payload) => {
      io.to(`campaign:${payload.campaignId}`).emit('map:ping', {
        locationId: payload.locationId,
        x: payload.x,
        y: payload.y,
        color: payload.color ?? '#f59e0b',
        senderName: payload.senderName ?? ct(payload.campaignId, 'map.pingSender'),
        ts: Date.now(),
      });
    }
  );

  onSocket(socket, 'map:aoe_update', aoeUpdateSchema, (payload) => {
    io.to(`campaign:${payload.campaignId}`).emit('map:aoe_updated', payload.aoe);
  });

  onSocket(
    socket,
    'director:play_whisper',
    playWhisperSchema,
    (payload) => {
      const msg = addMessage({
        campaignId: payload.campaignId,
        senderName: ct(payload.campaignId, 'director.senderName'),
        senderRole: 'dm',
        source: 'director',
        content: ct(payload.campaignId, 'director.whisperPlayed', {
          title: payload.title,
          description: payload.description,
        }),
      });
      io.to(`campaign:${payload.campaignId}`).emit('chat:message', msg);
      if (payload.sfx) {
        io.to(`campaign:${payload.campaignId}`).emit('audio:sfx', { sfx: payload.sfx });
      }
      const next = updateTension(payload.campaignId, 10, true);
      io.to(`campaign:${payload.campaignId}`).emit('tension:updated', { tension: next });
    }
  );

  onSocket(socket, 'recap:present', recapPresentSchema, (payload) => {
    io.to(`campaign:${payload.campaignId}`).emit('recap:show', payload.recap);
  });

  onSocket(socket, 'recap:dismiss', campaignOnlySchema, (payload) => {
    io.to(`campaign:${payload.campaignId}`).emit('recap:hide');
  });

  socket.on('disconnect', () => {
    runSocketHandler(socket, 'disconnect', () => {
      if (joinedCampaignId !== null) {
        const map = presenceByCampaign.get(joinedCampaignId);
        if (map) {
          map.delete(socket.id);
          io.to(`campaign:${joinedCampaignId}`).emit('room:presence', Array.from(map.values()));
        }
      }
    });
  });
});

server.listen(config.port, () => {
  console.log(`[Living Table] Server attivo su http://127.0.0.1:${config.port}`);
});
