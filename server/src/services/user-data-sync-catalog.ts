import { and, asc, eq, inArray, isNull } from 'drizzle-orm';
import {
  appSettings,
  archivedBookBookmarks,
  archivedBookProgress,
  authors,
  bookAuthors,
  bookSeries,
  books,
  bookVersions,
  chapters,
  libraries,
  series,
  trackedBooks,
  tracks,
  unmonitoredMissingBooks,
  userHardcoverBooks,
  userHardcoverSettings,
} from '../db/schema';
import {
  type AudibleAuthorBookItem,
  type AudibleSeriesBookItem,
  countReleasedMissingBooks,
  filterMissingAudibleAuthorBooks,
  filterMissingAudibleSeriesBooks,
} from '../lib/audible/missing-books';
import { mapBookChaptersToTracks } from '../lib/chapters';
import { buildTitleAuthorKey, normalizeAsinKey, normalizeIsbnKey } from '../lib/book-discovery';
import { generateId } from '../lib/crypto';
import type { AppDependencies } from '../types';
import { loadBookRelationsMap, syncBookRelations } from './relations';
import {
  inspectLocalAuthorImage,
  inspectLocalBookCover,
  type SyncAssetFileInfo,
} from './user-data-sync-assets';
import type {
  CategorySyncStats,
  NeededAuthorImageTransfer,
  NeededBookCoverTransfer,
  PortableAuthorMissing,
  PortableAuthorProfile,
  PortableBookChapters,
  PortableBookCoverManifest,
  PortableBookLoudness,
  PortableBookMetadata,
  PortableBookRating,
  PortableInboxSettings,
  PortableSeriesMissing,
  PortableSeriesProfile,
  UserDataExportV1,
  UserDataSyncCategory,
  UserDataSyncChangeItem,
  UserDataSyncMode,
} from './user-data-sync-schemas';

const SAFE_SYNC_APP_SETTING_KEYS = [
  'allow_registration',
  'disable_local_login',
  'book_history_enabled',
  'recycle_bin_retention_days',
  'auto_match_settings',
] as const;

const INBOX_CONFIG_KEY = 'inbox_config';

function parseIsoMs(iso: string | null | undefined): number {
  if (!iso) return 0;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : 0;
}

function parseStringArrayJson(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((v): v is string => typeof v === 'string');
  } catch {
    return [];
  }
}

function archivedIdentityKey(row: {
  asin: string | null;
  isbn: string | null;
  relativePath: string;
  normalizedTitle: string;
  normalizedAuthor: string | null;
}): string {
  if (row.asin) return `asin:${row.asin.trim().toUpperCase()}`;
  if (row.isbn) return `isbn:${row.isbn.replace(/[^0-9Xx]/g, '').toUpperCase()}`;
  if (row.relativePath) return `path:${row.relativePath.replace(/\\/g, '/').toLowerCase()}`;
  return `ta:${row.normalizedTitle.toLowerCase()}::${(row.normalizedAuthor ?? '').toLowerCase()}`;
}

function normalizeChaptersFingerprint(
  list: ReadonlyArray<{ title: string; startSec: number; endSec: number }>
): string {
  return list
    .map((c) => `${c.title.trim()}|${c.startSec.toFixed(2)}|${c.endSec.toFixed(2)}`)
    .join('\n');
}

function selectPrimaryTracksForBook(
  allBookTracks: Array<{
    id: string;
    versionId: string | null;
    trackIndex: number;
    durationSec: number;
    missingAt: string | null;
  }>,
  primaryVersionId: string | null
) {
  const active = allBookTracks.filter((t) => !t.missingAt);
  if (primaryVersionId) {
    const versionTracks = active.filter((t) => t.versionId === primaryVersionId);
    if (versionTracks.length > 0) {
      return versionTracks.sort((a, b) => a.trackIndex - b.trackIndex);
    }
  }
  return active.sort((a, b) => a.trackIndex - b.trackIndex);
}

function toGlobalBookChapters(
  bookTracks: ReadonlyArray<{ id: string; durationSec: number }>,
  bookChapters: ReadonlyArray<{
    trackId: string;
    chapterIndex: number;
    title: string;
    startSec: number;
    endSec: number;
  }>
): Array<{ title: string; startSec: number; endSec: number }> {
  const trackOffsets = new Map<string, number>();
  let offset = 0;
  for (const t of bookTracks) {
    trackOffsets.set(t.id, offset);
    offset += Math.max(0, t.durationSec);
  }
  const result: Array<{ title: string; startSec: number; endSec: number; chapterIndex: number }> =
    [];
  for (const ch of bookChapters) {
    const base = trackOffsets.get(ch.trackId);
    if (base === undefined) continue;
    result.push({
      title: ch.title,
      startSec: Math.max(0, base + ch.startSec),
      endSec: Math.max(0, base + ch.endSec),
      chapterIndex: ch.chapterIndex,
    });
  }
  result.sort((a, b) => a.startSec - b.startSec || a.chapterIndex - b.chapterIndex);
  return result.map(({ title, startSec, endSec }) => ({ title, startSec, endSec }));
}

export interface ExportExtendedContext {
  deps: AppDependencies;
  userId: string;
  categorySet: ReadonlySet<UserDataSyncCategory>;
  trashedBookIds: ReadonlySet<string>;
  referencedBookIds: Set<string>;
  exported: UserDataExportV1;
  preinspectedBookCovers?: ReadonlyMap<string, SyncAssetFileInfo | null>;
  preinspectedAuthorImages?: ReadonlyMap<string, SyncAssetFileInfo | null>;
}

export function exportExtendedCategories(ctx: ExportExtendedContext): void {
  const {
    deps,
    userId,
    categorySet,
    trashedBookIds,
    referencedBookIds,
    exported,
    preinspectedBookCovers,
    preinspectedAuthorImages,
  } = ctx;

  // 1. Archived Progress & Bookmarks
  if (categorySet.has('archivedUserData')) {
    const progRows = deps.db
      .select()
      .from(archivedBookProgress)
      .where(eq(archivedBookProgress.userId, userId))
      .orderBy(asc(archivedBookProgress.archivedAt))
      .all();
    const bmRows = deps.db
      .select()
      .from(archivedBookBookmarks)
      .where(eq(archivedBookBookmarks.userId, userId))
      .orderBy(asc(archivedBookBookmarks.archivedAt))
      .all();

    exported.archivedUserData = {
      progress: progRows.map((r) => ({
        asin: r.asin ?? null,
        isbn: r.isbn ?? null,
        normalizedTitle: r.normalizedTitle,
        normalizedAuthor: r.normalizedAuthor ?? null,
        relativePath: r.relativePath,
        durationSec: r.durationSec,
        trackIndex: r.trackIndex ?? null,
        positionSec: r.positionSec,
        isFinished: Boolean(r.isFinished),
        finishedAt: r.finishedAt ?? null,
        creditDuration: Boolean(r.creditDuration),
        playbackRate: r.playbackRate ?? null,
        volumeBoostDb: r.volumeBoostDb ?? null,
        autoNormalizeEnabled:
          r.autoNormalizeEnabled === null || r.autoNormalizeEnabled === undefined
            ? null
            : Boolean(r.autoNormalizeEnabled),
        drcEnabled:
          r.drcEnabled === null || r.drcEnabled === undefined ? null : Boolean(r.drcEnabled),
        eqPreset: r.eqPreset ?? null,
        eqBands: r.eqBands ?? null,
        clientUpdatedAt: r.clientUpdatedAt,
        serverUpdatedAt: r.serverUpdatedAt,
        archivedAt: r.archivedAt,
      })),
      bookmarks: bmRows.map((r) => ({
        asin: r.asin ?? null,
        isbn: r.isbn ?? null,
        normalizedTitle: r.normalizedTitle,
        normalizedAuthor: r.normalizedAuthor ?? null,
        relativePath: r.relativePath,
        durationSec: r.durationSec,
        trackIndex: r.trackIndex ?? null,
        positionSec: r.positionSec,
        timeSec: r.timeSec,
        title: r.title,
        createdAt: r.createdAt,
        updatedAt: r.updatedAt,
        archivedAt: r.archivedAt,
      })),
    };
  }

  // 2. Hardcover Mappings & Non-Secret Prefs
  if (categorySet.has('hardcoverMappings')) {
    const hcSettings = deps.db
      .select({
        autoSync: userHardcoverSettings.autoSync,
        minProgressPercent: userHardcoverSettings.minProgressPercent,
        minMatchConfidence: userHardcoverSettings.minMatchConfidence,
        updatedAt: userHardcoverSettings.updatedAt,
      })
      .from(userHardcoverSettings)
      .where(eq(userHardcoverSettings.userId, userId))
      .get();

    const hcBooks = deps.db
      .select()
      .from(userHardcoverBooks)
      .where(eq(userHardcoverBooks.userId, userId))
      .all()
      .filter((r) => !trashedBookIds.has(r.bookId));

    exported.hardcoverMappings = {
      prefs: hcSettings
        ? {
            autoSync: Boolean(hcSettings.autoSync),
            minProgressPercent: hcSettings.minProgressPercent,
            minMatchConfidence: hcSettings.minMatchConfidence,
            updatedAt: hcSettings.updatedAt,
          }
        : null,
      books: hcBooks.map((r) => {
        referencedBookIds.add(r.bookId);
        return {
          bookKey: r.bookId,
          hardcoverBookId: r.hardcoverBookId,
          hardcoverEditionId: r.hardcoverEditionId ?? null,
          hardcoverSlug: r.hardcoverSlug ?? null,
          hardcoverTitle: r.hardcoverTitle ?? null,
          hardcoverUserBookId: r.hardcoverUserBookId ?? null,
          hardcoverReadId: r.hardcoverReadId ?? null,
          matchMethod: r.matchMethod,
          editionAudioSeconds: r.editionAudioSeconds ?? null,
          editionPages: r.editionPages ?? null,
          lastSyncedPositionSec: r.lastSyncedPositionSec ?? null,
          lastSyncedFinished: Boolean(r.lastSyncedFinished),
          lastSyncedAt: r.lastSyncedAt ?? null,
          createdAt: r.createdAt,
          updatedAt: r.updatedAt,
        };
      }),
    };
  }

  // 3. Missing & Upcoming Books (Series + Authors + Unmonitored)
  if (categorySet.has('missingAndUpcoming')) {
    const seriesRows = deps.db.select().from(series).all();
    const authorRows = deps.db.select().from(authors).all();
    const unmonitoredRows = deps.db.select().from(unmonitoredMissingBooks).all();
    const trackedBookRows = deps.db.select().from(trackedBooks).all();
    const libraryNameById = new Map(
      deps.db
        .select({ id: libraries.id, name: libraries.name })
        .from(libraries)
        .all()
        .map((l) => [l.id, l.name])
    );

    const exportedSeries: PortableSeriesMissing[] = [];
    for (const s of seriesRows) {
      if (s.audibleCheckedAt || s.ignoreMissingReleased || s.tracked) {
        exportedSeries.push({
          name: s.name,
          nameLower: s.nameLower,
          audibleMissingCount: s.audibleMissingCount ?? null,
          audibleMissingJson: s.audibleMissingJson ?? null,
          audibleCheckedAt: s.audibleCheckedAt ?? null,
          audibleCheckedRegion: s.audibleCheckedRegion ?? null,
          ignoreMissingReleased: Boolean(s.ignoreMissingReleased),
          tracked: Boolean(s.tracked),
          trackedLibraryName: s.trackedLibraryId
            ? (libraryNameById.get(s.trackedLibraryId) ?? null)
            : null,
          trackedAuthorHint: s.trackedAuthorHint ?? null,
          updatedAt: s.updatedAt,
        });
      }
    }

    const exportedAuthors: PortableAuthorMissing[] = [];
    for (const a of authorRows) {
      if (a.audibleCheckedAt) {
        exportedAuthors.push({
          name: a.name,
          nameLower: a.nameLower,
          audibleMissingCount: a.audibleMissingCount ?? null,
          audibleMissingJson: a.audibleMissingJson ?? null,
          audibleCheckedAt: a.audibleCheckedAt ?? null,
          audibleCheckedRegion: a.audibleCheckedRegion ?? null,
          updatedAt: a.updatedAt,
        });
      }
    }

    exported.missingAndUpcoming = {
      series: exportedSeries,
      authors: exportedAuthors,
      unmonitored: unmonitoredRows.map((u) => ({
        key: u.key,
        asin: u.asin ?? null,
        seriesName: u.seriesName ?? null,
        sequence: u.sequence ?? null,
        title: u.title,
        authorLabel: u.authorLabel ?? null,
        createdAt: u.createdAt,
      })),
      trackedBooks: trackedBookRows.map((tb) => {
        let tbAuthors: string[] = [];
        let tbNarrators: string[] = [];
        try {
          const parsedA = JSON.parse(tb.authorsJson);
          if (Array.isArray(parsedA))
            tbAuthors = parsedA.filter((x): x is string => typeof x === 'string');
        } catch {
          // ignore
        }
        try {
          const parsedN = JSON.parse(tb.narratorsJson);
          if (Array.isArray(parsedN))
            tbNarrators = parsedN.filter((x): x is string => typeof x === 'string');
        } catch {
          // ignore
        }
        return {
          title: tb.title,
          subtitle: tb.subtitle ?? null,
          authors: tbAuthors,
          narrators: tbNarrators,
          seriesName: tb.seriesName ?? null,
          seriesSequence: tb.seriesSequence ?? null,
          description: tb.description ?? null,
          publishedDate: tb.publishedDate ?? null,
          publishedYear: tb.publishedYear ?? null,
          durationSec: tb.durationSec ?? null,
          coverUrl: tb.coverUrl ?? null,
          asin: tb.asin ?? null,
          isbn: tb.isbn ?? null,
          audibleUrl: tb.audibleUrl ?? null,
          region: tb.region,
          source: tb.source,
          externalId: tb.externalId ?? null,
          rating: tb.rating ?? null,
          ratingCount: tb.ratingCount ?? null,
          libraryName: tb.libraryId ? (libraryNameById.get(tb.libraryId) ?? null) : null,
          createdAt: tb.createdAt,
          updatedAt: tb.updatedAt,
        };
      }),
    };
  }

  // Load active non-trashed books once if any book-level catalog category is requested
  const needsActiveBooks =
    categorySet.has('ratings') ||
    categorySet.has('loudness') ||
    categorySet.has('bookMetadata') ||
    categorySet.has('chapters') ||
    categorySet.has('bookCovers');

  const activeBooks = needsActiveBooks
    ? deps.db.select().from(books).where(isNull(books.trashedAt)).all()
    : [];

  // 4. Audible Ratings
  if (categorySet.has('ratings')) {
    const out: PortableBookRating[] = [];
    for (const b of activeBooks) {
      if (b.rating !== null || b.ratingCheckedAt !== null) {
        referencedBookIds.add(b.id);
        out.push({
          bookKey: b.id,
          rating: b.rating ?? null,
          ratingCount: b.ratingCount ?? null,
          ratingSource: b.ratingSource ?? null,
          ratingCheckedAt: b.ratingCheckedAt ?? null,
        });
      }
    }
    exported.ratings = out;
  }

  // 5. Loudness Analysis
  if (categorySet.has('loudness')) {
    const out: PortableBookLoudness[] = [];
    for (const b of activeBooks) {
      if (b.loudnessI !== null) {
        referencedBookIds.add(b.id);
        out.push({
          bookKey: b.id,
          loudnessI: b.loudnessI,
          loudnessTp: b.loudnessTp ?? null,
          loudnessLra: b.loudnessLra ?? null,
          loudnessAnalyzedAt: b.loudnessAnalyzedAt ?? null,
        });
      }
    }
    exported.loudness = out;
  }

  // 6. Book Metadata & Match Status
  if (categorySet.has('bookMetadata')) {
    const bookIds = activeBooks.map((b) => b.id);
    const relMap = loadBookRelationsMap(deps.db, bookIds, { includeMediaStats: false });
    const out: PortableBookMetadata[] = [];
    for (const b of activeBooks) {
      referencedBookIds.add(b.id);
      const rel = relMap.get(b.id);
      out.push({
        bookKey: b.id,
        title: b.title,
        subtitle: b.subtitle ?? null,
        authors: rel?.authors.map((a) => a.name) ?? (b.author ? [b.author] : []),
        narrators: rel?.narrators.map((n) => n.name) ?? (b.narrator ? [b.narrator] : []),
        series: (rel?.seriesList ?? []).map((s) => ({
          name: s.name,
          sequence: s.sequence ?? null,
        })),
        publisher: b.publisher ?? null,
        description: b.description ?? null,
        publishedYear: b.publishedYear ?? null,
        publishedDate: b.publishedDate ?? null,
        genres: parseStringArrayJson(b.genresJson),
        tags: parseStringArrayJson(b.tagsJson),
        language: b.language ?? null,
        asin: b.asin ?? null,
        isbn: b.isbn ?? null,
        explicit: Boolean(b.explicit),
        abridged: Boolean(b.abridged),
        matchedSource: b.matchedSource ?? null,
        matchedMethod: b.matchedMethod ?? null,
        matchedAt: b.matchedAt ?? null,
        metadataUpdatedAt: b.metadataUpdatedAt ?? null,
        updatedAt: b.updatedAt,
      });
    }
    exported.bookMetadata = out;
  }

  // 7. Book Chapters
  if (categorySet.has('chapters')) {
    const activeBookIds = activeBooks.map((b) => b.id);
    const out: PortableBookChapters[] = [];
    if (activeBookIds.length > 0) {
      const allChapters = deps.db
        .select({
          bookId: chapters.bookId,
          trackId: chapters.trackId,
          chapterIndex: chapters.chapterIndex,
          title: chapters.title,
          startSec: chapters.startSec,
          endSec: chapters.endSec,
        })
        .from(chapters)
        .where(inArray(chapters.bookId, activeBookIds))
        .all();

      const chaptersByBook = new Map<string, typeof allChapters>();
      for (const ch of allChapters) {
        const list = chaptersByBook.get(ch.bookId);
        if (list) list.push(ch);
        else chaptersByBook.set(ch.bookId, [ch]);
      }

      const booksWithChapters = activeBooks.filter(
        (b) => (chaptersByBook.get(b.id)?.length ?? 0) > 0
      );
      if (booksWithChapters.length > 0) {
        const bwIds = booksWithChapters.map((b) => b.id);
        const trackRows = deps.db
          .select({
            id: tracks.id,
            bookId: tracks.bookId,
            versionId: tracks.versionId,
            trackIndex: tracks.trackIndex,
            durationSec: tracks.durationSec,
            missingAt: tracks.missingAt,
          })
          .from(tracks)
          .where(inArray(tracks.bookId, bwIds))
          .all();

        const primaryVersionRows = deps.db
          .select({ id: bookVersions.id, bookId: bookVersions.bookId })
          .from(bookVersions)
          .where(
            and(
              inArray(bookVersions.bookId, bwIds),
              eq(bookVersions.isPrimary, true),
              isNull(bookVersions.trashedAt)
            )
          )
          .all();
        const primaryVersionByBook = new Map(primaryVersionRows.map((v) => [v.bookId, v.id]));

        const tracksByBook = new Map<string, typeof trackRows>();
        for (const t of trackRows) {
          const list = tracksByBook.get(t.bookId);
          if (list) list.push(t);
          else tracksByBook.set(t.bookId, [t]);
        }

        for (const b of booksWithChapters) {
          const bTracks = selectPrimaryTracksForBook(
            tracksByBook.get(b.id) ?? [],
            primaryVersionByBook.get(b.id) ?? null
          );
          const globalChapters = toGlobalBookChapters(bTracks, chaptersByBook.get(b.id) ?? []);
          if (globalChapters.length > 0) {
            referencedBookIds.add(b.id);
            out.push({
              bookKey: b.id,
              updatedAt: b.updatedAt,
              chaptersUpdatedAt: b.chaptersUpdatedAt ?? null,
              chapters: globalChapters,
            });
          }
        }
      }
    }
    exported.chapters = out;
  }

  // 8. Book Covers (manifest only — binaries transferred on demand during remote sync)
  if (categorySet.has('bookCovers')) {
    const out: PortableBookCoverManifest[] = [];
    for (const b of activeBooks) {
      if (!b.coverPath) continue;
      const info = preinspectedBookCovers?.has(b.id)
        ? (preinspectedBookCovers.get(b.id) ?? null)
        : inspectLocalBookCover(deps.config.coversDir, b.coverPath, b.coverHash, b.coverMime);
      if (!info) continue;
      referencedBookIds.add(b.id);
      out.push({
        bookKey: b.id,
        coverHash: info.hash,
        coverMime: info.mime,
        coverMtimeMs: info.mtimeMs,
        coverUpdatedAt: b.coverUpdatedAt ?? null,
      });
    }
    exported.bookCovers = out;
  }

  // 9. Author & Series Profiles (bios, portraits manifest, series descriptions)
  if (categorySet.has('authorSeriesProfiles')) {
    const authorRows = deps.db.select().from(authors).all();
    const seriesRows = deps.db.select().from(series).all();

    const exportedAuthors: PortableAuthorProfile[] = [];
    for (const a of authorRows) {
      const imgInfo = a.imagePath
        ? preinspectedAuthorImages?.has(a.id)
          ? (preinspectedAuthorImages.get(a.id) ?? null)
          : inspectLocalAuthorImage(deps.config.coversDir, a.imagePath, a.imageHash)
        : null;
      if (a.bio || imgInfo) {
        exportedAuthors.push({
          sourceAuthorId: a.id,
          name: a.name,
          nameLower: a.nameLower,
          bio: a.bio ?? null,
          imageHash: imgInfo?.hash ?? null,
          imageMtimeMs: imgInfo?.mtimeMs ?? null,
          updatedAt: a.updatedAt,
        });
      }
    }

    const exportedSeries: PortableSeriesProfile[] = [];
    for (const s of seriesRows) {
      if (s.description) {
        exportedSeries.push({
          name: s.name,
          nameLower: s.nameLower,
          description: s.description,
          updatedAt: s.updatedAt,
        });
      }
    }

    exported.authorSeriesProfiles = {
      authors: exportedAuthors,
      series: exportedSeries,
    };
  }

  // 10. Server & Organizer Config (non-secret app_settings + library organizer templates)
  if (categorySet.has('serverConfig')) {
    const allLibs = deps.db.select().from(libraries).all();
    const libNameById = new Map(allLibs.map((l) => [l.id, l.name]));

    const settingRows = deps.db
      .select()
      .from(appSettings)
      .where(inArray(appSettings.key, [...SAFE_SYNC_APP_SETTING_KEYS, INBOX_CONFIG_KEY]))
      .all();

    const safeSettingsMap: Record<string, { valueJson: string; updatedAt: string }> = {};
    let inboxSettings: PortableInboxSettings | null = null;

    for (const row of settingRows) {
      if (row.key === INBOX_CONFIG_KEY) {
        try {
          const parsed = JSON.parse(row.valueJson) as Record<string, unknown>;
          const rawRules = Array.isArray(parsed.routingRules) ? parsed.routingRules : [];
          const portableRules: PortableInboxSettings['routingRules'] = [];
          for (const rule of rawRules) {
            if (!rule || typeof rule !== 'object') continue;
            const r = rule as Record<string, unknown>;
            const libName =
              typeof r.libraryId === 'string' ? (libNameById.get(r.libraryId) ?? null) : null;
            if (!libName || typeof r.id !== 'string' || typeof r.field !== 'string') continue;
            portableRules.push({
              id: r.id,
              libraryName: libName,
              field: r.field,
              pattern: typeof r.pattern === 'string' ? r.pattern : '',
              enabled: Boolean(r.enabled),
            });
          }
          inboxSettings = {
            audibleRegion: typeof parsed.audibleRegion === 'string' ? parsed.audibleRegion : 'us',
            autoQuickMatch: Boolean(parsed.autoQuickMatch),
            excludeTranslators: Boolean(parsed.excludeTranslators),
            writeSidecar: Boolean(parsed.writeSidecar),
            analyzeLoudness: Boolean(parsed.analyzeLoudness),
            defaultLibraryName:
              typeof parsed.defaultLibraryId === 'string'
                ? (libNameById.get(parsed.defaultLibraryId) ?? null)
                : null,
            routingRules: portableRules,
            updatedAt: row.updatedAt,
          };
        } catch {
          // ignore malformed inbox_config
        }
      } else {
        safeSettingsMap[row.key] = {
          valueJson: row.valueJson,
          updatedAt: row.updatedAt,
        };
      }
    }

    const libraryOrganizerConfigs = allLibs
      .filter((l) => Boolean(l.organizationConfigJson))
      .map((l) => ({
        libraryName: l.name,
        organizationConfigJson: l.organizationConfigJson!,
        updatedAt: l.updatedAt,
      }));

    exported.serverConfig = {
      appSettings: safeSettingsMap,
      inboxSettings,
      libraryOrganizerConfigs,
    };
  }
}

export interface ImportExtendedContext {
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
  stats: Record<UserDataSyncCategory, CategorySyncStats>;
  pushChange: (item: UserDataSyncChangeItem) => void;
  neededBookCovers: NeededBookCoverTransfer[];
  neededAuthorImages: NeededAuthorImageTransfer[];
  preinspectedBookCovers?: ReadonlyMap<string, SyncAssetFileInfo | null>;
  preinspectedAuthorImages?: ReadonlyMap<string, SyncAssetFileInfo | null>;
}

export function importExtendedCategories(ctx: ImportExtendedContext): void {
  const {
    deps,
    userId,
    isAdmin,
    mode,
    dryRun,
    nowIso,
    categorySet,
    snapshot,
    bookMap,
    targetBookTitleById,
    stats,
    pushChange,
    neededBookCovers,
    neededAuthorImages,
    preinspectedBookCovers,
    preinspectedAuthorImages,
  } = ctx;

  // 8. Archived User Data (per-user)
  if (categorySet.has('archivedUserData') && snapshot.archivedUserData) {
    const existingProg = deps.db
      .select()
      .from(archivedBookProgress)
      .where(eq(archivedBookProgress.userId, userId))
      .all();
    const progByIdentity = new Map<string, (typeof existingProg)[number]>();
    for (const p of existingProg) {
      const k = archivedIdentityKey(p);
      const prev = progByIdentity.get(k);
      if (!prev || parseIsoMs(p.serverUpdatedAt) > parseIsoMs(prev.serverUpdatedAt)) {
        progByIdentity.set(k, p);
      }
    }

    for (const entry of snapshot.archivedUserData.progress) {
      const k = archivedIdentityKey(entry);
      const existing = progByIdentity.get(k);
      if (!existing) {
        stats.archivedUserData.created++;
        pushChange({
          category: 'archivedUserData',
          action: 'created',
          label: entry.normalizedTitle,
          detail: 'Archived progress',
        });
        if (!dryRun) {
          const inserted = {
            id: generateId(),
            userId,
            asin: entry.asin ?? null,
            isbn: entry.isbn ?? null,
            normalizedTitle: entry.normalizedTitle,
            normalizedAuthor: entry.normalizedAuthor ?? null,
            relativePath: entry.relativePath,
            durationSec: entry.durationSec,
            trackIndex: entry.trackIndex ?? null,
            positionSec: entry.positionSec,
            isFinished: entry.isFinished,
            finishedAt: entry.finishedAt ?? null,
            creditDuration: entry.creditDuration,
            playbackRate: entry.playbackRate ?? null,
            volumeBoostDb: entry.volumeBoostDb ?? null,
            autoNormalizeEnabled: entry.autoNormalizeEnabled ?? null,
            drcEnabled: entry.drcEnabled ?? null,
            eqPreset: entry.eqPreset ?? null,
            eqBands: entry.eqBands ?? null,
            clientUpdatedAt: entry.clientUpdatedAt,
            serverUpdatedAt: entry.serverUpdatedAt,
            archivedAt: entry.archivedAt,
          };
          deps.db.insert(archivedBookProgress).values(inserted).run();
          progByIdentity.set(k, inserted);
        }
      } else {
        const srcMs = parseIsoMs(entry.serverUpdatedAt);
        const dstMs = parseIsoMs(existing.serverUpdatedAt);
        if (mode === 'overwrite' || srcMs > dstMs) {
          stats.archivedUserData.updated++;
          pushChange({
            category: 'archivedUserData',
            action: 'updated',
            label: entry.normalizedTitle,
            detail: 'Updated archived progress',
          });
          if (!dryRun) {
            deps.db
              .update(archivedBookProgress)
              .set({
                trackIndex: entry.trackIndex ?? null,
                positionSec: entry.positionSec,
                isFinished: entry.isFinished,
                finishedAt: entry.finishedAt ?? null,
                creditDuration: entry.creditDuration,
                playbackRate: entry.playbackRate ?? null,
                volumeBoostDb: entry.volumeBoostDb ?? null,
                autoNormalizeEnabled: entry.autoNormalizeEnabled ?? null,
                drcEnabled: entry.drcEnabled ?? null,
                eqPreset: entry.eqPreset ?? null,
                eqBands: entry.eqBands ?? null,
                clientUpdatedAt: entry.clientUpdatedAt,
                serverUpdatedAt: entry.serverUpdatedAt,
                archivedAt: entry.archivedAt,
              })
              .where(eq(archivedBookProgress.id, existing.id))
              .run();
          }
        } else {
          stats.archivedUserData.skipped++;
        }
      }
    }

    const existingBms = deps.db
      .select()
      .from(archivedBookBookmarks)
      .where(eq(archivedBookBookmarks.userId, userId))
      .all();
    const bmKeys = new Set(
      existingBms.map(
        (b) => `${archivedIdentityKey(b)}|${Math.round(b.timeSec * 10)}|${b.title.toLowerCase()}`
      )
    );

    for (const entry of snapshot.archivedUserData.bookmarks) {
      const k = `${archivedIdentityKey(entry)}|${Math.round(entry.timeSec * 10)}|${entry.title.toLowerCase()}`;
      if (bmKeys.has(k)) {
        stats.archivedUserData.skipped++;
        continue;
      }
      stats.archivedUserData.created++;
      bmKeys.add(k);
      pushChange({
        category: 'archivedUserData',
        action: 'created',
        label: entry.title || entry.normalizedTitle,
        detail: 'Archived bookmark',
      });
      if (!dryRun) {
        deps.db
          .insert(archivedBookBookmarks)
          .values({
            id: generateId(),
            userId,
            asin: entry.asin ?? null,
            isbn: entry.isbn ?? null,
            normalizedTitle: entry.normalizedTitle,
            normalizedAuthor: entry.normalizedAuthor ?? null,
            relativePath: entry.relativePath,
            durationSec: entry.durationSec,
            trackIndex: entry.trackIndex ?? null,
            positionSec: entry.positionSec,
            timeSec: entry.timeSec,
            title: entry.title,
            createdAt: entry.createdAt,
            updatedAt: entry.updatedAt,
            archivedAt: entry.archivedAt,
          })
          .run();
      }
    }
  }

  // 9. Hardcover Mappings & Non-Secret Prefs (per-user)
  if (categorySet.has('hardcoverMappings') && snapshot.hardcoverMappings) {
    const srcPrefs = snapshot.hardcoverMappings.prefs;
    if (srcPrefs) {
      const existingSettings = deps.db
        .select()
        .from(userHardcoverSettings)
        .where(eq(userHardcoverSettings.userId, userId))
        .get();
      const srcMs = parseIsoMs(srcPrefs.updatedAt);
      const dstMs = parseIsoMs(existingSettings?.updatedAt);
      const differs =
        !existingSettings ||
        Boolean(existingSettings.autoSync) !== srcPrefs.autoSync ||
        existingSettings.minProgressPercent !== srcPrefs.minProgressPercent ||
        existingSettings.minMatchConfidence !== srcPrefs.minMatchConfidence;

      if (!existingSettings) {
        stats.hardcoverMappings.created++;
        pushChange({
          category: 'hardcoverMappings',
          action: 'created',
          label: 'Hardcover Sync Preferences',
          detail: `Auto-sync: ${srcPrefs.autoSync ? 'on' : 'off'}`,
        });
        if (!dryRun) {
          deps.db
            .insert(userHardcoverSettings)
            .values({
              userId,
              encryptedToken: null,
              hardcoverUserId: null,
              hardcoverUsername: null,
              enabled: false,
              autoSync: srcPrefs.autoSync,
              minProgressPercent: srcPrefs.minProgressPercent,
              minMatchConfidence: srcPrefs.minMatchConfidence,
              lastSyncedAt: null,
              lastError: null,
              createdAt: srcPrefs.updatedAt,
              updatedAt: srcPrefs.updatedAt,
            })
            .run();
        }
      } else if (differs && (mode === 'overwrite' || srcMs > dstMs)) {
        stats.hardcoverMappings.updated++;
        pushChange({
          category: 'hardcoverMappings',
          action: 'updated',
          label: 'Hardcover Sync Preferences',
          detail: `Auto-sync: ${srcPrefs.autoSync ? 'on' : 'off'}`,
        });
        if (!dryRun) {
          deps.db
            .update(userHardcoverSettings)
            .set({
              autoSync: srcPrefs.autoSync,
              minProgressPercent: srcPrefs.minProgressPercent,
              minMatchConfidence: srcPrefs.minMatchConfidence,
              updatedAt: mode === 'merge' ? srcPrefs.updatedAt : nowIso,
            })
            .where(eq(userHardcoverSettings.userId, userId))
            .run();
        }
      } else {
        stats.hardcoverMappings.skipped++;
      }
    }

    const existingHcBooks = deps.db
      .select()
      .from(userHardcoverBooks)
      .where(eq(userHardcoverBooks.userId, userId))
      .all();
    const hcByBookId = new Map(existingHcBooks.map((r) => [r.bookId, r]));

    for (const entry of snapshot.hardcoverMappings.books) {
      const matched = bookMap.get(entry.bookKey);
      if (!matched) {
        stats.hardcoverMappings.unmatched++;
        continue;
      }
      const existing = hcByBookId.get(matched.bookId);
      const bookLabel =
        targetBookTitleById.get(matched.bookId) ?? entry.hardcoverTitle ?? 'Hardcover Book';

      if (!existing) {
        stats.hardcoverMappings.created++;
        pushChange({
          category: 'hardcoverMappings',
          action: 'created',
          label: bookLabel,
          bookId: matched.bookId,
          detail: `Hardcover #${entry.hardcoverBookId} (${entry.matchMethod})`,
        });
        if (!dryRun) {
          const inserted = {
            id: generateId(),
            userId,
            bookId: matched.bookId,
            hardcoverBookId: entry.hardcoverBookId,
            hardcoverEditionId: entry.hardcoverEditionId ?? null,
            hardcoverSlug: entry.hardcoverSlug ?? null,
            hardcoverTitle: entry.hardcoverTitle ?? null,
            hardcoverUserBookId: entry.hardcoverUserBookId ?? null,
            hardcoverReadId: entry.hardcoverReadId ?? null,
            matchMethod: entry.matchMethod,
            editionAudioSeconds: entry.editionAudioSeconds ?? null,
            editionPages: entry.editionPages ?? null,
            lastSyncedPositionSec: entry.lastSyncedPositionSec ?? null,
            lastSyncedFinished: entry.lastSyncedFinished,
            lastSyncedAt: entry.lastSyncedAt ?? null,
            lastError: null,
            createdAt: entry.createdAt,
            updatedAt: entry.updatedAt,
          };
          deps.db.insert(userHardcoverBooks).values(inserted).run();
          hcByBookId.set(matched.bookId, inserted);
        }
      } else {
        const srcMs = parseIsoMs(entry.updatedAt);
        const dstMs = parseIsoMs(existing.updatedAt);
        const differs =
          existing.hardcoverBookId !== entry.hardcoverBookId ||
          (existing.hardcoverEditionId ?? null) !== (entry.hardcoverEditionId ?? null) ||
          (existing.hardcoverSlug ?? null) !== (entry.hardcoverSlug ?? null) ||
          (existing.hardcoverTitle ?? null) !== (entry.hardcoverTitle ?? null) ||
          (existing.hardcoverUserBookId ?? null) !== (entry.hardcoverUserBookId ?? null) ||
          (existing.hardcoverReadId ?? null) !== (entry.hardcoverReadId ?? null) ||
          (existing.editionAudioSeconds ?? null) !== (entry.editionAudioSeconds ?? null) ||
          (existing.editionPages ?? null) !== (entry.editionPages ?? null) ||
          existing.matchMethod !== entry.matchMethod ||
          (existing.lastSyncedPositionSec ?? null) !== (entry.lastSyncedPositionSec ?? null) ||
          Boolean(existing.lastSyncedFinished) !== entry.lastSyncedFinished;
        const shouldUpdate =
          differs &&
          (mode === 'overwrite' ||
            srcMs > dstMs ||
            (srcMs === dstMs &&
              entry.matchMethod === 'manual' &&
              existing.matchMethod !== 'manual'));

        if (shouldUpdate) {
          stats.hardcoverMappings.updated++;
          pushChange({
            category: 'hardcoverMappings',
            action: 'updated',
            label: bookLabel,
            bookId: matched.bookId,
            detail: `Hardcover #${entry.hardcoverBookId} (${entry.matchMethod})`,
          });
          if (!dryRun) {
            deps.db
              .update(userHardcoverBooks)
              .set({
                hardcoverBookId: entry.hardcoverBookId,
                hardcoverEditionId: entry.hardcoverEditionId ?? null,
                hardcoverSlug: entry.hardcoverSlug ?? null,
                hardcoverTitle: entry.hardcoverTitle ?? null,
                hardcoverUserBookId: entry.hardcoverUserBookId ?? null,
                hardcoverReadId: entry.hardcoverReadId ?? null,
                matchMethod: entry.matchMethod,
                editionAudioSeconds: entry.editionAudioSeconds ?? null,
                editionPages: entry.editionPages ?? null,
                lastSyncedPositionSec: entry.lastSyncedPositionSec ?? null,
                lastSyncedFinished: entry.lastSyncedFinished,
                lastSyncedAt: entry.lastSyncedAt ?? null,
                updatedAt: mode === 'merge' ? entry.updatedAt : nowIso,
              })
              .where(eq(userHardcoverBooks.id, existing.id))
              .run();
          }
        } else {
          stats.hardcoverMappings.skipped++;
        }
      }
    }
  }

  // Remaining categories are catalog/server-wide and require admin privileges
  if (!isAdmin) return;

  // 10. Missing & Upcoming Books (Series + Authors + Unmonitored)
  if (categorySet.has('missingAndUpcoming') && snapshot.missingAndUpcoming) {
    const localSeriesRows = deps.db.select().from(series).all();
    const seriesByNameLower = new Map(localSeriesRows.map((s) => [s.nameLower, s]));
    const localLibraryIdByNameLower = new Map(
      deps.db
        .select({ id: libraries.id, name: libraries.name })
        .from(libraries)
        .all()
        .map((l) => [l.name.trim().toLowerCase(), l.id])
    );

    // Preload owned books per series for local re-filtering
    const seriesOwnedMap = new Map<
      string,
      Array<{ asin: string | null; sequence: string | null; title: string }>
    >();
    if (snapshot.missingAndUpcoming.series.length > 0) {
      const joined = deps.db
        .select({
          seriesId: bookSeries.seriesId,
          sequence: bookSeries.sequence,
          title: books.title,
          asin: books.asin,
        })
        .from(bookSeries)
        .innerJoin(
          books,
          and(eq(bookSeries.bookId, books.id), isNull(books.missingAt), isNull(books.trashedAt))
        )
        .all();
      for (const r of joined) {
        const list = seriesOwnedMap.get(r.seriesId);
        const item = { asin: r.asin ?? null, sequence: r.sequence ?? null, title: r.title };
        if (list) list.push(item);
        else seriesOwnedMap.set(r.seriesId, [item]);
      }
    }

    for (const srcSeries of snapshot.missingAndUpcoming.series) {
      const target = seriesByNameLower.get(srcSeries.nameLower);
      const resolvedTrackedLibraryId = srcSeries.trackedLibraryName
        ? (localLibraryIdByNameLower.get(srcSeries.trackedLibraryName.trim().toLowerCase()) ?? null)
        : null;

      if (!target) {
        if (!srcSeries.tracked) {
          stats.missingAndUpcoming.unmatched++;
          continue;
        }

        const newId = generateId();
        const nowIso = new Date().toISOString();
        const createdAt = srcSeries.updatedAt || nowIso;
        stats.missingAndUpcoming.created++;
        pushChange({
          category: 'missingAndUpcoming',
          action: 'created',
          label: `Series: ${srcSeries.name}`,
          detail: 'Added tracked series',
        });

        if (!dryRun) {
          deps.db
            .insert(series)
            .values({
              id: newId,
              name: srcSeries.name,
              nameLower: srcSeries.nameLower,
              audibleMissingCount: srcSeries.audibleMissingCount ?? null,
              audibleMissingJson: srcSeries.audibleMissingJson ?? null,
              audibleCheckedAt: srcSeries.audibleCheckedAt ?? null,
              audibleCheckedRegion: srcSeries.audibleCheckedRegion ?? null,
              ignoreMissingReleased: Boolean(srcSeries.ignoreMissingReleased),
              tracked: true,
              trackedLibraryId: resolvedTrackedLibraryId,
              trackedAuthorHint: srcSeries.trackedAuthorHint ?? null,
              createdAt,
              updatedAt: srcSeries.updatedAt || nowIso,
            })
            .run();
          const inserted = deps.db.select().from(series).where(eq(series.id, newId)).get();
          if (inserted) {
            seriesByNameLower.set(inserted.nameLower, inserted);
          }
        }
        continue;
      }

      const srcCheckedMs = parseIsoMs(srcSeries.audibleCheckedAt);
      const dstCheckedMs = parseIsoMs(target.audibleCheckedAt);
      const shouldUpdateCheck =
        Boolean(srcSeries.audibleCheckedAt) &&
        (mode === 'overwrite' || !target.audibleCheckedAt || srcCheckedMs > dstCheckedMs);

      const srcUpdatedMs = parseIsoMs(srcSeries.updatedAt);
      const dstUpdatedMs = parseIsoMs(target.updatedAt);
      const ignoreDiffers =
        Boolean(target.ignoreMissingReleased) !== Boolean(srcSeries.ignoreMissingReleased);
      const shouldUpdateIgnore =
        ignoreDiffers && (mode === 'overwrite' || srcUpdatedMs > dstUpdatedMs);

      const nextTrackedCandidate = Boolean(srcSeries.tracked);
      const trackedDiffers = Boolean(target.tracked) !== nextTrackedCandidate;
      const shouldUpdateTracked =
        trackedDiffers && (mode === 'overwrite' || srcUpdatedMs > dstUpdatedMs);
      const nextAuthorHintCandidate = srcSeries.trackedAuthorHint ?? null;
      const shouldUpdateAuthorHint =
        target.trackedAuthorHint !== nextAuthorHintCandidate &&
        (mode === 'overwrite' ||
          (!target.trackedAuthorHint && Boolean(nextAuthorHintCandidate)) ||
          srcUpdatedMs > dstUpdatedMs);
      const shouldUpdateTrackedLib =
        target.trackedLibraryId !== resolvedTrackedLibraryId &&
        (mode === 'overwrite' ||
          (!target.trackedLibraryId && Boolean(resolvedTrackedLibraryId)) ||
          srcUpdatedMs > dstUpdatedMs);

      if (
        !shouldUpdateCheck &&
        !shouldUpdateIgnore &&
        !shouldUpdateTracked &&
        !shouldUpdateAuthorHint &&
        !shouldUpdateTrackedLib
      ) {
        stats.missingAndUpcoming.skipped++;
        continue;
      }

      let nextJson = target.audibleMissingJson;
      let nextCount = target.audibleMissingCount;
      let nextCheckedAt = target.audibleCheckedAt;
      let nextRegion = target.audibleCheckedRegion;

      if (shouldUpdateCheck) {
        nextCheckedAt = srcSeries.audibleCheckedAt ?? null;
        nextRegion = srcSeries.audibleCheckedRegion ?? null;
        if (srcSeries.audibleMissingJson) {
          try {
            const parsed = JSON.parse(srcSeries.audibleMissingJson) as AudibleSeriesBookItem[];
            if (Array.isArray(parsed)) {
              const owned = seriesOwnedMap.get(target.id) ?? [];
              const filtered = filterMissingAudibleSeriesBooks(parsed, owned);
              nextJson = JSON.stringify(filtered);
              nextCount = countReleasedMissingBooks(filtered);
            } else {
              nextJson = srcSeries.audibleMissingJson;
              nextCount = srcSeries.audibleMissingCount ?? null;
            }
          } catch {
            nextJson = srcSeries.audibleMissingJson;
            nextCount = srcSeries.audibleMissingCount ?? null;
          }
        } else {
          nextJson = null;
          nextCount = srcSeries.audibleMissingCount ?? null;
        }
      }

      const nextIgnore = shouldUpdateIgnore
        ? Boolean(srcSeries.ignoreMissingReleased)
        : Boolean(target.ignoreMissingReleased);
      const nextUpdatedAt =
        mode === 'merge' && srcUpdatedMs > dstUpdatedMs ? srcSeries.updatedAt : target.updatedAt;

      const isCreated = !target.audibleCheckedAt && shouldUpdateCheck;
      if (isCreated) stats.missingAndUpcoming.created++;
      else stats.missingAndUpcoming.updated++;

      pushChange({
        category: 'missingAndUpcoming',
        action: isCreated ? 'created' : 'updated',
        label: `Series: ${target.name}`,
        detail:
          nextCount !== null
            ? `${nextCount} missing released${nextIgnore ? ' (ignored)' : ''}`
            : nextIgnore
              ? 'Ignored missing releases'
              : 'Updated check',
      });

      if (!dryRun) {
        deps.db
          .update(series)
          .set({
            audibleMissingCount: nextCount,
            audibleMissingJson: nextJson,
            audibleCheckedAt: nextCheckedAt,
            audibleCheckedRegion: nextRegion,
            ignoreMissingReleased: nextIgnore,
            tracked: shouldUpdateTracked ? nextTrackedCandidate : Boolean(target.tracked),
            trackedLibraryId: shouldUpdateTrackedLib
              ? resolvedTrackedLibraryId
              : target.trackedLibraryId,
            trackedAuthorHint: shouldUpdateAuthorHint
              ? nextAuthorHintCandidate
              : target.trackedAuthorHint,
            updatedAt: nextUpdatedAt,
          })
          .where(eq(series.id, target.id))
          .run();
      }
    }

    // Authors missing & upcoming
    const localAuthorRows = deps.db.select().from(authors).all();
    const authorByNameLower = new Map(localAuthorRows.map((a) => [a.nameLower, a]));

    const authorOwnedMap = new Map<
      string,
      Array<{ asin: string | null; title: string; bookId: string }>
    >();
    const authorBookIds = new Set<string>();
    if (snapshot.missingAndUpcoming.authors.length > 0) {
      const joined = deps.db
        .select({
          authorId: bookAuthors.authorId,
          bookId: books.id,
          title: books.title,
          asin: books.asin,
        })
        .from(bookAuthors)
        .innerJoin(
          books,
          and(eq(bookAuthors.bookId, books.id), isNull(books.missingAt), isNull(books.trashedAt))
        )
        .all();
      for (const r of joined) {
        authorBookIds.add(r.bookId);
        const list = authorOwnedMap.get(r.authorId);
        const item = { asin: r.asin ?? null, title: r.title, bookId: r.bookId };
        if (list) list.push(item);
        else authorOwnedMap.set(r.authorId, [item]);
      }
    }
    const authorRelMap =
      authorBookIds.size > 0
        ? loadBookRelationsMap(deps.db, Array.from(authorBookIds), { includeMediaStats: false })
        : new Map();

    for (const srcAuthor of snapshot.missingAndUpcoming.authors) {
      const target = authorByNameLower.get(srcAuthor.nameLower);
      if (!target) {
        stats.missingAndUpcoming.unmatched++;
        continue;
      }

      const srcCheckedMs = parseIsoMs(srcAuthor.audibleCheckedAt);
      const dstCheckedMs = parseIsoMs(target.audibleCheckedAt);
      const shouldUpdate =
        Boolean(srcAuthor.audibleCheckedAt) &&
        (mode === 'overwrite' || !target.audibleCheckedAt || srcCheckedMs > dstCheckedMs);

      if (!shouldUpdate) {
        stats.missingAndUpcoming.skipped++;
        continue;
      }

      let nextJson = srcAuthor.audibleMissingJson ?? null;
      let nextCount = srcAuthor.audibleMissingCount ?? null;
      if (srcAuthor.audibleMissingJson) {
        try {
          const parsed = JSON.parse(srcAuthor.audibleMissingJson) as AudibleAuthorBookItem[];
          if (Array.isArray(parsed)) {
            const owned = (authorOwnedMap.get(target.id) ?? []).map((b) => ({
              asin: b.asin,
              title: b.title,
              series: (authorRelMap.get(b.bookId)?.seriesList ?? []).map(
                (s: { name: string; sequence: string | null }) => ({
                  name: s.name,
                  sequence: s.sequence,
                })
              ),
            }));
            const filtered = filterMissingAudibleAuthorBooks(parsed, owned);
            nextJson = JSON.stringify(filtered);
            nextCount = countReleasedMissingBooks(filtered);
          }
        } catch {
          // keep source json/count
        }
      }

      const isCreated = !target.audibleCheckedAt;
      if (isCreated) stats.missingAndUpcoming.created++;
      else stats.missingAndUpcoming.updated++;

      pushChange({
        category: 'missingAndUpcoming',
        action: isCreated ? 'created' : 'updated',
        label: `Author: ${target.name}`,
        detail: nextCount !== null ? `${nextCount} missing released` : 'Updated check',
      });

      if (!dryRun) {
        deps.db
          .update(authors)
          .set({
            audibleMissingCount: nextCount,
            audibleMissingJson: nextJson,
            audibleCheckedAt: srcAuthor.audibleCheckedAt ?? null,
            audibleCheckedRegion: srcAuthor.audibleCheckedRegion ?? null,
          })
          .where(eq(authors.id, target.id))
          .run();
      }
    }

    // Unmonitored missing books
    const existingUnmonitored = deps.db.select().from(unmonitoredMissingBooks).all();
    const existingUnmonitoredKeys = new Set(existingUnmonitored.map((u) => u.key));

    for (const srcItem of snapshot.missingAndUpcoming.unmonitored) {
      const targetSeriesId = srcItem.seriesName
        ? (seriesByNameLower.get(srcItem.seriesName.trim().toLowerCase())?.id ?? null)
        : null;

      if (!existingUnmonitoredKeys.has(srcItem.key)) {
        stats.missingAndUpcoming.created++;
        existingUnmonitoredKeys.add(srcItem.key);
        pushChange({
          category: 'missingAndUpcoming',
          action: 'created',
          label: srcItem.title,
          detail: 'Unmonitored release',
        });
        if (!dryRun) {
          deps.db
            .insert(unmonitoredMissingBooks)
            .values({
              key: srcItem.key,
              asin: srcItem.asin ?? null,
              seriesId: targetSeriesId,
              sequence: srcItem.sequence ?? null,
              title: srcItem.title,
              authorLabel: srcItem.authorLabel ?? null,
              seriesName: srcItem.seriesName ?? null,
              createdAt: srcItem.createdAt,
            })
            .onConflictDoNothing()
            .run();
        }
      } else if (mode === 'overwrite') {
        stats.missingAndUpcoming.updated++;
        if (!dryRun) {
          deps.db
            .update(unmonitoredMissingBooks)
            .set({
              asin: srcItem.asin ?? null,
              seriesId: targetSeriesId,
              sequence: srcItem.sequence ?? null,
              title: srcItem.title,
              authorLabel: srcItem.authorLabel ?? null,
              seriesName: srcItem.seriesName ?? null,
            })
            .where(eq(unmonitoredMissingBooks.key, srcItem.key))
            .run();
        }
      } else {
        stats.missingAndUpcoming.skipped++;
      }
    }

    // Tracked standalone & single series books
    const existingTrackedBooks = deps.db.select().from(trackedBooks).all();
    const matchExistingTracked = (src: {
      asin?: string | null;
      isbn?: string | null;
      externalId?: string | null;
      title: string;
      authors: string[];
    }) => {
      const asinKey = normalizeAsinKey(src.asin);
      const isbnKey = normalizeIsbnKey(src.isbn);
      const extKey = src.externalId?.trim() || null;
      const taKey = buildTitleAuthorKey(src.title, src.authors[0]);
      return existingTrackedBooks.find((row) => {
        if (asinKey && normalizeAsinKey(row.asin) === asinKey) return true;
        if (isbnKey && normalizeIsbnKey(row.isbn) === isbnKey) return true;
        if (extKey && row.externalId && row.externalId.trim() === extKey) return true;
        if (taKey) {
          let rowFirstAuthor: string | null = null;
          try {
            const parsed = JSON.parse(row.authorsJson);
            if (Array.isArray(parsed) && typeof parsed[0] === 'string') {
              rowFirstAuthor = parsed[0];
            }
          } catch {
            // ignore
          }
          const rowTa = buildTitleAuthorKey(row.title, rowFirstAuthor);
          if (rowTa && rowTa === taKey) return true;
        }
        return false;
      });
    };

    for (const srcTb of snapshot.missingAndUpcoming.trackedBooks ?? []) {
      const targetLibId = srcTb.libraryName
        ? (localLibraryIdByNameLower.get(srcTb.libraryName.trim().toLowerCase()) ?? null)
        : null;
      const existing = matchExistingTracked(srcTb);

      if (!existing) {
        stats.missingAndUpcoming.created++;
        pushChange({
          category: 'missingAndUpcoming',
          action: 'created',
          label: `Tracked Book: ${srcTb.title}`,
          detail: srcTb.seriesName
            ? `${srcTb.seriesName}${srcTb.seriesSequence ? ` #${srcTb.seriesSequence}` : ''}`
            : 'Tracked standalone book',
        });
        if (!dryRun) {
          const inserted = {
            id: generateId(),
            libraryId: targetLibId,
            title: srcTb.title,
            subtitle: srcTb.subtitle ?? null,
            authorsJson: JSON.stringify(srcTb.authors),
            narratorsJson: JSON.stringify(srcTb.narrators),
            seriesName: srcTb.seriesName ?? null,
            seriesSequence: srcTb.seriesSequence ?? null,
            description: srcTb.description ?? null,
            publishedDate: srcTb.publishedDate ?? null,
            publishedYear: srcTb.publishedYear ?? null,
            durationSec: srcTb.durationSec ?? null,
            coverUrl: srcTb.coverUrl ?? null,
            asin: srcTb.asin ?? null,
            isbn: srcTb.isbn ?? null,
            audibleUrl: srcTb.audibleUrl ?? null,
            region: srcTb.region || 'us',
            source: srcTb.source || 'audible',
            externalId: srcTb.externalId ?? null,
            rating: srcTb.rating ?? null,
            ratingCount: srcTb.ratingCount ?? null,
            createdAt: srcTb.createdAt,
            updatedAt: srcTb.updatedAt,
          };
          deps.db.insert(trackedBooks).values(inserted).run();
          existingTrackedBooks.push(inserted);
        }
      } else {
        const srcMs = parseIsoMs(srcTb.updatedAt);
        const dstMs = parseIsoMs(existing.updatedAt);
        const shouldUpdate = mode === 'overwrite' || srcMs > dstMs;
        if (shouldUpdate) {
          stats.missingAndUpcoming.updated++;
          pushChange({
            category: 'missingAndUpcoming',
            action: 'updated',
            label: `Tracked Book: ${srcTb.title}`,
            detail: 'Updated tracked book metadata',
          });
          if (!dryRun) {
            deps.db
              .update(trackedBooks)
              .set({
                libraryId: srcTb.libraryName === null ? null : (targetLibId ?? existing.libraryId),
                title: srcTb.title,
                subtitle: srcTb.subtitle ?? null,
                authorsJson: JSON.stringify(srcTb.authors),
                narratorsJson: JSON.stringify(srcTb.narrators),
                seriesName: srcTb.seriesName ?? null,
                seriesSequence: srcTb.seriesSequence ?? null,
                description: srcTb.description ?? null,
                publishedDate: srcTb.publishedDate ?? null,
                publishedYear: srcTb.publishedYear ?? null,
                durationSec: srcTb.durationSec ?? null,
                coverUrl: srcTb.coverUrl ?? null,
                asin: srcTb.asin ?? null,
                isbn: srcTb.isbn ?? null,
                audibleUrl: srcTb.audibleUrl ?? null,
                region: srcTb.region || existing.region,
                source: srcTb.source || existing.source,
                externalId: srcTb.externalId ?? null,
                rating: srcTb.rating ?? null,
                ratingCount: srcTb.ratingCount ?? null,
                updatedAt: mode === 'merge' ? srcTb.updatedAt : nowIso,
              })
              .where(eq(trackedBooks.id, existing.id))
              .run();
          }
        } else {
          stats.missingAndUpcoming.skipped++;
        }
      }
    }
  }

  // Batch load target books when any book-level catalog category is present
  const needsTargetBookRows =
    (categorySet.has('ratings') && Boolean(snapshot.ratings?.length)) ||
    (categorySet.has('loudness') && Boolean(snapshot.loudness?.length)) ||
    (categorySet.has('bookMetadata') && Boolean(snapshot.bookMetadata?.length)) ||
    (categorySet.has('chapters') && Boolean(snapshot.chapters?.length)) ||
    (categorySet.has('bookCovers') && Boolean(snapshot.bookCovers?.length));

  const targetBookRowById = new Map<string, typeof books.$inferSelect>();
  if (needsTargetBookRows) {
    const matchedIds = Array.from(new Set(Array.from(bookMap.values()).map((m) => m.bookId)));
    if (matchedIds.length > 0) {
      const rows = deps.db.select().from(books).where(inArray(books.id, matchedIds)).all();
      for (const r of rows) targetBookRowById.set(r.id, r);
    }
  }

  // 11. Audible Ratings
  if (categorySet.has('ratings') && snapshot.ratings) {
    for (const entry of snapshot.ratings) {
      const matched = bookMap.get(entry.bookKey);
      if (!matched) {
        stats.ratings.unmatched++;
        continue;
      }
      const target = targetBookRowById.get(matched.bookId);
      if (!target) {
        stats.ratings.unmatched++;
        continue;
      }

      const identical =
        (target.rating ?? null) === (entry.rating ?? null) &&
        (target.ratingCount ?? null) === (entry.ratingCount ?? null) &&
        (target.ratingSource ?? null) === (entry.ratingSource ?? null) &&
        (target.ratingCheckedAt ?? null) === (entry.ratingCheckedAt ?? null);
      if (identical) {
        stats.ratings.skipped++;
        continue;
      }

      const srcMs = parseIsoMs(entry.ratingCheckedAt);
      const dstMs = parseIsoMs(target.ratingCheckedAt);
      const shouldApply =
        mode === 'overwrite' ||
        (target.rating === null && entry.rating !== null) ||
        (srcMs > 0 && srcMs > dstMs);

      if (!shouldApply) {
        stats.ratings.skipped++;
        continue;
      }

      const isCreated = target.rating === null && entry.rating !== null;
      if (isCreated) stats.ratings.created++;
      else stats.ratings.updated++;

      pushChange({
        category: 'ratings',
        action: isCreated ? 'created' : 'updated',
        label: target.title,
        bookId: target.id,
        detail:
          entry.rating !== null
            ? `${entry.rating.toFixed(1)}★ (${entry.ratingCount ?? 0})`
            : 'Updated rating',
      });

      if (!dryRun) {
        deps.db
          .update(books)
          .set({
            rating: entry.rating ?? null,
            ratingCount: entry.ratingCount ?? null,
            ratingSource: entry.ratingSource ?? null,
            ratingCheckedAt: entry.ratingCheckedAt ?? null,
          })
          .where(eq(books.id, target.id))
          .run();
      }
    }
  }

  // 12. Loudness Analysis
  if (categorySet.has('loudness') && snapshot.loudness) {
    for (const entry of snapshot.loudness) {
      const matched = bookMap.get(entry.bookKey);
      if (!matched) {
        stats.loudness.unmatched++;
        continue;
      }
      const target = targetBookRowById.get(matched.bookId);
      if (!target) {
        stats.loudness.unmatched++;
        continue;
      }

      const identical =
        target.loudnessI === entry.loudnessI &&
        (target.loudnessTp ?? null) === (entry.loudnessTp ?? null) &&
        (target.loudnessLra ?? null) === (entry.loudnessLra ?? null);
      if (identical) {
        stats.loudness.skipped++;
        continue;
      }

      const srcMs = parseIsoMs(entry.loudnessAnalyzedAt);
      const dstMs = parseIsoMs(target.loudnessAnalyzedAt);
      const shouldApply =
        mode === 'overwrite' || target.loudnessI === null || (srcMs > 0 && srcMs > dstMs);

      if (!shouldApply) {
        stats.loudness.skipped++;
        continue;
      }

      const isCreated = target.loudnessI === null;
      if (isCreated) stats.loudness.created++;
      else stats.loudness.updated++;

      pushChange({
        category: 'loudness',
        action: isCreated ? 'created' : 'updated',
        label: target.title,
        bookId: target.id,
        detail: `${entry.loudnessI.toFixed(1)} LUFS`,
      });

      if (!dryRun) {
        deps.db
          .update(books)
          .set({
            loudnessI: entry.loudnessI,
            loudnessTp: entry.loudnessTp ?? null,
            loudnessLra: entry.loudnessLra ?? null,
            loudnessAnalyzedAt: entry.loudnessAnalyzedAt ?? null,
          })
          .where(eq(books.id, target.id))
          .run();
      }
    }
  }

  // 13. Book Metadata & Match Status
  if (categorySet.has('bookMetadata') && snapshot.bookMetadata) {
    const targetIds = Array.from(targetBookRowById.keys());
    const targetRelMap = loadBookRelationsMap(deps.db, targetIds, { includeMediaStats: false });

    for (const entry of snapshot.bookMetadata) {
      const matched = bookMap.get(entry.bookKey);
      if (!matched) {
        stats.bookMetadata.unmatched++;
        continue;
      }
      const target = targetBookRowById.get(matched.bookId);
      if (!target) {
        stats.bookMetadata.unmatched++;
        continue;
      }

      const srcMs = parseIsoMs(entry.updatedAt);
      const dstMs = parseIsoMs(target.updatedAt);
      const srcCuratedMs = parseIsoMs(entry.metadataUpdatedAt ?? entry.matchedAt ?? null);
      const dstCuratedMs = parseIsoMs(target.metadataUpdatedAt ?? target.matchedAt ?? null);
      if (mode === 'merge') {
        if (srcCuratedMs === 0 && dstCuratedMs > 0) {
          // Never allow an uncurated raw scan to overwrite curated/matched metadata
          stats.bookMetadata.skipped++;
          continue;
        }
        if (srcCuratedMs > 0 && dstCuratedMs > 0) {
          if (srcCuratedMs <= dstCuratedMs) {
            stats.bookMetadata.skipped++;
            continue;
          }
        } else if (srcCuratedMs === 0 && dstCuratedMs === 0 && srcMs <= dstMs) {
          stats.bookMetadata.skipped++;
          continue;
        }
      }

      const rel = targetRelMap.get(target.id);
      const nextGenresJson = JSON.stringify(entry.genres);
      const nextTagsJson = JSON.stringify(entry.tags);
      const curSeriesKey = (rel?.seriesList ?? [])
        .map((s) => `${s.name}::${s.sequence ?? ''}`)
        .join('|');
      const nextSeriesKey = entry.series.map((s) => `${s.name}::${s.sequence ?? ''}`).join('|');

      const differs =
        target.title !== entry.title ||
        (target.subtitle ?? null) !== (entry.subtitle ?? null) ||
        (target.publisher ?? null) !== (entry.publisher ?? null) ||
        (target.description ?? null) !== (entry.description ?? null) ||
        (target.publishedYear ?? null) !== (entry.publishedYear ?? null) ||
        (target.publishedDate ?? null) !== (entry.publishedDate ?? null) ||
        target.genresJson !== nextGenresJson ||
        target.tagsJson !== nextTagsJson ||
        (target.language ?? null) !== (entry.language ?? null) ||
        (target.asin ?? null) !== (entry.asin ?? null) ||
        (target.isbn ?? null) !== (entry.isbn ?? null) ||
        Boolean(target.explicit) !== entry.explicit ||
        Boolean(target.abridged) !== entry.abridged ||
        (target.matchedSource ?? null) !== (entry.matchedSource ?? null) ||
        (target.matchedMethod ?? null) !== (entry.matchedMethod ?? null) ||
        (target.matchedAt ?? null) !== (entry.matchedAt ?? null) ||
        (rel?.authors.map((a) => a.name) ?? []).join('|') !== entry.authors.join('|') ||
        (rel?.narrators.map((n) => n.name) ?? []).join('|') !== entry.narrators.join('|') ||
        curSeriesKey !== nextSeriesKey;

      if (!differs) {
        stats.bookMetadata.skipped++;
        continue;
      }

      stats.bookMetadata.updated++;
      pushChange({
        category: 'bookMetadata',
        action: 'updated',
        label: entry.title,
        bookId: target.id,
        detail: entry.matchedSource ? `Metadata (${entry.matchedSource})` : 'Updated metadata',
      });

      if (!dryRun) {
        const preservedUpdatedAt = mode === 'merge' ? entry.updatedAt : nowIso;
        const syncedRel = syncBookRelations(
          deps.db,
          target.id,
          {
            authors: entry.authors,
            narrators: entry.narrators,
            series: entry.series.map((s) => ({
              name: s.name,
              sequence: s.sequence ?? null,
            })),
          },
          preservedUpdatedAt,
          { updateEntityCasing: true }
        );

        deps.db
          .update(books)
          .set({
            title: entry.title,
            subtitle: entry.subtitle ?? null,
            author: syncedRel.authorSummary,
            narrator: syncedRel.narratorSummary,
            series: syncedRel.seriesSummary,
            seriesIndex: syncedRel.seriesIndexSummary,
            publisher: entry.publisher ?? null,
            description: entry.description ?? null,
            publishedYear: entry.publishedYear ?? null,
            publishedDate: entry.publishedDate ?? null,
            genresJson: nextGenresJson,
            tagsJson: nextTagsJson,
            language: entry.language ?? null,
            asin: entry.asin ?? null,
            isbn: entry.isbn ?? null,
            explicit: entry.explicit,
            abridged: entry.abridged,
            matchedSource: entry.matchedSource ?? null,
            matchedMethod: entry.matchedMethod ?? null,
            matchedAt: entry.matchedAt ?? null,
            metadataUpdatedAt:
              entry.metadataUpdatedAt ?? entry.matchedAt ?? (mode === 'overwrite' ? nowIso : null),
            updatedAt: preservedUpdatedAt,
          })
          .where(eq(books.id, target.id))
          .run();
      }
    }
  }

  // 14. Book Chapters
  if (categorySet.has('chapters') && snapshot.chapters && snapshot.chapters.length > 0) {
    const matchedIds = Array.from(
      new Set(
        snapshot.chapters
          .map((c) => bookMap.get(c.bookKey)?.bookId)
          .filter((id): id is string => Boolean(id))
      )
    );

    const allTargetTracks =
      matchedIds.length > 0
        ? deps.db
            .select({
              id: tracks.id,
              bookId: tracks.bookId,
              versionId: tracks.versionId,
              trackIndex: tracks.trackIndex,
              durationSec: tracks.durationSec,
              missingAt: tracks.missingAt,
            })
            .from(tracks)
            .where(inArray(tracks.bookId, matchedIds))
            .all()
        : [];
    const primaryVersions =
      matchedIds.length > 0
        ? deps.db
            .select({ id: bookVersions.id, bookId: bookVersions.bookId })
            .from(bookVersions)
            .where(
              and(
                inArray(bookVersions.bookId, matchedIds),
                eq(bookVersions.isPrimary, true),
                isNull(bookVersions.trashedAt)
              )
            )
            .all()
        : [];
    const primaryVersionByBook = new Map(primaryVersions.map((v) => [v.bookId, v.id]));
    const tracksByBook = new Map<string, typeof allTargetTracks>();
    for (const t of allTargetTracks) {
      const list = tracksByBook.get(t.bookId);
      if (list) list.push(t);
      else tracksByBook.set(t.bookId, [t]);
    }

    const existingChapters =
      matchedIds.length > 0
        ? deps.db
            .select({
              bookId: chapters.bookId,
              trackId: chapters.trackId,
              chapterIndex: chapters.chapterIndex,
              title: chapters.title,
              startSec: chapters.startSec,
              endSec: chapters.endSec,
            })
            .from(chapters)
            .where(inArray(chapters.bookId, matchedIds))
            .all()
        : [];
    const chaptersByBook = new Map<string, typeof existingChapters>();
    for (const ch of existingChapters) {
      const list = chaptersByBook.get(ch.bookId);
      if (list) list.push(ch);
      else chaptersByBook.set(ch.bookId, [ch]);
    }

    for (const entry of snapshot.chapters) {
      const matched = bookMap.get(entry.bookKey);
      if (!matched) {
        stats.chapters.unmatched++;
        continue;
      }
      const target = targetBookRowById.get(matched.bookId);
      if (!target) {
        stats.chapters.unmatched++;
        continue;
      }
      const primaryTracks = selectPrimaryTracksForBook(
        tracksByBook.get(target.id) ?? [],
        primaryVersionByBook.get(target.id) ?? null
      );
      if (primaryTracks.length === 0 || entry.chapters.length === 0) {
        stats.chapters.skipped++;
        continue;
      }

      const curGlobal = toGlobalBookChapters(primaryTracks, chaptersByBook.get(target.id) ?? []);
      const mapped = mapBookChaptersToTracks(
        entry.chapters.map((c) => ({ title: c.title, startSec: c.startSec, endSec: c.endSec })),
        primaryTracks.map((t) => ({
          id: t.id,
          trackIndex: t.trackIndex,
          durationSec: t.durationSec,
        }))
      );

      const curFp = normalizeChaptersFingerprint(curGlobal);
      const nextFp = normalizeChaptersFingerprint(mapped.normalizedBookChapters);
      if (curFp === nextFp) {
        stats.chapters.skipped++;
        continue;
      }

      const srcMs = parseIsoMs(entry.updatedAt);
      const dstMs = parseIsoMs(target.updatedAt);
      const srcChaptersMs = parseIsoMs(entry.chaptersUpdatedAt ?? null);
      const dstChaptersMs = parseIsoMs(target.chaptersUpdatedAt ?? null);
      let shouldApply = curGlobal.length === 0 || mode === 'overwrite';
      if (!shouldApply) {
        if (srcChaptersMs === 0 && dstChaptersMs > 0) {
          shouldApply = false;
        } else if (srcChaptersMs > 0) {
          shouldApply = dstChaptersMs === 0 || srcChaptersMs > dstChaptersMs;
        } else {
          shouldApply = srcMs > 0 && srcMs > dstMs;
        }
      }
      if (!shouldApply) {
        stats.chapters.skipped++;
        continue;
      }

      const isCreated = curGlobal.length === 0;
      if (isCreated) stats.chapters.created++;
      else stats.chapters.updated++;

      pushChange({
        category: 'chapters',
        action: isCreated ? 'created' : 'updated',
        label: target.title,
        bookId: target.id,
        detail: `${mapped.mapped.length} chapters`,
      });

      if (!dryRun) {
        const primaryTrackIds = primaryTracks.map((t) => t.id);
        if (primaryTrackIds.length > 0) {
          deps.db
            .delete(chapters)
            .where(and(eq(chapters.bookId, target.id), inArray(chapters.trackId, primaryTrackIds)))
            .run();
        } else {
          deps.db.delete(chapters).where(eq(chapters.bookId, target.id)).run();
        }
        for (const ch of mapped.mapped) {
          deps.db
            .insert(chapters)
            .values({
              id: generateId(),
              bookId: target.id,
              trackId: ch.trackId,
              chapterIndex: ch.chapterIndex,
              title: ch.title,
              startSec: ch.startSec,
              endSec: ch.endSec,
            })
            .run();
        }
        const nextChaptersUpdatedAt =
          entry.chaptersUpdatedAt ?? (mode === 'overwrite' ? nowIso : entry.updatedAt);
        deps.db
          .update(books)
          .set({
            chaptersUpdatedAt: nextChaptersUpdatedAt,
            updatedAt: nextChaptersUpdatedAt,
          })
          .where(eq(books.id, target.id))
          .run();
      }
    }
  }

  // 15. Book Covers (manifest diff — binaries transferred by remote sync)
  if (categorySet.has('bookCovers') && snapshot.bookCovers) {
    for (const entry of snapshot.bookCovers) {
      const matched = bookMap.get(entry.bookKey);
      if (!matched) {
        stats.bookCovers.unmatched++;
        continue;
      }
      const target = targetBookRowById.get(matched.bookId);
      if (!target) {
        stats.bookCovers.unmatched++;
        continue;
      }

      const localInfo = target.coverPath
        ? preinspectedBookCovers?.has(target.id)
          ? (preinspectedBookCovers.get(target.id) ?? null)
          : inspectLocalBookCover(
              deps.config.coversDir,
              target.coverPath,
              target.coverHash,
              target.coverMime
            )
        : null;

      if (localInfo && localInfo.hash === entry.coverHash) {
        stats.bookCovers.skipped++;
        continue;
      }

      const srcCoverMs = parseIsoMs(entry.coverUpdatedAt ?? null);
      const dstCoverMs = parseIsoMs(target.coverUpdatedAt ?? null);
      let shouldTransfer = !localInfo || mode === 'overwrite';
      if (!shouldTransfer && localInfo) {
        if (srcCoverMs === 0 && dstCoverMs > 0) {
          shouldTransfer = false;
        } else if (srcCoverMs > 0) {
          shouldTransfer = dstCoverMs === 0 || srcCoverMs > dstCoverMs;
        } else {
          shouldTransfer = entry.coverMtimeMs > localInfo.mtimeMs;
        }
      }
      if (!shouldTransfer) {
        stats.bookCovers.skipped++;
        continue;
      }

      const isCreated = !localInfo;
      if (isCreated) stats.bookCovers.created++;
      else stats.bookCovers.updated++;

      neededBookCovers.push({
        sourceBookKey: entry.bookKey,
        targetBookId: target.id,
        expectedHash: entry.coverHash,
        expectedMtimeMs: entry.coverMtimeMs,
        expectedMime: entry.coverMime ?? null,
      });

      pushChange({
        category: 'bookCovers',
        action: isCreated ? 'created' : 'updated',
        label: target.title,
        bookId: target.id,
        detail: isCreated ? 'Cover image' : 'Updated cover image',
      });
    }
  }

  // 16. Author & Series Profiles (bios, portraits manifest diff, series descriptions)
  if (categorySet.has('authorSeriesProfiles') && snapshot.authorSeriesProfiles) {
    const localAuthors = deps.db.select().from(authors).all();
    const authorByNameLower = new Map(localAuthors.map((a) => [a.nameLower, a]));

    for (const srcAuthor of snapshot.authorSeriesProfiles.authors) {
      const target = authorByNameLower.get(srcAuthor.nameLower);
      if (!target) {
        stats.authorSeriesProfiles.unmatched++;
        continue;
      }

      let changed = false;
      const srcUpdatedMs = parseIsoMs(srcAuthor.updatedAt);
      const dstUpdatedMs = parseIsoMs(target.updatedAt);

      if (
        srcAuthor.bio &&
        srcAuthor.bio !== target.bio &&
        (!target.bio || mode === 'overwrite' || srcUpdatedMs > dstUpdatedMs)
      ) {
        changed = true;
        const isCreated = !target.bio;
        if (isCreated) stats.authorSeriesProfiles.created++;
        else stats.authorSeriesProfiles.updated++;

        pushChange({
          category: 'authorSeriesProfiles',
          action: isCreated ? 'created' : 'updated',
          label: `Author: ${target.name}`,
          detail: 'Bio',
        });

        if (!dryRun) {
          deps.db
            .update(authors)
            .set({
              bio: srcAuthor.bio,
              updatedAt: mode === 'merge' ? srcAuthor.updatedAt : nowIso,
            })
            .where(eq(authors.id, target.id))
            .run();
        }
      }

      if (srcAuthor.imageHash) {
        const localImg = target.imagePath
          ? preinspectedAuthorImages?.has(target.id)
            ? (preinspectedAuthorImages.get(target.id) ?? null)
            : inspectLocalAuthorImage(deps.config.coversDir, target.imagePath, target.imageHash)
          : null;
        if (!localImg || localImg.hash !== srcAuthor.imageHash) {
          const srcMtime = srcAuthor.imageMtimeMs ?? 0;
          if (!localImg || mode === 'overwrite' || srcMtime > localImg.mtimeMs) {
            changed = true;
            const isCreated = !localImg;
            if (isCreated) stats.authorSeriesProfiles.created++;
            else stats.authorSeriesProfiles.updated++;

            neededAuthorImages.push({
              sourceAuthorId: srcAuthor.sourceAuthorId,
              authorNameLower: srcAuthor.nameLower,
              targetAuthorId: target.id,
              expectedHash: srcAuthor.imageHash,
              expectedMtimeMs: srcMtime,
            });

            pushChange({
              category: 'authorSeriesProfiles',
              action: isCreated ? 'created' : 'updated',
              label: `Author: ${target.name}`,
              detail: 'Portrait image',
            });
          }
        }
      }

      if (!changed) {
        stats.authorSeriesProfiles.skipped++;
      }
    }

    const localSeries = deps.db.select().from(series).all();
    const seriesByNameLower = new Map(localSeries.map((s) => [s.nameLower, s]));

    for (const srcSeries of snapshot.authorSeriesProfiles.series) {
      const target = seriesByNameLower.get(srcSeries.nameLower);
      if (!target) {
        stats.authorSeriesProfiles.unmatched++;
        continue;
      }

      const srcUpdatedMs = parseIsoMs(srcSeries.updatedAt);
      const dstUpdatedMs = parseIsoMs(target.updatedAt);
      if (
        srcSeries.description &&
        srcSeries.description !== target.description &&
        (!target.description || mode === 'overwrite' || srcUpdatedMs > dstUpdatedMs)
      ) {
        const isCreated = !target.description;
        if (isCreated) stats.authorSeriesProfiles.created++;
        else stats.authorSeriesProfiles.updated++;

        pushChange({
          category: 'authorSeriesProfiles',
          action: isCreated ? 'created' : 'updated',
          label: `Series: ${target.name}`,
          detail: 'Description',
        });

        if (!dryRun) {
          deps.db
            .update(series)
            .set({
              description: srcSeries.description,
              updatedAt: mode === 'merge' ? srcSeries.updatedAt : nowIso,
            })
            .where(eq(series.id, target.id))
            .run();
        }
      } else {
        stats.authorSeriesProfiles.skipped++;
      }
    }
  }

  // 17. Server & Organizer Config
  if (categorySet.has('serverConfig') && snapshot.serverConfig) {
    const safeKeySet = new Set<string>(SAFE_SYNC_APP_SETTING_KEYS);
    const existingSettings = deps.db
      .select()
      .from(appSettings)
      .where(inArray(appSettings.key, [...SAFE_SYNC_APP_SETTING_KEYS, INBOX_CONFIG_KEY]))
      .all();
    const settingByKey = new Map(existingSettings.map((r) => [r.key, r]));

    for (const [key, entry] of Object.entries(snapshot.serverConfig.appSettings)) {
      if (!safeKeySet.has(key)) continue;
      const existing = settingByKey.get(key);
      if (existing && existing.valueJson === entry.valueJson) {
        stats.serverConfig.skipped++;
        continue;
      }
      const srcMs = parseIsoMs(entry.updatedAt);
      const dstMs = parseIsoMs(existing?.updatedAt);
      if (existing && mode === 'merge' && srcMs <= dstMs) {
        stats.serverConfig.skipped++;
        continue;
      }

      const isCreated = !existing;
      if (isCreated) stats.serverConfig.created++;
      else stats.serverConfig.updated++;

      pushChange({
        category: 'serverConfig',
        action: isCreated ? 'created' : 'updated',
        label: `Setting: ${key}`,
      });

      if (!dryRun) {
        const nextUpdatedAt = mode === 'merge' ? entry.updatedAt : nowIso;
        deps.db
          .insert(appSettings)
          .values({ key, valueJson: entry.valueJson, updatedAt: nextUpdatedAt })
          .onConflictDoUpdate({
            target: appSettings.key,
            set: { valueJson: entry.valueJson, updatedAt: nextUpdatedAt },
          })
          .run();
      }
    }

    const allLibs = deps.db.select().from(libraries).all();
    const libByNameLower = new Map(allLibs.map((l) => [l.name.trim().toLowerCase(), l]));

    // Inbox non-path settings
    if (snapshot.serverConfig.inboxSettings) {
      const srcInbox = snapshot.serverConfig.inboxSettings;
      const existingInboxRow = settingByKey.get(INBOX_CONFIG_KEY);
      let existingParsed: Record<string, unknown> = {};
      if (existingInboxRow) {
        try {
          existingParsed = JSON.parse(existingInboxRow.valueJson) as Record<string, unknown>;
        } catch {
          existingParsed = {};
        }
      }

      const mappedDefaultLibId = srcInbox.defaultLibraryName
        ? (libByNameLower.get(srcInbox.defaultLibraryName.trim().toLowerCase())?.id ??
          (typeof existingParsed.defaultLibraryId === 'string'
            ? existingParsed.defaultLibraryId
            : null))
        : null;
      const mappedRules = srcInbox.routingRules
        .map((r) => {
          const lib = libByNameLower.get(r.libraryName.trim().toLowerCase());
          if (!lib) return null;
          return {
            id: r.id,
            libraryId: lib.id,
            field: r.field,
            pattern: r.pattern,
            enabled: r.enabled,
          };
        })
        .filter((r): r is NonNullable<typeof r> => r !== null);

      const mergedInbox = {
        ...existingParsed,
        // Always preserve local machine's inboxPath (including explicit null)
        inboxPath:
          existingParsed.inboxPath === null
            ? null
            : typeof existingParsed.inboxPath === 'string'
              ? existingParsed.inboxPath
              : '',
        defaultLibraryId: mappedDefaultLibId,
        audibleRegion: srcInbox.audibleRegion,
        autoQuickMatch: srcInbox.autoQuickMatch,
        excludeTranslators: srcInbox.excludeTranslators,
        writeSidecar: srcInbox.writeSidecar,
        analyzeLoudness: srcInbox.analyzeLoudness,
        routingRules: mappedRules,
      };
      const nextJson = JSON.stringify(mergedInbox);
      const srcMs = parseIsoMs(srcInbox.updatedAt);
      const dstMs = parseIsoMs(existingInboxRow?.updatedAt);

      if (existingInboxRow && existingInboxRow.valueJson === nextJson) {
        stats.serverConfig.skipped++;
      } else if (existingInboxRow && mode === 'merge' && srcMs <= dstMs) {
        stats.serverConfig.skipped++;
      } else {
        const isCreated = !existingInboxRow;
        if (isCreated) stats.serverConfig.created++;
        else stats.serverConfig.updated++;

        pushChange({
          category: 'serverConfig',
          action: isCreated ? 'created' : 'updated',
          label: 'Inbox Settings',
        });

        if (!dryRun) {
          const nextUpdatedAt = mode === 'merge' ? srcInbox.updatedAt : nowIso;
          deps.db
            .insert(appSettings)
            .values({ key: INBOX_CONFIG_KEY, valueJson: nextJson, updatedAt: nextUpdatedAt })
            .onConflictDoUpdate({
              target: appSettings.key,
              set: { valueJson: nextJson, updatedAt: nextUpdatedAt },
            })
            .run();
        }
      }
    }

    // Library organizer templates
    for (const orgCfg of snapshot.serverConfig.libraryOrganizerConfigs) {
      const targetLib = libByNameLower.get(orgCfg.libraryName.trim().toLowerCase());
      if (!targetLib) {
        stats.serverConfig.unmatched++;
        continue;
      }
      if (targetLib.organizationConfigJson === orgCfg.organizationConfigJson) {
        stats.serverConfig.skipped++;
        continue;
      }
      const srcMs = parseIsoMs(orgCfg.updatedAt);
      const dstMs = parseIsoMs(targetLib.updatedAt);
      if (targetLib.organizationConfigJson && mode === 'merge' && srcMs <= dstMs) {
        stats.serverConfig.skipped++;
        continue;
      }

      const isCreated = !targetLib.organizationConfigJson;
      if (isCreated) stats.serverConfig.created++;
      else stats.serverConfig.updated++;

      pushChange({
        category: 'serverConfig',
        action: isCreated ? 'created' : 'updated',
        label: `Organizer: ${targetLib.name}`,
      });

      if (!dryRun) {
        deps.db
          .update(libraries)
          .set({
            organizationConfigJson: orgCfg.organizationConfigJson,
            updatedAt: mode === 'merge' ? orgCfg.updatedAt : nowIso,
          })
          .where(eq(libraries.id, targetLib.id))
          .run();
      }
    }
  }
}
