import { describe, expect, it } from 'bun:test';
import { buildAudioTracksTreeRows, buildLibraryFilesTreeRows } from '../src/lib/library-files-tree';
import type { LibraryFile, LibraryParentDirectory, Track } from '../src/types/api';

const makeBookFile = (filename: string, relativePath: string): LibraryFile => ({
  filename,
  relativePath,
  fullPath: `/audiobooks/${relativePath}`,
  sizeBytes: 1024,
  fileType: filename.endsWith('.m4b') ? 'audio' : 'metadata',
  downloadUrl: `/api/books/1/files/download?path=${encodeURIComponent(relativePath)}`,
});

describe('buildLibraryFilesTreeRows', () => {
  it('returns flat book-file rows at depth 0 when there are no parent directories', () => {
    const rows = buildLibraryFilesTreeRows({
      libraryParentDirectories: [],
      libraryFiles: [
        makeBookFile('Book.m4b', 'Book/Book.m4b'),
        makeBookFile('metadata.json', 'Book/metadata.json'),
      ],
      bookRelativePath: 'Book',
      bookFullPath: '/audiobooks/Book',
      pathKind: 'folder',
      collapsedDirs: new Set(),
    });

    expect(rows.map((r) => [r.kind, r.depth, r.name])).toEqual([
      ['book-file', 0, 'Book.m4b'],
      ['book-file', 0, 'metadata.json'],
    ]);
  });

  it('builds a top-down tree for nested folder books with sibling dirs unexpanded', () => {
    const parents: LibraryParentDirectory[] = [
      {
        name: 'Author A',
        relativePath: 'Author A',
        fullPath: '/audiobooks/Author A',
        entries: [
          {
            name: 'Series 1',
            relativePath: 'Author A/Series 1',
            fullPath: '/audiobooks/Author A/Series 1',
            kind: 'directory',
            sizeBytes: null,
            fileType: null,
          },
          {
            name: 'author.jpg',
            relativePath: 'Author A/author.jpg',
            fullPath: '/audiobooks/Author A/author.jpg',
            kind: 'file',
            sizeBytes: 512,
            fileType: 'image',
          },
        ],
      },
      {
        name: 'Series 1',
        relativePath: 'Author A/Series 1',
        fullPath: '/audiobooks/Author A/Series 1',
        entries: [
          {
            name: 'Book 01',
            relativePath: 'Author A/Series 1/Book 01',
            fullPath: '/audiobooks/Author A/Series 1/Book 01',
            kind: 'directory',
            sizeBytes: null,
            fileType: null,
          },
          {
            name: 'Book 02',
            relativePath: 'Author A/Series 1/Book 02',
            fullPath: '/audiobooks/Author A/Series 1/Book 02',
            kind: 'directory',
            sizeBytes: null,
            fileType: null,
          },
          {
            name: 'series.nfo',
            relativePath: 'Author A/Series 1/series.nfo',
            fullPath: '/audiobooks/Author A/Series 1/series.nfo',
            kind: 'file',
            sizeBytes: 120,
            fileType: 'metadata',
          },
        ],
      },
    ];

    const rows = buildLibraryFilesTreeRows({
      libraryParentDirectories: parents,
      libraryFiles: [
        makeBookFile('01.m4b', 'Author A/Series 1/Book 01/01.m4b'),
        makeBookFile('metadata.json', 'Author A/Series 1/Book 01/metadata.json'),
      ],
      bookRelativePath: 'Author A/Series 1/Book 01',
      bookFullPath: '/audiobooks/Author A/Series 1/Book 01',
      pathKind: 'folder',
      collapsedDirs: new Set(),
    });

    expect(rows.map((r) => [r.kind, r.depth, r.name])).toEqual([
      ['ancestor-dir', 0, 'Author A'],
      ['ancestor-dir', 1, 'Series 1'],
      ['book-dir', 2, 'Book 01'],
      ['book-file', 3, '01.m4b'],
      ['book-file', 3, 'metadata.json'],
      ['sibling-dir', 2, 'Book 02'],
      ['parent-file', 2, 'series.nfo'],
      ['parent-file', 1, 'author.jpg'],
    ]);
  });

  it('merges standalone book files inline in immediate parent without duplicating them as parent-file', () => {
    const parents: LibraryParentDirectory[] = [
      {
        name: 'Author A',
        relativePath: 'Author A',
        fullPath: '/audiobooks/Author A',
        entries: [
          {
            name: 'Book 03.m4b',
            relativePath: 'Author A/Book 03.m4b',
            fullPath: '/audiobooks/Author A/Book 03.m4b',
            kind: 'file',
            sizeBytes: 1024,
            fileType: 'audio',
          },
          {
            name: 'other.txt',
            relativePath: 'Author A/other.txt',
            fullPath: '/audiobooks/Author A/other.txt',
            kind: 'file',
            sizeBytes: 64,
            fileType: 'metadata',
          },
        ],
      },
    ];

    const rows = buildLibraryFilesTreeRows({
      libraryParentDirectories: parents,
      libraryFiles: [makeBookFile('Book 03.m4b', 'Author A/Book 03.m4b')],
      bookRelativePath: 'Author A/Book 03.m4b',
      bookFullPath: '/audiobooks/Author A/Book 03.m4b',
      pathKind: 'file',
      collapsedDirs: new Set(),
    });

    expect(rows.map((r) => [r.kind, r.depth, r.name])).toEqual([
      ['ancestor-dir', 0, 'Author A'],
      ['book-file', 1, 'Book 03.m4b'],
      ['parent-file', 1, 'other.txt'],
    ]);
  });

  it('hides descendants when an ancestor directory is collapsed', () => {
    const parents: LibraryParentDirectory[] = [
      {
        name: 'Author A',
        relativePath: 'Author A',
        fullPath: '/audiobooks/Author A',
        entries: [
          {
            name: 'Book 01',
            relativePath: 'Author A/Book 01',
            fullPath: '/audiobooks/Author A/Book 01',
            kind: 'directory',
            sizeBytes: null,
            fileType: null,
          },
        ],
      },
    ];

    const rows = buildLibraryFilesTreeRows({
      libraryParentDirectories: parents,
      libraryFiles: [makeBookFile('01.m4b', 'Author A/Book 01/01.m4b')],
      bookRelativePath: 'Author A/Book 01',
      bookFullPath: '/audiobooks/Author A/Book 01',
      pathKind: 'folder',
      collapsedDirs: new Set(['Author A']),
    });

    expect(rows.map((r) => [r.kind, r.depth, r.name, r.isCollapsed])).toEqual([
      ['ancestor-dir', 0, 'Author A', true],
    ]);
  });

  it('expands sibling directories recursively with loaded children, loading state, and empty folders', () => {
    const parents: LibraryParentDirectory[] = [
      {
        name: 'Author A',
        relativePath: 'Author A',
        fullPath: '/audiobooks/Author A',
        entries: [
          {
            name: 'Book 01',
            relativePath: 'Author A/Book 01',
            fullPath: '/audiobooks/Author A/Book 01',
            kind: 'directory',
            sizeBytes: null,
            fileType: null,
          },
          {
            name: 'Book 02',
            relativePath: 'Author A/Book 02',
            fullPath: '/audiobooks/Author A/Book 02',
            kind: 'directory',
            sizeBytes: null,
            fileType: null,
          },
          {
            name: 'Empty Sibling',
            relativePath: 'Author A/Empty Sibling',
            fullPath: '/audiobooks/Author A/Empty Sibling',
            kind: 'directory',
            sizeBytes: null,
            fileType: null,
          },
        ],
      },
    ];

    const rows = buildLibraryFilesTreeRows({
      libraryParentDirectories: parents,
      libraryFiles: [makeBookFile('01.m4b', 'Author A/Book 01/01.m4b')],
      bookRelativePath: 'Author A/Book 01',
      bookFullPath: '/audiobooks/Author A/Book 01',
      pathKind: 'folder',
      collapsedDirs: new Set(),
      expandedSiblingDirs: new Set([
        'Author A/Book 02',
        'Author A/Book 02/Disc 1',
        'Author A/Empty Sibling',
      ]),
      loadedDirs: {
        'Author A/Book 02': [
          {
            name: 'Disc 1',
            relativePath: 'Author A/Book 02/Disc 1',
            fullPath: '/audiobooks/Author A/Book 02/Disc 1',
            kind: 'directory',
            sizeBytes: null,
            fileType: null,
          },
          {
            name: 'cover.jpg',
            relativePath: 'Author A/Book 02/cover.jpg',
            fullPath: '/audiobooks/Author A/Book 02/cover.jpg',
            kind: 'file',
            sizeBytes: 500,
            fileType: 'image',
          },
        ],
        'Author A/Empty Sibling': [],
      },
      loadingDirs: new Set(['Author A/Book 02/Disc 1']),
    });

    expect(
      rows.map((r) => [r.kind, r.depth, r.name, Boolean(r.isCollapsed), Boolean(r.isLoading)])
    ).toEqual([
      ['ancestor-dir', 0, 'Author A', false, false],
      ['book-dir', 1, 'Book 01', false, false],
      ['book-file', 2, '01.m4b', false, false],
      ['sibling-dir', 1, 'Book 02', false, false],
      ['sibling-dir', 2, 'Disc 1', false, true],
      ['parent-file', 2, 'cover.jpg', false, false],
      ['sibling-dir', 1, 'Empty Sibling', false, false],
      ['empty-dir', 2, '(empty folder)', false, false],
    ]);
  });
});

const makeTrack = (id: string, filename: string, relativePath: string): Track => ({
  id,
  bookId: 'book-1',
  filename,
  relativePath,
  fullPath: `/audiobooks/${relativePath}`,
  title: filename,
  trackIndex: 0,
  discNumber: null,
  trackNumber: null,
  durationSec: 120,
  sizeBytes: 2048,
  mimeType: 'audio/mpeg',
  codec: 'mp3',
  bitrate: 128000,
  sampleRate: 44100,
  channels: 2,
  fingerprint: `fp-${id}`,
  streamUrl: `/api/tracks/${id}/stream`,
  downloadUrl: `/api/tracks/${id}/download`,
});

describe('buildAudioTracksTreeRows', () => {
  it('renders root standalone tracks at depth 0', () => {
    const rows = buildAudioTracksTreeRows({
      tracks: [makeTrack('t1', 'Standalone.m4b', 'Standalone.m4b')],
      bookRelativePath: 'Standalone.m4b',
      collapsedDirs: new Set(),
    });

    expect(rows.map((r) => [r.kind, r.depth, r.name, r.trackIndex])).toEqual([
      ['track', 0, 'Standalone.m4b', 0],
    ]);
  });

  it('builds a top-down folder tree for nested and multi-disc tracks and supports collapsing', () => {
    const tracks = [
      makeTrack('t1', '01.mp3', 'Author A/Series 1/Book 01/CD1/01.mp3'),
      makeTrack('t2', '02.mp3', 'Author A/Series 1/Book 01/CD2/02.mp3'),
    ];

    const expanded = buildAudioTracksTreeRows({
      tracks,
      bookRelativePath: 'Author A/Series 1/Book 01',
      collapsedDirs: new Set(),
    });

    expect(expanded.map((r) => [r.kind, r.depth, r.name, r.trackIndex ?? null])).toEqual([
      ['dir', 0, 'Author A', null],
      ['dir', 1, 'Series 1', null],
      ['book-dir', 2, 'Book 01', null],
      ['dir', 3, 'CD1', null],
      ['track', 4, '01.mp3', 0],
      ['dir', 3, 'CD2', null],
      ['track', 4, '02.mp3', 1],
    ]);

    const collapsed = buildAudioTracksTreeRows({
      tracks,
      bookRelativePath: 'Author A/Series 1/Book 01',
      collapsedDirs: new Set(['Author A/Series 1/Book 01/CD1']),
    });

    expect(collapsed.map((r) => [r.kind, r.depth, r.name, Boolean(r.isCollapsed)])).toEqual([
      ['dir', 0, 'Author A', false],
      ['dir', 1, 'Series 1', false],
      ['book-dir', 2, 'Book 01', false],
      ['dir', 3, 'CD1', true],
      ['dir', 3, 'CD2', false],
      ['track', 4, '02.mp3', false],
    ]);
  });
});
