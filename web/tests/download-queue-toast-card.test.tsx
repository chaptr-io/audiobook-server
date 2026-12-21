import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test';
import { cleanup, fireEvent, render, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { DownloadQueueToastCard } from '../src/components/batch/toasts/DownloadQueueToastCard';
import type { DownloadToastSummary } from '../src/lib/download-toast';
import { type DomTestEnvironment, setupDomEnvironment } from './helpers/dom-setup';

let dom: DomTestEnvironment;

beforeEach(() => {
  dom = setupDomEnvironment();
});

afterEach(() => {
  cleanup();
  dom.cleanup();
});

function makeItem(
  overrides: Partial<DownloadToastSummary['items'][number]> = {}
): DownloadToastSummary['items'][number] {
  return {
    bookId: 'book-1',
    title: 'Dune',
    author: 'Frank Herbert',
    coverUrl: null,
    durationSec: 3600,
    status: 'downloading',
    bytesDownloaded: 5_000_000,
    totalBytes: 10_000_000,
    percent: 50,
    error: null,
    ...overrides,
  };
}

function makeSummary(overrides: Partial<DownloadToastSummary> = {}): DownloadToastSummary {
  const items = overrides.items ?? [makeItem()];
  const activeItems =
    overrides.activeItems ??
    items.filter(
      (i) => i.status === 'queued' || i.status === 'downloading' || i.status === 'saving'
    );
  const completedItems = overrides.completedItems ?? items.filter((i) => i.status === 'downloaded');
  const failedItems = overrides.failedItems ?? items.filter((i) => i.status === 'failed');
  return {
    items,
    activeItems,
    completedItems,
    failedItems,
    totalCount: items.length,
    completedCount: completedItems.length,
    failedCount: failedItems.length,
    activeCount: activeItems.length,
    isRunning: activeItems.length > 0,
    hasFailures: failedItems.length > 0,
    bytesDownloaded: 5_000_000,
    totalBytes: 10_000_000,
    percent: 50,
    currentItem: activeItems[0] ?? null,
    startedAtMs: Date.now() - 5_000,
    bytesPerSec: 1_000_000,
    ...overrides,
  };
}

describe('DownloadQueueToastCard', () => {
  it('renders single-book running state and triggers cancel-all & toggle-expand', () => {
    const onToggleExpand = mock(() => {});
    const onCancelAllDownloads = mock(() => {});

    const { container } = render(
      <MemoryRouter>
        <DownloadQueueToastCard
          downloadSummary={makeSummary()}
          isExpanded={false}
          onToggleExpand={onToggleExpand}
          onCollapse={mock(() => {})}
          onCancelAllDownloads={onCancelAllDownloads}
        />
      </MemoryRouter>
    );

    const scope = within(container);
    expect(scope.getByText('Downloading Offline')).toBeTruthy();
    expect(scope.getByText(/Dune/)).toBeTruthy();

    const cancelBtn = scope.getByTitle('Cancel all offline downloads');
    fireEvent.click(cancelBtn);
    expect(onCancelAllDownloads).toHaveBeenCalledTimes(1);
    expect(onToggleExpand).toHaveBeenCalledTimes(0);

    const expandBtn = scope.getByTitle('Show download diagnostics & list');
    fireEvent.click(expandBtn);
    expect(onToggleExpand).toHaveBeenCalledTimes(1);
  });

  it('renders saving subtitle when current item status is saving', () => {
    const savingItem = makeItem({
      title: 'Project Hail Mary',
      status: 'saving',
      bytesDownloaded: 10_000_000,
      totalBytes: 10_000_000,
      percent: 99,
    });
    const { container } = render(
      <MemoryRouter>
        <DownloadQueueToastCard
          downloadSummary={makeSummary({
            items: [savingItem],
            currentItem: savingItem,
            percent: 99,
          })}
          isExpanded={false}
          onToggleExpand={mock(() => {})}
          onCollapse={mock(() => {})}
        />
      </MemoryRouter>
    );

    expect(within(container).getByText('Project Hail Mary · Saving to device…')).toBeTruthy();
  });

  it('renders completed state and invokes dismiss + collapse', () => {
    const onDismissDownloads = mock(() => {});
    const onCollapse = mock(() => {});
    const doneItem = makeItem({
      title: 'The Hobbit',
      status: 'downloaded',
      bytesDownloaded: 8_000_000,
      totalBytes: 8_000_000,
      percent: 100,
    });

    const { container } = render(
      <MemoryRouter>
        <DownloadQueueToastCard
          downloadSummary={makeSummary({
            items: [doneItem],
            percent: 100,
          })}
          isExpanded={true}
          onToggleExpand={mock(() => {})}
          onCollapse={onCollapse}
          onDismissDownloads={onDismissDownloads}
        />
      </MemoryRouter>
    );

    const scope = within(container);
    expect(scope.getByText('Downloaded for Offline')).toBeTruthy();

    const dismissBtn = scope.getByTitle('Dismiss');
    fireEvent.click(dismissBtn);
    expect(onDismissDownloads).toHaveBeenCalledTimes(1);
    expect(onCollapse).toHaveBeenCalledTimes(1);
  });

  it('renders expanded multi-book partial-failure view with category filters, cancel, and retry', () => {
    const onCancelDownload = mock(() => {});
    const onRetryDownload = mock(() => {});

    const items = [
      makeItem({
        bookId: 'b-done',
        title: 'Book Done',
        status: 'downloaded',
        bytesDownloaded: 10_000,
        totalBytes: 10_000,
        percent: 100,
      }),
      makeItem({
        bookId: 'b-fail',
        title: 'Book Failed',
        status: 'failed',
        bytesDownloaded: 2_000,
        totalBytes: 10_000,
        percent: 20,
        error: 'Network timeout',
      }),
      makeItem({
        bookId: 'b-active',
        title: 'Book Active',
        status: 'downloading',
        bytesDownloaded: 4_000,
        totalBytes: 10_000,
        percent: 40,
      }),
    ];

    const { container } = render(
      <MemoryRouter>
        <DownloadQueueToastCard
          downloadSummary={makeSummary({
            items,
            isRunning: false,
            currentItem: null,
          })}
          isExpanded={true}
          onToggleExpand={mock(() => {})}
          onCollapse={mock(() => {})}
          onCancelDownload={onCancelDownload}
          onRetryDownload={onRetryDownload}
        />
      </MemoryRouter>
    );

    const scope = within(container);
    expect(scope.getByText('Downloaded 1/3 (1 failed)')).toBeTruthy();

    // Filter to Failed only
    fireEvent.click(scope.getByRole('button', { name: /Failed \(1\)/i }));
    expect(scope.getByText('Book Failed')).toBeTruthy();
    expect(scope.queryByText('Book Done')).toBeNull();

    // Retry failed item
    fireEvent.click(scope.getByTitle('Retry download'));
    expect(onRetryDownload).toHaveBeenCalledWith('b-fail');

    // Switch back to All and cancel active item
    fireEvent.click(scope.getByRole('button', { name: /All \(3\)/i }));
    expect(scope.getByText('Book Done')).toBeTruthy();
    fireEvent.click(scope.getByTitle('Cancel download'));
    expect(onCancelDownload).toHaveBeenCalledWith('b-active');
  });

  it('navigates directly to book detail on row click without firing trailing actions', () => {
    const onCancelDownload = mock(() => {});
    const onRetryDownload = mock(() => {});
    const onNavigate = mock(() => {});

    const items = [
      makeItem({
        bookId: 'b-fail',
        title: 'Book Failed',
        status: 'failed',
        bytesDownloaded: 2_000_000,
        totalBytes: 10_000_000,
        percent: 20,
        error: 'Network timeout while reading chunk 4',
      }),
      makeItem({
        bookId: 'b-active',
        title: 'Book Active',
        status: 'downloading',
        bytesDownloaded: 4_000_000,
        totalBytes: 10_000_000,
        percent: 40,
      }),
    ];

    const { container } = render(
      <MemoryRouter>
        <DownloadQueueToastCard
          downloadSummary={makeSummary({ items, isRunning: true })}
          isExpanded={true}
          onToggleExpand={mock(() => {})}
          onCollapse={mock(() => {})}
          onCancelDownload={onCancelDownload}
          onRetryDownload={onRetryDownload}
          onNavigate={onNavigate}
        />
      </MemoryRouter>
    );

    const scope = within(container);
    const failedLink = scope.getByRole('link', { name: /Book Failed/i });
    const activeLink = scope.getByRole('link', { name: /Book Active/i });
    expect(failedLink.getAttribute('href')).toBe('/books/b-fail');
    expect(activeLink.getAttribute('href')).toBe('/books/b-active');
    expect(scope.getByText('Network timeout while reading chunk 4')).toBeTruthy();

    // Trailing Cancel/Retry stay outside the link and don't trigger navigation
    fireEvent.click(scope.getByTitle('Retry download'));
    fireEvent.click(scope.getByTitle('Cancel download'));
    expect(onRetryDownload).toHaveBeenCalledWith('b-fail');
    expect(onCancelDownload).toHaveBeenCalledWith('b-active');
    expect(onNavigate).toHaveBeenCalledTimes(0);

    fireEvent.click(failedLink);
    expect(onNavigate).toHaveBeenCalledTimes(1);
  });
});
