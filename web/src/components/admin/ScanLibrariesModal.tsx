import { HardDrive, RefreshCw, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { LibrarySummary } from '../../types/api';
import { Modal } from '../ui/Modal';

export interface ScanLibrariesSelection {
  all: boolean;
  libraries: LibrarySummary[];
}

interface ScanLibrariesModalProps {
  isOpen: boolean;
  libraries: LibrarySummary[];
  activeLibraryId?: string | null;
  scanningLibraryIds: Set<string>;
  isAllScanning?: boolean;
  onClose: () => void;
  onConfirm: (selection: ScanLibrariesSelection) => void;
}

function getInitialSelectedIds(
  libraries: LibrarySummary[],
  activeLibraryId?: string | null
): Set<string> {
  if (activeLibraryId && libraries.some((lib) => lib.id === activeLibraryId)) {
    return new Set([activeLibraryId]);
  }
  return new Set(libraries.map((lib) => lib.id));
}

export function ScanLibrariesModal({
  isOpen,
  libraries,
  activeLibraryId = null,
  scanningLibraryIds,
  isAllScanning = false,
  onClose,
  onConfirm,
}: ScanLibrariesModalProps) {
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() =>
    getInitialSelectedIds(libraries, activeLibraryId)
  );
  const wasOpenRef = useRef(isOpen);

  useEffect(() => {
    if (isOpen && !wasOpenRef.current) {
      setSelectedIds(getInitialSelectedIds(libraries, activeLibraryId));
    } else if (isOpen) {
      const validIds = new Set(libraries.map((lib) => lib.id));
      setSelectedIds((prev) => {
        let changed = false;
        const next = new Set<string>();
        for (const id of prev) {
          if (validIds.has(id)) {
            next.add(id);
          } else {
            changed = true;
          }
        }
        return changed ? next : prev;
      });
    }
    wasOpenRef.current = isOpen;
  }, [isOpen, libraries, activeLibraryId]);

  if (!isOpen) return null;

  const hasLibraries = libraries.length > 0;
  const allSelected = hasLibraries && selectedIds.size === libraries.length;
  const isLibraryScanning = (lib: LibrarySummary) =>
    Boolean(lib.isScanning) || scanningLibraryIds.has(lib.id);
  const selectedLibraries = libraries.filter((lib) => selectedIds.has(lib.id));
  const scannableSelected = selectedLibraries.filter((lib) => !isLibraryScanning(lib));
  const isConfirmDisabled =
    !hasLibraries ||
    selectedLibraries.length === 0 ||
    isAllScanning ||
    scannableSelected.length === 0;

  const toggleAll = () => {
    if (allSelected) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(libraries.map((lib) => lib.id)));
    }
  };

  const toggleLibrary = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  const handleConfirm = () => {
    if (isConfirmDisabled) return;
    onConfirm({
      all: allSelected && scannableSelected.length === libraries.length,
      libraries: scannableSelected,
    });
  };

  const confirmLabel =
    allSelected && scannableSelected.length === libraries.length
      ? 'Scan All Libraries'
      : scannableSelected.length === 1
        ? 'Scan 1 Library'
        : `Scan ${scannableSelected.length} Libraries`;

  return (
    <Modal
      onClose={onClose}
      ariaLabelledBy="scan-libraries-modal-title"
      backdropClassName="animate-backdrop-in"
      panelClassName="theme-modal-shadow animate-modal-in max-w-md rounded-2xl border border-stone-800 bg-stone-900"
    >
      <div className="flex shrink-0 items-center justify-between border-b border-stone-800 px-5 py-4">
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-amber-500/15 text-amber-400">
            <HardDrive className="h-4 w-4" />
          </div>
          <h2
            id="scan-libraries-modal-title"
            className="truncate text-base font-semibold text-stone-100"
          >
            Scan Libraries
          </h2>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          className="rounded-lg p-1.5 text-stone-400 transition hover:bg-stone-800 hover:text-stone-100"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-5">
        <p className="text-xs leading-relaxed text-stone-400">
          Walks library folders to pick up newly added, removed, or modified audio files, sidecar
          metadata, and cover images.
        </p>

        {!hasLibraries ? (
          <div className="rounded-xl border border-stone-800 bg-stone-950/60 px-4 py-6 text-center text-xs text-stone-400">
            No libraries configured yet.
          </div>
        ) : (
          <div className="space-y-2">
            <label
              className={`flex cursor-pointer items-center justify-between gap-3 rounded-xl border p-3 transition ${
                allSelected
                  ? 'border-amber-500/50 bg-amber-500/10'
                  : 'border-stone-800 bg-stone-950/60 hover:border-stone-700 hover:bg-stone-800/50'
              }`}
            >
              <span className="flex min-w-0 items-center gap-2.5">
                <input
                  id="scan-libraries-all"
                  type="checkbox"
                  checked={allSelected}
                  onChange={toggleAll}
                  className="h-4 w-4 shrink-0 rounded accent-amber-500"
                />
                <span className="text-xs font-semibold text-stone-100">All Libraries</span>
              </span>
              <span className="shrink-0 text-[11px] text-stone-400">
                {libraries.length} {libraries.length === 1 ? 'library' : 'libraries'}
              </span>
            </label>

            <div className="max-h-60 space-y-1.5 overflow-y-auto pr-0.5">
              {libraries.map((library) => {
                const checked = selectedIds.has(library.id);
                const isScanning = isLibraryScanning(library);
                return (
                  <label
                    key={library.id}
                    className={`flex cursor-pointer items-center justify-between gap-3 rounded-xl border px-3 py-2.5 transition ${
                      checked
                        ? 'border-amber-500/35 bg-stone-900'
                        : 'border-stone-800/80 bg-stone-950/40 hover:border-stone-700 hover:bg-stone-900/70'
                    }`}
                  >
                    <span className="flex min-w-0 items-center gap-2.5">
                      <input
                        id={`scan-library-${library.id}`}
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleLibrary(library.id)}
                        className="h-4 w-4 shrink-0 rounded accent-amber-500"
                      />
                      <span className="truncate text-xs font-medium text-stone-200">
                        {library.name}
                      </span>
                    </span>
                    <span className="flex shrink-0 items-center gap-2">
                      {isScanning && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-medium text-amber-300">
                          <RefreshCw className="h-2.5 w-2.5 animate-spin" />
                          Scanning
                        </span>
                      )}
                      <span className="text-[11px] text-stone-400">
                        {library.bookCount} {library.bookCount === 1 ? 'book' : 'books'}
                      </span>
                    </span>
                  </label>
                );
              })}
            </div>
          </div>
        )}
      </div>

      <div className="flex shrink-0 items-center justify-end gap-2.5 border-t border-stone-800 bg-stone-950/60 px-5 py-3.5">
        <button
          type="button"
          onClick={onClose}
          className="rounded-xl border border-stone-700 bg-stone-900 px-4 py-2 text-xs font-medium text-stone-300 transition hover:bg-stone-800"
        >
          Cancel
        </button>
        <button
          type="button"
          onClick={handleConfirm}
          disabled={isConfirmDisabled}
          className="inline-flex items-center gap-2 rounded-xl bg-amber-500 px-4 py-2 text-xs font-semibold text-stone-950 transition hover:bg-amber-400 disabled:opacity-50"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          {confirmLabel}
        </button>
      </div>
    </Modal>
  );
}
