import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { config } from './config.js';
import { isLanguage, tr } from './i18n.js';
import { safePinEqual } from './pinGuard.js';
import { SEED_CAMPAIGN, STARTER_PREP } from './seedContent.js';
import type {
  AudioAmbience,
  AudioMode,
  AudioMusic,
  Campaign,
  CampaignItem,
  CampaignItemType,
  CampaignMonster,
  CampaignSnapshot,
  CanonicalEvent,
  Character,
  CharacterStats,
  ChatMessage,
  CombatEntry,
  EntityRelation,
  ExtractedDocImage,
  HistoryInfo,
  InPersonMicMode,
  Language,
  Location,
  MapToken,
  Npc,
  PendingProposal,
  PlotThread,
  PrepExtractionBundle,
  ProposalType,
  RelationType,
  Role,
  SacredRail,
  SceneActor,
  SessionMode,
  SessionPlanBeat,
  SessionRecap,
  SourceChunk,
  SourceDocument,
  SpellSlotLevel,
  StageMode,
  TableAudioOutput,
  ThreadUpdateProposal,
  WorldGraphState,
} from './types.js';

fs.mkdirSync(path.dirname(config.dbPath), { recursive: true });
fs.mkdirSync(config.generatedDir, { recursive: true });

export const db = new DatabaseSync(config.dbPath);
db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');

db.exec(`
  CREATE TABLE IF NOT EXISTS campaigns (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    setting TEXT NOT NULL,
    style_prompt TEXT NOT NULL,
    lora_name TEXT NOT NULL DEFAULT '',
    chaos_level INTEGER NOT NULL DEFAULT 3,
    tension INTEGER NOT NULL DEFAULT 25,
    active_location_id INTEGER,
    stage_mode TEXT NOT NULL DEFAULT 'scene',
    audio_mode TEXT NOT NULL DEFAULT 'auto',
    current_music TEXT NOT NULL DEFAULT 'tavern',
    current_ambience TEXT NOT NULL DEFAULT 'fireplace',
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS locations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    campaign_id INTEGER NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    description TEXT NOT NULL,
    mood TEXT NOT NULL DEFAULT 'tavern',
    ambience TEXT NOT NULL DEFAULT 'fireplace',
    image_url TEXT
  );

  CREATE TABLE IF NOT EXISTS characters (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    campaign_id INTEGER NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    player_name TEXT NOT NULL,
    race TEXT NOT NULL,
    char_class TEXT NOT NULL,
    level INTEGER NOT NULL DEFAULT 3,
    hp INTEGER NOT NULL,
    max_hp INTEGER NOT NULL,
    ac INTEGER NOT NULL,
    stats_json TEXT NOT NULL,
    inventory_json TEXT NOT NULL,
    conditions_json TEXT NOT NULL DEFAULT '[]',
    traits TEXT NOT NULL,
    ideals TEXT NOT NULL,
    bonds TEXT NOT NULL,
    flaws TEXT NOT NULL,
    oaths TEXT NOT NULL DEFAULT '',
    secrets TEXT NOT NULL DEFAULT '',
    reference_image_path TEXT
  );

  CREATE TABLE IF NOT EXISTS npcs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    campaign_id INTEGER NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    role TEXT NOT NULL,
    personality TEXT NOT NULL,
    goals TEXT NOT NULL,
    secrets TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'vivo',
    location_id INTEGER REFERENCES locations(id) ON DELETE SET NULL,
    attitude_by_pc_json TEXT NOT NULL DEFAULT '{}',
    reference_image_path TEXT
  );

  CREATE TABLE IF NOT EXISTS plot_threads (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    campaign_id INTEGER NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    description TEXT NOT NULL,
    urgency INTEGER NOT NULL DEFAULT 3,
    status TEXT NOT NULL DEFAULT 'active',
    linked_entities_json TEXT NOT NULL DEFAULT '[]'
  );

  CREATE TABLE IF NOT EXISTS canonical_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    campaign_id INTEGER NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
    session_number INTEGER NOT NULL DEFAULT 1,
    summary TEXT NOT NULL,
    tags_json TEXT NOT NULL DEFAULT '[]',
    embedding_json TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS sacred_rails (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    campaign_id INTEGER NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
    rule_text TEXT NOT NULL,
    enabled INTEGER NOT NULL DEFAULT 1
  );

  CREATE TABLE IF NOT EXISTS pending_proposals (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    campaign_id INTEGER NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
    type TEXT NOT NULL,
    title TEXT NOT NULL,
    payload_json TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    campaign_id INTEGER NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
    sender_name TEXT NOT NULL,
    sender_role TEXT NOT NULL,
    character_id INTEGER,
    source TEXT NOT NULL DEFAULT 'chat',
    content TEXT NOT NULL,
    metadata_json TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS map_tokens (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    campaign_id INTEGER NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
    location_id INTEGER NOT NULL REFERENCES locations(id) ON DELETE CASCADE,
    entity_type TEXT NOT NULL DEFAULT 'monster',
    entity_id INTEGER,
    label TEXT NOT NULL,
    x INTEGER NOT NULL DEFAULT 5,
    y INTEGER NOT NULL DEFAULT 5,
    size_cells INTEGER NOT NULL DEFAULT 1,
    color TEXT NOT NULL DEFAULT '#38bdf8',
    hp INTEGER NOT NULL DEFAULT 20,
    max_hp INTEGER NOT NULL DEFAULT 20,
    image_url TEXT,
    hidden_from_players INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS combat_entries (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    campaign_id INTEGER NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
    location_id INTEGER NOT NULL REFERENCES locations(id) ON DELETE CASCADE,
    token_id INTEGER,
    name TEXT NOT NULL,
    initiative INTEGER NOT NULL DEFAULT 10,
    hp INTEGER NOT NULL DEFAULT 20,
    max_hp INTEGER NOT NULL DEFAULT 20,
    ac INTEGER NOT NULL DEFAULT 14,
    conditions_json TEXT NOT NULL DEFAULT '[]',
    is_player INTEGER NOT NULL DEFAULT 0,
    hidden_from_players INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS session_recaps (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    campaign_id INTEGER NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
    session_number INTEGER NOT NULL DEFAULT 1,
    title TEXT NOT NULL,
    narrative_recap TEXT NOT NULL,
    key_decisions_json TEXT NOT NULL DEFAULT '[]',
    thread_updates_json TEXT NOT NULL DEFAULT '[]',
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS source_documents (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    campaign_id INTEGER NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    filename TEXT NOT NULL,
    mime_type TEXT NOT NULL,
    char_count INTEGER NOT NULL DEFAULT 0,
    chunk_count INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS source_chunks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    document_id INTEGER NOT NULL REFERENCES source_documents(id) ON DELETE CASCADE,
    campaign_id INTEGER NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
    chunk_index INTEGER NOT NULL DEFAULT 0,
    chapter_title TEXT NOT NULL,
    content TEXT NOT NULL,
    embedding_json TEXT
  );

  CREATE TABLE IF NOT EXISTS campaign_monsters (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    campaign_id INTEGER NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    cr TEXT NOT NULL DEFAULT '1',
    hp INTEGER NOT NULL DEFAULT 22,
    ac INTEGER NOT NULL DEFAULT 13,
    size_cells INTEGER NOT NULL DEFAULT 1,
    color TEXT NOT NULL DEFAULT '#ef4444',
    attacks TEXT NOT NULL DEFAULT '',
    abilities TEXT NOT NULL DEFAULT '',
    notes TEXT NOT NULL DEFAULT '',
    image_url TEXT,
    source_doc_id INTEGER REFERENCES source_documents(id) ON DELETE SET NULL
  );

  CREATE TABLE IF NOT EXISTS campaign_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    campaign_id INTEGER NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    item_type TEXT NOT NULL DEFAULT 'oggetto_magico',
    rarity TEXT NOT NULL DEFAULT 'Comune',
    description TEXT NOT NULL DEFAULT '',
    dm_secret TEXT NOT NULL DEFAULT '',
    assigned_character_id INTEGER REFERENCES characters(id) ON DELETE SET NULL,
    revealed_to_players INTEGER NOT NULL DEFAULT 0,
    source_doc_id INTEGER REFERENCES source_documents(id) ON DELETE SET NULL
  );

  CREATE TABLE IF NOT EXISTS entity_relations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    campaign_id INTEGER NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
    source_name TEXT NOT NULL,
    target_name TEXT NOT NULL,
    relation_type TEXT NOT NULL DEFAULT 'alleato',
    description TEXT NOT NULL DEFAULT '',
    secret_dm INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS session_plans (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    campaign_id INTEGER NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
    session_number INTEGER NOT NULL DEFAULT 1,
    order_index INTEGER NOT NULL DEFAULT 1,
    title TEXT NOT NULL,
    summary TEXT NOT NULL DEFAULT '',
    location_id INTEGER REFERENCES locations(id) ON DELETE SET NULL,
    monster_names_json TEXT NOT NULL DEFAULT '[]',
    item_names_json TEXT NOT NULL DEFAULT '[]',
    status TEXT NOT NULL DEFAULT 'planned',
    dm_notes TEXT NOT NULL DEFAULT ''
  );

  CREATE TABLE IF NOT EXISTS app_settings (
    key TEXT PRIMARY KEY,
    value_json TEXT NOT NULL,
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
`);

export function getAppSetting<T>(key: string): T | null {
  const row = db
    .prepare('SELECT value_json FROM app_settings WHERE key = ?')
    .get(key) as { value_json: string } | undefined;
  if (!row) return null;
  try {
    return JSON.parse(row.value_json) as T;
  } catch {
    return null;
  }
}

export function setAppSetting(key: string, value: unknown): void {
  db.prepare(
    `INSERT INTO app_settings (key, value_json, updated_at)
     VALUES (?, ?, datetime('now'))
     ON CONFLICT(key) DO UPDATE SET
       value_json = excluded.value_json,
       updated_at = datetime('now')`
  ).run(key, JSON.stringify(value));
}

function ensureColumn(table: string, column: string, definition: string): void {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  if (!cols.some((c) => c.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

ensureColumn('campaigns', 'current_session_number', 'INTEGER NOT NULL DEFAULT 1');
ensureColumn('campaigns', 'combat_active', 'INTEGER NOT NULL DEFAULT 0');
ensureColumn('campaigns', 'combat_round', 'INTEGER NOT NULL DEFAULT 1');
ensureColumn('campaigns', 'combat_turn_index', 'INTEGER NOT NULL DEFAULT 0');
ensureColumn('campaigns', 'dm_pin', "TEXT NOT NULL DEFAULT ''");
ensureColumn('campaigns', 'dm_notes', "TEXT NOT NULL DEFAULT ''");
ensureColumn('characters', 'spells_json', "TEXT NOT NULL DEFAULT '[]'");
ensureColumn('characters', 'inspiration', 'INTEGER NOT NULL DEFAULT 0');
ensureColumn(
  'characters',
  'spell_slots_json',
  'TEXT NOT NULL DEFAULT \'{"1":{"max":2,"used":0},"2":{"max":1,"used":0},"3":{"max":0,"used":0}}\''
);
ensureColumn('npcs', 'voice_id', "TEXT NOT NULL DEFAULT 'npc_neutral'");
ensureColumn('locations', 'map_image_url', 'TEXT');
ensureColumn('locations', 'grid_cols', 'INTEGER NOT NULL DEFAULT 22');
ensureColumn('locations', 'grid_rows', 'INTEGER NOT NULL DEFAULT 14');
ensureColumn('locations', 'fog_enabled', 'INTEGER NOT NULL DEFAULT 1');
ensureColumn('locations', 'fog_revealed_json', "TEXT NOT NULL DEFAULT '[]'");
ensureColumn('map_tokens', 'ac', 'INTEGER NOT NULL DEFAULT 13');
ensureColumn('source_documents', 'extracted_images_json', "TEXT NOT NULL DEFAULT '[]'");
ensureColumn('source_chunks', 'translated_content', 'TEXT');
ensureColumn('source_chunks', 'translated_language', 'TEXT');
ensureColumn('locations', 'scene_cast_json', "TEXT NOT NULL DEFAULT '[]'");
ensureColumn('characters', 'full_body_image_url', 'TEXT');
ensureColumn('npcs', 'full_body_image_url', 'TEXT');
ensureColumn('campaign_monsters', 'full_body_image_url', 'TEXT');
ensureColumn('campaign_items', 'image_url', 'TEXT');
ensureColumn(
  'campaigns',
  'world_graph_json',
  'TEXT NOT NULL DEFAULT \'{"positions":{},"notes":[],"groups":[]}\''
);
ensureColumn('campaigns', 'session_mode', "TEXT NOT NULL DEFAULT 'remote'");
ensureColumn('campaigns', 'table_audio_output', "TEXT NOT NULL DEFAULT 'tv'");
ensureColumn('campaigns', 'in_person_mic_mode', "TEXT NOT NULL DEFAULT 'multi_db'");
ensureColumn('campaigns', 'secondary_ambience', "TEXT NOT NULL DEFAULT 'none'");
// Le campagne esistenti restano in italiano.
ensureColumn('campaigns', 'language', "TEXT NOT NULL DEFAULT 'it'");
// Codice di accesso al tavolo per giocatori e TV (generato all'avvio per le campagne che non lo hanno).
ensureColumn('campaigns', 'join_code', "TEXT NOT NULL DEFAULT ''");
// Epoca delle sessioni giocatore/TV: «fai uscire tutti» la incrementa e le sessioni più vecchie decadono.
ensureColumn('campaigns', 'session_epoch', 'INTEGER NOT NULL DEFAULT 0');
// «Aperta in casa»: giocatori e TV dalla rete di casa (TRUSTED_LAN_CIDRS) entrano senza codice. Spenta di default.
ensureColumn('campaigns', 'lan_join', 'INTEGER NOT NULL DEFAULT 0');

function parseJson<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string' || !raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function parseWorldGraph(raw: unknown, includeSecrets: boolean): WorldGraphState {
  const parsed = parseJson<Partial<WorldGraphState>>(raw, {});
  const positions =
    parsed.positions && typeof parsed.positions === 'object' ? parsed.positions : {};
  const notes = Array.isArray(parsed.notes) ? parsed.notes : [];
  const groups = Array.isArray(parsed.groups) ? parsed.groups : [];
  return {
    positions,
    notes: includeSecrets ? notes : notes.filter((n) => !n.secretDm),
    groups: includeSecrets ? groups : groups.filter((g) => !g.secretDm),
  };
}

type Row = Record<string, unknown>;

function mapCampaign(r: Row, includeSecrets = false): Campaign {
  // Solo il PIN proprio della campagna: il PIN DM globale serve ad aprire la sessione DM, non a questo lucchetto.
  const ownPin = String(r.dm_pin ?? '').trim();
  return {
    id: Number(r.id),
    title: String(r.title),
    language: r.language === 'en' ? 'en' : 'it',
    setting: String(r.setting),
    stylePrompt: String(r.style_prompt),
    loraName: String(r.lora_name ?? ''),
    chaosLevel: Number(r.chaos_level),
    tension: Number(r.tension),
    activeLocationId: r.active_location_id === null ? null : Number(r.active_location_id),
    stageMode: (r.stage_mode as StageMode) ?? 'scene',
    audioMode: (r.audio_mode as AudioMode) ?? 'auto',
    currentMusic: (r.current_music as AudioMusic) ?? 'tavern',
    currentAmbience: (r.current_ambience as AudioAmbience) ?? 'fireplace',
    secondaryAmbience: (r.secondary_ambience as AudioAmbience) ?? 'none',
    sessionMode: ((r.session_mode as SessionMode) === 'in_person' ? 'in_person' : 'remote'),
    tableAudioOutput:
      r.table_audio_output === 'dm' || r.table_audio_output === 'all'
        ? (r.table_audio_output as TableAudioOutput)
        : 'tv',
    inPersonMicMode:
      r.in_person_mic_mode === 'ptt_only' || r.in_person_mic_mode === 'single_table'
        ? (r.in_person_mic_mode as InPersonMicMode)
        : 'multi_db',
    currentSessionNumber: Number(r.current_session_number ?? 1),
    combatActive: Boolean(r.combat_active),
    combatRound: Number(r.combat_round ?? 1),
    combatTurnIndex: Number(r.combat_turn_index ?? 0),
    hasDmPin: Boolean(ownPin),
    dmNotes: includeSecrets ? String(r.dm_notes ?? '') : '',
    ...(includeSecrets ? { joinCode: String(r.join_code ?? '') } : {}),
    worldGraph: parseWorldGraph(r.world_graph_json, includeSecrets),
    createdAt: String(r.created_at),
  };
}

function mapLocation(r: Row): Location {
  return {
    id: Number(r.id),
    campaignId: Number(r.campaign_id),
    name: String(r.name),
    description: String(r.description),
    mood: (r.mood as AudioMusic) ?? 'tavern',
    ambience: (r.ambience as AudioAmbience) ?? 'fireplace',
    imageUrl: r.image_url ? String(r.image_url) : null,
    mapImageUrl: r.map_image_url ? String(r.map_image_url) : null,
    gridCols: Number(r.grid_cols ?? 22),
    gridRows: Number(r.grid_rows ?? 14),
    fogEnabled: Boolean(r.fog_enabled),
    fogRevealed: parseJson<string[]>(r.fog_revealed_json, []),
    sceneCast: parseJson<SceneActor[]>(r.scene_cast_json, []),
  };
}

function mapToken(r: Row): MapToken {
  return {
    id: Number(r.id),
    campaignId: Number(r.campaign_id),
    locationId: Number(r.location_id),
    entityType: (r.entity_type as MapToken['entityType']) ?? 'monster',
    entityId: r.entity_id === null ? null : Number(r.entity_id),
    label: String(r.label),
    x: Number(r.x),
    y: Number(r.y),
    sizeCells: Number(r.size_cells ?? 1),
    color: String(r.color ?? '#38bdf8'),
    hp: Number(r.hp ?? 20),
    maxHp: Number(r.max_hp ?? 20),
    ac: Number(r.ac ?? 13),
    imageUrl: r.image_url ? String(r.image_url) : null,
    hiddenFromPlayers: Boolean(r.hidden_from_players),
  };
}

function mapCharacter(r: Row, includeSecrets: boolean): Character {
  return {
    id: Number(r.id),
    campaignId: Number(r.campaign_id),
    name: String(r.name),
    playerName: String(r.player_name),
    race: String(r.race),
    charClass: String(r.char_class),
    level: Number(r.level),
    hp: Number(r.hp),
    maxHp: Number(r.max_hp),
    ac: Number(r.ac),
    inspiration: Boolean(r.inspiration),
    stats: parseJson(r.stats_json, { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 }),
    inventory: parseJson<string[]>(r.inventory_json, []),
    spells: parseJson<string[]>(r.spells_json, []),
    spellSlots: parseJson<Record<string, SpellSlotLevel>>(r.spell_slots_json, {
      '1': { max: 2, used: 0 },
      '2': { max: 1, used: 0 },
      '3': { max: 0, used: 0 },
    }),
    conditions: parseJson<string[]>(r.conditions_json, []),
    traits: String(r.traits),
    ideals: String(r.ideals),
    bonds: String(r.bonds),
    flaws: String(r.flaws),
    oaths: String(r.oaths ?? ''),
    secrets: includeSecrets ? String(r.secrets ?? '') : '',
    referenceImagePath: r.reference_image_path ? String(r.reference_image_path) : null,
    fullBodyImageUrl: r.full_body_image_url ? String(r.full_body_image_url) : null,
  };
}

function mapNpc(r: Row, includeSecrets: boolean): Npc {
  const base: Npc = {
    id: Number(r.id),
    campaignId: Number(r.campaign_id),
    name: String(r.name),
    role: String(r.role),
    personality: String(r.personality),
    goals: String(r.goals),
    status: (r.status as Npc['status']) ?? 'vivo',
    voiceId: String(r.voice_id ?? 'npc_neutral'),
    locationId: r.location_id === null ? null : Number(r.location_id),
    attitudeByPc: parseJson<Record<string, number>>(r.attitude_by_pc_json, {}),
    referenceImagePath: r.reference_image_path ? String(r.reference_image_path) : null,
    fullBodyImageUrl: r.full_body_image_url ? String(r.full_body_image_url) : null,
  };
  if (includeSecrets) {
    base.secrets = String(r.secrets ?? '');
  }
  return base;
}

function mapCombatEntry(r: Row): CombatEntry {
  return {
    id: Number(r.id),
    campaignId: Number(r.campaign_id),
    locationId: Number(r.location_id),
    tokenId: r.token_id === null ? null : Number(r.token_id),
    name: String(r.name),
    initiative: Number(r.initiative),
    hp: Number(r.hp),
    maxHp: Number(r.max_hp),
    ac: Number(r.ac),
    conditions: parseJson<string[]>(r.conditions_json, []),
    isPlayer: Boolean(r.is_player),
    hiddenFromPlayers: Boolean(r.hidden_from_players),
  };
}

function mapSessionRecap(r: Row): SessionRecap {
  return {
    id: Number(r.id),
    campaignId: Number(r.campaign_id),
    sessionNumber: Number(r.session_number),
    title: String(r.title),
    narrativeRecap: String(r.narrative_recap),
    keyDecisions: parseJson<string[]>(r.key_decisions_json, []),
    threadUpdates: parseJson<ThreadUpdateProposal[]>(r.thread_updates_json, []),
    createdAt: String(r.created_at),
  };
}

function mapSourceDocument(r: Row): SourceDocument {
  return {
    id: Number(r.id),
    campaignId: Number(r.campaign_id),
    title: String(r.title),
    filename: String(r.filename),
    mimeType: String(r.mime_type),
    charCount: Number(r.char_count ?? 0),
    chunkCount: Number(r.chunk_count ?? 0),
    extractedImages: parseJson<ExtractedDocImage[]>(r.extracted_images_json, []),
    createdAt: String(r.created_at),
  };
}

function mapSourceChunk(r: Row): SourceChunk {
  return {
    id: Number(r.id),
    documentId: Number(r.document_id),
    campaignId: Number(r.campaign_id),
    chunkIndex: Number(r.chunk_index ?? 0),
    chapterTitle: String(r.chapter_title),
    content: String(r.content),
    translatedContent: r.translated_content ? String(r.translated_content) : null,
    translatedLanguage: r.translated_language ? String(r.translated_language) : null,
  };
}

function mapCampaignMonster(r: Row): CampaignMonster {
  return {
    id: Number(r.id),
    campaignId: Number(r.campaign_id),
    name: String(r.name),
    cr: String(r.cr ?? '1'),
    hp: Number(r.hp ?? 22),
    ac: Number(r.ac ?? 13),
    sizeCells: Number(r.size_cells ?? 1),
    color: String(r.color ?? '#ef4444'),
    attacks: String(r.attacks ?? ''),
    abilities: String(r.abilities ?? ''),
    notes: String(r.notes ?? ''),
    imageUrl: r.image_url ? String(r.image_url) : null,
    fullBodyImageUrl: r.full_body_image_url ? String(r.full_body_image_url) : null,
    sourceDocId: r.source_doc_id === null ? null : Number(r.source_doc_id),
  };
}

function mapCampaignItem(r: Row, includeSecrets: boolean): CampaignItem {
  const item: CampaignItem = {
    id: Number(r.id),
    campaignId: Number(r.campaign_id),
    name: String(r.name),
    itemType: (r.item_type as CampaignItemType) ?? 'oggetto_magico',
    rarity: String(r.rarity ?? 'Comune'),
    description: String(r.description ?? ''),
    imageUrl: r.image_url ? String(r.image_url) : null,
    assignedCharacterId: r.assigned_character_id === null ? null : Number(r.assigned_character_id),
    revealedToPlayers: Boolean(r.revealed_to_players),
    sourceDocId: r.source_doc_id === null ? null : Number(r.source_doc_id),
  };
  if (includeSecrets) item.dmSecret = String(r.dm_secret ?? '');
  return item;
}

function mapEntityRelation(r: Row): EntityRelation {
  return {
    id: Number(r.id),
    campaignId: Number(r.campaign_id),
    sourceName: String(r.source_name),
    targetName: String(r.target_name),
    relationType: (r.relation_type as RelationType) ?? 'alleato',
    description: String(r.description ?? ''),
    secretDm: Boolean(r.secret_dm),
  };
}

function mapSessionPlanBeat(r: Row): SessionPlanBeat {
  return {
    id: Number(r.id),
    campaignId: Number(r.campaign_id),
    sessionNumber: Number(r.session_number ?? 1),
    orderIndex: Number(r.order_index ?? 1),
    title: String(r.title),
    summary: String(r.summary ?? ''),
    locationId: r.location_id === null ? null : Number(r.location_id),
    monsterNames: parseJson<string[]>(r.monster_names_json, []),
    itemNames: parseJson<string[]>(r.item_names_json, []),
    status: (r.status as SessionPlanBeat['status']) ?? 'planned',
    dmNotes: String(r.dm_notes ?? ''),
  };
}

function mapPlotThread(r: Row): PlotThread {
  return {
    id: Number(r.id),
    campaignId: Number(r.campaign_id),
    title: String(r.title),
    description: String(r.description),
    urgency: Number(r.urgency),
    status: (r.status as PlotThread['status']) ?? 'active',
    linkedEntities: parseJson<string[]>(r.linked_entities_json, []),
  };
}

function mapCanonicalEvent(r: Row): CanonicalEvent {
  return {
    id: Number(r.id),
    campaignId: Number(r.campaign_id),
    sessionNumber: Number(r.session_number),
    summary: String(r.summary),
    tags: parseJson<string[]>(r.tags_json, []),
    createdAt: String(r.created_at),
  };
}

function mapSacredRail(r: Row): SacredRail {
  return {
    id: Number(r.id),
    campaignId: Number(r.campaign_id),
    ruleText: String(r.rule_text),
    enabled: Boolean(r.enabled),
  };
}

function mapProposal(r: Row): PendingProposal {
  return {
    id: Number(r.id),
    campaignId: Number(r.campaign_id),
    type: r.type as ProposalType,
    title: String(r.title),
    payload: parseJson<Record<string, unknown>>(r.payload_json, {}),
    status: (r.status as PendingProposal['status']) ?? 'pending',
    createdAt: String(r.created_at),
  };
}

function mapMessage(r: Row): ChatMessage {
  return {
    id: Number(r.id),
    campaignId: Number(r.campaign_id),
    senderName: String(r.sender_name),
    senderRole: (r.sender_role as Role) ?? 'player',
    characterId: r.character_id === null ? null : Number(r.character_id),
    source: (r.source as ChatMessage['source']) ?? 'chat',
    content: String(r.content),
    metadata: parseJson<Record<string, unknown> | null>(r.metadata_json, null),
    createdAt: String(r.created_at),
  };
}

export function seedDefaultTokensIfEmpty(campaignId: number): void {
  const existing = db.prepare('SELECT COUNT(*) as cnt FROM map_tokens WHERE campaign_id = ?').get(campaignId) as Row;
  if (Number(existing.cnt) > 0) return;

  const camp = getCampaign(campaignId);
  const locs = db.prepare('SELECT id FROM locations WHERE campaign_id = ? ORDER BY id ASC').all(campaignId) as Row[];
  const locId = camp?.activeLocationId ?? (locs[0] ? Number(locs[0].id) : null);
  if (!locId) return;

  const pcs = db.prepare('SELECT * FROM characters WHERE campaign_id = ? ORDER BY id ASC').all(campaignId) as Row[];
  const npcs = db.prepare('SELECT * FROM npcs WHERE campaign_id = ? ORDER BY id ASC').all(campaignId) as Row[];
  const pcColors = ['#38bdf8', '#a855f7', '#f59e0b', '#34d399'];

  const ins = db.prepare(
    `INSERT INTO map_tokens (campaign_id, location_id, entity_type, entity_id, label, x, y, size_cells, color, hp, max_hp, image_url, hidden_from_players)
     VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?)`
  );

  pcs.forEach((pc, idx) => {
    ins.run(
      campaignId,
      locId,
      'pc',
      Number(pc.id),
      String(pc.name).split(' ')[0],
      4 + idx * 2,
      7,
      pcColors[idx % pcColors.length],
      Number(pc.hp),
      Number(pc.max_hp),
      pc.reference_image_path ? String(pc.reference_image_path) : null,
      0
    );
  });

  if (npcs[0]) {
    ins.run(
      campaignId,
      locId,
      'npc',
      Number(npcs[0].id),
      String(npcs[0].name).split(' ')[0],
      11,
      5,
      '#10b981',
      24,
      24,
      npcs[0].reference_image_path ? String(npcs[0].reference_image_path) : null,
      0
    );
  }
}

export function seedDefaultCampaignIfEmpty(): void {
  const existing = db.prepare('SELECT COUNT(*) as cnt FROM campaigns').get() as Row;
  if (Number(existing.cnt) > 0) {
    const all = listCampaigns();
    for (const c of all) {
      seedDefaultTokensIfEmpty(c.id);
      seedStarterPrepIfEmpty(c.id);
    }
    return;
  }

  const lang: Language = config.defaultLanguage;
  const seed = SEED_CAMPAIGN[lang];

  const campRes = db
    .prepare(
      `INSERT INTO campaigns (title, setting, style_prompt, lora_name, chaos_level, tension, stage_mode, audio_mode, current_music, current_ambience, language)
       VALUES (?, ?, ?, ?, ?, ?, 'scene', 'auto', 'tavern', 'fireplace', ?)`
    )
    .run(
      seed.title,
      seed.setting,
      'dark fantasy oil painting, moody chiaroscuro candlelight, gritty medieval gothic atmosphere, rich textures, painterly',
      '',
      3,
      30,
      lang
    );
  const campaignId = Number(campRes.lastInsertRowid);

  const loc1 = Number(
    db
      .prepare(
        `INSERT INTO locations (campaign_id, name, description, mood, ambience, fog_enabled)
         VALUES (?, ?, ?, 'tavern', 'fireplace', 1)`
      )
      .run(campaignId, seed.tavern.name, seed.tavern.description).lastInsertRowid
  );

  db.prepare(
    `INSERT INTO locations (campaign_id, name, description, mood, ambience, fog_enabled)
     VALUES (?, ?, ?, 'mystery', 'dungeon_drips', 1)`
  ).run(campaignId, seed.catacombs.name, seed.catacombs.description);

  db.prepare('UPDATE campaigns SET active_location_id = ? WHERE id = ?').run(loc1, campaignId);

  const pcInsert = db.prepare(
    `INSERT INTO characters (
      campaign_id, name, player_name, race, char_class, level, hp, max_hp, ac,
      stats_json, inventory_json, conditions_json, traits, ideals, bonds, flaws, oaths, secrets
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '[]', ?, ?, ?, ?, ?, ?)`
  );

  const [lyra, kael, thorek] = seed.pcs;
  const insertPc = (
    pc: (typeof seed.pcs)[number],
    hp: number,
    ac: number,
    stats: CharacterStats
  ): number =>
    Number(
      pcInsert.run(
        campaignId,
        pc.name,
        pc.playerName,
        pc.race,
        pc.charClass,
        4,
        hp,
        hp,
        ac,
        JSON.stringify(stats),
        JSON.stringify(pc.inventory),
        pc.traits,
        pc.ideals,
        pc.bonds,
        pc.flaws,
        pc.oaths,
        pc.secrets
      ).lastInsertRowid
    );

  const lyraId = insertPc(lyra, 36, 18, { str: 16, dex: 10, con: 14, int: 10, wis: 12, cha: 16 });
  const kaelId = insertPc(kael, 27, 15, { str: 9, dex: 18, con: 12, int: 14, wis: 11, cha: 14 });
  const thorekId = insertPc(thorek, 34, 17, { str: 14, dex: 8, con: 16, int: 12, wis: 17, cha: 10 });

  const npcInsert = db.prepare(
    `INSERT INTO npcs (campaign_id, name, role, personality, goals, secrets, status, location_id, attitude_by_pc_json)
     VALUES (?, ?, ?, ?, ?, ?, 'vivo', ?, ?)`
  );

  const npcAttitudes = [
    { [lyraId]: 10, [kaelId]: -15, [thorekId]: 20 },
    { [lyraId]: 25, [kaelId]: -30, [thorekId]: 5 },
    { [lyraId]: -25, [kaelId]: 15, [thorekId]: -10 },
  ];
  seed.npcs.forEach((npc, idx) => {
    npcInsert.run(
      campaignId,
      npc.name,
      npc.role,
      npc.personality,
      npc.goals,
      npc.secrets,
      loc1,
      JSON.stringify(npcAttitudes[idx])
    );
  });

  const threadInsert = db.prepare(
    `INSERT INTO plot_threads (campaign_id, title, description, urgency, status, linked_entities_json)
     VALUES (?, ?, ?, ?, 'active', ?)`
  );
  const threadUrgency = [4, 5, 4];
  seed.threads.forEach((thread, idx) => {
    threadInsert.run(
      campaignId,
      thread.title,
      thread.description,
      threadUrgency[idx],
      JSON.stringify(thread.linkedEntities)
    );
  });

  const railInsert = db.prepare(
    `INSERT INTO sacred_rails (campaign_id, rule_text, enabled) VALUES (?, ?, 1)`
  );
  for (const rule of seed.rails) railInsert.run(campaignId, rule);

  const eventInsert = db.prepare(
    `INSERT INTO canonical_events (campaign_id, session_number, summary, tags_json) VALUES (?, 1, ?, ?)`
  );
  for (const ev of seed.events) eventInsert.run(campaignId, ev.summary, JSON.stringify(ev.tags));

  db.prepare(
    `INSERT INTO messages (campaign_id, sender_name, sender_role, source, content)
     VALUES (?, ?, 'dm', 'system', ?)`
  ).run(campaignId, tr(lang, 'sys.senderName'), seed.welcome);

  seedDefaultTokensIfEmpty(campaignId);
}

export function listCampaigns(): Campaign[] {
  const rows = db.prepare('SELECT * FROM campaigns ORDER BY id ASC').all() as Row[];
  return rows.map((r) => mapCampaign(r, false));
}

export function getCampaign(campaignId: number, includeSecrets = false): Campaign | null {
  const row = db.prepare('SELECT * FROM campaigns WHERE id = ?').get(campaignId) as Row | undefined;
  return row ? mapCampaign(row, includeSecrets) : null;
}

/** Lingua della campagna (default di configurazione se la campagna non esiste). */
export function getCampaignLanguage(campaignId: number | null | undefined): Language {
  if (campaignId === null || campaignId === undefined) return config.defaultLanguage;
  const row = db.prepare('SELECT language FROM campaigns WHERE id = ?').get(campaignId) as Row | undefined;
  if (!row) return config.defaultLanguage;
  return row.language === 'en' ? 'en' : 'it';
}

/** True se la campagna ha un proprio PIN DM (secondo lucchetto oltre alla sessione DM). */
export function campaignHasOwnDmPin(campaignId: number): boolean {
  const row = db.prepare('SELECT dm_pin FROM campaigns WHERE id = ?').get(campaignId) as Row | undefined;
  return Boolean(String(row?.dm_pin ?? '').trim());
}

export function verifyCampaignDmPin(campaignId: number, pin: string): boolean {
  const row = db.prepare('SELECT dm_pin FROM campaigns WHERE id = ?').get(campaignId) as Row | undefined;
  const ownPin = String(row?.dm_pin ?? '').trim();
  if (!ownPin) return true;
  return safePinEqual(pin.trim(), ownPin);
}

// --- Codici di accesso al tavolo (join code) ---
/** Alfabeto senza caratteri ambigui (niente 0/O, 1/I/L). */
const JOIN_CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const JOIN_CODE_LENGTH = 6;

export function generateJoinCode(): string {
  let out = '';
  for (let i = 0; i < JOIN_CODE_LENGTH; i++) {
    out += JOIN_CODE_ALPHABET[crypto.randomInt(JOIN_CODE_ALPHABET.length)];
  }
  return out;
}

/** Assegna un codice di accesso alle campagne che non lo hanno ancora (campagne nuove ed esistenti). */
export function ensureJoinCodes(): void {
  const rows = db.prepare("SELECT id FROM campaigns WHERE join_code = '' OR join_code IS NULL").all() as Row[];
  const upd = db.prepare('UPDATE campaigns SET join_code = ? WHERE id = ?');
  for (const r of rows) upd.run(generateJoinCode(), Number(r.id));
}

export function getCampaignJoinCode(campaignId: number): string | null {
  const row = db.prepare('SELECT join_code FROM campaigns WHERE id = ?').get(campaignId) as Row | undefined;
  return row ? String(row.join_code ?? '') : null;
}

export function regenerateCampaignJoinCode(campaignId: number): string | null {
  const code = generateJoinCode();
  const res = db.prepare('UPDATE campaigns SET join_code = ? WHERE id = ?').run(code, campaignId);
  return res.changes > 0 ? code : null;
}

/** Epoca attuale delle sessioni giocatore/TV della campagna (null se la campagna non esiste). */
export function getCampaignSessionEpoch(campaignId: number): number | null {
  if (!Number.isInteger(campaignId) || campaignId <= 0) return null;
  const row = db.prepare('SELECT session_epoch FROM campaigns WHERE id = ?').get(campaignId) as Row | undefined;
  return row ? Number(row.session_epoch ?? 0) : null;
}

/** Incrementa l'epoca: tutte le sessioni giocatore/TV già emesse per la campagna smettono di valere. */
export function bumpCampaignSessionEpoch(campaignId: number): number | null {
  const res = db.prepare('UPDATE campaigns SET session_epoch = session_epoch + 1 WHERE id = ?').run(campaignId);
  return res.changes > 0 ? getCampaignSessionEpoch(campaignId) : null;
}

/** True se il DM ha aperto la campagna agli ingressi senza codice dalla rete di casa. */
export function getCampaignLanJoin(campaignId: number): boolean {
  if (!Number.isInteger(campaignId) || campaignId <= 0) return false;
  const row = db.prepare('SELECT lan_join FROM campaigns WHERE id = ?').get(campaignId) as Row | undefined;
  return Boolean(row && Number(row.lan_join) === 1);
}

/** Accende o spegne l'ingresso senza codice dalla rete di casa. Ritorna false se la campagna non esiste. */
export function setCampaignLanJoin(campaignId: number, enabled: boolean): boolean {
  const res = db.prepare('UPDATE campaigns SET lan_join = ? WHERE id = ?').run(enabled ? 1 : 0, campaignId);
  return res.changes > 0;
}

export interface LobbyCharacter {
  id: number;
  name: string;
  race: string;
  charClass: string;
  level: number;
  portraitUrl: string | null;
}

export interface LobbyCampaign {
  id: number;
  title: string;
  setting: string;
  language: Language;
  hasDmPin: boolean;
  characters: LobbyCharacter[];
}

/** URL pubblico del ritratto di un personaggio nella Lobby (servito da una route dedicata). */
export function lobbyPortraitUrl(characterId: number): string {
  return `/api/lobby/portraits/${characterId}`;
}

/** Elenco pubblico delle campagne: solo i campi che servono alla Lobby prima di entrare. */
export function listLobbyCampaigns(): LobbyCampaign[] {
  const rows = db.prepare('SELECT id, title, setting, language, dm_pin FROM campaigns ORDER BY id ASC').all() as Row[];
  const charStmt = db.prepare(
    'SELECT id, name, race, char_class, level, reference_image_path FROM characters WHERE campaign_id = ? ORDER BY id ASC'
  );
  return rows.map((r) => ({
    id: Number(r.id),
    title: String(r.title),
    setting: String(r.setting),
    language: r.language === 'en' ? 'en' : 'it',
    hasDmPin: Boolean(String(r.dm_pin ?? '').trim()),
    characters: (charStmt.all(Number(r.id)) as Row[]).map((c) => ({
      id: Number(c.id),
      name: String(c.name),
      race: String(c.race),
      charClass: String(c.char_class),
      level: Number(c.level),
      portraitUrl: isGeneratedPath(c.reference_image_path) ? lobbyPortraitUrl(Number(c.id)) : null,
    })),
  }));
}

function isGeneratedPath(value: unknown): value is string {
  return typeof value === 'string' && value.startsWith('/generated/') && !value.includes('..');
}

/** Percorso /generated/... del ritratto di un personaggio, se esiste. */
export function getCharacterPortraitPath(characterId: number): string | null {
  const row = db.prepare('SELECT reference_image_path FROM characters WHERE id = ?').get(characterId) as Row | undefined;
  return isGeneratedPath(row?.reference_image_path) ? row.reference_image_path : null;
}

export function getCharacterBrief(characterId: number): { id: number; campaignId: number; name: string } | null {
  const row = db.prepare('SELECT id, campaign_id, name FROM characters WHERE id = ?').get(characterId) as Row | undefined;
  return row ? { id: Number(row.id), campaignId: Number(row.campaign_id), name: String(row.name) } : null;
}

function normalizeEntityName(name: string): string {
  return String(name ?? '').trim().toLowerCase();
}

export function getCampaignSnapshot(
  campaignId: number,
  role: Role,
  viewerCharacterId: number | null = null
): CampaignSnapshot | null {
  const includeSecrets = role === 'dm';
  const campaign = getCampaign(campaignId, includeSecrets);
  if (!campaign) return null;

  const characters = (
    db.prepare('SELECT * FROM characters WHERE campaign_id = ? ORDER BY id ASC').all(campaignId) as Row[]
  ).map((r) => mapCharacter(r, includeSecrets));

  const npcs = (
    db.prepare('SELECT * FROM npcs WHERE campaign_id = ? ORDER BY id ASC').all(campaignId) as Row[]
  ).map((r) => mapNpc(r, includeSecrets));

  const allMonsters = (
    db.prepare('SELECT * FROM campaign_monsters WHERE campaign_id = ? ORDER BY id DESC').all(campaignId) as Row[]
  ).map(mapCampaignMonster);
  const campaignMonsters = includeSecrets ? allMonsters : [];

  const charById = new Map(characters.map((c) => [c.id, c]));
  const npcById = new Map(npcs.map((n) => [n.id, n]));
  const monsterById = new Map(allMonsters.map((m) => [m.id, m]));

  const locations = (
    db.prepare('SELECT * FROM locations WHERE campaign_id = ? ORDER BY id ASC').all(campaignId) as Row[]
  ).map((r) => {
    const loc = mapLocation(r);
    const visibleActors = includeSecrets
      ? loc.sceneCast
      : loc.sceneCast.filter((a) => !a.hiddenFromPlayers);
    const syncedActors = visibleActors.map((a) => {
      let freshImg = a.imageUrl;
      if (a.entityType === 'pc') {
        const pc = charById.get(a.entityId);
        if (pc) freshImg = pc.fullBodyImageUrl || pc.referenceImagePath || a.imageUrl;
      } else if (a.entityType === 'npc') {
        const npc = npcById.get(a.entityId);
        if (npc) freshImg = npc.fullBodyImageUrl || npc.referenceImagePath || a.imageUrl;
      } else if (a.entityType === 'monster') {
        const m = monsterById.get(a.entityId);
        if (m) freshImg = m.fullBodyImageUrl || m.imageUrl || a.imageUrl;
      }
      return { ...a, imageUrl: freshImg };
    });
    return { ...loc, sceneCast: syncedActors };
  });

  const activeLocation = locations.find((l) => l.id === campaign.activeLocationId) ?? locations[0] ?? null;
  const rawTokens = (
    db.prepare('SELECT * FROM map_tokens WHERE campaign_id = ? ORDER BY id ASC').all(campaignId) as Row[]
  ).map(mapToken);

  const revealedSet = activeLocation ? new Set(activeLocation.fogRevealed) : null;
  const mapTokens = includeSecrets
    ? rawTokens
    : rawTokens.filter((t) => {
        if (t.hiddenFromPlayers) return false;
        if (
          activeLocation &&
          t.locationId === activeLocation.id &&
          activeLocation.fogEnabled &&
          t.entityType !== 'pc' &&
          revealedSet &&
          !revealedSet.has(`${t.x},${t.y}`)
        ) {
          return false;
        }
        return true;
      });

  const plotThreads = (
    db.prepare('SELECT * FROM plot_threads WHERE campaign_id = ? ORDER BY urgency DESC, id ASC').all(campaignId) as Row[]
  ).map(mapPlotThread);

  // Le trame sono pianificazione del DM: giocatori e TV non ne ricevono nulla, nemmeno indirettamente
  // (collegamenti che le nominano, posizioni dei loro nodi nel World Graph, tag degli eventi canonici).
  const threadTitles = new Set(plotThreads.map((th) => normalizeEntityName(th.title)).filter(Boolean));
  if (!includeSecrets && campaign.worldGraph) {
    campaign.worldGraph.positions = Object.fromEntries(
      Object.entries(campaign.worldGraph.positions).filter(([nodeId]) => !nodeId.startsWith('thread-'))
    );
  }

  const canonicalEvents = (
    db.prepare('SELECT * FROM canonical_events WHERE campaign_id = ? ORDER BY id DESC LIMIT 40').all(campaignId) as Row[]
  )
    .map(mapCanonicalEvent)
    .map((ev) =>
      includeSecrets ? ev : { ...ev, tags: ev.tags.filter((tag) => !threadTitles.has(normalizeEntityName(tag))) }
    );

  const sacredRails = (
    db.prepare('SELECT * FROM sacred_rails WHERE campaign_id = ? ORDER BY id ASC').all(campaignId) as Row[]
  ).map(mapSacredRail);

  const pendingProposals = includeSecrets
    ? (
        db
          .prepare(`SELECT * FROM pending_proposals WHERE campaign_id = ? AND status = 'pending' ORDER BY id DESC LIMIT 20`)
          .all(campaignId) as Row[]
      ).map(mapProposal)
    : [];

  const rawMessages = (
    db.prepare('SELECT * FROM messages WHERE campaign_id = ? ORDER BY id DESC LIMIT 80').all(campaignId) as Row[]
  )
    .reverse()
    .map(mapMessage);

  const messages = includeSecrets
    ? rawMessages
    : rawMessages.filter((m) => {
        if (m.metadata?.secretDm) return false;
        const targetCharId = m.metadata?.whisperToCharacterId;
        if (m.metadata?.isWhisper) {
          if (viewerCharacterId === null) return false;
          return m.characterId === viewerCharacterId || Number(targetCharId) === viewerCharacterId;
        }
        return true;
      });

  const rawCombat = (
    db
      .prepare('SELECT * FROM combat_entries WHERE campaign_id = ? ORDER BY initiative DESC, id ASC')
      .all(campaignId) as Row[]
  ).map(mapCombatEntry);
  const combatEntries = includeSecrets ? rawCombat : rawCombat.filter((c) => !c.hiddenFromPlayers);

  const sessionRecaps = (
    db
      .prepare('SELECT * FROM session_recaps WHERE campaign_id = ? ORDER BY session_number DESC, id DESC LIMIT 20')
      .all(campaignId) as Row[]
  ).map(mapSessionRecap);

  const sourceDocuments = includeSecrets
    ? (
        db.prepare('SELECT * FROM source_documents WHERE campaign_id = ? ORDER BY id DESC').all(campaignId) as Row[]
      ).map(mapSourceDocument)
    : [];

  const allItems = (
    db.prepare('SELECT * FROM campaign_items WHERE campaign_id = ? ORDER BY id DESC').all(campaignId) as Row[]
  ).map((r) => mapCampaignItem(r, includeSecrets));
  const campaignItems = includeSecrets ? allItems : allItems.filter((it) => it.revealedToPlayers);

  const allRelations = (
    db.prepare('SELECT * FROM entity_relations WHERE campaign_id = ? ORDER BY id DESC').all(campaignId) as Row[]
  ).map(mapEntityRelation);
  const visibleNames = new Set(
    [...characters, ...npcs, ...locations, ...campaignItems].map((e) => normalizeEntityName(e.name)).filter(Boolean)
  );
  // Stessa risoluzione del World Graph: nome esatto, altrimenti corrispondenza parziale.
  const namesPlotThread = (name: string): boolean => {
    const q = normalizeEntityName(name);
    if (!q || threadTitles.size === 0) return false;
    if (threadTitles.has(q)) return true;
    if (visibleNames.has(q)) return false;
    for (const title of threadTitles) if (title.includes(q) || q.includes(title)) return true;
    return false;
  };
  const entityRelations = includeSecrets
    ? allRelations
    : allRelations.filter((rel) => !rel.secretDm && !namesPlotThread(rel.sourceName) && !namesPlotThread(rel.targetName));

  const sessionPlanBeats = includeSecrets
    ? (
        db
          .prepare('SELECT * FROM session_plans WHERE campaign_id = ? ORDER BY session_number DESC, order_index ASC, id ASC')
          .all(campaignId) as Row[]
      ).map(mapSessionPlanBeat)
    : [];

  return {
    campaign,
    characters,
    npcs,
    locations,
    mapTokens,
    combatEntries,
    sessionRecaps,
    sourceDocuments,
    campaignMonsters,
    campaignItems,
    entityRelations,
    sessionPlanBeats,
    // Pianificazione del DM: binari sacri e trame solo al DM (B2).
    plotThreads: includeSecrets ? plotThreads : [],
    canonicalEvents,
    sacredRails: includeSecrets ? sacredRails : [],
    pendingProposals,
    messages,
    ...(includeSecrets ? { history: getHistoryInfo(campaignId) } : {}),
  };
}

export function addMessage(params: {
  campaignId: number;
  senderName: string;
  senderRole: Role;
  characterId?: number | null;
  source: ChatMessage['source'];
  content: string;
  metadata?: Record<string, unknown> | null;
}): ChatMessage {
  const res = db
    .prepare(
      `INSERT INTO messages (campaign_id, sender_name, sender_role, character_id, source, content, metadata_json)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      params.campaignId,
      params.senderName,
      params.senderRole,
      params.characterId ?? null,
      params.source,
      params.content,
      params.metadata ? JSON.stringify(params.metadata) : null
    );
  const row = db.prepare('SELECT * FROM messages WHERE id = ?').get(Number(res.lastInsertRowid)) as Row;
  return mapMessage(row);
}

export function updateTension(campaignId: number, value: number, isDelta = false): number {
  const camp = getCampaign(campaignId);
  if (!camp) return 0;
  const next = Math.max(0, Math.min(100, isDelta ? camp.tension + value : value));
  db.prepare('UPDATE campaigns SET tension = ? WHERE id = ?').run(next, campaignId);
  return next;
}

export function updateCampaignAudio(
  campaignId: number,
  patch: {
    mode?: AudioMode;
    music?: AudioMusic;
    ambience?: AudioAmbience;
    secondaryAmbience?: AudioAmbience;
  }
): Campaign | null {
  const camp = getCampaign(campaignId);
  if (!camp) return null;
  db.prepare(
    `UPDATE campaigns
     SET audio_mode = COALESCE(?, audio_mode),
         current_music = COALESCE(?, current_music),
         current_ambience = COALESCE(?, current_ambience),
         secondary_ambience = COALESCE(?, secondary_ambience)
     WHERE id = ?`
  ).run(
    patch.mode ?? null,
    patch.music ?? null,
    patch.ambience ?? null,
    patch.secondaryAmbience ?? null,
    campaignId
  );
  return getCampaign(campaignId);
}

export function updateCampaignSessionSettings(
  campaignId: number,
  patch: {
    sessionMode?: SessionMode;
    tableAudioOutput?: TableAudioOutput;
    inPersonMicMode?: InPersonMicMode;
  }
): Campaign | null {
  const camp = getCampaign(campaignId);
  if (!camp) return null;
  db.prepare(
    `UPDATE campaigns
     SET session_mode = COALESCE(?, session_mode),
         table_audio_output = COALESCE(?, table_audio_output),
         in_person_mic_mode = COALESCE(?, in_person_mic_mode)
     WHERE id = ?`
  ).run(
    patch.sessionMode ?? null,
    patch.tableAudioOutput ?? null,
    patch.inPersonMicMode ?? null,
    campaignId
  );
  return getCampaign(campaignId);
}

export function setStageMode(campaignId: number, stageMode: StageMode): Campaign | null {
  db.prepare('UPDATE campaigns SET stage_mode = ? WHERE id = ?').run(stageMode, campaignId);
  return getCampaign(campaignId);
}

export function setActiveLocation(campaignId: number, locationId: number): Location | null {
  const loc = db
    .prepare('SELECT * FROM locations WHERE id = ? AND campaign_id = ?')
    .get(locationId, campaignId) as Row | undefined;
  if (!loc) return null;
  db.prepare('UPDATE campaigns SET active_location_id = ?, current_music = ?, current_ambience = ? WHERE id = ?').run(
    locationId,
    String(loc.mood),
    String(loc.ambience),
    campaignId
  );
  return mapLocation(loc);
}

export function setLocationImage(locationId: number, imageUrl: string): Location | null {
  db.prepare('UPDATE locations SET image_url = ? WHERE id = ?').run(imageUrl, locationId);
  const row = db.prepare('SELECT * FROM locations WHERE id = ?').get(locationId) as Row | undefined;
  return row ? mapLocation(row) : null;
}

export function updateCharacter(
  characterId: number,
  patch: Partial<{
    name: string;
    race: string;
    charClass: string;
    level: number;
    hp: number;
    maxHp: number;
    ac: number;
    inspiration: boolean;
    stats: CharacterStats;
    conditions: string[];
    inventory: string[];
    spells: string[];
    spellSlots: Record<string, SpellSlotLevel>;
    traits: string;
    ideals: string;
    bonds: string;
    flaws: string;
    oaths: string;
    secrets: string;
  }>
): Character | null {
  const row = db.prepare('SELECT * FROM characters WHERE id = ?').get(characterId) as Row | undefined;
  if (!row) return null;
  const nextMaxHp = patch.maxHp !== undefined ? Math.max(1, patch.maxHp) : Number(row.max_hp);
  const nextHp =
    patch.hp !== undefined
      ? Math.max(0, Math.min(nextMaxHp, patch.hp))
      : Math.min(nextMaxHp, Number(row.hp));
  db.prepare(
    `UPDATE characters
     SET name = COALESCE(?, name),
         race = COALESCE(?, race),
         char_class = COALESCE(?, char_class),
         level = COALESCE(?, level),
         hp = ?,
         max_hp = ?,
         ac = COALESCE(?, ac),
         inspiration = COALESCE(?, inspiration),
         stats_json = COALESCE(?, stats_json),
         conditions_json = COALESCE(?, conditions_json),
         inventory_json = COALESCE(?, inventory_json),
         spells_json = COALESCE(?, spells_json),
         spell_slots_json = COALESCE(?, spell_slots_json),
         traits = COALESCE(?, traits),
         ideals = COALESCE(?, ideals),
         bonds = COALESCE(?, bonds),
         flaws = COALESCE(?, flaws),
         oaths = COALESCE(?, oaths),
         secrets = COALESCE(?, secrets)
     WHERE id = ?`
  ).run(
    patch.name ?? null,
    patch.race ?? null,
    patch.charClass ?? null,
    patch.level ?? null,
    nextHp,
    nextMaxHp,
    patch.ac ?? null,
    patch.inspiration === undefined ? null : patch.inspiration ? 1 : 0,
    patch.stats ? JSON.stringify(patch.stats) : null,
    patch.conditions ? JSON.stringify(patch.conditions) : null,
    patch.inventory ? JSON.stringify(patch.inventory) : null,
    patch.spells ? JSON.stringify(patch.spells) : null,
    patch.spellSlots ? JSON.stringify(patch.spellSlots) : null,
    patch.traits ?? null,
    patch.ideals ?? null,
    patch.bonds ?? null,
    patch.flaws ?? null,
    patch.oaths ?? null,
    patch.secrets ?? null,
    characterId
  );
  db.prepare(`UPDATE map_tokens SET hp = ?, max_hp = ? WHERE entity_type = 'pc' AND entity_id = ?`).run(
    nextHp,
    nextMaxHp,
    characterId
  );
  const updated = db.prepare('SELECT * FROM characters WHERE id = ?').get(characterId) as Row;
  return mapCharacter(updated, true);
}

export function restCharacter(characterId: number, kind: 'short' | 'long'): Character | null {
  const row = db.prepare('SELECT * FROM characters WHERE id = ?').get(characterId) as Row | undefined;
  if (!row) return null;
  const char = mapCharacter(row, true);
  if (kind === 'short') {
    const heal = Math.max(1, Math.ceil(char.maxHp * 0.25));
    return updateCharacter(characterId, { hp: Math.min(char.maxHp, char.hp + heal) });
  }
  const resetSlots: Record<string, SpellSlotLevel> = {};
  for (const [lvl, val] of Object.entries(char.spellSlots)) {
    resetSlots[lvl] = { max: val.max, used: 0 };
  }
  return updateCharacter(characterId, {
    hp: char.maxHp,
    conditions: [],
    spellSlots: resetSlots,
  });
}

export function updateNpc(
  npcId: number,
  patch: Partial<{
    name: string;
    role: string;
    personality: string;
    goals: string;
    status: Npc['status'];
    voiceId: string;
    locationId: number | null;
    secrets: string;
    attitudeByPc: Record<string, number>;
  }>
): Npc | null {
  const row = db.prepare('SELECT * FROM npcs WHERE id = ?').get(npcId) as Row | undefined;
  if (!row) return null;
  db.prepare(
    `UPDATE npcs
     SET name = COALESCE(?, name),
         role = COALESCE(?, role),
         personality = COALESCE(?, personality),
         goals = COALESCE(?, goals),
         status = COALESCE(?, status),
         voice_id = COALESCE(?, voice_id),
         location_id = COALESCE(?, location_id),
         secrets = COALESCE(?, secrets),
         attitude_by_pc_json = COALESCE(?, attitude_by_pc_json)
     WHERE id = ?`
  ).run(
    patch.name ?? null,
    patch.role ?? null,
    patch.personality ?? null,
    patch.goals ?? null,
    patch.status ?? null,
    patch.voiceId ?? null,
    patch.locationId === undefined ? null : patch.locationId,
    patch.secrets ?? null,
    patch.attitudeByPc ? JSON.stringify(patch.attitudeByPc) : null,
    npcId
  );
  const updated = db.prepare('SELECT * FROM npcs WHERE id = ?').get(npcId) as Row;
  return mapNpc(updated, true);
}

export function addSacredRail(campaignId: number, ruleText: string): SacredRail {
  const res = db
    .prepare('INSERT INTO sacred_rails (campaign_id, rule_text, enabled) VALUES (?, ?, 1)')
    .run(campaignId, ruleText.trim());
  const row = db.prepare('SELECT * FROM sacred_rails WHERE id = ?').get(Number(res.lastInsertRowid)) as Row;
  return mapSacredRail(row);
}

export function toggleSacredRail(railId: number, enabled: boolean): SacredRail | null {
  db.prepare('UPDATE sacred_rails SET enabled = ? WHERE id = ?').run(enabled ? 1 : 0, railId);
  const row = db.prepare('SELECT * FROM sacred_rails WHERE id = ?').get(railId) as Row | undefined;
  return row ? mapSacredRail(row) : null;
}

export function deleteSacredRail(railId: number): boolean {
  const res = db.prepare('DELETE FROM sacred_rails WHERE id = ?').run(railId);
  return res.changes > 0;
}

export function addPlotThread(
  campaignId: number,
  data: { title: string; description: string; urgency?: number; linkedEntities?: string[] }
): PlotThread {
  const res = db
    .prepare(
      `INSERT INTO plot_threads (campaign_id, title, description, urgency, status, linked_entities_json)
       VALUES (?, ?, ?, ?, 'active', ?)`
    )
    .run(
      campaignId,
      data.title.trim(),
      data.description.trim(),
      Math.max(1, Math.min(5, data.urgency ?? 3)),
      JSON.stringify(data.linkedEntities ?? [])
    );
  const row = db.prepare('SELECT * FROM plot_threads WHERE id = ?').get(Number(res.lastInsertRowid)) as Row;
  return mapPlotThread(row);
}

export function updatePlotThreadStatus(threadId: number, status: PlotThread['status']): PlotThread | null {
  db.prepare('UPDATE plot_threads SET status = ? WHERE id = ?').run(status, threadId);
  const row = db.prepare('SELECT * FROM plot_threads WHERE id = ?').get(threadId) as Row | undefined;
  return row ? mapPlotThread(row) : null;
}

export function deletePlotThread(threadId: number): { ok: boolean; campaignId: number | null } {
  const row = db.prepare('SELECT campaign_id FROM plot_threads WHERE id = ?').get(threadId) as Row | undefined;
  if (!row) return { ok: false, campaignId: null };
  const campaignId = Number(row.campaign_id);
  const res = db.prepare('DELETE FROM plot_threads WHERE id = ?').run(threadId);
  return { ok: res.changes > 0, campaignId };
}

export function addCanonicalEvent(
  campaignId: number,
  summary: string,
  tags: string[] = [],
  embedding: number[] | null = null,
  sessionNumber = 1
): CanonicalEvent {
  const res = db
    .prepare(
      `INSERT INTO canonical_events (campaign_id, session_number, summary, tags_json, embedding_json)
       VALUES (?, ?, ?, ?, ?)`
    )
    .run(
      campaignId,
      sessionNumber,
      summary.trim(),
      JSON.stringify(tags),
      embedding ? JSON.stringify(embedding) : null
    );
  const row = db.prepare('SELECT * FROM canonical_events WHERE id = ?').get(Number(res.lastInsertRowid)) as Row;
  return mapCanonicalEvent(row);
}

export function getCanonicalEventsWithEmbeddings(
  campaignId: number
): Array<CanonicalEvent & { embedding: number[] | null }> {
  const rows = db
    .prepare('SELECT * FROM canonical_events WHERE campaign_id = ? ORDER BY id DESC LIMIT 100')
    .all(campaignId) as Row[];
  return rows.map((r) => ({
    ...mapCanonicalEvent(r),
    embedding: parseJson<number[] | null>(r.embedding_json, null),
  }));
}

export function createProposal(
  campaignId: number,
  type: ProposalType,
  title: string,
  payload: Record<string, unknown>
): PendingProposal | null {
  // Evita duplicati identici pendenti
  const dup = db
    .prepare(
      `SELECT id FROM pending_proposals WHERE campaign_id = ? AND status = 'pending' AND title = ? LIMIT 1`
    )
    .get(campaignId, title) as Row | undefined;
  if (dup) return null;

  const res = db
    .prepare(
      `INSERT INTO pending_proposals (campaign_id, type, title, payload_json, status)
       VALUES (?, ?, ?, ?, 'pending')`
    )
    .run(campaignId, type, title, JSON.stringify(payload));
  const row = db.prepare('SELECT * FROM pending_proposals WHERE id = ?').get(Number(res.lastInsertRowid)) as Row;
  return mapProposal(row);
}

export function resolveProposal(
  proposalId: number,
  action: 'accept' | 'reject',
  embeddingForFact: number[] | null = null
): { proposal: PendingProposal; appliedEvent?: CanonicalEvent } | null {
  const row = db.prepare('SELECT * FROM pending_proposals WHERE id = ?').get(proposalId) as Row | undefined;
  if (!row) return null;
  const proposal = mapProposal(row);
  const nextStatus = action === 'accept' ? 'accepted' : 'rejected';
  db.prepare('UPDATE pending_proposals SET status = ? WHERE id = ?').run(nextStatus, proposalId);
  proposal.status = nextStatus;

  if (action !== 'accept') {
    return { proposal };
  }

  let appliedEvent: CanonicalEvent | undefined;
  const p = proposal.payload;

  if (proposal.type === 'canonical_fact') {
    const summary = typeof p.summary === 'string' && p.summary ? p.summary : proposal.title;
    const tags = Array.isArray(p.tags) ? p.tags.map(String) : [];
    appliedEvent = addCanonicalEvent(proposal.campaignId, summary, tags, embeddingForFact);
  } else if (proposal.type === 'npc_attitude') {
    const npcName = String(p.npcName ?? '');
    const pcName = String(p.pcName ?? '');
    const delta = Number(p.delta ?? 0);
    const npcs = db.prepare('SELECT * FROM npcs WHERE campaign_id = ?').all(proposal.campaignId) as Row[];
    const pcs = db.prepare('SELECT * FROM characters WHERE campaign_id = ?').all(proposal.campaignId) as Row[];
    const npc = npcs.find((n) => String(n.name).toLowerCase().includes(npcName.toLowerCase()));
    const pc = pcs.find((c) => String(c.name).toLowerCase().includes(pcName.toLowerCase()));
    if (npc && pc) {
      const attitudes = parseJson<Record<string, number>>(npc.attitude_by_pc_json, {});
      const key = String(pc.id);
      attitudes[key] = Math.max(-100, Math.min(100, (attitudes[key] ?? 0) + delta));
      db.prepare('UPDATE npcs SET attitude_by_pc_json = ? WHERE id = ?').run(
        JSON.stringify(attitudes),
        Number(npc.id)
      );
    }
    appliedEvent = addCanonicalEvent(
      proposal.campaignId,
      `${proposal.title}${p.reason ? ` (${String(p.reason)})` : ''}`,
      [npcName, pcName].filter(Boolean),
      embeddingForFact
    );
  } else if (proposal.type === 'plot_thread') {
    addPlotThread(proposal.campaignId, {
      title: String(p.title ?? proposal.title),
      description: String(p.description ?? proposal.title),
      urgency: Number(p.urgency ?? 3),
      linkedEntities: Array.isArray(p.linkedEntities) ? p.linkedEntities.map(String) : [],
    });
  } else if (proposal.type === 'pc_status') {
    const pcName = String(p.pcName ?? '');
    const hpDelta = Number(p.hpDelta ?? 0);
    const pcs = db.prepare('SELECT * FROM characters WHERE campaign_id = ?').all(proposal.campaignId) as Row[];
    const pc = pcs.find((c) => String(c.name).toLowerCase().includes(pcName.toLowerCase()));
    if (pc && hpDelta !== 0) {
      updateCharacter(Number(pc.id), { hp: Number(pc.hp) + hpDelta });
    }
    appliedEvent = addCanonicalEvent(proposal.campaignId, proposal.title, [pcName].filter(Boolean), embeddingForFact);
  }

  return { proposal, appliedEvent };
}

// --- Sprint 3 CRUD: Campaigns, Locations, PCs, NPCs, Portraits & Tactical Map ---

export function createCampaign(data: {
  title: string;
  setting: string;
  stylePrompt?: string;
  loraName?: string;
  chaosLevel?: number;
  language?: Language;
}): Campaign {
  const lang: Language = data.language ?? config.defaultLanguage;
  const res = db
    .prepare(
      `INSERT INTO campaigns (title, setting, style_prompt, lora_name, chaos_level, tension, stage_mode, audio_mode, current_music, current_ambience, language)
       VALUES (?, ?, ?, ?, ?, 20, 'scene', 'auto', 'calm', 'none', ?)`
    )
    .run(
      data.title.trim(),
      data.setting.trim() || tr(lang, 'campaign.defaultSetting'),
      (data.stylePrompt ?? 'high fantasy digital illustration, warm sunlight, vivid colors, rich detail').trim(),
      (data.loraName ?? '').trim(),
      Math.max(1, Math.min(5, data.chaosLevel ?? 3)),
      lang
    );
  const campaignId = Number(res.lastInsertRowid);
  const locRes = db
    .prepare(
      `INSERT INTO locations (campaign_id, name, description, mood, ambience, fog_enabled)
       VALUES (?, ?, ?, 'calm', 'none', 1)`
    )
    .run(campaignId, tr(lang, 'location.startName'), tr(lang, 'location.startDescription'));
  db.prepare('UPDATE campaigns SET active_location_id = ? WHERE id = ?').run(Number(locRes.lastInsertRowid), campaignId);
  db.prepare(
    `INSERT INTO messages (campaign_id, sender_name, sender_role, source, content)
     VALUES (?, ?, 'dm', 'system', ?)`
  ).run(campaignId, tr(lang, 'sys.senderName'), tr(lang, 'sys.campaignStarted', { title: data.title.trim() }));
  db.prepare('UPDATE campaigns SET join_code = ? WHERE id = ?').run(generateJoinCode(), campaignId);
  return getCampaign(campaignId)!;
}

export function updateCampaign(
  campaignId: number,
  patch: Partial<{
    title: string;
    setting: string;
    stylePrompt: string;
    loraName: string;
    chaosLevel: number;
    dmPin: string;
    dmNotes: string;
    language: Language;
  }>
): Campaign | null {
  const camp = getCampaign(campaignId, true);
  if (!camp) return null;
  db.prepare(
    `UPDATE campaigns
     SET title = COALESCE(?, title),
         setting = COALESCE(?, setting),
         style_prompt = COALESCE(?, style_prompt),
         lora_name = COALESCE(?, lora_name),
         chaos_level = COALESCE(?, chaos_level),
         dm_pin = COALESCE(?, dm_pin),
         dm_notes = COALESCE(?, dm_notes),
         language = COALESCE(?, language)
     WHERE id = ?`
  ).run(
    patch.title ?? null,
    patch.setting ?? null,
    patch.stylePrompt ?? null,
    patch.loraName ?? null,
    patch.chaosLevel ?? null,
    patch.dmPin ?? null,
    patch.dmNotes ?? null,
    isLanguage(patch.language) ? patch.language : null,
    campaignId
  );
  return getCampaign(campaignId, true);
}

export function deleteCampaign(campaignId: number): boolean {
  clearCampaignHistory(campaignId);
  const res = db.prepare('DELETE FROM campaigns WHERE id = ?').run(campaignId);
  return res.changes > 0;
}

export function createLocation(
  campaignId: number,
  data: { name: string; description: string; mood?: AudioMusic; ambience?: AudioAmbience }
): Location {
  const res = db
    .prepare(
      `INSERT INTO locations (campaign_id, name, description, mood, ambience, fog_enabled)
       VALUES (?, ?, ?, ?, ?, 1)`
    )
    .run(
      campaignId,
      data.name.trim(),
      data.description.trim() || data.name.trim(),
      data.mood ?? 'mystery',
      data.ambience ?? 'none'
    );
  const row = db.prepare('SELECT * FROM locations WHERE id = ?').get(Number(res.lastInsertRowid)) as Row;
  return mapLocation(row);
}

export function updateLocationMap(
  locationId: number,
  patch: Partial<{
    mapImageUrl: string | null;
    gridCols: number;
    gridRows: number;
    fogEnabled: boolean;
    fogRevealed: string[];
  }>
): Location | null {
  const row = db.prepare('SELECT * FROM locations WHERE id = ?').get(locationId) as Row | undefined;
  if (!row) return null;
  db.prepare(
    `UPDATE locations
     SET map_image_url = COALESCE(?, map_image_url),
         grid_cols = COALESCE(?, grid_cols),
         grid_rows = COALESCE(?, grid_rows),
         fog_enabled = COALESCE(?, fog_enabled),
         fog_revealed_json = COALESCE(?, fog_revealed_json)
     WHERE id = ?`
  ).run(
    patch.mapImageUrl === undefined ? null : patch.mapImageUrl,
    patch.gridCols ? Math.max(8, Math.min(40, patch.gridCols)) : null,
    patch.gridRows ? Math.max(6, Math.min(30, patch.gridRows)) : null,
    patch.fogEnabled === undefined ? null : patch.fogEnabled ? 1 : 0,
    patch.fogRevealed ? JSON.stringify(patch.fogRevealed) : null,
    locationId
  );
  const updated = db.prepare('SELECT * FROM locations WHERE id = ?').get(locationId) as Row;
  return mapLocation(updated);
}

export function deleteLocation(locationId: number): { ok: boolean; campaignId: number | null } {
  const row = db.prepare('SELECT campaign_id FROM locations WHERE id = ?').get(locationId) as Row | undefined;
  if (!row) return { ok: false, campaignId: null };
  const campaignId = Number(row.campaign_id);

  db.prepare('DELETE FROM combat_entries WHERE location_id = ?').run(locationId);
  db.prepare('DELETE FROM map_tokens WHERE location_id = ?').run(locationId);
  const res = db.prepare('DELETE FROM locations WHERE id = ?').run(locationId);

  const campRow = db.prepare('SELECT active_location_id FROM campaigns WHERE id = ?').get(campaignId) as
    | Row
    | undefined;
  if (campRow && Number(campRow.active_location_id) === locationId) {
    const nextLoc = db
      .prepare('SELECT id FROM locations WHERE campaign_id = ? ORDER BY id ASC LIMIT 1')
      .get(campaignId) as Row | undefined;
    db.prepare('UPDATE campaigns SET active_location_id = ? WHERE id = ?').run(
      nextLoc ? Number(nextLoc.id) : null,
      campaignId
    );
  }

  return { ok: res.changes > 0, campaignId };
}

export function updateLocationSceneCast(locationId: number, sceneCast: SceneActor[]): Location | null {
  const row = db.prepare('SELECT * FROM locations WHERE id = ?').get(locationId) as Row | undefined;
  if (!row) return null;
  db.prepare('UPDATE locations SET scene_cast_json = ? WHERE id = ?').run(
    JSON.stringify(sceneCast),
    locationId
  );
  const updated = db.prepare('SELECT * FROM locations WHERE id = ?').get(locationId) as Row;
  return mapLocation(updated);
}

export function createCharacter(
  campaignId: number,
  data: {
    name: string;
    playerName?: string;
    race: string;
    charClass: string;
    level?: number;
    maxHp?: number;
    ac?: number;
    stats?: Partial<CharacterStats>;
    inventory?: string[];
    spells?: string[];
    spellSlots?: Record<string, SpellSlotLevel>;
    traits?: string;
    ideals?: string;
    bonds?: string;
    flaws?: string;
    oaths?: string;
    secrets?: string;
  }
): Character {
  const hp = Math.max(1, Number(data.maxHp ?? 24) || 24);
  const clampStat = (v: unknown, def: number) => {
    const n = Number(v);
    return Number.isFinite(n) ? Math.max(1, Math.min(30, Math.round(n))) : def;
  };
  const stats: CharacterStats = {
    str: clampStat(data.stats?.str, 14),
    dex: clampStat(data.stats?.dex, 12),
    con: clampStat(data.stats?.con, 14),
    int: clampStat(data.stats?.int, 10),
    wis: clampStat(data.stats?.wis, 12),
    cha: clampStat(data.stats?.cha, 10),
  };
  const inventory = Array.isArray(data.inventory)
    ? data.inventory.map((s) => String(s).trim()).filter(Boolean)
    : [];
  const spells = Array.isArray(data.spells)
    ? data.spells.map((s) => String(s).trim()).filter(Boolean)
    : [];
  const spellSlots: Record<string, SpellSlotLevel> =
    data.spellSlots && typeof data.spellSlots === 'object'
      ? data.spellSlots
      : {
          '1': { max: 0, used: 0 },
          '2': { max: 0, used: 0 },
          '3': { max: 0, used: 0 },
        };

  const lang = getCampaignLanguage(campaignId);
  const res = db
    .prepare(
      `INSERT INTO characters (
        campaign_id, name, player_name, race, char_class, level, hp, max_hp, ac,
        stats_json, inventory_json, spells_json, spell_slots_json, conditions_json,
        traits, ideals, bonds, flaws, oaths, secrets
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '[]', ?, ?, ?, ?, ?, ?)`
    )
    .run(
      campaignId,
      data.name.trim(),
      (data.playerName ?? '').trim() || tr(lang, 'pc.defaultPlayer'),
      (data.race ?? '').trim() || tr(lang, 'pc.defaultRace'),
      (data.charClass ?? '').trim() || tr(lang, 'pc.defaultClass'),
      Math.max(1, Math.min(20, Number(data.level ?? 3) || 3)),
      hp,
      hp,
      Math.max(8, Math.min(30, Number(data.ac ?? 15) || 15)),
      JSON.stringify(stats),
      JSON.stringify(inventory),
      JSON.stringify(spells),
      JSON.stringify(spellSlots),
      data.traits?.trim() || tr(lang, 'pc.defaultTraits'),
      data.ideals?.trim() || tr(lang, 'pc.defaultIdeals'),
      data.bonds?.trim() || tr(lang, 'pc.defaultBonds'),
      data.flaws?.trim() || tr(lang, 'pc.defaultFlaws'),
      data.oaths?.trim() || '',
      data.secrets?.trim() || ''
    );
  const row = db.prepare('SELECT * FROM characters WHERE id = ?').get(Number(res.lastInsertRowid)) as Row;
  return mapCharacter(row, true);
}

export function deleteCharacter(characterId: number): boolean {
  db.prepare(`DELETE FROM map_tokens WHERE entity_type = 'pc' AND entity_id = ?`).run(characterId);
  const res = db.prepare('DELETE FROM characters WHERE id = ?').run(characterId);
  return res.changes > 0;
}

export function setCharacterPortrait(characterId: number, imageUrl: string): Character | null {
  db.prepare('UPDATE characters SET reference_image_path = ? WHERE id = ?').run(imageUrl, characterId);
  db.prepare(`UPDATE map_tokens SET image_url = ? WHERE entity_type = 'pc' AND entity_id = ?`).run(
    imageUrl,
    characterId
  );
  const row = db.prepare('SELECT * FROM characters WHERE id = ?').get(characterId) as Row | undefined;
  return row ? mapCharacter(row, true) : null;
}

export function setCharacterFullBody(characterId: number, imageUrl: string): Character | null {
  db.prepare('UPDATE characters SET full_body_image_url = ? WHERE id = ?').run(imageUrl, characterId);
  const row = db.prepare('SELECT * FROM characters WHERE id = ?').get(characterId) as Row | undefined;
  return row ? mapCharacter(row, true) : null;
}

export function createNpc(
  campaignId: number,
  data: {
    name: string;
    role: string;
    personality?: string;
    goals?: string;
    secrets?: string;
    locationId?: number | null;
  }
): Npc {
  const lang = getCampaignLanguage(campaignId);
  const res = db
    .prepare(
      `INSERT INTO npcs (campaign_id, name, role, personality, goals, secrets, status, location_id, attitude_by_pc_json)
       VALUES (?, ?, ?, ?, ?, ?, 'vivo', ?, '{}')`
    )
    .run(
      campaignId,
      data.name.trim(),
      data.role.trim() || tr(lang, 'npc.defaultRole'),
      data.personality?.trim() || tr(lang, 'npc.defaultPersonality'),
      data.goals?.trim() || tr(lang, 'npc.defaultGoals'),
      data.secrets?.trim() || '',
      data.locationId ?? null
    );
  const row = db.prepare('SELECT * FROM npcs WHERE id = ?').get(Number(res.lastInsertRowid)) as Row;
  return mapNpc(row, true);
}

export function deleteNpc(npcId: number): boolean {
  db.prepare(`DELETE FROM map_tokens WHERE entity_type = 'npc' AND entity_id = ?`).run(npcId);
  const res = db.prepare('DELETE FROM npcs WHERE id = ?').run(npcId);
  return res.changes > 0;
}

export function setNpcPortrait(npcId: number, imageUrl: string): Npc | null {
  db.prepare('UPDATE npcs SET reference_image_path = ? WHERE id = ?').run(imageUrl, npcId);
  db.prepare(`UPDATE map_tokens SET image_url = ? WHERE entity_type = 'npc' AND entity_id = ?`).run(
    imageUrl,
    npcId
  );
  const row = db.prepare('SELECT * FROM npcs WHERE id = ?').get(npcId) as Row | undefined;
  return row ? mapNpc(row, true) : null;
}

export function setNpcFullBody(npcId: number, imageUrl: string): Npc | null {
  db.prepare('UPDATE npcs SET full_body_image_url = ? WHERE id = ?').run(imageUrl, npcId);
  const row = db.prepare('SELECT * FROM npcs WHERE id = ?').get(npcId) as Row | undefined;
  return row ? mapNpc(row, true) : null;
}

export function getMapToken(tokenId: number): MapToken | null {
  const row = db.prepare('SELECT * FROM map_tokens WHERE id = ?').get(tokenId) as Row | undefined;
  return row ? mapToken(row) : null;
}

export function createMapToken(data: {
  campaignId: number;
  locationId: number;
  entityType: MapToken['entityType'];
  entityId?: number | null;
  label: string;
  x?: number;
  y?: number;
  sizeCells?: number;
  color?: string;
  hp?: number;
  maxHp?: number;
  ac?: number;
  imageUrl?: string | null;
  hiddenFromPlayers?: boolean;
}): MapToken {
  const hp = Math.max(1, data.hp ?? 20);
  const maxHp = Math.max(hp, data.maxHp ?? hp);
  const res = db
    .prepare(
      `INSERT INTO map_tokens (campaign_id, location_id, entity_type, entity_id, label, x, y, size_cells, color, hp, max_hp, ac, image_url, hidden_from_players)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      data.campaignId,
      data.locationId,
      data.entityType,
      data.entityId ?? null,
      data.label.trim(),
      data.x ?? 6,
      data.y ?? 6,
      Math.max(1, Math.min(4, data.sizeCells ?? 1)),
      data.color ?? '#ef4444',
      hp,
      maxHp,
      Math.max(5, data.ac ?? 13),
      data.imageUrl ?? null,
      data.hiddenFromPlayers ? 1 : 0
    );
  const row = db.prepare('SELECT * FROM map_tokens WHERE id = ?').get(Number(res.lastInsertRowid)) as Row;
  return mapToken(row);
}

export function bringPartyToLocation(campaignId: number, locationId: number): MapToken[] {
  const pcs = (
    db.prepare('SELECT * FROM characters WHERE campaign_id = ? ORDER BY id ASC').all(campaignId) as Row[]
  ).map((r) => mapCharacter(r, true));
  const pcColors = ['#38bdf8', '#a855f7', '#f59e0b', '#34d399'];
  const result: MapToken[] = [];

  pcs.forEach((pc, idx) => {
    const existing = db
      .prepare(`SELECT * FROM map_tokens WHERE campaign_id = ? AND entity_type = 'pc' AND entity_id = ? LIMIT 1`)
      .get(campaignId, pc.id) as Row | undefined;
    const tx = 3 + idx * 2;
    const ty = 5;
    if (existing) {
      db.prepare('UPDATE map_tokens SET location_id = ?, x = ?, y = ?, hp = ?, max_hp = ?, ac = ?, image_url = ? WHERE id = ?').run(
        locationId,
        tx,
        ty,
        pc.hp,
        pc.maxHp,
        pc.ac,
        pc.referenceImagePath,
        Number(existing.id)
      );
      const updated = getMapToken(Number(existing.id));
      if (updated) result.push(updated);
    } else {
      result.push(
        createMapToken({
          campaignId,
          locationId,
          entityType: 'pc',
          entityId: pc.id,
          label: pc.name.split(' ')[0],
          x: tx,
          y: ty,
          sizeCells: 1,
          color: pcColors[idx % pcColors.length],
          hp: pc.hp,
          maxHp: pc.maxHp,
          ac: pc.ac,
          imageUrl: pc.referenceImagePath,
          hiddenFromPlayers: false,
        })
      );
    }
  });
  return result;
}

export function moveMapToken(tokenId: number, x: number, y: number): MapToken | null {
  db.prepare('UPDATE map_tokens SET x = ?, y = ? WHERE id = ?').run(Math.max(0, x), Math.max(0, y), tokenId);
  return getMapToken(tokenId);
}

export function updateMapToken(
  tokenId: number,
  patch: Partial<{ hp: number; hiddenFromPlayers: boolean; label: string; sizeCells: number; color: string }>
): MapToken | null {
  const existing = getMapToken(tokenId);
  if (!existing) return null;
  const nextHp = patch.hp !== undefined ? Math.max(0, Math.min(existing.maxHp, patch.hp)) : existing.hp;
  db.prepare(
    `UPDATE map_tokens
     SET hp = ?,
         hidden_from_players = COALESCE(?, hidden_from_players),
         label = COALESCE(?, label),
         size_cells = COALESCE(?, size_cells),
         color = COALESCE(?, color)
     WHERE id = ?`
  ).run(
    nextHp,
    patch.hiddenFromPlayers === undefined ? null : patch.hiddenFromPlayers ? 1 : 0,
    patch.label ?? null,
    patch.sizeCells ?? null,
    patch.color ?? null,
    tokenId
  );
  return getMapToken(tokenId);
}

export function deleteMapToken(tokenId: number): boolean {
  db.prepare('DELETE FROM combat_entries WHERE token_id = ?').run(tokenId);
  const res = db.prepare('DELETE FROM map_tokens WHERE id = ?').run(tokenId);
  return res.changes > 0;
}

// --- Sprint 4: Combat Initiative Tracker & Session Recaps ---

export function startCombat(campaignId: number, locationIdOverride?: number | null): CombatEntry[] {
  const camp = getCampaign(campaignId);
  if (!camp) return [];
  const locs = db.prepare('SELECT id FROM locations WHERE campaign_id = ? ORDER BY id ASC').all(campaignId) as Row[];
  const locId =
    locationIdOverride && Number.isFinite(locationIdOverride)
      ? locationIdOverride
      : camp.activeLocationId ?? (locs[0] ? Number(locs[0].id) : 1);

  db.prepare('DELETE FROM combat_entries WHERE campaign_id = ?').run(campaignId);

  const tokens = (
    db.prepare('SELECT * FROM map_tokens WHERE campaign_id = ? AND location_id = ? ORDER BY id ASC').all(campaignId, locId) as Row[]
  ).map(mapToken);
  const pcs = (db.prepare('SELECT * FROM characters WHERE campaign_id = ?').all(campaignId) as Row[]).map((r) =>
    mapCharacter(r, true)
  );

  const ins = db.prepare(
    `INSERT INTO combat_entries (campaign_id, location_id, token_id, name, initiative, hp, max_hp, ac, conditions_json, is_player, hidden_from_players)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );

  const d20 = () => Math.floor(Math.random() * 20) + 1;

  for (const tok of tokens) {
    const pc = tok.entityType === 'pc' && tok.entityId ? pcs.find((c) => c.id === tok.entityId) : null;
    const dexMod = pc ? Math.floor((pc.stats.dex - 10) / 2) : 1;
    ins.run(
      campaignId,
      locId,
      tok.id,
      pc ? pc.name : tok.label,
      d20() + dexMod,
      pc ? pc.hp : tok.hp,
      pc ? pc.maxHp : tok.maxHp,
      pc ? pc.ac : tok.ac,
      JSON.stringify(pc ? pc.conditions : []),
      pc ? 1 : 0,
      tok.hiddenFromPlayers ? 1 : 0
    );
  }

  db.prepare('UPDATE campaigns SET combat_active = 1, combat_round = 1, combat_turn_index = 0 WHERE id = ?').run(
    campaignId
  );
  return (
    db
      .prepare('SELECT * FROM combat_entries WHERE campaign_id = ? ORDER BY initiative DESC, id ASC')
      .all(campaignId) as Row[]
  ).map(mapCombatEntry);
}

export function advanceCombatTurn(campaignId: number): Campaign | null {
  const camp = getCampaign(campaignId);
  if (!camp) return null;
  const countRow = db
    .prepare('SELECT COUNT(*) as cnt FROM combat_entries WHERE campaign_id = ?')
    .get(campaignId) as Row;
  const total = Number(countRow.cnt);
  if (total === 0) return camp;

  let nextIdx = camp.combatTurnIndex + 1;
  let nextRound = camp.combatRound;
  if (nextIdx >= total) {
    nextIdx = 0;
    nextRound += 1;
  }
  db.prepare('UPDATE campaigns SET combat_round = ?, combat_turn_index = ? WHERE id = ?').run(
    nextRound,
    nextIdx,
    campaignId
  );
  return getCampaign(campaignId);
}

export function endCombat(campaignId: number): Campaign | null {
  db.prepare('UPDATE campaigns SET combat_active = 0, combat_round = 1, combat_turn_index = 0 WHERE id = ?').run(
    campaignId
  );
  return getCampaign(campaignId);
}

export function updateCombatEntry(
  entryId: number,
  patch: Partial<{ initiative: number; hp: number; conditions: string[]; hiddenFromPlayers: boolean }>
): CombatEntry | null {
  const row = db.prepare('SELECT * FROM combat_entries WHERE id = ?').get(entryId) as Row | undefined;
  if (!row) return null;
  const entry = mapCombatEntry(row);
  const nextHp = patch.hp !== undefined ? Math.max(0, Math.min(entry.maxHp, patch.hp)) : entry.hp;

  db.prepare(
    `UPDATE combat_entries
     SET initiative = COALESCE(?, initiative),
         hp = ?,
         conditions_json = COALESCE(?, conditions_json),
         hidden_from_players = COALESCE(?, hidden_from_players)
     WHERE id = ?`
  ).run(
    patch.initiative ?? null,
    nextHp,
    patch.conditions ? JSON.stringify(patch.conditions) : null,
    patch.hiddenFromPlayers === undefined ? null : patch.hiddenFromPlayers ? 1 : 0,
    entryId
  );

  if (entry.tokenId) {
    updateMapToken(entry.tokenId, { hp: nextHp, hiddenFromPlayers: patch.hiddenFromPlayers });
    const tok = getMapToken(entry.tokenId);
    if (tok && tok.entityType === 'pc' && tok.entityId) {
      updateCharacter(tok.entityId, {
        hp: nextHp,
        conditions: patch.conditions,
      });
    }
  }

  const updated = db.prepare('SELECT * FROM combat_entries WHERE id = ?').get(entryId) as Row;
  return mapCombatEntry(updated);
}

export function saveSessionRecap(data: {
  campaignId: number;
  sessionNumber: number;
  title: string;
  narrativeRecap: string;
  keyDecisions: string[];
  threadUpdates: ThreadUpdateProposal[];
}): SessionRecap {
  const res = db
    .prepare(
      `INSERT INTO session_recaps (campaign_id, session_number, title, narrative_recap, key_decisions_json, thread_updates_json)
       VALUES (?, ?, ?, ?, ?, ?)`
    )
    .run(
      data.campaignId,
      data.sessionNumber,
      data.title.trim(),
      data.narrativeRecap.trim(),
      JSON.stringify(data.keyDecisions),
      JSON.stringify(data.threadUpdates)
    );
  const row = db.prepare('SELECT * FROM session_recaps WHERE id = ?').get(Number(res.lastInsertRowid)) as Row;
  return mapSessionRecap(row);
}

export function advanceSessionNumber(campaignId: number): Campaign | null {
  const camp = getCampaign(campaignId);
  if (!camp) return null;
  const nextNum = camp.currentSessionNumber + 1;
  db.prepare('UPDATE campaigns SET current_session_number = ? WHERE id = ?').run(nextNum, campaignId);
  return getCampaign(campaignId);
}

export function addCombatEntryFromToken(tok: MapToken, initiativeOverride?: number): CombatEntry {
  const init =
    initiativeOverride !== undefined ? initiativeOverride : Math.floor(Math.random() * 20) + 2;
  const res = db
    .prepare(
      `INSERT INTO combat_entries (campaign_id, location_id, token_id, name, initiative, hp, max_hp, ac, conditions_json, is_player, hidden_from_players)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, '[]', ?, ?)`
    )
    .run(
      tok.campaignId,
      tok.locationId,
      tok.id,
      tok.label,
      init,
      tok.hp,
      tok.maxHp,
      tok.ac,
      tok.entityType === 'pc' ? 1 : 0,
      tok.hiddenFromPlayers ? 1 : 0
    );
  const row = db.prepare('SELECT * FROM combat_entries WHERE id = ?').get(Number(res.lastInsertRowid)) as Row;
  return mapCombatEntry(row);
}

export function addCombatReinforcement(
  campaignId: number,
  data: {
    name: string;
    hp?: number;
    ac?: number;
    initiative?: number;
    sizeCells?: number;
    color?: string;
    hiddenFromPlayers?: boolean;
  }
): CombatEntry {
  const camp = getCampaign(campaignId);
  const locs = db.prepare('SELECT id FROM locations WHERE campaign_id = ? ORDER BY id ASC').all(campaignId) as Row[];
  const locId = camp?.activeLocationId ?? (locs[0] ? Number(locs[0].id) : 1);
  const tok = createMapToken({
    campaignId,
    locationId: locId,
    entityType: 'monster',
    label: data.name.trim(),
    x: 12,
    y: 6,
    sizeCells: data.sizeCells ?? 1,
    color: data.color ?? '#ef4444',
    hp: data.hp ?? 24,
    maxHp: data.hp ?? 24,
    ac: data.ac ?? 14,
    hiddenFromPlayers: Boolean(data.hiddenFromPlayers),
  });
  return addCombatEntryFromToken(tok, data.initiative);
}

export function exportCampaignBundle(campaignId: number): Record<string, unknown> | null {
  const snap = getCampaignSnapshot(campaignId, 'dm');
  if (!snap) return null;
  return {
    exportedAt: new Date().toISOString(),
    version: '1.0',
    ...snap,
  };
}

// --- Sprint 6: DM Prep Studio CRUD & Sourcebook Ingestion ---

export function seedStarterPrepIfEmpty(campaignId: number): void {
  const starter = STARTER_PREP[getCampaignLanguage(campaignId)];
  const mCnt = Number(
    (db.prepare('SELECT COUNT(*) as cnt FROM campaign_monsters WHERE campaign_id = ?').get(campaignId) as Row).cnt
  );
  if (mCnt === 0) {
    for (const monster of starter.monsters) createCampaignMonster(campaignId, monster);
  }

  const iCnt = Number(
    (db.prepare('SELECT COUNT(*) as cnt FROM campaign_items WHERE campaign_id = ?').get(campaignId) as Row).cnt
  );
  if (iCnt === 0) {
    for (const item of starter.items) createCampaignItem(campaignId, item);
  }

  const rCnt = Number(
    (db.prepare('SELECT COUNT(*) as cnt FROM entity_relations WHERE campaign_id = ?').get(campaignId) as Row).cnt
  );
  if (rCnt === 0) {
    for (const relation of starter.relations) createEntityRelation(campaignId, relation);
  }
}

export function createSourceDocument(
  campaignId: number,
  meta: {
    title: string;
    filename: string;
    mimeType: string;
    charCount: number;
    extractedImages?: ExtractedDocImage[];
  },
  chunks: Array<{ chapterTitle: string; content: string; embedding?: number[] | null }>
): { document: SourceDocument; chunks: SourceChunk[] } {
  const res = db
    .prepare(
      `INSERT INTO source_documents (campaign_id, title, filename, mime_type, char_count, chunk_count, extracted_images_json)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      campaignId,
      meta.title.trim(),
      meta.filename,
      meta.mimeType,
      meta.charCount,
      chunks.length,
      JSON.stringify(meta.extractedImages ?? [])
    );
  const docId = Number(res.lastInsertRowid);

  const ins = db.prepare(
    `INSERT INTO source_chunks (document_id, campaign_id, chunk_index, chapter_title, content, embedding_json)
     VALUES (?, ?, ?, ?, ?, ?)`
  );
  chunks.forEach((c, idx) => {
    ins.run(
      docId,
      campaignId,
      idx,
      c.chapterTitle.slice(0, 140),
      c.content,
      c.embedding ? JSON.stringify(c.embedding) : null
    );
  });

  const docRow = db.prepare('SELECT * FROM source_documents WHERE id = ?').get(docId) as Row;
  return {
    document: mapSourceDocument(docRow),
    chunks: getSourceChunks(docId),
  };
}

export function getSourceDocumentById(docId: number): SourceDocument | null {
  const row = db.prepare('SELECT * FROM source_documents WHERE id = ?').get(docId) as Row | undefined;
  return row ? mapSourceDocument(row) : null;
}

export function getSourceChunks(documentId: number): SourceChunk[] {
  const rows = db
    .prepare('SELECT * FROM source_chunks WHERE document_id = ? ORDER BY chunk_index ASC')
    .all(documentId) as Row[];
  return rows.map(mapSourceChunk);
}

export function getSourceChunkById(chunkId: number): SourceChunk | null {
  const row = db.prepare('SELECT * FROM source_chunks WHERE id = ?').get(chunkId) as Row | undefined;
  return row ? mapSourceChunk(row) : null;
}

export function getSourceChunksWithEmbeddings(
  campaignId: number
): Array<SourceChunk & { embedding: number[] | null }> {
  const rows = db
    .prepare('SELECT * FROM source_chunks WHERE campaign_id = ? ORDER BY id DESC LIMIT 120')
    .all(campaignId) as Row[];
  return rows.map((r) => ({
    ...mapSourceChunk(r),
    embedding: parseJson<number[] | null>(r.embedding_json, null),
  }));
}

export function updateSourceChunkEmbedding(chunkId: number, embedding: number[]): void {
  db.prepare('UPDATE source_chunks SET embedding_json = ? WHERE id = ?').run(
    JSON.stringify(embedding),
    chunkId
  );
}

export function updateSourceChunkTranslation(
  chunkId: number,
  translatedContent: string,
  translatedLanguage: string
): SourceChunk | null {
  db.prepare(
    'UPDATE source_chunks SET translated_content = ?, translated_language = ? WHERE id = ?'
  ).run(translatedContent, translatedLanguage, chunkId);
  return getSourceChunkById(chunkId);
}

/** Byte di testo dei documenti già salvati nella campagna (capitoli e traduzioni), per la quota (A4). */
export function getCampaignDocumentBytes(campaignId: number): number {
  const row = db
    .prepare(
      `SELECT COALESCE(SUM(LENGTH(CAST(content AS BLOB))), 0) + COALESCE(SUM(LENGTH(CAST(translated_content AS BLOB))), 0) AS bytes
       FROM source_chunks WHERE campaign_id = ?`
    )
    .get(campaignId) as Row | undefined;
  return Number(row?.bytes ?? 0);
}

/** Cancella la cronologia della campagna: messaggi di chat e trascrizioni vocali (A8). */
/**
 * Cancella chat e trascrizioni di una campagna anche fisicamente (B2): con secure_delete il contenuto
 * delle righe e le pagine liberate vengono sovrascritti con zeri, e il checkpoint TRUNCATE riporta le
 * pagine nel database e azzera il file -wal, dove restavano le vecchie copie. Niente VACUUM: con
 * secure_delete le pagine libere sono già azzerate, e VACUUM riscriverebbe l'intero database.
 */
export function deleteCampaignMessages(campaignId: number): number {
  const previous = (db.prepare('PRAGMA secure_delete').get() as { secure_delete: number }).secure_delete;
  db.exec('PRAGMA secure_delete = ON;');
  try {
    const changes = Number(db.prepare('DELETE FROM messages WHERE campaign_id = ?').run(campaignId).changes);
    const checkpoint = db.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get() as { busy: number } | undefined;
    if (checkpoint && checkpoint.busy !== 0) {
      console.warn('[DB] Checkpoint del WAL incompleto dopo la cancellazione della cronologia');
    }
    return changes;
  } finally {
    db.exec(`PRAGMA secure_delete = ${previous ? 'ON' : 'OFF'};`);
  }
}

export function deleteSourceDocument(docId: number): boolean {
  const res = db.prepare('DELETE FROM source_documents WHERE id = ?').run(docId);
  return res.changes > 0;
}

export function createCampaignMonster(
  campaignId: number,
  data: {
    name: string;
    cr?: string;
    hp?: number;
    ac?: number;
    sizeCells?: number;
    color?: string;
    attacks?: string;
    abilities?: string;
    notes?: string;
    imageUrl?: string | null;
    sourceDocId?: number | null;
  }
): CampaignMonster {
  const res = db
    .prepare(
      `INSERT INTO campaign_monsters (campaign_id, name, cr, hp, ac, size_cells, color, attacks, abilities, notes, image_url, source_doc_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      campaignId,
      data.name.trim(),
      data.cr ?? '1',
      Math.max(1, data.hp ?? 22),
      Math.max(5, data.ac ?? 13),
      Math.max(1, Math.min(4, data.sizeCells ?? 1)),
      data.color ?? '#ef4444',
      data.attacks ?? '',
      data.abilities ?? '',
      data.notes ?? '',
      data.imageUrl ?? null,
      data.sourceDocId ?? null
    );
  const row = db.prepare('SELECT * FROM campaign_monsters WHERE id = ?').get(Number(res.lastInsertRowid)) as Row;
  return mapCampaignMonster(row);
}

export function getCampaignMonster(monsterId: number): CampaignMonster | null {
  const row = db.prepare('SELECT * FROM campaign_monsters WHERE id = ?').get(monsterId) as Row | undefined;
  return row ? mapCampaignMonster(row) : null;
}

export function setCampaignMonsterImage(
  monsterId: number,
  imageUrl: string,
  variant: 'portrait' | 'standee' = 'portrait'
): CampaignMonster | null {
  const col = variant === 'standee' ? 'full_body_image_url' : 'image_url';
  db.prepare(`UPDATE campaign_monsters SET ${col} = ? WHERE id = ?`).run(imageUrl, monsterId);
  return getCampaignMonster(monsterId);
}

export function setCampaignItemImage(itemId: number, imageUrl: string): CampaignItem | null {
  db.prepare('UPDATE campaign_items SET image_url = ? WHERE id = ?').run(imageUrl, itemId);
  const row = db.prepare('SELECT * FROM campaign_items WHERE id = ?').get(itemId) as Row | undefined;
  return row ? mapCampaignItem(row, true) : null;
}

export function deleteCampaignMonster(monsterId: number): boolean {
  const res = db.prepare('DELETE FROM campaign_monsters WHERE id = ?').run(monsterId);
  return res.changes > 0;
}

export function createCampaignItem(
  campaignId: number,
  data: {
    name: string;
    itemType?: CampaignItemType;
    rarity?: string;
    description?: string;
    dmSecret?: string;
    revealedToPlayers?: boolean;
    sourceDocId?: number | null;
  }
): CampaignItem {
  const res = db
    .prepare(
      `INSERT INTO campaign_items (campaign_id, name, item_type, rarity, description, dm_secret, revealed_to_players, source_doc_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      campaignId,
      data.name.trim(),
      data.itemType ?? 'oggetto_magico',
      data.rarity ?? tr(getCampaignLanguage(campaignId), 'item.defaultRarity'),
      data.description ?? '',
      data.dmSecret ?? '',
      data.revealedToPlayers ? 1 : 0,
      data.sourceDocId ?? null
    );
  const row = db.prepare('SELECT * FROM campaign_items WHERE id = ?').get(Number(res.lastInsertRowid)) as Row;
  return mapCampaignItem(row, true);
}

export function assignCampaignItem(itemId: number, characterId: number): CampaignItem | null {
  const row = db.prepare('SELECT * FROM campaign_items WHERE id = ?').get(itemId) as Row | undefined;
  const charRow = db.prepare('SELECT * FROM characters WHERE id = ?').get(characterId) as Row | undefined;
  // Oggetto e personaggio della stessa campagna, mai incrociati tra campagne (B1).
  if (!row || !charRow || Number(row.campaign_id) !== Number(charRow.campaign_id)) return null;

  const inv = parseJson<string[]>(charRow.inventory_json, []);
  const itemName = String(row.name);
  if (!inv.includes(itemName)) {
    inv.push(itemName);
    db.prepare('UPDATE characters SET inventory_json = ? WHERE id = ?').run(JSON.stringify(inv), characterId);
  }
  db.prepare('UPDATE campaign_items SET assigned_character_id = ?, revealed_to_players = 1 WHERE id = ?').run(
    characterId,
    itemId
  );
  const updated = db.prepare('SELECT * FROM campaign_items WHERE id = ?').get(itemId) as Row;
  return mapCampaignItem(updated, true);
}

export function revealCampaignItem(itemId: number): CampaignItem | null {
  db.prepare('UPDATE campaign_items SET revealed_to_players = 1 WHERE id = ?').run(itemId);
  const row = db.prepare('SELECT * FROM campaign_items WHERE id = ?').get(itemId) as Row | undefined;
  return row ? mapCampaignItem(row, true) : null;
}

export function deleteCampaignItem(itemId: number): boolean {
  const res = db.prepare('DELETE FROM campaign_items WHERE id = ?').run(itemId);
  return res.changes > 0;
}

export function createEntityRelation(
  campaignId: number,
  data: {
    sourceName: string;
    targetName: string;
    relationType?: RelationType;
    description?: string;
    secretDm?: boolean;
  }
): EntityRelation {
  const res = db
    .prepare(
      `INSERT INTO entity_relations (campaign_id, source_name, target_name, relation_type, description, secret_dm)
       VALUES (?, ?, ?, ?, ?, ?)`
    )
    .run(
      campaignId,
      data.sourceName.trim(),
      data.targetName.trim(),
      data.relationType ?? 'alleato',
      data.description ?? '',
      data.secretDm ? 1 : 0
    );
  const row = db.prepare('SELECT * FROM entity_relations WHERE id = ?').get(Number(res.lastInsertRowid)) as Row;
  return mapEntityRelation(row);
}

export function getEntityRelationCampaignId(relationId: number): number | null {
  const row = db.prepare('SELECT campaign_id FROM entity_relations WHERE id = ?').get(relationId) as
    | Row
    | undefined;
  return row ? Number(row.campaign_id) : null;
}

export function updateEntityRelation(
  relationId: number,
  patch: Partial<{
    relationType: RelationType;
    description: string;
    secretDm: boolean;
  }>
): EntityRelation | null {
  const existing = db.prepare('SELECT * FROM entity_relations WHERE id = ?').get(relationId) as
    | Row
    | undefined;
  if (!existing) return null;
  db.prepare(
    `UPDATE entity_relations
     SET relation_type = ?,
         description = ?,
         secret_dm = ?
     WHERE id = ?`
  ).run(
    patch.relationType ?? String(existing.relation_type ?? 'alleato'),
    patch.description !== undefined ? patch.description : String(existing.description ?? ''),
    patch.secretDm !== undefined ? (patch.secretDm ? 1 : 0) : Number(existing.secret_dm ?? 0),
    relationId
  );
  const updated = db.prepare('SELECT * FROM entity_relations WHERE id = ?').get(relationId) as Row;
  return mapEntityRelation(updated);
}

export function updateCampaignWorldGraph(
  campaignId: number,
  worldGraph: WorldGraphState
): WorldGraphState | null {
  const existing = db.prepare('SELECT id FROM campaigns WHERE id = ?').get(campaignId) as
    | Row
    | undefined;
  if (!existing) return null;
  const serialized = JSON.stringify(worldGraph);
  db.prepare('UPDATE campaigns SET world_graph_json = ? WHERE id = ?').run(serialized, campaignId);
  return parseWorldGraph(serialized, true);
}

export function deleteEntityRelation(relationId: number): boolean {
  const res = db.prepare('DELETE FROM entity_relations WHERE id = ?').run(relationId);
  return res.changes > 0;
}

export function createSessionBeat(
  campaignId: number,
  data: {
    sessionNumber?: number;
    title: string;
    summary?: string;
    locationId?: number | null;
    monsterNames?: string[];
    itemNames?: string[];
    dmNotes?: string;
  }
): SessionPlanBeat {
  const camp = getCampaign(campaignId);
  const sesNum = data.sessionNumber ?? camp?.currentSessionNumber ?? 1;
  const maxOrder = Number(
    (
      db
        .prepare('SELECT COALESCE(MAX(order_index), 0) as mx FROM session_plans WHERE campaign_id = ? AND session_number = ?')
        .get(campaignId, sesNum) as Row
    ).mx
  );

  const res = db
    .prepare(
      `INSERT INTO session_plans (campaign_id, session_number, order_index, title, summary, location_id, monster_names_json, item_names_json, status, dm_notes)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'planned', ?)`
    )
    .run(
      campaignId,
      sesNum,
      maxOrder + 1,
      data.title.trim(),
      data.summary ?? '',
      data.locationId ?? null,
      JSON.stringify(data.monsterNames ?? []),
      JSON.stringify(data.itemNames ?? []),
      data.dmNotes ?? ''
    );
  const row = db.prepare('SELECT * FROM session_plans WHERE id = ?').get(Number(res.lastInsertRowid)) as Row;
  return mapSessionPlanBeat(row);
}

export function updateSessionBeatStatus(beatId: number, status: SessionPlanBeat['status']): SessionPlanBeat | null {
  db.prepare('UPDATE session_plans SET status = ? WHERE id = ?').run(status, beatId);
  const row = db.prepare('SELECT * FROM session_plans WHERE id = ?').get(beatId) as Row | undefined;
  return row ? mapSessionPlanBeat(row) : null;
}

export function deleteSessionBeat(beatId: number): boolean {
  const res = db.prepare('DELETE FROM session_plans WHERE id = ?').run(beatId);
  return res.changes > 0;
}

export function activateSessionBeat(campaignId: number, beatId: number): SessionPlanBeat | null {
  const row = db.prepare('SELECT * FROM session_plans WHERE id = ? AND campaign_id = ?').get(beatId, campaignId) as
    | Row
    | undefined;
  if (!row) return null;
  const beat = mapSessionPlanBeat(row);

  db.prepare(`UPDATE session_plans SET status = 'done' WHERE campaign_id = ? AND status = 'active'`).run(campaignId);
  db.prepare(`UPDATE session_plans SET status = 'active' WHERE id = ?`).run(beatId);

  const camp = getCampaign(campaignId);
  const targetLocId = beat.locationId ?? camp?.activeLocationId ?? null;
  if (targetLocId) {
    setActiveLocation(campaignId, targetLocId);
    bringPartyToLocation(campaignId, targetLocId);

    const monsters = (
      db.prepare('SELECT * FROM campaign_monsters WHERE campaign_id = ?').all(campaignId) as Row[]
    ).map(mapCampaignMonster);
    beat.monsterNames.forEach((mName, idx) => {
      const m = monsters.find((x) => x.name.toLowerCase().includes(mName.toLowerCase()));
      createMapToken({
        campaignId,
        locationId: targetLocId,
        entityType: 'monster',
        label: m ? m.name : mName,
        x: 11 + (idx % 4),
        y: 4 + Math.floor(idx / 4) * 2,
        sizeCells: m?.sizeCells ?? 1,
        color: m?.color ?? '#ef4444',
        hp: m?.hp ?? 22,
        maxHp: m?.hp ?? 22,
        ac: m?.ac ?? 13,
        imageUrl: m?.imageUrl ?? null,
        hiddenFromPlayers: true,
      });
    });
  }

  return mapSessionPlanBeat(db.prepare('SELECT * FROM session_plans WHERE id = ?').get(beatId) as Row);
}

const PREP_STOPWORDS = new Set([
  'il', 'lo', 'la', 'i', 'gli', 'le', 'un', 'uno', 'una',
  'di', 'del', 'dello', 'della', 'dei', 'degli', 'delle', 'd',
  'the', 'a', 'an', 'of',
]);

function normalizeEntityKey(raw: string): string {
  const cleaned = raw
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/['’`\-_/.,:;!?()[\]{}"]/g, ' ')
    .replace(/\b(saint|sant|santa|san)\b/g, 'san')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return '';
  const tokens = cleaned.split(' ').filter((t) => t && !PREP_STOPWORDS.has(t));
  return (tokens.length > 0 ? tokens : cleaned.split(' ')).join(' ');
}

function levenshtein(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  const dp: number[] = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    let prev = i - 1;
    dp[0] = i;
    for (let j = 1; j <= n; j++) {
      const tmp = dp[j];
      if (a[i - 1] === b[j - 1]) {
        dp[j] = prev;
      } else {
        dp[j] = 1 + Math.min(prev, dp[j], dp[j - 1]);
      }
      prev = tmp;
    }
  }
  return dp[n];
}

function findFuzzyMatch(normKey: string, existingNormKeys: Iterable<string>): string | null {
  if (!normKey) return null;
  for (const cand of existingNormKeys) {
    if (cand === normKey) return cand;
  }
  if (normKey.length < 10) return null;
  for (const cand of existingNormKeys) {
    if (cand.length < 10) continue;
    if (Math.abs(normKey.length - cand.length) <= 2 && levenshtein(normKey, cand) <= 2) {
      return cand;
    }
    const maxLen = Math.max(normKey.length, cand.length);
    const minLen = Math.min(normKey.length, cand.length);
    let prefix = 0;
    while (prefix < minLen && normKey[prefix] === cand[prefix]) prefix += 1;
    if (prefix / maxLen >= 0.85) return cand;
  }
  return null;
}

export function commitPrepBundle(
  campaignId: number,
  bundle: PrepExtractionBundle,
  sourceDocId: number | null = null
): { createdCounts: Record<string, number>; createdLocationIds: number[] } {
  const counts: Record<string, number> = {
    locations: 0,
    npcs: 0,
    relations: 0,
    monsters: 0,
    items: 0,
    plotThreads: 0,
    sessionBeats: 0,
  };
  const createdLocationIds: number[] = [];

  const locNameMap = new Map<string, number>();
  const locNormMap = new Map<string, number>();
  const existingLocs = db.prepare('SELECT id, name FROM locations WHERE campaign_id = ?').all(campaignId) as Row[];
  for (const el of existingLocs) {
    const id = Number(el.id);
    const rawName = String(el.name).trim();
    locNameMap.set(rawName.toLowerCase(), id);
    const nk = normalizeEntityKey(rawName);
    if (nk) locNormMap.set(nk, id);
  }

  for (const loc of bundle.locations ?? []) {
    const cleanName = loc.name?.trim();
    if (!cleanName) continue;
    const key = cleanName.toLowerCase();
    const normKey = normalizeEntityKey(cleanName);
    if (locNameMap.has(key) || (normKey && findFuzzyMatch(normKey, locNormMap.keys()))) continue;
    const created = createLocation(campaignId, {
      name: cleanName,
      description: loc.description || cleanName,
      mood: loc.mood ?? 'mystery',
      ambience: loc.ambience ?? 'none',
    });
    locNameMap.set(key, created.id);
    if (normKey) locNormMap.set(normKey, created.id);
    createdLocationIds.push(created.id);
    counts.locations += 1;
  }

  const existingNpcs = new Set(
    (db.prepare('SELECT name FROM npcs WHERE campaign_id = ?').all(campaignId) as Row[])
      .map((r) => normalizeEntityKey(String(r.name)))
      .filter(Boolean)
  );
  for (const npc of bundle.npcs ?? []) {
    const cleanName = npc.name?.trim();
    if (!cleanName) continue;
    const normKey = normalizeEntityKey(cleanName) || cleanName.toLowerCase();
    if (findFuzzyMatch(normKey, existingNpcs)) continue;
    existingNpcs.add(normKey);
    createNpc(campaignId, {
      name: cleanName,
      role: npc.role || tr(getCampaignLanguage(campaignId), 'npc.importedRole'),
      personality: npc.personality,
      goals: npc.goals,
      secrets: npc.secrets,
    });
    counts.npcs += 1;
  }

  const existingRels = new Set(
    (
      db
        .prepare('SELECT source_name, target_name, relation_type FROM entity_relations WHERE campaign_id = ?')
        .all(campaignId) as Row[]
    ).map(
      (r) =>
        `${normalizeEntityKey(String(r.source_name))}|${normalizeEntityKey(String(r.target_name))}|${String(
          r.relation_type
        )
          .trim()
          .toLowerCase()}`
    )
  );
  for (const rel of bundle.relations ?? []) {
    const src = rel.sourceName?.trim();
    const tgt = rel.targetName?.trim();
    if (!src || !tgt) continue;
    const rType = (rel.relationType ?? 'alleato').toLowerCase();
    const key = `${normalizeEntityKey(src)}|${normalizeEntityKey(tgt)}|${rType}`;
    if (existingRels.has(key)) continue;
    existingRels.add(key);
    createEntityRelation(campaignId, { ...rel, sourceName: src, targetName: tgt });
    counts.relations += 1;
  }

  const existingMonsters = new Set(
    (db.prepare('SELECT name FROM campaign_monsters WHERE campaign_id = ?').all(campaignId) as Row[])
      .map((r) => normalizeEntityKey(String(r.name)))
      .filter(Boolean)
  );
  for (const m of bundle.monsters ?? []) {
    const cleanName = m.name?.trim();
    if (!cleanName) continue;
    const normKey = normalizeEntityKey(cleanName) || cleanName.toLowerCase();
    if (findFuzzyMatch(normKey, existingMonsters)) continue;
    existingMonsters.add(normKey);
    createCampaignMonster(campaignId, { ...m, name: cleanName, sourceDocId });
    counts.monsters += 1;
  }

  const existingItems = new Set(
    (db.prepare('SELECT name FROM campaign_items WHERE campaign_id = ?').all(campaignId) as Row[])
      .map((r) => normalizeEntityKey(String(r.name)))
      .filter(Boolean)
  );
  for (const it of bundle.items ?? []) {
    const cleanName = it.name?.trim();
    if (!cleanName) continue;
    const normKey = normalizeEntityKey(cleanName) || cleanName.toLowerCase();
    if (findFuzzyMatch(normKey, existingItems)) continue;
    existingItems.add(normKey);
    createCampaignItem(campaignId, { ...it, name: cleanName, sourceDocId });
    counts.items += 1;
  }

  const existingThreads = new Set(
    (db.prepare('SELECT title FROM plot_threads WHERE campaign_id = ?').all(campaignId) as Row[])
      .map((r) => normalizeEntityKey(String(r.title)))
      .filter(Boolean)
  );
  for (const th of bundle.plotThreads ?? []) {
    const cleanTitle = th.title?.trim();
    if (!cleanTitle) continue;
    const normKey = normalizeEntityKey(cleanTitle) || cleanTitle.toLowerCase();
    if (findFuzzyMatch(normKey, existingThreads)) continue;
    existingThreads.add(normKey);
    addPlotThread(campaignId, {
      title: cleanTitle,
      description: th.description || cleanTitle,
      urgency: th.urgency ?? 3,
    });
    counts.plotThreads += 1;
  }

  const existingBeats = new Set(
    (db.prepare('SELECT title FROM session_plans WHERE campaign_id = ?').all(campaignId) as Row[])
      .map((r) => normalizeEntityKey(String(r.title)))
      .filter(Boolean)
  );
  for (const b of bundle.sessionBeats ?? []) {
    const cleanTitle = b.title?.trim();
    if (!cleanTitle) continue;
    const normKey = normalizeEntityKey(cleanTitle) || cleanTitle.toLowerCase();
    if (findFuzzyMatch(normKey, existingBeats)) continue;
    existingBeats.add(normKey);
    let locId: number | null = null;
    if (b.locationName) {
      const bLower = b.locationName.trim().toLowerCase();
      const bNorm = normalizeEntityKey(b.locationName);
      const matchedNorm = bNorm ? findFuzzyMatch(bNorm, locNormMap.keys()) : null;
      locId =
        locNameMap.get(bLower) ??
        (matchedNorm ? locNormMap.get(matchedNorm) ?? null : null);
    }
    createSessionBeat(campaignId, {
      title: cleanTitle,
      summary: b.summary,
      locationId: locId,
      monsterNames: b.monsterNames ?? [],
      itemNames: b.itemNames ?? [],
      dmNotes: b.dmNotes ?? '',
    });
    counts.sessionBeats += 1;
  }

  return { createdCounts: counts, createdLocationIds };
}

// --- Undo / Redo Snapshot Stack per Campagna ---
interface CampaignHistoryState {
  campaignMeta: {
    active_location_id: number | null;
    stage_mode: string;
    tension: number;
    chaos_level: number;
    combat_active: number;
    combat_round: number;
    combat_turn_index: number;
    current_music: string;
    current_ambience: string;
    world_graph_json: string;
  };
  tables: Record<string, Row[]>;
}

interface HistoryEntry {
  label: string;
  state: CampaignHistoryState;
}

const HISTORY_TABLES = [
  'locations',
  'characters',
  'npcs',
  'map_tokens',
  'combat_entries',
  'plot_threads',
  'entity_relations',
  'campaign_monsters',
  'campaign_items',
  'session_plans',
  'sacred_rails',
] as const;

const MAX_HISTORY = 25;
const undoStacks = new Map<number, HistoryEntry[]>();
const redoStacks = new Map<number, HistoryEntry[]>();

function captureCampaignHistoryState(campaignId: number): CampaignHistoryState | null {
  const cRow = db
    .prepare(
      `SELECT active_location_id, stage_mode, tension, chaos_level, combat_active, combat_round, combat_turn_index, current_music, current_ambience, world_graph_json
       FROM campaigns WHERE id = ?`
    )
    .get(campaignId) as Row | undefined;
  if (!cRow) return null;

  const tables: Record<string, Row[]> = {};
  for (const tbl of HISTORY_TABLES) {
    tables[tbl] = db.prepare(`SELECT * FROM ${tbl} WHERE campaign_id = ?`).all(campaignId) as Row[];
  }

  return JSON.parse(
    JSON.stringify({
      campaignMeta: {
        active_location_id: cRow.active_location_id === null ? null : Number(cRow.active_location_id),
        stage_mode: String(cRow.stage_mode ?? 'scene'),
        tension: Number(cRow.tension ?? 25),
        chaos_level: Number(cRow.chaos_level ?? 3),
        combat_active: Number(cRow.combat_active ?? 0),
        combat_round: Number(cRow.combat_round ?? 1),
        combat_turn_index: Number(cRow.combat_turn_index ?? 0),
        current_music: String(cRow.current_music ?? 'tavern'),
        current_ambience: String(cRow.current_ambience ?? 'fireplace'),
        world_graph_json: String(cRow.world_graph_json ?? '{"positions":{},"notes":[],"groups":[]}'),
      },
      tables,
    })
  ) as CampaignHistoryState;
}

function restoreCampaignHistoryState(campaignId: number, state: CampaignHistoryState): void {
  db.exec('PRAGMA foreign_keys = OFF;');
  db.exec('BEGIN;');
  try {
    const m = state.campaignMeta;
    db.prepare(
      `UPDATE campaigns
       SET active_location_id = ?, stage_mode = ?, tension = ?, chaos_level = ?,
           combat_active = ?, combat_round = ?, combat_turn_index = ?,
           current_music = ?, current_ambience = ?, world_graph_json = ?
       WHERE id = ?`
    ).run(
      m.active_location_id,
      m.stage_mode,
      m.tension,
      m.chaos_level,
      m.combat_active,
      m.combat_round,
      m.combat_turn_index,
      m.current_music,
      m.current_ambience,
      m.world_graph_json ?? '{"positions":{},"notes":[],"groups":[]}',
      campaignId
    );

    for (const tbl of HISTORY_TABLES) {
      db.prepare(`DELETE FROM ${tbl} WHERE campaign_id = ?`).run(campaignId);
      const rows = state.tables[tbl] ?? [];
      if (rows.length === 0) continue;

      const validCols = new Set(
        (db.prepare(`PRAGMA table_info(${tbl})`).all() as Array<{ name: string }>).map((c) => c.name)
      );
      for (const r of rows) {
        const cols = Object.keys(r).filter((k) => validCols.has(k));
        if (cols.length === 0) continue;
        const placeholders = cols.map(() => '?').join(', ');
        const vals = cols.map((k) => {
          const v = r[k];
          return v === undefined ? null : (v as string | number | null);
        });
        db.prepare(`INSERT INTO ${tbl} (${cols.join(', ')}) VALUES (${placeholders})`).run(...vals);
      }
    }
    db.exec('COMMIT;');
  } catch (err) {
    try {
      db.exec('ROLLBACK;');
    } catch {
      // Ignora rollback se transazione chiusa
    }
    throw err;
  } finally {
    db.exec('PRAGMA foreign_keys = ON;');
  }
}

export function pushUndoSnapshot(campaignId: number, label: string): void {
  const state = captureCampaignHistoryState(campaignId);
  if (!state) return;
  const stack = undoStacks.get(campaignId) ?? [];
  stack.push({ label, state });
  if (stack.length > MAX_HISTORY) stack.shift();
  undoStacks.set(campaignId, stack);
  redoStacks.set(campaignId, []);
}

export function clearCampaignHistory(campaignId: number): void {
  undoStacks.delete(campaignId);
  redoStacks.delete(campaignId);
}

export function getHistoryInfo(campaignId: number): HistoryInfo {
  const undo = undoStacks.get(campaignId) ?? [];
  const redo = redoStacks.get(campaignId) ?? [];
  return {
    canUndo: undo.length > 0,
    canRedo: redo.length > 0,
    undoLabel: undo.length > 0 ? undo[undo.length - 1].label : undefined,
    redoLabel: redo.length > 0 ? redo[redo.length - 1].label : undefined,
  };
}

export function undoCampaign(
  campaignId: number
): { ok: boolean; label?: string; history: HistoryInfo } {
  const undo = undoStacks.get(campaignId) ?? [];
  if (undo.length === 0) {
    return { ok: false, history: getHistoryInfo(campaignId) };
  }
  const entry = undo.pop()!;
  undoStacks.set(campaignId, undo);

  const current = captureCampaignHistoryState(campaignId);
  if (current) {
    const redo = redoStacks.get(campaignId) ?? [];
    redo.push({ label: entry.label, state: current });
    if (redo.length > MAX_HISTORY) redo.shift();
    redoStacks.set(campaignId, redo);
  }

  restoreCampaignHistoryState(campaignId, entry.state);
  return { ok: true, label: entry.label, history: getHistoryInfo(campaignId) };
}

export function redoCampaign(
  campaignId: number
): { ok: boolean; label?: string; history: HistoryInfo } {
  const redo = redoStacks.get(campaignId) ?? [];
  if (redo.length === 0) {
    return { ok: false, history: getHistoryInfo(campaignId) };
  }
  const entry = redo.pop()!;
  redoStacks.set(campaignId, redo);

  const current = captureCampaignHistoryState(campaignId);
  if (current) {
    const undo = undoStacks.get(campaignId) ?? [];
    undo.push({ label: entry.label, state: current });
    if (undo.length > MAX_HISTORY) undo.shift();
    undoStacks.set(campaignId, undo);
  }

  restoreCampaignHistoryState(campaignId, entry.state);
  return { ok: true, label: entry.label, history: getHistoryInfo(campaignId) };
}
