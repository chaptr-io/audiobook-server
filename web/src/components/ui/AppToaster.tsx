import { AlertCircle, Ban, CheckCircle2, ChevronRight, Loader2, X } from 'lucide-react';
import { createPortal } from 'react-dom';
import { Toaster, toast } from 'sonner';
import type { TaskNotificationEvent } from '../../lib/task-sonner';
import { registerToastDismissHandler } from '../../lib/toast-dismiss';

registerToastDismissHandler(() => {
  toast.dismiss();
});

const START_OR_SUCCESS_DURATION_MS = 4500;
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
  onOpenTask: (taskKey: string) => void
): void {
  const borderClass =
    event.tone === 'error'
      ? 'border-rose-500/40 hover:border-rose-400/60'
      : event.tone === 'running'
        ? 'border-amber-500/35 hover:border-amber-400/55'
        : 'border-stone-800/90 hover:border-stone-700';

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
      duration: event.tone === 'error' ? ERROR_DURATION_MS : START_OR_SUCCESS_DURATION_MS,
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
