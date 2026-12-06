import { describe, expect, it } from 'bun:test';
import {
  formatMatchDate,
  formatMatchDateTime,
  formatMatchMethodLabel,
  formatMatchSourceLabel,
  isValidLibraryMatchFilter,
  matchesBookMatchFilter,
} from '../src/lib/match-sources';

describe('match-sources', () => {
  it('validates and evaluates library match filters', () => {
    expect(isValidLibraryMatchFilter('matched')).toBe(true);
    expect(isValidLibraryMatchFilter('unmatched')).toBe(true);
    expect(isValidLibraryMatchFilter('')).toBe(false);
    expect(isValidLibraryMatchFilter('all')).toBe(false);
    expect(isValidLibraryMatchFilter(null)).toBe(false);

    const matchedBook = { isMatched: true };
    const unmatchedBook = { isMatched: false };

    expect(matchesBookMatchFilter(matchedBook, '')).toBe(true);
    expect(matchesBookMatchFilter(unmatchedBook, '')).toBe(true);
    expect(matchesBookMatchFilter(matchedBook, 'matched')).toBe(true);
    expect(matchesBookMatchFilter(unmatchedBook, 'matched')).toBe(false);
    expect(matchesBookMatchFilter(matchedBook, 'unmatched')).toBe(false);
    expect(matchesBookMatchFilter(unmatchedBook, 'unmatched')).toBe(true);
  });

  it('formats known and future match source identifiers cleanly', () => {
    expect(formatMatchSourceLabel('audible')).toBe('Audible');
    expect(formatMatchSourceLabel('AUDIBLE')).toBe('Audible');
    expect(formatMatchSourceLabel('open_library')).toBe('Open Library');
    expect(formatMatchSourceLabel('google-books')).toBe('Google Books');
    expect(formatMatchSourceLabel('hardcover')).toBe('Hardcover');
    expect(formatMatchSourceLabel(null)).toBe('Unknown source');
    expect(formatMatchSourceLabel('')).toBe('Unknown source');
  });

  it('formats match method labels', () => {
    expect(formatMatchMethodLabel('quick')).toBe('Quick Match');
    expect(formatMatchMethodLabel('manual')).toBe('Manual');
    expect(formatMatchMethodLabel(null)).toBeNull();
  });

  it('formats valid ISO match timestamps and returns null for invalid values', () => {
    expect(formatMatchDate('2026-11-24T12:00:00.000Z')).toBeTruthy();
    expect(formatMatchDate('not-a-date')).toBeNull();
    expect(formatMatchDate(null)).toBeNull();

    const dateTime = formatMatchDateTime('2026-11-24T12:34:00.000Z');
    expect(dateTime).toBeTruthy();
    expect(dateTime).toContain(':');
    expect(formatMatchDateTime('not-a-date')).toBeNull();
    expect(formatMatchDateTime(null)).toBeNull();
  });
});
