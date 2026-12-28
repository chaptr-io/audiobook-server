import { Popover } from '@base-ui/react/popover';
import { ArrowDown, ArrowUp, Check, ChevronDown, SlidersHorizontal, X } from 'lucide-react';
import { useState } from 'react';
import { getFloatingViewportPadding } from '../../lib/floating-viewport';
import type { SortDirection } from '../../lib/sort';
import { ScrollableMenuArea } from './ScrollableMenuArea';
import type { SortDropdownOption } from './SortDropdown';
import { ToolbarDisplaySection } from './ToolbarDisplaySection';

export interface BrowseFilterOption<T extends string> {
  key: T;
  label: string;
  count?: number;
}

export interface BrowseDisplayConfig {
  viewMode: 'grid' | 'list';
  onViewModeChange: (mode: 'grid' | 'list') => void;
  cardSizePx: number;
  canShrink: boolean;
  canGrow: boolean;
  onShrink: () => void;
  onGrow: () => void;
  itemLabel: string;
}

export interface BrowseSortConfig<TSort extends string> {
  options: Array<SortDropdownOption<TSort>>;
  value: TSort;
  direction: SortDirection;
  onChange: (value: TSort, direction: SortDirection) => void;
}

export interface BrowseFilterConfig<TFilter extends string> {
  options: Array<BrowseFilterOption<TFilter>>;
  value: TFilter;
  defaultValue: TFilter;
  onChange: (value: TFilter) => void;
}

export interface BrowseViewMenuProps<TSort extends string, TFilter extends string = string> {
  display: BrowseDisplayConfig;
  sort: BrowseSortConfig<TSort>;
  filter?: BrowseFilterConfig<TFilter>;
  label?: string;
  ariaLabel?: string;
  menuAriaLabel?: string;
  onOpenChange?: (open: boolean) => void;
}

/**
 * Unified View popover for browse pages with flat sort & filter lists (e.g. Authors, Narrators):
 * combines Display (Grid/List + Card Size), click-twice-to-reverse Sort, and Filter.
 */
export function BrowseViewMenu<TSort extends string, TFilter extends string = string>({
  display,
  sort,
  filter,
  label = 'View',
  ariaLabel = 'View, sort, and filter options',
  menuAriaLabel,
  onOpenChange,
}: BrowseViewMenuProps<TSort, TFilter>) {
  const [open, setOpen] = useState(false);
  const handleOpenChange = (nextOpen: boolean) => {
    setOpen(nextOpen);
    onOpenChange?.(nextOpen);
  };
  const [anchorEl, setAnchorEl] = useState<HTMLDivElement | null>(null);

  const activeFilterOption =
    filter && filter.value !== filter.defaultValue
      ? (filter.options.find((opt) => opt.key === filter.value) ?? null)
      : null;

  const handleSortSelect = (option: SortDropdownOption<TSort>) => {
    if (option.value === sort.value) {
      sort.onChange(sort.value, sort.direction === 'asc' ? 'desc' : 'asc');
    } else {
      sort.onChange(option.value, option.defaultDirection);
    }
    handleOpenChange(false);
  };

  const handleToggleSortDirection = () => {
    sort.onChange(sort.value, sort.direction === 'asc' ? 'desc' : 'asc');
    handleOpenChange(false);
  };

  return (
    <div ref={setAnchorEl} className="relative shrink-0">
      <Popover.Root open={open} onOpenChange={handleOpenChange} modal={false}>
        <div
          className={`inline-flex h-9 items-center overflow-hidden rounded-xl border text-xs font-medium transition ${
            open
              ? 'border-amber-500/60 bg-stone-900 text-stone-100 ring-2 ring-amber-500/15'
              : activeFilterOption
                ? 'border-amber-500/40 bg-amber-500/12 text-amber-200'
                : 'border-stone-800 bg-stone-900 text-stone-200 hover:border-stone-700 hover:bg-stone-800/80'
          }`}
        >
          <Popover.Trigger
            aria-label={activeFilterOption ? `${label}: ${activeFilterOption.label}` : ariaLabel}
            title={activeFilterOption ? `${label}: ${activeFilterOption.label}` : ariaLabel}
            className={`inline-flex h-full cursor-pointer items-center justify-center gap-1.5 transition ${
              activeFilterOption
                ? 'px-2.5 hover:bg-amber-500/10 sm:pl-3 sm:pr-2'
                : 'w-9 sm:w-auto sm:px-3'
            }`}
          >
            <SlidersHorizontal
              className={`h-4 w-4 shrink-0 sm:h-3.5 sm:w-3.5 ${
                activeFilterOption || open ? 'text-amber-400' : 'text-stone-400'
              }`}
            />
            {activeFilterOption ? (
              <span className="hidden max-w-[140px] truncate sm:inline">
                {activeFilterOption.label}
              </span>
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
          </Popover.Trigger>

          {activeFilterOption && filter && (
            <button
              type="button"
              onClick={() => {
                filter.onChange(filter.defaultValue);
                handleOpenChange(false);
              }}
              aria-label={`Clear ${activeFilterOption.label} filter`}
              title={`Clear ${activeFilterOption.label}`}
              className="flex cursor-pointer items-center self-stretch border-l border-amber-500/25 px-1.5 text-amber-300/80 transition hover:bg-amber-500/15 hover:text-amber-200 sm:px-2"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        {open && (
          <Popover.Portal>
            <Popover.Positioner
              anchor={anchorEl}
              side="bottom"
              align="end"
              sideOffset={8}
              collisionPadding={getFloatingViewportPadding(8)}
              className="z-[64]"
            >
              <Popover.Popup
                aria-label={menuAriaLabel ?? ariaLabel}
                className="animate-popover-in m-0 flex max-h-[var(--available-height)] w-64 max-w-[90vw] flex-col overflow-hidden rounded-xl border border-stone-700/80 bg-stone-900/95 theme-popover-shadow backdrop-blur-xl outline-none"
              >
                <ScrollableMenuArea className="py-1.5">
                  <ToolbarDisplaySection
                    viewMode={display.viewMode}
                    onViewModeChange={display.onViewModeChange}
                    cardSizePx={display.cardSizePx}
                    canShrink={display.canShrink}
                    canGrow={display.canGrow}
                    onShrink={display.onShrink}
                    onGrow={display.onGrow}
                    itemLabel={display.itemLabel}
                  />

                  <div role="separator" className="my-1 border-t border-stone-800/90" />
                  <div className="flex items-center justify-between px-3 pb-1 pt-1">
                    <span
                      role="presentation"
                      className="text-[10px] font-semibold uppercase tracking-wider text-stone-500"
                    >
                      Sort
                    </span>
                    <button
                      type="button"
                      onClick={handleToggleSortDirection}
                      aria-label={`Sort ${sort.direction === 'asc' ? 'descending' : 'ascending'}`}
                      title={`Switch to ${sort.direction === 'asc' ? 'descending' : 'ascending'}`}
                      className="inline-flex cursor-pointer items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] font-medium text-amber-400 transition hover:bg-stone-800 hover:text-amber-300"
                    >
                      {sort.direction === 'asc' ? (
                        <>
                          <ArrowUp className="h-3 w-3 shrink-0" />
                          <span>Asc</span>
                        </>
                      ) : (
                        <>
                          <ArrowDown className="h-3 w-3 shrink-0" />
                          <span>Desc</span>
                        </>
                      )}
                    </button>
                  </div>
                  <div role="listbox" aria-label="Sort order">
                    {sort.options.map((opt) => {
                      const isSelected = opt.value === sort.value;
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          role="option"
                          aria-selected={isSelected}
                          onClick={() => handleSortSelect(opt)}
                          title={
                            isSelected
                              ? `Click again to sort ${sort.direction === 'asc' ? 'descending' : 'ascending'}`
                              : `Sort by ${opt.label}`
                          }
                          className={`flex w-full cursor-pointer items-center justify-between gap-2 px-3 py-1.5 text-left text-xs transition ${
                            isSelected
                              ? 'bg-amber-500/12 font-medium text-amber-300'
                              : 'text-stone-300 hover:bg-stone-800 hover:text-stone-100'
                          }`}
                        >
                          <span className="truncate">{opt.label}</span>
                          {isSelected &&
                            (sort.direction === 'asc' ? (
                              <ArrowUp className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                            ) : (
                              <ArrowDown className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                            ))}
                        </button>
                      );
                    })}
                  </div>

                  {filter && filter.options.length > 0 && (
                    <>
                      <div role="separator" className="my-1 border-t border-stone-800/90" />
                      <div
                        role="presentation"
                        className="px-3 pb-1 pt-1 text-[10px] font-semibold uppercase tracking-wider text-stone-500"
                      >
                        Filter
                      </div>
                      <div role="listbox" aria-label="Filter options">
                        {filter.options.map((opt) => {
                          const isSelected = opt.key === filter.value;
                          return (
                            <button
                              key={opt.key}
                              type="button"
                              role="option"
                              aria-selected={isSelected}
                              onClick={() => {
                                filter.onChange(opt.key);
                                handleOpenChange(false);
                              }}
                              className={`flex w-full cursor-pointer items-center justify-between gap-2 px-3 py-1.5 text-left text-xs transition ${
                                isSelected
                                  ? 'bg-amber-500/12 font-medium text-amber-300'
                                  : 'text-stone-300 hover:bg-stone-800 hover:text-stone-100'
                              }`}
                            >
                              <span className="flex min-w-0 items-center gap-1.5">
                                <span className="flex h-3.5 w-3.5 shrink-0 items-center justify-center">
                                  {isSelected && <Check className="h-3.5 w-3.5 text-amber-400" />}
                                </span>
                                <span className="truncate">{opt.label}</span>
                              </span>
                              {opt.count !== undefined && (
                                <span
                                  className={`shrink-0 rounded-full px-1.5 py-0.5 text-[10px] ${
                                    isSelected
                                      ? 'bg-amber-500/20 text-amber-300'
                                      : 'bg-stone-800 text-stone-400'
                                  }`}
                                >
                                  {opt.count}
                                </span>
                              )}
                            </button>
                          );
                        })}
                      </div>
                    </>
                  )}
                </ScrollableMenuArea>
              </Popover.Popup>
            </Popover.Positioner>
          </Popover.Portal>
        )}
      </Popover.Root>
    </div>
  );
}
