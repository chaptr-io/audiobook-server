import { ArrowDown, ArrowUp, ChevronLeft } from 'lucide-react';
import type { CategoryDescriptor, LibraryViewSortConfig, PopoverSubView } from './types';

interface FilterPopoverHeaderProps {
  activeCategory: PopoverSubView;
  activeDescriptor: CategoryDescriptor | null;
  sort?: LibraryViewSortConfig;
  activeCount: number;
  onBack: () => void;
  onSortDirectionToggle: () => void;
  onClearAll: () => void;
}

export function FilterPopoverHeader({
  activeCategory,
  activeDescriptor,
  sort,
  activeCount,
  onBack,
  onSortDirectionToggle,
  onClearAll,
}: FilterPopoverHeaderProps) {
  return (
    <div className="flex shrink-0 items-center justify-between border-b border-stone-800 bg-stone-950/60 px-2 py-1.5">
      <button
        type="button"
        onClick={onBack}
        className="inline-flex items-center gap-1 rounded-lg px-1.5 py-1 text-xs font-medium text-stone-300 transition hover:bg-stone-800 hover:text-stone-100"
      >
        <ChevronLeft className="h-3.5 w-3.5" />
        <span>Back</span>
      </button>
      <span className="text-xs font-semibold text-stone-200">
        {activeCategory === 'sort'
          ? 'Sort'
          : activeCategory === 'filters'
            ? 'Filter'
            : activeDescriptor?.label}
      </span>
      <div className="min-w-[44px] text-right">
        {activeCategory === 'sort' && sort ? (
          <button
            type="button"
            onClick={onSortDirectionToggle}
            aria-label={`Sort ${sort.direction === 'asc' ? 'descending' : 'ascending'}`}
            title={`Switch to ${sort.direction === 'asc' ? 'descending' : 'ascending'}`}
            className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-medium text-amber-400 transition hover:bg-stone-800 hover:text-amber-300"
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
        ) : activeCategory === 'filters' ? (
          activeCount > 0 && (
            <button
              type="button"
              onClick={onClearAll}
              className="rounded px-1.5 py-0.5 text-[11px] font-medium text-amber-400 hover:text-amber-300"
            >
              Clear
            </button>
          )
        ) : (
          activeDescriptor?.activeValue && (
            <button
              type="button"
              onClick={() => activeDescriptor.onClearCategory()}
              className="rounded px-1.5 py-0.5 text-[11px] font-medium text-amber-400 hover:text-amber-300"
            >
              Clear
            </button>
          )
        )}
      </div>
    </div>
  );
}
