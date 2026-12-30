import {
  AlertCircle,
  BookOpen,
  CheckCircle2,
  ExternalLink,
  Eye,
  EyeOff,
  Loader2,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { ApiError } from '../../lib/api/client';
import { hardcoverApi } from '../../lib/api/hardcover';
import { formatRelativeTime } from '../../lib/format';
import type { HardcoverSettings } from '../../types/api';
import { ClearableInput } from '../ui/ClearableInput';
import { ConfirmModal } from '../ui/ConfirmModal';
import { SettingsPanel } from './SettingsPanel';

export function HardcoverSettingsTab() {
  const [settings, setSettings] = useState<HardcoverSettings | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [tokenInput, setTokenInput] = useState('');
  const [showToken, setShowToken] = useState(false);
  const [testing, setTesting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [syncingAll, setSyncingAll] = useState(false);
  const [forceResyncAll, setForceResyncAll] = useState(false);
  const [disconnectModalOpen, setDisconnectModalOpen] = useState(false);

  const [statusMessage, setStatusMessage] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  const [minProgressDraft, setMinProgressDraft] = useState('5');
  const [minConfidenceDraft, setMinConfidenceDraft] = useState('85');

  const loadSettings = useCallback(async () => {
    setLoadError(null);
    try {
      const data = await hardcoverApi.getHardcoverSettings();
      setSettings(data);
      setMinProgressDraft(String(data.minProgressPercent));
      setMinConfidenceDraft(String(Math.round(data.minMatchConfidence * 100)));
    } catch (err) {
      setLoadError(err instanceof ApiError ? err.message : 'Failed to load Hardcover settings');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadSettings();
  }, [loadSettings]);

  const handleTest = async () => {
    setTesting(true);
    setStatusMessage(null);
    try {
      const res = await hardcoverApi.testHardcoverConnection(tokenInput.trim() || undefined);
      if (res.ok && res.user) {
        setStatusMessage({
          type: 'success',
          text: `Connected to Hardcover as @${res.user.username}.`,
        });
      } else {
        setStatusMessage({
          type: 'error',
          text: res.error || 'Could not authenticate with Hardcover.',
        });
      }
    } catch (err) {
      setStatusMessage({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Connection test failed',
      });
    } finally {
      setTesting(false);
    }
  };

  const handleSaveToken = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = tokenInput.trim();
    if (!trimmed) return;
    setSaving(true);
    setStatusMessage(null);
    try {
      const updated = await hardcoverApi.updateHardcoverSettings({
        token: trimmed,
        enabled: true,
      });
      setSettings(updated);
      setTokenInput('');
      setStatusMessage({
        type: 'success',
        text: updated.hardcoverUsername
          ? `Connected to Hardcover as @${updated.hardcoverUsername}.`
          : 'Hardcover token saved.',
      });
    } catch (err) {
      setStatusMessage({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Failed to save Hardcover token',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleToggle = async (patch: {
    enabled?: boolean;
    autoSync?: boolean;
    syncReviews?: boolean;
  }) => {
    if (!settings) return;
    setSaving(true);
    setStatusMessage(null);
    try {
      const updated = await hardcoverApi.updateHardcoverSettings(patch);
      setSettings(updated);
    } catch (err) {
      setStatusMessage({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Failed to update setting',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleMinProgressBlur = async () => {
    if (!settings) return;
    const parsed = Number.parseFloat(minProgressDraft);
    const clamped = Number.isFinite(parsed) ? Math.max(0, Math.min(100, parsed)) : 5;
    setMinProgressDraft(String(clamped));
    if (clamped === settings.minProgressPercent) return;
    setSaving(true);
    setStatusMessage(null);
    try {
      const updated = await hardcoverApi.updateHardcoverSettings({ minProgressPercent: clamped });
      setSettings(updated);
    } catch (err) {
      setStatusMessage({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Failed to update threshold',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleMinConfidenceBlur = async () => {
    if (!settings) return;
    const parsed = Number.parseFloat(minConfidenceDraft);
    const clampedPercent = Number.isFinite(parsed)
      ? Math.round(Math.max(0, Math.min(100, parsed)))
      : 85;
    setMinConfidenceDraft(String(clampedPercent));
    const nextConfidence = clampedPercent / 100;
    if (Math.round(settings.minMatchConfidence * 100) === clampedPercent) return;
    setSaving(true);
    setStatusMessage(null);
    try {
      const updated = await hardcoverApi.updateHardcoverSettings({
        minMatchConfidence: nextConfidence,
      });
      setSettings(updated);
    } catch (err) {
      setStatusMessage({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Failed to update match confidence',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleDisconnect = async () => {
    setSaving(true);
    setStatusMessage(null);
    try {
      const updated = await hardcoverApi.updateHardcoverSettings({ clearToken: true });
      setSettings(updated);
      setTokenInput('');
      setDisconnectModalOpen(false);
      setStatusMessage({ type: 'success', text: 'Disconnected from Hardcover.' });
    } catch (err) {
      setStatusMessage({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Failed to disconnect',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleSyncAll = async () => {
    setSyncingAll(true);
    setStatusMessage(null);
    try {
      await hardcoverApi.startHardcoverSyncAll({ force: forceResyncAll });
      setStatusMessage({
        type: 'success',
        text: forceResyncAll
          ? 'Force Hardcover re-sync started — track live progress in the toast.'
          : 'Hardcover sync started (skipping unchanged books) — track live progress in the toast.',
      });
    } catch (err) {
      setStatusMessage({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Failed to start Hardcover sync',
      });
    } finally {
      setSyncingAll(false);
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center rounded-xl border border-stone-800 bg-stone-900/60 p-8 text-sm text-stone-400">
        <Loader2 className="mr-2 h-4 w-4 animate-spin text-amber-400" />
        Loading Hardcover settings…
      </div>
    );
  }

  if (loadError || !settings) {
    return (
      <div className="rounded-xl border border-rose-500/30 bg-rose-950/20 p-4 text-sm text-rose-300">
        {loadError || 'Unable to load Hardcover settings.'}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Connection Card */}
      <SettingsPanel
        title="Hardcover Account"
        summary={
          settings.hasToken
            ? settings.hardcoverUsername
              ? `@${settings.hardcoverUsername}`
              : 'Connected'
            : 'Not connected'
        }
        bodyClassName="space-y-4 p-4"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <BookOpen className="h-4 w-4 text-amber-400" />
              <h2 className="text-sm font-semibold text-stone-100">Hardcover Account</h2>
              {settings.hasToken && (
                <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[11px] font-medium text-emerald-300">
                  <CheckCircle2 className="h-3 w-3" />
                  {settings.hardcoverUsername
                    ? `Connected as @${settings.hardcoverUsername}`
                    : 'Connected'}
                </span>
              )}
            </div>
            <p className="mt-1 text-xs leading-relaxed text-stone-400">
              Automatically sync your listening progress and finished audiobooks to{' '}
              <a
                href="https://hardcover.app/account/api"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-amber-300 transition hover:text-amber-200"
              >
                Hardcover
                <ExternalLink className="h-3 w-3" />
              </a>
              . Your API token is stored encrypted on the server and never returned to the browser.
            </p>
          </div>
          {settings.hasToken && (
            <button
              type="button"
              onClick={() => setDisconnectModalOpen(true)}
              disabled={saving}
              className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-1.5 text-xs font-medium text-rose-300 transition hover:bg-rose-500/20 disabled:opacity-50"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Disconnect
            </button>
          )}
        </div>

        <form onSubmit={handleSaveToken} className="space-y-3">
          <div>
            <label
              htmlFor="hardcover-api-token"
              className="mb-1.5 block text-xs font-medium text-stone-300"
            >
              {settings.hasToken ? 'Replace API Token' : 'Personal Access Token'}
            </label>
            <div className="flex flex-col gap-2 sm:flex-row">
              <div className="relative flex-1">
                {showToken ? (
                  <ClearableInput
                    id="hardcover-api-token"
                    name="hardcoverApiToken"
                    type="text"
                    value={tokenInput}
                    onChange={(e) => setTokenInput(e.target.value)}
                    onClear={() => setTokenInput('')}
                    placeholder={
                      settings.hasToken
                        ? 'Saved — paste new token to replace'
                        : 'Paste your Hardcover API token'
                    }
                    autoComplete="off"
                    spellCheck={false}
                    className={`w-full rounded-lg border border-stone-700 bg-stone-950 px-3 py-2 ${tokenInput ? 'pr-16' : 'pr-3'} text-sm text-stone-100 placeholder-stone-500 focus:border-amber-500 focus:outline-none`}
                  />
                ) : (
                  <input
                    id="hardcover-api-token"
                    name="hardcoverApiToken"
                    type="password"
                    value={tokenInput}
                    onChange={(e) => setTokenInput(e.target.value)}
                    placeholder={
                      settings.hasToken
                        ? 'Saved — paste new token to replace'
                        : 'Paste your Hardcover API token'
                    }
                    autoComplete="new-password"
                    spellCheck={false}
                    className={`w-full rounded-lg border border-stone-700 bg-stone-950 px-3 py-2 ${tokenInput ? 'pr-10' : 'pr-3'} text-sm text-stone-100 placeholder-stone-500 focus:border-amber-500 focus:outline-none`}
                  />
                )}
                {tokenInput && (
                  <button
                    type="button"
                    onClick={() => setShowToken((v) => !v)}
                    aria-label={showToken ? 'Hide API token' : 'Show API token'}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-1 text-stone-400 transition hover:text-stone-200"
                  >
                    {showToken ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                )}
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleTest()}
                  disabled={testing || (!tokenInput.trim() && !settings.hasToken)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-stone-700 bg-stone-800 px-3 py-2 text-xs font-medium text-stone-200 transition hover:bg-stone-700 disabled:opacity-50"
                >
                  {testing && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  Test
                </button>
                <button
                  type="submit"
                  disabled={saving || !tokenInput.trim()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-3.5 py-2 text-xs font-semibold text-stone-950 transition hover:bg-amber-400 disabled:opacity-50"
                >
                  {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  {settings.hasToken ? 'Update Token' : 'Connect'}
                </button>
              </div>
            </div>
          </div>
        </form>

        {statusMessage && (
          <div
            className={`flex items-start gap-2 rounded-lg border px-3 py-2 text-xs ${
              statusMessage.type === 'success'
                ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                : 'border-rose-500/30 bg-rose-500/10 text-rose-300'
            }`}
          >
            {statusMessage.type === 'success' ? (
              <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            ) : (
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            )}
            <span>{statusMessage.text}</span>
          </div>
        )}

        {settings.lastError && (
          <div className="flex items-start gap-2 rounded-lg border border-rose-500/30 bg-rose-950/30 px-3 py-2 text-xs text-rose-300">
            <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <div>
              <span className="font-medium">Last sync error:</span> {settings.lastError}
            </div>
          </div>
        )}
      </SettingsPanel>

      {/* Sync Preferences */}
      <SettingsPanel title="Sync Preferences" summary={settings.enabled ? 'Enabled' : 'Disabled'}>
        <div className="flex items-center justify-between gap-3 p-4">
          <div>
            <label htmlFor="hardcover-enabled" className="text-sm font-medium text-stone-100">
              Enable Hardcover Sync
            </label>
            <p className="mt-0.5 text-xs text-stone-400">
              Show Hardcover match/sync controls on book pages and allow syncing your progress.
            </p>
          </div>
          <input
            id="hardcover-enabled"
            name="hardcoverEnabled"
            type="checkbox"
            checked={settings.enabled}
            disabled={!settings.hasToken || saving}
            onChange={(e) => void handleToggle({ enabled: e.target.checked })}
            className="h-4 w-4 rounded border-stone-600 bg-stone-950 text-amber-500 focus:ring-amber-500 disabled:opacity-40"
          />
        </div>

        <div className="flex items-center justify-between gap-3 p-4">
          <div>
            <label htmlFor="hardcover-auto-sync" className="text-sm font-medium text-stone-100">
              Auto-sync on playback &amp; finish
            </label>
            <p className="mt-0.5 text-xs text-stone-400">
              Automatically push listening progress (throttled) and mark books Read when finished.
            </p>
          </div>
          <input
            id="hardcover-auto-sync"
            name="hardcoverAutoSync"
            type="checkbox"
            checked={settings.autoSync}
            disabled={!settings.hasToken || !settings.enabled || saving}
            onChange={(e) => void handleToggle({ autoSync: e.target.checked })}
            className="h-4 w-4 rounded border-stone-600 bg-stone-950 text-amber-500 focus:ring-amber-500 disabled:opacity-40"
          />
        </div>

        <div className="flex items-center justify-between gap-3 p-4">
          <div>
            <label htmlFor="hardcover-sync-reviews" className="text-sm font-medium text-stone-100">
              Sync written reviews (two-way)
            </label>
            <p className="mt-0.5 text-xs text-stone-400">
              Sync your written reviews to and from Hardcover alongside star ratings. Note:
              Hardcover reviews are public on your Hardcover profile.
            </p>
          </div>
          <input
            id="hardcover-sync-reviews"
            name="hardcoverSyncReviews"
            type="checkbox"
            checked={settings.syncReviews}
            disabled={!settings.hasToken || !settings.enabled || saving}
            onChange={(e) => void handleToggle({ syncReviews: e.target.checked })}
            className="h-4 w-4 rounded border-stone-600 bg-stone-950 text-amber-500 focus:ring-amber-500 disabled:opacity-40"
          />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 p-4">
          <div>
            <label htmlFor="hardcover-min-progress" className="text-sm font-medium text-stone-100">
              Minimum progress threshold (%)
            </label>
            <p className="mt-0.5 text-xs text-stone-400">
              Only sync books once you&apos;ve listened past this percentage (finished books always
              sync).
            </p>
          </div>
          <input
            id="hardcover-min-progress"
            name="hardcoverMinProgress"
            type="number"
            min={0}
            max={100}
            step={1}
            value={minProgressDraft}
            disabled={!settings.hasToken || saving}
            onChange={(e) => setMinProgressDraft(e.target.value)}
            onBlur={() => void handleMinProgressBlur()}
            className="w-20 rounded-lg border border-stone-700 bg-stone-950 px-2.5 py-1.5 text-right text-sm text-stone-100 focus:border-amber-500 focus:outline-none disabled:opacity-40"
          />
        </div>

        <div className="flex items-center justify-between gap-4 p-4">
          <div>
            <label
              htmlFor="hardcover-min-confidence"
              className="text-sm font-medium text-stone-100"
            >
              Minimum auto-match confidence (%)
            </label>
            <p className="mt-0.5 text-xs text-stone-400">
              Minimum title/author match score required to automatically link unlinked books
              (ASIN/ISBN matches always link).
            </p>
          </div>
          <input
            id="hardcover-min-confidence"
            name="hardcoverMinConfidence"
            type="number"
            min={0}
            max={100}
            step={5}
            value={minConfidenceDraft}
            disabled={!settings.hasToken || saving}
            onChange={(e) => setMinConfidenceDraft(e.target.value)}
            onBlur={() => void handleMinConfidenceBlur()}
            className="w-20 rounded-lg border border-stone-700 bg-stone-950 px-2.5 py-1.5 text-right text-sm text-stone-100 focus:border-amber-500 focus:outline-none disabled:opacity-40"
          />
        </div>
      </SettingsPanel>

      {/* Bulk Sync & Stats */}
      <SettingsPanel title="Sync Library Progress" summary={`${settings.syncedBooksCount} synced`}>
        <div className="space-y-3 p-4">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="space-y-1">
              <p className="text-sm font-medium text-stone-100">Sync Library Progress</p>
              <p className="text-xs text-stone-400">
                Matched: <span className="text-stone-200">{settings.matchedBooksCount}</span> •
                Synced: <span className="text-stone-200">{settings.syncedBooksCount}</span> • Last
                sync:{' '}
                <span className="text-stone-200">
                  {formatRelativeTime(settings.lastSyncedAt, {
                    emptyLabel: 'Never',
                    justNowLabel: 'Just now',
                    fallbackRaw: true,
                    maxDaysBeforeDate: 1,
                  })}
                </span>
              </p>
            </div>
            <button
              type="button"
              onClick={() => void handleSyncAll()}
              disabled={!settings.hasToken || syncingAll}
              className="inline-flex items-center gap-2 rounded-lg bg-amber-500 px-4 py-2 text-xs font-semibold text-stone-950 transition hover:bg-amber-400 disabled:opacity-50"
            >
              {syncingAll ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <RefreshCw className="h-3.5 w-3.5" />
              )}
              Sync All Now
            </button>
          </div>
          <p className="text-xs leading-relaxed text-stone-400">
            Pushes your listening progress one-way to Hardcover for finished books and books at or
            above {settings.minProgressPercent}% progress. Unlinked books are auto-matched by
            ASIN/ISBN or title and author, then updated as Currently Reading or Read (unmatched
            books can be linked manually on the book page). Unchanged books are skipped unless force
            re-sync is checked below.
          </p>
        </div>

        <label
          htmlFor="hardcover-force-resync"
          className="flex cursor-pointer items-center gap-2 p-4 text-xs text-stone-400"
        >
          <input
            id="hardcover-force-resync"
            name="hardcoverForceResync"
            type="checkbox"
            checked={forceResyncAll}
            disabled={!settings.hasToken || syncingAll}
            onChange={(e) => setForceResyncAll(e.target.checked)}
            className="h-3.5 w-3.5 rounded border-stone-600 bg-stone-950 text-amber-500 focus:ring-amber-500 disabled:opacity-40"
          />
          <span>Force re-sync books whose progress hasn&apos;t changed since the last sync</span>
        </label>
      </SettingsPanel>

      {disconnectModalOpen && (
        <ConfirmModal
          title="Disconnect Hardcover?"
          message="This removes your saved Hardcover API token and disables automatic progress syncing. Your existing book links will be preserved if you reconnect later."
          confirmLabel="Disconnect"
          tone="danger"
          busy={saving}
          onClose={() => setDisconnectModalOpen(false)}
          onConfirm={() => void handleDisconnect()}
        />
      )}
    </div>
  );
}
