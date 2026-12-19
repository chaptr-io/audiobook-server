import { describe, expect, test } from 'bun:test';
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
});
