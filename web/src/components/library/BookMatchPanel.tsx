import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Check,
  ExternalLink,
  FolderOpen,
  Headphones,
  Info,
  Loader2,
  Search,
  Sparkles,
} from 'lucide-react';
import { type FormEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useHeaderBackAction } from '../../context/HeaderBackContext';
import { releaseActivePlayerIfTargetingBooks } from '../../context/player/release-audio-handle';
import { ApiError, api } from '../../lib/api';
import { buildCoverUrl, buildRemoteCoverThumbUrl } from '../../lib/cover-url';
import { isEpubEbook } from '../../lib/ebook-formats';
import {
  buildMatchProviderLink,
  isValidAudibleRegion,
  readStoredAudibleRegion,
  writeStoredAudibleRegion,
} from '../../lib/external-links';
import { formatDurationLong, formatPublishedDate } from '../../lib/format';
import { formatMatchSourceLabel } from '../../lib/match-sources';
import { useQuickMatchProviderOptions } from '../../hooks/useQuickMatchProviderOptions';
import { DEFAULT_MATCH_PROVIDER, providerSupportsRegion } from '../../lib/metadata-providers';
import { useModalBackHandler } from '../../lib/useModalBackHandler';
import {
  filterTranslatorAuthors,
  normalizeAuthorNames,
  readStoredExcludeTranslators,
  writeStoredExcludeTranslators,
} from '../../lib/quick-match-fields';
import type {
  ApplyAudibleMatchInput,
  AudibleBookMatch,
  AudibleMatchConfidence,
  AudibleRegion,
  AudibleSearchInfo,
  BatchJob,
  BookDetail,
  BookSummary,
  EmbedJob,
  QuickMatchProvider,
} from '../../types/api';
import {
  AudioIdentifyPanel,
  buildAudioSearchParams,
  type SelectedAudioMetadata,
} from '../shared/AudioIdentifyPanel';
import { MatchSourceBadge } from '../shared/MatchSourceBadge';
import { ProviderSearchRequestsPanel } from '../shared/ProviderSearchRequestsPanel';
import { RatingBadge } from '../shared/RatingBadge';
import { showFeedbackSonnerToast } from '../ui/AppToaster';
import { ClearableInput } from '../ui/ClearableInput';
import { PageHeader } from '../ui/PageHeader';
import { RichText } from '../ui/RichText';
import { Select } from '../ui/Select';

const REGION_OPTIONS: Array<{ value: AudibleRegion; label: string }> = [
  { value: 'us', label: 'US (.com)' },
  { value: 'uk', label: 'UK (.co.uk)' },
  { value: 'ca', label: 'CA (.ca)' },
  { value: 'au', label: 'AU (.com.au)' },
  { value: 'de', label: 'DE (.de)' },
  { value: 'fr', label: 'FR (.fr)' },
  { value: 'es', label: 'ES (.es)' },
  { value: 'it', label: 'IT (.it)' },
  { value: 'in', label: 'IN (.in)' },
  { value: 'jp', label: 'JP (.co.jp)' },
];

type SelectableFieldKey =
  | 'cover'
  | 'title'
  | 'subtitle'
  | 'authors'
  | 'narrators'
  | 'series'
  | 'publisher'
  | 'published'
  | 'genres'
  | 'tags'
  | 'language'
  | 'asin'
  | 'isbn'
  | 'explicit'
  | 'abridged'
  | 'dramatized'
  | 'description';

interface BookMatchPanelProps {
  detail: BookDetail;
  coverVersion?: number;
  initialRegion?: AudibleRegion;
  onRegionChange?: (region: AudibleRegion) => void;
  onBatchJobStarted?: (job: BatchJob) => void;
  onClose: () => void;
  onApplied: (result: {
    book: BookSummary;
    sidecarWritten: boolean;
    coverUpdated: boolean;
    coverError: string | null;
    embedJob: EmbedJob | null;
    keepOpen?: boolean;
    statusLabel?: string;
  }) => void;
}

function formatSeriesList(list: Array<{ name: string; sequence: string | null }>): string {
  return list.map((s) => (s.sequence ? `${s.name} #${s.sequence}` : s.name)).join(', ');
}

const FALLBACK_CONFIDENCE: AudibleMatchConfidence = {
  score: 0,
  durationLabel: null,
  breakdown: '',
  sequenceStatus: 'neutral',
};

function defaultSelectionForMatch(
  match: AudibleBookMatch,
  excludeTranslators = false
): Record<SelectableFieldKey, boolean> {
  const normalizedAuthors = normalizeAuthorNames(match.authors);
  const effectiveAuthors = excludeTranslators
    ? filterTranslatorAuthors(normalizedAuthors)
    : normalizedAuthors;

  return {
    cover: Boolean(match.coverUrl?.trim()),
    title: Boolean(match.title?.trim()),
    subtitle: Boolean(match.subtitle?.trim()),
    authors: effectiveAuthors.length > 0,
    narrators: match.narrators.some((n) => n.trim().length > 0),
    series: match.seriesList.length > 0,
    publisher: Boolean(match.publisher?.trim()),
    published: Boolean(match.publishedDate?.trim() || match.publishedYear),
    genres: match.genres.some((g) => g.trim().length > 0),
    tags: match.tags.some((t) => t.trim().length > 0),
    language: Boolean(match.language?.trim()),
    asin: Boolean(match.asin?.trim()),
    isbn: Boolean(match.isbn?.trim()),
    explicit: match.explicit !== null && match.explicit !== undefined,
    abridged: match.abridged !== null && match.abridged !== undefined,
    dramatized: match.dramatized !== null && match.dramatized !== undefined,
    description: Boolean(match.description?.trim()),
  };
}

function getMatchKey(match: Pick<AudibleBookMatch, 'asin' | 'externalId' | 'title'>): string {
  return match.asin || match.externalId || match.title;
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
  const [provider, setProvider] = useState<QuickMatchProvider>(DEFAULT_MATCH_PROVIDER);
  const initialRegionRef = useRef(initialRegion);
  initialRegionRef.current = initialRegion;
  const detailRef = useRef(detail);
  detailRef.current = detail;
  const [searchTitle, setSearchTitle] = useState(detail.title);
  const [searchAuthor, setSearchAuthor] = useState(detail.author ?? '');
  const [searchNarrator, setSearchNarrator] = useState(detail.narrator ?? '');
  const [searchPublisher, setSearchPublisher] = useState(detail.publisher ?? '');
  const [searchAsin, setSearchAsin] = useState(detail.asin ?? '');
  const [searchIsbn, setSearchIsbn] = useState(detail.isbn ?? '');
  const [region, setRegion] = useState<AudibleRegion>(
    () => initialRegion ?? readStoredAudibleRegion()
  );

  useEffect(() => {
    if (initialRegion) {
      setRegion(initialRegion);
    }
  }, [initialRegion]);

  const [searching, setSearching] = useState(false);
  const [applyingAudioCredits, setApplyingAudioCredits] = useState(false);
  const [searchSeries, setSearchSeries] = useState(
    detail.seriesList[0]?.name ?? detail.series ?? ''
  );
  const [searchSeriesIndex, setSearchSeriesIndex] = useState(
    detail.seriesList[0]?.sequence ?? detail.seriesIndex ?? ''
  );
  const searchAbortRef = useRef<AbortController | null>(null);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [hasSearched, setHasSearched] = useState(false);
  const [results, setResults] = useState<AudibleBookMatch[]>([]);
  const [confidences, setConfidences] = useState<Record<string, AudibleMatchConfidence>>({});
  const [searchInfo, setSearchInfo] = useState<AudibleSearchInfo | null>(null);
  const [lastSearchMode, setLastSearchMode] = useState<'auto' | 'manual'>('auto');
  const searchSeqRef = useRef(0);
  const resultsScrollYRef = useRef<number | null>(null);

  const isEbookOnly = detail.hasAudio === false;
  const isCombo = !isEbookOnly && (detail.ebooks?.length ?? 0) > 0;
  const hasAnyEpub = (detail.ebooks ?? []).some((eb) => isEpubEbook(eb));
  const [matchMediaType, setMatchMediaType] = useState<'audiobook' | 'ebook'>(
    isEbookOnly ? 'ebook' : 'audiobook'
  );
  const isEbookMode = isEbookOnly || matchMediaType === 'ebook';
  const providerOptions = useQuickMatchProviderOptions(true, isEbookMode ? 'ebook' : 'audiobook');
  const [selectedMatch, setSelectedMatch] = useState<AudibleBookMatch | null>(null);
  const providerLabel = selectedMatch
    ? formatMatchSourceLabel(selectedMatch.source === 'audnexus' ? 'audible' : selectedMatch.source)
    : provider === 'auto'
      ? 'Auto'
      : (providerOptions.find((p) => p.value === provider)?.label ?? 'Auto');
  const [selectedFields, setSelectedFields] = useState<Record<SelectableFieldKey, boolean>>(() => ({
    cover: true,
    title: true,
    subtitle: true,
    authors: true,
    narrators: true,
    series: true,
    publisher: true,
    published: true,
    genres: true,
    tags: true,
    language: true,
    asin: true,
    isbn: true,
    explicit: true,
    abridged: true,
    dramatized: true,
    description: true,
  }));
  const [embedAudio, setEmbedAudio] = useState(false);
  const [excludeTranslators, setExcludeTranslators] = useState<boolean>(() =>
    readStoredExcludeTranslators()
  );
  const [applying, setApplying] = useState(false);
  const [applyError, setApplyError] = useState<string | null>(null);
  const [currentCoverDims, setCurrentCoverDims] = useState<{ w: number; h: number } | null>(null);
  const [audibleCoverDims, setAudibleCoverDims] = useState<{ w: number; h: number } | null>(null);

  const isRectangularDims = (dims: { w: number; h: number } | null): boolean => {
    if (!dims || dims.w <= 0 || dims.h <= 0) return false;
    return Math.abs(dims.w - dims.h) / Math.max(dims.w, dims.h) > 0.1;
  };

  useEffect(() => {
    if (
      currentCoverDims &&
      !isRectangularDims(currentCoverDims) &&
      audibleCoverDims &&
      isRectangularDims(audibleCoverDims)
    ) {
      setSelectedFields((prev) => (prev.cover ? { ...prev, cover: false } : prev));
    }
  }, [currentCoverDims, audibleCoverDims]);

  const runSearch = useCallback(
    async (opts: {
      mode: 'auto' | 'manual';
      title?: string;
      author?: string;
      narrator?: string;
      publisher?: string;
      series?: string;
      seriesIndex?: string;
      asin?: string;
      isbn?: string;
      region: AudibleRegion;
      provider?: QuickMatchProvider;
      mediaType?: 'audiobook' | 'ebook';
    }) => {
      const effectiveProvider = opts.provider ?? provider;
      const effectiveMediaType: 'audiobook' | 'ebook' = isEbookOnly
        ? 'ebook'
        : (opts.mediaType ?? matchMediaType);
      const effectiveIsEbook = effectiveMediaType === 'ebook';
      if (
        opts.mode === 'manual' &&
        !opts.title?.trim() &&
        !opts.author?.trim() &&
        !opts.narrator?.trim() &&
        !opts.publisher?.trim() &&
        !opts.series?.trim() &&
        !opts.asin?.trim() &&
        !opts.isbn?.trim()
      ) {
        setSearchError(
          'Enter a title, author, narrator, publisher, series, ASIN, or ISBN to search.'
        );
        return;
      }
      const seq = ++searchSeqRef.current;
      searchAbortRef.current?.abort();
      const controller = new AbortController();
      searchAbortRef.current = controller;
      setSearching(true);
      setSearchError(null);
      setSelectedMatch(null);
      setApplyError(null);
      setLastSearchMode(opts.mode);
      try {
        const res = await api.searchBookAudible(
          detail.id,
          {
            mode: opts.mode,
            title: opts.mode === 'manual' ? opts.title : undefined,
            author: opts.mode === 'manual' ? opts.author : undefined,
            narrator: opts.mode === 'manual' && !effectiveIsEbook ? opts.narrator : undefined,
            publisher: opts.mode === 'manual' ? opts.publisher : undefined,
            series: opts.mode === 'manual' ? opts.series : undefined,
            seriesIndex: opts.mode === 'manual' ? opts.seriesIndex : undefined,
            asin:
              opts.mode === 'manual' &&
              (effectiveProvider === 'audible' || effectiveProvider === 'auto')
                ? opts.asin
                : undefined,
            isbn: opts.mode === 'manual' && effectiveProvider !== 'audible' ? opts.isbn : undefined,
            region: opts.region,
            provider: effectiveProvider,
            mediaType: effectiveMediaType,
          },
          controller.signal
        );
        if (seq !== searchSeqRef.current || controller.signal.aborted) return;
        setResults(res.items);
        setConfidences(res.confidences);
        setSearchInfo(res.searchInfo);
        setHasSearched(true);
      } catch (err) {
        if (seq !== searchSeqRef.current || controller.signal.aborted) return;
        setResults([]);
        setConfidences({});
        setSearchInfo(null);
        setSearchError(err instanceof ApiError ? err.message : 'Metadata search failed');
      } finally {
        if (seq === searchSeqRef.current) {
          if (searchAbortRef.current === controller) {
            searchAbortRef.current = null;
          }
          setSearching(false);
        }
      }
    },
    [detail.id, isEbookOnly, matchMediaType, provider]
  );

  // Sync form inputs to DB values and auto-run search when switching books
  // (the server searches exact DB metadata first, falling back to path/filename cues if not confident)
  useEffect(() => {
    const currentDetail = detailRef.current;
    setCurrentCoverDims(null);
    setProvider(DEFAULT_MATCH_PROVIDER);
    setSearchTitle(currentDetail.title);
    setSearchAuthor(currentDetail.author ?? '');
    setSearchNarrator(currentDetail.narrator ?? '');
    setSearchPublisher(currentDetail.publisher ?? '');
    setSearchSeries(currentDetail.seriesList[0]?.name ?? currentDetail.series ?? '');
    setSearchSeriesIndex(currentDetail.seriesList[0]?.sequence ?? currentDetail.seriesIndex ?? '');
    setSearchAsin(currentDetail.asin ?? '');
    setSearchIsbn(currentDetail.isbn ?? '');
    setResults([]);
    setConfidences({});
    setSearchInfo(null);
    setHasSearched(false);
    setSearchError(null);
    const initialMediaType: 'audiobook' | 'ebook' =
      currentDetail.hasAudio === false ? 'ebook' : 'audiobook';
    setMatchMediaType(initialMediaType);
    void runSearch({
      mode: 'auto',
      region: initialRegionRef.current ?? readStoredAudibleRegion(),
      provider: DEFAULT_MATCH_PROVIDER,
      mediaType: initialMediaType,
    });
    return () => {
      searchSeqRef.current += 1;
      searchAbortRef.current?.abort();
      searchAbortRef.current = null;
    };
    // Only reset inputs and auto-search when navigating to a different book
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [detail.id]);

  const handleSubmitSearch = (e: FormEvent) => {
    e.preventDefault();
    void runSearch({
      mode: 'manual',
      title: searchTitle,
      author: searchAuthor,
      narrator: searchNarrator,
      publisher: searchPublisher,
      series: searchSeries,
      seriesIndex: searchSeriesIndex,
      asin: searchAsin,
      isbn: searchIsbn,
      region,
      provider,
    });
  };

  const handleSelectCandidate = (match: AudibleBookMatch) => {
    if (typeof window !== 'undefined') {
      resultsScrollYRef.current = window.scrollY;
    }
    setSelectedMatch(match);
    setSelectedFields(defaultSelectionForMatch(match, excludeTranslators));
    setAudibleCoverDims(null);
    setApplyError(null);
  };

  const handleApplySelectedAudio = async (selection: SelectedAudioMetadata) => {
    if (selection.fields.length === 0) return;
    setApplyingAudioCredits(true);
    setSearchError(null);
    try {
      const updated = await api.updateBook(detail.id, {
        ...(selection.title !== undefined ? { title: selection.title } : {}),
        ...(selection.authors !== undefined ? { authors: selection.authors } : {}),
        ...(selection.narrators !== undefined ? { narrators: selection.narrators } : {}),
        ...(selection.series !== undefined
          ? {
              seriesList: [
                {
                  name: selection.series.name,
                  sequence: selection.series.sequence,
                },
              ],
            }
          : {}),
        ...(selection.publisher !== undefined ? { publisher: selection.publisher } : {}),
        ...(selection.publishedYear !== undefined
          ? { publishedYear: selection.publishedYear }
          : {}),
        ...(selection.dramatized !== undefined ? { dramatized: selection.dramatized } : {}),
        ...(selection.abridged !== undefined ? { abridged: selection.abridged } : {}),
        writeSidecar: true,
      });

      if (selection.title !== undefined) setSearchTitle(selection.title);
      if (selection.authors !== undefined) setSearchAuthor(selection.authors[0] ?? '');
      if (selection.narrators !== undefined) setSearchNarrator(selection.narrators[0] ?? '');
      if (selection.series !== undefined) {
        setSearchSeries(selection.series.name);
        setSearchSeriesIndex(selection.series.sequence ?? '');
      }
      if (selection.publisher !== undefined) {
        setSearchPublisher(selection.publisher);
      }

      const count = selection.fields.length;
      const appliedMessage = `Applied ${count} detected ${count === 1 ? 'field' : 'fields'} to book metadata`;

      onApplied({
        book: updated.book,
        sidecarWritten: updated.sidecarWritten,
        coverUpdated: false,
        coverError: null,
        embedJob: null,
        statusLabel: appliedMessage,
      });

      showFeedbackSonnerToast({
        title: appliedMessage,
        tone: 'success',
      });
    } catch (err) {
      setSearchError(err instanceof Error ? err.message : 'Failed to apply detected metadata');
    } finally {
      setApplyingAudioCredits(false);
    }
  };

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.scrollTo !== 'function') return;
    if (selectedMatch) {
      window.scrollTo({ top: 0, behavior: 'instant' });
      return;
    }
    const savedY = resultsScrollYRef.current;
    if (savedY !== null) {
      resultsScrollYRef.current = null;
      window.scrollTo({ top: savedY, behavior: 'instant' });
    }
  }, [selectedMatch]);

  const toggleField = (key: SelectableFieldKey) => {
    setSelectedFields((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const effectiveMatchAuthors = useMemo(() => {
    if (!selectedMatch) return [];
    const normalized = normalizeAuthorNames(selectedMatch.authors);
    return excludeTranslators ? filterTranslatorAuthors(normalized) : normalized;
  }, [selectedMatch, excludeTranslators]);

  const excludedTranslatorCount = selectedMatch
    ? normalizeAuthorNames(selectedMatch.authors).length - effectiveMatchAuthors.length
    : 0;

  const handleApply = async () => {
    if (!selectedMatch || selectedCount === 0) return;
    const targetBookId = detail.id;
    setApplying(true);
    setApplyError(null);

    const payload: ApplyAudibleMatchInput = {
      writeSidecar: true,
      embedAudio,
      excludeTranslators,
      ...(!isEbookMode || isEbookOnly
        ? {
            source: selectedMatch.source === 'audnexus' ? 'audible' : selectedMatch.source,
            sourceUrl: selectedMatch.sourceUrl?.trim() || null,
          }
        : {}),
    };

    if (selectedFields.title && selectedMatch.title) {
      payload.title = selectedMatch.title;
    }
    if (selectedFields.subtitle) {
      payload.subtitle = selectedMatch.subtitle;
    }
    if (selectedFields.authors) {
      payload.authors = effectiveMatchAuthors;
    }
    if (selectedFields.narrators) {
      payload.narrators = selectedMatch.narrators;
    }
    if (selectedFields.series) {
      payload.seriesList = selectedMatch.seriesList;
    }
    if (selectedFields.publisher) {
      payload.publisher = selectedMatch.publisher;
    }
    if (selectedFields.published) {
      payload.publishedDate = selectedMatch.publishedDate;
      payload.publishedYear = selectedMatch.publishedYear;
    }
    if (selectedFields.genres) {
      payload.genres = selectedMatch.genres;
    }
    if (selectedFields.tags) {
      payload.tags = selectedMatch.tags;
    }
    if (selectedFields.language) {
      payload.language = selectedMatch.language;
    }
    if (selectedFields.asin) {
      payload.asin = selectedMatch.asin || null;
    }
    if (selectedFields.isbn) {
      payload.isbn = selectedMatch.isbn;
    }
    if (selectedFields.explicit) {
      payload.explicit = selectedMatch.explicit;
    }
    if (selectedFields.abridged) {
      payload.abridged = selectedMatch.abridged;
    }
    if (selectedFields.dramatized) {
      payload.dramatized = Boolean(selectedMatch.dramatized);
    }
    if (selectedFields.description) {
      payload.description = selectedMatch.description;
    }
    if (selectedFields.cover && selectedMatch.coverUrl) {
      payload.coverUrl = selectedMatch.coverUrl;
    }
    if (
      (!isEbookMode || isEbookOnly || detail.rating == null) &&
      selectedMatch.rating != null &&
      selectedMatch.rating > 0
    ) {
      payload.rating = selectedMatch.rating;
      payload.ratingCount = selectedMatch.ratingCount ?? null;
    }

    try {
      if (embedAudio) {
        await releaseActivePlayerIfTargetingBooks([targetBookId]);
      }
      const res = await api.applyAudibleMatch(targetBookId, payload);
      if (detailRef.current.id !== targetBookId) return;
      onApplied(res);
    } catch (err) {
      if (detailRef.current.id !== targetBookId) return;
      setApplyError(
        err instanceof ApiError ? err.message : `Failed to apply ${providerLabel} metadata`
      );
    } finally {
      setApplying(false);
    }
  };

  const currentAuthors =
    detail.authors.length > 0
      ? detail.authors.map((a) => a.name).join(', ')
      : (detail.author ?? '');
  const currentNarrators =
    detail.narrators.length > 0
      ? detail.narrators.map((n) => n.name).join(', ')
      : (detail.narrator ?? '');
  const currentSeries =
    detail.seriesList.length > 0
      ? formatSeriesList(detail.seriesList)
      : detail.series
        ? detail.seriesIndex
          ? `${detail.series} #${detail.seriesIndex}`
          : detail.series
        : '';
  const currentPublished = formatPublishedDate(detail.publishedDate, detail.publishedYear) ?? '';

  const previewRows: Array<{
    key: SelectableFieldKey;
    label: string;
    current: string;
    incoming: string;
    available: boolean;
    mono?: boolean;
    multiline?: boolean;
  }> = selectedMatch
    ? [
        {
          key: 'title',
          label: 'Title',
          current: detail.title,
          incoming: selectedMatch.title,
          available: Boolean(selectedMatch.title),
        },
        {
          key: 'subtitle',
          label: 'Subtitle',
          current: detail.subtitle ?? '',
          incoming: selectedMatch.subtitle ?? '',
          available: Boolean(selectedMatch.subtitle),
        },
        {
          key: 'authors',
          label: 'Authors',
          current: currentAuthors,
          incoming: effectiveMatchAuthors.join(', '),
          available: effectiveMatchAuthors.length > 0,
        },
        {
          key: 'narrators',
          label: 'Narrators',
          current: currentNarrators,
          incoming: selectedMatch.narrators.join(', '),
          available: selectedMatch.narrators.length > 0,
        },
        {
          key: 'series',
          label: 'Series',
          current: currentSeries,
          incoming: formatSeriesList(selectedMatch.seriesList),
          available: selectedMatch.seriesList.length > 0,
        },
        {
          key: 'publisher',
          label: 'Publisher',
          current: detail.publisher ?? '',
          incoming: selectedMatch.publisher ?? '',
          available: Boolean(selectedMatch.publisher),
        },
        {
          key: 'published',
          label: 'Publish Date',
          current: currentPublished,
          incoming:
            formatPublishedDate(selectedMatch.publishedDate, selectedMatch.publishedYear) ?? '',
          available: Boolean(selectedMatch.publishedDate || selectedMatch.publishedYear),
        },
        {
          key: 'genres',
          label: 'Genres',
          current: detail.genres.join(', '),
          incoming: selectedMatch.genres.join(', '),
          available: selectedMatch.genres.length > 0,
        },
        {
          key: 'tags',
          label: 'Tags',
          current: detail.tags.join(', '),
          incoming: selectedMatch.tags.join(', '),
          available: selectedMatch.tags.length > 0,
        },
        {
          key: 'language',
          label: 'Language',
          current: detail.language ?? '',
          incoming: selectedMatch.language ?? '',
          available: Boolean(selectedMatch.language),
        },
        {
          key: 'asin',
          label: 'ASIN',
          current: detail.asin ?? '',
          incoming: selectedMatch.asin,
          available: Boolean(selectedMatch.asin),
          mono: true,
        },
        {
          key: 'isbn',
          label: 'ISBN',
          current: detail.isbn ?? '',
          incoming: selectedMatch.isbn ?? '',
          available: Boolean(selectedMatch.isbn),
          mono: true,
        },
        {
          key: 'explicit',
          label: 'Explicit',
          current: detail.explicit ? 'Yes' : 'No',
          incoming: selectedMatch.explicit ? 'Yes' : 'No',
          available: true,
        },
        {
          key: 'abridged',
          label: 'Abridged',
          current: detail.abridged ? 'Yes' : 'No',
          incoming: selectedMatch.abridged ? 'Yes' : 'No',
          available: true,
        },
        {
          key: 'dramatized',
          label: 'Dramatized',
          current: detail.dramatized ? 'Yes' : 'No',
          incoming: selectedMatch.dramatized ? 'Yes' : 'No',
          available: true,
        },
        {
          key: 'description',
          label: 'Description',
          current: detail.description ?? '',
          incoming: selectedMatch.description ?? '',
          available: Boolean(selectedMatch.description),
          multiline: true,
        },
      ]
    : [];

  const selectedCount = selectedMatch
    ? previewRows.filter((row) => selectedFields[row.key]).length +
      (selectedMatch.coverUrl && selectedFields.cover ? 1 : 0)
    : 0;

  const scoredResults = useMemo(() => {
    return results.map((match) => {
      const baseKey = getMatchKey(match);
      const regionKey = `${match.source}:${match.region}:${baseKey}`;
      const qualifiedKey = `${match.source}:${baseKey}`;
      return {
        match,
        confidence:
          confidences[regionKey] ??
          confidences[qualifiedKey] ??
          confidences[baseKey] ??
          FALLBACK_CONFIDENCE,
      };
    });
  }, [results, confidences]);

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

  const isBusy = applying || applyingAudioCredits;

  useModalBackHandler(() => setSelectedMatch(null), {
    enabled: Boolean(selectedMatch),
    canClose: () => !applying,
  });

  useHeaderBackAction(
    selectedMatch
      ? {
          label: 'Back to results',
          onClick: () => setSelectedMatch(null),
          disabled: applying,
        }
      : {
          label: `Back to ${detail.title}`,
          onClick: onClose,
          disabled: isBusy,
        }
  );

  const selectedMatchLink = selectedMatch ? buildMatchProviderLink(selectedMatch) : null;

  return (
    <div className="space-y-5 pb-6">
      <PageHeader
        singleRow={!selectedMatch}
        innerClassName="mx-auto max-w-6xl"
        left={
          <div className="flex min-w-0 items-center gap-2.5">
            <button
              type="button"
              disabled={selectedMatch ? applying : isBusy}
              onClick={selectedMatch ? () => setSelectedMatch(null) : onClose}
              aria-label={selectedMatch ? 'Back to results' : `Back to ${detail.title}`}
              title={selectedMatch ? 'Back to results' : `Back to ${detail.title}`}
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
                  Match with {providerLabel}
                </h1>
                <p className="truncate text-xs text-stone-400">{detail.title}</p>
              </div>
            </div>
          </div>
        }
        controls={
          selectedMatch ? (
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
                disabled={applying || selectedCount === 0}
                onClick={() => void handleApply()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-3 py-1.5 text-xs font-semibold text-stone-950 transition hover:bg-amber-400 disabled:opacity-60 sm:px-4"
              >
                {applying ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Check className="h-3.5 w-3.5" />
                )}
                Apply Selected Metadata
                {selectedCount > 0 ? ` (${selectedCount})` : ''}
              </button>
            </div>
          ) : undefined
        }
      />

      {/* Page Body */}
      <div className="mx-auto max-w-6xl space-y-4">
        {/* Search Form */}
        {!selectedMatch && (
          <>
            <form
              onSubmit={handleSubmitSearch}
              className="space-y-3 rounded-2xl border border-stone-800/80 bg-stone-900/50 p-4 sm:p-5"
            >
              {isCombo && (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div
                    role="group"
                    aria-label="Match media type"
                    className="inline-flex rounded-lg border border-stone-800 bg-stone-950 p-0.5"
                  >
                    <button
                      type="button"
                      aria-pressed={!isEbookMode}
                      onClick={() => {
                        if (!isEbookMode) return;
                        setMatchMediaType('audiobook');
                        void runSearch({
                          mode: 'auto',
                          region,
                          provider,
                          mediaType: 'audiobook',
                        });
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
                        if (isEbookMode) return;
                        const nextProvider: QuickMatchProvider =
                          provider === 'audible' ||
                          provider === 'librivox' ||
                          provider === 'internet_archive'
                            ? 'auto'
                            : provider;
                        setMatchMediaType('ebook');
                        setProvider(nextProvider);
                        void runSearch({
                          mode: 'auto',
                          region,
                          provider: nextProvider,
                          mediaType: 'ebook',
                        });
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
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-12">
                <div className={isEbookMode ? 'sm:col-span-7' : 'sm:col-span-5'}>
                  <label
                    htmlFor="audible-match-title"
                    className="mb-1 block text-[11px] text-stone-400"
                  >
                    Title
                  </label>
                  <ClearableInput
                    id="audible-match-title"
                    name="title"
                    type="text"
                    clearSize="sm"
                    value={searchTitle}
                    onChange={(e) => setSearchTitle(e.target.value)}
                    onClear={() => setSearchTitle('')}
                    clearLabel="Clear title"
                    placeholder="Book title"
                    className="w-full rounded-lg border border-stone-700 bg-stone-950 px-3 py-2 text-xs text-stone-100 outline-none focus:border-amber-500"
                  />
                </div>
                <div className={isEbookMode ? 'sm:col-span-5' : 'sm:col-span-4'}>
                  <label
                    htmlFor="audible-match-author"
                    className="mb-1 block text-[11px] text-stone-400"
                  >
                    Author
                  </label>
                  <ClearableInput
                    id="audible-match-author"
                    name="author"
                    type="text"
                    clearSize="sm"
                    value={searchAuthor}
                    onChange={(e) => setSearchAuthor(e.target.value)}
                    onClear={() => setSearchAuthor('')}
                    clearLabel="Clear author"
                    placeholder="Optional author"
                    className="w-full rounded-lg border border-stone-700 bg-stone-950 px-3 py-2 text-xs text-stone-100 outline-none focus:border-amber-500"
                  />
                </div>
                {!isEbookMode && (
                  <div className="sm:col-span-3">
                    <label
                      htmlFor="audible-match-narrator"
                      className="mb-1 block text-[11px] text-stone-400"
                    >
                      Narrator
                    </label>
                    <ClearableInput
                      id="audible-match-narrator"
                      name="narrator"
                      type="text"
                      clearSize="sm"
                      value={searchNarrator}
                      onChange={(e) => setSearchNarrator(e.target.value)}
                      onClear={() => setSearchNarrator('')}
                      clearLabel="Clear narrator"
                      placeholder="Optional narrator"
                      className="w-full rounded-lg border border-stone-700 bg-stone-950 px-3 py-2 text-xs text-stone-100 outline-none focus:border-amber-500"
                    />
                  </div>
                )}
                <div className="sm:col-span-4">
                  <label
                    htmlFor="audible-match-series"
                    className="mb-1 block text-[11px] text-stone-400"
                  >
                    Series
                  </label>
                  <ClearableInput
                    id="audible-match-series"
                    name="series"
                    type="text"
                    clearSize="sm"
                    value={searchSeries}
                    onChange={(e) => setSearchSeries(e.target.value)}
                    onClear={() => setSearchSeries('')}
                    clearLabel="Clear series"
                    placeholder="Optional series"
                    className="w-full rounded-lg border border-stone-700 bg-stone-950 px-3 py-2 text-xs text-stone-100 outline-none focus:border-amber-500"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label
                    htmlFor="audible-match-series-index"
                    className="mb-1 block text-[11px] text-stone-400"
                  >
                    Number
                  </label>
                  <ClearableInput
                    id="audible-match-series-index"
                    name="seriesIndex"
                    type="text"
                    clearSize="sm"
                    value={searchSeriesIndex}
                    onChange={(e) => setSearchSeriesIndex(e.target.value)}
                    onClear={() => setSearchSeriesIndex('')}
                    clearLabel="Clear series number"
                    placeholder="#"
                    className="w-full rounded-lg border border-stone-700 bg-stone-950 px-3 py-2 text-xs text-stone-100 outline-none focus:border-amber-500"
                  />
                </div>
                <div className="sm:col-span-3">
                  <label
                    htmlFor="audible-match-publisher"
                    className="mb-1 block text-[11px] text-stone-400"
                  >
                    Publisher
                  </label>
                  <ClearableInput
                    id="audible-match-publisher"
                    name="publisher"
                    type="text"
                    clearSize="sm"
                    value={searchPublisher}
                    onChange={(e) => setSearchPublisher(e.target.value)}
                    onClear={() => setSearchPublisher('')}
                    clearLabel="Clear publisher"
                    placeholder="Optional publisher"
                    className="w-full rounded-lg border border-stone-700 bg-stone-950 px-3 py-2 text-xs text-stone-100 outline-none focus:border-amber-500"
                  />
                </div>
                {provider === 'audible' ? (
                  <div className="sm:col-span-3">
                    <label
                      htmlFor="audible-match-asin"
                      className="mb-1 block text-[11px] text-stone-400"
                    >
                      ASIN (direct)
                    </label>
                    <ClearableInput
                      id="audible-match-asin"
                      name="asin"
                      type="text"
                      clearSize="sm"
                      value={searchAsin}
                      onChange={(e) => setSearchAsin(e.target.value)}
                      onClear={() => setSearchAsin('')}
                      clearLabel="Clear ASIN"
                      placeholder="B0..."
                      className="w-full rounded-lg border border-stone-700 bg-stone-950 px-3 py-2 font-mono text-xs text-stone-100 outline-none focus:border-amber-500"
                    />
                  </div>
                ) : provider === 'auto' ? (
                  <div className="sm:col-span-3">
                    <label
                      htmlFor="audible-match-auto-id"
                      className="mb-1 block text-[11px] text-stone-400"
                    >
                      ASIN / ISBN
                    </label>
                    <ClearableInput
                      id="audible-match-auto-id"
                      name="asinOrIsbn"
                      type="text"
                      clearSize="sm"
                      value={searchAsin || searchIsbn}
                      onChange={(e) => {
                        const val = e.target.value;
                        const trimmed = val.trim();
                        if (!trimmed) {
                          setSearchAsin('');
                          setSearchIsbn('');
                        } else if (/^B0[A-Z0-9]{8}$/i.test(trimmed)) {
                          setSearchAsin(val);
                          setSearchIsbn('');
                        } else if (/^[0-9]{9}[0-9X]$/i.test(trimmed)) {
                          setSearchAsin(val);
                          setSearchIsbn(val);
                        } else {
                          setSearchIsbn(val);
                          setSearchAsin('');
                        }
                      }}
                      onClear={() => {
                        setSearchAsin('');
                        setSearchIsbn('');
                      }}
                      clearLabel="Clear ASIN or ISBN"
                      placeholder="B0... or 978..."
                      className="w-full rounded-lg border border-stone-700 bg-stone-950 px-3 py-2 font-mono text-xs text-stone-100 outline-none focus:border-amber-500"
                    />
                  </div>
                ) : (
                  <div className="sm:col-span-3">
                    <label
                      htmlFor="audible-match-isbn"
                      className="mb-1 block text-[11px] text-stone-400"
                    >
                      ISBN (optional)
                    </label>
                    <ClearableInput
                      id="audible-match-isbn"
                      name="isbn"
                      type="text"
                      clearSize="sm"
                      value={searchIsbn}
                      onChange={(e) => setSearchIsbn(e.target.value)}
                      onClear={() => setSearchIsbn('')}
                      clearLabel="Clear ISBN"
                      placeholder="978..."
                      className="w-full rounded-lg border border-stone-700 bg-stone-950 px-3 py-2 font-mono text-xs text-stone-100 outline-none focus:border-amber-500"
                    />
                  </div>
                )}
                <div className={isEbookMode ? 'sm:col-span-9' : 'sm:col-span-5'}>
                  <label htmlFor="match-provider" className="mb-1 block text-[11px] text-stone-400">
                    Provider
                  </label>
                  <Select
                    id="match-provider"
                    value={provider}
                    onChange={(v) => {
                      const next = v as QuickMatchProvider;
                      setProvider(next);
                      const nextAsin =
                        next === 'audible' || next === 'auto' ? searchAsin : undefined;
                      const nextIsbn = next !== 'audible' ? searchIsbn : undefined;
                      const hasManualInput = Boolean(
                        searchTitle.trim() ||
                        searchAuthor.trim() ||
                        searchNarrator.trim() ||
                        searchPublisher.trim() ||
                        searchSeries.trim() ||
                        nextAsin?.trim() ||
                        nextIsbn?.trim()
                      );
                      void runSearch({
                        mode: lastSearchMode === 'manual' && hasManualInput ? 'manual' : 'auto',
                        title: searchTitle,
                        author: searchAuthor,
                        narrator: searchNarrator,
                        publisher: searchPublisher,
                        series: searchSeries,
                        seriesIndex: searchSeriesIndex,
                        asin: nextAsin,
                        isbn: nextIsbn,
                        region,
                        provider: next,
                      });
                    }}
                    className="w-full"
                    triggerClassName="py-2"
                    options={providerOptions}
                  />
                </div>
                {!isEbookMode && (
                  <div className="sm:col-span-4">
                    <label
                      htmlFor="audible-match-region"
                      className="mb-1 block text-[11px] text-stone-400"
                    >
                      Region
                    </label>
                    <Select
                      id="audible-match-region"
                      value={region}
                      disabled={!providerSupportsRegion(provider)}
                      onChange={(next) => {
                        if (!isValidAudibleRegion(next)) return;
                        setRegion(next);
                        writeStoredAudibleRegion(next);
                        onRegionChange?.(next);
                        const nextAsin =
                          provider === 'audible' || provider === 'auto' ? searchAsin : undefined;
                        const nextIsbn = provider !== 'audible' ? searchIsbn : undefined;
                        const hasManualInput = Boolean(
                          searchTitle.trim() ||
                          searchAuthor.trim() ||
                          searchNarrator.trim() ||
                          searchPublisher.trim() ||
                          searchSeries.trim() ||
                          nextAsin?.trim() ||
                          nextIsbn?.trim()
                        );
                        void runSearch({
                          mode: lastSearchMode === 'manual' && hasManualInput ? 'manual' : 'auto',
                          title: searchTitle,
                          author: searchAuthor,
                          narrator: searchNarrator,
                          publisher: searchPublisher,
                          series: searchSeries,
                          seriesIndex: searchSeriesIndex,
                          asin: nextAsin,
                          isbn: nextIsbn,
                          region: next,
                          provider,
                        });
                      }}
                      className="w-full"
                      triggerClassName="py-2"
                      options={REGION_OPTIONS}
                    />
                  </div>
                )}
                <div className="flex items-end sm:col-span-3">
                  <button
                    type="submit"
                    disabled={searching}
                    className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-amber-500 px-3 py-2 text-xs font-semibold text-stone-950 transition hover:bg-amber-400 disabled:opacity-60"
                    title="Search metadata"
                  >
                    {searching ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Search className="h-3.5 w-3.5" />
                    )}
                    <span>Search</span>
                  </button>
                </div>
              </div>

              <p className="text-[11px] text-stone-500">
                Tip: Entering an exact 10-character ASIN bypasses title search. Local duration:{' '}
                <span className="text-stone-300">{formatDurationLong(detail.durationSec)}</span>.
              </p>
            </form>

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

            {!isEbookMode && detail.hasAudio !== false && (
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
                disabled={searching}
                applyingSelected={applyingAudioCredits}
                onApplySelected={handleApplySelectedAudio}
                onStartIdentifyJob={() => api.startIdentifyBookAudio(detail.id)}
                onBatchJobStarted={onBatchJobStarted}
                onUseForSearch={(detected) => {
                  const params = buildAudioSearchParams(detected);
                  setSearchTitle(params.title);
                  setSearchAuthor(params.author);
                  setSearchNarrator(params.narrator);
                  setSearchPublisher(params.publisher);
                  setSearchSeries(params.series);
                  setSearchSeriesIndex(params.seriesIndex);
                  setSearchAsin('');
                  setSearchIsbn('');
                  void runSearch({
                    mode: 'manual',
                    title: params.title,
                    author: params.author,
                    narrator: params.narrator,
                    publisher: params.publisher,
                    series: params.series,
                    seriesIndex: params.seriesIndex,
                    region,
                    provider,
                  });
                }}
              />
            )}

            {searchError && (
              <div className="flex items-center gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2.5 text-xs text-rose-300">
                <AlertCircle className="h-4 w-4 shrink-0" />
                {searchError}
              </div>
            )}

            {!searching && searchInfo?.note && results.length > 0 && (
              <div className="flex items-center gap-2 rounded-lg border border-amber-500/25 bg-amber-500/[0.07] px-3 py-2 text-[11px] text-amber-200/90">
                <Info className="h-3.5 w-3.5 shrink-0 text-amber-400" aria-hidden="true" />
                <span>{searchInfo.note}</span>
              </div>
            )}

            {!searching && hasSearched && (
              <ProviderSearchRequestsPanel key={detail.id} requests={searchInfo?.requests} />
            )}

            {searching ? (
              <div
                key="searching"
                className="flex items-center justify-center gap-2 py-8 text-xs text-stone-400"
              >
                <Loader2 className="h-4 w-4 animate-spin text-amber-400" />
                Searching {providerLabel}...
              </div>
            ) : hasSearched && results.length === 0 ? (
              <div
                key="empty"
                className="space-y-3 rounded-xl border border-stone-800 bg-stone-950/60 px-4 py-6 text-center text-xs text-stone-400"
              >
                <p>
                  No matches found on {providerLabel}
                  {provider === 'audible' || provider === 'itunes'
                    ? ` (${region.toUpperCase()})`
                    : ''}
                  . Try simplifying the title, clearing the author, or entering{' '}
                  {provider === 'audible' ? 'the Audible ASIN' : 'an ISBN'} directly.
                </p>
                <div className="flex flex-wrap items-center justify-center gap-2">
                  {searchAsin.trim() && (
                    <button
                      type="button"
                      onClick={() => {
                        const nextTitle = searchTitle || detail.title;
                        if (!searchTitle) setSearchTitle(nextTitle);
                        setSearchAsin('');
                        void runSearch({
                          mode: 'manual',
                          title: nextTitle,
                          author: searchAuthor,
                          narrator: searchNarrator,
                          publisher: searchPublisher,
                          series: searchSeries,
                          seriesIndex: searchSeriesIndex,
                          asin: '',
                          isbn: searchIsbn,
                          region,
                        });
                      }}
                      className="rounded-lg border border-stone-700 bg-stone-900 px-2.5 py-1.5 text-[11px] font-medium text-stone-200 transition hover:border-amber-500/50 hover:text-amber-200"
                    >
                      Clear ASIN &amp; search title
                    </button>
                  )}
                  {searchAuthor.trim() && searchTitle.trim() && (
                    <button
                      type="button"
                      onClick={() => {
                        setSearchAuthor('');
                        setSearchAsin('');
                        void runSearch({
                          mode: 'manual',
                          title: searchTitle,
                          author: '',
                          narrator: searchNarrator,
                          publisher: searchPublisher,
                          series: searchSeries,
                          seriesIndex: searchSeriesIndex,
                          asin: '',
                          isbn: searchIsbn,
                          region,
                        });
                      }}
                      className="rounded-lg border border-stone-700 bg-stone-900 px-2.5 py-1.5 text-[11px] font-medium text-stone-200 transition hover:border-amber-500/50 hover:text-amber-200"
                    >
                      Retry without author
                    </button>
                  )}
                  {lastSearchMode === 'manual' && (
                    <button
                      type="button"
                      onClick={() => void runSearch({ mode: 'auto', region })}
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
                  const confidenceBadgeClass =
                    confidence.score >= 85
                      ? 'bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-500/40'
                      : confidence.score >= 60
                        ? 'bg-amber-500/20 text-amber-300 ring-1 ring-amber-500/40'
                        : 'bg-stone-800 text-stone-400 ring-1 ring-stone-700';

                  const sourceLabel = formatMatchSourceLabel(
                    match.source === 'audnexus' ? 'audible' : match.source
                  );

                  return (
                    <div
                      key={`${match.source ?? 'audible'}:${match.region ?? ''}:${getMatchKey(match)}:${idx}`}
                      role="button"
                      tabIndex={0}
                      onClick={() => handleSelectCandidate(match)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          handleSelectCandidate(match);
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
                              <span className="text-sm font-semibold text-stone-100">
                                {match.title}
                              </span>
                              {match.subtitle && (
                                <span className="truncate text-xs text-stone-400">
                                  {match.subtitle}
                                </span>
                              )}
                            </div>
                            <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-stone-300">
                              {match.authors.length > 0 && (
                                <span>by {match.authors.join(', ')}</span>
                              )}
                              {match.narrators.length > 0 && (
                                <span className="text-stone-400">
                                  • Narrators: {match.narrators.join(', ')}
                                </span>
                              )}
                            </div>
                          </div>

                          <div className="flex shrink-0 flex-col items-end gap-1">
                            {pubYearText && (
                              <span className="text-xs font-medium text-stone-300">
                                {pubYearText}
                              </span>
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
                          <MatchSourceBadge
                            match={match}
                            sourceLabel={sourceLabel}
                            stopPropagation
                          />
                          {match.rating != null && match.rating > 0 && (
                            <RatingBadge
                              rating={match.rating}
                              ratingCount={match.ratingCount}
                              compact
                            />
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
        )}

        {/* Field-by-field Preview & Selective Apply */}
        {selectedMatch && (
          <div className="space-y-4">
            {/* Save & Author Filter Options */}
            <div className="rounded-xl border border-stone-800 bg-stone-950/60 px-3 py-2.5 sm:px-3.5">
              <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5">
                {(detail.tracks.length > 0 || hasAnyEpub) && (
                  <label className="flex cursor-pointer items-center gap-2 text-xs text-stone-200">
                    <input
                      id="audible-match-embed-audio"
                      name="embedAudio"
                      type="checkbox"
                      checked={embedAudio}
                      onChange={(e) => setEmbedAudio(e.target.checked)}
                      className="h-3.5 w-3.5 rounded border-stone-700 bg-stone-950 accent-amber-500"
                    />
                    {detail.tracks.length > 0 && hasAnyEpub ? (
                      <>
                        Also embed into audio {detail.tracks.length === 1 ? 'file' : 'files'} &amp;
                        EPUB
                      </>
                    ) : detail.tracks.length === 0 && hasAnyEpub ? (
                      <>Also embed into EPUB file</>
                    ) : (
                      <>
                        Also embed into audio {detail.tracks.length === 1 ? 'file' : 'files'} with{' '}
                        <code className="text-amber-300">mutagen</code>
                      </>
                    )}
                  </label>
                )}
                <label className="flex cursor-pointer items-center gap-2 text-xs text-stone-200">
                  <input
                    id="audible-match-exclude-translators"
                    name="excludeTranslators"
                    type="checkbox"
                    checked={excludeTranslators}
                    onChange={(e) => {
                      const next = e.target.checked;
                      setExcludeTranslators(next);
                      writeStoredExcludeTranslators(next);
                    }}
                    className="h-3.5 w-3.5 rounded border-stone-700 bg-stone-950 accent-amber-500"
                  />
                  Exclude translators from authors
                </label>
              </div>
            </div>

            {applyError && (
              <div className="flex items-center gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2.5 text-xs text-rose-300">
                <AlertCircle className="h-4 w-4 shrink-0" />
                {applyError}
              </div>
            )}

            {/* Side-by-side Cover Comparison Row */}
            {selectedMatch.coverUrl &&
              (() => {
                const currentCoverSrc = buildCoverUrl(detail.coverUrl, {
                  version: coverVersion,
                  size: 'full',
                });

                const currentPixels = currentCoverDims
                  ? currentCoverDims.w * currentCoverDims.h
                  : null;
                const audiblePixels = audibleCoverDims
                  ? audibleCoverDims.w * audibleCoverDims.h
                  : null;

                let resolutionBadge: { label: string; className: string } | null = null;
                if (!currentCoverSrc && audibleCoverDims) {
                  resolutionBadge = {
                    label: 'New cover',
                    className: 'bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-500/40',
                  };
                } else if (currentPixels !== null && audiblePixels !== null) {
                  if (audiblePixels > currentPixels) {
                    resolutionBadge = {
                      label: 'Higher resolution',
                      className: 'bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-500/40',
                    };
                  } else if (audiblePixels === currentPixels) {
                    resolutionBadge = {
                      label: 'Same resolution',
                      className: 'bg-stone-800 text-stone-300 ring-1 ring-stone-700',
                    };
                  } else {
                    resolutionBadge = {
                      label: 'Lower resolution',
                      className: 'bg-amber-500/20 text-amber-300 ring-1 ring-amber-500/40',
                    };
                  }
                }

                const candidateIsRectangular = isRectangularDims(audibleCoverDims);
                const currentIsSquare = Boolean(
                  currentCoverDims && !isRectangularDims(currentCoverDims)
                );

                return (
                  <div
                    onClick={() => toggleField('cover')}
                    className={`cursor-pointer rounded-xl border p-3.5 transition ${
                      selectedFields.cover
                        ? 'border-amber-500/35 bg-amber-500/[0.06]'
                        : 'border-stone-800 bg-stone-950/60 opacity-70 hover:opacity-100'
                    }`}
                  >
                    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                      <label
                        onClick={(e) => e.stopPropagation()}
                        className="flex cursor-pointer items-center gap-2 text-xs font-semibold text-stone-100"
                      >
                        <input
                          id="audible-match-field-cover"
                          name="selectedFields.cover"
                          type="checkbox"
                          checked={selectedFields.cover}
                          onChange={() => toggleField('cover')}
                          className="h-4 w-4 rounded border-stone-700 bg-stone-950 accent-amber-500"
                        />
                        Update Cover Art from {providerLabel}
                      </label>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {candidateIsRectangular && (
                          <span
                            className="rounded-full bg-amber-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-amber-300 ring-1 ring-amber-500/35"
                            title={
                              currentIsSquare
                                ? 'Candidate cover is rectangular while your current cover is square'
                                : 'Candidate cover is rectangular'
                            }
                          >
                            Rectangular
                          </span>
                        )}
                        {resolutionBadge && (
                          <span
                            className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${resolutionBadge.className}`}
                          >
                            {resolutionBadge.label}
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="grid grid-cols-1 items-center gap-3 sm:grid-cols-[1fr_auto_1fr]">
                      {/* Current Cover */}
                      <div className="flex items-center gap-3 rounded-lg border border-stone-800/80 bg-stone-950/70 p-2.5">
                        {currentCoverSrc ? (
                          <a
                            href={currentCoverSrc}
                            target="_blank"
                            rel="noreferrer"
                            onClick={(e) => e.stopPropagation()}
                            title="Open current cover full size"
                            className="h-24 w-24 shrink-0 overflow-hidden rounded-lg border border-stone-700 bg-stone-900 transition hover:border-amber-400"
                          >
                            <img
                              src={currentCoverSrc}
                              alt="Current cover"
                              loading="lazy"
                              decoding="async"
                              onLoad={(e) =>
                                setCurrentCoverDims({
                                  w: e.currentTarget.naturalWidth,
                                  h: e.currentTarget.naturalHeight,
                                })
                              }
                              className="h-full w-full object-cover"
                            />
                          </a>
                        ) : (
                          <div className="flex h-24 w-24 shrink-0 items-center justify-center rounded-lg border border-stone-800 bg-stone-900 text-[10px] text-stone-500">
                            None
                          </div>
                        )}
                        <div className="min-w-0 space-y-0.5">
                          <div className="text-[11px] font-medium uppercase tracking-wider text-stone-400">
                            Current
                          </div>
                          <div className="font-mono text-xs text-stone-200">
                            {currentCoverSrc
                              ? currentCoverDims
                                ? `${currentCoverDims.w} × ${currentCoverDims.h} px`
                                : 'Loading…'
                              : 'No cover'}
                          </div>
                        </div>
                      </div>

                      <div className="hidden justify-center text-stone-500 sm:flex">
                        <ArrowRight className="h-4 w-4" />
                      </div>

                      {/* Audible Cover */}
                      <div className="flex items-center gap-3 rounded-lg border border-amber-500/25 bg-stone-950/70 p-2.5">
                        <a
                          href={selectedMatch.coverUrl}
                          target="_blank"
                          rel="noreferrer"
                          onClick={(e) => e.stopPropagation()}
                          title={`Open ${providerLabel} cover full size`}
                          className="h-24 w-24 shrink-0 overflow-hidden rounded-lg border border-stone-700 bg-stone-900 transition hover:border-amber-400"
                        >
                          <img
                            src={selectedMatch.coverUrl}
                            alt={selectedMatch.title}
                            loading="lazy"
                            decoding="async"
                            onLoad={(e) =>
                              setAudibleCoverDims({
                                w: e.currentTarget.naturalWidth,
                                h: e.currentTarget.naturalHeight,
                              })
                            }
                            className="h-full w-full object-cover"
                          />
                        </a>
                        <div className="min-w-0 space-y-0.5">
                          <div className="text-[11px] font-medium uppercase tracking-wider text-amber-300">
                            {providerLabel}
                          </div>
                          <div className="font-mono text-xs font-semibold text-stone-100">
                            {audibleCoverDims
                              ? `${audibleCoverDims.w} × ${audibleCoverDims.h} px`
                              : 'Loading…'}
                          </div>
                          <div className="text-[10px] text-stone-400">
                            Preserves up to 2400 × 2400 px
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })()}

            {/* Field Comparison Table */}
            <div className="overflow-x-auto rounded-xl border border-stone-800 bg-stone-950/50">
              <table className="w-full border-collapse text-left text-xs">
                <thead className="bg-stone-950 text-[11px] font-semibold text-stone-400">
                  <tr className="border-b border-stone-800">
                    <th className="w-10 px-3 py-2 text-center">Use</th>
                    <th className="w-28 px-3 py-2">Field</th>
                    <th className="px-3 py-2">Current</th>
                    <th className="px-3 py-2 text-amber-300">{providerLabel}</th>
                  </tr>
                </thead>
                <tbody>
                  {previewRows.map((row) => (
                    <tr
                      key={row.key}
                      onClick={() => toggleField(row.key)}
                      className={`cursor-pointer border-b border-stone-800/40 transition last:border-b-0 ${
                        selectedFields[row.key]
                          ? 'bg-amber-500/[0.06] hover:bg-amber-500/10'
                          : 'opacity-60 hover:bg-stone-900/50'
                      }`}
                    >
                      <td className="px-3 py-2 text-center align-top">
                        <input
                          id={`audible-match-field-${row.key}`}
                          name={`selectedFields.${row.key}`}
                          aria-label={`Apply ${row.label}`}
                          type="checkbox"
                          checked={selectedFields[row.key]}
                          onChange={() => toggleField(row.key)}
                          onClick={(e) => e.stopPropagation()}
                          className="mt-0.5 h-3.5 w-3.5 rounded border-stone-700 bg-stone-950 accent-amber-500"
                        />
                      </td>
                      <td className="px-3 py-2 align-top text-[11px] font-medium uppercase tracking-wider text-stone-400">
                        {row.label}
                      </td>
                      <td
                        className={`max-w-xs px-3 py-2 align-top text-stone-400 ${
                          row.mono ? 'font-mono' : ''
                        } ${row.multiline ? 'leading-relaxed' : 'break-words'}`}
                      >
                        {row.current ? (
                          row.key === 'description' ? (
                            <RichText
                              content={row.current}
                              allowLinks={false}
                              className="[&_p]:text-inherit [&_strong]:text-inherit"
                            />
                          ) : (
                            row.current
                          )
                        ) : (
                          <span className="text-stone-600">—</span>
                        )}
                      </td>
                      <td
                        className={`max-w-xs px-3 py-2 align-top text-stone-100 ${
                          row.mono ? 'font-mono' : ''
                        } ${row.multiline ? 'leading-relaxed' : 'break-words'}`}
                      >
                        {row.incoming ? (
                          row.key === 'description' ? (
                            <RichText
                              content={row.incoming}
                              allowLinks={false}
                              className="[&_strong]:text-stone-50"
                            />
                          ) : (
                            <>
                              <span>{row.incoming}</span>
                              {row.key === 'authors' && excludedTranslatorCount > 0 && (
                                <span className="mt-0.5 block text-[11px] text-amber-300/80">
                                  ({excludedTranslatorCount}{' '}
                                  {excludedTranslatorCount === 1 ? 'translator' : 'translators'}{' '}
                                  excluded)
                                </span>
                              )}
                            </>
                          )
                        ) : selectedFields[row.key] && row.current ? (
                          <span className="text-amber-400/90">— (clears field)</span>
                        ) : (
                          <span className="text-stone-600">—</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
