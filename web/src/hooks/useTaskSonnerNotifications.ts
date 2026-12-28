import { useEffect, useRef } from 'react';
import { toast } from 'sonner';
import { showTaskSonnerToast } from '../components/ui/AppToaster';
import {
  createTaskNotificationSnapshot,
  diffTaskNotificationSnapshots,
  type TaskNotificationInput,
  type TaskNotificationSnapshot,
} from '../lib/task-sonner';

interface UseTaskSonnerNotificationsOptions extends TaskNotificationInput {
  userId: string | null;
  tasksTrayOpen: boolean;
  /** Keep seeding the baseline snapshot until initial server/IDB hydration settles. */
  hydrated?: boolean;
  onOpenTask: (taskKey: string) => void;
  onUndoRecycleBatch?: (batchId: string) => void;
}

/**
 * Watches background task state and fires short-lived Sonner notifications when tasks
 * start or reach a terminal state, suppressing notifications on initial hydration,
 * user switches, and whenever the Tasks popover is already open.
 */
export function useTaskSonnerNotifications({
  userId,
  jobs,
  scans,
  embeds,
  downloadSummary,
  uploadSummary,
  tasksTrayOpen,
  hydrated = true,
  onOpenTask,
  onUndoRecycleBatch,
}: UseTaskSonnerNotificationsOptions): void {
  const snapshotRef = useRef<TaskNotificationSnapshot | null>(null);
  const userIdRef = useRef<string | null>(userId);
  const wasHydratedRef = useRef<boolean>(hydrated);
  const onOpenTaskRef = useRef(onOpenTask);
  onOpenTaskRef.current = onOpenTask;
  const onUndoRecycleBatchRef = useRef(onUndoRecycleBatch);
  onUndoRecycleBatchRef.current = onUndoRecycleBatch;

  // Dismiss any active Sonner toasts when the Tasks tray opens so they do not linger behind it.
  useEffect(() => {
    if (tasksTrayOpen) {
      toast.dismiss();
    }
  }, [tasksTrayOpen]);

  // Dismiss active Sonner toasts on unmount so stale notifications never leak across sessions.
  useEffect(() => {
    return () => {
      toast.dismiss();
    };
  }, []);

  useEffect(() => {
    const input: TaskNotificationInput = {
      jobs,
      scans,
      embeds,
      downloadSummary,
      uploadSummary,
    };

    const userChanged = userIdRef.current !== userId;
    if (userChanged) {
      toast.dismiss();
      userIdRef.current = userId;
      wasHydratedRef.current = hydrated;
      snapshotRef.current = createTaskNotificationSnapshot(input);
      return;
    }

    if (!hydrated) {
      wasHydratedRef.current = false;
      snapshotRef.current = createTaskNotificationSnapshot(input);
      return;
    }

    if (snapshotRef.current === null || !wasHydratedRef.current) {
      wasHydratedRef.current = true;
      snapshotRef.current = createTaskNotificationSnapshot(input);
      return;
    }

    const { nextSnapshot, events, dismissIds } = diffTaskNotificationSnapshots(
      snapshotRef.current,
      input
    );
    snapshotRef.current = nextSnapshot;

    for (const id of dismissIds) {
      toast.dismiss(id);
    }

    if (tasksTrayOpen || events.length === 0) {
      return;
    }

    for (const event of events) {
      showTaskSonnerToast(
        event,
        (taskKey) => onOpenTaskRef.current(taskKey),
        onUndoRecycleBatchRef.current
          ? (batchId) => onUndoRecycleBatchRef.current?.(batchId)
          : undefined
      );
    }
  }, [userId, jobs, scans, embeds, downloadSummary, uploadSummary, tasksTrayOpen, hydrated]);
}
