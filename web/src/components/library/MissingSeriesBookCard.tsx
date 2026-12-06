import { BookDashed, CalendarClock, ExternalLink, Eye, EyeOff, Loader2 } from 'lucide-react';
import { memo, useState } from 'react';
import { Link } from 'react-router-dom';
import { formatDuration, formatPublishedDate } from '../../lib/format';
import type { MissingSeriesBookItem } from '../../lib/series-missing';
import { SeriesSequenceBadge } from './BookCard';

interface MissingSeriesBookCardProps {
  item: MissingSeriesBookItem;
  seriesName?: string;
  seriesHref?: string;
  isUnmonitored?: boolean;
  onToggleUnmonitor?: () => void;
  togglingUnmonitor?: boolean;
}

export const MissingSeriesBookCard = memo(function MissingSeriesBookCard({
  item,
  seriesName,
  seriesHref,
  isUnmonitored: isUnmonitoredProp,
  onToggleUnmonitor,
  togglingUnmonitor = false,
}: MissingSeriesBookCardProps) {
  const [coverFailed, setCoverFailed] = useState(false);
  const showCover = Boolean(item.coverUrl) && !coverFailed;
  const metaParts: string[] = [];
  const publishedLabel = formatPublishedDate(item.publishedDate, item.publishedYear);
  if (publishedLabel) metaParts.push(publishedLabel);
  if (item.durationSec && item.durationSec > 0) metaParts.push(formatDuration(item.durationSec));
  const metaLine = metaParts.join(' · ');
  const isUpcoming = item.isUpcoming;
  const isUnmonitored = isUnmonitoredProp ?? Boolean(item.isUnmonitored);

  return (
    <div
      className={`group relative flex h-full flex-col overflow-hidden rounded-2xl border border-dashed bg-stone-900/40 transition hover:bg-stone-900/70 ${
        isUnmonitored
          ? 'border-stone-700/70 opacity-65 hover:border-stone-500/70 hover:opacity-90'
          : isUpcoming
            ? 'border-sky-500/35 hover:border-sky-400/65'
            : 'border-amber-500/35 hover:border-amber-400/65'
      }`}
    >
      <div className="relative aspect-square w-full overflow-hidden bg-stone-950/70">
        {showCover ? (
          <>
            <img
              src={item.coverUrl!}
              alt={item.title}
              loading="lazy"
              decoding="async"
              onError={() => setCoverFailed(true)}
              className="h-full w-full object-cover opacity-60 saturate-50 transition duration-300 group-hover:opacity-80 group-hover:saturate-75"
            />
            <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-stone-950/90 via-stone-950/25 to-transparent" />
          </>
        ) : (
          <div className="flex h-full w-full flex-col items-center justify-center gap-1.5 p-4 pb-10 text-center">
            <div
              className={`flex h-11 w-11 items-center justify-center rounded-2xl border border-dashed transition ${
                isUpcoming
                  ? 'border-sky-500/35 bg-sky-500/10 text-sky-300/80 group-hover:border-sky-400/60 group-hover:bg-sky-500/15 group-hover:text-sky-200'
                  : 'border-amber-500/35 bg-amber-500/10 text-amber-300/80 group-hover:border-amber-400/60 group-hover:bg-amber-500/15 group-hover:text-amber-200'
              }`}
            >
              {isUpcoming ? (
                <CalendarClock className="h-5 w-5" />
              ) : (
                <BookDashed className="h-5 w-5" />
              )}
            </div>
            <span className="text-[11px] font-medium text-stone-400">
              {isUpcoming ? 'Upcoming release' : 'Not in library'}
            </span>
          </div>
        )}

        <div
          className={`pointer-events-none absolute left-2 top-2 rounded-full border bg-stone-950/85 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide shadow ${
            isUnmonitored
              ? 'border-stone-600/60 text-stone-300'
              : isUpcoming
                ? 'border-sky-500/40 text-sky-300'
                : 'border-amber-500/40 text-amber-300'
          }`}
        >
          {isUnmonitored ? 'Unmonitored' : isUpcoming ? 'Upcoming' : 'Missing'}
        </div>

        <SeriesSequenceBadge sequence={item.sequence} />

        <div className="absolute bottom-2 left-2 right-2 flex flex-wrap items-center justify-center gap-1.5">
          <a
            href={item.audibleUrl}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={
              item.source === 'audible'
                ? `View ${item.title} on Audible`
                : `Search Audible for ${item.title}`
            }
            className="inline-flex items-center gap-1 rounded-full border border-amber-500/45 bg-stone-950/90 px-2.5 py-1 text-[11px] font-semibold text-amber-300 shadow-sm transition hover:border-amber-400 hover:bg-amber-500/20 hover:text-amber-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/70"
          >
            <span>Audible</span>
            <ExternalLink className="h-3 w-3 shrink-0" />
          </a>
          {item.customSearchLinks.map((custom) => (
            <a
              key={custom.id}
              href={custom.href}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={`Search ${custom.label} for ${item.title}`}
              className="inline-flex max-w-[7.5rem] items-center gap-1 rounded-full border border-stone-600/70 bg-stone-950/90 px-2.5 py-1 text-[11px] font-semibold text-stone-200 shadow-sm transition hover:border-stone-400 hover:bg-stone-800 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/70"
            >
              <span className="truncate">{custom.label}</span>
              <ExternalLink className="h-3 w-3 shrink-0" />
            </a>
          ))}
        </div>
      </div>

      <div className="flex min-w-0 flex-1 flex-col justify-between gap-1 p-2.5">
        <div className="flex min-w-0 flex-col gap-0.5">
          <a
            href={item.audibleUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="line-clamp-2 text-xs font-semibold leading-snug text-stone-200 transition hover:text-amber-200 sm:text-sm"
            title={item.title}
          >
            {item.title}
          </a>
          {seriesName && seriesHref ? (
            <Link
              to={seriesHref}
              className="truncate text-[11px] font-medium text-amber-400/85 transition hover:text-amber-300"
              title={seriesName}
            >
              {seriesName}
            </Link>
          ) : seriesName ? (
            <p className="truncate text-[11px] font-medium text-amber-400/85" title={seriesName}>
              {seriesName}
            </p>
          ) : null}
        </div>
        <div className="flex items-center justify-between gap-1.5">
          <p
            className="min-w-0 flex-1 truncate text-[11px] text-stone-400"
            title={metaLine || item.authorLabel || (isUpcoming ? 'Upcoming release' : 'Missing from series')}
          >
            {metaLine || item.authorLabel || (isUpcoming ? 'Upcoming release' : 'Missing from series')}
          </p>
          {onToggleUnmonitor && (
            <button
              type="button"
              onClick={onToggleUnmonitor}
              disabled={togglingUnmonitor}
              aria-label={
                isUnmonitored
                  ? `Re-monitor ${item.title}`
                  : `Unmonitor ${item.title}`
              }
              title={
                isUnmonitored
                  ? 'Re-monitor this missing book'
                  : 'Unmonitor this missing book'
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
          )}
        </div>
      </div>
    </div>
  );
});
