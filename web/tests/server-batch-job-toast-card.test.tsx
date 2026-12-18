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
          mode="tray"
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
});
