import { describe, expect, it } from 'bun:test';
import {
  computeHighlightTimeSec,
  createHighlightTimeStabilizer,
  createReaderTapController,
  DEFAULT_BACKWARD_JITTER_TOLERANCE_SEC,
  DEFAULT_HIGHLIGHT_LEAD_SEC,
  type EbookAlignmentCue,
  findCueAtTextOffset,
  findCueAtTime,
} from '../src/lib/ebook-alignment';

const SAMPLE_CUES: EbookAlignmentCue[] = [
  {
    id: 0,
    href: 'ch1.xhtml',
    spineIndex: 0,
    text: 'We all live on balls of dirt.',
    charStart: 0,
    charEnd: 29,
    startSec: 5.0,
    endSec: 9.2,
    score: 0.95,
  },
  {
    id: 1,
    href: 'ch1.xhtml',
    spineIndex: 0,
    text: 'Rocky planets orbit stable stars.',
    charStart: 30,
    charEnd: 63,
    startSec: 10.0,
    endSec: 14.5,
    score: 0.92,
  },
  {
    id: 2,
    href: 'ch2.xhtml',
    spineIndex: 1,
    text: 'Chapter Two begins here.',
    charStart: 0,
    charEnd: 24,
    startSec: 20.0,
    endSec: 23.0,
    score: 0.98,
  },
];

describe('ebook-alignment lookup', () => {
  it('finds the active cue by playback time via binary search', () => {
    expect(findCueAtTime(SAMPLE_CUES, 2.0)).toBeNull();
    expect(findCueAtTime(SAMPLE_CUES, 7.5)?.id).toBe(0);
    expect(findCueAtTime(SAMPLE_CUES, 9.6)?.id).toBe(0); // within grace window
    expect(findCueAtTime(SAMPLE_CUES, 12.1)?.id).toBe(1);
    expect(findCueAtTime(SAMPLE_CUES, 17.0)).toBeNull(); // beyond grace window
    expect(findCueAtTime(SAMPLE_CUES, 21.5)?.id).toBe(2);
  });

  it('finds the matching cue by spine index and character offset', () => {
    expect(findCueAtTextOffset(SAMPLE_CUES, 0, 12)?.id).toBe(0);
    expect(findCueAtTextOffset(SAMPLE_CUES, 0, 45)?.id).toBe(1);
    expect(findCueAtTextOffset(SAMPLE_CUES, 1, 5)?.id).toBe(2);
    expect(findCueAtTextOffset(SAMPLE_CUES, 3, 5)).toBeNull();
  });

  it('computes highlight time with rate-scaled visual lead and clamped wall elapsed time', () => {
    expect(
      computeHighlightTimeSec({
        baseTimeSec: 10,
        elapsedWallSec: 0.1,
        playbackRate: 1,
      })
    ).toBeCloseTo(10 + (0.1 + DEFAULT_HIGHLIGHT_LEAD_SEC), 6);

    // Lead and elapsed time both scale with playback speed
    expect(
      computeHighlightTimeSec({
        baseTimeSec: 10,
        elapsedWallSec: 0.1,
        playbackRate: 2,
      })
    ).toBeCloseTo(10 + (0.1 + DEFAULT_HIGHLIGHT_LEAD_SEC) * 2, 6);

    // Clamps runaway elapsed time (e.g. backgrounded tab) to 3s
    expect(
      computeHighlightTimeSec({
        baseTimeSec: 10,
        elapsedWallSec: 30,
        playbackRate: 1,
      })
    ).toBeCloseTo(10 + (3 + DEFAULT_HIGHLIGHT_LEAD_SEC), 6);

    // Supports explicit offset and invalid rate fallback
    expect(
      computeHighlightTimeSec({
        baseTimeSec: 10,
        elapsedWallSec: 0,
        playbackRate: 0,
        leadWallSec: 0.25,
        offsetSec: -0.1,
      })
    ).toBeCloseTo(10.15, 6);
  });
});

describe('createHighlightTimeStabilizer', () => {
  it('prevents highlight bounce-back across a cue boundary when a lagged player tick arrives', () => {
    const stabilizer = createHighlightTimeStabilizer();

    // Wall-clock interpolation crosses into cue 1 (starts at 10.0s)
    const beforeTick = computeHighlightTimeSec({
      baseTimeSec: 8.85,
      elapsedWallSec: 0.98,
      playbackRate: 1,
    });
    const stabilizedBefore = stabilizer.update(beforeTick, 1);
    expect(findCueAtTime(SAMPLE_CUES, stabilizedBefore)?.id).toBe(1);

    // Next player tick arrives with ~120ms bridge/render lag, dipping rawHighlightTime below 10.0s
    const afterLaggedTick = computeHighlightTimeSec({
      baseTimeSec: 9.7,
      elapsedWallSec: 0.016,
      playbackRate: 1,
    });
    expect(afterLaggedTick).toBeLessThan(10.0);
    expect(findCueAtTime(SAMPLE_CUES, afterLaggedTick)?.id).toBe(0);

    // Stabilizer holds the highlight on cue 1 instead of bouncing back to cue 0
    const stabilizedAfter = stabilizer.update(afterLaggedTick, 1);
    expect(stabilizedAfter).toBeCloseTo(stabilizedBefore, 6);
    expect(findCueAtTime(SAMPLE_CUES, stabilizedAfter)?.id).toBe(1);

    // Once raw time catches up past the held value, it resumes advancing normally
    const caughtUp = stabilizer.update(10.45, 1);
    expect(caughtUp).toBeCloseTo(10.45, 6);
  });

  it('scales backward jitter tolerance with playback rate and allows genuine backward seeks', () => {
    const stabilizer = createHighlightTimeStabilizer(DEFAULT_BACKWARD_JITTER_TOLERANCE_SEC);

    expect(stabilizer.update(20.0, 2)).toBe(20.0);
    // At 2x speed, a 2.0s audio dip is within 1.25s * 2 = 2.5s wall-clock jitter tolerance
    expect(stabilizer.update(18.0, 2)).toBe(20.0);
    // A larger backward jump (e.g. rewind button) applies immediately
    expect(stabilizer.update(12.0, 2)).toBe(12.0);
  });

  it('resets cleanly on pause/resume or explicit double-tap seed', () => {
    const stabilizer = createHighlightTimeStabilizer();

    expect(stabilizer.update(10.5, 1)).toBe(10.5);
    // Pause reset allows smart-rewind (e.g. 0.8s back) to take effect immediately on resume
    stabilizer.reset();
    expect(stabilizer.update(9.7, 1)).toBe(9.7);

    // Double-tap on an earlier sentence seeds the stabilizer at that sentence
    stabilizer.reset(5.0);
    expect(stabilizer.update(5.1, 1)).toBe(5.1);
  });

  it('handles non-finite values without corrupting state', () => {
    const stabilizer = createHighlightTimeStabilizer();
    expect(stabilizer.update(Number.NaN, 1)).toBe(0);
    expect(stabilizer.update(12.0, 1)).toBe(12.0);
    expect(stabilizer.update(Number.POSITIVE_INFINITY, 1)).toBe(12.0);
  });
});

describe('createReaderTapController', () => {
  function createHarness(alignmentEnabled = true) {
    let clock = 1000;
    let nextTimerId = 1;
    const timers = new Map<number, () => void>();
    const singleTaps: Array<[number, number]> = [];
    const doubleTaps: Array<[number, number]> = [];

    const controller = createReaderTapController({
      hasAlignment: () => alignmentEnabled,
      onSingleTap: (x, y) => singleTaps.push([x, y]),
      onDoubleTap: (x, y) => doubleTaps.push([x, y]),
      delayMs: 300,
      maxDistancePx: 40,
      now: () => clock,
      schedule: (cb) => {
        const id = nextTimerId++;
        timers.set(id, cb);
        return id;
      },
      cancelSchedule: (id) => {
        timers.delete(id);
      },
    });

    return {
      controller,
      singleTaps,
      doubleTaps,
      advance: (ms: number) => {
        clock += ms;
      },
      flushTimers: () => {
        const pending = Array.from(timers.values());
        timers.clear();
        for (const cb of pending) cb();
      },
      pendingCount: () => timers.size,
    };
  }

  it('requires a double tap to trigger audio sync and treats a single tap as chrome toggle', () => {
    const h = createHarness(true);
    h.controller.handleTap(120, 240, false);
    expect(h.singleTaps).toEqual([]);
    expect(h.doubleTaps).toEqual([]);
    expect(h.pendingCount()).toBe(1);

    h.advance(310);
    h.flushTimers();
    expect(h.singleTaps).toEqual([[120, 240]]);
    expect(h.doubleTaps).toEqual([]);
  });

  it('fires double tap and cancels single tap even if browser selects word on second click', () => {
    const h = createHarness(true);
    h.controller.handleTap(120, 240, false);
    h.advance(180);
    // Second tap often carries a browser word selection from double-click
    h.controller.handleTap(126, 244, true);

    expect(h.pendingCount()).toBe(0);
    expect(h.singleTaps).toEqual([]);
    expect(h.doubleTaps).toEqual([[126, 244]]);
  });

  it('ignores single taps when text is already selected', () => {
    const h = createHarness(true);
    h.controller.handleTap(120, 240, true);
    expect(h.pendingCount()).toBe(0);
    expect(h.singleTaps).toEqual([]);
    expect(h.doubleTaps).toEqual([]);
  });

  it('does not treat two far-apart taps as a double tap', () => {
    const h = createHarness(true);
    h.controller.handleTap(50, 50, false);
    h.advance(150);
    h.controller.handleTap(200, 200, false);

    expect(h.doubleTaps).toEqual([]);
    expect(h.pendingCount()).toBe(1);
    h.flushTimers();
    expect(h.singleTaps).toEqual([[200, 200]]);
  });

  it('toggles chrome immediately without delay when no alignment is loaded', () => {
    const h = createHarness(false);
    h.controller.handleTap(100, 150, false);
    expect(h.singleTaps).toEqual([[100, 150]]);
    expect(h.pendingCount()).toBe(0);
  });

  it('cancels pending single tap on dispose', () => {
    const h = createHarness(true);
    h.controller.handleTap(100, 150, false);
    expect(h.pendingCount()).toBe(1);
    h.controller.dispose();
    expect(h.pendingCount()).toBe(0);
  });
});
