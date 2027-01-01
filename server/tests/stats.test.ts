import { afterEach, describe, expect, it } from 'bun:test';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { createMp3Fixture } from './helpers/fixtures';
import { createTestContext, registerUser, type TestContext } from './helpers/test-app';

describe('Listening Sessions, User Stats & Year in Review', () => {
  let ctx: TestContext;

  afterEach(() => {
    ctx?.cleanup();
  });

  it('tracks wall-clock sessions, credits manually finished books without double counting, supports editable finishedAt, and enforces admin-only Server Year in Review', async () => {
    ctx = createTestContext();
    const admin = await registerUser(ctx.app, 'statsadmin', 'password1234', 'Web');
    const regular = await registerUser(ctx.app, 'statsuser', 'password1234', 'Phone');

    const adminHeaders = {
      Authorization: `Bearer ${admin.body.accessToken}`,
      'Content-Type': 'application/json',
    };
    const userHeaders = {
      Authorization: `Bearer ${regular.body.accessToken}`,
      'Content-Type': 'application/json',
    };

    // Create 3 fixture books with distinct metadata
    await createMp3Fixture(join(ctx.audiobooksDir, 'DustWorld.mp3'), {
      durationSec: 60.0,
      frequency: 440,
      title: 'Dust World',
      artist: 'B. V. Larson',
    });
    await createMp3Fixture(join(ctx.audiobooksDir, 'SteelWorld.mp3'), {
      durationSec: 120.0,
      frequency: 520,
      title: 'Steel World',
      artist: 'B. V. Larson',
    });
    await createMp3Fixture(join(ctx.audiobooksDir, 'OldClassic.mp3'), {
      durationSec: 300.0,
      frequency: 600,
      title: 'Old Classic',
      artist: 'Frank Herbert',
    });

    const scanRes = await ctx.app.request('/api/admin/scan', {
      method: 'POST',
      headers: adminHeaders,
    });
    expect(scanRes.status).toBe(200);

    const booksJson = (await (
      await ctx.app.request('/api/books', { headers: adminHeaders })
    ).json()) as {
      items: Array<{ id: string; title: string; durationSec: number; libraryId: string }>;
    };
    const dustBook = booksJson.items.find((b) => b.title === 'Dust World')!;
    const steelBook = booksJson.items.find((b) => b.title === 'Steel World')!;
    const classicBook = booksJson.items.find((b) => b.title === 'Old Classic')!;

    // Set narrator + genres on Dust World and Steel World
    await ctx.app.request(`/api/books/${dustBook.id}`, {
      method: 'PATCH',
      headers: adminHeaders,
      body: JSON.stringify({
        narrators: ['Mark Boyett'],
        genres: ['Science Fiction'],
        writeSidecar: false,
      }),
    });
    await ctx.app.request(`/api/books/${steelBook.id}`, {
      method: 'PATCH',
      headers: adminHeaders,
      body: JSON.stringify({
        narrators: ['Mark Boyett'],
        genres: ['Science Fiction', 'Space Opera'],
        writeSidecar: false,
      }),
    });
    await ctx.app.request(`/api/books/${classicBook.id}`, {
      method: 'PATCH',
      headers: adminHeaders,
      body: JSON.stringify({
        narrators: ['Scott Brick'],
        genres: ['Classic Sci-Fi'],
        writeSidecar: false,
      }),
    });

    const now = new Date();
    const currentYear = now.getUTCFullYear();
    const todayIso = now.toISOString();
    const yesterdayIso = new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString();
    const twoDaysAgoIso = new Date(now.getTime() - 2 * 24 * 60 * 60 * 1000).toISOString();

    // 1. Upsert listening sessions over 3 consecutive days (streak = 3)
    const s1Id = randomUUID();
    const s2Id = randomUUID();
    const s3Id = randomUUID();

    // Day -2: 30s on Dust World
    const r1 = await ctx.app.request(`/api/stats/sessions/${s1Id}`, {
      method: 'PUT',
      headers: adminHeaders,
      body: JSON.stringify({
        bookId: dustBook.id,
        startedAt: twoDaysAgoIso,
        endedAt: twoDaysAgoIso,
        timeListeningSec: 30,
        playbackRate: 1.5,
      }),
    });
    expect(r1.status).toBe(200);

    // Idempotent update with smaller duration should NOT decrease stored timeListeningSec
    const r1Stale = await ctx.app.request(`/api/stats/sessions/${s1Id}`, {
      method: 'PUT',
      headers: adminHeaders,
      body: JSON.stringify({
        bookId: dustBook.id,
        startedAt: twoDaysAgoIso,
        endedAt: twoDaysAgoIso,
        timeListeningSec: 12,
        playbackRate: 1.5,
      }),
    });
    expect(r1Stale.status).toBe(200);
    const r1StaleJson = (await r1Stale.json()) as { session: { timeListeningSec: number } };
    expect(r1StaleJson.session.timeListeningSec).toBe(30);

    // Other user cannot overwrite admin's session UUID
    const forbiddenUpsert = await ctx.app.request(`/api/stats/sessions/${s1Id}`, {
      method: 'PUT',
      headers: userHeaders,
      body: JSON.stringify({
        bookId: dustBook.id,
        startedAt: todayIso,
        endedAt: todayIso,
        timeListeningSec: 100,
      }),
    });
    expect(forbiddenUpsert.status).toBe(404);

    // Day -1: 40s on Dust World
    await ctx.app.request(`/api/stats/sessions/${s2Id}`, {
      method: 'PUT',
      headers: adminHeaders,
      body: JSON.stringify({
        bookId: dustBook.id,
        startedAt: yesterdayIso,
        endedAt: yesterdayIso,
        timeListeningSec: 40,
        playbackRate: 1.0,
      }),
    });

    // Today: 20s on Steel World
    await ctx.app.request(`/api/stats/sessions/${s3Id}`, {
      method: 'PUT',
      headers: adminHeaders,
      body: JSON.stringify({
        bookId: steelBook.id,
        startedAt: todayIso,
        endedAt: todayIso,
        timeListeningSec: 20,
        playbackRate: 2.0,
      }),
    });

    // 2. Mark Steel World as manually finished (creditDuration defaults to true).
    // Steel World duration ≈ 120s, logged = 20s -> should credit ~100s (no double-counting!)
    const finishSteel = await ctx.app.request(`/api/books/${steelBook.id}/progress`, {
      method: 'PUT',
      headers: adminHeaders,
      body: JSON.stringify({
        positionSec: steelBook.durationSec,
        isFinished: true,
        finishedAt: todayIso,
        creditDuration: true,
      }),
    });
    expect(finishSteel.status).toBe(200);

    // Mark Dust World as auto-finished via playback (creditDuration: false) -> should add 0 credit
    const finishDust = await ctx.app.request(`/api/books/${dustBook.id}/progress`, {
      method: 'PUT',
      headers: adminHeaders,
      body: JSON.stringify({
        positionSec: dustBook.durationSec,
        isFinished: true,
        finishedAt: todayIso,
        creditDuration: false,
      }),
    });
    expect(finishDust.status).toBe(200);

    // Mark Old Classic as finished with a backdated finishedAt in previous year!
    const prevYear = currentYear - 1;
    const prevYearFinishedAt = `${prevYear}-06-15T12:00:00.000Z`;
    const finishClassic = await ctx.app.request(`/api/books/${classicBook.id}/progress`, {
      method: 'PUT',
      headers: adminHeaders,
      body: JSON.stringify({
        positionSec: classicBook.durationSec,
        isFinished: true,
        finishedAt: prevYearFinishedAt,
        creditDuration: true,
      }),
    });
    expect(finishClassic.status).toBe(200);
    const finishClassicJson = (await finishClassic.json()) as {
      progress: { finishedAt: string | null };
    };
    expect(finishClassicJson.progress.finishedAt).toBe(prevYearFinishedAt);

    // 3. Check GET /api/stats/me
    const statsRes = await ctx.app.request('/api/stats/me?tz=UTC', { headers: adminHeaders });
    expect(statsRes.status).toBe(200);
    const stats = (await statsRes.json()) as {
      itemsFinished: number;
      daysListened: number;
      trackedListeningSec: number;
      finishedCreditSec: number;
      totalListeningSec: number;
      weekListeningSec: number;
      bestDaySec: number;
      daysInARow: number;
      longestStreakDays: number;
      last7Days: Array<{ date: string; seconds: number }>;
      recentSessions: Array<{ id: string; bookTitle: string; timeListeningSec: number }>;
      availableYears: number[];
    };

    expect(stats.itemsFinished).toBe(3);
    expect(stats.daysListened).toBe(3);
    expect(stats.trackedListeningSec).toBe(90); // 30 + 40 + 20
    // Finished credits: Steel (~120 - 20 = ~100) + Classic (~300 - 0 = ~300) + Dust (0 because creditDuration=false)
    const expectedCredit =
      Math.max(0, steelBook.durationSec - 20) + Math.max(0, classicBook.durationSec);
    expect(Math.abs(stats.finishedCreditSec - expectedCredit)).toBeLessThan(0.5);
    expect(Math.abs(stats.totalListeningSec - (90 + expectedCredit))).toBeLessThan(0.5);
    // Daily 7-day metrics reflect tracked sessions only (not bulk finished books)
    expect(stats.weekListeningSec).toBe(90);
    expect(stats.bestDaySec).toBe(40);
    expect(stats.daysInARow).toBe(3);
    expect(stats.longestStreakDays).toBe(3);
    expect(stats.last7Days).toHaveLength(7);
    expect(stats.recentSessions).toHaveLength(3);
    expect(stats.availableYears).toContain(currentYear);
    expect(stats.availableYears).toContain(prevYear);

    const expectedCurrentYearSessions = [twoDaysAgoIso, yesterdayIso, todayIso].filter(
      (iso) => new Date(iso).getUTCFullYear() === currentYear
    ).length;

    // 4. Check Personal Year in Review for current year vs previous year
    const yirCurrentRes = await ctx.app.request(`/api/stats/year-in-review/${currentYear}?tz=UTC`, {
      headers: adminHeaders,
    });
    expect(yirCurrentRes.status).toBe(200);
    const yirCurrent = (await yirCurrentRes.json()) as {
      booksFinished: number;
      sessionsCount: number;
      booksListenedCount: number;
      topAuthor: { name: string } | null;
      topNarrator: { name: string } | null;
      topGenre: { name: string } | null;
      topMonth: { monthIndex: number } | null;
    };
    expect(yirCurrent.booksFinished).toBe(2); // Dust + Steel (Classic was prevYear)
    expect(yirCurrent.sessionsCount).toBe(expectedCurrentYearSessions);
    expect(yirCurrent.booksListenedCount).toBe(2);
    expect(yirCurrent.topAuthor?.name).toBe('B. V. Larson');
    expect(yirCurrent.topNarrator?.name).toBe('Mark Boyett');
    expect(yirCurrent.topGenre?.name).toBe('Science Fiction');
    expect(yirCurrent.topMonth).not.toBeNull();

    const yirPrevRes = await ctx.app.request(`/api/stats/year-in-review/${prevYear}?tz=UTC`, {
      headers: adminHeaders,
    });
    expect(yirPrevRes.status).toBe(200);
    const yirPrev = (await yirPrevRes.json()) as {
      booksFinished: number;
      finishedCreditSec: number;
      topAuthor: { name: string } | null;
      topMonth: { monthName: string } | null;
    };
    expect(yirPrev.booksFinished).toBe(1);
    expect(Math.abs(yirPrev.finishedCreditSec - classicBook.durationSec)).toBeLessThan(0.5);
    expect(yirPrev.topAuthor?.name).toBe('Frank Herbert');
    expect(yirPrev.topMonth?.monthName).toBe('June');

    // 5. Server Year in Review: 403 for regular user, 200 for admin
    const nonAdminServerYir = await ctx.app.request(
      `/api/stats/server-year-in-review/${currentYear}?tz=UTC`,
      { headers: userHeaders }
    );
    expect(nonAdminServerYir.status).toBe(403);

    const adminServerYirRes = await ctx.app.request(
      `/api/stats/server-year-in-review/${currentYear}?tz=UTC`,
      { headers: adminHeaders }
    );
    expect(adminServerYirRes.status).toBe(200);
    const serverYir = (await adminServerYirRes.json()) as {
      booksAdded: number;
      authorsAdded: number;
      sessionsCount: number;
      totalSizeBytes: number;
      addedSizeBytes: number;
      totalDurationSec: number;
      addedDurationSec: number;
      sampleAdditions: Array<{ id: string; title: string }>;
    };
    expect(serverYir.booksAdded).toBe(3);
    expect(serverYir.authorsAdded).toBe(2); // B. V. Larson + Frank Herbert
    expect(serverYir.sessionsCount).toBe(expectedCurrentYearSessions);
    expect(serverYir.totalSizeBytes).toBeGreaterThan(0);
    expect(serverYir.addedSizeBytes).toBe(serverYir.totalSizeBytes);
    expect(serverYir.totalDurationSec).toBeGreaterThan(400);
    expect(serverYir.sampleAdditions).toHaveLength(3);

    // 5b. All-Time Personal & Server Year in Review
    const yirAllRes = await ctx.app.request('/api/stats/year-in-review/all?tz=UTC', {
      headers: adminHeaders,
    });
    expect(yirAllRes.status).toBe(200);
    const yirAll = (await yirAllRes.json()) as {
      year: number | 'all';
      booksFinished: number;
      sessionsCount: number;
    };
    expect(yirAll.year).toBe('all');
    expect(yirAll.booksFinished).toBeGreaterThanOrEqual(2);
    expect(yirAll.sessionsCount).toBe(3);

    const serverYirAllRes = await ctx.app.request('/api/stats/server-year-in-review/all?tz=UTC', {
      headers: adminHeaders,
    });
    expect(serverYirAllRes.status).toBe(200);
    const serverYirAll = (await serverYirAllRes.json()) as {
      year: number | 'all';
      booksAdded: number;
      sessionsCount: number;
    };
    expect(serverYirAll.year).toBe('all');
    expect(serverYirAll.booksAdded).toBe(3);
    expect(serverYirAll.sessionsCount).toBe(3);

    // 5c. Habits & playback speed fields on /stats/me
    const meHabitsRes = await ctx.app.request('/api/stats/me?tz=UTC', {
      headers: adminHeaders,
    });
    expect(meHabitsRes.status).toBe(200);
    const meHabits = (await meHabitsRes.json()) as {
      avgPlaybackRate: number;
      effectiveBookListeningSec: number;
      timeOfDayBreakdown: Array<{ key: string; seconds: number; percentage: number }>;
      weekdayBreakdown: Array<{
        dayIndex: number;
        label: string;
        totalSeconds: number;
        avgSeconds: number;
      }>;
    };
    expect(meHabits.avgPlaybackRate).toBeGreaterThan(0);
    expect(meHabits.effectiveBookListeningSec).toBeGreaterThan(0);
    expect(meHabits.timeOfDayBreakdown).toHaveLength(4);
    expect(meHabits.weekdayBreakdown).toHaveLength(7);

    // 6. Paginated sessions + search/date filter + delete session
    const listRes = await ctx.app.request('/api/stats/sessions?limit=2&offset=0', {
      headers: adminHeaders,
    });
    expect(listRes.status).toBe(200);
    const listJson = (await listRes.json()) as {
      total: number;
      items: Array<{ id: string; startedAt: string; bookTitle: string }>;
    };
    expect(listJson.total).toBe(3);
    expect(listJson.items).toHaveLength(2);

    const firstDate = listJson.items[0]!.startedAt.slice(0, 10);
    const dateFilteredRes = await ctx.app.request(`/api/stats/sessions?date=${firstDate}&tz=UTC`, {
      headers: adminHeaders,
    });
    expect(dateFilteredRes.status).toBe(200);
    const dateFiltered = (await dateFilteredRes.json()) as { total: number };
    expect(dateFiltered.total).toBeGreaterThanOrEqual(1);

    const searchFilteredRes = await ctx.app.request(
      `/api/stats/sessions?q=${encodeURIComponent(listJson.items[0]!.bookTitle.slice(0, 4))}`,
      { headers: adminHeaders }
    );
    expect(searchFilteredRes.status).toBe(200);
    const searchFiltered = (await searchFilteredRes.json()) as { total: number };
    expect(searchFiltered.total).toBeGreaterThanOrEqual(1);

    const delRes = await ctx.app.request(`/api/stats/sessions/${s3Id}`, {
      method: 'DELETE',
      headers: adminHeaders,
    });
    expect(delRes.status).toBe(200);

    const listAfterDel = (await (
      await ctx.app.request('/api/stats/sessions', { headers: adminHeaders })
    ).json()) as { total: number };
    expect(listAfterDel.total).toBe(2);
  });
});
