import { describe, expect, it } from 'bun:test';
import { safeClientError, UserFacingError } from './error-response';

describe('safeClientError', () => {
  it('returns the message directly for explicit UserFacingError instances', () => {
    const err = new UserFacingError('Cannot delete the only remaining version of a book');
    expect(safeClientError(err, 'Delete failed', { nodeEnv: 'test' })).toBe(
      'Cannot delete the only remaining version of a book'
    );
  });

  it('falls back to the generic message for unexpected Errors and non-Error values', () => {
    const internalErr = new Error('SQLITE_CONSTRAINT: /var/lib/audiobooks/secret.db');
    expect(safeClientError(internalErr, 'Delete failed', { nodeEnv: 'test' })).toBe(
      'Delete failed'
    );
    expect(safeClientError('raw internal stack', 'Operation failed', { nodeEnv: 'test' })).toBe(
      'Operation failed'
    );
  });

  it('falls back to the generic message when a UserFacingError has an empty message', () => {
    expect(safeClientError(new UserFacingError('   '), 'Fallback', { nodeEnv: 'test' })).toBe(
      'Fallback'
    );
  });
});
