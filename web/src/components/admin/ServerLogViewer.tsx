import {
  ArrowDownToLine,
  Copy,
  Download,
  Info,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  RefreshCw,
  Search,
  Terminal,
  Trash2,
  WrapText,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../../lib/api';
import { downloadBlobFile } from '../../lib/download-blob';
import { useAppQuery } from '../../lib/query-client';
import { queryKeys } from '../../lib/query-keys';
import { useScrollVirtualizer } from '../../lib/useWindowVirtualizer';
import { SettingsPanel } from '../settings/SettingsPanel';
import { ClearableInput } from '../ui/ClearableInput';
import { ConfirmModal } from '../ui/ConfirmModal';
import { Select } from '../ui/Select';

type ServerLogLevel = 'debug' | 'info' | 'warn' | 'error';

interface ServerLogEntry {
  seq: number;
  timestamp: string;
  level: ServerLogLevel;
  scope: string;
  message: string;
}

const LEVEL_STYLES: Record<ServerLogLevel, string> = {
  debug: 'bg-stone-800 text-stone-300 border-stone-700',
  info: 'bg-sky-950/70 text-sky-300 border-sky-800/60',
  warn: 'bg-amber-950/70 text-amber-300 border-amber-700/60',
  error: 'bg-red-950/80 text-red-300 border-red-700/70',
};

const ROW_STYLES: Record<ServerLogLevel, string> = {
  debug: 'text-stone-400',
  info: 'text-stone-200',
  warn: 'text-amber-200 bg-amber-950/15',
  error: 'text-red-200 bg-red-950/25',
};

function formatLogTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleTimeString([], {
    hour12: false,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export function ServerLogViewer() {
  const [entries, setEntries] = useState<ServerLogEntry[]>([]);
  const [scopes, setScopes] = useState<string[]>([]);
  const [totalBuffered, setTotalBuffered] = useState(0);
  const [levelFilter, setLevelFilter] = useState<ServerLogLevel | ''>('');
  const [scopeFilter, setScopeFilter] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [live, setLive] = useState(true);
  const [autoScroll, setAutoScroll] = useState(true);
  const [wrapLines, setWrapLines] = useState(true);
  const [expanded, setExpanded] = useState(false);
  const [loading, setLoading] = useState(true);
  const [clearing, setClearing] = useState(false);
  const [confirmClearOpen, setConfirmClearOpen] = useState(false);
  const [showBufferInfo, setShowBufferInfo] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusNote, setStatusNote] = useState<string | null>(null);

  const latestSeqRef = useRef<number>(0);
  const filterEpochRef = useRef<number>(0);
  const initialFetchInFlightRef = useRef<boolean>(false);
  const containerRef = useRef<HTMLDivElement | null>(null);

  const fetchInitial = useCallback(async () => {
    const epoch = ++filterEpochRef.current;
    initialFetchInFlightRef.current = true;
    setLoading(true);
    setError(null);
    try {
      const res = await api.getServerLogs({
        level: levelFilter || undefined,
        scope: scopeFilter || undefined,
        q: searchQuery.trim() || undefined,
        limit: 1000,
      });
      if (filterEpochRef.current !== epoch) return;
      setEntries(res.entries);
      setScopes(res.scopes);
      setTotalBuffered(res.totalBuffered);
      latestSeqRef.current = res.latestSeq;
    } catch (err) {
      if (filterEpochRef.current !== epoch) return;
      setError(err instanceof Error ? err.message : 'Failed to load server logs');
    } finally {
      if (filterEpochRef.current === epoch) {
        initialFetchInFlightRef.current = false;
        setLoading(false);
      }
    }
  }, [levelFilter, scopeFilter, searchQuery]);

  const pollIncremental = useCallback(async () => {
    if (initialFetchInFlightRef.current) return null;
    const epoch = filterEpochRef.current;
    try {
      const res = await api.getServerLogs({
        level: levelFilter || undefined,
        scope: scopeFilter || undefined,
        q: searchQuery.trim() || undefined,
        afterSeq: latestSeqRef.current,
        limit: 500,
      });
      if (filterEpochRef.current !== epoch) return null;
      setScopes(res.scopes);
      setTotalBuffered(res.totalBuffered);
      if (res.latestSeq < latestSeqRef.current) {
        // Buffer was cleared or server restarted
        latestSeqRef.current = res.latestSeq;
        setEntries(res.entries);
      } else if (res.entries.length > 0) {
        latestSeqRef.current = res.latestSeq;
        setEntries((prev) => {
          const merged = [...prev, ...res.entries];
          return merged.length > 2000 ? merged.slice(merged.length - 2000) : merged;
        });
      }
      setError(null);
      return res.latestSeq;
    } catch {
      // Non-fatal during background poll
      return null;
    }
  }, [levelFilter, scopeFilter, searchQuery]);

  useEffect(() => {
    void fetchInitial();
    return () => {
      filterEpochRef.current += 1;
      initialFetchInFlightRef.current = false;
    };
  }, [fetchInitial]);

  useAppQuery({
    queryKey: [
      ...queryKeys.admin.logs({
        level: levelFilter || undefined,
        search: `${scopeFilter}:${searchQuery.trim()}`,
        limit: 500,
      }),
      'live-poll',
    ] as const,
    queryFn: pollIncremental,
    enabled: live && !loading,
    staleTime: 0,
    gcTime: 0,
    refetchInterval: live ? 2000 : false,
    refetchIntervalInBackground: false,
  });

  const [scrollEl, setScrollEl] = useState<HTMLDivElement | null>(null);
  const [unwrappedMinWidth, setUnwrappedMinWidth] = useState(0);
  const setContainerNode = useCallback((node: HTMLDivElement | null) => {
    containerRef.current = node;
    setScrollEl(node);
  }, []);

  const { virtualizer, virtualItems, totalSize, measureElement, scrollToIndex } =
    useScrollVirtualizer({
      count: entries.length,
      estimateSize: () => 28,
      scrollElementRef: containerRef,
      scrollElement: scrollEl,
      overscan: 15,
      getItemKey: (index) => entries[index]?.seq ?? index,
      fallbackViewportHeight: 420,
    });

  useEffect(() => {
    virtualizer.measure();
    if (wrapLines) {
      setUnwrappedMinWidth(0);
    }
  }, [wrapLines, expanded, virtualizer]);

  useEffect(() => {
    if (wrapLines || !scrollEl) return;
    const sw = scrollEl.scrollWidth;
    if (sw > unwrappedMinWidth) {
      setUnwrappedMinWidth(sw);
    }
  }, [wrapLines, scrollEl, virtualItems, unwrappedMinWidth]);

  useEffect(() => {
    if (!autoScroll || entries.length === 0 || !scrollEl) return;
    scrollToIndex(entries.length - 1, { align: 'end' });
    const raf = window.requestAnimationFrame(() => {
      if (containerRef.current) {
        containerRef.current.scrollTop = containerRef.current.scrollHeight;
      }
    });
    return () => window.cancelAnimationFrame(raf);
  }, [entries, autoScroll, scrollEl, scrollToIndex]);

  const statusNoteTimerRef = useRef<number | null>(null);
  useEffect(() => {
    return () => {
      if (statusNoteTimerRef.current !== null) {
        window.clearTimeout(statusNoteTimerRef.current);
      }
    };
  }, []);

  const handleCopy = async () => {
    const text = entries
      .map((e) => `${e.timestamp} [${e.level.toUpperCase()}] [${e.scope}] ${e.message}`)
      .join('\n');
    try {
      await navigator.clipboard.writeText(text);
      setStatusNote(`Copied ${entries.length} log line${entries.length === 1 ? '' : 's'}.`);
      if (statusNoteTimerRef.current !== null) {
        window.clearTimeout(statusNoteTimerRef.current);
      }
      statusNoteTimerRef.current = window.setTimeout(() => {
        statusNoteTimerRef.current = null;
        setStatusNote(null);
      }, 2500);
    } catch {
      setError('Failed to copy logs to clipboard.');
    }
  };

  const handleDownload = () => {
    const text = entries
      .map((e) => `${e.timestamp} [${e.level.toUpperCase()}] [${e.scope}] ${e.message}`)
      .join('\n');
    const blob = new Blob([`${text}\n`], { type: 'text/plain;charset=utf-8' });
    downloadBlobFile(
      blob,
      `audiobook-server-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.log`
    );
  };

  const handleConfirmClear = async () => {
    setClearing(true);
    setError(null);
    try {
      await api.clearServerLogs();
      filterEpochRef.current += 1;
      setEntries([]);
      setTotalBuffered(0);
      latestSeqRef.current = 0;
      setConfirmClearOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to clear logs');
    } finally {
      setClearing(false);
    }
  };

  const logsSummary = loading ? '…' : `${totalBuffered} buffered · ${live ? 'Live' : 'Paused'}`;

  return (
    <>
      <SettingsPanel title="Server Logs" summary={logsSummary} bodyClassName="space-y-3 p-4">
        {/* Toolbar */}
        <div className="flex flex-col gap-2.5 rounded-xl border border-stone-800/90 bg-stone-950/60 p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            {/* Level pills */}
            <div className="flex flex-wrap items-center gap-1">
              {(['', 'error', 'warn', 'info', 'debug'] as const).map((lvl) => {
                const active = levelFilter === lvl;
                const label = lvl === '' ? 'All' : lvl.toUpperCase();
                return (
                  <button
                    key={label}
                    type="button"
                    onClick={() => setLevelFilter(lvl)}
                    className={`rounded-lg border px-2.5 py-1 text-xs font-medium transition ${
                      active
                        ? 'border-amber-500/60 bg-amber-500/15 text-amber-200'
                        : 'border-stone-800 bg-stone-950/60 text-stone-400 hover:bg-stone-800 hover:text-stone-200'
                    }`}
                  >
                    {label}
                  </button>
                );
              })}
            </div>

            {/* Live / utility buttons */}
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setLive((v) => !v)}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium transition ${
                  live
                    ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-300'
                    : 'border-stone-700 bg-stone-900 text-stone-300 hover:bg-stone-800'
                }`}
              >
                {live ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                <span>{live ? 'Live' : 'Paused'}</span>
              </button>

              <button
                type="button"
                title="Toggle auto-scroll"
                onClick={() => setAutoScroll((v) => !v)}
                className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-xs transition ${
                  autoScroll
                    ? 'border-amber-500/50 bg-amber-500/15 text-amber-200'
                    : 'border-stone-700 bg-stone-900 text-stone-400 hover:bg-stone-800'
                }`}
              >
                <ArrowDownToLine className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Auto-scroll</span>
              </button>

              <button
                type="button"
                title="Toggle line wrap"
                onClick={() => setWrapLines((v) => !v)}
                className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-xs transition ${
                  wrapLines
                    ? 'border-amber-500/50 bg-amber-500/15 text-amber-200'
                    : 'border-stone-700 bg-stone-900 text-stone-400 hover:bg-stone-800'
                }`}
              >
                <WrapText className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Wrap</span>
              </button>

              <button
                type="button"
                title={expanded ? 'Compact log height' : 'Expand log height'}
                aria-pressed={expanded}
                onClick={() => setExpanded((v) => !v)}
                className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-xs transition ${
                  expanded
                    ? 'border-amber-500/50 bg-amber-500/15 text-amber-200'
                    : 'border-stone-700 bg-stone-900 text-stone-400 hover:bg-stone-800'
                }`}
              >
                {expanded ? (
                  <Minimize2 className="h-3.5 w-3.5" />
                ) : (
                  <Maximize2 className="h-3.5 w-3.5" />
                )}
                <span className="hidden sm:inline">{expanded ? 'Compact' : 'Expand'}</span>
              </button>

              <button
                type="button"
                aria-label="Refresh logs"
                title="Refresh logs"
                onClick={() => void fetchInitial()}
                className="rounded-lg border border-stone-700 bg-stone-900 p-1.5 text-stone-300 transition hover:bg-stone-800"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${loading ? 'animate-spin text-amber-400' : ''}`}
                />
              </button>

              <button
                type="button"
                aria-label="Copy visible logs"
                title="Copy visible logs"
                disabled={entries.length === 0}
                onClick={() => void handleCopy()}
                className="rounded-lg border border-stone-700 bg-stone-900 p-1.5 text-stone-300 transition hover:bg-stone-800 disabled:opacity-40"
              >
                <Copy className="h-3.5 w-3.5" />
              </button>

              <button
                type="button"
                aria-label="Download log file"
                title="Download .log file"
                disabled={entries.length === 0}
                onClick={handleDownload}
                className="rounded-lg border border-stone-700 bg-stone-900 p-1.5 text-stone-300 transition hover:bg-stone-800 disabled:opacity-40"
              >
                <Download className="h-3.5 w-3.5" />
              </button>

              <button
                type="button"
                aria-label="Clear log buffer"
                title="Clear log buffer"
                disabled={totalBuffered === 0}
                onClick={() => setConfirmClearOpen(true)}
                className="rounded-lg border border-red-900/60 bg-red-950/40 p-1.5 text-red-300 transition hover:bg-red-900/50 disabled:opacity-40"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {/* Scope & Search row */}
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <div className="flex items-center gap-2">
              <label htmlFor="server-log-scope" className="text-xs text-stone-400">
                Scope:
              </label>
              <Select
                id="server-log-scope"
                value={scopeFilter}
                onChange={setScopeFilter}
                options={[
                  { value: '', label: 'All scopes' },
                  ...scopes.map((s) => ({ value: s, label: s })),
                ]}
              />
            </div>

            <ClearableInput
              id="server-log-search"
              name="serverLogSearch"
              type="search"
              value={searchQuery}
              clearSize="sm"
              wrapperClassName="min-w-0 flex-1"
              leftAdornment={
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-stone-500" />
              }
              onChange={(e) => setSearchQuery(e.target.value)}
              onClear={() => setSearchQuery('')}
              clearLabel="Clear log search"
              placeholder="Filter log messages…"
              className="w-full rounded-lg border border-stone-700 bg-stone-950 py-1.5 pl-8 pr-3 text-xs text-stone-100 placeholder:text-stone-500 focus:border-amber-500 focus:outline-none"
            />

            <div className="flex items-center gap-1.5 text-[11px] text-stone-400">
              <span>
                Showing <span className="font-mono text-stone-200">{entries.length}</span> /{' '}
                <span className="font-mono text-stone-300">{totalBuffered}</span> buffered
              </span>
              <button
                type="button"
                onClick={() => setShowBufferInfo((v) => !v)}
                aria-label="About server log retention"
                aria-expanded={showBufferInfo}
                aria-controls="server-log-retention-info"
                title="About server log retention"
                className={`inline-flex items-center justify-center rounded p-0.5 transition ${
                  showBufferInfo
                    ? 'bg-amber-500/15 text-amber-300'
                    : 'text-stone-400 hover:bg-stone-800 hover:text-amber-300'
                }`}
              >
                <Info className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {showBufferInfo && (
            <div
              id="server-log-retention-info"
              className="flex items-start gap-2 rounded-lg border border-stone-800 bg-stone-950/80 px-3 py-2 text-xs leading-relaxed text-stone-300"
            >
              <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" />
              <div className="min-w-0 space-y-1">
                <p>
                  This viewer reads from an{' '}
                  <span className="font-medium text-stone-100">in-memory ring buffer</span> capped
                  at <span className="font-mono text-stone-100">2,000</span> entries (messages over
                  8,000 characters are truncated). Once full, the oldest entries are dropped
                  automatically.
                </p>
                <p className="text-stone-400">
                  Because it is kept in memory only, it resets whenever the server restarts or when
                  you clear it. For longer-lived container logs, run{' '}
                  <code className="rounded bg-stone-900 px-1 py-0.5 font-mono text-[11px] text-stone-200">
                    docker compose logs api
                  </code>{' '}
                  on the host.
                </p>
              </div>
            </div>
          )}
        </div>

        {error && (
          <div className="rounded-lg border border-red-900/60 bg-red-950/60 px-3 py-2 text-xs text-red-200">
            {error}
          </div>
        )}
        {statusNote && (
          <div className="rounded-lg border border-amber-900/50 bg-amber-950/40 px-3 py-2 text-xs text-amber-200">
            {statusNote}
          </div>
        )}

        {/* Terminal Output */}
        <div
          ref={setContainerNode}
          className={`${
            expanded
              ? 'h-[70dvh] min-h-[420px]'
              : 'h-[38dvh] min-h-[220px] sm:h-[60dvh] sm:min-h-[300px]'
          } overflow-auto rounded-xl border border-stone-800/90 bg-stone-950 font-mono text-xs`}
        >
          {loading && entries.length === 0 ? (
            <div className="flex h-full items-center justify-center gap-2 text-stone-400">
              <RefreshCw className="h-4 w-4 animate-spin text-amber-400" />
              <span>Loading server logs…</span>
            </div>
          ) : entries.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center gap-2 p-6 text-center text-stone-500">
              <Terminal className="h-6 w-6 text-stone-600" />
              <p>No log entries match the current filters.</p>
            </div>
          ) : (
            <div
              className="relative"
              style={{
                height: totalSize,
                minWidth: wrapLines
                  ? '100%'
                  : unwrappedMinWidth > 0
                    ? `${unwrappedMinWidth}px`
                    : 'max-content',
              }}
            >
              {virtualItems.map((virtualRow) => {
                const entry = entries[virtualRow.index];
                if (!entry) return null;
                return (
                  <div
                    key={virtualRow.key}
                    ref={measureElement}
                    data-index={virtualRow.index}
                    style={{
                      position: 'absolute',
                      top: 0,
                      left: 0,
                      width: wrapLines ? '100%' : 'max-content',
                      minWidth: '100%',
                      transform: `translateY(${virtualRow.start}px)`,
                    }}
                    className={`flex items-start gap-2 border-b border-stone-900/80 px-3 py-1.5 leading-relaxed ${ROW_STYLES[entry.level]}`}
                  >
                    <span className="shrink-0 select-none text-[11px] text-stone-500">
                      {formatLogTime(entry.timestamp)}
                    </span>
                    <span
                      className={`shrink-0 rounded border px-1.5 py-0.5 text-[10px] font-semibold uppercase leading-none ${LEVEL_STYLES[entry.level]}`}
                    >
                      {entry.level}
                    </span>
                    <span className="shrink-0 rounded bg-stone-900 px-1.5 py-0.5 text-[10px] text-stone-400">
                      {entry.scope}
                    </span>
                    <span
                      className={
                        wrapLines
                          ? 'min-w-0 flex-1 whitespace-pre-wrap break-words'
                          : 'whitespace-pre'
                      }
                    >
                      {entry.message}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </SettingsPanel>

      {confirmClearOpen && (
        <ConfirmModal
          title="Clear Server Logs?"
          message="This clears the in-memory server log buffer. New log entries will continue to be captured."
          confirmLabel="Clear Logs"
          tone="danger"
          busy={clearing}
          onClose={() => setConfirmClearOpen(false)}
          onConfirm={() => void handleConfirmClear()}
        />
      )}
    </>
  );
}
