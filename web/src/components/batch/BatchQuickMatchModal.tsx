import { Check, ChevronDown, Loader2, Sparkles, X } from 'lucide-react';
import { type FormEvent, useEffect, useState } from 'react';
import { ApiError, api } from '../../lib/api';
import { formatMatchDate, formatMatchSourceLabel } from '../../lib/match-sources';
import {
  ALL_QUICK_MATCH_OVERWRITE_FIELDS,
  QUICK_MATCH_FIELD_OPTIONS,
  readStoredExcludeTranslators,
  readStoredQuickMatchOverwriteFields,
  writeStoredExcludeTranslators,
  writeStoredQuickMatchOverwriteFields,
} from '../../lib/quick-match-fields';
import { useModalBackHandler } from '../../lib/useModalBackHandler';
import type {
  AudibleRegion,
  BatchJob,
  BookSummary,
  QuickMatchOverwriteField,
  QuickMatchProvider,
} from '../../types/api';

interface BatchQuickMatchModalProps {
  books: BookSummary[];
  scopeLabel?: string;
  onClose: () => void;
  onStarted: (job: BatchJob) => void;
}

const REGIONS: Array<{ code: AudibleRegion; label: string }> = [
  { code: 'us', label: 'United States (.com)' },
  { code: 'uk', label: 'United Kingdom (.co.uk)' },
  { code: 'ca', label: 'Canada (.ca)' },
  { code: 'au', label: 'Australia (.com.au)' },
  { code: 'de', label: 'Germany (.de)' },
  { code: 'fr', label: 'France (.fr)' },
  { code: 'es', label: 'Spain (.es)' },
  { code: 'it', label: 'Italy (.it)' },
  { code: 'in', label: 'India (.in)' },
  { code: 'jp', label: 'Japan (.co.jp)' },
];

const QUICK_MATCH_PROVIDERS: Array<{ value: QuickMatchProvider; label: string }> = [
  { value: 'auto', label: 'Auto (Audible → Apple Books → Google Books → Open Library)' },
  { value: 'audible', label: 'Audible only' },
  { value: 'itunes', label: 'Apple Books (iTunes)' },
  { value: 'google_books', label: 'Google Books' },
  { value: 'open_library', label: 'Open Library' },
];

export function BatchQuickMatchModal({
  books,
  scopeLabel,
  onClose,
  onStarted,
}: BatchQuickMatchModalProps) {
  const [provider, setProvider] = useState<QuickMatchProvider>('auto');
  const [region, setRegion] = useState<AudibleRegion>('us');
  const [overwriteFields, setOverwriteFields] = useState(true);
  const [selectedOverwriteFields, setSelectedOverwriteFields] = useState<
    QuickMatchOverwriteField[]
  >(() => readStoredQuickMatchOverwriteFields());
  const [overwriteCover, setOverwriteCover] = useState(true);
  const [skipMatched, setSkipMatched] = useState(true);
  const [writeSidecar, setWriteSidecar] = useState(true);
  const [excludeTranslators, setExcludeTranslators] = useState<boolean>(() =>
    readStoredExcludeTranslators()
  );
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useModalBackHandler(onClose, { canClose: () => !starting });

  const updateSelectedOverwriteFields = (next: QuickMatchOverwriteField[]) => {
    setSelectedOverwriteFields(next);
    writeStoredQuickMatchOverwriteFields(next);
  };

  const toggleOverwriteField = (key: QuickMatchOverwriteField) => {
    const selectedSet = new Set(selectedOverwriteFields);
    if (selectedSet.has(key)) {
      selectedSet.delete(key);
    } else {
      selectedSet.add(key);
    }
    updateSelectedOverwriteFields(
      ALL_QUICK_MATCH_OVERWRITE_FIELDS.filter((field) => selectedSet.has(field))
    );
  };

  const alreadyMatchedCount = books.filter((b) => b.isMatched).length;
  const allAlreadyMatched = books.length > 0 && alreadyMatchedCount === books.length;
  const singleMatchedBook = books.length === 1 && books[0]?.isMatched ? books[0] : null;
  const singleMatchDetails = singleMatchedBook
    ? [
        singleMatchedBook.matchedSource
          ? formatMatchSourceLabel(singleMatchedBook.matchedSource)
          : null,
        formatMatchDate(singleMatchedBook.matchedAt),
      ]
        .filter(Boolean)
        .join(' · ')
    : null;

  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !starting) onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [onClose, starting]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (books.length === 0) return;
    setStarting(true);
    setError(null);
    try {
      const effectiveOverwriteFields = overwriteFields && selectedOverwriteFields.length > 0;
      const job = await api.batchQuickMatch(
        books.map((b) => b.id),
        {
          provider,
          region,
          overwriteFields: effectiveOverwriteFields,
          ...(effectiveOverwriteFields ? { overwriteFieldList: selectedOverwriteFields } : {}),
          overwriteCover,
          skipMatched,
          writeSidecar,
          excludeTranslators,
        }
      );
      onStarted(job);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to start Quick Match');
    } finally {
      setStarting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
      onClick={() => {
        if (!starting) onClose();
      }}
    >
      <div
        className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-stone-800 bg-stone-900 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-2 border-b border-stone-800 px-5 py-4">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-amber-500/15 text-amber-400">
              <Sparkles className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base font-semibold text-stone-100">
                Quick Match ({books.length} {books.length === 1 ? 'book' : 'books'})
              </h2>
              <p className="text-xs text-stone-400">
                {books.length === 1 ? (
                  scopeLabel ? (
                    <>
                      <span className="font-medium text-stone-300">{scopeLabel}</span> —
                      automatically search Audible and apply the best confident match.
                    </>
                  ) : (
                    'Automatically search Audible and apply the best confident match.'
                  )
                ) : scopeLabel ? (
                  <>
                    <span className="font-medium text-stone-300">{scopeLabel}</span> — automatically
                    search metadata providers and apply confident matches one by one.
                  </>
                ) : (
                  'Automatically search metadata providers and apply confident matches one by one.'
                )}
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={starting}
            onClick={onClose}
            className="shrink-0 rounded-lg p-1.5 text-stone-400 hover:bg-stone-800 hover:text-stone-100"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit}>
          <div className="space-y-4 px-5 py-4">
            {error && (
              <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-300">
                {error}
              </div>
            )}

            <div>
              <label
                htmlFor="batch-quick-match-provider"
                className="mb-1.5 block text-xs font-medium text-stone-300"
              >
                Metadata Provider
              </label>
              <div className="relative">
                <select
                  id="batch-quick-match-provider"
                  name="provider"
                  value={provider}
                  onChange={(e) => setProvider(e.target.value as QuickMatchProvider)}
                  className="w-full appearance-none rounded-xl border border-stone-700 bg-stone-950 py-2 pl-3 pr-9 text-sm text-stone-100 outline-none focus:border-amber-500"
                >
                  {QUICK_MATCH_PROVIDERS.map((p) => (
                    <option key={p.value} value={p.value}>
                      {p.label}
                    </option>
                  ))}
                </select>
                <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-stone-500" />
              </div>
            </div>

            <div>
              <label
                htmlFor="batch-quick-match-region"
                className="mb-1.5 block text-xs font-medium text-stone-300"
              >
                Storefront Region
              </label>
              <div className="relative">
                <select
                  id="batch-quick-match-region"
                  name="region"
                  value={region}
                  disabled={provider === 'google_books' || provider === 'open_library'}
                  onChange={(e) => setRegion(e.target.value as AudibleRegion)}
                  className="w-full appearance-none rounded-xl border border-stone-700 bg-stone-950 py-2 pl-3 pr-9 text-sm text-stone-100 outline-none focus:border-amber-500 disabled:opacity-50"
                >
                  {REGIONS.map((r) => (
                    <option key={r.code} value={r.code}>
                      {r.label}
                    </option>
                  ))}
                </select>
                <ChevronDown
                  aria-hidden="true"
                  className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-stone-400"
                />
              </div>
            </div>

            <div className="space-y-2.5 rounded-xl border border-stone-800 bg-stone-950/50 p-3.5">
              <div>
                <label className="flex cursor-pointer items-start gap-2.5 text-xs">
                  <input
                    id="batch-quick-match-overwrite-fields"
                    name="overwriteFields"
                    type="checkbox"
                    checked={overwriteFields}
                    onChange={(e) => setOverwriteFields(e.target.checked)}
                    className="mt-0.5 h-4 w-4 rounded border-stone-700 bg-stone-900 accent-amber-500"
                  />
                  <span>
                    <strong className="block font-medium text-stone-200">
                      Overwrite existing metadata
                    </strong>
                    <span className="text-stone-500">
                      When unchecked, only empty/missing fields are filled in.
                    </span>
                  </span>
                </label>

                {overwriteFields && (
                  <div className="mt-2.5 ml-6 rounded-lg border border-stone-800/90 bg-stone-900/70 p-2.5">
                    <div className="mb-2 flex items-center justify-between gap-2 text-[11px]">
                      <span className="font-medium text-stone-300">
                        Fields to overwrite ({selectedOverwriteFields.length}/
                        {QUICK_MATCH_FIELD_OPTIONS.length})
                      </span>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={
                            selectedOverwriteFields.length === QUICK_MATCH_FIELD_OPTIONS.length
                          }
                          onClick={() =>
                            updateSelectedOverwriteFields([...ALL_QUICK_MATCH_OVERWRITE_FIELDS])
                          }
                          className="font-medium text-amber-400 transition hover:text-amber-300 disabled:cursor-default disabled:text-stone-600"
                        >
                          All
                        </button>
                        <span className="text-stone-700" aria-hidden="true">
                          ·
                        </span>
                        <button
                          type="button"
                          disabled={selectedOverwriteFields.length === 0}
                          onClick={() => updateSelectedOverwriteFields([])}
                          className="font-medium text-stone-400 transition hover:text-stone-200 disabled:cursor-default disabled:text-stone-600"
                        >
                          None
                        </button>
                      </div>
                    </div>

                    <div className="flex flex-wrap gap-1.5">
                      {QUICK_MATCH_FIELD_OPTIONS.map((option) => {
                        const isSelected = selectedOverwriteFields.includes(option.key);
                        return (
                          <button
                            key={option.key}
                            type="button"
                            aria-pressed={isSelected}
                            onClick={() => toggleOverwriteField(option.key)}
                            className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium transition ${
                              isSelected
                                ? 'border-amber-500/50 bg-amber-500/15 text-amber-200 hover:bg-amber-500/20'
                                : 'border-stone-800 bg-stone-950/70 text-stone-400 hover:border-stone-700 hover:text-stone-200'
                            }`}
                          >
                            {isSelected && <Check className="h-3 w-3 shrink-0 text-amber-400" />}
                            <span>{option.label}</span>
                          </button>
                        );
                      })}
                    </div>

                    <p className="mt-2 text-[11px] text-stone-500">
                      {selectedOverwriteFields.length === 0
                        ? 'No fields selected — only empty/missing fields will be filled in.'
                        : 'Unchecked fields will still be filled in if currently empty.'}
                    </p>
                  </div>
                )}
              </div>

              <label className="flex cursor-pointer items-start gap-2.5 text-xs">
                <input
                  id="batch-quick-match-overwrite-cover"
                  name="overwriteCover"
                  type="checkbox"
                  checked={overwriteCover}
                  onChange={(e) => setOverwriteCover(e.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded border-stone-700 bg-stone-900 accent-amber-500"
                />
                <span>
                  <strong className="block font-medium text-stone-200">
                    Overwrite existing covers
                  </strong>
                  <span className="text-stone-500">
                    When unchecked, only downloads covers for books missing cover art.
                  </span>
                </span>
              </label>

              <label className="flex cursor-pointer items-start gap-2.5 text-xs">
                <input
                  id="batch-quick-match-skip-matched"
                  name="skipMatched"
                  type="checkbox"
                  checked={skipMatched}
                  onChange={(e) => setSkipMatched(e.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded border-stone-700 bg-stone-900 accent-amber-500"
                />
                <span>
                  <strong className="block font-medium text-stone-200">
                    Skip books that have already been matched
                  </strong>
                  {alreadyMatchedCount === 0 ? (
                    <span className="text-stone-500">
                      Skips books previously matched via Quick Match or manual match.
                    </span>
                  ) : singleMatchedBook ? (
                    <span className={skipMatched ? 'text-amber-300/90' : 'text-stone-500'}>
                      This book is already matched
                      {singleMatchDetails ? ` (${singleMatchDetails})` : ''} and will be{' '}
                      {skipMatched ? 'skipped unless unchecked.' : 're-matched.'}
                    </span>
                  ) : allAlreadyMatched ? (
                    <span className={skipMatched ? 'text-amber-300/90' : 'text-stone-500'}>
                      All {books.length} books are already matched and will be{' '}
                      {skipMatched ? 'skipped unless unchecked.' : 're-matched.'}
                    </span>
                  ) : (
                    <span className="text-stone-500">
                      {alreadyMatchedCount} of {books.length} books{' '}
                      {alreadyMatchedCount === 1 ? 'is' : 'are'} already matched and will be{' '}
                      {skipMatched ? 'skipped.' : 're-matched.'}
                    </span>
                  )}
                </span>
              </label>

              <label className="flex cursor-pointer items-start gap-2.5 text-xs">
                <input
                  id="batch-quick-match-write-sidecar"
                  name="writeSidecar"
                  type="checkbox"
                  checked={writeSidecar}
                  onChange={(e) => setWriteSidecar(e.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded border-stone-700 bg-stone-900 accent-amber-500"
                />
                <span>
                  <strong className="block font-medium text-stone-200">
                    Write sidecar metadata.json &amp; cover files
                  </strong>
                </span>
              </label>

              <label className="flex cursor-pointer items-start gap-2.5 text-xs">
                <input
                  id="batch-quick-match-exclude-translators"
                  name="excludeTranslators"
                  type="checkbox"
                  checked={excludeTranslators}
                  onChange={(e) => {
                    const next = e.target.checked;
                    setExcludeTranslators(next);
                    writeStoredExcludeTranslators(next);
                  }}
                  className="mt-0.5 h-4 w-4 rounded border-stone-700 bg-stone-900 accent-amber-500"
                />
                <span>
                  <strong className="block font-medium text-stone-200">
                    Exclude translators from authors
                  </strong>
                  <span className="text-stone-500">
                    Omits translator entries (e.g. &ldquo;Name - translator&rdquo;) when applying
                    matched authors.
                  </span>
                </span>
              </label>
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 border-t border-stone-800 bg-stone-950/60 px-5 py-3.5">
            <button
              type="button"
              disabled={starting}
              onClick={onClose}
              className="rounded-xl border border-stone-700 bg-stone-900 px-4 py-2 text-xs font-medium text-stone-300 hover:bg-stone-800"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={starting || books.length === 0}
              className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 px-4 py-2 text-xs font-semibold text-stone-950 transition hover:bg-amber-400 disabled:opacity-50"
            >
              {starting ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Sparkles className="h-3.5 w-3.5" />
              )}
              Start Quick Match
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
