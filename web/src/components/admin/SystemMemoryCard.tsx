import { Activity, Cpu, Pause, Play, RefreshCw } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { api } from '../../lib/api';
import type { AdminMemorySample, AdminSystemDiagnostics } from '../../types/api';
import { SettingsPanel } from '../settings/SettingsPanel';

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const units = ['KiB', 'MiB', 'GiB', 'TiB'];
  let value = bytes / 1024;
  let unitIndex = 0;
  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }
  return `${value >= 100 ? value.toFixed(0) : value.toFixed(1)} ${units[unitIndex]}`;
}

function formatUptime(uptimeSec: number): string {
  const sec = Math.max(0, Math.floor(uptimeSec));
  const days = Math.floor(sec / 86400);
  const hours = Math.floor((sec % 86400) / 3600);
  const minutes = Math.floor((sec % 3600) / 60);
  if (days > 0) return `${days}d ${hours}h ${minutes}m`;
  if (hours > 0) return `${hours}h ${minutes}m`;
  if (minutes > 0) return `${minutes}m ${sec % 60}s`;
  return `${sec}s`;
}

function MemorySparkline({ samples }: { samples: AdminMemorySample[] }) {
  if (samples.length < 2) {
    return (
      <div className="flex h-10 items-center justify-center rounded-lg border border-stone-800/80 bg-stone-950/50 text-[11px] text-stone-500">
        Collecting samples…
      </div>
    );
  }

  const values = samples.map((s) => s.containerCurrentBytes ?? s.rssBytes);
  const minVal = Math.min(...values);
  const maxVal = Math.max(...values);
  const range = Math.max(maxVal - minVal, 1);
  const width = 220;
  const height = 40;
  const padY = 4;

  const points = values
    .map((v, i) => {
      const x = (i / (values.length - 1)) * width;
      const y = height - padY - ((v - minVal) / range) * (height - padY * 2);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');

  return (
    <div className="rounded-lg border border-stone-800/80 bg-stone-950/50 px-2.5 py-1.5">
      <div className="mb-1 flex items-center justify-between text-[10px] text-stone-500">
        <span>Recent RAM ({samples.length} pts)</span>
        <span>
          {formatBytes(minVal)} – {formatBytes(maxVal)}
        </span>
      </div>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="h-8 w-full overflow-visible"
        role="img"
        aria-label="Recent server memory usage sparkline"
      >
        <polyline
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          className="text-amber-400"
          points={points}
        />
      </svg>
    </div>
  );
}

export function SystemMemoryCard() {
  const [data, setData] = useState<AdminSystemDiagnostics | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [autoRefresh, setAutoRefresh] = useState(true);

  const load = useCallback(async (isManual = false) => {
    if (isManual) setRefreshing(true);
    try {
      const res = await api.getSystemDiagnostics();
      setData(res);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load server memory stats');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void load(false);
  }, [load]);

  useEffect(() => {
    if (!autoRefresh) return;
    const id = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void load(false);
      }
    }, 10_000);
    return () => window.clearInterval(id);
  }, [autoRefresh, load]);

  const currentBytes = data ? (data.container.currentBytes ?? data.process.rssBytes) : 0;
  const limitBytes = data ? (data.container.limitBytes ?? data.host.totalBytes) : 0;
  const isContainerLimited = Boolean(data?.container.limitBytes);
  const usagePercent =
    limitBytes > 0 ? Math.min(100, Math.max(0, (currentBytes / limitBytes) * 100)) : 0;
  const barColor =
    usagePercent >= 85 ? 'bg-red-500' : usagePercent >= 65 ? 'bg-amber-400' : 'bg-emerald-400';

  const peakBytes = data ? Math.max(data.process.peakRssBytes, data.container.peakBytes ?? 0) : 0;

  const memorySummary = data
    ? `${formatBytes(currentBytes)} (${Math.round(usagePercent)}%)`
    : loading
      ? '…'
      : 'Unavailable';

  return (
    <SettingsPanel
      title="System & Memory"
      summary={memorySummary}
      lockable={false}
      bodyClassName="p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-start gap-2 min-w-0">
          <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-amber-500/15 text-amber-400">
            <Cpu className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            {data ? (
              <>
                <p className="truncate text-xs font-medium text-stone-200">
                  Bun {data.runtime.bunVersion} · {data.runtime.platform}/{data.runtime.arch}
                </p>
                <p className="truncate text-xs text-stone-400">
                  Uptime {formatUptime(data.uptimeSec)}
                </p>
              </>
            ) : (
              <p className="text-xs text-stone-500">Live server memory footprint</p>
            )}
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setAutoRefresh((prev) => !prev)}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${
              autoRefresh
                ? 'border-amber-500/40 bg-amber-500/15 text-amber-300'
                : 'border-stone-700 bg-stone-800/80 text-stone-300 hover:bg-stone-800'
            }`}
            title={autoRefresh ? 'Pause 10s auto-refresh' : 'Enable 10s auto-refresh'}
          >
            {autoRefresh ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
            <span>{autoRefresh ? 'Live' : 'Paused'}</span>
          </button>
          <button
            type="button"
            onClick={() => void load(true)}
            disabled={refreshing}
            className="inline-flex items-center gap-1.5 rounded-lg border border-stone-700 bg-stone-800/80 px-2.5 py-1.5 text-xs font-medium text-stone-200 transition hover:bg-stone-800 disabled:opacity-50"
            title="Refresh memory stats"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            <span className="hidden sm:inline">Refresh</span>
          </button>
        </div>
      </div>

      {error && (
        <div className="mt-3 rounded-lg border border-red-900/60 bg-red-950/40 px-3 py-2 text-xs text-red-200">
          {error}
        </div>
      )}

      {loading && !data ? (
        <div className="mt-3 flex items-center gap-2 text-xs text-stone-400">
          <Activity className="h-3.5 w-3.5 animate-pulse text-amber-400" />
          Loading memory diagnostics…
        </div>
      ) : data ? (
        <div className="mt-3 space-y-3">
          <div>
            <div className="mb-1 flex flex-wrap items-baseline justify-between gap-2 text-xs">
              <span className="font-medium text-stone-200">
                {data.container.currentBytes !== null ? 'Container RAM' : 'Process RSS'}:{' '}
                <span className="text-amber-300">{formatBytes(currentBytes)}</span>
              </span>
              <span className="text-stone-400">
                {usagePercent.toFixed(1)}% of {formatBytes(limitBytes)}{' '}
                {isContainerLimited ? 'container limit' : 'host RAM'}
              </span>
            </div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-stone-800">
              <div
                className={`h-full rounded-full transition-all duration-300 ${barColor}`}
                style={{ width: `${Math.max(2, usagePercent)}%` }}
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <div className="rounded-lg border border-stone-800/80 bg-stone-950/50 px-2.5 py-2">
              <div className="text-[11px] text-stone-400">Process RSS</div>
              <div className="mt-0.5 text-sm font-semibold text-stone-100">
                {formatBytes(data.process.rssBytes)}
              </div>
            </div>
            <div className="rounded-lg border border-stone-800/80 bg-stone-950/50 px-2.5 py-2">
              <div className="text-[11px] text-stone-400">
                {data.container.peakBytes !== null ? 'Container Peak' : 'Session Peak'}
              </div>
              <div className="mt-0.5 text-sm font-semibold text-stone-100">
                {formatBytes(peakBytes)}
              </div>
            </div>
            <div className="rounded-lg border border-stone-800/80 bg-stone-950/50 px-2.5 py-2">
              <div className="text-[11px] text-stone-400">JS Heap</div>
              <div className="mt-0.5 text-sm font-semibold text-stone-100">
                {formatBytes(data.process.heapUsedBytes)}
                <span className="ml-1 text-[11px] font-normal text-stone-500">
                  / {formatBytes(data.process.heapTotalBytes)}
                </span>
              </div>
            </div>
            <div className="rounded-lg border border-stone-800/80 bg-stone-950/50 px-2.5 py-2">
              <div className="text-[11px] text-stone-400">Host Free</div>
              <div className="mt-0.5 text-sm font-semibold text-stone-100">
                {formatBytes(data.host.freeBytes)}
                <span className="ml-1 text-[11px] font-normal text-stone-500">
                  / {formatBytes(data.host.totalBytes)}
                </span>
              </div>
            </div>
          </div>

          <MemorySparkline samples={data.history} />
        </div>
      ) : null}
    </SettingsPanel>
  );
}
