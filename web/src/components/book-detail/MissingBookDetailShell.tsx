import { ArrowRight, BookDashed, CalendarClock, ExternalLink, Maximize2 } from 'lucide-react';
import { lazy, type ReactNode, Suspense, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useHeaderBackAction } from '../../context/HeaderBackContext';
import { usePageAmbientCover } from '../../context/PageAmbientContext';
import {
  AUDIBLE_REGION_TLD,
  buildAudibleAsinUrl,
  type buildMissingBookExternalLinks,
  type ExternalLinkSiteId,
} from '../../lib/external-links';
import { formatDurationLong, formatPublishedDate } from '../../lib/format';
import { LibraryIcon } from '../../lib/library-icons';
import { libraryPaths } from '../../lib/library-routes';
import type { AudibleRegion, CustomSearchLink } from '../../types/api';
import { SeriesSequenceBadge } from '../library/BookCard';
import { ExternalLinksMenuInner } from '../library/BookExternalLinksMenu';
import { EXTERNAL_LINK_SITE_VISUALS } from '../library/external-link-visuals';
import { RatingBadge } from '../shared/RatingBadge';
import { PageHeader } from '../ui/PageHeader';
import { BookDescriptionAccordion } from './BookDescriptionAccordion';

const LazyCoverLightbox = lazy(() =>
  import('../ui/CoverLightbox').then((m) => ({ default: m.CoverLightbox }))
);

export interface MissingBookDetailShellAuthor {
  id?: string | null;
  name: string;
}

export interface MissingBookDetailShellSeries {
  id?: string | null;
  name: string;
  sequence?: string | null;
  libraryId?: string | null;
}

export interface MissingBookDetailShellLibrary {
  id?: string | null;
  name: string;
  icon?: string | null;
}

export interface MissingBookDetailShellProps {
  backTo: string;
  backLabel: string;
  /** Optional Manage menu rendered in the right PageHeader controls beside Links. */
  manageMenu?: ReactNode;
  /** Optional extra rounded-full hero actions rendered beside the primary external link CTA. */
  heroActions?: ReactNode;
  banner?: ReactNode;
  title: string;
  subtitle?: string | null;
  coverUrl?: string | null;
  coverBadgeLabel: string;
  coverBadgeTone?: 'amber' | 'accent2' | 'muted';
  coverFallbackLabel: string;
  isUpcoming?: boolean;
  sourceLabel: string;
  libraries?: MissingBookDetailShellLibrary[];
  authors: MissingBookDetailShellAuthor[];
  narrators: string[];
  series: MissingBookDetailShellSeries[];
  publishedDate?: string | null;
  publishedYear?: number | null;
  publisher?: string | null;
  language?: string | null;
  genres?: string[];
  durationSec?: number | null;
  rating?: number | null;
  ratingCount?: number | null;
  asin?: string | null;
  isbn?: string | null;
  region: AudibleRegion;
  onRegionChange: (region: AudibleRegion) => void;
  externalLinks: ReturnType<typeof buildMissingBookExternalLinks>;
  customSearchLinks?: CustomSearchLink[];
  description?: string | null;
  descriptionResetKey: string;
  descriptionLoading?: boolean;
  hideDescription?: boolean;
  activeLibraryId: string | null;
  isAdmin: boolean;
  children?: ReactNode;
}

export function MissingBookDetailShell({
  backTo,
  backLabel,
  manageMenu,
  heroActions,
  banner,
  title,
  subtitle,
  coverUrl,
  coverBadgeLabel,
  coverBadgeTone = 'amber',
  coverFallbackLabel,
  isUpcoming = false,
  sourceLabel,
  libraries = [],
  authors,
  narrators,
  series,
  publishedDate,
  publishedYear,
  publisher,
  language,
  genres = [],
  durationSec,
  rating,
  ratingCount,
  asin,
  isbn,
  region,
  onRegionChange,
  externalLinks,
  customSearchLinks,
  description,
  descriptionResetKey,
  descriptionLoading = false,
  hideDescription = false,
  activeLibraryId,
  isAdmin,
  children,
}: MissingBookDetailShellProps) {
  const navigate = useNavigate();
  const [coverFailed, setCoverFailed] = useState(false);
  const [coverLightboxOpen, setCoverLightboxOpen] = useState(false);

  useEffect(() => {
    setCoverFailed(false);
    setCoverLightboxOpen(false);
  }, [coverUrl, descriptionResetKey]);

  usePageAmbientCover(coverUrl ?? null, null);

  const handleBack = () => {
    const historyIdx = (window.history.state as { idx?: number } | null)?.idx;
    if (typeof historyIdx === 'number' ? historyIdx > 0 : window.history.length > 1) {
      void navigate(-1);
    } else {
      void navigate(backTo);
    }
  };

  useHeaderBackAction({
    label: backLabel,
    onClick: handleBack,
  });

  const publishedLabel = formatPublishedDate(publishedDate ?? null, publishedYear ?? null);
  const canPreviewCover = Boolean(coverUrl && !coverFailed);
  const primarySeriesSequence = series.find((s) => s.sequence)?.sequence ?? null;
  const audibleAsinUrl =
    asin && !asin.toLowerCase().startsWith('hc:') ? buildAudibleAsinUrl(asin, region) : null;
  const primaryLink = externalLinks[0] ?? null;
  const primaryLinkSiteKey: ExternalLinkSiteId | null = primaryLink
    ? (primaryLink.siteId ??
      (primaryLink.id in EXTERNAL_LINK_SITE_VISUALS
        ? (primaryLink.id as ExternalLinkSiteId)
        : 'custom'))
    : null;
  const PrimaryLinkIcon = primaryLinkSiteKey
    ? EXTERNAL_LINK_SITE_VISUALS[primaryLinkSiteKey].icon
    : null;
  const primaryLinkLabel =
    primaryLink?.siteId === 'audible' ? 'View on Audible' : (primaryLink?.label ?? '');

  const headerStatusBadgeClass =
    coverBadgeTone === 'muted'
      ? 'bg-stone-800 text-stone-300 ring-1 ring-stone-700'
      : coverBadgeTone === 'accent2'
        ? 'theme-accent-2-pill'
        : 'bg-amber-500/15 text-amber-300 ring-1 ring-amber-500/35';

  const coverBadgeClass =
    coverBadgeTone === 'muted'
      ? 'border-stone-600/60 text-stone-300'
      : coverBadgeTone === 'accent2'
        ? 'border-current/40 theme-accent-2-text'
        : 'border-amber-500/40 text-amber-300';

  return (
    <div className="space-y-6 pb-12">
      <PageHeader
        singleRow
        innerClassName="mx-auto max-w-6xl"
        left={
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
              <h1 className="line-clamp-2 text-base font-bold leading-snug text-stone-100 sm:text-lg lg:line-clamp-1">
                {title}
              </h1>
              <span
                className={`self-center rounded-md px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${headerStatusBadgeClass}`}
              >
                {coverBadgeLabel}
              </span>
              <span className="hidden self-center rounded-md bg-stone-800 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-stone-300 ring-1 ring-stone-700 sm:inline-block">
                Not in library
              </span>
            </div>
          </div>
        }
        controls={
          <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
            <ExternalLinksMenuInner
              links={externalLinks}
              ariaLabel={`External links for ${title}`}
              resetKey={descriptionResetKey}
              region={region}
              onRegionChange={onRegionChange}
              align="right"
              size="sm"
              iconOnlyOnMobile
              customSearchLinks={customSearchLinks}
            />
            {manageMenu}
          </div>
        }
      />

      <div className="mx-auto max-w-6xl space-y-6">
        {banner}

        {/* Hero Section + Metadata Grid (matches BookHeroSection + BookMetadataGrid) */}
        <div className="@container">
          <section className="grid grid-cols-1 gap-y-5 @[640px]:grid-cols-[auto_minmax(0,1fr)] @[640px]:grid-rows-[auto_1fr] @[640px]:gap-x-7 @[640px]:gap-y-0">
            {/* Square cover */}
            <div className="relative order-1 mx-auto mb-2 aspect-square w-56 shrink-0 overflow-hidden rounded-2xl bg-stone-900 theme-cover-shadow ring-1 ring-stone-700/60 @[420px]:w-64 @[640px]:order-none @[640px]:row-span-2 @[640px]:mx-0 @[640px]:mb-0 @[640px]:self-start">
              {canPreviewCover && coverUrl ? (
                <button
                  type="button"
                  onClick={() => setCoverLightboxOpen(true)}
                  aria-label={`View larger cover for ${title}`}
                  title="Click to view larger cover"
                  className="group/cover relative block h-full w-full cursor-zoom-in overflow-hidden rounded-2xl focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-amber-400"
                >
                  <img
                    src={coverUrl}
                    alt={title}
                    fetchPriority="high"
                    onError={() => setCoverFailed(true)}
                    className="h-full w-full object-cover transition-transform duration-200 group-hover/cover:scale-[1.03]"
                  />
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute left-3 top-3 flex h-8 w-8 items-center justify-center rounded-full bg-stone-950/75 text-stone-100 opacity-0 shadow-lg ring-1 ring-stone-700/60 backdrop-blur-sm transition-opacity duration-150 group-hover/cover:opacity-100 group-focus-visible/cover:opacity-100"
                  >
                    <Maximize2 className="h-4 w-4" />
                  </span>
                </button>
              ) : (
                <div className="flex h-full w-full flex-col items-center justify-center gap-2.5 border border-dashed border-stone-700/80 bg-stone-950/60 p-4 text-center text-stone-400 rounded-2xl">
                  {isUpcoming ? (
                    <CalendarClock className="h-11 w-11 theme-accent-2-text" aria-hidden="true" />
                  ) : (
                    <BookDashed className="h-11 w-11 text-amber-400/80" aria-hidden="true" />
                  )}
                  <span className="text-xs font-medium">{coverFallbackLabel}</span>
                </div>
              )}

              {!canPreviewCover && (
                <div
                  className={`pointer-events-none absolute left-3 top-3 rounded-full border bg-stone-950/85 px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide shadow ${coverBadgeClass}`}
                >
                  {coverBadgeLabel}
                </div>
              )}

              <SeriesSequenceBadge
                sequence={primarySeriesSequence}
                className="right-3 top-3 z-10 px-2.5 py-0.5 text-xs"
              />
            </div>

            {/* Primary Actions Row (matches BookHeroSection action pills) */}
            {(primaryLink || heroActions) && (
              <div className="order-2 min-w-0 space-y-3 @[640px]:order-none @[640px]:col-start-2 @[640px]:row-start-1">
                <div className="flex flex-wrap items-center gap-2">
                  {primaryLink && PrimaryLinkIcon && (
                    <a
                      href={primaryLink.href}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex h-11 items-center justify-center gap-2 whitespace-nowrap rounded-full bg-amber-500 px-5 text-sm font-semibold text-stone-950 transition hover:bg-amber-400 sm:h-12"
                    >
                      <PrimaryLinkIcon className="h-[18px] w-[18px] shrink-0" aria-hidden="true" />
                      <span>{primaryLinkLabel}</span>
                      <ExternalLink
                        className="h-3.5 w-3.5 shrink-0 opacity-80"
                        aria-hidden="true"
                      />
                    </a>
                  )}
                  {heroActions}
                </div>
              </div>
            )}

            {/* Metadata Properties Grid (matches BookMetadataGrid) */}
            <dl className="order-3 grid min-w-0 grid-cols-[8rem_1fr] items-baseline gap-x-4 gap-y-1.5 text-sm sm:grid-cols-[9rem_1fr] @[640px]:order-none @[640px]:col-start-2 @[640px]:row-start-2 @[640px]:mt-5 @[640px]:self-start">
              {title && (
                <>
                  <dt className="text-xs font-medium uppercase tracking-wider text-stone-400">
                    Title
                  </dt>
                  <dd className="min-w-0 text-stone-200">{title}</dd>
                </>
              )}

              {subtitle && (
                <>
                  <dt className="text-xs font-medium uppercase tracking-wider text-stone-400">
                    Subtitle
                  </dt>
                  <dd className="min-w-0 text-stone-200">{subtitle}</dd>
                </>
              )}

              {authors.length > 0 && (
                <>
                  <dt className="text-xs font-medium uppercase tracking-wider text-stone-400">
                    {authors.length > 1 ? 'Authors' : 'Author'}
                  </dt>
                  <dd className="min-w-0 text-stone-200">
                    {authors.map((author, idx) => (
                      <span key={`${author.id ?? author.name}-${idx}`}>
                        {idx > 0 && <span className="text-stone-500">, </span>}
                        {author.id ? (
                          <Link
                            to={libraryPaths(activeLibraryId).authorDetail(author.id)}
                            className="text-amber-300/90 transition hover:text-amber-200"
                          >
                            {author.name}
                          </Link>
                        ) : (
                          <span>{author.name}</span>
                        )}
                      </span>
                    ))}
                  </dd>
                </>
              )}

              {narrators.length > 0 && (
                <>
                  <dt className="text-xs font-medium uppercase tracking-wider text-stone-400">
                    {narrators.length > 1 ? 'Narrators' : 'Narrator'}
                  </dt>
                  <dd className="min-w-0 text-stone-200">{narrators.join(', ')}</dd>
                </>
              )}

              {series.length > 0 && (
                <>
                  <dt className="text-xs font-medium uppercase tracking-wider text-stone-400">
                    Series
                  </dt>
                  <dd className="min-w-0 text-stone-200">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      {series.map((s, idx) => {
                        const label = s.sequence ? `${s.name} #${s.sequence}` : s.name;
                        const targetPaths = libraryPaths(s.libraryId ?? activeLibraryId);
                        if (s.id) {
                          return (
                            <span key={`${s.id}-${idx}`}>
                              <Link
                                to={targetPaths.seriesDetail(s.id)}
                                className="text-amber-300/90 transition hover:text-amber-200"
                              >
                                {label}
                              </Link>
                              {idx < series.length - 1 && (
                                <span className="text-stone-500">, </span>
                              )}
                            </span>
                          );
                        }
                        const missingSeriesHref = targetPaths.missingSeriesDetail(s.name, {
                          author: authors[0]?.name,
                        });
                        return (
                          <span
                            key={`${s.name}-${idx}`}
                            className="inline-flex flex-wrap items-center gap-x-2 gap-y-0.5"
                          >
                            <Link
                              to={missingSeriesHref}
                              state={{
                                missingSeriesPreview: {
                                  name: s.name,
                                  primaryAuthor: authors[0]?.name ?? null,
                                  authors: authors.map((a) => a.name),
                                },
                              }}
                              className="text-amber-300/90 transition hover:text-amber-200"
                            >
                              {label}
                            </Link>
                            {isAdmin && (
                              <Link
                                to={`${targetPaths.addSeries}&q=${encodeURIComponent(s.name)}`}
                                className="inline-flex items-center gap-1 text-xs font-medium text-stone-400 transition hover:text-amber-300"
                              >
                                <span>Track full series</span>
                                <ArrowRight className="h-3 w-3" aria-hidden="true" />
                              </Link>
                            )}
                            {idx < series.length - 1 && <span className="text-stone-500">, </span>}
                          </span>
                        );
                      })}
                    </div>
                  </dd>
                </>
              )}

              {publishedLabel && (
                <>
                  <dt className="text-xs font-medium uppercase tracking-wider text-stone-400">
                    {isUpcoming ? 'Releases' : publishedDate ? 'Published' : 'Publish Year'}
                  </dt>
                  <dd className="min-w-0 text-stone-200">{publishedLabel}</dd>
                </>
              )}

              {publisher && (
                <>
                  <dt className="text-xs font-medium uppercase tracking-wider text-stone-400">
                    Publisher
                  </dt>
                  <dd className="min-w-0 text-stone-200">{publisher}</dd>
                </>
              )}

              {rating != null && rating > 0 && (
                <>
                  <dt className="text-xs font-medium uppercase tracking-wider text-stone-400">
                    Rating
                  </dt>
                  <dd className="min-w-0 text-stone-200">
                    <RatingBadge rating={rating} ratingCount={ratingCount} />
                  </dd>
                </>
              )}

              {genres.length > 0 && (
                <>
                  <dt className="text-xs font-medium uppercase tracking-wider text-stone-400">
                    Genres
                  </dt>
                  <dd className="min-w-0 text-stone-200">{genres.join(', ')}</dd>
                </>
              )}

              {language && (
                <>
                  <dt className="text-xs font-medium uppercase tracking-wider text-stone-400">
                    Language
                  </dt>
                  <dd className="min-w-0 text-stone-200">{language}</dd>
                </>
              )}

              {asin && (
                <>
                  <dt className="text-xs font-medium uppercase tracking-wider text-stone-400">
                    ASIN
                  </dt>
                  <dd className="min-w-0 text-stone-200">
                    {audibleAsinUrl ? (
                      <a
                        href={audibleAsinUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        title={`Open on audible.${AUDIBLE_REGION_TLD[region]} in a new tab`}
                        className="group/asin inline-flex items-center gap-1.5 text-amber-300/90 transition hover:text-amber-200"
                      >
                        <span>{asin}</span>
                        <ExternalLink
                          aria-hidden="true"
                          className="h-3 w-3 text-amber-400/70 transition group-hover/asin:text-amber-200"
                        />
                      </a>
                    ) : (
                      asin
                    )}
                  </dd>
                </>
              )}

              {isbn && (
                <>
                  <dt className="text-xs font-medium uppercase tracking-wider text-stone-400">
                    ISBN
                  </dt>
                  <dd className="min-w-0 text-stone-200">{isbn}</dd>
                </>
              )}

              {durationSec != null && durationSec > 0 && (
                <>
                  <dt className="text-xs font-medium uppercase tracking-wider text-stone-400">
                    Duration
                  </dt>
                  <dd className="min-w-0 text-stone-200">{formatDurationLong(durationSec)}</dd>
                </>
              )}

              {libraries.length > 0 && (
                <>
                  <dt className="text-xs font-medium uppercase tracking-wider text-stone-400">
                    {libraries.length > 1 ? 'Libraries' : 'Library'}
                  </dt>
                  <dd className="min-w-0 text-stone-200">
                    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                      {libraries.map((lib, idx) => (
                        <span key={`${lib.id ?? lib.name}-${idx}`}>
                          {lib.id ? (
                            <Link
                              to={libraryPaths(lib.id).books}
                              className="inline-flex items-center gap-1.5 text-amber-300/90 transition hover:text-amber-200"
                            >
                              {lib.icon && (
                                <LibraryIcon
                                  name={lib.icon}
                                  className="h-3.5 w-3.5 shrink-0 text-amber-400/80"
                                />
                              )}
                              <span>{lib.name}</span>
                            </Link>
                          ) : (
                            <span>{lib.name}</span>
                          )}
                          {idx < libraries.length - 1 && <span className="text-stone-500">, </span>}
                        </span>
                      ))}
                    </div>
                  </dd>
                </>
              )}

              <dt className="text-xs font-medium uppercase tracking-wider text-stone-400">
                Source
              </dt>
              <dd className="min-w-0 text-stone-200">{sourceLabel}</dd>
            </dl>
          </section>
        </div>

        {/* Collapsible Description Accordion (matches BookDetailPage) */}
        {!hideDescription && (
          <section className="space-y-3">
            <BookDescriptionAccordion
              key={descriptionResetKey}
              description={description}
              hasDescription={Boolean(description || descriptionLoading)}
              hasFullDetail={!descriptionLoading}
              defaultOpen
            />
          </section>
        )}

        {children}
      </div>

      {coverLightboxOpen && canPreviewCover && coverUrl && (
        <Suspense fallback={null}>
          <LazyCoverLightbox
            src={coverUrl}
            title={title}
            subtitle={authors.map((a) => a.name).join(', ') || null}
            onClose={() => setCoverLightboxOpen(false)}
          />
        </Suspense>
      )}
    </div>
  );
}
