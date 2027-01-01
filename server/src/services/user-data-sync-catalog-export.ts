import { and, asc, eq, inArray, isNull } from 'drizzle-orm';
import {
  appSettings,
  archivedBookBookmarks,
  archivedBookCollections,
  archivedBookProgress,
  archivedReadingProgress,
  archivedUserBookRatings,
  archivedUserHardcoverBooks,
  authors,
  bookEbookAlignments,
  bookEbooks,
  books,
  bookVersions,
  chapters,
  collections,
  libraries,
  narrators,
  series,
  trackedBooks,
  tracks,
  unmonitoredMissingBooks,
  userHardcoverBooks,
  userHardcoverSettings,
} from '../db/schema';
import type { AppDependencies } from '../types';
import { queryInChunks } from '../lib/sql-chunks';
import { loadBookRelationsMap } from './relations';
import {
  inspectLocalAuthorImage,
  inspectLocalBookCover,
  type SyncAssetFileInfo,
} from './user-data-sync-assets';
import type {
  PortableAudioIdentifySettings,
  PortableAuthorMissing,
  PortableAuthorProfile,
  PortableBookEbookAlignmentManifest,
  PortableBookEbookManifest,
  PortableNarratorMissing,
  PortableBookChapters,
  PortableBookCoverManifest,
  PortableBookLoudness,
  PortableBookMetadata,
  PortableBookRating,
  PortableInboxSettings,
  PortableLibraryConfig,
  PortableSeriesMissing,
  PortableSeriesProfile,
  UserDataExportV1,
  UserDataSyncCategory,
} from './user-data-sync-schemas';

export const SAFE_SYNC_APP_SETTING_KEYS = [
  'allow_registration',
  'disable_local_login',
  'book_history_enabled',
  'recycle_bin_retention_days',
  'auto_match_settings',
  'default_organization_config',
  'scan_use_path_fallback',
  'write_sidecar_metadata',
  'write_sidecar_cover',
] as const;

export const INBOX_CONFIG_KEY = 'inbox_config';
export const AUDIO_IDENTIFY_SETTINGS_KEY = 'audio_identify_settings';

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

export function selectPrimaryTracksForBook(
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
    const versionTracks = active.filter(
      (t) => t.versionId === primaryVersionId || t.versionId === null
    );
    if (versionTracks.length > 0) {
      return versionTracks.sort((a, b) => a.trackIndex - b.trackIndex);
    }
  }
  return active.sort((a, b) => a.trackIndex - b.trackIndex);
}

export function toGlobalBookChapters(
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
    const ratingRows = deps.db
      .select()
      .from(archivedUserBookRatings)
      .where(eq(archivedUserBookRatings.userId, userId))
      .orderBy(asc(archivedUserBookRatings.archivedAt))
      .all();
    const archColRows = deps.db
      .select()
      .from(archivedBookCollections)
      .where(eq(archivedBookCollections.userId, userId))
      .orderBy(asc(archivedBookCollections.archivedAt))
      .all();
    const colNameById = new Map(
      deps.db
        .select({ id: collections.id, name: collections.name })
        .from(collections)
        .all()
        .map((c) => [c.id, c.name])
    );
    const archHcRows = deps.db
      .select()
      .from(archivedUserHardcoverBooks)
      .where(eq(archivedUserHardcoverBooks.userId, userId))
      .orderBy(asc(archivedUserHardcoverBooks.archivedAt))
      .all();
    const archRpRows = deps.db
      .select()
      .from(archivedReadingProgress)
      .where(eq(archivedReadingProgress.userId, userId))
      .orderBy(asc(archivedReadingProgress.archivedAt))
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
        overallPositionSec: r.overallPositionSec ?? null,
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
      userRatings: ratingRows.map((r) => ({
        asin: r.asin ?? null,
        isbn: r.isbn ?? null,
        normalizedTitle: r.normalizedTitle,
        normalizedAuthor: r.normalizedAuthor ?? null,
        relativePath: r.relativePath,
        durationSec: r.durationSec,
        rating: r.rating ?? null,
        review: r.review ?? null,
        createdAt: r.createdAt,
        updatedAt: r.updatedAt,
        archivedAt: r.archivedAt,
      })),
      bookCollections: archColRows
        .map((r) => {
          const collectionName = colNameById.get(r.collectionId);
          if (!collectionName) return null;
          return {
            collectionName,
            asin: r.asin ?? null,
            isbn: r.isbn ?? null,
            normalizedTitle: r.normalizedTitle,
            normalizedAuthor: r.normalizedAuthor ?? null,
            relativePath: r.relativePath,
            durationSec: r.durationSec,
            sortOrder: r.sortOrder,
            addedAt: r.addedAt,
            archivedAt: r.archivedAt,
          };
        })
        .filter((item): item is NonNullable<typeof item> => item !== null),
      hardcoverBooks: archHcRows.map((r) => ({
        asin: r.asin ?? null,
        isbn: r.isbn ?? null,
        normalizedTitle: r.normalizedTitle,
        normalizedAuthor: r.normalizedAuthor ?? null,
        relativePath: r.relativePath,
        durationSec: r.durationSec,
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
        lastSyncedRating: r.lastSyncedRating ?? null,
        lastSyncedReview: r.lastSyncedReview ?? null,
        lastSyncedAt: r.lastSyncedAt ?? null,
        createdAt: r.createdAt,
        updatedAt: r.updatedAt,
        archivedAt: r.archivedAt,
      })),
      readingProgress: archRpRows.map((r) => ({
        asin: r.asin ?? null,
        isbn: r.isbn ?? null,
        ebookSha256: r.ebookSha256 ?? null,
        ebookFilename: r.ebookFilename ?? null,
        titleNorm: r.titleNorm,
        authorNorm: r.authorNorm ?? null,
        relativePathNorm: r.relativePathNorm ?? null,
        cfi: r.cfi ?? null,
        fraction: r.fraction,
        chapterIndex: r.chapterIndex ?? null,
        chapterTitle: r.chapterTitle ?? null,
        chapterFraction: r.chapterFraction ?? null,
        clientUpdatedAt: r.clientUpdatedAt,
        serverUpdatedAt: r.serverUpdatedAt,
        archivedAt: r.archivedAt,
      })),
    };
  }

  // 2. Hardcover Mappings & Non-Secret Prefs
  if (categorySet.has('hardcoverMappings')) {
    const hcSettings = deps.db
      .select({
        autoSync: userHardcoverSettings.autoSync,
        syncReviews: userHardcoverSettings.syncReviews,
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
            syncReviews: Boolean(hcSettings.syncReviews),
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
          lastSyncedRating: r.lastSyncedRating ?? null,
          lastSyncedReview: r.lastSyncedReview ?? null,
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
      // Export all series rows so toggling `tracked` or `ignoreMissingReleased` back to false
      // propagates across peers via `updatedAt` even when `audibleCheckedAt` is null.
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

    const narratorRows = deps.db.select().from(narrators).all();
    const exportedNarrators: PortableNarratorMissing[] = [];
    for (const n of narratorRows) {
      if (n.audibleCheckedAt) {
        exportedNarrators.push({
          name: n.name,
          nameLower: n.nameLower,
          audibleMissingCount: n.audibleMissingCount ?? null,
          audibleMissingJson: n.audibleMissingJson ?? null,
          audibleCheckedAt: n.audibleCheckedAt ?? null,
          audibleCheckedRegion: n.audibleCheckedRegion ?? null,
          audibleIncludeHardcover:
            n.audibleIncludeHardcover === null || n.audibleIncludeHardcover === undefined
              ? null
              : Boolean(n.audibleIncludeHardcover),
          updatedAt: n.updatedAt,
        });
      }
    }

    exported.missingAndUpcoming = {
      series: exportedSeries,
      authors: exportedAuthors,
      narrators: exportedNarrators,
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
    ? deps.db
        .select()
        .from(books)
        .where(and(isNull(books.trashedAt), isNull(books.missingAt)))
        .all()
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
        dramatized: Boolean(b.dramatized),
        matchedSource: b.matchedSource ?? null,
        matchedSourceUrl: b.matchedSourceUrl ?? null,
        matchedMethod: b.matchedMethod ?? null,
        matchedAt: b.matchedAt ?? null,
        audioTranscript: b.audioTranscript ?? null,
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
      const allChapters = queryInChunks(activeBookIds, (chunk) =>
        deps.db
          .select({
            bookId: chapters.bookId,
            trackId: chapters.trackId,
            chapterIndex: chapters.chapterIndex,
            title: chapters.title,
            startSec: chapters.startSec,
            endSec: chapters.endSec,
          })
          .from(chapters)
          .where(inArray(chapters.bookId, chunk))
          .all()
      );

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
        const trackRows = queryInChunks(bwIds, (chunk) =>
          deps.db
            .select({
              id: tracks.id,
              bookId: tracks.bookId,
              versionId: tracks.versionId,
              trackIndex: tracks.trackIndex,
              durationSec: tracks.durationSec,
              missingAt: tracks.missingAt,
            })
            .from(tracks)
            .where(inArray(tracks.bookId, chunk))
            .all()
        );

        const primaryVersionRows = queryInChunks(bwIds, (chunk) =>
          deps.db
            .select({ id: bookVersions.id, bookId: bookVersions.bookId })
            .from(bookVersions)
            .where(
              and(
                inArray(bookVersions.bookId, chunk),
                eq(bookVersions.isPrimary, true),
                isNull(bookVersions.trashedAt)
              )
            )
            .all()
        );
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

  // 8b. Managed Companion EPUBs & Whisper Alignments (manifest only — binaries transferred on demand).
  // Intentionally excludes `storage_kind = 'library'` ebooks: like audio tracks, they live in host
  // library folders on disk and are synced at the storage/NAS layer rather than copied over HTTP.
  if (categorySet.has('bookMetadata') || categorySet.has('bookCovers')) {
    const activeBookIdSet = new Set(activeBooks.map((b) => b.id));
    const managedEbooks = deps.db
      .select()
      .from(bookEbooks)
      .where(eq(bookEbooks.storageKind, 'managed'))
      .all()
      .filter((e) => activeBookIdSet.has(e.bookId));
    if (managedEbooks.length > 0) {
      const ebookOut: PortableBookEbookManifest[] = [];
      for (const e of managedEbooks) {
        referencedBookIds.add(e.bookId);
        ebookOut.push({
          bookKey: e.bookId,
          sourceEbookId: e.id,
          sha256: e.sha256,
          filename: e.filename,
          label: e.label ?? null,
          isPrimary: Boolean(e.isPrimary),
          mimeType: e.mimeType,
          sizeBytes: e.sizeBytes,
          updatedAt: e.updatedAt,
        });
      }
      exported.bookEbooks = ebookOut;
    }

    const readyAlignments = deps.db
      .select()
      .from(bookEbookAlignments)
      .where(eq(bookEbookAlignments.status, 'ready'))
      .all()
      .filter((a) => activeBookIdSet.has(a.bookId));
    if (readyAlignments.length > 0) {
      const alignOut: PortableBookEbookAlignmentManifest[] = [];
      const seenAlignKeys = new Set<string>();
      for (const a of readyAlignments) {
        const alignKey = `${a.bookId}:${a.ebookSha256}:${a.versionId}`;
        if (seenAlignKeys.has(alignKey)) continue;
        seenAlignKeys.add(alignKey);
        referencedBookIds.add(a.bookId);
        alignOut.push({
          bookKey: a.bookId,
          ebookSha256: a.ebookSha256,
          versionId: a.versionId,
          cueCount: a.cueCount,
          matchedRatio: a.matchedRatio,
          whisperModel: a.whisperModel,
          durationMs: a.durationMs,
          updatedAt: a.updatedAt,
        });
      }
      exported.bookEbookAlignments = alignOut;
    }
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
      // Include all authors (even when bio is null) so cleared bios propagate via updatedAt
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

    const exportedSeries: PortableSeriesProfile[] = [];
    for (const s of seriesRows) {
      // Include all series (even when description is null) so cleared descriptions propagate via updatedAt
      exportedSeries.push({
        name: s.name,
        nameLower: s.nameLower,
        description: s.description ?? null,
        updatedAt: s.updatedAt,
      });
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
      .where(
        inArray(appSettings.key, [
          ...SAFE_SYNC_APP_SETTING_KEYS,
          INBOX_CONFIG_KEY,
          AUDIO_IDENTIFY_SETTINGS_KEY,
        ])
      )
      .all();

    const safeSettingsMap: Record<string, { valueJson: string; updatedAt: string }> = {};
    let inboxSettings: PortableInboxSettings | null = null;
    let audioIdentifySettings: PortableAudioIdentifySettings | null = null;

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
      } else if (row.key === AUDIO_IDENTIFY_SETTINGS_KEY) {
        // Export ONLY non-secret audio identify fields; never export apiKeyEncrypted or enabled
        try {
          const parsed = JSON.parse(row.valueJson) as Record<string, unknown>;
          audioIdentifySettings = {
            provider: parsed.provider === 'openai_compatible' ? 'openai_compatible' : 'gemini',
            geminiModel:
              typeof parsed.geminiModel === 'string' && parsed.geminiModel.trim()
                ? parsed.geminiModel.trim().slice(0, 120)
                : 'gemini-3.5-flash-lite',
            openaiBaseUrl:
              typeof parsed.openaiBaseUrl === 'string' && parsed.openaiBaseUrl.trim()
                ? parsed.openaiBaseUrl.trim().slice(0, 300)
                : 'https://api.openai.com/v1',
            openaiModel:
              typeof parsed.openaiModel === 'string' && parsed.openaiModel.trim()
                ? parsed.openaiModel.trim().slice(0, 120)
                : 'whisper-1',
            introSeconds:
              typeof parsed.introSeconds === 'number' && Number.isFinite(parsed.introSeconds)
                ? Math.max(15, Math.min(180, Math.round(parsed.introSeconds)))
                : 60,
            outroSeconds:
              typeof parsed.outroSeconds === 'number' && Number.isFinite(parsed.outroSeconds)
                ? Math.max(0, Math.min(120, Math.round(parsed.outroSeconds)))
                : 45,
            autoFallbackInInbox: Boolean(parsed.autoFallbackInInbox),
            updatedAt: row.updatedAt,
          };
        } catch {
          // ignore malformed audio_identify_settings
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

    const libraryConfigs: PortableLibraryConfig[] = allLibs.map((l) => ({
      libraryName: l.name,
      icon: l.icon,
      usePathFallback: Boolean(l.usePathFallback),
      displayOrder: l.displayOrder,
      organizationConfigJson: l.organizationConfigJson ?? null,
      updatedAt: l.updatedAt,
    }));

    exported.serverConfig = {
      appSettings: safeSettingsMap,
      inboxSettings,
      audioIdentifySettings,
      libraryOrganizerConfigs,
      libraryConfigs,
    };
  }
}
