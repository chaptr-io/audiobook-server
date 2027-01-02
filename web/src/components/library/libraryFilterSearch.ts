import {
  matchesAllSearchTokens,
  normalizeSearchText,
  tokenizeSearchQuery,
} from '../../lib/text-search';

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
  const tokens = tokenizeSearchQuery(rawQuery);
  if (tokens.length === 0) return [];

  const groups: FilterSearchGroup<K>[] = [];

  for (const cat of categories) {
    if (cat.options.length === 0) continue;

    const prefix = cat.prefix ?? '';
    const catHaystack = normalizeSearchText(`${cat.label} ${cat.pluralLabel}`);
    const categoryMatches = matchesAllSearchTokens(catHaystack, tokens);

    const directMatches: FilterSearchOption[] = [];
    const otherOptions: FilterSearchOption[] = [];
    for (const opt of cat.options) {
      const optHaystack = normalizeSearchText(
        `${prefix}${opt.label} ${cat.label} ${cat.pluralLabel}`
      );
      if (matchesAllSearchTokens(optHaystack, tokens)) {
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
