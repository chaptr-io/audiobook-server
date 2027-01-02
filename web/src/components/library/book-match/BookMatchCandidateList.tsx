import { AlertCircle, Info, Loader2 } from 'lucide-react';
import { buildRemoteCoverThumbUrl } from '../../../lib/cover-url';
import { formatDurationLong, formatPublishedDate } from '../../../lib/format';
import {
  formatSeriesList,
  getMatchCandidateKey,
  getMatchConfidenceBadgeClass,
} from '../../../lib/match-field-diff';
import { formatMatchSourceLabel } from '../../../lib/match-sources';
import type {
  AudibleBookMatch,
  AudibleMatchConfidence,
  AudibleRegion,
  AudibleSearchInfo,
  QuickMatchProvider,
} from '../../../types/api';
import { MatchSourceBadge } from '../../shared/MatchSourceBadge';
import { ProviderSearchRequestsPanel } from '../../shared/ProviderSearchRequestsPanel';
import { RatingBadge } from '../../shared/RatingBadge';
import { RichText } from '../../ui/RichText';

export interface ScoredBookMatch {
  match: AudibleBookMatch;
  confidence: AudibleMatchConfidence;
}

export interface BookMatchCandidateListProps {
  bookId: string;
  provider: QuickMatchProvider;
  providerLabel: string;
  region: AudibleRegion;
  searchAsin: string;
  searchAuthor: string;
  searchTitle: string;
  searching: boolean;
  hasSearched: boolean;
  searchError: string | null;
  searchInfo: AudibleSearchInfo | null;
  lastSearchMode: 'auto' | 'manual';
  scoredResults: ScoredBookMatch[];
  onSelectCandidate: (match: AudibleBookMatch) => void;
  onClearAsinAndSearch: () => void;
  onRetryWithoutAuthor: () => void;
  onRunSmartMatch: () => void;
}

export function BookMatchCandidateList({
  bookId,
  provider,
  providerLabel,
  region,
  searchAsin,
  searchAuthor,
  searchTitle,
  searching,
  hasSearched,
  searchError,
  searchInfo,
  lastSearchMode,
  scoredResults,
  onSelectCandidate,
  onClearAsinAndSearch,
  onRetryWithoutAuthor,
  onRunSmartMatch,
}: BookMatchCandidateListProps) {
  return (
    <>
      {searchError && (
        <div className="flex items-center gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2.5 text-xs text-rose-300">
          <AlertCircle className="h-4 w-4 shrink-0" />
          {searchError}
        </div>
      )}

      {!searching && searchInfo?.note && scoredResults.length > 0 && (
        <div className="flex items-center gap-2 rounded-lg border border-amber-500/25 bg-amber-500/[0.07] px-3 py-2 text-[11px] text-amber-200/90">
          <Info className="h-3.5 w-3.5 shrink-0 text-amber-400" aria-hidden="true" />
          <span>{searchInfo.note}</span>
        </div>
      )}

      {!searching && hasSearched && (
        <ProviderSearchRequestsPanel key={bookId} requests={searchInfo?.requests} />
      )}

      {searching ? (
        <div
          key="searching"
          className="flex items-center justify-center gap-2 py-8 text-xs text-stone-400"
        >
          <Loader2 className="h-4 w-4 animate-spin text-amber-400" />
          Searching {providerLabel}...
        </div>
      ) : hasSearched && scoredResults.length === 0 ? (
        <div
          key="empty"
          className="space-y-3 rounded-xl border border-stone-800 bg-stone-950/60 px-4 py-6 text-center text-xs text-stone-400"
        >
          <p>
            No matches found on {providerLabel}
            {provider === 'audible' || provider === 'itunes' ? ` (${region.toUpperCase()})` : ''}.
            Try simplifying the title, clearing the author, or entering{' '}
            {provider === 'audible' ? 'the Audible ASIN' : 'an ISBN'} directly.
          </p>
          <div className="flex flex-wrap items-center justify-center gap-2">
            {searchAsin.trim() && (
              <button
                type="button"
                onClick={onClearAsinAndSearch}
                className="rounded-lg border border-stone-700 bg-stone-900 px-2.5 py-1.5 text-[11px] font-medium text-stone-200 transition hover:border-amber-500/50 hover:text-amber-200"
              >
                Clear ASIN &amp; search title
              </button>
            )}
            {searchAuthor.trim() && searchTitle.trim() && (
              <button
                type="button"
                onClick={onRetryWithoutAuthor}
                className="rounded-lg border border-stone-700 bg-stone-900 px-2.5 py-1.5 text-[11px] font-medium text-stone-200 transition hover:border-amber-500/50 hover:text-amber-200"
              >
                Retry without author
              </button>
            )}
            {lastSearchMode === 'manual' && (
              <button
                type="button"
                onClick={onRunSmartMatch}
                className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-2.5 py-1.5 text-[11px] font-medium text-amber-200 transition hover:bg-amber-500/20"
              >
                Run Smart Match
              </button>
            )}
          </div>
        </div>
      ) : (
        <div key="results" className="space-y-2">
          {scoredResults.map(({ match, confidence }, idx) => {
            const seriesText = formatSeriesList(match.seriesList);
            const pubYearText = match.publishedYear
              ? String(match.publishedYear)
              : formatPublishedDate(match.publishedDate, match.publishedYear);
            const confidenceBadgeClass = getMatchConfidenceBadgeClass(confidence.score);
            const sourceLabel = formatMatchSourceLabel(
              match.source === 'audnexus' ? 'audible' : match.source
            );

            return (
              <div
                key={getMatchCandidateKey(match, idx)}
                role="button"
                tabIndex={0}
                onClick={() => onSelectCandidate(match)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onSelectCandidate(match);
                  }
                }}
                className="flex w-full cursor-pointer items-start gap-3.5 rounded-xl border border-stone-800 bg-stone-950/60 p-3 text-left transition hover:border-amber-500/50 hover:bg-stone-900"
              >
                <div className="h-16 w-16 shrink-0 overflow-hidden rounded-lg border border-stone-800 bg-stone-900">
                  {match.coverUrl ? (
                    <img
                      src={buildRemoteCoverThumbUrl(match.coverUrl, 300) ?? match.coverUrl}
                      alt={match.title}
                      loading="lazy"
                      decoding="async"
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <div className="flex h-full w-full items-center justify-center text-[10px] text-stone-500">
                      No cover
                    </div>
                  )}
                </div>

                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                        <span className="text-sm font-semibold text-stone-100">{match.title}</span>
                        {match.subtitle && (
                          <span className="truncate text-xs text-stone-400">{match.subtitle}</span>
                        )}
                      </div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-stone-300">
                        {match.authors.length > 0 && <span>by {match.authors.join(', ')}</span>}
                        {match.narrators.length > 0 && (
                          <span className="text-stone-400">
                            • Narrators: {match.narrators.join(', ')}
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="flex shrink-0 flex-col items-end gap-1">
                      {pubYearText && (
                        <span className="text-xs font-medium text-stone-300">{pubYearText}</span>
                      )}
                      <span
                        title={confidence.breakdown}
                        className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${confidenceBadgeClass}`}
                      >
                        Confidence: {confidence.score}%
                      </span>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] text-stone-400">
                    <MatchSourceBadge match={match} sourceLabel={sourceLabel} stopPropagation />
                    {match.rating != null && match.rating > 0 && (
                      <RatingBadge rating={match.rating} ratingCount={match.ratingCount} compact />
                    )}
                    {match.durationSec && (
                      <span
                        className={
                          confidence.durationLabel
                            ? 'font-medium text-emerald-300'
                            : 'text-stone-300'
                        }
                      >
                        Duration: {formatDurationLong(match.durationSec)}
                        {confidence.durationLabel ? ` (${confidence.durationLabel})` : ''}
                      </span>
                    )}
                    {seriesText && (
                      <span className="rounded bg-stone-800/90 px-1.5 py-0.5 text-amber-300/90">
                        {seriesText}
                      </span>
                    )}
                    {match.publisher && <span>{match.publisher}</span>}
                    <span className="font-mono text-stone-500">{match.asin}</span>
                  </div>

                  {match.description && (
                    <RichText
                      content={match.description}
                      inline
                      className="line-clamp-2 pt-0.5 text-[11px] leading-relaxed text-stone-500 [&_strong]:text-stone-300"
                    />
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </>
  );
}
