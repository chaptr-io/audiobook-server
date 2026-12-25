import { describe, expect, it } from 'bun:test';
import { preserveBookOrgStatus } from '../src/hooks/useLibraryWorkspaceData';
import type { BookSummary } from '../src/types/api';

function makeBook(id: string, isOrganized: boolean | null): BookSummary {
  return {
    id,
    title: `Book ${id}`,
    isOrganized,
  } as BookSummary;
}

describe('preserveBookOrgStatus', () => {
  it('preserves previous boolean isOrganized values when reloaded books arrive with null', () => {
    const prev = [makeBook('b1', false), makeBook('b2', true), makeBook('b3', null)];
    const next = [
      makeBook('b1', null),
      makeBook('b2', null),
      makeBook('b3', null),
      makeBook('b4', null),
    ];

    const result = preserveBookOrgStatus(prev, next);

    expect(result.map((b) => [b.id, b.isOrganized])).toEqual([
      ['b1', false],
      ['b2', true],
      ['b3', null],
      ['b4', null],
    ]);
  });

  it('keeps explicit boolean isOrganized values from next without overwriting them', () => {
    const prev = [makeBook('b1', false)];
    const next = [makeBook('b1', true)];

    const result = preserveBookOrgStatus(prev, next);

    expect(result).toBe(next);
    expect(result[0]?.isOrganized).toBe(true);
  });

  it('returns next untouched when prev has no known organization statuses', () => {
    const prev = [makeBook('b1', null)];
    const next = [makeBook('b1', null)];

    expect(preserveBookOrgStatus(prev, next)).toBe(next);
  });
});
