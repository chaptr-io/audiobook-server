import { Check } from 'lucide-react';

export interface FilterOptionItem<T extends string> {
  value: T;
  label: string;
  count: number;
}

interface FilterOptionListProps<T extends string> {
  options: ReadonlyArray<FilterOptionItem<T>>;
  selectedValue: T | null | undefined;
  onSelect: (value: T, isSelected: boolean) => void;
}

export function FilterOptionList<T extends string>({
  options,
  selectedValue,
  onSelect,
}: FilterOptionListProps<T>) {
  return (
    <div className="py-1">
      {options.map((item) => {
        const isSelected = selectedValue === item.value;
        return (
          <button
            key={item.value}
            type="button"
            onClick={() => onSelect(item.value, isSelected)}
            className={`flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs transition ${
              isSelected
                ? 'bg-amber-500/12 font-medium text-amber-300'
                : 'text-stone-300 hover:bg-stone-800 hover:text-stone-100'
            }`}
          >
            <span className="flex items-center gap-1.5">
              <span className="flex h-3.5 w-3.5 shrink-0 items-center justify-center">
                {isSelected && <Check className="h-3.5 w-3.5 text-amber-400" />}
              </span>
              <span>{item.label}</span>
            </span>
            <span
              className={`rounded-full px-1.5 py-0.5 text-[10px] ${
                isSelected
                  ? 'bg-amber-500/20 text-amber-300'
                  : item.count > 0
                    ? 'bg-stone-800 text-stone-300'
                    : 'bg-stone-900 text-stone-600'
              }`}
            >
              {item.count}
            </span>
          </button>
        );
      })}
    </div>
  );
}
