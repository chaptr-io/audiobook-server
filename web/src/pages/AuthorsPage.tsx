import { GitMerge, ImagePlus, Loader2, Search, Sparkles, X } from 'lucide-react';
import { useCallback, useDeferredValue, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { BatchMatchAuthorsModal } from '../components/batch/BatchMatchAuthorsModal';
import { AuthorsGridView, AuthorsTableView } from '../components/library/BrowseViews';
import {
  type CheckAudibleScope,
  CheckAudibleScopeModal,
} from '../components/library/CheckAudibleScopeModal';
import {
  findDuplicateAuthorGroups,
  MergeDuplicateAuthorsModal,
} from '../components/library/MergeDuplicateAuthorsModal';
import { NormalizeAuthorRolesModal } from '../components/library/NormalizeAuthorRolesModal';
import { FilterDropdown } from '../components/ui/FilterDropdown';
import { SortDropdown, type SortDropdownOption } from '../components/ui/SortDropdown';
import { StickyToolbar } from '../components/ui/StickyToolbar';
import { ToolbarDisplaySection } from '../components/ui/ToolbarDisplaySection';
import { ToolbarMenu, ToolbarMenuSection } from '../components/ui/ToolbarMenu';
import { useDownloads } from '../context/DownloadsContext';
import { ApiError, api } from '../lib/api';
import {
  CARD_SIZE_STEPS,
  readStoredCardSize,
  stepCardSize,
  writeStoredCardSize,
} from '../lib/card-size';
import { type AuthorSortField, compareAuthors, type SortDirection } from '../lib/sort';
import type { AuthorSummary, BatchJob } from '../types/api';

type AuthorFilter = 'all' | 'missing_photo' | 'has_photo' | 'in_progress' | 'finished';

const SORT_FIELD_STORAGE_KEY = 'audiobook_authors_sort_field';
const SORT_DIR_STORAGE_KEY = 'audiobook_authors_sort_dir';
const CARD_SIZE_STORAGE_KEY = 'audiobook_authors_card_size';
const VIEW_MODE_STORAGE_KEY = 'audiobook_authors_view_mode';

const AUTHOR_SORT_OPTIONS: Array<SortDropdownOption<AuthorSortField>> = [
  { value: 'name', label: 'Author (First Last)', defaultDirection: 'asc' },
  { value: 'last_first', label: 'Author (Last, First)', defaultDirection: 'asc' },
  { value: 'books', label: 'Number of Books', defaultDirection: 'desc' },
  { value: 'duration', label: 'Total Duration', defaultDirection: 'desc' },
  { value: 'added', label: 'Added At', defaultDirection: 'desc' },
  { value: 'updated', label: 'Updated At', defaultDirection: 'desc' },
];

function isValidAuthorFilter(val: string | null): val is AuthorFilter {
  return (
    val === 'all' ||
    val === 'missing_photo' ||
    val === 'has_photo' ||
    val === 'in_progress' ||
    val === 'finished'
  );
}

function isValidAuthorSortField(val: string | null): val is AuthorSortField {
  return (
    val === 'name' ||
    val === 'last_first' ||
    val === 'books' ||
    val === 'duration' ||
    val === 'added' ||
    val === 'updated'
  );
}

interface AuthorsPageProps {
  authors: AuthorSummary[];
  search: string;
  libraryId?: string | null;
  libraryName?: string | null;
  coverVersions: Record<string, number>;
  isAdmin: boolean;
  onBatchJobStarted: (job: BatchJob) => void;
  onAuthorsChanged: (toastMessage?: string) => void;
  onAuthorsMerged?: (mergedIds: string[]) => void;
}

export function AuthorsPage({
  authors,
  search,
  libraryId,
  libraryName = null,
  coverVersions,
  isAdmin,
  onBatchJobStarted,
  onAuthorsChanged,
  onAuthorsMerged,
}: AuthorsPageProps) {
  const [searchParams, setSearchParams] = useSearchParams();

  const urlSortField = searchParams.get('sort');
  const urlSortDir = searchParams.get('dir');
  const urlFilter = searchParams.get('filter');

  const [defaultSortField, setDefaultSortField] = useState<AuthorSortField>(() => {
    try {
      const saved = localStorage.getItem(SORT_FIELD_STORAGE_KEY);
      return isValidAuthorSortField(saved) ? saved : 'name';
    } catch {
      return 'name';
    }
  });

  const [defaultSortDir, setDefaultSortDir] = useState<SortDirection>(() => {
    try {
      const saved = localStorage.getItem(SORT_DIR_STORAGE_KEY);
      return saved === 'desc' ? 'desc' : 'asc';
    } catch {
      return 'asc';
    }
  });

  const sortField: AuthorSortField = isValidAuthorSortField(urlSortField)
    ? urlSortField
    : defaultSortField;
  const sortDir: SortDirection =
    urlSortDir === 'asc' || urlSortDir === 'desc' ? urlSortDir : defaultSortDir;
  const filter: AuthorFilter = isValidAuthorFilter(urlFilter) ? urlFilter : 'all';

  const setSortField = useCallback(
    (nextField: AuthorSortField) => {
      setDefaultSortField(nextField);
      setSearchParams((prev) => {
        const next = new URLSearchParams(prev);
        next.set('sort', nextField);
        return next;
      });
    },
    [setSearchParams]
  );

  const setSortDir = useCallback(
    (nextDir: SortDirection) => {
      setDefaultSortDir(nextDir);
      setSearchParams((prev) => {
        const next = new URLSearchParams(prev);
        next.set('dir', nextDir);
        return next;
      });
    },
    [setSearchParams]
  );

  const setFilter = useCallback(
    (nextFilter: AuthorFilter) => {
      setSearchParams((prev) => {
        const next = new URLSearchParams(prev);
        if (nextFilter === 'all') next.delete('filter');
        else next.set('filter', nextFilter);
        return next;
      });
    },
    [setSearchParams]
  );

  const [cardSizePx, setCardSizePx] = useState<number>(() =>
    readStoredCardSize(CARD_SIZE_STORAGE_KEY)
  );

  const [viewMode, setViewMode] = useState<'grid' | 'list'>(() => {
    try {
      const saved = localStorage.getItem(VIEW_MODE_STORAGE_KEY);
      return saved === 'list' ? 'list' : 'grid';
    } catch {
      return 'grid';
    }
  });

  const downloads = useDownloads();
  const [showBatchMatch, setShowBatchMatch] = useState(false);
  const [showMergeDuplicates, setShowMergeDuplicates] = useState(false);
  const [showNormalizeRoles, setShowNormalizeRoles] = useState(false);
  const [manageMenuOpen, setManageMenuOpen] = useState(false);
  const [startingMissingPhotos, setStartingMissingPhotos] = useState(false);
  const [startingAudibleCheck, setStartingAudibleCheck] = useState(false);
  const [audibleScopeModalOpen, setAudibleScopeModalOpen] = useState(false);
  const [manageError, setManageError] = useState<string | null>(null);

  useEffect(() => {
    try {
      localStorage.setItem(SORT_FIELD_STORAGE_KEY, sortField);
      localStorage.setItem(SORT_DIR_STORAGE_KEY, sortDir);
    } catch {
      // ignore storage errors
    }
  }, [sortDir, sortField]);

  useEffect(() => {
    writeStoredCardSize(CARD_SIZE_STORAGE_KEY, cardSizePx);
  }, [cardSizePx]);

  useEffect(() => {
    try {
      localStorage.setItem(VIEW_MODE_STORAGE_KEY, viewMode);
    } catch {
      // ignore storage errors
    }
  }, [viewMode]);

  const handleColumnSort = useCallback(
    (field: AuthorSortField) => {
      if (sortField === field || (field === 'name' && sortField === 'last_first')) {
        setSortDir(sortDir === 'asc' ? 'desc' : 'asc');
      } else {
        const option = AUTHOR_SORT_OPTIONS.find((o) => o.value === field);
        setSortField(field);
        setSortDir(option?.defaultDirection ?? 'asc');
      }
    },
    [setSortDir, setSortField, sortDir, sortField]
  );

  const counts = useMemo(() => {
    let missingPhoto = 0;
    let hasPhoto = 0;
    let inProgress = 0;
    let finished = 0;

    for (const a of authors) {
      if (a.imageUrl) hasPhoto++;
      else missingPhoto++;

      if (a.bookCount > 0 && a.completedCount >= a.bookCount) {
        finished++;
      } else if (a.completedCount > 0) {
        inProgress++;
      }
    }

    return { missingPhoto, hasPhoto, inProgress, finished };
  }, [authors]);

  const deferredSearch = useDeferredValue(search);

  const visibleAuthors = useMemo(() => {
    const q = deferredSearch.trim().toLowerCase();
    const filtered = authors.filter((a) => {
      if (filter === 'missing_photo' && a.imageUrl) return false;
      if (filter === 'has_photo' && !a.imageUrl) return false;
      if (filter === 'in_progress') {
        if (a.completedCount <= 0 || a.completedCount >= a.bookCount) return false;
      }
      if (filter === 'finished') {
        if (a.bookCount === 0 || a.completedCount < a.bookCount) return false;
      }
      if (q && !a.name.toLowerCase().includes(q)) return false;
      return true;
    });

    filtered.sort((a, b) => compareAuthors(a, b, sortField, sortDir));
    return filtered;
  }, [authors, deferredSearch, filter, sortDir, sortField]);

  const sizeStepIdx = CARD_SIZE_STEPS.indexOf(cardSizePx as (typeof CARD_SIZE_STEPS)[number]);
  const canShrink = sizeStepIdx > 0;
  const canGrow = sizeStepIdx !== -1 && sizeStepIdx < CARD_SIZE_STEPS.length - 1;

  const filterPills: Array<{ key: AuthorFilter; label: string; count?: number }> = [
    { key: 'all', label: 'All Authors' },
    { key: 'missing_photo', label: 'Missing Photo', count: counts.missingPhoto },
    { key: 'has_photo', label: 'Has Photo', count: counts.hasPhoto },
    ...(counts.inProgress > 0
      ? [{ key: 'in_progress' as const, label: 'In Progress', count: counts.inProgress }]
      : []),
    ...(counts.finished > 0
      ? [{ key: 'finished' as const, label: 'Finished', count: counts.finished }]
      : []),
  ];

  const isFiltered = filter !== 'all' || search.trim().length > 0;
  const emptyMessage = isFiltered ? 'No authors match your current filter.' : 'No authors found.';

  const duplicateGroups = useMemo(
    () =>
      isAdmin && (manageMenuOpen || showMergeDuplicates) ? findDuplicateAuthorGroups(authors) : [],
    [authors, isAdmin, manageMenuOpen, showMergeDuplicates]
  );

  const handleStartMatchMissingPhotos = useCallback(async () => {
    if (startingMissingPhotos || !downloads.isOnline) return;
    const missingIds = authors.filter((a) => !a.imageUrl).map((a) => a.id);
    if (missingIds.length === 0) return;

    setStartingMissingPhotos(true);
    setManageError(null);
    try {
      const job = await api.batchMatchAuthors({
        authorIds: missingIds,
        libraryId: libraryId ?? undefined,
        region: 'us',
        overwriteImage: false,
        overwriteBio: false,
      });
      onBatchJobStarted(job);
    } catch (err) {
      setManageError(err instanceof ApiError ? err.message : 'Failed to start author matching');
    } finally {
      setStartingMissingPhotos(false);
    }
  }, [authors, downloads.isOnline, libraryId, onBatchJobStarted, startingMissingPhotos]);

  const handleStartCheckAuthorsAudible = useCallback(
    async (scope: CheckAudibleScope) => {
      if (startingAudibleCheck || !downloads.isOnline) return;
      setStartingAudibleCheck(true);
      setManageError(null);
      try {
        const job = await api.startCheckAuthorsAudible({
          libraryId: scope === 'current' ? (libraryId ?? undefined) : undefined,
        });
        setAudibleScopeModalOpen(false);
        onBatchJobStarted(job);
      } catch (err) {
        setAudibleScopeModalOpen(false);
        setManageError(err instanceof ApiError ? err.message : 'Failed to start Audible check');
      } finally {
        setStartingAudibleCheck(false);
      }
    },
    [downloads.isOnline, libraryId, onBatchJobStarted, startingAudibleCheck]
  );

  return (
    <section className="space-y-4">
      <StickyToolbar
        singleRow
        left={<h1 className="truncate text-lg font-bold text-stone-100">Authors</h1>}
        controls={
          <>
            <ToolbarMenu
              open={manageMenuOpen}
              onOpenChange={setManageMenuOpen}
              label={
                startingAudibleCheck ? 'Checking…' : startingMissingPhotos ? 'Matching…' : 'Manage'
              }
              ariaLabel={
                startingAudibleCheck
                  ? 'Checking authors on Audible'
                  : startingMissingPhotos
                    ? 'Matching missing author photos'
                    : 'Manage authors'
              }
              title="Manage & View Options"
              busy={startingAudibleCheck || startingMissingPhotos}
            >
              <ToolbarDisplaySection
                viewMode={viewMode}
                onViewModeChange={setViewMode}
                cardSizePx={cardSizePx}
                canShrink={canShrink}
                canGrow={canGrow}
                onShrink={() => setCardSizePx((prev) => stepCardSize(prev, -1))}
                onGrow={() => setCardSizePx((prev) => stepCardSize(prev, 1))}
                itemLabel="author"
              />
              {isAdmin && authors.length > 0 && (
                <>
                  <ToolbarMenuSection label="Metadata & Matching" />
                  <button
                    type="button"
                    role="menuitem"
                    disabled={!downloads.isOnline}
                    title={
                      !downloads.isOnline
                        ? 'Reconnect to match authors'
                        : 'Configure region and overwrite options for batch author matching'
                    }
                    onClick={() => {
                      setManageMenuOpen(false);
                      setShowBatchMatch(true);
                    }}
                    className="group flex w-full items-center gap-2.5 px-3 py-2 text-left transition hover:bg-stone-800/90 focus:bg-stone-800/90 focus:outline-none disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-transparent"
                  >
                    <span
                      aria-hidden="true"
                      className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-amber-500/15 text-amber-400 ring-1 ring-amber-500/25"
                    >
                      <Sparkles className="h-3.5 w-3.5" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-xs font-medium text-stone-100 transition group-hover:text-amber-200 group-disabled:text-stone-300">
                        Match All Authors
                      </span>
                      <span className="block truncate text-[11px] text-stone-400">
                        {!downloads.isOnline
                          ? 'Reconnect to match authors'
                          : 'Fetch photos & bios from Audnexus'}
                      </span>
                    </span>
                  </button>

                  <button
                    type="button"
                    role="menuitem"
                    disabled={
                      startingMissingPhotos || counts.missingPhoto === 0 || !downloads.isOnline
                    }
                    title={
                      !downloads.isOnline
                        ? 'Reconnect to match authors'
                        : counts.missingPhoto === 0
                          ? 'All authors already have a photo'
                          : `Fetch photos for ${counts.missingPhoto} authors missing one`
                    }
                    onClick={() => {
                      setManageMenuOpen(false);
                      void handleStartMatchMissingPhotos();
                    }}
                    className="group flex w-full items-center gap-2.5 px-3 py-2 text-left transition hover:bg-stone-800/90 focus:bg-stone-800/90 focus:outline-none disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-transparent"
                  >
                    <span
                      aria-hidden="true"
                      className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-stone-800/80 text-stone-300 ring-1 ring-stone-700/80"
                    >
                      {startingMissingPhotos ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin text-amber-400" />
                      ) : (
                        <ImagePlus className="h-3.5 w-3.5" />
                      )}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center justify-between gap-2">
                        <span className="truncate text-xs font-medium text-stone-100 transition group-hover:text-amber-200 group-disabled:text-stone-300">
                          {startingMissingPhotos
                            ? 'Matching Missing Photos…'
                            : 'Match Missing Photos'}
                        </span>
                        {counts.missingPhoto > 0 && (
                          <span className="shrink-0 rounded-full bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-amber-300">
                            {counts.missingPhoto}
                          </span>
                        )}
                      </span>
                      <span className="block truncate text-[11px] text-stone-400">
                        {!downloads.isOnline
                          ? 'Reconnect to match authors'
                          : counts.missingPhoto === 0
                            ? 'All authors already have a photo'
                            : 'Quick-match authors without a portrait'}
                      </span>
                    </span>
                  </button>

                  <div className="my-1 border-t border-stone-800/80" />

                  <button
                    type="button"
                    role="menuitem"
                    disabled={startingAudibleCheck || !downloads.isOnline}
                    title={
                      !downloads.isOnline
                        ? 'Reconnect to check authors on Audible'
                        : 'Check all authors on Audible for missing released books'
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
                        {!downloads.isOnline
                          ? 'Reconnect to check Audible'
                          : 'Find missing books across all authors'}
                      </span>
                    </span>
                  </button>

                  <ToolbarMenuSection label="Cleanup" />

                  <button
                    type="button"
                    role="menuitem"
                    disabled={!downloads.isOnline}
                    title={
                      !downloads.isOnline
                        ? 'Reconnect to merge duplicate authors'
                        : 'Find and merge near-duplicate author names'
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
                          ? 'Reconnect to merge authors'
                          : duplicateGroups.length > 0
                            ? `${duplicateGroups.length} potential duplicate ${duplicateGroups.length === 1 ? 'group' : 'groups'} found`
                            : 'Combine near-duplicate author names'}
                      </span>
                    </span>
                  </button>

                  <button
                    type="button"
                    role="menuitem"
                    disabled={!downloads.isOnline}
                    title={
                      !downloads.isOnline
                        ? 'Reconnect to normalize author roles'
                        : 'Standardize author role suffixes like "- translated by" to "- translator"'
                    }
                    onClick={() => {
                      setManageMenuOpen(false);
                      setShowNormalizeRoles(true);
                    }}
                    className="group flex w-full items-center gap-2.5 px-3 py-2 text-left transition hover:bg-stone-800/90 focus:bg-stone-800/90 focus:outline-none disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-transparent"
                  >
                    <span
                      aria-hidden="true"
                      className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-stone-800/80 text-stone-300 ring-1 ring-stone-700/80"
                    >
                      <Sparkles className="h-3.5 w-3.5" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-xs font-medium text-stone-100 transition group-hover:text-amber-200 group-disabled:text-stone-300">
                        Normalize Author Roles
                      </span>
                      <span className="block truncate text-[11px] text-stone-400">
                        {!downloads.isOnline
                          ? 'Reconnect to normalize roles'
                          : 'Clean up "- translated by", "- edited by", etc.'}
                      </span>
                    </span>
                  </button>
                </>
              )}
            </ToolbarMenu>

            {/* Filter dropdown */}
            {authors.length > 0 && (
              <FilterDropdown
                options={filterPills}
                value={filter}
                defaultValue="all"
                onChange={setFilter}
                ariaLabel="Filter authors"
                menuAriaLabel="Filter authors"
              />
            )}

            {/* Click-twice-to-reverse Sort dropdown */}
            <SortDropdown
              options={AUTHOR_SORT_OPTIONS}
              value={sortField}
              direction={sortDir}
              onChange={(nextField, nextDir) => {
                setSortField(nextField);
                setSortDir(nextDir);
              }}
              ariaLabel="Sort authors"
              className="min-w-0 shrink-0"
              buttonClassName="max-w-[96px] min-w-0 sm:max-w-none sm:min-w-[175px]"
            />
          </>
        }
      />

      <p className="text-xs font-medium text-stone-400">
        {isFiltered
          ? `${visibleAuthors.length} of ${authors.length}`
          : `${authors.length} ${authors.length === 1 ? 'Author' : 'Authors'}`}
      </p>

      {manageError && (
        <div className="flex items-center justify-between gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-300">
          <span>{manageError}</span>
          <button
            type="button"
            onClick={() => setManageError(null)}
            aria-label="Dismiss error"
            className="rounded p-0.5 text-rose-300/80 hover:bg-rose-500/20 hover:text-rose-200"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Authors Grid / Table */}
      {viewMode === 'list' ? (
        <AuthorsTableView
          items={visibleAuthors}
          libraryId={libraryId}
          sortField={sortField}
          sortDir={sortDir}
          onColumnSort={handleColumnSort}
          emptyMessage={emptyMessage}
        />
      ) : (
        <AuthorsGridView
          items={visibleAuthors}
          libraryId={libraryId}
          coverVersions={coverVersions}
          cardSizePx={cardSizePx}
          emptyMessage={emptyMessage}
        />
      )}

      {/* Batch Match All Authors Modal */}
      {showBatchMatch && (
        <BatchMatchAuthorsModal
          authors={authors}
          libraryId={libraryId}
          onClose={() => setShowBatchMatch(false)}
          onStarted={(job) => {
            onBatchJobStarted(job);
            setShowBatchMatch(false);
          }}
        />
      )}

      {/* Find / Merge Duplicate Authors Modal */}
      {showMergeDuplicates && (
        <MergeDuplicateAuthorsModal
          authors={authors}
          onClose={() => setShowMergeDuplicates(false)}
          onMerged={(mergedIds) => {
            if (onAuthorsMerged) {
              onAuthorsMerged(mergedIds);
            } else {
              onAuthorsChanged();
            }
          }}
          onBatchJobUpdate={onBatchJobStarted}
        />
      )}

      {/* Normalize Author Roles Modal */}
      {showNormalizeRoles && (
        <NormalizeAuthorRolesModal
          onClose={() => setShowNormalizeRoles(false)}
          onNormalized={() => {
            onAuthorsChanged();
          }}
        />
      )}

      <CheckAudibleScopeModal
        open={audibleScopeModalOpen}
        subject="authors"
        libraryId={libraryId ?? null}
        libraryName={libraryName}
        submitting={startingAudibleCheck}
        onClose={() => setAudibleScopeModalOpen(false)}
        onConfirm={(scope) => {
          void handleStartCheckAuthorsAudible(scope);
        }}
      />
    </section>
  );
}
