import { isNativeAndroid } from '../native-bridge';
import { typedRequest } from './typed-client';

export const authApi = {
  authStatus: () => typedRequest('get', '/api/auth/status', { retryAuth: false }),
  me: () => typedRequest('get', '/api/auth/me', { retryAuth: false }),
  login: (username: string, password: string, deviceName?: string) =>
    typedRequest('post', '/api/auth/login', {
      body: {
        username,
        password,
        deviceName,
        setCookies: true,
        ...(isNativeAndroid() ? { includeTokens: true } : {}),
      },
      retryAuth: false,
    }),
  register: (username: string, password: string, deviceName?: string) =>
    typedRequest('post', '/api/auth/register', {
      body: {
        username,
        password,
        deviceName,
        setCookies: true,
        ...(isNativeAndroid() ? { includeTokens: true } : {}),
      },
      retryAuth: false,
    }),
  logout: () => typedRequest('post', '/api/auth/logout', { retryAuth: false }),
  removeSavedAccount: (userId: string) =>
    typedRequest('delete', '/api/auth/saved-accounts/{userId}', {
      params: { userId },
      retryAuth: false,
    }),
  switchAccount: (userId: string) =>
    typedRequest('post', '/api/auth/refresh', {
      body: { userId, setCookies: true },
      retryAuth: false,
      timeoutMs: 10_000,
    }),
  listSessions: () => typedRequest('get', '/api/auth/sessions'),
  revokeSession: (id: string) =>
    typedRequest('delete', '/api/auth/sessions/{id}', { params: { id } }),
  changePassword: (currentPassword: string, newPassword: string) =>
    typedRequest('post', '/api/auth/change-password', {
      body: { currentPassword, newPassword },
    }),
};
