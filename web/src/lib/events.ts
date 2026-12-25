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
import { ensureFreshSessionDetailed } from './api/client';

export const SERVER_RECONNECTED_EVENT = 'audiobook:server-reconnected';
export const ACTIVITY_LOGGED_EVENT = 'audiobook:activity-logged';
export const SCHEDULED_TASK_UPDATED_EVENT = 'audiobook:scheduled-task-updated';
export const SERVER_EVENTS_RECONNECT_EVENT = 'audiobook:server-events-reconnect';

const DEFAULT_HEARTBEAT_TIMEOUT_MS = 35_000;
const DEFAULT_CONNECT_TIMEOUT_MS = 15_000;
const DEFAULT_INITIAL_BACKOFF_MS = 2_000;
const DEFAULT_MAX_BACKOFF_MS = 30_000;
const DEFAULT_HIDDEN_CLOSE_GRACE_MS = 15_000;
const STALE_COOKIE_REFRESH_MAX_AGE_MS = 10_000;

export function requestServerEventsReconnect(): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent(SERVER_EVENTS_RECONNECT_EVENT));
}

export interface SubscribeServerEventsOptions {
  heartbeatTimeoutMs?: number;
  connectTimeoutMs?: number;
  initialBackoffMs?: number;
  maxBackoffMs?: number;
  hiddenCloseGraceMs?: number;
  ensureFreshSession?: (maxAgeMs?: number) => Promise<'ok' | 'unauthorized' | 'transient_error'>;
  eventSourceFactory?: (url: string, init: EventSourceInit) => EventSource;
  /** Optional random source in [0, 1) for deterministic jitter tests; defaults to Math.random. */
  random?: () => number;
}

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

export interface BatchJobsDismissedPushEvent {
  originSessionId: string;
  jobIds: string[];
}

export interface ServerReconnectInfo {
  /** True when the server kept the same bootId and the drop lasted < 30s (e.g. reverse-proxy idle timeout). */
  briefSameBoot: boolean;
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
  onBatchJobsDismissed?: (event: BatchJobsDismissedPushEvent) => void;
  onAndroidApkUpdated?: (info: AndroidApkInfo) => void;
  onUserUpdated?: (payload: { isActive: boolean }) => void;
  onReconnect?: (info?: ServerReconnectInfo) => void;
  onConnectionChange?: (connected: boolean) => void;
}

/**
 * Visibility-aware SSE client:
 * - Connects ONLY while the tab is visible in the foreground (zero background battery drain).
 * - Immediately closes on tab hide, and runs ensureFreshSession() + onReconnect() delta catch-up
 *   when returning to the foreground or recovering from a dropped connection.
 */
export function subscribeServerEvents(
  handlers: ServerEventHandlers,
  options?: SubscribeServerEventsOptions
): () => void {
  const heartbeatTimeoutMs = options?.heartbeatTimeoutMs ?? DEFAULT_HEARTBEAT_TIMEOUT_MS;
  const connectTimeoutMs = options?.connectTimeoutMs ?? DEFAULT_CONNECT_TIMEOUT_MS;
  const initialBackoffMs = options?.initialBackoffMs ?? DEFAULT_INITIAL_BACKOFF_MS;
  const maxBackoffMs = options?.maxBackoffMs ?? DEFAULT_MAX_BACKOFF_MS;
  const hiddenCloseGraceMs = options?.hiddenCloseGraceMs ?? DEFAULT_HIDDEN_CLOSE_GRACE_MS;
  const ensureFresh = options?.ensureFreshSession ?? ensureFreshSessionDetailed;
  const createEventSource =
    options?.eventSourceFactory ?? ((url, init) => new EventSource(url, init));
  const random = options?.random ?? Math.random;

  let disposed = false;
  let source: EventSource | null = null;
  let reconnectTimer: number | null = null;
  let watchdogTimer: number | null = null;
  let hiddenCloseTimer: number | null = null;
  let connectSeq = 0;
  let connectedThisAttempt = false;
  let forceRefreshNextConnect = false;
  let lastTransientRefreshAt = 0;
  let lastBootId: string | null = null;
  let lastDisconnectedAtMs: number | null = null;
  let backoffMs = initialBackoffMs;
  let hasConnectedOnce = false;
  let hadFailedAttempt = typeof navigator !== 'undefined' && navigator.onLine === false;
  const BRIEF_RECONNECT_WINDOW_MS = 30_000;
  const TRANSIENT_REFRESH_COOLDOWN_MS = 30_000;

  const withJitter = (baseMs: number): number =>
    Math.max(1, Math.round(baseMs * (0.5 + random() * 0.5)));

  const clearReconnect = () => {
    if (reconnectTimer !== null) {
      window.clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
  };

  const clearWatchdog = () => {
    if (watchdogTimer !== null) {
      window.clearTimeout(watchdogTimer);
      watchdogTimer = null;
    }
  };

  const clearHiddenClose = () => {
    if (hiddenCloseTimer !== null) {
      window.clearTimeout(hiddenCloseTimer);
      hiddenCloseTimer = null;
    }
  };

  const closeSource = () => {
    clearReconnect();
    clearWatchdog();
    if (connectedThisAttempt) {
      lastDisconnectedAtMs = Date.now();
    }
    connectedThisAttempt = false;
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
    const waitMs = withJitter(backoffMs);
    backoffMs = Math.min(maxBackoffMs, backoffMs * 2);
    reconnectTimer = window.setTimeout(() => {
      void connect(true);
    }, waitMs);
  };

  const armWatchdog = (es: EventSource, timeoutMs: number) => {
    clearWatchdog();
    watchdogTimer = window.setTimeout(() => {
      watchdogTimer = null;
      if (disposed || document.visibilityState !== 'visible' || source !== es) return;
      const wasOpen = connectedThisAttempt;
      hadFailedAttempt = true;
      if (!wasOpen) {
        forceRefreshNextConnect = true;
      }
      closeSource();
      if (wasOpen) {
        backoffMs = initialBackoffMs;
        // Spread reconnects across tabs/devices with jitter instead of 0ms thundering herd
        clearReconnect();
        reconnectTimer = window.setTimeout(
          () => {
            void connect(true);
          },
          withJitter(Math.min(initialBackoffMs, 1500))
        );
      } else {
        scheduleReconnect();
      }
    }, timeoutMs);
  };

  const markAlive = (es: EventSource): boolean => {
    if (disposed || source !== es) return false;
    armWatchdog(es, heartbeatTimeoutMs);
    return true;
  };

  const connect = async (isResumeOrRetry: boolean) => {
    if (disposed || document.visibilityState !== 'visible') return;

    const seq = ++connectSeq;
    closeSource();

    // Refresh HttpOnly access cookie if near expiry, backing off after transient 5xx/network
    // failures so reconnect retries don't exhaust /api/auth/refresh's IP rate limit.
    const canForceRefresh =
      forceRefreshNextConnect &&
      Date.now() - lastTransientRefreshAt >= TRANSIENT_REFRESH_COOLDOWN_MS;
    const maxAgeMs = canForceRefresh ? STALE_COOKIE_REFRESH_MAX_AGE_MS : undefined;
    forceRefreshNextConnect = false;
    const sessionStatus = await ensureFresh(maxAgeMs);
    if (disposed || seq !== connectSeq || document.visibilityState !== 'visible') return;
    if (sessionStatus === 'unauthorized') return;
    if (sessionStatus === 'transient_error') {
      lastTransientRefreshAt = Date.now();
      scheduleReconnect();
      return;
    }

    const es = createEventSource('/api/events', { withCredentials: true });
    source = es;
    connectedThisAttempt = false;
    armWatchdog(es, connectTimeoutMs);

    es.addEventListener('connected', (ev) => {
      if (!markAlive(es)) return;
      let nextBootId: string | null = null;
      try {
        const raw = (ev as MessageEvent<string>).data;
        if (typeof raw === 'string' && raw) {
          const parsed = JSON.parse(raw) as { bootId?: unknown };
          if (typeof parsed.bootId === 'string' && parsed.bootId) {
            nextBootId = parsed.bootId;
          }
        }
      } catch {
        // ignore older/unparsed payloads
      }
      const briefSameBoot = Boolean(
        hasConnectedOnce &&
        nextBootId &&
        lastBootId &&
        nextBootId === lastBootId &&
        lastDisconnectedAtMs !== null &&
        Date.now() - lastDisconnectedAtMs < BRIEF_RECONNECT_WINDOW_MS
      );
      if (nextBootId) {
        lastBootId = nextBootId;
      }
      lastDisconnectedAtMs = null;
      connectedThisAttempt = true;
      forceRefreshNextConnect = false;
      const wasReconnect = (hasConnectedOnce && isResumeOrRetry) || hadFailedAttempt;
      backoffMs = initialBackoffMs;
      hasConnectedOnce = true;
      hadFailedAttempt = false;
      handlers.onConnectionChange?.(true);
      if (wasReconnect) {
        handlers.onReconnect?.({ briefSameBoot });
        window.dispatchEvent(
          new CustomEvent(SERVER_RECONNECTED_EVENT, { detail: { briefSameBoot } })
        );
      }
    });

    es.addEventListener('ping', () => {
      markAlive(es);
    });

    es.addEventListener('activity_logged', () => {
      if (!markAlive(es)) return;
      window.dispatchEvent(new CustomEvent(ACTIVITY_LOGGED_EVENT));
    });

    es.addEventListener('progress', (ev) => {
      if (!markAlive(es)) return;
      try {
        const payload = JSON.parse((ev as MessageEvent<string>).data) as ProgressPushEvent;
        handlers.onProgress?.(payload);
      } catch {
        // ignore malformed payload
      }
    });

    es.addEventListener('bookmarks_updated', (ev) => {
      if (!markAlive(es)) return;
      try {
        const payload = JSON.parse((ev as MessageEvent<string>).data) as BookmarksUpdatedPushEvent;
        handlers.onBookmarksUpdated?.(payload);
      } catch {
        // ignore malformed payload
      }
    });

    es.addEventListener('preferences_updated', (ev) => {
      if (!markAlive(es)) return;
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
      if (!markAlive(es)) return;
      try {
        const payload = JSON.parse((ev as MessageEvent<string>).data) as LibraryUpdatedPushEvent;
        handlers.onLibraryUpdated?.(payload);
      } catch {
        // ignore
      }
    });

    es.addEventListener('scan_status', (ev) => {
      if (!markAlive(es)) return;
      try {
        const payload = JSON.parse((ev as MessageEvent<string>).data) as ScanRun;
        handlers.onScanStatus?.(payload);
      } catch {
        // ignore
      }
    });

    es.addEventListener('scan_progress', (ev) => {
      if (!markAlive(es)) return;
      try {
        const payload = JSON.parse((ev as MessageEvent<string>).data) as ScanProgress;
        handlers.onScanProgress?.(payload);
      } catch {
        // ignore
      }
    });

    es.addEventListener('scan_books', (ev) => {
      if (!markAlive(es)) return;
      try {
        const payload = JSON.parse((ev as MessageEvent<string>).data) as ScanBooksEvent;
        handlers.onScanBooks?.(payload);
      } catch {
        // ignore
      }
    });

    es.addEventListener('embed_progress', (ev) => {
      if (!markAlive(es)) return;
      try {
        const payload = JSON.parse((ev as MessageEvent<string>).data) as EmbedJob;
        handlers.onEmbedProgress?.(payload);
      } catch {
        // ignore
      }
    });

    es.addEventListener('batch_progress', (ev) => {
      if (!markAlive(es)) return;
      try {
        const payload = JSON.parse((ev as MessageEvent<string>).data) as BatchJob;
        handlers.onBatchProgress?.(payload);
      } catch {
        // ignore
      }
    });

    es.addEventListener('batch_jobs_dismissed', (ev) => {
      if (!markAlive(es)) return;
      try {
        const payload = JSON.parse(
          (ev as MessageEvent<string>).data
        ) as BatchJobsDismissedPushEvent;
        handlers.onBatchJobsDismissed?.(payload);
      } catch {
        // ignore
      }
    });

    es.addEventListener('android_apk_updated', (ev) => {
      if (!markAlive(es)) return;
      try {
        const payload = JSON.parse((ev as MessageEvent<string>).data) as AndroidApkInfo;
        handlers.onAndroidApkUpdated?.(payload);
      } catch {
        // ignore
      }
    });

    es.addEventListener('user_updated', (ev) => {
      if (!markAlive(es)) return;
      try {
        const payload = JSON.parse((ev as MessageEvent<string>).data) as { isActive: boolean };
        handlers.onUserUpdated?.(payload);
      } catch {
        // ignore
      }
    });

    es.addEventListener('scheduled_task_updated', (ev) => {
      if (!markAlive(es)) return;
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
      if (disposed || source !== es) return;
      if (!connectedThisAttempt) {
        forceRefreshNextConnect = true;
      }
      closeSource();
      scheduleReconnect();
    };
  };

  const onVisibilityChange = () => {
    if (disposed) return;
    if (document.visibilityState === 'hidden') {
      if (hiddenCloseGraceMs <= 0) {
        clearHiddenClose();
        connectSeq++;
        closeSource();
      } else if (hiddenCloseTimer === null) {
        hiddenCloseTimer = window.setTimeout(() => {
          hiddenCloseTimer = null;
          if (disposed || document.visibilityState !== 'hidden') return;
          connectSeq++;
          closeSource();
        }, hiddenCloseGraceMs);
      }
    } else if (document.visibilityState === 'visible') {
      clearHiddenClose();
      if (source && connectedThisAttempt) {
        // Brief tab switch returned within grace period while stream stayed healthy;
        // avoid tearing down SSE or firing a full cache-wipe reconnect storm.
        return;
      }
      backoffMs = initialBackoffMs;
      void connect(true);
    }
  };

  const onOnline = () => {
    if (disposed || document.visibilityState !== 'visible') return;
    clearHiddenClose();
    backoffMs = initialBackoffMs;
    void connect(true);
  };

  const onOffline = () => {
    if (disposed) return;
    clearHiddenClose();
    connectSeq++;
    closeSource();
  };

  const onReconnectRequested = () => {
    if (disposed || document.visibilityState !== 'visible') return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
    if (source !== null) return;
    backoffMs = initialBackoffMs;
    clearReconnect();
    void connect(true);
  };

  document.addEventListener('visibilitychange', onVisibilityChange);
  window.addEventListener('online', onOnline);
  window.addEventListener('offline', onOffline);
  window.addEventListener(SERVER_EVENTS_RECONNECT_EVENT, onReconnectRequested);

  if (document.visibilityState === 'visible') {
    void connect(false);
  }

  return () => {
    disposed = true;
    connectSeq++;
    clearHiddenClose();
    document.removeEventListener('visibilitychange', onVisibilityChange);
    window.removeEventListener('online', onOnline);
    window.removeEventListener('offline', onOffline);
    window.removeEventListener(SERVER_EVENTS_RECONNECT_EVENT, onReconnectRequested);
    closeSource();
  };
}
