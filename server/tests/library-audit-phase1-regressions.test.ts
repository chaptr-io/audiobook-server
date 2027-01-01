import { afterEach, describe, expect, it } from 'bun:test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { bookAuthors, books, libraries, libraryFolders } from '../src/db/schema';
import { setDefaultOrganizationConfig } from '../src/lib/app-settings';
import { listBookLibraryFiles, resolveBookOwnedFile } from '../src/lib/library-files';
import { ensureDefaultLibrary, validateLibraryFolderSafety } from '../src/services/libraries';
import { createTestContext, registerUser, type TestContext } from './helpers/test-app';

describe('Library Audit Phase 1 Server Regressions', () => {
  let ctx: TestContext;

  afterEach(() => {
    ctx?.cleanup();
  });

  it('isolates root-level and parent-folder books from nested book folders in listBookLibraryFiles and resolveBookOwnedFile', async () => {
    ctx = createTestContext();
    const rootDir = ctx.audiobooksDir;

    // Root-level track + nested explicit book folder
    writeFileSync(join(rootDir, 'root-track.mp3'), Buffer.from('root-audio'));
    writeFileSync(join(rootDir, 'root-track.metadata.json'), JSON.stringify({ title: 'Root' }));
    mkdirSync(join(rootDir, 'Author/Explicit Book'), { recursive: true });
    writeFileSync(join(rootDir, 'Author/Explicit Book/secret.mp3'), Buffer.from('explicit-audio'));
    writeFileSync(join(rootDir, 'Author/parent-intro.mp3'), Buffer.from('parent-audio'));

    // Root-level book with relativePath === "" must NOT recurse into subdirectories
    const rootFiles = await listBookLibraryFiles(rootDir, 'book-root', '', {
      siblingBookRelativePaths: ['Author', 'Author/Explicit Book'],
      ownedTrackRelativePaths: ['root-track.mp3'],
    });
    expect(rootFiles.map((f) => f.relativePath).sort()).toEqual([
      'root-track.metadata.json',
      'root-track.mp3',
    ]);

    const deniedNestedFromRoot = await resolveBookOwnedFile(
      rootDir,
      'book-root',
      '',
      'Author/Explicit Book/secret.mp3',
      {
        siblingBookRelativePaths: ['Author', 'Author/Explicit Book'],
        ownedTrackRelativePaths: ['root-track.mp3'],
      }
    );
    expect(deniedNestedFromRoot).toBeNull();

    const allowedRootTrack = await resolveBookOwnedFile(
      rootDir,
      'book-root',
      '',
      'root-track.mp3',
      {
        siblingBookRelativePaths: ['Author', 'Author/Explicit Book'],
        ownedTrackRelativePaths: ['root-track.mp3'],
      }
    );
    expect(allowedRootTrack?.item.relativePath).toBe('root-track.mp3');

    // Parent-folder book ("Author") must NOT include or resolve files inside nested book ("Author/Explicit Book")
    const parentFiles = await listBookLibraryFiles(rootDir, 'book-parent', 'Author', {
      siblingBookRelativePaths: ['Author/Explicit Book'],
    });
    expect(parentFiles.map((f) => f.relativePath)).toEqual(['Author/parent-intro.mp3']);

    const deniedNestedFromParent = await resolveBookOwnedFile(
      rootDir,
      'book-parent',
      'Author',
      'Author/Explicit Book/secret.mp3',
      { siblingBookRelativePaths: ['Author/Explicit Book'] }
    );
    expect(deniedNestedFromParent).toBeNull();
  });

  it('keeps largeAllowedIdSet filtering active when FTS returns <=400 matches', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const headers = { Authorization: `Bearer ${admin.body.accessToken}` };

    const defaultLib = ctx.deps.db.select().from(libraries).get()!;
    const defaultFolder = ctx.deps.db.select().from(libraryFolders).get()!;
    const now = new Date().toISOString();

    const authorId = crypto.randomUUID();
    const { authors } = await import('../src/db/schema');
    ctx.deps.db
      .insert(authors)
      .values({
        id: authorId,
        name: 'Prolific Author',
        nameLower: 'prolific author',
        createdAt: now,
        updatedAt: now,
      })
      .run();

    // Insert 405 books linked to authorId so allowedBookIds.length > 400 (largeAllowedIdSet)
    const tx = ctx.deps.sqlite.transaction(() => {
      for (let i = 0; i < 405; i++) {
        const id = crypto.randomUUID();
        const title = i === 0 ? 'UniqueNeedle Alpha' : `Catalog Entry ${i}`;
        ctx.deps.db
          .insert(books)
          .values({
            id,
            libraryId: defaultLib.id,
            folderId: defaultFolder.id,
            title,
            relativePath: `book-${i}`,
            createdAt: now,
            updatedAt: now,
          })
          .run();
        ctx.deps.db.insert(bookAuthors).values({ bookId: id, authorId }).run();
      }
      // Insert 1 unrelated book matching the same FTS needle
      ctx.deps.db
        .insert(books)
        .values({
          id: crypto.randomUUID(),
          libraryId: defaultLib.id,
          folderId: defaultFolder.id,
          title: 'UniqueNeedle Outsider',
          relativePath: 'book-outsider',
          createdAt: now,
          updatedAt: now,
        })
        .run();
    });
    tx();

    const res = await ctx.app.request(`/api/books?authorId=${authorId}&search=UniqueNeedle`, {
      headers,
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { total: number; items: Array<{ title: string }> };
    expect(body.total).toBe(1);
    expect(body.items.map((b) => b.title)).toEqual(['UniqueNeedle Alpha']);
  });

  it('gates organized/fileMetadataSync filters for non-admins and busts admin ETag on default org config edits', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const listener = await registerUser(ctx.app, 'listener');
    const adminHeaders = { Authorization: `Bearer ${admin.body.accessToken}` };
    const listenerHeaders = { Authorization: `Bearer ${listener.body.accessToken}` };

    const defaultLib = ctx.deps.db.select().from(libraries).get()!;
    const defaultFolder = ctx.deps.db.select().from(libraryFolders).get()!;
    const now = new Date().toISOString();
    ctx.deps.db
      .insert(books)
      .values({
        id: crypto.randomUUID(),
        libraryId: defaultLib.id,
        folderId: defaultFolder.id,
        title: 'Sample Book',
        relativePath: 'Sample Book',
        createdAt: now,
        updatedAt: now,
      })
      .run();

    // Non-admin passing ?organized=true should still receive the book without isOrganized leaked
    const listenerRes = await ctx.app.request('/api/books?organized=true', {
      headers: listenerHeaders,
    });
    expect(listenerRes.status).toBe(200);
    const listenerBody = (await listenerRes.json()) as {
      items: Array<{ isOrganized: boolean | null }>;
    };
    expect(listenerBody.items.length).toBe(1);
    expect(listenerBody.items[0]!.isOrganized).toBeNull();

    // Admin ETag must change when global default org config changes
    const etagRes1 = await ctx.app.request('/api/books', { headers: adminHeaders });
    const etag1 = etagRes1.headers.get('etag');
    expect(etag1).toBeTruthy();

    setDefaultOrganizationConfig(ctx.deps.db, {
      standaloneFolderTemplate: '{author}/{title} ({year})',
      singleFileTemplate: '{title}',
      multiFileTemplate: '{track_number} - {title}',
      groupMultiAuthorSeries: true,
      cleanEmptyFolders: true,
    });

    const etagRes2 = await ctx.app.request('/api/books', {
      headers: { ...adminHeaders, 'If-None-Match': etag1! },
    });
    expect(etagRes2.status).toBe(200);
    expect(etagRes2.headers.get('etag')).not.toBe(etag1);
  });

  it('scopes ensureDefaultLibrary folderId backfill per library and blocks system-dir ancestors', () => {
    ctx = createTestContext();
    const now = new Date().toISOString();
    const secLibId = crypto.randomUUID();
    const secFolderId = crypto.randomUUID();
    const secDir = join(ctx.rootDir, 'lib-b');
    mkdirSync(secDir, { recursive: true });

    ctx.deps.db
      .insert(libraries)
      .values({
        id: secLibId,
        name: 'Lib B',
        icon: 'book',
        displayOrder: 1,
        createdAt: now,
        updatedAt: now,
      })
      .run();
    ctx.deps.db
      .insert(libraryFolders)
      .values({ id: secFolderId, libraryId: secLibId, fullPath: secDir, createdAt: now })
      .run();

    const secBookId = crypto.randomUUID();
    ctx.deps.db
      .insert(books)
      .values({
        id: secBookId,
        libraryId: secLibId,
        folderId: null,
        title: 'Secondary Book',
        relativePath: 'Secondary Book',
        createdAt: now,
        updatedAt: now,
      })
      .run();

    ensureDefaultLibrary(ctx.deps.db, ctx.deps.sqlite, ctx.audiobooksDir);

    const updated = ctx.deps.db.select().from(books).where(eq(books.id, secBookId)).get()!;
    expect(updated.folderId).toBe(secFolderId);

    // Ancestor check: /etc itself and nested /etc/ssl are blocked
    expect(validateLibraryFolderSafety('/etc', [])).toBeTruthy();
    expect(validateLibraryFolderSafety('/etc/ssl', [])).toBeTruthy();
  });
});
