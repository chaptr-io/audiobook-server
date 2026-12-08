import {
  CalendarClock,
  DatabaseBackup,
  FolderKanban,
  Monitor,
  RefreshCw,
  Shield,
  Terminal,
  Trash2,
  Users,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { AdminLibrariesTab } from '../components/admin/AdminLibrariesTab';
import { AdminScansTab } from '../components/admin/AdminScansTab';
import { AdminUsersTab } from '../components/admin/AdminUsersTab';
import { BackupsTab } from '../components/admin/BackupsTab';
import { ClientFolderSetupPanel } from '../components/admin/ClientFolderSetupPanel';
import { RecycleBinSection } from '../components/admin/RecycleBinSection';
import { ScanModeModal } from '../components/admin/ScanModeModal';
import { SchedulesTab } from '../components/admin/SchedulesTab';
import { ServerLogViewer } from '../components/admin/ServerLogViewer';
import { SystemMemoryCard } from '../components/admin/SystemMemoryCard';
import { PageHeader } from '../components/layout/PageHeader';
import { ConfirmModal } from '../components/ui/ConfirmModal';
import { SegmentedTabs } from '../components/ui/SegmentedTabs';
import { ApiError, api } from '../lib/api';
import type { BatchJob, LibrarySummary, ScanProgress, ScanRun, User } from '../types/api';

export type AdminTab =
  | 'libraries'
  | 'scans'
  | 'schedules'
  | 'backups'
  | 'users'
  | 'recycle-bin'
  | 'logs'
  | 'helpers';

function parseAdminTab(raw: string | null): AdminTab {
  if (
    raw === 'scans' ||
    raw === 'schedules' ||
    raw === 'backups' ||
    raw === 'users' ||
    raw === 'recycle-bin' ||
    raw === 'logs' ||
    raw === 'helpers'
  ) {
    return raw;
  }
  return 'libraries';
}

export interface AdminPageProps {
  libraries: LibrarySummary[];
  activeLibrary: LibrarySummary | null;
  activeLibraryId: string | null;
  currentUserId?: string | null;
  scanningLibraryIds: Set<string>;
  cancellingLibraryIds?: Set<string>;
  activeScanProgress?: ScanProgress | null;
  cancellingScanRunIds?: Set<string>;
  liveConnected?: boolean;
  onSelectLibrary: (libraryId: string) => void;
  onAddLibrary: () => void;
  onEditLibrary: (library: LibrarySummary) => void;
  onLibrariesUpdated: (updated: LibrarySummary[]) => void;
  onScanLibrary: (library: LibrarySummary) => void;
  onCancelScanLibrary?: (library: LibrarySummary) => void;
  onCancelScan?: (runId: string) => void;
  onScanCompleted?: (progress: ScanProgress) => void;
  onImportLibraryFileMetadata: (library: LibrarySummary) => void;
  onCheckLibraryFileMetadata: (library: LibrarySummary) => void;
  onSyncLibrarySidecars: (
    library: LibrarySummary,
    options: { scope: 'matched_or_analyzed' | 'matched' | 'all'; skipUpToDate: boolean }
  ) => Promise<void>;
  onOrganizeLibrary: (library: LibrarySummary) => void;
  onLibrariesReordered: (ordered: LibrarySummary[]) => void;
  onLibraryDeleted: (deletedId: string, deletedName: string) => void;
  onLibraryChanged: () => void;
  batchJobs?: BatchJob[];
  onBatchJobStarted?: (job: BatchJob) => void;
}

export function AdminPage({
  libraries,
  activeLibrary,
  activeLibraryId,
  currentUserId = null,
  scanningLibraryIds,
  cancellingLibraryIds,
  activeScanProgress = null,
  cancellingScanRunIds,
  liveConnected = false,
  onSelectLibrary,
  onAddLibrary,
  onEditLibrary,
  onLibrariesUpdated,
  onScanLibrary,
  onCancelScanLibrary,
  onCancelScan,
  onScanCompleted,
  onImportLibraryFileMetadata,
  onCheckLibraryFileMetadata,
  onSyncLibrarySidecars,
  onOrganizeLibrary,
  onLibrariesReordered,
  onLibraryDeleted,
  onLibraryChanged,
  batchJobs = [],
  onBatchJobStarted,
}: AdminPageProps) {
  const [searchParams, setSearchParams] = useSearchParams();
  const activeTab = parseAdminTab(searchParams.get('tab'));

  const setActiveTab = (tab: AdminTab) => {
    if (tab === activeTab) return;
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      if (tab === 'libraries') {
        next.delete('tab');
      } else {
        next.set('tab', tab);
      }
      return next;
    });
  };

  const [latestRun, setLatestRun] = useState<ScanRun | null>(null);
  const [users, setUsers] = useState<User[]>([]);
  const [allowRegistration, setAllowRegistration] = useState<boolean>(false);
  const [savingRegistration, setSavingRegistration] = useState(false);
  const [disableLocalLogin, setDisableLocalLogin] = useState<boolean>(false);
  const [savingDisableLocalLogin, setSavingDisableLocalLogin] = useState(false);
  const [bookHistoryEnabled, setBookHistoryEnabled] = useState<boolean>(true);
  const [bookHistoryStats, setBookHistoryStats] = useState<{
    totalEntries: number;
    booksWithHistory: number;
  }>({ totalEntries: 0, booksWithHistory: 0 });
  const [savingBookHistory, setSavingBookHistory] = useState(false);
  const [clearingBookHistory, setClearingBookHistory] = useState(false);
  const [loadingAdminData, setLoadingAdminData] = useState(true);
  const [scanning, setScanning] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [pruning, setPruning] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [watchedRunId, setWatchedRunId] = useState<string | null>(null);
  const [confirmClearBookHistoryOpen, setConfirmClearBookHistoryOpen] = useState(false);
  const [scanModalTarget, setScanModalTarget] = useState<{ scanAll: boolean } | null>(null);
  const [confirmPruneOpen, setConfirmPruneOpen] = useState(false);

  useEffect(() => {
    let active = true;
    setLoadingAdminData(true);
    Promise.all([api.getScanStatus(activeLibrary?.id), api.listUsers(), api.getAdminSettings()])
      .then(([scanRes, usersRes, settingsRes]) => {
        if (!active) return;
        setLatestRun(scanRes.latestRun);
        setScanning(scanRes.isRunning);
        setUsers(usersRes.users);
        setAllowRegistration(settingsRes.allowRegistration);
        setDisableLocalLogin(settingsRes.disableLocalLogin ?? false);
        setBookHistoryEnabled(settingsRes.bookHistoryEnabled);
        setBookHistoryStats(settingsRes.bookHistoryStats);
      })
      .catch((err) => {
        if (active) setError(err instanceof ApiError ? err.message : 'Failed to load admin data');
      })
      .finally(() => {
        if (active) setLoadingAdminData(false);
      });
    return () => {
      active = false;
    };
  }, [activeLibrary?.id]);

  // Sync live SSE scan progress into the scanner counters & completion state
  useEffect(() => {
    if (!activeScanProgress) return;
    const runStatus: ScanRun['status'] =
      activeScanProgress.phase === 'completed' ||
      activeScanProgress.phase === 'cancelled' ||
      activeScanProgress.phase === 'failed' ||
      activeScanProgress.phase === 'aborted'
        ? activeScanProgress.phase
        : 'running';
    const isRunningPhase = runStatus === 'running';

    const matchesScope =
      watchedRunId === activeScanProgress.runId ||
      activeScanProgress.libraryId === null ||
      activeScanProgress.libraryId === activeLibrary?.id;
    if (!matchesScope) return;

    setScanning(isRunningPhase);
    if (!isRunningPhase) {
      setCancelling(false);
    }
    setLatestRun((prev) => ({
      id: activeScanProgress.runId,
      libraryId: activeScanProgress.libraryId,
      status: runStatus,
      triggeredBy: prev?.triggeredBy ?? null,
      startedAt: activeScanProgress.startedAt,
      finishedAt: activeScanProgress.finishedAt,
      booksAdded: activeScanProgress.booksAdded,
      booksUpdated: activeScanProgress.booksUpdated,
      booksMissing: activeScanProgress.booksMissing,
      tracksScanned: activeScanProgress.tracksScanned,
      tracksSkipped: activeScanProgress.tracksSkipped,
      tracksMoved: activeScanProgress.tracksMoved,
      error: activeScanProgress.error,
    }));

    if (!isRunningPhase && watchedRunId === activeScanProgress.runId) {
      setWatchedRunId(null);
      if (activeScanProgress.phase !== 'completed' && activeScanProgress.phase !== 'cancelled') {
        setError(activeScanProgress.error ?? 'Scan did not complete');
      }
    }
  }, [activeLibrary?.id, activeScanProgress, watchedRunId]);

  const handleToggleRegistration = async () => {
    const nextValue = !allowRegistration;
    setSavingRegistration(true);
    setError(null);
    setMessage(null);
    try {
      const updated = await api.updateAdminSettings({ allowRegistration: nextValue });
      setAllowRegistration(updated.allowRegistration);
      setMessage(
        updated.allowRegistration
          ? 'New user registration enabled.'
          : 'New user registration disabled.'
      );
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to update registration setting');
    } finally {
      setSavingRegistration(false);
    }
  };

  const handleToggleDisableLocalLogin = async (nextValue: boolean) => {
    setSavingDisableLocalLogin(true);
    setError(null);
    setMessage(null);
    try {
      const updated = await api.updateAdminSettings({ disableLocalLogin: nextValue });
      setDisableLocalLogin(updated.disableLocalLogin);
      setMessage(
        updated.disableLocalLogin
          ? 'Local password login hidden for regular users.'
          : 'Local password login enabled.'
      );
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to update local login setting');
    } finally {
      setSavingDisableLocalLogin(false);
    }
  };

  const handleToggleBookHistory = async () => {
    const nextValue = !bookHistoryEnabled;
    setSavingBookHistory(true);
    setError(null);
    setMessage(null);
    try {
      const updated = await api.updateAdminSettings({ bookHistoryEnabled: nextValue });
      setBookHistoryEnabled(updated.bookHistoryEnabled);
      setBookHistoryStats(updated.bookHistoryStats);
      setMessage(
        updated.bookHistoryEnabled
          ? 'Book change history recording enabled.'
          : 'Book change history recording paused.'
      );
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to update book history setting');
    } finally {
      setSavingBookHistory(false);
    }
  };

  const confirmClearAllBookHistory = async () => {
    setClearingBookHistory(true);
    setError(null);
    setMessage(null);
    try {
      const res = await api.clearAllBookHistory();
      setBookHistoryStats({ totalEntries: 0, booksWithHistory: 0 });
      setMessage(`Cleared ${res.deletedCount} book history entries.`);
      setConfirmClearBookHistoryOpen(false);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to clear book history');
      setConfirmClearBookHistoryOpen(false);
    } finally {
      setClearingBookHistory(false);
    }
  };

  const handleScan = async (force = false, scanAll = false) => {
    setScanning(true);
    setError(null);
    setMessage(null);
    try {
      const targetLibraryId = scanAll ? undefined : activeLibrary?.id;
      const useAsync = liveConnected;
      const run = await api.triggerScan(force, targetLibraryId, useAsync);
      setLatestRun(run);
      if (useAsync && run.status === 'running') {
        setWatchedRunId(run.id);
        return;
      }
      onScanCompleted?.({
        runId: run.id,
        libraryId: run.libraryId ?? (scanAll ? null : (activeLibrary?.id ?? null)),
        libraryName: scanAll ? 'All Libraries' : (activeLibrary?.name ?? null),
        phase:
          run.status === 'completed'
            ? 'completed'
            : run.status === 'cancelled'
              ? 'cancelled'
              : run.status === 'aborted'
                ? 'aborted'
                : 'failed',
        processedBooks: 0,
        totalBooks: 0,
        booksAdded: run.booksAdded,
        booksUpdated: run.booksUpdated,
        booksMissing: run.booksMissing,
        tracksScanned: run.tracksScanned,
        tracksSkipped: run.tracksSkipped,
        tracksMoved: run.tracksMoved,
        currentBookTitle: null,
        percent: 100,
        startedAt: run.startedAt,
        finishedAt: run.finishedAt,
        error: run.error,
        changedBooksTruncated: false,
      });
      onLibraryChanged();
      setScanning(false);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Scan failed');
      setScanning(false);
    }
  };

  const activeRunningScanId =
    activeScanProgress &&
    (activeScanProgress.phase === 'discovering' ||
      activeScanProgress.phase === 'scanning' ||
      activeScanProgress.phase === 'finalizing' ||
      activeScanProgress.phase === 'cancelling')
      ? activeScanProgress.runId
      : scanning && watchedRunId
        ? watchedRunId
        : latestRun?.status === 'running'
          ? latestRun.id
          : null;

  const isScanCancelling =
    cancelling ||
    activeScanProgress?.phase === 'cancelling' ||
    (activeRunningScanId !== null && Boolean(cancellingScanRunIds?.has(activeRunningScanId)));

  const handleCancelActiveScan = async () => {
    if (!activeRunningScanId || isScanCancelling) return;
    setError(null);
    if (onCancelScan) {
      onCancelScan(activeRunningScanId);
      return;
    }
    setCancelling(true);
    try {
      const run = await api.cancelScan(activeRunningScanId);
      setLatestRun(run);
      if (run.status !== 'running') {
        setScanning(false);
        setWatchedRunId(null);
        onScanCompleted?.({
          runId: run.id,
          libraryId: run.libraryId ?? null,
          libraryName:
            run.libraryId === null
              ? 'All Libraries'
              : (libraries.find((l) => l.id === run.libraryId)?.name ??
                activeLibrary?.name ??
                null),
          phase:
            run.status === 'completed'
              ? 'completed'
              : run.status === 'cancelled'
                ? 'cancelled'
                : run.status === 'aborted'
                  ? 'aborted'
                  : 'failed',
          processedBooks: 0,
          totalBooks: 0,
          booksAdded: run.booksAdded,
          booksUpdated: run.booksUpdated,
          booksMissing: run.booksMissing,
          tracksScanned: run.tracksScanned,
          tracksSkipped: run.tracksSkipped,
          tracksMoved: run.tracksMoved,
          currentBookTitle: null,
          percent: 100,
          startedAt: run.startedAt,
          finishedAt: run.finishedAt,
          error: run.error,
          changedBooksTruncated: false,
        });
        onLibraryChanged();
      }
    } catch (err) {
      if (!(err instanceof ApiError && err.status === 409)) {
        setError(err instanceof ApiError ? err.message : 'Failed to cancel scan');
      }
    } finally {
      setCancelling(false);
    }
  };

  const confirmPrune = async () => {
    setPruning(true);
    setError(null);
    setMessage(null);
    try {
      const res = await api.pruneMissing(activeLibrary?.id);
      setMessage(`Pruned ${res.booksPruned} book(s) and ${res.tracksPruned} track(s).`);
      onLibraryChanged();
      setConfirmPruneOpen(false);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Prune failed');
      setConfirmPruneOpen(false);
    } finally {
      setPruning(false);
    }
  };

  return (
    <div className="mx-auto max-w-4xl space-y-5">
      <PageHeader
        title="Admin"
        subtitle="Manage libraries, run scans, configure user permissions, and set up desktop helpers."
        icon={<Shield className="h-5 w-5" />}
      />

      <SegmentedTabs
        ariaLabel="Admin sections"
        activeTab={activeTab}
        onChange={setActiveTab}
        listClassName="grid-cols-3 sm:grid-cols-7"
        tabs={[
          {
            id: 'libraries',
            label: 'Libraries',
            className: 'sm:px-2 md:px-3',
            icon: <FolderKanban className="h-3.5 w-3.5 shrink-0 text-amber-400" />,
            badge: (
              <span className="rounded-full bg-stone-950/70 px-1.5 py-0.5 text-[10px] text-stone-300">
                {libraries.length}
              </span>
            ),
          },
          {
            id: 'scans',
            label: 'Scans',
            className: 'sm:px-2 md:px-3',
            icon: (
              <RefreshCw
                className={`h-3.5 w-3.5 shrink-0 text-amber-400 ${scanning ? 'animate-spin' : ''}`}
              />
            ),
          },
          {
            id: 'schedules',
            label: 'Schedules',
            className: 'sm:px-2 md:px-3',
            icon: <CalendarClock className="h-3.5 w-3.5 shrink-0 text-amber-400" />,
          },
          {
            id: 'backups',
            label: 'Backups',
            className: 'sm:px-2 md:px-3',
            icon: <DatabaseBackup className="h-3.5 w-3.5 shrink-0 text-amber-400" />,
          },
          {
            id: 'users',
            label: 'Users',
            className: 'sm:px-2 md:px-3',
            icon: <Users className="h-3.5 w-3.5 shrink-0 text-amber-400" />,
            badge: !loadingAdminData ? (
              <span className="rounded-full bg-stone-950/70 px-1.5 py-0.5 text-[10px] text-stone-300">
                {users.length}
              </span>
            ) : undefined,
          },
          {
            id: 'recycle-bin',
            label: 'Recycle Bin',
            className: 'sm:px-2 md:px-3',
            icon: <Trash2 className="h-3.5 w-3.5 shrink-0 text-amber-400" />,
          },
          {
            id: 'logs',
            label: 'Logs',
            className: 'sm:px-2 md:px-3',
            icon: <Terminal className="h-3.5 w-3.5 shrink-0 text-amber-400" />,
          },
          {
            id: 'helpers',
            label: 'Desktop Helper',
            className: 'sm:px-2 md:px-3',
            icon: <Monitor className="h-3.5 w-3.5 shrink-0 text-amber-400" />,
          },
        ]}
      />

      {/* Status banners for Scans / Users */}
      {activeTab !== 'libraries' && message && (
        <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-2.5 text-xs text-emerald-300">
          {message}
        </div>
      )}
      {activeTab !== 'libraries' && error && (
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-300">
          {error}
        </div>
      )}

      {activeTab === 'libraries' && (
        <AdminLibrariesTab
          libraries={libraries}
          activeLibraryId={activeLibraryId}
          scanningLibraryIds={scanningLibraryIds}
          cancellingLibraryIds={cancellingLibraryIds}
          bookHistoryEnabled={bookHistoryEnabled}
          bookHistoryStats={bookHistoryStats}
          savingBookHistory={savingBookHistory}
          clearingBookHistory={clearingBookHistory}
          onSelectLibrary={onSelectLibrary}
          onAddLibrary={onAddLibrary}
          onEditLibrary={onEditLibrary}
          onScanLibrary={onScanLibrary}
          onCancelScanLibrary={onCancelScanLibrary}
          onImportLibraryFileMetadata={onImportLibraryFileMetadata}
          onCheckLibraryFileMetadata={onCheckLibraryFileMetadata}
          onSyncLibrarySidecars={onSyncLibrarySidecars}
          onOrganizeLibrary={onOrganizeLibrary}
          onLibrariesReordered={onLibrariesReordered}
          onLibraryDeleted={onLibraryDeleted}
          onToggleBookHistory={() => void handleToggleBookHistory()}
          onRequestClearBookHistory={() => setConfirmClearBookHistoryOpen(true)}
        />
      )}

      {activeTab === 'scans' && (
        <AdminScansTab
          libraries={libraries}
          activeLibrary={activeLibrary}
          loadingAdminData={loadingAdminData}
          scanning={scanning}
          isScanCancelling={isScanCancelling}
          activeRunningScanId={activeRunningScanId}
          pruning={pruning}
          latestRun={latestRun}
          activeScanProgress={activeScanProgress}
          onOpenScanModal={(scanAll) => setScanModalTarget({ scanAll })}
          onCancelActiveScan={() => void handleCancelActiveScan()}
          onRequestPrune={() => setConfirmPruneOpen(true)}
        />
      )}

      {activeTab === 'schedules' && (
        <SchedulesTab libraries={libraries} onBatchJobStarted={onBatchJobStarted} />
      )}

      {activeTab === 'users' && (
        <AdminUsersTab
          users={users}
          libraries={libraries}
          currentUserId={currentUserId}
          loadingAdminData={loadingAdminData}
          allowRegistration={allowRegistration}
          savingRegistration={savingRegistration}
          disableLocalLogin={disableLocalLogin}
          savingDisableLocalLogin={savingDisableLocalLogin}
          onToggleRegistration={() => void handleToggleRegistration()}
          onToggleDisableLocalLogin={(nextVal) => void handleToggleDisableLocalLogin(nextVal)}
          onUsersChange={setUsers}
          onStatusMessage={setMessage}
          onStatusError={setError}
        />
      )}

      {activeTab === 'recycle-bin' && (
        <RecycleBinSection
          libraries={libraries}
          onLibraryChanged={onLibraryChanged}
          onBatchJobStarted={onBatchJobStarted}
        />
      )}

      {activeTab === 'backups' && (
        <BackupsTab batchJobs={batchJobs} onBatchJobStarted={onBatchJobStarted} />
      )}

      {activeTab === 'logs' && (
        <div className="space-y-4">
          <SystemMemoryCard />
          <ServerLogViewer />
        </div>
      )}

      {activeTab === 'helpers' && (
        <ClientFolderSetupPanel libraries={libraries} onLibrariesUpdated={onLibrariesUpdated} />
      )}

      {confirmClearBookHistoryOpen && (
        <ConfirmModal
          title="Clear All Book History?"
          message={`Clear all ${bookHistoryStats.totalEntries} recorded book history entries across all books? This cannot be undone.`}
          confirmLabel="Clear History"
          confirmingLabel="Clearing…"
          tone="danger"
          busy={clearingBookHistory}
          onConfirm={confirmClearAllBookHistory}
          onClose={() => setConfirmClearBookHistoryOpen(false)}
        />
      )}

      <ScanModeModal
        isOpen={scanModalTarget !== null}
        scopeLabel={
          scanModalTarget?.scanAll
            ? 'All Libraries'
            : activeLibrary
              ? `"${activeLibrary.name}"`
              : 'Library'
        }
        isBusy={scanning}
        onClose={() => setScanModalTarget(null)}
        onConfirm={() => {
          const target = scanModalTarget;
          setScanModalTarget(null);
          if (target) {
            void handleScan(false, target.scanAll);
          }
        }}
      />

      {confirmPruneOpen && (
        <ConfirmModal
          title="Prune Missing Books?"
          message={
            <>
              Permanently delete all missing (soft-deleted) books and tracks{' '}
              {activeLibrary ? (
                <>
                  in <span className="font-semibold text-stone-100">{activeLibrary.name}</span>
                </>
              ) : (
                'across all libraries'
              )}
              ? This cannot be undone.
            </>
          }
          confirmLabel="Prune"
          confirmingLabel="Pruning…"
          tone="danger"
          busy={pruning}
          onConfirm={confirmPrune}
          onClose={() => setConfirmPruneOpen(false)}
        />
      )}
    </div>
  );
}
