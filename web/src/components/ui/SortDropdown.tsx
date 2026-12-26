import { Popover } from '@base-ui/react/popover';
import { ArrowDown, ArrowUp, ChevronDown } from 'lucide-react';
import { type KeyboardEvent, useCallback, useId, useRef, useState } from 'react';
import { getFloatingViewportPadding, usePopoverScrollMask } from '../../lib/floating-viewport';
import type { SortDirection } from '../../lib/sort';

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
  const [activeIndex, setActiveIndex] = useState<number | null>(null);
  const [popupEl, setPopupEl] = useState<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);

  const selectedIndex = options.findIndex((opt) => opt.value === value);
  const activeOption = selectedIndex >= 0 ? options[selectedIndex] : options[0];
  const listboxId = useId();
  const scrollMaskStyle = usePopoverScrollMask(open, popupEl, options.length);

  const handleOpenChange = useCallback(
    (nextOpen: boolean) => {
      setOpen(nextOpen);
      setActiveIndex(nextOpen ? (selectedIndex >= 0 ? selectedIndex : 0) : null);
    },
    [selectedIndex]
  );

  const activeOptionId =
    open && activeIndex !== null && activeIndex >= 0
      ? `${listboxId}-opt-${activeIndex}`
      : undefined;
  const visibleSortLabel = activeOption?.label ?? value;
  const resolvedTriggerAriaLabel =
    visibleSortLabel && !ariaLabel.toLowerCase().includes(visibleSortLabel.toLowerCase())
      ? `${ariaLabel}: ${visibleSortLabel}`
      : ariaLabel;

  const handleSelect = (option: SortDropdownOption<T>) => {
    if (option.value === value) {
      onChange(value, direction === 'asc' ? 'desc' : 'asc');
    } else {
      onChange(option.value, option.defaultDirection);
    }
    setOpen(false);
    setActiveIndex(null);
    triggerRef.current?.focus({ preventScroll: true });
  };

  const handleKeyDown = (e: KeyboardEvent) => {
    if (options.length === 0) return;
    if (!open) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        handleOpenChange(true);
      }
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((prev) => (prev === null ? 0 : (prev + 1) % options.length));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((prev) =>
        prev === null ? options.length - 1 : (prev - 1 + options.length) % options.length
      );
    } else if (e.key === 'Home') {
      e.preventDefault();
      setActiveIndex(0);
    } else if (e.key === 'End') {
      e.preventDefault();
      setActiveIndex(options.length - 1);
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      const target = activeIndex !== null ? options[activeIndex] : undefined;
      if (target) handleSelect(target);
    } else if (e.key === 'Tab') {
      setOpen(false);
      setActiveIndex(null);
    }
  };

  return (
    <div className={`relative ${className}`.trim()}>
      <Popover.Root open={open} onOpenChange={handleOpenChange} modal={false}>
        <Popover.Trigger
          ref={triggerRef}
          role="combobox"
          aria-label={resolvedTriggerAriaLabel}
          aria-haspopup="listbox"
          aria-expanded={open}
          aria-controls={open ? listboxId : undefined}
          aria-activedescendant={activeOptionId}
          onKeyDown={handleKeyDown}
          className={`inline-flex h-9 cursor-pointer items-center justify-between gap-1 rounded-xl border px-2.5 text-xs font-medium transition sm:gap-2 sm:px-3 ${buttonClassName} ${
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
        </Popover.Trigger>

        {open && (
          <Popover.Portal>
            <Popover.Positioner
              side="bottom"
              align="end"
              sideOffset={6}
              collisionPadding={getFloatingViewportPadding(8)}
              className="z-[64]"
            >
              <Popover.Popup
                id={listboxId}
                ref={setPopupEl}
                role="listbox"
                aria-label={ariaLabel}
                initialFocus={false}
                style={scrollMaskStyle}
                onKeyDown={handleKeyDown}
                className="animate-popover-in m-0 max-h-[var(--available-height)] w-52 overflow-y-auto rounded-xl border border-stone-700/80 bg-stone-900/95 py-1 theme-popover-shadow backdrop-blur-xl outline-none"
              >
                {options.map((opt, idx) => {
                  const isSelected = opt.value === value;
                  const isHighlighted = idx === activeIndex;
                  return (
                    <button
                      key={opt.value}
                      id={`${listboxId}-opt-${idx}`}
                      type="button"
                      role="option"
                      aria-selected={isSelected}
                      onMouseEnter={() => setActiveIndex(idx)}
                      onClick={() => handleSelect(opt)}
                      title={
                        isSelected
                          ? `Click again to sort ${direction === 'asc' ? 'descending' : 'ascending'}`
                          : `Sort by ${opt.label}`
                      }
                      className={`flex w-full cursor-pointer items-center justify-between gap-2 px-3 py-2 text-left text-xs transition ${
                        isSelected
                          ? 'bg-amber-500/12 font-medium text-amber-300'
                          : isHighlighted
                            ? 'bg-stone-800 text-stone-100'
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
              </Popover.Popup>
            </Popover.Positioner>
          </Popover.Portal>
        )}
      </Popover.Root>
    </div>
  );
}
