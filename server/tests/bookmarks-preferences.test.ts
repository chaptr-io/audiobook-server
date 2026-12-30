import { Database } from 'bun:sqlite';
import { afterEach, describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createM4bWithChaptersAndCover, createMp3Fixture } from './helpers/fixtures';
import { createTestContext, registerUser, type TestContext } from './helpers/test-app';

async function readSseChunk(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  timeoutMs = 2000
): Promise<string> {
  const timer = new Promise<never>((_, reject) =>
    setTimeout(() => reject(new Error('SSE read timed out')), timeoutMs)
  );
  const res = await Promise.race([reader.read(), timer]);
  return res.value ? new TextDecoder().decode(res.value) : '';
}

interface ParsedSseEvent {
  event: string;
  data: unknown;
}

async function collectSseEventsUntil(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  predicate: (events: ParsedSseEvent[]) => boolean,
  timeoutMs = 4000
): Promise<ParsedSseEvent[]> {
  const events: ParsedSseEvent[] = [];
  let buffer = '';
  const deadline = Date.now() + timeoutMs;

  while (!predicate(events)) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) {
      throw new Error(
        `Timed out waiting for SSE events. Collected: ${events.map((e) => e.event).join(', ')}`
      );
    }
    const chunk = await readSseChunk(reader, remaining);
    if (!chunk) break;
    buffer += chunk;

    const frames = buffer.split('\n\n');
    buffer = frames.pop() ?? '';
    for (const frame of frames) {
      let eventName = 'message';
      const dataLines: string[] = [];
      for (const line of frame.split('\n')) {
        if (line.startsWith('event:')) {
          eventName = line.slice(6).trim();
        } else if (line.startsWith('data:')) {
          dataLines.push(line.slice(5).trim());
        }
      }
      if (dataLines.length > 0) {
        events.push({
          event: eventName,
          data: JSON.parse(dataLines.join('\n')),
        });
      }
    }
  }

  return events;
}

describe('Bookmarks & Player Preferences API', () => {
  let ctx: TestContext;

  afterEach(() => {
    ctx?.cleanup();
  });

  it('supports bookmark CRUD, track/time canonicalization, BookDetail inclusion, and per-user isolation', async () => {
    ctx = createTestContext();
    const alice = await registerUser(ctx.app, 'alice', 'password1234', 'Alice Web');
    const bob = await registerUser(ctx.app, 'bob', 'password1234', 'Bob Phone');

    const aliceHeaders = {
      Authorization: `Bearer ${alice.body.accessToken}`,
      'Content-Type': 'application/json',
    };
    const bobHeaders = {
      Authorization: `Bearer ${bob.body.accessToken}`,
      'Content-Type': 'application/json',
    };

    // Create a single-file M4B with chapters and a multi-track MP3 folder book
    await createM4bWithChaptersAndCover(join(ctx.audiobooksDir, 'ChapterBook.m4b'), ctx.rootDir, {
      title: 'Chapter Book',
      artist: 'Author One',
      chapters: [
        { title: 'Prologue', startMs: 0, endMs: 1500 },
        { title: 'Chapter 1', startMs: 1500, endMs: 3000 },
      ],
      includeCover: false,
    });

    const multiDir = join(ctx.audiobooksDir, 'Author Two', 'Multi Track Book');
    await createMp3Fixture(join(multiDir, '01.mp3'), {
      durationSec: 3.0,
      title: 'Part 1',
      album: 'Multi Track Book',
      artist: 'Author Two',
      track: '1/2',
    });
    await createMp3Fixture(join(multiDir, '02.mp3'), {
      durationSec: 4.0,
      title: 'Part 2',
      album: 'Multi Track Book',
      artist: 'Author Two',
      track: '2/2',
    });

    await ctx.app.request('/api/admin/scan', { method: 'POST', headers: aliceHeaders });

    const listBody = (await (
      await ctx.app.request('/api/books', { headers: aliceHeaders })
    ).json()) as { items: Array<{ id: string; title: string }> };

    const multiBook = listBody.items.find((b) => b.title === 'Multi Track Book')!;
    const chapterBook = listBody.items.find((b) => b.title === 'Chapter Book')!;

    const multiDetail = (await (
      await ctx.app.request(`/api/books/${multiBook.id}`, { headers: aliceHeaders })
    ).json()) as {
      tracks: Array<{ id: string; durationSec: number }>;
      bookmarks: unknown[];
    };
    expect(multiDetail.tracks.length).toBe(2);
    expect(multiDetail.bookmarks).toEqual([]);

    const track1 = multiDetail.tracks[0]!;
    const track2 = multiDetail.tracks[1]!;

    const chapterDetail = (await (
      await ctx.app.request(`/api/books/${chapterBook.id}`, { headers: aliceHeaders })
    ).json()) as { tracks: Array<{ id: string }> };
    const foreignTrackId = chapterDetail.tracks[0]!.id;

    // 1. Validation: missing position inputs -> 400
    const missingPosRes = await ctx.app.request(`/api/books/${multiBook.id}/bookmarks`, {
      method: 'POST',
      headers: aliceHeaders,
      body: JSON.stringify({ title: 'No timestamp' }),
    });
    expect(missingPosRes.status).toBe(400);

    // 2. Validation: trackId belonging to a different book -> 400
    const badTrackRes = await ctx.app.request(`/api/books/${multiBook.id}/bookmarks`, {
      method: 'POST',
      headers: aliceHeaders,
      body: JSON.stringify({ trackId: foreignTrackId, positionSec: 1.0, title: 'Wrong track' }),
    });
    expect(badTrackRes.status).toBe(400);

    // 3. Create bookmark on Track 2 via (trackId, positionSec) -> canonical book-global timeSec computed
    const createOnTrack2Res = await ctx.app.request(`/api/books/${multiBook.id}/bookmarks`, {
      method: 'POST',
      headers: aliceHeaders,
      body: JSON.stringify({
        trackId: track2.id,
        positionSec: 1.5,
        title: 'Big reveal in part 2',
      }),
    });
    expect(createOnTrack2Res.status).toBe(201);
    const created2 = (await createOnTrack2Res.json()) as {
      bookmark: {
        id: string;
        bookId: string;
        trackId: string | null;
        positionSec: number;
        timeSec: number;
        title: string;
      };
    };
    expect(created2.bookmark.trackId).toBe(track2.id);
    expect(created2.bookmark.positionSec).toBe(1.5);
    expect(created2.bookmark.timeSec).toBeCloseTo(track1.durationSec + 1.5, 1);
    expect(created2.bookmark.title).toBe('Big reveal in part 2');

    // 4. Create bookmark via book-global timeSec only + blank title -> resolves track1 & default title
    const createByTimeRes = await ctx.app.request(`/api/books/${multiBook.id}/bookmarks`, {
      method: 'POST',
      headers: aliceHeaders,
      body: JSON.stringify({
        timeSec: 1.25,
        title: '   ',
      }),
    });
    expect(createByTimeRes.status).toBe(201);
    const created1 = (await createByTimeRes.json()) as {
      bookmark: {
        id: string;
        trackId: string | null;
        positionSec: number;
        timeSec: number;
        title: string;
      };
    };
    expect(created1.bookmark.trackId).toBe(track1.id);
    expect(created1.bookmark.positionSec).toBe(1.25);
    expect(created1.bookmark.timeSec).toBe(1.25);
    expect(created1.bookmark.title).toBe('Bookmark at 0:01');

    // 5. GET /api/books/:id/bookmarks returns sorted chronologically (created1 before created2)
    const listBmRes = await ctx.app.request(`/api/books/${multiBook.id}/bookmarks`, {
      headers: aliceHeaders,
    });
    expect(listBmRes.status).toBe(200);
    const listBmBody = (await listBmRes.json()) as {
      items: Array<{ id: string; timeSec: number; title: string }>;
    };
    expect(listBmBody.items.map((b) => b.id)).toEqual([created1.bookmark.id, created2.bookmark.id]);

    // 6. GET /api/books/:id includes Alice's bookmarks, while Bob sees an empty list
    const aliceDetailWithBm = (await (
      await ctx.app.request(`/api/books/${multiBook.id}`, { headers: aliceHeaders })
    ).json()) as { bookmarks: Array<{ id: string }> };
    expect(aliceDetailWithBm.bookmarks.map((b) => b.id)).toEqual([
      created1.bookmark.id,
      created2.bookmark.id,
    ]);

    const bobDetail = (await (
      await ctx.app.request(`/api/books/${multiBook.id}`, { headers: bobHeaders })
    ).json()) as { bookmarks: Array<{ id: string }> };
    expect(bobDetail.bookmarks).toEqual([]);

    // 7. Per-user isolation: Bob cannot edit or delete Alice's bookmark (404)
    const bobPatch = await ctx.app.request(
      `/api/books/${multiBook.id}/bookmarks/${created2.bookmark.id}`,
      {
        method: 'PATCH',
        headers: bobHeaders,
        body: JSON.stringify({ title: 'Hijacked' }),
      }
    );
    expect(bobPatch.status).toBe(404);

    const bobDelete = await ctx.app.request(
      `/api/books/${multiBook.id}/bookmarks/${created2.bookmark.id}`,
      {
        method: 'DELETE',
        headers: bobHeaders,
      }
    );
    expect(bobDelete.status).toBe(404);

    // 8. Alice updates bookmark title
    const patchRes = await ctx.app.request(
      `/api/books/${multiBook.id}/bookmarks/${created2.bookmark.id}`,
      {
        method: 'PATCH',
        headers: aliceHeaders,
        body: JSON.stringify({ title: 'Renamed climax' }),
      }
    );
    expect(patchRes.status).toBe(200);
    const patchBody = (await patchRes.json()) as { bookmark: { title: string } };
    expect(patchBody.bookmark.title).toBe('Renamed climax');

    // 9. Alice deletes bookmark
    const delRes = await ctx.app.request(
      `/api/books/${multiBook.id}/bookmarks/${created1.bookmark.id}`,
      {
        method: 'DELETE',
        headers: aliceHeaders,
      }
    );
    expect(delRes.status).toBe(200);
    const remainingBody = (await (
      await ctx.app.request(`/api/books/${multiBook.id}/bookmarks`, { headers: aliceHeaders })
    ).json()) as { items: Array<{ id: string; title: string }> };
    expect(remainingBody.items).toHaveLength(1);
    expect(remainingBody.items[0]!.id).toBe(created2.bookmark.id);
    expect(remainingBody.items[0]!.title).toBe('Renamed climax');
  });

  it('persists per-user player preferences with defaults, partial updates, bounds validation, and isolation', async () => {
    ctx = createTestContext();
    const alice = await registerUser(ctx.app, 'alice', 'password1234', 'Desktop');
    const bob = await registerUser(ctx.app, 'bob', 'password1234', 'Phone');

    const aliceHeaders = {
      Authorization: `Bearer ${alice.body.accessToken}`,
      'Content-Type': 'application/json',
    };
    const bobHeaders = {
      Authorization: `Bearer ${bob.body.accessToken}`,
      'Content-Type': 'application/json',
    };

    // Unauthenticated rejected
    const unauth = await ctx.app.request('/api/preferences');
    expect(unauth.status).toBe(401);

    // Defaults for new user
    const initialRes = await ctx.app.request('/api/preferences', { headers: aliceHeaders });
    expect(initialRes.status).toBe(200);
    expect(await initialRes.json()).toEqual({
      useChapterTrack: true,
      showChapterSkipButtons: false,
      rewindSec: 15,
      forwardSec: 15,
      longRewindSec: 300,
      longForwardSec: 300,
      smartRewindEnabled: false,
      smartRewindMaxSec: 30,
      autoPlayNextInSeries: true,
      autoPlayNextIncludeDecimals: true,
      shakeToResetSleepTimer: false,
      shakeToResetIntensity: 50,
      shakeToResetWindowSec: 0,
      sleepTimerResetToneEnabled: true,
      sleepTimerResetTonePreset: 'soft_chime',
      sleepTimerResetToneLoudness: null,
      sleepTimerResetToneDuckPercent: 0,
      sleepTimerWarningToneEnabled: false,
      sleepTimerWarningLeadSec: 30,
      sleepTimerWarningTonePreset: 'soft_chime',
      sleepTimerWarningToneLoudness: null,
      sleepTimerWarningToneDuckPercent: 0,
      sleepTimerFadeOutEnabled: false,
      sleepTimerFadeOutSec: 30,
      headsetRewindToneEnabled: false,
      headsetRewindTonePreset: 'soft_ping',
      headsetRewindToneLoudness: null,
      headsetRewindToneDuckPercent: 0,
      pageTransitionMs: 0,
      readerSettings: null,
      theme: 'warm-stone',
      customThemes: [],
      favoriteThemes: [],
      themeStyle: {
        borders: 'subtle',
        borderStrength: 50,
        borderOverrides: {},
        shadows: 'subtle',
        shadowStrength: 45,
        shadowTint: 'default',
        shadowOverrides: {},
        radius: 'default',
        ambientGlow: 100,
        pageAmbientBackdrop: true,
        pageAmbientIntensity: 100,
        pageAmbientSize: 100,
        pageAmbientPosition: 0,
        chromeStyle: 'glass',
        headerChromeStyle: 'glass',
        playerChromeStyle: 'glass',
        bottomChromeStyle: 'glass',
        classicTopHeaderBackdrop: 'translucent',
        classicTopHeaderBorder: true,
        classicStickyHeaderBackdrop: 'translucent',
        classicStickyHeaderBorder: true,
        classicStickyHeaderShadow: true,
        classicPlayerBackdrop: 'translucent',
        playerShadow: true,
        classicBottomBackdrop: 'translucent',
        navMenuBorder: true,
        headerGlassOpacity: 18,
        headerGlassBlur: 16,
        headerGlassBorder: 26,
        headerGlassSheen: 100,
        headerGlassSaturation: 180,
        headerGlassFrost: 0,
        headerGlassNoise: 0,
        headerGlassBrightness: 100,
        headerGlassContrast: 100,
        headerGlassPill: true,
        bottomGlassOpacity: 18,
        bottomGlassBlur: 16,
        bottomGlassBorder: 26,
        bottomGlassSheen: 100,
        bottomGlassSaturation: 180,
        bottomGlassFrost: 0,
        bottomGlassNoise: 0,
        bottomGlassBrightness: 100,
        bottomGlassContrast: 100,
        playerGlassOpacity: 18,
        playerGlassBlur: 16,
        playerGlassBorder: 26,
        playerGlassSheen: 100,
        playerGlassSaturation: 180,
        playerGlassFrost: 0,
        playerGlassNoise: 0,
        playerGlassBrightness: 100,
        playerGlassContrast: 100,
        floatingMobileChrome: false,
        floatingMobileChromeShape: 'pill',
        floatingMobileChromeCompact: false,
        surfaceEffect: 'auto',
        surfaceEffectStrength: 100,
        chameleonMode: 'off',
        circadianEnabled: false,
        circadianDayTheme: 'matcha',
        circadianNightTheme: 'espresso',
        circadianDayStartHour: 7,
        circadianNightStartHour: 19,
      },
      androidTheme: null,
      androidThemeStyle: null,
      eqPreset: 'off',
      eqBands: [0, 0, 0, 0, 0],
      defaultPlaybackRate: 1,
      defaultVolumeBoostDb: 0,
      autoNormalizeEnabled: true,
      drcEnabled: false,
      customSearchLinks: [],
      searchLinksLayout: null,
      searchAllLibraries: false,
      narratorDiscoveryIncludeHardcover: false,
      dailyGoalMinutes: 30,
      annualBooksGoal: 0,
      homeLayout: null,
      uiLocale: 'auto',
      updatedAt: null,
    });

    // Validation bounds (1..300 for skip, 1..720 and required minutes for sleep timer, 0..2000 for pageTransitionMs)
    const invalidLow = await ctx.app.request('/api/preferences', {
      method: 'PATCH',
      headers: aliceHeaders,
      body: JSON.stringify({ rewindSec: 0 }),
    });
    expect(invalidLow.status).toBe(400);

    const invalidHigh = await ctx.app.request('/api/preferences', {
      method: 'PATCH',
      headers: aliceHeaders,
      body: JSON.stringify({ forwardSec: 301 }),
    });
    expect(invalidHigh.status).toBe(400);

    const invalidHeadsetPreset = await ctx.app.request('/api/preferences', {
      method: 'PATCH',
      headers: aliceHeaders,
      body: JSON.stringify({ headsetRewindTonePreset: 'not_a_preset' }),
    });
    expect(invalidHeadsetPreset.status).toBe(400);

    const updateHeadsetTone = await ctx.app.request('/api/preferences', {
      method: 'PATCH',
      headers: aliceHeaders,
      body: JSON.stringify({
        headsetRewindToneEnabled: true,
        headsetRewindTonePreset: 'wood_tap',
        headsetRewindToneLoudness: 65,
      }),
    });
    expect(updateHeadsetTone.status).toBe(200);
    const updatedHeadsetBody = (await updateHeadsetTone.json()) as {
      headsetRewindToneEnabled: boolean;
      headsetRewindTonePreset: string;
      headsetRewindToneLoudness: number | null;
    };
    expect(updatedHeadsetBody.headsetRewindToneEnabled).toBe(true);
    expect(updatedHeadsetBody.headsetRewindTonePreset).toBe('wood_tap');
    expect(updatedHeadsetBody.headsetRewindToneLoudness).toBe(65);

    const invalidShakeIntensity = await ctx.app.request('/api/preferences', {
      method: 'PATCH',
      headers: aliceHeaders,
      body: JSON.stringify({ shakeToResetIntensity: 'extreme' }),
    });
    expect(invalidShakeIntensity.status).toBe(400);

    const invalidShakeOutOfRange = await ctx.app.request('/api/preferences', {
      method: 'PATCH',
      headers: aliceHeaders,
      body: JSON.stringify({ shakeToResetIntensity: 101 }),
    });
    expect(invalidShakeOutOfRange.status).toBe(400);

    const invalidTransitionLow = await ctx.app.request('/api/preferences', {
      method: 'PATCH',
      headers: aliceHeaders,
      body: JSON.stringify({ pageTransitionMs: -1 }),
    });
    expect(invalidTransitionLow.status).toBe(400);

    const invalidTransitionHigh = await ctx.app.request('/api/preferences', {
      method: 'PATCH',
      headers: aliceHeaders,
      body: JSON.stringify({ pageTransitionMs: 2001 }),
    });
    expect(invalidTransitionHigh.status).toBe(400);

    // Partial update persists and merges subsequent partial updates
    const patch1 = await ctx.app.request('/api/preferences', {
      method: 'PATCH',
      headers: aliceHeaders,
      body: JSON.stringify({ useChapterTrack: false, rewindSec: 10, searchAllLibraries: true }),
    });
    expect(patch1.status).toBe(200);
    const p1Body = (await patch1.json()) as {
      useChapterTrack: boolean;
      rewindSec: number;
      forwardSec: number;
      searchAllLibraries: boolean;
      updatedAt: string | null;
    };
    expect(p1Body.useChapterTrack).toBe(false);
    expect(p1Body.searchAllLibraries).toBe(true);
    expect(p1Body.rewindSec).toBe(10);
    expect(p1Body.forwardSec).toBe(15);
    expect(p1Body.updatedAt).not.toBeNull();

    const patch2 = await ctx.app.request('/api/preferences', {
      method: 'PATCH',
      headers: aliceHeaders,
      body: JSON.stringify({
        forwardSec: 45,
        homeLayout: [
          { id: 'hero', visible: true },
          { id: 'recently_added', visible: true, allLibraries: true },
          { id: 'recently_released', visible: true, allLibraries: true },
          { id: 'upcoming_releases', visible: true, allLibraries: true },
          { id: 'series', visible: true, allLibraries: true },
        ],
      }),
    });
    expect(patch2.status).toBe(200);
    const p2Body = (await patch2.json()) as {
      useChapterTrack: boolean;
      rewindSec: number;
      forwardSec: number;
      homeLayout: Array<{ id: string; visible: boolean; allLibraries?: boolean }> | null;
    };
    expect(p2Body.useChapterTrack).toBe(false);
    expect(p2Body.rewindSec).toBe(10);
    expect(p2Body.forwardSec).toBe(45);
    expect(p2Body.homeLayout).toEqual([
      { id: 'hero', visible: true },
      { id: 'recently_added', visible: true, allLibraries: true },
      { id: 'recently_released', visible: true, allLibraries: true },
      { id: 'upcoming_releases', visible: true, allLibraries: true },
      { id: 'series', visible: true },
    ]);

    // GET reflects saved state for Alice, while Bob still gets defaults
    const aliceGet = (await (
      await ctx.app.request('/api/preferences', { headers: aliceHeaders })
    ).json()) as { useChapterTrack: boolean; rewindSec: number; forwardSec: number };
    expect(aliceGet.useChapterTrack).toBe(false);
    expect(aliceGet.rewindSec).toBe(10);
    expect(aliceGet.forwardSec).toBe(45);

    const bobGet = (await (
      await ctx.app.request('/api/preferences', { headers: bobHeaders })
    ).json()) as {
      useChapterTrack: boolean;
      showChapterSkipButtons: boolean;
      rewindSec: number;
      forwardSec: number;
      shakeToResetSleepTimer: boolean;
    };
    expect(bobGet.useChapterTrack).toBe(true);
    expect(bobGet.showChapterSkipButtons).toBe(false);
    expect(bobGet.rewindSec).toBe(15);
    expect(bobGet.forwardSec).toBe(15);
    expect(bobGet.shakeToResetSleepTimer).toBe(false);

    // Optional chapter skip buttons persistence + partial update preservation
    const showSkipRes = await ctx.app.request('/api/preferences', {
      method: 'PATCH',
      headers: aliceHeaders,
      body: JSON.stringify({ showChapterSkipButtons: true }),
    });
    expect(showSkipRes.status).toBe(200);
    expect(await showSkipRes.json()).toMatchObject({
      useChapterTrack: false,
      showChapterSkipButtons: true,
      rewindSec: 10,
      forwardSec: 45,
    });

    const showSkipGet = (await (
      await ctx.app.request('/api/preferences', { headers: aliceHeaders })
    ).json()) as { showChapterSkipButtons: boolean; useChapterTrack: boolean };
    expect(showSkipGet.showChapterSkipButtons).toBe(true);
    expect(showSkipGet.useChapterTrack).toBe(false);

    const hideSkipRes = await ctx.app.request('/api/preferences', {
      method: 'PATCH',
      headers: aliceHeaders,
      body: JSON.stringify({ showChapterSkipButtons: false }),
    });
    expect(hideSkipRes.status).toBe(200);
    expect(await hideSkipRes.json()).toMatchObject({
      useChapterTrack: false,
      showChapterSkipButtons: false,
    });

    const bobAfterSkipGet = (await (
      await ctx.app.request('/api/preferences', { headers: bobHeaders })
    ).json()) as { showChapterSkipButtons: boolean };
    expect(bobAfterSkipGet.showChapterSkipButtons).toBe(false);

    // Sleep timer & shake-to-reset persistence + numeric bounds
    const legacyStringShake = await ctx.app.request('/api/preferences', {
      method: 'PATCH',
      headers: aliceHeaders,
      body: JSON.stringify({ shakeToResetIntensity: 'light' }),
    });
    expect(legacyStringShake.status).toBe(400);

    const shakeEnableRes = await ctx.app.request('/api/preferences', {
      method: 'PATCH',
      headers: aliceHeaders,
      body: JSON.stringify({
        shakeToResetSleepTimer: true,
        shakeToResetIntensity: 20,
      }),
    });
    expect(shakeEnableRes.status).toBe(200);
    expect(await shakeEnableRes.json()).toMatchObject({
      shakeToResetSleepTimer: true,
      shakeToResetIntensity: 20,
    });

    const customShakeRes = await ctx.app.request('/api/preferences', {
      method: 'PATCH',
      headers: aliceHeaders,
      body: JSON.stringify({ shakeToResetIntensity: 67 }),
    });
    expect(customShakeRes.status).toBe(200);
    expect(await customShakeRes.json()).toMatchObject({
      shakeToResetSleepTimer: true,
      shakeToResetIntensity: 67,
    });

    // Page transition fade-in duration persistence
    const transitionSetRes = await ctx.app.request('/api/preferences', {
      method: 'PATCH',
      headers: aliceHeaders,
      body: JSON.stringify({ pageTransitionMs: 250 }),
    });
    expect(transitionSetRes.status).toBe(200);
    expect(await transitionSetRes.json()).toMatchObject({
      pageTransitionMs: 250,
    });

    const transitionGetRes = (await (
      await ctx.app.request('/api/preferences', { headers: aliceHeaders })
    ).json()) as { pageTransitionMs: number };
    expect(transitionGetRes.pageTransitionMs).toBe(250);

    const transitionResetRes = await ctx.app.request('/api/preferences', {
      method: 'PATCH',
      headers: aliceHeaders,
      body: JSON.stringify({ pageTransitionMs: 0 }),
    });
    expect(transitionResetRes.status).toBe(200);
    expect(await transitionResetRes.json()).toMatchObject({
      pageTransitionMs: 0,
    });

    // Tone configuration & shake window validation and persistence
    const invalidShakeWindow = await ctx.app.request('/api/preferences', {
      method: 'PATCH',
      headers: aliceHeaders,
      body: JSON.stringify({ shakeToResetWindowSec: 3 }),
    });
    expect(invalidShakeWindow.status).toBe(400);

    const invalidToneLoudness = await ctx.app.request('/api/preferences', {
      method: 'PATCH',
      headers: aliceHeaders,
      body: JSON.stringify({ sleepTimerResetToneLoudness: 101 }),
    });
    expect(invalidToneLoudness.status).toBe(400);

    const invalidWarningLead = await ctx.app.request('/api/preferences', {
      method: 'PATCH',
      headers: aliceHeaders,
      body: JSON.stringify({ sleepTimerWarningLeadSec: 4 }),
    });
    expect(invalidWarningLead.status).toBe(400);

    const invalidTonePreset = await ctx.app.request('/api/preferences', {
      method: 'PATCH',
      headers: aliceHeaders,
      body: JSON.stringify({ sleepTimerWarningTonePreset: 'airhorn' }),
    });
    expect(invalidTonePreset.status).toBe(400);

    const toneSetRes = await ctx.app.request('/api/preferences', {
      method: 'PATCH',
      headers: aliceHeaders,
      body: JSON.stringify({
        shakeToResetWindowSec: 60,
        sleepTimerResetToneEnabled: false,
        sleepTimerResetTonePreset: 'warm_bell',
        sleepTimerResetToneLoudness: 25,
        sleepTimerWarningToneEnabled: true,
        sleepTimerWarningLeadSec: 45,
        sleepTimerWarningTonePreset: 'gentle_pulse',
        sleepTimerWarningToneLoudness: 60,
      }),
    });
    expect(toneSetRes.status).toBe(200);
    expect(await toneSetRes.json()).toMatchObject({
      shakeToResetWindowSec: 60,
      sleepTimerResetToneEnabled: false,
      sleepTimerResetTonePreset: 'warm_bell',
      sleepTimerResetToneLoudness: 25,
      sleepTimerWarningToneEnabled: true,
      sleepTimerWarningLeadSec: 45,
      sleepTimerWarningTonePreset: 'gentle_pulse',
      sleepTimerWarningToneLoudness: 60,
    });

    // Explicit null clears per-tone loudness overrides back to default
    const clearOverrideRes = await ctx.app.request('/api/preferences', {
      method: 'PATCH',
      headers: aliceHeaders,
      body: JSON.stringify({
        sleepTimerResetToneLoudness: null,
        sleepTimerWarningToneLoudness: null,
      }),
    });
    expect(clearOverrideRes.status).toBe(200);
    expect(await clearOverrideRes.json()).toMatchObject({
      sleepTimerResetToneLoudness: null,
      sleepTimerWarningToneLoudness: null,
    });
  });

  it('streams user-scoped bookmarks_updated and preferences_updated SSE events without leaking across users', async () => {
    ctx = createTestContext();
    const alice = await registerUser(ctx.app, 'alice', 'password1234', 'Alice Web');
    const bob = await registerUser(ctx.app, 'bob', 'password1234', 'Bob Phone');

    await createMp3Fixture(join(ctx.audiobooksDir, 'StreamBook.mp3'), {
      durationSec: 2.0,
      title: 'Stream Book',
    });
    await ctx.app.request('/api/admin/scan', {
      method: 'POST',
      headers: { Authorization: `Bearer ${alice.body.accessToken}` },
    });

    const booksJson = (await (
      await ctx.app.request('/api/books', {
        headers: { Authorization: `Bearer ${alice.body.accessToken}` },
      })
    ).json()) as { items: Array<{ id: string }> };
    const bookId = booksJson.items[0]!.id;

    const abortCtrl = new AbortController();
    const sseRes = await ctx.app.request('/api/events', {
      headers: { Cookie: alice.cookieHeader },
      signal: abortCtrl.signal,
    });
    expect(sseRes.status).toBe(200);
    const reader = sseRes.body!.getReader();

    try {
      const connectedChunk = await readSseChunk(reader);
      expect(connectedChunk).toContain('event: connected');

      // Bob mutates preferences and bookmarks -> must NOT leak to Alice's SSE stream
      await ctx.app.request('/api/preferences', {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${bob.body.accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ rewindSec: 5 }),
      });
      await ctx.app.request(`/api/books/${bookId}/bookmarks`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${bob.body.accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ timeSec: 1, title: 'Bob secret' }),
      });

      // Alice mutates preferences and bookmarks -> MUST arrive on Alice's SSE stream
      await ctx.app.request('/api/preferences', {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${alice.body.accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          useChapterTrack: true,
          showChapterSkipButtons: true,
          forwardSec: 60,
          shakeToResetSleepTimer: true,
          shakeToResetIntensity: 80,
          pageTransitionMs: 300,
          customSearchLinks: [
            {
              id: 'cat',
              label: 'Library Catalog',
              urlTemplate: 'https://catalog.example.org/?q={author}{title}',
            },
            {
              id: 'search',
              label: 'Author Search',
              urlTemplate: 'https://search.example.org/?s={author}',
            },
            { id: 'bad', label: 'Bad Link', urlTemplate: 'javascript:alert({title})' },
            { id: 'legacy-query', label: 'Legacy', urlTemplate: 'https://example.org/?q={query}' },
            { id: 'no-placeholder', label: 'Static', urlTemplate: 'https://example.org/search' },
          ],
          searchLinksLayout: [
            { id: 'custom:cat', enabled: true },
            { id: 'audible', enabled: true },
            { id: 'goodreads', enabled: false },
            { id: 'unknown-preset', enabled: true },
          ],
        }),
      });
      await ctx.app.request(`/api/books/${bookId}/bookmarks`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${alice.body.accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ timeSec: 0.5, title: 'Alice note' }),
      });

      const collected = await collectSseEventsUntil(
        reader,
        (evs) =>
          evs.some((e) => e.event === 'preferences_updated') &&
          evs.some((e) => e.event === 'bookmarks_updated')
      );

      const prefEvents = collected.filter((e) => e.event === 'preferences_updated');
      expect(prefEvents).toHaveLength(1);
      expect(
        (
          prefEvents[0]!.data as {
            preferences: {
              useChapterTrack: boolean;
              showChapterSkipButtons: boolean;
              forwardSec: number;
              shakeToResetSleepTimer: boolean;
              shakeToResetIntensity: number;
              pageTransitionMs: number;
              customSearchLinks: Array<{ id: string; label: string; urlTemplate: string }>;
              searchLinksLayout: Array<{ id: string; enabled: boolean }> | null;
            };
          }
        ).preferences
      ).toMatchObject({
        useChapterTrack: true,
        showChapterSkipButtons: true,
        forwardSec: 60,
        shakeToResetSleepTimer: true,
        shakeToResetIntensity: 80,
        pageTransitionMs: 300,
        customSearchLinks: [
          {
            id: 'cat',
            label: 'Library Catalog',
            urlTemplate: 'https://catalog.example.org/?q={author}{title}',
          },
          {
            id: 'search',
            label: 'Author Search',
            urlTemplate: 'https://search.example.org/?s={author}',
          },
        ],
        searchLinksLayout: [
          { id: 'custom:cat', enabled: true },
          { id: 'audible', enabled: true },
          { id: 'goodreads', enabled: false },
        ],
      });

      const bmEvents = collected.filter((e) => e.event === 'bookmarks_updated');
      expect(bmEvents).toHaveLength(1);
      expect((bmEvents[0]!.data as { bookId: string }).bookId).toBe(bookId);
    } finally {
      abortCtrl.abort();
      reader.releaseLock();
    }
  });

  it('persists, normalizes, prunes, and resets searchLinksLayout', async () => {
    ctx = createTestContext();
    const alice = await registerUser(ctx.app, 'alicelinks', 'password1234', 'Browser');
    const headers = {
      Authorization: `Bearer ${alice.body.accessToken}`,
      'Content-Type': 'application/json',
    };

    // Save custom links and interleaved layout with duplicates and invalid entries
    const saveRes = await ctx.app.request('/api/preferences', {
      method: 'PATCH',
      headers,
      body: JSON.stringify({
        customSearchLinks: [
          { id: 'cat', label: 'Catalog', urlTemplate: 'https://cat.example.org/?q={title}' },
          { id: 'lib', label: 'Library', urlTemplate: 'https://lib.example.org/?q={title}' },
        ],
        searchLinksLayout: [
          { id: 'custom:cat', enabled: true },
          { id: 'audible', enabled: true },
          { id: 'goodreads', enabled: false },
          { id: 'custom:missing', enabled: true },
          { id: 'invalid-site', enabled: true },
          { id: 'audible', enabled: false },
          { id: 'custom:lib', enabled: false },
        ],
      }),
    });
    expect(saveRes.status).toBe(200);
    const saved = (await saveRes.json()) as {
      searchLinksLayout: Array<{ id: string; enabled: boolean }> | null;
    };
    expect(saved.searchLinksLayout).toEqual([
      { id: 'custom:cat', enabled: true },
      { id: 'audible', enabled: true },
      { id: 'goodreads', enabled: false },
      { id: 'custom:lib', enabled: false },
    ]);

    // Removing a custom link prunes its entry from searchLinksLayout
    const pruneRes = await ctx.app.request('/api/preferences', {
      method: 'PATCH',
      headers,
      body: JSON.stringify({
        customSearchLinks: [
          { id: 'lib', label: 'Library', urlTemplate: 'https://lib.example.org/?q={title}' },
        ],
      }),
    });
    expect(pruneRes.status).toBe(200);
    const pruned = (await pruneRes.json()) as {
      searchLinksLayout: Array<{ id: string; enabled: boolean }> | null;
    };
    expect(pruned.searchLinksLayout).toEqual([
      { id: 'audible', enabled: true },
      { id: 'goodreads', enabled: false },
      { id: 'custom:lib', enabled: false },
    ]);

    // Explicit null resets layout to defaults
    const resetRes = await ctx.app.request('/api/preferences', {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ searchLinksLayout: null }),
    });
    expect(resetRes.status).toBe(200);
    const reset = (await resetRes.json()) as {
      searchLinksLayout: Array<{ id: string; enabled: boolean }> | null;
    };
    expect(reset.searchLinksLayout).toBeNull();
  });

  it('persists and validates global themeStyle and per-custom-theme style overrides', async () => {
    ctx = createTestContext();
    const alice = await registerUser(ctx.app, 'alicestyle', 'password1234', 'Browser');
    const aliceHeaders = {
      Authorization: `Bearer ${alice.body.accessToken}`,
      'Content-Type': 'application/json',
    };
    const initial = (await (
      await ctx.app.request('/api/preferences', { headers: aliceHeaders })
    ).json()) as { themeStyle: Record<string, unknown> };
    expect(initial.themeStyle).toEqual({
      borders: 'subtle',
      borderStrength: 50,
      borderOverrides: {},
      shadows: 'subtle',
      shadowStrength: 45,
      shadowTint: 'default',
      shadowOverrides: {},
      radius: 'default',
      ambientGlow: 100,
      pageAmbientBackdrop: true,
      pageAmbientIntensity: 100,
      pageAmbientSize: 100,
      pageAmbientPosition: 0,
      chromeStyle: 'glass',
      headerChromeStyle: 'glass',
      playerChromeStyle: 'glass',
      bottomChromeStyle: 'glass',
      classicTopHeaderBackdrop: 'translucent',
      classicTopHeaderBorder: true,
      classicStickyHeaderBackdrop: 'translucent',
      classicStickyHeaderBorder: true,
      classicStickyHeaderShadow: true,
      classicPlayerBackdrop: 'translucent',
      playerShadow: true,
      classicBottomBackdrop: 'translucent',
      navMenuBorder: true,
      headerGlassOpacity: 18,
      headerGlassBlur: 16,
      headerGlassBorder: 26,
      headerGlassSheen: 100,
      headerGlassSaturation: 180,
      headerGlassFrost: 0,
      headerGlassNoise: 0,
      headerGlassBrightness: 100,
      headerGlassContrast: 100,
      headerGlassPill: true,
      bottomGlassOpacity: 18,
      bottomGlassBlur: 16,
      bottomGlassBorder: 26,
      bottomGlassSheen: 100,
      bottomGlassSaturation: 180,
      bottomGlassFrost: 0,
      bottomGlassNoise: 0,
      bottomGlassBrightness: 100,
      bottomGlassContrast: 100,
      playerGlassOpacity: 18,
      playerGlassBlur: 16,
      playerGlassBorder: 26,
      playerGlassSheen: 100,
      playerGlassSaturation: 180,
      playerGlassFrost: 0,
      playerGlassNoise: 0,
      playerGlassBrightness: 100,
      playerGlassContrast: 100,
      floatingMobileChrome: false,
      floatingMobileChromeShape: 'pill',
      floatingMobileChromeCompact: false,
      surfaceEffect: 'auto',
      surfaceEffectStrength: 100,
      chameleonMode: 'off',
      circadianEnabled: false,
      circadianDayTheme: 'matcha',
      circadianNightTheme: 'espresso',
      circadianDayStartHour: 7,
      circadianNightStartHour: 19,
    });

    const invalidBorders = await ctx.app.request('/api/preferences', {
      method: 'PATCH',
      headers: aliceHeaders,
      body: JSON.stringify({ themeStyle: { borders: 'invisible' } }),
    });
    expect(invalidBorders.status).toBe(400);

    const invalidShadowStrength = await ctx.app.request('/api/preferences', {
      method: 'PATCH',
      headers: aliceHeaders,
      body: JSON.stringify({ themeStyle: { shadowStrength: 250 } }),
    });
    expect(invalidShadowStrength.status).toBe(400);

    const invalidOverrideShadows = await ctx.app.request('/api/preferences', {
      method: 'PATCH',
      headers: aliceHeaders,
      body: JSON.stringify({ themeStyle: { shadowOverrides: { cards: { shadows: 'huge' } } } }),
    });
    expect(invalidOverrideShadows.status).toBe(400);

    const invalidOverrideStrength = await ctx.app.request('/api/preferences', {
      method: 'PATCH',
      headers: aliceHeaders,
      body: JSON.stringify({
        themeStyle: { shadowOverrides: { modals: { shadowStrength: 250 } } },
      }),
    });
    expect(invalidOverrideStrength.status).toBe(400);

    const invalidBorderOverride = await ctx.app.request('/api/preferences', {
      method: 'PATCH',
      headers: aliceHeaders,
      body: JSON.stringify({ themeStyle: { borderOverrides: { cards: 'thick' } } }),
    });
    expect(invalidBorderOverride.status).toBe(400);

    const patchRes = await ctx.app.request('/api/preferences', {
      method: 'PATCH',
      headers: aliceHeaders,
      body: JSON.stringify({
        themeStyle: {
          borders: 'minimal',
          borderStrength: 45,
          borderOverrides: {
            cards: 'none',
            headers: 'subtle',
            sidebar: 'default',
          },
          shadows: 'dramatic',
          shadowStrength: 165,
          shadowTint: 'accent',
          shadowOverrides: {
            cards: { shadows: 'none', shadowStrength: 0, shadowTint: '#112233' },
            covers: { shadows: 'dramatic', shadowStrength: 165, shadowTint: 'accent' },
          },
          radius: 'rounded',
          ambientGlow: 75,
          pageAmbientBackdrop: false,
          pageAmbientIntensity: 140,
          pageAmbientSize: 125,
          pageAmbientPosition: -35,
          chromeStyle: 'classic',
          classicBottomBackdrop: 'hidden',
          headerGlassOpacity: 24,
          headerGlassBlur: 20,
          headerGlassBorder: 30,
          headerGlassSheen: 120,
          headerGlassSaturation: 200,
          headerGlassPill: false,
          bottomGlassOpacity: 30,
          bottomGlassBlur: 26,
          bottomGlassBorder: 40,
          bottomGlassSheen: 115,
          bottomGlassSaturation: 210,
          playerGlassOpacity: 64,
          playerGlassBlur: 18,
          playerGlassBorder: 24,
          playerGlassSheen: 85,
          playerGlassSaturation: 160,
          floatingMobileChrome: true,
          floatingMobileChromeShape: 'squircle',
          floatingMobileChromeCompact: true,
          surfaceEffect: 'scanlines',
          surfaceEffectStrength: 120,
        },
        customThemes: [
          {
            id: 'flat-dark',
            name: 'Flat Dark',
            mode: 'dark',
            bg: '#000000',
            surface: '#111111',
            border: '#222222',
            text: '#fafafa',
            muted: '#a1a1aa',
            accent: '#22d3ee',
            style: {
              borders: 'none',
              borderStrength: 0,
              shadows: 'none',
              shadowStrength: 0,
              surfaceEffect: 'neon-glow',
              surfaceEffectStrength: 85,
            },
          },
        ],
      }),
    });
    expect(patchRes.status).toBe(200);
    const updated = (await patchRes.json()) as {
      themeStyle: Record<string, unknown>;
      customThemes: Array<{ id: string; style?: Record<string, unknown> }>;
    };
    expect(updated.themeStyle).toEqual({
      borders: 'minimal',
      borderStrength: 45,
      borderOverrides: {
        headers: 'subtle',
        sidebar: 'default',
      },
      shadows: 'dramatic',
      shadowStrength: 165,
      shadowTint: 'accent',
      shadowOverrides: {
        cards: { shadows: 'none', shadowStrength: 0, shadowTint: '#112233' },
      },
      radius: 'rounded',
      ambientGlow: 75,
      pageAmbientBackdrop: false,
      pageAmbientIntensity: 140,
      pageAmbientSize: 125,
      pageAmbientPosition: -35,
      chromeStyle: 'classic',
      headerChromeStyle: 'glass',
      playerChromeStyle: 'glass',
      bottomChromeStyle: 'glass',
      classicTopHeaderBackdrop: 'translucent',
      classicTopHeaderBorder: true,
      classicStickyHeaderBackdrop: 'translucent',
      classicStickyHeaderBorder: true,
      classicStickyHeaderShadow: true,
      classicPlayerBackdrop: 'translucent',
      playerShadow: true,
      classicBottomBackdrop: 'hidden',
      navMenuBorder: true,
      headerGlassOpacity: 24,
      headerGlassBlur: 20,
      headerGlassBorder: 30,
      headerGlassSheen: 120,
      headerGlassSaturation: 200,
      headerGlassFrost: 0,
      headerGlassNoise: 0,
      headerGlassBrightness: 100,
      headerGlassContrast: 100,
      headerGlassPill: false,
      bottomGlassOpacity: 30,
      bottomGlassBlur: 26,
      bottomGlassBorder: 40,
      bottomGlassSheen: 115,
      bottomGlassSaturation: 210,
      bottomGlassFrost: 0,
      bottomGlassNoise: 0,
      bottomGlassBrightness: 100,
      bottomGlassContrast: 100,
      playerGlassOpacity: 64,
      playerGlassBlur: 18,
      playerGlassBorder: 24,
      playerGlassSheen: 85,
      playerGlassSaturation: 160,
      playerGlassFrost: 0,
      playerGlassNoise: 0,
      playerGlassBrightness: 100,
      playerGlassContrast: 100,
      floatingMobileChrome: true,
      floatingMobileChromeShape: 'squircle',
      floatingMobileChromeCompact: true,
      surfaceEffect: 'scanlines',
      surfaceEffectStrength: 120,
      chameleonMode: 'off',
      circadianEnabled: false,
      circadianDayTheme: 'matcha',
      circadianNightTheme: 'espresso',
      circadianDayStartHour: 7,
      circadianNightStartHour: 19,
    });
    expect(updated.customThemes[0]?.style).toEqual({
      borders: 'none',
      borderStrength: 0,
      shadows: 'none',
      shadowStrength: 0,
      surfaceEffect: 'neon-glow',
      surfaceEffectStrength: 85,
    });

    // Partial themeStyle patch preserves other fields
    const partialRes = await ctx.app.request('/api/preferences', {
      method: 'PATCH',
      headers: aliceHeaders,
      body: JSON.stringify({ themeStyle: { radius: 'sharp', floatingMobileChromeShape: 'pill' } }),
    });
    expect(partialRes.status).toBe(200);
    expect(await partialRes.json()).toMatchObject({
      themeStyle: {
        borders: 'minimal',
        borderStrength: 45,
        shadows: 'dramatic',
        shadowStrength: 165,
        shadowTint: 'accent',
        radius: 'sharp',
        ambientGlow: 75,
        pageAmbientBackdrop: false,
        pageAmbientIntensity: 140,
        pageAmbientSize: 125,
        pageAmbientPosition: -35,
        chromeStyle: 'classic',
        headerGlassOpacity: 24,
        headerGlassBlur: 20,
        headerGlassBorder: 30,
        headerGlassSheen: 120,
        headerGlassSaturation: 200,
        headerGlassPill: false,
        floatingMobileChrome: true,
        floatingMobileChromeShape: 'pill',
        floatingMobileChromeCompact: true,
        surfaceEffect: 'scanlines',
        surfaceEffectStrength: 120,
      },
    });

    // Partial borders/shadows preset patches derive matching strengths
    const standardBordersRes = await ctx.app.request('/api/preferences', {
      method: 'PATCH',
      headers: aliceHeaders,
      body: JSON.stringify({ themeStyle: { borders: 'default' } }),
    });
    expect(standardBordersRes.status).toBe(200);
    expect(await standardBordersRes.json()).toMatchObject({
      themeStyle: {
        borders: 'default',
        borderStrength: 100,
        shadows: 'dramatic',
        shadowStrength: 165,
      },
    });

    const standardShadowsRes = await ctx.app.request('/api/preferences', {
      method: 'PATCH',
      headers: aliceHeaders,
      body: JSON.stringify({ themeStyle: { shadows: 'default' } }),
    });
    expect(standardShadowsRes.status).toBe(200);
    expect(await standardShadowsRes.json()).toMatchObject({
      themeStyle: {
        borders: 'default',
        borderStrength: 100,
        shadows: 'default',
        shadowStrength: 100,
        shadowOverrides: {
          cards: { shadows: 'none', shadowStrength: 0, shadowTint: '#112233' },
        },
      },
    });

    // Clearing shadowOverrides removes all per-component overrides
    const clearOverridesRes = await ctx.app.request('/api/preferences', {
      method: 'PATCH',
      headers: aliceHeaders,
      body: JSON.stringify({ themeStyle: { shadowOverrides: {}, borderOverrides: {} } }),
    });
    expect(clearOverridesRes.status).toBe(200);
    expect(await clearOverridesRes.json()).toMatchObject({
      themeStyle: {
        borders: 'default',
        borderStrength: 100,
        borderOverrides: {},
        shadows: 'default',
        shadowStrength: 100,
        shadowOverrides: {},
      },
    });
  });

  it('migration 0052 migrates legacy custom_theme and string shake_to_reset_intensity rows', () => {
    const sqlite = new Database(':memory:');
    try {
      sqlite.exec(`
        CREATE TABLE user_preferences (
          user_id TEXT PRIMARY KEY,
          shake_to_reset_intensity TEXT NOT NULL DEFAULT 'medium',
          custom_theme TEXT,
          custom_themes TEXT NOT NULL DEFAULT '[]'
        );
      `);
      const palette = JSON.stringify({
        mode: 'dark',
        bg: '#101010',
        surface: '#1a1a1a',
        border: '#2a2a2a',
        text: '#f5f5f5',
        muted: '#a0a0a0',
        accent: '#f59e0b',
      });
      const existingList = JSON.stringify([
        {
          id: 'saved-1',
          name: 'Saved 1',
          mode: 'light',
          bg: '#ffffff',
          surface: '#f5f5f5',
          border: '#e5e5e5',
          text: '#111111',
          muted: '#666666',
          accent: '#2563eb',
        },
      ]);
      sqlite
        .prepare(
          'INSERT INTO user_preferences (user_id, shake_to_reset_intensity, custom_theme, custom_themes) VALUES (?, ?, ?, ?)'
        )
        .run('u1', 'light', palette, '[]');
      sqlite
        .prepare(
          'INSERT INTO user_preferences (user_id, shake_to_reset_intensity, custom_theme, custom_themes) VALUES (?, ?, ?, ?)'
        )
        .run('u2', 'strong', palette, existingList);
      sqlite
        .prepare(
          'INSERT INTO user_preferences (user_id, shake_to_reset_intensity, custom_theme, custom_themes) VALUES (?, ?, ?, ?)'
        )
        .run('u3', '73', null, '[]');
      sqlite
        .prepare(
          'INSERT INTO user_preferences (user_id, shake_to_reset_intensity, custom_theme, custom_themes) VALUES (?, ?, ?, ?)'
        )
        .run('u4', 'invalid', null, '[]');

      const migrationSql = readFileSync(
        resolve(import.meta.dir, '../drizzle/0052_contract_legacy_preferences.sql'),
        'utf8'
      );
      for (const stmt of migrationSql.split('--> statement-breakpoint')) {
        const trimmed = stmt.trim();
        if (trimmed) sqlite.exec(trimmed);
      }

      const columns = sqlite.prepare('PRAGMA table_info(user_preferences)').all() as Array<{
        name: string;
        type: string;
      }>;
      expect(columns.some((c) => c.name === 'custom_theme')).toBe(false);
      expect(columns.find((c) => c.name === 'shake_to_reset_intensity')?.type.toLowerCase()).toBe(
        'integer'
      );

      const rows = sqlite
        .prepare(
          'SELECT user_id, shake_to_reset_intensity, custom_themes FROM user_preferences ORDER BY user_id'
        )
        .all() as Array<{
        user_id: string;
        shake_to_reset_intensity: number;
        custom_themes: string;
      }>;
      expect(rows[0]!.shake_to_reset_intensity).toBe(20);
      expect(JSON.parse(rows[0]!.custom_themes)).toEqual([
        { id: 'default', name: 'Custom', ...JSON.parse(palette) },
      ]);
      expect(rows[1]!.shake_to_reset_intensity).toBe(80);
      expect(JSON.parse(rows[1]!.custom_themes)).toEqual(JSON.parse(existingList));
      expect(rows[2]!.shake_to_reset_intensity).toBe(73);
      expect(rows[3]!.shake_to_reset_intensity).toBe(50);
    } finally {
      sqlite.close();
    }
  });

  it('persists, deduplicates, and preserves account-wide favoriteThemes via /api/preferences', async () => {
    ctx = createTestContext();
    const alice = await registerUser(ctx.app, 'alicefavs', 'password1234', 'Browser');
    const aliceHeaders = {
      Authorization: `Bearer ${alice.body.accessToken}`,
      'Content-Type': 'application/json',
    };

    const initialRes = await ctx.app.request('/api/preferences', {
      headers: aliceHeaders,
    });
    expect(initialRes.status).toBe(200);
    const initial = (await initialRes.json()) as { favoriteThemes: string[] };
    expect(initial.favoriteThemes).toEqual([]);

    const patchRes = await ctx.app.request('/api/preferences', {
      method: 'PATCH',
      headers: aliceHeaders,
      body: JSON.stringify({
        favoriteThemes: ['oled-black', 'nord', 'oled-black', 'custom:my-theme'],
      }),
    });
    expect(patchRes.status).toBe(200);
    const updated = (await patchRes.json()) as { favoriteThemes: string[] };
    expect(updated.favoriteThemes).toEqual(['oled-black', 'nord', 'custom:my-theme']);

    // Unrelated patch preserves favoriteThemes
    const otherPatchRes = await ctx.app.request('/api/preferences', {
      method: 'PATCH',
      headers: aliceHeaders,
      body: JSON.stringify({ rewindSec: 20 }),
    });
    expect(otherPatchRes.status).toBe(200);
    const preserved = (await otherPatchRes.json()) as {
      favoriteThemes: string[];
      rewindSec: number;
    };
    expect(preserved.rewindSec).toBe(20);
    expect(preserved.favoriteThemes).toEqual(['oled-black', 'nord', 'custom:my-theme']);

    // Rejects invalid theme IDs
    const invalidRes = await ctx.app.request('/api/preferences', {
      method: 'PATCH',
      headers: aliceHeaders,
      body: JSON.stringify({ favoriteThemes: ['not-a-valid-theme-id'] }),
    });
    expect(invalidRes.status).toBe(400);
  });

  it('preserves and normalizes legacy customThemes styles with solid chrome and null overrides on read and write', async () => {
    ctx = createTestContext();
    const bob = await registerUser(ctx.app, 'boblegacytheme', 'password1234', 'Browser');
    const bobHeaders = {
      Authorization: `Bearer ${bob.body.accessToken}`,
      'Content-Type': 'application/json',
    };

    const legacyCustomTheme = {
      id: 'legacy-solid',
      name: 'Legacy Solid',
      mode: 'dark',
      bg: '#111111',
      surface: '#222222',
      border: '#333333',
      text: '#f5f5f5',
      muted: '#a3a3a3',
      accent: '#f59e0b',
      style: {
        headerChromeStyle: 'solid',
        playerChromeStyle: 'solid',
        bottomChromeStyle: 'solid',
        borderOverrides: null,
        shadowOverrides: null,
      },
    };

    // PATCH with legacy customThemes[].style must succeed (not 400) and canonicalize 'solid' -> 'classic'
    const patchRes = await ctx.app.request('/api/preferences', {
      method: 'PATCH',
      headers: bobHeaders,
      body: JSON.stringify({ customThemes: [legacyCustomTheme] }),
    });
    expect(patchRes.status).toBe(200);
    const patched = (await patchRes.json()) as {
      customThemes: Array<{
        id: string;
        style?: {
          headerChromeStyle?: string;
          classicTopHeaderBackdrop?: string;
          playerChromeStyle?: string;
          classicPlayerBackdrop?: string;
          bottomChromeStyle?: string;
          classicBottomBackdrop?: string;
        };
      }>;
    };
    expect(patched.customThemes).toHaveLength(1);
    expect(patched.customThemes[0]!.id).toBe('legacy-solid');
    expect(patched.customThemes[0]!.style?.headerChromeStyle).toBe('classic');
    expect(patched.customThemes[0]!.style?.classicTopHeaderBackdrop).toBe('solid');
    expect(patched.customThemes[0]!.style?.playerChromeStyle).toBe('classic');
    expect(patched.customThemes[0]!.style?.classicPlayerBackdrop).toBe('solid');
    expect(patched.customThemes[0]!.style?.bottomChromeStyle).toBe('classic');
    expect(patched.customThemes[0]!.style?.classicBottomBackdrop).toBe('solid');

    // Simulate pre-existing legacy DB row written before schema tightening: GET must not drop it
    ctx.deps.sqlite
      .query('UPDATE user_preferences SET custom_themes = ? WHERE user_id = ?')
      .run(JSON.stringify([legacyCustomTheme]), bob.body.user.id);

    const getRes = await ctx.app.request('/api/preferences', { headers: bobHeaders });
    expect(getRes.status).toBe(200);
    const loaded = (await getRes.json()) as {
      customThemes: Array<{ id: string; style?: { headerChromeStyle?: string } }>;
    };
    expect(loaded.customThemes).toHaveLength(1);
    expect(loaded.customThemes[0]!.id).toBe('legacy-solid');
    expect(loaded.customThemes[0]!.style?.headerChromeStyle).toBe('classic');
  });
});
