export type Role = 'dm' | 'player' | 'tv';
export type SessionMode = 'remote' | 'in_person';
export type TableAudioOutput = 'tv' | 'dm' | 'all';
export type InPersonMicMode = 'multi_db' | 'ptt_only' | 'single_table';
export type Language = 'it' | 'en';

export type AudioMusic =
  | 'calm'
  | 'tavern'
  | 'mystery'
  | 'tension'
  | 'combat'
  | 'boss'
  | 'sad'
  | 'stealth'
  | 'victory'
  | 'village'
  | 'dungeon';
export type AudioAmbience =
  | 'none'
  | 'rain'
  | 'fireplace'
  | 'forest_night'
  | 'dungeon_drips'
  | 'crowd'
  | 'wind'
  | 'storm'
  | 'tavern_murmur'
  | 'sea_waves'
  | 'cave_echo'
  | 'market';
export type AudioSfx =
  | 'sword_clash'
  | 'thunder'
  | 'door_creak'
  | 'dice_crit'
  | 'dice_fumble'
  | 'heartbeat'
  | 'magic_cast'
  | 'blind_drop'
  | 'footsteps'
  | 'whisper_eerie'
  | 'arrow_shot'
  | 'fireball'
  | 'monster_roar'
  | 'coins'
  | 'bell_toll'
  | 'evil_laugh'
  | 'horn_war'
  | 'glass_break';

export type AudioMode = 'auto' | 'suggest' | 'manual';
export type GpuNodeStatus = 'idle' | 'llm_busy' | 'flux_busy' | 'queued' | 'external_busy' | 'offline';

/** Payload of the `gpu:status` socket event. */
export interface GpuStatusPayload {
  status: GpuNodeStatus;
  /** 'local' right after a live job fell back to the local model / placeholder (GPU busy with another program). */
  fallback?: 'local' | null;
  /** Batch jobs waiting for the GPU node to be free. */
  waitingJobs?: number;
  /** How long (ms) the oldest waiting job has been waiting. */
  waitingMs?: number | null;
}
export type StageMode = 'scene' | 'map';

export interface SpatialAudioCue {
  id: string;
  campaignId: number;
  kind: 'sfx' | 'ambience_burst' | 'tts';
  sfx?: AudioSfx;
  ambience?: AudioAmbience;
  durationMs?: number;
  ttsText?: string;
  speakerName?: string;
  voiceId?: string;
  ttsEvent?: TtsPlayEvent;
  targetCharacterIds: number[];
  playOnTv: boolean;
  tvVolume: number;
  targetVolume: number;
  pan?: number;
  label?: string;
  effectiveVolume?: number;
}

export interface TvDisplayOverlay {
  kind: 'image' | 'entity' | 'handout';
  title: string;
  subtitle?: string;
  description?: string;
  imageUrl: string;
  ts: number;
}

export interface AudioState {
  mode: AudioMode;
  music: AudioMusic;
  ambience: AudioAmbience;
  secondaryAmbience?: AudioAmbience;
  sfx?: AudioSfx;
  reason?: string;
}

export interface WorldGraphNodePos {
  x: number;
  y: number;
}

export type StickyNoteColor = 'amber' | 'sky' | 'emerald' | 'rose' | 'violet';

export interface WorldGraphStickyNote {
  id: string;
  text: string;
  x: number;
  y: number;
  color: StickyNoteColor;
  secretDm: boolean;
}

export interface WorldGraphGroup {
  id: string;
  title: string;
  x: number;
  y: number;
  width: number;
  height: number;
  color: StickyNoteColor;
  secretDm: boolean;
}

export interface WorldGraphState {
  positions: Record<string, WorldGraphNodePos>;
  notes: WorldGraphStickyNote[];
  groups: WorldGraphGroup[];
}

/** Character as listed publicly in the Lobby (before joining). */
export interface LobbyCharacter {
  id: number;
  name: string;
  race: string;
  charClass: string;
  level: number;
  portraitUrl: string | null;
}

/** Campaign as listed publicly in the Lobby: no secrets, no join code. */
export interface LobbyCampaign {
  id: number;
  title: string;
  setting: string;
  language: Language;
  hasDmPin: boolean;
  characters: LobbyCharacter[];
  /** True when THIS browser may join without a code (home network + campaign opened to it by the DM). */
  lanJoin?: boolean;
}

export interface Campaign {
  id: number;
  title: string;
  language: Language;
  setting: string;
  stylePrompt: string;
  loraName: string;
  chaosLevel: number;
  tension: number;
  activeLocationId: number | null;
  stageMode: StageMode;
  audioMode: AudioMode;
  currentMusic: AudioMusic;
  currentAmbience: AudioAmbience;
  secondaryAmbience?: AudioAmbience;
  sessionMode: SessionMode;
  tableAudioOutput: TableAudioOutput;
  inPersonMicMode: InPersonMicMode;
  currentSessionNumber: number;
  combatActive: boolean;
  combatRound: number;
  combatTurnIndex: number;
  hasDmPin: boolean;
  /** Codice di accesso al tavolo: presente solo nello snapshot DM. */
  joinCode?: string;
  dmNotes: string;
  worldGraph?: WorldGraphState;
}

export interface SpellSlotLevel {
  max: number;
  used: number;
}

export interface Character {
  id: number;
  campaignId: number;
  name: string;
  playerName: string;
  race: string;
  charClass: string;
  level: number;
  hp: number;
  maxHp: number;
  ac: number;
  inspiration: boolean;
  stats: { str: number; dex: number; con: number; int: number; wis: number; cha: number };
  inventory: string[];
  spells: string[];
  spellSlots: Record<string, SpellSlotLevel>;
  conditions: string[];
  traits: string;
  ideals: string;
  bonds: string;
  flaws: string;
  oaths: string;
  secrets: string;
  referenceImagePath: string | null;
  fullBodyImageUrl?: string | null;
}

export interface Npc {
  id: number;
  campaignId: number;
  name: string;
  role: string;
  personality: string;
  goals: string;
  secrets?: string;
  status: 'vivo' | 'ferito' | 'ostile' | 'morto' | 'disperso';
  voiceId: string;
  locationId: number | null;
  attitudeByPc: Record<string, number>;
  referenceImagePath: string | null;
  fullBodyImageUrl?: string | null;
}

export interface SceneActor {
  id: string;
  entityType: 'pc' | 'npc' | 'monster';
  entityId: number;
  name: string;
  subtitle: string;
  imageUrl: string | null;
  xPercent: number;
  scale: number;
  flipped: boolean;
  hiddenFromPlayers: boolean;
}

export interface HistoryInfo {
  canUndo: boolean;
  canRedo: boolean;
  undoLabel?: string;
  redoLabel?: string;
}

export interface Location {
  id: number;
  campaignId: number;
  name: string;
  description: string;
  mood: AudioMusic;
  ambience: AudioAmbience;
  imageUrl: string | null;
  mapImageUrl: string | null;
  gridCols: number;
  gridRows: number;
  fogEnabled: boolean;
  fogRevealed: string[];
  sceneCast: SceneActor[];
}

export interface MapToken {
  id: number;
  campaignId: number;
  locationId: number;
  entityType: 'pc' | 'npc' | 'monster';
  entityId: number | null;
  label: string;
  x: number;
  y: number;
  sizeCells: number;
  color: string;
  hp: number;
  maxHp: number;
  ac: number;
  imageUrl: string | null;
  hiddenFromPlayers: boolean;
}

export interface MapAoeTemplate {
  id: string;
  locationId: number;
  shape: 'circle' | 'cone' | 'line';
  x: number;
  y: number;
  targetX: number;
  targetY: number;
  radiusCells: number;
  color: string;
  label: string;
}

export interface AudioLibrary {
  music: Record<string, string>;
  ambience: Record<string, string>;
  sfx: Record<string, string>;
}

export interface PlotThread {
  id: number;
  campaignId: number;
  title: string;
  description: string;
  urgency: number;
  status: 'active' | 'dormant' | 'resolved';
  linkedEntities: string[];
}

export interface CanonicalEvent {
  id: number;
  campaignId: number;
  sessionNumber: number;
  summary: string;
  tags: string[];
  createdAt: string;
}

export interface SacredRail {
  id: number;
  campaignId: number;
  ruleText: string;
  enabled: boolean;
}

export interface PendingProposal {
  id: number;
  campaignId: number;
  type: 'canonical_fact' | 'npc_attitude' | 'plot_thread' | 'pc_status';
  title: string;
  payload: Record<string, unknown>;
  status: 'pending' | 'accepted' | 'rejected';
  createdAt: string;
}

export interface ChatMessage {
  id: number;
  campaignId: number;
  senderName: string;
  senderRole: Role;
  characterId: number | null;
  source: 'chat' | 'voice' | 'dice' | 'system' | 'director';
  content: string;
  metadata: Record<string, unknown> | null;
  createdAt: string;
}

export interface WhisperCard {
  id: string;
  category: 'Ambientale' | 'Sociale' | 'Ritorno dal Passato';
  title: string;
  description: string;
  dmNote: string;
  linkedThread?: string;
  suggestedSfx?: AudioSfx;
}

export interface BlindDropPublic {
  id: string;
  title: string;
  publicDescription: string;
  sfx: AudioSfx;
  musicMood: AudioMusic;
  imageUrl: string | null;
  imagePending: boolean;
  createdAt: string;
}

export interface BlindDropDmAnchor {
  id: string;
  whyNow: string;
  linkedThread: string;
  exits: string[];
}

export interface CoherenceAlert {
  id: string;
  characterName: string;
  traitOrOath: string;
  note: string;
  suggestion: string;
  createdAt: string;
}

export interface NodeServiceHealth {
  online: boolean;
  label: string;
  detail: string;
}

export interface CombatEntry {
  id: number;
  campaignId: number;
  locationId: number;
  tokenId: number | null;
  name: string;
  initiative: number;
  hp: number;
  maxHp: number;
  ac: number;
  conditions: string[];
  isPlayer: boolean;
  hiddenFromPlayers: boolean;
}

export interface ThreadUpdateProposal {
  title: string;
  action: 'update' | 'new' | 'resolve';
  detail: string;
}

export interface SessionRecap {
  id: number;
  campaignId: number;
  sessionNumber: number;
  title: string;
  narrativeRecap: string;
  keyDecisions: string[];
  threadUpdates: ThreadUpdateProposal[];
  createdAt: string;
}

export interface TtsPlayEvent {
  id: string;
  speakerName: string;
  text: string;
  voiceId: string;
  audioUrl: string | null;
  mode: 'audio' | 'browser_speech';
}

export interface ExtractedDocImage {
  url: string;
  page: number;
  width: number;
  height: number;
}

export interface SourceDocument {
  id: number;
  campaignId: number;
  title: string;
  filename: string;
  mimeType: string;
  charCount: number;
  chunkCount: number;
  extractedImages: ExtractedDocImage[];
  createdAt: string;
}

export interface SourceChunk {
  id: number;
  documentId: number;
  campaignId: number;
  chunkIndex: number;
  chapterTitle: string;
  content: string;
  translatedContent?: string | null;
  translatedLanguage?: string | null;
}

export interface CampaignMonster {
  id: number;
  campaignId: number;
  name: string;
  cr: string;
  hp: number;
  ac: number;
  sizeCells: number;
  color: string;
  attacks: string;
  abilities: string;
  notes: string;
  imageUrl: string | null;
  fullBodyImageUrl?: string | null;
  sourceDocId: number | null;
}

export type CampaignItemType = 'arma' | 'armatura' | 'pozione' | 'oggetto_magico' | 'indizio' | 'tesoro';

export interface CampaignItem {
  id: number;
  campaignId: number;
  name: string;
  itemType: CampaignItemType;
  rarity: string;
  description: string;
  dmSecret?: string;
  imageUrl?: string | null;
  assignedCharacterId: number | null;
  revealedToPlayers: boolean;
  sourceDocId: number | null;
}

export type RelationType = 'alleato' | 'rivale' | 'segreto' | 'famiglia' | 'debito' | 'nemico' | 'fazione';

export interface EntityRelation {
  id: number;
  campaignId: number;
  sourceName: string;
  targetName: string;
  relationType: RelationType;
  description: string;
  secretDm?: boolean;
}

export interface SessionPlanBeat {
  id: number;
  campaignId: number;
  sessionNumber: number;
  orderIndex: number;
  title: string;
  summary: string;
  locationId: number | null;
  monsterNames: string[];
  itemNames: string[];
  status: 'planned' | 'active' | 'done';
  dmNotes: string;
}

export interface PrepExtractionBundle {
  locations: Array<{ name: string; description: string; mood: AudioMusic; ambience: AudioAmbience }>;
  npcs: Array<{ name: string; role: string; personality: string; goals: string; secrets: string }>;
  relations: Array<{
    sourceName: string;
    targetName: string;
    relationType: RelationType;
    description: string;
    secretDm: boolean;
  }>;
  monsters: Array<{
    name: string;
    cr: string;
    hp: number;
    ac: number;
    sizeCells: number;
    attacks: string;
    abilities: string;
    notes: string;
  }>;
  items: Array<{
    name: string;
    itemType: CampaignItemType;
    rarity: string;
    description: string;
    dmSecret: string;
  }>;
  plotThreads: Array<{ title: string; description: string; urgency: number }>;
  sessionBeats: Array<{
    title: string;
    summary: string;
    locationName?: string;
    monsterNames: string[];
    itemNames: string[];
    dmNotes: string;
  }>;
}

export interface QueueTelemetry {
  gpuNodePending: number;
  localPending: number;
  gpuNodeExternalModels: string[];
  localExternalModels: string[];
  fluxExternalBusy: boolean;
}

export interface NodeHealth {
  localOllama: NodeServiceHealth;
  gpuNodeOllama: NodeServiceHealth;
  whisperStt: NodeServiceHealth;
  gpuNodeFlux: NodeServiceHealth;
  localTts: NodeServiceHealth;
  gpuNodeStatus: GpuNodeStatus;
  queue?: QueueTelemetry;
  aiMode?: AiMode;
  architectureLabel?: string;
}

export type AiMode = 'local' | 'cloud' | 'hybrid' | 'none';
export type LlmProvider = 'local' | 'cloud' | 'none';
export type ImageProvider = 'local' | 'cloud' | 'mock';
export type SttProvider = 'local' | 'cloud' | 'none';
export type TtsProvider = 'local' | 'cloud' | 'browser';

/** Le chiavi API non vengono mai restituite: solo `has*ApiKey` e un'anteprima `••••` + ultime 4 cifre. */
export interface AiSettingsPublic {
  aiMode: AiMode;
  presetId: string;
  llmProvider: LlmProvider;
  cloudLlmBaseUrl: string;
  cloudLlmFastModel: string;
  cloudLlmHeavyModel: string;
  cloudLlmEmbedModel: string;
  hasCloudLlmApiKey: boolean;
  cloudLlmApiKeyPreview: string;
  imageProvider: ImageProvider;
  cloudImageBaseUrl: string;
  cloudImageModel: string;
  hasCloudImageApiKey: boolean;
  cloudImageApiKeyPreview: string;
  sttProvider: SttProvider;
  cloudSttBaseUrl: string;
  cloudSttModel: string;
  hasCloudSttApiKey: boolean;
  cloudSttApiKeyPreview: string;
  ttsProvider: TtsProvider;
  cloudTtsBaseUrl: string;
  cloudTtsModel: string;
  cloudTtsVoice: string;
  hasCloudTtsApiKey: boolean;
  cloudTtsApiKeyPreview: string;
}

export interface AiSettingsUpdatePayload {
  aiMode?: AiMode;
  presetId?: string;
  llmProvider?: LlmProvider;
  cloudLlmBaseUrl?: string;
  cloudLlmFastModel?: string;
  cloudLlmHeavyModel?: string;
  cloudLlmEmbedModel?: string;
  cloudLlmApiKey?: string;
  clearCloudLlmApiKey?: boolean;
  imageProvider?: ImageProvider;
  cloudImageBaseUrl?: string;
  cloudImageModel?: string;
  cloudImageApiKey?: string;
  clearCloudImageApiKey?: boolean;
  sttProvider?: SttProvider;
  cloudSttBaseUrl?: string;
  cloudSttModel?: string;
  cloudSttApiKey?: string;
  clearCloudSttApiKey?: boolean;
  ttsProvider?: TtsProvider;
  cloudTtsBaseUrl?: string;
  cloudTtsModel?: string;
  cloudTtsVoice?: string;
  cloudTtsApiKey?: string;
  clearCloudTtsApiKey?: boolean;
  dmPin?: string;
}

export interface CampaignSnapshot {
  campaign: Campaign;
  characters: Character[];
  npcs: Npc[];
  locations: Location[];
  mapTokens: MapToken[];
  combatEntries: CombatEntry[];
  sessionRecaps: SessionRecap[];
  sourceDocuments: SourceDocument[];
  campaignMonsters: CampaignMonster[];
  campaignItems: CampaignItem[];
  entityRelations: EntityRelation[];
  sessionPlanBeats: SessionPlanBeat[];
  plotThreads: PlotThread[];
  canonicalEvents: CanonicalEvent[];
  sacredRails: SacredRail[];
  pendingProposals: PendingProposal[];
  messages: ChatMessage[];
  history?: HistoryInfo;
}

export interface PresenceMember {
  displayName: string;
  role: Role;
  characterId: number | null;
}

export interface PrepAutoProgress {
  documentId: number;
  documentTitle: string;
  step: 'idle' | 'extracting' | 'visuals' | 'done' | 'error';
  percent: number;
  currentLabel: string;
  chaptersProcessed: number;
  chaptersTotal: number;
  totalDocumentChunks: number;
  fallbackChapters: number;
  totals: {
    locations: number;
    npcs: number;
    relations: number;
    monsters: number;
    items: number;
    plotThreads: number;
    sessionBeats: number;
    pdfMapsAssigned: number;
    visualsGenerated: number;
  };
  finished: boolean;
  error?: string;
  /** Secondi di attesa del nodo GPU occupato da un altro programma (solo durante l'attesa). */
  gpuWaitSeconds?: number;
  /** true se il DM ha annullato il batch. */
  cancelled?: boolean;
}
