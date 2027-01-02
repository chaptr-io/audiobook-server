import { type FormEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import type { SelectOption } from '../ui/Select';
import { ApiError, api } from '../../lib/api';
import {
  AUDIBLE_REGION_OPTIONS,
  readStoredAudibleRegion,
  writeStoredAudibleRegion,
} from '../../lib/external-links';
import { libraryPaths } from '../../lib/library-routes';
import type {
  AudibleRegion,
  DiscoverBookCandidate,
  DiscoverSeriesCandidate,
  LibrarySummary,
  SeriesDiscoveryProvider,
} from '../../types/api';

type ResultFilter = 'all' | 'series' | 'books';

export const AUTO_LIBRARY_VALUE = '__auto__';

interface UseAddSeriesDiscoveryOptions {
  activeLibraryId: string | null;
  libraries: LibrarySummary[];
  isOnline: boolean;
  onEmptyResults?: (trimmedQuery: string) => void;
}

export function useAddSeriesDiscovery({
  activeLibraryId,
  libraries,
  isOnline,
  onEmptyResults,
}: UseAddSeriesDiscoveryOptions) {
  const [searchParams, setSearchParams] = useSearchParams();

  const tabParam = searchParams.get('tab');
  const urlQ = (searchParams.get('q') ?? '').trim();

  const [queryInput, setQueryInput] = useState(urlQ);
  const [searchedQuery, setSearchedQuery] = useState(urlQ);
  const [resultFilter, setResultFilter] = useState<ResultFilter>(() =>
    tabParam === 'series' && urlQ ? 'series' : 'all'
  );

  const hasMultipleLibraries = libraries.length > 1;
  const fallbackLibraryId = activeLibraryId ?? libraries[0]?.id ?? '';
  const libraryById = useMemo(() => new Map(libraries.map((lib) => [lib.id, lib])), [libraries]);

  const [region, setRegion] = useState<AudibleRegion>(() => readStoredAudibleRegion());
  const [selectedLibraryMode, setSelectedLibraryMode] = useState<string>(() =>
    libraries.length > 1 ? AUTO_LIBRARY_VALUE : (activeLibraryId ?? libraries[0]?.id ?? '')
  );
  const [cardLibraryOverrides, setCardLibraryOverrides] = useState<Record<string, string>>({});
  const [enabledProviders, setEnabledProviders] = useState<SeriesDiscoveryProvider[]>([
    'audible',
    'hardcover',
  ]);
  const [hasHardcover, setHasHardcover] = useState<boolean | null>(null);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [providerErrors, setProviderErrors] = useState<
    Array<{ provider: SeriesDiscoveryProvider; message: string }>
  >([]);
  const [seriesCandidates, setSeriesCandidates] = useState<DiscoverSeriesCandidate[]>([]);
  const [bookCandidates, setBookCandidates] = useState<DiscoverBookCandidate[]>([]);
  const [hasSearched, setHasSearched] = useState(false);

  const fixedLibraryId =
    selectedLibraryMode === AUTO_LIBRARY_VALUE ? null : selectedLibraryMode || null;

  const paths = useMemo(
    () => libraryPaths(fixedLibraryId || fallbackLibraryId),
    [fixedLibraryId, fallbackLibraryId]
  );

  const onEmptyResultsRef = useRef(onEmptyResults);
  onEmptyResultsRef.current = onEmptyResults;

  // Keep library selector valid as libraries load or change
  useEffect(() => {
    if (hasMultipleLibraries && !selectedLibraryMode) {
      setSelectedLibraryMode(AUTO_LIBRARY_VALUE);
    } else if (
      !hasMultipleLibraries &&
      (selectedLibraryMode === AUTO_LIBRARY_VALUE || !selectedLibraryMode) &&
      fallbackLibraryId
    ) {
      setSelectedLibraryMode(fallbackLibraryId);
    }
  }, [hasMultipleLibraries, selectedLibraryMode, fallbackLibraryId]);

  const abortRef = useRef<AbortController | null>(null);
  const searchSeqRef = useRef(0);

  const runSearch = useCallback(
    async (q: string, targetRegion: AudibleRegion, providers: SeriesDiscoveryProvider[]) => {
      const trimmed = q.trim();
      const seq = ++searchSeqRef.current;
      abortRef.current?.abort();
      if (!trimmed) {
        setLoading(false);
        setSeriesCandidates([]);
        setBookCandidates([]);
        setCardLibraryOverrides({});
        setProviderErrors([]);
        setError(null);
        setHasSearched(false);
        setSearchedQuery('');
        return;
      }

      const controller = new AbortController();
      abortRef.current = controller;
      setLoading(true);
      setCardLibraryOverrides({});
      setError(null);
      setProviderErrors([]);
      setSearchedQuery(trimmed);
      setHasSearched(true);

      try {
        const [seriesResult, booksResult] = await Promise.allSettled([
          api.discoverSeries({
            q: trimmed,
            region: targetRegion,
            providers,
            signal: controller.signal,
          }),
          api.discoverBooks({
            q: trimmed,
            region: targetRegion,
            providers,
            signal: controller.signal,
          }),
        ]);
        if (controller.signal.aborted || seq !== searchSeqRef.current) return;

        const nextSeries = seriesResult.status === 'fulfilled' ? seriesResult.value.candidates : [];
        const nextBooks = booksResult.status === 'fulfilled' ? booksResult.value.candidates : [];
        setSeriesCandidates(nextSeries);
        setBookCandidates(nextBooks);
        setResultFilter((prev) => {
          if (prev === 'series' && nextSeries.length === 0 && nextBooks.length > 0) {
            return 'all';
          }
          if (prev === 'books' && nextBooks.length === 0 && nextSeries.length > 0) {
            return 'all';
          }
          return prev;
        });

        const mergedProviderErrors: Array<{ provider: SeriesDiscoveryProvider; message: string }> =
          [];
        const seenErrors = new Set<string>();
        for (const result of [seriesResult, booksResult]) {
          if (result.status === 'fulfilled') {
            for (const pe of result.value.providerErrors) {
              const key = `${pe.provider}:${pe.message}`;
              if (!seenErrors.has(key)) {
                seenErrors.add(key);
                mergedProviderErrors.push(pe);
              }
            }
          }
        }
        setProviderErrors(mergedProviderErrors);

        if (seriesResult.status === 'fulfilled') {
          setHasHardcover(seriesResult.value.hasHardcover);
        } else if (booksResult.status === 'fulfilled') {
          setHasHardcover(booksResult.value.hasHardcover);
        }

        if (seriesResult.status === 'rejected' && booksResult.status === 'rejected') {
          const err = seriesResult.reason;
          setError(err instanceof ApiError ? err.message : 'Failed to search providers');
        } else if (seriesResult.status === 'rejected') {
          const err = seriesResult.reason;
          setError(
            `Series search failed: ${err instanceof ApiError ? err.message : 'Unknown error'}`
          );
        } else if (booksResult.status === 'rejected') {
          const err = booksResult.reason;
          setError(
            `Book search failed: ${err instanceof ApiError ? err.message : 'Unknown error'}`
          );
        }

        if (nextSeries.length === 0 && nextBooks.length === 0) {
          onEmptyResultsRef.current?.(trimmed);
        }
      } finally {
        if (seq === searchSeqRef.current) {
          setLoading(false);
        }
      }
    },
    []
  );

  // Keep query input and series filter synced when navigating to a new ?q=... URL parameter
  useEffect(() => {
    setQueryInput(urlQ);
    if (tabParam === 'series' && urlQ) {
      setResultFilter('series');
    }
  }, [urlQ, tabParam]);

  // Auto-search when navigating with ?q=... or changing region/providers
  useEffect(() => {
    if (urlQ && isOnline) {
      void runSearch(urlQ, region, enabledProviders);
    } else {
      abortRef.current?.abort();
      ++searchSeqRef.current;
      setLoading(false);
      if (!urlQ) {
        setSeriesCandidates([]);
        setBookCandidates([]);
        setProviderErrors([]);
        setError(null);
        setHasSearched(false);
        setSearchedQuery('');
      }
    }
    return () => {
      abortRef.current?.abort();
    };
  }, [urlQ, region, enabledProviders, isOnline, runSearch]);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const trimmed = queryInput.trim();
    if (!trimmed) return;
    setResultFilter('all');
    const next = new URLSearchParams(searchParams);
    next.delete('tab');
    next.set('q', trimmed);
    setSearchParams(next, { replace: true });
    if (trimmed === urlQ) {
      void runSearch(trimmed, region, enabledProviders);
    }
  };

  const handleClearQuery = () => {
    setQueryInput('');
    const next = new URLSearchParams(searchParams);
    next.delete('q');
    setSearchParams(next, { replace: true });
  };

  const handleRegionChange = (nextRegion: AudibleRegion) => {
    setRegion(nextRegion);
    writeStoredAudibleRegion(nextRegion);
  };

  const handleTopLibraryChange = (nextMode: string) => {
    setSelectedLibraryMode(nextMode);
    setCardLibraryOverrides({});
  };

  const setCardLibraryOverride = useCallback((cardKey: string, nextLibId: string) => {
    setCardLibraryOverrides((prev) => ({
      ...prev,
      [cardKey]: nextLibId,
    }));
  }, []);

  const resolveCardTarget = useCallback(
    (cardKey: string, suggestedLibraryId: string | null) => {
      if (!hasMultipleLibraries) {
        return { libraryId: fallbackLibraryId, isAutoMatched: false, isOverridden: false };
      }
      const overrideId = cardLibraryOverrides[cardKey];
      if (overrideId && libraryById.has(overrideId)) {
        return { libraryId: overrideId, isAutoMatched: false, isOverridden: true };
      }
      if (fixedLibraryId && libraryById.has(fixedLibraryId)) {
        return { libraryId: fixedLibraryId, isAutoMatched: false, isOverridden: false };
      }
      if (suggestedLibraryId && libraryById.has(suggestedLibraryId)) {
        return { libraryId: suggestedLibraryId, isAutoMatched: true, isOverridden: false };
      }
      return { libraryId: fallbackLibraryId, isAutoMatched: false, isOverridden: false };
    },
    [hasMultipleLibraries, fallbackLibraryId, cardLibraryOverrides, libraryById, fixedLibraryId]
  );

  const toggleProvider = (provider: SeriesDiscoveryProvider) => {
    setEnabledProviders((prev) => {
      const has = prev.includes(provider);
      if (has) {
        if (prev.length <= 1) return prev;
        return prev.filter((p) => p !== provider);
      }
      return [...prev, provider];
    });
  };

  const switchToSeriesSearch = (seriesName: string) => {
    setResultFilter('series');
    const next = new URLSearchParams(searchParams);
    next.set('tab', 'series');
    next.set('q', seriesName);
    setSearchParams(next, { replace: false });
  };

  const regionOptions: SelectOption<AudibleRegion>[] = useMemo(
    () =>
      AUDIBLE_REGION_OPTIONS.map((opt) => ({
        value: opt.value,
        label: opt.label,
      })),
    []
  );

  const perCardLibraryOptions: SelectOption<string>[] = useMemo(
    () =>
      libraries.map((lib) => ({
        value: lib.id,
        label: lib.name,
      })),
    [libraries]
  );

  const libraryOptions: SelectOption<string>[] = useMemo(() => {
    if (!hasMultipleLibraries) return perCardLibraryOptions;
    return [
      {
        value: AUTO_LIBRARY_VALUE,
        label: 'Auto library',
        title:
          'Automatically choose target library per item based on genres, authors, series, and routing rules',
      },
      ...perCardLibraryOptions,
    ];
  }, [hasMultipleLibraries, perCardLibraryOptions]);

  return {
    tabParam,
    queryInput,
    setQueryInput,
    searchedQuery,
    resultFilter,
    setResultFilter,
    hasMultipleLibraries,
    fallbackLibraryId,
    libraryById,
    fixedLibraryId,
    paths,
    region,
    selectedLibraryMode,
    enabledProviders,
    hasHardcover,
    loading,
    error,
    providerErrors,
    seriesCandidates,
    bookCandidates,
    hasSearched,
    regionOptions,
    perCardLibraryOptions,
    libraryOptions,
    runSearch,
    handleSubmit,
    handleClearQuery,
    handleRegionChange,
    handleTopLibraryChange,
    setCardLibraryOverride,
    resolveCardTarget,
    toggleProvider,
    switchToSeriesSearch,
  };
}
