import { type FormEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQuickMatchProviderOptions } from '../../../hooks/useQuickMatchProviderOptions';
import { ApiError, api } from '../../../lib/api';
import {
  isValidAudibleRegion,
  readStoredAudibleRegion,
  writeStoredAudibleRegion,
} from '../../../lib/external-links';
import { FALLBACK_MATCH_CONFIDENCE, resolveMatchConfidence } from '../../../lib/match-field-diff';
import { DEFAULT_MATCH_PROVIDER } from '../../../lib/metadata-providers';
import type {
  AudibleBookMatch,
  AudibleMatchConfidence,
  AudibleRegion,
  AudibleSearchInfo,
  AudioIdentifyResult,
  BookDetail,
  QuickMatchProvider,
} from '../../../types/api';
import { buildAudioSearchParams } from '../../shared/AudioIdentifyPanel';

export interface BookMatchSearchOptions {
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
}

export interface UseBookMatchSearchParams {
  detail: BookDetail;
  initialRegion?: AudibleRegion;
  onRegionChange?: (region: AudibleRegion) => void;
  onBeforeSearch?: () => void;
  onBookChange?: () => void;
}

export function useBookMatchSearch({
  detail,
  initialRegion,
  onRegionChange,
  onBeforeSearch,
  onBookChange,
}: UseBookMatchSearchParams) {
  const [provider, setProvider] = useState<QuickMatchProvider>(DEFAULT_MATCH_PROVIDER);
  const initialRegionRef = useRef(initialRegion);
  initialRegionRef.current = initialRegion;
  const detailRef = useRef(detail);
  detailRef.current = detail;
  const onBeforeSearchRef = useRef(onBeforeSearch);
  onBeforeSearchRef.current = onBeforeSearch;
  const onBookChangeRef = useRef(onBookChange);
  onBookChangeRef.current = onBookChange;

  const [searchTitle, setSearchTitle] = useState(detail.title);
  const [searchAuthor, setSearchAuthor] = useState(detail.author ?? '');
  const [searchNarrator, setSearchNarrator] = useState(detail.narrator ?? '');
  const [searchPublisher, setSearchPublisher] = useState(detail.publisher ?? '');
  const [searchSeries, setSearchSeries] = useState(
    detail.seriesList[0]?.name ?? detail.series ?? ''
  );
  const [searchSeriesIndex, setSearchSeriesIndex] = useState(
    detail.seriesList[0]?.sequence ?? detail.seriesIndex ?? ''
  );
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
  const searchAbortRef = useRef<AbortController | null>(null);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [hasSearched, setHasSearched] = useState(false);
  const [results, setResults] = useState<AudibleBookMatch[]>([]);
  const [confidences, setConfidences] = useState<Record<string, AudibleMatchConfidence>>({});
  const [searchInfo, setSearchInfo] = useState<AudibleSearchInfo | null>(null);
  const [lastSearchMode, setLastSearchMode] = useState<'auto' | 'manual'>('auto');
  const searchSeqRef = useRef(0);

  const isEbookOnly = detail.hasAudio === false;
  const isCombo = !isEbookOnly && (detail.ebooks?.length ?? 0) > 0;
  const [matchMediaType, setMatchMediaType] = useState<'audiobook' | 'ebook'>(
    isEbookOnly ? 'ebook' : 'audiobook'
  );
  const isEbookMode = isEbookOnly || matchMediaType === 'ebook';
  const providerOptions = useQuickMatchProviderOptions(true, isEbookMode ? 'ebook' : 'audiobook');

  const baseProviderLabel =
    provider === 'auto'
      ? 'Auto'
      : (providerOptions.find((p) => p.value === provider)?.label ?? 'Auto');

  const runSearch = useCallback(
    async (opts: BookMatchSearchOptions) => {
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
      onBeforeSearchRef.current?.();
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
    onBookChangeRef.current?.();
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

  const hasCurrentManualInput = (nextProvider: QuickMatchProvider) => {
    const nextAsin = nextProvider === 'audible' || nextProvider === 'auto' ? searchAsin : undefined;
    const nextIsbn = nextProvider !== 'audible' ? searchIsbn : undefined;
    return {
      nextAsin,
      nextIsbn,
      hasManualInput: Boolean(
        searchTitle.trim() ||
        searchAuthor.trim() ||
        searchNarrator.trim() ||
        searchPublisher.trim() ||
        searchSeries.trim() ||
        nextAsin?.trim() ||
        nextIsbn?.trim()
      ),
    };
  };

  const handleProviderChange = (next: QuickMatchProvider) => {
    setProvider(next);
    const { nextAsin, nextIsbn, hasManualInput } = hasCurrentManualInput(next);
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
  };

  const handleRegionChange = (next: string) => {
    if (!isValidAudibleRegion(next)) return;
    setRegion(next);
    writeStoredAudibleRegion(next);
    onRegionChange?.(next);
    const { nextAsin, nextIsbn, hasManualInput } = hasCurrentManualInput(provider);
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
  };

  const handleMediaTypeChange = (nextMediaType: 'audiobook' | 'ebook') => {
    if (nextMediaType === 'audiobook') {
      if (!isEbookMode) return;
      setMatchMediaType('audiobook');
      void runSearch({
        mode: 'auto',
        region,
        provider,
        mediaType: 'audiobook',
      });
      return;
    }
    if (isEbookMode) return;
    const nextProvider: QuickMatchProvider =
      provider === 'audible' || provider === 'librivox' || provider === 'internet_archive'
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
  };

  const handleAutoIdentifierChange = (val: string) => {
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
  };

  const handleClearAutoIdentifier = () => {
    setSearchAsin('');
    setSearchIsbn('');
  };

  const handleUseAudioForSearch = (detected: AudioIdentifyResult) => {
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
  };

  const handleClearAsinAndSearch = () => {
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
  };

  const handleRetryWithoutAuthor = () => {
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
  };

  const handleRunSmartMatch = () => {
    void runSearch({ mode: 'auto', region });
  };

  const scoredResults = useMemo(
    () =>
      results.map((match) => ({
        match,
        confidence: resolveMatchConfidence(match, confidences) ?? FALLBACK_MATCH_CONFIDENCE,
      })),
    [results, confidences]
  );

  return {
    provider,
    region,
    searchTitle,
    setSearchTitle,
    searchAuthor,
    setSearchAuthor,
    searchNarrator,
    setSearchNarrator,
    searchPublisher,
    setSearchPublisher,
    searchSeries,
    setSearchSeries,
    searchSeriesIndex,
    setSearchSeriesIndex,
    searchAsin,
    setSearchAsin,
    searchIsbn,
    setSearchIsbn,
    searching,
    searchError,
    setSearchError,
    hasSearched,
    results,
    scoredResults,
    searchInfo,
    lastSearchMode,
    isEbookOnly,
    isCombo,
    isEbookMode,
    providerOptions,
    baseProviderLabel,
    handleSubmitSearch,
    handleProviderChange,
    handleRegionChange,
    handleMediaTypeChange,
    handleAutoIdentifierChange,
    handleClearAutoIdentifier,
    handleUseAudioForSearch,
    handleClearAsinAndSearch,
    handleRetryWithoutAuthor,
    handleRunSmartMatch,
  };
}
