export const EXPAND_SPRING_OMEGA = 20.0;
export const SHRINK_SPRING_OMEGA = 21.5;
export const CLOSE_EXIT_SPRING_OMEGA = 24.5;

export const SPRING_POSITION_EPSILON = 0.002;
export const SPRING_VELOCITY_EPSILON = 0.025;
export const FLING_VELOCITY_THRESHOLD = 0.85;
export const MAX_SPRING_VELOCITY = 8;
export const MINI_PLAYER_GLASS_ALPHA = 0.8;
export const SHEET_VISIBILITY_EPSILON = 0.0005;

export interface CoverRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface SheetMorphGeometry {
  viewportHeight: number;
  miniBarHeight: number;
  bottomNavHeight?: number;
  miniBarBottomInset?: number;
  miniCover: CoverRect;
  fullCover: CoverRect;
}

export interface SpringStepResult {
  value: number;
  velocity: number;
  settled: boolean;
}

export interface SpringSample {
  offset: number;
  timeMs: number;
  progress: number;
  velocity: number;
}

export interface SpringTrajectory {
  durationMs: number;
  samples: SpringSample[];
}

export interface SheetVisualState {
  progress: number;
  scrimOpacity: number;
  sheetTranslateY: number;
  sheetClipBottom: number;
  sheetOpacity: number;
  sheetBgOpacity: number;
  contentOpacity: number;
  miniPlayerOpacity: number;
  bottomNavTranslateY: number;
  flyingCover: {
    x: number;
    y: number;
    scaleX: number;
    scaleY: number;
  };
}

export interface CloseExitVisualState {
  sheetTranslateY: number;
  sheetScale: number;
  sheetOpacity: number;
  scrimOpacity: number;
}

export interface VelocityTracker {
  push: (progress: number, timeMs: number) => void;
  getVelocity: (nowMs?: number) => number;
  reset: () => void;
}

export function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function smoothstep(edge0: number, edge1: number, x: number): number {
  if (edge1 === edge0) return x >= edge1 ? 1 : 0;
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

/**
 * Exact closed-form analytical step for a critically-damped harmonic oscillator:
 * x'' + 2*omega*x' + omega^2*x = 0.
 * Frame-rate independent and clamps overshoot past [0, 1] on fast flings.
 */
export function stepCriticallyDampedSpring(
  value: number,
  target: number,
  velocity: number,
  omega: number,
  dtSec: number
): SpringStepResult {
  const dt = Math.min(0.05, Math.max(0.001, dtSec));
  const x0 = value - target;
  const exp = Math.exp(-omega * dt);
  const vTerm = velocity + omega * x0;
  const nextX = (x0 + vTerm * dt) * exp;
  const nextVelocity = (velocity - omega * vTerm * dt) * exp;
  const nextValue = target + nextX;

  if (target === 0 && nextValue <= 0) {
    return { value: 0, velocity: 0, settled: true };
  }
  if (target === 1 && nextValue >= 1) {
    return { value: 1, velocity: 0, settled: true };
  }

  if (
    Math.abs(nextValue - target) <= SPRING_POSITION_EPSILON &&
    Math.abs(nextVelocity) <= SPRING_VELOCITY_EPSILON
  ) {
    return { value: target, velocity: 0, settled: true };
  }

  return {
    value: nextValue,
    velocity: nextVelocity,
    settled: false,
  };
}

/**
 * Pre-samples a critically-damped spring trajectory into normalized WAAPI keyframe
 * offsets [0..1] so animations can run entirely on the GPU compositor thread.
 */
export function sampleSpringTrajectory(
  fromProgress: number,
  target: 0 | 1,
  initialVelocity: number,
  omega: number,
  sampleStepMs = 16
): SpringTrajectory {
  const start = clamp01(fromProgress);
  const stepMs = Math.max(4, sampleStepMs);

  if (
    Math.abs(start - target) <= SPRING_POSITION_EPSILON &&
    Math.abs(initialVelocity) <= SPRING_VELOCITY_EPSILON
  ) {
    return {
      durationMs: 0,
      samples: [
        { offset: 0, timeMs: 0, progress: target, velocity: 0 },
        { offset: 1, timeMs: 0, progress: target, velocity: 0 },
      ],
    };
  }

  const rawSamples: Array<{ timeMs: number; progress: number; velocity: number }> = [
    { timeMs: 0, progress: start, velocity: initialVelocity },
  ];

  let value = start;
  let velocity = initialVelocity;
  let elapsedMs = 0;

  while (elapsedMs < 700) {
    elapsedMs += stepMs;
    const next = stepCriticallyDampedSpring(value, target, velocity, omega, stepMs / 1000);
    value = next.value;
    velocity = next.velocity;
    rawSamples.push({
      timeMs: elapsedMs,
      progress: value,
      velocity,
    });
    if (next.settled) break;
  }

  const last = rawSamples[rawSamples.length - 1]!;
  if (last.progress !== target || last.velocity !== 0) {
    last.progress = target;
    last.velocity = 0;
  }

  const durationMs = elapsedMs;
  const samples: SpringSample[] = rawSamples.map((s, idx) => ({
    offset: idx === 0 ? 0 : idx === rawSamples.length - 1 ? 1 : s.timeMs / durationMs,
    timeMs: s.timeMs,
    progress: s.progress,
    velocity: s.velocity,
  }));

  return { durationMs, samples };
}

/**
 * Interpolates exact (progress, velocity) at a given elapsed time along a
 * pre-sampled spring trajectory for glitch-free mid-flight touch interruption.
 */
export function evaluateSpringTrajectory(
  trajectory: SpringTrajectory,
  elapsedMs: number
): { progress: number; velocity: number } {
  const { samples, durationMs } = trajectory;
  if (samples.length === 0) {
    return { progress: 0, velocity: 0 };
  }
  const first = samples[0]!;
  const last = samples[samples.length - 1]!;
  if (durationMs <= 0 || elapsedMs >= durationMs) {
    return { progress: last.progress, velocity: last.velocity };
  }
  if (elapsedMs <= 0) {
    return { progress: first.progress, velocity: first.velocity };
  }

  for (let i = 1; i < samples.length; i++) {
    const b = samples[i]!;
    if (elapsedMs <= b.timeMs) {
      const a = samples[i - 1]!;
      const span = Math.max(1e-6, b.timeMs - a.timeMs);
      const t = clamp01((elapsedMs - a.timeMs) / span);
      return {
        progress: lerp(a.progress, b.progress, t),
        velocity: lerp(a.velocity, b.velocity, t),
      };
    }
  }

  return { progress: last.progress, velocity: last.velocity };
}

/**
 * Sliding-window touch velocity tracker in progress-units per second.
 */
export function createVelocityTracker(windowMs = 100, idleResetMs = 80): VelocityTracker {
  const samples: Array<{ progress: number; timeMs: number }> = [];

  return {
    push(progress: number, timeMs: number) {
      if (!Number.isFinite(progress) || !Number.isFinite(timeMs)) return;
      const last = samples[samples.length - 1];
      if (last && timeMs <= last.timeMs) {
        last.progress = progress;
        return;
      }
      samples.push({ progress, timeMs });
      while (samples.length > 2 && timeMs - samples[1]!.timeMs > windowMs) {
        samples.shift();
      }
    },

    getVelocity(nowMs?: number): number {
      if (samples.length < 2) return 0;
      const last = samples[samples.length - 1]!;
      if (nowMs !== undefined && nowMs - last.timeMs > idleResetMs) {
        return 0;
      }
      const first = samples[0]!;
      const dtSec = (last.timeMs - first.timeMs) / 1000;
      if (dtSec <= 0) return 0;
      const raw = (last.progress - first.progress) / dtSec;
      return Math.min(MAX_SPRING_VELOCITY, Math.max(-MAX_SPRING_VELOCITY, raw));
    },

    reset() {
      samples.length = 0;
    },
  };
}

export function decideSheetTarget(
  progress: number,
  velocity: number,
  intent: 'expand' | 'shrink'
): 0 | 1 {
  if (velocity >= FLING_VELOCITY_THRESHOLD) return 1;
  if (velocity <= -FLING_VELOCITY_THRESHOLD) return 0;
  if (intent === 'expand') {
    return progress >= 0.35 ? 1 : 0;
  }
  return progress <= 0.72 ? 0 : 1;
}

export function computeMiniPlayerOpacity(progress: number): number {
  return 1 - smoothstep(0, 0.1, clamp01(progress));
}

export function computeBottomNavTranslateY(progress: number, bottomNavHeight: number): number {
  return Math.max(0, bottomNavHeight) * clamp01(progress);
}

/**
 * Porter-Duff `SRC_OVER` compensated background opacity for the morphing sheet.
 * Keeps the combined opacity of the sheet over the translucent mini-player bar
 * monotonically at `glassAlpha -> 1` during the `0.0..0.10` crossfade so the
 * background behind the bar never flashes brighter before settling.
 */
export function computeSheetBackgroundOpacity(
  progress: number,
  glassAlpha = MINI_PLAYER_GLASS_ALPHA
): number {
  const p = clamp01(progress);
  const safeGlass = clamp01(glassAlpha);
  const targetAlpha = lerp(safeGlass, 1, smoothstep(0, 0.55, p));
  const miniBgAlpha = computeMiniPlayerOpacity(p) * safeGlass;
  if (miniBgAlpha >= 1) return 0;
  return clamp01((targetAlpha - miniBgAlpha) / (1 - miniBgAlpha));
}

export function computeSheetTravelDistance(geometry: SheetMorphGeometry): number {
  const viewportH = geometry.viewportHeight > 0 ? geometry.viewportHeight : 800;
  const bottomNavH = Math.max(0, Math.min(viewportH, geometry.bottomNavHeight ?? 0));
  const miniH = Math.max(0, Math.min(viewportH - bottomNavH, geometry.miniBarHeight));
  return Math.max(1, viewportH - bottomNavH - miniH);
}

export function computeSheetVisualState(
  rawProgress: number,
  geometry: SheetMorphGeometry
): SheetVisualState {
  const p = clamp01(rawProgress);
  const viewportH = geometry.viewportHeight > 0 ? geometry.viewportHeight : 800;
  const bottomNavH = Math.max(
    0,
    Math.min(viewportH, geometry.bottomNavHeight ?? geometry.miniBarBottomInset ?? 0)
  );
  const bottomInset = Math.max(0, Math.min(viewportH, geometry.miniBarBottomInset ?? 0));
  const travel = computeSheetTravelDistance(geometry);

  const sheetTranslateY = (1 - p) * travel;
  const sheetClipBottom = bottomInset > 0 ? sheetTranslateY + (1 - p) * bottomInset : 0;
  const sheetOpacity = p <= SHEET_VISIBILITY_EPSILON ? 0 : 1;
  const sheetBgOpacity = computeSheetBackgroundOpacity(p);
  const scrimOpacity = p;
  const contentOpacity = smoothstep(0.25, 0.78, p);
  const miniPlayerOpacity = computeMiniPlayerOpacity(p);
  const bottomNavTranslateY = computeBottomNavTranslateY(p, bottomNavH);

  const fullW = Math.max(1, geometry.fullCover.width);
  const fullH = Math.max(1, geometry.fullCover.height);
  const x = lerp(geometry.miniCover.left, geometry.fullCover.left, p);
  const y = lerp(geometry.miniCover.top, geometry.fullCover.top, p);
  const w = lerp(geometry.miniCover.width, fullW, p);
  const h = lerp(geometry.miniCover.height, fullH, p);

  return {
    progress: p,
    scrimOpacity,
    sheetTranslateY,
    sheetClipBottom,
    sheetOpacity,
    sheetBgOpacity,
    contentOpacity,
    miniPlayerOpacity,
    bottomNavTranslateY,
    flyingCover: {
      x,
      y,
      scaleX: w / fullW,
      scaleY: h / fullH,
    },
  };
}

export function computeCloseExitVisualState(
  rawExitProgress: number,
  viewportHeight: number
): CloseExitVisualState {
  const e = clamp01(rawExitProgress);
  const vh = viewportHeight > 0 ? viewportHeight : 800;

  return {
    sheetTranslateY: e * vh,
    sheetScale: 1 - e * 0.04,
    sheetOpacity: 1 - smoothstep(0.55, 1.0, e),
    scrimOpacity: 1 - e,
  };
}
