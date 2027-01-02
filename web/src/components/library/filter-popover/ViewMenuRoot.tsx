import { ArrowDown, ArrowUp, ChevronRight } from 'lucide-react';
import type { SortDropdownOption } from '../../ui/SortDropdown';
import { ToolbarDisplaySection } from '../../ui/ToolbarDisplaySection';
import type { ActiveFilterChip, LibraryViewDisplayConfig, LibraryViewSortConfig } from './types';

interface ViewMenuRootProps {
  display?: LibraryViewDisplayConfig;
  sort?: LibraryViewSortConfig;
  activeSortOption: SortDropdownOption<string> | null;
  hasCategories: boolean;
  activeCount: number;
  singleActiveFilter: ActiveFilterChip | null;
  onOpenSort: () => void;
  onOpenFilters: () => void;
}

export function ViewMenuRoot({
  display,
  sort,
  activeSortOption,
  hasCategories,
  activeCount,
  singleActiveFilter,
  onOpenSort,
  onOpenFilters,
}: ViewMenuRootProps) {
  return (
    <div className="py-1">
      {display && (
        <>
          <ToolbarDisplaySection
            viewMode={display.viewMode}
            onViewModeChange={display.onViewModeChange}
            cardSizePx={display.cardSizePx}
            canShrink={display.canShrink}
            canGrow={display.canGrow}
            onShrink={display.onShrink}
            onGrow={display.onGrow}
            itemLabel={display.itemLabel}
            groupSeries={display.groupSeries}
            showMissing={display.showMissing}
            allLibraries={display.allLibraries}
          />
          {(sort || hasCategories) && <div className="my-1 border-t border-stone-800/80" />}
        </>
      )}

      {sort && (
        <>
          <button
            type="button"
            onClick={onOpenSort}
            className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs text-stone-200 transition hover:bg-stone-800 hover:text-stone-100"
          >
            <span className="flex min-w-0 items-center gap-2">
              <span className="font-medium">Sort</span>
              {activeSortOption && (
                <span className="inline-flex min-w-0 items-center gap-1 truncate rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-medium text-amber-300">
                  {sort.direction === 'asc' ? (
                    <ArrowUp className="h-2.5 w-2.5 shrink-0" />
                  ) : (
                    <ArrowDown className="h-2.5 w-2.5 shrink-0" />
                  )}
                  <span className="truncate">{activeSortOption.label}</span>
                </span>
              )}
            </span>
            <ChevronRight className="h-3.5 w-3.5 shrink-0 text-stone-400" />
          </button>
          {hasCategories && <div className="my-1 border-t border-stone-800/80" />}
        </>
      )}

      {hasCategories && (
        <button
          type="button"
          onClick={onOpenFilters}
          className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs text-stone-200 transition hover:bg-stone-800 hover:text-stone-100"
        >
          <span className="flex min-w-0 items-center gap-2">
            <span className="font-medium">Filter</span>
            {activeCount > 0 && (
              <span className="truncate rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-medium text-amber-300">
                {singleActiveFilter ? singleActiveFilter.label : `${activeCount} active`}
              </span>
            )}
          </span>
          <span className="flex shrink-0 items-center gap-1.5 text-stone-400">
            {activeCount === 0 && <span className="text-[11px] text-stone-500">All Books</span>}
            <ChevronRight className="h-3.5 w-3.5 shrink-0" />
          </span>
        </button>
      )}
    </div>
  );
}
