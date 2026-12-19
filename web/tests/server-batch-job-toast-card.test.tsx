import { afterAll, afterEach, beforeAll, describe, expect, it } from 'bun:test';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ServerBatchJobToastCard } from '../src/components/batch/toasts/ServerBatchJobToastCard';
import type { BatchJob } from '../src/types/api';
import { type DomTestEnvironment, setupDomEnvironment } from './helpers/dom-setup';

function makeLargeRefreshRatingsJob(total = 2463): BatchJob {
  const results: BatchJob['results'] = Array.from({ length: total }, (_, idx) => {
    const skipped = idx < 420;
    return {
      bookId: `book-${idx}`,
      title: `Book ${idx}`,
      status: skipped ? 'skipped' : 'succeeded',
      message: skipped ? 'No ASIN or ISBN' : '4.5★ (3,922) · audible',
    };
  });

  return {
    jobId: 'job-refresh-ratings',
    kind: 'refresh_ratings',
    status: 'completed',
    totalBooks: total,
    completedBooks: total,
    succeededCount: total - 420,
    skippedCount: 420,
    failedCount: 0,
    percent: 100,
    currentBookId: null,
    currentBookTitle: null,
    error: null,
    startedAt: '2026-12-14T21:14:00.000Z',
    finishedAt: '2026-12-14T21:22:50.000Z',
    results,
  };
}

describe('ServerBatchJobToastCard', () => {
  let dom: DomTestEnvironment;

  beforeAll(() => {
    dom = setupDomEnvironment();
  });

  afterEach(() => {
    cleanup();
  });

  afterAll(() => {
    dom.cleanup();
  });

  it('virtualizes large result lists so only a small window of rows is mounted', () => {
    const job = makeLargeRefreshRatingsJob(2463);
    const { container, getByRole, getByText } = render(
      <MemoryRouter>
        <ServerBatchJobToastCard
          job={job}
          nowMs={Date.parse('2026-12-14T21:23:00.000Z')}
          isAdmin={true}
          isExpanded={true}
          isCancelling={false}
          onToggleExpand={() => {}}
          onDismiss={() => {}}
        />
      </MemoryRouter>
    );

    expect(getByRole('button', { name: 'All (2463)' })).toBeTruthy();
    expect(getByRole('button', { name: 'Succeeded (2043)' })).toBeTruthy();
    expect(getByRole('button', { name: 'Skipped (420)' })).toBeTruthy();

    const initialRows = container.querySelectorAll('li');
    expect(initialRows.length).toBeGreaterThan(0);
    expect(initialRows.length).toBeLessThan(30);
    expect(getByText('Book 0')).toBeTruthy();

    // Switching to Succeeded should still stay virtualized and show the first succeeded item.
    fireEvent.click(getByRole('button', { name: 'Succeeded (2043)' }));
    const succeededRows = container.querySelectorAll('li');
    expect(succeededRows.length).toBeGreaterThan(0);
    expect(succeededRows.length).toBeLessThan(30);
    expect(getByText('Book 420')).toBeTruthy();
  });

  it('shows Retry button for failed, cancelled, and partially failed retryable jobs', () => {
    const retriedIds: string[] = [];
    const baseJob: BatchJob = {
      jobId: 'job-convert-1',
      kind: 'convert',
      status: 'failed',
      totalBooks: 1,
      completedBooks: 0,
      succeededCount: 0,
      skippedCount: 0,
      failedCount: 0,
      percent: 0,
      currentBookId: null,
      currentBookTitle: null,
      error: 'Interrupted by server restart',
      startedAt: '2026-12-17T06:31:00.000Z',
      finishedAt: '2026-12-17T06:32:00.000Z',
      results: [],
      canRetry: true,
    };

    const { getByRole, queryByRole, rerender } = render(
      <MemoryRouter>
        <ServerBatchJobToastCard
          job={baseJob}
          nowMs={0}
          isAdmin={true}
          isExpanded={false}
          isCancelling={false}
          onToggleExpand={() => {}}
          onRetryJob={(id) => retriedIds.push(id)}
          onDismiss={() => {}}
        />
      </MemoryRouter>
    );

    const retryBtn = getByRole('button', { name: 'Retry' });
    fireEvent.click(retryBtn);
    expect(retriedIds).toEqual(['job-convert-1']);

    // Completed with partial failures should also show Retry
    rerender(
      <MemoryRouter>
        <ServerBatchJobToastCard
          job={{ ...baseJob, status: 'completed', failedCount: 1, error: null }}
          nowMs={0}
          isAdmin={true}
          isExpanded={false}
          isCancelling={false}
          onToggleExpand={() => {}}
          onRetryJob={(id) => retriedIds.push(id)}
          onDismiss={() => {}}
        />
      </MemoryRouter>
    );
    expect(getByRole('button', { name: 'Retry' })).toBeTruthy();

    // Disables and updates label while retrying
    rerender(
      <MemoryRouter>
        <ServerBatchJobToastCard
          job={{ ...baseJob, status: 'cancelled' }}
          nowMs={0}
          isAdmin={true}
          isExpanded={false}
          isCancelling={false}
          isRetrying={true}
          onToggleExpand={() => {}}
          onRetryJob={(id) => retriedIds.push(id)}
          onDismiss={() => {}}
        />
      </MemoryRouter>
    );
    const retryingBtn = getByRole('button', { name: 'Retrying…' }) as HTMLButtonElement;
    expect(retryingBtn.disabled).toBe(true);

    // Hidden when canRetry is false or non-admin on global job
    rerender(
      <MemoryRouter>
        <ServerBatchJobToastCard
          job={{ ...baseJob, canRetry: false }}
          nowMs={0}
          isAdmin={true}
          isExpanded={false}
          isCancelling={false}
          onToggleExpand={() => {}}
          onRetryJob={(id) => retriedIds.push(id)}
          onDismiss={() => {}}
        />
      </MemoryRouter>
    );
    expect(queryByRole('button', { name: 'Retry' })).toBeNull();
  });

  it('combines pause/resume and cancel into a compact icon-only pill for pausable jobs', () => {
    const pausedIds: string[] = [];
    const resumedIds: string[] = [];
    const cancelledIds: string[] = [];
    let toggleCount = 0;

    const runningJob: BatchJob = {
      jobId: 'job-convert-pill',
      kind: 'convert',
      status: 'running',
      totalBooks: 18,
      completedBooks: 9,
      succeededCount: 9,
      skippedCount: 0,
      failedCount: 0,
      percent: 51,
      currentBookId: 'book-10',
      currentBookTitle: 'Nemesis Games',
      error: null,
      startedAt: '2026-12-18T15:57:00.000Z',
      finishedAt: null,
      results: [],
      canPause: true,
      canResume: true,
    };

    const { getByRole, queryByRole, rerender } = render(
      <MemoryRouter>
        <ServerBatchJobToastCard
          job={runningJob}
          nowMs={Date.parse('2026-12-18T16:00:00.000Z')}
          isAdmin={true}
          isExpanded={false}
          isCancelling={false}
          onToggleExpand={() => {
            toggleCount += 1;
          }}
          onPauseJob={(id) => pausedIds.push(id)}
          onResumeJob={(id) => resumedIds.push(id)}
          onCancelJob={(id) => cancelledIds.push(id)}
          onDismiss={() => {}}
        />
      </MemoryRouter>
    );

    const group = getByRole('group', { name: 'Merge / Convert Audio controls' });
    expect(group.textContent).toBe('');

    const pauseBtn = getByRole('button', { name: 'Pause Merge / Convert Audio' });
    const cancelBtn = getByRole('button', { name: 'Cancel Merge / Convert Audio' });
    fireEvent.click(pauseBtn);
    fireEvent.click(cancelBtn);
    expect(pausedIds).toEqual(['job-convert-pill']);
    expect(cancelledIds).toEqual(['job-convert-pill']);
    expect(toggleCount).toBe(0);

    // Pausing keeps the joined pill mounted with Pause disabled to avoid layout shift
    rerender(
      <MemoryRouter>
        <ServerBatchJobToastCard
          job={{ ...runningJob, status: 'pausing' }}
          nowMs={Date.parse('2026-12-18T16:00:00.000Z')}
          isAdmin={true}
          isExpanded={false}
          isCancelling={false}
          onToggleExpand={() => {
            toggleCount += 1;
          }}
          onPauseJob={(id) => pausedIds.push(id)}
          onResumeJob={(id) => resumedIds.push(id)}
          onCancelJob={(id) => cancelledIds.push(id)}
          onDismiss={() => {}}
        />
      </MemoryRouter>
    );
    const pausingBtn = getByRole('button', {
      name: 'Pausing Merge / Convert Audio',
    }) as HTMLButtonElement;
    expect(pausingBtn.disabled).toBe(true);
    expect(getByRole('group', { name: 'Merge / Convert Audio controls' }).textContent).toBe('');

    // Paused swaps Pause for Resume inside the same joined icon pill
    rerender(
      <MemoryRouter>
        <ServerBatchJobToastCard
          job={{ ...runningJob, status: 'paused' }}
          nowMs={Date.parse('2026-12-18T16:00:00.000Z')}
          isAdmin={true}
          isExpanded={false}
          isCancelling={false}
          onToggleExpand={() => {
            toggleCount += 1;
          }}
          onPauseJob={(id) => pausedIds.push(id)}
          onResumeJob={(id) => resumedIds.push(id)}
          onCancelJob={(id) => cancelledIds.push(id)}
          onDismiss={() => {}}
        />
      </MemoryRouter>
    );
    const resumeBtn = getByRole('button', { name: 'Resume Merge / Convert Audio' });
    fireEvent.click(resumeBtn);
    expect(resumedIds).toEqual(['job-convert-pill']);
    expect(getByRole('group', { name: 'Merge / Convert Audio controls' }).textContent).toBe('');

    // Non-pausable running jobs keep the standalone labeled Cancel button
    rerender(
      <MemoryRouter>
        <ServerBatchJobToastCard
          job={{ ...runningJob, canPause: false }}
          nowMs={Date.parse('2026-12-18T16:00:00.000Z')}
          isAdmin={true}
          isExpanded={false}
          isCancelling={false}
          onToggleExpand={() => {
            toggleCount += 1;
          }}
          onPauseJob={(id) => pausedIds.push(id)}
          onResumeJob={(id) => resumedIds.push(id)}
          onCancelJob={(id) => cancelledIds.push(id)}
          onDismiss={() => {}}
        />
      </MemoryRouter>
    );
    expect(queryByRole('group', { name: 'Merge / Convert Audio controls' })).toBeNull();
    expect(getByRole('button', { name: 'Cancel' }).textContent).toBe('Cancel');
  });

  it('preserves result list scroll position across live progress updates and new results', () => {
    const baseResults: BatchJob['results'] = Array.from({ length: 12 }, (_, idx) => ({
      bookId: `book-${idx}`,
      title: `Book ${idx}`,
      status: 'succeeded',
      message: 'M4B (Opus 48k mono) · 1.00 GB → 500.0 MB (-50%)',
    }));

    const baseJob: BatchJob = {
      jobId: 'job-convert-scroll',
      kind: 'convert',
      status: 'running',
      totalBooks: 20,
      completedBooks: 12,
      succeededCount: 12,
      skippedCount: 0,
      failedCount: 0,
      percent: 60,
      currentBookId: 'book-12',
      currentBookTitle: 'Gateway',
      error: null,
      startedAt: '2026-12-18T15:44:00.000Z',
      finishedAt: null,
      results: baseResults,
    };

    const { container, rerender } = render(
      <MemoryRouter>
        <ServerBatchJobToastCard
          job={baseJob}
          nowMs={Date.parse('2026-12-18T15:55:00.000Z')}
          isAdmin={true}
          isExpanded={true}
          isCancelling={false}
          onToggleExpand={() => {}}
          onDismiss={() => {}}
        />
      </MemoryRouter>
    );

    const scrollContainer = container.querySelector('.overflow-y-auto') as HTMLDivElement | null;
    expect(scrollContainer).not.toBeNull();
    scrollContainer!.scrollTop = 140;

    // Simulate a live progress tick with a fresh results array reference (same items)
    rerender(
      <MemoryRouter>
        <ServerBatchJobToastCard
          job={{
            ...baseJob,
            percent: 62,
            results: [...baseResults],
          }}
          nowMs={Date.parse('2026-12-18T15:55:01.000Z')}
          isAdmin={true}
          isExpanded={true}
          isCancelling={false}
          onToggleExpand={() => {}}
          onDismiss={() => {}}
        />
      </MemoryRouter>
    );
    expect(scrollContainer!.scrollTop).toBe(140);

    // Simulate another book completing and being appended to results
    rerender(
      <MemoryRouter>
        <ServerBatchJobToastCard
          job={{
            ...baseJob,
            completedBooks: 13,
            succeededCount: 13,
            percent: 65,
            results: [
              ...baseResults,
              {
                bookId: 'book-12',
                title: 'Gateway',
                status: 'succeeded',
                message: 'M4B (Opus 48k mono) · 1.03 GB → 480.0 MB (-53%)',
              },
            ],
          }}
          nowMs={Date.parse('2026-12-18T15:55:10.000Z')}
          isAdmin={true}
          isExpanded={true}
          isCancelling={false}
          onToggleExpand={() => {}}
          onDismiss={() => {}}
        />
      </MemoryRouter>
    );
    expect(scrollContainer!.scrollTop).toBe(140);
  });

  it('preserves scroll position on live updates for virtualized lists and resets only on filter change', () => {
    const job = {
      ...makeLargeRefreshRatingsJob(500),
      status: 'running' as const,
      finishedAt: null,
      percent: 50,
    };

    const { container, getByRole, rerender } = render(
      <MemoryRouter>
        <ServerBatchJobToastCard
          job={job}
          nowMs={Date.parse('2026-12-14T21:20:00.000Z')}
          isAdmin={true}
          isExpanded={true}
          isCancelling={false}
          onToggleExpand={() => {}}
          onDismiss={() => {}}
        />
      </MemoryRouter>
    );

    const scrollContainer = container.querySelector('.overflow-y-auto') as HTMLDivElement | null;
    expect(scrollContainer).not.toBeNull();
    scrollContainer!.scrollTop = 1200;
    fireEvent.scroll(scrollContainer!);

    // Live progress tick with new results reference and an appended item keeps scrollTop intact
    rerender(
      <MemoryRouter>
        <ServerBatchJobToastCard
          job={{
            ...job,
            percent: 52,
            results: [
              ...job.results,
              {
                bookId: 'book-500',
                title: 'Book 500',
                status: 'succeeded',
                message: '4.6★ (512) · audible',
              },
            ],
          }}
          nowMs={Date.parse('2026-12-14T21:20:01.000Z')}
          isAdmin={true}
          isExpanded={true}
          isCancelling={false}
          onToggleExpand={() => {}}
          onDismiss={() => {}}
        />
      </MemoryRouter>
    );
    expect(scrollContainer!.scrollTop).toBe(1200);

    // Switching the active filter tab resets scrollTop back to 0
    fireEvent.click(getByRole('button', { name: 'Skipped (420)' }));
    expect(scrollContainer!.scrollTop).toBe(0);
  });

  it('allows multiple result rows to stay expanded simultaneously with structured details and link navigation', () => {
    let navigatedCount = 0;
    const job: BatchJob = {
      jobId: 'job-convert-expand',
      kind: 'convert',
      status: 'completed',
      totalBooks: 2,
      completedBooks: 2,
      succeededCount: 2,
      skippedCount: 0,
      failedCount: 0,
      percent: 100,
      currentBookId: null,
      currentBookTitle: null,
      error: null,
      startedAt: '2026-12-18T15:50:00.000Z',
      finishedAt: '2026-12-18T15:59:21.000Z',
      results: [
        {
          bookId: 'book-a',
          title: 'Alien Arcana',
          status: 'succeeded',
          message: 'M4B (Opus 48k mono) · 243.2 MB → 237.1 MB (-3%)',
          details: [
            { label: 'Profile', value: 'M4B · Opus 48k mono' },
            { label: 'Size change', value: '-6.1 MB (-3%)', mono: true, tone: 'positive' },
            {
              label: 'Output',
              value: 'Author/Alien Arcana.m4b',
              mono: true,
              fullWidth: true,
            },
          ],
        },
        {
          bookId: 'book-b',
          title: "Starship's Mage",
          status: 'succeeded',
          message: 'M4B (Opus 48k mono) · 241.1 MB → 226.8 MB (-6%)',
          details: [
            { label: 'Profile', value: 'M4B · Opus 48k mono' },
            { label: 'Size change', value: '-14.3 MB (-6%)', mono: true, tone: 'positive' },
          ],
        },
      ],
    };

    const { getByRole, getByText, getAllByRole } = render(
      <MemoryRouter>
        <ServerBatchJobToastCard
          job={job}
          nowMs={0}
          isAdmin={true}
          isExpanded={true}
          isCancelling={false}
          onToggleExpand={() => {}}
          onDismiss={() => {}}
          onNavigate={() => {
            navigatedCount += 1;
          }}
        />
      </MemoryRouter>
    );

    const firstToggle = getByRole('button', { name: /Alien Arcana/i });
    const secondToggle = getByRole('button', { name: /Starship's Mage/i });
    expect(firstToggle.getAttribute('aria-expanded')).toBe('false');
    expect(secondToggle.getAttribute('aria-expanded')).toBe('false');

    // Expand both rows simultaneously
    fireEvent.click(firstToggle);
    fireEvent.click(secondToggle);
    expect(firstToggle.getAttribute('aria-expanded')).toBe('true');
    expect(secondToggle.getAttribute('aria-expanded')).toBe('true');

    expect(getByText('-6.1 MB (-3%)')).toBeTruthy();
    expect(getByText('Author/Alien Arcana.m4b')).toBeTruthy();
    expect(getByText('-14.3 MB (-6%)')).toBeTruthy();

    const links = getAllByRole('link', { name: 'View Book' });
    expect(links).toHaveLength(2);
    expect(links[0]!.getAttribute('href')).toBe('/books/book-a');
    fireEvent.click(links[0]!);
    expect(navigatedCount).toBe(1);
  });

  it('omits detail links for non-navigable job kinds when expanded', () => {
    for (const kind of ['backup', 'backup_restore', 'batch_delete'] as const) {
      const job: BatchJob = {
        jobId: `job-${kind}`,
        kind,
        status: 'completed',
        totalBooks: 1,
        completedBooks: 1,
        succeededCount: 1,
        skippedCount: 0,
        failedCount: 0,
        percent: 100,
        currentBookId: null,
        currentBookTitle: null,
        error: null,
        startedAt: '2026-12-18T15:50:00.000Z',
        finishedAt: '2026-12-18T15:51:00.000Z',
        results: [
          {
            bookId: 'archive-1.tar.gz',
            title: 'archive-1.tar.gz',
            status: 'succeeded',
            message: 'Completed successfully',
            details: [{ label: 'Archive size', value: '12.4 MB', mono: true }],
          },
        ],
      };

      const { getByRole, queryByRole, getByText } = render(
        <MemoryRouter>
          <ServerBatchJobToastCard
            job={job}
            nowMs={0}
            isAdmin={true}
            isExpanded={true}
            isCancelling={false}
            onToggleExpand={() => {}}
            onDismiss={() => {}}
          />
        </MemoryRouter>
      );

      fireEvent.click(getByRole('button', { name: /archive-1\.tar\.gz/i }));
      expect(getByText('12.4 MB')).toBeTruthy();
      expect(queryByRole('link')).toBeNull();
      cleanup();
    }
  });

  it('keeps multiple expanded rows open across live updates in virtualized lists without resetting scroll', () => {
    const job = {
      ...makeLargeRefreshRatingsJob(120),
      status: 'running' as const,
      finishedAt: null,
      percent: 50,
    };

    const { container, getByRole, rerender } = render(
      <MemoryRouter>
        <ServerBatchJobToastCard
          job={job}
          nowMs={Date.parse('2026-12-14T21:20:00.000Z')}
          isAdmin={true}
          isExpanded={true}
          isCancelling={false}
          onToggleExpand={() => {}}
          onDismiss={() => {}}
        />
      </MemoryRouter>
    );

    const row0 = getByRole('button', { name: /Book 0/i });
    const row1 = getByRole('button', { name: /Book 1\b/i });
    fireEvent.click(row0);
    fireEvent.click(row1);
    expect(row0.getAttribute('aria-expanded')).toBe('true');
    expect(row1.getAttribute('aria-expanded')).toBe('true');

    const scrollContainer = container.querySelector('.overflow-y-auto') as HTMLDivElement;
    scrollContainer.scrollTop = 24;

    rerender(
      <MemoryRouter>
        <ServerBatchJobToastCard
          job={{
            ...job,
            percent: 55,
            results: [
              ...job.results,
              {
                bookId: 'book-120',
                title: 'Book 120',
                status: 'succeeded',
                message: '4.8★ (120) · audible',
              },
            ],
          }}
          nowMs={Date.parse('2026-12-14T21:20:05.000Z')}
          isAdmin={true}
          isExpanded={true}
          isCancelling={false}
          onToggleExpand={() => {}}
          onDismiss={() => {}}
        />
      </MemoryRouter>
    );

    expect(getByRole('button', { name: /Book 0/i }).getAttribute('aria-expanded')).toBe('true');
    expect(getByRole('button', { name: /Book 1\b/i }).getAttribute('aria-expanded')).toBe('true');
    expect(scrollContainer.scrollTop).toBe(24);
    expect(container.querySelectorAll('li').length).toBeLessThan(30);
  });
});
