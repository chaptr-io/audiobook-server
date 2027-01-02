import {
  AlertTriangle,
  ArchiveRestore,
  CheckSquare,
  Clock,
  HardDrive,
  Loader2,
  RefreshCw,
  Search,
  Square,
  Trash2,
} from 'lucide-react';
import { useEffect, useRef } from 'react';
import { api } from '../../lib/api';
import { formatBytes } from '../../lib/format';
import { RECYCLE_BIN_SORT_OPTIONS } from '../../lib/recycle-bin-list';
import { useVariableWindowVirtualizer } from '../../lib/useWindowVirtualizer';
import type { BatchJob, LibrarySummary } from '../../types/api';
import { SettingsPanel } from '../settings/SettingsPanel';
import { EbookPreviewModal } from '../shared/EbookPreviewModal';
import { ClearableInput } from '../ui/ClearableInput';
import { Select } from '../ui/Select';
import { SortDropdown } from '../ui/SortDropdown';
import {
  formatRecycleDisplayTitle,
  INBOX_FILTER_VALUE,
  RETENTION_PRESETS,
  VERSION_FILTER_VALUE,
} from './recycle-bin/recycle-bin-helpers';
import { RecycleBinBatchGroupCard } from './recycle-bin/RecycleBinBatchGroupCard';
import { RecycleBinConfirmModal } from './recycle-bin/RecycleBinConfirmModal';
import { RecycleBinItemRow } from './recycle-bin/RecycleBinItemRow';
import { useRecycleBinState } from './recycle-bin/useRecycleBinState';

interface RecycleBinSectionProps {
  libraries: LibrarySummary[];
  batchJobs?: BatchJob[];
  onLibraryChanged: () => void;
  onBatchJobStarted?: (job: BatchJob) => void;
}

export function RecycleBinSection({
  libraries,
  batchJobs = [],
  onLibraryChanged,
  onBatchJobStarted,
}: RecycleBinSectionProps) {
  const errorRef = useRef<HTMLDivElement | null>(null);
  const listContainerRef = useRef<HTMLDivElement | null>(null);

  const state = useRecycleBinState({
    libraries,
    batchJobs,
    onLibraryChanged,
    onBatchJobStarted,
  });

  const {
    player,
    libraryFilter,
    setLibraryFilter,
    searchQuery,
    setSearchQuery,
    sortBy,
    sortDir,
    handleSortChange,
    selectedIds,
    expandedBatchIds,
    savingRetention,
    error,
    itemErrors,
    dismissItemError,
    pendingConfirm,
    setPendingConfirm,
    loadingPreviewPlayId,
    readingItem,
    setReadingItem,
    items,
    totalSizeBytes,
    retentionDays,
    loading,
    busy,
    filteredItems,
    displayEntries,
    allSelected,
    loadBin,
    handlePlayPreviewItem,
    toggleExpandBatch,
    toggleSelectBatch,
    toggleSelectAll,
    toggleSelect,
    requestRestore,
    handleRestore,
    requestPermanentDelete,
    requestEmptyBin,
    handleConfirmDelete,
    handleRetentionChange,
  } = state;

  useEffect(() => {
    if (error && errorRef.current) {
      errorRef.current.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [error]);

  const { virtualItems, totalSize, scrollMargin, measureElement } = useVariableWindowVirtualizer({
    count: displayEntries.length,
    estimateSize: (index) => {
      const entry = displayEntries[index];
      if (!entry) return 96;
      if (entry.kind === 'batch' && expandedBatchIds.has(entry.batchId)) {
        return 96 + entry.items.length * 88;
      }
      return 96;
    },
    containerRef: listContainerRef,
    overscan: 6,
    gap: 8,
    getItemKey: (index) => {
      const entry = displayEntries[index];
      if (!entry) return index;
      return entry.kind === 'batch' ? `batch-${entry.batchId}` : entry.item.id;
    },
    resetKey: `${libraryFilter}:${sortBy}:${sortDir}:${searchQuery}`,
  });

  const hasSearch = searchQuery.trim().length > 0;
  const recycleBinSummary = loading
    ? '…'
    : items.length === 0
      ? 'Empty'
      : `${items.length} ${items.length === 1 ? 'item' : 'items'} · ${formatBytes(totalSizeBytes)}`;

  return (
    <>
      <SettingsPanel
        title="Recycle Bin"
        summary={recycleBinSummary}
        defaultOpen
        persist={false}
        bodyClassName="space-y-4 p-4"
      >
        {error && (
          <div
            ref={errorRef}
            className="scroll-mt-24 flex items-start gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-300"
          >
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
            <span>{error}</span>
          </div>
        )}

        {/* Header & Controls */}
        <div className="space-y-3 rounded-xl border border-stone-800/80 bg-stone-950/60 p-4">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
            <p className="text-xs leading-relaxed text-stone-400">
              Deleted library audiobooks, inbox items, and recycled audio versions are stored in
              hidden{' '}
              <code className="rounded bg-stone-800 px-1 py-0.5 text-[11px] text-stone-300">
                .recycle-bin/
              </code>{' '}
              folders so you can restore them or let auto-purge free up disk space.
            </p>
            <div className="flex shrink-0 flex-wrap items-center gap-3 text-xs text-stone-300">
              <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                <Trash2 className="h-3.5 w-3.5 text-stone-500" />
                {items.length} {items.length === 1 ? 'item' : 'items'}
              </span>
              <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                <HardDrive className="h-3.5 w-3.5 text-stone-500" />
                {formatBytes(totalSizeBytes)}
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-stone-800/70 pt-3">
            <div className="flex flex-wrap items-center gap-2">
              <Select
                id="recycle-bin-library-filter"
                value={libraryFilter}
                onChange={setLibraryFilter}
                ariaLabel="Filter by source or library"
                triggerClassName="h-9 rounded-xl px-3! py-0!"
                options={[
                  { value: '', label: 'All Sources' },
                  { value: INBOX_FILTER_VALUE, label: 'Inbox' },
                  { value: VERSION_FILTER_VALUE, label: 'Audio Versions' },
                  ...libraries.map((lib) => ({ value: lib.id, label: lib.name })),
                ]}
              />

              <label
                htmlFor="recycle-bin-retention-days"
                className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-stone-700 bg-stone-950 pl-3 pr-1.5 text-xs text-stone-300"
              >
                <Clock className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                <span className="whitespace-nowrap text-stone-400">Auto-purge:</span>
                <Select
                  id="recycle-bin-retention-days"
                  value={String(retentionDays)}
                  disabled={savingRetention}
                  onChange={(v) => void handleRetentionChange(Number(v))}
                  variant="ghost"
                  triggerClassName="rounded-lg px-1.5! py-1! font-medium"
                  options={[
                    ...RETENTION_PRESETS.map((p) => ({
                      value: String(p.value),
                      label: p.label,
                    })),
                    ...(!RETENTION_PRESETS.some((p) => p.value === retentionDays)
                      ? [{ value: String(retentionDays), label: `${retentionDays} days` }]
                      : []),
                  ]}
                />
              </label>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={loading || busy}
                onClick={() => void loadBin()}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-stone-700 bg-stone-900 px-3 text-xs font-medium text-stone-300 transition hover:bg-stone-800 disabled:opacity-50"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
                Refresh
              </button>

              <button
                type="button"
                disabled={busy || items.length === 0}
                onClick={requestEmptyBin}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-rose-600/90 px-3 text-xs font-semibold text-white transition hover:bg-rose-500 disabled:opacity-40"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Empty Bin
              </button>
            </div>
          </div>
        </div>

        {/* Search & Sort */}
        {!loading && items.length > 0 && (
          <div className="scroll-mt-24 flex flex-col gap-2 sm:flex-row sm:items-center">
            <ClearableInput
              id="recycle-bin-search"
              name="recycleBinSearch"
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              onClear={() => setSearchQuery('')}
              placeholder="Search title, author, path, library…"
              aria-label="Search Recycle Bin"
              clearLabel="Clear Recycle Bin search"
              clearSize="sm"
              autoExpand={false}
              wrapperClassName="min-w-0 flex-1"
              leftAdornment={
                <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-stone-500" />
              }
              className="w-full rounded-xl border border-stone-800 bg-stone-950 py-1.5 pl-8.5 text-xs text-stone-100 placeholder:text-stone-500 focus:border-amber-500 focus:outline-none"
            />

            <div className="flex flex-wrap items-center gap-2">
              <SortDropdown
                options={RECYCLE_BIN_SORT_OPTIONS}
                value={sortBy}
                direction={sortDir}
                onChange={handleSortChange}
                ariaLabel="Sort items"
                buttonClassName="min-w-[148px]"
              />
            </div>
          </div>
        )}

        {/* Bulk selection bar */}
        {items.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-stone-800 bg-stone-900/60 px-4 py-2.5 text-xs">
            <button
              type="button"
              disabled={filteredItems.length === 0}
              onClick={toggleSelectAll}
              className="inline-flex items-center gap-2 font-medium text-stone-300 hover:text-stone-100 disabled:opacity-40"
            >
              {allSelected ? (
                <CheckSquare className="h-4 w-4 text-amber-400" />
              ) : (
                <Square className="h-4 w-4 text-stone-500" />
              )}
              {selectedIds.size > 0
                ? `${selectedIds.size} of ${items.length} selected`
                : hasSearch
                  ? `Select all matching (${filteredItems.length})`
                  : `Select all (${items.length})`}
            </button>

            {selectedIds.size > 0 && (
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => requestRestore(Array.from(selectedIds))}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600/90 px-3 py-1.5 font-semibold text-white transition hover:bg-emerald-500 disabled:opacity-50"
                >
                  {busy ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <ArchiveRestore className="h-3.5 w-3.5" />
                  )}
                  Restore ({selectedIds.size})
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => requestPermanentDelete(Array.from(selectedIds))}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600/90 px-3 py-1.5 font-semibold text-white transition hover:bg-rose-500 disabled:opacity-50"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Delete Permanently ({selectedIds.size})
                </button>
              </div>
            )}
          </div>
        )}

        {/* List */}
        {loading ? (
          <div className="flex items-center justify-center gap-2 rounded-2xl border border-stone-800/80 bg-stone-900/40 py-14 text-sm text-stone-400">
            <Loader2 className="h-4 w-4 animate-spin text-amber-400" />
            Loading Recycle Bin…
          </div>
        ) : items.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-2 rounded-2xl border border-stone-800/80 bg-stone-900/40 py-14 text-center">
            <Trash2 className="h-8 w-8 text-stone-600" />
            <p className="text-sm font-medium text-stone-300">Recycle Bin is empty</p>
            <p className="max-w-sm text-xs text-stone-500">
              Audiobooks deleted with &ldquo;Move to Recycle Bin&rdquo; and recycled originals from
              audio conversions will appear here so you can restore them or free up disk space
              later.
            </p>
          </div>
        ) : filteredItems.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-2 rounded-2xl border border-stone-800/80 bg-stone-900/40 py-12 text-center">
            <Search className="h-7 w-7 text-stone-600" />
            <p className="text-sm font-medium text-stone-300">No matching items</p>
            <p className="max-w-sm text-xs text-stone-500">
              No recycled items match &ldquo;{searchQuery.trim()}&rdquo;.
            </p>
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              className="mt-1 rounded-xl border border-stone-700 bg-stone-900 px-3 py-1.5 text-xs font-medium text-stone-200 transition hover:bg-stone-800"
            >
              Clear search
            </button>
          </div>
        ) : (
          <div ref={listContainerRef} className="relative" style={{ height: totalSize }}>
            {virtualItems.map((virtualRow) => {
              const entry = displayEntries[virtualRow.index];
              if (!entry) return null;

              return (
                <div
                  key={virtualRow.key}
                  ref={measureElement}
                  data-index={virtualRow.index}
                  style={{
                    position: 'absolute',
                    top: 0,
                    left: 0,
                    width: '100%',
                    transform: `translateY(${virtualRow.start - scrollMargin}px)`,
                  }}
                >
                  {entry.kind === 'single' ? (
                    <RecycleBinItemRow
                      item={entry.item}
                      isSelected={selectedIds.has(entry.item.id)}
                      isCurrentBook={player.bookId === entry.item.id}
                      isPlaying={player.isPlaying}
                      isLoadingPreview={loadingPreviewPlayId === entry.item.id}
                      busy={busy}
                      itemError={itemErrors[entry.item.id]}
                      onToggleSelect={toggleSelect}
                      onPlayPreview={handlePlayPreviewItem}
                      onTogglePlay={player.togglePlay}
                      onPlayBook={player.playBook}
                      onReadEbook={setReadingItem}
                      onRequestRestore={requestRestore}
                      onRequestDelete={requestPermanentDelete}
                      onDismissError={dismissItemError}
                    />
                  ) : (
                    <RecycleBinBatchGroupCard
                      entry={entry}
                      isExpanded={expandedBatchIds.has(entry.batchId)}
                      selectedIds={selectedIds}
                      activeBookId={player.bookId}
                      isPlaying={player.isPlaying}
                      loadingPreviewPlayId={loadingPreviewPlayId}
                      busy={busy}
                      itemErrors={itemErrors}
                      onToggleExpand={toggleExpandBatch}
                      onToggleSelectBatch={toggleSelectBatch}
                      onToggleSelect={toggleSelect}
                      onPlayPreview={handlePlayPreviewItem}
                      onTogglePlay={player.togglePlay}
                      onPlayBook={player.playBook}
                      onReadEbook={setReadingItem}
                      onRequestRestore={requestRestore}
                      onRequestDelete={requestPermanentDelete}
                      onDismissError={dismissItemError}
                    />
                  )}
                </div>
              );
            })}
          </div>
        )}
      </SettingsPanel>

      {pendingConfirm && (
        <RecycleBinConfirmModal
          confirmState={pendingConfirm}
          busy={busy}
          onClose={() => setPendingConfirm(null)}
          onConfirm={() => {
            if (pendingConfirm.kind === 'restore_books') {
              void handleRestore(pendingConfirm.items.map((item) => item.id));
            } else {
              void handleConfirmDelete();
            }
          }}
        />
      )}

      {readingItem && (
        <EbookPreviewModal
          title={formatRecycleDisplayTitle(readingItem)}
          subtitle={readingItem.originalRelativePath}
          filename={
            readingItem.originalRelativePath.split(/[\\/]/).pop() || `${readingItem.title}.epub`
          }
          ebookUrl={
            readingItem.source === 'inbox'
              ? api.getRecycledInboxEbookUrl(readingItem.id)
              : readingItem.source === 'library'
                ? api.getRecycledBookEbookUrl(readingItem.id)
                : null
          }
          emptyMessage="EPUB file is not available in Recycle Bin."
          onClose={() => setReadingItem(null)}
        />
      )}
    </>
  );
}
