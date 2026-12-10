import { Check, ChevronDown, Filter, X } from 'lucide-react';
import { useCallback, useRef, useState } from 'react';
import { usePopoverDismiss } from '../../lib/usePopoverDismiss';
import { usePopoverPosition } from '../../lib/usePopoverPosition';

export interface FilterDropdownOption<T extends string> {
  key: T;
  label: string;
  count?: number;
}

export interface FilterDropdownProps<T extends string> {
  options: Array<FilterDropdownOption<T>>;
  value: T;
  defaultValue: T;
  onChange: (value: T) => void;
  label?: string;
  ariaLabel?: string;
  menuAriaLabel?: string;
}

export function FilterDropdown<T extends string>({
  options,
  value,
  defaultValue,
  onChange,
  label = 'Filter',
  ariaLabel = 'Filter',
  menuAriaLabel,
}: FilterDropdownProps<T>) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);

  const closeMenu = useCallback(() => setOpen(false), []);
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
    align: 'right',
    side: 'bottom',
    offset: 6,
    topLayer: true,
  });

  const activeOption =
    value !== defaultValue ? (options.find((opt) => opt.key === value) ?? null) : null;

  return (
    <div ref={containerRef} className="relative shrink-0">
      <div
        className={`inline-flex items-center overflow-hidden rounded-xl border text-xs font-medium transition ${
          open
            ? 'border-amber-500/60 bg-stone-900 text-stone-100 ring-2 ring-amber-500/15'
            : activeOption
              ? 'border-amber-500/40 bg-amber-500/12 text-amber-200'
              : 'border-stone-800 bg-stone-900 text-stone-200 hover:border-stone-700 hover:bg-stone-800/80'
        }`}
      >
        <button
          ref={triggerRef}
          type="button"
          aria-haspopup="menu"
          aria-expanded={open}
          aria-label={activeOption ? `${label}: ${activeOption.label}` : ariaLabel}
          title={activeOption ? `${label}: ${activeOption.label}` : label}
          onClick={() => setOpen((v) => !v)}
          className={`inline-flex items-center gap-1.5 transition ${
            activeOption
              ? 'px-2 py-2 hover:bg-amber-500/10 sm:py-1.5 sm:pl-3 sm:pr-2'
              : 'px-2 py-2 sm:px-3 sm:py-1.5'
          }`}
        >
          <Filter
            className={`h-3.5 w-3.5 shrink-0 ${activeOption ? 'text-amber-400' : 'text-stone-400'}`}
          />
          {activeOption ? (
            <span className="hidden max-w-[140px] truncate sm:inline">{activeOption.label}</span>
          ) : (
            <>
              <span className="hidden sm:inline">{label}</span>
              <ChevronDown
                className={`hidden h-3.5 w-3.5 shrink-0 text-stone-400 transition-transform sm:inline ${
                  open ? 'rotate-180' : ''
                }`}
              />
            </>
          )}
        </button>
        {activeOption && (
          <button
            type="button"
            onClick={() => {
              onChange(defaultValue);
              setOpen(false);
            }}
            aria-label={`Clear ${activeOption.label} filter`}
            title={`Clear ${activeOption.label}`}
            className="border-l border-amber-500/25 px-1.5 py-1.5 text-amber-300/80 transition hover:bg-amber-500/15 hover:text-amber-200 sm:px-2"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        )}
      </div>

      {open && (
        <div
          ref={panelRef}
          popover="manual"
          role="menu"
          aria-label={menuAriaLabel ?? ariaLabel}
          style={popoverStyle}
          className="animate-popover-in absolute z-40 m-0 w-56 max-w-[90vw] overflow-y-auto rounded-xl border border-stone-700/80 bg-stone-900/95 py-1.5 theme-popover-shadow backdrop-blur-xl"
        >
          {options.map((option) => {
            const active = value === option.key;
            return (
              <button
                key={option.key}
                type="button"
                role="menuitem"
                onClick={() => {
                  onChange(option.key);
                  setOpen(false);
                }}
                className={`flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs transition ${
                  active
                    ? 'bg-amber-500/12 font-medium text-amber-300'
                    : 'text-stone-300 hover:bg-stone-800 hover:text-stone-100'
                }`}
              >
                <span className="flex min-w-0 items-center gap-1.5">
                  <span className="flex h-3.5 w-3.5 shrink-0 items-center justify-center">
                    {active && <Check className="h-3.5 w-3.5 text-amber-400" />}
                  </span>
                  <span className="truncate">{option.label}</span>
                </span>
                {option.count !== undefined && (
                  <span
                    className={`shrink-0 rounded-full px-1.5 py-0.5 text-[10px] ${
                      active
                        ? 'bg-amber-500/20 font-semibold text-amber-300'
                        : 'bg-stone-800 text-stone-400'
                    }`}
                  >
                    {option.count}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
