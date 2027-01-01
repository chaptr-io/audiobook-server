import { afterEach, describe, expect, it } from 'bun:test';
import { existsSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { books } from '../src/db/schema';
import { setScanUsePathFallback } from '../src/lib/app-settings';
import type { BatchJobState, EmbedJobState } from '../src/services/events';
import { createCoverImage, createMp3Fixture } from './helpers/fixtures';
import { createTestContext, registerUser, type TestContext } from './helpers/test-app';

/**
 * Minimal store-mode ZIP parser to verify streamed ZIP integrity in tests.
 */
function parseStoreZip(buf: Uint8Array): Map<string, Uint8Array> {
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  // Locate EOCD (0x06054b50) from the end
  let eocdPos = -1;
  for (let i = buf.byteLength - 22; i >= Math.max(0, buf.byteLength - 1024); i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocdPos = i;
      break;
    }
  }
  expect(eocdPos).toBeGreaterThanOrEqual(0);

  const totalEntries = view.getUint16(eocdPos + 10, true);
  const cdOffset = view.getUint32(eocdPos + 16, true);

  const files = new Map<string, Uint8Array>();
  const decoder = new TextDecoder();
  let pos = cdOffset;

  for (let i = 0; i < totalEntries; i++) {
    expect(view.getUint32(pos, true)).toBe(0x02014b50);
    const compSize = view.getUint32(pos + 20, true);
    const uncompSize = view.getUint32(pos + 24, true);
    expect(compSize).toBe(uncompSize);
    const nameLen = view.getUint16(pos + 28, true);
    const extraLen = view.getUint16(pos + 30, true);
    const commentLen = view.getUint16(pos + 32, true);
    const localOffset = view.getUint32(pos + 42, true);
    const name = decoder.decode(buf.subarray(pos + 46, pos + 46 + nameLen));

    // Read local header to find data start
    expect(view.getUint32(localOffset, true)).toBe(0x04034b50);
    const localNameLen = view.getUint16(localOffset + 26, true);
    const localExtraLen = view.getUint16(localOffset + 28, true);
    const dataStart = localOffset + 30 + localNameLen + localExtraLen;
    files.set(name, buf.subarray(dataStart, dataStart + uncompSize));

    pos += 46 + nameLen + extraLen + commentLen;
  }

  return files;
}

describe('Batch Operations API (Phase 1)', () => {
  let ctx: TestContext;

  afterEach(() => {
    ctx?.cleanup();
  });

  async function seedTwoBooks(testCtx: TestContext) {
    const book1Dir = join(testCtx.audiobooksDir, 'Author One', 'Saga', '01 - First Dawn');
    const book2Dir = join(testCtx.audiobooksDir, 'Author One', 'Saga', '02 - Second Dusk');
    await createMp3Fixture(join(book1Dir, '01.mp3'), {
      durationSec: 1.0,
      frequency: 440,
      title: 'First Dawn',
      artist: 'Author One',
    });
    await createMp3Fixture(join(book2Dir, '01.mp3'), {
      durationSec: 1.2,
      frequency: 520,
      title: 'Second Dusk',
      artist: 'Author One',
    });

    const scanRes = await testCtx.deps.scanner.scan();
    expect(scanRes.run.status).toBe('completed');
    expect(scanRes.run.booksAdded).toBe(2);

    return { book1Dir, book2Dir };
  }

  it('supports batch mark finished/unfinished for all users and blocks regular users from admin batch routes', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const regular = await registerUser(ctx.app, 'listener');
    await seedTwoBooks(ctx);

    const listRes = await ctx.app.request('/api/books', {
      headers: { Authorization: `Bearer ${regular.body.accessToken}` },
    });
    const listJson = (await listRes.json()) as {
      items: Array<{ id: string; title: string; progress: { isFinished: boolean } | null }>;
    };
    const ids = listJson.items.map((b) => b.id);
    expect(ids).toHaveLength(2);

    // Regular user can mark finished
    const finRes = await ctx.app.request('/api/books/batch/progress', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${regular.body.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ bookIds: ids, isFinished: true }),
    });
    expect(finRes.status).toBe(200);
    const finBody = (await finRes.json()) as {
      updatedCount: number;
      items: Array<{ bookId: string; isFinished: boolean; finishedAt: string | null }>;
    };
    expect(finBody.updatedCount).toBe(2);
    expect(finBody.items.every((p) => p.isFinished && p.finishedAt !== null)).toBe(true);

    // Regular user can mark unfinished
    const unfinRes = await ctx.app.request('/api/books/batch/progress', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${regular.body.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ bookIds: ids, isFinished: false }),
    });
    expect(unfinRes.status).toBe(200);
    const unfinBody = (await unfinRes.json()) as {
      updatedCount: number;
      items: Array<{
        bookId: string;
        trackId: string | null;
        isFinished: boolean;
        positionSec: number;
      }>;
    };
    expect(
      unfinBody.items.every((p) => !p.isFinished && p.positionSec === 0 && p.trackId === null)
    ).toBe(true);

    // Admin-only batch routes reject regular user with 403
    const userHeaders = {
      Authorization: `Bearer ${regular.body.accessToken}`,
      'Content-Type': 'application/json',
    };
    expect(
      (
        await ctx.app.request('/api/books/batch/metadata', {
          method: 'PATCH',
          headers: userHeaders,
          body: JSON.stringify({ bookIds: ids, fields: { publisher: 'Nope' } }),
        })
      ).status
    ).toBe(403);
    expect(
      (
        await ctx.app.request('/api/books/batch/delete/start', {
          method: 'POST',
          headers: userHeaders,
          body: JSON.stringify({ bookIds: ids }),
        })
      ).status
    ).toBe(403);
    expect(
      (
        await ctx.app.request('/api/books/batch/embed', {
          method: 'POST',
          headers: userHeaders,
          body: JSON.stringify({ bookIds: ids }),
        })
      ).status
    ).toBe(403);
    expect(
      (
        await ctx.app.request('/api/books/batch/quick-match', {
          method: 'POST',
          headers: userHeaders,
          body: JSON.stringify({ bookIds: ids }),
        })
      ).status
    ).toBe(403);
    expect(
      (
        await ctx.app.request('/api/books/batch/rescan', {
          method: 'POST',
          headers: userHeaders,
          body: JSON.stringify({ bookIds: ids }),
        })
      ).status
    ).toBe(403);

    // Silence unused variable warning
    expect(admin.body.user.role).toBe('admin');
  });

  it('batch resets in-progress books back to unlistened (0:00, null trackId)', async () => {
    ctx = createTestContext();
    const user = await registerUser(ctx.app, 'listener');
    await seedTwoBooks(ctx);

    const headers = {
      Authorization: `Bearer ${user.body.accessToken}`,
      'Content-Type': 'application/json',
    };

    const listRes = await ctx.app.request('/api/books', { headers });
    const listJson = (await listRes.json()) as {
      items: Array<{ id: string }>;
    };
    const ids = listJson.items.map((b) => b.id);
    expect(ids).toHaveLength(2);

    // Put both books in progress at non-zero positions with their trackId set
    for (const [idx, bookId] of ids.entries()) {
      const detailRes = await ctx.app.request(`/api/books/${bookId}`, { headers });
      const detail = (await detailRes.json()) as { tracks: Array<{ id: string }> };
      const trackId = detail.tracks[0]?.id ?? null;
      expect(trackId).not.toBeNull();

      const putRes = await ctx.app.request(`/api/books/${bookId}/progress`, {
        method: 'PUT',
        headers,
        body: JSON.stringify({
          trackId,
          positionSec: 0.4 + idx * 0.2,
          isFinished: false,
        }),
      });
      expect(putRes.status).toBe(200);
    }

    // Batch reset both in-progress books
    const resetRes = await ctx.app.request('/api/books/batch/progress', {
      method: 'POST',
      headers,
      body: JSON.stringify({ bookIds: ids, isFinished: false }),
    });
    expect(resetRes.status).toBe(200);
    const resetBody = (await resetRes.json()) as {
      updatedCount: number;
      items: Array<{
        bookId: string;
        trackId: string | null;
        positionSec: number;
        isFinished: boolean;
        finishedAt: string | null;
      }>;
    };
    expect(resetBody.updatedCount).toBe(2);
    expect(
      resetBody.items.every(
        (p) => !p.isFinished && p.positionSec === 0 && p.trackId === null && p.finishedAt === null
      )
    ).toBe(true);

    // Verify persisted state on subsequent book listing
    const afterListRes = await ctx.app.request('/api/books', { headers });
    const afterList = (await afterListRes.json()) as {
      items: Array<{
        id: string;
        progress: {
          trackId: string | null;
          positionSec: number;
          isFinished: boolean;
          finishedAt: string | null;
        } | null;
      }>;
    };
    expect(
      afterList.items.every(
        (b) =>
          b.progress !== null &&
          !b.progress.isFinished &&
          b.progress.positionSec === 0 &&
          b.progress.trackId === null &&
          b.progress.finishedAt === null
      )
    ).toBe(true);
  });

  it('batch edits metadata with add/replace/remove modes, preserves series sequences, and writes sidecars', async () => {
    ctx = createTestContext();
    setScanUsePathFallback(ctx.deps.db, true);
    const admin = await registerUser(ctx.app, 'admin');
    const { book1Dir, book2Dir } = await seedTwoBooks(ctx);
    const adminHeaders = {
      Authorization: `Bearer ${admin.body.accessToken}`,
      'Content-Type': 'application/json',
    };

    const listRes = await ctx.app.request('/api/books', { headers: adminHeaders });
    const listJson = (await listRes.json()) as {
      items: Array<{ id: string; title: string; seriesIndex: string | null }>;
    };
    const ids = listJson.items.map((b) => b.id);

    // Replace series name, set publisher/language/year, add narrator & genres & tags
    const patchRes = await ctx.app.request('/api/books/batch/metadata', {
      method: 'PATCH',
      headers: adminHeaders,
      body: JSON.stringify({
        bookIds: ids,
        fields: {
          narrators: { mode: 'replace', values: ['Adam Verner'] },
          series: { mode: 'replace', name: 'Renamed Saga' },
          publisher: 'Podium Audio',
          publishedYear: 2023,
          language: 'English',
          genres: { mode: 'add', values: ['Fantasy', 'LitRPG'] },
          tags: { mode: 'add', values: ['favorites', 'binge'] },
          explicit: true,
        },
        writeSidecar: true,
      }),
    });
    expect(patchRes.status).toBe(200);
    const patchBody = (await patchRes.json()) as {
      updatedCount: number;
      sidecarsWritten: number;
      items: Array<{
        id: string;
        title: string;
        narrator: string | null;
        series: string | null;
        seriesIndex: string | null;
        publisher: string | null;
        publishedYear: number | null;
        language: string | null;
        genres: string[];
        tags: string[];
        explicit: boolean;
      }>;
    };
    expect(patchBody.updatedCount).toBe(2);
    expect(patchBody.sidecarsWritten).toBe(2);

    const b1 = patchBody.items.find((b) => b.title === 'First Dawn')!;
    const b2 = patchBody.items.find((b) => b.title === 'Second Dusk')!;
    expect(b1.series).toBe('Renamed Saga');
    expect(b1.seriesIndex).toBe('1');
    expect(b2.series).toBe('Renamed Saga');
    expect(b2.seriesIndex).toBe('2');
    expect(b1.narrator).toBe('Adam Verner');
    expect(b1.publisher).toBe('Podium Audio');
    expect(b1.publishedYear).toBe(2023);
    expect(b1.genres).toEqual(['Fantasy', 'LitRPG']);
    expect(b1.tags).toEqual(['favorites', 'binge']);
    expect(b1.explicit).toBe(true);

    // Verify sidecar files were written
    expect(existsSync(join(book1Dir, 'metadata.json'))).toBe(true);
    expect(existsSync(join(book2Dir, 'metadata.json'))).toBe(true);
    const sidecar1 = JSON.parse(readFileSync(join(book1Dir, 'metadata.json'), 'utf8')) as {
      series?: string[];
      publisher?: string;
    };
    expect(sidecar1.series).toEqual(['Renamed Saga #1']);
    expect(sidecar1.publisher).toBe('Podium Audio');

    // Remove a single tag while leaving publisher untouched
    const removeTagRes = await ctx.app.request('/api/books/batch/metadata', {
      method: 'PATCH',
      headers: adminHeaders,
      body: JSON.stringify({
        bookIds: ids,
        fields: {
          tags: { mode: 'remove', values: ['binge'] },
        },
        writeSidecar: false,
      }),
    });
    expect(removeTagRes.status).toBe(200);
    const afterRemove = (await removeTagRes.json()) as {
      items: Array<{ tags: string[]; publisher: string | null }>;
    };
    expect(afterRemove.items.every((b) => b.tags.join(',') === 'favorites')).toBe(true);
    expect(afterRemove.items.every((b) => b.publisher === 'Podium Audio')).toBe(true);
  });

  it('runs sequential batch re-scan on selected books without scanning unrelated books', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const { book1Dir } = await seedTwoBooks(ctx);
    const adminHeaders = {
      Authorization: `Bearer ${admin.body.accessToken}`,
      'Content-Type': 'application/json',
    };

    const listRes = await ctx.app.request('/api/books', { headers: adminHeaders });
    const listJson = (await listRes.json()) as {
      items: Array<{ id: string; title: string }>;
    };
    const book1 = listJson.items.find((b) => b.title === 'First Dawn')!;

    // Write a new sidecar metadata.json for book 1 on disk
    writeFileSync(
      join(book1Dir, 'metadata.json'),
      JSON.stringify({ title: 'First Dawn (Revised)', publisher: 'Sidecar Press' }),
      'utf8'
    );

    const rescanRes = await ctx.app.request('/api/books/batch/rescan', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ bookIds: [book1.id], rescanMetadata: true }),
    });
    expect(rescanRes.status).toBe(202);
    const started = (await rescanRes.json()) as BatchJobState;
    const finished = await ctx.deps.batchJobs.waitForJob(started.jobId);
    expect(finished?.status).toBe('completed');
    expect(finished?.succeededCount).toBe(1);

    const detailRes = await ctx.app.request(`/api/books/${book1.id}`, { headers: adminHeaders });
    const detail = (await detailRes.json()) as { title: string; publisher: string | null };
    expect(detail.title).toBe('First Dawn (Revised)');
    expect(detail.publisher).toBe('Sidecar Press');
  });

  it('runs sequential batch Quick Match with mocked Audible responses and respects skipIfAsin & overwriteFields', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    await seedTwoBooks(ctx);
    const adminHeaders = {
      Authorization: `Bearer ${admin.body.accessToken}`,
      'Content-Type': 'application/json',
    };

    const listRes = await ctx.app.request('/api/books', { headers: adminHeaders });
    const listJson = (await listRes.json()) as {
      items: Array<{ id: string; title: string }>;
    };
    const book1 = listJson.items.find((b) => b.title === 'First Dawn')!;
    const book2 = listJson.items.find((b) => b.title === 'Second Dusk')!;

    // Give book2 an existing ASIN so skipIfAsin skips it
    await ctx.app.request(`/api/books/${book2.id}`, {
      method: 'PATCH',
      headers: adminHeaders,
      body: JSON.stringify({ asin: 'B0EXISTING01', writeSidecar: false }),
    });

    // Mock Audible catalog + Audnexus lookup
    ctx.deps.fetchFn = async (input) => {
      const url =
        typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('api.audible.com/1.0/catalog/products')) {
        return new Response(
          JSON.stringify({
            products: [
              {
                asin: 'B0MATCH0001',
                title: 'First Dawn',
                authors: [{ name: 'Author One' }],
                narrators: [{ name: 'Famous Narrator' }],
                publisher_name: 'Audible Studios',
                release_date: '2022-06-15',
                language: 'english',
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('api.audnex.us/books/B0MATCH0001')) {
        return new Response(
          JSON.stringify({
            asin: 'B0MATCH0001',
            title: 'First Dawn',
            subtitle: 'Book One',
            authors: [{ name: 'Author One' }],
            narrators: [{ name: 'Famous Narrator' }],
            publisherName: 'Audible Studios',
            releaseDate: '2022-06-15T00:00:00.000Z',
            language: 'english',
            summary: '<p>An epic beginning.</p>',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('Not found', { status: 404 });
    };

    const qmRes = await ctx.app.request('/api/books/batch/quick-match', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        bookIds: [book1.id, book2.id],
        region: 'us',
        overwriteFields: false,
        overwriteCover: false,
        skipIfAsin: true,
        writeSidecar: false,
      }),
    });
    expect(qmRes.status).toBe(202);
    const started = (await qmRes.json()) as BatchJobState;
    const finished = await ctx.deps.batchJobs.waitForJob(started.jobId);
    expect(finished?.status).toBe('completed');
    expect(finished?.succeededCount).toBe(1);
    expect(finished?.skippedCount).toBe(1);

    const b1Detail = (await (
      await ctx.app.request(`/api/books/${book1.id}`, { headers: adminHeaders })
    ).json()) as {
      asin: string | null;
      narrator: string | null;
      publisher: string | null;
      description: string | null;
    };
    expect(b1Detail.asin).toBe('B0MATCH0001');
    expect(b1Detail.narrator).toBe('Famous Narrator');
    expect(b1Detail.publisher).toBe('Audible Studios');
    expect(b1Detail.description).toBe('<p>An epic beginning.</p>');
  });

  it('Quick Match picks the right series book (Book 4 over Book 11), clears stale subtitle on overwrite, and skips on sequence conflict', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const adminHeaders = {
      Authorization: `Bearer ${admin.body.accessToken}`,
      'Content-Type': 'application/json',
    };

    const book4Dir = join(
      ctx.audiobooksDir,
      'The Order of Architects',
      'The Order of Architects Book 04'
    );
    await createMp3Fixture(
      join(book4Dir, 'The_Order_of_Architects_4_by_Oleg_Sapphire_&_Yuri_Vinokuroff.mp3'),
      {
        durationSec: 1.0,
        frequency: 440,
        title: 'The Order of Architects',
        artist: 'Oleg Sapphire, Yuri Vinokuroff, Christopher Michael Jarrett - Translator',
      }
    );

    const scanRes = await ctx.deps.scanner.scan();
    expect(scanRes.run.booksAdded).toBe(1);

    const listJson = (await (
      await ctx.app.request('/api/books', { headers: adminHeaders })
    ).json()) as { items: Array<{ id: string }> };
    const bookId = listJson.items[0]!.id;

    // Seed pre-match metadata matching the real-world scenario (subtitle holds "Book 4")
    await ctx.app.request(`/api/books/${bookId}`, {
      method: 'PATCH',
      headers: adminHeaders,
      body: JSON.stringify({
        title: 'The Order of Architects',
        subtitle: 'The Order of Architects, Book 4',
        writeSidecar: false,
      }),
    });

    const requestedUrls: string[] = [];

    // 1. If Audible ONLY returns Book 11, Quick Match must skip instead of mismatching
    ctx.deps.fetchFn = async (input) => {
      const url =
        typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      requestedUrls.push(url);
      if (url.includes('api.audible.com/1.0/catalog/products')) {
        return new Response(
          JSON.stringify({
            products: [
              {
                asin: 'B0HMSC92Z5',
                title: 'The Order of Architects: Book 11',
                authors: [{ name: 'Oleg Sapphire' }, { name: 'Yuri Vinokuroff' }],
                narrators: [{ name: 'Kevin T. Collins' }],
                series: [{ title: 'The Order of Architects', sequence: '11' }],
                runtime_length_min: 680,
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('Not found', { status: 404 });
    };

    const skipRes = await ctx.app.request('/api/books/batch/quick-match', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        bookIds: [bookId],
        region: 'us',
        overwriteFields: true,
        overwriteCover: false,
        writeSidecar: false,
      }),
    });
    expect(skipRes.status).toBe(202);
    const skipFinished = await ctx.deps.batchJobs.waitForJob(
      ((await skipRes.json()) as BatchJobState).jobId
    );
    expect(skipFinished?.skippedCount).toBe(1);
    expect(skipFinished?.succeededCount).toBe(0);
    // Verify the very first search query included "Book 4" and cleaned primary author
    expect(requestedUrls[0]).toContain('title=The+Order+of+Architects+Book+4');
    expect(requestedUrls[0]).toContain('author=Oleg+Sapphire');

    // 2. When Audible returns Book 11 FIRST and Book 4 SECOND, Quick Match selects Book 4
    //    and clears the now-redundant local subtitle when overwriteFields=true.
    ctx.deps.fetchFn = async (input) => {
      const url =
        typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('api.audible.com/1.0/catalog/products')) {
        return new Response(
          JSON.stringify({
            products: [
              {
                asin: 'B0HMSC92Z5',
                title: 'The Order of Architects: Book 11',
                authors: [{ name: 'Oleg Sapphire' }, { name: 'Yuri Vinokuroff' }],
                narrators: [{ name: 'Kevin T. Collins' }],
                series: [{ title: 'The Order of Architects', sequence: '11' }],
                release_date: '2026-11-10',
                runtime_length_min: 680,
              },
              {
                asin: 'B0BOOK0004',
                title: 'The Order of Architects: Book 4',
                authors: [{ name: 'Oleg Sapphire' }, { name: 'Yuri Vinokuroff' }],
                narrators: [{ name: 'Kevin T. Collins' }],
                series: [{ title: 'The Order of Architects', sequence: '4' }],
                release_date: '2025-04-15',
                runtime_length_min: 598,
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('Not found', { status: 404 });
    };

    const okRes = await ctx.app.request('/api/books/batch/quick-match', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        bookIds: [bookId],
        region: 'us',
        overwriteFields: true,
        overwriteCover: false,
        writeSidecar: false,
      }),
    });
    expect(okRes.status).toBe(202);
    const okFinished = await ctx.deps.batchJobs.waitForJob(
      ((await okRes.json()) as BatchJobState).jobId
    );
    expect(okFinished?.succeededCount).toBe(1);

    const detail = (await (
      await ctx.app.request(`/api/books/${bookId}`, { headers: adminHeaders })
    ).json()) as {
      title: string;
      subtitle: string | null;
      asin: string | null;
      series: string | null;
      seriesIndex: string | null;
    };
    expect(detail.title).toBe('The Order of Architects: Book 4');
    expect(detail.subtitle).toBeNull();
    expect(detail.asin).toBe('B0BOOK0004');
    expect(detail.series).toBe('The Order of Architects');
    expect(detail.seriesIndex).toBe('4');
  });

  it('streams a valid store-mode ZIP archive for multi-book downloads (JSON and form POST)', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const regular = await registerUser(ctx.app, 'listener');
    const { book1Dir, book2Dir } = await seedTwoBooks(ctx);

    const listRes = await ctx.app.request('/api/books', {
      headers: { Authorization: `Bearer ${regular.body.accessToken}` },
    });
    const listJson = (await listRes.json()) as {
      items: Array<{ id: string; title: string }>;
    };
    const ids = listJson.items.map((b) => b.id);

    // 1. JSON POST
    const zipRes = await ctx.app.request('/api/books/batch/download', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${regular.body.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ bookIds: ids }),
    });
    expect(zipRes.status).toBe(200);
    expect(zipRes.headers.get('content-type')).toBe('application/zip');
    expect(zipRes.headers.get('content-disposition')).toContain('audiobooks-2-items.zip');

    const zipBytes = new Uint8Array(await zipRes.arrayBuffer());
    const extracted = parseStoreZip(zipBytes);
    expect(extracted.size).toBe(2);

    const expectedMp31 = new Uint8Array(readFileSync(join(book1Dir, '01.mp3')));
    const expectedMp32 = new Uint8Array(readFileSync(join(book2Dir, '01.mp3')));
    expect(extracted.get('First Dawn/01.mp3')).toEqual(expectedMp31);
    expect(extracted.get('Second Dusk/01.mp3')).toEqual(expectedMp32);

    // 2. Native form-urlencoded POST with cookie auth
    const formRes = await ctx.app.request('/api/books/batch/download', {
      method: 'POST',
      headers: {
        Cookie: regular.cookieHeader,
        Origin: 'http://localhost',
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: `bookIds=${encodeURIComponent(JSON.stringify(ids))}`,
    });
    expect(formRes.status).toBe(200);
    const formExtracted = parseStoreZip(new Uint8Array(await formRes.arrayBuffer()));
    expect(formExtracted.size).toBe(2);

    // 3. Ticketed GET flow (used by Web + Android WebView DownloadManager)
    const ticketRes = await ctx.app.request('/api/books/batch/download/ticket', {
      method: 'POST',
      headers: {
        Cookie: regular.cookieHeader,
        Origin: 'http://localhost',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ bookIds: ids }),
    });
    expect(ticketRes.status).toBe(200);
    const { ticket, expiresInSec } = (await ticketRes.json()) as {
      ticket: string;
      expiresInSec: number;
    };
    expect(ticket.length).toBeGreaterThan(10);
    expect(expiresInSec).toBeGreaterThan(0);

    // First GET (simulates WebView probing headers) + second GET (simulates Android DownloadManager)
    for (let attempt = 0; attempt < 2; attempt++) {
      const getRes = await ctx.app.request(
        `/api/books/batch/download?ticket=${encodeURIComponent(ticket)}`,
        {
          method: 'GET',
          headers: { Cookie: regular.cookieHeader },
        }
      );
      expect(getRes.status).toBe(200);
      expect(getRes.headers.get('content-type')).toBe('application/zip');
      expect(getRes.headers.get('content-disposition')).toContain('audiobooks-2-items.zip');
      const getExtracted = parseStoreZip(new Uint8Array(await getRes.arrayBuffer()));
      expect(getExtracted.size).toBe(2);
      expect(getExtracted.get('First Dawn/01.mp3')).toEqual(expectedMp31);
      expect(getExtracted.get('Second Dusk/01.mp3')).toEqual(expectedMp32);
    }

    // Cross-user ticket reuse is rejected
    const crossUserRes = await ctx.app.request(
      `/api/books/batch/download?ticket=${encodeURIComponent(ticket)}`,
      {
        method: 'GET',
        headers: { Authorization: `Bearer ${admin.body.accessToken}` },
      }
    );
    expect(crossUserRes.status).toBe(400);

    // Unknown ticket is rejected
    const badTicketRes = await ctx.app.request(
      '/api/books/batch/download?ticket=not-a-real-ticket',
      {
        method: 'GET',
        headers: { Cookie: regular.cookieHeader },
      }
    );
    expect(badTicketRes.status).toBe(400);

    // User without download permission is rejected on ticket creation and GET download
    const noDlUser = await registerUser(ctx.app, 'nodl');
    const permRes = await ctx.app.request(`/api/admin/users/${noDlUser.body.user.id}`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${admin.body.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ canDownload: false }),
    });
    expect(permRes.status).toBe(200);
    const forbiddenTicketRes = await ctx.app.request('/api/books/batch/download/ticket', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${noDlUser.body.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ bookIds: ids }),
    });
    expect(forbiddenTicketRes.status).toBe(403);
    const forbiddenGetRes = await ctx.app.request(
      `/api/books/batch/download?ticket=${encodeURIComponent(ticket)}`,
      {
        method: 'GET',
        headers: { Authorization: `Bearer ${noDlUser.body.accessToken}` },
      }
    );
    expect(forbiddenGetRes.status).toBe(403);
    expect(admin.body.user.role).toBe('admin');
  });

  it('deletes selected books from DB only or also deletes files from disk when opted in', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const { book1Dir, book2Dir } = await seedTwoBooks(ctx);
    const adminHeaders = {
      Authorization: `Bearer ${admin.body.accessToken}`,
      'Content-Type': 'application/json',
    };

    const listRes = await ctx.app.request('/api/books', { headers: adminHeaders });
    const listJson = (await listRes.json()) as {
      items: Array<{ id: string; title: string }>;
    };
    const book1 = listJson.items.find((b) => b.title === 'First Dawn')!;
    const book2 = listJson.items.find((b) => b.title === 'Second Dusk')!;

    // Delete book 1 from DB only -> files stay on disk
    const dbOnlyRes = await ctx.app.request('/api/books/batch/delete/start', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ bookIds: [book1.id], mode: 'db_only' }),
    });
    expect(dbOnlyRes.status).toBe(202);
    const dbOnlyJob = (await dbOnlyRes.json()) as { jobId: string };
    const dbOnlyDone = await ctx.deps.batchJobs.waitForJob(dbOnlyJob.jobId);
    expect(dbOnlyDone?.status).toBe('completed');
    expect(dbOnlyDone?.succeededCount).toBe(1);
    expect(existsSync(join(book1Dir, '01.mp3'))).toBe(true);

    // Delete book 2 WITH deleteFiles=true -> folder deleted from disk
    const withFilesRes = await ctx.app.request('/api/books/batch/delete/start', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ bookIds: [book2.id], deleteFiles: true }),
    });
    expect(withFilesRes.status).toBe(202);
    const withFilesJob = (await withFilesRes.json()) as { jobId: string };
    const withFilesDone = await ctx.deps.batchJobs.waitForJob(withFilesJob.jobId);
    expect(withFilesDone?.status).toBe('completed');
    expect(withFilesDone?.succeededCount).toBe(1);
    expect(existsSync(book2Dir)).toBe(false);

    // Verify DB now has 0 books
    const afterRes = await ctx.app.request('/api/books', { headers: adminHeaders });
    const afterJson = (await afterRes.json()) as { total: number };
    expect(afterJson.total).toBe(0);
  });

  it('queues sequential batch metadata embedding and emits batch_progress events', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    await seedTwoBooks(ctx);
    const adminHeaders = {
      Authorization: `Bearer ${admin.body.accessToken}`,
      'Content-Type': 'application/json',
    };

    const listRes = await ctx.app.request('/api/books', { headers: adminHeaders });
    const listJson = (await listRes.json()) as { items: Array<{ id: string }> };
    const ids = listJson.items.map((b) => b.id);

    const receivedEvents: BatchJobState[] = [];
    const receivedEmbedEvents: EmbedJobState[] = [];
    const unsub = ctx.deps.events.subscribe((ev) => {
      if (ev.type === 'batch_progress') {
        receivedEvents.push(ev.job);
      } else if (ev.type === 'embed_progress') {
        receivedEmbedEvents.push(ev.job);
      }
    });

    const embedRes = await ctx.app.request('/api/books/batch/embed', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ bookIds: ids, embedCover: false }),
    });
    expect(embedRes.status).toBe(202);
    const started = (await embedRes.json()) as BatchJobState;
    const finished = await ctx.deps.batchJobs.waitForJob(started.jobId);
    unsub();

    expect(finished?.status).toBe('completed');
    expect(finished?.succeededCount).toBe(2);
    expect(finished?.failedCount).toBe(0);
    expect(receivedEvents.length).toBeGreaterThanOrEqual(3);
    expect(receivedEvents[receivedEvents.length - 1]?.status).toBe('completed');
    expect(receivedEmbedEvents.length).toBeGreaterThanOrEqual(2);
    expect(receivedEmbedEvents.every((e) => e.batchJobId === started.jobId)).toBe(true);
    expect(new Set(receivedEmbedEvents.map((e) => e.bookTitle))).toEqual(
      new Set(['First Dawn', 'Second Dusk'])
    );
  });

  it('batch imports embedded audio file metadata and repairs metadata.json via bookIds and libraryId', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const { book1Dir, book2Dir } = await seedTwoBooks(ctx);
    const adminHeaders = {
      Authorization: `Bearer ${admin.body.accessToken}`,
      'Content-Type': 'application/json',
    };

    // Write bad ABS-style metadata.json files with wrong authors and chapters
    writeFileSync(
      join(book1Dir, 'metadata.json'),
      JSON.stringify({
        title: 'Wrong Sidecar 1',
        authors: ['Wrong Series Folder'],
        asin: 'B0KEEPME01',
        chapters: [{ id: 0, start: 0, end: 5, title: 'Intro' }],
      }),
      'utf8'
    );
    writeFileSync(
      join(book2Dir, 'metadata.json'),
      JSON.stringify({
        title: 'Wrong Sidecar 2',
        authors: ['Wrong Series Folder'],
        asin: 'B0KEEPME02',
      }),
      'utf8'
    );

    // Incremental scan picks up the bad sidecar values (default sidecar_first)
    await ctx.app.request('/api/admin/scan', {
      method: 'POST',
      headers: adminHeaders,
    });

    const listJson = (await (
      await ctx.app.request('/api/books', { headers: adminHeaders })
    ).json()) as {
      items: Array<{ id: string; libraryId: string; title: string; author: string | null }>;
    };
    expect(listJson.items.every((b) => b.author === 'Wrong Series Folder')).toBe(true);
    const libraryId = listJson.items[0]!.libraryId;

    // Trigger batch import by libraryId with writeSidecar: true
    const importRes = await ctx.app.request('/api/books/batch/import-file-metadata', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        libraryId,
        writeSidecar: true,
        importCover: false,
      }),
    });
    expect(importRes.status).toBe(202);
    const started = (await importRes.json()) as BatchJobState;
    expect(started.kind).toBe('import_file_metadata');

    const finished = await ctx.deps.batchJobs.waitForJob(started.jobId);
    expect(finished?.status).toBe('completed');
    expect(finished?.succeededCount).toBe(2);
    expect(finished?.failedCount).toBe(0);

    const afterList = (await (
      await ctx.app.request('/api/books', { headers: adminHeaders })
    ).json()) as {
      items: Array<{ title: string; author: string | null; asin: string | null }>;
    };
    const b1 = afterList.items.find((b) => b.title === 'First Dawn')!;
    const b2 = afterList.items.find((b) => b.title === 'Second Dusk')!;
    expect(b1.author).toBe('Author One');
    expect(b1.asin).toBe('B0KEEPME01');
    expect(b2.author).toBe('Author One');
    expect(b2.asin).toBe('B0KEEPME02');

    // Verify metadata.json files were repaired on disk while preserving extra keys like chapters
    const sc1 = JSON.parse(readFileSync(join(book1Dir, 'metadata.json'), 'utf8')) as {
      title?: string;
      author?: string;
      authors?: unknown;
      asin?: string;
      chapters?: Array<{ title: string }>;
    };
    expect(sc1.title).toBe('First Dawn');
    expect(sc1.author).toBe('Author One');
    expect(sc1.authors).toBeUndefined();
    expect(sc1.asin).toBe('B0KEEPME01');
    expect(sc1.chapters?.[0]?.title).toBe('Intro');
  });

  it('Quick Match with overwriteCover and writeSidecar does not trigger Cover refreshed on subsequent scan', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const adminHeaders = {
      Authorization: `Bearer ${admin.body.accessToken}`,
      'Content-Type': 'application/json',
    };

    const bookDir = join(ctx.audiobooksDir, 'SciFi Author', 'Altered Carbon');
    await createMp3Fixture(join(bookDir, '01.mp3'), {
      title: 'Altered Carbon',
      artist: 'SciFi Author',
      album: 'Altered Carbon',
      durationSec: 2,
    });
    // Include a legacy .jpeg sidecar to ensure writeSidecarCover cleans it up when writing cover.jpg
    await createCoverImage(join(bookDir, 'cover.jpeg'), 'red');

    await ctx.deps.scanner.scan();

    const listJson = (await (
      await ctx.app.request('/api/books', { headers: adminHeaders })
    ).json()) as { items: Array<{ id: string; title: string }> };
    const book = listJson.items[0]!;

    const mockCoverPath = join(ctx.rootDir, 'audible-qm-cover.jpg');
    await createCoverImage(mockCoverPath, 'teal');
    const mockCoverBytes = readFileSync(mockCoverPath);
    const mockCoverUrl = 'https://m.media-amazon.com/images/I/mock-qm-cover.jpg';

    ctx.deps.fetchFn = async (input) => {
      const url =
        typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('api.audible.com/1.0/catalog/products')) {
        return new Response(
          JSON.stringify({
            products: [
              {
                asin: 'B0SCIFI001',
                title: 'Altered Carbon',
                authors: [{ name: 'SciFi Author' }],
                narrators: [{ name: 'Todd McLaren' }],
                publisher_name: 'Tantor Audio',
                release_date: '2008-05-01',
                language: 'english',
                product_images: { '1024': mockCoverUrl },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('api.audnex.us/books/B0SCIFI001')) {
        return new Response(
          JSON.stringify({
            asin: 'B0SCIFI001',
            title: 'Altered Carbon',
            authors: [{ name: 'SciFi Author' }],
            narrators: [{ name: 'Todd McLaren' }],
            publisherName: 'Tantor Audio',
            releaseDate: '2008-05-01T00:00:00.000Z',
            language: 'english',
            image: mockCoverUrl,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url === mockCoverUrl) {
        return new Response(mockCoverBytes, {
          status: 200,
          headers: { 'Content-Type': 'image/jpeg' },
        });
      }
      return new Response('Not found', { status: 404 });
    };

    const qmRes = await ctx.app.request('/api/books/batch/quick-match', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        bookIds: [book.id],
        region: 'us',
        overwriteFields: true,
        overwriteCover: true,
        skipIfAsin: false,
        writeSidecar: true,
      }),
    });
    expect(qmRes.status).toBe(202);
    const started = (await qmRes.json()) as BatchJobState;
    const finished = await ctx.deps.batchJobs.waitForJob(started.jobId);
    expect(finished?.status).toBe('completed');
    expect(finished?.succeededCount).toBe(1);

    expect(existsSync(join(bookDir, 'cover.jpg'))).toBe(true);
    expect(existsSync(join(bookDir, 'cover.jpeg'))).toBe(false);

    // Immediate library scan must NOT report spurious "Cover refreshed"
    const postQmScan = (await (
      await ctx.app.request('/api/admin/scan', { method: 'POST', headers: adminHeaders })
    ).json()) as { id: string; booksAdded: number; booksUpdated: number };
    expect(postQmScan.booksAdded).toBe(0);
    expect(postQmScan.booksUpdated).toBe(0);

    // Manually replacing sidecar cover with a newer mtime MUST still trigger "Cover refreshed"
    const sidecarCoverPath = join(bookDir, 'cover.jpg');
    await createCoverImage(sidecarCoverPath, 'purple');
    const futureTime = new Date(Date.now() + 5000);
    utimesSync(sidecarCoverPath, futureTime, futureTime);

    const manualScan = (await (
      await ctx.app.request('/api/admin/scan', { method: 'POST', headers: adminHeaders })
    ).json()) as { id: string; booksUpdated: number };
    expect(manualScan.booksUpdated).toBe(1);

    const manualItems = (await (
      await ctx.app.request(`/api/admin/scan/${manualScan.id}/items`, { headers: adminHeaders })
    ).json()) as { items: Array<{ reasons: string[] }> };
    expect(manualItems.items[0]?.reasons).toContain('Cover refreshed');

    // A second immediate scan after refreshing a future-dated cover must also stay clean
    const followUpScan = (await (
      await ctx.app.request('/api/admin/scan', { method: 'POST', headers: adminHeaders })
    ).json()) as { booksUpdated: number };
    expect(followUpScan.booksUpdated).toBe(0);
  });

  it('keeps series/author casing consistent across DB, sibling books, sidecars, and scans during Quick Match', async () => {
    ctx = createTestContext();
    setScanUsePathFallback(ctx.deps.db, true);
    const admin = await registerUser(ctx.app, 'admin');
    const adminHeaders = {
      Authorization: `Bearer ${admin.body.accessToken}`,
      'Content-Type': 'application/json',
    };

    // 3-level folder with lowercase "Limitless lands" + Book 2 sidecar also lowercase
    const book1Dir = join(
      ctx.audiobooksDir,
      'dean henegar',
      'Limitless lands',
      '01 - Limitless Lands Book 01'
    );
    const book2Dir = join(
      ctx.audiobooksDir,
      'dean henegar',
      'Limitless lands',
      '02 - Limitless Lands Book 02'
    );
    const book3Dir = join(ctx.audiobooksDir, 'Other Author', 'Standalone Title');

    await createMp3Fixture(join(book1Dir, '01.mp3'), {
      title: 'Limitless Lands Book 01',
      artist: 'dean henegar',
      durationSec: 2,
    });
    await createMp3Fixture(join(book2Dir, '01.mp3'), {
      title: 'Limitless Lands Book 02',
      artist: 'dean henegar',
      durationSec: 2,
    });
    writeFileSync(
      join(book2Dir, 'metadata.json'),
      JSON.stringify({
        title: 'Limitless Lands Book 02',
        author: 'dean henegar',
        series: 'Limitless lands',
        seriesIndex: '2',
      }),
      'utf8'
    );
    await createMp3Fixture(join(book3Dir, '01.mp3'), {
      title: 'Standalone Title',
      artist: 'Other Author',
      durationSec: 2,
    });

    await ctx.deps.scanner.scan();

    const initialList = (await (
      await ctx.app.request('/api/books', { headers: adminHeaders })
    ).json()) as {
      items: Array<{
        id: string;
        title: string;
        author: string | null;
        series: string | null;
      }>;
    };
    const book1 = initialList.items.find((b) => b.title === 'Limitless Lands Book 01')!;
    const book2 = initialList.items.find((b) => b.title === 'Limitless Lands Book 02')!;
    const book3 = initialList.items.find((b) => b.title === 'Standalone Title')!;
    expect(book1.series).toBe('Limitless lands');
    expect(book2.series).toBe('Limitless lands');
    expect(book1.author).toBe('dean henegar');

    // Mock Audible returning properly capitalized "Limitless Lands" and "Dean Henegar"
    ctx.deps.fetchFn = async (input) => {
      const url =
        typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('api.audible.com/1.0/catalog/products')) {
        if (url.includes('Standalone')) {
          return new Response(
            JSON.stringify({
              products: [
                {
                  asin: 'B0STAND003',
                  title: 'Standalone Title',
                  authors: [{ name: 'Other Author' }],
                  series: [{ title: 'LIMITLESS LANDS', sequence: '3' }],
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response(
          JSON.stringify({
            products: [
              {
                asin: 'B0LIMIT001',
                title: 'Limitless Lands Book 01',
                authors: [{ name: 'Dean Henegar' }],
                series: [{ title: 'Limitless Lands', sequence: '1' }],
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('Not found', { status: 404 });
    };

    // 1. Quick Match ONLY Book 1 with overwriteFields: true -> updates canonical entity casing
    //    to "Limitless Lands" / "Dean Henegar" across DB + sibling Book 2 + Book 1 sidecar
    const qm1Res = await ctx.app.request('/api/books/batch/quick-match', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        bookIds: [book1.id],
        region: 'us',
        overwriteFields: true,
        overwriteCover: false,
        skipIfAsin: false,
        writeSidecar: true,
      }),
    });
    expect(qm1Res.status).toBe(202);
    const qm1Job = (await qm1Res.json()) as BatchJobState;
    const qm1Done = await ctx.deps.batchJobs.waitForJob(qm1Job.jobId);
    expect(qm1Done?.succeededCount).toBe(1);

    const b1After = (await (
      await ctx.app.request(`/api/books/${book1.id}`, { headers: adminHeaders })
    ).json()) as {
      author: string | null;
      series: string | null;
      seriesList: Array<{ name: string; sequence: string | null }>;
    };
    expect(b1After.author).toBe('Dean Henegar');
    expect(b1After.series).toBe('Limitless Lands');
    expect(b1After.seriesList[0]?.name).toBe('Limitless Lands');

    const b1Sidecar = JSON.parse(readFileSync(join(book1Dir, 'metadata.json'), 'utf8')) as {
      author?: string;
      series?: string[];
    };
    expect(b1Sidecar.author).toBe('Dean Henegar');
    expect(b1Sidecar.series).toEqual(['Limitless Lands #1']);

    // Sibling Book 2's denormalized DB columns were also refreshed to canonical casing
    const b2After = (await (
      await ctx.app.request(`/api/books/${book2.id}`, { headers: adminHeaders })
    ).json()) as { author: string | null; series: string | null };
    expect(b2After.author).toBe('Dean Henegar');
    expect(b2After.series).toBe('Limitless Lands');

    // Immediate scan must report 0 updates (even though Book 2's sidecar on disk still says
    // lowercase "Limitless lands") and preserve canonical "Limitless Lands" casing
    const scanAfterQm1 = (await (
      await ctx.app.request('/api/admin/scan', { method: 'POST', headers: adminHeaders })
    ).json()) as { booksUpdated: number };
    expect(scanAfterQm1.booksUpdated).toBe(0);

    // 2. Quick Match Book 3 with overwriteFields: false while Audible returns ALL-CAPS
    //    "LIMITLESS LANDS" -> preserves canonical "Limitless Lands" in DB AND sidecar
    const qm3Res = await ctx.app.request('/api/books/batch/quick-match', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        bookIds: [book3.id],
        region: 'us',
        overwriteFields: false,
        overwriteCover: false,
        skipIfAsin: false,
        writeSidecar: true,
      }),
    });
    expect(qm3Res.status).toBe(202);
    const qm3Job = (await qm3Res.json()) as BatchJobState;
    const qm3Done = await ctx.deps.batchJobs.waitForJob(qm3Job.jobId);
    expect(qm3Done?.succeededCount).toBe(1);

    const b3After = (await (
      await ctx.app.request(`/api/books/${book3.id}`, { headers: adminHeaders })
    ).json()) as { series: string | null; seriesList: Array<{ name: string }> };
    expect(b3After.series).toBe('Limitless Lands');
    expect(b3After.seriesList[0]?.name).toBe('Limitless Lands');

    const b3Sidecar = JSON.parse(readFileSync(join(book3Dir, 'metadata.json'), 'utf8')) as {
      series?: string[];
    };
    expect(b3Sidecar.series).toEqual(['Limitless Lands #3']);

    const scanAfterQm3 = (await (
      await ctx.app.request('/api/admin/scan', { method: 'POST', headers: adminHeaders })
    ).json()) as { booksUpdated: number };
    expect(scanAfterQm3.booksUpdated).toBe(0);
  });

  it('enforces admin auth and returns 404/409 for invalid or already-finished batch job cancel requests', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const listener = await registerUser(ctx.app, 'listener');
    await seedTwoBooks(ctx);

    const adminHeaders = {
      Authorization: `Bearer ${admin.body.accessToken}`,
      'Content-Type': 'application/json',
    };
    const userHeaders = {
      Authorization: `Bearer ${listener.body.accessToken}`,
      'Content-Type': 'application/json',
    };

    const listJson = (await (
      await ctx.app.request('/api/books', { headers: adminHeaders })
    ).json()) as { items: Array<{ id: string }> };
    const bookId = listJson.items[0]!.id;

    // 403 for non-admin
    const forbidden = await ctx.app.request(
      '/api/books/batch/jobs/00000000-0000-0000-0000-000000000000/cancel',
      { method: 'POST', headers: userHeaders }
    );
    expect(forbidden.status).toBe(403);

    // 404 for unknown jobId
    const missing = await ctx.app.request(
      '/api/books/batch/jobs/00000000-0000-0000-0000-000000000000/cancel',
      { method: 'POST', headers: adminHeaders }
    );
    expect(missing.status).toBe(404);

    // Run a fast Quick Match job to completion, then verify 409 on cancel
    ctx.deps.fetchFn = async () =>
      new Response(JSON.stringify({ products: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });

    const qmRes = await ctx.app.request('/api/books/batch/quick-match', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ bookIds: [bookId], writeSidecar: false }),
    });
    expect(qmRes.status).toBe(202);
    const started = (await qmRes.json()) as BatchJobState;
    await ctx.deps.batchJobs.waitForJob(started.jobId);

    const conflict = await ctx.app.request(`/api/books/batch/jobs/${started.jobId}/cancel`, {
      method: 'POST',
      headers: adminHeaders,
    });
    expect(conflict.status).toBe(409);
    const conflictBody = (await conflict.json()) as { error: string; job: BatchJobState };
    expect(conflictBody.job.jobId).toBe(started.jobId);
    expect(conflictBody.job.status).toBe('completed');
  });

  it('cancels a multi-book Quick Match mid-flight, aborts in-flight Audible fetch, keeps completed books, and leaves remaining books untouched', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const adminHeaders = {
      Authorization: `Bearer ${admin.body.accessToken}`,
      'Content-Type': 'application/json',
    };

    await createMp3Fixture(join(ctx.audiobooksDir, 'Author One', 'Alpha Signal', '01.mp3'), {
      durationSec: 1.5,
      title: 'Alpha Signal',
      artist: 'Author One',
    });
    await createMp3Fixture(join(ctx.audiobooksDir, 'Author Two', 'Beta Horizon', '01.mp3'), {
      durationSec: 1.5,
      title: 'Beta Horizon',
      artist: 'Author Two',
    });
    await createMp3Fixture(join(ctx.audiobooksDir, 'Author Four', 'Delta Drift', '01.mp3'), {
      durationSec: 1.5,
      title: 'Delta Drift',
      artist: 'Author Four',
    });
    await createMp3Fixture(join(ctx.audiobooksDir, 'Author Five', 'Epsilon Tide', '01.mp3'), {
      durationSec: 1.5,
      title: 'Epsilon Tide',
      artist: 'Author Five',
    });
    await createMp3Fixture(join(ctx.audiobooksDir, 'Author Three', 'Gamma Echo', '01.mp3'), {
      durationSec: 1.5,
      title: 'Gamma Echo',
      artist: 'Author Three',
    });

    await ctx.deps.scanner.scan();
    const listJson = (await (
      await ctx.app.request('/api/books', { headers: adminHeaders })
    ).json()) as { items: Array<{ id: string; title: string }> };

    const book1 = listJson.items.find((b) => b.title === 'Alpha Signal')!;
    const book2 = listJson.items.find((b) => b.title === 'Beta Horizon')!;
    const bookDelta = listJson.items.find((b) => b.title === 'Delta Drift')!;
    const bookEpsilon = listJson.items.find((b) => b.title === 'Epsilon Tide')!;
    const book3 = listJson.items.find((b) => b.title === 'Gamma Echo')!;

    let alphaDoneResolve!: () => void;
    const alphaDone = new Promise<void>((resolve) => {
      alphaDoneResolve = resolve;
    });
    let betaFetchStartedResolve!: () => void;
    const betaFetchStarted = new Promise<void>((resolve) => {
      betaFetchStartedResolve = resolve;
    });
    let betaRequestAborted = false;
    let gammaRequested = false;

    ctx.deps.fetchFn = async (input, init) => {
      const url =
        typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;

      if (url.includes('Alpha+Signal')) {
        return new Response(
          JSON.stringify({
            products: [
              {
                asin: 'B0ALPHA001',
                title: 'Alpha Signal',
                authors: [{ name: 'Author One' }],
                narrators: [{ name: 'Alpha Narrator' }],
                publisher_name: 'Alpha Press',
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('api.audnex.us/books/B0ALPHA001')) {
        return new Response(
          JSON.stringify({
            asin: 'B0ALPHA001',
            title: 'Alpha Signal',
            authors: [{ name: 'Author One' }],
            narrators: [{ name: 'Alpha Narrator' }],
            publisherName: 'Alpha Press',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (
        url.includes('Beta+Horizon') ||
        url.includes('Delta+Drift') ||
        url.includes('Epsilon+Tide')
      ) {
        if (url.includes('Beta+Horizon')) {
          betaFetchStartedResolve();
        }
        return new Promise<Response>((_resolve, reject) => {
          const onAbort = () => {
            if (url.includes('Beta+Horizon')) {
              betaRequestAborted = true;
            }
            const err = new Error('The operation was aborted.');
            err.name = 'AbortError';
            reject(err);
          };
          if (init?.signal?.aborted) {
            onAbort();
            return;
          }
          init?.signal?.addEventListener('abort', onAbort, { once: true });
        });
      }
      if (url.includes('Gamma+Echo')) {
        gammaRequested = true;
      }
      return new Response('Not found', { status: 404 });
    };

    const observedStatuses: BatchJobState['status'][] = [];
    const libraryUpdateReasons: string[] = [];
    const unsubscribe = ctx.deps.events.subscribe((ev) => {
      if (ev.type === 'batch_progress') {
        observedStatuses.push(ev.job.status);
        if (ev.job.completedBooks >= 1) {
          alphaDoneResolve();
        }
      } else if (ev.type === 'library_updated') {
        libraryUpdateReasons.push(ev.reason);
      }
    });

    try {
      const qmRes = await ctx.app.request('/api/books/batch/quick-match', {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({
          bookIds: [book1.id, book2.id, bookDelta.id, bookEpsilon.id, book3.id],
          region: 'us',
          overwriteFields: false,
          overwriteCover: false,
          writeSidecar: false,
        }),
      });
      expect(qmRes.status).toBe(202);
      const started = (await qmRes.json()) as BatchJobState;

      // Wait until Book 1 has finished and Book 2 is actively waiting on Audible
      await Promise.all([alphaDone, betaFetchStarted]);

      const cancelRes = await ctx.app.request(`/api/books/batch/jobs/${started.jobId}/cancel`, {
        method: 'POST',
        headers: adminHeaders,
      });
      expect(cancelRes.status).toBe(200);
      const cancelled = (await cancelRes.json()) as BatchJobState;

      expect(cancelled.jobId).toBe(started.jobId);
      expect(cancelled.status).toBe('cancelled');
      expect(cancelled.completedBooks).toBe(1);
      expect(cancelled.succeededCount).toBe(1);
      expect(cancelled.skippedCount).toBe(0);
      expect(cancelled.failedCount).toBe(0);
      expect(cancelled.results).toHaveLength(1);
      expect(cancelled.results[0]?.bookId).toBe(book1.id);
      expect(cancelled.currentBookId).toBeNull();
      expect(cancelled.currentBookTitle).toBeNull();
      expect(cancelled.finishedAt).not.toBeNull();
      expect(cancelled.percent).toBe(20);

      expect(betaRequestAborted).toBe(true);
      expect(gammaRequested).toBe(false);
      expect(observedStatuses).toContain('cancelling');
      expect(observedStatuses).toContain('cancelled');
      expect(libraryUpdateReasons).toContain('book_updated');

      // Verify Book 1 persisted its match while Books 2 and 3 stayed untouched
      const b1Detail = (await (
        await ctx.app.request(`/api/books/${book1.id}`, { headers: adminHeaders })
      ).json()) as { asin: string | null; narrator: string | null };
      const b2Detail = (await (
        await ctx.app.request(`/api/books/${book2.id}`, { headers: adminHeaders })
      ).json()) as { asin: string | null; narrator: string | null };
      const b3Detail = (await (
        await ctx.app.request(`/api/books/${book3.id}`, { headers: adminHeaders })
      ).json()) as { asin: string | null; narrator: string | null };

      expect(b1Detail.asin).toBe('B0ALPHA001');
      expect(b1Detail.narrator).toBe('Alpha Narrator');
      expect(b2Detail.asin).toBeNull();
      expect(b2Detail.narrator).toBeNull();
      expect(b3Detail.asin).toBeNull();
      expect(b3Detail.narrator).toBeNull();
    } finally {
      unsubscribe();
    }
  });

  it('cancelling Quick Match during remote cover download leaves the in-flight book untouched', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const adminHeaders = {
      Authorization: `Bearer ${admin.body.accessToken}`,
      'Content-Type': 'application/json',
    };

    await createMp3Fixture(join(ctx.audiobooksDir, 'Cover Author', 'Cover Cancel Book', '01.mp3'), {
      durationSec: 1.5,
      title: 'Cover Cancel Book',
      artist: 'Cover Author',
    });
    await ctx.deps.scanner.scan();
    const listJson = (await (
      await ctx.app.request('/api/books', { headers: adminHeaders })
    ).json()) as { items: Array<{ id: string }> };
    const bookId = listJson.items[0]!.id;

    const mockCoverUrl = 'https://m.media-amazon.com/images/I/slow-cover.jpg';
    let coverFetchStartedResolve!: () => void;
    const coverFetchStarted = new Promise<void>((resolve) => {
      coverFetchStartedResolve = resolve;
    });
    let coverAborted = false;

    ctx.deps.fetchFn = async (input, init) => {
      const url =
        typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('api.audible.com/1.0/catalog/products')) {
        return new Response(
          JSON.stringify({
            products: [
              {
                asin: 'B0COVER001',
                title: 'Cover Cancel Book',
                authors: [{ name: 'Cover Author' }],
                narrators: [{ name: 'Cover Narrator' }],
                product_images: { '1024': mockCoverUrl },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url === mockCoverUrl) {
        coverFetchStartedResolve();
        return new Promise<Response>((_resolve, reject) => {
          const onAbort = () => {
            coverAborted = true;
            const err = new Error('Cover fetch aborted');
            err.name = 'AbortError';
            reject(err);
          };
          if (init?.signal?.aborted) {
            onAbort();
            return;
          }
          init?.signal?.addEventListener('abort', onAbort, { once: true });
        });
      }
      return new Response('Not found', { status: 404 });
    };

    const qmRes = await ctx.app.request('/api/books/batch/quick-match', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        bookIds: [bookId],
        overwriteFields: true,
        overwriteCover: true,
        writeSidecar: false,
      }),
    });
    expect(qmRes.status).toBe(202);
    const started = (await qmRes.json()) as BatchJobState;

    await coverFetchStarted;
    const cancelRes = await ctx.app.request(`/api/books/batch/jobs/${started.jobId}/cancel`, {
      method: 'POST',
      headers: adminHeaders,
    });
    expect(cancelRes.status).toBe(200);
    const cancelled = (await cancelRes.json()) as BatchJobState;

    expect(coverAborted).toBe(true);
    expect(cancelled.status).toBe('cancelled');
    expect(cancelled.completedBooks).toBe(0);
    expect(cancelled.succeededCount).toBe(0);
    expect(cancelled.failedCount).toBe(0);
    expect(cancelled.results).toHaveLength(0);

    // Book DB row must NOT have partial metadata committed
    const detail = (await (
      await ctx.app.request(`/api/books/${bookId}`, { headers: adminHeaders })
    ).json()) as { asin: string | null; narrator: string | null; coverUrl: string | null };
    expect(detail.asin).toBeNull();
    expect(detail.narrator).toBeNull();
    expect(detail.coverUrl).toBeNull();
  });

  it('cancels a batch Match Authors job mid-flight cleanly', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const adminHeaders = {
      Authorization: `Bearer ${admin.body.accessToken}`,
      'Content-Type': 'application/json',
    };

    await createMp3Fixture(join(ctx.audiobooksDir, 'Ada Lovelace', 'Book One', '01.mp3'), {
      durationSec: 1.0,
      title: 'Book One',
      artist: 'Ada Lovelace',
    });
    await createMp3Fixture(join(ctx.audiobooksDir, 'Grace Hopper', 'Book Two', '01.mp3'), {
      durationSec: 1.0,
      title: 'Book Two',
      artist: 'Grace Hopper',
    });
    await ctx.deps.scanner.scan();

    const authorsJson = (await (
      await ctx.app.request('/api/authors', { headers: adminHeaders })
    ).json()) as { items: Array<{ id: string; name: string }> };
    const ada = authorsJson.items.find((a) => a.name === 'Ada Lovelace')!;
    const grace = authorsJson.items.find((a) => a.name === 'Grace Hopper')!;

    let graceFetchStartedResolve!: () => void;
    const graceFetchStarted = new Promise<void>((resolve) => {
      graceFetchStartedResolve = resolve;
    });
    let graceAborted = false;

    ctx.deps.fetchFn = async (input, init) => {
      const url =
        typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('name=Ada%20Lovelace')) {
        return new Response(JSON.stringify([{ asin: 'B0ADA00001', name: 'Ada Lovelace' }]), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('/authors/B0ADA00001')) {
        return new Response(
          JSON.stringify({
            asin: 'B0ADA00001',
            name: 'Ada Lovelace',
            description: 'Pioneer of computing.',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('name=Grace%20Hopper')) {
        graceFetchStartedResolve();
        return new Promise<Response>((_resolve, reject) => {
          const onAbort = () => {
            graceAborted = true;
            const err = new Error('Author fetch aborted');
            err.name = 'AbortError';
            reject(err);
          };
          if (init?.signal?.aborted) {
            onAbort();
            return;
          }
          init?.signal?.addEventListener('abort', onAbort, { once: true });
        });
      }
      return new Response('Not found', { status: 404 });
    };

    const startRes = await ctx.app.request('/api/authors/batch/match', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        authorIds: [ada.id, grace.id],
        region: 'us',
        overwriteImage: false,
        overwriteBio: true,
      }),
    });
    expect(startRes.status).toBe(202);
    const started = (await startRes.json()) as BatchJobState;

    await graceFetchStarted;
    const cancelRes = await ctx.app.request(`/api/books/batch/jobs/${started.jobId}/cancel`, {
      method: 'POST',
      headers: adminHeaders,
    });
    expect(cancelRes.status).toBe(200);
    const cancelled = (await cancelRes.json()) as BatchJobState;

    expect(graceAborted).toBe(true);
    expect(cancelled.status).toBe('cancelled');
    expect(cancelled.completedBooks).toBe(1);
    expect(cancelled.succeededCount).toBe(1);
    expect(cancelled.failedCount).toBe(0);

    const adaAfter = (await (
      await ctx.app.request(`/api/authors/${ada.id}`, { headers: adminHeaders })
    ).json()) as { bio: string | null };
    const graceAfter = (await (
      await ctx.app.request(`/api/authors/${grace.id}`, { headers: adminHeaders })
    ).json()) as { bio: string | null };
    expect(adaAfter.bio).toBe('Pioneer of computing.');
    expect(graceAfter.bio).toBeNull();
  });

  it('Quick Match uses filename cues and single-winner Audnexus enrichment for series-numbered books like "Broken Universe 01"', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const adminHeaders = {
      Authorization: `Bearer ${admin.body.accessToken}`,
      'Content-Type': 'application/json',
    };

    const bookDir = join(
      ctx.audiobooksDir,
      '_litrpg',
      'Broken Universe',
      'Broken Universe 01 Homecoming'
    );
    await createMp3Fixture(join(bookDir, 'Homecoming (Broken Universe #1) - D.K. Landtroop.mp3'), {
      durationSec: 1.5,
      title: 'Broken Universe 01',
    });

    await ctx.deps.scanner.scan();
    const listJson = (await (
      await ctx.app.request('/api/books', { headers: adminHeaders })
    ).json()) as { items: Array<{ id: string }> };
    const bookId = listJson.items[0]!.id;

    await ctx.app.request(`/api/books/${bookId}`, {
      method: 'PATCH',
      headers: adminHeaders,
      body: JSON.stringify({
        title: 'Broken Universe 01',
        authors: [],
        seriesList: [],
        writeSidecar: false,
      }),
    });

    const audnexusAsinsRequested: string[] = [];
    ctx.deps.fetchFn = async (input) => {
      const url =
        typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;

      if (url.startsWith('https://api.audible.com/1.0/catalog/products?')) {
        return new Response(
          JSON.stringify({
            products: [
              {
                asin: 'B0DECOY001',
                title: 'Broken Stars',
                subtitle: 'Universe on Fire, Book 1',
                authors: [{ name: 'Other Author' }],
                series: [{ title: 'Universe on Fire', sequence: '1' }],
              },
              {
                asin: 'B0FPMQ4TD8',
                title: 'Homecoming',
                subtitle: 'Broken Universe, Book 1',
                authors: [{ name: 'D.K. Landtroop' }],
                narrators: [{ name: 'Rylee Kuberra' }],
                series: [{ title: 'Broken Universe', sequence: '1' }],
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (url.startsWith('https://api.audnex.us/books/')) {
        const asin = url.split('/books/')[1]?.split('?')[0] ?? '';
        audnexusAsinsRequested.push(asin);
        if (asin === 'B0FPMQ4TD8') {
          return new Response(
            JSON.stringify({
              asin: 'B0FPMQ4TD8',
              title: 'Homecoming',
              subtitle: 'Broken Universe, Book 1',
              authors: [{ name: 'D.K. Landtroop' }],
              narrators: [{ name: 'Rylee Kuberra' }, { name: 'Boise Blue' }],
              seriesPrimary: { name: 'Broken Universe', position: '1' },
              publisherName: 'Royal Guard Publishing LLC',
              releaseDate: '2025-07-01T00:00:00.000Z',
              summary: '<p>From bestselling author D.K. Landtroop.</p>',
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
      }

      return new Response('Not found', { status: 404 });
    };

    const qmRes = await ctx.app.request('/api/books/batch/quick-match', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        bookIds: [bookId],
        region: 'us',
        overwriteFields: true,
        overwriteCover: false,
        writeSidecar: false,
      }),
    });
    expect(qmRes.status).toBe(202);
    const finished = await ctx.deps.batchJobs.waitForJob(
      ((await qmRes.json()) as BatchJobState).jobId
    );
    expect(finished?.status).toBe('completed');
    expect(finished?.succeededCount).toBe(1);

    // Audnexus was only called once for the winning match (not wasted on B0DECOY001)
    expect(audnexusAsinsRequested).toEqual(['B0FPMQ4TD8']);

    const after = (await (
      await ctx.app.request(`/api/books/${bookId}`, { headers: adminHeaders })
    ).json()) as {
      title: string;
      subtitle: string | null;
      author: string | null;
      series: string | null;
      seriesIndex: string | null;
      asin: string | null;
      description: string | null;
    };
    expect(after.title).toBe('Homecoming');
    expect(after.subtitle).toBe('Broken Universe, Book 1');
    expect(after.author).toBe('D.K. Landtroop');
    expect(after.series).toBe('Broken Universe');
    expect(after.seriesIndex).toBe('1');
    expect(after.asin).toBe('B0FPMQ4TD8');
    expect(after.description).toBe('<p>From bestselling author D.K. Landtroop.</p>');
  });

  it('Batch Quick Match resolves multi-track /{series name}/{code+num - title}/{title NN - author} books via series folder and book number', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const adminHeaders = {
      Authorization: `Bearer ${admin.body.accessToken}`,
      'Content-Type': 'application/json',
    };

    const bookDir = join(ctx.audiobooksDir, '_fantasy', 'Discworld', 'DW09 - Eric');
    for (let i = 1; i <= 3; i++) {
      await createMp3Fixture(join(bookDir, `Eric 0${i} - Terry Pratchett.mp3`), {
        durationSec: 1.0,
        frequency: 440 + i * 25,
        title: `Eric 0${i}`,
        album: 'DW09 - Eric',
        artist: 'Terry Pratchett',
      });
    }

    await ctx.deps.scanner.scan();
    const listJson = (await (
      await ctx.app.request('/api/books', { headers: adminHeaders })
    ).json()) as { items: Array<{ id: string }> };
    const bookId = listJson.items[0]!.id;

    // Mirror pre-fix DB state (title: "DW09 - Eric", series: "Discworld" with null sequence)
    await ctx.app.request(`/api/books/${bookId}`, {
      method: 'PATCH',
      headers: adminHeaders,
      body: JSON.stringify({
        title: 'DW09 - Eric',
        authors: ['Terry Pratchett'],
        seriesList: [{ name: 'Discworld', sequence: null }],
        writeSidecar: false,
      }),
    });

    ctx.deps.fetchFn = async (input) => {
      const url =
        typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;

      if (url.includes('api.audible.com/1.0/catalog/products')) {
        const parsed = new URL(url);
        const titleParam = (parsed.searchParams.get('title') ?? '').toLowerCase();
        const keywordsParam = (parsed.searchParams.get('keywords') ?? '').toLowerCase();

        // Only return Eric on clean "Eric" or series+number "Discworld Book 9"
        if (titleParam === 'eric' || keywordsParam.includes('discworld book 9')) {
          return new Response(
            JSON.stringify({
              products: [
                {
                  asin: 'B0DISCW010',
                  title: 'Moving Pictures',
                  subtitle: 'Discworld, Book 10',
                  authors: [{ name: 'Terry Pratchett' }],
                  series: [{ title: 'Discworld', sequence: '10' }],
                },
                {
                  asin: 'B0DISCW009',
                  title: 'Eric',
                  subtitle: 'Discworld, Book 9',
                  authors: [{ name: 'Terry Pratchett' }],
                  narrators: [{ name: 'Nigel Planer' }],
                  series: [{ title: 'Discworld', sequence: '9' }],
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

      if (url.includes('api.audnex.us/books/B0DISCW009')) {
        return new Response(
          JSON.stringify({
            asin: 'B0DISCW009',
            title: 'Eric',
            subtitle: 'Discworld, Book 9',
            authors: [{ name: 'Terry Pratchett' }],
            narrators: [{ name: 'Nigel Planer' }],
            seriesPrimary: { name: 'Discworld', position: '9' },
            publisherName: 'Penguin Audio',
            releaseDate: '2022-04-28T00:00:00.000Z',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      return new Response('Not found', { status: 404 });
    };

    const qmRes = await ctx.app.request('/api/books/batch/quick-match', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        bookIds: [bookId],
        region: 'us',
        overwriteFields: true,
        overwriteCover: false,
        writeSidecar: false,
      }),
    });
    expect(qmRes.status).toBe(202);
    const finished = await ctx.deps.batchJobs.waitForJob(
      ((await qmRes.json()) as BatchJobState).jobId
    );
    expect(finished?.status).toBe('completed');
    expect(finished?.succeededCount).toBe(1);

    const after = (await (
      await ctx.app.request(`/api/books/${bookId}`, { headers: adminHeaders })
    ).json()) as {
      title: string;
      author: string | null;
      series: string | null;
      seriesIndex: string | null;
      asin: string | null;
    };
    expect(after.title).toBe('Eric');
    expect(after.author).toBe('Terry Pratchett');
    expect(after.series).toBe('Discworld');
    expect(after.seriesIndex).toBe('9');
    expect(after.asin).toBe('B0DISCW009');
  });

  it('tracks Quick Match status, skips already-matched books (including future sources) by default, and re-matches when skipMatched=false', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const { book1Dir } = await seedTwoBooks(ctx);
    const adminHeaders = {
      Authorization: `Bearer ${admin.body.accessToken}`,
      'Content-Type': 'application/json',
    };

    const listJson = (await (
      await ctx.app.request('/api/books', { headers: adminHeaders })
    ).json()) as {
      items: Array<{
        id: string;
        title: string;
        isMatched: boolean;
        matchedSource: string | null;
        matchedMethod: string | null;
        matchedAt: string | null;
      }>;
    };
    const book1 = listJson.items.find((b) => b.title === 'First Dawn')!;
    const book2 = listJson.items.find((b) => b.title === 'Second Dusk')!;

    // Newly scanned books start unmatched
    expect(book1.isMatched).toBe(false);
    expect(book1.matchedSource).toBeNull();
    expect(book1.matchedMethod).toBeNull();
    expect(book1.matchedAt).toBeNull();

    // Simulate a book previously matched from a future non-Audible match source
    const futureMatchTime = '2026-01-15T10:00:00.000Z';
    ctx.deps.db
      .update(books)
      .set({
        matchedSource: 'open_library',
        matchedMethod: 'manual',
        matchedAt: futureMatchTime,
      })
      .where(eq(books.id, book2.id))
      .run();

    let fetchCalls = 0;
    ctx.deps.fetchFn = async (input) => {
      fetchCalls++;
      const url =
        typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('api.audible.com/1.0/catalog/products')) {
        return new Response(
          JSON.stringify({
            products: [
              {
                asin: 'B0DAWN0001',
                title: 'First Dawn',
                authors: [{ name: 'Author One' }],
                narrators: [{ name: 'Matched Narrator' }],
                publisher_name: 'Audible Studios',
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('api.audnex.us/books/B0DAWN0001')) {
        return new Response(
          JSON.stringify({
            asin: 'B0DAWN0001',
            title: 'First Dawn',
            authors: [{ name: 'Author One' }],
            narrators: [{ name: 'Matched Narrator' }],
            publisherName: 'Audible Studios',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('Not found', { status: 404 });
    };

    // 1. Default Quick Match (skipMatched omitted -> defaults to true):
    //    matches book1, skips book2 (already matched via open_library)
    const run1Res = await ctx.app.request('/api/books/batch/quick-match', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        bookIds: [book1.id, book2.id],
        region: 'us',
        overwriteFields: true,
        overwriteCover: false,
        writeSidecar: true,
      }),
    });
    expect(run1Res.status).toBe(202);
    const run1 = await ctx.deps.batchJobs.waitForJob(
      ((await run1Res.json()) as BatchJobState).jobId
    );
    expect(run1?.status).toBe('completed');
    expect(run1?.succeededCount).toBe(1);
    expect(run1?.skippedCount).toBe(1);
    expect(run1?.results.find((r) => r.bookId === book2.id)?.message).toContain(
      'Already matched (Open Library · Manual Match)'
    );

    const b1After = (await (
      await ctx.app.request(`/api/books/${book1.id}`, { headers: adminHeaders })
    ).json()) as {
      isMatched: boolean;
      matchedSource: string | null;
      matchedMethod: string | null;
      matchedAt: string | null;
    };
    expect(b1After.isMatched).toBe(true);
    expect(b1After.matchedSource).toBe('audible');
    expect(b1After.matchedMethod).toBe('quick');
    expect(b1After.matchedAt).not.toBeNull();

    const sidecar1 = JSON.parse(readFileSync(join(book1Dir, 'metadata.json'), 'utf8')) as {
      matchedSource?: string;
      matchedMethod?: string;
      matchedAt?: string;
    };
    expect(sidecar1.matchedSource).toBe('audible');
    expect(sidecar1.matchedMethod).toBe('quick');
    expect(sidecar1.matchedAt).toBe(b1After.matchedAt!);

    // 2. Running Quick Match again with default options skips book1 without hitting Audible
    fetchCalls = 0;
    const run2Res = await ctx.app.request('/api/books/batch/quick-match', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        bookIds: [book1.id],
        region: 'us',
        overwriteFields: true,
        overwriteCover: false,
        writeSidecar: false,
      }),
    });
    expect(run2Res.status).toBe(202);
    const run2 = await ctx.deps.batchJobs.waitForJob(
      ((await run2Res.json()) as BatchJobState).jobId
    );
    expect(run2?.succeededCount).toBe(0);
    expect(run2?.skippedCount).toBe(1);
    expect(run2?.results[0]?.message).toContain('Already matched (Audible · Quick Match)');
    expect(fetchCalls).toBe(0);

    // 3. Running Quick Match with skipMatched: false re-matches book1
    const run3Res = await ctx.app.request('/api/books/batch/quick-match', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        bookIds: [book1.id],
        region: 'us',
        overwriteFields: true,
        overwriteCover: false,
        skipMatched: false,
        writeSidecar: false,
      }),
    });
    expect(run3Res.status).toBe(202);
    const run3 = await ctx.deps.batchJobs.waitForJob(
      ((await run3Res.json()) as BatchJobState).jobId
    );
    expect(run3?.succeededCount).toBe(1);
    expect(run3?.skippedCount).toBe(0);
    expect(fetchCalls).toBeGreaterThan(0);
  });

  it('Quick Match selective overwriteFieldList overwrites only selected fields while still filling missing fields', async () => {
    ctx = createTestContext();
    setScanUsePathFallback(ctx.deps.db, true);
    const admin = await registerUser(ctx.app, 'admin');
    await seedTwoBooks(ctx);
    const adminHeaders = {
      Authorization: `Bearer ${admin.body.accessToken}`,
      'Content-Type': 'application/json',
    };

    const listJson = (await (
      await ctx.app.request('/api/books', { headers: adminHeaders })
    ).json()) as {
      items: Array<{ id: string; title: string }>;
    };
    const book = listJson.items.find((b) => b.title === 'First Dawn')!;

    ctx.deps.db
      .update(books)
      .set({
        subtitle: 'Custom Local Subtitle',
        narrator: null,
        publisher: 'Local Press',
        description: 'Old local description',
        genresJson: JSON.stringify(['Sci-Fi']),
        tagsJson: JSON.stringify(['Local Tag']),
        language: null,
        asin: null,
      })
      .where(eq(books.id, book.id))
      .run();

    ctx.deps.fetchFn = async (input) => {
      const url =
        typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('api.audible.com/1.0/catalog/products')) {
        return new Response(
          JSON.stringify({
            products: [
              {
                asin: 'B0SELECT01',
                title: 'First Dawn',
                subtitle: 'Audible Subtitle',
                authors: [{ name: 'Author One' }, { name: 'Co-Author Two' }],
                narrators: [{ name: 'Audible Narrator' }],
                publisher_name: 'Audible Studios',
                publisher_summary: 'Fresh Audible description',
                release_date: '2023-05-10',
                language: 'English',
                series: [{ title: 'Audible Series', sequence: '1' }],
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('api.audnex.us/books/B0SELECT01')) {
        return new Response(
          JSON.stringify({
            asin: 'B0SELECT01',
            title: 'First Dawn',
            subtitle: 'Audible Subtitle',
            authors: [{ name: 'Author One' }, { name: 'Co-Author Two' }],
            narrators: [{ name: 'Audible Narrator' }],
            publisherName: 'Audible Studios',
            summary: 'Fresh Audible description',
            releaseDate: '2023-05-10T00:00:00.000Z',
            language: 'English',
            genres: [
              { name: 'Fantasy', type: 'genre' },
              { name: 'Epic', type: 'tag' },
            ],
            seriesPrimary: { name: 'Audible Series', position: '1' },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('Not found', { status: 404 });
    };

    // Reject unknown field names
    const invalidRes = await ctx.app.request('/api/books/batch/quick-match', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        bookIds: [book.id],
        overwriteFields: true,
        overwriteFieldList: ['notAField'],
      }),
    });
    expect(invalidRes.status).toBe(400);

    // Overwrite only description & genres; populated unselected fields stay intact, empty ones get filled
    const qmRes = await ctx.app.request('/api/books/batch/quick-match', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        bookIds: [book.id],
        region: 'us',
        overwriteFields: true,
        overwriteFieldList: ['description', 'genres'],
        overwriteCover: false,
        skipMatched: false,
        writeSidecar: false,
      }),
    });
    expect(qmRes.status).toBe(202);
    const job = await ctx.deps.batchJobs.waitForJob(((await qmRes.json()) as BatchJobState).jobId);
    expect(job?.status).toBe('completed');
    expect(job?.succeededCount).toBe(1);

    const updated = (await (
      await ctx.app.request(`/api/books/${book.id}`, { headers: adminHeaders })
    ).json()) as {
      title: string;
      subtitle: string | null;
      author: string | null;
      narrator: string | null;
      series: string | null;
      seriesIndex: string | null;
      publisher: string | null;
      description: string | null;
      genres: string[];
      tags: string[];
      language: string | null;
      asin: string | null;
    };

    // Selected fields were overwritten
    expect(updated.description).toBe('Fresh Audible description');
    expect(updated.genres).toEqual(['Fantasy']);

    // Populated unselected fields were preserved
    expect(updated.title).toBe('First Dawn');
    expect(updated.subtitle).toBe('Custom Local Subtitle');
    expect(updated.author).toBe('Author One');
    expect(updated.series).toBe('Saga');
    expect(updated.seriesIndex).toBe('1');
    expect(updated.publisher).toBe('Local Press');
    expect(updated.tags).toEqual(['Local Tag']);

    // Empty unselected fields were still filled in
    expect(updated.narrator).toBe('Audible Narrator');
    expect(updated.language).toBe('English');
    expect(updated.asin).toBe('B0SELECT01');

    // Empty overwriteFieldList acts as fill-missing-only
    const qmEmptyListRes = await ctx.app.request('/api/books/batch/quick-match', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        bookIds: [book.id],
        region: 'us',
        overwriteFields: true,
        overwriteFieldList: [],
        overwriteCover: false,
        skipMatched: false,
        writeSidecar: false,
      }),
    });
    expect(qmEmptyListRes.status).toBe(202);
    const emptyListJob = await ctx.deps.batchJobs.waitForJob(
      ((await qmEmptyListRes.json()) as BatchJobState).jobId
    );
    expect(emptyListJob?.status).toBe('completed');

    const afterEmptyList = (await (
      await ctx.app.request(`/api/books/${book.id}`, { headers: adminHeaders })
    ).json()) as { title: string; publisher: string | null };
    expect(afterEmptyList.title).toBe('First Dawn');
    expect(afterEmptyList.publisher).toBe('Local Press');
  });

  it('excludes translator authors by default in Quick Match and includes them when excludeTranslators is false', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const adminHeaders = {
      Authorization: `Bearer ${admin.body.accessToken}`,
      'Content-Type': 'application/json',
    };

    const bookDir = join(ctx.audiobooksDir, 'Dem Mikhailov', 'Clan Dominance');
    await createMp3Fixture(join(bookDir, '01.mp3'), {
      durationSec: 1.0,
      title: 'Clan Dominance',
      artist: 'Dem Mikhailov',
    });

    await ctx.app.request('/api/admin/scan', { method: 'POST', headers: adminHeaders });
    const listRes = await ctx.app.request('/api/books', { headers: adminHeaders });
    const book = ((await listRes.json()) as { items: Array<{ id: string }> }).items[0]!;

    ctx.deps.fetchFn = async (input) => {
      const url =
        typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('api.audible.com/1.0/catalog/products')) {
        return new Response(
          JSON.stringify({
            products: [
              {
                asin: '170521262X',
                title: 'Clan Dominance',
                authors: [{ name: 'Dem Mikhailov' }, { name: 'Mikhail Yagupov - translator' }],
                narrators: [{ name: 'Phil Thron' }],
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('api.audnex.us/books/170521262X')) {
        return new Response(
          JSON.stringify({
            asin: '170521262X',
            title: 'Clan Dominance',
            authors: [{ name: 'Dem Mikhailov' }, { name: 'Mikhail Yagupov - translator' }],
            narrators: [{ name: 'Phil Thron' }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('Not found', { status: 404 });
    };

    // 1. Default Quick Match (excludeTranslators omitted -> defaults to true)
    const defaultQmRes = await ctx.app.request('/api/books/batch/quick-match', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        bookIds: [book.id],
        region: 'us',
        overwriteFields: true,
        overwriteCover: false,
        skipMatched: false,
        writeSidecar: false,
      }),
    });
    expect(defaultQmRes.status).toBe(202);
    const defaultJob = await ctx.deps.batchJobs.waitForJob(
      ((await defaultQmRes.json()) as BatchJobState).jobId
    );
    expect(defaultJob?.status).toBe('completed');

    const afterDefault = (await (
      await ctx.app.request(`/api/books/${book.id}`, { headers: adminHeaders })
    ).json()) as { author: string | null; authors: Array<{ name: string }> };
    expect(afterDefault.author).toBe('Dem Mikhailov');
    expect(afterDefault.authors.map((a) => a.name)).toEqual(['Dem Mikhailov']);

    // 2. Quick Match with excludeTranslators: false keeps translator author
    const includeQmRes = await ctx.app.request('/api/books/batch/quick-match', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        bookIds: [book.id],
        region: 'us',
        overwriteFields: true,
        overwriteCover: false,
        skipMatched: false,
        writeSidecar: false,
        excludeTranslators: false,
      }),
    });
    expect(includeQmRes.status).toBe(202);
    const includeJob = await ctx.deps.batchJobs.waitForJob(
      ((await includeQmRes.json()) as BatchJobState).jobId
    );
    expect(includeJob?.status).toBe('completed');

    const afterInclude = (await (
      await ctx.app.request(`/api/books/${book.id}`, { headers: adminHeaders })
    ).json()) as { author: string | null; authors: Array<{ name: string }> };
    expect(afterInclude.author).toBe('Dem Mikhailov, Mikhail Yagupov - translator');
    expect(afterInclude.authors.map((a) => a.name)).toEqual([
      'Dem Mikhailov',
      'Mikhail Yagupov - translator',
    ]);
  });

  it('emits live stage and currentFile telemetry for rescan, import-file-metadata, and check-file-metadata jobs', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    await seedTwoBooks(ctx);
    const adminHeaders = {
      Authorization: `Bearer ${admin.body.accessToken}`,
      'Content-Type': 'application/json',
    };

    const listRes = await ctx.app.request('/api/books', { headers: adminHeaders });
    const listJson = (await listRes.json()) as { items: Array<{ id: string }> };
    const bookIds = listJson.items.map((b) => b.id);

    const eventsByKind = new Map<
      string,
      Array<{ stage?: string | null; currentFile?: string | null }>
    >();
    const unsub = ctx.deps.events.subscribe((ev) => {
      if (ev.type !== 'batch_progress') return;
      const list = eventsByKind.get(ev.job.kind) ?? [];
      list.push({ stage: ev.job.stage, currentFile: ev.job.currentFile });
      eventsByKind.set(ev.job.kind, list);
    });

    try {
      const rescanRes = await ctx.app.request('/api/books/batch/rescan', {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({ bookIds, rescanMetadata: true }),
      });
      expect(rescanRes.status).toBe(202);
      const rescanJob = await ctx.deps.batchJobs.waitForJob(
        ((await rescanRes.json()) as BatchJobState).jobId
      );
      expect(rescanJob?.status).toBe('completed');
      expect(rescanJob?.stage).toBeNull();
      expect(rescanJob?.currentFile).toBeNull();
      const rescanEvents = eventsByKind.get('rescan') ?? [];
      expect(
        rescanEvents.some((e) => e.stage === 'Probing audio files' && e.currentFile === '01.mp3')
      ).toBe(true);

      const checkRes = await ctx.app.request('/api/books/batch/check-file-metadata', {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({ bookIds, onlyUnchecked: false }),
      });
      expect(checkRes.status).toBe(202);
      const checkJob = await ctx.deps.batchJobs.waitForJob(
        ((await checkRes.json()) as BatchJobState).jobId
      );
      expect(checkJob?.status).toBe('completed');
      expect(checkJob?.stage).toBeNull();
      expect(checkJob?.currentFile).toBeNull();
      const checkEvents = eventsByKind.get('check_file_metadata') ?? [];
      expect(
        checkEvents.some((e) => e.stage === 'Checking audio tags' && e.currentFile === '01.mp3')
      ).toBe(true);

      const importRes = await ctx.app.request('/api/books/batch/import-file-metadata', {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({ bookIds, writeSidecar: false, importCover: false }),
      });
      expect(importRes.status).toBe(202);
      const importJob = await ctx.deps.batchJobs.waitForJob(
        ((await importRes.json()) as BatchJobState).jobId
      );
      expect(importJob?.status).toBe('completed');
      expect(importJob?.stage).toBeNull();
      expect(importJob?.currentFile).toBeNull();
      const importEvents = eventsByKind.get('import_file_metadata') ?? [];
      expect(
        importEvents.some((e) => e.stage === 'Reading audio tags' && e.currentFile === '01.mp3')
      ).toBe(true);
    } finally {
      unsub();
    }
  });

  it('batch progress ignores books inaccessible to a content-restricted user', async () => {
    ctx = createTestContext();
    await registerUser(ctx.app, 'admin');
    const restricted = await registerUser(ctx.app, 'restricted');
    await seedTwoBooks(ctx);

    // Restrict user from explicit books and mark one book explicit
    ctx.deps.sqlite
      .prepare('UPDATE users SET can_access_explicit = 0 WHERE id = ?')
      .run(restricted.body.user.id);

    const allBooks = ctx.deps.sqlite
      .prepare('SELECT id FROM books ORDER BY title ASC')
      .all() as Array<{ id: string }>;
    expect(allBooks).toHaveLength(2);
    const [allowedBook, explicitBook] = allBooks;
    ctx.deps.sqlite.prepare('UPDATE books SET explicit = 1 WHERE id = ?').run(explicitBook!.id);

    const res = await ctx.app.request('/api/books/batch/progress', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${restricted.body.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        bookIds: [allowedBook!.id, explicitBook!.id],
        isFinished: true,
      }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      updatedCount: number;
      items: Array<{ bookId: string }>;
    };
    expect(body.updatedCount).toBe(1);
    expect(body.items.map((i) => i.bookId)).toEqual([allowedBook!.id]);
  });

  it('excludes non-primary and trashed book versions from batch ZIP downloads', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const { book1Dir } = await seedTwoBooks(ctx);
    const adminHeaders = {
      Authorization: `Bearer ${admin.body.accessToken}`,
      'Content-Type': 'application/json',
    };

    const listRes = await ctx.app.request('/api/books', { headers: adminHeaders });
    const listJson = (await listRes.json()) as {
      items: Array<{ id: string; title: string }>;
    };
    const book1 = listJson.items.find((b) => b.title === 'First Dawn')!;

    // Seed a non-primary version with an extra track on disk
    const oldTrackPath = join(book1Dir, '01-old.mp3');
    writeFileSync(oldTrackPath, readFileSync(join(book1Dir, '01.mp3')));
    const nowIso = new Date().toISOString();
    const nonPrimaryVersionId = 'ver-non-primary-1';
    ctx.deps.sqlite
      .prepare(
        `INSERT INTO book_versions (id, book_id, label, is_primary, format, created_at, updated_at)
         VALUES (?, ?, 'Original MP3', 0, 'mp3', ?, ?)`
      )
      .run(nonPrimaryVersionId, book1.id, nowIso, nowIso);
    ctx.deps.sqlite
      .prepare(
        `INSERT INTO tracks (id, book_id, version_id, track_index, filename, relative_path, mime_type, duration_sec, size_bytes, mtime_ms, fingerprint, created_at, updated_at)
         VALUES (?, ?, ?, 1, '01-old.mp3', 'First Dawn/01-old.mp3', 'audio/mpeg', 1, 100, ?, 'fp-old-1', ?, ?)`
      )
      .run('track-old-1', book1.id, nonPrimaryVersionId, Date.now(), nowIso, nowIso);

    const zipRes = await ctx.app.request('/api/books/batch/download', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ bookIds: [book1.id] }),
    });
    expect(zipRes.status).toBe(200);
    const extracted = parseStoreZip(new Uint8Array(await zipRes.arrayBuffer()));
    expect(Array.from(extracted.keys())).toEqual(['First Dawn/01.mp3']);
  });
});
