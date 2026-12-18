import {
  AlertCircle,
  ArrowDownToLine,
  ArrowLeftRight,
  ArrowUpFromLine,
  ChevronDown,
  ChevronUp,
  Clock,
  FileJson,
  Server,
} from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import type { ActivityLogEntry } from '../../lib/api/activity';
import type { BookMatchSummary, CategorySyncStats, UserDataSyncCategory } from '../../types/api';
import { SYNC_CATEGORIES } from '../settings/SyncSummaryCard';

const USER_SYNC_ACTIONS = new Set([
  'user_data_auto_sync',
  'user_data_saved_sync',
  'user_data_import',
  'user_data_remote_push',
  'user_data_remote_pull',
  'user_data_remote_bidirectional',
]);

export function isUserDataSyncActivity(entry: ActivityLogEntry): boolean {
  return (
    entry.category === 'sync' || (entry.category === 'user' && USER_SYNC_ACTIONS.has(entry.action))
  );
}

const CATEGORY_LABELS: Record<string, string> = Object.fromEntries(
  SYNC_CATEGORIES.map((c) => [c.id, c.label])
);

const CATEGORY_SHORT_LABELS: Record<string, string> = {
  preferences: 'Settings',
  progress: 'Progress',
  listeningSessions: 'Sessions',
  bookmarks: 'Bookmarks',
  playbackHistory: 'History',
  collections: 'Collections',
  notes: 'Notes',
  archivedUserData: 'Archived',
  hardcoverMappings: 'Hardcover',
  missingAndUpcoming: 'Missing/Upcoming',
  ratings: 'Ratings',
  loudness: 'Loudness',
  bookMetadata: 'Metadata',
  chapters: 'Chapters',
  bookCovers: 'Covers',
  authorSeriesProfiles: 'Profiles',
  serverConfig: 'Server Config',
};

interface SyncChangeItem {
  category: string;
  action: 'created' | 'updated';
  label: string;
  detail?: string;
  bookId?: string;
}

interface SyncPhasePayload {
  bookMatching?: Partial<BookMatchSummary>;
  stats?: Partial<Record<UserDataSyncCategory, CategorySyncStats>>;
  changes?: SyncChangeItem[];
  totalChangeItems?: number;
}

function readStr(val: unknown): string | null {
  return typeof val === 'string' && val.trim().length > 0 ? val.trim() : null;
}

function readNum(val: unknown): number | null {
  return typeof val === 'number' && Number.isFinite(val) ? val : null;
}

function formatDurationMs(ms: number | null): string | null {
  if (ms === null || ms < 0) return null;
  if (ms < 1000) return `${Math.round(ms)}ms`;
  const sec = ms / 1000;
  if (sec < 60) return `${sec.toFixed(sec < 10 ? 1 : 0)}s`;
  const mins = Math.floor(sec / 60);
  const remSec = Math.round(sec % 60);
  return remSec > 0 ? `${mins}m ${remSec}s` : `${mins}m`;
}

function parsePhase(raw: unknown): SyncPhasePayload | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const bookMatching =
    obj.bookMatching && typeof obj.bookMatching === 'object'
      ? (obj.bookMatching as Partial<BookMatchSummary>)
      : undefined;
  const stats =
    obj.stats && typeof obj.stats === 'object'
      ? (obj.stats as Partial<Record<UserDataSyncCategory, CategorySyncStats>>)
      : undefined;
  const changes = Array.isArray(obj.changes)
    ? (obj.changes.filter(
        (c): c is SyncChangeItem =>
          Boolean(c) &&
          typeof c === 'object' &&
          typeof (c as SyncChangeItem).label === 'string' &&
          typeof (c as SyncChangeItem).category === 'string'
      ) as SyncChangeItem[])
    : undefined;
  const totalChangeItems = readNum(obj.totalChangeItems) ?? undefined;

  if (!bookMatching && !stats && (!changes || changes.length === 0)) {
    return null;
  }
  return { bookMatching, stats, changes, totalChangeItems };
}

function PhaseSection({
  title,
  icon,
  phase,
  categories,
  linkLocalBooks,
}: {
  title: string;
  icon: React.ReactNode;
  phase: SyncPhasePayload;
  categories: string[];
  linkLocalBooks: boolean;
}) {
  const [showUnmatched, setShowUnmatched] = useState(false);

  const bm = phase.bookMatching;
  const stats = phase.stats;
  const changes = phase.changes ?? [];
  const totalChangeItems = phase.totalChangeItems ?? changes.length;

  const statRows = (categories.length > 0 ? categories : stats ? Object.keys(stats) : [])
    .map((cat) => {
      const s = stats?.[cat as UserDataSyncCategory];
      if (!s) return null;
      return { cat, s };
    })
    .filter((row): row is { cat: string; s: CategorySyncStats } => row !== null);

  const totalCreated = statRows.reduce((sum, r) => sum + r.s.created, 0);
  const totalUpdated = statRows.reduce((sum, r) => sum + r.s.updated, 0);
  const totalSkipped = statRows.reduce((sum, r) => sum + r.s.skipped, 0);

  const matchMethods = bm?.matchBreakdown
    ? [
        { key: 'fingerprint' as const, label: 'Fingerprint' },
        { key: 'path' as const, label: 'Path' },
        { key: 'asin' as const, label: 'ASIN' },
        { key: 'isbn' as const, label: 'ISBN' },
        { key: 'titleAuthor' as const, label: 'Title & Author' },
      ].filter((m) => (bm.matchBreakdown?.[m.key] ?? 0) > 0)
    : [];

  const unmatchedSamples = Array.isArray(bm?.unmatchedSamples) ? bm.unmatchedSamples : [];

  return (
    <div className="space-y-2.5 rounded-xl border border-stone-800/80 bg-stone-950/60 p-3">
      {/* Phase Header */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-stone-100">
          {icon}
          <span>{title}</span>
        </div>
        {statRows.length > 0 && (
          <div className="flex flex-wrap items-center gap-2.5 text-[11px] text-stone-400">
            <span>
              <strong className="text-emerald-300">{totalCreated}</strong> new
            </span>
            <span>
              <strong className="text-amber-300">{totalUpdated}</strong> updated
            </span>
            <span>
              <strong className="text-stone-300">{totalSkipped}</strong> skipped
            </span>
          </div>
        )}
      </div>

      {/* Book Matching */}
      {bm && typeof bm.totalSourceBooks === 'number' && bm.totalSourceBooks > 0 && (
        <div className="rounded-lg border border-stone-800/70 bg-stone-900/50 px-2.5 py-2 text-[11px]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-stone-300">
              Books matched:{' '}
              <strong className="text-stone-100">
                {bm.matchedBooks ?? 0} / {bm.totalSourceBooks}
              </strong>
              {(bm.unmatchedBooks ?? 0) > 0 && (
                <span className="ml-1.5 text-amber-300">
                  ({bm.unmatchedBooks} not found on target)
                </span>
              )}
            </span>
            {matchMethods.length > 0 && (
              <div className="flex flex-wrap gap-1">
                {matchMethods.map((m) => (
                  <span
                    key={m.key}
                    className="rounded border border-stone-700/70 bg-stone-800/80 px-1.5 py-0.5 text-[10px] text-stone-300"
                  >
                    {m.label}: {bm.matchBreakdown?.[m.key]}
                  </span>
                ))}
              </div>
            )}
          </div>

          {unmatchedSamples.length > 0 && (
            <div className="mt-1.5">
              <button
                type="button"
                onClick={() => setShowUnmatched((v) => !v)}
                className="inline-flex cursor-pointer items-center gap-1 text-[11px] font-medium text-amber-300 hover:text-amber-200"
              >
                {showUnmatched ? (
                  <ChevronUp className="h-3 w-3" />
                ) : (
                  <ChevronDown className="h-3 w-3" />
                )}
                {showUnmatched ? 'Hide' : 'Show'} unmatched books ({unmatchedSamples.length}
                {(bm.unmatchedBooks ?? 0) > unmatchedSamples.length
                  ? ` of ${bm.unmatchedBooks}`
                  : ''}
                )
              </button>
              {showUnmatched && (
                <ul className="mt-1.5 max-h-32 space-y-1 overflow-y-auto rounded-md border border-stone-800 bg-stone-950/70 p-2 text-[11px] text-stone-400">
                  {unmatchedSamples.map((sample, idx) => (
                    <li key={`${sample.relativePath}-${idx}`} className="break-words">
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

      {/* Per-category breakdown */}
      {statRows.length > 0 && (
        <>
          {/* Mobile stacked */}
          <div className="divide-y divide-stone-800/60 overflow-hidden rounded-lg border border-stone-800/70 bg-stone-900/40 sm:hidden">
            {statRows.map(({ cat, s }) => (
              <div key={cat} className="space-y-1 px-2.5 py-2 text-[11px]">
                <div className="font-medium text-stone-200">{CATEGORY_LABELS[cat] ?? cat}</div>
                <div className="grid grid-cols-4 gap-2 text-[10px]">
                  <div>
                    <span className="text-stone-500">New </span>
                    <span className="tabular-nums text-emerald-300">{s.created}</span>
                  </div>
                  <div>
                    <span className="text-stone-500">Upd </span>
                    <span className="tabular-nums text-amber-300">{s.updated}</span>
                  </div>
                  <div>
                    <span className="text-stone-500">Skip </span>
                    <span className="tabular-nums text-stone-400">{s.skipped}</span>
                  </div>
                  <div>
                    <span className="text-stone-500">Miss </span>
                    <span className="tabular-nums text-stone-400">{s.unmatched}</span>
                  </div>
                </div>
              </div>
            ))}
          </div>

          {/* Desktop table */}
          <div className="hidden overflow-hidden rounded-lg border border-stone-800/70 bg-stone-900/40 sm:block">
            <table className="w-full table-fixed text-left text-[11px]">
              <thead>
                <tr className="border-b border-stone-800/70 text-[10px] uppercase tracking-wider text-stone-500">
                  <th className="px-2.5 py-1.5 font-medium">Category</th>
                  <th className="w-14 px-2 py-1.5 text-right font-medium">New</th>
                  <th className="w-16 px-2 py-1.5 text-right font-medium">Updated</th>
                  <th className="w-16 px-2 py-1.5 text-right font-medium">Skipped</th>
                  <th className="w-18 px-2 py-1.5 text-right font-medium">Unmatched</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-800/50">
                {statRows.map(({ cat, s }) => (
                  <tr key={cat} className="text-stone-300">
                    <td className="min-w-0 truncate px-2.5 py-1.5 font-medium text-stone-200">
                      {CATEGORY_LABELS[cat] ?? cat}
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
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      {/* Concrete changed items */}
      {changes.length > 0 && (
        <div className="space-y-1.5">
          <div className="text-[10px] font-semibold uppercase tracking-wider text-stone-400">
            Changes ({changes.length}
            {totalChangeItems > changes.length ? ` of ${totalChangeItems}` : ''})
          </div>
          <ul className="max-h-52 divide-y divide-stone-800/60 overflow-y-auto rounded-lg border border-stone-800/70 bg-stone-900/40 text-xs">
            {changes.map((item, idx) => (
              <li
                key={`${item.category}-${item.label}-${idx}`}
                className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-2.5 py-1.5"
              >
                <div className="flex min-w-0 items-center gap-1.5">
                  <span
                    className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase ${
                      item.action === 'created'
                        ? 'bg-emerald-500/15 text-emerald-300'
                        : 'bg-amber-500/15 text-amber-300'
                    }`}
                  >
                    {item.action === 'created' ? 'New' : 'Upd'}
                  </span>
                  <span className="shrink-0 rounded bg-stone-800 px-1.5 py-0.5 text-[10px] text-stone-300">
                    {CATEGORY_SHORT_LABELS[item.category] ?? item.category}
                  </span>
                  {linkLocalBooks && item.bookId ? (
                    <Link
                      to={`/books/${encodeURIComponent(item.bookId)}`}
                      className="min-w-0 truncate font-medium text-amber-300 hover:text-amber-200 hover:underline"
                    >
                      {item.label}
                    </Link>
                  ) : (
                    <span className="min-w-0 truncate font-medium text-stone-200">
                      {item.label}
                    </span>
                  )}
                </div>
                {item.detail && (
                  <span className="shrink-0 font-mono text-[11px] text-stone-400">
                    {item.detail}
                  </span>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

export function UserSyncActivityDetails({ entry }: { entry: ActivityLogEntry }) {
  const details = entry.details ?? {};
  const trigger = readStr(details.trigger);
  const direction = readStr(details.direction);
  const mode = readStr(details.mode);
  const remoteUrl = readStr(details.remoteUrl);
  const remoteUsername = readStr(details.remoteUsername);
  const sourceLabel = readStr(details.sourceLabel);
  const errorText = readStr(details.error);
  const durationLabel = formatDurationMs(readNum(details.durationMs));
  const categories = Array.isArray(details.categories)
    ? details.categories.filter((c: unknown): c is string => typeof c === 'string')
    : [];

  const pullPhase = parsePhase(details.pull);
  const pushPhase = parsePhase(details.push);

  // Standalone JSON import or legacy user_data_import stores bookMatching/stats/changes at top level
  const topLevelPhase =
    !pullPhase && !pushPhase
      ? parsePhase({
          bookMatching: details.bookMatching,
          stats: details.stats,
          changes: details.changes,
          totalChangeItems: details.totalChangeItems,
        })
      : null;

  const legacyPulled = readNum(details.pulledChanges);
  const legacyPushed = readNum(details.pushedChanges);

  const triggerLabel =
    trigger === 'scheduled'
      ? 'Scheduled Auto-Sync'
      : trigger === 'json_import' || entry.action === 'user_data_import'
        ? 'JSON Import'
        : 'Manual Sync';

  const directionLabel =
    direction === 'bidirectional'
      ? 'Bi-directional'
      : direction === 'pull'
        ? 'Pull ← Remote'
        : direction === 'push'
          ? 'Push → Remote'
          : null;

  return (
    <div className="space-y-3 rounded-xl border border-stone-800/80 bg-stone-900/50 p-3">
      {/* Metadata badges */}
      <div className="flex flex-wrap items-center gap-2 text-[11px]">
        <span className="rounded-md border border-stone-700/80 bg-stone-800/80 px-2 py-0.5 font-medium text-stone-200">
          {triggerLabel}
        </span>
        {directionLabel && (
          <span className="inline-flex items-center gap-1 rounded-md border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 font-medium text-amber-300">
            <ArrowLeftRight className="h-3 w-3" />
            {directionLabel}
          </span>
        )}
        {mode && (
          <span className="rounded-md border border-stone-700/80 bg-stone-800/60 px-2 py-0.5 text-stone-300">
            {mode === 'overwrite' ? 'Source Wins (Overwrite)' : 'Smart Merge'}
          </span>
        )}
        {remoteUrl && (
          <span className="inline-flex items-center gap-1 rounded-md border border-stone-700/80 bg-stone-800/60 px-2 py-0.5 text-stone-300">
            <Server className="h-3 w-3 text-stone-400" />
            {remoteUsername ? `@${remoteUsername} · ` : ''}
            {remoteUrl}
          </span>
        )}
        {!remoteUrl && sourceLabel && (
          <span className="inline-flex items-center gap-1 rounded-md border border-stone-700/80 bg-stone-800/60 px-2 py-0.5 text-stone-300">
            <FileJson className="h-3 w-3 text-stone-400" />
            {sourceLabel}
          </span>
        )}
        {durationLabel && (
          <span className="inline-flex items-center gap-1 text-stone-400">
            <Clock className="h-3 w-3" />
            {durationLabel}
          </span>
        )}
      </div>

      {/* Error callout */}
      {errorText && (
        <div className="flex items-start gap-2 rounded-lg border border-red-500/30 bg-red-500/10 p-2.5 text-xs text-red-300">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{errorText}</span>
        </div>
      )}

      {/* Pull & Push sections */}
      {pullPhase && (
        <PhaseSection
          title="Pull ← Remote (Applied Locally)"
          icon={<ArrowDownToLine className="h-3.5 w-3.5 text-amber-400" />}
          phase={pullPhase}
          categories={categories}
          linkLocalBooks
        />
      )}

      {pushPhase && (
        <PhaseSection
          title="Push → Remote (Applied on Remote)"
          icon={<ArrowUpFromLine className="h-3.5 w-3.5 text-amber-400" />}
          phase={pushPhase}
          categories={categories}
          linkLocalBooks={false}
        />
      )}

      {topLevelPhase && (
        <PhaseSection
          title="Imported Locally"
          icon={<FileJson className="h-3.5 w-3.5 text-amber-400" />}
          phase={topLevelPhase}
          categories={categories}
          linkLocalBooks
        />
      )}

      {/* Legacy summary-only fallback */}
      {!pullPhase && !pushPhase && !topLevelPhase && !errorText && (
        <div className="flex flex-wrap items-center gap-3 text-xs text-stone-400">
          {legacyPulled !== null && (
            <span>
              Pulled: <strong className="text-stone-200">{legacyPulled}</strong>
            </span>
          )}
          {legacyPushed !== null && (
            <span>
              Pushed: <strong className="text-stone-200">{legacyPushed}</strong>
            </span>
          )}
          {legacyPulled === null && legacyPushed === null && (
            <span>No additional sync breakdown recorded for this entry.</span>
          )}
        </div>
      )}
    </div>
  );
}
