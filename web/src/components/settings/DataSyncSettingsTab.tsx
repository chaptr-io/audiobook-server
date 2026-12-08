import {
  AlertCircle,
  ArrowDownToLine,
  ArrowUpFromLine,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  Eye,
  EyeOff,
  FileJson,
  Loader2,
  RefreshCw,
  Upload,
} from 'lucide-react';
import { type ChangeEvent, type FormEvent, useId, useRef, useState } from 'react';
import { useAuth } from '../../context/AuthContext';
import { ApiError, api } from '../../lib/api';
import type {
  UserDataExportSnapshot,
  UserDataImportResult,
  UserDataRemoteDirection,
  UserDataSyncCategory,
  UserDataSyncMode,
} from '../../types/api';
import { ClearableInput } from '../ui/ClearableInput';
import { ConfirmModal } from '../ui/ConfirmModal';
import { SettingsPanel } from './SettingsPanel';

const LAST_REMOTE_URL_KEY = 'audiobook_sync_remote_url';

const ALL_CATEGORIES: Array<{
  id: UserDataSyncCategory;
  label: string;
  description: string;
}> = [
  {
    id: 'preferences',
    label: 'Settings & Themes',
    description: 'Playback, audio/EQ, sleep timer, tones, themes, goals, search links, home layout',
  },
  {
    id: 'progress',
    label: 'Book Progress & Listens',
    description: 'Current positions, finished books, and per-book audio overrides',
  },
  {
    id: 'listeningSessions',
    label: 'Listening Sessions',
    description: 'Listening time history used for stats and streaks',
  },
  {
    id: 'bookmarks',
    label: 'Bookmarks',
    description: 'Saved timestamps and labels inside books',
  },
  {
    id: 'playbackHistory',
    label: 'Playback Position History',
    description: 'Seek and pause history points per book',
  },
  {
    id: 'collections',
    label: 'Collections',
    description: 'Personal collections and their book order',
  },
  {
    id: 'notes',
    label: 'Personal Notes',
    description: 'Your saved scratchpad notes',
  },
];

const CATEGORY_LABELS: Record<UserDataSyncCategory, string> = Object.fromEntries(
  ALL_CATEGORIES.map((c) => [c.id, c.label])
) as Record<UserDataSyncCategory, string>;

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

interface SyncSummaryCardProps {
  title: string;
  result: UserDataImportResult;
  onApply?: () => void;
  applying?: boolean;
  applyLabel?: string;
}

function SyncSummaryCard({
  title,
  result,
  onApply,
  applying = false,
  applyLabel = 'Apply Changes',
}: SyncSummaryCardProps) {
  const [showUnmatched, setShowUnmatched] = useState(false);
  const { bookMatching, stats, dryRun } = result;

  const totalCreated = result.categories.reduce((sum, cat) => sum + (stats[cat]?.created ?? 0), 0);
  const totalUpdated = result.categories.reduce((sum, cat) => sum + (stats[cat]?.updated ?? 0), 0);
  const totalSkipped = result.categories.reduce((sum, cat) => sum + (stats[cat]?.skipped ?? 0), 0);

  const matchMethods = [
    { key: 'fingerprint' as const, label: 'Fingerprint' },
    { key: 'path' as const, label: 'Path' },
    { key: 'asin' as const, label: 'ASIN' },
    { key: 'isbn' as const, label: 'ISBN' },
    { key: 'titleAuthor' as const, label: 'Title & Author' },
  ].filter((m) => (bookMatching.matchBreakdown[m.key] ?? 0) > 0);

  return (
    <div
      className={`rounded-xl border p-4 ${
        dryRun ? 'border-amber-500/35 bg-amber-500/5' : 'border-emerald-500/35 bg-emerald-500/5'
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          {dryRun ? (
            <span className="rounded-full border border-amber-500/40 bg-amber-500/15 px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-amber-300">
              Preview (No Changes Yet)
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-emerald-300">
              <CheckCircle2 className="h-3.5 w-3.5" />
              Completed
            </span>
          )}
          <span className="text-sm font-medium text-stone-100">{title}</span>
        </div>

        <div className="flex flex-wrap items-center gap-3 text-xs text-stone-300">
          <span>
            <strong className="text-emerald-300">{totalCreated}</strong> created
          </span>
          <span>
            <strong className="text-amber-300">{totalUpdated}</strong> updated
          </span>
          <span>
            <strong className="text-stone-400">{totalSkipped}</strong> skipped
          </span>
        </div>
      </div>

      {/* Book matching summary */}
      {bookMatching.totalSourceBooks > 0 && (
        <div className="mt-3 rounded-lg border border-stone-800/80 bg-stone-900/60 p-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-stone-300">
              Books matched:{' '}
              <strong className="text-stone-100">
                {bookMatching.matchedBooks} / {bookMatching.totalSourceBooks}
              </strong>
              {bookMatching.unmatchedBooks > 0 && (
                <span className="ml-2 text-amber-300">
                  ({bookMatching.unmatchedBooks} not found on target)
                </span>
              )}
            </span>
            {matchMethods.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {matchMethods.map((m) => (
                  <span
                    key={m.key}
                    className="rounded-md border border-stone-700/70 bg-stone-800/80 px-2 py-0.5 text-[11px] text-stone-300"
                  >
                    {m.label}: {bookMatching.matchBreakdown[m.key]}
                  </span>
                ))}
              </div>
            )}
          </div>

          {bookMatching.unmatchedSamples.length > 0 && (
            <div className="mt-2">
              <button
                type="button"
                onClick={() => setShowUnmatched((v) => !v)}
                className="inline-flex items-center gap-1 text-xs font-medium text-amber-300 hover:text-amber-200 cursor-pointer"
              >
                {showUnmatched ? (
                  <ChevronUp className="h-3.5 w-3.5" />
                ) : (
                  <ChevronDown className="h-3.5 w-3.5" />
                )}
                {showUnmatched ? 'Hide' : 'Show'} unmatched books (
                {bookMatching.unmatchedSamples.length}
                {bookMatching.unmatchedBooks > bookMatching.unmatchedSamples.length
                  ? ` of ${bookMatching.unmatchedBooks}`
                  : ''}
                )
              </button>
              {showUnmatched && (
                <ul className="mt-2 max-h-40 space-y-1 overflow-y-auto rounded-lg border border-stone-800 bg-stone-950/60 p-2 text-[11px] text-stone-400">
                  {bookMatching.unmatchedSamples.map((sample, idx) => (
                    <li key={`${sample.relativePath}-${idx}`} className="truncate">
                      <span className="font-medium text-stone-200">{sample.title}</span>
                      {sample.author ? ` — ${sample.author}` : ''}{' '}
                      <span className="text-stone-500">({sample.relativePath})</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
      )}

      {/* Per-category table */}
      <div className="mt-3 overflow-hidden rounded-lg border border-stone-800/80 bg-stone-900/50">
        <table className="w-full table-fixed text-left text-xs">
          <thead>
            <tr className="border-b border-stone-800/80 text-[11px] text-stone-400">
              <th className="px-3 py-2 font-medium">Category</th>
              <th className="w-16 px-2 py-2 text-right font-medium">New</th>
              <th className="w-16 px-2 py-2 text-right font-medium">Updated</th>
              <th className="w-16 px-2 py-2 text-right font-medium">Skipped</th>
              <th className="w-20 px-2 py-2 text-right font-medium">Unmatched</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-stone-800/60">
            {result.categories.map((cat) => {
              const s = stats[cat];
              if (!s) return null;
              return (
                <tr key={cat} className="text-stone-300">
                  <td className="min-w-0 truncate px-3 py-1.5 font-medium text-stone-200">
                    {CATEGORY_LABELS[cat]}
                  </td>
                  <td className="px-2 py-1.5 text-right tabular-nums text-emerald-300">
                    {s.created}
                  </td>
                  <td className="px-2 py-1.5 text-right tabular-nums text-amber-300">
                    {s.updated}
                  </td>
                  <td className="px-2 py-1.5 text-right tabular-nums text-stone-400">
                    {s.skipped}
                  </td>
                  <td className="px-2 py-1.5 text-right tabular-nums text-stone-400">
                    {s.unmatched}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {dryRun && onApply && (
        <div className="mt-3 flex flex-wrap items-center justify-end gap-2">
          <button
            type="button"
            disabled={applying}
            onClick={onApply}
            className="inline-flex items-center gap-2 rounded-xl bg-amber-500 px-4 py-2 text-xs font-semibold text-stone-950 transition hover:bg-amber-400 disabled:opacity-50 cursor-pointer"
          >
            {applying ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <RefreshCw className="h-3.5 w-3.5" />
            )}
            {applying ? 'Applying...' : applyLabel}
          </button>
        </div>
      )}
    </div>
  );
}

export function DataSyncSettingsTab() {
  const { user } = useAuth();
  const remoteUrlId = useId();
  const remoteUsernameId = useId();
  const remotePasswordId = useId();
  const fileInputId = useId();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Shared scope & conflict mode
  const [selectedCategories, setSelectedCategories] = useState<UserDataSyncCategory[]>(
    ALL_CATEGORIES.map((c) => c.id)
  );
  const [mode, setMode] = useState<UserDataSyncMode>('merge');

  // Direct Server-to-Server Sync state
  const [direction, setDirection] = useState<UserDataRemoteDirection>('push');
  const [remoteUrl, setRemoteUrl] = useState<string>(loadSavedRemoteUrl);
  const [remoteUsername, setRemoteUsername] = useState<string>(user?.username ?? '');
  const [remotePassword, setRemotePassword] = useState<string>('');
  const [showRemotePassword, setShowRemotePassword] = useState(false);
  const [remoteBusy, setRemoteBusy] = useState<'preview' | 'apply' | null>(null);
  const [remoteError, setRemoteError] = useState<string | null>(null);
  const [remoteSummary, setRemoteSummary] = useState<{
    title: string;
    result: UserDataImportResult;
  } | null>(null);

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

  const selectAllCategories = () => setSelectedCategories(ALL_CATEGORIES.map((c) => c.id));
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
      const res = await api.remoteSyncUserData({
        remoteUrl: trimmedUrl,
        username: trimmedUser,
        password: remotePassword,
        direction,
        mode,
        categories: selectedCategories,
        dryRun,
      });
      const verb = direction === 'push' ? 'Push to' : 'Pull from';
      setRemoteSummary({
        title: `${verb} ${res.remoteUrl} (@${res.remoteUser.username})`,
        result: res.result,
      });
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
    if (mode === 'overwrite') {
      setConfirmAction({
        kind: 'remote',
        title: 'Overwrite Remote/Target Data?',
        description:
          direction === 'push'
            ? `Source Wins mode will overwrite matching preferences, notes, progress, collections, and bookmarks on ${remoteUrl.trim()} with your local data.`
            : `Source Wins mode will overwrite your local preferences, notes, progress, collections, and bookmarks with data from ${remoteUrl.trim()}.`,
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
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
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
          'This file is not a valid Audiobook Server user data export (expected format v1).'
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
          'Source Wins mode will overwrite your existing preferences, notes, and matching book progress, collections, and bookmarks with data from this JSON file.',
      });
      return;
    }
    void runJsonImport(parsedSnapshot, importFileName, false);
  };

  return (
    <div className="space-y-6">
      {/* Scope & Conflict Mode */}
      <SettingsPanel
        title="What to Sync & Conflict Mode"
        summary={`${selectedCategories.length}/${ALL_CATEGORIES.length} · ${mode === 'merge' ? 'Smart Merge' : 'Overwrite'}`}
        defaultOpen
        lockable={false}
        bodyClassName="space-y-4 p-4"
      >
        <p className="text-xs leading-relaxed text-stone-400">
          Choose which personal metadata categories to include and how conflicts are resolved. Books
          are matched across servers by audio fingerprint, path, ASIN/ISBN, or title &amp; author.
        </p>
        <div className="space-y-4">
          <div>
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold uppercase tracking-wider text-stone-400">
                Categories ({selectedCategories.length}/{ALL_CATEGORIES.length})
              </span>
              <div className="flex items-center gap-3 text-xs">
                <button
                  type="button"
                  onClick={selectAllCategories}
                  className="text-amber-400 hover:text-amber-300 cursor-pointer"
                >
                  Select all
                </button>
                <button
                  type="button"
                  onClick={clearAllCategories}
                  className="text-stone-400 hover:text-stone-200 cursor-pointer"
                >
                  Clear
                </button>
              </div>
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {ALL_CATEGORIES.map((cat) => {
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

          <div className="border-t border-stone-800/80 pt-4">
            <span className="mb-2 block text-xs font-semibold uppercase tracking-wider text-stone-400">
              Conflict Resolution
            </span>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <button
                type="button"
                onClick={() => setMode('merge')}
                className={`rounded-xl border p-3 text-left transition cursor-pointer ${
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
                className={`rounded-xl border p-3 text-left transition cursor-pointer ${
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

      {/* Direct Server-to-Server Sync */}
      <SettingsPanel
        title="Direct Server-to-Server Sync"
        summary={direction === 'push' ? 'Push → Remote' : 'Pull ← Remote'}
        defaultOpen
        lockable={false}
        bodyClassName="space-y-4 p-4"
      >
        <p className="text-xs leading-relaxed text-stone-400">
          Connect directly from this server to another Audiobook Server (e.g., dev ↔ prod) to
          preview and sync your user data in one step.
        </p>
        <form onSubmit={handleRemoteSubmit} className="space-y-4">
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <button
              type="button"
              onClick={() => {
                setDirection('push');
                setRemoteSummary(null);
              }}
              className={`flex items-center gap-2.5 rounded-xl border p-3 text-left transition cursor-pointer ${
                direction === 'push'
                  ? 'border-amber-500/50 bg-amber-500/10 text-stone-100'
                  : 'border-stone-800 bg-stone-900/50 text-stone-300 hover:border-stone-700'
              }`}
            >
              <ArrowUpFromLine className="h-4 w-4 shrink-0 text-amber-400" />
              <div className="min-w-0">
                <div className="text-sm font-medium">Push to Remote</div>
                <div className="text-xs text-stone-400">
                  Send this server&apos;s data → remote server
                </div>
              </div>
            </button>
            <button
              type="button"
              onClick={() => {
                setDirection('pull');
                setRemoteSummary(null);
              }}
              className={`flex items-center gap-2.5 rounded-xl border p-3 text-left transition cursor-pointer ${
                direction === 'pull'
                  ? 'border-amber-500/50 bg-amber-500/10 text-stone-100'
                  : 'border-stone-800 bg-stone-900/50 text-stone-300 hover:border-stone-700'
              }`}
            >
              <ArrowDownToLine className="h-4 w-4 shrink-0 text-amber-400" />
              <div className="min-w-0">
                <div className="text-sm font-medium">Pull from Remote</div>
                <div className="text-xs text-stone-400">
                  Fetch remote server&apos;s data → this server
                </div>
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
              <p className="mt-1 text-[11px] text-stone-500">
                Must be reachable from this server container (e.g., LAN IP, domain, or Docker host
                URL).
              </p>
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
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-stone-400 hover:text-stone-200 cursor-pointer"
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

          <p className="text-xs text-stone-500">
            Your remote password is never saved and the temporary remote session is automatically
            logged out immediately after syncing. SSO-only accounts can use JSON Export / Import
            below.
          </p>

          {remoteError && (
            <div className="flex items-start gap-2 rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-300">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{remoteError}</span>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="submit"
              disabled={remoteBusy !== null || selectedCategories.length === 0}
              className="inline-flex items-center gap-2 rounded-xl border border-stone-700 bg-stone-800 px-4 py-2 text-xs font-semibold text-stone-100 transition hover:bg-stone-700 disabled:opacity-50 cursor-pointer"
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
              disabled={remoteBusy !== null || selectedCategories.length === 0}
              onClick={requestApplyRemote}
              className="inline-flex items-center gap-2 rounded-xl bg-amber-500 px-4 py-2 text-xs font-semibold text-stone-950 transition hover:bg-amber-400 disabled:opacity-50 cursor-pointer"
            >
              {remoteBusy === 'apply' ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : direction === 'push' ? (
                <ArrowUpFromLine className="h-3.5 w-3.5" />
              ) : (
                <ArrowDownToLine className="h-3.5 w-3.5" />
              )}
              {remoteBusy === 'apply'
                ? 'Syncing...'
                : direction === 'push'
                  ? 'Push Now'
                  : 'Pull Now'}
            </button>
          </div>

          {remoteSummary && (
            <SyncSummaryCard
              title={remoteSummary.title}
              result={remoteSummary.result}
              onApply={remoteSummary.result.dryRun ? requestApplyRemote : undefined}
              applying={remoteBusy === 'apply'}
              applyLabel={
                direction === 'push' ? 'Apply Push to Remote' : 'Apply Pull to This Server'
              }
            />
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
        defaultOpen
        lockable={false}
        bodyClassName="space-y-4 p-4"
      >
        <p className="text-xs leading-relaxed text-stone-400">
          Download your user metadata as a portable JSON file from one server and upload it to
          another—works even when servers cannot reach each other over the network.
        </p>
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              disabled={exporting || selectedCategories.length === 0}
              onClick={() => void handleDownloadExport()}
              className="inline-flex items-center gap-2 rounded-xl border border-stone-700 bg-stone-800 px-4 py-2.5 text-xs font-semibold text-stone-100 transition hover:bg-stone-700 disabled:opacity-50 cursor-pointer"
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
              className={`inline-flex items-center gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-2.5 text-xs font-semibold text-amber-200 transition hover:bg-amber-500/20 cursor-pointer ${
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
                className="text-xs font-medium text-stone-400 hover:text-stone-200 cursor-pointer"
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
