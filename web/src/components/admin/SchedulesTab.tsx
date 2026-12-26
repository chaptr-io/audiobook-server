import {
  CalendarClock,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Edit2,
  History,
  Loader2,
  Play,
  Plus,
  SkipForward,
  Trash2,
  XCircle,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { schedulesApi } from '../../lib/api/schedules';
import { SCHEDULED_TASK_UPDATED_EVENT } from '../../lib/events';
import { formatDateTime } from '../../lib/format';
import { useAppQuery, useAppQueryClient } from '../../lib/query-client';
import { queryKeys } from '../../lib/query-keys';
import type {
  BatchJob,
  LibrarySummary,
  ScheduledTask,
  ScheduledTaskRun,
  ScheduledTaskRunStatus,
  ScheduledTaskType,
} from '../../types/api';
import { SettingsPanel } from '../settings/SettingsPanel';
import { ConfirmModal } from '../ui/ConfirmModal';
import { InfoPopover } from '../ui/InfoPopover';
import { getScheduledTaskTypeInfo, ScheduleModal } from './ScheduleModal';

interface SchedulesTabProps {
  libraries: LibrarySummary[];
  defaultOpen?: boolean;
  onBatchJobStarted?: (job: BatchJob) => void;
}

const TASK_TYPE_LABELS: Record<ScheduledTaskType, string> = {
  library_scan: 'Library Scan',
  audible_series_check: 'Audible Series',
  audible_authors_check: 'Audible Authors',
  audible_series_and_ratings: 'Series & Ratings',
  loudness_analysis: 'Loudness',
  refresh_ratings: 'Refresh Ratings',
  recycle_bin_purge: 'Recycle Bin',
  database_backup: 'Database Backup',
};

function StatusBadge({ status }: { status: ScheduledTaskRunStatus | null }) {
  if (!status) {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-stone-800 px-2 py-0.5 text-[11px] font-medium text-stone-400">
        Never run
      </span>
    );
  }
  if (status === 'running') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2 py-0.5 text-[11px] font-medium text-amber-300">
        <Loader2 className="h-3 w-3 animate-spin" />
        Running
      </span>
    );
  }
  if (status === 'completed') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[11px] font-medium text-emerald-300">
        <CheckCircle2 className="h-3 w-3" />
        Completed
      </span>
    );
  }
  if (status === 'skipped') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-stone-700/60 px-2 py-0.5 text-[11px] font-medium text-stone-300">
        <SkipForward className="h-3 w-3" />
        Skipped
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-red-500/15 px-2 py-0.5 text-[11px] font-medium text-red-300">
      <XCircle className="h-3 w-3" />
      Failed
    </span>
  );
}

function formatDuration(startedAt: string, finishedAt: string | null): string {
  if (!finishedAt) return 'in progress';
  const ms = Math.max(0, Date.parse(finishedAt) - Date.parse(startedAt));
  if (!Number.isFinite(ms)) return '';
  if (ms < 1000) return `${ms}ms`;
  const sec = Math.round(ms / 1000);
  if (sec < 60) return `${sec}s`;
  const min = Math.floor(sec / 60);
  const remSec = sec % 60;
  return `${min}m ${remSec}s`;
}

export function SchedulesTab({
  libraries,
  defaultOpen = true,
  onBatchJobStarted,
}: SchedulesTabProps) {
  const queryClient = useAppQueryClient();
  const [actionError, setActionError] = useState<string | null>(null);
  const setError = setActionError;
  const [modalOpen, setModalOpen] = useState(false);
  const [editingTask, setEditingTask] = useState<ScheduledTask | null>(null);
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [triggeringId, setTriggeringId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [expandedTaskId, setExpandedTaskId] = useState<string | null>(null);
  const [runsByTask, setRunsByTask] = useState<Record<string, ScheduledTaskRun[]>>({});
  const [loadingRunsId, setLoadingRunsId] = useState<string | null>(null);
  const [runFeedbackById, setRunFeedbackById] = useState<
    Record<string, { kind: 'running' | 'completed' | 'failed'; message: string }>
  >({});
  const feedbackTimersRef = useRef<Record<string, ReturnType<typeof setTimeout>>>({});

  const schedulesQuery = useAppQuery<ScheduledTask[]>({
    queryKey: queryKeys.admin.schedules(),
    queryFn: async () => (await schedulesApi.getSchedules()).tasks,
    staleTime: 0,
    refetchOnWindowFocus: true,
  });

  const tasks = schedulesQuery.data ?? [];
  const loading = schedulesQuery.isLoading && !schedulesQuery.data;
  const error =
    actionError ??
    (schedulesQuery.isError && !schedulesQuery.data
      ? schedulesQuery.error instanceof Error
        ? schedulesQuery.error.message
        : 'Failed to load scheduled tasks'
      : null);

  const setTasks = useCallback(
    (updater: ScheduledTask[] | ((prev: ScheduledTask[]) => ScheduledTask[])) => {
      queryClient.setQueryData<ScheduledTask[]>(queryKeys.admin.schedules(), (prev) => {
        const current = prev ?? [];
        return typeof updater === 'function' ? updater(current) : updater;
      });
    },
    [queryClient]
  );

  const libraryNameById = new Map(libraries.map((l) => [l.id, l.name]));

  const setTransientRunFeedback = useCallback(
    (taskId: string, feedback: { kind: 'running' | 'completed' | 'failed'; message: string }) => {
      const existingTimer = feedbackTimersRef.current[taskId];
      if (existingTimer) clearTimeout(existingTimer);
      setRunFeedbackById((prev) => ({ ...prev, [taskId]: feedback }));
      feedbackTimersRef.current[taskId] = setTimeout(() => {
        setRunFeedbackById((prev) => {
          if (!(taskId in prev)) return prev;
          const next = { ...prev };
          delete next[taskId];
          return next;
        });
        delete feedbackTimersRef.current[taskId];
      }, 4000);
    },
    []
  );

  useEffect(() => {
    const timers = feedbackTimersRef.current;
    return () => {
      for (const timer of Object.values(timers)) {
        clearTimeout(timer);
      }
    };
  }, []);

  const loadTasks = useCallback(
    async (_silent = false): Promise<ScheduledTask[] | null> => {
      try {
        const data = await queryClient.fetchQuery({
          queryKey: queryKeys.admin.schedules(),
          queryFn: async () => (await schedulesApi.getSchedules()).tasks,
          staleTime: 0,
        });
        setActionError(null);
        return data;
      } catch (err) {
        setActionError(err instanceof Error ? err.message : 'Failed to load scheduled tasks');
        return null;
      }
    },
    [queryClient]
  );

  const loadRuns = useCallback(
    async (taskId: string) => {
      setLoadingRunsId(taskId);
      try {
        const res = await queryClient.fetchQuery({
          queryKey: queryKeys.admin.scheduleRuns(taskId),
          queryFn: () => schedulesApi.getScheduleRuns(taskId, 20),
          staleTime: 0,
        });
        setRunsByTask((prev) => ({ ...prev, [taskId]: res.runs }));
      } catch (err) {
        setActionError(err instanceof Error ? err.message : 'Failed to load schedule run history');
      } finally {
        setLoadingRunsId((prev) => (prev === taskId ? null : prev));
      }
    },
    [queryClient]
  );

  useEffect(() => {
    const onUpdated = (ev: Event) => {
      const detail = (ev as CustomEvent<{ taskId?: string }>).detail;
      void queryClient.invalidateQueries({ queryKey: queryKeys.admin.schedules() });
      if (expandedTaskId && (!detail?.taskId || detail.taskId === expandedTaskId)) {
        void loadRuns(expandedTaskId);
      }
    };
    window.addEventListener(SCHEDULED_TASK_UPDATED_EVENT, onUpdated);
    return () => {
      window.removeEventListener(SCHEDULED_TASK_UPDATED_EVENT, onUpdated);
    };
  }, [expandedTaskId, loadRuns, queryClient]);

  const handleToggleEnabled = async (task: ScheduledTask) => {
    setTogglingId(task.id);
    try {
      const res = await schedulesApi.updateSchedule(task.id, { enabled: !task.enabled });
      setTasks((prev) => prev.map((t) => (t.id === task.id ? res.task : t)));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update schedule');
    } finally {
      setTogglingId(null);
    }
  };

  const handleRunNow = async (task: ScheduledTask) => {
    setTriggeringId(task.id);
    setError(null);
    const toastJobId = `client-schedule-${task.id}-${Date.now()}`;
    const startedAt = new Date().toISOString();
    try {
      await schedulesApi.runScheduleNow(task.id);
      const updatedTasks = await loadTasks(true);
      if (expandedTaskId === task.id) {
        await loadRuns(task.id);
      }
      const refreshed = updatedTasks?.find((t) => t.id === task.id);
      const finishedAt = new Date().toISOString();
      if (refreshed?.isRunning) {
        setTransientRunFeedback(task.id, {
          kind: 'running',
          message: 'Started — running in background',
        });
        onBatchJobStarted?.({
          jobId: toastJobId,
          kind: 'scheduled_task',
          status: 'completed',
          totalBooks: 1,
          completedBooks: 1,
          succeededCount: 1,
          skippedCount: 0,
          failedCount: 0,
          currentBookId: null,
          currentBookTitle: null,
          percent: 100,
          startedAt,
          finishedAt,
          results: [
            {
              bookId: task.id,
              title: task.name,
              status: 'succeeded',
              message: 'Started — running in background',
              details: [
                { label: 'Schedule', value: task.scheduleDescription || task.cronExpression },
                { label: 'Outcome', value: 'Running in background' },
              ],
            },
          ],
          error: null,
        });
      } else if (refreshed?.lastStatus === 'failed') {
        const msg = refreshed.lastSummary || 'Task failed';
        setTransientRunFeedback(task.id, {
          kind: 'failed',
          message: msg,
        });
        onBatchJobStarted?.({
          jobId: toastJobId,
          kind: 'scheduled_task',
          status: 'failed',
          totalBooks: 1,
          completedBooks: 1,
          succeededCount: 0,
          skippedCount: 0,
          failedCount: 1,
          currentBookId: null,
          currentBookTitle: null,
          percent: 100,
          startedAt,
          finishedAt,
          results: [
            {
              bookId: task.id,
              title: task.name,
              status: 'failed',
              message: msg,
              details: [
                { label: 'Schedule', value: task.scheduleDescription || task.cronExpression },
                { label: 'Outcome', value: 'Failed', tone: 'danger' },
              ],
            },
          ],
          error: msg,
        });
      } else {
        const msg = refreshed?.lastSummary ? `Completed — ${refreshed.lastSummary}` : 'Completed';
        setTransientRunFeedback(task.id, {
          kind: 'completed',
          message: msg,
        });
        onBatchJobStarted?.({
          jobId: toastJobId,
          kind: 'scheduled_task',
          status: 'completed',
          totalBooks: 1,
          completedBooks: 1,
          succeededCount: 1,
          skippedCount: 0,
          failedCount: 0,
          currentBookId: null,
          currentBookTitle: null,
          percent: 100,
          startedAt,
          finishedAt,
          results: [
            {
              bookId: task.id,
              title: task.name,
              status: 'succeeded',
              message: msg,
              details: [
                { label: 'Schedule', value: task.scheduleDescription || task.cronExpression },
                { label: 'Outcome', value: 'Completed', tone: 'positive' },
              ],
            },
          ],
          error: null,
        });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to trigger scheduled task';
      setError(msg);
      onBatchJobStarted?.({
        jobId: toastJobId,
        kind: 'scheduled_task',
        status: 'failed',
        totalBooks: 1,
        completedBooks: 1,
        succeededCount: 0,
        skippedCount: 0,
        failedCount: 1,
        currentBookId: null,
        currentBookTitle: null,
        percent: 0,
        startedAt,
        finishedAt: new Date().toISOString(),
        results: [
          {
            bookId: task.id,
            title: task.name,
            status: 'failed',
            message: msg,
            details: [
              { label: 'Schedule', value: task.scheduleDescription || task.cronExpression },
              { label: 'Outcome', value: 'Failed', tone: 'danger' },
            ],
          },
        ],
        error: msg,
      });
    } finally {
      setTriggeringId(null);
    }
  };

  const [deletingTask, setDeletingTask] = useState<ScheduledTask | null>(null);

  const handleDelete = (task: ScheduledTask) => {
    setDeletingTask(task);
  };

  const confirmDelete = async () => {
    if (!deletingTask) return;
    const task = deletingTask;
    setDeletingId(task.id);
    try {
      await schedulesApi.deleteSchedule(task.id);
      setTasks((prev) => prev.filter((t) => t.id !== task.id));
      if (expandedTaskId === task.id) setExpandedTaskId(null);
      setDeletingTask(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete schedule');
      setDeletingTask(null);
    } finally {
      setDeletingId(null);
    }
  };

  const handleToggleHistory = (taskId: string) => {
    if (expandedTaskId === taskId) {
      setExpandedTaskId(null);
      return;
    }
    setExpandedTaskId(taskId);
    void loadRuns(taskId);
  };

  const enabledCount = tasks.filter((t) => t.enabled).length;

  return (
    <>
      <SettingsPanel
        title="Scheduled Tasks"
        summary={loading ? '…' : `${enabledCount}/${tasks.length} active`}
        defaultOpen={defaultOpen}
        bodyClassName="space-y-4 p-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-xs text-stone-400">
            Configure automated library scans, Audible series checks, loudness analysis, and recycle
            bin cleanup.
          </p>
          <button
            type="button"
            onClick={() => {
              setEditingTask(null);
              setModalOpen(true);
            }}
            className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 px-3.5 py-2 text-xs font-semibold text-stone-950 hover:bg-amber-400"
          >
            <Plus className="h-4 w-4" />
            Add Schedule
          </button>
        </div>

        {error && (
          <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-xs text-red-300">
            {error}
          </div>
        )}

        {loading ? (
          <div className="flex items-center justify-center py-12 text-stone-400">
            <Loader2 className="h-5 w-5 animate-spin" />
          </div>
        ) : tasks.length === 0 ? (
          <div className="rounded-xl border border-dashed border-stone-800 bg-stone-950/40 p-8 text-center">
            <CalendarClock className="mx-auto mb-2.5 h-8 w-8 text-stone-500" />
            <p className="text-sm font-medium text-stone-200">No scheduled tasks yet</p>
            <p className="mt-1 text-xs text-stone-400">
              Create a schedule to automate library scans and maintenance.
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            {tasks.map((task) => {
              const isExpanded = expandedTaskId === task.id;
              const runs = runsByTask[task.id] ?? [];
              const runFeedback = runFeedbackById[task.id];
              const taskTypeInfo = getScheduledTaskTypeInfo(task.taskType);
              const scopeLabel =
                task.taskType === 'recycle_bin_purge'
                  ? null
                  : task.options.libraryId
                    ? (libraryNameById.get(task.options.libraryId) ?? 'Specific library')
                    : 'All libraries';

              return (
                <div
                  key={task.id}
                  className="rounded-2xl border border-stone-800/80 bg-stone-900/50 overflow-hidden"
                >
                  <div className="p-4">
                    <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                      <div className="min-w-0 flex-1 space-y-1.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="break-words text-sm font-semibold text-stone-100">
                            {task.name}
                          </h3>
                          <span className="inline-flex items-center gap-1 rounded-md bg-stone-800 px-2 py-0.5 text-[11px] font-medium text-stone-300">
                            <span>{TASK_TYPE_LABELS[task.taskType]}</span>
                            <InfoPopover
                              label={`About ${taskTypeInfo.label}`}
                              title={taskTypeInfo.label}
                              buttonClassName="text-stone-400 hover:text-stone-200"
                            >
                              <p>{taskTypeInfo.description}</p>
                            </InfoPopover>
                          </span>
                          {scopeLabel && (
                            <span className="rounded-md bg-stone-800/60 px-2 py-0.5 text-[11px] text-stone-400">
                              {scopeLabel}
                            </span>
                          )}
                          <StatusBadge status={task.isRunning ? 'running' : task.lastStatus} />
                        </div>

                        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-stone-400">
                          <span className="inline-flex items-center gap-1">
                            <Clock className="h-3.5 w-3.5 shrink-0 text-stone-500" />
                            {task.scheduleDescription}
                          </span>
                          <span>
                            Next:{' '}
                            <span className="text-stone-300">
                              {task.enabled ? formatDateTime(task.nextRunAt) : 'Disabled'}
                            </span>
                          </span>
                          {task.lastRunAt && (
                            <span>
                              Last:{' '}
                              <span className="text-stone-300">
                                {formatDateTime(task.lastRunAt)}
                              </span>
                            </span>
                          )}
                        </div>

                        {task.lastSummary && (
                          <p className="text-xs text-stone-400">{task.lastSummary}</p>
                        )}

                        {runFeedback && (
                          <div
                            role="status"
                            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs ${
                              runFeedback.kind === 'failed'
                                ? 'border-red-500/30 bg-red-500/10 text-red-300'
                                : runFeedback.kind === 'running'
                                  ? 'border-amber-500/30 bg-amber-500/10 text-amber-300'
                                  : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                            }`}
                          >
                            {runFeedback.kind === 'failed' ? (
                              <XCircle className="h-3.5 w-3.5 shrink-0" />
                            ) : runFeedback.kind === 'running' ? (
                              <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
                            ) : (
                              <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                            )}
                            <span>{runFeedback.message}</span>
                          </div>
                        )}
                      </div>

                      <div className="flex items-center justify-between gap-2 border-t border-stone-800/60 pt-3 sm:shrink-0 sm:justify-end sm:border-t-0 sm:pt-0">
                        <button
                          type="button"
                          role="switch"
                          aria-checked={task.enabled}
                          aria-label={task.enabled ? 'Disable schedule' : 'Enable schedule'}
                          disabled={togglingId === task.id}
                          onClick={() => void handleToggleEnabled(task)}
                          className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border transition-colors disabled:opacity-50 ${
                            task.enabled
                              ? 'border-amber-500 bg-amber-500'
                              : 'border-stone-600 bg-stone-800'
                          }`}
                        >
                          <span
                            className={`inline-block h-4 w-4 transform rounded-full transition-transform ${
                              task.enabled
                                ? 'translate-x-5 bg-stone-950'
                                : 'translate-x-1 bg-stone-200'
                            }`}
                          />
                        </button>

                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => void handleRunNow(task)}
                            disabled={task.isRunning || triggeringId === task.id}
                            title="Run now"
                            className="inline-flex items-center gap-1 rounded-lg border border-stone-700 bg-stone-800/80 px-2.5 py-1.5 text-xs font-medium text-stone-200 hover:bg-stone-700 disabled:opacity-50"
                          >
                            {triggeringId === task.id ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <Play className="h-3.5 w-3.5" />
                            )}
                            <span>Run</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => handleToggleHistory(task.id)}
                            title="Run history"
                            className="inline-flex items-center gap-1 rounded-lg border border-stone-700 bg-stone-800/80 px-2.5 py-1.5 text-xs font-medium text-stone-300 hover:bg-stone-700"
                          >
                            <History className="h-3.5 w-3.5" />
                            {isExpanded ? (
                              <ChevronDown className="h-3.5 w-3.5" />
                            ) : (
                              <ChevronRight className="h-3.5 w-3.5" />
                            )}
                          </button>

                          <button
                            type="button"
                            onClick={() => {
                              setEditingTask(task);
                              setModalOpen(true);
                            }}
                            aria-label="Edit schedule"
                            title="Edit schedule"
                            className="rounded-lg border border-stone-700 bg-stone-800/80 p-1.5 text-stone-300 hover:bg-stone-700"
                          >
                            <Edit2 className="h-3.5 w-3.5" />
                          </button>

                          <button
                            type="button"
                            onClick={() => handleDelete(task)}
                            disabled={deletingId === task.id}
                            aria-label="Delete schedule"
                            title="Delete schedule"
                            className="rounded-lg border border-stone-700 bg-stone-800/80 p-1.5 text-stone-400 hover:border-red-500/40 hover:bg-red-500/10 hover:text-red-300 disabled:opacity-50"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>

                  {isExpanded && (
                    <div className="border-t border-stone-800/80 bg-stone-950/50 px-4 py-3">
                      <div className="mb-2 flex items-center justify-between">
                        <span className="text-xs font-medium text-stone-300">Recent Runs</span>
                        {loadingRunsId === task.id && (
                          <Loader2 className="h-3.5 w-3.5 animate-spin text-stone-400" />
                        )}
                      </div>
                      {runs.length === 0 ? (
                        <p className="text-xs text-stone-500">No runs recorded yet.</p>
                      ) : (
                        <div className="space-y-1.5">
                          {runs.map((run) => (
                            <div
                              key={run.id}
                              className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-stone-800/60 bg-stone-900/60 px-3 py-2 text-xs"
                            >
                              <div className="flex flex-wrap items-center gap-2 min-w-0">
                                <StatusBadge status={run.status} />
                                <span className="rounded bg-stone-800 px-1.5 py-0.5 text-[10px] uppercase tracking-wide text-stone-400">
                                  {run.trigger}
                                </span>
                                <span className="truncate text-stone-300">
                                  {run.summary || run.error || '—'}
                                </span>
                              </div>
                              <div className="flex items-center gap-2 text-[11px] text-stone-500 shrink-0">
                                <span>{formatDateTime(run.startedAt)}</span>
                                <span>({formatDuration(run.startedAt, run.finishedAt)})</span>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </SettingsPanel>

      <ScheduleModal
        isOpen={modalOpen}
        editingTask={editingTask}
        libraries={libraries}
        onClose={() => setModalOpen(false)}
        onSaved={() => {
          void loadTasks(true);
        }}
      />

      {deletingTask && (
        <ConfirmModal
          title="Delete Scheduled Task?"
          message={
            <>
              Delete scheduled task{' '}
              <span className="font-semibold text-stone-100">{deletingTask.name}</span>? This cannot
              be undone.
            </>
          }
          confirmLabel="Delete"
          confirmingLabel="Deleting…"
          tone="danger"
          busy={deletingId === deletingTask.id}
          onConfirm={confirmDelete}
          onClose={() => setDeletingTask(null)}
        />
      )}
    </>
  );
}
