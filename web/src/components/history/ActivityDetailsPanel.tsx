import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Database,
  FolderInput,
  Globe,
  HardDrive,
  Layers,
  PlayCircle,
  Search,
  Shield,
  Sparkles,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import type { ActivityLogEntry } from '../../lib/api/activity';
import { formatHistoryChangeDisplay, getHistoryFieldLabel } from '../../lib/book-history-format';
import { formatByteProgress, formatBytes, formatTransferRate } from '../../lib/format';
import {
  getHistoryEntryTargetHref,
  getHistoryJobResultHref,
  getHistoryJobResultLinkLabel,
  type HistoryJobResultItem,
} from '../../lib/history-links';
import { useScrollVirtualizer } from '../../lib/useWindowVirtualizer';
import type { BookHistoryChange } from '../../types/api';
import { ExpandableTaskItemRow } from '../batch/toasts/ExpandableTaskItemRow';
import { ClearableInput } from '../ui/ClearableInput';
import { ScanActivityDetails } from './ScanActivityDetails';
import { isUserDataSyncActivity, UserSyncActivityDetails } from './UserSyncActivityDetails';

function readNum(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function readStr(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value : null;
}

function readBool(value: unknown): boolean | null {
  return typeof value === 'boolean' ? value : null;
}

export function formatActivityDurationMs(ms: unknown): string | null {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0) return null;
  if (ms < 1000) return `${Math.round(ms)}ms`;
  const sec = ms / 1000;
  if (sec < 60) return `${sec.toFixed(1)}s`;
  const min = Math.floor(sec / 60);
  const rem = Math.round(sec % 60);
  return `${min}m ${rem}s`;
}

export function formatActivityPositionSec(sec: unknown): string | null {
  if (typeof sec !== 'number' || !Number.isFinite(sec) || sec < 0) return null;
  const total = Math.floor(sec);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  return `${m}:${String(s).padStart(2, '0')}`;
}

const SOURCE_LABELS: Record<string, string> = {
  manual: 'Manual',
  scanner: 'Scanner',
  audible: 'Audible',
  itunes: 'iTunes',
  google_books: 'Google Books',
  open_library: 'Open Library',
  batch: 'Batch Edit',
  file_import: 'File Import',
  organizer: 'Organizer',
  inbox: 'Inbox Import',
  revert: 'Revert',
};

function humanizeDetailKey(key: string): string {
  return key
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_.-]+/g, ' ')
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}

function formatFallbackDetailValue(key: string, value: unknown): string {
  if (value === null || value === undefined) return '—';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (typeof value === 'number') {
    if (/bytes$/i.test(key) && value >= 0) return formatBytes(value);
    if (/ms$/i.test(key) && value >= 0) return formatActivityDurationMs(value) ?? String(value);
    if (/sec$/i.test(key) && value >= 0) return formatActivityPositionSec(value) ?? String(value);
    return value.toLocaleString();
  }
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) {
    const scalars = value.filter(
      (v) => typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean'
    );
    if (scalars.length === value.length) {
      return scalars.map(String).join(', ');
    }
    return `${value.length} item${value.length === 1 ? '' : 's'}`;
  }
  if (typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>);
    if (entries.length === 0) return '{}';
    return entries
      .slice(0, 6)
      .map(([k, v]) => {
        const formatted =
          v === null || v === undefined
            ? String(v)
            : typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean'
              ? String(v)
              : JSON.stringify(v);
        return `${k}=${formatted}`;
      })
      .join(', ');
  }
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }
  return JSON.stringify(value);
}

/** Keys rendered by dedicated structured sections so they aren't duplicated in the fallback grid. */
const HANDLED_DETAIL_KEYS = new Set([
  'durationMs',
  'startedAt',
  'finishedAt',
  'error',
  'method',
  'path',
  'statusCode',
  'ip',
  'userAgent',
  'query',
  'changedKeys',
  'transferredBytes',
  'totalBytes',
  'bytesPerSec',
  'sizeBytes',
  'dbSizeBytes',
  'coversSizeBytes',
  'coverCount',
  'includeCovers',
  'prunedCount',
  'filename',
  'archiveFilename',
  'safetyBackupFilename',
  'clearSessions',
  'restarting',
  'restoredCreatedAt',
  'trigger',
  'taskType',
  'taskName',
  'cronExpression',
  'runId',
  'reason',
  'summary',
  'options',
  'jobId',
  'kind',
  'stage',
  'totalBooks',
  'completedBooks',
  'succeededBooks',
  'failedBooks',
  'skippedBooks',
  'cancelled',
  'completedTracks',
  'totalTracks',
  'currentFile',
  'totalResults',
  'resultsTruncated',
  'results',
  'changes',
  'changedBooks',
  'source',
  'author',
  'libraryId',
  'libraryName',
  'scanRunId',
  'bookHistoryId',
  'chapterCount',
  'previousChapterCount',
  'sidecarUpdated',
  'sourcePath',
  'audibleMatched',
  'itemCount',
  'trackId',
  'positionSec',
  'overallPositionSec',
  'previousPositionSec',
  'durationSec',
  'percentComplete',
  'chapterTitle',
  'sleepTimerLabel',
  'pauseReason',
  'remainingSecBeforeReset',
  'device',
  'providerName',
  'providerSlug',
  'client',
  'email',
  'failures',
  'retryAfterSec',
  'olderThanDays',
  'deletedCount',
]);

function JobResultsList({
  entry,
  results,
  totalResults,
  resultsTruncated,
}: {
  entry: ActivityLogEntry;
  results: HistoryJobResultItem[];
  totalResults: number | null;
  resultsTruncated: boolean;
}) {
  const [statusFilter, setStatusFilter] = useState<'all' | 'succeeded' | 'failed' | 'skipped'>(
    'all'
  );
  const [searchQuery, setSearchQuery] = useState('');
  const [expandedKeys, setExpandedKeys] = useState<Set<string>>(() => new Set());

  useEffect(() => {
    setExpandedKeys(new Set());
  }, [entry.id]);

  const toggleItemExpanded = (key: string) => {
    setExpandedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const counts = useMemo(() => {
    const c = { succeeded: 0, failed: 0, skipped: 0 };
    for (const r of results) {
      if (r.status === 'succeeded') c.succeeded++;
      else if (r.status === 'failed') c.failed++;
      else if (r.status === 'skipped') c.skipped++;
    }
    return c;
  }, [results]);

  const distinctStatuses = useMemo(
    () => (['succeeded', 'failed', 'skipped'] as const).filter((s) => counts[s] > 0),
    [counts]
  );

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return results
      .map((r, origIdx) => ({
        r,
        rowKey: `${r.bookId ?? r.title ?? 'item'}-${origIdx}`,
      }))
      .filter(({ r }) => {
        if (statusFilter !== 'all' && r.status !== statusFilter) return false;
        if (!q) return true;
        if (r.title?.toLowerCase().includes(q)) return true;
        if (r.message?.toLowerCase().includes(q)) return true;
        if (r.bookId?.toLowerCase().includes(q)) return true;
        if (
          r.details?.some(
            (d) => d.label.toLowerCase().includes(q) || d.value.toLowerCase().includes(q)
          )
        ) {
          return true;
        }
        return false;
      });
  }, [results, statusFilter, searchQuery]);

  const showControls = distinctStatuses.length > 1 || results.length >= 4;
  const resultsScrollRef = useRef<HTMLDivElement | null>(null);
  const { virtualItems, totalSize, measureElement } = useScrollVirtualizer({
    count: filtered.length,
    estimateSize: (index) => {
      const item = filtered[index];
      if (!item) return 38;
      if (expandedKeys.has(item.rowKey)) return 140;
      return item.r.message ? 52 : 38;
    },
    scrollElementRef: resultsScrollRef,
    overscan: 8,
    gap: 4,
    getItemKey: (index) => filtered[index]?.rowKey ?? index,
    fallbackViewportHeight: 288,
  });

  // biome-ignore lint/correctness/useExhaustiveDependencies: reset scroll position when entry or filter changes
  useEffect(() => {
    if (resultsScrollRef.current) {
      resultsScrollRef.current.scrollTop = 0;
    }
  }, [entry.id, statusFilter, searchQuery]);

  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-[11px] font-medium uppercase tracking-wider text-stone-400">
          Job Items ({filtered.length}
          {filtered.length !== results.length ? ` of ${results.length}` : ''})
        </div>
        {resultsTruncated && totalResults !== null && (
          <span className="text-[11px] text-stone-500">
            Showing first {results.length} of {totalResults.toLocaleString()} items
          </span>
        )}
      </div>

      {showControls && (
        <div className="flex flex-wrap items-center gap-2">
          {distinctStatuses.length > 1 && (
            <div className="flex flex-wrap items-center gap-1">
              <button
                type="button"
                onClick={() => setStatusFilter('all')}
                className={`rounded-full border px-2 py-0.5 text-[11px] font-medium transition ${
                  statusFilter === 'all'
                    ? 'border-amber-500/50 bg-amber-500/15 text-amber-300'
                    : 'border-stone-800 bg-stone-950/50 text-stone-400 hover:text-stone-200'
                }`}
              >
                All ({results.length})
              </button>
              {distinctStatuses.map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setStatusFilter(statusFilter === st ? 'all' : st)}
                  className={`rounded-full border px-2 py-0.5 text-[11px] font-medium capitalize transition ${
                    statusFilter === st
                      ? 'border-amber-500/50 bg-amber-500/15 text-amber-300'
                      : 'border-stone-800 bg-stone-950/50 text-stone-400 hover:text-stone-200'
                  }`}
                >
                  {st} ({counts[st]})
                </button>
              ))}
            </div>
          )}

          {results.length >= 4 && (
            <div className="relative min-w-[180px] flex-1 sm:max-w-xs">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-stone-500" />
              <ClearableInput
                id={`job-results-search-${entry.id}`}
                name={`jobResultsSearch-${entry.id}`}
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                onClear={() => setSearchQuery('')}
                placeholder="Filter items or messages..."
                className="w-full rounded-lg border border-stone-800 bg-stone-950/70 py-1 pl-8 pr-7 text-xs text-stone-200 placeholder:text-stone-500 focus:border-amber-500/60 focus:outline-none"
              />
            </div>
          )}
        </div>
      )}

      {filtered.length === 0 ? (
        <div className="rounded-lg bg-stone-950/60 px-3 py-3 text-center text-xs text-stone-500">
          No job items match the current filter.
        </div>
      ) : (
        <div
          ref={resultsScrollRef}
          className="thin-scrollbar max-h-72 overflow-y-auto rounded-lg border border-stone-800/60 bg-stone-950/60 p-2"
        >
          <ul className="relative" style={{ height: totalSize }}>
            {virtualItems.map((virtualRow) => {
              const item = filtered[virtualRow.index];
              if (!item) return null;
              const { r, rowKey } = item;
              const itemHref = getHistoryJobResultHref(entry, r);
              const linkLabel = getHistoryJobResultLinkLabel(entry);
              const itemLabel = r.title ?? r.bookId ?? 'Item';
              const status = r.status ?? 'succeeded';
              const statusLabel =
                status === 'succeeded' ? 'Succeeded' : status === 'failed' ? 'Failed' : 'Skipped';
              const badgeClass =
                status === 'succeeded'
                  ? 'theme-accent-2-pill'
                  : status === 'failed'
                    ? 'bg-rose-500/15 text-rose-300'
                    : 'bg-stone-800 text-stone-400';
              return (
                <ExpandableTaskItemRow
                  key={rowKey}
                  icon={
                    status === 'succeeded' ? (
                      <CheckCircle2 className="h-3 w-3" />
                    ) : status === 'failed' ? (
                      <AlertCircle className="h-3 w-3" />
                    ) : (
                      <span className="h-1.5 w-1.5 rounded-full bg-current" />
                    )
                  }
                  iconClassName={badgeClass}
                  title={itemLabel}
                  statusLabel={statusLabel}
                  statusBadgeClassName={badgeClass}
                  previewText={r.message}
                  message={r.message}
                  messageTone={status === 'failed' ? 'danger' : 'default'}
                  details={r.details}
                  href={itemHref}
                  linkLabel={linkLabel}
                  isExpanded={expandedKeys.has(rowKey)}
                  onToggle={() => toggleItemExpanded(rowKey)}
                  rowMeasureRef={measureElement}
                  dataIndex={virtualRow.index}
                  style={{
                    position: 'absolute',
                    top: 0,
                    left: 0,
                    width: '100%',
                    transform: `translateY(${virtualRow.start}px)`,
                  }}
                  compact
                />
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}

export function ActivityDetailsPanel({ entry }: { entry: ActivityLogEntry }) {
  if (entry.category === 'scan') {
    return <ScanActivityDetails entry={entry} />;
  }
  if (isUserDataSyncActivity(entry)) {
    return <UserSyncActivityDetails entry={entry} />;
  }

  const details = entry.details ?? {};
  const durationLabel = formatActivityDurationMs(details.durationMs);
  const startedAt = readStr(details.startedAt);
  const finishedAt = readStr(details.finishedAt);
  const errorText = readStr(details.error);

  const method = readStr(details.method);
  const path = readStr(details.path);
  const statusCode = readNum(details.statusCode);
  const ip = readStr(details.ip);
  const userAgent = readStr(details.userAgent);
  const device = readStr(details.device);

  const transferredBytes = readNum(details.transferredBytes);
  const totalBytes = readNum(details.totalBytes) ?? readNum(details.sizeBytes);
  const bytesPerSec = readNum(details.bytesPerSec);
  const byteSummary =
    transferredBytes !== null
      ? formatByteProgress(transferredBytes, totalBytes ?? transferredBytes)
      : totalBytes !== null
        ? formatBytes(totalBytes)
        : null;
  const speedSummary =
    bytesPerSec !== null && bytesPerSec > 0 ? formatTransferRate(bytesPerSec) : null;

  // Job / Task metrics
  const jobId = readStr(details.jobId);
  const runId = readStr(details.runId);
  const jobKind = readStr(details.kind);
  const stage = readStr(details.stage);
  const totalBooks = readNum(details.totalBooks);
  const completedBooks = readNum(details.completedBooks);
  const succeededBooks = readNum(details.succeededBooks);
  const failedBooks = readNum(details.failedBooks);
  const skippedBooks = readNum(details.skippedBooks);
  const completedTracks = readNum(details.completedTracks);
  const totalTracks = readNum(details.totalTracks);
  const currentFile = readStr(details.currentFile);
  const trigger = readStr(details.trigger);
  const taskType = readStr(details.taskType);
  const cronExpression = readStr(details.cronExpression);
  const reason = readStr(details.reason);
  const taskOptions =
    details.options && typeof details.options === 'object' && !Array.isArray(details.options)
      ? (details.options as Record<string, unknown>)
      : null;

  // Book / Inbox / Transfer details
  const source = readStr(details.source);
  const author = readStr(details.author);
  const libraryName = readStr(details.libraryName);
  const sourcePath = readStr(details.sourcePath);
  const audibleMatched = readBool(details.audibleMatched);
  const itemCount = readNum(details.itemCount);
  const scanRunId = readStr(details.scanRunId);
  const chapterCount = readNum(details.chapterCount);
  const previousChapterCount = readNum(details.previousChapterCount);
  const sidecarUpdated = readBool(details.sidecarUpdated);

  // Playback details
  const chapterTitle = readStr(details.chapterTitle);
  const positionSec = readNum(details.overallPositionSec) ?? readNum(details.positionSec);
  const previousPositionSec = readNum(details.previousPositionSec);
  const durationSec = readNum(details.durationSec);
  const percentComplete = readNum(details.percentComplete);
  const sleepTimerLabel = readStr(details.sleepTimerLabel);
  const pauseReason = readStr(details.pauseReason);
  const pauseReasonLabel =
    pauseReason === 'pause_noisy'
      ? 'Headset disconnected'
      : pauseReason === 'pause_audio_focus'
        ? 'Audio focus lost'
        : pauseReason === 'pause_media_button'
          ? 'Media button / headset'
          : pauseReason === 'pause_sleep_timer'
            ? 'Sleep timer'
            : pauseReason === 'pause_remote'
              ? 'Remote'
              : pauseReason === 'pause'
                ? 'In-app'
                : pauseReason;
  const remainingSecBeforeReset = readNum(details.remainingSecBeforeReset);

  // Backup / Admin / Auth details
  const dbSizeBytes = readNum(details.dbSizeBytes);
  const coversSizeBytes = readNum(details.coversSizeBytes);
  const coverCount = readNum(details.coverCount);
  const includeCovers = readBool(details.includeCovers);
  const prunedCount = readNum(details.prunedCount);
  const safetyBackupFilename = readStr(details.safetyBackupFilename);
  const archiveFilename = readStr(details.archiveFilename) ?? readStr(details.filename);
  const clearSessions = readBool(details.clearSessions);
  const restoredCreatedAt = readStr(details.restoredCreatedAt);
  const olderThanDays = readNum(details.olderThanDays);
  const deletedCount = readNum(details.deletedCount);
  const changedKeys = Array.isArray(details.changedKeys)
    ? details.changedKeys.filter((k): k is string => typeof k === 'string' && k.length > 0)
    : null;
  const queryParams =
    details.query && typeof details.query === 'object' && !Array.isArray(details.query)
      ? (details.query as Record<string, unknown>)
      : null;

  const providerName = readStr(details.providerName);
  const providerSlug = readStr(details.providerSlug);
  const clientMode = readStr(details.client);
  const email = readStr(details.email);
  const failures = readNum(details.failures);
  const retryAfterSec = readNum(details.retryAfterSec);

  const changes = Array.isArray(details.changes) ? (details.changes as BookHistoryChange[]) : null;
  const results = Array.isArray(details.results)
    ? (details.results as HistoryJobResultItem[])
    : null;
  const totalResults = readNum(details.totalResults);
  const resultsTruncated = details.resultsTruncated === true;

  const targetHref = getHistoryEntryTargetHref(entry);

  const hasJobStats =
    totalBooks !== null ||
    completedBooks !== null ||
    succeededBooks !== null ||
    totalTracks !== null ||
    taskType !== null ||
    cronExpression !== null;

  const hasBackupStats =
    dbSizeBytes !== null ||
    coversSizeBytes !== null ||
    coverCount !== null ||
    includeCovers !== null ||
    safetyBackupFilename !== null ||
    prunedCount !== null;

  const hasPlaybackDetails =
    positionSec !== null ||
    durationSec !== null ||
    percentComplete !== null ||
    chapterTitle !== null ||
    sleepTimerLabel !== null ||
    pauseReason !== null ||
    remainingSecBeforeReset !== null ||
    previousPositionSec !== null;

  const hasInboxOrTransferDetails =
    sourcePath !== null ||
    libraryName !== null ||
    audibleMatched !== null ||
    itemCount !== null ||
    byteSummary !== null ||
    speedSummary !== null;

  const hasAuthDetails =
    providerName !== null ||
    providerSlug !== null ||
    clientMode !== null ||
    email !== null ||
    failures !== null ||
    retryAfterSec !== null;

  const hasBookContext =
    source !== null ||
    author !== null ||
    scanRunId !== null ||
    chapterCount !== null ||
    sidecarUpdated !== null;

  const extraEntries = Object.entries(details).filter(
    ([key, val]) => !HANDLED_DETAIL_KEYS.has(key) && val !== undefined && val !== null && val !== ''
  );

  return (
    <div className="mt-3 space-y-2.5 border-t border-stone-800/80 pt-3 text-xs text-stone-300">
      {/* Core Context Strip */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-stone-400">
        <span>
          Action: <code className="text-stone-200">{entry.action}</code>
        </span>
        <span>
          {startedAt ? 'Started' : 'Time'}:{' '}
          <span className="text-stone-200">
            {new Date(startedAt ?? entry.createdAt).toLocaleString()}
          </span>
        </span>
        {finishedAt && (
          <span>
            Finished:{' '}
            <span className="text-stone-200">{new Date(finishedAt).toLocaleString()}</span>
          </span>
        )}
        {durationLabel && (
          <span className="inline-flex items-center gap-1">
            <Clock className="h-3 w-3 text-amber-400" />
            Duration: <span className="text-stone-200">{durationLabel}</span>
          </span>
        )}
        {entry.actorUsername && (
          <span>
            Actor: <span className="text-stone-200">{entry.actorUsername}</span>
          </span>
        )}
        {entry.targetLabel && (
          <span>
            Target:{' '}
            {targetHref ? (
              <Link to={targetHref} className="text-amber-300 transition hover:text-amber-200">
                {entry.targetLabel}
              </Link>
            ) : (
              <span className="text-stone-200">{entry.targetLabel}</span>
            )}
          </span>
        )}
        {device && (
          <span>
            Device: <span className="capitalize text-stone-200">{device}</span>
          </span>
        )}
        {(jobId || runId) && (
          <span>
            ID:{' '}
            <code className="text-stone-300" title={jobId ?? runId ?? undefined}>
              {(jobId ?? runId ?? '').slice(0, 8)}
            </code>
          </span>
        )}
        {method && path && (
          <span className="inline-flex items-center gap-1.5">
            Endpoint:{' '}
            <code className="text-stone-200">
              {method} {path}
            </code>
            {statusCode !== null && (
              <span
                className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold ${
                  statusCode >= 400
                    ? 'bg-red-500/15 text-red-300'
                    : statusCode >= 300
                      ? 'bg-amber-500/15 text-amber-300'
                      : 'bg-emerald-500/15 text-emerald-300'
                }`}
              >
                {statusCode}
              </span>
            )}
          </span>
        )}
        {ip && (
          <span className="inline-flex items-center gap-1">
            <Globe className="h-3 w-3 text-stone-500" />
            IP: <code className="text-stone-200">{ip}</code>
          </span>
        )}
      </div>

      {userAgent && (
        <div className="truncate text-[11px] text-stone-500" title={userAgent}>
          Client: <span className="text-stone-400">{userAgent}</span>
        </div>
      )}

      {/* Error Banner */}
      {errorText && (
        <div className="rounded-lg border border-red-500/30 bg-red-950/30 px-3 py-2 text-red-200">
          {errorText}
        </div>
      )}

      {/* Job / Scheduled Task Card */}
      {hasJobStats && (
        <div className="rounded-lg border border-stone-800/70 bg-stone-950/50 p-2.5 space-y-1.5">
          <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-stone-400">
            <Layers className="h-3 w-3 text-amber-400" />
            {taskType ? 'Scheduled Task Details' : 'Job Summary'}
          </div>
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px]">
            {jobKind && (
              <span>
                Type:{' '}
                <span className="capitalize text-stone-200">{jobKind.replace(/_/g, ' ')}</span>
              </span>
            )}
            {taskType && (
              <span>
                Task:{' '}
                <span className="capitalize text-stone-200">{taskType.replace(/_/g, ' ')}</span>
              </span>
            )}
            {trigger && (
              <span>
                Trigger: <span className="capitalize text-stone-200">{trigger}</span>
              </span>
            )}
            {cronExpression && (
              <span>
                Schedule: <code className="text-stone-200">{cronExpression}</code>
              </span>
            )}
            {totalBooks !== null && (
              <span>
                Items:{' '}
                <span className="font-medium text-stone-100">
                  {completedBooks !== null && completedBooks !== totalBooks
                    ? `${completedBooks.toLocaleString()} / ${totalBooks.toLocaleString()}`
                    : totalBooks.toLocaleString()}
                </span>
              </span>
            )}
            {succeededBooks !== null && (
              <span>
                Succeeded:{' '}
                <span
                  className={succeededBooks > 0 ? 'font-medium text-emerald-300' : 'text-stone-400'}
                >
                  {succeededBooks.toLocaleString()}
                </span>
              </span>
            )}
            {skippedBooks !== null && skippedBooks > 0 && (
              <span>
                Skipped: <span className="text-stone-300">{skippedBooks.toLocaleString()}</span>
              </span>
            )}
            {failedBooks !== null && failedBooks > 0 && (
              <span>
                Failed:{' '}
                <span className="font-medium text-red-300">{failedBooks.toLocaleString()}</span>
              </span>
            )}
            {totalTracks !== null && (
              <span>
                Tracks:{' '}
                <span className="font-medium text-stone-100">
                  {completedTracks !== null && completedTracks !== totalTracks
                    ? `${completedTracks.toLocaleString()} / ${totalTracks.toLocaleString()}`
                    : totalTracks.toLocaleString()}
                </span>
              </span>
            )}
            {stage && (
              <span>
                Stage: <span className="text-stone-200">{stage}</span>
              </span>
            )}
            {currentFile && (
              <span className="min-w-0 max-w-full break-words">
                File: <code className="text-stone-300">{currentFile}</code>
              </span>
            )}
            {reason && (
              <span>
                Reason: <span className="text-amber-300">{reason}</span>
              </span>
            )}
          </div>
          {taskOptions && Object.keys(taskOptions).length > 0 && (
            <div className="flex flex-wrap gap-1.5 pt-0.5 text-[10px]">
              {Object.entries(taskOptions).map(([k, v]) => (
                <span
                  key={k}
                  className="rounded bg-stone-900 px-1.5 py-0.5 text-stone-300 border border-stone-800"
                >
                  {humanizeDetailKey(k)}: {formatFallbackDetailValue(k, v)}
                </span>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Book Context Card */}
      {hasBookContext && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-lg border border-stone-800/70 bg-stone-950/50 px-3 py-2 text-[11px]">
          <span className="inline-flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-stone-400">
            <Sparkles className="h-3 w-3 text-amber-400" />
            Book
          </span>
          {author && (
            <span>
              Author: <span className="text-stone-200">{author}</span>
            </span>
          )}
          {source && (
            <span>
              Source:{' '}
              <span className="rounded bg-stone-800 px-1.5 py-0.5 text-stone-200">
                {SOURCE_LABELS[source] ?? source}
              </span>
            </span>
          )}
          {chapterCount !== null && (
            <span>
              Chapters:{' '}
              <span className="text-stone-200">
                {previousChapterCount !== null && previousChapterCount !== chapterCount
                  ? `${previousChapterCount} → ${chapterCount}`
                  : chapterCount}
              </span>
            </span>
          )}
          {sidecarUpdated !== null && (
            <span>
              Sidecar:{' '}
              <span className={sidecarUpdated ? 'text-emerald-300' : 'text-stone-400'}>
                {sidecarUpdated ? 'Synced metadata.json' : 'Not synced'}
              </span>
            </span>
          )}
          {scanRunId && (
            <span>
              Scan Run:{' '}
              <code className="text-stone-300" title={scanRunId}>
                {scanRunId.slice(0, 8)}
              </code>
            </span>
          )}
        </div>
      )}

      {/* Playback / Listening Card */}
      {hasPlaybackDetails && (
        <div className="rounded-lg border border-stone-800/70 bg-stone-950/50 p-2.5 space-y-1.5">
          <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-stone-400">
            <PlayCircle className="h-3 w-3 text-amber-400" />
            Playback Details
          </div>
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px]">
            {chapterTitle && (
              <span>
                Chapter: <span className="text-stone-200">{chapterTitle}</span>
              </span>
            )}
            {positionSec !== null && (
              <span>
                Position:{' '}
                <span className="font-medium text-stone-100">
                  {formatActivityPositionSec(positionSec)}
                  {durationSec !== null ? ` / ${formatActivityPositionSec(durationSec)}` : ''}
                </span>
              </span>
            )}
            {percentComplete !== null && (
              <span>
                Progress: <span className="font-medium text-amber-300">{percentComplete}%</span>
              </span>
            )}
            {previousPositionSec !== null && previousPositionSec !== positionSec && (
              <span>
                Previous:{' '}
                <span className="text-stone-300">
                  {formatActivityPositionSec(previousPositionSec)}
                </span>
              </span>
            )}
            {sleepTimerLabel && (
              <span>
                Sleep Timer: <span className="theme-accent-2-text">{sleepTimerLabel}</span>
              </span>
            )}
            {pauseReasonLabel && (
              <span>
                Pause Reason: <span className="text-stone-200">{pauseReasonLabel}</span>
              </span>
            )}
            {remainingSecBeforeReset !== null && (
              <span>
                Remaining before reset:{' '}
                <span className="text-stone-200">
                  {formatActivityPositionSec(remainingSecBeforeReset)}
                </span>
              </span>
            )}
          </div>
          {percentComplete !== null && (
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-stone-800">
              <div
                className="h-full rounded-full bg-amber-400/80"
                style={{ width: `${Math.min(100, Math.max(0, percentComplete))}%` }}
              />
            </div>
          )}
        </div>
      )}

      {/* Transfer & Inbox Card */}
      {hasInboxOrTransferDetails && (
        <div className="rounded-lg border border-stone-800/70 bg-stone-950/50 p-2.5 space-y-1">
          <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-stone-400">
            {sourcePath ? (
              <FolderInput className="h-3 w-3 text-amber-400" />
            ) : (
              <HardDrive className="h-3 w-3 theme-accent-2-text" />
            )}
            {sourcePath ? 'Import / Upload Details' : 'Transfer Details'}
          </div>
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px]">
            {libraryName && (
              <span>
                Library: <span className="text-stone-200">{libraryName}</span>
              </span>
            )}
            {audibleMatched !== null && (
              <span>
                Audible Match:{' '}
                <span className={audibleMatched ? 'text-emerald-300' : 'text-stone-400'}>
                  {audibleMatched ? 'Matched' : 'Not matched'}
                </span>
              </span>
            )}
            {itemCount !== null && (
              <span>
                Items: <span className="text-stone-200">{itemCount.toLocaleString()}</span>
              </span>
            )}
            {byteSummary && (
              <span>
                Size: <span className="font-medium text-stone-100">{byteSummary}</span>
              </span>
            )}
            {speedSummary && (
              <span>
                Speed: <span className="text-emerald-300">{speedSummary}</span>
              </span>
            )}
          </div>
          {sourcePath && (
            <div className="min-w-0 break-words font-mono text-[11px] text-stone-400">
              Path: <span className="text-stone-300">{sourcePath}</span>
            </div>
          )}
        </div>
      )}

      {/* Backup / Admin Card */}
      {(hasBackupStats || olderThanDays !== null || deletedCount !== null) && (
        <div className="rounded-lg border border-stone-800/70 bg-stone-950/50 p-2.5 space-y-1">
          <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-stone-400">
            <Database className="h-3 w-3 text-amber-400" />
            {hasBackupStats ? 'Backup Details' : 'Maintenance Details'}
          </div>
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px]">
            {archiveFilename && (
              <span>
                Archive: <code className="text-stone-200">{archiveFilename}</code>
              </span>
            )}
            {trigger && !hasJobStats && (
              <span>
                Trigger: <span className="capitalize text-stone-200">{trigger}</span>
              </span>
            )}
            {includeCovers !== null && (
              <span>
                Covers:{' '}
                <span className="text-stone-200">
                  {includeCovers
                    ? coverCount !== null
                      ? `Included (${coverCount.toLocaleString()})`
                      : 'Included'
                    : 'DB only'}
                </span>
              </span>
            )}
            {dbSizeBytes !== null && (
              <span>
                DB Size: <span className="text-stone-200">{formatBytes(dbSizeBytes)}</span>
              </span>
            )}
            {coversSizeBytes !== null && coversSizeBytes > 0 && (
              <span>
                Covers Size: <span className="text-stone-200">{formatBytes(coversSizeBytes)}</span>
              </span>
            )}
            {prunedCount !== null && prunedCount > 0 && (
              <span>
                Pruned Old Backups: <span className="text-stone-200">{prunedCount}</span>
              </span>
            )}
            {safetyBackupFilename && (
              <span>
                Safety Backup: <code className="text-stone-200">{safetyBackupFilename}</code>
              </span>
            )}
            {clearSessions !== null && (
              <span>
                Cleared Sessions:{' '}
                <span className="text-stone-200">{clearSessions ? 'Yes' : 'No'}</span>
              </span>
            )}
            {restoredCreatedAt && (
              <span>
                Backup Date:{' '}
                <span className="text-stone-200">
                  {new Date(restoredCreatedAt).toLocaleString()}
                </span>
              </span>
            )}
            {olderThanDays !== null && (
              <span>
                Retention: <span className="text-stone-200">{olderThanDays} days</span>
              </span>
            )}
            {deletedCount !== null && (
              <span>
                Deleted Entries:{' '}
                <span className="font-medium text-stone-100">{deletedCount.toLocaleString()}</span>
              </span>
            )}
          </div>
        </div>
      )}

      {/* Auth / SSO Card */}
      {hasAuthDetails && (
        <div className="rounded-lg border border-stone-800/70 bg-stone-950/50 p-2.5 space-y-1">
          <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-stone-400">
            <Shield className="h-3 w-3 text-amber-400" />
            Authentication Details
          </div>
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px]">
            {(providerName || providerSlug) && (
              <span>
                Provider:{' '}
                <span className="text-stone-200">
                  {providerName ?? providerSlug}
                  {providerName && providerSlug ? ` (${providerSlug})` : ''}
                </span>
              </span>
            )}
            {clientMode && (
              <span>
                Client: <span className="capitalize text-stone-200">{clientMode}</span>
              </span>
            )}
            {email && (
              <span>
                Email: <span className="text-stone-200">{email}</span>
              </span>
            )}
            {reason && !hasJobStats && (
              <span>
                Reason: <code className="text-red-300">{reason}</code>
              </span>
            )}
            {failures !== null && (
              <span>
                Failed Attempts: <span className="font-medium text-red-300">{failures}</span>
              </span>
            )}
            {retryAfterSec !== null && (
              <span>
                Lockout Duration:{' '}
                <span className="text-amber-300">{formatActivityPositionSec(retryAfterSec)}</span>
              </span>
            )}
          </div>
        </div>
      )}

      {/* Modified Fields (HTTP Audit) */}
      {changedKeys && changedKeys.length > 0 && (
        <div className="space-y-1">
          <div className="text-[11px] font-medium uppercase tracking-wider text-stone-400">
            Modified Fields ({changedKeys.length})
          </div>
          <div className="flex flex-wrap gap-1">
            {changedKeys.map((key) => (
              <span
                key={key}
                className="rounded border border-stone-800 bg-stone-950/70 px-1.5 py-0.5 font-mono text-[10px] text-stone-300"
              >
                {key}
              </span>
            ))}
          </div>
        </div>
      )}

      {/* Query Parameters (HTTP Audit) */}
      {queryParams && Object.keys(queryParams).length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-stone-400">
          <span>Query:</span>
          {Object.entries(queryParams).map(([k, v]) => (
            <code
              key={k}
              className="rounded bg-stone-950/70 px-1.5 py-0.5 text-[10px] text-stone-300 border border-stone-800"
            >
              {k}={String(v)}
            </code>
          ))}
        </div>
      )}

      {/* Formatted Field Changes */}
      {changes && changes.length > 0 && (
        <div className="space-y-1">
          <div className="text-[11px] font-medium uppercase tracking-wider text-stone-400">
            Field Changes ({changes.length})
          </div>
          <div className="max-h-60 space-y-1 overflow-y-auto rounded-lg border border-stone-800/60 bg-stone-950/60 p-2.5">
            {changes.map((ch, idx) => {
              const display = formatHistoryChangeDisplay(ch);
              return (
                <div
                  key={`${ch.field}-${idx}`}
                  className="flex flex-wrap items-baseline gap-1.5 text-[11px]"
                >
                  <span className="font-semibold text-amber-300">
                    {getHistoryFieldLabel(ch.field)}:
                  </span>
                  {display.kind === 'detail' ? (
                    <span
                      className={
                        display.tone === 'removed'
                          ? 'text-red-300/80 break-words'
                          : display.tone === 'added'
                            ? 'text-emerald-300/90 break-words'
                            : 'text-stone-300 break-words'
                      }
                    >
                      {display.value}
                    </span>
                  ) : (
                    <>
                      <span className="text-red-300/80 line-through break-words">
                        {display.before}
                      </span>
                      <span className="text-stone-500">→</span>
                      <span className="text-emerald-300/90 break-words">{display.after}</span>
                    </>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Interactive Job Items */}
      {results && results.length > 0 && (
        <JobResultsList
          entry={entry}
          results={results}
          totalResults={totalResults}
          resultsTruncated={resultsTruncated}
        />
      )}

      {/* Additional Details Fallback (ensures no tracked field is ever hidden) */}
      {extraEntries.length > 0 && (
        <div className="space-y-1">
          <div className="text-[11px] font-medium uppercase tracking-wider text-stone-400">
            Additional Details
          </div>
          <div className="flex flex-wrap gap-x-4 gap-y-1 rounded-lg border border-stone-800/60 bg-stone-950/50 px-3 py-2 text-[11px]">
            {extraEntries.map(([key, value]) => (
              <span key={key} className="break-words">
                <span className="text-stone-400">{humanizeDetailKey(key)}:</span>{' '}
                <span className="text-stone-200">{formatFallbackDetailValue(key, value)}</span>
              </span>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
