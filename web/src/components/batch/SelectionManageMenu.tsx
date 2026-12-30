import {
  ArrowRightLeft,
  CheckCircle2,
  ChevronDown,
  Download,
  FileAudio,
  FolderSync,
  Loader2,
  Pencil,
  RefreshCw,
  RotateCcw,
  Settings2,
  Sparkles,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { SeriesDownloadSummary } from '../../lib/series-downloads';
import { Menu } from '@base-ui/react/menu';
import { getFloatingViewportPadding, handleMenuItemsKeyDown } from '../../lib/floating-viewport';
import { hasOfflineDownloadAction } from '../library/OfflineDownloadMenuItem';
import { ScrollableMenuArea } from '../ui/ScrollableMenuArea';
import { ToolbarMenuSection } from '../ui/ToolbarMenu';

export interface SelectionBatchActions {
  selectedCount: number;
  visibleCount: number;
  allVisibleSelected: boolean;
  allSelectedFinished: boolean;
  anySelectedHasProgress: boolean;
  isAdmin: boolean;
  canDownload?: boolean;
  isOnline?: boolean;
  offlineDownloadSummary?: SeriesDownloadSummary | null;
  busyAction: string | null;
  onSelectAllVisible: () => void;
  onClearSelection: () => void;
  onMarkFinished: () => void;
  onResetProgress: () => void;
  onOpenBatchEdit: () => void;
  onOpenBatchDelete: () => void;
  onOpenQuickMatch: () => void;
  onOpenManualMatch?: () => void;
  onRefreshRatings?: () => void;
  refreshRatingsLabel?: string;
  refreshRatingsTitle?: string;
  onOpenOrganize: () => void;
  onOpenConvert?: () => void;
  onQuickEmbed?: () => void;
  onRescan: () => void;
  onDownload: () => void;
  onOpenOfflineDownload?: () => void;
  onCancelOfflineDownloads?: () => void;
}

export interface SelectionManageMenuProps {
  actions: SelectionBatchActions;
  size?: 'sm' | 'md';
  /** Collapse label & chevron to icon+count badge below sm (default true when size="sm"). */
  iconOnlyOnMobile?: boolean;
}

export function SelectionManageMenu({
  actions,
  size = 'md',
  iconOnlyOnMobile = size === 'sm',
}: SelectionManageMenuProps) {
  const {
    selectedCount,
    visibleCount,
    allVisibleSelected,
    allSelectedFinished,
    anySelectedHasProgress,
    isAdmin,
    canDownload = true,
    isOnline = true,
    offlineDownloadSummary = null,
    busyAction,
    onSelectAllVisible,
    onClearSelection,
    onMarkFinished,
    onResetProgress,
    onOpenBatchEdit,
    onOpenBatchDelete,
    onOpenQuickMatch,
    onOpenManualMatch,
    onRefreshRatings,
    refreshRatingsLabel,
    refreshRatingsTitle,
    onOpenOrganize,
    onOpenConvert,
    onQuickEmbed,
    onRescan,
    onDownload,
    onOpenOfflineDownload,
    onCancelOfflineDownloads,
  } = actions;

  const [open, setOpen] = useState(false);
  const popupRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (selectedCount === 0) {
      setOpen(false);
    }
  }, [selectedCount]);

  if (selectedCount === 0) {
    return null;
  }

  const busy = busyAction !== null;
  const itemLabel = selectedCount === 1 ? '1 selected item' : `${selectedCount} selected items`;
  const showOfflineDownload =
    Boolean(onOpenOfflineDownload && onCancelOfflineDownloads) &&
    hasOfflineDownloadAction(offlineDownloadSummary, selectedCount, canDownload);
  const showDownloadsSection = showOfflineDownload || canDownload;

  const collapseOnMobile = size === 'sm' && iconOnlyOnMobile;
  const triggerSizeClass =
    size === 'sm'
      ? collapseOnMobile
        ? 'h-9 px-2.5 sm:px-3'
        : 'h-9 px-2.5 sm:px-3'
      : 'h-10 px-3.5';
  const iconSizeClass = size === 'sm' ? 'h-4 w-4 sm:h-3.5 sm:w-3.5' : 'h-4 w-4';

  const runAction = (fn: () => void) => {
    setOpen(false);
    fn();
  };

  return (
    <div className="relative shrink-0">
      <Menu.Root open={open} onOpenChange={setOpen} modal={false}>
        <Menu.Trigger
          aria-label={`Manage ${itemLabel}`}
          title={`Manage ${itemLabel}`}
          className={`inline-flex shrink-0 cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-amber-500/40 bg-amber-500/15 text-xs font-medium text-amber-200 transition hover:bg-amber-500/25 ${triggerSizeClass}`}
        >
          {busy ? (
            <Loader2 className={`${iconSizeClass} shrink-0 animate-spin text-amber-400`} />
          ) : (
            <Settings2 className={`${iconSizeClass} shrink-0 text-amber-300`} />
          )}
          {collapseOnMobile ? (
            <>
              <span className="rounded-full bg-amber-500 px-1.5 py-0.2 text-[10px] font-semibold text-stone-950 sm:hidden">
                {selectedCount}
              </span>
              <span className="hidden sm:inline">Manage ({selectedCount})</span>
            </>
          ) : (
            <span>Manage ({selectedCount})</span>
          )}
          <ChevronDown
            className={`${collapseOnMobile ? 'hidden sm:inline ' : ''}h-3.5 w-3.5 shrink-0 text-amber-300/80 transition-transform ${
              open ? 'rotate-180 text-amber-300' : ''
            }`}
          />
        </Menu.Trigger>

        {open && (
          <Menu.Portal>
            <Menu.Positioner
              side="bottom"
              align="end"
              sideOffset={8}
              collisionPadding={getFloatingViewportPadding(8)}
              className="z-[64]"
            >
              <Menu.Popup
                ref={popupRef}
                onKeyDown={(e) => handleMenuItemsKeyDown(e, popupRef.current)}
                className="animate-popover-in flex max-h-[var(--available-height)] w-60 max-w-[90vw] flex-col overflow-hidden rounded-xl border border-stone-700/80 bg-stone-900/95 theme-popover-shadow backdrop-blur-xl outline-none"
              >
                <ScrollableMenuArea className="py-1.5">
                  <Menu.List aria-label={`Manage ${itemLabel}`} className="outline-none">
                    <div className="flex items-center justify-between gap-2 border-b border-stone-800 px-3.5 py-2">
                      <span className="text-[11px] font-semibold uppercase tracking-wide text-amber-300/90">
                        {itemLabel}
                      </span>
                      <div className="flex items-center gap-1">
                        {visibleCount > 0 && (
                          <button
                            type="button"
                            onClick={() => {
                              if (allVisibleSelected) {
                                setOpen(false);
                                onClearSelection();
                              } else {
                                onSelectAllVisible();
                              }
                            }}
                            className="rounded-md border border-stone-700/80 bg-stone-800/80 px-1.5 py-0.5 text-[10px] font-medium text-stone-300 transition hover:border-amber-500/40 hover:text-amber-300"
                          >
                            {allVisibleSelected ? 'Deselect all' : `All (${visibleCount})`}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            setOpen(false);
                            onClearSelection();
                          }}
                          title="Clear selection"
                          aria-label="Clear selection"
                          className="rounded-md p-0.5 text-stone-400 transition hover:bg-stone-800 hover:text-stone-100"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>

                    {showDownloadsSection && (
                      <>
                        <ToolbarMenuSection label="Downloads" first />
                        {showOfflineDownload &&
                          offlineDownloadSummary &&
                          onOpenOfflineDownload &&
                          onCancelOfflineDownloads &&
                          (offlineDownloadSummary.isDownloading ? (
                            <button
                              type="button"
                              role="menuitem"
                              onClick={() => runAction(onCancelOfflineDownloads)}
                              title="Cancel offline downloads for selected books"
                              className="flex w-full items-center gap-2.5 px-3.5 py-2 text-left text-xs font-medium text-amber-200 transition hover:bg-amber-500/10"
                            >
                              <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-amber-400" />
                              <span className="min-w-0 flex-1 truncate">
                                Downloading ({offlineDownloadSummary.activeCompletedCount}/
                                {offlineDownloadSummary.activeTotalCount} ·{' '}
                                {offlineDownloadSummary.activePercent}%)
                              </span>
                              <X className="h-3 w-3 shrink-0 text-stone-400" />
                            </button>
                          ) : offlineDownloadSummary.allDownloaded ? (
                            <button
                              type="button"
                              role="menuitem"
                              onClick={() => runAction(onOpenOfflineDownload)}
                              title="All selected books downloaded on this device — manage or remove"
                              className="flex w-full items-center gap-2.5 px-3.5 py-2 text-left text-xs font-medium text-emerald-300 transition hover:bg-stone-800 hover:text-emerald-200"
                            >
                              <Download className="theme-accent-2-text h-3.5 w-3.5 shrink-0" />
                              <span className="truncate">
                                Offline Downloaded ({offlineDownloadSummary.downloadedBooks.length}/
                                {offlineDownloadSummary.availableBooks.length})
                              </span>
                            </button>
                          ) : (
                            <button
                              type="button"
                              role="menuitem"
                              disabled={
                                busy ||
                                !isOnline ||
                                offlineDownloadSummary.availableBooks.length === 0
                              }
                              onClick={() => runAction(onOpenOfflineDownload)}
                              title={
                                !isOnline
                                  ? 'Reconnect to download selected books for offline play'
                                  : 'Download selected books for offline playback in the app'
                              }
                              className="flex w-full items-center gap-2.5 px-3.5 py-2 text-left text-xs font-medium text-stone-200 transition hover:bg-stone-800 hover:text-amber-300 disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-stone-200"
                            >
                              <Download className="theme-accent-2-text h-3.5 w-3.5 shrink-0" />
                              <span className="truncate">
                                {offlineDownloadSummary.downloadedBooks.length > 0
                                  ? `Download Offline (${offlineDownloadSummary.downloadedBooks.length}/${offlineDownloadSummary.availableBooks.length})`
                                  : 'Download Offline'}
                              </span>
                            </button>
                          ))}
                        {canDownload && (
                          <button
                            type="button"
                            role="menuitem"
                            disabled={busy}
                            onClick={() => runAction(onDownload)}
                            className="flex w-full items-center gap-2.5 px-3.5 py-2 text-left text-xs font-medium text-stone-200 transition hover:bg-stone-800 hover:text-amber-300 disabled:cursor-not-allowed disabled:opacity-40"
                          >
                            <Download className="h-3.5 w-3.5 shrink-0 text-stone-400" />
                            <span>Download (.zip)</span>
                          </button>
                        )}
                      </>
                    )}

                    <ToolbarMenuSection label="Progress" first={!showDownloadsSection} />
                    <button
                      type="button"
                      role="menuitem"
                      disabled={busy || allSelectedFinished}
                      onClick={() => runAction(onMarkFinished)}
                      title={
                        allSelectedFinished
                          ? 'All selected items are already finished'
                          : 'Mark selected as finished'
                      }
                      className="flex w-full items-center gap-2.5 px-3.5 py-2 text-left text-xs font-medium text-stone-200 transition hover:bg-stone-800 hover:text-emerald-300 disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-stone-200"
                    >
                      {busyAction === 'mark-finished' ? (
                        <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-emerald-400" />
                      ) : (
                        <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                      )}
                      <span>Mark Finished</span>
                    </button>

                    <button
                      type="button"
                      role="menuitem"
                      disabled={busy || !anySelectedHasProgress}
                      onClick={() => runAction(onResetProgress)}
                      title={
                        anySelectedHasProgress
                          ? 'Reset listening progress to unlistened (0:00)'
                          : 'Selected items have no progress to reset'
                      }
                      className="flex w-full items-center gap-2.5 px-3.5 py-2 text-left text-xs font-medium text-stone-200 transition hover:bg-stone-800 hover:text-amber-300 disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-stone-200"
                    >
                      {busyAction === 'reset-progress' ? (
                        <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-amber-400" />
                      ) : (
                        <RotateCcw className="h-3.5 w-3.5 shrink-0 text-stone-400" />
                      )}
                      <span>Reset Progress</span>
                    </button>

                    {isAdmin && (
                      <>
                        <ToolbarMenuSection label="Metadata & Matching" />

                        <button
                          type="button"
                          role="menuitem"
                          disabled={busy}
                          onClick={() => runAction(onOpenBatchEdit)}
                          className="flex w-full items-center gap-2.5 px-3.5 py-2 text-left text-xs font-medium text-stone-200 transition hover:bg-stone-800 hover:text-amber-300 disabled:cursor-not-allowed disabled:opacity-40"
                        >
                          <Pencil className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                          <span>Edit Metadata</span>
                        </button>

                        <button
                          type="button"
                          role="menuitem"
                          disabled={busy}
                          onClick={() => runAction(onOpenQuickMatch)}
                          className="flex w-full items-center gap-2.5 px-3.5 py-2 text-left text-xs font-medium text-stone-200 transition hover:bg-stone-800 hover:text-amber-300 disabled:cursor-not-allowed disabled:opacity-40"
                        >
                          <Sparkles className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                          <span>Quick Match</span>
                        </button>

                        {onOpenManualMatch && (
                          <button
                            type="button"
                            role="menuitem"
                            disabled={busy}
                            onClick={() => runAction(onOpenManualMatch)}
                            className="flex w-full items-center gap-2.5 px-3.5 py-2 text-left text-xs font-medium text-stone-200 transition hover:bg-stone-800 hover:text-amber-300 disabled:cursor-not-allowed disabled:opacity-40"
                          >
                            <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                            <span>Manual Match</span>
                          </button>
                        )}

                        {onRefreshRatings && (
                          <button
                            type="button"
                            role="menuitem"
                            disabled={busy}
                            title={
                              refreshRatingsTitle ??
                              'Pull latest ratings from Audible or fallback providers'
                            }
                            onClick={() => runAction(onRefreshRatings)}
                            className="flex w-full items-center gap-2.5 px-3.5 py-2 text-left text-xs font-medium text-stone-200 transition hover:bg-stone-800 hover:text-amber-300 disabled:cursor-not-allowed disabled:opacity-40"
                          >
                            <Star className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                            <span>{refreshRatingsLabel ?? 'Refresh Ratings'}</span>
                          </button>
                        )}

                        <ToolbarMenuSection label="Files & Audio" />

                        {onQuickEmbed && (
                          <button
                            type="button"
                            role="menuitem"
                            disabled={busy}
                            onClick={() => runAction(onQuickEmbed)}
                            className="flex w-full items-center gap-2.5 px-3.5 py-2 text-left text-xs font-medium text-stone-200 transition hover:bg-stone-800 hover:text-amber-300 disabled:cursor-not-allowed disabled:opacity-40"
                          >
                            <FileAudio className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                            <span>Quick Embed Metadata</span>
                          </button>
                        )}

                        <button
                          type="button"
                          role="menuitem"
                          disabled={busy}
                          onClick={() => runAction(onOpenOrganize)}
                          className="flex w-full items-center gap-2.5 px-3.5 py-2 text-left text-xs font-medium text-stone-200 transition hover:bg-stone-800 hover:text-amber-300 disabled:cursor-not-allowed disabled:opacity-40"
                        >
                          <FolderSync className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                          <span>Organize Files</span>
                        </button>

                        {onOpenConvert && (
                          <button
                            type="button"
                            role="menuitem"
                            disabled={busy || !isOnline}
                            onClick={() => runAction(onOpenConvert)}
                            className="flex w-full items-center gap-2.5 px-3.5 py-2 text-left text-xs font-medium text-stone-200 transition hover:bg-stone-800 hover:text-amber-300 disabled:cursor-not-allowed disabled:opacity-40"
                          >
                            <ArrowRightLeft className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                            <span>Merge / Convert Audio</span>
                          </button>
                        )}

                        <button
                          type="button"
                          role="menuitem"
                          disabled={busy}
                          onClick={() => runAction(onRescan)}
                          className="flex w-full items-center gap-2.5 px-3.5 py-2 text-left text-xs font-medium text-stone-200 transition hover:bg-stone-800 hover:text-amber-300 disabled:cursor-not-allowed disabled:opacity-40"
                        >
                          <RefreshCw className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                          <span>Re-Scan</span>
                        </button>

                        <ToolbarMenuSection label="Danger Zone" danger />
                        <button
                          type="button"
                          role="menuitem"
                          disabled={busy}
                          onClick={() => runAction(onOpenBatchDelete)}
                          className="flex w-full items-center gap-2.5 px-3.5 py-2 text-left text-xs font-medium text-rose-300 transition hover:bg-rose-950/50 hover:text-rose-200 disabled:cursor-not-allowed disabled:opacity-40"
                        >
                          <Trash2 className="h-3.5 w-3.5 shrink-0 text-rose-400" />
                          <span>Delete Selected</span>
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
  );
}
