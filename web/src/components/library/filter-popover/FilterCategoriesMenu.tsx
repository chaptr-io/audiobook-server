import { Check, ChevronRight, Search } from 'lucide-react';
import type { RefObject } from 'react';
import { ClearableInput } from '../../ui/ClearableInput';
import type { FilterSearchGroup } from '../libraryFilterSearch';
import type { CategoryDescriptor, FilterCategory } from './types';

interface FilterCategoriesSearchBarProps {
  inputRef: RefObject<HTMLInputElement | HTMLTextAreaElement | null>;
  filterQuery: string;
  onFilterQueryChange: (value: string) => void;
}

export function FilterCategoriesSearchBar({
  inputRef,
  filterQuery,
  onFilterQueryChange,
}: FilterCategoriesSearchBarProps) {
  return (
    <div className="shrink-0 border-b border-stone-800/80 p-2">
      <ClearableInput
        ref={inputRef}
        id="library-filter-categories-search"
        name="filterCategorySearch"
        aria-label="Search filters"
        type="text"
        clearSize="sm"
        value={filterQuery}
        onChange={(e) => onFilterQueryChange(e.target.value)}
        onClear={() => onFilterQueryChange('')}
        clearLabel="Clear filter search"
        placeholder="Search filters…"
        leftAdornment={
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-stone-500" />
        }
        className="w-full rounded-lg border border-stone-800 bg-stone-950/70 py-1.5 pl-8 text-xs text-stone-100 placeholder-stone-500 outline-none focus:border-amber-500/60"
      />
    </div>
  );
}

interface FilterCategoriesListProps {
  categories: CategoryDescriptor[];
  filterQuery: string;
  filterSearchGroups: FilterSearchGroup<FilterCategory>[];
  activeCount: number;
  onClearAll: () => void;
  onSelectCategory: (category: FilterCategory, initialQuery: string) => void;
  onClose: () => void;
}

export function FilterCategoriesList({
  categories,
  filterQuery,
  filterSearchGroups,
  activeCount,
  onClearAll,
  onSelectCategory,
  onClose,
}: FilterCategoriesListProps) {
  const hasFilterQuery = filterQuery.trim().length > 0;

  if (hasFilterQuery) {
    if (filterSearchGroups.length === 0) {
      return <p className="px-3 py-6 text-center text-xs text-stone-500">No matching filters.</p>;
    }

    return (
      <div className="py-1">
        {filterSearchGroups.map((group) => (
          <div
            key={group.key}
            className="border-b border-stone-800/60 pb-1 last:border-b-0 last:pb-0"
          >
            <div className="px-3 pt-2 pb-1 text-[10px] font-semibold uppercase tracking-wider text-stone-500">
              {group.label}
            </div>
            {group.items.map((item) =>
              group.multiSelect ? (
                <button
                  key={item.value}
                  type="button"
                  role="checkbox"
                  aria-checked={item.isSelected}
                  onClick={() => item.onSelect()}
                  className={`flex w-full items-center justify-between gap-2 px-3 py-1.5 text-left text-xs transition ${
                    item.isSelected
                      ? 'bg-amber-500/12 font-medium text-amber-300'
                      : 'text-stone-300 hover:bg-stone-800 hover:text-stone-100'
                  }`}
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <span
                      className={`flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded border transition ${
                        item.isSelected
                          ? 'border-amber-400 bg-amber-500/20 text-amber-300'
                          : 'border-stone-600 bg-stone-900/60'
                      }`}
                    >
                      {item.isSelected && <Check className="h-2.5 w-2.5 stroke-[3]" />}
                    </span>
                    <span className="truncate">
                      {group.prefix}
                      {item.label}
                    </span>
                  </span>
                  <span
                    className={`shrink-0 rounded-full px-1.5 py-0.5 text-[10px] ${
                      item.isSelected
                        ? 'bg-amber-500/20 text-amber-300'
                        : item.count > 0
                          ? 'bg-stone-800 text-stone-400'
                          : 'bg-stone-900 text-stone-600'
                    }`}
                  >
                    {item.count}
                  </span>
                </button>
              ) : (
                <button
                  key={item.value}
                  type="button"
                  onClick={() => {
                    item.onSelect();
                    onClose();
                  }}
                  className={`flex w-full items-center justify-between gap-2 px-3 py-1.5 text-left text-xs transition ${
                    item.isSelected
                      ? 'bg-amber-500/12 font-medium text-amber-300'
                      : 'text-stone-300 hover:bg-stone-800 hover:text-stone-100'
                  }`}
                >
                  <span className="flex min-w-0 items-center gap-1.5">
                    <span className="flex h-3.5 w-3.5 shrink-0 items-center justify-center">
                      {item.isSelected && <Check className="h-3.5 w-3.5 text-amber-400" />}
                    </span>
                    <span className="truncate">
                      {group.prefix}
                      {item.label}
                    </span>
                  </span>
                  <span
                    className={`shrink-0 rounded-full px-1.5 py-0.5 text-[10px] ${
                      item.isSelected
                        ? 'bg-amber-500/20 text-amber-300'
                        : item.count > 0
                          ? 'bg-stone-800 text-stone-400'
                          : 'bg-stone-900 text-stone-600'
                    }`}
                  >
                    {item.count}
                  </span>
                </button>
              )
            )}
            {group.totalMatches > group.items.length && (
              <button
                type="button"
                onClick={() => {
                  onSelectCategory(
                    group.key,
                    group.searchableSubmenu && !group.matchedByCategoryName
                      ? filterQuery.trim()
                      : ''
                  );
                }}
                className="flex w-full items-center justify-between gap-2 px-3 py-1.5 text-left text-[11px] font-medium text-amber-400 transition hover:bg-stone-800 hover:text-amber-300"
              >
                <span>
                  View all {group.totalMatches} in {group.label}
                </span>
                <ChevronRight className="h-3.5 w-3.5 shrink-0" />
              </button>
            )}
          </div>
        ))}
      </div>
    );
  }

  return (
    <div className="py-1">
      <button
        type="button"
        onClick={() => {
          onClearAll();
          onClose();
        }}
        className={`flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs transition ${
          activeCount === 0
            ? 'bg-amber-500/12 font-medium text-amber-300'
            : 'text-stone-300 hover:bg-stone-800 hover:text-stone-100'
        }`}
      >
        <span className="flex items-center gap-1.5">
          <span className="flex h-3.5 w-3.5 shrink-0 items-center justify-center">
            {activeCount === 0 && <Check className="h-3.5 w-3.5 text-amber-400" />}
          </span>
          <span>All Books</span>
        </span>
      </button>

      <div className="my-1 border-t border-stone-800/80" />

      {categories.map((cat) => (
        <button
          key={cat.key}
          type="button"
          onClick={() => onSelectCategory(cat.key, '')}
          className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs text-stone-200 transition hover:bg-stone-800 hover:text-stone-100"
        >
          <span className="flex min-w-0 items-center gap-2">
            <span className="font-medium">{cat.label}</span>
            {cat.activeValue && (
              <span className="truncate rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-medium text-amber-300">
                {cat.activeValue}
              </span>
            )}
          </span>
          <span className="flex shrink-0 items-center gap-1.5 text-stone-400">
            {!cat.activeValue && cat.count > 0 && (
              <span className="text-[10px] text-stone-500">{cat.count}</span>
            )}
            <ChevronRight className="h-3.5 w-3.5" />
          </span>
        </button>
      ))}
    </div>
  );
}
