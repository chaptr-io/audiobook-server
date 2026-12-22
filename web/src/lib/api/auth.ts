import type { AuthResponse, AuthStatus, Session, User } from '../../types/api';
import { isNativeAndroid } from '../native-bridge';
import { apiRequest } from './client';

export const authApi = {
  authStatus: () => apiRequest<AuthStatus>('/api/auth/status', {}, { retryAuth: false }),
  me: () => apiRequest<{ user: User; sessionId: string }>('/api/auth/me', {}, { retryAuth: false }),
  login: (username: string, password: string, deviceName?: string) =>
    apiRequest<AuthResponse>(
      '/api/auth/login',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username,
          password,
          deviceName,
          setCookies: true,
          ...(isNativeAndroid() ? { includeTokens: true } : {}),
        }),
      },
      { retryAuth: false }
    ),
  register: (username: string, password: string, deviceName?: string) =>
    apiRequest<AuthResponse>(
      '/api/auth/register',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username,
          password,
          deviceName,
          setCookies: true,
          ...(isNativeAndroid() ? { includeTokens: true } : {}),
        }),
      },
      { retryAuth: false }
    ),
  logout: () =>
    apiRequest<{ ok: boolean }>('/api/auth/logout', { method: 'POST' }, { retryAuth: false }),
  removeSavedAccount: (userId: string) =>
    apiRequest<{ ok: boolean }>(
      `/api/auth/saved-accounts/${encodeURIComponent(userId)}`,
      { method: 'DELETE' },
      { retryAuth: false }
    ),
  switchAccount: (userId: string): Promise<AuthResponse> =>
    apiRequest<AuthResponse>(
      '/api/auth/refresh',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId, setCookies: true }),
      },
      { retryAuth: false, timeoutMs: 10_000 }
    ),
  listSessions: () => apiRequest<{ sessions: Session[] }>('/api/auth/sessions'),
  revokeSession: (id: string) =>
    apiRequest<{ ok: boolean }>(`/api/auth/sessions/${id}`, { method: 'DELETE' }),
  changePassword: (currentPassword: string, newPassword: string) =>
    apiRequest<{ ok: boolean; revokedOtherSessions: number }>('/api/auth/change-password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ currentPassword, newPassword }),
    }),
};
