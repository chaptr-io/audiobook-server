import { AlertCircle, Check, Inbox, Loader2, RefreshCw, Search } from 'lucide-react';
import type { InboxGroupMode, InboxSortBy, InboxSortDirection } from '../../lib/inbox-helpers';
import type { BatchJob, InboxConfigResponse, LibrarySummary } from '../../types/api';
import { ClearableInput } from '../ui/ClearableInput';
import { Select } from '../ui/Select';
import { INBOX_GROUP_MODE_OPTIONS, INBOX_SORT_BY_OPTIONS } from './useInboxListView';

interface InboxStatusBannersProps {
  scanError: string | null;
  showLockBanner: boolean;
  isImporting: boolean;
  isDeletingJob: boolean;
  activeImportJob: BatchJob | null;
  activeDeleteJob: BatchJob | null;
  activeScanJob: BatchJob | null;
}

export function InboxStatusBanners({
  scanError,
  showLockBanner,
  isImporting,
  isDeletingJob,
  activeImportJob,
  activeDeleteJob,
  activeScanJob,
}: InboxStatusBannersProps) {
  return (
    <>
      {scanError && (
        <div className="flex items-start gap-2 rounded-xl border border-rose-500/40 bg-rose-950/40 px-4 py-3 text-sm text-rose-200">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
          <span>{scanError}</span>
        </div>
      )}

      {showLockBanner && (
        <div
          role="status"
          aria-live="polite"
          className="flex items-center gap-2.5 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-200"
        >
          <Loader2 className="h-4 w-4 shrink-0 animate-spin text-amber-400" />
          <div className="min-w-0 flex-1 truncate">
            <span className="font-semibold text-amber-100">
              {isImporting
                ? 'Importing books…'
                : isDeletingJob
                  ? 'Deleting from inbox…'
                  : 'Scanning inbox…'}
            </span>{' '}
            {(() => {
              if (isImporting || isDeletingJob) {
                const job = isImporting ? activeImportJob : activeDeleteJob;
                if (job && job.totalBooks > 0) {
                  return (
                    <span>
                      ({job.completedBooks}/{job.totalBooks})
                      {job.currentBookTitle ? ` — ${job.currentBookTitle}` : ''} · Controls are
                      locked until this finishes.
                    </span>
                  );
                }
                return <span>Controls are locked until this finishes.</span>;
              }
              if (activeScanJob?.stage) {
                return (
                  <span>
                    {activeScanJob.stage}
                    {activeScanJob.totalBooks > 0
                      ? ` (${activeScanJob.completedBooks}/${activeScanJob.totalBooks})`
                      : ''}
                    {activeScanJob.currentBookTitle ? ` — ${activeScanJob.currentBookTitle}` : ''} ·
                    Controls are locked until this finishes.
                  </span>
                );
              }
              return <span>Controls are locked until this finishes.</span>;
            })()}
          </div>
        </div>
      )}
    </>
  );
}

interface InboxEmptyStateProps {
  loadingConfig: boolean;
  itemCount: number;
  isScanning: boolean;
  activeScanJob: BatchJob | null;
  config: InboxConfigResponse | null;
  liveInboxCount: number;
  scannedAt: string | null;
  isInboxLocked: boolean;
  onOpenScanConfirm: () => void;
}

export function InboxEmptyState({
  loadingConfig,
  itemCount,
  isScanning,
  activeScanJob,
  config,
  liveInboxCount,
  scannedAt,
  isInboxLocked,
  onOpenScanConfirm,
}: InboxEmptyStateProps) {
  if (loadingConfig || itemCount > 0) return null;

  return (
    <div className="rounded-2xl border border-dashed border-stone-800 bg-stone-900/40 px-6 py-12 text-center">
      {isScanning ? (
        <>
          <Loader2 className="mx-auto h-10 w-10 animate-spin text-amber-400" />
          <h2 className="mt-3 text-base font-semibold text-stone-200">Scanning inbox…</h2>
          <p className="mx-auto mt-1 max-w-md text-sm text-stone-400">
            {activeScanJob?.stage ? (
              <>
                {activeScanJob.stage}
                {activeScanJob.totalBooks > 0
                  ? ` (${activeScanJob.completedBooks}/${activeScanJob.totalBooks})`
                  : ''}
                {activeScanJob.currentBookTitle ? ` — ${activeScanJob.currentBookTitle}` : ''}
              </>
            ) : (
              'Discovering audiobooks and checking metadata…'
            )}
          </p>
        </>
      ) : config?.valid && liveInboxCount > 0 ? (
        <>
          <Inbox className="mx-auto h-10 w-10 text-amber-400" />
          <h2 className="mt-3 text-base font-semibold text-stone-200">
            {liveInboxCount} audiobook{liveInboxCount === 1 ? '' : 's'} waiting in inbox
          </h2>
          <p className="mx-auto mt-1 max-w-md text-sm text-stone-400">
            Scan your inbox to probe audio tags, match on Audible, and preview library placement.
          </p>
          <button
            type="button"
            onClick={onOpenScanConfirm}
            disabled={isInboxLocked}
            className="mt-4 inline-flex items-center gap-2 rounded-xl bg-amber-500 px-4 py-2 text-sm font-semibold text-stone-950 transition hover:bg-amber-400 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <RefreshCw className="h-4 w-4" />
            Scan Inbox
          </button>
        </>
      ) : (
        <>
          <Inbox className="mx-auto h-10 w-10 text-stone-600" />
          <h2 className="mt-3 text-base font-semibold text-stone-200">
            {scannedAt ? 'No audiobooks in inbox' : 'Ready to scan your inbox'}
          </h2>
          <p className="mx-auto mt-1 max-w-md text-sm text-stone-400">
            {config?.valid
              ? `Drop .m4b, .mp3, .m4a, .opus, .ogg, or audio-only .mp4 audiobook files or folders into ${config.inboxPath} and click "Scan Inbox" to review and organize them.`
              : 'Configure a valid inbox directory above to get started.'}
          </p>
        </>
      )}
    </div>
  );
}

interface InboxToolbarProps {
  itemCount: number;
  filteredCount: number;
  searchQuery: string;
  trimmedSearchQuery: string;
  groupMode: InboxGroupMode;
  sortBy: InboxSortBy;
  sortDir: InboxSortDirection;
  allFilteredSelected: boolean;
  selectedCount: number;
  selectedReadyCount: number;
  previewing: boolean;
  isInboxLocked: boolean;
  libraries: LibrarySummary[];
  onSearchChange: (nextQuery: string) => void;
  onGroupModeChange: (nextMode: InboxGroupMode) => void;
  onSortByChange: (nextSort: InboxSortBy) => void;
  onToggleSortDir: () => void;
  onToggleAll: () => void;
  onBulkAssignLibrary: (libId: string) => void;
}

export function InboxToolbar({
  itemCount,
  filteredCount,
  searchQuery,
  trimmedSearchQuery,
  groupMode,
  sortBy,
  sortDir,
  allFilteredSelected,
  selectedCount,
  selectedReadyCount,
  previewing,
  isInboxLocked,
  libraries,
  onSearchChange,
  onGroupModeChange,
  onSortByChange,
  onToggleSortDir,
  onToggleAll,
  onBulkAssignLibrary,
}: InboxToolbarProps) {
  if (itemCount === 0) return null;

  return (
    <>
      <div className="space-y-2.5 rounded-2xl border border-stone-800/80 bg-stone-900/60 p-2.5 sm:p-3">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <ClearableInput
              id="inbox-search"
              name="inboxSearch"
              type="search"
              value={searchQuery}
              onChange={(e) => onSearchChange(e.target.value)}
              onClear={() => onSearchChange('')}
              placeholder="Search title, author, narrator, series, path…"
              aria-label="Search inbox audiobooks"
              clearLabel="Clear search"
              clearSize="sm"
              wrapperClassName="min-w-0 flex-1"
              leftAdornment={
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-stone-500" />
              }
              className="min-h-9 w-full rounded-xl border border-stone-800 bg-stone-950/70 py-2 pl-8 text-xs leading-4 text-stone-100 placeholder:text-stone-500 focus:border-amber-500/60 focus:outline-none focus:ring-2 focus:ring-amber-500/15"
            />
            {trimmedSearchQuery && (
              <span className="shrink-0 text-xs text-stone-400 tabular-nums">
                {filteredCount} of {itemCount}
              </span>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2 sm:shrink-0">
            <Select
              id="inbox-group-mode"
              ariaLabel="Inbox grouping mode"
              value={groupMode}
              onChange={(val) => onGroupModeChange(val as InboxGroupMode)}
              options={INBOX_GROUP_MODE_OPTIONS.map((opt) => ({
                value: opt.value,
                label: opt.label,
              }))}
              size="sm"
              variant="surface"
              className="flex-1 sm:flex-initial sm:shrink-0"
              triggerClassName="min-h-9 rounded-xl border-stone-800 bg-stone-950/70 text-xs font-medium text-stone-200"
            />
            <Select
              id="inbox-sort-by"
              ariaLabel="Inbox sort order"
              value={sortBy}
              onChange={(val) => onSortByChange(val as InboxSortBy)}
              onReselect={onToggleSortDir}
              options={INBOX_SORT_BY_OPTIONS.map((opt) => ({
                value: opt.value,
                label:
                  opt.value === sortBy
                    ? `${opt.label} ${sortDir === 'asc' ? '↑' : '↓'}`
                    : opt.label,
                title:
                  opt.value === sortBy
                    ? `${opt.label} (${sortDir === 'asc' ? 'ascending' : 'descending'} — click again to reverse)`
                    : opt.label,
              }))}
              size="sm"
              variant="surface"
              className="flex-1 sm:flex-initial sm:shrink-0"
              triggerClassName="min-h-9 rounded-xl border-stone-800 bg-stone-950/70 text-xs font-medium text-stone-200"
            />
          </div>
        </div>

        <div className="flex flex-col gap-2 md:flex-row md:flex-nowrap md:items-center md:justify-between md:gap-3">
          <div className="flex min-w-0 flex-1 items-center gap-2 md:gap-3">
            <button
              type="button"
              onClick={onToggleAll}
              disabled={filteredCount === 0 || isInboxLocked}
              className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-stone-700 bg-stone-900 px-2.5 text-xs font-medium text-stone-200 hover:bg-stone-800 disabled:cursor-not-allowed disabled:opacity-50 md:gap-2 md:px-3"
            >
              <Check className="h-3.5 w-3.5 text-amber-400" />
              {allFilteredSelected ? 'Deselect All' : 'Select All'}
            </button>

            <span className="min-w-0 truncate text-xs text-stone-400 tabular-nums">
              {selectedCount} selected
              {selectedCount > 0 && selectedReadyCount !== selectedCount && (
                <>
                  {' · '}
                  <span className="text-emerald-400">{selectedReadyCount} ready</span>
                </>
              )}
              {previewing && <span className="ml-1.5 text-amber-400">Updating…</span>}
            </span>
          </div>

          {libraries.length > 1 && (
            <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 md:gap-2.5">
              <Select
                id="inbox-bulk-library"
                value=""
                placeholder="Assign library…"
                disabled={isInboxLocked || selectedCount === 0}
                onChange={onBulkAssignLibrary}
                ariaLabel="Set library for selected items"
                variant="surface"
                className="min-w-0 flex-1 md:flex-initial"
                triggerClassName="h-8 rounded-xl border-stone-700 md:px-3"
                options={libraries.map((lib) => ({ value: lib.id, label: lib.name }))}
              />
            </div>
          )}
        </div>
      </div>

      {filteredCount === 0 && (
        <div className="rounded-2xl border border-dashed border-stone-800 bg-stone-900/40 px-6 py-10 text-center">
          <Search className="mx-auto h-8 w-8 text-stone-600" />
          <h2 className="mt-3 text-sm font-semibold text-stone-200">No matching audiobooks</h2>
          <p className="mx-auto mt-1 max-w-md text-xs text-stone-400">
            No staged audiobooks match “{trimmedSearchQuery}”.
          </p>
          <button
            type="button"
            onClick={() => onSearchChange('')}
            className="mt-4 inline-flex items-center gap-1.5 rounded-xl border border-stone-700 bg-stone-900 px-3.5 py-1.5 text-xs font-medium text-stone-200 transition hover:bg-stone-800"
          >
            Clear search
          </button>
        </div>
      )}
    </>
  );
}
