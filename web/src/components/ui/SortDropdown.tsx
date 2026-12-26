import { useInteractions, useListNavigation, useMergeRefs } from '@floating-ui/react';
import { ArrowDown, ArrowUp, ChevronDown } from 'lucide-react';
import { type KeyboardEvent, useCallback, useId, useRef, useState } from 'react';
import type { SortDirection } from '../../lib/sort';
import { useFloatingPopover } from '../../lib/useFloatingPopover';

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
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const selectedIndex = options.findIndex((opt) => opt.value === value);
  const activeOption = selectedIndex >= 0 ? options[selectedIndex] : options[0];

  const handleOpenChange = useCallback(
    (nextOpen: boolean) => {
      setOpen(nextOpen);
      setActiveIndex(nextOpen ? (selectedIndex >= 0 ? selectedIndex : 0) : null);
    },
    [selectedIndex]
  );

  const { refs, context, floatingStyles, dismissInteraction } = useFloatingPopover({
    open,
    onOpenChange: handleOpenChange,
    align: 'right',
    side: 'bottom',
    offset: 6,
    topLayer: true,
    returnFocusRef: triggerRef,
  });

  const listNavigation = useListNavigation(context, {
    listRef: optionRefs,
    activeIndex,
    selectedIndex: selectedIndex >= 0 ? selectedIndex : null,
    onNavigate: setActiveIndex,
    loop: true,
    virtual: true,
    focusItemOnOpen: false,
    focusItemOnHover: false,
    scrollItemIntoView: false,
    openOnArrowKeyDown: true,
  });

  const { getReferenceProps, getFloatingProps } = useInteractions([
    dismissInteraction,
    listNavigation,
  ]);

  const mergedTriggerRef = useMergeRefs([refs.setReference, triggerRef]);
  const listboxId = useId();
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
  };

  const handleKeyDown = (e: KeyboardEvent) => {
    if (!open) return;
    if (e.key === 'Enter' || e.key === ' ') {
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
      <button
        ref={mergedTriggerRef}
        type="button"
        role="combobox"
        aria-label={resolvedTriggerAriaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listboxId : undefined}
        aria-activedescendant={activeOptionId}
        {...getReferenceProps({
          onClick: () => handleOpenChange(!open),
          onKeyDown: handleKeyDown,
        })}
        className={`inline-flex h-9 items-center justify-between gap-1 rounded-xl border px-2.5 text-xs font-medium transition sm:gap-2 sm:px-3 ${buttonClassName} ${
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
          id={listboxId}
          ref={refs.setFloating}
          popover="manual"
          role="listbox"
          aria-label={ariaLabel}
          style={floatingStyles}
          {...getFloatingProps({ onKeyDown: handleKeyDown })}
          className="animate-popover-in z-40 m-0 w-52 overflow-y-auto rounded-xl border border-stone-700/80 bg-stone-900/95 py-1 theme-popover-shadow backdrop-blur-xl"
        >
          {options.map((opt, idx) => {
            const isSelected = opt.value === value;
            const isHighlighted = idx === activeIndex;
            return (
              <button
                key={opt.value}
                id={`${listboxId}-opt-${idx}`}
                ref={(el) => {
                  optionRefs.current[idx] = el;
                }}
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
                className={`flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs transition ${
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
        </div>
      )}
    </div>
  );
}
