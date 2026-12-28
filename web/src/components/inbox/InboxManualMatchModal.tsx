import { BookOpen, Check, Loader2, Maximize2, Search, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { api } from '../../lib/api';
import { parseSavedAudioTranscript } from '../../lib/audio-transcript-parser';
import { formatDuration } from '../../lib/format';
import { AUDIBLE_REGION_LABELS, getInboxPreviewTrackPath } from '../../lib/inbox-helpers';
import { formatMatchSourceLabel } from '../../lib/match-sources';
import { providerSupportsRegion, QUICK_MATCH_PROVIDER_OPTIONS } from '../../lib/metadata-providers';
import type {
  AudibleBookMatch,
  AudibleMatchConfidence,
  AudibleRegion,
  AudioIdentifyResult,
  BatchJob,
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
import { InboxAudioPreviewControls } from './InboxAudioPreviewControls';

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
  matchHasSearched?: boolean;
  matchSearchError: string | null;
  matchResults: AudibleBookMatch[];
  matchConfidences?: Record<string, AudibleMatchConfidence>;
  onProviderChange: (val: QuickMatchProvider) => void;
  onRegionChange?: (val: AudibleRegion) => void;
  onTitleChange: (val: string) => void;
  onAuthorChange: (val: string) => void;
  onNarratorChange?: (val: string) => void;
  onAsinChange: (val: string) => void;
  onSearch: (overrides?: {
    title?: string;
    author?: string;
    narrator?: string;
    asin?: string;
  }) => void;
  onApplyMatch: (cand: AudibleBookMatch) => void;
  onApplyAudioCredits?: (detected: AudioIdentifyResult) => void;
  onAudioTranscriptDetected?: (transcript: string) => void;
  onBatchJobStarted?: (job: BatchJob) => void;
  onPreviewCover?: (cover: { src: string; title: string; subtitle?: string | null }) => void;
  previewActive?: boolean;
  previewPlaying?: boolean;
  previewLoading?: boolean;
  previewTimeSec?: number;
  previewError?: string | null;
  onTogglePreview?: () => void;
  onSeekPreview?: (deltaSec: number) => void;
  onClose: () => void;
}

type StagedInboxMatch =
  | { kind: 'candidate'; key: string; match: AudibleBookMatch; sourceLabel: string }
  | { kind: 'audio'; detected: AudioIdentifyResult };

function splitPeopleList(value: string): string[] {
  return value
    .split(/[,;]+/)
    .map((entry) => entry.trim())
    .filter(Boolean);
}

function getCandidateKey(cand: AudibleBookMatch, idx: number): string {
  return `${cand.source ?? 'audible'}:${cand.asin || cand.externalId || cand.isbn || cand.title}:${idx}`;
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
  matchHasSearched = true,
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
  onBatchJobStarted,
  onPreviewCover,
  previewActive = false,
  previewPlaying = false,
  previewLoading = false,
  previewTimeSec = 0,
  previewError = null,
  onTogglePreview,
  onSeekPreview,
  onClose,
}: InboxManualMatchModalProps) {
  const savedAudioResult = matchingItem.audioTranscript?.trim()
    ? parseSavedAudioTranscript(matchingItem.audioTranscript.trim())
    : null;
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const [detectedAudio, setDetectedAudio] = useState<AudioIdentifyResult | null>(savedAudioResult);
  const [preserveAudioCredits, setPreserveAudioCredits] = useState(true);
  const [seriesInput, setSeriesInput] = useState(matchingItem.series ?? '');
  const [seriesIndexInput, setSeriesIndexInput] = useState(matchingItem.seriesIndex ?? '');
  const [selectedMatch, setSelectedMatch] = useState<StagedInboxMatch | null>(null);

  useEffect(() => {
    setDetectedAudio(
      matchingItem.audioTranscript?.trim()
        ? parseSavedAudioTranscript(matchingItem.audioTranscript.trim())
        : null
    );
    setSeriesInput(matchingItem.series ?? '');
    setSeriesIndexInput(matchingItem.seriesIndex ?? '');
    setSelectedMatch(null);
  }, [
    matchingItem.id,
    matchingItem.audioTranscript,
    matchingItem.series,
    matchingItem.seriesIndex,
  ]);

  const scrollToTop = () => {
    const el = scrollContainerRef.current;
    if (!el) return;
    if (typeof el.scrollTo === 'function') {
      el.scrollTo({ top: 0, behavior: 'smooth' });
    } else {
      el.scrollTop = 0;
    }
  };

  const handleSelectCandidate = (cand: AudibleBookMatch, key: string, sourceLabel: string) => {
    const effectiveCand: AudibleBookMatch =
      detectedAudio && preserveAudioCredits
        ? {
            ...cand,
            narrators:
              detectedAudio.narrators.length > 0 ? detectedAudio.narrators : cand.narrators,
            publisher: detectedAudio.publisher ?? cand.publisher,
          }
        : cand;

    setSelectedMatch({ kind: 'candidate', key, match: effectiveCand, sourceLabel });
    onTitleChange(effectiveCand.title);
    onAuthorChange(effectiveCand.authors.join(', '));
    onNarratorChange?.(effectiveCand.narrators.join(', '));
    setSeriesInput(effectiveCand.seriesList[0]?.name ?? '');
    setSeriesIndexInput(effectiveCand.seriesList[0]?.sequence ?? '');
    onAsinChange(effectiveCand.asin ?? '');
    scrollToTop();
  };

  const handleSelectAudioCredits = (detected: AudioIdentifyResult) => {
    const nextSeries = detected.series ?? (seriesInput.trim() || null);
    const nextSeriesIndex = detected.seriesIndex ?? (seriesIndexInput.trim() || null);
    const staged: AudioIdentifyResult = {
      ...detected,
      series: nextSeries,
      seriesIndex: nextSeriesIndex,
    };

    setSelectedMatch({ kind: 'audio', detected: staged });
    if (staged.title) {
      onTitleChange(staged.title);
    }
    if (staged.authors.length > 0) {
      onAuthorChange(staged.authors.join(', '));
    }
    if (staged.narrators.length > 0) {
      onNarratorChange?.(staged.narrators.join(', '));
    }
    setSeriesInput(nextSeries ?? '');
    setSeriesIndexInput(nextSeriesIndex ?? '');
    scrollToTop();
  };

  const handleSaveSelectedMatch = () => {
    if (!selectedMatch) return;
    const trimmedTitle = matchQueryTitle.trim();
    const parsedAuthors = splitPeopleList(matchQueryAuthor);
    const parsedNarrators = splitPeopleList(matchQueryNarrator);
    const trimmedSeries = seriesInput.trim();
    const trimmedSeriesIndex = seriesIndexInput.trim();
    const trimmedAsin = matchQueryAsin.trim();

    if (selectedMatch.kind === 'candidate') {
      const base = selectedMatch.match;
      const nextSeriesList = trimmedSeries
        ? [
            { name: trimmedSeries, sequence: trimmedSeriesIndex || null },
            ...base.seriesList.slice(1),
          ]
        : [];
      onApplyMatch({
        ...base,
        title: trimmedTitle || base.title,
        authors: parsedAuthors.length > 0 ? parsedAuthors : base.authors,
        narrators: parsedNarrators.length > 0 ? parsedNarrators : base.narrators,
        seriesList: nextSeriesList,
        asin: trimmedAsin,
      });
      return;
    }

    onApplyAudioCredits?.({
      ...selectedMatch.detected,
      title: trimmedTitle || selectedMatch.detected.title,
      authors: parsedAuthors.length > 0 ? parsedAuthors : selectedMatch.detected.authors,
      narrators: parsedNarrators.length > 0 ? parsedNarrators : selectedMatch.detected.narrators,
      series: trimmedSeries || null,
      seriesIndex: trimmedSeries ? trimmedSeriesIndex || null : null,
    });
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

  const hasPreviewTrack = Boolean(getInboxPreviewTrackPath(matchingItem));
  const previewDisplayTitle = matchingItem.title.trim() || matchingItem.sourceRelativePath;

  return (
    <Modal
      onClose={onClose}
      ariaLabel="Match Book Metadata"
      panelClassName="max-w-3xl rounded-2xl border border-stone-800 bg-stone-900 shadow-2xl"
    >
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-x-3 gap-y-2 border-b border-stone-800 px-5 py-3.5">
        <div className="min-w-0 flex-1">
          <h3 className="text-base font-semibold text-stone-100">Match Book Metadata</h3>
          <p className="truncate text-xs text-stone-400">{matchingItem.sourceRelativePath}</p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close match modal"
          className="order-2 shrink-0 rounded-lg p-1 text-stone-400 hover:bg-stone-800 hover:text-stone-200 sm:order-3"
        >
          <X className="h-4 w-4" />
        </button>
        {onTogglePreview && hasPreviewTrack && (
          <div className="order-3 flex w-full items-center gap-2 sm:order-2 sm:w-auto">
            <InboxAudioPreviewControls
              displayTitle={previewDisplayTitle}
              hasPreviewTrack={hasPreviewTrack}
              isThisPreview={previewActive}
              isThisPlaying={previewActive && previewPlaying}
              isThisLoading={previewActive && previewLoading}
              previewTimeSec={previewActive ? previewTimeSec : 0}
              errorMessage={previewError}
              onToggle={onTogglePreview}
              onSeek={onSeekPreview}
            />
            {previewError && (
              <span className="truncate text-[11px] text-rose-300">{previewError}</span>
            )}
          </div>
        )}
      </div>

      <div ref={scrollContainerRef} className="min-h-0 flex-1 overflow-y-auto">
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
              aria-label="Search metadata"
              className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-amber-500 px-3 py-1.5 text-sm font-semibold text-stone-950 hover:bg-amber-400 disabled:opacity-50"
            >
              {matchSearching ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Search className="h-4 w-4" />
              )}
            </button>
          </div>
          {selectedMatch && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/35 bg-amber-500/10 px-3 py-2 sm:col-span-12">
              <div className="flex min-w-0 items-center gap-2.5">
                {selectedMatch.kind === 'candidate' && selectedMatch.match.coverUrl && (
                  <img
                    src={selectedMatch.match.coverUrl}
                    alt=""
                    className="h-8 w-8 shrink-0 rounded object-cover ring-1 ring-stone-700"
                  />
                )}
                <div className="min-w-0">
                  <p className="truncate text-xs font-medium text-amber-200">
                    Selected from{' '}
                    {selectedMatch.kind === 'candidate'
                      ? selectedMatch.sourceLabel
                      : 'Audio Transcript'}
                  </p>
                  <p className="truncate text-[11px] text-stone-400">
                    Review or edit the fields above, then save to commit.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={handleSaveSelectedMatch}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-emerald-500 px-3.5 py-1.5 text-xs font-semibold text-stone-950 hover:bg-emerald-400"
              >
                <Check className="h-3.5 w-3.5" aria-hidden="true" />
                Save
              </button>
            </div>
          )}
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
            onStartIdentifyJob={() =>
              api.startIdentifyInboxAudio({
                trackRelativePaths: matchingItem.tracks.map((t) => t.sourceRelativePath),
                durationSec: matchingItem.durationSec > 0 ? matchingItem.durationSec : null,
                title: matchingItem.title,
                itemKey: matchingItem.id,
              })
            }
            onBatchJobStarted={onBatchJobStarted}
            onUseForSearch={(detected) => {
              const nextTitle = detected.title
                ? detected.dramatized && !/dramatized|graphic\s*audio/i.test(detected.title)
                  ? `${detected.title} (GraphicAudio)`
                  : detected.title
                : matchQueryTitle;
              const nextAuthor =
                detected.authors.length > 0 ? detected.authors[0]! : matchQueryAuthor;
              const nextNarrator =
                detected.narrators.length > 0 ? detected.narrators[0]! : matchQueryNarrator;
              if (detected.title) {
                onTitleChange(nextTitle);
              }
              if (detected.authors.length > 0) {
                onAuthorChange(nextAuthor);
              }
              if (detected.narrators.length > 0) {
                onNarratorChange?.(nextNarrator);
              }
              if (detected.series) {
                setSeriesInput(detected.series);
                setSeriesIndexInput(detected.seriesIndex ?? '');
              }
              onAsinChange('');
              onSearch({
                title: nextTitle,
                author: nextAuthor,
                narrator: nextNarrator,
                asin: '',
              });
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
              selected={selectedMatch?.kind === 'audio'}
              actionLabel={selectedMatch?.kind === 'audio' ? 'Selected' : 'Select'}
              onApply={() => handleSelectAudioCredits(detectedAudio)}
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
                {matchHasSearched
                  ? `No ${activeProviderLabel} matches found. Try adjusting the title, author, narrator, region, or switching providers.`
                  : 'Adjust the search fields above and click the search button to find matches.'}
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

              const candidateKey = getCandidateKey(cand, idx);
              const isSelected =
                selectedMatch?.kind === 'candidate' && selectedMatch.key === candidateKey;

              return (
                <div
                  key={candidateKey}
                  className={`flex items-start gap-3 rounded-xl border p-3 ${
                    isSelected
                      ? 'border-amber-500/60 bg-amber-500/[0.06] ring-1 ring-amber-500/30'
                      : 'border-stone-800 bg-stone-950/70'
                  }`}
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
                        onClick={() => handleSelectCandidate(cand, candidateKey, sourceLabel)}
                        className={`shrink-0 rounded-lg px-3 py-1 text-xs font-semibold ${
                          isSelected
                            ? 'bg-amber-500/20 text-amber-200 ring-1 ring-amber-500/40 hover:bg-amber-500/30'
                            : 'bg-amber-500 text-stone-950 hover:bg-amber-400'
                        }`}
                      >
                        {isSelected ? 'Selected' : 'Select'}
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
                      {cand.dramatized && (
                        <span className="rounded bg-violet-500/15 px-1.5 py-0.5 text-[10px] font-medium text-violet-300">
                          Dramatized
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
