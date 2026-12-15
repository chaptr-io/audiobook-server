import { afterAll, afterEach, beforeAll, describe, expect, it } from 'bun:test';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { Window } from 'happy-dom';
import { MemoryRouter } from 'react-router-dom';
import { ServerBatchJobToastCard } from '../src/components/batch/toasts/ServerBatchJobToastCard';
import type { BatchJob } from '../src/types/api';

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
  let happyWindow: Window;

  beforeAll(() => {
    happyWindow = new Window();
    Object.assign(globalThis, {
      window: happyWindow,
      document: happyWindow.document,
      HTMLElement: happyWindow.HTMLElement,
      Node: happyWindow.Node,
      navigator: happyWindow.navigator,
    });
  });

  afterEach(() => {
    cleanup();
  });

  afterAll(() => {
    happyWindow.close();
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
});
