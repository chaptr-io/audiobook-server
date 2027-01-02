import {
  ArrowRight,
  BookOpen,
  CalendarClock,
  Check,
  Clock,
  ExternalLink,
  Layers,
  Loader2,
  Mic,
  Plus,
  Sparkles,
  Trash2,
  UserRound,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { RatingBadge } from '../shared/RatingBadge';
import { LibrarySuggestionBadge } from '../ui/LibrarySuggestionBadge';
import { Select, type SelectOption } from '../ui/Select';
import { formatDuration, formatPublishedDate } from '../../lib/format';
import { libraryPaths } from '../../lib/library-routes';
import type { DiscoverBookCandidate } from '../../types/api';
import { DiscoveryProviderPill } from './CandidateSeriesCard';

interface CandidateBookCardProps {
  candidate: DiscoverBookCandidate;
  trackedId: string | null;
  trackedLibId: string | null;
  trackedLibName: string | null;
  fallbackLibraryId: string;
  seriesDetailHref: string | null;
  hasMultipleLibraries: boolean;
  perCardLibraryOptions: SelectOption<string>[];
  resolvedTarget: { libraryId: string; isAutoMatched: boolean; isOverridden: boolean };
  isTracking: boolean;
  anyTrackingInFlight: boolean;
  isRemoving: boolean;
  isOnline: boolean;
  rowError: string | undefined;
  onCardLibraryOverride: (cardKey: string, nextLibId: string) => void;
  onTrack: (candidate: DiscoverBookCandidate, targetLibraryId: string) => void;
  onRemove: (candidateKey: string, trackedId: string) => void;
  onSwitchToSeriesSearch: (seriesName: string) => void;
}

export function CandidateBookCard({
  candidate,
  trackedId,
  trackedLibId,
  trackedLibName,
  fallbackLibraryId,
  seriesDetailHref,
  hasMultipleLibraries,
  perCardLibraryOptions,
  resolvedTarget,
  isTracking,
  anyTrackingInFlight,
  isRemoving,
  isOnline,
  rowError,
  onCardLibraryOverride,
  onTrack,
  onRemove,
  onSwitchToSeriesSearch,
}: CandidateBookCardProps) {
  const cardKey = `book:${candidate.key}`;
  const isOwned = Boolean(candidate.alreadyOwnedBookId);
  const isTracked = Boolean(trackedId);
  const publishedLabel = formatPublishedDate(candidate.publishedDate, candidate.publishedYear);
  const seriesLabel = candidate.seriesName
    ? candidate.seriesSequence
      ? `${candidate.seriesName} #${candidate.seriesSequence}`
      : candidate.seriesName
    : null;

  const bookDetailHref =
    isOwned && candidate.alreadyOwnedBookId
      ? `/books/${candidate.alreadyOwnedBookId}`
      : isTracked && trackedId
        ? libraryPaths(trackedLibId || fallbackLibraryId).trackedBookDetail(trackedId)
        : null;

  return (
    <article className="theme-card-elevation relative overflow-hidden rounded-2xl border border-stone-800/90 bg-stone-900/75 transition hover:border-stone-700/90">
      <div className="flex flex-col gap-4 p-4 sm:flex-row sm:items-start">
        {/* Book cover */}
        <div className="theme-cover-shadow h-24 w-24 shrink-0 overflow-hidden rounded-xl border border-stone-800 bg-stone-950 sm:h-28 sm:w-28">
          {bookDetailHref ? (
            <Link to={bookDetailHref} className="block h-full w-full">
              {candidate.coverUrl ? (
                <img
                  src={candidate.coverUrl}
                  alt={`${candidate.title} cover`}
                  loading="lazy"
                  decoding="async"
                  className="h-full w-full object-cover"
                />
              ) : (
                <div className="flex h-full w-full items-center justify-center bg-stone-900 text-stone-500">
                  <BookOpen className="h-8 w-8" aria-hidden="true" />
                </div>
              )}
            </Link>
          ) : candidate.coverUrl ? (
            <img
              src={candidate.coverUrl}
              alt={`${candidate.title} cover`}
              loading="lazy"
              decoding="async"
              className="h-full w-full object-cover"
            />
          ) : (
            <div className="flex h-full w-full items-center justify-center bg-stone-900 text-stone-500">
              <BookOpen className="h-8 w-8" aria-hidden="true" />
            </div>
          )}
        </div>

        {/* Book metadata */}
        <div className="min-w-0 flex-1 space-y-2">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                {bookDetailHref ? (
                  <Link
                    to={bookDetailHref}
                    className="text-base font-semibold text-stone-100 transition hover:text-amber-300"
                  >
                    {candidate.title}
                  </Link>
                ) : (
                  <h2 className="text-base font-semibold text-stone-100">{candidate.title}</h2>
                )}
                {candidate.isUpcoming && (
                  <span className="theme-accent-2-pill inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide">
                    <CalendarClock className="h-3 w-3" aria-hidden="true" />
                    Upcoming
                  </span>
                )}
                {candidate.providers.map((provider) => (
                  <DiscoveryProviderPill
                    key={provider}
                    provider={provider}
                    href={provider === 'audible' ? candidate.audibleUrl : candidate.hardcoverUrl}
                    entryTitle={candidate.title}
                  />
                ))}
              </div>
              {candidate.subtitle && (
                <p className="line-clamp-1 text-xs text-stone-400">{candidate.subtitle}</p>
              )}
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
              {isOwned && candidate.alreadyOwnedBookId ? (
                <>
                  <span className="inline-flex items-center gap-1 rounded-xl border border-emerald-500/35 bg-emerald-500/15 px-2.5 py-1.5 text-xs font-medium text-emerald-300">
                    <Check className="h-3.5 w-3.5" aria-hidden="true" />
                    In Library
                  </span>
                  <Link
                    to={`/books/${candidate.alreadyOwnedBookId}`}
                    className="inline-flex items-center gap-1 rounded-xl border border-stone-700 bg-stone-800 px-3 py-1.5 text-xs font-semibold text-stone-100 transition hover:border-amber-500/50 hover:text-amber-300"
                  >
                    View Book
                    <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </Link>
                </>
              ) : isTracked && trackedId ? (
                <>
                  <span className="inline-flex items-center gap-1 rounded-xl border border-amber-500/35 bg-amber-500/15 px-2.5 py-1.5 text-xs font-medium text-amber-300">
                    <Check className="h-3.5 w-3.5" aria-hidden="true" />
                    {hasMultipleLibraries && trackedLibName
                      ? `Tracked · ${trackedLibName}`
                      : 'Tracked'}
                  </span>
                  <Link
                    to={libraryPaths(trackedLibId || fallbackLibraryId).trackedBookDetail(
                      trackedId
                    )}
                    className="inline-flex items-center gap-1 rounded-xl border border-stone-700 bg-stone-800 px-3 py-1.5 text-xs font-semibold text-stone-100 transition hover:border-amber-500/50 hover:text-amber-300"
                  >
                    View Book
                    <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </Link>
                  <button
                    type="button"
                    disabled={!isOnline || isRemoving}
                    onClick={() => onRemove(candidate.key, trackedId)}
                    title="Remove from tracked books"
                    aria-label={`Remove tracked book ${candidate.title}`}
                    className="inline-flex items-center justify-center rounded-xl border border-stone-700 bg-stone-800 p-1.5 text-stone-300 transition hover:border-red-500/50 hover:text-red-300 disabled:opacity-50"
                  >
                    {isRemoving ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                    ) : (
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                  </button>
                </>
              ) : (
                <>
                  {hasMultipleLibraries && (
                    <Select
                      size="xs"
                      variant="surface"
                      ariaLabel={`Target library for ${candidate.title}`}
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
                    <span>{isTracking ? 'Tracking…' : 'Track Book'}</span>
                  </button>
                </>
              )}
            </div>
          </div>

          {/* Metadata pills */}
          <div className="flex flex-wrap items-center gap-2 pt-0.5 text-xs">
            {seriesLabel && (
              <span className="inline-flex items-center gap-1 rounded-full border border-amber-500/30 bg-amber-500/10 px-2.5 py-0.5 text-amber-300">
                <Layers className="h-3 w-3" aria-hidden="true" />
                {seriesLabel}
              </span>
            )}
            {candidate.genres.slice(0, 2).map((genre) => (
              <span
                key={genre}
                className="rounded-full border border-stone-800 bg-stone-950/60 px-2.5 py-0.5 text-stone-400"
              >
                {genre}
              </span>
            ))}
            {publishedLabel && (
              <span className="rounded-full border border-stone-800 bg-stone-950/60 px-2.5 py-0.5 text-stone-300">
                {publishedLabel}
              </span>
            )}
            {candidate.durationSec && candidate.durationSec > 0 && (
              <span className="inline-flex items-center gap-1 rounded-full border border-stone-800 bg-stone-950/60 px-2.5 py-0.5 text-stone-400">
                <Clock className="h-3 w-3" aria-hidden="true" />
                {formatDuration(candidate.durationSec)}
              </span>
            )}
            {candidate.rating != null && candidate.rating > 0 && (
              <RatingBadge rating={candidate.rating} ratingCount={candidate.ratingCount} compact />
            )}
            {candidate.audibleUrl && !candidate.providers.includes('audible') && (
              <a
                href={candidate.audibleUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-xs font-medium text-stone-400 transition hover:text-amber-300"
              >
                Audible
                <ExternalLink className="h-3 w-3" aria-hidden="true" />
              </a>
            )}
            {candidate.seriesName &&
              (seriesDetailHref ? (
                <Link
                  to={seriesDetailHref}
                  className="inline-flex items-center gap-1 text-xs font-medium text-amber-400/90 transition hover:text-amber-300"
                >
                  View series
                  <ArrowRight className="h-3 w-3" aria-hidden="true" />
                </Link>
              ) : (
                <button
                  type="button"
                  onClick={() => onSwitchToSeriesSearch(candidate.seriesName!)}
                  className="inline-flex items-center gap-1 text-xs font-medium text-stone-400 transition hover:text-amber-300"
                >
                  Track full series
                  <ArrowRight className="h-3 w-3" aria-hidden="true" />
                </button>
              ))}
          </div>

          {rowError && <p className="text-xs text-red-400">{rowError}</p>}
        </div>
      </div>
    </article>
  );
}
