import { existsSync, readdirSync, statSync } from 'node:fs';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { createRoute, OpenAPIHono, z } from '@hono/zod-openapi';
import { and, asc, count, desc, eq, inArray, isNotNull, isNull, ne } from 'drizzle-orm';
import type { Context } from 'hono';
import {
  books,
  libraries,
  libraryFolders,
  type Progress,
  progress,
  sessions,
  ssoProviders,
  tracks,
  userIdentities,
  userLibraries,
  users,
} from '../db/schema';
import {
  getAllowRegistration,
  getBookHistoryEnabled,
  getDisableLocalLogin,
  MAX_RECYCLE_BIN_RETENTION_DAYS,
  setAllowRegistration,
  setBookHistoryEnabled,
  setDisableLocalLogin,
  setRecycleBinRetentionDays,
} from '../lib/app-settings';
import { generateId } from '../lib/crypto';
import { naturalCompare } from '../lib/natural-sort';
import { loadAllowedLibraryIdsMap, loadUserAllowedLibraryIds } from '../lib/permissions';
import { computeProgressTrackOffsets } from '../lib/progress-offset';
import { serveAudioFile } from '../lib/range';
import { isInternalTempName } from '../lib/temp-names';
import { createAuthMiddleware, invalidateAuthCacheForUser, requireAdmin } from '../middleware/auth';
import {
  clearAllBookHistory,
  getBookHistoryChangesByScanRun,
  getBookHistoryStats,
} from '../services/book-history';
import { normalizeFolderPath } from '../services/libraries';
import {
  emptyRecycleBin,
  getRecycledInboxPlaybackDetail,
  listRecycledBooks,
  permanentlyDeleteRecycledBooks,
  resolveRecycledInboxCover,
  resolveRecycledInboxPreviewFile,
  restoreRecycledBooks,
} from '../services/recycle-bin';
import { loadBookRelationsMap } from '../services/relations';
import { formatServerLogsAsText, getServerLogBuffer } from '../services/server-logs';
import { getSystemDiagnosticsTracker } from '../services/system-diagnostics';
import type { AppDependencies, HonoEnv } from '../types';
import { type SerializedUserSsoIdentity, serializeUser } from './auth';
import { serializeBookSummary } from './books';
import {
  AdminSettingsSchema,
  ErrorSchema,
  FilesystemBrowseResponseSchema,
  MissingBookSummarySchema,
  ScanHistoryResponseSchema,
  ScanRunItemsResponseSchema,
  ScanRunSchema,
  UpdateAdminSettingsSchema,
  UserSchema,
} from './schemas';

const triggerScanRoute = createRoute({
  method: 'post',
  path: '/scan',
  tags: ['Admin'],
  summary: 'Trigger an incremental library scan (admin only)',
  security: [{ BearerAuth: [] }],
  request: {
    query: z.object({
      libraryId: z.string().uuid().optional(),
      force: z.enum(['true', 'false']).optional().default('false'),
      async: z.enum(['true', 'false']).optional().default('false'),
      mode: z.enum(['quick', 'full']).optional().default('full'),
    }),
  },
  responses: {
    200: {
      description: 'Scan finished',
      content: { 'application/json': { schema: ScanRunSchema } },
    },
    202: {
      description: 'Scan started in background',
      content: { 'application/json': { schema: ScanRunSchema } },
    },
    401: {
      description: 'Unauthorized',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    403: {
      description: 'Admin privileges required',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    409: {
      description: 'A library scan or file organization job is already running',
      content: {
        'application/json': {
          schema: z.object({
            error: z.string(),
            run: ScanRunSchema.optional(),
          }),
        },
      },
    },
    422: {
      description: 'Scan aborted by safety guardrail (e.g. empty/missing media mount)',
      content: {
        'application/json': {
          schema: z.object({
            error: z.string(),
            run: ScanRunSchema,
          }),
        },
      },
    },
  },
});

const scanStatusRoute = createRoute({
  method: 'get',
  path: '/scan',
  tags: ['Admin'],
  summary: 'Get current scan state and most recent scan run (admin only)',
  security: [{ BearerAuth: [] }],
  request: {
    query: z.object({
      libraryId: z.string().uuid().optional(),
    }),
  },
  responses: {
    200: {
      description: 'Scan status',
      content: {
        'application/json': {
          schema: z.object({
            isRunning: z.boolean(),
            runningLibraryIds: z.array(z.string().uuid()),
            latestRun: ScanRunSchema.nullable(),
          }),
        },
      },
    },
    401: {
      description: 'Unauthorized',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    403: {
      description: 'Admin privileges required',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const getScanHistoryRoute = createRoute({
  method: 'get',
  path: '/scan/history',
  tags: ['Admin'],
  summary: 'List past library scan runs (admin only)',
  security: [{ BearerAuth: [] }],
  request: {
    query: z.object({
      libraryId: z.string().uuid().optional(),
      status: z.enum(['running', 'completed', 'failed', 'aborted', 'cancelled']).optional(),
      limit: z.coerce.number().int().min(1).max(200).optional().default(30),
      offset: z.coerce.number().int().min(0).optional().default(0),
    }),
  },
  responses: {
    200: {
      description: 'Scan history',
      content: { 'application/json': { schema: ScanHistoryResponseSchema } },
    },
    401: { description: 'Unauthorized', content: { 'application/json': { schema: ErrorSchema } } },
    403: {
      description: 'Admin privileges required',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const clearScanHistoryRoute = createRoute({
  method: 'delete',
  path: '/scan/history',
  tags: ['Admin'],
  summary: 'Clear completed/past scan runs (preserves any currently running scan)',
  security: [{ BearerAuth: [] }],
  responses: {
    200: {
      description: 'Scan history cleared',
      content: {
        'application/json': {
          schema: z.object({
            deletedCount: z.number().int().nonnegative(),
          }),
        },
      },
    },
    401: { description: 'Unauthorized', content: { 'application/json': { schema: ErrorSchema } } },
    403: {
      description: 'Admin privileges required',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const scanRunItemsRoute = createRoute({
  method: 'get',
  path: '/scan/{runId}/items',
  tags: ['Admin'],
  summary: 'List books added, updated, or marked missing during a scan run (admin only)',
  security: [{ BearerAuth: [] }],
  request: {
    params: z.object({
      runId: z.string().uuid(),
    }),
    query: z.object({
      action: z.enum(['added', 'updated', 'missing']).optional(),
    }),
  },
  responses: {
    200: {
      description: 'Changed books recorded for this scan run',
      content: {
        'application/json': {
          schema: ScanRunItemsResponseSchema,
        },
      },
    },
    401: {
      description: 'Unauthorized',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    403: {
      description: 'Admin privileges required',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    404: {
      description: 'Scan run not found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const cancelScanRoute = createRoute({
  method: 'post',
  path: '/scan/{runId}/cancel',
  tags: ['Admin'],
  summary: 'Cancel an in-progress library scan (admin only)',
  security: [{ BearerAuth: [] }],
  request: {
    params: z.object({
      runId: z.string().uuid(),
    }),
  },
  responses: {
    200: {
      description: 'Scan cancelled',
      content: { 'application/json': { schema: ScanRunSchema } },
    },
    202: {
      description: 'Scan cancellation requested and stopping',
      content: { 'application/json': { schema: ScanRunSchema } },
    },
    401: {
      description: 'Unauthorized',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    403: {
      description: 'Admin privileges required',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    404: {
      description: 'Scan run not found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    409: {
      description: 'Scan run is not currently running',
      content: {
        'application/json': {
          schema: z.object({
            error: z.string(),
            run: ScanRunSchema,
          }),
        },
      },
    },
  },
});

const listMissingRoute = createRoute({
  method: 'get',
  path: '/library/missing',
  tags: ['Admin'],
  summary: 'List soft-deleted (missing) audiobooks and orphaned missing track count (admin only)',
  security: [{ BearerAuth: [] }],
  request: {
    query: z.object({
      libraryId: z.string().uuid().optional(),
    }),
  },
  responses: {
    200: {
      description: 'Soft-deleted books and orphaned missing track count',
      content: {
        'application/json': {
          schema: z.object({
            total: z.number().int().nonnegative(),
            orphanedTracksCount: z.number().int().nonnegative(),
            items: z.array(MissingBookSummarySchema),
          }),
        },
      },
    },
    401: {
      description: 'Unauthorized',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    403: {
      description: 'Admin privileges required',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const pruneMissingRoute = createRoute({
  method: 'delete',
  path: '/library/missing',
  tags: ['Admin'],
  summary: 'Permanently delete soft-deleted (missing) books and tracks (admin only)',
  security: [{ BearerAuth: [] }],
  request: {
    query: z.object({
      libraryId: z.string().uuid().optional(),
    }),
  },
  responses: {
    200: {
      description: 'Pruned missing items',
      content: {
        'application/json': {
          schema: z.object({
            booksPruned: z.number().int(),
            tracksPruned: z.number().int(),
          }),
        },
      },
    },
    401: {
      description: 'Unauthorized',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    403: {
      description: 'Admin privileges required',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const pruneMissingBookRoute = createRoute({
  method: 'delete',
  path: '/library/missing/{id}',
  tags: ['Admin'],
  summary: 'Permanently delete a single soft-deleted (missing) book (admin only)',
  security: [{ BearerAuth: [] }],
  request: {
    params: z.object({
      id: z.string().uuid(),
    }),
  },
  responses: {
    200: {
      description: 'Pruned missing book',
      content: {
        'application/json': {
          schema: z.object({
            booksPruned: z.number().int(),
            tracksPruned: z.number().int(),
          }),
        },
      },
    },
    401: {
      description: 'Unauthorized',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    403: {
      description: 'Admin privileges required',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    404: {
      description: 'Missing book not found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const listUsersRoute = createRoute({
  method: 'get',
  path: '/users',
  tags: ['Admin'],
  summary: 'List all user accounts (admin only)',
  security: [{ BearerAuth: [] }],
  responses: {
    200: {
      description: 'Users list',
      content: {
        'application/json': {
          schema: z.object({
            users: z.array(UserSchema),
          }),
        },
      },
    },
    401: {
      description: 'Unauthorized',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    403: {
      description: 'Admin privileges required',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const CreateAdminUserBodySchema = z
  .object({
    username: z
      .string()
      .trim()
      .min(3, 'Username must be at least 3 characters')
      .max(64, 'Username must be at most 64 characters')
      .regex(/^[a-zA-Z0-9._-]+$/, 'Username may only contain letters, numbers, ., _, -'),
    email: z.string().trim().email('Invalid email address').max(254).nullable().optional(),
    password: z.string().min(8, 'Password must be at least 8 characters').max(256).optional(),
    role: z.enum(['admin', 'user']).optional().default('user'),
    canAccessAllLibraries: z.boolean().optional().default(true),
    allowedLibraryIds: z.array(z.string().uuid()).optional().default([]),
    canDownload: z.boolean().optional().default(true),
    canAccessExplicit: z.boolean().optional().default(true),
  })
  .openapi('CreateAdminUserRequest');

const createUserRoute = createRoute({
  method: 'post',
  path: '/users',
  tags: ['Admin'],
  summary: 'Create a user account (local or SSO-only) (admin only)',
  security: [{ BearerAuth: [] }],
  request: {
    body: {
      content: { 'application/json': { schema: CreateAdminUserBodySchema } },
      required: true,
    },
  },
  responses: {
    201: {
      description: 'Created user account',
      content: {
        'application/json': {
          schema: z.object({ user: UserSchema }),
        },
      },
    },
    400: {
      description: 'Validation error',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    409: {
      description: 'Username or email already exists',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const unlinkUserIdentityRoute = createRoute({
  method: 'delete',
  path: '/users/{id}/identities/{identityId}',
  tags: ['Admin'],
  summary: 'Unlink an SSO identity from a user account (admin only)',
  security: [{ BearerAuth: [] }],
  request: {
    params: z.object({
      id: z.string().uuid(),
      identityId: z.string().uuid(),
    }),
  },
  responses: {
    200: {
      description: 'SSO identity unlinked',
      content: { 'application/json': { schema: z.object({ ok: z.boolean() }) } },
    },
    404: {
      description: 'Identity not found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const UpdateAdminUserBodySchema = z
  .object({
    email: z.string().trim().email('Invalid email address').max(254).nullable().optional(),
    password: z.string().min(8, 'Password must be at least 8 characters').max(256).optional(),
    clearPassword: z.boolean().optional(),
    role: z.enum(['admin', 'user']).optional(),
    isActive: z.boolean().optional(),
    canAccessAllLibraries: z.boolean().optional(),
    allowedLibraryIds: z.array(z.string().uuid()).optional(),
    canDownload: z.boolean().optional(),
    canAccessExplicit: z.boolean().optional(),
  })
  .openapi('UpdateAdminUserRequest');

const updateUserRoute = createRoute({
  method: 'patch',
  path: '/users/{id}',
  tags: ['Admin'],
  summary: 'Update user role, status, or permissions (admin only)',
  security: [{ BearerAuth: [] }],
  request: {
    params: z.object({
      id: z.string().uuid(),
    }),
    body: {
      content: { 'application/json': { schema: UpdateAdminUserBodySchema } },
      required: true,
    },
  },
  responses: {
    200: {
      description: 'Updated user account and permissions',
      content: {
        'application/json': {
          schema: z.object({
            user: UserSchema,
          }),
        },
      },
    },
    400: {
      description: 'Invalid request or admin guardrail triggered',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    401: {
      description: 'Unauthorized',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    403: {
      description: 'Admin privileges required',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    404: {
      description: 'User not found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const browseFilesystemRoute = createRoute({
  method: 'get',
  path: '/filesystem',
  tags: ['Admin'],
  summary: 'Browse directories on the server filesystem for selecting library folders (admin only)',
  security: [{ BearerAuth: [] }],
  request: {
    query: z.object({
      path: z.string().trim().optional(),
    }),
  },
  responses: {
    200: {
      description: 'Subdirectories of the requested path',
      content: { 'application/json': { schema: FilesystemBrowseResponseSchema } },
    },
    400: {
      description: 'Path does not exist or is not a readable directory',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    401: {
      description: 'Unauthorized',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    403: {
      description: 'Admin privileges required',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const clearAllBookHistoryRoute = createRoute({
  method: 'delete',
  path: '/book-history',
  tags: ['Admin'],
  summary: 'Clear all recorded book change history (admin only)',
  security: [{ BearerAuth: [] }],
  responses: {
    200: {
      description: 'Book history cleared',
      content: {
        'application/json': {
          schema: z.object({
            deletedCount: z.number().int().nonnegative(),
          }),
        },
      },
    },
    401: {
      description: 'Unauthorized',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    403: {
      description: 'Admin privileges required',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const getSettingsRoute = createRoute({
  method: 'get',
  path: '/settings',
  tags: ['Admin'],
  summary: 'Get server admin settings (admin only)',
  security: [{ BearerAuth: [] }],
  responses: {
    200: {
      description: 'Current server admin settings',
      content: { 'application/json': { schema: AdminSettingsSchema } },
    },
    401: {
      description: 'Unauthorized',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    403: {
      description: 'Admin privileges required',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const updateSettingsRoute = createRoute({
  method: 'patch',
  path: '/settings',
  tags: ['Admin'],
  summary: 'Update server admin settings (admin only)',
  security: [{ BearerAuth: [] }],
  request: {
    body: {
      content: { 'application/json': { schema: UpdateAdminSettingsSchema } },
      required: true,
    },
  },
  responses: {
    200: {
      description: 'Updated server admin settings',
      content: { 'application/json': { schema: AdminSettingsSchema } },
    },
    400: {
      description: 'Validation error',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    401: {
      description: 'Unauthorized',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    403: {
      description: 'Admin privileges required',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

export function createAdminRoutes(deps: AppDependencies) {
  const router = new OpenAPIHono<HonoEnv>();
  const requireAuth = createAuthMiddleware(deps);

  router.use('*', requireAuth, requireAdmin);

  router.openapi(triggerScanRoute, async (c) => {
    const auth = c.get('auth');
    const { libraryId, force, async: isAsync } = c.req.valid('query');

    if (deps.batchJobs.isOrganizingLibrary(libraryId)) {
      return c.json({ error: 'Cannot scan library while file organization is in progress' }, 409);
    }

    const scanOpts = {
      libraryId,
      triggeredBy: auth.userId,
      force: force === 'true',
    };

    if (isAsync === 'true') {
      const started = deps.scanner.startScan(scanOpts);
      if (started.alreadyRunning) {
        return c.json(
          {
            error: 'A library scan is already in progress',
            run: started.run,
          },
          409
        );
      }
      void started.promise.catch(() => {});
      return c.json(started.run, 202);
    }

    const outcome = await deps.scanner.scan(scanOpts);

    if (outcome.alreadyRunning) {
      return c.json(
        {
          error: 'A library scan is already in progress',
          run: outcome.run,
        },
        409
      );
    }

    if (outcome.run.status === 'aborted') {
      return c.json(
        {
          error: outcome.run.error ?? 'Library scan aborted',
          run: outcome.run,
        },
        422
      );
    }

    return c.json(outcome.run, 200);
  });

  router.openapi(scanStatusRoute, (c) => {
    const { libraryId } = c.req.valid('query');
    return c.json(
      {
        isRunning: deps.scanner.isRunning(libraryId),
        runningLibraryIds: Array.from(deps.scanner.getRunningLibraryIds()),
        latestRun: deps.scanner.getLatestRun(libraryId),
      },
      200
    );
  });

  router.openapi(getScanHistoryRoute, (c) => {
    const { libraryId, status, limit, offset } = c.req.valid('query');
    const { runs, total } = deps.scanner.getScanHistory({ libraryId, status, limit, offset });
    return c.json({ runs, total, limit, offset }, 200);
  });

  router.openapi(clearScanHistoryRoute, (c) => {
    const deletedCount = deps.scanner.clearScanHistory();
    return c.json({ deletedCount }, 200);
  });

  router.openapi(scanRunItemsRoute, (c) => {
    const { runId } = c.req.valid('param');
    const { action } = c.req.valid('query');
    const items = deps.scanner.getScanRunItems(runId, action);
    if (!items) {
      return c.json({ error: 'Scan run not found' }, 404);
    }
    const changesByBook = getBookHistoryChangesByScanRun(deps.db, runId);
    const enriched = items.map((item) => ({
      ...item,
      ...(item.bookId && changesByBook.has(item.bookId)
        ? { changes: changesByBook.get(item.bookId) }
        : {}),
    }));
    return c.json(
      {
        runId,
        total: enriched.length,
        items: enriched,
      },
      200
    );
  });

  router.openapi(cancelScanRoute, async (c) => {
    const { runId } = c.req.valid('param');
    const result = await deps.scanner.cancelScan({ runId });
    if (result.outcome === 'not_found') {
      return c.json({ error: 'Scan run not found' }, 404);
    }
    if (result.outcome === 'not_running') {
      return c.json(
        {
          error: 'Scan run is not currently running',
          run: result.run,
        },
        409
      );
    }
    if (result.outcome === 'cancelling') {
      return c.json(result.run, 202);
    }
    return c.json(result.run, 200);
  });

  router.openapi(listMissingRoute, (c) => {
    const auth = c.get('auth');
    const { libraryId } = c.req.valid('query');
    const missingBooks = deps.db
      .select()
      .from(books)
      .where(
        libraryId
          ? and(eq(books.libraryId, libraryId), isNotNull(books.missingAt), isNull(books.trashedAt))
          : and(isNotNull(books.missingAt), isNull(books.trashedAt))
      )
      .orderBy(desc(books.missingAt), asc(books.title))
      .all();

    const missingBookIds = new Set(missingBooks.map((b) => b.id));
    const nonTrashedBookIds = deps.db
      .select({ id: books.id })
      .from(books)
      .where(
        libraryId
          ? and(eq(books.libraryId, libraryId), isNull(books.trashedAt))
          : isNull(books.trashedAt)
      )
      .all()
      .map((b) => b.id);
    const missingTracks: Array<{ bookId: string }> =
      nonTrashedBookIds.length > 0
        ? deps.db
            .select({ bookId: tracks.bookId })
            .from(tracks)
            .where(and(inArray(tracks.bookId, nonTrashedBookIds), isNotNull(tracks.missingAt)))
            .all()
        : [];

    const missingTrackCountByBook = new Map<string, number>();
    let orphanedTracksCount = 0;
    for (const t of missingTracks) {
      if (missingBookIds.has(t.bookId)) {
        missingTrackCountByBook.set(t.bookId, (missingTrackCountByBook.get(t.bookId) ?? 0) + 1);
      } else {
        orphanedTracksCount++;
      }
    }

    const relMap = loadBookRelationsMap(
      deps.db,
      missingBooks.map((b) => b.id)
    );
    const userProgressRows = deps.db
      .select()
      .from(progress)
      .where(eq(progress.userId, auth.userId))
      .all();
    const progressByBook = new Map<string, Progress>();
    for (const p of userProgressRows) {
      progressByBook.set(p.bookId, p);
    }

    const trackOffsets = computeProgressTrackOffsets(
      deps.db,
      missingBooks.map((b) => progressByBook.get(b.id))
    );

    return c.json(
      {
        total: missingBooks.length,
        orphanedTracksCount,
        items: missingBooks.map((b) => ({
          ...serializeBookSummary(
            b,
            progressByBook.get(b.id),
            relMap.get(b.id),
            undefined,
            undefined,
            {
              trackOffsetSec: trackOffsets.get(b.id) ?? 0,
            }
          ),
          relativePath: b.relativePath,
          missingTrackCount: missingTrackCountByBook.get(b.id) ?? 0,
        })),
      },
      200
    );
  });

  router.openapi(pruneMissingRoute, (c) => {
    const { libraryId } = c.req.valid('query');
    const result = deps.scanner.pruneMissing(libraryId);
    if (result.booksPruned > 0 || result.tracksPruned > 0) {
      deps.events.emitLibraryUpdated('prune', undefined, libraryId);
    }
    return c.json(result, 200);
  });

  router.openapi(pruneMissingBookRoute, (c) => {
    const { id } = c.req.valid('param');
    const result = deps.scanner.pruneMissingBook(id);
    if (!result) {
      return c.json({ error: 'Missing book not found' }, 404);
    }
    deps.events.emitLibraryUpdated('prune', id);
    return c.json(result, 200);
  });

  const loadSsoIdentitiesMap = (userIds: string[]): Map<string, SerializedUserSsoIdentity[]> => {
    const map = new Map<string, SerializedUserSsoIdentity[]>();
    if (userIds.length === 0) return map;
    const rows = deps.db
      .select({
        id: userIdentities.id,
        userId: userIdentities.userId,
        providerId: userIdentities.providerId,
        providerSlug: ssoProviders.slug,
        providerName: ssoProviders.displayName,
        providerPreset: ssoProviders.preset,
        subject: userIdentities.subject,
        email: userIdentities.email,
        createdAt: userIdentities.createdAt,
        lastLoginAt: userIdentities.lastLoginAt,
      })
      .from(userIdentities)
      .innerJoin(ssoProviders, eq(userIdentities.providerId, ssoProviders.id))
      .where(inArray(userIdentities.userId, userIds))
      .orderBy(asc(userIdentities.createdAt))
      .all();
    for (const row of rows) {
      const list = map.get(row.userId) ?? [];
      list.push({
        id: row.id,
        providerId: row.providerId,
        providerSlug: row.providerSlug,
        providerName: row.providerName,
        providerPreset: row.providerPreset,
        subject: row.subject,
        email: row.email,
        createdAt: row.createdAt,
        lastLoginAt: row.lastLoginAt,
      });
      map.set(row.userId, list);
    }
    return map;
  };

  router.openapi(listUsersRoute, (c) => {
    const rows = deps.db.select().from(users).orderBy(asc(users.createdAt)).all();
    const ids = rows.map((u) => u.id);
    const allowedMap = loadAllowedLibraryIdsMap(deps.db, ids);
    const identitiesMap = loadSsoIdentitiesMap(ids);

    return c.json(
      {
        users: rows.map((u) =>
          serializeUser(u, allowedMap.get(u.id) ?? [], false, identitiesMap.get(u.id) ?? [])
        ),
      },
      200
    );
  });

  router.openapi(createUserRoute, async (c) => {
    const body = c.req.valid('json');
    const normalizedEmail = body.email?.trim() || null;
    const emailLower = normalizedEmail ? normalizedEmail.toLowerCase() : null;
    const hasPassword = Boolean(body.password && body.password.length > 0);

    if (!hasPassword && !normalizedEmail) {
      return c.json({ error: 'Either a password or an email address (for SSO) is required' }, 400);
    }

    const passwordHash =
      hasPassword && body.password ? await Bun.password.hash(body.password) : null;
    const usernameLower = body.username.toLowerCase();
    const dedupedLibraryIds = Array.from(new Set(body.allowedLibraryIds ?? [])).sort();
    const nowIso = new Date().toISOString();

    type CreateOutcome =
      | { status: 'conflict'; error: string }
      | { status: 'bad_request'; error: string }
      | { status: 'ok'; user: typeof users.$inferSelect; allowedLibraryIds: string[] };

    const outcome = deps.sqlite.transaction((): CreateOutcome => {
      const existingUsername = deps.db
        .select({ id: users.id })
        .from(users)
        .where(eq(users.usernameLower, usernameLower))
        .get();
      if (existingUsername) {
        return { status: 'conflict', error: 'Username already exists' };
      }

      if (emailLower) {
        const existingEmail = deps.db
          .select({ id: users.id })
          .from(users)
          .where(eq(users.emailLower, emailLower))
          .get();
        if (existingEmail) {
          return { status: 'conflict', error: 'A user with that email already exists' };
        }
      }

      if (dedupedLibraryIds.length > 0) {
        const validLibs = deps.db
          .select({ id: libraries.id })
          .from(libraries)
          .where(inArray(libraries.id, dedupedLibraryIds))
          .all();
        if (validLibs.length !== dedupedLibraryIds.length) {
          return { status: 'bad_request', error: 'One or more specified libraries do not exist' };
        }
      }

      const userId = generateId();
      const newUser: typeof users.$inferSelect = {
        id: userId,
        username: body.username,
        usernameLower,
        email: normalizedEmail,
        emailLower,
        passwordHash,
        role: body.role,
        isActive: true,
        canAccessAllLibraries: body.canAccessAllLibraries,
        canDownload: body.canDownload,
        canAccessExplicit: body.canAccessExplicit,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      deps.db.insert(users).values(newUser).run();

      for (const libId of dedupedLibraryIds) {
        deps.db.insert(userLibraries).values({ userId, libraryId: libId, createdAt: nowIso }).run();
      }

      return { status: 'ok', user: newUser, allowedLibraryIds: dedupedLibraryIds };
    })();

    if (outcome.status === 'conflict') {
      return c.json({ error: outcome.error }, 409);
    }
    if (outcome.status === 'bad_request') {
      return c.json({ error: outcome.error }, 400);
    }

    return c.json({ user: serializeUser(outcome.user, outcome.allowedLibraryIds, false, []) }, 201);
  });

  router.openapi(unlinkUserIdentityRoute, (c) => {
    const { id, identityId } = c.req.valid('param');
    const existing = deps.db
      .select({ id: userIdentities.id })
      .from(userIdentities)
      .where(and(eq(userIdentities.id, identityId), eq(userIdentities.userId, id)))
      .get();
    if (!existing) {
      return c.json({ error: 'SSO identity not found' }, 404);
    }
    deps.db.delete(userIdentities).where(eq(userIdentities.id, identityId)).run();
    return c.json({ ok: true }, 200);
  });

  router.openapi(updateUserRoute, async (c) => {
    const auth = c.get('auth');
    const { id } = c.req.valid('param');
    const body = c.req.valid('json');
    const nextPasswordHashFromBody =
      body.password !== undefined ? await Bun.password.hash(body.password) : undefined;

    type UpdateOutcome =
      | { status: 'not_found' }
      | { status: 'bad_request'; error: string }
      | {
          status: 'ok';
          user: typeof users.$inferSelect;
          allowedLibraryIds: string[];
        };

    const outcome = deps.sqlite.transaction((): UpdateOutcome => {
      const target = deps.db.select().from(users).where(eq(users.id, id)).get();
      if (!target) {
        return { status: 'not_found' };
      }

      if (id === auth.userId && body.role === 'user') {
        return { status: 'bad_request', error: 'You cannot demote your own account' };
      }
      if (id === auth.userId && body.isActive === false) {
        return { status: 'bad_request', error: 'You cannot disable your own account' };
      }

      const nextRole = body.role ?? target.role;
      const nextIsActive = body.isActive ?? target.isActive;

      if (target.role === 'admin' && target.isActive && (nextRole !== 'admin' || !nextIsActive)) {
        const otherActiveAdmins = deps.db
          .select({ value: count() })
          .from(users)
          .where(and(eq(users.role, 'admin'), eq(users.isActive, true), ne(users.id, target.id)))
          .get();
        if ((otherActiveAdmins?.value ?? 0) === 0) {
          return {
            status: 'bad_request',
            error: 'Cannot demote or disable the last active admin',
          };
        }
      }

      let dedupedLibraryIds: string[] | undefined;
      if (body.allowedLibraryIds !== undefined) {
        dedupedLibraryIds = Array.from(new Set(body.allowedLibraryIds)).sort();
        if (dedupedLibraryIds.length > 0) {
          const validLibs = deps.db
            .select({ id: libraries.id })
            .from(libraries)
            .where(inArray(libraries.id, dedupedLibraryIds))
            .all();
          if (validLibs.length !== dedupedLibraryIds.length) {
            return {
              status: 'bad_request',
              error: 'One or more specified libraries do not exist',
            };
          }
        }
      }

      let nextEmail = target.email;
      let nextEmailLower = target.emailLower;
      if (body.email !== undefined) {
        nextEmail = body.email ? body.email.trim() : null;
        nextEmailLower = nextEmail ? nextEmail.toLowerCase() : null;
        if (nextEmailLower && nextEmailLower !== target.emailLower) {
          const emailConflict = deps.db
            .select({ id: users.id })
            .from(users)
            .where(and(eq(users.emailLower, nextEmailLower), ne(users.id, target.id)))
            .get();
          if (emailConflict) {
            return { status: 'bad_request', error: 'A user with that email already exists' };
          }
        }
      }

      let nextPasswordHash = target.passwordHash;
      if (body.clearPassword) {
        if (!nextEmail) {
          const hasIdentity = Boolean(
            deps.db
              .select({ id: userIdentities.id })
              .from(userIdentities)
              .where(eq(userIdentities.userId, target.id))
              .get()
          );
          if (!hasIdentity) {
            return {
              status: 'bad_request',
              error: 'Cannot remove password unless the user has an email or linked SSO identity',
            };
          }
        }
        nextPasswordHash = null;
      } else if (nextPasswordHashFromBody !== undefined) {
        nextPasswordHash = nextPasswordHashFromBody;
      }

      const nowIso = new Date().toISOString();
      const nextCanAccessAllLibraries = body.canAccessAllLibraries ?? target.canAccessAllLibraries;
      const nextCanDownload = body.canDownload ?? target.canDownload;
      const nextCanAccessExplicit = body.canAccessExplicit ?? target.canAccessExplicit;

      deps.db
        .update(users)
        .set({
          email: nextEmail,
          emailLower: nextEmailLower,
          passwordHash: nextPasswordHash,
          role: nextRole,
          isActive: nextIsActive,
          canAccessAllLibraries: nextCanAccessAllLibraries,
          canDownload: nextCanDownload,
          canAccessExplicit: nextCanAccessExplicit,
          updatedAt: nowIso,
        })
        .where(eq(users.id, target.id))
        .run();

      if (dedupedLibraryIds !== undefined) {
        deps.db.delete(userLibraries).where(eq(userLibraries.userId, target.id)).run();
        for (const libId of dedupedLibraryIds) {
          deps.db
            .insert(userLibraries)
            .values({
              userId: target.id,
              libraryId: libId,
              createdAt: nowIso,
            })
            .run();
        }
      }

      if (!nextIsActive) {
        deps.db
          .update(sessions)
          .set({ revokedAt: nowIso })
          .where(and(eq(sessions.userId, target.id), isNull(sessions.revokedAt)))
          .run();
      }

      const updated = deps.db.select().from(users).where(eq(users.id, target.id)).get()!;
      const allowedLibraryIds = dedupedLibraryIds ?? loadUserAllowedLibraryIds(deps.db, target.id);

      return { status: 'ok', user: updated, allowedLibraryIds };
    })();

    if (outcome.status === 'not_found') {
      return c.json({ error: 'User not found' }, 404);
    }
    if (outcome.status === 'bad_request') {
      return c.json({ error: outcome.error }, 400);
    }

    invalidateAuthCacheForUser(outcome.user.id);
    deps.events.emitUserUpdated(outcome.user.id, outcome.user.isActive);
    const identitiesMap = loadSsoIdentitiesMap([outcome.user.id]);
    return c.json(
      {
        user: serializeUser(
          outcome.user,
          outcome.allowedLibraryIds,
          false,
          identitiesMap.get(outcome.user.id) ?? []
        ),
      },
      200
    );
  });

  router.openapi(browseFilesystemRoute, (c) => {
    const { path: requestedPath } = c.req.valid('query');
    const defaultPath = normalizeFolderPath(deps.config.AUDIOBOOKS_DIR);
    const targetPath = normalizeFolderPath(requestedPath || defaultPath);

    const allowedRoots = new Set<string>([defaultPath]);
    if (deps.config.INBOX_DIR) {
      allowedRoots.add(normalizeFolderPath(deps.config.INBOX_DIR));
    }
    for (const folder of deps.db
      .select({ fullPath: libraryFolders.fullPath })
      .from(libraryFolders)
      .all()) {
      if (folder.fullPath) {
        allowedRoots.add(normalizeFolderPath(folder.fullPath));
      }
    }
    const isWithinAllowedRoots = (candidate: string): boolean => {
      for (const root of allowedRoots) {
        if (
          candidate === root ||
          candidate.startsWith(root.endsWith(sep) ? root : `${root}${sep}`)
        ) {
          return true;
        }
      }
      return false;
    };

    if (!isWithinAllowedRoots(targetPath)) {
      return c.json(
        { error: `Access denied: ${targetPath} is outside configured media roots` },
        400
      );
    }

    try {
      if (!existsSync(targetPath)) {
        return c.json({ error: `Directory does not exist: ${targetPath}` }, 400);
      }
      const st = statSync(targetPath);
      if (!st.isDirectory()) {
        return c.json({ error: `Path is not a directory: ${targetPath}` }, 400);
      }

      const entries = readdirSync(targetPath, { withFileTypes: true });
      const directories: Array<{ name: string; fullPath: string }> = [];
      for (const entry of entries) {
        if (entry.name.startsWith('.') || entry.name === '@eaDir' || isInternalTempName(entry.name))
          continue;
        const fullPath = resolve(join(targetPath, entry.name));
        let isDir = entry.isDirectory();
        if (!isDir && entry.isSymbolicLink()) {
          try {
            isDir = statSync(fullPath).isDirectory();
          } catch {
            isDir = false;
          }
        }
        if (isDir) {
          directories.push({ name: entry.name, fullPath });
        }
      }

      directories.sort((a, b) => naturalCompare(a.name, b.name));

      const parent = dirname(targetPath);
      const parentPath = parent !== targetPath && isWithinAllowedRoots(parent) ? parent : null;

      return c.json(
        {
          currentPath: targetPath,
          parentPath,
          defaultPath,
          directories,
        },
        200
      );
    } catch {
      return c.json({ error: `Unable to read directory: ${targetPath}` }, 400);
    }
  });

  router.openapi(getSettingsRoute, (c) => {
    return c.json(
      {
        allowRegistration: getAllowRegistration(deps.db, deps.config),
        disableLocalLogin: getDisableLocalLogin(deps.db),
        bookHistoryEnabled: getBookHistoryEnabled(deps.db),
        bookHistoryStats: getBookHistoryStats(deps.db),
      },
      200
    );
  });

  router.openapi(updateSettingsRoute, (c) => {
    const body = c.req.valid('json');
    if (body.disableLocalLogin === true) {
      const enabledSsoCount =
        deps.db
          .select({ value: count() })
          .from(ssoProviders)
          .where(eq(ssoProviders.enabled, true))
          .get()?.value ?? 0;
      if (enabledSsoCount === 0) {
        return c.json(
          { error: 'Enable at least one SSO provider before disabling local password login' },
          400
        );
      }
    }
    if (body.allowRegistration !== undefined) {
      setAllowRegistration(deps.db, body.allowRegistration);
    }
    if (body.disableLocalLogin !== undefined) {
      setDisableLocalLogin(deps.db, body.disableLocalLogin);
    }
    if (body.bookHistoryEnabled !== undefined) {
      setBookHistoryEnabled(deps.db, body.bookHistoryEnabled);
    }
    return c.json(
      {
        allowRegistration: getAllowRegistration(deps.db, deps.config),
        disableLocalLogin: getDisableLocalLogin(deps.db),
        bookHistoryEnabled: getBookHistoryEnabled(deps.db),
        bookHistoryStats: getBookHistoryStats(deps.db),
      },
      200
    );
  });

  router.openapi(clearAllBookHistoryRoute, (c) => {
    const deletedCount = clearAllBookHistory(deps.db);
    return c.json({ deletedCount }, 200);
  });

  const RecycledBookItemSchema = z.object({
    id: z.string().uuid(),
    source: z.enum(['library', 'inbox']),
    sourceKind: z.enum(['folder', 'file']).nullable(),
    libraryId: z.string().uuid().nullable(),
    libraryName: z.string().nullable(),
    title: z.string(),
    author: z.string().nullable(),
    series: z.string().nullable(),
    seriesIndex: z.string().nullable(),
    durationSec: z.number(),
    hasCover: z.boolean(),
    coverHash: z.string().nullable(),
    originalRelativePath: z.string(),
    trashedAt: z.string(),
    trashedByUserId: z.string().uuid().nullable(),
    trashedByUsername: z.string().nullable(),
    filesMoved: z.boolean(),
    sizeBytes: z.number().int().nonnegative().nullable(),
    expiresAt: z.string().nullable(),
  });

  const listRecycleBinRoute = createRoute({
    method: 'get',
    path: '/recycle-bin',
    tags: ['Admin'],
    summary: 'List audiobooks and inbox items in the Recycle Bin (admin only)',
    security: [{ BearerAuth: [] }],
    request: {
      query: z.object({
        libraryId: z.string().uuid().optional(),
        source: z.enum(['library', 'inbox']).optional(),
      }),
    },
    responses: {
      200: {
        description: 'Recycle Bin contents',
        content: {
          'application/json': {
            schema: z.object({
              total: z.number().int().nonnegative(),
              totalSizeBytes: z.number().int().nonnegative(),
              retentionDays: z.number().int().nonnegative(),
              items: z.array(RecycledBookItemSchema),
            }),
          },
        },
      },
      401: {
        description: 'Unauthorized',
        content: { 'application/json': { schema: ErrorSchema } },
      },
      403: {
        description: 'Admin privileges required',
        content: { 'application/json': { schema: ErrorSchema } },
      },
    },
  });

  const restoreRecycleBinRoute = createRoute({
    method: 'post',
    path: '/recycle-bin/restore',
    tags: ['Admin'],
    summary: 'Restore audiobooks from the Recycle Bin (admin only)',
    security: [{ BearerAuth: [] }],
    request: {
      body: {
        content: {
          'application/json': {
            schema: z.object({
              bookIds: z.array(z.string().uuid()).min(1).max(5000),
            }),
          },
        },
        required: true,
      },
    },
    responses: {
      200: {
        description: 'Restore results',
        content: {
          'application/json': {
            schema: z.object({
              restoredCount: z.number().int().nonnegative(),
              restoredBookIds: z.array(z.string().uuid()),
              conflicts: z.array(
                z.object({
                  bookId: z.string().uuid(),
                  title: z.string(),
                  reason: z.string(),
                })
              ),
              warnings: z.array(z.string()),
            }),
          },
        },
      },
      401: {
        description: 'Unauthorized',
        content: { 'application/json': { schema: ErrorSchema } },
      },
      403: {
        description: 'Admin privileges required',
        content: { 'application/json': { schema: ErrorSchema } },
      },
    },
  });

  const deleteRecycleBinRoute = createRoute({
    method: 'delete',
    path: '/recycle-bin',
    tags: ['Admin'],
    summary: 'Permanently delete specific items from the Recycle Bin or empty it (admin only)',
    security: [{ BearerAuth: [] }],
    request: {
      query: z.object({
        libraryId: z.string().uuid().optional(),
        source: z.enum(['library', 'inbox']).optional(),
      }),
      body: {
        content: {
          'application/json': {
            schema: z.object({
              bookIds: z.array(z.string().uuid()).min(1).max(5000).optional(),
            }),
          },
        },
        required: false,
      },
    },
    responses: {
      200: {
        description: 'Permanent deletion results',
        content: {
          'application/json': {
            schema: z.object({
              deletedCount: z.number().int().nonnegative(),
              filesDeletedCount: z.number().int().nonnegative(),
              deletedBookIds: z.array(z.string().uuid()),
              warnings: z.array(z.string()),
            }),
          },
        },
      },
      401: {
        description: 'Unauthorized',
        content: { 'application/json': { schema: ErrorSchema } },
      },
      403: {
        description: 'Admin privileges required',
        content: { 'application/json': { schema: ErrorSchema } },
      },
    },
  });

  const updateRecycleBinSettingsRoute = createRoute({
    method: 'patch',
    path: '/recycle-bin/settings',
    tags: ['Admin'],
    summary: 'Update Recycle Bin auto-purge retention policy (admin only)',
    security: [{ BearerAuth: [] }],
    request: {
      body: {
        content: {
          'application/json': {
            schema: z.object({
              retentionDays: z.number().int().min(0).max(MAX_RECYCLE_BIN_RETENTION_DAYS),
            }),
          },
        },
        required: true,
      },
    },
    responses: {
      200: {
        description: 'Updated Recycle Bin settings',
        content: {
          'application/json': {
            schema: z.object({
              retentionDays: z.number().int().nonnegative(),
            }),
          },
        },
      },
      401: {
        description: 'Unauthorized',
        content: { 'application/json': { schema: ErrorSchema } },
      },
      403: {
        description: 'Admin privileges required',
        content: { 'application/json': { schema: ErrorSchema } },
      },
    },
  });

  router.openapi(listRecycleBinRoute, (c) => {
    const { libraryId, source } = c.req.valid('query');
    return c.json(listRecycledBooks(deps, { libraryId, source }), 200);
  });

  router.openapi(restoreRecycleBinRoute, (c) => {
    const { bookIds } = c.req.valid('json');
    const auth = c.get('auth');
    return c.json(
      restoreRecycledBooks(
        deps,
        bookIds,
        auth ? { userId: auth.userId, username: auth.username } : null
      ),
      200
    );
  });

  router.openapi(deleteRecycleBinRoute, (c) => {
    const { libraryId, source } = c.req.valid('query');
    const body = c.req.valid('json');
    if (body?.bookIds && body.bookIds.length > 0) {
      return c.json(permanentlyDeleteRecycledBooks(deps, body.bookIds), 200);
    }
    return c.json(emptyRecycleBin(deps, { libraryId, source }), 200);
  });

  router.openapi(updateRecycleBinSettingsRoute, (c) => {
    const { retentionDays } = c.req.valid('json');
    const saved = setRecycleBinRetentionDays(deps.db, retentionDays);
    return c.json({ retentionDays: saved }, 200);
  });

  const streamRecycledInboxParams = z.object({
    id: z.string().uuid(),
  });

  const streamRecycledInboxQuery = z.object({
    track: z.coerce.number().int().min(0).optional().default(0),
  });

  const streamRecycledInboxResponses = {
    200: { description: 'Full audio stream' },
    206: { description: 'Partial audio stream (Range request)' },
    304: { description: 'Not Modified' },
    401: { description: 'Unauthorized', content: { 'application/json': { schema: ErrorSchema } } },
    403: {
      description: 'Admin privileges required',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    404: {
      description: 'Audio file not found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    416: { description: 'Range Not Satisfiable' },
  };

  const streamRecycledInboxGetRoute = createRoute({
    method: 'get',
    path: '/recycle-bin/inbox/{id}/stream',
    tags: ['Admin'],
    summary: 'Stream a preview audio file for a recycled inbox item (admin only)',
    security: [{ BearerAuth: [] }],
    request: { params: streamRecycledInboxParams, query: streamRecycledInboxQuery },
    responses: streamRecycledInboxResponses,
  });

  const streamRecycledInboxHeadRoute = createRoute({
    method: 'head',
    path: '/recycle-bin/inbox/{id}/stream',
    tags: ['Admin'],
    summary: 'Probe headers for a recycled inbox item preview audio file (admin only)',
    security: [{ BearerAuth: [] }],
    request: { params: streamRecycledInboxParams, query: streamRecycledInboxQuery },
    responses: streamRecycledInboxResponses,
  });

  async function handleRecycledInboxStream(c: Context<HonoEnv>, id: string, trackIndex: number) {
    const resolved = resolveRecycledInboxPreviewFile(deps, id, trackIndex);
    if (!resolved) {
      return c.json({ error: 'Audio preview not found' }, 404);
    }

    let st;
    try {
      st = statSync(resolved.filePath);
    } catch {
      return c.json({ error: 'Audio preview not found' }, 404);
    }
    if (!st.isFile()) {
      return c.json({ error: 'Audio preview not found' }, 404);
    }

    const etag = `"recycled-inbox-${id}-${trackIndex}-${st.size}-${Math.floor(st.mtimeMs)}"`;
    return serveAudioFile(c, {
      filePath: resolved.filePath,
      mimeType: resolved.mimeType,
      etag,
      lastModifiedMs: st.mtimeMs,
      filename: basename(resolved.filePath),
      download: false,
    });
  }

  router.openapi(streamRecycledInboxGetRoute, async (c) => {
    const { id } = c.req.valid('param');
    const { track } = c.req.valid('query');
    return handleRecycledInboxStream(c, id, track);
  });

  router.openapi(streamRecycledInboxHeadRoute, async (c) => {
    const { id } = c.req.valid('param');
    const { track } = c.req.valid('query');
    return handleRecycledInboxStream(c, id, track);
  });

  const recycledInboxPlaybackRoute = createRoute({
    method: 'get',
    path: '/recycle-bin/inbox/{id}/playback',
    tags: ['Admin'],
    summary: 'Get BookDetail-compatible playback metadata for a recycled inbox item (admin only)',
    security: [{ BearerAuth: [] }],
    request: { params: streamRecycledInboxParams },
    responses: {
      200: {
        description: 'Playback metadata for the recycled inbox item',
        content: {
          'application/json': {
            schema: z.record(z.string(), z.unknown()),
          },
        },
      },
      401: {
        description: 'Unauthorized',
        content: { 'application/json': { schema: ErrorSchema } },
      },
      403: {
        description: 'Admin privileges required',
        content: { 'application/json': { schema: ErrorSchema } },
      },
      404: {
        description: 'Recycled inbox item or audio not found',
        content: { 'application/json': { schema: ErrorSchema } },
      },
    },
  });

  router.openapi(recycledInboxPlaybackRoute, async (c) => {
    const { id } = c.req.valid('param');
    const detail = await getRecycledInboxPlaybackDetail(deps, id);
    if (!detail) {
      return c.json({ error: 'Recycled inbox item or audio not found' }, 404);
    }
    return c.json(detail, 200);
  });

  const recycledInboxCoverRoute = createRoute({
    method: 'get',
    path: '/recycle-bin/inbox/{id}/cover',
    tags: ['Admin'],
    summary: 'Get cover art for a recycled inbox item (sidecar or embedded, admin only)',
    security: [{ BearerAuth: [] }],
    request: { params: streamRecycledInboxParams },
    responses: {
      200: { description: 'Cover image bytes' },
      304: { description: 'Not Modified' },
      401: {
        description: 'Unauthorized',
        content: { 'application/json': { schema: ErrorSchema } },
      },
      403: {
        description: 'Admin privileges required',
        content: { 'application/json': { schema: ErrorSchema } },
      },
      404: {
        description: 'Cover not found',
        content: { 'application/json': { schema: ErrorSchema } },
      },
    },
  });

  router.openapi(recycledInboxCoverRoute, async (c) => {
    const { id } = c.req.valid('param');
    const cover = await resolveRecycledInboxCover(deps, id);
    if (!cover) {
      return c.json({ error: 'Cover not found' }, 404);
    }

    const ifNoneMatch = c.req.header('if-none-match');
    if (ifNoneMatch && ifNoneMatch.trim() === cover.etag) {
      return c.body(null, 304, {
        ETag: cover.etag,
        'Cache-Control': 'private, max-age=3600',
      });
    }

    return c.body(new Uint8Array(cover.bytes), 200, {
      'Content-Type': cover.mimeType,
      'Content-Length': String(cover.bytes.byteLength),
      ETag: cover.etag,
      'Cache-Control': 'private, max-age=3600',
    });
  });

  // ── Server Logs ─────────────────────────────────────────────────────────────
  const ServerLogEntrySchema = z.object({
    seq: z.number().int(),
    timestamp: z.string(),
    level: z.enum(['debug', 'info', 'warn', 'error']),
    scope: z.string(),
    message: z.string(),
  });

  const getServerLogsRoute = createRoute({
    method: 'get',
    path: '/logs',
    tags: ['Admin'],
    summary: 'Query buffered server logs (admin only)',
    security: [{ BearerAuth: [] }],
    request: {
      query: z.object({
        level: z.enum(['debug', 'info', 'warn', 'error']).optional(),
        scope: z.string().optional(),
        q: z.string().optional(),
        afterSeq: z.coerce.number().int().min(0).optional(),
        limit: z.coerce.number().int().min(1).max(2000).optional(),
      }),
    },
    responses: {
      200: {
        description: 'Buffered server log entries',
        content: {
          'application/json': {
            schema: z.object({
              entries: z.array(ServerLogEntrySchema),
              totalBuffered: z.number().int(),
              scopes: z.array(z.string()),
              latestSeq: z.number().int(),
            }),
          },
        },
      },
      401: {
        description: 'Unauthorized',
        content: { 'application/json': { schema: ErrorSchema } },
      },
      403: {
        description: 'Admin privileges required',
        content: { 'application/json': { schema: ErrorSchema } },
      },
    },
  });

  const clearServerLogsRoute = createRoute({
    method: 'delete',
    path: '/logs',
    tags: ['Admin'],
    summary: 'Clear buffered server logs (admin only)',
    security: [{ BearerAuth: [] }],
    responses: {
      200: {
        description: 'Buffer cleared',
        content: { 'application/json': { schema: z.object({ cleared: z.boolean() }) } },
      },
      401: {
        description: 'Unauthorized',
        content: { 'application/json': { schema: ErrorSchema } },
      },
      403: {
        description: 'Admin privileges required',
        content: { 'application/json': { schema: ErrorSchema } },
      },
    },
  });

  router.openapi(getServerLogsRoute, (c) => {
    const query = c.req.valid('query');
    const result = getServerLogBuffer().query({
      level: query.level,
      scope: query.scope,
      q: query.q,
      afterSeq: query.afterSeq,
      limit: query.limit,
    });
    return c.json(result, 200);
  });

  router.openapi(clearServerLogsRoute, (c) => {
    getServerLogBuffer().clear();
    return c.json({ cleared: true }, 200);
  });

  router.get('/logs/download', (_c) => {
    const text = formatServerLogsAsText(getServerLogBuffer().getAll());
    return new Response(`${text}\n`, {
      status: 200,
      headers: {
        'Content-Type': 'text/plain; charset=utf-8',
        'Content-Disposition': 'attachment; filename="audiobook-server.log"',
        'Cache-Control': 'no-store',
      },
    });
  });

  const MemorySampleSchema = z.object({
    timestamp: z.string(),
    rssBytes: z.number(),
    heapUsedBytes: z.number(),
    containerCurrentBytes: z.number().nullable(),
  });

  const getSystemDiagnosticsRoute = createRoute({
    method: 'get',
    path: '/system',
    tags: ['Admin'],
    summary: 'Get live server memory and runtime diagnostics (admin only)',
    security: [{ BearerAuth: [] }],
    responses: {
      200: {
        description: 'Live server memory and runtime diagnostics',
        content: {
          'application/json': {
            schema: z.object({
              timestamp: z.string(),
              uptimeSec: z.number(),
              runtime: z.object({
                bunVersion: z.string(),
                platform: z.string(),
                arch: z.string(),
              }),
              process: z.object({
                rssBytes: z.number(),
                peakRssBytes: z.number(),
                heapUsedBytes: z.number(),
                heapTotalBytes: z.number(),
                externalBytes: z.number(),
                arrayBuffersBytes: z.number(),
              }),
              container: z.object({
                currentBytes: z.number().nullable(),
                limitBytes: z.number().nullable(),
                peakBytes: z.number().nullable(),
              }),
              host: z.object({
                totalBytes: z.number(),
                freeBytes: z.number(),
              }),
              history: z.array(MemorySampleSchema),
            }),
          },
        },
      },
      401: {
        description: 'Unauthorized',
        content: { 'application/json': { schema: ErrorSchema } },
      },
      403: {
        description: 'Admin privileges required',
        content: { 'application/json': { schema: ErrorSchema } },
      },
    },
  });

  router.openapi(getSystemDiagnosticsRoute, (c) => {
    const snapshot = getSystemDiagnosticsTracker().getSnapshot();
    return c.json(snapshot, 200);
  });

  return router;
}
