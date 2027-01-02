import {
  CalendarClock,
  DatabaseBackup,
  FolderKanban,
  Plug,
  RefreshCw,
  Terminal,
  Trash2,
  Users,
} from 'lucide-react';
import { lazy, Suspense, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router-dom';
import { PageLoadingPlaceholder } from '../components/layout/PageLoadingBar';
import { ConfirmModal } from '../components/ui/ConfirmModal';
import { PageHeader } from '../components/ui/PageHeader';
import { SegmentedTabs } from '../components/ui/SegmentedTabs';
import { type QueryParamParser, useQueryParam } from '../hooks/useQueryParams';
import { adminApi } from '../lib/api/admin';
import { ApiError } from '../lib/api/client';
import { useAppQuery, useAppQueryClient } from '../lib/query-client';
import { queryKeys } from '../lib/query-keys';
import type { BatchJob, LibrarySummary, User } from '../types/api';

const LazyAdminLibrariesTab = lazy(() =>
  import('../components/admin/AdminLibrariesTab').then((m) => ({
    default: m.AdminLibrariesTab,
  }))
);
const LazyAdminIntegrationsTab = lazy(() =>
  import('../components/admin/AdminIntegrationsTab').then((m) => ({
    default: m.AdminIntegrationsTab,
  }))
);
const LazySchedulesTab = lazy(() =>
  import('../components/admin/SchedulesTab').then((m) => ({ default: m.SchedulesTab }))
);
const LazyBackupsTab = lazy(() =>
  import('../components/admin/BackupsTab').then((m) => ({ default: m.BackupsTab }))
);
const LazyDataSyncSettingsTab = lazy(() =>
  import('../components/settings/DataSyncSettingsTab').then((m) => ({
    default: m.DataSyncSettingsTab,
  }))
);
const LazyAdminUsersTab = lazy(() =>
  import('../components/admin/AdminUsersTab').then((m) => ({ default: m.AdminUsersTab }))
);
const LazyRecycleBinSection = lazy(() =>
  import('../components/admin/RecycleBinSection').then((m) => ({
    default: m.RecycleBinSection,
  }))
);
const LazyAdminSystemTab = lazy(() =>
  import('../components/admin/AdminSystemTab').then((m) => ({ default: m.AdminSystemTab }))
);

export type AdminTab =
  | 'libraries'
  | 'integrations'
  | 'schedules'
  | 'backups'
  | 'data-sync'
  | 'users'
  | 'recycle-bin'
  | 'system';

export function parseAdminTab(raw: string | null): AdminTab {
  if (raw === 'helpers') return 'libraries';
  if (raw === 'logs') return 'system';
  if (
    raw === 'integrations' ||
    raw === 'schedules' ||
    raw === 'backups' ||
    raw === 'data-sync' ||
    raw === 'users' ||
    raw === 'recycle-bin' ||
    raw === 'system'
  ) {
    return raw;
  }
  return 'libraries';
}

const ADMIN_TAB_PARAM: QueryParamParser<AdminTab> = {
  parse: parseAdminTab,
  serialize: (tab) => (tab === 'libraries' ? null : tab),
};

export interface AdminPageProps {
  libraries: LibrarySummary[];
  activeLibraryId: string | null;
  currentUserId?: string | null;
  scanningLibraryIds: Set<string>;
  cancellingLibraryIds?: Set<string>;
  onSelectLibrary: (libraryId: string) => void;
  onAddLibrary: () => void;
  onEditLibrary: (library: LibrarySummary) => void;
  onLibrariesUpdated: (updated: LibrarySummary[]) => void;
  onScanLibrary: (library: LibrarySummary) => void;
  onCancelScanLibrary?: (library: LibrarySummary) => void;
  onOrganizeLibrary: (library: LibrarySummary) => void;
  onLibrariesReordered: (ordered: LibrarySummary[]) => void;
  onLibraryDeleted: (deletedId: string, deletedName: string) => void;
  onLibraryChanged: () => void;
  batchJobs?: BatchJob[];
  onBatchJobStarted?: (job: BatchJob) => void;
}

export function AdminPage({
  libraries,
  activeLibraryId,
  currentUserId = null,
  scanningLibraryIds,
  cancellingLibraryIds,
  onSelectLibrary,
  onAddLibrary,
  onEditLibrary,
  onLibrariesUpdated,
  onScanLibrary,
  onCancelScanLibrary,
  onOrganizeLibrary,
  onLibrariesReordered,
  onLibraryDeleted,
  onLibraryChanged,
  batchJobs = [],
  onBatchJobStarted,
}: AdminPageProps) {
  const { t } = useTranslation('admin');
  const [searchParams] = useSearchParams();
  const [activeTab, setActiveTabParam] = useQueryParam('tab', ADMIN_TAB_PARAM);
  const defaultOpenHelper = searchParams.get('tab') === 'helpers';

  const setActiveTab = (tab: AdminTab) => {
    if (tab === activeTab) return;
    setActiveTabParam(tab);
  };

  const queryClient = useAppQueryClient();
  const [savingRegistration, setSavingRegistration] = useState(false);
  const [savingDisableLocalLogin, setSavingDisableLocalLogin] = useState(false);
  const [savingBookHistory, setSavingBookHistory] = useState(false);
  const [savingScanUsePathFallback, setSavingScanUsePathFallback] = useState(false);
  const [savingWriteSidecarMetadata, setSavingWriteSidecarMetadata] = useState(false);
  const [savingWriteSidecarCover, setSavingWriteSidecarCover] = useState(false);
  const [clearingBookHistory, setClearingBookHistory] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const setError = setActionError;
  const [confirmClearBookHistoryOpen, setConfirmClearBookHistoryOpen] = useState(false);

  const usersQuery = useAppQuery({
    queryKey: queryKeys.admin.users(),
    queryFn: async () => (await adminApi.listUsers()).users,
    staleTime: 0,
  });

  const adminSettingsQuery = useAppQuery({
    queryKey: queryKeys.admin.settings(),
    queryFn: () => adminApi.getAdminSettings(),
    staleTime: 0,
  });

  const users = usersQuery.data ?? [];
  const setUsers = (updater: User[] | ((prev: User[]) => User[])) => {
    queryClient.setQueryData<User[]>(queryKeys.admin.users(), (prev) => {
      const current = prev ?? [];
      return typeof updater === 'function' ? updater(current) : updater;
    });
  };

  const allowRegistration = adminSettingsQuery.data?.allowRegistration ?? false;
  const disableLocalLogin = adminSettingsQuery.data?.disableLocalLogin ?? false;
  const bookHistoryEnabled = adminSettingsQuery.data?.bookHistoryEnabled ?? true;
  const scanUsePathFallback = adminSettingsQuery.data?.scanUsePathFallback ?? false;
  const writeSidecarMetadata = adminSettingsQuery.data?.writeSidecarMetadata ?? true;
  const writeSidecarCover = adminSettingsQuery.data?.writeSidecarCover ?? true;
  const bookHistoryStats = adminSettingsQuery.data?.bookHistoryStats ?? {
    totalEntries: 0,
    booksWithHistory: 0,
  };
  const loadingAdminData =
    (usersQuery.isLoading && !usersQuery.data) ||
    (adminSettingsQuery.isLoading && !adminSettingsQuery.data);
  const loadError = usersQuery.isError
    ? usersQuery.error instanceof ApiError
      ? usersQuery.error.message
      : 'Failed to load admin data'
    : adminSettingsQuery.isError
      ? adminSettingsQuery.error instanceof ApiError
        ? adminSettingsQuery.error.message
        : 'Failed to load admin data'
      : null;
  const error = actionError ?? loadError;

  const handleToggleRegistration = async () => {
    const nextValue = !allowRegistration;
    setSavingRegistration(true);
    setError(null);
    setMessage(null);
    try {
      const updated = await adminApi.updateAdminSettings({ allowRegistration: nextValue });
      queryClient.setQueryData(queryKeys.admin.settings(), updated);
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
      const updated = await adminApi.updateAdminSettings({ disableLocalLogin: nextValue });
      queryClient.setQueryData(queryKeys.admin.settings(), updated);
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
      const updated = await adminApi.updateAdminSettings({ bookHistoryEnabled: nextValue });
      queryClient.setQueryData(queryKeys.admin.settings(), updated);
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

  const handleToggleScanUsePathFallback = async () => {
    const nextValue = !scanUsePathFallback;
    setSavingScanUsePathFallback(true);
    setError(null);
    setMessage(null);
    try {
      const updated = await adminApi.updateAdminSettings({ scanUsePathFallback: nextValue });
      queryClient.setQueryData(queryKeys.admin.settings(), updated);
      setMessage(
        updated.scanUsePathFallback
          ? 'Folder & filename metadata fallback enabled for all libraries.'
          : 'Folder & filename metadata fallback disabled (metadata.json and audio tags only).'
      );
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to update scan metadata setting');
    } finally {
      setSavingScanUsePathFallback(false);
    }
  };

  const handleToggleWriteSidecarMetadata = async () => {
    const nextValue = !writeSidecarMetadata;
    setSavingWriteSidecarMetadata(true);
    setError(null);
    setMessage(null);
    try {
      const updated = await adminApi.updateAdminSettings({ writeSidecarMetadata: nextValue });
      queryClient.setQueryData(queryKeys.admin.settings(), updated);
      setMessage(
        updated.writeSidecarMetadata
          ? 'Writing metadata.json sidecars enabled.'
          : 'Writing metadata.json sidecars disabled.'
      );
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to update metadata sidecar setting');
    } finally {
      setSavingWriteSidecarMetadata(false);
    }
  };

  const handleToggleWriteSidecarCover = async () => {
    const nextValue = !writeSidecarCover;
    setSavingWriteSidecarCover(true);
    setError(null);
    setMessage(null);
    try {
      const updated = await adminApi.updateAdminSettings({ writeSidecarCover: nextValue });
      queryClient.setQueryData(queryKeys.admin.settings(), updated);
      setMessage(
        updated.writeSidecarCover
          ? 'Writing cover image sidecars enabled.'
          : 'Writing cover image sidecars disabled.'
      );
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to update cover sidecar setting');
    } finally {
      setSavingWriteSidecarCover(false);
    }
  };

  const confirmClearAllBookHistory = async () => {
    setClearingBookHistory(true);
    setError(null);
    setMessage(null);
    try {
      const res = await adminApi.clearAllBookHistory();
      queryClient.setQueryData(
        queryKeys.admin.settings(),
        (prev: Awaited<ReturnType<typeof adminApi.getAdminSettings>> | undefined) =>
          prev ? { ...prev, bookHistoryStats: { totalEntries: 0, booksWithHistory: 0 } } : prev
      );
      setMessage(`Cleared ${res.deletedCount} book history entries.`);
      setConfirmClearBookHistoryOpen(false);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to clear book history');
      setConfirmClearBookHistoryOpen(false);
    } finally {
      setClearingBookHistory(false);
    }
  };

  return (
    <div className="space-y-5">
      <PageHeader
        singleRow
        innerClassName="mx-auto max-w-6xl"
        left={<h1 className="truncate text-lg font-bold text-stone-100">{t('title')}</h1>}
      />

      <div className="mx-auto max-w-6xl space-y-5">
        <SegmentedTabs
          ariaLabel={t('title')}
          activeTab={activeTab}
          onChange={setActiveTab}
          listClassName="grid-cols-3 sm:grid-cols-4 lg:grid-cols-8"
          tabs={[
            {
              id: 'libraries',
              label: t('tabs.libraries'),
              className: 'sm:px-2 md:px-3',
              icon: <FolderKanban className="h-3.5 w-3.5 shrink-0 text-amber-400" />,
              badge: (
                <span className="rounded-full bg-stone-950/70 px-1.5 py-0.5 text-[10px] text-stone-300">
                  {libraries.length}
                </span>
              ),
            },
            {
              id: 'integrations',
              label: t('tabs.integrations'),
              className: 'sm:px-2 md:px-3',
              icon: <Plug className="h-3.5 w-3.5 shrink-0 text-amber-400" />,
            },
            {
              id: 'schedules',
              label: t('tabs.schedules'),
              className: 'sm:px-2 md:px-3',
              icon: <CalendarClock className="h-3.5 w-3.5 shrink-0 text-amber-400" />,
            },
            {
              id: 'backups',
              label: t('tabs.backups'),
              className: 'sm:px-2 md:px-3',
              icon: <DatabaseBackup className="h-3.5 w-3.5 shrink-0 text-amber-400" />,
            },
            {
              id: 'data-sync',
              label: t('tabs.dataSync'),
              className: 'sm:px-2 md:px-3',
              icon: <RefreshCw className="h-3.5 w-3.5 shrink-0 text-amber-400" />,
            },
            {
              id: 'users',
              label: t('tabs.users'),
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
              label: t('tabs.recycleBin'),
              className: 'sm:px-2 md:px-3',
              icon: <Trash2 className="h-3.5 w-3.5 shrink-0 text-amber-400" />,
            },
            {
              id: 'system',
              label: t('tabs.system'),
              className: 'sm:px-2 md:px-3',
              icon: <Terminal className="h-3.5 w-3.5 shrink-0 text-amber-400" />,
            },
          ]}
        />

        {/* Status banners */}
        {message && (
          <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-2.5 text-xs text-emerald-300">
            {message}
          </div>
        )}
        {error && (
          <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-300">
            {error}
          </div>
        )}

        <Suspense fallback={<PageLoadingPlaceholder active={true} variant="default" />}>
          {activeTab === 'libraries' && (
            <LazyAdminLibrariesTab
              libraries={libraries}
              activeLibraryId={activeLibraryId}
              scanningLibraryIds={scanningLibraryIds}
              cancellingLibraryIds={cancellingLibraryIds}
              bookHistoryEnabled={bookHistoryEnabled}
              bookHistoryStats={bookHistoryStats}
              savingBookHistory={savingBookHistory}
              clearingBookHistory={clearingBookHistory}
              scanUsePathFallback={scanUsePathFallback}
              savingScanUsePathFallback={savingScanUsePathFallback}
              writeSidecarMetadata={writeSidecarMetadata}
              savingWriteSidecarMetadata={savingWriteSidecarMetadata}
              writeSidecarCover={writeSidecarCover}
              savingWriteSidecarCover={savingWriteSidecarCover}
              defaultOpenHelper={defaultOpenHelper}
              onSelectLibrary={onSelectLibrary}
              onAddLibrary={onAddLibrary}
              onEditLibrary={onEditLibrary}
              onLibrariesUpdated={onLibrariesUpdated}
              onScanLibrary={onScanLibrary}
              onCancelScanLibrary={onCancelScanLibrary}
              onOrganizeLibrary={onOrganizeLibrary}
              onLibrariesReordered={onLibrariesReordered}
              onLibraryDeleted={onLibraryDeleted}
              onToggleBookHistory={() => void handleToggleBookHistory()}
              onRequestClearBookHistory={() => setConfirmClearBookHistoryOpen(true)}
              onToggleScanUsePathFallback={() => void handleToggleScanUsePathFallback()}
              onToggleWriteSidecarMetadata={() => void handleToggleWriteSidecarMetadata()}
              onToggleWriteSidecarCover={() => void handleToggleWriteSidecarCover()}
            />
          )}

          {activeTab === 'integrations' && <LazyAdminIntegrationsTab />}

          {activeTab === 'schedules' && (
            <LazySchedulesTab
              libraries={libraries}
              defaultOpen
              onBatchJobStarted={onBatchJobStarted}
            />
          )}

          {activeTab === 'data-sync' && (
            <LazyDataSyncSettingsTab batchJobs={batchJobs} onBatchJobStarted={onBatchJobStarted} />
          )}

          {activeTab === 'users' && (
            <LazyAdminUsersTab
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
            <LazyRecycleBinSection
              libraries={libraries}
              batchJobs={batchJobs}
              onLibraryChanged={onLibraryChanged}
              onBatchJobStarted={onBatchJobStarted}
            />
          )}

          {activeTab === 'backups' && (
            <LazyBackupsTab batchJobs={batchJobs} onBatchJobStarted={onBatchJobStarted} />
          )}

          {activeTab === 'system' && <LazyAdminSystemTab />}
        </Suspense>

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
      </div>
    </div>
  );
}
