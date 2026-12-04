import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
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
import {
  GpuWaitCancelledError,
  GpuWaitTimeoutError,
  gpuArbiter,
  isGpuWaitError,
  runWithGpuBatchContext,
  type GpuWaitInfo,
} from './ai/gpuArbiter.js';
import {
  getAiCloudHosts,
  getAiCloudProviderNames,
  getPublicAiSettings,
  saveAiRuntimeSettings,
} from './ai/runtimeConfig.js';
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
import { DM_PIN_MIN_LENGTH, config } from './config.js';
import {
  PLAYER_EDITABLE_CHARACTER_FIELDS,
  ROUTE_POLICIES,
  collectEntityRefs,
  findNonCanonicalId,
  ENTITY_TYPE_TABLES,
  isCanonicalId,
  isLocalMediaUrl,
  matchRoutePolicy,
  normalizeRoutePath,
  type CampaignTable,
  type RouteMatch,
} from './authz.js';
import { withRandomSuffix } from './fileNames.js';
import {
  EXIT_CONFIG,
  LOCAL_HOSTNAMES,
  TEST_LAN_PEER_ENV,
  cidrOverlapsDockerRange,
  hostnameOf,
  inviteUrlKind,
  isLoopbackAddress,
  isTrustedLanPeer,
  lanHostAllowed,
  lanHostnameAllowlist,
  loopbackHostsAllowed,
  normalizePeerAddress,
  parseInviteBaseUrls,
  parseLanExcludeIps,
  parseListenHosts,
  parseTrustProxy,
  parseTrustedLanCidrs,
  testLanAliasFromEnv,
  type InviteBaseUrl,
} from './netConfig.js';
import { TokenBucketLimiter } from './rateLimit.js';
import {
  SESSION_COOKIE,
  clearSessionCookieHeader,
  configFingerprint,
  dmPinFingerprint,
  loadSessionSecret,
  newSessionPayload,
  readCookie,
  sessionCookieHeader,
  sessionSecretError,
  signSession,
  verifySession,
  type SessionPayload,
} from './session.js';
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
  bumpCampaignSessionEpoch,
  campaignHasOwnDmPin,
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
  deleteCampaignMessages,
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
  ensureJoinCodes,
  exportCampaignBundle,
  getCampaign,
  getCampaignLanguage,
  getCampaignMonster,
  getCampaignDocumentBytes,
  getCampaignJoinCode,
  getCampaignLanJoin,
  getCampaignSessionEpoch,
  getCampaignSnapshot,
  getCharacterBrief,
  getCharacterPortraitPath,
  getEntityRelationCampaignId,
  getMapToken,
  getSourceChunkById,
  getSourceChunks,
  getSourceDocumentById,
  listCampaigns,
  listLobbyCampaigns,
  moveMapToken,
  pushUndoSnapshot,
  redoCampaign,
  regenerateCampaignJoinCode,
  resolveProposal,
  restCharacter,
  revealCampaignItem,
  seedDefaultCampaignIfEmpty,
  setActiveLocation,
  setCampaignLanJoin,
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
  awaitPinTurn,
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
import { splitIntoChunks } from './prep/docParser.js';
import {
  moveStagedImages,
  parseDocumentInChild,
  removeStagingDir,
  stagedImagesBytes,
} from './prep/docParseRunner.js';
import { transcribeAudioBuffer } from './stt/whisperClient.js';
import { synthesizeSpeech } from './tts/ttsClient.js';
import {
  detectAudioType,
  detectImageType,
  isAudioCategory,
  isBlockedStaticPath,
  isSafeSlotName,
  mediaGuard,
  setAppHeaders,
  setMediaHeaders,
} from './uploads.js';
import type {
  AiSettingsUpdatePayload,
  AudioAmbience,
  AudioLibrary,
  AudioMusic,
  AudioSfx,
  Campaign,
  CampaignSnapshot,
  ExtractedDocImage,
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

// TRUST_PROXY: solo 'loopback' o IP/CIDR. Numeri di hop e 'true' sono aggirabili: avvio rifiutato.
const trustProxyParsed = parseTrustProxy(config.trustProxy);
if (!trustProxyParsed.ok) {
  console.error(
    `[Living Table] ${trustProxyParsed.error}. Use TRUST_PROXY=loopback (Tailscale Serve, local reverse proxy) ` +
      'or a comma-separated list of proxy IPs/CIDRs. Hop counts and "true" are not accepted.'
  );
  process.exit(EXIT_CONFIG);
}
const trustProxy = trustProxyParsed.value;

/** Errore di configurazione di rete: messaggio chiaro e uscita 78 (EX_CONFIG). */
function exitConfig(message: string): never {
  console.error(`[Living Table] ${message}`);
  process.exit(EXIT_CONFIG);
}

// Rete di casa (ingresso senza codice per giocatori e TV): solo intervalli privati IPv4 scritti a mano.
const lanCidrsParsed = parseTrustedLanCidrs(config.trustedLanCidrs);
if (!lanCidrsParsed.ok) {
  exitConfig(
    `${lanCidrsParsed.error}. TRUSTED_LAN_CIDRS accepts only private IPv4 home-network ranges (RFC 1918) with a ` +
      'prefix of /16 or narrower, e.g. TRUSTED_LAN_CIDRS=192.168.1.0/24. Leave it empty to require the join code everywhere.'
  );
}
const trustedLanCidrs = lanCidrsParsed.value;
const lanExcludeParsed = parseLanExcludeIps(config.lanExcludeIps);
if (!lanExcludeParsed.ok) exitConfig(`${lanExcludeParsed.error}. Use a comma-separated list of IPv4 addresses (e.g. your router).`);
const lanExcludeIps = lanExcludeParsed.value;
// HOST: uno o più indirizzi; con la rete di casa attiva servono IP espliciti (mai 0.0.0.0 o ::).
const listenHostsParsed = parseListenHosts(config.host, trustedLanCidrs.length > 0);
if (!listenHostsParsed.ok) exitConfig(listenHostsParsed.error);
const listenHosts = listenHostsParsed.value;
// Indirizzi proposti nei QR code d'invito.
const inviteUrlsParsed = parseInviteBaseUrls(config.inviteBaseUrls);
if (!inviteUrlsParsed.ok) {
  exitConfig(`${inviteUrlsParsed.error}. Example: INVITE_BASE_URLS=https://table.your-tailnet.ts.net,http://192.168.1.20:3001`);
}
const inviteBaseUrls: InviteBaseUrl[] = inviteUrlsParsed.value;
// OLLAMA_THINK / OLLAMA_TOP_K / OLLAMA_TOP_P: valori non validi = avvio rifiutato.
if (config.ollamaSamplingError) exitConfig(config.ollamaSamplingError);
if (config.ollamaHeavyKeepAliveError) exitConfig(config.ollamaHeavyKeepAliveError);
// HEAVY_LLM_*: modello pesante su un endpoint locale OpenAI-compatibile.
if (config.heavyLlmError) exitConfig(config.heavyLlmError);
if (config.heavyLlm.provider === 'openai') {
  console.info(
    `[gpu] heavy model: ${config.heavyLlm.model} on an OpenAI-compatible server (${config.heavyLlm.baseUrl}); ` +
      `busy probe ${config.heavyLlm.slotsUrl || 'off'}, health ${config.heavyLlm.healthUrl}`
  );
}
// SOLO TEST: alias loopback trattato come rete di casa (ignorato fuori da NODE_ENV=test e dalla build di produzione).
const testLanAlias = (() => {
  const { alias, ignoredReason } = testLanAliasFromEnv(process.env, import.meta.url.endsWith('.ts'));
  if (ignoredReason) console.warn(`[Living Table] ${TEST_LAN_PEER_ENV} ignored: ${ignoredReason}.`);
  if (alias) {
    console.warn(
      `[Living Table] !!! TEST MODE: ${TEST_LAN_PEER_ENV}=${alias} treats this loopback address as the home network. ` +
        'Never use this outside the automated tests. !!!'
    );
  }
  return alias;
})();
if (trustedLanCidrs.length > 0) {
  console.warn(
    `[Living Table] Home-network join enabled for ${trustedLanCidrs.map((c) => c.text).join(', ')}` +
      (lanExcludeIps.length ? ` (excluded: ${lanExcludeIps.join(', ')})` : '') +
      ': players and the TV can join campaigns the DM opened to the home network without a code. ' +
      'Make sure no port forwarding or UPnP exposes this port, and keep guests on a separate network.'
  );
  if (trustedLanCidrs.some(cidrOverlapsDockerRange)) {
    console.warn(
      '[Living Table] TRUSTED_LAN_CIDRS includes a 172.16.0.0/12 range: make sure it is your real home network ' +
        'and not a Docker bridge network (with Docker, use network_mode: host).'
    );
  }
}

// SESSION_SECRET impostata a mano: almeno 32 caratteri, altrimenti avvio rifiutato (B6).
const secretError = sessionSecretError(config.sessionSecret);
if (secretError) {
  console.error(
    `[Living Table] ${secretError}. Use a random value of at least 32 characters ` +
      '(e.g. `openssl rand -hex 32`), or leave SESSION_SECRET empty to let the server generate one.'
  );
  process.exit(EXIT_CONFIG);
}

seedDefaultCampaignIfEmpty();
ensureJoinCodes();

const sessionSecret = loadSessionSecret(config.sessionSecret, config.dbPath);
/** Impronta del DM_PIN in vigore: le sessioni DM firmate con un altro PIN non valgono più (B3). */
const currentDmPinFp = dmPinFingerprint(sessionSecret, config.dmPin);
/**
 * Impronta della configurazione «rete di casa» (TRUSTED_LAN_CIDRS + LAN_EXCLUDE_IPS) in vigore: le
 * sessioni `lan` firmate con un'altra configurazione non valgono più.
 */
const currentLanFp = configFingerprint(
  sessionSecret,
  'lan',
  `${trustedLanCidrs.map((c) => c.text).sort().join(',')}|${[...lanExcludeIps].sort().join(',')}`
);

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
if (trustProxy) {
  app.set('trust proxy', trustProxy);
}
if (config.dmPinTooShort) {
  console.warn(
    `[Living Table] DM_PIN è più corto di ${DM_PIN_MIN_LENGTH} caratteri: viene ignorato e trattato come non impostato.`
  );
}
if (!config.dmPin) {
  console.warn(
    '[Living Table] DM_PIN non impostato: si entra come DM solo dal computer che esegue il server (loopback), senza PIN. ' +
      `Per entrare come DM da altri dispositivi imposta DM_PIN (almeno ${DM_PIN_MIN_LENGTH} caratteri) nel file .env.`
  );
}
const server = http.createServer(app);

/** True se il peer TCP è un proxy indicato in TRUST_PROXY (solo allora contano le intestazioni X-Forwarded-*). */
function peerIsTrustedProxy(remoteAddress: string | undefined): boolean {
  if (!trustProxy || !remoteAddress) return false;
  const fn = app.get('trust proxy fn') as ((addr: string, i: number) => boolean) | undefined;
  return typeof fn === 'function' && fn(remoteAddress, 0);
}

/** Nomi host ammessi nell'intestazione Host per l'ingresso senza codice (vedi lanHostnameAllowlist). */
const lanHostnames = lanHostnameAllowlist(
  config.allowedHosts,
  listenHosts,
  inviteBaseUrls.map((u) => u.hostname)
);

/**
 * True se la richiesta (HTTP o handshake socket) arriva direttamente dalla rete di casa: peer TCP reale
 * (mai req.ip) dentro TRUSTED_LAN_CIDRS, senza intestazioni di inoltro, non loopback, non un proxy di
 * TRUST_PROXY, non in LAN_EXCLUDE_IPS, con Host ammesso e Origin (se c'è) coerente con Host.
 */
function lanRequestTrusted(headers: http.IncomingHttpHeaders, remoteAddress: string | undefined): boolean {
  if (trustedLanCidrs.length === 0) return false;
  const peerOk = isTrustedLanPeer({
    remoteAddress,
    headers,
    cidrs: trustedLanCidrs,
    excludeIps: lanExcludeIps,
    isTrustedProxy: peerIsTrustedProxy,
    testAlias: testLanAlias,
  });
  return peerOk && lanHostAllowed(headers.host, headers.origin, lanHostnames);
}

/** Host della richiesta: Host, più X-Forwarded-Host se la richiesta arriva da un proxy fidato. */
function requestHosts(headers: http.IncomingHttpHeaders, remoteAddress: string | undefined): string[] {
  const hosts = typeof headers.host === 'string' ? [headers.host] : [];
  if (peerIsTrustedProxy(remoteAddress)) {
    const fwd = headers['x-forwarded-host'];
    hosts.push(...(Array.isArray(fwd) ? fwd : fwd ? fwd.split(',') : []).map((h) => h.trim()).filter(Boolean));
  }
  return hosts;
}

/**
 * True se l'origine indicata è quella del server stesso (stesso host e porta dell'intestazione Host)
 * o è in ALLOWED_ORIGINS. Nessuna Origin = ammessa.
 */
function isOriginAllowed(
  origin: string | undefined,
  headers: http.IncomingHttpHeaders,
  remoteAddress: string | undefined
): boolean {
  if (!origin) return true;
  const clean = origin.replace(/\/$/, '');
  if (config.allowedOrigins.includes(clean)) return true;
  let originHost: string;
  try {
    const url = new URL(clean);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return false;
    originHost = url.host.toLowerCase();
  } catch {
    return false;
  }
  return requestHosts(headers, remoteAddress).some((h) => h.trim().toLowerCase() === originHost);
}

const io = new SocketIOServer(server, {
  // CORS solo per le origini esplicitamente ammesse; i WebSocket non passano dal CORS, quindi
  // l'origine viene controllata anche in allowRequest.
  ...(config.allowedOrigins.length ? { cors: { origin: config.allowedOrigins, credentials: true } } : {}),
  allowRequest: (req, callback) => {
    callback(null, isOriginAllowed(req.headers.origin, req.headers, req.socket.remoteAddress));
  },
});

// Intestazioni di sicurezza su ogni risposta; /generated, /audio e i ritratti hanno una CSP propria.
app.use((req, res, next) => {
  setAppHeaders(res, requestHosts(req.headers, req.socket.remoteAddress));
  next();
});

if (config.allowedOrigins.length) {
  app.use(cors({ origin: config.allowedOrigins, credentials: true }));
}
app.use(express.json({ limit: '4mb' }));

fs.mkdirSync(config.generatedDir, { recursive: true });
for (const sub of ['music', 'ambience', 'sfx']) {
  fs.mkdirSync(path.join(config.audioDir, sub), { recursive: true });
}

// --- Sessioni e autorizzazione ---
const sessionCache = new WeakMap<express.Request, SessionPayload | null>();

/**
 * Revoca (B3): una sessione DM vale solo con l'impronta del DM_PIN in vigore; una sessione giocatore/TV
 * solo se la sua epoca non è più vecchia di quella della campagna (e la campagna esiste ancora).
 */
function sessionNotRevoked(s: SessionPayload): boolean {
  if (s.role === 'dm') return s.kind === undefined && s.pinFp === currentDmPinFp;
  const epoch = getCampaignSessionEpoch(s.campaignId ?? 0);
  if (epoch === null || (s.epoch ?? 0) < epoch) return false;
  // Sessione «lan»: stessa configurazione di rete della firma e campagna ancora aperta in casa.
  if (s.kind === 'lan') return s.lanFp === currentLanFp && trustedLanCidrs.length > 0 && getCampaignLanJoin(s.campaignId ?? 0);
  return true;
}

/** Connessione da cui arriva il cookie (richiesta HTTP o handshake del socket). */
interface RequestOrigin {
  headers: http.IncomingHttpHeaders;
  remoteAddress: string | undefined;
}

/**
 * Verifica un cookie di sessione: firma, forma, scadenza e revoca. Una sessione `lan` vale solo se
 * anche questa richiesta arriva direttamente dalla rete di casa (controllo ripetuto a ogni richiesta).
 */
function verifySessionCookie(cookieHeader: string | undefined, from: RequestOrigin): SessionPayload | null {
  const s = verifySession(readCookie(cookieHeader, SESSION_COOKIE), sessionSecret);
  if (!s || !sessionNotRevoked(s)) return null;
  if (s.kind === 'lan' && !lanRequestTrusted(from.headers, from.remoteAddress)) return null;
  return s;
}

/** Sessione valida della richiesta (cookie lt_session firmato, non scaduto e non revocato), altrimenti null. */
function getSession(req: express.Request): SessionPayload | null {
  if (sessionCache.has(req)) return sessionCache.get(req) ?? null;
  const s = verifySessionCookie(req.headers.cookie, { headers: req.headers, remoteAddress: req.socket.remoteAddress });
  sessionCache.set(req, s);
  return s;
}

/** Firma e invia la sessione, con l'impronta del DM_PIN (DM) o l'epoca attuale della campagna (giocatore/TV). */
function issueSession(req: express.Request, res: express.Response, payload: SessionPayload): void {
  const stamped: SessionPayload =
    payload.role === 'dm'
      ? { ...payload, pinFp: currentDmPinFp, epoch: undefined, kind: undefined, lanFp: undefined }
      : {
          ...payload,
          pinFp: undefined,
          epoch: getCampaignSessionEpoch(payload.campaignId ?? 0) ?? 0,
          ...(payload.kind === 'lan' ? { lanFp: currentLanFp } : { kind: undefined, lanFp: undefined }),
        };
  for (const k of ['pinFp', 'epoch', 'kind', 'lanFp'] as const) if (stamped[k] === undefined) delete stamped[k];
  const maxAge = stamped.exp - Math.floor(Date.now() / 1000);
  res.append('Set-Cookie', sessionCookieHeader(signSession(stamped, sessionSecret), maxAge, req.secure));
  sessionCache.set(req, stamped);
}

function publicSessionInfo(s: SessionPayload | null) {
  if (!s) return null;
  return {
    role: s.role,
    campaignId: s.campaignId ?? null,
    characterId: s.characterId ?? null,
    dmUnlocked: s.dmUnlocked ?? [],
    expiresAt: s.exp,
    ...(s.kind === 'lan' ? { kind: 'lan' as const } : {}),
  };
}

/** True se il DM della sessione può agire sulla campagna (nessun PIN proprio, oppure sbloccata). */
function dmCampaignUnlocked(s: SessionPayload | null, campaignId: number): boolean {
  if (!s || s.role !== 'dm') return false;
  if (!campaignHasOwnDmPin(campaignId)) return true;
  return Boolean(s.dmUnlocked?.includes(campaignId));
}

function getTableRowCampaignId(table: CampaignTable, id: number): number | null {
  if (!Number.isInteger(id) || id <= 0) return null;
  const r = db.prepare(`SELECT campaign_id FROM ${table} WHERE id = ?`).get(id) as { campaign_id?: number } | undefined;
  return typeof r?.campaign_id === 'number' ? r.campaign_id : null;
}

/** Campagna toccata dalla richiesta secondo la regola (null = nessuna o entità inesistente). */
function resolvePolicyCampaignId(match: RouteMatch, req: express.Request): number | null {
  const src = match.policy.campaign;
  if (!src) return null;
  if (src.from === 'param') {
    const n = Number(match.params[src.index]);
    return Number.isInteger(n) && n > 0 ? n : null;
  }
  if (src.from === 'row') return getTableRowCampaignId(src.table, Number(match.params[src.index]));
  const n = Number(req.body?.campaignId ?? 1);
  return Number.isInteger(n) && n > 0 ? n : null;
}

function sendAuthError(req: express.Request, res: express.Response, status: 401 | 403, key: I18nKey, code: string): void {
  res.status(status).json({ error: ht(req, key), code });
}

/**
 * Id secondari della richiesta (B1): ogni entità esistente deve stare nella campagna della richiesta
 * (o, senza campagna nella regola, in quella della sessione giocatore) e, per il DM, in una campagna
 * sbloccata. Ritorna false se la risposta 403 è già stata inviata.
 */
function checkEntityRefs(
  req: express.Request,
  res: express.Response,
  match: RouteMatch | null,
  session: SessionPayload,
  campaignId: number | null
): boolean {
  const refs = collectEntityRefs(match?.policy ?? null, match?.params ?? [], req.body, req.query as Record<string, unknown>);
  for (const ref of refs) {
    const real = getTableRowCampaignId(ref.table, ref.id);
    if (real === null) continue; // Entità inesistente: ci pensa il gestore (404).
    const expected = session.role === 'dm' ? campaignId : (campaignId ?? session.campaignId ?? null);
    if (expected !== null && real !== expected) {
      sendAuthError(req, res, 403, 'err.entityOtherCampaign', 'entity_other_campaign');
      return false;
    }
    if (session.role === 'dm' && !dmCampaignUnlocked(session, real)) {
      sendAuthError(req, res, 403, 'err.campaignLocked', 'campaign_locked');
      return false;
    }
  }
  return true;
}

/**
 * Id della richiesta in forma non canonica (B1-bis): 400 prima di qualsiasi controllo sulle entità.
 * Ritorna false se la risposta è già stata inviata.
 */
function checkIdFormat(req: express.Request, res: express.Response, match: RouteMatch | null): boolean {
  const field = findNonCanonicalId(match?.policy ?? null, match?.params ?? [], req.body, req.query as Record<string, unknown>);
  if (field === null) return true;
  res.status(400).json({ error: ht(req, 'err.invalidId', { field }), code: 'invalid_id' });
  return false;
}

/** True se l'id è assente/null o una riga della tabella nella campagna indicata. */
function optionalRowInCampaign(table: CampaignTable, raw: unknown, campaignId: number): boolean {
  if (raw === undefined || raw === null) return true;
  return getTableRowCampaignId(table, Number(raw)) === campaignId;
}

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

// Richieste che modificano dati da un'altra origine: rifiutate (oltre a SameSite=Strict sul cookie).
app.use((req, res, next) => {
  if (!SAFE_METHODS.has(req.method) && !isOriginAllowed(req.headers.origin, req.headers, req.socket.remoteAddress)) {
    sendAuthError(req, res, 403, 'err.originNotAllowed', 'origin_not_allowed');
    return;
  }
  next();
});

// Autorizzazione di tutte le route /api secondo ROUTE_POLICIES (default: solo DM).
app.use((req, res, next) => {
  // Express confronta le route senza distinguere maiuscole/minuscole: anche qui (/API/... = /api/...).
  const reqPath = req.path.toLowerCase();
  if (reqPath !== '/api' && !reqPath.startsWith('/api/')) {
    next();
    return;
  }
  const match = matchRoutePolicy(req.method, reqPath);
  const access = match?.policy.access ?? 'dm';
  if (access === 'public') {
    if (!checkIdFormat(req, res, match)) return;
    next();
    return;
  }
  const session = getSession(req);
  if (!session) {
    sendAuthError(req, res, 401, 'err.authRequired', 'auth_required');
    return;
  }
  if (!checkIdFormat(req, res, match)) return;
  if (access === 'session') {
    next();
    return;
  }
  const campaignId = match ? resolvePolicyCampaignId(match, req) : null;
  if (session.role !== 'dm') {
    const tableOk = access === 'member' || (access === 'table' && session.role === 'player');
    if (!tableOk) {
      sendAuthError(req, res, 403, 'err.dmOnly', 'dm_only');
      return;
    }
    // Route 'table' senza campagna nel percorso (STT): controllata nel gestore.
    if (match?.policy.campaign && campaignId !== session.campaignId) {
      sendAuthError(req, res, 403, 'err.otherCampaign', 'other_campaign');
      return;
    }
    if (!checkEntityRefs(req, res, match, session, campaignId)) return;
    next();
    return;
  }
  if (campaignId !== null && !match?.policy.skipUnlock && !dmCampaignUnlocked(session, campaignId)) {
    sendAuthError(req, res, 403, 'err.campaignLocked', 'campaign_locked');
    return;
  }
  if (!checkEntityRefs(req, res, match, session, campaignId)) return;
  next();
});

/** File generati e audio: solo con una sessione valida. */
function requireAnySession(req: express.Request, res: express.Response, next: express.NextFunction): void {
  if (!getSession(req)) {
    sendAuthError(req, res, 401, 'err.authRequired', 'auth_required');
    return;
  }
  next();
}

// File generati e caricati: intestazioni proprie (nosniff, CSP in sandbox), mai pagine o script (A5).
const MEDIA_STATIC_OPTIONS = { index: false, redirect: false, dotfiles: 'ignore' } as const;
const mediaNotFound: express.RequestHandler = (_req, res) => {
  res.status(404).end();
};
app.use('/generated', mediaGuard, requireAnySession, express.static(config.generatedDir, MEDIA_STATIC_OPTIONS), mediaNotFound);
app.use('/audio', mediaGuard, requireAnySession, express.static(config.audioDir, MEDIA_STATIC_OPTIONS), mediaNotFound);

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

/** Limiti comuni dei moduli multipart: un solo file, pochi campi brevi. */
function multipartLimits(fileSize: number) {
  return { fileSize, files: 1, fields: 20, fieldSize: 64 * 1024, parts: 24 };
}

/** Multer con il limite di dimensione annotato, per il messaggio 413 localizzato. */
function withUploadLimit(maxBytes: number, mw: express.RequestHandler): express.RequestHandler {
  return (req, res, next) => {
    res.locals.uploadLimitBytes = maxBytes;
    mw(req, res, next);
  };
}

function limitMb(bytes: number): string {
  const mb = bytes / (1024 * 1024);
  return Number.isInteger(mb) ? String(mb) : mb.toFixed(2).replace(/\.?0+$/, '');
}

const imageUpload = withUploadLimit(
  config.maxImageBytes,
  multer({ storage: multer.memoryStorage(), limits: multipartLimits(config.maxImageBytes) }).single('image')
);
const audioUpload = withUploadLimit(
  config.maxAudioBytes,
  multer({ storage: multer.memoryStorage(), limits: multipartLimits(config.maxAudioBytes) }).single('file')
);
const sttUpload = withUploadLimit(
  config.maxSttBytes,
  multer({ storage: multer.memoryStorage(), limits: multipartLimits(config.maxSttBytes) }).single('audio')
);

// Documenti: su disco (file temporaneo senza l'estensione inviata), letti e cancellati dal gestore.
const docUpload = withUploadLimit(
  config.maxDocumentBytes,
  multer({
    storage: multer.diskStorage({
      destination: (_req, _file, cb) => cb(null, os.tmpdir()),
      filename: (_req, _file, cb) => cb(null, `lt-doc-${Date.now()}-${crypto.randomBytes(8).toString('hex')}`),
    }),
    limits: multipartLimits(config.maxDocumentBytes),
  }).single('file')
);

/**
 * Caricamento di un file documento in corso: uno solo per tutto il server, qualunque sia la campagna
 * (M1). Il gestore libera il blocco quando l'analisi nel processo figlio e le scritture nel database
 * sono finite (o il figlio è stato ucciso), non quando si chiude la risposta. Se il gestore non parte
 * (413 di multer, connessione chiusa durante l'invio) il blocco si libera alla chiusura della risposta.
 * Il testo incollato (JSON) non avvia analisi e non prende il blocco. Nessuna coda: subito 409.
 */
let documentIngestHolder: object | null = null;

function releaseDocumentIngest(token: object | undefined): void {
  if (token && documentIngestHolder === token) documentIngestHolder = null;
}

function documentIngestLock(req: express.Request, res: express.Response, next: express.NextFunction): void {
  if (!req.is('multipart/form-data')) {
    next();
    return;
  }
  if (documentIngestHolder) {
    res.status(409).json({ error: ht(req, 'err.documentBusy'), code: 'document_busy' });
    return;
  }
  const token = {};
  documentIngestHolder = token;
  res.locals.documentIngestToken = token;
  res.on('close', () => {
    if (!res.locals.documentIngestOwned) releaseDocumentIngest(token);
  });
  next();
}

/** Byte di tutti i file sotto una cartella (ricorsivo); 0 se non esiste. */
function directoryBytes(dir: string, filter: (name: string) => boolean = () => true): number {
  let total = 0;
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return 0;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      total += directoryBytes(full, filter);
    } else if (entry.isFile() && filter(entry.name)) {
      try {
        total += fs.statSync(full).size;
      } catch {
        // file appena rimosso
      }
    }
  }
  return total;
}

/**
 * Spazio occupato dai file caricati (B3): in /generated solo mappe caricate (map_upload_) e immagini
 * estratte dai PDF (pdf_), riconoscibili dal prefisso; la cartella audio per intero, perché i file della
 * libreria hanno il nome dello slot e non si distinguono da quelli copiati a mano.
 */
function uploadedMediaBytes(): number {
  return (
    directoryBytes(config.generatedDir, (name) => name.startsWith('map_upload_') || name.startsWith('pdf_')) +
    directoryBytes(config.audioDir)
  );
}

function uploadsQuotaExceeded(req: express.Request, res: express.Response, addBytes: number, freedBytes = 0): boolean {
  if (uploadedMediaBytes() - freedBytes + addBytes <= config.maxUploadsTotalBytes) return false;
  res.status(413).json({
    error: ht(req, 'err.uploadsQuota', { limit: limitMb(config.maxUploadsTotalBytes) }),
    code: 'uploads_quota',
  });
  return true;
}

/**
 * Campi del corpo multipart (letti dopo il middleware di autorizzazione): stessa forma canonica degli
 * id e stessi controlli di campagna delle richieste JSON. Ritorna false se la risposta è già inviata.
 */
function checkMultipartIds(req: express.Request, res: express.Response): boolean {
  const match = matchRoutePolicy(req.method, req.path.toLowerCase());
  if (!checkIdFormat(req, res, match)) return false;
  const session = getSession(req);
  if (!session) {
    sendAuthError(req, res, 401, 'err.authRequired', 'auth_required');
    return false;
  }
  const campaignId = match ? resolvePolicyCampaignId(match, req) : null;
  return checkEntityRefs(req, res, match, session, campaignId);
}

gpuArbiter.on('status', () => {
  io.emit('gpu:status', gpuArbiter.getStatusInfo());
});

// --- Batch del Prep Studio in attesa del nodo GPU (annullabili dal DM) ---
const prepBatchControllers = new Map<number, Set<AbortController>>();

function registerPrepBatch(campaignId: number): { signal: AbortSignal; done: () => void } {
  const controller = new AbortController();
  let set = prepBatchControllers.get(campaignId);
  if (!set) {
    set = new Set();
    prepBatchControllers.set(campaignId, set);
  }
  set.add(controller);
  return {
    signal: controller.signal,
    done: () => {
      const current = prepBatchControllers.get(campaignId);
      current?.delete(controller);
      if (current && current.size === 0) prepBatchControllers.delete(campaignId);
    },
  };
}

function formatWaitElapsed(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000));
  const min = Math.floor(total / 60);
  const sec = total % 60;
  return min > 0 ? `${min} min ${String(sec).padStart(2, '0')} s` : `${sec} s`;
}

function gpuWaitLabel(language: Language, info: GpuWaitInfo): string {
  return tr(language, 'prep.gpuWaiting', { elapsed: formatWaitElapsed(info.elapsedMs) });
}

/** Messaggio localizzato per un'attesa del nodo GPU scaduta o annullata. */
function gpuWaitErrorMessage(language: Language, err: GpuWaitTimeoutError | GpuWaitCancelledError): string {
  return err instanceof GpuWaitTimeoutError
    ? tr(language, 'prep.gpuWaitTimeout', { minutes: Number(err.minutes.toFixed(2)) })
    : tr(language, 'prep.cancelled');
}

/** Esegue un lavoro Prep Studio annullabile (cancel del DM o chiusura della richiesta). */
async function runCancellablePrepRequest<T>(
  campaignId: number,
  res: express.Response,
  fn: () => Promise<T>
): Promise<T> {
  const batch = registerPrepBatch(campaignId);
  const controller = new AbortController();
  const onParentAbort = () => controller.abort();
  batch.signal.addEventListener('abort', onParentAbort, { once: true });
  const onClose = () => {
    if (!res.writableEnded) controller.abort();
  };
  res.on('close', onClose);
  try {
    return await runWithGpuBatchContext({ signal: controller.signal }, fn);
  } finally {
    res.off('close', onClose);
    batch.signal.removeEventListener('abort', onParentAbort);
    batch.done();
  }
}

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
  session_beats: 'session_plans',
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

// --- Limiti di frequenza per giocatori e TV (costi dei provider cloud) ---
const portraitLimiter = new TokenBucketLimiter(config.ratePortraitsPerHour, 60 * 60 * 1000);
const sttLimiter = new TokenBucketLimiter(config.rateSttChunksPer10Min, 10 * 60 * 1000);
const characterLimiter = new TokenBucketLimiter(config.playerCharactersPerDay, 24 * 60 * 60 * 1000);

/**
 * Chiavi del limite per una sessione non DM: campagna e ruolo (un conto condiviso da tutti i giocatori
 * della campagna, uno per la TV), così né rientrare né cambiare o creare personaggi azzera il conto; per
 * le sessioni `lan` anche l'indirizzo del dispositivo, che sulla rete di casa è quello reale (senza proxy).
 * Con `allRoles` il conto della campagna è unico per giocatori e TV.
 */
function rateLimitKeys(req: express.Request, session: SessionPayload, allRoles = false): string[] {
  const keys = [allRoles ? `table:${session.campaignId ?? 0}` : `table:${session.campaignId ?? 0}:${session.role}`];
  if (session.kind === 'lan') keys.push(`lan-peer:${normalizePeerAddress(req.socket.remoteAddress)}`);
  return keys;
}

/** Consuma un gettone per una sessione non DM; se finiti risponde 429 localizzato. Ritorna false se ha risposto. */
function passRateLimit(
  limiter: TokenBucketLimiter,
  kind: 'portrait' | 'stt' | 'character',
  req: express.Request,
  res: express.Response,
  session: SessionPayload | null
): boolean {
  if (!session || session.role === 'dm') return true;
  // Personaggi: un solo tetto per campagna, condiviso da giocatori e TV.
  const out = limiter.take(rateLimitKeys(req, session, kind === 'character').map((k) => `${kind}:${k}`));
  if (out.ok) return true;
  res.setHeader('Retry-After', String(out.retryAfterSec));
  const key = kind === 'portrait' ? 'err.portraitRateLimited' : kind === 'stt' ? 'err.sttRateLimited' : 'err.characterLimit';
  res.status(429).json({
    error: ht(req, key, { minutes: Math.max(1, Math.ceil(out.retryAfterSec / 60)) }),
    code: kind === 'character' ? 'character_limit' : 'rate_limited',
    retryAfter: out.retryAfterSec,
  });
  return false;
}

// --- Health, AI Runtime Settings & Campaigns ---
app.get('/api/health', asyncRoute(async (req, res) => {
  // Pubblica: nomi dei modelli, modelli di altri programmi e host SSH solo per il DM (B3).
  const health = await checkNodesHealth(gpuArbiter.getStatus(), reqLang(req), {
    showModels: getSession(req)?.role === 'dm',
  });
  res.json(health);
}));

app.get('/api/ai/settings', (req, res) => {
  const full = getPublicAiSettings();
  if (getSession(req)?.role === 'dm') {
    res.json({ ...full, cloudHosts: getAiCloudHosts() });
    return;
  }
  // Giocatori e TV: solo modalità, provider e nomi dei provider cloud noti (`custom` per gli altri), niente
  // base URL, nomi host personalizzati né anteprime delle chiavi (A10, B1).
  const cloudHosts = getAiCloudProviderNames();
  res.json({
    aiMode: full.aiMode,
    llmProvider: full.llmProvider,
    imageProvider: full.imageProvider,
    sttProvider: full.sttProvider,
    ttsProvider: full.ttsProvider,
    cloudHosts,
  });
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

/**
 * Regola «loopback senza PIN» (unico punto in cui si applica): indirizzo loopback E intestazione Host
 * (più X-Forwarded-Host da un proxy fidato) e Origin, se presente, con un nome locale (localhost,
 * 127.0.0.1, [::1]) o in ALLOWED_HOSTS. Ferma il DNS rebinding e i tunnel locali con un altro nome (M1).
 */
function loopbackDmAllowed(req: express.Request): boolean {
  if (!isLoopbackRequest(req)) return false;
  return loopbackHostsAllowed(requestHosts(req.headers, req.socket.remoteAddress), req.headers.origin, config.allowedHosts);
}

/**
 * Limitatore PIN: 429 se questo IP (o /64 IPv6) è bloccato; se il tetto globale è superato, le
 * verifiche passano una alla volta da una coda limitata (coda piena = 429).
 * Ritorna false se la risposta 429 è già stata inviata.
 */
async function passPinLimiter(scope: PinScope, req: express.Request, res: express.Response): Promise<boolean> {
  const retryAfter = pinLockRetryAfterSec(scope, clientIp(req));
  if (retryAfter > 0) {
    res.setHeader('Retry-After', String(retryAfter));
    res.status(429).json({
      error: ht(req, scope === 'join' ? 'err.joinLocked' : 'err.pinLocked', { seconds: retryAfter }),
      retryAfter,
    });
    return false;
  }
  if (!(await awaitPinTurn(scope))) {
    res.setHeader('Retry-After', '5');
    res.status(429).json({ error: ht(req, 'err.pinQueueFull'), retryAfter: 5 });
    return false;
  }
  return true;
}

/** Come si ottiene una sessione DM su questo server, vista dalla richiesta. */
function dmLoginMode(req: express.Request): 'pin' | 'loopback' | 'disabled' {
  if (config.dmPin) return 'pin';
  return loopbackDmAllowed(req) ? 'loopback' : 'disabled';
}

/** True se questa richiesta può entrare senza codice nella campagna (rete di casa + campagna aperta in casa). */
function lanJoinAvailable(req: express.Request, campaignId: number): boolean {
  return lanRequestTrusted(req.headers, req.socket.remoteAddress) && getCampaignLanJoin(campaignId);
}

// --- Autenticazione: sessione DM (PIN globale), giocatori e TV (codice di accesso) ---
app.post('/api/auth/dm', asyncRoute(async (req, res) => {
  const previous = getSession(req);
  const keepUnlocked = previous?.role === 'dm' ? previous.dmUnlocked : undefined;
  if (!config.dmPin) {
    // Senza DM_PIN (o con un PIN troppo corto): sessione DM solo dalla macchina stessa.
    if (!loopbackDmAllowed(req)) {
      sendAuthError(req, res, 403, 'err.dmLoginLoopbackOnly', 'dm_loopback_only');
      return;
    }
    const payload = newSessionPayload('dm', { dmUnlocked: keepUnlocked });
    issueSession(req, res, payload);
    res.json({ ok: true, session: publicSessionInfo(payload) });
    return;
  }
  if (!(await passPinLimiter('dm', req, res))) return;
  const pin = String(req.body?.pin ?? '').trim();
  if (!safePinEqual(pin, config.dmPin)) {
    recordPinFailure('dm', clientIp(req));
    sendAuthError(req, res, 401, 'err.dmPinWrong', 'dm_pin_wrong');
    return;
  }
  recordPinSuccess('dm', clientIp(req));
  const payload = newSessionPayload('dm', { dmUnlocked: keepUnlocked });
  issueSession(req, res, payload);
  res.json({ ok: true, session: publicSessionInfo(payload) });
}));

app.post('/api/auth/join', asyncRoute(async (req, res) => {
  const campaignId = Number(req.body?.campaignId);
  const role = req.body?.role;
  if (role !== 'player' && role !== 'tv') {
    res.status(400).json({ error: ht(req, 'err.invalidRole') });
    return;
  }
  const expectedCode = Number.isInteger(campaignId) && campaignId > 0 ? getCampaignJoinCode(campaignId) : null;
  if (!expectedCode) {
    res.status(404).json({ error: ht(req, 'err.campaignNotFound') });
    return;
  }
  const rawCharacterId = req.body?.characterId;
  let characterId: number | undefined;
  if (role === 'player' && rawCharacterId !== undefined && rawCharacterId !== null) {
    const pc = getCharacterBrief(Number(rawCharacterId));
    if (!pc || pc.campaignId !== campaignId) {
      res.status(400).json({ error: ht(req, 'err.characterNotInCampaign') });
      return;
    }
    characterId = pc.id;
  }
  // Chi ha già una sessione giocatore/TV di questa campagna può cambiare personaggio o passare alla TV.
  // Una sessione `lan` resta `lan` (12 ore, solo dalla rete di casa): non diventa mai una sessione piena.
  const current = getSession(req);
  const sameTable = current && current.role !== 'dm' && current.campaignId === campaignId;
  const code = String(req.body?.joinCode ?? '').trim().toUpperCase();
  let lan = Boolean(sameTable && current?.kind === 'lan');
  if (!sameTable) {
    if (!code && lanJoinAvailable(req, campaignId)) {
      // Rete di casa, campagna aperta in casa dal DM: ingresso senza codice come sessione `lan`.
      lan = true;
    } else {
      if (!(await passPinLimiter('join', req, res))) return;
      if (!safePinEqual(code, expectedCode)) {
        recordPinFailure('join', clientIp(req));
        sendAuthError(req, res, 401, 'err.joinCodeWrong', 'join_code_wrong');
        return;
      }
      recordPinSuccess('join', clientIp(req));
    }
  }
  const payload = newSessionPayload(role, { campaignId, characterId, ...(lan ? { lanFp: currentLanFp } : {}) });
  issueSession(req, res, payload);
  res.json({ ok: true, session: publicSessionInfo(payload) });
}));

app.get('/api/auth/me', (req, res) => {
  res.json({ session: publicSessionInfo(getSession(req)), dmLogin: dmLoginMode(req) });
});

app.post('/api/auth/logout', (req, res) => {
  res.append('Set-Cookie', clearSessionCookieHeader(req.secure));
  res.json({ ok: true });
});

/** Ritratti per la Lobby (prima di entrare): solo i file /generated/ referenziati da un personaggio. */
app.get('/api/lobby/portraits/:characterId', (req, res) => {
  setMediaHeaders(res);
  const rel = getCharacterPortraitPath(Number(req.params.characterId));
  const file = rel ? path.resolve(config.generatedDir, rel.slice('/generated/'.length)) : null;
  if (!file || !file.startsWith(config.generatedDir + path.sep) || isBlockedStaticPath(file) || !fs.existsSync(file)) {
    res.status(404).end();
    return;
  }
  res.sendFile(file);
});

function asyncRoute(
  fn: (req: express.Request, res: express.Response, next: express.NextFunction) => Promise<unknown>
): express.RequestHandler {
  return (req, res, next) => {
    fn(req, res, next).catch(next);
  };
}

app.put('/api/ai/settings', asyncRoute(async (req, res) => {
  const settings = saveAiRuntimeSettings(req.body ?? {});
  const health = await checkNodesHealth(gpuArbiter.getStatus(), reqLang(req));
  res.json({ settings, health });
}));

app.post('/api/ai/settings/test', asyncRoute(async (req, res) => {
  const draft = (req.body ?? {}) as AiSettingsUpdatePayload;
  if (testDraftNeedsOwnKey(draft)) {
    res.status(400).json({ error: ht(req, 'err.testNeedsOwnKey') });
    return;
  }
  const result = await testAiConnection(draft, reqLang(req));
  res.json(result);
}));

/**
 * Elenco della Lobby per questa richiesta. `lanJoin` dice solo se QUESTA richiesta può entrare senza
 * codice (rete di casa + campagna aperta in casa): mai gli intervalli configurati.
 */
function lobbyCampaignsFor(req: express.Request) {
  const trusted = lanRequestTrusted(req.headers, req.socket.remoteAddress);
  return listLobbyCampaigns().map((c) => ({ ...c, lanJoin: trusted && getCampaignLanJoin(c.id) }));
}

app.get('/api/campaigns', (req, res) => {
  // Elenco pubblico per la Lobby: niente segreti, niente codici di accesso. aiCloudHosts: gli stessi nomi
  // della parte non riservata di /api/ai/settings (provider noti o `custom`, mai un nome host
  // personalizzato), per l'avviso ai giocatori prima di entrare (A8, B1).
  res.json({ campaigns: lobbyCampaignsFor(req), aiCloudHosts: getAiCloudProviderNames() });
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
  const rawPin = req.body?.dmPin;
  if (rawPin !== undefined && typeof rawPin !== 'string') {
    res.status(400).json({ error: ht(req, 'err.badRequest') });
    return;
  }
  // Il middleware ha già verificato sessione DM e sblocco (se la campagna ha un PIN proprio).
  const updated = updateCampaign(id, req.body ?? {});
  if (!updated) {
    res.status(404).json({ error: ht(req, 'err.campaignNotFound') });
    return;
  }
  const session = getSession(req);
  if (session?.role === 'dm' && typeof rawPin === 'string' && rawPin.trim() && !session.dmUnlocked?.includes(id)) {
    // Chi imposta il PIN ha la campagna già sbloccata nella propria sessione.
    issueSession(req, res, { ...session, dmUnlocked: [...(session.dmUnlocked ?? []), id] });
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
  tvInviteByCampaign.delete(id);
  res.json({ ok: true, campaigns: lobbyCampaignsFor(req) });
});

// --- Audio Library & Upload ---
app.get('/api/audio/library', (_req, res) => {
  res.json(scanAudioLibrary());
});

app.post('/api/audio/upload', audioUpload, (req, res) => {
  if (!checkMultipartIds(req, res)) return;
  const category = req.body?.category;
  const slot = req.body?.slot;
  // Categoria da un elenco fisso, slot con un modello rigido: niente punti né separatori di percorso.
  if (!isAudioCategory(category) || !isSafeSlotName(slot) || !req.file) {
    res.status(400).json({ error: ht(req, 'err.invalidAudioUpload') });
    return;
  }
  // Tipo ed estensione dal contenuto, non dal nome del file inviato (A5).
  const detected = detectAudioType(req.file.buffer);
  if (!detected) {
    res.status(415).json({ error: ht(req, 'err.audioUnsupported'), code: 'unsupported_type' });
    return;
  }
  const dir = path.join(config.audioDir, category);
  fs.mkdirSync(dir, { recursive: true });
  const ext = detected.ext;
  const sameSlot = fs.readdirSync(dir).filter((f) => path.basename(f, path.extname(f)) === slot);
  // Quota totale dei file caricati (B3): il file dello stesso slot viene sostituito, quindi non conta.
  const freed = sameSlot.reduce((sum, f) => {
    try {
      return sum + fs.statSync(path.join(dir, f)).size;
    } catch {
      return sum;
    }
  }, 0);
  if (uploadsQuotaExceeded(req, res, req.file.size, freed)) return;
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
  const category = req.params.category;
  const slot = req.params.slot;
  if (!isAudioCategory(category) || !isSafeSlotName(slot)) {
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
  if (overlay && overlay.imageUrl && !isLocalMediaUrl(overlay.imageUrl)) {
    res.status(400).json({ error: ht(req, 'err.overlayImageNotLocal') });
    return;
  }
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
  if (!getCampaign(campaignId)) {
    res.status(404).json({ error: ht(req, 'err.campaignNotFound') });
    return;
  }
  if (!(await passPinLimiter('campaign', req, res))) return;
  const ok = verifyCampaignDmPin(campaignId, pin);
  if (ok) recordPinSuccess('campaign', clientIp(req));
  else recordPinFailure('campaign', clientIp(req));
  const session = getSession(req);
  if (ok && session?.role === 'dm' && campaignHasOwnDmPin(campaignId) && !session.dmUnlocked?.includes(campaignId)) {
    // Sblocco memorizzato nella sessione DM (stessa scadenza).
    issueSession(req, res, { ...session, dmUnlocked: [...(session.dmUnlocked ?? []), campaignId] });
  }
  res.json({ ok });
}));

app.post('/api/campaigns/:id/join-code/regenerate', (req, res) => {
  const campaignId = Number(req.params.id);
  const joinCode = regenerateCampaignJoinCode(campaignId);
  if (!joinCode) {
    res.status(404).json({ error: ht(req, 'err.campaignNotFound') });
    return;
  }
  // Le sessioni già aperte restano valide: cambia solo il codice per i nuovi ingressi.
  io.to(`campaign:${campaignId}:dm`).emit('state:invalidate', { campaignId });
  refreshTvInviteCode(campaignId, joinCode);
  res.json({ joinCode });
});

/** QR d'invito sulla TV: dopo un codice nuovo mostra subito il link aggiornato. */
function refreshTvInviteCode(campaignId: number, joinCode: string): void {
  const shown = tvInviteByCampaign.get(campaignId);
  if (!shown) return;
  tvInviteByCampaign.set(campaignId, { ...shown, url: buildInviteUrl(shown.baseUrl, campaignId, joinCode) });
  emitTvInvite(campaignId);
}

// --- Inviti: QR code del link d'invito, proiezione sulla TV, ingresso senza codice dalla rete di casa ---

/** QR d'invito mostrato sulla TV (solo in memoria, come gli overlay). */
interface TvInvite {
  baseUrl: string;
  url: string;
  title: string;
}
const tvInviteByCampaign = new Map<number, TvInvite>();

/** Link d'invito per i giocatori (stesso formato del pannello «Accesso al tavolo»). */
function buildInviteUrl(baseUrl: string, campaignId: number, joinCode: string): string {
  return `${baseUrl}/?campaign=${campaignId}&code=${encodeURIComponent(joinCode)}`;
}

/**
 * Indirizzo di casa per il QR di una TV `lan`: quello scelto dal DM se è di casa, altrimenti il primo
 * di INVITE_BASE_URLS di casa, altrimenti l'indirizzo con cui la TV stessa raggiunge il server dalla
 * rete di casa (Host già controllato all'apertura del socket). Mai l'indirizzo Tailscale o pubblico.
 */
function homeInviteBase(chosenBase: string, tvHost: string | string[] | undefined): string | null {
  try {
    if (inviteUrlKind(new URL(chosenBase).hostname) === 'home') return chosenBase;
  } catch {
    // indirizzo non valido: si passa alle alternative
  }
  const home = inviteBaseUrls.find((u) => u.kind === 'home');
  if (home) return home.url;
  // Host della TV: solo un nome ammesso e non loopback (un link a localhost non serve ai giocatori).
  const hostname = typeof tvHost === 'string' ? hostnameOf(tvHost) : null;
  const usable = hostname !== null && !LOCAL_HOSTNAMES.includes(hostname) && !isLoopbackAddress(hostname);
  if (typeof tvHost === 'string' && usable && lanHostAllowed(tvHost, undefined, lanHostnames)) {
    return `http://${tvHost.trim().toLowerCase().replace(/\.(:\d+)?$/, '$1')}`;
  }
  return null;
}

/**
 * QR per una TV. Una TV entrata dalla rete di casa senza codice (sessione `lan`) non riceve mai il codice
 * d'accesso: le arriva il link semplice della campagna su un indirizzo di casa, valido solo finché la
 * campagna è aperta in casa. Le TV entrate con il codice ricevono il link con il codice, come prima.
 */
function tvInvitePayload(campaignId: number, socket: { data: { session?: SessionPayload }; request: http.IncomingMessage }) {
  const invite = tvInviteByCampaign.get(campaignId);
  if (!invite) return { invite: null };
  if (socket.data.session?.kind !== 'lan') return { invite: { url: invite.url, title: invite.title } };
  const base = homeInviteBase(invite.baseUrl, socket.request.headers.host);
  if (!base) return { invite: null };
  return { invite: { url: `${base}/?campaign=${campaignId}`, title: invite.title, homeNetwork: true } };
}

/** Il QR d'invito va solo ai socket nella stanza TV della campagna (non ai giocatori), uno per uno. */
function emitTvInvite(campaignId: number): void {
  const room = `campaign:${campaignId}:tv`;
  for (const s of io.of('/').sockets.values()) {
    if (s.rooms.has(room)) s.emit('tv:invite_qr', tvInvitePayload(campaignId, s));
  }
}

/**
 * Indirizzo di base scelto dal DM per il QR: uno di INVITE_BASE_URLS, oppure l'origine che il DM sta
 * usando (stesso host e porta della richiesta). Null se non ammesso: la TV non mostra mai un URL qualsiasi.
 */
function acceptedInviteBase(req: express.Request, raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.length > 300) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if ((url.protocol !== 'http:' && url.protocol !== 'https:') || url.username || url.password) return null;
  if (url.pathname !== '/' || url.search || url.hash) return null;
  const origin = url.origin;
  if (inviteBaseUrls.some((u) => u.url === origin)) return origin;
  const hosts = requestHosts(req.headers, req.socket.remoteAddress).map((h) => h.trim().toLowerCase());
  return hosts.includes(url.host.toLowerCase()) ? origin : null;
}

// Dati d'invito per il pannello del DM (solo DM: contiene il codice di accesso).
app.get('/api/campaigns/:id/invite', (req, res) => {
  const campaignId = Number(req.params.id);
  const joinCode = getCampaignJoinCode(campaignId);
  if (!joinCode) {
    res.status(404).json({ error: ht(req, 'err.campaignNotFound') });
    return;
  }
  res.json({
    joinCode,
    baseUrls: inviteBaseUrls.map((u) => ({ url: u.url, kind: u.kind })),
    lan: { configured: trustedLanCidrs.length > 0, enabled: getCampaignLanJoin(campaignId) },
    tvInvite: tvInviteByCampaign.has(campaignId),
  });
});

// Mostra o nasconde sulla TV il QR code del link d'invito dei giocatori.
app.post('/api/campaigns/:id/tv/invite-qr', (req, res) => {
  const campaignId = Number(req.params.id);
  const camp = getCampaign(campaignId);
  const joinCode = getCampaignJoinCode(campaignId);
  if (!camp || !joinCode) {
    res.status(404).json({ error: ht(req, 'err.campaignNotFound') });
    return;
  }
  if (req.body?.show !== true) {
    tvInviteByCampaign.delete(campaignId);
    emitTvInvite(campaignId);
    res.json({ ok: true, tvInvite: false });
    return;
  }
  const baseUrl = acceptedInviteBase(req, req.body?.baseUrl);
  if (!baseUrl) {
    res.status(400).json({ error: ht(req, 'err.inviteBaseNotAllowed'), code: 'invite_base_not_allowed' });
    return;
  }
  tvInviteByCampaign.set(campaignId, {
    baseUrl,
    url: buildInviteUrl(baseUrl, campaignId, joinCode),
    title: camp.title.slice(0, 120),
  });
  emitTvInvite(campaignId);
  res.json({ ok: true, tvInvite: true });
});

/** Chiude i socket delle sessioni `lan` della campagna (opzione spenta dal DM). */
function disconnectLanSockets(campaignId: number): number {
  let closed = 0;
  for (const s of io.of('/').sockets.values()) {
    const sess = s.data.session as SessionPayload | undefined;
    if (!sess || sess.kind !== 'lan' || sess.campaignId !== campaignId) continue;
    s.emit('auth:error', { code: 'session_revoked' });
    s.disconnect(true);
    closed += 1;
  }
  return closed;
}

// «Aperta in casa»: ingresso senza codice dalla rete di casa (spento di default). Spegnerla chiude subito
// le sessioni `lan` della campagna (vengono controllate a ogni richiesta). Con `resetAccess: true`
// (proposto dal pannello del DM) genera anche un codice nuovo e fa uscire tutti i giocatori e le TV.
app.put('/api/campaigns/:id/lan-join', (req, res) => {
  const campaignId = Number(req.params.id);
  const enabled = req.body?.enabled;
  const resetAccess = req.body?.resetAccess;
  if (typeof enabled !== 'boolean' || (resetAccess !== undefined && typeof resetAccess !== 'boolean')) {
    res.status(400).json({ error: ht(req, 'err.badRequest') });
    return;
  }
  if (enabled && resetAccess) {
    res.status(400).json({ error: ht(req, 'err.badRequest') });
    return;
  }
  if (enabled && trustedLanCidrs.length === 0) {
    res.status(400).json({ error: ht(req, 'err.lanNotConfigured'), code: 'lan_not_configured' });
    return;
  }
  if (!setCampaignLanJoin(campaignId, enabled)) {
    res.status(404).json({ error: ht(req, 'err.campaignNotFound') });
    return;
  }
  if (!enabled && resetAccess) {
    const joinCode = regenerateCampaignJoinCode(campaignId);
    const sessionEpoch = bumpCampaignSessionEpoch(campaignId);
    if (!joinCode || sessionEpoch === null) {
      res.status(404).json({ error: ht(req, 'err.campaignNotFound') });
      return;
    }
    const disconnected = disconnectTableSockets(campaignId);
    refreshTvInviteCode(campaignId, joinCode);
    io.to(`campaign:${campaignId}:dm`).emit('state:invalidate', { campaignId });
    res.json({ ok: true, enabled, disconnected, joinCode, sessionEpoch });
    return;
  }
  const disconnected = enabled ? 0 : disconnectLanSockets(campaignId);
  res.json({ ok: true, enabled, disconnected });
});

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
  const session = getSession(req);
  let role: Role;
  let charId: number | null;
  if (session?.role === 'dm') {
    // Solo il DM può scegliere la vista (DM, TV o anteprima giocatore).
    role = req.query.role === 'tv' ? 'tv' : req.query.role === 'player' ? 'player' : 'dm';
    charId = req.query.characterId ? Number(req.query.characterId) : null;
  } else {
    role = session?.role === 'tv' ? 'tv' : 'player';
    charId = session?.role === 'player' ? session.characterId ?? null : null;
  }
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

app.post('/api/locations/:id/map-upload', imageUpload, (req, res) => {
  if (!checkMultipartIds(req, res)) return;
  const locationId = Number(req.params.id);
  if (!req.file) {
    res.status(400).json({ error: ht(req, 'err.imageMissing') });
    return;
  }
  // Solo PNG, JPEG e WebP, riconosciuti dai primi byte; l'estensione la decide il server (A5).
  const detected = detectImageType(req.file.buffer);
  if (!detected) {
    res.status(415).json({ error: ht(req, 'err.imageUnsupported'), code: 'unsupported_type' });
    return;
  }
  const existingCampId = getRowCampaignId('locations', locationId);
  if (existingCampId === null) {
    res.status(404).json({ error: ht(req, 'err.locationNotFound') });
    return;
  }
  if (uploadsQuotaExceeded(req, res, req.file.size)) return;
  pushUndoSnapshot(existingCampId, ct(existingCampId, 'undo.mapUpload'));
  const ext = detected.ext;
  // Suffisso casuale: il nome non si ricava dal luogo e dall'ora (B4).
  const filename = `${withRandomSuffix(`map_upload_${locationId}_${Date.now()}`)}${ext}`;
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
  const session = getSession(req);
  if (session?.role === 'player' && (entityType !== 'pc' || entityId !== session.characterId)) {
    // Un giocatore può generare solo il ritratto del proprio personaggio.
    sendAuthError(req, res, 403, 'err.notYourCharacter', 'not_your_character');
    return;
  }
  if (!passRateLimit(portraitLimiter, 'portrait', req, res, session)) return;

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
  const tokenEntityTable = ENTITY_TYPE_TABLES[String(req.body?.entityType ?? 'monster')];
  if (
    getTableRowCampaignId('locations', locationId) !== campaignId ||
    (tokenEntityTable && !optionalRowInCampaign(tokenEntityTable, req.body?.entityId, campaignId))
  ) {
    res.status(404).json({ error: ht(req, 'err.entityNotFound') });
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
  if (!optionalRowInCampaign('locations', req.body?.locationId, campaignId)) {
    res.status(404).json({ error: ht(req, 'err.locationNotFound') });
    return;
  }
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
  const session = getSession(req);
  // Un giocatore entrato senza personaggio può crearne uno (che diventa il suo); il DM ne crea quanti vuole.
  if (session?.role === 'player' && session.characterId !== undefined) {
    sendAuthError(req, res, 403, 'err.dmOnly', 'dm_only');
    return;
  }
  const name = String(req.body?.name ?? '').trim();
  if (!name) {
    res.status(400).json({ error: ht(req, 'err.nameMissing') });
    return;
  }
  // Tetto ai personaggi creati da giocatori e TV (conto per campagna, non per posto): il DM non ha limiti.
  if (!passRateLimit(characterLimiter, 'character', req, res, session)) return;
  const body = session?.role === 'dm' ? req.body : { ...req.body, secrets: undefined };
  pushUndoSnapshot(campaignId, ct(campaignId, 'undo.newPc', { name }));
  const character = createCharacter(campaignId, body);
  if (session?.role === 'player') {
    issueSession(req, res, { ...session, characterId: character.id });
  }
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
  const session = getSession(req);
  let patch = (req.body ?? {}) as Record<string, unknown>;
  if (session?.role === 'player') {
    if (session.characterId !== id) {
      sendAuthError(req, res, 403, 'err.notYourCharacter', 'not_your_character');
      return;
    }
    // Solo i campi della scheda che la UI del giocatore modifica (niente segreti né condizioni).
    patch = Object.fromEntries(
      PLAYER_EDITABLE_CHARACTER_FIELDS.filter((k) => k in patch).map((k) => [k, patch[k]])
    );
  }
  const existingCampId = getRowCampaignId('characters', id);
  if (existingCampId !== null) pushUndoSnapshot(existingCampId, ct(existingCampId, 'undo.pcEdit'));
  const updated = updateCharacter(id, patch);
  if (!updated) {
    res.status(404).json({ error: ht(req, 'err.characterNotFound') });
    return;
  }
  io.to(`campaign:${updated.campaignId}`).emit('state:invalidate', { campaignId: updated.campaignId });
  res.json({ character: updated });
});

app.post('/api/characters/:id/rest', (req, res) => {
  const id = Number(req.params.id);
  const restSession = getSession(req);
  if (restSession?.role === 'player' && restSession.characterId !== id) {
    sendAuthError(req, res, 403, 'err.notYourCharacter', 'not_your_character');
    return;
  }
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
  if (locationId !== null && getTableRowCampaignId('locations', locationId) !== campaignId) {
    res.status(404).json({ error: ht(req, 'err.locationNotFound') });
    return;
  }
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

/** Chiude i socket giocatore/TV della campagna (dopo una revoca delle sessioni). */
function disconnectTableSockets(campaignId: number): number {
  let closed = 0;
  for (const s of io.of('/').sockets.values()) {
    const sess = s.data.session as SessionPayload | undefined;
    if (!sess || sess.role === 'dm' || sess.campaignId !== campaignId) continue;
    s.emit('auth:error', { code: 'session_revoked' });
    s.disconnect(true);
    closed += 1;
  }
  return closed;
}

// «Fai uscire tutti»: le sessioni giocatore/TV della campagna non valgono più (B3). Il DM resta dentro.
app.post('/api/campaigns/:id/sessions/revoke', (req, res) => {
  const campaignId = Number(req.params.id);
  const sessionEpoch = bumpCampaignSessionEpoch(campaignId);
  if (sessionEpoch === null) {
    res.status(404).json({ error: ht(req, 'err.campaignNotFound') });
    return;
  }
  const disconnected = disconnectTableSockets(campaignId);
  res.json({ ok: true, sessionEpoch, disconnected });
});

// Privacy (A8): cancella chat e trascrizioni vocali della campagna. L'audio del microfono non viene
// mai salvato dal server (resta in memoria solo per la trascrizione).
app.post('/api/campaigns/:id/sessions/clear-history', (req, res) => {
  const campaignId = Number(req.params.id);
  if (!getCampaign(campaignId)) {
    res.status(404).json({ error: ht(req, 'err.campaignNotFound') });
    return;
  }
  const deleted = deleteCampaignMessages(campaignId);
  inPersonMicArbiter.clearCampaign(campaignId);
  // Ogni client connesso (DM, giocatori, TV) ricarica lo stato senza i messaggi cancellati.
  io.to(`campaign:${campaignId}`).emit('state:invalidate', { campaignId });
  res.json({ ok: true, deleted });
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
app.post('/api/campaigns/:id/prep/documents', documentIngestLock, docUpload, asyncRoute(async (req, res) => {
  const campaignId = Number(req.params.id);
  const uploadedPath = req.file?.path;
  const ingestToken = res.locals.documentIngestToken as object | undefined;
  // Da qui il blocco lo libera solo questo gestore, alla fine (M1).
  res.locals.documentIngestOwned = true;
  let stagingDir: string | null = null;
  let movedImages: string[] = [];
  try {
    if (ingestToken && documentIngestHolder !== ingestToken) {
      // Blocco liberato prima dell'avvio del gestore (connessione chiusa): ripreso se libero.
      if (documentIngestHolder) {
        res.status(409).json({ error: ht(req, 'err.documentBusy'), code: 'document_busy' });
        return;
      }
      documentIngestHolder = ingestToken;
    }
    if (!checkMultipartIds(req, res)) return;
    let title = String(req.body?.title ?? '').trim();
    const language = getCampaignLanguage(campaignId);
    let filename = tr(language, 'prep.notesFilename');
    let mimeType = 'text/plain';
    let rawText = '';
    let extractedImages: ExtractedDocImage[] = [];
    const textTooLarge = () =>
      res.status(413).json({
        error: ht(req, 'err.documentTextTooLarge', { limit: limitMb(config.maxDocumentTextBytes) }),
        code: 'document_text_too_large',
      });

    if (req.file) {
      if (!uploadedPath) {
        res.status(400).json({ error: ht(req, 'err.documentUnsupported'), code: 'unsupported_type' });
        return;
      }
      filename = req.file.originalname || tr(language, 'prep.manualFilename');
      if (!title) title = path.basename(filename, path.extname(filename));
      // Il tipo lo decide il contenuto (A4); .md resta Markdown solo per l'etichetta salvata.
      const textMimeType = /\.(md|markdown)$/i.test(filename) ? 'text/markdown' : 'text/plain';
      // Analisi in un processo figlio con tempo e memoria limitati (M1); la quota del testo si controlla
      // prima di estrarre le immagini, che restano in una cartella temporanea fino al salvataggio (B3).
      const docTitle = title;
      const parsed = await parseDocumentInChild(uploadedPath, {
        maxTextBytes: config.maxDocumentTextBytes,
        textMimeType,
        timeoutMs: config.docParseTimeoutMs,
        maxRssBytes: config.docParseMaxRssBytes,
        onText: (text) => {
          const chunks = splitIntoChunks(text || tr(language, 'prep.scannedPdf'), docTitle);
          const bytes = chunks.reduce((sum, c) => sum + Buffer.byteLength(c.content, 'utf8'), 0);
          return getCampaignDocumentBytes(campaignId) + bytes <= config.maxCampaignDocumentsBytes;
        },
      });
      if (!parsed.ok) {
        if (parsed.code === 'textTooLarge') {
          textTooLarge();
        } else if (parsed.code === 'aborted') {
          res.status(413).json({
            error: ht(req, 'err.documentQuota', { limit: limitMb(config.maxCampaignDocumentsBytes) }),
            code: 'document_quota',
          });
        } else if (parsed.code === 'tooHeavy') {
          res.status(413).json({
            error: ht(req, 'err.documentTooHeavy', { limit: limitMb(config.docParseMaxRssBytes) }),
            code: 'document_too_heavy',
          });
        } else if (parsed.code === 'timeout') {
          res.status(422).json({
            error: ht(req, 'err.documentTimeout', { seconds: String(Math.round(config.docParseTimeoutMs / 100) / 10) }),
            code: 'document_timeout',
          });
        } else if (parsed.code === 'unreadable') {
          res.status(422).json({ error: ht(req, 'err.documentUnreadable'), code: 'document_unreadable' });
        } else {
          res.status(415).json({ error: ht(req, 'err.documentUnsupported'), code: 'unsupported_type' });
        }
        return;
      }
      stagingDir = parsed.stagingDir;
      rawText = parsed.text;
      mimeType = parsed.mimeType;
      extractedImages = parsed.images;
      if (!rawText && extractedImages.length > 0) {
        rawText = tr(language, 'prep.scannedPdf');
      }
    } else {
      rawText = String(req.body?.text ?? '').trim();
      if (!title) title = tr(language, 'prep.notesTitle');
      if (Buffer.byteLength(rawText, 'utf8') > config.maxDocumentTextBytes) {
        textTooLarge();
        return;
      }
    }

    if (!rawText) {
      res.status(400).json({
        error: ht(req, 'err.documentEmpty'),
      });
      return;
    }

    const parsedChunks = splitIntoChunks(rawText, title);
    // Quota per campagna sul testo salvato (A4).
    const newBytes = parsedChunks.reduce((sum, c) => sum + Buffer.byteLength(c.content, 'utf8'), 0);
    if (getCampaignDocumentBytes(campaignId) + newBytes > config.maxCampaignDocumentsBytes) {
      res.status(413).json({
        error: ht(req, 'err.documentQuota', { limit: limitMb(config.maxCampaignDocumentsBytes) }),
        code: 'document_quota',
      });
      return;
    }
    if (stagingDir && extractedImages.length > 0) {
      // Quota totale dei file caricati (B3), poi le immagini passano in /generated.
      if (uploadsQuotaExceeded(req, res, stagedImagesBytes(stagingDir, extractedImages))) return;
      movedImages = extractedImages.map((img) => path.join(config.generatedDir, path.basename(img.url)));
      moveStagedImages(stagingDir, extractedImages, config.generatedDir);
    }
    const created = createSourceDocument(
      campaignId,
      { title, filename, mimeType, charCount: rawText.length, extractedImages },
      parsedChunks
    );
    movedImages = [];

    // Calcola embeddings dei primi 25 chunk in background per il Sourcebook RAG
    void (async () => {
      for (const ch of created.chunks.slice(0, 25)) {
        const emb = await embedText(`${ch.chapterTitle}\n${ch.content.slice(0, 1200)}`);
        if (emb) updateSourceChunkEmbedding(ch.id, emb);
      }
    })();

    io.to(`campaign:${campaignId}:dm`).emit('state:invalidate', { campaignId });
    // Nessun testo del documento nella risposta: solo id, titoli, dimensioni e conteggi (A4).
    res.json({
      document: created.document,
      chunks: created.chunks.map((c) => ({
        id: c.id,
        chunkIndex: c.chunkIndex,
        chapterTitle: c.chapterTitle,
        charCount: c.content.length,
      })),
    });
  } catch (err) {
    console.error('[PrepUpload] Errore caricamento documento:', err);
    if (!res.headersSent) res.status(500).json({ error: ht(req, 'err.documentIngest') });
  } finally {
    // Immagini spostate ma documento non salvato: niente file orfani (B3).
    for (const file of movedImages) fs.rmSync(file, { force: true });
    removeStagingDir(stagingDir);
    if (uploadedPath) {
      try {
        fs.rmSync(uploadedPath, { force: true });
      } catch (rmErr) {
        console.warn('[PrepUpload] File temporaneo non rimosso:', rmErr);
      }
    }
    releaseDocumentIngest(ingestToken);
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
    if (!chunk || chunk.campaignId !== campaignId) {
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
    const { bundle, usedFallback, usedTier } = await runCancellablePrepRequest(campaignId, res, () =>
      extractPrepBundle(campaignId, title, text, targetLanguage)
    );
    res.json({ bundle, usedFallback, usedTier });
  } catch (err) {
    if (isGpuWaitError(err)) {
      if (!res.headersSent && !res.writableEnded) {
        res.status(err instanceof GpuWaitTimeoutError ? 503 : 409).json({ error: gpuWaitErrorMessage(reqLang(req), err) });
      }
      return;
    }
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
    const result = await runCancellablePrepRequest(chunk.campaignId, res, () =>
      translateSourceChunk(chunk.chapterTitle, chunk.content, targetLanguage, language)
    );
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
    if (isGpuWaitError(err)) {
      if (!res.headersSent && !res.writableEnded) {
        res.status(err instanceof GpuWaitTimeoutError ? 503 : 409).json({ error: gpuWaitErrorMessage(reqLang(req), err) });
      }
      return;
    }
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
  if (sourceDocId !== null && getSourceDocumentById(sourceDocId)?.campaignId !== campaignId) {
    res.status(404).json({ error: ht(req, 'err.sourceDocNotFound') });
    return;
  }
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

  const batch = registerPrepBatch(campaignId);
  let labelBeforeWait: string | null = null;
  const onGpuWait = (info: GpuWaitInfo) => {
    if (state.finished) return;
    if (info.waiting) {
      if (labelBeforeWait === null) labelBeforeWait = state.currentLabel;
      state.currentLabel = gpuWaitLabel(language, info);
      state.gpuWaitSeconds = Math.round(info.elapsedMs / 1000);
    } else {
      if (labelBeforeWait !== null) state.currentLabel = labelBeforeWait;
      labelBeforeWait = null;
      delete state.gpuWaitSeconds;
    }
    emitAutoProgress(campaignId, state);
  };
  const throwIfCancelled = () => {
    if (batch.signal.aborted) throw new GpuWaitCancelledError();
  };

  void runWithGpuBatchContext({ signal: batch.signal, onWait: onGpuWait }, async () => {
    const allCreatedLocIds: number[] = [];
    let fallbackVisuals = 0;
    try {
      for (let i = 0; i < selected.length; i++) {
        throwIfCancelled();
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
            throwIfCancelled();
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
      delete state.gpuWaitSeconds;
      if (isGpuWaitError(err)) {
        // Attesa del nodo GPU scaduta (GPU_BATCH_MAX_WAIT_MIN) o batch annullato dal DM.
        state.step = 'error';
        state.finished = true;
        state.currentLabel = gpuWaitErrorMessage(language, err);
        state.error = state.currentLabel;
        if (err instanceof GpuWaitCancelledError) state.cancelled = true;
        emitAutoProgress(campaignId, state);
        io.to(`campaign:${campaignId}`).emit('state:invalidate', { campaignId });
        return;
      }
      console.error('[PrepAutoSetup] Errore pipeline:', err);
      state.step = 'error';
      state.finished = true;
      state.currentLabel = tr(language, 'prep.autoErrorLabel');
      state.error = err instanceof Error ? err.message : tr(language, 'prep.autoError');
      emitAutoProgress(campaignId, state);
    }
  }).finally(batch.done);
});

app.post('/api/campaigns/:id/prep/cancel', (req, res) => {
  const campaignId = Number(req.params.id);
  const controllers = prepBatchControllers.get(campaignId);
  const cancelled = controllers?.size ?? 0;
  controllers?.forEach((c) => c.abort());
  prepBatchControllers.delete(campaignId);
  res.json({ cancelled });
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
  if (!m || !camp || m.campaignId !== campaignId) {
    res.status(404).json({ error: ht(req, 'err.monsterOrCampaignNotFound') });
    return;
  }
  if (!optionalRowInCampaign('locations', req.body?.locationId, campaignId)) {
    res.status(404).json({ error: ht(req, 'err.locationNotFound') });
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

app.post('/api/campaigns/:id/prep/beats/:beatId/activate', (req, res) => {
  const campaignId = Number(req.params.id);
  pushUndoSnapshot(campaignId, ct(campaignId, 'undo.beatActivated'));
  const beat = activateSessionBeat(campaignId, Number(req.params.beatId));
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
  const batch = registerPrepBatch(campaignId);
  let currentLabel = '';
  const emitBatch = (label: string, finished: boolean, waitingSeconds?: number) => {
    io.to(`campaign:${campaignId}:dm`).emit('prep:batch_progress', {
      done,
      total: jobs.length,
      currentLabel: label,
      finished,
      ...(waitingSeconds !== undefined ? { waitingSeconds } : {}),
    });
  };
  const onGpuWait = (info: GpuWaitInfo) => {
    if (info.waiting) emitBatch(gpuWaitLabel(language, info), false, Math.round(info.elapsedMs / 1000));
    else emitBatch(currentLabel, false);
  };

  try {
    await runWithGpuBatchContext({ signal: batch.signal, onWait: onGpuWait }, async () => {
      for (const job of jobs) {
        if (batch.signal.aborted) throw new GpuWaitCancelledError();
        currentLabel = job.label;
        emitBatch(currentLabel, false);
        await job.run();
        done += 1;
        io.to(`campaign:${campaignId}`).emit('state:invalidate', { campaignId });
      }
    });
  } catch (err) {
    if (!isGpuWaitError(err)) throw err;
    // Attesa del nodo GPU scaduta o batch annullato dal DM: nessun lavoro procede sulla GPU occupata.
    const message = gpuWaitErrorMessage(language, err);
    emitBatch(message, true);
    io.to(`campaign:${campaignId}`).emit('state:invalidate', { campaignId });
    res.status(err instanceof GpuWaitTimeoutError ? 503 : 409).json({
      error: gpuWaitErrorMessage(reqLang(req), err),
      cancelled: err instanceof GpuWaitCancelledError,
      queued: jobs.length,
      generated: done,
      fallbackCount,
    });
    return;
  } finally {
    batch.done();
  }

  emitBatch(tr(language, 'prep.batchDone'), true);

  res.json({ queued: jobs.length, generated: done, fallbackCount });
}));

// --- Speech-to-Text ---
app.post('/api/stt/transcribe', sttUpload, asyncRoute(async (req, res) => {
  const session = getSession(req);
  const isDm = session?.role === 'dm';
  // Giocatore: campagna, ruolo, personaggio e nome dalla sessione. DM: dal modulo, con lo sblocco della campagna.
  // Il corpo multipart arriva dopo il middleware: qui la stessa forma canonica degli id (B1-bis).
  const rawSttCharacterId = req.body?.characterId;
  const badSttField = !isDm
    ? null
    : req.body?.campaignId !== undefined && !isCanonicalId(req.body.campaignId)
      ? 'body.campaignId'
      : rawSttCharacterId !== undefined && rawSttCharacterId !== '' && !isCanonicalId(rawSttCharacterId)
        ? 'body.characterId'
        : null;
  if (badSttField) {
    res.status(400).json({ error: ht(req, 'err.invalidId', { field: badSttField }), code: 'invalid_id' });
    return;
  }
  const campaignId = isDm ? Number(req.body?.campaignId ?? 1) : Number(session?.campaignId);
  if (isDm && !dmCampaignUnlocked(session, campaignId)) {
    sendAuthError(req, res, 403, 'err.campaignLocked', 'campaign_locked');
    return;
  }
  const language = getCampaignLanguage(campaignId);
  const ownPc = !isDm && session?.characterId ? getCharacterBrief(session.characterId) : null;
  const speakerName = isDm
    ? String(req.body?.speakerName ?? tr(language, 'pc.defaultPlayer'))
    : ownPc?.name ?? tr(language, 'pc.defaultPlayer');
  const senderRole: Role = isDm && req.body?.role === 'dm' ? 'dm' : 'player';
  const characterId = isDm ? (req.body?.characterId ? Number(req.body.characterId) : null) : ownPc?.id ?? null;
  if (isDm && characterId !== null && getCharacterBrief(characterId)?.campaignId !== campaignId) {
    // Personaggio di un'altra campagna (o inesistente): non si attribuisce il messaggio (B1).
    sendAuthError(req, res, 403, 'err.entityOtherCampaign', 'entity_other_campaign');
    return;
  }
  const deviceId = String(req.body?.deviceId ?? `${senderRole}-${speakerName}`);
  const startedAt = Number(req.body?.startedAt ?? 0);
  const endedAt = Number(req.body?.endedAt ?? 0);
  const rmsDb = Number(req.body?.rmsDb ?? -60);
  const peakDb = Number(req.body?.peakDb ?? rmsDb);

  if (!req.file) {
    res.status(400).json({ error: ht(req, 'err.audioFileMissing') });
    return;
  }
  // Registrazione del browser (MediaRecorder: webm/ogg/mp4) o WAV: tipo dai primi byte, non dal nome.
  const sttAudio = detectAudioType(req.file.buffer);
  if (!sttAudio) {
    res.status(415).json({ error: ht(req, 'err.sttAudioUnsupported'), code: 'unsupported_type' });
    return;
  }
  if (!passRateLimit(sttLimiter, 'stt', req, res, session)) return;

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
    `speech${sttAudio.ext}`,
    sttAudio.mime,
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
      const limit = Number(res.locals.uploadLimitBytes) || 0;
      res.status(413).json({ error: ht(req, 'err.fileTooLarge', { limit: limitMb(limit) }), code: 'file_too_large' });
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
    if (req.path.startsWith('/api') || req.path.startsWith('/socket.io') || req.path.startsWith('/generated') || req.path.startsWith('/audio/')) {
      next();
      return;
    }
    res.sendFile(path.join(config.clientDistDir, 'index.html'));
  });
}

// --- Socket.IO Realtime ---
const presenceByCampaign = new Map<number, Map<string, { displayName: string; role: Role; characterId: number | null }>>();

// Connessione socket solo con un cookie di sessione valido nel handshake.
io.use((socket, next) => {
  // Le sessioni `lan` valgono solo se anche questa connessione arriva direttamente dalla rete di casa.
  const session = verifySessionCookie(socket.request.headers.cookie, {
    headers: socket.request.headers,
    remoteAddress: socket.request.socket.remoteAddress,
  });
  if (!session) {
    next(new Error('unauthorized'));
    return;
  }
  socket.data.session = session;
  next();
});

/** Stato di un socket dopo room:join: ruolo e personaggio decisi dal server. */
interface SocketSeat {
  campaignId: number;
  role: Role;
  characterId: number | null;
  displayName: string;
}

io.on('connection', (socket) => {
  let joinedCampaignId: number | null = null;
  const session = socket.data.session as SessionPayload;
  let seat: SocketSeat | null = null;

  /** True se il socket siede a questo tavolo (room:join fatto per questa campagna). */
  const atTable = (campaignId: number) => seat !== null && seat.campaignId === campaignId;
  /** True se il socket è il DM di questa campagna (sessione DM + stanza DM, che richiede lo sblocco). */
  const isDmOf = (campaignId: number) => session.role === 'dm' && socket.rooms.has(`campaign:${campaignId}:dm`);
  /** Gestore di un evento solo DM: ignorato (con una riga di log) se il socket non è il DM della campagna. */
  const dmOnly = <T extends { campaignId: number }>(event: string, fn: (payload: T) => unknown) =>
    (payload: T) => {
      if (!isDmOf(payload.campaignId)) {
        console.warn(`[Socket] '${event}' da ${socket.id} ignorato: solo DM`);
        return;
      }
      return fn(payload);
    };

  onSocket(
    socket,
    'room:join',
    roomJoinSchema,
    (payload) => {
      const campaignId = Number(payload.campaignId);
      const camp = getCampaign(campaignId);
      if (!camp) return;
      let role: Role;
      let characterId: number | null;
      let displayName: string;
      if (session.role === 'dm') {
        // Il DM può aprire la propria cabina, la TV o l'anteprima giocatore di qualsiasi campagna sbloccata:
        // in una campagna con PIN proprio non sbloccata non entra in nessun ruolo (niente sbirciate da player/TV).
        role = payload.role === 'dm' ? 'dm' : payload.role === 'tv' ? 'tv' : 'player';
        if (!dmCampaignUnlocked(session, campaignId)) {
          socket.emit('auth:error', { code: 'campaign_locked' });
          return;
        }
        const pc = payload.characterId ? getCharacterBrief(payload.characterId) : null;
        characterId = pc && pc.campaignId === campaignId ? pc.id : null;
        displayName = payload.displayName || '';
      } else {
        // Giocatore/TV: ruolo, campagna e personaggio dalla sessione; il ruolo dichiarato viene ignorato.
        if (session.campaignId !== campaignId) {
          socket.emit('auth:error', { code: 'other_campaign' });
          return;
        }
        role = session.role;
        const pc = session.role === 'player' && session.characterId ? getCharacterBrief(session.characterId) : null;
        characterId = pc && pc.campaignId === campaignId ? pc.id : null;
        displayName = pc?.name ?? '';
      }
      if (joinedCampaignId !== null && joinedCampaignId !== campaignId) {
        // Cambio di tavolo: esce dalle stanze della campagna precedente.
        for (const room of Array.from(socket.rooms)) {
          if (room.startsWith(`campaign:${joinedCampaignId}`)) socket.leave(room);
        }
        presenceByCampaign.get(joinedCampaignId)?.delete(socket.id);
      }
      joinedCampaignId = campaignId;
      seat = {
        campaignId,
        role,
        characterId,
        displayName:
          displayName ||
          ct(campaignId, role === 'dm' ? 'presence.dm' : role === 'tv' ? 'presence.tv' : 'presence.player'),
      };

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
      for (const room of Array.from(socket.rooms)) {
        if (room.startsWith(`campaign:${campaignId}:char:`)) socket.leave(room);
      }
      if (characterId) {
        socket.join(`campaign:${campaignId}:char:${characterId}`);
      }

      if (!presenceByCampaign.has(campaignId)) {
        presenceByCampaign.set(campaignId, new Map());
      }
      presenceByCampaign.get(campaignId)!.set(socket.id, {
        displayName: seat.displayName,
        role,
        characterId,
      });

      io.to(`campaign:${campaignId}`).emit(
        'room:presence',
        Array.from(presenceByCampaign.get(campaignId)!.values())
      );
      socket.emit('gpu:status', gpuArbiter.getStatusInfo());

      const activeOverlay = tvOverlayByCampaign.get(campaignId) ?? null;
      if (activeOverlay) {
        socket.emit('tv:overlay', { overlay: activeOverlay });
      }
      if (role === 'tv' && tvInviteByCampaign.has(campaignId)) {
        socket.emit('tv:invite_qr', tvInvitePayload(campaignId, socket));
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
      if (!content || !seat || !atTable(campaignId) || seat.role === 'tv') return;
      // Mittente deciso dal server: ruolo, nome e personaggio vengono dal posto al tavolo, non dal payload.
      const senderRole: Role = seat.role;
      const senderName = senderRole === 'dm' ? payload.senderName?.trim() || seat.displayName : seat.displayName;
      const senderCharacterId = seat.characterId;

      const dice = parseDiceCommand(content, getCampaignLanguage(campaignId));
      if (dice) {
        const isSecretDm = dice.isSecret && senderRole === 'dm';
        const msg = addMessage({
          campaignId,
          senderName,
          senderRole,
          characterId: senderCharacterId,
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
          senderName,
          senderRole,
          characterId: senderCharacterId,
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
        if (senderCharacterId) recipients.add(`campaign:${campaignId}:char:${senderCharacterId}`);
        for (const r of recipients) io.to(r).emit('chat:message', msg);
        if (senderRole !== 'dm' && !senderCharacterId) {
          socket.emit('chat:message', msg);
        }
        return;
      }

      const msg = addMessage({
        campaignId,
        senderName,
        senderRole,
        characterId: senderCharacterId,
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
      if (!seat || !atTable(payload.campaignId) || seat.role === 'tv') return;
      const out =
        seat.role === 'dm'
          ? payload
          : { ...payload, characterId: seat.characterId, displayName: seat.displayName };
      io.to(`campaign:${payload.campaignId}`).emit('voice:speaking', out);
    }
  );

  onSocket(
    socket,
    'audio:dm_override',
    audioDmOverrideSchema,
    dmOnly('audio:dm_override', (payload) => {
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
    })
  );

  onSocket(socket, 'audio:spatial_send', audioSpatialSendSchema, dmOnly('audio:spatial_send', async (payload) => {
    await dispatchSpatialAudioCue({ ...payload, id: payload.id ?? '' } as SpatialAudioCue);
  }));

  onSocket(
    socket,
    'tv:overlay_set',
    tvOverlaySetSchema,
    dmOnly('tv:overlay_set', (payload) => {
      if (payload.overlay?.imageUrl && !isLocalMediaUrl(payload.overlay.imageUrl)) {
        console.warn(`[Socket] 'tv:overlay_set' da ${socket.id} ignorato: immagine non locale`);
        return;
      }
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
    })
  );

  onSocket(socket, 'tv:overlay_clear', campaignOnlySchema, dmOnly('tv:overlay_clear', (payload) => {
    tvOverlayByCampaign.set(payload.campaignId, null);
    io.to(`campaign:${payload.campaignId}`).emit('tv:overlay', { overlay: null });
  }));

  onSocket(socket, 'tension:set', tensionSetSchema, dmOnly('tension:set', (payload) => {
    const next = updateTension(payload.campaignId, Number(payload.tension), false);
    io.to(`campaign:${payload.campaignId}`).emit('tension:updated', { tension: next });
  }));

  onSocket(socket, 'stage:mode', stageModeSchema, dmOnly('stage:mode', (payload) => {
    const camp = setStageMode(payload.campaignId, payload.stageMode);
    if (camp) {
      io.to(`campaign:${payload.campaignId}`).emit('stage:mode_updated', { stageMode: camp.stageMode });
    }
  }));

  onSocket(socket, 'map:token_move', tokenMoveSchema, (payload) => {
    const tokenId = Number(payload.tokenId);
    const token = getMapToken(tokenId);
    if (!token || token.campaignId !== payload.campaignId || !seat || !atTable(payload.campaignId)) return;
    // DM: qualsiasi token. Giocatore: solo il token del proprio personaggio.
    const allowed = isDmOf(payload.campaignId)
      ? true
      : seat.role === 'player' &&
        session.role === 'player' &&
        token.entityType === 'pc' &&
        seat.characterId !== null &&
        token.entityId === seat.characterId;
    if (!allowed) {
      console.warn(`[Socket] 'map:token_move' da ${socket.id} ignorato: token non consentito`);
      return;
    }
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
    dmOnly('map:fog_update', (payload) => {
      if (getRowCampaignId('locations', Number(payload.locationId)) !== payload.campaignId) return;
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
    })
  );

  onSocket(
    socket,
    'map:ping',
    mapPingSchema,
    (payload) => {
      if (!seat || !atTable(payload.campaignId) || seat.role === 'tv') return;
      const senderName = seat.role === 'dm' ? payload.senderName : seat.displayName;
      io.to(`campaign:${payload.campaignId}`).emit('map:ping', {
        locationId: payload.locationId,
        x: payload.x,
        y: payload.y,
        color: payload.color ?? '#f59e0b',
        senderName: senderName ?? ct(payload.campaignId, 'map.pingSender'),
        ts: Date.now(),
      });
    }
  );

  onSocket(socket, 'map:aoe_update', aoeUpdateSchema, dmOnly('map:aoe_update', (payload) => {
    io.to(`campaign:${payload.campaignId}`).emit('map:aoe_updated', payload.aoe);
  }));

  onSocket(
    socket,
    'director:play_whisper',
    playWhisperSchema,
    dmOnly('director:play_whisper', (payload) => {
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
    })
  );

  onSocket(socket, 'recap:present', recapPresentSchema, dmOnly('recap:present', (payload) => {
    io.to(`campaign:${payload.campaignId}`).emit('recap:show', payload.recap);
  }));

  onSocket(socket, 'recap:dismiss', campaignOnlySchema, dmOnly('recap:dismiss', (payload) => {
    io.to(`campaign:${payload.campaignId}`).emit('recap:hide');
  }));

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

// Verifica di coerenza: ogni route /api registrata deve avere una regola esplicita in server/authz.ts.
{
  const known = new Set(ROUTE_POLICIES.map((p) => `${p.method} ${normalizeRoutePath(p.path)}`));
  const stack = (app as unknown as { _router?: { stack: Array<{ route?: { path: unknown; methods: Record<string, boolean> } }> } })
    ._router?.stack ?? [];
  for (const layer of stack) {
    const route = layer.route;
    if (!route || typeof route.path !== 'string' || !route.path.startsWith('/api')) continue;
    for (const method of Object.keys(route.methods)) {
      const key = `${method.toUpperCase()} ${normalizeRoutePath(route.path)}`;
      if (!known.has(key)) console.warn(`[Auth] Route senza regola esplicita (solo DM): ${key}`);
    }
  }
}

function describeListenAddress(addr: string | net.AddressInfo | null): string {
  return addr && typeof addr === 'object'
    ? addr.address === '::' || addr.address === '0.0.0.0'
      ? `http://${addr.family === 'IPv6' ? '[::]' : '0.0.0.0'}:${addr.port} (tutte le interfacce)`
      : `http://${addr.family === 'IPv6' ? `[${addr.address}]` : addr.address}:${addr.port}`
    : `porta ${config.port}`;
}
const onListening = () => {
  console.log(`[Living Table] Server in ascolto su ${describeListenAddress(server.address())}`);
};
const [primaryHost, ...extraHosts] = listenHosts;
if (primaryHost) server.listen(config.port, primaryHost, onListening);
else server.listen(config.port, onListening);
// HOST con più indirizzi (es. loopback per il proxy locale + IP della rete di casa): ogni indirizzo in più
// ha un listener TCP che passa le connessioni allo stesso server HTTP (stesse route, stesso Socket.IO, e
// req.socket.remoteAddress resta quello reale del client).
for (const extraHost of extraHosts) {
  const listener = net.createServer((conn) => server.emit('connection', conn));
  listener.on('error', (err) => {
    console.error(`[Living Table] Cannot listen on ${extraHost}:${config.port}: ${err.message}`);
    process.exit(1);
  });
  listener.listen(config.port, extraHost, () => {
    console.log(`[Living Table] Server in ascolto su ${describeListenAddress(listener.address())}`);
  });
  server.on('close', () => listener.close());
}
