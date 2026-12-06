import {
  BookCheck,
  CalendarDays,
  Clock,
  Gauge,
  Hourglass,
  Layers,
  Mic,
  Tag,
  Timer,
  User,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { formatDurationLong } from '../../lib/format';
import type { LeaderboardItem, StatsInsightsResponse } from '../../types/api';
import { HourlyActivityChart } from './charts/HourlyActivityChart';
import { WeekdayBarChart } from './charts/WeekdayBarChart';

interface InsightsTabProps {
  insights: StatsInsightsResponse;
}

const TIME_OF_DAY_SUBLABELS: Record<'morning' | 'afternoon' | 'evening' | 'night', string> = {
  morning: '5a–12p',
  afternoon: '12p–5p',
  evening: '5p–10p',
  night: '10p–5a',
};

function LeaderboardCard({
  title,
  icon,
  items,
  linkBase,
  emptyLabel,
  accentClassName = 'bg-amber-500/80',
}: {
  title: string;
  icon: React.ReactNode;
  items: LeaderboardItem[];
  linkBase?: '/authors' | '/narrators' | '/series';
  emptyLabel: string;
  accentClassName?: string;
}) {
  const maxSec = Math.max(...items.map((i) => i.listeningSec), 1);

  return (
    <section className="rounded-2xl border border-stone-800/80 bg-stone-900/50 p-4 sm:p-5">
      <div className="mb-3.5 flex items-center gap-2">
        {icon}
        <h2 className="text-sm font-bold text-stone-100">{title}</h2>
      </div>

      {items.length === 0 ? (
        <p className="py-6 text-center text-xs text-stone-500">{emptyLabel}</p>
      ) : (
        <ol className="space-y-3">
          {items.map((item, idx) => {
            const pct = Math.max(4, Math.round((item.listeningSec / maxSec) * 100));
            const labelEl =
              linkBase && item.id ? (
                <Link
                  to={`${linkBase}/${item.id}`}
                  className="truncate text-sm font-medium text-stone-200 transition hover:text-amber-300"
                >
                  {item.name}
                </Link>
              ) : (
                <span className="truncate text-sm font-medium text-stone-200">{item.name}</span>
              );

            return (
              <li key={`${item.id ?? item.name}-${idx}`} className="space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="w-4 shrink-0 text-right text-[11px] font-bold text-stone-500">
                      {idx + 1}
                    </span>
                    {labelEl}
                  </div>
                  <div className="shrink-0 text-right text-xs">
                    <span className="font-semibold text-stone-100">
                      {formatDurationLong(item.listeningSec)}
                    </span>
                    <span className="ml-1.5 text-[11px] text-stone-500">
                      {item.bookCount} {item.bookCount === 1 ? 'book' : 'books'}
                      {item.finishedCount > 0 ? ` • ${item.finishedCount} fin` : ''}
                    </span>
                  </div>
                </div>
                <div className="ml-6 h-1.5 overflow-hidden rounded-full bg-stone-800/80">
                  <div
                    className={`h-full rounded-full ${accentClassName} transition-all duration-300`}
                    style={{ width: `${pct}%` }}
                  />
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}

export function InsightsTab({ insights }: InsightsTabProps) {
  const { pace } = insights;

  return (
    <div className="space-y-5">
      {/* Reading Pace & Completion Insights */}
      <section className="rounded-2xl border border-stone-800/80 bg-stone-900/50 p-4 sm:p-5">
        <div className="mb-4 flex items-center gap-2">
          <BookCheck className="h-4 w-4 text-emerald-400" />
          <h2 className="text-sm font-bold text-stone-100">Reading Pace &amp; Completion</h2>
        </div>

        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <div className="rounded-xl border border-stone-800/70 bg-stone-950/50 p-3.5">
            <p className="text-xs font-medium text-stone-400">Completion Rate</p>
            <p className="mt-1.5 text-2xl font-extrabold tracking-tight text-stone-50">
              {pace.completionRate}%
            </p>
            <p className="mt-0.5 text-[11px] text-stone-500">
              {pace.finishedCount} finished • {pace.inProgressCount} in progress
            </p>
          </div>

          <div className="rounded-xl border border-stone-800/70 bg-stone-950/50 p-3.5">
            <p className="text-xs font-medium text-stone-400">Avg Book Length</p>
            <p className="mt-1.5 text-2xl font-extrabold tracking-tight text-stone-50">
              {pace.avgBookDurationSec > 0 ? formatDurationLong(pace.avgBookDurationSec) : '—'}
            </p>
            <p className="mt-0.5 text-[11px] text-stone-500">Across finished books</p>
          </div>

          <div className="rounded-xl border border-stone-800/70 bg-stone-950/50 p-3.5">
            <p className="text-xs font-medium text-stone-400">Avg Days to Finish</p>
            <p className="mt-1.5 text-2xl font-extrabold tracking-tight text-stone-50">
              {pace.avgDaysToFinish !== null ? `${pace.avgDaysToFinish}d` : '—'}
            </p>
            <p className="mt-0.5 text-[11px] text-stone-500">First session to completion</p>
          </div>

          <div className="rounded-xl border border-stone-800/70 bg-stone-950/50 p-3.5">
            <div className="flex items-center gap-1 text-xs font-medium text-stone-400">
              <Hourglass className="h-3 w-3 text-amber-400" />
              <span>In-Progress ETA</span>
            </div>
            <p className="mt-1.5 text-2xl font-extrabold tracking-tight text-stone-50">
              {pace.estimatedBacklogDays !== null
                ? `~${pace.estimatedBacklogDays}d`
                : pace.inProgressRemainingSec > 0
                  ? formatDurationLong(pace.inProgressRemainingSec)
                  : 'Clear'}
            </p>
            <p className="mt-0.5 text-[11px] text-stone-500">
              {pace.inProgressRemainingSec > 0
                ? `${formatDurationLong(pace.inProgressRemainingSec)} left at ${formatDurationLong(pace.recentDailyPaceSec)}/day`
                : 'No books currently in progress'}
            </p>
          </div>
        </div>
      </section>

      {/* Listening Habits Deep-Dive */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* 24-Hour Clock + Time of Day */}
        <section className="space-y-4 rounded-2xl border border-stone-800/80 bg-stone-900/50 p-4 sm:p-5 lg:col-span-7">
          <div className="flex items-center gap-2">
            <Clock className="h-4 w-4 text-amber-400" />
            <h2 className="text-sm font-bold text-stone-100">24-Hour Listening Rhythm</h2>
          </div>

          <HourlyActivityChart buckets={insights.hourlyBreakdown} />

          <div className="grid grid-cols-2 gap-2 border-t border-stone-800/70 pt-3 sm:grid-cols-4">
            {insights.timeOfDayBreakdown.map((b) => (
              <div
                key={b.key}
                className="rounded-xl border border-stone-800/60 bg-stone-950/50 px-3 py-2"
              >
                <p className="text-[11px] font-medium text-stone-400">
                  {b.label}{' '}
                  <span className="text-stone-600">{TIME_OF_DAY_SUBLABELS[b.key]}</span>
                </p>
                <p className="mt-0.5 text-sm font-bold text-stone-100">{b.percentage}%</p>
                <p className="text-[10px] text-stone-500">{formatDurationLong(b.seconds)}</p>
              </div>
            ))}
          </div>
        </section>

        {/* Day of Week + Speed & Session Profile */}
        <div className="space-y-5 lg:col-span-5">
          <section className="rounded-2xl border border-stone-800/80 bg-stone-900/50 p-4 sm:p-5">
            <div className="mb-3 flex items-center gap-2">
              <CalendarDays className="h-4 w-4 text-emerald-400" />
              <h2 className="text-sm font-bold text-stone-100">Day of Week</h2>
            </div>
            <WeekdayBarChart buckets={insights.weekdayBreakdown} />
          </section>

          <section className="grid grid-cols-2 gap-3 rounded-2xl border border-stone-800/80 bg-stone-900/50 p-4 sm:p-5">
            <div className="rounded-xl border border-stone-800/70 bg-stone-950/50 p-3">
              <div className="flex items-center gap-1.5 text-xs font-medium text-stone-400">
                <Gauge className="h-3.5 w-3.5 text-amber-400" />
                <span>Avg Speed</span>
              </div>
              <p className="mt-1.5 text-xl font-extrabold text-stone-50">
                {insights.avgPlaybackRate.toFixed(2).replace(/\.?0+$/, '')}x
              </p>
              <p className="mt-0.5 text-[11px] text-stone-500">
                {insights.timeSavedSec >= 60
                  ? `${formatDurationLong(insights.timeSavedSec)} saved`
                  : 'Standard speed'}
              </p>
            </div>

            <div className="rounded-xl border border-stone-800/70 bg-stone-950/50 p-3">
              <div className="flex items-center gap-1.5 text-xs font-medium text-stone-400">
                <Timer className="h-3.5 w-3.5 text-sky-400" />
                <span>Avg Session</span>
              </div>
              <p className="mt-1.5 text-xl font-extrabold text-stone-50">
                {insights.avgSessionSec > 0 ? formatDurationLong(insights.avgSessionSec) : '—'}
              </p>
              <p className="mt-0.5 text-[11px] text-stone-500">
                {insights.sessionsCount.toLocaleString()}{' '}
                {insights.sessionsCount === 1 ? 'session' : 'sessions'}
              </p>
            </div>
          </section>
        </div>
      </div>

      {/* Top Leaderboards 2x2 Grid */}
      <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
        <LeaderboardCard
          title="Top Authors"
          icon={<User className="h-4 w-4 text-amber-400" />}
          items={insights.topAuthors}
          linkBase="/authors"
          emptyLabel="No author listening data for this timeframe."
          accentClassName="bg-amber-500/85"
        />
        <LeaderboardCard
          title="Top Narrators"
          icon={<Mic className="h-4 w-4 text-emerald-400" />}
          items={insights.topNarrators}
          linkBase="/narrators"
          emptyLabel="No narrator listening data for this timeframe."
          accentClassName="bg-emerald-500/85"
        />
        <LeaderboardCard
          title="Top Series"
          icon={<Layers className="h-4 w-4 text-sky-400" />}
          items={insights.topSeries}
          linkBase="/series"
          emptyLabel="No series listening data for this timeframe."
          accentClassName="bg-sky-500/85"
        />
        <LeaderboardCard
          title="Top Genres"
          icon={<Tag className="h-4 w-4 text-violet-400" />}
          items={insights.topGenres}
          emptyLabel="No genre listening data for this timeframe."
          accentClassName="bg-violet-500/85"
        />
      </div>
    </div>
  );
}
