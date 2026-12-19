export const MAX_FILTER_SEARCH_RESULTS_PER_CATEGORY = 5;

export interface FilterSearchOption {
  value: string;
  label: string;
  count: number;
  isSelected: boolean;
  onSelect: () => void;
}

export interface FilterSearchCategoryInput<K extends string = string> {
  key: K;
  label: string;
  pluralLabel: string;
  prefix?: string;
  multiSelect?: boolean;
  searchableSubmenu?: boolean;
  options: FilterSearchOption[];
}

export interface FilterSearchGroup<K extends string = string> {
  key: K;
  label: string;
  prefix: string;
  multiSelect: boolean;
  searchableSubmenu: boolean;
  matchedByCategoryName: boolean;
  items: FilterSearchOption[];
  totalMatches: number;
}

export function searchFilterCategories<K extends string>(
  categories: FilterSearchCategoryInput<K>[],
  rawQuery: string,
  maxPerCategory = MAX_FILTER_SEARCH_RESULTS_PER_CATEGORY
): FilterSearchGroup<K>[] {
  const normalized = rawQuery.trim().toLowerCase();
  if (!normalized) return [];

  const groups: FilterSearchGroup<K>[] = [];

  for (const cat of categories) {
    if (cat.options.length === 0) continue;

    const prefix = cat.prefix ?? '';
    const categoryMatches =
      cat.label.toLowerCase().includes(normalized) ||
      cat.pluralLabel.toLowerCase().includes(normalized);

    const directMatches: FilterSearchOption[] = [];
    const otherOptions: FilterSearchOption[] = [];
    for (const opt of cat.options) {
      if (`${prefix}${opt.label}`.toLowerCase().includes(normalized)) {
        directMatches.push(opt);
      } else if (categoryMatches) {
        otherOptions.push(opt);
      }
    }

    if (!categoryMatches && directMatches.length === 0) continue;

    const matched = categoryMatches ? [...directMatches, ...otherOptions] : directMatches;

    groups.push({
      key: cat.key,
      label: cat.label,
      prefix,
      multiSelect: Boolean(cat.multiSelect),
      searchableSubmenu: Boolean(cat.searchableSubmenu),
      matchedByCategoryName: categoryMatches,
      items: matched.slice(0, maxPerCategory),
      totalMatches: matched.length,
    });
  }

  return groups;
}
