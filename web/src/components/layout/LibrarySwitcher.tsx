import { Check, ChevronDown, Loader2, Plus, Settings2 } from 'lucide-react';
import { useCallback, useRef, useState } from 'react';
import { LibraryIcon } from '../../lib/library-icons';
import { usePopoverDismiss } from '../../lib/usePopoverDismiss';
import { usePopoverPosition } from '../../lib/usePopoverPosition';
import type { LibrarySummary } from '../../types/api';

interface LibrarySwitcherProps {
  libraries: LibrarySummary[];
  activeLibrary: LibrarySummary | null;
  isAdmin: boolean;
  scanningLibraryIds: Set<string>;
  onSelect: (libraryId: string) => void;
  onManageLibraries: () => void;
  onAddLibrary: () => void;
}

export function LibrarySwitcher({
  libraries,
  activeLibrary,
  isAdmin,
  scanningLibraryIds,
  onSelect,
  onManageLibraries,
  onAddLibrary,
}: LibrarySwitcherProps) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const popoverStyle = usePopoverPosition({
    open,
    anchorRef: containerRef,
    panelRef,
    align: 'left',
    side: 'bottom',
    offset: 6,
  });

  const closeMenu = useCallback(() => setOpen(false), []);
  usePopoverDismiss({ open, containerRef, onClose: closeMenu });

  if (libraries.length === 0 && !isAdmin) {
    return null;
  }

  return (
    <div ref={containerRef} className="relative min-w-0 max-w-full">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="listbox"
        aria-expanded={open}
        title="Switch library"
        className="inline-flex h-9 max-w-full items-center gap-2 rounded-xl border border-stone-800 bg-stone-900/90 px-2.5 text-xs font-medium text-stone-100 transition hover:border-amber-500/40 hover:bg-stone-900 sm:max-w-[160px] sm:px-3 md:max-w-[200px] lg:max-w-[220px]"
      >
        {activeLibrary ? (
          <>
            <LibraryIcon name={activeLibrary.icon} className="h-4 w-4 shrink-0 text-amber-400" />
            <span className="truncate">{activeLibrary.name}</span>
          </>
        ) : (
          <span className="truncate text-stone-400">No Library</span>
        )}
        <ChevronDown
          className={`ml-0.5 h-3.5 w-3.5 shrink-0 text-stone-500 transition-transform ${
            open ? 'rotate-180 text-stone-300' : ''
          }`}
        />
      </button>

      {open && (
        <div
          ref={panelRef}
          role="listbox"
          style={popoverStyle}
          className="absolute z-40 flex w-72 max-w-[calc(100vw-2rem)] flex-col overflow-y-auto rounded-xl border border-stone-800 bg-stone-950/98 py-1.5 shadow-2xl shadow-black/70 backdrop-blur-xl sm:w-60 sm:py-1"
        >
          {libraries.length === 0 ? (
            <div className="px-4 py-3 text-sm text-stone-500 sm:px-3 sm:text-xs">
              No libraries configured yet.
            </div>
          ) : (
            <div className="min-h-0 max-h-80 overflow-y-auto py-0.5 sm:max-h-72">
              {libraries.map((lib) => {
                const isSelected = activeLibrary?.id === lib.id;
                const isScanning = lib.isScanning || scanningLibraryIds.has(lib.id);
                return (
                  <button
                    key={lib.id}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    onClick={() => {
                      onSelect(lib.id);
                      setOpen(false);
                    }}
                    className={`relative flex min-h-[44px] w-full items-center justify-between gap-3 px-4 py-3 text-left text-sm transition sm:min-h-0 sm:gap-2 sm:px-3 sm:py-2 sm:text-xs ${
                      isSelected
                        ? 'bg-amber-500/12 font-semibold text-amber-200'
                        : 'text-stone-300 hover:bg-stone-900 hover:text-stone-100'
                    }`}
                  >
                    {isSelected && (
                      <span className="absolute inset-y-1 left-0 w-0.5 rounded-r bg-amber-400" />
                    )}
                    <span className="flex min-w-0 items-center gap-3 sm:gap-2.5">
                      <LibraryIcon
                        name={lib.icon}
                        className={`h-5 w-5 shrink-0 sm:h-4 sm:w-4 ${
                          isSelected ? 'text-amber-400' : 'text-stone-400'
                        }`}
                      />
                      <span className="truncate">{lib.name}</span>
                    </span>
                    <span className="flex shrink-0 items-center gap-1.5 text-xs text-stone-500 sm:text-[11px]">
                      {isScanning && (
                        <Loader2 className="h-3.5 w-3.5 animate-spin text-amber-400 sm:h-3 sm:w-3" />
                      )}
                      <span>{lib.bookCount}</span>
                      {isSelected && <Check className="h-4 w-4 text-amber-400 sm:h-3.5 sm:w-3.5" />}
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          {isAdmin && (
            <div className="mt-1 shrink-0 border-t border-stone-800/80 pt-1">
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  onAddLibrary();
                }}
                className="flex min-h-[44px] w-full items-center gap-3 px-4 py-3 text-left text-sm text-stone-300 transition hover:bg-stone-900 hover:text-amber-300 sm:min-h-0 sm:gap-2.5 sm:px-3 sm:py-2 sm:text-xs"
              >
                <Plus className="h-4 w-4 text-amber-400 sm:h-3.5 sm:w-3.5" />
                <span>Add Library</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  onManageLibraries();
                }}
                className="flex min-h-[44px] w-full items-center gap-3 px-4 py-3 text-left text-sm text-stone-300 transition hover:bg-stone-900 hover:text-stone-100 sm:min-h-0 sm:gap-2.5 sm:px-3 sm:py-2 sm:text-xs"
              >
                <Settings2 className="h-4 w-4 text-stone-400 sm:h-3.5 sm:w-3.5" />
                <span>Manage Libraries</span>
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
