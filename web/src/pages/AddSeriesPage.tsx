import { Tabs } from '@base-ui/react/tabs';
import {
  AlertCircle,
  BookOpen,
  Check,
  Layers,
  Loader2,
  Plus,
  Route,
  Search,
  Sparkles,
} from 'lucide-react';
import { useCallback, useState } from 'react';
import { CandidateBookCard } from '../components/add-series/CandidateBookCard';
import {
  CandidateSeriesCard,
  type TrackedSeriesOverride,
} from '../components/add-series/CandidateSeriesCard';
import { ManualTrackForms } from '../components/add-series/ManualTrackForms';
import {
  AUTO_LIBRARY_VALUE,
  useAddSeriesDiscovery,
} from '../components/add-series/useAddSeriesDiscovery';
import { SmartRoutingRulesModal } from '../components/shared/SmartRoutingRulesModal';
import { ClearableInput } from '../components/ui/ClearableInput';
import { PageHeader } from '../components/ui/PageHeader';
import { Select } from '../components/ui/Select';
import { useIsOnline } from '../context/DownloadsContext';
import { useHeaderBackAction } from '../context/HeaderBackContext';
import { ApiError, api } from '../lib/api';
import type { DiscoverBookCandidate, DiscoverSeriesCandidate, LibrarySummary } from '../types/api';

export type AddNewTab = 'books' | 'series';

export interface AddSeriesPageProps {
  activeLibraryId: string | null;
  libraries: LibrarySummary[];
  defaultTab?: AddNewTab;
  onSeriesChanged: () => void;
}

interface TrackedBookOverride {
  id: string;
  libraryId: string | null;
}

export function AddSeriesPage({
  activeLibraryId,
  libraries,
  defaultTab = 'books',
  onSeriesChanged,
}: AddSeriesPageProps) {
  const isOnline = useIsOnline();

  const [manualOpen, setManualOpen] = useState(false);
  const [routingRulesOpen, setRoutingRulesOpen] = useState(false);
  const [manualSeriesName, setManualSeriesName] = useState('');
  const [manualBookTitle, setManualBookTitle] = useState('');

  const handleEmptyResults = useCallback((trimmed: string) => {
    setManualBookTitle((prev) => prev || trimmed);
    setManualSeriesName((prev) => prev || trimmed);
  }, []);

  const discovery = useAddSeriesDiscovery({
    activeLibraryId,
    libraries,
    isOnline,
    onEmptyResults: handleEmptyResults,
  });

  const initialType: AddNewTab =
    discovery.tabParam === 'books' || discovery.tabParam === 'series'
      ? discovery.tabParam
      : defaultTab;
  const [manualType, setManualType] = useState<AddNewTab>(initialType);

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

  useHeaderBackAction({
    to: initialType === 'series' ? discovery.paths.series : discovery.paths.books,
    label: initialType === 'series' ? 'Back to Series' : 'Back to Library',
  });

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
        region: discovery.region,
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

  const totalCandidatesCount = discovery.seriesCandidates.length + discovery.bookCandidates.length;
  const showSeriesSection =
    (discovery.resultFilter === 'all' || discovery.resultFilter === 'series') &&
    discovery.seriesCandidates.length > 0;
  const showBooksSection =
    (discovery.resultFilter === 'all' || discovery.resultFilter === 'books') &&
    discovery.bookCandidates.length > 0;

  return (
    <div className="space-y-5 pb-10">
      <PageHeader
        singleRow
        innerClassName="mx-auto max-w-6xl"
        left={<h1 className="truncate text-lg font-bold text-stone-100">Add New</h1>}
        controls={
          <div className="flex shrink-0 items-center gap-2">
            {discovery.hasMultipleLibraries && (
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
                if (!manualSeriesName && discovery.queryInput.trim()) {
                  setManualSeriesName(discovery.queryInput.trim());
                }
                if (!manualBookTitle && discovery.queryInput.trim()) {
                  setManualBookTitle(discovery.queryInput.trim());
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
        <form onSubmit={discovery.handleSubmit} className="flex items-center gap-2">
          <div className="relative min-w-0 flex-1">
            <ClearableInput
              id="add-new-search"
              name="q"
              type="text"
              value={discovery.queryInput}
              onChange={(e) => discovery.setQueryInput(e.target.value)}
              onClear={discovery.handleClearQuery}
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
            disabled={!isOnline || discovery.loading || !discovery.queryInput.trim()}
            className="inline-flex h-10 shrink-0 items-center justify-center gap-2 rounded-xl bg-amber-500 px-4 text-sm font-semibold text-stone-950 transition hover:bg-amber-400 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {discovery.loading ? (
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
              onClick={() => discovery.toggleProvider('audible')}
              className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-medium transition ${
                discovery.enabledProviders.includes('audible')
                  ? 'border-amber-500/40 bg-amber-500/15 text-amber-300'
                  : 'border-stone-800 bg-stone-900 text-stone-400 hover:border-stone-700 hover:text-stone-200'
              }`}
            >
              {discovery.enabledProviders.includes('audible') && (
                <Check className="h-3 w-3" aria-hidden="true" />
              )}
              Audible
            </button>
            {discovery.hasHardcover !== false && (
              <button
                type="button"
                onClick={() => discovery.toggleProvider('hardcover')}
                className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-medium transition ${
                  discovery.enabledProviders.includes('hardcover')
                    ? 'border-amber-500/40 bg-amber-500/15 text-amber-300'
                    : 'border-stone-800 bg-stone-900 text-stone-400 hover:border-stone-700 hover:text-stone-200'
                }`}
              >
                {discovery.enabledProviders.includes('hardcover') && (
                  <Check className="h-3 w-3" aria-hidden="true" />
                )}
                Hardcover
              </button>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {discovery.hasMultipleLibraries && (
              <Select
                id="add-new-library"
                ariaLabel="Target library mode for tracked items"
                size="sm"
                options={discovery.libraryOptions}
                value={discovery.selectedLibraryMode}
                onChange={discovery.handleTopLibraryChange}
              />
            )}
            <Select
              id="add-new-region"
              ariaLabel="Audible region"
              size="sm"
              options={discovery.regionOptions}
              value={discovery.region}
              onChange={discovery.handleRegionChange}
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
          <ManualTrackForms
            manualType={manualType}
            onManualTypeChange={setManualType}
            manualSeriesName={manualSeriesName}
            onManualSeriesNameChange={setManualSeriesName}
            manualBookTitle={manualBookTitle}
            onManualBookTitleChange={setManualBookTitle}
            hasMultipleLibraries={discovery.hasMultipleLibraries}
            fixedLibraryId={discovery.fixedLibraryId}
            fallbackLibraryId={discovery.fallbackLibraryId}
            libraryById={discovery.libraryById}
            perCardLibraryOptions={discovery.perCardLibraryOptions}
            region={discovery.region}
            isOnline={isOnline}
            onSeriesChanged={onSeriesChanged}
          />
        )}

        {/* Provider warnings */}
        {discovery.providerErrors.length > 0 && (
          <div className="space-y-1 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-200">
            {discovery.providerErrors.map((pe) => (
              <p key={pe.provider}>
                <span className="font-semibold capitalize">{pe.provider}:</span> {pe.message}
              </p>
            ))}
          </div>
        )}

        {/* Search error */}
        {discovery.error && (
          <div className="flex items-center gap-2 rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-200">
            <AlertCircle className="h-4 w-4 shrink-0 text-red-400" aria-hidden="true" />
            <span>{discovery.error}</span>
          </div>
        )}

        {/* Loading state */}
        {discovery.loading && (
          <div className="flex flex-col items-center justify-center rounded-2xl border border-stone-800/80 bg-stone-900/40 px-6 py-14 text-center">
            <Loader2 className="h-7 w-7 animate-spin text-amber-400" aria-hidden="true" />
            <p className="mt-3 text-sm font-medium text-stone-200">
              Searching providers for “{discovery.searchedQuery}”…
            </p>
            <p className="mt-1 text-xs text-stone-500">
              Looking up books, series, authors, narrators, release dates, and cover artwork.
            </p>
          </div>
        )}

        {/* Initial empty prompt */}
        {!discovery.loading && !discovery.hasSearched && (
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
        {!discovery.loading &&
          discovery.hasSearched &&
          !discovery.error &&
          totalCandidatesCount === 0 && (
            <div className="flex flex-col items-center justify-center rounded-2xl border border-stone-800/80 bg-stone-900/40 px-6 py-14 text-center">
              <Search className="h-8 w-8 text-stone-500" aria-hidden="true" />
              <h2 className="mt-3 text-base font-semibold text-stone-200">
                No books or series found for “{discovery.searchedQuery}”
              </h2>
              <p className="mt-1 max-w-md text-xs text-stone-400">
                Try a different title or author, switch the Audible region, or add it manually
                below.
              </p>
              {!manualOpen && (
                <button
                  type="button"
                  onClick={() => {
                    setManualBookTitle(discovery.searchedQuery);
                    setManualSeriesName(discovery.searchedQuery);
                    setManualOpen(true);
                  }}
                  className="mt-4 inline-flex items-center gap-1.5 rounded-xl border border-amber-500/40 bg-amber-500/15 px-3.5 py-2 text-xs font-semibold text-amber-300 transition hover:bg-amber-500/25"
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  Track “{discovery.searchedQuery}” manually
                </button>
              )}
            </div>
          )}

        {/* Unified results summary & filter chips */}
        {!discovery.loading && discovery.hasSearched && totalCandidatesCount > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs font-medium text-stone-400">
              Found {discovery.seriesCandidates.length} series and {discovery.bookCandidates.length}{' '}
              {discovery.bookCandidates.length === 1 ? 'book' : 'books'} matching “
              {discovery.searchedQuery}”
            </p>
            <Tabs.Root
              value={discovery.resultFilter}
              onValueChange={(value) => {
                if (value === 'all' || value === 'series' || value === 'books') {
                  discovery.setResultFilter(value);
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
                    { id: 'series', label: 'Series', count: discovery.seriesCandidates.length },
                    { id: 'books', label: 'Books', count: discovery.bookCandidates.length },
                  ] as const
                ).map((chip) => {
                  const isSelected = discovery.resultFilter === chip.id;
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
        {!discovery.loading && showBooksSection && (
          <section className="space-y-3" aria-label="Book results">
            <div className="flex items-center gap-2">
              <BookOpen className="h-4 w-4 text-amber-400" aria-hidden="true" />
              <h2 className="text-sm font-semibold text-stone-200">Books</h2>
              <span className="rounded-full bg-stone-800 px-2 py-0.5 text-[11px] font-medium text-stone-400">
                {discovery.bookCandidates.length}
              </span>
            </div>
            {discovery.bookCandidates.map((candidate) => {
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
                ? (discovery.libraryById.get(trackedLibId)?.name ?? null)
                : null;
              const resolvedTarget = discovery.resolveCardTarget(
                `book:${candidate.key}`,
                candidate.suggestedLibraryId
              );
              return (
                <CandidateBookCard
                  key={candidate.key}
                  candidate={candidate}
                  trackedId={trackedId}
                  trackedLibId={trackedLibId}
                  trackedLibName={trackedLibName}
                  fallbackLibraryId={discovery.fallbackLibraryId}
                  seriesDetailHref={
                    candidate.existingSeriesId
                      ? discovery.paths.seriesDetail(candidate.existingSeriesId)
                      : null
                  }
                  hasMultipleLibraries={discovery.hasMultipleLibraries}
                  perCardLibraryOptions={discovery.perCardLibraryOptions}
                  resolvedTarget={resolvedTarget}
                  isTracking={trackingBookKey === candidate.key}
                  anyTrackingInFlight={Boolean(trackingBookKey)}
                  isRemoving={removingBookKey === candidate.key}
                  isOnline={isOnline}
                  rowError={trackBookErrors[candidate.key]}
                  onCardLibraryOverride={discovery.setCardLibraryOverride}
                  onTrack={(c, targetLibId) => void handleTrackBookCandidate(c, targetLibId)}
                  onRemove={(key, id) => void handleRemoveTrackedBookCandidate(key, id)}
                  onSwitchToSeriesSearch={discovery.switchToSeriesSearch}
                />
              );
            })}
          </section>
        )}

        {/* Candidate Series list */}
        {!discovery.loading && showSeriesSection && (
          <section className="space-y-3" aria-label="Series results">
            <div className="flex items-center gap-2">
              <Layers className="h-4 w-4 text-amber-400" aria-hidden="true" />
              <h2 className="text-sm font-semibold text-stone-200">Series</h2>
              <span className="rounded-full bg-stone-800 px-2 py-0.5 text-[11px] font-medium text-stone-400">
                {discovery.seriesCandidates.length}
              </span>
            </div>
            {discovery.seriesCandidates.map((candidate) => {
              const override = trackedSeriesOverrides[candidate.key];
              const trackedLibId = override?.libraryId ?? candidate.existingTrackedLibraryId;
              const trackedLibName = trackedLibId
                ? (discovery.libraryById.get(trackedLibId)?.name ?? null)
                : null;
              const resolvedTarget = discovery.resolveCardTarget(
                `series:${candidate.key}`,
                candidate.suggestedLibraryId
              );
              return (
                <CandidateSeriesCard
                  key={candidate.key}
                  candidate={candidate}
                  override={override}
                  trackedLibName={trackedLibName}
                  fallbackLibraryId={discovery.fallbackLibraryId}
                  hasMultipleLibraries={discovery.hasMultipleLibraries}
                  perCardLibraryOptions={discovery.perCardLibraryOptions}
                  resolvedTarget={resolvedTarget}
                  isExpanded={expandedKeys.has(candidate.key)}
                  isTracking={trackingSeriesKey === candidate.key}
                  anyTrackingInFlight={Boolean(trackingSeriesKey)}
                  isOnline={isOnline}
                  rowError={trackSeriesErrors[candidate.key]}
                  onCardLibraryOverride={discovery.setCardLibraryOverride}
                  onToggleExpanded={toggleExpanded}
                  onTrack={(c, targetLibId) => void handleTrackSeriesCandidate(c, targetLibId)}
                />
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
            if (
              discovery.hasSearched &&
              discovery.searchedQuery &&
              discovery.selectedLibraryMode === AUTO_LIBRARY_VALUE
            ) {
              void discovery.runSearch(
                discovery.searchedQuery,
                discovery.region,
                discovery.enabledProviders
              );
            }
          }}
        />
      )}
    </div>
  );
}
