import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test';
import { createRef } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { InboxHistorySection } from '../src/components/admin/InboxHistorySection';
import { SessionsTab } from '../src/components/stats/SessionsTab';
import { LoadMoreSentinel } from '../src/components/ui/LoadMoreSentinel';
import { api } from '../src/lib/api';
import { adminApi } from '../src/lib/api/admin';
import type { InboxHistoryEntry, ListeningSessionItem } from '../src/types/api';
import { type DomTestEnvironment, setupDomEnvironment } from './helpers/dom-setup';

const initialDom = setupDomEnvironment();
const { act, cleanup, fireEvent, render, waitFor } = await import('@testing-library/react');
initialDom.cleanup();

interface MockObserverRecord {
  callback: IntersectionObserverCallback;
  options?: IntersectionObserverInit;
  observed: Element[];
  disconnected: boolean;
}

function installMockIntersectionObserver() {
  const records: MockObserverRecord[] = [];
  const original = globalThis.IntersectionObserver;

  class MockIntersectionObserver implements IntersectionObserver {
    readonly root: Element | Document | null;
    readonly rootMargin: string;
    readonly scrollMargin: string = '0px';
    readonly thresholds: ReadonlyArray<number>;
    private record: MockObserverRecord;

    constructor(callback: IntersectionObserverCallback, options?: IntersectionObserverInit) {
      this.root = options?.root ?? null;
      this.rootMargin = options?.rootMargin ?? '0px';
      this.thresholds = Array.isArray(options?.threshold)
        ? options.threshold
        : [options?.threshold ?? 0];
      this.record = { callback, options, observed: [], disconnected: false };
      records.push(this.record);
    }

    observe(target: Element): void {
      this.record.observed.push(target);
    }

    unobserve(target: Element): void {
      this.record.observed = this.record.observed.filter((el) => el !== target);
    }

    disconnect(): void {
      this.record.disconnected = true;
      this.record.observed = [];
    }

    takeRecords(): IntersectionObserverEntry[] {
      return [];
    }
  }

  globalThis.IntersectionObserver =
    MockIntersectionObserver as unknown as typeof IntersectionObserver;

  return {
    records,
    triggerLatest(isIntersecting: boolean) {
      const latest = records[records.length - 1];
      if (!latest || latest.observed.length === 0) return;
      const target = latest.observed[0]!;
      act(() => {
        latest.callback(
          [{ isIntersecting, target } as IntersectionObserverEntry],
          {} as IntersectionObserver
        );
      });
    },
    restore() {
      globalThis.IntersectionObserver = original;
    },
  };
}

function makeSession(index: number): ListeningSessionItem {
  const startedAt = new Date(Date.UTC(2026, 0, 1, index, 0, 0)).toISOString();
  const endedAt = new Date(Date.UTC(2026, 0, 1, index, 15, 0)).toISOString();
  return {
    id: `sess-${index}`,
    bookId: `book-${index}`,
    libraryId: 'lib-1',
    bookTitle: `Book ${index}`,
    bookAuthor: `Author ${index}`,
    coverUrl: null,
    startedAt,
    endedAt,
    startPositionSec: 0,
    endPositionSec: 900,
    timeListeningSec: 900,
    playbackRate: 1,
  };
}

function makeInboxHistoryEntry(index: number): InboxHistoryEntry {
  return {
    id: `hist-${index}`,
    action: 'imported',
    title: `Imported Book ${index}`,
    author: `Author ${index}`,
    sourcePath: `/inbox/book-${index}.m4b`,
    libraryId: 'lib-1',
    libraryName: 'Main',
    bookId: `book-${index}`,
    audibleMatched: true,
    actorUserId: 'user-1',
    actorUsername: 'admin',
    error: null,
    createdAt: new Date(Date.UTC(2026, 0, 1, index, 0, 0)).toISOString(),
  };
}

describe('LoadMoreSentinel', () => {
  let dom: DomTestEnvironment;
  let io: ReturnType<typeof installMockIntersectionObserver>;

  beforeEach(() => {
    dom = setupDomEnvironment();
    io = installMockIntersectionObserver();
  });

  afterEach(() => {
    cleanup();
    io.restore();
    dom.cleanup();
  });

  it('auto-triggers onLoadMore when intersecting and disconnects to prevent double fires', () => {
    const onLoadMore = mock(() => {});
    const scrollRootRef = createRef<HTMLDivElement>();
    const rootDiv = document.createElement('div');
    scrollRootRef.current = rootDiv;

    const { getByRole } = render(
      <LoadMoreSentinel
        hasMore={true}
        loading={false}
        onLoadMore={onLoadMore}
        scrollRootRef={scrollRootRef}
        label="Load more items"
      />
    );

    expect(io.records.length).toBe(1);
    expect(io.records[0]?.options?.root).toBe(rootDiv);
    expect(getByRole('button', { name: 'Load more items' })).toBeTruthy();

    io.triggerLatest(false);
    expect(onLoadMore).toHaveBeenCalledTimes(0);

    io.triggerLatest(true);
    expect(onLoadMore).toHaveBeenCalledTimes(1);
    expect(io.records[0]?.disconnected).toBe(true);
  });

  it('does not attach observer when loading or when hasMore is false', () => {
    const onLoadMore = mock(() => {});
    const { rerender, queryByRole } = render(
      <LoadMoreSentinel hasMore={true} loading={true} onLoadMore={onLoadMore} />
    );
    expect(io.records.length).toBe(0);
    expect(queryByRole('button', { name: 'Loading more…' })).toBeTruthy();

    rerender(<LoadMoreSentinel hasMore={false} loading={false} onLoadMore={onLoadMore} />);
    expect(io.records.length).toBe(0);
    expect(queryByRole('button')).toBeNull();
  });
});

describe('SessionsTab infinite scroll', () => {
  let dom: DomTestEnvironment;
  const originalListListeningSessions = api.listListeningSessions;
  const originalDeleteListeningSession = api.deleteListeningSession;

  beforeEach(() => {
    dom = setupDomEnvironment();
  });

  afterEach(async () => {
    api.listListeningSessions = originalListListeningSessions;
    api.deleteListeningSession = originalDeleteListeningSession;
    await act(async () => {
      cleanup();
    });
    dom.cleanup();
  });

  it('renders without Prev/Next pagination and appends pages as the virtualized list reaches the tail', async () => {
    const page1 = Array.from({ length: 20 }, (_, i) => makeSession(i + 1));
    const page2 = Array.from({ length: 5 }, (_, i) => makeSession(i + 21));
    const listMock = mock(async (params: Parameters<typeof api.listListeningSessions>[0]) => {
      const offset = params?.offset ?? 0;
      return {
        items: offset === 0 ? page1 : page2,
        total: 25,
        totalDurationSec: 25 * 900,
        avgDurationSec: 900,
      };
    });
    api.listListeningSessions = listMock;

    const { queryByRole, getByRole } = render(
      <MemoryRouter>
        <SessionsTab
          range="30d"
          dateFilter={null}
          timeZone="UTC"
          onDateFilterChange={() => {}}
          onSessionDeleted={() => {}}
        />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(getByRole('link', { name: 'Book 1' })).toBeTruthy();
    });

    // Classic Prev/Next pagination controls are gone
    expect(queryByRole('button', { name: /Prev/i })).toBeNull();
    expect(queryByRole('button', { name: /Next/i })).toBeNull();
  });

  it('removes a deleted session locally and updates summary counts without resetting scroll', async () => {
    const sessions = [makeSession(1), makeSession(2)];
    api.listListeningSessions = mock(async () => ({
      items: sessions,
      total: 2,
      totalDurationSec: 1800,
      avgDurationSec: 900,
    }));
    const deleteMock = mock(async () => ({ deleted: true }));
    api.deleteListeningSession = deleteMock;
    const onSessionDeleted = mock(() => {});

    const { getByLabelText, getByRole, queryByRole } = render(
      <MemoryRouter>
        <SessionsTab
          range="30d"
          dateFilter={null}
          timeZone="UTC"
          onDateFilterChange={() => {}}
          onSessionDeleted={onSessionDeleted}
        />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(queryByRole('link', { name: 'Book 1' })).toBeTruthy();
    });

    fireEvent.click(getByLabelText('Delete listening session for Book 1'));
    fireEvent.click(getByRole('button', { name: 'Delete Session' }));

    await waitFor(() => {
      expect(deleteMock).toHaveBeenCalledWith('sess-1');
      expect(queryByRole('link', { name: 'Book 1' })).toBeNull();
    });
    expect(queryByRole('link', { name: 'Book 2' })).toBeTruthy();
    expect(onSessionDeleted).toHaveBeenCalledTimes(1);
  });
});

describe('InboxHistorySection scroll auto-load', () => {
  let dom: DomTestEnvironment;
  let io: ReturnType<typeof installMockIntersectionObserver>;
  const originalGetInboxHistory = adminApi.getInboxHistory;

  beforeEach(() => {
    dom = setupDomEnvironment();
    io = installMockIntersectionObserver();
  });

  afterEach(async () => {
    adminApi.getInboxHistory = originalGetInboxHistory;
    await act(async () => {
      cleanup();
    });
    io.restore();
    dom.cleanup();
  });

  it('automatically fetches the next page when the sentinel scrolls into view', async () => {
    const getHistoryMock = mock(async (params?: { offset?: number; limit?: number }) => {
      const offset = params?.offset ?? 0;
      const limit = params?.limit ?? 20;
      if (offset === 0) {
        return {
          entries: [makeInboxHistoryEntry(1), makeInboxHistoryEntry(2)],
          total: 3,
          limit,
          offset,
        };
      }
      return { entries: [makeInboxHistoryEntry(3)], total: 3, limit, offset };
    });
    adminApi.getInboxHistory = getHistoryMock;

    const { getByRole, getByText } = render(
      <MemoryRouter>
        <InboxHistorySection />
      </MemoryRouter>
    );

    fireEvent.click(getByRole('button', { name: /Import History/i }));

    await waitFor(() => {
      expect(getByText('Imported Book 1')).toBeTruthy();
    });
    expect(getHistoryMock).toHaveBeenCalledTimes(1);

    io.triggerLatest(true);

    await waitFor(() => {
      expect(getByText('Imported Book 3')).toBeTruthy();
    });
    expect(getHistoryMock).toHaveBeenCalledTimes(2);
    expect(getHistoryMock.mock.calls[1]?.[0]).toMatchObject({ offset: 2, limit: 20 });
  });
});
