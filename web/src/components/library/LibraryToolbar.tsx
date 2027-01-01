import {
  BookDashed,
  CalendarRange,
  FolderSync,
  Loader2,
  Pencil,
  PlusCircle,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  UserRound,
  X,
} from 'lucide-react';
import { type ReactNode, useCallback, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { browseApi } from '../../lib/api/browse';
import { stepCardSize } from '../../lib/card-size';
import { readStoredAudibleRegion } from '../../lib/external-links';
import { formatBytes, formatDuration } from '../../lib/format';
import { formatLibraryHeaderCount, type LibraryDisplayEntry } from '../../lib/library-display';
import { formatAudioCodecLabel } from '../../lib/series-metadata';
import {
  LIBRARY_FORMAT_LABELS,
  LIBRARY_MY_RATING_LABELS,
  type LibraryMyRatingFilter,
  type LibraryStatusFilter,
} from '../../lib/library-filters';
import type { libraryPaths } from '../../lib/library-routes';
import type { DetailLibraryScope } from '../../lib/library-scope';
import type { SeriesDownloadSummary } from '../../lib/series-downloads';
import type { LibrarySort, SortDirection } from '../../lib/sort';
import type { BatchJob } from '../../types/api';
import { type SelectionBatchActions, SelectionManageMenu } from '../batch/SelectionManageMenu';
import { BrowseSummaryBar } from '../ui/BrowseSummaryBar';
import type { SortDropdownOption } from '../ui/SortDropdown';
import { PageHeader } from '../ui/PageHeader';
import { ToolbarMenu, ToolbarMenuSection } from '../ui/ToolbarMenu';
import { type CheckAudibleScope, CheckAudibleScopeModal } from './CheckAudibleScopeModal';
import {
  type FilterOptionCount,
  LIBRARY_FILE_METADATA_LABELS,
  LIBRARY_ISSUE_LABELS,
  LIBRARY_MATCH_LABELS,
  LIBRARY_ORGANIZATION_LABELS,
  LIBRARY_RATING_LABELS,
  LIBRARY_TYPE_LABELS,
  type LibraryFileMetadataFilter,
  LibraryFilterPopover,
  type LibraryIssueFilter,
  type LibraryMatchFilter,
  type LibraryOrganizationFilter,
  type LibraryRatingFilter,
  type LibraryTypeFilter,
} from './LibraryFilterPopover';
import type { LibraryFormatFilter } from '../../lib/library-filters';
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
  onDeleteAllBooks?: () => void;
}

export interface CustomManageMenuConfig {
  label?: string;
  ariaLabel?: string;
  title?: string;
  busy?: boolean;
  active?: boolean;
  renderItems: (closeMenu: () => void) => ReactNode;
}

export interface LibraryScopeControlConfig {
  value: DetailLibraryScope;
  currentLabel?: string;
  onChange: (next: DetailLibraryScope) => void;
}

interface LibraryToolbarProps {
  heading: string;
  headerLeading?: ReactNode;
  headerTitleSuffix?: ReactNode;
  beforeSummary?: ReactNode;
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
  showMissing?: boolean;
  hasMissingOrTrackedItems?: boolean;
  onToggleShowMissing?: () => void;
  showAllLibraries?: boolean;
  isLoadingAllLibraries?: boolean;
  onToggleShowAllLibraries?: () => void;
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
  /** Pass `null` to explicitly hide the Manage menu when a detail page has no actions for the current user. */
  customManageMenu?: CustomManageMenuConfig | null;
  authorMissingActions?: AuthorMissingActions;
  // Filter state & options
  hideAuthorFilter: boolean;
  hideNarratorFilter: boolean;
  hasSecondaryFilters: boolean;
  selectedType: LibraryTypeFilter;
  selectedFormat?: LibraryFormatFilter;
  selectedRating: LibraryRatingFilter;
  selectedMyRating: LibraryMyRatingFilter;
  selectedAuthor: string;
  selectedAuthorId: string | null;
  selectedGenre: string;
  selectedTag: string;
  selectedNarrator: string;
  selectedMatch: LibraryMatchFilter;
  selectedOrganization: LibraryOrganizationFilter;
  selectedFileMetadata: LibraryFileMetadataFilter;
  selectedCodecs: string[];
  selectedIssue: LibraryIssueFilter;
  statusFilter: LibraryStatusFilter;
  statusPills: Array<{ key: LibraryStatusFilter; label: string; count: number }>;
  typeOptions: Array<{ value: Exclude<LibraryTypeFilter, 'all'>; label: string; count: number }>;
  formatOptions?: Array<{
    value: Exclude<LibraryFormatFilter, 'all'>;
    label: string;
    count: number;
  }>;
  ratingOptions: Array<{ value: Exclude<LibraryRatingFilter, ''>; label: string; count: number }>;
  myRatingOptions: Array<{
    value: Exclude<LibraryMyRatingFilter, ''>;
    label: string;
    count: number;
  }>;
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
  fileMetadataOptions: Array<{
    value: Exclude<LibraryFileMetadataFilter, ''>;
    label: string;
    count: number;
  }>;
  uncheckedFileMetadataCount: number;
  codecOptions: FilterOptionCount[];
  issueOptions: Array<{ value: Exclude<LibraryIssueFilter, ''>; label: string; count: number }>;
  isCheckingFileMetadata: boolean;
  onCheckFileMetadata?: (onlyUnchecked: boolean) => void;
  onUpdateQueryParam: (key: string, value: string | null) => void;
  onToggleCodec: (codec: string) => void;
  onClearCodecs: () => void;
  onApplyExclusiveManageFilters: (updates: Record<string, string>) => void;
  onClearSecondaryFilters: () => void;
  onClearAllFilters?: () => void;
  onSaveAsSmartCollection?: () => void;
  // Sort state
  sortOptions: SortDropdownOption<LibrarySort>[];
  sort: LibrarySort;
  sortDir: SortDirection;
  onSortChange: (nextSort: LibrarySort, nextDir: SortDirection) => void;
  libraryScopeControl?: LibraryScopeControlConfig;
}

const EMPTY_FILTER_OPTIONS: never[] = [];

export function LibraryToolbar({
  heading,
  headerLeading,
  headerTitleSuffix,
  beforeSummary,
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
  showMissing,
  hasMissingOrTrackedItems = false,
  onToggleShowMissing,
  showAllLibraries = false,
  isLoadingAllLibraries = false,
  onToggleShowAllLibraries,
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
  selectedFormat = 'all',
  selectedRating,
  selectedMyRating,
  selectedAuthor,
  selectedAuthorId,
  selectedGenre,
  selectedTag,
  selectedNarrator,
  selectedMatch,
  selectedOrganization,
  selectedFileMetadata,
  selectedCodecs,
  selectedIssue,
  statusFilter,
  statusPills,
  typeOptions,
  formatOptions,
  ratingOptions,
  myRatingOptions,
  authorOptions,
  genreOptions,
  tagOptions,
  narratorOptions,
  matchOptions,
  organizationOptions,
  fileMetadataOptions,
  uncheckedFileMetadataCount,
  codecOptions,
  issueOptions,
  isCheckingFileMetadata,
  onCheckFileMetadata,
  onUpdateQueryParam,
  onToggleCodec,
  onClearCodecs,
  onApplyExclusiveManageFilters,
  onClearSecondaryFilters,
  onClearAllFilters,
  onSaveAsSmartCollection,
  sortOptions,
  sort,
  sortDir,
  onSortChange,
  onBatchJobStarted,
  libraryScopeControl,
}: LibraryToolbarProps) {
  const [startingAudibleCheck, setStartingAudibleCheck] = useState(false);
  const [audibleScopeModalOpen, setAudibleScopeModalOpen] = useState(false);
  const [manageMenuOpen, setManageMenuOpen] = useState(false);

  const handleStartCheckSeriesAudible = useCallback(
    async (scope: CheckAudibleScope) => {
      if (!isAdmin || !isOnline || startingAudibleCheck) return;
      setStartingAudibleCheck(true);
      try {
        const job = await browseApi.startCheckSeriesAudible({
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

  const showGroupSeriesToggle = isShowingMissingBooks
    ? filteredMissingCount > 0
    : hasCollapsibleSeries || selectedType === 'series';

  const showAuthorDownloads = Boolean(
    authorMissingActions?.downloadSummary &&
    authorMissingActions.onOpenDownloadModal &&
    authorMissingActions.onCancelDownloads &&
    hasOfflineDownloadAction(
      authorMissingActions.downloadSummary,
      totalBookCount,
      Boolean(authorMissingActions.canDownload)
    )
  );

  const showManageMenu = customManageMenu !== null;

  const filterStatusOptions = useMemo(
    () =>
      !isShowingMissingBooks && totalBookCount > 0
        ? statusPills
            .filter((p) => p.key !== 'all')
            .map((p) => ({ value: p.key, label: p.label, count: p.count }))
        : undefined,
    [isShowingMissingBooks, statusPills, totalBookCount]
  );

  const handleSelectAuthor = useCallback(
    (v: string | null) => onUpdateQueryParam('author', v),
    [onUpdateQueryParam]
  );
  const handleSelectGenre = useCallback(
    (v: string | null) => onUpdateQueryParam('genre', v),
    [onUpdateQueryParam]
  );
  const handleSelectTag = useCallback(
    (v: string | null) => onUpdateQueryParam('tag', v),
    [onUpdateQueryParam]
  );
  const handleSelectNarrator = useCallback(
    (v: string | null) => onUpdateQueryParam('narrator', v),
    [onUpdateQueryParam]
  );
  const handleSelectMatch = useCallback(
    (v: string | null) => onUpdateQueryParam('matched', v),
    [onUpdateQueryParam]
  );
  const handleSelectOrganization = useCallback(
    (v: string | null) => onUpdateQueryParam('organized', v),
    [onUpdateQueryParam]
  );
  const handleSelectFileMetadata = useCallback(
    (v: string | null) => onUpdateQueryParam('file_meta', v),
    [onUpdateQueryParam]
  );
  const handleSelectIssue = useCallback(
    (v: string | null) => onUpdateQueryParam('issue', v),
    [onUpdateQueryParam]
  );
  const handleSelectStatus = useCallback(
    (v: string) => onUpdateQueryParam('filter', v),
    [onUpdateQueryParam]
  );
  const handleSelectType = useCallback(
    (v: string) => onUpdateQueryParam('type', v),
    [onUpdateQueryParam]
  );
  const handleSelectFormat = useCallback(
    (v: string) => onUpdateQueryParam('format', v === 'all' ? null : v),
    [onUpdateQueryParam]
  );
  const handleSelectRating = useCallback(
    (v: string | null) => onUpdateQueryParam('rating', v),
    [onUpdateQueryParam]
  );
  const handleSelectMyRating = useCallback(
    (v: string | null) => onUpdateQueryParam('myRating', v),
    [onUpdateQueryParam]
  );
  const handleClearAllFilters = useCallback(() => {
    if (onClearAllFilters) {
      onClearAllFilters();
      return;
    }
    onClearSecondaryFilters();
    if (statusFilter !== 'all') onUpdateQueryParam('filter', 'all');
  }, [onClearAllFilters, onClearSecondaryFilters, onUpdateQueryParam, statusFilter]);

  return (
    <>
      <PageHeader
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
            {/* Unified View (Display + Sort + Filter) popover */}
            <LibraryFilterPopover
              display={{
                viewMode,
                onViewModeChange,
                cardSizePx,
                canShrink,
                canGrow,
                onShrink: () => onCardSizeChange(stepCardSize(cardSizePx, -1)),
                onGrow: () => onCardSizeChange(stepCardSize(cardSizePx, 1)),
                itemLabel: 'book',
                groupSeries: showGroupSeriesToggle
                  ? {
                      enabled: groupSeries,
                      onToggle: onToggleGroupSeries,
                    }
                  : undefined,
                showMissing:
                  onToggleShowMissing && !isShowingMissingBooks
                    ? {
                        enabled: Boolean(showMissing),
                        onToggle: onToggleShowMissing,
                      }
                    : undefined,
                allLibraries: onToggleShowAllLibraries
                  ? {
                      enabled: Boolean(showAllLibraries),
                      loading: isLoadingAllLibraries,
                      onToggle: onToggleShowAllLibraries,
                    }
                  : undefined,
              }}
              sort={{
                options: sortOptions,
                value: sort,
                direction: sortDir,
                onChange: (nextSort, nextDir) => onSortChange(nextSort as LibrarySort, nextDir),
              }}
              authors={hideAuthorFilter ? EMPTY_FILTER_OPTIONS : authorOptions}
              genres={isShowingMissingBooks ? EMPTY_FILTER_OPTIONS : genreOptions}
              tags={isShowingMissingBooks ? EMPTY_FILTER_OPTIONS : tagOptions}
              narrators={hideNarratorFilter ? EMPTY_FILTER_OPTIONS : narratorOptions}
              matchOptions={isShowingMissingBooks ? EMPTY_FILTER_OPTIONS : matchOptions}
              organizationOptions={
                isShowingMissingBooks ? EMPTY_FILTER_OPTIONS : organizationOptions
              }
              fileMetadataOptions={
                isShowingMissingBooks ? EMPTY_FILTER_OPTIONS : fileMetadataOptions
              }
              codecOptions={isShowingMissingBooks ? EMPTY_FILTER_OPTIONS : codecOptions}
              issues={issueOptions}
              selectedAuthor={hideAuthorFilter ? '' : selectedAuthor}
              selectedGenre={selectedGenre}
              selectedTag={selectedTag}
              selectedNarrator={hideNarratorFilter ? '' : selectedNarrator}
              selectedMatch={selectedMatch}
              selectedOrganization={selectedOrganization}
              selectedFileMetadata={selectedFileMetadata}
              selectedCodecs={selectedCodecs}
              selectedIssue={selectedIssue}
              isAdmin={isAdmin}
              isCheckingFileMetadata={isCheckingFileMetadata}
              onSelectAuthor={handleSelectAuthor}
              onSelectGenre={handleSelectGenre}
              onSelectTag={handleSelectTag}
              onSelectNarrator={handleSelectNarrator}
              onSelectMatch={handleSelectMatch}
              onSelectOrganization={handleSelectOrganization}
              onSelectFileMetadata={handleSelectFileMetadata}
              onToggleCodec={onToggleCodec}
              onClearCodecs={onClearCodecs}
              onSelectIssue={handleSelectIssue}
              onCheckFileMetadata={onCheckFileMetadata}
              statusOptions={filterStatusOptions}
              selectedStatus={statusFilter}
              onSelectStatus={handleSelectStatus}
              typeOptions={
                !isShowingMissingBooks && (totalBookCount > 0 || hasMissingOrTrackedItems)
                  ? typeOptions
                  : undefined
              }
              selectedType={selectedType}
              onSelectType={handleSelectType}
              formatOptions={
                !isShowingMissingBooks && totalBookCount > 0 ? formatOptions : undefined
              }
              selectedFormat={selectedFormat}
              onSelectFormat={handleSelectFormat}
              ratingOptions={
                !isShowingMissingBooks && (totalBookCount > 0 || hasMissingOrTrackedItems)
                  ? ratingOptions
                  : undefined
              }
              selectedRating={selectedRating}
              onSelectRating={handleSelectRating}
              myRatingOptions={
                !isShowingMissingBooks && totalBookCount > 0 ? myRatingOptions : undefined
              }
              selectedMyRating={selectedMyRating}
              onSelectMyRating={handleSelectMyRating}
              onClearAll={handleClearAllFilters}
            />

            {/* Manage dropdown: switches to batch selection actions when items are selected */}
            {selectionBatchActions && selectionBatchActions.selectedCount > 0 ? (
              <SelectionManageMenu actions={selectionBatchActions} size="sm" />
            ) : showManageMenu ? (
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
                title={customManageMenu?.title ?? 'Manage'}
                busy={Boolean(
                  customManageMenu?.busy ||
                  startingAudibleCheck ||
                  authorMissingActions?.checking ||
                  authorMissingActions?.downloadSummary?.isDownloading
                )}
                active={Boolean(customManageMenu?.active)}
              >
                {customManageMenu ? (
                  customManageMenu.renderItems(() => setManageMenuOpen(false))
                ) : (
                  <>
                    {authorMissingActions && (
                      <>
                        {showAuthorDownloads &&
                          authorMissingActions.downloadSummary &&
                          authorMissingActions.onOpenDownloadModal &&
                          authorMissingActions.onCancelDownloads && (
                            <>
                              <ToolbarMenuSection label="Downloads" first />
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
                        <ToolbarMenuSection
                          label="Metadata & Matching"
                          first={!showAuthorDownloads}
                        />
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
                                  ? 'Refresh Missing & Upcoming'
                                  : 'Check for Missing & Upcoming'}
                            </span>
                            <span className="block truncate text-[11px] text-stone-400">
                              {!isOnline
                                ? 'Reconnect to check Audible'
                                : authorMissingActions.checkedAt
                                  ? `Last checked ${new Date(authorMissingActions.checkedAt).toLocaleDateString()}`
                                  : 'Find missing & upcoming books'}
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
                                  const missing = authorMissingActions.missingCount;
                                  const upcoming = authorMissingActions.upcomingCount ?? 0;
                                  const total = missing + upcoming;
                                  const label =
                                    missing > 0 && upcoming > 0
                                      ? 'Missing & Upcoming'
                                      : missing > 0
                                        ? 'Missing'
                                        : 'Upcoming';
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

                        {authorMissingActions.onDeleteAllBooks && totalBookCount > 0 && (
                          <>
                            <ToolbarMenuSection label="Danger Zone" danger />
                            <button
                              type="button"
                              role="menuitem"
                              disabled={!isOnline}
                              title={
                                !isOnline
                                  ? 'Reconnect to delete books'
                                  : `Delete all ${totalBookCount} ${totalBookCount === 1 ? 'book' : 'books'} via Recycle Bin or permanently`
                              }
                              onClick={() => {
                                setManageMenuOpen(false);
                                authorMissingActions.onDeleteAllBooks?.();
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
                                  Delete All Books
                                </span>
                                <span className="block truncate text-[11px] text-stone-400">
                                  {!isOnline
                                    ? 'Reconnect to delete books'
                                    : `Move ${totalBookCount === 1 ? '1 book' : `all ${totalBookCount} books`} to Recycle Bin or delete`}
                                </span>
                              </span>
                            </button>
                          </>
                        )}
                      </>
                    )}
                    {!authorMissingActions && (
                      <>
                        <ToolbarMenuSection label="Releases" first />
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
                        {isAdmin && (
                          <Link
                            to={paths.addNew}
                            role="menuitem"
                            onClick={() => setManageMenuOpen(false)}
                            className="group flex w-full items-center gap-2.5 px-3 py-2 text-left transition hover:bg-stone-800/90 focus:bg-stone-800/90 focus:outline-none"
                          >
                            <span
                              aria-hidden="true"
                              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-amber-500/15 text-amber-400 ring-1 ring-amber-500/25"
                            >
                              <PlusCircle className="h-3.5 w-3.5" />
                            </span>
                            <span className="min-w-0 flex-1">
                              <span className="block truncate text-xs font-medium text-stone-100 transition group-hover:text-amber-200">
                                Add New
                              </span>
                              <span className="block truncate text-[11px] text-stone-400">
                                Search providers &amp; track books or series
                              </span>
                            </span>
                          </Link>
                        )}
                        {isAdmin && seriesCount > 0 && (
                          <>
                            <ToolbarMenuSection label="Metadata & Matching" />
                            <button
                              type="button"
                              role="menuitem"
                              disabled={startingAudibleCheck || !isOnline}
                              title={
                                !isOnline
                                  ? 'Reconnect to check series providers'
                                  : 'Check all series on Audible (and Hardcover audiobooks) for missing books, upcoming releases, and ratings'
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
                                  {startingAudibleCheck ? 'Checking Providers…' : 'Check Providers'}
                                </span>
                                <span className="block truncate text-[11px] text-stone-400">
                                  {!isOnline
                                    ? 'Reconnect to check providers'
                                    : 'Find missing books, releases & ratings across series'}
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
            ) : null}
          </>
        }
      />

      {beforeSummary}

      {/* Library count / duration & sort summary at top of body */}
      {selectedIssue !== 'recent_upcoming' && (
        <BrowseSummaryBar
          summary={
            showAllLibraries && isLoadingAllLibraries && totalBookCount === 0 ? (
              'All Libraries · Loading…'
            ) : (
              <>
                {showAllLibraries && 'All Libraries · '}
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
              </>
            )
          }
          actions={
            libraryScopeControl ? (
              <div
                role="group"
                aria-label="Library scope"
                className="inline-flex rounded-lg border border-stone-800 bg-stone-950/60 p-0.5"
              >
                <button
                  type="button"
                  aria-pressed={libraryScopeControl.value === 'current'}
                  onClick={() => libraryScopeControl.onChange('current')}
                  className={`rounded-md px-2.5 py-1 text-xs font-medium transition ${
                    libraryScopeControl.value === 'current'
                      ? 'bg-stone-800 text-stone-100'
                      : 'text-stone-400 hover:text-stone-200'
                  }`}
                >
                  {libraryScopeControl.currentLabel ?? 'Current Library'}
                </button>
                <button
                  type="button"
                  aria-pressed={libraryScopeControl.value === 'all'}
                  onClick={() => libraryScopeControl.onChange('all')}
                  className={`rounded-md px-2.5 py-1 text-xs font-medium transition ${
                    libraryScopeControl.value === 'all'
                      ? 'bg-stone-800 text-stone-100'
                      : 'text-stone-400 hover:text-stone-200'
                  }`}
                >
                  All Libraries
                </button>
              </div>
            ) : undefined
          }
          sort={{
            options: sortOptions,
            value: sort,
            direction: sortDir,
            onToggleDirection: () => onSortChange(sort, sortDir === 'asc' ? 'desc' : 'asc'),
          }}
        />
      )}

      {/* Active secondary filter chips */}
      {(hasSecondaryFilters || statusFilter !== 'all') && (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="text-stone-500">Filtered by:</span>
          {statusFilter !== 'all' && (
            <button
              type="button"
              onClick={() => onUpdateQueryParam('filter', 'all')}
              className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2.5 py-1 font-medium text-amber-300 ring-1 ring-amber-500/30 hover:bg-amber-500/25"
            >
              Status:{' '}
              {statusFilter === 'in_progress'
                ? 'In Progress'
                : statusFilter === 'up_next'
                  ? 'Up Next'
                  : statusFilter === 'unread'
                    ? 'Not Started'
                    : statusFilter === 'finished'
                      ? 'Finished'
                      : statusFilter}
              <X className="h-3 w-3" />
            </button>
          )}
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
          {selectedFormat !== 'all' && (
            <button
              type="button"
              onClick={() => onUpdateQueryParam('format', null)}
              className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2.5 py-1 font-medium text-amber-300 ring-1 ring-amber-500/30 hover:bg-amber-500/25"
            >
              Format: {LIBRARY_FORMAT_LABELS[selectedFormat]}
              <X className="h-3 w-3" />
            </button>
          )}
          {selectedRating && (
            <button
              type="button"
              onClick={() => onUpdateQueryParam('rating', null)}
              className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2.5 py-1 font-medium text-amber-300 ring-1 ring-amber-500/30 hover:bg-amber-500/25"
            >
              Rating: {LIBRARY_RATING_LABELS[selectedRating]}
              <X className="h-3 w-3" />
            </button>
          )}
          {selectedMyRating && (
            <button
              type="button"
              onClick={() => onUpdateQueryParam('myRating', null)}
              className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2.5 py-1 font-medium text-amber-300 ring-1 ring-amber-500/30 hover:bg-amber-500/25"
            >
              My Rating: {LIBRARY_MY_RATING_LABELS[selectedMyRating]}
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
          {selectedCodecs.map((codec) => (
            <button
              key={codec}
              type="button"
              onClick={() => onToggleCodec(codec)}
              className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2.5 py-1 font-medium text-amber-300 ring-1 ring-amber-500/30 hover:bg-amber-500/25"
            >
              Encoding: {formatAudioCodecLabel(codec)}
              <X className="h-3 w-3" />
            </button>
          ))}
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
          {onSaveAsSmartCollection && (
            <button
              type="button"
              onClick={onSaveAsSmartCollection}
              className="inline-flex items-center gap-1 rounded-full border border-amber-500/35 bg-amber-500/10 px-2.5 py-1 text-xs font-medium text-amber-300 transition hover:border-amber-500/60 hover:bg-amber-500/20"
            >
              <Sparkles className="h-3 w-3" />
              Save as Smart Collection
            </button>
          )}
          <button
            type="button"
            onClick={handleClearAllFilters}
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
