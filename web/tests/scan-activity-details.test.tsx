import { describe, expect, it } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import {
  ScanActivityDetails,
  ScanChangedBooksList,
} from '../src/components/history/ScanActivityDetails';
import type { ActivityLogEntry } from '../src/lib/api/activity';
import type { ScanChangedBook } from '../src/types/api';

function render(node: React.ReactNode): string {
  return renderToStaticMarkup(<MemoryRouter>{node}</MemoryRouter>);
}

describe('ScanActivityDetails', () => {
  it('renders enriched scan telemetry, timing breakdown, stats grid, per-library table, and reasons', () => {
    const entry: ActivityLogEntry = {
      id: 'act-1',
      category: 'scan',
      action: 'scan_completed',
      status: 'completed',
      summary: 'Library scan completed (All Libraries): +2 added, 5 updated, 1 missing',
      actorUserId: 'u-1',
      actorUsername: 'admin',
      targetType: 'scan',
      targetId: 'run-abcdef12',
      targetLabel: 'All Libraries',
      createdAt: '2026-12-07T13:35:34.000Z',
      details: {
        runId: 'run-abcdef12',
        libraryName: 'All Libraries',
        triggerSource: 'scheduled',
        force: true,
        concurrency: 4,
        startedAt: '2026-12-07T13:35:29.000Z',
        finishedAt: '2026-12-07T13:35:34.000Z',
        durationMs: 5000,
        discoveryMs: 800,
        scanningMs: 3900,
        discoveredDirs: 145,
        discoveredFiles: 430,
        processedBooks: 120,
        totalBooks: 120,
        booksAdded: 2,
        booksUpdated: 5,
        booksUnchanged: 113,
        booksRestored: 1,
        booksMissing: 1,
        tracksScanned: 30,
        tracksSkipped: 400,
        tracksMoved: 3,
        tracksMissing: 2,
        coversRefreshed: 4,
        chaptersUpdated: 2,
        sidecarsRead: 10,
        reasonCounts: {
          'Cover refreshed': 4,
          'Metadata updated (title)': 3,
        },
        librariesScanned: [
          {
            libraryId: 'lib-1',
            libraryName: 'Sci-Fi',
            totalBooks: 80,
            processedBooks: 80,
            booksAdded: 2,
            booksUpdated: 3,
            booksUnchanged: 75,
            booksMissing: 0,
            tracksScanned: 20,
            tracksSkipped: 260,
            tracksMoved: 3,
            durationMs: 3100,
          },
          {
            libraryId: 'lib-2',
            libraryName: 'Fantasy',
            totalBooks: 40,
            processedBooks: 40,
            booksAdded: 0,
            booksUpdated: 2,
            booksUnchanged: 38,
            booksMissing: 1,
            tracksScanned: 10,
            tracksSkipped: 140,
            tracksMoved: 0,
            durationMs: 1900,
          },
        ],
      },
    };

    const html = render(<ScanActivityDetails entry={entry} />);

    expect(html).toContain('scan_completed');
    expect(html).toContain('scheduled (admin)');
    expect(html).toContain('Forced full rescan');
    expect(html).toContain('Discovery:');
    expect(html).toContain('800ms');
    expect(html).toContain('Scanning:');
    expect(html).toContain('3.9s');
    expect(html).toContain('Finalizing:');
    expect(html).toContain('300ms');
    expect(html).toContain('Unchanged:');
    expect(html).toContain('113');
    expect(html).toContain('Restored:');
    expect(html).toContain('Probed:');
    expect(html).toContain('Skipped:');
    expect(html).toContain('400');
    expect(html).toContain('Folders:');
    expect(html).toContain('145');
    expect(html).toContain('Covers:');
    expect(html).toContain('Libraries Scanned (2)');
    expect(html).toContain('Sci-Fi');
    expect(html).toContain('Fantasy');
    expect(html).toContain('Update Reasons');
    expect(html).toContain('Cover refreshed');
  });

  it('gracefully renders legacy scan entries with partial details', () => {
    const legacyEntry: ActivityLogEntry = {
      id: 'act-legacy',
      category: 'scan',
      action: 'scan_completed',
      status: 'completed',
      summary: 'Library scan completed (scifi): +0 added, 2 updated, 0 missing',
      actorUserId: null,
      actorUsername: null,
      targetType: 'library',
      targetId: 'lib-1',
      targetLabel: 'scifi',
      createdAt: '2026-12-07T13:35:34.000Z',
      details: {
        libraryName: 'scifi',
        processedBooks: 50,
        totalBooks: 50,
        booksAdded: 0,
        booksUpdated: 2,
        booksMissing: 0,
        tracksScanned: 4,
        tracksSkipped: 100,
        tracksMoved: 0,
        durationMs: 4300,
        changedBooks: [
          { bookId: 'b-1', title: 'Absolution Gap', action: 'updated' },
          { bookId: 'b-2', title: 'Chasm City', action: 'updated' },
        ],
      },
    };

    const html = render(<ScanActivityDetails entry={legacyEntry} />);

    expect(html).toContain('4.3s');
    expect(html).toContain('Unchanged:');
    expect(html).toContain('48');
    expect(html).toContain('Absolution Gap');
    expect(html).toContain('Chasm City');
  });
});

describe('ScanChangedBooksList', () => {
  it('renders authors, reasons, field diffs, action filter pills, and search input', () => {
    const items: ScanChangedBook[] = [
      {
        bookId: 'b-1',
        libraryId: 'lib-1',
        title: 'Absolution Gap',
        author: 'Alastair Reynolds',
        action: 'updated',
        reasons: ['Metadata updated (title)', 'Cover refreshed'],
        changes: [
          { field: 'title', before: 'Absolution', after: 'Absolution Gap', revertible: true },
          {
            field: 'scanReasons',
            before: null,
            after: ['Cover refreshed'],
            revertible: false,
          },
        ],
      },
      {
        bookId: 'b-2',
        libraryId: 'lib-1',
        title: 'Dune',
        author: 'Frank Herbert',
        action: 'added',
        reasons: [],
      },
      {
        bookId: 'b-3',
        libraryId: 'lib-1',
        title: 'Hyperion',
        author: 'Dan Simmons',
        action: 'missing',
        reasons: [],
      },
      {
        bookId: 'b-4',
        libraryId: 'lib-1',
        title: 'Foundation',
        author: 'Isaac Asimov',
        action: 'updated',
        reasons: ['Restored'],
      },
    ];

    const html = render(<ScanChangedBooksList items={items} idPrefix="test-run" />);

    expect(html).toContain('Scan Changes (4)');
    expect(html).toContain('All (4)');
    expect(html).toContain('added (1)');
    expect(html).toContain('updated (2)');
    expect(html).toContain('missing (1)');
    expect(html).toContain('test-run-scan-changes-search');
    expect(html).toContain('by Alastair Reynolds');
    expect(html).toContain('Metadata updated (title)');
    expect(html).toContain('Cover refreshed');
    expect(html).toContain('Title:');
    expect(html).toContain('Absolution');
    expect(html).toContain('Absolution Gap');
    // scanReasons field diff is omitted because reasons badges already show it
    expect(html).not.toContain('What Changed:');
  });
});
