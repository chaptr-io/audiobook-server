import type {
  BatchJob,
  FilesystemBrowseResponse,
  LibraryIconName,
  LibraryOrganizationConfig,
  LibrarySummary,
  MetadataPrecedence,
  OrganizePlan,
  OrganizeRequestInput,
  ScanRun,
} from '../../types/api';
import { apiRequest } from './client';

export const librariesApi = {
  listLibraries: () => apiRequest<{ items: LibrarySummary[] }>('/api/libraries'),
  getLibrary: (id: string) => apiRequest<LibrarySummary>(`/api/libraries/${id}`),
  createLibrary: (data: {
    name: string;
    icon: LibraryIconName;
    metadataPrecedence?: MetadataPrecedence;
    usePathFallback?: boolean;
    showSubtitleUnderTitle?: boolean;
    organization?: Partial<LibraryOrganizationConfig>;
    folders: Array<{ fullPath: string; clientPath?: string | null }>;
  }) =>
    apiRequest<LibrarySummary>('/api/libraries', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    }),
  updateLibrary: (
    id: string,
    data: {
      name?: string;
      icon?: LibraryIconName;
      metadataPrecedence?: MetadataPrecedence;
      usePathFallback?: boolean;
      showSubtitleUnderTitle?: boolean;
      organization?: Partial<LibraryOrganizationConfig>;
      folders?: Array<{ id?: string; fullPath: string; clientPath?: string | null }>;
    }
  ) =>
    apiRequest<LibrarySummary>(`/api/libraries/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    }),
  deleteLibrary: (id: string) =>
    apiRequest<{ deleted: boolean; id: string }>(`/api/libraries/${id}`, {
      method: 'DELETE',
    }),
  reorderLibraries: (libraryIds: string[]) =>
    apiRequest<{ items: LibrarySummary[] }>('/api/libraries/reorder', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ libraryIds }),
    }),
  scanLibrary: (id: string, force = false, async = false) =>
    apiRequest<ScanRun>(
      `/api/libraries/${id}/scan?force=${force ? 'true' : 'false'}&async=${async ? 'true' : 'false'}`,
      { method: 'POST' }
    ),
  cancelLibraryScan: (id: string) =>
    apiRequest<ScanRun>(`/api/libraries/${encodeURIComponent(id)}/scan/cancel`, {
      method: 'POST',
    }),
  previewOrganize: (payload: OrganizeRequestInput) =>
    apiRequest<OrganizePlan>('/api/organize/preview', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),
  executeOrganize: (payload: OrganizeRequestInput & { selectedBookIds?: string[] }) =>
    apiRequest<BatchJob>('/api/organize/execute', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),
  setOrganizePathPinned: (bookId: string, pinned: boolean) =>
    apiRequest<{ bookId: string; organizePathPinned: boolean }>(
      `/api/organize/books/${encodeURIComponent(bookId)}/pin`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pinned }),
      }
    ),
  browseFilesystem: (path?: string) => {
    const qs = path ? `?path=${encodeURIComponent(path)}` : '';
    return apiRequest<FilesystemBrowseResponse>(`/api/admin/filesystem${qs}`);
  },
};
