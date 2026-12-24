import { afterEach, describe, expect, it } from 'bun:test';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createCoverImage, createM4bWithChaptersAndCover } from './helpers/fixtures';
import { createTestContext, registerUser, type TestContext } from './helpers/test-app';

describe('Book Library Files (List, Download & Admin Delete)', () => {
  let ctx: TestContext;

  afterEach(() => {
    ctx?.cleanup();
  });

  it('lists folder files with types/fullPath, isolates standalone root books, downloads safely, and enforces admin-only delete', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const listener = await registerUser(ctx.app, 'listener');
    const adminHeaders = { Authorization: `Bearer ${admin.body.accessToken}` };
    const listenerHeaders = { Authorization: `Bearer ${listener.body.accessToken}` };

    // Folder-based book with audio, metadata.json, cover.jpg, and desktop.ini
    const bookDir = join(ctx.audiobooksDir, 'Author A', 'Champion 01');
    mkdirSync(bookDir, { recursive: true });
    await createM4bWithChaptersAndCover(join(bookDir, '01 Champion.m4b'), ctx.rootDir, {
      title: 'Accidental Champion',
      artist: 'Todd Herzman',
      chapters: [],
      includeCover: false,
    });
    await createCoverImage(join(bookDir, 'cover.jpg'), 'teal');
    writeFileSync(join(bookDir, 'metadata.json'), JSON.stringify({ title: 'Accidental Champion' }));
    writeFileSync(join(bookDir, 'desktop.ini'), '[.ShellClassInfo]\r\n');

    // Standalone root .m4b book (must NOT expose other root files or folders)
    await createM4bWithChaptersAndCover(join(ctx.audiobooksDir, 'Standalone.m4b'), ctx.rootDir, {
      title: 'Standalone Book',
      artist: 'Solo Author',
      chapters: [],
      includeCover: false,
    });
    writeFileSync(join(ctx.audiobooksDir, 'root-stray.txt'), 'not part of Standalone');

    await ctx.app.request('/api/admin/scan', { method: 'POST', headers: adminHeaders });

    const listJson = (await (
      await ctx.app.request('/api/books', { headers: adminHeaders })
    ).json()) as { items: Array<{ id: string; title: string }> };

    const folderBook = listJson.items.find((b) => b.title === 'Accidental Champion')!;
    const rootBook = listJson.items.find((b) => b.title === 'Standalone Book')!;

    // Verify folder-based book detail includes book/track paths without libraryFiles/libraryParentDirectories
    const folderDetail = (await (
      await ctx.app.request(`/api/books/${folderBook.id}`, { headers: adminHeaders })
    ).json()) as {
      relativePath: string;
      fullPath: string;
      pathKind: string;
      tracks: Array<{ filename: string; relativePath: string; fullPath: string }>;
      libraryFiles?: unknown;
      libraryParentDirectories?: unknown;
    };

    expect(folderDetail.relativePath).toBe('Author A/Champion 01');
    expect(folderDetail.fullPath).toBe(`${ctx.audiobooksDir}/Author A/Champion 01`);
    expect(folderDetail.pathKind).toBe('folder');
    expect(folderDetail.libraryFiles).toBeUndefined();
    expect(folderDetail.libraryParentDirectories).toBeUndefined();
    expect(folderDetail.tracks).toHaveLength(1);
    expect(folderDetail.tracks[0]?.relativePath).toBe('Author A/Champion 01/01 Champion.m4b');
    expect(folderDetail.tracks[0]?.fullPath).toBe(
      `${ctx.audiobooksDir}/Author A/Champion 01/01 Champion.m4b`
    );

    // Listener and admin can fetch lazy-loaded library files via GET /api/books/:id/files
    const listenerFilesRes = await ctx.app.request(`/api/books/${folderBook.id}/files`, {
      headers: listenerHeaders,
    });
    expect(listenerFilesRes.status).toBe(200);
    const folderFiles = (await listenerFilesRes.json()) as {
      pathKind: string;
      libraryParentDirectories: unknown[];
      libraryFiles: Array<{
        filename: string;
        relativePath: string;
        fullPath?: string;
        sizeBytes: number;
        fileType: string;
        downloadUrl: string;
      }>;
    };

    expect(folderFiles.pathKind).toBe('folder');
    expect(folderFiles.libraryParentDirectories).toEqual([]);
    expect(folderFiles.libraryFiles.every((f) => f.fullPath === undefined)).toBe(true);
    expect(folderFiles.libraryFiles.map((f) => [f.filename, f.fileType])).toEqual([
      ['01 Champion.m4b', 'audio'],
      ['metadata.json', 'metadata'],
      ['cover.jpg', 'image'],
      ['desktop.ini', 'unknown'],
    ]);

    // Admin still receives parent directories & fullPath on GET /api/books/:id/files
    const adminFilesRes = await ctx.app.request(`/api/books/${folderBook.id}/files`, {
      headers: adminHeaders,
    });
    expect(adminFilesRes.status).toBe(200);
    const adminFolderFiles = (await adminFilesRes.json()) as {
      libraryFiles: Array<{ fullPath?: string }>;
    };
    expect(adminFolderFiles.libraryFiles[0]?.fullPath).toBe(
      `${ctx.audiobooksDir}/Author A/Champion 01/01 Champion.m4b`
    );

    // Verify standalone root book exposes its file path and only lists its own file (not root-stray.txt)
    const rootDetail = (await (
      await ctx.app.request(`/api/books/${rootBook.id}`, { headers: adminHeaders })
    ).json()) as {
      relativePath: string;
      fullPath: string;
      pathKind: string;
    };
    expect(rootDetail.relativePath).toBe('Standalone.m4b');
    expect(rootDetail.fullPath).toBe(`${ctx.audiobooksDir}/Standalone.m4b`);
    expect(rootDetail.pathKind).toBe('file');

    const rootFiles = (await (
      await ctx.app.request(`/api/books/${rootBook.id}/files`, { headers: adminHeaders })
    ).json()) as {
      pathKind: string;
      libraryFiles: Array<{ filename: string }>;
    };
    expect(rootFiles.pathKind).toBe('file');
    expect(rootFiles.libraryFiles.map((f) => f.filename)).toEqual(['Standalone.m4b']);

    // Listener can download an owned library file
    const metaFile = folderFiles.libraryFiles.find((f) => f.filename === 'metadata.json')!;
    const dlRes = await ctx.app.request(metaFile.downloadUrl, { headers: listenerHeaders });
    expect(dlRes.status).toBe(200);
    expect(dlRes.headers.get('content-disposition')).toContain('metadata.json');
    expect(await dlRes.text()).toContain('Accidental Champion');

    // Path traversal or cross-book download is rejected with 404
    const traversalRes = await ctx.app.request(
      `/api/books/${folderBook.id}/files/download?path=${encodeURIComponent('../Standalone.m4b')}`,
      { headers: adminHeaders }
    );
    expect(traversalRes.status).toBe(404);

    const crossBookRes = await ctx.app.request(
      `/api/books/${folderBook.id}/files/download?path=${encodeURIComponent('Standalone.m4b')}`,
      { headers: adminHeaders }
    );
    expect(crossBookRes.status).toBe(404);

    // Non-admin cannot delete a library file
    const iniFile = folderFiles.libraryFiles.find((f) => f.filename === 'desktop.ini')!;
    const forbiddenDelete = await ctx.app.request(
      `/api/books/${folderBook.id}/files?path=${encodeURIComponent(iniFile.relativePath)}`,
      { method: 'DELETE', headers: listenerHeaders }
    );
    expect(forbiddenDelete.status).toBe(403);
    expect(existsSync(join(bookDir, 'desktop.ini'))).toBe(true);

    // Admin can delete desktop.ini and it disappears from libraryFiles immediately
    const okDelete = await ctx.app.request(
      `/api/books/${folderBook.id}/files?path=${encodeURIComponent(iniFile.relativePath)}`,
      { method: 'DELETE', headers: adminHeaders }
    );
    expect(okDelete.status).toBe(200);
    expect(existsSync(join(bookDir, 'desktop.ini'))).toBe(false);

    const afterFiles = (await (
      await ctx.app.request(`/api/books/${folderBook.id}/files`, { headers: adminHeaders })
    ).json()) as { libraryFiles: Array<{ filename: string }> };
    expect(afterFiles.libraryFiles.map((f) => f.filename)).toEqual([
      '01 Champion.m4b',
      'metadata.json',
      'cover.jpg',
    ]);

    // Missing/soft-deleted book still exposes relativePath and fullPath for admins when tracks/files are empty
    rmSync(join(ctx.audiobooksDir, 'Standalone.m4b'));
    await ctx.app.request('/api/admin/scan', { method: 'POST', headers: adminHeaders });

    const missingDetailRes = await ctx.app.request(`/api/books/${rootBook.id}`, {
      headers: adminHeaders,
    });
    expect(missingDetailRes.status).toBe(200);
    const missingDetail = (await missingDetailRes.json()) as {
      missingAt: string | null;
      relativePath: string;
      fullPath: string;
      tracks: unknown[];
    };
    expect(missingDetail.missingAt).not.toBeNull();
    expect(missingDetail.tracks).toEqual([]);
    expect(missingDetail.relativePath).toBe('Standalone.m4b');
    expect(missingDetail.fullPath).toBe(`${ctx.audiobooksDir}/Standalone.m4b`);

    const missingFilesRes = await ctx.app.request(`/api/books/${rootBook.id}/files`, {
      headers: adminHeaders,
    });
    expect(missingFilesRes.status).toBe(200);
    const missingFiles = (await missingFilesRes.json()) as { libraryFiles: unknown[] };
    expect(missingFiles.libraryFiles).toEqual([]);
  });

  it('lists libraryParentDirectories top-down from first folder under library root and keeps parent files read-only', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const adminHeaders = { Authorization: `Bearer ${admin.body.accessToken}` };

    // 3-level nested folder book: Author A / Series 1 / Book 01
    const authorDir = join(ctx.audiobooksDir, 'Author A');
    const seriesDir = join(authorDir, 'Series 1');
    const book1Dir = join(seriesDir, 'Book 01');
    const siblingBookDir = join(seriesDir, 'Book 02');
    const siblingAuthorSubdir = join(authorDir, 'Standalone Notes');
    mkdirSync(book1Dir, { recursive: true });
    mkdirSync(siblingBookDir, { recursive: true });
    mkdirSync(siblingAuthorSubdir, { recursive: true });

    await createM4bWithChaptersAndCover(join(book1Dir, '01.m4b'), ctx.rootDir, {
      title: 'Nested Book 01',
      artist: 'Author A',
      chapters: [],
      includeCover: false,
    });
    await createM4bWithChaptersAndCover(join(siblingBookDir, '02.m4b'), ctx.rootDir, {
      title: 'Nested Book 02',
      artist: 'Author A',
      chapters: [],
      includeCover: false,
    });
    // Nested standalone file book inside Series 1
    await createM4bWithChaptersAndCover(join(seriesDir, 'Book 03.m4b'), ctx.rootDir, {
      title: 'Nested Standalone 03',
      artist: 'Author A',
      chapters: [],
      includeCover: false,
    });

    // Immediate files in parent directories + hidden/system entries that should be skipped
    await createCoverImage(join(authorDir, 'author.jpg'), 'orange');
    writeFileSync(join(authorDir, '.DS_Store'), 'junk');
    mkdirSync(join(authorDir, '@eaDir'), { recursive: true });
    writeFileSync(join(seriesDir, 'series.nfo'), 'Series 1 info');

    // Top-level folder book directly under library root (must have no parent directories)
    const directBookDir = join(ctx.audiobooksDir, 'DirectBook');
    mkdirSync(directBookDir, { recursive: true });
    await createM4bWithChaptersAndCover(join(directBookDir, 'direct.m4b'), ctx.rootDir, {
      title: 'Direct Folder Book',
      artist: 'Direct Author',
      chapters: [],
      includeCover: false,
    });

    // Standalone file directly under library root (must have no parent directories)
    await createM4bWithChaptersAndCover(join(ctx.audiobooksDir, 'RootSolo.m4b'), ctx.rootDir, {
      title: 'Root Solo Book',
      artist: 'Solo',
      chapters: [],
      includeCover: false,
    });

    await ctx.app.request('/api/admin/scan', { method: 'POST', headers: adminHeaders });

    const listJson = (await (
      await ctx.app.request('/api/books', { headers: adminHeaders })
    ).json()) as { items: Array<{ id: string; title: string }> };

    const book1 = listJson.items.find((b) => b.title === 'Nested Book 01')!;
    const book3 = listJson.items.find((b) => b.title === 'Nested Standalone 03')!;
    const directBook = listJson.items.find((b) => b.title === 'Direct Folder Book')!;
    const rootSolo = listJson.items.find((b) => b.title === 'Root Solo Book')!;

    type ParentDirResp = Array<{
      name: string;
      relativePath: string;
      fullPath: string;
      entries: Array<{
        name: string;
        relativePath: string;
        kind: 'directory' | 'file';
        fileType: string | null;
      }>;
    }>;

    // 1. Nested folder book returns Author A -> Series 1 top-down, immediate children only
    const book1Detail = (await (
      await ctx.app.request(`/api/books/${book1.id}/files`, { headers: adminHeaders })
    ).json()) as { libraryParentDirectories: ParentDirResp };

    expect(book1Detail.libraryParentDirectories.map((d) => [d.name, d.relativePath])).toEqual([
      ['Author A', 'Author A'],
      ['Series 1', 'Author A/Series 1'],
    ]);
    expect(book1Detail.libraryParentDirectories[0]!.fullPath).toBe(`${ctx.audiobooksDir}/Author A`);
    expect(
      book1Detail.libraryParentDirectories[0]!.entries.map((e) => [e.name, e.kind, e.fileType])
    ).toEqual([
      ['Series 1', 'directory', null],
      ['Standalone Notes', 'directory', null],
      ['author.jpg', 'file', 'image'],
    ]);
    expect(
      book1Detail.libraryParentDirectories[1]!.entries.map((e) => [e.name, e.kind, e.fileType])
    ).toEqual([
      ['Book 01', 'directory', null],
      ['Book 02', 'directory', null],
      ['Book 03.m4b', 'file', 'audio'],
      ['series.nfo', 'file', 'metadata'],
    ]);

    // Sibling book's internal 02.m4b must NOT appear in parent entries
    const allEntryPaths = book1Detail.libraryParentDirectories.flatMap((d) =>
      d.entries.map((e) => e.relativePath)
    );
    expect(allEntryPaths).not.toContain('Author A/Series 1/Book 02/02.m4b');

    // 2. Parent directory files remain read-only (cannot download or delete via book endpoints)
    const parentDl = await ctx.app.request(
      `/api/books/${book1.id}/files/download?path=${encodeURIComponent('Author A/author.jpg')}`,
      { headers: adminHeaders }
    );
    expect(parentDl.status).toBe(404);

    const parentDel = await ctx.app.request(
      `/api/books/${book1.id}/files?path=${encodeURIComponent('Author A/author.jpg')}`,
      { method: 'DELETE', headers: adminHeaders }
    );
    expect(parentDel.status).toBe(404);
    expect(existsSync(join(authorDir, 'author.jpg'))).toBe(true);

    // 3. Book 03.m4b directly inside Series 1 is scanned under Author A/Series 1, so its parent is Author A;
    //    calling listBookParentDirectories directly for a nested file path returns Author A -> Series 1
    const book3Detail = (await (
      await ctx.app.request(`/api/books/${book3.id}/files`, { headers: adminHeaders })
    ).json()) as { libraryParentDirectories: ParentDirResp };
    expect(book3Detail.libraryParentDirectories.map((d) => d.relativePath)).toEqual(['Author A']);

    const { listBookParentDirectories } = await import('../src/lib/library-files');
    expect(
      (await listBookParentDirectories(ctx.audiobooksDir, 'Author A/Series 1/Book 03.m4b')).map(
        (d) => d.relativePath
      )
    ).toEqual(['Author A', 'Author A/Series 1']);

    // 4. Top-level folder book & standalone root file book have no parent directories under library root
    const directDetail = (await (
      await ctx.app.request(`/api/books/${directBook.id}/files`, { headers: adminHeaders })
    ).json()) as { libraryParentDirectories: ParentDirResp };
    expect(directDetail.libraryParentDirectories).toEqual([]);

    const rootSoloDetail = (await (
      await ctx.app.request(`/api/books/${rootSolo.id}/files`, { headers: adminHeaders })
    ).json()) as { libraryParentDirectories: ParentDirResp };
    expect(rootSoloDetail.libraryParentDirectories).toEqual([]);

    // 5. Scoped directory endpoint is admin-only (blocks non-admin sibling folder enumeration)
    const listener = await registerUser(ctx.app, 'listener');
    const listenerHeaders = { Authorization: `Bearer ${listener.body.accessToken}` };

    const listenerDirRes = await ctx.app.request(
      `/api/books/${book1.id}/files/directory?path=${encodeURIComponent('Author A/Series 1/Book 02')}`,
      { headers: listenerHeaders }
    );
    expect(listenerDirRes.status).toBe(403);

    const siblingRes = await ctx.app.request(
      `/api/books/${book1.id}/files/directory?path=${encodeURIComponent('Author A/Series 1/Book 02')}`,
      { headers: adminHeaders }
    );
    expect(siblingRes.status).toBe(200);
    const siblingJson = (await siblingRes.json()) as {
      name: string;
      relativePath: string;
      entries: Array<{ name: string; kind: string }>;
    };
    expect(siblingJson.name).toBe('Book 02');
    expect(siblingJson.relativePath).toBe('Author A/Series 1/Book 02');
    expect(siblingJson.entries.map((e) => [e.name, e.kind])).toEqual([['02.m4b', 'file']]);

    // Non-admin also gets empty libraryParentDirectories & omitted fullPath on GET /files
    const listenerFilesRes = await ctx.app.request(`/api/books/${book1.id}/files`, {
      headers: listenerHeaders,
    });
    expect(listenerFilesRes.status).toBe(200);
    const listenerFilesJson = (await listenerFilesRes.json()) as {
      libraryParentDirectories: unknown[];
      libraryFiles: Array<{ fullPath?: string }>;
    };
    expect(listenerFilesJson.libraryParentDirectories).toEqual([]);
    expect(listenerFilesJson.libraryFiles.every((f) => f.fullPath === undefined)).toBe(true);

    // Empty sibling folder returns empty entries
    const emptyRes = await ctx.app.request(
      `/api/books/${book1.id}/files/directory?path=${encodeURIComponent('Author A/Standalone Notes')}`,
      { headers: adminHeaders }
    );
    expect(emptyRes.status).toBe(200);
    const emptyJson = (await emptyRes.json()) as { entries: unknown[] };
    expect(emptyJson.entries).toEqual([]);

    // Traversal, cross-top-level-folder, and root-book directory requests return 404
    const traversalDirRes = await ctx.app.request(
      `/api/books/${book1.id}/files/directory?path=${encodeURIComponent('../DirectBook')}`,
      { headers: adminHeaders }
    );
    expect(traversalDirRes.status).toBe(404);

    const crossFolderDirRes = await ctx.app.request(
      `/api/books/${book1.id}/files/directory?path=${encodeURIComponent('DirectBook')}`,
      { headers: adminHeaders }
    );
    expect(crossFolderDirRes.status).toBe(404);

    const rootBookDirRes = await ctx.app.request(
      `/api/books/${directBook.id}/files/directory?path=${encodeURIComponent('DirectBook')}`,
      { headers: adminHeaders }
    );
    expect(rootBookDirRes.status).toBe(404);
  });

  it('includes matching <stem>.cue sidecar in standalone book libraryFiles as metadata', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const adminHeaders = { Authorization: `Bearer ${admin.body.accessToken}` };

    await createM4bWithChaptersAndCover(join(ctx.audiobooksDir, 'SoloCue.m4b'), ctx.rootDir, {
      title: 'Solo Cue Book',
      artist: 'Solo Author',
      chapters: [],
      includeCover: false,
    });
    writeFileSync(
      join(ctx.audiobooksDir, 'SoloCue.cue'),
      'FILE "SoloCue.m4b" MP3\n  TRACK 01 AUDIO\n    TITLE "Ch 1"\n    INDEX 01 00:00:00\n'
    );
    // Unrelated cue in same root must not be included
    writeFileSync(
      join(ctx.audiobooksDir, 'Other.cue'),
      'FILE "Other.m4b" MP3\n  TRACK 01 AUDIO\n    TITLE "Other"\n    INDEX 01 00:00:00\n'
    );

    await ctx.app.request('/api/admin/scan', { method: 'POST', headers: adminHeaders });

    const listJson = (await (
      await ctx.app.request('/api/books', { headers: adminHeaders })
    ).json()) as { items: Array<{ id: string; title: string }> };
    const soloBook = listJson.items.find((b) => b.title === 'Solo Cue Book')!;

    const detail = (await (
      await ctx.app.request(`/api/books/${soloBook.id}/files`, { headers: adminHeaders })
    ).json()) as {
      libraryFiles: Array<{ filename: string; fileType: string }>;
    };

    expect(detail.libraryFiles.map((f) => [f.filename, f.fileType])).toEqual([
      ['SoloCue.m4b', 'audio'],
      ['SoloCue.cue', 'metadata'],
    ]);
  });

  it('blocks symlinks pointing outside audiobooksDir from listing and download', async () => {
    const { symlinkSync } = await import('node:fs');
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const listener = await registerUser(ctx.app, 'listener');
    const adminHeaders = { Authorization: `Bearer ${admin.body.accessToken}` };
    const listenerHeaders = { Authorization: `Bearer ${listener.body.accessToken}` };

    const secretPath = join(ctx.rootDir, 'outside-secret.txt');
    writeFileSync(secretPath, 'TOP_SECRET_JWT_KEY', 'utf8');

    // Standalone book with symlinked sidecar pointing outside library root
    await createM4bWithChaptersAndCover(join(ctx.audiobooksDir, 'SymSolo.m4b'), ctx.rootDir, {
      title: 'Sym Solo',
      artist: 'Author',
      chapters: [],
      includeCover: false,
    });
    symlinkSync(secretPath, join(ctx.audiobooksDir, 'SymSolo.metadata.json'));

    // Folder book with symlinked file inside the book folder pointing outside library root
    const symDir = join(ctx.audiobooksDir, 'SymFolder');
    mkdirSync(symDir, { recursive: true });
    await createM4bWithChaptersAndCover(join(symDir, '01.m4b'), ctx.rootDir, {
      title: 'Sym Folder',
      artist: 'Author',
      chapters: [],
      includeCover: false,
    });
    symlinkSync(secretPath, join(symDir, 'leak.txt'));

    await ctx.app.request('/api/admin/scan', { method: 'POST', headers: adminHeaders });
    const listJson = (await (
      await ctx.app.request('/api/books', { headers: adminHeaders })
    ).json()) as { items: Array<{ id: string; title: string }> };

    const soloBook = listJson.items.find((b) => b.title === 'Sym Solo')!;
    const folderBook = listJson.items.find((b) => b.title === 'Sym Folder')!;

    const soloFiles = (await (
      await ctx.app.request(`/api/books/${soloBook.id}/files`, { headers: adminHeaders })
    ).json()) as { libraryFiles: Array<{ filename: string }> };
    expect(soloFiles.libraryFiles.map((f) => f.filename)).toEqual(['SymSolo.m4b']);

    const soloLeakRes = await ctx.app.request(
      `/api/books/${soloBook.id}/files/download?path=${encodeURIComponent('SymSolo.metadata.json')}`,
      { headers: listenerHeaders }
    );
    expect(soloLeakRes.status).toBe(404);

    const folderFiles = (await (
      await ctx.app.request(`/api/books/${folderBook.id}/files`, { headers: adminHeaders })
    ).json()) as { libraryFiles: Array<{ filename: string }> };
    expect(folderFiles.libraryFiles.map((f) => f.filename)).toEqual(['01.m4b']);

    const folderLeakRes = await ctx.app.request(
      `/api/books/${folderBook.id}/files/download?path=${encodeURIComponent('SymFolder/leak.txt')}`,
      { headers: listenerHeaders }
    );
    expect(folderLeakRes.status).toBe(404);
  });
});
