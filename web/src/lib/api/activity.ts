import { ApiError } from './client';
import { typedRequest } from './typed-client';

export type ActivityCategory =
  | 'scan'
  | 'job'
  | 'convert'
  | 'book'
  | 'inbox'
  | 'transfer'
  | 'admin'
  | 'auth'
  | 'user'
  | 'sync'
  | 'playback';

export type ActivityStatus = 'completed' | 'failed' | 'cancelled' | 'info';

export interface ActivityLogEntry {
  id: string;
  category: ActivityCategory;
  action: string;
  status: ActivityStatus;
  summary: string;
  actorUserId: string | null;
  actorUsername: string | null;
  targetType: string | null;
  targetId: string | null;
  targetLabel: string | null;
  details: Record<string, unknown>;
  createdAt: string;
}

export interface AdminHistoryResponse {
  entries: ActivityLogEntry[];
  total: number;
  hasMore: boolean;
  categoryCounts: Record<string, number>;
  actors: Array<{ id: string; username: string }>;
}

export interface AdminHistoryQuery {
  category?: ActivityCategory;
  status?: ActivityStatus;
  userId?: string;
  q?: string;
  limit?: number;
  offset?: number;
  includeMeta?: boolean;
}

export interface ClientActivityPayload {
  kind: 'download' | 'upload';
  status: 'completed' | 'failed' | 'cancelled';
  title: string;
  bookId?: string | null;
  transferredBytes?: number;
  totalBytes?: number;
  bytesPerSec?: number;
  durationMs?: number;
  itemCount?: number;
  error?: string | null;
}

export type PlaybackActivityEventType =
  | 'play_started'
  | 'play_paused'
  | 'sleep_timer_set'
  | 'sleep_timer_cancelled'
  | 'sleep_timer_expired'
  | 'sleep_timer_shake_reset'
  | 'sleep_timer_warning';

export type PlaybackActivityPauseReason =
  | 'pause'
  | 'pause_noisy'
  | 'pause_audio_focus'
  | 'pause_media_button'
  | 'pause_sleep_timer'
  | 'pause_remote'
  | 'pause_keyboard';

export interface PlaybackEventPayload {
  event: PlaybackActivityEventType;
  bookId: string;
  bookTitle: string;
  trackId?: string | null;
  positionSec?: number;
  overallPositionSec?: number;
  chapterTitle?: string | null;
  sleepTimerLabel?: string | null;
  remainingSecBeforeReset?: number | null;
  pauseReason?: PlaybackActivityPauseReason | null;
  device?: 'web' | 'android';
  occurredAt?: string;
}

const PERMANENT_PLAYBACK_EVENT_STATUSES = new Set([400, 404, 410, 422]);

function isPermanentPlaybackEventError(err: unknown): boolean {
  return err instanceof ApiError && PERMANENT_PLAYBACK_EVENT_STATUSES.has(err.status);
}

const PENDING_PLAYBACK_EVENTS_KEY = 'ab_pending_playback_events';
const MAX_PENDING_PLAYBACK_EVENTS = 100;

function readPendingPlaybackEvents(): PlaybackEventPayload[] {
  if (typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(PENDING_PLAYBACK_EVENTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as PlaybackEventPayload[]) : [];
  } catch {
    return [];
  }
}

function writePendingPlaybackEvents(items: PlaybackEventPayload[]): void {
  if (typeof localStorage === 'undefined') return;
  try {
    if (items.length === 0) {
      localStorage.removeItem(PENDING_PLAYBACK_EVENTS_KEY);
    } else {
      localStorage.setItem(
        PENDING_PLAYBACK_EVENTS_KEY,
        JSON.stringify(items.slice(-MAX_PENDING_PLAYBACK_EVENTS))
      );
    }
  } catch {
    // ignore storage quota errors
  }
}

function enqueuePendingPlaybackEvent(payload: PlaybackEventPayload): void {
  const existing = readPendingPlaybackEvents();
  existing.push(payload);
  writePendingPlaybackEvents(existing);
}

export function clearPendingPlaybackEvents(): void {
  writePendingPlaybackEvents([]);
}

let flushingPlaybackEvents = false;

export async function flushPendingPlaybackEvents(): Promise<void> {
  if (flushingPlaybackEvents) return;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
  const pending = readPendingPlaybackEvents();
  if (pending.length === 0) return;

  flushingPlaybackEvents = true;
  try {
    const remaining: PlaybackEventPayload[] = [];
    for (let i = 0; i < pending.length; i++) {
      const item = pending[i]!;
      try {
        await typedRequest('post', '/api/activity/playback-event', { body: item });
      } catch (err) {
        if (isPermanentPlaybackEventError(err)) {
          // Drop malformed or unrecoverable client-side events so they do not poison the queue
          continue;
        }
        remaining.push(...pending.slice(i));
        break;
      }
    }
    writePendingPlaybackEvents(remaining);
  } finally {
    flushingPlaybackEvents = false;
  }
}

if (typeof window !== 'undefined') {
  window.addEventListener('online', () => {
    void flushPendingPlaybackEvents();
  });
}

export const activityApi = {
  getAdminHistory(params: AdminHistoryQuery = {}) {
    return typedRequest('get', '/api/admin/history', {
      query: {
        ...(params.category ? { category: params.category } : {}),
        ...(params.status ? { status: params.status } : {}),
        ...(params.userId ? { userId: params.userId } : {}),
        ...(params.q ? { q: params.q } : {}),
        ...(typeof params.limit === 'number' ? { limit: params.limit } : {}),
        ...(typeof params.offset === 'number' ? { offset: params.offset } : {}),
        ...(params.includeMeta === false ? { includeMeta: 'false' as const } : {}),
      },
    });
  },

  pruneAdminHistory(olderThanDays?: number) {
    return typedRequest(
      'delete',
      '/api/admin/history',
      typeof olderThanDays === 'number' && olderThanDays > 0
        ? { query: { olderThanDays } }
        : undefined
    );
  },

  /**
   * Best-effort client-side transfer event reporter (never throws, safe offline).
   */
  reportClientActivity(payload: ClientActivityPayload): void {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
    void typedRequest('post', '/api/activity/client-event', { body: payload }).catch(() => {
      // Ignore offline/network errors so client-side transfers are never disrupted
    });
  },

  /**
   * Best-effort playback session/sleep timer event reporter with offline queue.
   */
  reportPlaybackEvent(payload: PlaybackEventPayload): void {
    const stamped: PlaybackEventPayload = {
      ...payload,
      device: payload.device ?? 'web',
      occurredAt: payload.occurredAt ?? new Date().toISOString(),
    };
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      enqueuePendingPlaybackEvent(stamped);
      return;
    }
    void typedRequest('post', '/api/activity/playback-event', { body: stamped })
      .then(() => {
        void flushPendingPlaybackEvents();
      })
      .catch((err) => {
        if (isPermanentPlaybackEventError(err)) return;
        enqueuePendingPlaybackEvent(stamped);
      });
  },
};
