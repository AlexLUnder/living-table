import React, { useEffect, useState } from 'react';
import {
  BookOpen,
  Check,
  ChevronDown,
  ChevronUp,
  Eye,
  FileText,
  Flame,
  Gift,
  Image as ImageIcon,
  Languages,
  Layers,
  Loader2,
  Map as MapIcon,
  Play,
  Plus,
  RefreshCw,
  Skull,
  Sparkles,
  Trash2,
  Upload,
  Wand2,
  X,
} from 'lucide-react';
import type {
  CampaignItemType,
  CampaignSnapshot,
  PrepAutoProgress,
  PrepExtractionBundle,
  SourceChunk,
} from '../types';
import type { InspectTarget } from './EntityInspectModal';

interface PrepStudioModalProps {
  snapshot: CampaignSnapshot;
  batchProgress: { done: number; total: number; currentLabel: string; finished: boolean } | null;
  autoProgress: PrepAutoProgress | null;
  generatingVisualKey?: string | null;
  onInspectEntity?: (target: InspectTarget) => void;
  onGenerateEntityVisual?: (
    entityType: 'pc' | 'npc' | 'monster' | 'item',
    entityId: number,
    variant?: 'portrait' | 'standee'
  ) => Promise<void>;
  onClearAutoProgress: () => void;
  onClose: () => void;
  onRefreshState: () => void;
}

const ITEM_TYPE_LABELS: Record<CampaignItemType, string> = {
  arma: 'Arma',
  armatura: 'Armatura',
  pozione: 'Pozione',
  oggetto_magico: 'Oggetto Magico',
  indizio: 'Indizio',
  tesoro: 'Tesoro',
};

export const PrepStudioModal: React.FC<PrepStudioModalProps> = ({
  snapshot,
  batchProgress,
  autoProgress,
  generatingVisualKey,
  onInspectEntity,
  onGenerateEntityVisual,
  onClearAutoProgress,
  onClose,
  onRefreshState,
}) => {
  const [tab, setTab] = useState<'book' | 'beats' | 'bestiary' | 'items' | 'batch'>('book');
  const campaignId = snapshot.campaign.id;

  // Book & AI extraction
  const [selectedDocId, setSelectedDocId] = useState<number | null>(
    snapshot.sourceDocuments[0]?.id ?? null
  );
  const [chunks, setChunks] = useState<SourceChunk[]>([]);
  const [selectedChunkId, setSelectedChunkId] = useState<number | null>(null);
  const [pasteTitle, setPasteTitle] = useState('');
  const [pasteText, setPasteText] = useState('');
  const [uploadingDoc, setUploadingDoc] = useState(false);
  const [autoPrepare, setAutoPrepare] = useState(true);
  const [autoGenVisuals, setAutoGenVisuals] = useState(true);
  const [chapterCoverage, setChapterCoverage] = useState<'5' | '12' | 'all'>('5');
  const [dragActive, setDragActive] = useState(false);
  const [showUploadBox, setShowUploadBox] = useState(snapshot.sourceDocuments.length === 0);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [localAutoProgress, setLocalAutoProgress] = useState<PrepAutoProgress | null>(null);
  const [extracting, setExtracting] = useState(false);
  const [translating, setTranslating] = useState(false);
  const [targetLanguage, setTargetLanguage] = useState('Italiano');
  const [showTranslated, setShowTranslated] = useState(true);
  const [assignLocByImg, setAssignLocByImg] = useState<Record<number, number>>({});
  const [bundle, setBundle] = useState<PrepExtractionBundle | null>(null);
  const [committing, setCommitting] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  // Beat creator
  const [beatTitle, setBeatTitle] = useState('');
  const [beatSummary, setBeatSummary] = useState('');
  const [beatLocId, setBeatLocId] = useState<string>('');
  const [beatMonsters, setBeatMonsters] = useState('');

  // Monster creator
  const [mName, setMName] = useState('');
  const [mCr, setMCr] = useState('1');
  const [mHp, setMHp] = useState(26);
  const [mAc, setMAc] = useState(14);
  const [mAttacks, setMAttacks] = useState('');

  // Item creator
  const [iName, setIName] = useState('');
  const [iType, setIType] = useState<CampaignItemType>('oggetto_magico');
  const [iRarity, setIRarity] = useState('Non Comune');
  const [iDesc, setIDesc] = useState('');
  const [iSecret, setISecret] = useState('');
  const [assignPcByItem, setAssignPcByItem] = useState<Record<number, number>>({});

  // Batch FLUX
  const [incScenes, setIncScenes] = useState(true);
  const [incMaps, setIncMaps] = useState(true);
  const [incPortraits, setIncPortraits] = useState(true);
  const [incMonsters, setIncMonsters] = useState(true);
  const [incItems, setIncItems] = useState(true);
  const [incStandees, setIncStandees] = useState(false);
  const [regeneratePlaceholders, setRegeneratePlaceholders] = useState(true);
  const [runningBatch, setRunningBatch] = useState(false);

  useEffect(() => {
    if (!selectedDocId && snapshot.sourceDocuments[0]) {
      setSelectedDocId(snapshot.sourceDocuments[0].id);
    }
  }, [snapshot.sourceDocuments, selectedDocId]);

  useEffect(() => {
    if (!selectedDocId) {
      setChunks([]);
      setSelectedChunkId(null);
      return;
    }
    void (async () => {
      const res = await fetch(`/api/prep/documents/${selectedDocId}/chunks`);
      if (res.ok) {
        const data = (await res.json()) as { chunks: SourceChunk[] };
        setChunks(data.chunks);
        setSelectedChunkId(data.chunks[0]?.id ?? null);
      }
    })();
  }, [selectedDocId]);

  useEffect(() => {
    void (async () => {
      const res = await fetch(`/api/campaigns/${campaignId}/prep/auto-status`);
      if (res.ok) {
        const data = (await res.json()) as { progress: PrepAutoProgress | null };
        if (data.progress) setLocalAutoProgress(data.progress);
      }
    })();
  }, [campaignId]);

  const activeProgress = autoProgress ?? localAutoProgress;

  useEffect(() => {
    if (autoProgress) {
      setLocalAutoProgress(autoProgress);
    }
  }, [autoProgress]);

  useEffect(() => {
    if (!activeProgress || activeProgress.finished) return;
    const id = setInterval(async () => {
      const res = await fetch(`/api/campaigns/${campaignId}/prep/auto-status`);
      if (res.ok) {
        const data = (await res.json()) as { progress: PrepAutoProgress | null };
        if (data.progress) {
          setLocalAutoProgress(data.progress);
          if (data.progress.finished) onRefreshState();
        }
      }
    }, 1500);
    return () => clearInterval(id);
  }, [campaignId, activeProgress, onRefreshState]);

  const startAutoSetup = async (
    documentId: number,
    overrideCoverage?: '5' | '12' | 'all'
  ) => {
    const cov = overrideCoverage ?? chapterCoverage;
    onClearAutoProgress();
    const res = await fetch(`/api/campaigns/${campaignId}/prep/auto-setup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        documentId,
        targetLanguage,
        autoGenerateVisuals: autoGenVisuals,
        analyzeAll: cov === 'all',
        maxChapters: cov === 'all' ? 'all' : Number(cov),
      }),
    });
    if (res.ok) {
      const data = (await res.json()) as { progress: PrepAutoProgress };
      setLocalAutoProgress(data.progress);
      setStatusMsg(null);
    } else {
      const bodyText = await res.text().catch(() => '');
      let detail = '';
      if (bodyText) {
        try {
          detail = (JSON.parse(bodyText) as { error?: string }).error ?? '';
        } catch {
          detail = bodyText.slice(0, 140);
        }
      }
      setStatusMsg(`Errore avvio preparazione automatica: ${detail || `HTTP ${res.status}`}`);
    }
  };

  const handleUploadFile = async (file: File) => {
    setUploadingDoc(true);
    setStatusMsg(null);
    try {
      const form = new FormData();
      form.append('file', file);
      const res = await fetch(`/api/campaigns/${campaignId}/prep/documents`, {
        method: 'POST',
        body: form,
      });
      if (res.ok) {
        const data = (await res.json()) as {
          document: { id: number; title: string; chunkCount: number; extractedImages?: unknown[] };
        };
        setSelectedDocId(data.document.id);
        setShowUploadBox(false);
        onRefreshState();
        if (autoPrepare) {
          await startAutoSetup(data.document.id);
        } else {
          const imgCount = data.document.extractedImages?.length ?? 0;
          const imgNote = imgCount > 0 ? ` e ${imgCount} immagini/mappe dal PDF` : '';
          setStatusMsg(
            `Caricato "${data.document.title}" (${data.document.chunkCount} capitoli/sezioni${imgNote}).`
          );
        }
      } else {
        const bodyText = await res.text().catch(() => '');
        let detail = '';
        if (bodyText) {
          try {
            const parsed = JSON.parse(bodyText) as { error?: string };
            detail = parsed.error ?? '';
          } catch {
            detail = bodyText.slice(0, 140);
          }
        }
        setStatusMsg(`Errore nel caricamento del file: ${detail || `HTTP ${res.status}`}`);
      }
    } catch (err) {
      setStatusMsg(
        `Errore di rete durante il caricamento: ${err instanceof Error ? err.message : 'connessione interrotta o timeout'}`
      );
    } finally {
      setUploadingDoc(false);
    }
  };

  const handleIngestPaste = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pasteText.trim()) return;
    setUploadingDoc(true);
    try {
      const res = await fetch(`/api/campaigns/${campaignId}/prep/documents`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: pasteTitle.trim() || 'Appunti Capitolo',
          text: pasteText.trim(),
        }),
      });
      if (res.ok) {
        const data = (await res.json()) as { document: { id: number; title: string; chunkCount: number } };
        setSelectedDocId(data.document.id);
        setPasteTitle('');
        setPasteText('');
        setStatusMsg(`Indicizzato "${data.document.title}" (${data.document.chunkCount} sezioni).`);
        onRefreshState();
      }
    } finally {
      setUploadingDoc(false);
    }
  };

  const handleExtract = async () => {
    if (!selectedChunkId) return;
    setExtracting(true);
    setStatusMsg(null);
    try {
      const res = await fetch(`/api/campaigns/${campaignId}/prep/extract`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chunkId: selectedChunkId, targetLanguage }),
      });
      if (res.ok) {
        const data = (await res.json()) as {
          bundle: PrepExtractionBundle;
          usedFallback?: boolean;
        };
        setBundle(data.bundle);
        if (data.usedFallback) {
          setStatusMsg(
            'Attenzione: Qwen non disponibile — mostrata una bozza generica estratta localmente.'
          );
        }
      } else {
        setStatusMsg('Errore durante analisi AI del capitolo.');
      }
    } finally {
      setExtracting(false);
    }
  };

  const handleTranslateChunk = async () => {
    if (!selectedChunkId) return;
    setTranslating(true);
    setStatusMsg(null);
    try {
      const res = await fetch(`/api/prep/chunks/${selectedChunkId}/translate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ targetLanguage }),
      });
      if (res.ok) {
        const data = (await res.json()) as {
          chunk: SourceChunk;
          usedFallback: boolean;
        };
        setChunks((prev) => prev.map((c) => (c.id === data.chunk.id ? data.chunk : c)));
        setShowTranslated(true);
        setStatusMsg(
          data.usedFallback
            ? `Ollama offline: traduzione completa in ${targetLanguage} non eseguita (testo originale mantenuto).`
            : `Capitolo tradotto in ${targetLanguage} e indicizzato per il Co-DM.`
        );
      } else {
        setStatusMsg('Errore durante la traduzione del capitolo.');
      }
    } finally {
      setTranslating(false);
    }
  };

  const handleAssignExtractedImage = async (
    imageUrl: string,
    locId: number,
    target: 'map' | 'scene'
  ) => {
    const res = await fetch(`/api/locations/${locId}/assign-image`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ imageUrl, target }),
    });
    if (res.ok) {
      const locName = snapshot.locations.find((l) => l.id === locId)?.name ?? `Luogo #${locId}`;
      setStatusMsg(
        `Immagine PDF assegnata come ${target === 'map' ? 'Mappa Tattica' : 'Scena'} per "${locName}".`
      );
      onRefreshState();
    } else {
      setStatusMsg('Errore assegnazione immagine al luogo.');
    }
  };

  const selectedDoc = snapshot.sourceDocuments.find((d) => d.id === selectedDocId) ?? null;
  const selectedChunk = chunks.find((c) => c.id === selectedChunkId) ?? null;

  const handleCommitBundle = async () => {
    if (!bundle) return;
    setCommitting(true);
    try {
      const res = await fetch(`/api/campaigns/${campaignId}/prep/commit`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ bundle, sourceDocId: selectedDocId }),
      });
      if (res.ok) {
        const out = (await res.json()) as { createdCounts: Record<string, number> };
        const c = out.createdCounts;
        setStatusMsg(
          `Importati: ${c.locations} luoghi, ${c.npcs} NPC, ${c.relations} correlazioni, ${c.monsters} mostri, ${c.items} oggetti, ${c.sessionBeats} scene scaletta.`
        );
        setBundle(null);
        onRefreshState();
      }
    } finally {
      setCommitting(false);
    }
  };

  const needsVisual = (url?: string | null) =>
    !url || (regeneratePlaceholders && url.toLowerCase().endsWith('.svg'));

  const missingScenes = snapshot.locations.filter((l) => needsVisual(l.imageUrl)).length;
  const missingMaps = snapshot.locations.filter((l) => needsVisual(l.mapImageUrl)).length;
  const missingPortraits =
    snapshot.characters.filter((c) => needsVisual(c.referenceImagePath)).length +
    snapshot.npcs.filter((n) => needsVisual(n.referenceImagePath)).length;
  const missingMonsters = snapshot.campaignMonsters.filter((m) => needsVisual(m.imageUrl)).length;
  const missingItems = snapshot.campaignItems.filter((it) => needsVisual(it.imageUrl)).length;
  const missingStandees =
    snapshot.characters.filter((c) => needsVisual(c.fullBodyImageUrl)).length +
    snapshot.npcs.filter((n) => needsVisual(n.fullBodyImageUrl)).length +
    snapshot.campaignMonsters.filter((m) => needsVisual(m.fullBodyImageUrl)).length;

  const totalSelectedMissing =
    (incScenes ? missingScenes : 0) +
    (incMaps ? missingMaps : 0) +
    (incPortraits ? missingPortraits : 0) +
    (incMonsters ? missingMonsters : 0) +
    (incItems ? missingItems : 0) +
    (incStandees ? missingStandees : 0);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-md p-4">
      <div className="grimoire-panel w-full max-w-6xl h-[90vh] flex flex-col rounded-2xl border border-amber-500/35 shadow-2xl overflow-hidden animate-fade-slide">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <Wand2 className="h-5 w-5 text-amber-400" />
            <div>
              <h2 className="font-display text-base font-bold text-amber-200">
                DM Prep Studio — Preparazione Campagna &amp; Serata
              </h2>
              <p className="text-[11px] text-slate-400">
                Carica libri PDF/Markdown, estrai mappe/NPC/mostri/oggetti con Qwen 27B e pre-genera le immagini su GPU node 4090.
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-white cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Navigation Tabs */}
        <div className="grid grid-cols-5 border-b border-slate-800 text-xs font-semibold bg-slate-950/60">
          {[
            { id: 'book', label: 'Carica Manuale', icon: BookOpen },
            { id: 'beats', label: `Scaletta (${snapshot.sessionPlanBeats.length})`, icon: Layers },
            { id: 'bestiary', label: `Bestiario (${snapshot.campaignMonsters.length})`, icon: Skull },
            { id: 'items', label: `Oggetti (${snapshot.campaignItems.length})`, icon: Gift },
            { id: 'batch', label: 'Pre-Genera FLUX', icon: Flame },
          ].map((t) => {
            const Icon = t.icon;
            const active = tab === t.id;
            return (
              <button
                key={t.id}
                onClick={() => setTab(t.id as typeof tab)}
                className={`flex items-center justify-center gap-1.5 py-3 border-b-2 transition cursor-pointer ${
                  active
                    ? 'border-amber-400 text-amber-300 bg-slate-900/70'
                    : 'border-transparent text-slate-400 hover:text-slate-200'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                <span className="truncate">{t.label}</span>
              </button>
            );
          })}
        </div>

        {statusMsg && (
          <div
            className={`border-b px-5 py-2 text-xs flex items-center justify-between ${
              statusMsg.startsWith('Errore')
                ? 'border-rose-500/40 bg-rose-950/40 text-rose-200'
                : 'border-emerald-500/30 bg-emerald-950/30 text-emerald-200'
            }`}
          >
            <span>{statusMsg}</span>
            <button
              onClick={() => setStatusMsg(null)}
              className={`${statusMsg.startsWith('Errore') ? 'text-rose-400' : 'text-emerald-400'} hover:text-white cursor-pointer`}
            >
              ×
            </button>
          </div>
        )}

        <div className="flex-1 overflow-y-auto p-5">
          {/* TAB 1: CARICA MANUALE & AUTOMAZIONE */}
          {tab === 'book' && (
            <div className="space-y-4">
              {snapshot.sourceDocuments.length > 0 && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-950/80 px-4 py-2.5 text-xs">
                  <div className="flex items-center gap-2 min-w-0">
                    <BookOpen className="h-4 w-4 text-amber-400 shrink-0" />
                    <span className="font-semibold text-slate-200 truncate">
                      Manuali in campagna: {snapshot.sourceDocuments.length}
                    </span>
                    <span className="text-[11px] text-slate-400 hidden sm:inline">
                      — Selezionane uno qui sotto per rilanciare l'analisi o consultare i capitoli
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowUploadBox((v) => !v)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/15 hover:bg-amber-500/25 px-3 py-1 font-semibold text-amber-200 cursor-pointer"
                  >
                    <Upload className="h-3.5 w-3.5" />
                    {showUploadBox ? 'Nascondi caricamento' : '+ Carica un altro manuale'}
                  </button>
                </div>
              )}

              {/* Hero Dropzone */}
              {(showUploadBox || uploadingDoc || snapshot.sourceDocuments.length === 0) && (
                <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragActive(true);
                }}
                onDragLeave={() => setDragActive(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragActive(false);
                  const f = e.dataTransfer.files?.[0];
                  if (f) void handleUploadFile(f);
                }}
                className={`rounded-2xl border-2 border-dashed p-6 text-center transition ${
                  dragActive
                    ? 'border-amber-400 bg-amber-500/15'
                    : 'border-amber-500/40 bg-slate-950/75 hover:border-amber-400/80'
                }`}
              >
                <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-amber-500/15 border border-amber-500/35">
                  {uploadingDoc ? (
                    <Loader2 className="h-6 w-6 animate-spin text-amber-300" />
                  ) : (
                    <Upload className="h-6 w-6 text-amber-300" />
                  )}
                </div>
                <h3 className="font-display text-base font-bold text-amber-200">
                  Trascina qui il manuale PDF / Markdown / TXT (fino a 200 MB) oppure clicca per sceglierlo
                </h3>
                <p className="mt-1 text-xs text-slate-400 max-w-2xl mx-auto">
                  L'AI legge i capitoli, li traduce, crea luoghi, PNG, correlazioni, bestiario, oggetti, scaletta e prepara le mappe automaticamente.
                </p>

                <div className="mt-4 flex flex-wrap items-center justify-center gap-3">
                  <label className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-amber-500 to-amber-400 hover:from-amber-400 hover:to-amber-300 px-5 py-2.5 text-xs font-bold text-slate-950 shadow-lg cursor-pointer">
                    {uploadingDoc ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
                    {uploadingDoc ? 'Caricamento in corso...' : 'Scegli Manuale dal Computer'}
                    <input
                      type="file"
                      accept=".pdf,.md,.txt,application/pdf,text/markdown,text/plain"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) void handleUploadFile(f);
                        e.target.value = '';
                      }}
                    />
                  </label>
                </div>

                {/* 3 opzioni essenziali gia pronte */}
                <div className="mt-5 pt-4 border-t border-slate-800/80 flex flex-wrap items-center justify-center gap-4 text-xs">
                  <label className="flex items-center gap-2 text-slate-300">
                    <span className="text-slate-400">Lingua campagna:</span>
                    <select
                      value={targetLanguage}
                      onChange={(e) => setTargetLanguage(e.target.value)}
                      className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 text-slate-100"
                    >
                      <option value="Italiano">Italiano</option>
                      <option value="English">English</option>
                      <option value="Español">Español</option>
                      <option value="Français">Français</option>
                      <option value="Deutsch">Deutsch</option>
                    </select>
                  </label>

                  <label className="flex items-center gap-2 text-slate-300">
                    <span className="text-slate-400">Copertura:</span>
                    <select
                      value={chapterCoverage}
                      onChange={(e) => setChapterCoverage(e.target.value as '5' | '12' | 'all')}
                      className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 text-slate-100"
                    >
                      <option value="5">Veloce (5 capitoli campione)</option>
                      <option value="12">Estesa (12 capitoli)</option>
                      <option value="all">Tutto il manuale</option>
                    </select>
                  </label>

                  <label className="inline-flex items-center gap-2 text-slate-200 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={autoPrepare}
                      onChange={(e) => setAutoPrepare(e.target.checked)}
                      className="accent-amber-500"
                    />
                    Prepara automaticamente tutto al caricamento
                  </label>

                  <label className="inline-flex items-center gap-2 text-slate-200 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={autoGenVisuals}
                      onChange={(e) => setAutoGenVisuals(e.target.checked)}
                      className="accent-amber-500"
                    />
                    Genera tutte le visuali mancanti con FLUX
                  </label>
                </div>
              </div>
              )}

              {/* Card Stato Live & Risultati */}
              {(uploadingDoc || activeProgress) && (
                <div
                  className={`grimoire-card rounded-2xl p-4 space-y-3 text-xs border ${
                    activeProgress?.step === 'error'
                      ? 'border-rose-500/45 bg-rose-950/25'
                      : activeProgress?.step === 'done' && (activeProgress.fallbackChapters ?? 0) > 0
                        ? 'border-amber-500/50 bg-amber-950/25'
                        : activeProgress?.step === 'done'
                          ? 'border-emerald-500/45 bg-emerald-950/20'
                          : 'border-amber-500/35'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      {uploadingDoc || (activeProgress && !activeProgress.finished) ? (
                        <Loader2 className="h-4 w-4 animate-spin text-amber-400" />
                      ) : activeProgress?.step === 'done' && (activeProgress.fallbackChapters ?? 0) > 0 ? (
                        <Sparkles className="h-4 w-4 text-amber-400" />
                      ) : activeProgress?.step === 'done' ? (
                        <Check className="h-4 w-4 text-emerald-400" />
                      ) : (
                        <X className="h-4 w-4 text-rose-400" />
                      )}
                      <span className="font-display text-sm font-bold text-slate-100">
                        {uploadingDoc
                          ? 'Lettura file ed estrazione capitoli/mappe PDF...'
                          : activeProgress?.step === 'done' &&
                              activeProgress.fallbackChapters >= activeProgress.chaptersTotal
                            ? `Qwen non disponibile: bozza generica (${activeProgress.documentTitle})`
                            : activeProgress?.step === 'done' && (activeProgress.fallbackChapters ?? 0) > 0
                              ? `Preparazione parziale con bozza generica (${activeProgress.fallbackChapters}/${activeProgress.chaptersTotal} capitoli)`
                              : activeProgress?.step === 'done'
                                ? `Campagna pronta dal manuale: ${activeProgress.documentTitle}`
                                : activeProgress?.step === 'error'
                                  ? 'Preparazione automatica interrotta'
                                  : `${activeProgress?.documentTitle}`}
                      </span>
                    </div>
                    {activeProgress && (
                      <span className="text-[11px] font-semibold text-amber-300">
                        Capitoli {activeProgress.chaptersProcessed}/{activeProgress.chaptersTotal}
                        {activeProgress.totalDocumentChunks > activeProgress.chaptersTotal
                          ? ` (su ${activeProgress.totalDocumentChunks} totali nel manuale)`
                          : ''}{' '}
                        · {activeProgress.percent}%
                      </span>
                    )}
                  </div>

                  <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-900 border border-slate-800">
                    <div
                      className={`h-full transition-all duration-300 ${
                        activeProgress?.step === 'error'
                          ? 'bg-rose-500'
                          : activeProgress?.step === 'done' && (activeProgress.fallbackChapters ?? 0) > 0
                            ? 'bg-amber-500'
                            : activeProgress?.step === 'done'
                              ? 'bg-emerald-500'
                              : 'bg-gradient-to-r from-amber-500 to-sky-400'
                      }`}
                      style={{ width: `${uploadingDoc ? 8 : activeProgress?.percent ?? 0}%` }}
                    />
                  </div>

                  <div className="text-[11px] text-slate-300">
                    {uploadingDoc
                      ? 'Estrazione testo e immagini in corso...'
                      : activeProgress?.error || activeProgress?.currentLabel}
                  </div>

                  {activeProgress && (
                    <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2 pt-1">
                      {[
                        { label: 'Luoghi', val: activeProgress.totals.locations },
                        { label: 'PNG', val: activeProgress.totals.npcs },
                        { label: 'Correlazioni', val: activeProgress.totals.relations },
                        { label: 'Mostri', val: activeProgress.totals.monsters },
                        { label: 'Oggetti', val: activeProgress.totals.items },
                        { label: 'Scene', val: activeProgress.totals.sessionBeats },
                        { label: 'FLUX', val: activeProgress.totals.visualsGenerated },
                      ].map((stat) => (
                        <div
                          key={stat.label}
                          className="rounded-lg border border-slate-800 bg-slate-950/70 px-2.5 py-1.5 text-center"
                        >
                          <div className="text-sm font-bold text-amber-300">{stat.val}</div>
                          <div className="text-[10px] text-slate-400">{stat.label}</div>
                        </div>
                      ))}
                    </div>
                  )}

                  {activeProgress?.finished &&
                    activeProgress.step === 'done' &&
                    activeProgress.totalDocumentChunks > activeProgress.chaptersTotal && (
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-500/35 bg-amber-950/20 px-3 py-2 text-[11px] text-amber-200">
                        <span>
                          Analisi parziale: coperti <strong>{activeProgress.chaptersTotal}</strong> capitoli su{' '}
                          <strong>{activeProgress.totalDocumentChunks}</strong> del manuale (il resto è stato saltato).
                        </span>
                        <button
                          type="button"
                          onClick={() => void startAutoSetup(activeProgress.documentId, 'all')}
                          className="inline-flex items-center gap-1 rounded-md bg-amber-500 hover:bg-amber-400 px-2.5 py-1 font-bold text-slate-950 cursor-pointer"
                        >
                          <RefreshCw className="h-3 w-3" />
                          Analizza tutto il manuale ({activeProgress.totalDocumentChunks} cap.)
                        </button>
                      </div>
                    )}

                  {activeProgress?.finished && activeProgress.step === 'done' && (
                    <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-800/80">
                      <button
                        type="button"
                        onClick={() => setTab('beats')}
                        className="rounded-lg bg-amber-500/20 border border-amber-500/40 hover:bg-amber-500/30 px-3 py-1.5 font-semibold text-amber-200 cursor-pointer"
                      >
                        Vedi Scaletta ({snapshot.sessionPlanBeats.length})
                      </button>
                      <button
                        type="button"
                        onClick={() => setTab('bestiary')}
                        className="rounded-lg bg-rose-500/15 border border-rose-500/40 hover:bg-rose-500/25 px-3 py-1.5 font-semibold text-rose-200 cursor-pointer"
                      >
                        Vedi Bestiario ({snapshot.campaignMonsters.length})
                      </button>
                      <button
                        type="button"
                        onClick={() => setTab('items')}
                        className="rounded-lg bg-sky-500/15 border border-sky-500/40 hover:bg-sky-500/25 px-3 py-1.5 font-semibold text-sky-200 cursor-pointer"
                      >
                        Vedi Oggetti ({snapshot.campaignItems.length})
                      </button>
                      <button
                        type="button"
                        onClick={onClose}
                        className="ml-auto rounded-lg bg-emerald-600 hover:bg-emerald-500 px-4 py-1.5 font-bold text-white cursor-pointer"
                      >
                        Chiudi e Gioca
                      </button>
                    </div>
                  )}
                </div>
              )}

              {/* Lista compatta Manuali Caricati */}
              {snapshot.sourceDocuments.length > 0 && (
                <div className="grimoire-card rounded-xl p-3.5 space-y-2 text-xs">
                  <div className="flex items-center justify-between">
                    <h4 className="font-bold uppercase tracking-wider text-slate-300">
                      Manuali caricati ({snapshot.sourceDocuments.length})
                    </h4>
                    <span className="text-[11px] text-slate-400">
                      Puoi rilanciare l'importazione automatica o ispezionare i capitoli sotto
                    </span>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                    {snapshot.sourceDocuments.map((doc) => (
                      <div
                        key={doc.id}
                        className={`flex items-center justify-between gap-2 rounded-lg border px-3 py-2 ${
                          selectedDocId === doc.id
                            ? 'border-amber-500/60 bg-amber-500/10'
                            : 'border-slate-800 bg-slate-950/70'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => setSelectedDocId(doc.id)}
                          className="flex-1 text-left flex items-center gap-2 cursor-pointer min-w-0"
                        >
                          <FileText className="h-3.5 w-3.5 text-amber-400 shrink-0" />
                          <span className="truncate font-semibold text-slate-100">{doc.title}</span>
                          <span className="text-[10px] text-slate-400 shrink-0">
                            {doc.chunkCount} cap.
                            {doc.extractedImages && doc.extractedImages.length > 0
                              ? ` · ${doc.extractedImages.length} img`
                              : ''}
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={() => void startAutoSetup(doc.id)}
                          disabled={Boolean(activeProgress && !activeProgress.finished)}
                          className="inline-flex items-center gap-1 rounded border border-amber-500/40 bg-amber-500/15 hover:bg-amber-500/25 px-2 py-1 text-[11px] font-semibold text-amber-200 cursor-pointer disabled:opacity-50"
                          title="Rielabora automaticamente questo manuale"
                        >
                          <RefreshCw className="h-3 w-3" />
                          Rielabora auto
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            await fetch(`/api/prep/documents/${doc.id}`, { method: 'DELETE' });
                            if (selectedDocId === doc.id) setSelectedDocId(null);
                            onRefreshState();
                          }}
                          className="p-1 text-slate-500 hover:text-rose-400 cursor-pointer"
                          title="Elimina manuale"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Accordion Strumenti Avanzati */}
              <div className="rounded-xl border border-slate-800 bg-slate-950/50">
                <button
                  type="button"
                  onClick={() => setShowAdvanced((v) => !v)}
                  className="w-full flex items-center justify-between px-4 py-3 text-xs font-semibold text-slate-300 hover:text-amber-200 cursor-pointer"
                >
                  <span>Strumenti avanzati (singolo capitolo, traduzione testo, mappe PDF, appunti)</span>
                  {showAdvanced ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                </button>

                {showAdvanced && (
                  <div className="border-t border-slate-800 p-4 grid grid-cols-1 lg:grid-cols-12 gap-5">
                    <div className="lg:col-span-5 space-y-4">
                      <div className="grimoire-card rounded-xl p-4 space-y-2 text-xs">
                        <h3 className="font-bold uppercase tracking-wider text-amber-300">
                          Incolla Appunti / Capitolo Manuale
                        </h3>
                        <form onSubmit={(e) => void handleIngestPaste(e)} className="space-y-2 text-xs">
                    <input
                      value={pasteTitle}
                      onChange={(e) => setPasteTitle(e.target.value)}
                      placeholder="Oppure titolo estratto / appunti..."
                      className="w-full rounded-lg border border-slate-800 bg-slate-950 px-2.5 py-1.5 text-slate-100"
                    />
                    <textarea
                      rows={3}
                      value={pasteText}
                      onChange={(e) => setPasteText(e.target.value)}
                      placeholder="Incolla testo di un capitolo o note Obsidian..."
                      className="w-full rounded-lg border border-slate-800 bg-slate-950 p-2 text-slate-100"
                    />
                    <button
                      type="submit"
                      disabled={uploadingDoc || !pasteText.trim()}
                      className="w-full rounded-lg border border-slate-700 bg-slate-900 hover:border-amber-500/50 py-1.5 font-semibold text-slate-200 cursor-pointer disabled:opacity-50"
                    >
                      Indicizza Testo Incollato
                    </button>
                  </form>
                </div>

                {/* Libreria Documenti & Capitoli */}
                <div className="grimoire-card rounded-xl p-4 space-y-3 text-xs">
                  <h3 className="font-bold uppercase tracking-wider text-slate-300">
                    2. Scegli Capitolo ({snapshot.sourceDocuments.length} sorgenti)
                  </h3>
                  <div className="space-y-1.5">
                    {snapshot.sourceDocuments.map((doc) => (
                      <div
                        key={doc.id}
                        className={`flex items-center justify-between rounded-lg border px-3 py-2 ${
                          selectedDocId === doc.id
                            ? 'border-amber-500/60 bg-amber-500/10'
                            : 'border-slate-800 bg-slate-950/70'
                        }`}
                      >
                        <button
                          onClick={() => setSelectedDocId(doc.id)}
                          className="flex-1 text-left flex items-center gap-2 cursor-pointer min-w-0"
                        >
                          <FileText className="h-3.5 w-3.5 text-amber-400 shrink-0" />
                          <span className="truncate font-semibold text-slate-100">{doc.title}</span>
                          <span className="text-[10px] text-slate-400 shrink-0">{doc.chunkCount} sez.</span>
                        </button>
                        <button
                          onClick={async () => {
                            await fetch(`/api/prep/documents/${doc.id}`, { method: 'DELETE' });
                            if (selectedDocId === doc.id) setSelectedDocId(null);
                            onRefreshState();
                          }}
                          className="p-1 text-slate-500 hover:text-rose-400 cursor-pointer"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>

                  {chunks.length > 0 && (
                    <div className="space-y-2.5 pt-2 border-t border-slate-800">
                      <select
                        value={selectedChunkId ?? ''}
                        onChange={(e) => setSelectedChunkId(Number(e.target.value))}
                        className="w-full rounded-lg border border-slate-800 bg-slate-950 px-2.5 py-2 text-slate-100"
                      >
                        {chunks.map((ch) => (
                          <option key={ch.id} value={ch.id}>
                            {ch.chapterTitle} ({ch.content.length} car.){ch.translatedContent ? ` [${ch.translatedLanguage ?? 'Trad.'}]` : ''}
                          </option>
                        ))}
                      </select>

                      <div className="flex items-center gap-2">
                        <label className="text-[11px] text-slate-400 shrink-0">Lingua output:</label>
                        <select
                          value={targetLanguage}
                          onChange={(e) => setTargetLanguage(e.target.value)}
                          className="flex-1 rounded-lg border border-slate-800 bg-slate-950 px-2 py-1.5 text-slate-100"
                        >
                          <option value="Italiano">Italiano</option>
                          <option value="English">English</option>
                          <option value="Español">Español</option>
                          <option value="Français">Français</option>
                          <option value="Deutsch">Deutsch</option>
                        </select>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <button
                          onClick={() => void handleTranslateChunk()}
                          disabled={translating || extracting || !selectedChunkId}
                          className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-sky-500/40 bg-sky-500/15 hover:bg-sky-500/25 py-2.5 px-3 font-semibold text-sky-200 cursor-pointer disabled:opacity-50"
                        >
                          {translating ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Languages className="h-3.5 w-3.5" />}
                          Traduci Capitolo
                        </button>
                        <button
                          onClick={() => void handleExtract()}
                          disabled={extracting || translating || !selectedChunkId}
                          className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-amber-600 to-amber-500 hover:from-amber-500 hover:to-amber-400 py-2.5 px-3 font-bold text-slate-950 cursor-pointer disabled:opacity-50"
                        >
                          {extracting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
                          Analizza ({targetLanguage})
                        </button>
                      </div>

                      {selectedChunk && (
                        <div className="rounded-lg border border-slate-800 bg-slate-950/80 p-2.5 space-y-1.5">
                          <div className="flex items-center justify-between text-[11px]">
                            <span className="font-semibold text-slate-300">
                              Anteprima Capitolo
                              {selectedChunk.translatedContent ? ` (${showTranslated ? `Tradotto: ${selectedChunk.translatedLanguage}` : 'Originale'})` : ''}
                            </span>
                            {selectedChunk.translatedContent && (
                              <button
                                type="button"
                                onClick={() => setShowTranslated((v) => !v)}
                                className="rounded border border-slate-700 bg-slate-900 px-2 py-0.5 text-[10px] text-amber-300 hover:border-amber-500/50 cursor-pointer"
                              >
                                {showTranslated ? 'Mostra Originale' : 'Mostra Tradotto'}
                              </button>
                            )}
                          </div>
                          <div className="max-h-36 overflow-y-auto whitespace-pre-wrap text-[11px] leading-relaxed text-slate-300 pr-1">
                            {showTranslated && selectedChunk.translatedContent
                              ? selectedChunk.translatedContent
                              : selectedChunk.content}
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>

              {/* Anteprima Estrazione */}
              <div className="lg:col-span-7">
                {bundle ? (
                  <div className="grimoire-card rounded-xl p-4 space-y-4 text-xs">
                    <div className="flex items-center justify-between">
                      <h3 className="font-display text-sm font-bold text-amber-300">
                        Anteprima Estrazione AI (Modifica o Importa)
                      </h3>
                      <button
                        onClick={() => void handleCommitBundle()}
                        disabled={committing}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 px-4 py-2 font-bold text-white cursor-pointer disabled:opacity-50"
                      >
                        <Check className="h-4 w-4" />
                        {committing ? 'Importazione...' : 'Importa Tutto nel World Graph'}
                      </button>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-3 space-y-1.5">
                        <div className="font-bold text-sky-300">Luoghi ({bundle.locations.length})</div>
                        {bundle.locations.map((l, i) => (
                          <div key={i} className="flex justify-between gap-2 text-[11px] text-slate-300">
                            <span>• <strong>{l.name}</strong>: {l.description.slice(0, 70)}</span>
                            <button
                              onClick={() => setBundle({ ...bundle, locations: bundle.locations.filter((_, x) => x !== i) })}
                              className="text-slate-500 hover:text-rose-400 cursor-pointer"
                            >×</button>
                          </div>
                        ))}
                      </div>

                      <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-3 space-y-1.5">
                        <div className="font-bold text-emerald-300">NPC ({bundle.npcs.length})</div>
                        {bundle.npcs.map((n, i) => (
                          <div key={i} className="flex justify-between gap-2 text-[11px] text-slate-300">
                            <span>• <strong>{n.name}</strong> ({n.role})</span>
                            <button
                              onClick={() => setBundle({ ...bundle, npcs: bundle.npcs.filter((_, x) => x !== i) })}
                              className="text-slate-500 hover:text-rose-400 cursor-pointer"
                            >×</button>
                          </div>
                        ))}
                      </div>

                      <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-3 space-y-1.5">
                        <div className="font-bold text-rose-300">Mostri ({bundle.monsters.length})</div>
                        {bundle.monsters.map((m, i) => (
                          <div key={i} className="flex justify-between gap-2 text-[11px] text-slate-300">
                            <span>• <strong>{m.name}</strong> (CR {m.cr}, HP {m.hp}, CA {m.ac})</span>
                            <button
                              onClick={() => setBundle({ ...bundle, monsters: bundle.monsters.filter((_, x) => x !== i) })}
                              className="text-slate-500 hover:text-rose-400 cursor-pointer"
                            >×</button>
                          </div>
                        ))}
                      </div>

                      <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-3 space-y-1.5">
                        <div className="font-bold text-amber-300">Oggetti &amp; Indizi ({bundle.items.length})</div>
                        {bundle.items.map((it, i) => (
                          <div key={i} className="flex justify-between gap-2 text-[11px] text-slate-300">
                            <span>• <strong>{it.name}</strong> [{it.itemType}]</span>
                            <button
                              onClick={() => setBundle({ ...bundle, items: bundle.items.filter((_, x) => x !== i) })}
                              className="text-slate-500 hover:text-rose-400 cursor-pointer"
                            >×</button>
                          </div>
                        ))}
                      </div>

                      <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-3 space-y-1.5">
                        <div className="font-bold text-purple-300">Correlazioni ({bundle.relations.length})</div>
                        {bundle.relations.map((r, i) => (
                          <div key={i} className="flex justify-between gap-2 text-[11px] text-slate-300">
                            <span>• {r.sourceName} ↔ {r.targetName} ({r.relationType})</span>
                            <button
                              onClick={() => setBundle({ ...bundle, relations: bundle.relations.filter((_, x) => x !== i) })}
                              className="text-slate-500 hover:text-rose-400 cursor-pointer"
                            >×</button>
                          </div>
                        ))}
                      </div>

                      <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-3 space-y-1.5">
                        <div className="font-bold text-amber-200">Scaletta Scene ({bundle.sessionBeats.length})</div>
                        {bundle.sessionBeats.map((b, i) => (
                          <div key={i} className="flex justify-between gap-2 text-[11px] text-slate-300">
                            <span>• <strong>{b.title}</strong></span>
                            <button
                              onClick={() => setBundle({ ...bundle, sessionBeats: bundle.sessionBeats.filter((_, x) => x !== i) })}
                              className="text-slate-500 hover:text-rose-400 cursor-pointer"
                            >×</button>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="grimoire-card rounded-xl p-10 text-center text-xs text-slate-400 space-y-2">
                    <BookOpen className="h-8 w-8 text-amber-400/70 mx-auto" />
                    <div className="font-semibold text-slate-200">Nessuna estrazione attiva</div>
                    <p>Carica un PDF o testo Markdown a sinistra, seleziona un capitolo e clicca "Traduci Capitolo" o "Analizza".</p>
                  </div>
                )}

                {selectedDoc && selectedDoc.extractedImages && selectedDoc.extractedImages.length > 0 && (
                  <div className="grimoire-card rounded-xl p-4 space-y-3 mt-4 text-xs">
                    <div className="flex items-center justify-between">
                      <h3 className="font-display text-sm font-bold text-amber-300 flex items-center gap-1.5">
                        <MapIcon className="h-4 w-4" />
                        Immagini estratte dal PDF (assegnazione manuale) ({selectedDoc.extractedImages.length})
                      </h3>
                      <span className="text-[11px] text-slate-400">Usa solo se desideri applicarla a un luogo</span>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      {selectedDoc.extractedImages.map((img, idx) => {
                        const chosenLocId =
                          assignLocByImg[idx] ?? snapshot.locations[0]?.id ?? 0;
                        return (
                          <div
                            key={`${img.url}-${idx}`}
                            className="rounded-lg border border-slate-800 bg-slate-950/70 p-2.5 space-y-2"
                          >
                            <img
                              src={img.url}
                              alt={`PDF p.${img.page}`}
                              className="w-full h-36 object-contain rounded bg-black/50 border border-slate-800"
                            />
                            <div className="flex items-center justify-between text-[10px] text-slate-400">
                              <span>Pagina {img.page}</span>
                              <span>{img.width}×{img.height}</span>
                            </div>
                            {snapshot.locations.length > 0 && (
                              <div className="space-y-1.5">
                                <select
                                  value={chosenLocId}
                                  onChange={(e) =>
                                    setAssignLocByImg((prev) => ({
                                      ...prev,
                                      [idx]: Number(e.target.value),
                                    }))
                                  }
                                  className="w-full rounded border border-slate-800 bg-slate-900 px-2 py-1 text-[11px] text-slate-200"
                                >
                                  {snapshot.locations.map((loc) => (
                                    <option key={loc.id} value={loc.id}>
                                      {loc.name}
                                    </option>
                                  ))}
                                </select>
                                <div className="grid grid-cols-2 gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      void handleAssignExtractedImage(img.url, chosenLocId, 'map')
                                    }
                                    className="inline-flex items-center justify-center gap-1 rounded bg-amber-500/20 border border-amber-500/40 hover:bg-amber-500/30 px-2 py-1 text-[11px] font-semibold text-amber-200 cursor-pointer"
                                  >
                                    <MapIcon className="h-3 w-3" />
                                    Usa come Mappa
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      void handleAssignExtractedImage(img.url, chosenLocId, 'scene')
                                    }
                                    className="inline-flex items-center justify-center gap-1 rounded bg-sky-500/20 border border-sky-500/40 hover:bg-sky-500/30 px-2 py-1 text-[11px] font-semibold text-sky-200 cursor-pointer"
                                  >
                                    <ImageIcon className="h-3 w-3" />
                                    Usa come Scena
                                  </button>
                                </div>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* TAB 2: SCALETTA SERATA */}
          {tab === 'beats' && (
            <div className="space-y-4 text-xs">
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (!beatTitle.trim()) return;
                  await fetch(`/api/campaigns/${campaignId}/prep/beats`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                      title: beatTitle.trim(),
                      summary: beatSummary.trim(),
                      locationId: beatLocId ? Number(beatLocId) : null,
                      monsterNames: beatMonsters.split(',').map((s) => s.trim()).filter(Boolean),
                    }),
                  });
                  setBeatTitle('');
                  setBeatSummary('');
                  setBeatMonsters('');
                  onRefreshState();
                }}
                className="grimoire-card rounded-xl p-4 grid grid-cols-1 md:grid-cols-4 gap-2.5"
              >
                <input
                  value={beatTitle}
                  onChange={(e) => setBeatTitle(e.target.value)}
                  placeholder="Titolo scena (es. Agguato al Ponte)..."
                  className="rounded-lg border border-slate-800 bg-slate-950 px-2.5 py-2 text-slate-100"
                />
                <input
                  value={beatSummary}
                  onChange={(e) => setBeatSummary(e.target.value)}
                  placeholder="Cosa accade / note DM..."
                  className="rounded-lg border border-slate-800 bg-slate-950 px-2.5 py-2 text-slate-100"
                />
                <select
                  value={beatLocId}
                  onChange={(e) => setBeatLocId(e.target.value)}
                  className="rounded-lg border border-slate-800 bg-slate-950 px-2.5 py-2 text-slate-100"
                >
                  <option value="">Luogo collegato (opz.)...</option>
                  {snapshot.locations.map((l) => (
                    <option key={l.id} value={l.id}>{l.name}</option>
                  ))}
                </select>
                <div className="flex gap-2">
                  <input
                    value={beatMonsters}
                    onChange={(e) => setBeatMonsters(e.target.value)}
                    placeholder="Mostri (virgola)..."
                    className="flex-1 rounded-lg border border-slate-800 bg-slate-950 px-2.5 py-2 text-slate-100"
                  />
                  <button
                    type="submit"
                    className="rounded-lg bg-amber-500 hover:bg-amber-400 px-3 font-bold text-slate-950 cursor-pointer"
                  >
                    <Plus className="h-4 w-4" />
                  </button>
                </div>
              </form>

              <div className="space-y-2">
                {snapshot.sessionPlanBeats.map((b, idx) => (
                  <div
                    key={b.id}
                    className={`grimoire-card rounded-xl p-3.5 flex flex-wrap items-center justify-between gap-3 ${
                      b.status === 'active' ? 'border-amber-400/70 bg-amber-950/20' : ''
                    }`}
                  >
                    <div className="space-y-1 min-w-[240px] flex-1">
                      <div className="flex items-center gap-2">
                        <span className="font-mono-num text-[11px] text-amber-400">#{idx + 1}</span>
                        <span className="font-bold text-slate-100">{b.title}</span>
                        <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] uppercase text-slate-300">
                          {b.status}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-300">{b.summary}</p>
                      {b.monsterNames.length > 0 && (
                        <div className="text-[10px] text-rose-300">Mostri pronti: {b.monsterNames.join(', ')}</div>
                      )}
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        onClick={async () => {
                          await fetch(`/api/campaigns/${campaignId}/prep/beats/${b.id}/activate`, {
                            method: 'POST',
                          });
                          setStatusMsg(`Scena "${b.title}" attivata al tavolo con party e mostri.`);
                          onRefreshState();
                        }}
                        className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 px-3 py-1.5 font-semibold text-white cursor-pointer"
                      >
                        <Play className="h-3.5 w-3.5" /> Attiva al Tavolo
                      </button>
                      <button
                        onClick={async () => {
                          await fetch(`/api/prep/beats/${b.id}`, { method: 'DELETE' });
                          onRefreshState();
                        }}
                        className="p-1.5 text-slate-500 hover:text-rose-400 cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* TAB 3: BESTIARIO */}
          {tab === 'bestiary' && (
            <div className="space-y-4 text-xs">
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (!mName.trim()) return;
                  await fetch(`/api/campaigns/${campaignId}/prep/monsters`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                      name: mName.trim(),
                      cr: mCr,
                      hp: mHp,
                      ac: mAc,
                      attacks: mAttacks,
                    }),
                  });
                  setMName('');
                  setMAttacks('');
                  onRefreshState();
                }}
                className="grimoire-card rounded-xl p-4 flex flex-wrap items-center gap-2"
              >
                <input value={mName} onChange={(e) => setMName(e.target.value)} placeholder="Nome creatura..." className="w-40 rounded-lg border border-slate-800 bg-slate-950 px-2.5 py-1.5 text-slate-100" />
                <label className="flex items-center gap-1 text-[11px] text-slate-400">
                  <span>GS</span>
                  <input value={mCr} onChange={(e) => setMCr(e.target.value)} placeholder="GS" className="w-14 rounded-lg border border-slate-800 bg-slate-950 px-2 py-1.5 text-slate-100" />
                </label>
                <label className="flex items-center gap-1 text-[11px] text-slate-400">
                  <span>HP</span>
                  <input type="number" value={mHp} onChange={(e) => setMHp(Number(e.target.value))} placeholder="HP" className="w-16 rounded-lg border border-slate-800 bg-slate-950 px-2 py-1.5 text-slate-100" />
                </label>
                <label className="flex items-center gap-1 text-[11px] text-slate-400">
                  <span>CA</span>
                  <input type="number" value={mAc} onChange={(e) => setMAc(Number(e.target.value))} placeholder="CA" className="w-16 rounded-lg border border-slate-800 bg-slate-950 px-2 py-1.5 text-slate-100" />
                </label>
                <input value={mAttacks} onChange={(e) => setMAttacks(e.target.value)} placeholder="Attacchi e danni..." className="flex-1 min-w-[180px] rounded-lg border border-slate-800 bg-slate-950 px-2.5 py-1.5 text-slate-100" />
                <button type="submit" className="rounded-lg bg-rose-600 hover:bg-rose-500 px-3 py-1.5 font-semibold text-white cursor-pointer">
                  + Aggiungi Mostro
                </button>
              </form>

              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                {snapshot.campaignMonsters.map((m) => (
                  <div key={m.id} className="grimoire-card rounded-xl p-3.5 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => onInspectEntity?.({ kind: 'monster', data: m })}
                        className="flex items-center gap-2.5 min-w-0 text-left hover:opacity-90 cursor-pointer"
                        title="Vedi scheda e immagine creatura"
                      >
                        {m.imageUrl || m.fullBodyImageUrl ? (
                          <img
                            src={m.imageUrl || m.fullBodyImageUrl || ''}
                            alt={m.name}
                            className="h-10 w-10 rounded-lg object-cover border border-rose-500/40 shrink-0"
                          />
                        ) : (
                          <span className="h-10 w-10 rounded-lg bg-rose-950/50 border border-rose-500/30 flex items-center justify-center text-rose-300 shrink-0">
                            <Skull className="h-4 w-4" />
                          </span>
                        )}
                        <div className="min-w-0">
                          <div className="font-bold text-slate-100 truncate">{m.name}</div>
                          <div className="text-[11px] text-rose-300">GS {m.cr} • HP {m.hp} • CA {m.ac}</div>
                        </div>
                      </button>
                      <div className="flex items-center gap-1 shrink-0">
                        {onInspectEntity && (
                          <button
                            type="button"
                            onClick={() => onInspectEntity({ kind: 'monster', data: m })}
                            className="p-1 text-slate-400 hover:text-sky-300 cursor-pointer"
                            title="Scheda e Immagine"
                          >
                            <Eye className="h-3.5 w-3.5" />
                          </button>
                        )}
                        {onGenerateEntityVisual && (
                          <button
                            type="button"
                            disabled={generatingVisualKey === `monster-${m.id}-portrait`}
                            onClick={() => void onGenerateEntityVisual('monster', m.id, 'portrait')}
                            className="p-1 text-amber-300 hover:text-amber-200 cursor-pointer disabled:opacity-50"
                            title="Genera Ritratto FLUX"
                          >
                            {generatingVisualKey === `monster-${m.id}-portrait` ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <Wand2 className="h-3.5 w-3.5" />
                            )}
                          </button>
                        )}
                        <button
                          onClick={async () => {
                            await fetch(`/api/prep/monsters/${m.id}`, { method: 'DELETE' });
                            onRefreshState();
                          }}
                          className="p-1 text-slate-500 hover:text-rose-400 cursor-pointer"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                    {m.attacks && <p className="text-[11px] text-slate-300"><strong>Attacchi:</strong> {m.attacks}</p>}
                    {m.abilities && <p className="text-[11px] text-slate-400">{m.abilities}</p>}
                    <button
                      onClick={async () => {
                        await fetch(`/api/campaigns/${campaignId}/prep/monsters/${m.id}/spawn`, {
                          method: 'POST',
                          headers: { 'Content-Type': 'application/json' },
                          body: JSON.stringify({ hiddenFromPlayers: true }),
                        });
                        setStatusMsg(`"${m.name}" inserito sulla mappa attiva (nascosto ai giocatori).`);
                        onRefreshState();
                      }}
                      className="w-full rounded-lg border border-rose-500/40 bg-rose-950/30 hover:bg-rose-900/40 py-1.5 font-semibold text-rose-200 cursor-pointer"
                    >
                      Spawna su Mappa (Nascosto)
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* TAB 4: OGGETTI & LOOT */}
          {tab === 'items' && (
            <div className="space-y-4 text-xs">
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (!iName.trim()) return;
                  await fetch(`/api/campaigns/${campaignId}/prep/items`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                      name: iName.trim(),
                      itemType: iType,
                      rarity: iRarity,
                      description: iDesc,
                      dmSecret: iSecret,
                    }),
                  });
                  setIName('');
                  setIDesc('');
                  setISecret('');
                  onRefreshState();
                }}
                className="grimoire-card rounded-xl p-4 grid grid-cols-1 md:grid-cols-5 gap-2"
              >
                <input value={iName} onChange={(e) => setIName(e.target.value)} placeholder="Nome oggetto/indizio..." className="rounded-lg border border-slate-800 bg-slate-950 px-2.5 py-1.5 text-slate-100" />
                <select value={iType} onChange={(e) => setIType(e.target.value as CampaignItemType)} className="rounded-lg border border-slate-800 bg-slate-950 px-2 py-1.5 text-slate-100">
                  <option value="oggetto_magico">Oggetto Magico</option>
                  <option value="indizio">Indizio</option>
                  <option value="arma">Arma</option>
                  <option value="pozione">Pozione</option>
                  <option value="tesoro">Tesoro</option>
                </select>
                <input value={iRarity} onChange={(e) => setIRarity(e.target.value)} placeholder="Rarità" className="rounded-lg border border-slate-800 bg-slate-950 px-2.5 py-1.5 text-slate-100" />
                <input value={iDesc} onChange={(e) => setIDesc(e.target.value)} placeholder="Descrizione pubblica..." className="rounded-lg border border-slate-800 bg-slate-950 px-2.5 py-1.5 text-slate-100" />
                <div className="flex gap-1.5">
                  <input value={iSecret} onChange={(e) => setISecret(e.target.value)} placeholder="Segreto DM..." className="flex-1 rounded-lg border border-slate-800 bg-slate-950 px-2 py-1.5 text-slate-100" />
                  <button type="submit" className="rounded-lg bg-amber-500 hover:bg-amber-400 px-3 font-bold text-slate-950 cursor-pointer">
                    <Plus className="h-4 w-4" />
                  </button>
                </div>
              </form>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {snapshot.campaignItems.map((it) => {
                  const targetPcId = assignPcByItem[it.id] ?? snapshot.characters[0]?.id;
                  return (
                    <div key={it.id} className="grimoire-card rounded-xl p-3.5 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => onInspectEntity?.({ kind: 'item', data: it })}
                          className="flex items-center gap-2.5 min-w-0 text-left hover:opacity-90 cursor-pointer"
                          title="Vedi scheda e illustrazione oggetto"
                        >
                          {it.imageUrl ? (
                            <img
                              src={it.imageUrl}
                              alt={it.name}
                              className="h-10 w-10 rounded-lg object-cover border border-amber-500/40 shrink-0"
                            />
                          ) : (
                            <span className="h-10 w-10 rounded-lg bg-amber-500/10 border border-amber-500/30 flex items-center justify-center text-amber-300 shrink-0">
                              <Gift className="h-4 w-4" />
                            </span>
                          )}
                          <div className="min-w-0">
                            <div className="font-bold text-slate-100 truncate">{it.name}</div>
                            <div className="text-[10px] text-amber-300 uppercase">
                              {ITEM_TYPE_LABELS[it.itemType] ?? it.itemType} • {it.rarity} {it.revealedToPlayers ? '• Rivelato' : '• Segreto'}
                            </div>
                          </div>
                        </button>
                        <div className="flex items-center gap-1 shrink-0">
                          {onInspectEntity && (
                            <button
                              type="button"
                              onClick={() => onInspectEntity({ kind: 'item', data: it })}
                              className="p-1 text-slate-400 hover:text-sky-300 cursor-pointer"
                              title="Scheda e Immagine"
                            >
                              <Eye className="h-3.5 w-3.5" />
                            </button>
                          )}
                          {onGenerateEntityVisual && (
                            <button
                              type="button"
                              disabled={generatingVisualKey === `item-${it.id}-portrait`}
                              onClick={() => void onGenerateEntityVisual('item', it.id, 'portrait')}
                              className="p-1 text-amber-300 hover:text-amber-200 cursor-pointer disabled:opacity-50"
                              title="Genera Illustrazione FLUX"
                            >
                              {generatingVisualKey === `item-${it.id}-portrait` ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              ) : (
                                <Wand2 className="h-3.5 w-3.5" />
                              )}
                            </button>
                          )}
                          <button
                            onClick={async () => {
                              await fetch(`/api/prep/items/${it.id}`, { method: 'DELETE' });
                              onRefreshState();
                            }}
                            className="p-1 text-slate-500 hover:text-rose-400 cursor-pointer"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                      <p className="text-[11px] text-slate-300">{it.description}</p>
                      {it.dmSecret && (
                        <div className="rounded bg-amber-950/30 border border-amber-500/25 px-2 py-1 text-[10px] text-amber-200">
                          <strong>Segreto DM:</strong> {it.dmSecret}
                        </div>
                      )}
                      <div className="flex items-center gap-1.5 pt-1">
                        <select
                          value={targetPcId ?? ''}
                          onChange={(e) =>
                            setAssignPcByItem((p) => ({ ...p, [it.id]: Number(e.target.value) }))
                          }
                          className="flex-1 rounded-lg border border-slate-800 bg-slate-950 px-2 py-1 text-[11px] text-slate-200"
                        >
                          {snapshot.characters.map((pc) => (
                            <option key={pc.id} value={pc.id}>{pc.name}</option>
                          ))}
                        </select>
                        <button
                          onClick={async () => {
                            if (!targetPcId) return;
                            await fetch(`/api/prep/items/${it.id}/assign`, {
                              method: 'POST',
                              headers: { 'Content-Type': 'application/json' },
                              body: JSON.stringify({ characterId: targetPcId }),
                            });
                            onRefreshState();
                          }}
                          className="rounded-lg bg-sky-600 hover:bg-sky-500 px-2.5 py-1 text-[11px] font-semibold text-white cursor-pointer"
                        >
                          Assegna
                        </button>
                        {!it.revealedToPlayers && (
                          <button
                            onClick={async () => {
                              await fetch(`/api/prep/items/${it.id}/reveal`, { method: 'POST' });
                              onRefreshState();
                            }}
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] text-amber-200 cursor-pointer"
                          >
                            <Eye className="h-3 w-3" /> Rivela
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* TAB 5: PRE-GENERAZIONE FLUX */}
          {tab === 'batch' && (
            <div className="max-w-xl mx-auto grimoire-card rounded-2xl p-6 space-y-4 text-xs">
              <h3 className="font-display text-base font-bold text-amber-200">
                Pre-Generazione Visiva su GPU node RTX 4090
              </h3>
              <p className="text-slate-300 leading-relaxed">
                Genera in sequenza tutte le illustrazioni mancanti (o ancora salvate come placeholder SVG) prima che inizi la sessione.
              </p>

              <label className="flex items-center justify-between rounded-xl border border-amber-500/35 bg-amber-950/20 px-3 py-2.5 cursor-pointer">
                <span className="flex items-center gap-2 text-amber-200 font-semibold">
                  <input
                    type="checkbox"
                    checked={regeneratePlaceholders}
                    onChange={(e) => setRegeneratePlaceholders(e.target.checked)}
                    className="accent-amber-500"
                  />
                  Includi e rigenera anche i placeholder SVG
                </span>
                <span className="text-[10px] text-amber-300/80 uppercase">Consigliato</span>
              </label>

              <div className="space-y-2">
                <label className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-950/70 p-3 cursor-pointer">
                  <span className="flex items-center gap-2 text-slate-200">
                    <input type="checkbox" checked={incScenes} onChange={(e) => setIncScenes(e.target.checked)} className="accent-amber-500" />
                    Scenari mancanti
                  </span>
                  <span className="font-mono-num text-amber-300">{missingScenes}</span>
                </label>
                <label className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-950/70 p-3 cursor-pointer">
                  <span className="flex items-center gap-2 text-slate-200">
                    <input type="checkbox" checked={incMaps} onChange={(e) => setIncMaps(e.target.checked)} className="accent-amber-500" />
                    Mappe Tattiche 2D mancanti
                  </span>
                  <span className="font-mono-num text-sky-300">{missingMaps}</span>
                </label>
                <label className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-950/70 p-3 cursor-pointer">
                  <span className="flex items-center gap-2 text-slate-200">
                    <input type="checkbox" checked={incPortraits} onChange={(e) => setIncPortraits(e.target.checked)} className="accent-amber-500" />
                    Ritratti PG &amp; NPC mancanti
                  </span>
                  <span className="font-mono-num text-emerald-300">{missingPortraits}</span>
                </label>
                <label className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-950/70 p-3 cursor-pointer">
                  <span className="flex items-center gap-2 text-slate-200">
                    <input type="checkbox" checked={incMonsters} onChange={(e) => setIncMonsters(e.target.checked)} className="accent-amber-500" />
                    Ritratti Bestiario / Mostri mancanti
                  </span>
                  <span className="font-mono-num text-rose-300">{missingMonsters}</span>
                </label>
                <label className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-950/70 p-3 cursor-pointer">
                  <span className="flex items-center gap-2 text-slate-200">
                    <input type="checkbox" checked={incItems} onChange={(e) => setIncItems(e.target.checked)} className="accent-amber-500" />
                    Illustrazioni Oggetti &amp; Loot mancanti
                  </span>
                  <span className="font-mono-num text-violet-300">{missingItems}</span>
                </label>
                <label className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-950/70 p-3 cursor-pointer">
                  <span className="flex items-center gap-2 text-slate-200">
                    <input type="checkbox" checked={incStandees} onChange={(e) => setIncStandees(e.target.checked)} className="accent-amber-500" />
                    Figure Intere (Standee per Scena) PG, NPC &amp; Mostri
                  </span>
                  <span className="font-mono-num text-cyan-300">{missingStandees}</span>
                </label>
              </div>

              {batchProgress && batchProgress.total > 0 && (
                <div className="space-y-1.5 pt-2">
                  <div className="flex justify-between text-[11px] text-amber-300">
                    <span>{batchProgress.currentLabel}</span>
                    <span className="font-mono-num">{batchProgress.done}/{batchProgress.total}</span>
                  </div>
                  <div className="h-2 w-full rounded-full bg-slate-900 overflow-hidden">
                    <div
                      className="h-full bg-amber-500 transition-all"
                      style={{ width: `${Math.round((batchProgress.done / batchProgress.total) * 100)}%` }}
                    />
                  </div>
                </div>
              )}

              <button
                onClick={async () => {
                  setRunningBatch(true);
                  try {
                    const res = await fetch(`/api/campaigns/${campaignId}/prep/batch-visuals`, {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({
                        includeScenes: incScenes,
                        includeMaps: incMaps,
                        includePortraits: incPortraits,
                        includeMonsters: incMonsters,
                        includeItems: incItems,
                        includeStandees: incStandees,
                        regeneratePlaceholders,
                      }),
                    });
                    if (res.ok) {
                      const out = (await res.json()) as { generated: number; fallbackCount?: number };
                      const warn =
                        out.fallbackCount && out.fallbackCount > 0
                          ? ` (${out.fallbackCount} salvati come SVG di ripiego: controlla FLUX su GPU node)`
                          : '';
                      setStatusMsg(`Batch FLUX completato: ${out.generated} asset elaborati.${warn}`);
                      onRefreshState();
                    }
                  } finally {
                    setRunningBatch(false);
                  }
                }}
                disabled={runningBatch || totalSelectedMissing === 0}
                className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-amber-600 to-rose-600 hover:from-amber-500 hover:to-rose-500 py-3 font-bold text-white cursor-pointer disabled:opacity-50"
              >
                {runningBatch ? <Loader2 className="h-4 w-4 animate-spin" /> : totalSelectedMissing === 0 ? <Check className="h-4 w-4 text-emerald-300" /> : <Flame className="h-4 w-4" />}
                {runningBatch
                  ? 'Generazione Batch in corso...'
                  : totalSelectedMissing === 0
                    ? 'Tutti gli asset selezionati sono già generati ✓'
                    : `Avvia Batch su GPU node 4090 (${totalSelectedMissing} asset)`}
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
