import type {
  CreateCollectionInput,
  SmartCollectionRules,
  UpdateCollectionInput,
} from '../../types/api';
import { typedRequest } from './typed-client';

export const collectionsApi = {
  getCollections(signal?: AbortSignal) {
    return typedRequest('get', '/api/collections', signal ? { signal } : undefined);
  },

  getSmartCollectionOptions(signal?: AbortSignal) {
    return typedRequest('get', '/api/collections/smart-options', signal ? { signal } : undefined);
  },

  previewSmartCollection(smartRules: SmartCollectionRules, signal?: AbortSignal) {
    return typedRequest('post', '/api/collections/preview', {
      body: { smartRules },
      ...(signal ? { signal } : {}),
    });
  },

  createCollection(input: CreateCollectionInput) {
    return typedRequest('post', '/api/collections', { body: input });
  },

  getCollection(id: string) {
    return typedRequest('get', '/api/collections/{id}', { params: { id } });
  },

  updateCollection(id: string, input: UpdateCollectionInput) {
    return typedRequest('patch', '/api/collections/{id}', {
      params: { id },
      body: input,
    });
  },

  deleteCollection(id: string) {
    return typedRequest('delete', '/api/collections/{id}', { params: { id } });
  },

  addBooksToCollection(id: string, bookIds: string[]) {
    return typedRequest('post', '/api/collections/{id}/books', {
      params: { id },
      body: { bookIds },
    });
  },

  removeBookFromCollection(id: string, bookId: string) {
    return typedRequest('delete', '/api/collections/{id}/books/{bookId}', {
      params: { id, bookId },
    });
  },

  reorderCollectionBooks(id: string, bookIds: string[]) {
    return typedRequest('put', '/api/collections/{id}/books/reorder', {
      params: { id },
      body: { bookIds },
    });
  },
};
