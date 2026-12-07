import { afterEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Book } from '../db/schema';
import { resolveBookMetadata } from '../services/scanner/metadata-resolver';
import type { BookGroup } from '../services/scanner/walk-and-group';
import { formatMatchSourceLabel, isBookMatched } from './match-status';
import { readSidecarMetadata, writeSidecarLoudness, writeSidecarMetadata } from './sidecar';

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

  test('writes, preserves, and reads loudness data in metadata.json', () => {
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

    const ok = writeSidecarLoudness(sidecarPath, {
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
});
