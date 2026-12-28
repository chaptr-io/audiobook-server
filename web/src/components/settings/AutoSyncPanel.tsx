import {
  AlertCircle,
  ArrowDownToLine,
  ArrowLeftRight,
  ArrowUpFromLine,
  CheckCircle2,
  Clock,
  Eye,
  EyeOff,
  Link2,
  Loader2,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import { type FormEvent, useCallback, useEffect, useId, useRef, useState } from 'react';
import { useAuth } from '../../context/AuthContext';
import { ApiError, api } from '../../lib/api';
import { formatRelativeTime } from '../../lib/format';
import { useAppQuery, useAppQueryClient } from '../../lib/query-client';
import { queryKeys } from '../../lib/query-keys';
import { isBatchJobRunning } from '../../lib/toast-stack';
import type {
  BatchJob,
  RunAutoSyncResponse,
  UserAutoSyncSettings,
  UserDataRemoteDirection,
  UserDataSyncCategory,
} from '../../types/api';
import { ClearableInput } from '../ui/ClearableInput';
import { ConfirmModal } from '../ui/ConfirmModal';
import { Select } from '../ui/Select';
import { SettingsPanel } from './SettingsPanel';
import { getSyncDirectionLabels, SyncSummaryCard } from './SyncSummaryCard';

const INTERVAL_OPTIONS = [
  { value: 15, label: 'Every 15 minutes' },
  { value: 30, label: 'Every 30 minutes' },
  { value: 60, label: 'Every hour' },
  { value: 360, label: 'Every 6 hours' },
  { value: 720, label: 'Every 12 hours' },
  { value: 1440, label: 'Once a day' },
];

function formatFutureRelative(iso: string | null): string {
  if (!iso) return 'Not scheduled';
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return iso;
  const diffMin = Math.round((ms - Date.now()) / 60_000);
  if (diffMin <= 0) return 'Due shortly';
  if (diffMin < 60) return `in ${diffMin}m`;
  const hrs = Math.round(diffMin / 60);
  if (hrs < 24) return `in ${hrs}h`;
  return new Date(ms).toLocaleString();
}

export interface AutoSyncPanelProps {
  selectedCategories: UserDataSyncCategory[];
  onConnectedChange?: (connected: boolean) => void;
  batchJobs?: BatchJob[];
  onBatchJobStarted?: (job: BatchJob) => void;
}

export function AutoSyncPanel({
  selectedCategories,
  onConnectedChange,
  batchJobs = [],
  onBatchJobStarted,
}: AutoSyncPanelProps) {
  const { user } = useAuth();
  const urlId = useId();
  const usernameId = useId();
  const passwordId = useId();
  const intervalId = useId();
  const autoToggleId = useId();

  const [settings, setSettings] = useState<UserAutoSyncSettings | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Connect form state
  const [remoteUrl, setRemoteUrl] = useState('');
  const [remoteUsername, setRemoteUsername] = useState(user?.username ?? '');
  const [remotePassword, setRemotePassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [connectDirection, setConnectDirection] =
    useState<UserDataRemoteDirection>('bidirectional');
  const [connectInterval, setConnectInterval] = useState(60);
  const [connectAutoEnabled, setConnectAutoEnabled] = useState(true);
  const [connecting, setConnecting] = useState(false);

  // Connected actions state
  const [saving, setSaving] = useState(false);
  const [running, setRunning] = useState<'preview' | 'apply' | null>(null);
  const [disconnecting, setDisconnecting] = useState(false);
  const [disconnectModalOpen, setDisconnectModalOpen] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [runResult, setRunResult] = useState<RunAutoSyncResponse | null>(null);

  const activeSyncJob =
    batchJobs.find((job) => job.kind === 'server_sync' && isBatchJobRunning(job.status)) ?? null;
  const isAnySyncRunning = running !== null || activeSyncJob !== null;
  const trackedJobIdRef = useRef<string | null>(null);
  const handledTerminalJobIdsRef = useRef<Set<string>>(
    new Set(
      batchJobs
        .filter((job) => job.kind === 'server_sync' && !isBatchJobRunning(job.status))
        .map((job) => job.jobId)
    )
  );

  const queryClient = useAppQueryClient();
  const autoSyncQuery = useAppQuery({
    queryKey: queryKeys.settings.autoSync(),
    queryFn: () => api.getAutoSyncSettings(),
  });

  useEffect(() => {
    if (!autoSyncQuery.data) return;
    const data = autoSyncQuery.data;
    setSettings(data);
    setLoading(false);
    setLoadError(null);
    onConnectedChange?.(data.connected);
    if (!data.connected && data.remoteUrl) {
      setRemoteUrl(data.remoteUrl);
    }
    if (!data.connected && data.remoteUsername) {
      setRemoteUsername(data.remoteUsername);
    }
  }, [autoSyncQuery.data, onConnectedChange]);

  useEffect(() => {
    if (!autoSyncQuery.isError) return;
    setLoadError(
      autoSyncQuery.error instanceof ApiError
        ? autoSyncQuery.error.message
        : 'Failed to load auto-sync settings.'
    );
    setLoading(false);
  }, [autoSyncQuery.isError, autoSyncQuery.error]);

  const loadSettings = useCallback(async () => {
    setLoadError(null);
    await queryClient.invalidateQueries({ queryKey: queryKeys.settings.autoSync() });
  }, [queryClient]);

  useEffect(() => {
    for (const job of batchJobs) {
      if (job.kind !== 'server_sync' || isBatchJobRunning(job.status)) continue;
      if (handledTerminalJobIdsRef.current.has(job.jobId)) continue;
      handledTerminalJobIdsRef.current.add(job.jobId);

      const isTrackedHere = trackedJobIdRef.current === job.jobId;
      if (isTrackedHere) {
        trackedJobIdRef.current = null;
      }

      if (job.status === 'completed') {
        void api
          .getServerSyncJobResult(job.jobId)
          .then((res) => {
            if (res.settings) {
              setRunResult({ ...res, settings: res.settings });
              setSettings(res.settings);
              onConnectedChange?.(res.settings.connected);
            } else if (isTrackedHere) {
              void loadSettings();
            }
          })
          .catch(() => {
            void loadSettings();
          });
      } else if (isTrackedHere) {
        if (job.status === 'failed' && job.error) {
          setErrorMsg(job.error);
        }
        void loadSettings();
      }
    }
  }, [batchJobs, loadSettings, onConnectedChange]);

  const handleConnect = async (e: FormEvent) => {
    e.preventDefault();
    if (selectedCategories.length === 0) {
      setErrorMsg('Select at least one category above before connecting.');
      return;
    }
    const trimmedUrl = remoteUrl.trim();
    const trimmedUser = remoteUsername.trim();
    if (!trimmedUrl || !trimmedUser || !remotePassword) {
      setErrorMsg('Enter the remote server URL, username, and password.');
      return;
    }

    setConnecting(true);
    setErrorMsg(null);
    setRunResult(null);
    try {
      const updated = await api.connectAutoSync({
        remoteUrl: trimmedUrl,
        username: trimmedUser,
        password: remotePassword,
        direction: connectDirection,
        categories: selectedCategories,
        autoSyncEnabled: connectAutoEnabled,
        intervalMinutes: connectInterval,
      });
      setSettings(updated);
      setRemotePassword('');
      onConnectedChange?.(updated.connected);
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : 'Failed to connect to remote server.');
    } finally {
      setConnecting(false);
    }
  };

  const handleUpdate = async (patch: {
    direction?: UserDataRemoteDirection;
    autoSyncEnabled?: boolean;
    intervalMinutes?: number;
    categories?: UserDataSyncCategory[];
  }) => {
    setSaving(true);
    setErrorMsg(null);
    try {
      const updated = await api.updateAutoSyncSettings(patch);
      setSettings(updated);
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : 'Failed to update auto-sync settings.');
    } finally {
      setSaving(false);
    }
  };

  const handleRun = async (dryRun: boolean) => {
    if (selectedCategories.length === 0) {
      setErrorMsg('Select at least one category above to sync.');
      return;
    }
    setRunning(dryRun ? 'preview' : 'apply');
    setErrorMsg(null);
    try {
      if (dryRun) {
        const res = await api.runAutoSync({
          dryRun: true,
          categories: selectedCategories,
        });
        setRunResult(res);
        setSettings(res.settings);
        onConnectedChange?.(res.settings.connected);
      } else {
        const job = await api.runAutoSyncAsync({
          dryRun: false,
          categories: selectedCategories,
        });
        trackedJobIdRef.current = job.jobId;
        onBatchJobStarted?.(job);
      }
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : 'Sync failed.');
      void loadSettings();
    } finally {
      setRunning(null);
    }
  };

  const handleDisconnect = async () => {
    setDisconnecting(true);
    setErrorMsg(null);
    try {
      const updated = await api.disconnectAutoSync();
      setSettings(updated);
      setRunResult(null);
      setDisconnectModalOpen(false);
      onConnectedChange?.(false);
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : 'Failed to disconnect.');
    } finally {
      setDisconnecting(false);
    }
  };

  const summaryBadge = loading
    ? 'Loading...'
    : settings?.connected
      ? settings.autoSyncEnabled
        ? `Auto · ${settings.direction === 'bidirectional' ? 'Bi-directional' : settings.direction}`
        : 'Connected (Manual)'
      : 'Not Connected';

  return (
    <SettingsPanel
      title="Auto-Sync & Saved Remote Server"
      summary={summaryBadge}
      defaultOpen={false}
      bodyClassName="space-y-4 p-4"
    >
      {loading ? (
        <div className="flex items-center gap-2 py-4 text-xs text-stone-400">
          <Loader2 className="h-4 w-4 animate-spin text-amber-400" />
          Loading auto-sync configuration...
        </div>
      ) : loadError ? (
        <div className="flex items-start gap-2 rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-300">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{loadError}</span>
        </div>
      ) : !settings?.connected ? (
        <form onSubmit={handleConnect} className="space-y-4">
          <p className="text-xs leading-relaxed text-stone-400">
            Connect once to your other Advanced Audiobook Server (e.g., dev ↔ prod) to enable
            automatic <strong className="text-stone-200">Bi-directional Smart Merge</strong> syncing
            on a schedule. Your password is never saved—only an encrypted, revocable session token
            is stored (revocable anytime from the remote server&apos;s Devices tab).
          </p>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <label htmlFor={urlId} className="mb-1.5 block text-xs font-medium text-stone-300">
                Remote Server URL
              </label>
              <ClearableInput
                id={urlId}
                name="autoSyncRemoteUrl"
                type="url"
                value={remoteUrl}
                onChange={(e) => setRemoteUrl(e.target.value)}
                onClear={() => setRemoteUrl('')}
                placeholder="https://prod.example.com or http://192.168.1.50:3000"
                className="w-full rounded-xl border border-stone-700/80 bg-stone-900 px-3.5 py-2.5 text-sm text-stone-100 placeholder-stone-500 outline-none focus:border-amber-500/70 focus:ring-2 focus:ring-amber-500/20"
              />
            </div>

            <div>
              <label
                htmlFor={usernameId}
                className="mb-1.5 block text-xs font-medium text-stone-300"
              >
                Remote Username
              </label>
              <ClearableInput
                id={usernameId}
                name="autoSyncRemoteUsername"
                type="text"
                autoComplete="username"
                value={remoteUsername}
                onChange={(e) => setRemoteUsername(e.target.value)}
                onClear={() => setRemoteUsername('')}
                placeholder="Username on remote server"
                className="w-full rounded-xl border border-stone-700/80 bg-stone-900 px-3.5 py-2.5 text-sm text-stone-100 placeholder-stone-500 outline-none focus:border-amber-500/70 focus:ring-2 focus:ring-amber-500/20"
              />
            </div>

            <div>
              <label
                htmlFor={passwordId}
                className="mb-1.5 block text-xs font-medium text-stone-300"
              >
                Remote Password
              </label>
              <div className="relative">
                <input
                  id={passwordId}
                  name="autoSyncRemotePassword"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="off"
                  value={remotePassword}
                  onChange={(e) => setRemotePassword(e.target.value)}
                  placeholder="Password (used once to mint session)"
                  className="w-full rounded-xl border border-stone-700/80 bg-stone-900 px-3.5 py-2.5 pr-10 text-sm text-stone-100 placeholder-stone-500 outline-none focus:border-amber-500/70 focus:ring-2 focus:ring-amber-500/20"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 cursor-pointer text-stone-400 hover:text-stone-200"
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                >
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            {(
              [
                {
                  id: 'bidirectional',
                  label: 'Bi-directional',
                  sub: 'Smart Merge both ways',
                  icon: ArrowLeftRight,
                },
                { id: 'push', label: 'Push Only', sub: 'This → Remote', icon: ArrowUpFromLine },
                { id: 'pull', label: 'Pull Only', sub: 'Remote → This', icon: ArrowDownToLine },
              ] as const
            ).map((opt) => {
              const Icon = opt.icon;
              const active = connectDirection === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setConnectDirection(opt.id)}
                  className={`flex cursor-pointer items-center gap-2 rounded-xl border p-2.5 text-left transition ${
                    active
                      ? 'border-amber-500/50 bg-amber-500/10 text-stone-100'
                      : 'border-stone-800 bg-stone-900/50 text-stone-300 hover:border-stone-700'
                  }`}
                >
                  <Icon className="h-4 w-4 shrink-0 text-amber-400" />
                  <div className="min-w-0">
                    <div className="text-xs font-semibold">{opt.label}</div>
                    <div className="text-[11px] text-stone-400">{opt.sub}</div>
                  </div>
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-stone-800/80 bg-stone-900/40 p-3">
            <label htmlFor={autoToggleId} className="flex cursor-pointer items-center gap-2.5">
              <input
                id={autoToggleId}
                name="connectAutoSyncEnabled"
                type="checkbox"
                checked={connectAutoEnabled}
                onChange={(e) => setConnectAutoEnabled(e.target.checked)}
                className="h-4 w-4 rounded border-stone-600 bg-stone-900 text-amber-500 focus:ring-amber-500/40"
              />
              <span className="text-xs font-medium text-stone-200">
                Enable scheduled auto-sync (Smart Merge)
              </span>
            </label>

            <div className="flex items-center gap-2">
              <label htmlFor={intervalId} className="text-xs text-stone-400">
                Interval:
              </label>
              <Select
                id={intervalId}
                value={String(connectInterval)}
                onChange={(v) => setConnectInterval(Number(v))}
                disabled={!connectAutoEnabled}
                variant="surface"
                triggerClassName="border-stone-700"
                options={INTERVAL_OPTIONS.map((o) => ({
                  value: String(o.value),
                  label: o.label,
                }))}
              />
            </div>
          </div>

          {errorMsg && (
            <div className="flex items-start gap-2 rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-300">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          <button
            type="submit"
            disabled={connecting}
            className="inline-flex cursor-pointer items-center gap-2 rounded-xl bg-amber-500 px-4 py-2 text-xs font-semibold text-stone-950 transition hover:bg-amber-400 disabled:opacity-50"
          >
            {connecting ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Link2 className="h-3.5 w-3.5" />
            )}
            {connecting ? 'Connecting...' : 'Connect & Save Remote Server'}
          </button>
        </form>
      ) : (
        <div className="space-y-4">
          {/* Connected status card */}
          <div className="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-3.5">
            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/40 bg-emerald-500/15 px-2 py-0.5 text-[11px] font-semibold text-emerald-300">
                  <CheckCircle2 className="h-3 w-3" />
                  Connected
                </span>
                <span className="truncate text-sm font-medium text-stone-100">
                  @{settings.remoteUsername} · {settings.remoteUrl}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-stone-400">
                <span>
                  Last sync:{' '}
                  <strong className="text-stone-200">
                    {settings.lastSyncedAt ? formatRelativeTime(settings.lastSyncedAt) : 'Never'}
                  </strong>
                  {settings.lastSummary ? ` (${settings.lastSummary})` : ''}
                </span>
                {settings.autoSyncEnabled && (
                  <span className="inline-flex items-center gap-1">
                    <Clock className="h-3 w-3 text-amber-400" />
                    Next:{' '}
                    <strong className="text-stone-200">
                      {formatFutureRelative(settings.nextSyncAt)}
                    </strong>
                  </span>
                )}
                <span>
                  Saved categories:{' '}
                  <strong className="text-stone-200">{settings.categories.length}</strong>
                  {(() => {
                    const saved = new Set(settings.categories);
                    const differs =
                      saved.size !== selectedCategories.length ||
                      selectedCategories.some((c) => !saved.has(c));
                    return differs ? (
                      <button
                        type="button"
                        disabled={saving || selectedCategories.length === 0}
                        onClick={() => void handleUpdate({ categories: selectedCategories })}
                        className="ml-2 cursor-pointer text-amber-400 underline hover:text-amber-300 disabled:opacity-50"
                      >
                        Update to selected ({selectedCategories.length})
                      </button>
                    ) : null;
                  })()}
                </span>
              </div>
            </div>

            <button
              type="button"
              disabled={disconnecting || isAnySyncRunning}
              onClick={() => setDisconnectModalOpen(true)}
              className="inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border border-stone-700 bg-stone-900 px-3 py-1.5 text-xs font-medium text-stone-300 transition hover:border-red-500/50 hover:text-red-300 disabled:opacity-50"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Disconnect
            </button>
          </div>

          {settings.lastError && (
            <div className="flex items-start gap-2 rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-300">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>Last sync error: {settings.lastError}</span>
            </div>
          )}

          {/* Live settings controls */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="rounded-xl border border-stone-800/80 bg-stone-900/40 p-3">
              <label htmlFor={autoToggleId} className="flex cursor-pointer items-center gap-2.5">
                <input
                  id={autoToggleId}
                  name="savedAutoSyncEnabled"
                  type="checkbox"
                  disabled={saving}
                  checked={settings.autoSyncEnabled}
                  onChange={(e) => void handleUpdate({ autoSyncEnabled: e.target.checked })}
                  className="h-4 w-4 rounded border-stone-600 bg-stone-900 text-amber-500 focus:ring-amber-500/40"
                />
                <div>
                  <div className="text-xs font-semibold text-stone-100">
                    Automatic Scheduled Sync
                  </div>
                  <div className="text-[11px] text-stone-400">
                    Always uses Smart Merge (newer wins)
                  </div>
                </div>
              </label>
            </div>

            <div className="flex items-center justify-between gap-2 rounded-xl border border-stone-800/80 bg-stone-900/40 p-3">
              <label htmlFor={intervalId} className="text-xs font-medium text-stone-300">
                Schedule Interval
              </label>
              <Select
                id={intervalId}
                disabled={saving || !settings.autoSyncEnabled}
                value={String(settings.intervalMinutes)}
                onChange={(v) => void handleUpdate({ intervalMinutes: Number(v) })}
                variant="surface"
                align="right"
                triggerClassName="border-stone-700"
                options={INTERVAL_OPTIONS.map((o) => ({
                  value: String(o.value),
                  label: o.label,
                }))}
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            {(
              [
                {
                  id: 'bidirectional',
                  label: 'Bi-directional',
                  sub: 'Smart Merge both ways',
                  icon: ArrowLeftRight,
                },
                { id: 'push', label: 'Push Only', sub: 'This → Remote', icon: ArrowUpFromLine },
                { id: 'pull', label: 'Pull Only', sub: 'Remote → This', icon: ArrowDownToLine },
              ] as const
            ).map((opt) => {
              const Icon = opt.icon;
              const active = settings.direction === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  disabled={saving}
                  onClick={() => void handleUpdate({ direction: opt.id })}
                  className={`flex cursor-pointer items-center gap-2 rounded-xl border p-2.5 text-left transition disabled:opacity-50 ${
                    active
                      ? 'border-amber-500/50 bg-amber-500/10 text-stone-100'
                      : 'border-stone-800 bg-stone-900/50 text-stone-300 hover:border-stone-700'
                  }`}
                >
                  <Icon className="h-4 w-4 shrink-0 text-amber-400" />
                  <div className="min-w-0">
                    <div className="text-xs font-semibold">{opt.label}</div>
                    <div className="text-[11px] text-stone-400">{opt.sub}</div>
                  </div>
                </button>
              );
            })}
          </div>

          {errorMsg && (
            <div className="flex items-start gap-2 rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-300">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={isAnySyncRunning || selectedCategories.length === 0}
              onClick={() => void handleRun(true)}
              className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-stone-700 bg-stone-800 px-4 py-2 text-xs font-semibold text-stone-100 transition hover:bg-stone-700 disabled:opacity-50"
            >
              {running === 'preview' ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <RefreshCw className="h-3.5 w-3.5" />
              )}
              {running === 'preview' ? 'Previewing...' : 'Preview Sync'}
            </button>
            <button
              type="button"
              disabled={isAnySyncRunning || selectedCategories.length === 0}
              onClick={() => void handleRun(false)}
              className="inline-flex cursor-pointer items-center gap-2 rounded-xl bg-amber-500 px-4 py-2 text-xs font-semibold text-stone-950 transition hover:bg-amber-400 disabled:opacity-50"
            >
              {running === 'apply' || activeSyncJob !== null ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : settings.direction === 'bidirectional' ? (
                <ArrowLeftRight className="h-3.5 w-3.5" />
              ) : settings.direction === 'push' ? (
                <ArrowUpFromLine className="h-3.5 w-3.5" />
              ) : (
                <ArrowDownToLine className="h-3.5 w-3.5" />
              )}
              {running === 'apply' || activeSyncJob !== null
                ? 'Syncing...'
                : getSyncDirectionLabels(settings.direction).runLabel}
            </button>
          </div>

          {runResult && (
            <div className="space-y-3">
              {runResult.pullResult && (
                <SyncSummaryCard
                  title={`Pull ← ${runResult.remoteUrl} (@${runResult.remoteUser.username})`}
                  result={runResult.pullResult}
                  onApply={
                    runResult.pullResult.dryRun && !runResult.pushResult
                      ? () => void handleRun(false)
                      : undefined
                  }
                  applying={running === 'apply' || activeSyncJob !== null}
                  applyLabel={getSyncDirectionLabels('pull').applyLabel}
                />
              )}
              {runResult.pushResult && (
                <SyncSummaryCard
                  title={`Push → ${runResult.remoteUrl} (@${runResult.remoteUser.username})`}
                  result={runResult.pushResult}
                  onApply={runResult.pushResult.dryRun ? () => void handleRun(false) : undefined}
                  applying={running === 'apply' || activeSyncJob !== null}
                  applyLabel={
                    getSyncDirectionLabels(runResult.pullResult ? 'bidirectional' : 'push')
                      .applyLabel
                  }
                />
              )}
            </div>
          )}
        </div>
      )}

      {disconnectModalOpen && (
        <ConfirmModal
          title="Disconnect Auto-Sync Server?"
          message={`This will revoke the saved auto-sync session on ${settings?.remoteUrl ?? 'the remote server'} and stop scheduled syncing. Your synced books and settings will not be affected.`}
          confirmLabel="Disconnect"
          tone="danger"
          busy={disconnecting}
          onClose={() => setDisconnectModalOpen(false)}
          onConfirm={() => void handleDisconnect()}
        />
      )}
    </SettingsPanel>
  );
}
