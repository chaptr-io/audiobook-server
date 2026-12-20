import { describe, expect, test } from 'bun:test';
import {
  findNextConsecutiveSeriesBook,
  parseSeriesSequenceNumber,
  type SeriesBookCandidate,
} from '../src/lib/series-next';

describe('web series-next', () => {
  const books: SeriesBookCandidate[] = [
    { id: 'b1', title: 'Book 1', sequence: '1' },
    { id: 'b1.5', title: 'Novella 1.5', sequence: '1.5' },
    { id: 'b2', title: 'Book 2', sequence: '2' },
    { id: 'b4', title: 'Book 4', sequence: '4' },
  ];

  test('parses valid sequence numbers and rejects ranges/labels', () => {
    expect(parseSeriesSequenceNumber('#1.5')).toBe(1.5);
    expect(parseSeriesSequenceNumber('Book 2')).toBe(2);
    expect(parseSeriesSequenceNumber('1-3')).toBeNull();
    expect(parseSeriesSequenceNumber('Prequel')).toBeNull();
  });

  test('respects includeDecimals and never skips an integer', () => {
    expect(findNextConsecutiveSeriesBook('b1', '1', books)?.id).toBe('b1.5');
    expect(findNextConsecutiveSeriesBook('b1.5', '1.5', books)?.id).toBe('b2');
    expect(findNextConsecutiveSeriesBook('b2', '2', books)).toBeNull();
    expect(findNextConsecutiveSeriesBook('b1', '1', books, { includeDecimals: false })?.id).toBe(
      'b2'
    );
  });
});
