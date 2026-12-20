import { describe, expect, test } from 'bun:test';
import {
  findNextConsecutiveSeriesBook,
  parseSeriesSequenceNumber,
  type SeriesBookCandidate,
} from './series-next';

describe('parseSeriesSequenceNumber', () => {
  test('parses integers, decimals, and prefixed numbers', () => {
    expect(parseSeriesSequenceNumber('1')).toBe(1);
    expect(parseSeriesSequenceNumber('01')).toBe(1);
    expect(parseSeriesSequenceNumber('1.5')).toBe(1.5);
    expect(parseSeriesSequenceNumber('#2')).toBe(2);
    expect(parseSeriesSequenceNumber('#2.5')).toBe(2.5);
    expect(parseSeriesSequenceNumber('Book 3')).toBe(3);
    expect(parseSeriesSequenceNumber('book #4.2')).toBe(4.2);
    expect(parseSeriesSequenceNumber('0')).toBe(0);
    expect(parseSeriesSequenceNumber('0.5')).toBe(0.5);
  });

  test('rejects null, empty, ranges, and non-numeric labels', () => {
    expect(parseSeriesSequenceNumber(null)).toBeNull();
    expect(parseSeriesSequenceNumber(undefined)).toBeNull();
    expect(parseSeriesSequenceNumber('')).toBeNull();
    expect(parseSeriesSequenceNumber('   ')).toBeNull();
    expect(parseSeriesSequenceNumber('1-3')).toBeNull();
    expect(parseSeriesSequenceNumber('1 - 2')).toBeNull();
    expect(parseSeriesSequenceNumber('Prequel')).toBeNull();
    expect(parseSeriesSequenceNumber('Book One')).toBeNull();
  });
});

describe('findNextConsecutiveSeriesBook', () => {
  const books: SeriesBookCandidate[] = [
    { id: 'b1', title: 'Book 1', sequence: '1' },
    { id: 'b1.5', title: 'Novella 1.5', sequence: '1.5' },
    { id: 'b2', title: 'Book 2', sequence: '2' },
    { id: 'b2.5', title: 'Novella 2.5', sequence: '2.5' },
    { id: 'b4', title: 'Book 4', sequence: '4' },
  ];

  test('advances 1 -> 1.5 -> 2 when includeDecimals is true (default)', () => {
    expect(findNextConsecutiveSeriesBook('b1', '1', books)?.id).toBe('b1.5');
    expect(findNextConsecutiveSeriesBook('b1.5', '1.5', books)?.id).toBe('b2');
    expect(findNextConsecutiveSeriesBook('b2', '2', books)?.id).toBe('b2.5');
  });

  test('advances 1 -> 2 when no intermediate decimal exists', () => {
    const intOnly = books.filter((b) => b.id !== 'b1.5');
    expect(findNextConsecutiveSeriesBook('b1', '1', intOnly)?.id).toBe('b2');
  });

  test('never skips an integer number (1 -> 3 or 2.5 -> 4 blocked)', () => {
    const gapBooks: SeriesBookCandidate[] = [
      { id: 'b1', title: 'Book 1', sequence: '1' },
      { id: 'b3', title: 'Book 3', sequence: '3' },
    ];
    expect(findNextConsecutiveSeriesBook('b1', '1', gapBooks)).toBeNull();
    expect(findNextConsecutiveSeriesBook('b2.5', '2.5', books)).toBeNull();

    const skipIntToDecimal: SeriesBookCandidate[] = [
      { id: 'b1', title: 'Book 1', sequence: '1' },
      { id: 'b2.5', title: 'Novella 2.5', sequence: '2.5' },
    ];
    expect(findNextConsecutiveSeriesBook('b1', '1', skipIntToDecimal)).toBeNull();
  });

  test('strict integer mode (includeDecimals: false) skips decimals and requires floor(curr) + 1', () => {
    expect(findNextConsecutiveSeriesBook('b1', '1', books, { includeDecimals: false })?.id).toBe(
      'b2'
    );
    expect(
      findNextConsecutiveSeriesBook('b1.5', '1.5', books, { includeDecimals: false })?.id
    ).toBe('b2');
    expect(findNextConsecutiveSeriesBook('b2', '2', books, { includeDecimals: false })).toBeNull();
  });

  test('returns null when current book has no numeric sequence', () => {
    expect(findNextConsecutiveSeriesBook('prequel', 'Prequel', books)).toBeNull();
    expect(findNextConsecutiveSeriesBook('none', null, books)).toBeNull();
  });
});
