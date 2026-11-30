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
import { translate, useI18n, type Lang, type TKey } from '../i18n';
import type { InspectTarget } from './EntityInspectModal';

interface PrepStudioModalProps {
  snapshot: CampaignSnapshot;
  batchProgress: { done: number; total: number; currentLabel: string; finished: boolean; waitingSeconds?: number } | null;
  autoProgress: PrepAutoProgress | null;
  /** Set while a Prep Studio job is waiting because another program is using the GPU (ms waited so far). */
  gpuWaitMs?: number | null;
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

/** Display labels for the stored item type ids. */
const ITEM_TYPE_LABEL_KEYS: Record<CampaignItemType, TKey> = {
  arma: 'prepStudio.itemTypeArma',
  armatura: 'prepStudio.itemTypeArmatura',
  pozione: 'prepStudio.itemTypePozione',
  oggetto_magico: 'prepStudio.itemTypeOggettoMagico',
  indizio: 'prepStudio.itemTypeIndizio',
  tesoro: 'prepStudio.itemTypeTesoro',
};

export const PrepStudioModal: React.FC<PrepStudioModalProps> = ({
  snapshot,
  batchProgress,
  autoProgress,
  gpuWaitMs = null,
  generatingVisualKey,
  onInspectEntity,
  onGenerateEntityVisual,
  onClearAutoProgress,
  onClose,
  onRefreshState,
}) => {
  const { t } = useI18n();
  // Defaults written into game data follow the campaign language.
  const campaignLang: Lang = snapshot.campaign.language === 'en' ? 'en' : 'it';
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
  const [targetLanguage, setTargetLanguage] = useState(campaignLang === 'en' ? 'English' : 'Italiano');
  const [showTranslated, setShowTranslated] = useState(true);
  const [assignLocByImg, setAssignLocByImg] = useState<Record<number, number>>({});
  const [bundle, setBundle] = useState<PrepExtractionBundle | null>(null);
  const [committing, setCommitting] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{ text: string; error: boolean } | null>(null);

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
  const [iRarity, setIRarity] = useState(() => translate(campaignLang, 'prepStudio.defaultRarity'));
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
      setStatusMsg({
        text: t('prepStudio.autoSetupError', {
          detail: detail || t('prepStudio.httpStatus', { status: res.status }),
        }),
        error: true,
      });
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
          const imgNote = imgCount > 0 ? t('prepStudio.uploadedImagesNote', { count: imgCount }) : '';
          setStatusMsg({
            text: t('prepStudio.uploaded', {
              title: data.document.title,
              count: data.document.chunkCount,
              imgNote,
            }),
            error: false,
          });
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
        setStatusMsg({
          text: t('prepStudio.uploadError', {
            detail: detail || t('prepStudio.httpStatus', { status: res.status }),
          }),
          error: true,
        });
      }
    } catch (err) {
      setStatusMsg({
        text: t('prepStudio.uploadNetworkError', {
          detail: err instanceof Error ? err.message : t('prepStudio.connectionLost'),
        }),
        error: true,
      });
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
          title: pasteTitle.trim() || translate(campaignLang, 'prepStudio.defaultPasteTitle'),
          text: pasteText.trim(),
        }),
      });
      if (res.ok) {
        const data = (await res.json()) as { document: { id: number; title: string; chunkCount: number } };
        setSelectedDocId(data.document.id);
        setPasteTitle('');
        setPasteText('');
        setStatusMsg({
          text: t('prepStudio.indexed', { title: data.document.title, count: data.document.chunkCount }),
          error: false,
        });
        onRefreshState();
      }
    } finally {
      setUploadingDoc(false);
    }
  };

  const [cancellingBatch, setCancellingBatch] = useState(false);
  const handleCancelBatch = async () => {
    setCancellingBatch(true);
    try {
      const res = await fetch(`/api/campaigns/${campaignId}/prep/cancel`, { method: 'POST' });
      if (!res.ok) setStatusMsg({ text: t('prepStudio.cancelError'), error: true });
    } catch {
      setStatusMsg({ text: t('prepStudio.cancelError'), error: true });
    } finally {
      setCancellingBatch(false);
    }
  };

  const formatWait = (ms: number) => {
    const total = Math.max(0, Math.round(ms / 1000));
    const min = Math.floor(total / 60);
    const sec = total % 60;
    return min > 0 ? `${min} min ${String(sec).padStart(2, '0')} s` : `${sec} s`;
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
          setStatusMsg({ text: t('prepStudio.extractFallback'), error: false });
        }
      } else {
        const err = (await res.json().catch(() => null)) as { error?: string } | null;
        setStatusMsg({ text: res.status === 503 || res.status === 409 ? err?.error || t('prepStudio.extractError') : t('prepStudio.extractError'), error: true });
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
        setStatusMsg({
          text: data.usedFallback
            ? t('prepStudio.translateFallback', { language: targetLanguage })
            : t('prepStudio.translateDone', { language: targetLanguage }),
          error: false,
        });
      } else {
        const err = (await res.json().catch(() => null)) as { error?: string } | null;
        setStatusMsg({ text: res.status === 503 || res.status === 409 ? err?.error || t('prepStudio.translateError') : t('prepStudio.translateError'), error: true });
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
      const locName = snapshot.locations.find((l) => l.id === locId)?.name ?? t('prepStudio.locationFallback', { id: locId });
      setStatusMsg({
        text: t('prepStudio.imageAssigned', {
          target: target === 'map' ? t('prepStudio.targetMap') : t('prepStudio.targetScene'),
          location: locName,
        }),
        error: false,
      });
      onRefreshState();
    } else {
      setStatusMsg({ text: t('prepStudio.imageAssignError'), error: true });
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
        setStatusMsg({
          text: t('prepStudio.imported', {
            locations: c.locations,
            npcs: c.npcs,
            relations: c.relations,
            monsters: c.monsters,
            items: c.items,
            sessionBeats: c.sessionBeats,
          }),
          error: false,
        });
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
    <div className="sheet-overlay fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-md p-4">
      <div className="sheet-panel sheet-fixed-h grimoire-panel w-full max-w-6xl h-[90dvh] flex flex-col rounded-2xl border border-amber-500/35 shadow-2xl overflow-hidden animate-fade-slide">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <Wand2 className="h-5 w-5 text-amber-400" />
            <div>
              <h2 className="font-display text-base font-bold text-amber-200">
                {t('prepStudio.title')}
              </h2>
              <p className="text-[11px] text-slate-400">
                {t('prepStudio.subtitle')}
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-white cursor-pointer pointer-coarse:min-h-11 pointer-coarse:min-w-11 pointer-coarse:flex pointer-coarse:items-center pointer-coarse:justify-center max-sm:min-h-11 max-sm:min-w-11 max-sm:flex max-sm:items-center max-sm:justify-center" aria-label={t('common.close')}
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Navigation Tabs */}
        <div className="grid grid-cols-5 border-b border-slate-800 text-xs font-semibold bg-slate-950/60">
          {[
            { id: 'book', label: t('prepStudio.tabBook'), icon: BookOpen },
            { id: 'beats', label: t('prepStudio.tabBeats', { count: snapshot.sessionPlanBeats.length }), icon: Layers },
            { id: 'bestiary', label: t('prepStudio.tabBestiary', { count: snapshot.campaignMonsters.length }), icon: Skull },
            { id: 'items', label: t('prepStudio.tabItems', { count: snapshot.campaignItems.length }), icon: Gift },
            { id: 'batch', label: t('prepStudio.tabBatch'), icon: Flame },
          ].map((tabDef) => {
            const Icon = tabDef.icon;
            const active = tab === tabDef.id;
            return (
              <button
                key={tabDef.id}
                onClick={() => setTab(tabDef.id as typeof tab)}
                className={`flex items-center justify-center gap-1.5 py-3 border-b-2 transition cursor-pointer ${
                  active
                    ? 'border-amber-400 text-amber-300 bg-slate-900/70'
                    : 'border-transparent text-slate-400 hover:text-slate-200'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                <span className="truncate">{tabDef.label}</span>
              </button>
            );
          })}
        </div>

        {statusMsg && (
          <div
            className={`border-b px-5 py-2 text-xs flex items-center justify-between ${
              statusMsg.error
                ? 'border-rose-500/40 bg-rose-950/40 text-rose-200'
                : 'border-emerald-500/30 bg-emerald-950/30 text-emerald-200'
            }`}
          >
            <span>{statusMsg.text}</span>
            <button
              onClick={() => setStatusMsg(null)}
              className={`${statusMsg.error ? 'text-rose-400' : 'text-emerald-400'} hover:text-white cursor-pointer`}
            >
              ×
            </button>
          </div>
        )}

        {gpuWaitMs !== null && (
          <div className="border-b border-orange-500/40 bg-orange-950/30 px-5 py-2 text-xs text-orange-200 flex items-center justify-between gap-3">
            <span className="flex items-center gap-2">
              <Loader2 className="h-3.5 w-3.5 animate-spin text-orange-300" />
              <span>
                {t('prepStudio.gpuWaiting', { elapsed: formatWait(gpuWaitMs) })}{' '}
                <span className="text-orange-300/80">{t('prepStudio.gpuWaitingHint')}</span>
              </span>
            </span>
            <button
              type="button"
              onClick={() => void handleCancelBatch()}
              disabled={cancellingBatch}
              title={t('prepStudio.cancelBatchTitle')}
              className="shrink-0 rounded-lg border border-orange-500/50 px-2.5 py-1 font-semibold text-orange-200 hover:bg-orange-500/15 cursor-pointer disabled:opacity-50"
            >
              {t('prepStudio.cancelBatch')}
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
                      {t('prepStudio.manualsInCampaign', { count: snapshot.sourceDocuments.length })}
                    </span>
                    <span className="text-[11px] text-slate-400 hidden sm:inline">
                      {t('prepStudio.manualsInCampaignHint')}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowUploadBox((v) => !v)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/15 hover:bg-amber-500/25 px-3 py-1 font-semibold text-amber-200 cursor-pointer"
                  >
                    <Upload className="h-3.5 w-3.5" />
                    {showUploadBox ? t('prepStudio.hideUpload') : t('prepStudio.uploadAnother')}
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
                  {t('prepStudio.dropzoneTitle')}
                </h3>
                <p className="mt-1 text-xs text-slate-400 max-w-2xl mx-auto">
                  {t('prepStudio.dropzoneHint')}
                </p>

                <div className="mt-4 flex flex-wrap items-center justify-center gap-3">
                  <label className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-amber-500 to-amber-400 hover:from-amber-400 hover:to-amber-300 px-5 py-2.5 text-xs font-bold text-slate-950 shadow-lg cursor-pointer">
                    {uploadingDoc ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
                    {uploadingDoc ? t('prepStudio.uploading') : t('prepStudio.chooseManual')}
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
                    <span className="text-slate-400">{t('prepStudio.campaignLanguage')}</span>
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
                    <span className="text-slate-400">{t('prepStudio.coverage')}</span>
                    <select
                      value={chapterCoverage}
                      onChange={(e) => setChapterCoverage(e.target.value as '5' | '12' | 'all')}
                      className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 text-slate-100"
                    >
                      <option value="5">{t('prepStudio.coverageFast')}</option>
                      <option value="12">{t('prepStudio.coverageExtended')}</option>
                      <option value="all">{t('prepStudio.coverageAll')}</option>
                    </select>
                  </label>

                  <label className="inline-flex items-center gap-2 text-slate-200 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={autoPrepare}
                      onChange={(e) => setAutoPrepare(e.target.checked)}
                      className="accent-amber-500"
                    />
                    {t('prepStudio.autoPrepare')}
                  </label>

                  <label className="inline-flex items-center gap-2 text-slate-200 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={autoGenVisuals}
                      onChange={(e) => setAutoGenVisuals(e.target.checked)}
                      className="accent-amber-500"
                    />
                    {t('prepStudio.autoGenVisuals')}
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
                          ? t('prepStudio.readingFile')
                          : activeProgress?.step === 'done' &&
                              activeProgress.fallbackChapters >= activeProgress.chaptersTotal
                            ? t('prepStudio.qwenUnavailableDraft', { title: activeProgress.documentTitle })
                            : activeProgress?.step === 'done' && (activeProgress.fallbackChapters ?? 0) > 0
                              ? t('prepStudio.partialDraft', {
                                  fallback: activeProgress.fallbackChapters,
                                  total: activeProgress.chaptersTotal,
                                })
                              : activeProgress?.step === 'done'
                                ? t('prepStudio.campaignReady', { title: activeProgress.documentTitle })
                                : activeProgress?.step === 'error'
                                  ? t('prepStudio.autoSetupStopped')
                                  : `${activeProgress?.documentTitle}`}
                      </span>
                    </div>
                    {activeProgress && !activeProgress.finished && (
                      <button
                        type="button"
                        onClick={() => void handleCancelBatch()}
                        disabled={cancellingBatch}
                        title={t('prepStudio.cancelBatchTitle')}
                        className="rounded-lg border border-slate-700 px-2 py-0.5 text-[11px] text-slate-300 hover:border-rose-500/60 hover:text-rose-200 cursor-pointer disabled:opacity-50"
                      >
                        {t('prepStudio.cancelBatch')}
                      </button>
                    )}
                    {activeProgress && (
                      <span className="text-[11px] font-semibold text-amber-300">
                        {t('prepStudio.chaptersProgress', {
                          processed: activeProgress.chaptersProcessed,
                          total: activeProgress.chaptersTotal,
                        })}
                        {activeProgress.totalDocumentChunks > activeProgress.chaptersTotal
                          ? t('prepStudio.chaptersOfTotal', { count: activeProgress.totalDocumentChunks })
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
                      ? t('prepStudio.extractingTextImages')
                      : activeProgress?.error || activeProgress?.currentLabel}
                  </div>

                  {activeProgress && (
                    <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2 pt-1">
                      {[
                        { id: 'locations', label: t('prepStudio.statLocations'), val: activeProgress.totals.locations },
                        { id: 'npcs', label: t('prepStudio.statNpcs'), val: activeProgress.totals.npcs },
                        { id: 'relations', label: t('prepStudio.statRelations'), val: activeProgress.totals.relations },
                        { id: 'monsters', label: t('prepStudio.statMonsters'), val: activeProgress.totals.monsters },
                        { id: 'items', label: t('prepStudio.statItems'), val: activeProgress.totals.items },
                        { id: 'scenes', label: t('prepStudio.statScenes'), val: activeProgress.totals.sessionBeats },
                        { id: 'flux', label: t('prepStudio.statFlux'), val: activeProgress.totals.visualsGenerated },
                      ].map((stat) => (
                        <div
                          key={stat.id}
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
                          {t('prepStudio.partialAnalysisBefore')}<strong>{activeProgress.chaptersTotal}</strong>
                          {t('prepStudio.partialAnalysisMiddle')}{' '}
                          <strong>{activeProgress.totalDocumentChunks}</strong>
                          {t('prepStudio.partialAnalysisAfter')}
                        </span>
                        <button
                          type="button"
                          onClick={() => void startAutoSetup(activeProgress.documentId, 'all')}
                          className="inline-flex items-center gap-1 rounded-md bg-amber-500 hover:bg-amber-400 px-2.5 py-1 font-bold text-slate-950 cursor-pointer"
                        >
                          <RefreshCw className="h-3 w-3" />
                          {t('prepStudio.analyzeWholeManual', { count: activeProgress.totalDocumentChunks })}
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
                        {t('prepStudio.viewBeats', { count: snapshot.sessionPlanBeats.length })}
                      </button>
                      <button
                        type="button"
                        onClick={() => setTab('bestiary')}
                        className="rounded-lg bg-rose-500/15 border border-rose-500/40 hover:bg-rose-500/25 px-3 py-1.5 font-semibold text-rose-200 cursor-pointer"
                      >
                        {t('prepStudio.viewBestiary', { count: snapshot.campaignMonsters.length })}
                      </button>
                      <button
                        type="button"
                        onClick={() => setTab('items')}
                        className="rounded-lg bg-sky-500/15 border border-sky-500/40 hover:bg-sky-500/25 px-3 py-1.5 font-semibold text-sky-200 cursor-pointer"
                      >
                        {t('prepStudio.viewItems', { count: snapshot.campaignItems.length })}
                      </button>
                      <button
                        type="button"
                        onClick={onClose}
                        className="ml-auto rounded-lg bg-emerald-600 hover:bg-emerald-500 px-4 py-1.5 font-bold text-white cursor-pointer"
                      >
                        {t('prepStudio.closeAndPlay')}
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
                      {t('prepStudio.uploadedManuals', { count: snapshot.sourceDocuments.length })}
                    </h4>
                    <span className="text-[11px] text-slate-400">
                      {t('prepStudio.uploadedManualsHint')}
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
                            {t('prepStudio.chaptersShort', { count: doc.chunkCount })}
                            {doc.extractedImages && doc.extractedImages.length > 0
                              ? t('prepStudio.imagesShort', { count: doc.extractedImages.length })
                              : ''}
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={() => void startAutoSetup(doc.id)}
                          disabled={Boolean(activeProgress && !activeProgress.finished)}
                          className="inline-flex items-center gap-1 rounded border border-amber-500/40 bg-amber-500/15 hover:bg-amber-500/25 px-2 py-1 text-[11px] font-semibold text-amber-200 cursor-pointer disabled:opacity-50"
                          title={t('prepStudio.reprocessTitle')}
                        >
                          <RefreshCw className="h-3 w-3" />
                          {t('prepStudio.reprocess')}
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            await fetch(`/api/prep/documents/${doc.id}`, { method: 'DELETE' });
                            if (selectedDocId === doc.id) setSelectedDocId(null);
                            onRefreshState();
                          }}
                          className="p-1 text-slate-500 hover:text-rose-400 cursor-pointer"
                          title={t('prepStudio.deleteManual')}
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
                  <span>{t('prepStudio.advancedTools')}</span>
                  {showAdvanced ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                </button>

                {showAdvanced && (
                  <div className="border-t border-slate-800 p-4 grid grid-cols-1 lg:grid-cols-12 gap-5">
                    <div className="lg:col-span-5 space-y-4">
                      <div className="grimoire-card rounded-xl p-4 space-y-2 text-xs">
                        <h3 className="font-bold uppercase tracking-wider text-amber-300">
                          {t('prepStudio.pasteNotesTitle')}
                        </h3>
                        <form onSubmit={(e) => void handleIngestPaste(e)} className="space-y-2 text-xs">
                    <input
                      value={pasteTitle}
                      onChange={(e) => setPasteTitle(e.target.value)}
                      placeholder={t('prepStudio.pasteTitlePlaceholder')}
                      className="w-full rounded-lg border border-slate-800 bg-slate-950 px-2.5 py-1.5 text-slate-100"
                    />
                    <textarea
                      rows={3}
                      value={pasteText}
                      onChange={(e) => setPasteText(e.target.value)}
                      placeholder={t('prepStudio.pasteTextPlaceholder')}
                      className="w-full rounded-lg border border-slate-800 bg-slate-950 p-2 text-slate-100"
                    />
                    <button
                      type="submit"
                      disabled={uploadingDoc || !pasteText.trim()}
                      className="w-full rounded-lg border border-slate-700 bg-slate-900 hover:border-amber-500/50 py-1.5 font-semibold text-slate-200 cursor-pointer disabled:opacity-50"
                    >
                      {t('prepStudio.indexPasted')}
                    </button>
                  </form>
                </div>

                {/* Libreria Documenti & Capitoli */}
                <div className="grimoire-card rounded-xl p-4 space-y-3 text-xs">
                  <h3 className="font-bold uppercase tracking-wider text-slate-300">
                    {t('prepStudio.chooseChapter', { count: snapshot.sourceDocuments.length })}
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
                          <span className="text-[10px] text-slate-400 shrink-0">{t('prepStudio.sectionsShort', { count: doc.chunkCount })}</span>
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
                            {ch.chapterTitle} {t('prepStudio.charsShort', { count: ch.content.length })}
                            {ch.translatedContent ? ` [${ch.translatedLanguage ?? t('prepStudio.translatedShort')}]` : ''}
                          </option>
                        ))}
                      </select>

                      <div className="flex items-center gap-2">
                        <label className="text-[11px] text-slate-400 shrink-0">{t('prepStudio.outputLanguage')}</label>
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
                          {t('prepStudio.translateChapter')}
                        </button>
                        <button
                          onClick={() => void handleExtract()}
                          disabled={extracting || translating || !selectedChunkId}
                          className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-amber-600 to-amber-500 hover:from-amber-500 hover:to-amber-400 py-2.5 px-3 font-bold text-slate-950 cursor-pointer disabled:opacity-50"
                        >
                          {extracting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
                          {t('prepStudio.analyze', { language: targetLanguage })}
                        </button>
                      </div>

                      {selectedChunk && (
                        <div className="rounded-lg border border-slate-800 bg-slate-950/80 p-2.5 space-y-1.5">
                          <div className="flex items-center justify-between text-[11px]">
                            <span className="font-semibold text-slate-300">
                              {t('prepStudio.chapterPreview')}
                              {selectedChunk.translatedContent
                                ? ` (${showTranslated ? t('prepStudio.translatedLabel', { language: selectedChunk.translatedLanguage ?? '' }) : t('prepStudio.original')})`
                                : ''}
                            </span>
                            {selectedChunk.translatedContent && (
                              <button
                                type="button"
                                onClick={() => setShowTranslated((v) => !v)}
                                className="rounded border border-slate-700 bg-slate-900 px-2 py-0.5 text-[10px] text-amber-300 hover:border-amber-500/50 cursor-pointer"
                              >
                                {showTranslated ? t('prepStudio.showOriginal') : t('prepStudio.showTranslated')}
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
                        {t('prepStudio.extractionPreview')}
                      </h3>
                      <button
                        onClick={() => void handleCommitBundle()}
                        disabled={committing}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 px-4 py-2 font-bold text-white cursor-pointer disabled:opacity-50"
                      >
                        <Check className="h-4 w-4" />
                        {committing ? t('prepStudio.importing') : t('prepStudio.importAll')}
                      </button>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-3 space-y-1.5">
                        <div className="font-bold text-sky-300">{t('prepStudio.bundleLocations', { count: bundle.locations.length })}</div>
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
                        <div className="font-bold text-emerald-300">{t('prepStudio.bundleNpcs', { count: bundle.npcs.length })}</div>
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
                        <div className="font-bold text-rose-300">{t('prepStudio.bundleMonsters', { count: bundle.monsters.length })}</div>
                        {bundle.monsters.map((m, i) => (
                          <div key={i} className="flex justify-between gap-2 text-[11px] text-slate-300">
                            <span>• <strong>{m.name}</strong> {t('prepStudio.bundleMonsterStats', { cr: m.cr, hp: m.hp, ac: m.ac })}</span>
                            <button
                              onClick={() => setBundle({ ...bundle, monsters: bundle.monsters.filter((_, x) => x !== i) })}
                              className="text-slate-500 hover:text-rose-400 cursor-pointer"
                            >×</button>
                          </div>
                        ))}
                      </div>

                      <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-3 space-y-1.5">
                        <div className="font-bold text-amber-300">{t('prepStudio.bundleItems', { count: bundle.items.length })}</div>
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
                        <div className="font-bold text-purple-300">{t('prepStudio.bundleRelations', { count: bundle.relations.length })}</div>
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
                        <div className="font-bold text-amber-200">{t('prepStudio.bundleBeats', { count: bundle.sessionBeats.length })}</div>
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
                    <div className="font-semibold text-slate-200">{t('prepStudio.noExtraction')}</div>
                    <p>{t('prepStudio.noExtractionHint')}</p>
                  </div>
                )}

                {selectedDoc && selectedDoc.extractedImages && selectedDoc.extractedImages.length > 0 && (
                  <div className="grimoire-card rounded-xl p-4 space-y-3 mt-4 text-xs">
                    <div className="flex items-center justify-between">
                      <h3 className="font-display text-sm font-bold text-amber-300 flex items-center gap-1.5">
                        <MapIcon className="h-4 w-4" />
                        {t('prepStudio.extractedImages', { count: selectedDoc.extractedImages.length })}
                      </h3>
                      <span className="text-[11px] text-slate-400">{t('prepStudio.extractedImagesHint')}</span>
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
                              alt={t('prepStudio.pdfPageAlt', { page: img.page })}
                              className="w-full h-36 object-contain rounded bg-black/50 border border-slate-800"
                            />
                            <div className="flex items-center justify-between text-[10px] text-slate-400">
                              <span>{t('prepStudio.page', { page: img.page })}</span>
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
                                    {t('prepStudio.useAsMap')}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      void handleAssignExtractedImage(img.url, chosenLocId, 'scene')
                                    }
                                    className="inline-flex items-center justify-center gap-1 rounded bg-sky-500/20 border border-sky-500/40 hover:bg-sky-500/30 px-2 py-1 text-[11px] font-semibold text-sky-200 cursor-pointer"
                                  >
                                    <ImageIcon className="h-3 w-3" />
                                    {t('prepStudio.useAsScene')}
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
                  placeholder={t('prepStudio.beatTitlePlaceholder')}
                  className="rounded-lg border border-slate-800 bg-slate-950 px-2.5 py-2 text-slate-100"
                />
                <input
                  value={beatSummary}
                  onChange={(e) => setBeatSummary(e.target.value)}
                  placeholder={t('prepStudio.beatSummaryPlaceholder')}
                  className="rounded-lg border border-slate-800 bg-slate-950 px-2.5 py-2 text-slate-100"
                />
                <select
                  value={beatLocId}
                  onChange={(e) => setBeatLocId(e.target.value)}
                  className="rounded-lg border border-slate-800 bg-slate-950 px-2.5 py-2 text-slate-100"
                >
                  <option value="">{t('prepStudio.beatLocationPlaceholder')}</option>
                  {snapshot.locations.map((l) => (
                    <option key={l.id} value={l.id}>{l.name}</option>
                  ))}
                </select>
                <div className="flex gap-2">
                  <input
                    value={beatMonsters}
                    onChange={(e) => setBeatMonsters(e.target.value)}
                    placeholder={t('prepStudio.beatMonstersPlaceholder')}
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
                        <div className="text-[10px] text-rose-300">{t('prepStudio.monstersReady', { names: b.monsterNames.join(', ') })}</div>
                      )}
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        onClick={async () => {
                          await fetch(`/api/campaigns/${campaignId}/prep/beats/${b.id}/activate`, {
                            method: 'POST',
                          });
                          setStatusMsg({ text: t('prepStudio.beatActivated', { title: b.title }), error: false });
                          onRefreshState();
                        }}
                        className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 px-3 py-1.5 font-semibold text-white cursor-pointer"
                      >
                        <Play className="h-3.5 w-3.5" /> {t('prepStudio.activateAtTable')}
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
                <input value={mName} onChange={(e) => setMName(e.target.value)} placeholder={t('prepStudio.creatureNamePlaceholder')} className="w-40 rounded-lg border border-slate-800 bg-slate-950 px-2.5 py-1.5 text-slate-100" />
                <label className="flex items-center gap-1 text-[11px] text-slate-400">
                  <span>{t('prepStudio.cr')}</span>
                  <input value={mCr} onChange={(e) => setMCr(e.target.value)} placeholder={t('prepStudio.cr')} className="w-14 rounded-lg border border-slate-800 bg-slate-950 px-2 py-1.5 text-slate-100" />
                </label>
                <label className="flex items-center gap-1 text-[11px] text-slate-400">
                  <span>{t('prepStudio.hp')}</span>
                  <input type="number" value={mHp} onChange={(e) => setMHp(Number(e.target.value))} placeholder={t('prepStudio.hp')} className="w-16 rounded-lg border border-slate-800 bg-slate-950 px-2 py-1.5 text-slate-100" />
                </label>
                <label className="flex items-center gap-1 text-[11px] text-slate-400">
                  <span>{t('prepStudio.ac')}</span>
                  <input type="number" value={mAc} onChange={(e) => setMAc(Number(e.target.value))} placeholder={t('prepStudio.ac')} className="w-16 rounded-lg border border-slate-800 bg-slate-950 px-2 py-1.5 text-slate-100" />
                </label>
                <input value={mAttacks} onChange={(e) => setMAttacks(e.target.value)} placeholder={t('prepStudio.attacksPlaceholder')} className="flex-1 min-w-[180px] rounded-lg border border-slate-800 bg-slate-950 px-2.5 py-1.5 text-slate-100" />
                <button type="submit" className="rounded-lg bg-rose-600 hover:bg-rose-500 px-3 py-1.5 font-semibold text-white cursor-pointer">
                  {t('prepStudio.addMonster')}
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
                        title={t('prepStudio.viewCreatureTitle')}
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
                          <div className="text-[11px] text-rose-300">{t('prepStudio.monsterStats', { cr: m.cr, hp: m.hp, ac: m.ac })}</div>
                        </div>
                      </button>
                      <div className="flex items-center gap-1 shrink-0">
                        {onInspectEntity && (
                          <button
                            type="button"
                            onClick={() => onInspectEntity({ kind: 'monster', data: m })}
                            className="p-1 text-slate-400 hover:text-sky-300 cursor-pointer"
                            title={t('prepStudio.sheetAndImage')}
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
                            title={t('prepStudio.generatePortrait')}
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
                    {m.attacks && <p className="text-[11px] text-slate-300"><strong>{t('prepStudio.attacks')}</strong> {m.attacks}</p>}
                    {m.abilities && <p className="text-[11px] text-slate-400">{m.abilities}</p>}
                    <button
                      onClick={async () => {
                        await fetch(`/api/campaigns/${campaignId}/prep/monsters/${m.id}/spawn`, {
                          method: 'POST',
                          headers: { 'Content-Type': 'application/json' },
                          body: JSON.stringify({ hiddenFromPlayers: true }),
                        });
                        setStatusMsg({ text: t('prepStudio.monsterSpawned', { name: m.name }), error: false });
                        onRefreshState();
                      }}
                      className="w-full rounded-lg border border-rose-500/40 bg-rose-950/30 hover:bg-rose-900/40 py-1.5 font-semibold text-rose-200 cursor-pointer"
                    >
                      {t('prepStudio.spawnHidden')}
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
                <input value={iName} onChange={(e) => setIName(e.target.value)} placeholder={t('prepStudio.itemNamePlaceholder')} className="rounded-lg border border-slate-800 bg-slate-950 px-2.5 py-1.5 text-slate-100" />
                <select value={iType} onChange={(e) => setIType(e.target.value as CampaignItemType)} className="rounded-lg border border-slate-800 bg-slate-950 px-2 py-1.5 text-slate-100">
                  <option value="oggetto_magico">{t('prepStudio.itemTypeOggettoMagico')}</option>
                  <option value="indizio">{t('prepStudio.itemTypeIndizio')}</option>
                  <option value="arma">{t('prepStudio.itemTypeArma')}</option>
                  <option value="pozione">{t('prepStudio.itemTypePozione')}</option>
                  <option value="tesoro">{t('prepStudio.itemTypeTesoro')}</option>
                </select>
                <input value={iRarity} onChange={(e) => setIRarity(e.target.value)} placeholder={t('prepStudio.rarityPlaceholder')} className="rounded-lg border border-slate-800 bg-slate-950 px-2.5 py-1.5 text-slate-100" />
                <input value={iDesc} onChange={(e) => setIDesc(e.target.value)} placeholder={t('prepStudio.publicDescriptionPlaceholder')} className="rounded-lg border border-slate-800 bg-slate-950 px-2.5 py-1.5 text-slate-100" />
                <div className="flex gap-1.5">
                  <input value={iSecret} onChange={(e) => setISecret(e.target.value)} placeholder={t('prepStudio.dmSecretPlaceholder')} className="flex-1 rounded-lg border border-slate-800 bg-slate-950 px-2 py-1.5 text-slate-100" />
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
                          title={t('prepStudio.viewItemTitle')}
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
                              {ITEM_TYPE_LABEL_KEYS[it.itemType] ? t(ITEM_TYPE_LABEL_KEYS[it.itemType]) : it.itemType} • {it.rarity}{' '}
                              {it.revealedToPlayers ? t('prepStudio.revealed') : t('prepStudio.secret')}
                            </div>
                          </div>
                        </button>
                        <div className="flex items-center gap-1 shrink-0">
                          {onInspectEntity && (
                            <button
                              type="button"
                              onClick={() => onInspectEntity({ kind: 'item', data: it })}
                              className="p-1 text-slate-400 hover:text-sky-300 cursor-pointer"
                              title={t('prepStudio.sheetAndImage')}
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
                              title={t('prepStudio.generateIllustration')}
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
                          <strong>{t('prepStudio.dmSecret')}</strong> {it.dmSecret}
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
                          {t('prepStudio.assign')}
                        </button>
                        {!it.revealedToPlayers && (
                          <button
                            onClick={async () => {
                              await fetch(`/api/prep/items/${it.id}/reveal`, { method: 'POST' });
                              onRefreshState();
                            }}
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] text-amber-200 cursor-pointer"
                          >
                            <Eye className="h-3 w-3" /> {t('prepStudio.reveal')}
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
                {t('prepStudio.batchTitle')}
              </h3>
              <p className="text-slate-300 leading-relaxed">
                {t('prepStudio.batchDescription')}
              </p>

              <label className="flex items-center justify-between rounded-xl border border-amber-500/35 bg-amber-950/20 px-3 py-2.5 cursor-pointer">
                <span className="flex items-center gap-2 text-amber-200 font-semibold">
                  <input
                    type="checkbox"
                    checked={regeneratePlaceholders}
                    onChange={(e) => setRegeneratePlaceholders(e.target.checked)}
                    className="accent-amber-500"
                  />
                  {t('prepStudio.regeneratePlaceholders')}
                </span>
                <span className="text-[10px] text-amber-300/80 uppercase">{t('prepStudio.recommended')}</span>
              </label>

              <div className="space-y-2">
                <label className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-950/70 p-3 cursor-pointer">
                  <span className="flex items-center gap-2 text-slate-200">
                    <input type="checkbox" checked={incScenes} onChange={(e) => setIncScenes(e.target.checked)} className="accent-amber-500" />
                    {t('prepStudio.missingScenes')}
                  </span>
                  <span className="font-mono-num text-amber-300">{missingScenes}</span>
                </label>
                <label className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-950/70 p-3 cursor-pointer">
                  <span className="flex items-center gap-2 text-slate-200">
                    <input type="checkbox" checked={incMaps} onChange={(e) => setIncMaps(e.target.checked)} className="accent-amber-500" />
                    {t('prepStudio.missingMaps')}
                  </span>
                  <span className="font-mono-num text-sky-300">{missingMaps}</span>
                </label>
                <label className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-950/70 p-3 cursor-pointer">
                  <span className="flex items-center gap-2 text-slate-200">
                    <input type="checkbox" checked={incPortraits} onChange={(e) => setIncPortraits(e.target.checked)} className="accent-amber-500" />
                    {t('prepStudio.missingPortraits')}
                  </span>
                  <span className="font-mono-num text-emerald-300">{missingPortraits}</span>
                </label>
                <label className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-950/70 p-3 cursor-pointer">
                  <span className="flex items-center gap-2 text-slate-200">
                    <input type="checkbox" checked={incMonsters} onChange={(e) => setIncMonsters(e.target.checked)} className="accent-amber-500" />
                    {t('prepStudio.missingMonsters')}
                  </span>
                  <span className="font-mono-num text-rose-300">{missingMonsters}</span>
                </label>
                <label className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-950/70 p-3 cursor-pointer">
                  <span className="flex items-center gap-2 text-slate-200">
                    <input type="checkbox" checked={incItems} onChange={(e) => setIncItems(e.target.checked)} className="accent-amber-500" />
                    {t('prepStudio.missingItems')}
                  </span>
                  <span className="font-mono-num text-violet-300">{missingItems}</span>
                </label>
                <label className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-950/70 p-3 cursor-pointer">
                  <span className="flex items-center gap-2 text-slate-200">
                    <input type="checkbox" checked={incStandees} onChange={(e) => setIncStandees(e.target.checked)} className="accent-amber-500" />
                    {t('prepStudio.missingStandees')}
                  </span>
                  <span className="font-mono-num text-cyan-300">{missingStandees}</span>
                </label>
              </div>

              {batchProgress && batchProgress.total > 0 && (
                <div className="space-y-1.5 pt-2">
                  <div className="flex justify-between gap-2 text-[11px] text-amber-300">
                    <span>{batchProgress.currentLabel}</span>
                    <span className="flex items-center gap-2">
                      {runningBatch && !batchProgress.finished && (
                        <button
                          type="button"
                          onClick={() => void handleCancelBatch()}
                          disabled={cancellingBatch}
                          title={t('prepStudio.cancelBatchTitle')}
                          className="rounded-lg border border-slate-700 px-2 py-0.5 text-slate-300 hover:border-rose-500/60 hover:text-rose-200 cursor-pointer disabled:opacity-50"
                        >
                          {t('prepStudio.cancelBatch')}
                        </button>
                      )}
                      <span className="font-mono-num">{batchProgress.done}/{batchProgress.total}</span>
                    </span>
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
                    if (!res.ok) {
                      const err = (await res.json().catch(() => null)) as { error?: string } | null;
                      if (err?.error) setStatusMsg({ text: err.error, error: true });
                      onRefreshState();
                    } else {
                      const out = (await res.json()) as { generated: number; fallbackCount?: number };
                      const warn =
                        out.fallbackCount && out.fallbackCount > 0
                          ? t('prepStudio.batchFallbackWarn', { count: out.fallbackCount })
                          : '';
                      setStatusMsg({
                        text: t('prepStudio.batchDone', { generated: out.generated, warn }),
                        error: false,
                      });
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
                  ? t('prepStudio.batchRunning')
                  : totalSelectedMissing === 0
                    ? t('prepStudio.allGenerated')
                    : t('prepStudio.startBatch', { count: totalSelectedMissing })}
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
