import React, { useCallback, useEffect, useRef, useState } from 'react';
import { io, type Socket } from 'socket.io-client';
import {
  Activity,
  BookMarked,
  Crown,
  GitBranch,
  LogOut,
  Maximize2,
  Minimize2,
  PanelLeft,
  PanelRight,
  Radio,
  Swords,
  Users,
  Wand2,
} from 'lucide-react';
import { soundEngine } from './audio/soundEngine';
import { ttsPlayer } from './audio/ttsPlayer';
import { VoiceCaptureManager } from './audio/voiceCapture';
import { BottomBar } from './components/BottomBar';
import { DmPanel } from './components/DmPanel';
import { EntityEditorModal } from './components/EntityEditorModal';
import { Lobby } from './components/Lobby';
import { PlayerDrawer } from './components/PlayerDrawer';
import { PrepStudioModal } from './components/PrepStudioModal';
import { SessionRecapModal } from './components/SessionRecapModal';
import { Stage } from './components/Stage';
import { WorldGraphModal } from './components/WorldGraphModal';
import { WorldSidebar } from './components/WorldSidebar';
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
  MapAoeTemplate,
  MapToken,
  NodeHealth,
  Npc,
  GpuNodeStatus,
  PendingProposal,
  PrepAutoProgress,
  PresenceMember,
  Role,
  SessionRecap,
  StageMode,
  TtsPlayEvent,
  WhisperCard,
} from './types';

export function App() {
  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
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

  // Layout Focus / Sidebars collassabili
  const [showLeftSidebar, setShowLeftSidebar] = useState(true);
  const [showRightSidebar, setShowRightSidebar] = useState(true);

  const [whispers, setWhispers] = useState<WhisperCard[]>([]);
  const [loadingWhispers, setLoadingWhispers] = useState(false);
  const [loadingBlindDrop, setLoadingBlindDrop] = useState(false);
  const [generatingScene, setGeneratingScene] = useState(false);
  const [generatingMap, setGeneratingMap] = useState(false);
  const [generatingRecap, setGeneratingRecap] = useState(false);
  const [generatingPortraitKey, setGeneratingPortraitKey] = useState<string | null>(null);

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
  const [showWorldGraph, setShowWorldGraph] = useState(false);
  const [showPrepStudio, setShowPrepStudio] = useState(false);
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
  const [volume, setVolume] = useState(0.5);
  const [muted, setMuted] = useState(false);

  const socketRef = useRef<Socket | null>(null);
  const voiceRef = useRef<VoiceCaptureManager | null>(null);
  const volumeRef = useRef(volume);
  const mutedRef = useRef(muted);
  volumeRef.current = volume;
  mutedRef.current = muted;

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

  useEffect(() => {
    void (async () => {
      const [cRes, hRes, aRes] = await Promise.all([
        fetch('/api/campaigns'),
        fetch('/api/health'),
        fetch('/api/audio/library'),
      ]);
      if (aRes.ok) {
        const lib = (await aRes.json()) as AudioLibrary;
        setAudioLibrary(lib);
        soundEngine.setLibrary(lib);
      }
      if (cRes.ok) {
        const cData = (await cRes.json()) as { campaigns: Campaign[] };
        setCampaigns(cData.campaigns);
        if (cData.campaigns[0]) {
          setSelectedCampaignId(cData.campaigns[0].id);
          await fetchSnapshot(cData.campaigns[0].id, 'player', null);
        }
      }
      if (hRes.ok) {
        setHealth((await hRes.json()) as NodeHealth);
      }
    })();
  }, [fetchSnapshot]);

  // Socket connection when joined
  useEffect(() => {
    if (!session) return;
    let active = true;

    void fetchSnapshot(session.campaignId, session.role, session.characterId);

    const socket = io();
    socketRef.current = socket;

    socket.on('connect', () => {
      socket.emit('room:join', session);
    });

    socket.on('room:presence', (members: PresenceMember[]) => {
      if (active) setPresence(members);
    });

    socket.on('gpu:status', (payload: { status: GpuNodeStatus }) => {
      if (active) setGpuNodeStatus(payload.status);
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
      void ttsPlayer.play(ev, volumeRef.current, mutedRef.current);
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
      (payload: { done: number; total: number; currentLabel: string; finished: boolean }) => {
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

  const handleJoin = (role: Role, character: Character | null) => {
    soundEngine.unlock();
    const campaignId = selectedCampaignId || campaigns[0]?.id || 1;
    setShowLeftSidebar(true);
    setShowRightSidebar(true);
    setSession({
      campaignId,
      role,
      characterId: character?.id ?? null,
      displayName: role === 'dm' ? 'Dungeon Master' : character?.name ?? 'Giocatore',
    });
    if (snapshot) {
      void soundEngine.setMusic(snapshot.campaign.currentMusic);
      void soundEngine.setAmbience(snapshot.campaign.currentAmbience);
    }
  };

  const handleLeave = () => {
    voiceRef.current?.stop();
    ttsPlayer.stop();
    setMicActive(false);
    setSession(null);
    setBlindDrop(null);
    setDmAnchor(null);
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
    if (micActive) {
      voiceRef.current?.stop();
      setMicActive(false);
      setIsSpeaking(false);
      return;
    }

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
      onChunkReady: async (blob) => {
        setSttStatus('Trascrizione...');
        const form = new FormData();
        form.append('audio', blob, 'speech.webm');
        form.append('campaignId', String(session.campaignId));
        form.append('speakerName', session.displayName);
        form.append('role', session.role);
        if (session.characterId !== null) form.append('characterId', String(session.characterId));
        try {
          const res = await fetch('/api/stt/transcribe', { method: 'POST', body: form });
          if (res.ok) {
            const data = (await res.json()) as { text?: string };
            setSttStatus(data.text ? `"${data.text.slice(0, 26)}..."` : null);
          } else {
            setSttStatus('Whisper offline');
          }
        } catch {
          setSttStatus('Errore STT');
        }
      },
      onError: (msg) => setSttStatus(msg),
    });

    const ok = await mgr.start(micMode);
    if (ok) {
      voiceRef.current = mgr;
      setMicActive(true);
      setSttStatus('In ascolto');
    }
  };

  if (!session || !snapshot) {
    return (
      <Lobby
        campaigns={campaigns}
        selectedCampaignId={selectedCampaignId}
        characters={snapshot?.characters ?? []}
        health={health}
        onSelectCampaign={(id) => {
          setSelectedCampaignId(id);
          void fetchSnapshot(id, 'player', null);
        }}
        onCreateCampaign={async (data) => {
          const res = await fetch('/api/campaigns', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(data),
          });
          if (res.ok) {
            const out = (await res.json()) as { campaign: Campaign };
            setCampaigns((prev) => [...prev, out.campaign]);
            setSelectedCampaignId(out.campaign.id);
            await fetchSnapshot(out.campaign.id, 'player', null);
          }
        }}
        onDeleteCampaign={async (id) => {
          const res = await fetch(`/api/campaigns/${id}`, { method: 'DELETE' });
          if (res.ok) {
            const out = (await res.json()) as { campaigns: Campaign[] };
            setCampaigns(out.campaigns);
            const nextId = out.campaigns[0]?.id;
            if (nextId !== undefined) {
              setSelectedCampaignId(nextId);
              await fetchSnapshot(nextId, 'player', null);
            }
          }
        }}
        onVerifyDmPin={async (campaignId, pin) => {
          const res = await fetch(`/api/campaigns/${campaignId}/verify-dm`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ pin }),
          });
          if (!res.ok) return false;
          const out = (await res.json()) as { ok: boolean };
          return out.ok;
        }}
        onJoin={handleJoin}
      />
    );
  }

  const activeLocation =
    snapshot.locations.find((l) => l.id === snapshot.campaign.activeLocationId) ??
    snapshot.locations[0] ??
    null;

  const myCharacter =
    snapshot.characters.find((c) => c.id === session.characterId) ?? snapshot.characters[0] ?? null;

  const isFocusMode = session.role === 'dm' ? !showLeftSidebar && !showRightSidebar : !showRightSidebar;

  const toggleFocusMode = () => {
    if (isFocusMode) {
      setShowLeftSidebar(true);
      setShowRightSidebar(true);
    } else {
      setShowLeftSidebar(false);
      setShowRightSidebar(false);
      if (session.role === 'dm' && snapshot.campaign.stageMode !== 'map') {
        socketRef.current?.emit('stage:mode', { campaignId: session.campaignId, stageMode: 'map' });
      }
    }
  };

  const startCombat = async () => {
    await fetch(`/api/campaigns/${session.campaignId}/combat/start`, { method: 'POST' });
  };

  return (
    <div className="h-screen flex flex-col bg-[#07090f] text-slate-100 overflow-hidden">
      {/* Top Studio Header */}
      <header className="h-12 shrink-0 border-b border-slate-800/90 bg-[#0b101b]/95 px-3 sm:px-4 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          {session.role === 'dm' && (
            <button
              onClick={() => setShowLeftSidebar((v) => !v)}
              className={`rounded-lg border p-1.5 cursor-pointer ${
                showLeftSidebar
                  ? 'border-amber-500/40 bg-amber-500/10 text-amber-300'
                  : 'border-slate-800 bg-slate-950 text-slate-400 hover:text-white'
              }`}
              title="Mostra/Nascondi barra sinistra (Scena, World, Audio)"
            >
              <PanelLeft className="h-4 w-4" />
            </button>
          )}
          <span className="font-display font-bold text-sm tracking-wide text-amber-300 truncate">
            {snapshot.campaign.title}
          </span>
          <span className="hidden sm:inline rounded-md border border-amber-500/25 bg-amber-500/10 px-2 py-0.5 text-[10px] font-semibold text-amber-200">
            Sessione {snapshot.campaign.currentSessionNumber}
          </span>
          <span className="hidden lg:inline-flex items-center gap-1.5 rounded-full border border-slate-800 bg-slate-950 px-2.5 py-0.5 text-[11px] text-slate-300">
            {session.role === 'dm' ? (
              <>
                <Crown className="h-3 w-3 text-amber-400" /> Dungeon Master
              </>
            ) : (
              <>
                <Radio className="h-3 w-3 text-sky-400" /> {session.displayName}
              </>
            )}
          </span>
        </div>

        <div className="flex items-center gap-1.5 sm:gap-2">
          <button
            onClick={toggleFocusMode}
            className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-semibold cursor-pointer ${
              isFocusMode
                ? 'border-sky-400 bg-sky-500/20 text-sky-200'
                : 'border-slate-800 bg-slate-950 text-slate-300 hover:border-sky-500/50'
            }`}
            title="Massimizza Mappa / Ripristina pannelli"
          >
            {isFocusMode ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
            <span className="hidden sm:inline">{isFocusMode ? 'Ripristina' : 'Focus Mappa'}</span>
          </button>

          {session.role === 'dm' && (
            <button
              onClick={() => setShowPrepStudio(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-fuchsia-500/40 bg-fuchsia-500/10 hover:bg-fuchsia-500/20 px-2.5 py-1 text-xs font-semibold text-fuchsia-200 cursor-pointer"
              title="Apri Prep Studio (Libro, Scaletta, Bestiario, Oggetti, FLUX Batch)"
            >
              <Wand2 className="h-3.5 w-3.5 text-fuchsia-300" />
              <span className="hidden md:inline">Prep Studio</span>
            </button>
          )}

          <button
            onClick={() => setShowWorldGraph(true)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-800 bg-slate-950 hover:border-amber-500/50 hover:text-amber-200 px-2.5 py-1 text-xs text-slate-300 cursor-pointer"
            title="Apri mappa relazioni campagna"
          >
            <GitBranch className="h-3.5 w-3.5 text-amber-400" />
            <span className="hidden md:inline">Grafo</span>
          </button>

          <button
            onClick={() =>
              setRecapModal({
                mode: session.role === 'dm' ? 'studio' : 'cinema',
                recap: snapshot.sessionRecaps[0] ?? null,
              })
            }
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-800 bg-slate-950 hover:border-amber-500/50 hover:text-amber-200 px-2.5 py-1 text-xs text-slate-300 cursor-pointer"
            title="Recap sessione"
          >
            <BookMarked className="h-3.5 w-3.5 text-sky-400" />
            <span className="hidden md:inline">Recap</span>
          </button>

          {session.role === 'dm' && !snapshot.campaign.combatActive && (
            <button
              onClick={() => void startCombat()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/35 bg-rose-950/30 hover:bg-rose-900/40 px-2.5 py-1 text-xs font-semibold text-rose-200 cursor-pointer"
            >
              <Swords className="h-3.5 w-3.5" />
              <span className="hidden lg:inline">Combattimento</span>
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
              title="Stato nodi AI"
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
                      {n.online ? 'ON' : 'Fallback'}
                    </span>
                  </div>
                ))}
                {health.queue && (
                  <div className="mt-2 pt-2 border-t border-slate-800 space-y-1 text-[10px] text-slate-300">
                    <div className="font-bold uppercase tracking-wider text-slate-400">
                      Code &amp; Processi Esterni
                    </div>
                    <div className="flex items-center justify-between">
                      <span>Coda GPU node / local server</span>
                      <span className="font-mono text-amber-300">
                        {health.queue.gpuNodePending} / {health.queue.localPending}
                      </span>
                    </div>
                    {health.queue.fluxExternalBusy && (
                      <div className="rounded bg-orange-500/20 border border-orange-500/40 px-2 py-1 text-orange-200 font-semibold">
                        FLUX occupato da altro processo
                      </div>
                    )}
                    {health.queue.gpuNodeExternalModels.length > 0 && (
                      <div className="text-slate-400 truncate" title={health.queue.gpuNodeExternalModels.join(', ')}>
                        VRAM GPU node: {health.queue.gpuNodeExternalModels.join(', ')}
                      </div>
                    )}
                    {health.queue.localExternalModels.length > 0 && (
                      <div
                        className="text-slate-400 truncate"
                        title={health.queue.localExternalModels.join(', ')}
                      >
                        VRAM local server: {health.queue.localExternalModels.join(', ')}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="hidden md:flex items-center gap-1 text-xs text-slate-400 px-1">
            <Users className="h-3.5 w-3.5 text-emerald-400" />
            <span>{presence.length}</span>
          </div>

          <button
            onClick={() => setShowRightSidebar((v) => !v)}
            className={`rounded-lg border p-1.5 cursor-pointer ${
              showRightSidebar
                ? 'border-amber-500/40 bg-amber-500/10 text-amber-300'
                : 'border-slate-800 bg-slate-950 text-slate-400 hover:text-white'
            }`}
            title="Mostra/Nascondi barra destra"
          >
            <PanelRight className="h-4 w-4" />
          </button>

          <button
            onClick={handleLeave}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-800 bg-slate-950 hover:border-slate-700 px-2 py-1 text-xs text-slate-300 cursor-pointer"
            title="Torna alla Lobby"
          >
            <LogOut className="h-3.5 w-3.5" />
          </button>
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
            onSwitchLocation={async (locationId) => {
              setStageImageUrl(null);
              await fetch(`/api/campaigns/${session.campaignId}/locations/active`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ locationId }),
              });
            }}
            onGenerateSceneImage={async () => {
              setGeneratingScene(true);
              try {
                await fetch(`/api/campaigns/${session.campaignId}/visuals/generate`, {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ locationId: activeLocation?.id }),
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
            onSaveDmNotes={async (dmNotes) => {
              await fetch(`/api/campaigns/${session.campaignId}`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ dmNotes }),
              });
            }}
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
            onEditNpc={(npc) => setEditorTarget({ kind: 'npc', data: npc })}
            onSpeakNpc={(npc, text) => void speakTts(text, npc.name, npc.voiceId, true)}
            onCreateNpc={async (data) => {
              await fetch(`/api/campaigns/${session.campaignId}/npcs`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ ...data, locationId: activeLocation?.id ?? null }),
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
            onAudioOverride={(patch) => {
              soundEngine.unlock();
              socketRef.current?.emit('audio:dm_override', {
                campaignId: session.campaignId,
                ...patch,
              });
            }}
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
              await fetch('/api/audio/upload', { method: 'POST', body: form });
            }}
          />
        )}

        <Stage
          role={session.role}
          activeCharacterId={session.characterId}
          location={activeLocation}
          stageMode={snapshot.campaign.stageMode}
          stageImageUrl={stageImageUrl}
          characters={snapshot.characters}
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
          onDismissBlindDrop={() => setBlindDrop(null)}
          onChangeStageMode={(stageMode) =>
            socketRef.current?.emit('stage:mode', { campaignId: session.campaignId, stageMode })
          }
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
            if (!activeLocation) return;
            await fetch(`/api/campaigns/${session.campaignId}/tokens`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                ...data,
                locationId: activeLocation.id,
                entityType: 'monster',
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
            if (!activeLocation) return;
            socketRef.current?.emit('map:fog_update', {
              campaignId: session.campaignId,
              locationId: activeLocation.id,
              fogEnabled,
              fogRevealed,
            });
          }}
          onUpdateGrid={async (gridCols, gridRows) => {
            if (!activeLocation) return;
            await fetch(`/api/locations/${activeLocation.id}/map`, {
              method: 'PATCH',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ gridCols, gridRows }),
            });
          }}
          onGenerateMap={async () => {
            if (!activeLocation) return;
            setGeneratingMap(true);
            try {
              await fetch(`/api/campaigns/${session.campaignId}/visuals/map`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ locationId: activeLocation.id }),
              });
            } finally {
              setGeneratingMap(false);
            }
          }}
          onUploadMap={async (file) => {
            if (!activeLocation) return;
            const form = new FormData();
            form.append('image', file);
            await fetch(`/api/locations/${activeLocation.id}/map-upload`, {
              method: 'POST',
              body: form,
            });
          }}
          onPingMap={(x, y) => {
            if (!activeLocation) return;
            socketRef.current?.emit('map:ping', {
              campaignId: session.campaignId,
              locationId: activeLocation.id,
              x,
              y,
              color: session.role === 'dm' ? '#f59e0b' : '#38bdf8',
              senderName: session.displayName,
            });
          }}
          onBringParty={async () => {
            if (!activeLocation) return;
            await fetch(`/api/campaigns/${session.campaignId}/tokens/bring-party`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ locationId: activeLocation.id }),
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

        {showRightSidebar &&
          (session.role === 'dm' ? (
            <DmPanel
              tension={snapshot.campaign.tension}
              gpuNodeStatus={gpuNodeStatus}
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
              onRefreshWhispers={async () => {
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
              }}
              onPlayWhisper={(card) => {
                socketRef.current?.emit('director:play_whisper', {
                  campaignId: session.campaignId,
                  title: card.title,
                  description: card.description,
                  sfx: card.suggestedSfx,
                });
                setWhispers((prev) => prev.filter((w) => w.id !== card.id));
              }}
              onTriggerBlindDrop={async () => {
                setLoadingBlindDrop(true);
                soundEngine.unlock();
                try {
                  await fetch(`/api/campaigns/${session.campaignId}/director/blind-drop`, {
                    method: 'POST',
                  });
                } finally {
                  setLoadingBlindDrop(false);
                }
              }}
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
        micActive={micActive}
        micMode={micMode}
        isSpeaking={isSpeaking}
        sttStatus={sttStatus}
        volume={volume}
        muted={muted}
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
        }}
        onToggleMute={() => {
          const next = !muted;
          setMuted(next);
          soundEngine.setMuted(next);
        }}
      />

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
          onDeleteRelation={async (relationId) => {
            await fetch(`/api/prep/relations/${relationId}`, { method: 'DELETE' });
            void fetchSnapshot(session.campaignId, session.role, session.characterId);
          }}
          onClose={() => setShowWorldGraph(false)}
        />
      )}

      {showPrepStudio && session.role === 'dm' && (
        <PrepStudioModal
          snapshot={snapshot}
          batchProgress={batchProgress}
          autoProgress={autoProgress}
          onClearAutoProgress={() => setAutoProgress(null)}
          onClose={() => setShowPrepStudio(false)}
          onRefreshState={() =>
            void fetchSnapshot(session.campaignId, session.role, session.characterId)
          }
        />
      )}

      {recapModal && (
        <SessionRecapModal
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
    </div>
  );
}

export default App;
