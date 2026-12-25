import { describe, expect, it } from 'bun:test';
import { formatLibraryHeaderCount } from '../src/lib/library-display';

describe('formatLibraryHeaderCount', () => {
  it('formats ungrouped unfiltered counts with singular/plural labels', () => {
    expect(
      formatLibraryHeaderCount({
        groupSeries: false,
        displayEntries: [{ kind: 'book' }],
        filteredBookCount: 1,
        totalBookCount: 1,
        isFiltered: false,
      })
    ).toBe('1 Book');

    expect(
      formatLibraryHeaderCount({
        groupSeries: false,
        displayEntries: [{ kind: 'book' }, { kind: 'book' }],
        filteredBookCount: 2,
        totalBookCount: 2,
        isFiltered: false,
      })
    ).toBe('2 Books');
  });

  it('formats ungrouped filtered counts', () => {
    expect(
      formatLibraryHeaderCount({
        groupSeries: false,
        displayEntries: [{ kind: 'book' }],
        filteredBookCount: 5,
        totalBookCount: 40,
        isFiltered: true,
      })
    ).toBe('5 of 40');
  });

  it('falls back to flat book count when grouped mode has no collapsed series', () => {
    expect(
      formatLibraryHeaderCount({
        groupSeries: true,
        displayEntries: [{ kind: 'book' }, { kind: 'book' }],
        filteredBookCount: 2,
        totalBookCount: 2,
        isFiltered: false,
      })
    ).toBe('2 Books');

    expect(
      formatLibraryHeaderCount({
        groupSeries: true,
        displayEntries: [],
        filteredBookCount: 0,
        totalBookCount: 25,
        isFiltered: true,
      })
    ).toBe('0 of 25');
  });

  it('formats grouped counts with both series and standalone books', () => {
    expect(
      formatLibraryHeaderCount({
        groupSeries: true,
        displayEntries: [
          { kind: 'series' },
          { kind: 'series' },
          { kind: 'book' },
          { kind: 'book' },
          { kind: 'book' },
        ],
        filteredBookCount: 12,
        totalBookCount: 12,
        isFiltered: false,
      })
    ).toBe('2 Series · 3 Standalone (12 books)');

    expect(
      formatLibraryHeaderCount({
        groupSeries: true,
        displayEntries: [{ kind: 'series' }, { kind: 'book' }],
        filteredBookCount: 4,
        totalBookCount: 50,
        isFiltered: true,
      })
    ).toBe('1 Series · 1 Standalone (4 of 50 books)');
  });

  it('formats grouped counts when only series are present', () => {
    expect(
      formatLibraryHeaderCount({
        groupSeries: true,
        displayEntries: [{ kind: 'series' }, { kind: 'series' }, { kind: 'series' }],
        filteredBookCount: 15,
        totalBookCount: 15,
        isFiltered: false,
      })
    ).toBe('3 Series (15 books)');
  });

  it('includes missing and tracked series counts when missing entries are present', () => {
    expect(
      formatLibraryHeaderCount({
        groupSeries: true,
        displayEntries: [{ kind: 'series' }, { kind: 'book' }, { kind: 'missing' }],
        filteredBookCount: 4,
        totalBookCount: 4,
        isFiltered: false,
      })
    ).toBe('1 Series · 1 Standalone · 1 Missing (4 books)');

    expect(
      formatLibraryHeaderCount({
        groupSeries: true,
        displayEntries: [{ kind: 'missing' }, { kind: 'missing' }],
        filteredBookCount: 0,
        totalBookCount: 0,
        isFiltered: false,
      })
    ).toBe('2 Missing');

    expect(
      formatLibraryHeaderCount({
        groupSeries: false,
        displayEntries: [{ kind: 'book' }, { kind: 'missing' }, { kind: 'series' }],
        filteredBookCount: 1,
        totalBookCount: 1,
        isFiltered: false,
      })
    ).toBe('1 Book · 1 Missing · 1 Tracked Series');

    expect(
      formatLibraryHeaderCount({
        groupSeries: false,
        displayEntries: [{ kind: 'missing' }, { kind: 'series' }],
        filteredBookCount: 0,
        totalBookCount: 0,
        isFiltered: false,
      })
    ).toBe('1 Missing · 1 Tracked Series');
  });
});
