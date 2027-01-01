import {
  ArrowRightLeft,
  AudioLines,
  BookOpen,
  ChevronDown,
  Download,
  FileAudio,
  FolderOpen,
  Folders,
  FolderSync,
  Loader2,
  Pencil,
  RefreshCw,
  Settings2,
  Sparkles,
  Square,
  Star,
  Trash2,
  Upload,
  X,
  Zap,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { isEpubEbook } from '../../lib/ebook-formats';
import { formatMatchSourceLabel } from '../../lib/match-sources';
import { Menu } from '@base-ui/react/menu';
import {
  getFloatingViewportPadding,
  handleMenuItemsKeyDown,
  mapHorizontalAlign,
} from '../../lib/floating-viewport';
import type { DownloadStatus } from '../../context/DownloadsContext';
import type { BookDetail, BookSummary } from '../../types/api';
import { ScrollableMenuArea } from '../ui/ScrollableMenuArea';
import { ToolbarMenuSection } from '../ui/ToolbarMenu';

export interface BookManageMenuProps {
  book: Pick<BookSummary, 'id' | 'title' | 'missingAt'> &
    Partial<Pick<BookSummary, 'isMatched' | 'matchedSource' | 'loudness'>>;
  /** When false, only listener sections (Downloads & Library) are shown. Defaults to true. */
  isAdmin?: boolean;
  editing?: boolean;
  onToggleEdit?: () => void;
  onDelete?: () => void;
  isQuickMatching?: boolean;
  canCancelQuickMatch?: boolean;
  isCancellingQuickMatch?: boolean;
  align?: 'left' | 'right';
  onQuickMatch?: () => void;
  onCancelQuickMatch?: () => void;
  onOpenMatchMetadata?: () => void;
  isEmbedding?: boolean;
  embedPercent?: number;
  trackCount?: number;
  onEmbedMetadata?: () => void;
  isAnalyzingLoudness?: boolean;
  onAnalyzeLoudness?: () => void;
  onRefreshRating?: () => void;
  onOrganize?: () => void;
  onConvert?: () => void;
  // Listener actions (Downloads & Collections)
  canDownload?: boolean;
  downloadStatus?: DownloadStatus | null;
  downloadPercent?: number;
  downloadUpdateAvailable?: boolean;
  isOnline?: boolean;
  onDownloadBook?: () => void;
  onCancelDownload?: () => void;
  onRemoveDownload?: () => void;
  onUpdateDownload?: () => void;
  onAddToCollection?: () => void;
  // Admin Ebook actions
  ebooks?: BookDetail['ebooks'];
  ebookBusy?: boolean;
  onUploadEbook?: () => void;
  onAlignEbook?: (ebook: BookDetail['ebooks'][number]) => void;
  onRemoveEbook?: (ebook: BookDetail['ebooks'][number]) => void;
  clientTarget?: {
    clientPath: string;
    protocolUri: string;
    pathKind: 'file' | 'folder';
  } | null;
  onOpenClientFolder?: (protocolUri: string) => void;
  size?: 'md' | 'sm';
  /** Render as a square icon-only button on mobile (< sm) and reveal label + chevron at sm+ (default true). */
  iconOnlyOnMobile?: boolean;
  /** Disable the trigger button while full book detail is still loading. */
  disabled?: boolean;
}

export function BookManageMenu({
  book,
  isAdmin = false,
  editing = false,
  onToggleEdit,
  onDelete,
  isQuickMatching = false,
  canCancelQuickMatch = false,
  isCancellingQuickMatch = false,
  align = 'left',
  onQuickMatch,
  onCancelQuickMatch,
  onOpenMatchMetadata,
  isEmbedding = false,
  embedPercent = 0,
  trackCount,
  onEmbedMetadata,
  isAnalyzingLoudness = false,
  onAnalyzeLoudness,
  onRefreshRating,
  onOrganize,
  onConvert,
  canDownload = false,
  downloadStatus = null,
  downloadPercent = 0,
  downloadUpdateAvailable = false,
  isOnline = true,
  onDownloadBook,
  onCancelDownload,
  onRemoveDownload,
  onUpdateDownload,
  onAddToCollection,
  ebooks = [],
  ebookBusy = false,
  onUploadEbook,
  onAlignEbook,
  onRemoveEbook,
  clientTarget,
  onOpenClientFolder,
  size = 'md',
  iconOnlyOnMobile = true,
  disabled = false,
}: BookManageMenuProps) {
  const [open, setOpen] = useState(false);
  const popupRef = useRef<HTMLDivElement | null>(null);

  const isCancellableQuickMatch = Boolean(
    isAdmin && onQuickMatch && canCancelQuickMatch && onCancelQuickMatch
  );
  const isActiveDownload =
    downloadStatus === 'queued' || downloadStatus === 'downloading' || downloadStatus === 'saving';
  const isDownloaded = downloadStatus === 'downloaded';
  const hasDownloadAction = Boolean(
    (isActiveDownload && onCancelDownload) ||
    (isDownloaded &&
      (onRemoveDownload || (canDownload && downloadUpdateAvailable && onUpdateDownload))) ||
    (!isActiveDownload && !isDownloaded && canDownload && onDownloadBook)
  );
  const hasLibrarySection = Boolean(hasDownloadAction || onAddToCollection);
  const hasEbookSection = Boolean(isAdmin && onUploadEbook);
  const hasMetadataSection = Boolean(
    isAdmin && (onToggleEdit || onQuickMatch || onOpenMatchMetadata)
  );
  const hasClientAction = Boolean(isAdmin && clientTarget && onOpenClientFolder);
  const hasFileSection = Boolean(
    isAdmin &&
    (onEmbedMetadata ||
      onAnalyzeLoudness ||
      onRefreshRating ||
      onConvert ||
      onOrganize ||
      hasClientAction)
  );
  const hasDangerSection = Boolean(isAdmin && onDelete);

  // Close popover when switching to a different book
  useEffect(() => {
    setOpen(false);
  }, [book.id]);

  const primaryEbook = ebooks.find((e) => e.isPrimary) ?? ebooks[0] ?? null;
  const primaryEpub = ebooks.find((e) => isEpubEbook(e)) ?? null;
  const hasAnyEbook = ebooks.length > 0;
  const hasAnyEpub = primaryEpub !== null;
  const isHighlighted =
    open || editing || isQuickMatching || isEmbedding || isAnalyzingLoudness || ebookBusy;
  const isEbookOnly = trackCount === 0 && hasAnyEbook;
  const quickMatchDisabled = isQuickMatching || Boolean(book.missingAt);
  const embedDisabled = isEmbedding || Boolean(book.missingAt) || (trackCount === 0 && !hasAnyEpub);
  const analyzeLoudnessDisabled =
    isAnalyzingLoudness || Boolean(book.missingAt) || trackCount === 0;
  const downloadDisabled =
    !isOnline || Boolean(book.missingAt) || (trackCount === 0 && !hasAnyEbook);

  let hasRenderedSection = false;
  const nextSectionIsFirst = () => {
    if (!hasRenderedSection) {
      hasRenderedSection = true;
      return true;
    }
    return false;
  };

  return (
    <div className="flex items-center gap-2">
      {isCancellableQuickMatch && onCancelQuickMatch && (
        <button
          type="button"
          disabled={isCancellingQuickMatch}
          title={
            isCancellingQuickMatch
              ? `Stopping Quick Match for "${book.title}"…`
              : `Cancel Quick Match for "${book.title}"`
          }
          onClick={onCancelQuickMatch}
          className={`inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-rose-500/35 bg-rose-500/15 text-xs font-medium text-rose-300 transition hover:bg-rose-500/25 disabled:cursor-not-allowed disabled:opacity-60 ${
            size === 'sm' ? 'px-3 py-1.5' : 'h-10 px-3.5'
          }`}
        >
          {isCancellingQuickMatch ? (
            <Loader2
              className={`${size === 'sm' ? 'h-3.5 w-3.5' : 'h-4 w-4'} shrink-0 animate-spin`}
            />
          ) : (
            <Square className="h-2.5 w-2.5 shrink-0 fill-current" />
          )}
          <span>{isCancellingQuickMatch ? 'Stopping…' : 'Cancel Quick Match'}</span>
        </button>
      )}

      <div className="relative shrink-0">
        <Menu.Root
          open={open}
          disabled={disabled}
          onOpenChange={(nextOpen) => {
            if (disabled && nextOpen) return;
            setOpen(nextOpen);
          }}
          modal={false}
        >
          <Menu.Trigger
            disabled={disabled}
            aria-label={isAdmin ? 'Manage book' : 'Book actions'}
            title={
              isAdmin
                ? 'Manage book (Download, Collections, Ebook, Edit, Match, Files)'
                : 'Book actions (Download, Collections)'
            }
            className={`inline-flex shrink-0 cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border text-xs font-medium transition disabled:cursor-not-allowed disabled:opacity-50 ${
              size === 'sm'
                ? iconOnlyOnMobile
                  ? 'h-9 w-9 sm:w-auto sm:px-3'
                  : 'h-9 px-3'
                : 'h-10 px-3.5'
            } ${
              isHighlighted
                ? 'border-amber-500/40 bg-amber-500/15 text-amber-200'
                : 'border-stone-800 bg-stone-900 text-stone-300 hover:border-stone-700 hover:bg-stone-800 hover:text-stone-100'
            }`}
          >
            {isQuickMatching || isEmbedding || isAnalyzingLoudness || ebookBusy ? (
              <Loader2
                className={`${size === 'sm' ? 'h-4 w-4 sm:h-3.5 sm:w-3.5' : 'h-4 w-4'} shrink-0 animate-spin text-amber-400`}
              />
            ) : (
              <Settings2
                className={`${size === 'sm' ? 'h-4 w-4 sm:h-3.5 sm:w-3.5' : 'h-4 w-4'} shrink-0`}
              />
            )}
            <span className={iconOnlyOnMobile ? 'hidden sm:inline' : undefined}>
              {isQuickMatching
                ? 'Matching…'
                : isEmbedding
                  ? 'Embedding…'
                  : isAnalyzingLoudness
                    ? 'Analyzing…'
                    : isAdmin
                      ? 'Manage'
                      : 'Actions'}
            </span>
            <ChevronDown
              className={`h-3.5 w-3.5 shrink-0 transition-transform ${
                iconOnlyOnMobile ? 'hidden sm:inline' : ''
              } ${
                open
                  ? 'rotate-180 text-amber-300'
                  : isHighlighted
                    ? 'text-amber-300/80'
                    : 'text-stone-400'
              }`}
            />
          </Menu.Trigger>

          {open && (
            <Menu.Portal>
              <Menu.Positioner
                side="bottom"
                align={mapHorizontalAlign(align)}
                sideOffset={6}
                collisionPadding={getFloatingViewportPadding(8)}
                className="z-[64]"
              >
                <Menu.Popup
                  ref={popupRef}
                  onKeyDown={(e) => handleMenuItemsKeyDown(e, popupRef.current)}
                  className="animate-popover-in flex max-h-[var(--available-height)] w-64 flex-col overflow-hidden rounded-xl border border-stone-700/80 bg-stone-900/95 theme-popover-shadow backdrop-blur-xl outline-none"
                >
                  <ScrollableMenuArea className="py-1.5">
                    <Menu.List
                      aria-label={isAdmin ? `Manage ${book.title}` : `Actions for ${book.title}`}
                      className="outline-none"
                    >
                      {hasLibrarySection && (
                        <>
                          <ToolbarMenuSection
                            label="Downloads & Library"
                            first={nextSectionIsFirst()}
                          />

                          {isActiveDownload && onCancelDownload && (
                            <button
                              type="button"
                              role="menuitem"
                              onClick={() => {
                                setOpen(false);
                                onCancelDownload();
                              }}
                              className="group flex w-full items-center gap-2.5 px-3 py-2 text-left transition hover:bg-stone-800/90 focus:bg-stone-800/90 focus:outline-none"
                            >
                              <span
                                aria-hidden="true"
                                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-amber-500/15 text-amber-400 ring-1 ring-amber-500/25"
                              >
                                <X className="h-3.5 w-3.5" />
                              </span>
                              <span className="min-w-0 flex-1">
                                <span className="block truncate text-xs font-medium text-stone-100 transition group-hover:text-amber-200">
                                  Cancel Download
                                </span>
                                <span className="block truncate text-[11px] text-stone-400">
                                  {downloadStatus === 'queued'
                                    ? 'Queued for offline download'
                                    : downloadStatus === 'saving'
                                      ? isEbookOnly
                                        ? 'Saving ebook to this device'
                                        : 'Saving audio to this device'
                                      : `Downloading (${downloadPercent}%)`}
                                </span>
                              </span>
                            </button>
                          )}

                          {isDownloaded &&
                            canDownload &&
                            downloadUpdateAvailable &&
                            onUpdateDownload && (
                              <button
                                type="button"
                                role="menuitem"
                                disabled={!isOnline}
                                onClick={() => {
                                  setOpen(false);
                                  onUpdateDownload();
                                }}
                                className="group flex w-full items-center gap-2.5 px-3 py-2 text-left transition hover:bg-stone-800/90 focus:bg-stone-800/90 focus:outline-none disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-transparent"
                              >
                                <span
                                  aria-hidden="true"
                                  className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-amber-500/15 text-amber-400 ring-1 ring-amber-500/25"
                                >
                                  <RefreshCw className="h-3.5 w-3.5" />
                                </span>
                                <span className="min-w-0 flex-1">
                                  <span className="block truncate text-xs font-medium text-stone-100 transition group-hover:text-amber-200">
                                    Update Offline Download
                                  </span>
                                  <span className="block truncate text-[11px] text-stone-400">
                                    {isOnline
                                      ? isEbookOnly
                                        ? 'Server ebook changed — review and update'
                                        : 'Server audio files changed — review and update'
                                      : 'Connect to the server to update'}
                                  </span>
                                </span>
                              </button>
                            )}

                          {isDownloaded && onRemoveDownload && (
                            <button
                              type="button"
                              role="menuitem"
                              onClick={() => {
                                setOpen(false);
                                onRemoveDownload();
                              }}
                              className="group flex w-full items-center gap-2.5 px-3 py-2 text-left transition hover:bg-rose-500/10 focus:bg-rose-500/10 focus:outline-none"
                            >
                              <span
                                aria-hidden="true"
                                className="theme-accent-2-pill flex h-7 w-7 shrink-0 items-center justify-center rounded-lg"
                              >
                                <Download className="h-3.5 w-3.5" />
                              </span>
                              <span className="min-w-0 flex-1">
                                <span className="block truncate text-xs font-medium text-stone-100 transition group-hover:text-rose-200">
                                  Remove Offline Download
                                </span>
                                <span className="block truncate text-[11px] text-stone-400">
                                  Downloaded on this device — switch to streaming
                                </span>
                              </span>
                            </button>
                          )}

                          {!isActiveDownload && !isDownloaded && canDownload && onDownloadBook && (
                            <button
                              type="button"
                              role="menuitem"
                              disabled={downloadDisabled}
                              onClick={() => {
                                setOpen(false);
                                onDownloadBook();
                              }}
                              className="group flex w-full items-center gap-2.5 px-3 py-2 text-left transition hover:bg-stone-800/90 focus:bg-stone-800/90 focus:outline-none disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-transparent"
                            >
                              <span
                                aria-hidden="true"
                                className="theme-accent-2-pill flex h-7 w-7 shrink-0 items-center justify-center rounded-lg"
                              >
                                <Download className="h-3.5 w-3.5" />
                              </span>
                              <span className="min-w-0 flex-1">
                                <span className="block truncate text-xs font-medium text-stone-100 transition group-hover:text-amber-200 group-disabled:text-stone-300">
                                  Download for Offline
                                </span>
                                <span className="block truncate text-[11px] text-stone-400">
                                  {!isOnline
                                    ? 'Reconnect to download for offline use'
                                    : book.missingAt
                                      ? 'Files are missing on disk'
                                      : trackCount === 0
                                        ? hasAnyEbook
                                          ? `Save ${ebooks.length === 1 ? 'ebook' : `${ebooks.length} ebooks`} to this device for offline reading`
                                          : 'No downloadable files available'
                                        : hasAnyEbook
                                          ? `Save audio & ${ebooks.length === 1 ? 'ebook' : `${ebooks.length} ebooks`} for offline use`
                                          : 'Save audio to this device for offline listening'}
                                </span>
                              </span>
                            </button>
                          )}

                          {onAddToCollection && (
                            <button
                              type="button"
                              role="menuitem"
                              onClick={() => {
                                setOpen(false);
                                onAddToCollection();
                              }}
                              className="group flex w-full items-center gap-2.5 px-3 py-2 text-left transition hover:bg-stone-800/90 focus:bg-stone-800/90 focus:outline-none"
                            >
                              <span
                                aria-hidden="true"
                                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-stone-800 text-stone-300 ring-1 ring-stone-700/80"
                              >
                                <Folders className="h-3.5 w-3.5" />
                              </span>
                              <span className="min-w-0 flex-1">
                                <span className="block truncate text-xs font-medium text-stone-100 transition group-hover:text-amber-200">
                                  Add to Collection
                                </span>
                                <span className="block truncate text-[11px] text-stone-400">
                                  Add or remove from collections &amp; shelves
                                </span>
                              </span>
                            </button>
                          )}
                        </>
                      )}

                      {hasEbookSection && (
                        <>
                          <ToolbarMenuSection
                            label={hasAnyEbook ? `Ebooks (${ebooks.length})` : 'Ebooks'}
                            first={nextSectionIsFirst()}
                          />
                          <button
                            type="button"
                            role="menuitem"
                            disabled={ebookBusy}
                            onClick={() => {
                              setOpen(false);
                              onUploadEbook?.();
                            }}
                            className="group flex w-full items-center gap-2.5 px-3 py-2 text-left transition hover:bg-stone-800/90 focus:bg-stone-800/90 focus:outline-none disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-transparent"
                          >
                            <span
                              aria-hidden="true"
                              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-amber-500/15 text-amber-400 ring-1 ring-amber-500/25"
                            >
                              {ebookBusy ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              ) : (
                                <Upload className="h-3.5 w-3.5" />
                              )}
                            </span>
                            <span className="min-w-0 flex-1">
                              <span className="block truncate text-xs font-medium text-stone-100 transition group-hover:text-amber-200">
                                {hasAnyEbook ? 'Add Another Ebook' : 'Attach Ebook'}
                              </span>
                              <span className="block truncate text-[11px] text-stone-400">
                                Upload EPUB, PDF, AZW3, MOBI, FB2, or CBZ
                              </span>
                            </span>
                          </button>

                          {primaryEpub && onAlignEbook && trackCount !== 0 && (
                            <button
                              type="button"
                              role="menuitem"
                              disabled={ebookBusy || Boolean(book.missingAt)}
                              onClick={() => {
                                setOpen(false);
                                onAlignEbook(primaryEpub);
                              }}
                              className="group flex w-full items-center gap-2.5 px-3 py-2 text-left transition hover:bg-stone-800/90 focus:bg-stone-800/90 focus:outline-none disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-transparent"
                            >
                              <span
                                aria-hidden="true"
                                className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ring-1 ${
                                  primaryEpub.alignment?.status === 'ready'
                                    ? 'bg-emerald-500/15 text-emerald-300 ring-emerald-500/30'
                                    : 'bg-amber-500/15 text-amber-400 ring-amber-500/25'
                                }`}
                              >
                                <Sparkles className="h-3.5 w-3.5" />
                              </span>
                              <span className="min-w-0 flex-1">
                                <span className="block truncate text-xs font-medium text-stone-100 transition group-hover:text-amber-200">
                                  Align Audio &amp; EPUB
                                </span>
                                <span className="block truncate text-[11px] text-stone-400">
                                  {primaryEpub.alignment?.status === 'ready'
                                    ? `Re-align · ${Math.round(primaryEpub.alignment.matchedRatio * 100)}% matched`
                                    : 'Sync timestamps with Whisper for Read-Along'}
                                </span>
                              </span>
                            </button>
                          )}

                          {primaryEbook &&
                            ebooks.length === 1 &&
                            onRemoveEbook &&
                            trackCount !== 0 && (
                              <button
                                type="button"
                                role="menuitem"
                                disabled={ebookBusy}
                                onClick={() => {
                                  setOpen(false);
                                  onRemoveEbook(primaryEbook);
                                }}
                                className="group flex w-full items-center gap-2.5 px-3 py-2 text-left transition hover:bg-rose-500/10 focus:bg-rose-500/10 focus:outline-none disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-transparent"
                              >
                                <span
                                  aria-hidden="true"
                                  className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-rose-500/10 text-rose-400 ring-1 ring-rose-500/25"
                                >
                                  <BookOpen className="h-3.5 w-3.5" />
                                </span>
                                <span className="min-w-0 flex-1">
                                  <span className="block truncate text-xs font-medium text-rose-300 transition group-hover:text-rose-200">
                                    Remove Companion Ebook
                                  </span>
                                  <span className="block truncate text-[11px] text-stone-400">
                                    Remove {primaryEbook.label || primaryEbook.filename}
                                  </span>
                                </span>
                              </button>
                            )}
                        </>
                      )}

                      {hasMetadataSection && (
                        <ToolbarMenuSection
                          label="Metadata & Matching"
                          first={nextSectionIsFirst()}
                        />
                      )}
                      {isAdmin && onToggleEdit && (
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setOpen(false);
                            onToggleEdit();
                          }}
                          className={`group flex w-full items-center gap-2.5 px-3 py-2 text-left transition focus:outline-none ${
                            editing
                              ? 'bg-amber-500/10 hover:bg-amber-500/15 focus:bg-amber-500/15'
                              : 'hover:bg-stone-800/90 focus:bg-stone-800/90'
                          }`}
                        >
                          <span
                            aria-hidden="true"
                            className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ring-1 ${
                              editing
                                ? 'bg-amber-500/15 text-amber-300 ring-amber-500/30'
                                : 'bg-stone-800 text-stone-300 ring-stone-700/80'
                            }`}
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </span>
                          <span className="min-w-0 flex-1">
                            <span
                              className={`block truncate text-xs font-medium transition ${
                                editing
                                  ? 'text-amber-200'
                                  : 'text-stone-100 group-hover:text-amber-200'
                              }`}
                            >
                              {editing ? 'Close Editor' : 'Edit Metadata'}
                            </span>
                            <span className="block truncate text-[11px] text-stone-400">
                              {editing
                                ? 'Close the inline metadata editor'
                                : 'Edit title, authors, tags, and more'}
                            </span>
                          </span>
                          {editing && (
                            <span className="shrink-0 rounded-full bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-amber-300 ring-1 ring-amber-500/30">
                              Open
                            </span>
                          )}
                        </button>
                      )}

                      {isAdmin && onQuickMatch && (
                        <button
                          type="button"
                          role="menuitem"
                          disabled={quickMatchDisabled}
                          onClick={() => {
                            setOpen(false);
                            onQuickMatch();
                          }}
                          className="group flex w-full items-center gap-2.5 px-3 py-2 text-left transition hover:bg-stone-800/90 focus:bg-stone-800/90 focus:outline-none disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-transparent"
                        >
                          <span
                            aria-hidden="true"
                            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-amber-500/15 text-amber-400 ring-1 ring-amber-500/25"
                          >
                            {isQuickMatching ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <Zap className="h-3.5 w-3.5" />
                            )}
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-xs font-medium text-stone-100 transition group-hover:text-amber-200 group-disabled:text-stone-300">
                              {isQuickMatching ? 'Quick Matching…' : 'Quick Match'}
                            </span>
                            <span className="block truncate text-[11px] text-stone-400">
                              {book.missingAt
                                ? isEbookOnly
                                  ? 'Files are missing on disk'
                                  : 'Audio files are missing on disk'
                                : isQuickMatching
                                  ? 'Quick Match is running for this book'
                                  : book.isMatched
                                    ? `Already matched via ${formatMatchSourceLabel(book.matchedSource)}`
                                    : 'Auto-match best result (Audible + fallbacks)'}
                            </span>
                          </span>
                        </button>
                      )}

                      {isAdmin && onOpenMatchMetadata && (
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setOpen(false);
                            onOpenMatchMetadata();
                          }}
                          className="group flex w-full items-center gap-2.5 px-3 py-2 text-left transition hover:bg-stone-800/90 focus:bg-stone-800/90 focus:outline-none"
                        >
                          <span
                            aria-hidden="true"
                            className="theme-accent-2-pill flex h-7 w-7 shrink-0 items-center justify-center rounded-lg"
                          >
                            <Sparkles className="h-3.5 w-3.5" />
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-xs font-medium text-stone-100 transition group-hover:text-amber-200">
                              Match Metadata
                            </span>
                            <span className="block truncate text-[11px] text-stone-400">
                              Search &amp; pick metadata manually
                            </span>
                          </span>
                        </button>
                      )}

                      {hasFileSection && (
                        <ToolbarMenuSection
                          label={isEbookOnly ? 'Files' : 'Files & Audio'}
                          first={nextSectionIsFirst()}
                        />
                      )}

                      {isAdmin && onEmbedMetadata && (
                        <button
                          type="button"
                          role="menuitem"
                          disabled={embedDisabled}
                          onClick={() => {
                            setOpen(false);
                            onEmbedMetadata();
                          }}
                          className="group flex w-full items-center gap-2.5 px-3 py-2 text-left transition hover:bg-stone-800/90 focus:bg-stone-800/90 focus:outline-none disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-transparent"
                        >
                          <span
                            aria-hidden="true"
                            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-amber-500/15 text-amber-400 ring-1 ring-amber-500/25"
                          >
                            {isEmbedding ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <FileAudio className="h-3.5 w-3.5" />
                            )}
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-xs font-medium text-stone-100 transition group-hover:text-amber-200 group-disabled:text-stone-300">
                              {isEmbedding ? 'Embedding Metadata…' : 'Embed Metadata'}
                            </span>
                            <span className="block truncate text-[11px] text-stone-400">
                              {book.missingAt
                                ? 'Files are missing on disk'
                                : trackCount === 0 && !hasAnyEpub
                                  ? 'No audio or EPUB files available'
                                  : isEmbedding
                                    ? `Embedding metadata (${embedPercent}%)…`
                                    : (trackCount ?? 0) > 0 && hasAnyEpub
                                      ? `Write metadata into audio ${trackCount === 1 ? 'file' : 'files'} & EPUB`
                                      : hasAnyEpub
                                        ? 'Write metadata into EPUB file'
                                        : trackCount === 1
                                          ? 'Write metadata into audio file'
                                          : 'Write metadata into audio files'}
                            </span>
                          </span>
                        </button>
                      )}

                      {isAdmin && onRefreshRating && (
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setOpen(false);
                            onRefreshRating();
                          }}
                          className="group flex w-full items-center gap-2.5 px-3 py-2 text-left transition hover:bg-stone-800/90 focus:bg-stone-800/90 focus:outline-none"
                        >
                          <span
                            aria-hidden="true"
                            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-amber-500/15 text-amber-400 ring-1 ring-amber-500/25"
                          >
                            <Star className="h-3.5 w-3.5" />
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block text-xs font-medium text-stone-100">
                              Refresh Ratings
                            </span>
                            <span className="block truncate text-[11px] text-stone-400">
                              Pull latest rating from Audible or providers
                            </span>
                          </span>
                        </button>
                      )}

                      {isAdmin && onAnalyzeLoudness && (
                        <button
                          type="button"
                          role="menuitem"
                          disabled={analyzeLoudnessDisabled}
                          onClick={() => {
                            setOpen(false);
                            onAnalyzeLoudness();
                          }}
                          className="group flex w-full items-center gap-2.5 px-3 py-2 text-left transition hover:bg-stone-800/90 focus:bg-stone-800/90 focus:outline-none disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-transparent"
                        >
                          <span
                            aria-hidden="true"
                            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-amber-500/15 text-amber-400 ring-1 ring-amber-500/25"
                          >
                            {isAnalyzingLoudness ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <AudioLines className="h-3.5 w-3.5" />
                            )}
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-xs font-medium text-stone-100 transition group-hover:text-amber-200 group-disabled:text-stone-300">
                              {isAnalyzingLoudness ? 'Analyzing Loudness…' : 'Analyze Loudness'}
                            </span>
                            <span className="block truncate text-[11px] text-stone-400">
                              {book.missingAt
                                ? 'Audio files are missing on disk'
                                : trackCount === 0
                                  ? 'No audio files available'
                                  : isAnalyzingLoudness
                                    ? 'Analyzing EBU R128 loudness…'
                                    : book.loudness
                                      ? `Re-analyze (${book.loudness.integratedLufs.toFixed(1)} LUFS)`
                                      : 'Measure EBU R128 loudness for leveling'}
                            </span>
                          </span>
                        </button>
                      )}

                      {isAdmin && onConvert && (
                        <button
                          type="button"
                          role="menuitem"
                          disabled={Boolean(book.missingAt) || trackCount === 0}
                          onClick={() => {
                            setOpen(false);
                            onConvert();
                          }}
                          className="group flex w-full items-center gap-2.5 px-3 py-2 text-left transition hover:bg-stone-800/90 focus:bg-stone-800/90 focus:outline-none disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-transparent"
                        >
                          <span
                            aria-hidden="true"
                            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-amber-500/15 text-amber-400 ring-1 ring-amber-500/25"
                          >
                            <ArrowRightLeft className="h-3.5 w-3.5" />
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-xs font-medium text-stone-100 transition group-hover:text-amber-200 group-disabled:text-stone-300">
                              Merge / Convert Audio
                            </span>
                            <span className="block truncate text-[11px] text-stone-400">
                              {book.missingAt
                                ? 'Audio files are missing on disk'
                                : 'Convert or merge into .m4b (AAC or Opus)'}
                            </span>
                          </span>
                        </button>
                      )}

                      {isAdmin && onOrganize && (
                        <button
                          type="button"
                          role="menuitem"
                          disabled={Boolean(book.missingAt)}
                          onClick={() => {
                            setOpen(false);
                            onOrganize();
                          }}
                          className="group flex w-full items-center gap-2.5 px-3 py-2 text-left transition hover:bg-stone-800/90 focus:bg-stone-800/90 focus:outline-none disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-transparent"
                        >
                          <span
                            aria-hidden="true"
                            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-amber-500/15 text-amber-400 ring-1 ring-amber-500/25"
                          >
                            <FolderSync className="h-3.5 w-3.5" />
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-xs font-medium text-stone-100 transition group-hover:text-amber-200">
                              Organize Files
                            </span>
                            <span className="block truncate text-[11px] text-stone-400">
                              {isEbookOnly
                                ? 'Rename & organize folder and ebook file'
                                : 'Rename & organize folder and audio files'}
                            </span>
                          </span>
                        </button>
                      )}

                      {isAdmin && clientTarget && onOpenClientFolder && (
                        <button
                          type="button"
                          role="menuitem"
                          title={clientTarget.clientPath}
                          onClick={() => {
                            setOpen(false);
                            onOpenClientFolder(clientTarget.protocolUri);
                          }}
                          className="group flex w-full items-center gap-2.5 px-3 py-2 text-left transition hover:bg-stone-800/90 focus:bg-stone-800/90 focus:outline-none"
                        >
                          <span
                            aria-hidden="true"
                            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg theme-accent-2-pill"
                          >
                            <FolderOpen className="h-3.5 w-3.5" />
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-xs font-medium text-stone-100 transition group-hover:text-amber-200">
                              {clientTarget.pathKind === 'file' ? 'Reveal File' : 'Open Folder'}
                            </span>
                            <span className="block truncate text-[11px] text-stone-400">
                              {clientTarget.clientPath}
                            </span>
                          </span>
                        </button>
                      )}

                      {hasDangerSection && onDelete && (
                        <>
                          <ToolbarMenuSection
                            label="Danger Zone"
                            danger
                            first={nextSectionIsFirst()}
                          />
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              setOpen(false);
                              onDelete();
                            }}
                            className="group flex w-full items-center gap-2.5 px-3 py-2 text-left transition hover:bg-rose-500/10 focus:bg-rose-500/10 focus:outline-none"
                          >
                            <span
                              aria-hidden="true"
                              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-rose-500/10 text-rose-400 ring-1 ring-rose-500/25"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </span>
                            <span className="min-w-0 flex-1">
                              <span className="block truncate text-xs font-medium text-rose-300 transition group-hover:text-rose-200">
                                {isEbookOnly ? 'Delete Ebook' : 'Delete Audiobook'}
                              </span>
                              <span className="block truncate text-[11px] text-stone-400">
                                Move to Recycle Bin or delete
                              </span>
                            </span>
                          </button>
                        </>
                      )}
                    </Menu.List>
                  </ScrollableMenuArea>
                </Menu.Popup>
              </Menu.Positioner>
            </Menu.Portal>
          )}
        </Menu.Root>
      </div>
    </div>
  );
}
