import { z } from '@hono/zod-openapi';

export const ErrorSchema = z
  .object({
    error: z.string(),
  })
  .openapi('Error');

export const UserPermissionsSchema = z
  .object({
    canAccessAllLibraries: z.boolean(),
    canDownload: z.boolean(),
    canAccessExplicit: z.boolean(),
    allowedLibraryIds: z.array(z.string().uuid()),
  })
  .openapi('UserPermissions');

export const UserSsoIdentitySchema = z
  .object({
    id: z.string().uuid(),
    providerId: z.string().uuid(),
    providerSlug: z.string(),
    providerName: z.string(),
    providerPreset: z.enum(['google', 'pocket_id', 'authentik', 'generic']),
    subject: z.string(),
    email: z.string().nullable(),
    createdAt: z.string(),
    lastLoginAt: z.string(),
  })
  .openapi('UserSsoIdentity');

export const UserSchema = z
  .object({
    id: z.string().uuid(),
    username: z.string(),
    email: z.string().nullable().optional(),
    hasPassword: z.boolean().optional(),
    role: z.enum(['admin', 'user']),
    isActive: z.boolean(),
    permissions: UserPermissionsSchema,
    ssoIdentities: z.array(UserSsoIdentitySchema).optional(),
    createdAt: z.string().datetime(),
  })
  .openapi('User');

export const SessionSchema = z
  .object({
    id: z.string().uuid(),
    deviceName: z.string().nullable(),
    userAgent: z.string().nullable(),
    createdAt: z.string().datetime(),
    lastUsedAt: z.string().datetime(),
    expiresAt: z.string().datetime(),
    isCurrent: z.boolean(),
  })
  .openapi('Session');

export const AuthTokensResponseSchema = z
  .object({
    accessToken: z.string().optional(),
    refreshToken: z.string().optional(),
    expiresIn: z.number().int(),
    sessionId: z.string().uuid(),
    user: UserSchema,
  })
  .openapi('AuthTokensResponse');

export const SsoProviderPublicSchema = z
  .object({
    id: z.string().uuid(),
    slug: z.string(),
    displayName: z.string(),
    preset: z.enum(['google', 'pocket_id', 'authentik', 'generic']),
  })
  .openapi('SsoProviderPublic');

export const AuthStatusSchema = z
  .object({
    registrationOpen: z.boolean(),
    isInitialSetup: z.boolean(),
    localLoginEnabled: z.boolean(),
    ssoProviders: z.array(SsoProviderPublicSchema),
  })
  .openapi('AuthStatus');
