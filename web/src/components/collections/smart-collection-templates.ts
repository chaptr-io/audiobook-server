import type { SmartCollectionCondition, SmartCollectionRules } from '../../types/api';

export interface SmartCollectionTemplate {
  id: string;
  name: string;
  description: string;
  badge: string;
  rules: SmartCollectionRules;
}

export const SMART_COLLECTION_TEMPLATES: SmartCollectionTemplate[] = [
  {
    id: 'recently-added',
    name: 'Recently Added',
    description: 'Books added to your library in the last 30 days.',
    badge: 'Last 30d',
    rules: {
      match: 'all',
      conditions: [{ field: 'addedAt', operator: 'within_last_days', numberValue: 30 }],
      sortBy: 'recently_added',
      limit: null,
      libraryId: null,
    },
  },
  {
    id: 'quick-listens',
    name: 'Quick Listens',
    description: 'Unfinished audiobooks under 8 hours.',
    badge: '< 8h',
    rules: {
      match: 'all',
      conditions: [
        { field: 'status', operator: 'is', value: 'unfinished' },
        { field: 'durationHours', operator: 'lt', numberValue: 8 },
      ],
      sortBy: 'duration_asc',
      limit: null,
      libraryId: null,
    },
  },
  {
    id: 'epic-listens',
    name: 'Epic Listens',
    description: 'Long-form audiobooks 20 hours or longer.',
    badge: '20h+',
    rules: {
      match: 'all',
      conditions: [
        { field: 'status', operator: 'is', value: 'unfinished' },
        { field: 'durationHours', operator: 'gte', numberValue: 20 },
      ],
      sortBy: 'duration_desc',
      limit: null,
      libraryId: null,
    },
  },
  {
    id: 'unfinished-scifi-fantasy',
    name: 'Unfinished Sci-Fi & Fantasy',
    description: 'Unfinished Science Fiction or Fantasy titles.',
    badge: 'Sci-Fi',
    rules: {
      match: 'all',
      conditions: [
        { field: 'status', operator: 'is', value: 'unfinished' },
        { field: 'genre', operator: 'any_of', values: ['Science Fiction', 'Fantasy'] },
      ],
      sortBy: 'recently_added',
      limit: null,
      libraryId: null,
    },
  },
  {
    id: 'highly-rated-unread',
    name: 'Highly Rated & Unread',
    description: 'Unread books rated 4.5★ or higher (earliest unread book per series).',
    badge: '4.5★+',
    rules: {
      match: 'all',
      conditions: [
        { field: 'status', operator: 'is', value: 'unread' },
        { field: 'rating', operator: 'gte', numberValue: 4.5 },
      ],
      sortBy: 'rating_desc',
      limit: 50,
      libraryId: null,
      seriesMode: 'next_in_series',
    },
  },
  {
    id: 'my-top-rated',
    name: 'My Top Rated',
    description: 'Books you rated 4★ or higher.',
    badge: 'My 4★+',
    rules: {
      match: 'all',
      conditions: [{ field: 'myRating', operator: 'gte', numberValue: 4 }],
      sortBy: 'my_rating_desc',
      limit: null,
      libraryId: null,
    },
  },
  {
    id: 'series-starters',
    name: 'Series Starters',
    description: 'Unread Book #1 entries to start a new series.',
    badge: 'Book #1',
    rules: {
      match: 'all',
      conditions: [
        { field: 'status', operator: 'is', value: 'unread' },
        { field: 'seriesIndex', operator: 'eq', numberValue: 1 },
      ],
      sortBy: 'rating_desc',
      limit: null,
      libraryId: null,
    },
  },
  {
    id: 'standalone-books',
    name: 'Standalone Books',
    description: 'Unfinished books that are not part of any series.',
    badge: 'Standalone',
    rules: {
      match: 'all',
      conditions: [
        { field: 'status', operator: 'is', value: 'unfinished' },
        { field: 'series', operator: 'is_empty' },
      ],
      sortBy: 'recently_added',
      limit: null,
      libraryId: null,
    },
  },
  {
    id: 'full-cast-dramatized',
    name: 'Full-Cast & Dramatized',
    description: 'Dramatized or full-cast audio productions.',
    badge: 'Full Cast',
    rules: {
      match: 'all',
      conditions: [{ field: 'dramatized', operator: 'is', boolValue: true }],
      sortBy: 'title',
      limit: null,
      libraryId: null,
    },
  },
  {
    id: 'finished-this-year',
    name: 'Finished Recently',
    description: 'Audiobooks you finished in the last 365 days.',
    badge: 'Finished',
    rules: {
      match: 'all',
      conditions: [{ field: 'finishedAt', operator: 'within_last_days', numberValue: 365 }],
      sortBy: 'recently_played',
      limit: null,
      libraryId: null,
    },
  },
];

export interface LibraryFiltersToSmartInput {
  libraryId?: string | null;
  statusFilter?: string;
  selectedType?: string;
  selectedGenre?: string;
  selectedTag?: string;
  selectedAuthor?: string;
  selectedNarrator?: string;
  selectedRating?: string;
  selectedMyRating?: string;
}

export function buildSmartRulesFromLibraryFilters(
  input: LibraryFiltersToSmartInput
): { name: string; rules: SmartCollectionRules } | null {
  const conditions: SmartCollectionCondition[] = [];
  const nameParts: string[] = [];

  if (input.statusFilter && input.statusFilter !== 'all') {
    if (input.statusFilter === 'in_progress') {
      conditions.push({ field: 'status', operator: 'is', value: 'in_progress' });
      nameParts.push('In Progress');
    } else if (input.statusFilter === 'finished') {
      conditions.push({ field: 'status', operator: 'is', value: 'finished' });
      nameParts.push('Finished');
    } else if (input.statusFilter === 'not_started' || input.statusFilter === 'unread') {
      conditions.push({ field: 'status', operator: 'is', value: 'unread' });
      nameParts.push('Unread');
    } else if (input.statusFilter === 'unfinished') {
      conditions.push({ field: 'status', operator: 'is', value: 'unfinished' });
      nameParts.push('Unfinished');
    }
  }

  if (input.selectedType === 'standalone') {
    conditions.push({ field: 'series', operator: 'is_empty' });
    nameParts.push('Standalone');
  } else if (input.selectedType === 'series') {
    conditions.push({ field: 'series', operator: 'is_not_empty' });
    nameParts.push('Series');
  }

  if (input.selectedGenre) {
    conditions.push({ field: 'genre', operator: 'any_of', values: [input.selectedGenre] });
    nameParts.push(input.selectedGenre);
  }

  if (input.selectedTag) {
    conditions.push({ field: 'tag', operator: 'any_of', values: [input.selectedTag] });
    nameParts.push(`#${input.selectedTag}`);
  }

  if (input.selectedAuthor) {
    conditions.push({ field: 'author', operator: 'any_of', values: [input.selectedAuthor] });
    nameParts.push(input.selectedAuthor);
  }

  if (input.selectedNarrator) {
    conditions.push({ field: 'narrator', operator: 'any_of', values: [input.selectedNarrator] });
    nameParts.push(`Narrated by ${input.selectedNarrator}`);
  }

  if (input.selectedRating) {
    if (input.selectedRating === 'unrated') {
      conditions.push({ field: 'rating', operator: 'is_empty' });
      nameParts.push('Unrated');
    } else {
      const min = Number(input.selectedRating.replace('+', ''));
      if (Number.isFinite(min) && min > 0) {
        conditions.push({ field: 'rating', operator: 'gte', numberValue: min });
        nameParts.push(`${min}★+`);
      }
    }
  }

  if (input.selectedMyRating) {
    if (input.selectedMyRating === 'unrated') {
      conditions.push({ field: 'myRating', operator: 'is_empty' });
      nameParts.push('Not Yet Rated');
    } else if (input.selectedMyRating === 'rated') {
      conditions.push({ field: 'myRating', operator: 'is_not_empty' });
      nameParts.push('My Rated');
    } else {
      const min = Number(input.selectedMyRating.replace('+', ''));
      if (Number.isFinite(min) && min > 0) {
        conditions.push({ field: 'myRating', operator: 'gte', numberValue: min });
        nameParts.push(`My ${min}★+`);
      }
    }
  }

  if (conditions.length === 0) return null;

  return {
    name: nameParts.slice(0, 3).join(' · ').slice(0, 120),
    rules: {
      match: 'all',
      conditions,
      sortBy: 'recently_added',
      limit: null,
      libraryId: null,
      libraryIds: input.libraryId ? [input.libraryId] : null,
    },
  };
}
