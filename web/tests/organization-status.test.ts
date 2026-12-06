import { describe, expect, it } from 'bun:test';
import {
  isValidLibraryOrganizationFilter,
  matchesBookOrganizationFilter,
} from '../src/lib/organization-status';

describe('organization-status', () => {
  it('validates library organization filter values', () => {
    expect(isValidLibraryOrganizationFilter('organized')).toBe(true);
    expect(isValidLibraryOrganizationFilter('unorganized')).toBe(true);
    expect(isValidLibraryOrganizationFilter('')).toBe(false);
    expect(isValidLibraryOrganizationFilter('pinned')).toBe(false);
    expect(isValidLibraryOrganizationFilter('all')).toBe(false);
    expect(isValidLibraryOrganizationFilter(null)).toBe(false);
  });

  it('matches books against organization filters including null status', () => {
    const organizedBook = { isOrganized: true };
    const unorganizedBook = { isOrganized: false };
    const unknownBook = { isOrganized: null };

    expect(matchesBookOrganizationFilter(organizedBook, '')).toBe(true);
    expect(matchesBookOrganizationFilter(unorganizedBook, '')).toBe(true);
    expect(matchesBookOrganizationFilter(unknownBook, '')).toBe(true);

    expect(matchesBookOrganizationFilter(organizedBook, 'organized')).toBe(true);
    expect(matchesBookOrganizationFilter(unorganizedBook, 'organized')).toBe(false);
    expect(matchesBookOrganizationFilter(unknownBook, 'organized')).toBe(false);

    expect(matchesBookOrganizationFilter(organizedBook, 'unorganized')).toBe(false);
    expect(matchesBookOrganizationFilter(unorganizedBook, 'unorganized')).toBe(true);
    expect(matchesBookOrganizationFilter(unknownBook, 'unorganized')).toBe(false);
  });
});
