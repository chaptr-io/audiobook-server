import { useState } from 'react';
import { formatDurationLong } from '../../../lib/format';
import type { WeekdayListeningBucket } from '../../../types/api';

interface WeekdayBarChartProps {
  buckets: WeekdayListeningBucket[];
}

export function WeekdayBarChart({ buckets }: WeekdayBarChartProps) {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);
  const maxAvg = Math.max(...buckets.map((b) => b.avgSeconds), 1);
  const active = hoveredIdx !== null ? (buckets[hoveredIdx] ?? null) : null;

  return (
    <div className="space-y-2.5 select-none">
      <div className="flex min-h-[18px] items-center justify-between gap-2 text-xs">
        {active ? (
          <span className="text-stone-200">
            <span className="theme-accent-2-text font-semibold">{active.label}</span>
            {' • '}
            {active.avgSeconds > 0
              ? `${formatDurationLong(active.avgSeconds)} avg (${formatDurationLong(active.totalSeconds)} total)`
              : 'No listening'}
          </span>
        ) : (
          <span className="text-stone-500">Average on active listening days</span>
        )}
      </div>

      <div
        className="grid h-32 grid-cols-7 items-end gap-2 pt-2"
        onMouseLeave={() => setHoveredIdx(null)}
      >
        {buckets.map((day, idx) => {
          const pct = day.avgSeconds > 0 ? Math.max(8, (day.avgSeconds / maxAvg) * 100) : 0;
          const mins = Math.round(day.avgSeconds / 60);
          const isHovered = hoveredIdx === idx;
          return (
            <button
              key={day.dayIndex}
              type="button"
              onMouseEnter={() => setHoveredIdx(idx)}
              onClick={() => setHoveredIdx(idx)}
              aria-label={`${day.label}: ${mins} minutes average`}
              className="flex h-full flex-col items-center justify-end gap-1.5 focus:outline-none"
            >
              <span className="text-[10px] font-medium text-stone-400">
                {mins > 0 ? `${mins}m` : '—'}
              </span>
              <div className="flex h-20 w-full items-end justify-center">
                <div
                  className={`w-full max-w-[30px] rounded-t-md transition-all ${
                    day.avgSeconds === 0
                      ? 'h-1 bg-stone-800/70'
                      : isHovered
                        ? 'theme-accent-2-bar'
                        : 'theme-accent-2-bar opacity-80'
                  }`}
                  style={day.avgSeconds > 0 ? { height: `${pct}%` } : undefined}
                />
              </div>
              <span
                className={`text-[11px] font-medium ${
                  isHovered ? 'text-stone-100' : 'text-stone-400'
                }`}
              >
                {day.label}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
