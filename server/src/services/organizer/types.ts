import type { LibraryOrganizationConfig } from '../../lib/organizer-template';

export type OrganizeScope = 'library' | 'series' | 'book' | 'books';

export interface OrganizeBookOverride {
  targetRelativePath?: string;
  trackFilenames?: Record<string, string>;
  pinPath?: boolean;
}

export interface OrganizeRequest {
  scope: OrganizeScope;
  libraryId?: string;
  seriesId?: string;
  bookId?: string;
  bookIds?: string[];
  targetLibraryId?: string;
  targetFolderId?: string;
  options?: {
    renameAudioFiles?: boolean;
    cleanEmptyFolders?: boolean;
    configOverride?: Partial<LibraryOrganizationConfig>;
  };
  bookOverrides?: Record<string, OrganizeBookOverride>;
}

export interface OrganizeTrackChange {
  trackId: string;
  currentRelativePath: string;
  targetRelativePath: string;
  currentFilename: string;
  targetFilename: string;
  schemaTargetFilename: string;
  hasManualOverride: boolean;
  changed: boolean;
}

export interface OrganizeConflictBookRef {
  id: string;
  title: string;
  relativePath: string;
  relation: 'same' | 'ancestor' | 'descendant';
  missing?: boolean;
}

export interface OrganizeBookPlanItem {
  bookId: string;
  libraryId: string;
  folderId: string | null;
  folderFullPath: string;
  targetLibraryId: string;
  targetFolderId: string | null;
  targetFolderFullPath: string;
  libraryChanged: boolean;
  title: string;
  author: string | null;
  series: string | null;
  seriesIndex: string | null;
  status: 'move' | 'unchanged' | 'pinned' | 'conflict' | 'skipped';
  reason: string | null;
  conflictBook?: OrganizeConflictBookRef | null;
  warnings: string[];
  currentRelativePath: string;
  targetRelativePath: string;
  schemaTargetRelativePath: string;
  currentPathKind: 'folder' | 'file';
  folderChanged: boolean;
  trackRenameCount: number;
  isPathPinned: boolean;
  isMatched: boolean;
  hasManualOverride: boolean;
  pinPathAfterMove: boolean;
  tracks: OrganizeTrackChange[];
}

export interface OrganizePlan {
  totalBooks: number;
  willMoveCount: number;
  unchangedCount: number;
  pinnedCount: number;
  conflictCount: number;
  skippedCount: number;
  totalTrackRenames: number;
  items: OrganizeBookPlanItem[];
}

export interface InternalOrganizePlan {
  plan: OrganizePlan;
  affectedLibraryIds: string[];
  cleanEmptyFoldersByBookId: Map<string, boolean>;
  srcHasNestedOtherBooksByBookId: Map<string, boolean>;
  pinPathByBookId: Map<string, boolean>;
}

export class OrganizeValidationError extends Error {
  constructor(
    message: string,
    public readonly statusCode: 400 | 404 | 409 = 400
  ) {
    super(message);
    this.name = 'OrganizeValidationError';
  }
}

export interface SeriesAggregateStats {
  maxSequenceInt: number;
  canonicalAuthor: string | null;
}

export interface OrganizeBookProgressUpdate {
  stage?: string | null;
  currentFile?: string | null;
  transferredBytes?: number | null;
  totalBytes?: number | null;
  transferBytesPerSec?: number | null;
  bookFraction?: number;
}

export const MAX_WINDOWS_PATH_WARNING = 240;
