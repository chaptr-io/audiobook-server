import { useState } from 'react';
import { formatDurationLong } from '../../../lib/format';
import type { HourlyListeningBucket } from '../../../types/api';

interface HourlyActivityChartProps {
  buckets: HourlyListeningBucket[];
}

export function HourlyActivityChart({ buckets }: HourlyActivityChartProps) {
  const [hoveredHour, setHoveredHour] = useState<number | null>(null);
  const maxSec = Math.max(...buckets.map((b) => b.seconds), 1);
  const peakBucket = buckets.reduce<HourlyListeningBucket | null>(
    (best, cur) => (cur.seconds > (best?.seconds ?? 0) ? cur : best),
    null
  );
  const active = hoveredHour !== null ? buckets[hoveredHour] ?? null : null;

  return (
    <div className="space-y-2.5 select-none">
      <div className="flex min-h-[18px] items-center justify-between gap-2 text-xs">
        {active ? (
          <span className="text-stone-200">
            <span className="font-semibold text-amber-300">{active.label}</span>
            {' • '}
            {active.seconds > 0 ? formatDurationLong(active.seconds) : '0 min'}
            {active.percentage > 0 ? ` (${active.percentage}%)` : ''}
          </span>
        ) : peakBucket && peakBucket.seconds > 0 ? (
          <span className="text-stone-400">
            Peak hour:{' '}
            <span className="font-semibold text-amber-300">{peakBucket.label}</span> (
            {peakBucket.percentage}%)
          </span>
        ) : (
          <span className="text-stone-500">No hourly listening data yet</span>
        )}
      </div>

      <div
        className="grid h-28 grid-cols-24 items-end gap-1 pt-2"
        onMouseLeave={() => setHoveredHour(null)}
      >
        {buckets.map((b) => {
          const pct = b.seconds > 0 ? Math.max(6, (b.seconds / maxSec) * 100) : 2;
          const isPeak = peakBucket?.hour === b.hour && b.seconds > 0;
          const isHovered = hoveredHour === b.hour;
          return (
            <button
              key={b.hour}
              type="button"
              onMouseEnter={() => setHoveredHour(b.hour)}
              onClick={() => setHoveredHour(b.hour)}
              aria-label={`${b.label}: ${formatDurationLong(b.seconds)}`}
              className="group flex h-full flex-col items-center justify-end focus:outline-none"
            >
              <div
                className={`w-full rounded-t-sm transition-all ${
                  b.seconds === 0
                    ? 'bg-stone-800/60'
                    : isHovered
                      ? 'bg-amber-300'
                      : isPeak
                        ? 'bg-amber-400'
                        : 'bg-amber-500/65 group-hover:bg-amber-400'
                }`}
                style={{ height: `${pct}%` }}
              />
            </button>
          );
        })}
      </div>

      <div className="flex items-center justify-between text-[10px] text-stone-500">
        <span>12a</span>
        <span>6a</span>
        <span>12p</span>
        <span>6p</span>
        <span>11p</span>
      </div>
    </div>
  );
}
