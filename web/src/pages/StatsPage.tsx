import {
  Clock,
  LayoutDashboard,
  Library,
  RefreshCw,
  Sparkles,
  Target,
  TrendingUp,
} from 'lucide-react';
import { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router-dom';
import { PageLoadingPlaceholder } from '../components/layout/PageLoadingBar';
import { GoalsModal } from '../components/stats/GoalsModal';
import { InsightsTab } from '../components/stats/InsightsTab';
import { LibraryStatsTab } from '../components/stats/LibraryStatsTab';
import { OverviewTab } from '../components/stats/OverviewTab';
import { SessionsTab } from '../components/stats/SessionsTab';
import {
  type ReviewMode,
  type ReviewYear,
  YearInReviewSection,
} from '../components/stats/YearInReviewSection';
import { type SegmentedTabItem, SegmentedTabs } from '../components/ui/SegmentedTabs';
import { Select } from '../components/ui/Select';
import { PageHeader } from '../components/ui/PageHeader';
import { useAuth } from '../context/AuthContext';
import { api } from '../lib/api';
import { useAppRefresh } from '../lib/app-refresh';
import { libraryPaths } from '../lib/library-routes';
import {
  statsInsightsQueryOptions,
  statsLibraryQueryOptions,
  statsOverviewQueryOptions,
} from '../lib/queries/detail-queries';
import { useAppQuery, useAppQueryClient } from '../lib/query-client';
import { queryKeys } from '../lib/query-keys';
import type { LibrarySummary, StatsRange } from '../types/api';

interface StatsPageProps {
  libraries: LibrarySummary[];
  activeLibraryId?: string | null;
}

type StatsTab = 'overview' | 'insights' | 'library' | 'review' | 'sessions';

const RANGE_OPTIONS: Array<{ id: StatsRange; label: string }> = [
  { id: '7d', label: '7d' },
  { id: '30d', label: '30d' },
  { id: '90d', label: '90d' },
  { id: 'year', label: 'Year' },
  { id: 'all', label: 'All' },
];

const STATS_TABS: SegmentedTabItem<StatsTab>[] = [
  { id: 'overview', label: 'Overview', icon: <LayoutDashboard className="h-3.5 w-3.5" /> },
  { id: 'insights', label: 'Insights', icon: <TrendingUp className="h-3.5 w-3.5" /> },
  { id: 'library', label: 'Library', icon: <Library className="h-3.5 w-3.5" /> },
  { id: 'review', label: 'Year in Review', icon: <Sparkles className="h-3.5 w-3.5" /> },
  { id: 'sessions', label: 'Sessions', icon: <Clock className="h-3.5 w-3.5" /> },
];

function parseTab(raw: string | null): StatsTab {
  if (raw === 'insights' || raw === 'library' || raw === 'review' || raw === 'sessions') {
    return raw;
  }
  return 'overview';
}

function parseRange(raw: string | null): StatsRange {
  if (raw === '7d' || raw === '30d' || raw === '90d' || raw === 'year' || raw === 'all') {
    return raw;
  }
  return '30d';
}

export function StatsPage({ libraries, activeLibraryId }: StatsPageProps) {
  const { t } = useTranslation('stats');
  const { user } = useAuth();
  const isAdmin = user?.role === 'admin';
  const [searchParams, setSearchParams] = useSearchParams();

  const timeZone = useMemo(() => {
    try {
      return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
    } catch {
      return 'UTC';
    }
  }, []);

  // URL-synced navigation & filters
  const activeTab = parseTab(searchParams.get('tab'));
  const range = parseRange(searchParams.get('range'));

  const rawLibraryId = searchParams.get('libraryId') ?? '';
  const selectedLibraryId = useMemo(() => {
    if (!rawLibraryId) return '';
    return libraries.some((l) => l.id === rawLibraryId) ? rawLibraryId : '';
  }, [libraries, rawLibraryId]);

  const rawDate = searchParams.get('date');
  const sessionDateFilter = rawDate && /^\d{4}-\d{2}-\d{2}$/.test(rawDate) ? rawDate : null;

  const rawYir = searchParams.get('yir');
  const yirYear: ReviewYear | undefined = useMemo(() => {
    if (!rawYir) return undefined;
    if (rawYir === 'all') return 'all';
    const parsed = Number(rawYir);
    return Number.isInteger(parsed) && parsed >= 2000 && parsed <= 2100 ? parsed : undefined;
  }, [rawYir]);

  const yirMode: ReviewMode =
    isAdmin && searchParams.get('yirMode') === 'server' ? 'server' : 'personal';

  const updateParams = useCallback(
    (updates: Record<string, string | null>) => {
      const next = new URLSearchParams(searchParams);
      for (const [k, v] of Object.entries(updates)) {
        if (v === null || v === '') next.delete(k);
        else next.set(k, v);
      }
      setSearchParams(next);
    },
    [searchParams, setSearchParams]
  );

  const queryClient = useAppQueryClient();

  // DB-synced listening goals
  const [goalsModalOpen, setGoalsModalOpen] = useState(false);

  const preferencesQuery = useAppQuery({
    queryKey: queryKeys.stats.preferences(),
    queryFn: () => api.getPreferences(),
    staleTime: 60_000,
  });

  const dailyGoalMinutes = preferencesQuery.data?.dailyGoalMinutes ?? 30;
  const annualBooksGoal = preferencesQuery.data?.annualBooksGoal ?? 0;

  const handleSaveGoals = async (next: { dailyGoalMinutes: number; annualBooksGoal: number }) => {
    const updated = await api.updatePreferences({
      dailyGoalMinutes: next.dailyGoalMinutes,
      annualBooksGoal: next.annualBooksGoal,
    });
    queryClient.setQueryData(queryKeys.stats.preferences(), updated);
  };

  // Overview stats query
  const overviewQuery = useAppQuery(
    statsOverviewQueryOptions(selectedLibraryId || null, range, timeZone)
  );
  const overview = overviewQuery.data ?? null;
  const overviewLoading = overviewQuery.isFetching && !overview;
  const overviewError =
    overviewQuery.isError && !overview
      ? overviewQuery.error instanceof Error
        ? overviewQuery.error.message
        : 'Failed to load listening statistics'
      : null;

  // Insights stats query (lazy-loaded on Insights tab)
  const insightsQuery = useAppQuery({
    ...statsInsightsQueryOptions(selectedLibraryId || null, range, timeZone),
    enabled: activeTab === 'insights',
  });
  const insights = insightsQuery.data ?? null;
  const insightsLoading = insightsQuery.isFetching && !insights;
  const insightsError =
    insightsQuery.isError && !insights
      ? insightsQuery.error instanceof Error
        ? insightsQuery.error.message
        : 'Failed to load listening insights'
      : null;

  // Library stats query (lazy-loaded on Library tab)
  const libraryStatsQuery = useAppQuery({
    ...statsLibraryQueryOptions(selectedLibraryId || null),
    enabled: activeTab === 'library',
  });
  const libraryStats = libraryStatsQuery.data ?? null;
  const libraryLoading = libraryStatsQuery.isFetching && !libraryStats;
  const libraryError =
    libraryStatsQuery.isError && !libraryStats
      ? libraryStatsQuery.error instanceof Error
        ? libraryStatsQuery.error.message
        : 'Failed to load library statistics'
      : null;

  const [reviewRefreshToken, setReviewRefreshToken] = useState(0);
  const [sessionsRefreshToken, setSessionsRefreshToken] = useState(0);

  const handleRefresh = () => {
    void queryClient.invalidateQueries({ queryKey: queryKeys.stats.all, refetchType: 'none' });
    void overviewQuery.refetch();
    if (activeTab === 'insights') void insightsQuery.refetch();
    if (activeTab === 'library') void libraryStatsQuery.refetch();
    if (activeTab === 'review') setReviewRefreshToken((n) => n + 1);
    if (activeTab === 'sessions') setSessionsRefreshToken((n) => n + 1);
  };

  useAppRefresh(async () => {
    await queryClient.invalidateQueries({ queryKey: queryKeys.stats.all, refetchType: 'none' });
    const tasks: Promise<unknown>[] = [overviewQuery.refetch()];
    if (activeTab === 'insights') tasks.push(insightsQuery.refetch());
    if (activeTab === 'library') tasks.push(libraryStatsQuery.refetch());
    if (activeTab === 'review') setReviewRefreshToken((n) => n + 1);
    if (activeTab === 'sessions') setSessionsRefreshToken((n) => n + 1);
    await Promise.allSettled(tasks);
  });

  const isRefreshing =
    overviewQuery.isFetching ||
    (activeTab === 'insights' && insightsQuery.isFetching) ||
    (activeTab === 'library' && libraryStatsQuery.isFetching);

  const showGlobalRange =
    activeTab === 'overview' || activeTab === 'insights' || activeTab === 'sessions';

  const goalsBadgeText = useMemo(() => {
    const parts: string[] = [];
    if (dailyGoalMinutes > 0) parts.push(`${dailyGoalMinutes}m/d`);
    if (annualBooksGoal > 0) parts.push(`${annualBooksGoal}/yr`);
    return parts.length > 0 ? parts.join(' • ') : 'Goals';
  }, [annualBooksGoal, dailyGoalMinutes]);

  return (
    <div className="space-y-5">
      {/* Shared Page Header & Controls */}
      <PageHeader
        singleRow
        innerClassName="mx-auto max-w-6xl"
        left={<h1 className="truncate text-lg font-bold text-stone-100">{t('title')}</h1>}
        controls={
          <>
            <button
              type="button"
              onClick={() => setGoalsModalOpen(true)}
              title="Configure daily and annual listening goals"
              className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-stone-800 bg-stone-950 px-3 text-xs font-medium text-stone-200 transition hover:border-stone-700 hover:bg-stone-900"
            >
              <Target className="theme-accent-2-text h-3.5 w-3.5" />
              <span>{goalsBadgeText}</span>
            </button>

            {libraries.length > 1 && (
              <Select
                id="stats-library-filter"
                value={selectedLibraryId}
                onChange={(v) => updateParams({ libraryId: v || null })}
                ariaLabel="Filter stats by library"
                align="right"
                triggerClassName="h-9 rounded-xl border-stone-800 px-3 font-medium"
                options={[
                  { value: '', label: 'All Libraries' },
                  ...libraries.map((lib) => ({ value: lib.id, label: lib.name })),
                ]}
              />
            )}

            <button
              type="button"
              disabled={isRefreshing}
              onClick={handleRefresh}
              title="Refresh stats"
              className="inline-flex h-9 w-9 items-center justify-center gap-1.5 rounded-xl border border-stone-800 bg-stone-950 text-xs font-medium text-stone-300 transition hover:bg-stone-800 hover:text-stone-100 disabled:opacity-40 sm:w-auto sm:px-3"
            >
              <RefreshCw
                className={`h-4 w-4 sm:h-3.5 sm:w-3.5 ${isRefreshing ? 'animate-spin' : ''}`}
              />
              <span className="hidden sm:inline">Refresh</span>
            </button>
          </>
        }
      />

      <div className="mx-auto max-w-6xl space-y-5">
        {/* Navigation Tabs + Global Timeframe Switcher */}
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="max-w-full overflow-x-auto pb-0.5">
            <SegmentedTabs
              ariaLabel="Stats sections"
              inline
              tabs={STATS_TABS}
              activeTab={activeTab}
              onChange={(tab) => updateParams({ tab: tab === 'overview' ? null : tab })}
            />
          </div>

          {showGlobalRange && (
            <div
              role="group"
              aria-label="Global timeframe"
              className="inline-flex rounded-xl border border-stone-800 bg-stone-950 p-0.5 text-xs"
            >
              {RANGE_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => updateParams({ range: opt.id === '30d' ? null : opt.id })}
                  className={`rounded-lg px-2.5 py-1 font-semibold transition ${
                    range === opt.id
                      ? 'bg-amber-500 text-stone-950'
                      : 'text-stone-400 hover:text-stone-100'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Active Tab Content */}
        {activeTab === 'overview' && (
          <>
            {overviewError && (
              <div className="rounded-xl border border-rose-500/40 bg-rose-950/40 px-4 py-3 text-sm text-rose-200">
                {overviewError}
              </div>
            )}
            {overviewLoading && !overview ? (
              <PageLoadingPlaceholder
                active={true}
                minHeightClass="min-h-[24rem]"
                variant="stats"
              />
            ) : overview ? (
              <OverviewTab
                stats={overview}
                range={range}
                dailyGoalMinutes={dailyGoalMinutes}
                annualBooksGoal={annualBooksGoal}
                onOpenGoals={() => setGoalsModalOpen(true)}
                onSelectDate={(date) => updateParams({ tab: 'sessions', date })}
                onOpenAllSessions={() => updateParams({ tab: 'sessions', date: null })}
              />
            ) : null}
          </>
        )}

        {activeTab === 'insights' && (
          <>
            {insightsError && (
              <div className="rounded-xl border border-rose-500/40 bg-rose-950/40 px-4 py-3 text-sm text-rose-200">
                {insightsError}
              </div>
            )}
            {insightsLoading && !insights ? (
              <PageLoadingPlaceholder
                active={true}
                minHeightClass="min-h-[24rem]"
                variant="stats"
              />
            ) : insights ? (
              <InsightsTab insights={insights} />
            ) : null}
          </>
        )}

        {activeTab === 'library' && (
          <>
            {libraryError && (
              <div className="rounded-xl border border-rose-500/40 bg-rose-950/40 px-4 py-3 text-sm text-rose-200">
                {libraryError}
              </div>
            )}
            {libraryLoading && !libraryStats ? (
              <PageLoadingPlaceholder
                active={true}
                minHeightClass="min-h-[24rem]"
                variant="stats"
              />
            ) : libraryStats ? (
              <LibraryStatsTab
                data={libraryStats}
                missingBooksHref={(() => {
                  const targetLibraryId =
                    selectedLibraryId || activeLibraryId || libraries[0]?.id || null;
                  return targetLibraryId
                    ? `${libraryPaths(targetLibraryId).books}?issue=missing_released`
                    : null;
                })()}
              />
            ) : null}
          </>
        )}

        {activeTab === 'review' && (
          <YearInReviewSection
            availableYears={overview?.availableYears ?? [new Date().getFullYear()]}
            isAdmin={isAdmin}
            libraryId={selectedLibraryId || undefined}
            timeZone={timeZone}
            selectedYear={yirYear}
            onYearChange={(year) => updateParams({ yir: String(year) })}
            mode={yirMode}
            onModeChange={(mode) => updateParams({ yirMode: mode === 'personal' ? null : mode })}
            refreshToken={reviewRefreshToken}
          />
        )}

        {activeTab === 'sessions' && (
          <SessionsTab
            libraryId={selectedLibraryId || undefined}
            range={range}
            dateFilter={sessionDateFilter}
            timeZone={timeZone}
            refreshToken={sessionsRefreshToken}
            onDateFilterChange={(date) => updateParams({ date })}
            onSessionDeleted={() => {
              void queryClient.invalidateQueries({ queryKey: queryKeys.stats.all });
              void queryClient.invalidateQueries({ queryKey: queryKeys.home.all });
            }}
          />
        )}

        {/* Synced Goals Modal */}
        {goalsModalOpen && (
          <GoalsModal
            dailyGoalMinutes={dailyGoalMinutes}
            annualBooksGoal={annualBooksGoal}
            onSave={handleSaveGoals}
            onClose={() => setGoalsModalOpen(false)}
          />
        )}
      </div>
    </div>
  );
}
