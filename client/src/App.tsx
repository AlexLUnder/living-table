import React, { useCallback, useEffect, useRef, useState } from 'react';
import { io, type Socket } from 'socket.io-client';
import {
  Activity,
  BookMarked,
  BookOpen,
  Crown,
  Dices,
  Eye,
  GitBranch,
  Grid,
  KeyRound,
  LogOut,
  Maximize2,
  MessageSquare,
  Mic,
  MicOff,
  Minimize2,
  PanelLeft,
  PanelRight,
  Power,
  Radio,
  Redo2,
  Send,
  Smartphone,
  Swords,
  Tv,
  Undo2,
  User,
  Users,
  Wand2,
  X,
} from 'lucide-react';
import { soundEngine } from './audio/soundEngine';
import {
  fetchAuthState,
  hasTableAccess,
  installUnauthorizedHandler,
  joinTable,
  loginDm,
  logout,
  verifyCampaignPin,
  type AuthResult,
  type AuthState,
} from './auth';
import { ttsPlayer } from './audio/ttsPlayer';
import { VoiceCaptureManager } from './audio/voiceCapture';
import { BottomBar } from './components/BottomBar';
import { AiSettingsModal } from './components/AiSettingsModal';
import {
  CharacterCreatorModal,
  type CreateCharacterPayload,
} from './components/CharacterCreatorModal';
import { DmPanel } from './components/DmPanel';
import { DmRemote } from './components/DmRemote';
import { EntityEditorModal } from './components/EntityEditorModal';
import { EntityInspectModal, type InspectTarget } from './components/EntityInspectModal';
import { Lobby } from './components/Lobby';
import { PlayerDrawer } from './components/PlayerDrawer';
import { PrepStudioModal } from './components/PrepStudioModal';
import { SessionRecapModal } from './components/SessionRecapModal';
import { Stage } from './components/Stage';
import { TableAccessPanel } from './components/TableAccessPanel';
import { TvDisplayView } from './components/TvDisplayView';
import { WorldGraphModal } from './components/WorldGraphModal';
import { WorldSidebar } from './components/WorldSidebar';
import { translate, useI18n, type Lang } from './i18n';
import { LanguageToggle } from './i18n/LanguageToggle';
import type {
  AudioAmbience,
  AudioLibrary,
  AudioMusic,
  AudioSfx,
  AudioState,
  BlindDropDmAnchor,
  BlindDropPublic,
  Campaign,
  CampaignSnapshot,
  Character,
  ChatMessage,
  CoherenceAlert,
  InPersonMicMode,
  LobbyCampaign,
  LobbyCharacter,
  MapAoeTemplate,
  MapToken,
  NodeHealth,
  Npc,
  GpuNodeStatus,
  GpuStatusPayload,
  PendingProposal,
  PrepAutoProgress,
  PresenceMember,
  RelationType,
  Role,
  SceneActor,
  SessionMode,
  SessionRecap,
  SpatialAudioCue,
  StageMode,
  TableAudioOutput,
  TtsPlayEvent,
  TvDisplayOverlay,
  WhisperCard,
  WorldGraphState,
} from './types';

function shouldPlayGlobalAudio(
  role: Role | undefined,
  sessionMode: SessionMode | undefined,
  tableAudioOutput: TableAudioOutput | undefined
): boolean {
  if (!role || sessionMode !== 'in_person') return true;
  if (role === 'player') return false;
  if (role === 'tv') return tableAudioOutput === 'tv' || tableAudioOutput === 'all';
  return tableAudioOutput === 'dm' || tableAudioOutput === 'all';
}

/** Shows the server's (localized) error for a rejected upload or action. */
/** Phone-sized screen: the DM gets the remote instead of the booth. */
function isPhoneViewportNow(): boolean {
  if (typeof window === 'undefined') return false;
  const coarse = typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
  return window.innerWidth < 640 || (coarse && window.innerWidth < 768);
}

/** Per-device choice of the DM on a phone: the remote (default) or the full booth. */
const DM_PHONE_VIEW_KEY = 'lt.dmPhoneView';

function readDmPhoneView(): 'remote' | 'booth' {
  try {
    return window.localStorage.getItem(DM_PHONE_VIEW_KEY) === 'booth' ? 'booth' : 'remote';
  } catch {
    return 'remote';
  }
}

async function alertUploadError(res: Response): Promise<void> {
  const body = (await res.json().catch(() => null)) as { error?: unknown } | null;
  const message = typeof body?.error === 'string' && body.error ? body.error : `HTTP ${res.status}`;
  window.alert(message);
}

export function App() {
  const { t } = useI18n();
  const [campaigns, setCampaigns] = useState<LobbyCampaign[]>([]);
  /** Cloud AI hosts that receive game data (empty = everything stays on local machines). */
  const [aiCloudHosts, setAiCloudHosts] = useState<string[]>([]);
  const [auth, setAuth] = useState<AuthState | null>(null);
  const [lobbyNotice, setLobbyNotice] = useState<string | null>(null);
  // Join code from an invite link (?code=...): read once, then removed from the address bar.
  const [initialJoinCode] = useState<string>(() =>
    typeof window !== 'undefined' ? (new URLSearchParams(window.location.search).get('code') ?? '').toUpperCase() : ''
  );
  const [showTableAccess, setShowTableAccess] = useState(false);
  const [selectedCampaignId, setSelectedCampaignId] = useState<number>(1);
  const [health, setHealth] = useState<NodeHealth | null>(null);
  const [showHealthMenu, setShowHealthMenu] = useState(false);
  const [audioLibrary, setAudioLibrary] = useState<AudioLibrary>({ music: {}, ambience: {}, sfx: {} });
  const [session, setSession] = useState<{
    campaignId: number;
    role: Role;
    characterId: number | null;
    displayName: string;
  } | null>(null);

  const [snapshot, setSnapshot] = useState<CampaignSnapshot | null>(null);
  const [presence, setPresence] = useState<PresenceMember[]>([]);
  const [speakingIds, setSpeakingIds] = useState<Set<number>>(new Set());
  const [gpuNodeStatus, setGpuNodeStatus] = useState<GpuNodeStatus>('idle');
  const [gpuFallback, setGpuFallback] = useState(false);
  const [gpuWaitMs, setGpuWaitMs] = useState<number | null>(null);

  // Layout Focus / Sidebars collassabili
  const [showLeftSidebar, setShowLeftSidebar] = useState(true);
  const [showRightSidebar, setShowRightSidebar] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1200 : true
  );

  const [whispers, setWhispers] = useState<WhisperCard[]>([]);
  const [loadingWhispers, setLoadingWhispers] = useState(false);
  const [loadingBlindDrop, setLoadingBlindDrop] = useState(false);
  const [generatingScene, setGeneratingScene] = useState(false);
  const [generatingMap, setGeneratingMap] = useState(false);
  const [generatingRecap, setGeneratingRecap] = useState(false);
  const [generatingPortraitKey, setGeneratingPortraitKey] = useState<string | null>(null);
  const [generatingEntityKey, setGeneratingEntityKey] = useState<string | null>(null);
  const [historyBusy, setHistoryBusy] = useState(false);

  const [blindDrop, setBlindDrop] = useState<BlindDropPublic | null>(null);
  const [dmAnchor, setDmAnchor] = useState<BlindDropDmAnchor | null>(null);
  const [stageImageUrl, setStageImageUrl] = useState<string | null>(null);
  const [aoeTemplate, setAoeTemplate] = useState<MapAoeTemplate | null>(null);
  const [mapPing, setMapPing] = useState<{
    locationId: number;
    x: number;
    y: number;
    color: string;
    senderName: string;
    ts: number;
  } | null>(null);
  const [coherenceAlerts, setCoherenceAlerts] = useState<CoherenceAlert[]>([]);
  const [audioSuggestion, setAudioSuggestion] = useState<{
    music: AudioMusic;
    ambience: AudioAmbience;
    reason: string;
  } | null>(null);

  const [editorTarget, setEditorTarget] = useState<
    { kind: 'pc'; data: Character } | { kind: 'npc'; data: Npc } | null
  >(null);
  const [inspectRef, setInspectRef] = useState<{
    kind: 'pc' | 'npc' | 'monster' | 'item';
    id: number;
  } | null>(null);
  const [showWorldGraph, setShowWorldGraph] = useState(false);
  const [showPrepStudio, setShowPrepStudio] = useState(false);
  const [showCharacterCreator, setShowCharacterCreator] = useState(false);
  const [showAiSettings, setShowAiSettings] = useState(false);
  const [batchProgress, setBatchProgress] = useState<{
    done: number;
    total: number;
    currentLabel: string;
    finished: boolean;
  } | null>(null);
  const [autoProgress, setAutoProgress] = useState<PrepAutoProgress | null>(null);
  const [recapModal, setRecapModal] = useState<{ mode: 'studio' | 'cinema'; recap: SessionRecap | null } | null>(null);

  const [micActive, setMicActive] = useState(false);
  const [micMode, setMicMode] = useState<'vad' | 'ptt'>('vad');
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [sttStatus, setSttStatus] = useState<string | null>(null);
  const [micLevelDb, setMicLevelDb] = useState<number | null>(null);
  const [volume, setVolume] = useState(0.55);
  const [muted, setMuted] = useState(false);
  const [channelVolumes, setChannelVolumes] = useState(() => soundEngine.getChannelVolumes());
  const [tvOverlay, setTvOverlay] = useState<TvDisplayOverlay | null>(null);
  const [tvInvite, setTvInvite] = useState<{ url: string; title: string; homeNetwork?: boolean } | null>(null);
  const [tvAudioUnlocked, setTvAudioUnlocked] = useState(false);
  const [isCompactViewport, setIsCompactViewport] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth < 1024 : false
  );
  const [isPhoneViewport, setIsPhoneViewport] = useState(isPhoneViewportNow);
  const [dmPhoneView, setDmPhoneView] = useState<'remote' | 'booth'>(readDmPhoneView);
  const [mobileTab, setMobileTab] = useState<'sheet' | 'stage' | 'chat' | 'diary'>('stage');
  const [mobileChatInput, setMobileChatInput] = useState('');
  /** Phone chat field focused: the on-screen keyboard is up, so the bottom tabs step aside. */
  const [mobileTyping, setMobileTyping] = useState(false);
  const [dmSyncLive, setDmSyncLive] = useState(false);
  const [dmPreviewLocationId, setDmPreviewLocationId] = useState<number | null>(null);
  const [dmPreviewStageMode, setDmPreviewStageMode] = useState<StageMode | null>(null);

  const socketRef = useRef<Socket | null>(null);
  const voiceRef = useRef<VoiceCaptureManager | null>(null);
  const volumeRef = useRef(volume);
  const mutedRef = useRef(muted);
  const globalAudioAllowedRef = useRef(true);
  // Campaign (content) language: used for browser TTS fallback and names stored in the campaign.
  const campaignLangRef = useRef<Lang>('it');
  volumeRef.current = volume;
  mutedRef.current = muted;
  campaignLangRef.current = snapshot?.campaign.language ?? 'it';

  useEffect(() => {
    const onResize = () => {
      setIsCompactViewport(window.innerWidth < 1024);
      setIsPhoneViewport(isPhoneViewportNow());
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  // Visible area above the on-screen keyboard (iOS keeps the layout viewport full height):
  // the phone player layout is sized to it so the chat field never ends up under the keyboard.
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const root = document.documentElement;
    const sync = () => {
      root.style.setProperty('--app-vvh', `${Math.round(vv.height)}px`);
      root.style.setProperty('--app-vvtop', `${Math.max(0, Math.round(vv.offsetTop))}px`);
    };
    sync();
    vv.addEventListener('resize', sync);
    vv.addEventListener('scroll', sync);
    return () => {
      vv.removeEventListener('resize', sync);
      vv.removeEventListener('scroll', sync);
      root.style.removeProperty('--app-vvh');
      root.style.removeProperty('--app-vvtop');
    };
  }, []);

  const fetchSnapshot = useCallback(
    async (campaignId: number, role: Role, characterId: number | null = null) => {
      const charParam = characterId !== null ? `&characterId=${characterId}` : '';
      const res = await fetch(`/api/campaigns/${campaignId}/state?role=${role}${charParam}`);
      if (res.ok) {
        const data = (await res.json()) as CampaignSnapshot;
        setSnapshot(data);
      }
    },
    []
  );

  const refreshHealth = useCallback(async () => {
    const hRes = await fetch('/api/health');
    if (hRes.ok) setHealth((await hRes.json()) as NodeHealth);
  }, []);

  const refreshCampaigns = useCallback(async (): Promise<LobbyCampaign[]> => {
    const res = await fetch('/api/campaigns');
    if (!res.ok) return [];
    const data = (await res.json()) as { campaigns: LobbyCampaign[]; aiCloudHosts?: string[] };
    setCampaigns(data.campaigns);
    setAiCloudHosts(Array.isArray(data.aiCloudHosts) ? data.aiCloudHosts : []);
    return data.campaigns;
  }, []);

  const refreshAuth = useCallback(async (): Promise<AuthState> => {
    const next = await fetchAuthState();
    setAuth(next);
    return next;
  }, []);

  useEffect(() => {
    void (async () => {
      const params = new URLSearchParams(window.location.search);
      if (params.has('code')) {
        // The join code stays in memory only: drop it from the address bar and history.
        params.delete('code');
        const rest = params.toString();
        window.history.replaceState({}, '', `${window.location.pathname}${rest ? `?${rest}` : ''}`);
      }
      const [list, me, hRes] = await Promise.all([refreshCampaigns(), refreshAuth(), fetch('/api/health')]);
      if (hRes.ok) {
        setHealth((await hRes.json()) as NodeHealth);
      }
      const requestedId = Number(params.get('campaign'));
      const target = list.find((c) => c.id === requestedId) ?? list[0];
      if (!target) return;
      setSelectedCampaignId(target.id);
      if (params.get('view') !== 'tv') return;

      // TV link: enter directly with an existing session for this table, or with the code from the link.
      let canEnter = hasTableAccess(me.session, target.id);
      if (canEnter && me.session?.role !== 'dm') {
        canEnter = (await joinTable(target.id, 'tv', null, '')).ok;
      } else if (!canEnter && target.lanJoin) {
        // Home network and the campaign is open to it: the TV joins without a code.
        canEnter = (await joinTable(target.id, 'tv', null, '')).ok;
      }
      if (!canEnter && me.session?.role !== 'dm' && initialJoinCode) {
        const out = await joinTable(target.id, 'tv', null, initialJoinCode);
        canEnter = out.ok;
        if (!out.ok) setLobbyNotice(describeAuthError(out));
      }
      if (canEnter) {
        await refreshAuth();
        enterTableRef.current?.('tv', null, target.id);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // A 401 from the API means the session is gone: back to the Lobby with a short message.
  const sessionRef = useRef(session);
  sessionRef.current = session;
  const leaveRef = useRef<() => void>(() => {});
  const enterTableRef = useRef<
    ((role: Role, character: { id: number; name: string } | null, campaignId?: number) => void) | null
  >(null);
  const handleUnauthorized = useCallback(
    (message?: string) => {
      if (!sessionRef.current) return;
      leaveRef.current();
      setLobbyNotice(message ?? t('app.sessionExpired'));
      void refreshAuth();
    },
    [refreshAuth, t]
  );
  useEffect(() => installUnauthorizedHandler(() => handleUnauthorized()), [handleUnauthorized]);

  const describeAuthError = (out: Extract<AuthResult, { ok: false }>): string => {
    if (out.status === 429) {
      return out.retryAfter ? t('lobby.tooManyAttempts', { seconds: out.retryAfter }) : out.error;
    }
    if (out.code === 'join_code_wrong') return t('lobby.joinCodeWrong');
    if (out.code === 'dm_pin_wrong') return t('lobby.dmPinWrong');
    if (out.code === 'dm_loopback_only') return t('lobby.dmLoopbackOnly');
    return out.error || t('lobby.pinWrong');
  };

  // Socket connection when joined
  useEffect(() => {
    if (!session) return;
    let active = true;

    void fetchSnapshot(session.campaignId, session.role, session.characterId);
    void (async () => {
      const aRes = await fetch('/api/audio/library');
      if (active && aRes.ok) {
        const lib = (await aRes.json()) as AudioLibrary;
        setAudioLibrary(lib);
        soundEngine.setLibrary(lib);
      }
    })();

    // Same-origin connection: the HttpOnly session cookie travels with the handshake.
    const socket = io();
    socketRef.current = socket;

    socket.on('connect', () => {
      socket.emit('room:join', session);
    });

    socket.on('connect_error', (err: Error) => {
      if (active && err.message === 'unauthorized') handleUnauthorized();
    });

    socket.on('auth:error', (payload: { code?: string }) => {
      if (!active) return;
      handleUnauthorized(
        payload?.code === 'campaign_locked'
          ? t('app.campaignLockedNotice')
          : payload?.code === 'session_revoked'
            ? t('app.signedOutByDm')
            : undefined
      );
    });

    socket.on('room:presence', (members: PresenceMember[]) => {
      if (active) setPresence(members);
    });

    socket.on('gpu:status', (payload: GpuStatusPayload) => {
      if (!active) return;
      setGpuNodeStatus(payload.status);
      setGpuFallback(payload.fallback === 'local');
      setGpuWaitMs((payload.waitingJobs ?? 0) > 0 ? (payload.waitingMs ?? 0) : null);
    });

    socket.on('state:invalidate', () => {
      if (active) void fetchSnapshot(session.campaignId, session.role, session.characterId);
    });

    socket.on('state:sync', (nextSnap: CampaignSnapshot) => {
      if (active) setSnapshot(nextSnap);
    });

    socket.on('audio:library_updated', (lib: AudioLibrary) => {
      if (!active) return;
      setAudioLibrary(lib);
      soundEngine.setLibrary(lib);
    });

    socket.on('tts:play', (ev: TtsPlayEvent) => {
      const canHearGlobal = globalAudioAllowedRef.current;
      if (canHearGlobal && !mutedRef.current) {
        voiceRef.current?.setSuppressed(true);
        window.setTimeout(() => voiceRef.current?.setSuppressed(false), 3200);
      }
      void ttsPlayer.play(
        ev,
        volumeRef.current,
        mutedRef.current || !canHearGlobal,
        campaignLangRef.current
      );
    });

    socket.on(
      'campaign:settings_updated',
      (payload: {
        sessionMode: SessionMode;
        tableAudioOutput: TableAudioOutput;
        inPersonMicMode: InPersonMicMode;
      }) => {
        if (!active) return;
        setSnapshot((prev) =>
          prev
            ? {
                ...prev,
                campaign: {
                  ...prev.campaign,
                  sessionMode: payload.sessionMode,
                  tableAudioOutput: payload.tableAudioOutput,
                  inPersonMicMode: payload.inPersonMicMode,
                },
              }
            : prev
        );
      }
    );

    socket.on('tv:overlay', (payload: { overlay: TvDisplayOverlay | null }) => {
      if (active) setTvOverlay(payload.overlay ?? null);
    });

    socket.on('tv:invite_qr', (payload: { invite: { url: string; title: string; homeNetwork?: boolean } | null }) => {
      if (active) setTvInvite(payload?.invite ?? null);
    });

    socket.on('audio:spatial_cue', (cue: SpatialAudioCue) => {
      if (!active || mutedRef.current) return;
      const vol = cue.effectiveVolume ?? cue.targetVolume ?? 1;
      const pan = cue.pan ?? 0;
      if (cue.kind === 'sfx' && cue.sfx) {
        void soundEngine.playSfx(cue.sfx, { spatial: true, volumeScale: vol, pan });
      } else if (cue.kind === 'ambience_burst' && cue.ambience) {
        void soundEngine.playAmbienceBurst(cue.ambience, cue.durationMs ?? 8000, {
          volumeScale: vol,
          pan,
        });
      } else if (cue.kind === 'tts' && cue.ttsEvent) {
        void ttsPlayer.play(
          cue.ttsEvent,
          Math.max(0.15, Math.min(1, volumeRef.current * vol * 1.15)),
          mutedRef.current,
          campaignLangRef.current
        );
      }
    });

    socket.on('recap:show', (recap: SessionRecap) => {
      if (active) setRecapModal({ mode: 'cinema', recap });
    });

    socket.on('recap:hide', () => {
      if (active) setRecapModal(null);
    });

    socket.on('chat:message', (msg: ChatMessage) => {
      if (!active) return;
      setSnapshot((prev) => (prev ? { ...prev, messages: [...prev.messages, msg] } : prev));
    });

    socket.on('tension:updated', (payload: { tension: number }) => {
      if (!active) return;
      setSnapshot((prev) =>
        prev ? { ...prev, campaign: { ...prev.campaign, tension: payload.tension } } : prev
      );
    });

    socket.on('stage:mode_updated', (payload: { stageMode: StageMode }) => {
      if (!active) return;
      setSnapshot((prev) =>
        prev ? { ...prev, campaign: { ...prev.campaign, stageMode: payload.stageMode } } : prev
      );
    });

    socket.on('map:token_moved', (moved: MapToken) => {
      if (!active) return;
      setSnapshot((prev) =>
        prev
          ? {
              ...prev,
              mapTokens: prev.mapTokens.map((t) => (t.id === moved.id ? moved : t)),
            }
          : prev
      );
    });

    socket.on(
      'map:fog_updated',
      (payload: { locationId: number; fogEnabled: boolean; fogRevealed: string[] }) => {
        if (!active) return;
        setSnapshot((prev) =>
          prev
            ? {
                ...prev,
                locations: prev.locations.map((l) =>
                  l.id === payload.locationId
                    ? { ...l, fogEnabled: payload.fogEnabled, fogRevealed: payload.fogRevealed }
                    : l
                ),
              }
            : prev
        );
      }
    );

    socket.on(
      'map:ping',
      (p: { locationId: number; x: number; y: number; color: string; senderName: string; ts: number }) => {
        if (active) setMapPing(p);
      }
    );

    socket.on('map:aoe_updated', (aoe: MapAoeTemplate | null) => {
      if (active) setAoeTemplate(aoe);
    });

    socket.on('audio:update', (state: AudioState) => {
      if (!active) return;
      void soundEngine.setMusic(state.music);
      void soundEngine.setAmbience(state.ambience);
      if (state.secondaryAmbience !== undefined) {
        void soundEngine.setSecondaryAmbience(state.secondaryAmbience);
      }
      if (state.sfx) void soundEngine.playSfx(state.sfx);
      setSnapshot((prev) =>
        prev
          ? {
              ...prev,
              campaign: {
                ...prev.campaign,
                audioMode: state.mode,
                currentMusic: state.music,
                currentAmbience: state.ambience,
                secondaryAmbience: state.secondaryAmbience ?? prev.campaign.secondaryAmbience,
              },
            }
          : prev
      );
    });

    socket.on('audio:sfx', (payload: { sfx: AudioSfx }) => {
      void soundEngine.playSfx(payload.sfx);
    });

    socket.on('audio:suggestion', (s: { music: AudioMusic; ambience: AudioAmbience; reason: string }) => {
      if (active) setAudioSuggestion(s);
    });

    socket.on('proposal:new', (proposal: PendingProposal) => {
      if (!active) return;
      setSnapshot((prev) =>
        prev ? { ...prev, pendingProposals: [proposal, ...prev.pendingProposals] } : prev
      );
    });

    socket.on('coherence:alert', (alert: CoherenceAlert) => {
      if (!active) return;
      setCoherenceAlerts((prev) => [alert, ...prev].slice(0, 6));
    });

    socket.on('director:blind_drop_public', (ev: BlindDropPublic) => {
      if (!active) return;
      setBlindDrop(ev);
      void soundEngine.playSfx(ev.sfx);
    });

    socket.on('director:blind_drop_dm', (anchor: BlindDropDmAnchor) => {
      if (!active) return;
      setDmAnchor(anchor);
    });

    socket.on('stage:image_updated', (payload: { dropId?: string; imageUrl: string }) => {
      if (!active) return;
      setStageImageUrl(payload.imageUrl);
      setBlindDrop((prev) =>
        prev && (!payload.dropId || prev.id === payload.dropId)
          ? { ...prev, imageUrl: payload.imageUrl, imagePending: false }
          : prev
      );
    });

    socket.on(
      'voice:speaking',
      (payload: { characterId: number | null; speaking: boolean }) => {
        if (!active || payload.characterId === null) return;
        setSpeakingIds((prev) => {
          const next = new Set(prev);
          if (payload.speaking) next.add(payload.characterId!);
          else next.delete(payload.characterId!);
          return next;
        });
      }
    );

    socket.on(
      'prep:batch_progress',
      (payload: { done: number; total: number; currentLabel: string; finished: boolean; waitingSeconds?: number }) => {
        if (!active) return;
        setBatchProgress(payload);
      }
    );

    socket.on('prep:auto_progress', (payload: PrepAutoProgress) => {
      if (!active) return;
      setAutoProgress(payload);
    });

    return () => {
      active = false;
      socket.disconnect();
      socketRef.current = null;
      voiceRef.current?.stop();
      ttsPlayer.stop();
    };
  }, [session, fetchSnapshot]);

  const globalAudioAllowed = shouldPlayGlobalAudio(
    session?.role,
    snapshot?.campaign.sessionMode,
    snapshot?.campaign.tableAudioOutput
  );
  globalAudioAllowedRef.current = globalAudioAllowed;

  useEffect(() => {
    soundEngine.setGlobalRoutingMuted(!globalAudioAllowed);
    if (!globalAudioAllowed) {
      ttsPlayer.stop();
    }
  }, [globalAudioAllowed]);

  useEffect(() => {
    if (!session || !snapshot) return;
    if (globalAudioAllowed) {
      void soundEngine.setMusic(snapshot.campaign.currentMusic);
      void soundEngine.setAmbience(snapshot.campaign.currentAmbience);
      void soundEngine.setSecondaryAmbience(snapshot.campaign.secondaryAmbience ?? 'none');
    }
  }, [
    session?.campaignId,
    session?.role,
    globalAudioAllowed,
    snapshot?.campaign.currentMusic,
    snapshot?.campaign.currentAmbience,
    snapshot?.campaign.secondaryAmbience,
  ]);

  useEffect(() => {
    if (session?.role === 'player' && snapshot?.campaign.sessionMode === 'in_person') {
      if (snapshot.campaign.inPersonMicMode === 'ptt_only') {
        setMicMode('ptt');
      }
      if (snapshot.campaign.inPersonMicMode === 'single_table' && micActive) {
        voiceRef.current?.stop();
        setMicActive(false);
        setIsSpeaking(false);
        setSttStatus(t('app.micManagedByDmTable'));
      }
    }
  }, [
    session?.role,
    snapshot?.campaign.sessionMode,
    snapshot?.campaign.inPersonMicMode,
    micActive,
  ]);

  const speakTts = async (text: string, speakerName: string, voiceId = 'narrator', broadcast = true) => {
    if (!session) return;
    soundEngine.unlock();
    await fetch('/api/tts/speak', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        campaignId: session.campaignId,
        text,
        speakerName,
        voiceId,
        broadcast,
      }),
    });
  };

  const handleJoin = async (
    role: Role,
    character: { id: number; name: string } | null,
    campaignIdOverride?: number
  ) => {
    soundEngine.unlock();
    if (role === 'tv') setTvAudioUnlocked(true);
    const campaignId = campaignIdOverride ?? (selectedCampaignId || campaigns[0]?.id || 1);
    const campaignLang: Lang = campaigns.find((c) => c.id === campaignId)?.language ?? 'it';
    setLobbyNotice(null);
    setShowLeftSidebar(true);
    // DM on a tablet (< 1200 px): one sidebar at a time, or the stage gets squeezed to nothing.
    setShowRightSidebar(!(role === 'dm' && window.innerWidth < 1200));
    setDmPreviewLocationId(null);
    setDmPreviewStageMode(null);
    // Snapshot read with the new session (the Lobby has no snapshot before joining).
    const charParam = character ? `&characterId=${character.id}` : '';
    const stateRes = await fetch(`/api/campaigns/${campaignId}/state?role=${role}${charParam}`);
    if (!stateRes.ok) {
      const err = (await stateRes.json().catch(() => ({}))) as { error?: string };
      setLobbyNotice(err.error ?? t('app.sessionExpired'));
      void refreshAuth();
      return;
    }
    const snapshot = (await stateRes.json()) as CampaignSnapshot;
    setSnapshot(snapshot);
    setMobileTab(snapshot.campaign.sessionMode === 'in_person' ? 'sheet' : 'stage');
    setSession({
      campaignId,
      role,
      characterId: character?.id ?? null,
      displayName:
        role === 'dm'
          ? translate(campaignLang, 'common.dungeonMaster')
          : role === 'tv'
            ? translate(campaignLang, 'app.displayNameTv')
            : character?.name ?? translate(campaignLang, 'app.displayNamePlayer'),
    });
    if (snapshot) {
      const allowGlobal = shouldPlayGlobalAudio(
        role,
        snapshot.campaign.sessionMode,
        snapshot.campaign.tableAudioOutput
      );
      soundEngine.setGlobalRoutingMuted(!allowGlobal);
      if (allowGlobal) {
        void soundEngine.setMusic(snapshot.campaign.currentMusic);
        void soundEngine.setAmbience(snapshot.campaign.currentAmbience);
        void soundEngine.setSecondaryAmbience(snapshot.campaign.secondaryAmbience ?? 'none');
      }
    }
  };

  enterTableRef.current = (role, character, campaignId) => void handleJoin(role, character, campaignId);

  const handleLeave = () => {
    voiceRef.current?.stop();
    ttsPlayer.stop();
    setMicActive(false);
    setMicLevelDb(null);
    setTvOverlay(null);
    setDmPreviewLocationId(null);
    setDmPreviewStageMode(null);
    setSession(null);
    setBlindDrop(null);
    setDmAnchor(null);
    if (typeof window !== 'undefined' && window.location.search.includes('view=tv')) {
      window.history.replaceState({}, '', window.location.pathname);
    }
    void refreshCampaigns();
  };
  leaveRef.current = handleLeave;

  /** DM sign-out: ends the session cookie and returns to the Lobby. */
  const handleSignOut = async () => {
    await logout();
    if (session) handleLeave();
    await refreshAuth();
  };

  const handleSendChat = (content: string, source: 'chat' | 'voice' = 'chat') => {
    if (!session || !socketRef.current) return;
    soundEngine.unlock();
    socketRef.current.emit('chat:send', {
      campaignId: session.campaignId,
      senderName: session.displayName,
      senderRole: session.role,
      characterId: session.characterId,
      content,
      source,
    });
  };

  const handleToggleMic = async () => {
    if (!session) return;
    soundEngine.unlock();
    if (
      session.role === 'player' &&
      snapshot?.campaign.sessionMode === 'in_person' &&
      snapshot.campaign.inPersonMicMode === 'single_table'
    ) {
      setSttStatus(t('app.inPersonTableMicOnly'));
      return;
    }

    if (micActive) {
      voiceRef.current?.stop();
      setMicActive(false);
      setIsSpeaking(false);
      setMicLevelDb(null);
      return;
    }

    const effectiveMode: 'vad' | 'ptt' =
      session.role === 'player' &&
      snapshot?.campaign.sessionMode === 'in_person' &&
      snapshot.campaign.inPersonMicMode === 'ptt_only'
        ? 'ptt'
        : micMode;

    const mgr = new VoiceCaptureManager({
      onSpeakingChange: (speaking) => {
        setIsSpeaking(speaking);
        socketRef.current?.emit('voice:speaking', {
          campaignId: session.campaignId,
          characterId: session.characterId,
          speaking,
          displayName: session.displayName,
        });
      },
      onLevelChange: (db) => setMicLevelDb(db),
      onChunkReady: async (blob, metrics) => {
        setSttStatus(t('app.sttTranscribing'));
        const form = new FormData();
        form.append('audio', blob, 'speech.webm');
        form.append('campaignId', String(session.campaignId));
        form.append('speakerName', session.displayName);
        form.append('role', session.role);
        form.append('deviceId', metrics.deviceId);
        form.append('startedAt', String(metrics.startedAt));
        form.append('endedAt', String(metrics.endedAt));
        form.append('rmsDb', String(metrics.rmsDb));
        form.append('peakDb', String(metrics.peakDb));
        if (session.characterId !== null) form.append('characterId', String(session.characterId));
        try {
          const res = await fetch('/api/stt/transcribe', { method: 'POST', body: form });
          if (res.ok) {
            const data = (await res.json()) as {
              text?: string;
              suppressedByArbiter?: boolean;
              winnerSpeaker?: string;
            };
            if (data.suppressedByArbiter) {
              setSttStatus(
                data.winnerSpeaker
                  ? t('app.sttTakenBy', { name: data.winnerSpeaker })
                  : t('app.sttEchoFiltered')
              );
            } else {
              setSttStatus(data.text ? `"${data.text.slice(0, 26)}..."` : null);
            }
          } else {
            setSttStatus(t('app.sttWhisperOffline'));
          }
        } catch {
          setSttStatus(t('app.sttError'));
        }
      },
      onError: (msg) => setSttStatus(msg),
    });

    const ok = await mgr.start(effectiveMode, {
      inPersonMode: snapshot?.campaign.sessionMode === 'in_person',
    });
    if (ok) {
      voiceRef.current = mgr;
      setMicActive(true);
      setSttStatus(effectiveMode === 'ptt' ? t('app.sttPttReady') : t('app.sttListening'));
    }
  };

  const handleUndo = useCallback(async () => {
    if (!session || session.role !== 'dm' || historyBusy) return;
    setHistoryBusy(true);
    try {
      const res = await fetch(`/api/campaigns/${session.campaignId}/undo`, { method: 'POST' });
      if (res.ok) {
        await fetchSnapshot(session.campaignId, session.role, session.characterId);
      }
    } finally {
      setHistoryBusy(false);
    }
  }, [fetchSnapshot, historyBusy, session]);

  const handleRedo = useCallback(async () => {
    if (!session || session.role !== 'dm' || historyBusy) return;
    setHistoryBusy(true);
    try {
      const res = await fetch(`/api/campaigns/${session.campaignId}/redo`, { method: 'POST' });
      if (res.ok) {
        await fetchSnapshot(session.campaignId, session.role, session.characterId);
      }
    } finally {
      setHistoryBusy(false);
    }
  }, [fetchSnapshot, historyBusy, session]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!session || session.role !== 'dm') return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      const mod = e.ctrlKey || e.metaKey;
      if (!mod) return;
      const key = e.key.toLowerCase();
      if (key === 'z' && !e.shiftKey) {
        e.preventDefault();
        void handleUndo();
      } else if (key === 'y' || (key === 'z' && e.shiftKey)) {
        e.preventDefault();
        void handleRedo();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleRedo, handleUndo, session]);

  const createCharacterInCampaign = async (
    campaignId: number,
    data: CreateCharacterPayload,
    options: { generatePortrait: boolean; joinAfter: boolean }
  ) => {
    const res = await fetch(`/api/campaigns/${campaignId}/characters`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    });
    if (!res.ok) {
      throw new Error(t('app.createCharacterError'));
    }
    const out = (await res.json()) as { character: Character };
    if (options.generatePortrait) {
      void fetch(`/api/campaigns/${campaignId}/visuals/entity`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ entityType: 'pc', entityId: out.character.id, variant: 'portrait' }),
      }).then(async () => {
        if (session) await fetchSnapshot(campaignId, session.role, session.characterId);
        else await refreshCampaigns();
      });
    }
    if (session) await fetchSnapshot(campaignId, session.role, session.characterId);
    else await refreshCampaigns();
    if (options.joinAfter && !session) {
      // A player who creates a character is bound to it by the server; the DM can join as that player too.
      await refreshAuth();
      await handleJoin('player', out.character, campaignId);
    }
  };

  const seedStarterParty = async (campaignId: number) => {
    const lang: Lang = campaigns.find((c) => c.id === campaignId)?.language ?? 'it';
    const tr = (key: Parameters<typeof translate>[1]) => translate(lang, key);
    const list = (key: Parameters<typeof translate>[1]) => tr(key).split('|');
    const starterParty: CreateCharacterPayload[] = [
      {
        name: tr('app.starter1Name'),
        playerName: tr('app.starter1Player'),
        race: tr('app.starter1Race'),
        charClass: tr('app.starter1Class'),
        level: 3,
        maxHp: 32,
        ac: 17,
        stats: { str: 16, dex: 12, con: 16, int: 10, wis: 12, cha: 9 },
        inventory: list('app.starter1Inventory'),
        spells: list('app.starter1Spells'),
        spellSlots: { '1': { max: 0, used: 0 }, '2': { max: 0, used: 0 }, '3': { max: 0, used: 0 } },
        traits: tr('app.starter1Traits'),
        ideals: tr('app.starter1Ideals'),
        bonds: tr('app.starter1Bonds'),
        flaws: tr('app.starter1Flaws'),
        oaths: '',
      },
      {
        name: tr('app.starter2Name'),
        playerName: tr('app.starter2Player'),
        race: tr('app.starter2Race'),
        charClass: tr('app.starter2Class'),
        level: 3,
        maxHp: 20,
        ac: 13,
        stats: { str: 8, dex: 14, con: 13, int: 16, wis: 13, cha: 11 },
        inventory: list('app.starter2Inventory'),
        spells: list('app.starter2Spells'),
        spellSlots: { '1': { max: 4, used: 0 }, '2': { max: 2, used: 0 }, '3': { max: 0, used: 0 } },
        traits: tr('app.starter2Traits'),
        ideals: tr('app.starter2Ideals'),
        bonds: tr('app.starter2Bonds'),
        flaws: tr('app.starter2Flaws'),
        oaths: '',
      },
      {
        name: tr('app.starter3Name'),
        playerName: tr('app.starter3Player'),
        race: tr('app.starter3Race'),
        charClass: tr('app.starter3Class'),
        level: 3,
        maxHp: 24,
        ac: 15,
        stats: { str: 10, dex: 17, con: 13, int: 13, wis: 12, cha: 14 },
        inventory: list('app.starter3Inventory'),
        spells: list('app.starter3Spells'),
        spellSlots: { '1': { max: 0, used: 0 }, '2': { max: 0, used: 0 }, '3': { max: 0, used: 0 } },
        traits: tr('app.starter3Traits'),
        ideals: tr('app.starter3Ideals'),
        bonds: tr('app.starter3Bonds'),
        flaws: tr('app.starter3Flaws'),
        oaths: '',
      },
    ];
    for (const pc of starterParty) {
      await fetch(`/api/campaigns/${campaignId}/characters`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(pc),
      });
    }
    await refreshCampaigns();
  };

  if (!session || !snapshot) {
    return (
      <>
        <Lobby
          campaigns={campaigns}
          selectedCampaignId={selectedCampaignId}
          characters={campaigns.find((c) => c.id === selectedCampaignId)?.characters ?? []}
          health={health}
          auth={auth}
          aiCloudHosts={aiCloudHosts}
          notice={lobbyNotice}
          initialJoinCode={initialJoinCode}
          describeAuthError={describeAuthError}
          onSelectCampaign={(id) => {
            setSelectedCampaignId(id);
          }}
          onCreateCampaign={async (data) => {
            const res = await fetch('/api/campaigns', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(data),
            });
            if (res.ok) {
              const out = (await res.json()) as { campaign: Campaign };
              await refreshCampaigns();
              setSelectedCampaignId(out.campaign.id);
            }
          }}
          onDeleteCampaign={async (id) => {
            const res = await fetch(`/api/campaigns/${id}`, { method: 'DELETE' });
            if (res.ok) {
              const out = (await res.json()) as { campaigns: LobbyCampaign[] };
              setCampaigns(out.campaigns);
              const nextId = out.campaigns[0]?.id;
              if (nextId !== undefined) setSelectedCampaignId(nextId);
            }
          }}
          onCreateCharacter={createCharacterInCampaign}
          onDeleteCharacter={async (characterId) => {
            await fetch(`/api/characters/${characterId}`, { method: 'DELETE' });
            await refreshCampaigns();
          }}
          onSeedStarterParty={seedStarterParty}
          onDmLogin={async (pin) => {
            const out = await loginDm(pin);
            if (out.ok) await refreshAuth();
            return out;
          }}
          onTableJoin={async (campaignId, role, characterId, joinCode) => {
            const out = await joinTable(campaignId, role, characterId, joinCode);
            if (out.ok) await refreshAuth();
            return out;
          }}
          onVerifyDmPin={async (campaignId, pin) => {
            const out = await verifyCampaignPin(campaignId, pin);
            if (out.ok) await refreshAuth();
            return out;
          }}
          onSignOut={handleSignOut}
          onJoin={(role, character) => void handleJoin(role, character)}
          onOpenAiSettings={() => setShowAiSettings(true)}
        />
        {showAiSettings && (
          <AiSettingsModal
            onClose={() => setShowAiSettings(false)}
            onSaved={(nextHealth) => setHealth(nextHealth)}
          />
        )}
      </>
    );
  }

  const activeLocation =
    snapshot.locations.find((l) => l.id === snapshot.campaign.activeLocationId) ??
    snapshot.locations[0] ??
    null;

  const myCharacter =
    snapshot.characters.find((c) => c.id === session.characterId) ?? snapshot.characters[0] ?? null;

  const tvConnected = presence.some((p) => p.role === 'tv');
  const micLockedMode: 'ptt_only' | 'single_table' | null =
    session.role === 'player' && snapshot.campaign.sessionMode === 'in_person'
      ? snapshot.campaign.inPersonMicMode === 'ptt_only'
        ? 'ptt_only'
        : snapshot.campaign.inPersonMicMode === 'single_table'
          ? 'single_table'
          : null
      : null;

  const handleUpdateSessionSettings = async (patch: {
    sessionMode?: SessionMode;
    tableAudioOutput?: TableAudioOutput;
    inPersonMicMode?: InPersonMicMode;
  }) => {
    setSnapshot((prev) =>
      prev
        ? {
            ...prev,
            campaign: {
              ...prev.campaign,
              ...(patch.sessionMode ? { sessionMode: patch.sessionMode } : {}),
              ...(patch.tableAudioOutput ? { tableAudioOutput: patch.tableAudioOutput } : {}),
              ...(patch.inPersonMicMode ? { inPersonMicMode: patch.inPersonMicMode } : {}),
            },
          }
        : prev
    );
    await fetch(`/api/campaigns/${session.campaignId}/session-settings`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    });
  };

  const handleOpenTvView = () => {
    const url = `${window.location.origin}/?view=tv&campaign=${session.campaignId}`;
    window.open(url, '_blank', 'noopener');
  };

  const handleProjectToTv = (overlay: TvDisplayOverlay) => {
    setTvOverlay(overlay);
    socketRef.current?.emit('tv:overlay_set', {
      campaignId: session.campaignId,
      overlay,
    });
  };

  if (session.role === 'tv') {
    return (
      <TvDisplayView
        campaign={snapshot.campaign}
        location={activeLocation}
        stageImageUrl={stageImageUrl}
        tokens={snapshot.mapTokens}
        combatEntries={snapshot.combatEntries}
        aoeTemplate={aoeTemplate}
        blindDrop={blindDrop}
        mapPing={mapPing}
        tvOverlay={tvOverlay}
        tvInvite={tvInvite}
        onDismissInvite={() => setTvInvite(null)}
        volume={volume}
        muted={muted}
        audioUnlocked={tvAudioUnlocked}
        onUnlockAudio={() => {
          soundEngine.unlock();
          setTvAudioUnlocked(true);
          if (globalAudioAllowed) {
            void soundEngine.setMusic(snapshot.campaign.currentMusic);
            void soundEngine.setAmbience(snapshot.campaign.currentAmbience);
            void soundEngine.setSecondaryAmbience(snapshot.campaign.secondaryAmbience ?? 'none');
          }
        }}
        onVolumeChange={(v) => {
          setVolume(v);
          soundEngine.setVolume(v);
        }}
        onToggleMute={() => {
          const next = !muted;
          setMuted(next);
          soundEngine.setMuted(next);
        }}
        onLeave={handleLeave}
      />
    );
  }

  const isMobilePlayer = session.role === 'player' && isCompactViewport;
  const isFocusMode = session.role === 'dm' ? !showLeftSidebar && !showRightSidebar : !showRightSidebar;

  const liveLocation = activeLocation;
  const displayedLocation =
    session.role === 'dm' && dmPreviewLocationId !== null
      ? (snapshot.locations.find((l) => l.id === dmPreviewLocationId) ?? liveLocation)
      : liveLocation;
  const displayedStageMode: StageMode =
    session.role === 'dm' && dmPreviewStageMode !== null
      ? dmPreviewStageMode
      : snapshot.campaign.stageMode;
  const isDmPreviewingDifferent =
    session.role === 'dm' &&
    ((displayedLocation?.id ?? null) !== (liveLocation?.id ?? null) ||
      displayedStageMode !== snapshot.campaign.stageMode);

  const publishLocationAndModeToLive = async (
    locationId: number | null,
    stageMode: StageMode
  ) => {
    setStageImageUrl(null);
    if (locationId !== null && locationId !== liveLocation?.id) {
      await fetch(`/api/campaigns/${session.campaignId}/locations/active`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ locationId }),
      });
    }
    if (stageMode !== snapshot.campaign.stageMode) {
      socketRef.current?.emit('stage:mode', { campaignId: session.campaignId, stageMode });
    }
    setDmPreviewLocationId(null);
    setDmPreviewStageMode(null);
  };

  const handleDmSelectLocation = async (locationId: number) => {
    if (dmSyncLive) {
      setStageImageUrl(null);
      setDmPreviewLocationId(null);
      await fetch(`/api/campaigns/${session.campaignId}/locations/active`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ locationId }),
      });
    } else {
      setDmPreviewLocationId(locationId === liveLocation?.id ? null : locationId);
    }
  };

  const handleDmChangeStageMode = (mode: StageMode) => {
    if (dmSyncLive || session.role !== 'dm') {
      setDmPreviewStageMode(null);
      socketRef.current?.emit('stage:mode', { campaignId: session.campaignId, stageMode: mode });
    } else {
      setDmPreviewStageMode(mode === snapshot.campaign.stageMode ? null : mode);
    }
  };

  const handleFocusStage = (targetMode?: 'scene' | 'map') => {
    if (isFocusMode && (!targetMode || displayedStageMode === targetMode)) {
      setShowLeftSidebar(true);
      setShowRightSidebar(!(session.role === 'dm' && window.innerWidth < 1200));
    } else {
      setShowLeftSidebar(false);
      setShowRightSidebar(false);
      if (session.role === 'dm' && targetMode && displayedStageMode !== targetMode) {
        handleDmChangeStageMode(targetMode);
      }
    }
  };

  const handleUpdateSceneCast = async (locationId: number, sceneCast: SceneActor[]) => {
    setSnapshot((prev) =>
      prev
        ? {
            ...prev,
            locations: prev.locations.map((l) => (l.id === locationId ? { ...l, sceneCast } : l)),
          }
        : prev
    );
    await fetch(`/api/locations/${locationId}/scene-cast`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sceneCast }),
    });
  };

  const handleAddActorToScene = (entityType: 'pc' | 'npc' | 'monster', entityId: number) => {
    if (!displayedLocation) return;
    const currentCast = displayedLocation.sceneCast ?? [];
    const slots = [20, 36, 52, 68, 82, 28, 44, 60, 74];
    const xPercent = slots[currentCast.length % slots.length];
    let actor: SceneActor | null = null;
    if (entityType === 'pc') {
      const pc = snapshot.characters.find((c) => c.id === entityId);
      if (pc) {
        actor = {
          id: `pc-${pc.id}-${Date.now()}`,
          entityType: 'pc',
          entityId: pc.id,
          name: pc.name,
          subtitle: pc.charClass,
          imageUrl: pc.fullBodyImageUrl || pc.referenceImagePath || null,
          xPercent,
          scale: 1,
          flipped: false,
          hiddenFromPlayers: false,
        };
      }
    } else if (entityType === 'npc') {
      const npc = snapshot.npcs.find((n) => n.id === entityId);
      if (npc) {
        actor = {
          id: `npc-${npc.id}-${Date.now()}`,
          entityType: 'npc',
          entityId: npc.id,
          name: npc.name,
          subtitle: npc.role || translate(campaignLangRef.current, 'app.npcSubtitleFallback'),
          imageUrl: npc.fullBodyImageUrl || npc.referenceImagePath || null,
          xPercent,
          scale: 1,
          flipped: false,
          hiddenFromPlayers: false,
        };
      }
    } else {
      const monster = snapshot.campaignMonsters.find((m) => m.id === entityId);
      if (monster) {
        actor = {
          id: `monster-${monster.id}-${Date.now()}`,
          entityType: 'monster',
          entityId: monster.id,
          name: monster.name,
          subtitle: translate(campaignLangRef.current, 'app.monsterSubtitle', { cr: monster.cr }),
          imageUrl: monster.fullBodyImageUrl || monster.imageUrl || null,
          xPercent,
          scale: 1.05,
          flipped: true,
          hiddenFromPlayers: false,
        };
      }
    }
    if (!actor) return;
    void handleUpdateSceneCast(displayedLocation.id, [...currentCast, actor]);
    if (displayedStageMode !== 'scene') {
      handleDmChangeStageMode('scene');
    }
  };

  const handleAddEntityToMap = async (entityType: 'pc' | 'npc' | 'monster', entityId: number) => {
    if (!displayedLocation) return;
    const existingCount = snapshot.mapTokens.filter((t) => t.locationId === displayedLocation.id).length;
    const x = 4 + (existingCount % 8);
    const y = 4 + Math.floor(existingCount / 8);

    let payload: Record<string, unknown> | null = null;
    if (entityType === 'pc') {
      const pc = snapshot.characters.find((c) => c.id === entityId);
      if (pc) {
        payload = {
          locationId: displayedLocation.id,
          entityType: 'pc',
          entityId: pc.id,
          label: pc.name.split(' ')[0],
          hp: pc.hp,
          maxHp: pc.maxHp,
          ac: pc.ac,
          sizeCells: 1,
          color: '#38bdf8',
          imageUrl: pc.referenceImagePath ?? null,
          hiddenFromPlayers: false,
          addToCombat: snapshot.campaign.combatActive,
          x,
          y,
        };
      }
    } else if (entityType === 'npc') {
      const npc = snapshot.npcs.find((n) => n.id === entityId);
      if (npc) {
        payload = {
          locationId: displayedLocation.id,
          entityType: 'npc',
          entityId: npc.id,
          label: npc.name,
          hp: 18,
          maxHp: 18,
          ac: 12,
          sizeCells: 1,
          color: '#10b981',
          imageUrl: npc.referenceImagePath ?? null,
          hiddenFromPlayers: false,
          addToCombat: snapshot.campaign.combatActive,
          x,
          y,
        };
      }
    } else {
      const m = snapshot.campaignMonsters.find((mon) => mon.id === entityId);
      if (m) {
        payload = {
          locationId: displayedLocation.id,
          entityType: 'monster',
          entityId: m.id,
          label: m.name,
          hp: m.hp,
          maxHp: m.hp,
          ac: m.ac,
          sizeCells: m.sizeCells,
          color: m.color || '#dc2626',
          imageUrl: m.imageUrl ?? null,
          hiddenFromPlayers: false,
          addToCombat: snapshot.campaign.combatActive,
          x,
          y,
        };
      }
    }
    if (!payload) return;
    await fetch(`/api/campaigns/${session.campaignId}/tokens`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (displayedStageMode !== 'map') {
      handleDmChangeStageMode('map');
    }
  };

  const handleGenerateEntityVisual = async (
    entityType: 'pc' | 'npc' | 'monster' | 'item',
    entityId: number,
    variant: 'portrait' | 'standee' = 'portrait'
  ) => {
    const key = `${entityType}-${entityId}-${variant}`;
    setGeneratingEntityKey(key);
    try {
      const res = await fetch(`/api/campaigns/${session.campaignId}/visuals/entity`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ entityType, entityId, variant }),
      });
      if (res.ok) {
        await fetchSnapshot(session.campaignId, session.role, session.characterId);
      }
    } finally {
      setGeneratingEntityKey(null);
    }
  };

  const activeInspectTarget: InspectTarget | null = (() => {
    if (!inspectRef) return null;
    if (inspectRef.kind === 'pc') {
      const data = snapshot.characters.find((c) => c.id === inspectRef.id);
      return data ? { kind: 'pc', data } : null;
    }
    if (inspectRef.kind === 'npc') {
      const data = snapshot.npcs.find((n) => n.id === inspectRef.id);
      return data ? { kind: 'npc', data } : null;
    }
    if (inspectRef.kind === 'monster') {
      const data = snapshot.campaignMonsters.find((m) => m.id === inspectRef.id);
      return data ? { kind: 'monster', data } : null;
    }
    const data = snapshot.campaignItems.find((it) => it.id === inspectRef.id);
    return data ? { kind: 'item', data } : null;
  })();

  const startCombat = async () => {
    await fetch(`/api/campaigns/${session.campaignId}/combat/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ locationId: displayedLocation?.id }),
    });
  };

  const chooseDmPhoneView = (view: 'remote' | 'booth') => {
    setDmPhoneView(view);
    try {
      window.localStorage.setItem(DM_PHONE_VIEW_KEY, view);
    } catch {
      // localStorage unavailable: the choice lasts for this page only
    }
  };

  const refreshWhisperCards = async () => {
    setLoadingWhispers(true);
    try {
      const res = await fetch(`/api/campaigns/${session.campaignId}/director/whispers`, {
        method: 'POST',
      });
      if (res.ok) {
        const data = (await res.json()) as { cards: WhisperCard[] };
        setWhispers(data.cards);
      }
    } finally {
      setLoadingWhispers(false);
    }
  };

  const playWhisperCard = (card: WhisperCard) => {
    socketRef.current?.emit('director:play_whisper', {
      campaignId: session.campaignId,
      title: card.title,
      description: card.description,
      sfx: card.suggestedSfx,
    });
    setWhispers((prev) => prev.filter((w) => w.id !== card.id));
  };

  const triggerBlindDrop = async () => {
    setLoadingBlindDrop(true);
    soundEngine.unlock();
    try {
      await fetch(`/api/campaigns/${session.campaignId}/director/blind-drop`, {
        method: 'POST',
      });
    } finally {
      setLoadingBlindDrop(false);
    }
  };

  const handleAudioOverride = (patch: {
    mode?: 'auto' | 'suggest' | 'manual';
    music?: AudioMusic;
    ambience?: AudioAmbience;
    secondaryAmbience?: AudioAmbience;
    sfx?: AudioSfx;
  }) => {
    soundEngine.unlock();
    socketRef.current?.emit('audio:dm_override', {
      campaignId: session.campaignId,
      ...patch,
    });
  };

  const saveDmNotes = async (dmNotes: string) => {
    await fetch(`/api/campaigns/${session.campaignId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ dmNotes }),
    });
  };

  if (session.role === 'dm' && isPhoneViewport && dmPhoneView === 'remote') {
    return (
      <DmRemote
        snapshot={snapshot}
        campaignId={session.campaignId}
        liveLocation={liveLocation}
        presence={presence}
        tvConnected={tvConnected}
        whispers={whispers}
        loadingWhispers={loadingWhispers}
        loadingBlindDrop={loadingBlindDrop}
        onSendChat={(content) => handleSendChat(content, 'chat')}
        onAudioOverride={handleAudioOverride}
        onPublishLive={(locationId, stageMode) => publishLocationAndModeToLive(locationId, stageMode)}
        onRefreshWhispers={refreshWhisperCards}
        onPlayWhisper={playWhisperCard}
        onTriggerBlindDrop={triggerBlindDrop}
        onSpeakNpc={(npc, text) => void speakTts(text, npc.name, npc.voiceId, true)}
        onSaveDmNotes={saveDmNotes}
        onOpenBooth={() => chooseDmPhoneView('booth')}
        onLeave={handleLeave}
      />
    );
  }

  const hideMobileNav =
    mobileTyping && typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches;

  return (
    <div
      className={
        isMobilePlayer
          ? 'fixed inset-x-0 flex flex-col bg-[#07090f] text-slate-100 overflow-hidden pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)]'
          : 'h-dvh flex flex-col bg-[#07090f] text-slate-100 overflow-hidden'
      }
      style={isMobilePlayer ? { top: 'var(--app-vvtop, 0px)', height: 'var(--app-vvh, 100dvh)' } : undefined}
    >
      {isMobilePlayer ? (
        <>
          {/* Compact Mobile/Tablet Player Header */}
          <header className="shrink-0 border-b border-slate-800/90 bg-[#0b101b]/95 px-3 pb-1.5 pt-[max(0.375rem,env(safe-area-inset-top))] flex items-center justify-between gap-2">
            <div className="min-w-0 flex items-center gap-2">
              {myCharacter?.referenceImagePath ? (
                <img
                  src={myCharacter.referenceImagePath}
                  alt={myCharacter.name}
                  className="h-8 w-8 rounded-lg object-cover border border-amber-500/40 shrink-0"
                />
              ) : (
                <span className="h-8 w-8 rounded-lg bg-sky-500/15 border border-sky-500/35 flex items-center justify-center text-xs font-bold text-sky-300 shrink-0">
                  {(myCharacter?.name ?? session.displayName).slice(0, 2).toUpperCase()}
                </span>
              )}
              <div className="min-w-0">
                <div className="font-display text-sm font-bold text-amber-200 truncate">
                  {myCharacter?.name ?? session.displayName}
                </div>
                <div className="flex items-center gap-1.5 text-[11px] text-slate-400">
                  {myCharacter && (
                    <span className="text-emerald-300 font-mono font-semibold">
                      {t('common.hpValue', { hp: myCharacter.hp, maxHp: myCharacter.maxHp })} •{' '}
                      {t('common.acValue', { ac: myCharacter.ac })}
                    </span>
                  )}
                  <span
                    className={`rounded px-1 py-0.2 font-semibold ${
                      snapshot.campaign.sessionMode === 'in_person'
                        ? 'bg-violet-500/20 text-violet-200'
                        : 'bg-sky-500/20 text-sky-200'
                    }`}
                  >
                    {snapshot.campaign.sessionMode === 'in_person'
                      ? t('app.sessionInPerson')
                      : t('app.sessionRemote')}
                  </span>
                </div>
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {snapshot.campaign.sessionMode === 'in_person' && (
                <span
                  className="rounded-lg border border-violet-500/35 bg-violet-500/15 px-2 py-1 text-[10px] font-semibold text-violet-200"
                  title={t('app.mobile3dTitle')}
                >
                  3D
                </span>
              )}
              <button
                type="button"
                onClick={() => {
                  const next = !muted;
                  setMuted(next);
                  soundEngine.setMuted(next);
                }}
                className="h-11 w-11 flex items-center justify-center rounded-lg border border-slate-800 bg-slate-950 text-slate-300"
                title={muted ? t('app.unmuteSounds') : t('app.mute')}
                aria-label={muted ? t('app.unmuteSounds') : t('app.mute')}
                aria-pressed={muted}
              >
                <Radio className={`h-5 w-5 ${muted ? 'text-rose-400' : 'text-emerald-400'}`} />
              </button>
              <button
                type="button"
                onClick={handleLeave}
                className="h-11 w-11 flex items-center justify-center rounded-lg border border-slate-800 bg-slate-950 text-slate-300"
                title={t('common.leave')}
                aria-label={t('common.leave')}
              >
                <LogOut className="h-5 w-5" />
              </button>
            </div>
          </header>

          {/* Mobile Tab Content */}
          <main className="flex-1 min-h-0 flex flex-col overflow-hidden">
            {mobileTab === 'stage' && (
              <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
                <Stage
                  campaignLang={snapshot.campaign.language ?? 'it'}
                  role={session.role}
                  activeCharacterId={session.characterId}
                  location={activeLocation}
                  stageMode={snapshot.campaign.stageMode}
                  stageImageUrl={stageImageUrl}
                  characters={snapshot.characters}
                  npcs={snapshot.npcs}
                  tokens={snapshot.mapTokens}
                  campaignMonsters={snapshot.campaignMonsters}
                  combatActive={snapshot.campaign.combatActive}
                  combatRound={snapshot.campaign.combatRound}
                  combatTurnIndex={snapshot.campaign.combatTurnIndex}
                  combatEntries={snapshot.combatEntries}
                  aoeTemplate={aoeTemplate}
                  speakingIds={speakingIds}
                  blindDrop={blindDrop}
                  dmAnchor={dmAnchor}
                  mapPing={mapPing}
                  generatingMap={generatingMap}
                  generatingEntityKey={generatingEntityKey}
                  onDismissBlindDrop={() => setBlindDrop(null)}
                  onChangeStageMode={() => {}}
                  onUpdateSceneCast={handleUpdateSceneCast}
                  onInspectEntity={(t) => setInspectRef({ kind: t.kind, id: t.data.id })}
                  onGenerateEntityVisual={handleGenerateEntityVisual}
                  onMoveToken={(tokenId, x, y) => {
                    setSnapshot((prev) =>
                      prev
                        ? {
                            ...prev,
                            mapTokens: prev.mapTokens.map((t) =>
                              t.id === tokenId ? { ...t, x, y } : t
                            ),
                          }
                        : prev
                    );
                    socketRef.current?.emit('map:token_move', {
                      campaignId: session.campaignId,
                      tokenId,
                      x,
                      y,
                    });
                  }}
                  onCreateToken={() => {}}
                  onUpdateToken={() => {}}
                  onDeleteToken={() => {}}
                  onUpdateFog={() => {}}
                  onUpdateGrid={() => {}}
                  onGenerateMap={() => {}}
                  onUploadMap={() => {}}
                  onPingMap={(x, y) => {
                    if (!activeLocation) return;
                    socketRef.current?.emit('map:ping', {
                      campaignId: session.campaignId,
                      locationId: activeLocation.id,
                      x,
                      y,
                      color: '#38bdf8',
                      senderName: session.displayName,
                    });
                  }}
                  onBringParty={() => {}}
                  onUpdateAoe={() => {}}
                  onStartCombat={() => {}}
                  onNextCombatTurn={() => {}}
                  onEndCombat={() => {}}
                  onAddReinforcement={() => {}}
                  onUpdateCombatEntry={() => {}}
                  onSpeakBlindDrop={(txt) =>
                    void speakTts(txt, translate(campaignLangRef.current, 'app.narratorName'), 'narrator', true)
                  }
                />
              </div>
            )}

            {mobileTab === 'sheet' && (
              <PlayerDrawer
                mobileSection="sheet"
                character={myCharacter}
                campaignItems={snapshot.campaignItems}
                events={snapshot.canonicalEvents}
                messages={snapshot.messages}
                onAdjustHp={async (characterId, nextHp) => {
                  await fetch(`/api/characters/${characterId}`, {
                    method: 'PATCH',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ hp: nextHp }),
                  });
                }}
                onEditCharacter={(pc) => setEditorTarget({ kind: 'pc', data: pc })}
                onInspectEntity={(t) => setInspectRef({ kind: t.kind, id: t.data.id })}
                onRollExpression={(expr) => handleSendChat(expr, 'chat')}
                onToggleInspiration={async (characterId, inspiration) => {
                  await fetch(`/api/characters/${characterId}`, {
                    method: 'PATCH',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ inspiration }),
                  });
                }}
                onUpdateSpellSlots={async (characterId, spellSlots) => {
                  await fetch(`/api/characters/${characterId}`, {
                    method: 'PATCH',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ spellSlots }),
                  });
                }}
                onRest={async (characterId, kind) => {
                  await fetch(`/api/characters/${characterId}/rest`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ kind }),
                  });
                }}
              />
            )}

            {mobileTab === 'chat' && (
              <div className="flex-1 min-h-0 flex flex-col">
                <PlayerDrawer
                  mobileSection="log"
                  character={myCharacter}
                  campaignItems={snapshot.campaignItems}
                  events={snapshot.canonicalEvents}
                  messages={snapshot.messages}
                  onAdjustHp={async (characterId, nextHp) => {
                    await fetch(`/api/characters/${characterId}`, {
                      method: 'PATCH',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ hp: nextHp }),
                    });
                  }}
                  onEditCharacter={(pc) => setEditorTarget({ kind: 'pc', data: pc })}
                  onInspectEntity={(t) => setInspectRef({ kind: t.kind, id: t.data.id })}
                  onRollExpression={(expr) => handleSendChat(expr, 'chat')}
                  onToggleInspiration={async (characterId, inspiration) => {
                    await fetch(`/api/characters/${characterId}`, {
                      method: 'PATCH',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ inspiration }),
                    });
                  }}
                  onUpdateSpellSlots={async (characterId, spellSlots) => {
                    await fetch(`/api/characters/${characterId}`, {
                      method: 'PATCH',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ spellSlots }),
                    });
                  }}
                  onRest={async (characterId, kind) => {
                    await fetch(`/api/characters/${characterId}/rest`, {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ kind }),
                    });
                  }}
                />
                {/* Touch Dice & Voice/Chat Controls */}
                <div
                  className={`shrink-0 border-t border-slate-800 bg-slate-900/95 px-2.5 pt-2 space-y-2 ${
                    hideMobileNav ? 'pb-[max(0.5rem,env(safe-area-inset-bottom))]' : 'pb-2'
                  }`}
                >
                  <div className="flex items-center gap-1.5 overflow-x-auto overscroll-x-contain pb-0.5">
                    {['1d20', '1d20 adv', '1d12', '1d10', '1d8', '1d6', '1d4'].map((die) => (
                      <button
                        key={die}
                        type="button"
                        // Keep focus (and the keyboard) on the chat field while rolling.
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => handleSendChat(`/r ${die}`, 'chat')}
                        className="shrink-0 inline-flex min-h-11 min-w-11 items-center justify-center gap-1 rounded-lg border border-amber-500/35 bg-amber-500/10 px-3 text-sm font-semibold text-amber-200 active:bg-amber-500/30"
                      >
                        <Dices className="h-4 w-4" /> {die.replace('1', '')}
                      </button>
                    ))}
                  </div>
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (!mobileChatInput.trim()) return;
                      handleSendChat(mobileChatInput.trim(), 'chat');
                      setMobileChatInput('');
                    }}
                    className="flex items-center gap-1.5"
                  >
                    {micLockedMode !== 'single_table' && (
                      <button
                        type="button"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => void handleToggleMic()}
                        aria-label={t('app.microphone')}
                        aria-pressed={micActive}
                        className={`shrink-0 h-11 w-11 flex items-center justify-center rounded-xl border ${
                          micActive
                            ? isSpeaking
                              ? 'border-amber-400 bg-amber-500/25 text-amber-200'
                              : 'border-emerald-500/50 bg-emerald-500/15 text-emerald-300'
                            : 'border-slate-700 bg-slate-950 text-slate-300'
                        }`}
                        title={t('app.microphone')}
                      >
                        {micActive ? <Mic className="h-5 w-5" /> : <MicOff className="h-5 w-5" />}
                      </button>
                    )}
                    {micActive && (micMode === 'ptt' || micLockedMode === 'ptt_only') && (
                      <button
                        type="button"
                        onMouseDown={() => voiceRef.current?.pttPress()}
                        onMouseUp={() => voiceRef.current?.pttRelease()}
                        onTouchStart={(e) => {
                          e.preventDefault();
                          voiceRef.current?.pttPress();
                        }}
                        onTouchEnd={(e) => {
                          e.preventDefault();
                          voiceRef.current?.pttRelease();
                        }}
                        onContextMenu={(e) => e.preventDefault()}
                        className="shrink-0 min-h-11 rounded-xl border border-amber-400 bg-amber-500/25 px-4 text-sm font-bold text-amber-100 select-none touch-none"
                      >
                        {t('app.talk')}
                      </button>
                    )}
                    <input
                      value={mobileChatInput}
                      onChange={(e) => setMobileChatInput(e.target.value)}
                      onFocus={() => setMobileTyping(true)}
                      onBlur={() => setMobileTyping(false)}
                      placeholder={t('app.mobileChatPlaceholder')}
                      aria-label={t('app.mobileChatLabel')}
                      enterKeyHint="send"
                      autoComplete="off"
                      className="flex-1 min-w-0 h-11 rounded-xl border border-slate-800 bg-slate-950 px-3 text-base text-slate-100"
                    />
                    <button
                      type="submit"
                      onMouseDown={(e) => e.preventDefault()}
                      aria-label={t('app.sendMessage')}
                      title={t('app.sendMessage')}
                      className="shrink-0 h-11 w-12 flex items-center justify-center rounded-xl bg-sky-600 text-white"
                    >
                      <Send className="h-5 w-5" />
                    </button>
                  </form>
                  {sttStatus && <div className="text-[11px] text-slate-400 truncate">{sttStatus}</div>}
                </div>
              </div>
            )}

            {mobileTab === 'diary' && (
              <PlayerDrawer
                mobileSection="diary"
                character={myCharacter}
                campaignItems={snapshot.campaignItems}
                events={snapshot.canonicalEvents}
                messages={snapshot.messages}
                onAdjustHp={async (characterId, nextHp) => {
                  await fetch(`/api/characters/${characterId}`, {
                    method: 'PATCH',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ hp: nextHp }),
                  });
                }}
                onEditCharacter={(pc) => setEditorTarget({ kind: 'pc', data: pc })}
                onInspectEntity={(t) => setInspectRef({ kind: t.kind, id: t.data.id })}
                onRollExpression={(expr) => handleSendChat(expr, 'chat')}
                onToggleInspiration={async (characterId, inspiration) => {
                  await fetch(`/api/characters/${characterId}`, {
                    method: 'PATCH',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ inspiration }),
                  });
                }}
                onUpdateSpellSlots={async (characterId, spellSlots) => {
                  await fetch(`/api/characters/${characterId}`, {
                    method: 'PATCH',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ spellSlots }),
                  });
                }}
                onRest={async (characterId, kind) => {
                  await fetch(`/api/characters/${characterId}/rest`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ kind }),
                  });
                }}
              />
            )}
          </main>

          {/* Mobile Bottom Navigation */}
          <nav
            className={`shrink-0 grid grid-cols-4 border-t border-slate-800 bg-[#0b101b] text-xs font-semibold pb-[env(safe-area-inset-bottom)] ${
              hideMobileNav ? 'hidden' : ''
            }`}
            aria-label={t('app.mobileNavLabel')}
          >
            {(
              [
                { id: 'sheet', label: t('app.navSheet'), icon: User },
                { id: 'stage', label: t('app.navTable'), icon: Eye },
                { id: 'chat', label: t('app.navChatDice'), icon: MessageSquare },
                { id: 'diary', label: t('app.navDiary'), icon: BookOpen },
              ] as const
            ).map((item) => {
              const Icon = item.icon;
              const active = mobileTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setMobileTab(item.id)}
                  aria-current={active ? 'page' : undefined}
                  className={`flex min-h-14 flex-col items-center justify-center gap-1 px-1 py-2 text-center leading-tight [@media(max-height:500px)]:min-h-11 [@media(max-height:500px)]:flex-row [@media(max-height:500px)]:gap-1.5 [@media(max-height:500px)]:py-1 ${
                    active ? 'text-amber-300 bg-amber-500/10 border-t-2 border-amber-400' : 'text-slate-400 border-t-2 border-transparent'
                  }`}
                >
                  <Icon className="h-5 w-5 shrink-0" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>
        </>
      ) : (
        <>
      {/* Top Studio Header */}
      <header className="touch-toolbar min-h-12 shrink-0 border-b border-slate-800/90 bg-[#0b101b]/95 px-3 sm:px-4 py-1 flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
        <div className="flex items-center gap-2 min-w-0 flex-1 basis-40">
          {session.role === 'dm' && (
            <button
              onClick={() =>
                setShowLeftSidebar((v) => {
                  const next = !v;
                  if (next && typeof window !== 'undefined' && window.innerWidth < 1200) {
                    setShowRightSidebar(false);
                  }
                  return next;
                })
              }
              className={`rounded-lg border p-1.5 shrink-0 cursor-pointer ${
                showLeftSidebar
                  ? 'border-amber-500/40 bg-amber-500/10 text-amber-300'
                  : 'border-slate-800 bg-slate-950 text-slate-400 hover:text-white'
              }`}
              title={t('app.toggleLeftSidebar')}
            >
              <PanelLeft className="h-4 w-4" />
            </button>
          )}
          <span className="font-display font-bold text-sm tracking-wide text-amber-300 truncate min-w-0">
            {snapshot.campaign.title}
          </span>
          <span className="hidden xl:inline shrink-0 rounded-md border border-amber-500/25 bg-amber-500/10 px-2 py-0.5 text-[10px] font-semibold text-amber-200">
            {t('app.sessionNumber', { number: snapshot.campaign.currentSessionNumber })}
          </span>
          <span className="hidden 2xl:inline-flex shrink-0 items-center gap-1.5 rounded-full border border-slate-800 bg-slate-950 px-2.5 py-0.5 text-[11px] text-slate-300">
            {session.role === 'dm' ? (
              <>
                <Crown className="h-3 w-3 text-amber-400" /> {t('common.dungeonMaster')}
              </>
            ) : (
              <>
                <Radio className="h-3 w-3 text-sky-400" /> {session.displayName}
              </>
            )}
          </span>
        </div>

        <div className="flex flex-wrap items-center justify-end gap-1 sm:gap-1.5 min-w-0 max-w-full">
          {session.role === 'dm' && isPhoneViewport && (
            <button
              type="button"
              onClick={() => chooseDmPhoneView('remote')}
              className="inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-amber-500/45 bg-amber-500/15 px-2.5 text-xs font-semibold text-amber-200 cursor-pointer"
              title={t('remote.backToRemoteTitle')}
            >
              <Smartphone className="h-4 w-4" />
              {t('remote.backToRemote')}
            </button>
          )}
          {session.role === 'dm' && (
            <div className="flex items-center rounded-lg border border-slate-800 bg-slate-950 p-0.5">
              <button
                onClick={() => void handleUndo()}
                disabled={!snapshot.history?.canUndo || historyBusy}
                className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs text-slate-300 hover:bg-slate-800 hover:text-white disabled:opacity-35 disabled:pointer-events-none cursor-pointer"
                title={
                  snapshot.history?.undoLabel
                    ? t('app.undoWithLabel', { label: snapshot.history.undoLabel })
                    : t('app.undoTitle')
                }
              >
                <Undo2 className="h-3.5 w-3.5" />
                <span className="hidden xl:inline">{t('app.undo')}</span>
              </button>
              <button
                onClick={() => void handleRedo()}
                disabled={!snapshot.history?.canRedo || historyBusy}
                className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs text-slate-300 hover:bg-slate-800 hover:text-white disabled:opacity-35 disabled:pointer-events-none cursor-pointer"
                title={
                  snapshot.history?.redoLabel
                    ? t('app.redoWithLabel', { label: snapshot.history.redoLabel })
                    : t('app.redoTitle')
                }
              >
                <Redo2 className="h-3.5 w-3.5" />
                <span className="hidden xl:inline">{t('app.redo')}</span>
              </button>
            </div>
          )}

          {session.role === 'dm' ? (
            <>
              <button
                onClick={() => handleFocusStage('scene')}
                className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-semibold cursor-pointer ${
                  isFocusMode && displayedStageMode === 'scene'
                    ? 'border-amber-400 bg-amber-500/20 text-amber-200'
                    : 'border-slate-800 bg-slate-950 text-slate-300 hover:border-amber-500/50'
                }`}
                title={t('app.focusSceneTitle')}
                aria-label={t('app.focusSceneTitle')}
              >
                {isFocusMode && displayedStageMode === 'scene' ? (
                  <Minimize2 className="h-3.5 w-3.5" />
                ) : (
                  <Eye className="h-3.5 w-3.5" />
                )}
                <span className="hidden xl:inline">
                  {isFocusMode && displayedStageMode === 'scene' ? t('app.restore') : t('app.focusScene')}
                </span>
              </button>
              <button
                onClick={() => handleFocusStage('map')}
                className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-semibold cursor-pointer ${
                  isFocusMode && displayedStageMode === 'map'
                    ? 'border-sky-400 bg-sky-500/20 text-sky-200'
                    : 'border-slate-800 bg-slate-950 text-slate-300 hover:border-sky-500/50'
                }`}
                title={t('app.focusMapTitle')}
                aria-label={t('app.focusMapTitle')}
              >
                {isFocusMode && displayedStageMode === 'map' ? (
                  <Minimize2 className="h-3.5 w-3.5" />
                ) : (
                  <Grid className="h-3.5 w-3.5" />
                )}
                <span className="hidden xl:inline">
                  {isFocusMode && displayedStageMode === 'map' ? t('app.restore') : t('app.focusMap')}
                </span>
              </button>
            </>
          ) : (
            <button
              onClick={() => handleFocusStage()}
              className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-semibold cursor-pointer ${
                isFocusMode
                  ? 'border-sky-400 bg-sky-500/20 text-sky-200'
                  : 'border-slate-800 bg-slate-950 text-slate-300 hover:border-sky-500/50'
              }`}
              title={t('app.focusViewTitle')}
            >
              {isFocusMode ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
              <span className="hidden sm:inline">{isFocusMode ? t('app.restore') : t('app.focus')}</span>
            </button>
          )}

          {session.role === 'dm' && (
            <>
              <button
                type="button"
                onClick={() => {
                  const next = !dmSyncLive;
                  setDmSyncLive(next);
                  if (next && isDmPreviewingDifferent) {
                    void publishLocationAndModeToLive(
                      displayedLocation?.id ?? null,
                      displayedStageMode
                    );
                  }
                }}
                className={`hidden sm:inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-semibold cursor-pointer ${
                  dmSyncLive
                    ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-200'
                    : 'border-amber-500/45 bg-amber-500/15 text-amber-200'
                }`}
                title={
                  dmSyncLive
                    ? t('app.syncLiveTitle')
                    : t('app.syncPrivateTitle')
                }
              >
                <Eye className="h-3 w-3" />
                <span>{dmSyncLive ? t('app.syncLive') : t('app.syncPrivate')}</span>
              </button>

              <button
                type="button"
                onClick={() =>
                  void handleUpdateSessionSettings({
                    sessionMode: snapshot.campaign.sessionMode === 'in_person' ? 'remote' : 'in_person',
                  })
                }
                className={`hidden sm:inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-semibold cursor-pointer ${
                  snapshot.campaign.sessionMode === 'in_person'
                    ? 'border-violet-400/60 bg-violet-500/20 text-violet-200'
                    : 'border-slate-800 bg-slate-950 text-slate-300 hover:border-slate-700'
                }`}
                title={t('app.toggleSessionModeTitle')}
              >
                <Radio className="h-3 w-3" />
                <span>
                  {snapshot.campaign.sessionMode === 'in_person'
                    ? t('app.sessionInPerson')
                    : t('app.sessionRemote')}
                </span>
              </button>

              <button
                type="button"
                onClick={handleOpenTvView}
                className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-semibold cursor-pointer ${
                  tvConnected
                    ? 'border-emerald-500/45 bg-emerald-500/15 text-emerald-200'
                    : 'border-fuchsia-500/40 bg-fuchsia-500/10 text-fuchsia-200 hover:bg-fuchsia-500/20'
                }`}
                title={t('app.openTvTitle')}
              >
                <Tv className="h-3.5 w-3.5" />
                <span className="hidden xl:inline">{tvConnected ? t('app.tvOn') : t('app.tv')}</span>
              </button>

              {tvOverlay && (
                <button
                  type="button"
                  onClick={() =>
                    socketRef.current?.emit('tv:overlay_clear', { campaignId: session.campaignId })
                  }
                  className="inline-flex items-center gap-1 rounded-lg border border-amber-400/50 bg-amber-500/20 px-2 py-1 text-[11px] font-semibold text-amber-200 cursor-pointer"
                  title={t('app.closeTvProjectionTitle')}
                >
                  <X className="h-3 w-3" /> {t('app.onTv')}
                </button>
              )}

              <button
                onClick={() => setShowPrepStudio(true)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-fuchsia-500/40 bg-fuchsia-500/10 hover:bg-fuchsia-500/20 px-2.5 py-1 text-xs font-semibold text-fuchsia-200 cursor-pointer"
                title={t('app.prepStudioTitle')}
                aria-label={t('app.prepStudio')}
              >
                <Wand2 className="h-3.5 w-3.5 text-fuchsia-300" />
                <span className="hidden xl:inline">{t('app.prepStudio')}</span>
              </button>
            </>
          )}

          <button
            onClick={() => setShowWorldGraph(true)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-800 bg-slate-950 hover:border-amber-500/50 hover:text-amber-200 px-2.5 py-1 text-xs text-slate-300 cursor-pointer"
            title={t('app.worldGraphTitle')}
            aria-label={t('app.worldGraph')}
          >
            <GitBranch className="h-3.5 w-3.5 text-amber-400" />
            <span className="hidden xl:inline">{t('app.worldGraph')}</span>
          </button>

          <button
            onClick={() =>
              setRecapModal({
                mode: session.role === 'dm' ? 'studio' : 'cinema',
                recap: snapshot.sessionRecaps[0] ?? null,
              })
            }
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-800 bg-slate-950 hover:border-amber-500/50 hover:text-amber-200 px-2.5 py-1 text-xs text-slate-300 cursor-pointer"
            title={t('app.recapTitle')}
            aria-label={t('app.recap')}
          >
            <BookMarked className="h-3.5 w-3.5 text-sky-400" />
            <span className="hidden xl:inline">{t('app.recap')}</span>
          </button>

          {session.role === 'dm' && !snapshot.campaign.combatActive && (
            <button
              onClick={() => void startCombat()}
              title={t('app.combat')}
              aria-label={t('app.combat')}
              className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/35 bg-rose-950/30 hover:bg-rose-900/40 px-2.5 py-1 text-xs font-semibold text-rose-200 cursor-pointer"
            >
              <Swords className="h-3.5 w-3.5" />
              <span className="hidden xl:inline">{t('app.combat')}</span>
            </button>
          )}

          {/* Compact Node Status Indicator */}
          <div className="relative">
            <button
              onClick={() => {
                setShowHealthMenu((v) => !v);
                void refreshHealth();
              }}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-800 bg-slate-950 px-2 py-1 text-xs text-slate-300 hover:border-slate-700 cursor-pointer"
              title={t('app.nodeStatusTitle')}
            >
              <Activity
                className={`h-3.5 w-3.5 ${
                  gpuNodeStatus === 'external_busy'
                    ? 'text-orange-400 animate-pulse'
                    : gpuNodeStatus === 'queued'
                      ? 'text-sky-400 animate-pulse'
                      : gpuNodeStatus === 'llm_busy' || gpuNodeStatus === 'flux_busy'
                        ? 'text-amber-400'
                        : gpuNodeStatus === 'offline'
                          ? 'text-slate-500'
                          : 'text-emerald-400'
                }`}
              />
            </button>
            {showHealthMenu && health && (
              <div className="absolute right-0 mt-2 w-72 z-50 rounded-xl border border-slate-700 bg-slate-900 p-3 shadow-2xl space-y-1.5 text-[11px]">
                {[
                  health.localOllama,
                  health.gpuNodeOllama,
                  health.whisperStt,
                  health.gpuNodeFlux,
                  health.localTts,
                ].map((n) => (
                  <div key={n.label} className="flex items-center justify-between gap-2" title={n.detail}>
                    <span className="text-slate-200 truncate">{n.label}</span>
                    <span className={n.online ? 'text-emerald-400' : 'text-amber-400'}>
                      {n.online ? t('app.nodeOn') : t('app.nodeFallback')}
                    </span>
                  </div>
                ))}
                {health.queue && (
                  <div className="mt-2 pt-2 border-t border-slate-800 space-y-1 text-[10px] text-slate-300">
                    <div className="font-bold uppercase tracking-wider text-slate-400">
                      {t('app.queuesHeading')}
                    </div>
                    <div className="flex items-center justify-between">
                      <span>{t('app.queueGpuNodeLocal')}</span>
                      <span className="font-mono text-amber-300">
                        {health.queue.gpuNodePending} / {health.queue.localPending}
                      </span>
                    </div>
                    {health.queue.fluxExternalBusy && (
                      <div className="rounded bg-orange-500/20 border border-orange-500/40 px-2 py-1 text-orange-200 font-semibold">
                        {t('app.fluxBusyExternal')}
                      </div>
                    )}
                    {health.queue.gpuNodeExternalModels.length > 0 && (
                      <div className="text-slate-400 truncate" title={health.queue.gpuNodeExternalModels.join(', ')}>
                        {t('app.vramGpuNode', { models: health.queue.gpuNodeExternalModels.join(', ') })}
                      </div>
                    )}
                    {health.queue.localExternalModels.length > 0 && (
                      <div
                        className="text-slate-400 truncate"
                        title={health.queue.localExternalModels.join(', ')}
                      >
                        {t('app.vramLocal', { models: health.queue.localExternalModels.join(', ') })}
                      </div>
                    )}
                  </div>
                )}
                <div className="mt-2 pt-2 border-t border-slate-800 flex items-center justify-between gap-2">
                  <span className="text-slate-300">{t('common.uiLanguage')}</span>
                  <LanguageToggle />
                </div>
                {session.role === 'dm' && (
                  <button
                    type="button"
                    onClick={() => {
                      setShowHealthMenu(false);
                      setShowAiSettings(true);
                    }}
                    className="mt-2 w-full rounded-lg border border-amber-500/35 bg-amber-500/10 hover:bg-amber-500/20 py-1.5 text-[11px] font-semibold text-amber-200 cursor-pointer"
                  >
                    {t('app.configureAi', { label: health.architectureLabel ?? t('app.configureAiLocal') })}
                  </button>
                )}
              </div>
            )}
          </div>

          <div className="hidden xl:flex items-center gap-1 text-xs text-slate-400 px-1">
            <Users className="h-3.5 w-3.5 text-emerald-400" />
            <span>{presence.length}</span>
          </div>

          <button
            onClick={() =>
              setShowRightSidebar((v) => {
                const next = !v;
                if (next && session.role === 'dm' && typeof window !== 'undefined' && window.innerWidth < 1200) {
                  setShowLeftSidebar(false);
                }
                return next;
              })
            }
            className={`rounded-lg border p-1.5 shrink-0 cursor-pointer ${
              showRightSidebar
                ? 'border-amber-500/40 bg-amber-500/10 text-amber-300'
                : 'border-slate-800 bg-slate-950 text-slate-400 hover:text-white'
            }`}
            title={t('app.toggleRightSidebar')}
          >
            <PanelRight className="h-4 w-4" />
          </button>

          {session.role === 'dm' && snapshot.campaign.joinCode && (
            <div className="relative">
              <button
                type="button"
                onClick={() => setShowTableAccess((v) => !v)}
                className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-xs cursor-pointer ${
                  showTableAccess
                    ? 'border-amber-500/40 bg-amber-500/10 text-amber-300'
                    : 'border-slate-800 bg-slate-950 text-slate-300 hover:border-slate-700'
                }`}
                title={t('app.tableAccessTitle')}
              >
                <KeyRound className="h-3.5 w-3.5" />
                <span className="hidden 2xl:inline font-mono tracking-wider">{snapshot.campaign.joinCode}</span>
              </button>
              {showTableAccess && (
                <div className="absolute right-0 top-full mt-2 z-50">
                  <TableAccessPanel
                    campaignId={session.campaignId}
                    joinCode={snapshot.campaign.joinCode}
                    onRegenerate={async () => {
                      const res = await fetch(`/api/campaigns/${session.campaignId}/join-code/regenerate`, {
                        method: 'POST',
                      });
                      if (res.ok) await fetchSnapshot(session.campaignId, session.role, session.characterId);
                    }}
                    onRegenerated={async () => {
                      await fetchSnapshot(session.campaignId, session.role, session.characterId);
                    }}
                    onSignEveryoneOut={async () => {
                      await fetch(`/api/campaigns/${session.campaignId}/sessions/revoke`, { method: 'POST' });
                    }}
                    onClearHistory={async () => {
                      const res = await fetch(`/api/campaigns/${session.campaignId}/sessions/clear-history`, {
                        method: 'POST',
                      });
                      if (res.ok) await fetchSnapshot(session.campaignId, session.role, session.characterId);
                      else await alertUploadError(res);
                    }}
                  />
                </div>
              )}
            </div>
          )}

          <button
            onClick={handleLeave}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-800 bg-slate-950 hover:border-slate-700 px-2 py-1 text-xs text-slate-300 cursor-pointer"
            title={t('common.backToLobby')}
          >
            <LogOut className="h-3.5 w-3.5" />
          </button>

          {auth?.session?.role === 'dm' && session.role === 'dm' && (
            <button
              type="button"
              onClick={() => void handleSignOut()}
              className="inline-flex items-center gap-1 rounded-lg border border-rose-500/35 bg-rose-950/30 hover:bg-rose-900/40 px-2 py-1 text-[11px] font-semibold text-rose-200 cursor-pointer"
              title={t('app.signOutTitle')}
              aria-label={t('app.signOut')}
            >
              <Power className="h-3.5 w-3.5" />
              <span className="hidden 2xl:inline">{t('app.signOut')}</span>
            </button>
          )}
        </div>
      </header>

      {/* Main 3-Column Table */}
      <main className="flex-1 flex min-h-0 overflow-hidden">
        {session.role === 'dm' && showLeftSidebar && (
          <WorldSidebar
            snapshot={snapshot}
            audioLibrary={audioLibrary}
            audioSuggestion={audioSuggestion}
            generatingScene={generatingScene}
            generatingPortraitKey={generatingPortraitKey}
            tvConnected={tvConnected}
            viewingLocationId={displayedLocation?.id ?? null}
            onPublishLocationLive={(locationId) =>
              void publishLocationAndModeToLive(locationId, displayedStageMode)
            }
            channelVolumes={channelVolumes}
            onChannelVolumesChange={(patch) => {
              soundEngine.unlock();
              soundEngine.setChannelVolumes(patch);
              const updated = soundEngine.getChannelVolumes();
              setChannelVolumes(updated);
              if (patch.master !== undefined) setVolume(updated.master);
            }}
            onOpenTvView={handleOpenTvView}
            onUpdateSessionSettings={handleUpdateSessionSettings}
            onSwitchLocation={(locationId) => void handleDmSelectLocation(locationId)}
            onGenerateSceneImage={async () => {
              setGeneratingScene(true);
              try {
                await fetch(`/api/campaigns/${session.campaignId}/visuals/generate`, {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ locationId: displayedLocation?.id }),
                });
              } finally {
                setGeneratingScene(false);
              }
            }}
            onCreateLocation={async (name, description) => {
              await fetch(`/api/campaigns/${session.campaignId}/locations`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ name, description }),
              });
            }}
            onDeleteLocation={async (locationId) => {
              await fetch(`/api/locations/${locationId}`, { method: 'DELETE' });
              void fetchSnapshot(session.campaignId, session.role, session.characterId);
            }}
            onUpdateStyle={async (stylePrompt, loraName, dmPin) => {
              await fetch(`/api/campaigns/${session.campaignId}`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  stylePrompt,
                  loraName,
                  ...(dmPin !== undefined ? { dmPin } : {}),
                }),
              });
            }}
            onSaveDmNotes={(dmNotes) => void saveDmNotes(dmNotes)}
            onGeneratePortrait={async (entityType, entityId) => {
              const key = `${entityType}-${entityId}`;
              setGeneratingPortraitKey(key);
              try {
                await fetch(`/api/campaigns/${session.campaignId}/visuals/portrait`, {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ entityType, entityId }),
                });
              } finally {
                setGeneratingPortraitKey(null);
              }
            }}
            onEditCharacter={(pc) => setEditorTarget({ kind: 'pc', data: pc })}
            onInspectEntity={(t) => setInspectRef({ kind: t.kind, id: t.data.id })}
            onEditNpc={(npc) => setEditorTarget({ kind: 'npc', data: npc })}
            onSpeakNpc={(npc, text) => void speakTts(text, npc.name, npc.voiceId, true)}
            onCreateNpc={async (data) => {
              await fetch(`/api/campaigns/${session.campaignId}/npcs`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ ...data, locationId: displayedLocation?.id ?? null }),
              });
            }}
            onDeleteNpc={async (npcId) => {
              await fetch(`/api/npcs/${npcId}`, { method: 'DELETE' });
              void fetchSnapshot(session.campaignId, session.role, session.characterId);
            }}
            onCreateCharacter={async (data) => {
              await fetch(`/api/campaigns/${session.campaignId}/characters`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(data),
              });
            }}
            onOpenCharacterCreator={() => setShowCharacterCreator(true)}
            onDeleteCharacter={async (characterId) => {
              await fetch(`/api/characters/${characterId}`, { method: 'DELETE' });
              void fetchSnapshot(session.campaignId, session.role, session.characterId);
            }}
            onUpdateNpcAttitude={async (npcId, pcId, delta) => {
              const npc = snapshot.npcs.find((n) => n.id === npcId);
              if (!npc) return;
              const nextMap = {
                ...npc.attitudeByPc,
                [String(pcId)]: Math.max(-100, Math.min(100, (npc.attitudeByPc[String(pcId)] ?? 0) + delta)),
              };
              await fetch(`/api/npcs/${npcId}`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ attitudeByPc: nextMap }),
              });
            }}
            onAddPlotThread={async (title, description) => {
              await fetch(`/api/campaigns/${session.campaignId}/threads`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ title, description }),
              });
            }}
            onDeletePlotThread={async (threadId) => {
              await fetch(`/api/threads/${threadId}`, { method: 'DELETE' });
              void fetchSnapshot(session.campaignId, session.role, session.characterId);
            }}
            onAudioOverride={handleAudioOverride}
            onAcceptAudioSuggestion={() => {
              if (!audioSuggestion) return;
              socketRef.current?.emit('audio:dm_override', {
                campaignId: session.campaignId,
                music: audioSuggestion.music,
                ambience: audioSuggestion.ambience,
              });
              setAudioSuggestion(null);
            }}
            onUploadAudio={async (category, slot, file) => {
              const form = new FormData();
              form.append('category', category);
              form.append('slot', slot);
              form.append('file', file);
              const res = await fetch('/api/audio/upload', { method: 'POST', body: form });
              if (!res.ok) await alertUploadError(res);
            }}
            onDeleteAudio={async (category, slot) => {
              await fetch(`/api/audio/${category}/${encodeURIComponent(slot)}`, { method: 'DELETE' });
            }}
            onSendSpatialCue={async (cue) => {
              soundEngine.unlock();
              await fetch(`/api/campaigns/${session.campaignId}/audio/spatial`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(cue),
              });
            }}
          />
        )}

        <div className="flex-1 min-w-0 min-h-0 flex flex-col">
          {isDmPreviewingDifferent && (
            <div className="shrink-0 z-20 border-b border-amber-500/45 bg-amber-950/60 px-3 py-1.5 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2 text-amber-100 min-w-0">
                <Eye className="h-3.5 w-3.5 text-amber-300 shrink-0" />
                <span className="font-bold text-amber-300 uppercase tracking-wider text-[10px]">
                  {t('app.dmPrivatePreview')}
                </span>
                <span className="text-slate-200 truncate">
                  {t('app.playersStillSee')} <strong>{liveLocation?.name ?? '—'}</strong> (
                  {snapshot.campaign.stageMode === 'map' ? t('app.stageModeMap') : t('app.stageModeScene')})
                </span>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() =>
                    void publishLocationAndModeToLive(
                      displayedLocation?.id ?? null,
                      displayedStageMode
                    )
                  }
                  className="inline-flex items-center gap-1 rounded-lg bg-emerald-500 hover:bg-emerald-400 px-2.5 py-1 text-[11px] font-bold text-slate-950 cursor-pointer"
                >
                  <Radio className="h-3 w-3" /> {t('app.sendLive')}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setDmPreviewLocationId(null);
                    setDmPreviewStageMode(null);
                  }}
                  className="rounded-lg border border-slate-700 bg-slate-900 hover:bg-slate-800 px-2 py-1 text-[11px] text-slate-300 cursor-pointer"
                >
                  {t('app.backToLive')}
                </button>
              </div>
            </div>
          )}

        <Stage
          campaignLang={snapshot.campaign.language ?? 'it'}
          role={session.role}
          activeCharacterId={session.characterId}
          location={displayedLocation}
          stageMode={displayedStageMode}
          stageImageUrl={displayedLocation?.id === liveLocation?.id ? stageImageUrl : null}
          characters={snapshot.characters}
          npcs={snapshot.npcs}
          tokens={snapshot.mapTokens}
          campaignMonsters={snapshot.campaignMonsters}
          combatActive={snapshot.campaign.combatActive}
          combatRound={snapshot.campaign.combatRound}
          combatTurnIndex={snapshot.campaign.combatTurnIndex}
          combatEntries={snapshot.combatEntries}
          aoeTemplate={aoeTemplate}
          speakingIds={speakingIds}
          blindDrop={blindDrop}
          dmAnchor={dmAnchor}
          mapPing={mapPing}
          generatingMap={generatingMap}
          generatingEntityKey={generatingEntityKey}
          onDismissBlindDrop={() => setBlindDrop(null)}
          onChangeStageMode={handleDmChangeStageMode}
          onUpdateSceneCast={handleUpdateSceneCast}
          onInspectEntity={(t) => setInspectRef({ kind: t.kind, id: t.data.id })}
          onGenerateEntityVisual={handleGenerateEntityVisual}
          onMoveToken={(tokenId, x, y) => {
            setSnapshot((prev) =>
              prev
                ? {
                    ...prev,
                    mapTokens: prev.mapTokens.map((t) => (t.id === tokenId ? { ...t, x, y } : t)),
                  }
                : prev
            );
            socketRef.current?.emit('map:token_move', {
              campaignId: session.campaignId,
              tokenId,
              x,
              y,
            });
          }}
          onCreateToken={async (data) => {
            if (!displayedLocation) return;
            await fetch(`/api/campaigns/${session.campaignId}/tokens`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                ...data,
                locationId: displayedLocation.id,
                entityType: data.entityType ?? 'monster',
              }),
            });
          }}
          onUpdateToken={async (tokenId, patch) => {
            await fetch(`/api/tokens/${tokenId}`, {
              method: 'PATCH',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(patch),
            });
          }}
          onDeleteToken={async (tokenId) => {
            await fetch(`/api/tokens/${tokenId}`, { method: 'DELETE' });
          }}
          onUpdateFog={(fogEnabled, fogRevealed) => {
            if (!displayedLocation) return;
            socketRef.current?.emit('map:fog_update', {
              campaignId: session.campaignId,
              locationId: displayedLocation.id,
              fogEnabled,
              fogRevealed,
            });
          }}
          onUpdateGrid={async (gridCols, gridRows) => {
            if (!displayedLocation) return;
            await fetch(`/api/locations/${displayedLocation.id}/map`, {
              method: 'PATCH',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ gridCols, gridRows }),
            });
          }}
          onGenerateMap={async () => {
            if (!displayedLocation) return;
            setGeneratingMap(true);
            try {
              await fetch(`/api/campaigns/${session.campaignId}/visuals/map`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ locationId: displayedLocation.id }),
              });
            } finally {
              setGeneratingMap(false);
            }
          }}
          onUploadMap={async (file) => {
            if (!displayedLocation) return;
            const form = new FormData();
            form.append('image', file);
            const res = await fetch(`/api/locations/${displayedLocation.id}/map-upload`, {
              method: 'POST',
              body: form,
            });
            if (!res.ok) await alertUploadError(res);
          }}
          onPingMap={(x, y) => {
            if (!displayedLocation) return;
            socketRef.current?.emit('map:ping', {
              campaignId: session.campaignId,
              locationId: displayedLocation.id,
              x,
              y,
              color: session.role === 'dm' ? '#f59e0b' : '#38bdf8',
              senderName: session.displayName,
            });
          }}
          onBringParty={async () => {
            if (!displayedLocation) return;
            await fetch(`/api/campaigns/${session.campaignId}/tokens/bring-party`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ locationId: displayedLocation.id }),
            });
          }}
          onUpdateAoe={(aoe) => {
            setAoeTemplate(aoe);
            socketRef.current?.emit('map:aoe_update', {
              campaignId: session.campaignId,
              aoe,
            });
          }}
          onStartCombat={() => void startCombat()}
          onNextCombatTurn={async () => {
            await fetch(`/api/campaigns/${session.campaignId}/combat/next-turn`, { method: 'POST' });
          }}
          onEndCombat={async () => {
            await fetch(`/api/campaigns/${session.campaignId}/combat/end`, { method: 'POST' });
          }}
          onAddReinforcement={async (data) => {
            await fetch(`/api/campaigns/${session.campaignId}/combat/add`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(data),
            });
          }}
          onUpdateCombatEntry={async (entryId, patch) => {
            await fetch(`/api/combat/${entryId}`, {
              method: 'PATCH',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(patch),
            });
          }}
          onSpeakBlindDrop={(text) => void speakTts(text, 'AI Director', 'narrator', true)}
        />
        </div>

        {showRightSidebar &&
          (session.role === 'dm' ? (
            <DmPanel
              tension={snapshot.campaign.tension}
              gpuNodeStatus={gpuNodeStatus}
              gpuFallback={gpuFallback}
              sacredRails={snapshot.sacredRails}
              whispers={whispers}
              loadingWhispers={loadingWhispers}
              loadingBlindDrop={loadingBlindDrop}
              proposals={snapshot.pendingProposals}
              coherenceAlerts={coherenceAlerts}
              onTensionChange={(tension) =>
                socketRef.current?.emit('tension:set', { campaignId: session.campaignId, tension })
              }
              onAddRail={async (ruleText) => {
                await fetch(`/api/campaigns/${session.campaignId}/rails`, {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ ruleText }),
                });
              }}
              onToggleRail={async (id, enabled) => {
                await fetch(`/api/rails/${id}`, {
                  method: 'PATCH',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ enabled }),
                });
              }}
              onDeleteRail={async (id) => {
                await fetch(`/api/rails/${id}`, { method: 'DELETE' });
                void fetchSnapshot(session.campaignId, session.role, session.characterId);
              }}
              onRefreshWhispers={() => void refreshWhisperCards()}
              onPlayWhisper={playWhisperCard}
              onTriggerBlindDrop={() => void triggerBlindDrop()}
              onResolveProposal={async (id, action, summary) => {
                await fetch(`/api/proposals/${id}/resolve`, {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ action, summary }),
                });
              }}
              onDismissAlert={(id) =>
                setCoherenceAlerts((prev) => prev.filter((a) => a.id !== id))
              }
            />
          ) : (
            <PlayerDrawer
              character={myCharacter}
              campaignItems={snapshot.campaignItems}
              events={snapshot.canonicalEvents}
              messages={snapshot.messages}
              onAdjustHp={async (characterId, nextHp) => {
                await fetch(`/api/characters/${characterId}`, {
                  method: 'PATCH',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ hp: nextHp }),
                });
              }}
              onEditCharacter={(pc) => setEditorTarget({ kind: 'pc', data: pc })}
              onInspectEntity={(t) => setInspectRef({ kind: t.kind, id: t.data.id })}
              onRollExpression={(expr) => handleSendChat(expr, 'chat')}
              onToggleInspiration={async (characterId, inspiration) => {
                await fetch(`/api/characters/${characterId}`, {
                  method: 'PATCH',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ inspiration }),
                });
              }}
              onUpdateSpellSlots={async (characterId, spellSlots) => {
                await fetch(`/api/characters/${characterId}`, {
                  method: 'PATCH',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ spellSlots }),
                });
              }}
              onRest={async (characterId, kind) => {
                await fetch(`/api/characters/${characterId}/rest`, {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ kind }),
                });
              }}
            />
          ))}
      </main>

      <BottomBar
        role={session.role}
        micActive={micActive}
        micMode={micMode}
        isSpeaking={isSpeaking}
        sttStatus={sttStatus}
        volume={volume}
        muted={muted}
        inPersonGlobalAudioMuted={!globalAudioAllowed}
        micLockedMode={micLockedMode}
        micLevelDb={micLevelDb}
        onToggleMic={() => void handleToggleMic()}
        onChangeMicMode={(m) => {
          setMicMode(m);
          if (micActive) {
            voiceRef.current?.stop();
            setMicActive(false);
          }
        }}
        onPttDown={() => voiceRef.current?.pttPress()}
        onPttUp={() => voiceRef.current?.pttRelease()}
        onSendChat={handleSendChat}
        onVolumeChange={(v) => {
          setVolume(v);
          soundEngine.setVolume(v);
          setChannelVolumes(soundEngine.getChannelVolumes());
        }}
        onToggleMute={() => {
          const next = !muted;
          setMuted(next);
          soundEngine.setMuted(next);
        }}
      />
        </>
      )}

      {/* Modals */}
      {editorTarget && (
        <EntityEditorModal
          target={editorTarget}
          role={session.role}
          onClose={() => setEditorTarget(null)}
          onSaveCharacter={async (id, patch) => {
            await fetch(`/api/characters/${id}`, {
              method: 'PATCH',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(patch),
            });
          }}
          onSaveNpc={async (id, patch) => {
            await fetch(`/api/npcs/${id}`, {
              method: 'PATCH',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(patch),
            });
          }}
        />
      )}

      {showWorldGraph && (
        <WorldGraphModal
          snapshot={snapshot}
          role={session.role}
          onSaveWorldGraph={async (worldGraph: WorldGraphState, skipUndo = false) => {
            setSnapshot((prev) =>
              prev ? { ...prev, campaign: { ...prev.campaign, worldGraph } } : prev
            );
            const res = await fetch(`/api/campaigns/${session.campaignId}/world-graph`, {
              method: 'PUT',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ ...worldGraph, skipUndo }),
            });
            if (res.ok) {
              void fetchSnapshot(session.campaignId, session.role, session.characterId);
            }
          }}
          onCreateRelation={async (data: {
            sourceName: string;
            targetName: string;
            relationType: RelationType;
            description: string;
            secretDm: boolean;
          }) => {
            await fetch(`/api/campaigns/${session.campaignId}/prep/relations`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(data),
            });
            await fetchSnapshot(session.campaignId, session.role, session.characterId);
          }}
          onUpdateRelation={async (relationId, patch) => {
            await fetch(`/api/prep/relations/${relationId}`, {
              method: 'PATCH',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(patch),
            });
            await fetchSnapshot(session.campaignId, session.role, session.characterId);
          }}
          onDeleteRelation={async (relationId) => {
            await fetch(`/api/prep/relations/${relationId}`, { method: 'DELETE' });
            await fetchSnapshot(session.campaignId, session.role, session.characterId);
          }}
          onInspectEntity={(t) => setInspectRef({ kind: t.kind, id: t.data.id })}
          onClose={() => setShowWorldGraph(false)}
        />
      )}

      {showCharacterCreator && session.role === 'dm' && (
        <CharacterCreatorModal
          campaignTitle={snapshot.campaign.title}
          campaignLanguage={snapshot.campaign.language ?? 'it'}
          role="dm"
          onCreate={(data, options) => createCharacterInCampaign(session.campaignId, data, options)}
          onClose={() => setShowCharacterCreator(false)}
        />
      )}

      {showPrepStudio && session.role === 'dm' && (
        <PrepStudioModal
          snapshot={snapshot}
          batchProgress={batchProgress}
          gpuWaitMs={gpuWaitMs}
          autoProgress={autoProgress}
          generatingVisualKey={generatingEntityKey}
          onInspectEntity={(t) => setInspectRef({ kind: t.kind, id: t.data.id })}
          onGenerateEntityVisual={handleGenerateEntityVisual}
          onClearAutoProgress={() => setAutoProgress(null)}
          onClose={() => setShowPrepStudio(false)}
          onRefreshState={() =>
            void fetchSnapshot(session.campaignId, session.role, session.characterId)
          }
        />
      )}

      {activeInspectTarget && (
        <EntityInspectModal
          campaignLang={snapshot.campaign.language ?? 'it'}
          target={activeInspectTarget}
          role={session.role}
          generatingVisualKey={generatingEntityKey}
          onGenerateVisual={session.role === 'dm' ? handleGenerateEntityVisual : undefined}
          onAddToScene={session.role === 'dm' ? handleAddActorToScene : undefined}
          onAddToMap={
            session.role === 'dm'
              ? (entityType, entityId) => void handleAddEntityToMap(entityType, entityId)
              : undefined
          }
          onEditEntity={session.role === 'dm' ? (t) => setEditorTarget(t) : undefined}
          onProjectToTv={session.role === 'dm' ? handleProjectToTv : undefined}
          onClose={() => setInspectRef(null)}
        />
      )}

      {recapModal && (
        <SessionRecapModal
          campaignLang={snapshot.campaign.language ?? 'it'}
          mode={recapModal.mode}
          role={session.role}
          currentSessionNumber={snapshot.campaign.currentSessionNumber}
          recaps={snapshot.sessionRecaps}
          activeRecap={recapModal.recap}
          generating={generatingRecap}
          onClose={() => {
            if (session.role === 'dm' && recapModal.mode === 'cinema') {
              socketRef.current?.emit('recap:dismiss', { campaignId: session.campaignId });
            }
            setRecapModal(null);
          }}
          onGenerateRecap={async () => {
            setGeneratingRecap(true);
            try {
              const res = await fetch(`/api/campaigns/${session.campaignId}/sessions/recap`, {
                method: 'POST',
              });
              if (res.ok) {
                const data = (await res.json()) as { recap: SessionRecap };
                setRecapModal({ mode: 'studio', recap: data.recap });
              }
            } finally {
              setGeneratingRecap(false);
            }
          }}
          onPresentRecap={(recap) => {
            socketRef.current?.emit('recap:present', { campaignId: session.campaignId, recap });
          }}
          onSpeakText={(text, speakerName) => void speakTts(text, speakerName, 'narrator', true)}
          onAdvanceSession={async () => {
            await fetch(`/api/campaigns/${session.campaignId}/sessions/advance`, { method: 'POST' });
          }}
          onApplyThreadUpdate={async (title, detail) => {
            await fetch(`/api/campaigns/${session.campaignId}/threads`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ title, description: detail }),
            });
          }}
        />
      )}
      {showAiSettings && (
        <AiSettingsModal
          onClose={() => setShowAiSettings(false)}
          onSaved={(nextHealth) => setHealth(nextHealth)}
        />
      )}
    </div>
  );
}

export default App;
