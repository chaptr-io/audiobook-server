import { and, eq, inArray } from 'drizzle-orm';
import type { AppDatabase } from '../../db';
import { type UserHardcoverBookRow, userHardcoverBooks } from '../../db/schema';
import { generateId } from '../../lib/crypto';
import {
  buildHardcoverAutoMatchQueries,
  type HardcoverBookCandidate,
  type HardcoverClient,
  type HardcoverEdition,
  isAudioEdition,
  normalizeHardcoverSearchQuery,
  normalizeIdentifier,
  pickBestEdition,
  scoreBookMatch,
} from '../../lib/hardcover';
import { DEFAULT_MIN_MATCH_CONFIDENCE } from './auth-settings';

const SYNC_UNCHANGED_TOLERANCE_SEC = 15;

export function isHardcoverSyncUpToDate(
  mapping: Pick<
    UserHardcoverBookRow,
    'lastSyncedAt' | 'lastError' | 'lastSyncedPositionSec' | 'lastSyncedFinished'
  > &
    Partial<Pick<UserHardcoverBookRow, 'lastSyncedRating' | 'lastSyncedReview'>>,
  current: {
    overallPositionSec: number;
    isFinished: boolean;
    rating?: number | null;
    review?: string | null;
    syncReviews?: boolean;
  }
): boolean {
  if (!mapping.lastSyncedAt || mapping.lastError) {
    return false;
  }
  if (
    current.rating !== undefined &&
    (current.rating ?? null) !== (mapping.lastSyncedRating ?? null)
  ) {
    return false;
  }
  if (
    current.syncReviews &&
    current.review !== undefined &&
    (current.review ?? null) !== (mapping.lastSyncedReview ?? null)
  ) {
    return false;
  }
  if (current.isFinished && mapping.lastSyncedFinished) {
    return true;
  }
  if (current.isFinished !== mapping.lastSyncedFinished) {
    return false;
  }
  if (mapping.lastSyncedPositionSec === null) {
    return false;
  }
  return (
    Math.abs(current.overallPositionSec - mapping.lastSyncedPositionSec) <
    SYNC_UNCHANGED_TOLERANCE_SEC
  );
}

export interface SerializedHardcoverBookMapping {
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

export interface SyncBookResult {
  status: 'succeeded' | 'skipped' | 'failed';
  message: string;
  mapping: SerializedHardcoverBookMapping | null;
  isAuthError?: boolean;
}

function buildHardcoverUrl(slug: string | null, bookId: number): string {
  return slug ? `https://hardcover.app/books/${slug}` : `https://hardcover.app/books/${bookId}`;
}

export function serializeHardcoverMapping(
  row: UserHardcoverBookRow
): SerializedHardcoverBookMapping {
  return {
    bookId: row.bookId,
    hardcoverBookId: row.hardcoverBookId,
    hardcoverEditionId: row.hardcoverEditionId,
    hardcoverSlug: row.hardcoverSlug,
    hardcoverTitle: row.hardcoverTitle,
    hardcoverUrl: buildHardcoverUrl(row.hardcoverSlug, row.hardcoverBookId),
    matchMethod: row.matchMethod,
    editionAudioSeconds: row.editionAudioSeconds,
    editionPages: row.editionPages,
    lastSyncedPositionSec: row.lastSyncedPositionSec,
    lastSyncedFinished: row.lastSyncedFinished,
    lastSyncedAt: row.lastSyncedAt,
    lastError: row.lastError,
  };
}

export function getBookMapping(
  db: AppDatabase,
  userId: string,
  bookId: string
): SerializedHardcoverBookMapping | null {
  const row = db
    .select()
    .from(userHardcoverBooks)
    .where(and(eq(userHardcoverBooks.userId, userId), eq(userHardcoverBooks.bookId, bookId)))
    .get();
  return row ? serializeHardcoverMapping(row) : null;
}

export function getBookMappingsForBooks(
  db: AppDatabase,
  userId: string,
  bookIds: string[]
): Map<string, SerializedHardcoverBookMapping> {
  const map = new Map<string, SerializedHardcoverBookMapping>();
  if (bookIds.length === 0) return map;
  const rows = db
    .select()
    .from(userHardcoverBooks)
    .where(and(eq(userHardcoverBooks.userId, userId), inArray(userHardcoverBooks.bookId, bookIds)))
    .all();
  for (const row of rows) {
    map.set(row.bookId, serializeHardcoverMapping(row));
  }
  return map;
}

export async function searchHardcoverBooksForUser(
  client: HardcoverClient,
  query: string,
  limit = 8,
  signal?: AbortSignal
): Promise<HardcoverBookCandidate[]> {
  const trimmed = query.trim();
  const normalized = normalizeHardcoverSearchQuery(trimmed);
  const results = await client.searchBooks(normalized, limit, signal);
  if (results.length > 0 || normalized === trimmed || signal?.aborted) {
    return results;
  }
  return client.searchBooks(trimmed, limit, signal);
}

export function upsertManualMatchRow(
  db: AppDatabase,
  userId: string,
  bookId: string,
  input: {
    hardcoverBookId: number;
    hardcoverEditionId?: number | null;
    hardcoverSlug?: string | null;
    hardcoverTitle?: string | null;
    editionAudioSeconds?: number | null;
    editionPages?: number | null;
  }
): void {
  const nowIso = new Date().toISOString();
  const existing = db
    .select()
    .from(userHardcoverBooks)
    .where(and(eq(userHardcoverBooks.userId, userId), eq(userHardcoverBooks.bookId, bookId)))
    .get();

  const changedBook = Boolean(existing && existing.hardcoverBookId !== input.hardcoverBookId);
  const changedEdition = Boolean(
    existing && existing.hardcoverEditionId !== (input.hardcoverEditionId ?? null)
  );
  const resetSyncState = changedBook || changedEdition;

  const nextSlug = changedBook
    ? (input.hardcoverSlug ?? null)
    : (input.hardcoverSlug ?? existing?.hardcoverSlug ?? null);
  const nextTitle = changedBook
    ? (input.hardcoverTitle ?? null)
    : (input.hardcoverTitle ?? existing?.hardcoverTitle ?? null);

  if (existing) {
    db.update(userHardcoverBooks)
      .set({
        hardcoverBookId: input.hardcoverBookId,
        hardcoverEditionId: input.hardcoverEditionId ?? null,
        hardcoverSlug: nextSlug,
        hardcoverTitle: nextTitle,
        hardcoverUserBookId: changedBook ? null : existing.hardcoverUserBookId,
        hardcoverReadId: changedBook ? null : existing.hardcoverReadId,
        matchMethod: 'manual',
        editionAudioSeconds: input.editionAudioSeconds ?? null,
        editionPages: input.editionPages ?? null,
        lastSyncedPositionSec: resetSyncState ? null : existing.lastSyncedPositionSec,
        lastSyncedFinished: resetSyncState ? false : existing.lastSyncedFinished,
        lastSyncedRating: resetSyncState ? null : existing.lastSyncedRating,
        lastSyncedReview: resetSyncState ? null : existing.lastSyncedReview,
        lastSyncedAt: resetSyncState ? null : existing.lastSyncedAt,
        lastError: null,
        updatedAt: nowIso,
      })
      .where(eq(userHardcoverBooks.id, existing.id))
      .run();
  } else {
    db.insert(userHardcoverBooks)
      .values({
        id: generateId(),
        userId,
        bookId,
        hardcoverBookId: input.hardcoverBookId,
        hardcoverEditionId: input.hardcoverEditionId ?? null,
        hardcoverSlug: input.hardcoverSlug ?? null,
        hardcoverTitle: input.hardcoverTitle ?? null,
        hardcoverUserBookId: null,
        hardcoverReadId: null,
        matchMethod: 'manual',
        editionAudioSeconds: input.editionAudioSeconds ?? null,
        editionPages: input.editionPages ?? null,
        lastSyncedPositionSec: null,
        lastSyncedFinished: false,
        lastSyncedAt: null,
        lastError: null,
        createdAt: nowIso,
        updatedAt: nowIso,
      })
      .onConflictDoNothing()
      .run();
  }
}

export function unlinkBookMapping(db: AppDatabase, userId: string, bookId: string): boolean {
  const existing = db
    .select({ id: userHardcoverBooks.id })
    .from(userHardcoverBooks)
    .where(and(eq(userHardcoverBooks.userId, userId), eq(userHardcoverBooks.bookId, bookId)))
    .get();
  if (!existing) return false;
  db.delete(userHardcoverBooks).where(eq(userHardcoverBooks.id, existing.id)).run();
  return true;
}

export interface HardcoverMatchableBook {
  id: string;
  title: string;
  author: string | null;
  asin: string | null;
  isbn: string | null;
  durationSec: number;
}

export async function findAutoMatch(
  client: HardcoverClient,
  book: HardcoverMatchableBook,
  opts?: {
    minMatchConfidence?: number;
    signal?: AbortSignal;
    onStage?: (stage: string) => void;
  }
): Promise<{
  matchedBook: HardcoverBookCandidate;
  matchedEdition: HardcoverEdition | null;
  matchMethod: 'asin' | 'isbn' | 'title_author';
} | null> {
  let matchedBook: HardcoverBookCandidate | null = null;
  let matchedEdition: HardcoverEdition | null = null;
  let matchMethod: 'asin' | 'isbn' | 'title_author' | null = null;

  // 1. Try ASIN / ISBN identifier match first
  const cleanAsin = normalizeIdentifier(book.asin);
  const cleanIsbn = normalizeIdentifier(book.isbn);
  if (cleanAsin || cleanIsbn) {
    opts?.onStage?.('Checking ASIN/ISBN on Hardcover…');
    const idCandidates = await client.findEditionsByIdentifiers(
      { asin: cleanAsin, isbn: cleanIsbn },
      {
        signal: opts?.signal,
        onStatus: opts?.onStage,
        stepLabel: 'Checking ASIN/ISBN',
      }
    );
    if (idCandidates.length > 0) {
      const asinCandidate = cleanAsin
        ? idCandidates.find((cand) =>
            cand.editions.some((ed) => normalizeIdentifier(ed.asin) === cleanAsin)
          )
        : undefined;
      let candidateBook = asinCandidate ?? idCandidates[0]!;
      let candidateEdition = pickBestEdition(candidateBook.editions, {
        localDurationSec: book.durationSec,
        asin: cleanAsin,
        isbn: cleanIsbn,
      });

      // If identifier lookup returned only non-audio editions, fetch all editions of that book
      // so an audiobook edition can be selected when available.
      if (!candidateEdition || !isAudioEdition(candidateEdition)) {
        opts?.onStage?.('Checking audiobook editions on Hardcover…');
        const enriched = await client.getBooksWithEditions([candidateBook.id], {
          signal: opts?.signal,
          onStatus: opts?.onStage,
          stepLabel: 'Checking editions',
        });
        const full = enriched.find((cand) => cand.id === candidateBook.id);
        if (full && full.editions.length > 0) {
          candidateBook = {
            ...full,
            authors: full.authors.length > 0 ? full.authors : candidateBook.authors,
            coverUrl: full.coverUrl ?? candidateBook.coverUrl,
          };
          candidateEdition = pickBestEdition(candidateBook.editions, {
            localDurationSec: book.durationSec,
            asin: cleanAsin,
            isbn: cleanIsbn,
          });
        }
      }

      matchedBook = candidateBook;
      matchedEdition = candidateEdition;
      const matchedByAsin =
        cleanAsin &&
        (candidateBook.editions.some((ed) => normalizeIdentifier(ed.asin) === cleanAsin) ||
          (matchedEdition && normalizeIdentifier(matchedEdition.asin) === cleanAsin));
      matchMethod = matchedByAsin ? 'asin' : 'isbn';
    }
  }

  // 2. Fallback to strict Title + Author search (with initial normalization & safe fallbacks)
  if (!matchedBook) {
    const searchQueries = buildHardcoverAutoMatchQueries(book.title, book.author);
    for (let idx = 0; idx < searchQueries.length; idx++) {
      const searchQuery = searchQueries[idx]!;
      const stepLabel =
        searchQueries.length > 1
          ? `Searching Hardcover (${idx + 1}/${searchQueries.length})`
          : 'Searching Hardcover';
      opts?.onStage?.(`${stepLabel}…`);

      let candidates = await client.searchBooks(searchQuery, 8, {
        signal: opts?.signal,
        onStatus: opts?.onStage,
        stepLabel,
        includeEditions: false,
      });

      // If the book has an author and any search hits lacked author_names, fetch full records so scoring is accurate
      if (book.author && candidates.some((cand) => cand.authors.length === 0)) {
        opts?.onStage?.('Loading Hardcover book details…');
        const enriched = await client.getBooksWithEditions(
          candidates.map((cand) => cand.id),
          {
            signal: opts?.signal,
            onStatus: opts?.onStage,
            stepLabel: 'Loading book details',
          }
        );
        const enrichedById = new Map(enriched.map((cand) => [cand.id, cand]));
        candidates = candidates.map((cand) => {
          const full = enrichedById.get(cand.id);
          if (!full) return cand;
          return {
            ...full,
            authors: full.authors.length > 0 ? full.authors : cand.authors,
            coverUrl: full.coverUrl ?? cand.coverUrl,
          };
        });
      }

      let bestScore = 0;
      let bestCandidate: HardcoverBookCandidate | null = null;
      for (const cand of candidates) {
        const score = scoreBookMatch(
          { title: book.title, author: book.author },
          { title: cand.title, authors: cand.authors }
        );
        if (score > bestScore) {
          bestScore = score;
          bestCandidate = cand;
        }
      }
      const minMatchConfidence = opts?.minMatchConfidence ?? DEFAULT_MIN_MATCH_CONFIDENCE;
      if (bestCandidate && bestScore >= minMatchConfidence) {
        let resolvedBook = bestCandidate;
        if (resolvedBook.editions.length === 0) {
          opts?.onStage?.('Loading Hardcover editions…');
          const enriched = await client.getBooksWithEditions([bestCandidate.id], {
            signal: opts?.signal,
            onStatus: opts?.onStage,
            stepLabel: 'Loading editions',
          });
          const full = enriched.find((cand) => cand.id === bestCandidate.id);
          if (full) {
            resolvedBook = {
              ...full,
              authors: full.authors.length > 0 ? full.authors : bestCandidate.authors,
              coverUrl: full.coverUrl ?? bestCandidate.coverUrl,
            };
          }
        }
        matchedBook = resolvedBook;
        matchedEdition = pickBestEdition(resolvedBook.editions, {
          localDurationSec: book.durationSec,
        });
        matchMethod = 'title_author';
        break;
      }
    }
  }

  if (!matchedBook || !matchMethod) {
    return null;
  }

  return { matchedBook, matchedEdition, matchMethod };
}

export async function resolveOrCreateMapping(
  db: AppDatabase,
  userId: string,
  client: HardcoverClient,
  book: HardcoverMatchableBook,
  opts?: {
    minMatchConfidence?: number;
    signal?: AbortSignal;
    onStage?: (stage: string) => void;
  }
): Promise<UserHardcoverBookRow | null> {
  const existing = db
    .select()
    .from(userHardcoverBooks)
    .where(and(eq(userHardcoverBooks.userId, userId), eq(userHardcoverBooks.bookId, book.id)))
    .get();
  if (existing) return existing;

  const found = await findAutoMatch(client, book, opts);
  if (!found) {
    return null;
  }
  const { matchedBook, matchedEdition, matchMethod } = found;

  const nowIso = new Date().toISOString();
  const row: UserHardcoverBookRow = {
    id: generateId(),
    userId,
    bookId: book.id,
    hardcoverBookId: matchedBook.id,
    hardcoverEditionId: matchedEdition?.id ?? null,
    hardcoverSlug: matchedBook.slug,
    hardcoverTitle: matchedBook.title,
    hardcoverUserBookId: null,
    hardcoverReadId: null,
    matchMethod,
    editionAudioSeconds: matchedEdition?.audioSeconds ?? null,
    editionPages: matchedEdition?.pages ?? null,
    lastSyncedPositionSec: null,
    lastSyncedFinished: false,
    lastSyncedRating: null,
    lastSyncedReview: null,
    lastSyncedAt: null,
    lastError: null,
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  db.insert(userHardcoverBooks).values(row).onConflictDoNothing().run();
  return (
    db
      .select()
      .from(userHardcoverBooks)
      .where(and(eq(userHardcoverBooks.userId, userId), eq(userHardcoverBooks.bookId, book.id)))
      .get() ?? row
  );
}

export async function recoverDeletedHardcoverMapping(
  db: AppDatabase,
  userId: string,
  client: HardcoverClient,
  book: HardcoverMatchableBook,
  mapping: UserHardcoverBookRow,
  opts?: {
    minMatchConfidence?: number;
    signal?: AbortSignal;
    onStage?: (stage: string) => void;
  }
): Promise<UserHardcoverBookRow | null> {
  let replacementBook: HardcoverBookCandidate | null = null;
  let replacementEdition: HardcoverEdition | null = null;
  let replacementMethod: string = mapping.matchMethod;

  // 1. Follow Hardcover's canonical_id pointer first (exact, safe even for manual matches)
  opts?.onStage?.('Checking if Hardcover book was merged…');
  const canonicalId = await client.getCanonicalBookId(mapping.hardcoverBookId, {
    signal: opts?.signal,
    onStatus: opts?.onStage,
    stepLabel: 'Checking merged Hardcover book',
  });
  if (canonicalId != null && canonicalId !== mapping.hardcoverBookId) {
    const enriched = await client.getBooksWithEditions([canonicalId], {
      signal: opts?.signal,
      onStatus: opts?.onStage,
      stepLabel: 'Loading canonical Hardcover book',
    });
    const canonicalBook = enriched.find((cand) => cand.id === canonicalId);
    if (canonicalBook) {
      replacementBook = canonicalBook;
      replacementEdition = pickBestEdition(canonicalBook.editions, {
        localDurationSec: book.durationSec,
        asin: book.asin,
        isbn: book.isbn,
      });
    }
  }

  // 2. Fallback: for auto-matched books only, re-run strict auto-match to find the canonical book
  if (!replacementBook && mapping.matchMethod !== 'manual') {
    opts?.onStage?.('Re-matching merged Hardcover book…');
    const found = await findAutoMatch(client, book, opts);
    if (found && found.matchedBook.id !== mapping.hardcoverBookId) {
      replacementBook = found.matchedBook;
      replacementEdition = found.matchedEdition;
      replacementMethod = found.matchMethod;
    }
  }

  if (!replacementBook || replacementBook.id === mapping.hardcoverBookId) {
    return null;
  }

  const nowIso = new Date().toISOString();
  db.update(userHardcoverBooks)
    .set({
      hardcoverBookId: replacementBook.id,
      hardcoverEditionId: replacementEdition?.id ?? null,
      hardcoverSlug: replacementBook.slug,
      hardcoverTitle: replacementBook.title,
      hardcoverUserBookId: null,
      hardcoverReadId: null,
      matchMethod: replacementMethod,
      editionAudioSeconds: replacementEdition?.audioSeconds ?? null,
      editionPages: replacementEdition?.pages ?? null,
      lastError: null,
      updatedAt: nowIso,
    })
    .where(
      and(
        eq(userHardcoverBooks.id, mapping.id),
        eq(userHardcoverBooks.hardcoverBookId, mapping.hardcoverBookId)
      )
    )
    .run();

  return (
    db
      .select()
      .from(userHardcoverBooks)
      .where(and(eq(userHardcoverBooks.userId, userId), eq(userHardcoverBooks.bookId, book.id)))
      .get() ?? null
  );
}
