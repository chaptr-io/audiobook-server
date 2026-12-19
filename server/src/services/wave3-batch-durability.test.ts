import { describe, expect, it } from 'bun:test';
import { filterIdsForRetry } from './batch/retry-payload';

describe('Wave 3 Batch Job Durability Regression Tests', () => {
  it('B7: filterIdsForRetry returns empty array for completed job when no failed IDs remain in results', () => {
    const ids = ['b1', 'b2', 'b3'];
    const result = filterIdsForRetry(ids, {
      status: 'completed',
      results: [
        { bookId: 'b2', title: 'Book 2', status: 'succeeded' },
        { bookId: 'b3', title: 'Book 3', status: 'succeeded' },
      ],
    });
    expect(result).toEqual([]);
  });

  it('B7: filterIdsForRetry still retries only failed IDs on completed job when present', () => {
    const ids = ['b1', 'b2', 'b3'];
    const result = filterIdsForRetry(ids, {
      status: 'completed',
      results: [
        { bookId: 'b1', title: 'Book 1', status: 'succeeded' },
        { bookId: 'b2', title: 'Book 2', status: 'failed', message: 'boom' },
        { bookId: 'b3', title: 'Book 3', status: 'succeeded' },
      ],
    });
    expect(result).toEqual(['b2']);
  });
});
