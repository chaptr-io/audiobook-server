import { describe, expect, it } from 'bun:test';
import {
  formatSmartCondition,
  formatSmartRulesSummary,
  isConditionComplete,
} from '../src/components/collections/smart-collection-format';
import { buildSmartRulesFromLibraryFilters } from '../src/components/collections/smart-collection-templates';

describe('smart collection templates & formatting', () => {
  it('converts active library filters into smart collection rules', () => {
    const draft = buildSmartRulesFromLibraryFilters({
      libraryId: 'lib-1',
      statusFilter: 'in_progress',
      selectedGenre: 'Science Fiction',
      selectedNarrator: 'Ray Porter',
      selectedRating: '4.5+',
      selectedType: 'standalone',
    });

    expect(draft).not.toBeNull();
    expect(draft!.rules.libraryIds).toEqual(['lib-1']);
    expect(draft!.rules.match).toBe('all');
    expect(draft!.rules.conditions).toEqual([
      { field: 'status', operator: 'is', value: 'in_progress' },
      { field: 'series', operator: 'is_empty' },
      { field: 'genre', operator: 'any_of', values: ['Science Fiction'] },
      { field: 'narrator', operator: 'any_of', values: ['Ray Porter'] },
      { field: 'rating', operator: 'gte', numberValue: 4.5 },
    ]);
  });

  it('returns null when no convertible filters are active', () => {
    expect(
      buildSmartRulesFromLibraryFilters({ statusFilter: 'all', selectedType: 'all' })
    ).toBeNull();
  });

  it('formats smart conditions and rule summaries concisely', () => {
    expect(formatSmartCondition({ field: 'durationHours', operator: 'lt', numberValue: 12 })).toBe(
      'Duration < 12h'
    );
    expect(
      formatSmartCondition({ field: 'addedAt', operator: 'within_last_days', numberValue: 30 })
    ).toBe('Date Added: last 30d');
    expect(
      formatSmartRulesSummary({
        match: 'all',
        conditions: [
          { field: 'status', operator: 'is', value: 'unfinished' },
          { field: 'genre', operator: 'any_of', values: ['Sci-Fi', 'Fantasy'] },
        ],
        sortBy: 'recently_added',
        limit: 25,
      })
    ).toBe('Unfinished · Genre: Sci-Fi, Fantasy · Top 25');
  });

  it('validates condition completeness', () => {
    expect(isConditionComplete({ field: 'genre', operator: 'any_of', values: [] })).toBe(false);
    expect(isConditionComplete({ field: 'genre', operator: 'any_of', values: ['Sci-Fi'] })).toBe(
      true
    );
    expect(isConditionComplete({ field: 'series', operator: 'is_empty' })).toBe(true);
    expect(
      isConditionComplete({ field: 'addedAt', operator: 'within_last_days', numberValue: 0 })
    ).toBe(false);
  });
});
