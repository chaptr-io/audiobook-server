import { Download, Globe, History, RefreshCw, Smartphone } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { PageHeader } from '../components/layout/PageHeader';
import { SegmentedTabs } from '../components/ui/SegmentedTabs';
import {
  ANDROID_CHANGELOG,
  compareAppVersions,
  type AndroidChangelogEntry,
} from '../data/android-changelog';
import { WEB_CHANGELOG, type WebChangelogEntry } from '../data/web-changelog';
import { formatBytes } from '../lib/format';
import type { AndroidApkInfo } from '../types/api';

export interface ChangelogPageProps {
  webVersion: string;
  installedVersion: string | null;
  androidApk: AndroidApkInfo | null;
  onRefreshAndroidApk?: () => void;
  isPlaying?: boolean;
}

type ChangelogTab = 'web' | 'android';

function isChangelogEntryArray(
  value: unknown
): value is Array<WebChangelogEntry | AndroidChangelogEntry> {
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

function ReleaseCards({
  entries,
  currentVersion,
}: {
  entries: Array<WebChangelogEntry | AndroidChangelogEntry>;
  currentVersion: string | null;
}) {
  return (
    <div className="space-y-4">
      {entries.map((entry) => {
        const cmp = currentVersion
          ? compareAppVersions(entry.version, currentVersion)
          : null;
        const isCurrent = cmp === 0;
        const isNewer = cmp !== null && cmp > 0;

        return (
          <section
            key={entry.version}
            aria-current={isCurrent ? 'true' : undefined}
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
                  <span className="rounded-md border border-emerald-500/30 bg-emerald-500/15 px-2 py-0.5 text-[11px] font-semibold text-emerald-300">
                    Newer
                  </span>
                )}
              </div>
              <time
                dateTime={entry.date}
                className="text-xs font-medium text-stone-500"
              >
                {formatReleaseDate(entry.date)}
              </time>
            </div>

            <h2 className="mt-2.5 text-base font-semibold text-stone-100">
              {entry.title}
            </h2>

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
  installedVersion,
  androidApk,
  onRefreshAndroidApk,
  isPlaying = false,
}: ChangelogPageProps) {
  const [searchParams, setSearchParams] = useSearchParams();
  const tabParam = searchParams.get('tab');
  const activeTab: ChangelogTab =
    tabParam === 'web' || tabParam === 'android'
      ? tabParam
      : installedVersion
        ? 'android'
        : 'web';

  const [webEntries, setWebEntries] = useState<WebChangelogEntry[]>(WEB_CHANGELOG);
  const [androidEntries, setAndroidEntries] =
    useState<AndroidChangelogEntry[]>(ANDROID_CHANGELOG);
  const changelogRequestIdRef = useRef(0);

  const refreshChangelogs = useCallback(() => {
    const requestId = ++changelogRequestIdRef.current;
    fetch('/changelog.json', { cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { web?: unknown; android?: unknown } | null) => {
        if (!data || changelogRequestIdRef.current !== requestId) return;
        if (isChangelogEntryArray(data.web) && data.web.length > 0) {
          setWebEntries(data.web);
        }
        if (isChangelogEntryArray(data.android) && data.android.length > 0) {
          setAndroidEntries(data.android);
        }
      })
      .catch(() => {
        // Keep bundled changelog fallback when offline or unavailable.
      });
  }, []);

  useEffect(() => {
    refreshChangelogs();
  }, [activeTab, refreshChangelogs]);

  useEffect(() => {
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        refreshChangelogs();
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [refreshChangelogs]);

  useEffect(() => {
    if (activeTab === 'android') {
      onRefreshAndroidApk?.();
    }
  }, [activeTab, onRefreshAndroidApk]);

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
  const apkDownloadName = apkVersion
    ? `audiobook-server-v${apkVersion}.apk`
    : 'audiobook-server.apk';
  const apkMeta = androidApk ? formatApkBuildMeta(androidApk) : '';
  const latestWebVersion = webEntries[0]?.version ?? webVersion;
  const hasWebUpdate = compareAppVersions(latestWebVersion, webVersion) > 0;
  const latestAndroidVersion = androidEntries[0]?.version ?? null;

  const selectTab = (tab: ChangelogTab) => {
    setSearchParams({ tab }, { replace: true });
  };

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <PageHeader
        title="Changelog"
        subtitle="Release history for the Web and Android apps."
        icon={<History className="h-5 w-5" />}
        backTo="/"
        backLabel="Back to Library"
        bordered
        actions={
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
                  v{latestWebVersion}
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
                {latestAndroidVersion && (
                  <span className="rounded bg-stone-950/80 px-1.5 py-0.5 font-mono text-[10px] text-amber-300">
                    v{latestAndroidVersion}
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

      {activeTab === 'web' ? (
        <>
          {hasWebUpdate && (
            <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-amber-500/35 bg-amber-500/10 p-4">
              <div className="min-w-0 space-y-0.5">
                <div className="flex flex-wrap items-center gap-2">
                  <Globe className="h-4 w-4 shrink-0 text-amber-400" />
                  <span className="text-sm font-semibold text-stone-100">
                    Update available: v{latestWebVersion}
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

          <ReleaseCards entries={webEntries} currentVersion={webVersion} />
        </>
      ) : (
        <>
          {apkAvailable && (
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
                    className={`h-4 w-4 shrink-0 ${
                      hasUpdate ? 'text-amber-400' : 'text-stone-400'
                    }`}
                  />
                  <span className="text-sm font-semibold text-stone-100">
                    {hasUpdate
                      ? `Update available: v${apkVersion}`
                      : apkVersion
                        ? `Latest dev build: v${apkVersion}`
                        : 'Latest dev build available'}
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
                className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 px-3.5 py-2 text-xs font-semibold text-stone-950 transition hover:bg-amber-400"
              >
                <Download className="h-3.5 w-3.5" />
                <span>{hasUpdate ? 'Download Update' : 'Download APK'}</span>
              </a>
            </div>
          )}

          <ReleaseCards
            entries={androidEntries}
            currentVersion={installedVersion}
          />
        </>
      )}
    </div>
  );
}
