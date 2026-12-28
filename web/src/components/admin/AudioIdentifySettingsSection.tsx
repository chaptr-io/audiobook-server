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

const CUSTOM_GEMINI_MODEL_VALUE = '__custom__';
const LOCAL_WHISPER_BASE_URL = 'http://whisper:8000/v1';
const DEFAULT_LOCAL_WHISPER_MODEL = 'Systran/faster-whisper-small';

type UiProviderChoice = 'gemini' | 'local_whisper' | 'openai_compatible';

const LOCAL_WHISPER_MODELS: Array<{ value: string; label: string }> = [
  { value: 'Systran/faster-whisper-base', label: 'faster-whisper-base (Fastest on CPU)' },
  { value: 'Systran/faster-whisper-small', label: 'faster-whisper-small (Recommended)' },
  { value: 'Systran/faster-whisper-medium', label: 'faster-whisper-medium (Highest accuracy)' },
];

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
  const [apiKeyDraft, setApiKeyDraft] = useState('');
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

  const persist = async (patch: Parameters<typeof api.updateAudioIdentifySettings>[0]) => {
    if (saving) return;
    setSaving(true);
    try {
      const updated = await api.updateAudioIdentifySettings(patch);
      setState(updated);
      if (patch.apiKey !== undefined || patch.clearApiKey) {
        setApiKeyDraft('');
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
      const effectiveOpenaiModel =
        state.provider === 'openai_compatible' &&
        state.openaiBaseUrl.trim().replace(/\/+$/, '') === LOCAL_WHISPER_BASE_URL
          ? LOCAL_WHISPER_MODELS.some((m) => m.value === state.openaiModel)
            ? state.openaiModel
            : DEFAULT_LOCAL_WHISPER_MODEL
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

  const uiProviderChoice: UiProviderChoice =
    state.provider === 'gemini'
      ? 'gemini'
      : state.openaiBaseUrl.trim().replace(/\/+$/, '') === LOCAL_WHISPER_BASE_URL
        ? 'local_whisper'
        : 'openai_compatible';
  const effectiveDisplayModel =
    uiProviderChoice === 'local_whisper' &&
    !LOCAL_WHISPER_MODELS.some((m) => m.value === state.openaiModel)
      ? DEFAULT_LOCAL_WHISPER_MODEL
      : state.openaiModel;

  const summary = state.enabled
    ? uiProviderChoice === 'gemini'
      ? `Enabled · Gemini (${state.geminiModel})`
      : uiProviderChoice === 'local_whisper'
        ? `Enabled · Local Whisper (${effectiveDisplayModel})`
        : `Enabled · OpenAI-compatible (${state.openaiModel})`
    : 'Disabled (listen to intro/outro credits on demand)';

  return (
    <div id="audio-identify-settings">
      <SettingsPanel title="Audio Intro Identification" summary={summary} bodyClassName="p-4">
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
                const nextEnabled = !state.enabled;
                setState((prev) => ({ ...prev, enabled: nextEnabled }));
                void persist({ enabled: nextEnabled });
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
                    const nextModel = LOCAL_WHISPER_MODELS.some(
                      (m) => m.value === state.openaiModel
                    )
                      ? state.openaiModel
                      : DEFAULT_LOCAL_WHISPER_MODEL;
                    setState((prev) => ({
                      ...prev,
                      provider: 'openai_compatible',
                      openaiBaseUrl: LOCAL_WHISPER_BASE_URL,
                      openaiModel: nextModel,
                    }));
                    void persist({
                      provider: 'openai_compatible',
                      openaiBaseUrl: LOCAL_WHISPER_BASE_URL,
                      openaiModel: nextModel,
                    });
                    return;
                  }
                  if (choice === 'gemini') {
                    setState((prev) => ({ ...prev, provider: 'gemini' }));
                    void persist({ provider: 'gemini' });
                    return;
                  }
                  const nextUrl =
                    state.openaiBaseUrl.trim().replace(/\/+$/, '') === LOCAL_WHISPER_BASE_URL
                      ? 'https://api.openai.com/v1'
                      : state.openaiBaseUrl;
                  setState((prev) => ({
                    ...prev,
                    provider: 'openai_compatible',
                    openaiBaseUrl: nextUrl,
                  }));
                  void persist({ provider: 'openai_compatible', openaiBaseUrl: nextUrl });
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
              <div className="space-y-2">
                <div className="flex items-center justify-between">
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
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-amber-400 hover:text-amber-300 disabled:opacity-50"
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
                    void persist({ geminiModel: val });
                  }}
                  options={geminiModelOptions}
                />
                {customModelMode && (
                  <ClearableInput
                    id="audio-identify-gemini-model-custom"
                    aria-label="Custom Gemini model ID"
                    value={state.geminiModel}
                    placeholder="gemini-3.5-flash-lite"
                    disabled={loading}
                    onChange={(e) => setState((prev) => ({ ...prev, geminiModel: e.target.value }))}
                    onClear={() =>
                      setState((prev) => ({ ...prev, geminiModel: 'gemini-3.5-flash-lite' }))
                    }
                  />
                )}
              </div>
            ) : uiProviderChoice === 'local_whisper' ? (
              <div>
                <label
                  htmlFor="audio-identify-local-whisper-model"
                  className="mb-1 block text-xs font-medium text-stone-300"
                >
                  Local Whisper Model
                </label>
                <Select
                  id="audio-identify-local-whisper-model"
                  value={
                    LOCAL_WHISPER_MODELS.some((m) => m.value === state.openaiModel)
                      ? state.openaiModel
                      : DEFAULT_LOCAL_WHISPER_MODEL
                  }
                  disabled={loading}
                  onChange={(val) => {
                    setState((prev) => ({ ...prev, openaiModel: val }));
                    void persist({ openaiModel: val });
                  }}
                  options={LOCAL_WHISPER_MODELS}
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
            <p className="rounded-lg border border-stone-800 bg-stone-950/60 px-3 py-2 text-[11px] text-stone-400">
              Preconfigured for the optional Docker Whisper service at{' '}
              <code className="text-amber-300">{LOCAL_WHISPER_BASE_URL}</code> (no API key needed).
              Start it with{' '}
              <code className="text-stone-200">docker compose --profile whisper up -d</code> (or{' '}
              <code className="text-stone-200">./dev up --whisper</code> in dev).
            </p>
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
                  setState((prev) => ({
                    ...prev,
                    openaiBaseUrl: nextUrl,
                    openaiModel:
                      nextUrl.trim().replace(/\/+$/, '') === LOCAL_WHISPER_BASE_URL &&
                      prev.openaiModel === 'whisper-1'
                        ? DEFAULT_LOCAL_WHISPER_MODEL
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
                    value={apiKeyDraft}
                    placeholder={
                      state.hasApiKey
                        ? 'Saved — paste new key to replace'
                        : state.provider === 'gemini'
                          ? 'AIza...'
                          : 'sk-... (optional for local)'
                    }
                    disabled={loading}
                    onChange={(e) => setApiKeyDraft(e.target.value)}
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
                {state.hasApiKey && (
                  <button
                    type="button"
                    disabled={loading}
                    onClick={() => void persist({ clearApiKey: true })}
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
                const nextVal = !state.autoFallbackInInbox;
                setState((prev) => ({ ...prev, autoFallbackInInbox: nextVal }));
                void persist({ autoFallbackInInbox: nextVal });
              }}
              className="mt-0"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={loading || showSavingSpinner}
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
                  ...(apiKeyDraft.trim() ? { apiKey: apiKeyDraft.trim() } : {}),
                })
              }
              className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 px-3.5 py-2 text-xs font-semibold text-stone-950 transition hover:bg-amber-400 disabled:opacity-50"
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
