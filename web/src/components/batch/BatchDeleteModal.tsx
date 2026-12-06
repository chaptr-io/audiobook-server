import { AlertTriangle, ArchiveRestore, Database, Loader2, Trash2, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { usePlayer } from '../../context/PlayerContext';
import { api, ApiError } from '../../lib/api';
import { useModalBackHandler } from '../../lib/useModalBackHandler';
import type { BatchDeleteMode, BatchDeleteResult, BookSummary } from '../../types/api';

interface BatchDeleteModalProps {
  books: BookSummary[];
  title?: string;
  onClose: () => void;
  onDeleted: (result: BatchDeleteResult) => void;
}

export function BatchDeleteModal({ books, title, onClose, onDeleted }: BatchDeleteModalProps) {
  const player = usePlayer();
  const [mode, setMode] = useState<BatchDeleteMode>('recycle_bin');
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useModalBackHandler(onClose, { canClose: () => !deleting });

  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !deleting) onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [deleting, onClose]);

  const handleConfirm = async () => {
    setDeleting(true);
    setError(null);
    try {
      if (player.book && books.some((b) => b.id === player.book?.id)) {
        player.closePlayer();
        await new Promise((resolve) => setTimeout(resolve, 150));
      }
      const res = await api.batchDelete(
        books.map((b) => b.id),
        { mode }
      );
      onDeleted(res);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to delete selected audiobooks');
    } finally {
      setDeleting(false);
    }
  };

  const previewBooks = books.slice(0, 8);
  const extraCount = Math.max(0, books.length - previewBooks.length);
  const isPermanent = mode === 'permanent';

  return (
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
      onClick={() => {
        if (!deleting) onClose();
      }}
    >
      <div
        className={`flex max-h-[90dvh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border bg-stone-900 shadow-2xl ${
          isPermanent ? 'border-rose-500/40' : 'border-amber-500/30'
        }`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-stone-800 px-5 py-4">
          <div className="flex items-center gap-2.5">
            <div
              className={`flex h-8 w-8 items-center justify-center rounded-lg ${
                isPermanent
                  ? 'bg-rose-500/15 text-rose-400'
                  : 'bg-amber-500/15 text-amber-400'
              }`}
            >
              {isPermanent ? (
                <AlertTriangle className="h-4 w-4" />
              ) : (
                <Trash2 className="h-4 w-4" />
              )}
            </div>
            <h2 className="text-base font-semibold text-stone-100">
              {title ?? `Delete ${books.length} ${books.length === 1 ? 'Audiobook' : 'Audiobooks'}?`}
            </h2>
          </div>
          <button
            type="button"
            disabled={deleting}
            onClick={onClose}
            className="rounded-lg p-1.5 text-stone-400 hover:bg-stone-800 hover:text-stone-100"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="space-y-4 overflow-y-auto px-5 py-4">
          {error && (
            <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-300">
              {error}
            </div>
          )}

          <div className="max-h-36 overflow-y-auto rounded-xl border border-stone-800 bg-stone-950/70 p-3">
            <ul className="space-y-1 text-xs text-stone-300">
              {previewBooks.map((b) => (
                <li key={b.id} className="truncate">
                  • <span className="font-medium text-stone-100">{b.title}</span>
                  {b.author && <span className="text-stone-500"> — {b.author}</span>}
                </li>
              ))}
              {extraCount > 0 && (
                <li className="pt-1 font-medium text-stone-400">
                  …and {extraCount} more {extraCount === 1 ? 'book' : 'books'}
                </li>
              )}
            </ul>
          </div>

          <div className="space-y-2" role="radiogroup" aria-label="Deletion mode">
            <label
              className={`flex cursor-pointer items-start gap-3 rounded-xl border p-3.5 transition ${
                mode === 'recycle_bin'
                  ? 'border-amber-500/50 bg-amber-500/10'
                  : 'border-stone-800 bg-stone-950/40 hover:border-stone-700'
              }`}
            >
              <input
                type="radio"
                name="deleteMode"
                value="recycle_bin"
                checked={mode === 'recycle_bin'}
                onChange={() => setMode('recycle_bin')}
                className="mt-0.5 h-4 w-4 border-stone-700 bg-stone-900 accent-amber-500"
              />
              <div className="space-y-1 text-xs">
                <span className="flex items-center gap-1.5 font-semibold text-stone-100">
                  <ArchiveRestore className="h-3.5 w-3.5 text-amber-400" />
                  Move to Recycle Bin
                  <span className="rounded-full bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-medium text-amber-300">
                    Recommended
                  </span>
                </span>
                <span className="block text-stone-400">
                  Moves audio files to the library&apos;s hidden Recycle Bin and preserves metadata,
                  listening progress, and bookmarks. You can restore them anytime from Admin &rarr;
                  Recycle Bin.
                </span>
              </div>
            </label>

            <label
              className={`flex cursor-pointer items-start gap-3 rounded-xl border p-3.5 transition ${
                mode === 'permanent'
                  ? 'border-rose-500/50 bg-rose-500/10'
                  : 'border-stone-800 bg-stone-950/40 hover:border-stone-700'
              }`}
            >
              <input
                type="radio"
                name="deleteMode"
                value="permanent"
                checked={mode === 'permanent'}
                onChange={() => setMode('permanent')}
                className="mt-0.5 h-4 w-4 border-stone-700 bg-stone-900 accent-rose-500"
              />
              <div className="space-y-1 text-xs">
                <span className="flex items-center gap-1.5 font-semibold text-stone-100">
                  <AlertTriangle className="h-3.5 w-3.5 text-rose-400" />
                  Permanently delete immediately
                </span>
                <span className="block text-stone-400">
                  Bypasses the Recycle Bin and permanently deletes the media files from disk and all
                  database records. This cannot be undone.
                </span>
              </div>
            </label>

            <label
              className={`flex cursor-pointer items-start gap-3 rounded-xl border p-3.5 transition ${
                mode === 'db_only'
                  ? 'border-stone-600 bg-stone-800/60'
                  : 'border-stone-800 bg-stone-950/40 hover:border-stone-700'
              }`}
            >
              <input
                type="radio"
                name="deleteMode"
                value="db_only"
                checked={mode === 'db_only'}
                onChange={() => setMode('db_only')}
                className="mt-0.5 h-4 w-4 border-stone-700 bg-stone-900 accent-stone-400"
              />
              <div className="space-y-1 text-xs">
                <span className="flex items-center gap-1.5 font-semibold text-stone-100">
                  <Database className="h-3.5 w-3.5 text-stone-400" />
                  Remove from database only
                </span>
                <span className="block text-stone-400">
                  Removes books and listening progress from the database while leaving files
                  untouched on disk. Files will be re-imported on the next scan.
                </span>
              </div>
            </label>
          </div>
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-stone-800 bg-stone-950/60 px-5 py-3.5">
          <button
            type="button"
            disabled={deleting}
            onClick={onClose}
            className="rounded-xl border border-stone-700 bg-stone-900 px-4 py-2 text-xs font-medium text-stone-300 hover:bg-stone-800"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={deleting}
            onClick={handleConfirm}
            className={`inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold text-white transition disabled:opacity-50 ${
              isPermanent
                ? 'bg-rose-600 hover:bg-rose-500'
                : mode === 'recycle_bin'
                  ? 'bg-amber-600 hover:bg-amber-500'
                  : 'bg-stone-700 hover:bg-stone-600'
            }`}
          >
            {deleting ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : mode === 'recycle_bin' ? (
              <ArchiveRestore className="h-3.5 w-3.5" />
            ) : (
              <Trash2 className="h-3.5 w-3.5" />
            )}
            {mode === 'recycle_bin'
              ? `Move ${books.length} to Recycle Bin`
              : mode === 'permanent'
                ? `Permanently Delete ${books.length}`
                : `Remove ${books.length} from DB`}
          </button>
        </div>
      </div>
    </div>
  );
}
