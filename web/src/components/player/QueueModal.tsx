import { ArrowDown, ArrowUp, ListMusic, Play, Trash2, X } from 'lucide-react';
import { Link } from 'react-router-dom';
import { formatDuration } from '../../lib/format';
import { useModalBackHandler } from '../../lib/useModalBackHandler';
import type { ShelfBookItem } from '../../types/api';

export interface QueueModalProps {
  isOpen: boolean;
  queue: ShelfBookItem[];
  onClose: () => void;
  onPlayBookId: (bookId: string) => void;
  onRemove: (bookId: string) => Promise<void>;
  onReorder: (bookIds: string[]) => Promise<void>;
  onClear: () => Promise<void>;
}

export function QueueModal({
  isOpen,
  queue,
  onClose,
  onPlayBookId,
  onRemove,
  onReorder,
  onClear,
}: QueueModalProps) {
  useModalBackHandler(onClose, { enabled: isOpen });

  if (!isOpen) return null;

  const handleMove = (index: number, delta: -1 | 1) => {
    const targetIdx = index + delta;
    if (targetIdx < 0 || targetIdx >= queue.length) return;
    const ids = queue.map((b) => b.id);
    const [moved] = ids.splice(index, 1);
    ids.splice(targetIdx, 0, moved!);
    void onReorder(ids);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-0 backdrop-blur-sm sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        className="flex max-h-[85dvh] w-full max-w-lg flex-col rounded-t-2xl border border-stone-800 bg-stone-900 shadow-2xl sm:rounded-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-stone-800 px-5 py-4">
          <div className="flex items-center gap-2">
            <ListMusic className="h-4 w-4 text-amber-400" />
            <h2 className="text-base font-semibold text-stone-100">Up-Next Queue</h2>
            <span className="rounded-full bg-stone-800 px-2 py-0.5 text-[11px] font-medium text-stone-300">
              {queue.length}
            </span>
          </div>
          <div className="flex items-center gap-2">
            {queue.length > 0 && (
              <button
                type="button"
                onClick={() => void onClear()}
                className="rounded-lg px-2.5 py-1 text-xs font-medium text-stone-400 transition hover:bg-red-500/10 hover:text-red-300"
              >
                Clear
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close queue"
              className="rounded-lg p-1.5 text-stone-400 transition hover:bg-stone-800 hover:text-stone-200"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-4">
          {queue.length === 0 ? (
            <div className="rounded-xl border border-dashed border-stone-800 px-4 py-12 text-center">
              <ListMusic className="mx-auto mb-2.5 h-8 w-8 text-stone-600" />
              <p className="text-sm font-medium text-stone-300">Your Up-Next queue is empty</p>
              <p className="mt-1 text-xs text-stone-500">
                Add books from any Book Detail or Collection page. The next book plays automatically
                when your current audiobook finishes.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-stone-800/80 overflow-hidden rounded-xl border border-stone-800/80 bg-stone-950/50">
              {queue.map((book, idx) => (
                <div
                  key={book.id}
                  className="flex items-center justify-between gap-2.5 px-3 py-2.5 transition hover:bg-stone-800/40"
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <span className="w-4 shrink-0 text-center font-mono text-[11px] text-stone-500">
                      {idx + 1}
                    </span>
                    <div className="h-10 w-10 shrink-0 overflow-hidden rounded-md bg-stone-900">
                      {book.coverUrl ? (
                        <img
                          src={book.coverUrl}
                          alt={book.title}
                          className="h-full w-full object-cover"
                          loading="lazy"
                        />
                      ) : (
                        <div className="flex h-full w-full items-center justify-center text-stone-600">
                          <ListMusic className="h-4 w-4" />
                        </div>
                      )}
                    </div>
                    <div className="min-w-0">
                      <Link
                        to={`/books/${book.id}`}
                        onClick={onClose}
                        className="block truncate text-xs font-semibold text-stone-100 hover:text-amber-300"
                      >
                        {book.title}
                      </Link>
                      <p className="truncate text-[11px] text-stone-400">
                        {book.author ?? 'Unknown Author'}
                        {book.durationSec > 0 ? ` • ${formatDuration(book.durationSec)}` : ''}
                      </p>
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-0.5">
                    <button
                      type="button"
                      onClick={() => {
                        void onRemove(book.id);
                        onPlayBookId(book.id);
                        onClose();
                      }}
                      title="Play now"
                      className="rounded-lg p-1.5 text-amber-400 transition hover:bg-amber-500/15"
                    >
                      <Play className="h-3.5 w-3.5 fill-current" />
                    </button>
                    <button
                      type="button"
                      disabled={idx === 0}
                      onClick={() => handleMove(idx, -1)}
                      title="Move up"
                      className="rounded-lg p-1.5 text-stone-400 transition hover:bg-stone-800 hover:text-stone-100 disabled:opacity-30"
                    >
                      <ArrowUp className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={idx === queue.length - 1}
                      onClick={() => handleMove(idx, 1)}
                      title="Move down"
                      className="rounded-lg p-1.5 text-stone-400 transition hover:bg-stone-800 hover:text-stone-100 disabled:opacity-30"
                    >
                      <ArrowDown className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void onRemove(book.id)}
                      title="Remove from queue"
                      className="rounded-lg p-1.5 text-stone-400 transition hover:bg-red-500/10 hover:text-red-300"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
