import { CheckCircle2, Eye, EyeOff, Loader2, Trash2 } from 'lucide-react';
import { type FormEvent, useEffect, useId, useState } from 'react';
import { ApiError, api } from '../../lib/api';
import { SettingsPanel } from '../settings/SettingsPanel';

interface GoogleBooksSettingsState {
  hasApiKey: boolean;
  configured: boolean;
  source: 'db' | 'env' | 'none';
}

interface GoogleBooksSettingsSectionProps {
  autoOpen?: boolean;
}

export function GoogleBooksSettingsSection({ autoOpen }: GoogleBooksSettingsSectionProps = {}) {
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

  useEffect(() => {
    let active = true;
    void api
      .getGoogleBooksSettings()
      .then((res) => {
        if (!active) return;
        setState(res);
      })
      .catch((err) => {
        if (!active) return;
        setStatusMessage({
          kind: 'error',
          text: err instanceof ApiError ? err.message : 'Failed to load Google Books settings',
        });
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    if (!apiKey.trim()) return;
    setSaving(true);
    setStatusMessage(null);
    try {
      const res = await api.updateGoogleBooksSettings({ apiKey: apiKey.trim() });
      setState(res);
      setApiKey('');
      setStatusMessage({ kind: 'success', text: 'Google Books API key saved.' });
    } catch (err) {
      setStatusMessage({
        kind: 'error',
        text: err instanceof ApiError ? err.message : 'Failed to save Google Books API key',
      });
    } finally {
      setSaving(false);
    }
  }

  async function handleClear() {
    setSaving(true);
    setStatusMessage(null);
    try {
      const res = await api.updateGoogleBooksSettings({ clear: true });
      setState(res);
      setApiKey('');
      setStatusMessage({
        kind: 'success',
        text:
          res.source === 'env'
            ? 'Cleared saved key; falling back to environment variable.'
            : 'Google Books API key cleared.',
      });
    } catch (err) {
      setStatusMessage({
        kind: 'error',
        text: err instanceof ApiError ? err.message : 'Failed to clear Google Books API key',
      });
    } finally {
      setSaving(false);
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
        bodyClassName="p-4"
      >
        <form onSubmit={handleSave} className="space-y-3">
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
                onChange={(e) => setApiKey(e.target.value)}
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

          {statusMessage && (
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
          )}

          <div className="flex flex-wrap items-center gap-2 pt-1">
            <button
              type="submit"
              disabled={saving || loading || !apiKey.trim()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-3 py-1.5 text-xs font-semibold text-stone-950 transition hover:bg-amber-400 disabled:opacity-50"
            >
              {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              Save
            </button>
            {state.source === 'db' && (
              <button
                type="button"
                onClick={() => void handleClear()}
                disabled={saving || loading}
                className="inline-flex items-center gap-1 rounded-lg border border-stone-700 px-2.5 py-1.5 text-xs font-medium text-stone-300 transition hover:border-red-500/50 hover:bg-red-500/10 hover:text-red-300 disabled:opacity-50"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Clear
              </button>
            )}
          </div>
        </form>
      </SettingsPanel>
    </div>
  );
}
