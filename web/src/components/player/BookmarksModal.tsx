import {
  Bookmark as BookmarkIcon,
  BookmarkPlus,
  Check,
  Loader2,
  Pencil,
  Trash2,
  X,
} from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { ApiError } from '../../lib/api';
import { useDownloadsOptional } from '../../context/DownloadsContext';
import { findChapterAtOverallTime, type BookTimeline } from '../../lib/chapters';
import { formatClock, formatRelativeTime } from '../../lib/format';
import { useModalBackHandler } from '../../lib/useModalBackHandler';
import { ClearableInput } from '../ui/ClearableInput';
import type { Bookmark } from '../../types/api';
import { PlayerModalTabs, type PlayerModalTab } from './PlayerModalTabs';

interface BookmarksModalProps {
  bookTitle: string;
  bookmarks: Bookmark[];
  timeline: BookTimeline;
  currentOverallTime: number;
  activeChapterTitle: string | null;
  showChaptersTab?: boolean;
  chapterLabel?: string;
  onSwitchTab?: (tab: PlayerModalTab) => void;
  onCreateBookmark: (title?: string) => Promise<Bookmark | null>;
  onUpdateBookmark: (bookmarkId: string, title: string) => Promise<Bookmark | null>;
  onDeleteBookmark: (bookmarkId: string) => Promise<void>;
  onJumpToBookmark: (bookmark: Bookmark) => void;
  onClose: () => void;
}

export function BookmarksModal({
  bookTitle,
  bookmarks,
  timeline,
  currentOverallTime,
  activeChapterTitle,
  showChaptersTab = true,
  chapterLabel = 'Chapters',
  onSwitchTab,
  onCreateBookmark,
  onUpdateBookmark,
  onDeleteBookmark,
  onJumpToBookmark,
  onClose,
}: BookmarksModalProps) {
  const [newTitle, setNewTitle] = useState('');
  const [creating, setCreating] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [savingId, setSavingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useModalBackHandler(onClose, {
    canClose: () => !creating && savingId === null && deletingId === null,
  });

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        if (editingId !== null) {
          setEditingId(null);
          return;
        }
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [editingId, onClose]);

  const isOnline = useDownloadsOptional()?.isOnline ?? true;
  const handleCreate = async (e: FormEvent) => {
    e.preventDefault();
    if (creating) return;
    setCreating(true);
    setError(null);
    try {
      await onCreateBookmark(newTitle);
      setNewTitle('');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to create bookmark');
    } finally {
      setCreating(false);
    }
  };

  const handleStartEdit = (bm: Bookmark) => {
    setEditingId(bm.id);
    setEditTitle(bm.title);
    setError(null);
  };

  const handleSaveEdit = async (e: FormEvent, bookmarkId: string) => {
    e.preventDefault();
    const trimmed = editTitle.trim();
    if (!trimmed || savingId) return;
    setSavingId(bookmarkId);
    setError(null);
    try {
      await onUpdateBookmark(bookmarkId, trimmed);
      setEditingId(null);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to update bookmark');
    } finally {
      setSavingId(null);
    }
  };

  const handleDelete = async (bookmarkId: string) => {
    if (deletingId) return;
    setDeletingId(bookmarkId);
    setError(null);
    try {
      await onDeleteBookmark(bookmarkId);
      if (editingId === bookmarkId) {
        setEditingId(null);
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to delete bookmark');
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Bookmarks"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-3 backdrop-blur-sm sm:p-4"
      onClick={onClose}
    >
      <div
        className="flex max-h-[82vh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-stone-800 bg-stone-950 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3 border-b border-stone-800 px-5 py-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <BookmarkIcon className="h-4 w-4 shrink-0 text-amber-400" />
              <h2 className="text-base font-semibold text-stone-100">Bookmarks</h2>
              <span className="rounded-full bg-stone-800 px-2 py-0.5 text-[11px] font-medium text-stone-300">
                {bookmarks.length}
              </span>
            </div>
            <p className="mt-0.5 truncate text-xs text-stone-400">{bookTitle}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close bookmarks"
            className="shrink-0 rounded-lg p-1.5 text-stone-400 transition hover:bg-stone-800 hover:text-stone-100"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {onSwitchTab && (
          <PlayerModalTabs
            activeTab="bookmarks"
            showChaptersTab={showChaptersTab}
            chapterLabel={chapterLabel}
            onSelectTab={onSwitchTab}
          />
        )}

        {/* Create Bookmark at Current Position */}
        <form
          onSubmit={(e) => void handleCreate(e)}
          className="border-b border-stone-800 bg-stone-900/50 px-5 py-3.5"
        >
          <div className="mb-2 flex items-center justify-between gap-2 text-xs">
            <span className="inline-flex items-center gap-1.5 text-stone-400">
              <span>Current position:</span>
              <span className="rounded-md border border-amber-500/30 bg-amber-500/10 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-amber-300">
                {formatClock(currentOverallTime)}
              </span>
            </span>
            {activeChapterTitle && (
              <span className="truncate text-[11px] text-stone-500">{activeChapterTitle}</span>
            )}
          </div>
          <div className="flex items-center gap-2">
            <ClearableInput
              id="bookmarks-modal-new-title"
              name="newTitle"
              type="text"
              wrapperClassName="min-w-0 flex-1"
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
              onClear={() => setNewTitle('')}
              maxLength={250}
              placeholder={
                isOnline
                  ? 'Add a note or title (optional)'
                  : 'Add offline bookmark (will sync when online)'
              }
              className="w-full rounded-xl border border-stone-700/80 bg-stone-950 px-3 py-2 text-sm text-stone-100 placeholder-stone-500 outline-none focus:border-amber-500/70 focus:ring-2 focus:ring-amber-500/20"
            />
            <button
              type="submit"
              disabled={creating}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-amber-500 px-3.5 py-2 text-xs font-semibold text-stone-950 transition hover:bg-amber-400 disabled:opacity-60"
            >
              {creating ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <BookmarkPlus className="h-3.5 w-3.5" />
              )}
              Add
            </button>
          </div>
          {error && (
            <p className="mt-2 text-xs text-rose-300" role="alert">
              {error}
            </p>
          )}
        </form>

        {/* Bookmarks List */}
        <div className="flex-1 overflow-y-auto py-1.5">
          {bookmarks.length === 0 ? (
            <div className="px-5 py-10 text-center">
              <BookmarkIcon className="mx-auto mb-2.5 h-8 w-8 text-stone-700" />
              <p className="text-sm font-medium text-stone-300">No bookmarks yet</p>
              <p className="mt-1 text-xs text-stone-500">
                Save your current spot above to jump back to it anytime across devices.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-stone-800/40">
              {bookmarks.map((bm) => {
                const isEditing = editingId === bm.id;
                const isSaving = savingId === bm.id;
                const isDeleting = deletingId === bm.id;
                const ch = findChapterAtOverallTime(timeline, bm.timeSec);

                return (
                  <div
                    key={bm.id}
                    className="flex items-center gap-2.5 px-5 py-3 transition hover:bg-stone-900/70"
                  >
                    {isEditing ? (
                      <form
                        onSubmit={(e) => void handleSaveEdit(e, bm.id)}
                        className="flex flex-1 items-center gap-2"
                      >
                        <span className="shrink-0 rounded-md border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 font-mono text-xs font-medium text-amber-300">
                          {formatClock(bm.timeSec)}
                        </span>
                        <ClearableInput
                          id={`bookmarks-modal-edit-${bm.id}`}
                          name="editTitle"
                          type="text"
                          clearSize="sm"
                          wrapperClassName="min-w-0 flex-1"
                          value={editTitle}
                          onChange={(e) => setEditTitle(e.target.value)}
                          onClear={() => setEditTitle('')}
                          maxLength={250}
                          autoFocus
                          className="w-full rounded-lg border border-stone-700 bg-stone-950 px-2.5 py-1 text-sm text-stone-100 outline-none focus:border-amber-500"
                        />
                        <button
                          type="submit"
                          disabled={isSaving || !editTitle.trim()}
                          aria-label="Save bookmark title"
                          className="rounded-lg bg-amber-500 p-1.5 text-stone-950 transition hover:bg-amber-400 disabled:opacity-50"
                        >
                          {isSaving ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Check className="h-3.5 w-3.5" />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingId(null)}
                          aria-label="Cancel editing"
                          className="rounded-lg border border-stone-700 p-1.5 text-stone-400 transition hover:bg-stone-800 hover:text-stone-100"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </form>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            onJumpToBookmark(bm);
                            onClose();
                          }}
                          className="flex min-w-0 flex-1 items-start gap-3 text-left"
                        >
                          <span className="mt-0.5 shrink-0 rounded-md border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 font-mono text-xs font-medium tabular-nums text-amber-300">
                            {formatClock(bm.timeSec)}
                          </span>
                          <div className="min-w-0 flex-1">
                            <p className="break-words text-sm font-medium text-stone-100">
                              {bm.title}
                            </p>
                            <p className="mt-0.5 truncate text-[11px] text-stone-500">
                              {ch ? `${ch.title} • ` : ''}
                              {formatRelativeTime(bm.createdAt)}
                            </p>
                          </div>
                        </button>

                        <div className="flex shrink-0 items-center gap-1">
                          <button
                            type="button"
                            onClick={() => handleStartEdit(bm)}
                            disabled={isDeleting}
                            aria-label={`Edit bookmark "${bm.title}"`}
                            title="Rename bookmark"
                            className="rounded-lg p-1.5 text-stone-400 transition hover:bg-stone-800 hover:text-stone-100 disabled:opacity-40"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDelete(bm.id)}
                            disabled={isDeleting}
                            aria-label={`Delete bookmark "${bm.title}"`}
                            title="Delete bookmark"
                            className="rounded-lg p-1.5 text-stone-400 transition hover:bg-rose-500/15 hover:text-rose-300 disabled:opacity-40"
                          >
                            {isDeleting ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin text-amber-400" />
                            ) : (
                              <Trash2 className="h-3.5 w-3.5" />
                            )}
                          </button>
                        </div>
                      </>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
