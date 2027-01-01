import type {
  LibraryIconName,
  LibraryOrganizationConfig,
  OrganizeRequestInput,
} from '../../types/api';
import { typedRequest } from './typed-client';

export const librariesApi = {
  listLibraries: (signal?: AbortSignal) =>
    typedRequest('get', '/api/libraries', signal ? { signal } : undefined),
  getLibrary: (id: string) => typedRequest('get', '/api/libraries/{id}', { params: { id } }),
  createLibrary: (data: {
    name: string;
    icon: LibraryIconName;
    usePathFallback?: boolean;
    organization?: Partial<LibraryOrganizationConfig> | null;
    folders: Array<{ fullPath: string; clientPath?: string | null }>;
  }) => typedRequest('post', '/api/libraries', { body: data }),
  updateLibrary: (
    id: string,
    data: {
      name?: string;
      icon?: LibraryIconName;
      usePathFallback?: boolean;
      organization?: Partial<LibraryOrganizationConfig> | null;
      folders?: Array<{ id?: string; fullPath: string; clientPath?: string | null }>;
    }
  ) => typedRequest('patch', '/api/libraries/{id}', { params: { id }, body: data }),
  deleteLibrary: (id: string) =>
    typedRequest('delete', '/api/libraries/{id}', { params: { id }, timeoutMs: 120_000 }),
  reorderLibraries: (libraryIds: string[]) =>
    typedRequest('post', '/api/libraries/reorder', { body: { libraryIds } }),
  scanLibrary: (id: string, force = false, async = false) =>
    typedRequest('post', '/api/libraries/{id}/scan', {
      params: { id },
      query: {
        force: force ? 'true' : 'false',
        async: async ? 'true' : 'false',
      },
    }),
  cancelLibraryScan: (id: string) =>
    typedRequest('post', '/api/libraries/{id}/scan/cancel', { params: { id } }),
  previewOrganize: (payload: OrganizeRequestInput, options?: { signal?: AbortSignal }) =>
    typedRequest('post', '/api/organize/preview', {
      body: payload,
      signal: options?.signal,
      timeoutMs: 120_000,
    }),
  executeOrganize: (payload: OrganizeRequestInput & { selectedBookIds?: string[] }) =>
    typedRequest('post', '/api/organize/execute', { body: payload }),
  browseFilesystem: (path?: string) =>
    typedRequest('get', '/api/admin/filesystem', path ? { query: { path } } : undefined),
};
