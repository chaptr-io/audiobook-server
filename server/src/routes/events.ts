import { randomUUID } from 'node:crypto';
import { createRoute, OpenAPIHono, z } from '@hono/zod-openapi';
import { and, eq, isNull } from 'drizzle-orm';
import { streamSSE } from 'hono/streaming';
import { sessions, users } from '../db/schema';
import {
  canAccessLibrary,
  loadUserAllowedLibraryIds,
  resolveEffectivePermissions,
} from '../lib/permissions';
import { createAuthMiddleware } from '../middleware/auth';
import { MAX_LIVE_BATCH_RESULTS, type ServerEvent } from '../services/events';
import type { AppDependencies, AuthContext, HonoEnv } from '../types';
import { ErrorSchema } from './schemas';

const HEARTBEAT_MS = 15_000;
const MAX_SSE_CONNECTIONS_PER_USER = 20;
const MAX_SSE_CONNECTIONS_GLOBAL = 200;
export const SERVER_BOOT_ID = randomUUID();

const eventsRoute = createRoute({
  method: 'get',
  path: '/events',
  tags: ['Progress & Sync'],
  summary: 'Server-Sent Events (SSE) stream for live progress and library updates',
  description:
    'Authenticated live push stream (supports HttpOnly cookie or Bearer token). Emits user-scoped "progress" events, broadcast "library_updated" events, and admin-only "scan_status" events.',
  security: [{ BearerAuth: [] }],
  responses: {
    200: {
      description: 'text/event-stream SSE stream',
      content: {
        'text/event-stream': {
          schema: z.string(),
        },
      },
    },
    401: {
      description: 'Unauthorized',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    503: {
      description: 'Server is shutting down',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const serializedEventCache = new WeakMap<ServerEvent, Map<string, string>>();

function serializeEventOnce(event: ServerEvent, variant: string, value: unknown): string {
  let byVariant = serializedEventCache.get(event);
  if (!byVariant) {
    byVariant = new Map();
    serializedEventCache.set(event, byVariant);
  }
  let json = byVariant.get(variant);
  if (json === undefined) {
    json = JSON.stringify(value);
    byVariant.set(variant, json);
  }
  return json;
}

export function createEventRoutes(deps: AppDependencies, options?: { heartbeatMs?: number }) {
  const heartbeatMs = Math.max(10, options?.heartbeatMs ?? HEARTBEAT_MS);
  const router = new OpenAPIHono<HonoEnv>();
  const requireAuth = createAuthMiddleware(deps);
  const activeConnectionsByUser = new Map<string, number>();
  let totalActiveConnections = 0;

  router.use('/events', requireAuth);
  router.use('/events', async (c, next) => {
    if (deps.isShuttingDown?.()) {
      c.header('Retry-After', '2');
      return c.json({ error: 'Server is restarting' }, 503);
    }
    await next();
  });

  router.openapi(eventsRoute, (c) => {
    const initialAuth = c.get('auth');
    const currentCount = activeConnectionsByUser.get(initialAuth.userId) ?? 0;
    if (currentCount >= MAX_SSE_CONNECTIONS_PER_USER) {
      return c.json({ error: 'Too many concurrent event streams' }, 429 as never);
    }
    if (totalActiveConnections >= MAX_SSE_CONNECTIONS_GLOBAL) {
      c.header('Retry-After', '5');
      return c.json({ error: 'Server event stream capacity reached' }, 503);
    }
    activeConnectionsByUser.set(initialAuth.userId, currentCount + 1);
    totalActiveConnections++;
    let currentAuth: AuthContext = {
      ...initialAuth,
      permissions: {
        ...initialAuth.permissions,
        allowedLibraryIds: initialAuth.permissions.allowedLibraryIds
          ? [...initialAuth.permissions.allowedLibraryIds]
          : null,
      },
    };

    c.header('Cache-Control', 'no-cache, no-transform');
    c.header('X-Accel-Buffering', 'no');

    return streamSSE(c, async (stream) => {
      let closed = false;
      let eventSeq = 0;
      let heartbeat: ReturnType<typeof setInterval> | null = null;
      let resolveStream: (() => void) | null = null;
      let unsubscribe: (() => void) | null = null;

      const closeStream = () => {
        if (closed) return;
        closed = true;
        const remaining = (activeConnectionsByUser.get(initialAuth.userId) ?? 1) - 1;
        if (remaining <= 0) {
          activeConnectionsByUser.delete(initialAuth.userId);
        } else {
          activeConnectionsByUser.set(initialAuth.userId, remaining);
        }
        totalActiveConnections = Math.max(0, totalActiveConnections - 1);
        if (heartbeat !== null) {
          clearInterval(heartbeat);
          heartbeat = null;
        }
        if (unsubscribe) {
          const unsub = unsubscribe;
          unsubscribe = null;
          unsub();
        }
        resolveStream?.();
      };

      const isStreamDead = () => closed || stream.aborted || stream.closed;

      // Register abort listener before any async write so early disconnects cannot leak slots.
      stream.onAbort(() => {
        closeStream();
      });

      try {
        if (isStreamDead()) {
          closeStream();
          return;
        }

        await stream.writeSSE({
          id: String(++eventSeq),
          event: 'connected',
          data: JSON.stringify({
            sessionId: currentAuth.sessionId,
            serverTime: new Date().toISOString(),
            bootId: SERVER_BOOT_ID,
          }),
        });

        // Immediately hydrate any in-progress library scans for late-joining / refreshed tabs
        for (const activeProgress of deps.scanner.getActiveScanProgress()) {
          if (isStreamDead()) break;
          if (
            activeProgress.libraryId &&
            !canAccessLibrary(currentAuth, activeProgress.libraryId)
          ) {
            continue;
          }
          const safeProgress =
            currentAuth.role === 'admin' ? activeProgress : { ...activeProgress, error: null };
          await stream.writeSSE({
            id: String(++eventSeq),
            event: 'scan_progress',
            data: JSON.stringify(safeProgress),
          });
        }

        // Immediately hydrate any in-progress metadata embed and batch jobs
        if (currentAuth.role === 'admin') {
          for (const activeEmbed of deps.embedder.getActiveJobs()) {
            if (isStreamDead()) break;
            await stream.writeSSE({
              id: String(++eventSeq),
              event: 'embed_progress',
              data: JSON.stringify(activeEmbed),
            });
          }
        }
        for (const activeBatch of deps.batchJobs.getActiveJobs({
          maxResults: MAX_LIVE_BATCH_RESULTS,
        })) {
          if (isStreamDead()) break;
          const canSeeBatch = activeBatch.ownerUserId
            ? activeBatch.ownerUserId === currentAuth.userId
            : currentAuth.role === 'admin';
          if (!canSeeBatch) continue;
          const hydratedBatch =
            activeBatch.results.length > MAX_LIVE_BATCH_RESULTS
              ? { ...activeBatch, results: activeBatch.results.slice(-MAX_LIVE_BATCH_RESULTS) }
              : activeBatch;
          await stream.writeSSE({
            id: String(++eventSeq),
            event: 'batch_progress',
            data: JSON.stringify(hydratedBatch),
          });
        }

        if (isStreamDead()) {
          closeStream();
          return;
        }

        unsubscribe = deps.events.subscribe((event: ServerEvent) => {
          if (closed) return;

          if (event.type === 'shutdown') {
            closeStream();
            return;
          }

          if (event.type === 'progress') {
            if (event.userId !== currentAuth.userId) return;
            void stream
              .writeSSE({
                id: String(++eventSeq),
                event: 'progress',
                data: JSON.stringify({
                  originSessionId: event.originSessionId,
                  progress: event.progress,
                }),
              })
              .catch(() => {
                closeStream();
              });
          } else if (event.type === 'reading_progress') {
            if (event.userId !== currentAuth.userId) return;
            void stream
              .writeSSE({
                id: String(++eventSeq),
                event: 'reading_progress',
                data: JSON.stringify({
                  originSessionId: event.originSessionId,
                  readingProgress: event.readingProgress,
                }),
              })
              .catch(() => {
                closeStream();
              });
          } else if (event.type === 'bookmarks_updated') {
            if (event.userId !== currentAuth.userId) return;
            void stream
              .writeSSE({
                id: String(++eventSeq),
                event: 'bookmarks_updated',
                data: JSON.stringify({
                  originSessionId: event.originSessionId,
                  bookId: event.bookId,
                }),
              })
              .catch(() => {
                closeStream();
              });
          } else if (event.type === 'preferences_updated') {
            if (event.userId !== currentAuth.userId) return;
            void stream
              .writeSSE({
                id: String(++eventSeq),
                event: 'preferences_updated',
                data: JSON.stringify({
                  originSessionId: event.originSessionId,
                  preferences: event.preferences,
                }),
              })
              .catch(() => {
                closeStream();
              });
          } else if (event.type === 'library_updated') {
            if (event.libraryId && !canAccessLibrary(currentAuth, event.libraryId)) return;
            void stream
              .writeSSE({
                id: String(++eventSeq),
                event: 'library_updated',
                data: JSON.stringify({
                  reason: event.reason,
                  bookId: event.bookId ?? null,
                  libraryId: event.libraryId ?? null,
                  timestamp: event.timestamp,
                }),
              })
              .catch(() => {
                closeStream();
              });
          } else if (event.type === 'scan_status') {
            if (currentAuth.role !== 'admin') return;
            void stream
              .writeSSE({
                id: String(++eventSeq),
                event: 'scan_status',
                data: JSON.stringify(event.run),
              })
              .catch(() => {
                closeStream();
              });
          } else if (event.type === 'activity_logged') {
            if (currentAuth.role !== 'admin') return;
            void stream
              .writeSSE({
                id: String(++eventSeq),
                event: 'activity_logged',
                data: JSON.stringify({ timestamp: event.timestamp }),
              })
              .catch(() => {
                closeStream();
              });
          } else if (event.type === 'scheduled_task_updated') {
            if (currentAuth.role !== 'admin') return;
            void stream
              .writeSSE({
                id: String(++eventSeq),
                event: 'scheduled_task_updated',
                data: JSON.stringify({ taskId: event.taskId, timestamp: event.timestamp }),
              })
              .catch(() => {
                closeStream();
              });
          } else if (event.type === 'scan_progress') {
            if (
              event.progress.libraryId &&
              !canAccessLibrary(currentAuth, event.progress.libraryId)
            ) {
              return;
            }
            const isAdminViewer = currentAuth.role === 'admin';
            const data = serializeEventOnce(
              event,
              isAdminViewer ? 'admin' : 'user',
              isAdminViewer ? event.progress : { ...event.progress, error: null }
            );
            void stream
              .writeSSE({
                id: String(++eventSeq),
                event: 'scan_progress',
                data,
              })
              .catch(() => {
                closeStream();
              });
          } else if (event.type === 'scan_books') {
            if (!canAccessLibrary(currentAuth, event.payload.libraryId)) return;
            const visibleBooks =
              currentAuth.role !== 'admin' && !currentAuth.permissions.canAccessExplicit
                ? event.payload.books.filter((b) => !b.explicit)
                : event.payload.books;
            if (visibleBooks.length === 0) return;
            const isFullPayload = visibleBooks.length === event.payload.books.length;
            const data = isFullPayload
              ? serializeEventOnce(event, 'full', event.payload)
              : (() => {
                  const visibleBookIds = new Set(visibleBooks.map((b) => b.id));
                  return JSON.stringify({
                    ...event.payload,
                    books: visibleBooks,
                    coverRefreshedIds: event.payload.coverRefreshedIds.filter((id) =>
                      visibleBookIds.has(id)
                    ),
                  });
                })();
            void stream
              .writeSSE({
                id: String(++eventSeq),
                event: 'scan_books',
                data,
              })
              .catch(() => {
                closeStream();
              });
          } else if (event.type === 'embed_progress') {
            if (currentAuth.role !== 'admin') return;
            void stream
              .writeSSE({
                id: String(++eventSeq),
                event: 'embed_progress',
                data: serializeEventOnce(event, 'default', event.job),
              })
              .catch(() => {
                closeStream();
              });
          } else if (event.type === 'batch_progress') {
            const canSeeBatch = event.job.ownerUserId
              ? event.job.ownerUserId === currentAuth.userId
              : currentAuth.role === 'admin';
            if (!canSeeBatch) return;
            void stream
              .writeSSE({
                id: String(++eventSeq),
                event: 'batch_progress',
                data: serializeEventOnce(event, 'default', event.job),
              })
              .catch(() => {
                closeStream();
              });
          } else if (event.type === 'batch_jobs_dismissed') {
            if (event.userId !== currentAuth.userId) return;
            void stream
              .writeSSE({
                id: String(++eventSeq),
                event: 'batch_jobs_dismissed',
                data: JSON.stringify({
                  originSessionId: event.originSessionId,
                  jobIds: event.jobIds,
                }),
              })
              .catch(() => {
                closeStream();
              });
          } else if (event.type === 'user_updated') {
            if (event.userId !== currentAuth.userId) return;
            if (event.isActive) {
              const updatedUser = deps.db
                .select({
                  role: users.role,
                  canAccessAllLibraries: users.canAccessAllLibraries,
                  canDownload: users.canDownload,
                  canAccessExplicit: users.canAccessExplicit,
                })
                .from(users)
                .where(eq(users.id, currentAuth.userId))
                .get();
              if (updatedUser) {
                const allowedIds =
                  updatedUser.role !== 'admin' && !updatedUser.canAccessAllLibraries
                    ? loadUserAllowedLibraryIds(deps.db, currentAuth.userId)
                    : [];
                currentAuth = {
                  ...currentAuth,
                  role: updatedUser.role,
                  permissions: resolveEffectivePermissions(updatedUser, allowedIds),
                };
              }
            }
            void stream
              .writeSSE({
                id: String(++eventSeq),
                event: 'user_updated',
                data: JSON.stringify({ isActive: event.isActive }),
              })
              .then(() => {
                if (!event.isActive) {
                  closeStream();
                }
              })
              .catch(() => {
                closeStream();
              });
          } else if (event.type === 'session_revoked') {
            if (event.userId !== currentAuth.userId) return;
            if (event.exceptSessionId && event.exceptSessionId === currentAuth.sessionId) return;
            if (!event.sessionId || event.sessionId === currentAuth.sessionId) {
              closeStream();
            }
          } else if (event.type === 'android_apk_updated') {
            void stream
              .writeSSE({
                id: String(++eventSeq),
                event: 'android_apk_updated',
                data: JSON.stringify(event.apk),
              })
              .catch(() => {
                closeStream();
              });
          }
        });

        if (deps.isShuttingDown?.()) {
          closeStream();
          return;
        }

        if (isStreamDead()) return;
        await new Promise<void>((resolve) => {
          resolveStream = resolve;
          if (isStreamDead()) {
            resolve();
            return;
          }
          heartbeat = setInterval(() => {
            if (isStreamDead()) {
              closeStream();
              return;
            }
            try {
              const nowIso = new Date().toISOString();
              const activeSession = deps.db
                .select({ id: sessions.id, expiresAt: sessions.expiresAt })
                .from(sessions)
                .where(and(eq(sessions.id, currentAuth.sessionId), isNull(sessions.revokedAt)))
                .get();
              if (!activeSession || activeSession.expiresAt <= nowIso) {
                closeStream();
                return;
              }
            } catch {
              closeStream();
              return;
            }
            void stream
              .writeSSE({
                event: 'ping',
                data: '{}',
              })
              .catch(() => {
                closeStream();
              });
          }, heartbeatMs);
        });
      } finally {
        closeStream();
      }
    });
  });

  return router;
}
