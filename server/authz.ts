// Tabella delle autorizzazioni HTTP: ogni route registrata in server/index.ts deve comparire qui.
// Una route non presente nella tabella richiede una sessione DM (default sicuro).
//
// Livelli di accesso:
// - public:  nessuna sessione richiesta
// - session: qualsiasi sessione valida (DM, giocatore, TV)
// - member:  DM, oppure giocatore/TV della stessa campagna
// - table:   DM, oppure giocatore della stessa campagna (controlli fini nel gestore: solo il proprio personaggio)
// - dm:      solo DM (più lo sblocco del PIN di campagna, se la campagna ne ha uno)

export type Access = 'public' | 'session' | 'member' | 'table' | 'dm';

/** Tabelle con colonna campaign_id usate per risalire alla campagna da un id di entità. */
export type CampaignTable =
  | 'characters'
  | 'npcs'
  | 'locations'
  | 'map_tokens'
  | 'sacred_rails'
  | 'plot_threads'
  | 'pending_proposals'
  | 'combat_entries'
  | 'campaign_monsters'
  | 'campaign_items'
  | 'entity_relations'
  | 'session_plans'
  | 'source_documents'
  | 'source_chunks';

/** Da dove si ricava la campagna toccata dalla richiesta. */
export type CampaignSource =
  | { from: 'param'; index: number }
  | { from: 'row'; table: CampaignTable; index: number }
  | { from: 'body' };

export interface RoutePolicy {
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  path: string;
  access: Access;
  campaign?: CampaignSource;
  /** Non richiede lo sblocco del PIN di campagna (la route che lo sblocca). */
  skipUnlock?: boolean;
}

/** Primo parametro del percorso (`:id` di /api/campaigns/:id/...). */
const C: CampaignSource = { from: 'param', index: 0 };
const row = (table: CampaignTable): CampaignSource => ({ from: 'row', table, index: 0 });

export const ROUTE_POLICIES: RoutePolicy[] = [
  // --- Pubbliche (Lobby e autenticazione) ---
  { method: 'GET', path: '/api/health', access: 'public' },
  { method: 'GET', path: '/api/campaigns', access: 'public' },
  { method: 'GET', path: '/api/lobby/portraits/:characterId', access: 'public' },
  { method: 'POST', path: '/api/auth/dm', access: 'public' },
  { method: 'POST', path: '/api/auth/join', access: 'public' },
  { method: 'GET', path: '/api/auth/me', access: 'public' },
  { method: 'POST', path: '/api/auth/logout', access: 'public' },

  // --- Qualsiasi sessione ---
  { method: 'GET', path: '/api/ai/settings', access: 'session' },
  { method: 'GET', path: '/api/audio/library', access: 'session' },

  // --- Membri della campagna ---
  { method: 'GET', path: '/api/campaigns/:id/state', access: 'member', campaign: C },

  // --- DM o giocatore della campagna (solo il proprio personaggio) ---
  { method: 'POST', path: '/api/campaigns/:id/characters', access: 'table', campaign: C },
  { method: 'PATCH', path: '/api/characters/:id', access: 'table', campaign: row('characters') },
  { method: 'POST', path: '/api/characters/:id/rest', access: 'table', campaign: row('characters') },
  { method: 'POST', path: '/api/campaigns/:id/visuals/entity', access: 'table', campaign: C },
  // Campagna dal corpo multipart: controllata nel gestore (giocatore = campagna della sessione).
  { method: 'POST', path: '/api/stt/transcribe', access: 'table' },

  // --- Solo DM ---
  { method: 'PUT', path: '/api/ai/settings', access: 'dm' },
  { method: 'POST', path: '/api/ai/settings/test', access: 'dm' },
  { method: 'POST', path: '/api/campaigns', access: 'dm' },
  { method: 'PATCH', path: '/api/campaigns/:id', access: 'dm', campaign: C },
  { method: 'DELETE', path: '/api/campaigns/:id', access: 'dm', campaign: C },
  { method: 'POST', path: '/api/audio/upload', access: 'dm' },
  { method: 'DELETE', path: '/api/audio/:category/:slot', access: 'dm' },
  { method: 'PATCH', path: '/api/campaigns/:id/session-settings', access: 'dm', campaign: C },
  { method: 'POST', path: '/api/campaigns/:id/audio/spatial', access: 'dm', campaign: C },
  { method: 'POST', path: '/api/campaigns/:id/tv/overlay', access: 'dm', campaign: C },
  { method: 'POST', path: '/api/campaigns/:id/verify-dm', access: 'dm', campaign: C, skipUnlock: true },
  { method: 'POST', path: '/api/campaigns/:id/join-code/regenerate', access: 'dm', campaign: C },
  { method: 'GET', path: '/api/campaigns/:id/export', access: 'dm', campaign: C },
  { method: 'POST', path: '/api/campaigns/:id/undo', access: 'dm', campaign: C },
  { method: 'POST', path: '/api/campaigns/:id/redo', access: 'dm', campaign: C },
  { method: 'PUT', path: '/api/campaigns/:id/world-graph', access: 'dm', campaign: C },
  { method: 'POST', path: '/api/campaigns/:id/locations', access: 'dm', campaign: C },
  { method: 'PATCH', path: '/api/locations/:id/map', access: 'dm', campaign: row('locations') },
  { method: 'PATCH', path: '/api/locations/:id/scene-cast', access: 'dm', campaign: row('locations') },
  { method: 'POST', path: '/api/locations/:id/map-upload', access: 'dm', campaign: row('locations') },
  { method: 'POST', path: '/api/campaigns/:id/visuals/portrait', access: 'dm', campaign: C },
  { method: 'POST', path: '/api/campaigns/:id/visuals/map', access: 'dm', campaign: C },
  { method: 'POST', path: '/api/campaigns/:id/tokens', access: 'dm', campaign: C },
  { method: 'POST', path: '/api/campaigns/:id/tokens/bring-party', access: 'dm', campaign: C },
  { method: 'PATCH', path: '/api/tokens/:id', access: 'dm', campaign: row('map_tokens') },
  { method: 'DELETE', path: '/api/tokens/:id', access: 'dm', campaign: row('map_tokens') },
  { method: 'DELETE', path: '/api/locations/:id', access: 'dm', campaign: row('locations') },
  { method: 'POST', path: '/api/campaigns/:id/locations/active', access: 'dm', campaign: C },
  { method: 'POST', path: '/api/campaigns/:id/visuals/generate', access: 'dm', campaign: C },
  { method: 'DELETE', path: '/api/characters/:id', access: 'dm', campaign: row('characters') },
  { method: 'POST', path: '/api/campaigns/:id/npcs', access: 'dm', campaign: C },
  { method: 'DELETE', path: '/api/npcs/:id', access: 'dm', campaign: row('npcs') },
  { method: 'PATCH', path: '/api/npcs/:id', access: 'dm', campaign: row('npcs') },
  { method: 'POST', path: '/api/campaigns/:id/rails', access: 'dm', campaign: C },
  { method: 'PATCH', path: '/api/rails/:id', access: 'dm', campaign: row('sacred_rails') },
  { method: 'DELETE', path: '/api/rails/:id', access: 'dm', campaign: row('sacred_rails') },
  { method: 'POST', path: '/api/campaigns/:id/threads', access: 'dm', campaign: C },
  { method: 'PATCH', path: '/api/threads/:id', access: 'dm', campaign: row('plot_threads') },
  { method: 'DELETE', path: '/api/threads/:id', access: 'dm', campaign: row('plot_threads') },
  { method: 'POST', path: '/api/proposals/:id/resolve', access: 'dm', campaign: row('pending_proposals') },
  { method: 'POST', path: '/api/campaigns/:id/director/whispers', access: 'dm', campaign: C },
  { method: 'POST', path: '/api/campaigns/:id/director/blind-drop', access: 'dm', campaign: C },
  { method: 'POST', path: '/api/campaigns/:id/combat/start', access: 'dm', campaign: C },
  { method: 'POST', path: '/api/campaigns/:id/combat/next-turn', access: 'dm', campaign: C },
  { method: 'POST', path: '/api/campaigns/:id/combat/end', access: 'dm', campaign: C },
  { method: 'PATCH', path: '/api/combat/:id', access: 'dm', campaign: row('combat_entries') },
  { method: 'POST', path: '/api/campaigns/:id/combat/add', access: 'dm', campaign: C },
  { method: 'POST', path: '/api/campaigns/:id/sessions/recap', access: 'dm', campaign: C },
  { method: 'POST', path: '/api/campaigns/:id/sessions/advance', access: 'dm', campaign: C },
  { method: 'POST', path: '/api/campaigns/:id/sessions/revoke', access: 'dm', campaign: C },
  { method: 'POST', path: '/api/tts/speak', access: 'dm', campaign: { from: 'body' } },
  { method: 'POST', path: '/api/campaigns/:id/prep/documents', access: 'dm', campaign: C },
  { method: 'GET', path: '/api/prep/documents/:docId/chunks', access: 'dm', campaign: row('source_documents') },
  { method: 'DELETE', path: '/api/prep/documents/:docId', access: 'dm', campaign: row('source_documents') },
  { method: 'POST', path: '/api/campaigns/:id/prep/extract', access: 'dm', campaign: C },
  { method: 'POST', path: '/api/prep/chunks/:chunkId/translate', access: 'dm', campaign: row('source_chunks') },
  { method: 'POST', path: '/api/locations/:id/assign-image', access: 'dm', campaign: row('locations') },
  { method: 'POST', path: '/api/campaigns/:id/prep/commit', access: 'dm', campaign: C },
  { method: 'GET', path: '/api/campaigns/:id/prep/auto-status', access: 'dm', campaign: C },
  { method: 'POST', path: '/api/campaigns/:id/prep/auto-setup', access: 'dm', campaign: C },
  { method: 'POST', path: '/api/campaigns/:id/prep/monsters', access: 'dm', campaign: C },
  { method: 'DELETE', path: '/api/prep/monsters/:id', access: 'dm', campaign: row('campaign_monsters') },
  { method: 'POST', path: '/api/campaigns/:id/prep/monsters/:monsterId/spawn', access: 'dm', campaign: C },
  { method: 'POST', path: '/api/campaigns/:id/prep/items', access: 'dm', campaign: C },
  { method: 'DELETE', path: '/api/prep/items/:id', access: 'dm', campaign: row('campaign_items') },
  { method: 'POST', path: '/api/prep/items/:id/assign', access: 'dm', campaign: row('campaign_items') },
  { method: 'POST', path: '/api/prep/items/:id/reveal', access: 'dm', campaign: row('campaign_items') },
  { method: 'POST', path: '/api/campaigns/:id/prep/relations', access: 'dm', campaign: C },
  { method: 'PATCH', path: '/api/prep/relations/:id', access: 'dm', campaign: row('entity_relations') },
  { method: 'DELETE', path: '/api/prep/relations/:id', access: 'dm', campaign: row('entity_relations') },
  { method: 'POST', path: '/api/campaigns/:id/prep/beats', access: 'dm', campaign: C },
  { method: 'PATCH', path: '/api/prep/beats/:id', access: 'dm', campaign: row('session_plans') },
  { method: 'DELETE', path: '/api/prep/beats/:id', access: 'dm', campaign: row('session_plans') },
  { method: 'POST', path: '/api/campaigns/:id/prep/beats/:beatId/activate', access: 'dm', campaign: C },
  { method: 'POST', path: '/api/campaigns/:id/prep/batch-visuals', access: 'dm', campaign: C },
];

/** Forma normalizzata di un percorso con parametri: `/api/campaigns/:/state`. */
export function normalizeRoutePath(p: string): string {
  return p
    .split('/')
    .map((seg) => (seg.startsWith(':') ? ':' : seg))
    .join('/');
}

export interface RouteMatch {
  policy: RoutePolicy;
  /** Valori dei parametri `:x` in ordine di apparizione. */
  params: string[];
}

/** Trova la regola per metodo e percorso (HEAD vale come GET). Null = nessuna regola (solo DM). */
export function matchRoutePolicy(method: string, urlPath: string): RouteMatch | null {
  const m = method.toUpperCase() === 'HEAD' ? 'GET' : method.toUpperCase();
  const segs = urlPath.replace(/\/+$/, '').split('/');
  for (const policy of ROUTE_POLICIES) {
    if (policy.method !== m) continue;
    const pSegs = policy.path.split('/');
    if (pSegs.length !== segs.length) continue;
    const params: string[] = [];
    let ok = true;
    for (let i = 0; i < pSegs.length; i++) {
      if (pSegs[i].startsWith(':')) {
        if (!segs[i]) {
          ok = false;
          break;
        }
        // Stessa decodifica che Express applica a req.params (es. %31 -> 1).
        let value = segs[i];
        try {
          value = decodeURIComponent(value);
        } catch {
          ok = false;
          break;
        }
        params.push(value);
      } else if (pSegs[i] !== segs[i]) {
        ok = false;
        break;
      }
    }
    if (ok) return { policy, params };
  }
  return null;
}

/**
 * Id secondari di entità (corpo, query, parametri del percorso) e tabella da cui risalire alla loro
 * campagna: ognuno deve appartenere alla stessa campagna della richiesta (B1).
 */
export const ENTITY_ID_FIELDS: Readonly<Record<string, CampaignTable>> = {
  characterId: 'characters',
  npcId: 'npcs',
  monsterId: 'campaign_monsters',
  itemId: 'campaign_items',
  locationId: 'locations',
  tokenId: 'map_tokens',
  beatId: 'session_plans',
  threadId: 'plot_threads',
  railId: 'sacred_rails',
  relationId: 'entity_relations',
  proposalId: 'pending_proposals',
  documentId: 'source_documents',
  sourceDocId: 'source_documents',
  docId: 'source_documents',
  chunkId: 'source_chunks',
};

/** `entityType` + `entityId` (token, ritratti, cast di scena). */
const ENTITY_TYPE_TABLES: Readonly<Record<string, CampaignTable>> = {
  pc: 'characters',
  npc: 'npcs',
  monster: 'campaign_monsters',
  item: 'campaign_items',
};

/** Elenchi di id nel corpo. */
const ENTITY_ID_ARRAYS: Readonly<Record<string, CampaignTable>> = {
  targetCharacterIds: 'characters',
};

export interface EntityRef {
  field: string;
  table: CampaignTable;
  id: number;
}

function toEntityId(v: unknown): number | null {
  if (typeof v !== 'number' && typeof v !== 'string') return null;
  if (typeof v === 'string' && !/^\d{1,15}$/.test(v.trim())) return null;
  const n = Number(v);
  return Number.isInteger(n) && n > 0 ? n : null;
}

function pushTyped(out: EntityRef[], field: string, obj: Record<string, unknown>): void {
  const table = typeof obj.entityType === 'string' ? ENTITY_TYPE_TABLES[obj.entityType] : undefined;
  const id = toEntityId(obj.entityId);
  if (table && id !== null) out.push({ field, table, id });
}

/**
 * Tutti gli id secondari di entità della richiesta: parametri del percorso con nome noto (escluso
 * quello da cui la regola ricava la campagna), campi noti del corpo e della query, `entityType`/
 * `entityId`, `sceneCast[]` e gli elenchi di id.
 */
export function collectEntityRefs(
  policy: RoutePolicy | null,
  params: string[],
  body: unknown,
  query: Record<string, unknown> = {}
): EntityRef[] {
  const out: EntityRef[] = [];
  if (policy) {
    const names = policy.path
      .split('/')
      .filter((seg) => seg.startsWith(':'))
      .map((seg) => seg.slice(1));
    names.forEach((name, i) => {
      const src = policy.campaign;
      if (src && src.from !== 'body' && src.index === i) return;
      const table = ENTITY_ID_FIELDS[name];
      const id = toEntityId(params[i]);
      if (table && id !== null) out.push({ field: `:${name}`, table, id });
    });
  }
  for (const [source, obj] of [
    ['body', body],
    ['query', query],
  ] as const) {
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) continue;
    const rec = obj as Record<string, unknown>;
    for (const [field, table] of Object.entries(ENTITY_ID_FIELDS)) {
      const id = toEntityId(rec[field]);
      if (id !== null) out.push({ field: `${source}.${field}`, table, id });
    }
    if (source !== 'body') continue;
    pushTyped(out, 'body.entityId', rec);
    if (Array.isArray(rec.sceneCast)) {
      for (const actor of rec.sceneCast) {
        if (actor && typeof actor === 'object') pushTyped(out, 'body.sceneCast', actor as Record<string, unknown>);
      }
    }
    for (const [field, table] of Object.entries(ENTITY_ID_ARRAYS)) {
      const list = rec[field];
      if (!Array.isArray(list)) continue;
      for (const v of list.slice(0, 200)) {
        const id = toEntityId(v);
        if (id !== null) out.push({ field: `body.${field}`, table, id });
      }
    }
  }
  return out;
}

/** Campi della scheda che un giocatore può modificare sul proprio personaggio (come nella UI). */
export const PLAYER_EDITABLE_CHARACTER_FIELDS = [
  'name',
  'race',
  'charClass',
  'level',
  'hp',
  'maxHp',
  'ac',
  'inspiration',
  'stats',
  'inventory',
  'spells',
  'spellSlots',
  'traits',
  'ideals',
  'bonds',
  'flaws',
  'oaths',
] as const;

/** Un overlay TV può mostrare solo file locali serviti dal server (A14). */
export function isLocalMediaUrl(url: unknown): url is string {
  if (typeof url !== 'string' || url.length > 512) return false;
  if (url.includes('..') || url.includes('//')) return false;
  return /^\/(generated|audio)\/[A-Za-z0-9._~%\-/]+(\?[A-Za-z0-9=&._~%-]*)?$/.test(url);
}
