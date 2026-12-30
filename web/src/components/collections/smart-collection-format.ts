import type { SmartCollectionCondition, SmartCollectionRules } from '../../types/api';

export type SmartField = SmartCollectionCondition['field'];
export type SmartOperator = SmartCollectionCondition['operator'];
export type SmartSort = NonNullable<SmartCollectionRules['sortBy']>;

export interface SmartFieldConfig {
  field: SmartField;
  label: string;
  group: 'Listening' | 'Metadata' | 'Length & Dates' | 'Ratings & Flags';
  operators: SmartOperator[];
  valueKind: 'status' | 'multi_string' | 'text' | 'number' | 'days' | 'year' | 'rating' | 'boolean';
  unit?: string;
  placeholder?: string;
  optionsKey?: 'genres' | 'tags' | 'authors' | 'narrators' | 'series' | 'publishers' | 'languages';
}

export const SMART_FIELD_CONFIGS: SmartFieldConfig[] = [
  {
    field: 'status',
    label: 'Listening Status',
    group: 'Listening',
    operators: ['is', 'is_not'],
    valueKind: 'status',
  },
  {
    field: 'genre',
    label: 'Genre',
    group: 'Metadata',
    operators: ['any_of', 'none_of', 'contains', 'not_contains', 'is_empty', 'is_not_empty'],
    valueKind: 'multi_string',
    optionsKey: 'genres',
    placeholder: 'e.g. Science Fiction',
  },
  {
    field: 'tag',
    label: 'Tag',
    group: 'Metadata',
    operators: ['any_of', 'none_of', 'contains', 'not_contains', 'is_empty', 'is_not_empty'],
    valueKind: 'multi_string',
    optionsKey: 'tags',
    placeholder: 'e.g. Favorites',
  },
  {
    field: 'author',
    label: 'Author',
    group: 'Metadata',
    operators: ['any_of', 'none_of', 'contains', 'not_contains'],
    valueKind: 'multi_string',
    optionsKey: 'authors',
    placeholder: 'e.g. Andy Weir',
  },
  {
    field: 'narrator',
    label: 'Narrator',
    group: 'Metadata',
    operators: ['any_of', 'none_of', 'contains', 'not_contains', 'is_empty', 'is_not_empty'],
    valueKind: 'multi_string',
    optionsKey: 'narrators',
    placeholder: 'e.g. Ray Porter',
  },
  {
    field: 'series',
    label: 'Series',
    group: 'Metadata',
    operators: ['any_of', 'none_of', 'contains', 'not_contains', 'is_empty', 'is_not_empty'],
    valueKind: 'multi_string',
    optionsKey: 'series',
    placeholder: 'e.g. The Expanse',
  },
  {
    field: 'seriesIndex',
    label: 'Series Book #',
    group: 'Metadata',
    operators: ['eq', 'lte', 'gte'],
    valueKind: 'number',
    placeholder: '1',
  },
  {
    field: 'title',
    label: 'Title',
    group: 'Metadata',
    operators: ['contains', 'not_contains'],
    valueKind: 'text',
    placeholder: 'Keyword in title',
  },
  {
    field: 'publisher',
    label: 'Publisher',
    group: 'Metadata',
    operators: ['any_of', 'none_of', 'contains', 'not_contains', 'is_empty', 'is_not_empty'],
    valueKind: 'multi_string',
    optionsKey: 'publishers',
    placeholder: 'e.g. Audible Studios',
  },
  {
    field: 'language',
    label: 'Language',
    group: 'Metadata',
    operators: ['any_of', 'none_of', 'is_empty', 'is_not_empty'],
    valueKind: 'multi_string',
    optionsKey: 'languages',
    placeholder: 'e.g. English',
  },
  {
    field: 'durationHours',
    label: 'Duration (hours)',
    group: 'Length & Dates',
    operators: ['lt', 'lte', 'gt', 'gte', 'between'],
    valueKind: 'number',
    unit: 'h',
    placeholder: '12',
  },
  {
    field: 'addedAt',
    label: 'Date Added',
    group: 'Length & Dates',
    operators: ['within_last_days', 'older_than_days'],
    valueKind: 'days',
    unit: 'days',
    placeholder: '30',
  },
  {
    field: 'finishedAt',
    label: 'Date Finished',
    group: 'Length & Dates',
    operators: ['within_last_days', 'older_than_days'],
    valueKind: 'days',
    unit: 'days',
    placeholder: '90',
  },
  {
    field: 'publishedYear',
    label: 'Published Year',
    group: 'Length & Dates',
    operators: ['gte', 'lte', 'eq', 'between'],
    valueKind: 'year',
    placeholder: '2024',
  },
  {
    field: 'rating',
    label: 'Weighted Rating',
    group: 'Ratings & Flags',
    operators: ['gte', 'lte', 'is_empty', 'is_not_empty'],
    valueKind: 'rating',
    unit: '★',
    placeholder: '4.5',
  },
  {
    field: 'myRating',
    label: 'My Rating',
    group: 'Ratings & Flags',
    operators: ['gte', 'lte', 'is_empty', 'is_not_empty'],
    valueKind: 'rating',
    unit: '★',
    placeholder: '4',
  },
  {
    field: 'dramatized',
    label: 'Dramatized / Full Cast',
    group: 'Ratings & Flags',
    operators: ['is'],
    valueKind: 'boolean',
  },
  {
    field: 'abridged',
    label: 'Abridged',
    group: 'Ratings & Flags',
    operators: ['is'],
    valueKind: 'boolean',
  },
  {
    field: 'explicit',
    label: 'Explicit',
    group: 'Ratings & Flags',
    operators: ['is'],
    valueKind: 'boolean',
  },
  {
    field: 'hasBookmarks',
    label: 'Has Bookmarks',
    group: 'Listening',
    operators: ['is'],
    valueKind: 'boolean',
  },
  {
    field: 'hasReview',
    label: 'Has My Review',
    group: 'Listening',
    operators: ['is'],
    valueKind: 'boolean',
  },
];

export const SMART_FIELD_MAP = new Map<SmartField, SmartFieldConfig>(
  SMART_FIELD_CONFIGS.map((cfg) => [cfg.field, cfg])
);

export const SMART_OPERATOR_LABELS: Record<SmartOperator, string> = {
  is: 'is',
  is_not: 'is not',
  any_of: 'is any of',
  none_of: 'is none of',
  contains: 'contains',
  not_contains: 'does not contain',
  is_empty: 'is empty',
  is_not_empty: 'is not empty',
  eq: 'equals',
  lt: 'less than',
  lte: 'at most',
  gt: 'greater than',
  gte: 'at least',
  between: 'between',
  within_last_days: 'in the last',
  older_than_days: 'older than',
};

export const SMART_STATUS_LABELS: Record<string, string> = {
  unread: 'Unread',
  in_progress: 'In Progress',
  finished: 'Finished',
  unfinished: 'Unfinished',
};

export const SMART_SORT_OPTIONS: Array<{ value: SmartSort; label: string }> = [
  { value: 'recently_added', label: 'Recently Added' },
  { value: 'recently_played', label: 'Recently Played' },
  { value: 'title', label: 'Title (A–Z)' },
  { value: 'author', label: 'Author (A–Z)' },
  { value: 'duration_asc', label: 'Shortest First' },
  { value: 'duration_desc', label: 'Longest First' },
  { value: 'published_desc', label: 'Newest Published' },
  { value: 'published_asc', label: 'Oldest Published' },
  { value: 'rating_desc', label: 'Highest Weighted Rating' },
  { value: 'my_rating_desc', label: 'Highest My Rating' },
  { value: 'random', label: 'Random (Shuffle)' },
];

export function createDefaultCondition(field: SmartField = 'status'): SmartCollectionCondition {
  const cfg = SMART_FIELD_MAP.get(field) ?? SMART_FIELD_CONFIGS[0]!;
  const operator = cfg.operators[0]!;
  if (cfg.valueKind === 'status') {
    return { field, operator, value: 'unfinished' };
  }
  if (cfg.valueKind === 'boolean') {
    return { field, operator, boolValue: true };
  }
  if (cfg.valueKind === 'multi_string') {
    return { field, operator, values: [] };
  }
  if (cfg.valueKind === 'text') {
    return { field, operator, value: '' };
  }
  if (cfg.valueKind === 'days') {
    return { field, operator, numberValue: 30 };
  }
  if (cfg.valueKind === 'year') {
    return { field, operator, numberValue: new Date().getFullYear() };
  }
  if (cfg.valueKind === 'rating') {
    return { field, operator, numberValue: 4 };
  }
  if (field === 'seriesIndex') {
    return { field, operator, numberValue: 1 };
  }
  return { field, operator, numberValue: 10 };
}

export function isConditionComplete(cond: SmartCollectionCondition): boolean {
  if (cond.operator === 'is_empty' || cond.operator === 'is_not_empty') return true;
  if (cond.field === 'status') return Boolean(cond.value);
  const cfg = SMART_FIELD_MAP.get(cond.field);
  if (!cfg) return false;
  if (cfg.valueKind === 'boolean') return typeof cond.boolValue === 'boolean';
  if (cond.operator === 'any_of' || cond.operator === 'none_of') {
    return Array.isArray(cond.values) && cond.values.length > 0;
  }
  if (cond.operator === 'contains' || cond.operator === 'not_contains') {
    return Boolean(cond.value?.trim());
  }
  if (cond.operator === 'between') {
    return (
      typeof cond.numberValue === 'number' &&
      Number.isFinite(cond.numberValue) &&
      typeof cond.numberValueMax === 'number' &&
      Number.isFinite(cond.numberValueMax) &&
      cond.numberValue <= cond.numberValueMax
    );
  }
  if (typeof cond.numberValue !== 'number' || !Number.isFinite(cond.numberValue)) return false;
  if (cond.operator === 'within_last_days' || cond.operator === 'older_than_days') {
    return cond.numberValue > 0;
  }
  return true;
}

export function formatSmartCondition(cond: SmartCollectionCondition): string {
  const cfg = SMART_FIELD_MAP.get(cond.field);
  const label = cfg?.label ?? cond.field;

  if (cond.field === 'status') {
    const statusLabel = SMART_STATUS_LABELS[cond.value ?? ''] ?? cond.value ?? '';
    return cond.operator === 'is_not' ? `Not ${statusLabel}` : statusLabel;
  }

  if (cond.field === 'series' && cond.operator === 'is_empty') {
    return 'Standalone (no series)';
  }
  if (cond.field === 'series' && cond.operator === 'is_not_empty') {
    return 'Part of a series';
  }

  if (cond.operator === 'is_empty') return `No ${label.toLowerCase()}`;
  if (cond.operator === 'is_not_empty') return `Has ${label.toLowerCase()}`;

  if (cfg?.valueKind === 'boolean') {
    return cond.boolValue ? label : `Not ${label}`;
  }

  if (cond.operator === 'any_of' || cond.operator === 'none_of') {
    const vals = cond.values ?? [];
    const joined =
      vals.length <= 2 ? vals.join(', ') : `${vals.slice(0, 2).join(', ')} +${vals.length - 2}`;
    return cond.operator === 'none_of' ? `${label} ≠ ${joined}` : `${label}: ${joined}`;
  }

  if (cond.operator === 'contains') return `${label} contains "${cond.value ?? ''}"`;
  if (cond.operator === 'not_contains') return `${label} excludes "${cond.value ?? ''}"`;

  if (cond.operator === 'within_last_days') {
    return `${label}: last ${cond.numberValue ?? 0}d`;
  }
  if (cond.operator === 'older_than_days') {
    return `${label}: > ${cond.numberValue ?? 0}d ago`;
  }

  const unit = cfg?.unit ?? '';
  if (cond.operator === 'between') {
    return `${label} ${cond.numberValue ?? 0}–${cond.numberValueMax ?? 0}${unit}`;
  }
  const sym: Partial<Record<SmartOperator, string>> = {
    eq: '=',
    lt: '<',
    lte: '≤',
    gt: '>',
    gte: '≥',
  };
  const shortLabel = cond.field === 'durationHours' ? 'Duration' : label;
  return `${shortLabel} ${sym[cond.operator] ?? cond.operator} ${cond.numberValue ?? 0}${unit}`;
}

export function formatSmartRulesSummary(rules: SmartCollectionRules | null | undefined): string {
  if (!rules || rules.conditions.length === 0) return '';
  const joiner = rules.match === 'any' ? ' OR ' : ' · ';
  const parts = rules.conditions.map(formatSmartCondition);
  if (rules.seriesMode === 'next_in_series') {
    parts.push('Next in series');
  }
  if (rules.limit) {
    parts.push(`Top ${rules.limit}`);
  }
  return parts.join(joiner);
}
