import { describe, expect, test } from 'bun:test';
import {
  clampPageTransitionMs,
  clampSkipSeconds,
  formatShakeIntensityLabel,
  normalizePreferences,
  normalizeShakeIntensity,
  pickMostRecentProgress,
  readStoredPreferences,
  sleepTimerModeFromPrefs,
  sortBookmarksChronologically,
} from '../src/context/player/preferences';
import { VISUAL_THEME_STORAGE_KEY } from '../src/lib/themes';
import type { Bookmark, Progress } from '../src/types/api';

describe('player preferences & helpers', () => {
  test('clampSkipSeconds and clampPageTransitionMs enforce bounds and fallbacks', () => {
    expect(clampSkipSeconds(15, 10)).toBe(15);
    expect(clampSkipSeconds(0, 10)).toBe(1);
    expect(clampSkipSeconds(999, 10)).toBe(300);
    expect(clampSkipSeconds('bad', 10)).toBe(10);

    expect(clampPageTransitionMs(350, 200)).toBe(350);
    expect(clampPageTransitionMs(-10, 200)).toBe(0);
    expect(clampPageTransitionMs(9999, 200)).toBe(2000);
    expect(clampPageTransitionMs(null, 200)).toBe(200);
  });

  test('normalizePreferences fills defaults and clamps out-of-range values', () => {
    const prefs = normalizePreferences({
      rewindSec: 999,
      forwardSec: -5,
      sleepTimerKind: 'minutes',
      sleepTimerMinutes: 30,
      shakeToResetIntensity: 72,
    });

    expect(prefs.rewindSec).toBe(300);
    expect(prefs.forwardSec).toBe(1);
    expect(prefs.sleepTimerKind).toBe('minutes');
    expect(prefs.sleepTimerMinutes).toBe(30);
    expect(prefs.shakeToResetIntensity).toBe(72);
    expect(prefs.searchAllLibraries).toBe(false);

    const allLibsPrefs = normalizePreferences({ searchAllLibraries: true });
    expect(allLibsPrefs.searchAllLibraries).toBe(true);
  });

  test('normalizeShakeIntensity clamps 0..100 and falls back to 50 for non-numbers', () => {
    expect(normalizeShakeIntensity(20)).toBe(20);
    expect(normalizeShakeIntensity(65)).toBe(65);
    expect(normalizeShakeIntensity(-10)).toBe(0);
    expect(normalizeShakeIntensity(150)).toBe(100);
    expect(normalizeShakeIntensity('light')).toBe(50);
    expect(normalizeShakeIntensity(undefined)).toBe(50);
    expect(formatShakeIntensityLabel(10)).toBe('Very light');
    expect(formatShakeIntensityLabel(20)).toBe('Light');
    expect(formatShakeIntensityLabel(50)).toBe('Medium');
    expect(formatShakeIntensityLabel(80)).toBe('Strong');
    expect(formatShakeIntensityLabel(95)).toBe('Very strong');
  });

  test('sleepTimerModeFromPrefs converts prefs to SleepTimerMode', () => {
    const offPrefs = normalizePreferences({ sleepTimerKind: 'off' });
    expect(sleepTimerModeFromPrefs(offPrefs, false)).toEqual({ kind: 'off' });

    const chapterPrefs = normalizePreferences({ sleepTimerKind: 'end_of_chapter' });
    expect(sleepTimerModeFromPrefs(chapterPrefs, false)).toEqual({ kind: 'end_of_chapter' });

    const minPrefs = normalizePreferences({ sleepTimerKind: 'minutes', sleepTimerMinutes: 45 });
    expect(sleepTimerModeFromPrefs(minPrefs, false)).toEqual({
      kind: 'minutes',
      durationSec: 2700,
      endsAtMs: null,
    });
  });

  test('pickMostRecentProgress picks the entry with the latest serverUpdatedAt timestamp', () => {
    expect(pickMostRecentProgress([])).toBeNull();
    const items: Progress[] = [
      {
        bookId: '1',
        isFinished: false,
        finishedAt: null,
        positionSec: 10,
        trackId: 't1',
        clientUpdatedAt: '2026-01-01T10:00:00Z',
        serverUpdatedAt: '2026-01-01T10:00:00Z',
      },
      {
        bookId: '2',
        isFinished: false,
        finishedAt: null,
        positionSec: 20,
        trackId: 't1',
        clientUpdatedAt: '2026-01-02T10:00:00Z',
        serverUpdatedAt: '2026-01-02T10:00:00Z',
      },
      {
        bookId: '3',
        isFinished: false,
        finishedAt: null,
        positionSec: 30,
        trackId: 't1',
        clientUpdatedAt: '2026-01-01T12:00:00Z',
        serverUpdatedAt: '2026-01-01T12:00:00Z',
      },
    ];
    expect(pickMostRecentProgress(items)?.bookId).toBe('2');
  });

  test('sortBookmarksChronologically sorts by createdAt ascending', () => {
    const bookmarks = [
      { id: 'b', positionSec: 120, createdAt: '2026-01-01T00:00:00Z' },
      { id: 'a', positionSec: 30, createdAt: '2026-01-02T00:00:00Z' },
      { id: 'c', positionSec: 120, createdAt: '2025-12-31T00:00:00Z' },
    ] as Bookmark[];
    expect(sortBookmarksChronologically(bookmarks).map((b) => b.id)).toEqual(['c', 'b', 'a']);
  });

  test('readStoredPreferences falls back to stored visual theme when prefs key is absent', () => {
    const store = new Map<string, string>([[VISUAL_THEME_STORAGE_KEY, 'sage-mist']]);
    const prefs = readStoredPreferences({
      getItem: (key: string) => store.get(key) ?? null,
    });
    expect(prefs.theme).toBe('sage-mist');
  });
});
