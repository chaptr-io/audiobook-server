import { RefreshCw, Smartphone } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { api } from '../../lib/api';
import type { AdminAndroidClientsResponse } from '../../types/api';
import { SettingsPanel } from '../settings/SettingsPanel';

function formatRelativeTime(iso: string): string {
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return iso;
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return 'just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDays = Math.floor(diffHr / 24);
  return `${diffDays}d ago`;
}

export function AndroidClientsCard() {
  const [data, setData] = useState<AdminAndroidClientsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (isManual = false) => {
    if (isManual) setRefreshing(true);
    try {
      const res = await api.getAdminAndroidClients();
      setData(res);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load Android client versions');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void load(false);
  }, [load]);

  const summary = data
    ? data.versions.length === 0
      ? 'No active devices'
      : `${data.clients.length} active · ${data.versions.length} ${data.versions.length === 1 ? 'version' : 'versions'}`
    : loading
      ? '…'
      : 'Unavailable';

  return (
    <SettingsPanel title="Active Android Clients" summary={summary} bodyClassName="p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-amber-500/15 text-amber-400">
            <Smartphone className="h-4 w-4" />
          </div>
          <p className="text-xs text-stone-400">
            {data?.latestApkVersion
              ? `Server APK: v${data.latestApkVersion} · Check versions before removing COMPAT(android) shims`
              : 'Active Android app sessions seen by the server'}
          </p>
        </div>
        <button
          type="button"
          onClick={() => void load(true)}
          disabled={refreshing}
          className="inline-flex items-center gap-1.5 rounded-lg border border-stone-700/80 bg-stone-900/70 px-2.5 py-1.5 text-xs font-medium text-stone-200 transition-colors hover:bg-stone-800 disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>
      {error && (
        <div className="rounded-lg border border-red-900/60 bg-red-950/40 px-3 py-2 text-xs text-red-300">
          {error}
        </div>
      )}

      {loading && !data ? (
        <div className="text-xs text-stone-400">Loading Android client versions…</div>
      ) : data && data.versions.length === 0 ? (
        <div className="text-xs text-stone-400">
          No active Android app sessions recorded yet. Sessions appear automatically once an Android
          device makes an authenticated request.
        </div>
      ) : data ? (
        <div className="space-y-3">
          <div className="flex flex-wrap gap-2">
            {data.versions.map((v) => (
              <div
                key={v.version}
                className={`inline-flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-xs ${
                  v.isOutdated
                    ? 'border-amber-700/60 bg-amber-950/30 text-amber-200'
                    : 'border-emerald-700/50 bg-emerald-950/25 text-emerald-200'
                }`}
              >
                <span className="font-mono font-semibold">v{v.version}</span>
                <span className="text-[11px] opacity-80">
                  {v.sessionCount} {v.sessionCount === 1 ? 'device' : 'devices'} · {v.userCount}{' '}
                  {v.userCount === 1 ? 'user' : 'users'}
                </span>
                {v.isOutdated && (
                  <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide text-amber-300">
                    Outdated
                  </span>
                )}
              </div>
            ))}
          </div>

          <div className="overflow-x-auto rounded-lg border border-stone-800/80 bg-stone-950/40">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-stone-800/80 text-[11px] uppercase tracking-wider text-stone-500">
                <tr>
                  <th className="px-3 py-2 font-medium">User</th>
                  <th className="px-3 py-2 font-medium">Device</th>
                  <th className="px-3 py-2 font-medium">Version</th>
                  <th className="px-3 py-2 text-right font-medium">Last Seen</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-800/60 text-stone-300">
                {data.clients.map((client) => (
                  <tr key={client.sessionId}>
                    <td className="px-3 py-2 font-medium text-stone-200">{client.username}</td>
                    <td className="px-3 py-2 text-stone-400">
                      {client.deviceName || 'Android device'}
                    </td>
                    <td className="px-3 py-2">
                      <span
                        className={`inline-flex items-center rounded px-1.5 py-0.5 font-mono text-[11px] ${
                          client.isOutdated
                            ? 'bg-amber-500/15 text-amber-300'
                            : 'bg-emerald-500/15 text-emerald-300'
                        }`}
                      >
                        v{client.appVersion}
                      </span>
                    </td>
                    <td
                      className="px-3 py-2 text-right text-stone-400"
                      title={new Date(client.lastSeenAt).toLocaleString()}
                    >
                      {formatRelativeTime(client.lastSeenAt)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}
    </SettingsPanel>
  );
}
