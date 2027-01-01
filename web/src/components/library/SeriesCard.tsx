import { Check, CheckCircle2, Layers, Minus } from 'lucide-react';
import {
  type MouseEvent,
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { Link } from 'react-router-dom';
import { useIsOnline } from '../../context/DownloadsContext';
import { buildSeriesCollageSrcSet, buildSeriesCollageUrl } from '../../lib/cover-url';
import { prefetchSeriesDetail } from '../../lib/book-prefetch';
import { formatDuration } from '../../lib/format';
import { libraryPaths } from '../../lib/library-routes';
import { useLongPress } from '../../lib/useLongPress';
import type { PreviewBook, SeriesSummary } from '../../types/api';
import { BookCover } from './BookCover';

export const SeriesCoverGrid = memo(function SeriesCoverGrid({
  books,
  coverVersions,
  compact = false,
  priority = false,
}: {
  books: Array<
    Pick<PreviewBook, 'id' | 'title' | 'coverUrl'> & {
      author?: string | null;
      isMissing?: boolean;
    }
  >;
  coverVersions: Record<string, number>;
  compact?: boolean;
  priority?: boolean;
}) {
  const shown = books.slice(0, 4);
  const isOnline = useIsOnline();
  const collageSize = compact ? 'small' : 'thumb';
  const hasMissingTiles = shown.some((b) => b.isMissing);
  const collageUrl =
    isOnline && !hasMissingTiles ? buildSeriesCollageUrl(shown, coverVersions, collageSize) : null;
  const collageSrcSet =
    !compact && collageUrl ? buildSeriesCollageSrcSet(shown, coverVersions) : undefined;
  const [collageFailed, setCollageFailed] = useState(false);

  useEffect(() => {
    if (isOnline) {
      setCollageFailed(false);
    }
  }, [collageUrl, isOnline]);

  const useCollage = Boolean(collageUrl && !collageFailed);

  const gridRef = useRef<HTMLDivElement | null>(null);
  const settledRef = useRef<Set<string>>(new Set());

  const imageTileIds = shown
    .filter((b) => Boolean(b.coverUrl))
    .map((b) => `${b.id}:${coverVersions[b.id] ?? 0}`);
  const gridKey = imageTileIds.join('|');
  const needsCoordinatedReveal = !useCollage && shown.length > 1 && imageTileIds.length > 1;

  const [revealed, setRevealed] = useState(!needsCoordinatedReveal);

  // Reset tracking when the set of covers changes; check browser cache synchronously
  // before paint so already-cached series grids never flash opacity-0.
  useLayoutEffect(() => {
    if (!needsCoordinatedReveal) {
      setRevealed(true);
      return;
    }
    settledRef.current = new Set();
    const container = gridRef.current;
    if (container) {
      const imgs = container.querySelectorAll('img');
      if (
        imgs.length > 0 &&
        Array.from(imgs).every((img) => img.complete && img.naturalWidth > 0)
      ) {
        setRevealed(true);
        return;
      }
    }
    setRevealed(false);
  }, [gridKey, needsCoordinatedReveal]);

  // Safety fallback so a single slow/stalled tile on a flaky network never hides loaded tiles forever
  useEffect(() => {
    if (revealed || !needsCoordinatedReveal) return;
    const timer = window.setTimeout(() => {
      setRevealed(true);
    }, 450);
    return () => window.clearTimeout(timer);
  }, [revealed, needsCoordinatedReveal, gridKey]);

  const markTileSettled = useCallback(
    (tileKey: string) => {
      if (!needsCoordinatedReveal) return;
      settledRef.current.add(tileKey);
      if (settledRef.current.size >= imageTileIds.length) {
        setRevealed(true);
      }
    },
    [needsCoordinatedReveal, imageTileIds.length]
  );

  if (shown.length === 0) {
    return (
      <div className="flex h-full w-full items-center justify-center bg-stone-900 text-stone-600">
        <Layers className={compact ? 'h-5 w-5' : 'h-10 w-10'} />
      </div>
    );
  }

  if (useCollage && collageUrl) {
    return (
      <div className="h-full w-full overflow-hidden bg-stone-950">
        <BookCover
          title={shown[0]!.title}
          coverUrl={collageUrl}
          size={collageSize}
          srcSet={collageSrcSet}
          sizes={collageSrcSet ? '(max-width: 640px) 45vw, 220px' : undefined}
          priority={priority}
          decorative={compact}
          onImageError={() => setCollageFailed(true)}
        />
      </div>
    );
  }

  const gapClass = compact ? 'gap-px' : 'gap-0.5';
  const coverSize = compact || shown.length > 1 ? 'small' : 'thumb';
  const revealClass = needsCoordinatedReveal
    ? `transition-opacity duration-150 ${revealed ? 'opacity-100' : 'opacity-0'}`
    : '';
  const renderCover = (book: (typeof shown)[number]) => {
    const tileKey = `${book.id}:${coverVersions[book.id] ?? 0}`;
    const handleSettled =
      needsCoordinatedReveal && book.coverUrl ? () => markTileSettled(tileKey) : undefined;
    const cover = (
      <BookCover
        title={book.title}
        author={shown.length === 1 && !compact ? book.author : undefined}
        coverUrl={book.coverUrl}
        coverVersion={coverVersions[book.id] ?? 0}
        size={coverSize}
        priority={priority}
        decorative={compact}
        disableFade={needsCoordinatedReveal}
        onImageLoad={handleSettled}
        onImageError={handleSettled}
      />
    );
    if (!book.isMissing) return cover;
    return (
      <div className="h-full w-full opacity-60 transition-opacity duration-300 group-hover:opacity-80">
        {cover}
      </div>
    );
  };

  if (shown.length === 1) {
    return (
      <div className="h-full w-full overflow-hidden bg-stone-900">{renderCover(shown[0]!)}</div>
    );
  }

  if (shown.length === 2) {
    return (
      <div
        ref={gridRef}
        className={`grid h-full w-full grid-cols-2 grid-rows-1 ${gapClass} bg-stone-950 ${revealClass}`}
      >
        {shown.map((b) => (
          <div key={b.id} className="overflow-hidden bg-stone-900">
            {renderCover(b)}
          </div>
        ))}
      </div>
    );
  }

  if (shown.length === 3) {
    return (
      <div
        ref={gridRef}
        className={`grid h-full w-full grid-cols-2 grid-rows-2 ${gapClass} bg-stone-950 ${revealClass}`}
      >
        <div className="row-span-2 overflow-hidden bg-stone-900">{renderCover(shown[0]!)}</div>
        <div className="overflow-hidden bg-stone-900">{renderCover(shown[1]!)}</div>
        <div className="overflow-hidden bg-stone-900">{renderCover(shown[2]!)}</div>
      </div>
    );
  }

  return (
    <div
      ref={gridRef}
      className={`grid h-full w-full grid-cols-2 grid-rows-2 ${gapClass} bg-stone-950 ${revealClass}`}
    >
      {shown.map((b) => (
        <div key={b.id} className="overflow-hidden bg-stone-900">
          {renderCover(b)}
        </div>
      ))}
    </div>
  );
});

export function SeriesBookCountBadge({
  count,
  size = 'md',
  surface = 'overlay',
  className = '',
}: {
  count: number;
  size?: 'xs' | 'md';
  surface?: 'overlay' | 'inline';
  className?: string;
}) {
  const sizeClasses =
    size === 'xs'
      ? 'px-1.5 py-0.5 text-[9px] leading-none'
      : 'px-1.5 py-0.5 text-[10px] @[160px]:px-2 @[160px]:text-[11px]';
  const surfaceClasses =
    surface === 'inline'
      ? 'bg-stone-950/85 ring-1 ring-amber-500/20 shadow-sm'
      : 'bg-stone-950/90 shadow';

  return (
    <span
      title={`${count} ${count === 1 ? 'book' : 'books'} in series`}
      aria-label={`${count} ${count === 1 ? 'book' : 'books'} in series`}
      className={`inline-flex items-center justify-center rounded-full font-semibold tabular-nums text-amber-300 ${sizeClasses} ${surfaceClasses} ${className}`}
    >
      {count}
    </span>
  );
}

export const SeriesCard = memo(function SeriesCard({
  series,
  libraryId,
  coverVersions,
  compact = false,
  authorLabel,
  completedCount,
  inProgressCount = 0,
  progressPct,
  totalDurationSec,
  metaLine,
  missingLine,
  anchorId,
  selectionMode = false,
  allSelected = false,
  someSelected = false,
  onToggleSelect,
  priority = false,
  headingLevel = 'h3',
}: {
  series: SeriesSummary;
  libraryId?: string | null;
  coverVersions: Record<string, number>;
  compact?: boolean;
  authorLabel?: string | null;
  completedCount?: number;
  inProgressCount?: number;
  progressPct?: number;
  totalDurationSec?: number;
  metaLine?: string | null;
  missingLine?: string | null;
  anchorId?: string;
  selectionMode?: boolean;
  allSelected?: boolean;
  someSelected?: boolean;
  onToggleSelect?: (series: SeriesSummary) => void;
  priority?: boolean;
  headingLevel?: 'h2' | 'h3';
}) {
  const paths = libraryPaths(libraryId);
  const isTrackedEmpty = Boolean(series.tracked && series.bookCount === 0);
  const coverTiles =
    series.books.length > 0
      ? series.books
      : (series.audibleMissingBooks ?? []).slice(0, 4).map((m) => ({
          id: `missing:${m.asin}`,
          title: m.title,
          coverUrl: m.coverUrl,
          author: m.authors?.[0] ?? null,
          isMissing: true,
        }));
  const resolvedAuthorLabel = authorLabel ?? (isTrackedEmpty ? series.trackedAuthorHint : null);
  const resolvedCompleted = completedCount ?? series.completedCount;
  const resolvedDuration = totalDurationSec ?? series.totalDurationSec;
  const isComplete = series.bookCount > 0 && resolvedCompleted >= series.bookCount;
  const pct =
    progressPct !== undefined
      ? progressPct
      : series.bookCount > 0
        ? Math.round((resolvedCompleted / series.bookCount) * 100)
        : 0;
  const hasProgress = isComplete || resolvedCompleted > 0 || inProgressCount > 0 || pct > 0;

  const longPressHandlers = useLongPress({
    enabled: Boolean(onToggleSelect) && !selectionMode,
    onLongPress: () => onToggleSelect?.(series),
  });

  const prefetchTimerRef = useRef<number | null>(null);

  const cancelPrefetch = useCallback(() => {
    if (prefetchTimerRef.current !== null) {
      window.clearTimeout(prefetchTimerRef.current);
      prefetchTimerRef.current = null;
    }
  }, []);

  const schedulePrefetch = useCallback(() => {
    if (selectionMode) return;
    cancelPrefetch();
    prefetchTimerRef.current = window.setTimeout(() => {
      prefetchTimerRef.current = null;
      prefetchSeriesDetail(series.id, libraryId);
    }, 80);
  }, [cancelPrefetch, libraryId, selectionMode, series.id]);

  useEffect(() => cancelPrefetch, [cancelPrefetch]);

  const handleLinkClick = (e: MouseEvent<HTMLAnchorElement>) => {
    if (onToggleSelect && (selectionMode || e.shiftKey)) {
      e.preventDefault();
      onToggleSelect(series);
    }
  };

  return (
    <div
      id={anchorId}
      className="@container group relative flex scroll-mt-24 flex-col text-left"
      onMouseEnter={schedulePrefetch}
      onMouseLeave={cancelPrefetch}
      onFocus={schedulePrefetch}
      {...longPressHandlers}
    >
      <div
        className={`relative isolate aspect-square w-full overflow-hidden bg-stone-950 theme-card-elevation transition ${
          onToggleSelect ? '[-webkit-touch-callout:none] select-none' : ''
        } ${
          allSelected ? 'ring-2 ring-amber-400' : someSelected ? 'ring-2 ring-amber-400/60' : ''
        }`}
      >
        <Link
          to={paths.seriesDetail(series.id)}
          onClick={handleLinkClick}
          tabIndex={-1}
          aria-hidden="true"
          className="block h-full w-full"
        >
          <SeriesCoverGrid books={coverTiles} coverVersions={coverVersions} priority={priority} />
        </Link>

        <div
          className={`pointer-events-none absolute inset-0 z-[15] transition-opacity duration-200 ${
            allSelected || someSelected
              ? 'bg-amber-950/25 opacity-100'
              : 'bg-black/35 opacity-0 group-hover:opacity-100'
          }`}
        />

        {/* Multi-select checkbox (selects all books in series) */}
        {onToggleSelect && (
          <button
            type="button"
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              onToggleSelect(series);
            }}
            aria-label={
              allSelected
                ? `Deselect all books in ${series.name}`
                : `Select all books in ${series.name}`
            }
            aria-pressed={allSelected ? true : someSelected ? 'mixed' : false}
            title={
              allSelected
                ? `Deselect ${series.bookCount} books in series`
                : `Select all ${series.bookCount} books in series`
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

        {/* Top-right: book count or Tracked badge */}
        <div className="pointer-events-none absolute right-1.5 top-1.5 z-20 flex items-center @[160px]:right-2 @[160px]:top-2">
          {isTrackedEmpty ? (
            <span className="rounded-full border border-amber-500/50 bg-stone-950/85 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-amber-300 shadow">
              Tracked
            </span>
          ) : (
            <SeriesBookCountBadge count={series.bookCount} />
          )}
        </div>

        {/* Bottom-left: Complete badge */}
        {isComplete && (
          <div
            title="Complete"
            className="theme-accent-2-solid pointer-events-none absolute bottom-2 left-1.5 z-20 flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[10px] font-semibold shadow @[140px]:bottom-2.5 @[140px]:left-2 @[140px]:px-2"
          >
            <CheckCircle2 className="h-3 w-3 shrink-0" />
            <span className="hidden @[140px]:inline">Complete</span>
          </div>
        )}

        {/* Bottom progress bar */}
        {hasProgress && (
          <div className="pointer-events-none absolute inset-x-0 bottom-0 z-20 h-0.5 bg-stone-950/80 @[180px]:h-1">
            <div
              className={`h-full transition-all ${isComplete ? 'theme-accent-2-bar' : 'bg-amber-400'}`}
              style={{ width: `${Math.min(100, Math.max(isComplete ? 100 : 2, pct))}%` }}
            />
          </div>
        )}
      </div>

      <Link
        to={paths.seriesDetail(series.id)}
        onClick={handleLinkClick}
        className="flex flex-1 flex-col pt-2"
      >
        {headingLevel === 'h2' ? (
          <h2
            className={`line-clamp-2 font-medium leading-snug text-stone-100 transition group-hover:text-amber-300 ${
              compact ? 'text-xs' : 'text-xs @[160px]:text-sm'
            }`}
          >
            {series.name}
          </h2>
        ) : (
          <h3
            className={`line-clamp-2 font-medium leading-snug text-stone-100 transition group-hover:text-amber-300 ${
              compact ? 'text-xs' : 'text-xs @[160px]:text-sm'
            }`}
          >
            {series.name}
          </h3>
        )}
        {resolvedAuthorLabel && (
          <p
            className={`mt-0.5 line-clamp-1 text-stone-400 ${
              compact ? 'text-[11px]' : 'text-[11px] @[160px]:text-xs'
            }`}
          >
            {resolvedAuthorLabel}
          </p>
        )}
        <p
          className={`mt-0.5 line-clamp-1 text-stone-400 ${
            compact ? 'text-[11px]' : 'text-[11px] @[160px]:text-xs'
          }`}
        >
          {isTrackedEmpty ? (
            'Tracked · 0 in library'
          ) : (
            <>
              {series.bookCount} {series.bookCount === 1 ? 'book' : 'books'}
              {resolvedDuration > 0 && ` · ${formatDuration(resolvedDuration)}`}
              {resolvedCompleted > 0
                ? ` · ${resolvedCompleted}/${series.bookCount} finished`
                : inProgressCount > 0 && pct > 0
                  ? ` · ${pct}%`
                  : ''}
            </>
          )}
        </p>
        {missingLine && (
          <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px]">
            <span className="truncate font-medium text-rose-400/90">{missingLine}</span>
          </div>
        )}
        {metaLine && (
          <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px]">
            <span className="truncate font-medium text-amber-400/80">{metaLine}</span>
          </div>
        )}
      </Link>
    </div>
  );
});
