import { describe, expect, it } from 'bun:test';
import {
  formatHistoryChangeDisplay,
  formatHistoryFieldValue,
  getHistoryFieldLabel,
  getHistorySourceBadge,
} from '../src/lib/book-history-format';

describe('book-history-format', () => {
  it('maps internal field keys to readable labels', () => {
    expect(getHistoryFieldLabel('seriesIndex')).toBe('Series #');
    expect(getHistoryFieldLabel('publishedYear')).toBe('Year');
    expect(getHistoryFieldLabel('coverHash')).toBe('Cover');
    expect(getHistoryFieldLabel('scanReasons')).toBe('What Changed');
    expect(getHistoryFieldLabel('embeddedItems')).toBe('Embedded Content');
    expect(getHistoryFieldLabel('unknownField')).toBe('unknownField');
  });

  it('derives clear source badges without duplicating action labels', () => {
    expect(
      getHistorySourceBadge({ action: 'scan_update', source: 'scanner', scanRunId: 'run-1' })
    ).toBe('Library Scan');
    expect(
      getHistorySourceBadge({ action: 'scan_update', source: 'scanner', scanRunId: null })
    ).toBe('Single-Book Rescan');
    expect(getHistorySourceBadge({ action: 'match', source: 'audible', scanRunId: null })).toBe(
      'Audible'
    );
    expect(
      getHistorySourceBadge({ action: 'batch_edit', source: 'batch', scanRunId: null })
    ).toBeNull();
    expect(getHistorySourceBadge({ action: 'edit', source: 'manual', scanRunId: null })).toBeNull();
  });

  it('formats coverHash, missingAt, durationSec, trackCount, matchedSource, and organizePathPinned cleanly', () => {
    expect(
      formatHistoryChangeDisplay({
        field: 'coverHash',
        before: null,
        after: 'a8f3c91b2e4d',
        revertible: false,
      })
    ).toEqual({ kind: 'diff', before: 'No cover', after: 'Cover added' });

    expect(
      formatHistoryChangeDisplay({
        field: 'coverHash',
        before: 'oldhash123',
        after: 'newhash456',
        revertible: false,
      })
    ).toEqual({ kind: 'diff', before: 'Previous cover', after: 'New cover' });

    expect(
      formatHistoryChangeDisplay({
        field: 'coverHash',
        before: 'oldhash123',
        after: null,
        revertible: false,
      })
    ).toEqual({ kind: 'diff', before: 'Has cover', after: 'Removed' });

    const missingDisplay = formatHistoryChangeDisplay({
      field: 'missingAt',
      before: null,
      after: '2026-12-01T10:00:00.000Z',
      revertible: false,
    });
    expect(missingDisplay.kind).toBe('diff');
    if (missingDisplay.kind === 'diff') {
      expect(missingDisplay.before).toBe('Available');
      expect(missingDisplay.after).toContain('Missing');
    }

    expect(
      formatHistoryChangeDisplay({
        field: 'organizePathPinned',
        before: false,
        after: true,
        revertible: true,
      })
    ).toEqual({ kind: 'diff', before: 'Unpinned', after: 'Pinned' });

    expect(formatHistoryFieldValue('durationSec', 3660)).toBe('1h 1m');
    expect(formatHistoryFieldValue('trackCount', 1)).toBe('1 track');
    expect(formatHistoryFieldValue('trackCount', 8)).toBe('8 tracks');
    expect(formatHistoryFieldValue('matchedSource', 'audible')).toBe('Audible');
  });

  it('renders informational and single-sided fields without strikethrough diffs', () => {
    expect(
      formatHistoryChangeDisplay({
        field: 'scanReasons',
        before: null,
        after: ['2 audio files modified', 'Cover refreshed'],
        revertible: false,
      })
    ).toEqual({
      kind: 'detail',
      value: '2 audio files modified, Cover refreshed',
      tone: 'neutral',
    });

    expect(
      formatHistoryChangeDisplay({
        field: 'deletedFile',
        before: 'Author/Book/notes.txt',
        after: null,
        revertible: false,
      })
    ).toEqual({
      kind: 'detail',
      value: 'Author/Book/notes.txt',
      tone: 'removed',
    });

    expect(
      formatHistoryChangeDisplay({
        field: 'trackCount',
        before: null,
        after: 8,
        revertible: false,
      })
    ).toEqual({
      kind: 'detail',
      value: '8 tracks',
      tone: 'added',
    });
  });
});
