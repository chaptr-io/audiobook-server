import { afterEach, describe, expect, it } from 'bun:test';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { authors, books, narrators, scanRuns, tracks } from '../src/db/schema';
import {
  executeInboxImportItem,
  type InboxPreviewInput,
  type InboxStagedItem,
  InboxValidationError,
  invalidateInboxListingCache,
  loadPersistedInboxScanCache,
  previewInboxItems,
  scanInbox,
  splitInboxFolderItem,
} from '../src/services/inbox';
import { canonicalizeInboxBatchEntities } from '../src/services/inbox/scan';
import {
  createCoverImage,
  createM4bWithChaptersAndCover,
  createMp3Fixture,
} from './helpers/fixtures';
import { createTestContext, registerUser, type TestContext } from './helpers/test-app';

describe('Audiobook Inbox Importer', () => {
  let ctx: TestContext;

  afterEach(() => {
    invalidateInboxListingCache();
    ctx?.cleanup();
  });

  it('enforces admin-only access and rejects inbox paths that do not exist or overlap library folders', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const listener = await registerUser(ctx.app, 'listener');
    const adminHeaders = {
      Authorization: `Bearer ${admin.body.accessToken}`,
      'Content-Type': 'application/json',
    };
    const userHeaders = {
      Authorization: `Bearer ${listener.body.accessToken}`,
      'Content-Type': 'application/json',
    };

    const denied = await ctx.app.request('/api/inbox/config', { headers: userHeaders });
    expect(denied.status).toBe(403);

    // Non-existent path rejected
    const missingRes = await ctx.app.request('/api/inbox/config', {
      method: 'PATCH',
      headers: adminHeaders,
      body: JSON.stringify({ inboxPath: join(ctx.rootDir, 'does-not-exist') }),
    });
    expect(missingRes.status).toBe(400);

    // Exact library folder rejected
    const sameRes = await ctx.app.request('/api/inbox/config', {
      method: 'PATCH',
      headers: adminHeaders,
      body: JSON.stringify({ inboxPath: ctx.audiobooksDir }),
    });
    expect(sameRes.status).toBe(400);

    // Inside library folder rejected
    const insideDir = join(ctx.audiobooksDir, '_inbox');
    mkdirSync(insideDir, { recursive: true });
    const insideRes = await ctx.app.request('/api/inbox/config', {
      method: 'PATCH',
      headers: adminHeaders,
      body: JSON.stringify({ inboxPath: insideDir }),
    });
    expect(insideRes.status).toBe(400);

    // Parent containing library folder rejected
    const parentRes = await ctx.app.request('/api/inbox/config', {
      method: 'PATCH',
      headers: adminHeaders,
      body: JSON.stringify({ inboxPath: ctx.rootDir }),
    });
    expect(parentRes.status).toBe(400);

    // Valid sibling folder accepted
    const validInbox = join(ctx.rootDir, 'inbox');
    mkdirSync(validInbox, { recursive: true });
    const okRes = await ctx.app.request('/api/inbox/config', {
      method: 'PATCH',
      headers: adminHeaders,
      body: JSON.stringify({ inboxPath: validInbox }),
    });
    expect(okRes.status).toBe(200);
    const okBody = (await okRes.json()) as { valid: boolean; inboxPath: string };
    expect(okBody.valid).toBe(true);
    expect(okBody.inboxPath).toBe(validInbox);
  });

  it('scans inbox, runs Audible Quick Match, suggests target libraries by series/author, detects duplicates/conflicts, and imports cleanly', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const authHeaders = { Authorization: `Bearer ${admin.body.accessToken}` };
    const jsonHeaders = { ...authHeaders, 'Content-Type': 'application/json' };

    // Create two libraries: Default "Audiobooks" and "Sci-Fi"
    const libsRes = await ctx.app.request('/api/libraries', { headers: authHeaders });
    const libsBody = (await libsRes.json()) as {
      items: Array<{ id: string; name: string; folders: Array<{ id: string; fullPath: string }> }>;
    };
    const mainLibId = libsBody.items[0]!.id;

    const scifiDir = join(ctx.rootDir, 'scifi-library');
    mkdirSync(scifiDir, { recursive: true });
    const createLibRes = await ctx.app.request('/api/libraries', {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({
        name: 'Sci-Fi',
        icon: 'rocket',
        folders: [{ fullPath: scifiDir }],
      }),
    });
    expect(createLibRes.status).toBe(201);
    const scifiLib = (await createLibRes.json()) as { id: string; folders: Array<{ id: string }> };

    // Seed an existing book in Sci-Fi ("The Final Empire", Series "Mistborn", Author "Brandon Sanderson")
    // and an existing book in Main ("Project Hail Mary", Author "Andy Weir")
    await createM4bWithChaptersAndCover(
      join(
        scifiDir,
        'Brandon Sanderson',
        'Mistborn',
        'Mistborn 01 - The Final Empire',
        'Mistborn 01 - The Final Empire.m4b'
      ),
      ctx.rootDir,
      {
        title: 'The Final Empire',
        artist: 'Brandon Sanderson',
        chapters: [{ title: 'Chapter 1', startMs: 0, endMs: 1000 }],
      }
    );
    writeFileSync(
      join(
        scifiDir,
        'Brandon Sanderson',
        'Mistborn',
        'Mistborn 01 - The Final Empire',
        'metadata.json'
      ),
      JSON.stringify({
        title: 'The Final Empire',
        author: 'Brandon Sanderson',
        series: 'Mistborn',
        seriesIndex: '1',
        asin: 'B002V0QR5G',
      })
    );
    await ctx.deps.scanner.startScan({ libraryId: scifiLib.id }).promise;

    await createM4bWithChaptersAndCover(
      join(ctx.audiobooksDir, 'Andy Weir', 'Project Hail Mary', 'Project Hail Mary.m4b'),
      ctx.rootDir,
      {
        title: 'Project Hail Mary',
        artist: 'Andy Weir',
        chapters: [{ title: 'Chapter 1', startMs: 0, endMs: 1000 }],
      }
    );
    await ctx.deps.scanner.startScan({ libraryId: mainLibId }).promise;

    // Configure inbox folder
    const inboxDir = join(ctx.rootDir, 'inbox');
    mkdirSync(inboxDir, { recursive: true });
    const cfgRes = await ctx.app.request('/api/inbox/config', {
      method: 'PATCH',
      headers: jsonHeaders,
      body: JSON.stringify({
        inboxPath: inboxDir,
        defaultLibraryId: mainLibId,
        autoQuickMatch: true,
      }),
    });
    expect(cfgRes.status).toBe(200);

    // Drop 3 items into the inbox:
    // 1) Folder-based .m4b in nested drop subfolder -> matches Audible "The Well of Ascension" (Mistborn #2) -> suggested Sci-Fi by series!
    await createM4bWithChaptersAndCover(
      join(inboxDir, 'torrents', 'Well of Ascension', 'The Well of Ascension.m4b'),
      ctx.rootDir,
      {
        title: 'The Well of Ascension',
        artist: 'Brandon Sanderson',
        chapters: [{ title: 'Prologue', startMs: 0, endMs: 1500 }],
      }
    );

    // 2) Multi-file mp3 book with CD1/CD2 subfolders -> matches Author "Andy Weir" -> suggested Main by author!
    const artemisDir = join(inboxDir, 'Artemis');
    await createMp3Fixture(join(artemisDir, 'CD1', '01 - Part 1.mp3'), {
      title: 'Part 1',
      album: 'Artemis',
      artist: 'Andy Weir',
      track: '1',
      disc: '1',
    });
    await createMp3Fixture(join(artemisDir, 'CD2', '02 - Part 2.mp3'), {
      title: 'Part 2',
      album: 'Artemis',
      artist: 'Andy Weir',
      track: '2',
      disc: '2',
    });

    // 3) Duplicate book ("The Final Empire") -> should be flagged as duplicate + destination conflict
    await createM4bWithChaptersAndCover(join(inboxDir, 'The Final Empire.m4b'), ctx.rootDir, {
      title: 'The Final Empire',
      artist: 'Brandon Sanderson',
      chapters: [{ title: 'Chapter 1', startMs: 0, endMs: 1000 }],
    });

    // Mock Audible + Audnexus responses
    ctx.deps.fetchFn = async (input) => {
      const url =
        typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('api.audible.com/1.0/catalog/products')) {
        if (
          url.toLowerCase().includes('well+of+ascension') ||
          url.toLowerCase().includes('well%20of%20ascension')
        ) {
          return new Response(
            JSON.stringify({
              products: [
                {
                  asin: 'B002V5H6F4',
                  title: 'The Well of Ascension',
                  authors: [{ name: 'Brandon Sanderson' }],
                  narrators: [{ name: 'Michael Kramer' }],
                  series: [{ title: 'Mistborn', sequence: '2' }],
                  runtime_length_min: 1740,
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response(JSON.stringify({ products: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('api.audnex.us/books/B002V5H6F4')) {
        return new Response(
          JSON.stringify({
            asin: 'B002V5H6F4',
            title: 'The Well of Ascension',
            subtitle: 'Mistborn, Book 2',
            authors: [{ name: 'Brandon Sanderson' }],
            narrators: [{ name: 'Michael Kramer' }],
            seriesPrimary: { name: 'Mistborn', position: '2' },
            publisherName: 'Macmillan Audio',
            releaseDate: '2007-08-21T00:00:00.000Z',
            genres: [{ name: 'Science Fiction & Fantasy', type: 'genre' }],
            language: 'english',
            summary: '<p>Book 2 of Mistborn.</p>',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('{}', { status: 404 });
    };

    const scanRes = await ctx.app.request('/api/inbox/scan', {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({}),
    });
    expect(scanRes.status).toBe(200);
    const scanBody = (await scanRes.json()) as { items: InboxStagedItem[] };
    expect(scanBody.items).toHaveLength(3);

    const well = scanBody.items.find((it) => it.title === 'The Well of Ascension')!;
    expect(well).toBeDefined();
    expect(well.sourceKind).toBe('folder');
    expect(well.matchStatus).toBe('matched');
    expect(well.asin).toBe('B002V5H6F4');
    expect(well.series).toBe('Mistborn');
    expect(well.seriesIndex).toBe('2');
    expect(well.suggestedLibraryId).toBe(scifiLib.id);
    expect(well.suggestionMatchType).toBe('series');
    expect(well.targetRelativePath).toBe(
      'Brandon Sanderson/Mistborn/Mistborn 02 - The Well of Ascension'
    );
    expect(well.tracks[0]!.targetFilename).toBe('Mistborn 02 - The Well of Ascension.m4b');
    expect(well.status).toBe('ready');

    const artemis = scanBody.items.find((it) => it.title === 'Artemis')!;
    expect(artemis).toBeDefined();
    expect(artemis.sourceKind).toBe('folder');
    expect(artemis.trackCount).toBe(2);
    expect(artemis.suggestedLibraryId).toBe(mainLibId);
    expect(artemis.suggestionMatchType).toBe('author');
    expect(artemis.targetRelativePath).toBe('Andy Weir/Artemis');
    expect(artemis.tracks.map((t) => t.targetFilename)).toEqual([
      'Artemis - Part 01.mp3',
      'Artemis - Part 02.mp3',
    ]);
    expect(artemis.status).toBe('ready');

    const dup = scanBody.items.find((it) => it.title === 'The Final Empire')!;
    expect(dup).toBeDefined();
    expect(dup.sourceKind).toBe('file');
    expect(dup.duplicate).not.toBeNull();

    // Preview detects existing-book path collision when targeting an occupied folder
    const existingCollisionRes = await ctx.app.request('/api/inbox/preview', {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({
        items: [{ ...dup, series: 'Mistborn', seriesIndex: '1' }],
      }),
    });
    expect(existingCollisionRes.status).toBe(200);
    const existingCollisionBody = (await existingCollisionRes.json()) as {
      items: InboxStagedItem[];
    };
    expect(existingCollisionBody.items[0]!.status).toBe('conflict');
    expect(existingCollisionBody.items[0]!.conflictReason).toContain('The Final Empire');

    // Preview detects intra-batch collision if two selected items target the exact same manual path
    const previewCollisionRes = await ctx.app.request('/api/inbox/preview', {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({
        items: [
          {
            ...well,
            selected: true,
            targetLibraryId: mainLibId,
            manualTargetRelativePath: 'Shared/SameFolder',
          },
          {
            ...artemis,
            selected: true,
            targetLibraryId: mainLibId,
            manualTargetRelativePath: 'Shared/SameFolder',
          },
        ],
      }),
    });
    expect(previewCollisionRes.status).toBe(200);
    const previewCollisionBody = (await previewCollisionRes.json()) as { items: InboxStagedItem[] };
    expect(previewCollisionBody.items.every((it) => it.status === 'conflict')).toBe(true);

    const scanRunsBeforeImport = ctx.deps.db.select().from(scanRuns).all().length;

    // Import the 2 ready items (Well of Ascension & Artemis)
    const importRes = await ctx.app.request('/api/inbox/import', {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({ items: [well, artemis] }),
    });
    expect(importRes.status).toBe(202);
    const importJob = (await importRes.json()) as { jobId: string };

    const finishedJob = await ctx.deps.batchJobs.waitForJob(importJob.jobId);
    expect(finishedJob?.status).toBe('completed');
    expect(finishedJob?.succeededCount).toBe(2);
    expect(finishedJob?.failedCount).toBe(0);

    // Targeted indexing must NOT trigger a full-library scan run
    expect(ctx.deps.db.select().from(scanRuns).all().length).toBe(scanRunsBeforeImport);

    // Verify files moved to target library folders, renamed per templates, and metadata.json written
    const wellDestDir = join(
      scifiDir,
      'Brandon Sanderson',
      'Mistborn',
      'Mistborn 02 - The Well of Ascension'
    );
    expect(existsSync(join(wellDestDir, 'Mistborn 02 - The Well of Ascension.m4b'))).toBe(true);
    expect(existsSync(join(wellDestDir, 'metadata.json'))).toBe(true);
    const wellMeta = JSON.parse(readFileSync(join(wellDestDir, 'metadata.json'), 'utf8')) as {
      asin: string;
      series: string[];
    };
    expect(wellMeta.asin).toBe('B002V5H6F4');
    expect(wellMeta.series).toEqual(['Mistborn #2']);

    const artemisDestDir = join(ctx.audiobooksDir, 'Andy Weir', 'Artemis');
    expect(existsSync(join(artemisDestDir, 'Artemis - Part 01.mp3'))).toBe(true);
    expect(existsSync(join(artemisDestDir, 'Artemis - Part 02.mp3'))).toBe(true);
    expect(existsSync(join(artemisDestDir, 'metadata.json'))).toBe(true);

    // Verify empty inbox subfolders cleaned up, while inbox root itself still exists
    expect(existsSync(inboxDir)).toBe(true);
    expect(existsSync(join(inboxDir, 'torrents'))).toBe(false);
    expect(existsSync(artemisDir)).toBe(false);

    // Verify post-import scan indexed both books in their target libraries
    const importedWell = ctx.deps.db.select().from(books).where(eq(books.asin, 'B002V5H6F4')).get();
    expect(importedWell).toBeDefined();
    expect(importedWell!.libraryId).toBe(scifiLib.id);

    const importedArtemis = ctx.deps.db
      .select()
      .from(books)
      .where(eq(books.title, 'Artemis'))
      .get();
    expect(importedArtemis).toBeDefined();
    expect(importedArtemis!.libraryId).toBe(mainLibId);
    const artemisTracks = ctx.deps.db
      .select()
      .from(tracks)
      .where(eq(tracks.bookId, importedArtemis!.id))
      .all();
    expect(artemisTracks).toHaveLength(2);

    // Verify batch job item results preserve staged ID in bookId and expose importedBookId
    const wellResult = finishedJob?.results.find((r) => r.bookId === well.id);
    expect(wellResult).toBeDefined();
    expect(wellResult?.status).toBe('succeeded');
    expect(wellResult?.importedBookId).toBe(importedWell!.id);

    const artemisResult = finishedJob?.results.find((r) => r.bookId === artemis.id);
    expect(artemisResult).toBeDefined();
    expect(artemisResult?.status).toBe('succeeded');
    expect(artemisResult?.importedBookId).toBe(importedArtemis!.id);
  });

  it('routes books via library-named inbox subfolders, ordered custom rules, and automatic genre/tag affinity', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const authHeaders = { Authorization: `Bearer ${admin.body.accessToken}` };
    const jsonHeaders = { ...authHeaders, 'Content-Type': 'application/json' };

    const libsRes = await ctx.app.request('/api/libraries', { headers: authHeaders });
    const libsBody = (await libsRes.json()) as {
      items: Array<{ id: string; name: string }>;
    };
    const defaultLibId = libsBody.items[0]!.id;

    const scifiDir = join(ctx.rootDir, 'lib-scifi');
    const nonfictionDir = join(ctx.rootDir, 'lib-nonfiction');
    mkdirSync(scifiDir, { recursive: true });
    mkdirSync(nonfictionDir, { recursive: true });

    const scifiLib = (await (
      await ctx.app.request('/api/libraries', {
        method: 'POST',
        headers: jsonHeaders,
        body: JSON.stringify({ name: 'Sci-Fi', icon: 'rocket', folders: [{ fullPath: scifiDir }] }),
      })
    ).json()) as { id: string };

    const nfLib = (await (
      await ctx.app.request('/api/libraries', {
        method: 'POST',
        headers: jsonHeaders,
        body: JSON.stringify({
          name: 'Non-Fiction',
          icon: 'book',
          folders: [{ fullPath: nonfictionDir }],
        }),
      })
    ).json()) as { id: string };

    // Seed Sci-Fi with LitRPG + shared "Audiobooks" tag, and Non-Fiction with History/Biography + shared "Audiobooks" tag
    for (let i = 1; i <= 2; i++) {
      await createM4bWithChaptersAndCover(
        join(scifiDir, `Author S${i}`, `LitRPG Book ${i}`, `LitRPG Book ${i}.m4b`),
        ctx.rootDir,
        {
          title: `LitRPG Book ${i}`,
          artist: `Author S${i}`,
          chapters: [{ title: 'Ch 1', startMs: 0, endMs: 1000 }],
        }
      );
      writeFileSync(
        join(scifiDir, `Author S${i}`, `LitRPG Book ${i}`, 'metadata.json'),
        JSON.stringify({
          title: `LitRPG Book ${i}`,
          author: `Author S${i}`,
          genres: ['LitRPG', 'Science Fiction'],
          tags: ['Audiobooks'],
        })
      );

      await createM4bWithChaptersAndCover(
        join(nonfictionDir, `Author N${i}`, `History Book ${i}`, `History Book ${i}.m4b`),
        ctx.rootDir,
        {
          title: `History Book ${i}`,
          artist: `Author N${i}`,
          chapters: [{ title: 'Ch 1', startMs: 0, endMs: 1000 }],
        }
      );
      writeFileSync(
        join(nonfictionDir, `Author N${i}`, `History Book ${i}`, 'metadata.json'),
        JSON.stringify({
          title: `History Book ${i}`,
          author: `Author N${i}`,
          genres: ['History', 'Biography'],
          tags: ['Audiobooks'],
        })
      );
    }
    await ctx.deps.scanner.startScan({ libraryId: scifiLib.id }).promise;
    await ctx.deps.scanner.startScan({ libraryId: nfLib.id }).promise;

    const inboxDir = join(ctx.rootDir, 'inbox');
    mkdirSync(inboxDir, { recursive: true });

    // Configure inbox with ordered custom routing rules:
    // 1) Disabled rule (must be skipped)
    // 2) Narrator "Ray Porter" -> Sci-Fi
    // 3) Keyword "Memoir" -> Non-Fiction
    const cfgRes = await ctx.app.request('/api/inbox/config', {
      method: 'PATCH',
      headers: jsonHeaders,
      body: JSON.stringify({
        inboxPath: inboxDir,
        defaultLibraryId: defaultLibId,
        autoQuickMatch: false,
        routingRules: [
          {
            id: 'rule-disabled',
            libraryId: defaultLibId,
            field: 'narrator',
            pattern: 'Ray Porter',
            enabled: false,
          },
          {
            id: 'rule-narrator',
            libraryId: scifiLib.id,
            field: 'narrator',
            pattern: 'Ray Porter',
            enabled: true,
          },
          {
            id: 'rule-subtitle-galactic',
            libraryId: nfLib.id,
            field: 'subtitle',
            pattern: 'Galactic',
            enabled: true,
          },
          {
            id: 'rule-title-chronicle',
            libraryId: scifiLib.id,
            field: 'title',
            pattern: 'Chronicle',
            enabled: true,
          },
          {
            id: 'rule-subtitle-chronicle',
            libraryId: nfLib.id,
            field: 'subtitle',
            pattern: 'Chronicle',
            enabled: true,
          },
          {
            id: 'rule-keyword',
            libraryId: nfLib.id,
            field: 'keyword',
            pattern: 'Memoir',
            enabled: true,
          },
        ],
      }),
    });
    expect(cfgRes.status).toBe(200);

    // 1) Subfolder drop: inbox/Sci-Fi/Nested/Subfolder Book -> matches "Sci-Fi" subfolder even though title has "Memoir"
    const scifiDropDir = join(inboxDir, 'Sci-Fi');
    await createM4bWithChaptersAndCover(
      join(scifiDropDir, 'Nested', 'Subfolder Memoir', 'Subfolder Memoir.m4b'),
      ctx.rootDir,
      {
        title: 'Subfolder Memoir',
        artist: 'Brand New Author A',
        chapters: [{ title: 'Ch 1', startMs: 0, endMs: 1000 }],
      }
    );

    // 2) Custom rule match by narrator ("Ray Porter" -> Sci-Fi)
    await createM4bWithChaptersAndCover(
      join(inboxDir, 'Rule Narrator Book', 'Rule Narrator Book.m4b'),
      ctx.rootDir,
      {
        title: 'Rule Narrator Book',
        artist: 'Brand New Author B',
        chapters: [{ title: 'Ch 1', startMs: 0, endMs: 1000 }],
      }
    );
    writeFileSync(
      join(inboxDir, 'Rule Narrator Book', 'metadata.json'),
      JSON.stringify({
        title: 'Rule Narrator Book',
        author: 'Brand New Author B',
        narrator: 'Ray Porter',
      })
    );

    // 3) Automatic genre affinity match for brand-new author ("LitRPG" + shared "Audiobooks" -> Sci-Fi)
    await createM4bWithChaptersAndCover(
      join(inboxDir, 'Genre Affinity Book', 'Genre Affinity Book.m4b'),
      ctx.rootDir,
      {
        title: 'Genre Affinity Book',
        artist: 'Brand New Author C',
        chapters: [{ title: 'Ch 1', startMs: 0, endMs: 1000 }],
      }
    );
    writeFileSync(
      join(inboxDir, 'Genre Affinity Book', 'metadata.json'),
      JSON.stringify({
        title: 'Genre Affinity Book',
        author: 'Brand New Author C',
        genres: ['LitRPG'],
        tags: ['Audiobooks'],
      })
    );

    // 4) Shared ambiguous tag only ("Audiobooks") -> falls back to defaultLibId
    await createM4bWithChaptersAndCover(
      join(inboxDir, 'Ambiguous Tag Book', 'Ambiguous Tag Book.m4b'),
      ctx.rootDir,
      {
        title: 'Ambiguous Tag Book',
        artist: 'Brand New Author D',
        chapters: [{ title: 'Ch 1', startMs: 0, endMs: 1000 }],
      }
    );
    writeFileSync(
      join(inboxDir, 'Ambiguous Tag Book', 'metadata.json'),
      JSON.stringify({
        title: 'Ambiguous Tag Book',
        author: 'Brand New Author D',
        tags: ['Audiobooks'],
      })
    );

    // 5) Custom rule match by title ("Chronicle" -> Sci-Fi; must not match subtitle rule "Galactic")
    await createM4bWithChaptersAndCover(
      join(inboxDir, 'Galactic Chronicle', 'Galactic Chronicle.m4b'),
      ctx.rootDir,
      {
        title: 'Galactic Chronicle',
        artist: 'Brand New Author E',
        chapters: [{ title: 'Ch 1', startMs: 0, endMs: 1000 }],
      }
    );
    writeFileSync(
      join(inboxDir, 'Galactic Chronicle', 'metadata.json'),
      JSON.stringify({
        title: 'Galactic Chronicle',
        subtitle: 'Volume One',
        author: 'Brand New Author E',
      })
    );

    // 6) Custom rule match by subtitle ("Chronicle" -> Non-Fiction; must not match title rule "Chronicle")
    await createM4bWithChaptersAndCover(
      join(inboxDir, 'Orbit Notes', 'Orbit Notes.m4b'),
      ctx.rootDir,
      {
        title: 'Orbit Notes',
        artist: 'Brand New Author F',
        chapters: [{ title: 'Ch 1', startMs: 0, endMs: 1000 }],
      }
    );
    writeFileSync(
      join(inboxDir, 'Orbit Notes', 'metadata.json'),
      JSON.stringify({
        title: 'Orbit Notes',
        subtitle: 'A Space Chronicle',
        author: 'Brand New Author F',
      })
    );

    const scanRes = await ctx.app.request('/api/inbox/scan', {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({ autoQuickMatch: false }),
    });
    expect(scanRes.status).toBe(200);
    const scanBody = (await scanRes.json()) as { items: InboxStagedItem[] };
    expect(scanBody.items).toHaveLength(6);

    const byTitle = new Map(scanBody.items.map((it) => [it.title, it]));

    const subfolderItem = byTitle.get('Subfolder Memoir')!;
    expect(subfolderItem.suggestionMatchType).toBe('subfolder');
    expect(subfolderItem.suggestedLibraryId).toBe(scifiLib.id);

    const ruleItem = byTitle.get('Rule Narrator Book')!;
    expect(ruleItem.suggestionMatchType).toBe('rule');
    expect(ruleItem.suggestedLibraryId).toBe(scifiLib.id);
    expect(ruleItem.suggestionReason).toContain('Ray Porter');

    const titleRuleItem = byTitle.get('Galactic Chronicle')!;
    expect(titleRuleItem.suggestionMatchType).toBe('rule');
    expect(titleRuleItem.suggestedLibraryId).toBe(scifiLib.id);
    expect(titleRuleItem.suggestionReason).toContain('title');
    expect(titleRuleItem.suggestionReason).toContain('Chronicle');

    const subtitleRuleItem = byTitle.get('Orbit Notes')!;
    expect(subtitleRuleItem.suggestionMatchType).toBe('rule');
    expect(subtitleRuleItem.suggestedLibraryId).toBe(nfLib.id);
    expect(subtitleRuleItem.suggestionReason).toContain('subtitle');
    expect(subtitleRuleItem.suggestionReason).toContain('Chronicle');

    const genreItem = byTitle.get('Genre Affinity Book')!;
    expect(genreItem.suggestionMatchType).toBe('genre');
    expect(genreItem.suggestedLibraryId).toBe(scifiLib.id);

    const ambiguousItem = byTitle.get('Ambiguous Tag Book')!;
    expect(ambiguousItem.suggestionMatchType).toBe('default');
    expect(ambiguousItem.suggestedLibraryId).toBe(defaultLibId);

    // Import the subfolder book and verify inbox/Sci-Fi/ is preserved while Nested/ is cleaned up
    const importRes = await ctx.app.request('/api/inbox/import', {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({ items: [subfolderItem] }),
    });
    expect(importRes.status).toBe(202);
    const importJob = (await importRes.json()) as { jobId: string };
    const finished = await ctx.deps.batchJobs.waitForJob(importJob.jobId);
    expect(finished?.status).toBe('completed');
    expect(finished?.succeededCount).toBe(1);

    expect(existsSync(scifiDropDir)).toBe(true);
    expect(existsSync(join(scifiDropDir, 'Nested'))).toBe(false);
    expect(
      existsSync(join(scifiDir, 'Brand New Author A', 'Subfolder Memoir', 'Subfolder Memoir.m4b'))
    ).toBe(true);
  });

  it('supports async inbox scan start/result endpoints and emits live scan and import telemetry', async () => {
    ctx = createTestContext();

    const inboxDir = join(ctx.rootDir, 'inbox');
    mkdirSync(inboxDir, { recursive: true });

    const admin = await registerUser(ctx.app, 'admin');
    const token = admin.body.accessToken;

    const jsonHeaders = {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    };

    const libsRes = await ctx.app.request('/api/libraries', {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(libsRes.status).toBe(200);
    const libsBody = (await libsRes.json()) as { items: Array<{ id: string }> };
    const defaultLibId = libsBody.items[0]!.id;

    await ctx.app.request('/api/inbox/config', {
      method: 'PATCH',
      headers: jsonHeaders,
      body: JSON.stringify({
        inboxPath: inboxDir,
        defaultLibraryId: defaultLibId,
        autoQuickMatch: false,
      }),
    });

    // 204 before any async scan has completed (without jobId)
    const emptyResultRes = await ctx.app.request('/api/inbox/scan/result', {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(emptyResultRes.status).toBe(204);

    // 404 when requesting a specific unknown jobId
    const unknownJobRes = await ctx.app.request(
      '/api/inbox/scan/result?jobId=00000000-0000-4000-8000-000000000000',
      {
        headers: { Authorization: `Bearer ${token}` },
      }
    );
    expect(unknownJobRes.status).toBe(404);

    await createM4bWithChaptersAndCover(
      join(inboxDir, 'Async Scan Book', 'Chapter 01.m4b'),
      ctx.rootDir,
      {
        title: 'Async Scan Book',
        artist: 'Async Author',
        chapters: [{ title: 'Ch 1', startMs: 0, endMs: 1000 }],
      }
    );

    const emittedScanEvents: Array<{ kind: string; stage?: string | null; percent: number }> = [];
    const emittedImportEvents: Array<{
      kind: string;
      stage?: string | null;
      transferredBytes?: number | null;
      totalBytes?: number | null;
    }> = [];
    const unsubscribe = ctx.deps.events.subscribe((ev) => {
      if (ev.type === 'batch_progress') {
        if (ev.job.kind === 'inbox_scan') {
          emittedScanEvents.push({
            kind: ev.job.kind,
            stage: ev.job.stage,
            percent: ev.job.percent,
          });
        } else if (ev.job.kind === 'import') {
          emittedImportEvents.push({
            kind: ev.job.kind,
            stage: ev.job.stage,
            transferredBytes: ev.job.transferredBytes,
            totalBytes: ev.job.totalBytes,
          });
        }
      }
    });

    try {
      const startRes = await ctx.app.request('/api/inbox/scan/start', {
        method: 'POST',
        headers: jsonHeaders,
        body: JSON.stringify({ autoQuickMatch: false }),
      });
      expect(startRes.status).toBe(202);
      const startedJob = (await startRes.json()) as { jobId: string; kind: string };
      expect(startedJob.kind).toBe('inbox_scan');

      const finishedScan = await ctx.deps.batchJobs.waitForJob(startedJob.jobId);
      expect(finishedScan?.status).toBe('completed');
      expect(finishedScan?.percent).toBe(100);
      expect(finishedScan?.succeededCount).toBe(1);
      expect(emittedScanEvents.some((e) => e.stage === 'Probing audio files')).toBe(true);
      expect(emittedScanEvents.some((e) => e.stage === 'Computing destinations')).toBe(true);

      const resultRes = await ctx.app.request(`/api/inbox/scan/result?jobId=${startedJob.jobId}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      expect(resultRes.status).toBe(200);
      const scanBody = (await resultRes.json()) as { items: InboxStagedItem[] };
      expect(scanBody.items).toHaveLength(1);
      expect(scanBody.items[0]!.title).toBe('Async Scan Book');

      const importRes = await ctx.app.request('/api/inbox/import', {
        method: 'POST',
        headers: jsonHeaders,
        body: JSON.stringify({ items: scanBody.items }),
      });
      expect(importRes.status).toBe(202);
      const importJob = (await importRes.json()) as { jobId: string };
      const finishedImport = await ctx.deps.batchJobs.waitForJob(importJob.jobId);
      expect(finishedImport?.status).toBe('completed');
      expect(finishedImport?.stage).toBeNull();
      expect(
        emittedImportEvents.some((e) => e.stage === 'Moving files' && (e.totalBytes ?? 0) > 0)
      ).toBe(true);
      expect(emittedImportEvents.some((e) => e.stage === 'Indexing into library')).toBe(true);
    } finally {
      unsubscribe();
    }
  });

  it('returns lightweight inbox book count for admins and enforces admin-only access', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const listener = await registerUser(ctx.app, 'listener');
    const adminHeaders = { Authorization: `Bearer ${admin.body.accessToken}` };
    const adminJsonHeaders = { ...adminHeaders, 'Content-Type': 'application/json' };
    const userHeaders = { Authorization: `Bearer ${listener.body.accessToken}` };

    // Non-admin is forbidden
    const forbiddenRes = await ctx.app.request('/api/inbox/count', { headers: userHeaders });
    expect(forbiddenRes.status).toBe(403);

    // Unconfigured inbox
    const unconfiguredRes = await ctx.app.request('/api/inbox/count', { headers: adminHeaders });
    expect(unconfiguredRes.status).toBe(200);
    expect(await unconfiguredRes.json()).toEqual({
      count: 0,
      configured: false,
      valid: false,
    });

    // Empty configured inbox
    const inboxDir = join(ctx.rootDir, 'inbox');
    mkdirSync(inboxDir, { recursive: true });
    const cfgRes = await ctx.app.request('/api/inbox/config', {
      method: 'PATCH',
      headers: adminJsonHeaders,
      body: JSON.stringify({ inboxPath: inboxDir }),
    });
    expect(cfgRes.status).toBe(200);

    const emptyRes = await ctx.app.request('/api/inbox/count', { headers: adminHeaders });
    expect(emptyRes.status).toBe(200);
    expect(await emptyRes.json()).toEqual({
      count: 0,
      configured: true,
      valid: true,
    });

    // Multi-track folder book, standalone file, and subfolder drop book -> 3 books
    const multiTrackDir = join(inboxDir, 'Folder Book');
    mkdirSync(multiTrackDir, { recursive: true });
    await createMp3Fixture(join(multiTrackDir, '01.mp3'), { title: 'Track 1' });
    await createMp3Fixture(join(multiTrackDir, '02.mp3'), { title: 'Track 2' });
    await createM4bWithChaptersAndCover(join(inboxDir, 'Standalone Book.m4b'), ctx.rootDir, {
      title: 'Standalone Book',
      artist: 'Author',
      chapters: [{ title: 'Chapter 1', startMs: 0, endMs: 1000 }],
    });
    const subfolderBookDir = join(inboxDir, 'Sci-Fi', 'Dune');
    mkdirSync(subfolderBookDir, { recursive: true });
    await createMp3Fixture(join(subfolderBookDir, '01.mp3'), { title: 'Dune' });
    invalidateInboxListingCache();

    const populatedRes = await ctx.app.request('/api/inbox/count', { headers: adminHeaders });
    expect(populatedRes.status).toBe(200);
    expect(await populatedRes.json()).toEqual({
      count: 3,
      configured: true,
      valid: true,
    });
  });

  it('invalidates stale cached scan results when inbox contents change and prunes imported items', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const token = admin.body.accessToken;
    const headers = { Authorization: `Bearer ${token}` };
    const jsonHeaders = { ...headers, 'Content-Type': 'application/json' };

    const libDir = join(ctx.rootDir, 'library');
    const inboxDir = join(ctx.rootDir, 'inbox');
    mkdirSync(libDir, { recursive: true });
    mkdirSync(inboxDir, { recursive: true });

    await ctx.app.request('/api/libraries', {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({ name: 'Main Library', folderPaths: [libDir] }),
    });

    await ctx.app.request('/api/inbox/config', {
      method: 'PATCH',
      headers: jsonHeaders,
      body: JSON.stringify({ inboxPath: inboxDir }),
    });

    const bookADir = join(inboxDir, 'Book A');
    mkdirSync(bookADir, { recursive: true });
    await createMp3Fixture(join(bookADir, '01.mp3'), {
      title: 'Book A',
      album: 'Book A',
      artist: 'Author A',
    });

    // Run initial scan
    const start1 = await ctx.app.request('/api/inbox/scan/start', {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({ autoQuickMatch: false }),
    });
    expect(start1.status).toBe(202);
    const job1 = (await start1.json()) as { jobId: string };
    await ctx.deps.batchJobs.waitForJob(job1.jobId);

    // Fresh cache without jobId returns 200
    const freshRes = await ctx.app.request('/api/inbox/scan/result', { headers });
    expect(freshRes.status).toBe(200);
    const freshBody = (await freshRes.json()) as { items: InboxStagedItem[] };
    expect(freshBody.items).toHaveLength(1);

    // Add a second book on disk -> cached result without jobId becomes stale (204)
    const bookBDir = join(inboxDir, 'Book B');
    mkdirSync(bookBDir, { recursive: true });
    await createMp3Fixture(join(bookBDir, '01.mp3'), {
      title: 'Book B',
      album: 'Book B',
      artist: 'Author B',
    });
    invalidateInboxListingCache();

    const staleRes = await ctx.app.request('/api/inbox/scan/result', { headers });
    expect(staleRes.status).toBe(204);

    // Re-scan to pick up both books
    const start2 = await ctx.app.request('/api/inbox/scan/start', {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({ autoQuickMatch: false }),
    });
    expect(start2.status).toBe(202);
    const job2 = (await start2.json()) as { jobId: string };
    await ctx.deps.batchJobs.waitForJob(job2.jobId);

    const bothRes = await ctx.app.request('/api/inbox/scan/result', { headers });
    expect(bothRes.status).toBe(200);
    const bothBody = (await bothRes.json()) as { items: InboxStagedItem[] };
    expect(bothBody.items).toHaveLength(2);

    // Import Book A -> Book A is pruned from the cached scan result, leaving only Book B
    const bookAItem = bothBody.items.find((it) => it.title === 'Book A')!;
    const importRes = await ctx.app.request('/api/inbox/import', {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({ items: [bookAItem] }),
    });
    expect(importRes.status).toBe(202);
    const importJob = (await importRes.json()) as { jobId: string };
    await ctx.deps.batchJobs.waitForJob(importJob.jobId);

    const afterImportRes = await ctx.app.request('/api/inbox/scan/result', { headers });
    expect(afterImportRes.status).toBe(200);
    const afterImportBody = (await afterImportRes.json()) as { items: InboxStagedItem[] };
    expect(afterImportBody.items).toHaveLength(1);
    expect(afterImportBody.items[0]!.title).toBe('Book B');
  });

  it('flags colliding track filenames as conflicts without renaming, skips colliding companions without renaming, detects ISBN/swapped-author/missing/intra-batch duplicates, and rolls back aborted track moves', async () => {
    ctx = createTestContext();

    const inboxDir = join(ctx.rootDir, 'inbox');
    mkdirSync(inboxDir, { recursive: true });

    const admin = await registerUser(ctx.app, 'admin');
    const token = admin.body.accessToken;
    const jsonHeaders = {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    };

    const libsRes = await ctx.app.request('/api/libraries', {
      headers: { Authorization: `Bearer ${token}` },
    });
    const libsBody = (await libsRes.json()) as {
      items: Array<{ id: string; folders: Array<{ id: string }> }>;
    };
    const defaultLibId = libsBody.items[0]!.id;
    const defaultFolderId = libsBody.items[0]!.folders[0]!.id;

    // Disable audio file renaming so duplicate track disambiguation is exercised
    const { books, libraries } = await import('../src/db/schema');
    const { eq } = await import('drizzle-orm');
    ctx.deps.db
      .update(libraries)
      .set({ organizationConfigJson: JSON.stringify({ renameAudioFiles: false }) })
      .where(eq(libraries.id, defaultLibId))
      .run();

    await ctx.app.request('/api/inbox/config', {
      method: 'PATCH',
      headers: jsonHeaders,
      body: JSON.stringify({
        inboxPath: inboxDir,
        defaultLibraryId: defaultLibId,
        autoQuickMatch: false,
      }),
    });

    // Seed an active DB book with ISBN + two authors, and a missing DB book with ASIN
    const now = new Date().toISOString();
    ctx.deps.db
      .insert(books)
      .values([
        {
          id: 'existing-isbn-book',
          libraryId: defaultLibId,
          folderId: defaultFolderId,
          relativePath: 'Author A/ISBN Book',
          title: 'Coauthored Novel',
          author: 'Author A, Author B',
          isbn: '978-0-123456-78-9',
          durationSec: 100,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: 'missing-asin-book',
          libraryId: defaultLibId,
          folderId: defaultFolderId,
          relativePath: 'Offline Author/Missing Book',
          title: 'Missing Book',
          author: 'Offline Author',
          asin: 'B00MISSING1',
          durationSec: 100,
          missingAt: now,
          createdAt: now,
          updatedAt: now,
        },
      ])
      .run();

    // Preview tests: track disambiguation loop, ISBN match, swapped author order, missing book, intra-batch duplicate
    const idTracks = '11111111-1111-4111-8111-111111111111';
    const idIsbn = '22222222-2222-4222-8222-222222222222';
    const idSwapped = '33333333-3333-4333-8333-333333333333';
    const idMissing = '44444444-4444-4444-8444-444444444444';
    const idBatch1 = '55555555-5555-4555-8555-555555555555';
    const idBatch2 = '66666666-6666-4666-8666-666666666666';

    const previewRes = await ctx.app.request('/api/inbox/preview', {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({
        items: [
          {
            id: idTracks,
            sourceRelativePath: 'MultiDisc',
            sourceKind: 'folder',
            selected: true,
            title: 'Multi Disc Book',
            authors: ['Some Author'],
            narrators: [],
            targetLibraryId: defaultLibId,
            targetFolderId: defaultFolderId,
            tracks: [
              {
                filename: 'Chapter 1 (2).mp3',
                sourceRelativePath: 'MultiDisc/Disc1/Chapter 1 (2).mp3',
                durationSec: 10,
                sizeBytes: 100,
              },
              {
                filename: 'Chapter 1.mp3',
                sourceRelativePath: 'MultiDisc/Disc1/Chapter 1.mp3',
                durationSec: 10,
                sizeBytes: 100,
              },
              {
                filename: 'Chapter 1.mp3',
                sourceRelativePath: 'MultiDisc/Disc2/Chapter 1.mp3',
                durationSec: 10,
                sizeBytes: 100,
              },
            ],
          },
          {
            id: idIsbn,
            sourceRelativePath: 'IsbnCopy',
            sourceKind: 'folder',
            selected: true,
            title: 'Different Title Edition',
            authors: ['Other Author'],
            narrators: [],
            isbn: '9780123456789',
            targetLibraryId: defaultLibId,
            targetFolderId: defaultFolderId,
            tracks: [
              {
                filename: '01.mp3',
                sourceRelativePath: 'IsbnCopy/01.mp3',
                durationSec: 10,
                sizeBytes: 100,
              },
            ],
          },
          {
            id: idSwapped,
            sourceRelativePath: 'SwappedCopy',
            sourceKind: 'folder',
            selected: true,
            title: 'Coauthored Novel',
            authors: ['Author B', 'Author A'],
            narrators: [],
            targetLibraryId: defaultLibId,
            targetFolderId: defaultFolderId,
            manualTargetRelativePath: 'Custom/Coauthored Novel',
            tracks: [
              {
                filename: '01.mp3',
                sourceRelativePath: 'SwappedCopy/01.mp3',
                durationSec: 10,
                sizeBytes: 100,
              },
            ],
          },
          {
            id: idMissing,
            sourceRelativePath: 'MissingCopy',
            sourceKind: 'folder',
            selected: true,
            title: 'Missing Book Copy',
            authors: ['Offline Author'],
            narrators: [],
            asin: 'b00missing1',
            targetLibraryId: defaultLibId,
            targetFolderId: defaultFolderId,
            manualTargetRelativePath: 'Custom/Missing Book Copy',
            tracks: [
              {
                filename: '01.mp3',
                sourceRelativePath: 'MissingCopy/01.mp3',
                durationSec: 10,
                sizeBytes: 100,
              },
            ],
          },
          {
            id: idBatch1,
            sourceRelativePath: 'Batch1',
            sourceKind: 'folder',
            selected: true,
            title: 'Fresh Batch Book',
            authors: ['Batch Author'],
            narrators: [],
            asin: 'B00BATCH999',
            targetLibraryId: defaultLibId,
            targetFolderId: defaultFolderId,
            manualTargetRelativePath: 'Batch/Copy 1',
            tracks: [
              {
                filename: '01.mp3',
                sourceRelativePath: 'Batch1/01.mp3',
                durationSec: 10,
                sizeBytes: 100,
              },
            ],
          },
          {
            id: idBatch2,
            sourceRelativePath: 'Batch2',
            sourceKind: 'folder',
            selected: true,
            title: 'Fresh Batch Book',
            authors: ['Batch Author'],
            narrators: [],
            asin: 'B00BATCH999',
            targetLibraryId: defaultLibId,
            targetFolderId: defaultFolderId,
            manualTargetRelativePath: 'Batch/Copy 2',
            tracks: [
              {
                filename: '01.mp3',
                sourceRelativePath: 'Batch2/01.mp3',
                durationSec: 10,
                sizeBytes: 100,
              },
            ],
          },
        ],
      }),
    });
    expect(previewRes.status).toBe(200);
    const previewBody = (await previewRes.json()) as { items: InboxStagedItem[] };
    const byId = new Map(previewBody.items.map((it) => [it.id, it]));

    // 1. Duplicate track filenames keep original names and flag a preview conflict instead of renaming
    expect(byId.get(idTracks)!.tracks.map((t) => t.targetFilename)).toEqual([
      'Chapter 1 (2).mp3',
      'Chapter 1.mp3',
      'Chapter 1.mp3',
    ]);
    expect(byId.get(idTracks)!.status).toBe('conflict');
    expect(byId.get(idTracks)!.conflictReason).toContain('Duplicate target track filename');

    // 2. ISBN duplicate detected
    expect(byId.get(idIsbn)!.duplicate?.bookId).toBe('existing-isbn-book');
    expect(byId.get(idIsbn)!.duplicate?.reason).toContain('ISBN');

    // 3. Swapped author order duplicate detected
    expect(byId.get(idSwapped)!.duplicate?.bookId).toBe('existing-isbn-book');

    // 4. Missing book duplicate detected with "(currently missing)"
    expect(byId.get(idMissing)!.duplicate?.bookId).toBe('missing-asin-book');
    expect(byId.get(idMissing)!.duplicate?.reason).toContain('currently missing');

    // 5. Intra-batch duplicate detected symmetrically on both items even with different target paths
    expect(byId.get(idBatch1)!.duplicate?.reason).toContain('inbox batch');
    expect(byId.get(idBatch1)!.duplicate?.peerItemId).toBe(idBatch2);
    expect(byId.get(idBatch1)!.duplicate?.libraryId).toBeNull();
    expect(byId.get(idBatch1)!.duplicate?.libraryName).toBeNull();
    expect(byId.get(idBatch2)!.duplicate?.reason).toContain('inbox batch');
    expect(byId.get(idBatch2)!.duplicate?.peerItemId).toBe(idBatch1);
    expect(byId.get(idBatch2)!.duplicate?.libraryId).toBeNull();
    expect(byId.get(idBatch2)!.duplicate?.libraryName).toBeNull();

    // 5b. Identical untagged files under different names detected via quick file fingerprint
    const fpBytes = Buffer.alloc(1024, 0x42);
    writeFileSync(join(inboxDir, 'MysteryOne.m4b'), fpBytes);
    writeFileSync(join(inboxDir, 'TotallyDifferentName.m4b'), fpBytes);
    const idFp1 = '77777777-7777-4777-8777-777777777777';
    const idFp2 = '88888888-8888-4888-8888-888888888888';
    const fpPreviewRes = await ctx.app.request('/api/inbox/preview', {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({
        items: [
          {
            id: idFp1,
            sourceRelativePath: 'MysteryOne.m4b',
            sourceKind: 'file',
            selected: true,
            title: 'Mystery One',
            authors: [],
            narrators: [],
            targetLibraryId: defaultLibId,
            targetFolderId: defaultFolderId,
            tracks: [
              {
                filename: 'MysteryOne.m4b',
                sourceRelativePath: 'MysteryOne.m4b',
                durationSec: 10,
                sizeBytes: 1024,
              },
            ],
          },
          {
            id: idFp2,
            sourceRelativePath: 'TotallyDifferentName.m4b',
            sourceKind: 'file',
            selected: true,
            title: 'Totally Different Name',
            authors: [],
            narrators: [],
            targetLibraryId: defaultLibId,
            targetFolderId: defaultFolderId,
            tracks: [
              {
                filename: 'TotallyDifferentName.m4b',
                sourceRelativePath: 'TotallyDifferentName.m4b',
                durationSec: 10,
                sizeBytes: 1024,
              },
            ],
          },
        ],
      }),
    });
    expect(fpPreviewRes.status).toBe(200);
    const fpBody = (await fpPreviewRes.json()) as { items: InboxStagedItem[] };
    const fpById = new Map(fpBody.items.map((it) => [it.id, it]));
    expect(fpById.get(idFp1)!.duplicate?.reason).toContain('Identical audio file content');
    expect(fpById.get(idFp2)!.duplicate?.reason).toContain('Identical audio file content');

    // 6. Companion file collision disambiguation during import
    const compBookDir = join(inboxDir, 'CompBook');
    mkdirSync(join(compBookDir, 'Disc1'), { recursive: true });
    mkdirSync(join(compBookDir, 'Disc2'), { recursive: true });
    await createMp3Fixture(join(compBookDir, 'Disc1', '01.mp3'), {
      title: 'Comp Book',
      album: 'Comp Book',
      artist: 'Comp Author',
    });
    writeFileSync(join(compBookDir, 'Disc1', 'notes.txt'), 'disc 1 notes');
    writeFileSync(join(compBookDir, 'Disc2', 'notes.txt'), 'disc 2 notes');

    const scanRes = await ctx.app.request('/api/inbox/scan', {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({ autoQuickMatch: false }),
    });
    expect(scanRes.status).toBe(200);
    const scanBody = (await scanRes.json()) as { items: InboxStagedItem[] };
    const compItem = scanBody.items.find((it) => it.title === 'Comp Book')!;
    const importRes = await ctx.app.request('/api/inbox/import', {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({ items: [compItem] }),
    });
    expect(importRes.status).toBe(202);
    const importJob = (await importRes.json()) as { jobId: string };
    const finished = await ctx.deps.batchJobs.waitForJob(importJob.jobId);
    expect(finished?.status).toBe('completed');

    const destCompDir = join(ctx.audiobooksDir, compItem.targetRelativePath);
    expect(existsSync(join(destCompDir, 'notes.txt'))).toBe(true);
    expect(existsSync(join(destCompDir, 'notes (2).txt'))).toBe(false);
  });

  it('transitions to Quick Matching immediately after probing completes before the first Audible lookup resolves', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const jsonHeaders = {
      Authorization: `Bearer ${admin.body.accessToken}`,
      'Content-Type': 'application/json',
    };

    const inboxDir = join(ctx.rootDir, 'inbox');
    mkdirSync(inboxDir, { recursive: true });
    await ctx.app.request('/api/inbox/config', {
      method: 'PATCH',
      headers: jsonHeaders,
      body: JSON.stringify({ inboxPath: inboxDir, autoQuickMatch: true }),
    });

    const book1Dir = join(inboxDir, 'First Book');
    const book2Dir = join(inboxDir, 'Second Book');
    mkdirSync(book1Dir, { recursive: true });
    mkdirSync(book2Dir, { recursive: true });
    await createMp3Fixture(join(book1Dir, '01.mp3'), {
      title: 'First Book',
      album: 'First Book',
      artist: 'Author One',
    });
    await createMp3Fixture(join(book2Dir, '01.mp3'), {
      title: 'Second Book',
      album: 'Second Book',
      artist: 'Author Two',
    });

    const { scanInbox } = await import('../src/services/inbox');
    const updates: Array<{
      stage: string;
      completedBooks: number;
      totalBooks: number;
      percent: number;
    }> = [];
    let audibleResolved = false;
    let sawMatchingBeforeAudibleResolved = false;

    const mockFetch = (async () => {
      await new Promise((resolve) => setTimeout(resolve, 40));
      audibleResolved = true;
      return new Response(JSON.stringify({ products: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as unknown as typeof fetch;

    let sawPartialBeforeAudibleResolved = false;
    const partialCounts: number[] = [];

    await scanInbox(
      { config: ctx.deps.config, db: ctx.deps.db, fetchFn: mockFetch },
      {
        autoQuickMatch: true,
        onPartialResult: (partial) => {
          partialCounts.push(partial.items.length);
          if (!audibleResolved && partial.items.length > 0) {
            sawPartialBeforeAudibleResolved = true;
          }
        },
        onProgress: (u) => {
          updates.push({
            stage: u.stage,
            completedBooks: u.completedBooks,
            totalBooks: u.totalBooks,
            percent: u.percent,
          });
          if (u.stage === 'Quick Matching' && !audibleResolved) {
            sawMatchingBeforeAudibleResolved = true;
          }
        },
      }
    );

    expect(sawMatchingBeforeAudibleResolved).toBe(true);
    expect(sawPartialBeforeAudibleResolved).toBe(true);
    expect(partialCounts.some((count) => count === 2)).toBe(true);
    expect(
      updates.some(
        (u) => u.stage === 'Quick Matching' && u.completedBooks === 0 && u.percent === 55
      )
    ).toBe(true);

    const probingUpdates = updates.filter((u) => u.stage === 'Probing audio files');
    expect(probingUpdates.every((u) => u.percent < 55)).toBe(true);

    const matchingUpdates = updates.filter((u) => u.stage === 'Quick Matching');
    for (let i = 1; i < matchingUpdates.length; i++) {
      expect(matchingUpdates[i]!.completedBooks).toBeGreaterThanOrEqual(
        matchingUpdates[i - 1]!.completedBooks
      );
    }
    expect(matchingUpdates[matchingUpdates.length - 1]?.completedBooks).toBe(2);
  });

  it('supports explicit external providers and auto fallback on GET /api/inbox/audible-search', async () => {
    const requestedUrls: string[] = [];
    const customFetch = async (input: string | URL | Request): Promise<Response> => {
      const url = typeof input === 'string' ? input : input.toString();
      requestedUrls.push(url);
      if (url.includes('audible')) {
        return new Response(
          JSON.stringify({
            products: [
              {
                asin: 'B01K5Q6VWO',
                title: 'Arcanum Unbounded: The Cosmere Collection',
                authors: [{ name: 'Brandon Sanderson' }],
              },
            ],
          }),
          {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          }
        );
      }
      if (url.includes('openlibrary.org/search.json')) {
        return new Response(
          JSON.stringify({
            docs: [
              {
                key: '/works/OL12345W',
                title: 'Dragonsteel Prime',
                author_name: ['Brandon Sanderson'],
                first_publish_year: 2024,
                isbn: ['9781938570421'],
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(JSON.stringify({ items: [], results: [], docs: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    };

    ctx = createTestContext();
    ctx.deps.fetchFn = customFetch;
    const admin = await registerUser(ctx.app, 'admin');
    const headers = { Authorization: `Bearer ${admin.body.accessToken}` };

    // Explicit provider=open_library bypasses Audible and returns Open Library results
    const olRes = await ctx.app.request(
      '/api/inbox/audible-search?title=Dragonsteel+Prime&author=Brandon+Sanderson&provider=open_library',
      { headers }
    );
    expect(olRes.status).toBe(200);
    const olBody = (await olRes.json()) as {
      items: Array<{ title: string; source: string }>;
    };
    expect(olBody.items.length).toBeGreaterThan(0);
    expect(olBody.items[0]?.title).toBe('Dragonsteel Prime');
    expect(olBody.items[0]?.source).toBe('open_library');
    expect(requestedUrls.some((u) => u.includes('audible'))).toBe(false);

    // provider=auto falls back to enabled external providers when Audible returns 0 results
    requestedUrls.length = 0;
    const autoRes = await ctx.app.request(
      '/api/inbox/audible-search?title=Dragonsteel+Prime&author=Brandon+Sanderson&provider=auto',
      { headers }
    );
    expect(autoRes.status).toBe(200);
    const autoBody = (await autoRes.json()) as {
      items: Array<{ title: string; source: string }>;
      searchInfo: { fallbackUsed: boolean };
    };
    expect(requestedUrls.some((u) => u.includes('audible'))).toBe(true);
    expect(autoBody.items.length).toBeGreaterThan(0);
    expect(autoBody.items[0]?.source).toBe('open_library');
    expect(autoBody.searchInfo.fallbackUsed).toBe(true);
  });

  it('re-runs previewInboxItems when serving cached GET /api/inbox/scan-result', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const headers = { Authorization: `Bearer ${admin.body.accessToken}` };
    const jsonHeaders = { ...headers, 'Content-Type': 'application/json' };

    const libsRes = await ctx.app.request('/api/libraries', { headers });
    const libsBody = (await libsRes.json()) as {
      items: Array<{ id: string; folders: Array<{ id: string }> }>;
    };
    const mainLibId = libsBody.items[0]!.id;

    const inboxDir = join(ctx.rootDir, 'inbox-cached');
    mkdirSync(inboxDir, { recursive: true });
    const cfgRes = await ctx.app.request('/api/inbox/config', {
      method: 'PATCH',
      headers: jsonHeaders,
      body: JSON.stringify({
        inboxPath: inboxDir,
        defaultLibraryId: mainLibId,
        autoQuickMatch: false,
      }),
    });
    expect(cfgRes.status).toBe(200);

    await createMp3Fixture(join(inboxDir, 'Alloy MP3', '01.mp3'), {
      title: 'The Alloy of Law',
      album: 'The Alloy of Law',
      artist: 'Brandon Sanderson',
    });
    await createM4bWithChaptersAndCover(
      join(inboxDir, 'Alloy M4B', 'The Alloy of Law.m4b'),
      ctx.rootDir,
      {
        title: 'The Alloy of Law',
        artist: 'Brandon Sanderson',
        chapters: [{ title: 'Chapter 1', startMs: 0, endMs: 1000 }],
      }
    );

    const scanJobRes = await ctx.app.request('/api/inbox/scan/start', {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({ autoQuickMatch: false }),
    });
    expect(scanJobRes.status).toBe(202);
    const scanJob = (await scanJobRes.json()) as { jobId: string };
    await ctx.deps.batchJobs.waitForJob(scanJob.jobId);

    const initialRes = await ctx.app.request(`/api/inbox/scan/result?jobId=${scanJob.jobId}`, {
      headers,
    });
    expect(initialRes.status).toBe(200);
    const initialBody = (await initialRes.json()) as {
      items: Array<{
        id: string;
        sourceRelativePath: string;
        duplicate: { reason: string } | null;
      }>;
    };

    // Simulate a stale cached scan result with both duplicates selected before format-diff enrichment
    const staleItems = initialBody.items.map((it) => ({
      ...it,
      selected: true,
      duplicate: it.duplicate
        ? { ...it.duplicate, reason: 'Duplicate title & author in this inbox batch' }
        : null,
    }));
    ctx.deps.batchJobs.updateLatestInboxScanItems(staleItems as never);

    const res = await ctx.app.request('/api/inbox/scan/result', { headers });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      items: Array<{ sourceRelativePath: string; duplicate: { reason: string } | null }>;
    };
    const mp3 = body.items.find((it) => it.sourceRelativePath === 'Alloy MP3');
    const m4b = body.items.find((it) => it.sourceRelativePath === 'Alloy M4B');
    expect(mp3?.duplicate?.reason).toContain('(different format: .mp3 vs .m4b)');
    expect(m4b?.duplicate?.reason).toContain('(different format: .m4b vs .mp3)');
  });

  it('serves local folder covers and rejects path traversal on GET /api/inbox/cover', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const headers = { Authorization: `Bearer ${admin.body.accessToken}` };
    const jsonHeaders = { ...headers, 'Content-Type': 'application/json' };

    const inboxDir = join(ctx.rootDir, 'inbox');
    const bookDir = join(inboxDir, 'Warbreaker');
    const emptyDir = join(inboxDir, 'NoCoverBook');
    mkdirSync(bookDir, { recursive: true });
    mkdirSync(emptyDir, { recursive: true });

    await ctx.app.request('/api/inbox/config', {
      method: 'PATCH',
      headers: jsonHeaders,
      body: JSON.stringify({ inboxPath: inboxDir }),
    });

    // Minimal valid 1x1 PNG
    const pngBytes = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
      'base64'
    );
    writeFileSync(join(bookDir, 'cover.png'), pngBytes);

    const okRes = await ctx.app.request('/api/inbox/cover?sourceRelativePath=Warbreaker', {
      headers,
    });
    expect(okRes.status).toBe(200);
    expect(okRes.headers.get('content-type')).toBe('image/png');
    expect((await okRes.arrayBuffer()).byteLength).toBe(pngBytes.byteLength);

    const missingRes = await ctx.app.request('/api/inbox/cover?sourceRelativePath=NoCoverBook', {
      headers,
    });
    expect(missingRes.status).toBe(404);

    const traversalRes = await ctx.app.request(
      '/api/inbox/cover?sourceRelativePath=../../etc/passwd',
      { headers }
    );
    expect(traversalRes.status).toBe(400);
  });

  it('splits a multi-file inbox folder via POST /api/inbox/split and rejects invalid paths', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const headers = { Authorization: `Bearer ${admin.body.accessToken}` };
    const jsonHeaders = { ...headers, 'Content-Type': 'application/json' };

    const inboxDir = join(ctx.rootDir, 'inbox');
    const bundleDir = join(inboxDir, 'Author Name', 'Series Pack');
    mkdirSync(bundleDir, { recursive: true });
    await createMp3Fixture(join(bundleDir, 'Book 01 - First Quest.mp3'), {
      title: 'First Quest',
      artist: 'Author Name',
      album: 'First Quest',
    });
    await createMp3Fixture(join(bundleDir, 'Book 02 - Second Quest.mp3'), {
      title: 'Second Quest',
      artist: 'Author Name',
      album: 'Second Quest',
    });

    await ctx.app.request('/api/inbox/config', {
      method: 'PATCH',
      headers: jsonHeaders,
      body: JSON.stringify({ inboxPath: inboxDir, autoQuickMatch: false }),
    });

    const initialScanRes = await ctx.app.request('/api/inbox/scan', {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({ autoQuickMatch: false }),
    });
    expect(initialScanRes.status).toBe(200);

    const splitRes = await ctx.app.request('/api/inbox/split/start', {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({
        sourceRelativePath: 'Author Name/Series Pack',
        trackRelativePaths: [
          'Author Name/Series Pack/Book 01 - First Quest.mp3',
          'Author Name/Series Pack/Book 02 - Second Quest.mp3',
        ],
        autoQuickMatch: false,
      }),
    });
    expect(splitRes.status).toBe(202);
    const splitJob = (await splitRes.json()) as { jobId: string };
    const splitDone = await ctx.deps.batchJobs.waitForJob(splitJob.jobId);
    expect(splitDone?.status).toBe('completed');
    const splitResultRes = await ctx.app.request('/api/inbox/scan/result', {
      headers,
    });
    expect(splitResultRes.status).toBe(200);
    const splitBody = (await splitResultRes.json()) as {
      items: Array<{
        sourceKind: string;
        sourceRelativePath: string;
        title: string;
        trackCount: number;
        folderAnomaly: unknown;
      }>;
    };
    expect(splitBody.items).toHaveLength(2);
    expect(splitBody.items.every((it) => it.sourceKind === 'file')).toBe(true);
    expect(splitBody.items.every((it) => it.trackCount === 1)).toBe(true);
    expect(splitBody.items.every((it) => it.folderAnomaly === null)).toBe(true);
    expect(splitBody.items.map((it) => it.title)).toEqual(['First Quest', 'Second Quest']);

    // Rejects path traversal
    const traversalRes = await ctx.app.request('/api/inbox/split/start', {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({
        sourceRelativePath: '../outside',
        trackRelativePaths: ['../outside/a.mp3', '../outside/b.mp3'],
      }),
    });
    expect(traversalRes.status).toBe(202);
    const traversalJob = (await traversalRes.json()) as { jobId: string };
    const traversalDone = await ctx.deps.batchJobs.waitForJob(traversalJob.jobId);
    expect(traversalDone?.status).toBe('failed');

    // Rejects track outside the stated folder
    const outsideTrackRes = await ctx.app.request('/api/inbox/split/start', {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({
        sourceRelativePath: 'Author Name/Series Pack',
        trackRelativePaths: [
          'Author Name/Series Pack/Book 01 - First Quest.mp3',
          'OtherFolder/Other.mp3',
        ],
      }),
    });
    expect(outsideTrackRes.status).toBe(202);
    const outsideTrackJob = (await outsideTrackRes.json()) as { jobId: string };
    const outsideTrackDone = await ctx.deps.batchJobs.waitForJob(outsideTrackJob.jobId);
    expect(outsideTrackDone?.status).toBe('failed');
  });

  it('rolls back moved tracks, restores rewritten CUE snapshots, preserves deferred inbox deletions, and honors AbortSignal on executeInboxImportItem failure', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const headers = { Authorization: `Bearer ${admin.body.accessToken}` };
    const jsonHeaders = { ...headers, 'Content-Type': 'application/json' };

    const libsRes = await ctx.app.request('/api/libraries', { headers });
    const libsBody = (await libsRes.json()) as {
      items: Array<{ id: string; folders: Array<{ id: string }> }>;
    };
    const defaultLibId = libsBody.items[0]!.id;
    const defaultFolderId = libsBody.items[0]!.folders[0]!.id;

    const inboxDir = join(ctx.rootDir, 'inbox');
    const srcBookDir = join(inboxDir, 'RollbackFolder');
    mkdirSync(srcBookDir, { recursive: true });

    const track1Abs = join(srcBookDir, 'orig-01.mp3');
    const track2Abs = join(srcBookDir, 'orig-02.mp3');
    await createMp3Fixture(track1Abs, {
      durationSec: 1.0,
      frequency: 440,
      title: 'Part 1',
      album: 'Rollback Novel',
      artist: 'Rollback Author',
    });
    await createMp3Fixture(track2Abs, {
      durationSec: 1.0,
      frequency: 520,
      title: 'Part 2',
      album: 'Rollback Novel',
      artist: 'Rollback Author',
    });
    const track1Bytes = readFileSync(track1Abs);
    const track2Bytes = readFileSync(track2Abs);

    const origCue =
      'TITLE "Rollback Novel"\nFILE "orig-01.mp3" MP3\n  TRACK 01 AUDIO\n    INDEX 01 00:00:00\n';
    const cueAbs = join(srcBookDir, 'Rollback Novel.cue');
    const origMetaAbs = join(srcBookDir, 'metadata.json');
    const origCoverAbs = join(srcBookDir, 'cover.jpg');
    writeFileSync(cueAbs, origCue, 'utf8');
    writeFileSync(origMetaAbs, JSON.stringify({ title: 'Original Inbox Sidecar' }), 'utf8');
    await createCoverImage(origCoverAbs, 'navy');
    const origCoverBytes = readFileSync(origCoverAbs);

    // Remote cover bytes served by mocked fetchFn so cover.jpg enters deferredDeleteCoverPaths
    const remoteCoverPath = join(ctx.rootDir, 'remote-cover.jpg');
    await createCoverImage(remoteCoverPath, 'gold');
    const remoteCoverBytes = readFileSync(remoteCoverPath);
    const mockFetch = (async () =>
      new Response(new Uint8Array(remoteCoverBytes), {
        status: 200,
        headers: { 'Content-Type': 'image/jpeg' },
      })) as unknown as typeof fetch;

    await ctx.app.request('/api/inbox/config', {
      method: 'PATCH',
      headers: jsonHeaders,
      body: JSON.stringify({
        inboxPath: inboxDir,
        defaultLibraryId: defaultLibId,
        autoQuickMatch: false,
      }),
    });

    const scanRes = await ctx.app.request('/api/inbox/scan', {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({ autoQuickMatch: false }),
    });
    expect(scanRes.status).toBe(200);
    const scanBody = (await scanRes.json()) as { items: InboxStagedItem[] };
    const staged = scanBody.items[0]!;
    expect(staged.tracks).toHaveLength(2);

    // Ensure tracks rename so CUE rewriting + snapshot restoration are exercised
    const stagedWithCoverAndRenames: InboxStagedItem = {
      ...staged,
      targetLibraryId: defaultLibId,
      targetFolderId: defaultFolderId,
      targetRelativePath: 'Rollback Author/Rollback Novel',
      coverUrl: 'https://m.media-amazon.com/images/I/test-cover.jpg',
      matchedSource: 'audible:us',
      tracks: [
        { ...staged.tracks[0]!, targetFilename: 'Renamed 01.mp3' },
        { ...staged.tracks[1]!, targetFilename: 'Renamed 02.mp3' },
      ],
    };

    // 1. Pre-aborted AbortSignal throws AbortError immediately without moving any files
    const abortedController = new AbortController();
    abortedController.abort();
    await expect(
      executeInboxImportItem(
        { config: ctx.deps.config, db: ctx.deps.db, fetchFn: mockFetch },
        {
          inboxPath: inboxDir,
          item: stagedWithCoverAndRenames,
          signal: abortedController.signal,
        }
      )
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(existsSync(track1Abs)).toBe(true);
    expect(existsSync(track2Abs)).toBe(true);

    // 2. Failure in onAfterMove triggers full rollback:
    //    - moved tracks & CUE return to inbox
    //    - rewritten CUE content is restored from snapshot
    //    - newly created target sidecar metadata.json & remote cover are removed
    //    - deferred deletions (inbox metadata.json & inbox cover.jpg) are preserved untouched
    await expect(
      executeInboxImportItem(
        { config: ctx.deps.config, db: ctx.deps.db, fetchFn: mockFetch },
        {
          inboxPath: inboxDir,
          item: stagedWithCoverAndRenames,
          onAfterMove: async () => {
            throw new Error('Simulated post-move DB indexing failure');
          },
        }
      )
    ).rejects.toThrow('Simulated post-move DB indexing failure');

    expect(existsSync(track1Abs)).toBe(true);
    expect(existsSync(track2Abs)).toBe(true);
    expect(readFileSync(track1Abs).equals(track1Bytes)).toBe(true);
    expect(readFileSync(track2Abs).equals(track2Bytes)).toBe(true);

    // CUE file moved back to inbox AND restored to original un-rewritten FILE reference
    expect(existsSync(cueAbs)).toBe(true);
    expect(readFileSync(cueAbs, 'utf8')).toBe(origCue);

    // Deferred inbox deletions were preserved because onAfterMove threw before deletion ran
    expect(existsSync(origMetaAbs)).toBe(true);
    expect(JSON.parse(readFileSync(origMetaAbs, 'utf8'))).toEqual({
      title: 'Original Inbox Sidecar',
    });
    expect(existsSync(origCoverAbs)).toBe(true);
    expect(readFileSync(origCoverAbs).equals(origCoverBytes)).toBe(true);

    // Target directory and newly written sidecars were cleaned up
    expect(existsSync(join(ctx.audiobooksDir, 'Rollback Author', 'Rollback Novel'))).toBe(false);
  });

  it('expands inbox/split.ts: autoQuickMatch with mocked fetchFn, scan-cache replacement, <2 tracks 400, missing track 404, and split-to-import E2E', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const headers = { Authorization: `Bearer ${admin.body.accessToken}` };
    const jsonHeaders = { ...headers, 'Content-Type': 'application/json' };

    const inboxDir = join(ctx.rootDir, 'inbox');
    const bundleDir = join(inboxDir, 'Split Author', 'Duology Bundle');
    mkdirSync(bundleDir, { recursive: true });
    await createMp3Fixture(join(bundleDir, '01 - Dawn Star.mp3'), {
      durationSec: 1.5,
      title: 'Dawn Star',
      artist: 'Split Author',
      album: 'Dawn Star',
    });
    await createMp3Fixture(join(bundleDir, '02 - Dusk Moon.mp3'), {
      durationSec: 1.5,
      title: 'Dusk Moon',
      artist: 'Split Author',
      album: 'Dusk Moon',
    });

    ctx.deps.fetchFn = (async (input: string | URL | Request) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('audible')) {
        const isDusk = url.toLowerCase().includes('dusk');
        const product = isDusk
          ? {
              asin: 'B0SPLIT002',
              title: 'Dusk Moon',
              authors: [{ name: 'Split Author' }],
              narrators: [{ name: 'Voice Actor' }],
              series: [{ title: 'Celestial Duology', sequence: '2' }],
              product_images: { '500': 'https://m.media-amazon.com/images/I/dusk.jpg' },
            }
          : {
              asin: 'B0SPLIT001',
              title: 'Dawn Star',
              authors: [{ name: 'Split Author' }],
              narrators: [{ name: 'Voice Actor' }],
              series: [{ title: 'Celestial Duology', sequence: '1' }],
              product_images: { '500': 'https://m.media-amazon.com/images/I/dawn.jpg' },
            };
        return new Response(JSON.stringify({ products: [product] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ products: [], items: [], docs: [], results: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    await ctx.app.request('/api/inbox/config', {
      method: 'PATCH',
      headers: jsonHeaders,
      body: JSON.stringify({ inboxPath: inboxDir, autoQuickMatch: false }),
    });

    // Seed persisted scan cache with the collapsed folder first
    const initialScanRes = await ctx.app.request('/api/inbox/scan', {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({ autoQuickMatch: false }),
    });
    expect(initialScanRes.status).toBe(200);
    const cacheBefore = loadPersistedInboxScanCache(ctx.deps.db);
    expect(cacheBefore?.items).toHaveLength(1);
    expect(cacheBefore?.items[0]!.sourceRelativePath).toBe('Split Author/Duology Bundle');
    expect(cacheBefore?.fingerprints['Split Author/Duology Bundle']).toBeTruthy();

    // < 2 tracks returns 400 (HTTP schema validation & service deduplication check)
    const oneTrackRes = await ctx.app.request('/api/inbox/split/start', {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({
        sourceRelativePath: 'Split Author/Duology Bundle',
        trackRelativePaths: ['Split Author/Duology Bundle/01 - Dawn Star.mp3'],
      }),
    });
    expect(oneTrackRes.status).toBe(400);

    await expect(
      splitInboxFolderItem(
        { config: ctx.deps.config, db: ctx.deps.db, fetchFn: ctx.deps.fetchFn },
        {
          sourceRelativePath: 'Split Author/Duology Bundle',
          trackRelativePaths: [
            'Split Author/Duology Bundle/01 - Dawn Star.mp3',
            'Split Author/Duology Bundle/01 - Dawn Star.mp3',
          ],
          autoQuickMatch: false,
        }
      )
    ).rejects.toBeInstanceOf(InboxValidationError);

    // Missing track fails the split job
    const missingTrackRes = await ctx.app.request('/api/inbox/split/start', {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({
        sourceRelativePath: 'Split Author/Duology Bundle',
        trackRelativePaths: [
          'Split Author/Duology Bundle/01 - Dawn Star.mp3',
          'Split Author/Duology Bundle/99 - Missing.mp3',
        ],
        autoQuickMatch: false,
      }),
    });
    expect(missingTrackRes.status).toBe(202);
    const missingTrackJob = (await missingTrackRes.json()) as { jobId: string };
    const missingTrackDone = await ctx.deps.batchJobs.waitForJob(missingTrackJob.jobId);
    expect(missingTrackDone?.status).toBe('failed');

    // Split with autoQuickMatch: true using mocked fetchFn
    const splitRes = await ctx.app.request('/api/inbox/split/start', {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({
        sourceRelativePath: 'Split Author/Duology Bundle',
        trackRelativePaths: [
          'Split Author/Duology Bundle/01 - Dawn Star.mp3',
          'Split Author/Duology Bundle/02 - Dusk Moon.mp3',
        ],
        autoQuickMatch: true,
      }),
    });
    expect(splitRes.status).toBe(202);
    const splitJob = (await splitRes.json()) as { jobId: string };
    const splitDone = await ctx.deps.batchJobs.waitForJob(splitJob.jobId);
    expect(splitDone?.status).toBe('completed');
    const splitResultRes = await ctx.app.request('/api/inbox/scan/result', {
      headers,
    });
    expect(splitResultRes.status).toBe(200);
    const splitBody = (await splitResultRes.json()) as { items: InboxStagedItem[] };
    expect(splitBody.items).toHaveLength(2);
    expect(splitBody.items.every((it) => it.sourceKind === 'file')).toBe(true);
    expect(splitBody.items.map((it) => it.asin)).toEqual(['B0SPLIT001', 'B0SPLIT002']);
    expect(splitBody.items.every((it) => it.matchedMethod === 'quick')).toBe(true);
    expect(splitBody.items.every((it) => it.matchStatus === 'matched')).toBe(true);
    expect(splitBody.items.map((it) => it.seriesIndex)).toEqual(['1', '2']);

    // Persisted scan cache replaced collapsed folder item with the 2 file items & dropped old fingerprint
    const cacheAfter = loadPersistedInboxScanCache(ctx.deps.db);
    expect(cacheAfter?.items).toHaveLength(2);
    expect(cacheAfter?.items.every((it) => it.sourceKind === 'file')).toBe(true);
    expect(cacheAfter?.fingerprints['Split Author/Duology Bundle']).toBeUndefined();

    // End-to-end import of the split sourceKind: 'file' items into the library
    const importRes = await ctx.app.request('/api/inbox/import', {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({
        items: splitBody.items.map((it) => ({ ...it, coverUrl: null, selected: true })),
      }),
    });
    expect(importRes.status).toBe(202);
    const importJob = (await importRes.json()) as { jobId: string };
    const importDone = await ctx.deps.batchJobs.waitForJob(importJob.jobId);
    expect(importDone?.status).toBe('completed');
    expect(importDone?.succeededCount).toBe(2);

    const libraryBooks = (await (await ctx.app.request('/api/books', { headers })).json()) as {
      items: Array<{ title: string; series: string | null; asin: string | null }>;
    };
    expect(libraryBooks.items.map((b) => b.title).sort((a, b) => a.localeCompare(b))).toEqual([
      'Dawn Star',
      'Dusk Moon',
    ]);
    expect(libraryBooks.items.map((b) => b.asin ?? '').sort((a, b) => a.localeCompare(b))).toEqual([
      'B0SPLIT001',
      'B0SPLIT002',
    ]);
    expect(existsSync(bundleDir)).toBe(false);
  });

  it('detects folderAnomaly during scanInbox and preserves folderAnomaly through previewInboxItems', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const headers = { Authorization: `Bearer ${admin.body.accessToken}` };
    const jsonHeaders = { ...headers, 'Content-Type': 'application/json' };

    const inboxDir = join(ctx.rootDir, 'inbox');
    const anomalyDir = join(inboxDir, 'Long Author', 'Collapsed Trilogy');
    mkdirSync(anomalyDir, { recursive: true });

    // Build a fast 60s silent AAC chunk and stream-copy concat x95 (~95 min > 90 min M4B threshold)
    const segPath = join(ctx.rootDir, 'silent-60s.m4a');
    const segProc = Bun.spawnSync([
      'ffmpeg',
      '-y',
      '-v',
      'error',
      '-f',
      'lavfi',
      '-i',
      'anullsrc=r=8000:cl=mono',
      '-t',
      '60',
      '-c:a',
      'aac',
      '-b:a',
      '8k',
      segPath,
    ]);
    expect(segProc.exitCode).toBe(0);

    const concatListPath = join(ctx.rootDir, 'long-concat.txt');
    writeFileSync(
      concatListPath,
      `${Array.from({ length: 95 }, () => `file '${segPath}'`).join('\n')}\n`,
      'utf8'
    );

    const makeLongM4b = (outPath: string, title: string) => {
      const proc = Bun.spawnSync([
        'ffmpeg',
        '-y',
        '-v',
        'error',
        '-f',
        'concat',
        '-safe',
        '0',
        '-i',
        concatListPath,
        '-c:a',
        'copy',
        '-metadata',
        `title=${title}`,
        '-metadata',
        'artist=Long Author',
        '-f',
        'ipod',
        outPath,
      ]);
      expect(proc.exitCode).toBe(0);
    };

    makeLongM4b(join(anomalyDir, 'First Long Novel.m4b'), 'First Long Novel');
    makeLongM4b(join(anomalyDir, 'Second Long Novel.m4b'), 'Second Long Novel');
    // Generic folder cover causes groupFilesIntoBooks to collapse the two M4Bs into a single folder
    await createCoverImage(join(anomalyDir, 'cover.jpg'), 'blue');

    await ctx.app.request('/api/inbox/config', {
      method: 'PATCH',
      headers: jsonHeaders,
      body: JSON.stringify({ inboxPath: inboxDir, autoQuickMatch: false }),
    });

    const scanned = await scanInbox(
      { config: ctx.deps.config, db: ctx.deps.db },
      { autoQuickMatch: false }
    );
    expect(scanned.items).toHaveLength(1);
    const flagged = scanned.items[0]!;
    expect(flagged.folderAnomaly).not.toBeNull();
    expect(flagged.folderAnomaly?.kind).toBe('multiple_books');
    expect(flagged.folderAnomaly?.trackCount).toBe(2);

    // Direct previewInboxItems preserves folderAnomaly
    const rePreviewed = previewInboxItems({ config: ctx.deps.config, db: ctx.deps.db }, [flagged]);
    expect(rePreviewed[0]!.folderAnomaly).toEqual(flagged.folderAnomaly);

    // HTTP POST /api/inbox/preview also preserves folderAnomaly
    const httpPreviewRes = await ctx.app.request('/api/inbox/preview', {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({ items: [flagged] }),
    });
    expect(httpPreviewRes.status).toBe(200);
    const httpPreview = (await httpPreviewRes.json()) as { items: InboxStagedItem[] };
    expect(httpPreview.items[0]!.folderAnomaly).toEqual(flagged.folderAnomaly);
  });

  it('captures embeddedMetadata snapshot during scan, preserves it on preview, and serves GET /api/inbox/file-metadata', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const headers = { Authorization: `Bearer ${admin.body.accessToken}` };
    const jsonHeaders = { ...headers, 'Content-Type': 'application/json' };

    const inboxDir = join(ctx.rootDir, 'inbox');
    const bookDir = join(inboxDir, 'EmbeddedTestBook');
    mkdirSync(bookDir, { recursive: true });
    await createMp3Fixture(join(bookDir, 'track-01.mp3'), {
      durationSec: 1.0,
      frequency: 440,
      title: 'Embedded Novel Title',
      album: 'Embedded Novel Title',
      artist: 'Original File Author',
    });

    await ctx.app.request('/api/inbox/config', {
      method: 'PATCH',
      headers: jsonHeaders,
      body: JSON.stringify({ inboxPath: inboxDir, autoQuickMatch: false }),
    });

    const scanned = await scanInbox(
      { config: ctx.deps.config, db: ctx.deps.db },
      { autoQuickMatch: false }
    );
    expect(scanned.items).toHaveLength(1);
    const item = scanned.items[0]!;
    expect(item.embeddedMetadata).not.toBeNull();
    expect(item.embeddedMetadata?.title).toBe('Embedded Novel Title');
    expect(item.embeddedMetadata?.authors).toEqual(['Original File Author']);
    expect(item.embeddedMetadata?.hasSidecar).toBe(false);

    // Editing staged metadata and running preview preserves the original embeddedMetadata snapshot
    const edited: InboxStagedItem = {
      ...item,
      title: 'Matched Title Override',
      authors: ['Matched Author'],
    };
    const httpPreviewRes = await ctx.app.request('/api/inbox/preview', {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({ items: [edited] }),
    });
    expect(httpPreviewRes.status).toBe(200);
    const httpPreview = (await httpPreviewRes.json()) as { items: InboxStagedItem[] };
    expect(httpPreview.items[0]!.title).toBe('Matched Title Override');
    expect(httpPreview.items[0]!.embeddedMetadata?.title).toBe('Embedded Novel Title');
    expect(httpPreview.items[0]!.embeddedMetadata?.authors).toEqual(['Original File Author']);

    // On-demand GET /api/inbox/file-metadata returns audio info, parsed tags, and rawTags
    const metaRes = await ctx.app.request(
      `/api/inbox/file-metadata?path=${encodeURIComponent('EmbeddedTestBook/track-01.mp3')}`,
      { headers }
    );
    expect(metaRes.status).toBe(200);
    const metaBody = (await metaRes.json()) as {
      relativePath: string;
      filename: string;
      codec: string | null;
      parsed: { album: string | null; artist: string | null; title: string | null };
      rawTags: Record<string, string>;
    };
    expect(metaBody.relativePath).toBe('EmbeddedTestBook/track-01.mp3');
    expect(metaBody.filename).toBe('track-01.mp3');
    expect(metaBody.parsed.album).toBe('Embedded Novel Title');
    expect(metaBody.parsed.artist).toBe('Original File Author');
    expect(Object.keys(metaBody.rawTags).length).toBeGreaterThan(0);

    // Rejects path traversal
    const traversalRes = await ctx.app.request(
      `/api/inbox/file-metadata?path=${encodeURIComponent('../outside.mp3')}`,
      { headers }
    );
    expect(traversalRes.status).toBe(400);

    // Returns 404 for missing file inside inbox
    const missingRes = await ctx.app.request(
      `/api/inbox/file-metadata?path=${encodeURIComponent('EmbeddedTestBook/missing.mp3')}`,
      { headers }
    );
    expect(missingRes.status).toBe(404);
  });

  it('serves staged EPUB files via GET /api/inbox/ebook with auth, ETag, and path-safety checks', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const listener = await registerUser(ctx.app, 'listener');
    const adminHeaders = { Authorization: `Bearer ${admin.body.accessToken}` };
    const listenerHeaders = { Authorization: `Bearer ${listener.body.accessToken}` };
    const jsonHeaders = { ...adminHeaders, 'Content-Type': 'application/json' };

    const inboxDir = join(ctx.rootDir, 'inbox');
    const bookDir = join(inboxDir, 'Author', 'Book');
    const recycleDir = join(inboxDir, '.recycle-bin');
    mkdirSync(bookDir, { recursive: true });
    mkdirSync(recycleDir, { recursive: true });

    const epubBytes = Buffer.from('PK\x03\x04fake-epub-preview-bytes');
    writeFileSync(join(bookDir, 'sample.epub'), epubBytes);
    writeFileSync(join(bookDir, 'track-01.mp3'), Buffer.from('fake-mp3'));
    writeFileSync(join(recycleDir, 'trashed.epub'), epubBytes);
    writeFileSync(join(ctx.rootDir, 'outside.epub'), epubBytes);

    await ctx.app.request('/api/inbox/config', {
      method: 'PATCH',
      headers: jsonHeaders,
      body: JSON.stringify({ inboxPath: inboxDir, autoQuickMatch: false }),
    });

    // Unauthenticated & non-admin rejected
    const unauthRes = await ctx.app.request(
      `/api/inbox/ebook?path=${encodeURIComponent('Author/Book/sample.epub')}`
    );
    expect(unauthRes.status).toBe(401);

    const forbiddenRes = await ctx.app.request(
      `/api/inbox/ebook?path=${encodeURIComponent('Author/Book/sample.epub')}`,
      { headers: listenerHeaders }
    );
    expect(forbiddenRes.status).toBe(403);

    // Valid EPUB served with application/epub+zip, ETag, and inline Content-Disposition
    const okRes = await ctx.app.request(
      `/api/inbox/ebook?path=${encodeURIComponent('Author/Book/sample.epub')}`,
      { headers: adminHeaders }
    );
    expect(okRes.status).toBe(200);
    expect(okRes.headers.get('content-type')).toBe('application/epub+zip');
    expect(okRes.headers.get('content-disposition')).toContain('inline');
    const etag = okRes.headers.get('etag');
    expect(etag).toBeTruthy();
    expect(Buffer.from(await okRes.arrayBuffer())).toEqual(epubBytes);

    // Conditional ETag returns 304
    const notModRes = await ctx.app.request(
      `/api/inbox/ebook?path=${encodeURIComponent('Author/Book/sample.epub')}`,
      { headers: { ...adminHeaders, 'If-None-Match': etag! } }
    );
    expect(notModRes.status).toBe(304);

    // Rejects path traversal, recycle bin, non-epub, and missing files
    const traversalRes = await ctx.app.request(
      `/api/inbox/ebook?path=${encodeURIComponent('../outside.epub')}`,
      { headers: adminHeaders }
    );
    expect(traversalRes.status).toBe(400);

    const recycleRes = await ctx.app.request(
      `/api/inbox/ebook?path=${encodeURIComponent('.recycle-bin/trashed.epub')}`,
      { headers: adminHeaders }
    );
    expect(recycleRes.status).toBe(400);

    const nonEpubRes = await ctx.app.request(
      `/api/inbox/ebook?path=${encodeURIComponent('Author/Book/track-01.mp3')}`,
      { headers: adminHeaders }
    );
    expect(nonEpubRes.status).toBe(400);

    const missingRes = await ctx.app.request(
      `/api/inbox/ebook?path=${encodeURIComponent('Author/Book/missing.epub')}`,
      { headers: adminHeaders }
    );
    expect(missingRes.status).toBe(404);
  });

  it('canonicalizes Inbox batch authors and narrators against existing library entities and within the same batch', async () => {
    ctx = createTestContext();
    const now = new Date().toISOString();

    // Seed existing canonical author and narrator in the library
    ctx.deps.db
      .insert(authors)
      .values({
        id: 'author-bv-larson',
        name: 'B. V. Larson',
        nameLower: 'b. v. larson',
        createdAt: now,
        updatedAt: now,
      })
      .run();
    ctx.deps.db
      .insert(narrators)
      .values({
        id: 'narrator-rc-bray',
        name: 'R. C. Bray',
        nameLower: 'r. c. bray',
        createdAt: now,
        updatedAt: now,
      })
      .run();

    const makeInput = (overrides: Partial<InboxPreviewInput>): InboxPreviewInput => ({
      id: 'item-1',
      sourceRelativePath: 'Steel World.m4b',
      sourceKind: 'file',
      mediaKind: 'audiobook',
      title: 'Steel World',
      subtitle: null,
      authors: ['B. V. Larson'],
      narrators: ['R. C. Bray'],
      series: 'Undying Mercenaries',
      seriesIndex: '1',
      publishedYear: 2013,
      publishedDate: '2013-09-01',
      publisher: null,
      description: null,
      genres: [],
      tags: [],
      language: 'English',
      asin: null,
      isbn: null,
      explicit: false,
      abridged: false,
      dramatized: false,
      coverUrl: null,
      hasLocalCover: false,
      matchedSource: null,
      matchedSourceUrl: null,
      matchedMethod: null,
      matchedAt: null,
      matchStatus: 'matched',
      matchConfidence: 100,
      matchBreakdown: null,
      audioTranscript: null,
      targetLibraryId: 'lib-1',
      suggestedLibraryId: 'lib-1',
      tracks: [],
      ebook: null,
      durationSec: 3600,
      sizeBytes: 1024,
      ...overrides,
    });

    const inputs: InboxPreviewInput[] = [
      // Existing library author/narrator spelled differently from Hardcover
      makeInput({
        id: 'hc-ebook',
        sourceRelativePath: 'Steel World.epub',
        mediaKind: 'ebook',
        authors: ['B.V. Larson'],
        narrators: ['R.C. Bray'],
      }),
      // Brand-new author/narrator in audiobook + ebook with conflicting initials spacing
      makeInput({
        id: 'new-audio',
        sourceRelativePath: 'New Audio.m4b',
        mediaKind: 'audiobook',
        authors: ['J. N. Chaney'],
        narrators: ['P. J. Ochlan'],
      }),
      makeInput({
        id: 'new-ebook',
        sourceRelativePath: 'New Ebook.epub',
        mediaKind: 'ebook',
        authors: ['J.N. Chaney'],
        narrators: ['P.J. Ochlan'],
      }),
    ];

    const canonicalized = canonicalizeInboxBatchEntities(ctx.deps.db, inputs);
    // Existing library spelling wins
    expect(canonicalized[0]!.authors).toEqual(['B. V. Larson']);
    expect(canonicalized[0]!.narrators).toEqual(['R. C. Bray']);
    // Brand-new batch spelling reconciles to the audiobook spelling
    expect(canonicalized[1]!.authors).toEqual(['J. N. Chaney']);
    expect(canonicalized[2]!.authors).toEqual(['J. N. Chaney']);
    expect(canonicalized[1]!.narrators).toEqual(['P. J. Ochlan']);
    expect(canonicalized[2]!.narrators).toEqual(['P. J. Ochlan']);
  });

  it('canonicalizes manual Inbox search candidates against existing library authors and narrators', async () => {
    const mockFetch = async (): Promise<Response> =>
      new Response(
        JSON.stringify({
          products: [
            {
              asin: 'B00STEEL01',
              title: 'Steel World',
              authors: [{ name: 'B.V. Larson' }],
              narrators: [{ name: 'R.C. Bray' }],
              series: [{ title: 'Undying Mercenaries', sequence: '1' }],
              language: 'english',
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );

    ctx = createTestContext();
    ctx.deps.fetchFn = mockFetch;
    const admin = await registerUser(ctx.app, 'admin');
    const now = new Date().toISOString();

    ctx.deps.db
      .insert(authors)
      .values({
        id: 'author-bv-larson',
        name: 'B. V. Larson',
        nameLower: 'b. v. larson',
        createdAt: now,
        updatedAt: now,
      })
      .run();
    ctx.deps.db
      .insert(narrators)
      .values({
        id: 'narrator-rc-bray',
        name: 'R. C. Bray',
        nameLower: 'r. c. bray',
        createdAt: now,
        updatedAt: now,
      })
      .run();

    const res = await ctx.app.request(
      `/api/inbox/audible-search?title=${encodeURIComponent('Steel World')}&provider=audible&region=us`,
      {
        headers: { Authorization: `Bearer ${admin.body.accessToken}` },
      }
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      items: Array<{ authors: string[]; narrators: string[] }>;
    };
    expect(body.items.length).toBeGreaterThan(0);
    expect(body.items[0]!.authors).toEqual(['B. V. Larson']);
    expect(body.items[0]!.narrators).toEqual(['R. C. Bray']);
  });
});
