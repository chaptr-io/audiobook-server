import type { CoverAmbientPalette } from '../../lib/cover-palette';

export interface ShelfBookItem {
  id: string;
  libraryId: string | null;
  title: string;
  subtitle: string | null;
  author: string | null;
  narrator: string | null;
  series: string | null;
  seriesIndex: string | null;
  durationSec: number;
  trackCount: number;
  hasCover: boolean;
  coverUrl: string | null;
  coverPalette?: CoverAmbientPalette | null;
  sortOrder: number;
  addedAt: string;
  progress: {
    trackId: string | null;
    positionSec: number;
    isFinished: boolean;
  } | null;
}

export interface CollectionSummary {
  id: string;
  userId: string;
  ownerUsername: string | null;
  name: string;
  description: string | null;
  isShared: boolean;
  canEdit: boolean;
  bookCount: number;
  bookIds: string[];
  previewCoverUrls: string[];
  createdAt: string;
  updatedAt: string;
}

export interface CollectionDetail extends CollectionSummary {
  books: ShelfBookItem[];
}

export interface CreateCollectionInput {
  name: string;
  description?: string | null;
  isShared?: boolean;
}

export interface UpdateCollectionInput {
  name?: string;
  description?: string | null;
  isShared?: boolean;
}
