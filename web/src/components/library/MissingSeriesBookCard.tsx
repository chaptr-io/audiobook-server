import {
  BookDashed,
  CalendarClock,
  ExternalLink,
  Eye,
  EyeOff,
  Headphones,
  Loader2,
  Search,
} from 'lucide-react';
import { memo, useId, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { formatDuration, formatPublishedDate } from '../../lib/format';
import type { MissingSeriesBookItem } from '../../lib/series-missing';
import { usePopoverDismiss } from '../../lib/usePopoverDismiss';
import { usePopoverPosition } from '../../lib/usePopoverPosition';
import { RatingBadge } from '../shared/RatingBadge';
import { SeriesSequenceBadge } from './BookCard';

interface MissingSeriesBookCardProps {
  item: MissingSeriesBookItem;
  seriesId?: string | null;
  seriesName?: string;
  seriesHref?: string;
  libraryLabel?: string;
  isUnmonitored?: boolean;
  onToggleUnmonitor?: (
    item: MissingSeriesBookItem,
    meta: { seriesId: string | null; seriesName: string | null }
  ) => void;
  togglingUnmonitor?: boolean;
}

export const MissingSeriesBookCard = memo(function MissingSeriesBookCard({
  item,
  seriesId = null,
  seriesName,
  seriesHref,
  libraryLabel,
  isUnmonitored: isUnmonitoredProp,
  onToggleUnmonitor,
  togglingUnmonitor = false,
}: MissingSeriesBookCardProps) {
  const [coverFailed, setCoverFailed] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const searchMenuContainerRef = useRef<HTMLDivElement | null>(null);
  const searchTriggerRef = useRef<HTMLButtonElement | null>(null);
  const searchPanelRef = useRef<HTMLDivElement | null>(null);
  const menuId = useId();

  const popoverStyle = usePopoverPosition({
    open: menuOpen,
    anchorRef: searchMenuContainerRef,
    panelRef: searchPanelRef,
    align: 'right',
    side: 'bottom',
    offset: 6,
    recomputeKey: item.customSearchLinks.length,
    topLayer: true,
  });

  usePopoverDismiss({
    open: menuOpen,
    containerRef: searchMenuContainerRef,
    onClose: () => setMenuOpen(false),
    returnFocusRef: searchTriggerRef,
  });

  const showCover = Boolean(item.coverUrl) && !coverFailed;
  const metaParts: string[] = [];
  const publishedLabel = formatPublishedDate(item.publishedDate, item.publishedYear);
  if (publishedLabel) metaParts.push(publishedLabel);
  if (item.durationSec && item.durationSec > 0) metaParts.push(formatDuration(item.durationSec));
  const metaLine = metaParts.join(' · ');
  const isUpcoming = item.isUpcoming;
  const isUnmonitored = isUnmonitoredProp ?? Boolean(item.isUnmonitored);

  const coverContent = showCover ? (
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
      <div className="relative aspect-square w-full">
        <div
          className={`relative h-full w-full overflow-hidden border border-dashed bg-stone-950/70 theme-card-elevation transition ${
            isUnmonitored
              ? 'border-stone-700/70 group-hover:border-stone-500/70'
              : isUpcoming
                ? 'border-sky-500/45 group-hover:border-sky-400/75'
                : 'border-amber-500/45 group-hover:border-amber-400/75'
          }`}
        >
          {seriesHref ? (
            <Link to={seriesHref} className="block h-full w-full" aria-label={item.title}>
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
            {isUnmonitored ? 'Unmonitored' : isUpcoming ? 'Upcoming' : 'Missing'}
          </div>

          <SeriesSequenceBadge sequence={item.sequence} />

          {libraryLabel && (
            <div
              title={`Library: ${libraryLabel}`}
              className="pointer-events-none absolute bottom-2 left-1.5 max-w-[calc(100%-3rem)] truncate rounded-full border border-stone-700/70 bg-stone-950/85 px-2 py-0.5 text-[10px] font-medium text-stone-200 shadow backdrop-blur-sm @[160px]:left-2"
            >
              {libraryLabel}
            </div>
          )}
        </div>

        <div ref={searchMenuContainerRef} className="absolute bottom-2 right-2 z-10">
          <button
            ref={searchTriggerRef}
            type="button"
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            aria-controls={menuOpen ? menuId : undefined}
            aria-label={`Search links for ${item.title}`}
            title="Search links"
            onClick={() => setMenuOpen((prev) => !prev)}
            className={`inline-flex h-7 w-7 items-center justify-center rounded-lg border shadow backdrop-blur-sm transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/70 ${
              menuOpen
                ? 'border-amber-500/60 bg-stone-950/95 text-amber-300'
                : 'border-stone-600/70 bg-stone-950/85 text-stone-200 hover:border-amber-400/70 hover:bg-stone-900 hover:text-amber-200'
            }`}
          >
            <Search className="h-3.5 w-3.5" />
          </button>
          {menuOpen && (
            <div
              id={menuId}
              ref={searchPanelRef}
              popover="manual"
              role="menu"
              aria-label={`Search links for ${item.title}`}
              style={popoverStyle}
              className="animate-popover-in absolute z-40 m-0 w-52 overflow-y-auto rounded-xl border border-stone-700/80 bg-stone-900/95 theme-popover-shadow backdrop-blur-xl"
            >
              <div className="py-1">
                <a
                  role="menuitem"
                  href={item.audibleUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label={
                    item.source === 'audible'
                      ? `View ${item.title} on Audible`
                      : `Search Audible for ${item.title}`
                  }
                  onClick={() => setMenuOpen(false)}
                  className="group/item flex items-center gap-2.5 px-3 py-2 text-left transition hover:bg-stone-800/90 focus:bg-stone-800/90 focus:outline-none"
                >
                  <span
                    aria-hidden="true"
                    className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-amber-500/15 text-amber-300 ring-1 ring-amber-500/25"
                  >
                    <Headphones className="h-3.5 w-3.5" />
                  </span>
                  <span className="min-w-0 flex-1 truncate text-xs font-medium text-stone-100 transition group-hover/item:text-amber-200">
                    Audible
                  </span>
                  <ExternalLink
                    aria-hidden="true"
                    className="h-3.5 w-3.5 shrink-0 text-stone-500 transition group-hover/item:text-amber-300"
                  />
                </a>
                {item.customSearchLinks.map((custom) => (
                  <a
                    key={custom.id}
                    role="menuitem"
                    href={custom.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label={`Search ${custom.label} for ${item.title}`}
                    onClick={() => setMenuOpen(false)}
                    className="group/item flex items-center gap-2.5 px-3 py-2 text-left transition hover:bg-stone-800/90 focus:bg-stone-800/90 focus:outline-none"
                  >
                    <span
                      aria-hidden="true"
                      className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-stone-800 text-stone-300 ring-1 ring-stone-700/80"
                    >
                      <Search className="h-3.5 w-3.5" />
                    </span>
                    <span className="min-w-0 flex-1 truncate text-xs font-medium text-stone-100 transition group-hover/item:text-amber-200">
                      {custom.label}
                    </span>
                    <ExternalLink
                      aria-hidden="true"
                      className="h-3.5 w-3.5 shrink-0 text-stone-500 transition group-hover/item:text-amber-300"
                    />
                  </a>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      <div className="flex min-w-0 flex-1 flex-col justify-between gap-1 pt-2">
        <div className="flex min-w-0 flex-col">
          {seriesHref ? (
            <Link
              to={seriesHref}
              className="line-clamp-2 text-xs font-medium leading-snug text-stone-100 transition hover:text-amber-200 @[160px]:text-sm"
              title={item.title}
            >
              {item.title}
            </Link>
          ) : (
            <a
              href={item.audibleUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="line-clamp-2 text-xs font-medium leading-snug text-stone-100 transition hover:text-amber-200 @[160px]:text-sm"
              title={item.title}
            >
              {item.title}
            </a>
          )}
          {item.authorLabel && (
            <p
              className="mt-0.5 line-clamp-1 text-[11px] text-stone-400 @[160px]:text-xs"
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
        {(metaLine || onToggleUnmonitor) && (
          <div className="flex items-center justify-between gap-1.5">
            <p
              className="min-w-0 flex-1 truncate text-[11px] text-stone-400"
              title={metaLine || (isUpcoming ? 'Upcoming release' : 'Missing from series')}
            >
              {metaLine}
            </p>
            {onToggleUnmonitor && (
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
            )}
          </div>
        )}
      </div>
    </div>
  );
});
