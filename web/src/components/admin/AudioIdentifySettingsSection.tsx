import {
  AlertCircle,
  CheckCircle2,
  Ear,
  Eye,
  EyeOff,
  Loader2,
  Plug,
  RefreshCw,
  Save,
  Trash2,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ApiError, api } from '../../lib/api';
import { useAppQuery } from '../../lib/query-client';
import { queryKeys } from '../../lib/query-keys';
import type { AudioIdentifySettings } from '../../types/api';
import { LockableSlider } from '../settings/LockableSlider';
import { SettingSwitch } from '../ui/SettingSwitch';
import { SettingsPanel } from '../settings/SettingsPanel';
import { ClearableInput } from '../ui/ClearableInput';
import { Select } from '../ui/Select';
import { WhisperContainersPanel } from './WhisperContainersPanel';

const CUSTOM_GEMINI_MODEL_VALUE = '__custom__';
const DEFAULT_LOCAL_WHISPER_MODEL = 'Systran/faster-whisper-small';
const DEFAULT_NVIDIA_WHISPER_MODEL = 'Systran/faster-whisper-large-v3';
const DEFAULT_VULKAN_WHISPER_MODEL = 'large-v3-turbo';

type UiProviderChoice = 'gemini' | 'local_whisper' | 'openai_compatible';
type LocalWhisperCompute = 'cpu' | 'nvidia' | 'vulkan';

interface LocalWhisperBackend {
  id: LocalWhisperCompute;
  baseUrl: string;
  label: string;
  shortLabel: string;
  profile: string;
  devFlag: string;
  isSpeaches: boolean;
}

const LOCAL_WHISPER_BACKENDS: readonly LocalWhisperBackend[] = [
  {
    id: 'cpu',
    baseUrl: 'http://whisper:8000/v1',
    label: 'CPU',
    shortLabel: 'CPU',
    profile: 'whisper',
    devFlag: '--whisper',
    isSpeaches: true,
  },
  {
    id: 'nvidia',
    baseUrl: 'http://whisper-nvidia:8000/v1',
    label: 'NVIDIA GPU — CUDA (Speaches)',
    shortLabel: 'NVIDIA GPU',
    profile: 'whisper-nvidia',
    devFlag: '--whisper-nvidia',
    isSpeaches: true,
  },
  {
    id: 'vulkan',
    baseUrl: 'http://whisper-vulkan:8000/v1',
    label: 'AMD / Intel GPU & iGPU — Vulkan',
    shortLabel: 'AMD/Intel GPU',
    profile: 'whisper-vulkan',
    devFlag: '--whisper-vulkan',
    isSpeaches: false,
  },
];

const DEFAULT_LOCAL_WHISPER_BACKEND = LOCAL_WHISPER_BACKENDS[0]!;

function findLocalWhisperBackend(baseUrl: string): LocalWhisperBackend | undefined {
  const normalized = baseUrl.trim().replace(/\/+$/, '');
  return LOCAL_WHISPER_BACKENDS.find((b) => b.baseUrl === normalized);
}

const CPU_WHISPER_MODELS: Array<{ value: string; label: string }> = [
  { value: 'Systran/faster-whisper-base', label: 'faster-whisper-base (Fastest on CPU)' },
  { value: 'Systran/faster-whisper-small', label: 'faster-whisper-small (Recommended)' },
  { value: 'Systran/faster-whisper-medium', label: 'faster-whisper-medium (Higher accuracy)' },
  {
    value: 'Systran/faster-whisper-large-v3',
    label: 'faster-whisper-large-v3 (Highest accuracy, GPU recommended)',
  },
];

const NVIDIA_WHISPER_MODELS: Array<{ value: string; label: string }> = [
  { value: 'Systran/faster-whisper-base', label: 'faster-whisper-base (Fastest)' },
  { value: 'Systran/faster-whisper-small', label: 'faster-whisper-small (Low VRAM)' },
  { value: 'Systran/faster-whisper-medium', label: 'faster-whisper-medium (Higher accuracy)' },
  {
    value: 'Systran/faster-whisper-large-v3',
    label: 'faster-whisper-large-v3 (Recommended — highest accuracy)',
  },
];

const VULKAN_WHISPER_MODELS: Array<{ value: string; label: string }> = [
  { value: 'base', label: 'whisper-base (Fastest, ~148 MB)' },
  { value: 'small', label: 'whisper-small (Low VRAM, ~488 MB)' },
  { value: 'medium', label: 'whisper-medium (Higher accuracy, ~1.5 GB)' },
  {
    value: 'large-v3-turbo',
    label: 'whisper-large-v3-turbo (Recommended — best accuracy, faster than medium, ~1.6 GB VRAM)',
  },
];

function getModelsForLocalBackend(backend: LocalWhisperBackend) {
  if (backend.id === 'vulkan') return VULKAN_WHISPER_MODELS;
  if (backend.id === 'nvidia') return NVIDIA_WHISPER_MODELS;
  return CPU_WHISPER_MODELS;
}

function getDefaultModelForLocalBackend(backend: LocalWhisperBackend): string {
  if (backend.id === 'vulkan') return DEFAULT_VULKAN_WHISPER_MODEL;
  if (backend.id === 'nvidia') return DEFAULT_NVIDIA_WHISPER_MODEL;
  return DEFAULT_LOCAL_WHISPER_MODEL;
}

function resolveLocalWhisperModel(backend: LocalWhisperBackend, currentModel: string): string {
  const models = getModelsForLocalBackend(backend);
  if (models.some((m) => m.value === currentModel)) {
    return currentModel;
  }
  return getDefaultModelForLocalBackend(backend);
}

const GIB = 1024 ** 3;

function formatGiB(bytes: number): string {
  const gib = bytes / GIB;
  return gib >= 10 ? `${gib.toFixed(1)} GiB` : `${gib.toFixed(2)} GiB`;
}

function estimateLocalWhisperVramBytes(model: string): number {
  const lower = model.toLowerCase();
  if (lower.includes('large-v3-turbo')) return Math.round(1.6 * GIB);
  if (lower.includes('large')) return Math.round(3.1 * GIB);
  if (lower.includes('medium')) return Math.round(1.5 * GIB);
  if (lower.includes('small')) return Math.round(0.5 * GIB);
  return Math.round(0.2 * GIB);
}

const FALLBACK_GEMINI_MODELS: Array<{ id: string; displayName: string }> = [
  { id: 'gemini-3.5-flash-lite', displayName: 'Gemini 3.5 Flash-Lite (Recommended)' },
  { id: 'gemini-2.5-flash-lite', displayName: 'Gemini 2.5 Flash-Lite' },
  { id: 'gemini-2.5-flash', displayName: 'Gemini 2.5 Flash' },
  { id: 'gemini-2.5-pro', displayName: 'Gemini 2.5 Pro' },
];

const DEFAULT_SETTINGS: AudioIdentifySettings = {
  enabled: false,
  provider: 'gemini',
  geminiModel: 'gemini-3.5-flash-lite',
  openaiBaseUrl: 'https://api.openai.com/v1',
  openaiModel: 'whisper-1',
  introSeconds: 60,
  outroSeconds: 45,
  autoFallbackInInbox: false,
  hasApiKey: false,
  configured: false,
};

export function AudioIdentifySettingsSection() {
  const [state, setState] = useState<AudioIdentifySettings>(DEFAULT_SETTINGS);
  const [savedState, setSavedState] = useState<AudioIdentifySettings>(DEFAULT_SETTINGS);
  const [apiKeyDraft, setApiKeyDraft] = useState('');
  const [pendingClearApiKey, setPendingClearApiKey] = useState(false);
  const [showKey, setShowKey] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [showSavingSpinner, setShowSavingSpinner] = useState(false);
  const [testing, setTesting] = useState(false);

  useEffect(() => {
    if (!saving) {
      setShowSavingSpinner(false);
      return;
    }
    const timer = window.setTimeout(() => setShowSavingSpinner(true), 200);
    return () => window.clearTimeout(timer);
  }, [saving]);
  const [geminiModels, setGeminiModels] =
    useState<Array<{ id: string; displayName: string }>>(FALLBACK_GEMINI_MODELS);
  const [loadingModels, setLoadingModels] = useState(false);
  const [customModelMode, setCustomModelMode] = useState(false);
  const [statusMessage, setStatusMessage] = useState<{
    kind: 'success' | 'error';
    text: string;
  } | null>(null);

  const loadLiveGeminiModels = useCallback(async (overrideKey?: string) => {
    setLoadingModels(true);
    try {
      const res = await api.listAudioIdentifyGeminiModels(overrideKey);
      if (res.models.length > 0) {
        setGeminiModels(res.models);
      }
    } catch {
      // Fall back silently to curated model list
    } finally {
      setLoadingModels(false);
    }
  }, []);

  const settingsQuery = useAppQuery({
    queryKey: queryKeys.admin.audioIdentifySettings(),
    queryFn: () => api.getAudioIdentifySettings(),
  });

  useEffect(() => {
    if (!settingsQuery.data) return;
    setState(settingsQuery.data);
    setSavedState(settingsQuery.data);
    setPendingClearApiKey(false);
    setLoading(false);
    if (settingsQuery.data.provider === 'gemini' && settingsQuery.data.hasApiKey) {
      void loadLiveGeminiModels();
    }
  }, [settingsQuery.data, loadLiveGeminiModels]);

  useEffect(() => {
    if (!settingsQuery.isError) return;
    setStatusMessage({
      kind: 'error',
      text:
        settingsQuery.error instanceof ApiError
          ? settingsQuery.error.message
          : 'Failed to load audio identification settings',
    });
    setLoading(false);
  }, [settingsQuery.isError, settingsQuery.error]);

  const geminiModelOptions = useMemo(() => {
    const opts = geminiModels.map((m) => ({
      value: m.id,
      label: m.displayName !== m.id ? `${m.displayName} (${m.id})` : m.id,
    }));
    const hasCurrent = opts.some((o) => o.value === state.geminiModel);
    if (!hasCurrent && state.geminiModel.trim() && !customModelMode) {
      opts.unshift({ value: state.geminiModel, label: state.geminiModel });
    }
    opts.push({ value: CUSTOM_GEMINI_MODEL_VALUE, label: 'Custom model…' });
    return opts;
  }, [geminiModels, state.geminiModel, customModelMode]);

  const isDirty =
    state.enabled !== savedState.enabled ||
    state.provider !== savedState.provider ||
    state.geminiModel !== savedState.geminiModel ||
    state.openaiBaseUrl !== savedState.openaiBaseUrl ||
    state.openaiModel !== savedState.openaiModel ||
    state.introSeconds !== savedState.introSeconds ||
    state.outroSeconds !== savedState.outroSeconds ||
    state.autoFallbackInInbox !== savedState.autoFallbackInInbox ||
    apiKeyDraft.trim().length > 0 ||
    (pendingClearApiKey && savedState.hasApiKey);

  const persist = async (patch: Parameters<typeof api.updateAudioIdentifySettings>[0]) => {
    if (saving) return;
    setSaving(true);
    try {
      const updated = await api.updateAudioIdentifySettings(patch);
      setState(updated);
      setSavedState(updated);
      if (patch.apiKey !== undefined || patch.clearApiKey) {
        setApiKeyDraft('');
        setPendingClearApiKey(false);
      }
      setStatusMessage({ kind: 'success', text: 'Audio identification settings saved.' });
    } catch (err) {
      setStatusMessage({
        kind: 'error',
        text:
          err instanceof ApiError ? err.message : 'Failed to save audio identification settings',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleTest = async () => {
    setTesting(true);
    try {
      const matchedLocalBackend =
        state.provider === 'openai_compatible'
          ? findLocalWhisperBackend(state.openaiBaseUrl)
          : undefined;
      const effectiveOpenaiModel = matchedLocalBackend
        ? resolveLocalWhisperModel(matchedLocalBackend, state.openaiModel)
        : state.openaiModel;
      const res = await api.testAudioIdentifySettings({
        provider: state.provider,
        geminiModel: state.geminiModel,
        openaiBaseUrl: state.openaiBaseUrl,
        openaiModel: effectiveOpenaiModel,
        ...(apiKeyDraft.trim() ? { apiKey: apiKeyDraft.trim() } : {}),
      });
      setStatusMessage({
        kind: res.ok ? 'success' : 'error',
        text: res.message,
      });
    } catch (err) {
      setStatusMessage({
        kind: 'error',
        text: err instanceof ApiError ? err.message : 'Connection test failed',
      });
    } finally {
      setTesting(false);
    }
  };

  const localWhisperBackend =
    state.provider === 'openai_compatible'
      ? findLocalWhisperBackend(state.openaiBaseUrl)
      : undefined;
  const activeLocalBackend = localWhisperBackend ?? DEFAULT_LOCAL_WHISPER_BACKEND;
  const availableLocalBackends = useMemo(() => {
    const supported = state.supportedWhisperBackends;
    if (!supported || supported.length === 0) {
      return LOCAL_WHISPER_BACKENDS;
    }
    const supportedSet = new Set(supported);
    return LOCAL_WHISPER_BACKENDS.filter(
      (b) => supportedSet.has(b.id) || b.id === activeLocalBackend.id
    );
  }, [state.supportedWhisperBackends, activeLocalBackend.id]);
  const uiProviderChoice: UiProviderChoice =
    state.provider === 'gemini'
      ? 'gemini'
      : localWhisperBackend
        ? 'local_whisper'
        : 'openai_compatible';
  const effectiveDisplayModel =
    uiProviderChoice === 'local_whisper'
      ? resolveLocalWhisperModel(activeLocalBackend, state.openaiModel)
      : state.openaiModel;

  const summary = state.enabled
    ? uiProviderChoice === 'gemini'
      ? `Enabled · Gemini (${state.geminiModel})`
      : uiProviderChoice === 'local_whisper'
        ? `Enabled · Local Whisper · ${activeLocalBackend.shortLabel} (${effectiveDisplayModel})`
        : `Enabled · OpenAI-compatible (${state.openaiModel})`
    : 'Disabled (listen to intro/outro credits on demand)';

  return (
    <div id="audio-identify-settings">
      <SettingsPanel title="Audio Identification" summary={summary} bodyClassName="p-4">
        <div className="space-y-4">
          <div className="flex items-start justify-between gap-4">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 text-sm font-medium text-stone-100">
                <Ear className="h-4 w-4 shrink-0 text-amber-400" aria-hidden="true" />
                <span>Enable Audio Intro/Outro Identification</span>
              </div>
              <p className="mt-0.5 text-xs text-stone-400">
                Slices short intro and outro clips via ffmpeg to read spoken title, author,
                narrator, and GraphicAudio/abridged credits using Gemini or an OpenAI-compatible /
                local Whisper server.
              </p>
            </div>
            <SettingSwitch
              checked={state.enabled}
              label="Enable Audio Intro Identification"
              disabled={loading}
              onToggle={() => {
                setState((prev) => ({ ...prev, enabled: !prev.enabled }));
              }}
              className="mt-0"
            />
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label
                htmlFor="audio-identify-provider"
                className="mb-1 block text-xs font-medium text-stone-300"
              >
                Backend Provider
              </label>
              <Select
                id="audio-identify-provider"
                value={uiProviderChoice}
                disabled={loading}
                onChange={(val) => {
                  const choice = val as UiProviderChoice;
                  if (choice === 'local_whisper') {
                    const targetBackend =
                      findLocalWhisperBackend(state.openaiBaseUrl) ?? DEFAULT_LOCAL_WHISPER_BACKEND;
                    const nextModel = resolveLocalWhisperModel(targetBackend, state.openaiModel);
                    setState((prev) => ({
                      ...prev,
                      provider: 'openai_compatible',
                      openaiBaseUrl: targetBackend.baseUrl,
                      openaiModel: nextModel,
                    }));
                    return;
                  }
                  if (choice === 'gemini') {
                    setState((prev) => ({ ...prev, provider: 'gemini' }));
                    return;
                  }
                  const nextUrl = findLocalWhisperBackend(state.openaiBaseUrl)
                    ? 'https://api.openai.com/v1'
                    : state.openaiBaseUrl;
                  setState((prev) => ({
                    ...prev,
                    provider: 'openai_compatible',
                    openaiBaseUrl: nextUrl,
                  }));
                }}
                options={[
                  { value: 'gemini', label: 'Gemini API (native audio + JSON)' },
                  {
                    value: 'local_whisper',
                    label: 'Local Whisper (Built-in Docker)',
                  },
                  {
                    value: 'openai_compatible',
                    label: 'Custom OpenAI-Compatible Server',
                  },
                ]}
              />
            </div>

            {uiProviderChoice === 'gemini' ? (
              <div>
                <div className="mb-1 flex items-center justify-between">
                  <label
                    htmlFor="audio-identify-gemini-model"
                    className="block text-xs font-medium text-stone-300"
                  >
                    Gemini Model
                  </label>
                  {(state.hasApiKey || apiKeyDraft.trim().length > 0) && (
                    <button
                      type="button"
                      disabled={loadingModels}
                      onClick={() => void loadLiveGeminiModels(apiKeyDraft.trim() || undefined)}
                      className="inline-flex items-center gap-1 text-[11px] leading-4 font-medium text-amber-400 hover:text-amber-300 disabled:opacity-50"
                      title="Fetch available Gemini models for your API key"
                    >
                      <RefreshCw className={`h-3 w-3 ${loadingModels ? 'animate-spin' : ''}`} />
                      <span>{loadingModels ? 'Loading…' : 'Refresh models'}</span>
                    </button>
                  )}
                </div>
                <Select
                  id="audio-identify-gemini-model"
                  value={customModelMode ? CUSTOM_GEMINI_MODEL_VALUE : state.geminiModel}
                  disabled={loading}
                  onChange={(val) => {
                    if (val === CUSTOM_GEMINI_MODEL_VALUE) {
                      setCustomModelMode(true);
                      return;
                    }
                    setCustomModelMode(false);
                    setState((prev) => ({ ...prev, geminiModel: val }));
                  }}
                  options={geminiModelOptions}
                />
                {customModelMode && (
                  <div className="mt-2">
                    <ClearableInput
                      id="audio-identify-gemini-model-custom"
                      aria-label="Custom Gemini model ID"
                      value={state.geminiModel}
                      placeholder="gemini-3.5-flash-lite"
                      disabled={loading}
                      onChange={(e) =>
                        setState((prev) => ({ ...prev, geminiModel: e.target.value }))
                      }
                      onClear={() =>
                        setState((prev) => ({ ...prev, geminiModel: 'gemini-3.5-flash-lite' }))
                      }
                    />
                  </div>
                )}
              </div>
            ) : uiProviderChoice === 'local_whisper' ? (
              <div>
                <label
                  htmlFor="audio-identify-local-whisper-compute"
                  className="mb-1 block text-xs font-medium text-stone-300"
                >
                  Compute Device
                </label>
                <Select
                  id="audio-identify-local-whisper-compute"
                  value={activeLocalBackend.id}
                  disabled={loading}
                  onChange={(val) => {
                    const nextBackend =
                      LOCAL_WHISPER_BACKENDS.find((b) => b.id === val) ??
                      DEFAULT_LOCAL_WHISPER_BACKEND;
                    const wasPrevDefault =
                      state.openaiModel === getDefaultModelForLocalBackend(activeLocalBackend);
                    const nextModel = wasPrevDefault
                      ? getDefaultModelForLocalBackend(nextBackend)
                      : resolveLocalWhisperModel(nextBackend, state.openaiModel);
                    setState((prev) => ({
                      ...prev,
                      provider: 'openai_compatible',
                      openaiBaseUrl: nextBackend.baseUrl,
                      openaiModel: nextModel,
                    }));
                  }}
                  options={availableLocalBackends.map((b) => ({
                    value: b.id,
                    label: b.label,
                  }))}
                />
              </div>
            ) : (
              <div>
                <label
                  htmlFor="audio-identify-openai-model"
                  className="mb-1 block text-xs font-medium text-stone-300"
                >
                  Transcription Model
                </label>
                <ClearableInput
                  id="audio-identify-openai-model"
                  value={state.openaiModel}
                  placeholder="whisper-1 or Systran/faster-whisper-small"
                  disabled={loading}
                  onChange={(e) => setState((prev) => ({ ...prev, openaiModel: e.target.value }))}
                  onClear={() => setState((prev) => ({ ...prev, openaiModel: 'whisper-1' }))}
                />
              </div>
            )}
          </div>

          {uiProviderChoice === 'local_whisper' && (
            <div>
              <label
                htmlFor="audio-identify-local-whisper-model"
                className="mb-1 block text-xs font-medium text-stone-300"
              >
                Local Whisper Model
              </label>
              <Select
                id="audio-identify-local-whisper-model"
                value={resolveLocalWhisperModel(activeLocalBackend, state.openaiModel)}
                disabled={loading}
                onChange={(val) => {
                  setState((prev) => ({ ...prev, openaiModel: val }));
                }}
                options={getModelsForLocalBackend(activeLocalBackend)}
              />
              {activeLocalBackend.id === 'vulkan' && (
                <p className="mt-1 text-[11px] text-stone-500">
                  All models run on your GPU via Vulkan.{' '}
                  <span className="text-stone-400">large-v3-turbo</span> uses a pruned 4-layer
                  decoder (vs. 32 in large-v3), giving much better accuracy than{' '}
                  <span className="text-stone-400">small</span> while running faster than{' '}
                  <span className="text-stone-400">medium</span> (~1.6 GB VRAM).
                </p>
              )}
              {activeLocalBackend.id === 'nvidia' && (
                <p className="mt-1 text-[11px] text-stone-500">
                  All models run on your NVIDIA GPU via CUDA.
                </p>
              )}
              {activeLocalBackend.id !== 'cpu' &&
                state.hostGpu &&
                (() => {
                  const gpu = state.hostGpu;
                  const selectedModel = resolveLocalWhisperModel(
                    activeLocalBackend,
                    state.openaiModel
                  );
                  const neededBytes = estimateLocalWhisperVramBytes(selectedModel);
                  const fitsDedicated = gpu.vramFreeBytes >= neededBytes;
                  const fitsWithGtt =
                    !fitsDedicated &&
                    gpu.gttFreeBytes !== null &&
                    gpu.vramFreeBytes + gpu.gttFreeBytes >= neededBytes;
                  return (
                    <p className="mt-1.5 text-[11px] text-stone-400">
                      <span className="font-medium text-stone-300">Host {gpu.name}:</span>{' '}
                      <span
                        className={
                          fitsDedicated
                            ? 'font-medium text-emerald-400'
                            : 'font-medium text-amber-300'
                        }
                      >
                        {formatGiB(gpu.vramFreeBytes)} free
                      </span>{' '}
                      / {formatGiB(gpu.vramTotalBytes)} VRAM
                      {gpu.gttFreeBytes !== null && (
                        <> · {formatGiB(gpu.gttFreeBytes)} shared GTT free</>
                      )}
                      {' · '}
                      {fitsDedicated ? (
                        <span className="text-emerald-400">Fits selected model</span>
                      ) : fitsWithGtt ? (
                        <span className="text-amber-300">
                          Exceeds dedicated VRAM (uses shared GTT)
                        </span>
                      ) : (
                        <span className="text-amber-300">Tight for selected model</span>
                      )}
                    </p>
                  );
                })()}
            </div>
          )}

          {uiProviderChoice === 'local_whisper' && (
            <div className="space-y-3">
              <WhisperContainersPanel activeBackendId={activeLocalBackend.id} />
              <div className="space-y-1 rounded-lg border border-stone-800 bg-stone-950/60 px-3 py-2 text-[11px] text-stone-400">
                <p>
                  Targets the Docker Whisper service at{' '}
                  <code className="text-amber-300">{activeLocalBackend.baseUrl}</code> (no API key
                  needed).{' '}
                  {activeLocalBackend.id === 'cpu' ? (
                    <>
                      Included by default in <code className="text-stone-200">compose.yml</code>{' '}
                      (dev:{' '}
                      <code className="text-stone-200">./dev up {activeLocalBackend.devFlag}</code>
                      ).
                    </>
                  ) : (
                    <>
                      Start it with{' '}
                      <code className="text-stone-200">
                        docker compose --profile {activeLocalBackend.profile} up -d
                      </code>{' '}
                      (dev:{' '}
                      <code className="text-stone-200">./dev up {activeLocalBackend.devFlag}</code>
                      ).
                    </>
                  )}{' '}
                  Selected model downloads automatically on first use.
                </p>
              </div>
            </div>
          )}

          {uiProviderChoice === 'openai_compatible' && (
            <div>
              <label
                htmlFor="audio-identify-base-url"
                className="mb-1 block text-xs font-medium text-stone-300"
              >
                Base URL
              </label>
              <ClearableInput
                id="audio-identify-base-url"
                value={state.openaiBaseUrl}
                placeholder="https://api.openai.com/v1 or http://whisper:8000/v1"
                disabled={loading}
                onChange={(e) => {
                  const nextUrl = e.target.value;
                  const matchedBackend = findLocalWhisperBackend(nextUrl);
                  setState((prev) => ({
                    ...prev,
                    openaiBaseUrl: nextUrl,
                    openaiModel:
                      matchedBackend?.isSpeaches && prev.openaiModel === 'whisper-1'
                        ? getDefaultModelForLocalBackend(matchedBackend)
                        : prev.openaiModel,
                  }));
                }}
                onClear={() =>
                  setState((prev) => ({ ...prev, openaiBaseUrl: 'https://api.openai.com/v1' }))
                }
              />
              <p className="mt-1 text-[11px] text-stone-500">
                Works with OpenAI, Speaches, faster-whisper-server, or whisper.cpp HTTP servers. API
                key is optional for local servers.
              </p>
            </div>
          )}

          {uiProviderChoice !== 'local_whisper' && (
            <div>
              <label
                htmlFor="audio-identify-api-key"
                className="mb-1 block text-xs font-medium text-stone-300"
              >
                {state.provider === 'gemini' ? 'Gemini API Key' : 'API Key (optional for local)'}
              </label>
              <div className="flex items-center gap-2">
                <div className="relative flex-1">
                  <input
                    id="audio-identify-api-key"
                    name="audioIdentifyApiKey"
                    type={showKey ? 'text' : 'password'}
                    autoComplete="new-password"
                    spellCheck={false}
                    value={apiKeyDraft}
                    placeholder={
                      pendingClearApiKey
                        ? 'Will be cleared on save — paste new key to replace'
                        : state.hasApiKey
                          ? 'Saved — paste new key to replace'
                          : state.provider === 'gemini'
                            ? 'AIza...'
                            : 'sk-... (optional for local)'
                    }
                    disabled={loading}
                    onChange={(e) => {
                      setApiKeyDraft(e.target.value);
                      if (e.target.value) setPendingClearApiKey(false);
                    }}
                    className={`w-full rounded-xl border border-stone-700 bg-stone-900 px-3 py-2 text-sm text-stone-100 placeholder:text-stone-500 focus:border-amber-500 focus:outline-none disabled:opacity-50 ${
                      apiKeyDraft ? 'pr-9' : ''
                    }`}
                  />
                  {apiKeyDraft && (
                    <button
                      type="button"
                      aria-label={showKey ? 'Hide API key' : 'Show API key'}
                      onClick={() => setShowKey((v) => !v)}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-stone-400 hover:text-stone-200"
                    >
                      {showKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  )}
                </div>
                {state.hasApiKey && !pendingClearApiKey && (
                  <button
                    type="button"
                    disabled={loading}
                    onClick={() => {
                      setApiKeyDraft('');
                      setPendingClearApiKey(true);
                    }}
                    className="inline-flex items-center gap-1 rounded-xl border border-stone-700 px-3 py-2 text-xs font-medium text-stone-300 transition hover:border-red-500/50 hover:bg-red-500/10 hover:text-red-300 disabled:opacity-50"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Clear
                  </button>
                )}
              </div>
            </div>
          )}

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <div className="mb-1 flex items-center justify-between text-xs text-stone-300">
                <span>Intro clip length</span>
                <span className="font-mono text-amber-300">{state.introSeconds}s</span>
              </div>
              <LockableSlider
                id="audio-identify-intro-seconds"
                name="introSeconds"
                aria-label="Intro clip length in seconds"
                lockLabel="intro clip length"
                min={15}
                max={180}
                step={5}
                value={state.introSeconds}
                disabled={loading}
                onChange={(e) =>
                  setState((prev) => ({ ...prev, introSeconds: Number(e.target.value) }))
                }
              />
            </div>

            <div>
              <div className="mb-1 flex items-center justify-between text-xs text-stone-300">
                <span>Outro clip length (0 = off)</span>
                <span className="font-mono text-amber-300">{state.outroSeconds}s</span>
              </div>
              <LockableSlider
                id="audio-identify-outro-seconds"
                name="outroSeconds"
                aria-label="Outro clip length in seconds"
                lockLabel="outro clip length"
                min={0}
                max={120}
                step={5}
                value={state.outroSeconds}
                disabled={loading}
                onChange={(e) =>
                  setState((prev) => ({ ...prev, outroSeconds: Number(e.target.value) }))
                }
              />
            </div>
          </div>

          <div className="flex items-center justify-between gap-4 rounded-lg border border-stone-800/80 bg-stone-900/40 p-3">
            <div>
              <div className="text-sm font-medium text-stone-200">
                Auto-identify unmatched Inbox items
              </div>
              <p className="text-xs text-stone-400">
                Automatically listen to intro/outro credits during Inbox scans only when standard
                Auto-Match fails, is low-confidence, or lacks a narrator.
              </p>
            </div>
            <SettingSwitch
              checked={state.autoFallbackInInbox}
              label="Toggle automatic Inbox audio identification fallback"
              disabled={loading}
              onToggle={() => {
                setState((prev) => ({ ...prev, autoFallbackInInbox: !prev.autoFallbackInInbox }));
              }}
              className="mt-0"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={loading || saving || !isDirty}
              onClick={() =>
                void persist({
                  enabled: state.enabled,
                  provider: state.provider,
                  geminiModel: state.geminiModel,
                  openaiBaseUrl: state.openaiBaseUrl,
                  openaiModel: state.openaiModel,
                  introSeconds: state.introSeconds,
                  outroSeconds: state.outroSeconds,
                  autoFallbackInInbox: state.autoFallbackInInbox,
                  ...(apiKeyDraft.trim()
                    ? { apiKey: apiKeyDraft.trim() }
                    : pendingClearApiKey
                      ? { clearApiKey: true }
                      : {}),
                })
              }
              className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 px-3.5 py-2 text-xs font-semibold text-stone-950 transition hover:bg-amber-400 disabled:cursor-not-allowed disabled:opacity-40"
            >
              {showSavingSpinner ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Save className="h-3.5 w-3.5" />
              )}
              Save Settings
            </button>
            <button
              type="button"
              disabled={loading || testing}
              onClick={() => void handleTest()}
              className="inline-flex items-center gap-1.5 rounded-xl border border-stone-700 bg-stone-900 px-3 py-2 text-xs font-medium text-stone-200 transition hover:border-stone-600 hover:bg-stone-800 disabled:opacity-50"
            >
              {testing ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Plug className="h-3.5 w-3.5" />
              )}
              Test Connection
            </button>
            {isDirty && !saving && (
              <span className="text-xs font-medium text-amber-400">Unsaved changes</span>
            )}
          </div>

          {statusMessage && (
            <div
              role="status"
              className={`flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs ${
                statusMessage.kind === 'success'
                  ? 'border border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                  : 'border border-red-500/30 bg-red-500/10 text-red-300'
              }`}
            >
              {statusMessage.kind === 'success' ? (
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
              ) : (
                <AlertCircle className="h-3.5 w-3.5 shrink-0" />
              )}
              <span>{statusMessage.text}</span>
            </div>
          )}
        </div>
      </SettingsPanel>
    </div>
  );
}
