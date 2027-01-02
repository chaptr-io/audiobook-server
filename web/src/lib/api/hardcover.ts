import type { HardcoverManualMatchInput, UpdateHardcoverSettingsInput } from '../../types/api';
import { typedRequest } from './typed-client';

export const hardcoverApi = {
  getHardcoverSettings() {
    return typedRequest('get', '/api/hardcover/settings');
  },

  updateHardcoverSettings(input: UpdateHardcoverSettingsInput) {
    return typedRequest('put', '/api/hardcover/settings', { body: input });
  },

  testHardcoverConnection(token?: string | null) {
    return typedRequest('post', '/api/hardcover/test', {
      body: token !== undefined ? { token } : {},
    });
  },

  startHardcoverSyncAll(options?: { force?: boolean }) {
    return typedRequest('post', '/api/hardcover/sync-all', {
      rawJsonBody: { force: Boolean(options?.force) },
    });
  },

  searchHardcoverBooks(query: string, limit = 8, signal?: AbortSignal) {
    return typedRequest('get', '/api/hardcover/search', {
      query: { q: query, limit },
      ...(signal ? { signal } : {}),
    });
  },

  getBookHardcoverStatus(bookId: string) {
    return typedRequest('get', '/api/hardcover/books/{bookId}', {
      params: { bookId },
    });
  },

  setBookHardcoverMatch(bookId: string, input: HardcoverManualMatchInput) {
    return typedRequest('put', '/api/hardcover/books/{bookId}/match', {
      params: { bookId },
      body: input,
    });
  },

  unlinkBookHardcoverMatch(bookId: string) {
    return typedRequest('delete', '/api/hardcover/books/{bookId}/match', {
      params: { bookId },
    });
  },

  syncBookToHardcover(bookId: string) {
    return typedRequest('post', '/api/hardcover/books/{bookId}/sync', {
      params: { bookId },
    });
  },
};
