import { CalendarClock, Globe, Info, Library, Loader2, Search, X } from 'lucide-react';
import { useEffect, useId, useMemo, useState } from 'react';
import { api } from '../../lib/api';
import type { ScheduledTask } from '../../types/api';
import { Modal } from '../ui/Modal';
import { RadioButtonOption, RadioGroup, RadioIndicator } from '../ui/RadioGroup';

export type CheckAudibleScope = 'all' | 'current';

function formatNextRun(iso: string | null): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

interface CheckAudibleScopeModalProps {
  open: boolean;
  subject: 'series' | 'authors';
  libraryId: string | null;
  libraryName?: string | null;
  submitting?: boolean;
  /** Optional preloaded schedules (primarily for testing); when omitted, fetched on open. */
  audibleSchedules?: ScheduledTask[];
  onClose: () => void;
  onConfirm: (scope: CheckAudibleScope) => void;
}

export function CheckAudibleScopeModal({
  open,
  subject,
  libraryId,
  libraryName,
  submitting = false,
  audibleSchedules,
  onClose,
  onConfirm,
}: CheckAudibleScopeModalProps) {
  const [scope, setScope] = useState<CheckAudibleScope | null>(null);
  const [fetchedSchedules, setFetchedSchedules] = useState<ScheduledTask[]>([]);
  const titleId = useId();

  useEffect(() => {
    if (open) {
      setScope(null);
    }
  }, [open]);

  const matchesSubjectSchedule = (taskType: ScheduledTask['taskType']) =>
    subject === 'authors'
      ? taskType === 'audible_authors_check'
      : taskType === 'audible_series_check' || taskType === 'audible_series_and_ratings';

  useEffect(() => {
    if (!open || audibleSchedules !== undefined) return;
    let cancelled = false;
    api
      .getSchedules()
      .then((res) => {
        if (cancelled) return;
        setFetchedSchedules(res.tasks.filter((t) => matchesSubjectSchedule(t.taskType)));
      })
      .catch(() => {
        if (!cancelled) setFetchedSchedules([]);
      });
    return () => {
      cancelled = true;
    };
  }, [open, audibleSchedules, subject]);

  const schedules = useMemo(() => {
    const list = (audibleSchedules ?? fetchedSchedules).filter((t) =>
      matchesSubjectSchedule(t.taskType)
    );
    return [...list].sort((a, b) => Number(b.enabled) - Number(a.enabled));
  }, [audibleSchedules, fetchedSchedules, subject]);

  if (!open) return null;

  const canCheckCurrent = Boolean(libraryId);
  const subjectLabel = subject === 'series' ? 'series' : 'authors';
  const modalTitle = subject === 'series' ? 'Check Providers' : 'Check Audible';
  const description =
    subject === 'series'
      ? 'Choose which libraries to check for missing books, upcoming releases, and ratings.'
      : 'Choose which libraries to check on Audible for missing author books.';

  return (
    <Modal
      onClose={onClose}
      disableClose={submitting}
      ariaLabelledBy={titleId}
      panelClassName="theme-modal-shadow max-w-md rounded-2xl border border-stone-800 bg-stone-900"
    >
      <div className="flex shrink-0 items-start justify-between gap-3 border-b border-stone-800 px-5 py-4">
        <div className="flex items-center gap-2.5 min-w-0">
          <span
            aria-hidden="true"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-amber-500/15 text-amber-400 ring-1 ring-amber-500/25"
          >
            <Search className="h-4 w-4" />
          </span>
          <div className="min-w-0">
            <h2 id={titleId} className="text-base font-semibold text-stone-100">
              {modalTitle}
            </h2>
            <p className="mt-0.5 text-xs text-stone-400">{description}</p>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          disabled={submitting}
          aria-label="Close"
          className="rounded-lg p-1.5 text-stone-400 transition hover:bg-stone-800 hover:text-stone-100 disabled:cursor-not-allowed disabled:opacity-50"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="min-h-0 flex-1 space-y-2.5 overflow-y-auto p-5">
        <RadioGroup<CheckAudibleScope>
          value={scope}
          onValueChange={setScope}
          disabled={submitting}
          ariaLabel="Check scope"
          className="space-y-2.5"
        >
          <RadioButtonOption<CheckAudibleScope>
            value="all"
            disabled={submitting}
            className={`flex w-full cursor-pointer items-start gap-3 rounded-xl border p-3.5 text-left transition disabled:cursor-not-allowed disabled:opacity-50 ${
              scope === 'all'
                ? 'border-amber-500/50 bg-amber-500/10'
                : 'border-stone-800 bg-stone-950/60 hover:border-stone-700 hover:bg-stone-800/50'
            }`}
          >
            <RadioIndicator checked={scope === 'all'} tone="amber" className="mt-0.5" />
            <span
              aria-hidden="true"
              className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ${
                scope === 'all' ? 'bg-amber-500/20 text-amber-400' : 'bg-stone-800 text-stone-400'
              }`}
            >
              <Globe className="h-3.5 w-3.5" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-medium text-stone-100">All libraries</span>
              <span className="mt-0.5 block text-xs text-stone-400">
                Check {subjectLabel} across every library on the server.
              </span>
            </span>
          </RadioButtonOption>

          <RadioButtonOption<CheckAudibleScope>
            value="current"
            disabled={submitting || !canCheckCurrent}
            className={`flex w-full items-start gap-3 rounded-xl border p-3.5 text-left transition ${
              !canCheckCurrent
                ? 'cursor-not-allowed border-stone-800/70 bg-stone-950/30 opacity-50'
                : scope === 'current'
                  ? 'cursor-pointer border-amber-500/50 bg-amber-500/10'
                  : 'cursor-pointer border-stone-800 bg-stone-950/60 hover:border-stone-700 hover:bg-stone-800/50'
            }`}
          >
            <RadioIndicator
              checked={scope === 'current' && canCheckCurrent}
              tone="amber"
              className="mt-0.5"
            />
            <span
              aria-hidden="true"
              className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ${
                scope === 'current' && canCheckCurrent
                  ? 'bg-amber-500/20 text-amber-400'
                  : 'bg-stone-800 text-stone-400'
              }`}
            >
              <Library className="h-3.5 w-3.5" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-medium text-stone-100">Current library only</span>
              <span className="mt-0.5 block truncate text-xs text-stone-400">
                {libraryName
                  ? `Only check ${subjectLabel} in "${libraryName}".`
                  : `Only check ${subjectLabel} in the library you are currently viewing.`}
              </span>
            </span>
          </RadioButtonOption>
        </RadioGroup>

        {subject === 'series' && (
          <div className="rounded-xl border border-stone-800 bg-stone-950/60 px-3.5 py-2.5 text-xs text-stone-400">
            <div className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wider text-stone-300">
              <Info className="h-3.5 w-3.5 text-amber-400" aria-hidden="true" />
              <span>What this check does</span>
            </div>
            <ul className="mt-1.5 list-disc space-y-1 pl-4 text-[11px] leading-relaxed text-stone-400 marker:text-stone-600">
              <li>
                Queries <strong className="font-medium text-stone-200">Audible</strong> for each
                series to find missing released books, upcoming pre-orders, and updated ratings on
                owned books.
              </li>
              <li>
                Also queries <strong className="font-medium text-stone-200">Hardcover</strong>{' '}
                (audiobook editions only) when a Hardcover API token is connected in Settings.
              </li>
              <li>Runs in the background without modifying audio files, tags, or match status.</li>
            </ul>
          </div>
        )}

        {schedules.length > 0 && (
          <div className="rounded-xl border border-stone-800 bg-stone-950/60 px-3.5 py-2.5">
            <div className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wider text-stone-400">
              <CalendarClock className="h-3.5 w-3.5 text-amber-400" aria-hidden="true" />
              <span>
                {schedules.length === 1 ? 'Scheduled Audible check' : 'Scheduled Audible checks'}
              </span>
            </div>
            <ul className="mt-2 space-y-1.5">
              {schedules.map((task) => {
                const nextRun = task.enabled ? formatNextRun(task.nextRunAt) : null;
                const scopeText = !task.options.libraryId
                  ? 'All libraries'
                  : task.options.libraryId === libraryId && libraryName
                    ? libraryName
                    : 'Specific library';
                return (
                  <li
                    key={task.id}
                    className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5 text-xs"
                  >
                    <div className="flex min-w-0 items-center gap-1.5">
                      <span className="truncate font-medium text-stone-200">{task.name}</span>
                      <span
                        className={`shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-medium ${
                          task.enabled
                            ? 'bg-amber-500/15 text-amber-300'
                            : 'bg-stone-800 text-stone-400'
                        }`}
                      >
                        {task.enabled ? 'Active' : 'Paused'}
                      </span>
                    </div>
                    <span className="text-[11px] text-stone-400">
                      {task.scheduleDescription} · {scopeText}
                      {nextRun ? ` · Next ${nextRun}` : ''}
                    </span>
                  </li>
                );
              })}
            </ul>
          </div>
        )}
      </div>

      <div className="flex shrink-0 items-center justify-end gap-2 border-t border-stone-800 px-5 py-3.5">
        <button
          type="button"
          onClick={onClose}
          disabled={submitting}
          className="rounded-lg border border-stone-700 bg-stone-900 px-3.5 py-2 text-xs font-medium text-stone-200 transition hover:bg-stone-800 disabled:cursor-not-allowed disabled:opacity-50"
        >
          Cancel
        </button>
        <button
          type="button"
          onClick={() => {
            if (scope) onConfirm(scope);
          }}
          disabled={submitting || !scope || (scope === 'current' && !canCheckCurrent)}
          className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-3.5 py-2 text-xs font-semibold text-stone-950 transition hover:bg-amber-400 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {submitting ? (
            <>
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              Starting…
            </>
          ) : (
            modalTitle
          )}
        </button>
      </div>
    </Modal>
  );
}
