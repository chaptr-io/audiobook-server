import { ArrowRight, BarChart3, Flame } from 'lucide-react';
import { Link } from 'react-router-dom';
import { formatDuration } from '../../lib/format';
import type { UserStatsResponse } from '../../types/api';

function getShortDayLetter(dateStr: string, fallbackLabel: string): string {
  const parsed = Date.parse(`${dateStr}T12:00:00Z`);
  if (Number.isFinite(parsed)) {
    return new Date(parsed).toLocaleDateString(undefined, { weekday: 'narrow', timeZone: 'UTC' });
  }
  return fallbackLabel.slice(0, 1);
}

export interface ListeningPulseCardProps {
  stats: UserStatsResponse | null;
  statsLoading: boolean;
}

export function ListeningPulseCard({ stats, statsLoading }: ListeningPulseCardProps) {
  const maxWeekDaySec = stats ? Math.max(1, ...stats.last7Days.map((d) => d.seconds)) : 1;

  return (
    <Link
      to="/stats"
      className="group flex flex-col justify-between gap-4 rounded-2xl border border-stone-800/80 bg-stone-900/50 p-5 transition hover:border-amber-500/40 hover:bg-stone-900/80"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <BarChart3 className="h-4 w-4 text-amber-400" />
          <h3 className="text-xs font-semibold uppercase tracking-wider text-stone-300">
            Listening Pulse
          </h3>
        </div>
        <span className="inline-flex items-center gap-1 text-xs font-medium text-stone-400 transition group-hover:text-amber-300">
          Stats
          <ArrowRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" />
        </span>
      </div>

      {statsLoading && !stats ? (
        <div className="space-y-3 py-2">
          <div className="grid grid-cols-3 gap-2">
            <div className="h-12 animate-pulse rounded-xl bg-stone-800/70" />
            <div className="h-12 animate-pulse rounded-xl bg-stone-800/70" />
            <div className="h-12 animate-pulse rounded-xl bg-stone-800/70" />
          </div>
          <div className="h-14 animate-pulse rounded-xl bg-stone-800/50" />
        </div>
      ) : stats ? (
        <>
          <div className="grid grid-cols-3 gap-2">
            <div className="rounded-xl border border-stone-800/80 bg-stone-950/60 px-2.5 py-2">
              <p className="text-[10px] font-medium uppercase tracking-wide text-stone-500">
                7 Days
              </p>
              <p className="mt-0.5 truncate text-sm font-bold tabular-nums text-stone-100">
                {formatDuration(stats.weekListeningSec)}
              </p>
            </div>

            <div className="rounded-xl border border-stone-800/80 bg-stone-950/60 px-2.5 py-2">
              <p className="text-[10px] font-medium uppercase tracking-wide text-stone-500">
                Streak
              </p>
              <p className="mt-0.5 inline-flex items-center gap-1 text-sm font-bold tabular-nums text-stone-100">
                <Flame
                  className={`h-3.5 w-3.5 shrink-0 ${
                    stats.daysInARow > 0 ? 'text-amber-400' : 'text-stone-600'
                  }`}
                />
                {stats.daysInARow}d
              </p>
            </div>

            <div className="rounded-xl border border-stone-800/80 bg-stone-950/60 px-2.5 py-2">
              <p className="text-[10px] font-medium uppercase tracking-wide text-stone-500">
                Finished
              </p>
              <p
                className={`mt-0.5 text-sm font-bold tabular-nums ${
                  stats.itemsFinished > 0 ? 'theme-accent-2-text' : 'text-stone-100'
                }`}
              >
                {stats.itemsFinished}
              </p>
            </div>
          </div>

          {/* Mini 7-day sparkline */}
          <div>
            <div className="flex h-12 items-end gap-1.5">
              {stats.last7Days.map((day, idx) => {
                const ratio = day.seconds > 0 ? day.seconds / maxWeekDaySec : 0;
                const barHeightPct = day.seconds > 0 ? Math.max(14, Math.round(ratio * 100)) : 6;
                const isToday = idx === stats.last7Days.length - 1;
                return (
                  <div
                    key={day.date}
                    title={`${day.label}: ${formatDuration(day.seconds)}`}
                    className="flex h-full flex-1 flex-col items-center justify-end gap-1"
                  >
                    <div className="flex w-full flex-1 items-end">
                      <div
                        style={{ height: `${barHeightPct}%` }}
                        className={`w-full rounded-t-sm transition-all ${
                          day.seconds > 0
                            ? isToday
                              ? 'bg-amber-400'
                              : 'bg-amber-500/65 group-hover:bg-amber-400/80'
                            : 'bg-stone-800/80'
                        }`}
                      />
                    </div>
                    <span
                      className={`text-[10px] leading-none ${
                        isToday ? 'font-semibold text-amber-300' : 'text-stone-500'
                      }`}
                    >
                      {getShortDayLetter(day.date, day.label)}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        </>
      ) : (
        <div className="flex flex-1 flex-col items-center justify-center rounded-xl border border-dashed border-stone-800 bg-stone-950/40 px-3 py-5 text-center">
          <p className="text-xs font-medium text-stone-300">Track your listening habits</p>
          <p className="mt-0.5 text-[11px] text-stone-500">
            Streaks, weekly charts & Year in Review
          </p>
        </div>
      )}
    </Link>
  );
}
