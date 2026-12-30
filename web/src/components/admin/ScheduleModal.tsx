import { CalendarClock, Loader2, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { api } from '../../lib/api';
import type {
  AudibleRegion,
  CreateScheduledTaskPayload,
  LibrarySummary,
  ScheduleBuilderConfig,
  ScheduledTask,
  ScheduledTaskOptions,
  ScheduledTaskType,
  SchedulePresetMode,
  UpdateScheduledTaskPayload,
} from '../../types/api';
import { ClearableInput } from '../ui/ClearableInput';
import { Modal } from '../ui/Modal';
import { Select } from '../ui/Select';

interface ScheduleModalProps {
  isOpen: boolean;
  editingTask: ScheduledTask | null;
  libraries: LibrarySummary[];
  onClose: () => void;
  onSaved: (task: ScheduledTask) => void;
}

const TASK_TYPE_META: Record<ScheduledTaskType, { label: string; description: string }> = {
  library_scan: {
    label: 'Library Scan',
    description: 'Scan all or a specific library for new, updated, or missing books.',
  },
  audible_series_and_ratings: {
    label: 'Audible Series & Ratings',
    description:
      'Check series on Audible for missing books, upcoming releases, and latest book ratings (including standalone books).',
  },
  audible_series_check: {
    label: 'Audible Series Check',
    description: 'Check series on Audible for missing books and upcoming releases.',
  },
  audible_authors_check: {
    label: 'Audible Authors Check',
    description: 'Check authors on Audible for missing books and upcoming releases.',
  },
  refresh_ratings: {
    label: 'Refresh Audible Ratings',
    description: 'Refresh book ratings and rating counts from Audible.',
  },
  loudness_analysis: {
    label: 'Loudness Analysis',
    description: 'Analyze books missing loudness/normalization data.',
  },
  recycle_bin_purge: {
    label: 'Recycle Bin Purge',
    description: 'Permanently delete expired books from the Recycle Bin.',
  },
  database_backup: {
    label: 'Database Backup',
    description: 'Create a compressed SQLite + covers snapshot and prune old scheduled backups.',
  },
};

export function getScheduledTaskTypeInfo(taskType: ScheduledTaskType): {
  label: string;
  description: string;
} {
  return TASK_TYPE_META[taskType];
}

const CREATABLE_TASK_TYPES: ScheduledTaskType[] = [
  'library_scan',
  'audible_series_and_ratings',
  'audible_authors_check',
  'loudness_analysis',
  'recycle_bin_purge',
  'database_backup',
];

const TASK_TYPE_OPTIONS: Array<{ value: ScheduledTaskType; label: string; description: string }> =
  CREATABLE_TASK_TYPES.map((value) => ({
    value,
    ...TASK_TYPE_META[value],
  }));

const AUDIBLE_REGIONS: Array<{ value: AudibleRegion; label: string }> = [
  { value: 'us', label: 'United States (.com)' },
  { value: 'uk', label: 'United Kingdom (.co.uk)' },
  { value: 'ca', label: 'Canada (.ca)' },
  { value: 'au', label: 'Australia (.com.au)' },
  { value: 'de', label: 'Germany (.de)' },
  { value: 'fr', label: 'France (.fr)' },
  { value: 'jp', label: 'Japan (.co.jp)' },
  { value: 'in', label: 'India (.in)' },
  { value: 'es', label: 'Spain (.es)' },
  { value: 'it', label: 'Italy (.it)' },
];

const WEEKDAYS = [
  { value: 0, label: 'Sun' },
  { value: 1, label: 'Mon' },
  { value: 2, label: 'Tue' },
  { value: 3, label: 'Wed' },
  { value: 4, label: 'Thu' },
  { value: 5, label: 'Fri' },
  { value: 6, label: 'Sat' },
];

function parseClampedInt(raw: string, fallback: number, min: number, max: number): number {
  const trimmed = raw.trim();
  if (!trimmed) return fallback;
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(parsed)));
}

function computePreviewCron(
  mode: SchedulePresetMode,
  intervalHours: number,
  hour: number,
  minute: number,
  daysOfWeek: number[],
  customCron: string
): string {
  const m = Math.max(0, Math.min(59, Math.floor(minute)));
  const h = Math.max(0, Math.min(23, Math.floor(hour)));
  if (mode === 'interval') {
    const ih = Math.max(1, Math.min(24, Math.floor(intervalHours)));
    if (ih === 1) return `${m} * * * *`;
    if (ih === 24) return `${m} ${h} * * *`;
    return `${m} */${ih} * * *`;
  }
  if (mode === 'daily') return `${m} ${h} * * *`;
  if (mode === 'weekly') {
    const days = Array.from(new Set(daysOfWeek)).sort((a, b) => a - b);
    return `${m} ${h} * * ${days.length > 0 ? days.join(',') : '0'}`;
  }
  return customCron.trim();
}

export function ScheduleModal({
  isOpen,
  editingTask,
  libraries,
  onClose,
  onSaved,
}: ScheduleModalProps) {
  const [name, setName] = useState('');
  const [taskType, setTaskType] = useState<ScheduledTaskType>('library_scan');
  const [enabled, setEnabled] = useState(true);
  const [mode, setMode] = useState<SchedulePresetMode>('daily');
  const [intervalHoursInput, setIntervalHoursInput] = useState('6');
  const [hour, setHour] = useState(3);
  const [minuteInput, setMinuteInput] = useState('0');
  const [daysOfWeek, setDaysOfWeek] = useState<number[]>([0]);
  const [customCron, setCustomCron] = useState('0 3 * * *');

  // Task-specific options
  const [libraryId, setLibraryId] = useState<string>('');
  const [forceScan, setForceScan] = useState(false);
  const [region, setRegion] = useState<AudibleRegion>('us');
  const [skipCheckedWithinDaysInput, setSkipCheckedWithinDaysInput] = useState('7');
  const [skipRatingsCheckedWithinDaysInput, setSkipRatingsCheckedWithinDaysInput] = useState('7');
  const [backupIncludeCovers, setBackupIncludeCovers] = useState(true);
  const [backupKeepCountInput, setBackupKeepCountInput] = useState('7');

  const intervalHours = parseClampedInt(intervalHoursInput, 1, 1, 24);
  const minute = parseClampedInt(minuteInput, 0, 0, 59);
  const skipCheckedWithinDays = parseClampedInt(skipCheckedWithinDaysInput, 0, 0, 365);
  const skipRatingsCheckedWithinDays = parseClampedInt(
    skipRatingsCheckedWithinDaysInput,
    0,
    0,
    365
  );
  const backupKeepCount = parseClampedInt(backupKeepCountInput, 7, 1, 100);

  const [preview, setPreview] = useState<{
    valid: boolean;
    error: string | null;
    nextRunAt: string | null;
  } | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setError(null);
    if (editingTask) {
      setName(editingTask.name);
      setTaskType(editingTask.taskType);
      setEnabled(editingTask.enabled);
      const cfg = editingTask.scheduleConfig;
      if (cfg) {
        setMode(cfg.mode);
        setIntervalHoursInput(String(cfg.intervalHours ?? 6));
        setHour(cfg.hour ?? 3);
        setMinuteInput(String(cfg.minute ?? 0));
        setDaysOfWeek(cfg.daysOfWeek && cfg.daysOfWeek.length > 0 ? cfg.daysOfWeek : [0]);
      } else {
        setMode('cron');
      }
      setCustomCron(editingTask.cronExpression);
      setLibraryId(editingTask.options.libraryId ?? '');
      setForceScan(Boolean(editingTask.options.force));
      setRegion(editingTask.options.region ?? 'us');
      setSkipCheckedWithinDaysInput(String(editingTask.options.skipCheckedWithinDays ?? 0));
      setSkipRatingsCheckedWithinDaysInput(
        String(editingTask.options.skipRatingsCheckedWithinDays ?? 7)
      );
      setBackupIncludeCovers(editingTask.options.includeCovers ?? true);
      setBackupKeepCountInput(String(editingTask.options.keepCount ?? 7));
    } else {
      setName('Library Scan');
      setTaskType('library_scan');
      setEnabled(true);
      setMode('daily');
      setIntervalHoursInput('6');
      setHour(3);
      setMinuteInput('0');
      setDaysOfWeek([0]);
      setCustomCron('0 3 * * *');
      setLibraryId('');
      setForceScan(false);
      setRegion('us');
      setSkipCheckedWithinDaysInput('7');
      setSkipRatingsCheckedWithinDaysInput('7');
      setBackupIncludeCovers(true);
      setBackupKeepCountInput('7');
    }
  }, [isOpen, editingTask]);

  const effectiveCron = useMemo(
    () => computePreviewCron(mode, intervalHours, hour, minute, daysOfWeek, customCron),
    [mode, intervalHours, hour, minute, daysOfWeek, customCron]
  );

  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      void api
        .previewCron(effectiveCron)
        .then((res) => {
          if (!cancelled) setPreview(res);
        })
        .catch(() => {
          if (!cancelled) setPreview(null);
        });
    }, 180);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [isOpen, effectiveCron]);

  const currentScheduleConfig = useMemo<ScheduleBuilderConfig>(
    () =>
      mode === 'interval'
        ? { mode: 'interval', intervalHours, minute }
        : mode === 'daily'
          ? { mode: 'daily', hour, minute }
          : mode === 'weekly'
            ? { mode: 'weekly', daysOfWeek, hour, minute }
            : { mode: 'cron' },
    [daysOfWeek, hour, intervalHours, minute, mode]
  );

  const currentOptions = useMemo<ScheduledTaskOptions>(() => {
    const options: ScheduledTaskOptions = {};
    if (taskType === 'library_scan') {
      options.libraryId = libraryId || null;
      options.force = forceScan;
    } else if (taskType === 'audible_series_and_ratings') {
      options.libraryId = libraryId || null;
      options.region = region;
      options.skipCheckedWithinDays = Math.max(0, Math.floor(skipCheckedWithinDays));
      options.skipRatingsCheckedWithinDays = Math.max(0, Math.floor(skipRatingsCheckedWithinDays));
    } else if (taskType === 'audible_series_check' || taskType === 'audible_authors_check') {
      options.libraryId = libraryId || null;
      options.region = region;
      options.skipCheckedWithinDays = Math.max(0, Math.floor(skipCheckedWithinDays));
    } else if (taskType === 'loudness_analysis') {
      options.libraryId = libraryId || null;
    } else if (taskType === 'refresh_ratings') {
      options.libraryId = libraryId || null;
      options.region = region;
      options.skipRatingsCheckedWithinDays = Math.max(0, Math.floor(skipRatingsCheckedWithinDays));
    } else if (taskType === 'database_backup') {
      options.includeCovers = backupIncludeCovers;
      options.keepCount = backupKeepCount;
    }
    return options;
  }, [
    backupIncludeCovers,
    backupKeepCount,
    forceScan,
    libraryId,
    region,
    skipCheckedWithinDays,
    skipRatingsCheckedWithinDays,
    taskType,
  ]);

  const initialEditSnapshot = useMemo(() => {
    if (!editingTask) return null;
    const cfg = editingTask.scheduleConfig;
    const initMode: SchedulePresetMode = cfg ? cfg.mode : 'cron';
    const initIntervalHours = parseClampedInt(String(cfg?.intervalHours ?? 6), 1, 1, 24);
    const initHour = cfg?.hour ?? 3;
    const initMinute = parseClampedInt(String(cfg?.minute ?? 0), 0, 0, 59);
    const initDays = cfg?.daysOfWeek && cfg.daysOfWeek.length > 0 ? cfg.daysOfWeek : [0];
    const initScheduleConfig: ScheduleBuilderConfig =
      initMode === 'interval'
        ? { mode: 'interval', intervalHours: initIntervalHours, minute: initMinute }
        : initMode === 'daily'
          ? { mode: 'daily', hour: initHour, minute: initMinute }
          : initMode === 'weekly'
            ? { mode: 'weekly', daysOfWeek: initDays, hour: initHour, minute: initMinute }
            : { mode: 'cron' };
    const initCron = computePreviewCron(
      initMode,
      initIntervalHours,
      initHour,
      initMinute,
      initDays,
      editingTask.cronExpression
    );
    const initOptions: ScheduledTaskOptions = {};
    if (editingTask.taskType === 'library_scan') {
      initOptions.libraryId = editingTask.options.libraryId ?? null;
      initOptions.force = Boolean(editingTask.options.force);
    } else if (editingTask.taskType === 'audible_series_and_ratings') {
      initOptions.libraryId = editingTask.options.libraryId ?? null;
      initOptions.region = editingTask.options.region ?? 'us';
      initOptions.skipCheckedWithinDays = Math.max(
        0,
        Math.floor(
          parseClampedInt(String(editingTask.options.skipCheckedWithinDays ?? 0), 0, 0, 365)
        )
      );
      initOptions.skipRatingsCheckedWithinDays = Math.max(
        0,
        Math.floor(
          parseClampedInt(String(editingTask.options.skipRatingsCheckedWithinDays ?? 7), 0, 0, 365)
        )
      );
    } else if (
      editingTask.taskType === 'audible_series_check' ||
      editingTask.taskType === 'audible_authors_check'
    ) {
      initOptions.libraryId = editingTask.options.libraryId ?? null;
      initOptions.region = editingTask.options.region ?? 'us';
      initOptions.skipCheckedWithinDays = Math.max(
        0,
        Math.floor(
          parseClampedInt(String(editingTask.options.skipCheckedWithinDays ?? 0), 0, 0, 365)
        )
      );
    } else if (editingTask.taskType === 'loudness_analysis') {
      initOptions.libraryId = editingTask.options.libraryId ?? null;
    } else if (editingTask.taskType === 'refresh_ratings') {
      initOptions.libraryId = editingTask.options.libraryId ?? null;
      initOptions.region = editingTask.options.region ?? 'us';
      initOptions.skipRatingsCheckedWithinDays = Math.max(
        0,
        Math.floor(
          parseClampedInt(String(editingTask.options.skipRatingsCheckedWithinDays ?? 7), 0, 0, 365)
        )
      );
    } else if (editingTask.taskType === 'database_backup') {
      initOptions.includeCovers = editingTask.options.includeCovers ?? true;
      initOptions.keepCount = parseClampedInt(
        String(editingTask.options.keepCount ?? 7),
        7,
        1,
        100
      );
    }
    return JSON.stringify({
      name: editingTask.name.trim(),
      enabled: editingTask.enabled,
      cronExpression: initCron,
      scheduleConfig: initScheduleConfig,
      options: initOptions,
    });
  }, [editingTask]);

  const isEditUnchanged = useMemo(() => {
    if (!editingTask || initialEditSnapshot === null) return false;
    return (
      JSON.stringify({
        name: name.trim(),
        enabled,
        cronExpression: effectiveCron,
        scheduleConfig: currentScheduleConfig,
        options: currentOptions,
      }) === initialEditSnapshot
    );
  }, [
    currentOptions,
    currentScheduleConfig,
    editingTask,
    effectiveCron,
    enabled,
    initialEditSnapshot,
    name,
  ]);

  if (!isOpen) return null;

  const toggleWeekday = (day: number) => {
    setDaysOfWeek((prev) => {
      if (prev.includes(day)) {
        return prev.length > 1 ? prev.filter((d) => d !== day) : prev;
      }
      return [...prev, day].sort((a, b) => a - b);
    });
  };

  const handleTaskTypeChange = (nextType: ScheduledTaskType) => {
    setTaskType(nextType);
    if (!editingTask) {
      const meta = TASK_TYPE_OPTIONS.find((t) => t.value === nextType);
      if (meta) setName(meta.label);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving || isEditUnchanged) return;
    const trimmedName = name.trim();
    if (!trimmedName) {
      setError('Please enter a schedule name.');
      return;
    }
    if (preview && !preview.valid) {
      setError(preview.error || 'Invalid cron expression.');
      return;
    }

    const scheduleConfig = currentScheduleConfig;
    const options = currentOptions;

    setSaving(true);
    setError(null);
    try {
      let saved: ScheduledTask;
      if (editingTask) {
        const payload: UpdateScheduledTaskPayload = {
          name: trimmedName,
          enabled,
          cronExpression: effectiveCron,
          scheduleConfig,
          options,
        };
        const res = await api.updateSchedule(editingTask.id, payload);
        saved = res.task;
      } else {
        const payload: CreateScheduledTaskPayload = {
          name: trimmedName,
          taskType,
          enabled,
          cronExpression: effectiveCron,
          scheduleConfig,
          options,
        };
        const res = await api.createSchedule(payload);
        saved = res.task;
      }
      onSaved(saved);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save schedule');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      onClose={onClose}
      disableClose={saving}
      ariaLabel={editingTask ? 'Edit Scheduled Task' : 'New Scheduled Task'}
      panelClassName="max-w-lg rounded-2xl border border-stone-800 bg-stone-900 shadow-2xl sm:h-[42rem]"
    >
      <div className="flex shrink-0 items-center justify-between border-b border-stone-800 bg-stone-900/95 px-5 py-4">
        <div className="flex items-center gap-2.5">
          <CalendarClock className="h-5 w-5 text-amber-400" />
          <h2 className="text-base font-semibold text-stone-100">
            {editingTask ? 'Edit Scheduled Task' : 'New Scheduled Task'}
          </h2>
        </div>
        <button
          type="button"
          onClick={onClose}
          disabled={saving}
          className="rounded-lg p-1.5 text-stone-400 hover:bg-stone-800 hover:text-stone-200 disabled:opacity-50"
          aria-label="Close"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <form onSubmit={handleSubmit} className="min-h-0 flex-1 space-y-5 overflow-y-auto p-5">
        {error && (
          <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-3.5 py-2.5 text-xs text-red-300">
            {error}
          </div>
        )}

        {/* Task Type & Description */}
        {editingTask ? (
          <div className="space-y-1 rounded-xl border border-stone-800 bg-stone-950/60 px-3.5 py-2.5">
            <div className="text-[11px] font-medium uppercase tracking-wider text-stone-400">
              {getScheduledTaskTypeInfo(taskType).label}
            </div>
            <p className="text-xs leading-relaxed text-stone-300">
              {getScheduledTaskTypeInfo(taskType).description}
            </p>
          </div>
        ) : (
          <div className="space-y-1.5">
            <label
              htmlFor="schedule-task-type"
              className="block text-xs font-medium text-stone-300"
            >
              Task Type
            </label>
            <Select
              id="schedule-task-type"
              value={taskType}
              onChange={(v) => handleTaskTypeChange(v as ScheduledTaskType)}
              size="md"
              className="w-full"
              options={TASK_TYPE_OPTIONS}
            />
            <p className="text-xs text-stone-400">
              {getScheduledTaskTypeInfo(taskType).description}
            </p>
          </div>
        )}

        {/* Name & Enabled */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_auto] sm:items-end">
          <div className="space-y-1.5">
            <label htmlFor="schedule-name" className="block text-xs font-medium text-stone-300">
              Name
            </label>
            <ClearableInput
              id="schedule-name"
              name="name"
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              onClear={() => setName('')}
              placeholder="e.g. Nightly Library Scan"
              maxLength={120}
              className="w-full rounded-xl border border-stone-700 bg-stone-950 px-3 py-2 text-sm text-stone-100 placeholder:text-stone-500 focus:border-amber-500 focus:outline-none"
              required
            />
          </div>

          <label className="flex cursor-pointer items-center gap-2.5 rounded-xl border border-stone-800 bg-stone-950/60 px-3 py-2 text-xs font-medium text-stone-200">
            <input
              id="schedule-enabled"
              name="enabled"
              type="checkbox"
              checked={enabled}
              onChange={(e) => setEnabled(e.target.checked)}
              className="h-4 w-4 rounded border-stone-600 bg-stone-900 text-amber-500 focus:ring-amber-500"
            />
            Enabled
          </label>
        </div>

        {/* Schedule Timing Builder */}
        <div className="space-y-3 rounded-xl border border-stone-800 bg-stone-950/50 p-3.5">
          <div className="text-xs font-medium text-stone-300">Schedule</div>

          <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
            {(
              [
                { id: 'interval', label: 'Interval' },
                { id: 'daily', label: 'Daily' },
                { id: 'weekly', label: 'Weekly' },
                { id: 'cron', label: 'Custom Cron' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  if (tab.id === 'cron') {
                    setCustomCron(effectiveCron);
                  }
                  setMode(tab.id);
                }}
                className={`rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors ${
                  mode === tab.id
                    ? 'bg-amber-500 text-stone-950'
                    : 'bg-stone-900 text-stone-300 hover:bg-stone-800'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {mode === 'interval' && (
            <div className="flex flex-wrap items-center gap-2 text-xs text-stone-300">
              <span>Run every</span>
              <input
                id="schedule-interval-hours"
                name="intervalHours"
                aria-label="Interval hours"
                type="number"
                inputMode="numeric"
                min={1}
                max={24}
                value={intervalHoursInput}
                onChange={(e) => setIntervalHoursInput(e.target.value)}
                onBlur={() => setIntervalHoursInput(String(intervalHours))}
                className="w-16 rounded-lg border border-stone-700 bg-stone-900 px-2 py-1.5 text-center text-sm text-stone-100 focus:border-amber-500 focus:outline-none"
              />
              <span>hour(s) at minute</span>
              <input
                id="schedule-interval-minute"
                name="intervalMinute"
                aria-label="Interval minute"
                type="number"
                inputMode="numeric"
                min={0}
                max={59}
                value={minuteInput}
                onChange={(e) => setMinuteInput(e.target.value)}
                onBlur={() => setMinuteInput(String(minute))}
                className="w-16 rounded-lg border border-stone-700 bg-stone-900 px-2 py-1.5 text-center text-sm text-stone-100 focus:border-amber-500 focus:outline-none"
              />
            </div>
          )}

          {(mode === 'daily' || mode === 'weekly') && (
            <div className="space-y-3">
              {mode === 'weekly' && (
                <div className="flex flex-wrap gap-1.5">
                  {WEEKDAYS.map((d) => {
                    const active = daysOfWeek.includes(d.value);
                    return (
                      <button
                        key={d.value}
                        type="button"
                        onClick={() => toggleWeekday(d.value)}
                        className={`rounded-lg px-2.5 py-1 text-xs font-medium transition-colors ${
                          active
                            ? 'bg-amber-500/20 text-amber-300 ring-1 ring-amber-500/50'
                            : 'bg-stone-900 text-stone-400 hover:bg-stone-800'
                        }`}
                      >
                        {d.label}
                      </button>
                    );
                  })}
                </div>
              )}

              <div className="flex items-center gap-2 text-xs text-stone-300">
                <span>Run at</span>
                <input
                  id="schedule-time"
                  name="scheduleTime"
                  aria-label="Schedule time"
                  type="time"
                  value={`${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`}
                  onChange={(e) => {
                    const [hStr, mStr] = e.target.value.split(':');
                    const parsedH = Number.parseInt(hStr ?? '3', 10);
                    const parsedM = Number.parseInt(mStr ?? '0', 10);
                    if (Number.isFinite(parsedH)) setHour(parsedH);
                    if (Number.isFinite(parsedM)) setMinuteInput(String(parsedM));
                  }}
                  className="rounded-lg border border-stone-700 bg-stone-900 px-2.5 py-1.5 text-sm text-stone-100 focus:border-amber-500 focus:outline-none"
                />
                <span className="text-stone-500">(server local time)</span>
              </div>
            </div>
          )}

          {mode === 'cron' && (
            <div className="space-y-1.5">
              <ClearableInput
                id="schedule-custom-cron"
                name="customCron"
                type="text"
                clearSize="sm"
                value={customCron}
                onChange={(e) => setCustomCron(e.target.value)}
                onClear={() => setCustomCron('')}
                placeholder="0 3 * * *"
                className="w-full rounded-lg border border-stone-700 bg-stone-900 px-3 py-1.5 font-mono text-sm text-stone-100 focus:border-amber-500 focus:outline-none"
              />
              <p className="text-[11px] text-stone-500">
                5-field cron: <code>minute hour day-of-month month day-of-week</code>
              </p>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-stone-800/80 pt-2.5 text-xs">
            <span className="font-mono text-stone-400">{effectiveCron}</span>
            {preview ? (
              preview.valid ? (
                <span className="text-stone-300">
                  Next:{' '}
                  <span className="text-amber-300">
                    {preview.nextRunAt
                      ? new Date(preview.nextRunAt).toLocaleString()
                      : 'No upcoming run'}
                  </span>
                </span>
              ) : (
                <span className="text-red-400">{preview.error}</span>
              )
            ) : null}
          </div>
        </div>

        {/* Task-specific options */}
        <div className="space-y-3 rounded-xl border border-stone-800 bg-stone-950/50 p-3.5">
          <div className="text-xs font-medium text-stone-300">Task Options</div>

          {taskType === 'recycle_bin_purge' ? (
            <p className="text-xs text-stone-400">
              Uses the Recycle Bin retention period configured in the Recycle Bin tab.
            </p>
          ) : taskType === 'database_backup' ? (
            <div className="space-y-3">
              <label
                htmlFor="schedule-backup-include-covers"
                className="flex cursor-pointer items-start gap-2.5 text-xs text-stone-300"
              >
                <input
                  id="schedule-backup-include-covers"
                  name="includeCovers"
                  type="checkbox"
                  checked={backupIncludeCovers}
                  onChange={(e) => setBackupIncludeCovers(e.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded border-stone-600 bg-stone-900 text-amber-500 focus:ring-amber-500"
                />
                <span>
                  <span className="font-medium text-stone-200">Include cover art</span>
                  <span className="block text-stone-400">
                    Bundles cached cover images alongside SQLite (skips regenerable thumbnails).
                  </span>
                </span>
              </label>
              <div className="space-y-1.5">
                <label
                  htmlFor="schedule-backup-keep-count"
                  className="block text-xs text-stone-400"
                >
                  Keep last N scheduled backups
                </label>
                <input
                  id="schedule-backup-keep-count"
                  name="keepCount"
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={100}
                  value={backupKeepCountInput}
                  onChange={(e) => setBackupKeepCountInput(e.target.value)}
                  onBlur={() => setBackupKeepCountInput(String(backupKeepCount))}
                  className="w-28 rounded-xl border border-stone-700 bg-stone-900 px-3 py-2 text-sm text-stone-100 focus:border-amber-500 focus:outline-none"
                />
              </div>
            </div>
          ) : (
            <>
              <div className="space-y-1.5">
                <label htmlFor="schedule-library" className="block text-xs text-stone-400">
                  Target Library
                </label>
                <Select
                  id="schedule-library"
                  value={libraryId}
                  onChange={setLibraryId}
                  size="md"
                  variant="surface"
                  className="w-full"
                  triggerClassName="border-stone-700"
                  options={[
                    { value: '', label: 'All Libraries' },
                    ...libraries.map((lib) => ({ value: lib.id, label: lib.name })),
                  ]}
                />
              </div>

              {taskType === 'library_scan' && (
                <label className="flex cursor-pointer items-start gap-2.5 text-xs text-stone-300">
                  <input
                    id="schedule-force-scan"
                    name="forceScan"
                    type="checkbox"
                    checked={forceScan}
                    onChange={(e) => setForceScan(e.target.checked)}
                    className="mt-0.5 h-4 w-4 rounded border-stone-600 bg-stone-900 text-amber-500 focus:ring-amber-500"
                  />
                  <span>
                    <span className="font-medium text-stone-200">Force re-probe all files</span>
                    <span className="block text-stone-400">
                      Re-reads audio tags and metadata even for unchanged files (slower).
                    </span>
                  </span>
                </label>
              )}

              {(taskType === 'audible_series_check' || taskType === 'audible_authors_check') && (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <label
                      htmlFor="schedule-audible-region"
                      className="block text-xs text-stone-400"
                    >
                      Audible Region
                    </label>
                    <Select
                      id="schedule-audible-region"
                      value={region}
                      onChange={(v) => setRegion(v as AudibleRegion)}
                      size="md"
                      variant="surface"
                      className="w-full"
                      triggerClassName="border-stone-700"
                      options={AUDIBLE_REGIONS}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label htmlFor="schedule-skip-days" className="block text-xs text-stone-400">
                      {taskType === 'audible_authors_check'
                        ? 'Skip authors checked within (days)'
                        : 'Skip series checked within (days)'}
                    </label>
                    <input
                      id="schedule-skip-days"
                      name="skipCheckedWithinDays"
                      type="number"
                      inputMode="numeric"
                      min={0}
                      max={365}
                      value={skipCheckedWithinDaysInput}
                      onChange={(e) => setSkipCheckedWithinDaysInput(e.target.value)}
                      onBlur={() => setSkipCheckedWithinDaysInput(String(skipCheckedWithinDays))}
                      className="w-full rounded-xl border border-stone-700 bg-stone-900 px-3 py-2 text-sm text-stone-100 focus:border-amber-500 focus:outline-none"
                    />
                  </div>
                </div>
              )}

              {taskType === 'audible_series_and_ratings' && (
                <div className="space-y-3">
                  <div className="space-y-1.5">
                    <label
                      htmlFor="schedule-audible-region"
                      className="block text-xs text-stone-400"
                    >
                      Audible Region
                    </label>
                    <Select
                      id="schedule-audible-region"
                      value={region}
                      onChange={(v) => setRegion(v as AudibleRegion)}
                      size="md"
                      variant="surface"
                      className="w-full"
                      triggerClassName="border-stone-700"
                      options={AUDIBLE_REGIONS}
                    />
                  </div>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div className="space-y-1.5">
                      <label htmlFor="schedule-skip-days" className="block text-xs text-stone-400">
                        Skip series checked within (days)
                      </label>
                      <input
                        id="schedule-skip-days"
                        name="skipCheckedWithinDays"
                        type="number"
                        inputMode="numeric"
                        min={0}
                        max={365}
                        value={skipCheckedWithinDaysInput}
                        onChange={(e) => setSkipCheckedWithinDaysInput(e.target.value)}
                        onBlur={() => setSkipCheckedWithinDaysInput(String(skipCheckedWithinDays))}
                        className="w-full rounded-xl border border-stone-700 bg-stone-900 px-3 py-2 text-sm text-stone-100 focus:border-amber-500 focus:outline-none"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <label
                        htmlFor="schedule-skip-ratings-days"
                        className="block text-xs text-stone-400"
                      >
                        Skip books checked within (days)
                      </label>
                      <input
                        id="schedule-skip-ratings-days"
                        name="skipRatingsCheckedWithinDays"
                        type="number"
                        inputMode="numeric"
                        min={0}
                        max={365}
                        value={skipRatingsCheckedWithinDaysInput}
                        onChange={(e) => setSkipRatingsCheckedWithinDaysInput(e.target.value)}
                        onBlur={() =>
                          setSkipRatingsCheckedWithinDaysInput(String(skipRatingsCheckedWithinDays))
                        }
                        className="w-full rounded-xl border border-stone-700 bg-stone-900 px-3 py-2 text-sm text-stone-100 focus:border-amber-500 focus:outline-none"
                      />
                    </div>
                  </div>
                </div>
              )}

              {taskType === 'refresh_ratings' && (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <label
                      htmlFor="schedule-ratings-region"
                      className="block text-xs text-stone-400"
                    >
                      Audible Region
                    </label>
                    <Select
                      id="schedule-ratings-region"
                      value={region}
                      onChange={(v) => setRegion(v as AudibleRegion)}
                      size="md"
                      variant="surface"
                      className="w-full"
                      triggerClassName="border-stone-700"
                      options={AUDIBLE_REGIONS}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label
                      htmlFor="schedule-skip-ratings-days"
                      className="block text-xs text-stone-400"
                    >
                      Skip books checked within (days)
                    </label>
                    <input
                      id="schedule-skip-ratings-days"
                      name="skipRatingsCheckedWithinDays"
                      type="number"
                      inputMode="numeric"
                      min={0}
                      max={365}
                      value={skipRatingsCheckedWithinDaysInput}
                      onChange={(e) => setSkipRatingsCheckedWithinDaysInput(e.target.value)}
                      onBlur={() =>
                        setSkipRatingsCheckedWithinDaysInput(String(skipRatingsCheckedWithinDays))
                      }
                      className="w-full rounded-xl border border-stone-700 bg-stone-900 px-3 py-2 text-sm text-stone-100 focus:border-amber-500 focus:outline-none"
                    />
                  </div>
                </div>
              )}

              {taskType === 'loudness_analysis' && (
                <p className="text-xs text-stone-400">
                  Automatically analyzes only books that do not yet have loudness data.
                </p>
              )}
            </>
          )}
        </div>

        <div className="flex items-center justify-end gap-2.5 pt-1">
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            className="rounded-xl border border-stone-700 px-4 py-2 text-sm font-medium text-stone-300 hover:bg-stone-800 disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={saving || (preview !== null && !preview.valid) || isEditUnchanged}
            className="inline-flex items-center gap-2 rounded-xl bg-amber-500 px-4 py-2 text-sm font-semibold text-stone-950 hover:bg-amber-400 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {saving && <Loader2 className="h-4 w-4 animate-spin" />}
            {editingTask ? 'Save Changes' : 'Create Schedule'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
