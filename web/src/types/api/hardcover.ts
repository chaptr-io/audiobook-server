export interface HardcoverSettings {
  hasToken: boolean;
  hardcoverUserId: number | null;
  hardcoverUsername: string | null;
  enabled: boolean;
  autoSync: boolean;
  syncReviews: boolean;
  minProgressPercent: number;
  minMatchConfidence: number;
  lastSyncedAt: string | null;
  lastError: string | null;
  matchedBooksCount: number;
  syncedBooksCount: number;
}

export interface UpdateHardcoverSettingsInput {
  token?: string | null;
  clearToken?: boolean;
  enabled?: boolean;
  autoSync?: boolean;
  syncReviews?: boolean;
  minProgressPercent?: number;
  minMatchConfidence?: number;
}

export interface HardcoverTestResult {
  ok: boolean;
  user?: {
    id: number;
    username: string;
  };
  error?: string;
}

export interface HardcoverEdition {
  id: number;
  bookId: number;
  title: string | null;
  editionFormat: string | null;
  isbn10: string | null;
  isbn13: string | null;
  asin: string | null;
  audioSeconds: number | null;
  pages: number | null;
}

export interface HardcoverSearchCandidate {
  id: number;
  title: string;
  slug: string | null;
  authors: string[];
  releaseYear: number | null;
  coverUrl: string | null;
  editions: HardcoverEdition[];
}

export interface HardcoverBookMapping {
  bookId: string;
  hardcoverBookId: number;
  hardcoverEditionId: number | null;
  hardcoverSlug: string | null;
  hardcoverTitle: string | null;
  hardcoverUrl: string;
  matchMethod: string;
  editionAudioSeconds: number | null;
  editionPages: number | null;
  lastSyncedPositionSec: number | null;
  lastSyncedFinished: boolean;
  lastSyncedAt: string | null;
  lastError: string | null;
}

export interface BookHardcoverStatusResponse {
  enabled: boolean;
  syncReviews?: boolean;
  minProgressPercent?: number;
  mapping: HardcoverBookMapping | null;
}

export interface HardcoverManualMatchInput {
  hardcoverBookId: number;
  hardcoverEditionId?: number | null;
  hardcoverSlug?: string | null;
  hardcoverTitle?: string | null;
  editionAudioSeconds?: number | null;
  editionPages?: number | null;
  syncNow?: boolean;
}

export interface HardcoverSyncBookResponse {
  status: 'succeeded' | 'skipped' | 'failed';
  message: string;
  mapping: HardcoverBookMapping | null;
}
