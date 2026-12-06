import type {
  BookHardcoverStatusResponse,
  HardcoverBookMapping,
  HardcoverManualMatchInput,
  HardcoverSearchCandidate,
  HardcoverSettings,
  HardcoverSyncBookResponse,
  HardcoverTestResult,
  UpdateHardcoverSettingsInput,
} from '../../types/api';
import { apiRequest } from './client';

export const hardcoverApi = {
  getHardcoverSettings(): Promise<HardcoverSettings> {
    return apiRequest<HardcoverSettings>('/api/hardcover/settings');
  },

  updateHardcoverSettings(input: UpdateHardcoverSettingsInput): Promise<HardcoverSettings> {
    return apiRequest<HardcoverSettings>('/api/hardcover/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    });
  },

  testHardcoverConnection(token?: string | null): Promise<HardcoverTestResult> {
    return apiRequest<HardcoverTestResult>('/api/hardcover/test', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(token !== undefined ? { token } : {}),
    });
  },

  startHardcoverSyncAll(options?: { force?: boolean }): Promise<{ jobId: string }> {
    return apiRequest<{ jobId: string }>('/api/hardcover/sync-all', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ force: Boolean(options?.force) }),
    });
  },

  searchHardcoverBooks(query: string, limit = 8): Promise<{ items: HardcoverSearchCandidate[] }> {
    const params = new URLSearchParams({ q: query, limit: String(limit) });
    return apiRequest<{ items: HardcoverSearchCandidate[] }>(
      `/api/hardcover/search?${params.toString()}`
    );
  },

  getBookHardcoverStatus(bookId: string): Promise<BookHardcoverStatusResponse> {
    return apiRequest<BookHardcoverStatusResponse>(
      `/api/hardcover/books/${encodeURIComponent(bookId)}`
    );
  },

  setBookHardcoverMatch(
    bookId: string,
    input: HardcoverManualMatchInput
  ): Promise<{
    mapping: HardcoverBookMapping;
    syncStatus?: 'succeeded' | 'skipped' | 'failed';
    syncMessage?: string;
  }> {
    return apiRequest(`/api/hardcover/books/${encodeURIComponent(bookId)}/match`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    });
  },

  unlinkBookHardcoverMatch(bookId: string): Promise<{ removed: boolean }> {
    return apiRequest<{ removed: boolean }>(
      `/api/hardcover/books/${encodeURIComponent(bookId)}/match`,
      {
        method: 'DELETE',
      }
    );
  },

  syncBookToHardcover(bookId: string): Promise<HardcoverSyncBookResponse> {
    return apiRequest<HardcoverSyncBookResponse>(
      `/api/hardcover/books/${encodeURIComponent(bookId)}/sync`,
      {
        method: 'POST',
      }
    );
  },
};
