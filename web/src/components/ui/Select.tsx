import { Check, ChevronDown } from 'lucide-react';
import {
  type KeyboardEvent,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { usePopoverDismiss } from '../../lib/usePopoverDismiss';
import { usePopoverPosition } from '../../lib/usePopoverPosition';

export interface SelectOption<T extends string = string> {
  value: T;
  label: string;
  disabled?: boolean;
  title?: string;
}

export interface SelectOptionGroup<T extends string = string> {
  label: string;
  options: ReadonlyArray<SelectOption<T>>;
}

export type SelectOptionItem<T extends string = string> = SelectOption<T> | SelectOptionGroup<T>;

export interface SelectProps<T extends string = string> {
  options: ReadonlyArray<SelectOptionItem<T>>;
  value: T;
  onChange: (value: T) => void;
  placeholder?: string;
  id?: string;
  disabled?: boolean;
  ariaLabel?: string;
  ariaLabelledBy?: string;
  size?: 'xs' | 'sm' | 'md';
  variant?: 'default' | 'surface' | 'ghost';
  align?: 'left' | 'right';
  side?: 'bottom' | 'top';
  className?: string;
  triggerClassName?: string;
  panelClassName?: string;
}

function isOptionGroup<T extends string>(item: SelectOptionItem<T>): item is SelectOptionGroup<T> {
  return 'options' in item;
}

const SCROLL_FADE_MARGIN_PX = 24;

function getOffsetTopWithin(el: HTMLElement, ancestor: HTMLElement): number {
  let top = 0;
  let node: HTMLElement | null = el;
  while (node && node !== ancestor) {
    top += node.offsetTop;
    node = node.offsetParent as HTMLElement | null;
  }
  return top;
}

const SIZE_CLASSES: Record<NonNullable<SelectProps['size']>, string> = {
  xs: 'gap-1 rounded-md px-2 py-1 text-[11px]',
  sm: 'gap-1.5 rounded-lg px-2.5 py-1.5 text-xs',
  md: 'gap-2 rounded-xl px-3 py-2 text-sm',
};

const CHEVRON_CLASSES: Record<NonNullable<SelectProps['size']>, string> = {
  xs: 'h-3 w-3',
  sm: 'h-3.5 w-3.5',
  md: 'h-4 w-4',
};

const VARIANT_CLASSES: Record<
  NonNullable<SelectProps['variant']>,
  { closed: string; open: string }
> = {
  default: {
    closed:
      'border border-stone-700 bg-stone-950 text-stone-100 hover:border-stone-600 focus-visible:border-amber-500/60 focus-visible:ring-2 focus-visible:ring-amber-500/15',
    open: 'border border-amber-500/60 bg-stone-950 text-stone-100 ring-2 ring-amber-500/15',
  },
  surface: {
    closed:
      'border border-stone-800 bg-stone-900 text-stone-200 hover:border-stone-700 hover:bg-stone-800/80 focus-visible:border-amber-500/60 focus-visible:ring-2 focus-visible:ring-amber-500/15',
    open: 'border border-amber-500/60 bg-stone-900 text-stone-100 ring-2 ring-amber-500/15',
  },
  ghost: {
    closed:
      'border border-transparent bg-transparent text-stone-100 hover:text-amber-200 focus-visible:border-amber-500/50 focus-visible:ring-2 focus-visible:ring-amber-500/15',
    open: 'border border-amber-500/50 bg-stone-900/70 text-stone-100 ring-2 ring-amber-500/15',
  },
};

export function Select<T extends string = string>({
  options,
  value,
  onChange,
  placeholder,
  id,
  disabled = false,
  ariaLabel,
  ariaLabelledBy,
  size = 'sm',
  variant = 'default',
  align = 'left',
  side = 'bottom',
  className = '',
  triggerClassName = '',
  panelClassName = '',
}: SelectProps<T>) {
  const autoId = useId();
  const triggerId = id ?? autoId;
  const listboxId = `${triggerId}-listbox`;

  const [open, setOpen] = useState(false);
  const [highlightedIndex, setHighlightedIndex] = useState(-1);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const wasOpenRef = useRef(false);
  const typeaheadRef = useRef<{ query: string; timer: number | null }>({
    query: '',
    timer: null,
  });

  const flatOptions = useMemo(() => {
    const result: Array<SelectOption<T>> = [];
    for (const item of options) {
      if (isOptionGroup(item)) {
        result.push(...item.options);
      } else {
        result.push(item);
      }
    }
    return result;
  }, [options]);

  const selectedIndex = useMemo(
    () => flatOptions.findIndex((opt) => opt.value === value),
    [flatOptions, value]
  );
  const selectedOption = selectedIndex >= 0 ? flatOptions[selectedIndex] : undefined;

  const closeMenu = useCallback(() => {
    setOpen(false);
    setHighlightedIndex(-1);
  }, []);

  usePopoverDismiss({
    open,
    containerRef,
    onClose: closeMenu,
    returnFocusRef: triggerRef,
  });

  const popoverStyle = usePopoverPosition({
    open,
    anchorRef: containerRef,
    panelRef,
    align,
    side,
    offset: 6,
    topLayer: true,
    matchAnchorWidth: true,
    maxHeightCap: 320,
    recomputeKey: flatOptions.length,
  });

  useEffect(() => {
    if (disabled && open) {
      closeMenu();
    }
  }, [disabled, open, closeMenu]);

  useEffect(() => {
    return () => {
      if (typeaheadRef.current.timer !== null) {
        window.clearTimeout(typeaheadRef.current.timer);
      }
    };
  }, []);

  const findNextEnabledIndex = useCallback(
    (startIndex: number, step: 1 | -1): number => {
      const len = flatOptions.length;
      if (len === 0) return -1;
      for (let i = 0; i < len; i++) {
        const idx = (startIndex + step * i + len) % len;
        if (!flatOptions[idx]?.disabled) return idx;
      }
      return -1;
    },
    [flatOptions]
  );

  const openMenu = useCallback(
    (initialIndex?: number) => {
      if (disabled || flatOptions.length === 0) return;
      const targetIndex =
        initialIndex !== undefined
          ? initialIndex
          : selectedIndex >= 0 && !flatOptions[selectedIndex]?.disabled
            ? selectedIndex
            : findNextEnabledIndex(0, 1);
      setHighlightedIndex(targetIndex);
      setOpen(true);
    },
    [disabled, flatOptions, selectedIndex, findNextEnabledIndex]
  );

  // Scroll only the listbox panel (never the outer page) using transform-independent offsets:
  // - On open, center the selected option so it is clear of both top/bottom scroll-fade masks.
  // - During keyboard navigation, keep a 24px margin clear of the 22px fade mask.
  useLayoutEffect(() => {
    const justOpened = open && !wasOpenRef.current;
    wasOpenRef.current = open;
    if (!open || highlightedIndex < 0) return;

    const panel = panelRef.current;
    const el = optionRefs.current[highlightedIndex];
    if (!panel || !el) return;

    const elTop = getOffsetTopWithin(el, panel);
    const elHeight = el.offsetHeight;
    const elBottom = elTop + elHeight;
    const viewHeight = panel.clientHeight;
    if (viewHeight <= 0) return;

    if (justOpened) {
      panel.scrollTop = Math.max(0, elTop - (viewHeight - elHeight) / 2);
      return;
    }

    if (elTop < panel.scrollTop + SCROLL_FADE_MARGIN_PX) {
      panel.scrollTop = Math.max(0, elTop - SCROLL_FADE_MARGIN_PX);
    } else if (elBottom > panel.scrollTop + viewHeight - SCROLL_FADE_MARGIN_PX) {
      panel.scrollTop = elBottom - viewHeight + SCROLL_FADE_MARGIN_PX;
    }
  }, [open, highlightedIndex]);

  const commitSelection = useCallback(
    (option: SelectOption<T>) => {
      if (option.disabled) return;
      onChange(option.value);
      closeMenu();
      triggerRef.current?.focus({ preventScroll: true });
    },
    [onChange, closeMenu]
  );

  const handleKeyDown = useCallback(
    (e: KeyboardEvent) => {
      if (disabled) return;

      if (!open) {
        if (e.key === 'ArrowDown') {
          e.preventDefault();
          openMenu(
            selectedIndex >= 0 ? findNextEnabledIndex(selectedIndex, 1) : findNextEnabledIndex(0, 1)
          );
        } else if (e.key === 'ArrowUp') {
          e.preventDefault();
          openMenu(
            selectedIndex >= 0
              ? findNextEnabledIndex(selectedIndex, -1)
              : findNextEnabledIndex(flatOptions.length - 1, -1)
          );
        } else if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          openMenu();
        }
        return;
      }

      if (e.key === 'ArrowDown') {
        e.preventDefault();
        const next = findNextEnabledIndex(highlightedIndex < 0 ? 0 : highlightedIndex + 1, 1);
        if (next >= 0) setHighlightedIndex(next);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        const prev = findNextEnabledIndex(
          highlightedIndex < 0 ? flatOptions.length - 1 : highlightedIndex - 1,
          -1
        );
        if (prev >= 0) setHighlightedIndex(prev);
      } else if (e.key === 'Home') {
        e.preventDefault();
        const first = findNextEnabledIndex(0, 1);
        if (first >= 0) setHighlightedIndex(first);
      } else if (e.key === 'End') {
        e.preventDefault();
        const last = findNextEnabledIndex(flatOptions.length - 1, -1);
        if (last >= 0) setHighlightedIndex(last);
      } else if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        const target = highlightedIndex >= 0 ? flatOptions[highlightedIndex] : undefined;
        if (target && !target.disabled) {
          commitSelection(target);
        }
      } else if (e.key === 'Tab') {
        closeMenu();
      } else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
        const nextQuery = (typeaheadRef.current.query + e.key).toLowerCase();
        typeaheadRef.current.query = nextQuery;
        if (typeaheadRef.current.timer !== null) {
          window.clearTimeout(typeaheadRef.current.timer);
        }
        typeaheadRef.current.timer = window.setTimeout(() => {
          typeaheadRef.current.query = '';
          typeaheadRef.current.timer = null;
        }, 500);

        const matchIdx = flatOptions.findIndex(
          (opt) => !opt.disabled && opt.label.toLowerCase().startsWith(nextQuery)
        );
        if (matchIdx >= 0) {
          e.preventDefault();
          setHighlightedIndex(matchIdx);
        }
      }
    },
    [
      disabled,
      open,
      openMenu,
      selectedIndex,
      findNextEnabledIndex,
      flatOptions,
      highlightedIndex,
      commitSelection,
      closeMenu,
    ]
  );

  const displayLabel = selectedOption?.label ?? placeholder ?? String(value ?? '');
  const isPlaceholder = !selectedOption && Boolean(placeholder);
  const variantStyles = VARIANT_CLASSES[variant];
  const optionTextSize = size === 'md' ? 'text-sm' : size === 'xs' ? 'text-[11px]' : 'text-xs';

  // Precompute flat option index mapping for rendering groups seamlessly.
  let renderOptionIndex = 0;

  const renderOptionButton = (opt: SelectOption<T>, idx: number) => {
    const isSelected = opt.value === value;
    const isHighlighted = idx === highlightedIndex;
    return (
      <button
        key={opt.value}
        ref={(el) => {
          optionRefs.current[idx] = el;
        }}
        type="button"
        role="option"
        aria-selected={isSelected}
        aria-disabled={opt.disabled || undefined}
        disabled={opt.disabled}
        title={opt.title ?? opt.label}
        onMouseEnter={() => {
          if (!opt.disabled) setHighlightedIndex(idx);
        }}
        onClick={() => commitSelection(opt)}
        className={`flex w-full items-center justify-between gap-2 px-3 py-2 text-left transition disabled:cursor-not-allowed disabled:opacity-40 ${optionTextSize} ${
          isSelected
            ? 'bg-amber-500/12 font-medium text-amber-300'
            : isHighlighted
              ? 'bg-stone-800 text-stone-100'
              : 'text-stone-300 hover:bg-stone-800 hover:text-stone-100'
        }`}
      >
        <span className="min-w-0 flex-1 truncate">{opt.label}</span>
        {isSelected && <Check aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-amber-400" />}
      </button>
    );
  };

  return (
    <div ref={containerRef} className={`relative ${className}`.trim()}>
      <button
        ref={triggerRef}
        id={triggerId}
        type="button"
        disabled={disabled}
        aria-label={ariaLabel}
        aria-labelledby={ariaLabelledBy}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listboxId : undefined}
        title={selectedOption?.title ?? selectedOption?.label ?? placeholder}
        onClick={() => (open ? closeMenu() : openMenu())}
        onKeyDown={handleKeyDown}
        className={`flex w-full min-w-0 items-center justify-between text-left outline-none transition disabled:cursor-not-allowed disabled:opacity-50 ${
          SIZE_CLASSES[size]
        } ${open ? variantStyles.open : variantStyles.closed} ${triggerClassName}`.trim()}
      >
        <span className={`min-w-0 flex-1 truncate ${isPlaceholder ? 'text-stone-400' : ''}`}>
          {displayLabel}
        </span>
        <ChevronDown
          aria-hidden="true"
          className={`${CHEVRON_CLASSES[size]} shrink-0 text-stone-400 transition-transform ${
            open ? 'rotate-180 text-amber-400' : ''
          }`}
        />
      </button>

      {open && (
        <div
          ref={panelRef}
          id={listboxId}
          popover="manual"
          role="listbox"
          aria-label={ariaLabel}
          aria-labelledby={ariaLabelledBy}
          style={popoverStyle}
          onKeyDown={handleKeyDown}
          className={`animate-popover-in absolute z-40 m-0 overflow-y-auto rounded-xl border border-stone-700/80 bg-stone-900/95 py-1 theme-popover-shadow backdrop-blur-xl ${panelClassName}`.trim()}
        >
          {options.map((item, groupOrItemIdx) => {
            if (isOptionGroup(item)) {
              if (item.options.length === 0) return null;
              return (
                <div
                  key={`group-${item.label}`}
                  role="group"
                  aria-label={item.label}
                  className={groupOrItemIdx > 0 ? 'mt-1 border-t border-stone-800/90 pt-1' : ''}
                >
                  <div className="px-3 py-1 text-[10px] font-semibold uppercase tracking-wider text-stone-500">
                    {item.label}
                  </div>
                  {item.options.map((opt) => renderOptionButton(opt, renderOptionIndex++))}
                </div>
              );
            }

            return renderOptionButton(item, renderOptionIndex++);
          })}
        </div>
      )}
    </div>
  );
}
