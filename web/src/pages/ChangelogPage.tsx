import { AlertCircle, Download, Globe, History, RefreshCw, Search, Smartphone } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { PageHeader } from '../components/ui/PageHeader';
import { ClearableInput } from '../components/ui/ClearableInput';
import { SegmentedTabs } from '../components/ui/SegmentedTabs';
import { compareAppVersions } from '../lib/app-version';
import { formatBytes } from '../lib/format';
import { triggerNativeApkDownloadAndInstall } from '../lib/native-bridge';
import {
  useInfiniteScrollTrigger,
  useVariableWindowVirtualizer,
} from '../lib/useWindowVirtualizer';
import type {
  AndroidApkInfo,
  ChangelogEntry,
  ChangelogPlatform,
  PaginatedChangelogResponse,
} from '../types/api';

export const CHANGELOG_PAGE_SIZE = 20;
const SEARCH_DEBOUNCE_MS = 200;

export interface ChangelogPageProps {
  webVersion: string;
  latestWebVersion?: string | null;
  installedVersion: string | null;
  androidApk: AndroidApkInfo | null;
  onRefreshAndroidApk?: () => void;
  isPlaying?: boolean;
}

function isChangelogEntryArray(value: unknown): value is ChangelogEntry[] {
  return (
    Array.isArray(value) &&
    value.every(
      (item) =>
        typeof item === 'object' &&
        item !== null &&
        typeof (item as { version?: unknown }).version === 'string' &&
        typeof (item as { date?: unknown }).date === 'string' &&
        typeof (item as { title?: unknown }).title === 'string' &&
        Array.isArray((item as { changes?: unknown }).changes) &&
        (item as { changes: unknown[] }).changes.every((c) => typeof c === 'string')
    )
  );
}

function isPaginatedChangelogResponse(value: unknown): value is PaginatedChangelogResponse {
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as Record<string, unknown>;
  return (
    (candidate.platform === 'web' || candidate.platform === 'android') &&
    isChangelogEntryArray(candidate.items) &&
    typeof candidate.page === 'number' &&
    typeof candidate.limit === 'number' &&
    typeof candidate.total === 'number' &&
    typeof candidate.totalPages === 'number' &&
    (candidate.latestWebVersion === null || typeof candidate.latestWebVersion === 'string') &&
    (candidate.latestAndroidVersion === null || typeof candidate.latestAndroidVersion === 'string')
  );
}

function formatReleaseDate(dateStr: string): string {
  const match = dateStr.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match?.[1] || !match[2] || !match[3]) return dateStr;
  const dt = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  return dt.toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });
}

function formatApkBuildMeta(androidApk: AndroidApkInfo): string {
  const parts: string[] = [];
  if (androidApk.sizeBytes && androidApk.sizeBytes > 0) {
    parts.push(formatBytes(androidApk.sizeBytes));
  }
  if (androidApk.updatedAt) {
    parts.push(
      new Date(androidApk.updatedAt).toLocaleString(undefined, {
        dateStyle: 'short',
        timeStyle: 'short',
      })
    );
  }
  return parts.join(' · ');
}

function ReleaseCardsSkeleton() {
  return (
    <div className="space-y-4" aria-busy="true" aria-label="Loading changelog releases">
      {[0, 1, 2].map((idx) => (
        <div
          key={idx}
          className="animate-pulse rounded-2xl border border-stone-800/80 bg-stone-900/50 p-5"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="h-5 w-16 rounded-lg bg-stone-800" />
            <div className="h-4 w-24 rounded bg-stone-800/80" />
          </div>
          <div className="mt-3 h-5 w-2/5 rounded bg-stone-800" />
          <div className="mt-3 space-y-2">
            <div className="h-4 w-full rounded bg-stone-800/70" />
            <div className="h-4 w-4/5 rounded bg-stone-800/70" />
          </div>
        </div>
      ))}
    </div>
  );
}

function ReleaseCards({
  entries,
  currentVersion,
  dimmed = false,
  hasMore,
  loadingMore,
  onLoadMore,
  resetKey,
}: {
  entries: ChangelogEntry[];
  currentVersion: string | null;
  dimmed?: boolean;
  hasMore: boolean;
  loadingMore: boolean;
  onLoadMore: () => void;
  resetKey: string;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const { virtualItems, totalSize, scrollMargin, measureElement } = useVariableWindowVirtualizer({
    count: entries.length,
    estimateSize: (index) => 120 + (entries[index]?.changes.length ?? 2) * 26,
    containerRef,
    overscan: 5,
    gap: 16,
    getItemKey: (index) => entries[index]?.version ?? index,
    resetKey,
  });

  useInfiniteScrollTrigger({
    virtualItems,
    totalCount: entries.length,
    hasMore,
    isLoading: loadingMore || dimmed,
    onLoadMore,
    threshold: 5,
  });

  return (
    <div
      ref={containerRef}
      className={`relative transition-opacity ${dimmed ? 'opacity-60' : 'opacity-100'}`}
      style={{ height: totalSize }}
    >
      {virtualItems.map((virtualRow) => {
        const entry = entries[virtualRow.index];
        if (!entry) return null;
        const cmp = currentVersion ? compareAppVersions(entry.version, currentVersion) : null;
        const isCurrent = cmp === 0;
        const isNewer = cmp !== null && cmp > 0;

        return (
          <section
            key={virtualRow.key}
            ref={measureElement}
            data-index={virtualRow.index}
            aria-current={isCurrent ? 'true' : undefined}
            style={{
              position: 'absolute',
              top: 0,
              left: 0,
              width: '100%',
              transform: `translateY(${virtualRow.start - scrollMargin}px)`,
            }}
            className={`rounded-2xl border p-5 transition ${
              isCurrent
                ? 'border-amber-500/45 bg-amber-500/[0.06]'
                : 'border-stone-800/80 bg-stone-900/50'
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className={`rounded-lg border px-2 py-0.5 font-mono text-xs font-semibold ${
                    isCurrent
                      ? 'border-amber-500/40 bg-amber-500/20 text-amber-300'
                      : 'border-stone-700/80 bg-stone-900 text-stone-200'
                  }`}
                >
                  v{entry.version}
                </span>
                {isCurrent && (
                  <span className="rounded-md border border-amber-500/30 bg-amber-500/15 px-2 py-0.5 text-[11px] font-semibold text-amber-300">
                    Current
                  </span>
                )}
                {isNewer && (
                  <span className="theme-accent-2-pill rounded-md border px-2 py-0.5 text-[11px] font-semibold">
                    Newer
                  </span>
                )}
              </div>
              <time dateTime={entry.date} className="text-xs font-medium text-stone-500">
                {formatReleaseDate(entry.date)}
              </time>
            </div>

            <h2 className="mt-2.5 text-base font-semibold text-stone-100">{entry.title}</h2>

            <ul className="mt-2.5 list-disc space-y-1.5 pl-5 text-sm leading-relaxed text-stone-300 marker:text-amber-500/70">
              {entry.changes.map((change) => (
                <li key={change}>{change}</li>
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

export function ChangelogPage({
  webVersion,
  latestWebVersion: initialLatestWebVersion = null,
  installedVersion,
  androidApk,
  onRefreshAndroidApk,
  isPlaying = false,
}: ChangelogPageProps) {
  const [searchParams, setSearchParams] = useSearchParams();
  const [fetchedLatestWebVersion, setFetchedLatestWebVersion] = useState<string | null>(null);
  const [latestAndroidVersion, setLatestAndroidVersion] = useState<string | null>(null);

  const apkAvailable = Boolean(androidApk?.available);
  const apkVersion = androidApk?.version ?? null;
  const hasUpdate = Boolean(
    apkAvailable &&
    installedVersion &&
    apkVersion &&
    compareAppVersions(apkVersion, installedVersion) > 0
  );
  const isLowerVersion = Boolean(
    apkAvailable &&
    installedVersion &&
    apkVersion &&
    compareAppVersions(apkVersion, installedVersion) < 0
  );
  const displayedLatestWebVersion =
    fetchedLatestWebVersion ?? initialLatestWebVersion ?? webVersion;
  const hasWebUpdate = compareAppVersions(displayedLatestWebVersion, webVersion) > 0;
  const displayedLatestAndroidVersion = latestAndroidVersion ?? apkVersion;

  const tabParam = searchParams.get('tab');
  const defaultTab: ChangelogPlatform =
    installedVersion && (!hasWebUpdate || hasUpdate) ? 'android' : 'web';
  const activeTab: ChangelogPlatform =
    tabParam === 'web' || tabParam === 'android' ? tabParam : defaultTab;
  const appliedQuery = (searchParams.get('q') ?? '').trim();

  const [searchInputs, setSearchInputs] = useState<Record<ChangelogPlatform, string>>(() => ({
    web: activeTab === 'web' ? appliedQuery : '',
    android: activeTab === 'android' ? appliedQuery : '',
  }));
  const searchDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [entries, setEntries] = useState<ChangelogEntry[]>([]);
  const [loadedPlatform, setLoadedPlatform] = useState<ChangelogPlatform | null>(null);
  const [currentPage, setCurrentPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const requestIdRef = useRef(0);
  const abortControllerRef = useRef<AbortController | null>(null);
  const loadingMoreRef = useRef(loadingMore);
  loadingMoreRef.current = loadingMore;
  const currentPageRef = useRef(currentPage);
  currentPageRef.current = currentPage;

  const buildSearchParams = useCallback(
    (platform: ChangelogPlatform, query: string): Record<string, string> => {
      const next: Record<string, string> = { tab: platform };
      const trimmed = query.trim();
      if (trimmed) {
        next.q = trimmed;
      }
      return next;
    },
    []
  );

  const loadChangelogPage = useCallback(
    (
      platform: ChangelogPlatform,
      page: number,
      query: string,
      options?: { background?: boolean; append?: boolean }
    ) => {
      const append = Boolean(options?.append);
      if (!append) {
        abortControllerRef.current?.abort();
      }
      const controller = new AbortController();
      abortControllerRef.current = controller;
      const requestId = ++requestIdRef.current;

      if (append) {
        setLoadingMore(true);
      } else if (!options?.background) {
        setLoading(true);
        setError(null);
      }

      const params = new URLSearchParams({
        platform,
        page: String(page),
        limit: String(CHANGELOG_PAGE_SIZE),
      });
      const trimmedQuery = query.trim();
      if (trimmedQuery) {
        params.set('q', trimmedQuery);
      }

      fetch(`/api/changelog?${params.toString()}`, {
        cache: 'no-store',
        signal: controller.signal,
      })
        .then(async (res) => {
          if (!res.ok) {
            throw new Error(`HTTP ${res.status}`);
          }
          const data: unknown = await res.json();
          if (!isPaginatedChangelogResponse(data)) {
            throw new Error('Invalid changelog response');
          }
          return data;
        })
        .then((data) => {
          if (requestIdRef.current !== requestId) return;
          setEntries((prev) => {
            if (!append) return data.items;
            const seen = new Set(prev.map((item) => item.version));
            const next = [...prev];
            for (const item of data.items) {
              if (!seen.has(item.version)) {
                seen.add(item.version);
                next.push(item);
              }
            }
            return next;
          });
          setLoadedPlatform(data.platform);
          setCurrentPage(data.page);
          setTotal(data.total);
          setTotalPages(data.totalPages);
          setFetchedLatestWebVersion(data.latestWebVersion);
          setLatestAndroidVersion(data.latestAndroidVersion);
          setLoading(false);
          setLoadingMore(false);
          setError(null);
        })
        .catch((err: unknown) => {
          if (requestIdRef.current !== requestId) return;
          if (err instanceof DOMException && err.name === 'AbortError') return;
          if (append) {
            setLoadingMore(false);
          } else if (!options?.background) {
            setLoading(false);
            setError('Unable to load changelog entries. Check your connection and try again.');
          }
        });
    },
    []
  );

  useEffect(() => {
    loadChangelogPage(activeTab, 1, appliedQuery);
    return () => {
      abortControllerRef.current?.abort();
    };
  }, [activeTab, appliedQuery, loadChangelogPage]);

  useEffect(() => {
    if (searchDebounceRef.current !== null) return;
    setSearchInputs((prev) =>
      prev[activeTab].trim() === appliedQuery ? prev : { ...prev, [activeTab]: appliedQuery }
    );
  }, [activeTab, appliedQuery]);

  useEffect(() => {
    return () => {
      if (searchDebounceRef.current) {
        clearTimeout(searchDebounceRef.current);
      }
    };
  }, []);

  useEffect(() => {
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible' && currentPageRef.current === 1) {
        loadChangelogPage(activeTab, 1, appliedQuery, { background: true });
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [activeTab, appliedQuery, loadChangelogPage]);

  useEffect(() => {
    if (activeTab === 'android') {
      onRefreshAndroidApk?.();
    }
  }, [activeTab, onRefreshAndroidApk]);

  const apkDownloadName = apkVersion
    ? `audiobook-server-v${apkVersion}.apk`
    : 'audiobook-server.apk';
  const apkMeta = androidApk ? formatApkBuildMeta(androidApk) : '';

  const activeSearchInput = searchInputs[activeTab];

  const selectTab = (tab: ChangelogPlatform) => {
    if (searchDebounceRef.current) {
      clearTimeout(searchDebounceRef.current);
      searchDebounceRef.current = null;
    }
    setSearchParams(buildSearchParams(tab, searchInputs[tab]));
  };

  const handleSearchChange = useCallback(
    (nextValue: string) => {
      setSearchInputs((prev) => ({ ...prev, [activeTab]: nextValue }));
      if (searchDebounceRef.current) {
        clearTimeout(searchDebounceRef.current);
      }
      searchDebounceRef.current = setTimeout(() => {
        searchDebounceRef.current = null;
        setSearchParams(buildSearchParams(activeTab, nextValue), { replace: true });
      }, SEARCH_DEBOUNCE_MS);
    },
    [activeTab, buildSearchParams, setSearchParams]
  );

  const handleClearSearch = useCallback(() => {
    if (searchDebounceRef.current) {
      clearTimeout(searchDebounceRef.current);
      searchDebounceRef.current = null;
    }
    setSearchInputs((prev) => ({ ...prev, [activeTab]: '' }));
    setSearchParams(buildSearchParams(activeTab, ''), { replace: true });
  }, [activeTab, buildSearchParams, setSearchParams]);

  const hasMore = currentPage < totalPages;
  const handleLoadMore = useCallback(() => {
    if (loadingMoreRef.current || currentPageRef.current >= totalPages) return;
    loadChangelogPage(activeTab, currentPageRef.current + 1, appliedQuery, { append: true });
  }, [activeTab, appliedQuery, loadChangelogPage, totalPages]);

  const isSwitchingPlatform = loadedPlatform !== activeTab;
  const showSkeleton = loading && (entries.length === 0 || isSwitchingPlatform);
  const showEmptyError =
    !loading && Boolean(error) && (entries.length === 0 || isSwitchingPlatform);
  const currentVersionForTab = activeTab === 'web' ? webVersion : installedVersion;

  return (
    <div className="space-y-6">
      <PageHeader
        singleRow
        left={
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-amber-500/30 bg-amber-500/10 text-amber-400">
              <History className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <h1 className="truncate text-lg font-bold text-stone-100">Changelog</h1>
              <p className="hidden text-xs text-stone-400 sm:block">
                Release history for the Web and Android apps.
              </p>
            </div>
          </div>
        }
        controls={
          activeTab === 'web' ? (
            <div className="inline-flex items-center gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-1.5 text-xs font-medium text-amber-200">
              <Globe className="h-3.5 w-3.5 text-amber-400" />
              <span className="font-mono">Current v{webVersion}</span>
            </div>
          ) : (
            installedVersion && (
              <div className="inline-flex items-center gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-1.5 text-xs font-medium text-amber-200">
                <Smartphone className="h-3.5 w-3.5 text-amber-400" />
                <span className="font-mono">Installed v{installedVersion}</span>
              </div>
            )
          )
        }
      />
      <div className="mx-auto max-w-4xl space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <SegmentedTabs
            inline
            ariaLabel="Changelog platform"
            activeTab={activeTab}
            onChange={selectTab}
            tabs={[
              {
                id: 'web',
                label: 'Web',
                icon: <Globe className="h-3.5 w-3.5" />,
                badge: (
                  <>
                    <span className="rounded bg-stone-950/80 px-1.5 py-0.5 font-mono text-[10px] text-amber-300">
                      v{displayedLatestWebVersion}
                    </span>
                    {hasWebUpdate && (
                      <span className="h-1.5 w-1.5 rounded-full bg-amber-400" aria-hidden="true" />
                    )}
                  </>
                ),
              },
              {
                id: 'android',
                label: 'Android',
                icon: <Smartphone className="h-3.5 w-3.5" />,
                badge: (
                  <>
                    {displayedLatestAndroidVersion && (
                      <span className="rounded bg-stone-950/80 px-1.5 py-0.5 font-mono text-[10px] text-amber-300">
                        v{displayedLatestAndroidVersion}
                      </span>
                    )}
                    {hasUpdate && (
                      <span className="h-1.5 w-1.5 rounded-full bg-amber-400" aria-hidden="true" />
                    )}
                  </>
                ),
              },
            ]}
          />

          {!showSkeleton && !showEmptyError && (appliedQuery || totalPages > 1) && (
            <span className="text-xs font-medium text-stone-400 tabular-nums">
              {appliedQuery
                ? `${total} matching ${total === 1 ? 'release' : 'releases'}${
                    totalPages > 1 ? ` · Page ${currentPage} of ${totalPages}` : ''
                  }`
                : `${total} releases · Page ${currentPage} of ${totalPages}`}
            </span>
          )}
        </div>

        {activeTab === 'web' && hasWebUpdate && (
          <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-amber-500/35 bg-amber-500/10 p-4">
            <div className="min-w-0 space-y-0.5">
              <div className="flex flex-wrap items-center gap-2">
                <Globe className="h-4 w-4 shrink-0 text-amber-400" />
                <span className="text-sm font-semibold text-stone-100">
                  Update available: v{displayedLatestWebVersion}
                </span>
              </div>
              <p className="text-xs text-stone-400">
                You&apos;re viewing v{webVersion}. Refresh the page to load the latest web version.
                {isPlaying ? ' Refreshing will pause playback.' : ''}
              </p>
            </div>

            <button
              type="button"
              onClick={() => window.location.reload()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 px-3.5 py-2 text-xs font-semibold text-stone-950 transition hover:bg-amber-400"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              <span>Refresh Now</span>
            </button>
          </div>
        )}

        {activeTab === 'android' && apkAvailable && (
          <div
            className={`flex flex-wrap items-center justify-between gap-4 rounded-2xl border p-4 ${
              hasUpdate
                ? 'border-amber-500/35 bg-amber-500/10'
                : 'border-stone-800/80 bg-stone-900/60'
            }`}
          >
            <div className="min-w-0 space-y-0.5">
              <div className="flex flex-wrap items-center gap-2">
                <Smartphone
                  className={`h-4 w-4 shrink-0 ${hasUpdate ? 'text-amber-400' : 'text-stone-400'}`}
                />
                <span className="text-sm font-semibold text-stone-100">
                  {hasUpdate
                    ? `Update available: v${apkVersion}`
                    : apkVersion
                      ? `Latest Android build: v${apkVersion}`
                      : 'Latest Android build available'}
                </span>
              </div>
              {apkMeta && <p className="text-xs text-stone-400">{apkMeta}</p>}
              {isLowerVersion && (
                <p className="text-xs text-amber-300/90">
                  Installed v{installedVersion} is higher than this build — uninstall the current
                  app first if Android blocks the install.
                </p>
              )}
            </div>

            <a
              href="/api/mobile/android/apk"
              download={apkDownloadName}
              onClick={(e) => {
                if (triggerNativeApkDownloadAndInstall()) {
                  e.preventDefault();
                }
              }}
              className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 px-3.5 py-2 text-xs font-semibold text-stone-950 transition hover:bg-amber-400"
            >
              <Download className="h-3.5 w-3.5" />
              <span>{hasUpdate ? 'Download Update' : 'Download APK'}</span>
            </a>
          </div>
        )}

        <div className="relative">
          <Search
            className="pointer-events-none absolute top-1/2 left-3.5 z-10 h-4 w-4 -translate-y-1/2 text-stone-500"
            aria-hidden="true"
          />
          <ClearableInput
            id={`changelog-search-${activeTab}`}
            name="q"
            type="search"
            autoExpand={false}
            value={activeSearchInput}
            onChange={(e) => handleSearchChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape' && activeSearchInput) {
                e.preventDefault();
                handleClearSearch();
              }
            }}
            onClear={handleClearSearch}
            clearLabel={`Clear ${activeTab === 'web' ? 'Web' : 'Android'} changelog search`}
            placeholder={
              activeTab === 'web'
                ? 'Search Web changelog by text, version, or date...'
                : 'Search Android changelog by text, version, or date...'
            }
            aria-label={`Search ${activeTab === 'web' ? 'Web' : 'Android'} changelog`}
            className="w-full rounded-xl border border-stone-800/80 bg-stone-900/60 py-2.5 pl-10 text-sm text-stone-100 placeholder:text-stone-500 transition focus:border-amber-500/70 focus:outline-none"
          />
        </div>

        {showSkeleton ? (
          <ReleaseCardsSkeleton />
        ) : showEmptyError ? (
          <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-stone-800/80 bg-stone-900/50 p-5">
            <div className="flex items-start gap-3">
              <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-amber-400" />
              <div className="space-y-1">
                <p className="text-sm font-semibold text-stone-100">Failed to load changelog</p>
                <p className="text-xs text-stone-400">{error}</p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => loadChangelogPage(activeTab, 1, appliedQuery)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 px-3.5 py-2 text-xs font-semibold text-stone-950 transition hover:bg-amber-400"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              <span>Retry</span>
            </button>
          </div>
        ) : entries.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-3 rounded-2xl border border-stone-800/80 bg-stone-900/50 p-8 text-center">
            <p className="text-sm text-stone-400">
              {appliedQuery
                ? `No matching ${activeTab === 'web' ? 'Web' : 'Android'} releases for "${appliedQuery}".`
                : 'No changelog entries available yet.'}
            </p>
            {appliedQuery && (
              <button
                type="button"
                onClick={handleClearSearch}
                className="inline-flex items-center gap-1.5 rounded-xl border border-stone-700 bg-stone-900 px-3 py-1.5 text-xs font-medium text-stone-200 transition hover:border-stone-600 hover:bg-stone-800"
              >
                Clear search
              </button>
            )}
          </div>
        ) : (
          <>
            <ReleaseCards
              entries={entries}
              currentVersion={currentVersionForTab}
              dimmed={loading}
              hasMore={hasMore}
              loadingMore={loadingMore}
              onLoadMore={handleLoadMore}
              resetKey={`${activeTab}:${appliedQuery}`}
            />

            {loadingMore && (
              <div className="flex items-center justify-center gap-2 py-4 text-xs text-stone-400">
                <RefreshCw className="h-3.5 w-3.5 animate-spin text-amber-400" />
                <span>
                  Loading more releases ({entries.length} of {total})…
                </span>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
