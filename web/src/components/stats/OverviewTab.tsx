import {
  ArrowRight,
  BookOpen,
  Calendar,
  Clock,
  Flame,
  Info,
  SlidersHorizontal,
  TrendingUp,
} from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { formatDurationLong } from '../../lib/format';
import type { StatsRange, UserStatsResponse } from '../../types/api';
import { BookCover } from '../library/BookCover';
import { ActivityHeatmap } from './ActivityHeatmap';
import { ProgressRing } from './charts/ProgressRing';
import { TrendChart } from './charts/TrendChart';

interface OverviewTabProps {
  stats: UserStatsResponse;
  range: StatsRange;
  dailyGoalMinutes: number;
  annualBooksGoal: number;
  onOpenGoals: () => void;
  onSelectDate: (date: string) => void;
  onOpenAllSessions: () => void;
}

const RANGE_LABELS: Record<StatsRange, string> = {
  '7d': 'Last 7 Days',
  '30d': 'Last 30 Days',
  '90d': 'Last 90 Days',
  year: 'This Year',
  all: 'All Time',
};

function formatVerboseRelativeTime(iso: string): string {
  const diffSec = Math.floor((Date.now() - Date.parse(iso)) / 1000);
  if (!Number.isFinite(diffSec) || diffSec < 60) return 'just now';
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(diffSec / 3600);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(diffSec / 86400);
  if (days < 30) return `${days}d ago`;
  return new Date(iso).toLocaleDateString();
}

function computeAnnualPaceLabel(finished: number, goal: number): string {
  if (goal <= 0) return 'Set a yearly target';
  if (finished >= goal) return 'Goal reached!';
  const now = new Date();
  const startOfYear = new Date(now.getFullYear(), 0, 1).getTime();
  const endOfYear = new Date(now.getFullYear() + 1, 0, 1).getTime();
  const yearFrac = Math.max(0.01, (now.getTime() - startOfYear) / (endOfYear - startOfYear));
  const expected = Math.round(goal * yearFrac);
  const delta = finished - expected;
  if (delta >= 1) return `${delta} ahead of pace`;
  if (delta <= -1) return `${Math.abs(delta)} behind pace`;
  return 'Right on pace';
}

export function OverviewTab({
  stats,
  range,
  dailyGoalMinutes,
  annualBooksGoal,
  onOpenGoals,
  onSelectDate,
  onOpenAllSessions,
}: OverviewTabProps) {
  const [showCreditInfo, setShowCreditInfo] = useState(false);

  const todayMinutes = Math.round((stats.todayListeningSec ?? 0) / 60);
  const dailyGoalPct =
    dailyGoalMinutes > 0 ? Math.min(100, Math.round((todayMinutes / dailyGoalMinutes) * 100)) : 0;

  const annualFinished = stats.booksFinishedThisYear ?? 0;
  const annualGoalPct =
    annualBooksGoal > 0 ? Math.min(100, Math.round((annualFinished / annualBooksGoal) * 100)) : 0;

  const rangeLabel = RANGE_LABELS[range];
  const hasCredited = stats.rangeCreditedSec >= 60;

  return (
    <div className="space-y-5">
      {/* Hero Bento Row: Daily Goal, Annual Goal, Streak */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        {/* Today's Daily Goal */}
        <div className="flex items-center justify-between gap-4 rounded-2xl border border-stone-800/80 bg-stone-900/50 p-4 sm:p-5">
          <div className="min-w-0 space-y-1">
            <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-stone-400">
              <span>Today&apos;s Goal</span>
            </div>
            {dailyGoalMinutes > 0 ? (
              <>
                <p className="text-2xl font-extrabold tracking-tight text-stone-50">
                  {todayMinutes}{' '}
                  <span className="text-sm font-semibold text-stone-400">
                    / {dailyGoalMinutes}m
                  </span>
                </p>
                <p className="text-xs text-stone-400">
                  {todayMinutes >= dailyGoalMinutes
                    ? 'Daily goal complete!'
                    : `${dailyGoalMinutes - todayMinutes}m left today`}
                </p>
              </>
            ) : (
              <>
                <p className="text-2xl font-extrabold tracking-tight text-stone-50">
                  {todayMinutes}m
                </p>
                <button
                  type="button"
                  onClick={onOpenGoals}
                  className="theme-accent-2-text inline-flex items-center gap-1 text-xs font-medium hover:opacity-90"
                >
                  <SlidersHorizontal className="h-3 w-3" />
                  <span>Set a daily goal</span>
                </button>
              </>
            )}
          </div>
          <ProgressRing
            percent={dailyGoalMinutes > 0 ? dailyGoalPct : todayMinutes > 0 ? 100 : 0}
            colorClassName={dailyGoalMinutes > 0 ? 'theme-accent-2-text' : 'text-stone-600'}
            centerLabel={dailyGoalMinutes > 0 ? `${dailyGoalPct}%` : `${todayMinutes}m`}
            ariaLabel={`Today's listening goal progress: ${dailyGoalPct}%`}
          />
        </div>

        {/* Annual Books Goal */}
        <div className="flex items-center justify-between gap-4 rounded-2xl border border-stone-800/80 bg-stone-900/50 p-4 sm:p-5">
          <div className="min-w-0 space-y-1">
            <div className="text-xs font-semibold uppercase tracking-wide text-stone-400">
              {new Date().getFullYear()} Reading Goal
            </div>
            {annualBooksGoal > 0 ? (
              <>
                <p className="text-2xl font-extrabold tracking-tight text-stone-50">
                  {annualFinished}{' '}
                  <span className="text-sm font-semibold text-stone-400">
                    / {annualBooksGoal} books
                  </span>
                </p>
                <p className="text-xs text-amber-300/90">
                  {computeAnnualPaceLabel(annualFinished, annualBooksGoal)}
                </p>
              </>
            ) : (
              <>
                <p className="text-2xl font-extrabold tracking-tight text-stone-50">
                  {annualFinished}{' '}
                  <span className="text-sm font-semibold text-stone-400">finished</span>
                </p>
                <button
                  type="button"
                  onClick={onOpenGoals}
                  className="inline-flex items-center gap-1 text-xs font-medium text-amber-400 hover:text-amber-300"
                >
                  <SlidersHorizontal className="h-3 w-3" />
                  <span>Set a yearly goal</span>
                </button>
              </>
            )}
          </div>
          <ProgressRing
            percent={annualBooksGoal > 0 ? annualGoalPct : annualFinished > 0 ? 100 : 0}
            colorClassName={annualBooksGoal > 0 ? 'text-amber-400' : 'text-stone-600'}
            centerLabel={annualBooksGoal > 0 ? `${annualGoalPct}%` : String(annualFinished)}
            ariaLabel={`Annual books goal progress: ${annualGoalPct}%`}
          />
        </div>

        {/* Streak Card */}
        <div className="flex items-center justify-between gap-4 rounded-2xl border border-stone-800/80 bg-stone-900/50 p-4 sm:p-5">
          <div className="min-w-0 space-y-1">
            <div className="text-xs font-semibold uppercase tracking-wide text-stone-400">
              Listening Streak
            </div>
            <p className="text-2xl font-extrabold tracking-tight text-stone-50">
              {stats.daysInARow}{' '}
              <span className="text-sm font-semibold text-stone-400">
                {stats.daysInARow === 1 ? 'day' : 'days'}
              </span>
            </p>
            <p className="text-xs text-stone-400">
              Best: <span className="font-semibold text-stone-200">{stats.longestStreakDays}d</span>
              {' • '}
              All-time: <span className="font-semibold text-stone-200">{stats.daysListened}d</span>
            </p>
          </div>
          <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-2xl border border-amber-500/20 bg-amber-500/10">
            <Flame
              className={`h-8 w-8 ${stats.daysInARow > 0 ? 'text-amber-400' : 'text-stone-600'}`}
            />
          </div>
        </div>
      </div>

      {/* Timeframe KPI Strip */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="relative rounded-2xl border border-stone-800/80 bg-stone-900/40 p-4">
          <div className="flex items-center justify-between gap-1 text-xs font-medium text-stone-400">
            <span className="inline-flex items-center gap-1.5">
              <Clock className="h-3.5 w-3.5 text-amber-400" />
              Listening Time
            </span>
            {hasCredited && (
              <button
                type="button"
                onClick={() => setShowCreditInfo((v) => !v)}
                aria-label="Show tracked vs credited time breakdown"
                className="rounded p-0.5 text-stone-500 hover:text-amber-300"
              >
                <Info className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
          <p className="mt-2 text-2xl font-extrabold tracking-tight text-stone-50">
            {formatDurationLong(stats.rangeListeningSec)}
          </p>
          <p className="mt-0.5 text-[11px] text-stone-500">{rangeLabel}</p>
          {showCreditInfo && hasCredited && (
            <div className="mt-2 rounded-lg border border-stone-700 bg-stone-950 p-2 text-[11px] text-stone-300">
              {formatDurationLong(stats.rangeTrackedSec)} tracked +{' '}
              {formatDurationLong(stats.rangeCreditedSec)} credited from marked-finished books.
            </div>
          )}
        </div>

        <div className="rounded-2xl border border-stone-800/80 bg-stone-900/40 p-4">
          <div className="inline-flex items-center gap-1.5 text-xs font-medium text-stone-400">
            <BookOpen className="theme-accent-2-text h-3.5 w-3.5" />
            Books Finished
          </div>
          <p className="mt-2 text-2xl font-extrabold tracking-tight text-stone-50">
            {stats.rangeBooksFinished.toLocaleString()}
          </p>
          <p className="mt-0.5 text-[11px] text-stone-500">
            {stats.itemsFinished.toLocaleString()} all time
          </p>
        </div>

        <div className="rounded-2xl border border-stone-800/80 bg-stone-900/40 p-4">
          <div className="inline-flex items-center gap-1.5 text-xs font-medium text-stone-400">
            <Calendar className="h-3.5 w-3.5 text-sky-400" />
            Active Days
          </div>
          <p className="mt-2 text-2xl font-extrabold tracking-tight text-stone-50">
            {stats.rangeDaysListened.toLocaleString()}
          </p>
          <p className="mt-0.5 text-[11px] text-stone-500">{rangeLabel}</p>
        </div>

        <div className="rounded-2xl border border-stone-800/80 bg-stone-900/40 p-4">
          <div className="inline-flex items-center gap-1.5 text-xs font-medium text-stone-400">
            <TrendingUp className="h-3.5 w-3.5 text-violet-400" />
            Daily Average
          </div>
          <p className="mt-2 text-2xl font-extrabold tracking-tight text-stone-50">
            {formatDurationLong(stats.rangeDailyAverageSec)}
          </p>
          <p className="mt-0.5 text-[11px] text-stone-500">
            Best day: {formatDurationLong(stats.rangeBestDaySec)}
          </p>
        </div>
      </div>

      {/* Main Content Grid: Trend Chart + Recent Sessions */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <section className="rounded-2xl border border-stone-800/80 bg-stone-900/50 p-4 sm:p-5 lg:col-span-7">
          <div className="mb-3 flex items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-stone-100">Listening Activity</h2>
              <p className="text-xs text-stone-500">{rangeLabel}</p>
            </div>
            <span className="rounded-lg border border-stone-800 bg-stone-950 px-2.5 py-1 text-[11px] font-medium capitalize text-stone-400">
              {stats.trendGranularity}
            </span>
          </div>
          <TrendChart
            points={stats.trendPoints}
            granularity={stats.trendGranularity}
            dailyGoalMinutes={dailyGoalMinutes > 0 ? dailyGoalMinutes : null}
            onSelectPoint={(pt) => {
              if (stats.trendGranularity === 'daily' && pt.seconds > 0) {
                onSelectDate(pt.date);
              }
            }}
          />
        </section>

        <section className="flex flex-col rounded-2xl border border-stone-800/80 bg-stone-900/50 p-4 sm:p-5 lg:col-span-5">
          <div className="mb-3 flex items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-stone-100">Recent Sessions</h2>
            <button
              type="button"
              onClick={onOpenAllSessions}
              className="inline-flex items-center gap-1 text-xs font-semibold text-amber-400 transition hover:text-amber-300"
            >
              <span>View all</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>

          {stats.recentSessions.length === 0 ? (
            <div className="flex flex-1 items-center justify-center rounded-xl border border-dashed border-stone-800 bg-stone-950/40 px-4 py-10 text-center text-xs text-stone-500">
              No listening sessions yet. Start playing an audiobook to track your daily listening.
            </div>
          ) : (
            <ol className="space-y-1.5">
              {stats.recentSessions.slice(0, 6).map((session) => (
                <li
                  key={session.id}
                  className="flex items-center justify-between gap-3 rounded-xl px-2 py-1.5 transition hover:bg-stone-800/40"
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <div className="h-9 w-9 shrink-0 overflow-hidden rounded-md border border-stone-800 bg-stone-900">
                      <BookCover
                        title={session.bookTitle}
                        author={session.bookAuthor}
                        coverUrl={session.coverUrl}
                      />
                    </div>
                    <div className="min-w-0">
                      {session.bookId ? (
                        <Link
                          to={`/books/${session.bookId}`}
                          className="block truncate text-sm font-medium text-stone-200 transition hover:text-amber-300"
                        >
                          {session.bookTitle}
                        </Link>
                      ) : (
                        <p className="truncate text-sm font-medium text-stone-300">
                          {session.bookTitle}
                        </p>
                      )}
                      <p
                        className="truncate text-[11px] text-stone-500"
                        title={new Date(session.endedAt).toLocaleString()}
                      >
                        {session.bookAuthor ? `${session.bookAuthor} • ` : ''}
                        {formatVerboseRelativeTime(session.endedAt)}
                        {session.playbackRate !== 1
                          ? ` • ${session.playbackRate.toFixed(2).replace(/\.?0+$/, '')}x`
                          : ''}
                      </p>
                    </div>
                  </div>
                  <span className="shrink-0 text-xs font-semibold text-stone-100">
                    {formatDurationLong(session.timeListeningSec)}
                  </span>
                </li>
              ))}
            </ol>
          )}
        </section>
      </div>

      {/* 365-Day Activity Heatmap */}
      <section className="rounded-2xl border border-stone-800/80 bg-stone-900/50 p-4 sm:p-5">
        <ActivityHeatmap
          startDate={stats.heatmapStartDate}
          endDate={stats.heatmapEndDate}
          days={stats.heatmapDays}
          daysListenedLastYear={stats.daysListenedLastYear}
          onSelectDate={onSelectDate}
        />
      </section>
    </div>
  );
}
