import { ArrowDown, ArrowUp, Check } from 'lucide-react';
import type { CategoryDescriptor, LibraryViewSortConfig } from './types';

interface SearchableValueListProps {
  descriptor: CategoryDescriptor;
  normalizedQuery: string;
  onClose: () => void;
}

export function SearchableValueList({
  descriptor,
  normalizedQuery,
  onClose,
}: SearchableValueListProps) {
  const prefix = descriptor.prefix ?? '';
  const filtered = normalizedQuery
    ? descriptor.options.filter((item) =>
        `${prefix}${item.label}`.toLowerCase().includes(normalizedQuery)
      )
    : descriptor.options;

  if (filtered.length === 0) {
    return (
      <p className="px-3 py-6 text-center text-xs text-stone-500">
        {descriptor.emptySearchText ?? 'No matching items.'}
      </p>
    );
  }

  return (
    <div className="py-1">
      {filtered.map((item) => (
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
              {prefix}
              {item.label}
            </span>
          </span>
          <span
            className={`shrink-0 rounded-full px-1.5 py-0.5 text-[10px] ${
              item.isSelected ? 'bg-amber-500/20 text-amber-300' : 'bg-stone-800 text-stone-400'
            }`}
          >
            {item.count}
          </span>
        </button>
      ))}
    </div>
  );
}

interface MultiSelectOptionListProps {
  descriptor: CategoryDescriptor;
}

export function MultiSelectOptionList({ descriptor }: MultiSelectOptionListProps) {
  return (
    <div className="py-1" role="group" aria-label={descriptor.label}>
      {descriptor.options.length === 0 ? (
        <div className="px-3 py-4 text-center text-xs text-stone-500">
          {descriptor.emptyMultiSelectText ?? 'No options available'}
        </div>
      ) : (
        descriptor.options.map((item) => (
          <button
            key={item.value}
            type="button"
            role="checkbox"
            aria-checked={item.isSelected}
            onClick={() => item.onSelect()}
            className={`flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs transition ${
              item.isSelected
                ? 'bg-amber-500/12 font-medium text-amber-300'
                : 'text-stone-300 hover:bg-stone-800 hover:text-stone-100'
            }`}
          >
            <span className="flex items-center gap-2">
              <span
                className={`flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded border transition ${
                  item.isSelected
                    ? 'border-amber-400 bg-amber-500/20 text-amber-300'
                    : 'border-stone-600 bg-stone-900/60'
                }`}
              >
                {item.isSelected && <Check className="h-2.5 w-2.5 stroke-[3]" />}
              </span>
              <span>{item.label}</span>
            </span>
            <span
              className={`rounded-full px-1.5 py-0.5 text-[10px] ${
                item.isSelected
                  ? 'bg-amber-500/20 text-amber-300'
                  : item.count > 0
                    ? 'bg-stone-800 text-stone-300'
                    : 'bg-stone-900 text-stone-600'
              }`}
            >
              {item.count}
            </span>
          </button>
        ))
      )}
    </div>
  );
}

interface SortOptionListProps {
  sort: LibraryViewSortConfig;
  onClose: () => void;
}

export function SortOptionList({ sort, onClose }: SortOptionListProps) {
  return (
    <div role="listbox" aria-label="Sort books" className="py-1">
      {sort.options.map((opt) => {
        const isSelected = opt.value === sort.value;
        return (
          <button
            key={opt.value}
            type="button"
            role="option"
            aria-selected={isSelected}
            onClick={() => {
              if (isSelected) {
                sort.onChange(sort.value, sort.direction === 'asc' ? 'desc' : 'asc');
              } else {
                sort.onChange(opt.value, opt.defaultDirection);
              }
              onClose();
            }}
            title={
              isSelected
                ? `Click again to sort ${sort.direction === 'asc' ? 'descending' : 'ascending'}`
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
              (sort.direction === 'asc' ? (
                <ArrowUp className="h-3.5 w-3.5 shrink-0 text-amber-400" />
              ) : (
                <ArrowDown className="h-3.5 w-3.5 shrink-0 text-amber-400" />
              ))}
          </button>
        );
      })}
    </div>
  );
}
