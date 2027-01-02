import type { Database } from 'bun:sqlite';
import { and, eq, inArray, isNotNull, isNull, ne, notExists, or, sql } from 'drizzle-orm';
import type { AppDatabase } from '../../db';
import {
  authors,
  bookAuthors,
  bookNarrators,
  bookSeries,
  books,
  narrators,
  series,
} from '../../db/schema';
import { generateId } from '../../lib/crypto';
import { normalizeAuthorNames, normalizeAuthorRole } from '../../lib/metadata-utils';
import { loadBookRelationsMap } from './loaders';
import {
  dedupeSeriesEntries,
  normalizeEntityDuplicateKey,
  normalizeEntityTypography,
  type SeriesEntryInput,
  splitNames,
} from './normalize';
import {
  reconcileAuthorAudibleMissing,
  reconcileNarratorAudibleMissing,
  reconcileSeriesAudibleMissing,
  reconcileTrackedBooksForOwnedBook,
} from './reconcile-missing';
import { refreshBookSummaries } from './summaries';

interface SyncBookRelationsOptions {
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
  /**
   * When true (bulk scans, catalog imports, batch edits), skip per-book missing-books
   * and tracked-books reconciliation inside `syncBookRelations`; callers should collect
   * `touchedAuthorIds` / `touchedSeriesIds` / `bookId` and call
   * `reconcileDeferredBookRelations(...)` once after the loop.
   */
  deferReconcile?: boolean;
}

interface AuthorCandidateForPick {
  id: string;
  name: string;
  imagePath: string | null;
  bio: string | null;
}

function pickCanonicalAuthorWinner<T extends AuthorCandidateForPick>(
  candidates: ReadonlyArray<T>,
  bookCountById: ReadonlyMap<string, number>
): T {
  let best = candidates[0]!;
  for (let i = 1; i < candidates.length; i++) {
    const cand = candidates[i]!;
    const candBooks = bookCountById.get(cand.id) ?? 0;
    const bestBooks = bookCountById.get(best.id) ?? 0;
    if (candBooks !== bestBooks) {
      if (candBooks > bestBooks) best = cand;
      continue;
    }
    const candImg = cand.imagePath ? 1 : 0;
    const bestImg = best.imagePath ? 1 : 0;
    if (candImg !== bestImg) {
      if (candImg > bestImg) best = cand;
      continue;
    }
    const candBio = cand.bio?.trim() ? 1 : 0;
    const bestBio = best.bio?.trim() ? 1 : 0;
    if (candBio !== bestBio) {
      if (candBio > bestBio) best = cand;
      continue;
    }
    if (cand.name.localeCompare(best.name) < 0) {
      best = cand;
    }
  }
  return best;
}

function pickCanonicalNarratorWinner<T extends { id: string; name: string }>(
  candidates: ReadonlyArray<T>,
  bookCountById: ReadonlyMap<string, number>
): T {
  let best = candidates[0]!;
  for (let i = 1; i < candidates.length; i++) {
    const cand = candidates[i]!;
    const candBooks = bookCountById.get(cand.id) ?? 0;
    const bestBooks = bookCountById.get(best.id) ?? 0;
    if (candBooks !== bestBooks) {
      if (candBooks > bestBooks) best = cand;
      continue;
    }
    if (cand.name.localeCompare(best.name) < 0) {
      best = cand;
    }
  }
  return best;
}

function findAuthorByFuzzyKey(
  db: AppDatabase,
  fuzzyKey: string
): { id: string; name: string } | null {
  if (!fuzzyKey) return null;
  const matches = db
    .select({
      id: authors.id,
      name: authors.name,
      imagePath: authors.imagePath,
      bio: authors.bio,
    })
    .from(authors)
    .all()
    .filter((row) => normalizeEntityDuplicateKey(row.name) === fuzzyKey);

  if (matches.length === 0) return null;
  if (matches.length === 1) return { id: matches[0]!.id, name: matches[0]!.name };

  const candidateIds = matches.map((m) => m.id);
  const bookCountById = new Map<string, number>();
  for (const row of db
    .select({ authorId: bookAuthors.authorId })
    .from(bookAuthors)
    .where(inArray(bookAuthors.authorId, candidateIds))
    .all()) {
    bookCountById.set(row.authorId, (bookCountById.get(row.authorId) ?? 0) + 1);
  }
  const winner = pickCanonicalAuthorWinner(matches, bookCountById);
  return { id: winner.id, name: winner.name };
}

function findNarratorByFuzzyKey(
  db: AppDatabase,
  fuzzyKey: string
): { id: string; name: string } | null {
  if (!fuzzyKey) return null;
  const matches = db
    .select({
      id: narrators.id,
      name: narrators.name,
    })
    .from(narrators)
    .all()
    .filter((row) => normalizeEntityDuplicateKey(row.name) === fuzzyKey);

  if (matches.length === 0) return null;
  if (matches.length === 1) return { id: matches[0]!.id, name: matches[0]!.name };

  const candidateIds = matches.map((m) => m.id);
  const bookCountById = new Map<string, number>();
  for (const row of db
    .select({ narratorId: bookNarrators.narratorId })
    .from(bookNarrators)
    .where(inArray(bookNarrators.narratorId, candidateIds))
    .all()) {
    bookCountById.set(row.narratorId, (bookCountById.get(row.narratorId) ?? 0) + 1);
  }
  const winner = pickCanonicalNarratorWinner(matches, bookCountById);
  return { id: winner.id, name: winner.name };
}

function upsertAuthor(
  db: AppDatabase,
  rawName: string,
  nowIso: string,
  updateCasing = false
): { id: string; name: string; renamed: boolean } {
  const name = normalizeEntityTypography(normalizeAuthorRole(rawName));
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

  // Fallback: match existing author by fuzzy duplicate key (e.g. "B.V. Larson" -> "B. V. Larson")
  // Always adopt the existing library spelling without renaming it.
  const fuzzyExisting = findAuthorByFuzzyKey(db, normalizeEntityDuplicateKey(name));
  if (fuzzyExisting) {
    return { id: fuzzyExisting.id, name: fuzzyExisting.name, renamed: false };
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
  rawName: string,
  nowIso: string,
  updateCasing = false
): { id: string; name: string; renamed: boolean } {
  const name = normalizeEntityTypography(rawName);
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

  // Fallback: match existing narrator by fuzzy duplicate key (e.g. "R.C. Bray" -> "R. C. Bray")
  // Always adopt the existing library spelling without renaming it.
  const fuzzyExisting = findNarratorByFuzzyKey(db, normalizeEntityDuplicateKey(name));
  if (fuzzyExisting) {
    return { id: fuzzyExisting.id, name: fuzzyExisting.name, renamed: false };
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
  rawName: string,
  nowIso: string,
  updateCasing = false
): { id: string; name: string; renamed: boolean } {
  const name = normalizeEntityTypography(rawName);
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

export interface CanonicalEntityCache {
  authors: Map<string, string>;
  authorsByFuzzyKey: Map<string, string>;
  narrators: Map<string, string>;
  narratorsByFuzzyKey: Map<string, string>;
  series: Map<string, string>;
}

export function loadCanonicalEntityCache(db: AppDatabase): CanonicalEntityCache {
  const authorMap = new Map<string, string>();
  const authorRows = db
    .select({
      id: authors.id,
      name: authors.name,
      nameLower: authors.nameLower,
      imagePath: authors.imagePath,
      bio: authors.bio,
    })
    .from(authors)
    .all();
  const authorsByFuzzyGroups = new Map<string, typeof authorRows>();
  for (const row of authorRows) {
    authorMap.set(row.nameLower, row.name);
    const fuzzyKey = normalizeEntityDuplicateKey(row.name);
    if (fuzzyKey) {
      const group = authorsByFuzzyGroups.get(fuzzyKey);
      if (group) group.push(row);
      else authorsByFuzzyGroups.set(fuzzyKey, [row]);
    }
  }
  let authorBookCounts: Map<string, number> | null = null;
  const authorsByFuzzyKey = new Map<string, string>();
  for (const [fuzzyKey, group] of authorsByFuzzyGroups) {
    if (group.length === 1) {
      authorsByFuzzyKey.set(fuzzyKey, group[0]!.name);
    } else {
      if (!authorBookCounts) {
        authorBookCounts = new Map<string, number>();
        for (const row of db.select({ authorId: bookAuthors.authorId }).from(bookAuthors).all()) {
          authorBookCounts.set(row.authorId, (authorBookCounts.get(row.authorId) ?? 0) + 1);
        }
      }
      authorsByFuzzyKey.set(fuzzyKey, pickCanonicalAuthorWinner(group, authorBookCounts).name);
    }
  }

  const narratorMap = new Map<string, string>();
  const narratorRows = db
    .select({ id: narrators.id, name: narrators.name, nameLower: narrators.nameLower })
    .from(narrators)
    .all();
  const narratorsByFuzzyGroups = new Map<string, typeof narratorRows>();
  for (const row of narratorRows) {
    narratorMap.set(row.nameLower, row.name);
    const fuzzyKey = normalizeEntityDuplicateKey(row.name);
    if (fuzzyKey) {
      const group = narratorsByFuzzyGroups.get(fuzzyKey);
      if (group) group.push(row);
      else narratorsByFuzzyGroups.set(fuzzyKey, [row]);
    }
  }
  let narratorBookCounts: Map<string, number> | null = null;
  const narratorsByFuzzyKey = new Map<string, string>();
  for (const [fuzzyKey, group] of narratorsByFuzzyGroups) {
    if (group.length === 1) {
      narratorsByFuzzyKey.set(fuzzyKey, group[0]!.name);
    } else {
      if (!narratorBookCounts) {
        narratorBookCounts = new Map<string, number>();
        for (const row of db
          .select({ narratorId: bookNarrators.narratorId })
          .from(bookNarrators)
          .all()) {
          narratorBookCounts.set(row.narratorId, (narratorBookCounts.get(row.narratorId) ?? 0) + 1);
        }
      }
      narratorsByFuzzyKey.set(
        fuzzyKey,
        pickCanonicalNarratorWinner(group, narratorBookCounts).name
      );
    }
  }

  const seriesMap = new Map<string, string>();
  for (const row of db
    .select({ name: series.name, nameLower: series.nameLower })
    .from(series)
    .all()) {
    seriesMap.set(row.nameLower, row.name);
  }
  return {
    authors: authorMap,
    authorsByFuzzyKey,
    narrators: narratorMap,
    narratorsByFuzzyKey,
    series: seriesMap,
  };
}

/**
 * Resolves a single author name against an existing `CanonicalEntityCache`
 * (exact `nameLower` first, then fuzzy duplicate key).
 */
function resolveCanonicalAuthorName(rawName: string, cache: CanonicalEntityCache): string {
  const name = normalizeEntityTypography(normalizeAuthorRole(rawName));
  if (!name) return '';
  const exact = cache.authors.get(name.toLowerCase());
  if (exact) return exact;
  const fuzzyKey = normalizeEntityDuplicateKey(name);
  if (fuzzyKey) {
    const fuzzy = cache.authorsByFuzzyKey.get(fuzzyKey);
    if (fuzzy) return fuzzy;
  }
  return name;
}

/**
 * Resolves a single narrator name against an existing `CanonicalEntityCache`
 * (exact `nameLower` first, then fuzzy duplicate key).
 */
function resolveCanonicalNarratorName(rawName: string, cache: CanonicalEntityCache): string {
  const name = normalizeEntityTypography(rawName);
  if (!name) return '';
  const exact = cache.narrators.get(name.toLowerCase());
  if (exact) return exact;
  const fuzzyKey = normalizeEntityDuplicateKey(name);
  if (fuzzyKey) {
    const fuzzy = cache.narratorsByFuzzyKey.get(fuzzyKey);
    if (fuzzy) return fuzzy;
  }
  return name;
}

/**
 * Resolves and deduplicates a list of author names against an existing `CanonicalEntityCache`.
 */
export function canonicalizeAuthorList(
  rawAuthors: ReadonlyArray<string>,
  cache: CanonicalEntityCache
): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of rawAuthors) {
    const resolved = resolveCanonicalAuthorName(raw, cache);
    if (!resolved) continue;
    const key = resolved.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(resolved);
    }
  }
  return out;
}

/**
 * Resolves and deduplicates a list of narrator names against an existing `CanonicalEntityCache`.
 */
export function canonicalizeNarratorList(
  rawNarrators: ReadonlyArray<string>,
  cache: CanonicalEntityCache
): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of rawNarrators) {
    const resolved = resolveCanonicalNarratorName(raw, cache);
    if (!resolved) continue;
    const key = resolved.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(resolved);
    }
  }
  return out;
}

/**
 * Resolves author, narrator, and series names against any existing canonical
 * entities in the database (case-insensitive via `name_lower`, plus fuzzy duplicate-key
 * fallback for authors and narrators), without mutating the database.
 */
export function resolveCanonicalBookEntities(
  db: AppDatabase,
  input: {
    authors: string[];
    narrators: string[];
    series: SeriesEntryInput[];
  },
  cache?: CanonicalEntityCache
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

  const dedupePreserveOrder = (names: string[]): string[] => {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const n of names) {
      const key = n.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        out.push(n);
      }
    }
    return out;
  };

  const canonicalAuthors = dedupePreserveOrder(
    cleanAuthors.map((rawName) => {
      if (cache) return resolveCanonicalAuthorName(rawName, cache);
      const name = normalizeEntityTypography(normalizeAuthorRole(rawName));
      const key = name.toLowerCase();
      const existing = db
        .select({ name: authors.name })
        .from(authors)
        .where(eq(authors.nameLower, key))
        .get();
      if (existing) return existing.name;
      const fuzzy = findAuthorByFuzzyKey(db, normalizeEntityDuplicateKey(name));
      return fuzzy ? fuzzy.name : name;
    })
  );

  const canonicalNarrators = dedupePreserveOrder(
    cleanNarrators.map((rawName) => {
      if (cache) return resolveCanonicalNarratorName(rawName, cache);
      const name = normalizeEntityTypography(rawName);
      const key = name.toLowerCase();
      const existing = db
        .select({ name: narrators.name })
        .from(narrators)
        .where(eq(narrators.nameLower, key))
        .get();
      if (existing) return existing.name;
      const fuzzy = findNarratorByFuzzyKey(db, normalizeEntityDuplicateKey(name));
      return fuzzy ? fuzzy.name : name;
    })
  );

  const canonicalSeries = cleanSeries.map((entry) => {
    const key = entry.name.toLowerCase();
    if (cache) {
      return {
        name: cache.series.get(key) ?? entry.name,
        sequence: entry.sequence,
      };
    }
    const existing = db
      .select({ name: series.name })
      .from(series)
      .where(eq(series.nameLower, key))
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
  touchedAuthorIds: string[];
  touchedSeriesIds: string[];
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
  const seenAuthorIds = new Set<string>();
  db.delete(bookAuthors).where(eq(bookAuthors.bookId, bookId)).run();
  for (const name of cleanAuthors) {
    const upserted = upsertAuthor(db, name, nowIso, updateAuthorCasing);
    if (seenAuthorIds.has(upserted.id)) continue;
    seenAuthorIds.add(upserted.id);
    canonicalAuthors.push(upserted.name);
    if (upserted.renamed) renamedAuthorIds.push(upserted.id);
    const position = insertedAuthorIds.length;
    insertedAuthorIds.push(upserted.id);
    db.insert(bookAuthors).values({ bookId, authorId: upserted.id, position }).run();
  }

  // Replace book_narrators
  const insertedNarratorIds: string[] = [];
  const seenNarratorIds = new Set<string>();
  db.delete(bookNarrators).where(eq(bookNarrators.bookId, bookId)).run();
  for (const name of cleanNarrators) {
    const upserted = upsertNarrator(db, name, nowIso, updateNarratorCasing);
    if (seenNarratorIds.has(upserted.id)) continue;
    seenNarratorIds.add(upserted.id);
    canonicalNarrators.push(upserted.name);
    if (upserted.renamed) renamedNarratorIds.push(upserted.id);
    const position = insertedNarratorIds.length;
    insertedNarratorIds.push(upserted.id);
    db.insert(bookNarrators).values({ bookId, narratorId: upserted.id, position }).run();
  }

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

  // Keep denormalized allSeriesText in sync for FTS5 indexing of primary + secondary series
  const nextAllSeriesText =
    canonicalSeries.length > 0 ? canonicalSeries.map((s) => s.name).join(' | ') : null;
  db.update(books).set({ allSeriesText: nextAllSeriesText }).where(eq(books.id, bookId)).run();

  if (!options.deferReconcile) {
    if (insertedSeriesIds.length > 0) {
      reconcileSeriesAudibleMissing(db, insertedSeriesIds);
    }
    if (insertedAuthorIds.length > 0) {
      reconcileAuthorAudibleMissing(db, insertedAuthorIds);
    }
    if (insertedNarratorIds.length > 0) {
      reconcileNarratorAudibleMissing(db, insertedNarratorIds);
    }
    reconcileTrackedBooksForOwnedBook(db, bookId);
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
    touchedAuthorIds: insertedAuthorIds,
    touchedSeriesIds: insertedSeriesIds,
  };
}

/**
 * Idempotent startup backfill: populates normalized authors/narrators/series tables
 * for any existing books scanned prior to migration 0001.
 */
export function backfillBookRelations(db: AppDatabase, sqlite: Database): void {
  const needyBooks = db
    .select({
      id: books.id,
      author: books.author,
      narrator: books.narrator,
      series: books.series,
      seriesIndex: books.seriesIndex,
    })
    .from(books)
    .where(
      and(
        isNull(books.missingAt),
        or(
          and(
            isNotNull(books.author),
            ne(books.author, ''),
            notExists(
              db
                .select({ one: sql`1` })
                .from(bookAuthors)
                .where(eq(bookAuthors.bookId, books.id))
            )
          ),
          and(
            isNotNull(books.narrator),
            ne(books.narrator, ''),
            notExists(
              db
                .select({ one: sql`1` })
                .from(bookNarrators)
                .where(eq(bookNarrators.bookId, books.id))
            )
          ),
          and(
            isNotNull(books.series),
            ne(books.series, ''),
            notExists(
              db
                .select({ one: sql`1` })
                .from(bookSeries)
                .where(eq(bookSeries.bookId, books.id))
            )
          )
        )
      )
    )
    .all();
  if (needyBooks.length === 0) return;

  const relMap = loadBookRelationsMap(
    db,
    needyBooks.map((b) => b.id),
    { includeMediaStats: false }
  );
  const nowIso = new Date().toISOString();

  const tx = sqlite.transaction(() => {
    for (const b of needyBooks) {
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
