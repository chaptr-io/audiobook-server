import { Loader2, Sparkles, X } from 'lucide-react';
import { type FormEvent, useEffect, useState } from 'react';
import { ApiError, api } from '../../lib/api';
import { useModalBackHandler } from '../../lib/useModalBackHandler';
import type { AudibleRegion, AuthorSummary, BatchJob } from '../../types/api';

interface BatchMatchAuthorsModalProps {
  authors: AuthorSummary[];
  libraryId?: string | null;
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

export function BatchMatchAuthorsModal({
  authors,
  libraryId,
  onClose,
  onStarted,
}: BatchMatchAuthorsModalProps) {
  const [region, setRegion] = useState<AudibleRegion>('us');
  const [overwriteImage, setOverwriteImage] = useState(false);
  const [overwriteBio, setOverwriteBio] = useState(false);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useModalBackHandler(onClose, { canClose: () => !starting });

  const missingPhotoCount = authors.filter((a) => !a.imageUrl).length;
  const missingBioCount = authors.filter((a) => !a.bio?.trim()).length;
  const targetCount = authors.filter((a) => {
    const needsPhoto = overwriteImage || !a.imageUrl;
    const needsBio = overwriteBio || !a.bio?.trim();
    return needsPhoto || needsBio;
  }).length;

  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !starting) onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [onClose, starting]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (targetCount === 0) return;

    setStarting(true);
    setError(null);
    try {
      const targetIds = authors
        .filter((a) => overwriteImage || overwriteBio || !a.imageUrl || !a.bio?.trim())
        .map((a) => a.id);

      const job = await api.batchMatchAuthors({
        authorIds: targetIds.length > 0 ? targetIds : undefined,
        libraryId: libraryId ?? undefined,
        region,
        overwriteImage,
        overwriteBio,
      });
      onStarted(job);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to start author matching');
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
        className="w-full max-w-md overflow-hidden rounded-2xl border border-stone-800 bg-stone-900 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-stone-800 px-5 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-amber-500/15 text-amber-400">
              <Sparkles className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-stone-100">Match All Authors</h2>
              <p className="text-xs text-stone-400">
                Fetch author portraits and biographies from Audnexus.
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={starting}
            onClick={onClose}
            className="rounded-lg p-1.5 text-stone-400 hover:bg-stone-800 hover:text-stone-100"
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

            <div className="grid grid-cols-3 gap-2 rounded-xl border border-stone-800 bg-stone-950/60 p-3 text-center">
              <div>
                <div className="text-sm font-semibold text-stone-100">{authors.length}</div>
                <div className="text-[11px] text-stone-500">Total</div>
              </div>
              <div>
                <div className="text-sm font-semibold text-amber-300">{missingPhotoCount}</div>
                <div className="text-[11px] text-stone-500">Missing photo</div>
              </div>
              <div>
                <div className="text-sm font-semibold text-stone-200">{missingBioCount}</div>
                <div className="text-[11px] text-stone-500">Missing bio</div>
              </div>
            </div>

            <div>
              <label
                htmlFor="batch-match-authors-region"
                className="mb-1.5 block text-xs font-medium text-stone-300"
              >
                Audible Region
              </label>
              <select
                id="batch-match-authors-region"
                name="region"
                value={region}
                onChange={(e) => setRegion(e.target.value as AudibleRegion)}
                className="w-full rounded-xl border border-stone-700 bg-stone-950 px-3 py-2 text-sm text-stone-100 outline-none focus:border-amber-500"
              >
                {REGIONS.map((r) => (
                  <option key={r.code} value={r.code}>
                    {r.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-2.5 rounded-xl border border-stone-800 bg-stone-950/50 p-3.5">
              <label className="flex cursor-pointer items-start gap-2.5 text-xs">
                <input
                  id="batch-match-authors-overwrite-image"
                  name="overwriteImage"
                  type="checkbox"
                  checked={overwriteImage}
                  onChange={(e) => setOverwriteImage(e.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded border-stone-700 bg-stone-900 accent-amber-500"
                />
                <span>
                  <strong className="block font-medium text-stone-200">
                    Overwrite existing portraits
                  </strong>
                  <span className="text-stone-500">
                    When unchecked, only downloads photos for authors missing one.
                  </span>
                </span>
              </label>

              <label className="flex cursor-pointer items-start gap-2.5 text-xs">
                <input
                  id="batch-match-authors-overwrite-bio"
                  name="overwriteBio"
                  type="checkbox"
                  checked={overwriteBio}
                  onChange={(e) => setOverwriteBio(e.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded border-stone-700 bg-stone-900 accent-amber-500"
                />
                <span>
                  <strong className="block font-medium text-stone-200">
                    Overwrite existing biographies
                  </strong>
                  <span className="text-stone-500">
                    When unchecked, only fills in biographies that are currently blank.
                  </span>
                </span>
              </label>
            </div>

            <p className="text-xs text-stone-400">
              {targetCount === 0
                ? 'All authors already have a photo and biography. Enable an overwrite option above to re-match them.'
                : `Will scan ${targetCount} ${targetCount === 1 ? 'author' : 'authors'} in the background.`}
            </p>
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
              disabled={starting || targetCount === 0}
              className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 px-4 py-2 text-xs font-semibold text-stone-950 transition hover:bg-amber-400 disabled:opacity-50"
            >
              {starting ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Sparkles className="h-3.5 w-3.5" />
              )}
              Match {targetCount} {targetCount === 1 ? 'Author' : 'Authors'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
