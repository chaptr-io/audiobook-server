import { Activity, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  consumeInitialReloadDiagnostic,
  type ReloadDiagnosticEvent,
  type ReloadDiagnosticSource,
  subscribeLiveNativeReloadDiagnostics,
  useReloadDiagnosticsEnabled,
} from '../../lib/reload-diagnostics';

const AUTO_DISMISS_MS = 10_000;
const MAX_VISIBLE_TOASTS = 3;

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
  const [events, setEvents] = useState<ReloadDiagnosticEvent[]>([]);
  const consumedInitialRef = useRef(false);
  const timersRef = useRef<Map<string, number>>(new Map());

  const dismiss = (id: string) => {
    const timer = timersRef.current.get(id);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      timersRef.current.delete(id);
    }
    setEvents((prev) => prev.filter((item) => item.id !== id));
  };

  useEffect(() => {
    if (!enabled) {
      for (const timer of timersRef.current.values()) {
        window.clearTimeout(timer);
      }
      timersRef.current.clear();
      setEvents([]);
      return;
    }

    const pushEvent = (event: ReloadDiagnosticEvent) => {
      setEvents((prev) => {
        const next = [event, ...prev.filter((item) => item.id !== event.id)];
        return next.slice(0, MAX_VISIBLE_TOASTS);
      });
      const existingTimer = timersRef.current.get(event.id);
      if (existingTimer !== undefined) {
        window.clearTimeout(existingTimer);
      }
      const timer = window.setTimeout(() => {
        timersRef.current.delete(event.id);
        setEvents((prev) => prev.filter((item) => item.id !== event.id));
      }, AUTO_DISMISS_MS);
      timersRef.current.set(event.id, timer);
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
    };
  }, [enabled]);

  useEffect(() => {
    const timers = timersRef.current;
    return () => {
      for (const timer of timers.values()) {
        window.clearTimeout(timer);
      }
      timers.clear();
    };
  }, []);

  if (!enabled || events.length === 0) return null;

  const content = (
    <div
      aria-live="polite"
      className="pointer-events-none fixed inset-x-3 z-[65] flex flex-col items-end gap-2 sm:inset-x-auto sm:right-4 sm:w-[24rem]"
      style={{
        bottom:
          'calc(var(--app-bottom-nav-height, 0px) + var(--app-player-height, 0px) + var(--safe-inset-bottom, 0px) + 12px)',
      }}
    >
      {events.map((event) => (
        <div
          key={event.id}
          role="status"
          className="pointer-events-auto w-full rounded-xl border border-stone-700/90 bg-stone-900/95 px-3.5 py-2.5 theme-popover-shadow backdrop-blur-md"
        >
          <div className="flex items-start gap-2.5">
            <Activity className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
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
              onClick={() => dismiss(event.id)}
              aria-label="Dismiss reload diagnostic"
              className="-mr-1 -mt-0.5 rounded-lg p-1 text-stone-400 transition hover:bg-stone-800 hover:text-stone-100"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      ))}
    </div>
  );

  if (typeof document === 'undefined') {
    return content;
  }
  return createPortal(content, document.body);
}
