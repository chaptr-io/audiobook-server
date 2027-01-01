import { afterEach, describe, expect, it } from 'bun:test';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { books, bookSeries, libraries, series } from '../src/db/schema';
import { setScanUsePathFallback } from '../src/lib/app-settings';
import { createM4bWithChaptersAndCover, createMp3Fixture } from './helpers/fixtures';
import { createTestContext, registerUser, type TestContext } from './helpers/test-app';

describe('Normalized Series, Authors & Narrators Browse API', () => {
  let ctx: TestContext;

  afterEach(() => {
    ctx?.cleanup();
  });

  it('infers series from 3-level folders, supports multi-series/authors/narrators, numeric series sort, and global entity renames', async () => {
    ctx = createTestContext();
    setScanUsePathFallback(ctx.deps.db, true);
    const admin = await registerUser(ctx.app, 'admin');
    const regular = await registerUser(ctx.app, 'listener');
    const authHeaders = {
      Authorization: `Bearer ${admin.body.accessToken}`,
      'Content-Type': 'application/json',
    };

    // 1. 3-level nested folder books (Author/Series/Index - Title)
    const seriesRoot = join(ctx.audiobooksDir, 'Brandon Sanderson', 'Mistborn');
    await createMp3Fixture(join(seriesRoot, '10 - Tenth Book', '01.mp3'), {
      durationSec: 1.0,
      frequency: 420,
    });
    await createMp3Fixture(join(seriesRoot, '01 - The Final Empire', '01.mp3'), {
      durationSec: 1.0,
      frequency: 460,
    });
    await createMp3Fixture(join(seriesRoot, '2.5 - Secret History', '01.mp3'), {
      durationSec: 1.0,
      frequency: 500,
    });

    // Add multi-series & multi-narrator metadata.json to Book 1
    writeFileSync(
      join(seriesRoot, '01 - The Final Empire', 'metadata.json'),
      JSON.stringify({
        title: 'The Final Empire',
        authors: ['Brandon Sanderson', 'Co-Author'],
        narrators: ['Michael Kramer', 'Kate Reading'],
        series: ['Mistborn #1', 'Cosmere #4'],
      }),
      'utf8'
    );

    const scanRes = await ctx.app.request('/api/admin/scan', {
      method: 'POST',
      headers: authHeaders,
    });
    expect(scanRes.status).toBe(200);

    // Verify GET /api/series lists both Mistborn (3 books in numeric order 1, 2.5, 10) and Cosmere (1 book)
    const seriesListRes = await ctx.app.request('/api/series', { headers: authHeaders });
    expect(seriesListRes.status).toBe(200);
    const seriesList = (await seriesListRes.json()) as {
      items: Array<{
        id: string;
        name: string;
        createdAt: string;
        updatedAt: string;
        bookCount: number;
        books: Array<{ id: string; title: string; sequence: string | null }>;
      }>;
    };

    expect(seriesList.items.map((s) => s.name)).toEqual(['Cosmere', 'Mistborn']);
    const mistborn = seriesList.items.find((s) => s.name === 'Mistborn')!;
    expect(mistborn.bookCount).toBe(3);
    expect(Number.isFinite(Date.parse(mistborn.createdAt))).toBe(true);
    expect(Number.isFinite(Date.parse(mistborn.updatedAt))).toBe(true);
    expect(mistborn.books.map((b) => b.sequence)).toEqual(['1', '2.5', '10']);
    expect(mistborn.books.map((b) => b.title)).toEqual([
      'The Final Empire',
      'Secret History',
      'Tenth Book',
    ]);

    // Verify GET /api/series/:id returns detailed ordered books
    const mistbornDetailRes = await ctx.app.request(`/api/series/${mistborn.id}`, {
      headers: authHeaders,
    });
    expect(mistbornDetailRes.status).toBe(200);
    const mistbornDetail = (await mistbornDetailRes.json()) as {
      books: Array<{
        id: string;
        title: string;
        sequence: string | null;
        seriesList: Array<{ name: string }>;
      }>;
    };
    expect(mistbornDetail.books).toHaveLength(3);
    expect(mistbornDetail.books[0]!.seriesList.map((s) => s.name)).toEqual(['Mistborn', 'Cosmere']);

    // Verify GET /api/authors splits multi-authors cleanly
    const authorsRes = await ctx.app.request('/api/authors', { headers: authHeaders });
    const authorsJson = (await authorsRes.json()) as {
      items: Array<{ id: string; name: string; bookCount: number }>;
    };
    expect(authorsJson.items.map((a) => a.name)).toEqual(['Brandon Sanderson', 'Co-Author']);
    const sanderson = authorsJson.items.find((a) => a.name === 'Brandon Sanderson')!;
    expect(sanderson.bookCount).toBe(3);

    // Verify GET /api/narrators splits multi-narrators cleanly
    const narratorsRes = await ctx.app.request('/api/narrators', { headers: authHeaders });
    const narratorsJson = (await narratorsRes.json()) as {
      items: Array<{ id: string; name: string; bookCount: number }>;
    };
    expect(narratorsJson.items.map((n) => n.name)).toEqual(['Kate Reading', 'Michael Kramer']);

    // Verify filtering GET /api/books by authorId / seriesId / narratorId
    const kramer = narratorsJson.items.find((n) => n.name === 'Michael Kramer')!;
    const byNarratorRes = await ctx.app.request(`/api/books?narratorId=${kramer.id}`, {
      headers: authHeaders,
    });
    const byNarrator = (await byNarratorRes.json()) as {
      total: number;
      items: Array<{ title: string }>;
    };
    expect(byNarrator.total).toBe(1);
    expect(byNarrator.items[0]!.title).toBe('The Final Empire');

    // Non-admin cannot rename an author
    const forbiddenRename = await ctx.app.request(`/api/authors/${sanderson.id}`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${regular.body.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ name: 'Hacked' }),
    });
    expect(forbiddenRename.status).toBe(403);

    // Admin global author rename + bio updates all linked books
    const renameAuthorRes = await ctx.app.request(`/api/authors/${sanderson.id}`, {
      method: 'PATCH',
      headers: authHeaders,
      body: JSON.stringify({
        name: 'B. Sanderson',
        bio: 'American fantasy author.',
      }),
    });
    expect(renameAuthorRes.status).toBe(200);

    const authorDetailRes = await ctx.app.request(`/api/authors/${sanderson.id}`, {
      headers: authHeaders,
    });
    const authorDetail = (await authorDetailRes.json()) as {
      name: string;
      bio: string | null;
      books: Array<{ author: string | null }>;
    };
    expect(authorDetail.name).toBe('B. Sanderson');
    expect(authorDetail.bio).toBe('American fantasy author.');
    expect(authorDetail.books.every((b) => b.author?.includes('B. Sanderson'))).toBe(true);

    // Subsequent incremental scan skips unchanged tracks in place without duplicating books
    const rescanMetaRes = await ctx.app.request('/api/admin/scan', {
      method: 'POST',
      headers: authHeaders,
    });
    const rescanMeta = (await rescanMetaRes.json()) as {
      booksAdded: number;
      tracksScanned: number;
      tracksSkipped: number;
    };
    expect(rescanMeta.booksAdded).toBe(0);
    expect(rescanMeta.tracksScanned).toBe(0);
    expect(rescanMeta.tracksSkipped).toBe(3);
  });

  it('sorts GET /api/books by series (grouping by series and numeric sequence, standalones last) and by shortest/longest duration', async () => {
    ctx = createTestContext();
    setScanUsePathFallback(ctx.deps.db, true);
    const admin = await registerUser(ctx.app, 'admin');
    const authHeaders = {
      Authorization: `Bearer ${admin.body.accessToken}`,
      'Content-Type': 'application/json',
    };

    // Books in Mistborn series (books 1, 2.5, 10) with distinct durations
    const mistbornRoot = join(ctx.audiobooksDir, 'Brandon Sanderson', 'Mistborn');
    await createMp3Fixture(join(mistbornRoot, '10 - Tenth Book', '01.mp3'), {
      durationSec: 5.0,
      frequency: 420,
    });
    await createMp3Fixture(join(mistbornRoot, '01 - The Final Empire', '01.mp3'), {
      durationSec: 2.0,
      frequency: 460,
    });
    await createMp3Fixture(join(mistbornRoot, '2.5 - Secret History', '01.mp3'), {
      durationSec: 3.0,
      frequency: 500,
    });

    // Book in an earlier series alphabetically ("Arcane Series")
    const arcaneRoot = join(ctx.audiobooksDir, 'Jane Doe', 'Arcane Series');
    await createMp3Fixture(join(arcaneRoot, '01 - First Spell', '01.mp3'), {
      durationSec: 4.0,
      frequency: 540,
    });

    // Standalone books (no series)
    await createMp3Fixture(
      join(ctx.audiobooksDir, 'Standalone Author', 'Alpha Standalone', '01.mp3'),
      {
        durationSec: 1.0,
        frequency: 580,
      }
    );
    await createMp3Fixture(
      join(ctx.audiobooksDir, 'Standalone Author', 'Zeta Standalone', '01.mp3'),
      {
        durationSec: 6.0,
        frequency: 620,
      }
    );

    const scanRes = await ctx.app.request('/api/admin/scan', {
      method: 'POST',
      headers: authHeaders,
    });
    expect(scanRes.status).toBe(200);

    // Sort by series: Arcane Series #1, Mistborn #1, #2.5, #10, then standalones alphabetically
    const bySeriesRes = await ctx.app.request('/api/books?sort=series', { headers: authHeaders });
    expect(bySeriesRes.status).toBe(200);
    const bySeries = (await bySeriesRes.json()) as { items: Array<{ title: string }> };
    expect(bySeries.items.map((b) => b.title)).toEqual([
      'First Spell',
      'The Final Empire',
      'Secret History',
      'Tenth Book',
      'Alpha Standalone',
      'Zeta Standalone',
    ]);

    // Sort by shortest length (duration_asc)
    const byShortestRes = await ctx.app.request('/api/books?sort=duration_asc', {
      headers: authHeaders,
    });
    expect(byShortestRes.status).toBe(200);
    const byShortest = (await byShortestRes.json()) as { items: Array<{ title: string }> };
    expect(byShortest.items.map((b) => b.title)).toEqual([
      'Alpha Standalone',
      'The Final Empire',
      'Secret History',
      'First Spell',
      'Tenth Book',
      'Zeta Standalone',
    ]);

    // Sort by longest length (duration)
    const byLongestRes = await ctx.app.request('/api/books?sort=duration', {
      headers: authHeaders,
    });
    expect(byLongestRes.status).toBe(200);
    const byLongest = (await byLongestRes.json()) as { items: Array<{ title: string }> };
    expect(byLongest.items.map((b) => b.title)).toEqual([
      'Zeta Standalone',
      'Tenth Book',
      'First Spell',
      'Secret History',
      'The Final Empire',
      'Alpha Standalone',
    ]);
  });

  it('returns Book #1 description as fallbackDescription for series without spoiling from sequels or prequels', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const authHeaders = {
      Authorization: `Bearer ${admin.body.accessToken}`,
      'Content-Type': 'application/json',
    };

    // Series A: has prequel #0.5, Book #1, and Book #2 (all with descriptions)
    const seriesARoot = join(ctx.audiobooksDir, 'Freida McFadden', 'The Housemaid');
    await createMp3Fixture(join(seriesARoot, '0.5 - Prequel', '01.mp3'), { durationSec: 1.0 });
    writeFileSync(
      join(seriesARoot, '0.5 - Prequel', 'metadata.json'),
      JSON.stringify({
        title: 'The Prequel',
        series: ['The Housemaid #0.5'],
        description: 'Prequel blurb should not hijack series fallback.',
      }),
      'utf8'
    );
    await createMp3Fixture(join(seriesARoot, '01 - The Housemaid', '01.mp3'), { durationSec: 1.0 });
    writeFileSync(
      join(seriesARoot, '01 - The Housemaid', 'metadata.json'),
      JSON.stringify({
        title: 'The Housemaid',
        series: ['The Housemaid #1'],
        description: 'Every day I clean the Winchesters beautiful house from top to bottom.',
      }),
      'utf8'
    );
    await createMp3Fixture(join(seriesARoot, '02 - The Housemaids Secret', '01.mp3'), {
      durationSec: 1.0,
    });
    writeFileSync(
      join(seriesARoot, '02 - The Housemaids Secret', 'metadata.json'),
      JSON.stringify({
        title: "The Housemaid's Secret",
        series: ['The Housemaid #2'],
        description: 'Sequel blurb with spoilers.',
      }),
      'utf8'
    );

    // Series B: missing Book #1 (only #2 exists) — should NOT fall back to #2
    const seriesBRoot = join(ctx.audiobooksDir, 'Jane Doe', 'Missing First');
    await createMp3Fixture(join(seriesBRoot, '02 - Second Entry', '01.mp3'), { durationSec: 1.0 });
    writeFileSync(
      join(seriesBRoot, '02 - Second Entry', 'metadata.json'),
      JSON.stringify({
        title: 'Second Entry',
        series: ['Missing First #2'],
        description: 'Spoilers from book two.',
      }),
      'utf8'
    );

    // Series C: unnumbered single-book series (no sequence set) — should fall back to its description
    const seriesCRoot = join(ctx.audiobooksDir, 'Lisa Jewell', 'Adult');
    await createMp3Fixture(join(seriesCRoot, 'None of This Is True', '01.mp3'), {
      durationSec: 1.0,
    });
    writeFileSync(
      join(seriesCRoot, 'None of This Is True', 'metadata.json'),
      JSON.stringify({
        title: 'None of This Is True',
        series: ['Adult'],
        description: 'Birthday twins Alix and Josie cross paths at a local pub.',
      }),
      'utf8'
    );

    // Series D: mixed numbered (#2) and unnumbered book — should NOT guess when numbered entries exist without #1
    const seriesDRoot = join(ctx.audiobooksDir, 'John Smith', 'Mixed Numbered');
    await createMp3Fixture(join(seriesDRoot, 'Companion', '01.mp3'), { durationSec: 1.0 });
    writeFileSync(
      join(seriesDRoot, 'Companion', 'metadata.json'),
      JSON.stringify({
        title: 'Companion Guide',
        series: ['Mixed Numbered'],
        description: 'Unnumbered companion description.',
      }),
      'utf8'
    );
    await createMp3Fixture(join(seriesDRoot, '02 - Sequel', '01.mp3'), { durationSec: 1.0 });
    writeFileSync(
      join(seriesDRoot, '02 - Sequel', 'metadata.json'),
      JSON.stringify({
        title: 'The Sequel',
        series: ['Mixed Numbered #2'],
        description: 'Sequel description.',
      }),
      'utf8'
    );

    const scanRes = await ctx.app.request('/api/admin/scan', {
      method: 'POST',
      headers: authHeaders,
    });
    expect(scanRes.status).toBe(200);

    const listRes = await ctx.app.request('/api/series', { headers: authHeaders });
    expect(listRes.status).toBe(200);
    const listJson = (await listRes.json()) as {
      items: Array<{
        id: string;
        name: string;
        description: string | null;
        fallbackDescription: string | null;
        fallbackDescriptionBookTitle: string | null;
      }>;
    };

    const housemaid = listJson.items.find((s) => s.name === 'The Housemaid')!;
    expect(housemaid.description).toBeNull();
    expect(housemaid.fallbackDescription).toBe(
      'Every day I clean the Winchesters beautiful house from top to bottom.'
    );
    expect(housemaid.fallbackDescriptionBookTitle).toBe('The Housemaid');

    const missingFirst = listJson.items.find((s) => s.name === 'Missing First')!;
    expect(missingFirst.description).toBeNull();
    expect(missingFirst.fallbackDescription).toBeNull();
    expect(missingFirst.fallbackDescriptionBookTitle).toBeNull();

    const unnumberedSeries = listJson.items.find((s) => s.name === 'Adult')!;
    expect(unnumberedSeries.description).toBeNull();
    expect(unnumberedSeries.fallbackDescription).toBe(
      'Birthday twins Alix and Josie cross paths at a local pub.'
    );
    expect(unnumberedSeries.fallbackDescriptionBookTitle).toBe('None of This Is True');

    const unnumberedDetailRes = await ctx.app.request(`/api/series/${unnumberedSeries.id}`, {
      headers: authHeaders,
    });
    expect(unnumberedDetailRes.status).toBe(200);
    const unnumberedDetail = (await unnumberedDetailRes.json()) as {
      description: string | null;
      fallbackDescription: string | null;
      fallbackDescriptionBookTitle: string | null;
    };
    expect(unnumberedDetail.description).toBeNull();
    expect(unnumberedDetail.fallbackDescription).toBe(
      'Birthday twins Alix and Josie cross paths at a local pub.'
    );
    expect(unnumberedDetail.fallbackDescriptionBookTitle).toBe('None of This Is True');

    const mixedNumbered = listJson.items.find((s) => s.name === 'Mixed Numbered')!;
    expect(mixedNumbered.description).toBeNull();
    expect(mixedNumbered.fallbackDescription).toBeNull();
    expect(mixedNumbered.fallbackDescriptionBookTitle).toBeNull();

    // Detail endpoint returns the same fallback while keeping description null
    const detailRes = await ctx.app.request(`/api/series/${housemaid.id}`, {
      headers: authHeaders,
    });
    expect(detailRes.status).toBe(200);
    const detailJson = (await detailRes.json()) as {
      description: string | null;
      fallbackDescription: string | null;
      fallbackDescriptionBookTitle: string | null;
    };
    expect(detailJson.description).toBeNull();
    expect(detailJson.fallbackDescription).toBe(
      'Every day I clean the Winchesters beautiful house from top to bottom.'
    );
    expect(detailJson.fallbackDescriptionBookTitle).toBe('The Housemaid');

    // Saving a custom description sets description while keeping fallbackDescription available
    const patchCustom = await ctx.app.request(`/api/series/${housemaid.id}`, {
      method: 'PATCH',
      headers: authHeaders,
      body: JSON.stringify({ description: 'Custom thriller series overview.' }),
    });
    expect(patchCustom.status).toBe(200);

    const afterCustom = (await (
      await ctx.app.request(`/api/series/${housemaid.id}`, { headers: authHeaders })
    ).json()) as {
      description: string | null;
      fallbackDescription: string | null;
    };
    expect(afterCustom.description).toBe('Custom thriller series overview.');
    expect(afterCustom.fallbackDescription).toBe(
      'Every day I clean the Winchesters beautiful house from top to bottom.'
    );

    // Clearing the custom description restores null so UI reverts to Book #1 fallback
    const patchClear = await ctx.app.request(`/api/series/${housemaid.id}`, {
      method: 'PATCH',
      headers: authHeaders,
      body: JSON.stringify({ description: null }),
    });
    expect(patchClear.status).toBe(200);

    const afterClear = (await (
      await ctx.app.request(`/api/series/${housemaid.id}`, { headers: authHeaders })
    ).json()) as {
      description: string | null;
      fallbackDescription: string | null;
    };
    expect(afterClear.description).toBeNull();
    expect(afterClear.fallbackDescription).toBe(
      'Every day I clean the Winchesters beautiful house from top to bottom.'
    );
  });

  it('uses omnibus Book #1-2 description as fallbackDescription while preferring exact #1 and excluding sequel omnibuses', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const authHeaders = {
      Authorization: `Bearer ${admin.body.accessToken}`,
      'Content-Type': 'application/json',
    };

    // Series 1: Omnibus starting at #1-2 followed by #3
    const titanRoot = join(ctx.audiobooksDir, 'Seth Ring', 'Titan');
    await createMp3Fixture(join(titanRoot, '01-02 - Nova Terra Titan and Greymane', '01.mp3'), {
      durationSec: 1.0,
    });
    writeFileSync(
      join(titanRoot, '01-02 - Nova Terra Titan and Greymane', 'metadata.json'),
      JSON.stringify({
        title: 'Nova Terra: Titan and Greymane',
        series: ['Titan #1-2'],
        description: 'Thorn enters Nova Terra as a giant.',
      }),
      'utf8'
    );
    await createMp3Fixture(join(titanRoot, '03 - Nova Terra Kingbreaker', '01.mp3'), {
      durationSec: 1.0,
    });
    writeFileSync(
      join(titanRoot, '03 - Nova Terra Kingbreaker', 'metadata.json'),
      JSON.stringify({
        title: 'Nova Terra: Kingbreaker',
        series: ['Titan #3'],
        description: 'Book 3 sequel description.',
      }),
      'utf8'
    );

    // Series 2: Has both omnibus #1-3 and exact #1 — should prefer exact #1
    const dualRoot = join(ctx.audiobooksDir, 'Author Two', 'Dual Series');
    await createMp3Fixture(join(dualRoot, '01-03 - Omnibus', '01.mp3'), { durationSec: 1.0 });
    writeFileSync(
      join(dualRoot, '01-03 - Omnibus', 'metadata.json'),
      JSON.stringify({
        title: 'Dual Omnibus',
        series: ['Dual Series #1-3'],
        description: 'Omnibus collection blurb.',
      }),
      'utf8'
    );
    await createMp3Fixture(join(dualRoot, '01 - First Book', '01.mp3'), { durationSec: 1.0 });
    writeFileSync(
      join(dualRoot, '01 - First Book', 'metadata.json'),
      JSON.stringify({
        title: 'First Book',
        series: ['Dual Series #1'],
        description: 'Exact Book 1 blurb.',
      }),
      'utf8'
    );

    // Series 3: Sequel omnibus #2-3 without Book #1 — should NOT fall back
    const sequelOmnibusRoot = join(ctx.audiobooksDir, 'Author Three', 'Sequel Omnibus');
    await createMp3Fixture(join(sequelOmnibusRoot, '02-03 - Later Books', '01.mp3'), {
      durationSec: 1.0,
    });
    writeFileSync(
      join(sequelOmnibusRoot, '02-03 - Later Books', 'metadata.json'),
      JSON.stringify({
        title: 'Later Books',
        series: ['Sequel Omnibus #2-3'],
        description: 'Sequel omnibus blurb with spoilers.',
      }),
      'utf8'
    );

    const scanRes = await ctx.app.request('/api/admin/scan', {
      method: 'POST',
      headers: authHeaders,
    });
    expect(scanRes.status).toBe(200);

    const listRes = await ctx.app.request('/api/series', { headers: authHeaders });
    expect(listRes.status).toBe(200);
    const listJson = (await listRes.json()) as {
      items: Array<{
        id: string;
        name: string;
        description: string | null;
        fallbackDescription: string | null;
        fallbackDescriptionBookTitle: string | null;
      }>;
    };

    const titan = listJson.items.find((s) => s.name === 'Titan')!;
    expect(titan.fallbackDescription).toBe('Thorn enters Nova Terra as a giant.');
    expect(titan.fallbackDescriptionBookTitle).toBe('Nova Terra: Titan and Greymane');

    const titanDetailRes = await ctx.app.request(`/api/series/${titan.id}`, {
      headers: authHeaders,
    });
    expect(titanDetailRes.status).toBe(200);
    const titanDetail = (await titanDetailRes.json()) as {
      fallbackDescription: string | null;
      fallbackDescriptionBookTitle: string | null;
    };
    expect(titanDetail.fallbackDescription).toBe('Thorn enters Nova Terra as a giant.');
    expect(titanDetail.fallbackDescriptionBookTitle).toBe('Nova Terra: Titan and Greymane');

    const dual = listJson.items.find((s) => s.name === 'Dual Series')!;
    expect(dual.fallbackDescription).toBe('Exact Book 1 blurb.');
    expect(dual.fallbackDescriptionBookTitle).toBe('First Book');

    const sequelOmnibus = listJson.items.find((s) => s.name === 'Sequel Omnibus')!;
    expect(sequelOmnibus.fallbackDescription).toBeNull();
    expect(sequelOmnibus.fallbackDescriptionBookTitle).toBeNull();
  });

  it('returns grouped sequence-sorted series on GET /api/authors/:id, supports portrait upload/delete, and supports Audnexus author match', async () => {
    ctx = createTestContext();
    setScanUsePathFallback(ctx.deps.db, true);
    const admin = await registerUser(ctx.app, 'admin');
    const regular = await registerUser(ctx.app, 'listener');
    const adminHeaders = {
      Authorization: `Bearer ${admin.body.accessToken}`,
      'Content-Type': 'application/json',
    };
    const regularHeaders = {
      Authorization: `Bearer ${regular.body.accessToken}`,
      'Content-Type': 'application/json',
    };

    // Valid minimal 1x1 PNG image bytes
    const pngBytes = Uint8Array.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44,
      0x52, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00, 0x00, 0x1f,
      0x15, 0xc4, 0x89, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9c, 0x63, 0xf8,
      0xcf, 0xc0, 0x00, 0x00, 0x03, 0x01, 0x01, 0x00, 0x18, 0xdd, 0x8d, 0xb0, 0x00, 0x00, 0x00,
      0x00, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
    ]);

    // Author with two series + one standalone book
    const authorDir = join(ctx.audiobooksDir, 'Dakota Krout');
    await createMp3Fixture(join(authorDir, 'Full Murderhobo', '02 - Anything', '01.mp3'), {
      durationSec: 1.0,
    });
    await createMp3Fixture(join(authorDir, 'Full Murderhobo', '01 - Something', '01.mp3'), {
      durationSec: 1.0,
    });
    await createMp3Fixture(
      join(authorDir, 'The Completionist Chronicles', '01 - Ritualist', '01.mp3'),
      { durationSec: 1.0 }
    );
    await createMp3Fixture(join(authorDir, 'Standalone Tale', '01.mp3'), { durationSec: 1.0 });

    const scanRes = await ctx.app.request('/api/admin/scan', {
      method: 'POST',
      headers: adminHeaders,
    });
    expect(scanRes.status).toBe(200);

    const authorsRes = await ctx.app.request('/api/authors', { headers: adminHeaders });
    const authorsJson = (await authorsRes.json()) as {
      items: Array<{ id: string; name: string; imageUrl: string | null; updatedAt: string }>;
    };
    const dakota = authorsJson.items.find((a) => a.name === 'Dakota Krout')!;
    expect(dakota).toBeDefined();
    expect(dakota.imageUrl).toBeNull();
    expect(dakota.updatedAt).toBeTruthy();

    // Verify grouped & sequence-sorted series and books ordering on GET /api/authors/:id
    const detailRes = await ctx.app.request(`/api/authors/${dakota.id}`, {
      headers: adminHeaders,
    });
    expect(detailRes.status).toBe(200);
    const detail = (await detailRes.json()) as {
      id: string;
      name: string;
      imageUrl: string | null;
      completedCount: number;
      books: Array<{ title: string }>;
      series: Array<{
        id: string;
        name: string;
        bookCount: number;
        books: Array<{ title: string; sequence: string | null }>;
      }>;
    };
    expect(detail.imageUrl).toBeNull();
    expect(detail.completedCount).toBe(0);
    expect(detail.series.map((s) => s.name)).toEqual([
      'Full Murderhobo',
      'The Completionist Chronicles',
    ]);
    expect(detail.series[0]!.books.map((b) => [b.sequence, b.title])).toEqual([
      ['1', 'Something'],
      ['2', 'Anything'],
    ]);
    expect(detail.books.map((b) => b.title)).toEqual([
      'Something',
      'Anything',
      'Ritualist',
      'Standalone Tale',
    ]);

    // Missing image returns 404
    const missingImg = await ctx.app.request(`/api/authors/${dakota.id}/image`, {
      headers: adminHeaders,
    });
    expect(missingImg.status).toBe(404);

    // Regular user cannot upload or delete author portrait
    const forbiddenUpload = await ctx.app.request(`/api/authors/${dakota.id}/image`, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${regular.body.accessToken}`,
        'Content-Type': 'image/png',
      },
      body: pngBytes,
    });
    expect(forbiddenUpload.status).toBe(403);

    // Admin uploads portrait image directly
    const uploadRes = await ctx.app.request(`/api/authors/${dakota.id}/image`, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${admin.body.accessToken}`,
        'Content-Type': 'image/png',
      },
      body: pngBytes,
    });
    expect(uploadRes.status).toBe(200);
    const uploadJson = (await uploadRes.json()) as { imageUrl: string; updatedAt: string };
    expect(uploadJson.imageUrl).toBe(`/api/authors/${dakota.id}/image`);

    // Serving image returns 200 with ETag and 304 on If-None-Match; unversioned uses no-cache, versioned uses max-age
    const getImgRes = await ctx.app.request(`/api/authors/${dakota.id}/image`, {
      headers: regularHeaders,
    });
    expect(getImgRes.status).toBe(200);
    expect(getImgRes.headers.get('cache-control')).toBe('private, no-cache');
    const etag = getImgRes.headers.get('etag');
    expect(etag).toBeTruthy();

    const getVersionedImgRes = await ctx.app.request(
      `/api/authors/${dakota.id}/image?v=${encodeURIComponent(uploadJson.updatedAt)}`,
      {
        headers: regularHeaders,
      }
    );
    expect(getVersionedImgRes.status).toBe(200);
    expect(getVersionedImgRes.headers.get('cache-control')).toBe('private, max-age=3600');

    const notModifiedRes = await ctx.app.request(`/api/authors/${dakota.id}/image`, {
      headers: { ...regularHeaders, 'If-None-Match': etag! },
    });
    expect(notModifiedRes.status).toBe(304);

    // SSRF protection rejects private/local URLs
    const ssrfRes = await ctx.app.request(`/api/authors/${dakota.id}/image`, {
      method: 'PUT',
      headers: adminHeaders,
      body: JSON.stringify({ imageUrl: 'https://127.0.0.1/secret.png' }),
    });
    expect(ssrfRes.status).toBe(400);

    // Admin deletes portrait image
    const delImgRes = await ctx.app.request(`/api/authors/${dakota.id}/image`, {
      method: 'DELETE',
      headers: adminHeaders,
    });
    expect(delImgRes.status).toBe(200);
    const afterDelImg = await ctx.app.request(`/api/authors/${dakota.id}/image`, {
      headers: adminHeaders,
    });
    expect(afterDelImg.status).toBe(404);

    // Mock Audnexus author search & remote portrait fetch
    ctx.deps.fetchFn = async (input) => {
      const url = String(input);
      if (url.startsWith('https://api.audnex.us/authors?name=')) {
        return new Response(
          JSON.stringify([
            { asin: 'B099999999', name: 'Dakota Krout Jr.' },
            { asin: 'B01M044I6E', name: 'Dakota Krout' },
          ]),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.startsWith('https://api.audnex.us/authors/B01M044I6E')) {
        return new Response(
          JSON.stringify({
            asin: 'B01M044I6E',
            name: 'Dakota Krout',
            description: '<p>Author of <b>LitRPG</b> worlds.</p>',
            image: 'https://m.media-amazon.com/images/dakota.png',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.startsWith('https://api.audnex.us/authors/B099999999')) {
        return new Response(
          JSON.stringify({
            asin: 'B099999999',
            name: 'Dakota Krout Jr.',
            description: 'Another author.',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url === 'https://m.media-amazon.com/images/dakota.png') {
        return new Response(pngBytes, {
          status: 200,
          headers: { 'Content-Type': 'image/png' },
        });
      }
      return new Response('Not found', { status: 404 });
    };

    // Regular user cannot search Audnexus authors
    const forbiddenSearch = await ctx.app.request('/api/authors/audnexus/search?name=Dakota', {
      headers: regularHeaders,
    });
    expect(forbiddenSearch.status).toBe(403);

    // Admin search prioritizes exact match and preserves sanitized HTML in description
    const searchRes = await ctx.app.request(
      '/api/authors/audnexus/search?name=Dakota%20Krout&region=us',
      { headers: adminHeaders }
    );
    expect(searchRes.status).toBe(200);
    const searchJson = (await searchRes.json()) as {
      items: Array<{
        asin: string;
        name: string;
        description: string | null;
        imageUrl: string | null;
      }>;
    };
    expect(searchJson.items).toHaveLength(2);
    expect(searchJson.items[0]!.asin).toBe('B01M044I6E');
    expect(searchJson.items[0]!.description).toBe('<p>Author of <b>LitRPG</b> worlds.</p>');
    expect(searchJson.items[0]!.imageUrl).toBe('https://m.media-amazon.com/images/dakota.png');

    // Apply Audnexus match (bio + portrait)
    const applyRes = await ctx.app.request(`/api/authors/${dakota.id}/audnexus/apply`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        bio: searchJson.items[0]!.description,
        imageUrl: searchJson.items[0]!.imageUrl,
      }),
    });
    expect(applyRes.status).toBe(200);
    const applyJson = (await applyRes.json()) as {
      author: { id: string; name: string; bio: string | null; imageUrl: string | null };
      imageUpdated: boolean;
      imageError: string | null;
    };
    expect(applyJson.imageUpdated).toBe(true);
    expect(applyJson.imageError).toBeNull();
    expect(applyJson.author.bio).toBe('<p>Author of <b>LitRPG</b> worlds.</p>');
    expect(applyJson.author.imageUrl).toBe(`/api/authors/${dakota.id}/image`);

    // Verify GET /api/authors and GET /api/authors/:id now expose imageUrl & bio
    const afterApplyDetail = (await (
      await ctx.app.request(`/api/authors/${dakota.id}`, { headers: adminHeaders })
    ).json()) as { bio: string | null; imageUrl: string | null };
    expect(afterApplyDetail.bio).toBe('<p>Author of <b>LitRPG</b> worlds.</p>');
    expect(afterApplyDetail.imageUrl).toBe(`/api/authors/${dakota.id}/image`);
  });

  it('returns createdAt, completedCount, series-first previewBooks on GET /api/authors and supports batch author matching', async () => {
    ctx = createTestContext();
    setScanUsePathFallback(ctx.deps.db, true);
    const admin = await registerUser(ctx.app, 'admin');
    const regular = await registerUser(ctx.app, 'listener');
    const adminHeaders = {
      Authorization: `Bearer ${admin.body.accessToken}`,
      'Content-Type': 'application/json',
    };
    const regularHeaders = {
      Authorization: `Bearer ${regular.body.accessToken}`,
      'Content-Type': 'application/json',
    };

    // Author with 2 series (multiple books each) + 1 standalone
    const alphaRoot = join(ctx.audiobooksDir, 'Brandon Sanderson', 'Alpha Series');
    await createMp3Fixture(join(alphaRoot, '02 - Alpha Two', '01.mp3'), {
      durationSec: 1.0,
      frequency: 420,
    });
    await createMp3Fixture(join(alphaRoot, '01 - Alpha One', '01.mp3'), {
      durationSec: 1.0,
      frequency: 440,
    });
    const betaRoot = join(ctx.audiobooksDir, 'Brandon Sanderson', 'Beta Series');
    await createMp3Fixture(join(betaRoot, '01 - Beta One', '01.mp3'), {
      durationSec: 1.0,
      frequency: 460,
    });
    await createMp3Fixture(join(betaRoot, '02 - Beta Two', '01.mp3'), {
      durationSec: 1.0,
      frequency: 480,
    });
    await createMp3Fixture(
      join(ctx.audiobooksDir, 'Brandon Sanderson', 'Zeta Standalone', '01.mp3'),
      { durationSec: 1.0, frequency: 500 }
    );

    // Second author
    await createMp3Fixture(join(ctx.audiobooksDir, 'Unknown Writer', 'Mystery Book', '01.mp3'), {
      durationSec: 1.0,
      frequency: 520,
    });

    const scanRes = await ctx.app.request('/api/admin/scan', {
      method: 'POST',
      headers: adminHeaders,
    });
    expect(scanRes.status).toBe(200);

    // Mark 1 of Sanderson's books finished
    const booksRes = await ctx.app.request('/api/books', { headers: adminHeaders });
    const booksJson = (await booksRes.json()) as {
      items: Array<{ id: string; title: string }>;
    };
    const alphaOne = booksJson.items.find((b) => b.title === 'Alpha One')!;
    const progRes = await ctx.app.request(`/api/books/${alphaOne.id}/progress`, {
      method: 'PUT',
      headers: adminHeaders,
      body: JSON.stringify({ positionSec: 1, isFinished: true }),
    });
    expect(progRes.status).toBe(200);

    // Verify GET /api/authors includes createdAt, completedCount, and picks Book #1 from each series first
    const authorsRes = await ctx.app.request('/api/authors', { headers: adminHeaders });
    expect(authorsRes.status).toBe(200);
    const authorsJson = (await authorsRes.json()) as {
      items: Array<{
        id: string;
        name: string;
        createdAt: string;
        completedCount: number;
        bookCount: number;
        imageUrl: string | null;
        bio: string | null;
        previewBooks: Array<{ id: string; title: string }>;
      }>;
    };
    const sanderson = authorsJson.items.find((a) => a.name === 'Brandon Sanderson')!;
    expect(sanderson.createdAt).toBeTruthy();
    expect(sanderson.bookCount).toBe(5);
    expect(sanderson.completedCount).toBe(1);
    // Pass 1 picks Book #1 of Alpha Series and Book #1 of Beta Series, then Pass 3 fills remaining slots
    expect(sanderson.previewBooks.map((b) => b.title).slice(0, 2)).toEqual([
      'Alpha One',
      'Beta One',
    ]);
    expect(sanderson.previewBooks).toHaveLength(4);

    // Regular user cannot run batch author matching
    const forbiddenBatch = await ctx.app.request('/api/authors/batch/match', {
      method: 'POST',
      headers: regularHeaders,
      body: JSON.stringify({ region: 'us' }),
    });
    expect(forbiddenBatch.status).toBe(403);

    // Mock Audnexus responses for batch author matching
    const pngBytes = Uint8Array.from(
      Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=',
        'base64'
      )
    );
    ctx.deps.fetchFn = async (input) => {
      const url = String(input);
      if (url.includes('name=Brandon%20Sanderson')) {
        return new Response(JSON.stringify([{ asin: 'B001IGFHW6', name: 'Brandon Sanderson' }]), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.startsWith('https://api.audnex.us/authors/B001IGFHW6')) {
        return new Response(
          JSON.stringify({
            asin: 'B001IGFHW6',
            name: 'Brandon Sanderson',
            description: 'Epic fantasy author.',
            image: 'https://m.media-amazon.com/images/sanderson.png',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url === 'https://m.media-amazon.com/images/sanderson.png') {
        return new Response(pngBytes, { status: 200, headers: { 'Content-Type': 'image/png' } });
      }
      if (url.includes('name=Unknown%20Writer')) {
        return new Response(JSON.stringify([]), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response('Not found', { status: 404 });
    };

    const startRes = await ctx.app.request('/api/authors/batch/match', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ region: 'us', overwriteImage: false, overwriteBio: false }),
    });
    expect(startRes.status).toBe(202);
    const startedJob = (await startRes.json()) as { jobId: string; kind: string };
    expect(startedJob.kind).toBe('match_authors');

    const finalJob = await ctx.deps.batchJobs.waitForJob(startedJob.jobId);
    expect(finalJob?.status).toBe('completed');
    expect(finalJob?.succeededCount).toBe(1);
    expect(finalJob?.skippedCount).toBe(1);
    expect(finalJob?.failedCount).toBe(0);

    // Re-running without overwrite skips Brandon Sanderson since he now has photo & bio
    const secondRes = await ctx.app.request('/api/authors/batch/match', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        authorIds: [sanderson.id],
        region: 'us',
        overwriteImage: false,
        overwriteBio: false,
      }),
    });
    expect(secondRes.status).toBe(202);
    const secondStarted = (await secondRes.json()) as { jobId: string };
    const secondFinal = await ctx.deps.batchJobs.waitForJob(secondStarted.jobId);
    expect(secondFinal?.succeededCount).toBe(0);
    expect(secondFinal?.skippedCount).toBe(1);
  });

  it('exposes book folderId/pathKind and admin-only series commonFolder & distinctFolders', async () => {
    ctx = createTestContext();
    setScanUsePathFallback(ctx.deps.db, true);
    const admin = await registerUser(ctx.app, 'admin');
    const regular = await registerUser(ctx.app, 'listener');
    const adminHeaders = { Authorization: `Bearer ${admin.body.accessToken}` };
    const userHeaders = { Authorization: `Bearer ${regular.body.accessToken}` };

    // Folder-based series (2 books inside dedicated Mistborn folder, including single-track folder book)
    await createMp3Fixture(
      join(ctx.audiobooksDir, 'Brandon Sanderson', 'Mistborn', '01 - The Final Empire', '01.mp3'),
      { title: 'The Final Empire', artist: 'Brandon Sanderson', album: 'The Final Empire' }
    );
    await createMp3Fixture(
      join(
        ctx.audiobooksDir,
        'Brandon Sanderson',
        'Mistborn',
        '02 - The Well of Ascension',
        '01.mp3'
      ),
      {
        title: 'The Well of Ascension',
        artist: 'Brandon Sanderson',
        album: 'The Well of Ascension',
      }
    );

    // Standalone .m4b files sharing a directory (each is a standalone file book!)
    await createM4bWithChaptersAndCover(
      join(ctx.audiobooksDir, 'Will Wight', 'Cradle', '01 - Unsouled.m4b'),
      ctx.rootDir,
      {
        title: 'Unsouled',
        artist: 'Will Wight',
        chapters: [{ title: 'Chapter 1', startMs: 0, endMs: 1500 }],
        includeCover: false,
      }
    );
    await createM4bWithChaptersAndCover(
      join(ctx.audiobooksDir, 'Will Wight', 'Cradle', '02 - Soulsmith.m4b'),
      ctx.rootDir,
      {
        title: 'Soulsmith',
        artist: 'Will Wight',
        chapters: [{ title: 'Chapter 1', startMs: 0, endMs: 1500 }],
        includeCover: false,
      }
    );

    const scanRes = await ctx.app.request('/api/admin/scan', {
      method: 'POST',
      headers: adminHeaders,
    });
    expect(scanRes.status).toBe(200);

    const libs = (await (
      await ctx.app.request('/api/libraries', { headers: adminHeaders })
    ).json()) as {
      items: Array<{ id: string; folders: Array<{ id: string; fullPath: string }> }>;
    };
    const defaultFolder = libs.items[0]!.folders[0]!;

    const booksList = (await (
      await ctx.app.request('/api/books?limit=50', { headers: adminHeaders })
    ).json()) as {
      items: Array<{ id: string; title: string }>;
    };
    const folderBook = booksList.items.find((b) => b.title === 'The Final Empire')!;
    const standaloneBook = booksList.items.find((b) => b.title === 'Unsouled')!;

    // Folder book (even with 1 track) reports pathKind: 'folder'
    const folderBookDetail = (await (
      await ctx.app.request(`/api/books/${folderBook.id}`, { headers: adminHeaders })
    ).json()) as {
      folderId: string | null;
      folderFullPath: string;
      relativePath: string;
      pathKind: 'folder' | 'file';
    };
    expect(folderBookDetail.folderId).toBe(defaultFolder.id);
    expect(folderBookDetail.folderFullPath).toBe(defaultFolder.fullPath);
    expect(folderBookDetail.pathKind).toBe('folder');

    // Standalone .m4b file reports pathKind: 'file'
    const standaloneDetail = (await (
      await ctx.app.request(`/api/books/${standaloneBook.id}`, { headers: adminHeaders })
    ).json()) as {
      folderId: string | null;
      folderFullPath: string;
      relativePath: string;
      pathKind: 'folder' | 'file';
    };
    expect(standaloneDetail.folderId).toBe(defaultFolder.id);
    expect(standaloneDetail.folderFullPath).toBe(defaultFolder.fullPath);
    expect(standaloneDetail.pathKind).toBe('file');

    // Series detail returns commonFolder for admins, redacted for regular users
    const seriesList = (await (
      await ctx.app.request('/api/series', { headers: adminHeaders })
    ).json()) as {
      items: Array<{ id: string; name: string; hasSplitFolders?: boolean }>;
    };
    const mistborn = seriesList.items.find((s) => s.name === 'Mistborn')!;
    const cradle = seriesList.items.find((s) => s.name === 'Cradle')!;
    expect(mistborn.hasSplitFolders).toBe(false);
    expect(cradle.hasSplitFolders).toBe(false);

    const mistbornAdmin = (await (
      await ctx.app.request(`/api/series/${mistborn.id}`, { headers: adminHeaders })
    ).json()) as {
      commonFolder: {
        folderId: string | null;
        folderFullPath: string;
        relativePath: string;
        fullPath: string;
        bookCount: number;
        bookIds?: string[];
      } | null;
      distinctFolders: Array<{ relativePath: string }>;
    };
    expect(mistbornAdmin.commonFolder).toEqual({
      folderId: defaultFolder.id,
      folderFullPath: defaultFolder.fullPath,
      relativePath: 'Brandon Sanderson/Mistborn',
      fullPath: `${defaultFolder.fullPath}/Brandon Sanderson/Mistborn`,
      bookCount: 2,
      bookIds: expect.any(Array),
    });
    expect(mistbornAdmin.commonFolder?.bookIds).toHaveLength(2);
    expect(mistbornAdmin.distinctFolders).toHaveLength(1);

    const cradleAdmin = (await (
      await ctx.app.request(`/api/series/${cradle.id}`, { headers: adminHeaders })
    ).json()) as {
      commonFolder: { relativePath: string; bookCount: number } | null;
    };
    expect(cradleAdmin.commonFolder?.relativePath).toBe('Will Wight/Cradle');
    expect(cradleAdmin.commonFolder?.bookCount).toBe(2);

    const mistbornUser = (await (
      await ctx.app.request(`/api/series/${mistborn.id}`, { headers: userHeaders })
    ).json()) as {
      commonFolder: unknown;
      distinctFolders: unknown[];
    };
    expect(mistbornUser.commonFolder).toBeNull();
    expect(mistbornUser.distinctFolders).toEqual([]);
  });

  it('accepts large page limits (up to 5000) and short-circuits empty pages on /api/books', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const adminHeaders = { Authorization: `Bearer ${admin.body.accessToken}` };

    await createMp3Fixture(join(ctx.audiobooksDir, 'Author One', 'Book One', '01.mp3'), {
      title: 'Book One',
      artist: 'Author One',
      album: 'Book One',
    });
    await createMp3Fixture(join(ctx.audiobooksDir, 'Author Two', 'Book Two', '01.mp3'), {
      title: 'Book Two',
      artist: 'Author Two',
      album: 'Book Two',
    });

    const scanRes = await ctx.app.request('/api/admin/scan', {
      method: 'POST',
      headers: adminHeaders,
    });
    expect(scanRes.status).toBe(200);

    const largePageRes = await ctx.app.request('/api/books?limit=2000&offset=0', {
      headers: adminHeaders,
    });
    expect(largePageRes.status).toBe(200);
    const largePageBody = (await largePageRes.json()) as {
      total: number;
      limit: number;
      offset: number;
      items: Array<{ id: string }>;
    };
    expect(largePageBody.limit).toBe(2000);
    expect(largePageBody.offset).toBe(0);
    expect(largePageBody.total).toBe(2);
    expect(largePageBody.items.length).toBe(2);

    const emptyPageRes = await ctx.app.request('/api/books?limit=2000&offset=9999', {
      headers: adminHeaders,
    });
    expect(emptyPageRes.status).toBe(200);
    const emptyPageBody = (await emptyPageRes.json()) as {
      total: number;
      limit: number;
      offset: number;
      items: Array<{ id: string }>;
    };
    expect(emptyPageBody.total).toBe(2);
    expect(emptyPageBody.items).toEqual([]);
  });

  it('merges duplicate authors, preserves bio, and refreshes book summaries', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const adminHeaders = {
      Authorization: `Bearer ${admin.body.accessToken}`,
      'Content-Type': 'application/json',
    };
    const user = await registerUser(ctx.app, 'listener');
    const userHeaders = {
      Authorization: `Bearer ${user.body.accessToken}`,
      'Content-Type': 'application/json',
    };

    await createMp3Fixture(join(ctx.audiobooksDir, 'JK Rowling', 'Book One', '01.mp3'), {
      title: 'Book One',
      artist: 'J.K. Rowling',
      album: 'Book One',
    });
    await createMp3Fixture(join(ctx.audiobooksDir, 'Joanne Rowling', 'Book Two', '01.mp3'), {
      title: 'Book Two',
      artist: 'Joanne Rowling',
      album: 'Book Two',
    });

    const scanRes = await ctx.app.request('/api/admin/scan', {
      method: 'POST',
      headers: adminHeaders,
    });
    expect(scanRes.status).toBe(200);

    const listRes = await ctx.app.request('/api/authors', { headers: adminHeaders });
    const listBody = (await listRes.json()) as {
      items: Array<{ id: string; name: string; bookCount: number }>;
    };
    const target = listBody.items.find((a) => a.name === 'J.K. Rowling')!;
    const source = listBody.items.find((a) => a.name === 'Joanne Rowling')!;
    expect(target).toBeDefined();
    expect(source).toBeDefined();

    // Add bio to source author only
    const patchRes = await ctx.app.request(`/api/authors/${source.id}`, {
      method: 'PATCH',
      headers: adminHeaders,
      body: JSON.stringify({ bio: 'British author' }),
    });
    expect(patchRes.status).toBe(200);

    // Non-admin is forbidden
    const forbiddenRes = await ctx.app.request('/api/authors/merge', {
      method: 'POST',
      headers: userHeaders,
      body: JSON.stringify({ targetAuthorId: target.id, sourceAuthorIds: [source.id] }),
    });
    expect(forbiddenRes.status).toBe(403);

    // Self-merge is rejected
    const badRes = await ctx.app.request('/api/authors/merge', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ targetAuthorId: target.id, sourceAuthorIds: [target.id] }),
    });
    expect(badRes.status).toBe(400);

    // Perform merge
    const mergeRes = await ctx.app.request('/api/authors/merge', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ targetAuthorId: target.id, sourceAuthorIds: [source.id] }),
    });
    expect(mergeRes.status).toBe(200);
    const mergeBody = (await mergeRes.json()) as {
      targetAuthorId: string;
      mergedAuthorIds: string[];
      affectedBookCount: number;
    };
    expect(mergeBody.targetAuthorId).toBe(target.id);
    expect(mergeBody.mergedAuthorIds).toEqual([source.id]);
    expect(mergeBody.affectedBookCount).toBe(1);

    // Source is gone, target now has both books and inherited bio (detail endpoint returns full bio; list returns hasBio)
    const afterRes = await ctx.app.request('/api/authors', { headers: adminHeaders });
    const afterBody = (await afterRes.json()) as {
      items: Array<{
        id: string;
        name: string;
        bookCount: number;
        bio: string | null;
        hasBio?: boolean;
      }>;
    };
    expect(afterBody.items.length).toBe(1);
    expect(afterBody.items[0]!.id).toBe(target.id);
    expect(afterBody.items[0]!.bookCount).toBe(2);
    expect(afterBody.items[0]!.bio).toBeNull();
    expect(afterBody.items[0]!.hasBio).toBe(true);

    const detailRes = await ctx.app.request(`/api/authors/${target.id}`, {
      headers: adminHeaders,
    });
    expect(detailRes.status).toBe(200);
    const detailBody = (await detailRes.json()) as { bio: string | null };
    expect(detailBody.bio).toBe('British author');
  });

  it('merges duplicate narrators and refreshes book summaries', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const adminHeaders = {
      Authorization: `Bearer ${admin.body.accessToken}`,
      'Content-Type': 'application/json',
    };
    const user = await registerUser(ctx.app, 'listener');
    const userHeaders = {
      Authorization: `Bearer ${user.body.accessToken}`,
      'Content-Type': 'application/json',
    };

    await createMp3Fixture(join(ctx.audiobooksDir, 'Author A', 'Book One', '01.mp3'), {
      title: 'Book One',
      artist: 'Author A',
      album: 'Book One',
    });
    await createMp3Fixture(join(ctx.audiobooksDir, 'Author A', 'Book Two', '01.mp3'), {
      title: 'Book Two',
      artist: 'Author A',
      album: 'Book Two',
    });

    const scanRes = await ctx.app.request('/api/admin/scan', {
      method: 'POST',
      headers: adminHeaders,
    });
    expect(scanRes.status).toBe(200);

    const booksRes = await ctx.app.request('/api/books', { headers: adminHeaders });
    const booksBody = (await booksRes.json()) as { items: Array<{ id: string; title: string }> };
    const bookOne = booksBody.items.find((b) => b.title === 'Book One')!;
    const bookTwo = booksBody.items.find((b) => b.title === 'Book Two')!;

    await ctx.app.request(`/api/books/${bookOne.id}`, {
      method: 'PATCH',
      headers: adminHeaders,
      body: JSON.stringify({ narrators: ['R.C. Bray'] }),
    });
    await ctx.app.request(`/api/books/${bookTwo.id}`, {
      method: 'PATCH',
      headers: adminHeaders,
      body: JSON.stringify({ narrators: ['Robert C. Bray'] }),
    });

    const listRes = await ctx.app.request('/api/narrators', { headers: adminHeaders });
    const listBody = (await listRes.json()) as {
      items: Array<{ id: string; name: string; bookCount: number }>;
    };
    const target = listBody.items.find((n) => n.name === 'R.C. Bray')!;
    const source = listBody.items.find((n) => n.name === 'Robert C. Bray')!;
    expect(target).toBeDefined();
    expect(source).toBeDefined();

    // Non-admin is forbidden
    const forbiddenRes = await ctx.app.request('/api/narrators/merge', {
      method: 'POST',
      headers: userHeaders,
      body: JSON.stringify({ targetNarratorId: target.id, sourceNarratorIds: [source.id] }),
    });
    expect(forbiddenRes.status).toBe(403);

    // Self-merge is rejected
    const badRes = await ctx.app.request('/api/narrators/merge', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ targetNarratorId: target.id, sourceNarratorIds: [target.id] }),
    });
    expect(badRes.status).toBe(400);

    // Perform merge
    const mergeRes = await ctx.app.request('/api/narrators/merge', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ targetNarratorId: target.id, sourceNarratorIds: [source.id] }),
    });
    expect(mergeRes.status).toBe(200);
    const mergeBody = (await mergeRes.json()) as {
      targetNarratorId: string;
      mergedNarratorIds: string[];
      affectedBookCount: number;
    };
    expect(mergeBody.targetNarratorId).toBe(target.id);
    expect(mergeBody.mergedNarratorIds).toEqual([source.id]);
    expect(mergeBody.affectedBookCount).toBe(1);

    // Source is gone, target now has both books
    const afterRes = await ctx.app.request('/api/narrators', { headers: adminHeaders });
    const afterBody = (await afterRes.json()) as {
      items: Array<{ id: string; name: string; bookCount: number }>;
    };
    expect(afterBody.items.length).toBe(1);
    expect(afterBody.items[0]!.id).toBe(target.id);
    expect(afterBody.items[0]!.bookCount).toBe(2);
  });

  it('queues batch check-audible job for authors (admin only)', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const adminHeaders = {
      Authorization: `Bearer ${admin.body.accessToken}`,
      'Content-Type': 'application/json',
    };
    const user = await registerUser(ctx.app, 'listener');
    const userHeaders = {
      Authorization: `Bearer ${user.body.accessToken}`,
      'Content-Type': 'application/json',
    };

    // Empty library returns 400
    const emptyRes = await ctx.app.request('/api/authors/batch/check-audible', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({}),
    });
    expect(emptyRes.status).toBe(400);

    await createMp3Fixture(join(ctx.audiobooksDir, 'Author One', 'Book One', '01.mp3'), {
      title: 'Book One',
      artist: 'Author One',
      album: 'Book One',
    });
    await ctx.app.request('/api/admin/scan', { method: 'POST', headers: adminHeaders });

    // Non-admin is forbidden
    const forbiddenRes = await ctx.app.request('/api/authors/batch/check-audible', {
      method: 'POST',
      headers: userHeaders,
      body: JSON.stringify({}),
    });
    expect(forbiddenRes.status).toBe(403);

    // Mock Audible fetch so no real network call is made and cancellation is deterministic
    ctx.deps.fetchFn = (_input, init) =>
      new Promise<Response>((_resolve, reject) => {
        const abortErr = new DOMException('Aborted', 'AbortError');
        if (init?.signal?.aborted) {
          reject(abortErr);
          return;
        }
        init?.signal?.addEventListener('abort', () => reject(abortErr), { once: true });
      });

    // Admin queues job
    const jobRes = await ctx.app.request('/api/authors/batch/check-audible', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ region: 'us' }),
    });
    expect(jobRes.status).toBe(202);
    const jobBody = (await jobRes.json()) as { jobId: string; kind: string; totalBooks: number };
    expect(jobBody.kind).toBe('check_authors_audible');
    expect(jobBody.totalBooks).toBe(1);

    // Cancel and wait for the background job to settle before DB teardown
    const cancelRes = await ctx.app.request(`/api/books/batch/jobs/${jobBody.jobId}/cancel`, {
      method: 'POST',
      headers: adminHeaders,
    });
    expect(cancelRes.status).toBe(200);
    const finalJob = await ctx.deps.batchJobs.waitForJob(jobBody.jobId);
    expect(finalJob?.status).toBe('cancelled');
  });

  it('syncs metadata.json sidecars on author/narrator merge and rename so scans preserve fixes', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const adminHeaders = {
      Authorization: `Bearer ${admin.body.accessToken}`,
      'Content-Type': 'application/json',
    };

    const bookOneDir = join(ctx.audiobooksDir, 'J.R.R. Tolkien', 'The Hobbit');
    const bookTwoDir = join(ctx.audiobooksDir, 'John R.R. Tolkien', 'The Silmarillion');
    await createMp3Fixture(join(bookOneDir, '01.mp3'), {
      title: 'The Hobbit',
      artist: 'J.R.R. Tolkien',
      album: 'The Hobbit',
    });
    await createMp3Fixture(join(bookTwoDir, '01.mp3'), {
      title: 'The Silmarillion',
      artist: 'John R.R. Tolkien',
      album: 'The Silmarillion',
    });

    // Write existing sidecar metadata.json with the duplicate author & narrator names
    writeFileSync(
      join(bookOneDir, 'metadata.json'),
      JSON.stringify({ title: 'The Hobbit', author: 'J.R.R. Tolkien', narrator: 'R.C. Bray' }),
      'utf8'
    );
    writeFileSync(
      join(bookTwoDir, 'metadata.json'),
      JSON.stringify({
        title: 'The Silmarillion',
        author: 'John R.R. Tolkien',
        narrator: 'Robert C. Bray',
      }),
      'utf8'
    );

    const initialScan = await ctx.app.request('/api/admin/scan', {
      method: 'POST',
      headers: adminHeaders,
    });
    expect(initialScan.status).toBe(200);

    // 1. Merge duplicate authors
    const authorsRes = await ctx.app.request('/api/authors', { headers: adminHeaders });
    const authorsBody = (await authorsRes.json()) as {
      items: Array<{ id: string; name: string }>;
    };
    const targetAuthor = authorsBody.items.find((a) => a.name === 'J.R.R. Tolkien')!;
    const sourceAuthor = authorsBody.items.find((a) => a.name === 'John R.R. Tolkien')!;

    const mergeAuthorRes = await ctx.app.request('/api/authors/merge', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        targetAuthorId: targetAuthor.id,
        sourceAuthorIds: [sourceAuthor.id],
      }),
    });
    expect(mergeAuthorRes.status).toBe(200);

    // Sidecar for the affected book should now have the merged author name
    const sidecarAfterAuthorMerge = JSON.parse(
      readFileSync(join(bookTwoDir, 'metadata.json'), 'utf8')
    ) as { author?: string };
    expect(sidecarAfterAuthorMerge.author).toBe('J.R.R. Tolkien');

    // Re-scanning must NOT overwrite the merge or re-create the duplicate author
    const rescanRes = await ctx.app.request('/api/admin/scan', {
      method: 'POST',
      headers: adminHeaders,
    });
    expect(rescanRes.status).toBe(200);

    const authorsAfterScanRes = await ctx.app.request('/api/authors', { headers: adminHeaders });
    const authorsAfterScan = (await authorsAfterScanRes.json()) as {
      items: Array<{ id: string; name: string; bookCount: number }>;
    };
    expect(authorsAfterScan.items.length).toBe(1);
    expect(authorsAfterScan.items[0]!.name).toBe('J.R.R. Tolkien');
    expect(authorsAfterScan.items[0]!.bookCount).toBe(2);

    // 2. Merge duplicate narrators and verify sidecar updated
    const narratorsRes = await ctx.app.request('/api/narrators', { headers: adminHeaders });
    const narratorsBody = (await narratorsRes.json()) as {
      items: Array<{ id: string; name: string }>;
    };
    const targetNarrator = narratorsBody.items.find((n) => n.name === 'R.C. Bray')!;
    const sourceNarrator = narratorsBody.items.find((n) => n.name === 'Robert C. Bray')!;

    const mergeNarratorRes = await ctx.app.request('/api/narrators/merge', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        targetNarratorId: targetNarrator.id,
        sourceNarratorIds: [sourceNarrator.id],
      }),
    });
    expect(mergeNarratorRes.status).toBe(200);

    const sidecarAfterNarratorMerge = JSON.parse(
      readFileSync(join(bookTwoDir, 'metadata.json'), 'utf8')
    ) as { narrator?: string };
    expect(sidecarAfterNarratorMerge.narrator).toBe('R.C. Bray');

    // 3. Rename author and verify both books' sidecars are updated
    const renameRes = await ctx.app.request(`/api/authors/${targetAuthor.id}`, {
      method: 'PATCH',
      headers: adminHeaders,
      body: JSON.stringify({ name: 'John Ronald Reuel Tolkien' }),
    });
    expect(renameRes.status).toBe(200);

    const sidecarOneAfterRename = JSON.parse(
      readFileSync(join(bookOneDir, 'metadata.json'), 'utf8')
    ) as { author?: string };
    const sidecarTwoAfterRename = JSON.parse(
      readFileSync(join(bookTwoDir, 'metadata.json'), 'utf8')
    ) as { author?: string };
    expect(sidecarOneAfterRename.author).toBe('John Ronald Reuel Tolkien');
    expect(sidecarTwoAfterRename.author).toBe('John Ronald Reuel Tolkien');
  });

  it('scopes GET /api/missing-books/unmonitored to accessible libraries and explicit permissions', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const listener = await registerUser(ctx.app, 'listener');
    const adminHeaders = {
      Authorization: `Bearer ${admin.body.accessToken}`,
      'Content-Type': 'application/json',
    };
    const listenerHeaders = {
      Authorization: `Bearer ${listener.body.accessToken}`,
    };

    const now = new Date().toISOString();
    const libA = '00000000-0000-4000-8000-00000000aa01';
    const libB = '00000000-0000-4000-8000-00000000bb02';
    ctx.deps.db
      .insert(libraries)
      .values([
        { id: libA, name: 'Allowed Lib', createdAt: now, updatedAt: now },
        { id: libB, name: 'Secret Lib', createdAt: now, updatedAt: now },
      ])
      .run();

    // Restrict listener to libA only and disallow explicit
    const updateUserRes = await ctx.app.request(`/api/admin/users/${listener.body.user.id}`, {
      method: 'PATCH',
      headers: adminHeaders,
      body: JSON.stringify({
        canAccessAllLibraries: false,
        canAccessExplicit: false,
        allowedLibraryIds: [libA],
      }),
    });
    expect(updateUserRes.status).toBe(200);

    const seriesA = '00000000-0000-4000-8000-00000000aa11';
    const seriesB = '00000000-0000-4000-8000-00000000bb22';
    const seriesExplicit = '00000000-0000-4000-8000-00000000cc33';
    ctx.deps.db
      .insert(series)
      .values([
        {
          id: seriesA,
          name: 'Allowed Series',
          nameLower: 'allowed series',
          trackedLibraryId: libA,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: seriesB,
          name: 'Secret Series',
          nameLower: 'secret series',
          trackedLibraryId: libB,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: seriesExplicit,
          name: 'Explicit Series',
          nameLower: 'explicit series',
          createdAt: now,
          updatedAt: now,
        },
      ])
      .run();

    const expBookId = '00000000-0000-4000-8000-00000000cc44';
    ctx.deps.db
      .insert(books)
      .values({
        id: expBookId,
        libraryId: libA,
        title: 'Explicit Book',
        relativePath: 'explicit-book',
        explicit: true,
        createdAt: now,
        updatedAt: now,
      })
      .run();
    ctx.deps.db
      .insert(bookSeries)
      .values({ bookId: expBookId, seriesId: seriesExplicit, sequence: '1' })
      .run();

    for (const item of [
      { key: 'asin:B0ALLOWED', asin: 'B0ALLOWED', seriesId: seriesA, title: 'Allowed Missing' },
      { key: 'asin:B0SECRET', asin: 'B0SECRET', seriesId: seriesB, title: 'Secret Missing' },
      {
        key: 'asin:B0EXPLICIT',
        asin: 'B0EXPLICIT',
        seriesId: seriesExplicit,
        title: 'Explicit Missing',
      },
      { key: 'asin:B0ORPHAN', asin: 'B0ORPHAN', seriesId: null, title: 'Orphan Missing' },
    ]) {
      const res = await ctx.app.request('/api/missing-books/unmonitored', {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify(item),
      });
      expect(res.status).toBe(200);
    }

    const restrictedRes = await ctx.app.request('/api/missing-books/unmonitored', {
      headers: listenerHeaders,
    });
    expect(restrictedRes.status).toBe(200);
    const restrictedBody = (await restrictedRes.json()) as {
      items: Array<{ key: string; title: string }>;
      keys: string[];
    };
    expect(restrictedBody.keys).toEqual(['asin:B0ALLOWED']);

    const adminRes = await ctx.app.request('/api/missing-books/unmonitored', {
      headers: adminHeaders,
    });
    expect(adminRes.status).toBe(200);
    const adminBody = (await adminRes.json()) as { keys: string[] };
    expect(adminBody.keys.length).toBe(4);
  });
});
