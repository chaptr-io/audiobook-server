import {
  Bookmark as BookmarkIcon,
  BookmarkPlus,
  Check,
  ChevronDown,
  ChevronUp,
  Loader2,
  Pencil,
  Trash2,
  X,
} from 'lucide-react';
import type { FormEvent, ReactNode } from 'react';
import { type BookTimeline, findChapterAtOverallTime } from '../../lib/chapters';
import { formatClock, formatRelativeTime } from '../../lib/format';
import type { BookDetail, Bookmark } from '../../types/api';
import { ClearableInput } from '../ui/ClearableInput';

export interface BookBookmarksAccordionProps {
  detail: BookDetail | null;
  open: boolean;
  onToggle: () => void;
  isCurrentBook: boolean;
  currentPlaybackClock: ReactNode;
  detailTimeline: BookTimeline;
  newBookmarkTitle: string;
  onNewBookmarkTitleChange: (val: string) => void;
  creatingBookmark: boolean;
  bookmarkError: string | null;
  editingBookmarkId: string | null;
  editingBookmarkTitle: string;
  savingBookmarkId: string | null;
  deletingBookmarkId: string | null;
  onCreateBookmark: (e: FormEvent) => void;
  onStartEditBookmark: (bm: Bookmark) => void;
  onEditingBookmarkTitleChange: (val: string) => void;
  onCancelEditBookmark: () => void;
  onSaveBookmark: (e: FormEvent, bookmarkId: string) => void;
  onDeleteBookmark: (bookmarkId: string) => void;
  onJumpToBookmark: (bm: Bookmark) => void;
}

export function BookBookmarksAccordion({
  detail,
  open,
  onToggle,
  isCurrentBook,
  currentPlaybackClock,
  detailTimeline,
  newBookmarkTitle,
  onNewBookmarkTitleChange,
  creatingBookmark,
  bookmarkError,
  editingBookmarkId,
  editingBookmarkTitle,
  savingBookmarkId,
  deletingBookmarkId,
  onCreateBookmark,
  onStartEditBookmark,
  onEditingBookmarkTitleChange,
  onCancelEditBookmark,
  onSaveBookmark,
  onDeleteBookmark,
  onJumpToBookmark,
}: BookBookmarksAccordionProps) {
  return (
    <div className="rounded-xl border border-stone-800/90 bg-stone-900/70">
      <button
        type="button"
        aria-expanded={open}
        onClick={onToggle}
        className={`flex w-full items-center justify-between gap-3 px-4 py-3.5 text-left transition hover:bg-stone-800/40 ${
          open ? 'rounded-t-xl' : 'rounded-xl'
        }`}
      >
        <div className="flex items-center gap-2.5">
          <BookmarkIcon className="h-4 w-4 shrink-0 text-amber-400" />
          <span className="text-sm font-semibold text-stone-100">Bookmarks</span>
          <span
            className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${
              detail && detail.bookmarks.length > 0
                ? 'theme-accent-2-pill'
                : 'bg-stone-800 text-stone-300'
            }`}
          >
            {detail ? detail.bookmarks.length : '…'}
          </span>
        </div>
        {open ? (
          <ChevronUp className="h-4 w-4 text-stone-400" />
        ) : (
          <ChevronDown className="h-4 w-4 text-stone-400" />
        )}
      </button>

      {open && (
        <div className="border-t border-stone-800/80">
          {!detail ? (
            <div className="flex items-center gap-2 px-4 py-4 text-xs text-stone-400">
              <Loader2 className="h-3.5 w-3.5 animate-spin text-amber-400" />
              <span>Loading bookmarks…</span>
            </div>
          ) : (
            <>
              {isCurrentBook && (
                <form
                  onSubmit={onCreateBookmark}
                  className="flex flex-wrap items-center gap-2 border-b border-stone-800/70 bg-stone-950/40 px-4 py-3"
                >
                  <span className="rounded-md border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 font-mono text-[11px] font-semibold text-amber-300">
                    {currentPlaybackClock}
                  </span>
                  <ClearableInput
                    id="book-new-bookmark-title"
                    name="newBookmarkTitle"
                    type="text"
                    clearSize="sm"
                    wrapperClassName="min-w-[180px] flex-1"
                    value={newBookmarkTitle}
                    onChange={(e) => onNewBookmarkTitleChange(e.target.value)}
                    onClear={() => onNewBookmarkTitleChange('')}
                    maxLength={250}
                    placeholder="Add a bookmark note at current position (optional)"
                    className="w-full rounded-lg border border-stone-700 bg-stone-950 px-3 py-1.5 text-xs text-stone-100 placeholder-stone-500 outline-none focus:border-amber-500"
                  />
                  <button
                    type="submit"
                    disabled={creatingBookmark}
                    className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-amber-500 px-3 py-1.5 text-xs font-semibold text-stone-950 transition hover:bg-amber-400 disabled:opacity-60"
                  >
                    {creatingBookmark ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <BookmarkPlus className="h-3.5 w-3.5" />
                    )}
                    Bookmark Spot
                  </button>
                </form>
              )}

              {bookmarkError && (
                <p className="border-b border-stone-800/70 bg-rose-500/10 px-4 py-2 text-xs text-rose-300">
                  {bookmarkError}
                </p>
              )}

              {detail.bookmarks.length === 0 ? (
                <p className="px-4 py-4 text-xs text-stone-500">
                  No bookmarks saved for this audiobook yet.
                  {!isCurrentBook && ' Start listening to save bookmarks from the player bar.'}
                </p>
              ) : (
                <div className="divide-y divide-stone-800/40">
                  {detail.bookmarks.map((bm, idx) => {
                    const isEditingBm = editingBookmarkId === bm.id;
                    const isSavingBm = savingBookmarkId === bm.id;
                    const isDeletingBm = deletingBookmarkId === bm.id;
                    const bmChapter = findChapterAtOverallTime(detailTimeline, bm.timeSec);

                    return (
                      <div
                        key={bm.id}
                        className={`flex items-stretch text-xs transition odd:bg-stone-950/30 even:bg-stone-900/30 hover:bg-stone-800/50${idx >= 12 ? ' cv-auto-56' : ''}`}
                      >
                        {isEditingBm ? (
                          <form
                            onSubmit={(e) => onSaveBookmark(e, bm.id)}
                            className="flex flex-1 items-center gap-2 px-4 py-2.5"
                          >
                            <span className="shrink-0 rounded-md border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 font-mono text-[11px] font-medium text-amber-300">
                              {formatClock(bm.timeSec)}
                            </span>
                            <ClearableInput
                              id={`book-edit-bookmark-${bm.id}`}
                              name="editingBookmarkTitle"
                              type="text"
                              clearSize="sm"
                              wrapperClassName="min-w-0 flex-1"
                              value={editingBookmarkTitle}
                              onChange={(e) => onEditingBookmarkTitleChange(e.target.value)}
                              onClear={() => onEditingBookmarkTitleChange('')}
                              maxLength={250}
                              autoFocus
                              onKeyDown={(e) => {
                                if (e.key === 'Escape') {
                                  e.stopPropagation();
                                  onCancelEditBookmark();
                                }
                              }}
                              className="w-full rounded-lg border border-stone-700 bg-stone-950 px-2.5 py-1 text-xs text-stone-100 outline-none focus:border-amber-500"
                            />
                            <button
                              type="submit"
                              disabled={
                                isSavingBm ||
                                !editingBookmarkTitle.trim() ||
                                editingBookmarkTitle.trim() === (bm.title ?? '').trim()
                              }
                              aria-label="Save bookmark title"
                              className="rounded-lg bg-amber-500 p-1 text-stone-950 transition hover:bg-amber-400 disabled:cursor-not-allowed disabled:opacity-50"
                            >
                              {isSavingBm ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              ) : (
                                <Check className="h-3.5 w-3.5" />
                              )}
                            </button>
                            <button
                              type="button"
                              onClick={onCancelEditBookmark}
                              aria-label="Cancel bookmark edit"
                              className="rounded-lg border border-stone-700 p-1 text-stone-400 transition hover:bg-stone-800 hover:text-stone-100"
                            >
                              <X className="h-3.5 w-3.5" />
                            </button>
                          </form>
                        ) : (
                          <>
                            <button
                              type="button"
                              disabled={Boolean(detail.missingAt) || detail.tracks.length === 0}
                              onClick={() => onJumpToBookmark(bm)}
                              className="flex min-w-0 flex-1 cursor-pointer items-center gap-3 py-2.5 pl-4 pr-3 text-left disabled:cursor-not-allowed disabled:opacity-50"
                            >
                              <BookmarkIcon className="h-3.5 w-3.5 shrink-0 text-amber-400/80" />
                              <span className="shrink-0 rounded-md border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 font-mono text-[11px] font-medium tabular-nums text-amber-300">
                                {formatClock(bm.timeSec)}
                              </span>
                              <div className="min-w-0 flex-1">
                                <p className="truncate font-medium text-stone-100">{bm.title}</p>
                                <p className="truncate text-[11px] text-stone-500">
                                  {bmChapter ? `${bmChapter.title} • ` : ''}
                                  {formatRelativeTime(bm.createdAt)}
                                </p>
                              </div>
                            </button>

                            <div className="flex shrink-0 items-center gap-1 py-2.5 pr-4">
                              <button
                                type="button"
                                disabled={isDeletingBm}
                                onClick={() => onStartEditBookmark(bm)}
                                aria-label={`Edit bookmark "${bm.title}"`}
                                title="Rename bookmark"
                                className="rounded-md p-1 text-stone-400 transition hover:bg-stone-800 hover:text-stone-100 disabled:opacity-40"
                              >
                                <Pencil className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                disabled={isDeletingBm}
                                onClick={() => onDeleteBookmark(bm.id)}
                                aria-label={`Delete bookmark "${bm.title}"`}
                                title="Delete bookmark"
                                className="rounded-md p-1 text-stone-400 transition hover:bg-rose-500/15 hover:text-rose-300 disabled:opacity-40"
                              >
                                {isDeletingBm ? (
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
            </>
          )}
        </div>
      )}
    </div>
  );
}
