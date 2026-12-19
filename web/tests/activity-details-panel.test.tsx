import { describe, expect, it } from 'bun:test';
import { cleanup, fireEvent, render as renderDom } from '@testing-library/react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { ActivityDetailsPanel } from '../src/components/history/ActivityDetailsPanel';
import type { ActivityLogEntry } from '../src/lib/api/activity';
import { setupDomEnvironment } from './helpers/dom-setup';

function render(entry: ActivityLogEntry): string {
  return renderToStaticMarkup(
    <MemoryRouter>
      <ActivityDetailsPanel entry={entry} />
    </MemoryRouter>
  );
}

describe('ActivityDetailsPanel', () => {
  it('renders rich job details with stats, filter controls, and truncation note', () => {
    const html = render({
      id: 'job-1',
      category: 'job',
      action: 'batch_embed',
      status: 'completed',
      summary: 'Batch embed completed: 3/4 succeeded, 1 failed',
      actorUserId: 'u-1',
      actorUsername: 'admin',
      targetType: 'job',
      targetId: 'job-12345678',
      targetLabel: 'embed',
      createdAt: '2026-12-07T14:00:00.000Z',
      details: {
        jobId: 'job-12345678',
        kind: 'embed',
        stage: 'Finalizing',
        totalBooks: 4,
        completedBooks: 4,
        succeededBooks: 3,
        failedBooks: 1,
        skippedBooks: 0,
        transferredBytes: 10 * 1024 * 1024,
        totalBytes: 10 * 1024 * 1024,
        bytesPerSec: 2 * 1024 * 1024,
        durationMs: 5000,
        totalResults: 120,
        resultsTruncated: true,
        results: [
          { bookId: 'b-1', title: 'Dune', status: 'succeeded' },
          { bookId: 'b-2', title: 'Hyperion', status: 'failed', message: 'Disk full' },
          { bookId: 'b-3', title: 'Foundation', status: 'succeeded' },
          { bookId: 'b-4', title: 'Neuromancer', status: 'succeeded' },
        ],
      },
    });

    expect(html).toContain('Job Summary');
    expect(html).toContain('Finalizing');
    expect(html).toContain('Showing first 4 of 120 items');
    expect(html).toContain('All (4)');
    expect(html).toContain('succeeded (3)');
    expect(html).toContain('failed (1)');
    expect(html).toContain('job-results-search-job-1');
    expect(html).toContain('Disk full');
  });

  it('renders playback milestone with progress bar, chapter, and sleep timer info', () => {
    const html = render({
      id: 'play-1',
      category: 'playback',
      action: 'sleep_timer_shake_reset',
      status: 'completed',
      summary: 'Sleep timer reset by shake on "Dune"',
      actorUserId: 'u-1',
      actorUsername: 'alice',
      targetType: 'book',
      targetId: 'book-1',
      targetLabel: 'Dune',
      createdAt: '2026-12-07T14:00:00.000Z',
      details: {
        author: 'Frank Herbert',
        chapterTitle: 'Chapter 3',
        overallPositionSec: 3600,
        durationSec: 7200,
        percentComplete: 50,
        sleepTimerLabel: '30 min',
        remainingSecBeforeReset: 120,
        device: 'android',
      },
    });

    expect(html).toContain('Playback Details');
    expect(html).toContain('Chapter 3');
    expect(html).toContain('1:00:00 / 2:00:00');
    expect(html).toContain('50%');
    expect(html).toContain('30 min');
    expect(html).toContain('2:00');
    expect(html).toContain('android');
  });

  it('renders backup breakdown, auth details, formatted book diffs, and additional unknown details', () => {
    const backupHtml = render({
      id: 'adm-1',
      category: 'admin',
      action: 'backup.create',
      status: 'completed',
      summary: 'Created manual backup',
      actorUserId: 'u-1',
      actorUsername: 'admin',
      targetType: 'backup',
      targetId: 'backup.tar.gz',
      targetLabel: 'backup.tar.gz',
      createdAt: '2026-12-07T14:00:00.000Z',
      details: {
        filename: 'backup.tar.gz',
        trigger: 'manual',
        includeCovers: true,
        coverCount: 42,
        dbSizeBytes: 2 * 1024 * 1024,
        coversSizeBytes: 8 * 1024 * 1024,
        prunedCount: 1,
        durationMs: 1200,
        customExtraMetric: 99,
      },
    });

    expect(backupHtml).toContain('Backup Details');
    expect(backupHtml).toContain('Included (42)');
    expect(backupHtml).toContain('Pruned Old Backups:');
    expect(backupHtml).toContain('Additional Details');
    expect(backupHtml).toContain('Custom Extra Metric:');
    expect(backupHtml).toContain('99');

    const authHtml = render({
      id: 'auth-1',
      category: 'auth',
      action: 'sso_login_denied',
      status: 'failed',
      summary: 'SSO sign-in denied',
      actorUserId: null,
      actorUsername: null,
      targetType: null,
      targetId: null,
      targetLabel: null,
      createdAt: '2026-12-07T14:00:00.000Z',
      details: {
        providerName: 'Pocket ID',
        providerSlug: 'pocket-id',
        client: 'web',
        email: 'user@example.com',
        reason: 'group_not_allowed',
        ip: '198.51.100.7',
        userAgent: 'Firefox/130',
      },
    });

    expect(authHtml).toContain('Authentication Details');
    expect(authHtml).toContain('Pocket ID (pocket-id)');
    expect(authHtml).toContain('user@example.com');
    expect(authHtml).toContain('group_not_allowed');
    expect(authHtml).toContain('198.51.100.7');
    expect(authHtml).toContain('Firefox/130');

    const bookHtml = render({
      id: 'book-1',
      category: 'book',
      action: 'match',
      status: 'completed',
      summary: 'Dune: Matched with Audible',
      actorUserId: 'u-1',
      actorUsername: 'admin',
      targetType: 'book',
      targetId: 'b-1',
      targetLabel: 'Dune',
      createdAt: '2026-12-07T14:00:00.000Z',
      details: {
        source: 'audible',
        author: 'Frank Herbert',
        changes: [{ field: 'publishedYear', before: 1964, after: 1965, revertible: true }],
      },
    });

    expect(bookHtml).toContain('Audible');
    expect(bookHtml).toContain('Frank Herbert');
    expect(bookHtml).toContain('Year:');
    expect(bookHtml).toContain('1964');
    expect(bookHtml).toContain('1965');
  });

  it('expands multiple job items to show structured details and searches inside details values', () => {
    const dom = setupDomEnvironment();
    try {
      const entry: ActivityLogEntry = {
        id: 'job-expand-1',
        category: 'job',
        action: 'batch_convert',
        status: 'completed',
        summary: 'Batch convert completed: 2/2 succeeded',
        actorUserId: 'u-1',
        actorUsername: 'admin',
        targetType: 'job',
        targetId: 'job-convert-1',
        targetLabel: 'convert',
        createdAt: '2026-12-19T10:00:00.000Z',
        details: {
          jobId: 'job-convert-1',
          kind: 'convert',
          totalBooks: 4,
          completedBooks: 4,
          succeededBooks: 4,
          failedBooks: 0,
          skippedBooks: 0,
          results: [
            {
              bookId: 'b-1',
              title: 'Alien Arcana',
              status: 'succeeded',
              message: 'M4B (Opus 48k mono) · 243.2 MB → 237.1 MB (-3%)',
              details: [
                { label: 'Profile', value: 'M4B · Opus 48k mono' },
                { label: 'Output', value: 'Archive/Alien Arcana.m4b', mono: true, fullWidth: true },
              ],
            },
            {
              bookId: 'b-2',
              title: 'Hyperion',
              status: 'succeeded',
              message: 'M4B (AAC 64k) · 500.0 MB → 310.0 MB (-38%)',
              details: [{ label: 'Profile', value: 'M4B · AAC 64k' }],
            },
            {
              bookId: 'b-3',
              title: 'Dune',
              status: 'succeeded',
              message: 'M4B (Opus 48k mono) · 600.0 MB → 300.0 MB (-50%)',
            },
            {
              bookId: 'b-4',
              title: 'Foundation',
              status: 'succeeded',
              message: 'M4B (Opus 48k mono) · 400.0 MB → 200.0 MB (-50%)',
            },
          ],
        },
      };

      const { getByRole, getByText, queryByRole, getAllByRole, getByPlaceholderText } = renderDom(
        <MemoryRouter>
          <ActivityDetailsPanel entry={entry} />
        </MemoryRouter>
      );

      const first = getByRole('button', { name: /Alien Arcana/i });
      const second = getByRole('button', { name: /Hyperion/i });
      fireEvent.click(first);
      fireEvent.click(second);

      expect(first.getAttribute('aria-expanded')).toBe('true');
      expect(second.getAttribute('aria-expanded')).toBe('true');
      expect(getByText('Archive/Alien Arcana.m4b')).toBeTruthy();
      expect(getByText('M4B · AAC 64k')).toBeTruthy();

      const links = getAllByRole('link', { name: 'View Book' });
      expect(links).toHaveLength(2);
      expect(links[0]!.getAttribute('href')).toBe('/books/b-1');

      // Searching by detail value matches Alien Arcana and filters out Hyperion
      const searchInput = getByPlaceholderText('Filter items or messages...');
      fireEvent.change(searchInput, { target: { value: 'Archive/Alien' } });
      expect(getByRole('button', { name: /Alien Arcana/i }).getAttribute('aria-expanded')).toBe(
        'true'
      );
      expect(queryByRole('button', { name: /Hyperion/i })).toBeNull();
    } finally {
      cleanup();
      dom.cleanup();
    }
  });
});
