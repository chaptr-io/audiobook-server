import { describe, expect, test } from 'bun:test';
import { shouldOfferUndoSeek, UNDO_SEEK_MIN_DELTA_SEC } from '../src/lib/useScrubberGuard';

describe('useScrubberGuard helpers', () => {
  test('shouldOfferUndoSeek triggers only when jump exceeds threshold', () => {
    expect(shouldOfferUndoSeek(100, 100)).toBe(false);
    expect(shouldOfferUndoSeek(100, 100 + UNDO_SEEK_MIN_DELTA_SEC)).toBe(false);
    expect(shouldOfferUndoSeek(100, 100 + UNDO_SEEK_MIN_DELTA_SEC + 0.5)).toBe(true);
    expect(shouldOfferUndoSeek(100, 100 - UNDO_SEEK_MIN_DELTA_SEC - 1)).toBe(true);
    expect(shouldOfferUndoSeek(Number.NaN, 200)).toBe(false);
    expect(shouldOfferUndoSeek(100, Number.POSITIVE_INFINITY)).toBe(false);
  });
});
