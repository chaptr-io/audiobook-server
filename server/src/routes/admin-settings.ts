import { createRoute, type OpenAPIHono, z } from '@hono/zod-openapi';
import { count, eq } from 'drizzle-orm';
import { ssoProviders } from '../db/schema';
import {
  getAllowRegistration,
  getAutoMatchSettings,
  getBookHistoryEnabled,
  getDefaultOrganizationConfig,
  getDisableLocalLogin,
  getGoogleBooksSettingsSummary,
  getScanUsePathFallback,
  getWriteSidecarCover,
  getWriteSidecarMetadata,
  setAllowRegistration,
  setAutoMatchSettings,
  setBookHistoryEnabled,
  setDefaultOrganizationConfig,
  setDisableLocalLogin,
  setGoogleBooksApiKey,
  setScanUsePathFallback,
  setWriteSidecarCover,
  setWriteSidecarMetadata,
} from '../lib/app-settings';
import { METADATA_PROVIDERS } from '../lib/metadata-providers';
import { getBookHistoryStats } from '../services/book-history';
import type { AppDependencies, HonoEnv } from '../types';
import {
  AdminSettingsSchema,
  ErrorSchema,
  LibraryOrganizationConfigSchema,
  UpdateAdminSettingsSchema,
} from './schemas';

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

const GoogleBooksSettingsSummarySchema = z.object({
  hasApiKey: z.boolean(),
  configured: z.boolean(),
  source: z.enum(['db', 'env', 'none']),
});

const getGoogleBooksSettingsRoute = createRoute({
  method: 'get',
  path: '/google-books-settings',
  tags: ['Admin'],
  summary: 'Get Google Books metadata provider configuration summary (admin only)',
  security: [{ BearerAuth: [] }],
  responses: {
    200: {
      description: 'Google Books settings summary',
      content: { 'application/json': { schema: GoogleBooksSettingsSummarySchema } },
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

const updateGoogleBooksSettingsRoute = createRoute({
  method: 'put',
  path: '/google-books-settings',
  tags: ['Admin'],
  summary: 'Update Google Books API key (admin only)',
  security: [{ BearerAuth: [] }],
  request: {
    body: {
      required: true,
      content: {
        'application/json': {
          schema: z.object({
            apiKey: z.string().max(512).optional(),
            clear: z.boolean().optional(),
          }),
        },
      },
    },
  },
  responses: {
    200: {
      description: 'Updated Google Books settings summary',
      content: { 'application/json': { schema: GoogleBooksSettingsSummarySchema } },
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

const AutoMatchProviderEntrySchema = z.object({
  id: z.enum(METADATA_PROVIDERS),
  enabled: z.boolean(),
});

const EbookAutoMatchProviderEntrySchema = z.object({
  id: z.enum(['hardcover', 'itunes', 'google_books', 'open_library']),
  enabled: z.boolean(),
});

const AutoMatchSettingsSchema = z.object({
  providers: z.array(AutoMatchProviderEntrySchema).min(1),
  ebookProviders: z.array(EbookAutoMatchProviderEntrySchema).min(1),
  enrichAudibleWithAudnexus: z.boolean(),
  minConfidence: z.number().int().min(40).max(95),
  confidentMatchThreshold: z.number().int().min(50).max(95),
});

const getAutoMatchSettingsRoute = createRoute({
  method: 'get',
  path: '/auto-match-settings',
  tags: ['Admin'],
  summary: 'Get Auto Match provider order and options (admin only)',
  security: [{ BearerAuth: [] }],
  responses: {
    200: {
      description: 'Auto Match settings',
      content: { 'application/json': { schema: AutoMatchSettingsSchema } },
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

const updateAutoMatchSettingsRoute = createRoute({
  method: 'put',
  path: '/auto-match-settings',
  tags: ['Admin'],
  summary: 'Update Auto Match provider order and options (admin only)',
  security: [{ BearerAuth: [] }],
  request: {
    body: {
      required: true,
      content: {
        'application/json': {
          schema: z.object({
            providers: z.array(AutoMatchProviderEntrySchema).min(1).optional(),
            ebookProviders: z.array(EbookAutoMatchProviderEntrySchema).min(1).optional(),
            enrichAudibleWithAudnexus: z.boolean().optional(),
            minConfidence: z.number().int().min(40).max(95).optional(),
            confidentMatchThreshold: z.number().int().min(50).max(95).optional(),
          }),
        },
      },
    },
  },
  responses: {
    200: {
      description: 'Updated Auto Match settings',
      content: { 'application/json': { schema: AutoMatchSettingsSchema } },
    },
    400: {
      description: 'Invalid Auto Match settings',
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

const getOrganizationSettingsRoute = createRoute({
  method: 'get',
  path: '/organization-settings',
  tags: ['Admin'],
  summary: 'Get server-default folder and file organization settings (admin only)',
  security: [{ BearerAuth: [] }],
  responses: {
    200: {
      description: 'Server-default organization config',
      content: { 'application/json': { schema: LibraryOrganizationConfigSchema } },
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

const updateOrganizationSettingsRoute = createRoute({
  method: 'put',
  path: '/organization-settings',
  tags: ['Admin'],
  summary: 'Update server-default folder and file organization settings (admin only)',
  security: [{ BearerAuth: [] }],
  request: {
    body: {
      required: true,
      content: {
        'application/json': {
          schema: LibraryOrganizationConfigSchema.partial(),
        },
      },
    },
  },
  responses: {
    200: {
      description: 'Updated server-default organization config',
      content: { 'application/json': { schema: LibraryOrganizationConfigSchema } },
    },
    400: {
      description: 'Invalid organization template',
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

export function registerAdminSettingsRoutes(router: OpenAPIHono<HonoEnv>, deps: AppDependencies) {
  router.openapi(getSettingsRoute, (c) => {
    return c.json(
      {
        allowRegistration: getAllowRegistration(deps.db, deps.config),
        disableLocalLogin: getDisableLocalLogin(deps.db),
        bookHistoryEnabled: getBookHistoryEnabled(deps.db),
        bookHistoryStats: getBookHistoryStats(deps.db),
        scanUsePathFallback: getScanUsePathFallback(deps.db, deps.config),
        writeSidecarMetadata: getWriteSidecarMetadata(deps.db),
        writeSidecarCover: getWriteSidecarCover(deps.db),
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
    if (body.scanUsePathFallback !== undefined && deps.config.NODE_ENV !== 'production') {
      setScanUsePathFallback(deps.db, body.scanUsePathFallback);
    }
    if (body.writeSidecarMetadata !== undefined) {
      setWriteSidecarMetadata(deps.db, body.writeSidecarMetadata);
    }
    if (body.writeSidecarCover !== undefined) {
      setWriteSidecarCover(deps.db, body.writeSidecarCover);
    }
    return c.json(
      {
        allowRegistration: getAllowRegistration(deps.db, deps.config),
        disableLocalLogin: getDisableLocalLogin(deps.db),
        bookHistoryEnabled: getBookHistoryEnabled(deps.db),
        bookHistoryStats: getBookHistoryStats(deps.db),
        scanUsePathFallback: getScanUsePathFallback(deps.db, deps.config),
        writeSidecarMetadata: getWriteSidecarMetadata(deps.db),
        writeSidecarCover: getWriteSidecarCover(deps.db),
      },
      200
    );
  });

  router.openapi(getGoogleBooksSettingsRoute, (c) => {
    return c.json(getGoogleBooksSettingsSummary(deps.db, deps.config), 200);
  });

  router.openapi(updateGoogleBooksSettingsRoute, (c) => {
    const body = c.req.valid('json');
    const summary = setGoogleBooksApiKey(deps.db, deps.config, body);
    return c.json(summary, 200);
  });

  router.openapi(getAutoMatchSettingsRoute, (c) => {
    return c.json(getAutoMatchSettings(deps.db), 200);
  });

  router.openapi(updateAutoMatchSettingsRoute, (c) => {
    const body = c.req.valid('json');
    if (body.providers && !body.providers.some((p) => p.enabled)) {
      return c.json({ error: 'At least one metadata provider must be enabled' }, 400);
    }
    if (body.ebookProviders && !body.ebookProviders.some((p) => p.enabled)) {
      return c.json({ error: 'At least one ebook metadata provider must be enabled' }, 400);
    }
    const updated = setAutoMatchSettings(deps.db, body);
    return c.json(updated, 200);
  });

  router.openapi(getOrganizationSettingsRoute, (c) => {
    return c.json(getDefaultOrganizationConfig(deps.db), 200);
  });

  router.openapi(updateOrganizationSettingsRoute, (c) => {
    const body = c.req.valid('json');
    try {
      const updated = setDefaultOrganizationConfig(deps.db, body);
      return c.json(updated, 200);
    } catch (err) {
      return c.json(
        { error: err instanceof Error ? err.message : 'Invalid organization settings' },
        400
      );
    }
  });
}
