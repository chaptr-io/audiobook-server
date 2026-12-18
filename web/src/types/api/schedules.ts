import type { AudibleRegion } from './jobs-and-stats';

export type ScheduledTaskType =
  | 'library_scan'
  | 'audible_series_check'
  | 'audible_authors_check'
  | 'audible_series_and_ratings'
  | 'loudness_analysis'
  | 'refresh_ratings'
  | 'recycle_bin_purge'
  | 'database_backup';

export type ScheduledTaskRunStatus = 'running' | 'completed' | 'failed' | 'skipped';
export type ScheduledTaskTrigger = 'scheduled' | 'manual';
export type SchedulePresetMode = 'interval' | 'daily' | 'weekly' | 'cron';

export interface ScheduleBuilderConfig {
  mode: SchedulePresetMode;
  intervalHours?: number;
  hour?: number;
  minute?: number;
  daysOfWeek?: number[];
}

export interface ScheduledTaskOptions {
  libraryId?: string | null;
  force?: boolean;
  onlyMissing?: boolean;
  region?: AudibleRegion;
  skipCheckedWithinDays?: number;
  skipRatingsCheckedWithinDays?: number;
  includeCovers?: boolean;
  keepCount?: number;
}

export interface ScheduledTask {
  id: string;
  name: string;
  taskType: ScheduledTaskType;
  enabled: boolean;
  cronExpression: string;
  scheduleConfig: ScheduleBuilderConfig | null;
  scheduleDescription: string;
  options: ScheduledTaskOptions;
  isRunning: boolean;
  lastRunAt: string | null;
  lastStatus: ScheduledTaskRunStatus | null;
  lastSummary: string | null;
  nextRunAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ScheduledTaskRun {
  id: string;
  taskId: string;
  trigger: ScheduledTaskTrigger;
  status: ScheduledTaskRunStatus;
  summary: string | null;
  error: string | null;
  startedAt: string;
  finishedAt: string | null;
}

export interface CreateScheduledTaskPayload {
  name: string;
  taskType: ScheduledTaskType;
  enabled?: boolean;
  cronExpression?: string;
  scheduleConfig?: ScheduleBuilderConfig | null;
  options?: ScheduledTaskOptions;
}

export interface UpdateScheduledTaskPayload {
  name?: string;
  enabled?: boolean;
  cronExpression?: string;
  scheduleConfig?: ScheduleBuilderConfig | null;
  options?: ScheduledTaskOptions;
}
