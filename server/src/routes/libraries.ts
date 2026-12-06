import { existsSync, statSync } from 'node:fs';
import { createRoute, OpenAPIHono, z } from '@hono/zod-openapi';
import { asc, eq } from 'drizzle-orm';
import { libraries, libraryFolders } from '../db/schema';
import { generateId } from '../lib/crypto';
import { computeWeakEtag, isNotModified } from '../lib/etag';
import {
  DEFAULT_LIBRARY_ORGANIZATION_CONFIG,
  mergeLibraryOrganizationConfig,
  parseLibraryOrganizationConfig,
  serializeLibraryOrganizationConfig,
  validateDistinctTitleFilters,
  validateLibraryOrganizationConfig,
} from '../lib/organizer-template';
import { canAccessLibrary, getAccessScopeEtagKey } from '../lib/permissions';
import { createAuthMiddleware, requireAdmin } from '../middleware/auth';
import {
  deleteLibraryFolderWithCleanup,
  deleteLibraryWithCleanup,
  getLibraryWithStats,
  LIBRARY_ICONS,
  listLibrariesWithStats,
  METADATA_PRECEDENCE_VALUES,
  normalizeClientPath,
  normalizeFolderPath,
} from '../services/libraries';
import type { AppDependencies, HonoEnv } from '../types';
import {
  ErrorSchema,
  LibraryOrganizationConfigPatchSchema,
  LibrarySummarySchema,
  ScanRunSchema,
} from './schemas';

const idParam = z.object({ id: z.string().uuid() });
const iconSchema = z.enum(LIBRARY_ICONS);
const metadataPrecedenceSchema = z.enum(METADATA_PRECEDENCE_VALUES);

const CreateLibraryBodySchema = z
  .object({
    name: z.string().trim().min(1, 'Library name is required').max(120),
    icon: iconSchema.optional().default('headphones'),
    metadataPrecedence: metadataPrecedenceSchema.optional().default('sidecar_first'),
    usePathFallback: z.boolean().optional().default(true),
    showSubtitleUnderTitle: z.boolean().optional().default(false),
    organization: LibraryOrganizationConfigPatchSchema.optional(),
    folders: z
      .array(
        z.object({
          fullPath: z.string().trim().min(1, 'Folder path is required').max(2000),
          clientPath: z.string().max(2000).nullable().optional(),
        })
      )
      .min(1, 'At least one folder is required'),
  })
  .openapi('CreateLibraryRequest');

const UpdateLibraryBodySchema = z
  .object({
    name: z.string().trim().min(1).max(120).optional(),
    icon: iconSchema.optional(),
    metadataPrecedence: metadataPrecedenceSchema.optional(),
    usePathFallback: z.boolean().optional(),
    showSubtitleUnderTitle: z.boolean().optional(),
    organization: LibraryOrganizationConfigPatchSchema.optional(),
    folders: z
      .array(
        z.object({
          id: z.string().uuid().optional(),
          fullPath: z.string().trim().min(1).max(2000),
          clientPath: z.string().max(2000).nullable().optional(),
        })
      )
      .min(1, 'At least one folder is required')
      .optional(),
  })
  .openapi('UpdateLibraryRequest');

const ReorderLibrariesBodySchema = z
  .object({
    libraryIds: z.array(z.string().uuid()).min(1),
  })
  .openapi('ReorderLibrariesRequest');

const listLibrariesRoute = createRoute({
  method: 'get',
  path: '/',
  tags: ['Libraries'],
  summary: 'List all configured libraries in display order',
  security: [{ BearerAuth: [] }],
  responses: {
    200: {
      description: 'Libraries list',
      content: {
        'application/json': {
          schema: z.object({
            items: z.array(LibrarySummarySchema),
          }),
        },
      },
    },
    304: { description: 'Not Modified' },
    401: { description: 'Unauthorized', content: { 'application/json': { schema: ErrorSchema } } },
  },
});

const getLibraryRoute = createRoute({
  method: 'get',
  path: '/{id}',
  tags: ['Libraries'],
  summary: 'Get a single library with its folders and book count',
  security: [{ BearerAuth: [] }],
  request: { params: idParam },
  responses: {
    200: {
      description: 'Library details',
      content: { 'application/json': { schema: LibrarySummarySchema } },
    },
    401: { description: 'Unauthorized', content: { 'application/json': { schema: ErrorSchema } } },
    404: {
      description: 'Library not found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const createLibraryRoute = createRoute({
  method: 'post',
  path: '/',
  tags: ['Libraries'],
  summary: 'Create a new audiobook library with one or more folders (admin only)',
  security: [{ BearerAuth: [] }],
  request: {
    body: {
      required: true,
      content: { 'application/json': { schema: CreateLibraryBodySchema } },
    },
  },
  responses: {
    201: {
      description: 'Library created',
      content: { 'application/json': { schema: LibrarySummarySchema } },
    },
    400: {
      description: 'Invalid input or folder path',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    401: { description: 'Unauthorized', content: { 'application/json': { schema: ErrorSchema } } },
    403: {
      description: 'Admin privileges required',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const reorderLibrariesRoute = createRoute({
  method: 'post',
  path: '/reorder',
  tags: ['Libraries'],
  summary: 'Reorder libraries display order (admin only)',
  security: [{ BearerAuth: [] }],
  request: {
    body: {
      required: true,
      content: { 'application/json': { schema: ReorderLibrariesBodySchema } },
    },
  },
  responses: {
    200: {
      description: 'Updated libraries order',
      content: {
        'application/json': {
          schema: z.object({
            items: z.array(LibrarySummarySchema),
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

const updateLibraryRoute = createRoute({
  method: 'patch',
  path: '/{id}',
  tags: ['Libraries'],
  summary: 'Update a library name, icon, or folders (admin only)',
  security: [{ BearerAuth: [] }],
  request: {
    params: idParam,
    body: {
      required: true,
      content: { 'application/json': { schema: UpdateLibraryBodySchema } },
    },
  },
  responses: {
    200: {
      description: 'Updated library',
      content: { 'application/json': { schema: LibrarySummarySchema } },
    },
    400: {
      description: 'Invalid input or folder path',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    401: { description: 'Unauthorized', content: { 'application/json': { schema: ErrorSchema } } },
    403: {
      description: 'Admin privileges required',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    404: {
      description: 'Library not found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    409: {
      description: 'Library is currently scanning',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const deleteLibraryRoute = createRoute({
  method: 'delete',
  path: '/{id}',
  tags: ['Libraries'],
  summary:
    'Delete a library and its indexed books from the database (admin only; files on disk untouched)',
  security: [{ BearerAuth: [] }],
  request: { params: idParam },
  responses: {
    200: {
      description: 'Library deleted',
      content: {
        'application/json': {
          schema: z.object({
            deleted: z.boolean(),
            id: z.string().uuid(),
          }),
        },
      },
    },
    401: { description: 'Unauthorized', content: { 'application/json': { schema: ErrorSchema } } },
    403: {
      description: 'Admin privileges required',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    404: {
      description: 'Library not found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    409: {
      description: 'Library is currently scanning',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const scanLibraryRoute = createRoute({
  method: 'post',
  path: '/{id}/scan',
  tags: ['Libraries'],
  summary: 'Trigger an incremental scan for a specific library (admin only)',
  security: [{ BearerAuth: [] }],
  request: {
    params: idParam,
    query: z.object({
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
    401: { description: 'Unauthorized', content: { 'application/json': { schema: ErrorSchema } } },
    403: {
      description: 'Admin privileges required',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    404: {
      description: 'Library not found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    409: {
      description: 'A scan or file organization job is already running for this library',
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
      description: 'Scan aborted by safety guardrail',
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

const cancelLibraryScanRoute = createRoute({
  method: 'post',
  path: '/{id}/scan/cancel',
  tags: ['Libraries'],
  summary: 'Cancel an in-progress scan for a specific library (admin only)',
  security: [{ BearerAuth: [] }],
  request: {
    params: idParam,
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
    401: { description: 'Unauthorized', content: { 'application/json': { schema: ErrorSchema } } },
    403: {
      description: 'Admin privileges required',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    404: {
      description: 'Library not found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    409: {
      description: 'No scan is currently running for this library',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

function validateDirectoryExists(dirPath: string): string | null {
  try {
    if (!existsSync(dirPath)) {
      return `Folder does not exist: ${dirPath}`;
    }
    const st = statSync(dirPath);
    if (!st.isDirectory()) {
      return `Path is not a directory: ${dirPath}`;
    }
    return null;
  } catch {
    return `Folder is unreadable: ${dirPath}`;
  }
}

export function createLibraryRoutes(deps: AppDependencies) {
  const router = new OpenAPIHono<HonoEnv>();
  const requireAuth = createAuthMiddleware(deps);

  router.use('*', requireAuth);

  // Admin-only mutations
  router.use('/', async (c, next) => {
    if (c.req.method === 'POST') return requireAdmin(c, next);
    return next();
  });
  router.use('/reorder', requireAdmin);
  router.use('/:id', async (c, next) => {
    if (c.req.method === 'PATCH' || c.req.method === 'DELETE') {
      return requireAdmin(c, next);
    }
    return next();
  });
  router.use('/:id/scan', requireAdmin);
  router.use('/:id/scan/cancel', requireAdmin);

  router.openapi(listLibrariesRoute, (c) => {
    const auth = c.get('auth');
    const items = listLibrariesWithStats(deps.db, deps.scanner.getRunningLibraryIds(), {
      includeClientPaths: auth.role === 'admin',
      allowedLibraryIds: auth.permissions.allowedLibraryIds,
      excludeExplicit: auth.role !== 'admin' && !auth.permissions.canAccessExplicit,
    });
    const etag = computeWeakEtag([
      'libraries-v1',
      getAccessScopeEtagKey(auth),
      JSON.stringify(items),
    ]);
    c.header('ETag', etag);
    c.header('Cache-Control', 'private, no-cache');
    if (isNotModified(c.req.header('if-none-match'), etag)) {
      return c.body(null, 304);
    }
    return c.json({ items }, 200);
  });

  router.openapi(reorderLibrariesRoute, (c) => {
    const { libraryIds } = c.req.valid('json');
    const existing = deps.db
      .select()
      .from(libraries)
      .orderBy(asc(libraries.displayOrder), asc(libraries.createdAt))
      .all();

    const existingIds = new Set(existing.map((l) => l.id));
    const ordered: string[] = [];
    const seen = new Set<string>();

    for (const id of libraryIds) {
      if (existingIds.has(id) && !seen.has(id)) {
        ordered.push(id);
        seen.add(id);
      }
    }
    for (const lib of existing) {
      if (!seen.has(lib.id)) {
        ordered.push(lib.id);
      }
    }

    const nowIso = new Date().toISOString();
    const tx = deps.sqlite.transaction(() => {
      for (let i = 0; i < ordered.length; i++) {
        deps.db
          .update(libraries)
          .set({ displayOrder: i, updatedAt: nowIso })
          .where(eq(libraries.id, ordered[i]!))
          .run();
      }
    });
    tx();

    deps.events.emitLibraryUpdated('libraries_changed');
    const items = listLibrariesWithStats(deps.db, deps.scanner.getRunningLibraryIds(), {
      includeClientPaths: true,
    });
    return c.json({ items }, 200);
  });

  router.openapi(createLibraryRoute, (c) => {
    const body = c.req.valid('json');

    let organizationConfigJson: string | null = null;
    if (body.organization !== undefined) {
      const filterErr = validateDistinctTitleFilters(body.organization.distinctTitleFilters);
      if (filterErr) {
        return c.json({ error: `Distinct title filters: ${filterErr}` }, 400);
      }
      const mergedOrg = mergeLibraryOrganizationConfig(
        DEFAULT_LIBRARY_ORGANIZATION_CONFIG,
        body.organization
      );
      const orgErr = validateLibraryOrganizationConfig(mergedOrg);
      if (orgErr) {
        return c.json({ error: orgErr }, 400);
      }
      organizationConfigJson = serializeLibraryOrganizationConfig(mergedOrg);
    }

    const normalizedFolders: Array<{ fullPath: string; clientPath: string | null }> = [];
    const seenPaths = new Set<string>();
    for (const f of body.folders) {
      const norm = normalizeFolderPath(f.fullPath);
      if (seenPaths.has(norm)) {
        return c.json({ error: `Duplicate folder path: ${norm}` }, 400);
      }
      const dirErr = validateDirectoryExists(norm);
      if (dirErr) {
        return c.json({ error: dirErr }, 400);
      }
      const clientRes = normalizeClientPath(f.clientPath);
      if (clientRes.error) {
        return c.json({ error: clientRes.error }, 400);
      }
      seenPaths.add(norm);
      normalizedFolders.push({ fullPath: norm, clientPath: clientRes.value });
    }

    const existing = deps.db.select({ displayOrder: libraries.displayOrder }).from(libraries).all();
    const nextOrder =
      existing.length > 0 ? Math.max(...existing.map((l) => l.displayOrder)) + 1 : 0;

    const libId = generateId();
    const nowIso = new Date().toISOString();

    const tx = deps.sqlite.transaction(() => {
      deps.db
        .insert(libraries)
        .values({
          id: libId,
          name: body.name,
          icon: body.icon,
          metadataPrecedence: body.metadataPrecedence,
          usePathFallback: body.usePathFallback,
          showSubtitleUnderTitle: body.showSubtitleUnderTitle,
          organizationConfigJson,
          displayOrder: nextOrder,
          createdAt: nowIso,
          updatedAt: nowIso,
        })
        .run();

      for (const folder of normalizedFolders) {
        deps.db
          .insert(libraryFolders)
          .values({
            id: generateId(),
            libraryId: libId,
            fullPath: folder.fullPath,
            clientPath: folder.clientPath,
            createdAt: nowIso,
          })
          .run();
      }
    });
    tx();

    deps.events.emitLibraryUpdated('libraries_changed', undefined, libId);
    const created = getLibraryWithStats(deps.db, libId, deps.scanner.getRunningLibraryIds(), {
      includeClientPaths: true,
    })!;
    return c.json(created, 201);
  });

  router.openapi(getLibraryRoute, (c) => {
    const auth = c.get('auth');
    const { id } = c.req.valid('param');
    if (!canAccessLibrary(auth, id)) {
      return c.json({ error: 'Library not found' }, 404);
    }
    const lib = getLibraryWithStats(deps.db, id, deps.scanner.getRunningLibraryIds(), {
      includeClientPaths: auth.role === 'admin',
      excludeExplicit: auth.role !== 'admin' && !auth.permissions.canAccessExplicit,
    });
    if (!lib) {
      return c.json({ error: 'Library not found' }, 404);
    }
    return c.json(lib, 200);
  });

  router.openapi(updateLibraryRoute, (c) => {
    const { id } = c.req.valid('param');
    const body = c.req.valid('json');

    const existing = deps.db.select().from(libraries).where(eq(libraries.id, id)).get();
    if (!existing) {
      return c.json({ error: 'Library not found' }, 404);
    }

    let nextOrganizationConfigJson = existing.organizationConfigJson;
    if (body.organization !== undefined) {
      const filterErr = validateDistinctTitleFilters(body.organization.distinctTitleFilters);
      if (filterErr) {
        return c.json({ error: `Distinct title filters: ${filterErr}` }, 400);
      }
      const currentOrg = parseLibraryOrganizationConfig(existing.organizationConfigJson);
      const mergedOrg = mergeLibraryOrganizationConfig(currentOrg, body.organization);
      const orgErr = validateLibraryOrganizationConfig(mergedOrg);
      if (orgErr) {
        return c.json({ error: orgErr }, 400);
      }
      nextOrganizationConfigJson = serializeLibraryOrganizationConfig(mergedOrg);
    }

    const existingFolders = deps.db
      .select()
      .from(libraryFolders)
      .where(eq(libraryFolders.libraryId, id))
      .orderBy(asc(libraryFolders.createdAt))
      .all();
    const existingById = new Map(existingFolders.map((f) => [f.id, f]));
    const existingByPath = new Map(existingFolders.map((f) => [f.fullPath, f]));

    const nowIso = new Date().toISOString();

    if (body.folders !== undefined) {
      const seenPaths = new Set<string>();
      const plannedFolders: Array<{
        matchedExistingId: string | null;
        fullPath: string;
        clientPath: string | null;
      }> = [];

      for (const f of body.folders) {
        const norm = normalizeFolderPath(f.fullPath);
        if (seenPaths.has(norm)) {
          return c.json({ error: `Duplicate folder path: ${norm}` }, 400);
        }
        seenPaths.add(norm);

        const matchedById = f.id ? existingById.get(f.id) : undefined;
        const matchedByPath = existingByPath.get(norm);
        const matched = matchedById ?? matchedByPath ?? null;

        // Validate disk existence for new or changed paths
        if (!matched || matched.fullPath !== norm) {
          const dirErr = validateDirectoryExists(norm);
          if (dirErr) {
            return c.json({ error: dirErr }, 400);
          }
        }

        let resolvedClientPath: string | null;
        if (f.clientPath === undefined) {
          resolvedClientPath = matched ? (matched.clientPath ?? null) : null;
        } else {
          const clientRes = normalizeClientPath(f.clientPath);
          if (clientRes.error) {
            return c.json({ error: clientRes.error }, 400);
          }
          resolvedClientPath = clientRes.value;
        }

        plannedFolders.push({
          matchedExistingId: matched?.id ?? null,
          fullPath: norm,
          clientPath: resolvedClientPath,
        });
      }

      const keptIds = new Set(
        plannedFolders.map((p) => p.matchedExistingId).filter((x): x is string => x !== null)
      );

      const hasStructuralFolderChange =
        plannedFolders.some((p) => {
          if (!p.matchedExistingId) return true;
          const old = existingById.get(p.matchedExistingId);
          return !old || old.fullPath !== p.fullPath;
        }) || existingFolders.some((oldFolder) => !keptIds.has(oldFolder.id));

      if (hasStructuralFolderChange && deps.scanner.isRunning(id)) {
        return c.json({ error: 'Cannot modify folders while this library is scanning' }, 409);
      }
      if (hasStructuralFolderChange && deps.batchJobs.isOrganizingLibrary(id)) {
        return c.json(
          { error: 'Cannot modify folders while file organization is in progress' },
          409
        );
      }

      // Delete removed folders (with cover + orphan cleanup)
      for (const oldFolder of existingFolders) {
        if (!keptIds.has(oldFolder.id)) {
          deleteLibraryFolderWithCleanup(deps.db, deps.sqlite, deps.config.coversDir, oldFolder.id);
        }
      }

      const tx = deps.sqlite.transaction(() => {
        for (const p of plannedFolders) {
          if (p.matchedExistingId) {
            const old = existingById.get(p.matchedExistingId);
            if (old && (old.fullPath !== p.fullPath || (old.clientPath ?? null) !== p.clientPath)) {
              deps.db
                .update(libraryFolders)
                .set({ fullPath: p.fullPath, clientPath: p.clientPath })
                .where(eq(libraryFolders.id, p.matchedExistingId))
                .run();
            }
          } else {
            deps.db
              .insert(libraryFolders)
              .values({
                id: generateId(),
                libraryId: id,
                fullPath: p.fullPath,
                clientPath: p.clientPath,
                createdAt: nowIso,
              })
              .run();
          }
        }

        deps.db
          .update(libraries)
          .set({
            name: body.name ?? existing.name,
            icon: body.icon ?? existing.icon,
            metadataPrecedence: body.metadataPrecedence ?? existing.metadataPrecedence,
            usePathFallback: body.usePathFallback ?? existing.usePathFallback,
            showSubtitleUnderTitle: body.showSubtitleUnderTitle ?? existing.showSubtitleUnderTitle,
            organizationConfigJson: nextOrganizationConfigJson,
            updatedAt: nowIso,
          })
          .where(eq(libraries.id, id))
          .run();
      });
      tx();
    } else {
      deps.db
        .update(libraries)
        .set({
          name: body.name ?? existing.name,
          icon: body.icon ?? existing.icon,
          metadataPrecedence: body.metadataPrecedence ?? existing.metadataPrecedence,
          usePathFallback: body.usePathFallback ?? existing.usePathFallback,
          showSubtitleUnderTitle: body.showSubtitleUnderTitle ?? existing.showSubtitleUnderTitle,
          organizationConfigJson: nextOrganizationConfigJson,
          updatedAt: nowIso,
        })
        .where(eq(libraries.id, id))
        .run();
    }

    deps.events.emitLibraryUpdated('libraries_changed', undefined, id);
    const updated = getLibraryWithStats(deps.db, id, deps.scanner.getRunningLibraryIds(), {
      includeClientPaths: true,
    })!;
    return c.json(updated, 200);
  });

  router.openapi(deleteLibraryRoute, (c) => {
    const { id } = c.req.valid('param');
    const existing = deps.db.select().from(libraries).where(eq(libraries.id, id)).get();
    if (!existing) {
      return c.json({ error: 'Library not found' }, 404);
    }

    if (deps.scanner.isRunning(id)) {
      return c.json({ error: 'Cannot delete a library while it is scanning' }, 409);
    }
    if (deps.batchJobs.isOrganizingLibrary(id)) {
      return c.json(
        { error: 'Cannot delete a library while file organization is in progress' },
        409
      );
    }

    deleteLibraryWithCleanup(deps.db, deps.sqlite, deps.config.coversDir, id);
    deps.events.emitLibraryUpdated('libraries_changed', undefined, id);
    return c.json({ deleted: true, id }, 200);
  });

  router.openapi(scanLibraryRoute, async (c) => {
    const auth = c.get('auth');
    const { id } = c.req.valid('param');
    const { force, async: isAsync } = c.req.valid('query');

    const existing = deps.db.select().from(libraries).where(eq(libraries.id, id)).get();
    if (!existing) {
      return c.json({ error: 'Library not found' }, 404);
    }

    if (deps.batchJobs.isOrganizingLibrary(id)) {
      return c.json({ error: 'Cannot scan library while file organization is in progress' }, 409);
    }

    const scanOpts = {
      libraryId: id,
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

  router.openapi(cancelLibraryScanRoute, async (c) => {
    const { id } = c.req.valid('param');

    const existing = deps.db.select().from(libraries).where(eq(libraries.id, id)).get();
    if (!existing) {
      return c.json({ error: 'Library not found' }, 404);
    }

    const result = await deps.scanner.cancelScan({ libraryId: id });
    if (result.outcome === 'cancelled') {
      return c.json(result.run, 200);
    }
    if (result.outcome === 'cancelling') {
      return c.json(result.run, 202);
    }
    return c.json({ error: 'No scan is currently running for this library' }, 409);
  });

  return router;
}
