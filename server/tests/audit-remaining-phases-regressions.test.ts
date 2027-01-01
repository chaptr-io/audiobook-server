import { afterEach, describe, expect, test } from 'bun:test';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { bookNarrators, books, libraries, narrators } from '../src/db/schema';
import { generateId } from '../src/lib/crypto';
import { copyPathRecursiveWithProgress } from '../src/lib/file-transfer';
import { decodeHtmlEntities } from '../src/lib/html-entities';
import { parseCachedAudibleMissingBooks } from '../src/routes/browse/shared';
import { activateBookCoverFromBytes } from '../src/services/book-cover-service';
import { createTestContext, registerUser, type TestContext } from './helpers/test-app';

// Minimal valid 1x1 JPEG
const TINY_JPEG = Buffer.from(
  '/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=',
  'base64'
);

describe('Server audit remaining phases regressions', () => {
  let ctx: TestContext;
  const tempDirs: string[] = [];

  afterEach(() => {
    ctx?.cleanup();
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop()!;
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('copyPathRecursive rejects chained symlinks escaping srcRoot', async () => {
    const outsideDir = mkdtempSync(join(tmpdir(), 'ft-outside-'));
    const srcDir = mkdtempSync(join(tmpdir(), 'ft-src-'));
    const dstDir = mkdtempSync(join(tmpdir(), 'ft-dst-'));
    tempDirs.push(outsideDir, srcDir, dstDir);

    const secretFile = join(outsideDir, 'secret.txt');
    writeFileSync(secretFile, 'top-secret');

    // `srcDir/escape-dir` -> `outsideDir`, then `srcDir/nested/link` -> `../escape-dir/secret.txt`
    // Lexically `../escape-dir/secret.txt` resolves to `srcDir/escape-dir/secret.txt` (inside srcDir),
    // but its realpath escapes into `outsideDir`.
    symlinkSync(outsideDir, join(srcDir, 'escape-dir'));
    mkdirSync(join(srcDir, 'nested'), { recursive: true });
    symlinkSync('../escape-dir/secret.txt', join(srcDir, 'nested', 'link'));

    await expect(copyPathRecursiveWithProgress(srcDir, dstDir)).rejects.toThrow(
      /escaping symlink/i
    );
  });

  test('parseCachedAudibleMissingBooks caches parsed rows and isolates caller mutations', () => {
    const raw = JSON.stringify([
      {
        asin: 'B0TESTCACHE1',
        title: 'Cached Book',
        authors: ['Author One'],
        narrators: ['Narrator One'],
        region: 'us',
        publishedDate: '2024-01-01',
      },
    ]);

    const first = parseCachedAudibleMissingBooks(raw, { includeSeriesName: true });
    expect(first).not.toBeNull();
    expect(first![0]!.title).toBe('Cached Book');

    // Mutate returned entry & array
    first![0]!.title = 'Mutated Title';
    first!.push({
      ...first![0]!,
      asin: 'B0FAKE',
    });

    const second = parseCachedAudibleMissingBooks(raw, { includeSeriesName: true });
    expect(second).not.toBeNull();
    expect(second!.length).toBe(1);
    expect(second![0]!.title).toBe('Cached Book');
  });

  test('decodeHtmlEntities prevents double-decoding and filters UTF-16 surrogates', () => {
    expect(decodeHtmlEntities('&amp;lt;script&amp;gt;')).toBe('&lt;script&gt;');
    expect(decodeHtmlEntities('&ldquo;Hello&rdquo; &mdash; &#65; &#x42;')).toBe('“Hello” — A B');
    // Surrogate codepoints must not be decoded
    expect(decodeHtmlEntities('a&#xD800;b', { invalidNumeric: 'empty' })).toBe('ab');
    expect(decodeHtmlEntities('a&#xD800;b', { invalidNumeric: 'keep' })).toBe('a&#xD800;b');
    expect(decodeHtmlEntities('x&#99999999;y', { invalidNumeric: 'empty' })).toBe('xy');
  });

  test('POST /api/narrators/batch/check-audible runs check_narrators_audible job and updates narrator cache', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const lib = ctx.deps.db.select().from(libraries).get()!;
    const now = new Date().toISOString();

    const narratorId = generateId();
    const bookId = generateId();

    ctx.deps.db
      .insert(narrators)
      .values({
        id: narratorId,
        name: 'Ray Porter',
        nameLower: 'ray porter',
        createdAt: now,
        updatedAt: now,
      })
      .run();

    ctx.deps.db
      .insert(books)
      .values({
        id: bookId,
        libraryId: lib.id,
        title: 'Project Hail Mary',
        asin: 'B08G9PRS1K',
        language: 'English',
        relativePath: 'Project Hail Mary',
        isSingleFile: false,
        durationSec: 50000,
        createdAt: now,
        updatedAt: now,
      })
      .run();

    ctx.deps.db.insert(bookNarrators).values({ bookId, narratorId }).run();

    ctx.deps.fetchFn = async () =>
      new Response(
        JSON.stringify({
          products: [
            {
              asin: 'B08G9PRS1K',
              title: 'Project Hail Mary',
              authors: [{ name: 'Andy Weir' }],
              narrators: [{ name: 'Ray Porter' }],
              release_date: '2021-05-04',
              runtime_length_min: 970,
            },
            {
              asin: 'B0NEWNARR01',
              title: 'We Are Legion (We Are Bob)',
              authors: [{ name: 'Dennis E. Taylor' }],
              narrators: [{ name: 'Ray Porter' }],
              release_date: '2016-09-20',
              runtime_length_min: 596,
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );

    const res = await ctx.app.request('/api/narrators/batch/check-audible', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${admin.body.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ narratorIds: [narratorId], region: 'us' }),
    });
    expect(res.status).toBe(202);
    const job = (await res.json()) as { jobId: string; kind: string };
    expect(job.kind).toBe('check_narrators_audible');

    // Poll until batch job finishes
    const deadline = Date.now() + 5000;
    while (Date.now() < deadline) {
      const current = ctx.deps.batchJobs.getJob(job.jobId);
      if (current && current.status !== 'running' && current.status !== 'queued') {
        expect(current.status).toBe('completed');
        break;
      }
      await Bun.sleep(25);
    }

    const updated = ctx.deps.db.select().from(narrators).where(eq(narrators.id, narratorId)).get();
    expect(updated?.audibleCheckedAt).not.toBeNull();
    expect(updated?.audibleMissingCount).toBe(1);
    expect(updated?.audibleMissingJson).toContain('B0NEWNARR01');
  });

  test('activateBookCoverFromBytes atomically saves cover and cleans up staged temp files', async () => {
    ctx = createTestContext();
    const lib = ctx.deps.db.select().from(libraries).get()!;
    const now = new Date().toISOString();
    const bookId = generateId();

    ctx.deps.db
      .insert(books)
      .values({
        id: bookId,
        libraryId: lib.id,
        title: 'Cover Service Test Book',
        relativePath: 'Cover Service Test Book',
        isSingleFile: false,
        durationSec: 120,
        createdAt: now,
        updatedAt: now,
      })
      .run();

    const book = ctx.deps.db.select().from(books).where(eq(books.id, bookId)).get()!;
    const res = await activateBookCoverFromBytes({
      deps: ctx.deps,
      book,
      imageBytes: TINY_JPEG,
      ext: '.jpg',
      tempPrefix: 'test-cover',
      writeSidecar: false,
      emitEvent: false,
    });
    expect(res).not.toBeNull();
    expect(res?.coverFilename).toBe(`${bookId}.jpg`);
    expect(existsSync(join(ctx.deps.config.coversDir, `${bookId}.jpg`))).toBe(true);

    const leftovers = readdirSync(ctx.deps.config.coversDir).filter((f) =>
      f.includes('.cover-tmp-')
    );
    expect(leftovers).toEqual([]);

    const updated = ctx.deps.db.select().from(books).where(eq(books.id, bookId)).get()!;
    expect(updated.coverPath).toBe(`${bookId}.jpg`);
    expect(updated.coverUpdatedAt).not.toBeNull();
  });
});
