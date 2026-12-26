import { Popover } from '@base-ui/react/popover';
import { Check, ChevronDown, Loader2, Plus, Settings2 } from 'lucide-react';
import { useState } from 'react';
import { getFloatingViewportPadding, usePopoverScrollMask } from '../../lib/floating-viewport';
import { LibraryIcon } from '../../lib/library-icons';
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
  const [popupEl, setPopupEl] = useState<HTMLDivElement | null>(null);
  const scrollMaskStyle = usePopoverScrollMask(open, popupEl, libraries.length);

  if (libraries.length === 0 && !isAdmin) {
    return null;
  }

  return (
    <div className="relative min-w-0 max-w-full">
      <Popover.Root open={open} onOpenChange={setOpen} modal={false}>
        <Popover.Trigger
          aria-haspopup="listbox"
          title="Switch library"
          className="inline-flex h-9 max-w-full cursor-pointer items-center gap-2 rounded-xl border border-stone-800 bg-stone-900/90 px-2.5 text-xs font-medium text-stone-100 transition hover:border-amber-500/40 hover:bg-stone-900 sm:max-w-[160px] sm:px-3 md:max-w-[200px] lg:max-w-[220px]"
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
        </Popover.Trigger>

        {open && (
          <Popover.Portal>
            <Popover.Positioner
              side="bottom"
              align="start"
              sideOffset={6}
              collisionPadding={getFloatingViewportPadding(8)}
              className="z-[64]"
            >
              <Popover.Popup
                ref={setPopupEl}
                role="listbox"
                aria-label="Switch library"
                style={scrollMaskStyle}
                className="ambient-glass-popover animate-popover-in flex max-h-[var(--available-height)] w-60 max-w-[calc(100vw-2rem)] flex-col overflow-y-auto rounded-2xl border border-stone-800 bg-stone-950/98 py-1 theme-popover-shadow backdrop-blur-xl outline-none"
              >
                {libraries.length === 0 ? (
                  <div className="px-3 py-2 text-xs text-stone-500">
                    No libraries configured yet.
                  </div>
                ) : (
                  <div className="min-h-0 max-h-72 overflow-y-auto py-0.5">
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
                          className={`relative flex w-full cursor-pointer items-center justify-between gap-2 px-3 py-2 text-left text-xs transition ${
                            isSelected
                              ? 'bg-amber-500/15 font-semibold text-amber-200'
                              : 'text-stone-300 hover:bg-stone-800/50 hover:text-stone-100'
                          }`}
                        >
                          {isSelected && (
                            <span className="absolute inset-y-1 left-0 w-0.5 rounded-r bg-amber-400" />
                          )}
                          <span className="flex min-w-0 items-center gap-2.5">
                            <LibraryIcon
                              name={lib.icon}
                              className={`h-4 w-4 shrink-0 ${
                                isSelected ? 'text-amber-400' : 'text-stone-400'
                              }`}
                            />
                            <span className="truncate">{lib.name}</span>
                          </span>
                          <span className="flex shrink-0 items-center gap-1.5 text-[11px] text-stone-500">
                            {isScanning && (
                              <Loader2 className="h-3 w-3 animate-spin text-amber-400" />
                            )}
                            <span>{lib.bookCount}</span>
                            {isSelected && <Check className="h-3.5 w-3.5 text-amber-400" />}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}

                {isAdmin && (
                  <div className="mt-1 shrink-0 border-t border-stone-800/60 pt-1">
                    <button
                      type="button"
                      onClick={() => {
                        setOpen(false);
                        onAddLibrary();
                      }}
                      className="flex w-full cursor-pointer items-center gap-2.5 px-3 py-2 text-left text-xs text-stone-300 transition hover:bg-stone-800/50 hover:text-amber-300"
                    >
                      <Plus className="h-3.5 w-3.5 text-amber-400" />
                      <span>Add Library</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setOpen(false);
                        onManageLibraries();
                      }}
                      className="flex w-full cursor-pointer items-center gap-2.5 px-3 py-2 text-left text-xs text-stone-300 transition hover:bg-stone-800/50 hover:text-stone-100"
                    >
                      <Settings2 className="h-3.5 w-3.5 text-stone-400" />
                      <span>Manage Libraries</span>
                    </button>
                  </div>
                )}
              </Popover.Popup>
            </Popover.Positioner>
          </Popover.Portal>
        )}
      </Popover.Root>
    </div>
  );
}
