import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import type { AppConfig } from '../../../config';
import { createDatabase, type DatabaseConnection, runMigrations } from '../../../db';
import { books, libraries, libraryFolders } from '../../../db/schema';
import { readSidecarMetadata } from '../../../lib/sidecar';
import { BatchJobManager } from '../../batch-jobs';
import type { MetadataEmbedder } from '../../embedder';
import { EventBus } from '../../events';
import type { LibraryScanner } from '../../scanner';

async function waitForJobDone(manager: BatchJobManager, jobId: string) {
  for (let i = 0; i < 100; i++) {
    const job = manager.getJob(jobId);
    if (job && job.status !== 'running' && job.status !== 'cancelling') {
      return job;
    }
    await new Promise((r) => setTimeout(r, 15));
  }
  throw new Error(`Timed out waiting for batch job ${jobId}`);
}

describe('BatchJobManager.startBatchSyncSidecars', () => {
  let conn: DatabaseConnection;
  let rootDir: string;
  let manager: BatchJobManager;
  const now = '2026-12-01T00:00:00.000Z';
  const libId = 'lib-1';
  const folderId = 'folder-1';

  beforeEach(() => {
    conn = createDatabase(':memory:');
    runMigrations(conn.db);
    rootDir = mkdtempSync(join(tmpdir(), 'sync-sidecars-test-'));

    conn.db
      .insert(libraries)
      .values({
        id: libId,
        name: 'Audiobooks',
        icon: 'headphones',
        createdAt: now,
        updatedAt: now,
      })
      .run();

    conn.db
      .insert(libraryFolders)
      .values({
        id: folderId,
        libraryId: libId,
        fullPath: rootDir,
        createdAt: now,
      })
      .run();

    const config = {
      AUDIOBOOKS_DIR: rootDir,
      SCAN_CONCURRENCY: 2,
    } as AppConfig;

    manager = new BatchJobManager(
      config,
      conn.db,
      conn.sqlite,
      {} as LibraryScanner,
      {} as MetadataEmbedder,
      new EventBus(),
      () => fetch
    );
  });

  afterEach(() => {
    conn.sqlite.close();
    rmSync(rootDir, { recursive: true, force: true });
  });

  function insertBook(opts: {
    id: string;
    title: string;
    relativePath: string;
    matchedSource?: string | null;
    matchedMethod?: string | null;
    matchedAt?: string | null;
    loudnessI?: number | null;
    loudnessTp?: number | null;
    loudnessLra?: number | null;
    loudnessAnalyzedAt?: string | null;
  }) {
    mkdirSync(join(rootDir, opts.relativePath), { recursive: true });
    conn.db
      .insert(books)
      .values({
        id: opts.id,
        libraryId: libId,
        folderId,
        relativePath: opts.relativePath,
        title: opts.title,
        author: 'Test Author',
        durationSec: 3600,
        isSingleFile: false,
        matchedSource: opts.matchedSource ?? null,
        matchedMethod: opts.matchedMethod ?? null,
        matchedAt: opts.matchedAt ?? null,
        loudnessI: opts.loudnessI ?? null,
        loudnessTp: opts.loudnessTp ?? null,
        loudnessLra: opts.loudnessLra ?? null,
        loudnessAnalyzedAt: opts.loudnessAnalyzedAt ?? null,
        createdAt: now,
        updatedAt: now,
      })
      .run();
  }

  test('backfills metadata.json for matched books, preserves chapters, and skips up-to-date sidecars', async () => {
    // 1. Matched book with NO metadata.json yet -> should be created
    insertBook({
      id: 'book-missing-sidecar',
      title: 'Dune',
      relativePath: 'Author/Dune',
      matchedSource: 'audible',
      matchedMethod: 'quick',
      matchedAt: '2026-11-01T10:00:00.000Z',
    });

    // 2. Matched book with existing metadata.json missing match fields -> should be updated & preserve chapters
    insertBook({
      id: 'book-outdated-sidecar',
      title: 'Dune Messiah',
      relativePath: 'Author/Dune Messiah',
      matchedSource: 'google_books',
      matchedMethod: 'manual',
      matchedAt: '2026-11-02T10:00:00.000Z',
    });
    writeFileSync(
      join(rootDir, 'Author/Dune Messiah/metadata.json'),
      JSON.stringify({
        title: 'Dune Messiah',
        chapters: [{ title: 'Chapter 1', startSec: 0, endSec: 600 }],
      }),
      'utf8'
    );

    // 3. Matched book whose metadata.json already has identical match fields -> should be skipped
    insertBook({
      id: 'book-up-to-date',
      title: 'Children of Dune',
      relativePath: 'Author/Children of Dune',
      matchedSource: 'audible',
      matchedMethod: 'manual',
      matchedAt: '2026-11-03T10:00:00.000Z',
    });
    writeFileSync(
      join(rootDir, 'Author/Children of Dune/metadata.json'),
      JSON.stringify({
        title: 'Children of Dune',
        matchedSource: 'audible',
        matchedMethod: 'manual',
        matchedAt: '2026-11-03T10:00:00.000Z',
      }),
      'utf8'
    );

    // 4. Unmatched book -> should be skipped when onlyMatched=true
    insertBook({
      id: 'book-unmatched',
      title: 'Unmatched Book',
      relativePath: 'Author/Unmatched Book',
    });

    const started = manager.startBatchSyncSidecars(
      ['book-missing-sidecar', 'book-outdated-sidecar', 'book-up-to-date', 'book-unmatched'],
      { onlyMatched: true, skipUpToDate: true }
    );
    const done = await waitForJobDone(manager, started.jobId);

    expect(done.status).toBe('completed');
    expect(done.succeededCount).toBe(2);
    expect(done.skippedCount).toBe(2);
    expect(done.failedCount).toBe(0);

    const duneSidecar = readSidecarMetadata(join(rootDir, 'Author/Dune/metadata.json'));
    expect(duneSidecar?.matchedSource).toBe('audible');
    expect(duneSidecar?.matchedMethod).toBe('quick');
    expect(duneSidecar?.matchedAt).toBe('2026-11-01T10:00:00.000Z');

    const messiahSidecar = readSidecarMetadata(join(rootDir, 'Author/Dune Messiah/metadata.json'));
    expect(messiahSidecar?.matchedSource).toBe('google_books');
    expect(messiahSidecar?.matchedMethod).toBe('manual');
    expect(messiahSidecar?.matchedAt).toBe('2026-11-02T10:00:00.000Z');
    expect(messiahSidecar?.chapters).toEqual([{ title: 'Chapter 1', startSec: 0, endSec: 600 }]);

    expect(existsSync(join(rootDir, 'Author/Unmatched Book/metadata.json'))).toBe(false);

    const duneResult = done.results.find((r) => r.bookId === 'book-missing-sidecar');
    expect(duneResult?.details).toEqual([
      { label: 'Scope', value: 'matched' },
      { label: 'Match', value: 'Audible' },
      { label: 'Path', value: 'Author/Dune', mono: true, fullWidth: true },
    ]);
    const upToDateResult = done.results.find((r) => r.bookId === 'book-up-to-date');
    expect(upToDateResult?.status).toBe('skipped');
    expect(upToDateResult?.details).toEqual([
      { label: 'Scope', value: 'matched' },
      { label: 'Match', value: 'Audible' },
      { label: 'Path', value: 'Author/Children of Dune', mono: true, fullWidth: true },
    ]);
  });

  test('writes sidecars for unmatched books when onlyMatched=false and overwrites when skipUpToDate=false', async () => {
    insertBook({
      id: 'book-unmatched',
      title: 'Unmatched Book',
      relativePath: 'Author/Unmatched Book',
    });
    insertBook({
      id: 'book-up-to-date',
      title: 'Children of Dune',
      relativePath: 'Author/Children of Dune',
      matchedSource: 'audible',
      matchedMethod: 'manual',
      matchedAt: '2026-11-03T10:00:00.000Z',
    });
    writeFileSync(
      join(rootDir, 'Author/Children of Dune/metadata.json'),
      JSON.stringify({
        title: 'Old Title',
        matchedSource: 'audible',
        matchedMethod: 'manual',
        matchedAt: '2026-11-03T10:00:00.000Z',
      }),
      'utf8'
    );

    const started = manager.startBatchSyncSidecars(['book-unmatched', 'book-up-to-date'], {
      onlyMatched: false,
      skipUpToDate: false,
    });
    const done = await waitForJobDone(manager, started.jobId);

    expect(done.status).toBe('completed');
    expect(done.succeededCount).toBe(2);
    expect(done.skippedCount).toBe(0);

    const unmatchedSidecar = readSidecarMetadata(
      join(rootDir, 'Author/Unmatched Book/metadata.json')
    );
    expect(unmatchedSidecar?.title).toBe('Unmatched Book');
    expect(unmatchedSidecar?.matchedSource).toBeUndefined();

    const childrenSidecar = readSidecarMetadata(
      join(rootDir, 'Author/Children of Dune/metadata.json')
    );
    expect(childrenSidecar?.title).toBe('Children of Dune');
    expect(childrenSidecar?.matchedSource).toBe('audible');
  });

  test('backfills loudness data under scope=matched_or_analyzed and updates sidecars missing loudness', async () => {
    // Unmatched book with loudness -> included under matched_or_analyzed
    insertBook({
      id: 'book-loudness-only',
      title: 'Loudness Book',
      relativePath: 'Author/Loudness Book',
      loudnessI: -18.5,
      loudnessTp: -1.1,
      loudnessLra: 6.2,
      loudnessAnalyzedAt: '2026-12-01T10:00:00.000Z',
    });

    // Matched book whose metadata.json has match status but is missing loudness -> should be updated
    insertBook({
      id: 'book-missing-loudness',
      title: 'Dune',
      relativePath: 'Author/Dune',
      matchedSource: 'audible',
      matchedMethod: 'manual',
      matchedAt: '2026-11-01T10:00:00.000Z',
      loudnessI: -19.0,
      loudnessTp: -1.4,
      loudnessLra: 5.8,
      loudnessAnalyzedAt: '2026-12-02T10:00:00.000Z',
    });
    writeFileSync(
      join(rootDir, 'Author/Dune/metadata.json'),
      JSON.stringify({
        title: 'Dune',
        matchedSource: 'audible',
        matchedMethod: 'manual',
        matchedAt: '2026-11-01T10:00:00.000Z',
      }),
      'utf8'
    );

    // Book with both match status AND loudness already up to date -> should be skipped
    insertBook({
      id: 'book-all-synced',
      title: 'God Emperor of Dune',
      relativePath: 'Author/God Emperor of Dune',
      matchedSource: 'audible',
      matchedMethod: 'quick',
      matchedAt: '2026-11-03T10:00:00.000Z',
      loudnessI: -17.5,
      loudnessTp: -0.8,
      loudnessLra: 6.0,
      loudnessAnalyzedAt: '2026-12-03T10:00:00.000Z',
    });
    writeFileSync(
      join(rootDir, 'Author/God Emperor of Dune/metadata.json'),
      JSON.stringify({
        title: 'God Emperor of Dune',
        matchedSource: 'audible',
        matchedMethod: 'quick',
        matchedAt: '2026-11-03T10:00:00.000Z',
        loudness: {
          integratedLufs: -17.5,
          truePeakDb: -0.8,
          lra: 6.0,
          analyzedAt: '2026-12-03T10:00:00.000Z',
        },
      }),
      'utf8'
    );

    const started = manager.startBatchSyncSidecars(
      ['book-loudness-only', 'book-missing-loudness', 'book-all-synced'],
      { scope: 'matched_or_analyzed', skipUpToDate: true }
    );
    const done = await waitForJobDone(manager, started.jobId);

    expect(done.status).toBe('completed');
    expect(done.succeededCount).toBe(2);
    expect(done.skippedCount).toBe(1);

    const loudnessOnlySidecar = readSidecarMetadata(
      join(rootDir, 'Author/Loudness Book/metadata.json')
    );
    expect(loudnessOnlySidecar?.loudness).toEqual({
      integratedLufs: -18.5,
      truePeakDb: -1.1,
      lra: 6.2,
      analyzedAt: '2026-12-01T10:00:00.000Z',
    });

    const duneSidecar = readSidecarMetadata(join(rootDir, 'Author/Dune/metadata.json'));
    expect(duneSidecar?.matchedSource).toBe('audible');
    expect(duneSidecar?.loudness).toEqual({
      integratedLufs: -19,
      truePeakDb: -1.4,
      lra: 5.8,
      analyzedAt: '2026-12-02T10:00:00.000Z',
    });
  });

  test('detects drifted title and missing audioTranscript even when match status matches (skipUpToDate=true)', async () => {
    insertBook({
      id: 'book-drifted',
      title: 'Dune (Revised)',
      relativePath: 'Author/Dune Revised',
      matchedSource: 'audible',
      matchedMethod: 'manual',
      matchedAt: '2026-11-01T10:00:00.000Z',
    });
    conn.db
      .update(books)
      .set({ audioTranscript: 'Spoken intro transcript' })
      .where(eq(books.id, 'book-drifted'))
      .run();

    writeFileSync(
      join(rootDir, 'Author/Dune Revised/metadata.json'),
      JSON.stringify({
        title: 'Dune (Old Title)',
        matchedSource: 'audible',
        matchedMethod: 'manual',
        matchedAt: '2026-11-01T10:00:00.000Z',
      }),
      'utf8'
    );

    const started = manager.startBatchSyncSidecars(['book-drifted'], {
      onlyMatched: true,
      skipUpToDate: true,
    });
    const done = await waitForJobDone(manager, started.jobId);
    expect(done.status).toBe('completed');
    expect(done.succeededCount).toBe(1);
    expect(done.skippedCount).toBe(0);

    const updated = readSidecarMetadata(join(rootDir, 'Author/Dune Revised/metadata.json'));
    expect(updated?.title).toBe('Dune (Revised)');
    expect(updated?.audioTranscript).toBe('Spoken intro transcript');
  });
});
