import { describe, expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { booksApi } from '../src/lib/api/books';
import type { browseApi } from '../src/lib/api/browse';
import type { librariesApi } from '../src/lib/api/libraries';
import type { playerApi } from '../src/lib/api/player';
import type {
  AuthorDetail,
  AuthorSummary,
  AuthResponse,
  BookDetail,
  BookHardcoverStatusResponse,
  BookLoudness,
  Bookmark,
  BookSummary,
  BookVersion,
  Chapter,
  DownloadCheckItem,
  DownloadCheckResponse,
  EqPreset,
  LibrarySummary,
  PlaybackPositionHistoryEntry,
  PlaybackPositionHistoryReason,
  PlayerPreferences,
  Progress,
  SeriesDetail,
  SeriesSummary,
  SingleTonePreset,
  TonePreset,
  Track,
  User,
} from '../src/types/api';

const GOLDEN_FIXTURE_PATH = resolve(
  import.meta.dir,
  '../../server/tests/fixtures/contract-golden.json'
);

type BooksPageApiResponse = Awaited<ReturnType<typeof booksApi.listBooks>>;
type UpsertProgressApiResponse = Awaited<ReturnType<typeof playerApi.putProgress>>;
type ProgressListApiResponse = Awaited<ReturnType<typeof playerApi.getProgressDelta>>;
type BookmarkApiResponse = Awaited<ReturnType<typeof playerApi.createBookmark>>;
type BookmarksListApiResponse = Awaited<ReturnType<typeof playerApi.listBookmarks>>;
type CreatePlaybackHistoryApiResponse = Awaited<ReturnType<typeof playerApi.recordPlaybackHistory>>;
type PlaybackHistoryListApiResponse = Awaited<ReturnType<typeof playerApi.listPlaybackHistory>>;
type LibrariesApiResponse = Awaited<ReturnType<typeof librariesApi.listLibraries>>;
type SeriesListApiResponse = Awaited<ReturnType<typeof browseApi.listSeries>>;
type AuthorsListApiResponse = Awaited<ReturnType<typeof browseApi.listAuthors>>;
type NextInSeriesApiResponse = Awaited<ReturnType<typeof playerApi.getNextInSeries>>;

interface GoldenContractFixture {
  authTokensResponse: AuthResponse;
  booksPageResponse: BooksPageApiResponse;
  bookDetail: BookDetail;
  bookVersionsResponse: { versions: BookVersion[] };
  upsertProgressResponse: UpsertProgressApiResponse;
  progressListResponse: ProgressListApiResponse;
  bookmarkResponse: BookmarkApiResponse;
  bookmarksListResponse: BookmarksListApiResponse;
  createPlaybackHistoryResponse: CreatePlaybackHistoryApiResponse;
  playbackHistoryListResponse: PlaybackHistoryListApiResponse;
  playbackActivityEventResponse: { recorded: boolean };
  playerPreferences: PlayerPreferences;
  librariesResponse: LibrariesApiResponse;
  seriesListResponse: SeriesListApiResponse;
  seriesDetail: SeriesDetail;
  authorsListResponse: AuthorsListApiResponse;
  authorDetail: AuthorDetail;
  nextInSeriesResponse: NextInSeriesApiResponse;
  downloadCheckResponse: DownloadCheckResponse;
}

const EXPECTED_TOP_LEVEL_KEYS = [
  'authTokensResponse',
  'booksPageResponse',
  'bookDetail',
  'bookVersionsResponse',
  'upsertProgressResponse',
  'progressListResponse',
  'bookmarkResponse',
  'bookmarksListResponse',
  'createPlaybackHistoryResponse',
  'playbackHistoryListResponse',
  'playbackActivityEventResponse',
  'playerPreferences',
  'librariesResponse',
  'seriesListResponse',
  'seriesDetail',
  'authorsListResponse',
  'authorDetail',
  'nextInSeriesResponse',
  'downloadCheckResponse',
] as const satisfies ReadonlyArray<keyof GoldenContractFixture>;

const EQ_PRESETS = new Set<EqPreset>([
  'off',
  'vocal_clarity',
  'reduce_bass',
  'treble_boost',
  'warm',
  'custom',
]);

const TONE_PRESETS = new Set<TonePreset>([
  'soft_chime',
  'warm_bell',
  'gentle_pulse',
  'crystal_harp',
  'wood_marimba',
  'music_box',
  'deep_gong',
  'soft_triple',
]);

const SINGLE_TONE_PRESETS = new Set<SingleTonePreset>([
  'soft_ping',
  'warm_bell',
  'wood_tap',
  'crisp_blip',
  'gentle_pulse',
  'crystal_tick',
  'music_box',
  'deep_bowl',
]);

const HISTORY_REASONS = new Set<PlaybackPositionHistoryReason>([
  'seek',
  'chapter',
  'skip',
  'pause',
  'pause_noisy',
  'pause_audio_focus',
  'pause_media_button',
  'pause_sleep_timer',
  'pause_remote',
  'pause_keyboard',
  'resume',
  'resume_media_button',
  'resume_audio_focus',
  'resume_remote',
  'resume_keyboard',
  'sleep_timer_shake_reset',
  'sleep_timer_warning',
  'history_jump',
  'remote_sync',
]);

const PER_BOOK_AUDIO_OVERRIDE_KEYS = [
  'playbackRate',
  'volumeBoostDb',
  'autoNormalizeEnabled',
  'drcEnabled',
  'eqPreset',
  'eqBands',
] as const satisfies ReadonlyArray<keyof Progress>;

const REQUIRED_PROGRESS_KEYS = [
  'bookId',
  'trackId',
  'positionSec',
  'overallPositionSec',
  'isFinished',
  'finishedAt',
  'playbackRate',
  'volumeBoostDb',
  'autoNormalizeEnabled',
  'drcEnabled',
  'eqPreset',
  'eqBands',
  'clientUpdatedAt',
  'serverUpdatedAt',
] as const satisfies ReadonlyArray<keyof Progress>;

const REQUIRED_BOOK_SUMMARY_KEYS = [
  'id',
  'libraryId',
  'title',
  'subtitle',
  'author',
  'narrator',
  'series',
  'seriesIndex',
  'authors',
  'narrators',
  'seriesList',
  'publisher',
  'description',
  'publishedYear',
  'publishedDate',
  'genres',
  'tags',
  'language',
  'asin',
  'isbn',
  'explicit',
  'abridged',
  'durationSec',
  'sizeBytes',
  'isSingleFile',
  'isOrganized',
  'fileMetadataSynced',
  'fileMetadataDiffCount',
  'hasCover',
  'coverUrl',
  'isMatched',
  'matchedSource',
  'matchedMethod',
  'matchedAt',
  'missingAt',
  'loudness',
  'createdAt',
  'updatedAt',
  'progress',
] as const satisfies ReadonlyArray<keyof BookSummary>;

const REQUIRED_BOOK_DETAIL_EXTRA_KEYS = [
  'folderId',
  'folderFullPath',
  'relativePath',
  'fullPath',
  'pathKind',
  'activeVersionId',
  'versions',
  'tracks',
  'chapters',
  'bookmarks',
] as const satisfies ReadonlyArray<keyof BookDetail>;

const REQUIRED_BOOK_VERSION_KEYS = [
  'id',
  'bookId',
  'label',
  'format',
  'codec',
  'bitrate',
  'mono',
  'isPrimary',
  'storageSubdir',
  'trackCount',
  'totalSizeBytes',
  'durationSec',
  'sourceVersionId',
  'createdFrom',
  'trashedAt',
  'trashedRecycleDir',
  'trashedByUserId',
  'createdAt',
  'updatedAt',
] as const satisfies ReadonlyArray<keyof BookVersion>;

const REQUIRED_PLAYER_PREFS_KEYS = [
  'useChapterTrack',
  'showChapterSkipButtons',
  'rewindSec',
  'forwardSec',
  'longRewindSec',
  'longForwardSec',
  'smartRewindEnabled',
  'smartRewindMaxSec',
  'autoPlayNextInSeries',
  'autoPlayNextIncludeDecimals',
  'shakeToResetSleepTimer',
  'shakeToResetIntensity',
  'shakeToResetWindowSec',
  'sleepTimerResetToneEnabled',
  'sleepTimerResetTonePreset',
  'sleepTimerResetToneLoudness',
  'sleepTimerResetToneDuckPercent',
  'sleepTimerWarningToneEnabled',
  'sleepTimerWarningLeadSec',
  'sleepTimerWarningTonePreset',
  'sleepTimerWarningToneLoudness',
  'sleepTimerWarningToneDuckPercent',
  'sleepTimerFadeOutEnabled',
  'sleepTimerFadeOutSec',
  'headsetRewindToneEnabled',
  'headsetRewindTonePreset',
  'headsetRewindToneLoudness',
  'headsetRewindToneDuckPercent',
  'pageTransitionMs',
  'theme',
  'customThemes',
  'favoriteThemes',
  'themeStyle',
  'androidTheme',
  'androidThemeStyle',
  'eqPreset',
  'eqBands',
  'defaultPlaybackRate',
  'defaultVolumeBoostDb',
  'autoNormalizeEnabled',
  'drcEnabled',
  'customSearchLinks',
  'searchLinksLayout',
  'searchAllLibraries',
  'dailyGoalMinutes',
  'annualBooksGoal',
  'homeLayout',
  'updatedAt',
] as const satisfies ReadonlyArray<keyof PlayerPreferences>;

function assertRecord(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`${label} must be a non-null JSON object`);
  }
  return value as Record<string, unknown>;
}

function assertHasKeys(obj: Record<string, unknown>, keys: ReadonlyArray<string>, label: string) {
  const missing = keys.filter((key) => !(key in obj));
  expect({ label, missing }).toEqual({ label, missing: [] });
}

function assertString(value: unknown): asserts value is string {
  expect(typeof value).toBe('string');
}

function assertNullableString(value: unknown): asserts value is string | null {
  expect(value === null || typeof value === 'string').toBe(true);
}

function assertNumber(value: unknown): asserts value is number {
  expect(typeof value).toBe('number');
  expect(Number.isFinite(value as number)).toBe(true);
}

function assertNullableNumber(value: unknown): asserts value is number | null {
  expect(value === null || (typeof value === 'number' && Number.isFinite(value))).toBe(true);
}

function assertBoolean(value: unknown): asserts value is boolean {
  expect(typeof value).toBe('boolean');
}

function assertNullableBoolean(value: unknown): asserts value is boolean | null {
  expect(value === null || typeof value === 'boolean').toBe(true);
}

function validateUser(raw: unknown): User {
  const obj = assertRecord(raw, 'user');
  assertString(obj.id);
  assertString(obj.username);
  assertNullableString(obj.email);
  assertBoolean(obj.hasPassword);
  expect(obj.role === 'admin' || obj.role === 'user').toBe(true);
  assertBoolean(obj.isActive);
  assertString(obj.createdAt);
  const perms = assertRecord(obj.permissions, 'user.permissions');
  assertBoolean(perms.canAccessAllLibraries);
  assertBoolean(perms.canDownload);
  assertBoolean(perms.canAccessExplicit);
  expect(Array.isArray(perms.allowedLibraryIds)).toBe(true);
  return obj as unknown as User;
}

function validateLoudness(raw: unknown): BookLoudness {
  const obj = assertRecord(raw, 'loudness');
  assertNumber(obj.integratedLufs);
  assertNumber(obj.truePeakDb);
  assertNullableNumber(obj.lra);
  assertString(obj.analyzedAt);
  return obj as unknown as BookLoudness;
}

function validateProgress(raw: unknown, opts?: { requireOverrides?: boolean }): Progress {
  const obj = assertRecord(raw, 'progress');
  assertHasKeys(obj, REQUIRED_PROGRESS_KEYS, 'Progress');
  assertString(obj.bookId);
  assertNullableString(obj.trackId);
  assertNumber(obj.positionSec);
  assertNumber(obj.overallPositionSec);
  assertBoolean(obj.isFinished);
  assertNullableString(obj.finishedAt);
  assertNullableNumber(obj.playbackRate);
  assertNullableNumber(obj.volumeBoostDb);
  assertNullableBoolean(obj.autoNormalizeEnabled);
  assertNullableBoolean(obj.drcEnabled);
  expect(obj.eqPreset === null || EQ_PRESETS.has(obj.eqPreset as EqPreset)).toBe(true);
  if (obj.eqBands !== null) {
    expect(Array.isArray(obj.eqBands)).toBe(true);
    for (const band of obj.eqBands as unknown[]) {
      assertNumber(band);
    }
  }
  assertString(obj.clientUpdatedAt);
  assertString(obj.serverUpdatedAt);

  if (opts?.requireOverrides) {
    for (const key of PER_BOOK_AUDIO_OVERRIDE_KEYS) {
      expect(obj[key]).not.toBeNull();
      expect(obj[key]).not.toBeUndefined();
    }
    assertNumber(obj.playbackRate);
    assertNumber(obj.volumeBoostDb);
    assertBoolean(obj.autoNormalizeEnabled);
    assertBoolean(obj.drcEnabled);
    expect(EQ_PRESETS.has(obj.eqPreset as EqPreset)).toBe(true);
    expect(Array.isArray(obj.eqBands)).toBe(true);
    expect((obj.eqBands as number[]).length).toBe(5);
  }

  return obj as unknown as Progress;
}

function validateBookVersion(raw: unknown): BookVersion {
  const obj = assertRecord(raw, 'bookVersion');
  assertHasKeys(obj, REQUIRED_BOOK_VERSION_KEYS, 'BookVersion');
  assertString(obj.id);
  assertString(obj.bookId);
  assertString(obj.label);
  assertString(obj.format);
  assertNullableString(obj.codec);
  assertNullableNumber(obj.bitrate);
  assertBoolean(obj.mono);
  assertBoolean(obj.isPrimary);
  assertNullableString(obj.storageSubdir);
  assertNumber(obj.trackCount);
  assertNumber(obj.totalSizeBytes);
  assertNumber(obj.durationSec);
  assertNullableString(obj.sourceVersionId);
  expect(['scan', 'convert', 'restore']).toContain(obj.createdFrom as string);
  assertNullableString(obj.trashedAt);
  assertNullableString(obj.trashedRecycleDir);
  assertNullableString(obj.trashedByUserId);
  assertString(obj.createdAt);
  assertString(obj.updatedAt);
  return obj as unknown as BookVersion;
}

function validateTrack(raw: unknown): Track {
  const obj = assertRecord(raw, 'track');
  assertString(obj.id);
  assertString(obj.bookId);
  assertString(obj.filename);
  assertString(obj.relativePath);
  assertString(obj.fullPath);
  assertNullableString(obj.title);
  assertNumber(obj.trackIndex);
  assertNullableNumber(obj.discNumber);
  assertNullableNumber(obj.trackNumber);
  assertNumber(obj.durationSec);
  assertNumber(obj.sizeBytes);
  assertString(obj.mimeType);
  assertNullableString(obj.codec);
  assertNullableNumber(obj.bitrate);
  assertNullableNumber(obj.sampleRate);
  assertNullableNumber(obj.channels);
  assertString(obj.fingerprint);
  assertString(obj.streamUrl);
  assertString(obj.downloadUrl);
  return obj as unknown as Track;
}

function validateBookmark(raw: unknown): Bookmark {
  const obj = assertRecord(raw, 'bookmark');
  assertString(obj.id);
  assertString(obj.bookId);
  assertNullableString(obj.trackId);
  assertNumber(obj.positionSec);
  assertNumber(obj.timeSec);
  assertString(obj.title);
  assertString(obj.createdAt);
  assertString(obj.updatedAt);
  return obj as unknown as Bookmark;
}

function validatePlaybackHistoryEntry(raw: unknown): PlaybackPositionHistoryEntry {
  const obj = assertRecord(raw, 'playbackHistoryEntry');
  assertString(obj.id);
  assertString(obj.bookId);
  assertNullableString(obj.trackId);
  assertNumber(obj.positionSec);
  assertNullableString(obj.chapterTitle);
  expect(HISTORY_REASONS.has(obj.reason as PlaybackPositionHistoryReason)).toBe(true);
  assertString(obj.createdAt);
  return obj as unknown as PlaybackPositionHistoryEntry;
}

function validateHardcover(raw: unknown): BookHardcoverStatusResponse {
  const obj = assertRecord(raw, 'hardcover');
  assertBoolean(obj.enabled);
  if (obj.syncReviews !== undefined) assertBoolean(obj.syncReviews);
  if (obj.minProgressPercent !== undefined) assertNumber(obj.minProgressPercent);
  expect(obj.mapping === null || typeof obj.mapping === 'object').toBe(true);
  return obj as unknown as BookHardcoverStatusResponse;
}

function validateBookSummary(raw: unknown): BookSummary {
  const obj = assertRecord(raw, 'bookSummary');
  assertHasKeys(obj, REQUIRED_BOOK_SUMMARY_KEYS, 'BookSummary');
  assertString(obj.id);
  assertNullableString(obj.libraryId);
  assertString(obj.title);
  assertNullableString(obj.subtitle);
  assertNullableString(obj.author);
  assertNullableString(obj.narrator);
  assertNullableString(obj.series);
  assertNullableString(obj.seriesIndex);
  expect(Array.isArray(obj.authors)).toBe(true);
  expect(Array.isArray(obj.narrators)).toBe(true);
  expect(Array.isArray(obj.seriesList)).toBe(true);
  assertNullableString(obj.publisher);
  assertNullableString(obj.description);
  assertNullableNumber(obj.publishedYear);
  assertNullableString(obj.publishedDate);
  expect(Array.isArray(obj.genres)).toBe(true);
  expect(Array.isArray(obj.tags)).toBe(true);
  assertNullableString(obj.language);
  assertNullableString(obj.asin);
  assertNullableString(obj.isbn);
  assertBoolean(obj.explicit);
  assertBoolean(obj.abridged);
  assertNumber(obj.durationSec);
  assertNumber(obj.sizeBytes);
  assertBoolean(obj.isSingleFile);
  assertNullableBoolean(obj.isOrganized);
  assertNullableBoolean(obj.fileMetadataSynced);
  assertNullableNumber(obj.fileMetadataDiffCount);
  assertBoolean(obj.hasCover);
  assertNullableString(obj.coverUrl);
  assertBoolean(obj.isMatched);
  assertNullableString(obj.matchedSource);
  expect(
    obj.matchedMethod === null || obj.matchedMethod === 'quick' || obj.matchedMethod === 'manual'
  ).toBe(true);
  assertNullableString(obj.matchedAt);
  assertNullableString(obj.missingAt);
  if (obj.loudness !== null) {
    validateLoudness(obj.loudness);
  }
  assertString(obj.createdAt);
  assertString(obj.updatedAt);
  if (obj.progress !== null) {
    validateProgress(obj.progress);
  }
  if (obj.hardcover !== undefined) {
    validateHardcover(obj.hardcover);
  }
  return obj as unknown as BookSummary;
}

function validateBookDetail(raw: unknown): BookDetail {
  validateBookSummary(raw);
  const obj = assertRecord(raw, 'bookDetail');
  assertHasKeys(obj, REQUIRED_BOOK_DETAIL_EXTRA_KEYS, 'BookDetail');
  assertNullableString(obj.folderId);
  assertString(obj.folderFullPath);
  assertString(obj.relativePath);
  assertString(obj.fullPath);
  expect(obj.pathKind === 'folder' || obj.pathKind === 'file').toBe(true);
  assertNullableString(obj.activeVersionId);

  expect(Array.isArray(obj.versions)).toBe(true);
  for (const version of obj.versions as unknown[]) {
    validateBookVersion(version);
  }
  expect(Array.isArray(obj.tracks)).toBe(true);
  expect((obj.tracks as unknown[]).length).toBeGreaterThan(0);
  for (const track of obj.tracks as unknown[]) {
    validateTrack(track);
  }
  expect(Array.isArray(obj.chapters)).toBe(true);
  for (const chapter of obj.chapters as Chapter[]) {
    assertString(chapter.id);
    assertString(chapter.bookId);
    assertString(chapter.trackId);
    assertNumber(chapter.chapterIndex);
    assertString(chapter.title);
    assertNumber(chapter.startSec);
    assertNumber(chapter.endSec);
  }
  expect(Array.isArray(obj.bookmarks)).toBe(true);
  for (const bookmark of obj.bookmarks as unknown[]) {
    validateBookmark(bookmark);
  }
  return obj as unknown as BookDetail;
}

function loadGoldenFixture(): Record<string, unknown> {
  if (!existsSync(GOLDEN_FIXTURE_PATH)) {
    throw new Error(
      `Missing golden contract fixture at ${GOLDEN_FIXTURE_PATH}. Run the server contract test/generator to create it.`
    );
  }
  return assertRecord(JSON.parse(readFileSync(GOLDEN_FIXTURE_PATH, 'utf8')), 'contract-golden');
}

describe('Server <-> Web API golden contract verification', () => {
  test('golden fixture exists and contains all 19 expected API response payloads', () => {
    const raw = loadGoldenFixture();
    const missingKeys = EXPECTED_TOP_LEVEL_KEYS.filter((key) => !(key in raw));
    expect(missingKeys).toEqual([]);
  });

  test('authTokensResponse matches AuthResponse', () => {
    const raw = loadGoldenFixture();
    const obj = assertRecord(raw.authTokensResponse, 'authTokensResponse');
    assertString(obj.accessToken);
    assertString(obj.refreshToken);
    assertNumber(obj.expiresIn);
    assertString(obj.sessionId);
    validateUser(obj.user);

    const typed: AuthResponse = obj as unknown as AuthResponse;
    expect(typed.expiresIn).toBeGreaterThan(0);
    expect(typed.user.role).toBe('admin');
  });

  test('booksPageResponse matches BookSummary[] page and includes all 6 per-book audio override fields on items[0].progress', () => {
    const raw = loadGoldenFixture();
    const obj = assertRecord(raw.booksPageResponse, 'booksPageResponse');
    assertNumber(obj.total);
    assertNumber(obj.limit);
    assertNumber(obj.offset);
    expect(Array.isArray(obj.items)).toBe(true);
    const items = (obj.items as unknown[]).map((item) => validateBookSummary(item));
    expect(items.length).toBeGreaterThanOrEqual(1);

    const firstProgress: Progress = validateProgress(items[0]!.progress, {
      requireOverrides: true,
    });
    expect(firstProgress.playbackRate).toBe(1.5);
    expect(firstProgress.volumeBoostDb).toBe(6);
    expect(firstProgress.autoNormalizeEnabled).toBe(true);
    expect(firstProgress.drcEnabled).toBe(false);
    expect(firstProgress.eqPreset).toBe('vocal_clarity');
    expect(firstProgress.eqBands).toEqual([0, 1.5, 2.5, 1.5, 0]);

    const typed: BooksPageApiResponse = {
      total: obj.total,
      limit: obj.limit,
      offset: obj.offset,
      items,
    };
    expect(typed.total).toBe(items.length);
  });

  test('bookDetail matches BookDetail, includes all 6 per-book audio override fields and loudness.lra', () => {
    const raw = loadGoldenFixture();
    const detail: BookDetail = validateBookDetail(raw.bookDetail);

    const progress: Progress = validateProgress(detail.progress, { requireOverrides: true });
    expect(progress.playbackRate).toBe(1.5);
    expect(progress.volumeBoostDb).toBe(6);
    expect(progress.autoNormalizeEnabled).toBe(true);
    expect(progress.drcEnabled).toBe(false);
    expect(progress.eqPreset).toBe('vocal_clarity');
    expect(progress.eqBands).toEqual([0, 1.5, 2.5, 1.5, 0]);

    expect(detail.loudness).not.toBeNull();
    expect(detail.loudness).toBeDefined();
    const loudness: BookLoudness = validateLoudness(detail.loudness);
    assertNumber(loudness.lra);
    expect(loudness.lra).toBe(5.5);
  });

  test('bookVersionsResponse matches { versions: BookVersion[] }', () => {
    const raw = loadGoldenFixture();
    const obj = assertRecord(raw.bookVersionsResponse, 'bookVersionsResponse');
    expect(Array.isArray(obj.versions)).toBe(true);
    const versions: BookVersion[] = (obj.versions as unknown[]).map(validateBookVersion);
    expect(versions.length).toBeGreaterThan(0);
    expect(versions[0]!.isPrimary).toBe(true);
  });

  test('upsertProgressResponse and progressListResponse match Progress API contracts', () => {
    const raw = loadGoldenFixture();

    const upsertObj = assertRecord(raw.upsertProgressResponse, 'upsertProgressResponse');
    assertBoolean(upsertObj.applied);
    const upsertedProgress: Progress = validateProgress(upsertObj.progress, {
      requireOverrides: true,
    });
    const upsertTyped: UpsertProgressApiResponse = {
      applied: upsertObj.applied,
      progress: upsertedProgress,
    };
    expect(upsertTyped.applied).toBe(true);

    const listObj = assertRecord(raw.progressListResponse, 'progressListResponse');
    assertString(listObj.serverTime);
    expect(Array.isArray(listObj.items)).toBe(true);
    const progressItems: Progress[] = (listObj.items as unknown[]).map((item) =>
      validateProgress(item, { requireOverrides: true })
    );
    const listTyped: ProgressListApiResponse = {
      serverTime: listObj.serverTime,
      items: progressItems,
    };
    expect(listTyped.items.length).toBeGreaterThan(0);
  });

  test('bookmarkResponse and bookmarksListResponse match Bookmark API contracts', () => {
    const raw = loadGoldenFixture();

    const singleObj = assertRecord(raw.bookmarkResponse, 'bookmarkResponse');
    const singleBookmark: Bookmark = validateBookmark(singleObj.bookmark);
    const singleTyped: BookmarkApiResponse = { bookmark: singleBookmark };
    expect(singleTyped.bookmark.title).toBe('Key Quote');

    const listObj = assertRecord(raw.bookmarksListResponse, 'bookmarksListResponse');
    expect(Array.isArray(listObj.items)).toBe(true);
    const bookmarkItems: Bookmark[] = (listObj.items as unknown[]).map(validateBookmark);
    const listTyped: BookmarksListApiResponse = { items: bookmarkItems };
    expect(listTyped.items.length).toBeGreaterThan(0);
  });

  test('playbackHistory and playbackActivityEvent responses match PlaybackPositionHistoryEntry & activity contracts', () => {
    const raw = loadGoldenFixture();

    const createObj = assertRecord(
      raw.createPlaybackHistoryResponse,
      'createPlaybackHistoryResponse'
    );
    assertBoolean(createObj.deduplicated);
    const entry: PlaybackPositionHistoryEntry = validatePlaybackHistoryEntry(createObj.entry);
    const createTyped: CreatePlaybackHistoryApiResponse = {
      entry,
      deduplicated: createObj.deduplicated,
    };
    expect(createTyped.entry.reason).toBe('pause_keyboard');

    const listObj = assertRecord(raw.playbackHistoryListResponse, 'playbackHistoryListResponse');
    expect(Array.isArray(listObj.items)).toBe(true);
    const historyItems: PlaybackPositionHistoryEntry[] = (listObj.items as unknown[]).map(
      validatePlaybackHistoryEntry
    );
    const listTyped: PlaybackHistoryListApiResponse = { items: historyItems };
    expect(listTyped.items.length).toBeGreaterThan(0);

    const activityObj = assertRecord(
      raw.playbackActivityEventResponse,
      'playbackActivityEventResponse'
    );
    assertBoolean(activityObj.recorded);
    const activityTyped: { recorded: boolean } = { recorded: activityObj.recorded };
    expect(activityTyped.recorded).toBe(true);
  });

  test('playerPreferences matches PlayerPreferences', () => {
    const raw = loadGoldenFixture();
    const obj = assertRecord(raw.playerPreferences, 'playerPreferences');
    assertHasKeys(obj, REQUIRED_PLAYER_PREFS_KEYS, 'PlayerPreferences');

    assertBoolean(obj.useChapterTrack);
    assertBoolean(obj.showChapterSkipButtons);
    assertNumber(obj.rewindSec);
    assertNumber(obj.forwardSec);
    assertNumber(obj.longRewindSec);
    assertNumber(obj.longForwardSec);
    assertBoolean(obj.smartRewindEnabled);
    assertNumber(obj.smartRewindMaxSec);
    assertBoolean(obj.autoPlayNextInSeries);
    assertBoolean(obj.autoPlayNextIncludeDecimals);
    assertBoolean(obj.shakeToResetSleepTimer);
    assertNumber(obj.shakeToResetIntensity);
    assertNumber(obj.shakeToResetWindowSec);
    assertBoolean(obj.sleepTimerResetToneEnabled);
    expect(TONE_PRESETS.has(obj.sleepTimerResetTonePreset as TonePreset)).toBe(true);
    assertNullableNumber(obj.sleepTimerResetToneLoudness);
    assertNumber(obj.sleepTimerResetToneDuckPercent);
    assertBoolean(obj.sleepTimerWarningToneEnabled);
    assertNumber(obj.sleepTimerWarningLeadSec);
    expect(TONE_PRESETS.has(obj.sleepTimerWarningTonePreset as TonePreset)).toBe(true);
    assertNullableNumber(obj.sleepTimerWarningToneLoudness);
    assertNumber(obj.sleepTimerWarningToneDuckPercent);
    assertBoolean(obj.sleepTimerFadeOutEnabled);
    assertNumber(obj.sleepTimerFadeOutSec);
    assertBoolean(obj.headsetRewindToneEnabled);
    expect(SINGLE_TONE_PRESETS.has(obj.headsetRewindTonePreset as SingleTonePreset)).toBe(true);
    assertNullableNumber(obj.headsetRewindToneLoudness);
    assertNumber(obj.headsetRewindToneDuckPercent);
    assertNumber(obj.pageTransitionMs);
    assertString(obj.theme);
    expect(Array.isArray(obj.customThemes)).toBe(true);
    expect(Array.isArray(obj.favoriteThemes)).toBe(true);
    assertRecord(obj.themeStyle, 'playerPreferences.themeStyle');
    expect(EQ_PRESETS.has(obj.eqPreset as EqPreset)).toBe(true);
    expect(Array.isArray(obj.eqBands)).toBe(true);
    expect((obj.eqBands as unknown[]).length).toBe(5);
    assertNumber(obj.defaultPlaybackRate);
    assertNumber(obj.defaultVolumeBoostDb);
    assertBoolean(obj.autoNormalizeEnabled);
    assertBoolean(obj.drcEnabled);
    assertNullableString(obj.updatedAt);

    const typed: PlayerPreferences = obj as unknown as PlayerPreferences;
    expect(typed.eqPreset).toBe('vocal_clarity');
  });

  test('librariesResponse, seriesListResponse, seriesDetail, authorsListResponse, authorDetail match catalog TS types', () => {
    const raw = loadGoldenFixture();

    const libObj = assertRecord(raw.librariesResponse, 'librariesResponse');
    expect(Array.isArray(libObj.items)).toBe(true);
    const librariesTyped: LibrariesApiResponse = {
      items: (libObj.items as unknown[]).map((item) => {
        const l = assertRecord(item, 'library');
        assertString(l.id);
        assertString(l.name);
        assertString(l.icon);
        assertBoolean(l.usePathFallback);
        assertRecord(l.organization, 'library.organization');
        assertNumber(l.displayOrder);
        assertNumber(l.bookCount);
        assertBoolean(l.isScanning);
        expect(Array.isArray(l.folders)).toBe(true);
        assertString(l.createdAt);
        assertString(l.updatedAt);
        return l as unknown as LibrarySummary;
      }),
    };
    expect(librariesTyped.items.length).toBeGreaterThan(0);

    const seriesListObj = assertRecord(raw.seriesListResponse, 'seriesListResponse');
    expect(Array.isArray(seriesListObj.items)).toBe(true);
    const seriesListTyped: SeriesListApiResponse = {
      items: (seriesListObj.items as unknown[]).map((item) => {
        const s = assertRecord(item, 'seriesSummary');
        assertString(s.id);
        assertString(s.name);
        assertNumber(s.bookCount);
        assertNumber(s.completedCount);
        assertNumber(s.totalDurationSec);
        expect(Array.isArray(s.books)).toBe(true);
        return s as unknown as SeriesSummary;
      }),
    };
    expect(seriesListTyped.items.length).toBeGreaterThan(0);

    const seriesDetailObj = assertRecord(raw.seriesDetail, 'seriesDetail');
    assertString(seriesDetailObj.id);
    assertString(seriesDetailObj.name);
    assertNumber(seriesDetailObj.bookCount);
    assertNumber(seriesDetailObj.completedCount);
    assertNumber(seriesDetailObj.totalDurationSec);
    expect(Array.isArray(seriesDetailObj.distinctFolders)).toBe(true);
    expect(Array.isArray(seriesDetailObj.books)).toBe(true);
    for (const b of seriesDetailObj.books as unknown[]) {
      validateBookSummary(b);
      assertNullableString(assertRecord(b, 'seriesDetail.book').sequence);
    }
    const seriesDetailTyped: SeriesDetail = seriesDetailObj as unknown as SeriesDetail;
    expect(seriesDetailTyped.books.length).toBeGreaterThan(0);

    const authorsListObj = assertRecord(raw.authorsListResponse, 'authorsListResponse');
    expect(Array.isArray(authorsListObj.items)).toBe(true);
    const authorsListTyped: AuthorsListApiResponse = {
      items: (authorsListObj.items as unknown[]).map((item) => {
        const a = assertRecord(item, 'authorSummary');
        assertString(a.id);
        assertString(a.name);
        assertNumber(a.bookCount);
        assertNumber(a.completedCount);
        assertNumber(a.totalDurationSec);
        expect(Array.isArray(a.previewBooks)).toBe(true);
        return a as unknown as AuthorSummary;
      }),
    };
    expect(authorsListTyped.items.length).toBeGreaterThan(0);

    const authorDetailObj = assertRecord(raw.authorDetail, 'authorDetail');
    assertString(authorDetailObj.id);
    assertString(authorDetailObj.name);
    assertNullableString(authorDetailObj.bio);
    assertNullableString(authorDetailObj.imageUrl);
    assertString(authorDetailObj.updatedAt);
    assertNumber(authorDetailObj.bookCount);
    assertNumber(authorDetailObj.completedCount);
    assertNumber(authorDetailObj.totalDurationSec);
    expect(Array.isArray(authorDetailObj.books)).toBe(true);
    for (const b of authorDetailObj.books as unknown[]) {
      validateBookSummary(b);
    }
    expect(Array.isArray(authorDetailObj.series)).toBe(true);
    const authorDetailTyped: AuthorDetail = authorDetailObj as unknown as AuthorDetail;
    expect(authorDetailTyped.books.length).toBeGreaterThan(0);
    expect(authorDetailTyped.series.length).toBeGreaterThan(0);
  });

  test('nextInSeriesResponse and downloadCheckResponse match Web TS contracts', () => {
    const raw = loadGoldenFixture();

    const nextObj = assertRecord(raw.nextInSeriesResponse, 'nextInSeriesResponse');
    const nextBookObj = assertRecord(nextObj.book, 'nextInSeriesResponse.book');
    assertString(nextBookObj.id);
    assertString(nextBookObj.title);
    assertNullableString(nextBookObj.author);
    assertNullableString(nextBookObj.series);
    assertNullableString(nextBookObj.seriesIndex);
    assertNullableString(nextBookObj.coverUrl);
    assertNumber(nextBookObj.durationSec);
    assertBoolean(nextBookObj.isFinished);
    const nextTyped: NextInSeriesApiResponse = nextObj as unknown as NextInSeriesApiResponse;
    expect(nextTyped.book?.seriesIndex).toBe('2');

    const checkObj = assertRecord(raw.downloadCheckResponse, 'downloadCheckResponse');
    const itemsMap = assertRecord(checkObj.items, 'downloadCheckResponse.items');
    const entries = Object.entries(itemsMap);
    expect(entries.length).toBeGreaterThan(0);
    for (const [bookId, entryRaw] of entries) {
      assertString(bookId);
      const entry = assertRecord(entryRaw, `downloadCheckResponse.items[${bookId}]`);
      expect(entry.status === 'ok' || entry.status === 'missing').toBe(true);
      assertNullableString(entry.updatedAt);
      assertNullableString(entry.coverUrl);
      assertNullableString(entry.title);
      assertNullableString(entry.author);
      assertNumber(entry.durationSec);
      expect(Array.isArray(entry.tracks)).toBe(true);
      for (const trackRaw of entry.tracks as unknown[]) {
        const track = assertRecord(trackRaw, 'downloadCheckTrack');
        assertString(track.id);
        assertString(track.fingerprint);
        assertNumber(track.sizeBytes);
        assertNumber(track.durationSec);
      }
      const typedItem: DownloadCheckItem = entry as unknown as DownloadCheckItem;
      expect(typedItem.status).toBe('ok');
    }
    const checkTyped: DownloadCheckResponse = checkObj as unknown as DownloadCheckResponse;
    expect(Object.keys(checkTyped.items).length).toBe(entries.length);
  });
});
