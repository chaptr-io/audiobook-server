import { Info, Pin, RefreshCw, Search, X } from 'lucide-react';
import { useState } from 'react';
import type { LibrarySummary, OrganizePlan } from '../../../types/api';
import { ClearableInput } from '../../ui/ClearableInput';
import { Modal } from '../../ui/Modal';

export type PreviewFilter = 'changes' | 'conflicts' | 'pinned' | 'unchanged';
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
  const [showMatchedInfo, setShowMatchedInfo] = useState(false);

  return (
    <div className="space-y-2 border-b border-stone-800/80 bg-stone-900/50 px-4 py-2.5 sm:space-y-3 sm:px-5 sm:py-3">
      {showTargetLibraryPicker && (
        <div className="flex flex-wrap items-center gap-3 rounded-xl border border-stone-800/90 bg-stone-950/60 px-3 py-2">
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <label
              htmlFor="organize-target-library"
              className="shrink-0 text-[11px] font-medium text-stone-300"
            >
              Destination Library
            </label>
            <select
              id="organize-target-library"
              name="targetLibraryId"
              disabled={loading || starting}
              value={selectedTargetLibraryId}
              onChange={(e) => onChangeTargetLibrary(e.target.value)}
              className="min-w-0 flex-1 rounded-lg border border-stone-700 bg-stone-900 px-2.5 py-1 text-xs text-stone-100 outline-none focus:border-amber-500/50 disabled:opacity-50"
            >
              <option value="">Keep current library</option>
              {libraries.map((lib) => (
                <option key={lib.id} value={lib.id}>
                  {lib.name}
                  {lib.id === sourceLibraryId ? ' (current)' : ''}
                </option>
              ))}
            </select>
          </div>

          {selectedTargetLibrary && selectedTargetLibrary.folders.length > 1 && (
            <div className="flex min-w-0 flex-1 items-center gap-2">
              <label
                htmlFor="organize-target-folder"
                className="shrink-0 text-[11px] font-medium text-stone-300"
              >
                Destination Folder
              </label>
              <select
                id="organize-target-folder"
                name="targetFolderId"
                disabled={loading || starting}
                value={selectedTargetFolderId}
                onChange={(e) => onChangeTargetFolder(e.target.value)}
                className="min-w-0 flex-1 rounded-lg border border-stone-700 bg-stone-900 px-2.5 py-1 text-xs text-stone-100 outline-none focus:border-amber-500/50 disabled:opacity-50"
              >
                {selectedTargetLibrary.folders.map((folder) => (
                  <option key={folder.id} value={folder.id}>
                    {folder.fullPath}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-4 text-xs text-stone-300">
          <label className="flex cursor-pointer items-center gap-2">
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
          <label className="flex cursor-pointer items-center gap-2">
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
          <div className="flex items-center gap-1.5">
            <div
              className={`inline-flex items-center rounded-lg text-[11px] font-medium transition ${
                loading || starting ? 'opacity-50' : ''
              } ${
                matchFilter === 'matched'
                  ? 'bg-amber-500/20 text-amber-200 ring-1 ring-amber-500/40'
                  : 'bg-stone-900 text-stone-400'
              }`}
            >
              <button
                type="button"
                disabled={loading || starting}
                onClick={() => onChangeMatchFilter(matchFilter === 'matched' ? 'all' : 'matched')}
                className={`rounded-l-lg py-1 pl-2.5 pr-1.5 transition disabled:cursor-not-allowed ${
                  matchFilter === 'matched' ? '' : 'hover:text-stone-200'
                }`}
              >
                Matched{plan ? ` (${matchedCount})` : ''}
              </button>
              <button
                type="button"
                onClick={() => setShowMatchedInfo(true)}
                aria-label="About organizing matched books"
                title="Why organize matched books?"
                className={`inline-flex items-center justify-center rounded-r-lg py-1 pl-1 pr-2 transition ${
                  matchFilter === 'matched'
                    ? 'text-amber-300/80 hover:text-amber-100'
                    : 'text-stone-500 hover:text-stone-200'
                }`}
              >
                <Info className="h-3.5 w-3.5" />
              </button>
            </div>
            <button
              type="button"
              disabled={loading || starting}
              onClick={() => onChangeMatchFilter(matchFilter === 'unmatched' ? 'all' : 'unmatched')}
              className={`rounded-lg px-2.5 py-1 text-[11px] font-medium transition disabled:opacity-50 ${
                matchFilter === 'unmatched'
                  ? 'bg-amber-500/20 text-amber-200 ring-1 ring-amber-500/40'
                  : 'bg-stone-900 text-stone-400 hover:text-stone-200'
              }`}
            >
              Unmatched{plan ? ` (${unmatchedCount})` : ''}
            </button>
          </div>
        </div>
      </div>

      {plan && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => onChangeFilter('changes')}
              className={`rounded-lg px-2.5 py-1 text-[11px] font-medium transition ${
                filter === 'changes'
                  ? 'bg-amber-500/20 text-amber-200 ring-1 ring-amber-500/40'
                  : 'bg-stone-900 text-stone-400 hover:text-stone-200'
              }`}
            >
              Changes ({plan.willMoveCount})
            </button>
            {(plan.conflictCount > 0 || plan.skippedCount > 0) && (
              <button
                type="button"
                onClick={() => onChangeFilter('conflicts')}
                className={`rounded-lg px-2.5 py-1 text-[11px] font-medium transition ${
                  filter === 'conflicts'
                    ? 'bg-rose-500/20 text-rose-200 ring-1 ring-rose-500/40'
                    : 'bg-stone-900 text-stone-400 hover:text-stone-200'
                }`}
              >
                Conflicts ({plan.conflictCount + plan.skippedCount})
              </button>
            )}
            {plan.pinnedCount > 0 && (
              <button
                type="button"
                onClick={() => onChangeFilter('pinned')}
                className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-medium transition ${
                  filter === 'pinned'
                    ? 'theme-accent-2-pill'
                    : 'bg-stone-900 text-stone-400 hover:text-stone-200'
                }`}
              >
                <Pin className="h-3 w-3" />
                Pinned ({plan.pinnedCount})
              </button>
            )}
            <button
              type="button"
              onClick={() => onChangeFilter('unchanged')}
              className={`rounded-lg px-2.5 py-1 text-[11px] font-medium transition ${
                filter === 'unchanged'
                  ? 'bg-emerald-500/20 text-emerald-200 ring-1 ring-emerald-500/40'
                  : 'bg-stone-900 text-stone-400 hover:text-stone-200'
              }`}
            >
              Organized ({plan.unchangedCount})
            </button>
          </div>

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
                    className="inline-flex shrink-0 items-center justify-center rounded-lg border border-stone-800 bg-stone-950 p-2 text-stone-300 transition hover:border-amber-500/40 hover:text-amber-300 disabled:opacity-50 sm:p-1.5"
                  >
                    <RefreshCw
                      className={`h-3.5 w-3.5 ${refreshing || loading ? 'animate-spin' : ''}`}
                    />
                  </button>
                )}
                <div className="grid min-w-0 flex-1 grid-cols-2 gap-2 sm:flex sm:flex-none">
                  <select
                    id="organize-sort-by"
                    name="sortBy"
                    aria-label="Sort books by"
                    value={sortBy}
                    onChange={(e) => onChangeSortBy(e.target.value as OrganizeSortBy)}
                    className="w-full rounded-lg border border-stone-800 bg-stone-950 px-2.5 py-1.5 text-xs text-stone-200 outline-none focus:border-amber-500/50 sm:w-auto sm:py-1"
                  >
                    <option value="series">Sort: Series</option>
                    <option value="author">Sort: Author</option>
                    <option value="title">Sort: Title</option>
                  </select>
                  <select
                    id="organize-page-size"
                    name="pageSize"
                    aria-label="Books per page"
                    value={pageSize}
                    onChange={(e) => onChangePageSize(Number(e.target.value) as OrganizePageSize)}
                    className="w-full rounded-lg border border-stone-800 bg-stone-950 px-2.5 py-1.5 text-xs text-stone-200 outline-none focus:border-amber-500/50 sm:w-auto sm:py-1"
                  >
                    {ORGANIZE_PAGE_SIZE_OPTIONS.map((size) => (
                      <option key={size} value={size}>
                        Show: {size}
                      </option>
                    ))}
                  </select>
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

      {showMatchedInfo && (
        <Modal
          onClose={() => setShowMatchedInfo(false)}
          ariaLabelledBy="matched-books-info-title"
          panelClassName="theme-modal-shadow max-w-md rounded-2xl border border-stone-800 bg-stone-900 text-stone-100"
        >
          <div className="flex items-center justify-between border-b border-stone-800 px-4 py-3 sm:px-5">
            <div className="flex items-center gap-2">
              <Info className="h-4 w-4 shrink-0 text-amber-400" />
              <h2 id="matched-books-info-title" className="text-sm font-semibold text-stone-100">
                Why Organize Matched Books?
              </h2>
            </div>
            <button
              type="button"
              onClick={() => setShowMatchedInfo(false)}
              aria-label="Close"
              className="rounded-lg p-1 text-stone-400 transition hover:bg-stone-800 hover:text-stone-200"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          <div className="overflow-y-auto px-4 py-3.5 text-xs leading-relaxed text-stone-300 sm:px-5">
            <p>
              Matched books have verified metadata (author, title, series, and sequence) from a
              metadata provider. Filtering to{' '}
              <span className="font-medium text-amber-200">Matched</span> lets you organize those
              books first while leaving unmatched books untouched.
            </p>
          </div>
          <div className="flex justify-end border-t border-stone-800 px-4 py-2.5 sm:px-5">
            <button
              type="button"
              onClick={() => setShowMatchedInfo(false)}
              className="rounded-lg bg-amber-500/20 px-3 py-1.5 text-xs font-medium text-amber-200 ring-1 ring-amber-500/40 transition hover:bg-amber-500/30"
            >
              Got it
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}
