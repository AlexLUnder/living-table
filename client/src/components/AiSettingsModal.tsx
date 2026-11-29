import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Cloud,
  Cpu,
  KeyRound,
  Loader2,
  MonitorOff,
  Server,
  Sparkles,
  Trash2,
  Volume2,
  Wand2,
  X,
  XCircle,
} from 'lucide-react';
import type {
  AiMode,
  AiSettingsPublic,
  AiSettingsUpdatePayload,
  ImageProvider,
  LlmProvider,
  NodeHealth,
  SttProvider,
  TtsProvider,
} from '../types';
import { useI18n, type TKey } from '../i18n';

interface AiSettingsModalProps {
  onClose: () => void;
  onSaved: (health: NodeHealth) => void;
}

interface AiPreset {
  id: string;
  /** Provider/product name, shown as is (used when there is no labelKey). */
  label: string;
  labelKey?: TKey;
  badge: string;
  descriptionKey: TKey;
  aiMode: AiMode;
  llmProvider: LlmProvider;
  cloudLlmBaseUrl?: string;
  cloudLlmFastModel?: string;
  cloudLlmHeavyModel?: string;
  cloudLlmEmbedModel?: string;
  imageProvider: ImageProvider;
  cloudImageBaseUrl?: string;
  cloudImageModel?: string;
  sttProvider: SttProvider;
  cloudSttBaseUrl?: string;
  cloudSttModel?: string;
  ttsProvider: TtsProvider;
  cloudTtsBaseUrl?: string;
  cloudTtsModel?: string;
  cloudTtsVoice?: string;
}

const AI_PRESETS: AiPreset[] = [
  {
    id: 'local',
    label: 'Locale (Ollama + FLUX)',
    badge: 'Self-Hosted',
    labelKey: 'aiSettings.presetLocalLabel',
    descriptionKey: 'aiSettings.presetLocalDescription',
    aiMode: 'local',
    llmProvider: 'local',
    imageProvider: 'local',
    sttProvider: 'local',
    ttsProvider: 'local',
  },
  {
    id: 'gemini',
    label: 'Google Gemini',
    badge: 'Free / BYOK',
    descriptionKey: 'aiSettings.presetGeminiDescription',
    aiMode: 'cloud',
    llmProvider: 'cloud',
    cloudLlmBaseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    cloudLlmFastModel: 'gemini-2.5-flash',
    cloudLlmHeavyModel: 'gemini-2.5-pro',
    cloudLlmEmbedModel: '',
    imageProvider: 'mock',
    sttProvider: 'none',
    ttsProvider: 'browser',
  },
  {
    id: 'openai',
    label: 'OpenAI All-in-One',
    badge: 'BYOK',
    descriptionKey: 'aiSettings.presetOpenaiDescription',
    aiMode: 'cloud',
    llmProvider: 'cloud',
    cloudLlmBaseUrl: 'https://api.openai.com/v1',
    cloudLlmFastModel: 'gpt-4o-mini',
    cloudLlmHeavyModel: 'gpt-4o',
    cloudLlmEmbedModel: 'text-embedding-3-small',
    imageProvider: 'cloud',
    cloudImageBaseUrl: 'https://api.openai.com/v1',
    cloudImageModel: 'gpt-image-1-mini',
    sttProvider: 'cloud',
    cloudSttBaseUrl: 'https://api.openai.com/v1',
    cloudSttModel: 'whisper-1',
    ttsProvider: 'cloud',
    cloudTtsBaseUrl: 'https://api.openai.com/v1',
    cloudTtsModel: 'tts-1',
    cloudTtsVoice: 'fable',
  },
  {
    id: 'groq',
    label: 'Groq (Veloce + Whisper)',
    badge: 'Ultra Fast',
    labelKey: 'aiSettings.presetGroqLabel',
    descriptionKey: 'aiSettings.presetGroqDescription',
    aiMode: 'cloud',
    llmProvider: 'cloud',
    cloudLlmBaseUrl: 'https://api.groq.com/openai/v1',
    cloudLlmFastModel: 'llama-3.3-70b-versatile',
    cloudLlmHeavyModel: 'llama-3.3-70b-versatile',
    cloudLlmEmbedModel: '',
    imageProvider: 'mock',
    sttProvider: 'cloud',
    cloudSttBaseUrl: 'https://api.groq.com/openai/v1',
    cloudSttModel: 'whisper-large-v3-turbo',
    ttsProvider: 'browser',
  },
  {
    id: 'openrouter',
    label: 'OpenRouter',
    badge: 'Multi-Model',
    descriptionKey: 'aiSettings.presetOpenrouterDescription',
    aiMode: 'cloud',
    llmProvider: 'cloud',
    cloudLlmBaseUrl: 'https://openrouter.ai/api/v1',
    cloudLlmFastModel: 'google/gemini-2.5-flash',
    cloudLlmHeavyModel: 'anthropic/claude-3.7-sonnet',
    cloudLlmEmbedModel: '',
    imageProvider: 'mock',
    sttProvider: 'none',
    ttsProvider: 'browser',
  },
  {
    id: 'none',
    label: 'Solo Tavolo (Senza AI)',
    badge: 'Zero Setup',
    labelKey: 'aiSettings.presetNoneLabel',
    descriptionKey: 'aiSettings.presetNoneDescription',
    aiMode: 'none',
    llmProvider: 'none',
    imageProvider: 'mock',
    sttProvider: 'none',
    ttsProvider: 'browser',
  },
];

export const AiSettingsModal: React.FC<AiSettingsModalProps> = ({ onClose, onSaved }) => {
  const { t } = useI18n();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);

  const [aiMode, setAiMode] = useState<AiMode>('local');
  const [presetId, setPresetId] = useState('local');
  const [llmProvider, setLlmProvider] = useState<LlmProvider>('local');
  const [cloudLlmBaseUrl, setCloudLlmBaseUrl] = useState('');
  const [cloudLlmFastModel, setCloudLlmFastModel] = useState('');
  const [cloudLlmHeavyModel, setCloudLlmHeavyModel] = useState('');
  const [cloudLlmEmbedModel, setCloudLlmEmbedModel] = useState('');
  const [hasLlmKey, setHasLlmKey] = useState(false);
  const [llmKeyPreview, setLlmKeyPreview] = useState('');
  const [llmApiKeyInput, setLlmApiKeyInput] = useState('');
  const [clearLlmKey, setClearLlmKey] = useState(false);

  const [imageProvider, setImageProvider] = useState<ImageProvider>('local');
  const [cloudImageBaseUrl, setCloudImageBaseUrl] = useState('https://api.openai.com/v1');
  const [cloudImageModel, setCloudImageModel] = useState('gpt-image-1-mini');
  const [hasImageKey, setHasImageKey] = useState(false);
  const [imageKeyPreview, setImageKeyPreview] = useState('');
  const [imageApiKeyInput, setImageApiKeyInput] = useState('');
  const [clearImageKey, setClearImageKey] = useState(false);

  const [sttProvider, setSttProvider] = useState<SttProvider>('local');
  const [cloudSttBaseUrl, setCloudSttBaseUrl] = useState('https://api.openai.com/v1');
  const [cloudSttModel, setCloudSttModel] = useState('whisper-1');
  const [hasSttKey, setHasSttKey] = useState(false);
  const [sttKeyPreview, setSttKeyPreview] = useState('');
  const [sttApiKeyInput, setSttApiKeyInput] = useState('');

  const [ttsProvider, setTtsProvider] = useState<TtsProvider>('local');
  const [cloudTtsBaseUrl, setCloudTtsBaseUrl] = useState('https://api.openai.com/v1');
  const [cloudTtsModel, setCloudTtsModel] = useState('tts-1');
  const [cloudTtsVoice, setCloudTtsVoice] = useState('fable');
  const [ttsApiKeyInput, setTtsApiKeyInput] = useState('');

  const [dmPin, setDmPin] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [testResult, setTestResult] = useState<{
    ok: boolean;
    latencyMs: number;
    detail: string;
  } | null>(null);

  useEffect(() => {
    void (async () => {
      try {
        const res = await fetch('/api/ai/settings');
        if (res.ok) {
          const s = (await res.json()) as AiSettingsPublic;
          setAiMode(s.aiMode);
          setPresetId(s.presetId || s.aiMode);
          setLlmProvider(s.llmProvider);
          setCloudLlmBaseUrl(s.cloudLlmBaseUrl);
          setCloudLlmFastModel(s.cloudLlmFastModel);
          setCloudLlmHeavyModel(s.cloudLlmHeavyModel);
          setCloudLlmEmbedModel(s.cloudLlmEmbedModel);
          setHasLlmKey(s.hasCloudLlmApiKey);
          setLlmKeyPreview(s.cloudLlmApiKeyPreview);
          setImageProvider(s.imageProvider);
          setCloudImageBaseUrl(s.cloudImageBaseUrl);
          setCloudImageModel(s.cloudImageModel);
          setHasImageKey(s.hasCloudImageApiKey);
          setImageKeyPreview(s.cloudImageApiKeyPreview);
          setSttProvider(s.sttProvider);
          setCloudSttBaseUrl(s.cloudSttBaseUrl);
          setCloudSttModel(s.cloudSttModel);
          setHasSttKey(s.hasCloudSttApiKey);
          setSttKeyPreview(s.cloudSttApiKeyPreview);
          setTtsProvider(s.ttsProvider);
          setCloudTtsBaseUrl(s.cloudTtsBaseUrl);
          setCloudTtsModel(s.cloudTtsModel);
          setCloudTtsVoice(s.cloudTtsVoice);
        }
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  const applyPreset = (p: AiPreset) => {
    setPresetId(p.id);
    setAiMode(p.aiMode);
    setLlmProvider(p.llmProvider);
    if (p.cloudLlmBaseUrl !== undefined) setCloudLlmBaseUrl(p.cloudLlmBaseUrl);
    if (p.cloudLlmFastModel !== undefined) setCloudLlmFastModel(p.cloudLlmFastModel);
    if (p.cloudLlmHeavyModel !== undefined) setCloudLlmHeavyModel(p.cloudLlmHeavyModel);
    if (p.cloudLlmEmbedModel !== undefined) setCloudLlmEmbedModel(p.cloudLlmEmbedModel);
    setImageProvider(p.imageProvider);
    if (p.cloudImageBaseUrl !== undefined) setCloudImageBaseUrl(p.cloudImageBaseUrl);
    if (p.cloudImageModel !== undefined) setCloudImageModel(p.cloudImageModel);
    setSttProvider(p.sttProvider);
    if (p.cloudSttBaseUrl !== undefined) setCloudSttBaseUrl(p.cloudSttBaseUrl);
    if (p.cloudSttModel !== undefined) setCloudSttModel(p.cloudSttModel);
    setTtsProvider(p.ttsProvider);
    if (p.cloudTtsBaseUrl !== undefined) setCloudTtsBaseUrl(p.cloudTtsBaseUrl);
    if (p.cloudTtsModel !== undefined) setCloudTtsModel(p.cloudTtsModel);
    if (p.cloudTtsVoice !== undefined) setCloudTtsVoice(p.cloudTtsVoice);
    setTestResult(null);
    setErrorMsg(null);
  };

  const buildPayload = (): AiSettingsUpdatePayload => ({
    aiMode,
    presetId,
    llmProvider,
    cloudLlmBaseUrl,
    cloudLlmFastModel,
    cloudLlmHeavyModel,
    cloudLlmEmbedModel,
    ...(llmApiKeyInput.trim() ? { cloudLlmApiKey: llmApiKeyInput.trim() } : {}),
    ...(clearLlmKey ? { clearCloudLlmApiKey: true } : {}),
    imageProvider,
    cloudImageBaseUrl,
    cloudImageModel,
    ...(imageApiKeyInput.trim() ? { cloudImageApiKey: imageApiKeyInput.trim() } : {}),
    ...(clearImageKey ? { clearCloudImageApiKey: true } : {}),
    sttProvider,
    cloudSttBaseUrl,
    cloudSttModel,
    ...(sttApiKeyInput.trim() ? { cloudSttApiKey: sttApiKeyInput.trim() } : {}),
    ttsProvider,
    cloudTtsBaseUrl,
    cloudTtsModel,
    cloudTtsVoice,
    ...(ttsApiKeyInput.trim() ? { cloudTtsApiKey: ttsApiKeyInput.trim() } : {}),
    ...(dmPin.trim() ? { dmPin: dmPin.trim() } : {}),
  });

  const handleTest = async () => {
    setTesting(true);
    setErrorMsg(null);
    setTestResult(null);
    try {
      const res = await fetch('/api/ai/settings/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(buildPayload()),
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { error?: string };
        setErrorMsg(err.error || t('aiSettings.testHttpError', { status: res.status }));
        return;
      }
      const data = (await res.json()) as { ok: boolean; latencyMs: number; detail: string };
      setTestResult(data);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : t('aiSettings.networkError'));
    } finally {
      setTesting(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setErrorMsg(null);
    try {
      const res = await fetch('/api/ai/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(buildPayload()),
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { error?: string };
        setErrorMsg(err.error || t('aiSettings.saveHttpError', { status: res.status }));
        return;
      }
      const data = (await res.json()) as { settings: AiSettingsPublic; health: NodeHealth };
      onSaved(data.health);
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : t('aiSettings.networkError'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4">
      <div className="w-full max-w-3xl max-h-[90vh] flex flex-col rounded-2xl border border-amber-500/30 bg-[#0b101b] text-slate-100 shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-slate-800 px-5 py-4 bg-slate-950/70">
          <div className="flex items-center gap-2.5">
            <span className="h-9 w-9 rounded-xl bg-amber-500/15 border border-amber-500/35 flex items-center justify-center text-amber-300">
              <Sparkles className="h-4 w-4" />
            </span>
            <div>
              <h2 className="font-display text-lg font-bold text-slate-50">{t('aiSettings.title')}</h2>
              <p className="text-xs text-slate-400">
                {t('aiSettings.subtitle')}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-slate-800 bg-slate-900 p-1.5 text-slate-400 hover:text-white cursor-pointer"
            title={t('common.close')}
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={(e) => void handleSave(e)} className="flex-1 min-h-0 flex flex-col">
          <div className="flex-1 overflow-y-auto p-5 space-y-5 text-xs">
          {loading ? (
            <div className="py-12 flex items-center justify-center gap-2 text-slate-400">
              <Loader2 className="h-4 w-4 animate-spin" /> {t('aiSettings.loadingSettings')}
            </div>
          ) : (
            <>
              {/* Presets */}
              <div>
                <div className="text-[11px] font-semibold uppercase tracking-wider text-amber-300 mb-2">
                  {t('aiSettings.quickPresets')}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                  {AI_PRESETS.map((p) => {
                    const selected = presetId === p.id && aiMode === p.aiMode;
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => applyPreset(p)}
                        className={`rounded-xl border p-3 text-left transition cursor-pointer ${
                          selected
                            ? 'border-amber-400 bg-amber-500/15 shadow-[0_0_0_1px_rgba(251,191,36,0.25)]'
                            : 'border-slate-800 bg-slate-950/70 hover:border-slate-700'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1.5">
                          <span className="font-semibold text-slate-100">{p.labelKey ? t(p.labelKey) : p.label}</span>
                          <span className="rounded bg-slate-900 px-1.5 py-0.5 text-[10px] font-semibold text-amber-300 border border-slate-800">
                            {p.badge}
                          </span>
                        </div>
                        <p className="mt-1 text-[11px] text-slate-400 leading-snug">{t(p.descriptionKey)}</p>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* LLM Config */}
              <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 font-semibold text-slate-100">
                    {llmProvider === 'cloud' ? (
                      <Cloud className="h-4 w-4 text-sky-400" />
                    ) : llmProvider === 'none' ? (
                      <MonitorOff className="h-4 w-4 text-slate-400" />
                    ) : (
                      <Server className="h-4 w-4 text-amber-400" />
                    )}
                    <span>{t('aiSettings.llmSection')}</span>
                  </div>
                  <select
                    value={llmProvider}
                    onChange={(e) => {
                      const val = e.target.value as LlmProvider;
                      setLlmProvider(val);
                      if (val === 'cloud' && aiMode === 'local') setAiMode('cloud');
                      if (val === 'local' && imageProvider === 'cloud') setAiMode('hybrid');
                    }}
                    className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 text-slate-100"
                  >
                    <option value="local">{t('aiSettings.llmLocal')}</option>
                    <option value="cloud">{t('aiSettings.llmCloud')}</option>
                    <option value="none">{t('aiSettings.llmNone')}</option>
                  </select>
                </div>

                {llmProvider === 'cloud' && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                    <label className="space-y-1">
                      <span className="text-slate-400">{t('aiSettings.baseUrl')}</span>
                      <input
                        type="url"
                        value={cloudLlmBaseUrl}
                        onChange={(e) => setCloudLlmBaseUrl(e.target.value)}
                        placeholder="https://generativelanguage.googleapis.com/v1beta/openai"
                        className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-slate-100"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-slate-400 flex items-center justify-between">
                        <span className="inline-flex items-center gap-1">
                          <KeyRound className="h-3 w-3 text-amber-400" /> {t('aiSettings.apiKeyByok')}
                        </span>
                        {hasLlmKey && !clearLlmKey && (
                          <button
                            type="button"
                            onClick={() => {
                              setClearLlmKey(true);
                              setLlmApiKeyInput('');
                            }}
                            className="inline-flex items-center gap-1 text-[10px] text-rose-300 hover:text-rose-200 cursor-pointer"
                          >
                            <Trash2 className="h-3 w-3" /> {t('aiSettings.removeKey', { preview: llmKeyPreview })}
                          </button>
                        )}
                      </span>
                      <input
                        type="password"
                        value={llmApiKeyInput}
                        onChange={(e) => {
                          setLlmApiKeyInput(e.target.value);
                          if (e.target.value) setClearLlmKey(false);
                        }}
                        placeholder={
                          hasLlmKey && !clearLlmKey
                            ? t('aiSettings.keySavedPlaceholder', { preview: llmKeyPreview })
                            : t('aiSettings.keyPastePlaceholder')
                        }
                        className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-slate-100"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-slate-400">{t('aiSettings.fastModel')}</span>
                      <input
                        type="text"
                        value={cloudLlmFastModel}
                        onChange={(e) => setCloudLlmFastModel(e.target.value)}
                        placeholder="gemini-2.5-flash"
                        className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-slate-100"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-slate-400">{t('aiSettings.heavyModel')}</span>
                      <input
                        type="text"
                        value={cloudLlmHeavyModel}
                        onChange={(e) => setCloudLlmHeavyModel(e.target.value)}
                        placeholder="gemini-2.5-pro"
                        className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-slate-100"
                      />
                    </label>
                  </div>
                )}
              </div>

              {/* Immagini & Voce */}
              {aiMode !== 'none' && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {/* Images */}
                  <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-4 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-slate-100 inline-flex items-center gap-1.5">
                        <Wand2 className="h-3.5 w-3.5 text-fuchsia-400" /> {t('aiSettings.imagesSection')}
                      </span>
                      <select
                        value={imageProvider}
                        onChange={(e) => setImageProvider(e.target.value as ImageProvider)}
                        className="rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-slate-100"
                      >
                        <option value="local">{t('aiSettings.imageLocal')}</option>
                        <option value="cloud">{t('aiSettings.imageCloud')}</option>
                        <option value="mock">{t('aiSettings.imageMock')}</option>
                      </select>
                    </div>
                    {imageProvider === 'cloud' && (
                      <div className="space-y-2">
                        <input
                          type="url"
                          value={cloudImageBaseUrl}
                          onChange={(e) => setCloudImageBaseUrl(e.target.value)}
                          placeholder="https://api.openai.com/v1"
                          className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-slate-100"
                        />
                        <div className="grid grid-cols-2 gap-2">
                          <input
                            type="text"
                            value={cloudImageModel}
                            onChange={(e) => setCloudImageModel(e.target.value)}
                            placeholder="gpt-image-1-mini"
                            className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-slate-100"
                          />
                          <input
                            type="password"
                            value={imageApiKeyInput}
                            onChange={(e) => {
                              setImageApiKeyInput(e.target.value);
                              if (e.target.value) setClearImageKey(false);
                            }}
                            placeholder={
                              hasImageKey && !clearImageKey
                                ? imageKeyPreview
                                : t('aiSettings.imageKeyPlaceholder')
                            }
                            className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-slate-100"
                          />
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Voice STT & TTS */}
                  <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-4 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-slate-100 inline-flex items-center gap-1.5">
                        <Volume2 className="h-3.5 w-3.5 text-emerald-400" /> {t('aiSettings.voiceSection')}
                      </span>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <label className="space-y-1">
                        <span className="text-[11px] text-slate-400">{t('aiSettings.sttLabel')}</span>
                        <select
                          value={sttProvider}
                          onChange={(e) => setSttProvider(e.target.value as SttProvider)}
                          className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-slate-100"
                        >
                          <option value="local">{t('aiSettings.sttLocal')}</option>
                          <option value="cloud">{t('aiSettings.sttCloud')}</option>
                          <option value="none">{t('aiSettings.sttNone')}</option>
                        </select>
                      </label>
                      <label className="space-y-1">
                        <span className="text-[11px] text-slate-400">{t('aiSettings.ttsLabel')}</span>
                        <select
                          value={ttsProvider}
                          onChange={(e) => setTtsProvider(e.target.value as TtsProvider)}
                          className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-slate-100"
                        >
                          <option value="local">{t('aiSettings.ttsLocal')}</option>
                          <option value="cloud">{t('aiSettings.ttsCloud')}</option>
                          <option value="browser">{t('aiSettings.ttsBrowser')}</option>
                        </select>
                      </label>
                    </div>
                    {(sttProvider === 'cloud' || ttsProvider === 'cloud') && (
                      <div className="grid grid-cols-2 gap-2">
                        {sttProvider === 'cloud' && (
                          <input
                            type="text"
                            value={cloudSttModel}
                            onChange={(e) => setCloudSttModel(e.target.value)}
                            placeholder="whisper-1"
                            className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 text-slate-100"
                          />
                        )}
                        {sttProvider === 'cloud' && (
                          <input
                            type="password"
                            value={sttApiKeyInput}
                            onChange={(e) => setSttApiKeyInput(e.target.value)}
                            placeholder={hasSttKey ? sttKeyPreview : t('aiSettings.sttKeyPlaceholder')}
                            className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 text-slate-100"
                          />
                        )}
                        {ttsProvider === 'cloud' && (
                          <>
                            <input
                              type="text"
                              value={cloudTtsModel}
                              onChange={(e) => setCloudTtsModel(e.target.value)}
                              placeholder="tts-1"
                              className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 text-slate-100"
                            />
                            <input
                              type="password"
                              value={ttsApiKeyInput}
                              onChange={(e) => setTtsApiKeyInput(e.target.value)}
                              placeholder={t('aiSettings.ttsKeyPlaceholder')}
                              className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 text-slate-100"
                            />
                          </>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* Optional global DM PIN if configured on server */}
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800/80 bg-slate-950/40 px-3.5 py-2.5 text-[11px] text-slate-400">
                <span className="inline-flex items-center gap-1.5">
                  <Cpu className="h-3.5 w-3.5 text-slate-400" />
                  {t('aiSettings.keysStayLocal')}
                </span>
                <input
                  type="password"
                  value={dmPin}
                  onChange={(e) => setDmPin(e.target.value)}
                  placeholder={t('aiSettings.globalDmPinPlaceholder')}
                  className="w-44 rounded-lg border border-slate-800 bg-slate-900 px-2.5 py-1 text-[11px] text-slate-200"
                />
              </div>

              {errorMsg && (
                <div className="rounded-xl border border-rose-500/40 bg-rose-500/15 px-3.5 py-2.5 text-rose-200 flex items-center gap-2">
                  <XCircle className="h-4 w-4 shrink-0" />
                  <span>{errorMsg}</span>
                </div>
              )}

              {testResult && (
                <div
                  className={`rounded-xl border px-3.5 py-2.5 flex items-center justify-between gap-2 ${
                    testResult.ok
                      ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-200'
                      : 'border-rose-500/40 bg-rose-500/15 text-rose-200'
                  }`}
                >
                  <span className="inline-flex items-center gap-2">
                    {testResult.ok ? (
                      <CheckCircle2 className="h-4 w-4 shrink-0" />
                    ) : (
                      <XCircle className="h-4 w-4 shrink-0" />
                    )}
                    <span>{testResult.detail}</span>
                  </span>
                  <span className="font-mono text-[11px] opacity-80">{testResult.latencyMs} ms</span>
                </div>
              )}
            </>
          )}

          </div>
          <div className="shrink-0 flex flex-wrap items-center justify-between gap-2 px-5 py-3.5 border-t border-slate-800 bg-slate-950/60 text-xs">
            <button
              type="button"
              onClick={() => void handleTest()}
              disabled={testing || loading}
              className="inline-flex items-center gap-1.5 rounded-xl border border-sky-500/40 bg-sky-500/10 hover:bg-sky-500/20 px-3.5 py-2 font-semibold text-sky-200 disabled:opacity-50 cursor-pointer"
            >
              {testing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
              {t('aiSettings.testConnection')}
            </button>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="rounded-xl border border-slate-700 bg-slate-900 hover:bg-slate-800 px-4 py-2 font-semibold text-slate-300 cursor-pointer"
              >
                {t('common.cancel')}
              </button>
              <button
                type="submit"
                disabled={saving || loading}
                className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 hover:bg-amber-400 px-4 py-2 font-bold text-slate-950 disabled:opacity-50 cursor-pointer"
              >
                {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                {t('aiSettings.saveAndApply')}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
};
