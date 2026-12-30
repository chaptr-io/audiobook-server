import {
  ArrowLeft,
  ArrowRight,
  BookDashed,
  CalendarClock,
  Clock,
  ExternalLink,
  Layers,
  Mic,
  SlidersHorizontal,
  UserRound,
} from 'lucide-react';
import { type ReactNode, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useHeaderBackAction } from '../../context/HeaderBackContext';
import { usePageAmbientCover } from '../../context/PageAmbientContext';
import type { buildMissingBookExternalLinks, ExternalLinkSiteId } from '../../lib/external-links';
import { formatDuration, formatPublishedDate } from '../../lib/format';
import { libraryPaths } from '../../lib/library-routes';
import { EXTERNAL_LINK_SITE_VISUALS } from '../library/external-link-visuals';
import { RatingBadge } from '../shared/RatingBadge';
import { PageHeader } from '../ui/PageHeader';
import { ExpandableRichText } from '../ui/RichText';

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

export interface MissingBookDetailShellProps {
  backTo: string;
  backLabel: string;
  topActions?: ReactNode;
  banner?: ReactNode;
  title: string;
  subtitle?: string | null;
  coverUrl?: string | null;
  coverBadgeLabel: string;
  coverBadgeTone?: 'amber' | 'accent2' | 'muted';
  coverFallbackLabel: string;
  isUpcoming?: boolean;
  sourceLabel: string;
  libraryLabels?: string[];
  authors: MissingBookDetailShellAuthor[];
  narrators: string[];
  series: MissingBookDetailShellSeries[];
  publishedDate?: string | null;
  publishedYear?: number | null;
  durationSec?: number | null;
  rating?: number | null;
  ratingCount?: number | null;
  asin?: string | null;
  isbn?: string | null;
  externalLinks: ReturnType<typeof buildMissingBookExternalLinks>;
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
  topActions,
  banner,
  title,
  subtitle,
  coverUrl,
  coverBadgeLabel,
  coverBadgeTone = 'amber',
  coverFallbackLabel,
  isUpcoming = false,
  sourceLabel,
  libraryLabels = [],
  authors,
  narrators,
  series,
  publishedDate,
  publishedYear,
  durationSec,
  rating,
  ratingCount,
  asin,
  isbn,
  externalLinks,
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

  useEffect(() => {
    setCoverFailed(false);
  }, [coverUrl]);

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
  const badgeClass =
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
          <button
            type="button"
            onClick={handleBack}
            className="inline-flex min-w-0 items-center gap-1.5 text-sm text-stone-400 transition hover:text-amber-300"
          >
            <ArrowLeft className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span className="truncate">{backLabel}</span>
          </button>
        }
        controls={
          topActions ? (
            <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">{topActions}</div>
          ) : undefined
        }
      />

      <div className="mx-auto max-w-6xl space-y-6">
        {banner}

        {/* Hero card */}
        <div className="theme-card-elevation relative rounded-3xl border border-dashed border-stone-800/90 bg-stone-900/65 p-5 sm:p-7">
          <div className="flex flex-col gap-6 sm:flex-row sm:items-start">
            {/* Square cover */}
            <div className="relative mx-auto aspect-square w-48 shrink-0 overflow-hidden rounded-2xl border border-dashed border-amber-500/40 bg-stone-950/80 theme-cover-shadow sm:mx-0 sm:w-56">
              {coverUrl && !coverFailed ? (
                <img
                  src={coverUrl}
                  alt={title}
                  fetchPriority="high"
                  onError={() => setCoverFailed(true)}
                  className="h-full w-full object-cover opacity-90"
                />
              ) : (
                <div className="flex h-full w-full flex-col items-center justify-center gap-2 p-4 text-center text-stone-400">
                  {isUpcoming ? (
                    <CalendarClock className="h-10 w-10 theme-accent-2-text" aria-hidden="true" />
                  ) : (
                    <BookDashed className="h-10 w-10 text-amber-400/80" aria-hidden="true" />
                  )}
                  <span className="text-xs">{coverFallbackLabel}</span>
                </div>
              )}
              <div
                className={`pointer-events-none absolute left-2.5 top-2.5 rounded-full border bg-stone-950/85 px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide shadow ${badgeClass}`}
              >
                {coverBadgeLabel}
              </div>
            </div>

            {/* Metadata column */}
            <div className="min-w-0 flex-1 space-y-4">
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded-full border border-stone-700/80 bg-stone-800/80 px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-stone-300">
                    Not in library
                  </span>
                  <span className="rounded-full border border-stone-800 bg-stone-950/60 px-2.5 py-0.5 text-[10px] font-medium uppercase tracking-wide text-stone-400">
                    {sourceLabel}
                  </span>
                  {libraryLabels.map((libName) => (
                    <span
                      key={libName}
                      className="rounded-full border border-stone-800 bg-stone-950/60 px-2.5 py-0.5 text-[10px] font-medium text-stone-300"
                    >
                      {libName}
                    </span>
                  ))}
                </div>

                <h1 className="text-2xl font-bold tracking-tight text-stone-100 sm:text-3xl">
                  {title}
                </h1>
                {subtitle && <p className="text-sm text-stone-400">{subtitle}</p>}
              </div>

              {/* Authors, Narrators & Series */}
              <div className="space-y-1.5 text-sm text-stone-300">
                {authors.length > 0 && (
                  <div className="flex items-center gap-2">
                    <UserRound className="h-4 w-4 shrink-0 text-stone-500" aria-hidden="true" />
                    <span className="flex flex-wrap items-center gap-x-1">
                      {authors.map((author, idx) => (
                        <span key={`${author.id ?? author.name}-${idx}`}>
                          {idx > 0 && <span className="text-stone-500">, </span>}
                          {author.id ? (
                            <Link
                              to={libraryPaths(activeLibraryId).authorDetail(author.id)}
                              className="transition hover:text-amber-300"
                            >
                              {author.name}
                            </Link>
                          ) : (
                            <span>{author.name}</span>
                          )}
                        </span>
                      ))}
                    </span>
                  </div>
                )}
                {narrators.length > 0 && (
                  <div className="flex items-center gap-2 text-stone-400">
                    <Mic className="h-4 w-4 shrink-0 text-stone-500" aria-hidden="true" />
                    <span>Narrated by {narrators.join(', ')}</span>
                  </div>
                )}
                {series.length > 0 && (
                  <div className="flex flex-wrap items-center gap-2 pt-0.5">
                    {series.map((s, idx) => {
                      const label = s.sequence ? `${s.name} #${s.sequence}` : s.name;
                      const targetPaths = libraryPaths(s.libraryId ?? activeLibraryId);
                      if (s.id) {
                        return (
                          <Link
                            key={`${s.id}-${idx}`}
                            to={targetPaths.seriesDetail(s.id)}
                            className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/35 bg-amber-500/10 px-3 py-1 text-xs font-semibold text-amber-300 transition hover:bg-amber-500/20"
                          >
                            <Layers className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>{label}</span>
                            <ArrowRight className="h-3 w-3" aria-hidden="true" />
                          </Link>
                        );
                      }
                      const missingSeriesHref = targetPaths.missingSeriesDetail(s.name, {
                        author: authors[0]?.name,
                      });
                      return (
                        <span
                          key={`${s.name}-${idx}`}
                          className="inline-flex flex-wrap items-center gap-2"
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
                            className="inline-flex items-center gap-1.5 rounded-full border border-dashed border-amber-500/40 bg-amber-500/10 px-3 py-1 text-xs font-medium text-amber-300 transition hover:bg-amber-500/20"
                          >
                            <Layers className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>{label}</span>
                            <ArrowRight className="h-3 w-3" aria-hidden="true" />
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
                        </span>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Key stats pills */}
              <div className="flex flex-wrap items-center gap-2 text-xs text-stone-300">
                {publishedLabel && (
                  <span className="inline-flex items-center gap-1.5 rounded-xl border border-stone-800 bg-stone-950/60 px-3 py-1.5">
                    <CalendarClock className="h-3.5 w-3.5 text-amber-400" aria-hidden="true" />
                    <span>{isUpcoming ? `Releases ${publishedLabel}` : publishedLabel}</span>
                  </span>
                )}
                {durationSec != null && durationSec > 0 && (
                  <span className="inline-flex items-center gap-1.5 rounded-xl border border-stone-800 bg-stone-950/60 px-3 py-1.5">
                    <Clock className="h-3.5 w-3.5 text-stone-400" aria-hidden="true" />
                    <span>{formatDuration(durationSec)}</span>
                  </span>
                )}
                {rating != null && rating > 0 && (
                  <div className="rounded-xl border border-stone-800 bg-stone-950/60 px-3 py-1.5">
                    <RatingBadge rating={rating} ratingCount={ratingCount} compact />
                  </div>
                )}
                {asin && (
                  <span className="rounded-xl border border-stone-800 bg-stone-950/60 px-3 py-1.5 font-mono text-[11px] text-stone-400">
                    ASIN: {asin}
                  </span>
                )}
                {isbn && (
                  <span className="rounded-xl border border-stone-800 bg-stone-950/60 px-3 py-1.5 font-mono text-[11px] text-stone-400">
                    ISBN: {isbn}
                  </span>
                )}
              </div>

              {/* External Search Links */}
              <div className="flex flex-wrap items-center gap-2 pt-1">
                {externalLinks.map((link, idx) => {
                  const siteKey: ExternalLinkSiteId =
                    link.siteId ??
                    (link.id in EXTERNAL_LINK_SITE_VISUALS
                      ? (link.id as ExternalLinkSiteId)
                      : 'custom');
                  const Icon = EXTERNAL_LINK_SITE_VISUALS[siteKey].icon;
                  const label =
                    link.siteId === 'audible' && idx === 0 ? 'View on Audible' : link.label;
                  return (
                    <a
                      key={link.id}
                      href={link.href}
                      target="_blank"
                      rel="noopener noreferrer"
                      className={
                        idx === 0
                          ? 'inline-flex items-center gap-1.5 rounded-xl bg-amber-500 px-3.5 py-2 text-xs font-semibold text-stone-950 transition hover:bg-amber-400'
                          : 'inline-flex items-center gap-1.5 rounded-xl border border-stone-700/80 bg-stone-900/90 px-3 py-2 text-xs font-medium text-stone-200 transition hover:border-amber-500/50 hover:text-amber-200'
                      }
                    >
                      <Icon
                        className={`h-3.5 w-3.5 ${idx === 0 ? '' : 'text-stone-400'}`}
                        aria-hidden="true"
                      />
                      <span>{label}</span>
                      <ExternalLink
                        className={`h-3.5 w-3.5 ${idx === 0 ? '' : 'text-stone-500'}`}
                        aria-hidden="true"
                      />
                    </a>
                  );
                })}
                <Link
                  to="/settings?tab=search-links"
                  className="inline-flex items-center gap-1.5 rounded-xl border border-stone-800 bg-stone-950/60 px-3 py-2 text-xs font-medium text-stone-400 transition hover:border-stone-700 hover:bg-stone-900 hover:text-amber-200"
                >
                  <SlidersHorizontal className="h-3.5 w-3.5 text-amber-400" aria-hidden="true" />
                  <span>Customize</span>
                </Link>
              </div>
            </div>
          </div>

          {/* Description */}
          {!hideDescription && (description || descriptionLoading) && (
            <div className="mt-6 border-t border-stone-800/80 pt-5">
              <h2 className="mb-2 text-xs font-semibold uppercase tracking-wider text-stone-400">
                Description
              </h2>
              {description ? (
                <ExpandableRichText
                  content={description}
                  resetKey={descriptionResetKey}
                  className="text-sm leading-relaxed text-stone-300"
                />
              ) : (
                <div className="space-y-2 py-1" aria-busy="true" aria-label="Loading description">
                  <div className="h-3.5 w-full animate-pulse rounded bg-stone-800/80" />
                  <div className="h-3.5 w-11/12 animate-pulse rounded bg-stone-800/80" />
                  <div className="h-3.5 w-3/4 animate-pulse rounded bg-stone-800/80" />
                </div>
              )}
            </div>
          )}
        </div>

        {children}
      </div>
    </div>
  );
}
