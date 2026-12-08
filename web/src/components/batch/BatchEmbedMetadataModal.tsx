import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  FileAudio,
  Loader2,
  RefreshCw,
  X,
} from 'lucide-react';
import { type FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import { usePlayer } from '../../context/PlayerContext';
import { releasePlayerIfTargetingBooks } from '../../context/player/release-audio-handle';
import { ApiError, api } from '../../lib/api';
import { useModalBackHandler } from '../../lib/useModalBackHandler';
import type { BatchJob, BookSummary } from '../../types/api';

export interface BatchEmbedMetadataModalProps {
  seriesId: string;
  libraryId?: string;
  seriesName: string;
  books: BookSummary[];
  batchJobs: BatchJob[];
  onClose: () => void;
  onStarted: (job: BatchJob) => void;
  onCheckStarted: (job: BatchJob) => void;
}

export function BatchEmbedMetadataModal({
  seriesId,
  libraryId,
  seriesName,
  books,
  batchJobs,
  onClose,
  onStarted,
  onCheckStarted,
}: BatchEmbedMetadataModalProps) {
  const player = usePlayer();
  const [currentBooks, setCurrentBooks] = useState<BookSummary[]>(books);
  useEffect(() => {
    setCurrentBooks(books);
  }, [books]);

  const {
    availableBooks,
    missingCount,
    inSyncCount,
    outOfSyncCount,
    uncheckedCount,
    unmatchedCount,
  } = useMemo(() => {
    const available = currentBooks.filter((b) => !b.missingAt);
    return {
      availableBooks: available,
      missingCount: currentBooks.length - available.length,
      inSyncCount: available.filter((b) => b.fileMetadataSynced === true).length,
      outOfSyncCount: available.filter((b) => b.fileMetadataSynced === false).length,
      uncheckedCount: available.filter((b) => b.fileMetadataSynced === null).length,
      unmatchedCount: available.filter((b) => !b.isMatched).length,
    };
  }, [currentBooks]);

  const allInSync = availableBooks.length > 0 && inSyncCount === availableBooks.length;
  const hasMixedSync = inSyncCount > 0 && inSyncCount < availableBooks.length;

  const [skipInSync, setSkipInSync] = useState(true);
  const [skipUnmatched, setSkipUnmatched] = useState(true);
  const [embedCover, setEmbedCover] = useState(true);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [checkJobId, setCheckJobId] = useState<string | null>(null);
  const [startingCheck, setStartingCheck] = useState(false);
  const [refreshingBooks, setRefreshingBooks] = useState(false);
  const [checkError, setCheckError] = useState<string | null>(null);
  const refreshedForJobIdRef = useRef<string | null>(null);

  const activeCheckJob = useMemo(
    () => (checkJobId ? (batchJobs.find((j) => j.jobId === checkJobId) ?? null) : null),
    [batchJobs, checkJobId]
  );

  const isCheckJobRunning = Boolean(
    startingCheck ||
      (activeCheckJob &&
        (activeCheckJob.status === 'running' || activeCheckJob.status === 'cancelling'))
  );

  useEffect(() => {
    if (!activeCheckJob) return;
    if (activeCheckJob.status === 'running' || activeCheckJob.status === 'cancelling') return;
    if (refreshedForJobIdRef.current === activeCheckJob.jobId) return;
    refreshedForJobIdRef.current = activeCheckJob.jobId;

    let active = true;
    setRefreshingBooks(true);
    api
      .getSeries(seriesId, libraryId)
      .then((res) => {
        if (!active) return;
        setCurrentBooks(res.books);
      })
      .catch(() => {
        // ignore refresh failure; App loadAll will still refresh in background
      })
      .finally(() => {
        if (active) setRefreshingBooks(false);
      });

    return () => {
      active = false;
    };
  }, [activeCheckJob, seriesId, libraryId]);

  useModalBackHandler(onClose, { canClose: () => !starting });

  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !starting) onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [onClose, starting]);

  const targetBooks = useMemo(() => {
    return availableBooks.filter((b) => {
      if (hasMixedSync && skipInSync && b.fileMetadataSynced === true) return false;
      if (skipUnmatched && !b.isMatched) return false;
      return true;
    });
  }, [availableBooks, hasMixedSync, skipInSync, skipUnmatched]);

  const anyHasCover = useMemo(() => targetBooks.some((b) => b.hasCover), [targetBooks]);

  const handleCheckSync = async () => {
    if (availableBooks.length === 0 || isCheckJobRunning || starting) return;
    setStartingCheck(true);
    setCheckError(null);
    try {
      const job = await api.batchCheckFileMetadata({
        bookIds: availableBooks.map((b) => b.id),
        onlyUnchecked: false,
      });
      refreshedForJobIdRef.current = null;
      setCheckJobId(job.jobId);
      onCheckStarted(job);
    } catch (err) {
      setCheckError(err instanceof ApiError ? err.message : 'Failed to start file metadata check');
    } finally {
      setStartingCheck(false);
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (targetBooks.length === 0) return;
    setStarting(true);
    setError(null);
    try {
      const targetBookIds = targetBooks.map((b) => b.id);
      await releasePlayerIfTargetingBooks(player, targetBookIds);
      const job = await api.batchEmbed(targetBookIds, anyHasCover && embedCover);
      onStarted(job);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to start batch embed');
    } finally {
      setStarting(false);
    }
  };

  const checkButtonLabel = isCheckJobRunning
    ? activeCheckJob
      ? `Checking ${activeCheckJob.completedBooks}/${activeCheckJob.totalBooks}…`
      : 'Checking…'
    : refreshingBooks
      ? 'Refreshing…'
      : uncheckedCount === availableBooks.length
        ? 'Check Sync'
        : 'Re-check';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="batch-embed-dialog-title"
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
              <h2 id="batch-embed-dialog-title" className="text-base font-semibold text-stone-100">
                Embed Metadata for Series
              </h2>
              <p className="text-xs text-stone-400">
                &ldquo;{seriesName}&rdquo; · {targetBooks.length}{' '}
                {targetBooks.length === 1 ? 'book' : 'books'}
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={starting}
            onClick={onClose}
            aria-label="Close dialog"
            className="rounded-lg p-1.5 text-stone-400 hover:bg-stone-800 hover:text-stone-100 disabled:opacity-50"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit}>
          <div className="space-y-4 px-5 py-4">
            <p className="text-xs leading-relaxed text-stone-300">
              Tags each book&apos;s audio files via local scratch using{' '}
              <code className="text-amber-300">mutagen</code> (no re-encoding, chapters preserved,
              atomic swap on completion) with all current database metadata. Listening progress
              stays intact.
            </p>

            {/* Series Sync Status Summary */}
            {availableBooks.length === 0 ? (
              <div className="flex items-start gap-2.5 rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-200">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
                <div className="min-w-0 flex-1 space-y-0.5">
                  <p className="font-medium">All books in this series are missing on disk</p>
                  <p className="text-[11px] text-rose-300/80">
                    Embedding is unavailable until audio files are accessible again.
                  </p>
                </div>
              </div>
            ) : allInSync ? (
              <div className="flex items-start gap-2.5 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-200">
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <p className="font-medium">
                      All {inSyncCount} {inSyncCount === 1 ? 'book is' : 'books are'} in sync with
                      database
                    </p>
                    <button
                      type="button"
                      disabled={isCheckJobRunning || refreshingBooks || starting}
                      onClick={() => void handleCheckSync()}
                      className="inline-flex shrink-0 items-center gap-1 rounded-md border border-emerald-500/35 bg-emerald-500/15 px-2 py-0.5 text-[11px] font-medium text-emerald-200 transition hover:bg-emerald-500/25 disabled:cursor-not-allowed disabled:opacity-60"
                    >
                      {isCheckJobRunning || refreshingBooks ? (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      ) : (
                        <RefreshCw className="h-3 w-3" />
                      )}
                      {checkButtonLabel}
                    </button>
                  </div>
                  <p className="text-[11px] text-emerald-200/80">
                    Embedded tags and cover art already match the database. Re-embedding is not
                    needed.
                    {missingCount > 0
                      ? ` (${missingCount} missing ${missingCount === 1 ? 'book' : 'books'} skipped.)`
                      : ''}
                  </p>
                </div>
              </div>
            ) : (
              <div
                className={`flex items-start gap-2.5 rounded-xl border p-3 text-xs ${
                  outOfSyncCount > 0
                    ? 'border-amber-500/35 bg-amber-500/10 text-amber-100'
                    : 'border-stone-800 bg-stone-950/60 text-stone-200'
                }`}
              >
                {outOfSyncCount > 0 ? (
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
                ) : (
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-stone-400" />
                )}
                <div className="min-w-0 flex-1 space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <p className="font-medium">
                      {outOfSyncCount > 0
                        ? `${outOfSyncCount} ${outOfSyncCount === 1 ? 'book is' : 'books are'} out of sync with database`
                        : 'Series file metadata sync status'}
                    </p>
                    <button
                      type="button"
                      disabled={isCheckJobRunning || refreshingBooks || starting}
                      onClick={() => void handleCheckSync()}
                      className="inline-flex shrink-0 items-center gap-1 rounded-md border border-stone-700 bg-stone-900 px-2 py-0.5 text-[11px] font-medium text-stone-200 transition hover:border-amber-500/40 hover:text-amber-300 disabled:cursor-not-allowed disabled:opacity-60"
                    >
                      {isCheckJobRunning || refreshingBooks ? (
                        <Loader2 className="h-3 w-3 animate-spin text-amber-400" />
                      ) : (
                        <RefreshCw className="h-3 w-3" />
                      )}
                      {checkButtonLabel}
                    </button>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {outOfSyncCount > 0 && (
                      <span className="rounded-md bg-amber-500/15 px-1.5 py-0.5 text-[11px] font-medium text-amber-200 ring-1 ring-amber-500/25">
                        {outOfSyncCount} out of sync
                      </span>
                    )}
                    {uncheckedCount > 0 && (
                      <span className="rounded-md bg-stone-800 px-1.5 py-0.5 text-[11px] font-medium text-stone-300 ring-1 ring-stone-700">
                        {uncheckedCount} not checked
                      </span>
                    )}
                    {inSyncCount > 0 && (
                      <span className="rounded-md bg-emerald-500/15 px-1.5 py-0.5 text-[11px] font-medium text-emerald-200 ring-1 ring-emerald-500/25">
                        {inSyncCount} in sync
                      </span>
                    )}
                  </div>
                  {missingCount > 0 && (
                    <p className="text-[11px] text-stone-400">
                      {missingCount} missing {missingCount === 1 ? 'book' : 'books'} on disk will be
                      skipped.
                    </p>
                  )}
                </div>
              </div>
            )}

            {checkError && (
              <div className="flex items-center gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
                <AlertCircle className="h-4 w-4 shrink-0" />
                {checkError}
              </div>
            )}

            <div className="space-y-2.5 rounded-xl border border-stone-800 bg-stone-950/50 p-3.5">
              {hasMixedSync && (
                <label className="flex cursor-pointer items-center gap-2.5 text-xs text-stone-200">
                  <input
                    id="batch-embed-skip-in-sync"
                    name="skipInSync"
                    type="checkbox"
                    checked={skipInSync}
                    onChange={(e) => setSkipInSync(e.target.checked)}
                    className="h-4 w-4 rounded border-stone-700 bg-stone-950 accent-amber-500"
                  />
                  <span>
                    Skip {inSyncCount} {inSyncCount === 1 ? 'book' : 'books'} already in sync
                  </span>
                </label>
              )}

              <label className="flex cursor-pointer items-center gap-2.5 text-xs text-stone-200">
                <input
                  id="batch-embed-skip-unmatched"
                  name="skipUnmatched"
                  type="checkbox"
                  checked={skipUnmatched}
                  onChange={(e) => setSkipUnmatched(e.target.checked)}
                  className="h-4 w-4 rounded border-stone-700 bg-stone-950 accent-amber-500"
                />
                <span>
                  {unmatchedCount > 0
                    ? `Skip ${unmatchedCount} unmatched ${unmatchedCount === 1 ? 'audiobook' : 'audiobooks'}`
                    : 'Skip unmatched audiobooks (all matched)'}
                </span>
              </label>

              <label className="flex cursor-pointer items-center gap-2.5 text-xs text-stone-200">
                <input
                  id="batch-embed-metadata-cover"
                  name="embedCover"
                  type="checkbox"
                  checked={anyHasCover && embedCover}
                  disabled={!anyHasCover}
                  onChange={(e) => setEmbedCover(e.target.checked)}
                  className="h-4 w-4 rounded border-stone-700 bg-stone-950 accent-amber-500"
                />
                <span>Also embed cover art{!anyHasCover ? ' (no covers available)' : ''}</span>
              </label>
            </div>

            {error && (
              <div className="flex items-center gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
                <AlertCircle className="h-4 w-4 shrink-0" />
                {error}
              </div>
            )}
          </div>

          <div className="flex items-center justify-end gap-2 border-t border-stone-800 px-5 py-3.5">
            <button
              type="button"
              disabled={starting}
              onClick={onClose}
              className="rounded-lg border border-stone-700 px-3.5 py-2 text-xs font-medium text-stone-300 transition hover:bg-stone-800 disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={starting || targetBooks.length === 0}
              className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-4 py-2 text-xs font-semibold text-stone-950 transition hover:bg-amber-400 disabled:opacity-60"
            >
              {starting ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <FileAudio className="h-3.5 w-3.5" />
              )}
              {allInSync
                ? targetBooks.length === availableBooks.length
                  ? 'Re-embed All Anyway'
                  : `Re-embed ${targetBooks.length} ${targetBooks.length === 1 ? 'Book' : 'Books'} Anyway`
                : `Embed ${targetBooks.length} ${targetBooks.length === 1 ? 'Book' : 'Books'}`}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
