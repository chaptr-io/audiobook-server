import { BookDashed, CalendarClock, Eye, EyeOff, Loader2, Trash2 } from 'lucide-react';
import { memo, useState } from 'react';
import { Link } from 'react-router-dom';
import { formatDuration, formatPublishedDate } from '../../lib/format';
import {
  buildMissingBookDetailHref,
  buildMissingBookDetailPreview,
  type MissingSeriesBookItem,
} from '../../lib/series-missing';
import { RatingBadge } from '../shared/RatingBadge';
import { SeriesSequenceBadge } from './BookCard';
import { MissingBookSearchLinksMenu } from './MissingBookSearchLinksMenu';

interface MissingSeriesBookCardProps {
  item: MissingSeriesBookItem;
  compact?: boolean;
  bookHref?: string;
  seriesId?: string | null;
  seriesName?: string;
  seriesHref?: string;
  authorId?: string | null;
  libraryId?: string | null;
  libraryLabel?: string;
  trackedBookId?: string | null;
  removingTrackedBook?: boolean;
  onRemoveTrackedBook?: (id: string) => void;
  isUnmonitored?: boolean;
  onToggleUnmonitor?: (
    item: MissingSeriesBookItem,
    meta: { seriesId: string | null; seriesName: string | null }
  ) => void;
  togglingUnmonitor?: boolean;
}

export const MissingSeriesBookCard = memo(function MissingSeriesBookCard({
  item,
  compact = false,
  bookHref,
  seriesId = null,
  seriesName,
  seriesHref,
  authorId = null,
  libraryId = null,
  libraryLabel,
  trackedBookId = null,
  removingTrackedBook = false,
  onRemoveTrackedBook,
  isUnmonitored: isUnmonitoredProp,
  onToggleUnmonitor,
  togglingUnmonitor = false,
}: MissingSeriesBookCardProps) {
  const [coverFailed, setCoverFailed] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);

  const showCover = Boolean(item.coverUrl) && !coverFailed;
  const metaParts: string[] = [];
  const publishedLabel = formatPublishedDate(item.publishedDate, item.publishedYear);
  if (publishedLabel) metaParts.push(publishedLabel);
  if (item.durationSec && item.durationSec > 0) metaParts.push(formatDuration(item.durationSec));
  const metaLine = metaParts.join(' · ');
  const isUpcoming = item.isUpcoming;
  const isUnmonitored = isUnmonitoredProp ?? Boolean(item.isUnmonitored);
  const resolvedTrackedBookId = trackedBookId ?? item.trackedBookId ?? null;
  const resolvedBookHref =
    bookHref ??
    buildMissingBookDetailHref({
      trackedBookId: resolvedTrackedBookId,
      asin: item.asin,
      seriesId,
      authorId,
      sequence: item.sequence,
      libraryId,
    });
  const targetHref = resolvedBookHref ?? seriesHref;
  const targetState =
    resolvedBookHref && !resolvedTrackedBookId
      ? { missingPreview: buildMissingBookDetailPreview(item, { seriesId, seriesName }) }
      : undefined;

  const coverContent = showCover ? (
    <>
      <img
        src={item.coverUrl!}
        alt={item.title}
        loading="lazy"
        decoding="async"
        onError={() => setCoverFailed(true)}
        className="h-full w-full object-cover opacity-60 transition-opacity duration-300 group-hover:opacity-80"
      />
      <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-stone-950/90 via-stone-950/25 to-transparent" />
    </>
  ) : (
    <div className="flex h-full w-full flex-col items-center justify-center gap-1.5 p-4 pb-10 text-center">
      <div
        className={`flex h-11 w-11 items-center justify-center rounded-2xl border border-dashed transition ${
          isUpcoming
            ? 'theme-accent-2-button'
            : 'border-amber-500/35 bg-amber-500/10 text-amber-300/80 group-hover:border-amber-400/60 group-hover:bg-amber-500/15 group-hover:text-amber-200'
        }`}
      >
        {isUpcoming ? <CalendarClock className="h-5 w-5" /> : <BookDashed className="h-5 w-5" />}
      </div>
      <span className="text-[11px] font-medium text-stone-400">
        {isUpcoming ? 'Upcoming release' : 'Not in library'}
      </span>
    </div>
  );

  return (
    <div
      className={`@container group relative flex h-full flex-col transition ${
        menuOpen ? 'z-30' : ''
      } ${isUnmonitored ? 'opacity-65 hover:opacity-90' : ''}`}
    >
      <div className="relative aspect-square w-full shrink-0 overflow-hidden">
        <div
          className={`absolute inset-0 overflow-hidden border border-dashed bg-stone-950/70 theme-card-elevation transition ${
            isUnmonitored
              ? 'border-stone-700/70 group-hover:border-stone-500/70'
              : isUpcoming
                ? 'border-sky-500/45 group-hover:border-sky-400/75'
                : 'border-amber-500/45 group-hover:border-amber-400/75'
          }`}
        >
          {targetHref ? (
            <Link
              to={targetHref}
              state={targetState}
              className="block h-full w-full"
              aria-label={item.title}
            >
              {coverContent}
            </Link>
          ) : (
            coverContent
          )}

          <div
            className={`pointer-events-none absolute left-1.5 top-1.5 rounded-full border bg-stone-950/85 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide shadow @[160px]:left-2 @[160px]:top-2 @[160px]:px-2 ${
              isUnmonitored
                ? 'border-stone-600/60 text-stone-300'
                : isUpcoming
                  ? 'border-current/40 theme-accent-2-text'
                  : 'border-amber-500/40 text-amber-300'
            }`}
          >
            {isUnmonitored
              ? 'Unmonitored'
              : isUpcoming
                ? 'Upcoming'
                : trackedBookId
                  ? 'Tracked'
                  : 'Missing'}
          </div>

          {item.dramatized && (
            <div
              title="Dramatized adaptation"
              className="pointer-events-none absolute right-1.5 top-1.5 rounded-full bg-violet-950/90 px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wide text-violet-200 shadow ring-1 ring-violet-400/40 @[160px]:right-2 @[160px]:top-2 @[160px]:px-2 @[160px]:text-[10px]"
            >
              Dramatized
            </div>
          )}

          <SeriesSequenceBadge sequence={item.sequence} />

          {libraryLabel && (
            <div
              title={`Library: ${libraryLabel}`}
              className="pointer-events-none absolute bottom-2 left-1.5 max-w-[calc(100%-3rem)] truncate rounded-full border border-stone-700/70 bg-stone-950/90 px-2 py-0.5 text-[10px] font-medium text-stone-200 shadow @[160px]:left-2"
            >
              {libraryLabel}
            </div>
          )}
        </div>

        <MissingBookSearchLinksMenu
          item={item}
          ariaTargetLabel={item.title}
          seriesName={seriesName}
          onOpenChange={setMenuOpen}
          className="absolute bottom-2 right-2 z-10"
        />
      </div>

      <div className="flex min-w-0 flex-1 flex-col justify-between gap-1 pt-2">
        <div className="flex min-w-0 flex-col">
          {targetHref ? (
            <Link
              to={targetHref}
              state={targetState}
              className={`line-clamp-2 font-medium leading-snug text-stone-100 transition hover:text-amber-200 ${
                compact ? 'text-xs' : 'text-xs @[160px]:text-sm'
              }`}
              title={item.title}
            >
              {item.title}
            </Link>
          ) : (
            <a
              href={item.audibleUrl}
              target="_blank"
              rel="noopener noreferrer"
              className={`line-clamp-2 font-medium leading-snug text-stone-100 transition hover:text-amber-200 ${
                compact ? 'text-xs' : 'text-xs @[160px]:text-sm'
              }`}
              title={item.title}
            >
              {item.title}
            </a>
          )}
          {item.authorLabel && (
            <p
              className={`mt-0.5 line-clamp-1 text-stone-400 ${
                compact ? 'text-[11px]' : 'text-[11px] @[160px]:text-xs'
              }`}
              title={item.authorLabel}
            >
              {item.authorLabel}
            </p>
          )}
          {seriesName && seriesHref ? (
            <Link
              to={seriesHref}
              className="mt-0.5 truncate text-[11px] font-medium text-amber-400/85 transition hover:text-amber-300"
              title={seriesName}
            >
              {seriesName}
            </Link>
          ) : seriesName ? (
            <p
              className="mt-0.5 truncate text-[11px] font-medium text-amber-400/85"
              title={seriesName}
            >
              {seriesName}
            </p>
          ) : null}
          {item.rating != null && item.rating > 0 && (
            <div className="mt-0.5">
              <RatingBadge rating={item.rating} ratingCount={item.ratingCount} compact />
            </div>
          )}
        </div>
        {(metaLine || onToggleUnmonitor || (trackedBookId && onRemoveTrackedBook)) && (
          <div className="flex items-center justify-between gap-1.5">
            <p
              className="min-w-0 flex-1 truncate text-[11px] text-stone-400"
              title={metaLine || (isUpcoming ? 'Upcoming release' : 'Missing from library')}
            >
              {metaLine}
            </p>
            {trackedBookId && onRemoveTrackedBook ? (
              <button
                type="button"
                onClick={() => onRemoveTrackedBook(trackedBookId)}
                disabled={removingTrackedBook}
                aria-label={`Remove tracked book ${item.title}`}
                title="Remove tracked book"
                className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-stone-700/70 bg-stone-900/80 text-stone-400 transition hover:border-red-500/50 hover:bg-red-500/10 hover:text-red-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/70 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {removingTrackedBook ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Trash2 className="h-3.5 w-3.5" />
                )}
              </button>
            ) : onToggleUnmonitor ? (
              <button
                type="button"
                onClick={() =>
                  onToggleUnmonitor(item, {
                    seriesId: seriesId ?? null,
                    seriesName: seriesName ?? null,
                  })
                }
                disabled={togglingUnmonitor}
                aria-label={isUnmonitored ? `Re-monitor ${item.title}` : `Unmonitor ${item.title}`}
                title={
                  isUnmonitored ? 'Re-monitor this missing book' : 'Unmonitor this missing book'
                }
                className={`inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/70 disabled:cursor-not-allowed disabled:opacity-50 ${
                  isUnmonitored
                    ? 'border-amber-500/40 bg-amber-500/10 text-amber-300 hover:border-amber-400/70 hover:bg-amber-500/20'
                    : 'border-stone-700/70 bg-stone-900/80 text-stone-400 hover:border-stone-500 hover:bg-stone-800 hover:text-stone-100'
                }`}
              >
                {togglingUnmonitor ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : isUnmonitored ? (
                  <Eye className="h-3.5 w-3.5" />
                ) : (
                  <EyeOff className="h-3.5 w-3.5" />
                )}
              </button>
            ) : null}
          </div>
        )}
      </div>
    </div>
  );
});
