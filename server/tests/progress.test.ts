import { afterEach, describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createMp3Fixture } from './helpers/fixtures';
import { createTestContext, registerUser, type TestContext } from './helpers/test-app';

describe('Cross-device Progress & Offline Conflict-Safe Sync', () => {
  let ctx: TestContext;

  afterEach(() => {
    ctx?.cleanup();
  });

  it('rejects stale offline writes (LWW), clamps future clock skew, and supports delta sync via GET /api/progress?since=', async () => {
    ctx = createTestContext();
    const user = await registerUser(ctx.app, 'syncer', 'password1234', 'Web');
    const authHeaders = {
      Authorization: `Bearer ${user.body.accessToken}`,
      'Content-Type': 'application/json',
    };

    await createMp3Fixture(join(ctx.audiobooksDir, 'BookOne.mp3'), {
      durationSec: 2.0,
      frequency: 440,
      title: 'Book One',
    });
    await createMp3Fixture(join(ctx.audiobooksDir, 'BookTwo.mp3'), {
      durationSec: 2.0,
      frequency: 520,
      title: 'Book Two',
    });

    await ctx.app.request('/api/admin/scan', { method: 'POST', headers: authHeaders });
    const booksJson = (await (
      await ctx.app.request('/api/books', { headers: authHeaders })
    ).json()) as { items: Array<{ id: string; title: string }> };

    const book1 = booksJson.items.find((b) => b.title === 'Book One')!;
    const book2 = booksJson.items.find((b) => b.title === 'Book Two')!;

    const b1Detail = (await (
      await ctx.app.request(`/api/books/${book1.id}`, { headers: authHeaders })
    ).json()) as { tracks: Array<{ id: string }> };
    const b2Detail = (await (
      await ctx.app.request(`/api/books/${book2.id}`, { headers: authHeaders })
    ).json()) as { tracks: Array<{ id: string }> };

    const track1Id = b1Detail.tracks[0]!.id;
    const track2Id = b2Detail.tracks[0]!.id;

    // 1. Track belonging to a different book returns 400
    const badTrack = await ctx.app.request(`/api/books/${book1.id}/progress`, {
      method: 'PUT',
      headers: authHeaders,
      body: JSON.stringify({ trackId: track2Id, positionSec: 1.0 }),
    });
    expect(badTrack.status).toBe(400);

    // 2. Web saves progress at T2 (10 seconds ago)
    const t2 = new Date(Date.now() - 10_000).toISOString();
    const t1Older = new Date(Date.now() - 60_000).toISOString();

    const webSave = await ctx.app.request(`/api/books/${book1.id}/progress`, {
      method: 'PUT',
      headers: authHeaders,
      body: JSON.stringify({
        trackId: track1Id,
        positionSec: 120.5,
        isFinished: false,
        updatedAt: t2,
      }),
    });
    expect(webSave.status).toBe(200);
    const webSaveBody = (await webSave.json()) as {
      applied: boolean;
      progress: { positionSec: number; trackId: string };
    };
    expect(webSaveBody.applied).toBe(true);
    expect(webSaveBody.progress.positionSec).toBe(120.5);

    // 3. Offline phone reconnects with an older timestamp T1 < T2 -> server rejects overwrite & returns canonical state
    const stalePhoneSave = await ctx.app.request(`/api/books/${book1.id}/progress`, {
      method: 'PUT',
      headers: authHeaders,
      body: JSON.stringify({
        trackId: track1Id,
        positionSec: 45.0,
        isFinished: false,
        updatedAt: t1Older,
      }),
    });
    expect(stalePhoneSave.status).toBe(200);
    const staleBody = (await stalePhoneSave.json()) as {
      applied: boolean;
      progress: { positionSec: number };
    };
    expect(staleBody.applied).toBe(false);
    expect(staleBody.progress.positionSec).toBe(120.5);

    // 4. Clock-skew clamping: a device 2 hours in the future gets clamped to server time
    const twoHoursFuture = new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString();
    const skewedSave = await ctx.app.request(`/api/books/${book1.id}/progress`, {
      method: 'PUT',
      headers: authHeaders,
      body: JSON.stringify({
        trackId: track1Id,
        positionSec: 150.0,
        isFinished: true,
        updatedAt: twoHoursFuture,
      }),
    });
    expect(skewedSave.status).toBe(200);
    const skewedBody = (await skewedSave.json()) as {
      applied: boolean;
      progress: { clientUpdatedAt: string; isFinished: boolean; finishedAt: string | null };
    };
    expect(skewedBody.applied).toBe(true);
    expect(skewedBody.progress.isFinished).toBe(true);
    expect(skewedBody.progress.finishedAt).not.toBeNull();
    expect(Date.parse(skewedBody.progress.clientUpdatedAt)).toBeLessThanOrEqual(Date.now() + 5000);

    // 5. Delta sync GET /api/progress?since=<serverTime>
    // Ensure serverTime advances past book1's updatedAt since delta sync is inclusive (>= since)
    await Bun.sleep(5);
    const sync1 = (await (
      await ctx.app.request('/api/progress', { headers: authHeaders })
    ).json()) as { serverTime: string; items: Array<{ bookId: string }> };
    expect(sync1.items).toHaveLength(1);
    expect(sync1.items[0]!.bookId).toBe(book1.id);

    // Wait a tick and update book 2
    await Bun.sleep(15);
    await ctx.app.request(`/api/books/${book2.id}/progress`, {
      method: 'PUT',
      headers: authHeaders,
      body: JSON.stringify({ trackId: track2Id, positionSec: 33.25 }),
    });

    const sync2 = (await (
      await ctx.app.request(`/api/progress?since=${encodeURIComponent(sync1.serverTime)}`, {
        headers: authHeaders,
      })
    ).json()) as { items: Array<{ bookId: string; positionSec: number }> };
    expect(sync2.items).toHaveLength(1);
    expect(sync2.items[0]!.bookId).toBe(book2.id);
    expect(sync2.items[0]!.positionSec).toBe(33.25);
  });

  it('normalizes trackId to null when unfinished at 0s on Track 0 while preserving Track 2+ boundaries', async () => {
    ctx = createTestContext();
    const user = await registerUser(ctx.app, 'normalizer', 'password1234', 'Web');
    const authHeaders = {
      Authorization: `Bearer ${user.body.accessToken}`,
      'Content-Type': 'application/json',
    };

    const bookDir = join(ctx.audiobooksDir, 'Author A', 'Multi Track Book');
    await createMp3Fixture(join(bookDir, '01 - Part One.mp3'), {
      durationSec: 2.0,
      frequency: 440,
      title: 'Part One',
      album: 'Multi Track Book',
      artist: 'Author A',
      track: '1/2',
    });
    await createMp3Fixture(join(bookDir, '02 - Part Two.mp3'), {
      durationSec: 2.0,
      frequency: 520,
      title: 'Part Two',
      album: 'Multi Track Book',
      artist: 'Author A',
      track: '2/2',
    });

    await ctx.app.request('/api/admin/scan', { method: 'POST', headers: authHeaders });
    const booksJson = (await (
      await ctx.app.request('/api/books', { headers: authHeaders })
    ).json()) as { items: Array<{ id: string; title: string }> };
    expect(booksJson.items).toHaveLength(1);
    const bookId = booksJson.items[0]!.id;

    const detail = (await (
      await ctx.app.request(`/api/books/${bookId}`, { headers: authHeaders })
    ).json()) as { tracks: Array<{ id: string; trackIndex: number }> };
    expect(detail.tracks).toHaveLength(2);
    const track0 = detail.tracks.find((t) => t.trackIndex === 0)!;
    const track1 = detail.tracks.find((t) => t.trackIndex === 1)!;

    // 1. Explicitly sending Track 0 at 0s unfinished clears trackId to null
    const resetExplicit = await ctx.app.request(`/api/books/${bookId}/progress`, {
      method: 'PUT',
      headers: authHeaders,
      body: JSON.stringify({ trackId: track0.id, positionSec: 0, isFinished: false }),
    });
    expect(resetExplicit.status).toBe(200);
    const resetExplicitBody = (await resetExplicit.json()) as {
      progress: { trackId: string | null; positionSec: number; isFinished: boolean };
    };
    expect(resetExplicitBody.progress.trackId).toBeNull();
    expect(resetExplicitBody.progress.positionSec).toBe(0);
    expect(resetExplicitBody.progress.isFinished).toBe(false);

    // 2. Real progress on Track 0 preserves trackId
    await Bun.sleep(5);
    const activeSave = await ctx.app.request(`/api/books/${bookId}/progress`, {
      method: 'PUT',
      headers: authHeaders,
      body: JSON.stringify({ trackId: track0.id, positionSec: 1.25, isFinished: false }),
    });
    const activeBody = (await activeSave.json()) as {
      progress: { trackId: string | null; positionSec: number };
    };
    expect(activeBody.progress.trackId).toBe(track0.id);
    expect(activeBody.progress.positionSec).toBe(1.25);

    // 3. Resetting positionSec to 0 without passing trackId clears existing trackId instead of retaining it
    await Bun.sleep(5);
    const resetOmitted = await ctx.app.request(`/api/books/${bookId}/progress`, {
      method: 'PUT',
      headers: authHeaders,
      body: JSON.stringify({ positionSec: 0, isFinished: false }),
    });
    const resetOmittedBody = (await resetOmitted.json()) as {
      progress: { trackId: string | null; positionSec: number };
    };
    expect(resetOmittedBody.progress.trackId).toBeNull();
    expect(resetOmittedBody.progress.positionSec).toBe(0);

    // 4. Starting Track 2 (trackIndex = 1) at 0s preserves trackId so multi-track progress is retained
    await Bun.sleep(5);
    const track2Start = await ctx.app.request(`/api/books/${bookId}/progress`, {
      method: 'PUT',
      headers: authHeaders,
      body: JSON.stringify({ trackId: track1.id, positionSec: 0, isFinished: false }),
    });
    const track2Body = (await track2Start.json()) as {
      progress: { trackId: string | null; positionSec: number };
    };
    expect(track2Body.progress.trackId).toBe(track1.id);
    expect(track2Body.progress.positionSec).toBe(0);
  });

  it('migration 0007 clears legacy zero-position Track 0 trackId rows while preserving Track 2+, active, and finished rows', async () => {
    ctx = createTestContext();
    const user = await registerUser(ctx.app, 'migrator', 'password1234', 'Web');
    const authHeaders = {
      Authorization: `Bearer ${user.body.accessToken}`,
      'Content-Type': 'application/json',
    };

    await createMp3Fixture(join(ctx.audiobooksDir, 'BookA.mp3'), {
      durationSec: 2.0,
      frequency: 440,
      title: 'Book A',
    });
    const multiDir = join(ctx.audiobooksDir, 'Author M', 'Book B');
    await createMp3Fixture(join(multiDir, '01.mp3'), {
      durationSec: 2.0,
      frequency: 440,
      title: 'Part 1',
      album: 'Book B',
      track: '1/2',
    });
    await createMp3Fixture(join(multiDir, '02.mp3'), {
      durationSec: 2.0,
      frequency: 520,
      title: 'Part 2',
      album: 'Book B',
      track: '2/2',
    });
    await createMp3Fixture(join(ctx.audiobooksDir, 'BookC.mp3'), {
      durationSec: 2.0,
      frequency: 480,
      title: 'Book C',
    });
    await createMp3Fixture(join(ctx.audiobooksDir, 'BookD.mp3'), {
      durationSec: 2.0,
      frequency: 560,
      title: 'Book D',
    });

    await ctx.app.request('/api/admin/scan', { method: 'POST', headers: authHeaders });
    const booksJson = (await (
      await ctx.app.request('/api/books', { headers: authHeaders })
    ).json()) as { items: Array<{ id: string; title: string }> };

    const getDetail = async (title: string) => {
      const book = booksJson.items.find((b) => b.title === title)!;
      const d = (await (
        await ctx.app.request(`/api/books/${book.id}`, { headers: authHeaders })
      ).json()) as { id: string; tracks: Array<{ id: string; trackIndex: number }> };
      return d;
    };

    const bookA = await getDetail('Book A');
    const bookB = await getDetail('Book B');
    const bookC = await getDetail('Book C');
    const bookD = await getDetail('Book D');

    const userId = user.body.user.id;
    const ts = '2026-01-01T00:00:00.000Z';
    const insertProgress = ctx.deps.sqlite.prepare(
      `INSERT INTO progress (user_id, book_id, track_id, position_sec, is_finished, finished_at, credit_duration, client_updated_at, server_updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );

    // Legacy ghost row: unfinished at 0s on Track 0
    insertProgress.run(userId, bookA.id, bookA.tracks[0]!.id, 0, 0, null, 0, ts, ts);
    // Multi-track Track 2 boundary: unfinished at 0s on Track 1 (trackIndex = 1)
    const bookBTrack1 = bookB.tracks.find((t) => t.trackIndex === 1)!;
    insertProgress.run(userId, bookB.id, bookBTrack1.id, 0, 0, null, 0, ts, ts);
    // Active book: unfinished at 1.5s on Track 0
    insertProgress.run(userId, bookC.id, bookC.tracks[0]!.id, 1.5, 0, null, 0, ts, ts);
    // Finished book: finished at 0s on Track 0
    insertProgress.run(userId, bookD.id, bookD.tracks[0]!.id, 0, 1, ts, 1, ts, ts);

    const migrationSql = readFileSync(
      resolve(import.meta.dir, '../drizzle/0007_clear_zero_progress_track_id.sql'),
      'utf8'
    );
    ctx.deps.sqlite.exec(migrationSql);

    const readRow = (bookId: string) =>
      ctx.deps.sqlite
        .prepare(
          'SELECT track_id, position_sec, is_finished, client_updated_at, server_updated_at FROM progress WHERE user_id = ? AND book_id = ?'
        )
        .get(userId, bookId) as {
        track_id: string | null;
        position_sec: number;
        is_finished: number;
        client_updated_at: string;
        server_updated_at: string;
      };

    const rowA = readRow(bookA.id);
    expect(rowA.track_id).toBeNull();
    expect(rowA.position_sec).toBe(0);
    expect(rowA.is_finished).toBe(0);
    expect(rowA.client_updated_at).toBe(ts);
    expect(rowA.server_updated_at).not.toBe(ts);

    const rowB = readRow(bookB.id);
    expect(rowB.track_id).toBe(bookBTrack1.id);
    expect(rowB.server_updated_at).toBe(ts);

    const rowC = readRow(bookC.id);
    expect(rowC.track_id).toBe(bookC.tracks[0]!.id);
    expect(rowC.position_sec).toBe(1.5);

    const rowD = readRow(bookD.id);
    expect(rowD.track_id).toBe(bookD.tracks[0]!.id);
    expect(rowD.is_finished).toBe(1);
  });

  it('delta sync filters restricted books in a single joined query', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const restricted = await registerUser(ctx.app, 'restricted_sync');
    const authHeaders = { Authorization: `Bearer ${restricted.body.accessToken}` };

    await createMp3Fixture(join(ctx.audiobooksDir, 'AllowedSync.mp3'), {
      durationSec: 2.0,
      title: 'Allowed Sync',
    });
    await createMp3Fixture(join(ctx.audiobooksDir, 'ExplicitSync.mp3'), {
      durationSec: 2.0,
      title: 'Explicit Sync',
    });

    await ctx.app.request('/api/admin/scan', {
      method: 'POST',
      headers: { Authorization: `Bearer ${admin.body.accessToken}` },
    });

    const allBooks = ctx.deps.sqlite
      .prepare('SELECT id, title FROM books ORDER BY title ASC')
      .all() as Array<{ id: string; title: string }>;
    const allowedBook = allBooks.find((b) => b.title === 'Allowed Sync')!;
    const explicitBook = allBooks.find((b) => b.title === 'Explicit Sync')!;

    ctx.deps.sqlite
      .prepare('UPDATE users SET can_access_explicit = 0 WHERE id = ?')
      .run(restricted.body.user.id);
    ctx.deps.sqlite.prepare('UPDATE books SET explicit = 1 WHERE id = ?').run(explicitBook.id);

    const exactTs = '2026-06-01T12:00:00.123Z';
    const sinceTs = '2026-06-01T12:00:00.122Z';
    const insertProgress = ctx.deps.sqlite.prepare(
      `INSERT INTO progress (user_id, book_id, track_id, position_sec, is_finished, finished_at, credit_duration, client_updated_at, server_updated_at)
       VALUES (?, ?, NULL, ?, 0, NULL, 0, ?, ?)`
    );
    insertProgress.run(restricted.body.user.id, allowedBook.id, 1.0, exactTs, exactTs);
    insertProgress.run(restricted.body.user.id, explicitBook.id, 1.0, exactTs, exactTs);

    const deltaRes = await ctx.app.request(`/api/progress?since=${encodeURIComponent(sinceTs)}`, {
      headers: authHeaders,
    });
    expect(deltaRes.status).toBe(200);
    const deltaBody = (await deltaRes.json()) as {
      items: Array<{ bookId: string }>;
    };
    expect(deltaBody.items.map((i) => i.bookId)).toEqual([allowedBook.id]);
  });

  it('accepts explicit null values for optional Android encodeDefaults fields on progress, bookmarks, playback history, and activity events', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'admin');
    const authHeaders = {
      Authorization: `Bearer ${admin.body.accessToken}`,
      'Content-Type': 'application/json',
    };

    await createMp3Fixture(join(ctx.audiobooksDir, 'AndroidNulls.mp3'), {
      durationSec: 5.0,
      title: 'Android Nulls',
    });

    await ctx.app.request('/api/admin/scan', {
      method: 'POST',
      headers: { Authorization: `Bearer ${admin.body.accessToken}` },
    });

    const bookRow = ctx.deps.sqlite
      .prepare('SELECT id FROM books WHERE title = ?')
      .get('Android Nulls') as { id: string };
    const trackRow = ctx.deps.sqlite
      .prepare('SELECT id FROM tracks WHERE book_id = ? LIMIT 1')
      .get(bookRow.id) as { id: string };

    // Regression: Android v1.15.20+ serializes UpsertProgressRequest with encodeDefaults=true,
    // sending explicit creditDuration: null and audio override nulls on every sync.
    const putRes = await ctx.app.request(`/api/books/${bookRow.id}/progress`, {
      method: 'PUT',
      headers: authHeaders,
      body: JSON.stringify({
        trackId: trackRow.id,
        positionSec: 2.5,
        overallPositionSec: 2.5,
        isFinished: false,
        creditDuration: null,
        playbackRate: null,
        volumeBoostDb: null,
        autoNormalizeEnabled: null,
        drcEnabled: null,
        eqPreset: null,
        eqBands: null,
        updatedAt: '2026-12-20T11:36:00.000Z',
      }),
    });
    expect(putRes.status).toBe(200);
    const putBody = (await putRes.json()) as {
      applied: boolean;
      progress: { trackId: string | null; positionSec: number };
    };
    expect(putBody.applied).toBe(true);
    expect(putBody.progress.trackId).toBe(trackRow.id);
    expect(putBody.progress.positionSec).toBe(2.5);

    const bmRes = await ctx.app.request(`/api/books/${bookRow.id}/bookmarks`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        trackId: trackRow.id,
        positionSec: 1.5,
        timeSec: null,
        title: 'Note',
      }),
    });
    expect(bmRes.status).toBe(201);

    const histRes = await ctx.app.request(`/api/books/${bookRow.id}/playback-history`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        trackId: trackRow.id,
        positionSec: 2.5,
        chapterTitle: null,
        reason: 'pause',
        createdAt: null,
      }),
    });
    expect(histRes.status).toBe(200);

    const actRes = await ctx.app.request('/api/activity/playback-event', {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        event: 'play_paused',
        bookId: bookRow.id,
        bookTitle: 'Android Nulls',
        trackId: null,
        positionSec: null,
        overallPositionSec: null,
        chapterTitle: null,
        sleepTimerLabel: null,
        remainingSecBeforeReset: null,
        pauseReason: 'pause',
        device: 'android',
        occurredAt: null,
      }),
    });
    expect(actRes.status).toBe(201);
  });

  it('PUT /api/books/:id/progress remaps soft-missing and trashed-version trackIds onto the active version', async () => {
    ctx = createTestContext();

    const reg = await registerUser(ctx.app, 'admin', 'Password123!');
    const authHeaders = {
      Authorization: `Bearer ${reg.body.accessToken}`,
      'Content-Type': 'application/json',
    };

    const lib = ctx.deps.sqlite.prepare('SELECT id FROM libraries LIMIT 1').get() as { id: string };
    const folder = ctx.deps.sqlite.prepare('SELECT id FROM library_folders LIMIT 1').get() as {
      id: string;
    };
    const now = '2026-12-30T10:00:00.000Z';
    const bookId = crypto.randomUUID();
    const activeVersionId = crypto.randomUUID();
    const trashedVersionId = crypto.randomUUID();
    const activeTrack0Id = crypto.randomUUID();
    const activeTrack1Id = crypto.randomUUID();
    const missingTrackId = crypto.randomUUID();
    const trashedTrackId = crypto.randomUUID();

    ctx.deps.sqlite
      .prepare(
        'INSERT INTO books (id, library_id, folder_id, relative_path, title, duration_sec, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
      )
      .run(bookId, lib.id, folder.id, 'Remap Book', 'Remap Book', 600, now, now);

    ctx.deps.sqlite
      .prepare(
        'INSERT INTO book_versions (id, book_id, label, format, is_primary, track_count, total_size_bytes, duration_sec, trashed_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
      )
      .run(activeVersionId, bookId, 'M4B', 'm4b', 1, 2, 2000, 600, null, now, now);
    ctx.deps.sqlite
      .prepare(
        'INSERT INTO book_versions (id, book_id, label, format, is_primary, track_count, total_size_bytes, duration_sec, trashed_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
      )
      .run(trashedVersionId, bookId, 'Old MP3', 'mp3', 0, 1, 1000, 600, now, now, now);

    const insertTrack = ctx.deps.sqlite.prepare(
      'INSERT INTO tracks (id, book_id, version_id, folder_id, relative_path, filename, track_index, duration_sec, size_bytes, mtime_ms, fingerprint, mime_type, missing_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    );
    insertTrack.run(
      activeTrack0Id,
      bookId,
      activeVersionId,
      folder.id,
      'Remap Book/01.m4b',
      '01.m4b',
      0,
      300,
      1000,
      1,
      'fp-0',
      'audio/mp4',
      null,
      now,
      now
    );
    insertTrack.run(
      activeTrack1Id,
      bookId,
      activeVersionId,
      folder.id,
      'Remap Book/02.m4b',
      '02.m4b',
      1,
      300,
      1000,
      1,
      'fp-1',
      'audio/mp4',
      null,
      now,
      now
    );
    insertTrack.run(
      missingTrackId,
      bookId,
      activeVersionId,
      folder.id,
      'Remap Book/old.mp3',
      'old.mp3',
      2,
      300,
      1000,
      1,
      'fp-missing',
      'audio/mpeg',
      now,
      now,
      now
    );
    insertTrack.run(
      trashedTrackId,
      bookId,
      trashedVersionId,
      folder.id,
      'Remap Book/trashed.mp3',
      'trashed.mp3',
      0,
      600,
      1000,
      1,
      'fp-trashed',
      'audio/mpeg',
      null,
      now,
      now
    );

    // Without overallPositionSec, soft-missing and trashed tracks are rejected with 400
    const rejectMissing = await ctx.app.request(`/api/books/${bookId}/progress`, {
      method: 'PUT',
      headers: authHeaders,
      body: JSON.stringify({
        trackId: missingTrackId,
        positionSec: 45,
        updatedAt: '2026-12-30T10:01:00.000Z',
      }),
    });
    expect(rejectMissing.status).toBe(400);

    const rejectTrashed = await ctx.app.request(`/api/books/${bookId}/progress`, {
      method: 'PUT',
      headers: authHeaders,
      body: JSON.stringify({
        trackId: trashedTrackId,
        positionSec: 45,
        updatedAt: '2026-12-30T10:01:00.000Z',
      }),
    });
    expect(rejectTrashed.status).toBe(400);

    // With overallPositionSec, soft-missing trackId remaps onto active version track 1 (300 + 50 = 350)
    const remapMissing = await ctx.app.request(`/api/books/${bookId}/progress`, {
      method: 'PUT',
      headers: authHeaders,
      body: JSON.stringify({
        trackId: missingTrackId,
        positionSec: 50,
        overallPositionSec: 350,
        updatedAt: '2026-12-30T10:02:00.000Z',
      }),
    });
    expect(remapMissing.status).toBe(200);
    const remapMissingBody = (await remapMissing.json()) as {
      applied: boolean;
      progress: { trackId: string | null; positionSec: number; overallPositionSec: number };
    };
    expect(remapMissingBody.applied).toBe(true);
    expect(remapMissingBody.progress.trackId).toBe(activeTrack1Id);
    expect(remapMissingBody.progress.positionSec).toBe(50);
    expect(remapMissingBody.progress.overallPositionSec).toBe(350);

    // Trashed-version trackId also remaps onto active version instead of persisting dead trackId
    const remapTrashed = await ctx.app.request(`/api/books/${bookId}/progress`, {
      method: 'PUT',
      headers: authHeaders,
      body: JSON.stringify({
        trackId: trashedTrackId,
        positionSec: 420,
        overallPositionSec: 420,
        updatedAt: '2026-12-30T10:03:00.000Z',
      }),
    });
    expect(remapTrashed.status).toBe(200);
    const remapTrashedBody = (await remapTrashed.json()) as {
      applied: boolean;
      progress: { trackId: string | null; positionSec: number; overallPositionSec: number };
    };
    expect(remapTrashedBody.applied).toBe(true);
    expect(remapTrashedBody.progress.trackId).toBe(activeTrack1Id);
    expect(remapTrashedBody.progress.positionSec).toBe(120);
    expect(remapTrashedBody.progress.overallPositionSec).toBe(420);
  });

  it('GET /api/progress delta sync includes boundary millisecond timestamps and paginates deterministically', async () => {
    ctx = createTestContext();

    const reg = await registerUser(ctx.app, 'admin', 'Password123!');
    const authHeaders = { Authorization: `Bearer ${reg.body.accessToken}` };
    const lib = ctx.deps.sqlite.prepare('SELECT id FROM libraries LIMIT 1').get() as { id: string };
    const ts = '2026-12-30T12:00:00.123Z';
    const b1 = '00000000-0000-4000-8000-000000000001';
    const b2 = '00000000-0000-4000-8000-000000000002';

    for (const id of [b1, b2]) {
      ctx.deps.sqlite
        .prepare(
          'INSERT INTO books (id, library_id, relative_path, title, duration_sec, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
        )
        .run(id, lib.id, `Book-${id}`, `Book-${id}`, 100, ts, ts);
      ctx.deps.sqlite
        .prepare(
          'INSERT INTO progress (user_id, book_id, position_sec, is_finished, client_updated_at, server_updated_at) VALUES (?, ?, ?, ?, ?, ?)'
        )
        .run(reg.body.user.id, id, 10, 0, ts, ts);
    }

    // Inclusive boundary: querying since exact serverUpdatedAt must still include both rows
    const boundaryRes = await ctx.app.request(`/api/progress?since=${encodeURIComponent(ts)}`, {
      headers: authHeaders,
    });
    expect(boundaryRes.status).toBe(200);
    const boundaryBody = (await boundaryRes.json()) as { items: Array<{ bookId: string }> };
    expect(boundaryBody.items.map((i) => i.bookId)).toEqual([b1, b2]);

    // Deterministic pagination via limit & offset
    const page2Res = await ctx.app.request(
      `/api/progress?since=${encodeURIComponent(ts)}&limit=1&offset=1`,
      { headers: authHeaders }
    );
    expect(page2Res.status).toBe(200);
    const page2Body = (await page2Res.json()) as { items: Array<{ bookId: string }> };
    expect(page2Body.items.map((i) => i.bookId)).toEqual([b2]);
  });
});
