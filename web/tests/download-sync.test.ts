import { describe, expect, it } from 'bun:test';
import { fetchServerBookWithTimeout } from '../src/lib/download-sync';
import type { BookDetail } from '../src/types/api';

function makeBookDetail(id: string, positionSec: number): BookDetail {
  return {
    id,
    title: 'Test Book',
    progress: {
      bookId: id,
      trackId: 't1',
      positionSec,
      isFinished: false,
      clientUpdatedAt: '2026-11-30T12:00:00.000Z',
      serverUpdatedAt: '2026-11-30T12:00:00.000Z',
    },
    tracks: [],
    chapters: [],
    bookmarks: [],
  } as unknown as BookDetail;
}

describe('fetchServerBookWithTimeout', () => {
  it('returns null immediately without calling fetchBook when offline', async () => {
    let called = false;
    const result = await fetchServerBookWithTimeout({
      isOnline: false,
      timeoutMs: 50,
      fetchBook: async () => {
        called = true;
        return makeBookDetail('b1', 2100);
      },
    });
    expect(result).toBeNull();
    expect(called).toBe(false);
  });

  it('returns the fresh server book when fetch resolves before timeout', async () => {
    const fresh = makeBookDetail('b1', 2100);
    let lateCalled = false;
    const result = await fetchServerBookWithTimeout({
      isOnline: true,
      timeoutMs: 200,
      fetchBook: async () => fresh,
      onLateSuccess: () => {
        lateCalled = true;
      },
    });
    expect(result).toBe(fresh);
    expect(lateCalled).toBe(false);
  });

  it('returns null on timeout and invokes onLateSuccess when fetch resolves later', async () => {
    const fresh = makeBookDetail('b1', 2100);
    let resolveFetch!: (book: BookDetail) => void;
    const fetchPromise = new Promise<BookDetail>((resolve) => {
      resolveFetch = resolve;
    });

    let lateBook: BookDetail | null = null;
    const result = await fetchServerBookWithTimeout({
      isOnline: true,
      timeoutMs: 15,
      fetchBook: () => fetchPromise,
      onLateSuccess: (book) => {
        lateBook = book;
      },
    });

    expect(result).toBeNull();
    expect(lateBook).toBeNull();

    resolveFetch(fresh);
    await new Promise((r) => setTimeout(r, 10));
    expect(lateBook).toBe(fresh);
  });

  it('returns null without throwing when fetch rejects', async () => {
    const result = await fetchServerBookWithTimeout({
      isOnline: true,
      timeoutMs: 100,
      fetchBook: async () => {
        throw new Error('network error');
      },
    });
    expect(result).toBeNull();
  });
});
