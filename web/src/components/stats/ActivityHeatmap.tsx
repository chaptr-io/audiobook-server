import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { formatDurationLong } from '../../lib/format';
import type { HeatmapDay } from '../../types/api';

interface ActivityHeatmapProps {
  startDate: string;
  endDate: string;
  days: HeatmapDay[];
  daysListenedLastYear: number;
  onSelectDate?: (date: string) => void;
}

const MONTH_SHORT = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;

function parseDateKeyUTC(key: string): Date {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(Date.UTC(y || 1970, (m || 1) - 1, d || 1, 12, 0, 0));
}

function formatDateKeyUTC(dt: Date): string {
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function addDaysUTC(dt: Date, delta: number): Date {
  return new Date(dt.getTime() + delta * 86_400_000);
}

function getIntensityClass(seconds: number): string {
  if (seconds <= 0) return 'bg-stone-800/75 border-stone-800/40';
  const mins = seconds / 60;
  if (mins < 20) return 'bg-emerald-950 border-emerald-800/60';
  if (mins < 60) return 'bg-emerald-700 border-emerald-600/60';
  if (mins < 150) return 'bg-emerald-500 border-emerald-400/60';
  return 'bg-emerald-400 border-emerald-300/70 shadow-[0_0_6px_rgba(52,211,153,0.35)]';
}

type HeatmapCell = { date: string; seconds: number; inRange: boolean; month: number };

const HeatmapGrid = memo(function HeatmapGrid({
  weeks,
  monthLabels,
  onHover,
  onLeave,
  onSelectDate,
}: {
  weeks: HeatmapCell[][];
  monthLabels: Array<{ weekIdx: number; label: string }>;
  onHover: (date: string, seconds: number) => void;
  onLeave: () => void;
  onSelectDate?: (date: string) => void;
}) {
  const scrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const el = scrollRef.current;
    if (el) {
      el.scrollLeft = el.scrollWidth;
    }
  }, [weeks.length]);

  return (
    <div
      ref={scrollRef}
      className="overflow-x-auto rounded-xl border border-stone-800/80 bg-stone-950/70 p-4"
    >
      <div className="inline-block min-w-full">
        {/* Month labels */}
        <div className="mb-1.5 flex pl-9">
          <div
            className="relative h-4 flex-1"
            style={{ minWidth: `${weeks.length * 14}px` }}
          >
            {monthLabels.map((m) => (
              <span
                key={`${m.label}-${m.weekIdx}`}
                className="absolute text-[11px] font-medium text-stone-400"
                style={{ left: `${(m.weekIdx / Math.max(weeks.length, 1)) * 100}%` }}
              >
                {m.label}
              </span>
            ))}
          </div>
        </div>

        {/* Grid body */}
        <div className="flex items-start gap-2">
          {/* Mon / Wed / Fri row labels */}
          <div className="grid w-7 shrink-0 grid-rows-7 gap-[3px] text-[10px] font-medium text-stone-500">
            <span className="h-[11px] leading-[11px]" />
            <span className="h-[11px] leading-[11px]">Mon</span>
            <span className="h-[11px] leading-[11px]" />
            <span className="h-[11px] leading-[11px]">Wed</span>
            <span className="h-[11px] leading-[11px]" />
            <span className="h-[11px] leading-[11px]">Fri</span>
            <span className="h-[11px] leading-[11px]" />
          </div>

          {/* Weeks columns */}
          <div
            className="grid flex-1 gap-[3px]"
            style={{
              gridTemplateColumns: `repeat(${weeks.length}, minmax(10px, 1fr))`,
            }}
            onMouseLeave={onLeave}
          >
            {weeks.map((week, wIdx) => (
              <div key={wIdx} className="grid grid-rows-7 gap-[3px]">
                {week.map((cell) =>
                  cell.inRange ? (
                    <button
                      key={cell.date}
                      type="button"
                      aria-label={`${cell.date}: ${formatDurationLong(cell.seconds)}`}
                      onMouseEnter={() => onHover(cell.date, cell.seconds)}
                      onFocus={() => onHover(cell.date, cell.seconds)}
                      onClick={() => onSelectDate?.(cell.date)}
                      className={`aspect-square w-full min-w-[10px] max-w-[13px] cursor-pointer rounded-[2.5px] border transition hover:scale-125 hover:ring-1 hover:ring-amber-400 ${getIntensityClass(
                        cell.seconds
                      )}`}
                    />
                  ) : (
                    <div
                      key={cell.date}
                      className="aspect-square w-full min-w-[10px] max-w-[13px]"
                    />
                  )
                )}
              </div>
            ))}
          </div>
        </div>

        {/* Legend */}
        <div className="mt-3 flex items-center justify-end gap-1.5 text-[11px] text-stone-500">
          <span>Less</span>
          <span className="h-3 w-3 rounded-[2.5px] border border-stone-800/40 bg-stone-800/75" />
          <span className="h-3 w-3 rounded-[2.5px] border border-emerald-800/60 bg-emerald-950" />
          <span className="h-3 w-3 rounded-[2.5px] border border-emerald-600/60 bg-emerald-700" />
          <span className="h-3 w-3 rounded-[2.5px] border border-emerald-400/60 bg-emerald-500" />
          <span className="h-3 w-3 rounded-[2.5px] border border-emerald-300/70 bg-emerald-400" />
          <span>More</span>
        </div>
      </div>
    </div>
  );
});

export const ActivityHeatmap = memo(function ActivityHeatmap({
  startDate,
  endDate,
  days,
  daysListenedLastYear,
  onSelectDate,
}: ActivityHeatmapProps) {
  const [hovered, setHovered] = useState<{ date: string; seconds: number } | null>(null);

  const handleHover = useCallback((date: string, seconds: number) => {
    setHovered({ date, seconds });
  }, []);

  const handleLeave = useCallback(() => {
    setHovered(null);
  }, []);

  const { weeks, monthLabels } = useMemo(() => {
    const secByDate = new Map(days.map((d) => [d.date, d.seconds]));
    const startDt = parseDateKeyUTC(startDate);
    const endDt = parseDateKeyUTC(endDate);

    // Align grid start back to Sunday (row 0 = Sun, row 1 = Mon, ..., row 6 = Sat)
    const startDow = startDt.getUTCDay();
    const gridStart = addDaysUTC(startDt, -startDow);

    const builtWeeks: Array<
      Array<{ date: string; seconds: number; inRange: boolean; month: number }>
    > = [];
    const months: Array<{ weekIdx: number; label: string }> = [];

    let cursor = gridStart;
    let lastLabeledMonth = -1;
    let weekIdx = 0;

    while (cursor.getTime() <= endDt.getTime()) {
      const col: Array<{ date: string; seconds: number; inRange: boolean; month: number }> = [];
      for (let row = 0; row < 7; row++) {
        const key = formatDateKeyUTC(cursor);
        const inRange =
          cursor.getTime() >= startDt.getTime() && cursor.getTime() <= endDt.getTime();
        const month = cursor.getUTCMonth();

        // Mark month header when the 1st of a month appears in this column (or at col 0)
        if (
          inRange &&
          month !== lastLabeledMonth &&
          (cursor.getUTCDate() <= 7 || weekIdx === 0)
        ) {
          if (months.length === 0 || weekIdx - months[months.length - 1]!.weekIdx >= 3) {
            months.push({ weekIdx, label: MONTH_SHORT[month]! });
            lastLabeledMonth = month;
          }
        }

        col.push({
          date: key,
          seconds: inRange ? (secByDate.get(key) ?? 0) : 0,
          inRange,
          month,
        });
        cursor = addDaysUTC(cursor, 1);
      }
      builtWeeks.push(col);
      weekIdx++;
    }

    return { weeks: builtWeeks, monthLabels: months };
  }, [days, endDate, startDate]);

  const formattedHoverDate = hovered
    ? parseDateKeyUTC(hovered.date).toLocaleDateString(undefined, {
        weekday: 'short',
        year: 'numeric',
        month: 'short',
        day: 'numeric',
        timeZone: 'UTC',
      })
    : null;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-medium text-stone-300">
          <span className="font-bold text-stone-100">{daysListenedLastYear}</span>{' '}
          {daysListenedLastYear === 1 ? 'day' : 'days'} listened in the last year
        </p>
        <div className="min-h-[20px] text-xs text-stone-400">
          {hovered ? (
            <span>
              <span className="font-medium text-stone-200">{formattedHoverDate}</span>
              {' • '}
              {hovered.seconds > 0 ? (
                <span className="font-semibold text-emerald-300">
                  {formatDurationLong(hovered.seconds)}
                </span>
              ) : (
                <span>No listening</span>
              )}
            </span>
          ) : (
            <span className="text-stone-500">
              {onSelectDate
                ? 'Tap or hover a day to inspect; click to view sessions'
                : 'Tap or hover a day to inspect listening time'}
            </span>
          )}
        </div>
      </div>

      <HeatmapGrid
        weeks={weeks}
        monthLabels={monthLabels}
        onHover={handleHover}
        onLeave={handleLeave}
        onSelectDate={onSelectDate}
      />
    </div>
  );
});
