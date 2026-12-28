import { describe, expect, test } from 'bun:test';
import { accumulateSkipDelta, formatSkipPillLabel } from '../src/components/player/skip-feedback';
import {
  clampScrubValue,
  computeScrubValueFromClientX,
  DEFAULT_SCRUB_CANCEL_DISTANCE_PX,
  isVerticalDragCancelled,
  shouldShowWavyTrack,
} from '../src/components/player/ThumbOnlyScrubber';

describe('ThumbOnlyScrubber helpers', () => {
  test('clampScrubValue clamps to [0, max] and snaps to step', () => {
    expect(clampScrubValue(-10, 100, 0.5)).toBe(0);
    expect(clampScrubValue(150, 100, 0.5)).toBe(100);
    expect(clampScrubValue(12.3, 100, 0.5)).toBe(12.5);
    expect(clampScrubValue(12.2, 100, 0.5)).toBe(12);
    expect(clampScrubValue(50, 0, 0.5)).toBe(0);
  });

  test('computeScrubValueFromClientX maps pointer X within and outside track bounds', () => {
    // Track from x=100 to x=300 (width=200), max=1000s
    expect(computeScrubValueFromClientX(100, 100, 200, 1000)).toBe(0);
    expect(computeScrubValueFromClientX(200, 100, 200, 1000)).toBe(500);
    expect(computeScrubValueFromClientX(300, 100, 200, 1000)).toBe(1000);
    expect(computeScrubValueFromClientX(50, 100, 200, 1000)).toBe(0);
    expect(computeScrubValueFromClientX(450, 100, 200, 1000)).toBe(1000);
  });

  test('isVerticalDragCancelled triggers only beyond threshold from track center', () => {
    // Track top=100, height=16 => centerY=108
    expect(isVerticalDragCancelled(108, 100, 16)).toBe(false);
    expect(isVerticalDragCancelled(108 + DEFAULT_SCRUB_CANCEL_DISTANCE_PX, 100, 16)).toBe(false);
    expect(isVerticalDragCancelled(108 + DEFAULT_SCRUB_CANCEL_DISTANCE_PX + 1, 100, 16)).toBe(true);
    expect(isVerticalDragCancelled(108 - DEFAULT_SCRUB_CANCEL_DISTANCE_PX - 1, 100, 16)).toBe(true);
  });

  test('shouldShowWavyTrack only enables wavy track when playing, unlocked, and progressed', () => {
    expect(shouldShowWavyTrack(true, false, 25)).toBe(true);
    expect(shouldShowWavyTrack(false, false, 25)).toBe(false);
    expect(shouldShowWavyTrack(true, true, 25)).toBe(false);
    expect(shouldShowWavyTrack(true, false, 0)).toBe(false);
    expect(shouldShowWavyTrack(true, false, Number.NaN)).toBe(false);
  });

  test('accumulateSkipDelta sums consecutive skips and clears when netting to zero', () => {
    expect(accumulateSkipDelta(null, 15)).toBe(15);
    expect(accumulateSkipDelta(15, 15)).toBe(30);
    expect(accumulateSkipDelta(60, -15)).toBe(45);
    expect(accumulateSkipDelta(-60, 15)).toBe(-45);
    expect(accumulateSkipDelta(15, -15)).toBeNull();
    expect(accumulateSkipDelta(15, -30)).toBe(-15);
    expect(accumulateSkipDelta(null, 0)).toBeNull();
    expect(accumulateSkipDelta(15, Number.NaN)).toBe(15);
  });

  test('formatSkipPillLabel formats seconds, exact minutes, and mixed durations', () => {
    expect(formatSkipPillLabel(null)).toBeNull();
    expect(formatSkipPillLabel(0)).toBeNull();
    expect(formatSkipPillLabel(Number.NaN)).toBeNull();
    expect(formatSkipPillLabel(10)).toBe('+10');
    expect(formatSkipPillLabel(-15)).toBe('-15');
    expect(formatSkipPillLabel(45)).toBe('+45');
    expect(formatSkipPillLabel(60)).toBe('+1m');
    expect(formatSkipPillLabel(-300)).toBe('-5m');
    expect(formatSkipPillLabel(75)).toBe('+1m15s');
    expect(formatSkipPillLabel(-150)).toBe('-2m30s');
  });
});
