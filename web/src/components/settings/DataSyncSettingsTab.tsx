import {
  AlertCircle,
  ArrowDownToLine,
  ArrowLeftRight,
  ArrowUpFromLine,
  CheckCircle2,
  Download,
  Eye,
  EyeOff,
  FileJson,
  Loader2,
  RefreshCw,
  Upload,
} from 'lucide-react';
import { type ChangeEvent, type FormEvent, useEffect, useId, useRef, useState } from 'react';
import { useAuth } from '../../context/AuthContext';
import { ApiError, api } from '../../lib/api';
import { downloadBlobFile } from '../../lib/download-blob';
import { isBatchJobRunning } from '../../lib/toast-stack';
import type {
  BatchJob,
  RemoteUserDataSyncResponse,
  UserDataExportSnapshot,
  UserDataImportResult,
  UserDataRemoteDirection,
  UserDataSyncCategory,
  UserDataSyncMode,
} from '../../types/api';
import { ClearableInput } from '../ui/ClearableInput';
import { ConfirmModal } from '../ui/ConfirmModal';
import { AutoSyncPanel } from './AutoSyncPanel';
import { SettingsPanel } from './SettingsPanel';
import {
  getSyncDirectionLabels,
  SyncSummaryCard,
  USER_DATA_SYNC_CATEGORY_OPTIONS,
} from './SyncSummaryCard';

const LAST_REMOTE_URL_KEY = 'audiobook_sync_remote_url';

function loadSavedRemoteUrl(): string {
  try {
    return localStorage.getItem(LAST_REMOTE_URL_KEY) ?? '';
  } catch {
    return '';
  }
}

function saveRemoteUrl(url: string): void {
  try {
    const trimmed = url.trim();
    if (trimmed) {
      localStorage.setItem(LAST_REMOTE_URL_KEY, trimmed);
    }
  } catch {
    // ignore storage errors
  }
}

export interface DataSyncSettingsTabProps {
  batchJobs?: BatchJob[];
  onBatchJobStarted?: (job: BatchJob) => void;
}

export function DataSyncSettingsTab({
  batchJobs = [],
  onBatchJobStarted,
}: DataSyncSettingsTabProps) {
  const { user } = useAuth();
  const remoteUrlId = useId();
  const remoteUsernameId = useId();
  const remotePasswordId = useId();
  const fileInputId = useId();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Shared scope & conflict mode
  const [selectedCategories, setSelectedCategories] = useState<UserDataSyncCategory[]>(
    USER_DATA_SYNC_CATEGORY_OPTIONS.map((c) => c.id)
  );
  const [mode, setMode] = useState<UserDataSyncMode>('merge');

  // One-off Direct Server-to-Server Sync state
  const [direction, setDirection] = useState<UserDataRemoteDirection>('bidirectional');
  const [remoteUrl, setRemoteUrl] = useState<string>(loadSavedRemoteUrl);
  const [remoteUsername, setRemoteUsername] = useState<string>(user?.username ?? '');
  const [remotePassword, setRemotePassword] = useState<string>('');
  const [showRemotePassword, setShowRemotePassword] = useState(false);
  const [remoteBusy, setRemoteBusy] = useState<'preview' | 'apply' | null>(null);
  const [remoteError, setRemoteError] = useState<string | null>(null);
  const [remoteResponse, setRemoteResponse] = useState<RemoteUserDataSyncResponse | null>(null);

  const activeSyncJob =
    batchJobs.find((job) => job.kind === 'server_sync' && isBatchJobRunning(job.status)) ?? null;
  const isAnySyncRunning = remoteBusy !== null || activeSyncJob !== null;
  const trackedOneOffJobIdRef = useRef<string | null>(null);

  useEffect(() => {
    const trackedId = trackedOneOffJobIdRef.current;
    if (!trackedId) return;
    const job = batchJobs.find((j) => j.jobId === trackedId);
    if (!job || isBatchJobRunning(job.status)) return;
    trackedOneOffJobIdRef.current = null;

    if (job.status === 'completed') {
      void api
        .getServerSyncJobResult(job.jobId)
        .then((res) => {
          setRemoteResponse(res);
        })
        .catch(() => {
          // Result already shown in toast even if cache expired
        });
    } else if (job.status === 'failed') {
      setRemoteError(job.error ?? 'Remote sync failed.');
    }
  }, [batchJobs]);

  // JSON Export / Import state
  const [exporting, setExporting] = useState(false);
  const [exportMessage, setExportMessage] = useState<string | null>(null);
  const [importFileName, setImportFileName] = useState<string | null>(null);
  const [parsedSnapshot, setParsedSnapshot] = useState<UserDataExportSnapshot | null>(null);
  const [importBusy, setImportBusy] = useState<'preview' | 'apply' | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const [importSummary, setImportSummary] = useState<{
    title: string;
    result: UserDataImportResult;
  } | null>(null);

  // Overwrite confirmation modal
  const [confirmAction, setConfirmAction] = useState<null | {
    kind: 'remote' | 'import';
    title: string;
    description: string;
  }>(null);

  const toggleCategory = (cat: UserDataSyncCategory) => {
    setSelectedCategories((prev) =>
      prev.includes(cat) ? prev.filter((c) => c !== cat) : [...prev, cat]
    );
  };

  const selectAllCategories = () =>
    setSelectedCategories(USER_DATA_SYNC_CATEGORY_OPTIONS.map((c) => c.id));
  const selectUserCategories = () =>
    setSelectedCategories(
      USER_DATA_SYNC_CATEGORY_OPTIONS.filter((c) => c.group === 'user').map((c) => c.id)
    );
  const selectCatalogCategories = () =>
    setSelectedCategories(
      USER_DATA_SYNC_CATEGORY_OPTIONS.filter((c) => c.group === 'catalog').map((c) => c.id)
    );
  const clearAllCategories = () => setSelectedCategories([]);

  const runRemoteSync = async (dryRun: boolean) => {
    if (selectedCategories.length === 0) {
      setRemoteError('Select at least one category to sync.');
      return;
    }
    const trimmedUrl = remoteUrl.trim();
    const trimmedUser = remoteUsername.trim();
    if (!trimmedUrl || !trimmedUser || !remotePassword) {
      setRemoteError('Enter the remote server URL, username, and password.');
      return;
    }

    saveRemoteUrl(trimmedUrl);
    setRemoteBusy(dryRun ? 'preview' : 'apply');
    setRemoteError(null);
    try {
      if (dryRun) {
        const res = await api.remoteSyncUserData({
          remoteUrl: trimmedUrl,
          username: trimmedUser,
          password: remotePassword,
          direction,
          mode: direction === 'bidirectional' ? 'merge' : mode,
          categories: selectedCategories,
          dryRun: true,
        });
        setRemoteResponse(res);
      } else {
        const job = await api.remoteSyncUserDataAsync({
          remoteUrl: trimmedUrl,
          username: trimmedUser,
          password: remotePassword,
          direction,
          mode: direction === 'bidirectional' ? 'merge' : mode,
          categories: selectedCategories,
          dryRun: false,
        });
        trackedOneOffJobIdRef.current = job.jobId;
        onBatchJobStarted?.(job);
      }
    } catch (err) {
      setRemoteError(err instanceof ApiError ? err.message : 'Remote sync failed.');
    } finally {
      setRemoteBusy(null);
    }
  };

  const handleRemoteSubmit = (e: FormEvent) => {
    e.preventDefault();
    void runRemoteSync(true);
  };

  const requestApplyRemote = () => {
    if (mode === 'overwrite' && direction !== 'bidirectional') {
      setConfirmAction({
        kind: 'remote',
        title: 'Overwrite Remote/Target Data?',
        description:
          direction === 'push'
            ? `Source Wins mode will overwrite matching selected user and catalog data (preferences, progress, ratings, collections, bookmarks, metadata, chapters, covers, and server settings) on ${remoteUrl.trim()} with your local data. Unrelated books on the target are untouched.`
            : `Source Wins mode will overwrite your local matching selected user and catalog data with data from ${remoteUrl.trim()}. Unrelated local books are untouched.`,
      });
      return;
    }
    void runRemoteSync(false);
  };

  const handleDownloadExport = async () => {
    if (selectedCategories.length === 0) {
      setImportError('Select at least one category to export.');
      return;
    }
    setExporting(true);
    setExportMessage(null);
    setImportError(null);
    try {
      const snapshot = await api.exportUserData(selectedCategories);
      const safeUser = (user?.username ?? 'user').replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 40);
      const dateStr = new Date().toISOString().slice(0, 10);
      const filename = `audiobook-user-data-${safeUser}-${dateStr}.json`;
      const blob = new Blob([JSON.stringify(snapshot, null, 2)], {
        type: 'application/json;charset=utf-8',
      });
      downloadBlobFile(blob, filename);
      setExportMessage(
        `Exported ${filename} (${Object.keys(snapshot.books).length} books referenced).`
      );
    } catch (err) {
      setImportError(err instanceof ApiError ? err.message : 'Failed to export user data.');
    } finally {
      setExporting(false);
    }
  };

  const runJsonImport = async (
    snapshot: UserDataExportSnapshot,
    fileName: string,
    dryRun: boolean
  ) => {
    if (selectedCategories.length === 0) {
      setImportError('Select at least one category to import.');
      return;
    }
    setImportBusy(dryRun ? 'preview' : 'apply');
    setImportError(null);
    try {
      const res = await api.importUserData({
        snapshot,
        mode,
        categories: selectedCategories,
        dryRun,
      });
      setImportSummary({
        title: `JSON file: ${fileName} (from @${snapshot.source.username})`,
        result: res,
      });
    } catch (err) {
      setImportError(err instanceof ApiError ? err.message : 'Import failed.');
    } finally {
      setImportBusy(null);
    }
  };

  const handleFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setImportError(null);
    setImportSummary(null);
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as Partial<UserDataExportSnapshot>;
      if (
        parsed?.format !== 'audiobook-server-user-data' ||
        parsed.version !== 1 ||
        !parsed.source?.username
      ) {
        setParsedSnapshot(null);
        setImportFileName(null);
        setImportError(
          'This file is not a valid Advanced Audiobook Server user data export (expected format v1).'
        );
        return;
      }
      const snapshot = parsed as UserDataExportSnapshot;
      setParsedSnapshot(snapshot);
      setImportFileName(file.name);
      await runJsonImport(snapshot, file.name, true);
    } catch {
      setParsedSnapshot(null);
      setImportFileName(null);
      setImportError('Could not read or parse the selected JSON file.');
    } finally {
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  };

  const requestApplyJsonImport = () => {
    if (!parsedSnapshot || !importFileName) return;
    if (mode === 'overwrite') {
      setConfirmAction({
        kind: 'import',
        title: 'Overwrite Local Data from JSON?',
        description:
          'Source Wins mode will overwrite your existing preferences, notes, and matching selected user/catalog data (progress, ratings, collections, bookmarks, metadata, chapters, and server settings) with data from this JSON file. Binary cover/portrait images require Remote Sync.',
      });
      return;
    }
    void runJsonImport(parsedSnapshot, importFileName, false);
  };

  return (
    <div className="space-y-6">
      {/* Auto-Sync & Saved Remote Server */}
      <AutoSyncPanel
        selectedCategories={selectedCategories}
        batchJobs={batchJobs}
        onBatchJobStarted={onBatchJobStarted}
      />

      {/* Scope & Conflict Mode */}
      <SettingsPanel
        title="Sync Categories & Manual Conflict Mode"
        summary={`${selectedCategories.length}/${USER_DATA_SYNC_CATEGORY_OPTIONS.length} · ${mode === 'merge' ? 'Smart Merge' : 'Overwrite'}`}
        defaultOpen={false}
        bodyClassName="space-y-4 p-4"
      >
        <p className="text-xs leading-relaxed text-stone-400">
          Choose which user, catalog, and server categories to include. Books are matched across
          servers by audio fingerprint, path, ASIN/ISBN, or title &amp; author—even across different
          libraries. Cover and author portrait image files transfer automatically during
          Server-to-Server Remote Sync.
        </p>
        <div className="space-y-4">
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold uppercase tracking-wider text-stone-400">
                Categories ({selectedCategories.length}/{USER_DATA_SYNC_CATEGORY_OPTIONS.length})
              </span>
              <div className="flex flex-wrap items-center gap-3 text-xs">
                <button
                  type="button"
                  onClick={selectAllCategories}
                  className="cursor-pointer text-amber-400 hover:text-amber-300"
                >
                  Select all
                </button>
                <button
                  type="button"
                  onClick={selectUserCategories}
                  className="cursor-pointer text-stone-300 hover:text-stone-100"
                >
                  User only
                </button>
                <button
                  type="button"
                  onClick={selectCatalogCategories}
                  className="cursor-pointer text-stone-300 hover:text-stone-100"
                >
                  Catalog only
                </button>
                <button
                  type="button"
                  onClick={clearAllCategories}
                  className="cursor-pointer text-stone-400 hover:text-stone-200"
                >
                  Clear
                </button>
              </div>
            </div>

            {(
              [
                { group: 'user' as const, heading: 'User Data' },
                { group: 'catalog' as const, heading: 'Catalog & Server Data' },
              ] as const
            ).map(({ group, heading }) => {
              const items = USER_DATA_SYNC_CATEGORY_OPTIONS.filter((c) => c.group === group);
              return (
                <div key={group} className="space-y-2">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-stone-500">
                    {heading}
                  </div>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    {items.map((cat) => {
                      const checked = selectedCategories.includes(cat.id);
                      const inputId = `sync-cat-${cat.id}`;
                      return (
                        <label
                          key={cat.id}
                          htmlFor={inputId}
                          className={`flex cursor-pointer items-start gap-2.5 rounded-xl border p-3 transition ${
                            checked
                              ? 'border-amber-500/40 bg-amber-500/10'
                              : 'border-stone-800 bg-stone-900/50 hover:border-stone-700'
                          }`}
                        >
                          <input
                            id={inputId}
                            name={inputId}
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleCategory(cat.id)}
                            className="mt-0.5 h-4 w-4 rounded border-stone-600 bg-stone-900 text-amber-500 focus:ring-amber-500/40"
                          />
                          <div className="min-w-0">
                            <div className="text-sm font-medium text-stone-100">{cat.label}</div>
                            <div className="mt-0.5 text-xs text-stone-400">{cat.description}</div>
                          </div>
                        </label>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>

          <div className="border-t border-stone-800/80 pt-4">
            <span className="mb-2 block text-xs font-semibold uppercase tracking-wider text-stone-400">
              Manual Import / One-Way Conflict Resolution
            </span>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <button
                type="button"
                onClick={() => setMode('merge')}
                className={`cursor-pointer rounded-xl border p-3 text-left transition ${
                  mode === 'merge'
                    ? 'border-amber-500/50 bg-amber-500/10'
                    : 'border-stone-800 bg-stone-900/50 hover:border-stone-700'
                }`}
              >
                <div className="text-sm font-medium text-stone-100">
                  Smart Merge <span className="text-xs text-amber-400">(Recommended)</span>
                </div>
                <p className="mt-0.5 text-xs text-stone-400">
                  Keeps whichever book progress or setting is newer and adds missing sessions,
                  bookmarks, and collections without overwriting newer data.
                </p>
              </button>
              <button
                type="button"
                onClick={() => setMode('overwrite')}
                className={`cursor-pointer rounded-xl border p-3 text-left transition ${
                  mode === 'overwrite'
                    ? 'border-amber-500/50 bg-amber-500/10'
                    : 'border-stone-800 bg-stone-900/50 hover:border-stone-700'
                }`}
              >
                <div className="text-sm font-medium text-stone-100">Source Wins (Overwrite)</div>
                <p className="mt-0.5 text-xs text-stone-400">
                  Overwrites settings, notes, and matching book progress, bookmarks, and collections
                  with incoming data. Unrelated books on the target are untouched.
                </p>
              </button>
            </div>
          </div>
        </div>
      </SettingsPanel>

      {/* One-Off Direct Server-to-Server Sync */}
      <SettingsPanel
        title="One-Off Server-to-Server Sync"
        summary={
          direction === 'bidirectional'
            ? 'Bi-directional'
            : direction === 'push'
              ? 'Push → Remote'
              : 'Pull ← Remote'
        }
        defaultOpen={false}
        bodyClassName="space-y-4 p-4"
      >
        <p className="text-xs leading-relaxed text-stone-400">
          Run a single sync against another Advanced Audiobook Server without saving a persistent
          connection. The temporary remote session is automatically logged out immediately after
          syncing.
        </p>
        <form onSubmit={handleRemoteSubmit} className="space-y-4">
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            <button
              type="button"
              onClick={() => {
                setDirection('bidirectional');
                setRemoteResponse(null);
              }}
              className={`flex cursor-pointer items-center gap-2.5 rounded-xl border p-3 text-left transition ${
                direction === 'bidirectional'
                  ? 'border-amber-500/50 bg-amber-500/10 text-stone-100'
                  : 'border-stone-800 bg-stone-900/50 text-stone-300 hover:border-stone-700'
              }`}
            >
              <ArrowLeftRight className="h-4 w-4 shrink-0 text-amber-400" />
              <div className="min-w-0">
                <div className="text-sm font-medium">Bi-directional</div>
                <div className="text-xs text-stone-400">Smart Merge both ways</div>
              </div>
            </button>
            <button
              type="button"
              onClick={() => {
                setDirection('push');
                setRemoteResponse(null);
              }}
              className={`flex cursor-pointer items-center gap-2.5 rounded-xl border p-3 text-left transition ${
                direction === 'push'
                  ? 'border-amber-500/50 bg-amber-500/10 text-stone-100'
                  : 'border-stone-800 bg-stone-900/50 text-stone-300 hover:border-stone-700'
              }`}
            >
              <ArrowUpFromLine className="h-4 w-4 shrink-0 text-amber-400" />
              <div className="min-w-0">
                <div className="text-sm font-medium">Push to Remote</div>
                <div className="text-xs text-stone-400">This server → remote</div>
              </div>
            </button>
            <button
              type="button"
              onClick={() => {
                setDirection('pull');
                setRemoteResponse(null);
              }}
              className={`flex cursor-pointer items-center gap-2.5 rounded-xl border p-3 text-left transition ${
                direction === 'pull'
                  ? 'border-amber-500/50 bg-amber-500/10 text-stone-100'
                  : 'border-stone-800 bg-stone-900/50 text-stone-300 hover:border-stone-700'
              }`}
            >
              <ArrowDownToLine className="h-4 w-4 shrink-0 text-amber-400" />
              <div className="min-w-0">
                <div className="text-sm font-medium">Pull from Remote</div>
                <div className="text-xs text-stone-400">Remote → this server</div>
              </div>
            </button>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <label
                htmlFor={remoteUrlId}
                className="mb-1.5 block text-xs font-medium text-stone-300"
              >
                Remote Server URL
              </label>
              <ClearableInput
                id={remoteUrlId}
                name="remoteUrl"
                type="url"
                value={remoteUrl}
                onChange={(e) => setRemoteUrl(e.target.value)}
                onClear={() => setRemoteUrl('')}
                placeholder="https://audiobooks.example.com or http://192.168.1.50:3000"
                className="w-full rounded-xl border border-stone-700/80 bg-stone-900 px-3.5 py-2.5 text-sm text-stone-100 placeholder-stone-500 outline-none focus:border-amber-500/70 focus:ring-2 focus:ring-amber-500/20"
              />
            </div>

            <div>
              <label
                htmlFor={remoteUsernameId}
                className="mb-1.5 block text-xs font-medium text-stone-300"
              >
                Remote Username
              </label>
              <ClearableInput
                id={remoteUsernameId}
                name="remoteUsername"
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
                htmlFor={remotePasswordId}
                className="mb-1.5 block text-xs font-medium text-stone-300"
              >
                Remote Password
              </label>
              <div className="relative">
                <input
                  id={remotePasswordId}
                  name="remotePassword"
                  type={showRemotePassword ? 'text' : 'password'}
                  autoComplete="off"
                  value={remotePassword}
                  onChange={(e) => setRemotePassword(e.target.value)}
                  placeholder="Password on remote server"
                  className="w-full rounded-xl border border-stone-700/80 bg-stone-900 px-3.5 py-2.5 pr-10 text-sm text-stone-100 placeholder-stone-500 outline-none focus:border-amber-500/70 focus:ring-2 focus:ring-amber-500/20"
                />
                <button
                  type="button"
                  onClick={() => setShowRemotePassword((v) => !v)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 cursor-pointer text-stone-400 hover:text-stone-200"
                  aria-label={showRemotePassword ? 'Hide password' : 'Show password'}
                >
                  {showRemotePassword ? (
                    <EyeOff className="h-4 w-4" />
                  ) : (
                    <Eye className="h-4 w-4" />
                  )}
                </button>
              </div>
            </div>
          </div>

          {remoteError && (
            <div className="flex items-start gap-2 rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-300">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{remoteError}</span>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="submit"
              disabled={isAnySyncRunning || selectedCategories.length === 0}
              className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-stone-700 bg-stone-800 px-4 py-2 text-xs font-semibold text-stone-100 transition hover:bg-stone-700 disabled:opacity-50"
            >
              {remoteBusy === 'preview' ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <RefreshCw className="h-3.5 w-3.5" />
              )}
              {remoteBusy === 'preview' ? 'Previewing...' : 'Preview Sync'}
            </button>
            <button
              type="button"
              disabled={isAnySyncRunning || selectedCategories.length === 0}
              onClick={requestApplyRemote}
              className="inline-flex cursor-pointer items-center gap-2 rounded-xl bg-amber-500 px-4 py-2 text-xs font-semibold text-stone-950 transition hover:bg-amber-400 disabled:opacity-50"
            >
              {remoteBusy === 'apply' || activeSyncJob !== null ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : direction === 'bidirectional' ? (
                <ArrowLeftRight className="h-3.5 w-3.5" />
              ) : direction === 'push' ? (
                <ArrowUpFromLine className="h-3.5 w-3.5" />
              ) : (
                <ArrowDownToLine className="h-3.5 w-3.5" />
              )}
              {remoteBusy === 'apply' || activeSyncJob !== null
                ? 'Syncing...'
                : getSyncDirectionLabels(direction).runLabel}
            </button>
          </div>

          {remoteResponse && (
            <div className="space-y-3">
              {remoteResponse.pullResult && (
                <SyncSummaryCard
                  title={`Pull ← ${remoteResponse.remoteUrl} (@${remoteResponse.remoteUser.username})`}
                  result={remoteResponse.pullResult}
                  onApply={
                    remoteResponse.pullResult.dryRun && !remoteResponse.pushResult
                      ? requestApplyRemote
                      : undefined
                  }
                  applying={remoteBusy === 'apply' || activeSyncJob !== null}
                  applyLabel={getSyncDirectionLabels('pull').applyLabel}
                />
              )}
              {remoteResponse.pushResult && (
                <SyncSummaryCard
                  title={`Push → ${remoteResponse.remoteUrl} (@${remoteResponse.remoteUser.username})`}
                  result={remoteResponse.pushResult}
                  onApply={remoteResponse.pushResult.dryRun ? requestApplyRemote : undefined}
                  applying={remoteBusy === 'apply' || activeSyncJob !== null}
                  applyLabel={
                    getSyncDirectionLabels(remoteResponse.pullResult ? 'bidirectional' : 'push')
                      .applyLabel
                  }
                />
              )}
            </div>
          )}
        </form>
      </SettingsPanel>

      {/* Portable JSON Export & Import */}
      <SettingsPanel
        title="Portable JSON Export & Import"
        summary={
          <span className="inline-flex items-center gap-1">
            <FileJson className="h-3 w-3" /> JSON v1
          </span>
        }
        defaultOpen={false}
        bodyClassName="space-y-4 p-4"
      >
        <p className="text-xs leading-relaxed text-stone-400">
          Download your user metadata as a portable JSON file from one server and upload it to
          another—works offline or for SSO-only accounts without a local password.
        </p>
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              disabled={exporting || selectedCategories.length === 0}
              onClick={() => void handleDownloadExport()}
              className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-stone-700 bg-stone-800 px-4 py-2.5 text-xs font-semibold text-stone-100 transition hover:bg-stone-700 disabled:opacity-50"
            >
              {exporting ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Download className="h-4 w-4 text-amber-400" />
              )}
              {exporting ? 'Exporting...' : 'Export My Data (.json)'}
            </button>

            <label
              htmlFor={fileInputId}
              className={`inline-flex cursor-pointer items-center gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-2.5 text-xs font-semibold text-amber-200 transition hover:bg-amber-500/20 ${
                importBusy !== null ? 'pointer-events-none opacity-50' : ''
              }`}
            >
              {importBusy === 'preview' ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Upload className="h-4 w-4" />
              )}
              {importBusy === 'preview' ? 'Analyzing File...' : 'Import & Preview (.json)'}
              <input
                ref={fileInputRef}
                id={fileInputId}
                name="userDataImportFile"
                type="file"
                accept=".json,application/json"
                onChange={(e) => void handleFileChange(e)}
                className="sr-only"
              />
            </label>

            {parsedSnapshot && importFileName && (
              <button
                type="button"
                disabled={importBusy !== null}
                onClick={() => void runJsonImport(parsedSnapshot, importFileName, true)}
                className="cursor-pointer text-xs font-medium text-stone-400 hover:text-stone-200"
              >
                Re-preview {importFileName}
              </button>
            )}
          </div>

          {exportMessage && (
            <div className="flex items-center gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-300">
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              <span>{exportMessage}</span>
            </div>
          )}

          {importError && (
            <div className="flex items-start gap-2 rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-300">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{importError}</span>
            </div>
          )}

          {importSummary && (
            <SyncSummaryCard
              title={importSummary.title}
              result={importSummary.result}
              onApply={importSummary.result.dryRun ? requestApplyJsonImport : undefined}
              applying={importBusy === 'apply'}
              applyLabel="Apply JSON Import"
            />
          )}
        </div>
      </SettingsPanel>

      {confirmAction && (
        <ConfirmModal
          title={confirmAction.title}
          message={confirmAction.description}
          confirmLabel="Overwrite & Sync"
          tone="warning"
          busy={remoteBusy === 'apply' || importBusy === 'apply'}
          onClose={() => setConfirmAction(null)}
          onConfirm={() => {
            const pending = confirmAction;
            setConfirmAction(null);
            if (pending.kind === 'remote') {
              void runRemoteSync(false);
            } else if (parsedSnapshot && importFileName) {
              void runJsonImport(parsedSnapshot, importFileName, false);
            }
          }}
        />
      )}
    </div>
  );
}
