import { BookOpen, Maximize2 } from 'lucide-react';
import { Fragment, type ReactNode, useState } from 'react';
import { Link } from 'react-router-dom';

export interface BookFileCardDetailRow {
  label: string;
  value: ReactNode;
}

export interface BookFileCardHeaderProps {
  checkbox?: {
    id: string;
    name: string;
    checked: boolean;
    disabled?: boolean;
    ariaLabel: string;
    onChange: (checked: boolean) => void;
  };
  cover?: {
    thumbSrc: string | null;
    fullSrc?: string | null;
    alt: string;
    subtitle?: string | null;
    fallbackLabel?: string;
    lazy?: boolean;
    to?: string;
    onOpenLightbox?: (cover: { src: string; title: string; subtitle?: string | null }) => void;
  };
  title: string;
  titleTo?: string;
  author?: string | null;
  narrator?: string | null;
  series?: string | null;
  seriesTo?: string;
  topRight?: ReactNode;
  details?: BookFileCardDetailRow[];
}

export function BookFileCardHeader({
  checkbox,
  cover,
  title,
  titleTo,
  author,
  narrator,
  series,
  seriesTo,
  topRight,
  details,
}: BookFileCardHeaderProps) {
  const [coverFailed, setCoverFailed] = useState(false);
  const showCoverImage = Boolean(cover?.thumbSrc) && !coverFailed;
  const lightboxSrc = cover?.fullSrc ?? cover?.thumbSrc ?? null;
  const detailRows: BookFileCardDetailRow[] = [
    ...(narrator
      ? [{ label: 'Narrator', value: <span className="truncate text-stone-300">{narrator}</span> }]
      : []),
    ...(details ?? []),
  ];

  return (
    <div className="space-y-2">
      <div className="flex items-start gap-3">
        {checkbox && (
          <input
            id={checkbox.id}
            name={checkbox.name}
            type="checkbox"
            checked={checkbox.checked}
            disabled={checkbox.disabled}
            onChange={(e) => checkbox.onChange(e.target.checked)}
            aria-label={checkbox.ariaLabel}
            className="mt-1 h-4 w-4 shrink-0 rounded border-stone-600 bg-stone-950 text-amber-500 accent-amber-500 focus:ring-amber-500 disabled:cursor-not-allowed disabled:opacity-50"
          />
        )}

        {cover && (
          <div className="relative h-20 w-20 shrink-0 overflow-hidden rounded-xl border border-stone-800 bg-stone-950 sm:h-24 sm:w-24">
            {cover.to ? (
              <Link
                to={cover.to}
                aria-label={`Open ${title}`}
                className="group/cover relative block h-full w-full overflow-hidden rounded-xl focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-amber-400"
              >
                {showCoverImage ? (
                  <img
                    src={cover.thumbSrc!}
                    alt={cover.alt}
                    loading={cover.lazy ? 'lazy' : undefined}
                    decoding="async"
                    onError={() => setCoverFailed(true)}
                    className="h-full w-full object-cover transition-transform duration-200 group-hover/cover:scale-[1.03]"
                  />
                ) : (
                  <div className="flex h-full w-full flex-col items-center justify-center gap-1 text-stone-600">
                    <BookOpen className="h-6 w-6" />
                    <span className="text-[10px]">{cover.fallbackLabel ?? 'No cover'}</span>
                  </div>
                )}
              </Link>
            ) : showCoverImage && lightboxSrc && cover.onOpenLightbox ? (
              <button
                type="button"
                onClick={() =>
                  cover.onOpenLightbox?.({
                    src: lightboxSrc,
                    title,
                    subtitle: cover.subtitle ?? null,
                  })
                }
                aria-label={`View larger cover for ${title}`}
                title="Click to view larger cover"
                className="group/cover relative block h-full w-full cursor-zoom-in overflow-hidden rounded-xl focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-amber-400"
              >
                <img
                  src={cover.thumbSrc!}
                  alt={cover.alt}
                  loading={cover.lazy ? 'lazy' : undefined}
                  decoding="async"
                  onError={() => setCoverFailed(true)}
                  className="h-full w-full object-cover transition-transform duration-200 group-hover/cover:scale-[1.03]"
                />
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute right-1.5 top-1.5 flex h-6 w-6 items-center justify-center rounded-full bg-stone-950/75 text-stone-100 opacity-0 shadow-lg ring-1 ring-stone-700/60 backdrop-blur-sm transition-opacity duration-150 group-hover/cover:opacity-100 group-focus-visible/cover:opacity-100"
                >
                  <Maximize2 className="h-3.5 w-3.5" />
                </span>
              </button>
            ) : (
              <div className="flex h-full w-full flex-col items-center justify-center gap-1 text-stone-600">
                <BookOpen className="h-6 w-6" />
                <span className="text-[10px]">{cover.fallbackLabel ?? 'No cover'}</span>
              </div>
            )}
          </div>
        )}

        <div className="min-w-0 flex-1 space-y-1">
          <h3 className="line-clamp-2 text-sm font-semibold leading-snug text-stone-100 sm:text-base">
            {titleTo ? (
              <Link to={titleTo} className="transition hover:text-amber-300">
                {title}
              </Link>
            ) : (
              title
            )}
          </h3>
          {author && <p className="truncate text-xs text-stone-300">{author}</p>}
          {series && (
            <p className="truncate text-xs text-stone-400">
              {seriesTo ? (
                <Link
                  to={seriesTo}
                  className="transition hover:text-amber-300 hover:underline focus-visible:text-amber-300 focus-visible:underline focus-visible:outline-none"
                >
                  {series}
                </Link>
              ) : (
                series
              )}
            </p>
          )}
        </div>

        {topRight && <div className="shrink-0">{topRight}</div>}
      </div>

      {detailRows.length > 0 && (
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] items-baseline gap-x-2.5 gap-y-1.5 text-xs">
          {detailRows.map((row) => (
            <Fragment key={row.label}>
              <dt className="shrink-0 text-[11px] font-medium text-stone-400">{row.label}:</dt>
              <dd className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-stone-300">
                {row.value}
              </dd>
            </Fragment>
          ))}
        </dl>
      )}
    </div>
  );
}
