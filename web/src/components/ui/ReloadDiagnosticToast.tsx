import { Activity, X } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { toast } from 'sonner';
import {
  consumeInitialReloadDiagnostic,
  type ReloadDiagnosticEvent,
  type ReloadDiagnosticSource,
  subscribeLiveNativeReloadDiagnostics,
  useReloadDiagnosticsEnabled,
} from '../../lib/reload-diagnostics';

const AUTO_DISMISS_MS = 10_000;

const SOURCE_LABELS: Record<ReloadDiagnosticSource, string> = {
  android: 'Android',
  vite: 'Vite',
  web: 'Web',
  browser: 'Browser',
};

const SOURCE_BADGE_CLASSES: Record<ReloadDiagnosticSource, string> = {
  android: 'border-emerald-500/35 bg-emerald-500/15 text-emerald-300',
  vite: 'border-violet-500/35 bg-violet-500/15 text-violet-300',
  web: 'border-amber-500/35 bg-amber-500/15 text-amber-300',
  browser: 'border-sky-500/35 bg-sky-500/15 text-sky-300',
};

function formatTime(timestampMs: number): string {
  try {
    return new Date(timestampMs).toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    return '';
  }
}

export function ReloadDiagnosticToast() {
  const enabled = useReloadDiagnosticsEnabled();
  const consumedInitialRef = useRef(false);
  const activeToastIdsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    const dismissTrackedToasts = () => {
      for (const id of activeToastIdsRef.current) {
        toast.dismiss(id);
      }
      activeToastIdsRef.current.clear();
    };

    if (!enabled) {
      dismissTrackedToasts();
      return;
    }

    const pushEvent = (event: ReloadDiagnosticEvent) => {
      activeToastIdsRef.current.add(event.id);
      toast.custom(
        (toastId) => (
          <div
            role="status"
            className="w-full max-w-[min(24rem,calc(100vw-1.5rem))] rounded-xl border border-stone-700/90 bg-stone-900/95 px-3.5 py-2.5 theme-popover-shadow backdrop-blur-md"
          >
            <div className="flex items-start gap-2.5">
              <Activity className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" aria-hidden="true" />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span
                    className={`rounded-md border px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${SOURCE_BADGE_CLASSES[event.source]}`}
                  >
                    {SOURCE_LABELS[event.source]}
                  </span>
                  <span className="text-xs font-semibold text-stone-100">{event.cause}</span>
                  <span className="ml-auto font-mono text-[10px] text-stone-500">
                    {formatTime(event.timestampMs)}
                  </span>
                </div>
                {event.detail && (
                  <p className="mt-1 break-words text-[11px] leading-relaxed text-stone-400">
                    {event.detail}
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => toast.dismiss(toastId)}
                aria-label="Dismiss reload diagnostic"
                className="-mr-1 -mt-0.5 cursor-pointer rounded-lg p-1 text-stone-400 transition hover:bg-stone-800 hover:text-stone-100"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          </div>
        ),
        {
          id: event.id,
          duration: AUTO_DISMISS_MS,
          onDismiss: () => {
            activeToastIdsRef.current.delete(event.id);
          },
          onAutoClose: () => {
            activeToastIdsRef.current.delete(event.id);
          },
        }
      );
    };

    if (!consumedInitialRef.current) {
      consumedInitialRef.current = true;
      const initial = consumeInitialReloadDiagnostic();
      if (initial) {
        pushEvent(initial);
      }
    }

    const unsubscribe = subscribeLiveNativeReloadDiagnostics((event) => {
      pushEvent(event);
    });

    return () => {
      unsubscribe();
      dismissTrackedToasts();
    };
  }, [enabled]);

  return null;
}
