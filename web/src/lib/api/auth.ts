import type { AuthResponse, AuthStatus, Session, User } from '../../types/api';
import { ApiError, apiRequest, parseErrorMessage } from './client';

export const authApi = {
  authStatus: () => apiRequest<AuthStatus>('/api/auth/status', {}, { retryAuth: false }),
  me: () => apiRequest<{ user: User; sessionId: string }>('/api/auth/me', {}, { retryAuth: false }),
  login: (username: string, password: string, deviceName?: string) =>
    apiRequest<AuthResponse>(
      '/api/auth/login',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password, deviceName, setCookies: true }),
      },
      { retryAuth: false }
    ),
  register: (username: string, password: string, deviceName?: string) =>
    apiRequest<AuthResponse>(
      '/api/auth/register',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password, deviceName, setCookies: true }),
      },
      { retryAuth: false }
    ),
  logout: () =>
    apiRequest<{ ok: boolean }>(
      '/api/auth/logout',
      { method: 'POST' },
      { retryAuth: false }
    ),
  removeSavedAccount: (userId: string) =>
    apiRequest<{ ok: boolean }>(
      `/api/auth/saved-accounts/${encodeURIComponent(userId)}`,
      { method: 'DELETE' },
      { retryAuth: false }
    ),
  switchAccount: async (userId: string): Promise<AuthResponse> => {
    const res = await fetch('/api/auth/refresh', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId, setCookies: true }),
    });
    if (!res.ok) {
      throw new ApiError(res.status, await parseErrorMessage(res));
    }
    return (await res.json()) as AuthResponse;
  },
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
