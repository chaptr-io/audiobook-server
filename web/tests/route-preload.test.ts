import { describe, expect, it } from 'bun:test';
import {
  isChunkLoadError,
  isSpeculativePreloadActive,
  runSpeculativePreload,
} from '../src/lib/chunk-recovery';
import {
  createMemoizedLoader,
  createRoutePreloader,
  type RoutePreloadTargets,
} from '../src/lib/route-preload';

function createCountingTargets() {
  const counts: Record<keyof RoutePreloadTargets, number> = {
    home: 0,
    library: 0,
    authors: 0,
    browseViews: 0,
    bookDetail: 0,
    authorDetail: 0,
    searchResults: 0,
    downloads: 0,
    stats: 0,
    issues: 0,
    inbox: 0,
  };

  const make = (key: keyof RoutePreloadTargets) =>
    createMemoizedLoader(async () => {
      counts[key] += 1;
      return key;
    });

  const targets: RoutePreloadTargets = {
    home: make('home'),
    library: make('library'),
    authors: make('authors'),
    browseViews: make('browseViews'),
    bookDetail: make('bookDetail'),
    authorDetail: make('authorDetail'),
    searchResults: make('searchResults'),
    downloads: make('downloads'),
    stats: make('stats'),
    issues: make('issues'),
    inbox: make('inbox'),
  };

  return { counts, targets };
}

describe('createMemoizedLoader', () => {
  it('reuses the same promise across repeated calls', async () => {
    let calls = 0;
    const loader = createMemoizedLoader(async () => {
      calls += 1;
      return { ok: true };
    });

    const p1 = loader();
    const p2 = loader();
    expect(p1).toBe(p2);
    expect(await p1).toEqual({ ok: true });
    expect(await loader()).toEqual({ ok: true });
    expect(calls).toBe(1);
  });

  it('times out stalled chunk loads with ChunkLoadError and allows retry', async () => {
    let calls = 0;
    const loader = createMemoizedLoader(() => {
      calls += 1;
      if (calls === 1) {
        return new Promise<{ value: string }>(() => {
          // Intentionally never resolves to simulate a stalled WebView socket
        });
      }
      return Promise.resolve({ value: 'recovered' });
    }, 25);

    let caught: unknown;
    try {
      await loader();
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(Error);
    expect(isChunkLoadError(caught)).toBe(true);
    expect(await loader()).toEqual({ value: 'recovered' });
    expect(calls).toBe(2);
  });

  it('clears cached promise on failure so subsequent calls can retry', async () => {
    let attempts = 0;
    const loader = createMemoizedLoader(async () => {
      attempts += 1;
      if (attempts === 1) {
        throw new Error('transient network error');
      }
      return 'recovered';
    });

    await expect(loader()).rejects.toThrow('transient network error');
    expect(await loader()).toBe('recovered');
    expect(attempts).toBe(2);
  });
});

describe('createRoutePreloader', () => {
  it('preloads matching chunks by nav key including lazy-loaded home', () => {
    const { counts, targets } = createCountingTargets();
    const { preloadNavRoute } = createRoutePreloader(targets);

    preloadNavRoute('home');
    preloadNavRoute('home');
    expect(counts.home).toBe(1);

    preloadNavRoute('library');
    preloadNavRoute('library');
    expect(counts.library).toBe(1);

    preloadNavRoute('authors');
    expect(counts.authors).toBe(1);
    expect(counts.browseViews).toBe(1);

    preloadNavRoute('narrators');
    expect(counts.browseViews).toBe(1);

    preloadNavRoute('stats');
    preloadNavRoute('downloads');
    preloadNavRoute('inbox');
    preloadNavRoute('issues');
    expect(counts.stats).toBe(1);
    expect(counts.downloads).toBe(1);
    expect(counts.inbox).toBe(1);
    expect(counts.issues).toBe(1);
    expect(counts.bookDetail).toBe(0);
    expect(counts.authorDetail).toBe(0);
    expect(counts.searchResults).toBe(0);
  });

  it('schedules primary route preloads via requestIdleCallback and cancels cleanly', () => {
    const { counts, targets } = createCountingTargets();
    const { schedulePrimaryRoutePreload } = createRoutePreloader(targets);

    let scheduledCb: (() => void) | null = null;
    let cancelledId: number | null = null;

    const cancel = schedulePrimaryRoutePreload({
      isDev: false,
      requestIdleCallback: (cb) => {
        scheduledCb = cb;
        return 42;
      },
      cancelIdleCallback: (id) => {
        cancelledId = id;
      },
    });

    expect(scheduledCb).not.toBeNull();
    expect(counts.library).toBe(0);

    // Trigger idle callback: only primary routes (library, bookDetail) preload eagerly on idle
    scheduledCb!();
    expect(counts.library).toBe(1);
    expect(counts.bookDetail).toBe(1);
    expect(counts.authors).toBe(0);
    expect(counts.browseViews).toBe(0);
    expect(counts.authorDetail).toBe(0);
    expect(counts.searchResults).toBe(0);
    expect(counts.downloads).toBe(0);
    expect(counts.stats).toBe(0);
    // Admin-only routes are loaded on intent/visit rather than eagerly on idle
    expect(counts.issues).toBe(0);
    expect(counts.inbox).toBe(0);

    cancel();
    expect(cancelledId as number | null).toBe(42);
  });

  it('falls back to setTimeout when requestIdleCallback is unavailable', () => {
    const { counts, targets } = createCountingTargets();
    const { schedulePrimaryRoutePreload } = createRoutePreloader(targets);

    let capturedDelay: number | undefined;
    let capturedCb: (() => void) | null = null;
    let clearedId: number | null = null;

    const cancel = schedulePrimaryRoutePreload({
      isDev: false,
      delayMs: 200,
      setTimeoutFn: (cb, ms) => {
        capturedCb = cb;
        capturedDelay = ms;
        return 7;
      },
      clearTimeoutFn: (id) => {
        clearedId = id;
      },
    });

    expect(capturedDelay).toBe(200);
    expect(counts.library).toBe(0);
    cancel();
    expect(clearedId as number | null).toBe(7);

    // Invoking cb directly confirms it triggers primary preloads
    capturedCb!();
    expect(counts.library).toBe(1);
  });

  it('skips speculative primary route preloading in dev mode', () => {
    const { counts, targets } = createCountingTargets();
    const { schedulePrimaryRoutePreload } = createRoutePreloader(targets);

    let scheduled = false;
    const cancel = schedulePrimaryRoutePreload({
      isDev: true,
      requestIdleCallback: () => {
        scheduled = true;
        return 1;
      },
      setTimeoutFn: () => {
        scheduled = true;
        return 1;
      },
    });

    expect(scheduled).toBe(false);
    expect(counts.library).toBe(0);
    expect(counts.bookDetail).toBe(0);
    expect(() => cancel()).not.toThrow();
  });

  it('swallows loader rejections during speculative preload', async () => {
    const targets: RoutePreloadTargets = {
      library: () => Promise.reject(new Error('offline')),
      authors: async () => {},
      browseViews: async () => {},
      bookDetail: async () => {},
      authorDetail: async () => {},
      searchResults: async () => {},
      downloads: async () => {},
      stats: async () => {},
      issues: async () => {},
      inbox: async () => {},
    };
    const { preloadNavRoute } = createRoutePreloader(targets);

    expect(() => preloadNavRoute('library')).not.toThrow();
    await Promise.resolve();
  });

  it('tracks active speculative preloads across resolve, reject, and overlap', async () => {
    expect(isSpeculativePreloadActive()).toBe(false);

    let resolveFirst!: () => void;
    let rejectSecond!: (err: Error) => void;
    const first = new Promise<void>((resolve) => {
      resolveFirst = resolve;
    });
    const second = new Promise<void>((_resolve, reject) => {
      rejectSecond = reject;
    });

    const p1 = runSpeculativePreload(() => first);
    expect(isSpeculativePreloadActive()).toBe(true);

    const p2 = runSpeculativePreload(() => second);
    expect(isSpeculativePreloadActive()).toBe(true);

    resolveFirst();
    await p1;
    expect(isSpeculativePreloadActive()).toBe(true);

    rejectSecond(new Error('Failed to fetch dynamically imported module'));
    await p2;
    expect(isSpeculativePreloadActive()).toBe(false);
  });
});
