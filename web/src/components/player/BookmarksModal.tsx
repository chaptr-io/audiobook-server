import { Loader2, X } from 'lucide-react';
import { type FormEvent, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useIsOnline } from '../../context/DownloadsContext';
import { ApiError } from '../../lib/api/client';
import type { BookTimeline } from '../../lib/chapters';
import { formatClock } from '../../lib/format';
import type { Bookmark } from '../../types/api';
import { ClearableInput } from '../ui/ClearableInput';
import { Modal } from '../ui/Modal';
import { PLAYER_MODAL_PANEL_CLASS, type PlayerModalTab, PlayerModalTabs } from './PlayerModalTabs';

interface BookmarksModalProps {
  bookTitle: string;
  bookmarks: Bookmark[];
  timeline: BookTimeline;
  showChaptersTab?: boolean;
  chapterLabel?: string;
  embedded?: boolean;
  onBusyChange?: (busy: boolean) => void;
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
  showChaptersTab = true,
  chapterLabel = 'Chapters',
  embedded = false,
  onBusyChange,
  onSwitchTab,
  onCreateBookmark,
  onUpdateBookmark,
  onDeleteBookmark,
  onJumpToBookmark,
  onClose,
}: BookmarksModalProps) {
  const { t } = useTranslation(['player', 'common']);
  const [newTitle, setNewTitle] = useState('');
  const [creating, setCreating] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [savingId, setSavingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const isBusy = creating || savingId !== null || deletingId !== null;

  useEffect(() => {
    onBusyChange?.(isBusy);
    return () => onBusyChange?.(false);
  }, [isBusy, onBusyChange]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      if (e.key === 'Escape') {
        e.stopPropagation();
        if (editingId !== null) {
          setEditingId(null);
          return;
        }
        if (!isBusy) onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [editingId, isBusy, onClose]);

  const isOnline = useIsOnline();
  const handleCreate = async (e: FormEvent) => {
    e.preventDefault();
    if (creating) return;
    setCreating(true);
    setError(null);
    try {
      await onCreateBookmark(newTitle);
      setNewTitle('');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('player:modals.bookmarkCreateFailed'));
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
      setError(err instanceof ApiError ? err.message : t('player:modals.bookmarkUpdateFailed'));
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
      setError(err instanceof ApiError ? err.message : t('player:modals.bookmarkDeleteFailed'));
    } finally {
      setDeletingId(null);
    }
  };

  const content = (
    <>
      <div className="flex shrink-0 items-center justify-between gap-3 border-b border-stone-800 px-4 py-3">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold text-stone-100">{t('player:controls.bookmarks')}</h2>
          <p className="mt-0.5 truncate text-xs text-stone-400">{bookTitle}</p>
        </div>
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
        className="shrink-0 border-b border-stone-800/80 px-4 py-3"
      >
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
                ? t('player:modals.bookmarksPlaceholderOnline')
                : t('player:modals.bookmarksPlaceholderOffline')
            }
            className="w-full rounded-xl border border-stone-700/80 bg-stone-950 px-3 py-2 text-sm text-stone-100 placeholder-stone-500 outline-none focus:border-amber-500/70 focus:ring-2 focus:ring-amber-500/20"
          />
          <button
            type="submit"
            disabled={creating}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-amber-500 px-3.5 py-2 text-xs font-semibold text-stone-950 transition hover:bg-amber-400 disabled:opacity-60"
          >
            {creating && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            {t('player:modals.bookmarksAdd')}
          </button>
        </div>
        {error && (
          <p className="mt-2 text-xs text-rose-300" role="alert">
            {error}
          </p>
        )}
      </form>

      {/* Bookmarks List */}
      <div className="min-h-0 flex-1 overflow-y-auto p-3">
        {bookmarks.length === 0 ? (
          <p className="px-4 py-8 text-center text-xs text-stone-400">
            {t('player:modals.bookmarksEmpty')}
          </p>
        ) : (
          <div className="space-y-2">
            {bookmarks.map((bm) => {
              const isEditing = editingId === bm.id;
              const isSaving = savingId === bm.id;
              const isDeleting = deletingId === bm.id;

              return (
                <div
                  key={bm.id}
                  className="flex items-center rounded-xl border border-stone-800/70 bg-stone-900/60 transition hover:bg-stone-800/70"
                >
                  {isEditing ? (
                    <form
                      onSubmit={(e) => void handleSaveEdit(e, bm.id)}
                      className="flex flex-1 items-center gap-2 px-3 py-2.5"
                    >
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
                        disabled={
                          isSaving ||
                          !editTitle.trim() ||
                          editTitle.trim() === (bm.title ?? '').trim()
                        }
                        aria-label={t('player:modals.bookmarkSaveTitleAria')}
                        className="rounded-lg px-2.5 py-1 text-xs font-semibold text-amber-400 transition hover:bg-amber-500/10 disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        {isSaving ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          t('common:actions.save')
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingId(null)}
                        aria-label={t('player:modals.bookmarkCancelEditAria')}
                        className="rounded-lg p-1 text-stone-400 transition hover:bg-stone-800 hover:text-stone-100"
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
                        className="min-w-0 flex-1 cursor-pointer px-3 py-2.5 text-left"
                      >
                        <p className="truncate text-sm font-medium text-stone-100">
                          {bm.title || t('player:modals.bookmarkDefaultTitle')}
                        </p>
                        <p className="mt-0.5 font-mono text-xs tabular-nums text-amber-400">
                          {formatClock(bm.timeSec)}
                        </p>
                      </button>

                      <div className="flex shrink-0 items-center gap-1 pr-2">
                        <button
                          type="button"
                          onClick={() => handleStartEdit(bm)}
                          disabled={isDeleting}
                          aria-label={t('player:modals.bookmarkEditAria', { title: bm.title })}
                          className="rounded-lg px-2 py-1 text-xs font-medium text-stone-300 transition hover:bg-stone-800 disabled:opacity-40"
                        >
                          {t('common:actions.edit')}
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDelete(bm.id)}
                          disabled={isDeleting}
                          aria-label={t('player:modals.bookmarkDeleteAria', { title: bm.title })}
                          className="rounded-lg px-2 py-1 text-xs font-medium text-red-400 transition hover:bg-red-500/10 disabled:opacity-40"
                        >
                          {isDeleting ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin text-amber-400" />
                          ) : (
                            t('common:actions.delete')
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

      <div className="flex shrink-0 justify-end border-t border-stone-800/70 px-4 py-2.5">
        <button
          type="button"
          onClick={onClose}
          className="rounded-lg px-3 py-1.5 text-xs font-semibold text-amber-400 transition hover:bg-amber-500/10"
        >
          {t('common:actions.close')}
        </button>
      </div>
    </>
  );

  if (embedded) return content;

  return (
    <Modal
      onClose={onClose}
      disableClose={isBusy}
      closeOnEscape={false}
      ariaLabel={t('player:controls.bookmarks')}
      panelClassName={PLAYER_MODAL_PANEL_CLASS}
    >
      {content}
    </Modal>
  );
}
