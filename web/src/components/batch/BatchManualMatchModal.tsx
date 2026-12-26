import { CheckCircle2, Info, Loader2, RotateCcw, X } from 'lucide-react';
import { type FormEvent, useMemo, useState } from 'react';
import { ApiError, api } from '../../lib/api';
import type { BookSummary } from '../../types/api';
import { Modal } from '../ui/Modal';

export type BatchManualMatchAction = 'mark' | 'clear';

export interface BatchManualMatchResult {
  action: BatchManualMatchAction;
  updatedCount: number;
  skippedCount: number;
  sidecarsWritten: number;
  items: BookSummary[];
}

export interface BatchManualMatchModalProps {
  books: BookSummary[];
  scopeLabel?: string;
  onClose: () => void;
  onSaved: (result: BatchManualMatchResult) => void;
}

export function BatchManualMatchModal({
  books,
  scopeLabel,
  onClose,
  onSaved,
}: BatchManualMatchModalProps) {
  const counts = useMemo(() => {
    let unmatched = 0;
    let manual = 0;
    let provider = 0;

    for (const book of books) {
      const isMatched = Boolean(book.isMatched || book.matchedAt || book.matchedSource);
      if (!isMatched) {
        unmatched++;
      } else if (book.matchedSource === 'manual') {
        manual++;
      } else {
        provider++;
      }
    }

    return { unmatched, manual, provider };
  }, [books]);

  const [action, setAction] = useState<BatchManualMatchAction>(() =>
    counts.unmatched > 0 ? 'mark' : 'clear'
  );
  const [includeProviderMatched, setIncludeProviderMatched] = useState(false);
  const [writeSidecar, setWriteSidecar] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const affectedCount =
    action === 'mark'
      ? counts.unmatched + (includeProviderMatched ? counts.provider : 0)
      : counts.manual + (includeProviderMatched ? counts.provider : 0);

  const skippedCount = books.length - affectedCount;

  const handleActionChange = (next: BatchManualMatchAction) => {
    if (next === action) return;
    setAction(next);
    setIncludeProviderMatched(false);
    setError(null);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (books.length === 0 || affectedCount === 0) return;

    setSubmitting(true);
    setError(null);
    try {
      const res = await api.batchManualMatch(
        books.map((b) => b.id),
        {
          action,
          includeProviderMatched,
          writeSidecar,
        }
      );
      onSaved({
        action,
        updatedCount: res.updatedCount,
        skippedCount: res.skippedCount,
        sidecarsWritten: res.sidecarsWritten,
        items: res.items,
      });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to update match status');
    } finally {
      setSubmitting(false);
    }
  };

  const bookNoun = (n: number) => (n === 1 ? 'book' : 'books');

  return (
    <Modal
      onClose={onClose}
      disableClose={submitting}
      ariaLabel={`Manual Match (${books.length} ${bookNoun(books.length)})`}
      panelClassName="max-w-lg rounded-2xl border border-stone-800 bg-stone-900 shadow-2xl sm:h-[34rem]"
    >
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-stone-800 px-5 py-4">
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-amber-500/15 text-amber-400">
            {action === 'mark' ? (
              <CheckCircle2 className="h-4 w-4" />
            ) : (
              <RotateCcw className="h-4 w-4" />
            )}
          </div>
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-stone-100">
              Manual Match ({books.length} {bookNoun(books.length)})
            </h2>
            <p className="text-xs text-stone-400">
              {scopeLabel ? (
                <>
                  <span className="font-medium text-stone-300">{scopeLabel}</span> — mark books as
                  manually verified or clear match status.
                </>
              ) : (
                'Mark selected books as manually verified or clear their match status.'
              )}
            </p>
          </div>
        </div>
        <button
          type="button"
          disabled={submitting}
          onClick={onClose}
          aria-label="Close"
          className="shrink-0 rounded-lg p-1.5 text-stone-400 hover:bg-stone-800 hover:text-stone-100 disabled:opacity-40"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <form onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col">
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
          {/* Mode toggle */}
          <div
            role="radiogroup"
            aria-label="Manual match action"
            className="grid grid-cols-2 gap-1.5 rounded-xl border border-stone-800 bg-stone-950/70 p-1"
          >
            <button
              type="button"
              role="radio"
              aria-checked={action === 'mark'}
              disabled={submitting}
              onClick={() => handleActionChange('mark')}
              className={`flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold transition ${
                action === 'mark'
                  ? 'bg-amber-500 text-stone-950 shadow-sm'
                  : 'text-stone-300 hover:bg-stone-800/80 hover:text-stone-100'
              }`}
            >
              <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
              <span>Mark Verified</span>
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={action === 'clear'}
              disabled={submitting}
              onClick={() => handleActionChange('clear')}
              className={`flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold transition ${
                action === 'clear'
                  ? 'bg-amber-500 text-stone-950 shadow-sm'
                  : 'text-stone-300 hover:bg-stone-800/80 hover:text-stone-100'
              }`}
            >
              <RotateCcw className="h-3.5 w-3.5 shrink-0" />
              <span>Clear Match</span>
            </button>
          </div>

          {/* Selection breakdown */}
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-stone-700/80 bg-stone-800/70 px-2.5 py-1 text-stone-200">
              <span className="font-semibold text-stone-100">{counts.unmatched}</span>
              <span className="text-stone-400">unmatched</span>
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-stone-700/80 bg-stone-800/70 px-2.5 py-1 text-stone-200">
              <span className="font-semibold text-emerald-400">{counts.manual}</span>
              <span className="text-stone-400">manual</span>
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-stone-700/80 bg-stone-800/70 px-2.5 py-1 text-stone-200">
              <span className="font-semibold text-amber-400">{counts.provider}</span>
              <span className="text-stone-400">external provider</span>
            </span>
          </div>

          {/* Explanation box */}
          <div className="rounded-xl border border-stone-800 bg-stone-950/60 p-3.5 text-xs leading-relaxed text-stone-300">
            <div className="mb-1.5 flex items-center gap-1.5 font-semibold text-stone-100">
              <Info className="h-3.5 w-3.5 shrink-0 text-amber-400" />
              <span>What this will do</span>
            </div>
            {action === 'mark' ? (
              <ul className="list-disc space-y-1 pl-4 text-stone-300">
                <li>
                  Marks eligible books as <strong className="text-stone-100">Manual</strong>{' '}
                  verified so they leave the <em>Unmatched</em> filter.
                </li>
                <li>
                  Quick Match will skip them by default (unless you uncheck{' '}
                  <em>Skip already matched</em>).
                </li>
                <li>
                  Existing metadata, covers, and audio files are{' '}
                  <strong className="text-stone-100">not modified</strong>.
                </li>
                <li>You can reverse this anytime using the same menu with Clear Match.</li>
              </ul>
            ) : (
              <ul className="list-disc space-y-1 pl-4 text-stone-300">
                <li>
                  Clears the match status so eligible books return to the{' '}
                  <strong className="text-stone-100">Unmatched</strong> state.
                </li>
                <li>They will be included again in future Quick Match runs.</li>
                <li>
                  Existing metadata, covers, and audio files are{' '}
                  <strong className="text-stone-100">not modified</strong>.
                </li>
              </ul>
            )}
          </div>

          {/* Options */}
          <div className="space-y-2.5">
            {counts.provider > 0 && (
              <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-stone-800 bg-stone-950/40 px-3.5 py-2.5 text-xs transition hover:border-stone-700">
                <input
                  type="checkbox"
                  name="includeProviderMatched"
                  checked={includeProviderMatched}
                  disabled={submitting}
                  onChange={(e) => setIncludeProviderMatched(e.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded border-stone-700 bg-stone-900 accent-amber-500"
                />
                <span className="min-w-0 flex-1">
                  <span className="block font-medium text-stone-200">
                    {action === 'mark'
                      ? `Also overwrite ${counts.provider} ${bookNoun(counts.provider)} matched via an external provider`
                      : `Also clear ${counts.provider} ${bookNoun(counts.provider)} matched via an external provider`}
                  </span>
                  <span className="mt-0.5 block text-[11px] text-stone-400">
                    {action === 'mark'
                      ? 'Off by default so books already matched to Audible or other providers keep their provider match status.'
                      : 'Off by default so reversing manual matches does not unmatch books matched to Audible or other providers.'}
                  </span>
                </span>
              </label>
            )}

            <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-stone-800 bg-stone-950/40 px-3.5 py-2.5 text-xs transition hover:border-stone-700">
              <input
                type="checkbox"
                name="writeSidecar"
                checked={writeSidecar}
                disabled={submitting}
                onChange={(e) => setWriteSidecar(e.target.checked)}
                className="mt-0.5 h-4 w-4 rounded border-stone-700 bg-stone-900 accent-amber-500"
              />
              <span className="min-w-0 flex-1">
                <span className="block font-medium text-stone-200">
                  Update metadata.json sidecars
                </span>
                <span className="mt-0.5 block text-[11px] text-stone-400">
                  Persists the match status alongside each book&apos;s files so it survives
                  re-scans.
                </span>
              </span>
            </label>
          </div>

          {/* Summary notice */}
          {affectedCount === 0 ? (
            <p className="rounded-lg border border-amber-500/25 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
              {action === 'mark'
                ? 'No books would be updated — all selected books are already matched.'
                : 'No books would be cleared — none of the selected books have a matching status to clear.'}
            </p>
          ) : skippedCount > 0 ? (
            <p className="text-xs text-stone-400">
              Will update <strong className="text-stone-200">{affectedCount}</strong>{' '}
              {bookNoun(affectedCount)} and skip{' '}
              <strong className="text-stone-200">{skippedCount}</strong>.
            </p>
          ) : null}

          {error && (
            <p
              role="alert"
              className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-200"
            >
              {error}
            </p>
          )}
        </div>

        <div className="flex shrink-0 items-center justify-end gap-2 border-t border-stone-800 px-5 py-3.5">
          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            className="rounded-lg border border-stone-700 px-3.5 py-2 text-xs font-medium text-stone-300 transition hover:bg-stone-800 hover:text-stone-100 disabled:opacity-40"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={submitting || affectedCount === 0}
            className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-4 py-2 text-xs font-semibold text-stone-950 transition hover:bg-amber-400 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {submitting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            {action === 'mark'
              ? `Mark ${affectedCount} ${bookNoun(affectedCount)} Verified`
              : `Clear Match (${affectedCount})`}
          </button>
        </div>
      </form>
    </Modal>
  );
}
