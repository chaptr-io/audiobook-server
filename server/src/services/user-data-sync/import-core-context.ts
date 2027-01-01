import type { serializePreferences } from '../../lib/preferences-normalizers';
import type { AppDependencies } from '../../types';
import type {
  CategorySyncStats,
  UserDataExportV1,
  UserDataSyncCategory,
  UserDataSyncChangeItem,
  UserDataSyncMode,
} from '../user-data-sync-schemas';
import type { TargetTrackLite } from './book-matching';

export function emptyStats(): CategorySyncStats {
  return { created: 0, updated: 0, skipped: 0, unmatched: 0 };
}

export const MAX_INLINE_CHANGE_ITEMS = 50;

export function formatPosBrief(sec: number): string {
  const total = Math.max(0, Math.round(sec));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function diffPreferenceKeys(
  prev: Record<string, unknown>,
  next: Record<string, unknown>
): string[] {
  const ignore = new Set(['userId', 'updatedAt']);
  const changed: string[] = [];
  for (const key of Object.keys(next)) {
    if (ignore.has(key)) continue;
    if (prev[key] !== next[key]) changed.push(key);
  }
  return changed;
}

export interface ImportTargetTrack extends TargetTrackLite {
  versionId: string | null;
  title: string | null;
  durationSec: number;
}

export interface ImportCoreContext {
  deps: AppDependencies;
  userId: string;
  isAdmin: boolean;
  mode: UserDataSyncMode;
  dryRun: boolean;
  nowIso: string;
  categorySet: ReadonlySet<UserDataSyncCategory>;
  snapshot: UserDataExportV1;
  bookMap: Map<string, { bookId: string; libraryId: string | null; method: string }>;
  targetBookTitleById: Map<string, string>;
  targetTracks: ImportTargetTrack[];
  resolveTrackId: (
    bookKey: string | null | undefined,
    trackKey: string | null | undefined
  ) => string | null;
  resolveCrossEditionPosition: (
    targetBookId: string,
    preferredVersionId: string | null,
    matchedTrackId: string | null,
    rawPositionSec: number,
    overallPositionSec: number | null | undefined
  ) => { trackId: string | null; positionSec: number };
  stats: Record<UserDataSyncCategory, CategorySyncStats>;
  pushChange: (item: UserDataSyncChangeItem) => void;
  collectionIdRemap: Map<string, string>;
  validTargetCollectionIds: Set<string>;
}

export type SerializedPreferencesPayload = ReturnType<typeof serializePreferences>;
