import {
  ArrowRightLeft,
  Check,
  CheckCircle2,
  ChevronDown,
  Copy,
  EyeOff,
  FileAudio,
  FolderOpen,
  FolderSync,
  Loader2,
  Monitor,
  Pencil,
  Search,
  Settings2,
  Square,
  Trash2,
  Zap,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { SeriesDownloadSummary } from '../../lib/series-downloads';
import { Menu } from '@base-ui/react/menu';
import { getFloatingViewportPadding, handleMenuItemsKeyDown } from '../../lib/floating-viewport';
import { ScrollableMenuArea } from '../ui/ScrollableMenuArea';
import { ToolbarDisplaySection } from '../ui/ToolbarDisplaySection';
import { ToolbarMenuSection } from '../ui/ToolbarMenu';
import {
  DownloadZipMenuItem,
  hasOfflineDownloadAction,
  OfflineDownloadMenuItem,
} from './OfflineDownloadMenuItem';

export interface SeriesManageMenuProps {
  seriesId: string;
  seriesName: string;
  bookCount: number;
  viewMode: 'grid' | 'list';
  onViewModeChange: (mode: 'grid' | 'list') => void;
  cardSizePx: number;
  canShrinkCardSize: boolean;
  canGrowCardSize: boolean;
  onShrinkCardSize: () => void;
  onGrowCardSize: () => void;
  editing: boolean;
  onToggleEdit?: () => void;
  downloadSummary?: SeriesDownloadSummary | null;
  canDownload?: boolean;
  onOpenDownloadModal?: () => void;
  onCancelDownloads?: () => void;
  onDelete?: () => void;
  isQuickMatching: boolean;
  isCancellingQuickMatch: boolean;
  onQuickMatch?: () => void;
  onCancelQuickMatch?: () => void;
  onManualMatch?: () => void;
  checkingAudible?: boolean;
  audibleChecked?: boolean;
  isOnline?: boolean;
  onCheckAudible?: () => void;
  ignoreMissingReleased?: boolean;
  togglingIgnoreMissing?: boolean;
  onToggleIgnoreMissing?: () => void;
  onEmbedMetadata?: () => void;
  onOrganize?: () => void;
  onConvert?: () => void;
  protocolHandlerEnabled: boolean;
  commonFolder?: { clientPath: string; protocolUri: string } | null;
  distinctFolders: Array<{
    target: { clientPath: string; protocolUri: string };
    bookCount: number;
  }>;
  copiedFolderPath: string | null;
  onOpenFolder: (protocolUri: string) => void;
  onCopyFolderPath: (clientPath: string) => void;
  onOpenClientFolderSetup?: () => void;
  /** Render as a square icon-only button on mobile (< sm) and reveal label + chevron at sm+ (default true). */
  iconOnlyOnMobile?: boolean;
}

export function SeriesManageMenu({
  seriesId,
  seriesName,
  bookCount,
  viewMode,
  onViewModeChange,
  cardSizePx,
  canShrinkCardSize,
  canGrowCardSize,
  onShrinkCardSize,
  onGrowCardSize,
  editing,
  onToggleEdit,
  downloadSummary = null,
  canDownload = false,
  onOpenDownloadModal,
  onCancelDownloads,
  onDelete,
  isQuickMatching,
  isCancellingQuickMatch,
  onQuickMatch,
  onCancelQuickMatch,
  onManualMatch,
  checkingAudible = false,
  audibleChecked = false,
  isOnline = true,
  onCheckAudible,
  ignoreMissingReleased = false,
  togglingIgnoreMissing = false,
  onToggleIgnoreMissing,
  onEmbedMetadata,
  onOrganize,
  onConvert,
  protocolHandlerEnabled,
  commonFolder,
  distinctFolders,
  copiedFolderPath,
  onOpenFolder,
  onCopyFolderPath,
  onOpenClientFolderSetup,
  iconOnlyOnMobile = true,
}: SeriesManageMenuProps) {
  const [open, setOpen] = useState(false);
  const popupRef = useRef<HTMLDivElement | null>(null);

  const hasFolderSection = Boolean(commonFolder || distinctFolders.length > 0);

  // Close popover when switching to a different series
  useEffect(() => {
    setOpen(false);
  }, [seriesId]);

  const isDownloading = Boolean(downloadSummary?.isDownloading);
  const showDownloadItem =
    Boolean(onOpenDownloadModal && onCancelDownloads) &&
    hasOfflineDownloadAction(downloadSummary, bookCount, canDownload);
  const isHighlighted = open || editing || isQuickMatching || checkingAudible || isDownloading;

  return (
    <div className="flex items-center gap-2">
      {isQuickMatching && onCancelQuickMatch && (
        <button
          type="button"
          disabled={isCancellingQuickMatch}
          title={
            isCancellingQuickMatch
              ? `Stopping Quick Match for "${seriesName}"…`
              : `Cancel Quick Match for "${seriesName}"`
          }
          onClick={onCancelQuickMatch}
          className="inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-rose-500/35 bg-rose-500/15 px-3 py-1.5 text-xs font-medium text-rose-300 transition hover:bg-rose-500/25 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {isCancellingQuickMatch ? (
            <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
          ) : (
            <Square className="h-2.5 w-2.5 shrink-0 fill-current" />
          )}
          <span>{isCancellingQuickMatch ? 'Stopping…' : 'Cancel Quick Match'}</span>
        </button>
      )}

      <div className="relative shrink-0">
        <Menu.Root open={open} onOpenChange={setOpen} modal={false}>
          <Menu.Trigger
            aria-label="Manage series"
            title="Manage series (Edit, Quick Match, Embed, Organize, Folder)"
            className={`inline-flex shrink-0 cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border text-xs font-medium transition ${
              iconOnlyOnMobile ? 'h-9 w-9 sm:w-auto sm:px-3' : 'h-9 px-3'
            } ${
              isHighlighted
                ? 'border-amber-500/40 bg-amber-500/15 text-amber-200'
                : 'border-stone-800 bg-stone-900 text-stone-300 hover:border-stone-700 hover:bg-stone-800 hover:text-stone-100'
            }`}
          >
            {isQuickMatching || checkingAudible || isDownloading ? (
              <Loader2 className="h-4 w-4 shrink-0 animate-spin text-amber-400 sm:h-3.5 sm:w-3.5" />
            ) : (
              <Settings2 className="h-4 w-4 shrink-0 sm:h-3.5 sm:w-3.5" />
            )}
            <span className={iconOnlyOnMobile ? 'hidden sm:inline' : undefined}>
              {isQuickMatching
                ? 'Matching…'
                : checkingAudible
                  ? 'Checking…'
                  : isDownloading
                    ? `Downloading ${downloadSummary?.activePercent ?? 0}%`
                    : 'Manage'}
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
                align="end"
                sideOffset={6}
                collisionPadding={getFloatingViewportPadding(8)}
                className="z-[64]"
              >
                <Menu.Popup
                  ref={popupRef}
                  onKeyDown={(e) => handleMenuItemsKeyDown(e, popupRef.current)}
                  className="animate-popover-in flex max-h-[var(--available-height)] w-72 max-w-[90vw] flex-col overflow-hidden rounded-xl border border-stone-700/80 bg-stone-900/95 theme-popover-shadow backdrop-blur-xl outline-none"
                >
                  <ScrollableMenuArea className="py-1.5">
                    <Menu.List aria-label={`Manage ${seriesName}`} className="outline-none">
                      <ToolbarDisplaySection
                        viewMode={viewMode}
                        onViewModeChange={onViewModeChange}
                        cardSizePx={cardSizePx}
                        canShrink={canShrinkCardSize}
                        canGrow={canGrowCardSize}
                        onShrink={onShrinkCardSize}
                        onGrow={onGrowCardSize}
                        itemLabel="book"
                      />
                      {showDownloadItem &&
                        downloadSummary &&
                        onOpenDownloadModal &&
                        onCancelDownloads && (
                          <>
                            <ToolbarMenuSection label="Downloads" />
                            <OfflineDownloadMenuItem
                              summary={downloadSummary}
                              isOnline={isOnline}
                              canDownload={canDownload}
                              entityLabel="Series"
                              onOpenModal={onOpenDownloadModal}
                              onCancelDownloads={onCancelDownloads}
                              onCloseMenu={() => setOpen(false)}
                            />
                            <DownloadZipMenuItem
                              availableBookIds={downloadSummary.availableBooks.map((b) => b.id)}
                              isOnline={isOnline}
                              canDownload={canDownload}
                              onCloseMenu={() => setOpen(false)}
                            />
                          </>
                        )}

                      {(onToggleEdit ||
                        (onQuickMatch && bookCount > 0) ||
                        (onManualMatch && bookCount > 0) ||
                        onCheckAudible ||
                        onToggleIgnoreMissing) && (
                        <ToolbarMenuSection label="Metadata & Matching" first={!showDownloadItem} />
                      )}

                      {onToggleEdit && (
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
                              {editing ? 'Close Editor' : 'Edit Series'}
                            </span>
                            <span className="block truncate text-[11px] text-stone-400">
                              {editing
                                ? 'Close the inline series editor'
                                : 'Rename series or edit description'}
                            </span>
                          </span>
                          {editing && (
                            <span className="shrink-0 rounded-full bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-amber-300 ring-1 ring-amber-500/30">
                              Open
                            </span>
                          )}
                        </button>
                      )}

                      {onQuickMatch && bookCount > 0 && (
                        <button
                          type="button"
                          role="menuitem"
                          disabled={isQuickMatching}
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
                              Auto-match metadata for all {bookCount}{' '}
                              {bookCount === 1 ? 'book' : 'books'}
                            </span>
                          </span>
                        </button>
                      )}

                      {onManualMatch && bookCount > 0 && (
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setOpen(false);
                            onManualMatch();
                          }}
                          className="group flex w-full items-center gap-2.5 px-3 py-2 text-left transition hover:bg-stone-800/90 focus:bg-stone-800/90 focus:outline-none"
                        >
                          <span
                            aria-hidden="true"
                            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-emerald-500/15 text-emerald-400 ring-1 ring-emerald-500/25"
                          >
                            <CheckCircle2 className="h-3.5 w-3.5" />
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-xs font-medium text-stone-100 transition group-hover:text-amber-200">
                              Manual Match
                            </span>
                            <span className="block truncate text-[11px] text-stone-400">
                              Mark verified or clear match for {bookCount}{' '}
                              {bookCount === 1 ? 'book' : 'books'}
                            </span>
                          </span>
                        </button>
                      )}

                      {onCheckAudible && (
                        <button
                          type="button"
                          role="menuitem"
                          disabled={checkingAudible || !isOnline}
                          title={
                            !isOnline
                              ? 'Reconnect to check providers for missing books and ratings'
                              : audibleChecked
                                ? 'Recheck Audible (and Hardcover audiobooks) for missing books, upcoming releases, and latest ratings'
                                : 'Check Audible (and Hardcover audiobooks) for missing books, upcoming releases, and latest ratings'
                          }
                          onClick={() => {
                            setOpen(false);
                            onCheckAudible();
                          }}
                          className="group flex w-full items-center gap-2.5 px-3 py-2 text-left transition hover:bg-stone-800/90 focus:bg-stone-800/90 focus:outline-none disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-transparent"
                        >
                          <span
                            aria-hidden="true"
                            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-amber-500/15 text-amber-400 ring-1 ring-amber-500/25"
                          >
                            {checkingAudible ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <Search className="h-3.5 w-3.5" />
                            )}
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-xs font-medium text-stone-100 transition group-hover:text-amber-200 group-disabled:text-stone-300">
                              {checkingAudible
                                ? 'Checking Providers…'
                                : audibleChecked
                                  ? 'Recheck Providers'
                                  : 'Check Providers'}
                            </span>
                            <span className="block truncate text-[11px] text-stone-400">
                              {!isOnline
                                ? 'Reconnect to check providers'
                                : 'Find missing books, releases & ratings'}
                            </span>
                          </span>
                        </button>
                      )}

                      {onToggleIgnoreMissing && (
                        <button
                          type="button"
                          role="menuitemcheckbox"
                          aria-checked={ignoreMissingReleased}
                          disabled={togglingIgnoreMissing || !isOnline}
                          title={
                            !isOnline
                              ? 'Reconnect to update series settings'
                              : ignoreMissingReleased
                                ? 'Stop ignoring missing released books for this series'
                                : 'Ignore this series in missing released books lists and filters'
                          }
                          onClick={() => {
                            setOpen(false);
                            onToggleIgnoreMissing();
                          }}
                          className="group flex w-full items-center gap-2.5 px-3 py-2 text-left transition hover:bg-stone-800/90 focus:bg-stone-800/90 focus:outline-none disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-transparent"
                        >
                          <span
                            aria-hidden="true"
                            className={
                              ignoreMissingReleased
                                ? 'flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-amber-500/20 text-amber-300 ring-1 ring-amber-500/40'
                                : 'flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-stone-800/80 text-stone-400 ring-1 ring-stone-700/80 group-hover:text-amber-300'
                            }
                          >
                            {togglingIgnoreMissing ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <EyeOff className="h-3.5 w-3.5" />
                            )}
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-xs font-medium text-stone-100 transition group-hover:text-amber-200 group-disabled:text-stone-300">
                              Ignore Missing Released Books
                            </span>
                            <span className="block truncate text-[11px] text-stone-400">
                              {ignoreMissingReleased
                                ? 'Hidden from missing released books lists & filters'
                                : 'Exclude from missing released books lists & filters'}
                            </span>
                          </span>
                          {ignoreMissingReleased && (
                            <Check
                              className="h-3.5 w-3.5 shrink-0 text-amber-400"
                              aria-hidden="true"
                            />
                          )}
                        </button>
                      )}

                      {((onEmbedMetadata && bookCount > 0) ||
                        (onOrganize && bookCount > 0) ||
                        (onConvert && bookCount > 0) ||
                        hasFolderSection) && (
                        <ToolbarMenuSection
                          label="Files & Audio"
                          first={
                            !showDownloadItem &&
                            !onToggleEdit &&
                            !(onQuickMatch && bookCount > 0) &&
                            !onCheckAudible &&
                            !onToggleIgnoreMissing
                          }
                        />
                      )}

                      {onEmbedMetadata && bookCount > 0 && (
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setOpen(false);
                            onEmbedMetadata();
                          }}
                          className="group flex w-full items-center gap-2.5 px-3 py-2 text-left transition hover:bg-stone-800/90 focus:bg-stone-800/90 focus:outline-none"
                        >
                          <span
                            aria-hidden="true"
                            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-amber-500/15 text-amber-400 ring-1 ring-amber-500/25"
                          >
                            <FileAudio className="h-3.5 w-3.5" />
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-xs font-medium text-stone-100 transition group-hover:text-amber-200">
                              Embed Metadata
                            </span>
                            <span className="block truncate text-[11px] text-stone-400">
                              {bookCount === 1
                                ? 'Write metadata into audio file for 1 book'
                                : `Write metadata into audio files for all ${bookCount} books`}
                            </span>
                          </span>
                        </button>
                      )}

                      {onOrganize && bookCount > 0 && (
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setOpen(false);
                            onOrganize();
                          }}
                          className="group flex w-full items-center gap-2.5 px-3 py-2 text-left transition hover:bg-stone-800/90 focus:bg-stone-800/90 focus:outline-none"
                        >
                          <span
                            aria-hidden="true"
                            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-amber-500/15 text-amber-400 ring-1 ring-amber-500/25"
                          >
                            <FolderSync className="h-3.5 w-3.5" />
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-xs font-medium text-stone-100 transition group-hover:text-amber-200">
                              Organize Series
                            </span>
                            <span className="block truncate text-[11px] text-stone-400">
                              Rename &amp; organize files on disk
                            </span>
                          </span>
                        </button>
                      )}

                      {onConvert && bookCount > 0 && (
                        <button
                          type="button"
                          role="menuitem"
                          disabled={!isOnline}
                          onClick={() => {
                            setOpen(false);
                            onConvert();
                          }}
                          className="group flex w-full items-center gap-2.5 px-3 py-2 text-left transition hover:bg-stone-800/90 focus:bg-stone-800/90 focus:outline-none disabled:cursor-not-allowed disabled:opacity-40"
                        >
                          <span
                            aria-hidden="true"
                            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-amber-500/15 text-amber-400 ring-1 ring-amber-500/25"
                          >
                            <ArrowRightLeft className="h-3.5 w-3.5" />
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-xs font-medium text-stone-100 transition group-hover:text-amber-200">
                              Merge / Convert Audio
                            </span>
                            <span className="block truncate text-[11px] text-stone-400">
                              {bookCount === 1
                                ? 'Convert or merge audio for 1 book'
                                : `Convert or merge audio for all ${bookCount} books`}
                            </span>
                          </span>
                        </button>
                      )}

                      {commonFolder ? (
                        protocolHandlerEnabled ? (
                          <div className="flex items-center gap-1 pr-2">
                            <button
                              type="button"
                              role="menuitem"
                              title={commonFolder.clientPath}
                              onClick={() => {
                                setOpen(false);
                                onOpenFolder(commonFolder.protocolUri);
                              }}
                              className="group flex min-w-0 flex-1 items-center gap-2.5 px-3 py-2 text-left transition hover:bg-stone-800/90 focus:bg-stone-800/90 focus:outline-none"
                            >
                              <span
                                aria-hidden="true"
                                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg theme-accent-2-pill"
                              >
                                <FolderOpen className="h-3.5 w-3.5" />
                              </span>
                              <span className="min-w-0 flex-1">
                                <span className="block truncate text-xs font-medium text-stone-100 transition group-hover:text-amber-200">
                                  Open Folder
                                </span>
                                <span className="block truncate font-mono text-[11px] text-stone-400">
                                  {commonFolder.clientPath}
                                </span>
                              </span>
                            </button>
                            <button
                              type="button"
                              onClick={() => onCopyFolderPath(commonFolder.clientPath)}
                              title={
                                copiedFolderPath === commonFolder.clientPath
                                  ? 'Copied path!'
                                  : `Copy client folder path: ${commonFolder.clientPath}`
                              }
                              aria-label="Copy series client folder path"
                              className="shrink-0 rounded-lg p-1.5 text-stone-400 transition hover:bg-stone-800 hover:text-stone-100"
                            >
                              {copiedFolderPath === commonFolder.clientPath ? (
                                <Check className="h-3.5 w-3.5 text-emerald-400" />
                              ) : (
                                <Copy className="h-3.5 w-3.5" />
                              )}
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            role="menuitem"
                            title={commonFolder.clientPath}
                            onClick={() => onCopyFolderPath(commonFolder.clientPath)}
                            className="group flex w-full items-center gap-2.5 px-3 py-2 text-left transition hover:bg-stone-800/90 focus:bg-stone-800/90 focus:outline-none"
                          >
                            <span
                              aria-hidden="true"
                              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg theme-accent-2-pill"
                            >
                              {copiedFolderPath === commonFolder.clientPath ? (
                                <Check className="h-3.5 w-3.5 text-emerald-400" />
                              ) : (
                                <Copy className="h-3.5 w-3.5" />
                              )}
                            </span>
                            <span className="min-w-0 flex-1">
                              <span
                                className={`block truncate text-xs font-medium transition ${
                                  copiedFolderPath === commonFolder.clientPath
                                    ? 'text-emerald-300'
                                    : 'text-stone-100 group-hover:text-amber-200'
                                }`}
                              >
                                {copiedFolderPath === commonFolder.clientPath
                                  ? 'Copied Path'
                                  : 'Copy Folder Path'}
                              </span>
                              <span className="block truncate font-mono text-[11px] text-stone-400">
                                {commonFolder.clientPath}
                              </span>
                            </span>
                          </button>
                        )
                      ) : distinctFolders.length > 0 ? (
                        <div className="px-1.5 py-1">
                          <p className="px-2 py-1 text-[11px] font-medium text-stone-400">
                            Folders ({distinctFolders.length})
                          </p>
                          <div className="max-h-48 space-y-0.5 overflow-y-auto">
                            {distinctFolders.map(({ target, bookCount: folderBookCount }) => (
                              <div
                                key={target.clientPath}
                                className="flex items-stretch rounded-lg transition hover:bg-stone-800/90"
                              >
                                <button
                                  type="button"
                                  role="menuitem"
                                  onClick={() => {
                                    if (protocolHandlerEnabled) {
                                      onOpenFolder(target.protocolUri);
                                      setOpen(false);
                                    } else {
                                      onCopyFolderPath(target.clientPath);
                                    }
                                  }}
                                  title={
                                    protocolHandlerEnabled
                                      ? `Open in Explorer: ${target.clientPath}`
                                      : `Copy path: ${target.clientPath}`
                                  }
                                  className="flex min-w-0 flex-1 cursor-pointer items-start gap-2 py-1.5 pl-2 pr-1 text-left focus:outline-none"
                                >
                                  <FolderOpen className="mt-0.5 h-3.5 w-3.5 shrink-0 theme-accent-2-text" />
                                  <div className="min-w-0 flex-1">
                                    <p className="truncate font-mono text-[11px] text-stone-200">
                                      {target.clientPath}
                                    </p>
                                    <p className="text-[10px] text-stone-500">
                                      {folderBookCount} {folderBookCount === 1 ? 'book' : 'books'}
                                    </p>
                                  </div>
                                </button>
                                <div className="flex shrink-0 items-center py-1.5 pr-2">
                                  <button
                                    type="button"
                                    onClick={() => onCopyFolderPath(target.clientPath)}
                                    title={`Copy path: ${target.clientPath}`}
                                    aria-label={`Copy ${target.clientPath}`}
                                    className="shrink-0 rounded-md p-1.5 text-stone-400 transition hover:bg-stone-700/70 hover:text-stone-100"
                                  >
                                    {copiedFolderPath === target.clientPath ? (
                                      <Check className="h-3.5 w-3.5 text-emerald-400" />
                                    ) : (
                                      <Copy className="h-3.5 w-3.5" />
                                    )}
                                  </button>
                                </div>
                              </div>
                            ))}
                          </div>
                          {onOpenClientFolderSetup && (
                            <div className="mt-1 border-t border-stone-800/80 pt-1">
                              <button
                                type="button"
                                role="menuitem"
                                onClick={() => {
                                  setOpen(false);
                                  onOpenClientFolderSetup();
                                }}
                                className="flex w-full items-center gap-1.5 rounded-lg px-2 py-1.5 text-[11px] font-medium text-stone-400 transition hover:bg-stone-800/90 hover:text-amber-300 focus:outline-none"
                              >
                                <Monitor className="h-3 w-3" />
                                Client Folder Setup
                              </button>
                            </div>
                          )}
                        </div>
                      ) : null}

                      {onDelete && (
                        <>
                          <ToolbarMenuSection label="Danger Zone" danger />
                          <button
                            type="button"
                            role="menuitem"
                            disabled={!isOnline}
                            title={
                              !isOnline
                                ? 'Reconnect to delete this series'
                                : bookCount > 0
                                  ? `Delete "${seriesName}" (${bookCount} ${bookCount === 1 ? 'book' : 'books'}) via Recycle Bin or permanently`
                                  : `Delete empty series "${seriesName}"`
                            }
                            onClick={() => {
                              setOpen(false);
                              onDelete();
                            }}
                            className="group flex w-full items-center gap-2.5 px-3 py-2 text-left transition hover:bg-rose-500/10 focus:bg-rose-500/10 focus:outline-none disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-transparent"
                          >
                            <span
                              aria-hidden="true"
                              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-rose-500/15 text-rose-400 ring-1 ring-rose-500/25"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </span>
                            <span className="min-w-0 flex-1">
                              <span className="block truncate text-xs font-medium text-rose-300 transition group-hover:text-rose-200 group-disabled:text-stone-400">
                                Delete Series
                              </span>
                              <span className="block truncate text-[11px] text-stone-400">
                                {!isOnline
                                  ? 'Reconnect to delete series'
                                  : bookCount > 0
                                    ? `Move ${bookCount === 1 ? '1 book' : `all ${bookCount} books`} to Recycle Bin or delete`
                                    : 'Remove empty series from database'}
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
