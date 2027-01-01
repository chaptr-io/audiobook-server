import { asc, inArray } from 'drizzle-orm';
import { tracks } from '../../db/schema';
import { queryInChunks } from '../../lib/sql-chunks';
import type { AppDependencies } from '../../types';
import type { BookMatchMethod, BookMatchSummary, PortableBookRef } from '../user-data-sync-schemas';

export function computeTrackStartOffsetsByTrackId(
  db: AppDependencies['db'],
  bookIds: Iterable<string>
): Map<string, number> {
  const uniqueBookIds = Array.from(new Set(bookIds));
  const offsets = new Map<string, number>();
  if (uniqueBookIds.length === 0) return offsets;

  const allTracks = queryInChunks(uniqueBookIds, (chunk) =>
    db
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
      .orderBy(asc(tracks.bookId), asc(tracks.trackIndex))
      .all()
  );

  const byGroup = new Map<string, typeof allTracks>();
  for (const t of allTracks) {
    const groupKey = t.versionId ? `v:${t.versionId}` : `b:${t.bookId}`;
    const list = byGroup.get(groupKey);
    if (list) list.push(t);
    else byGroup.set(groupKey, [t]);
  }

  for (const groupTracks of byGroup.values()) {
    groupTracks.sort((a, b) => a.trackIndex - b.trackIndex);
    let activeRunning = 0;
    let allRunning = 0;
    for (const t of groupTracks) {
      const dur = Math.max(0, t.durationSec || 0);
      if (t.missingAt === null) {
        offsets.set(t.id, activeRunning);
        activeRunning += dur;
      } else {
        offsets.set(t.id, allRunning);
      }
      allRunning += dur;
    }
  }

  return offsets;
}

interface TargetBookLite {
  id: string;
  libraryId: string | null;
  relativePath: string;
  asin: string | null;
  isbn: string | null;
  title: string;
  author: string | null;
  durationSec: number;
  missingAt: string | null;
  trashedAt: string | null;
  ebookSha256?: string | null;
  ebookSha256s?: string[];
}

export interface TargetTrackLite {
  id: string;
  bookId: string;
  fingerprint: string;
  relativePath: string;
  filename: string;
  trackIndex: number;
}

export function normalizeRelPath(raw: string): string {
  return raw.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
}

function normalizeText(raw: string | null | undefined): string {
  return (raw ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function normalizeAsin(raw: string | null | undefined): string | null {
  const cleaned = (raw ?? '').trim().toUpperCase();
  return cleaned.length > 0 ? cleaned : null;
}

function normalizeIsbn(raw: string | null | undefined): string | null {
  const cleaned = (raw ?? '').replace(/[^0-9Xx]/g, '').toUpperCase();
  return cleaned.length >= 10 ? cleaned : null;
}

export function parseIsoMs(iso: string | null | undefined): number {
  if (!iso) return 0;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : 0;
}

function isTargetBookActive(book: TargetBookLite): boolean {
  return !book.trashedAt && !book.missingAt;
}

function pickBestCandidate(
  candidates: TargetBookLite[],
  sourceDurationSec: number
): TargetBookLite | null {
  if (candidates.length === 0) return null;
  if (candidates.length === 1) return candidates[0] ?? null;

  const active = candidates.filter(isTargetBookActive);
  const pool = active.length > 0 ? active : candidates;
  if (pool.length === 1) return pool[0] ?? null;

  // Prefer closest duration when multiple editions exist
  let best = pool[0]!;
  let bestDiff = Math.abs(best.durationSec - sourceDurationSec);
  for (let i = 1; i < pool.length; i++) {
    const candidate = pool[i]!;
    const diff = Math.abs(candidate.durationSec - sourceDurationSec);
    if (diff < bestDiff) {
      best = candidate;
      bestDiff = diff;
    }
  }
  return best;
}

export interface BookMatchingResult {
  bookMap: Map<string, { bookId: string; libraryId: string | null; method: BookMatchMethod }>;
  trackMap: Map<string, string>;
  summary: BookMatchSummary;
}

export function matchPortableBooks(
  targetBooks: TargetBookLite[],
  targetTracks: TargetTrackLite[],
  sourceBooks: Record<string, PortableBookRef>
): BookMatchingResult {
  const targetById = new Map<string, TargetBookLite>();
  const exactPathToBooks = new Map<string, TargetBookLite[]>();
  const lowerPathToBooks = new Map<string, TargetBookLite[]>();
  const asinToBooks = new Map<string, TargetBookLite[]>();
  const isbnToBooks = new Map<string, TargetBookLite[]>();
  const ebookShaToBooks = new Map<string, TargetBookLite[]>();
  const titleAuthorToBooks = new Map<string, TargetBookLite[]>();

  const pushMap = <K, V>(map: Map<K, V[]>, key: K, val: V) => {
    const list = map.get(key);
    if (list) list.push(val);
    else map.set(key, [val]);
  };

  for (const book of targetBooks) {
    targetById.set(book.id, book);
    const normPath = normalizeRelPath(book.relativePath);
    if (normPath) {
      pushMap(exactPathToBooks, normPath, book);
      pushMap(lowerPathToBooks, normPath.toLowerCase(), book);
    }
    const asin = normalizeAsin(book.asin);
    if (asin) pushMap(asinToBooks, asin, book);
    const isbn = normalizeIsbn(book.isbn);
    if (isbn) pushMap(isbnToBooks, isbn, book);
    const ebookShas = new Set<string>();
    if (book.ebookSha256) ebookShas.add(book.ebookSha256.toLowerCase());
    for (const s of book.ebookSha256s ?? []) {
      if (s) ebookShas.add(s.toLowerCase());
    }
    for (const sha of ebookShas) {
      pushMap(ebookShaToBooks, sha, book);
    }
    const normTitle = normalizeText(book.title);
    if (normTitle) {
      const key = `${normTitle}::${normalizeText(book.author)}`;
      pushMap(titleAuthorToBooks, key, book);
    }
  }

  const fingerprintToBookIds = new Map<string, Set<string>>();
  const tracksByBookId = new Map<string, TargetTrackLite[]>();
  for (const track of targetTracks) {
    if (track.fingerprint) {
      let set = fingerprintToBookIds.get(track.fingerprint);
      if (!set) {
        set = new Set<string>();
        fingerprintToBookIds.set(track.fingerprint, set);
      }
      set.add(track.bookId);
    }
    pushMap(tracksByBookId, track.bookId, track);
  }

  const bookMap = new Map<
    string,
    { bookId: string; libraryId: string | null; method: BookMatchMethod }
  >();
  const trackMap = new Map<string, string>();
  const matchBreakdown: Record<BookMatchMethod, number> = {
    fingerprint: 0,
    path: 0,
    asin: 0,
    isbn: 0,
    titleAuthor: 0,
  };
  const unmatchedSamples: BookMatchSummary['unmatchedSamples'] = [];
  let matchedBooks = 0;
  let unmatchedBooks = 0;

  const entries = Object.entries(sourceBooks);
  for (const [sourceBookKey, ref] of entries) {
    let matched: TargetBookLite | null = null;
    let method: BookMatchMethod | null = null;

    // 1. Track fingerprint overlap
    if (ref.trackFingerprints.length > 0) {
      const counts = new Map<string, number>();
      for (const fp of ref.trackFingerprints) {
        const bookIds = fingerprintToBookIds.get(fp);
        if (!bookIds) continue;
        for (const bid of bookIds) {
          counts.set(bid, (counts.get(bid) ?? 0) + 1);
        }
      }
      if (counts.size > 0) {
        let maxCount = 0;
        for (const c of counts.values()) {
          if (c > maxCount) maxCount = c;
        }
        const topCandidates: TargetBookLite[] = [];
        for (const [bid, c] of counts.entries()) {
          if (c === maxCount) {
            const b = targetById.get(bid);
            if (b) topCandidates.push(b);
          }
        }
        matched = pickBestCandidate(topCandidates, ref.durationSec);
        if (matched) method = 'fingerprint';
      }
    }

    // 1b. Ebook SHA-256 match (for ebook-only or renamed books, across all attached ebooks)
    if (!matched) {
      const refShas = new Set<string>();
      if (ref.ebookSha256) refShas.add(ref.ebookSha256.toLowerCase());
      for (const s of ref.ebookSha256s ?? []) {
        if (s) refShas.add(s.toLowerCase());
      }
      if (refShas.size > 0) {
        const candidateMap = new Map<string, TargetBookLite>();
        for (const sha of refShas) {
          for (const b of ebookShaToBooks.get(sha) ?? []) {
            candidateMap.set(b.id, b);
          }
        }
        if (candidateMap.size > 0) {
          matched = pickBestCandidate(Array.from(candidateMap.values()), ref.durationSec);
          if (matched) method = 'fingerprint';
        }
      }
    }

    // 2. Normalized relativePath (exact, then case-insensitive)
    if (!matched && ref.relativePath) {
      const normPath = normalizeRelPath(ref.relativePath);
      const exact = exactPathToBooks.get(normPath);
      if (exact && exact.length > 0) {
        matched = pickBestCandidate(exact, ref.durationSec);
      } else {
        const lower = lowerPathToBooks.get(normPath.toLowerCase());
        if (lower && lower.length > 0) {
          matched = pickBestCandidate(lower, ref.durationSec);
        }
      }
      if (matched) method = 'path';
    }

    // 3. ASIN
    if (!matched) {
      const asin = normalizeAsin(ref.asin);
      if (asin) {
        const candidates = asinToBooks.get(asin);
        if (candidates && candidates.length > 0) {
          matched = pickBestCandidate(candidates, ref.durationSec);
          if (matched) method = 'asin';
        }
      }
    }

    // 4. ISBN
    if (!matched) {
      const isbn = normalizeIsbn(ref.isbn);
      if (isbn) {
        const candidates = isbnToBooks.get(isbn);
        if (candidates && candidates.length > 0) {
          matched = pickBestCandidate(candidates, ref.durationSec);
          if (matched) method = 'isbn';
        }
      }
    }

    // 5. Normalized title + author
    if (!matched) {
      const normTitle = normalizeText(ref.title);
      if (normTitle) {
        const key = `${normTitle}::${normalizeText(ref.author)}`;
        const candidates = titleAuthorToBooks.get(key);
        if (candidates && candidates.length > 0) {
          matched = pickBestCandidate(candidates, ref.durationSec);
          if (matched) method = 'titleAuthor';
        }
      }
    }

    if (matched && method) {
      matchedBooks++;
      matchBreakdown[method]++;
      bookMap.set(sourceBookKey, {
        bookId: matched.id,
        libraryId: matched.libraryId,
        method,
      });

      // Match referenced tracks within this book
      if (ref.tracks) {
        const candidateTracks = tracksByBookId.get(matched.id) ?? [];
        const sourceTrackCount = ref.trackFingerprints.length;
        const canFallbackByTrackIndex =
          sourceTrackCount > 0
            ? sourceTrackCount === candidateTracks.length
            : candidateTracks.length === 1;
        for (const [sourceTrackKey, trackRef] of Object.entries(ref.tracks)) {
          const normTrackPath = normalizeRelPath(trackRef.relativePath).toLowerCase();
          const lowerFilename = trackRef.filename.toLowerCase();
          const matchedTrack =
            candidateTracks.find(
              (t) => trackRef.fingerprint && t.fingerprint === trackRef.fingerprint
            ) ??
            candidateTracks.find(
              (t) => normalizeRelPath(t.relativePath).toLowerCase() === normTrackPath
            ) ??
            candidateTracks.find((t) => t.filename.toLowerCase() === lowerFilename) ??
            (canFallbackByTrackIndex
              ? candidateTracks.find((t) => t.trackIndex === trackRef.trackIndex)
              : undefined);

          if (matchedTrack) {
            trackMap.set(`${sourceBookKey}:${sourceTrackKey}`, matchedTrack.id);
          }
        }
      }
    } else {
      unmatchedBooks++;
      if (unmatchedSamples.length < 50) {
        unmatchedSamples.push({
          title: ref.title,
          author: ref.author ?? null,
          relativePath: ref.relativePath,
        });
      }
    }
  }

  return {
    bookMap,
    trackMap,
    summary: {
      totalSourceBooks: entries.length,
      matchedBooks,
      unmatchedBooks,
      matchBreakdown,
      unmatchedSamples,
    },
  };
}
