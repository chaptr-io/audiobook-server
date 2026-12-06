import { describe, expect, test } from 'bun:test';
import { getHistoryEntryTargetHref, getHistoryJobResultHref } from '../src/lib/history-links';

describe('getHistoryEntryTargetHref', () => {
  test('links book targets to /books/:id', () => {
    expect(getHistoryEntryTargetHref({ targetType: 'book', targetId: 'book-123' })).toBe(
      '/books/book-123'
    );
  });

  test('links series targets to /series/:id', () => {
    expect(getHistoryEntryTargetHref({ targetType: 'series', targetId: 'series-456' })).toBe(
      '/series/series-456'
    );
  });

  test('URI-encodes target IDs', () => {
    expect(getHistoryEntryTargetHref({ targetType: 'series', targetId: 'a/b c' })).toBe(
      '/series/a%2Fb%20c'
    );
  });

  test('returns null for other target types or missing IDs', () => {
    expect(getHistoryEntryTargetHref({ targetType: 'job', targetId: 'job-1' })).toBeNull();
    expect(getHistoryEntryTargetHref({ targetType: 'book', targetId: null })).toBeNull();
    expect(getHistoryEntryTargetHref({ targetType: null, targetId: 'book-1' })).toBeNull();
  });
});

describe('getHistoryJobResultHref', () => {
  test('links check_series_audible items to /series/:id', () => {
    expect(
      getHistoryJobResultHref(
        { action: 'batch_check_series_audible', details: { kind: 'check_series_audible' } },
        { bookId: 'series-1', title: '1% Lifesteal', status: 'succeeded' }
      )
    ).toBe('/series/series-1');
  });

  test('falls back to entry.action when details.kind is absent', () => {
    expect(
      getHistoryJobResultHref(
        { action: 'batch_check_series_audible', details: {} },
        { bookId: 'series-2', title: 'A Thousand Li', status: 'succeeded' }
      )
    ).toBe('/series/series-2');
  });

  test('links book batch job items to /books/:id', () => {
    expect(
      getHistoryJobResultHref(
        { action: 'batch_embed', details: { kind: 'embed' } },
        { bookId: 'book-99', title: 'Dune', status: 'succeeded' }
      )
    ).toBe('/books/book-99');
  });

  test('links succeeded import items to /books/:importedBookId and skips failed imports', () => {
    expect(
      getHistoryJobResultHref(
        { action: 'batch_import', details: { kind: 'import' } },
        {
          bookId: 'inbox-item-1',
          importedBookId: 'book-imported-1',
          title: 'New Book',
          status: 'succeeded',
        }
      )
    ).toBe('/books/book-imported-1');

    expect(
      getHistoryJobResultHref(
        { action: 'batch_import', details: { kind: 'import' } },
        { bookId: 'inbox-item-2', title: 'Failed Book', status: 'failed' }
      )
    ).toBeNull();
  });

  test('returns null for inbox_scan items', () => {
    expect(
      getHistoryJobResultHref(
        { action: 'batch_inbox_scan', details: { kind: 'inbox_scan' } },
        { bookId: 'inbox-1', title: 'Inbox Folder', status: 'succeeded' }
      )
    ).toBeNull();
  });
});
