import type { CSSProperties } from 'react';

export function buildRangeTrackStyle(value: number, min: number, max: number): CSSProperties {
  const span = max - min;
  const pct = span > 0 ? Math.max(0, Math.min(100, ((value - min) / span) * 100)) : 0;
  return {
    background: `linear-gradient(to right, var(--theme-accent, var(--color-amber-500, #f59e0b)) ${pct}%, color-mix(in oklab, var(--color-stone-400, #a8a29e) 28%, var(--color-stone-900, #1c1917)) ${pct}%)`,
    height: '6px',
    borderRadius: '9999px',
  };
}
