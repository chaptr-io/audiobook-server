import { BookOpen, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../../lib/api';
import { getInboxPreviewEbookPath, getInboxPreviewTrackPath } from '../../lib/inbox-helpers';
import { buildQuickMatchProviderOptions } from '../../lib/metadata-providers';
import type {
  AudibleBookMatch,
  AudibleMatchConfidence,
  AudibleRegion,
  AudibleSearchInfo,
  BatchJob,
  InboxStagedItem,
  QuickMatchProvider,
} from '../../types/api';
import {
  AudioIdentifyPanel,
  buildAudioSearchParams,
  type SelectedAudioMetadata,
} from '../shared/AudioIdentifyPanel';
import { showFeedbackSonnerToast } from '../ui/AppToaster';
import { Modal } from '../ui/Modal';
import { InboxAudioPreviewControls } from './InboxAudioPreviewControls';
import {
  buildInitialDraft,
  buildManualMatchFieldPreviews,
  buildStagedMatchPayload,
  getDefaultInboxSelectedFields,
  type InboxManualMatchFieldKey,
  type ManualMatchFieldPreview,
  type StagedInboxMatch,
  type StagedMatchDraft,
} from './inbox-manual-match-helpers';
import { InboxManualMatchDiffPane } from './InboxManualMatchDiffPane';
import {
  InboxManualMatchResults,
  InboxManualMatchSearchFields,
} from './InboxManualMatchSearchPane';

export type { InboxManualMatchFieldKey };

export interface InboxManualMatchModalProps {
  matchingItem: InboxStagedItem;
  matchProvider: QuickMatchProvider;
  matchRegion?: AudibleRegion;
  matchMediaType?: 'audiobook' | 'ebook';
  providerOptions?: Array<{ value: QuickMatchProvider; label: string }>;
  matchQueryTitle: string;
  matchQueryAuthor: string;
  matchQueryNarrator?: string;
  matchQueryPublisher?: string;
  matchQuerySeries?: string;
  matchQuerySeriesIndex?: string;
  matchQueryAsin: string;
  matchSearching: boolean;
  matchHasSearched?: boolean;
  matchSearchError: string | null;
  matchResults: AudibleBookMatch[];
  matchConfidences?: Record<string, AudibleMatchConfidence>;
  matchSearchInfo?: AudibleSearchInfo | null;
  onProviderChange: (val: QuickMatchProvider) => void;
  onRegionChange?: (val: AudibleRegion) => void;
  onMediaTypeChange?: (val: 'audiobook' | 'ebook') => void;
  onTitleChange: (val: string) => void;
  onAuthorChange: (val: string) => void;
  onNarratorChange?: (val: string) => void;
  onPublisherChange?: (val: string) => void;
  onSeriesChange?: (val: string) => void;
  onSeriesIndexChange?: (val: string) => void;
  onAsinChange: (val: string) => void;
  onSearch: (overrides?: {
    title?: string;
    author?: string;
    narrator?: string;
    publisher?: string;
    series?: string;
    seriesIndex?: string;
    asin?: string;
  }) => void;
  onApplyMatch: (cand: AudibleBookMatch, selectedFields?: Set<InboxManualMatchFieldKey>) => void;
  onApplyAudioCredits?: (selection: SelectedAudioMetadata) => void;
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
  onOpenEbookPreview?: () => void;
  onClose: () => void;
}

export function InboxManualMatchModal({
  matchingItem,
  matchProvider,
  matchRegion = 'us',
  matchMediaType,
  providerOptions: providerOptionsProp,
  matchQueryTitle,
  matchQueryAuthor,
  matchQueryNarrator = '',
  matchQueryPublisher,
  matchQuerySeries,
  matchQuerySeriesIndex,
  matchQueryAsin,
  matchSearching,
  matchHasSearched = true,
  matchSearchError,
  matchResults,
  matchConfidences = {},
  matchSearchInfo = null,
  onProviderChange,
  onRegionChange,
  onMediaTypeChange,
  onTitleChange,
  onAuthorChange,
  onNarratorChange,
  onPublisherChange,
  onSeriesChange,
  onSeriesIndexChange,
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
  onOpenEbookPreview,
  onClose,
}: InboxManualMatchModalProps) {
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const selectedMatchPanelRef = useRef<HTMLDivElement | null>(null);
  const [selectionScrollSeq, setSelectionScrollSeq] = useState(0);
  const [localSeriesInput, setLocalSeriesInput] = useState(matchingItem.series ?? '');
  const [localSeriesIndexInput, setLocalSeriesIndexInput] = useState(
    matchingItem.seriesIndex ?? ''
  );
  const [localPublisherInput, setLocalPublisherInput] = useState(matchingItem.publisher ?? '');
  const [selectedMatch, setSelectedMatch] = useState<StagedInboxMatch | null>(null);
  const [stagedDraft, setStagedDraft] = useState<StagedMatchDraft | null>(null);
  const [selectedFields, setSelectedFields] = useState<Set<InboxManualMatchFieldKey>>(
    () => new Set()
  );
  const [searchFieldsExpanded, setSearchFieldsExpanded] = useState(true);
  const wasSearchingRef = useRef(false);

  // Clear staged selection whenever a new search starts or provider/region/mediaType changes
  useEffect(() => {
    setSelectedMatch(null);
    setStagedDraft(null);
  }, [matchProvider, matchRegion, matchMediaType]);

  useEffect(() => {
    if (matchSearching) {
      setSelectedMatch(null);
      setStagedDraft(null);
    }
  }, [matchSearching]);

  const seriesInput = matchQuerySeries !== undefined ? matchQuerySeries : localSeriesInput;
  const setSeriesInput = (val: string) => {
    if (onSeriesChange) onSeriesChange(val);
    else setLocalSeriesInput(val);
  };
  const seriesIndexInput =
    matchQuerySeriesIndex !== undefined ? matchQuerySeriesIndex : localSeriesIndexInput;
  const setSeriesIndexInput = (val: string) => {
    if (onSeriesIndexChange) onSeriesIndexChange(val);
    else setLocalSeriesIndexInput(val);
  };
  const publisherInput =
    matchQueryPublisher !== undefined ? matchQueryPublisher : localPublisherInput;
  const setPublisherValue = (val: string) => {
    if (onPublisherChange) onPublisherChange(val);
    else setLocalPublisherInput(val);
  };

  useEffect(() => {
    setLocalSeriesInput(matchingItem.series ?? '');
    setLocalSeriesIndexInput(matchingItem.seriesIndex ?? '');
    setLocalPublisherInput(matchingItem.publisher ?? '');
    setSelectedMatch(null);
    setStagedDraft(null);
    setSelectedFields(new Set());
    setSearchFieldsExpanded(true);
    wasSearchingRef.current = false;
  }, [matchingItem.id, matchingItem.series, matchingItem.seriesIndex, matchingItem.publisher]);

  useEffect(() => {
    if (wasSearchingRef.current && !matchSearching && matchHasSearched && !matchSearchError) {
      setSearchFieldsExpanded(false);
    }
    wasSearchingRef.current = matchSearching;
  }, [matchSearching, matchHasSearched, matchSearchError]);

  const fieldPreviews = useMemo<ManualMatchFieldPreview[]>(() => {
    if (!selectedMatch || !stagedDraft) return [];
    return buildManualMatchFieldPreviews(matchingItem, selectedMatch.match, stagedDraft);
  }, [matchingItem, selectedMatch, stagedDraft]);

  const activeSelectedCount = useMemo(
    () => fieldPreviews.filter((f) => selectedFields.has(f.key)).length,
    [fieldPreviews, selectedFields]
  );

  const changedFieldCount = useMemo(
    () => fieldPreviews.filter((f) => f.differs).length,
    [fieldPreviews]
  );

  useEffect(() => {
    if (!selectedMatch) return;
    const container = scrollContainerRef.current;
    const panel = selectedMatchPanelRef.current;
    if (!container || !panel) return;
    const containerRect = container.getBoundingClientRect();
    const panelRect = panel.getBoundingClientRect();
    const targetTop = Math.max(0, container.scrollTop + (panelRect.top - containerRect.top) - 12);
    if (typeof container.scrollTo === 'function') {
      container.scrollTo({ top: targetTop, behavior: 'smooth' });
    } else {
      container.scrollTop = targetTop;
    }
  }, [selectedMatch, selectionScrollSeq]);

  const updateDraftField = <K extends keyof StagedMatchDraft>(
    draftKey: K,
    fieldKey: InboxManualMatchFieldKey,
    value: StagedMatchDraft[K]
  ) => {
    setStagedDraft((prev) => (prev ? { ...prev, [draftKey]: value } : prev));
    setSelectedFields((prev) => {
      if (prev.has(fieldKey)) return prev;
      const next = new Set(prev);
      next.add(fieldKey);
      return next;
    });
  };

  const toggleSelectedField = (key: InboxManualMatchFieldKey) => {
    setSelectedFields((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const handleToggleAllFields = () => {
    if (activeSelectedCount === fieldPreviews.length) {
      setSelectedFields(new Set());
    } else {
      setSelectedFields(new Set(fieldPreviews.map((f) => f.key)));
    }
  };

  const handleSelectCandidate = (cand: AudibleBookMatch, key: string, sourceLabel: string) => {
    const { draft, initialDescription } = buildInitialDraft(cand);
    const initialPreviews = buildManualMatchFieldPreviews(matchingItem, cand, draft);
    setSelectedMatch({ key, match: cand, sourceLabel, initialDescription });
    setStagedDraft(draft);
    setSelectedFields(getDefaultInboxSelectedFields(cand, initialPreviews));
    setSelectionScrollSeq((seq) => seq + 1);
  };

  const handleCancelSelectedMatch = () => {
    setSelectedMatch(null);
    setStagedDraft(null);
    setSelectedFields(new Set());
  };

  const handleApplySelectedAudio = (selection: SelectedAudioMetadata) => {
    if (!onApplyAudioCredits || selection.fields.length === 0) return;
    if (selection.title !== undefined) onTitleChange(selection.title);
    if (selection.authors !== undefined) onAuthorChange(selection.authors.join(', '));
    if (selection.narrators !== undefined) onNarratorChange?.(selection.narrators.join(', '));
    if (selection.series !== undefined) {
      setSeriesInput(selection.series.name);
      setSeriesIndexInput(selection.series.sequence ?? '');
    }
    if (selection.publisher !== undefined) setPublisherValue(selection.publisher);
    onApplyAudioCredits(selection);
    const count = selection.fields.length;
    showFeedbackSonnerToast({
      title: `Applied ${count} detected ${count === 1 ? 'field' : 'fields'} to item metadata`,
      tone: 'success',
    });
    onClose();
  };

  const handleSaveSelectedMatch = () => {
    if (!selectedMatch || !stagedDraft) return;
    onApplyMatch(
      buildStagedMatchPayload(selectedMatch.match, stagedDraft, selectedMatch.initialDescription),
      new Set(selectedFields)
    );
  };

  const isEbookOnly = matchingItem.mediaKind === 'ebook';
  const isCombo = !isEbookOnly && Boolean(matchingItem.ebook);
  const effectiveMediaType: 'audiobook' | 'ebook' = isEbookOnly
    ? 'ebook'
    : (matchMediaType ?? 'audiobook');
  const isEbookMode = effectiveMediaType === 'ebook';
  const hasAudioTracks =
    !isEbookOnly && (!Array.isArray(matchingItem.tracks) || matchingItem.tracks.length > 0);
  const providerOptions =
    providerOptionsProp ??
    buildQuickMatchProviderOptions(undefined, {
      mediaType: effectiveMediaType,
    });
  const activeProviderLabel =
    providerOptions.find((opt) => opt.value === matchProvider)?.label ?? 'Auto';

  const hasPreviewTrack = Boolean(getInboxPreviewTrackPath(matchingItem));
  const hasPreviewEbook = Boolean(getInboxPreviewEbookPath(matchingItem));
  const showAudioPreview = Boolean(onTogglePreview && hasPreviewTrack);
  const showEbookPreview = Boolean(onOpenEbookPreview && hasPreviewEbook);
  const previewDisplayTitle = matchingItem.title.trim() || matchingItem.sourceRelativePath;
  const searchSummary = [
    matchQueryTitle.trim(),
    matchQueryAuthor.trim(),
    !isEbookMode ? matchQueryNarrator.trim() : '',
    matchQueryAsin.trim(),
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <Modal
      onClose={onClose}
      ariaLabel="Match Book Metadata"
      backdropClassName="animate-backdrop-in"
      panelClassName="animate-modal-in max-w-3xl rounded-2xl border border-stone-800 bg-stone-900 theme-modal-shadow"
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
        {(showAudioPreview || showEbookPreview) && (
          <div className="order-3 flex w-full flex-wrap items-center gap-2 sm:order-2 sm:w-auto">
            {showAudioPreview && onTogglePreview && (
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
            )}
            {showEbookPreview && onOpenEbookPreview && (
              <button
                type="button"
                onClick={onOpenEbookPreview}
                title="Preview ebook"
                aria-label={`Read preview of ${previewDisplayTitle}`}
                className="inline-flex items-center gap-1 rounded-lg border border-stone-700 bg-stone-950 px-2.5 py-1 text-[11px] font-medium whitespace-nowrap text-stone-200 transition hover:bg-stone-800 sm:gap-1.5 sm:px-3 sm:text-xs"
              >
                <BookOpen className="h-3 w-3 text-amber-400 sm:h-3.5 sm:w-3.5" />
                <span>Read</span>
              </button>
            )}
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
            const hasAnyQuery = Boolean(
              matchQueryTitle.trim() ||
              matchQueryAuthor.trim() ||
              matchQueryNarrator.trim() ||
              matchQueryAsin.trim() ||
              seriesInput.trim() ||
              publisherInput.trim()
            );
            if (!hasAnyQuery) return;
            setSearchFieldsExpanded(false);
            onSearch({
              series: seriesInput,
              seriesIndex: seriesIndexInput,
              publisher: publisherInput,
            });
          }}
          className="grid grid-cols-1 gap-2.5 border-b border-stone-800 bg-stone-950/60 p-4 sm:grid-cols-12"
        >
          <InboxManualMatchSearchFields
            isCombo={isCombo}
            isEbookMode={isEbookMode}
            searchFieldsExpanded={searchFieldsExpanded}
            searchSummary={searchSummary}
            matchProvider={matchProvider}
            matchRegion={matchRegion}
            providerOptions={providerOptions}
            matchQueryTitle={matchQueryTitle}
            matchQueryAuthor={matchQueryAuthor}
            matchQueryNarrator={matchQueryNarrator}
            seriesInput={seriesInput}
            seriesIndexInput={seriesIndexInput}
            publisherInput={publisherInput}
            matchQueryAsin={matchQueryAsin}
            matchSearching={matchSearching}
            onMediaTypeChange={onMediaTypeChange}
            onToggleExpanded={() => setSearchFieldsExpanded((prev) => !prev)}
            onProviderChange={onProviderChange}
            onRegionChange={onRegionChange}
            onTitleChange={onTitleChange}
            onAuthorChange={onAuthorChange}
            onNarratorChange={onNarratorChange}
            onSeriesChange={setSeriesInput}
            onSeriesIndexChange={setSeriesIndexInput}
            onPublisherChange={setPublisherValue}
            onAsinChange={onAsinChange}
          />
          {selectedMatch && stagedDraft && (
            <InboxManualMatchDiffPane
              panelRef={selectedMatchPanelRef}
              selectedMatch={selectedMatch}
              stagedDraft={stagedDraft}
              hasLocalCover={matchingItem.hasLocalCover}
              fieldPreviews={fieldPreviews}
              selectedFields={selectedFields}
              activeSelectedCount={activeSelectedCount}
              changedFieldCount={changedFieldCount}
              onToggleField={toggleSelectedField}
              onToggleAllFields={handleToggleAllFields}
              onUpdateDraftField={updateDraftField}
              onCancel={handleCancelSelectedMatch}
              onSave={handleSaveSelectedMatch}
            />
          )}
        </form>

        {!isEbookMode && hasAudioTracks && (
          <div className="border-b border-stone-800 bg-stone-950/40 px-4 py-2.5">
            <AudioIdentifyPanel
              initialTranscript={matchingItem.audioTranscript}
              currentMetadata={{
                title: matchingItem.title,
                authors: matchingItem.authors,
                narrators: matchingItem.narrators,
                series: matchingItem.series ?? null,
                seriesIndex: matchingItem.seriesIndex ?? null,
                publisher: matchingItem.publisher ?? null,
                publishedYear: matchingItem.publishedYear ?? null,
                dramatized: matchingItem.dramatized ?? false,
                abridged: matchingItem.abridged ?? false,
              }}
              disabled={matchSearching}
              onApplySelected={onApplyAudioCredits ? handleApplySelectedAudio : undefined}
              onResultChange={(res) => {
                if (res?.transcript?.trim()) {
                  onAudioTranscriptDetected?.(res.transcript.trim());
                }
              }}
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
                const params = buildAudioSearchParams(detected);
                onTitleChange(params.title);
                onAuthorChange(params.author);
                onNarratorChange?.(params.narrator);
                setSeriesInput(params.series);
                setSeriesIndexInput(params.seriesIndex);
                setPublisherValue(params.publisher);
                onAsinChange('');
                setSearchFieldsExpanded(false);
                onSearch({
                  title: params.title,
                  author: params.author,
                  narrator: params.narrator,
                  publisher: params.publisher,
                  series: params.series,
                  seriesIndex: params.seriesIndex,
                  asin: '',
                });
              }}
            />
          </div>
        )}

        <InboxManualMatchResults
          itemId={matchingItem.id}
          activeProviderLabel={activeProviderLabel}
          matchSearching={matchSearching}
          matchHasSearched={matchHasSearched}
          matchSearchError={matchSearchError}
          matchResults={matchResults}
          matchConfidences={matchConfidences}
          matchSearchInfo={matchSearchInfo}
          selectedMatchKey={selectedMatch?.key ?? null}
          onSelectCandidate={handleSelectCandidate}
          onPreviewCover={onPreviewCover}
        />
      </div>
    </Modal>
  );
}
