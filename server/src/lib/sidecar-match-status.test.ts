import { afterEach, describe, expect, test } from 'bun:test';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Book } from '../db/schema';
import { resolveBookMetadata } from '../services/scanner/metadata-resolver';
import type { BookGroup } from '../services/scanner/walk-and-group';
import { formatMatchSourceLabel, isBookMatched, normalizeMatchSourceUrl } from './match-status';
import {
  readSidecarMetadata,
  writeSidecarChaptersAsync,
  writeSidecarLoudnessAsync,
  writeSidecarMetadata,
} from './sidecar';

describe('sidecar match status & formatting', () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) rmSync(dir, { recursive: true, force: true });
    }
  });

  function makeTempDir(): string {
    const dir = mkdtempSync(join(tmpdir(), 'sidecar-match-test-'));
    tempDirs.push(dir);
    return dir;
  }

  test('writes and reads matchedSource, matchedMethod, and matchedAt while preserving chapters', () => {
    const dir = makeTempDir();
    const sidecarPath = join(dir, 'metadata.json');

    writeFileSync(
      sidecarPath,
      JSON.stringify({
        title: 'Old Title',
        chapters: [{ title: 'Prologue', startSec: 0, endSec: 120 }],
      }),
      'utf8'
    );

    const ok = writeSidecarMetadata(sidecarPath, {
      title: 'Dune',
      subtitle: null,
      author: 'Frank Herbert',
      narrator: 'Scott Brick',
      series: 'Dune',
      seriesIndex: '1',
      publisher: 'Macmillan Audio',
      description: 'A sci-fi classic.',
      publishedYear: 1965,
      publishedDate: '1965-08-01',
      genres: ['Science Fiction'],
      tags: [],
      language: 'English',
      asin: 'B000R34YKC',
      isbn: null,
      explicit: false,
      abridged: false,
      matchedSource: 'audible',
      matchedMethod: 'manual',
      matchedAt: '2026-12-01T12:00:00.000Z',
    });

    expect(ok).toBe(true);
    const parsed = readSidecarMetadata(sidecarPath);
    expect(parsed).not.toBeNull();
    expect(parsed?.matchedSource).toBe('audible');
    expect(parsed?.matchedMethod).toBe('manual');
    expect(parsed?.matchedAt).toBe('2026-12-01T12:00:00.000Z');
    expect(parsed?.chapters).toEqual([{ title: 'Prologue', startSec: 0, endSec: 120 }]);
  });

  test('reads snake_case match status aliases from hand-edited metadata.json', () => {
    const dir = makeTempDir();
    const sidecarPath = join(dir, 'metadata.json');

    writeFileSync(
      sidecarPath,
      JSON.stringify({
        title: 'Project Hail Mary',
        matched_source: 'Google_Books',
        matched_method: 'quick',
        matched_at: '2026-05-10T08:30:00Z',
      }),
      'utf8'
    );

    const parsed = readSidecarMetadata(sidecarPath);
    expect(parsed?.matchedSource).toBe('google_books');
    expect(parsed?.matchedMethod).toBe('quick');
    expect(parsed?.matchedAt).toBe('2026-05-10T08:30:00.000Z');
  });

  test('clears match fields from metadata.json when explicitly set to null', () => {
    const dir = makeTempDir();
    const sidecarPath = join(dir, 'metadata.json');

    writeFileSync(
      sidecarPath,
      JSON.stringify({
        title: 'Dune',
        matchedSource: 'audible',
        matchedMethod: 'quick',
        matchedAt: '2026-12-01T12:00:00.000Z',
      }),
      'utf8'
    );

    writeSidecarMetadata(sidecarPath, {
      title: 'Dune',
      subtitle: null,
      author: 'Frank Herbert',
      narrator: null,
      series: null,
      seriesIndex: null,
      publisher: null,
      description: null,
      publishedYear: null,
      publishedDate: null,
      genres: [],
      tags: [],
      language: null,
      asin: null,
      isbn: null,
      explicit: false,
      abridged: false,
      matchedSource: null,
      matchedMethod: null,
      matchedAt: null,
    });

    const raw = JSON.parse(readFileSync(sidecarPath, 'utf8')) as Record<string, unknown>;
    expect(raw['matchedSource']).toBeUndefined();
    expect(raw['matchedMethod']).toBeUndefined();
    expect(raw['matchedAt']).toBeUndefined();
  });

  test('formats known provider and region-scoped match source labels cleanly', () => {
    expect(formatMatchSourceLabel('audible')).toBe('Audible');
    expect(formatMatchSourceLabel('audible:us')).toBe('Audible (US)');
    expect(formatMatchSourceLabel('audible:uk')).toBe('Audible (UK)');
    expect(formatMatchSourceLabel('itunes')).toBe('iTunes');
    expect(formatMatchSourceLabel('google_books')).toBe('Google Books');
    expect(formatMatchSourceLabel('open_library')).toBe('Open Library');
    expect(formatMatchSourceLabel('custom_source')).toBe('Custom Source');
    expect(formatMatchSourceLabel(null)).toBe('Unknown source');
  });

  test('isBookMatched returns true when only matchedSource is present', () => {
    expect(isBookMatched({ matchedSource: 'audible', matchedAt: null })).toBe(true);
    expect(isBookMatched({ matchedSource: null, matchedAt: '2026-01-01T00:00:00.000Z' })).toBe(
      true
    );
    expect(isBookMatched({ matchedSource: null, matchedAt: null })).toBe(false);
  });

  test('resolveBookMetadata adopts match status from sidecar and preserves DB status when omitted', () => {
    const group: BookGroup = {
      folderId: 'folder-1',
      folderFullPath: '/audiobooks',
      bookRelPath: 'Frank Herbert/Dune',
      isSingleFile: false,
      files: [],
      coverSearchDirs: [],
      imagesByDir: new Map(),
      cueFilesByDir: new Map(),
    };

    const existingBook = {
      id: 'book-1',
      libraryId: 'lib-1',
      folderId: 'folder-1',
      relativePath: 'Frank Herbert/Dune',
      title: 'Dune',
      subtitle: null,
      author: 'Frank Herbert',
      narrator: null,
      series: null,
      seriesIndex: null,
      publisher: null,
      description: null,
      publishedYear: null,
      publishedDate: null,
      genresJson: '[]',
      tagsJson: '[]',
      language: null,
      asin: null,
      isbn: null,
      explicit: false,
      abridged: false,
      durationSec: 1000,
      isSingleFile: false,
      coverPath: null,
      coverMime: null,
      coverHash: null,
      fileMetadataJson: null,
      scanCacheJson: null,
      matchedSource: 'audible',
      matchedMethod: 'quick',
      matchedAt: '2026-01-01T00:00:00.000Z',
      organizedAt: null,
      loudnessI: null,
      loudnessTp: null,
      loudnessLra: null,
      loudnessAnalyzedAt: null,
      missingAt: null,
      trashedAt: null,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    } as Book;

    // Sidecar with matchedSource only (no matchedAt) updates DB
    const fromSidecar = resolveBookMetadata({
      group,
      probes: [],
      sidecar: { title: 'Dune', matchedSource: 'itunes' },
      targetBook: existingBook,
      existingRel: undefined,
      isNewBook: false,
      usePathFallback: true,
    });
    expect(fromSidecar.finalMatchedSource).toBe('itunes');
    expect(fromSidecar.finalMatchedMethod).toBeNull();
    expect(fromSidecar.finalMatchedAt).toBeNull();

    // Sidecar omitting match fields preserves existing DB match status
    const preserved = resolveBookMetadata({
      group,
      probes: [],
      sidecar: { title: 'Dune (Edited)' },
      targetBook: existingBook,
      existingRel: undefined,
      isNewBook: false,
      usePathFallback: true,
    });
    expect(preserved.finalMatchedSource).toBe('audible');
    expect(preserved.finalMatchedMethod).toBe('quick');
    expect(preserved.finalMatchedAt).toBe('2026-01-01T00:00:00.000Z');
  });

  test('writes, preserves, and reads loudness data in metadata.json', async () => {
    const dir = makeTempDir();
    const sidecarPath = join(dir, 'metadata.json');

    writeFileSync(
      sidecarPath,
      JSON.stringify({
        title: 'Dune',
        matchedSource: 'audible',
      }),
      'utf8'
    );

    const ok = await writeSidecarLoudnessAsync(sidecarPath, {
      integratedLufs: -18.426,
      truePeakDb: -1.194,
      lra: 6.512,
      analyzedAt: '2026-12-07T10:00:00.000Z',
    });
    expect(ok).toBe(true);

    const parsed = readSidecarMetadata(sidecarPath);
    expect(parsed?.title).toBe('Dune');
    expect(parsed?.matchedSource).toBe('audible');
    expect(parsed?.loudness).toEqual({
      integratedLufs: -18.43,
      truePeakDb: -1.19,
      lra: 6.51,
      analyzedAt: '2026-12-07T10:00:00.000Z',
    });

    // Updating metadata without passing loudness preserves existing loudness
    writeSidecarMetadata(sidecarPath, {
      title: 'Dune (Updated)',
      subtitle: null,
      author: 'Frank Herbert',
      narrator: null,
      series: null,
      seriesIndex: null,
      publisher: null,
      description: null,
      publishedYear: null,
      publishedDate: null,
      genres: [],
      tags: [],
      language: null,
      asin: null,
      isbn: null,
      explicit: false,
      abridged: false,
    });

    const afterMetaWrite = readSidecarMetadata(sidecarPath);
    expect(afterMetaWrite?.title).toBe('Dune (Updated)');
    expect(afterMetaWrite?.loudness).toEqual({
      integratedLufs: -18.43,
      truePeakDb: -1.19,
      lra: 6.51,
      analyzedAt: '2026-12-07T10:00:00.000Z',
    });
  });

  test('resolveBookMetadata adopts loudness from sidecar and preserves DB loudness when omitted', () => {
    const group: BookGroup = {
      folderId: 'folder-1',
      folderFullPath: '/audiobooks',
      bookRelPath: 'Frank Herbert/Dune',
      isSingleFile: false,
      files: [],
      coverSearchDirs: [],
      imagesByDir: new Map(),
      cueFilesByDir: new Map(),
    };

    const existingBook = {
      id: 'book-1',
      libraryId: 'lib-1',
      folderId: 'folder-1',
      relativePath: 'Frank Herbert/Dune',
      title: 'Dune',
      subtitle: null,
      author: 'Frank Herbert',
      narrator: null,
      series: null,
      seriesIndex: null,
      publisher: null,
      description: null,
      publishedYear: null,
      publishedDate: null,
      genresJson: '[]',
      tagsJson: '[]',
      language: null,
      asin: null,
      isbn: null,
      explicit: false,
      abridged: false,
      durationSec: 1000,
      isSingleFile: false,
      coverPath: null,
      coverMime: null,
      coverHash: null,
      fileMetadataJson: null,
      scanCacheJson: null,
      matchedSource: null,
      matchedMethod: null,
      matchedAt: null,
      organizedAt: null,
      loudnessI: -19.2,
      loudnessTp: -1.5,
      loudnessLra: 5.4,
      loudnessAnalyzedAt: '2026-06-01T00:00:00.000Z',
      missingAt: null,
      trashedAt: null,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    } as Book;

    const fromSidecar = resolveBookMetadata({
      group,
      probes: [],
      sidecar: {
        title: 'Dune',
        loudness: {
          integratedLufs: -17.8,
          truePeakDb: -0.9,
          lra: 7.1,
          analyzedAt: '2026-12-07T00:00:00.000Z',
        },
      },
      targetBook: existingBook,
      existingRel: undefined,
      isNewBook: false,
      usePathFallback: true,
    });
    expect(fromSidecar.finalLoudnessI).toBe(-17.8);
    expect(fromSidecar.finalLoudnessTp).toBe(-0.9);
    expect(fromSidecar.finalLoudnessLra).toBe(7.1);
    expect(fromSidecar.finalLoudnessAnalyzedAt).toBe('2026-12-07T00:00:00.000Z');

    const preserved = resolveBookMetadata({
      group,
      probes: [],
      sidecar: { title: 'Dune' },
      targetBook: existingBook,
      existingRel: undefined,
      isNewBook: false,
      usePathFallback: true,
    });
    expect(preserved.finalLoudnessI).toBe(-19.2);
    expect(preserved.finalLoudnessTp).toBe(-1.5);
    expect(preserved.finalLoudnessLra).toBe(5.4);
    expect(preserved.finalLoudnessAnalyzedAt).toBe('2026-06-01T00:00:00.000Z');
  });

  test('round-trips comma-containing authors/narrators, spaced series sequence, rating, audioTranscript, and explicit clears', async () => {
    const dir = makeTempDir();
    const sidecarPath = join(dir, 'metadata.json');

    const ok = writeSidecarMetadata(sidecarPath, {
      title: 'Dune',
      subtitle: 'Special Edition',
      author: 'Herbert, Frank, Anderson, Kevin J.',
      authors: ['Herbert, Frank', 'Anderson, Kevin J.'],
      narrator: 'Brick, Scott',
      narrators: ['Brick, Scott'],
      series: 'Dune Chronicles',
      seriesIndex: 'Book 1.5',
      seriesList: [
        { name: 'Dune Chronicles', sequence: 'Book 1.5' },
        { name: 'Classic Sci-Fi', sequence: null },
      ],
      publisher: 'Macmillan Audio',
      description: 'Desc',
      publishedYear: 1965,
      publishedDate: '1965-08-01',
      genres: ['Sci-Fi'],
      tags: ['Classic'],
      language: 'English',
      asin: 'B000R34YKC',
      isbn: '9780441172719',
      explicit: false,
      abridged: false,
      audioTranscript: 'In the beginning...',
      rating: {
        rating: 4.8,
        ratingCount: 12345,
        ratingSource: 'audible',
        ratingCheckedAt: '2026-12-01T00:00:00.000Z',
      },
    });
    expect(ok).toBe(true);

    const parsed = readSidecarMetadata(sidecarPath);
    expect(parsed?.authors).toEqual(['Herbert, Frank', 'Anderson, Kevin J.']);
    expect(parsed?.narrators).toEqual(['Brick, Scott']);
    expect(parsed?.seriesList).toEqual([
      { name: 'Dune Chronicles', sequence: 'Book 1.5' },
      { name: 'Classic Sci-Fi', sequence: null },
    ]);
    expect(parsed?.audioTranscript).toBe('In the beginning...');
    expect(parsed?.rating).toEqual({
      rating: 4.8,
      ratingCount: 12345,
      ratingSource: 'audible',
      ratingCheckedAt: '2026-12-01T00:00:00.000Z',
    });

    // Explicitly clearing fields writes null/[] and survives readSidecarMetadata + resolveBookMetadata
    writeSidecarMetadata(sidecarPath, {
      title: 'Dune',
      subtitle: null,
      author: null,
      authors: [],
      narrator: null,
      narrators: [],
      series: null,
      seriesIndex: null,
      seriesList: [],
      publisher: null,
      description: null,
      publishedYear: null,
      publishedDate: null,
      genres: [],
      tags: [],
      language: null,
      asin: null,
      isbn: null,
      explicit: false,
      abridged: false,
      audioTranscript: null,
      rating: null,
    });
    await writeSidecarChaptersAsync(sidecarPath, []);

    const cleared = readSidecarMetadata(sidecarPath);
    expect(cleared?.subtitle).toBeNull();
    expect(cleared?.authors).toEqual([]);
    expect(cleared?.narrators).toEqual([]);
    expect(cleared?.seriesList).toEqual([]);
    expect(cleared?.description).toBeNull();
    expect(cleared?.asin).toBeNull();
    expect(cleared?.audioTranscript).toBeNull();
    expect(cleared?.chapters).toEqual([]);

    const group: BookGroup = {
      folderId: 'folder-1',
      folderFullPath: '/audiobooks',
      bookRelPath: 'Herbert/Dune',
      isSingleFile: false,
      files: [],
      coverSearchDirs: [],
      imagesByDir: new Map(),
      cueFilesByDir: new Map(),
    };
    const resolved = resolveBookMetadata({
      group,
      probes: [
        {
          filePath: '/audiobooks/Herbert/Dune/book.m4b',
          relativePath: 'Herbert/Dune/book.m4b',
          sizeBytes: 1000,
          mtimeMs: 1,
          durationSec: 1000,
          bitrate: 64000,
          codec: 'aac',
          chapters: [],
          hasEmbeddedCover: false,
          title: 'Dune',
          subtitle: 'Embedded Subtitle',
          author: 'Embedded Author',
          narrator: 'Embedded Narrator',
          series: 'Embedded Series',
          seriesIndex: '1',
          description: 'Embedded Description',
          asin: 'B000EMBED',
        } as unknown as Parameters<typeof resolveBookMetadata>[0]['probes'][number],
      ],
      sidecar: cleared,
      targetBook: null,
      existingRel: undefined,
      isNewBook: true,
      usePathFallback: true,
    });
    expect(resolved.finalSubtitle).toBeNull();
    expect(resolved.finalAuthor).toBeNull();
    expect(resolved.finalNarrator).toBeNull();
    expect(resolved.finalSeries).toBeNull();
    expect(resolved.finalDescription).toBeNull();
    expect(resolved.finalAsin).toBeNull();
    expect(resolved.finalAudioTranscript).toBeNull();
  });

  test('quarantines corrupt sidecar JSON before overwriting and rejects missing parent directory by default', () => {
    const dir = makeTempDir();
    const sidecarPath = join(dir, 'metadata.json');
    writeFileSync(sidecarPath, '{ invalid json !!!', 'utf8');

    expect(readSidecarMetadata(sidecarPath)).toBeNull();

    const ok = writeSidecarMetadata(sidecarPath, {
      title: 'Recovered Book',
      subtitle: null,
      author: 'Author',
      narrator: null,
      series: null,
      seriesIndex: null,
      publisher: null,
      description: null,
      publishedYear: null,
      publishedDate: null,
      genres: [],
      tags: [],
      language: null,
      asin: null,
      isbn: null,
      explicit: false,
      abridged: false,
    });
    expect(ok).toBe(true);

    const files = readdirSync(dir);
    expect(files.some((f) => f.startsWith('metadata.json.corrupt-'))).toBe(true);
    expect(readSidecarMetadata(sidecarPath)?.title).toBe('Recovered Book');

    // Missing parent dir fails safely without creating phantom directories
    const missingDirPath = join(dir, 'nonexistent-mount', 'Book', 'metadata.json');
    expect(
      writeSidecarMetadata(missingDirPath, {
        title: 'Phantom',
        subtitle: null,
        author: null,
        narrator: null,
        series: null,
        seriesIndex: null,
        publisher: null,
        description: null,
        publishedYear: null,
        publishedDate: null,
        genres: [],
        tags: [],
        language: null,
        asin: null,
        isbn: null,
        explicit: false,
        abridged: false,
      })
    ).toBe(false);
    expect(existsSync(join(dir, 'nonexistent-mount'))).toBe(false);
  });

  test('normalizes, round-trips, and clears matchedSourceUrl in metadata.json', () => {
    expect(normalizeMatchSourceUrl(' https://www.audible.com/pd/B002V0QCYU ')).toBe(
      'https://www.audible.com/pd/B002V0QCYU'
    );
    expect(normalizeMatchSourceUrl('javascript:alert(1)')).toBeNull();
    expect(normalizeMatchSourceUrl('not-a-url')).toBeNull();
    expect(normalizeMatchSourceUrl('')).toBeNull();

    const dir = makeTempDir();
    const sidecarPath = join(dir, 'metadata.json');

    expect(
      writeSidecarMetadata(sidecarPath, {
        title: 'Dune',
        subtitle: null,
        author: 'Frank Herbert',
        narrator: null,
        series: null,
        seriesIndex: null,
        publisher: null,
        description: null,
        publishedYear: null,
        publishedDate: null,
        genres: [],
        tags: [],
        language: null,
        asin: 'B002V0QCYU',
        isbn: null,
        explicit: false,
        abridged: false,
        matchedSource: 'google_books',
        matchedSourceUrl: 'https://books.google.com/books?id=dune123',
        matchedMethod: 'quick',
        matchedAt: '2026-12-07T10:00:00.000Z',
      })
    ).toBe(true);

    const parsed = readSidecarMetadata(sidecarPath);
    expect(parsed?.matchedSource).toBe('google_books');
    expect(parsed?.matchedSourceUrl).toBe('https://books.google.com/books?id=dune123');

    // Clearing match status removes matchedSourceUrl from sidecar
    expect(
      writeSidecarMetadata(sidecarPath, {
        title: 'Dune',
        subtitle: null,
        author: 'Frank Herbert',
        narrator: null,
        series: null,
        seriesIndex: null,
        publisher: null,
        description: null,
        publishedYear: null,
        publishedDate: null,
        genres: [],
        tags: [],
        language: null,
        asin: 'B002V0QCYU',
        isbn: null,
        explicit: false,
        abridged: false,
        matchedSource: null,
        matchedSourceUrl: null,
        matchedMethod: null,
        matchedAt: null,
      })
    ).toBe(true);

    const cleared = readSidecarMetadata(sidecarPath);
    expect(cleared?.matchedSource).toBeUndefined();
    expect(cleared?.matchedSourceUrl).toBeUndefined();
  });
});
