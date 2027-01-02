import { normalizeForMatch, tokenizeForMatch } from '../path-metadata';
import {
  HARDCOVER_STATUS,
  type HardcoverEdition,
  type HardcoverProgressPayload,
  type HardcoverStatusId,
} from './types';

export function normalizeIdentifier(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const cleaned = raw.replace(/[-\s]/g, '').trim().toUpperCase();
  return cleaned.length > 0 ? cleaned : null;
}

function stripSearchTitleNoise(title: string): string {
  return title
    .replace(/\s*\((?:unabridged|abridged|audiobook|audio edition)[^)]*\)\s*/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function stripTitleNoise(title: string): string {
  return normalizeForMatch(stripSearchTitleNoise(title).replace(/\s*:\s*a novel$/i, ''));
}

function splitLocalAuthors(author: string): string[] {
  return author
    .split(/\s*(?:,|;|&|\band\b)\s*/i)
    .map((part) => part.trim())
    .filter(Boolean);
}

function extractPrimaryAuthorSurname(author: string): string | null {
  const firstAuthor = splitLocalAuthors(author)[0] ?? author.trim();
  const rawParts = firstAuthor.split(/\s+/).filter(Boolean);
  if (rawParts.length < 2) return null;
  const last = rawParts[rawParts.length - 1]!.replace(
    /^[^A-Za-z0-9\u00C0-\u024F]+|[^A-Za-z0-9\u00C0-\u024F]+$/g,
    ''
  );
  return last.length >= 2 ? last : null;
}

/**
 * Normalizes a Hardcover search query so spaced single-letter initials
 * (e.g. "B. V. Larson", "J. R. R. Tolkien") match Hardcover's compact initial format
 * ("B.V. Larson", "J.R.R. Tolkien").
 */
export function normalizeHardcoverSearchQuery(query: string): string {
  return query
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/\b([A-Za-z]\.)\s+(?=[A-Za-z]\.)/g, '$1');
}

/**
 * Builds an ordered, deduplicated list of search queries for strict auto-matching:
 * 1. Cleaned title + normalized author (compact initials, e.g. "Steel World B.V. Larson")
 * 2. Cleaned title + primary author surname (e.g. "Steel World Larson")
 * 3. Cleaned title only (e.g. "Steel World")
 */
export function buildHardcoverAutoMatchQueries(title: string, author?: string | null): string[] {
  const cleanTitle = stripSearchTitleNoise(title);
  if (!cleanTitle) return [];

  const queries: string[] = [];
  const seen = new Set<string>();
  const addQuery = (raw: string) => {
    const normalized = normalizeHardcoverSearchQuery(raw);
    if (!normalized) return;
    const key = normalized.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    queries.push(normalized);
  };

  const trimmedAuthor = author?.trim() ?? '';
  if (trimmedAuthor) {
    addQuery(`${cleanTitle} ${trimmedAuthor}`);
    const surname = extractPrimaryAuthorSurname(trimmedAuthor);
    if (surname) {
      addQuery(`${cleanTitle} ${surname}`);
    }
  }
  addQuery(cleanTitle);

  return queries;
}

function scoreSingleAuthorPair(localAuthor: string, candAuthor: string): number {
  if (!localAuthor || !candAuthor) return 0;
  if (candAuthor === localAuthor) return 1.0;

  const localParts = localAuthor.split(' ').filter(Boolean);
  const candParts = candAuthor.split(' ').filter(Boolean);
  const localLast = localParts[localParts.length - 1] ?? '';
  const candLast = candParts[candParts.length - 1] ?? '';

  if (localLast.length >= 2 && localLast === candLast) {
    if (localParts.length > 1 && candParts.length > 1) {
      const localPrefix = localParts.slice(0, -1).join('');
      const candPrefix = candParts.slice(0, -1).join('');
      if (localPrefix === candPrefix) return 1.0;
      if (localParts[0]![0] === candParts[0]![0]) return 0.92;
    }
    return 0.8;
  }

  return 0;
}

export function isAudioEdition(edition: HardcoverEdition): boolean {
  if (edition.audioSeconds && edition.audioSeconds > 0) return true;
  const fmt = (edition.editionFormat ?? '').toLowerCase();
  return fmt.includes('audio') || fmt.includes('mp3') || fmt.includes('cd');
}

export function isEbookEdition(edition: HardcoverEdition): boolean {
  if (isAudioEdition(edition)) return false;
  const fmt = (edition.editionFormat ?? '').toLowerCase();
  return (
    fmt.includes('ebook') ||
    fmt.includes('e-book') ||
    fmt.includes('kindle') ||
    fmt.includes('epub') ||
    fmt.includes('digital') ||
    fmt.includes('nook') ||
    fmt.includes('kobo')
  );
}

/**
 * Selects the best edition for an audiobook (or ebook when `preferEbookEdition` is true):
 * - Audiobook mode: exact ASIN/ISBN → closest audio duration → any audio → print fallback.
 * - Ebook mode: exact ASIN → exact ISBN → ebook/Kindle edition → non-audio with pages → fallback.
 */
export function pickBestEdition(
  editions: HardcoverEdition[],
  opts?: {
    localDurationSec?: number | null;
    asin?: string | null;
    isbn?: string | null;
    preferEbookEdition?: boolean;
  }
): HardcoverEdition | null {
  if (editions.length === 0) return null;

  const targetAsin = normalizeIdentifier(opts?.asin);
  const targetIsbn = normalizeIdentifier(opts?.isbn);
  const matchesIsbn = (ed: HardcoverEdition): boolean =>
    Boolean(
      targetIsbn &&
      (normalizeIdentifier(ed.isbn13) === targetIsbn ||
        normalizeIdentifier(ed.isbn10) === targetIsbn)
    );

  if (opts?.preferEbookEdition) {
    if (targetAsin) {
      const asinMatches = editions.filter((ed) => normalizeIdentifier(ed.asin) === targetAsin);
      if (asinMatches.length > 0) {
        return (
          asinMatches.find(isEbookEdition) ??
          asinMatches.find((ed) => !isAudioEdition(ed)) ??
          asinMatches[0]!
        );
      }
    }
    if (targetIsbn) {
      const ebookIsbn = editions.find((ed) => isEbookEdition(ed) && matchesIsbn(ed));
      if (ebookIsbn) return ebookIsbn;
      const nonAudioIsbn = editions.find((ed) => !isAudioEdition(ed) && matchesIsbn(ed));
      if (nonAudioIsbn) return nonAudioIsbn;
      const anyIsbn = editions.find(matchesIsbn);
      if (anyIsbn) return anyIsbn;
    }
    const ebookEditions = editions.filter(isEbookEdition);
    if (ebookEditions.length > 0) {
      const ebookWithPublisherAndPages = ebookEditions.find(
        (ed) => Boolean(ed.publisher?.trim()) && typeof ed.pages === 'number' && ed.pages > 0
      );
      if (ebookWithPublisherAndPages) return ebookWithPublisherAndPages;
      const ebookWithPublisher = ebookEditions.find((ed) => Boolean(ed.publisher?.trim()));
      if (ebookWithPublisher) return ebookWithPublisher;
      const ebookWithPages = ebookEditions.find(
        (ed) => typeof ed.pages === 'number' && ed.pages > 0
      );
      if (ebookWithPages) return ebookWithPages;
      return ebookEditions[0]!;
    }
    const nonAudio = editions.filter((ed) => !isAudioEdition(ed));
    const nonAudioWithPages = nonAudio.find((ed) => typeof ed.pages === 'number' && ed.pages > 0);
    if (nonAudioWithPages) return nonAudioWithPages;
    if (nonAudio.length > 0) return nonAudio[0]!;
    return editions[0]!;
  }

  // 1. Exact ASIN match (preferring audio format if multiple)
  if (targetAsin) {
    const asinMatches = editions.filter((ed) => normalizeIdentifier(ed.asin) === targetAsin);
    if (asinMatches.length > 0) {
      return asinMatches.find(isAudioEdition) ?? asinMatches[0]!;
    }
  }

  // 2. Audio edition matching exact ISBN
  if (targetIsbn) {
    const audioIsbnMatch = editions.find((ed) => isAudioEdition(ed) && matchesIsbn(ed));
    if (audioIsbnMatch) return audioIsbnMatch;
  }

  // 3. Closest audio edition by audioSeconds (or any audio edition)
  const audioWithDuration = editions.filter(
    (ed) => typeof ed.audioSeconds === 'number' && ed.audioSeconds > 0
  );
  if (audioWithDuration.length > 0) {
    const localSec = opts?.localDurationSec ?? 0;
    if (localSec > 0) {
      return [...audioWithDuration].sort(
        (a, b) =>
          Math.abs((a.audioSeconds ?? 0) - localSec) - Math.abs((b.audioSeconds ?? 0) - localSec)
      )[0]!;
    }
    return audioWithDuration[0]!;
  }

  const anyAudio = editions.find(isAudioEdition);
  if (anyAudio) return anyAudio;

  // 4. Exact ISBN match (print/ebook)
  if (targetIsbn) {
    const printIsbnMatch = editions.find(matchesIsbn);
    if (printIsbnMatch) return printIsbnMatch;
  }

  // 5. Fallback order
  const withPages = editions.find((ed) => typeof ed.pages === 'number' && ed.pages > 0);
  return withPages ?? editions[0]!;
}

/**
 * Scores a Hardcover candidate against a local book for strict Title + Author auto-matching.
 * Returns a score in [0, 1] or 0 if it does not meet strict matching criteria.
 */
export function scoreBookMatch(
  local: { title: string; author?: string | null },
  candidate: { title: string; authors: string[] }
): number {
  const localTitle = stripTitleNoise(local.title);
  const candTitle = stripTitleNoise(candidate.title);
  if (!localTitle || !candTitle) return 0;

  let titleScore = 0;
  if (localTitle === candTitle) {
    titleScore = 1.0;
  } else if (
    (localTitle.length >= 4 && candTitle.startsWith(`${localTitle} `)) ||
    (candTitle.length >= 4 && localTitle.startsWith(`${candTitle} `))
  ) {
    // Handles subtitle differences like "Dune" vs "Dune: Book One"
    titleScore = 0.85;
  } else {
    const localTokens = tokenizeForMatch(localTitle, 2);
    const candTokens = tokenizeForMatch(candTitle, 2);
    if (localTokens.size === 0 || candTokens.size === 0) return 0;
    let overlap = 0;
    for (const t of localTokens) {
      if (candTokens.has(t)) overlap++;
    }
    const jaccard = overlap / (localTokens.size + candTokens.size - overlap);
    if (jaccard < 0.75) return 0;
    titleScore = jaccard * 0.9;
  }

  // Author check: if local book has an author, require strong author overlap
  const localAuthor = normalizeForMatch(local.author);
  if (localAuthor) {
    if (candidate.authors.length === 0) return 0;
    const localAuthorVariants = Array.from(
      new Set([
        localAuthor,
        ...splitLocalAuthors(local.author ?? '')
          .map((a) => normalizeForMatch(a))
          .filter(Boolean),
      ])
    );
    let bestAuthorScore = 0;
    for (const rawCandAuthor of candidate.authors) {
      const candAuthor = normalizeForMatch(rawCandAuthor);
      if (!candAuthor) continue;
      for (const localVariant of localAuthorVariants) {
        bestAuthorScore = Math.max(
          bestAuthorScore,
          scoreSingleAuthorPair(localVariant, candAuthor)
        );
        if (bestAuthorScore >= 1.0) break;
      }
      if (bestAuthorScore >= 1.0) break;
    }
    if (bestAuthorScore < 0.8) return 0;
    return titleScore * 0.6 + bestAuthorScore * 0.4;
  }

  // Without a local author, only accept exact normalized title matches
  return titleScore >= 1.0 ? 0.85 : 0;
}

/**
 * Computes the Hardcover status + progress fields for a local progress snapshot.
 */
export function computeHardcoverProgressPayload(input: {
  overallPositionSec: number;
  durationSec: number;
  isFinished: boolean;
  finishedAt?: string | null;
  editionAudioSeconds?: number | null;
  editionPages?: number | null;
}): HardcoverProgressPayload {
  const safeDuration = Math.max(0, input.durationSec || 0);
  const clampedPos = Math.max(
    0,
    safeDuration > 0 ? Math.min(input.overallPositionSec, safeDuration) : input.overallPositionSec
  );
  const ratio = input.isFinished
    ? 1
    : safeDuration > 0
      ? Math.max(0, Math.min(1, clampedPos / safeDuration))
      : 0;

  const statusId: HardcoverStatusId = input.isFinished
    ? HARDCOVER_STATUS.READ
    : HARDCOVER_STATUS.CURRENTLY_READING;

  const finishedDate = input.isFinished
    ? input.finishedAt
      ? input.finishedAt.slice(0, 10)
      : new Date().toISOString().slice(0, 10)
    : null;

  if (input.editionAudioSeconds && input.editionAudioSeconds > 0) {
    const scaledSeconds = input.isFinished
      ? input.editionAudioSeconds
      : Math.min(
          input.editionAudioSeconds,
          Math.max(0, Math.round(safeDuration > 0 ? ratio * input.editionAudioSeconds : clampedPos))
        );
    return {
      statusId,
      progressSeconds: scaledSeconds,
      finishedAt: finishedDate,
    };
  }

  if (input.editionPages && input.editionPages > 0) {
    const pages = input.isFinished
      ? input.editionPages
      : Math.min(input.editionPages, Math.max(0, Math.round(ratio * input.editionPages)));
    return {
      statusId,
      progressPages: pages,
      finishedAt: finishedDate,
    };
  }

  return {
    statusId,
    progressSeconds: Math.max(0, Math.round(clampedPos)),
    finishedAt: finishedDate,
  };
}
