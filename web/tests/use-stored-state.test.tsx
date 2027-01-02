import { describe, expect, it } from 'bun:test';
import { act, cleanup, renderHook } from '@testing-library/react';
import { useBrowseViewPrefs } from '../src/hooks/useBrowseViewPrefs';
import { readStoredString, useStoredState } from '../src/hooks/useStoredState';
import { formatBytes, formatDurationMs, formatShortDate } from '../src/lib/format';
import { setupDomEnvironment } from './helpers/dom-setup';

describe('useStoredState', () => {
  it('reads defaults, validates stored values, and persists updates', () => {
    const dom = setupDomEnvironment();
    try {
      window.localStorage.clear();
      const isMode = (raw: string): raw is 'grid' | 'list' => raw === 'grid' || raw === 'list';

      const { result, rerender } = renderHook(
        ({ storageKey }: { storageKey: string }) =>
          useStoredState(storageKey, 'grid', { validate: isMode }),
        { initialProps: { storageKey: 'test_view_mode' } }
      );

      expect(result.current[0]).toBe('grid');
      expect(window.localStorage.getItem('test_view_mode')).toBe('grid');

      act(() => {
        result.current[1]('list');
      });
      expect(result.current[0]).toBe('list');
      expect(window.localStorage.getItem('test_view_mode')).toBe('list');

      // Invalid value under a different key falls back to default and never writes the previous key's value
      window.localStorage.setItem('test_view_mode_2', 'invalid');
      rerender({ storageKey: 'test_view_mode_2' });
      expect(result.current[0]).toBe('grid');
      expect(window.localStorage.getItem('test_view_mode_2')).toBe('grid');
    } finally {
      cleanup();
      dom.cleanup();
    }
  });

  it('degrades gracefully when storage throws', () => {
    const throwingStorage = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('quota exceeded');
      },
    };

    expect(readStoredString('k', 'fallback', { storage: throwingStorage })).toBe('fallback');

    const dom = setupDomEnvironment();
    try {
      const { result } = renderHook(() =>
        useStoredState<string>('k', 'initial', { storage: throwingStorage })
      );
      expect(result.current[0]).toBe('initial');

      act(() => {
        result.current[1]('updated');
      });
      expect(result.current[0]).toBe('updated');
    } finally {
      cleanup();
      dom.cleanup();
    }
  });
});

describe('useBrowseViewPrefs', () => {
  it('persists sortField, sortDir, viewMode, and cardSizePx with bounds', () => {
    const dom = setupDomEnvironment();
    try {
      window.localStorage.clear();
      const isValidSort = (raw: string | null): raw is 'name' | 'books' =>
        raw === 'name' || raw === 'books';

      const { result } = renderHook(() =>
        useBrowseViewPrefs({
          sortFieldKey: 'browse_sort_field',
          sortDirKey: 'browse_sort_dir',
          viewModeKey: 'browse_view_mode',
          cardSizeKey: 'browse_card_size',
          defaultSortField: 'name',
          isValidSortField: isValidSort,
        })
      );

      expect(result.current.sortField).toBe('name');
      expect(result.current.sortDir).toBe('asc');
      expect(result.current.viewMode).toBe('grid');
      expect(result.current.cardSizePx).toBe(192);
      expect(result.current.canShrink).toBe(true);
      expect(result.current.canGrow).toBe(true);

      act(() => {
        result.current.setSortField('books');
        result.current.setSortDir('desc');
        result.current.setViewMode('list');
        result.current.growCardSize();
        result.current.growCardSize();
      });

      expect(result.current.sortField).toBe('books');
      expect(result.current.sortDir).toBe('desc');
      expect(result.current.viewMode).toBe('list');
      expect(result.current.cardSizePx).toBe(256);
      expect(result.current.canGrow).toBe(false);
      expect(window.localStorage.getItem('browse_sort_field')).toBe('books');
      expect(window.localStorage.getItem('browse_sort_dir')).toBe('desc');
      expect(window.localStorage.getItem('browse_view_mode')).toBe('list');
      expect(window.localStorage.getItem('browse_card_size')).toBe('256');
    } finally {
      cleanup();
      dom.cleanup();
    }
  });
});

describe('format.ts extended options', () => {
  it('formats bytes in binary IEC and compactHundreds modes without changing default mode', () => {
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(1024 * 1024 * 250)).toBe('250.0 MB');
    expect(formatBytes(1024 * 1024 * 1024 * 2)).toBe('2.00 GB');

    expect(formatBytes(-5, { binary: true })).toBe('0 B');
    expect(formatBytes(Number.NaN, { binary: true })).toBe('0 B');
    expect(formatBytes(512.6, { binary: true })).toBe('513 B');
    expect(formatBytes(1024, { binary: true })).toBe('1.0 KiB');
    expect(formatBytes(1024 * 1024 * 128, { binary: true })).toBe('128 MiB');
    expect(formatBytes(1024 * 1024 * 1024 * 1.5, { binary: true })).toBe('1.5 GiB');
    expect(formatBytes(1024 * 1024 * 1024 * 1024 * 2.25, { binary: true })).toBe('2.3 TiB');

    expect(formatBytes(512, { compactHundreds: true })).toBe('512 B');
    expect(formatBytes(1024 * 1024 * 12.5, { compactHundreds: true })).toBe('12.5 MB');
    expect(formatBytes(1024 * 1024 * 250, { compactHundreds: true })).toBe('250 MB');
    expect(formatBytes(1024 * 1024 * 1024 * 2048, { compactHundreds: true })).toBe('2048 GB');
  });

  it('formats rounded millisecond durations for schedule run summaries', () => {
    expect(formatDurationMs(450, { style: 'minutes_rounded' })).toBe('450ms');
    expect(formatDurationMs(2500, { style: 'minutes_rounded' })).toBe('3s');
    expect(formatDurationMs(59_600, { style: 'minutes_rounded' })).toBe('1m 0s');
    expect(formatDurationMs(125_000, { style: 'minutes_rounded' })).toBe('2m 5s');
    expect(formatDurationMs(2500, { style: 'minutes_full' })).toBe('2.5s');
  });

  it('returns empty string for invalid short dates so callers can fall back to raw input', () => {
    expect(formatShortDate('not-a-date')).toBe('');
    expect(formatShortDate('')).toBe('');
    expect(formatShortDate('2026-12-20T12:00:00.000Z')).toContain('2026');
  });
});
