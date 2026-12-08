import type { Database } from 'bun:sqlite';
import { and, asc, eq, inArray, isNotNull, isNull, sql } from 'drizzle-orm';
import type { AppDatabase } from '../db';
import {
  authors,
  bookAuthors,
  bookNarrators,
  bookSeries,
  books,
  chapters,
  narrators,
  series,
  tracks,
} from '../db/schema';
import {
  type AudibleAuthorBookItem,
  type AudibleSeriesBookItem,
  countReleasedMissingBooks,
  filterMissingAudibleAuthorBooks,
  filterMissingAudibleSeriesBooks,
} from '../lib/audible';
import { generateId } from '../lib/crypto';
import { normalizeAuthorNames, normalizeAuthorRole } from '../lib/metadata-utils';
import { naturalCompare } from '../lib/natural-sort';
import { type BookHistoryActor, recordBookDiff } from './book-history';

export interface SeriesEntryInput {
  name: string;
  sequence: string | null;
}

export interface BookRelationsDTO {
  authors: Array<{ id: string; name: string }>;
  narrators: Array<{ id: string; name: string }>;
  seriesList: Array<{ id: string; name: string; sequence: string | null }>;
  sizeBytes?: number;
  chapterCount?: number;
}

/**
 * Splits a comma/semicolon-separated author or narrator string into trimmed,
 * deduplicated names while preserving order.
 */
export function splitNames(raw: string | null | undefined): string[] {
  if (!raw) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of raw.split(/[,;]+/)) {
    const cleaned = part.trim();
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(cleaned);
    }
  }
  return out;
}

export function dedupeSeriesEntries(entries: SeriesEntryInput[]): SeriesEntryInput[] {
  const seen = new Set<string>();
  const out: SeriesEntryInput[] = [];
  for (const entry of entries) {
    const name = entry.name.trim();
    if (!name) continue;
    const key = name.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      const seq =
        entry.sequence !== null && entry.sequence !== undefined
          ? entry.sequence.trim() || null
          : null;
      out.push({ name, sequence: seq });
    }
  }
  return out;
}

export function compareSeriesSequence(
  seqA: string | null,
  seqB: string | null,
  titleA: string,
  titleB: string
): number {
  const numA = seqA ? Number.parseFloat(seqA.replace(/^#/, '')) : Number.NaN;
  const numB = seqB ? Number.parseFloat(seqB.replace(/^#/, '')) : Number.NaN;
  const validA = Number.isFinite(numA);
  const validB = Number.isFinite(numB);

  if (validA && validB && numA !== numB) return numA - numB;
  if (validA && !validB) return -1;
  if (!validA && validB) return 1;
  if (seqA && seqB && seqA !== seqB) return naturalCompare(seqA, seqB);
  return naturalCompare(titleA, titleB);
}

export interface SyncBookRelationsOptions {
  /**
   * When true (explicit user or Audible metadata edits), if an existing author,
   * narrator, or series matches case-insensitively with different capitalization
   * (e.g. "Limitless lands" -> "Limitless Lands"), update the entity's canonical
   * name and refresh denormalized summaries on sibling books sharing that entity.
   * May be a boolean or per-entity flags for selective Quick Match overwrites.
   */
  updateEntityCasing?:
    | boolean
    | {
        authors?: boolean;
        narrators?: boolean;
        series?: boolean;
      };
}

function upsertAuthor(
  db: AppDatabase,
  rawName: string,
  nowIso: string,
  updateCasing = false
): { id: string; name: string; renamed: boolean } {
  const name = normalizeAuthorRole(rawName);
  const nameLower = name.toLowerCase();
  const existing = db
    .select({ id: authors.id, name: authors.name })
    .from(authors)
    .where(eq(authors.nameLower, nameLower))
    .get();
  if (existing) {
    if (updateCasing && existing.name !== name) {
      db.update(authors).set({ name, updatedAt: nowIso }).where(eq(authors.id, existing.id)).run();
      return { id: existing.id, name, renamed: true };
    }
    return { id: existing.id, name: existing.name, renamed: false };
  }

  const id = generateId();
  db.insert(authors)
    .values({
      id,
      name,
      nameLower,
      bio: null,
      imagePath: null,
      createdAt: nowIso,
      updatedAt: nowIso,
    })
    .run();
  return { id, name, renamed: false };
}

function upsertNarrator(
  db: AppDatabase,
  name: string,
  nowIso: string,
  updateCasing = false
): { id: string; name: string; renamed: boolean } {
  const nameLower = name.toLowerCase();
  const existing = db
    .select({ id: narrators.id, name: narrators.name })
    .from(narrators)
    .where(eq(narrators.nameLower, nameLower))
    .get();
  if (existing) {
    if (updateCasing && existing.name !== name) {
      db.update(narrators)
        .set({ name, updatedAt: nowIso })
        .where(eq(narrators.id, existing.id))
        .run();
      return { id: existing.id, name, renamed: true };
    }
    return { id: existing.id, name: existing.name, renamed: false };
  }

  const id = generateId();
  db.insert(narrators)
    .values({
      id,
      name,
      nameLower,
      createdAt: nowIso,
      updatedAt: nowIso,
    })
    .run();
  return { id, name, renamed: false };
}

function upsertSeries(
  db: AppDatabase,
  name: string,
  nowIso: string,
  updateCasing = false
): { id: string; name: string; renamed: boolean } {
  const nameLower = name.toLowerCase();
  const existing = db
    .select({ id: series.id, name: series.name })
    .from(series)
    .where(eq(series.nameLower, nameLower))
    .get();
  if (existing) {
    if (updateCasing && existing.name !== name) {
      db.update(series).set({ name, updatedAt: nowIso }).where(eq(series.id, existing.id)).run();
      return { id: existing.id, name, renamed: true };
    }
    return { id: existing.id, name: existing.name, renamed: false };
  }

  const id = generateId();
  db.insert(series)
    .values({
      id,
      name,
      nameLower,
      description: null,
      createdAt: nowIso,
      updatedAt: nowIso,
    })
    .run();
  return { id, name, renamed: false };
}

/**
 * Resolves author, narrator, and series names against any existing canonical
 * entities in the database (case-insensitive via `name_lower`), without mutating
 * the database. Used by the scanner so denormalized `books.*` fields always match
 * canonical entity casing and avoid spurious case-only metadata diffs.
 */
export function resolveCanonicalBookEntities(
  db: AppDatabase,
  input: {
    authors: string[];
    narrators: string[];
    series: SeriesEntryInput[];
  }
): {
  authors: string[];
  authorSummary: string | null;
  narrators: string[];
  narratorSummary: string | null;
  series: SeriesEntryInput[];
  seriesSummary: string | null;
  seriesIndexSummary: string | null;
} {
  const cleanAuthors = normalizeAuthorNames(splitNames(input.authors.join(',')));
  const cleanNarrators = splitNames(input.narrators.join(','));
  const cleanSeries = dedupeSeriesEntries(input.series);

  const canonicalAuthors = cleanAuthors.map((name) => {
    const existing = db
      .select({ name: authors.name })
      .from(authors)
      .where(eq(authors.nameLower, name.toLowerCase()))
      .get();
    return existing ? existing.name : name;
  });

  const canonicalNarrators = cleanNarrators.map((name) => {
    const existing = db
      .select({ name: narrators.name })
      .from(narrators)
      .where(eq(narrators.nameLower, name.toLowerCase()))
      .get();
    return existing ? existing.name : name;
  });

  const canonicalSeries = cleanSeries.map((entry) => {
    const existing = db
      .select({ name: series.name })
      .from(series)
      .where(eq(series.nameLower, entry.name.toLowerCase()))
      .get();
    return {
      name: existing ? existing.name : entry.name,
      sequence: entry.sequence,
    };
  });

  return {
    authors: canonicalAuthors,
    authorSummary: canonicalAuthors.length > 0 ? canonicalAuthors.join(', ') : null,
    narrators: canonicalNarrators,
    narratorSummary: canonicalNarrators.length > 0 ? canonicalNarrators.join(', ') : null,
    series: canonicalSeries,
    seriesSummary: canonicalSeries[0]?.name ?? null,
    seriesIndexSummary: canonicalSeries[0]?.sequence ?? null,
  };
}

/**
 * Syncs normalized authors, narrators, and series join tables for a single book.
 * Returns denormalized summaries using the canonical entity names stored in the DB.
 * Call inside an existing transaction when possible.
 */
export function syncBookRelations(
  db: AppDatabase,
  bookId: string,
  input: {
    authors: string[];
    narrators: string[];
    series: SeriesEntryInput[];
  },
  nowIso = new Date().toISOString(),
  options: SyncBookRelationsOptions = {}
): {
  authorSummary: string | null;
  narratorSummary: string | null;
  seriesSummary: string | null;
  seriesIndexSummary: string | null;
  siblingBookIds: string[];
} {
  const updateAuthorCasing =
    typeof options.updateEntityCasing === 'boolean'
      ? options.updateEntityCasing
      : (options.updateEntityCasing?.authors ?? false);
  const updateNarratorCasing =
    typeof options.updateEntityCasing === 'boolean'
      ? options.updateEntityCasing
      : (options.updateEntityCasing?.narrators ?? false);
  const updateSeriesCasing =
    typeof options.updateEntityCasing === 'boolean'
      ? options.updateEntityCasing
      : (options.updateEntityCasing?.series ?? false);
  const cleanAuthors = normalizeAuthorNames(splitNames(input.authors.join(',')));
  const cleanNarrators = splitNames(input.narrators.join(','));
  const cleanSeries = dedupeSeriesEntries(input.series);

  const canonicalAuthors: string[] = [];
  const canonicalNarrators: string[] = [];
  const canonicalSeries: SeriesEntryInput[] = [];
  const renamedAuthorIds: string[] = [];
  const renamedNarratorIds: string[] = [];
  const renamedSeriesIds: string[] = [];

  // Replace book_authors
  const insertedAuthorIds: string[] = [];
  db.delete(bookAuthors).where(eq(bookAuthors.bookId, bookId)).run();
  cleanAuthors.forEach((name, idx) => {
    const upserted = upsertAuthor(db, name, nowIso, updateAuthorCasing);
    canonicalAuthors.push(upserted.name);
    if (upserted.renamed) renamedAuthorIds.push(upserted.id);
    insertedAuthorIds.push(upserted.id);
    db.insert(bookAuthors).values({ bookId, authorId: upserted.id, position: idx }).run();
  });

  // Replace book_narrators
  db.delete(bookNarrators).where(eq(bookNarrators.bookId, bookId)).run();
  cleanNarrators.forEach((name, idx) => {
    const upserted = upsertNarrator(db, name, nowIso, updateNarratorCasing);
    canonicalNarrators.push(upserted.name);
    if (upserted.renamed) renamedNarratorIds.push(upserted.id);
    db.insert(bookNarrators).values({ bookId, narratorId: upserted.id, position: idx }).run();
  });

  // Replace book_series
  const insertedSeriesIds: string[] = [];
  db.delete(bookSeries).where(eq(bookSeries.bookId, bookId)).run();
  cleanSeries.forEach((entry, idx) => {
    const upserted = upsertSeries(db, entry.name, nowIso, updateSeriesCasing);
    canonicalSeries.push({ name: upserted.name, sequence: entry.sequence });
    if (upserted.renamed) renamedSeriesIds.push(upserted.id);
    insertedSeriesIds.push(upserted.id);
    db.insert(bookSeries)
      .values({ bookId, seriesId: upserted.id, sequence: entry.sequence, position: idx })
      .run();
  });

  if (insertedSeriesIds.length > 0) {
    reconcileSeriesAudibleMissing(db, insertedSeriesIds);
  }
  if (insertedAuthorIds.length > 0) {
    reconcileAuthorAudibleMissing(db, insertedAuthorIds);
  }

  // If any shared entity's casing changed, keep sibling books' denormalized summaries in sync
  const updatedSiblingBookIds: string[] = [];
  if (renamedAuthorIds.length > 0 || renamedNarratorIds.length > 0 || renamedSeriesIds.length > 0) {
    const siblingBookIds = new Set<string>();
    if (renamedAuthorIds.length > 0) {
      const rows = db
        .select({ bookId: bookAuthors.bookId })
        .from(bookAuthors)
        .where(inArray(bookAuthors.authorId, renamedAuthorIds))
        .all();
      for (const r of rows) {
        if (r.bookId !== bookId) siblingBookIds.add(r.bookId);
      }
    }
    if (renamedNarratorIds.length > 0) {
      const rows = db
        .select({ bookId: bookNarrators.bookId })
        .from(bookNarrators)
        .where(inArray(bookNarrators.narratorId, renamedNarratorIds))
        .all();
      for (const r of rows) {
        if (r.bookId !== bookId) siblingBookIds.add(r.bookId);
      }
    }
    if (renamedSeriesIds.length > 0) {
      const rows = db
        .select({ bookId: bookSeries.bookId })
        .from(bookSeries)
        .where(inArray(bookSeries.seriesId, renamedSeriesIds))
        .all();
      for (const r of rows) {
        if (r.bookId !== bookId) siblingBookIds.add(r.bookId);
      }
    }
    if (siblingBookIds.size > 0) {
      const siblingList = Array.from(siblingBookIds);
      refreshBookSummaries(db, siblingList, nowIso);
      updatedSiblingBookIds.push(...siblingList);
    }
  }

  const authorSummary = canonicalAuthors.length > 0 ? canonicalAuthors.join(', ') : null;
  const narratorSummary = canonicalNarrators.length > 0 ? canonicalNarrators.join(', ') : null;
  const seriesSummary = canonicalSeries[0]?.name ?? null;
  const seriesIndexSummary = canonicalSeries[0]?.sequence ?? null;

  return {
    authorSummary,
    narratorSummary,
    seriesSummary,
    seriesIndexSummary,
    siblingBookIds: updatedSiblingBookIds,
  };
}

/**
 * Re-filters cached Audible missing books (`audibleMissingJson` / `audibleMissingCount`)
 * on the given series against their currently owned (non-missing, non-trashed) books.
 * Purely local (no network calls) and a no-op for series that have not been checked on Audible.
 */
export function reconcileSeriesAudibleMissing(db: AppDatabase, seriesIds: Iterable<string>): void {
  const uniqueIds = Array.from(new Set(seriesIds)).filter(Boolean);
  if (uniqueIds.length === 0) return;

  const seriesRows = db
    .select({
      id: series.id,
      audibleMissingJson: series.audibleMissingJson,
      audibleMissingCount: series.audibleMissingCount,
    })
    .from(series)
    .where(and(inArray(series.id, uniqueIds), isNotNull(series.audibleMissingJson)))
    .all();

  if (seriesRows.length === 0) return;

  for (const s of seriesRows) {
    if (!s.audibleMissingJson) continue;
    let cachedMissing: AudibleSeriesBookItem[];
    try {
      const parsed = JSON.parse(s.audibleMissingJson);
      if (!Array.isArray(parsed) || parsed.length === 0) continue;
      cachedMissing = parsed as AudibleSeriesBookItem[];
    } catch {
      continue;
    }

    const ownedBooks = db
      .select({
        asin: books.asin,
        sequence: bookSeries.sequence,
        title: books.title,
      })
      .from(bookSeries)
      .innerJoin(books, eq(books.id, bookSeries.bookId))
      .where(and(eq(bookSeries.seriesId, s.id), isNull(books.missingAt), isNull(books.trashedAt)))
      .all();

    const nextMissing = filterMissingAudibleSeriesBooks(cachedMissing, ownedBooks);
    const nextCount = countReleasedMissingBooks(nextMissing);

    if (nextMissing.length !== cachedMissing.length || nextCount !== s.audibleMissingCount) {
      db.update(series)
        .set({
          audibleMissingJson: JSON.stringify(nextMissing),
          audibleMissingCount: nextCount,
        })
        .where(eq(series.id, s.id))
        .run();
    }
  }
}

/**
 * Re-filters cached Audible missing books (`audibleMissingJson` / `audibleMissingCount`)
 * on the given authors against their currently owned (non-missing, non-trashed) books.
 * Purely local (no network calls) and a no-op for authors that have not been checked on Audible.
 */
export function reconcileAuthorAudibleMissing(db: AppDatabase, authorIds: Iterable<string>): void {
  const uniqueIds = Array.from(new Set(authorIds)).filter(Boolean);
  if (uniqueIds.length === 0) return;

  const authorRows = db
    .select({
      id: authors.id,
      audibleMissingJson: authors.audibleMissingJson,
      audibleMissingCount: authors.audibleMissingCount,
    })
    .from(authors)
    .where(and(inArray(authors.id, uniqueIds), isNotNull(authors.audibleMissingJson)))
    .all();

  if (authorRows.length === 0) return;

  for (const a of authorRows) {
    if (!a.audibleMissingJson) continue;
    let cachedMissing: AudibleAuthorBookItem[];
    try {
      const parsed = JSON.parse(a.audibleMissingJson);
      if (!Array.isArray(parsed) || parsed.length === 0) continue;
      cachedMissing = parsed as AudibleAuthorBookItem[];
    } catch {
      continue;
    }

    const ownedRows = db
      .select({
        id: books.id,
        asin: books.asin,
        title: books.title,
      })
      .from(bookAuthors)
      .innerJoin(books, eq(books.id, bookAuthors.bookId))
      .where(and(eq(bookAuthors.authorId, a.id), isNull(books.missingAt), isNull(books.trashedAt)))
      .all();

    const relMap = loadBookRelationsMap(
      db,
      ownedRows.map((b) => b.id)
    );
    const ownedBooks = ownedRows.map((b) => ({
      asin: b.asin,
      title: b.title,
      series: (relMap.get(b.id)?.seriesList ?? []).map((s) => ({
        name: s.name,
        sequence: s.sequence,
      })),
    }));

    const nextMissing = filterMissingAudibleAuthorBooks(cachedMissing, ownedBooks);
    const nextCount = countReleasedMissingBooks(nextMissing);

    if (nextMissing.length !== cachedMissing.length || nextCount !== a.audibleMissingCount) {
      db.update(authors)
        .set({
          audibleMissingJson: JSON.stringify(nextMissing),
          audibleMissingCount: nextCount,
        })
        .where(eq(authors.id, a.id))
        .run();
    }
  }
}

/**
 * Reconciles cached Audible missing books for all series linked to `bookId`.
 */
export function reconcileBookSeriesAudibleMissing(db: AppDatabase, bookId: string): void {
  const rows = db
    .select({ seriesId: bookSeries.seriesId })
    .from(bookSeries)
    .where(eq(bookSeries.bookId, bookId))
    .all();
  if (rows.length > 0) {
    reconcileSeriesAudibleMissing(
      db,
      rows.map((r) => r.seriesId)
    );
  }
}

/**
 * Removes empty authors (without custom bio/image), narrators, and series that have no remaining books.
 */
export function cleanupOrphanedEntities(db: AppDatabase): void {
  const usedAuthorIds = new Set(
    db
      .select({ id: bookAuthors.authorId })
      .from(bookAuthors)
      .all()
      .map((r) => r.id)
  );
  const allAuthors = db.select().from(authors).all();
  for (const a of allAuthors) {
    if (!usedAuthorIds.has(a.id) && !a.bio && !a.imagePath) {
      db.delete(authors).where(eq(authors.id, a.id)).run();
    }
  }

  const usedNarratorIds = new Set(
    db
      .select({ id: bookNarrators.narratorId })
      .from(bookNarrators)
      .all()
      .map((r) => r.id)
  );
  const allNarrators = db.select().from(narrators).all();
  for (const n of allNarrators) {
    if (!usedNarratorIds.has(n.id)) {
      db.delete(narrators).where(eq(narrators.id, n.id)).run();
    }
  }

  const usedSeriesIds = new Set(
    db
      .select({ id: bookSeries.seriesId })
      .from(bookSeries)
      .all()
      .map((r) => r.id)
  );
  const allSeries = db.select().from(series).all();
  for (const s of allSeries) {
    if (!usedSeriesIds.has(s.id)) {
      db.delete(series).where(eq(series.id, s.id)).run();
    }
  }
}

/**
 * Loads structured authors, narrators, and seriesList for a set of books in 3 fast queries.
 */
export function loadBookRelationsMap(
  db: AppDatabase,
  bookIds?: string[]
): Map<string, BookRelationsDTO> {
  const result = new Map<string, BookRelationsDTO>();
  if (bookIds && bookIds.length === 0) return result;

  const ensure = (bookId: string): BookRelationsDTO => {
    let entry = result.get(bookId);
    if (!entry) {
      entry = { authors: [], narrators: [], seriesList: [], sizeBytes: 0, chapterCount: 0 };
      result.set(bookId, entry);
    }
    return entry;
  };

  const authorRows = bookIds
    ? db
        .select({
          bookId: bookAuthors.bookId,
          id: authors.id,
          name: authors.name,
          position: bookAuthors.position,
        })
        .from(bookAuthors)
        .innerJoin(authors, eq(bookAuthors.authorId, authors.id))
        .where(inArray(bookAuthors.bookId, bookIds))
        .orderBy(asc(bookAuthors.position))
        .all()
    : db
        .select({
          bookId: bookAuthors.bookId,
          id: authors.id,
          name: authors.name,
          position: bookAuthors.position,
        })
        .from(bookAuthors)
        .innerJoin(authors, eq(bookAuthors.authorId, authors.id))
        .orderBy(asc(bookAuthors.position))
        .all();

  for (const r of authorRows) {
    ensure(r.bookId).authors.push({ id: r.id, name: r.name });
  }

  const narratorRows = bookIds
    ? db
        .select({
          bookId: bookNarrators.bookId,
          id: narrators.id,
          name: narrators.name,
          position: bookNarrators.position,
        })
        .from(bookNarrators)
        .innerJoin(narrators, eq(bookNarrators.narratorId, narrators.id))
        .where(inArray(bookNarrators.bookId, bookIds))
        .orderBy(asc(bookNarrators.position))
        .all()
    : db
        .select({
          bookId: bookNarrators.bookId,
          id: narrators.id,
          name: narrators.name,
          position: bookNarrators.position,
        })
        .from(bookNarrators)
        .innerJoin(narrators, eq(bookNarrators.narratorId, narrators.id))
        .orderBy(asc(bookNarrators.position))
        .all();

  for (const r of narratorRows) {
    ensure(r.bookId).narrators.push({ id: r.id, name: r.name });
  }

  const seriesRows = bookIds
    ? db
        .select({
          bookId: bookSeries.bookId,
          id: series.id,
          name: series.name,
          sequence: bookSeries.sequence,
          position: bookSeries.position,
        })
        .from(bookSeries)
        .innerJoin(series, eq(bookSeries.seriesId, series.id))
        .where(inArray(bookSeries.bookId, bookIds))
        .orderBy(asc(bookSeries.position))
        .all()
    : db
        .select({
          bookId: bookSeries.bookId,
          id: series.id,
          name: series.name,
          sequence: bookSeries.sequence,
          position: bookSeries.position,
        })
        .from(bookSeries)
        .innerJoin(series, eq(bookSeries.seriesId, series.id))
        .orderBy(asc(bookSeries.position))
        .all();

  for (const r of seriesRows) {
    ensure(r.bookId).seriesList.push({ id: r.id, name: r.name, sequence: r.sequence });
  }

  const sizeRows = bookIds
    ? db
        .select({
          bookId: tracks.bookId,
          totalSize: sql<number>`coalesce(sum(${tracks.sizeBytes}), 0)`,
        })
        .from(tracks)
        .where(and(inArray(tracks.bookId, bookIds), isNull(tracks.missingAt)))
        .groupBy(tracks.bookId)
        .all()
    : db
        .select({
          bookId: tracks.bookId,
          totalSize: sql<number>`coalesce(sum(${tracks.sizeBytes}), 0)`,
        })
        .from(tracks)
        .where(isNull(tracks.missingAt))
        .groupBy(tracks.bookId)
        .all();

  for (const r of sizeRows) {
    ensure(r.bookId).sizeBytes = Math.max(0, Math.round(Number(r.totalSize) || 0));
  }

  const chapterRows = bookIds
    ? db
        .select({
          bookId: chapters.bookId,
          chapterCount: sql<number>`count(*)`,
        })
        .from(chapters)
        .where(inArray(chapters.bookId, bookIds))
        .groupBy(chapters.bookId)
        .all()
    : db
        .select({
          bookId: chapters.bookId,
          chapterCount: sql<number>`count(*)`,
        })
        .from(chapters)
        .groupBy(chapters.bookId)
        .all();

  for (const r of chapterRows) {
    ensure(r.bookId).chapterCount = Math.max(0, Math.round(Number(r.chapterCount) || 0));
  }

  return result;
}

export interface RefreshBookSummariesHistoryOptions {
  actor?: BookHistoryActor | null;
  summary?: string;
}

/**
 * Refreshes denormalized books.author/narrator/series columns after a global entity rename,
 * merge, or delete, and records `relation_rename` book history entries for changed books.
 */
export function refreshBookSummaries(
  db: AppDatabase,
  affectedBookIds: string[],
  nowIso = new Date().toISOString(),
  history: RefreshBookSummariesHistoryOptions | false = {}
): void {
  if (affectedBookIds.length === 0) return;
  const relMap = loadBookRelationsMap(db, affectedBookIds);
  const existingBooks =
    history !== false
      ? new Map(
          db
            .select()
            .from(books)
            .where(inArray(books.id, affectedBookIds))
            .all()
            .map((b) => [b.id, b])
        )
      : null;

  for (const bookId of affectedBookIds) {
    const rel = relMap.get(bookId) ?? { authors: [], narrators: [], seriesList: [] };
    const nextAuthor = rel.authors.length > 0 ? rel.authors.map((a) => a.name).join(', ') : null;
    const nextNarrator =
      rel.narrators.length > 0 ? rel.narrators.map((n) => n.name).join(', ') : null;
    const nextSeries = rel.seriesList[0]?.name ?? null;
    const nextSeriesIndex = rel.seriesList[0]?.sequence ?? null;

    db.update(books)
      .set({
        author: nextAuthor,
        narrator: nextNarrator,
        series: nextSeries,
        seriesIndex: nextSeriesIndex,
        updatedAt: nowIso,
      })
      .where(eq(books.id, bookId))
      .run();

    if (history !== false && existingBooks) {
      const before = existingBooks.get(bookId);
      if (before) {
        recordBookDiff(db, {
          before,
          after: {
            ...before,
            author: nextAuthor,
            narrator: nextNarrator,
            series: nextSeries,
            seriesIndex: nextSeriesIndex,
            updatedAt: nowIso,
          },
          action: 'relation_rename',
          source: 'relation',
          summary: history.summary,
          actor: history.actor,
        });
      }
    }
  }
}

/**
 * Idempotent startup backfill: populates normalized authors/narrators/series tables
 * for any existing books scanned prior to migration 0001.
 */
export function backfillBookRelations(db: AppDatabase, sqlite: Database): void {
  const allBooks = db.select().from(books).where(isNull(books.missingAt)).all();
  if (allBooks.length === 0) return;

  const relMap = loadBookRelationsMap(db);
  const nowIso = new Date().toISOString();

  const tx = sqlite.transaction(() => {
    for (const b of allBooks) {
      const existing = relMap.get(b.id);
      const needsAuthor = Boolean(b.author) && (!existing || existing.authors.length === 0);
      const needsNarrator = Boolean(b.narrator) && (!existing || existing.narrators.length === 0);
      const needsSeries = Boolean(b.series) && (!existing || existing.seriesList.length === 0);

      if (needsAuthor || needsNarrator || needsSeries) {
        syncBookRelations(
          db,
          b.id,
          {
            authors:
              existing && existing.authors.length > 0
                ? existing.authors.map((a) => a.name)
                : splitNames(b.author),
            narrators:
              existing && existing.narrators.length > 0
                ? existing.narrators.map((n) => n.name)
                : splitNames(b.narrator),
            series:
              existing && existing.seriesList.length > 0
                ? existing.seriesList.map((s) => ({ name: s.name, sequence: s.sequence }))
                : b.series
                  ? [{ name: b.series, sequence: b.seriesIndex }]
                  : [],
          },
          nowIso
        );
      }
    }
  });

  tx();
}
