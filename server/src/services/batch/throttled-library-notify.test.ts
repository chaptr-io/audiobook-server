import { describe, expect, it } from 'bun:test';
import type { LibraryUpdateReason } from '../events';
import { createThrottledLibraryNotifier } from './throttled-library-notify';

describe('createThrottledLibraryNotifier', () => {
  it('emits immediately on each slow item and makes flush() a no-op when nothing is pending', () => {
    let clock = 10_000;
    const emitted: Array<{
      reason: LibraryUpdateReason;
      bookId?: string;
      libraryId?: string;
    }> = [];
    const notifier = createThrottledLibraryNotifier(
      (reason, bookId, libraryId) => {
        emitted.push({ reason, bookId, libraryId });
      },
      { intervalMs: 1_500, now: () => clock }
    );

    notifier.notify('book_updated', 'b1', 'lib-1');
    clock += 2_000;
    notifier.notify('book_updated', 'b2', 'lib-1');
    notifier.flush();

    expect(emitted).toEqual([
      { reason: 'book_updated', bookId: 'b1', libraryId: 'lib-1' },
      { reason: 'book_updated', bookId: 'b2', libraryId: 'lib-1' },
    ]);
  });

  it('coalesces fast bursts within the throttle window and flushes once at the end', () => {
    let clock = 10_000;
    const emitted: Array<{
      reason: LibraryUpdateReason;
      bookId?: string;
      libraryId?: string;
    }> = [];
    const notifier = createThrottledLibraryNotifier(
      (reason, bookId, libraryId) => {
        emitted.push({ reason, bookId, libraryId });
      },
      { intervalMs: 1_500, now: () => clock }
    );

    notifier.notify('book_updated', 'b1', 'lib-1');
    clock += 200;
    notifier.notify('book_updated', 'b2', 'lib-1');
    clock += 200;
    notifier.notify('book_updated', 'b3', 'lib-1');

    expect(emitted).toEqual([{ reason: 'book_updated', bookId: 'b1', libraryId: 'lib-1' }]);

    notifier.flush();

    expect(emitted).toEqual([
      { reason: 'book_updated', bookId: 'b1', libraryId: 'lib-1' },
      { reason: 'book_updated', bookId: undefined, libraryId: 'lib-1' },
    ]);
  });

  it('clears libraryId scope when coalesced items span multiple libraries', () => {
    let clock = 10_000;
    const emitted: Array<{
      reason: LibraryUpdateReason;
      bookId?: string;
      libraryId?: string;
    }> = [];
    const notifier = createThrottledLibraryNotifier(
      (reason, bookId, libraryId) => {
        emitted.push({ reason, bookId, libraryId });
      },
      { intervalMs: 1_500, now: () => clock }
    );

    notifier.notify('book_updated', 'b1', 'lib-1');
    clock += 100;
    notifier.notify('book_updated', 'b2', 'lib-1');
    clock += 100;
    notifier.notify('book_updated', 'b3', 'lib-2');
    notifier.flush();

    expect(emitted).toEqual([
      { reason: 'book_updated', bookId: 'b1', libraryId: 'lib-1' },
      { reason: 'book_updated', bookId: undefined, libraryId: undefined },
    ]);
  });

  it('does not emit anything on flush() when no items succeeded', () => {
    const emitted: unknown[] = [];
    const notifier = createThrottledLibraryNotifier((reason, bookId, libraryId) => {
      emitted.push({ reason, bookId, libraryId });
    });

    notifier.flush();
    expect(emitted).toEqual([]);
  });
});
