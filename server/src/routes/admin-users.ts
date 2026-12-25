import { createRoute, type OpenAPIHono, z } from '@hono/zod-openapi';
import { and, asc, count, eq, inArray, isNull, ne } from 'drizzle-orm';
import {
  libraries,
  sessions,
  ssoProviders,
  userIdentities,
  userLibraries,
  users,
} from '../db/schema';
import { generateId } from '../lib/crypto';
import { loadAllowedLibraryIdsMap, loadUserAllowedLibraryIds } from '../lib/permissions';
import { invalidateAuthCacheForUser } from '../middleware/auth';
import type { AppDependencies, HonoEnv } from '../types';
import { type SerializedUserSsoIdentity, serializeUser } from './auth';
import { ErrorSchema, UserSchema } from './schemas';

const listUsersRoute = createRoute({
  method: 'get',
  path: '/users',
  tags: ['Admin'],
  summary: 'List all user accounts (admin only)',
  security: [{ BearerAuth: [] }],
  request: {
    query: z.object({
      limit: z.coerce.number().int().min(1).max(500).optional(),
      offset: z.coerce.number().int().min(0).optional(),
    }),
  },
  responses: {
    200: {
      description: 'Users list',
      content: {
        'application/json': {
          schema: z.object({
            users: z.array(UserSchema),
            total: z.number().int(),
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
    409: {
      description: 'Email already in use',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
});

export function registerAdminUserRoutes(router: OpenAPIHono<HonoEnv>, deps: AppDependencies) {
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
    const { limit, offset } = c.req.valid('query');
    const allRows = deps.db.select().from(users).orderBy(asc(users.createdAt)).all();
    const total = allRows.length;
    const start = offset ?? 0;
    const rows = limit !== undefined ? allRows.slice(start, start + limit) : allRows.slice(start);
    const ids = rows.map((u) => u.id);
    const allowedMap = loadAllowedLibraryIdsMap(deps.db, ids);
    const identitiesMap = loadSsoIdentitiesMap(ids);

    return c.json(
      {
        users: rows.map((u) =>
          serializeUser(u, allowedMap.get(u.id) ?? [], false, identitiesMap.get(u.id) ?? [])
        ),
        total,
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
      | { status: 'conflict'; error: string }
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
            return { status: 'conflict', error: 'A user with that email already exists' };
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

      if (!nextIsActive || body.password || body.clearPassword) {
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
    if (outcome.status === 'conflict') {
      return c.json({ error: outcome.error }, 409);
    }
    if (outcome.status === 'bad_request') {
      return c.json({ error: outcome.error }, 400);
    }

    invalidateAuthCacheForUser(outcome.user.id);
    deps.events.emitUserUpdated(outcome.user.id, outcome.user.isActive);
    if (!outcome.user.isActive || body.password || body.clearPassword) {
      deps.events.emitSessionRevoked(outcome.user.id);
    }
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
}
