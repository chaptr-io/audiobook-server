import { BookOpen, Headphones, Loader2, Search } from 'lucide-react';
import type { FormEvent } from 'react';
import { formatDurationLong } from '../../../lib/format';
import { providerSupportsRegion } from '../../../lib/metadata-providers';
import type { AudibleRegion, QuickMatchProvider } from '../../../types/api';
import { ClearableInput } from '../../ui/ClearableInput';
import { Select } from '../../ui/Select';

export const REGION_OPTIONS: Array<{ value: AudibleRegion; label: string }> = [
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

export interface BookMatchSearchFormProps {
  isCombo: boolean;
  isEbookMode: boolean;
  provider: QuickMatchProvider;
  providerOptions: Array<{ value: QuickMatchProvider; label: string }>;
  region: AudibleRegion;
  searching: boolean;
  durationSec: number;
  searchTitle: string;
  searchAuthor: string;
  searchNarrator: string;
  searchSeries: string;
  searchSeriesIndex: string;
  searchPublisher: string;
  searchAsin: string;
  searchIsbn: string;
  onTitleChange: (val: string) => void;
  onAuthorChange: (val: string) => void;
  onNarratorChange: (val: string) => void;
  onSeriesChange: (val: string) => void;
  onSeriesIndexChange: (val: string) => void;
  onPublisherChange: (val: string) => void;
  onAsinChange: (val: string) => void;
  onIsbnChange: (val: string) => void;
  onAutoIdentifierChange: (val: string) => void;
  onClearAutoIdentifier: () => void;
  onProviderChange: (val: QuickMatchProvider) => void;
  onRegionChange: (val: string) => void;
  onMediaTypeChange: (val: 'audiobook' | 'ebook') => void;
  onSubmit: (e: FormEvent) => void;
}

export function BookMatchSearchForm({
  isCombo,
  isEbookMode,
  provider,
  providerOptions,
  region,
  searching,
  durationSec,
  searchTitle,
  searchAuthor,
  searchNarrator,
  searchSeries,
  searchSeriesIndex,
  searchPublisher,
  searchAsin,
  searchIsbn,
  onTitleChange,
  onAuthorChange,
  onNarratorChange,
  onSeriesChange,
  onSeriesIndexChange,
  onPublisherChange,
  onAsinChange,
  onIsbnChange,
  onAutoIdentifierChange,
  onClearAutoIdentifier,
  onProviderChange,
  onRegionChange,
  onMediaTypeChange,
  onSubmit,
}: BookMatchSearchFormProps) {
  return (
    <form
      onSubmit={onSubmit}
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
              onClick={() => onMediaTypeChange('audiobook')}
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
              onClick={() => onMediaTypeChange('ebook')}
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
          <label htmlFor="audible-match-title" className="mb-1 block text-[11px] text-stone-400">
            Title
          </label>
          <ClearableInput
            id="audible-match-title"
            name="title"
            type="text"
            clearSize="sm"
            value={searchTitle}
            onChange={(e) => onTitleChange(e.target.value)}
            onClear={() => onTitleChange('')}
            clearLabel="Clear title"
            placeholder="Book title"
            className="w-full rounded-lg border border-stone-700 bg-stone-950 px-3 py-2 text-xs text-stone-100 outline-none focus:border-amber-500"
          />
        </div>
        <div className={isEbookMode ? 'sm:col-span-5' : 'sm:col-span-4'}>
          <label htmlFor="audible-match-author" className="mb-1 block text-[11px] text-stone-400">
            Author
          </label>
          <ClearableInput
            id="audible-match-author"
            name="author"
            type="text"
            clearSize="sm"
            value={searchAuthor}
            onChange={(e) => onAuthorChange(e.target.value)}
            onClear={() => onAuthorChange('')}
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
              onChange={(e) => onNarratorChange(e.target.value)}
              onClear={() => onNarratorChange('')}
              clearLabel="Clear narrator"
              placeholder="Optional narrator"
              className="w-full rounded-lg border border-stone-700 bg-stone-950 px-3 py-2 text-xs text-stone-100 outline-none focus:border-amber-500"
            />
          </div>
        )}
        <div className="sm:col-span-4">
          <label htmlFor="audible-match-series" className="mb-1 block text-[11px] text-stone-400">
            Series
          </label>
          <ClearableInput
            id="audible-match-series"
            name="series"
            type="text"
            clearSize="sm"
            value={searchSeries}
            onChange={(e) => onSeriesChange(e.target.value)}
            onClear={() => onSeriesChange('')}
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
            onChange={(e) => onSeriesIndexChange(e.target.value)}
            onClear={() => onSeriesIndexChange('')}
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
            onChange={(e) => onPublisherChange(e.target.value)}
            onClear={() => onPublisherChange('')}
            clearLabel="Clear publisher"
            placeholder="Optional publisher"
            className="w-full rounded-lg border border-stone-700 bg-stone-950 px-3 py-2 text-xs text-stone-100 outline-none focus:border-amber-500"
          />
        </div>
        {provider === 'audible' ? (
          <div className="sm:col-span-3">
            <label htmlFor="audible-match-asin" className="mb-1 block text-[11px] text-stone-400">
              ASIN (direct)
            </label>
            <ClearableInput
              id="audible-match-asin"
              name="asin"
              type="text"
              clearSize="sm"
              value={searchAsin}
              onChange={(e) => onAsinChange(e.target.value)}
              onClear={() => onAsinChange('')}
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
              onChange={(e) => onAutoIdentifierChange(e.target.value)}
              onClear={onClearAutoIdentifier}
              clearLabel="Clear ASIN or ISBN"
              placeholder="B0... or 978..."
              className="w-full rounded-lg border border-stone-700 bg-stone-950 px-3 py-2 font-mono text-xs text-stone-100 outline-none focus:border-amber-500"
            />
          </div>
        ) : (
          <div className="sm:col-span-3">
            <label htmlFor="audible-match-isbn" className="mb-1 block text-[11px] text-stone-400">
              ISBN (optional)
            </label>
            <ClearableInput
              id="audible-match-isbn"
              name="isbn"
              type="text"
              clearSize="sm"
              value={searchIsbn}
              onChange={(e) => onIsbnChange(e.target.value)}
              onClear={() => onIsbnChange('')}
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
            onChange={(v) => onProviderChange(v as QuickMatchProvider)}
            className="w-full"
            triggerClassName="py-2"
            options={providerOptions}
          />
        </div>
        {!isEbookMode && (
          <div className="sm:col-span-4">
            <label htmlFor="audible-match-region" className="mb-1 block text-[11px] text-stone-400">
              Region
            </label>
            <Select
              id="audible-match-region"
              value={region}
              disabled={!providerSupportsRegion(provider)}
              onChange={onRegionChange}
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
        <span className="text-stone-300">{formatDurationLong(durationSec)}</span>.
      </p>
    </form>
  );
}
