import { ArrowRight, CheckCircle2, Loader2, Sparkles, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { ApiError, api } from '../../lib/api';

interface NormalizeChange {
  id: string;
  from: string;
  to: string;
  action: 'rename' | 'merge' | 'remove';
  bookCount: number;
}

interface NormalizeAuthorRolesModalProps {
  onClose: () => void;
  onNormalized: () => void;
}

export function NormalizeAuthorRolesModal({
  onClose,
  onNormalized,
}: NormalizeAuthorRolesModalProps) {
  const [loading, setLoading] = useState(true);
  const [applying, setApplying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [removeTranslators, setRemoveTranslators] = useState(true);
  const [changes, setChanges] = useState<NormalizeChange[]>([]);
  const [result, setResult] = useState<{
    renamedCount: number;
    mergedCount: number;
    removedCount: number;
    affectedBookCount: number;
  } | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    api
      .normalizeAuthorRoles({ dryRun: true, removeTranslators })
      .then((res) => {
        if (!cancelled) {
          setChanges(res.changes);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof ApiError ? err.message : 'Failed to preview author changes');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [removeTranslators]);

  const handleApply = async () => {
    setApplying(true);
    setError(null);
    try {
      const res = await api.normalizeAuthorRoles({ dryRun: false, removeTranslators });
      setResult({
        renamedCount: res.renamedCount,
        mergedCount: res.mergedCount,
        removedCount: res.removedCount,
        affectedBookCount: res.affectedBookCount,
      });
      onNormalized();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to normalize author roles');
    } finally {
      setApplying(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="normalize-author-roles-title"
    >
      <div className="flex max-h-[85vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-stone-800 bg-stone-950 shadow-2xl">
        <div className="flex items-center justify-between border-b border-stone-800 px-5 py-4">
          <div className="flex items-center gap-2.5">
            <Sparkles className="h-5 w-5 text-amber-400" />
            <div>
              <h2
                id="normalize-author-roles-title"
                className="text-base font-semibold text-stone-100"
              >
                Normalize Author Roles
              </h2>
              <p className="text-xs text-stone-400">
                Standardize role suffixes like &ldquo;- translated by&rdquo; to &ldquo;-
                translator&rdquo; and merge any resulting duplicates.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-stone-400 hover:bg-stone-800 hover:text-stone-200"
            aria-label="Close"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-4">
          {!result && (
            <label className="mb-4 flex cursor-pointer items-center gap-2.5 rounded-xl border border-stone-800 bg-stone-900/60 px-3.5 py-2.5 text-xs text-stone-200">
              <input
                id="normalize-remove-translators"
                name="removeTranslators"
                type="checkbox"
                checked={removeTranslators}
                onChange={(e) => setRemoveTranslators(e.target.checked)}
                className="h-4 w-4 rounded border-stone-600 bg-stone-950 text-amber-500 focus:ring-amber-500"
              />
              <span>
                Remove translator entries from books{' '}
                <span className="text-stone-400">(kept if a book has no other author)</span>
              </span>
            </label>
          )}

          {error && (
            <div className="mb-4 rounded-xl border border-rose-500/30 bg-rose-950/40 px-3.5 py-2.5 text-xs text-rose-200">
              {error}
            </div>
          )}

          {loading ? (
            <div className="flex items-center justify-center gap-2 py-12 text-sm text-stone-400">
              <Loader2 className="h-4 w-4 animate-spin text-amber-400" />
              Scanning authors…
            </div>
          ) : result ? (
            <div className="flex flex-col items-center gap-2 py-8 text-center">
              <CheckCircle2 className="h-10 w-10 text-emerald-400" />
              <p className="text-sm font-medium text-stone-100">Author roles normalized</p>
              <p className="text-xs text-stone-400">
                {result.removedCount > 0 ? `${result.removedCount} removed, ` : ''}
                {result.renamedCount} renamed, {result.mergedCount} merged, across{' '}
                {result.affectedBookCount} {result.affectedBookCount === 1 ? 'book' : 'books'}.
              </p>
            </div>
          ) : changes.length === 0 ? (
            <div className="py-10 text-center text-sm text-stone-400">
              All author role suffixes are already normalized.
            </div>
          ) : (
            <div className="space-y-2">
              <p className="text-xs text-stone-400">
                Found {changes.length} {changes.length === 1 ? 'author' : 'authors'} to update:
              </p>
              <ul className="divide-y divide-stone-800/80 rounded-xl border border-stone-800 bg-stone-900/50">
                {changes.map((ch) => (
                  <li
                    key={`${ch.id}-${ch.action}`}
                    className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 text-xs"
                  >
                    <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                      <span className="text-stone-400 line-through">{ch.from}</span>
                      {ch.action !== 'remove' && (
                        <>
                          <ArrowRight className="h-3 w-3 shrink-0 text-stone-500" />
                          <span className="font-medium text-stone-100">{ch.to}</span>
                        </>
                      )}
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      <span
                        className={
                          ch.action === 'remove'
                            ? 'rounded-full bg-rose-500/20 px-2 py-0.5 text-[10px] font-semibold text-rose-300'
                            : ch.action === 'merge'
                              ? 'rounded-full bg-amber-500/20 px-2 py-0.5 text-[10px] font-semibold text-amber-300'
                              : 'rounded-full bg-sky-500/20 px-2 py-0.5 text-[10px] font-semibold text-sky-300'
                        }
                      >
                        {ch.action === 'remove'
                          ? 'Remove'
                          : ch.action === 'merge'
                            ? 'Merge'
                            : 'Rename'}
                      </span>
                      <span className="text-[11px] text-stone-500">
                        {ch.bookCount} {ch.bookCount === 1 ? 'book' : 'books'}
                      </span>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-stone-800 px-5 py-3.5">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl border border-stone-700 bg-stone-900 px-3.5 py-2 text-xs font-medium text-stone-200 hover:bg-stone-800"
          >
            {result ? 'Done' : 'Cancel'}
          </button>
          {!result && changes.length > 0 && (
            <button
              type="button"
              disabled={applying}
              onClick={() => void handleApply()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 px-4 py-2 text-xs font-semibold text-stone-950 hover:bg-amber-400 disabled:opacity-50"
            >
              {applying && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              Apply {changes.length} {changes.length === 1 ? 'Change' : 'Changes'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
