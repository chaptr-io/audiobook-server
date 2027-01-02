import { naturalCompare } from '../../lib/natural-sort';

export interface SeriesEntryInput {
  name: string;
  sequence: string | null;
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
