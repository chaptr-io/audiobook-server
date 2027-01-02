import type { Database } from 'bun:sqlite';
import {
  and,
  asc,
  desc,
  eq,
  inArray,
  isNotNull,
  isNull,
  ne,
  notExists,
  or,
  sql,
} from 'drizzle-orm';
import { chunkArray, queryInChunks } from '../lib/sql-chunks';
import type { AppDatabase } from '../db';
import {
  authors,
  bookAuthors,
  bookEbooks,
  bookNarrators,
  bookSeries,
  books,
  bookVersions,
  chapters,
  narrators,
  series,
  trackedBooks,
  tracks,
  unmonitoredMissingBooks,
} from '../db/schema';
import {
  type AudibleAuthorBookItem,
  type AudibleSeriesBookItem,
  countReleasedMissingBooks,
  filterMissingAudibleAuthorBooks,
  filterMissingAudibleSeriesBooks,
} from '../lib/audible';
import { buildTitleAuthorKey, normalizeAsinKey, normalizeIsbnKey } from '../lib/book-discovery';
import { generateId } from '../lib/crypto';
import { detectEbookFormat, type EbookFormat } from '../lib/ebook-formats';
import {
  detectDramatizedMetadata,
  hasDramatizedSeriesSuffix,
  stripDramatizedFromTitle,
  stripDramatizedSeriesSuffix,
} from '../lib/dramatized';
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
  trackCount?: number;
  hasEbook?: boolean;
  ebookCount?: number;
  ebookFormats?: EbookFormat[];
  ebookSizeBytes?: number;
  chapterCount?: number;
  audioCodec?: string | null;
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

/**
 * Normalizes typographic apostrophes and quotes to straight ASCII equivalents
 * so variants like "The Hunter's Code" and "The Hunter’s Code" resolve to the
 * same canonical entity.
 */
export function normalizeEntityTypography(raw: string): string {
  return raw
    .replace(/[\u2018\u2019\u02BC\u2032`]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .trim();
}

const ENTITY_NAME_SUFFIXES = new Set(['jr', 'sr', 'ii', 'iii', 'iv', 'v', 'phd', 'md']);

/**
 * Normalizes an author or narrator name into a canonical duplicate-comparison key so
 * spelling/punctuation variants like "B. V. Larson" / "B.V. Larson" / "Larson, B.V."
 * or "R. C. Bray" / "R.C. Bray" collapse to the same key ("bvlarson", "rcbray").
 * Keep in sync with `normalizeAuthorDuplicateKey` in `web/src/components/library/MergeDuplicateAuthorsModal.tsx`.
 */
export function normalizeEntityDuplicateKey(rawName: string): string {
  let cleaned = normalizeEntityTypography(rawName)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase()
    .replace(/ß/g, 'ss')
    .replace(/ł/g, 'l')
    .replace(/ø/g, 'o')
    .replace(/æ/g, 'ae')
    .replace(/œ/g, 'oe')
    .replace(/ð/g, 'd')
    .replace(/þ/g, 'th');

  // Convert "Last, First" to "First Last" unless the part after the comma is a suffix (e.g. "Jr.")
  const commaParts = cleaned.split(',');
  if (commaParts.length === 2) {
    const left = commaParts[0]!.trim();
    const right = commaParts[1]!.trim();
    const rightClean = right.replace(/\./g, '');
    if (left && right && !ENTITY_NAME_SUFFIXES.has(rightClean)) {
      cleaned = `${right} ${left}`;
    }
  }

  // Strip punctuation and whitespace while preserving non-Latin letters/digits
  return cleaned.replace(/[^\p{L}\p{N}]/gu, '');
}

export function dedupeSeriesEntries(entries: SeriesEntryInput[]): SeriesEntryInput[] {
  const seen = new Set<string>();
  const out: SeriesEntryInput[] = [];
  for (const entry of entries) {
    const name = normalizeEntityTypography(entry.name);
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
export function resolveCanonicalAuthorName(rawName: string, cache: CanonicalEntityCache): string {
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
export function resolveCanonicalNarratorName(rawName: string, cache: CanonicalEntityCache): string {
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
 * Runs batched Audible missing-books & tracked-books reconciliation once after a bulk loop
 * that invoked `syncBookRelations(..., { deferReconcile: true })`.
 */
export function reconcileDeferredBookRelations(
  db: AppDatabase,
  touched: {
    seriesIds?: Iterable<string>;
    authorIds?: Iterable<string>;
    bookIds?: Iterable<string>;
  }
): void {
  const seriesIds = touched.seriesIds ? Array.from(new Set(touched.seriesIds)) : [];
  const authorIds = touched.authorIds ? Array.from(new Set(touched.authorIds)) : [];
  const bookIds = touched.bookIds ? Array.from(new Set(touched.bookIds)) : [];
  if (seriesIds.length > 0) {
    reconcileSeriesAudibleMissing(db, seriesIds);
  }
  if (authorIds.length > 0) {
    reconcileAuthorAudibleMissing(db, authorIds);
  }
  if (bookIds.length > 0) {
    reconcileTrackedBooksForOwnedBooks(db, bookIds);
  }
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
      const nowIso = new Date().toISOString();
      db.update(series)
        .set({
          audibleMissingJson: JSON.stringify(nextMissing),
          audibleMissingCount: nextCount,
          updatedAt: nowIso,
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
      const nowIso = new Date().toISOString();
      db.update(authors)
        .set({
          audibleMissingJson: JSON.stringify(nextMissing),
          audibleMissingCount: nextCount,
          updatedAt: nowIso,
        })
        .where(eq(authors.id, a.id))
        .run();
    }
  }
}

/**
 * Re-filters cached Audible/Hardcover missing books (`audibleMissingJson` / `audibleMissingCount`)
 * for the given narrator IDs against currently owned books so newly imported/edited books
 * disappear from the narrator's cached discovery list automatically.
 */
export function reconcileNarratorAudibleMissing(
  db: AppDatabase,
  narratorIds: Iterable<string>
): void {
  const uniqueIds = Array.from(new Set(narratorIds)).filter(Boolean);
  if (uniqueIds.length === 0) return;

  const narratorRows = db
    .select({
      id: narrators.id,
      audibleMissingJson: narrators.audibleMissingJson,
      audibleMissingCount: narrators.audibleMissingCount,
    })
    .from(narrators)
    .where(and(inArray(narrators.id, uniqueIds), isNotNull(narrators.audibleMissingJson)))
    .all();

  if (narratorRows.length === 0) return;

  for (const n of narratorRows) {
    if (!n.audibleMissingJson) continue;
    let cachedMissing: AudibleAuthorBookItem[];
    try {
      const parsed = JSON.parse(n.audibleMissingJson);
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
      .from(bookNarrators)
      .innerJoin(books, eq(books.id, bookNarrators.bookId))
      .where(
        and(eq(bookNarrators.narratorId, n.id), isNull(books.missingAt), isNull(books.trashedAt))
      )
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

    if (nextMissing.length !== cachedMissing.length || nextCount !== n.audibleMissingCount) {
      const nowIso = new Date().toISOString();
      db.update(narrators)
        .set({
          audibleMissingJson: JSON.stringify(nextMissing),
          audibleMissingCount: nextCount,
          updatedAt: nowIso,
        })
        .where(eq(narrators.id, n.id))
        .run();
    }
  }
}

/**
 * Reconciles cached Audible missing books for all series, authors, and narrators linked to `bookId`,
 * and removes any manually tracked single book that now matches `bookId`.
 */
export function reconcileBookSeriesAudibleMissing(db: AppDatabase, bookId: string): void {
  const seriesRows = db
    .select({ seriesId: bookSeries.seriesId })
    .from(bookSeries)
    .where(eq(bookSeries.bookId, bookId))
    .all();
  if (seriesRows.length > 0) {
    reconcileSeriesAudibleMissing(
      db,
      seriesRows.map((r) => r.seriesId)
    );
  }
  const authorRows = db
    .select({ authorId: bookAuthors.authorId })
    .from(bookAuthors)
    .where(eq(bookAuthors.bookId, bookId))
    .all();
  if (authorRows.length > 0) {
    reconcileAuthorAudibleMissing(
      db,
      authorRows.map((r) => r.authorId)
    );
  }
  const narratorRows = db
    .select({ narratorId: bookNarrators.narratorId })
    .from(bookNarrators)
    .where(eq(bookNarrators.bookId, bookId))
    .all();
  if (narratorRows.length > 0) {
    reconcileNarratorAudibleMissing(
      db,
      narratorRows.map((r) => r.narratorId)
    );
  }
  reconcileTrackedBooksForOwnedBook(db, bookId);
}

/**
 * Removes any `tracked_books` entries fulfilled by one or more owned (non-missing, non-trashed) books,
 * scanning `tracked_books` only once for the entire batch.
 */
export function reconcileTrackedBooksForOwnedBooks(db: AppDatabase, bookIds: string[]): void {
  const uniqueIds = Array.from(new Set(bookIds));
  if (uniqueIds.length === 0) return;

  const trackedRows = db.select().from(trackedBooks).all();
  if (trackedRows.length === 0) return;

  const ownedRows = queryInChunks(uniqueIds, (chunk) =>
    db
      .select({
        id: books.id,
        asin: books.asin,
        isbn: books.isbn,
        title: books.title,
        author: books.author,
        seriesIndex: books.seriesIndex,
      })
      .from(books)
      .where(and(inArray(books.id, chunk), isNull(books.missingAt), isNull(books.trashedAt)))
      .all()
  );
  if (ownedRows.length === 0) return;

  const parsedTracked = trackedRows.map((row) => {
    let rowFirstAuthor: string | null = null;
    try {
      const parsed = JSON.parse(row.authorsJson);
      if (Array.isArray(parsed) && typeof parsed[0] === 'string') {
        rowFirstAuthor = parsed[0];
      }
    } catch {
      // ignore malformed json
    }
    return {
      id: row.id,
      asin: normalizeAsinKey(row.asin),
      isbn: normalizeIsbnKey(row.isbn),
      seq: row.seriesSequence?.trim().toLowerCase() || '',
      taKey: buildTitleAuthorKey(row.title, rowFirstAuthor),
    };
  });

  const idsToDelete = new Set<string>();
  for (const owned of ownedRows) {
    const ownedAsin = normalizeAsinKey(owned.asin);
    const ownedIsbn = normalizeIsbnKey(owned.isbn);
    const ownedFirstAuthor = owned.author?.split(/[,;]+/)[0]?.trim() || null;
    const ownedTaKey = buildTitleAuthorKey(owned.title, ownedFirstAuthor);
    const ownedSeq = owned.seriesIndex?.trim().toLowerCase() || '';

    for (const row of parsedTracked) {
      if (idsToDelete.has(row.id)) continue;
      if (ownedAsin && row.asin && ownedAsin === row.asin) {
        idsToDelete.add(row.id);
        continue;
      }
      if (ownedIsbn && row.isbn && ownedIsbn === row.isbn) {
        if (!(ownedAsin && row.asin && ownedAsin !== row.asin)) {
          idsToDelete.add(row.id);
        }
        continue;
      }
      if (ownedAsin && row.asin && ownedAsin !== row.asin) {
        continue;
      }
      if (ownedTaKey && row.taKey && row.taKey === ownedTaKey) {
        if (ownedSeq && row.seq && ownedSeq !== row.seq) {
          continue;
        }
        idsToDelete.add(row.id);
      }
    }
  }

  if (idsToDelete.size > 0) {
    for (const chunk of chunkArray(Array.from(idsToDelete))) {
      db.delete(trackedBooks).where(inArray(trackedBooks.id, chunk)).run();
    }
  }
}

/**
 * Removes any `tracked_books` entries fulfilled by the owned (non-missing, non-trashed) book `bookId`.
 */
export function reconcileTrackedBooksForOwnedBook(db: AppDatabase, bookId: string): void {
  reconcileTrackedBooksForOwnedBooks(db, [bookId]);
}

/**
 * Removes empty authors (without custom bio/image), narrators, and series that have no remaining books.
 */
export function cleanupOrphanedEntities(db: AppDatabase): void {
  db.delete(authors)
    .where(
      and(
        or(isNull(authors.bio), eq(authors.bio, '')),
        or(isNull(authors.imagePath), eq(authors.imagePath, '')),
        sql`NOT EXISTS (SELECT 1 FROM ${bookAuthors} WHERE ${bookAuthors.authorId} = ${authors.id})`
      )
    )
    .run();

  db.delete(narrators)
    .where(
      sql`NOT EXISTS (SELECT 1 FROM ${bookNarrators} WHERE ${bookNarrators.narratorId} = ${narrators.id})`
    )
    .run();

  db.delete(series)
    .where(
      and(
        eq(series.tracked, false),
        sql`NOT EXISTS (SELECT 1 FROM ${bookSeries} WHERE ${bookSeries.seriesId} = ${series.id})`
      )
    )
    .run();
}

/**
 * Resolves each book's primary audio codec from its active primary `book_versions` row,
 * falling back to the first non-missing `tracks` row when no version codec is stored.
 */
export function loadPrimaryAudioCodecMap(
  db: AppDatabase,
  bookIds?: string[]
): Map<string, string | null> {
  const codecMap = new Map<string, string | null>();
  if (bookIds && bookIds.length === 0) return codecMap;

  const primaryVersions = bookIds
    ? queryInChunks(bookIds, (chunk) =>
        db
          .select({ bookId: bookVersions.bookId, codec: bookVersions.codec })
          .from(bookVersions)
          .where(
            and(
              inArray(bookVersions.bookId, chunk),
              eq(bookVersions.isPrimary, true),
              isNull(bookVersions.trashedAt)
            )
          )
          .all()
      )
    : db
        .select({ bookId: bookVersions.bookId, codec: bookVersions.codec })
        .from(bookVersions)
        .where(and(eq(bookVersions.isPrimary, true), isNull(bookVersions.trashedAt)))
        .all();

  for (const row of primaryVersions) {
    const normalized = row.codec?.trim() || null;
    if (normalized) {
      codecMap.set(row.bookId, normalized);
    }
  }

  const missingIds = bookIds ? bookIds.filter((id) => !codecMap.has(id)) : null;
  if (missingIds === null || missingIds.length > 0) {
    const fallbackTracks = missingIds
      ? queryInChunks(missingIds, (chunk) =>
          db
            .select({ bookId: tracks.bookId, codec: tracks.codec })
            .from(tracks)
            .where(and(inArray(tracks.bookId, chunk), isNull(tracks.missingAt)))
            .orderBy(asc(tracks.trackIndex))
            .all()
        )
      : db
          .select({ bookId: tracks.bookId, codec: tracks.codec })
          .from(tracks)
          .where(isNull(tracks.missingAt))
          .orderBy(asc(tracks.trackIndex))
          .all();

    for (const row of fallbackTracks) {
      if (codecMap.has(row.bookId)) continue;
      const normalized = row.codec?.trim() || null;
      if (normalized) {
        codecMap.set(row.bookId, normalized);
      }
    }
  }

  return codecMap;
}

/**
 * Loads structured authors, narrators, and seriesList for a set of books in fast batched queries.
 */
export function loadBookRelationsMap(
  db: AppDatabase,
  bookIds?: string[],
  options?: { includeMediaStats?: boolean }
): Map<string, BookRelationsDTO> {
  const includeMediaStats = options?.includeMediaStats ?? true;
  const result = new Map<string, BookRelationsDTO>();
  if (bookIds && bookIds.length === 0) return result;
  const idChunks = bookIds ? chunkArray(bookIds) : null;

  const ensure = (bookId: string): BookRelationsDTO => {
    let entry = result.get(bookId);
    if (!entry) {
      entry = {
        authors: [],
        narrators: [],
        seriesList: [],
        sizeBytes: 0,
        trackCount: 0,
        hasEbook: false,
        ebookSizeBytes: 0,
        chapterCount: 0,
        audioCodec: null,
      };
      result.set(bookId, entry);
    }
    return entry;
  };

  const authorRows = idChunks
    ? idChunks.flatMap((chunk) =>
        db
          .select({
            bookId: bookAuthors.bookId,
            id: authors.id,
            name: authors.name,
            position: bookAuthors.position,
          })
          .from(bookAuthors)
          .innerJoin(authors, eq(bookAuthors.authorId, authors.id))
          .where(inArray(bookAuthors.bookId, chunk))
          .orderBy(asc(bookAuthors.position))
          .all()
      )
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

  const narratorRows = idChunks
    ? idChunks.flatMap((chunk) =>
        db
          .select({
            bookId: bookNarrators.bookId,
            id: narrators.id,
            name: narrators.name,
            position: bookNarrators.position,
          })
          .from(bookNarrators)
          .innerJoin(narrators, eq(bookNarrators.narratorId, narrators.id))
          .where(inArray(bookNarrators.bookId, chunk))
          .orderBy(asc(bookNarrators.position))
          .all()
      )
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

  const seriesRows = idChunks
    ? idChunks.flatMap((chunk) =>
        db
          .select({
            bookId: bookSeries.bookId,
            id: series.id,
            name: series.name,
            sequence: bookSeries.sequence,
            position: bookSeries.position,
          })
          .from(bookSeries)
          .innerJoin(series, eq(bookSeries.seriesId, series.id))
          .where(inArray(bookSeries.bookId, chunk))
          .orderBy(asc(bookSeries.position))
          .all()
      )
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

  if (!includeMediaStats) {
    return result;
  }

  const primaryTrackCond = or(
    isNull(tracks.versionId),
    and(eq(bookVersions.isPrimary, true), isNull(bookVersions.trashedAt))
  );
  const sizeRows = idChunks
    ? idChunks.flatMap((chunk) =>
        db
          .select({
            bookId: tracks.bookId,
            totalSize: sql<number>`coalesce(sum(${tracks.sizeBytes}), 0)`,
            trackCount: sql<number>`count(*)`,
          })
          .from(tracks)
          .leftJoin(bookVersions, eq(tracks.versionId, bookVersions.id))
          .where(and(inArray(tracks.bookId, chunk), isNull(tracks.missingAt), primaryTrackCond))
          .groupBy(tracks.bookId)
          .all()
      )
    : db
        .select({
          bookId: tracks.bookId,
          totalSize: sql<number>`coalesce(sum(${tracks.sizeBytes}), 0)`,
          trackCount: sql<number>`count(*)`,
        })
        .from(tracks)
        .leftJoin(bookVersions, eq(tracks.versionId, bookVersions.id))
        .where(and(isNull(tracks.missingAt), primaryTrackCond))
        .groupBy(tracks.bookId)
        .all();

  for (const r of sizeRows) {
    const entry = ensure(r.bookId);
    entry.sizeBytes = Math.max(0, Math.round(Number(r.totalSize) || 0));
    entry.trackCount = Math.max(0, Math.round(Number(r.trackCount) || 0));
  }

  const ebookRows = idChunks
    ? idChunks.flatMap((chunk) =>
        db
          .select({
            bookId: bookEbooks.bookId,
            filename: bookEbooks.filename,
            mimeType: bookEbooks.mimeType,
            sizeBytes: bookEbooks.sizeBytes,
            isPrimary: bookEbooks.isPrimary,
            createdAt: bookEbooks.createdAt,
          })
          .from(bookEbooks)
          .where(inArray(bookEbooks.bookId, chunk))
          .orderBy(desc(bookEbooks.isPrimary), asc(bookEbooks.createdAt))
          .all()
      )
    : db
        .select({
          bookId: bookEbooks.bookId,
          filename: bookEbooks.filename,
          mimeType: bookEbooks.mimeType,
          sizeBytes: bookEbooks.sizeBytes,
          isPrimary: bookEbooks.isPrimary,
          createdAt: bookEbooks.createdAt,
        })
        .from(bookEbooks)
        .orderBy(desc(bookEbooks.isPrimary), asc(bookEbooks.createdAt))
        .all();

  for (const r of ebookRows) {
    const entry = ensure(r.bookId);
    const ebSize = Math.max(0, Math.round(Number(r.sizeBytes) || 0));
    const fmt = detectEbookFormat({ filename: r.filename, mimeType: r.mimeType });
    entry.hasEbook = true;
    entry.ebookCount = (entry.ebookCount ?? 0) + 1;
    if (!entry.ebookFormats) entry.ebookFormats = [fmt];
    else if (!entry.ebookFormats.includes(fmt)) entry.ebookFormats.push(fmt);
    entry.ebookSizeBytes = (entry.ebookSizeBytes ?? 0) + ebSize;
    entry.sizeBytes = (entry.sizeBytes ?? 0) + ebSize;
  }

  const chapterRows = idChunks
    ? idChunks.flatMap((chunk) =>
        db
          .select({
            bookId: chapters.bookId,
            chapterCount: sql<number>`count(*)`,
          })
          .from(chapters)
          .innerJoin(tracks, eq(chapters.trackId, tracks.id))
          .leftJoin(bookVersions, eq(tracks.versionId, bookVersions.id))
          .where(and(inArray(chapters.bookId, chunk), isNull(tracks.missingAt), primaryTrackCond))
          .groupBy(chapters.bookId)
          .all()
      )
    : db
        .select({
          bookId: chapters.bookId,
          chapterCount: sql<number>`count(*)`,
        })
        .from(chapters)
        .innerJoin(tracks, eq(chapters.trackId, tracks.id))
        .leftJoin(bookVersions, eq(tracks.versionId, bookVersions.id))
        .where(and(isNull(tracks.missingAt), primaryTrackCond))
        .groupBy(chapters.bookId)
        .all();

  for (const r of chapterRows) {
    ensure(r.bookId).chapterCount = Math.max(0, Math.round(Number(r.chapterCount) || 0));
  }

  if (idChunks) {
    for (const chunk of idChunks) {
      const codecMap = loadPrimaryAudioCodecMap(db, chunk);
      for (const [bookId, codec] of codecMap) {
        ensure(bookId).audioCodec = codec;
      }
    }
  } else {
    const codecMap = loadPrimaryAudioCodecMap(db);
    for (const [bookId, codec] of codecMap) {
      ensure(bookId).audioCodec = codec;
    }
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
  const relMap = loadBookRelationsMap(db, affectedBookIds, { includeMediaStats: false });
  const existingBooks =
    history !== false
      ? new Map(
          queryInChunks(affectedBookIds, (chunk) =>
            db.select().from(books).where(inArray(books.id, chunk)).all()
          ).map((b) => [b.id, b])
        )
      : null;

  for (const bookId of affectedBookIds) {
    const rel = relMap.get(bookId) ?? { authors: [], narrators: [], seriesList: [] };
    const nextAuthor = rel.authors.length > 0 ? rel.authors.map((a) => a.name).join(', ') : null;
    const nextNarrator =
      rel.narrators.length > 0 ? rel.narrators.map((n) => n.name).join(', ') : null;
    const nextSeries = rel.seriesList[0]?.name ?? null;
    const nextSeriesIndex = rel.seriesList[0]?.sequence ?? null;
    const nextAllSeriesText =
      rel.seriesList.length > 0 ? rel.seriesList.map((s) => s.name).join(' | ') : null;

    db.update(books)
      .set({
        author: nextAuthor,
        narrator: nextNarrator,
        series: nextSeries,
        seriesIndex: nextSeriesIndex,
        allSeriesText: nextAllSeriesText,
        metadataUpdatedAt: nowIso,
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

const TYPOGRAPHIC_PUNCT_RE = /[\u2018\u2019\u02BC\u2032`\u201C\u201D]/;

/**
 * Idempotent startup deduplication: normalizes typographic apostrophes/quotes
 * on existing series, authors, and narrators, and merges any duplicates whose
 * normalized `name_lower` values collide.
 */
export function dedupeTypographicEntities(
  db: AppDatabase,
  sqlite: Database
): {
  mergedSeries: number;
  mergedAuthors: number;
  mergedNarrators: number;
  affectedBookIds: string[];
} {
  const allSeries = db.select().from(series).all();
  const allAuthors = db.select().from(authors).all();
  const allNarrators = db.select().from(narrators).all();

  const hasTypographicSeries = allSeries.some((s) => TYPOGRAPHIC_PUNCT_RE.test(s.name));
  const hasTypographicAuthors = allAuthors.some((a) => TYPOGRAPHIC_PUNCT_RE.test(a.name));
  const hasTypographicNarrators = allNarrators.some((n) => TYPOGRAPHIC_PUNCT_RE.test(n.name));

  if (!hasTypographicSeries && !hasTypographicAuthors && !hasTypographicNarrators) {
    return { mergedSeries: 0, mergedAuthors: 0, mergedNarrators: 0, affectedBookIds: [] };
  }

  const nowIso = new Date().toISOString();
  const affectedBookIds = new Set<string>();
  let mergedSeries = 0;
  let mergedAuthors = 0;
  let mergedNarrators = 0;

  const tx = sqlite.transaction(() => {
    // 1. Series
    if (hasTypographicSeries) {
      const seriesGroups = new Map<string, typeof allSeries>();
      for (const s of allSeries) {
        const key = normalizeEntityTypography(s.name).toLowerCase();
        const list = seriesGroups.get(key);
        if (list) list.push(s);
        else seriesGroups.set(key, [s]);
      }

      const allBookSeries = db.select().from(bookSeries).all();
      const bookCountBySeries = new Map<string, number>();
      for (const bs of allBookSeries) {
        bookCountBySeries.set(bs.seriesId, (bookCountBySeries.get(bs.seriesId) ?? 0) + 1);
      }

      for (const [normLower, group] of seriesGroups) {
        const needsWork =
          group.length > 1 || group.some((s) => normalizeEntityTypography(s.name) !== s.name);
        if (!needsWork) continue;

        group.sort((a, b) => {
          const countDiff = (bookCountBySeries.get(b.id) ?? 0) - (bookCountBySeries.get(a.id) ?? 0);
          if (countDiff !== 0) return countDiff;
          const aClean = normalizeEntityTypography(a.name) === a.name ? 0 : 1;
          const bClean = normalizeEntityTypography(b.name) === b.name ? 0 : 1;
          if (aClean !== bClean) return aClean - bClean;
          return a.createdAt.localeCompare(b.createdAt);
        });

        const winner = group[0]!;
        const winnerName = normalizeEntityTypography(winner.name);
        const winnerLinks = db
          .select({ bookId: bookSeries.bookId })
          .from(bookSeries)
          .where(eq(bookSeries.seriesId, winner.id))
          .all();
        const winnerBookIds = new Set(winnerLinks.map((r) => r.bookId));
        for (const bid of winnerBookIds) affectedBookIds.add(bid);

        let description = winner.description;
        let audibleMissingCount = winner.audibleMissingCount;
        let audibleMissingJson = winner.audibleMissingJson;
        let audibleCheckedAt = winner.audibleCheckedAt;
        let audibleCheckedRegion = winner.audibleCheckedRegion;

        for (const loser of group.slice(1)) {
          mergedSeries++;
          if (!description && loser.description) description = loser.description;
          if (!audibleMissingJson && loser.audibleMissingJson) {
            audibleMissingCount = loser.audibleMissingCount;
            audibleMissingJson = loser.audibleMissingJson;
            audibleCheckedAt = loser.audibleCheckedAt;
            audibleCheckedRegion = loser.audibleCheckedRegion;
          }

          const loserLinks = db
            .select()
            .from(bookSeries)
            .where(eq(bookSeries.seriesId, loser.id))
            .all();
          for (const link of loserLinks) {
            affectedBookIds.add(link.bookId);
            if (winnerBookIds.has(link.bookId)) {
              db.delete(bookSeries)
                .where(and(eq(bookSeries.bookId, link.bookId), eq(bookSeries.seriesId, loser.id)))
                .run();
            } else {
              db.update(bookSeries)
                .set({ seriesId: winner.id })
                .where(and(eq(bookSeries.bookId, link.bookId), eq(bookSeries.seriesId, loser.id)))
                .run();
              winnerBookIds.add(link.bookId);
            }
          }

          // Reassign unmonitored missing books pointing to the duplicate series
          db.update(unmonitoredMissingBooks)
            .set({ seriesId: winner.id })
            .where(eq(unmonitoredMissingBooks.seriesId, loser.id))
            .run();

          db.delete(series).where(eq(series.id, loser.id)).run();
        }

        db.update(series)
          .set({
            name: winnerName,
            nameLower: normLower,
            description,
            audibleMissingCount,
            audibleMissingJson,
            audibleCheckedAt,
            audibleCheckedRegion,
            updatedAt: nowIso,
          })
          .where(eq(series.id, winner.id))
          .run();
      }
    }

    // 2. Authors
    if (hasTypographicAuthors) {
      const authorGroups = new Map<string, typeof allAuthors>();
      for (const a of allAuthors) {
        const key = normalizeEntityTypography(a.name).toLowerCase();
        const list = authorGroups.get(key);
        if (list) list.push(a);
        else authorGroups.set(key, [a]);
      }

      const allBookAuthors = db.select().from(bookAuthors).all();
      const bookCountByAuthor = new Map<string, number>();
      for (const ba of allBookAuthors) {
        bookCountByAuthor.set(ba.authorId, (bookCountByAuthor.get(ba.authorId) ?? 0) + 1);
      }

      const mergedAuthorWinnerIds: string[] = [];
      for (const [normLower, group] of authorGroups) {
        const needsWork =
          group.length > 1 || group.some((a) => normalizeEntityTypography(a.name) !== a.name);
        if (!needsWork) continue;

        group.sort((a, b) => {
          const countDiff = (bookCountByAuthor.get(b.id) ?? 0) - (bookCountByAuthor.get(a.id) ?? 0);
          if (countDiff !== 0) return countDiff;
          const aClean = normalizeEntityTypography(a.name) === a.name ? 0 : 1;
          const bClean = normalizeEntityTypography(b.name) === b.name ? 0 : 1;
          if (aClean !== bClean) return aClean - bClean;
          return a.createdAt.localeCompare(b.createdAt);
        });

        const winner = group[0]!;
        const winnerName = normalizeEntityTypography(winner.name);
        const winnerLinks = db
          .select({ bookId: bookAuthors.bookId })
          .from(bookAuthors)
          .where(eq(bookAuthors.authorId, winner.id))
          .all();
        const winnerBookIds = new Set(winnerLinks.map((r) => r.bookId));
        for (const bid of winnerBookIds) affectedBookIds.add(bid);

        let bio = winner.bio;
        let imagePath = winner.imagePath;
        let imageHash = winner.imageHash;

        for (const loser of group.slice(1)) {
          mergedAuthors++;
          if (!bio && loser.bio) bio = loser.bio;
          if (!imagePath && loser.imagePath) {
            imagePath = loser.imagePath;
            imageHash = loser.imageHash;
          }

          const loserLinks = db
            .select()
            .from(bookAuthors)
            .where(eq(bookAuthors.authorId, loser.id))
            .all();
          for (const link of loserLinks) {
            affectedBookIds.add(link.bookId);
            if (winnerBookIds.has(link.bookId)) {
              db.delete(bookAuthors)
                .where(and(eq(bookAuthors.bookId, link.bookId), eq(bookAuthors.authorId, loser.id)))
                .run();
            } else {
              db.update(bookAuthors)
                .set({ authorId: winner.id })
                .where(and(eq(bookAuthors.bookId, link.bookId), eq(bookAuthors.authorId, loser.id)))
                .run();
              winnerBookIds.add(link.bookId);
            }
          }

          db.delete(authors).where(eq(authors.id, loser.id)).run();
        }

        db.update(authors)
          .set({
            name: winnerName,
            nameLower: normLower,
            bio,
            imagePath,
            imageHash,
            updatedAt: nowIso,
          })
          .where(eq(authors.id, winner.id))
          .run();
        if (group.length > 1) {
          mergedAuthorWinnerIds.push(winner.id);
        }
      }
      if (mergedAuthorWinnerIds.length > 0) {
        reconcileAuthorAudibleMissing(db, mergedAuthorWinnerIds);
      }
    }

    // 3. Narrators
    if (hasTypographicNarrators) {
      const narratorGroups = new Map<string, typeof allNarrators>();
      for (const n of allNarrators) {
        const key = normalizeEntityTypography(n.name).toLowerCase();
        const list = narratorGroups.get(key);
        if (list) list.push(n);
        else narratorGroups.set(key, [n]);
      }

      const allBookNarrators = db.select().from(bookNarrators).all();
      const bookCountByNarrator = new Map<string, number>();
      for (const bn of allBookNarrators) {
        bookCountByNarrator.set(bn.narratorId, (bookCountByNarrator.get(bn.narratorId) ?? 0) + 1);
      }

      for (const [normLower, group] of narratorGroups) {
        const needsWork =
          group.length > 1 || group.some((n) => normalizeEntityTypography(n.name) !== n.name);
        if (!needsWork) continue;

        group.sort((a, b) => {
          const countDiff =
            (bookCountByNarrator.get(b.id) ?? 0) - (bookCountByNarrator.get(a.id) ?? 0);
          if (countDiff !== 0) return countDiff;
          const aClean = normalizeEntityTypography(a.name) === a.name ? 0 : 1;
          const bClean = normalizeEntityTypography(b.name) === b.name ? 0 : 1;
          if (aClean !== bClean) return aClean - bClean;
          return a.createdAt.localeCompare(b.createdAt);
        });

        const winner = group[0]!;
        const winnerName = normalizeEntityTypography(winner.name);
        const winnerLinks = db
          .select({ bookId: bookNarrators.bookId })
          .from(bookNarrators)
          .where(eq(bookNarrators.narratorId, winner.id))
          .all();
        const winnerBookIds = new Set(winnerLinks.map((r) => r.bookId));
        for (const bid of winnerBookIds) affectedBookIds.add(bid);

        for (const loser of group.slice(1)) {
          mergedNarrators++;
          const loserLinks = db
            .select()
            .from(bookNarrators)
            .where(eq(bookNarrators.narratorId, loser.id))
            .all();
          for (const link of loserLinks) {
            affectedBookIds.add(link.bookId);
            if (winnerBookIds.has(link.bookId)) {
              db.delete(bookNarrators)
                .where(
                  and(eq(bookNarrators.bookId, link.bookId), eq(bookNarrators.narratorId, loser.id))
                )
                .run();
            } else {
              db.update(bookNarrators)
                .set({ narratorId: winner.id })
                .where(
                  and(eq(bookNarrators.bookId, link.bookId), eq(bookNarrators.narratorId, loser.id))
                )
                .run();
              winnerBookIds.add(link.bookId);
            }
          }

          db.delete(narrators).where(eq(narrators.id, loser.id)).run();
        }

        db.update(narrators)
          .set({
            name: winnerName,
            nameLower: normLower,
            updatedAt: nowIso,
          })
          .where(eq(narrators.id, winner.id))
          .run();
      }
    }

    if (affectedBookIds.size > 0) {
      refreshBookSummaries(db, Array.from(affectedBookIds), nowIso);
    }
  });

  tx();
  return {
    mergedSeries,
    mergedAuthors,
    mergedNarrators,
    affectedBookIds: Array.from(affectedBookIds),
  };
}

/**
 * Idempotent startup migration that replaces legacy `(Dramatized)` / `[Dramatized Adaptation]`
 * series-name suffixes with the first-class `books.dramatized` boolean, merges dramatized
 * series into their canonical base series, and backfills `dramatized = true` on books whose
 * metadata indicates a dramatized/GraphicAudio edition.
 */
export function migrateDramatizedSeriesAndBooks(
  db: AppDatabase,
  sqlite: Database
): {
  mergedSeries: number;
  renamedSeries: number;
  updatedBooks: number;
  affectedBookIds: string[];
} {
  const allSeries = db.select().from(series).all();
  const dramatizedSeriesList = allSeries.filter((s) => hasDramatizedSeriesSuffix(s.name));

  const unsetBooks = db
    .select({
      id: books.id,
      title: books.title,
      subtitle: books.subtitle,
      publisher: books.publisher,
      narrator: books.narrator,
      dramatized: books.dramatized,
    })
    .from(books)
    .where(eq(books.dramatized, false))
    .all();

  const candidateBooksToFlag = unsetBooks.filter((b) =>
    detectDramatizedMetadata({
      title: b.title,
      subtitle: b.subtitle,
      publisher: b.publisher,
      narrator: b.narrator,
    })
  );

  if (dramatizedSeriesList.length === 0 && candidateBooksToFlag.length === 0) {
    return { mergedSeries: 0, renamedSeries: 0, updatedBooks: 0, affectedBookIds: [] };
  }

  const nowIso = new Date().toISOString();
  const affectedBookIds = new Set<string>();
  const booksMarkedDramatized = new Set<string>();
  let mergedSeries = 0;
  let renamedSeries = 0;

  const tx = sqlite.transaction(() => {
    const seriesByLower = new Map<string, (typeof allSeries)[number]>();
    for (const s of allSeries) {
      seriesByLower.set(s.nameLower, s);
    }

    for (const dramSeries of dramatizedSeriesList) {
      const stripped = stripDramatizedSeriesSuffix(dramSeries.name);
      if (!stripped) continue;
      const baseName = normalizeEntityTypography(stripped);
      const baseLower = baseName.toLowerCase();

      const links = db
        .select()
        .from(bookSeries)
        .where(eq(bookSeries.seriesId, dramSeries.id))
        .all();

      for (const link of links) {
        affectedBookIds.add(link.bookId);
        booksMarkedDramatized.add(link.bookId);
      }

      const existingBase = seriesByLower.get(baseLower);
      if (existingBase && existingBase.id !== dramSeries.id) {
        mergedSeries++;
        const baseLinks = db
          .select({ bookId: bookSeries.bookId })
          .from(bookSeries)
          .where(eq(bookSeries.seriesId, existingBase.id))
          .all();
        const baseBookIds = new Set(baseLinks.map((r) => r.bookId));

        for (const link of links) {
          if (baseBookIds.has(link.bookId)) {
            db.delete(bookSeries)
              .where(
                and(eq(bookSeries.bookId, link.bookId), eq(bookSeries.seriesId, dramSeries.id))
              )
              .run();
          } else {
            db.update(bookSeries)
              .set({ seriesId: existingBase.id })
              .where(
                and(eq(bookSeries.bookId, link.bookId), eq(bookSeries.seriesId, dramSeries.id))
              )
              .run();
            baseBookIds.add(link.bookId);
          }
        }

        db.update(unmonitoredMissingBooks)
          .set({ seriesId: existingBase.id })
          .where(eq(unmonitoredMissingBooks.seriesId, dramSeries.id))
          .run();

        db.delete(series).where(eq(series.id, dramSeries.id)).run();
        seriesByLower.delete(dramSeries.nameLower);

        if (!existingBase.description && dramSeries.description) {
          db.update(series)
            .set({ description: dramSeries.description, updatedAt: nowIso })
            .where(eq(series.id, existingBase.id))
            .run();
        }
      } else {
        renamedSeries++;
        let updatedMissingJson = dramSeries.audibleMissingJson;
        if (updatedMissingJson) {
          try {
            const parsed = JSON.parse(updatedMissingJson) as Array<Record<string, unknown>>;
            if (Array.isArray(parsed)) {
              updatedMissingJson = JSON.stringify(
                parsed.map((item) => ({ ...item, dramatized: true }))
              );
            }
          } catch {
            // Keep as-is if malformed
          }
        }
        db.update(series)
          .set({
            name: baseName,
            nameLower: baseLower,
            audibleMissingJson: updatedMissingJson,
            updatedAt: nowIso,
          })
          .where(eq(series.id, dramSeries.id))
          .run();
        seriesByLower.delete(dramSeries.nameLower);
        seriesByLower.set(baseLower, {
          ...dramSeries,
          name: baseName,
          nameLower: baseLower,
          audibleMissingJson: updatedMissingJson,
        });
      }
    }

    for (const b of candidateBooksToFlag) {
      booksMarkedDramatized.add(b.id);
      affectedBookIds.add(b.id);
    }

    if (booksMarkedDramatized.size > 0) {
      const targetBooks = queryInChunks(Array.from(booksMarkedDramatized), (chunk) =>
        db
          .select({ id: books.id, title: books.title, dramatized: books.dramatized })
          .from(books)
          .where(inArray(books.id, chunk))
          .all()
      );
      for (const b of targetBooks) {
        const cleanedTitle = stripDramatizedFromTitle(b.title);
        if (!b.dramatized || cleanedTitle !== b.title) {
          db.update(books)
            .set({
              dramatized: true,
              title: cleanedTitle,
              updatedAt: nowIso,
            })
            .where(eq(books.id, b.id))
            .run();
        }
      }
    }

    if (affectedBookIds.size > 0) {
      refreshBookSummaries(db, Array.from(affectedBookIds), nowIso);
    }
  });

  tx();
  return {
    mergedSeries,
    renamedSeries,
    updatedBooks: booksMarkedDramatized.size,
    affectedBookIds: Array.from(affectedBookIds),
  };
}
