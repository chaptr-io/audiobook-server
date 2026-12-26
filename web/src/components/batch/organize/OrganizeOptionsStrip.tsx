import { Tabs } from '@base-ui/react/tabs';
import { RefreshCw, Search } from 'lucide-react';
import type { LibrarySummary, OrganizePlan } from '../../../types/api';
import { ClearableInput } from '../../ui/ClearableInput';
import { InfoPopover } from '../../ui/InfoPopover';
import { Select } from '../../ui/Select';

export type PreviewFilter = 'changes' | 'conflicts' | 'unchanged';
export type MatchFilter = 'all' | 'matched' | 'unmatched';
export type OrganizeSortBy = 'series' | 'author' | 'title';
export const ORGANIZE_PAGE_SIZE_OPTIONS = [10, 25, 50, 100] as const;
export type OrganizePageSize = (typeof ORGANIZE_PAGE_SIZE_OPTIONS)[number];

interface OrganizeOptionsStripProps {
  showTargetLibraryPicker: boolean;
  libraries: LibrarySummary[];
  sourceLibraryId: string | null;
  selectedTargetLibraryId: string;
  selectedTargetLibrary: LibrarySummary | null;
  selectedTargetFolderId: string;
  onChangeTargetLibrary: (nextLibId: string) => void;
  onChangeTargetFolder: (nextFolderId: string) => void;
  renameAudioFiles: boolean;
  cleanEmptyFolders: boolean;
  matchFilter: MatchFilter;
  matchedCount: number;
  unmatchedCount: number;
  onChangeRenameAudioFiles: (checked: boolean) => void;
  onChangeCleanEmptyFolders: (checked: boolean) => void;
  onChangeMatchFilter: (next: MatchFilter) => void;
  loading: boolean;
  refreshing?: boolean;
  onRefresh?: () => void;
  starting: boolean;
  plan: OrganizePlan | null;
  filter: PreviewFilter;
  onChangeFilter: (next: PreviewFilter) => void;
  sortBy: OrganizeSortBy;
  onChangeSortBy: (next: OrganizeSortBy) => void;
  pageSize: OrganizePageSize;
  onChangePageSize: (next: OrganizePageSize) => void;
  searchQuery: string;
  onChangeSearchQuery: (next: string) => void;
}

export function OrganizeOptionsStrip({
  showTargetLibraryPicker,
  libraries,
  sourceLibraryId,
  selectedTargetLibraryId,
  selectedTargetLibrary,
  selectedTargetFolderId,
  onChangeTargetLibrary,
  onChangeTargetFolder,
  renameAudioFiles,
  cleanEmptyFolders,
  matchFilter,
  matchedCount,
  unmatchedCount,
  onChangeRenameAudioFiles,
  onChangeCleanEmptyFolders,
  onChangeMatchFilter,
  loading,
  refreshing = false,
  onRefresh,
  starting,
  plan,
  filter,
  onChangeFilter,
  sortBy,
  onChangeSortBy,
  pageSize,
  onChangePageSize,
  searchQuery,
  onChangeSearchQuery,
}: OrganizeOptionsStripProps) {
  const matchOptions: ReadonlyArray<{ id: MatchFilter; label: string; count: number }> = [
    { id: 'all', label: 'All', count: matchedCount + unmatchedCount },
    { id: 'matched', label: 'Matched', count: matchedCount },
    { id: 'unmatched', label: 'Unmatched', count: unmatchedCount },
  ];

  return (
    <div className="divide-y divide-stone-800/70 bg-stone-900/50">
      {/* Row 1: Organization options & metadata match scope */}
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2.5 px-3.5 py-2.5 sm:px-4">
        <div className="flex w-full flex-wrap items-center gap-x-4 gap-y-2 sm:w-auto">
          {showTargetLibraryPicker && (
            <>
              <div className="flex w-full items-center gap-2 sm:w-auto">
                <label
                  htmlFor="organize-target-library"
                  className="shrink-0 text-xs font-medium text-stone-400"
                >
                  Destination
                </label>
                <Select
                  id="organize-target-library"
                  disabled={loading || starting}
                  value={selectedTargetLibraryId}
                  onChange={onChangeTargetLibrary}
                  variant="default"
                  className="min-w-0 flex-1 sm:w-52 sm:flex-none"
                  triggerClassName="border-stone-800 py-1"
                  options={[
                    { value: '', label: 'Keep current library' },
                    ...libraries.map((lib) => ({
                      value: lib.id,
                      label: `${lib.name}${lib.id === sourceLibraryId ? ' (current)' : ''}`,
                    })),
                  ]}
                />
              </div>

              {selectedTargetLibrary && selectedTargetLibrary.folders.length > 1 && (
                <div className="flex w-full items-center gap-2 sm:w-auto">
                  <label
                    htmlFor="organize-target-folder"
                    className="shrink-0 text-xs font-medium text-stone-400"
                  >
                    Folder
                  </label>
                  <Select
                    id="organize-target-folder"
                    disabled={loading || starting}
                    value={selectedTargetFolderId}
                    onChange={onChangeTargetFolder}
                    variant="default"
                    className="min-w-0 flex-1 sm:w-60 sm:flex-none"
                    triggerClassName="border-stone-800 py-1"
                    options={selectedTargetLibrary.folders.map((folder) => ({
                      value: folder.id,
                      label: folder.fullPath,
                    }))}
                  />
                </div>
              )}

              <span aria-hidden="true" className="hidden h-4 w-px bg-stone-800 sm:block" />
            </>
          )}

          <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-stone-300">
            <label className="flex cursor-pointer select-none items-center gap-2">
              <input
                id="organize-rename-audio-files"
                name="renameAudioFiles"
                type="checkbox"
                disabled={loading || starting}
                checked={renameAudioFiles}
                onChange={(e) => onChangeRenameAudioFiles(e.target.checked)}
                className="h-3.5 w-3.5 rounded border-stone-700 bg-stone-900 accent-amber-500"
              />
              <span>Rename audio files</span>
            </label>
            <label className="flex cursor-pointer select-none items-center gap-2">
              <input
                id="organize-clean-empty-folders"
                name="cleanEmptyFolders"
                type="checkbox"
                disabled={loading || starting}
                checked={cleanEmptyFolders}
                onChange={(e) => onChangeCleanEmptyFolders(e.target.checked)}
                className="h-3.5 w-3.5 rounded border-stone-700 bg-stone-900 accent-amber-500"
              />
              <span>Clean empty folders</span>
            </label>
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          <div
            role="group"
            aria-label="Metadata match filter"
            className={`inline-flex items-center gap-0.5 rounded-lg border border-stone-800/90 bg-stone-950/70 p-0.5 ${
              loading || starting ? 'opacity-50' : ''
            }`}
          >
            {matchOptions.map((opt) => {
              const isActive = matchFilter === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  disabled={loading || starting}
                  aria-pressed={isActive}
                  onClick={() => onChangeMatchFilter(opt.id)}
                  className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium transition disabled:cursor-not-allowed ${
                    isActive
                      ? 'bg-stone-800 text-stone-100 shadow-sm ring-1 ring-stone-700/60'
                      : 'text-stone-400 hover:text-stone-200'
                  }`}
                >
                  <span>{opt.label}</span>
                  {plan && (
                    <span
                      className={`tabular-nums ${isActive ? 'text-stone-300' : 'text-stone-500'}`}
                    >
                      {opt.count}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
          <InfoPopover
            align="right"
            label="About organizing matched books"
            title="Why organize matched books?"
          >
            <p>
              Matched books have verified metadata (author, title, series, and sequence) from a
              metadata provider. Filtering to{' '}
              <span className="font-medium text-amber-200">Matched</span> lets you organize those
              books first while leaving unmatched books untouched.
            </p>
          </InfoPopover>
        </div>
      </div>

      {/* Row 2: Preview status tabs & list controls */}
      {plan && (
        <div className="flex flex-wrap items-center justify-between gap-2.5 px-3.5 py-2.5 sm:px-4">
          <Tabs.Root
            value={filter}
            onValueChange={(value) => {
              if (value === 'changes' || value === 'conflicts' || value === 'unchanged') {
                onChangeFilter(value);
              }
            }}
          >
            <Tabs.List
              aria-label="Preview status filter"
              className="inline-flex flex-wrap items-center gap-0.5 rounded-lg border border-stone-800/90 bg-stone-950/70 p-0.5"
            >
              <Tabs.Tab
                value="changes"
                className={`inline-flex cursor-pointer items-center gap-1.5 rounded-md px-2.5 py-1 text-[11px] font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/60 ${
                  filter === 'changes'
                    ? 'bg-amber-500/20 text-amber-200 ring-1 ring-amber-500/35'
                    : 'text-stone-400 hover:text-stone-200'
                }`}
              >
                <span>Changes</span>
                <span className="tabular-nums opacity-80">{plan.willMoveCount}</span>
              </Tabs.Tab>
              {(plan.conflictCount > 0 || plan.skippedCount > 0) && (
                <Tabs.Tab
                  value="conflicts"
                  className={`inline-flex cursor-pointer items-center gap-1.5 rounded-md px-2.5 py-1 text-[11px] font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/60 ${
                    filter === 'conflicts'
                      ? 'bg-rose-500/20 text-rose-200 ring-1 ring-rose-500/35'
                      : 'text-stone-400 hover:text-stone-200'
                  }`}
                >
                  <span>Conflicts</span>
                  <span className="tabular-nums opacity-80">
                    {plan.conflictCount + plan.skippedCount}
                  </span>
                </Tabs.Tab>
              )}
              <Tabs.Tab
                value="unchanged"
                className={`inline-flex cursor-pointer items-center gap-1.5 rounded-md px-2.5 py-1 text-[11px] font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/60 ${
                  filter === 'unchanged'
                    ? 'bg-emerald-500/20 text-emerald-200 ring-1 ring-emerald-500/35'
                    : 'text-stone-400 hover:text-stone-200'
                }`}
              >
                <span>Organized</span>
                <span className="tabular-nums opacity-80">{plan.unchangedCount}</span>
              </Tabs.Tab>
            </Tabs.List>
          </Tabs.Root>

          {plan.totalBooks > 1 && (
            <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row sm:items-center">
              <div className="flex w-full items-center gap-2 sm:w-auto">
                {onRefresh && (
                  <button
                    type="button"
                    disabled={loading || refreshing || starting}
                    onClick={onRefresh}
                    aria-label="Refresh preview"
                    title="Refresh preview"
                    className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-stone-800 bg-stone-950 text-stone-300 transition hover:border-amber-500/40 hover:text-amber-300 disabled:opacity-50 sm:h-7 sm:w-7"
                  >
                    <RefreshCw
                      className={`h-3.5 w-3.5 ${refreshing || loading ? 'animate-spin' : ''}`}
                    />
                  </button>
                )}
                <div className="grid min-w-0 flex-1 grid-cols-2 gap-2 sm:flex sm:flex-none">
                  <Select
                    id="organize-sort-by"
                    ariaLabel="Sort books by"
                    value={sortBy}
                    onChange={(v) => onChangeSortBy(v as OrganizeSortBy)}
                    className="w-full sm:w-auto"
                    triggerClassName="border-stone-800 sm:py-1"
                    options={[
                      { value: 'series', label: 'Sort: Series' },
                      { value: 'author', label: 'Sort: Author' },
                      { value: 'title', label: 'Sort: Title' },
                    ]}
                  />
                  <Select
                    id="organize-page-size"
                    ariaLabel="Books per page"
                    value={String(pageSize)}
                    onChange={(v) => onChangePageSize(Number(v) as OrganizePageSize)}
                    align="right"
                    className="w-full sm:w-auto"
                    triggerClassName="border-stone-800 sm:py-1"
                    options={ORGANIZE_PAGE_SIZE_OPTIONS.map((size) => ({
                      value: String(size),
                      label: `Show: ${size}`,
                    }))}
                  />
                </div>
              </div>
              {plan.totalBooks > 4 && (
                <ClearableInput
                  id="organize-filter-search"
                  name="searchQuery"
                  type="text"
                  clearSize="sm"
                  wrapperClassName="w-full sm:w-52"
                  leftAdornment={
                    <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-stone-500" />
                  }
                  value={searchQuery}
                  onChange={(e) => onChangeSearchQuery(e.target.value)}
                  onClear={() => onChangeSearchQuery('')}
                  clearLabel="Clear filter"
                  placeholder="Filter books or paths…"
                  className="w-full rounded-lg border border-stone-800 bg-stone-950 py-1.5 pl-8 pr-2.5 text-xs text-stone-200 placeholder-stone-500 outline-none focus:border-amber-500/50 sm:py-1"
                />
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
