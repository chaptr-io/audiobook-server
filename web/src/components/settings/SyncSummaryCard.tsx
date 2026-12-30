import { CheckCircle2, ChevronDown, ChevronUp, Loader2, RefreshCw } from 'lucide-react';
import { useState } from 'react';
import type {
  UserDataImportResult,
  UserDataRemoteDirection,
  UserDataSyncCategory,
} from '../../types/api';

export interface SyncDirectionLabels {
  runLabel: string;
  applyLabel: string;
}

const SYNC_DIRECTION_LABELS: Record<UserDataRemoteDirection, SyncDirectionLabels> = {
  bidirectional: {
    runLabel: 'Bi-directional Sync',
    applyLabel: 'Apply Bi-directional Sync',
  },
  push: {
    runLabel: 'Push Now',
    applyLabel: 'Apply Push',
  },
  pull: {
    runLabel: 'Pull Now',
    applyLabel: 'Apply Pull',
  },
};

export function getSyncDirectionLabels(direction: UserDataRemoteDirection): SyncDirectionLabels {
  return SYNC_DIRECTION_LABELS[direction];
}

export const USER_DATA_SYNC_CATEGORY_OPTIONS: Array<{
  id: UserDataSyncCategory;
  group: 'user' | 'catalog';
  label: string;
  description: string;
}> = [
  {
    id: 'preferences',
    group: 'user',
    label: 'Settings & Themes',
    description: 'Playback, audio/EQ, sleep timer, tones, themes, goals, search links, home layout',
  },
  {
    id: 'progress',
    group: 'user',
    label: 'Book Progress & Listens',
    description:
      'Current positions, finished books, preferred version, and per-book audio overrides',
  },
  {
    id: 'readingProgress',
    group: 'user',
    label: 'Ebook Reading Progress',
    description: 'Saved companion EPUB reading positions, chapters, and percentages',
  },
  {
    id: 'listeningSessions',
    group: 'user',
    label: 'Listening Sessions',
    description: 'Listening time history used for stats and streaks',
  },
  {
    id: 'bookmarks',
    group: 'user',
    label: 'Bookmarks',
    description: 'Saved timestamps and labels inside books',
  },
  {
    id: 'playbackHistory',
    group: 'user',
    label: 'Playback Position History',
    description: 'Seek and pause history points per book',
  },
  {
    id: 'collections',
    group: 'user',
    label: 'Collections',
    description: 'Personal collections and their book order',
  },
  {
    id: 'notes',
    group: 'user',
    label: 'Personal Notes',
    description: 'Your saved scratchpad notes',
  },
  {
    id: 'userRatings',
    group: 'user',
    label: 'My Ratings & Reviews',
    description: 'Your personal half-star ratings and private book reviews',
  },
  {
    id: 'archivedUserData',
    group: 'user',
    label: 'Archived User Data',
    description:
      'Saved progress, bookmarks, ratings, collections, and Hardcover links for deleted/replaced books so they auto-restore',
  },
  {
    id: 'hardcoverMappings',
    group: 'user',
    label: 'Hardcover Mappings & Prefs',
    description: 'Per-book Hardcover edition links and sync thresholds (API token is never synced)',
  },
  {
    id: 'missingAndUpcoming',
    group: 'catalog',
    label: 'Missing & Upcoming Books',
    description:
      'Series & author Audible caches, tracked series & books, ignored series, and unmonitored releases',
  },
  {
    id: 'ratings',
    group: 'catalog',
    label: 'Audible Ratings',
    description: 'Book ratings, rating counts, and check timestamps',
  },
  {
    id: 'loudness',
    group: 'catalog',
    label: 'Loudness Analysis',
    description: 'EBU R128 loudness measurements (avoids re-running FFmpeg scans)',
  },
  {
    id: 'bookMetadata',
    group: 'catalog',
    label: 'Book Metadata & Matches',
    description:
      'Curated titles, authors, narrators, series, descriptions, tags, ASIN/ISBN, and match status',
  },
  {
    id: 'chapters',
    group: 'catalog',
    label: 'Book Chapters',
    description: 'Custom and fetched chapter titles and timestamps (remapped to target tracks)',
  },
  {
    id: 'bookCovers',
    group: 'catalog',
    label: 'Book Covers',
    description: 'Hash-diffed cover image sync (transfers only changed covers during remote sync)',
  },
  {
    id: 'authorSeriesProfiles',
    group: 'catalog',
    label: 'Author & Series Profiles',
    description: 'Author bios, hash-diffed author portraits (remote sync), and series descriptions',
  },
  {
    id: 'serverConfig',
    group: 'catalog',
    label: 'Server & Organizer Settings',
    description:
      'Auto-match rules, inbox preferences (excluding local paths), and library organizer templates',
  },
];

const CATEGORY_LABELS: Record<UserDataSyncCategory, string> = Object.fromEntries(
  USER_DATA_SYNC_CATEGORY_OPTIONS.map((c) => [c.id, c.label])
) as Record<UserDataSyncCategory, string>;

export interface SyncSummaryCardProps {
  title: string;
  result: UserDataImportResult;
  onApply?: () => void;
  applying?: boolean;
  applyLabel?: string;
  initialShowUnmatched?: boolean;
}

export function SyncSummaryCard({
  title,
  result,
  onApply,
  applying = false,
  applyLabel = 'Apply Changes',
  initialShowUnmatched = false,
}: SyncSummaryCardProps) {
  const [showUnmatched, setShowUnmatched] = useState(initialShowUnmatched);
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
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          {dryRun ? (
            <span className="shrink-0 rounded-full border border-amber-500/40 bg-amber-500/15 px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-amber-300">
              Preview (No Changes Yet)
            </span>
          ) : (
            <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-emerald-300">
              <CheckCircle2 className="h-3.5 w-3.5" />
              Completed
            </span>
          )}
          <span className="min-w-0 text-sm font-medium text-stone-100 [overflow-wrap:anywhere]">
            {title}
          </span>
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
                className="inline-flex cursor-pointer items-center gap-1 text-xs font-medium text-amber-300 hover:text-amber-200"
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

      {/* Mobile stacked category rows */}
      <div className="mt-3 divide-y divide-stone-800/60 overflow-hidden rounded-lg border border-stone-800/80 bg-stone-900/50 sm:hidden">
        {result.categories.map((cat) => {
          const s = stats[cat];
          if (!s) return null;
          return (
            <div key={cat} className="space-y-1.5 px-3 py-2.5 text-xs">
              <div className="font-medium text-stone-100">{CATEGORY_LABELS[cat]}</div>
              <div className="grid grid-cols-4 gap-2 text-[11px]">
                <div>
                  <span className="text-stone-500">New </span>
                  <span className="font-medium tabular-nums text-emerald-300">{s.created}</span>
                </div>
                <div>
                  <span className="text-stone-500">Upd </span>
                  <span className="font-medium tabular-nums text-amber-300">{s.updated}</span>
                </div>
                <div>
                  <span className="text-stone-500">Skip </span>
                  <span className="font-medium tabular-nums text-stone-400">{s.skipped}</span>
                </div>
                <div>
                  <span className="text-stone-500">Miss </span>
                  <span className="font-medium tabular-nums text-stone-400">{s.unmatched}</span>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Desktop category table */}
      <div className="mt-3 hidden overflow-hidden rounded-lg border border-stone-800/80 bg-stone-900/50 sm:block">
        <table className="hidden w-full table-fixed text-left text-xs sm:table">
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
            className="inline-flex cursor-pointer items-center gap-2 rounded-xl bg-amber-500 px-4 py-2 text-xs font-semibold text-stone-950 transition hover:bg-amber-400 disabled:opacity-50"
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
