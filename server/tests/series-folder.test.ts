import { describe, expect, it } from 'bun:test';
import {
  folderNameMatchesSeries,
  isStandaloneAudioRelativePath,
  resolveSeriesFolders,
} from '../src/lib/series-folder';

describe('series-folder resolution', () => {
  it('detects standalone audio relative paths vs directory paths', () => {
    expect(isStandaloneAudioRelativePath('Author/Book.m4b')).toBe(true);
    expect(isStandaloneAudioRelativePath('Book.MP3')).toBe(true);
    expect(isStandaloneAudioRelativePath('Author/Series/Book 1')).toBe(false);
    expect(isStandaloneAudioRelativePath('Author/Book 1.5')).toBe(false);
    expect(isStandaloneAudioRelativePath('')).toBe(false);
  });

  it('fuzzy-matches folder names to series names', () => {
    expect(folderNameMatchesSeries('Mistborn', 'Mistborn')).toBe(true);
    expect(folderNameMatchesSeries('Mistborn Series', 'Mistborn')).toBe(true);
    expect(folderNameMatchesSeries('The Stormlight Archive', 'Stormlight Archive')).toBe(true);
    expect(folderNameMatchesSeries('Stormlight Archive', 'The Stormlight Archive')).toBe(true);
    expect(folderNameMatchesSeries("Ender's Game Trilogy", 'Enders Game')).toBe(true);
    expect(folderNameMatchesSeries('Brandon Sanderson', 'Mistborn')).toBe(false);
  });

  it('resolves a dedicated series folder for multi-book folder-based series', () => {
    const res = resolveSeriesFolders('Mistborn', [
      {
        folderId: 'f1',
        folderFullPath: '/audiobooks',
        relativePath: 'Brandon Sanderson/Mistborn/01 - The Final Empire',
      },
      {
        folderId: 'f1',
        folderFullPath: '/audiobooks',
        relativePath: 'Brandon Sanderson/Mistborn/02 - The Well of Ascension',
      },
      {
        folderId: 'f1',
        folderFullPath: '/audiobooks',
        relativePath: 'Brandon Sanderson/Mistborn/03 - The Hero of Ages',
      },
    ]);

    expect(res.commonFolder).toEqual({
      folderId: 'f1',
      folderFullPath: '/audiobooks',
      relativePath: 'Brandon Sanderson/Mistborn',
      fullPath: '/audiobooks/Brandon Sanderson/Mistborn',
      bookCount: 3,
    });
    expect(res.distinctFolders).toEqual([res.commonFolder!]);
  });

  it('resolves the shared directory for standalone .m4b files in the same folder', () => {
    const res = resolveSeriesFolders('Mistborn', [
      {
        folderId: 'f1',
        folderFullPath: '/audiobooks',
        relativePath: 'Brandon Sanderson/Mistborn/01 The Final Empire.m4b',
      },
      {
        folderId: 'f1',
        folderFullPath: '/audiobooks',
        relativePath: 'Brandon Sanderson/Mistborn/02 The Well of Ascension.m4b',
      },
    ]);

    expect(res.commonFolder).toEqual({
      folderId: 'f1',
      folderFullPath: '/audiobooks',
      relativePath: 'Brandon Sanderson/Mistborn',
      fullPath: '/audiobooks/Brandon Sanderson/Mistborn',
      bookCount: 2,
    });
  });

  it('resolves the author directory when series books live flat under Author/', () => {
    const res = resolveSeriesFolders('Cradle', [
      {
        folderId: 'f1',
        folderFullPath: '/audiobooks',
        relativePath: 'Will Wight/01 Unsouled',
      },
      {
        folderId: 'f1',
        folderFullPath: '/audiobooks',
        relativePath: 'Will Wight/02 Soulsmith',
      },
    ]);

    expect(res.commonFolder).toEqual({
      folderId: 'f1',
      folderFullPath: '/audiobooks',
      relativePath: 'Will Wight',
      fullPath: '/audiobooks/Will Wight',
      bookCount: 2,
    });
  });

  it('handles 1-book series by picking parent folder when it matches series name, else book folder', () => {
    const matchingParent = resolveSeriesFolders('The Stormlight Archive', [
      {
        folderId: 'f1',
        folderFullPath: '/audiobooks',
        relativePath: 'Brandon Sanderson/Stormlight Archive/01 The Way of Kings',
      },
    ]);
    expect(matchingParent.commonFolder?.relativePath).toBe('Brandon Sanderson/Stormlight Archive');

    const nonMatchingParent = resolveSeriesFolders('Mistborn', [
      {
        folderId: 'f1',
        folderFullPath: '/audiobooks',
        relativePath: 'Brandon Sanderson/The Final Empire',
      },
    ]);
    expect(nonMatchingParent.commonFolder?.relativePath).toBe('Brandon Sanderson/The Final Empire');

    const standaloneInDir = resolveSeriesFolders('Mistborn', [
      {
        folderId: 'f1',
        folderFullPath: '/audiobooks',
        relativePath: 'Brandon Sanderson/Mistborn/The Final Empire.m4b',
      },
    ]);
    expect(standaloneInDir.commonFolder?.relativePath).toBe('Brandon Sanderson/Mistborn');

    const rootStandalone = resolveSeriesFolders('Mistborn', [
      {
        folderId: 'f1',
        folderFullPath: '/audiobooks',
        relativePath: 'The Final Empire.m4b',
      },
    ]);
    expect(rootStandalone.commonFolder).toBeNull();
    expect(rootStandalone.distinctFolders).toEqual([]);
  });

  it('returns null commonFolder and grouped distinctFolders when books span multiple folders or roots', () => {
    const res = resolveSeriesFolders('Cosmere', [
      {
        folderId: 'f1',
        folderFullPath: '/audiobooks/fantasy',
        relativePath: 'Brandon Sanderson/Mistborn/01 Final Empire',
      },
      {
        folderId: 'f1',
        folderFullPath: '/audiobooks/fantasy',
        relativePath: 'Brandon Sanderson/Mistborn/02 Well of Ascension',
      },
      {
        folderId: 'f2',
        folderFullPath: '/audiobooks/novellas',
        relativePath: 'Brandon Sanderson/Arcanum Unbounded',
      },
    ]);

    expect(res.commonFolder).toBeNull();
    expect(res.distinctFolders).toEqual([
      {
        folderId: 'f1',
        folderFullPath: '/audiobooks/fantasy',
        relativePath: 'Brandon Sanderson/Mistborn',
        fullPath: '/audiobooks/fantasy/Brandon Sanderson/Mistborn',
        bookCount: 2,
      },
      {
        folderId: 'f2',
        folderFullPath: '/audiobooks/novellas',
        relativePath: 'Brandon Sanderson',
        fullPath: '/audiobooks/novellas/Brandon Sanderson',
        bookCount: 1,
      },
    ]);
  });

  it('returns null commonFolder when multi-book series only shares the library root', () => {
    const res = resolveSeriesFolders('Anthology', [
      {
        folderId: 'f1',
        folderFullPath: '/audiobooks',
        relativePath: 'Author A/Book 1',
      },
      {
        folderId: 'f1',
        folderFullPath: '/audiobooks',
        relativePath: 'Author B/Book 2',
      },
    ]);

    expect(res.commonFolder).toBeNull();
    expect(res.distinctFolders).toHaveLength(2);
    expect(res.distinctFolders.map((d) => d.relativePath)).toEqual(['Author A', 'Author B']);
  });

  it('flags split when books share an author folder but have different immediate parent folders', () => {
    const res = resolveSeriesFolders('Mistborn', [
      {
        bookId: 'b1',
        folderId: 'f1',
        folderFullPath: '/audiobooks',
        relativePath: 'Brandon Sanderson/Mistborn/01 - The Final Empire',
      },
      {
        bookId: 'b2',
        folderId: 'f1',
        folderFullPath: '/audiobooks',
        relativePath: 'Brandon Sanderson/Mistborn/02 - The Well of Ascension',
      },
      {
        bookId: 'b3',
        folderId: 'f1',
        folderFullPath: '/audiobooks',
        relativePath: 'Brandon Sanderson/03 - The Hero of Ages',
      },
    ]);

    expect(res.commonFolder).toBeNull();
    expect(res.distinctFolders).toEqual([
      {
        folderId: 'f1',
        folderFullPath: '/audiobooks',
        relativePath: 'Brandon Sanderson/Mistborn',
        fullPath: '/audiobooks/Brandon Sanderson/Mistborn',
        bookCount: 2,
        bookIds: ['b1', 'b2'],
      },
      {
        folderId: 'f1',
        folderFullPath: '/audiobooks',
        relativePath: 'Brandon Sanderson',
        fullPath: '/audiobooks/Brandon Sanderson',
        bookCount: 1,
        bookIds: ['b3'],
      },
    ]);
  });

  it('flags split when a book is in a nested subfolder under the main series folder', () => {
    const res = resolveSeriesFolders('Mistborn', [
      {
        bookId: 'b1',
        folderId: 'f1',
        folderFullPath: '/audiobooks',
        relativePath: 'Brandon Sanderson/Mistborn/01 - The Final Empire',
      },
      {
        bookId: 'b2',
        folderId: 'f1',
        folderFullPath: '/audiobooks',
        relativePath: 'Brandon Sanderson/Mistborn/Era 2/04 - Alloy of Law',
      },
    ]);

    expect(res.commonFolder).toBeNull();
    expect(res.distinctFolders).toEqual([
      {
        folderId: 'f1',
        folderFullPath: '/audiobooks',
        relativePath: 'Brandon Sanderson/Mistborn',
        fullPath: '/audiobooks/Brandon Sanderson/Mistborn',
        bookCount: 1,
        bookIds: ['b1'],
      },
      {
        folderId: 'f1',
        folderFullPath: '/audiobooks',
        relativePath: 'Brandon Sanderson/Mistborn/Era 2',
        fullPath: '/audiobooks/Brandon Sanderson/Mistborn/Era 2',
        bookCount: 1,
        bookIds: ['b2'],
      },
    ]);
  });

  it('returns empty results when there are no books', () => {
    expect(resolveSeriesFolders('Empty', [])).toEqual({
      commonFolder: null,
      distinctFolders: [],
    });
  });
});
