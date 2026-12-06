import {
  AlertCircle,
  CalendarClock,
  ChevronDown,
  ChevronUp,
  DatabaseBackup,
  FolderKanban,
  Loader2,
  Monitor,
  PlusCircle,
  RefreshCw,
  Shield,
  Square,
  Terminal,
  Trash2,
  Unlink,
  UserPlus,
  Users,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { BackupsTab } from '../components/admin/BackupsTab';
import { ClientFolderSetupPanel } from '../components/admin/ClientFolderSetupPanel';
import { CreateUserModal } from '../components/admin/CreateUserModal';
import { RecycleBinSection } from '../components/admin/RecycleBinSection';
import { ScanHistorySection } from '../components/admin/ScanHistorySection';
import { ScanModeModal } from '../components/admin/ScanModeModal';
import { SchedulesTab } from '../components/admin/SchedulesTab';
import { ServerLogViewer } from '../components/admin/ServerLogViewer';
import { SsoSettingsSection } from '../components/admin/SsoSettingsSection';
import { SystemMemoryCard } from '../components/admin/SystemMemoryCard';
import { PageHeader } from '../components/layout/PageHeader';
import { ClearableInput } from '../components/ui/ClearableInput';
import { ConfirmModal } from '../components/ui/ConfirmModal';
import { SegmentedTabs } from '../components/ui/SegmentedTabs';
import { ApiError, api } from '../lib/api';
import { formatRelativeTime } from '../lib/format';
import { isUserRestricted } from '../lib/permissions';
import type {
  BatchJob,
  LibrarySummary,
  ScanBookAction,
  ScanChangedBook,
  ScanProgress,
  ScanRun,
  User,
} from '../types/api';
import { LibrariesPage } from './LibrariesPage';

export type AdminTab =
  | 'libraries'
  | 'scans'
  | 'schedules'
  | 'backups'
  | 'users'
  | 'recycle-bin'
  | 'logs'
  | 'helpers';
type ScanActionFilter = 'all' | ScanBookAction;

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

  // Scans & users state
  const [latestRun, setLatestRun] = useState<ScanRun | null>(null);
  const [users, setUsers] = useState<User[]>([]);
  const [allowRegistration, setAllowRegistration] = useState<boolean>(true);
  const [savingRegistration, setSavingRegistration] = useState(false);
  const [disableLocalLogin, setDisableLocalLogin] = useState<boolean>(false);
  const [savingDisableLocalLogin, setSavingDisableLocalLogin] = useState(false);
  const [createUserModalOpen, setCreateUserModalOpen] = useState(false);
  const [unlinkingIdentityId, setUnlinkingIdentityId] = useState<string | null>(null);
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
  const [showChanges, setShowChanges] = useState(false);
  const [changesFilter, setChangesFilter] = useState<ScanActionFilter>('all');
  const [changesRunId, setChangesRunId] = useState<string | null>(null);
  const [changedBooks, setChangedBooks] = useState<ScanChangedBook[]>([]);
  const [loadingChanges, setLoadingChanges] = useState(false);
  const [changesError, setChangesError] = useState<string | null>(null);

  // User permissions editor state
  const [editingUserId, setEditingUserId] = useState<string | null>(null);
  const [draftEmail, setDraftEmail] = useState('');
  const [draftRole, setDraftRole] = useState<'admin' | 'user'>('user');
  const [draftIsActive, setDraftIsActive] = useState(true);
  const [draftCanAccessAllLibraries, setDraftCanAccessAllLibraries] = useState(true);
  const [draftAllowedLibraryIds, setDraftAllowedLibraryIds] = useState<string[]>([]);
  const [draftCanDownload, setDraftCanDownload] = useState(true);
  const [draftCanAccessExplicit, setDraftCanAccessExplicit] = useState(true);
  const [savingUser, setSavingUser] = useState(false);
  const [userEditError, setUserEditError] = useState<string | null>(null);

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

  const [confirmClearBookHistoryOpen, setConfirmClearBookHistoryOpen] = useState(false);

  const handleClearAllBookHistory = () => {
    setConfirmClearBookHistoryOpen(true);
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

    if (
      !isRunningPhase &&
      activeScanProgress.changedBooks &&
      !activeScanProgress.changedBooksTruncated
    ) {
      setChangesRunId(activeScanProgress.runId);
      setChangedBooks(activeScanProgress.changedBooks);
      setChangesError(null);
    }

    if (!isRunningPhase && watchedRunId === activeScanProgress.runId) {
      setWatchedRunId(null);
      if (activeScanProgress.phase !== 'completed' && activeScanProgress.phase !== 'cancelled') {
        setError(activeScanProgress.error ?? 'Scan did not complete');
      }
    }
  }, [activeLibrary?.id, activeScanProgress, watchedRunId]);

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

  const [scanModalTarget, setScanModalTarget] = useState<{ scanAll: boolean } | null>(null);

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

  const [confirmPruneOpen, setConfirmPruneOpen] = useState(false);

  const handlePrune = () => {
    setConfirmPruneOpen(true);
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

  const openUserEditor = (target: User) => {
    if (editingUserId === target.id) {
      setEditingUserId(null);
      setUserEditError(null);
      return;
    }
    setEditingUserId(target.id);
    setDraftEmail(target.email ?? '');
    setDraftRole(target.role);
    setDraftIsActive(target.isActive ?? true);
    setDraftCanAccessAllLibraries(target.permissions?.canAccessAllLibraries ?? true);
    setDraftAllowedLibraryIds(target.permissions?.allowedLibraryIds ?? []);
    setDraftCanDownload(target.permissions?.canDownload ?? true);
    setDraftCanAccessExplicit(target.permissions?.canAccessExplicit ?? true);
    setUserEditError(null);
  };

  const toggleDraftLibrary = (libraryId: string) => {
    setDraftAllowedLibraryIds((prev) =>
      prev.includes(libraryId) ? prev.filter((id) => id !== libraryId) : [...prev, libraryId]
    );
  };

  const handleSaveUserPermissions = async (target: User) => {
    setSavingUser(true);
    setUserEditError(null);
    setError(null);
    setMessage(null);
    try {
      const res = await api.updateAdminUser(target.id, {
        email: draftEmail.trim() || null,
        role: draftRole,
        isActive: draftIsActive,
        canAccessAllLibraries: draftCanAccessAllLibraries,
        allowedLibraryIds: draftAllowedLibraryIds,
        canDownload: draftCanDownload,
        canAccessExplicit: draftCanAccessExplicit,
      });
      setUsers((prev) => prev.map((u) => (u.id === target.id ? res.user : u)));
      setEditingUserId(null);
      setMessage(`Updated permissions for "${res.user.username}".`);
    } catch (err) {
      setUserEditError(err instanceof ApiError ? err.message : 'Failed to update user permissions');
    } finally {
      setSavingUser(false);
    }
  };

  const handleUnlinkSsoIdentity = async (userId: string, identityId: string) => {
    setUnlinkingIdentityId(identityId);
    setUserEditError(null);
    try {
      await api.unlinkUserSsoIdentity(userId, identityId);
      setUsers((prev) =>
        prev.map((u) =>
          u.id === userId
            ? { ...u, ssoIdentities: (u.ssoIdentities ?? []).filter((id) => id.id !== identityId) }
            : u
        )
      );
      setMessage('Unlinked SSO identity.');
    } catch (err) {
      setUserEditError(err instanceof ApiError ? err.message : 'Failed to unlink SSO identity');
    } finally {
      setUnlinkingIdentityId(null);
    }
  };

  const activeAdminCount = users.filter((u) => u.role === 'admin' && (u.isActive ?? true)).length;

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
        <div className="space-y-4">
          <LibrariesPage
            embedded
            libraries={libraries}
            activeLibraryId={activeLibraryId}
            scanningLibraryIds={scanningLibraryIds}
            cancellingLibraryIds={cancellingLibraryIds}
            onSelectLibrary={onSelectLibrary}
            onAddLibrary={onAddLibrary}
            onEditLibrary={onEditLibrary}
            onScanLibrary={onScanLibrary}
            onCancelScanLibrary={onCancelScanLibrary}
            onImportLibraryFileMetadata={onImportLibraryFileMetadata}
            onCheckLibraryFileMetadata={onCheckLibraryFileMetadata}
            onOrganizeLibrary={onOrganizeLibrary}
            onLibrariesReordered={onLibrariesReordered}
            onLibraryDeleted={onLibraryDeleted}
          />

          <div className="rounded-2xl border border-stone-800/90 bg-stone-900/50 p-4 shadow-xl sm:p-5">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0">
                <div className="text-sm font-semibold text-stone-100">Book change history</div>
                <p className="mt-0.5 text-xs text-stone-400">
                  {bookHistoryEnabled
                    ? 'Recording all metadata, cover, file, and scan changes across all libraries with revert support.'
                    : 'Paused. Existing history is preserved until cleared.'}
                </p>
                <p className="mt-1 text-[11px] text-stone-500">
                  {bookHistoryStats.totalEntries.toLocaleString()}{' '}
                  {bookHistoryStats.totalEntries === 1 ? 'entry' : 'entries'} across{' '}
                  {bookHistoryStats.booksWithHistory.toLocaleString()}{' '}
                  {bookHistoryStats.booksWithHistory === 1 ? 'book' : 'books'}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-2.5">
                {bookHistoryStats.totalEntries > 0 && (
                  <button
                    type="button"
                    disabled={clearingBookHistory || savingBookHistory}
                    onClick={() => void handleClearAllBookHistory()}
                    className="rounded-lg border border-stone-700 px-2.5 py-1 text-xs font-medium text-stone-300 transition hover:border-red-500/50 hover:bg-red-500/10 hover:text-red-300 disabled:opacity-50"
                  >
                    {clearingBookHistory ? 'Clearing…' : 'Clear all'}
                  </button>
                )}
                <button
                  type="button"
                  role="switch"
                  aria-checked={bookHistoryEnabled}
                  aria-label="Book change history"
                  disabled={savingBookHistory}
                  onClick={() => void handleToggleBookHistory()}
                  className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border transition focus:outline-none focus:ring-2 focus:ring-amber-500/40 disabled:cursor-not-allowed disabled:opacity-60 ${
                    bookHistoryEnabled
                      ? 'border-amber-500/60 bg-amber-500'
                      : 'border-stone-700 bg-stone-800'
                  }`}
                >
                  <span
                    className={`inline-block h-4 w-4 transform rounded-full bg-stone-950 shadow transition ${
                      bookHistoryEnabled ? 'translate-x-5' : 'translate-x-1'
                    }`}
                  />
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {activeTab === 'scans' && (
        <div className="rounded-2xl border border-stone-800/90 bg-stone-900/50 p-5 shadow-xl">
          {loadingAdminData ? (
            <div className="flex h-36 items-center justify-center">
              <Loader2 className="h-6 w-6 animate-spin text-amber-400" />
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-base font-semibold text-stone-100">
                      Library Scanner{activeLibrary ? ` • ${activeLibrary.name}` : ''}
                    </h2>
                    {activeLibrary?.metadataPrecedence === 'audio_first' && (
                      <span
                        title="Embedded audio file metadata takes priority over metadata.json during scans"
                        className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-medium text-amber-300 ring-1 ring-amber-500/30"
                      >
                        Audio tags first
                      </span>
                    )}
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
                    onClick={() => setScanModalTarget({ scanAll: false })}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 px-3.5 py-2 text-xs font-semibold text-stone-950 transition hover:bg-amber-400 disabled:opacity-60"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${scanning ? 'animate-spin' : ''}`} />
                    {scanning ? (isScanCancelling ? 'Stopping…' : 'Scanning…') : 'Scan Library'}
                  </button>
                  {scanning && activeRunningScanId && (
                    <button
                      type="button"
                      disabled={isScanCancelling}
                      onClick={() => void handleCancelActiveScan()}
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
                      onClick={() => setScanModalTarget({ scanAll: true })}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-stone-700 bg-stone-950 px-3 py-2 text-xs font-medium text-stone-200 transition hover:border-amber-500/40 hover:text-amber-300 disabled:opacity-50"
                    >
                      Scan All
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={pruning}
                    onClick={() => void handlePrune()}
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
                  const activeCategoryCount =
                    (latestRun.booksAdded > 0 ? 1 : 0) +
                    (latestRun.booksUpdated > 0 ? 1 : 0) +
                    (latestRun.booksMissing > 0 ? 1 : 0);
                  const visibleChanges =
                    changesFilter === 'all'
                      ? changedBooks
                      : changedBooks.filter((item) => item.action === changesFilter);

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
                            <p className="text-[10px] text-emerald-400/80 underline decoration-dotted underline-offset-2">
                              Added
                            </p>
                          </button>
                        ) : (
                          <div className="py-1">
                            <p className="text-lg font-bold text-stone-100">
                              {latestRun.booksAdded}
                            </p>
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
                            <p className="text-[10px] text-amber-400/80 underline decoration-dotted underline-offset-2">
                              Updated
                            </p>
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
                          <p className="text-lg font-bold text-stone-100">
                            {latestRun.tracksMoved}
                          </p>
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
                            <p className="text-[10px] text-rose-400/80 underline decoration-dotted underline-offset-2">
                              Missing
                            </p>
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
                        <div className="mt-3 overflow-hidden rounded-xl border border-stone-800/80 bg-stone-950">
                          {activeCategoryCount > 1 && (
                            <div className="flex flex-wrap items-center gap-1 border-b border-stone-800/80 px-3 py-2">
                              <button
                                type="button"
                                onClick={() => setChangesFilter('all')}
                                className={`rounded-md px-2 py-0.5 text-[11px] font-medium transition ${
                                  changesFilter === 'all'
                                    ? 'bg-stone-800 text-stone-100'
                                    : 'text-stone-400 hover:bg-stone-800/60 hover:text-stone-200'
                                }`}
                              >
                                All ({totalRunChanges})
                              </button>
                              {latestRun.booksUpdated > 0 && (
                                <button
                                  type="button"
                                  onClick={() => setChangesFilter('updated')}
                                  className={`rounded-md px-2 py-0.5 text-[11px] font-medium transition ${
                                    changesFilter === 'updated'
                                      ? 'bg-amber-500/20 text-amber-300'
                                      : 'text-stone-400 hover:bg-stone-800/60 hover:text-amber-300'
                                  }`}
                                >
                                  Updated ({latestRun.booksUpdated})
                                </button>
                              )}
                              {latestRun.booksAdded > 0 && (
                                <button
                                  type="button"
                                  onClick={() => setChangesFilter('added')}
                                  className={`rounded-md px-2 py-0.5 text-[11px] font-medium transition ${
                                    changesFilter === 'added'
                                      ? 'bg-emerald-500/20 text-emerald-300'
                                      : 'text-stone-400 hover:bg-stone-800/60 hover:text-emerald-300'
                                  }`}
                                >
                                  Added ({latestRun.booksAdded})
                                </button>
                              )}
                              {latestRun.booksMissing > 0 && (
                                <button
                                  type="button"
                                  onClick={() => setChangesFilter('missing')}
                                  className={`rounded-md px-2 py-0.5 text-[11px] font-medium transition ${
                                    changesFilter === 'missing'
                                      ? 'bg-rose-500/20 text-rose-300'
                                      : 'text-stone-400 hover:bg-stone-800/60 hover:text-rose-300'
                                  }`}
                                >
                                  Missing ({latestRun.booksMissing})
                                </button>
                              )}
                            </div>
                          )}

                          <div className="max-h-80 overflow-y-auto px-3.5 py-2.5">
                            {loadingChanges ? (
                              <div className="flex items-center justify-center gap-2 py-4 text-xs text-stone-400">
                                <Loader2 className="h-4 w-4 animate-spin text-amber-400" />
                                Loading changed books…
                              </div>
                            ) : changesError ? (
                              <p className="py-2 text-xs text-rose-300">{changesError}</p>
                            ) : visibleChanges.length === 0 ? (
                              <p className="py-2 text-xs text-stone-500">
                                {changedBooks.length === 0
                                  ? 'Detailed book list is not available for this older scan run.'
                                  : 'No books in this category.'}
                              </p>
                            ) : (
                              <ul className="space-y-2 text-xs">
                                {visibleChanges.map((item, idx) => (
                                  <li
                                    key={`${item.action}-${item.bookId ?? item.title}-${idx}`}
                                    className="flex items-start gap-2"
                                  >
                                    {item.action === 'updated' ? (
                                      <RefreshCw className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" />
                                    ) : item.action === 'added' ? (
                                      <PlusCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400" />
                                    ) : (
                                      <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-400" />
                                    )}
                                    <div className="min-w-0 flex-1">
                                      <div className="flex items-baseline gap-1.5">
                                        {item.bookId ? (
                                          <Link
                                            to={`/books/${item.bookId}`}
                                            className="truncate font-medium text-stone-200 transition hover:text-amber-300"
                                            title={
                                              item.author
                                                ? `${item.title} — ${item.author}`
                                                : item.title
                                            }
                                          >
                                            {item.title}
                                          </Link>
                                        ) : (
                                          <span
                                            className="truncate font-medium text-stone-300"
                                            title={
                                              item.author
                                                ? `${item.title} — ${item.author}`
                                                : item.title
                                            }
                                          >
                                            {item.title}
                                          </span>
                                        )}
                                        {changesFilter === 'all' && activeCategoryCount > 1 && (
                                          <span
                                            className={`shrink-0 text-[10px] font-medium ${
                                              item.action === 'updated'
                                                ? 'text-amber-400/90'
                                                : item.action === 'added'
                                                  ? 'text-emerald-400/90'
                                                  : 'text-rose-400/90'
                                            }`}
                                          >
                                            {item.action}
                                          </span>
                                        )}
                                      </div>
                                      {item.reasons.length > 0 ? (
                                        <div className="text-[11px] leading-snug text-stone-400">
                                          {item.reasons.join(' · ')}
                                        </div>
                                      ) : item.author ? (
                                        <div className="truncate text-[11px] text-stone-500">
                                          {item.author}
                                        </div>
                                      ) : null}
                                    </div>
                                  </li>
                                ))}
                              </ul>
                            )}
                          </div>
                        </div>
                      )}
                    </>
                  );
                })()}
            </>
          )}
        </div>
      )}

      {activeTab === 'scans' && (
        <ScanHistorySection libraries={libraries} refreshKey={latestRun?.id ?? null} />
      )}

      {activeTab === 'schedules' && <SchedulesTab libraries={libraries} />}

      {activeTab === 'users' && (
        <div className="rounded-2xl border border-stone-800/90 bg-stone-900/50 p-5 shadow-xl">
          {loadingAdminData ? (
            <div className="flex h-36 items-center justify-center">
              <Loader2 className="h-6 w-6 animate-spin text-amber-400" />
            </div>
          ) : (
            <>
              <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Users className="h-4 w-4 text-amber-400" />
                  <h2 className="text-base font-semibold text-stone-100">Users ({users.length})</h2>
                </div>
                <button
                  type="button"
                  onClick={() => setCreateUserModalOpen(true)}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 px-3 py-1.5 text-xs font-semibold text-stone-950 transition hover:bg-amber-400"
                >
                  <UserPlus className="h-3.5 w-3.5" />
                  Add User
                </button>
              </div>

              <div className="mb-4 flex items-center justify-between gap-4 rounded-xl border border-stone-800/90 bg-stone-950/60 px-4 py-3">
                <div className="min-w-0">
                  <div className="text-xs font-medium text-stone-200">
                    Allow new user registration
                  </div>
                  <p className="mt-0.5 text-[11px] text-stone-400">
                    {allowRegistration
                      ? 'New accounts can be created from the sign-in screen.'
                      : 'Registration is closed; only existing accounts can sign in.'}
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={allowRegistration}
                  aria-label="Allow new user registration"
                  disabled={savingRegistration}
                  onClick={() => void handleToggleRegistration()}
                  className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border transition focus:outline-none focus:ring-2 focus:ring-amber-500/40 disabled:cursor-not-allowed disabled:opacity-60 ${
                    allowRegistration
                      ? 'border-amber-500/60 bg-amber-500'
                      : 'border-stone-700 bg-stone-800'
                  }`}
                >
                  <span
                    className={`inline-block h-4 w-4 transform rounded-full bg-stone-950 shadow transition ${
                      allowRegistration ? 'translate-x-5' : 'translate-x-1'
                    }`}
                  />
                </button>
              </div>

              <div className="divide-y divide-stone-800/70">
                {users.map((u) => {
                  const isEditing = editingUserId === u.id;
                  const isSelf = Boolean(currentUserId && u.id === currentUserId);
                  const isActive = u.isActive ?? true;
                  const isLastActiveAdmin = u.role === 'admin' && isActive && activeAdminCount <= 1;
                  const lockAdminStatus = isSelf || isLastActiveAdmin;
                  const restricted = isUserRestricted(u);

                  return (
                    <div key={u.id} className="py-3">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                        <div className="flex min-w-0 flex-wrap items-center gap-2">
                          <span className="truncate font-medium text-stone-200">{u.username}</span>
                          {u.email && (
                            <span className="truncate text-xs text-stone-400">{u.email}</span>
                          )}
                          {isSelf && <span className="text-[11px] text-stone-500">(you)</span>}
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          {u.hasPassword === false && (
                            <span className="rounded-full bg-sky-500/15 px-2 py-0.5 text-[10px] font-semibold uppercase text-sky-300">
                              SSO-only
                            </span>
                          )}
                          <span
                            className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase ${
                              u.role === 'admin'
                                ? 'bg-amber-500/15 text-amber-300'
                                : 'bg-stone-800 text-stone-400'
                            }`}
                          >
                            {u.role}
                          </span>
                          {!isActive && (
                            <span className="rounded-full bg-rose-500/15 px-2 py-0.5 text-[10px] font-semibold uppercase text-rose-300">
                              Disabled
                            </span>
                          )}
                          {isActive && restricted && (
                            <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold uppercase text-amber-300">
                              Restricted
                            </span>
                          )}
                          <span className="text-xs text-stone-500">
                            {new Date(u.createdAt).toLocaleDateString()}
                          </span>
                          <button
                            type="button"
                            onClick={() => openUserEditor(u)}
                            aria-expanded={isEditing}
                            className={`ml-1 inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-medium transition ${
                              isEditing
                                ? 'border-amber-500/50 bg-amber-500/15 text-amber-300'
                                : 'border-stone-700 bg-stone-900 text-stone-300 hover:border-stone-600 hover:text-stone-100'
                            }`}
                          >
                            <span>Permissions</span>
                            {isEditing ? (
                              <ChevronUp className="h-3 w-3" />
                            ) : (
                              <ChevronDown className="h-3 w-3" />
                            )}
                          </button>
                        </div>
                      </div>

                      {isEditing && (
                        <div className="mt-3 space-y-3 rounded-xl border border-stone-800 bg-stone-950/75 p-4 text-xs">
                          {userEditError && (
                            <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-[11px] text-rose-300">
                              {userEditError}
                            </div>
                          )}

                          {/* Email & SSO identities */}
                          <div className="space-y-2.5 border-b border-stone-800/80 pb-3">
                            <div>
                              <label
                                htmlFor={`user-email-${u.id}`}
                                className="mb-1 block font-medium text-stone-200"
                              >
                                Email (for SSO matching)
                              </label>
                              <ClearableInput
                                id={`user-email-${u.id}`}
                                name="email"
                                type="email"
                                disabled={savingUser}
                                value={draftEmail}
                                onChange={(e) => setDraftEmail(e.target.value)}
                                onClear={() => setDraftEmail('')}
                                clearLabel="Clear email"
                                placeholder="user@example.com"
                                className="w-full rounded-lg border border-stone-700/80 bg-stone-900 px-3 py-1.5 text-xs text-stone-100 placeholder-stone-500 outline-none focus:border-amber-500/70"
                              />
                            </div>
                            {(u.ssoIdentities?.length ?? 0) > 0 && (
                              <div className="space-y-1.5">
                                <div className="font-medium text-stone-300">
                                  Linked SSO Identities
                                </div>
                                {u.ssoIdentities?.map((ident) => (
                                  <div
                                    key={ident.id}
                                    className="flex items-center justify-between gap-2 rounded-lg border border-stone-800 bg-stone-900/70 px-2.5 py-1.5"
                                  >
                                    <div className="min-w-0">
                                      <span className="font-medium text-stone-200">
                                        {ident.providerName}
                                      </span>
                                      {ident.email && (
                                        <span className="ml-1.5 text-stone-400">
                                          ({ident.email})
                                        </span>
                                      )}
                                    </div>
                                    <button
                                      type="button"
                                      disabled={unlinkingIdentityId === ident.id}
                                      onClick={() => void handleUnlinkSsoIdentity(u.id, ident.id)}
                                      className="inline-flex items-center gap-1 rounded-md border border-stone-700 bg-stone-950 px-2 py-0.5 text-[11px] text-stone-300 transition hover:border-rose-500/50 hover:text-rose-300 disabled:opacity-50"
                                    >
                                      {unlinkingIdentityId === ident.id ? (
                                        <Loader2 className="h-3 w-3 animate-spin" />
                                      ) : (
                                        <Unlink className="h-3 w-3" />
                                      )}
                                      Unlink
                                    </button>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>

                          {/* Role */}
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div>
                              <div className="font-medium text-stone-200">Account role</div>
                              {lockAdminStatus && (
                                <p className="mt-0.5 text-[11px] text-stone-500">
                                  {isSelf
                                    ? 'You cannot demote or disable your own account.'
                                    : 'At least one active admin is required.'}
                                </p>
                              )}
                            </div>
                            <div className="inline-flex rounded-lg border border-stone-800 bg-stone-900 p-0.5">
                              {(['user', 'admin'] as const).map((roleOption) => {
                                const selected = draftRole === roleOption;
                                const disabledOption = lockAdminStatus && roleOption === 'user';
                                return (
                                  <button
                                    key={roleOption}
                                    type="button"
                                    disabled={savingUser || disabledOption}
                                    onClick={() => setDraftRole(roleOption)}
                                    className={`rounded-md px-2.5 py-1 text-[11px] font-semibold capitalize transition disabled:cursor-not-allowed disabled:opacity-45 ${
                                      selected
                                        ? 'bg-amber-500 text-stone-950'
                                        : 'text-stone-300 hover:text-stone-100'
                                    }`}
                                  >
                                    {roleOption}
                                  </button>
                                );
                              })}
                            </div>
                          </div>

                          {/* Account active */}
                          <div className="flex items-center justify-between gap-3 border-t border-stone-800/80 pt-3">
                            <div className="min-w-0">
                              <div className="font-medium text-stone-200">Account active</div>
                              <p className="mt-0.5 text-[11px] text-stone-400">
                                Suspended accounts are immediately signed out and blocked from
                                signing in.
                              </p>
                            </div>
                            <button
                              type="button"
                              role="switch"
                              aria-checked={draftIsActive}
                              aria-label={`Account active for ${u.username}`}
                              disabled={savingUser || lockAdminStatus}
                              onClick={() => setDraftIsActive((v) => !v)}
                              className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border transition disabled:cursor-not-allowed disabled:opacity-45 ${
                                draftIsActive
                                  ? 'border-emerald-500/60 bg-emerald-500'
                                  : 'border-stone-700 bg-stone-800'
                              }`}
                            >
                              <span
                                className={`inline-block h-3.5 w-3.5 transform rounded-full bg-stone-950 shadow transition ${
                                  draftIsActive ? 'translate-x-4' : 'translate-x-0.5'
                                }`}
                              />
                            </button>
                          </div>

                          {draftRole === 'admin' && (
                            <div className="rounded-lg border border-amber-500/25 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-200/90">
                              Admins always have full access to all libraries, downloads, and
                              explicit content. Any restrictions saved below will apply if demoted
                              to User.
                            </div>
                          )}

                          {/* Library access */}
                          <div className="space-y-2 border-t border-stone-800/80 pt-3">
                            <div className="flex items-center justify-between gap-3">
                              <div className="min-w-0">
                                <div className="font-medium text-stone-200">
                                  Access all libraries
                                </div>
                                <p className="mt-0.5 text-[11px] text-stone-400">
                                  {draftCanAccessAllLibraries
                                    ? 'User can browse and listen to every library.'
                                    : 'Restrict user to the selected libraries below.'}
                                </p>
                              </div>
                              <button
                                type="button"
                                role="switch"
                                aria-checked={draftCanAccessAllLibraries}
                                aria-label={`Access all libraries for ${u.username}`}
                                disabled={savingUser}
                                onClick={() => setDraftCanAccessAllLibraries((v) => !v)}
                                className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border transition disabled:opacity-45 ${
                                  draftCanAccessAllLibraries
                                    ? 'border-amber-500/60 bg-amber-500'
                                    : 'border-stone-700 bg-stone-800'
                                }`}
                              >
                                <span
                                  className={`inline-block h-3.5 w-3.5 transform rounded-full bg-stone-950 shadow transition ${
                                    draftCanAccessAllLibraries ? 'translate-x-4' : 'translate-x-0.5'
                                  }`}
                                />
                              </button>
                            </div>

                            {!draftCanAccessAllLibraries && (
                              <div className="space-y-1.5 rounded-lg border border-stone-800 bg-stone-900/60 p-2.5">
                                <div className="flex items-center justify-between text-[11px] text-stone-400">
                                  <span>
                                    Allowed libraries ({draftAllowedLibraryIds.length}/
                                    {libraries.length})
                                  </span>
                                  <div className="flex items-center gap-2">
                                    <button
                                      type="button"
                                      disabled={savingUser}
                                      onClick={() =>
                                        setDraftAllowedLibraryIds(libraries.map((l) => l.id))
                                      }
                                      className="text-amber-400 hover:text-amber-300"
                                    >
                                      Select all
                                    </button>
                                    <button
                                      type="button"
                                      disabled={savingUser}
                                      onClick={() => setDraftAllowedLibraryIds([])}
                                      className="text-stone-400 hover:text-stone-200"
                                    >
                                      Clear
                                    </button>
                                  </div>
                                </div>
                                {libraries.length === 0 ? (
                                  <p className="text-[11px] text-stone-500">
                                    No libraries configured.
                                  </p>
                                ) : (
                                  <div className="grid grid-cols-1 gap-1 sm:grid-cols-2">
                                    {libraries.map((lib) => {
                                      const checked = draftAllowedLibraryIds.includes(lib.id);
                                      return (
                                        <label
                                          key={lib.id}
                                          className={`flex cursor-pointer items-center gap-2 rounded-lg border px-2.5 py-1.5 transition ${
                                            checked
                                              ? 'border-amber-500/40 bg-amber-500/10 text-stone-100'
                                              : 'border-stone-800 bg-stone-950/60 text-stone-400 hover:border-stone-700'
                                          }`}
                                        >
                                          <input
                                            id={`user-lib-${u.id}-${lib.id}`}
                                            name="allowedLibraryIds"
                                            type="checkbox"
                                            checked={checked}
                                            disabled={savingUser}
                                            onChange={() => toggleDraftLibrary(lib.id)}
                                            className="h-3.5 w-3.5 rounded border-stone-700 bg-stone-900 text-amber-500 focus:ring-amber-500/40"
                                          />
                                          <span className="truncate">{lib.name}</span>
                                        </label>
                                      );
                                    })}
                                  </div>
                                )}
                                {draftAllowedLibraryIds.length === 0 && (
                                  <p className="text-[11px] text-amber-300/90">
                                    User will see 0 libraries until at least one is selected.
                                  </p>
                                )}
                              </div>
                            )}
                          </div>

                          {/* Capabilities */}
                          <div className="space-y-2.5 border-t border-stone-800/80 pt-3">
                            <div className="flex items-center justify-between gap-3">
                              <div className="min-w-0">
                                <div className="font-medium text-stone-200">Can download files</div>
                                <p className="mt-0.5 text-[11px] text-stone-400">
                                  Allow offline downloads, track/file downloads, and batch ZIP
                                  exports.
                                </p>
                              </div>
                              <button
                                type="button"
                                role="switch"
                                aria-checked={draftCanDownload}
                                aria-label={`Can download files for ${u.username}`}
                                disabled={savingUser}
                                onClick={() => setDraftCanDownload((v) => !v)}
                                className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border transition disabled:opacity-45 ${
                                  draftCanDownload
                                    ? 'border-amber-500/60 bg-amber-500'
                                    : 'border-stone-700 bg-stone-800'
                                }`}
                              >
                                <span
                                  className={`inline-block h-3.5 w-3.5 transform rounded-full bg-stone-950 shadow transition ${
                                    draftCanDownload ? 'translate-x-4' : 'translate-x-0.5'
                                  }`}
                                />
                              </button>
                            </div>

                            <div className="flex items-center justify-between gap-3">
                              <div className="min-w-0">
                                <div className="font-medium text-stone-200">
                                  Can access explicit content
                                </div>
                                <p className="mt-0.5 text-[11px] text-stone-400">
                                  When off, books marked explicit are hidden across the library.
                                </p>
                              </div>
                              <button
                                type="button"
                                role="switch"
                                aria-checked={draftCanAccessExplicit}
                                aria-label={`Can access explicit content for ${u.username}`}
                                disabled={savingUser}
                                onClick={() => setDraftCanAccessExplicit((v) => !v)}
                                className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border transition disabled:opacity-45 ${
                                  draftCanAccessExplicit
                                    ? 'border-amber-500/60 bg-amber-500'
                                    : 'border-stone-700 bg-stone-800'
                                }`}
                              >
                                <span
                                  className={`inline-block h-3.5 w-3.5 transform rounded-full bg-stone-950 shadow transition ${
                                    draftCanAccessExplicit ? 'translate-x-4' : 'translate-x-0.5'
                                  }`}
                                />
                              </button>
                            </div>
                          </div>

                          {/* Actions */}
                          <div className="flex items-center justify-end gap-2 border-t border-stone-800/80 pt-3">
                            <button
                              type="button"
                              disabled={savingUser}
                              onClick={() => {
                                setEditingUserId(null);
                                setUserEditError(null);
                              }}
                              className="rounded-lg border border-stone-700 bg-stone-900 px-3 py-1.5 text-xs font-medium text-stone-300 transition hover:bg-stone-800 hover:text-stone-100 disabled:opacity-50"
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              disabled={savingUser}
                              onClick={() => void handleSaveUserPermissions(u)}
                              className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-3.5 py-1.5 text-xs font-semibold text-stone-950 transition hover:bg-amber-400 disabled:opacity-60"
                            >
                              {savingUser && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                              Save permissions
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              <SsoSettingsSection
                disableLocalLogin={disableLocalLogin}
                savingDisableLocalLogin={savingDisableLocalLogin}
                onToggleDisableLocalLogin={(nextVal) => void handleToggleDisableLocalLogin(nextVal)}
                onStatusMessage={(msg) => setMessage(msg)}
              />

              {createUserModalOpen && (
                <CreateUserModal
                  onClose={() => setCreateUserModalOpen(false)}
                  onCreated={(created) => {
                    setUsers((prev) => [...prev, created]);
                    setCreateUserModalOpen(false);
                    setMessage(`Created user "${created.username}".`);
                  }}
                />
              )}
            </>
          )}
        </div>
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
