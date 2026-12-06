import { useState } from 'react';
import { formatDaysHoursMinutes, formatDurationLong } from '../../../lib/format';
import type { MonthlyListeningItem } from '../../../types/api';

interface MonthlyBarChartProps {
  months: MonthlyListeningItem[];
  periodLabel: string;
}

export function MonthlyBarChart({ months, periodLabel }: MonthlyBarChartProps) {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  const totalSec = months.reduce((sum, m) => sum + m.listeningSec, 0);
  const maxSec = Math.max(...months.map((m) => m.listeningSec), 1);
  const peakMonth =
    months.reduce<MonthlyListeningItem | null>((best, curr) => {
      if (curr.listeningSec <= 0) return best;
      if (!best || curr.listeningSec > best.listeningSec) return curr;
      return best;
    }, null);

  const active = hoveredIdx !== null ? months[hoveredIdx] ?? null : null;

  return (
    <div className="space-y-3 select-none">
      {/* Interactive readout header */}
      <div className="flex min-h-[20px] flex-wrap items-center justify-between gap-2 text-xs">
        {active ? (
          <span className="text-stone-200">
            <span className="font-semibold text-amber-300">{active.monthName}</span>
            {' • '}
            {active.listeningSec > 0 ? (
              <>
                <span className="font-semibold text-stone-100">
                  {formatDurationLong(active.listeningSec)}
                </span>
                {totalSec > 0 && (
                  <span className="ml-1.5 text-stone-400">
                    ({Math.round((active.listeningSec / totalSec) * 100)}% of {periodLabel})
                  </span>
                )}
              </>
            ) : (
              <span className="text-stone-400">No listening recorded</span>
            )}
          </span>
        ) : peakMonth ? (
          <span className="text-stone-400">
            Peak month:{' '}
            <span className="font-semibold text-stone-200">{peakMonth.monthName}</span> (
            {formatDurationLong(peakMonth.listeningSec)}) • Hover or tap a month for details
          </span>
        ) : (
          <span className="text-stone-500">No monthly listening activity recorded for {periodLabel}</span>
        )}
      </div>

      {/* 12-month bar grid */}
      <div
        className="grid h-40 grid-cols-12 items-end gap-1 pt-2 sm:gap-2"
        onMouseLeave={() => setHoveredIdx(null)}
      >
        {months.map((m, idx) => {
          const pct = m.listeningSec > 0 ? Math.max(8, (m.listeningSec / maxSec) * 100) : 0;
          const isPeak = peakMonth?.monthIndex === m.monthIndex && m.listeningSec > 0;
          const isHovered = hoveredIdx === idx;
          const hours = m.listeningSec / 3600;
          const shortVal =
            m.listeningSec <= 0
              ? ''
              : hours >= 10
                ? `${Math.round(hours)}h`
                : hours >= 1
                  ? `${hours.toFixed(1)}h`
                  : `${Math.max(1, Math.round(m.listeningSec / 60))}m`;

          return (
            <button
              key={m.monthIndex}
              type="button"
              onMouseEnter={() => setHoveredIdx(idx)}
              onFocus={() => setHoveredIdx(idx)}
              onClick={() => setHoveredIdx(idx)}
              aria-label={`${m.monthName}: ${formatDaysHoursMinutes(m.listeningSec)}`}
              className="flex h-full min-w-0 flex-col items-center justify-end gap-1.5 focus:outline-none"
            >
              <span className="hidden h-3.5 text-[10px] font-medium text-stone-400 sm:inline">
                {shortVal}
              </span>
              <div className="flex h-24 w-full items-end justify-center">
                <div
                  className={`w-full max-w-[32px] rounded-t-md transition-all ${
                    m.listeningSec === 0
                      ? 'h-1 bg-stone-800/70'
                      : isHovered
                        ? 'bg-amber-300'
                        : isPeak
                          ? 'bg-amber-400'
                          : 'bg-amber-500/70'
                  }`}
                  style={m.listeningSec > 0 ? { height: `${pct}%` } : undefined}
                />
              </div>
              <span
                className={`text-[10px] font-medium sm:text-[11px] ${
                  isHovered
                    ? 'text-stone-100'
                    : isPeak
                      ? 'text-amber-300'
                      : 'text-stone-400'
                }`}
              >
                <span className="sm:hidden">{m.monthName.slice(0, 1)}</span>
                <span className="hidden sm:inline">{m.monthName.slice(0, 3)}</span>
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
