import { describe, expect, it } from 'bun:test';
import { act, cleanup, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { MemoryRouter, useLocation, useNavigate } from 'react-router-dom';
import {
  enumParam,
  type QueryParamParser,
  stringParam,
  useDebouncedQueryParam,
  useQueryParam,
  useQueryParams,
} from '../src/hooks/useQueryParams';
import { setupDomEnvironment } from './helpers/dom-setup';

function createRouterWrapper(initialEntries: string[]) {
  return function Wrapper({ children }: { children: ReactNode }) {
    return <MemoryRouter initialEntries={initialEntries}>{children}</MemoryRouter>;
  };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

describe('query param parsers', () => {
  it('stringParam parses defaults, trims when requested, and serializes empty values to null', () => {
    const rawParam = stringParam();
    expect(rawParam.parse(null)).toBe('');
    expect(rawParam.parse('  hello  ')).toBe('  hello  ');
    expect(rawParam.serialize('')).toBeNull();
    expect(rawParam.serialize('hello')).toBe('hello');
    expect(rawParam.serialize('   ')).toBe('   ');

    const trimmed = stringParam({ trim: true });
    expect(trimmed.parse(null)).toBe('');
    expect(trimmed.parse('  hello  ')).toBe('hello');
    expect(trimmed.serialize('')).toBeNull();
    expect(trimmed.serialize('   ')).toBeNull();
    expect(trimmed.serialize('  world  ')).toBe('world');
  });

  it('enumParam validates values, falls back to default, and omits default values', () => {
    const tabParam = enumParam(['overview', 'insights', 'sessions'], 'overview');
    expect(tabParam.parse('insights')).toBe('insights');
    expect(tabParam.parse('bogus')).toBe('overview');
    expect(tabParam.parse(null)).toBe('overview');
    expect(tabParam.serialize('overview')).toBeNull();
    expect(tabParam.serialize('sessions')).toBe('sessions');

    const emptyDefault = enumParam(['open', 'closed'], '');
    expect(emptyDefault.parse(null)).toBe('');
    expect(emptyDefault.parse('invalid')).toBe('');
    expect(emptyDefault.parse('open')).toBe('open');
    expect(emptyDefault.serialize('')).toBeNull();
    expect(emptyDefault.serialize('closed')).toBe('closed');

    const nullDefault = enumParam(['recent', 'upcoming'], null);
    expect(nullDefault.parse(null)).toBeNull();
    expect(nullDefault.parse('invalid')).toBeNull();
    expect(nullDefault.parse('upcoming')).toBe('upcoming');
    expect(nullDefault.serialize(null)).toBeNull();
    expect(nullDefault.serialize('recent')).toBe('recent');
  });
});

describe('useQueryParam', () => {
  it('parses values, preserves sibling params, clears defaults, and avoids duplicate history entries', () => {
    const dom = setupDomEnvironment();
    try {
      const tabParam = enumParam(['overview', 'insights', 'sessions'], 'overview');
      const { result } = renderHook(
        () => {
          const [tab, setTab] = useQueryParam('tab', tabParam);
          const location = useLocation();
          const navigate = useNavigate();
          return { tab, setTab, location, navigate };
        },
        { wrapper: createRouterWrapper(['/stats?foo=bar&tab=invalid']) }
      );

      expect(result.current.tab).toBe('overview');

      // Setting default when absent is a no-op (no history entry pushed)
      act(() => {
        result.current.setTab('insights');
      });
      expect(result.current.tab).toBe('insights');
      expect(result.current.location.search).toBe('?foo=bar&tab=insights');

      // Repeating same value should not push a duplicate history entry
      act(() => {
        result.current.setTab('insights');
      });
      expect(result.current.location.search).toBe('?foo=bar&tab=insights');

      // Push another value, then clear to default
      act(() => {
        result.current.setTab('sessions');
      });
      expect(result.current.location.search).toBe('?foo=bar&tab=sessions');

      act(() => {
        result.current.setTab('overview');
      });
      expect(result.current.tab).toBe('overview');
      expect(result.current.location.search).toBe('?foo=bar');

      // Replace should overwrite current entry rather than pushing
      act(() => {
        result.current.setTab('insights', { replace: true });
      });
      expect(result.current.location.search).toBe('?foo=bar&tab=insights');

      // One Back skips the replaced 'overview' entry and lands on 'sessions'
      act(() => {
        void result.current.navigate(-1);
      });
      expect(result.current.tab).toBe('sessions');
      expect(result.current.location.search).toBe('?foo=bar&tab=sessions');

      // One more Back skips the no-op duplicate 'insights' call and lands on initial entry
      act(() => {
        void result.current.navigate(-1);
      });
      expect(result.current.tab).toBe('insights');

      act(() => {
        void result.current.navigate(-1);
      });
      expect(result.current.tab).toBe('overview');
      expect(result.current.location.search).toBe('?foo=bar&tab=invalid');
    } finally {
      cleanup();
      dom.cleanup();
    }
  });
});

describe('useQueryParams', () => {
  it('supports atomic multi-key updates, undefined skips, null clears, no-ops, and same-tick batching', () => {
    const dom = setupDomEnvironment();
    try {
      const yearParam: QueryParamParser<number | null> = {
        parse: (raw) => {
          if (!raw) return null;
          const n = Number(raw);
          return Number.isInteger(n) ? n : null;
        },
        serialize: (value) => (value === null ? null : String(value)),
      };
      const schema = {
        tab: enumParam(['overview', 'sessions'], 'overview'),
        q: stringParam({ trim: true }),
        year: yearParam,
      };

      const { result } = renderHook(
        () => {
          const [params, setParams] = useQueryParams(schema);
          const location = useLocation();
          const navigate = useNavigate();
          return { params, setParams, location, navigate };
        },
        { wrapper: createRouterWrapper(['/stats?keep=1&tab=overview&year=2025']) }
      );

      expect(result.current.params).toEqual({ tab: 'overview', q: '', year: 2025 });

      // Atomic multi-key update + undefined skip
      act(() => {
        result.current.setParams({ tab: 'sessions', q: '  dune  ', year: undefined });
      });
      expect(result.current.params).toEqual({ tab: 'sessions', q: 'dune', year: 2025 });
      expect(result.current.location.search).toBe('?keep=1&tab=sessions&year=2025&q=dune');

      // No-op patch does not push a history entry
      act(() => {
        result.current.setParams({ tab: 'sessions', q: 'dune' });
      });

      // Null clears nullable param
      act(() => {
        result.current.setParams({ year: null });
      });
      expect(result.current.params.year).toBeNull();
      expect(result.current.location.search).toBe('?keep=1&tab=sessions&q=dune');

      // One Back reverts the null clear; one more Back reverts both tab and q atomically
      act(() => {
        void result.current.navigate(-1);
      });
      expect(result.current.params).toEqual({ tab: 'sessions', q: 'dune', year: 2025 });

      act(() => {
        void result.current.navigate(-1);
      });
      expect(result.current.params).toEqual({ tab: 'overview', q: '', year: 2025 });

      // Sequential same-tick calls compose cleanly without clobbering each other
      act(() => {
        result.current.setParams({ tab: 'sessions' });
        result.current.setParams({ q: 'foundation' });
      });
      expect(result.current.params).toEqual({ tab: 'sessions', q: 'foundation', year: 2025 });
      expect(result.current.location.search).toBe('?keep=1&tab=sessions&year=2025&q=foundation');
    } finally {
      cleanup();
      dom.cleanup();
    }
  });

  it('preserves sibling params on same-tick updates across useQueryParams and useDebouncedQueryParam', () => {
    const dom = setupDomEnvironment();
    try {
      const schema = {
        view: enumParam(['activity', 'logs'], 'activity'),
        category: stringParam(),
      };

      const { result } = renderHook(
        () => {
          const [params, setParams] = useQueryParams(schema);
          const search = useDebouncedQueryParam('q');
          const location = useLocation();
          const navigate = useNavigate();
          return { params, setParams, search, location, navigate };
        },
        { wrapper: createRouterWrapper(['/history']) }
      );

      act(() => {
        result.current.setParams({ category: 'scan' });
        result.current.search.setInputValue('dune');
        result.current.search.commit();
      });

      expect(result.current.params).toEqual({ view: 'activity', category: 'scan' });
      expect(result.current.search.committedValue).toBe('dune');
      expect(result.current.location.search).toBe('?category=scan&q=dune');

      act(() => {
        result.current.search.clear();
        result.current.setParams({ view: 'logs' });
      });

      expect(result.current.params).toEqual({ view: 'logs', category: 'scan' });
      expect(result.current.search.committedValue).toBe('');
      expect(result.current.location.search).toBe('?category=scan&view=logs');

      // Navigating back must not reuse a stale pending WeakMap entry for the restored Location
      // (clear() pushed ?category=scan, then setParams({ view: 'logs' }) pushed ?category=scan&view=logs)
      act(() => {
        void result.current.navigate(-1);
      });
      expect(result.current.location.search).toBe('?category=scan');
      expect(result.current.params).toEqual({ view: 'activity', category: 'scan' });
      expect(result.current.search.committedValue).toBe('');

      act(() => {
        void result.current.navigate(-1);
      });
      expect(result.current.location.search).toBe('?category=scan&q=dune');
      expect(result.current.params).toEqual({ view: 'activity', category: 'scan' });
      expect(result.current.search.committedValue).toBe('dune');

      act(() => {
        result.current.setParams({ view: 'logs' });
      });
      expect(result.current.location.search).toBe('?category=scan&q=dune&view=logs');
    } finally {
      cleanup();
      dom.cleanup();
    }
  });
});

describe('useDebouncedQueryParam', () => {
  it('updates input immediately, debounces URL commits with replace, and supports commit/clear', async () => {
    const dom = setupDomEnvironment();
    try {
      const { result } = renderHook(
        () => {
          const search = useDebouncedQueryParam('q', { debounceMs: 25 });
          const location = useLocation();
          const navigate = useNavigate();
          return { search, location, navigate };
        },
        { wrapper: createRouterWrapper(['/history?view=activity', '/history?view=logs']) }
      );

      expect(result.current.search.inputValue).toBe('');
      expect(result.current.search.committedValue).toBe('');

      act(() => {
        result.current.search.setInputValue('  alpha  ');
      });
      // Immediate input update, URL unchanged before debounce expires
      expect(result.current.search.inputValue).toBe('  alpha  ');
      expect(result.current.search.committedValue).toBe('');
      expect(result.current.location.search).toBe('?view=logs');

      await act(async () => {
        await sleep(50);
      });
      expect(result.current.search.committedValue).toBe('alpha');
      expect(result.current.location.search).toBe('?view=logs&q=alpha');

      // Debounced update used replace, so Back returns straight to /history?view=activity
      act(() => {
        void result.current.navigate(-1);
      });
      expect(result.current.location.search).toBe('?view=activity');
      expect(result.current.search.inputValue).toBe('');
      expect(result.current.search.committedValue).toBe('');

      // commit() cancels pending timer and commits current inputValue immediately (push by default)
      act(() => {
        result.current.search.setInputValue('submitted');
        result.current.search.commit();
      });
      expect(result.current.search.inputValue).toBe('submitted');
      expect(result.current.search.committedValue).toBe('submitted');
      expect(result.current.location.search).toBe('?view=activity&q=submitted');

      await act(async () => {
        await sleep(50);
      });
      expect(result.current.search.committedValue).toBe('submitted');

      // clear() cancels pending timer and removes param immediately
      act(() => {
        result.current.search.setInputValue('to-clear');
        result.current.search.clear();
      });
      expect(result.current.search.inputValue).toBe('');
      expect(result.current.search.committedValue).toBe('');
      expect(result.current.location.search).toBe('?view=activity');

      await act(async () => {
        await sleep(50);
      });
      expect(result.current.location.search).toBe('?view=activity');
    } finally {
      cleanup();
      dom.cleanup();
    }
  });

  it('cancels pending debounce on external Back navigation and syncs restored URL value', async () => {
    const dom = setupDomEnvironment();
    try {
      const { result } = renderHook(
        () => {
          const search = useDebouncedQueryParam('q', { debounceMs: 40 });
          const location = useLocation();
          const navigate = useNavigate();
          return { search, location, navigate };
        },
        { wrapper: createRouterWrapper(['/history?q=first', '/history?q=second']) }
      );

      expect(result.current.search.inputValue).toBe('second');

      act(() => {
        result.current.search.setInputValue('unsaved');
      });
      expect(result.current.search.inputValue).toBe('unsaved');

      // Navigate Back before debounce fires
      act(() => {
        void result.current.navigate(-1);
      });
      expect(result.current.search.committedValue).toBe('first');
      expect(result.current.search.inputValue).toBe('first');

      // Waiting past debounce must not overwrite the restored URL value
      await act(async () => {
        await sleep(70);
      });
      expect(result.current.location.search).toBe('?q=first');
      expect(result.current.search.inputValue).toBe('first');
    } finally {
      cleanup();
      dom.cleanup();
    }
  });

  it('preserves keystrokes typed while an earlier debounced commit settles', async () => {
    const dom = setupDomEnvironment();
    try {
      const { result } = renderHook(
        () => {
          const search = useDebouncedQueryParam('q', { debounceMs: 25 });
          const location = useLocation();
          return { search, location };
        },
        { wrapper: createRouterWrapper(['/history']) }
      );

      act(() => {
        result.current.search.setInputValue('abc');
      });
      await act(async () => {
        await sleep(35);
      });
      // Simulate typing 'd' immediately after the 'abc' commit settles
      act(() => {
        result.current.search.setInputValue('abcd');
      });
      expect(result.current.search.inputValue).toBe('abcd');

      await act(async () => {
        await sleep(50);
      });
      expect(result.current.search.inputValue).toBe('abcd');
      expect(result.current.search.committedValue).toBe('abcd');
      expect(result.current.location.search).toBe('?q=abcd');
    } finally {
      cleanup();
      dom.cleanup();
    }
  });

  it('cancels pending debounce cleanly on unmount', async () => {
    const dom = setupDomEnvironment();
    try {
      let latestSearch = '';
      const { result, unmount } = renderHook(
        () => {
          const search = useDebouncedQueryParam('q', { debounceMs: 25 });
          latestSearch = useLocation().search;
          return search;
        },
        { wrapper: createRouterWrapper(['/history']) }
      );

      act(() => {
        result.current.setInputValue('dropped');
      });
      unmount();
      await sleep(50);
      expect(latestSearch).toBe('');
    } finally {
      cleanup();
      dom.cleanup();
    }
  });

  it('clears self-commit sentinel when a commit is reverted before render', () => {
    const dom = setupDomEnvironment();
    try {
      const { result } = renderHook(
        () => {
          const search = useDebouncedQueryParam('q');
          const location = useLocation();
          const navigate = useNavigate();
          return { search, location, navigate };
        },
        { wrapper: createRouterWrapper(['/history']) }
      );

      act(() => {
        result.current.search.setInputValue('foo');
        result.current.search.commit();
        result.current.search.clear();
      });

      expect(result.current.search.inputValue).toBe('');
      expect(result.current.search.committedValue).toBe('');
      expect(result.current.location.search).toBe('');

      // External navigation to ?q=foo must still sync inputValue
      act(() => {
        void result.current.navigate('/history?q=foo');
      });

      expect(result.current.location.search).toBe('?q=foo');
      expect(result.current.search.committedValue).toBe('foo');
      expect(result.current.search.inputValue).toBe('foo');
    } finally {
      cleanup();
      dom.cleanup();
    }
  });
});
