import { afterEach, describe, expect, it } from 'bun:test';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { strToU8, zipSync } from 'fflate';
import { createTestContext } from '../../tests/helpers/test-app';
import { bookEbookAlignments, bookEbooks, books } from '../db/schema';
import { extractEpubMetadataFromBuffer } from '../lib/epub-metadata';
import { MetadataEmbedder, resolveEmbedCoverPath } from './embedder';
import { type EmbedJobState, EventBus } from './events';

describe('resolveEmbedCoverPath', () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    for (const dir of tempDirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  function makeTempFixture() {
    const root = mkdtempSync(join(tmpdir(), 'embed-cover-test-'));
    tempDirs.push(root);
    const coversDir = join(root, 'covers');
    const bookRootDir = join(root, 'library');
    const bookDir = join(bookRootDir, 'Author/Series/Book 1');
    mkdirSync(coversDir, { recursive: true });
    mkdirSync(bookDir, { recursive: true });
    return { coversDir, bookRootDir, bookDir, bookRelativePath: 'Author/Series/Book 1' };
  }

  it('prefers the database cover over a stale sidecar cover.jpg', () => {
    const { coversDir, bookRootDir, bookDir, bookRelativePath } = makeTempFixture();
    const dbCover = join(coversDir, 'book-1.jpg');
    const sidecarCover = join(bookDir, 'cover.jpg');
    writeFileSync(dbCover, Buffer.from('db-cover'));
    writeFileSync(sidecarCover, Buffer.from('stale-sidecar-cover'));

    expect(
      resolveEmbedCoverPath({
        coversDir,
        bookCoverPath: 'book-1.jpg',
        bookRootDir,
        bookRelativePath,
      })
    ).toBe(dbCover);
  });

  it('falls back to sidecar cover.jpg when the database cover is missing', () => {
    const { coversDir, bookRootDir, bookDir, bookRelativePath } = makeTempFixture();
    const sidecarCover = join(bookDir, 'cover.jpg');
    writeFileSync(sidecarCover, Buffer.from('sidecar-cover'));

    expect(
      resolveEmbedCoverPath({
        coversDir,
        bookCoverPath: 'missing.jpg',
        bookRootDir,
        bookRelativePath,
      })
    ).toBe(sidecarCover);

    expect(
      resolveEmbedCoverPath({
        coversDir,
        bookCoverPath: null,
        bookRootDir,
        bookRelativePath,
      })
    ).toBe(sidecarCover);
  });

  it('returns null when neither database cover nor sidecar cover exists', () => {
    const { coversDir, bookRootDir, bookRelativePath } = makeTempFixture();

    expect(
      resolveEmbedCoverPath({
        coversDir,
        bookCoverPath: null,
        bookRootDir,
        bookRelativePath,
      })
    ).toBeNull();
  });

  it('caps retained finished embed jobs at 50 without evicting running jobs', () => {
    const embedder = new MetadataEmbedder({} as never, {} as never, new EventBus());
    const internals = embedder as unknown as {
      jobs: Map<string, EmbedJobState>;
      trimOldJobs: () => void;
    };

    const makeJob = (
      id: string,
      status: EmbedJobState['status'],
      startedAt: string
    ): EmbedJobState => ({
      jobId: `job-${id}`,
      bookId: id,
      bookTitle: `Book ${id}`,
      batchJobId: null,
      status,
      stage: status === 'running' ? 'preparing' : 'completed',
      currentTrack: 1,
      totalTracks: 1,
      trackFilename: '01.m4b',
      percent: status === 'running' ? 50 : 100,
      transferBytesPerSec: null,
      transferredBytes: null,
      totalBytes: null,
      startedAt,
      finishedAt: status === 'running' ? null : startedAt,
      error: null,
    });

    // Insert 1 oldest running job plus 60 finished jobs
    internals.jobs.set(
      'running-book',
      makeJob('running-book', 'running', '2026-01-01T00:00:00.000Z')
    );
    for (let i = 0; i < 60; i++) {
      const ts = new Date(Date.UTC(2026, 0, 2, 0, 0, i)).toISOString();
      internals.jobs.set(`finished-${i}`, makeJob(`finished-${i}`, 'completed', ts));
    }

    internals.trimOldJobs();

    expect(internals.jobs.size).toBe(50);
    expect(embedder.getJob('running-book')?.status).toBe('running');
    expect(embedder.getJob('finished-0')).toBeNull();
    expect(embedder.getJob('finished-10')).toBeNull();
    expect(embedder.getJob('finished-11')?.status).toBe('completed');
    expect(embedder.getJob('finished-59')?.status).toBe('completed');
  });

  it('embeds metadata into attached EPUB files and migrates alignment sha256', async () => {
    const ctx = createTestContext();
    try {
      const bookDir = join(ctx.audiobooksDir, 'B. V. Larson', 'Steel World');
      mkdirSync(bookDir, { recursive: true });
      const epubRel = 'B. V. Larson/Steel World/Steel World.epub';
      const epubAbs = join(ctx.audiobooksDir, epubRel);
      const initialEpub = zipSync({
        mimetype: [strToU8('application/epub+zip'), { level: 0 }],
        'META-INF/container.xml': strToU8(
          '<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>'
        ),
        'OEBPS/content.opf': strToU8(
          '<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uid"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="uid">urn:uuid:abc</dc:identifier><dc:title>Old Title</dc:title><dc:creator>Old Author</dc:creator></metadata><manifest><item id="c1" href="ch1.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="c1"/></spine></package>'
        ),
        'OEBPS/ch1.xhtml': strToU8(
          '<html xmlns="http://www.w3.org/1999/xhtml"><body>Ch1</body></html>'
        ),
      });
      writeFileSync(epubAbs, initialEpub);
      const initialSha = createHash('sha256').update(initialEpub).digest('hex');
      const initialStat = statSync(epubAbs);
      const now = new Date().toISOString();

      ctx.deps.db
        .insert(books)
        .values({
          id: 'ebook-embed-1',
          relativePath: 'B. V. Larson/Steel World',
          title: 'Steel World',
          author: 'B. V. Larson',
          series: 'Undying Mercenaries',
          seriesIndex: '1',
          isbn: '9781490935911',
          publisher: 'B. V. Larson Books',
          publishedYear: 2013,
          language: 'en',
          description: 'Updated description from library.',
          createdAt: now,
          updatedAt: now,
        })
        .run();

      ctx.deps.db
        .insert(bookEbooks)
        .values({
          id: 'ebk-embed-1',
          bookId: 'ebook-embed-1',
          isPrimary: true,
          storageKind: 'library',
          relativePath: epubRel,
          filename: 'Steel World.epub',
          mimeType: 'application/epub+zip',
          sizeBytes: initialStat.size,
          mtimeMs: Math.trunc(initialStat.mtimeMs),
          sha256: initialSha,
          source: 'scan',
          createdAt: now,
          updatedAt: now,
        })
        .run();

      ctx.deps.db
        .insert(bookEbookAlignments)
        .values({
          bookId: 'ebook-embed-1',
          ebookId: 'ebk-embed-1',
          versionId: 'primary',
          ebookSha256: initialSha,
          alignmentPath: 'ebook-embed-1-primary.json',
          status: 'ready',
          cueCount: 120,
          matchedRatio: 0.94,
          createdAt: now,
          updatedAt: now,
        })
        .run();

      const started = ctx.deps.embedder.startEmbed('ebook-embed-1', { embedCover: false });
      expect(started.status).toBe('started');
      const finalJob = await ctx.deps.embedder.waitForJob('ebook-embed-1');
      expect(finalJob?.status).toBe('completed');

      const parsed = extractEpubMetadataFromBuffer(readFileSync(epubAbs));
      expect(parsed?.title).toBe('Steel World');
      expect(parsed?.authors).toEqual(['B. V. Larson']);
      expect(parsed?.series).toBe('Undying Mercenaries');
      expect(parsed?.seriesIndex).toBe('1');
      expect(parsed?.isbn).toBe('9781490935911');
      expect(parsed?.description).toBe('Updated description from library.');

      const updatedEbook = ctx.deps.db
        .select()
        .from(bookEbooks)
        .where(eq(bookEbooks.bookId, 'ebook-embed-1'))
        .get();
      expect(updatedEbook?.sha256).not.toBe(initialSha);

      const updatedAlignment = ctx.deps.db
        .select()
        .from(bookEbookAlignments)
        .where(eq(bookEbookAlignments.bookId, 'ebook-embed-1'))
        .get();
      expect(updatedAlignment?.ebookSha256).toBe(updatedEbook?.sha256);
    } finally {
      ctx.cleanup();
    }
  });
});
