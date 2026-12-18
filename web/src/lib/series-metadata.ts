import type { BookSummary } from '../types/api';

export type SeriesBookLike = Pick<
  BookSummary,
  'id' | 'title' | 'isMatched' | 'isOrganized' | 'loudness'
> & {
  sequence?: string | null;
  narrators?: Array<{ id: string; name: string }>;
  genres?: string[];
  publishedYear?: number | null;
  publishedDate?: string | null;
  sizeBytes?: number | null;
  fileMetadataSynced?: boolean | null;
  audioCodec?: string | null;
};

export interface SeriesAudioCodecGroup<T extends SeriesBookLike = SeriesBookLike> {
  codec: string;
  label: string;
  books: T[];
}

export interface SeriesAudioCodecSummary<T extends SeriesBookLike = SeriesBookLike> {
  hasCodecData: boolean;
  allOpus: boolean;
  uniformCodec: string | null;
  groups: SeriesAudioCodecGroup<T>[];
  nonOpusBooks: T[];
}

export interface SeriesBookStatusSummary<T extends SeriesBookLike = SeriesBookLike> {
  totalCount: number;
  unmatchedBooks: T[];
  organizationConfigured: boolean;
  unorganizedBooks: T[];
  unanalyzedLoudnessBooks: T[];
  unsyncedFileMetadataBooks: T[];
  narrators: Array<{ id: string; name: string }>;
  genres: string[];
  publishedRange: string | null;
  totalSizeBytes: number;
  audioCodecSummary: SeriesAudioCodecSummary<T>;
}

const KNOWN_CODEC_LABELS: Record<string, string> = {
  opus: 'Opus',
  aac: 'AAC',
  mp3: 'MP3',
  flac: 'FLAC',
  vorbis: 'Vorbis',
  alac: 'ALAC',
  wma: 'WMA',
  wav: 'WAV',
  pcm: 'PCM',
  unknown: 'Unknown',
};

export function formatAudioCodecLabel(codec: string): string {
  const normalized = codec.trim().toLowerCase();
  if (!normalized) return 'Unknown';
  return KNOWN_CODEC_LABELS[normalized] ?? normalized.toUpperCase();
}

function extractPublishedYear(
  book: Pick<SeriesBookLike, 'publishedYear' | 'publishedDate'>
): number | null {
  if (
    typeof book.publishedYear === 'number' &&
    Number.isFinite(book.publishedYear) &&
    book.publishedYear > 0
  ) {
    return Math.trunc(book.publishedYear);
  }
  if (book.publishedDate) {
    const match = book.publishedDate.match(/^(\d{4})/);
    if (match?.[1]) {
      const parsed = Number.parseInt(match[1], 10);
      if (Number.isFinite(parsed) && parsed > 0) return parsed;
    }
  }
  return null;
}

export function summarizeSeriesBookStatus<T extends SeriesBookLike>(
  books: readonly T[]
): SeriesBookStatusSummary<T> {
  const unmatchedBooks: T[] = [];
  const unorganizedBooks: T[] = [];
  const unanalyzedLoudnessBooks: T[] = [];
  const unsyncedFileMetadataBooks: T[] = [];
  let organizationConfigured = false;

  const narratorMap = new Map<string, { id: string; name: string }>();
  const genreSet = new Set<string>();
  const codecBuckets = new Map<string, T[]>();
  const nonOpusBooks: T[] = [];
  let knownCodecCount = 0;
  let minYear: number | null = null;
  let maxYear: number | null = null;
  let totalSizeBytes = 0;

  for (const book of books) {
    if (!book.isMatched) {
      unmatchedBooks.push(book);
    }
    if (book.isOrganized !== null && book.isOrganized !== undefined) {
      organizationConfigured = true;
      if (book.isOrganized === false) {
        unorganizedBooks.push(book);
      }
    }
    if (!book.loudness) {
      unanalyzedLoudnessBooks.push(book);
    }
    if (book.fileMetadataSynced === false) {
      unsyncedFileMetadataBooks.push(book);
    }
    if (Array.isArray(book.narrators)) {
      for (const narrator of book.narrators) {
        if (narrator.id && !narratorMap.has(narrator.id)) {
          narratorMap.set(narrator.id, { id: narrator.id, name: narrator.name });
        }
      }
    }
    if (Array.isArray(book.genres)) {
      for (const genre of book.genres) {
        const trimmed = genre.trim();
        if (trimmed) genreSet.add(trimmed);
      }
    }
    const year = extractPublishedYear(book);
    if (year !== null) {
      if (minYear === null || year < minYear) minYear = year;
      if (maxYear === null || year > maxYear) maxYear = year;
    }
    if (
      typeof book.sizeBytes === 'number' &&
      Number.isFinite(book.sizeBytes) &&
      book.sizeBytes > 0
    ) {
      totalSizeBytes += book.sizeBytes;
    }
    const normalizedCodec = book.audioCodec?.trim().toLowerCase() || '';
    if (normalizedCodec) {
      knownCodecCount++;
    }
    const bucketKey = normalizedCodec || 'unknown';
    const bucket = codecBuckets.get(bucketKey);
    if (bucket) {
      bucket.push(book);
    } else {
      codecBuckets.set(bucketKey, [book]);
    }
    if (normalizedCodec !== 'opus') {
      nonOpusBooks.push(book);
    }
  }

  const publishedRange =
    minYear === null ? null : minYear === maxYear ? String(minYear) : `${minYear} – ${maxYear}`;

  const genres = Array.from(genreSet).sort((a, b) => a.localeCompare(b));

  const hasCodecData = knownCodecCount > 0;
  const groups: SeriesAudioCodecGroup<T>[] = hasCodecData
    ? Array.from(codecBuckets.entries())
        .map(([codec, groupBooks]) => ({
          codec,
          label: formatAudioCodecLabel(codec),
          books: groupBooks,
        }))
        .sort((a, b) => {
          if (a.codec === 'opus') return -1;
          if (b.codec === 'opus') return 1;
          if (a.codec === 'unknown') return 1;
          if (b.codec === 'unknown') return -1;
          if (b.books.length !== a.books.length) return b.books.length - a.books.length;
          return a.label.localeCompare(b.label);
        })
    : [];
  const uniformGroup =
    hasCodecData && groups.length === 1 && groups[0]!.codec !== 'unknown' ? groups[0]! : null;
  const audioCodecSummary: SeriesAudioCodecSummary<T> = {
    hasCodecData,
    allOpus: uniformGroup?.codec === 'opus',
    uniformCodec: uniformGroup ? uniformGroup.label : null,
    groups,
    nonOpusBooks: hasCodecData ? nonOpusBooks : [],
  };

  return {
    totalCount: books.length,
    unmatchedBooks,
    organizationConfigured,
    unorganizedBooks,
    unanalyzedLoudnessBooks,
    unsyncedFileMetadataBooks,
    narrators: Array.from(narratorMap.values()),
    genres,
    publishedRange,
    totalSizeBytes,
    audioCodecSummary,
  };
}

export function formatSeriesBookRef(book: { title: string; sequence?: string | null }): string {
  const seq = book.sequence?.trim();
  if (!seq) return book.title;
  const normalizedSeq = seq.startsWith('#') ? seq : `#${seq}`;
  return `${normalizedSeq} ${book.title}`;
}
