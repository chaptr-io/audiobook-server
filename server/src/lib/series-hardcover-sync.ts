import type { AppDatabase } from '../db';
import { trackedBooks, unmonitoredMissingBooks } from '../db/schema';
import { normalizeEntityTypography } from '../services/relations';
import { type AudibleRegion, type FetchLike, normalizeSeriesMatchKey } from './audible';
import { generateId } from './crypto';
import {
  type DiscoveredSeriesCandidate,
  discoverSeriesFromProviders,
  type SeriesDiscoveryProvider,
} from './series-discovery';

export interface PersistableDiscoveredBook {
  title: string;
  sequence?: string | null;
  publishedDate?: string | null;
  coverUrl?: string | null;
  asin?: string | null;
  audibleUrl?: string | null;
  authors: string[];
  narrators: string[];
  source: SeriesDiscoveryProvider;
}

export interface OwnedSeriesBookRef {
  asin?: string | null;
  sequence?: string | null;
  title: string;
}

export interface AudibleMissingSeriesBookRef {
  asin?: string | null;
  sequence?: string | null;
  title?: string;
}

function normalizeBookKey(title: string): string {
  return title
    .toLowerCase()
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function normalizeSeqKey(seq: string | null | undefined): string | null {
  const cleaned = seq?.trim().replace(/^#/, '').toLowerCase();
  return cleaned || null;
}

/**
 * Persist discovered books (e.g. Hardcover-only upcoming releases) into `tracked_books`,
 * skipping any book already covered by owned books, Audible missing books, or existing tracked books.
 * Returns the number of newly inserted rows.
 */
export function persistDiscoveredTrackedBooks(params: {
  db: AppDatabase;
  seriesName: string;
  libraryId: string | null;
  region: AudibleRegion;
  ownedBooks: OwnedSeriesBookRef[];
  audibleMissingBooks: AudibleMissingSeriesBookRef[] | null;
  discoveredBooks: PersistableDiscoveredBook[];
  nowIso?: string;
}): number {
  const { db, seriesName, libraryId, region, ownedBooks, audibleMissingBooks, discoveredBooks } =
    params;
  if (discoveredBooks.length === 0) return 0;

  const nowIso = params.nowIso ?? new Date().toISOString();
  const coveredAsins = new Set<string>();
  const coveredSeqs = new Set<string>();
  const coveredTitles = new Set<string>();

  for (const r of ownedBooks) {
    if (r.asin) coveredAsins.add(r.asin.trim().toUpperCase());
    const seq = normalizeSeqKey(r.sequence);
    if (seq) coveredSeqs.add(seq);
    const titleKey = normalizeBookKey(r.title);
    if (titleKey) coveredTitles.add(titleKey);
  }

  if (Array.isArray(audibleMissingBooks)) {
    for (const item of audibleMissingBooks) {
      if (item.asin) coveredAsins.add(item.asin.trim().toUpperCase());
      const seq = normalizeSeqKey(item.sequence);
      if (seq) coveredSeqs.add(seq);
      if (item.title) {
        const titleKey = normalizeBookKey(item.title);
        if (titleKey) coveredTitles.add(titleKey);
      }
    }
  }

  const existingTrackedRows = db
    .select({
      asin: trackedBooks.asin,
      title: trackedBooks.title,
      seriesName: trackedBooks.seriesName,
      seriesSequence: trackedBooks.seriesSequence,
    })
    .from(trackedBooks)
    .all();

  const targetSeriesLower = seriesName.toLowerCase();
  for (const tb of existingTrackedRows) {
    if (tb.asin) coveredAsins.add(tb.asin.trim().toUpperCase());
    if (tb.seriesName?.trim().toLowerCase() === targetSeriesLower) {
      const seq = normalizeSeqKey(tb.seriesSequence);
      if (seq) coveredSeqs.add(seq);
      const titleKey = normalizeBookKey(tb.title);
      if (titleKey) coveredTitles.add(titleKey);
    }
  }

  const unmonitoredRows = db
    .select({
      key: unmonitoredMissingBooks.key,
      asin: unmonitoredMissingBooks.asin,
      seriesName: unmonitoredMissingBooks.seriesName,
      sequence: unmonitoredMissingBooks.sequence,
      title: unmonitoredMissingBooks.title,
    })
    .from(unmonitoredMissingBooks)
    .all();

  for (const um of unmonitoredRows) {
    if (um.asin) coveredAsins.add(um.asin.trim().toUpperCase());
    if (um.key.toLowerCase().startsWith('asin:')) {
      const keyAsin = um.key.slice(5).trim().toUpperCase();
      if (keyAsin) coveredAsins.add(keyAsin);
    }
    if (um.seriesName?.trim().toLowerCase() === targetSeriesLower) {
      const seq = normalizeSeqKey(um.sequence);
      if (seq) coveredSeqs.add(seq);
      if (um.title) {
        const titleKey = normalizeBookKey(um.title);
        if (titleKey) coveredTitles.add(titleKey);
      }
    }
  }

  let inserted = 0;
  for (const disc of discoveredBooks) {
    const discTitle = normalizeEntityTypography(disc.title);
    if (!discTitle) continue;
    const discAsin = disc.asin?.trim().toUpperCase() || null;
    const discSeq = normalizeSeqKey(disc.sequence);
    const discTitleKey = normalizeBookKey(discTitle);

    if (discAsin && coveredAsins.has(discAsin)) continue;
    if (discSeq && coveredSeqs.has(discSeq)) continue;
    if (discTitleKey && coveredTitles.has(discTitleKey)) continue;

    const yearMatch = disc.publishedDate?.match(/^(\d{4})/);
    const publishedYear = yearMatch ? Number.parseInt(yearMatch[1]!, 10) : null;

    db.insert(trackedBooks)
      .values({
        id: generateId(),
        libraryId,
        title: discTitle,
        authorsJson: JSON.stringify(disc.authors),
        narratorsJson: JSON.stringify(disc.narrators),
        seriesName,
        seriesSequence: disc.sequence?.trim() || null,
        publishedDate: disc.publishedDate ?? null,
        publishedYear,
        coverUrl: disc.coverUrl ?? null,
        asin: discAsin,
        audibleUrl: disc.audibleUrl ?? null,
        region,
        source: disc.source,
        createdAt: nowIso,
        updatedAt: nowIso,
      })
      .run();

    inserted++;
    if (discAsin) coveredAsins.add(discAsin);
    if (discSeq) coveredSeqs.add(discSeq);
    if (discTitleKey) coveredTitles.add(discTitleKey);
  }

  return inserted;
}

function pickMatchingSeriesCandidate(
  candidates: DiscoveredSeriesCandidate[],
  seriesName: string,
  authorHint: string | null
): DiscoveredSeriesCandidate | null {
  if (candidates.length === 0) return null;
  const targetKey = normalizeSeriesMatchKey(seriesName);
  const exactMatches = candidates.filter((c) => normalizeSeriesMatchKey(c.name) === targetKey);
  if (exactMatches.length === 0) return null;

  const authorLower = authorHint?.trim().toLowerCase() ?? null;
  if (authorLower) {
    const authorMatch = exactMatches.find((c) =>
      c.authors.some(
        (a) => a.toLowerCase().includes(authorLower) || authorLower.includes(a.toLowerCase())
      )
    );
    if (authorMatch) return authorMatch;
    // If multiple distinct authors share the exact series name, avoid merging the wrong author's books.
    if (exactMatches.some((c) => c.authors.length > 0)) {
      return null;
    }
  }

  return exactMatches[0] ?? null;
}

/**
 * Resolve the libraryId to attach to newly discovered tracked books for a series:
 * - Prefer the explicit `trackedLibraryId` when set.
 * - Otherwise, if all owned books in the series belong to a single library, attach to that library.
 * - Otherwise return `null` (shared across libraries).
 */
export function resolveSeriesTrackedLibraryId(
  trackedLibraryId: string | null | undefined,
  ownedLibraryIds: Array<string | null | undefined>
): string | null {
  if (trackedLibraryId) return trackedLibraryId;
  const distinct = new Set<string>();
  for (const id of ownedLibraryIds) {
    if (id) distinct.add(id);
  }
  return distinct.size === 1 ? (Array.from(distinct)[0] ?? null) : null;
}

/**
 * Best-effort lookup of Hardcover audiobook series releases, persisting any
 * Hardcover-only (missing or upcoming) audiobooks into `tracked_books`.
 * Never throws on provider errors so Audible checks remain unaffected.
 */
export async function syncHardcoverTrackedBooksForSeries(params: {
  db: AppDatabase;
  seriesName: string;
  authorHint: string | null;
  libraryId: string | null;
  region: AudibleRegion;
  hardcoverToken: string | null | undefined;
  ownedBooks: OwnedSeriesBookRef[];
  audibleMissingBooks: AudibleMissingSeriesBookRef[] | null;
  fetchFn?: FetchLike;
  signal?: AbortSignal;
  nowIso?: string;
}): Promise<number> {
  const token = params.hardcoverToken?.trim();
  if (!token) return 0;

  try {
    const discovery = await discoverSeriesFromProviders({
      query: params.seriesName,
      region: params.region,
      providers: ['hardcover'],
      hardcoverToken: token,
      hardcoverAudioOnly: true,
      fetchFn: params.fetchFn,
      signal: params.signal,
    });

    const candidate = pickMatchingSeriesCandidate(
      discovery.candidates,
      params.seriesName,
      params.authorHint
    );
    if (!candidate || candidate.books.length === 0) {
      return 0;
    }

    return persistDiscoveredTrackedBooks({
      db: params.db,
      seriesName: params.seriesName,
      libraryId: params.libraryId,
      region: params.region,
      ownedBooks: params.ownedBooks,
      audibleMissingBooks: params.audibleMissingBooks,
      discoveredBooks: candidate.books,
      nowIso: params.nowIso,
    });
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw err;
    }
    return 0;
  }
}
