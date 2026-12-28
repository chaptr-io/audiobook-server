import { CheckCircle2, Eye, EyeOff, Loader2, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { ApiError, api } from '../../lib/api';
import { useAppQuery } from '../../lib/query-client';
import { queryKeys } from '../../lib/query-keys';
import { SettingsPanel } from '../settings/SettingsPanel';

const API_KEY_AUTO_SAVE_DEBOUNCE_MS = 800;

interface GoogleBooksSettingsState {
  hasApiKey: boolean;
  configured: boolean;
  source: 'db' | 'env' | 'none';
}

interface GoogleBooksSettingsSectionProps {
  autoOpen?: boolean;
  autoOpenKey?: number;
}

export function GoogleBooksSettingsSection({
  autoOpen,
  autoOpenKey,
}: GoogleBooksSettingsSectionProps = {}) {
  const apiKeyInputId = useId();

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [showKey, setShowKey] = useState(false);
  const [state, setState] = useState<GoogleBooksSettingsState>({
    hasApiKey: false,
    configured: false,
    source: 'none',
  });
  const [apiKey, setApiKey] = useState('');
  const [statusMessage, setStatusMessage] = useState<{
    kind: 'success' | 'error';
    text: string;
  } | null>(null);

  const mountedRef = useRef(true);
  const focusedRef = useRef(false);
  const apiKeyRef = useRef('');
  const lastSavedKeyRef = useRef<string | null>(null);
  const saveVersionRef = useRef(0);
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearDebounceTimer = useCallback(() => {
    if (debounceTimerRef.current !== null) {
      clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (debounceTimerRef.current !== null) {
        clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
      const trimmed = apiKeyRef.current.trim();
      if (trimmed && trimmed !== lastSavedKeyRef.current) {
        void api.updateGoogleBooksSettings({ apiKey: trimmed }).catch(() => {});
      }
    };
  }, []);

  const settingsQuery = useAppQuery({
    queryKey: queryKeys.admin.googleBooksSettings(),
    queryFn: () => api.getGoogleBooksSettings(),
  });

  useEffect(() => {
    if (!settingsQuery.data) return;
    if (saveVersionRef.current > 0) return;
    setState(settingsQuery.data);
    setLoading(false);
  }, [settingsQuery.data]);

  useEffect(() => {
    if (!settingsQuery.isError) return;
    setStatusMessage({
      kind: 'error',
      text:
        settingsQuery.error instanceof ApiError
          ? settingsQuery.error.message
          : 'Failed to load Google Books settings',
    });
    setLoading(false);
  }, [settingsQuery.isError, settingsQuery.error]);

  const saveApiKey = useCallback(async (rawKey: string, options?: { clearAfterSave?: boolean }) => {
    const trimmed = rawKey.trim();
    if (!trimmed) return;
    if (lastSavedKeyRef.current === trimmed) {
      if (options?.clearAfterSave) {
        apiKeyRef.current = '';
        setApiKey('');
        setShowKey(false);
        lastSavedKeyRef.current = null;
      }
      return;
    }

    const version = ++saveVersionRef.current;
    setSaving(true);
    setStatusMessage(null);
    try {
      const res = await api.updateGoogleBooksSettings({ apiKey: trimmed });
      if (!mountedRef.current) return;
      if (saveVersionRef.current === version) {
        setState(res);
        lastSavedKeyRef.current = trimmed;
        if (options?.clearAfterSave || !focusedRef.current) {
          apiKeyRef.current = '';
          setApiKey('');
          setShowKey(false);
          lastSavedKeyRef.current = null;
        }
        setStatusMessage({ kind: 'success', text: 'Google Books API key saved.' });
      }
    } catch (err) {
      if (!mountedRef.current) return;
      if (saveVersionRef.current === version) {
        setStatusMessage({
          kind: 'error',
          text: err instanceof ApiError ? err.message : 'Failed to save Google Books API key',
        });
      }
    } finally {
      if (mountedRef.current && saveVersionRef.current === version) {
        setSaving(false);
      }
    }
  }, []);

  async function handleClear() {
    clearDebounceTimer();
    const version = ++saveVersionRef.current;
    lastSavedKeyRef.current = null;
    apiKeyRef.current = '';
    setApiKey('');
    setShowKey(false);
    setSaving(true);
    setStatusMessage(null);
    try {
      const res = await api.updateGoogleBooksSettings({ clear: true });
      if (!mountedRef.current || saveVersionRef.current !== version) return;
      setState(res);
      setStatusMessage({
        kind: 'success',
        text:
          res.source === 'env'
            ? 'Cleared saved key; falling back to environment variable.'
            : 'Google Books API key cleared.',
      });
    } catch (err) {
      if (!mountedRef.current || saveVersionRef.current !== version) return;
      setStatusMessage({
        kind: 'error',
        text: err instanceof ApiError ? err.message : 'Failed to clear Google Books API key',
      });
    } finally {
      if (mountedRef.current && saveVersionRef.current === version) {
        setSaving(false);
      }
    }
  }

  const summary = loading
    ? 'Loading...'
    : state.configured
      ? state.source === 'env'
        ? 'Configured (env)'
        : 'Configured'
      : 'Anonymous (no key)';

  return (
    <div id="google-books-settings">
      <SettingsPanel
        title="Google Books Metadata Provider"
        summary={summary}
        autoOpen={autoOpen}
        autoOpenKey={autoOpenKey}
        bodyClassName="p-4"
      >
        <div className="space-y-3">
          <p className="text-xs text-stone-400">
            Optional Google Books API key to avoid anonymous rate limits (HTTP 429) during metadata
            matching. Google Books still works without a key.
          </p>

          <div className="max-w-md space-y-1">
            <label htmlFor={apiKeyInputId} className="block text-xs font-medium text-stone-300">
              API Key
            </label>
            <div className="relative">
              <input
                id={apiKeyInputId}
                type={showKey ? 'text' : 'password'}
                value={apiKey}
                disabled={loading}
                onFocus={() => {
                  focusedRef.current = true;
                }}
                onChange={(e) => {
                  const next = e.target.value;
                  apiKeyRef.current = next;
                  setApiKey(next);
                  clearDebounceTimer();
                  const trimmed = next.trim();
                  if (trimmed && trimmed !== lastSavedKeyRef.current) {
                    debounceTimerRef.current = setTimeout(() => {
                      debounceTimerRef.current = null;
                      void saveApiKey(next);
                    }, API_KEY_AUTO_SAVE_DEBOUNCE_MS);
                  }
                }}
                onBlur={() => {
                  focusedRef.current = false;
                  clearDebounceTimer();
                  if (apiKeyRef.current.trim()) {
                    void saveApiKey(apiKeyRef.current, { clearAfterSave: true });
                  }
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    clearDebounceTimer();
                    if (apiKeyRef.current.trim()) {
                      void saveApiKey(apiKeyRef.current, { clearAfterSave: true });
                    }
                  }
                }}
                placeholder={
                  state.hasApiKey ? 'Saved — paste new key to replace' : 'Google Books API Key'
                }
                autoComplete="new-password"
                className={`w-full rounded-lg border border-stone-700 bg-stone-950/70 px-3 py-1.5 ${apiKey ? 'pr-9' : 'pr-3'} text-sm text-stone-100 placeholder-stone-500 focus:border-amber-500 focus:outline-none`}
              />
              {apiKey && (
                <button
                  type="button"
                  onClick={() => setShowKey((prev) => !prev)}
                  aria-label={showKey ? 'Hide API key' : 'Show API key'}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-stone-400 hover:text-stone-200"
                >
                  {showKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              )}
            </div>
          </div>

          <div aria-live="polite">
            {saving ? (
              <div className="flex items-center gap-1.5 text-xs text-stone-400">
                <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
                <span>Saving…</span>
              </div>
            ) : (
              statusMessage && (
                <div
                  className={`flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs ${
                    statusMessage.kind === 'success'
                      ? 'border border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                      : 'border border-red-500/30 bg-red-500/10 text-red-300'
                  }`}
                >
                  {statusMessage.kind === 'success' && (
                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                  )}
                  <span>{statusMessage.text}</span>
                </div>
              )
            )}
          </div>

          {state.source === 'db' && (
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => void handleClear()}
                disabled={saving || loading}
                className="inline-flex items-center gap-1 rounded-lg border border-stone-700 px-2.5 py-1.5 text-xs font-medium text-stone-300 transition hover:border-red-500/50 hover:bg-red-500/10 hover:text-red-300 disabled:opacity-50"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Clear
              </button>
            </div>
          )}
        </div>
      </SettingsPanel>
    </div>
  );
}
