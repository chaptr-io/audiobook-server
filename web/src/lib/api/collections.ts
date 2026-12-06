import type {
  CollectionDetail,
  CollectionSummary,
  CreateCollectionInput,
  UpdateCollectionInput,
} from '../../types/api';
import { apiRequest } from './client';

export const collectionsApi = {
  getCollections() {
    return apiRequest<{ items: CollectionSummary[] }>('/api/collections');
  },

  createCollection(input: CreateCollectionInput) {
    return apiRequest<{ collection: CollectionSummary }>('/api/collections', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    });
  },

  getCollection(id: string) {
    return apiRequest<{ collection: CollectionDetail }>(
      `/api/collections/${encodeURIComponent(id)}`
    );
  },

  updateCollection(id: string, input: UpdateCollectionInput) {
    return apiRequest<{ collection: CollectionSummary }>(
      `/api/collections/${encodeURIComponent(id)}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(input),
      }
    );
  },

  deleteCollection(id: string) {
    return apiRequest<{ deleted: boolean; id: string }>(
      `/api/collections/${encodeURIComponent(id)}`,
      { method: 'DELETE' }
    );
  },

  addBooksToCollection(id: string, bookIds: string[]) {
    return apiRequest<{ addedCount: number }>(`/api/collections/${encodeURIComponent(id)}/books`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ bookIds }),
    });
  },

  removeBookFromCollection(id: string, bookId: string) {
    return apiRequest<{ removed: boolean; bookId: string }>(
      `/api/collections/${encodeURIComponent(id)}/books/${encodeURIComponent(bookId)}`,
      { method: 'DELETE' }
    );
  },

  reorderCollectionBooks(id: string, bookIds: string[]) {
    return apiRequest<{ reordered: boolean }>(
      `/api/collections/${encodeURIComponent(id)}/books/reorder`,
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ bookIds }),
      }
    );
  },
};
