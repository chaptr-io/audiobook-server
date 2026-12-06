import { describe, expect, it } from 'bun:test';
import type { NarratorSummary } from '../src/types/api';
import { findDuplicateNarratorGroups } from '../src/components/library/MergeDuplicateNarratorsModal';

function makeNarrator(
  overrides: Partial<NarratorSummary> & { id: string; name: string }
): NarratorSummary {
  return {
    bookCount: 1,
    totalDurationSec: 3600,
    previewBooks: [],
    ...overrides,
  };
}

describe('findDuplicateNarratorGroups', () => {
  it('groups initials, spacing, accent, and Last, First variants together', () => {
    const narrators: NarratorSummary[] = [
      makeNarrator({ id: '1', name: 'R.C. Bray', bookCount: 5, totalDurationSec: 50000 }),
      makeNarrator({ id: '2', name: 'R. C. Bray', bookCount: 2, totalDurationSec: 12000 }),
      makeNarrator({ id: '3', name: 'Bray, R.C.', bookCount: 1, totalDurationSec: 8000 }),
      makeNarrator({ id: '4', name: 'Travis Baldree', bookCount: 4, totalDurationSec: 40000 }),
      makeNarrator({ id: '5', name: 'José Rivera', bookCount: 1, totalDurationSec: 5000 }),
      makeNarrator({ id: '6', name: 'Jose Rivera', bookCount: 1, totalDurationSec: 9000 }),
    ];

    const groups = findDuplicateNarratorGroups(narrators);
    expect(groups).toHaveLength(2);

    // Highest total book count group comes first
    expect(groups[0]!.narrators.map((n) => n.id)).toEqual(['1', '2', '3']);
    expect(groups[0]!.defaultTargetId).toBe('1');

    // Equal bookCount breaks tie by totalDurationSec
    expect(groups[1]!.narrators.map((n) => n.id).sort()).toEqual(['5', '6']);
    expect(groups[1]!.defaultTargetId).toBe('6');
  });

  it('returns empty array when all narrators are unique', () => {
    const narrators: NarratorSummary[] = [
      makeNarrator({ id: '1', name: 'Michael Kramer' }),
      makeNarrator({ id: '2', name: 'Kate Reading' }),
    ];
    expect(findDuplicateNarratorGroups(narrators)).toEqual([]);
  });
});
