import {
  AlertTriangle,
  ArrowDown,
  ArrowDownToLine,
  ArrowUp,
  FileSearch,
  FileText,
  Folder,
  FolderOpen,
  FolderSync,
  Loader2,
  Monitor,
  MoreVertical,
  Pencil,
  Plus,
  RefreshCw,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { Modal } from '../components/ui/Modal';
import { Select } from '../components/ui/Select';
import {
  arrayMove,
  SortableDragHandle,
  SortableListContext,
  SortableRow,
} from '../components/ui/SortableList';
import { ApiError, api } from '../lib/api';
import { getEffectiveFolderMappings, PROTOCOL_SCHEME } from '../lib/client-paths';
import { LibraryIcon } from '../lib/library-icons';
import { Menu } from '@base-ui/react/menu';
import { getFloatingViewportPadding } from '../lib/floating-viewport';
import type { LibrarySummary } from '../types/api';

interface LibrariesPageProps {
  libraries: LibrarySummary[];
  activeLibraryId: string | null;
  scanningLibraryIds: Set<string>;
  cancellingLibraryIds?: Set<string>;
  embedded?: boolean;
  onSelectLibrary: (libraryId: string) => void;
  onAddLibrary: () => void;
  onEditLibrary: (library: LibrarySummary) => void;
  onOpenClientFolderSetup?: () => void;
  onScanLibrary: (library: LibrarySummary) => void;
  onCancelScanLibrary?: (library: LibrarySummary) => void;
  onImportLibraryFileMetadata: (library: LibrarySummary) => void;
  onCheckLibraryFileMetadata: (library: LibrarySummary) => void;
  onSyncLibrarySidecars?: (
    library: LibrarySummary,
    options: { scope: 'matched_or_analyzed' | 'matched' | 'all'; skipUpToDate: boolean }
  ) => Promise<void>;
  onOrganizeLibrary: (library: LibrarySummary) => void;
  onLibrariesReordered: (ordered: LibrarySummary[]) => void;
  onLibraryDeleted: (deletedId: string, deletedName: string) => void;
}

export function LibrariesPage({
  libraries,
  activeLibraryId,
  scanningLibraryIds,
  cancellingLibraryIds,
  embedded = false,
  onSelectLibrary,
  onAddLibrary,
  onEditLibrary,
  onOpenClientFolderSetup,
  onScanLibrary,
  onCancelScanLibrary,
  onImportLibraryFileMetadata,
  onCheckLibraryFileMetadata,
  onSyncLibrarySidecars,
  onOrganizeLibrary,
  onLibrariesReordered,
  onLibraryDeleted,
}: LibrariesPageProps) {
  const effectiveByFolderId = useMemo(() => {
    const mappings = getEffectiveFolderMappings(libraries);
    return new Map(mappings.map((m) => [m.folderId, m]));
  }, [libraries]);
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<LibrarySummary | null>(null);
  const [pendingCheckLibrary, setPendingCheckLibrary] = useState<LibrarySummary | null>(null);
  const [pendingSyncSidecarsLibrary, setPendingSyncSidecarsLibrary] =
    useState<LibrarySummary | null>(null);
  const [syncSidecarsScope, setSyncSidecarsScope] = useState<
    'matched_or_analyzed' | 'matched' | 'all'
  >('matched_or_analyzed');
  const [syncSidecarsSkipUpToDate, setSyncSidecarsSkipUpToDate] = useState(true);
  const [startingSidecarSync, setStartingSidecarSync] = useState(false);
  const [syncSidecarsError, setSyncSidecarsError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [reordering, setReordering] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const commitReorder = async (nextOrder: LibrarySummary[]) => {
    const previousOrder = libraries;
    setReordering(true);
    setError(null);
    onLibrariesReordered(nextOrder);
    try {
      const res = await api.reorderLibraries(nextOrder.map((l) => l.id));
      onLibrariesReordered(res.items);
    } catch (err) {
      onLibrariesReordered(previousOrder);
      setError(err instanceof ApiError ? err.message : 'Failed to reorder libraries');
    } finally {
      setReordering(false);
    }
  };

  const handleReorder = (fromIdx: number, toIdx: number) => {
    if (reordering || fromIdx === toIdx) return;
    void commitReorder(arrayMove(libraries, fromIdx, toIdx));
  };

  const moveByOffset = (index: number, delta: -1 | 1) => {
    const targetIdx = index + delta;
    if (targetIdx < 0 || targetIdx >= libraries.length) return;
    void commitReorder(arrayMove(libraries, index, targetIdx));
  };

  const handleConfirmDelete = async () => {
    if (!confirmDelete) return;
    setDeleting(true);
    setError(null);
    try {
      const { id, name } = confirmDelete;
      await api.deleteLibrary(id);
      setConfirmDelete(null);
      onLibraryDeleted(id, name);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to delete library');
      setConfirmDelete(null);
    } finally {
      setDeleting(false);
    }
  };

  return (
    <section className={embedded ? '' : 'mx-auto max-w-3xl space-y-5'}>
      <div
        className={
          embedded
            ? 'overflow-visible'
            : 'overflow-visible rounded-2xl border border-stone-800/90 bg-stone-900/50 shadow-xl'
        }
      >
        {/* Card header */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-stone-800/80 px-4 py-3 sm:px-5">
          <div>
            {!embedded && <h2 className="text-base font-bold text-stone-100">Libraries</h2>}
            <p className={`${embedded ? '' : 'mt-0.5 '}text-xs text-stone-400`}>
              Organize your audiobooks into separate libraries with dedicated folders and icons.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {!embedded && onOpenClientFolderSetup && (
              <button
                type="button"
                onClick={onOpenClientFolderSetup}
                className="inline-flex items-center gap-1.5 rounded-xl border border-stone-700 bg-stone-900 px-3 py-2 text-xs font-medium text-stone-200 transition hover:border-amber-500/40 hover:text-amber-300"
              >
                <Monitor className="h-3.5 w-3.5 text-amber-400" />
                Client Folder Setup
              </button>
            )}
            <button
              type="button"
              onClick={onAddLibrary}
              className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 px-3.5 py-2 text-xs font-semibold text-stone-950 transition hover:bg-amber-400"
            >
              <Plus className="h-3.5 w-3.5" />
              Add Library
            </button>
          </div>
        </div>

        {error && (
          <div className="mx-5 mt-4 flex items-center justify-between rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-300">
            <span>{error}</span>
            <button
              type="button"
              onClick={() => setError(null)}
              aria-label="Dismiss error"
              className="text-rose-300 hover:text-rose-100"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        )}

        {/* Libraries list */}
        <div className="p-4">
          {libraries.length === 0 ? (
            <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-stone-800 bg-stone-950/40 px-6 py-14 text-center">
              <Folder className="mb-3 h-9 w-9 text-stone-600" />
              <h3 className="text-sm font-semibold text-stone-200">No libraries yet</h3>
              <p className="mt-1 max-w-sm text-xs text-stone-400">
                Create your first library and point it to one or more audiobook folders on disk.
              </p>
              <button
                type="button"
                onClick={onAddLibrary}
                className="mt-4 inline-flex items-center gap-1.5 rounded-xl bg-amber-500 px-4 py-2 text-xs font-semibold text-stone-950 transition hover:bg-amber-400"
              >
                <Plus className="h-3.5 w-3.5" />
                Add Library
              </button>
            </div>
          ) : (
            <SortableListContext
              items={libraries.map((lib) => lib.id)}
              disabled={reordering || libraries.length <= 1}
              onReorder={handleReorder}
            >
              <div className="divide-y divide-stone-800/70 rounded-xl border border-stone-800/80 bg-stone-950/60">
                {libraries.map((lib, index) => {
                  const isActive = lib.id === activeLibraryId;
                  const isScanning = lib.isScanning || scanningLibraryIds.has(lib.id);
                  const isCancelling = Boolean(cancellingLibraryIds?.has(lib.id));
                  const isMenuOpen = openMenuId === lib.id;

                  return (
                    <SortableRow
                      key={lib.id}
                      id={lib.id}
                      disabled={reordering || libraries.length <= 1}
                    >
                      {(sortable) => (
                        <div
                          ref={sortable.setNodeRef}
                          style={sortable.style}
                          className={`relative flex items-stretch justify-between transition-colors ${
                            isActive ? 'bg-stone-900/70' : 'hover:bg-stone-900/40'
                          } ${sortable.isDragging ? 'bg-stone-900/90 opacity-85 shadow-lg ring-1 ring-amber-500/50' : ''} ${
                            index === 0 ? 'rounded-t-xl' : ''
                          } ${index === libraries.length - 1 ? 'rounded-b-xl' : ''}`}
                        >
                          {/* Active library left accent bar (Audiobookshelf style) */}
                          {isActive && (
                            <span
                              aria-hidden="true"
                              className="absolute inset-y-0 left-0 w-1 rounded-l-sm bg-amber-400"
                            />
                          )}

                          {/* Left: Icon + Name + Folders */}
                          <button
                            type="button"
                            onClick={() => onSelectLibrary(lib.id)}
                            className="flex min-w-0 flex-1 cursor-pointer items-center gap-3 py-3.5 pl-4 pr-3 text-left"
                            title={`Switch to ${lib.name}`}
                          >
                            <div
                              className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border ${
                                isActive
                                  ? 'border-amber-500/35 bg-amber-500/15 text-amber-400'
                                  : 'border-stone-800 bg-stone-900 text-stone-400'
                              }`}
                            >
                              <LibraryIcon name={lib.icon} className="h-4.5 w-4.5" />
                            </div>
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="truncate text-sm font-semibold text-stone-100">
                                  {lib.name}
                                </span>
                                <span className="shrink-0 rounded-full bg-stone-900 px-2 py-0.5 text-[11px] font-medium text-stone-400 ring-1 ring-stone-800">
                                  {lib.bookCount} {lib.bookCount === 1 ? 'book' : 'books'}
                                </span>
                                {!lib.usePathFallback && (
                                  <span
                                    title="Folder path and filename metadata fallback is disabled for scans on this library"
                                    className="shrink-0 rounded-full bg-stone-800 px-2 py-0.5 text-[10px] font-medium text-stone-300 ring-1 ring-stone-700"
                                  >
                                    No path fallback
                                  </span>
                                )}
                              </div>
                              <p
                                title={lib.folders.map((f) => f.fullPath).join(', ')}
                                className="mt-0.5 truncate font-mono text-[11px] text-stone-500"
                              >
                                {lib.folders.map((f) => f.fullPath).join(' • ')}
                              </p>
                              {(() => {
                                const mapped = lib.folders
                                  .map((f) => effectiveByFolderId.get(f.id))
                                  .filter((m): m is NonNullable<typeof m> =>
                                    Boolean(m?.effectiveClientPath)
                                  );
                                if (mapped.length === 0) return null;
                                const summary = mapped
                                  .map((m) => m.effectiveClientPath)
                                  .join(' • ');
                                return (
                                  <p
                                    title={`Client folder path: ${summary}`}
                                    className="mt-0.5 flex items-center gap-1 truncate font-mono text-[11px] text-amber-400/75"
                                  >
                                    <Monitor className="h-3 w-3 shrink-0" />
                                    <span className="truncate">{summary}</span>
                                  </p>
                                );
                              })()}
                            </div>
                          </button>

                          {/* Right: Scan / Cancel buttons + 3-dots menu + Drag handle */}
                          <div className="flex shrink-0 items-center gap-1.5 py-3.5 pr-4">
                            {isScanning && onCancelScanLibrary ? (
                              <button
                                type="button"
                                disabled={isCancelling}
                                onClick={() => onCancelScanLibrary(lib)}
                                title={
                                  isCancelling ? 'Stopping scan…' : `Cancel scan of "${lib.name}"`
                                }
                                className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/40 bg-rose-500/15 px-3 py-1.5 text-xs font-medium text-rose-300 transition hover:bg-rose-500/25 disabled:opacity-60"
                              >
                                {isCancelling ? (
                                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                ) : (
                                  <Square className="h-2.5 w-2.5 fill-current" />
                                )}
                                {isCancelling ? 'Stopping…' : 'Cancel Scan'}
                              </button>
                            ) : (
                              <button
                                type="button"
                                disabled={isScanning}
                                onClick={() => onScanLibrary(lib)}
                                className="inline-flex items-center gap-1.5 rounded-lg border border-stone-700 bg-stone-900 px-3 py-1.5 text-xs font-medium text-stone-200 transition hover:border-amber-500/50 hover:text-amber-300 disabled:opacity-60"
                              >
                                {isScanning && (
                                  <Loader2 className="h-3.5 w-3.5 animate-spin text-amber-400" />
                                )}
                                {isScanning ? 'Scanning' : 'Scan'}
                              </button>
                            )}

                            {/* Three-dots action menu */}
                            <div className="relative">
                              <Menu.Root
                                open={isMenuOpen}
                                onOpenChange={(nextOpen) =>
                                  setOpenMenuId((prev) =>
                                    nextOpen ? lib.id : prev === lib.id ? null : prev
                                  )
                                }
                                modal={false}
                              >
                                <Menu.Trigger
                                  aria-label={`Actions for ${lib.name}`}
                                  className="cursor-pointer rounded-lg p-1.5 text-stone-400 transition hover:bg-stone-800 hover:text-stone-100"
                                >
                                  <MoreVertical className="h-4 w-4" />
                                </Menu.Trigger>

                                {isMenuOpen && (
                                  <Menu.Portal>
                                    <Menu.Positioner
                                      side="bottom"
                                      align="end"
                                      sideOffset={4}
                                      collisionPadding={getFloatingViewportPadding(8)}
                                      className="z-[64]"
                                    >
                                      <Menu.Popup
                                        aria-label={`Actions for ${lib.name}`}
                                        className="animate-popover-in max-h-[var(--available-height)] w-48 overflow-y-auto rounded-xl border border-stone-800 bg-stone-950 py-1 theme-popover-shadow outline-none"
                                      >
                                        <Menu.Item
                                          onClick={() => {
                                            setOpenMenuId(null);
                                            onEditLibrary(lib);
                                          }}
                                          className="flex w-full cursor-pointer items-center gap-2.5 px-3.5 py-2 text-left text-xs text-stone-200 transition hover:bg-stone-900 data-[highlighted]:bg-stone-900"
                                        >
                                          <Pencil className="h-3.5 w-3.5 text-stone-400" />
                                          Edit
                                        </Menu.Item>
                                        <Menu.Item
                                          disabled={isScanning}
                                          onClick={() => {
                                            setOpenMenuId(null);
                                            onScanLibrary(lib);
                                          }}
                                          className="flex w-full cursor-pointer items-center gap-2.5 px-3.5 py-2 text-left text-xs text-stone-200 transition hover:bg-stone-900 data-[highlighted]:bg-stone-900 data-[disabled]:opacity-50"
                                        >
                                          <RefreshCw className="h-3.5 w-3.5 text-stone-400" />
                                          Scan
                                        </Menu.Item>
                                        <Menu.Item
                                          disabled={isScanning || lib.bookCount === 0}
                                          onClick={() => {
                                            setOpenMenuId(null);
                                            onImportLibraryFileMetadata(lib);
                                          }}
                                          className="flex w-full cursor-pointer items-center gap-2.5 px-3.5 py-2 text-left text-xs text-stone-200 transition hover:bg-stone-900 data-[highlighted]:bg-stone-900 data-[disabled]:opacity-50"
                                        >
                                          <ArrowDownToLine className="h-3.5 w-3.5 text-amber-400" />
                                          Import File Metadata
                                        </Menu.Item>
                                        <Menu.Item
                                          disabled={isScanning || lib.bookCount === 0}
                                          onClick={() => {
                                            setOpenMenuId(null);
                                            setPendingCheckLibrary(lib);
                                          }}
                                          className="flex w-full cursor-pointer items-center gap-2.5 px-3.5 py-2 text-left text-xs text-stone-200 transition hover:bg-stone-900 data-[highlighted]:bg-stone-900 data-[disabled]:opacity-50"
                                        >
                                          <FileSearch className="h-3.5 w-3.5 text-amber-400" />
                                          Check File Metadata
                                        </Menu.Item>
                                        {onSyncLibrarySidecars && (
                                          <Menu.Item
                                            disabled={isScanning || lib.bookCount === 0}
                                            onClick={() => {
                                              setOpenMenuId(null);
                                              setSyncSidecarsScope('matched_or_analyzed');
                                              setSyncSidecarsSkipUpToDate(true);
                                              setSyncSidecarsError(null);
                                              setPendingSyncSidecarsLibrary(lib);
                                            }}
                                            className="flex w-full cursor-pointer items-center gap-2.5 px-3.5 py-2 text-left text-xs text-stone-200 transition hover:bg-stone-900 data-[highlighted]:bg-stone-900 data-[disabled]:opacity-50"
                                          >
                                            <FileText className="h-3.5 w-3.5 text-amber-400" />
                                            Sync Sidecars
                                          </Menu.Item>
                                        )}
                                        <Menu.Item
                                          disabled={isScanning || lib.bookCount === 0}
                                          onClick={() => {
                                            setOpenMenuId(null);
                                            onOrganizeLibrary(lib);
                                          }}
                                          className="flex w-full cursor-pointer items-center gap-2.5 px-3.5 py-2 text-left text-xs text-stone-200 transition hover:bg-stone-900 data-[highlighted]:bg-stone-900 data-[disabled]:opacity-50"
                                        >
                                          <FolderSync className="h-3.5 w-3.5 text-amber-400" />
                                          Organize Files
                                        </Menu.Item>

                                        {libraries.length > 1 && (
                                          <div className="my-1 border-t border-stone-800/80 pt-1 sm:hidden">
                                            <Menu.Item
                                              disabled={index === 0 || reordering}
                                              onClick={() => {
                                                setOpenMenuId(null);
                                                moveByOffset(index, -1);
                                              }}
                                              className="flex w-full cursor-pointer items-center gap-2.5 px-3.5 py-2 text-left text-xs text-stone-300 transition hover:bg-stone-900 data-[highlighted]:bg-stone-900 data-[disabled]:opacity-40"
                                            >
                                              <ArrowUp className="h-3.5 w-3.5 text-stone-400" />
                                              Move Up
                                            </Menu.Item>
                                            <Menu.Item
                                              disabled={
                                                index === libraries.length - 1 || reordering
                                              }
                                              onClick={() => {
                                                setOpenMenuId(null);
                                                moveByOffset(index, 1);
                                              }}
                                              className="flex w-full cursor-pointer items-center gap-2.5 px-3.5 py-2 text-left text-xs text-stone-300 transition hover:bg-stone-900 data-[highlighted]:bg-stone-900 data-[disabled]:opacity-40"
                                            >
                                              <ArrowDown className="h-3.5 w-3.5 text-stone-400" />
                                              Move Down
                                            </Menu.Item>
                                          </div>
                                        )}

                                        <div className="my-1 border-t border-stone-800/80 pt-1">
                                          <Menu.Item
                                            disabled={isScanning}
                                            onClick={() => {
                                              setOpenMenuId(null);
                                              setConfirmDelete(lib);
                                            }}
                                            className="flex w-full cursor-pointer items-center gap-2.5 px-3.5 py-2 text-left text-xs text-rose-400 transition hover:bg-rose-500/10 hover:text-rose-300 data-[highlighted]:bg-rose-500/10 data-[disabled]:opacity-50"
                                          >
                                            <Trash2 className="h-3.5 w-3.5" />
                                            Delete
                                          </Menu.Item>
                                        </div>
                                      </Menu.Popup>
                                    </Menu.Positioner>
                                  </Menu.Portal>
                                )}
                              </Menu.Root>
                            </div>

                            {/* Drag handle */}
                            {libraries.length > 1 && (
                              <SortableDragHandle
                                label={`Drag to reorder ${lib.name}`}
                                disabled={reordering}
                                activatorRef={sortable.setActivatorNodeRef}
                                handleProps={sortable.handleProps}
                                className="rounded-lg p-1 text-stone-600"
                              />
                            )}
                          </div>
                        </div>
                      )}
                    </SortableRow>
                  );
                })}
              </div>
            </SortableListContext>
          )}

          <p className="mt-3 text-[11px] leading-relaxed text-stone-500">
            Drag libraries using the handle on the right to change their order in the top switcher.
            Deleting a library removes its database entries and listening progress without modifying
            any audio files on disk.
          </p>
        </div>
      </div>

      {/* Client Folder & Windows Explorer Helper companion card */}
      {!embedded && onOpenClientFolderSetup && (
        <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-stone-800/90 bg-stone-900/40 px-5 py-4">
          <div className="flex min-w-0 items-start gap-3">
            <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-amber-500/25 bg-amber-500/10 text-amber-400">
              <FolderOpen className="h-4.5 w-4.5" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-semibold text-stone-100">
                Open Folders in Windows Explorer
              </h3>
              <p className="mt-0.5 text-xs leading-relaxed text-stone-400">
                Configure client folder paths and download the one-time{' '}
                <code className="text-stone-300">{PROTOCOL_SCHEME}://open</code> helper to jump
                directly to book and series folders on your client PC.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onOpenClientFolderSetup}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-stone-700 bg-stone-900 px-3.5 py-2 text-xs font-medium text-stone-200 transition hover:border-amber-500/40 hover:text-amber-300"
          >
            <Monitor className="h-3.5 w-3.5 text-amber-400" />
            Configure Client Folders
          </button>
        </div>
      )}

      {/* Check File Metadata confirmation modal */}
      {pendingCheckLibrary && (
        <Modal
          onClose={() => setPendingCheckLibrary(null)}
          ariaLabelledBy="check-file-metadata-modal-title"
          panelClassName="max-w-md rounded-2xl border border-stone-800 bg-stone-950 theme-modal-shadow"
        >
          <div className="flex shrink-0 items-center justify-between border-b border-stone-800 px-5 py-4">
            <div className="flex items-center gap-2">
              <FileSearch className="h-4 w-4 text-amber-400" />
              <h3
                id="check-file-metadata-modal-title"
                className="text-sm font-semibold text-stone-100"
              >
                Check File Metadata
              </h3>
              <span className="rounded-md px-1.5 py-0.5 text-[10px] font-medium theme-accent-2-pill">
                Read-only
              </span>
            </div>
            <button
              type="button"
              onClick={() => setPendingCheckLibrary(null)}
              aria-label="Close"
              className="rounded-lg p-1 text-stone-400 hover:bg-stone-800 hover:text-stone-100"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-5 py-4 text-sm text-stone-300">
            <p>
              Check embedded audio tags for{' '}
              <span className="font-semibold text-stone-100">"{pendingCheckLibrary.name}"</span> (
              {pendingCheckLibrary.bookCount}{' '}
              {pendingCheckLibrary.bookCount === 1 ? 'book' : 'books'})?
            </p>
            <p className="text-xs leading-relaxed text-stone-400">
              This probes each book&apos;s primary audio file, compares its embedded tags and cover
              against the server database, and updates the sync/diff status so you can see which
              books are out of sync.
            </p>
            <div className="rounded-xl px-3 py-2 text-xs theme-accent-2-pill">
              <strong>Read-only:</strong> No audio files will be modified and no book metadata will
              be overwritten.
            </div>
          </div>

          <div className="flex shrink-0 items-center justify-end gap-2 border-t border-stone-800 px-5 py-3.5">
            <button
              type="button"
              onClick={() => setPendingCheckLibrary(null)}
              className="rounded-xl border border-stone-700 bg-stone-900 px-3.5 py-1.5 text-xs font-medium text-stone-300 transition hover:bg-stone-800"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => {
                const target = pendingCheckLibrary;
                setPendingCheckLibrary(null);
                onCheckLibraryFileMetadata(target);
              }}
              className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 px-3.5 py-1.5 text-xs font-semibold text-stone-950 transition hover:bg-amber-400"
            >
              <FileSearch className="h-3.5 w-3.5" />
              Start Check
            </button>
          </div>
        </Modal>
      )}

      {/* Sync Sidecars (metadata.json) confirmation modal */}
      {pendingSyncSidecarsLibrary && onSyncLibrarySidecars && (
        <Modal
          onClose={() => {
            setPendingSyncSidecarsLibrary(null);
            setSyncSidecarsError(null);
          }}
          disableClose={startingSidecarSync}
          ariaLabelledBy="sync-sidecars-modal-title"
          panelClassName="max-w-md rounded-2xl border border-stone-800 bg-stone-950 theme-modal-shadow"
        >
          <div className="flex shrink-0 items-center justify-between border-b border-stone-800 px-5 py-4">
            <div className="flex items-center gap-2">
              <FileText className="h-4 w-4 text-amber-400" />
              <h3 id="sync-sidecars-modal-title" className="text-sm font-semibold text-stone-100">
                Sync metadata.json Sidecars
              </h3>
            </div>
            <button
              type="button"
              disabled={startingSidecarSync}
              onClick={() => {
                setPendingSyncSidecarsLibrary(null);
                setSyncSidecarsError(null);
              }}
              aria-label="Close"
              className="rounded-lg p-1 text-stone-400 hover:bg-stone-800 hover:text-stone-100 disabled:opacity-50"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-5 py-4 text-sm text-stone-300">
            <p>
              Write{' '}
              <code className="rounded bg-stone-900 px-1 py-0.5 text-xs text-amber-300">
                metadata.json
              </code>{' '}
              sidecars (including match status and loudness data) for{' '}
              <span className="font-semibold text-stone-100">
                &ldquo;{pendingSyncSidecarsLibrary.name}&rdquo;
              </span>
              ?
            </p>
            <p className="text-xs leading-relaxed text-stone-400">
              Writes current database metadata, match status (<code>matchedSource</code>,{' '}
              <code>matchedMethod</code>, <code>matchedAt</code>), and loudness measurements (
              <code>loudness</code>) alongside each audiobook so future scans preserve them without
              re-running FFmpeg. Existing chapters and custom fields are preserved.
            </p>

            <div className="space-y-2.5 rounded-xl border border-stone-800 bg-stone-900/50 p-3">
              <div className="space-y-1">
                <label
                  htmlFor="sync-sidecars-scope"
                  className="block text-xs font-medium text-stone-100"
                >
                  Books to include
                </label>
                <Select
                  id="sync-sidecars-scope"
                  value={syncSidecarsScope}
                  disabled={startingSidecarSync}
                  onChange={(v) =>
                    setSyncSidecarsScope(v as 'matched_or_analyzed' | 'matched' | 'all')
                  }
                  className="w-full"
                  options={[
                    {
                      value: 'matched_or_analyzed',
                      label: 'Matched or loudness-analyzed books (Recommended)',
                    },
                    { value: 'matched', label: 'Only matched books' },
                    { value: 'all', label: 'All books in library' },
                  ]}
                />
              </div>

              <label
                htmlFor="sync-sidecars-skip-up-to-date"
                className="flex cursor-pointer items-start gap-2.5 text-xs text-stone-200"
              >
                <input
                  id="sync-sidecars-skip-up-to-date"
                  name="skipUpToDate"
                  type="checkbox"
                  checked={syncSidecarsSkipUpToDate}
                  disabled={startingSidecarSync}
                  onChange={(e) => setSyncSidecarsSkipUpToDate(e.target.checked)}
                  className="mt-0.5 h-3.5 w-3.5 rounded border-stone-700 bg-stone-950 text-amber-500 focus:ring-amber-500/40"
                />
                <span>
                  <span className="font-medium text-stone-100">Skip books already up to date</span>
                  <span className="block text-[11px] text-stone-400">
                    Skip books whose metadata.json already has current match status and loudness
                  </span>
                </span>
              </label>
            </div>

            {syncSidecarsError && (
              <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
                {syncSidecarsError}
              </div>
            )}
          </div>

          <div className="flex shrink-0 items-center justify-end gap-2 border-t border-stone-800 px-5 py-3.5">
            <button
              type="button"
              disabled={startingSidecarSync}
              onClick={() => {
                setPendingSyncSidecarsLibrary(null);
                setSyncSidecarsError(null);
              }}
              className="rounded-xl border border-stone-700 bg-stone-900 px-3.5 py-1.5 text-xs font-medium text-stone-300 transition hover:bg-stone-800 disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={startingSidecarSync}
              onClick={async () => {
                const target = pendingSyncSidecarsLibrary;
                setStartingSidecarSync(true);
                setSyncSidecarsError(null);
                try {
                  await onSyncLibrarySidecars(target, {
                    scope: syncSidecarsScope,
                    skipUpToDate: syncSidecarsSkipUpToDate,
                  });
                  setPendingSyncSidecarsLibrary(null);
                } catch (err) {
                  setSyncSidecarsError(
                    err instanceof ApiError
                      ? err.message
                      : err instanceof Error
                        ? err.message
                        : 'Failed to start sidecar sync'
                  );
                } finally {
                  setStartingSidecarSync(false);
                }
              }}
              className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 px-3.5 py-1.5 text-xs font-semibold text-stone-950 transition hover:bg-amber-400 disabled:opacity-50"
            >
              {startingSidecarSync ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <FileText className="h-3.5 w-3.5" />
              )}
              {startingSidecarSync ? 'Starting…' : 'Sync Sidecars'}
            </button>
          </div>
        </Modal>
      )}

      {/* Delete confirmation modal */}
      {confirmDelete && (
        <Modal
          onClose={() => setConfirmDelete(null)}
          disableClose={deleting}
          ariaLabel="Delete Library?"
          panelClassName="max-w-md rounded-2xl border border-stone-800 bg-stone-950 theme-modal-shadow"
        >
          <div className="flex shrink-0 items-center justify-between border-b border-stone-800 px-5 py-4">
            <div className="flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 text-rose-400" />
              <h3 className="text-sm font-semibold text-stone-100">Delete Library?</h3>
            </div>
            <button
              type="button"
              disabled={deleting}
              onClick={() => setConfirmDelete(null)}
              aria-label="Close delete library modal"
              className="rounded-lg p-1 text-stone-400 hover:bg-stone-800 hover:text-stone-100 disabled:opacity-50"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-5 py-4 text-sm text-stone-300">
            <p>
              Are you sure you want to delete{' '}
              <span className="font-semibold text-stone-100">"{confirmDelete.name}"</span>?
            </p>
            <p className="text-xs text-stone-400">
              This will remove{' '}
              <span className="font-semibold text-stone-200">
                {confirmDelete.bookCount} {confirmDelete.bookCount === 1 ? 'book' : 'books'}
              </span>{' '}
              and their cached covers from the database. Your listening history, progress, finished
              status, and bookmarks will be archived and automatically restored if the books are
              scanned again later. Your audio files on disk will not be affected.
            </p>
          </div>

          <div className="flex shrink-0 items-center justify-end gap-2 border-t border-stone-800 px-5 py-3.5">
            <button
              type="button"
              disabled={deleting}
              onClick={() => setConfirmDelete(null)}
              className="rounded-xl border border-stone-700 bg-stone-900 px-4 py-2 text-xs font-medium text-stone-300 transition hover:bg-stone-800 disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={deleting}
              onClick={() => void handleConfirmDelete()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600 px-4 py-2 text-xs font-semibold text-white transition hover:bg-rose-500 disabled:opacity-50"
            >
              {deleting ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Trash2 className="h-3.5 w-3.5" />
              )}
              {deleting ? 'Deleting…' : 'Delete Library'}
            </button>
          </div>
        </Modal>
      )}
    </section>
  );
}
