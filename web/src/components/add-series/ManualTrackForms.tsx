import { Tabs } from '@base-ui/react/tabs';
import { ArrowRight, BookOpen, Layers, Loader2, Plus } from 'lucide-react';
import { type FormEvent, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ClearableInput } from '../ui/ClearableInput';
import { DateInput } from '../ui/DateInput';
import { Select, type SelectOption } from '../ui/Select';
import { ApiError, api } from '../../lib/api';
import { libraryPaths } from '../../lib/library-routes';
import type { AudibleRegion, LibrarySummary } from '../../types/api';

interface ManualTrackFormsProps {
  manualType: 'books' | 'series';
  onManualTypeChange: (nextType: 'books' | 'series') => void;
  manualSeriesName: string;
  onManualSeriesNameChange: (value: string) => void;
  manualBookTitle: string;
  onManualBookTitleChange: (value: string) => void;
  hasMultipleLibraries: boolean;
  fixedLibraryId: string | null;
  fallbackLibraryId: string;
  libraryById: Map<string, LibrarySummary>;
  perCardLibraryOptions: SelectOption<string>[];
  region: AudibleRegion;
  isOnline: boolean;
  onSeriesChanged: () => void;
}

export function ManualTrackForms({
  manualType,
  onManualTypeChange,
  manualSeriesName,
  onManualSeriesNameChange,
  manualBookTitle,
  onManualBookTitleChange,
  hasMultipleLibraries,
  fixedLibraryId,
  fallbackLibraryId,
  libraryById,
  perCardLibraryOptions,
  region,
  isOnline,
  onSeriesChanged,
}: ManualTrackFormsProps) {
  const [manualLibraryId, setManualLibraryId] = useState<string>(
    () => fixedLibraryId || fallbackLibraryId
  );

  // Manual series fallback state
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

  useEffect(() => {
    if (fixedLibraryId && libraryById.has(fixedLibraryId)) {
      setManualLibraryId(fixedLibraryId);
    } else if ((!manualLibraryId || !libraryById.has(manualLibraryId)) && fallbackLibraryId) {
      setManualLibraryId(fallbackLibraryId);
    }
  }, [fixedLibraryId, libraryById, manualLibraryId, fallbackLibraryId]);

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
      onManualSeriesNameChange('');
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
      onManualBookTitleChange('');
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

  return (
    <div className="theme-card-elevation relative space-y-3 rounded-2xl border border-stone-800 bg-stone-900/70 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Tabs.Root
          value={manualType}
          onValueChange={(value) => {
            if (value === 'books' || value === 'series') onManualTypeChange(value);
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
                onChange={(e) => onManualSeriesNameChange(e.target.value)}
                onClear={() => onManualSeriesNameChange('')}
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
                to={libraryPaths(manualSeriesSuccess.libraryId || fallbackLibraryId).seriesDetail(
                  manualSeriesSuccess.id
                )}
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
                onChange={(e) => onManualBookTitleChange(e.target.value)}
                onClear={() => onManualBookTitleChange('')}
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
  );
}
