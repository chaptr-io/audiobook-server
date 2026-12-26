import type { ApiRequestBody } from '../../lib/api/typed-client';
import type { components } from '../api.generated';

export type ScheduledTask = components['schemas']['ScheduledTask'];
export type ScheduledTaskRun = components['schemas']['ScheduledTaskRun'];
export type ScheduledTaskType = ScheduledTask['taskType'];
export type ScheduledTaskRunStatus = ScheduledTaskRun['status'];
export type ScheduleBuilderConfig = NonNullable<ScheduledTask['scheduleConfig']>;
export type SchedulePresetMode = ScheduleBuilderConfig['mode'];
export type ScheduledTaskOptions = ScheduledTask['options'];
export type CreateScheduledTaskPayload = ApiRequestBody<'/api/admin/schedules', 'post'>;
export type UpdateScheduledTaskPayload = ApiRequestBody<'/api/admin/schedules/{id}', 'patch'>;
