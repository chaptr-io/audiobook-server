import { BookOpen, Loader2, Maximize2, Search, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { api } from '../../lib/api';
import { parseSavedAudioTranscript } from '../../lib/audio-transcript-parser';
import { formatDuration } from '../../lib/format';
import { AUDIBLE_REGION_LABELS } from '../../lib/inbox-helpers';
import { formatMatchSourceLabel } from '../../lib/match-sources';
import { providerSupportsRegion, QUICK_MATCH_PROVIDER_OPTIONS } from '../../lib/metadata-providers';
import type {
  AudibleBookMatch,
  AudibleMatchConfidence,
  AudibleRegion,
  AudioIdentifyResult,
  InboxStagedItem,
  QuickMatchProvider,
} from '../../types/api';
import { AudioIdentifyPanel } from '../shared/AudioIdentifyPanel';
import {
  AudioTranscriptMatchCard,
  hasDetectedAudioDetails,
} from '../shared/AudioTranscriptMatchCard';
import { MatchSourceBadge } from '../shared/MatchSourceBadge';
import { ClearableInput } from '../ui/ClearableInput';
import { Modal } from '../ui/Modal';
import { ExpandableRichText } from '../ui/RichText';
import { Select } from '../ui/Select';

export interface InboxManualMatchModalProps {
  matchingItem: InboxStagedItem;
  matchProvider: QuickMatchProvider;
  matchRegion?: AudibleRegion;
  providerOptions?: Array<{ value: QuickMatchProvider; label: string }>;
  matchQueryTitle: string;
  matchQueryAuthor: string;
  matchQueryNarrator?: string;
  matchQueryAsin: string;
  matchSearching: boolean;
  matchSearchError: string | null;
  matchResults: AudibleBookMatch[];
  matchConfidences?: Record<string, AudibleMatchConfidence>;
  onProviderChange: (val: QuickMatchProvider) => void;
  onRegionChange?: (val: AudibleRegion) => void;
  onTitleChange: (val: string) => void;
  onAuthorChange: (val: string) => void;
  onNarratorChange?: (val: string) => void;
  onAsinChange: (val: string) => void;
  onSearch: () => void;
  onApplyMatch: (cand: AudibleBookMatch) => void;
  onApplyAudioCredits?: (detected: AudioIdentifyResult) => void;
  onAudioTranscriptDetected?: (transcript: string) => void;
  onPreviewCover?: (cover: { src: string; title: string; subtitle?: string | null }) => void;
  onClose: () => void;
}

export function InboxManualMatchModal({
  matchingItem,
  matchProvider,
  matchRegion = 'us',
  providerOptions = QUICK_MATCH_PROVIDER_OPTIONS,
  matchQueryTitle,
  matchQueryAuthor,
  matchQueryNarrator = '',
  matchQueryAsin,
  matchSearching,
  matchSearchError,
  matchResults,
  matchConfidences = {},
  onProviderChange,
  onRegionChange,
  onTitleChange,
  onAuthorChange,
  onNarratorChange,
  onAsinChange,
  onSearch,
  onApplyMatch,
  onApplyAudioCredits,
  onAudioTranscriptDetected,
  onPreviewCover,
  onClose,
}: InboxManualMatchModalProps) {
  const savedAudioResult = matchingItem.audioTranscript?.trim()
    ? parseSavedAudioTranscript(matchingItem.audioTranscript.trim())
    : null;
  const [detectedAudio, setDetectedAudio] = useState<AudioIdentifyResult | null>(savedAudioResult);
  const [preserveAudioCredits, setPreserveAudioCredits] = useState(true);
  const [seriesInput, setSeriesInput] = useState(matchingItem.series ?? '');
  const [seriesIndexInput, setSeriesIndexInput] = useState(matchingItem.seriesIndex ?? '');

  useEffect(() => {
    setDetectedAudio(
      matchingItem.audioTranscript?.trim()
        ? parseSavedAudioTranscript(matchingItem.audioTranscript.trim())
        : null
    );
    setSeriesInput(matchingItem.series ?? '');
    setSeriesIndexInput(matchingItem.seriesIndex ?? '');
  }, [
    matchingItem.id,
    matchingItem.audioTranscript,
    matchingItem.series,
    matchingItem.seriesIndex,
  ]);

  const handleApplyCandidate = (cand: AudibleBookMatch) => {
    if (detectedAudio && preserveAudioCredits) {
      onApplyMatch({
        ...cand,
        narrators: detectedAudio.narrators.length > 0 ? detectedAudio.narrators : cand.narrators,
        publisher: detectedAudio.publisher ?? cand.publisher,
      });
      return;
    }
    onApplyMatch(cand);
  };

  const activeProviderLabel =
    providerOptions.find((opt) => opt.value === matchProvider)?.label ?? 'Auto';

  const showAudioTranscriptCard = Boolean(
    detectedAudio && hasDetectedAudioDetails(detectedAudio) && onApplyAudioCredits
  );

  const inboxLocalCoverUrl =
    matchingItem.coverUrl ??
    (matchingItem.hasLocalCover
      ? `/api/inbox/cover?${new URLSearchParams({
          sourceRelativePath: matchingItem.sourceRelativePath,
          ...(matchingItem.tracks[0]?.sourceRelativePath
            ? { trackRelativePath: matchingItem.tracks[0].sourceRelativePath }
            : {}),
        }).toString()}`
      : null);

  return (
    <Modal
      onClose={onClose}
      panelClassName="max-w-3xl rounded-2xl border border-stone-800 bg-stone-900 shadow-2xl"
    >
      <div className="flex shrink-0 items-center justify-between gap-3 border-b border-stone-800 px-5 py-3.5">
        <div className="min-w-0">
          <h3 className="text-base font-semibold text-stone-100">Match Book Metadata</h3>
          <p className="truncate text-xs text-stone-400">{matchingItem.sourceRelativePath}</p>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="rounded-lg p-1 text-stone-400 hover:bg-stone-800 hover:text-stone-200"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            onSearch();
          }}
          className="grid gap-2.5 border-b border-stone-800 bg-stone-950/60 p-4 sm:grid-cols-12"
        >
          <div className="min-w-0 sm:col-span-7">
            <label htmlFor="inbox-match-provider" className="sr-only">
              Metadata provider
            </label>
            <Select
              id="inbox-match-provider"
              value={matchProvider}
              onChange={(val) => onProviderChange(val as QuickMatchProvider)}
              options={providerOptions}
              size="sm"
              className="w-full min-w-0 max-w-full truncate"
            />
          </div>
          <div className="min-w-0 sm:col-span-5">
            <label htmlFor="inbox-match-region" className="sr-only">
              Audible region
            </label>
            <Select
              id="inbox-match-region"
              value={matchRegion}
              disabled={!providerSupportsRegion(matchProvider) || !onRegionChange}
              onChange={(val) => onRegionChange?.(val as AudibleRegion)}
              options={AUDIBLE_REGION_LABELS}
              size="sm"
              className="w-full min-w-0 max-w-full truncate"
            />
          </div>
          <div className="min-w-0 sm:col-span-4">
            <ClearableInput
              id="inbox-audible-search-title"
              name="searchTitle"
              aria-label="Search title"
              type="text"
              clearSize="sm"
              value={matchQueryTitle}
              onChange={(e) => onTitleChange(e.target.value)}
              onClear={() => onTitleChange('')}
              clearLabel="Clear title"
              placeholder="Book title"
              className="w-full rounded-lg border border-stone-700 bg-stone-900 px-3 py-1.5 text-sm text-stone-100 placeholder-stone-500 focus:border-amber-500 focus:outline-none"
            />
          </div>
          <div className="min-w-0 sm:col-span-3">
            <ClearableInput
              id="inbox-audible-search-author"
              name="searchAuthor"
              aria-label="Search author"
              type="text"
              clearSize="sm"
              value={matchQueryAuthor}
              onChange={(e) => onAuthorChange(e.target.value)}
              onClear={() => onAuthorChange('')}
              clearLabel="Clear author"
              placeholder="Author"
              className="w-full rounded-lg border border-stone-700 bg-stone-900 px-3 py-1.5 text-sm text-stone-100 placeholder-stone-500 focus:border-amber-500 focus:outline-none"
            />
          </div>
          <div className="min-w-0 sm:col-span-3">
            <ClearableInput
              id="inbox-audible-search-narrator"
              name="searchNarrator"
              aria-label="Search narrator"
              type="text"
              clearSize="sm"
              value={matchQueryNarrator}
              onChange={(e) => onNarratorChange?.(e.target.value)}
              onClear={() => onNarratorChange?.('')}
              clearLabel="Clear narrator"
              placeholder="Narrator"
              className="w-full rounded-lg border border-stone-700 bg-stone-900 px-3 py-1.5 text-sm text-stone-100 placeholder-stone-500 focus:border-amber-500 focus:outline-none"
            />
          </div>
          <div className="min-w-0 sm:col-span-4">
            <ClearableInput
              id="inbox-audible-search-series"
              name="searchSeries"
              aria-label="Series"
              type="text"
              clearSize="sm"
              value={seriesInput}
              onChange={(e) => setSeriesInput(e.target.value)}
              onClear={() => setSeriesInput('')}
              clearLabel="Clear series"
              placeholder="Series"
              className="w-full rounded-lg border border-stone-700 bg-stone-900 px-3 py-1.5 text-sm text-stone-100 placeholder-stone-500 focus:border-amber-500 focus:outline-none"
            />
          </div>
          <div className="min-w-0 sm:col-span-2">
            <ClearableInput
              id="inbox-audible-search-series-index"
              name="searchSeriesIndex"
              aria-label="Series number"
              type="text"
              clearSize="sm"
              value={seriesIndexInput}
              onChange={(e) => setSeriesIndexInput(e.target.value)}
              onClear={() => setSeriesIndexInput('')}
              clearLabel="Clear series number"
              placeholder="Series #"
              className="w-full rounded-lg border border-stone-700 bg-stone-900 px-3 py-1.5 text-sm text-stone-100 placeholder-stone-500 focus:border-amber-500 focus:outline-none"
            />
          </div>
          <div className="min-w-0 sm:col-span-6 flex gap-2">
            <ClearableInput
              id="inbox-audible-search-asin"
              name="searchAsin"
              aria-label="Search ASIN"
              type="text"
              clearSize="sm"
              value={matchQueryAsin}
              onChange={(e) => onAsinChange(e.target.value)}
              onClear={() => onAsinChange('')}
              clearLabel="Clear ASIN"
              placeholder="ASIN"
              wrapperClassName="min-w-0 flex-1"
              className="w-full rounded-lg border border-stone-700 bg-stone-900 px-2.5 py-1.5 font-mono text-xs text-stone-100 placeholder-stone-500 focus:border-amber-500 focus:outline-none"
            />
            <button
              type="submit"
              disabled={matchSearching}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-amber-500 px-3 py-1.5 text-sm font-semibold text-stone-950 hover:bg-amber-400 disabled:opacity-50"
            >
              {matchSearching ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Search className="h-4 w-4" />
              )}
            </button>
          </div>
        </form>

        <div className="border-b border-stone-800 bg-stone-950/40 px-4 py-2.5">
          <AudioIdentifyPanel
            initialTranscript={matchingItem.audioTranscript}
            disabled={matchSearching}
            onResultChange={(res) => {
              setDetectedAudio(res ?? savedAudioResult);
              if (res?.transcript?.trim()) {
                onAudioTranscriptDetected?.(res.transcript.trim());
              }
            }}
            preserveEditionCredits={preserveAudioCredits}
            onPreserveEditionCreditsChange={setPreserveAudioCredits}
            onIdentify={() =>
              api.identifyInboxAudio({
                trackRelativePaths: matchingItem.tracks.map((t) => t.sourceRelativePath),
                durationSec: matchingItem.durationSec > 0 ? matchingItem.durationSec : null,
              })
            }
            onUseForSearch={(detected) => {
              if (detected.title) {
                onTitleChange(
                  detected.dramatized && !/dramatized|graphic\s*audio/i.test(detected.title)
                    ? `${detected.title} (GraphicAudio)`
                    : detected.title
                );
              }
              if (detected.authors.length > 0) {
                onAuthorChange(detected.authors[0]!);
              }
              if (detected.narrators.length > 0) {
                onNarratorChange?.(detected.narrators[0]!);
              }
              if (detected.series) {
                setSeriesInput(detected.series);
                setSeriesIndexInput(detected.seriesIndex ?? '');
              }
              onAsinChange('');
              setTimeout(() => onSearch(), 0);
            }}
          />
        </div>

        <div className="space-y-2.5 p-4">
          {matchSearchError && (
            <div className="rounded-xl border border-rose-500/40 bg-rose-950/30 p-3 text-xs text-rose-200">
              {matchSearchError}
            </div>
          )}

          {showAudioTranscriptCard && detectedAudio && onApplyAudioCredits && (
            <AudioTranscriptMatchCard
              detected={detectedAudio}
              fallbackTitle={matchingItem.title}
              fallbackAuthors={matchingItem.authors}
              fallbackSeriesList={
                seriesInput.trim()
                  ? [{ name: seriesInput.trim(), sequence: seriesIndexInput.trim() || null }]
                  : []
              }
              coverUrl={inboxLocalCoverUrl}
              durationSec={matchingItem.durationSec}
              language={matchingItem.language}
              genres={matchingItem.genres}
              tags={matchingItem.tags}
              description={matchingItem.description}
              onApply={() =>
                onApplyAudioCredits({
                  ...detectedAudio,
                  series: detectedAudio.series ?? (seriesInput.trim() || null),
                  seriesIndex: detectedAudio.seriesIndex ?? (seriesIndexInput.trim() || null),
                })
              }
              onPreviewCover={onPreviewCover}
            />
          )}

          {matchSearching ? (
            <div className="flex items-center justify-center py-10 text-stone-400">
              <Loader2 className="h-5 w-5 animate-spin" />
            </div>
          ) : matchResults.length === 0 ? (
            !showAudioTranscriptCard && (
              <p className="py-10 text-center text-sm text-stone-500">
                No {activeProviderLabel} matches found. Try adjusting the title, author, narrator,
                region, or switching providers.
              </p>
            )
          ) : (
            matchResults.map((cand, idx) => {
              const genreSet = new Set(cand.genres.map((g) => g.trim().toLowerCase()));
              const uniqueTags = cand.tags.filter((t) => !genreSet.has(t.trim().toLowerCase()));
              const sourceLabel = formatMatchSourceLabel(
                !cand.source || cand.source === 'audible' || cand.source === 'audnexus'
                  ? `audible:${cand.region}`
                  : cand.source
              );
              const matchKey = cand.asin || cand.externalId || cand.title;
              const confidence =
                matchConfidences[`${cand.source}:${matchKey}`] ?? matchConfidences[matchKey];
              const confidenceBadgeClass = confidence
                ? confidence.score >= 85
                  ? 'bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-500/40'
                  : confidence.score >= 60
                    ? 'bg-amber-500/20 text-amber-300 ring-1 ring-amber-500/40'
                    : 'bg-stone-800 text-stone-400 ring-1 ring-stone-700'
                : '';

              return (
                <div
                  key={`${cand.source ?? 'audible'}:${cand.asin || cand.isbn || idx}`}
                  className="flex items-start gap-3 rounded-xl border border-stone-800 bg-stone-950/70 p-3"
                >
                  <div className="h-16 w-16 shrink-0 overflow-hidden rounded-lg border border-stone-800 bg-stone-900">
                    {cand.coverUrl ? (
                      onPreviewCover ? (
                        <button
                          type="button"
                          onClick={() =>
                            onPreviewCover({
                              src: cand.coverUrl!,
                              title: cand.title,
                              subtitle: cand.authors.join(', ') || null,
                            })
                          }
                          aria-label={`View larger cover for ${cand.title}`}
                          title="Click to view larger cover"
                          className="group/cover relative block h-full w-full cursor-zoom-in overflow-hidden rounded-lg focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-amber-400"
                        >
                          <img
                            src={cand.coverUrl}
                            alt={cand.title}
                            className="h-full w-full object-cover transition-transform duration-200 group-hover/cover:scale-[1.03]"
                          />
                          <span
                            aria-hidden="true"
                            className="pointer-events-none absolute right-1 top-1 flex h-5 w-5 items-center justify-center rounded-full bg-stone-950/75 text-stone-100 opacity-0 shadow-lg ring-1 ring-stone-700/60 backdrop-blur-sm transition-opacity duration-150 group-hover/cover:opacity-100 group-focus-visible/cover:opacity-100"
                          >
                            <Maximize2 className="h-3 w-3" />
                          </span>
                        </button>
                      ) : (
                        <img
                          src={cand.coverUrl}
                          alt={cand.title}
                          className="h-full w-full object-cover"
                        />
                      )
                    ) : (
                      <div className="flex h-full w-full items-center justify-center text-stone-600">
                        <BookOpen className="h-5 w-5" />
                      </div>
                    )}
                  </div>

                  <div className="min-w-0 flex-1">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <h4 className="text-sm font-semibold text-stone-100">{cand.title}</h4>
                        {cand.subtitle && <p className="text-xs text-stone-400">{cand.subtitle}</p>}
                      </div>
                      <button
                        type="button"
                        onClick={() => handleApplyCandidate(cand)}
                        className="shrink-0 rounded-lg bg-amber-500 px-3 py-1 text-xs font-semibold text-stone-950 hover:bg-amber-400"
                      >
                        Apply
                      </button>
                    </div>
                    <p className="mt-1 text-xs text-stone-300">
                      {cand.authors.join(', ') || 'Unknown Author'}
                      {cand.narrators.length > 0 && ` • Narrated by ${cand.narrators.join(', ')}`}
                    </p>
                    <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-stone-400">
                      <MatchSourceBadge match={cand} sourceLabel={sourceLabel} />
                      {confidence && (
                        <span
                          title={confidence.breakdown}
                          className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${confidenceBadgeClass}`}
                        >
                          {confidence.score}%
                        </span>
                      )}
                      {cand.asin && <span className="font-mono">{cand.asin}</span>}
                      {cand.seriesList.map((series, sIdx) => (
                        <span
                          key={`${series.name}-${series.sequence ?? sIdx}`}
                          className="rounded bg-stone-800 px-1.5 py-0.5 text-amber-300/90"
                        >
                          {series.name}
                          {series.sequence ? ` #${series.sequence}` : ''}
                        </span>
                      ))}
                      {cand.durationSec !== null && (
                        <span
                          className={
                            confidence?.durationLabel ? 'font-medium text-emerald-300' : undefined
                          }
                        >
                          • {formatDuration(cand.durationSec)}
                          {confidence?.durationLabel ? ` (${confidence.durationLabel})` : ''}
                        </span>
                      )}
                      {cand.publishedYear && <span>• {cand.publishedYear}</span>}
                      {cand.publisher && <span>• {cand.publisher}</span>}
                      {cand.language && <span>• {cand.language}</span>}
                      {cand.abridged && (
                        <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-300">
                          Abridged
                        </span>
                      )}
                      {cand.explicit && (
                        <span className="rounded bg-rose-500/15 px-1.5 py-0.5 text-[10px] font-medium text-rose-300">
                          Explicit
                        </span>
                      )}
                    </div>

                    {(cand.genres.length > 0 || uniqueTags.length > 0) && (
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {cand.genres.map((genre) => (
                          <span
                            key={`genre-${genre}`}
                            className="rounded-full bg-teal-500/15 px-2 py-0.5 text-[11px] font-medium text-teal-300 ring-1 ring-teal-500/25"
                          >
                            {genre}
                          </span>
                        ))}
                        {uniqueTags.map((tag) => (
                          <span
                            key={`tag-${tag}`}
                            className="rounded-full bg-stone-800/90 px-2 py-0.5 text-[11px] text-stone-300 ring-1 ring-stone-700/80"
                          >
                            {tag}
                          </span>
                        ))}
                      </div>
                    )}

                    {cand.description && (
                      <ExpandableRichText
                        content={cand.description}
                        collapsedLines={4}
                        resetKey={cand.asin}
                        wrapperClassName="mt-2 border-t border-stone-800/70 pt-2"
                        className="text-xs leading-relaxed text-stone-400 [&_strong]:text-stone-200"
                      />
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </Modal>
  );
}
