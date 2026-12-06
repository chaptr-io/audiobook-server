import type {
  AndroidApkInfo,
  BatchJob,
  EmbedJob,
  PlayerPreferences,
  Progress,
  ScanBooksEvent,
  ScanProgress,
  ScanRun,
} from '../types/api';
import { ensureFreshSessionDetailed } from './api';

export const SERVER_RECONNECTED_EVENT = 'audiobook:server-reconnected';
export const ACTIVITY_LOGGED_EVENT = 'audiobook:activity-logged';
export const SCHEDULED_TASK_UPDATED_EVENT = 'audiobook:scheduled-task-updated';

export interface ProgressPushEvent {
  originSessionId: string;
  progress: Progress;
}

export interface BookmarksUpdatedPushEvent {
  originSessionId: string;
  bookId: string;
}

export interface PreferencesUpdatedPushEvent {
  originSessionId: string;
  preferences: PlayerPreferences;
}

export interface LibraryUpdatedPushEvent {
  reason:
    | 'scan'
    | 'prune'
    | 'book_updated'
    | 'cover_updated'
    | 'entity_updated'
    | 'libraries_changed';
  bookId: string | null;
  libraryId?: string | null;
  timestamp: string;
}

export interface ServerEventHandlers {
  onProgress?: (event: ProgressPushEvent) => void;
  onBookmarksUpdated?: (event: BookmarksUpdatedPushEvent) => void;
  onPreferencesUpdated?: (event: PreferencesUpdatedPushEvent) => void;
  onLibraryUpdated?: (event: LibraryUpdatedPushEvent) => void;
  onScanStatus?: (run: ScanRun) => void;
  onScanProgress?: (progress: ScanProgress) => void;
  onScanBooks?: (event: ScanBooksEvent) => void;
  onEmbedProgress?: (job: EmbedJob) => void;
  onBatchProgress?: (job: BatchJob) => void;
  onAndroidApkUpdated?: (info: AndroidApkInfo) => void;
  onUserUpdated?: (payload: { isActive: boolean }) => void;
  onReconnect?: () => void;
  onConnectionChange?: (connected: boolean) => void;
}

/**
 * Visibility-aware SSE client:
 * - Connects ONLY while the tab is visible in the foreground (zero background battery drain).
 * - Immediately closes on tab hide, and runs ensureFreshSession() + onReconnect() delta catch-up
 *   when returning to the foreground or recovering from a dropped connection.
 */
export function subscribeServerEvents(handlers: ServerEventHandlers): () => void {
  let disposed = false;
  let source: EventSource | null = null;
  let reconnectTimer: number | null = null;
  let backoffMs = 2000;
  let hasConnectedOnce = false;
  let hadFailedAttempt = typeof navigator !== 'undefined' && navigator.onLine === false;

  const clearReconnect = () => {
    if (reconnectTimer !== null) {
      window.clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
  };

  const closeSource = () => {
    clearReconnect();
    if (source) {
      source.close();
      source = null;
    }
    handlers.onConnectionChange?.(false);
  };

  const scheduleReconnect = () => {
    hadFailedAttempt = true;
    if (disposed || document.visibilityState !== 'visible') return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
    clearReconnect();
    const waitMs = backoffMs;
    backoffMs = Math.min(30_000, backoffMs * 2);
    reconnectTimer = window.setTimeout(() => {
      void connect(true);
    }, waitMs);
  };

  const connect = async (isResumeOrRetry: boolean) => {
    if (disposed || document.visibilityState !== 'visible') return;

    closeSource();

    // Refresh HttpOnly access cookie if near expiry before opening SSE
    const sessionStatus = await ensureFreshSessionDetailed();
    if (disposed || document.visibilityState !== 'visible') return;
    if (sessionStatus === 'unauthorized') return;
    if (sessionStatus === 'transient_error') {
      scheduleReconnect();
      return;
    }

    const es = new EventSource('/api/events', { withCredentials: true });
    source = es;

    es.addEventListener('connected', () => {
      if (disposed) return;
      const wasReconnect = (hasConnectedOnce && isResumeOrRetry) || hadFailedAttempt;
      backoffMs = 2000;
      hasConnectedOnce = true;
      hadFailedAttempt = false;
      handlers.onConnectionChange?.(true);
      if (wasReconnect) {
        handlers.onReconnect?.();
        window.dispatchEvent(new CustomEvent(SERVER_RECONNECTED_EVENT));
      }
    });

    es.addEventListener('activity_logged', () => {
      if (disposed) return;
      window.dispatchEvent(new CustomEvent(ACTIVITY_LOGGED_EVENT));
    });

    es.addEventListener('progress', (ev) => {
      try {
        const payload = JSON.parse((ev as MessageEvent<string>).data) as ProgressPushEvent;
        handlers.onProgress?.(payload);
      } catch {
        // ignore malformed payload
      }
    });

    es.addEventListener('bookmarks_updated', (ev) => {
      try {
        const payload = JSON.parse(
          (ev as MessageEvent<string>).data
        ) as BookmarksUpdatedPushEvent;
        handlers.onBookmarksUpdated?.(payload);
      } catch {
        // ignore malformed payload
      }
    });

    es.addEventListener('preferences_updated', (ev) => {
      try {
        const payload = JSON.parse(
          (ev as MessageEvent<string>).data
        ) as PreferencesUpdatedPushEvent;
        handlers.onPreferencesUpdated?.(payload);
      } catch {
        // ignore malformed payload
      }
    });

    es.addEventListener('library_updated', (ev) => {
      try {
        const payload = JSON.parse((ev as MessageEvent<string>).data) as LibraryUpdatedPushEvent;
        handlers.onLibraryUpdated?.(payload);
      } catch {
        // ignore
      }
    });

    es.addEventListener('scan_status', (ev) => {
      try {
        const payload = JSON.parse((ev as MessageEvent<string>).data) as ScanRun;
        handlers.onScanStatus?.(payload);
      } catch {
        // ignore
      }
    });

    es.addEventListener('scan_progress', (ev) => {
      try {
        const payload = JSON.parse((ev as MessageEvent<string>).data) as ScanProgress;
        handlers.onScanProgress?.(payload);
      } catch {
        // ignore
      }
    });

    es.addEventListener('scan_books', (ev) => {
      try {
        const payload = JSON.parse((ev as MessageEvent<string>).data) as ScanBooksEvent;
        handlers.onScanBooks?.(payload);
      } catch {
        // ignore
      }
    });

    es.addEventListener('embed_progress', (ev) => {
      try {
        const payload = JSON.parse((ev as MessageEvent<string>).data) as EmbedJob;
        handlers.onEmbedProgress?.(payload);
      } catch {
        // ignore
      }
    });

    es.addEventListener('batch_progress', (ev) => {
      try {
        const payload = JSON.parse((ev as MessageEvent<string>).data) as BatchJob;
        handlers.onBatchProgress?.(payload);
      } catch {
        // ignore
      }
    });

    es.addEventListener('android_apk_updated', (ev) => {
      try {
        const payload = JSON.parse((ev as MessageEvent<string>).data) as AndroidApkInfo;
        handlers.onAndroidApkUpdated?.(payload);
      } catch {
        // ignore
      }
    });

    es.addEventListener('user_updated', (ev) => {
      try {
        const payload = JSON.parse((ev as MessageEvent<string>).data) as { isActive: boolean };
        handlers.onUserUpdated?.(payload);
      } catch {
        // ignore
      }
    });

    es.addEventListener('scheduled_task_updated', (ev) => {
      try {
        const payload = JSON.parse((ev as MessageEvent<string>).data) as {
          taskId: string;
          timestamp: string;
        };
        window.dispatchEvent(new CustomEvent(SCHEDULED_TASK_UPDATED_EVENT, { detail: payload }));
      } catch {
        // ignore
      }
    });

    es.onerror = () => {
      if (disposed) return;
      closeSource();
      scheduleReconnect();
    };
  };

  const onVisibilityChange = () => {
    if (disposed) return;
    if (document.visibilityState === 'hidden') {
      closeSource();
    } else if (document.visibilityState === 'visible') {
      backoffMs = 2000;
      void connect(true);
    }
  };

  const onOnline = () => {
    if (disposed || document.visibilityState !== 'visible') return;
    backoffMs = 2000;
    void connect(true);
  };

  const onOffline = () => {
    if (disposed) return;
    closeSource();
  };

  document.addEventListener('visibilitychange', onVisibilityChange);
  window.addEventListener('online', onOnline);
  window.addEventListener('offline', onOffline);

  if (document.visibilityState === 'visible') {
    void connect(false);
  }

  return () => {
    disposed = true;
    document.removeEventListener('visibilitychange', onVisibilityChange);
    window.removeEventListener('online', onOnline);
    window.removeEventListener('offline', onOffline);
    closeSource();
  };
}
