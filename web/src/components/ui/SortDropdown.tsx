import { ArrowDown, ArrowUp, ChevronDown } from 'lucide-react';
import { useCallback, useRef, useState } from 'react';
import type { SortDirection } from '../../lib/sort';
import { usePopoverDismiss } from '../../lib/usePopoverDismiss';
import { usePopoverPosition } from '../../lib/usePopoverPosition';

export interface SortDropdownOption<T extends string> {
  value: T;
  label: string;
  defaultDirection: SortDirection;
}

interface SortDropdownProps<T extends string> {
  options: Array<SortDropdownOption<T>>;
  value: T;
  direction: SortDirection;
  onChange: (value: T, direction: SortDirection) => void;
  ariaLabel?: string;
  className?: string;
  buttonClassName?: string;
}

/**
 * Audiobookshelf-style sort dropdown:
 * - Selecting a different item applies its smart default direction.
 * - Clicking the already-selected item reverses asc <-> desc.
 */
export function SortDropdown<T extends string>({
  options,
  value,
  direction,
  onChange,
  ariaLabel = 'Sort order',
  className = '',
  buttonClassName = 'min-w-[175px]',
}: SortDropdownProps<T>) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const popoverStyle = usePopoverPosition({
    open,
    anchorRef: containerRef,
    panelRef,
    align: 'right',
    side: 'bottom',
    offset: 6,
    topLayer: true,
  });

  const activeOption = options.find((opt) => opt.value === value) ?? options[0];

  const closeMenu = useCallback(() => setOpen(false), []);
  usePopoverDismiss({ open, containerRef, onClose: closeMenu });

  const handleSelect = (option: SortDropdownOption<T>) => {
    if (option.value === value) {
      onChange(value, direction === 'asc' ? 'desc' : 'asc');
    } else {
      onChange(option.value, option.defaultDirection);
    }
    setOpen(false);
  };

  return (
    <div ref={containerRef} className={`relative ${className}`.trim()}>
      <button
        type="button"
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className={`inline-flex items-center justify-between gap-1 rounded-xl border px-2 py-1.5 text-xs font-medium transition sm:gap-2 sm:px-3 ${buttonClassName} ${
          open
            ? 'border-amber-500/60 bg-stone-900 text-stone-100 ring-2 ring-amber-500/15'
            : 'border-stone-800 bg-stone-900 text-stone-200 hover:border-stone-700 hover:bg-stone-800/80'
        }`}
      >
        <span className="flex items-center gap-1 truncate sm:gap-1.5">
          {direction === 'asc' ? (
            <ArrowUp className="h-3.5 w-3.5 shrink-0 text-amber-400" />
          ) : (
            <ArrowDown className="h-3.5 w-3.5 shrink-0 text-amber-400" />
          )}
          <span className="truncate">{activeOption?.label ?? value}</span>
        </span>
        <ChevronDown
          className={`h-3.5 w-3.5 shrink-0 text-stone-400 transition-transform ${
            open ? 'rotate-180' : ''
          }`}
        />
      </button>

      {open && (
        <div
          ref={panelRef}
          popover="manual"
          role="listbox"
          aria-label={ariaLabel}
          style={popoverStyle}
          className="animate-popover-in absolute z-40 m-0 w-52 overflow-y-auto rounded-xl border border-stone-700/80 bg-stone-900/95 py-1 theme-popover-shadow backdrop-blur-xl"
        >
          {options.map((opt) => {
            const isSelected = opt.value === value;
            return (
              <button
                key={opt.value}
                type="button"
                role="option"
                aria-selected={isSelected}
                onClick={() => handleSelect(opt)}
                title={
                  isSelected
                    ? `Click again to sort ${direction === 'asc' ? 'descending' : 'ascending'}`
                    : `Sort by ${opt.label}`
                }
                className={`flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs transition ${
                  isSelected
                    ? 'bg-amber-500/12 font-medium text-amber-300'
                    : 'text-stone-300 hover:bg-stone-800 hover:text-stone-100'
                }`}
              >
                <span className="truncate">{opt.label}</span>
                {isSelected &&
                  (direction === 'asc' ? (
                    <ArrowUp className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                  ) : (
                    <ArrowDown className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                  ))}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
