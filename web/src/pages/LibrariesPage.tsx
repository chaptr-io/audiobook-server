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
  GripVertical,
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
import { useEffect, useMemo, useRef, useState } from 'react';
import { ApiError, api } from '../lib/api';
import { getEffectiveFolderMappings, PROTOCOL_SCHEME } from '../lib/client-paths';
import { LibraryIcon } from '../lib/library-icons';
import { useModalBackHandler } from '../lib/useModalBackHandler';
import { usePopoverPosition } from '../lib/usePopoverPosition';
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

  useModalBackHandler(() => setPendingCheckLibrary(null), {
    enabled: Boolean(pendingCheckLibrary),
  });
  useModalBackHandler(
    () => {
      if (!startingSidecarSync) {
        setPendingSyncSidecarsLibrary(null);
        setSyncSidecarsError(null);
      }
    },
    {
      enabled: Boolean(pendingSyncSidecarsLibrary),
      canClose: () => !startingSidecarSync,
    }
  );
  const [deleting, setDeleting] = useState(false);
  const [draggedId, setDraggedId] = useState<string | null>(null);
  const [dragOverId, setDragOverId] = useState<string | null>(null);
  const [reordering, setReordering] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const menuPanelRef = useRef<HTMLDivElement | null>(null);
  const menuPopoverStyle = usePopoverPosition({
    open: openMenuId !== null,
    anchorRef: menuRef,
    panelRef: menuPanelRef,
    align: 'right',
    side: 'bottom',
    offset: 4,
    recomputeKey: openMenuId,
  });

  useEffect(() => {
    if (!openMenuId) return;
    const handleOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setOpenMenuId(null);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpenMenuId(null);
    };
    document.addEventListener('mousedown', handleOutside);
    window.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      window.removeEventListener('keydown', handleKey);
    };
  }, [openMenuId]);

  useEffect(() => {
    if (!confirmDelete) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !deleting) setConfirmDelete(null);
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [confirmDelete, deleting]);

  useModalBackHandler(() => setConfirmDelete(null), {
    enabled: confirmDelete !== null,
    canClose: () => !deleting,
  });

  const commitReorder = async (nextOrder: LibrarySummary[]) => {
    setReordering(true);
    setError(null);
    onLibrariesReordered(nextOrder);
    try {
      const res = await api.reorderLibraries(nextOrder.map((l) => l.id));
      onLibrariesReordered(res.items);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to reorder libraries');
    } finally {
      setReordering(false);
    }
  };

  const handleDropOn = (targetId: string) => {
    if (!draggedId || draggedId === targetId) {
      setDraggedId(null);
      setDragOverId(null);
      return;
    }
    const fromIdx = libraries.findIndex((l) => l.id === draggedId);
    const toIdx = libraries.findIndex((l) => l.id === targetId);
    if (fromIdx === -1 || toIdx === -1) {
      setDraggedId(null);
      setDragOverId(null);
      return;
    }
    const next = [...libraries];
    const [moved] = next.splice(fromIdx, 1);
    next.splice(toIdx, 0, moved!);
    setDraggedId(null);
    setDragOverId(null);
    void commitReorder(next);
  };

  const moveByOffset = (index: number, delta: -1 | 1) => {
    const targetIdx = index + delta;
    if (targetIdx < 0 || targetIdx >= libraries.length) return;
    const next = [...libraries];
    const [moved] = next.splice(index, 1);
    next.splice(targetIdx, 0, moved!);
    void commitReorder(next);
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
            <div className="divide-y divide-stone-800/70 rounded-xl border border-stone-800/80 bg-stone-950/60">
              {libraries.map((lib, index) => {
                const isActive = lib.id === activeLibraryId;
                const isScanning = lib.isScanning || scanningLibraryIds.has(lib.id);
                const isCancelling = Boolean(cancellingLibraryIds?.has(lib.id));
                const isMenuOpen = openMenuId === lib.id;
                const isDragOver = dragOverId === lib.id && draggedId !== lib.id;

                return (
                  <div
                    key={lib.id}
                    draggable={!reordering}
                    onDragStart={() => setDraggedId(lib.id)}
                    onDragOver={(e) => {
                      e.preventDefault();
                      if (dragOverId !== lib.id) setDragOverId(lib.id);
                    }}
                    onDragLeave={() => {
                      if (dragOverId === lib.id) setDragOverId(null);
                    }}
                    onDrop={(e) => {
                      e.preventDefault();
                      handleDropOn(lib.id);
                    }}
                    onDragEnd={() => {
                      setDraggedId(null);
                      setDragOverId(null);
                    }}
                    className={`relative flex items-stretch justify-between transition ${
                      isActive ? 'bg-stone-900/70' : 'hover:bg-stone-900/40'
                    } ${isDragOver ? 'ring-2 ring-inset ring-amber-500/60' : ''} ${
                      draggedId === lib.id ? 'opacity-50' : ''
                    } ${index === 0 ? 'rounded-t-xl' : ''} ${
                      index === libraries.length - 1 ? 'rounded-b-xl' : ''
                    }`}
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
                          const summary = mapped.map((m) => m.effectiveClientPath).join(' • ');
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
                          title={isCancelling ? 'Stopping scan…' : `Cancel scan of "${lib.name}"`}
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
                      <div className="relative" ref={isMenuOpen ? menuRef : null}>
                        <button
                          type="button"
                          onClick={() => setOpenMenuId(isMenuOpen ? null : lib.id)}
                          aria-label={`Actions for ${lib.name}`}
                          className="rounded-lg p-1.5 text-stone-400 transition hover:bg-stone-800 hover:text-stone-100"
                        >
                          <MoreVertical className="h-4 w-4" />
                        </button>

                        {isMenuOpen && (
                          <div
                            ref={menuPanelRef}
                            style={menuPopoverStyle}
                            className="absolute z-30 w-48 overflow-y-auto rounded-xl border border-stone-800 bg-stone-950 py-1 shadow-2xl shadow-black/75"
                          >
                            <button
                              type="button"
                              onClick={() => {
                                setOpenMenuId(null);
                                onEditLibrary(lib);
                              }}
                              className="flex w-full items-center gap-2.5 px-3.5 py-2 text-left text-xs text-stone-200 transition hover:bg-stone-900"
                            >
                              <Pencil className="h-3.5 w-3.5 text-stone-400" />
                              Edit
                            </button>
                            <button
                              type="button"
                              disabled={isScanning}
                              onClick={() => {
                                setOpenMenuId(null);
                                onScanLibrary(lib);
                              }}
                              className="flex w-full items-center gap-2.5 px-3.5 py-2 text-left text-xs text-stone-200 transition hover:bg-stone-900 disabled:opacity-50"
                            >
                              <RefreshCw className="h-3.5 w-3.5 text-stone-400" />
                              Scan
                            </button>
                            <button
                              type="button"
                              disabled={isScanning || lib.bookCount === 0}
                              onClick={() => {
                                setOpenMenuId(null);
                                onImportLibraryFileMetadata(lib);
                              }}
                              className="flex w-full items-center gap-2.5 px-3.5 py-2 text-left text-xs text-stone-200 transition hover:bg-stone-900 disabled:opacity-50"
                            >
                              <ArrowDownToLine className="h-3.5 w-3.5 text-amber-400" />
                              Import File Metadata
                            </button>
                            <button
                              type="button"
                              disabled={isScanning || lib.bookCount === 0}
                              onClick={() => {
                                setOpenMenuId(null);
                                setPendingCheckLibrary(lib);
                              }}
                              className="flex w-full items-center gap-2.5 px-3.5 py-2 text-left text-xs text-stone-200 transition hover:bg-stone-900 disabled:opacity-50"
                            >
                              <FileSearch className="h-3.5 w-3.5 text-amber-400" />
                              Check File Metadata
                            </button>
                            {onSyncLibrarySidecars && (
                              <button
                                type="button"
                                disabled={isScanning || lib.bookCount === 0}
                                onClick={() => {
                                  setOpenMenuId(null);
                                  setSyncSidecarsScope('matched_or_analyzed');
                                  setSyncSidecarsSkipUpToDate(true);
                                  setSyncSidecarsError(null);
                                  setPendingSyncSidecarsLibrary(lib);
                                }}
                                className="flex w-full items-center gap-2.5 px-3.5 py-2 text-left text-xs text-stone-200 transition hover:bg-stone-900 disabled:opacity-50"
                              >
                                <FileText className="h-3.5 w-3.5 text-amber-400" />
                                Sync Sidecars…
                              </button>
                            )}
                            <button
                              type="button"
                              disabled={isScanning || lib.bookCount === 0}
                              onClick={() => {
                                setOpenMenuId(null);
                                onOrganizeLibrary(lib);
                              }}
                              className="flex w-full items-center gap-2.5 px-3.5 py-2 text-left text-xs text-stone-200 transition hover:bg-stone-900 disabled:opacity-50"
                            >
                              <FolderSync className="h-3.5 w-3.5 text-amber-400" />
                              Organize Files…
                            </button>

                            {libraries.length > 1 && (
                              <div className="my-1 border-t border-stone-800/80 pt-1 sm:hidden">
                                <button
                                  type="button"
                                  disabled={index === 0 || reordering}
                                  onClick={() => {
                                    setOpenMenuId(null);
                                    moveByOffset(index, -1);
                                  }}
                                  className="flex w-full items-center gap-2.5 px-3.5 py-2 text-left text-xs text-stone-300 transition hover:bg-stone-900 disabled:opacity-40"
                                >
                                  <ArrowUp className="h-3.5 w-3.5 text-stone-400" />
                                  Move Up
                                </button>
                                <button
                                  type="button"
                                  disabled={index === libraries.length - 1 || reordering}
                                  onClick={() => {
                                    setOpenMenuId(null);
                                    moveByOffset(index, 1);
                                  }}
                                  className="flex w-full items-center gap-2.5 px-3.5 py-2 text-left text-xs text-stone-300 transition hover:bg-stone-900 disabled:opacity-40"
                                >
                                  <ArrowDown className="h-3.5 w-3.5 text-stone-400" />
                                  Move Down
                                </button>
                              </div>
                            )}

                            <div className="my-1 border-t border-stone-800/80 pt-1">
                              <button
                                type="button"
                                disabled={isScanning}
                                onClick={() => {
                                  setOpenMenuId(null);
                                  setConfirmDelete(lib);
                                }}
                                className="flex w-full items-center gap-2.5 px-3.5 py-2 text-left text-xs text-rose-400 transition hover:bg-rose-500/10 hover:text-rose-300 disabled:opacity-50"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                                Delete
                              </button>
                            </div>
                          </div>
                        )}
                      </div>

                      {/* Drag handle */}
                      {libraries.length > 1 && (
                        <div
                          title="Drag to reorder libraries"
                          className="hidden cursor-grab items-center rounded-lg p-1 text-stone-600 transition hover:text-stone-300 active:cursor-grabbing sm:flex"
                        >
                          <GripVertical className="h-4 w-4" />
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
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
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
          onClick={() => setPendingCheckLibrary(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="check-file-metadata-modal-title"
            className="w-full max-w-md overflow-hidden rounded-2xl border border-stone-800 bg-stone-950 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-stone-800 px-5 py-4">
              <div className="flex items-center gap-2">
                <FileSearch className="h-4 w-4 text-amber-400" />
                <h3
                  id="check-file-metadata-modal-title"
                  className="text-sm font-semibold text-stone-100"
                >
                  Check File Metadata
                </h3>
                <span className="rounded-md bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-medium text-emerald-300 ring-1 ring-emerald-500/25">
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

            <div className="space-y-3 px-5 py-4 text-sm text-stone-300">
              <p>
                Check embedded audio tags for{' '}
                <span className="font-semibold text-stone-100">"{pendingCheckLibrary.name}"</span> (
                {pendingCheckLibrary.bookCount}{' '}
                {pendingCheckLibrary.bookCount === 1 ? 'book' : 'books'})?
              </p>
              <p className="text-xs leading-relaxed text-stone-400">
                This probes each book&apos;s primary audio file, compares its embedded tags and
                cover against the server database, and updates the sync/diff status so you can see
                which books are out of sync.
              </p>
              <div className="rounded-xl border border-emerald-500/25 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-200">
                <strong>Read-only:</strong> No audio files will be modified and no book metadata
                will be overwritten.
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 border-t border-stone-800 px-5 py-3.5">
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
          </div>
        </div>
      )}

      {/* Sync Sidecars (metadata.json) confirmation modal */}
      {pendingSyncSidecarsLibrary && onSyncLibrarySidecars && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
          onClick={() => {
            if (!startingSidecarSync) {
              setPendingSyncSidecarsLibrary(null);
              setSyncSidecarsError(null);
            }
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="sync-sidecars-modal-title"
            className="w-full max-w-md overflow-hidden rounded-2xl border border-stone-800 bg-stone-950 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-stone-800 px-5 py-4">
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

            <div className="space-y-3 px-5 py-4 text-sm text-stone-300">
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
                <code>loudness</code>) alongside each audiobook so future scans preserve them
                without re-running FFmpeg. Existing chapters and custom fields are preserved.
              </p>

              <div className="space-y-2.5 rounded-xl border border-stone-800 bg-stone-900/50 p-3">
                <div className="space-y-1">
                  <label
                    htmlFor="sync-sidecars-scope"
                    className="block text-xs font-medium text-stone-100"
                  >
                    Books to include
                  </label>
                  <select
                    id="sync-sidecars-scope"
                    name="syncSidecarsScope"
                    value={syncSidecarsScope}
                    disabled={startingSidecarSync}
                    onChange={(e) =>
                      setSyncSidecarsScope(
                        e.target.value as 'matched_or_analyzed' | 'matched' | 'all'
                      )
                    }
                    className="w-full rounded-lg border border-stone-700 bg-stone-950 px-2.5 py-1.5 text-xs text-stone-100 focus:border-amber-500/60 focus:outline-none focus:ring-1 focus:ring-amber-500/40 disabled:opacity-50"
                  >
                    <option value="matched_or_analyzed">
                      Matched or loudness-analyzed books (Recommended)
                    </option>
                    <option value="matched">Only matched books</option>
                    <option value="all">All books in library</option>
                  </select>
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
                    <span className="font-medium text-stone-100">
                      Skip books already up to date
                    </span>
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

            <div className="flex items-center justify-end gap-2 border-t border-stone-800 px-5 py-3.5">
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
          </div>
        </div>
      )}

      {/* Delete confirmation modal */}
      {confirmDelete && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
          onClick={() => !deleting && setConfirmDelete(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            className="w-full max-w-md overflow-hidden rounded-2xl border border-stone-800 bg-stone-950 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-stone-800 px-5 py-4">
              <div className="flex items-center gap-2">
                <AlertTriangle className="h-4 w-4 text-rose-400" />
                <h3 className="text-sm font-semibold text-stone-100">Delete Library?</h3>
              </div>
              <button
                type="button"
                disabled={deleting}
                onClick={() => setConfirmDelete(null)}
                className="rounded-lg p-1 text-stone-400 hover:bg-stone-800 hover:text-stone-100 disabled:opacity-50"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-3 px-5 py-4 text-sm text-stone-300">
              <p>
                Are you sure you want to delete{' '}
                <span className="font-semibold text-stone-100">"{confirmDelete.name}"</span>?
              </p>
              <p className="text-xs text-stone-400">
                This will remove{' '}
                <span className="font-semibold text-stone-200">
                  {confirmDelete.bookCount} {confirmDelete.bookCount === 1 ? 'book' : 'books'}
                </span>{' '}
                and their cached covers from the database. Your listening history, progress,
                finished status, and bookmarks will be archived and automatically restored if the
                books are scanned again later. Your audio files on disk will not be affected.
              </p>
            </div>

            <div className="flex items-center justify-end gap-2 border-t border-stone-800 px-5 py-3.5">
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
          </div>
        </div>
      )}
    </section>
  );
}
