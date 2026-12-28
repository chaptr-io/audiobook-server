import { basename, extname } from 'node:path';
import { areSequentialBookPartFiles } from '../services/scanner/walk-and-group';

export type MultiBookFolderAnomalyKind = 'duplicate_encodes' | 'multiple_books';

export interface InboxFolderAnomaly {
  kind: MultiBookFolderAnomalyKind;
  message: string;
  trackCount: number;
}

export interface MultiBookTrackInput {
  filename: string;
  durationSec: number;
  title?: string | null;
  album?: string | null;
  chapters?: ReadonlyArray<{ title?: string | null }> | null;
}

const MIN_LONG_TRACK_SEC = 10_800; // 3 hours
const MIN_LONG_M4B_SEC = 5_400; // 90 minutes
const MAX_INSPECTED_TRACKS = 15;

const GENERIC_RESTART_CHAPTER_RE =
  /^(?:opening\s+credits|prologue|chapter\s*0*1\b|ch\.?\s*0*1\b|1\.\s|intro(?:duction)?(?:\s+credits)?|book\s*\d)/i;

const PART_OR_DISC_LABEL_RE =
  /(?:\b(?:part|pt\.?|disc|disk|cd|file|track|side)\s*0*\d+|\[\s*\d+\s*[-/]\s*\d+\s*\]|\bp0*\d+\b|\b[a-z]{3,}\d{4,}\b|\b\d{2}\s*$)/i;

const TRAILING_DISC_OR_PART_SUFFIX_RE =
  /(?:[\s\-–_,.:]+|\s*[([]\s*)(?:(?:disc|disk|cd|part|pt\.?|side)\s*[-–_.:#]?\s*\d+(?:\s*(?:of|\/)\s*\d+)?|\d+\s*(?:of|\/)\s*\d+)\s*[)\]]?\s*$/i;

function normalizeAlbumForComparison(raw: string): string {
  return raw
    .trim()
    .replace(TRAILING_DISC_OR_PART_SUFFIX_RE, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function isLongBookTrack(track: MultiBookTrackInput): boolean {
  if (track.durationSec >= MIN_LONG_TRACK_SEC) return true;
  return extname(track.filename).toLowerCase() === '.m4b' && track.durationSec >= MIN_LONG_M4B_SEC;
}

function getFirstChapterTitle(track: MultiBookTrackInput): string | null {
  const first = track.chapters?.[0]?.title?.trim();
  return first ? first : null;
}

/**
 * Local-only detector for staged folders that appear to contain either:
 * - duplicate encodes of the same audiobook (matching duration & chapter structure), or
 * - multiple distinct audiobooks collapsed into a single folder (restarting chapters or
 *   distinct non-part embedded titles).
 *
 * Intentionally conservative so legitimate multi-part single books (GraphicAudio parts,
 * multi-MP3 books, Pt. 1 / Pt. 2 splits) are not flagged.
 */
export function detectMultiBookFolderAnomaly(
  tracks: ReadonlyArray<MultiBookTrackInput>
): InboxFolderAnomaly | null {
  if (tracks.length < 2 || tracks.length > MAX_INSPECTED_TRACKS) {
    return null;
  }

  const longTracks = tracks.filter(isLongBookTrack);
  if (longTracks.length < 2) {
    // Shorter works (e.g. short stories, novellas, podcast episodes) in one folder:
    // flag when tracks carry distinct non-part embedded album tags and filenames are
    // not sequential parts of a single book.
    if (areSequentialBookPartFiles(tracks.map((t) => t.filename))) {
      return null;
    }
    const normalizedAlbums = tracks
      .map((t) => (t.album ? normalizeAlbumForComparison(t.album) : ''))
      .filter((a) => a.length > 0 && !PART_OR_DISC_LABEL_RE.test(a));
    if (new Set(normalizedAlbums).size >= 2) {
      return {
        kind: 'multiple_books',
        trackCount: tracks.length,
        message: `Looks like ${tracks.length} separate books in one folder — split before importing so each gets its own folder and match.`,
      };
    }
    return null;
  }

  // 1. Check for duplicate encodes of the same book (pairwise duration + chapter match)
  let duplicatePairFound = false;
  for (let i = 0; i < longTracks.length && !duplicatePairFound; i++) {
    for (let j = i + 1; j < longTracks.length; j++) {
      const a = longTracks[i]!;
      const b = longTracks[j]!;
      const maxDur = Math.max(a.durationSec, b.durationSec);
      if (maxDur <= 0) continue;
      const pctDiff = Math.abs(a.durationSec - b.durationSec) / maxDur;
      if (pctDiff > 0.03) continue;

      const chA = a.chapters ?? [];
      const chB = b.chapters ?? [];
      const firstA = getFirstChapterTitle(a);
      const firstB = getFirstChapterTitle(b);
      const sameNonGenericFirstChapter =
        Boolean(firstA && firstB) &&
        firstA!.toLowerCase() === firstB!.toLowerCase() &&
        !GENERIC_RESTART_CHAPTER_RE.test(firstA!);
      const sameChapterCount = chA.length >= 3 && chA.length === chB.length;
      const nearExactLongDuration = pctDiff <= 0.005 && a.durationSec >= MIN_LONG_TRACK_SEC;

      // Guard against two different books in the same series that happen to have similar
      // lengths (e.g. Starship Bandits #1 & #2): if their embedded titles are clearly
      // distinct non-part book titles, treat them as multiple_books rather than duplicates.
      const titleA = a.title?.trim().toLowerCase() ?? '';
      const titleB = b.title?.trim().toLowerCase() ?? '';
      const distinctBookTitles =
        Boolean(titleA && titleB) &&
        titleA !== titleB &&
        !(PART_OR_DISC_LABEL_RE.test(titleA) && PART_OR_DISC_LABEL_RE.test(titleB));

      if (
        !distinctBookTitles &&
        (sameNonGenericFirstChapter || sameChapterCount || nearExactLongDuration)
      ) {
        duplicatePairFound = true;
        break;
      }
    }
  }

  if (duplicatePairFound) {
    return {
      kind: 'duplicate_encodes',
      trackCount: tracks.length,
      message: `Looks like duplicate encodes of the same book in one folder (${tracks.length} files with matching length and chapters) — split to review or remove the extra copy.`,
    };
  }

  // 2. Check for multiple distinct books collapsed into one folder
  const normalizedTitles = longTracks
    .map((t) => (t.title?.trim() || basename(t.filename, extname(t.filename))).toLowerCase())
    .filter(Boolean);
  const distinctTitles = new Set(normalizedTitles);

  const allLookLikePartLabels =
    distinctTitles.size > 0 &&
    Array.from(distinctTitles).every((title) => PART_OR_DISC_LABEL_RE.test(title));

  // If every track's title clearly looks like a part/disc label (e.g. GraphicAudio
  // MISTBORN0301/02/03, "Part 1"/"Part 2", "[1-3]"), treat as a legitimate multi-part book.
  if (allLookLikePartLabels) {
    return null;
  }

  const chapterRestartCount = longTracks.filter((t) => {
    const first = getFirstChapterTitle(t);
    return first !== null && GENERIC_RESTART_CHAPTER_RE.test(first);
  }).length;

  const hasDistinctBookTitles = distinctTitles.size >= 2;
  const hasMultipleRestarts = chapterRestartCount >= 2;

  if (hasDistinctBookTitles || hasMultipleRestarts) {
    return {
      kind: 'multiple_books',
      trackCount: tracks.length,
      message: `Looks like ${tracks.length} separate books in one folder — split before importing so each gets its own folder and match.`,
    };
  }

  return null;
}
