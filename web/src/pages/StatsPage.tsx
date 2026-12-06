import {
  BarChart3,
  Clock,
  LayoutDashboard,
  Library,
  RefreshCw,
  Sparkles,
  Target,
  TrendingUp,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { PageLoadingPlaceholder } from '../components/layout/PageLoadingBar';
import { GoalsModal } from '../components/stats/GoalsModal';
import { InsightsTab } from '../components/stats/InsightsTab';
import { LibraryStatsTab } from '../components/stats/LibraryStatsTab';
import { OverviewTab } from '../components/stats/OverviewTab';
import { SessionsTab } from '../components/stats/SessionsTab';
import {
  YearInReviewSection,
  type ReviewMode,
  type ReviewYear,
} from '../components/stats/YearInReviewSection';
import { SegmentedTabs, type SegmentedTabItem } from '../components/ui/SegmentedTabs';
import { StickyToolbar } from '../components/ui/StickyToolbar';
import { useAuth } from '../context/AuthContext';
import { api } from '../lib/api';
import { getCachedDetail, setCachedDetail } from '../lib/detail-cache';
import type {
  LibraryStatsResponse,
  LibrarySummary,
  StatsInsightsResponse,
  StatsRange,
  UserStatsResponse,
} from '../types/api';

interface StatsPageProps {
  libraries: LibrarySummary[];
}

type StatsTab = 'overview' | 'insights' | 'library' | 'review' | 'sessions';

const LEGACY_DAILY_GOAL_KEY = 'audiobook_daily_goal_min';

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

export function StatsPage({ libraries }: StatsPageProps) {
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
  const sessionDateFilter =
    rawDate && /^\d{4}-\d{2}-\d{2}$/.test(rawDate) ? rawDate : null;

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

  // DB-synced listening goals
  const [dailyGoalMinutes, setDailyGoalMinutes] = useState<number>(30);
  const [annualBooksGoal, setAnnualBooksGoal] = useState<number>(0);
  const [goalsModalOpen, setGoalsModalOpen] = useState(false);

  useEffect(() => {
    let active = true;
    void api
      .getPreferences()
      .then((prefs) => {
        if (!active) return;
        let daily = prefs.dailyGoalMinutes ?? 30;
        const annual = prefs.annualBooksGoal ?? 0;

        // One-time seamless migration from legacy localStorage daily goal
        if (prefs.updatedAt === null) {
          try {
            const rawLegacy = window.localStorage.getItem(LEGACY_DAILY_GOAL_KEY);
            if (rawLegacy !== null) {
              const parsed = Number(rawLegacy);
              if (Number.isFinite(parsed) && parsed >= 0 && parsed <= 600) {
                daily = Math.round(parsed);
              }
            }
          } catch {
            // ignore storage errors
          }
        }

        setDailyGoalMinutes(daily);
        setAnnualBooksGoal(annual);
      })
      .catch(() => {
        // Keep defaults if preferences fail to load offline
      });
    return () => {
      active = false;
    };
  }, []);

  const handleSaveGoals = async (next: { dailyGoalMinutes: number; annualBooksGoal: number }) => {
    const updated = await api.updatePreferences({
      dailyGoalMinutes: next.dailyGoalMinutes,
      annualBooksGoal: next.annualBooksGoal,
    });
    setDailyGoalMinutes(updated.dailyGoalMinutes ?? next.dailyGoalMinutes);
    setAnnualBooksGoal(updated.annualBooksGoal ?? next.annualBooksGoal);
    try {
      window.localStorage.removeItem(LEGACY_DAILY_GOAL_KEY);
    } catch {
      // ignore
    }
  };

  // Overview stats state
  const overviewKey = `stats:me:${selectedLibraryId || 'all'}:${range}:${timeZone}`;
  const [overview, setOverview] = useState<UserStatsResponse | null>(
    () => getCachedDetail<UserStatsResponse>(overviewKey) ?? null
  );
  const [overviewLoading, setOverviewLoading] = useState(!overview);
  const [overviewError, setOverviewError] = useState<string | null>(null);
  const overviewAbortRef = useRef<AbortController | null>(null);

  const loadOverview = useCallback(async () => {
    overviewAbortRef.current?.abort();
    const controller = new AbortController();
    overviewAbortRef.current = controller;

    const cached = getCachedDetail<UserStatsResponse>(overviewKey);
    if (cached) {
      setOverview(cached);
      setOverviewLoading(false);
    } else {
      setOverviewLoading(true);
    }
    setOverviewError(null);
    try {
      const data = await api.getMyStats(
        { tz: timeZone, libraryId: selectedLibraryId || undefined, range },
        controller.signal
      );
      if (overviewAbortRef.current === controller) {
        setCachedDetail(overviewKey, data);
        setOverview(data);
      }
    } catch (err) {
      if (controller.signal.aborted || (err instanceof DOMException && err.name === 'AbortError')) {
        return;
      }
      setOverviewError(err instanceof Error ? err.message : 'Failed to load listening statistics');
    } finally {
      if (overviewAbortRef.current === controller) {
        overviewAbortRef.current = null;
        setOverviewLoading(false);
      }
    }
  }, [overviewKey, range, selectedLibraryId, timeZone]);

  useEffect(() => {
    void loadOverview();
    return () => {
      overviewAbortRef.current?.abort();
    };
  }, [loadOverview]);

  // Insights stats state (lazy-loaded on Insights tab)
  const insightsKey = `stats:insights:${selectedLibraryId || 'all'}:${range}:${timeZone}`;
  const [insights, setInsights] = useState<StatsInsightsResponse | null>(
    () => getCachedDetail<StatsInsightsResponse>(insightsKey) ?? null
  );
  const [insightsLoading, setInsightsLoading] = useState(false);
  const [insightsError, setInsightsError] = useState<string | null>(null);
  const insightsAbortRef = useRef<AbortController | null>(null);

  const loadInsights = useCallback(async () => {
    insightsAbortRef.current?.abort();
    const controller = new AbortController();
    insightsAbortRef.current = controller;

    const cached = getCachedDetail<StatsInsightsResponse>(insightsKey);
    if (cached) {
      setInsights(cached);
      setInsightsLoading(false);
    } else {
      setInsightsLoading(true);
    }
    setInsightsError(null);
    try {
      const data = await api.getStatsInsights(
        { tz: timeZone, libraryId: selectedLibraryId || undefined, range },
        controller.signal
      );
      if (insightsAbortRef.current === controller) {
        setCachedDetail(insightsKey, data);
        setInsights(data);
      }
    } catch (err) {
      if (controller.signal.aborted || (err instanceof DOMException && err.name === 'AbortError')) {
        return;
      }
      setInsightsError(err instanceof Error ? err.message : 'Failed to load listening insights');
    } finally {
      if (insightsAbortRef.current === controller) {
        insightsAbortRef.current = null;
        setInsightsLoading(false);
      }
    }
  }, [insightsKey, range, selectedLibraryId, timeZone]);

  useEffect(() => {
    if (activeTab !== 'insights') return;
    void loadInsights();
    return () => {
      insightsAbortRef.current?.abort();
    };
  }, [activeTab, loadInsights]);

  // Library stats state (lazy-loaded on Library tab)
  const libraryKey = `stats:library:${selectedLibraryId || 'all'}`;
  const [libraryStats, setLibraryStats] = useState<LibraryStatsResponse | null>(
    () => getCachedDetail<LibraryStatsResponse>(libraryKey) ?? null
  );
  const [libraryLoading, setLibraryLoading] = useState(false);
  const [libraryError, setLibraryError] = useState<string | null>(null);
  const libraryAbortRef = useRef<AbortController | null>(null);

  const loadLibraryStats = useCallback(async () => {
    libraryAbortRef.current?.abort();
    const controller = new AbortController();
    libraryAbortRef.current = controller;

    const cached = getCachedDetail<LibraryStatsResponse>(libraryKey);
    if (cached) {
      setLibraryStats(cached);
      setLibraryLoading(false);
    } else {
      setLibraryLoading(true);
    }
    setLibraryError(null);
    try {
      const data = await api.getLibraryStats(
        { libraryId: selectedLibraryId || undefined },
        controller.signal
      );
      if (libraryAbortRef.current === controller) {
        setCachedDetail(libraryKey, data);
        setLibraryStats(data);
      }
    } catch (err) {
      if (controller.signal.aborted || (err instanceof DOMException && err.name === 'AbortError')) {
        return;
      }
      setLibraryError(err instanceof Error ? err.message : 'Failed to load library statistics');
    } finally {
      if (libraryAbortRef.current === controller) {
        libraryAbortRef.current = null;
        setLibraryLoading(false);
      }
    }
  }, [libraryKey, selectedLibraryId]);

  useEffect(() => {
    if (activeTab !== 'library') return;
    void loadLibraryStats();
    return () => {
      libraryAbortRef.current?.abort();
    };
  }, [activeTab, loadLibraryStats]);

  const [reviewRefreshToken, setReviewRefreshToken] = useState(0);

  const handleRefresh = () => {
    void loadOverview();
    if (activeTab === 'insights') void loadInsights();
    if (activeTab === 'library') void loadLibraryStats();
    if (activeTab === 'review') setReviewRefreshToken((n) => n + 1);
  };

  const isRefreshing =
    overviewLoading ||
    (activeTab === 'insights' && insightsLoading) ||
    (activeTab === 'library' && libraryLoading);

  const showGlobalRange =
    activeTab === 'overview' || activeTab === 'insights' || activeTab === 'sessions';

  const goalsBadgeText = useMemo(() => {
    const parts: string[] = [];
    if (dailyGoalMinutes > 0) parts.push(`${dailyGoalMinutes}m/d`);
    if (annualBooksGoal > 0) parts.push(`${annualBooksGoal}/yr`);
    return parts.length > 0 ? parts.join(' • ') : 'Goals';
  }, [annualBooksGoal, dailyGoalMinutes]);

  return (
    <div className="mx-auto max-w-6xl space-y-5">
      {/* Shared Sticky Header & Controls */}
      <StickyToolbar className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex items-center gap-2">
            <BarChart3 className="h-5 w-5 text-amber-400" />
            <h1 className="text-lg font-bold text-stone-100">Stats</h1>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setGoalsModalOpen(true)}
              title="Configure daily and annual listening goals"
              className="inline-flex items-center gap-1.5 rounded-xl border border-stone-800 bg-stone-950 px-3 py-1.5 text-xs font-medium text-stone-200 transition hover:border-emerald-500/40 hover:bg-stone-900"
            >
              <Target className="h-3.5 w-3.5 text-emerald-400" />
              <span>{goalsBadgeText}</span>
            </button>

            {libraries.length > 1 && (
              <select
                id="stats-library-filter"
                name="libraryId"
                value={selectedLibraryId}
                onChange={(e) => updateParams({ libraryId: e.target.value || null })}
                aria-label="Filter stats by library"
                className="rounded-xl border border-stone-800 bg-stone-950 px-3 py-1.5 text-xs font-medium text-stone-200 focus:border-amber-500 focus:outline-none"
              >
                <option value="">All Libraries</option>
                {libraries.map((lib) => (
                  <option key={lib.id} value={lib.id}>
                    {lib.name}
                  </option>
                ))}
              </select>
            )}

            <button
              type="button"
              disabled={isRefreshing}
              onClick={handleRefresh}
              title="Refresh stats"
              className="inline-flex items-center gap-1.5 rounded-xl border border-stone-800 bg-stone-950 px-3 py-1.5 text-xs font-medium text-stone-300 transition hover:bg-stone-800 hover:text-stone-100 disabled:opacity-40"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
              <span className="hidden sm:inline">Refresh</span>
            </button>
          </div>
        </div>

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
      </StickyToolbar>

      {/* Active Tab Content */}
      {activeTab === 'overview' && (
        <>
          {overviewError && (
            <div className="rounded-xl border border-rose-500/40 bg-rose-950/40 px-4 py-3 text-sm text-rose-200">
              {overviewError}
            </div>
          )}
          {overviewLoading && !overview ? (
            <PageLoadingPlaceholder active={true} minHeightClass="min-h-[24rem]" />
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
            <PageLoadingPlaceholder active={true} minHeightClass="min-h-[24rem]" />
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
            <PageLoadingPlaceholder active={true} minHeightClass="min-h-[24rem]" />
          ) : libraryStats ? (
            <LibraryStatsTab data={libraryStats} />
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
          onDateFilterChange={(date) => updateParams({ date })}
          onSessionDeleted={() => {
            void loadOverview();
            if (insights) void loadInsights();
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
  );
}
