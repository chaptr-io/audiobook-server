import { ChevronDown, ChevronUp, Loader2, RefreshCw, Square, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { ApiError, api } from '../../lib/api';
import { formatRelativeTime } from '../../lib/format';
import type {
  BatchJob,
  LibrarySummary,
  ScanChangedBook,
  ScanProgress,
  ScanRun,
} from '../../types/api';
import { type ScanActionFilter, ScanChangedBooksList } from '../batch/ScanChangedBooksList';
import { SettingsPanel } from '../settings/SettingsPanel';
import { ScanHistorySection } from './ScanHistorySection';
import { SchedulesTab } from './SchedulesTab';

interface AdminScansTabProps {
  libraries: LibrarySummary[];
  activeLibrary: LibrarySummary | null;
  loadingAdminData: boolean;
  scanning: boolean;
  isScanCancelling: boolean;
  activeRunningScanId: string | null;
  pruning: boolean;
  latestRun: ScanRun | null;
  activeScanProgress: ScanProgress | null;
  defaultOpenSchedules?: boolean;
  onOpenScanModal: (scanAll: boolean) => void;
  onCancelActiveScan: () => void;
  onRequestPrune: () => void;
  onBatchJobStarted?: (job: BatchJob) => void;
}

export function AdminScansTab({
  libraries,
  activeLibrary,
  loadingAdminData,
  scanning,
  isScanCancelling,
  activeRunningScanId,
  pruning,
  latestRun,
  activeScanProgress,
  defaultOpenSchedules = false,
  onOpenScanModal,
  onCancelActiveScan,
  onRequestPrune,
  onBatchJobStarted,
}: AdminScansTabProps) {
  const [showChanges, setShowChanges] = useState(false);
  const [changesFilter, setChangesFilter] = useState<ScanActionFilter>('all');
  const [changesRunId, setChangesRunId] = useState<string | null>(null);
  const [changedBooks, setChangedBooks] = useState<ScanChangedBook[]>([]);
  const [loadingChanges, setLoadingChanges] = useState(false);
  const [changesError, setChangesError] = useState<string | null>(null);

  useEffect(() => {
    if (!activeScanProgress) return;
    const isRunningPhase =
      activeScanProgress.phase !== 'completed' &&
      activeScanProgress.phase !== 'cancelled' &&
      activeScanProgress.phase !== 'failed' &&
      activeScanProgress.phase !== 'aborted';
    if (
      !isRunningPhase &&
      activeScanProgress.changedBooks &&
      !activeScanProgress.changedBooksTruncated &&
      latestRun?.id === activeScanProgress.runId
    ) {
      setChangesRunId(activeScanProgress.runId);
      setChangedBooks(activeScanProgress.changedBooks);
      setChangesError(null);
    }
  }, [activeScanProgress, latestRun?.id]);

  useEffect(() => {
    if (!latestRun) {
      setShowChanges(false);
      setChangesRunId(null);
      setChangedBooks([]);
      setChangesError(null);
      return;
    }
    if (latestRun.status === 'running') {
      setShowChanges(false);
      return;
    }
    if (changesRunId && changesRunId !== latestRun.id) {
      setShowChanges(false);
      setChangesRunId(null);
      setChangedBooks([]);
      setChangesError(null);
    }
  }, [changesRunId, latestRun]);

  const loadRunChanges = async (runId: string) => {
    if (
      activeScanProgress &&
      activeScanProgress.runId === runId &&
      activeScanProgress.changedBooks &&
      !activeScanProgress.changedBooksTruncated
    ) {
      setChangesRunId(runId);
      setChangedBooks(activeScanProgress.changedBooks);
      setChangesError(null);
      return;
    }
    setLoadingChanges(true);
    setChangesError(null);
    try {
      const res = await api.getScanRunItems(runId);
      setChangesRunId(runId);
      setChangedBooks(res.items);
    } catch (err) {
      setChangesError(err instanceof ApiError ? err.message : 'Failed to load scan details');
    } finally {
      setLoadingChanges(false);
    }
  };

  const handleToggleRunChanges = (targetFilter: ScanActionFilter = 'all') => {
    if (!latestRun || latestRun.status === 'running') return;
    if (showChanges && changesFilter === targetFilter) {
      setShowChanges(false);
      return;
    }
    setChangesFilter(targetFilter);
    setShowChanges(true);
    if (changesRunId !== latestRun.id && !loadingChanges) {
      void loadRunChanges(latestRun.id);
    }
  };

  const scannerSummary = scanning
    ? activeScanProgress && activeScanProgress.totalBooks > 0
      ? `Scanning ${Math.round(activeScanProgress.percent)}%`
      : 'Scanning…'
    : loadingAdminData
      ? '…'
      : latestRun
        ? `${latestRun.status} · ${formatRelativeTime(latestRun.finishedAt ?? latestRun.startedAt)}`
        : 'Idle';

  return (
    <div className="space-y-4">
      <SettingsPanel
        title="Library Scanner"
        summary={scannerSummary}
        autoOpen={scanning}
        bodyClassName="p-4"
      >
        {loadingAdminData ? (
          <div className="flex h-36 items-center justify-center">
            <Loader2 className="h-6 w-6 animate-spin text-amber-400" />
          </div>
        ) : (
          <>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <p className="text-sm font-medium text-stone-100">
                    {activeLibrary ? activeLibrary.name : 'All Libraries'}
                  </p>
                  {activeLibrary && !activeLibrary.usePathFallback && (
                    <span
                      title="Folder path and filename metadata fallback is disabled for scans on this library"
                      className="rounded-full bg-stone-800 px-2 py-0.5 text-[10px] font-medium text-stone-300 ring-1 ring-stone-700"
                    >
                      No path fallback
                    </span>
                  )}
                </div>
                <p className="mt-0.5 text-xs text-stone-400">
                  Incremental scan with rename recovery &amp; metadata.json sidecars
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={scanning || !activeLibrary}
                  onClick={() => onOpenScanModal(false)}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 px-3.5 py-2 text-xs font-semibold text-stone-950 transition hover:bg-amber-400 disabled:opacity-60"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${scanning ? 'animate-spin' : ''}`} />
                  {scanning ? (isScanCancelling ? 'Stopping…' : 'Scanning…') : 'Scan Library'}
                </button>
                {scanning && activeRunningScanId && (
                  <button
                    type="button"
                    disabled={isScanCancelling}
                    onClick={onCancelActiveScan}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-rose-500/40 bg-rose-500/15 px-3 py-2 text-xs font-semibold text-rose-300 transition hover:bg-rose-500/25 disabled:opacity-50"
                  >
                    <Square className="h-3 w-3 fill-current" />
                    {isScanCancelling ? 'Stopping…' : 'Cancel Scan'}
                  </button>
                )}
                {libraries.length > 1 && (
                  <button
                    type="button"
                    disabled={scanning}
                    onClick={() => onOpenScanModal(true)}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-stone-700 bg-stone-950 px-3 py-2 text-xs font-medium text-stone-200 transition hover:border-amber-500/40 hover:text-amber-300 disabled:opacity-50"
                  >
                    Scan All
                  </button>
                )}
                <button
                  type="button"
                  disabled={pruning}
                  onClick={onRequestPrune}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-stone-700 px-3 py-2 text-xs font-medium text-stone-300 transition hover:border-rose-500/40 hover:bg-rose-500/10 hover:text-rose-300 disabled:opacity-50"
                  title="Permanently delete missing books"
                >
                  {pruning ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Trash2 className="h-3.5 w-3.5" />
                  )}
                  Prune Missing
                </button>
              </div>
            </div>

            {latestRun &&
              (() => {
                const totalRunChanges =
                  latestRun.booksAdded + latestRun.booksUpdated + latestRun.booksMissing;
                const canInspectRun = latestRun.status !== 'running' && totalRunChanges > 0;

                return (
                  <>
                    <div className="mt-4 grid grid-cols-3 gap-2 rounded-xl border border-stone-800/80 bg-stone-950 p-3 text-center sm:grid-cols-6">
                      {canInspectRun && latestRun.booksAdded > 0 ? (
                        <button
                          type="button"
                          onClick={() => handleToggleRunChanges('added')}
                          title="View added books"
                          className={`rounded-lg py-1 transition ${
                            showChanges && changesFilter === 'added'
                              ? 'bg-emerald-500/15 ring-1 ring-emerald-500/40'
                              : 'hover:bg-stone-900'
                          }`}
                        >
                          <p className="text-lg font-bold text-emerald-300">
                            {latestRun.booksAdded}
                          </p>
                          <p className="text-[10px] text-emerald-400/80">Added</p>
                        </button>
                      ) : (
                        <div className="py-1">
                          <p className="text-lg font-bold text-stone-100">{latestRun.booksAdded}</p>
                          <p className="text-[10px] text-stone-500">Added</p>
                        </div>
                      )}
                      {canInspectRun && latestRun.booksUpdated > 0 ? (
                        <button
                          type="button"
                          onClick={() => handleToggleRunChanges('updated')}
                          title="View updated books"
                          className={`rounded-lg py-1 transition ${
                            showChanges && changesFilter === 'updated'
                              ? 'bg-amber-500/15 ring-1 ring-amber-500/40'
                              : 'hover:bg-stone-900'
                          }`}
                        >
                          <p className="text-lg font-bold text-amber-300">
                            {latestRun.booksUpdated}
                          </p>
                          <p className="text-[10px] text-amber-400/80">Updated</p>
                        </button>
                      ) : (
                        <div className="py-1">
                          <p className="text-lg font-bold text-stone-100">
                            {latestRun.booksUpdated}
                          </p>
                          <p className="text-[10px] text-stone-500">Updated</p>
                        </div>
                      )}
                      <div className="py-1">
                        <p className="text-lg font-bold text-stone-100">
                          {latestRun.tracksScanned}
                        </p>
                        <p className="text-[10px] text-stone-500">Probed</p>
                      </div>
                      <div className="py-1">
                        <p className="text-lg font-bold text-stone-100">
                          {latestRun.tracksSkipped}
                        </p>
                        <p className="text-[10px] text-stone-500">Skipped</p>
                      </div>
                      <div className="py-1">
                        <p className="text-lg font-bold text-stone-100">{latestRun.tracksMoved}</p>
                        <p className="text-[10px] text-stone-500">Moved</p>
                      </div>
                      {canInspectRun && latestRun.booksMissing > 0 ? (
                        <button
                          type="button"
                          onClick={() => handleToggleRunChanges('missing')}
                          title="View missing books"
                          className={`rounded-lg py-1 transition ${
                            showChanges && changesFilter === 'missing'
                              ? 'bg-rose-500/15 ring-1 ring-rose-500/40'
                              : 'hover:bg-stone-900'
                          }`}
                        >
                          <p className="text-lg font-bold text-rose-300">
                            {latestRun.booksMissing}
                          </p>
                          <p className="text-[10px] text-rose-400/80">Missing</p>
                        </button>
                      ) : (
                        <div className="py-1">
                          <p className="text-lg font-bold text-stone-100">
                            {latestRun.booksMissing}
                          </p>
                          <p className="text-[10px] text-stone-500">Missing</p>
                        </div>
                      )}
                    </div>

                    <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-[11px] text-stone-500">
                      <p>
                        Last run: <span className="text-stone-300">{latestRun.status}</span> •{' '}
                        {formatRelativeTime(latestRun.finishedAt ?? latestRun.startedAt)}
                      </p>
                      {canInspectRun && (
                        <button
                          type="button"
                          onClick={() => handleToggleRunChanges('all')}
                          className="inline-flex items-center gap-1 font-medium text-amber-400 transition hover:text-amber-300"
                        >
                          {showChanges
                            ? 'Hide changed books'
                            : `View changed books (${totalRunChanges})`}
                          {showChanges ? (
                            <ChevronUp className="h-3.5 w-3.5" />
                          ) : (
                            <ChevronDown className="h-3.5 w-3.5" />
                          )}
                        </button>
                      )}
                    </div>

                    {showChanges && canInspectRun && (
                      <ScanChangedBooksList
                        items={changedBooks}
                        booksAdded={latestRun.booksAdded}
                        booksUpdated={latestRun.booksUpdated}
                        booksMissing={latestRun.booksMissing}
                        activeFilter={changesFilter}
                        onSelectFilter={setChangesFilter}
                        isLoading={loadingChanges}
                        loadError={changesError}
                        emptyWhenNoItemsText="Detailed book list is not available for this older scan run."
                        variant="panel"
                      />
                    )}
                  </>
                );
              })()}
          </>
        )}
      </SettingsPanel>

      <ScanHistorySection libraries={libraries} refreshKey={latestRun?.id ?? null} />

      <SchedulesTab
        libraries={libraries}
        defaultOpen={defaultOpenSchedules}
        onBatchJobStarted={onBatchJobStarted}
      />
    </div>
  );
}
