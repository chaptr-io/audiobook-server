import type {
  CreateScheduledTaskPayload,
  ScheduledTask,
  ScheduledTaskRun,
  UpdateScheduledTaskPayload,
} from '../../types/api';
import { apiRequest } from './client';

export const schedulesApi = {
  getSchedules() {
    return apiRequest<{ tasks: ScheduledTask[] }>('/api/admin/schedules');
  },

  previewCron(cronExpression: string) {
    return apiRequest<{ valid: boolean; error: string | null; nextRunAt: string | null }>(
      '/api/admin/schedules/preview-cron',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ cronExpression }),
      }
    );
  },

  createSchedule(payload: CreateScheduledTaskPayload) {
    return apiRequest<{ task: ScheduledTask }>('/api/admin/schedules', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
  },

  updateSchedule(id: string, payload: UpdateScheduledTaskPayload) {
    return apiRequest<{ task: ScheduledTask }>(`/api/admin/schedules/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
  },

  deleteSchedule(id: string) {
    return apiRequest<{ deleted: boolean }>(`/api/admin/schedules/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  },

  runScheduleNow(id: string) {
    return apiRequest<{ started: boolean; run: ScheduledTaskRun }>(
      `/api/admin/schedules/${encodeURIComponent(id)}/run`,
      {
        method: 'POST',
      }
    );
  },

  getScheduleRuns(id: string, limit = 20) {
    return apiRequest<{ runs: ScheduledTaskRun[] }>(
      `/api/admin/schedules/${encodeURIComponent(id)}/runs?limit=${limit}`
    );
  },
};
