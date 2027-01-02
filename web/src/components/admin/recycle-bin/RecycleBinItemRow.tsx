import {
  AlertTriangle,
  ArchiveRestore,
  BookOpen,
  CheckSquare,
  FileAudio,
  Inbox,
  Layers,
  Loader2,
  Pause,
  Play,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import { memo } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../../lib/api';
import { formatBytes, formatShortDate } from '../../../lib/format';
import { formatExpiryCountdown } from '../../../lib/recycle-bin-list';
import type { RecycledBookItem } from '../../../types/api';
import { BookCover } from '../../library/BookCover';
import { formatRecycleDisplayTitle, isRecycledEbook } from './recycle-bin-helpers';

export interface RecycleBinItemRowProps {
  item: RecycledBookItem;
  nested?: boolean;
  isSelected: boolean;
  isCurrentBook: boolean;
  isPlaying: boolean;
  isLoadingPreview: boolean;
  busy: boolean;
  itemError?: string;
  onToggleSelect: (id: string) => void;
  onPlayPreview: (item: RecycledBookItem) => void;
  onTogglePlay: () => void;
  onPlayBook: (id: string) => void;
  onReadEbook: (item: RecycledBookItem) => void;
  onRequestRestore: (ids: string[]) => void;
  onRequestDelete: (ids: string[]) => void;
  onDismissError: (id: string) => void;
}

export const RecycleBinItemRow = memo(function RecycleBinItemRow({
  item,
  nested = false,
  isSelected,
  isCurrentBook,
  isPlaying,
  isLoadingPreview,
  busy,
  itemError,
  onToggleSelect,
  onPlayPreview,
  onTogglePlay,
  onPlayBook,
  onReadEbook,
  onRequestRestore,
  onRequestDelete,
  onDismissError,
}: RecycleBinItemRowProps) {
  const isInboxItem = item.source === 'inbox';
  const isVersionItem = item.source === 'version';
  const isEbookItem = !isVersionItem && isRecycledEbook(item);
  const hasPreviewEbook = !isVersionItem && (isEbookItem || Boolean(item.hasEbook));
  const canRead = hasPreviewEbook && (isInboxItem ? item.filesMoved : true);
  const isPreviewItem = isInboxItem || isVersionItem;
  const expiryText = formatExpiryCountdown(item.expiresAt);
  const isPlayingThis = isCurrentBook && isPlaying;
  const canPlay = item.filesMoved && !isEbookItem;
  const displayTitle = formatRecycleDisplayTitle(item);
  const coverBookId = isVersionItem ? item.bookId : item.id;

  return (
    <div
      className={`flex flex-col gap-3 rounded-2xl border p-3.5 transition ${
        isSelected
          ? 'border-amber-500/40 bg-amber-500/5'
          : nested
            ? 'border-stone-800/70 bg-stone-900/60 hover:border-stone-700/80'
            : 'border-stone-800/80 bg-stone-900/50 hover:border-stone-700/80'
      }`}
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <div className="flex min-w-0 flex-1 items-start gap-3">
          <button
            type="button"
            onClick={() => onToggleSelect(item.id)}
            aria-label={`Select ${displayTitle}`}
            className="mt-1 shrink-0 text-stone-400 hover:text-stone-100"
          >
            {isSelected ? (
              <CheckSquare className="h-4 w-4 text-amber-400" />
            ) : (
              <Square className="h-4 w-4" />
            )}
          </button>

          <div className="h-14 w-14 shrink-0 overflow-hidden rounded-lg border border-stone-800 bg-stone-950">
            <BookCover
              title={item.title}
              author={item.author}
              coverUrl={
                isInboxItem
                  ? item.filesMoved
                    ? api.getRecycledInboxCoverUrl(item.id)
                    : null
                  : item.hasCover && coverBookId
                    ? `/api/books/${coverBookId}/cover${
                        item.coverHash ? `?v=${encodeURIComponent(item.coverHash)}` : ''
                      }`
                    : null
              }
              className="h-full w-full"
            />
          </div>

          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              {isVersionItem && item.bookId && !item.bookTrashed ? (
                <Link
                  to={`/books/${item.bookId}`}
                  className="truncate text-sm font-semibold text-stone-100 transition hover:text-amber-300"
                >
                  {item.title}
                </Link>
              ) : (
                <p className="truncate text-sm font-semibold text-stone-100">{item.title}</p>
              )}
              {isVersionItem ? (
                <>
                  <span className="inline-flex items-center gap-1 rounded-full theme-accent-2-pill px-2 py-0.5 text-[10px] font-medium">
                    <FileAudio className="h-2.5 w-2.5" />
                    {item.versionLabel ?? 'Audio Version'}
                  </span>
                  {item.versionFormat && (
                    <span className="rounded-full bg-stone-800 px-2 py-0.5 text-[10px] font-medium uppercase text-stone-300">
                      {item.versionFormat}
                    </span>
                  )}
                  {item.libraryName && (
                    <span className="rounded-full bg-stone-800 px-2 py-0.5 text-[10px] font-medium text-stone-300">
                      {item.libraryName}
                    </span>
                  )}
                  {item.bookTrashed && (
                    <span className="rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[10px] font-medium text-amber-300">
                      Parent book in bin
                    </span>
                  )}
                </>
              ) : isInboxItem ? (
                <span className="inline-flex items-center gap-1 rounded-full border border-amber-500/30 bg-amber-500/15 px-2 py-0.5 text-[10px] font-medium text-amber-300">
                  <Inbox className="h-2.5 w-2.5" />
                  Inbox
                </span>
              ) : item.libraryName ? (
                <span className="rounded-full bg-stone-800 px-2 py-0.5 text-[10px] font-medium text-stone-300">
                  {item.libraryName}
                </span>
              ) : null}
              {isEbookItem && (
                <span className="inline-flex items-center gap-1 rounded-full bg-sky-500/15 px-2 py-0.5 text-[10px] font-medium text-sky-300 ring-1 ring-sky-500/30">
                  EPUB
                </span>
              )}
              {!nested && item.trashedBatchLabel && (
                <span className="inline-flex items-center gap-1 rounded-full border border-stone-700/80 bg-stone-800/80 px-2 py-0.5 text-[10px] font-medium text-stone-300">
                  <Layers className="h-2.5 w-2.5 text-amber-400" />
                  {item.trashedBatchLabel}
                </span>
              )}
              {!item.filesMoved && (
                <span className="rounded-full border border-stone-700 bg-stone-800/80 px-2 py-0.5 text-[10px] font-medium text-stone-400">
                  Files missing
                </span>
              )}
            </div>
            {item.author && <p className="truncate text-xs text-stone-400">{item.author}</p>}
            <p
              className="truncate font-mono text-[11px] text-stone-500"
              title={item.originalRelativePath}
            >
              {item.originalRelativePath}
            </p>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-stone-400">
              <span>Deleted {formatShortDate(item.trashedAt) || item.trashedAt}</span>
              {item.trashedByUsername && <span>by {item.trashedByUsername}</span>}
              {isVersionItem && item.versionTrackCount ? (
                <span>
                  {item.versionTrackCount} {item.versionTrackCount === 1 ? 'file' : 'files'}
                </span>
              ) : null}
              {item.sizeBytes !== null && <span>{formatBytes(item.sizeBytes)}</span>}
              {expiryText && <span className="text-amber-400/90">{expiryText}</span>}
            </div>
          </div>
        </div>

        <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 sm:pl-2">
          {!isEbookItem && (
            <button
              type="button"
              disabled={busy || !canPlay || isLoadingPreview}
              onClick={() => {
                if (isPreviewItem) {
                  onPlayPreview(item);
                } else if (isCurrentBook) {
                  onTogglePlay();
                } else {
                  onPlayBook(item.id);
                }
              }}
              title={
                !canPlay
                  ? 'Audio files are not available in Recycle Bin'
                  : isPlayingThis
                    ? `Pause ${displayTitle}`
                    : `Play ${displayTitle}`
              }
              aria-label={isPlayingThis ? `Pause ${displayTitle}` : `Play ${displayTitle}`}
              className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium transition disabled:opacity-40 ${
                isPlayingThis
                  ? 'bg-amber-500 text-stone-950 hover:bg-amber-400'
                  : 'border border-amber-500/30 bg-amber-500/10 text-amber-300 hover:bg-amber-500/20'
              }`}
            >
              {isLoadingPreview ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  Loading…
                </>
              ) : isPlayingThis ? (
                <>
                  <Pause className="h-3.5 w-3.5 fill-current" />
                  Pause
                </>
              ) : (
                <>
                  <Play className="h-3.5 w-3.5 fill-current" />
                  Play
                </>
              )}
            </button>
          )}
          {hasPreviewEbook && (
            <button
              type="button"
              disabled={busy || !canRead}
              onClick={() => onReadEbook(item)}
              title={
                !canRead ? 'EPUB file is not available in Recycle Bin' : `Read ${displayTitle}`
              }
              aria-label={`Read ${displayTitle}`}
              className="inline-flex items-center gap-1.5 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-1.5 text-xs font-medium text-amber-300 transition hover:bg-amber-500/20 disabled:opacity-40"
            >
              <BookOpen className="h-3.5 w-3.5" />
              Read
            </button>
          )}
          <button
            type="button"
            disabled={busy}
            onClick={() => onRequestRestore([item.id])}
            className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-1.5 text-xs font-medium text-emerald-300 transition hover:bg-emerald-500/20 disabled:opacity-50"
          >
            <ArchiveRestore className="h-3.5 w-3.5" />
            Restore
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => onRequestDelete([item.id])}
            className="inline-flex items-center gap-1.5 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-1.5 text-xs font-medium text-rose-300 transition hover:bg-rose-500/20 disabled:opacity-50"
          >
            <Trash2 className="h-3.5 w-3.5" />
            Delete
          </button>
        </div>
      </div>
      {itemError && (
        <div className="flex items-start justify-between gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
          <div className="flex items-start gap-2">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-400" />
            <span className="break-words">{itemError}</span>
          </div>
          <button
            type="button"
            onClick={() => onDismissError(item.id)}
            aria-label="Dismiss error"
            className="shrink-0 rounded p-0.5 text-rose-300/70 hover:bg-rose-500/20 hover:text-rose-200"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}
    </div>
  );
});
