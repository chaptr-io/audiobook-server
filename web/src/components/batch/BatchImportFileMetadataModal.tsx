import { AlertTriangle, FileAudio, Loader2, X } from 'lucide-react';
import { type FormEvent, useEffect, useState } from 'react';
import { api, ApiError } from '../../lib/api';
import { useModalBackHandler } from '../../lib/useModalBackHandler';
import type { BatchJob, BookSummary, LibrarySummary } from '../../types/api';

interface BatchImportFileMetadataModalProps {
  books?: BookSummary[];
  library?: LibrarySummary;
  onClose: () => void;
  onStarted: (job: BatchJob) => void;
}

export function BatchImportFileMetadataModal({
  books,
  library,
  onClose,
  onStarted,
}: BatchImportFileMetadataModalProps) {
  const [writeSidecar, setWriteSidecar] = useState(true);
  const [importCover, setImportCover] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useModalBackHandler(onClose, { canClose: () => !starting && !confirming });
  useModalBackHandler(() => setConfirming(false), {
    enabled: confirming,
    canClose: () => !starting,
  });

  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !starting) {
        if (confirming) setConfirming(false);
        else onClose();
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [onClose, starting, confirming]);

  const targetCount = library ? library.bookCount : (books?.length ?? 0);
  const scopeLabel = library
    ? `"${library.name}" (${targetCount} ${targetCount === 1 ? 'book' : 'books'})`
    : `${targetCount} ${targetCount === 1 ? 'book' : 'books'}`;

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (starting || targetCount === 0) return;
    setError(null);
    setConfirming(true);
  };

  const handleConfirmImport = async () => {
    setStarting(true);
    setError(null);
    try {
      const job = await api.batchImportFileMetadata({
        ...(library ? { libraryId: library.id } : { bookIds: (books ?? []).map((b) => b.id) }),
        writeSidecar,
        importCover,
      });
      onStarted(job);
    } catch (err) {
      setConfirming(false);
      setError(
        err instanceof ApiError ? err.message : 'Failed to start file metadata import job'
      );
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
              <FileAudio className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-stone-100">
                Import from File Metadata
              </h2>
              <p className="text-xs text-stone-400">Target: {scopeLabel}</p>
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

            <p className="text-xs leading-relaxed text-stone-300">
              Reads embedded tags directly from each audiobook&apos;s audio file and updates all
              populated fields (title, author, narrator, series, publisher, etc.) in the database.
              Tags missing from the audio file keep their current database values.
            </p>

            <div className="space-y-2.5 rounded-xl border border-stone-800 bg-stone-950/50 p-3.5">
              <label className="flex cursor-pointer items-start gap-2.5 text-xs">
                <input
                  id="batch-import-write-sidecar"
                  name="writeSidecar"
                  type="checkbox"
                  checked={writeSidecar}
                  onChange={(e) => setWriteSidecar(e.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded border-stone-700 bg-stone-900 accent-amber-500"
                />
                <span>
                  <strong className="block font-medium text-stone-200">
                    Also update sidecar <code className="text-amber-300">metadata.json</code>
                  </strong>
                  <span className="text-stone-500">
                    Writes the corrected metadata back to each book&apos;s{' '}
                    <code className="text-stone-400">metadata.json</code> while preserving extra
                    fields such as chapters.
                  </span>
                </span>
              </label>

              <label className="flex cursor-pointer items-start gap-2.5 text-xs">
                <input
                  id="batch-import-cover"
                  name="importCover"
                  type="checkbox"
                  checked={importCover}
                  onChange={(e) => setImportCover(e.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded border-stone-700 bg-stone-900 accent-amber-500"
                />
                <span>
                  <strong className="block font-medium text-stone-200">
                    Also import embedded cover art
                  </strong>
                  <span className="text-stone-500">
                    Replaces cached covers (and sidecar covers when sidecar updates are enabled)
                    with embedded audio artwork.
                  </span>
                </span>
              </label>
            </div>

            <div className="flex items-start gap-2.5 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-2.5 text-xs leading-relaxed text-amber-200">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
              <p>
                <strong className="font-semibold text-amber-100">Overwrite warning:</strong>{' '}
                Starting this import will overwrite existing{' '}
                <strong className="font-medium text-amber-100">database metadata</strong>
                {writeSidecar && importCover ? (
                  <>
                    , <code className="text-amber-100">metadata.json</code> sidecar files, and{' '}
                    <strong className="font-medium text-amber-100">
                      existing cover art (cached &amp; sidecar)
                    </strong>
                  </>
                ) : writeSidecar ? (
                  <>
                    {' '}
                    and <code className="text-amber-100">metadata.json</code> sidecar files
                  </>
                ) : importCover ? (
                  <>
                    {' '}
                    and <strong className="font-medium text-amber-100">existing cover art</strong>
                  </>
                ) : null}{' '}
                for any tags present in the audio files. Your audio files themselves will not be
                modified.
              </p>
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
              disabled={starting || targetCount === 0}
              className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 px-4 py-2 text-xs font-semibold text-stone-950 transition hover:bg-amber-400 disabled:opacity-50"
            >
              <FileAudio className="h-3.5 w-3.5" />
              Start Import
            </button>
          </div>
        </form>
      </div>

      {confirming && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
          onClick={() => {
            if (!starting) setConfirming(false);
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="confirm-import-file-metadata-title"
            className="w-full max-w-sm overflow-hidden rounded-2xl border border-amber-500/35 bg-stone-950 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-stone-800 px-5 py-4">
              <div className="flex items-center gap-2">
                <AlertTriangle className="h-4 w-4 text-amber-400" />
                <h3
                  id="confirm-import-file-metadata-title"
                  className="text-sm font-semibold text-stone-100"
                >
                  Confirm File Metadata Import
                </h3>
              </div>
              <button
                type="button"
                disabled={starting}
                onClick={() => setConfirming(false)}
                aria-label="Close confirmation"
                className="rounded-lg p-1 text-stone-400 hover:bg-stone-800 hover:text-stone-100 disabled:opacity-50"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-3 px-5 py-4 text-xs leading-relaxed text-stone-300">
              <p>
                Are you sure you want to import embedded file metadata for{' '}
                <strong className="font-semibold text-stone-100">{scopeLabel}</strong>?
              </p>
              <ul className="list-disc space-y-1 pl-4 text-stone-400">
                <li>
                  Overwrites existing <strong className="text-stone-200">database metadata</strong>{' '}
                  for populated audio tags
                </li>
                {writeSidecar && (
                  <li>
                    Overwrites <code className="text-amber-300">metadata.json</code> sidecar files
                  </li>
                )}
                {importCover && (
                  <li>
                    Replaces <strong className="text-stone-200">existing cover art</strong>
                    {writeSidecar ? ' (cached & sidecar)' : ' (cached)'}
                  </li>
                )}
              </ul>
            </div>

            <div className="flex items-center justify-end gap-2 border-t border-stone-800 bg-stone-950/80 px-5 py-3.5">
              <button
                type="button"
                disabled={starting}
                onClick={() => setConfirming(false)}
                className="rounded-xl border border-stone-700 bg-stone-900 px-3.5 py-1.5 text-xs font-medium text-stone-300 transition hover:bg-stone-800 disabled:opacity-50"
              >
                Go Back
              </button>
              <button
                type="button"
                disabled={starting}
                onClick={() => void handleConfirmImport()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 px-3.5 py-1.5 text-xs font-semibold text-stone-950 transition hover:bg-amber-400 disabled:opacity-50"
              >
                {starting ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <FileAudio className="h-3.5 w-3.5" />
                )}
                Yes, Start Import
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
