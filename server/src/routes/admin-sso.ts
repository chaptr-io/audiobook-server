import { createRoute, OpenAPIHono, z } from '@hono/zod-openapi';
import { asc, count, eq } from 'drizzle-orm';
import { type SsoProviderRow, ssoProviders } from '../db/schema';
import { setDisableLocalLogin } from '../lib/app-settings';
import { encryptSecret, generateId } from '../lib/crypto';
import {
  discoverOidcProvider,
  type FetchLike,
  normalizeIssuerUrl,
  normalizeSlug,
  parseStringListJson,
  SSO_PROVIDER_PRESETS,
} from '../lib/oidc';
import { safeClientError } from '../lib/error-response';
import { getRequestOrigin } from '../lib/request-security';
import { createAuthMiddleware, requireAdmin } from '../middleware/auth';
import type { AppDependencies, HonoEnv } from '../types';
import { ErrorSchema } from './schemas';
import { SSO_CLIENT_SECRET_PURPOSE } from './sso';

const AdminSsoProviderSchema = z
  .object({
    id: z.string().uuid(),
    slug: z.string(),
    displayName: z.string(),
    preset: z.enum(SSO_PROVIDER_PRESETS),
    enabled: z.boolean(),
    displayOrder: z.number().int(),
    issuerUrl: z.string(),
    clientId: z.string(),
    hasClientSecret: z.boolean(),
    scopes: z.string(),
    autoRegister: z.boolean(),
    allowedEmails: z.array(z.string()),
    allowedDomains: z.array(z.string()),
    allowedGroups: z.array(z.string()),
    groupsClaim: z.string(),
    callbackUrl: z.string(),
    createdAt: z.string(),
    updatedAt: z.string(),
  })
  .openapi('AdminSsoProvider');

const CreateSsoProviderSchema = z
  .object({
    slug: z.string().trim().min(1).max(48),
    displayName: z.string().trim().min(1).max(80),
    preset: z.enum(SSO_PROVIDER_PRESETS).optional().default('generic'),
    enabled: z.boolean().optional().default(true),
    displayOrder: z.number().int().min(0).max(9999).optional().default(0),
    issuerUrl: z.string().trim().min(1).max(500),
    clientId: z.string().trim().min(1).max(256),
    clientSecret: z.string().max(1024).optional(),
    scopes: z.string().trim().min(1).max(256).optional().default('openid email profile'),
    autoRegister: z.boolean().optional().default(false),
    allowedEmails: z.array(z.string().trim().min(1).max(254)).max(500).optional().default([]),
    allowedDomains: z.array(z.string().trim().min(1).max(254)).max(200).optional().default([]),
    allowedGroups: z.array(z.string().trim().min(1).max(200)).max(200).optional().default([]),
    groupsClaim: z.string().trim().min(1).max(100).optional().default('groups'),
  })
  .openapi('CreateSsoProviderRequest');

const UpdateSsoProviderSchema = z
  .object({
    slug: z.string().trim().min(1).max(48).optional(),
    displayName: z.string().trim().min(1).max(80).optional(),
    preset: z.enum(SSO_PROVIDER_PRESETS).optional(),
    enabled: z.boolean().optional(),
    displayOrder: z.number().int().min(0).max(9999).optional(),
    issuerUrl: z.string().trim().min(1).max(500).optional(),
    clientId: z.string().trim().min(1).max(256).optional(),
    clientSecret: z.string().max(1024).optional(),
    clearClientSecret: z.boolean().optional(),
    scopes: z.string().trim().min(1).max(256).optional(),
    autoRegister: z.boolean().optional(),
    allowedEmails: z.array(z.string().trim().min(1).max(254)).max(500).optional(),
    allowedDomains: z.array(z.string().trim().min(1).max(254)).max(200).optional(),
    allowedGroups: z.array(z.string().trim().min(1).max(200)).max(200).optional(),
    groupsClaim: z.string().trim().min(1).max(100).optional(),
  })
  .openapi('UpdateSsoProviderRequest');

const DiscoverRequestSchema = z
  .object({
    issuerUrl: z.string().trim().min(1).max(500),
  })
  .openapi('DiscoverSsoProviderRequest');

const DiscoverResponseSchema = z
  .object({
    issuer: z.string(),
    authorizationEndpoint: z.string(),
    tokenEndpoint: z.string(),
    userinfoEndpoint: z.string().nullable(),
    jwksUri: z.string(),
  })
  .openapi('DiscoverSsoProviderResponse');

function serializeAdminProvider(row: SsoProviderRow, origin: string) {
  return {
    id: row.id,
    slug: row.slug,
    displayName: row.displayName,
    preset: row.preset,
    enabled: row.enabled,
    displayOrder: row.displayOrder,
    issuerUrl: row.issuerUrl,
    clientId: row.clientId,
    hasClientSecret: Boolean(row.clientSecretEncrypted),
    scopes: row.scopes,
    autoRegister: row.autoRegister,
    allowedEmails: parseStringListJson(row.allowedEmailsJson),
    allowedDomains: parseStringListJson(row.allowedDomainsJson),
    allowedGroups: parseStringListJson(row.allowedGroupsJson),
    groupsClaim: row.groupsClaim,
    callbackUrl: `${origin}/api/auth/sso/${encodeURIComponent(row.slug)}/callback`,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function normalizeStringList(items: string[]): string[] {
  return Array.from(new Set(items.map((s) => s.trim()).filter(Boolean)));
}

const listProvidersRoute = createRoute({
  method: 'get',
  path: '/providers',
  tags: ['Admin'],
  summary: 'List configured OIDC SSO providers (admin only)',
  security: [{ BearerAuth: [] }],
  responses: {
    200: {
      description: 'SSO providers',
      content: {
        'application/json': {
          schema: z.object({ providers: z.array(AdminSsoProviderSchema) }),
        },
      },
    },
  },
});

const createProviderRoute = createRoute({
  method: 'post',
  path: '/providers',
  tags: ['Admin'],
  summary: 'Create an OIDC SSO provider (admin only)',
  security: [{ BearerAuth: [] }],
  request: {
    body: {
      content: { 'application/json': { schema: CreateSsoProviderSchema } },
      required: true,
    },
  },
  responses: {
    201: {
      description: 'SSO provider created',
      content: { 'application/json': { schema: z.object({ provider: AdminSsoProviderSchema }) } },
    },
    400: {
      description: 'Invalid configuration',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    409: {
      description: 'Slug already exists',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const updateProviderRoute = createRoute({
  method: 'patch',
  path: '/providers/{id}',
  tags: ['Admin'],
  summary: 'Update an OIDC SSO provider (admin only)',
  security: [{ BearerAuth: [] }],
  request: {
    params: z.object({ id: z.string().uuid() }),
    body: {
      content: { 'application/json': { schema: UpdateSsoProviderSchema } },
      required: true,
    },
  },
  responses: {
    200: {
      description: 'SSO provider updated',
      content: { 'application/json': { schema: z.object({ provider: AdminSsoProviderSchema }) } },
    },
    400: {
      description: 'Invalid configuration',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    404: {
      description: 'Provider not found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    409: {
      description: 'Slug already exists',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const deleteProviderRoute = createRoute({
  method: 'delete',
  path: '/providers/{id}',
  tags: ['Admin'],
  summary: 'Delete an OIDC SSO provider (admin only)',
  security: [{ BearerAuth: [] }],
  request: {
    params: z.object({ id: z.string().uuid() }),
  },
  responses: {
    200: {
      description: 'SSO provider deleted',
      content: { 'application/json': { schema: z.object({ ok: z.boolean() }) } },
    },
    404: {
      description: 'Provider not found',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

const discoverProviderRoute = createRoute({
  method: 'post',
  path: '/providers/discover',
  tags: ['Admin'],
  summary: 'Test OIDC discovery against an issuer URL (admin only)',
  security: [{ BearerAuth: [] }],
  request: {
    body: {
      content: { 'application/json': { schema: DiscoverRequestSchema } },
      required: true,
    },
  },
  responses: {
    200: {
      description: 'Discovered OIDC endpoints',
      content: { 'application/json': { schema: DiscoverResponseSchema } },
    },
    400: {
      description: 'Discovery failed',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

export function createAdminSsoRoutes(deps: AppDependencies, fetchFn: FetchLike = fetch) {
  const router = new OpenAPIHono<HonoEnv>();
  const requireAuth = createAuthMiddleware(deps);

  router.use('*', requireAuth, requireAdmin);

  const ensureLocalLoginGuard = () => {
    const enabledCount =
      deps.db
        .select({ value: count() })
        .from(ssoProviders)
        .where(eq(ssoProviders.enabled, true))
        .get()?.value ?? 0;
    if (enabledCount === 0) {
      setDisableLocalLogin(deps.db, false);
    }
  };

  router.openapi(listProvidersRoute, (c) => {
    const origin = getRequestOrigin(c, deps.config);
    const rows = deps.db
      .select()
      .from(ssoProviders)
      .orderBy(asc(ssoProviders.displayOrder), asc(ssoProviders.displayName))
      .all();
    return c.json({ providers: rows.map((row) => serializeAdminProvider(row, origin)) }, 200);
  });

  router.openapi(discoverProviderRoute, async (c) => {
    const { issuerUrl } = c.req.valid('json');
    try {
      const doc = await discoverOidcProvider(issuerUrl, fetchFn, true);
      return c.json(
        {
          issuer: doc.issuer,
          authorizationEndpoint: doc.authorization_endpoint,
          tokenEndpoint: doc.token_endpoint,
          userinfoEndpoint: doc.userinfo_endpoint ?? null,
          jwksUri: doc.jwks_uri,
        },
        200
      );
    } catch (err) {
      return c.json(
        {
          error: safeClientError(err, 'OIDC discovery failed', {
            logContext: 'admin-sso-discover',
            nodeEnv: deps.config.NODE_ENV,
          }),
        },
        400
      );
    }
  });

  router.openapi(createProviderRoute, (c) => {
    const body = c.req.valid('json');
    const slug = normalizeSlug(body.slug);
    if (!slug) {
      return c.json({ error: 'Provider slug must contain at least one letter or number' }, 400);
    }

    let issuerUrl: string;
    try {
      issuerUrl = normalizeIssuerUrl(body.issuerUrl);
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : 'Invalid issuer URL' }, 400);
    }

    const existing = deps.db
      .select({ id: ssoProviders.id })
      .from(ssoProviders)
      .where(eq(ssoProviders.slug, slug))
      .get();
    if (existing) {
      return c.json({ error: `An SSO provider with slug "${slug}" already exists` }, 409);
    }

    const nowIso = new Date().toISOString();
    const trimmedSecret = body.clientSecret?.trim();
    const clientSecretEncrypted = trimmedSecret
      ? encryptSecret(trimmedSecret, deps.config.JWT_SECRET, SSO_CLIENT_SECRET_PURPOSE)
      : null;

    const row: SsoProviderRow = {
      id: generateId(),
      slug,
      displayName: body.displayName,
      preset: body.preset,
      enabled: body.enabled,
      displayOrder: body.displayOrder,
      issuerUrl,
      clientId: body.clientId,
      clientSecretEncrypted,
      scopes: body.scopes,
      autoRegister: body.autoRegister,
      allowedEmailsJson: JSON.stringify(normalizeStringList(body.allowedEmails)),
      allowedDomainsJson: JSON.stringify(normalizeStringList(body.allowedDomains)),
      allowedGroupsJson: JSON.stringify(normalizeStringList(body.allowedGroups)),
      groupsClaim: body.groupsClaim,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    deps.db.insert(ssoProviders).values(row).run();
    const origin = getRequestOrigin(c, deps.config);
    c.header('Location', `/api/admin/sso/providers/${row.id}`);
    return c.json({ provider: serializeAdminProvider(row, origin) }, 201);
  });

  router.openapi(updateProviderRoute, (c) => {
    const { id } = c.req.valid('param');
    const body = c.req.valid('json');

    const existing = deps.db.select().from(ssoProviders).where(eq(ssoProviders.id, id)).get();
    if (!existing) {
      return c.json({ error: 'SSO provider not found' }, 404);
    }

    let nextSlug = existing.slug;
    if (body.slug !== undefined) {
      nextSlug = normalizeSlug(body.slug);
      if (!nextSlug) {
        return c.json({ error: 'Provider slug must contain at least one letter or number' }, 400);
      }
      if (nextSlug !== existing.slug) {
        const conflict = deps.db
          .select({ id: ssoProviders.id })
          .from(ssoProviders)
          .where(eq(ssoProviders.slug, nextSlug))
          .get();
        if (conflict) {
          return c.json({ error: `An SSO provider with slug "${nextSlug}" already exists` }, 409);
        }
      }
    }

    let nextIssuerUrl = existing.issuerUrl;
    if (body.issuerUrl !== undefined) {
      try {
        nextIssuerUrl = normalizeIssuerUrl(body.issuerUrl);
      } catch (err) {
        return c.json({ error: err instanceof Error ? err.message : 'Invalid issuer URL' }, 400);
      }
    }

    let nextClientSecretEncrypted = existing.clientSecretEncrypted;
    if (body.clearClientSecret) {
      nextClientSecretEncrypted = null;
    } else if (body.clientSecret !== undefined && body.clientSecret.trim().length > 0) {
      nextClientSecretEncrypted = encryptSecret(
        body.clientSecret.trim(),
        deps.config.JWT_SECRET,
        SSO_CLIENT_SECRET_PURPOSE
      );
    }

    const nowIso = new Date().toISOString();
    deps.db
      .update(ssoProviders)
      .set({
        slug: nextSlug,
        displayName: body.displayName ?? existing.displayName,
        preset: body.preset ?? existing.preset,
        enabled: body.enabled ?? existing.enabled,
        displayOrder: body.displayOrder ?? existing.displayOrder,
        issuerUrl: nextIssuerUrl,
        clientId: body.clientId ?? existing.clientId,
        clientSecretEncrypted: nextClientSecretEncrypted,
        scopes: body.scopes ?? existing.scopes,
        autoRegister: body.autoRegister ?? existing.autoRegister,
        allowedEmailsJson:
          body.allowedEmails !== undefined
            ? JSON.stringify(normalizeStringList(body.allowedEmails))
            : existing.allowedEmailsJson,
        allowedDomainsJson:
          body.allowedDomains !== undefined
            ? JSON.stringify(normalizeStringList(body.allowedDomains))
            : existing.allowedDomainsJson,
        allowedGroupsJson:
          body.allowedGroups !== undefined
            ? JSON.stringify(normalizeStringList(body.allowedGroups))
            : existing.allowedGroupsJson,
        groupsClaim: body.groupsClaim ?? existing.groupsClaim,
        updatedAt: nowIso,
      })
      .where(eq(ssoProviders.id, id))
      .run();

    ensureLocalLoginGuard();

    const updated = deps.db.select().from(ssoProviders).where(eq(ssoProviders.id, id)).get()!;
    const origin = getRequestOrigin(c, deps.config);
    return c.json({ provider: serializeAdminProvider(updated, origin) }, 200);
  });

  router.openapi(deleteProviderRoute, (c) => {
    const { id } = c.req.valid('param');
    const existing = deps.db
      .select({ id: ssoProviders.id })
      .from(ssoProviders)
      .where(eq(ssoProviders.id, id))
      .get();
    if (!existing) {
      return c.json({ error: 'SSO provider not found' }, 404);
    }

    deps.db.delete(ssoProviders).where(eq(ssoProviders.id, id)).run();
    ensureLocalLoginGuard();
    return c.json({ ok: true }, 200);
  });

  return router;
}
