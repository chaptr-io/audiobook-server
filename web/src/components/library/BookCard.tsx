import { Check, CheckCircle2, HardDriveDownload } from 'lucide-react';
import { type MouseEvent, memo, useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import { useIsBookDownloaded } from '../../context/DownloadsContext';
import { prefetchBookDetail, scheduleBookDetailPrefetch } from '../../lib/book-prefetch';
import {
  getBookOverallPositionSec,
  getBookProgressPct,
  isBookFinished,
  isBookInProgress,
} from '../../lib/progress';
import { useLongPress } from '../../lib/useLongPress';
import type { BookSummary } from '../../types/api';
import { RatingBadge } from '../shared/RatingBadge';
import { BookCover } from './BookCover';

function normalizeSequence(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const cleaned = raw.trim().replace(/^#/, '').trim();
  return cleaned || null;
}

export function getBookSeriesSequence(
  book: Pick<BookSummary, 'seriesList' | 'seriesIndex'>
): string | null {
  for (const entry of book.seriesList) {
    const seq = normalizeSequence(entry.sequence);
    if (seq) return seq;
  }
  return normalizeSequence(book.seriesIndex);
}

export function SeriesSequenceBadge({
  sequence,
  inline = false,
  className,
}: {
  sequence: string | null | undefined;
  inline?: boolean;
  className?: string;
}) {
  const cleaned = normalizeSequence(sequence);
  if (!cleaned) return null;
  const resolvedClass =
    className ??
    (inline
      ? 'px-1.5 py-0.5 text-[10px] @[160px]:px-2 @[160px]:text-[11px]'
      : 'absolute right-1.5 top-1.5 px-1.5 py-0.5 text-[10px] @[160px]:right-2 @[160px]:top-2 @[160px]:px-2 @[160px]:text-[11px]');
  return (
    <div
      className={`pointer-events-none rounded-full bg-stone-950/90 font-semibold text-stone-100 shadow ${resolvedClass}`}
    >
      #{cleaned}
    </div>
  );
}

interface BookCardProps {
  book: BookSummary;
  coverVersion: number;
  sequenceBadge?: string | null;
  subtitle?: string | null;
  metaLine?: string | null;
  libraryLabel?: string;
  compact?: boolean;
  anchorId?: string;
  selectionMode?: boolean;
  isSelected?: boolean;
  onToggleSelect?: (event: { shiftKey: boolean }, book: BookSummary) => void;
  priority?: boolean;
  showRating?: boolean;
  headingLevel?: 'h2' | 'h3';
}

export const BookCard = memo(function BookCard({
  book,
  coverVersion,
  sequenceBadge,
  subtitle,
  metaLine,
  libraryLabel,
  compact = false,
  anchorId,
  selectionMode = false,
  isSelected = false,
  onToggleSelect,
  priority = false,
  showRating = false,
  headingLevel = 'h3',
}: BookCardProps) {
  const resolvedSequence =
    sequenceBadge !== undefined ? sequenceBadge : getBookSeriesSequence(book);
  const resolvedSubtitle = subtitle !== undefined ? subtitle : book.author;
  const isDownloaded = useIsBookDownloaded(book.id);
  const isFinished = isBookFinished(book);
  const hasStarted = isBookInProgress(book);
  const isEbookOnly = Boolean(book.hasEbook && book.hasAudio === false);
  const rawPct = isFinished
    ? 100
    : hasStarted && book.durationSec > 0 && book.progress
      ? Math.min(100, Math.max(2, (getBookOverallPositionSec(book) / book.durationSec) * 100))
      : hasStarted
        ? Math.max(2, getBookProgressPct(book))
        : 0;

  const longPressHandlers = useLongPress({
    enabled: Boolean(onToggleSelect) && !selectionMode,
    onLongPress: () => onToggleSelect?.({ shiftKey: false }, book),
  });

  const cancelPrefetchRef = useRef<(() => void) | null>(null);
  useEffect(() => {
    return () => {
      cancelPrefetchRef.current?.();
      cancelPrefetchRef.current = null;
    };
  }, []);

  const bookPath = `/books/${book.id}`;
  const linkState = { bookSummary: book };

  const handleLinkClick = (e: MouseEvent<HTMLAnchorElement>) => {
    if (onToggleSelect && (selectionMode || e.shiftKey)) {
      e.preventDefault();
      onToggleSelect(e, book);
    }
  };

  const handlePrefetchStart = () => {
    if (selectionMode) return;
    cancelPrefetchRef.current?.();
    cancelPrefetchRef.current = scheduleBookDetailPrefetch(book.id);
  };

  const handlePrefetchCancel = () => {
    cancelPrefetchRef.current?.();
    cancelPrefetchRef.current = null;
  };

  const handleImmediatePrefetch = () => {
    if (selectionMode) return;
    prefetchBookDetail(book.id);
  };

  return (
    <div
      id={anchorId}
      className="@container group relative flex scroll-mt-24 flex-col"
      onMouseEnter={handlePrefetchStart}
      onMouseLeave={handlePrefetchCancel}
      {...longPressHandlers}
    >
      <div
        className={`relative isolate aspect-square w-full overflow-hidden bg-stone-950 theme-card-elevation transition ${
          onToggleSelect ? '[-webkit-touch-callout:none] select-none' : ''
        } ${isSelected ? 'ring-2 ring-amber-400' : ''}`}
      >
        <Link
          to={bookPath}
          state={linkState}
          tabIndex={-1}
          aria-hidden="true"
          onClick={handleLinkClick}
          onPointerDown={handleImmediatePrefetch}
          onFocus={handleImmediatePrefetch}
          className="block h-full w-full"
        >
          <BookCover
            title={book.title}
            author={book.author}
            coverUrl={book.coverUrl}
            coverVersion={coverVersion}
            size={compact ? 'small' : 'thumb'}
            priority={priority}
          />
        </Link>

        <div
          className={`pointer-events-none absolute inset-0 transition-opacity duration-200 ${
            isSelected
              ? 'bg-amber-950/25 opacity-100'
              : 'bg-black/40 opacity-0 group-hover:opacity-100'
          }`}
        />

        {onToggleSelect && (
          <button
            type="button"
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              onToggleSelect(e, book);
            }}
            aria-label={isSelected ? `Deselect ${book.title}` : `Select ${book.title}`}
            aria-pressed={isSelected}
            title={
              isSelected ? 'Deselect (Shift+Click for range)' : 'Select (Shift+Click for range)'
            }
            className={`absolute left-2 top-2 z-20 flex h-6 w-6 items-center justify-center rounded-full border transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 ${
              isSelected
                ? 'border-amber-300 bg-amber-400 text-stone-950 opacity-100 shadow-md shadow-black/60'
                : selectionMode
                  ? 'border-stone-300/80 bg-stone-950/75 text-transparent opacity-100 hover:border-amber-400 hover:bg-stone-900/90'
                  : 'border-stone-300/80 bg-stone-950/75 text-transparent opacity-0 hover:border-amber-400 hover:bg-stone-900/90 focus:opacity-100 group-hover:opacity-100 [@media(hover:none)]:pointer-events-none'
            }`}
          >
            <Check className="h-3.5 w-3.5 stroke-[3]" />
          </button>
        )}

        {(isFinished || isDownloaded || libraryLabel) && (
          <div className="pointer-events-none absolute bottom-2 left-1.5 right-1.5 flex flex-col items-start gap-1 @[140px]:bottom-2.5 @[140px]:left-2 @[140px]:right-2">
            {isDownloaded && !libraryLabel && (
              <div
                title="Downloaded on this device"
                className="theme-accent-2-text flex items-center gap-1 rounded-full bg-stone-950/90 px-1.5 py-0.5 text-[10px] font-semibold shadow ring-1 ring-current/30"
              >
                <HardDriveDownload className="h-3 w-3" />
              </div>
            )}

            {isFinished && (
              <div
                title="Finished"
                className="theme-accent-2-solid flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[10px] font-semibold shadow @[140px]:px-2"
              >
                <CheckCircle2 className="h-3 w-3 shrink-0" />
                <span className="hidden @[140px]:inline">Finished</span>
              </div>
            )}

            {libraryLabel && (
              <div
                title={
                  isDownloaded
                    ? `Library: ${libraryLabel} · Downloaded on this device`
                    : `Library: ${libraryLabel}`
                }
                className="flex max-w-full items-center gap-1 rounded-full border border-stone-700/70 bg-stone-950/90 px-2 py-0.5 text-[10px] font-medium text-stone-200 shadow"
              >
                <span className="min-w-0 truncate">{libraryLabel}</span>
                {isDownloaded && (
                  <HardDriveDownload
                    aria-hidden="true"
                    className="theme-accent-2-text h-3 w-3 shrink-0"
                  />
                )}
              </div>
            )}
          </div>
        )}

        {isEbookOnly && (
          <div
            title="Ebook"
            className={`pointer-events-none absolute top-1.5 rounded-full bg-sky-950/90 px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wide text-sky-200 shadow ring-1 ring-sky-400/40 transition @[140px]:top-2 @[140px]:px-2 @[140px]:text-[10px] ${
              onToggleSelect && (selectionMode || isSelected)
                ? 'left-9'
                : onToggleSelect
                  ? 'left-1.5 group-hover:left-9 group-focus-within:left-9 @[140px]:left-2'
                  : 'left-1.5 @[140px]:left-2'
            }`}
          >
            Ebook
          </div>
        )}

        {(book.dramatized || resolvedSequence) && (
          <div className="pointer-events-none absolute right-1.5 top-1.5 flex items-center gap-1 @[140px]:right-2 @[140px]:top-2">
            {book.dramatized && (
              <div
                title="Dramatized adaptation"
                className="rounded-full bg-violet-950/90 px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wide text-violet-200 shadow ring-1 ring-violet-400/40 @[140px]:px-2 @[140px]:text-[10px]"
              >
                Dramatized
              </div>
            )}
            <SeriesSequenceBadge sequence={resolvedSequence} inline />
          </div>
        )}

        {(hasStarted || isFinished) && (
          <div className="pointer-events-none absolute inset-x-0 bottom-0 h-0.5 bg-stone-950/80 @[180px]:h-1">
            <div
              className={`h-full transition-all ${isFinished ? 'theme-accent-2-bar' : 'bg-amber-400'}`}
              style={{ width: `${rawPct}%` }}
            />
          </div>
        )}
      </div>

      <Link
        to={bookPath}
        state={linkState}
        onClick={handleLinkClick}
        onPointerDown={handleImmediatePrefetch}
        onFocus={handleImmediatePrefetch}
        className="flex flex-1 flex-col pt-2"
      >
        {headingLevel === 'h2' ? (
          <h2
            className={`line-clamp-2 font-medium leading-snug text-stone-100 ${
              compact ? 'text-xs' : 'text-xs @[160px]:text-sm'
            }`}
          >
            {book.title}
          </h2>
        ) : (
          <h3
            className={`line-clamp-2 font-medium leading-snug text-stone-100 ${
              compact ? 'text-xs' : 'text-xs @[160px]:text-sm'
            }`}
          >
            {book.title}
          </h3>
        )}
        {resolvedSubtitle && (
          <p
            className={`mt-0.5 line-clamp-1 text-stone-400 ${
              compact ? 'text-[11px]' : 'text-[11px] @[160px]:text-xs'
            }`}
          >
            {resolvedSubtitle}
          </p>
        )}
        {metaLine && (
          <p className="mt-0.5 line-clamp-1 text-[11px] font-medium text-amber-400/80">
            {metaLine}
          </p>
        )}
        {showRating && book.rating != null && book.rating > 0 && (
          <div className="mt-0.5">
            <RatingBadge
              rating={book.rating}
              ratingCount={book.ratingCount}
              ratingSource={book.ratingSource}
              compact
            />
          </div>
        )}
        {book.userRating != null && book.userRating > 0 && (
          <div
            className="mt-0.5 inline-flex items-center gap-1 text-[11px] font-medium text-amber-400"
            title={`My rating: ${book.userRating.toFixed(1)} / 5`}
          >
            <span>★</span>
            <span className="tabular-nums">{book.userRating.toFixed(1)}</span>
            <span className="text-stone-400">Mine</span>
          </div>
        )}
      </Link>
    </div>
  );
});
