import { Check, CheckCircle2, Minus, Pause, Volume2 } from 'lucide-react';
import { type MouseEvent, memo } from 'react';
import { Link } from 'react-router-dom';
import { type CollapsedSeriesGroup, getSeriesProgressSummary } from '../../lib/library-display';
import { libraryPaths } from '../../lib/library-routes';
import { useLongPress } from '../../lib/useLongPress';
import type { BookSummary } from '../../types/api';
import { SeriesBookCountBadge, SeriesCoverGrid } from './SeriesCard';

export interface CollapsedSeriesGridCardProps {
  group: CollapsedSeriesGroup;
  libraryId: string | null;
  coverVersions: Record<string, number>;
  compact: boolean;
  metaLine: string | null;
  anchorId?: string;
  selectionMode: boolean;
  selectionState: 'none' | 'some' | 'all';
  onToggleSelectBooks: (books: BookSummary[]) => void;
  isActiveSeries?: boolean;
  isPlaying?: boolean;
  priority?: boolean;
  headingLevel?: 'h2' | 'h3';
}

export const CollapsedSeriesGridCard = memo(function CollapsedSeriesGridCard({
  group,
  libraryId,
  coverVersions,
  compact,
  metaLine,
  anchorId,
  selectionMode,
  selectionState,
  onToggleSelectBooks,
  isActiveSeries = false,
  isPlaying = false,
  priority = false,
  headingLevel = 'h3',
}: CollapsedSeriesGridCardProps) {
  const paths = libraryPaths(libraryId);
  const allSelected = selectionState === 'all';
  const someSelected = selectionState === 'some';
  const progress = getSeriesProgressSummary(group.books);
  const targetUrl = group.seriesId ? paths.seriesDetail(group.seriesId) : paths.series;
  const isEmptySeries = group.books.length === 0;
  const isTrackedEmpty = Boolean(group.tracked && isEmptySeries);
  const emptySeriesMissingLabel = (() => {
    if (!isEmptySeries) return null;
    const parts: string[] = [];
    if (group.missingCount && group.missingCount > 0) {
      parts.push(`${group.missingCount} missing`);
    }
    if (group.upcomingCount && group.upcomingCount > 0) {
      parts.push(`${group.upcomingCount} upcoming`);
    }
    return parts.length > 0 ? parts.join(' · ') : null;
  })();
  const resolvedMetaLine =
    metaLine ?? progress.activeProgressLabel ?? (isTrackedEmpty ? emptySeriesMissingLabel : null);

  const longPressHandlers = useLongPress({
    enabled: !selectionMode && !isEmptySeries,
    onLongPress: () => onToggleSelectBooks(group.books),
  });

  const handleLinkClick = (e: MouseEvent<HTMLAnchorElement>) => {
    if (!isEmptySeries && (selectionMode || e.shiftKey)) {
      e.preventDefault();
      onToggleSelectBooks(group.books);
    }
  };

  return (
    <div
      id={anchorId}
      className="@container group relative flex scroll-mt-24 flex-col"
      {...longPressHandlers}
    >
      <div
        className={`relative isolate aspect-square w-full overflow-hidden bg-stone-950 theme-card-elevation transition [-webkit-touch-callout:none] select-none ${
          allSelected ? 'ring-2 ring-amber-400' : someSelected ? 'ring-2 ring-amber-400/60' : ''
        }`}
      >
        <Link
          to={targetUrl}
          onClick={handleLinkClick}
          tabIndex={-1}
          aria-hidden="true"
          className="block h-full w-full"
        >
          <SeriesCoverGrid
            books={group.coverBooks ?? group.books}
            coverVersions={coverVersions}
            priority={priority}
          />
        </Link>

        <div
          className={`pointer-events-none absolute inset-0 z-10 transition-opacity duration-200 ${
            allSelected || someSelected
              ? 'bg-amber-950/25 opacity-100'
              : 'bg-black/35 opacity-0 group-hover:opacity-100'
          }`}
        />

        {/* Select all books in series checkbox */}
        {!isEmptySeries && (
          <button
            type="button"
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              onToggleSelectBooks(group.books);
            }}
            aria-label={
              allSelected
                ? `Deselect all books in ${group.name}`
                : `Select all books in ${group.name}`
            }
            aria-pressed={allSelected ? true : someSelected ? 'mixed' : false}
            title={
              allSelected
                ? `Deselect ${group.books.length} books in series`
                : `Select all ${group.books.length} books in series`
            }
            className={`absolute left-2 top-2 z-20 flex h-6 w-6 items-center justify-center rounded-full border transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 ${
              allSelected
                ? 'border-amber-300 bg-amber-400 text-stone-950 opacity-100 shadow-md shadow-black/60'
                : someSelected
                  ? 'border-amber-400 bg-stone-950/85 text-amber-300 opacity-100'
                  : selectionMode
                    ? 'border-stone-300/80 bg-stone-950/75 text-transparent opacity-100 hover:border-amber-400 hover:bg-stone-900/90'
                    : 'border-stone-300/80 bg-stone-950/75 text-transparent opacity-0 hover:border-amber-400 hover:bg-stone-900/90 focus:opacity-100 group-hover:opacity-100 [@media(hover:none)]:pointer-events-none'
            }`}
          >
            {someSelected ? (
              <Minus className="h-3.5 w-3.5 stroke-[3]" />
            ) : (
              <Check className="h-3.5 w-3.5 stroke-[3]" />
            )}
          </button>
        )}

        {/* Series book count or Tracked/Missing badge */}
        {isTrackedEmpty ? (
          <span className="pointer-events-none absolute right-1.5 top-1.5 z-20 rounded-full border border-amber-500/50 bg-stone-950/85 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-amber-300 shadow @[160px]:right-2 @[160px]:top-2">
            Tracked
          </span>
        ) : isEmptySeries ? (
          <span className="pointer-events-none absolute right-1.5 top-1.5 z-20 rounded-full border border-amber-500/50 bg-stone-950/85 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-amber-300 shadow @[160px]:right-2 @[160px]:top-2">
            Missing
          </span>
        ) : (
          <SeriesBookCountBadge
            count={group.books.length}
            className="pointer-events-none absolute right-1.5 top-1.5 z-20 @[160px]:right-2 @[160px]:top-2"
          />
        )}

        {isActiveSeries ? (
          <div
            title={isPlaying ? 'Playing' : 'Paused'}
            className="pointer-events-none absolute bottom-2 left-1.5 z-20 flex items-center gap-1 rounded-full bg-amber-400/95 px-1.5 py-0.5 text-[10px] font-semibold text-stone-950 shadow @[140px]:bottom-2.5 @[140px]:left-2 @[140px]:px-2"
          >
            {isPlaying ? (
              <Volume2 className="h-3 w-3 shrink-0" />
            ) : (
              <Pause className="h-3 w-3 shrink-0" />
            )}
            <span className="hidden @[140px]:inline">{isPlaying ? 'Playing' : 'Paused'}</span>
          </div>
        ) : progress.isComplete ? (
          <div
            title="Complete"
            className="theme-accent-2-solid pointer-events-none absolute bottom-2 left-1.5 z-20 flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[10px] font-semibold shadow @[140px]:bottom-2.5 @[140px]:left-2 @[140px]:px-2"
          >
            <CheckCircle2 className="h-3 w-3 shrink-0" />
            <span className="hidden @[140px]:inline">Complete</span>
          </div>
        ) : null}

        {progress.hasProgress && (
          <div className="pointer-events-none absolute inset-x-0 bottom-0 z-20 h-0.5 bg-stone-950/80 @[180px]:h-1">
            <div
              className={`h-full transition-all ${progress.isComplete ? 'theme-accent-2-bar' : 'bg-amber-400'}`}
              style={{ width: `${progress.percent}%` }}
            />
          </div>
        )}
      </div>

      <Link to={targetUrl} onClick={handleLinkClick} className="flex flex-1 flex-col pt-2">
        {headingLevel === 'h2' ? (
          <h2
            className={`line-clamp-2 font-medium leading-snug text-stone-100 ${
              compact ? 'text-xs' : 'text-xs @[160px]:text-sm'
            }`}
          >
            {group.name}
          </h2>
        ) : (
          <h3
            className={`line-clamp-2 font-medium leading-snug text-stone-100 ${
              compact ? 'text-xs' : 'text-xs @[160px]:text-sm'
            }`}
          >
            {group.name}
          </h3>
        )}
        <p
          className={`mt-0.5 line-clamp-1 text-stone-400 ${
            compact ? 'text-[11px]' : 'text-[11px] @[160px]:text-xs'
          }`}
        >
          {group.author ? `${group.author} · ` : ''}
          {isTrackedEmpty
            ? 'Tracked · 0 in library'
            : isEmptySeries
              ? (emptySeriesMissingLabel ?? '0 books')
              : group.books.length === 1
                ? '1 book'
                : `${group.books.length} books`}
        </p>
        {resolvedMetaLine && (
          <p className="mt-0.5 line-clamp-1 text-[11px] font-medium text-amber-400/80">
            {resolvedMetaLine}
          </p>
        )}
      </Link>
    </div>
  );
});
