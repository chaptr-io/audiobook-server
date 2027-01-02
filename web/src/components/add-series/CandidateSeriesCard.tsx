import {
  ArrowRight,
  BookOpen,
  CalendarClock,
  Check,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Layers,
  Loader2,
  Mic,
  Plus,
  Sparkles,
  UserRound,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { LibrarySuggestionBadge } from '../ui/LibrarySuggestionBadge';
import { Select, type SelectOption } from '../ui/Select';
import { formatPublishedDate } from '../../lib/format';
import { libraryPaths } from '../../lib/library-routes';
import type { DiscoverSeriesCandidate, SeriesDiscoveryProvider } from '../../types/api';

export interface TrackedSeriesOverride {
  seriesId: string;
  libraryId: string | null;
  bookCount: number;
  missingCount: number | null;
  warning: string | null;
}

export function DiscoveryProviderPill({
  provider,
  href,
  entryTitle,
}: {
  provider: SeriesDiscoveryProvider;
  href: string | null | undefined;
  entryTitle: string;
}) {
  const label = provider === 'audible' ? 'Audible' : 'Hardcover';
  if (href) {
    return (
      <a
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        title={`Open on ${label}`}
        aria-label={`Open ${entryTitle} on ${label}`}
        className="inline-flex items-center gap-1 rounded-full border border-stone-700/80 bg-stone-800/80 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-stone-300 transition hover:border-amber-500/50 hover:bg-stone-800 hover:text-amber-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/60"
      >
        <span>{label}</span>
        <ExternalLink className="h-2.5 w-2.5 opacity-75" aria-hidden="true" />
      </a>
    );
  }
  return (
    <span className="rounded-full border border-stone-700/80 bg-stone-800/80 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-stone-300">
      {label}
    </span>
  );
}

function CandidateCoverCollage({ coverUrls, name }: { coverUrls: string[]; name: string }) {
  const shown = coverUrls.slice(0, 4);
  if (shown.length === 0) {
    return (
      <div className="flex h-full w-full items-center justify-center bg-stone-900 text-stone-500">
        <Layers className="h-8 w-8" aria-hidden="true" />
      </div>
    );
  }
  if (shown.length === 1) {
    return (
      <img
        src={shown[0]}
        alt={`${name} cover`}
        loading="lazy"
        decoding="async"
        className="h-full w-full object-cover"
      />
    );
  }
  return (
    <div className="grid h-full w-full grid-cols-2 grid-rows-2 gap-0.5 bg-stone-950">
      {shown.map((url, idx) => (
        <img
          key={`${url}-${idx}`}
          src={url}
          alt=""
          loading="lazy"
          decoding="async"
          className="h-full w-full object-cover"
        />
      ))}
    </div>
  );
}

interface CandidateSeriesCardProps {
  candidate: DiscoverSeriesCandidate;
  override: TrackedSeriesOverride | undefined;
  trackedLibName: string | null;
  fallbackLibraryId: string;
  hasMultipleLibraries: boolean;
  perCardLibraryOptions: SelectOption<string>[];
  resolvedTarget: { libraryId: string; isAutoMatched: boolean; isOverridden: boolean };
  isExpanded: boolean;
  isTracking: boolean;
  anyTrackingInFlight: boolean;
  isOnline: boolean;
  rowError: string | undefined;
  onCardLibraryOverride: (cardKey: string, nextLibId: string) => void;
  onToggleExpanded: (candidateKey: string) => void;
  onTrack: (candidate: DiscoverSeriesCandidate, targetLibraryId: string) => void;
}

export function CandidateSeriesCard({
  candidate,
  override,
  trackedLibName,
  fallbackLibraryId,
  hasMultipleLibraries,
  perCardLibraryOptions,
  resolvedTarget,
  isExpanded,
  isTracking,
  anyTrackingInFlight,
  isOnline,
  rowError,
  onCardLibraryOverride,
  onToggleExpanded,
  onTrack,
}: CandidateSeriesCardProps) {
  const existingId = override?.seriesId ?? candidate.existingSeriesId;
  const existingCount = override?.bookCount ?? candidate.existingBookCount;
  const isAlreadyTracked = Boolean(override) || candidate.existingTracked;
  const isInLibrary = existingCount > 0;
  const trackedLibId = override?.libraryId ?? candidate.existingTrackedLibraryId;
  const cardKey = `series:${candidate.key}`;
  const targetLibForLink = trackedLibId || fallbackLibraryId;
  const isExistingSeriesLink = Boolean(existingId && (isInLibrary || isAlreadyTracked));
  const seriesDetailHref =
    isExistingSeriesLink && existingId
      ? libraryPaths(targetLibForLink).seriesDetail(existingId)
      : libraryPaths(targetLibForLink).missingSeriesDetail(candidate.name, {
          author: candidate.primaryAuthor,
        });
  const seriesDetailState = isExistingSeriesLink
    ? undefined
    : {
        missingSeriesPreview: {
          name: candidate.name,
          primaryAuthor: candidate.primaryAuthor,
          authors: candidate.authors,
          narrators: candidate.narrators,
          description: candidate.description,
          genres: candidate.genres,
          tags: candidate.tags,
          coverUrls: candidate.coverUrls,
          bookCount: candidate.bookCount,
          releasedCount: candidate.releasedCount,
          upcomingCount: candidate.upcomingCount,
        },
      };

  return (
    <article className="theme-card-elevation relative overflow-hidden rounded-2xl border border-stone-800/90 bg-stone-900/75 transition hover:border-stone-700/90">
      <div className="flex flex-col gap-4 p-4 sm:flex-row sm:items-start">
        {/* Cover collage */}
        <div className="theme-cover-shadow h-24 w-24 shrink-0 overflow-hidden rounded-xl border border-stone-800 bg-stone-950 sm:h-28 sm:w-28">
          <Link to={seriesDetailHref} state={seriesDetailState} className="block h-full w-full">
            <CandidateCoverCollage coverUrls={candidate.coverUrls} name={candidate.name} />
          </Link>
        </div>

        {/* Series metadata */}
        <div className="min-w-0 flex-1 space-y-2">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <Link
                  to={seriesDetailHref}
                  state={seriesDetailState}
                  className="text-base font-semibold text-stone-100 transition hover:text-amber-300"
                >
                  {candidate.name}
                </Link>
                {candidate.providers.map((provider) => (
                  <DiscoveryProviderPill
                    key={provider}
                    provider={provider}
                    href={provider === 'audible' ? candidate.audibleUrl : candidate.hardcoverUrl}
                    entryTitle={candidate.name}
                  />
                ))}
              </div>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-stone-400">
                {candidate.authors.length > 0 && (
                  <span className="inline-flex items-center gap-1">
                    <UserRound className="h-3.5 w-3.5 text-stone-500" aria-hidden="true" />
                    <span className="truncate">{candidate.authors.join(', ')}</span>
                  </span>
                )}
                {candidate.narrators.length > 0 && (
                  <span className="inline-flex items-center gap-1">
                    <Mic className="h-3.5 w-3.5 text-stone-500" aria-hidden="true" />
                    <span className="truncate">
                      {candidate.narrators.slice(0, 3).join(', ')}
                      {candidate.narrators.length > 3 ? ` +${candidate.narrators.length - 3}` : ''}
                    </span>
                  </span>
                )}
              </div>
            </div>

            {/* Action CTA */}
            <div className="flex shrink-0 flex-wrap items-center gap-2">
              {existingId && (isInLibrary || isAlreadyTracked) ? (
                <>
                  <span
                    className={`inline-flex items-center gap-1 rounded-xl border px-2.5 py-1.5 text-xs font-medium ${
                      isInLibrary
                        ? 'border-emerald-500/35 bg-emerald-500/15 text-emerald-300'
                        : 'border-amber-500/35 bg-amber-500/15 text-amber-300'
                    }`}
                  >
                    <Check className="h-3.5 w-3.5" aria-hidden="true" />
                    {isInLibrary
                      ? `In Library (${existingCount})`
                      : hasMultipleLibraries && trackedLibName
                        ? `Tracked · ${trackedLibName}`
                        : 'Tracked'}
                  </span>
                  <Link
                    to={libraryPaths(targetLibForLink).seriesDetail(existingId)}
                    className="inline-flex items-center gap-1 rounded-xl border border-stone-700 bg-stone-800 px-3 py-1.5 text-xs font-semibold text-stone-100 transition hover:border-amber-500/50 hover:text-amber-300"
                  >
                    View Series
                    <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </Link>
                </>
              ) : (
                <>
                  {hasMultipleLibraries && (
                    <Select
                      size="xs"
                      variant="surface"
                      ariaLabel={`Target library for ${candidate.name}`}
                      options={perCardLibraryOptions}
                      value={resolvedTarget.libraryId}
                      onChange={(nextLibId) => onCardLibraryOverride(cardKey, nextLibId)}
                      triggerClassName="max-w-[10rem] py-1.5 font-medium"
                      menuHeader={
                        resolvedTarget.isAutoMatched &&
                        candidate.suggestionReason &&
                        candidate.suggestionMatchType ? (
                          <LibrarySuggestionBadge
                            matchType={candidate.suggestionMatchType}
                            reason={candidate.suggestionReason}
                            icon={<Sparkles className="h-3 w-3 shrink-0" aria-hidden="true" />}
                          />
                        ) : undefined
                      }
                    />
                  )}
                  <button
                    type="button"
                    disabled={!isOnline || isTracking || anyTrackingInFlight}
                    onClick={() => onTrack(candidate, resolvedTarget.libraryId)}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 px-3.5 py-2 text-xs font-semibold text-stone-950 transition hover:bg-amber-400 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {isTracking ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                    ) : (
                      <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                    <span>{isTracking ? 'Tracking…' : 'Track Series'}</span>
                  </button>
                </>
              )}
            </div>
          </div>

          {/* Book counts & preview toggle */}
          <div className="flex flex-wrap items-center gap-2 pt-0.5 text-xs">
            <span className="inline-flex items-center gap-1 rounded-full border border-stone-800 bg-stone-950/60 px-2.5 py-0.5 text-stone-300">
              <BookOpen className="h-3 w-3 text-amber-400" aria-hidden="true" />
              {candidate.bookCount} {candidate.bookCount === 1 ? 'book found' : 'books found'}
            </span>
            {candidate.genres.slice(0, 2).map((genre) => (
              <span
                key={genre}
                className="rounded-full border border-stone-800 bg-stone-950/60 px-2.5 py-0.5 text-stone-400"
              >
                {genre}
              </span>
            ))}
            {candidate.releasedCount > 0 && (
              <span className="rounded-full border border-stone-800 bg-stone-950/60 px-2.5 py-0.5 text-stone-400">
                {candidate.releasedCount} released
              </span>
            )}
            {candidate.upcomingCount > 0 && (
              <span className="theme-accent-2-pill inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-medium">
                <CalendarClock className="h-3 w-3" aria-hidden="true" />
                {candidate.upcomingCount} upcoming
              </span>
            )}
            {candidate.books.length > 0 && (
              <button
                type="button"
                onClick={() => onToggleExpanded(candidate.key)}
                className="inline-flex items-center gap-1 text-xs font-medium text-amber-400 transition hover:text-amber-300"
              >
                {isExpanded ? (
                  <>
                    Hide books
                    <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
                  </>
                ) : (
                  <>
                    Show books
                    <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                  </>
                )}
              </button>
            )}
          </div>

          {override?.warning && <p className="text-xs text-amber-300">{override.warning}</p>}
          {rowError && <p className="text-xs text-red-400">{rowError}</p>}
        </div>
      </div>

      {/* Expandable book preview list */}
      {isExpanded && candidate.books.length > 0 && (
        <div className="border-t border-stone-800/80 bg-stone-950/45 px-4 py-3">
          <ul className="divide-y divide-stone-800/60">
            {candidate.books.map((book, idx) => (
              <li
                key={`${book.asin ?? book.title}-${idx}`}
                className="flex items-center justify-between gap-3 py-1.5 text-xs"
              >
                <div className="flex min-w-0 items-center gap-2">
                  {book.sequence && (
                    <span className="w-9 shrink-0 font-mono text-[11px] font-semibold text-amber-400">
                      #{book.sequence}
                    </span>
                  )}
                  <span className="min-w-0 truncate text-stone-200">{book.title}</span>
                  {book.isUpcoming && (
                    <span className="theme-accent-2-pill shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide">
                      Upcoming
                    </span>
                  )}
                </div>
                <div className="flex shrink-0 items-center gap-2 text-[11px] text-stone-400">
                  {book.publishedDate && (
                    <span>{formatPublishedDate(book.publishedDate, null)}</span>
                  )}
                  {(() => {
                    const bookExternalUrl = book.audibleUrl ?? book.hardcoverUrl ?? null;
                    if (!bookExternalUrl) return null;
                    const providerLabel = book.audibleUrl ? 'Audible' : 'Hardcover';
                    return (
                      <a
                        href={bookExternalUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-stone-400 transition hover:text-amber-300"
                        title={`Open on ${providerLabel}`}
                        aria-label={`Open ${book.title} on ${providerLabel}`}
                      >
                        <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                      </a>
                    );
                  })()}
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}
    </article>
  );
}
