import { ArrowLeft, Check, ExternalLink, FolderOpen, Loader2, Sparkles } from 'lucide-react';
import { useMemo, useRef } from 'react';
import { useHeaderBackAction } from '../../context/HeaderBackContext';
import { api } from '../../lib/api';
import { isEpubEbook } from '../../lib/ebook-formats';
import { buildMatchProviderLink } from '../../lib/external-links';
import { useModalBackHandler } from '../../lib/useModalBackHandler';
import type { AudibleRegion, BatchJob, BookDetail } from '../../types/api';
import { AudioIdentifyPanel } from '../shared/AudioIdentifyPanel';
import { PageHeader } from '../ui/PageHeader';
import { BookMatchCandidateList } from './book-match/BookMatchCandidateList';
import { BookMatchComparisonPanel } from './book-match/BookMatchComparisonPanel';
import { BookMatchSearchForm } from './book-match/BookMatchSearchForm';
import { type BookMatchAppliedResult, useBookMatchApply } from './book-match/useBookMatchApply';
import { useBookMatchSearch } from './book-match/useBookMatchSearch';

interface BookMatchPanelProps {
  detail: BookDetail;
  coverVersion?: number;
  initialRegion?: AudibleRegion;
  onRegionChange?: (region: AudibleRegion) => void;
  onBatchJobStarted?: (job: BatchJob) => void;
  onClose: () => void;
  onApplied: (result: BookMatchAppliedResult) => void;
}

export function BookMatchPanel({
  detail,
  coverVersion = 0,
  initialRegion,
  onRegionChange,
  onBatchJobStarted,
  onClose,
  onApplied,
}: BookMatchPanelProps) {
  const resetForSearchRef = useRef<(() => void) | null>(null);
  const resetForBookChangeRef = useRef<(() => void) | null>(null);

  const search = useBookMatchSearch({
    detail,
    initialRegion,
    onRegionChange,
    onBeforeSearch: () => resetForSearchRef.current?.(),
    onBookChange: () => resetForBookChangeRef.current?.(),
  });

  const apply = useBookMatchApply({
    detail,
    isEbookOnly: search.isEbookOnly,
    isEbookMode: search.isEbookMode,
    baseProviderLabel: search.baseProviderLabel,
    onApplied,
    onAudioCreditsApplied: (selection) => {
      if (selection.title !== undefined) search.setSearchTitle(selection.title);
      if (selection.authors !== undefined) search.setSearchAuthor(selection.authors[0] ?? '');
      if (selection.narrators !== undefined) search.setSearchNarrator(selection.narrators[0] ?? '');
      if (selection.series !== undefined) {
        search.setSearchSeries(selection.series.name);
        search.setSearchSeriesIndex(selection.series.sequence ?? '');
      }
      if (selection.publisher !== undefined) {
        search.setSearchPublisher(selection.publisher);
      }
    },
    onSearchError: search.setSearchError,
  });

  resetForSearchRef.current = apply.resetForSearch;
  resetForBookChangeRef.current = apply.resetForBookChange;

  const hasAnyEpub = (detail.ebooks ?? []).some((eb) => isEpubEbook(eb));
  const primaryFilePath = detail.tracks[0]?.fullPath ?? detail.fullPath ?? null;
  const extraTrackCount = detail.tracks.length > 1 ? detail.tracks.length - 1 : 0;
  const splitFilePath = useMemo(() => {
    if (!primaryFilePath) return null;
    const lastSep = Math.max(primaryFilePath.lastIndexOf('/'), primaryFilePath.lastIndexOf('\\'));
    if (lastSep < 0) return { dir: '', file: primaryFilePath };
    return {
      dir: primaryFilePath.slice(0, lastSep + 1),
      file: primaryFilePath.slice(lastSep + 1),
    };
  }, [primaryFilePath]);

  const isBusy = apply.applying || apply.applyingAudioCredits;

  useModalBackHandler(() => apply.setSelectedMatch(null), {
    enabled: Boolean(apply.selectedMatch),
    canClose: () => !apply.applying,
  });

  useHeaderBackAction(
    apply.selectedMatch
      ? {
          label: 'Back to results',
          onClick: () => apply.setSelectedMatch(null),
          disabled: apply.applying,
        }
      : {
          label: `Back to ${detail.title}`,
          onClick: onClose,
          disabled: isBusy,
        }
  );

  const selectedMatchLink = apply.selectedMatch
    ? buildMatchProviderLink(apply.selectedMatch)
    : null;

  return (
    <div className="space-y-5 pb-6">
      <PageHeader
        singleRow={!apply.selectedMatch}
        innerClassName="mx-auto max-w-6xl"
        left={
          <div className="flex min-w-0 items-center gap-2.5">
            <button
              type="button"
              disabled={apply.selectedMatch ? apply.applying : isBusy}
              onClick={apply.selectedMatch ? () => apply.setSelectedMatch(null) : onClose}
              aria-label={apply.selectedMatch ? 'Back to results' : `Back to ${detail.title}`}
              title={apply.selectedMatch ? 'Back to results' : `Back to ${detail.title}`}
              className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-stone-800 bg-stone-900 text-stone-400 transition hover:border-stone-700 hover:bg-stone-800 hover:text-amber-300 disabled:opacity-40"
            >
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
            <div className="flex min-w-0 items-center gap-2">
              <Sparkles
                className="hidden h-4 w-4 shrink-0 text-amber-400 sm:block"
                aria-hidden="true"
              />
              <div className="min-w-0">
                <h1 className="truncate text-lg font-bold text-stone-100">
                  Match with {apply.providerLabel}
                </h1>
                <p className="truncate text-xs text-stone-400">{detail.title}</p>
              </div>
            </div>
          </div>
        }
        controls={
          apply.selectedMatch ? (
            <div className="flex flex-wrap items-center gap-2">
              {selectedMatchLink && (
                <a
                  href={selectedMatchLink.href}
                  target="_blank"
                  rel="noopener noreferrer"
                  title={selectedMatchLink.title}
                  className="inline-flex items-center gap-1 whitespace-nowrap rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-1.5 text-xs font-medium text-amber-300 transition hover:bg-amber-500/20"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  {selectedMatchLink.label}
                </a>
              )}
              <button
                type="button"
                disabled={apply.applying || apply.selectedCount === 0}
                onClick={() => void apply.handleApply()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-3 py-1.5 text-xs font-semibold text-stone-950 transition hover:bg-amber-400 disabled:opacity-60 sm:px-4"
              >
                {apply.applying ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Check className="h-3.5 w-3.5" />
                )}
                Apply Selected Metadata
                {apply.selectedCount > 0 ? ` (${apply.selectedCount})` : ''}
              </button>
            </div>
          ) : undefined
        }
      />

      <div className="mx-auto max-w-6xl space-y-4">
        {!apply.selectedMatch && (
          <>
            <BookMatchSearchForm
              isCombo={search.isCombo}
              isEbookMode={search.isEbookMode}
              provider={search.provider}
              providerOptions={search.providerOptions}
              region={search.region}
              searching={search.searching}
              durationSec={detail.durationSec}
              searchTitle={search.searchTitle}
              searchAuthor={search.searchAuthor}
              searchNarrator={search.searchNarrator}
              searchSeries={search.searchSeries}
              searchSeriesIndex={search.searchSeriesIndex}
              searchPublisher={search.searchPublisher}
              searchAsin={search.searchAsin}
              searchIsbn={search.searchIsbn}
              onTitleChange={search.setSearchTitle}
              onAuthorChange={search.setSearchAuthor}
              onNarratorChange={search.setSearchNarrator}
              onSeriesChange={search.setSearchSeries}
              onSeriesIndexChange={search.setSearchSeriesIndex}
              onPublisherChange={search.setSearchPublisher}
              onAsinChange={search.setSearchAsin}
              onIsbnChange={search.setSearchIsbn}
              onAutoIdentifierChange={search.handleAutoIdentifierChange}
              onClearAutoIdentifier={search.handleClearAutoIdentifier}
              onProviderChange={search.handleProviderChange}
              onRegionChange={search.handleRegionChange}
              onMediaTypeChange={search.handleMediaTypeChange}
              onSubmit={search.handleSubmitSearch}
            />

            {splitFilePath && (
              <div className="flex items-start gap-2 rounded-lg border border-stone-800/90 bg-stone-950/70 px-3 py-2">
                <FolderOpen
                  className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400/80"
                  aria-hidden="true"
                />
                <code className="min-w-0 flex-1 break-all font-mono text-[11px] leading-relaxed">
                  <span className="text-stone-300">{splitFilePath.dir}</span>
                  <span className="font-semibold text-stone-100">{splitFilePath.file}</span>
                </code>
                {extraTrackCount > 0 && (
                  <span className="shrink-0 rounded bg-stone-800 px-1.5 py-0.5 text-[10px] font-medium text-stone-300">
                    +{extraTrackCount} more {extraTrackCount === 1 ? 'file' : 'files'}
                  </span>
                )}
              </div>
            )}

            {!search.isEbookMode && detail.hasAudio !== false && (
              <AudioIdentifyPanel
                initialTranscript={detail.audioTranscript}
                currentMetadata={{
                  title: detail.title,
                  authors:
                    detail.authors.length > 0
                      ? detail.authors.map((a) => a.name)
                      : detail.author
                        ? [detail.author]
                        : [],
                  narrators:
                    detail.narrators.length > 0
                      ? detail.narrators.map((n) => n.name)
                      : detail.narrator
                        ? [detail.narrator]
                        : [],
                  series: detail.seriesList[0]?.name ?? detail.series ?? null,
                  seriesIndex: detail.seriesList[0]?.sequence ?? detail.seriesIndex ?? null,
                  publisher: detail.publisher ?? null,
                  publishedYear: detail.publishedYear ?? null,
                  dramatized: detail.dramatized ?? false,
                  abridged: detail.abridged ?? false,
                }}
                disabled={search.searching}
                applyingSelected={apply.applyingAudioCredits}
                onApplySelected={apply.handleApplySelectedAudio}
                onStartIdentifyJob={() => api.startIdentifyBookAudio(detail.id)}
                onBatchJobStarted={onBatchJobStarted}
                onUseForSearch={search.handleUseAudioForSearch}
              />
            )}

            <BookMatchCandidateList
              bookId={detail.id}
              provider={search.provider}
              providerLabel={apply.providerLabel}
              region={search.region}
              searchAsin={search.searchAsin}
              searchAuthor={search.searchAuthor}
              searchTitle={search.searchTitle}
              searching={search.searching}
              hasSearched={search.hasSearched}
              searchError={search.searchError}
              searchInfo={search.searchInfo}
              lastSearchMode={search.lastSearchMode}
              scoredResults={search.scoredResults}
              onSelectCandidate={apply.handleSelectCandidate}
              onClearAsinAndSearch={search.handleClearAsinAndSearch}
              onRetryWithoutAuthor={search.handleRetryWithoutAuthor}
              onRunSmartMatch={search.handleRunSmartMatch}
            />
          </>
        )}

        {apply.selectedMatch && (
          <BookMatchComparisonPanel
            selectedMatch={apply.selectedMatch}
            providerLabel={apply.providerLabel}
            currentCoverUrl={detail.coverUrl}
            coverVersion={coverVersion}
            trackCount={detail.tracks.length}
            hasAnyEpub={hasAnyEpub}
            embedAudio={apply.embedAudio}
            onEmbedAudioChange={apply.setEmbedAudio}
            excludeTranslators={apply.excludeTranslators}
            onExcludeTranslatorsChange={apply.handleExcludeTranslatorsChange}
            excludedTranslatorCount={apply.excludedTranslatorCount}
            applyError={apply.applyError}
            selectedFields={apply.selectedFields}
            onToggleField={apply.toggleField}
            previewRows={apply.previewRows}
            currentCoverDims={apply.currentCoverDims}
            audibleCoverDims={apply.audibleCoverDims}
            onCurrentCoverLoad={apply.setCurrentCoverDims}
            onAudibleCoverLoad={apply.setAudibleCoverDims}
          />
        )}
      </div>
    </div>
  );
}
