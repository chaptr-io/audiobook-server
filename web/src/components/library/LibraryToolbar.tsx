import {
  BookDashed,
  CalendarRange,
  FolderSync,
  Layers,
  Loader2,
  Pencil,
  RefreshCw,
  Search,
  Sparkles,
  UserRound,
  X,
} from 'lucide-react';
import { type ReactNode, useCallback, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../lib/api';
import { stepCardSize } from '../../lib/card-size';
import { readStoredAudibleRegion } from '../../lib/external-links';
import { formatBytes, formatDuration } from '../../lib/format';
import { formatLibraryHeaderCount, type LibraryDisplayEntry } from '../../lib/library-display';
import type { LibraryStatusFilter } from '../../lib/library-filters';
import type { libraryPaths } from '../../lib/library-routes';
import type { SeriesDownloadSummary } from '../../lib/series-downloads';
import type { LibrarySort, SortDirection } from '../../lib/sort';
import type { BatchJob } from '../../types/api';
import { type SelectionBatchActions, SelectionManageMenu } from '../batch/SelectionManageMenu';
import { SortDropdown, type SortDropdownOption } from '../ui/SortDropdown';
import { StickyToolbar } from '../ui/StickyToolbar';
import { ToolbarDisplaySection } from '../ui/ToolbarDisplaySection';
import { ToolbarMenu, ToolbarMenuSection } from '../ui/ToolbarMenu';
import { type CheckAudibleScope, CheckAudibleScopeModal } from './CheckAudibleScopeModal';
import {
  type FilterOptionCount,
  LIBRARY_FILE_METADATA_LABELS,
  LIBRARY_ISSUE_LABELS,
  LIBRARY_MATCH_LABELS,
  LIBRARY_ORGANIZATION_LABELS,
  LIBRARY_TYPE_LABELS,
  type LibraryFileMetadataFilter,
  LibraryFilterPopover,
  type LibraryIssueFilter,
  type LibraryMatchFilter,
  type LibraryOrganizationFilter,
  type LibraryTypeFilter,
} from './LibraryFilterPopover';
import {
  DownloadZipMenuItem,
  hasOfflineDownloadAction,
  OfflineDownloadMenuItem,
} from './OfflineDownloadMenuItem';

export interface AuthorMissingActions {
  checking: boolean;
  checkedAt: string | null;
  missingCount: number;
  upcomingCount?: number;
  showMissing: boolean;
  onCheckAudible: () => void;
  onToggleShowMissing: () => void;
  editing?: boolean;
  onToggleEdit?: () => void;
  matching?: boolean;
  onToggleMatch?: () => void;
  downloadSummary?: SeriesDownloadSummary | null;
  canDownload?: boolean;
  onOpenDownloadModal?: () => void;
  onCancelDownloads?: () => void;
}

export interface CustomManageMenuConfig {
  label?: string;
  ariaLabel?: string;
  title?: string;
  busy?: boolean;
  active?: boolean;
  renderItems: (closeMenu: () => void) => ReactNode;
}

interface LibraryToolbarProps {
  heading: string;
  headerLeading?: ReactNode;
  headerTitleSuffix?: ReactNode;
  libraryId: string | null;
  libraryName?: string | null;
  paths: ReturnType<typeof libraryPaths>;
  isAdmin: boolean;
  isOnline: boolean;
  totalBookCount: number;
  seriesCount: number;
  // View controls
  viewMode: 'grid' | 'list';
  onViewModeChange: (mode: 'grid' | 'list') => void;
  cardSizePx: number;
  canShrink: boolean;
  canGrow: boolean;
  onCardSizeChange: (nextSize: number) => void;
  groupSeries: boolean;
  hasCollapsibleSeries: boolean;
  onToggleGroupSeries: () => void;
  // Header counts
  isShowingMissingBooks: boolean;
  filteredMissingCount: number;
  groupedMissingSeriesCount?: number;
  activeMissingPoolCount: number;
  displayEntries: LibraryDisplayEntry[];
  filteredBookCount: number;
  isFiltered: boolean;
  totalVisibleDurationSec: number;
  totalVisibleSizeBytes: number;
  // Manage menu
  selectionBatchActions?: SelectionBatchActions;
  onBatchJobStarted?: (job: BatchJob) => void;
  customManageMenu?: CustomManageMenuConfig;
  authorMissingActions?: AuthorMissingActions;
  // Filter state & options
  hideAuthorFilter: boolean;
  hideNarratorFilter: boolean;
  hasSecondaryFilters: boolean;
  selectedType: LibraryTypeFilter;
  selectedAuthor: string;
  selectedAuthorId: string | null;
  selectedGenre: string;
  selectedTag: string;
  selectedNarrator: string;
  selectedMatch: LibraryMatchFilter;
  selectedOrganization: LibraryOrganizationFilter;
  selectedFileMetadata: LibraryFileMetadataFilter;
  selectedIssue: LibraryIssueFilter;
  statusFilter: LibraryStatusFilter;
  statusPills: Array<{ key: LibraryStatusFilter; label: string; count: number }>;
  typeOptions: Array<{ value: Exclude<LibraryTypeFilter, 'all'>; label: string; count: number }>;
  authorOptions: FilterOptionCount[];
  genreOptions: FilterOptionCount[];
  tagOptions: FilterOptionCount[];
  narratorOptions: FilterOptionCount[];
  matchOptions: Array<{ value: Exclude<LibraryMatchFilter, ''>; label: string; count: number }>;
  organizationOptions: Array<{
    value: Exclude<LibraryOrganizationFilter, ''>;
    label: string;
    count: number;
  }>;
  matchedUnorganizedCount: number;
  fileMetadataOptions: Array<{
    value: Exclude<LibraryFileMetadataFilter, ''>;
    label: string;
    count: number;
  }>;
  uncheckedFileMetadataCount: number;
  issueOptions: Array<{ value: Exclude<LibraryIssueFilter, ''>; label: string; count: number }>;
  isCheckingFileMetadata: boolean;
  onCheckFileMetadata?: (onlyUnchecked: boolean) => void;
  onUpdateQueryParam: (key: string, value: string | null) => void;
  onUpdateQueryParams: (updates: Record<string, string | null>) => void;
  onApplyExclusiveManageFilters: (updates: Record<string, string>) => void;
  onClearSecondaryFilters: () => void;
  // Sort state
  sortOptions: SortDropdownOption<LibrarySort>[];
  sort: LibrarySort;
  sortDir: SortDirection;
  onSortChange: (nextSort: LibrarySort, nextDir: SortDirection) => void;
}

export function LibraryToolbar({
  heading,
  headerLeading,
  headerTitleSuffix,
  libraryId,
  libraryName = null,
  paths,
  isAdmin,
  isOnline,
  totalBookCount,
  seriesCount,
  viewMode,
  onViewModeChange,
  cardSizePx,
  canShrink,
  canGrow,
  onCardSizeChange,
  groupSeries,
  hasCollapsibleSeries,
  onToggleGroupSeries,
  isShowingMissingBooks,
  filteredMissingCount,
  groupedMissingSeriesCount,
  activeMissingPoolCount,
  displayEntries,
  filteredBookCount,
  isFiltered,
  totalVisibleDurationSec,
  totalVisibleSizeBytes,
  selectionBatchActions,
  customManageMenu,
  authorMissingActions,
  hideAuthorFilter,
  hideNarratorFilter,
  hasSecondaryFilters,
  selectedType,
  selectedAuthor,
  selectedAuthorId,
  selectedGenre,
  selectedTag,
  selectedNarrator,
  selectedMatch,
  selectedOrganization,
  selectedFileMetadata,
  selectedIssue,
  statusFilter,
  statusPills,
  typeOptions,
  authorOptions,
  genreOptions,
  tagOptions,
  narratorOptions,
  matchOptions,
  organizationOptions,
  matchedUnorganizedCount,
  fileMetadataOptions,
  uncheckedFileMetadataCount,
  issueOptions,
  isCheckingFileMetadata,
  onCheckFileMetadata,
  onUpdateQueryParam,
  onUpdateQueryParams,
  onApplyExclusiveManageFilters,
  onClearSecondaryFilters,
  sortOptions,
  sort,
  sortDir,
  onSortChange,
  onBatchJobStarted,
}: LibraryToolbarProps) {
  const [startingAudibleCheck, setStartingAudibleCheck] = useState(false);
  const [audibleScopeModalOpen, setAudibleScopeModalOpen] = useState(false);
  const [manageMenuOpen, setManageMenuOpen] = useState(false);

  const handleStartCheckSeriesAudible = useCallback(
    async (scope: CheckAudibleScope) => {
      if (!isAdmin || !isOnline || startingAudibleCheck) return;
      setStartingAudibleCheck(true);
      try {
        const job = await api.startCheckSeriesAudible({
          region: readStoredAudibleRegion(),
          libraryId: scope === 'current' ? (libraryId ?? undefined) : undefined,
        });
        setAudibleScopeModalOpen(false);
        onBatchJobStarted?.(job);
      } catch (err) {
        setAudibleScopeModalOpen(false);
        const nowIso = new Date().toISOString();
        onBatchJobStarted?.({
          jobId: `client-check-series-err-${Date.now()}`,
          kind: 'check_series_audible',
          status: 'failed',
          totalBooks: 0,
          completedBooks: 0,
          succeededCount: 0,
          skippedCount: 0,
          failedCount: 1,
          currentBookId: null,
          currentBookTitle: null,
          percent: 0,
          startedAt: nowIso,
          finishedAt: nowIso,
          results: [],
          error: err instanceof Error ? err.message : 'Failed to start Audible series check',
        });
      } finally {
        setStartingAudibleCheck(false);
      }
    },
    [isAdmin, isOnline, startingAudibleCheck, libraryId, onBatchJobStarted]
  );

  return (
    <>
      <StickyToolbar
        singleRow
        left={
          <>
            {headerLeading}
            <h1 className="truncate text-lg font-bold text-stone-100">{heading}</h1>
            {headerTitleSuffix}
          </>
        }
        controls={
          <>
            {/* Manage dropdown: switches to batch selection actions when items are selected */}
            {selectionBatchActions && selectionBatchActions.selectedCount > 0 ? (
              <SelectionManageMenu actions={selectionBatchActions} size="sm" />
            ) : (
              <ToolbarMenu
                open={manageMenuOpen}
                onOpenChange={setManageMenuOpen}
                label={
                  customManageMenu?.label ??
                  (startingAudibleCheck || authorMissingActions?.checking
                    ? 'Checking…'
                    : authorMissingActions?.downloadSummary?.isDownloading
                      ? `Downloading ${authorMissingActions.downloadSummary.activePercent}%`
                      : 'Manage')
                }
                ariaLabel={
                  customManageMenu?.ariaLabel ??
                  (startingAudibleCheck || authorMissingActions?.checking
                    ? 'Checking Audible'
                    : authorMissingActions?.downloadSummary?.isDownloading
                      ? 'Downloading'
                      : 'Manage')
                }
                title={customManageMenu?.title ?? 'Manage & View Options'}
                busy={Boolean(
                  customManageMenu?.busy ||
                    startingAudibleCheck ||
                    authorMissingActions?.checking ||
                    authorMissingActions?.downloadSummary?.isDownloading
                )}
                active={Boolean(customManageMenu?.active)}
              >
                <ToolbarDisplaySection
                  viewMode={viewMode}
                  onViewModeChange={onViewModeChange}
                  cardSizePx={cardSizePx}
                  canShrink={canShrink}
                  canGrow={canGrow}
                  onShrink={() => onCardSizeChange(stepCardSize(cardSizePx, -1))}
                  onGrow={() => onCardSizeChange(stepCardSize(cardSizePx, 1))}
                  itemLabel="book"
                />
                {(isShowingMissingBooks
                  ? filteredMissingCount > 0
                  : hasCollapsibleSeries || selectedType === 'series') && (
                  <button
                    type="button"
                    role="menuitemcheckbox"
                    aria-checked={groupSeries}
                    onClick={onToggleGroupSeries}
                    className="group flex w-full items-center gap-2.5 px-3 py-2 text-left transition hover:bg-stone-800/90 focus:bg-stone-800/90 focus:outline-none"
                  >
                    <span
                      aria-hidden="true"
                      className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ring-1 ${
                        groupSeries
                          ? 'bg-amber-500/20 text-amber-300 ring-amber-500/40'
                          : 'bg-stone-800/80 text-stone-400 ring-stone-700/80'
                      }`}
                    >
                      <Layers className="h-3.5 w-3.5" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-xs font-medium text-stone-100 transition group-hover:text-amber-200">
                        Group Series
                      </span>
                      <span className="block truncate text-[11px] text-stone-400">
                        {groupSeries ? 'Series are grouped together' : 'Showing individual books'}
                      </span>
                    </span>
                    <span
                      className={`shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-semibold ${
                        groupSeries
                          ? 'bg-amber-500/15 text-amber-300 ring-1 ring-amber-500/30'
                          : 'bg-stone-800 text-stone-400'
                      }`}
                    >
                      {groupSeries ? 'On' : 'Off'}
                    </span>
                  </button>
                )}

                {customManageMenu ? (
                  customManageMenu.renderItems(() => setManageMenuOpen(false))
                ) : (
                  <>
                    {authorMissingActions && (
                      <>
                        {authorMissingActions.downloadSummary &&
                          authorMissingActions.onOpenDownloadModal &&
                          authorMissingActions.onCancelDownloads &&
                          hasOfflineDownloadAction(
                            authorMissingActions.downloadSummary,
                            totalBookCount,
                            Boolean(authorMissingActions.canDownload)
                          ) && (
                            <>
                              <ToolbarMenuSection label="Downloads" />
                              <OfflineDownloadMenuItem
                                summary={authorMissingActions.downloadSummary}
                                isOnline={isOnline}
                                canDownload={Boolean(authorMissingActions.canDownload)}
                                entityLabel="Author"
                                onOpenModal={authorMissingActions.onOpenDownloadModal}
                                onCancelDownloads={authorMissingActions.onCancelDownloads}
                                onCloseMenu={() => setManageMenuOpen(false)}
                              />
                              <DownloadZipMenuItem
                                availableBookIds={authorMissingActions.downloadSummary.availableBooks.map(
                                  (b) => b.id
                                )}
                                isOnline={isOnline}
                                canDownload={Boolean(authorMissingActions.canDownload)}
                                onCloseMenu={() => setManageMenuOpen(false)}
                              />
                            </>
                          )}
                        <ToolbarMenuSection label="Metadata & Matching" />
                        <button
                          type="button"
                          role="menuitem"
                          disabled={authorMissingActions.checking || !isOnline}
                          onClick={() => {
                            setManageMenuOpen(false);
                            authorMissingActions.onCheckAudible();
                          }}
                          className="group flex w-full items-center gap-2.5 px-3 py-2 text-left transition hover:bg-stone-800/90 focus:bg-stone-800/90 focus:outline-none disabled:cursor-not-allowed disabled:opacity-50"
                        >
                          <span
                            aria-hidden="true"
                            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-amber-500/15 text-amber-400 ring-1 ring-amber-500/25"
                          >
                            {authorMissingActions.checking ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : authorMissingActions.checkedAt ? (
                              <RefreshCw className="h-3.5 w-3.5" />
                            ) : (
                              <BookDashed className="h-3.5 w-3.5" />
                            )}
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-xs font-medium text-stone-100 transition group-hover:text-amber-200">
                              {authorMissingActions.checking
                                ? 'Checking Audible…'
                                : authorMissingActions.checkedAt
                                  ? 'Refresh Missing Books'
                                  : 'Check Audible for Missing'}
                            </span>
                            <span className="block truncate text-[11px] text-stone-400">
                              {!isOnline
                                ? 'Reconnect to check Audible'
                                : authorMissingActions.checkedAt
                                  ? `Last checked ${new Date(authorMissingActions.checkedAt).toLocaleDateString()}`
                                  : 'Find missing series & standalone books'}
                            </span>
                          </span>
                        </button>

                        {(authorMissingActions.missingCount > 0 ||
                          (authorMissingActions.upcomingCount ?? 0) > 0) && (
                          <button
                            type="button"
                            role="menuitemcheckbox"
                            aria-checked={authorMissingActions.showMissing}
                            onClick={() => {
                              setManageMenuOpen(false);
                              authorMissingActions.onToggleShowMissing();
                            }}
                            className="group flex w-full items-center gap-2.5 px-3 py-2 text-left transition hover:bg-stone-800/90 focus:bg-stone-800/90 focus:outline-none"
                          >
                            <span
                              aria-hidden="true"
                              className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ring-1 ${
                                authorMissingActions.showMissing
                                  ? 'bg-amber-500/20 text-amber-300 ring-amber-500/40'
                                  : 'bg-stone-800/80 text-stone-400 ring-stone-700/80'
                              }`}
                            >
                              <BookDashed className="h-3.5 w-3.5" />
                            </span>
                            <span className="min-w-0 flex-1">
                              <span className="block truncate text-xs font-medium text-stone-100 transition group-hover:text-amber-200">
                                {(() => {
                                  const total =
                                    authorMissingActions.missingCount +
                                    (authorMissingActions.upcomingCount ?? 0);
                                  const label =
                                    authorMissingActions.missingCount > 0 ? 'Missing' : 'Upcoming';
                                  return authorMissingActions.showMissing
                                    ? `Hide ${label} (${total})`
                                    : `Show ${label} (${total})`;
                                })()}
                              </span>
                              <span className="block truncate text-[11px] text-stone-400">
                                {authorMissingActions.showMissing
                                  ? 'Currently showing missing & upcoming books below'
                                  : 'Display cached missing & upcoming books on this page'}
                              </span>
                            </span>
                          </button>
                        )}

                        {(authorMissingActions.onToggleEdit ||
                          authorMissingActions.onToggleMatch) && (
                          <>
                            <div className="my-1 border-t border-stone-800/80" />
                            {authorMissingActions.onToggleEdit && (
                              <button
                                type="button"
                                role="menuitem"
                                onClick={() => {
                                  setManageMenuOpen(false);
                                  authorMissingActions.onToggleEdit?.();
                                }}
                                className="group flex w-full items-center gap-2.5 px-3 py-2 text-left transition hover:bg-stone-800/90 focus:bg-stone-800/90 focus:outline-none"
                              >
                                <span
                                  aria-hidden="true"
                                  className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ring-1 ${
                                    authorMissingActions.editing
                                      ? 'bg-amber-500/20 text-amber-300 ring-amber-500/40'
                                      : 'bg-stone-800/80 text-stone-300 ring-stone-700/80'
                                  }`}
                                >
                                  <Pencil className="h-3.5 w-3.5" />
                                </span>
                                <span className="min-w-0 flex-1">
                                  <span className="block truncate text-xs font-medium text-stone-100 transition group-hover:text-amber-200">
                                    {authorMissingActions.editing
                                      ? 'Close Author Editor'
                                      : 'Edit Author'}
                                  </span>
                                  <span className="block truncate text-[11px] text-stone-400">
                                    Edit name, bio, or portrait photo
                                  </span>
                                </span>
                              </button>
                            )}
                            {authorMissingActions.onToggleMatch && (
                              <button
                                type="button"
                                role="menuitem"
                                onClick={() => {
                                  setManageMenuOpen(false);
                                  authorMissingActions.onToggleMatch?.();
                                }}
                                className="group flex w-full items-center gap-2.5 px-3 py-2 text-left transition hover:bg-stone-800/90 focus:bg-stone-800/90 focus:outline-none"
                              >
                                <span
                                  aria-hidden="true"
                                  className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ring-1 ${
                                    authorMissingActions.matching
                                      ? 'bg-amber-500/20 text-amber-300 ring-amber-500/40'
                                      : 'bg-stone-800/80 text-stone-300 ring-stone-700/80'
                                  }`}
                                >
                                  <Sparkles className="h-3.5 w-3.5" />
                                </span>
                                <span className="min-w-0 flex-1">
                                  <span className="block truncate text-xs font-medium text-stone-100 transition group-hover:text-amber-200">
                                    {authorMissingActions.matching
                                      ? 'Close Audnexus Match'
                                      : 'Match Author'}
                                  </span>
                                  <span className="block truncate text-[11px] text-stone-400">
                                    Fetch photo &amp; bio from Audnexus
                                  </span>
                                </span>
                              </button>
                            )}
                          </>
                        )}
                      </>
                    )}
                    {!authorMissingActions && (
                      <>
                        <ToolbarMenuSection label="Releases" />
                        <button
                          type="button"
                          role="menuitemcheckbox"
                          aria-checked={selectedIssue === 'recent_upcoming'}
                          onClick={() => {
                            setManageMenuOpen(false);
                            if (selectedIssue === 'recent_upcoming') {
                              onUpdateQueryParam('issue', null);
                            } else {
                              onApplyExclusiveManageFilters({
                                issue: 'recent_upcoming',
                              });
                            }
                          }}
                          className="group flex w-full items-center gap-2.5 px-3 py-2 text-left transition hover:bg-stone-800/90 focus:bg-stone-800/90 focus:outline-none"
                        >
                          <span
                            aria-hidden="true"
                            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg theme-accent-2-pill"
                          >
                            <CalendarRange className="h-3.5 w-3.5" />
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-xs font-medium text-stone-100 transition group-hover:text-amber-200">
                              Recent & Upcoming Releases
                            </span>
                            <span className="block truncate text-[11px] text-stone-400">
                              {selectedIssue === 'recent_upcoming'
                                ? 'Showing recent & upcoming books (click to clear)'
                                : 'View recently released & upcoming books'}
                            </span>
                          </span>
                        </button>
                        {isAdmin && seriesCount > 0 && (
                          <>
                            <ToolbarMenuSection label="Metadata & Matching" />
                            <button
                              type="button"
                              role="menuitem"
                              disabled={startingAudibleCheck || !isOnline}
                              title={
                                !isOnline
                                  ? 'Reconnect to check series on Audible'
                                  : 'Check all series on Audible for missing released books'
                              }
                              onClick={() => {
                                setManageMenuOpen(false);
                                setAudibleScopeModalOpen(true);
                              }}
                              className="group flex w-full items-center gap-2.5 px-3 py-2 text-left transition hover:bg-stone-800/90 focus:bg-stone-800/90 focus:outline-none disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-transparent"
                            >
                              <span
                                aria-hidden="true"
                                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-amber-500/15 text-amber-400 ring-1 ring-amber-500/25"
                              >
                                {startingAudibleCheck ? (
                                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                ) : (
                                  <Search className="h-3.5 w-3.5" />
                                )}
                              </span>
                              <span className="min-w-0 flex-1">
                                <span className="block truncate text-xs font-medium text-stone-100 transition group-hover:text-amber-200 group-disabled:text-stone-300">
                                  {startingAudibleCheck ? 'Checking Audible…' : 'Check Audible'}
                                </span>
                                <span className="block truncate text-[11px] text-stone-400">
                                  {!isOnline
                                    ? 'Reconnect to check Audible'
                                    : 'Find missing & newer books across all series'}
                                </span>
                              </span>
                            </button>
                          </>
                        )}
                        {isAdmin && (
                          <>
                            <ToolbarMenuSection label="Files" />
                            <Link
                              to={
                                libraryId
                                  ? `/organize?scope=library&libraryId=${encodeURIComponent(libraryId)}`
                                  : '/organize'
                              }
                              role="menuitem"
                              onClick={() => setManageMenuOpen(false)}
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
                                  Organize Files
                                </span>
                                <span className="block truncate text-[11px] text-stone-400">
                                  Preview &amp; organize folders and audio files on disk
                                </span>
                              </span>
                            </Link>
                          </>
                        )}
                      </>
                    )}
                  </>
                )}
              </ToolbarMenu>
            )}

            {/* Unified custom Filter popover */}
            <LibraryFilterPopover
              quickFilters={
                isAdmin
                  ? [
                      ...(seriesCount > 0
                        ? [
                            {
                              id: 'missing_released',
                              label: 'Missing Released Books',
                              count:
                                issueOptions.find((opt) => opt.value === 'missing_released')
                                  ?.count ?? 0,
                              active: selectedIssue === 'missing_released',
                              onToggle: () => {
                                if (selectedIssue === 'missing_released') {
                                  onUpdateQueryParam('issue', null);
                                } else {
                                  onApplyExclusiveManageFilters({ issue: 'missing_released' });
                                }
                              },
                            },
                          ]
                        : []),
                      {
                        id: 'organize_matched',
                        label: 'Organize Matched Books',
                        count: matchedUnorganizedCount,
                        active:
                          selectedMatch === 'matched' && selectedOrganization === 'unorganized',
                        onToggle: () => {
                          if (
                            selectedMatch === 'matched' &&
                            selectedOrganization === 'unorganized'
                          ) {
                            onUpdateQueryParams({ matched: null, organized: null });
                          } else {
                            onApplyExclusiveManageFilters({
                              matched: 'matched',
                              organized: 'unorganized',
                            });
                          }
                        },
                      },
                    ]
                  : undefined
              }
              authors={hideAuthorFilter ? [] : authorOptions}
              genres={genreOptions}
              tags={tagOptions}
              narrators={hideNarratorFilter ? [] : narratorOptions}
              matchOptions={matchOptions}
              organizationOptions={organizationOptions}
              fileMetadataOptions={fileMetadataOptions}
              issues={issueOptions}
              selectedAuthor={hideAuthorFilter ? '' : selectedAuthor}
              selectedGenre={selectedGenre}
              selectedTag={selectedTag}
              selectedNarrator={hideNarratorFilter ? '' : selectedNarrator}
              selectedMatch={selectedMatch}
              selectedOrganization={selectedOrganization}
              selectedFileMetadata={selectedFileMetadata}
              selectedIssue={selectedIssue}
              isAdmin={isAdmin}
              isCheckingFileMetadata={isCheckingFileMetadata}
              onSelectAuthor={(v) => onUpdateQueryParam('author', v)}
              onSelectGenre={(v) => onUpdateQueryParam('genre', v)}
              onSelectTag={(v) => onUpdateQueryParam('tag', v)}
              onSelectNarrator={(v) => onUpdateQueryParam('narrator', v)}
              onSelectMatch={(v) => onUpdateQueryParam('matched', v)}
              onSelectOrganization={(v) => onUpdateQueryParam('organized', v)}
              onSelectFileMetadata={(v) => onUpdateQueryParam('file_meta', v)}
              onSelectIssue={(v) => onUpdateQueryParam('issue', v)}
              onCheckFileMetadata={onCheckFileMetadata}
              statusOptions={
                !isShowingMissingBooks && totalBookCount > 0
                  ? statusPills
                      .filter((p) => p.key !== 'all')
                      .map((p) => ({ value: p.key, label: p.label, count: p.count }))
                  : undefined
              }
              selectedStatus={statusFilter}
              onSelectStatus={(v) => onUpdateQueryParam('filter', v)}
              typeOptions={!isShowingMissingBooks && totalBookCount > 0 ? typeOptions : undefined}
              selectedType={selectedType}
              onSelectType={(v) => onUpdateQueryParam('type', v)}
              onClearAll={() => {
                onClearSecondaryFilters();
                if (statusFilter !== 'all') onUpdateQueryParam('filter', 'all');
              }}
            />

            {/* Click-twice-to-reverse Sort dropdown */}
            <SortDropdown
              options={sortOptions}
              value={sort}
              direction={sortDir}
              onChange={onSortChange}
              ariaLabel="Sort books"
              className="min-w-0 shrink-0"
              buttonClassName="max-w-[96px] min-w-0 sm:max-w-none sm:min-w-[175px]"
            />
          </>
        }
      />

      {/* Library count / duration summary at top of body */}
      {selectedIssue !== 'recent_upcoming' && (
        <p className="text-xs font-medium text-stone-400">
          {isShowingMissingBooks ? (
            <>
              {groupSeries && groupedMissingSeriesCount !== undefined
                ? `${groupedMissingSeriesCount} Series · `
                : ''}
              {filteredMissingCount !== activeMissingPoolCount
                ? `${filteredMissingCount} of ${activeMissingPoolCount} Missing Books`
                : `${activeMissingPoolCount} ${activeMissingPoolCount === 1 ? 'Missing Book' : 'Missing Books'}`}
            </>
          ) : (
            <>
              {formatLibraryHeaderCount({
                groupSeries,
                displayEntries,
                filteredBookCount,
                totalBookCount,
                isFiltered,
              })}
              {totalVisibleDurationSec > 0 && ` · ${formatDuration(totalVisibleDurationSec)}`}
              {sort === 'size' &&
                totalVisibleSizeBytes > 0 &&
                ` · ${formatBytes(totalVisibleSizeBytes)}`}
            </>
          )}
        </p>
      )}

      {/* Active secondary filter chips */}
      {hasSecondaryFilters && (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="text-stone-500">Filtered by:</span>
          {selectedType !== 'all' && (
            <button
              type="button"
              onClick={() => onUpdateQueryParam('type', null)}
              className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2.5 py-1 font-medium text-amber-300 ring-1 ring-amber-500/30 hover:bg-amber-500/25"
            >
              {LIBRARY_TYPE_LABELS[selectedType]}
              <X className="h-3 w-3" />
            </button>
          )}
          {selectedAuthor && (
            <div className="inline-flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => onUpdateQueryParam('author', null)}
                className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2.5 py-1 font-medium text-amber-300 ring-1 ring-amber-500/30 hover:bg-amber-500/25"
              >
                Author: {selectedAuthor}
                <X className="h-3 w-3" />
              </button>
              {selectedAuthorId && (
                <Link
                  to={paths.authorDetail(selectedAuthorId)}
                  className="inline-flex items-center gap-1 rounded-full border border-stone-800 bg-stone-900 px-2.5 py-1 font-medium text-stone-300 transition hover:border-amber-500/40 hover:text-amber-300"
                >
                  <UserRound className="h-3 w-3" />
                  Author profile
                </Link>
              )}
            </div>
          )}
          {selectedGenre && (
            <button
              type="button"
              onClick={() => onUpdateQueryParam('genre', null)}
              className="inline-flex items-center gap-1 rounded-full bg-stone-800 px-2.5 py-1 font-medium text-stone-200 ring-1 ring-stone-700 hover:bg-stone-700"
            >
              Genre: {selectedGenre}
              <X className="h-3 w-3" />
            </button>
          )}
          {selectedTag && (
            <button
              type="button"
              onClick={() => onUpdateQueryParam('tag', null)}
              className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2.5 py-1 font-medium text-amber-300 ring-1 ring-amber-500/30 hover:bg-amber-500/25"
            >
              #{selectedTag}
              <X className="h-3 w-3" />
            </button>
          )}
          {selectedNarrator && (
            <button
              type="button"
              onClick={() => onUpdateQueryParam('narrator', null)}
              className="inline-flex items-center gap-1 rounded-full bg-stone-800 px-2.5 py-1 font-medium text-stone-200 ring-1 ring-stone-700 hover:bg-stone-700"
            >
              Narrator: {selectedNarrator}
              <X className="h-3 w-3" />
            </button>
          )}
          {selectedMatch && (
            <button
              type="button"
              onClick={() => onUpdateQueryParam('matched', null)}
              className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 font-medium ring-1 ${
                selectedMatch === 'matched'
                  ? 'theme-accent-2-pill ring-transparent'
                  : 'bg-amber-500/15 text-amber-300 ring-amber-500/30 hover:bg-amber-500/25'
              }`}
            >
              {LIBRARY_MATCH_LABELS[selectedMatch]}
              <X className="h-3 w-3" />
            </button>
          )}
          {selectedOrganization && (
            <button
              type="button"
              onClick={() => onUpdateQueryParam('organized', null)}
              className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 font-medium ring-1 ${
                selectedOrganization === 'organized'
                  ? 'theme-accent-2-pill ring-transparent'
                  : 'bg-amber-500/15 text-amber-300 ring-amber-500/30 hover:bg-amber-500/25'
              }`}
            >
              {LIBRARY_ORGANIZATION_LABELS[selectedOrganization]}
              <X className="h-3 w-3" />
            </button>
          )}
          {selectedFileMetadata && (
            <button
              type="button"
              onClick={() => onUpdateQueryParam('file_meta', null)}
              className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 font-medium ring-1 ${
                selectedFileMetadata === 'in_sync'
                  ? 'theme-accent-2-pill ring-transparent'
                  : selectedFileMetadata === 'out_of_sync'
                    ? 'bg-amber-500/15 text-amber-300 ring-amber-500/30 hover:bg-amber-500/25'
                    : 'bg-stone-800 text-stone-300 ring-stone-700 hover:bg-stone-700'
              }`}
            >
              File Metadata: {LIBRARY_FILE_METADATA_LABELS[selectedFileMetadata]}
              <X className="h-3 w-3" />
            </button>
          )}
          {selectedIssue && (
            <button
              type="button"
              onClick={() => onUpdateQueryParam('issue', null)}
              className="inline-flex items-center gap-1 rounded-full bg-rose-500/15 px-2.5 py-1 font-medium text-rose-300 ring-1 ring-rose-500/30 hover:bg-rose-500/25"
            >
              {LIBRARY_ISSUE_LABELS[selectedIssue]}
              <X className="h-3 w-3" />
            </button>
          )}
          <button
            type="button"
            onClick={onClearSecondaryFilters}
            className="text-xs font-medium text-stone-400 transition hover:text-amber-300"
          >
            Clear all
          </button>
        </div>
      )}

      {/* Prompt to check unchecked books when filtering by File Metadata */}
      {isAdmin &&
        onCheckFileMetadata &&
        (selectedFileMetadata === 'out_of_sync' || selectedFileMetadata === 'unchecked') &&
        uncheckedFileMetadataCount > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-amber-500/25 bg-amber-500/[0.07] px-3.5 py-2 text-xs text-amber-200/90">
            <span>
              <strong className="font-semibold text-amber-200">{uncheckedFileMetadataCount}</strong>{' '}
              {uncheckedFileMetadataCount === 1
                ? "book hasn't had its embedded file metadata checked yet."
                : "books haven't had their embedded file metadata checked yet."}
            </span>
            <button
              type="button"
              disabled={isCheckingFileMetadata}
              onClick={() => onCheckFileMetadata(true)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500/20 px-2.5 py-1 text-[11px] font-semibold text-amber-200 ring-1 ring-amber-500/35 transition hover:bg-amber-500/30 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {isCheckingFileMetadata ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : (
                <RefreshCw className="h-3 w-3" />
              )}
              {isCheckingFileMetadata ? 'Checking…' : 'Check Unchecked Books'}
            </button>
          </div>
        )}

      <CheckAudibleScopeModal
        open={audibleScopeModalOpen}
        subject="series"
        libraryId={libraryId}
        libraryName={libraryName}
        submitting={startingAudibleCheck}
        onClose={() => setAudibleScopeModalOpen(false)}
        onConfirm={(scope) => {
          void handleStartCheckSeriesAudible(scope);
        }}
      />
    </>
  );
}
