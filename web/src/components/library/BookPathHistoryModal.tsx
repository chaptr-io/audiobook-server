import { ArrowDown, CheckCircle2, FileAudio, FolderOpen, History, Loader2, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { ApiError, api } from '../../lib/api';
import { useModalBackHandler } from '../../lib/useModalBackHandler';
import type { BookPathHistoryResponse } from '../../types/api';

interface BookPathHistoryModalProps {
  bookId: string;
  bookTitle: string;
  isOpen: boolean;
  onClose: () => void;
}

const ACTION_LABELS: Record<string, string> = {
  organize: 'Organized',
  move_library: 'Moved Library',
  inbox_import: 'Inbox Import',
  scan_relocate: 'Relocated',
  scan_update: 'Scan Updated',
};

function formatTimestamp(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

function splitRelPath(relPath: string): { dir: string; name: string } {
  const idx = relPath.lastIndexOf('/');
  if (idx === -1) {
    return { dir: '', name: relPath };
  }
  return {
    dir: relPath.slice(0, idx + 1),
    name: relPath.slice(idx + 1),
  };
}

export function BookPathHistoryModal({
  bookId,
  bookTitle,
  isOpen,
  onClose,
}: BookPathHistoryModalProps) {
  useModalBackHandler(onClose, { enabled: isOpen });

  const [data, setData] = useState<BookPathHistoryResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    setLoading(true);
    setError(null);

    api
      .getBookPathHistory(bookId)
      .then((res) => {
        if (!cancelled) {
          setData(res);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof ApiError ? err.message : 'Failed to load path history');
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [bookId, isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-3 backdrop-blur-sm sm:p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="book-path-history-title"
    >
      <div
        className="flex max-h-[85vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-stone-800 bg-stone-950 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-stone-800/80 px-4 py-3.5 sm:px-5">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <History className="h-4 w-4 shrink-0 text-emerald-400" />
              <h2
                id="book-path-history-title"
                className="truncate text-base font-semibold text-stone-100"
              >
                Path &amp; Filename History
              </h2>
            </div>
            <p className="mt-0.5 truncate text-xs text-stone-400">{bookTitle}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="rounded-lg p-1.5 text-stone-400 transition hover:bg-stone-800 hover:text-stone-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-4 overflow-y-auto px-4 py-4 sm:px-5">
          {loading ? (
            <div className="flex items-center justify-center gap-2 py-10 text-sm text-stone-400">
              <Loader2 className="h-4 w-4 animate-spin" />
              Loading path history...
            </div>
          ) : error ? (
            <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-3 text-sm text-rose-200">
              {error}
            </div>
          ) : data ? (
            <>
              {/* Current Path & Files */}
              <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-3.5">
                <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-emerald-300">
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                  <span>Current Path &amp; Files</span>
                </div>

                <div className="flex items-start gap-2 rounded-lg border border-stone-800/80 bg-stone-950/70 px-2.5 py-2">
                  <FolderOpen className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400/90" />
                  <code className="min-w-0 flex-1 break-all font-mono text-xs leading-relaxed text-stone-100">
                    {data.currentRelativePath}
                  </code>
                </div>

                {data.currentTracks.length > 0 && (
                  <div className="mt-2.5 space-y-1">
                    <div className="text-[11px] font-medium text-stone-400">
                      {data.currentTracks.length === 1
                        ? 'Current File'
                        : `Current Files (${data.currentTracks.length})`}
                    </div>
                    <div className="max-h-36 space-y-1 overflow-y-auto pr-1">
                      {data.currentTracks.map((t, idx) => {
                        const split = splitRelPath(t.relativePath);
                        return (
                          <div
                            key={`${t.relativePath}-${idx}`}
                            className="flex items-start gap-2 rounded-md border border-stone-800/60 bg-stone-900/50 px-2 py-1"
                          >
                            <FileAudio className="mt-0.5 h-3 w-3 shrink-0 text-stone-500" />
                            <code className="min-w-0 flex-1 break-all font-mono text-[11px] leading-relaxed">
                              <span className="text-stone-500">{split.dir}</span>
                              <span className="text-stone-200">{split.name}</span>
                            </code>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>

              {/* History Timeline */}
              <div>
                <div className="mb-2 text-xs font-semibold uppercase tracking-wider text-stone-400">
                  Previous Changes ({data.entries.length})
                </div>

                {data.entries.length === 0 ? (
                  <div className="rounded-xl border border-stone-800/80 bg-stone-900/40 px-4 py-6 text-center text-sm text-stone-400">
                    No previous path or filename changes recorded for this book yet.
                  </div>
                ) : (
                  <div className="space-y-3">
                    {data.entries.map((entry) => {
                      const folderChanged =
                        entry.previousRelativePath !== null &&
                        entry.previousRelativePath !== entry.newRelativePath;
                      return (
                        <div
                          key={entry.id}
                          className="rounded-xl border border-stone-800/80 bg-stone-900/50 p-3.5"
                        >
                          <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
                            <span className="inline-flex items-center rounded-md border border-stone-700/80 bg-stone-800/80 px-2 py-0.5 text-[11px] font-medium text-stone-200">
                              {ACTION_LABELS[entry.action] ?? entry.action}
                            </span>
                            <div className="flex flex-wrap items-center gap-1.5 text-xs text-stone-400">
                              <span>{formatTimestamp(entry.createdAt)}</span>
                              {entry.actorUsername && (
                                <span className="text-stone-500">• {entry.actorUsername}</span>
                              )}
                            </div>
                          </div>

                          {/* Folder / Book Path Change */}
                          {(folderChanged || entry.trackChanges.length === 0) && (
                            <div className="space-y-1.5">
                              {entry.previousRelativePath && (
                                <div className="rounded-lg border border-rose-500/20 bg-rose-500/5 px-2.5 py-1.5">
                                  <div className="text-[10px] font-semibold uppercase tracking-wider text-rose-300/80">
                                    Previous Path
                                  </div>
                                  <code className="mt-0.5 block break-all font-mono text-xs text-stone-300">
                                    {entry.previousRelativePath}
                                  </code>
                                </div>
                              )}
                              {entry.previousRelativePath && (
                                <div className="flex justify-center">
                                  <ArrowDown className="h-3.5 w-3.5 text-stone-500" />
                                </div>
                              )}
                              <div className="rounded-lg border border-emerald-500/20 bg-emerald-500/5 px-2.5 py-1.5">
                                <div className="text-[10px] font-semibold uppercase tracking-wider text-emerald-300/80">
                                  New Path
                                </div>
                                <code className="mt-0.5 block break-all font-mono text-xs text-stone-100">
                                  {entry.newRelativePath}
                                </code>
                              </div>
                            </div>
                          )}

                          {/* Track / Filename Changes */}
                          {entry.trackChanges.length > 0 && (
                            <div className={folderChanged ? 'mt-3' : ''}>
                              <div className="mb-1.5 text-[11px] font-medium text-stone-400">
                                Renamed {entry.trackChanges.length === 1 ? 'File' : 'Files'} (
                                {entry.trackChanges.length})
                              </div>
                              <div className="space-y-2">
                                {entry.trackChanges.map((tc, idx) => {
                                  const beforeSplit = splitRelPath(tc.before);
                                  const afterSplit = splitRelPath(tc.after);
                                  return (
                                    <div
                                      key={`${tc.before}-${idx}`}
                                      className="rounded-lg border border-stone-800/80 bg-stone-950/60 p-2 text-[11px]"
                                    >
                                      <div className="flex items-start gap-1.5 text-rose-300/90">
                                        <span className="shrink-0 font-semibold">−</span>
                                        <code className="min-w-0 flex-1 break-all font-mono">
                                          <span className="text-stone-500">{beforeSplit.dir}</span>
                                          <span className="text-rose-200">{beforeSplit.name}</span>
                                        </code>
                                      </div>
                                      <div className="mt-1 flex items-start gap-1.5 text-emerald-300/90">
                                        <span className="shrink-0 font-semibold">+</span>
                                        <code className="min-w-0 flex-1 break-all font-mono">
                                          <span className="text-stone-500">{afterSplit.dir}</span>
                                          <span className="text-emerald-200">
                                            {afterSplit.name}
                                          </span>
                                        </code>
                                      </div>
                                    </div>
                                  );
                                })}
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
}
