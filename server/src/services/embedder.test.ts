import { afterEach, describe, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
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
});
