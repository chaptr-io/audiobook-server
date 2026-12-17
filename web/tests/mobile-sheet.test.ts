import { describe, expect, it } from 'bun:test';
import {
  CLOSE_EXIT_SPRING_OMEGA,
  computeCloseExitVisualState,
  computeMiniPlayerOpacity,
  computeSheetBackgroundOpacity,
  computeSheetVisualState,
  createVelocityTracker,
  decideSheetTarget,
  EXPAND_SPRING_OMEGA,
  evaluateSpringTrajectory,
  MAX_SPRING_VELOCITY,
  MINI_PLAYER_GLASS_ALPHA,
  SHRINK_SPRING_OMEGA,
  type SheetMorphGeometry,
  sampleSpringTrajectory,
  stepCriticallyDampedSpring,
} from '../src/lib/mobile-sheet';

const SAMPLE_GEOMETRY: SheetMorphGeometry = {
  viewportHeight: 844,
  miniBarHeight: 68,
  miniCover: { left: 12, top: 790, width: 40, height: 40 },
  fullCover: { left: 35, top: 140, width: 320, height: 320 },
};

function simulateSpring(
  initialValue: number,
  target: 0 | 1,
  initialVelocity: number,
  omega: number,
  dtSec = 1 / 60
): { totalMs: number; steps: number; maxValue: number; minValue: number; finalValue: number } {
  let value = initialValue;
  let velocity = initialVelocity;
  let steps = 0;
  let maxValue = value;
  let minValue = value;

  while (steps < 600) {
    const res = stepCriticallyDampedSpring(value, target, velocity, omega, dtSec);
    value = res.value;
    velocity = res.velocity;
    steps += 1;
    maxValue = Math.max(maxValue, value);
    minValue = Math.min(minValue, value);
    if (res.settled) break;
  }

  return {
    totalMs: steps * dtSec * 1000,
    steps,
    maxValue,
    minValue,
    finalValue: value,
  };
}

describe('stepCriticallyDampedSpring', () => {
  it('converges to target 1 and 0 without overshoot from rest', () => {
    const expand = simulateSpring(0, 1, 0, EXPAND_SPRING_OMEGA);
    expect(expand.finalValue).toBe(1);
    expect(expand.maxValue).toBeLessThanOrEqual(1);
    expect(expand.minValue).toBeGreaterThanOrEqual(0);
    expect(expand.totalMs).toBeGreaterThanOrEqual(380);
    expect(expand.totalMs).toBeLessThanOrEqual(500);

    const shrink = simulateSpring(1, 0, 0, SHRINK_SPRING_OMEGA);
    expect(shrink.finalValue).toBe(0);
    expect(shrink.maxValue).toBeLessThanOrEqual(1);
    expect(shrink.minValue).toBeGreaterThanOrEqual(0);
    expect(shrink.totalMs).toBeGreaterThanOrEqual(360);
    expect(shrink.totalMs).toBeLessThanOrEqual(480);

    const closeExit = simulateSpring(0, 1, 0, CLOSE_EXIT_SPRING_OMEGA);
    expect(closeExit.finalValue).toBe(1);
    expect(closeExit.totalMs).toBeLessThanOrEqual(430);
  });

  it('is frame-rate independent between 60Hz and 120Hz timesteps', () => {
    const step60 = stepCriticallyDampedSpring(0.25, 1, 1.2, EXPAND_SPRING_OMEGA, 1 / 60);

    const first120 = stepCriticallyDampedSpring(0.25, 1, 1.2, EXPAND_SPRING_OMEGA, 1 / 120);
    const second120 = stepCriticallyDampedSpring(
      first120.value,
      1,
      first120.velocity,
      EXPAND_SPRING_OMEGA,
      1 / 120
    );

    expect(Math.abs(step60.value - second120.value)).toBeLessThan(1e-6);
    expect(Math.abs(step60.velocity - second120.velocity)).toBeLessThan(1e-6);
  });

  it('clamps ultra-fast flings cleanly at the target boundary', () => {
    const hitTop = stepCriticallyDampedSpring(0.95, 1, 6, EXPAND_SPRING_OMEGA, 1 / 30);
    expect(hitTop).toEqual({ value: 1, velocity: 0, settled: true });

    const hitBottom = stepCriticallyDampedSpring(0.05, 0, -6, SHRINK_SPRING_OMEGA, 1 / 30);
    expect(hitBottom).toEqual({ value: 0, velocity: 0, settled: true });
  });
});

describe('sampleSpringTrajectory & evaluateSpringTrajectory', () => {
  it('samples normalized offsets [0..1] from start to target within ~420-460ms', () => {
    const traj = sampleSpringTrajectory(0, 1, 0, EXPAND_SPRING_OMEGA);
    expect(traj.durationMs).toBeGreaterThanOrEqual(400);
    expect(traj.durationMs).toBeLessThanOrEqual(480);
    expect(traj.samples[0]?.offset).toBe(0);
    expect(traj.samples[0]?.progress).toBe(0);
    expect(traj.samples[traj.samples.length - 1]?.offset).toBe(1);
    expect(traj.samples[traj.samples.length - 1]?.progress).toBe(1);
    expect(traj.samples[traj.samples.length - 1]?.velocity).toBe(0);

    for (let i = 1; i < traj.samples.length; i++) {
      expect(traj.samples[i]!.offset).toBeGreaterThan(traj.samples[i - 1]!.offset);
    }
  });

  it('preserves initial fling velocity for faster arrival', () => {
    const fromRest = sampleSpringTrajectory(0.4, 1, 0, EXPAND_SPRING_OMEGA);
    const flung = sampleSpringTrajectory(0.4, 1, 4.5, EXPAND_SPRING_OMEGA);

    expect(flung.durationMs).toBeLessThan(fromRest.durationMs);
    expect(flung.samples[0]?.velocity).toBe(4.5);
  });

  it('returns 0ms trajectory when already settled at target', () => {
    const settled = sampleSpringTrajectory(1, 1, 0, EXPAND_SPRING_OMEGA);
    expect(settled.durationMs).toBe(0);
    expect(settled.samples).toHaveLength(2);
    expect(evaluateSpringTrajectory(settled, 0)).toEqual({ progress: 1, velocity: 0 });
  });

  it('interpolates mid-flight progress and velocity accurately across elapsedMs', () => {
    const traj = sampleSpringTrajectory(0, 1, 0, EXPAND_SPRING_OMEGA);
    expect(evaluateSpringTrajectory(traj, -10)).toEqual({ progress: 0, velocity: 0 });
    expect(evaluateSpringTrajectory(traj, traj.durationMs + 50)).toEqual({
      progress: 1,
      velocity: 0,
    });

    const mid = evaluateSpringTrajectory(traj, traj.durationMs * 0.35);
    expect(mid.progress).toBeGreaterThan(0.1);
    expect(mid.progress).toBeLessThan(0.95);
    expect(mid.velocity).toBeGreaterThan(0);
  });
});

describe('createVelocityTracker', () => {
  it('measures upward and downward fling velocities within the sliding window', () => {
    const tracker = createVelocityTracker(100, 80);
    tracker.push(0.0, 100);
    tracker.push(0.1, 120);
    tracker.push(0.25, 140);
    tracker.push(0.45, 160);

    const vUp = tracker.getVelocity(165);
    expect(vUp).toBeGreaterThan(6);
    expect(vUp).toBeLessThanOrEqual(MAX_SPRING_VELOCITY);

    tracker.reset();
    tracker.push(0.8, 200);
    tracker.push(0.7, 250);
    tracker.push(0.6, 300);
    expect(tracker.getVelocity(310)).toBeCloseTo(-2.0, 5);
  });

  it('reflects direction reversals over the recent window and decays to 0 after pausing', () => {
    const tracker = createVelocityTracker(100, 80);
    tracker.push(0.9, 100);
    tracker.push(0.6, 150);
    tracker.push(0.5, 210);
    tracker.push(0.65, 260);

    expect(tracker.getVelocity(270)).toBeGreaterThan(0);
    expect(tracker.getVelocity(360)).toBe(0);
  });
});

describe('decideSheetTarget', () => {
  it('uses fling velocity overrides before position thresholds', () => {
    expect(decideSheetTarget(0.1, 1.2, 'expand')).toBe(1);
    expect(decideSheetTarget(0.9, -1.2, 'shrink')).toBe(0);
    expect(decideSheetTarget(0.2, 1.0, 'shrink')).toBe(1);
    expect(decideSheetTarget(0.85, -1.0, 'expand')).toBe(0);
  });

  it('falls back to direction-aware position thresholds for slow releases', () => {
    expect(decideSheetTarget(0.34, 0, 'expand')).toBe(0);
    expect(decideSheetTarget(0.36, 0, 'expand')).toBe(1);

    expect(decideSheetTarget(0.73, 0, 'shrink')).toBe(1);
    expect(decideSheetTarget(0.71, 0, 'shrink')).toBe(0);
  });
});

describe('computeSheetVisualState', () => {
  it('aligns pixel-for-pixel with the mini-player at progress = 0', () => {
    const state = computeSheetVisualState(0, SAMPLE_GEOMETRY);
    const travel = SAMPLE_GEOMETRY.viewportHeight - SAMPLE_GEOMETRY.miniBarHeight;

    expect(state.sheetTranslateY).toBe(travel);
    expect(state.sheetOpacity).toBe(0);
    expect(state.sheetBgOpacity).toBe(0);
    expect(state.miniPlayerOpacity).toBe(1);
    expect(state.bottomNavTranslateY).toBe(0);
    expect(state.scrimOpacity).toBe(0);
    expect(state.contentOpacity).toBe(0);

    expect(state.flyingCover.x).toBe(SAMPLE_GEOMETRY.miniCover.left);
    expect(state.flyingCover.y).toBe(SAMPLE_GEOMETRY.miniCover.top);
    expect(state.flyingCover.scaleX).toBeCloseTo(40 / 320, 6);
    expect(state.flyingCover.scaleY).toBeCloseTo(40 / 320, 6);
  });

  it('aligns pixel-for-pixel with the full sheet at progress = 1', () => {
    const state = computeSheetVisualState(1, SAMPLE_GEOMETRY);

    expect(state.sheetTranslateY).toBe(0);
    expect(state.sheetOpacity).toBe(1);
    expect(state.sheetBgOpacity).toBe(1);
    expect(state.miniPlayerOpacity).toBe(0);
    expect(state.scrimOpacity).toBe(1);
    expect(state.contentOpacity).toBe(1);

    expect(state.flyingCover.x).toBe(SAMPLE_GEOMETRY.fullCover.left);
    expect(state.flyingCover.y).toBe(SAMPLE_GEOMETRY.fullCover.top);
    expect(state.flyingCover.scaleX).toBe(1);
    expect(state.flyingCover.scaleY).toBe(1);
  });

  it('keeps header and content opaque during top of swipe-down and fades cleanly mid-flight', () => {
    const early = computeSheetVisualState(0.25, SAMPLE_GEOMETRY);
    const mid = computeSheetVisualState(0.5, SAMPLE_GEOMETRY);
    const topSwipe = computeSheetVisualState(0.78, SAMPLE_GEOMETRY);
    const nearTop = computeSheetVisualState(0.85, SAMPLE_GEOMETRY);

    expect(early.sheetOpacity).toBe(1);
    expect(early.contentOpacity).toBe(0);

    expect(mid.contentOpacity).toBeGreaterThan(0);
    expect(mid.contentOpacity).toBeLessThan(1);
    expect(mid.flyingCover.x).toBeCloseTo((12 + 35) / 2, 5);
    expect(mid.flyingCover.y).toBeCloseTo((790 + 140) / 2, 5);

    expect(topSwipe.contentOpacity).toBe(1);
    expect(nearTop.contentOpacity).toBe(1);
    expect(early.sheetClipBottom).toBe(0);
  });

  it('stops flush at the top of the docked mini-player and slides bottom nav 1:1', () => {
    const dockedGeometry: SheetMorphGeometry = {
      viewportHeight: 844,
      miniBarHeight: 68,
      bottomNavHeight: 62,
      miniBarBottomInset: 62,
      miniCover: { left: 12, top: 728, width: 40, height: 40 },
      fullCover: { left: 35, top: 140, width: 320, height: 320 },
    };

    const collapsed = computeSheetVisualState(0, dockedGeometry);
    // Exact top of mini bar = 844 - 62 (nav) - 68 (mini bar) = 714
    expect(collapsed.sheetTranslateY).toBe(714);
    expect(collapsed.bottomNavTranslateY).toBe(0);
    expect(collapsed.miniPlayerOpacity).toBe(1);
    expect(collapsed.sheetClipBottom).toBe(776);

    const mid = computeSheetVisualState(0.5, dockedGeometry);
    expect(mid.sheetTranslateY).toBe(357);
    expect(mid.bottomNavTranslateY).toBe(31);
    expect(mid.miniPlayerOpacity).toBe(0);
    expect(mid.sheetClipBottom).toBe(388);

    const expanded = computeSheetVisualState(1, dockedGeometry);
    expect(expanded.sheetTranslateY).toBe(0);
    expect(expanded.bottomNavTranslateY).toBe(62);
    expect(expanded.miniPlayerOpacity).toBe(0);
    expect(expanded.sheetClipBottom).toBe(0);
  });

  it('maintains monotonic SRC_OVER combined glass opacity without flashing brighter', () => {
    const glass = MINI_PLAYER_GLASS_ALPHA;
    let prevCombined = glass;
    for (let step = 0; step <= 100; step += 1) {
      const p = step / 100;
      const aSheet = computeSheetBackgroundOpacity(p, glass);
      const aMini = computeMiniPlayerOpacity(p) * glass;
      const combined = aSheet + aMini * (1 - aSheet);
      expect(combined).toBeGreaterThanOrEqual(glass - 0.001);
      expect(combined).toBeGreaterThanOrEqual(prevCombined - 0.001);
      prevCombined = combined;
    }
  });
});

describe('computeCloseExitVisualState', () => {
  it('slides, gently scales, and fades sheet and scrim across [0, 1]', () => {
    const start = computeCloseExitVisualState(0, 800);
    expect(start.sheetTranslateY).toBe(0);
    expect(start.sheetScale).toBe(1);
    expect(start.sheetOpacity).toBe(1);
    expect(start.scrimOpacity).toBe(1);

    const mid = computeCloseExitVisualState(0.5, 800);
    expect(mid.sheetTranslateY).toBe(400);
    expect(mid.sheetScale).toBeCloseTo(0.98, 5);
    expect(mid.scrimOpacity).toBe(0.5);

    const end = computeCloseExitVisualState(1, 800);
    expect(end.sheetTranslateY).toBe(800);
    expect(end.sheetScale).toBeCloseTo(0.96, 5);
    expect(end.sheetOpacity).toBe(0);
    expect(end.scrimOpacity).toBe(0);
  });
});
