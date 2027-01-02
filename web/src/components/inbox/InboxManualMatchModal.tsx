import {
  BookOpen,
  Check,
  ChevronDown,
  ChevronRight,
  Headphones,
  Loader2,
  Maximize2,
  Search,
  X,
} from 'lucide-react';
import {
  type TextareaHTMLAttributes,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { showFeedbackSonnerToast } from '../ui/AppToaster';
import { api } from '../../lib/api';
import { buildRemoteCoverThumbUrl } from '../../lib/cover-url';
import { formatDuration } from '../../lib/format';
import {
  AUDIBLE_REGION_LABELS,
  getInboxPreviewEbookPath,
  getInboxPreviewTrackPath,
} from '../../lib/inbox-helpers';
import { formatMatchSourceLabel } from '../../lib/match-sources';
import {
  buildQuickMatchProviderOptions,
  providerSupportsRegion,
} from '../../lib/metadata-providers';
import { QUICK_MATCH_FIELD_OPTIONS } from '../../lib/quick-match-fields';
import type {
  AudibleBookMatch,
  AudibleMatchConfidence,
  AudibleRegion,
  AudibleSearchInfo,
  BatchJob,
  InboxStagedItem,
  QuickMatchOverwriteField,
  QuickMatchProvider,
} from '../../types/api';
import {
  AudioIdentifyPanel,
  buildAudioSearchParams,
  type SelectedAudioMetadata,
} from '../shared/AudioIdentifyPanel';
import { MatchSourceBadge } from '../shared/MatchSourceBadge';
import { ProviderSearchRequestsPanel } from '../shared/ProviderSearchRequestsPanel';
import { ClearableInput } from '../ui/ClearableInput';
import { Modal } from '../ui/Modal';
import { ExpandableRichText } from '../ui/RichText';
import { Select } from '../ui/Select';
import { InboxAudioPreviewControls } from './InboxAudioPreviewControls';

export type InboxManualMatchFieldKey = QuickMatchOverwriteField | 'cover';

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

interface StagedMatchDraft {
  title: string;
  subtitle: string;
  authors: string;
  narrators: string;
  series: string;
  seriesIndex: string;
  publisher: string;
  published: string;
  genres: string;
  tags: string;
  language: string;
  asin: string;
  isbn: string;
  description: string;
  explicit: boolean;
  abridged: boolean;
  dramatized: boolean;
}

interface StagedInboxMatch {
  key: string;
  match: AudibleBookMatch;
  sourceLabel: string;
  initialDescription: string;
}

function buildInitialDraft(cand: AudibleBookMatch): {
  draft: StagedMatchDraft;
  initialDescription: string;
} {
  const initialDescription = stripHtmlToText(cand.description);
  return {
    initialDescription,
    draft: {
      title: cand.title.trim(),
      subtitle: (cand.subtitle ?? '').trim(),
      authors: cand.authors.join(', '),
      narrators: cand.narrators.join(', '),
      series: (cand.seriesList[0]?.name ?? '').trim(),
      seriesIndex: (cand.seriesList[0]?.sequence ?? '').trim(),
      publisher: (cand.publisher ?? '').trim(),
      published:
        cand.publishedDate?.trim() || (cand.publishedYear ? String(cand.publishedYear) : ''),
      genres: cand.genres.join(', '),
      tags: cand.tags.join(', '),
      language: (cand.language ?? '').trim(),
      asin: (cand.asin ?? '').trim(),
      isbn: (cand.isbn ?? '').trim(),
      description: initialDescription,
      explicit: Boolean(cand.explicit),
      abridged: Boolean(cand.abridged),
      dramatized: Boolean(cand.dramatized),
    },
  };
}

function splitCommaList(value: string): string[] {
  return value
    .split(/[,;]+/)
    .map((entry) => entry.trim())
    .filter(Boolean);
}

function AutoResizeTextarea({
  value,
  className,
  ...props
}: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  const ref = useRef<HTMLTextAreaElement | null>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    if (el.scrollHeight > 0) {
      el.style.height = `${el.scrollHeight}px`;
    }
  }, [value]);

  return (
    <textarea
      ref={ref}
      name={props.name ?? 'match-textarea'}
      value={value}
      className={className}
      {...props}
    />
  );
}

interface ManualMatchFieldPreview {
  key: InboxManualMatchFieldKey;
  label: string;
  current: string;
  incoming: string;
  differs: boolean;
  mono?: boolean;
  multiline?: boolean;
}

function normalizeFieldCompare(value: string): string {
  return value.trim().replace(/\s+/g, ' ').toLowerCase();
}

function stripHtmlToText(value: string | null | undefined): string {
  return (
    value
      ?.replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim() ?? ''
  );
}

function formatSeriesSummary(
  name: string | null | undefined,
  idx: string | null | undefined
): string {
  const s = (name ?? '').trim();
  if (!s) return '';
  const n = (idx ?? '').trim();
  return n ? `${s} #${n}` : s;
}

function buildManualMatchFieldPreviews(
  item: InboxStagedItem,
  cand: AudibleBookMatch,
  draft: StagedMatchDraft
): ManualMatchFieldPreview[] {
  const rows: ManualMatchFieldPreview[] = [];

  const titleVal = draft.title.trim();
  const subtitleVal = draft.subtitle.trim();
  const authorsVal = draft.authors.trim();
  const narratorsVal = draft.narrators.trim();
  const seriesVal = formatSeriesSummary(draft.series, draft.seriesIndex);
  const publisherVal = draft.publisher.trim();
  const publishedVal = draft.published.trim();
  const genresVal = draft.genres.trim();
  const tagsVal = draft.tags.trim();
  const languageVal = draft.language.trim();
  const asinVal = draft.asin.trim();
  const isbnVal = draft.isbn.trim();
  const descriptionVal = draft.description.trim();

  const pushIf = (
    key: InboxManualMatchFieldKey,
    label: string,
    include: boolean,
    current: string,
    incoming: string,
    opts?: { mono?: boolean; multiline?: boolean }
  ) => {
    if (!include) return;
    const trimmedCurrent = current.trim();
    const trimmedIncoming = incoming.trim();
    rows.push({
      key,
      label,
      current: trimmedCurrent,
      incoming: trimmedIncoming,
      differs: normalizeFieldCompare(trimmedCurrent) !== normalizeFieldCompare(trimmedIncoming),
      mono: opts?.mono,
      multiline: opts?.multiline,
    });
  };

  for (const opt of QUICK_MATCH_FIELD_OPTIONS) {
    switch (opt.key) {
      case 'title':
        pushIf('title', opt.label, Boolean(cand.title.trim() || titleVal), item.title, titleVal);
        break;
      case 'subtitle':
        pushIf(
          'subtitle',
          opt.label,
          Boolean(cand.subtitle?.trim() || item.subtitle?.trim() || subtitleVal),
          item.subtitle ?? '',
          subtitleVal
        );
        break;
      case 'authors':
        pushIf(
          'authors',
          opt.label,
          Boolean(cand.authors.length > 0 || authorsVal),
          (item.authors ?? []).join(', '),
          authorsVal
        );
        break;
      case 'narrators':
        pushIf(
          'narrators',
          opt.label,
          Boolean(cand.narrators.length > 0 || narratorsVal),
          (item.narrators ?? []).join(', '),
          narratorsVal
        );
        break;
      case 'series':
        pushIf(
          'series',
          opt.label,
          Boolean(cand.seriesList[0]?.name || seriesVal || item.series?.trim()),
          formatSeriesSummary(item.series, item.seriesIndex),
          seriesVal
        );
        break;
      case 'publisher':
        pushIf(
          'publisher',
          opt.label,
          Boolean(cand.publisher?.trim() || publisherVal),
          item.publisher ?? '',
          publisherVal
        );
        break;
      case 'published':
        pushIf(
          'published',
          opt.label,
          Boolean(cand.publishedDate?.trim() || cand.publishedYear || publishedVal),
          item.publishedDate?.trim() || (item.publishedYear ? String(item.publishedYear) : ''),
          publishedVal
        );
        break;
      case 'genres':
        pushIf(
          'genres',
          opt.label,
          Boolean(cand.genres.length > 0 || genresVal),
          (item.genres ?? []).join(', '),
          genresVal
        );
        break;
      case 'tags':
        pushIf(
          'tags',
          opt.label,
          Boolean(cand.tags.length > 0 || tagsVal),
          (item.tags ?? []).join(', '),
          tagsVal
        );
        break;
      case 'language':
        pushIf(
          'language',
          opt.label,
          Boolean(cand.language?.trim() || languageVal),
          item.language ?? '',
          languageVal
        );
        break;
      case 'asin':
        pushIf('asin', opt.label, Boolean(cand.asin?.trim() || asinVal), item.asin ?? '', asinVal, {
          mono: true,
        });
        break;
      case 'isbn':
        pushIf('isbn', opt.label, Boolean(cand.isbn?.trim() || isbnVal), item.isbn ?? '', isbnVal, {
          mono: true,
        });
        break;
      case 'explicit':
        pushIf(
          'explicit',
          opt.label,
          Boolean(cand.explicit) !== Boolean(item.explicit) ||
            draft.explicit !== Boolean(item.explicit),
          item.explicit ? 'Yes' : 'No',
          draft.explicit ? 'Yes' : 'No'
        );
        break;
      case 'abridged':
        pushIf(
          'abridged',
          opt.label,
          Boolean(cand.abridged) !== Boolean(item.abridged) ||
            draft.abridged !== Boolean(item.abridged),
          item.abridged ? 'Yes' : 'No',
          draft.abridged ? 'Yes' : 'No'
        );
        break;
      case 'dramatized':
        pushIf(
          'dramatized',
          opt.label,
          Boolean(cand.dramatized) !== Boolean(item.dramatized) ||
            draft.dramatized !== Boolean(item.dramatized),
          item.dramatized ? 'Yes' : 'No',
          draft.dramatized ? 'Yes' : 'No'
        );
        break;
      case 'description':
        pushIf(
          'description',
          opt.label,
          Boolean(cand.description?.trim() || descriptionVal),
          stripHtmlToText(item.description),
          descriptionVal,
          { multiline: true }
        );
        break;
    }
  }

  if (cand.coverUrl?.trim()) {
    pushIf('cover', 'Cover', true, item.coverUrl ?? '', cand.coverUrl);
  }

  return rows;
}

function getCandidateKey(cand: AudibleBookMatch, idx: number): string {
  return `${cand.source ?? 'audible'}:${cand.asin || cand.externalId || cand.isbn || cand.title}:${idx}`;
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
    if (onSeriesChange) {
      onSeriesChange(val);
    } else {
      setLocalSeriesInput(val);
    }
  };
  const seriesIndexInput =
    matchQuerySeriesIndex !== undefined ? matchQuerySeriesIndex : localSeriesIndexInput;
  const setSeriesIndexInput = (val: string) => {
    if (onSeriesIndexChange) {
      onSeriesIndexChange(val);
    } else {
      setLocalSeriesIndexInput(val);
    }
  };
  const publisherInput =
    matchQueryPublisher !== undefined ? matchQueryPublisher : localPublisherInput;
  const setPublisherValue = (val: string) => {
    if (onPublisherChange) {
      onPublisherChange(val);
    } else {
      setLocalPublisherInput(val);
    }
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

  const activeSelectedCount = useMemo(
    () => fieldPreviews.filter((f) => selectedFields.has(f.key)).length,
    [fieldPreviews, selectedFields]
  );

  const changedFieldCount = useMemo(
    () => fieldPreviews.filter((f) => f.differs).length,
    [fieldPreviews]
  );

  const toggleSelectedField = (key: InboxManualMatchFieldKey) => {
    setSelectedFields((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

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

  const handleSelectCandidate = (cand: AudibleBookMatch, key: string, sourceLabel: string) => {
    const { draft, initialDescription } = buildInitialDraft(cand);
    const initialPreviews = buildManualMatchFieldPreviews(matchingItem, cand, draft);
    setSelectedMatch({ key, match: cand, sourceLabel, initialDescription });
    setStagedDraft(draft);
    setSelectedFields(
      new Set(
        initialPreviews
          .filter((f) => {
            if (!f.differs) return false;
            if (f.key === 'explicit' || f.key === 'abridged' || f.key === 'dramatized') {
              return cand[f.key] !== null && cand[f.key] !== undefined;
            }
            return Boolean(f.incoming);
          })
          .map((f) => f.key)
      )
    );
    setSelectionScrollSeq((seq) => seq + 1);
  };

  const handleCancelSelectedMatch = () => {
    setSelectedMatch(null);
    setStagedDraft(null);
    setSelectedFields(new Set());
  };

  const handleApplySelectedAudio = (selection: SelectedAudioMetadata) => {
    if (!onApplyAudioCredits || selection.fields.length === 0) return;
    if (selection.title !== undefined) {
      onTitleChange(selection.title);
    }
    if (selection.authors !== undefined) {
      onAuthorChange(selection.authors.join(', '));
    }
    if (selection.narrators !== undefined) {
      onNarratorChange?.(selection.narrators.join(', '));
    }
    if (selection.series !== undefined) {
      setSeriesInput(selection.series.name);
      setSeriesIndexInput(selection.series.sequence ?? '');
    }
    if (selection.publisher !== undefined) {
      setPublisherValue(selection.publisher);
    }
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
    const base = selectedMatch.match;
    const trimmedSeries = stagedDraft.series.trim();
    const trimmedSeriesIndex = stagedDraft.seriesIndex.trim();
    const nextSeriesList = trimmedSeries
      ? [{ name: trimmedSeries, sequence: trimmedSeriesIndex || null }, ...base.seriesList.slice(1)]
      : [];
    const trimmedPublished = stagedDraft.published.trim();
    const initialPublished = (
      base.publishedDate?.trim() || (base.publishedYear ? String(base.publishedYear) : '')
    ).trim();
    const publishedEdited = trimmedPublished !== initialPublished;
    let publishedYear: number | null;
    let publishedDate: string | null;
    if (!publishedEdited) {
      publishedYear = base.publishedYear ?? null;
      const isoPrefix = base.publishedDate?.trim().match(/^(\d{4}-\d{2}(?:-\d{2})?)/);
      publishedDate = isoPrefix ? isoPrefix[1]! : base.publishedDate?.trim() || null;
    } else if (!trimmedPublished) {
      publishedYear = null;
      publishedDate = null;
    } else {
      const isoMatch = trimmedPublished.match(/^(\d{4}-\d{2}(?:-\d{2})?)/);
      const yearMatch = trimmedPublished.match(/\b(\d{4})\b/);
      publishedYear = yearMatch ? Number(yearMatch[1]) : null;
      publishedDate = isoMatch ? isoMatch[1]! : null;
    }
    const descriptionEdited = stagedDraft.description !== selectedMatch.initialDescription;

    onApplyMatch(
      {
        ...base,
        title: stagedDraft.title.trim() || base.title,
        subtitle: stagedDraft.subtitle.trim() || null,
        authors: splitCommaList(stagedDraft.authors),
        narrators: splitCommaList(stagedDraft.narrators),
        seriesList: nextSeriesList,
        publisher: stagedDraft.publisher.trim() || null,
        publishedYear,
        publishedDate,
        genres: splitCommaList(stagedDraft.genres),
        tags: splitCommaList(stagedDraft.tags),
        language: stagedDraft.language.trim() || null,
        asin: stagedDraft.asin.trim(),
        isbn: stagedDraft.isbn.trim() || null,
        description: descriptionEdited ? stagedDraft.description.trim() || null : base.description,
        explicit: stagedDraft.explicit,
        abridged: stagedDraft.abridged,
        dramatized: stagedDraft.dramatized,
      },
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
          {isCombo && onMediaTypeChange && (
            <div className="flex flex-wrap items-center justify-between gap-2 sm:col-span-12">
              <div
                role="group"
                aria-label="Match media type"
                className="inline-flex rounded-lg border border-stone-800 bg-stone-900 p-0.5"
              >
                <button
                  type="button"
                  aria-pressed={!isEbookMode}
                  onClick={() => {
                    if (isEbookMode) onMediaTypeChange('audiobook');
                  }}
                  className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition ${
                    !isEbookMode
                      ? 'bg-amber-500/15 text-amber-300 ring-1 ring-amber-500/35'
                      : 'text-stone-400 hover:text-stone-200'
                  }`}
                >
                  <Headphones className="h-3.5 w-3.5" />
                  Audiobook
                </button>
                <button
                  type="button"
                  aria-pressed={isEbookMode}
                  onClick={() => {
                    if (!isEbookMode) onMediaTypeChange('ebook');
                  }}
                  className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition ${
                    isEbookMode
                      ? 'bg-sky-500/15 text-sky-300 ring-1 ring-sky-500/35'
                      : 'text-stone-400 hover:text-stone-200'
                  }`}
                >
                  <BookOpen className="h-3.5 w-3.5" />
                  Ebook
                </button>
              </div>
              <span className="text-[11px] text-stone-400">
                {isEbookMode
                  ? 'Search ebook providers (cherry-pick cover, ISBN, or description)'
                  : 'Search audiobook providers (narrator, duration, Audible)'}
              </span>
            </div>
          )}
          <div className="sm:col-span-12">
            <button
              type="button"
              aria-expanded={searchFieldsExpanded}
              onClick={() => setSearchFieldsExpanded((prev) => !prev)}
              className="flex w-full items-center justify-between gap-2 rounded-lg border border-stone-800 bg-stone-900/70 px-3 py-1.5 text-left text-xs font-medium text-stone-200 transition hover:border-stone-700 hover:bg-stone-900"
            >
              <span className="flex min-w-0 items-center gap-1.5">
                {searchFieldsExpanded ? (
                  <ChevronDown className="h-3.5 w-3.5 shrink-0 text-stone-400" />
                ) : (
                  <ChevronRight className="h-3.5 w-3.5 shrink-0 text-stone-400" />
                )}
                <Search className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                <span className="shrink-0">Search Fields</span>
                {!searchFieldsExpanded && searchSummary && (
                  <span className="truncate font-normal text-stone-400">— {searchSummary}</span>
                )}
              </span>
              {!searchFieldsExpanded && matchSearching && (
                <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-amber-400" />
              )}
            </button>
          </div>
          {searchFieldsExpanded && (
            <>
              <div className={isEbookMode ? 'min-w-0 sm:col-span-12' : 'min-w-0 sm:col-span-7'}>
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
              {!isEbookMode && (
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
              )}
              <div className={isEbookMode ? 'min-w-0 sm:col-span-6' : 'min-w-0 sm:col-span-4'}>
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
              <div className={isEbookMode ? 'min-w-0 sm:col-span-6' : 'min-w-0 sm:col-span-4'}>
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
              {!isEbookMode && (
                <div className="min-w-0 sm:col-span-4">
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
              )}
              <div className="min-w-0 sm:col-span-3">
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
              <div className="min-w-0 sm:col-span-3">
                <ClearableInput
                  id="inbox-audible-search-publisher"
                  name="searchPublisher"
                  aria-label="Search publisher"
                  type="text"
                  clearSize="sm"
                  value={publisherInput}
                  onChange={(e) => setPublisherValue(e.target.value)}
                  onClear={() => setPublisherValue('')}
                  clearLabel="Clear publisher"
                  placeholder="Publisher"
                  className="w-full rounded-lg border border-stone-700 bg-stone-900 px-3 py-1.5 text-sm text-stone-100 placeholder-stone-500 focus:border-amber-500 focus:outline-none"
                />
              </div>
              <div className="min-w-0 sm:col-span-4 flex gap-2">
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
            </>
          )}
          {selectedMatch && (
            <div
              ref={selectedMatchPanelRef}
              data-testid="inbox-selected-match-panel"
              className="min-w-0 space-y-2.5 rounded-xl border border-amber-500/35 bg-amber-500/10 px-3 py-2.5 sm:col-span-12"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2.5">
                  {selectedMatch.match.coverUrl && (
                    <img
                      src={
                        buildRemoteCoverThumbUrl(selectedMatch.match.coverUrl, 120) ??
                        selectedMatch.match.coverUrl
                      }
                      alt=""
                      loading="lazy"
                      decoding="async"
                      className="h-8 w-8 shrink-0 rounded object-cover ring-1 ring-stone-700"
                    />
                  )}
                  <div className="min-w-0">
                    <p className="truncate text-xs font-medium text-amber-200">
                      Selected from {selectedMatch.sourceLabel}
                    </p>
                    <p className="text-[11px] text-stone-400">
                      Review or edit any New Staged values below, then save.
                    </p>
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <button
                    type="button"
                    onClick={handleCancelSelectedMatch}
                    className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-stone-700 bg-stone-900 px-3 py-1.5 text-xs font-medium text-stone-300 transition hover:border-stone-600 hover:bg-stone-800 hover:text-stone-100"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={changedFieldCount > 0 && activeSelectedCount === 0}
                    onClick={handleSaveSelectedMatch}
                    className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-emerald-500 px-3.5 py-1.5 text-xs font-semibold text-stone-950 hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <Check className="h-3.5 w-3.5" aria-hidden="true" />
                    Save
                  </button>
                </div>
              </div>
              {fieldPreviews.length > 0 && (
                <div className="border-t border-amber-500/20 pt-2">
                  <div className="mb-1.5 flex items-center justify-between gap-2 text-[11px]">
                    <span className="font-medium text-stone-300">
                      Fields to apply ({activeSelectedCount}/{fieldPreviews.length})
                      <span className="ml-1.5 text-[10px] font-normal text-stone-400">
                        {changedFieldCount > 0 ? `• ${changedFieldCount} changed` : '• No changes'}
                      </span>
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        if (activeSelectedCount === fieldPreviews.length) {
                          setSelectedFields(new Set());
                        } else {
                          setSelectedFields(new Set(fieldPreviews.map((f) => f.key)));
                        }
                      }}
                      className="text-amber-300 hover:text-amber-200 underline-offset-2 hover:underline"
                    >
                      {activeSelectedCount === fieldPreviews.length ? 'Uncheck all' : 'Check all'}
                    </button>
                  </div>
                  <div
                    className="overflow-hidden rounded-lg border border-stone-800/90 bg-stone-950/60"
                    data-testid="inbox-match-diff-list"
                  >
                    <div className="grid grid-cols-2 divide-x divide-stone-800/90 border-b border-stone-800/90 border-l-2 border-l-transparent bg-stone-950/90 text-[10px] font-semibold uppercase tracking-wider">
                      <span className="min-w-0 px-2.5 py-1.5 text-stone-400">Current Staged</span>
                      <span className="min-w-0 px-2.5 py-1.5 text-amber-300">New Staged</span>
                    </div>
                    <div className="divide-y divide-stone-800/70">
                      {fieldPreviews.map((field) => {
                        const checked = selectedFields.has(field.key);
                        const isCover = field.key === 'cover';
                        const beforeCoverSrc = isCover
                          ? (buildRemoteCoverThumbUrl(field.current, 160) ??
                            (field.current || null))
                          : null;
                        const afterCoverSrc = isCover
                          ? (buildRemoteCoverThumbUrl(field.incoming, 160) ??
                            (field.incoming || null))
                          : null;

                        return (
                          <div
                            key={field.key}
                            data-differs={field.differs ? 'true' : 'false'}
                            className={`border-l-2 text-[11px] transition ${
                              checked
                                ? field.differs
                                  ? 'border-l-amber-400 bg-amber-500/[0.06]'
                                  : 'border-l-transparent bg-stone-900/30'
                                : 'border-l-transparent bg-stone-950/40 opacity-55'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2 border-b border-stone-800/40 px-2.5 py-1.5">
                              <label
                                htmlFor={`inbox-match-field-${field.key}`}
                                className="flex min-w-0 cursor-pointer items-center gap-1.5 select-none"
                              >
                                <input
                                  id={`inbox-match-field-${field.key}`}
                                  name={`inboxMatchField.${field.key}`}
                                  type="checkbox"
                                  checked={checked}
                                  onChange={() => toggleSelectedField(field.key)}
                                  aria-label={`Apply ${field.label}`}
                                  className="h-3.5 w-3.5 shrink-0 accent-amber-500"
                                />
                                <span
                                  className={`truncate font-medium ${
                                    checked
                                      ? field.differs
                                        ? 'text-stone-100'
                                        : 'text-stone-300'
                                      : 'text-stone-500'
                                  }`}
                                >
                                  {field.label}
                                </span>
                              </label>
                              <span
                                className={`shrink-0 rounded-full px-1.5 py-0.5 text-[10px] leading-none ${
                                  field.differs
                                    ? 'bg-amber-500/20 font-semibold text-amber-300 ring-1 ring-amber-500/35'
                                    : 'bg-stone-800/80 font-medium text-stone-400'
                                }`}
                              >
                                {field.differs ? 'Changed' : 'Same'}
                              </span>
                            </div>

                            <div className="grid grid-cols-2 divide-x divide-stone-800/70">
                              <div
                                className={`min-w-0 px-2.5 py-1.5 ${
                                  field.mono ? 'font-mono text-[10px]' : ''
                                } text-stone-400`}
                              >
                                {isCover ? (
                                  beforeCoverSrc ? (
                                    <img
                                      src={beforeCoverSrc}
                                      alt="Before cover"
                                      loading="lazy"
                                      decoding="async"
                                      className="h-12 w-12 rounded border border-stone-700/80 bg-stone-900 object-cover"
                                    />
                                  ) : (
                                    <div className="flex h-12 w-12 items-center justify-center rounded border border-stone-800 bg-stone-900/80 px-1 text-center text-[9px] leading-tight text-stone-500">
                                      {matchingItem.hasLocalCover ? 'Local cover' : 'No cover'}
                                    </div>
                                  )
                                ) : field.current ? (
                                  <span
                                    className={`block break-words ${
                                      field.multiline ? 'whitespace-pre-wrap leading-relaxed' : ''
                                    }`}
                                    title={field.current}
                                  >
                                    {field.current}
                                  </span>
                                ) : (
                                  <span className="text-stone-600">—</span>
                                )}
                              </div>

                              <div
                                className={`flex min-w-0 flex-col ${
                                  checked && !isCover ? 'px-2 py-1' : 'px-2.5 py-1.5'
                                } ${field.mono ? 'font-mono text-[10px]' : ''}`}
                              >
                                {isCover ? (
                                  afterCoverSrc ? (
                                    <img
                                      src={afterCoverSrc}
                                      alt="After cover"
                                      loading="lazy"
                                      decoding="async"
                                      className={`h-12 w-12 rounded border object-cover ${
                                        checked
                                          ? 'border-amber-500/40 bg-stone-900'
                                          : 'border-stone-800 bg-stone-900 opacity-50'
                                      }`}
                                    />
                                  ) : (
                                    <span className="text-stone-600">—</span>
                                  )
                                ) : !checked ? (
                                  field.incoming ? (
                                    <span
                                      className={`block break-words text-stone-500 ${
                                        field.multiline ? 'whitespace-pre-wrap leading-relaxed' : ''
                                      }`}
                                      title={field.incoming}
                                    >
                                      {field.incoming}
                                    </span>
                                  ) : (
                                    <span className="text-stone-600">—</span>
                                  )
                                ) : stagedDraft && field.key === 'series' ? (
                                  <div className="flex items-center gap-1">
                                    <input
                                      id="inbox-match-draft-series"
                                      name="matchDraftSeries"
                                      type="text"
                                      aria-label="New Series"
                                      value={stagedDraft.series}
                                      onChange={(e) =>
                                        updateDraftField('series', 'series', e.target.value)
                                      }
                                      placeholder="Series"
                                      className="min-w-0 flex-1 rounded border border-stone-800 bg-stone-900/80 px-1.5 py-0.5 text-[11px] text-stone-100 focus:border-amber-500 focus:outline-none"
                                    />
                                    <input
                                      id="inbox-match-draft-series-index"
                                      name="matchDraftSeriesIndex"
                                      type="text"
                                      aria-label="New Series number"
                                      value={stagedDraft.seriesIndex}
                                      onChange={(e) =>
                                        updateDraftField('seriesIndex', 'series', e.target.value)
                                      }
                                      placeholder="#"
                                      className="w-12 shrink-0 rounded border border-stone-800 bg-stone-900/80 px-1.5 py-0.5 text-[11px] text-stone-100 focus:border-amber-500 focus:outline-none"
                                    />
                                  </div>
                                ) : stagedDraft &&
                                  (field.key === 'explicit' ||
                                    field.key === 'abridged' ||
                                    field.key === 'dramatized') ? (
                                  <button
                                    type="button"
                                    aria-label={`New ${field.label}`}
                                    onClick={() =>
                                      updateDraftField(
                                        field.key as 'explicit' | 'abridged' | 'dramatized',
                                        field.key,
                                        !stagedDraft[
                                          field.key as 'explicit' | 'abridged' | 'dramatized'
                                        ]
                                      )
                                    }
                                    className="w-fit rounded border border-stone-700 bg-stone-900 px-2 py-0.5 text-[11px] font-medium text-stone-100 transition hover:border-amber-500/60"
                                  >
                                    {stagedDraft[
                                      field.key as 'explicit' | 'abridged' | 'dramatized'
                                    ]
                                      ? 'Yes'
                                      : 'No'}
                                  </button>
                                ) : stagedDraft && field.key === 'description' ? (
                                  <AutoResizeTextarea
                                    id="inbox-match-draft-description"
                                    name="matchDraftDescription"
                                    rows={3}
                                    aria-label="New Description"
                                    value={stagedDraft.description}
                                    onChange={(e) =>
                                      updateDraftField('description', 'description', e.target.value)
                                    }
                                    placeholder="Description"
                                    className="min-h-full w-full flex-1 resize-none overflow-hidden rounded border border-stone-800 bg-stone-900/80 px-1.5 py-1 text-[11px] leading-relaxed text-stone-100 focus:border-amber-500 focus:outline-none"
                                  />
                                ) : stagedDraft ? (
                                  <input
                                    id={`inbox-match-draft-${field.key}`}
                                    name={`matchDraft-${field.key}`}
                                    type="text"
                                    aria-label={`New ${field.label}`}
                                    value={
                                      stagedDraft[
                                        field.key as Exclude<
                                          keyof StagedMatchDraft,
                                          'seriesIndex' | 'explicit' | 'abridged' | 'dramatized'
                                        >
                                      ]
                                    }
                                    onChange={(e) =>
                                      updateDraftField(
                                        field.key as Exclude<
                                          keyof StagedMatchDraft,
                                          'seriesIndex' | 'explicit' | 'abridged' | 'dramatized'
                                        >,
                                        field.key,
                                        e.target.value
                                      )
                                    }
                                    placeholder={field.label}
                                    className={`w-full rounded border border-stone-800 bg-stone-900/80 px-1.5 py-0.5 text-[11px] text-stone-100 focus:border-amber-500 focus:outline-none ${
                                      field.mono ? 'font-mono text-[10px]' : ''
                                    }`}
                                  />
                                ) : null}
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>
              )}
            </div>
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

        <div className="space-y-2.5 p-4">
          {matchSearchError && (
            <div className="rounded-xl border border-rose-500/40 bg-rose-950/30 p-3 text-xs text-rose-200">
              {matchSearchError}
            </div>
          )}

          {!matchSearching && matchHasSearched && (
            <ProviderSearchRequestsPanel
              key={matchingItem.id}
              requests={matchSearchInfo?.requests}
            />
          )}

          {matchSearching ? (
            <div className="flex items-center justify-center py-10 text-stone-400">
              <Loader2 className="h-5 w-5 animate-spin" />
            </div>
          ) : matchResults.length === 0 ? (
            <p className="py-10 text-center text-sm text-stone-500">
              {matchHasSearched
                ? `No ${activeProviderLabel} matches found. Try adjusting the title, author, narrator, region, or switching providers.`
                : 'Adjust the search fields above and click the search button to find matches.'}
            </p>
          ) : (
            matchResults.map((cand, idx) => {
              const genreSet = new Set(cand.genres.map((g) => g.trim().toLowerCase()));
              const uniqueTags = cand.tags.filter((t) => !genreSet.has(t.trim().toLowerCase()));
              const sourceLabel = formatMatchSourceLabel(
                !cand.source || cand.source === 'audible' || cand.source === 'audnexus'
                  ? `audible:${cand.region}`
                  : cand.source
              );
              const matchKey = cand.asin || cand.externalId || cand.isbn || cand.title;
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
              const isSelected = selectedMatch?.key === candidateKey;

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
                            src={buildRemoteCoverThumbUrl(cand.coverUrl, 300) ?? cand.coverUrl}
                            alt={cand.title}
                            loading="lazy"
                            decoding="async"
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
                          src={buildRemoteCoverThumbUrl(cand.coverUrl, 300) ?? cand.coverUrl}
                          alt={cand.title}
                          loading="lazy"
                          decoding="async"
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
                        resetKey={candidateKey}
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
