import { createRoute, type OpenAPIHono, z } from '@hono/zod-openapi';
import {
  exportUserData,
  importUserData,
  PortableBookRefSchema,
  UserDataExportV1Schema,
  type UserDataSyncCategory,
  UserDataSyncCategorySchema,
  UserDataSyncModeSchema,
} from '../../services/user-data-sync';
import type { AppDependencies, HonoEnv } from '../../types';
import { ErrorSchema } from '../schemas';
import { UserDataImportResultSchema } from './shared';

const MAX_IMPORT_DECOMPRESSED_BYTES = 50 * 1024 * 1024; // 50 MiB cap against gzip bombs

const ExportQuerySchema = z.object({
  categories: z.string().optional(),
  since: z.string().datetime({ offset: true }).optional(),
  download: z
    .enum(['true', 'false', '1', '0'])
    .optional()
    .transform((v) => v === 'true' || v === '1'),
});

const ImportBodySchema = z.object({
  snapshot: UserDataExportV1Schema,
  mode: UserDataSyncModeSchema.default('merge'),
  categories: z.array(UserDataSyncCategorySchema).min(1).optional(),
  dryRun: z.boolean().optional().default(false),
  expectAssetTransfers: z.boolean().optional().default(false),
});

const UserDataExportResponseSchema = UserDataExportV1Schema.extend({
  books: z.record(z.string(), PortableBookRefSchema),
}).openapi('UserDataExportSnapshot');

function parseCategoriesParam(raw: string | undefined): {
  categories: UserDataSyncCategory[] | undefined;
  invalid: string[];
} {
  if (!raw?.trim()) return { categories: undefined, invalid: [] };
  const parts = raw
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);
  const valid: UserDataSyncCategory[] = [];
  const invalid: string[] = [];
  for (const part of parts) {
    const parsed = UserDataSyncCategorySchema.safeParse(part);
    if (parsed.success) {
      if (!valid.includes(parsed.data)) valid.push(parsed.data);
    } else {
      invalid.push(part);
    }
  }
  return { categories: valid.length > 0 ? valid : undefined, invalid };
}

const exportRoute = createRoute({
  method: 'get',
  path: '/export',
  tags: ['User Data Sync'],
  summary: 'Export portable user-specific metadata snapshot',
  security: [{ BearerAuth: [] }],
  request: {
    query: ExportQuerySchema,
  },
  responses: {
    200: {
      description: 'Portable user data export snapshot (JSON)',
      content: { 'application/json': { schema: UserDataExportResponseSchema } },
    },
    400: {
      description: 'Invalid categories parameter',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    401: {
      description: 'Unauthorized',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const importRoute = createRoute({
  method: 'post',
  path: '/import',
  tags: ['User Data Sync'],
  summary: 'Import or preview (dryRun) a portable user-specific metadata snapshot',
  security: [{ BearerAuth: [] }],
  request: {
    body: {
      required: true,
      content: { 'application/json': { schema: ImportBodySchema } },
    },
  },
  responses: {
    200: {
      description: 'Import or dry-run preview summary',
      content: { 'application/json': { schema: UserDataImportResultSchema } },
    },
    400: {
      description: 'Invalid snapshot or options',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    401: {
      description: 'Unauthorized',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

export function registerLocalSyncRoutes(router: OpenAPIHono<HonoEnv>, deps: AppDependencies) {
  // Transparently decompress additive `Content-Encoding: gzip` bodies on POST /import
  // with a strict decompressed size limit to guard against gzip bombs.
  router.use('/import', async (c, next) => {
    const contentEncoding = (c.req.header('content-encoding') ?? '').toLowerCase();
    if (c.req.method === 'POST' && contentEncoding.includes('gzip')) {
      let compressed: Uint8Array;
      try {
        // Read directly from c.req.raw so Hono's c.req.bodyCache isn't populated with compressed bytes
        compressed = new Uint8Array(await c.req.raw.arrayBuffer());
      } catch {
        return c.json({ error: 'Failed to read compressed import payload' }, 400);
      }
      let decompressed: Uint8Array;
      try {
        // Use streaming DecompressionStream with hard byte cap so gzip bombs abort early
        const stream = new Response(Buffer.from(compressed)).body!.pipeThrough(
          new DecompressionStream('gzip')
        );
        const reader = stream.getReader();
        const chunks: Uint8Array[] = [];
        let totalBytes = 0;
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value && value.byteLength > 0) {
            totalBytes += value.byteLength;
            if (totalBytes > MAX_IMPORT_DECOMPRESSED_BYTES) {
              await reader.cancel().catch(() => {});
              return c.json(
                { error: 'Decompressed import payload exceeds maximum allowed size (50 MiB)' },
                413
              );
            }
            chunks.push(value);
          }
        }
        decompressed = new Uint8Array(totalBytes);
        let offset = 0;
        for (const chunk of chunks) {
          decompressed.set(chunk, offset);
          offset += chunk.byteLength;
        }
      } catch {
        return c.json({ error: 'Invalid gzip-encoded import payload' }, 400);
      }
      const nextHeaders = new Headers(c.req.raw.headers);
      nextHeaders.delete('content-encoding');
      nextHeaders.set('content-length', String(decompressed.byteLength));
      if (!nextHeaders.has('content-type')) {
        nextHeaders.set('content-type', 'application/json');
      }
      const rebuilt = new Request(c.req.raw.url, {
        method: c.req.raw.method,
        headers: nextHeaders,
        body: Buffer.from(decompressed),
      });
      c.req.raw = rebuilt;
      delete (c.req.bodyCache as Record<string, unknown>).arrayBuffer;
      delete (c.req.bodyCache as Record<string, unknown>).text;
      delete (c.req.bodyCache as Record<string, unknown>).json;
    }
    return next();
  });

  router.openapi(exportRoute, async (c) => {
    const auth = c.get('auth');
    const query = c.req.valid('query');
    const { categories, invalid } = parseCategoriesParam(query.categories);
    if (invalid.length > 0) {
      return c.json({ error: `Unknown export categories: ${invalid.join(', ')}` }, 400);
    }
    const snapshot = await exportUserData(deps, auth.userId, {
      categories,
      since: query.since,
    });
    c.header('X-Sync-Gzip-Import', '1');

    if (query.download) {
      const safeUser = auth.username.replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 40) || 'user';
      const dateStr = new Date().toISOString().slice(0, 10);
      c.header(
        'Content-Disposition',
        `attachment; filename="audiobook-user-data-${safeUser}-${dateStr}.json"`
      );
      c.header('Cache-Control', 'no-store');
    }

    return c.json(snapshot, 200);
  });

  router.openapi(importRoute, async (c) => {
    const auth = c.get('auth');
    const body = c.req.valid('json');
    const lock = !body.dryRun
      ? deps.batchJobs.tryAcquireSyncMutation({ kind: 'user_data_import' })
      : null;
    if (lock && !lock.ok) {
      return c.json({ error: lock.reason }, 409 as never);
    }
    try {
      const result = await importUserData(deps, auth.userId, body.snapshot, {
        mode: body.mode,
        categories: body.categories,
        dryRun: body.dryRun,
        expectAssetTransfers: body.expectAssetTransfers,
        auth,
        sessionId: auth.sessionId,
        actorUsername: auth.username,
        sourceLabel: `JSON (${body.snapshot.source.username})`,
      });
      return c.json(result, 200);
    } finally {
      lock?.release();
    }
  });
}
