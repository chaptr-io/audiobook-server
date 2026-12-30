import {
  ArrowDown,
  ArrowUp,
  Eye,
  EyeOff,
  GitMerge,
  Loader2,
  Mic,
  Pencil,
  RefreshCw,
  Save,
  Search,
  Trash2,
  UserRound,
} from 'lucide-react';
import { type FormEvent, memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { useDownloads } from '../../context/DownloadsContext';
import { useHeaderBackAction } from '../../context/HeaderBackContext';
import { usePageAmbientCover } from '../../context/PageAmbientContext';
import { usePlayerPreferences } from '../../context/PlayerContext';
import { ApiError, api } from '../../lib/api';
import {
  CARD_SIZE_STEPS,
  readStoredCardSize,
  stepCardSize,
  writeStoredCardSize,
} from '../../lib/card-size';
import { buildCoverUrl } from '../../lib/cover-url';
import { writeSessionDetail } from '../../lib/detail-session-cache';
import { readStoredAudibleRegion } from '../../lib/external-links';
import { formatDuration } from '../../lib/format';
import { libraryPaths } from '../../lib/library-routes';
import {
  type DetailLibraryScope,
  readStoredDetailLibraryScope,
  writeStoredDetailLibraryScope,
} from '../../lib/library-scope';
import { canUserDownload } from '../../lib/permissions';
import { narratorDetailQueryOptions, narratorSessionKey } from '../../lib/queries/detail-queries';
import { useAppQuery, useAppQueryClient } from '../../lib/query-client';
import { queryKeys } from '../../lib/query-keys';
import { summarizeSeriesDownloads } from '../../lib/series-downloads';
import { buildAuthorMissingBookItems } from '../../lib/series-missing';
import { compareNarrators, type NarratorSortField, type SortDirection } from '../../lib/sort';
import { buildLibraryNameMap } from '../../lib/useAllLibrariesSearchData';
import {
  computeGridColumnCount,
  useContainerWidth,
  useWindowVirtualizer,
} from '../../lib/useWindowVirtualizer';
import { LibraryPage } from '../../pages/LibraryPage';
import type {
  BatchJob,
  BookSummary,
  LibrarySummary,
  NarratorAudibleMissingResponse,
  NarratorDetail,
  NarratorSummary,
  PreviewBook,
  SeriesSummary,
} from '../../types/api';
import { BatchDeleteModal } from '../batch/BatchDeleteModal';
import type { SelectionBatchActions } from '../batch/SelectionManageMenu';
import { PageLoadingPlaceholder } from '../layout/PageLoadingBar';
import { BrowseSummaryBar } from '../ui/BrowseSummaryBar';
import { type BrowseFilterOption, BrowseViewMenu } from '../ui/BrowseViewMenu';
import { ClearableInput } from '../ui/ClearableInput';
import type { SortDropdownOption } from '../ui/SortDropdown';
import { PageHeader } from '../ui/PageHeader';
import { ToolbarMenu, ToolbarMenuSection } from '../ui/ToolbarMenu';
import { BookCover } from './BookCover';
import { CheckNarratorProvidersModal } from './CheckNarratorProvidersModal';
import {
  findDuplicateNarratorGroups,
  MergeDuplicateNarratorsModal,
} from './MergeDuplicateNarratorsModal';
import {
  DownloadZipMenuItem,
  hasOfflineDownloadAction,
  OfflineDownloadMenuItem,
} from './OfflineDownloadMenuItem';
import { SeriesDownloadModal } from './SeriesDownloadModal';

import type { BookSelectionProps } from './selection-types';
// ─── Shared Cover Visuals ─────────────────────────────────────────────────────

export const CoverCollage = memo(function CoverCollage({
  books,
  fallbackIcon,
  coverVersions,
  priority = false,
}: {
  books: PreviewBook[];
  fallbackIcon: 'author' | 'narrator';
  coverVersions: Record<string, number>;
  priority?: boolean;
}) {
  const shown = books.slice(0, 4);
  if (shown.length === 0) {
    return (
      <div className="flex h-full w-full items-center justify-center bg-stone-900 text-stone-600">
        {fallbackIcon === 'author' ? (
          <UserRound className="h-10 w-10" />
        ) : (
          <Mic className="h-10 w-10" />
        )}
      </div>
    );
  }
  if (shown.length === 1) {
    const first = shown[0]!;
    return (
      <BookCover
        title={first.title}
        coverUrl={first.coverUrl}
        coverVersion={coverVersions[first.id] ?? 0}
        priority={priority}
      />
    );
  }
  const renderSmallCover = (b: PreviewBook) => (
    <BookCover
      title={b.title}
      coverUrl={b.coverUrl}
      coverVersion={coverVersions[b.id] ?? 0}
      size="small"
      priority={priority}
    />
  );

  if (shown.length === 2) {
    return (
      <div className="grid h-full w-full grid-cols-2 grid-rows-1 gap-0.5 bg-stone-950">
        {shown.map((b) => (
          <div key={b.id} className="overflow-hidden bg-stone-900">
            {renderSmallCover(b)}
          </div>
        ))}
      </div>
    );
  }

  if (shown.length === 3) {
    return (
      <div className="grid h-full w-full grid-cols-2 grid-rows-2 gap-0.5 bg-stone-950">
        <div className="row-span-2 overflow-hidden bg-stone-900">{renderSmallCover(shown[0]!)}</div>
        <div className="overflow-hidden bg-stone-900">{renderSmallCover(shown[1]!)}</div>
        <div className="overflow-hidden bg-stone-900">{renderSmallCover(shown[2]!)}</div>
      </div>
    );
  }

  return (
    <div className="grid h-full w-full grid-cols-2 grid-rows-2 gap-0.5 bg-stone-950">
      {shown.map((b) => (
        <div key={b.id} className="overflow-hidden bg-stone-900">
          {renderSmallCover(b)}
        </div>
      ))}
    </div>
  );
});

// ─── Series Grid & Detail ─────────────────────────────────────────────────────

const NarratorGridCard = memo(function NarratorGridCard({
  narrator,
  detailPath,
  coverVersions,
  priority = false,
}: {
  narrator: NarratorSummary;
  detailPath: string;
  coverVersions: Record<string, number>;
  priority?: boolean;
}) {
  return (
    <Link to={detailPath} className="@container group flex flex-col text-left">
      <div className="relative aspect-square w-full overflow-hidden bg-stone-950 theme-card-elevation">
        <CoverCollage
          books={narrator.previewBooks}
          fallbackIcon="narrator"
          coverVersions={coverVersions}
          priority={priority}
        />
        <div className="pointer-events-none absolute inset-0 bg-black/40 opacity-0 transition-opacity duration-200 group-hover:opacity-100" />
        <div className="absolute right-1.5 top-1.5 rounded-full bg-stone-950/90 px-1.5 py-0.5 text-[10px] font-semibold text-amber-300 @[160px]:right-2 @[160px]:top-2 @[160px]:px-2 @[160px]:text-[11px]">
          {narrator.bookCount}
        </div>
      </div>
      <div className="pt-2">
        <h3 className="line-clamp-1 text-xs font-medium text-stone-100 @[160px]:text-sm">
          {narrator.name}
        </h3>
        <p className="mt-0.5 text-[11px] text-stone-400 @[160px]:text-xs">
          {narrator.bookCount} {narrator.bookCount === 1 ? 'book' : 'books'}
        </p>
      </div>
    </Link>
  );
});

const NARRATOR_SORT_FIELD_STORAGE_KEY = 'audiobook_narrators_sort_field';
const NARRATOR_SORT_DIR_STORAGE_KEY = 'audiobook_narrators_sort_dir';
const NARRATOR_VIEW_MODE_STORAGE_KEY = 'audiobook_narrators_view_mode';

const NARRATOR_CARD_SIZE_STORAGE_KEY = 'audiobook_narrators_card_size';

const NARRATOR_SORT_OPTIONS: Array<SortDropdownOption<NarratorSortField>> = [
  { value: 'name', label: 'Narrator (First Last)', defaultDirection: 'asc' },
  { value: 'last_first', label: 'Narrator (Last, First)', defaultDirection: 'asc' },
  { value: 'books', label: 'Number of Books', defaultDirection: 'desc' },
  { value: 'duration', label: 'Total Duration', defaultDirection: 'desc' },
];

type NarratorFilter = 'all' | 'multiple_books' | 'single_book' | 'duplicates';

function isValidNarratorFilter(val: string | null): val is NarratorFilter {
  return val === 'all' || val === 'multiple_books' || val === 'single_book' || val === 'duplicates';
}

function isValidNarratorSortField(val: string | null): val is NarratorSortField {
  return val === 'name' || val === 'last_first' || val === 'books' || val === 'duration';
}

export function NarratorsGridView({
  items,
  allNarrators,
  libraryId,
  coverVersions,
  isAdmin = false,
  onNarratorsChanged,
  onNarratorsMerged,
  onBatchJobStarted,
}: {
  items: NarratorSummary[];
  allNarrators?: NarratorSummary[];
  libraryId?: string | null;
  coverVersions: Record<string, number>;
  isAdmin?: boolean;
  onNarratorsChanged?: (toastMessage?: string) => void;
  onNarratorsMerged?: (mergedIds: string[]) => void;
  onBatchJobStarted?: (job: BatchJob) => void;
}) {
  const paths = libraryPaths(libraryId);
  const downloads = useDownloads();
  const [searchParams, setSearchParams] = useSearchParams();
  const [showMergeDuplicates, setShowMergeDuplicates] = useState(false);
  const [manageMenuOpen, setManageMenuOpen] = useState(false);
  const [cardSizePx, setCardSizePx] = useState<number>(() =>
    readStoredCardSize(NARRATOR_CARD_SIZE_STORAGE_KEY)
  );

  useEffect(() => {
    writeStoredCardSize(NARRATOR_CARD_SIZE_STORAGE_KEY, cardSizePx);
  }, [cardSizePx]);

  const sizeStepIdx = CARD_SIZE_STEPS.indexOf(cardSizePx as (typeof CARD_SIZE_STEPS)[number]);
  const canShrink = sizeStepIdx > 0;
  const canGrow = sizeStepIdx >= 0 && sizeStepIdx < CARD_SIZE_STEPS.length - 1;

  const rawFilter = searchParams.get('filter');
  const filter: NarratorFilter = isValidNarratorFilter(rawFilter) ? rawFilter : 'all';

  const [viewMenuOpen, setViewMenuOpen] = useState(false);
  const duplicateSourceNarrators = allNarrators ?? items;
  const needsDuplicateCheck =
    isAdmin && (manageMenuOpen || viewMenuOpen || showMergeDuplicates || filter === 'duplicates');
  const duplicateGroups = useMemo(
    () => (needsDuplicateCheck ? findDuplicateNarratorGroups(duplicateSourceNarrators) : []),
    [duplicateSourceNarrators, needsDuplicateCheck]
  );
  const duplicateNarratorIds = useMemo(() => {
    const ids = new Set<string>();
    for (const group of duplicateGroups) {
      for (const narrator of group.narrators) {
        ids.add(narrator.id);
      }
    }
    return ids;
  }, [duplicateGroups]);

  const setFilter = useCallback(
    (nextFilter: NarratorFilter) => {
      const next = new URLSearchParams(searchParams);
      if (nextFilter === 'all') {
        next.delete('filter');
      } else {
        next.set('filter', nextFilter);
      }
      setSearchParams(next);
    },
    [searchParams, setSearchParams]
  );

  const filterCounts = useMemo(() => {
    let multipleBooks = 0;
    let singleBook = 0;
    let duplicates = 0;
    for (const n of items) {
      if (n.bookCount >= 2) multipleBooks++;
      else if (n.bookCount === 1) singleBook++;
      if (duplicateNarratorIds.has(n.id)) duplicates++;
    }
    return { multipleBooks, singleBook, duplicates };
  }, [items, duplicateNarratorIds]);

  const filterOptions: Array<BrowseFilterOption<NarratorFilter>> = [
    { key: 'all', label: 'All Narrators' },
    { key: 'multiple_books', label: 'Multiple Books', count: filterCounts.multipleBooks },
    { key: 'single_book', label: 'Single Book', count: filterCounts.singleBook },
    ...(filterCounts.duplicates > 0
      ? [
          {
            key: 'duplicates' as const,
            label: 'Potential Duplicates',
            count: filterCounts.duplicates,
          },
        ]
      : []),
  ];

  const isFiltered = filter !== 'all';
  const navigate = useNavigate();
  const [sortField, setSortField] = useState<NarratorSortField>(() => {
    const param = searchParams.get('sort');
    if (isValidNarratorSortField(param)) return param;
    try {
      const stored = localStorage.getItem(NARRATOR_SORT_FIELD_STORAGE_KEY);
      if (isValidNarratorSortField(stored)) return stored;
    } catch {
      // ignore storage errors
    }
    return 'name';
  });
  const [sortDir, setSortDir] = useState<SortDirection>(() => {
    const param = searchParams.get('dir');
    if (param === 'asc' || param === 'desc') return param;
    try {
      const stored = localStorage.getItem(NARRATOR_SORT_DIR_STORAGE_KEY);
      if (stored === 'asc' || stored === 'desc') return stored;
    } catch {
      // ignore storage errors
    }
    return 'asc';
  });
  const [viewMode, setViewMode] = useState<'grid' | 'list'>(() => {
    try {
      const stored = localStorage.getItem(NARRATOR_VIEW_MODE_STORAGE_KEY);
      return stored === 'list' ? 'list' : 'grid';
    } catch {
      return 'grid';
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem(NARRATOR_SORT_FIELD_STORAGE_KEY, sortField);
      localStorage.setItem(NARRATOR_SORT_DIR_STORAGE_KEY, sortDir);
    } catch {
      // ignore storage errors
    }
  }, [sortField, sortDir]);

  useEffect(() => {
    try {
      localStorage.setItem(NARRATOR_VIEW_MODE_STORAGE_KEY, viewMode);
    } catch {
      // ignore storage errors
    }
  }, [viewMode]);

  const handleSortChange = useCallback(
    (nextField: NarratorSortField, nextDir: SortDirection) => {
      setSortField(nextField);
      setSortDir(nextDir);
      const next = new URLSearchParams(searchParams);
      if (nextField === 'name' && nextDir === 'asc') {
        next.delete('sort');
        next.delete('dir');
      } else {
        next.set('sort', nextField);
        next.set('dir', nextDir);
      }
      setSearchParams(next);
    },
    [searchParams, setSearchParams]
  );

  const handleColumnSort = useCallback(
    (field: NarratorSortField) => {
      if (sortField === field || (field === 'name' && sortField === 'last_first')) {
        handleSortChange(sortField, sortDir === 'asc' ? 'desc' : 'asc');
      } else {
        const option = NARRATOR_SORT_OPTIONS.find((o) => o.value === field);
        handleSortChange(field, option?.defaultDirection ?? 'asc');
      }
    },
    [handleSortChange, sortDir, sortField]
  );

  const sortedItems = useMemo(() => {
    const list = items.filter((n) => {
      if (filter === 'multiple_books') return n.bookCount >= 2;
      if (filter === 'single_book') return n.bookCount === 1;
      if (filter === 'duplicates') return duplicateNarratorIds.has(n.id);
      return true;
    });
    list.sort((a, b) => compareNarrators(a, b, sortField, sortDir));
    return list;
  }, [items, filter, duplicateNarratorIds, sortField, sortDir]);

  const gridContainerRef = useRef<HTMLDivElement | null>(null);
  const { width: gridWidth, windowWidth } = useContainerWidth(gridContainerRef);
  const columnCount = useMemo(
    () => computeGridColumnCount(gridWidth, cardSizePx, 16, 640, windowWidth),
    [gridWidth, cardSizePx, windowWidth]
  );
  const colWidth = gridWidth > 0 ? (gridWidth - (columnCount - 1) * 16) / columnCount : cardSizePx;
  const rowHeight = Math.round(colWidth + 48 + 16);
  const rowCount = Math.ceil(sortedItems.length / columnCount);

  const virtual = useWindowVirtualizer({
    count: viewMode === 'grid' && sortedItems.length > 0 ? rowCount : 0,
    rowHeight,
    containerRef: gridContainerRef,
    overscan: 4,
    resetKey: `${cardSizePx}:${columnCount}:${filter}:${sortField}:${sortDir}:${sortedItems.length}:${sortedItems[0]?.id ?? ''}`,
  });

  const listContainerRef = useRef<HTMLTableSectionElement | null>(null);
  const listVirtual = useWindowVirtualizer({
    count: viewMode === 'list' && sortedItems.length > 0 ? sortedItems.length : 0,
    rowHeight: 60,
    containerRef: listContainerRef,
    overscan: 8,
    resetKey: `${filter}:${sortField}:${sortDir}:${sortedItems.length}:${sortedItems[0]?.id ?? ''}`,
  });

  const renderSortIcon = (field: NarratorSortField) => {
    const isNameGroup = field === 'name' && (sortField === 'name' || sortField === 'last_first');
    if (sortField !== field && !isNameGroup) return null;
    return sortDir === 'asc' ? (
      <ArrowUp className="h-3 w-3 text-amber-400" />
    ) : (
      <ArrowDown className="h-3 w-3 text-amber-400" />
    );
  };

  return (
    <section className="space-y-4">
      <PageHeader
        singleRow
        left={<h1 className="truncate text-lg font-bold text-stone-100">Narrators</h1>}
        controls={
          <>
            <BrowseViewMenu
              onOpenChange={setViewMenuOpen}
              display={{
                viewMode,
                onViewModeChange: setViewMode,
                cardSizePx,
                canShrink,
                canGrow,
                onShrink: () => setCardSizePx((prev) => stepCardSize(prev, -1)),
                onGrow: () => setCardSizePx((prev) => stepCardSize(prev, 1)),
                itemLabel: 'narrator',
              }}
              sort={{
                options: NARRATOR_SORT_OPTIONS,
                value: sortField,
                direction: sortDir,
                onChange: handleSortChange,
              }}
              filter={
                items.length > 0
                  ? {
                      options: filterOptions,
                      value: filter,
                      defaultValue: 'all',
                      onChange: setFilter,
                    }
                  : undefined
              }
              ariaLabel="View, sort, and filter narrators"
              menuAriaLabel="Narrator view options"
            />

            {isAdmin && duplicateSourceNarrators.length > 0 && (
              <ToolbarMenu
                open={manageMenuOpen}
                onOpenChange={setManageMenuOpen}
                ariaLabel="Manage narrators"
                title="Manage narrators"
              >
                <ToolbarMenuSection label="Cleanup" first />
                <button
                  type="button"
                  role="menuitem"
                  disabled={!downloads.isOnline}
                  title={
                    !downloads.isOnline
                      ? 'Reconnect to merge duplicate narrators'
                      : 'Find and merge near-duplicate narrator names'
                  }
                  onClick={() => {
                    setManageMenuOpen(false);
                    setShowMergeDuplicates(true);
                  }}
                  className="group flex w-full items-center gap-2.5 px-3 py-2 text-left transition hover:bg-stone-800/90 focus:bg-stone-800/90 focus:outline-none disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-transparent"
                >
                  <span
                    aria-hidden="true"
                    className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-stone-800/80 text-stone-300 ring-1 ring-stone-700/80"
                  >
                    <GitMerge className="h-3.5 w-3.5" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center justify-between gap-2">
                      <span className="truncate text-xs font-medium text-stone-100 transition group-hover:text-amber-200 group-disabled:text-stone-300">
                        Find / Merge Duplicates
                      </span>
                      {duplicateGroups.length > 0 && (
                        <span className="shrink-0 rounded-full bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-amber-300">
                          {duplicateGroups.length}
                        </span>
                      )}
                    </span>
                    <span className="block truncate text-[11px] text-stone-400">
                      {!downloads.isOnline
                        ? 'Reconnect to merge narrators'
                        : duplicateGroups.length > 0
                          ? `${duplicateGroups.length} potential duplicate ${duplicateGroups.length === 1 ? 'group' : 'groups'} found`
                          : 'Combine near-duplicate narrator names'}
                    </span>
                  </span>
                </button>
              </ToolbarMenu>
            )}
          </>
        }
      />

      <BrowseSummaryBar
        summary={
          isFiltered
            ? `${sortedItems.length} of ${items.length}`
            : `${items.length} ${items.length === 1 ? 'Narrator' : 'Narrators'}`
        }
        sort={{
          options: NARRATOR_SORT_OPTIONS,
          value: sortField,
          direction: sortDir,
          onToggleDirection: () => handleSortChange(sortField, sortDir === 'asc' ? 'desc' : 'asc'),
        }}
      />

      {sortedItems.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-stone-800 bg-stone-900/30 px-6 py-16 text-center">
          <Mic className="mb-3 h-9 w-9 text-stone-600" />
          <p className="text-sm text-stone-400">
            {isFiltered ? 'No narrators match your current filter.' : 'No narrators found yet.'}
          </p>
        </div>
      ) : viewMode === 'list' ? (
        <div className="overflow-hidden rounded-2xl border border-stone-800/80 bg-stone-900/30">
          <table className="w-full table-fixed border-collapse text-left">
            <thead>
              <tr className="border-b border-stone-800 bg-stone-900/80 text-[11px] font-semibold uppercase tracking-wider text-stone-400">
                <th className="py-2.5 pl-4 pr-3">
                  <button
                    type="button"
                    onClick={() => handleColumnSort('name')}
                    className="inline-flex items-center gap-1 hover:text-stone-100"
                  >
                    <span>Narrator</span>
                    {renderSortIcon('name')}
                  </button>
                </th>
                <th className="hidden w-20 px-3 py-2.5 text-right sm:table-cell">
                  <button
                    type="button"
                    onClick={() => handleColumnSort('books')}
                    className="inline-flex items-center gap-1 hover:text-stone-100"
                  >
                    <span>Books</span>
                    {renderSortIcon('books')}
                  </button>
                </th>
                <th className="hidden w-28 py-2.5 pl-3 pr-4 text-right md:table-cell">
                  <button
                    type="button"
                    onClick={() => handleColumnSort('duration')}
                    className="inline-flex items-center gap-1 hover:text-stone-100"
                  >
                    <span>Duration</span>
                    {renderSortIcon('duration')}
                  </button>
                </th>
              </tr>
            </thead>
            <tbody ref={listContainerRef}>
              {listVirtual.topPadding > 0 && (
                <tr aria-hidden="true">
                  <td className="p-0" style={{ height: listVirtual.topPadding }} />
                </tr>
              )}
              {sortedItems
                .slice(listVirtual.startIndex, listVirtual.endIndex + 1)
                .map((narrator) => (
                  <tr
                    key={narrator.id}
                    onClick={() => navigate(paths.narratorDetail(narrator.id))}
                    className="cursor-pointer border-b border-stone-800/70 transition last:border-b-0 hover:bg-stone-900/70"
                  >
                    <td className="py-2 pl-4 pr-3">
                      <Link
                        to={paths.narratorDetail(narrator.id)}
                        onClick={(e) => e.stopPropagation()}
                        className="group flex items-center gap-3"
                      >
                        <div className="h-10 w-10 shrink-0 overflow-hidden rounded-lg bg-stone-950 ring-1 ring-stone-800/80">
                          <CoverCollage
                            books={narrator.previewBooks}
                            fallbackIcon="narrator"
                            coverVersions={coverVersions}
                          />
                        </div>
                        <div className="min-w-0">
                          <span className="block truncate text-sm font-medium text-stone-100 transition group-hover:text-amber-300">
                            {narrator.name}
                          </span>
                          <span className="block truncate text-xs text-stone-400 sm:hidden">
                            {narrator.bookCount} {narrator.bookCount === 1 ? 'book' : 'books'}
                            {narrator.totalDurationSec > 0
                              ? ` · ${formatDuration(narrator.totalDurationSec)}`
                              : ''}
                          </span>
                        </div>
                      </Link>
                    </td>
                    <td className="hidden whitespace-nowrap px-3 py-2 text-right text-xs tabular-nums text-stone-300 sm:table-cell">
                      {narrator.bookCount}
                    </td>
                    <td className="hidden whitespace-nowrap py-2 pl-3 pr-4 text-right text-xs tabular-nums text-stone-400 md:table-cell">
                      {narrator.totalDurationSec > 0
                        ? formatDuration(narrator.totalDurationSec)
                        : '—'}
                    </td>
                  </tr>
                ))}
              {listVirtual.bottomPadding > 0 && (
                <tr aria-hidden="true">
                  <td className="p-0" style={{ height: listVirtual.bottomPadding }} />
                </tr>
              )}
            </tbody>
          </table>
        </div>
      ) : (
        <div
          ref={gridContainerRef}
          style={{
            paddingTop: virtual.topPadding,
            paddingBottom: virtual.bottomPadding,
          }}
        >
          {Array.from(
            { length: Math.max(0, virtual.endIndex - virtual.startIndex + 1) },
            (_, offset) => {
              const rowIdx = virtual.startIndex + offset;
              const rowItems = sortedItems.slice(rowIdx * columnCount, (rowIdx + 1) * columnCount);
              const rowKey = rowItems[0]?.id ?? `row-${rowIdx}`;
              return (
                <div
                  key={rowKey}
                  style={{
                    gridTemplateColumns: `repeat(${columnCount}, minmax(0, 1fr))`,
                  }}
                  className={
                    rowIdx < rowCount - 1
                      ? 'mb-4 grid gap-4 overflow-visible'
                      : 'grid gap-4 overflow-visible'
                  }
                >
                  {rowItems.map((n) => (
                    <NarratorGridCard
                      key={n.id}
                      narrator={n}
                      detailPath={paths.narratorDetail(n.id)}
                      coverVersions={coverVersions}
                      priority={rowIdx < 5}
                    />
                  ))}
                </div>
              );
            }
          )}
        </div>
      )}

      {showMergeDuplicates && (
        <MergeDuplicateNarratorsModal
          narrators={duplicateSourceNarrators}
          onClose={() => setShowMergeDuplicates(false)}
          onMerged={(mergedIds) => {
            if (onNarratorsMerged) {
              onNarratorsMerged(mergedIds);
            } else {
              onNarratorsChanged?.();
            }
          }}
          onBatchJobUpdate={(job) => onBatchJobStarted?.(job)}
        />
      )}
    </section>
  );
}

const EMPTY_SELECTED_IDS = new Set<string>();
const NOOP_TOGGLE_SELECT = () => {};
const NOOP_VISIBLE_BOOKS = () => {};
const NARRATOR_LIBRARY_SCOPE_STORAGE_KEY = 'audiobook_narrator_library_scope';

export function NarratorDetailView({
  libraryId,
  libraries = [],
  seriesList = [],
  search = '',
  coverVersions,
  refreshKey: _refreshKey,
  activeBookId,
  isPlaying,
  onQuickPlay,
  onEntityUpdated,
  selection,
  selectionBatchActions,
  onToggleSelectBooks,
  isCheckingFileMetadata = false,
  onCheckFileMetadata,
  onBatchJobStarted,
}: {
  libraryId?: string;
  libraries?: LibrarySummary[];
  seriesList?: SeriesSummary[];
  search?: string;
  coverVersions: Record<string, number>;
  refreshKey: number;
  activeBookId: string | null;
  isPlaying: boolean;
  onQuickPlay: (book: BookSummary) => void;
  onEntityUpdated: () => void;
  selection?: BookSelectionProps;
  selectionBatchActions?: SelectionBatchActions;
  onToggleSelectBooks?: (books: BookSummary[]) => void;
  isCheckingFileMetadata?: boolean;
  onCheckFileMetadata?: (onlyUnchecked: boolean) => void;
  onBatchJobStarted?: (job: BatchJob) => void;
}) {
  const { id: narratorId } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { user } = useAuth();
  const { customSearchLinks, narratorDiscoveryIncludeHardcover, updatePreferences } =
    usePlayerPreferences();
  const queryClient = useAppQueryClient();
  const isAdmin = user?.role === 'admin';
  const audibleRegion = useMemo(() => readStoredAudibleRegion(), []);
  const hasMultipleLibraries = libraries.length > 1;
  const [libraryScope, setLibraryScope] = useState<DetailLibraryScope>(() =>
    readStoredDetailLibraryScope(NARRATOR_LIBRARY_SCOPE_STORAGE_KEY)
  );
  const effectiveLibraryScope: DetailLibraryScope = hasMultipleLibraries ? libraryScope : 'current';
  const queryLibraryId = effectiveLibraryScope === 'all' ? undefined : libraryId;
  const libraryNameMap = useMemo(
    () => (effectiveLibraryScope === 'all' ? buildLibraryNameMap(libraries) : undefined),
    [effectiveLibraryScope, libraries]
  );
  const handleLibraryScopeChange = useCallback((next: DetailLibraryScope) => {
    setLibraryScope(next);
    writeStoredDetailLibraryScope(NARRATOR_LIBRARY_SCOPE_STORAGE_KEY, next);
  }, []);

  const narratorQuery = useAppQuery({
    ...narratorDetailQueryOptions(narratorId ?? '', queryLibraryId),
    enabled: Boolean(narratorId),
    placeholderData: (prev) => (prev && prev.id === narratorId ? prev : undefined),
  });
  const detail = narratorId && narratorQuery.data?.id === narratorId ? narratorQuery.data : null;

  const audibleQueryKey = useMemo(
    () =>
      queryKeys.narrators.audibleMissing(narratorId ?? '', audibleRegion, queryLibraryId ?? null),
    [audibleRegion, narratorId, queryLibraryId]
  );
  const audibleQuery = useAppQuery<NarratorAudibleMissingResponse>({
    queryKey: audibleQueryKey,
    queryFn: ({ signal }) =>
      api.getNarratorAudibleMissing(narratorId ?? '', {
        region: audibleRegion,
        libraryId: queryLibraryId ?? undefined,
        includeHardcover: narratorDiscoveryIncludeHardcover,
        signal,
      }),
    enabled: false,
    staleTime: 10 * 60_000,
    gcTime: 30 * 60_000,
  });
  const audibleData =
    narratorId && audibleQuery.data?.narratorId === narratorId ? audibleQuery.data : null;

  const effectiveMissingItems = audibleData?.items ?? detail?.audibleMissingBooks ?? undefined;
  const effectiveCheckedAt = audibleData?.checkedAt ?? detail?.audibleCheckedAt ?? null;
  const effectiveIncludeHardcover =
    audibleData?.includeHardcover ?? detail?.audibleIncludeHardcover ?? null;

  const setDetail = useCallback(
    (updater: NarratorDetail | null | ((prev: NarratorDetail | null) => NarratorDetail | null)) => {
      if (!narratorId) return;
      const key = queryKeys.narrators.detail(narratorId, queryLibraryId);
      const next = queryClient.setQueryData<NarratorDetail | undefined>(key, (prev) => {
        const current = prev ?? null;
        const resolved = typeof updater === 'function' ? updater(current) : updater;
        return resolved ?? undefined;
      });
      if (next && next.id === narratorId) {
        writeSessionDetail(narratorSessionKey(narratorId, queryLibraryId), next);
      }
    },
    [narratorId, queryClient, queryLibraryId]
  );

  const ambientCover = useMemo(() => {
    const firstWithCover = detail?.books.find((b) => Boolean(b.coverUrl)) ?? null;
    if (!firstWithCover?.coverUrl) return { src: null, palette: null };
    return {
      src: buildCoverUrl(firstWithCover.coverUrl, {
        version: coverVersions[firstWithCover.id] ?? 0,
        size: 'thumb',
      }),
      palette: firstWithCover.coverPalette ?? null,
    };
  }, [detail?.books, coverVersions]);
  usePageAmbientCover(ambientCover.src, ambientCover.palette);
  useHeaderBackAction({ to: libraryPaths(libraryId).narrators, label: 'Back to Narrators' });
  const loading = Boolean(narratorId) && narratorQuery.isLoading && !detail;
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(detail?.name ?? '');
  const [saving, setSaving] = useState(false);
  const [checkingProviders, setCheckingProviders] = useState(false);
  const [showProvidersModal, setShowProvidersModal] = useState(false);
  const [showMissing, setShowMissing] = useState(true);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const setError = setActionError;
  const error =
    actionError ??
    (narratorQuery.isError && !detail
      ? narratorQuery.error instanceof ApiError
        ? narratorQuery.error.message
        : 'Failed to load narrator'
      : null);
  const loadedNarratorIdRef = useRef<string | null>(detail?.id ?? null);
  const editingRef = useRef(editing);
  editingRef.current = editing;

  useEffect(() => {
    if (!narratorId) return;
    if (loadedNarratorIdRef.current !== narratorId) {
      loadedNarratorIdRef.current = detail?.id ?? narratorId;
      setEditing(false);
      editingRef.current = false;
      setActionError(null);
      setStatusMsg(null);
      setCheckingProviders(false);
      setShowProvidersModal(false);
      setShowDeleteConfirm(false);
      setShowMissing(true);
    }
  }, [detail?.id, narratorId]);

  useEffect(() => {
    if (!detail) return;
    const isSwitch = loadedNarratorIdRef.current !== detail.id;
    loadedNarratorIdRef.current = detail.id;
    if (isSwitch || !editingRef.current) {
      setName(detail.name);
    }
  }, [detail]);

  const downloads = useDownloads();
  const canDownload = canUserDownload(user);
  const [showDownloadModal, setShowDownloadModal] = useState(false);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);

  const downloadSummary = useMemo(
    () =>
      detail && detail.books.length > 0
        ? summarizeSeriesDownloads(detail.books, downloads.getDownload, false)
        : null,
    [detail, downloads]
  );

  const narratorMissingEntries = useMemo(
    () => buildAuthorMissingBookItems(effectiveMissingItems, customSearchLinks),
    [effectiveMissingItems, customSearchLinks]
  );

  const narratorReleasedMissingCount = useMemo(
    () => narratorMissingEntries.filter((entry) => !entry.missing.isUpcoming).length,
    [narratorMissingEntries]
  );

  const narratorUpcomingCount = useMemo(
    () => narratorMissingEntries.filter((entry) => entry.missing.isUpcoming).length,
    [narratorMissingEntries]
  );

  const handleCheckProviders = async () => {
    if (!detail || checkingProviders) return;
    const targetNarratorId = detail.id;
    setCheckingProviders(true);
    setError(null);
    setStatusMsg(null);
    try {
      const res = await api.refreshNarratorAudibleMissing(targetNarratorId, {
        region: audibleRegion,
        libraryId: queryLibraryId ?? undefined,
        includeHardcover: narratorDiscoveryIncludeHardcover,
      });
      if (loadedNarratorIdRef.current !== targetNarratorId) return;
      queryClient.setQueryData(audibleQueryKey, res);
      setDetail((prev) =>
        prev && prev.id === targetNarratorId
          ? {
              ...prev,
              audibleMissingCount: res.missingCount,
              audibleCheckedAt: res.checkedAt,
              audibleCheckedRegion: res.region,
              audibleIncludeHardcover: res.includeHardcover ?? false,
              audibleMissingBooks: res.items,
            }
          : prev
      );
      setShowProvidersModal(false);
      setShowMissing(true);
      const sourceLabel = res.includeHardcover ? 'Audible and Hardcover' : 'Audible';
      if (res.missingCount > 0 && res.upcomingCount > 0) {
        setStatusMsg(
          `Found ${res.missingCount} missing ${res.missingCount === 1 ? 'book' : 'books'} and ${res.upcomingCount} upcoming ${res.upcomingCount === 1 ? 'release' : 'releases'} on ${sourceLabel}.`
        );
      } else if (res.missingCount > 0) {
        setStatusMsg(
          `Found ${res.missingCount} missing ${res.missingCount === 1 ? 'book' : 'books'} on ${sourceLabel}.`
        );
      } else if (res.upcomingCount > 0) {
        setStatusMsg(
          `No released missing books found on ${sourceLabel} (${res.upcomingCount} upcoming ${res.upcomingCount === 1 ? 'release' : 'releases'}).`
        );
      } else {
        setStatusMsg(`No missing or upcoming books found on ${sourceLabel} for this narrator.`);
      }
    } catch (err) {
      if (loadedNarratorIdRef.current !== targetNarratorId) return;
      setShowProvidersModal(false);
      setError(err instanceof ApiError ? err.message : 'Provider lookup failed');
    } finally {
      if (loadedNarratorIdRef.current === targetNarratorId) {
        setCheckingProviders(false);
      }
    }
  };

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    if (!detail) return;
    setSaving(true);
    setError(null);
    try {
      const updated = await api.updateNarrator(detail.id, {
        name: name.trim() || detail.name,
      });
      setDetail((prev) => (prev ? { ...prev, name: updated.name } : prev));
      setEditing(false);
      onEntityUpdated();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to update narrator');
    } finally {
      setSaving(false);
    }
  };

  if (loading && !detail) {
    return <PageLoadingPlaceholder active={true} variant="detail" />;
  }
  if (!detail) {
    return <p className="text-sm text-rose-300">{error ?? 'Narrator not found'}</p>;
  }

  const showNarratorDownloads = Boolean(
    downloadSummary && hasOfflineDownloadAction(downloadSummary, detail.books.length, canDownload)
  );
  const hasDiscoveredBooks = narratorReleasedMissingCount > 0 || narratorUpcomingCount > 0;
  const discoveredCountLabel =
    narratorReleasedMissingCount > 0 && narratorUpcomingCount > 0
      ? `${narratorReleasedMissingCount} missing · ${narratorUpcomingCount} upcoming`
      : narratorUpcomingCount > 0
        ? `${narratorUpcomingCount} upcoming`
        : `${narratorReleasedMissingCount} missing`;

  const narratorManageMenu = {
    label: checkingProviders
      ? 'Checking Providers…'
      : downloadSummary?.isDownloading
        ? `Downloading ${downloadSummary.activePercent}%`
        : 'Manage',
    ariaLabel: `Manage ${detail.name}`,
    title: 'Manage narrator',
    busy: checkingProviders || Boolean(downloadSummary?.isDownloading),
    active: editing || (showMissing && hasDiscoveredBooks),
    renderItems: (closeMenu: () => void) => (
      <>
        {showNarratorDownloads && downloadSummary && (
          <>
            <ToolbarMenuSection label="Downloads" first />
            <OfflineDownloadMenuItem
              summary={downloadSummary}
              isOnline={downloads.isOnline}
              canDownload={canDownload}
              entityLabel="Narrator"
              onOpenModal={() => setShowDownloadModal(true)}
              onCancelDownloads={() =>
                void downloads.cancelDownloads(downloadSummary.activeBooks.map((b) => b.id))
              }
              onCloseMenu={closeMenu}
            />
            <DownloadZipMenuItem
              availableBookIds={downloadSummary.availableBooks.map((b) => b.id)}
              isOnline={downloads.isOnline}
              canDownload={canDownload}
              onCloseMenu={closeMenu}
            />
          </>
        )}

        <ToolbarMenuSection label="Metadata & Matching" first={!showNarratorDownloads} />
        <button
          type="button"
          role="menuitem"
          disabled={checkingProviders || !downloads.isOnline}
          onClick={() => {
            closeMenu();
            setShowProvidersModal(true);
          }}
          className="group flex w-full items-center gap-2.5 px-3 py-2 text-left transition hover:bg-stone-800/90 focus:bg-stone-800/90 focus:outline-none disabled:cursor-not-allowed disabled:opacity-50"
        >
          <span
            aria-hidden="true"
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-amber-500/15 text-amber-400 ring-1 ring-amber-500/25"
          >
            {checkingProviders ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : effectiveCheckedAt ? (
              <RefreshCw className="h-3.5 w-3.5" />
            ) : (
              <Search className="h-3.5 w-3.5" />
            )}
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-xs font-medium text-stone-100 group-hover:text-amber-200">
              {checkingProviders
                ? 'Checking Providers…'
                : effectiveCheckedAt
                  ? 'Refresh Missing Books'
                  : 'Check for Books'}
            </span>
            <span className="block truncate text-[11px] text-stone-400">
              {!downloads.isOnline
                ? 'Requires an internet connection'
                : effectiveCheckedAt
                  ? `Checked ${new Date(effectiveCheckedAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`
                  : 'Find missing & upcoming books by this narrator'}
            </span>
          </span>
        </button>

        {hasDiscoveredBooks && (
          <button
            type="button"
            role="menuitemcheckbox"
            aria-checked={showMissing}
            onClick={() => {
              closeMenu();
              setShowMissing((v) => !v);
            }}
            className={`group flex w-full items-center gap-2.5 px-3 py-2 text-left transition focus:outline-none ${
              showMissing
                ? 'bg-amber-500/10 hover:bg-amber-500/15 focus:bg-amber-500/15'
                : 'hover:bg-stone-800/90 focus:bg-stone-800/90'
            }`}
          >
            <span
              aria-hidden="true"
              className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ring-1 ${
                showMissing
                  ? 'bg-amber-500/15 text-amber-300 ring-amber-500/30'
                  : 'bg-stone-800 text-stone-300 ring-stone-700/80'
              }`}
            >
              {showMissing ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
            </span>
            <span className="min-w-0 flex-1">
              <span
                className={`block truncate text-xs font-medium transition ${
                  showMissing ? 'text-amber-200' : 'text-stone-100 group-hover:text-amber-200'
                }`}
              >
                {showMissing ? 'Hide Missing Books' : 'Show Missing Books'}
              </span>
              <span className="block truncate text-[11px] text-stone-400">
                {discoveredCountLabel}
              </span>
            </span>
            {showMissing && (
              <span className="shrink-0 rounded-full bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-amber-300 ring-1 ring-amber-500/30">
                Shown
              </span>
            )}
          </button>
        )}

        {isAdmin && (
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              closeMenu();
              if (editing) {
                setName(detail.name);
              }
              setEditing((v) => !v);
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
                  editing ? 'text-amber-200' : 'text-stone-100 group-hover:text-amber-200'
                }`}
              >
                {editing ? 'Close Editor' : 'Rename Narrator'}
              </span>
              <span className="block truncate text-[11px] text-stone-400">
                {editing
                  ? 'Close the inline narrator rename form'
                  : 'Rename this narrator globally'}
              </span>
            </span>
            {editing && (
              <span className="shrink-0 rounded-full bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-amber-300 ring-1 ring-amber-500/30">
                Open
              </span>
            )}
          </button>
        )}

        {isAdmin && detail.books.length > 0 && (
          <>
            <ToolbarMenuSection label="Danger Zone" danger />
            <button
              type="button"
              role="menuitem"
              disabled={!downloads.isOnline}
              title={
                !downloads.isOnline
                  ? 'Reconnect to delete books'
                  : `Delete all ${detail.books.length} ${detail.books.length === 1 ? 'book' : 'books'} via Recycle Bin or permanently`
              }
              onClick={() => {
                closeMenu();
                setShowDeleteConfirm(true);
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
                  {!downloads.isOnline
                    ? 'Reconnect to delete books'
                    : `Move ${detail.books.length === 1 ? '1 book' : `all ${detail.books.length} books`} to Recycle Bin or delete`}
                </span>
              </span>
            </button>
          </>
        )}
      </>
    ),
  };

  const narratorBeforeContent =
    error || statusMsg || (isAdmin && editing) ? (
      <div className="space-y-3">
        {error && (
          <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-300">
            {error}
          </div>
        )}

        {statusMsg && (
          <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-200">
            {statusMsg}
          </div>
        )}

        {isAdmin && editing && (
          <form
            onSubmit={handleSave}
            className="flex flex-wrap items-end gap-3 rounded-2xl border border-stone-800 bg-stone-900/60 p-4"
          >
            <div className="min-w-[240px] flex-1">
              <label htmlFor="narrator-edit-name" className="mb-1 block text-xs text-stone-400">
                Narrator Name (renames globally)
              </label>
              <ClearableInput
                id="narrator-edit-name"
                name="narratorName"
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                onClear={() => setName('')}
                clearLabel="Clear narrator name"
                className="w-full rounded-lg border border-stone-700 bg-stone-950 px-3 py-2 text-sm text-stone-100 outline-none focus:border-amber-500"
              />
            </div>
            <button
              type="submit"
              disabled={saving || !name.trim() || name.trim() === detail.name.trim()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-4 py-2 text-xs font-semibold text-stone-950 hover:bg-amber-400 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {saving ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Save className="h-3.5 w-3.5" />
              )}
              Save
            </button>
          </form>
        )}
      </div>
    ) : null;

  return (
    <div className="pb-8">
      <LibraryPage
        books={detail.books}
        seriesList={seriesList}
        libraryId={libraryId ?? null}
        search={search}
        isAdmin={isAdmin}
        coverVersions={coverVersions}
        activeBookId={activeBookId}
        isPlaying={isPlaying}
        onQuickPlay={onQuickPlay}
        selectedIds={selection?.selectedIds ?? EMPTY_SELECTED_IDS}
        selectionMode={selection?.selectionMode}
        selectionBatchActions={selectionBatchActions}
        onToggleSelect={selection?.onToggleSelect ?? NOOP_TOGGLE_SELECT}
        onToggleSelectBooks={onToggleSelectBooks ?? NOOP_VISIBLE_BOOKS}
        onVisibleBooksChange={selection?.onVisibleBooksChange ?? NOOP_VISIBLE_BOOKS}
        isCheckingFileMetadata={isCheckingFileMetadata}
        onCheckFileMetadata={onCheckFileMetadata}
        heading={detail.name}
        beforeContent={narratorBeforeContent}
        customManageMenu={narratorManageMenu}
        persistFilters={false}
        hideNarratorFilter
        storageKeyPrefix="audiobook_narrator"
        authorMissingBooks={showMissing ? narratorMissingEntries : []}
        allowUnmonitorMissing={false}
        enableMissingDiscoveryControls
        libraryScopeControl={
          hasMultipleLibraries
            ? {
                value: effectiveLibraryScope,
                onChange: handleLibraryScopeChange,
              }
            : undefined
        }
        libraryNameMap={libraryNameMap}
        emptyMessage={
          detail.books.length === 0
            ? effectiveLibraryScope === 'all'
              ? 'No audiobooks found for this narrator across your libraries.'
              : 'No audiobooks found for this narrator in this library.'
            : 'No audiobooks match your current filter.'
        }
      />

      {showProvidersModal && (
        <CheckNarratorProvidersModal
          open={showProvidersModal}
          narratorName={detail.name}
          bookCount={detail.books.length}
          audibleRegion={audibleRegion}
          checkedAt={effectiveCheckedAt}
          lastCheckedIncludedHardcover={effectiveIncludeHardcover}
          includeHardcover={narratorDiscoveryIncludeHardcover}
          submitting={checkingProviders}
          onToggleIncludeHardcover={(enabled) =>
            updatePreferences({ narratorDiscoveryIncludeHardcover: enabled })
          }
          onClose={() => setShowProvidersModal(false)}
          onConfirm={() => void handleCheckProviders()}
        />
      )}

      {showDownloadModal && (
        <SeriesDownloadModal
          entityLabel="Narrator"
          seriesName={detail.name}
          books={detail.books}
          onClose={() => setShowDownloadModal(false)}
        />
      )}

      {showDeleteConfirm && detail.books.length > 0 && (
        <BatchDeleteModal
          books={detail.books}
          title={`Delete All Books by "${detail.name}"?`}
          batchLabel={`Narrator: ${detail.name}`}
          onClose={() => setShowDeleteConfirm(false)}
          onJobStarted={(job) => {
            setShowDeleteConfirm(false);
            onBatchJobStarted?.(job);
            void navigate(libraryPaths(libraryId).narrators, { replace: true });
          }}
        />
      )}
    </div>
  );
}
