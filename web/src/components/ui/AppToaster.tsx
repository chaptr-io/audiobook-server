import {
  AlertCircle,
  Ban,
  CheckCircle2,
  ChevronRight,
  Info,
  Loader2,
  Undo2,
  X,
} from 'lucide-react';
import { createPortal } from 'react-dom';
import { Toaster, toast } from 'sonner';
import type { TaskNotificationEvent } from '../../lib/task-sonner';
import { registerToastDismissHandler } from '../../lib/toast-dismiss';

registerToastDismissHandler(() => {
  toast.dismiss();
});

const START_OR_SUCCESS_DURATION_MS = 4500;
const UNDO_DURATION_MS = 8000;
const ERROR_DURATION_MS = 6500;

function TaskToastIcon({ tone }: { tone: TaskNotificationEvent['tone'] }) {
  switch (tone) {
    case 'running':
      return <Loader2 className="h-4 w-4 shrink-0 motion-safe:animate-spin text-amber-400" />;
    case 'success':
      return <CheckCircle2 className="h-4 w-4 shrink-0 theme-accent-2-text" />;
    case 'error':
      return <AlertCircle className="h-4 w-4 shrink-0 text-rose-400" />;
    case 'cancelled':
      return <Ban className="h-4 w-4 shrink-0 text-stone-400" />;
  }
}

export function showTaskSonnerToast(
  event: TaskNotificationEvent,
  onOpenTask: (taskKey: string) => void,
  onUndoRecycleBatch?: (batchId: string) => void
): void {
  const borderClass =
    event.tone === 'error'
      ? 'border-rose-500/40 hover:border-rose-400/60'
      : event.tone === 'running'
        ? 'border-amber-500/35 hover:border-amber-400/55'
        : 'border-stone-800/90 hover:border-stone-700';
  const undoBatchId = event.undoRecycleBatchId;

  toast.custom(
    (toastId) => (
      <div
        className={`group flex w-full max-w-[min(22rem,calc(100vw-1.5rem))] items-start gap-2.5 rounded-2xl border bg-stone-950/95 px-3 py-2.5 text-stone-100 theme-popover-shadow backdrop-blur-md transition ${borderClass}`}
      >
        <button
          type="button"
          onClick={() => {
            toast.dismiss(toastId);
            onOpenTask(event.taskKey);
          }}
          className="flex min-w-0 flex-1 cursor-pointer items-start gap-2.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-amber-500/60 focus-visible:ring-offset-1 focus-visible:ring-offset-stone-950 rounded-lg"
        >
          <span className="mt-0.5 shrink-0" aria-hidden="true">
            <TaskToastIcon tone={event.tone} />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-xs font-semibold text-stone-100">
              {event.title}
            </span>
            {event.description && (
              <span className="mt-0.5 block truncate text-[11px] text-stone-400">
                {event.description}
              </span>
            )}
            <span className="mt-1 inline-flex items-center gap-0.5 text-[11px] font-medium text-amber-400 transition group-hover:text-amber-300">
              <span>View in Tasks</span>
              <ChevronRight className="h-3 w-3" aria-hidden="true" />
            </span>
          </span>
        </button>

        {undoBatchId && onUndoRecycleBatch && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              toast.dismiss(toastId);
              onUndoRecycleBatch(undoBatchId);
            }}
            title="Restore deleted items from Recycle Bin"
            className="mt-0.5 inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-2 py-1 text-[11px] font-semibold text-emerald-300 transition hover:border-emerald-400/60 hover:bg-emerald-500/25 hover:text-emerald-200"
          >
            <Undo2 className="h-3 w-3" aria-hidden="true" />
            <span>Undo</span>
          </button>
        )}

        <button
          type="button"
          onClick={() => toast.dismiss(toastId)}
          aria-label="Dismiss notification"
          title="Dismiss"
          className="-mr-1 -mt-0.5 inline-flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded-lg text-stone-400 transition hover:bg-stone-800 hover:text-stone-100"
        >
          <X className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      </div>
    ),
    {
      id: event.taskKey,
      duration:
        undoBatchId && onUndoRecycleBatch
          ? UNDO_DURATION_MS
          : event.tone === 'error'
            ? ERROR_DURATION_MS
            : START_OR_SUCCESS_DURATION_MS,
    }
  );
}

export function showFeedbackSonnerToast(options: {
  id?: string;
  title: string;
  description?: string;
  tone?: 'info' | 'success' | 'error';
}): void {
  const tone = options.tone ?? 'info';
  const borderClass =
    tone === 'error'
      ? 'border-rose-500/40 hover:border-rose-400/60'
      : tone === 'success'
        ? 'border-emerald-500/40 hover:border-emerald-400/60'
        : 'border-stone-800/90 hover:border-stone-700';

  toast.custom(
    (toastId) => (
      <div
        role={tone === 'error' ? 'alert' : 'status'}
        className={`flex w-full max-w-[min(22rem,calc(100vw-1.5rem))] items-start gap-2.5 rounded-2xl border bg-stone-950/95 px-3 py-2.5 text-stone-100 theme-popover-shadow backdrop-blur-md transition ${borderClass}`}
      >
        <span className="mt-0.5 shrink-0" aria-hidden="true">
          {tone === 'error' ? (
            <AlertCircle className="h-4 w-4 text-rose-400" />
          ) : tone === 'success' ? (
            <CheckCircle2 className="h-4 w-4 theme-accent-2-text" />
          ) : (
            <Info className="h-4 w-4 text-stone-400" />
          )}
        </span>
        <div className="min-w-0 flex-1">
          <div className="text-xs font-semibold text-stone-100">{options.title}</div>
          {options.description && (
            <div className="mt-0.5 text-[11px] leading-snug text-stone-400">
              {options.description}
            </div>
          )}
        </div>
        <button
          type="button"
          onClick={() => toast.dismiss(toastId)}
          aria-label="Dismiss notification"
          title="Dismiss"
          className="-mr-1 -mt-0.5 inline-flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded-lg text-stone-400 transition hover:bg-stone-800 hover:text-stone-100"
        >
          <X className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      </div>
    ),
    {
      id: options.id,
      duration: tone === 'error' ? ERROR_DURATION_MS : START_OR_SUCCESS_DURATION_MS,
    }
  );
}

export function AppToaster() {
  const toaster = (
    <Toaster
      position="top-right"
      visibleToasts={3}
      gap={8}
      swipeDirections={['top', 'right']}
      offset={{
        top: 'calc(var(--app-header-height, 65px) + 8px)',
        right: '16px',
      }}
      mobileOffset={{
        top: 'calc(var(--app-header-height, 65px) + 8px)',
        left: '12px',
        right: '12px',
      }}
      toastOptions={{
        unstyled: true,
        classNames: {
          toast: 'w-full flex justify-end sm:w-auto',
        },
      }}
      style={{ zIndex: 63 }}
    />
  );

  if (typeof document === 'undefined') {
    return toaster;
  }
  return createPortal(toaster, document.body);
}
