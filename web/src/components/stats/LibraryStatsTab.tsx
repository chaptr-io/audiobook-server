import {
  AlertCircle,
  BookOpen,
  CheckCircle2,
  FolderCheck,
  HardDrive,
  Layers,
  Library,
  Server,
  Sparkles,
  Tag,
  Users,
  Volume2,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { formatDurationLong, formatStorageSize } from '../../lib/format';
import type { LibraryStatsResponse } from '../../types/api';
import { StackedDistributionBar } from './charts/StackedDistributionBar';

interface LibraryStatsTabProps {
  data: LibraryStatsResponse;
  missingBooksHref?: string | null;
}

const LENGTH_COLORS: Record<'short' | 'medium' | 'long' | 'epic', { bar: string; dot: string }> = {
  short: { bar: 'bg-sky-400/85', dot: 'bg-sky-400' },
  medium: { bar: 'bg-emerald-400/85', dot: 'bg-emerald-400' },
  long: { bar: 'bg-amber-400/85', dot: 'bg-amber-400' },
  epic: { bar: 'bg-violet-400/85', dot: 'bg-violet-400' },
};

const CODEC_COLORS = [
  { bar: 'bg-amber-400/85', dot: 'bg-amber-400' },
  { bar: 'bg-emerald-400/85', dot: 'bg-emerald-400' },
  { bar: 'bg-sky-400/85', dot: 'bg-sky-400' },
  { bar: 'bg-violet-400/85', dot: 'bg-violet-400' },
  { bar: 'bg-rose-400/85', dot: 'bg-rose-400' },
  { bar: 'bg-stone-500', dot: 'bg-stone-500' },
];

function CoverageBar({
  label,
  count,
  total,
  icon,
  barClassName,
}: {
  label: string;
  count: number;
  total: number;
  icon: React.ReactNode;
  barClassName: string;
}) {
  const pct = total > 0 ? Math.round((count / total) * 100) : 0;
  return (
    <div className="space-y-1.5 rounded-xl border border-stone-800/70 bg-stone-950/50 p-3.5">
      <div className="flex items-center justify-between gap-2 text-xs">
        <span className="inline-flex items-center gap-1.5 font-medium text-stone-300">
          {icon}
          {label}
        </span>
        <span className="font-bold text-stone-100">{pct}%</span>
      </div>
      <div className="h-1.5 overflow-hidden rounded-full bg-stone-800">
        <div
          className={`h-full rounded-full ${barClassName} transition-all duration-300`}
          style={{ width: `${pct}%` }}
        />
      </div>
      <p className="text-[11px] text-stone-500">
        {count.toLocaleString()} of {total.toLocaleString()} books
      </p>
    </div>
  );
}

export function LibraryStatsTab({ data, missingBooksHref }: LibraryStatsTabProps) {
  const { completion, lengthDistribution, topGenres, seriesSummary, serverHealth } = data;
  const completedPct =
    completion.totalBooks > 0
      ? Math.round((completion.finishedCount / completion.totalBooks) * 100)
      : 0;

  return (
    <div className="space-y-5">
      {/* Personal Library Completion */}
      <section className="space-y-4 rounded-2xl border border-stone-800/80 bg-stone-900/50 p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Library className="h-4 w-4 text-amber-400" />
            <h2 className="text-sm font-bold text-stone-100">Collection Progress</h2>
          </div>
          <span className="text-xs font-semibold theme-accent-2-text">
            {completedPct}% finished ({completion.totalBooks.toLocaleString()} books •{' '}
            {formatDurationLong(completion.totalDurationSec)})
          </span>
        </div>

        <StackedDistributionBar
          segments={[
            {
              key: 'finished',
              label: 'Finished',
              value: completion.finishedCount,
              valueLabel: `${completion.finishedCount.toLocaleString()}`,
              colorClassName: 'bg-emerald-400/90',
              dotClassName: 'bg-emerald-400',
            },
            {
              key: 'in_progress',
              label: 'In Progress',
              value: completion.inProgressCount,
              valueLabel: `${completion.inProgressCount.toLocaleString()}`,
              colorClassName: 'bg-amber-400/90',
              dotClassName: 'bg-amber-400',
            },
            {
              key: 'unstarted',
              label: 'Unstarted',
              value: completion.unstartedCount,
              valueLabel: `${completion.unstartedCount.toLocaleString()}`,
              colorClassName: 'bg-stone-600/80',
              dotClassName: 'bg-stone-500',
            },
          ]}
          emptyLabel="No books in this library yet."
        />

        <div className="grid grid-cols-1 gap-3 pt-1 sm:grid-cols-3">
          <div className="rounded-xl border border-stone-800/70 bg-stone-950/50 p-3.5">
            <p className="text-xs font-medium theme-accent-2-text">Finished</p>
            <p className="mt-1 text-xl font-extrabold text-stone-50">
              {completion.finishedCount.toLocaleString()}
            </p>
            <p className="text-[11px] text-stone-500">
              {formatDurationLong(completion.finishedDurationSec)} of audio
            </p>
          </div>
          <div className="rounded-xl border border-stone-800/70 bg-stone-950/50 p-3.5">
            <p className="text-xs font-medium text-amber-400">In Progress</p>
            <p className="mt-1 text-xl font-extrabold text-stone-50">
              {completion.inProgressCount.toLocaleString()}
            </p>
            <p className="text-[11px] text-stone-500">
              {formatDurationLong(completion.inProgressDurationSec)} total length
            </p>
          </div>
          <div className="rounded-xl border border-stone-800/70 bg-stone-950/50 p-3.5">
            <p className="text-xs font-medium text-stone-400">Unstarted</p>
            <p className="mt-1 text-xl font-extrabold text-stone-50">
              {completion.unstartedCount.toLocaleString()}
            </p>
            <p className="text-[11px] text-stone-500">
              {formatDurationLong(completion.unstartedDurationSec)} waiting
            </p>
          </div>
        </div>
      </section>

      {/* Book Length Distribution + Top Genres */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <section className="space-y-4 rounded-2xl border border-stone-800/80 bg-stone-900/50 p-4 sm:p-5 lg:col-span-5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <BookOpen className="h-4 w-4 text-sky-400" />
              <h2 className="text-sm font-bold text-stone-100">Book Length Distribution</h2>
            </div>
            {completion.avgBookDurationSec > 0 && (
              <span className="text-[11px] text-stone-400">
                Avg {formatDurationLong(completion.avgBookDurationSec)}
              </span>
            )}
          </div>

          <StackedDistributionBar
            segments={lengthDistribution.map((b) => ({
              key: b.key,
              label: b.label,
              sublabel: b.sublabel,
              value: b.count,
              valueLabel: `${b.count}`,
              colorClassName: LENGTH_COLORS[b.key].bar,
              dotClassName: LENGTH_COLORS[b.key].dot,
            }))}
            emptyLabel="No book durations available."
          />
        </section>

        <section className="space-y-3 rounded-2xl border border-stone-800/80 bg-stone-900/50 p-4 sm:p-5 lg:col-span-7">
          <div className="flex items-center gap-2">
            <Tag className="h-4 w-4 text-violet-400" />
            <h2 className="text-sm font-bold text-stone-100">Top Library Genres</h2>
          </div>

          {topGenres.length === 0 ? (
            <p className="py-4 text-xs text-stone-500">No genres tagged in this library yet.</p>
          ) : (
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              {topGenres.slice(0, 8).map((g) => {
                const finPct =
                  g.bookCount > 0 ? Math.round((g.finishedCount / g.bookCount) * 100) : 0;
                return (
                  <div
                    key={g.name}
                    className="space-y-1 rounded-xl border border-stone-800/60 bg-stone-950/50 px-3 py-2"
                  >
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="truncate font-medium text-stone-200">{g.name}</span>
                      <span className="shrink-0 text-[11px] text-stone-400">
                        {g.finishedCount}/{g.bookCount}
                      </span>
                    </div>
                    <div className="h-1.5 overflow-hidden rounded-full bg-stone-800">
                      <div
                        className="h-full rounded-full bg-violet-400/85"
                        style={{ width: `${Math.max(finPct, g.finishedCount > 0 ? 4 : 0)}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>

      {/* Series Completion Tracker */}
      <section className="space-y-4 rounded-2xl border border-stone-800/80 bg-stone-900/50 p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Layers className="h-4 w-4 theme-accent-2-text" />
            <h2 className="text-sm font-bold text-stone-100">Series Tracker</h2>
          </div>
          {seriesSummary.totalMissingAudibleBooks > 0 &&
            (missingBooksHref ? (
              <Link
                to={missingBooksHref}
                className="inline-flex items-center gap-1.5 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-1 text-xs font-semibold text-amber-300 transition hover:bg-amber-500/20"
              >
                <AlertCircle className="h-3.5 w-3.5" />
                <span>{seriesSummary.totalMissingAudibleBooks} missing books on Audible</span>
              </Link>
            ) : (
              <span className="inline-flex items-center gap-1.5 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-1 text-xs font-semibold text-amber-300">
                <AlertCircle className="h-3.5 w-3.5" />
                <span>{seriesSummary.totalMissingAudibleBooks} missing books on Audible</span>
              </span>
            ))}
        </div>

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div className="rounded-xl border border-stone-800/70 bg-stone-950/50 p-3">
            <p className="text-[11px] font-medium text-stone-400">Total Series</p>
            <p className="mt-1 text-xl font-extrabold text-stone-50">
              {seriesSummary.totalSeries.toLocaleString()}
            </p>
          </div>
          <div className="rounded-xl border border-stone-800/70 bg-stone-950/50 p-3">
            <p className="text-[11px] font-medium theme-accent-2-text">Completed</p>
            <p className="mt-1 text-xl font-extrabold text-stone-50">
              {seriesSummary.completedSeries.toLocaleString()}
            </p>
          </div>
          <div className="rounded-xl border border-stone-800/70 bg-stone-950/50 p-3">
            <p className="text-[11px] font-medium text-amber-400">In Progress</p>
            <p className="mt-1 text-xl font-extrabold text-stone-50">
              {seriesSummary.inProgressSeries.toLocaleString()}
            </p>
          </div>
          <div className="rounded-xl border border-stone-800/70 bg-stone-950/50 p-3">
            <p className="text-[11px] font-medium text-stone-400">Unstarted</p>
            <p className="mt-1 text-xl font-extrabold text-stone-50">
              {seriesSummary.unstartedSeries.toLocaleString()}
            </p>
          </div>
        </div>

        {seriesSummary.topSeries.length > 0 && (
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            {seriesSummary.topSeries.map((s) => {
              const pct = s.bookCount > 0 ? Math.round((s.finishedCount / s.bookCount) * 100) : 0;
              return (
                <Link
                  key={s.id}
                  to={`/series/${s.id}`}
                  className="group space-y-1.5 rounded-xl border border-stone-800/70 bg-stone-950/50 p-3 transition hover:border-stone-700 hover:bg-stone-900/70"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-xs font-semibold text-stone-200 group-hover:text-amber-300">
                      {s.name}
                    </span>
                    <div className="flex shrink-0 items-center gap-1.5 text-[11px]">
                      <span className="text-stone-400">
                        {s.finishedCount}/{s.bookCount}
                      </span>
                      {s.missingCount > 0 && (
                        <span className="rounded-md bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-amber-300">
                          +{s.missingCount} missing
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="h-1.5 overflow-hidden rounded-full bg-stone-800">
                    <div
                      className={`h-full rounded-full ${
                        pct >= 100 ? 'bg-emerald-400' : 'bg-amber-400/90'
                      }`}
                      style={{ width: `${Math.max(pct, s.finishedCount > 0 ? 4 : 0)}%` }}
                    />
                  </div>
                </Link>
              );
            })}
          </div>
        )}
      </section>

      {/* Admin-Only Server & Media Health */}
      {serverHealth && (
        <section className="space-y-5 rounded-2xl border border-amber-500/25 bg-stone-900/60 p-4 sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Server className="h-4 w-4 text-amber-400" />
              <h2 className="text-sm font-bold text-stone-100">Server &amp; Media Health</h2>
            </div>
            <span className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-amber-300">
              Admin
            </span>
          </div>

          {/* Storage, Bitrate, Multi-user summary */}
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <div className="rounded-xl border border-stone-800/70 bg-stone-950/60 p-3.5">
              <div className="flex items-center gap-1.5 text-xs font-medium text-stone-400">
                <HardDrive className="h-3.5 w-3.5 text-sky-400" />
                <span>Total Storage</span>
              </div>
              <p className="mt-1.5 text-xl font-extrabold text-stone-50">
                {formatStorageSize(serverHealth.totalSizeBytes)}
              </p>
              <p className="mt-0.5 text-[11px] text-stone-500">
                {serverHealth.totalTracks.toLocaleString()} audio files
              </p>
            </div>

            <div className="rounded-xl border border-stone-800/70 bg-stone-950/60 p-3.5">
              <div className="flex items-center gap-1.5 text-xs font-medium text-stone-400">
                <Volume2 className="h-3.5 w-3.5 theme-accent-2-text" />
                <span>Avg Bitrate</span>
              </div>
              <p className="mt-1.5 text-xl font-extrabold text-stone-50">
                {serverHealth.avgBitrateKbps > 0 ? `${serverHealth.avgBitrateKbps} kbps` : '—'}
              </p>
              <p className="mt-0.5 text-[11px] text-stone-500">
                {formatDurationLong(serverHealth.totalDurationSec)} total audio
              </p>
            </div>

            <div className="rounded-xl border border-stone-800/70 bg-stone-950/60 p-3.5">
              <div className="flex items-center gap-1.5 text-xs font-medium text-stone-400">
                <Users className="h-3.5 w-3.5 text-amber-400" />
                <span>Active Users (30d)</span>
              </div>
              <p className="mt-1.5 text-xl font-extrabold text-stone-50">
                {serverHealth.multiUser.activeUsers30d}{' '}
                <span className="text-xs font-semibold text-stone-400">
                  / {serverHealth.multiUser.totalUsers}
                </span>
              </p>
              <p className="mt-0.5 text-[11px] text-stone-500">
                {serverHealth.multiUser.serverSessionsCount30d.toLocaleString()} sessions
              </p>
            </div>

            <div className="rounded-xl border border-stone-800/70 bg-stone-950/60 p-3.5">
              <div className="flex items-center gap-1.5 text-xs font-medium text-stone-400">
                <Sparkles className="h-3.5 w-3.5 text-violet-400" />
                <span>Server Listening (30d)</span>
              </div>
              <p className="mt-1.5 text-xl font-extrabold text-stone-50">
                {formatDurationLong(serverHealth.multiUser.serverListeningSec30d)}
              </p>
              <p className="mt-0.5 text-[11px] text-stone-500">All users combined</p>
            </div>
          </div>

          {/* Coverage bars */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <CoverageBar
              label="Metadata Matched"
              count={serverHealth.metadataMatchedCount}
              total={completion.totalBooks}
              icon={<CheckCircle2 className="h-3.5 w-3.5 theme-accent-2-text" />}
              barClassName="theme-accent-2-bar"
            />
            <CoverageBar
              label="Loudness Analyzed"
              count={serverHealth.loudnessAnalyzedCount}
              total={completion.totalBooks}
              icon={<Volume2 className="h-3.5 w-3.5 text-sky-400" />}
              barClassName="bg-sky-400"
            />
            <CoverageBar
              label="Files Organized"
              count={serverHealth.organizedCount}
              total={completion.totalBooks}
              icon={<FolderCheck className="h-3.5 w-3.5 text-amber-400" />}
              barClassName="bg-amber-400"
            />
          </div>

          {/* Codec breakdown */}
          {serverHealth.codecs.length > 0 && (
            <div className="space-y-2.5 border-t border-stone-800/70 pt-4">
              <p className="text-xs font-semibold text-stone-300">Audio Codecs</p>
              <StackedDistributionBar
                segments={serverHealth.codecs.map((c, idx) => {
                  const palette = CODEC_COLORS[idx % CODEC_COLORS.length]!;
                  return {
                    key: c.codec,
                    label: c.codec,
                    sublabel: formatStorageSize(c.sizeBytes),
                    value: c.trackCount,
                    valueLabel: `${c.trackCount.toLocaleString()} files`,
                    colorClassName: palette.bar,
                    dotClassName: palette.dot,
                  };
                })}
              />
            </div>
          )}
        </section>
      )}
    </div>
  );
}
