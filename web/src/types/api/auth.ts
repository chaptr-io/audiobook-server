import type { ApiRequestBody, ApiResponse } from '../../lib/api/typed-client';
import type { components } from '../api.generated';

export type UserSsoIdentity = components['schemas']['UserSsoIdentity'];
export type SsoProviderPreset = UserSsoIdentity['providerPreset'];
export type User = components['schemas']['User'];
export type CreateAdminUserPayload = ApiRequestBody<'/api/admin/users', 'post'>;
export type UpdateAdminUserPayload = ApiRequestBody<'/api/admin/users/{id}', 'patch'>;
export type Session = components['schemas']['Session'];
export type AuthResponse = ApiResponse<'/api/auth/login', 'post'>;
export type SsoProviderPublic = components['schemas']['SsoProviderPublic'];
export type AdminSsoProvider = components['schemas']['AdminSsoProvider'];
export type CreateSsoProviderPayload = ApiRequestBody<'/api/admin/sso/providers', 'post'>;
export type UpdateSsoProviderPayload = ApiRequestBody<'/api/admin/sso/providers/{id}', 'patch'>;
export type DiscoverSsoProviderResponse = components['schemas']['DiscoverSsoProviderResponse'];
export type BookHistoryChange = components['schemas']['BookHistoryChange'];
export type BookHistoryEntry = components['schemas']['BookHistoryEntry'];
export type InboxHistoryEntry = components['schemas']['InboxHistoryEntry'];
