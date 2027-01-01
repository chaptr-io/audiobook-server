import { CloudOff } from 'lucide-react';
import {
  type ComponentProps,
  createContext,
  lazy,
  type ReactNode,
  Suspense,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { Link } from 'react-router-dom';
import {
  useDownloadsShallow,
  useDownloadsStore,
  useDownloadProgressMap,
} from '../../context/DownloadsContext';
import { useTaskSonnerNotifications } from '../../hooks/useTaskSonnerNotifications';
import { applyDownloadProgressMap, type DownloadToastSummary } from '../../lib/download-toast';
import { useReloadDiagnosticsEnabled } from '../../lib/reload-diagnostics';
import { createMemoizedLoader } from '../../lib/route-preload';
import type { TaskNotificationInput } from '../../lib/task-sonner';
import { loadReadTaskKeys, saveReadTaskKeys } from '../../lib/toast-persistence';
import { getFinishedToastKeys, getToastTraySummary } from '../../lib/toast-stack';
import { AppErrorBoundary } from '../AppErrorBoundary';
import { AppToaster } from '../ui/AppToaster';
import { HeaderTasksButton } from './HeaderTasksButton';

export const loadBatchJobToast = createMemoizedLoader(() => import('../batch/BatchJobToast'));
const loadReloadDiagnosticToast = createMemoizedLoader(() => import('../ui/ReloadDiagnosticToast'));

const BatchJobToast = lazy(() => loadBatchJobToast().then((m) => ({ default: m.BatchJobToast })));
const ReloadDiagnosticToast = lazy(() =>
  loadReloadDiagnosticToast().then((m) => ({ default: m.ReloadDiagnosticToast }))
);

interface TasksTrayFocusRequest {
  key: string;
  seq: number;
}

const TasksTrayOpenContext = createContext(false);
const TasksTrayFocusContext = createContext<TasksTrayFocusRequest | null>(null);
export const TasksTrayActionsContext = createContext<{
  open: (expandTaskKey?: string) => void;
  toggle: () => void;
  close: () => void;
}>({
  open: () => {},
  toggle: () => {},
  close: () => {},
});

export function TasksTrayProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [focusTaskRequest, setFocusTaskRequest] = useState<TasksTrayFocusRequest | null>(null);
  const focusSeqRef = useRef(0);
  const actions = useMemo(
    () => ({
      open: (expandTaskKey?: string) => {
        if (expandTaskKey) {
          focusSeqRef.current += 1;
          setFocusTaskRequest({ key: expandTaskKey, seq: focusSeqRef.current });
        }
        setOpen(true);
      },
      toggle: () => setOpen((v) => !v),
      close: () => {
        setOpen(false);
        setFocusTaskRequest(null);
      },
    }),
    []
  );
  return (
    <TasksTrayActionsContext.Provider value={actions}>
      <TasksTrayFocusContext.Provider value={focusTaskRequest}>
        <TasksTrayOpenContext.Provider value={open}>{children}</TasksTrayOpenContext.Provider>
      </TasksTrayFocusContext.Provider>
    </TasksTrayActionsContext.Provider>
  );
}

export function ConnectedBatchJobToast(
  props: Omit<ComponentProps<typeof BatchJobToast>, 'focusTaskRequest'>
) {
  const focusTaskRequest = useContext(TasksTrayFocusContext);
  return <BatchJobToast {...props} focusTaskRequest={focusTaskRequest} />;
}

export function TaskSonnerBridge({
  userId,
  summaryParams,
  hasAnyTasks,
  initialServerJobsHydrated,
  onUndoRecycleBatch,
}: {
  userId: string | null;
  summaryParams: TaskNotificationInput;
  hasAnyTasks: boolean;
  initialServerJobsHydrated: boolean;
  onUndoRecycleBatch?: (batchId: string) => void;
}) {
  const tasksTrayOpen = useContext(TasksTrayOpenContext);
  const { open: openTasksTray } = useContext(TasksTrayActionsContext);
  const downloadsInitialHydrated = useDownloadsStore((s) => s.initialHydrated);
  const hasAnyTasksRef = useRef(hasAnyTasks);
  hasAnyTasksRef.current = hasAnyTasks;

  const handleOpenTask = useCallback(
    (taskKey: string) => {
      if (!hasAnyTasksRef.current) return;
      openTasksTray(taskKey);
    },
    [openTasksTray]
  );

  useTaskSonnerNotifications({
    userId,
    jobs: summaryParams.jobs,
    scans: summaryParams.scans,
    embeds: summaryParams.embeds,
    downloadSummary: summaryParams.downloadSummary,
    uploadSummary: summaryParams.uploadSummary,
    tasksTrayOpen,
    hydrated: initialServerJobsHydrated && downloadsInitialHydrated,
    onOpenTask: handleOpenTask,
    onUndoRecycleBatch,
  });

  return <AppToaster />;
}

export function ConnectedHeaderTasksButton({
  userId,
  summaryParams,
  children,
}: {
  userId: string | null;
  summaryParams: Omit<Parameters<typeof getToastTraySummary>[0], 'downloadSummary'> & {
    downloadSummary?: DownloadToastSummary | null;
  };
  children: ReactNode;
}) {
  const open = useContext(TasksTrayOpenContext);
  const { toggle, close } = useContext(TasksTrayActionsContext);
  const downloadProgressMap = useDownloadProgressMap();
  const [readFinishedKeys, setReadFinishedKeys] = useState<Set<string>>(() =>
    loadReadTaskKeys(userId)
  );
  const readKeysUserIdRef = useRef(userId);

  useEffect(() => {
    if (readKeysUserIdRef.current !== userId) {
      readKeysUserIdRef.current = userId;
      setReadFinishedKeys(loadReadTaskKeys(userId));
    }
  }, [userId]);

  const finishedKeys = useMemo(() => getFinishedToastKeys(summaryParams), [summaryParams]);

  useEffect(() => {
    if (!open || finishedKeys.length === 0) return;
    setReadFinishedKeys((prev) => {
      let hasNew = false;
      for (const key of finishedKeys) {
        if (!prev.has(key)) {
          hasNew = true;
          break;
        }
      }
      if (!hasNew) return prev;
      const next = new Set(prev);
      for (const key of finishedKeys) {
        next.add(key);
      }
      saveReadTaskKeys(userId, next);
      return next;
    });
  }, [open, finishedKeys, userId]);

  const summary = useMemo(
    () =>
      getToastTraySummary({
        ...summaryParams,
        downloadSummary: applyDownloadProgressMap(
          summaryParams.downloadSummary ?? null,
          downloadProgressMap
        ),
        readFinishedKeys,
      }),
    [summaryParams, downloadProgressMap, readFinishedKeys]
  );
  return (
    <HeaderTasksButton summary={summary} open={open} onToggle={toggle} onClose={close}>
      {children}
    </HeaderTasksButton>
  );
}

export function ConnectedReloadDiagnosticToast() {
  const enabled = useReloadDiagnosticsEnabled();
  if (!enabled) return null;
  return (
    <AppErrorBoundary resetKey="reload-diagnostic-toast" fallback={null} suppressReload>
      <Suspense fallback={null}>
        <ReloadDiagnosticToast />
      </Suspense>
    </AppErrorBoundary>
  );
}

export function OfflineBanner() {
  const { isOnline, pendingSyncCount } = useDownloadsShallow((s) => ({
    isOnline: s.isOnline,
    pendingSyncCount: s.pendingSyncCount,
  }));
  if (isOnline) return null;
  return (
    <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-2 text-xs text-amber-200">
      <div className="flex items-center gap-2">
        <CloudOff className="h-4 w-4 shrink-0 text-amber-400" />
        <span>
          You are offline. Downloaded books are still playable
          {pendingSyncCount > 0
            ? ` (${pendingSyncCount} pending ${pendingSyncCount === 1 ? 'sync' : 'syncs'}).`
            : '.'}
        </span>
      </div>
      <Link
        to="/downloads"
        className="font-semibold text-amber-300 transition hover:text-amber-200"
      >
        Open Downloads
      </Link>
    </div>
  );
}
