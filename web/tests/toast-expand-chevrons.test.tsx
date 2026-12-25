import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { cleanup, render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { DownloadQueueToastCard } from '../src/components/batch/toasts/DownloadQueueToastCard';
import { EmbedToastCard } from '../src/components/batch/toasts/EmbedToastCard';
import { ScanToastCard } from '../src/components/batch/toasts/ScanToastCard';
import { ServerBatchJobToastCard } from '../src/components/batch/toasts/ServerBatchJobToastCard';
import { UploadQueueToastCard } from '../src/components/batch/toasts/UploadQueueToastCard';
import type { DownloadToastSummary } from '../src/lib/download-toast';
import type { InboxUploadToastSummary } from '../src/lib/upload-toast';
import type { BatchJob, EmbedJob, ScanProgress } from '../src/types/api';
import { type DomTestEnvironment, setupDomEnvironment } from './helpers/dom-setup';

let dom: DomTestEnvironment;

beforeEach(() => {
  dom = setupDomEnvironment();
});

afterEach(() => {
  cleanup();
  dom.cleanup();
});

function expectToggleChevronDirection(button: HTMLElement, expanded: boolean) {
  expect(button.getAttribute('aria-expanded')).toBe(expanded ? 'true' : 'false');
  const svg = button.querySelector('svg');
  expect(svg).not.toBeNull();
  const className = svg?.getAttribute('class') ?? '';
  if (expanded) {
    expect(className).toContain('lucide-chevron-up');
    expect(className).not.toContain('lucide-chevron-down');
  } else {
    expect(className).toContain('lucide-chevron-down');
    expect(className).not.toContain('lucide-chevron-up');
  }
}

describe('Toast card expand chevron orientation', () => {
  it('points down when collapsed and up when expanded on ServerBatchJobToastCard', () => {
    const job: BatchJob = {
      jobId: 'job-1',
      kind: 'refresh_ratings',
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
      startedAt: '2026-12-22T12:00:00.000Z',
      finishedAt: '2026-12-22T12:01:00.000Z',
      results: [{ bookId: 'b1', title: 'Dune', status: 'succeeded', message: 'Updated' }],
    };

    const { getByRole, rerender } = render(
      <MemoryRouter>
        <ServerBatchJobToastCard
          job={job}
          nowMs={Date.parse('2026-12-22T12:01:00.000Z')}
          isAdmin={true}
          isExpanded={false}
          isCancelling={false}
          onToggleExpand={() => {}}
          onDismiss={() => {}}
        />
      </MemoryRouter>
    );

    expectToggleChevronDirection(
      getByRole('button', { name: 'Show live diagnostics & details' }),
      false
    );

    rerender(
      <MemoryRouter>
        <ServerBatchJobToastCard
          job={job}
          nowMs={Date.parse('2026-12-22T12:01:00.000Z')}
          isAdmin={true}
          isExpanded={true}
          isCancelling={false}
          onToggleExpand={() => {}}
          onDismiss={() => {}}
        />
      </MemoryRouter>
    );

    expectToggleChevronDirection(getByRole('button', { name: 'Hide details' }), true);
  });

  it('points down when collapsed and up when expanded on ScanToastCard (running and finished)', () => {
    const runningScan: ScanProgress = {
      runId: 'scan-1',
      libraryId: 'lib-1',
      libraryName: 'Audiobooks',
      phase: 'scanning',
      totalBooks: 10,
      processedBooks: 4,
      booksAdded: 1,
      booksUpdated: 0,
      booksMissing: 0,
      tracksScanned: 4,
      tracksSkipped: 0,
      tracksMoved: 0,
      currentBookTitle: null,
      percent: 40,
      startedAt: '2026-12-22T12:00:00.000Z',
      finishedAt: null,
      error: null,
    };

    const { getByRole, rerender } = render(
      <MemoryRouter>
        <ScanToastCard
          scan={runningScan}
          nowMs={Date.parse('2026-12-22T12:00:30.000Z')}
          isAdmin={true}
          isExpanded={false}
          isCancelling={false}
          activeFilter="all"
          isLoadingItems={false}
          hasLoadScanItems={false}
          onToggleDetails={() => {}}
          onSelectFilter={() => {}}
          onLoadAllItems={() => {}}
        />
      </MemoryRouter>
    );

    expectToggleChevronDirection(
      getByRole('button', { name: 'Show live scan diagnostics' }),
      false
    );

    rerender(
      <MemoryRouter>
        <ScanToastCard
          scan={runningScan}
          nowMs={Date.parse('2026-12-22T12:00:30.000Z')}
          isAdmin={true}
          isExpanded={true}
          isCancelling={false}
          activeFilter="all"
          isLoadingItems={false}
          hasLoadScanItems={false}
          onToggleDetails={() => {}}
          onSelectFilter={() => {}}
          onLoadAllItems={() => {}}
        />
      </MemoryRouter>
    );

    expectToggleChevronDirection(getByRole('button', { name: 'Hide scan diagnostics' }), true);

    const finishedScan: ScanProgress = {
      ...runningScan,
      phase: 'completed',
      processedBooks: 10,
      percent: 100,
      finishedAt: '2026-12-22T12:01:00.000Z',
    };

    rerender(
      <MemoryRouter>
        <ScanToastCard
          scan={finishedScan}
          nowMs={0}
          isAdmin={true}
          isExpanded={false}
          isCancelling={false}
          activeFilter="all"
          isLoadingItems={false}
          hasLoadScanItems={false}
          onToggleDetails={() => {}}
          onSelectFilter={() => {}}
          onLoadAllItems={() => {}}
        />
      </MemoryRouter>
    );

    expectToggleChevronDirection(getByRole('button', { name: 'Show scan details' }), false);

    rerender(
      <MemoryRouter>
        <ScanToastCard
          scan={finishedScan}
          nowMs={0}
          isAdmin={true}
          isExpanded={true}
          isCancelling={false}
          activeFilter="all"
          isLoadingItems={false}
          hasLoadScanItems={false}
          onToggleDetails={() => {}}
          onSelectFilter={() => {}}
          onLoadAllItems={() => {}}
        />
      </MemoryRouter>
    );

    expectToggleChevronDirection(getByRole('button', { name: 'Hide scan details' }), true);
  });

  it('points down when collapsed and up when expanded on EmbedToastCard', () => {
    const embed: EmbedJob = {
      jobId: 'embed-1',
      bookId: 'book-1',
      bookTitle: 'Dune',
      batchJobId: null,
      status: 'running',
      stage: 'remuxing',
      currentTrack: 1,
      totalTracks: 2,
      trackFilename: '01.m4b',
      percent: 50,
      startedAt: '2026-12-22T12:00:00.000Z',
      finishedAt: null,
      error: null,
    };

    const { getByRole, rerender } = render(
      <MemoryRouter>
        <EmbedToastCard
          embed={embed}
          nowMs={Date.parse('2026-12-22T12:00:30.000Z')}
          isAdmin={true}
          isExpanded={false}
          isCancelling={false}
          onToggleExpand={() => {}}
        />
      </MemoryRouter>
    );

    expectToggleChevronDirection(getByRole('button', { name: 'Show embed diagnostics' }), false);

    rerender(
      <MemoryRouter>
        <EmbedToastCard
          embed={embed}
          nowMs={Date.parse('2026-12-22T12:00:30.000Z')}
          isAdmin={true}
          isExpanded={true}
          isCancelling={false}
          onToggleExpand={() => {}}
        />
      </MemoryRouter>
    );

    expectToggleChevronDirection(getByRole('button', { name: 'Hide embed details' }), true);
  });

  it('points down when collapsed and up when expanded on DownloadQueueToastCard', () => {
    const item: DownloadToastSummary['items'][number] = {
      bookId: 'book-1',
      title: 'Dune',
      author: 'Frank Herbert',
      coverUrl: null,
      durationSec: 3600,
      status: 'downloading',
      bytesDownloaded: 5_000_000,
      totalBytes: 10_000_000,
      error: null,
      downloadedAt: null,
      progress: null,
    };
    const summary: DownloadToastSummary = {
      items: [item],
      activeItems: [item],
      completedItems: [],
      failedItems: [],
      totalCount: 1,
      completedCount: 0,
      failedCount: 0,
      activeCount: 1,
      isRunning: true,
      hasFailures: false,
      bytesDownloaded: 5_000_000,
      totalBytes: 10_000_000,
      percent: 50,
      currentItem: item,
      startedAtMs: Date.now() - 5_000,
      bytesPerSec: 1_000_000,
    };

    const { getByRole, rerender } = render(
      <MemoryRouter>
        <DownloadQueueToastCard
          downloadSummary={summary}
          isExpanded={false}
          onToggleExpand={() => {}}
          onCollapse={() => {}}
        />
      </MemoryRouter>
    );

    expectToggleChevronDirection(
      getByRole('button', { name: 'Show download diagnostics & list' }),
      false
    );

    rerender(
      <MemoryRouter>
        <DownloadQueueToastCard
          downloadSummary={summary}
          isExpanded={true}
          onToggleExpand={() => {}}
          onCollapse={() => {}}
        />
      </MemoryRouter>
    );

    expectToggleChevronDirection(getByRole('button', { name: 'Collapse download list' }), true);
  });

  it('points down when collapsed and up when expanded on UploadQueueToastCard', () => {
    const item: InboxUploadToastSummary['items'][number] = {
      id: 'up-1',
      filename: 'dune.m4b',
      relativePath: 'Frank Herbert/dune.m4b',
      status: 'uploading',
      bytesUploaded: 5_000_000,
      totalBytes: 10_000_000,
      bytesPerSec: 1_000_000,
      error: null,
    };
    const summary: InboxUploadToastSummary = {
      items: [item],
      activeItems: [item],
      completedItems: [],
      failedItems: [],
      cancelledItems: [],
      totalCount: 1,
      completedCount: 0,
      failedCount: 0,
      cancelledCount: 0,
      activeCount: 1,
      isRunning: true,
      hasFailures: false,
      isCancelled: false,
      bytesUploaded: 5_000_000,
      totalBytes: 10_000_000,
      percent: 50,
      currentItem: item,
      startedAtMs: Date.now() - 5_000,
      bytesPerSec: 1_000_000,
    };

    const { getByRole, rerender } = render(
      <MemoryRouter>
        <UploadQueueToastCard
          uploadSummary={summary}
          isExpanded={false}
          onToggleExpand={() => {}}
        />
      </MemoryRouter>
    );

    expectToggleChevronDirection(getByRole('button', { name: 'Expand upload details' }), false);

    rerender(
      <MemoryRouter>
        <UploadQueueToastCard uploadSummary={summary} isExpanded={true} onToggleExpand={() => {}} />
      </MemoryRouter>
    );

    expectToggleChevronDirection(getByRole('button', { name: 'Collapse upload details' }), true);
  });
});
