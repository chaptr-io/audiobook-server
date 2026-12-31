import { Tabs } from '@base-ui/react/tabs';
import {
  AlertCircle,
  ArrowRight,
  BookOpen,
  CalendarClock,
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  ExternalLink,
  Layers,
  Loader2,
  Mic,
  Plus,
  Route,
  Search,
  Sparkles,
  Trash2,
  UserRound,
} from 'lucide-react';
import { type FormEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { RatingBadge } from '../components/shared/RatingBadge';
import { SmartRoutingRulesModal } from '../components/shared/SmartRoutingRulesModal';
import { ClearableInput } from '../components/ui/ClearableInput';
import { DateInput } from '../components/ui/DateInput';
import { PageHeader } from '../components/ui/PageHeader';
import { Select, type SelectOption } from '../components/ui/Select';
import { useIsOnline } from '../context/DownloadsContext';
import { useHeaderBackAction } from '../context/HeaderBackContext';
import { ApiError, api } from '../lib/api';
import {
  AUDIBLE_REGION_OPTIONS,
  readStoredAudibleRegion,
  writeStoredAudibleRegion,
} from '../lib/external-links';
import { formatDuration, formatPublishedDate } from '../lib/format';
import { getSuggestionBadgeClass } from '../lib/inbox-helpers';
import { libraryPaths } from '../lib/library-routes';
import type {
  AudibleRegion,
  DiscoverBookCandidate,
  DiscoverSeriesCandidate,
  LibrarySummary,
  SeriesDiscoveryProvider,
} from '../types/api';

export type AddNewTab = 'books' | 'series';
type ResultFilter = 'all' | 'series' | 'books';

const AUTO_LIBRARY_VALUE = '__auto__';

export interface AddSeriesPageProps {
  activeLibraryId: string | null;
  libraries: LibrarySummary[];
  defaultTab?: AddNewTab;
  onSeriesChanged: () => void;
}

interface TrackedSeriesOverride {
  seriesId: string;
  libraryId: string | null;
  bookCount: number;
  missingCount: number | null;
  warning: string | null;
}

interface TrackedBookOverride {
  id: string;
  libraryId: string | null;
}

function DiscoveryProviderPill({
  provider,
  href,
  entryTitle,
}: {
  provider: SeriesDiscoveryProvider;
  href: string | null | undefined;
  entryTitle: string;
}) {
  const label = provider === 'audible' ? 'Audible' : 'Hardcover';
  if (href) {
    return (
      <a
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        title={`Open on ${label}`}
        aria-label={`Open ${entryTitle} on ${label}`}
        className="inline-flex items-center gap-1 rounded-full border border-stone-700/80 bg-stone-800/80 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-stone-300 transition hover:border-amber-500/50 hover:bg-stone-800 hover:text-amber-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/60"
      >
        <span>{label}</span>
        <ExternalLink className="h-2.5 w-2.5 opacity-75" aria-hidden="true" />
      </a>
    );
  }
  return (
    <span className="rounded-full border border-stone-700/80 bg-stone-800/80 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-stone-300">
      {label}
    </span>
  );
}

function CandidateCoverCollage({ coverUrls, name }: { coverUrls: string[]; name: string }) {
  const shown = coverUrls.slice(0, 4);
  if (shown.length === 0) {
    return (
      <div className="flex h-full w-full items-center justify-center bg-stone-900 text-stone-500">
        <Layers className="h-8 w-8" aria-hidden="true" />
      </div>
    );
  }
  if (shown.length === 1) {
    return (
      <img
        src={shown[0]}
        alt={`${name} cover`}
        loading="lazy"
        decoding="async"
        className="h-full w-full object-cover"
      />
    );
  }
  return (
    <div className="grid h-full w-full grid-cols-2 grid-rows-2 gap-0.5 bg-stone-950">
      {shown.map((url, idx) => (
        <img
          key={`${url}-${idx}`}
          src={url}
          alt=""
          loading="lazy"
          decoding="async"
          className="h-full w-full object-cover"
        />
      ))}
    </div>
  );
}

export function AddSeriesPage({
  activeLibraryId,
  libraries,
  defaultTab = 'books',
  onSeriesChanged,
}: AddSeriesPageProps) {
  const [searchParams, setSearchParams] = useSearchParams();
  const isOnline = useIsOnline();

  const tabParam = searchParams.get('tab');
  const initialType: AddNewTab =
    tabParam === 'books' || tabParam === 'series' ? tabParam : defaultTab;

  const urlQ = (searchParams.get('q') ?? '').trim();

  const [queryInput, setQueryInput] = useState(urlQ);
  const [searchedQuery, setSearchedQuery] = useState(urlQ);
  const [resultFilter, setResultFilter] = useState<ResultFilter>(() =>
    tabParam === 'series' && urlQ ? 'series' : 'all'
  );
  const [manualType, setManualType] = useState<AddNewTab>(initialType);
  const hasMultipleLibraries = libraries.length > 1;
  const fallbackLibraryId = activeLibraryId ?? libraries[0]?.id ?? '';
  const libraryById = useMemo(() => new Map(libraries.map((lib) => [lib.id, lib])), [libraries]);

  const [region, setRegion] = useState<AudibleRegion>(() => readStoredAudibleRegion());
  const [selectedLibraryMode, setSelectedLibraryMode] = useState<string>(() =>
    libraries.length > 1 ? AUTO_LIBRARY_VALUE : (activeLibraryId ?? libraries[0]?.id ?? '')
  );
  const [cardLibraryOverrides, setCardLibraryOverrides] = useState<Record<string, string>>({});
  const [manualLibraryId, setManualLibraryId] = useState<string>(
    () => activeLibraryId ?? libraries[0]?.id ?? ''
  );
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

  // Series tracking state
  const [expandedKeys, setExpandedKeys] = useState<Set<string>>(() => new Set());
  const [trackingSeriesKey, setTrackingSeriesKey] = useState<string | null>(null);
  const [trackSeriesErrors, setTrackSeriesErrors] = useState<Record<string, string>>({});
  const [trackedSeriesOverrides, setTrackedSeriesOverrides] = useState<
    Record<string, TrackedSeriesOverride>
  >({});

  // Book tracking state
  const [trackingBookKey, setTrackingBookKey] = useState<string | null>(null);
  const [removingBookKey, setRemovingBookKey] = useState<string | null>(null);
  const [trackBookErrors, setTrackBookErrors] = useState<Record<string, string>>({});
  const [trackedBookOverrides, setTrackedBookOverrides] = useState<
    Record<string, TrackedBookOverride | null>
  >({});

  // Manual series fallback state
  const [manualOpen, setManualOpen] = useState(false);
  const [routingRulesOpen, setRoutingRulesOpen] = useState(false);
  const [manualSeriesName, setManualSeriesName] = useState('');
  const [manualSeriesAuthor, setManualSeriesAuthor] = useState('');
  const [manualSeriesSubmitting, setManualSeriesSubmitting] = useState(false);
  const [manualSeriesError, setManualSeriesError] = useState<string | null>(null);
  const [manualSeriesSuccess, setManualSeriesSuccess] = useState<{
    id: string;
    name: string;
    libraryId: string | null;
    warning: string | null;
  } | null>(null);

  // Manual book fallback state
  const [manualBookTitle, setManualBookTitle] = useState('');
  const [manualBookAuthor, setManualBookAuthor] = useState('');
  const [manualBookSeries, setManualBookSeries] = useState('');
  const [manualBookSequence, setManualBookSequence] = useState('');
  const [manualBookPublishedDate, setManualBookPublishedDate] = useState('');
  const [manualBookSubmitting, setManualBookSubmitting] = useState(false);
  const [manualBookError, setManualBookError] = useState<string | null>(null);
  const [manualBookSuccess, setManualBookSuccess] = useState<{
    id: string;
    title: string;
    libraryId: string | null;
    isUpcoming: boolean;
  } | null>(null);

  const fixedLibraryId =
    selectedLibraryMode === AUTO_LIBRARY_VALUE ? null : selectedLibraryMode || null;

  const paths = useMemo(
    () => libraryPaths(fixedLibraryId || fallbackLibraryId),
    [fixedLibraryId, fallbackLibraryId]
  );

  useHeaderBackAction({
    to: initialType === 'series' ? paths.series : paths.books,
    label: initialType === 'series' ? 'Back to Series' : 'Back to Library',
  });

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

  useEffect(() => {
    if (fixedLibraryId && libraryById.has(fixedLibraryId)) {
      setManualLibraryId(fixedLibraryId);
    } else if ((!manualLibraryId || !libraryById.has(manualLibraryId)) && fallbackLibraryId) {
      setManualLibraryId(fallbackLibraryId);
    }
  }, [fixedLibraryId, libraryById, manualLibraryId, fallbackLibraryId]);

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
          setManualBookTitle((prev) => prev || trimmed);
          setManualSeriesName((prev) => prev || trimmed);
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

  const handleRegionChange = (nextRegion: AudibleRegion) => {
    setRegion(nextRegion);
    writeStoredAudibleRegion(nextRegion);
  };

  const handleTopLibraryChange = (nextMode: string) => {
    setSelectedLibraryMode(nextMode);
    setCardLibraryOverrides({});
  };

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

  const toggleExpanded = (key: string) => {
    setExpandedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const handleTrackSeriesCandidate = async (
    candidate: DiscoverSeriesCandidate,
    targetLibraryId: string
  ) => {
    if (!isOnline || trackingSeriesKey) return;
    setTrackingSeriesKey(candidate.key);
    setTrackSeriesErrors((prev) => {
      const next = { ...prev };
      delete next[candidate.key];
      return next;
    });
    const resolvedLibId = targetLibraryId || null;
    try {
      const res = await api.trackSeries({
        name: candidate.name,
        authorHint: candidate.primaryAuthor,
        description: candidate.description,
        libraryId: resolvedLibId,
        region,
        discoveredBooks: candidate.books,
      });
      setTrackedSeriesOverrides((prev) => ({
        ...prev,
        [candidate.key]: {
          seriesId: res.series.id,
          libraryId: res.series.trackedLibraryId ?? resolvedLibId,
          bookCount: res.series.bookCount,
          missingCount: res.series.audibleMissingCount,
          warning: res.audibleWarning,
        },
      }));
      onSeriesChanged();
    } catch (err) {
      setTrackSeriesErrors((prev) => ({
        ...prev,
        [candidate.key]: err instanceof ApiError ? err.message : 'Failed to track series',
      }));
    } finally {
      setTrackingSeriesKey(null);
    }
  };

  const handleTrackBookCandidate = async (
    candidate: DiscoverBookCandidate,
    targetLibraryId: string
  ) => {
    if (!isOnline || trackingBookKey) return;
    setTrackingBookKey(candidate.key);
    setTrackBookErrors((prev) => {
      const next = { ...prev };
      delete next[candidate.key];
      return next;
    });
    const resolvedLibId = targetLibraryId || null;
    try {
      const res = await api.createTrackedBook({
        title: candidate.title,
        subtitle: candidate.subtitle,
        authors: candidate.authors,
        narrators: candidate.narrators,
        seriesName: candidate.seriesName,
        seriesSequence: candidate.seriesSequence,
        description: candidate.description,
        publishedDate: candidate.publishedDate,
        publishedYear: candidate.publishedYear,
        durationSec: candidate.durationSec,
        coverUrl: candidate.coverUrl,
        asin: candidate.asin,
        isbn: candidate.isbn,
        audibleUrl: candidate.audibleUrl,
        region: candidate.region,
        source: candidate.source,
        externalId: candidate.externalId,
        rating: candidate.rating,
        ratingCount: candidate.ratingCount,
        libraryId: resolvedLibId,
      });
      setTrackedBookOverrides((prev) => ({
        ...prev,
        [candidate.key]: {
          id: res.book.id,
          libraryId: res.book.libraryId ?? resolvedLibId,
        },
      }));
      onSeriesChanged();
    } catch (err) {
      setTrackBookErrors((prev) => ({
        ...prev,
        [candidate.key]: err instanceof ApiError ? err.message : 'Failed to track book',
      }));
    } finally {
      setTrackingBookKey(null);
    }
  };

  const handleRemoveTrackedBookCandidate = async (candidateKey: string, trackedId: string) => {
    if (!isOnline || removingBookKey) return;
    setRemovingBookKey(candidateKey);
    setTrackBookErrors((prev) => {
      const next = { ...prev };
      delete next[candidateKey];
      return next;
    });
    try {
      await api.deleteTrackedBook(trackedId);
      setTrackedBookOverrides((prev) => ({
        ...prev,
        [candidateKey]: null,
      }));
      onSeriesChanged();
    } catch (err) {
      setTrackBookErrors((prev) => ({
        ...prev,
        [candidateKey]: err instanceof ApiError ? err.message : 'Failed to remove tracked book',
      }));
    } finally {
      setRemovingBookKey(null);
    }
  };

  const handleManualSeriesTrack = async (e: FormEvent) => {
    e.preventDefault();
    const trimmedName = manualSeriesName.trim();
    if (!trimmedName || !isOnline || manualSeriesSubmitting) return;
    setManualSeriesSubmitting(true);
    setManualSeriesError(null);
    setManualSeriesSuccess(null);
    const targetLibId = manualLibraryId || fallbackLibraryId || null;
    try {
      const res = await api.trackSeries({
        name: trimmedName,
        authorHint: manualSeriesAuthor.trim() || null,
        libraryId: targetLibId,
        region,
      });
      setManualSeriesSuccess({
        id: res.series.id,
        name: res.series.name,
        libraryId: res.series.trackedLibraryId ?? targetLibId,
        warning: res.audibleWarning,
      });
      setManualSeriesName('');
      setManualSeriesAuthor('');
      onSeriesChanged();
    } catch (err) {
      setManualSeriesError(err instanceof ApiError ? err.message : 'Failed to add tracked series');
    } finally {
      setManualSeriesSubmitting(false);
    }
  };

  const handleManualBookTrack = async (e: FormEvent) => {
    e.preventDefault();
    const trimmedTitle = manualBookTitle.trim();
    if (!trimmedTitle || !isOnline || manualBookSubmitting) return;
    setManualBookSubmitting(true);
    setManualBookError(null);
    setManualBookSuccess(null);
    const targetLibId = manualLibraryId || fallbackLibraryId || null;
    try {
      const authors = manualBookAuthor
        .split(/[,;]+/)
        .map((a) => a.trim())
        .filter(Boolean);
      const res = await api.createTrackedBook({
        title: trimmedTitle,
        authors,
        seriesName: manualBookSeries.trim() || null,
        seriesSequence: manualBookSequence.trim() || null,
        publishedDate: manualBookPublishedDate.trim() || null,
        libraryId: targetLibId,
        region,
        source: 'manual',
      });
      setManualBookSuccess({
        id: res.book.id,
        title: res.book.title,
        libraryId: res.book.libraryId ?? targetLibId,
        isUpcoming: res.book.isUpcoming,
      });
      setManualBookTitle('');
      setManualBookAuthor('');
      setManualBookSeries('');
      setManualBookSequence('');
      setManualBookPublishedDate('');
      onSeriesChanged();
    } catch (err) {
      setManualBookError(err instanceof ApiError ? err.message : 'Failed to track book');
    } finally {
      setManualBookSubmitting(false);
    }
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

  const totalCandidatesCount = seriesCandidates.length + bookCandidates.length;
  const showSeriesSection =
    (resultFilter === 'all' || resultFilter === 'series') && seriesCandidates.length > 0;
  const showBooksSection =
    (resultFilter === 'all' || resultFilter === 'books') && bookCandidates.length > 0;

  return (
    <div className="space-y-5 pb-10">
      <PageHeader
        singleRow
        innerClassName="mx-auto max-w-6xl"
        left={<h1 className="truncate text-lg font-bold text-stone-100">Add New</h1>}
        controls={
          <div className="flex shrink-0 items-center gap-2">
            {hasMultipleLibraries && (
              <button
                type="button"
                onClick={() => setRoutingRulesOpen(true)}
                disabled={!isOnline}
                title="Smart Routing Rules"
                aria-label="Smart Routing Rules"
                className="inline-flex h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl border border-stone-800 bg-stone-900 px-3 text-xs font-semibold text-stone-200 transition hover:border-amber-500/40 hover:text-amber-300 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Route className="h-3.5 w-3.5 text-amber-400" aria-hidden="true" />
                <span className="hidden sm:inline">Routing Rules</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setManualOpen((prev) => !prev);
                if (!manualSeriesName && queryInput.trim()) {
                  setManualSeriesName(queryInput.trim());
                }
                if (!manualBookTitle && queryInput.trim()) {
                  setManualBookTitle(queryInput.trim());
                }
              }}
              className="inline-flex h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl border border-stone-800 bg-stone-900 px-3 text-xs font-semibold text-stone-200 transition hover:border-amber-500/40 hover:text-amber-300"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{manualOpen ? 'Hide manual' : 'Add manually'}</span>
            </button>
          </div>
        }
      />

      <div className="mx-auto max-w-6xl space-y-4">
        <form onSubmit={handleSubmit} className="flex items-center gap-2">
          <div className="relative min-w-0 flex-1">
            <ClearableInput
              id="add-new-search"
              name="q"
              type="text"
              value={queryInput}
              onChange={(e) => setQueryInput(e.target.value)}
              onClear={() => {
                setQueryInput('');
                const next = new URLSearchParams(searchParams);
                next.delete('q');
                setSearchParams(next, { replace: true });
              }}
              clearLabel="Clear search"
              placeholder="Search by book title, series name, author, or ASIN…"
              leftAdornment={
                <Search
                  className="pointer-events-none absolute left-3.5 top-1/2 z-10 h-4 w-4 -translate-y-1/2 text-stone-500"
                  aria-hidden="true"
                />
              }
              className="w-full rounded-xl border border-stone-800 bg-stone-900/90 py-2 pl-10 text-sm text-stone-100 placeholder-stone-500 outline-none focus:border-amber-500/60 focus:ring-2 focus:ring-amber-500/15"
            />
          </div>
          <button
            type="submit"
            disabled={!isOnline || loading || !queryInput.trim()}
            className="inline-flex h-10 shrink-0 items-center justify-center gap-2 rounded-xl bg-amber-500 px-4 text-sm font-semibold text-stone-950 transition hover:bg-amber-400 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {loading ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              <Search className="h-4 w-4" aria-hidden="true" />
            )}
            <span className="hidden sm:inline">Search</span>
          </button>
        </form>

        {/* Target library, region, and provider filters */}
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-stone-400">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-medium text-stone-500">Providers:</span>
            <button
              type="button"
              onClick={() => toggleProvider('audible')}
              className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-medium transition ${
                enabledProviders.includes('audible')
                  ? 'border-amber-500/40 bg-amber-500/15 text-amber-300'
                  : 'border-stone-800 bg-stone-900 text-stone-400 hover:border-stone-700 hover:text-stone-200'
              }`}
            >
              {enabledProviders.includes('audible') && (
                <Check className="h-3 w-3" aria-hidden="true" />
              )}
              Audible
            </button>
            {hasHardcover !== false && (
              <button
                type="button"
                onClick={() => toggleProvider('hardcover')}
                className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-medium transition ${
                  enabledProviders.includes('hardcover')
                    ? 'border-amber-500/40 bg-amber-500/15 text-amber-300'
                    : 'border-stone-800 bg-stone-900 text-stone-400 hover:border-stone-700 hover:text-stone-200'
                }`}
              >
                {enabledProviders.includes('hardcover') && (
                  <Check className="h-3 w-3" aria-hidden="true" />
                )}
                Hardcover
              </button>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {hasMultipleLibraries && (
              <Select
                id="add-new-library"
                ariaLabel="Target library mode for tracked items"
                size="sm"
                options={libraryOptions}
                value={selectedLibraryMode}
                onChange={handleTopLibraryChange}
              />
            )}
            <Select
              id="add-new-region"
              ariaLabel="Audible region"
              size="sm"
              options={regionOptions}
              value={region}
              onChange={handleRegionChange}
            />
          </div>
        </div>

        {!isOnline && (
          <div className="flex items-center gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-xs text-amber-200">
            <AlertCircle className="h-4 w-4 shrink-0 text-amber-400" aria-hidden="true" />
            <span>
              You are currently offline. Reconnect to search external providers and track new books
              or series.
            </span>
          </div>
        )}

        {/* Manual entry fallback */}
        {manualOpen && (
          <div className="theme-card-elevation relative space-y-3 rounded-2xl border border-stone-800 bg-stone-900/70 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Tabs.Root
                value={manualType}
                onValueChange={(value) => {
                  if (value === 'books' || value === 'series') setManualType(value);
                }}
              >
                <Tabs.List
                  aria-label="Manual entry type"
                  className="inline-flex shrink-0 items-center rounded-xl border border-stone-800 bg-stone-950/70 p-0.5"
                >
                  <Tabs.Tab
                    value="books"
                    className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/60 ${
                      manualType === 'books'
                        ? 'bg-amber-500 text-stone-950 shadow-sm'
                        : 'text-stone-400 hover:text-stone-200'
                    }`}
                  >
                    <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
                    Book
                  </Tabs.Tab>
                  <Tabs.Tab
                    value="series"
                    className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/60 ${
                      manualType === 'series'
                        ? 'bg-amber-500 text-stone-950 shadow-sm'
                        : 'text-stone-400 hover:text-stone-200'
                    }`}
                  >
                    <Layers className="h-3.5 w-3.5" aria-hidden="true" />
                    Series
                  </Tabs.Tab>
                </Tabs.List>
              </Tabs.Root>
              <span className="text-[11px] text-stone-500">
                {manualType === 'series'
                  ? 'Creates a tracked series and runs an Audible lookup'
                  : 'Tracks a single standalone or series book in Missing & Upcoming'}
              </span>
            </div>

            {manualType === 'series' ? (
              <form onSubmit={handleManualSeriesTrack} className="space-y-3">
                <div className="grid gap-3 sm:grid-cols-2">
                  <label htmlFor="manual-series-name" className="block space-y-1">
                    <span className="text-xs font-medium text-stone-300">Series Name *</span>
                    <ClearableInput
                      id="manual-series-name"
                      name="manualSeriesName"
                      type="text"
                      required
                      value={manualSeriesName}
                      onChange={(e) => setManualSeriesName(e.target.value)}
                      onClear={() => setManualSeriesName('')}
                      clearLabel="Clear series name"
                      placeholder="e.g. Dungeon Crawler Carl"
                      className="w-full rounded-xl border border-stone-800 bg-stone-950/80 px-3 py-2 text-sm text-stone-100 placeholder-stone-500 outline-none focus:border-amber-500/60"
                    />
                  </label>
                  <label htmlFor="manual-series-author" className="block space-y-1">
                    <span className="text-xs font-medium text-stone-300">
                      Author Hint{' '}
                      <span className="text-stone-400">(optional, improves Audible matching)</span>
                    </span>
                    <ClearableInput
                      id="manual-series-author"
                      name="manualSeriesAuthor"
                      type="text"
                      value={manualSeriesAuthor}
                      onChange={(e) => setManualSeriesAuthor(e.target.value)}
                      onClear={() => setManualSeriesAuthor('')}
                      clearLabel="Clear author hint"
                      placeholder="e.g. Matt Dinniman"
                      className="w-full rounded-xl border border-stone-800 bg-stone-950/80 px-3 py-2 text-sm text-stone-100 placeholder-stone-500 outline-none focus:border-amber-500/60"
                    />
                  </label>
                </div>
                {manualSeriesError && <p className="text-xs text-red-400">{manualSeriesError}</p>}
                {manualSeriesSuccess && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-200">
                    <span>
                      Tracked <strong>{manualSeriesSuccess.name}</strong>
                      {manualSeriesSuccess.warning ? ` · ${manualSeriesSuccess.warning}` : ''}
                    </span>
                    <Link
                      to={libraryPaths(
                        manualSeriesSuccess.libraryId || fallbackLibraryId
                      ).seriesDetail(manualSeriesSuccess.id)}
                      className="inline-flex items-center gap-1 font-semibold text-amber-300 hover:text-amber-200"
                    >
                      View Series
                      <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                    </Link>
                  </div>
                )}
                <div className="flex flex-wrap items-center justify-end gap-2">
                  {hasMultipleLibraries && (
                    <Select
                      id="manual-series-library"
                      ariaLabel="Target library for manual entry"
                      size="sm"
                      variant="surface"
                      options={perCardLibraryOptions}
                      value={manualLibraryId || fallbackLibraryId}
                      onChange={setManualLibraryId}
                    />
                  )}
                  <button
                    type="submit"
                    disabled={!isOnline || manualSeriesSubmitting || !manualSeriesName.trim()}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 px-3.5 py-2 text-xs font-semibold text-stone-950 transition hover:bg-amber-400 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {manualSeriesSubmitting ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                    ) : (
                      <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                    <span>Track Series</span>
                  </button>
                </div>
              </form>
            ) : (
              <form onSubmit={handleManualBookTrack} className="space-y-3">
                <div className="grid gap-3 sm:grid-cols-2">
                  <label htmlFor="manual-book-title" className="block space-y-1">
                    <span className="text-xs font-medium text-stone-300">Book Title *</span>
                    <ClearableInput
                      id="manual-book-title"
                      name="manualBookTitle"
                      type="text"
                      required
                      value={manualBookTitle}
                      onChange={(e) => setManualBookTitle(e.target.value)}
                      onClear={() => setManualBookTitle('')}
                      clearLabel="Clear book title"
                      placeholder="e.g. Project Hail Mary"
                      className="w-full rounded-xl border border-stone-800 bg-stone-950/80 px-3 py-2 text-sm text-stone-100 placeholder-stone-500 outline-none focus:border-amber-500/60"
                    />
                  </label>
                  <label htmlFor="manual-book-author" className="block space-y-1">
                    <span className="text-xs font-medium text-stone-300">
                      Author <span className="text-stone-400">(optional)</span>
                    </span>
                    <ClearableInput
                      id="manual-book-author"
                      name="manualBookAuthor"
                      type="text"
                      value={manualBookAuthor}
                      onChange={(e) => setManualBookAuthor(e.target.value)}
                      onClear={() => setManualBookAuthor('')}
                      clearLabel="Clear author"
                      placeholder="e.g. Andy Weir"
                      className="w-full rounded-xl border border-stone-800 bg-stone-950/80 px-3 py-2 text-sm text-stone-100 placeholder-stone-500 outline-none focus:border-amber-500/60"
                    />
                  </label>
                  <label htmlFor="manual-book-series" className="block space-y-1">
                    <span className="text-xs font-medium text-stone-300">
                      Series <span className="text-stone-400">(optional)</span>
                    </span>
                    <ClearableInput
                      id="manual-book-series"
                      name="manualBookSeries"
                      type="text"
                      value={manualBookSeries}
                      onChange={(e) => setManualBookSeries(e.target.value)}
                      onClear={() => setManualBookSeries('')}
                      clearLabel="Clear series"
                      placeholder="Leave blank for standalone"
                      className="w-full rounded-xl border border-stone-800 bg-stone-950/80 px-3 py-2 text-sm text-stone-100 placeholder-stone-500 outline-none focus:border-amber-500/60"
                    />
                  </label>
                  <div className="grid grid-cols-2 gap-2.5">
                    <label htmlFor="manual-book-sequence" className="block space-y-1">
                      <span className="text-xs font-medium text-stone-300">Book #</span>
                      <ClearableInput
                        id="manual-book-sequence"
                        name="manualBookSequence"
                        type="text"
                        value={manualBookSequence}
                        onChange={(e) => setManualBookSequence(e.target.value)}
                        onClear={() => setManualBookSequence('')}
                        clearLabel="Clear book number"
                        placeholder="e.g. 3"
                        className="w-full rounded-xl border border-stone-800 bg-stone-950/80 px-3 py-2 text-sm text-stone-100 placeholder-stone-500 outline-none focus:border-amber-500/60"
                      />
                    </label>
                    <label htmlFor="manual-book-date" className="block space-y-1">
                      <span className="text-xs font-medium text-stone-300">Release Date</span>
                      <DateInput
                        id="manual-book-date"
                        name="manualBookPublishedDate"
                        value={manualBookPublishedDate}
                        onChange={(e) => setManualBookPublishedDate(e.target.value)}
                        className="min-h-[38px] w-full rounded-xl border border-stone-800 bg-stone-950/80 py-2 pl-3 text-sm text-stone-100 outline-none focus:border-amber-500/60"
                      />
                    </label>
                  </div>
                </div>
                {manualBookError && <p className="text-xs text-red-400">{manualBookError}</p>}
                {manualBookSuccess && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-200">
                    <span>
                      Tracked <strong>{manualBookSuccess.title}</strong>
                    </span>
                    <Link
                      to={libraryPaths(
                        manualBookSuccess.libraryId || fallbackLibraryId
                      ).trackedBookDetail(manualBookSuccess.id)}
                      className="inline-flex items-center gap-1 font-semibold text-amber-300 hover:text-amber-200"
                    >
                      View Book
                      <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                    </Link>
                  </div>
                )}
                <div className="flex flex-wrap items-center justify-end gap-2">
                  {hasMultipleLibraries && (
                    <Select
                      id="manual-book-library"
                      ariaLabel="Target library for manual entry"
                      size="sm"
                      variant="surface"
                      options={perCardLibraryOptions}
                      value={manualLibraryId || fallbackLibraryId}
                      onChange={setManualLibraryId}
                    />
                  )}
                  <button
                    type="submit"
                    disabled={!isOnline || manualBookSubmitting || !manualBookTitle.trim()}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 px-3.5 py-2 text-xs font-semibold text-stone-950 transition hover:bg-amber-400 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {manualBookSubmitting ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                    ) : (
                      <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                    <span>Track Book</span>
                  </button>
                </div>
              </form>
            )}
          </div>
        )}

        {/* Provider warnings */}
        {providerErrors.length > 0 && (
          <div className="space-y-1 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-200">
            {providerErrors.map((pe) => (
              <p key={pe.provider}>
                <span className="font-semibold capitalize">{pe.provider}:</span> {pe.message}
              </p>
            ))}
          </div>
        )}

        {/* Search error */}
        {error && (
          <div className="flex items-center gap-2 rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-200">
            <AlertCircle className="h-4 w-4 shrink-0 text-red-400" aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}

        {/* Loading state */}
        {loading && (
          <div className="flex flex-col items-center justify-center rounded-2xl border border-stone-800/80 bg-stone-900/40 px-6 py-14 text-center">
            <Loader2 className="h-7 w-7 animate-spin text-amber-400" aria-hidden="true" />
            <p className="mt-3 text-sm font-medium text-stone-200">
              Searching providers for “{searchedQuery}”…
            </p>
            <p className="mt-1 text-xs text-stone-500">
              Looking up books, series, authors, narrators, release dates, and cover artwork.
            </p>
          </div>
        )}

        {/* Initial empty prompt */}
        {!loading && !hasSearched && (
          <div className="flex flex-col items-center justify-center rounded-2xl border border-stone-800/80 bg-stone-900/40 px-6 py-14 text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-amber-500/10 text-amber-400 ring-1 ring-amber-500/20">
              <Sparkles className="h-6 w-6" aria-hidden="true" />
            </div>
            <h2 className="mt-4 text-base font-semibold text-stone-100">
              Discover &amp; track new books and series
            </h2>
            <p className="mt-1 max-w-md text-sm text-stone-400">
              Search for any book title, series name, or author to track individual audiobooks or
              entire series in Missing and Upcoming Releases.
            </p>
          </div>
        )}

        {/* No results */}
        {!loading && hasSearched && !error && totalCandidatesCount === 0 && (
          <div className="flex flex-col items-center justify-center rounded-2xl border border-stone-800/80 bg-stone-900/40 px-6 py-14 text-center">
            <Search className="h-8 w-8 text-stone-500" aria-hidden="true" />
            <h2 className="mt-3 text-base font-semibold text-stone-200">
              No books or series found for “{searchedQuery}”
            </h2>
            <p className="mt-1 max-w-md text-xs text-stone-400">
              Try a different title or author, switch the Audible region, or add it manually below.
            </p>
            {!manualOpen && (
              <button
                type="button"
                onClick={() => {
                  setManualBookTitle(searchedQuery);
                  setManualSeriesName(searchedQuery);
                  setManualOpen(true);
                }}
                className="mt-4 inline-flex items-center gap-1.5 rounded-xl border border-amber-500/40 bg-amber-500/15 px-3.5 py-2 text-xs font-semibold text-amber-300 transition hover:bg-amber-500/25"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                Track “{searchedQuery}” manually
              </button>
            )}
          </div>
        )}

        {/* Unified results summary & filter chips */}
        {!loading && hasSearched && totalCandidatesCount > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs font-medium text-stone-400">
              Found {seriesCandidates.length} series and {bookCandidates.length}{' '}
              {bookCandidates.length === 1 ? 'book' : 'books'} matching “{searchedQuery}”
            </p>
            <Tabs.Root
              value={resultFilter}
              onValueChange={(value) => {
                if (value === 'all' || value === 'series' || value === 'books') {
                  setResultFilter(value);
                }
              }}
            >
              <Tabs.List
                aria-label="Filter search results"
                className="flex flex-wrap items-center gap-1.5"
              >
                {(
                  [
                    { id: 'all', label: 'All', count: totalCandidatesCount },
                    { id: 'series', label: 'Series', count: seriesCandidates.length },
                    { id: 'books', label: 'Books', count: bookCandidates.length },
                  ] as const
                ).map((chip) => {
                  const isSelected = resultFilter === chip.id;
                  return (
                    <Tabs.Tab
                      key={chip.id}
                      value={chip.id}
                      disabled={chip.count === 0}
                      className={`inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full border px-3 text-xs font-medium transition-[border-radius,background-color,border-color,color] duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/60 active:rounded-lg disabled:cursor-not-allowed disabled:opacity-40 ${
                        isSelected
                          ? 'border-amber-500/40 bg-amber-500/15 text-amber-300'
                          : 'border-stone-800 bg-stone-900/70 text-stone-400 hover:border-stone-700 hover:text-stone-200'
                      }`}
                    >
                      {isSelected && <Check className="h-3.5 w-3.5" aria-hidden="true" />}
                      <span>{chip.label}</span>
                      <span className="text-[11px] opacity-75">{chip.count}</span>
                    </Tabs.Tab>
                  );
                })}
              </Tabs.List>
            </Tabs.Root>
          </div>
        )}

        {/* Candidate Books list */}
        {!loading && showBooksSection && (
          <section className="space-y-3" aria-label="Book results">
            <div className="flex items-center gap-2">
              <BookOpen className="h-4 w-4 text-amber-400" aria-hidden="true" />
              <h2 className="text-sm font-semibold text-stone-200">Books</h2>
              <span className="rounded-full bg-stone-800 px-2 py-0.5 text-[11px] font-medium text-stone-400">
                {bookCandidates.length}
              </span>
            </div>
            {bookCandidates.map((candidate) => {
              const hasOverride = Object.prototype.hasOwnProperty.call(
                trackedBookOverrides,
                candidate.key
              );
              const trackedOverride = trackedBookOverrides[candidate.key] ?? null;
              const trackedId = hasOverride
                ? (trackedOverride?.id ?? null)
                : candidate.alreadyTrackedBookId;
              const trackedLibId = hasOverride
                ? (trackedOverride?.libraryId ?? null)
                : candidate.alreadyTrackedBookLibraryId;
              const trackedLibName = trackedLibId
                ? (libraryById.get(trackedLibId)?.name ?? null)
                : null;
              const cardKey = `book:${candidate.key}`;
              const resolvedTarget = resolveCardTarget(cardKey, candidate.suggestedLibraryId);
              const isOwned = Boolean(candidate.alreadyOwnedBookId);
              const isTracked = Boolean(trackedId);
              const isTracking = trackingBookKey === candidate.key;
              const isRemoving = removingBookKey === candidate.key;
              const rowError = trackBookErrors[candidate.key];
              const publishedLabel = formatPublishedDate(
                candidate.publishedDate,
                candidate.publishedYear
              );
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
                <article
                  key={candidate.key}
                  className="theme-card-elevation relative overflow-hidden rounded-2xl border border-stone-800/90 bg-stone-900/75 transition hover:border-stone-700/90"
                >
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
                              <h2 className="text-base font-semibold text-stone-100">
                                {candidate.title}
                              </h2>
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
                                href={
                                  provider === 'audible'
                                    ? candidate.audibleUrl
                                    : candidate.hardcoverUrl
                                }
                                entryTitle={candidate.title}
                              />
                            ))}
                          </div>
                          {candidate.subtitle && (
                            <p className="line-clamp-1 text-xs text-stone-400">
                              {candidate.subtitle}
                            </p>
                          )}
                          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-stone-400">
                            {candidate.authors.length > 0 && (
                              <span className="inline-flex items-center gap-1">
                                <UserRound
                                  className="h-3.5 w-3.5 text-stone-500"
                                  aria-hidden="true"
                                />
                                <span className="truncate">{candidate.authors.join(', ')}</span>
                              </span>
                            )}
                            {candidate.narrators.length > 0 && (
                              <span className="inline-flex items-center gap-1">
                                <Mic className="h-3.5 w-3.5 text-stone-500" aria-hidden="true" />
                                <span className="truncate">
                                  {candidate.narrators.slice(0, 3).join(', ')}
                                  {candidate.narrators.length > 3
                                    ? ` +${candidate.narrators.length - 3}`
                                    : ''}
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
                                to={libraryPaths(
                                  trackedLibId || fallbackLibraryId
                                ).trackedBookDetail(trackedId)}
                                className="inline-flex items-center gap-1 rounded-xl border border-stone-700 bg-stone-800 px-3 py-1.5 text-xs font-semibold text-stone-100 transition hover:border-amber-500/50 hover:text-amber-300"
                              >
                                View Book
                                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                              </Link>
                              <button
                                type="button"
                                disabled={!isOnline || isRemoving}
                                onClick={() =>
                                  void handleRemoveTrackedBookCandidate(candidate.key, trackedId)
                                }
                                title="Remove from tracked books"
                                aria-label={`Remove tracked book ${candidate.title}`}
                                className="inline-flex items-center justify-center rounded-xl border border-stone-700 bg-stone-800 p-1.5 text-stone-300 transition hover:border-red-500/50 hover:text-red-300 disabled:opacity-50"
                              >
                                {isRemoving ? (
                                  <Loader2
                                    className="h-3.5 w-3.5 animate-spin"
                                    aria-hidden="true"
                                  />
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
                                  onChange={(nextLibId) =>
                                    setCardLibraryOverrides((prev) => ({
                                      ...prev,
                                      [cardKey]: nextLibId,
                                    }))
                                  }
                                  triggerClassName="max-w-[10rem] py-1.5 font-medium"
                                />
                              )}
                              <button
                                type="button"
                                disabled={!isOnline || isTracking || Boolean(trackingBookKey)}
                                onClick={() =>
                                  void handleTrackBookCandidate(candidate, resolvedTarget.libraryId)
                                }
                                className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 px-3.5 py-2 text-xs font-semibold text-stone-950 transition hover:bg-amber-400 disabled:cursor-not-allowed disabled:opacity-50"
                              >
                                {isTracking ? (
                                  <Loader2
                                    className="h-3.5 w-3.5 animate-spin"
                                    aria-hidden="true"
                                  />
                                ) : (
                                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                                )}
                                <span>{isTracking ? 'Tracking…' : 'Track Book'}</span>
                              </button>
                            </>
                          )}
                        </div>
                      </div>

                      {hasMultipleLibraries &&
                        !isOwned &&
                        !isTracked &&
                        resolvedTarget.isAutoMatched &&
                        candidate.suggestionReason &&
                        candidate.suggestionMatchType && (
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span
                              className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium ${getSuggestionBadgeClass(
                                candidate.suggestionMatchType
                              )}`}
                              title={candidate.suggestionReason}
                            >
                              <Sparkles className="h-3 w-3 shrink-0" aria-hidden="true" />
                              <span>{candidate.suggestionReason}</span>
                            </span>
                          </div>
                        )}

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
                          <RatingBadge
                            rating={candidate.rating}
                            ratingCount={candidate.ratingCount}
                            compact
                          />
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
                          (candidate.existingSeriesId ? (
                            <Link
                              to={paths.seriesDetail(candidate.existingSeriesId)}
                              className="inline-flex items-center gap-1 text-xs font-medium text-amber-400/90 transition hover:text-amber-300"
                            >
                              View series
                              <ArrowRight className="h-3 w-3" aria-hidden="true" />
                            </Link>
                          ) : (
                            <button
                              type="button"
                              onClick={() => switchToSeriesSearch(candidate.seriesName!)}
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
            })}
          </section>
        )}

        {/* Candidate Series list */}
        {!loading && showSeriesSection && (
          <section className="space-y-3" aria-label="Series results">
            <div className="flex items-center gap-2">
              <Layers className="h-4 w-4 text-amber-400" aria-hidden="true" />
              <h2 className="text-sm font-semibold text-stone-200">Series</h2>
              <span className="rounded-full bg-stone-800 px-2 py-0.5 text-[11px] font-medium text-stone-400">
                {seriesCandidates.length}
              </span>
            </div>
            {seriesCandidates.map((candidate) => {
              const override = trackedSeriesOverrides[candidate.key];
              const existingId = override?.seriesId ?? candidate.existingSeriesId;
              const existingCount = override?.bookCount ?? candidate.existingBookCount;
              const isAlreadyTracked = Boolean(override) || candidate.existingTracked;
              const isInLibrary = existingCount > 0;
              const isExpanded = expandedKeys.has(candidate.key);
              const isTracking = trackingSeriesKey === candidate.key;
              const rowError = trackSeriesErrors[candidate.key];
              const trackedLibId = override?.libraryId ?? candidate.existingTrackedLibraryId;
              const trackedLibName = trackedLibId
                ? (libraryById.get(trackedLibId)?.name ?? null)
                : null;
              const cardKey = `series:${candidate.key}`;
              const resolvedTarget = resolveCardTarget(cardKey, candidate.suggestedLibraryId);
              const targetLibForLink = trackedLibId || fallbackLibraryId;
              const isExistingSeriesLink = Boolean(existingId && (isInLibrary || isAlreadyTracked));
              const seriesDetailHref =
                isExistingSeriesLink && existingId
                  ? libraryPaths(targetLibForLink).seriesDetail(existingId)
                  : libraryPaths(targetLibForLink).missingSeriesDetail(candidate.name, {
                      author: candidate.primaryAuthor,
                    });
              const seriesDetailState = isExistingSeriesLink
                ? undefined
                : {
                    missingSeriesPreview: {
                      name: candidate.name,
                      primaryAuthor: candidate.primaryAuthor,
                      authors: candidate.authors,
                      narrators: candidate.narrators,
                      description: candidate.description,
                      genres: candidate.genres,
                      tags: candidate.tags,
                      coverUrls: candidate.coverUrls,
                      bookCount: candidate.bookCount,
                      releasedCount: candidate.releasedCount,
                      upcomingCount: candidate.upcomingCount,
                    },
                  };

              return (
                <article
                  key={candidate.key}
                  className="theme-card-elevation relative overflow-hidden rounded-2xl border border-stone-800/90 bg-stone-900/75 transition hover:border-stone-700/90"
                >
                  <div className="flex flex-col gap-4 p-4 sm:flex-row sm:items-start">
                    {/* Cover collage */}
                    <div className="theme-cover-shadow h-24 w-24 shrink-0 overflow-hidden rounded-xl border border-stone-800 bg-stone-950 sm:h-28 sm:w-28">
                      <Link
                        to={seriesDetailHref}
                        state={seriesDetailState}
                        className="block h-full w-full"
                      >
                        <CandidateCoverCollage
                          coverUrls={candidate.coverUrls}
                          name={candidate.name}
                        />
                      </Link>
                    </div>

                    {/* Series metadata */}
                    <div className="min-w-0 flex-1 space-y-2">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <Link
                              to={seriesDetailHref}
                              state={seriesDetailState}
                              className="text-base font-semibold text-stone-100 transition hover:text-amber-300"
                            >
                              {candidate.name}
                            </Link>
                            {candidate.providers.map((provider) => (
                              <DiscoveryProviderPill
                                key={provider}
                                provider={provider}
                                href={
                                  provider === 'audible'
                                    ? candidate.audibleUrl
                                    : candidate.hardcoverUrl
                                }
                                entryTitle={candidate.name}
                              />
                            ))}
                          </div>
                          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-stone-400">
                            {candidate.authors.length > 0 && (
                              <span className="inline-flex items-center gap-1">
                                <UserRound
                                  className="h-3.5 w-3.5 text-stone-500"
                                  aria-hidden="true"
                                />
                                <span className="truncate">{candidate.authors.join(', ')}</span>
                              </span>
                            )}
                            {candidate.narrators.length > 0 && (
                              <span className="inline-flex items-center gap-1">
                                <Mic className="h-3.5 w-3.5 text-stone-500" aria-hidden="true" />
                                <span className="truncate">
                                  {candidate.narrators.slice(0, 3).join(', ')}
                                  {candidate.narrators.length > 3
                                    ? ` +${candidate.narrators.length - 3}`
                                    : ''}
                                </span>
                              </span>
                            )}
                          </div>
                        </div>

                        {/* Action CTA */}
                        <div className="flex shrink-0 flex-wrap items-center gap-2">
                          {existingId && (isInLibrary || isAlreadyTracked) ? (
                            <>
                              <span
                                className={`inline-flex items-center gap-1 rounded-xl border px-2.5 py-1.5 text-xs font-medium ${
                                  isInLibrary
                                    ? 'border-emerald-500/35 bg-emerald-500/15 text-emerald-300'
                                    : 'border-amber-500/35 bg-amber-500/15 text-amber-300'
                                }`}
                              >
                                <Check className="h-3.5 w-3.5" aria-hidden="true" />
                                {isInLibrary
                                  ? `In Library (${existingCount})`
                                  : hasMultipleLibraries && trackedLibName
                                    ? `Tracked · ${trackedLibName}`
                                    : 'Tracked'}
                              </span>
                              <Link
                                to={libraryPaths(targetLibForLink).seriesDetail(existingId)}
                                className="inline-flex items-center gap-1 rounded-xl border border-stone-700 bg-stone-800 px-3 py-1.5 text-xs font-semibold text-stone-100 transition hover:border-amber-500/50 hover:text-amber-300"
                              >
                                View Series
                                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                              </Link>
                            </>
                          ) : (
                            <>
                              {hasMultipleLibraries && (
                                <Select
                                  size="xs"
                                  variant="surface"
                                  ariaLabel={`Target library for ${candidate.name}`}
                                  options={perCardLibraryOptions}
                                  value={resolvedTarget.libraryId}
                                  onChange={(nextLibId) =>
                                    setCardLibraryOverrides((prev) => ({
                                      ...prev,
                                      [cardKey]: nextLibId,
                                    }))
                                  }
                                  triggerClassName="max-w-[10rem] py-1.5 font-medium"
                                />
                              )}
                              <button
                                type="button"
                                disabled={!isOnline || isTracking || Boolean(trackingSeriesKey)}
                                onClick={() =>
                                  void handleTrackSeriesCandidate(
                                    candidate,
                                    resolvedTarget.libraryId
                                  )
                                }
                                className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 px-3.5 py-2 text-xs font-semibold text-stone-950 transition hover:bg-amber-400 disabled:cursor-not-allowed disabled:opacity-50"
                              >
                                {isTracking ? (
                                  <Loader2
                                    className="h-3.5 w-3.5 animate-spin"
                                    aria-hidden="true"
                                  />
                                ) : (
                                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                                )}
                                <span>{isTracking ? 'Tracking…' : 'Track Series'}</span>
                              </button>
                            </>
                          )}
                        </div>
                      </div>

                      {hasMultipleLibraries &&
                        !(existingId && (isInLibrary || isAlreadyTracked)) &&
                        resolvedTarget.isAutoMatched &&
                        candidate.suggestionReason &&
                        candidate.suggestionMatchType && (
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span
                              className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium ${getSuggestionBadgeClass(
                                candidate.suggestionMatchType
                              )}`}
                              title={candidate.suggestionReason}
                            >
                              <Sparkles className="h-3 w-3 shrink-0" aria-hidden="true" />
                              <span>{candidate.suggestionReason}</span>
                            </span>
                          </div>
                        )}

                      {/* Book counts & preview toggle */}
                      <div className="flex flex-wrap items-center gap-2 pt-0.5 text-xs">
                        <span className="inline-flex items-center gap-1 rounded-full border border-stone-800 bg-stone-950/60 px-2.5 py-0.5 text-stone-300">
                          <BookOpen className="h-3 w-3 text-amber-400" aria-hidden="true" />
                          {candidate.bookCount}{' '}
                          {candidate.bookCount === 1 ? 'book found' : 'books found'}
                        </span>
                        {candidate.genres.slice(0, 2).map((genre) => (
                          <span
                            key={genre}
                            className="rounded-full border border-stone-800 bg-stone-950/60 px-2.5 py-0.5 text-stone-400"
                          >
                            {genre}
                          </span>
                        ))}
                        {candidate.releasedCount > 0 && (
                          <span className="rounded-full border border-stone-800 bg-stone-950/60 px-2.5 py-0.5 text-stone-400">
                            {candidate.releasedCount} released
                          </span>
                        )}
                        {candidate.upcomingCount > 0 && (
                          <span className="theme-accent-2-pill inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-medium">
                            <CalendarClock className="h-3 w-3" aria-hidden="true" />
                            {candidate.upcomingCount} upcoming
                          </span>
                        )}
                        {candidate.books.length > 0 && (
                          <button
                            type="button"
                            onClick={() => toggleExpanded(candidate.key)}
                            className="inline-flex items-center gap-1 text-xs font-medium text-amber-400 transition hover:text-amber-300"
                          >
                            {isExpanded ? (
                              <>
                                Hide books
                                <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
                              </>
                            ) : (
                              <>
                                Show books
                                <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                              </>
                            )}
                          </button>
                        )}
                      </div>

                      {override?.warning && (
                        <p className="text-xs text-amber-300">{override.warning}</p>
                      )}
                      {rowError && <p className="text-xs text-red-400">{rowError}</p>}
                    </div>
                  </div>

                  {/* Expandable book preview list */}
                  {isExpanded && candidate.books.length > 0 && (
                    <div className="border-t border-stone-800/80 bg-stone-950/45 px-4 py-3">
                      <ul className="divide-y divide-stone-800/60">
                        {candidate.books.map((book, idx) => (
                          <li
                            key={`${book.asin ?? book.title}-${idx}`}
                            className="flex items-center justify-between gap-3 py-1.5 text-xs"
                          >
                            <div className="flex min-w-0 items-center gap-2">
                              {book.sequence && (
                                <span className="w-9 shrink-0 font-mono text-[11px] font-semibold text-amber-400">
                                  #{book.sequence}
                                </span>
                              )}
                              <span className="min-w-0 truncate text-stone-200">{book.title}</span>
                              {book.isUpcoming && (
                                <span className="theme-accent-2-pill shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide">
                                  Upcoming
                                </span>
                              )}
                            </div>
                            <div className="flex shrink-0 items-center gap-2 text-[11px] text-stone-400">
                              {book.publishedDate && (
                                <span>{formatPublishedDate(book.publishedDate, null)}</span>
                              )}
                              {(() => {
                                const bookExternalUrl =
                                  book.audibleUrl ?? book.hardcoverUrl ?? null;
                                if (!bookExternalUrl) return null;
                                const providerLabel = book.audibleUrl ? 'Audible' : 'Hardcover';
                                return (
                                  <a
                                    href={bookExternalUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="text-stone-400 transition hover:text-amber-300"
                                    title={`Open on ${providerLabel}`}
                                    aria-label={`Open ${book.title} on ${providerLabel}`}
                                  >
                                    <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                                  </a>
                                );
                              })()}
                            </div>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </article>
              );
            })}
          </section>
        )}
      </div>

      {routingRulesOpen && (
        <SmartRoutingRulesModal
          libraries={libraries}
          context="discovery"
          onClose={() => setRoutingRulesOpen(false)}
          onSaved={() => {
            if (hasSearched && searchedQuery && selectedLibraryMode === AUTO_LIBRARY_VALUE) {
              void runSearch(searchedQuery, region, enabledProviders);
            }
          }}
        />
      )}
    </div>
  );
}
