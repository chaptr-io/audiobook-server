import { afterEach, describe, expect, it } from 'bun:test';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { probeAudioFile } from '../src/lib/ffprobe';
import {
  filterTranslatorAuthors,
  isTranslatorAuthor,
  parseDelimitedStringList,
} from '../src/lib/metadata-utils';
import { createM4bWithChaptersAndCover, createMp3Fixture } from './helpers/fixtures';
import { createTestContext, registerUser, type TestContext } from './helpers/test-app';

describe('Extended Metadata Fields, PublishedDate & Tag/Genre Filtering', () => {
  let ctx: TestContext;

  afterEach(() => {
    ctx?.cleanup();
  });

  it('supports subtitle, publisher, publishedDate, genres, tags, language, asin, isbn, explicit, abridged across PATCH, sidecar, scan, embed, and tag filtering', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const authHeaders = {
      Authorization: `Bearer ${admin.body.accessToken}`,
      'Content-Type': 'application/json',
    };

    const book1Dir = join(ctx.audiobooksDir, 'Author One', 'Book One');
    const book1File = join(book1Dir, 'book1.m4b');
    await createM4bWithChaptersAndCover(book1File, ctx.rootDir, {
      title: 'Accidental Champion',
      artist: 'Todd Herzman',
      chapters: [{ title: 'Chapter 1', startMs: 0, endMs: 1500 }],
      includeCover: false,
    });

    // Book 2 starts with a rich metadata.json sidecar
    const book2Dir = join(ctx.audiobooksDir, 'Author Two', 'Book Two');
    await createMp3Fixture(join(book2Dir, '01.mp3'), {
      durationSec: 1.0,
      title: 'Sidecar Book',
    });
    writeFileSync(
      join(book2Dir, 'metadata.json'),
      JSON.stringify({
        title: 'Sidecar Book',
        subtitle: 'A Sidecar Subtitle',
        publisher: 'Indie Audio',
        publishedDate: '2023-11-07',
        genres: ['Sci-Fi', 'Space Opera'],
        tags: ['Favorites', 'Space'],
        language: 'English',
        asin: 'B0TEST1234',
        isbn: '9781234567890',
        explicit: true,
        abridged: true,
      }),
      'utf8'
    );

    await ctx.app.request('/api/admin/scan', { method: 'POST', headers: authHeaders });

    const list1 = (await (
      await ctx.app.request('/api/books', { headers: authHeaders })
    ).json()) as {
      items: Array<{
        id: string;
        title: string;
        subtitle: string | null;
        publisher: string | null;
        publishedYear: number | null;
        publishedDate: string | null;
        genres: string[];
        tags: string[];
        language: string | null;
        asin: string | null;
        isbn: string | null;
        explicit: boolean;
        abridged: boolean;
      }>;
    };

    const book1 = list1.items.find((b) => b.title === 'Accidental Champion')!;
    const book2 = list1.items.find((b) => b.title === 'Sidecar Book')!;

    // Verify Book 2 loaded all 10 fields from metadata.json (including derived publishedYear)
    expect(book2.subtitle).toBe('A Sidecar Subtitle');
    expect(book2.publisher).toBe('Indie Audio');
    expect(book2.publishedDate).toBe('2023-11-07');
    expect(book2.publishedYear).toBe(2023);
    expect(book2.genres).toEqual(['Sci-Fi', 'Space Opera']);
    expect(book2.tags).toEqual(['Favorites', 'Space']);
    expect(book2.language).toBe('English');
    expect(book2.asin).toBe('B0TEST1234');
    expect(book2.isbn).toBe('9781234567890');
    expect(book2.explicit).toBe(true);
    expect(book2.abridged).toBe(true);

    // Update Book 1 via PATCH with all 10 fields & write metadata.json
    const patchRes = await ctx.app.request(`/api/books/${book1.id}`, {
      method: 'PATCH',
      headers: authHeaders,
      body: JSON.stringify({
        subtitle: 'A LitRPG Adventure',
        publisher: 'Podium Audio',
        publishedDate: '2024-06-18',
        genres: ['LitRPG', 'Fantasy'],
        tags: ['Progression', 'Favorites'],
        language: 'English',
        asin: 'B0D1234567',
        isbn: '9780987654321',
        explicit: true,
        abridged: false,
        writeSidecar: true,
      }),
    });
    expect(patchRes.status).toBe(200);
    const patched = (await patchRes.json()) as {
      sidecarWritten: boolean;
      book: typeof book2;
    };
    expect(patched.sidecarWritten).toBe(true);
    expect(patched.book.subtitle).toBe('A LitRPG Adventure');
    expect(patched.book.publisher).toBe('Podium Audio');
    expect(patched.book.publishedDate).toBe('2024-06-18');
    expect(patched.book.publishedYear).toBe(2024);
    expect(patched.book.genres).toEqual(['LitRPG', 'Fantasy']);
    expect(patched.book.tags).toEqual(['Progression', 'Favorites']);
    expect(patched.book.language).toBe('English');
    expect(patched.book.asin).toBe('B0D1234567');
    expect(patched.book.isbn).toBe('9780987654321');
    expect(patched.book.explicit).toBe(true);
    expect(patched.book.abridged).toBe(false);

    // Verify metadata.json on disk contains all 10 fields
    const savedSidecar = JSON.parse(
      readFileSync(join(book1Dir, 'metadata.json'), 'utf8')
    ) as Record<string, unknown>;
    expect(savedSidecar['subtitle']).toBe('A LitRPG Adventure');
    expect(savedSidecar['publishedDate']).toBe('2024-06-18');
    expect(savedSidecar['tags']).toEqual(['Progression', 'Favorites']);
    expect(savedSidecar['explicit']).toBe(true);
    expect(savedSidecar['abridged']).toBe(false);

    // Filter by tag (case-insensitive exact match)
    const tagFavRes = await ctx.app.request('/api/books?tag=favorites', { headers: authHeaders });
    const tagFav = (await tagFavRes.json()) as { total: number };
    expect(tagFav.total).toBe(2);

    const tagProgRes = await ctx.app.request('/api/books?tag=Progression', { headers: authHeaders });
    const tagProg = (await tagProgRes.json()) as { total: number; items: Array<{ id: string }> };
    expect(tagProg.total).toBe(1);
    expect(tagProg.items[0]!.id).toBe(book1.id);

    // Filter by genre
    const genreRes = await ctx.app.request('/api/books?genre=litrpg', { headers: authHeaders });
    const genreJson = (await genreRes.json()) as { total: number; items: Array<{ id: string }> };
    expect(genreJson.total).toBe(1);
    expect(genreJson.items[0]!.id).toBe(book1.id);

    // Embed into .m4b and verify ffprobe reads back date & genre
    const embedRes = await ctx.app.request(`/api/books/${book1.id}/embed`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ embedCover: false }),
    });
    expect(embedRes.status).toBe(202);
    const done = await ctx.deps.embedder.waitForJob(book1.id);
    expect(done?.status).toBe('completed');

    const probed = await probeAudioFile(book1File);
    expect(probed.publishedDate).toBe('2024-06-18');
    expect(probed.publishedYear).toBe(2024);
    expect(probed.genres).toEqual(['LitRPG', 'Fantasy']);
  });

  it('preserves commas inside compound genres and semicolon-delimited lists', () => {
    expect(parseDelimitedStringList('Mystery, Thriller & Suspense', { allowSlash: true })).toEqual([
      'Mystery, Thriller & Suspense',
    ]);
    expect(
      parseDelimitedStringList('Relationships, Parenting & Personal Development', {
        allowSlash: true,
      })
    ).toEqual(['Relationships, Parenting & Personal Development']);
    expect(
      parseDelimitedStringList('Arts, Entertainment, & Culture', { allowSlash: true })
    ).toEqual(['Arts, Entertainment, & Culture']);
    expect(
      parseDelimitedStringList('Mystery, Thriller & Suspense; Literature & Fiction', {
        allowSlash: true,
      })
    ).toEqual(['Mystery, Thriller & Suspense', 'Literature & Fiction']);
    expect(
      parseDelimitedStringList('Mystery, Thriller & Suspense / Fiction', { allowSlash: true })
    ).toEqual(['Mystery, Thriller & Suspense', 'Fiction']);
    expect(parseDelimitedStringList('LitRPG, Fantasy', { allowSlash: true })).toEqual([
      'LitRPG',
      'Fantasy',
    ]);
    expect(
      parseDelimitedStringList(
        'Thriller & Suspense, Crime Thrillers, Domestic Thrillers, Psychological, Suspense'
      )
    ).toEqual([
      'Thriller & Suspense',
      'Crime Thrillers',
      'Domestic Thrillers',
      'Psychological',
      'Suspense',
    ]);
    expect(
      parseDelimitedStringList('Thriller & Suspense, Action & Adventure', { allowSlash: true })
    ).toEqual(['Thriller & Suspense', 'Action & Adventure']);
    expect(parseDelimitedStringList('Pop, R&B', { allowSlash: true })).toEqual(['Pop', 'R&B']);
  });

  it('detects and filters translator author entries while keeping non-translator authors', () => {
    expect(isTranslatorAuthor('Mikhail Yagupov - translator')).toBe(true);
    expect(isTranslatorAuthor('Andrew Douglas Schmitt — Translator')).toBe(true);
    expect(isTranslatorAuthor('Jane Doe (translator)')).toBe(true);
    expect(isTranslatorAuthor('Jane Doe, translator')).toBe(true);
    expect(isTranslatorAuthor('Jane Doe: translator')).toBe(true);
    expect(isTranslatorAuthor('Jane Doe - trans.')).toBe(true);
    expect(isTranslatorAuthor('Jane Doe (trans.)')).toBe(true);
    expect(isTranslatorAuthor('Jane Doe - translated by')).toBe(true);
    expect(isTranslatorAuthor('Translated by Jane Doe')).toBe(true);
    expect(isTranslatorAuthor('Translator: Jane Doe')).toBe(true);
    expect(isTranslatorAuthor('Dem Mikhailov')).toBe(false);
    expect(isTranslatorAuthor('Translator Smith')).toBe(false);
    expect(isTranslatorAuthor('   ')).toBe(false);

    expect(
      filterTranslatorAuthors(['Dem Mikhailov', 'Mikhail Yagupov - translator'])
    ).toEqual(['Dem Mikhailov']);

    // Guardrail: if all entries are tagged as translators, keep the original list
    expect(filterTranslatorAuthors(['Jane Doe - translator'])).toEqual([
      'Jane Doe - translator',
    ]);
  });

  it('filters translator authors on POST /api/books/:id/audible/apply when excludeTranslators is true', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const authHeaders = {
      Authorization: `Bearer ${admin.body.accessToken}`,
      'Content-Type': 'application/json',
    };

    const bookDir = join(ctx.audiobooksDir, 'Dem Mikhailov', 'Clan Dominance');
    await createMp3Fixture(join(bookDir, '01.mp3'), {
      durationSec: 1.0,
      title: 'Clan Dominance',
    });

    await ctx.app.request('/api/admin/scan', { method: 'POST', headers: authHeaders });
    const list = (await (
      await ctx.app.request('/api/books', { headers: authHeaders })
    ).json()) as { items: Array<{ id: string }> };
    const bookId = list.items[0]!.id;

    const applyExcludedRes = await ctx.app.request(`/api/books/${bookId}/audible/apply`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        authors: ['Dem Mikhailov', 'Mikhail Yagupov - translator'],
        excludeTranslators: true,
        writeSidecar: false,
      }),
    });
    expect(applyExcludedRes.status).toBe(200);
    const excludedBody = (await applyExcludedRes.json()) as {
      book: { author: string | null; authors: Array<{ name: string }> };
    };
    expect(excludedBody.book.author).toBe('Dem Mikhailov');
    expect(excludedBody.book.authors.map((a) => a.name)).toEqual(['Dem Mikhailov']);

    const applyIncludedRes = await ctx.app.request(`/api/books/${bookId}/audible/apply`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        authors: ['Dem Mikhailov', 'Mikhail Yagupov - translator'],
        excludeTranslators: false,
        writeSidecar: false,
      }),
    });
    expect(applyIncludedRes.status).toBe(200);
    const includedBody = (await applyIncludedRes.json()) as {
      book: { author: string | null; authors: Array<{ name: string }> };
    };
    expect(includedBody.book.author).toBe('Dem Mikhailov, Mikhail Yagupov - translator');
    expect(includedBody.book.authors.map((a) => a.name)).toEqual([
      'Dem Mikhailov',
      'Mikhail Yagupov - translator',
    ]);
  });
});
