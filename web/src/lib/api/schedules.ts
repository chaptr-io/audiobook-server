import type { CreateScheduledTaskPayload, UpdateScheduledTaskPayload } from '../../types/api';
import { typedRequest } from './typed-client';

export const schedulesApi = {
  getSchedules() {
    return typedRequest('get', '/api/admin/schedules');
  },

  previewCron(cronExpression: string) {
    return typedRequest('post', '/api/admin/schedules/preview-cron', {
      body: { cronExpression },
    });
  },

  createSchedule(payload: CreateScheduledTaskPayload) {
    return typedRequest('post', '/api/admin/schedules', { body: payload });
  },

  updateSchedule(id: string, payload: UpdateScheduledTaskPayload) {
    return typedRequest('patch', '/api/admin/schedules/{id}', {
      params: { id },
      body: payload,
    });
  },

  deleteSchedule(id: string) {
    return typedRequest('delete', '/api/admin/schedules/{id}', { params: { id } });
  },

  runScheduleNow(id: string) {
    return typedRequest('post', '/api/admin/schedules/{id}/run', { params: { id } });
  },

  getScheduleRuns(id: string, limit = 20) {
    return typedRequest('get', '/api/admin/schedules/{id}/runs', {
      params: { id },
      query: { limit },
    });
  },
};
