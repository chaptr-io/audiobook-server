import { describe, expect, it } from 'bun:test';
import {
  formatAudioCodecLabel,
  formatSeriesBookRef,
  type SeriesBookLike,
  summarizeSeriesBookStatus,
} from '../src/lib/series-metadata';

function makeBook(overrides: Partial<SeriesBookLike> = {}): SeriesBookLike {
  return {
    id: 'book-1',
    title: 'Book One',
    sequence: '1',
    isMatched: true,
    isOrganized: true,
    fileMetadataSynced: true,
    narrators: [{ id: 'n1', name: 'Michael Kramer' }],
    genres: ['Fantasy'],
    publishedYear: 2010,
    publishedDate: '2010-08-31',
    sizeBytes: 500_000_000,
    loudness: {
      integratedLufs: -18.2,
      truePeakDb: -1.1,
      lra: 6.4,
      analyzedAt: '2026-12-01T00:00:00.000Z',
    },
    ...overrides,
  };
}

describe('summarizeSeriesBookStatus', () => {
  it('reports all satisfied when every book is matched, organized, loudness-analyzed, and synced', () => {
    const books = [
      makeBook({ id: 'b1', title: 'Book One', sequence: '1' }),
      makeBook({ id: 'b2', title: 'Book Two', sequence: '2' }),
    ];
    const summary = summarizeSeriesBookStatus(books);
    expect(summary.totalCount).toBe(2);
    expect(summary.unmatchedBooks).toEqual([]);
    expect(summary.organizationConfigured).toBe(true);
    expect(summary.unorganizedBooks).toEqual([]);
    expect(summary.unanalyzedLoudnessBooks).toEqual([]);
    expect(summary.unsyncedFileMetadataBooks).toEqual([]);
    expect(summary.totalSizeBytes).toBe(1_000_000_000);
    expect(summary.publishedRange).toBe('2010');
  });

  it('collects unmatched, unorganized, unanalyzed loudness, and unsynced file metadata books independently', () => {
    const b1 = makeBook({ id: 'b1', title: 'Book One', isMatched: false });
    const b2 = makeBook({ id: 'b2', title: 'Book Two', isOrganized: false });
    const b3 = makeBook({ id: 'b3', title: 'Book Three', loudness: null });
    const b4 = makeBook({ id: 'b4', title: 'Book Four', fileMetadataSynced: false });
    const summary = summarizeSeriesBookStatus([b1, b2, b3, b4]);

    expect(summary.unmatchedBooks.map((b) => b.id)).toEqual(['b1']);
    expect(summary.organizationConfigured).toBe(true);
    expect(summary.unorganizedBooks.map((b) => b.id)).toEqual(['b2']);
    expect(summary.unanalyzedLoudnessBooks.map((b) => b.id)).toEqual(['b3']);
    expect(summary.unsyncedFileMetadataBooks.map((b) => b.id)).toEqual(['b4']);
  });

  it('deduplicates narrators, sorts genres, and computes published year range with date fallback', () => {
    const books = [
      makeBook({
        id: 'b1',
        narrators: [
          { id: 'n1', name: 'Michael Kramer' },
          { id: 'n2', name: 'Kate Reading' },
        ],
        genres: ['Sci-Fi', 'Fantasy'],
        publishedYear: null,
        publishedDate: '2014-03-04',
      }),
      makeBook({
        id: 'b2',
        narrators: [{ id: 'n1', name: 'Michael Kramer' }],
        genres: ['Fantasy', 'Adventure'],
        publishedYear: 2024,
        publishedDate: null,
      }),
    ];
    const summary = summarizeSeriesBookStatus(books);
    expect(summary.narrators).toEqual([
      { id: 'n1', name: 'Michael Kramer' },
      { id: 'n2', name: 'Kate Reading' },
    ]);
    expect(summary.genres).toEqual(['Adventure', 'Fantasy', 'Sci-Fi']);
    expect(summary.publishedRange).toBe('2014 – 2024');
  });

  it('marks organizationConfigured as false when all books have isOrganized = null', () => {
    const books = [
      makeBook({ id: 'b1', isOrganized: null }),
      makeBook({ id: 'b2', isOrganized: null }),
    ];
    const summary = summarizeSeriesBookStatus(books);
    expect(summary.organizationConfigured).toBe(false);
    expect(summary.unorganizedBooks).toEqual([]);
  });

  it('summarizes audio codecs for all-Opus, all-AAC, mixed, and missing codec series', () => {
    const allOpus = summarizeSeriesBookStatus([
      makeBook({ id: 'b1', audioCodec: 'opus' }),
      makeBook({ id: 'b2', audioCodec: ' OPUS ' }),
    ]);
    expect(allOpus.audioCodecSummary.hasCodecData).toBe(true);
    expect(allOpus.audioCodecSummary.allOpus).toBe(true);
    expect(allOpus.audioCodecSummary.uniformCodec).toBe('Opus');
    expect(allOpus.audioCodecSummary.groups.map((g) => `${g.books.length} ${g.label}`)).toEqual([
      '2 Opus',
    ]);
    expect(allOpus.audioCodecSummary.nonOpusBooks).toEqual([]);

    const allAac = summarizeSeriesBookStatus([
      makeBook({ id: 'b1', audioCodec: 'aac' }),
      makeBook({ id: 'b2', audioCodec: 'aac' }),
    ]);
    expect(allAac.audioCodecSummary.hasCodecData).toBe(true);
    expect(allAac.audioCodecSummary.allOpus).toBe(false);
    expect(allAac.audioCodecSummary.uniformCodec).toBe('AAC');
    expect(allAac.audioCodecSummary.nonOpusBooks.map((b) => b.id)).toEqual(['b1', 'b2']);

    const mixed = summarizeSeriesBookStatus([
      makeBook({ id: 'b1', sequence: '1', audioCodec: 'opus' }),
      makeBook({ id: 'b2', sequence: '2', audioCodec: 'aac' }),
      makeBook({ id: 'b3', sequence: '3', audioCodec: 'mp3' }),
      makeBook({ id: 'b4', sequence: '4', audioCodec: 'aac' }),
      makeBook({ id: 'b5', sequence: '5', audioCodec: null }),
    ]);
    expect(mixed.audioCodecSummary.hasCodecData).toBe(true);
    expect(mixed.audioCodecSummary.allOpus).toBe(false);
    expect(mixed.audioCodecSummary.uniformCodec).toBeNull();
    expect(mixed.audioCodecSummary.groups.map((g) => `${g.books.length} ${g.label}`)).toEqual([
      '1 Opus',
      '2 AAC',
      '1 MP3',
      '1 Unknown',
    ]);
    expect(mixed.audioCodecSummary.nonOpusBooks.map((b) => b.id)).toEqual(['b2', 'b3', 'b4', 'b5']);

    const missing = summarizeSeriesBookStatus([
      makeBook({ id: 'b1', audioCodec: null }),
      makeBook({ id: 'b2' }),
    ]);
    expect(missing.audioCodecSummary.hasCodecData).toBe(false);
    expect(missing.audioCodecSummary.allOpus).toBe(false);
    expect(missing.audioCodecSummary.uniformCodec).toBeNull();
    expect(missing.audioCodecSummary.groups).toEqual([]);
    expect(missing.audioCodecSummary.nonOpusBooks).toEqual([]);
  });
});

describe('formatAudioCodecLabel', () => {
  it('formats common audio codecs consistently', () => {
    expect(formatAudioCodecLabel('opus')).toBe('Opus');
    expect(formatAudioCodecLabel('aac')).toBe('AAC');
    expect(formatAudioCodecLabel('mp3')).toBe('MP3');
    expect(formatAudioCodecLabel('flac')).toBe('FLAC');
    expect(formatAudioCodecLabel('vorbis')).toBe('Vorbis');
    expect(formatAudioCodecLabel('ac3')).toBe('AC3');
    expect(formatAudioCodecLabel('   ')).toBe('Unknown');
  });
});

describe('formatSeriesBookRef', () => {
  it('prefixes sequence with # when present', () => {
    expect(formatSeriesBookRef({ title: 'Dune', sequence: '1' })).toBe('#1 Dune');
    expect(formatSeriesBookRef({ title: 'Dune Messiah', sequence: '#2' })).toBe('#2 Dune Messiah');
  });

  it('returns title alone when sequence is missing or blank', () => {
    expect(formatSeriesBookRef({ title: 'Standalone', sequence: null })).toBe('Standalone');
    expect(formatSeriesBookRef({ title: 'Standalone', sequence: '   ' })).toBe('Standalone');
  });
});
