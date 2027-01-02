import { useSyncExternalStore } from 'react';
import type { BookDetail, Chapter, Progress, Track, User } from '../types/api';
import type { TrackDigest } from './download-sync';

export interface NativePlayerStateSnapshot {
  bookId: string | null;
  activeVersionId?: string | null;
  trackIndex: number;
  trackId: string | null;
  currentTime: number;
  duration: number;
  isPlaying: boolean;
  isBuffering: boolean;
  playbackRate: number;
  defaultPlaybackRate?: number;
  volumeBoostDb?: number;
  defaultVolumeBoostDb?: number;
  autoNormalizeEnabled?: boolean;
  defaultAutoNormalizeEnabled?: boolean;
  drcEnabled?: boolean;
  defaultDrcEnabled?: boolean;
  bookLoudnessLufs?: number | null;
  eqPreset?: string;
  eqBands?: number[];
  defaultEqPreset?: string;
  defaultEqBands?: number[];
  hasBookRateOverride?: boolean;
  hasBookBoostOverride?: boolean;
  hasBookLevelingOverride?: boolean;
  hasBookEqOverride?: boolean;
  sleepTimerKind: 'off' | 'minutes' | 'end_of_chapter';
  sleepRemainingSec: number | null;
  sleepDurationSec?: number | null;
  rewindSec: number;
  forwardSec: number;
  longRewindSec?: number;
  longForwardSec?: number;
  useChapterTrack?: boolean;
  isPlayingLocal?: boolean;
  progress?: Progress | null;
  bookmarkReturnOverallSec?: number | null;
  bookmarkReturnTitle?: string | null;
  playbackError?: string | null;
}

export type NativeDownloadStatus = 'queued' | 'downloading' | 'downloaded' | 'failed';
export type NativeAuthRefreshResult = 'ok' | 'unauthorized' | 'transient_error';

export interface NativeDownloadItem {
  bookId: string;
  title: string;
  author: string | null;
  coverUrl: string | null;
  dramatized?: boolean;
  durationSec: number;
  status: NativeDownloadStatus;
  bytesDownloaded: number;
  totalBytes: number;
  error: string | null;
  downloadedAt: string | null;
  progress: Progress | null;
  readingProgressSummary?: BookDetail['readingProgressSummary'];
  tracks?: TrackDigest[];
  hasAudio?: boolean;
  hasEbook?: boolean;
  ebookCount?: number;
  libraryId?: string | null;
  series?: string | null;
  seriesId?: string | null;
  seriesIndex?: string | null;
}

export interface NativeDownloadsSnapshot {
  items: NativeDownloadItem[];
  totalBytes: number;
  availableBytes: number | null;
  pendingSyncCount: number;
}

export interface NativeExpandPlayerRequest {
  bookId: string | null;
}

export interface NativeServerAccount {
  id: string;
  username: string;
  role?: string | null;
  isActive: boolean;
}

export interface AudiobookNativeBridge {
  isAndroid(): boolean;
  getDeviceName(): string;
  getAppVersion?: () => string;
  getActiveServerId?: () => string;
  getLocalBookDetailJson?: (bookId: string) => string | null;
  saveOfflineReadingProgress?: (bookId: string, ebookId: string, payloadJson: string) => void;
  getActiveUsername?: () => string | null;
  getCurrentServerAccountsJson?: () => string;
  switchServerProfile?: (profileId: string) => void;
  addAccountForCurrentServer?: () => void;
  removeServerProfile?: (profileId: string) => void;
  startSsoLogin?: (slug: string) => void;
  downloadAndInstallApk?: () => void;
  setAuthTokens(json: string): void;
  clearAuth(): void;
  clearAuthAndOfflineData?: () => void;
  refreshAuth(requestId: string): void;
  openServerSettings(): void;
  playBook(bookId: string, trackId: string, positionSec: number, autoplay: boolean): void;
  playBookWithVersion?: (
    bookId: string,
    trackId: string,
    positionSec: number,
    autoplay: boolean,
    versionId: string
  ) => void;
  togglePlay(): void;
  seek(trackPositionSec: number): void;
  seekOverall(overallSec: number): void;
  skip(deltaSec: number): void;
  selectTrack(trackIndex: number, startSec: number, autoplay: boolean): void;
  selectChapter(chapterId: string, autoplay: boolean): void;
  jumpToBookmark?: (
    trackIndex: number,
    positionSec: number,
    bookmarkTitle: string,
    autoplay: boolean
  ) => void;
  returnFromBookmark?: () => void;
  stayAtBookmarkPosition?: () => void;
  queueOfflineBookmarkCreate?: (
    bookId: string,
    tempBookmarkId: string,
    timeSec: number,
    title: string
  ) => void;
  queueOfflineBookmarkUpdate?: (bookId: string, bookmarkId: string, title: string) => void;
  queueOfflineBookmarkDelete?: (bookId: string, bookmarkId: string) => void;
  nextTrack(): void;
  prevTrack(): void;
  nextChapter(): void;
  prevChapter(): void;
  setPlaybackRate(rate: number): void;
  setVolumeBoost?: (db: number) => void;
  setAudioEq?: (preset: string, bandsJson: string) => void;
  setAudioLeveling?: (
    autoNormalizeEnabled: boolean,
    bookLoudnessLufs: number,
    bookTruePeakDb: number
  ) => void;
  setDrcEnabled?: (enabled: boolean) => void;
  resetBookAudioOverride?: (field: string) => void;
  setSleepMinutes(minutes: number): void;
  setSleepSeconds?: (seconds: number) => void;
  setSleepEndOfChapter(): void;
  updatePreferences(json: string): void;
  playTonePreview?: (event: string, preset: string, loudnessPercent: number) => void;
  playTonePreviewWithDucking?: (
    event: string,
    preset: string,
    loudnessPercent: number,
    duckPercent: number
  ) => void;
  closePlayer(): void;
  dismissBooksWithoutSync?: (bookIdsJson: string) => void;
  requestStateSync(): void;
  consumePendingExpandPlayer?: () => string;
  consumePendingReloadDiagnostic?: () => string;
  getInsetsJson?: () => string;
  getDownloadsJson?: () => string;
  getDownloadedBookJson?: (bookId: string) => string;
  syncNavState?: (navJson: string) => void;
  setVisualTheme?: (themeId: string) => void;
  setCustomVisualTheme?: (customThemeJson: string) => void;
  setVisualThemeStyle?: (themeStyleJson: string) => void;
  setUiLocale?: (locale: string) => void;
  openNativePlayer?: () => void;
  downloadBook?: (bookId: string) => void;
  redownloadBook?: (bookId: string) => void;
  cancelDownload?: (bookId: string) => void;
  deleteDownload?: (bookId: string) => void;
  refreshDownloadedMetadata?: (bookId: string) => void;
  syncOfflineProgress?: () => void;
  syncRemoteProgress?: () => void;
  applyRemoteProgress?: (progressJson: string) => void;
  notifyBookMetadataUpdated?: (bookId: string, coverChanged: boolean) => void;
  openImageExternally?: (imageUrl: string, title?: string) => void;
}

declare global {
  interface Window {
    AudiobookNative?: AudiobookNativeBridge;
    __onAudiobookNativeState?: (snapshot: NativePlayerStateSnapshot) => void;
    __onAudiobookNativeRefreshResult?: (requestId: string, ok: boolean, status?: string) => void;
    __onAudiobookNativeAuthExpired?: () => void;
    __onAudiobookNativeDownloads?: (snapshot: NativeDownloadsSnapshot) => void;
    __onAudiobookNativeDownloadProgress?: (update: NativeDownloadProgressUpdate) => void;
    __onAudiobookNativeExpandPlayer?: (payload?: { bookId?: string | null }) => void;
    __onAudiobookNativeNavigate?: (path: string) => void;
    __onAudiobookNativeReloadDiagnostic?: (payload?: NativeReloadDiagnosticPayload) => void;
  }
}

export interface NativeDownloadProgressUpdate {
  bookId: string;
  bytesDownloaded: number;
  totalBytes: number;
}

export interface NativeReloadDiagnosticPayload {
  cause: string;
  detail?: string | null;
  source?: string | null;
  timestampMs?: number;
}

export const NATIVE_STATE_EVENT = 'audiobook:native-state';
export const NATIVE_AUTH_EXPIRED_EVENT = 'audiobook:native-auth-expired';
export const NATIVE_DOWNLOADS_EVENT = 'audiobook:native-downloads';
export const NATIVE_DOWNLOAD_PROGRESS_EVENT = 'audiobook:native-download-progress';
export const NATIVE_EXPAND_PLAYER_EVENT = 'audiobook:native-expand-player';
export const NATIVE_NAVIGATE_EVENT = 'audiobook:native-navigate';

export function syncNativeUiLocale(locale: string): void {
  const bridge = typeof window !== 'undefined' ? window.AudiobookNative : undefined;
  // COMPAT(android < 1.19.0): setUiLocale bridge method added in 1.19.0
  if (bridge && typeof bridge.setUiLocale === 'function') {
    bridge.setUiLocale(locale);
  }
}
export const NATIVE_RELOAD_DIAGNOSTIC_EVENT = 'audiobook:native-reload-diagnostic';
export const NATIVE_PLAYER_PREF_EVENT = 'audiobook:native-player-pref-changed';

const USE_NATIVE_ANDROID_PLAYER_KEY = 'audiobook_use_native_android_player';

export interface NativeNavItemPayload {
  key: string;
  label: string;
  to: string;
  isActive: boolean;
  badge?: string | null;
}

export interface NativeNavStatePayload {
  visible: boolean;
  activeKey: string | null;
  primary: NativeNavItemPayload[];
  overflow: NativeNavItemPayload[];
  hasMoreBadge: boolean;
}

export function syncNativeVisualTheme(
  themeId: string,
  customThemeJson?: string | null,
  themeStyleJson?: string | null
): void {
  const bridge = getNativeBridge();
  if (!bridge) return;
  try {
    if (customThemeJson !== undefined && typeof bridge.setCustomVisualTheme === 'function') {
      bridge.setCustomVisualTheme(customThemeJson ?? '');
    }
    if (themeStyleJson !== undefined && typeof bridge.setVisualThemeStyle === 'function') {
      bridge.setVisualThemeStyle(themeStyleJson ?? '');
    }
    if (typeof bridge.setVisualTheme === 'function') {
      bridge.setVisualTheme(themeId);
    }
  } catch {
    // ignore native bridge errors
  }
}

export function supportsNativeBottomChrome(): boolean {
  const bridge = getNativeBridge();
  return Boolean(bridge && typeof bridge.syncNavState === 'function');
}

export function canToggleNativeAndroidPlayer(
  isDev: boolean = Boolean(import.meta.env?.DEV)
): boolean {
  return isDev && supportsNativeBottomChrome();
}

export function getUseNativeAndroidPlayer(isDev: boolean = Boolean(import.meta.env?.DEV)): boolean {
  if (!isDev) return true;
  if (typeof window === 'undefined') return true;
  try {
    const raw = window.localStorage.getItem(USE_NATIVE_ANDROID_PLAYER_KEY);
    if (raw === 'false' || raw === '0') return false;
    return true;
  } catch {
    return true;
  }
}

export function setUseNativeAndroidPlayer(enabled: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(USE_NATIVE_ANDROID_PLAYER_KEY, enabled ? 'true' : 'false');
  } catch {
    // Ignore storage quota / private mode errors
  }
  window.dispatchEvent(new CustomEvent<boolean>(NATIVE_PLAYER_PREF_EVENT, { detail: enabled }));
}

export function hasNativeBottomChrome(isDev: boolean = Boolean(import.meta.env?.DEV)): boolean {
  return supportsNativeBottomChrome() && getUseNativeAndroidPlayer(isDev);
}

function subscribeNativePlayerPref(onStoreChange: () => void): () => void {
  if (typeof window === 'undefined') return () => {};
  const onCustom = () => onStoreChange();
  const onStorage = (ev: StorageEvent) => {
    if (ev.key === null || ev.key === USE_NATIVE_ANDROID_PLAYER_KEY) {
      onStoreChange();
    }
  };
  window.addEventListener(NATIVE_PLAYER_PREF_EVENT, onCustom);
  window.addEventListener('storage', onStorage);
  return () => {
    window.removeEventListener(NATIVE_PLAYER_PREF_EVENT, onCustom);
    window.removeEventListener('storage', onStorage);
  };
}

export function useNativeBottomChrome(): boolean {
  return useSyncExternalStore(subscribeNativePlayerPref, hasNativeBottomChrome, () => false);
}

let lastSyncedNavBridge: AudiobookNativeBridge | null = null;
let lastSyncedNavPayload: string | null = null;

export function syncNativeNavState(state: NativeNavStatePayload): boolean {
  const bridge = getNativeBridge();
  if (!bridge || typeof bridge.syncNavState !== 'function') return false;
  const serialized = JSON.stringify(state);
  if (bridge === lastSyncedNavBridge && serialized === lastSyncedNavPayload) {
    return true;
  }
  lastSyncedNavBridge = bridge;
  lastSyncedNavPayload = serialized;
  bridge.syncNavState(serialized);
  return true;
}

export function hideNativeNavState(): boolean {
  return syncNativeNavState({
    visible: false,
    activeKey: null,
    primary: [],
    overflow: [],
    hasMoreBadge: false,
  });
}

export function resetNativeNavSyncCacheForTests(): void {
  lastSyncedNavBridge = null;
  lastSyncedNavPayload = null;
}

const pendingRefreshResolvers = new Map<string, (result: NativeAuthRefreshResult) => void>();
let refreshCounter = 0;
let pendingExpandPlayerRequest: NativeExpandPlayerRequest | null = null;
let pendingReloadDiagnostic: NativeReloadDiagnosticPayload | null = null;

export function getNativeBridge(): AudiobookNativeBridge | null {
  if (typeof window === 'undefined') return null;
  const bridge = window.AudiobookNative;
  if (!bridge || typeof bridge.isAndroid !== 'function' || !bridge.isAndroid()) {
    return null;
  }
  return bridge;
}

export function isNativeAndroid(): boolean {
  return getNativeBridge() !== null;
}

export function getNativeDeviceName(): string | null {
  const bridge = getNativeBridge();
  if (!bridge || typeof bridge.getDeviceName !== 'function') return null;
  const name = bridge.getDeviceName()?.trim();
  return name || null;
}

export function getNativeAppVersion(): string | null {
  const bridge = getNativeBridge();
  if (!bridge || typeof bridge.getAppVersion !== 'function') return null;
  const version = bridge.getAppVersion()?.trim();
  return version || null;
}

export function syncNativeAuthTokens(payload: {
  accessToken: string;
  refreshToken: string;
  sessionId: string;
  user: User;
}): void {
  const bridge = getNativeBridge();
  if (!bridge) return;
  bridge.setAuthTokens(
    JSON.stringify({
      accessToken: payload.accessToken,
      refreshToken: payload.refreshToken,
      sessionId: payload.sessionId,
      username: payload.user.username,
      role: payload.user.role,
    })
  );
}

export function clearNativeAuth(): void {
  getNativeBridge()?.clearAuth();
}

export function clearNativeAuthAndOfflineData(): void {
  const bridge = getNativeBridge();
  if (!bridge) return;
  if (typeof bridge.clearAuthAndOfflineData === 'function') {
    bridge.clearAuthAndOfflineData();
    return;
  }
  // COMPAT(android < 1.23.10): Older APKs lack clearAuthAndOfflineData(); fall back to clearAuth() (cross-user wipe still runs on next sign-in).
  bridge.clearAuth();
}

export function openNativeServerSettings(): void {
  getNativeBridge()?.openServerSettings();
}

export function getNativeActiveServerId(): string | null {
  const bridge = getNativeBridge();
  if (!bridge || typeof bridge.getActiveServerId !== 'function') return null;
  const id = bridge.getActiveServerId()?.trim();
  return id || null;
}

export function getNativeActiveUsername(): string | null {
  const bridge = getNativeBridge();
  if (!bridge || typeof bridge.getActiveUsername !== 'function') return null;
  const username = bridge.getActiveUsername()?.trim();
  return username || null;
}

export function getNativeCurrentServerAccounts(): NativeServerAccount[] {
  const bridge = getNativeBridge();
  if (!bridge || typeof bridge.getCurrentServerAccountsJson !== 'function') return [];
  try {
    const raw = bridge.getCurrentServerAccountsJson();
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is NativeServerAccount =>
        !!item &&
        typeof item === 'object' &&
        typeof (item as NativeServerAccount).id === 'string' &&
        typeof (item as NativeServerAccount).username === 'string' &&
        typeof (item as NativeServerAccount).isActive === 'boolean'
    );
  } catch {
    return [];
  }
}

export function switchNativeServerProfile(profileId: string): void {
  getNativeBridge()?.switchServerProfile?.(profileId);
}

export function addNativeAccountForCurrentServer(): boolean {
  const bridge = getNativeBridge();
  if (!bridge || typeof bridge.addAccountForCurrentServer !== 'function') {
    return false;
  }
  bridge.addAccountForCurrentServer();
  return true;
}

export function removeNativeServerProfile(profileId: string): void {
  getNativeBridge()?.removeServerProfile?.(profileId);
}

/**
 * Triggers native OkHttp-backed APK download + install on Android (supports Bearer auth,
 * automatic 401 refresh, user/private CA certificates, and Activity-recreation recovery).
 * Returns false on Web or older Android APKs so callers fall back to `<a download>`.
 */
export function triggerNativeApkDownloadAndInstall(): boolean {
  const bridge = getNativeBridge();
  // COMPAT(android < 1.16.14): Older APKs lack downloadAndInstallApk(); fall back to <a download>.
  if (!bridge || typeof bridge.downloadAndInstallApk !== 'function') {
    return false;
  }
  bridge.downloadAndInstallApk();
  return true;
}

export function ensureNativeCallbacksRegistered(): void {
  if (typeof window === 'undefined') return;

  if (!window.__onAudiobookNativeState) {
    window.__onAudiobookNativeState = (snapshot: NativePlayerStateSnapshot) => {
      window.dispatchEvent(
        new CustomEvent<NativePlayerStateSnapshot>(NATIVE_STATE_EVENT, { detail: snapshot })
      );
    };
  }

  if (!window.__onAudiobookNativeRefreshResult) {
    window.__onAudiobookNativeRefreshResult = (requestId: string, ok: boolean, status?: string) => {
      const resolve = pendingRefreshResolvers.get(requestId);
      if (resolve) {
        pendingRefreshResolvers.delete(requestId);
        let normalized: NativeAuthRefreshResult;
        if (status === 'ok' || status === 'unauthorized' || status === 'transient_error') {
          normalized = status;
        } else if (ok) {
          normalized = 'ok';
        } else {
          // COMPAT(android < 1.16.14): Legacy 2-arg (requestId, false) callbacks cannot
          // distinguish 401 from proxy 502/503/504; default to transient_error so server restarts
          // never wipe offline state (explicit __onAudiobookNativeAuthExpired handles revocation).
          normalized = 'transient_error';
        }
        resolve(normalized);
      }
    };
  }

  if (!window.__onAudiobookNativeAuthExpired) {
    window.__onAudiobookNativeAuthExpired = () => {
      window.dispatchEvent(new CustomEvent(NATIVE_AUTH_EXPIRED_EVENT));
    };
  }

  if (!window.__onAudiobookNativeDownloads) {
    window.__onAudiobookNativeDownloads = (snapshot: NativeDownloadsSnapshot) => {
      window.dispatchEvent(
        new CustomEvent<NativeDownloadsSnapshot>(NATIVE_DOWNLOADS_EVENT, { detail: snapshot })
      );
    };
  }

  if (!window.__onAudiobookNativeDownloadProgress) {
    window.__onAudiobookNativeDownloadProgress = (update: NativeDownloadProgressUpdate) => {
      if (!update || typeof update.bookId !== 'string') return;
      window.dispatchEvent(
        new CustomEvent<NativeDownloadProgressUpdate>(NATIVE_DOWNLOAD_PROGRESS_EVENT, {
          detail: update,
        })
      );
    };
  }

  if (!window.__onAudiobookNativeExpandPlayer) {
    window.__onAudiobookNativeExpandPlayer = (payload?: { bookId?: string | null }) => {
      const normalized: NativeExpandPlayerRequest = {
        bookId:
          typeof payload?.bookId === 'string' && payload.bookId.trim() ? payload.bookId : null,
      };
      pendingExpandPlayerRequest = normalized;
      window.dispatchEvent(
        new CustomEvent<NativeExpandPlayerRequest>(NATIVE_EXPAND_PLAYER_EVENT, {
          detail: normalized,
        })
      );
    };
  }

  if (!window.__onAudiobookNativeNavigate) {
    window.__onAudiobookNativeNavigate = (path: string) => {
      if (typeof path === 'string' && path.trim()) {
        window.dispatchEvent(new CustomEvent<string>(NATIVE_NAVIGATE_EVENT, { detail: path }));
      }
    };
  }

  if (!window.__onAudiobookNativeReloadDiagnostic) {
    window.__onAudiobookNativeReloadDiagnostic = (payload?: NativeReloadDiagnosticPayload) => {
      if (!payload || typeof payload.cause !== 'string' || !payload.cause.trim()) return;
      const normalized: NativeReloadDiagnosticPayload = {
        cause: payload.cause.trim(),
        detail:
          typeof payload.detail === 'string' && payload.detail.trim()
            ? payload.detail.trim()
            : null,
        source:
          typeof payload.source === 'string' && payload.source.trim()
            ? payload.source.trim()
            : 'android',
        timestampMs:
          typeof payload.timestampMs === 'number' && Number.isFinite(payload.timestampMs)
            ? payload.timestampMs
            : Date.now(),
      };
      pendingReloadDiagnostic = normalized;
      window.dispatchEvent(
        new CustomEvent<NativeReloadDiagnosticPayload>(NATIVE_RELOAD_DIAGNOSTIC_EVENT, {
          detail: normalized,
        })
      );
    };
  }
}

export function consumePendingNativeReloadDiagnostic(): NativeReloadDiagnosticPayload | null {
  const buffered = pendingReloadDiagnostic;
  pendingReloadDiagnostic = null;

  const bridge = getNativeBridge();
  let nativeDiag: NativeReloadDiagnosticPayload | null = null;
  if (bridge && typeof bridge.consumePendingReloadDiagnostic === 'function') {
    try {
      const raw = bridge.consumePendingReloadDiagnostic();
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<NativeReloadDiagnosticPayload>;
        if (typeof parsed.cause === 'string' && parsed.cause.trim()) {
          nativeDiag = {
            cause: parsed.cause.trim(),
            detail:
              typeof parsed.detail === 'string' && parsed.detail.trim()
                ? parsed.detail.trim()
                : null,
            source:
              typeof parsed.source === 'string' && parsed.source.trim()
                ? parsed.source.trim()
                : 'android',
            timestampMs:
              typeof parsed.timestampMs === 'number' && Number.isFinite(parsed.timestampMs)
                ? parsed.timestampMs
                : Date.now(),
          };
        }
      }
    } catch {
      nativeDiag = null;
    }
  }

  return buffered ?? nativeDiag;
}

export function consumePendingNativeExpandPlayer(): NativeExpandPlayerRequest | null {
  const buffered = pendingExpandPlayerRequest;
  pendingExpandPlayerRequest = null;

  const bridge = getNativeBridge();
  let nativeReq: NativeExpandPlayerRequest | null = null;
  if (bridge && typeof bridge.consumePendingExpandPlayer === 'function') {
    try {
      const raw = bridge.consumePendingExpandPlayer();
      if (raw) {
        const parsed = JSON.parse(raw) as { bookId?: unknown };
        nativeReq = {
          bookId: typeof parsed.bookId === 'string' && parsed.bookId.trim() ? parsed.bookId : null,
        };
      }
    } catch {
      nativeReq = null;
    }
  }

  return buffered ?? nativeReq;
}

export function getNativeDownloadsSnapshot(): NativeDownloadsSnapshot | null {
  const bridge = getNativeBridge();
  if (!bridge || typeof bridge.getDownloadsJson !== 'function') return null;
  try {
    const raw = bridge.getDownloadsJson();
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<NativeDownloadsSnapshot> | null;
    if (!parsed || !Array.isArray(parsed.items)) return null;
    return parsed as NativeDownloadsSnapshot;
  } catch {
    return null;
  }
}

function normalizeNativeOfflineBookDetail(raw: Partial<BookDetail> & { id: string }): BookDetail {
  const tracks: Track[] = Array.isArray(raw.tracks)
    ? raw.tracks.map((track, idx) => ({
        id: track.id,
        bookId: track.bookId ?? raw.id,
        trackIndex: typeof track.trackIndex === 'number' ? track.trackIndex : idx,
        filename: track.filename ?? '',
        relativePath: track.relativePath ?? track.filename ?? '',
        fullPath: track.fullPath ?? '',
        title: track.title ?? null,
        durationSec:
          typeof track.durationSec === 'number' && Number.isFinite(track.durationSec)
            ? track.durationSec
            : 0,
        sizeBytes:
          typeof track.sizeBytes === 'number' && Number.isFinite(track.sizeBytes)
            ? track.sizeBytes
            : 0,
        mimeType: track.mimeType ?? 'audio/mpeg',
        codec: track.codec ?? null,
        bitrate: track.bitrate ?? null,
        sampleRate: track.sampleRate ?? null,
        channels: track.channels ?? null,
        fingerprint: track.fingerprint ?? '',
        discNumber: track.discNumber ?? null,
        trackNumber: track.trackNumber ?? null,
        streamUrl: track.streamUrl ?? '',
        downloadUrl: track.downloadUrl ?? '',
      }))
    : [];
  const chapters: Chapter[] = Array.isArray(raw.chapters)
    ? raw.chapters.map((ch, idx) => ({
        id: ch.id,
        bookId: ch.bookId ?? raw.id,
        trackId: ch.trackId ?? null,
        title: ch.title ?? `Chapter ${idx + 1}`,
        startSec: typeof ch.startSec === 'number' && Number.isFinite(ch.startSec) ? ch.startSec : 0,
        endSec: typeof ch.endSec === 'number' && Number.isFinite(ch.endSec) ? ch.endSec : 0,
        chapterIndex: typeof ch.chapterIndex === 'number' ? ch.chapterIndex : idx,
      }))
    : [];
  const coverUrl = raw.coverUrl ?? null;
  return {
    id: raw.id,
    libraryId: raw.libraryId ?? null,
    title: raw.title || 'Audiobook',
    subtitle: raw.subtitle ?? null,
    author: raw.author ?? null,
    narrator: raw.narrator ?? null,
    series: raw.series ?? null,
    seriesIndex: raw.seriesIndex ?? null,
    authors: Array.isArray(raw.authors) ? raw.authors : [],
    narrators: Array.isArray(raw.narrators) ? raw.narrators : [],
    seriesList: Array.isArray(raw.seriesList) ? raw.seriesList : [],
    publisher: raw.publisher ?? null,
    description: raw.description ?? null,
    publishedYear: raw.publishedYear ?? null,
    publishedDate: raw.publishedDate ?? null,
    genres: Array.isArray(raw.genres) ? raw.genres : [],
    tags: Array.isArray(raw.tags) ? raw.tags : [],
    language: raw.language ?? null,
    asin: raw.asin ?? null,
    isbn: raw.isbn ?? null,
    explicit: Boolean(raw.explicit),
    abridged: Boolean(raw.abridged),
    dramatized: Boolean(raw.dramatized),
    durationSec:
      typeof raw.durationSec === 'number' && Number.isFinite(raw.durationSec) ? raw.durationSec : 0,
    sizeBytes:
      typeof raw.sizeBytes === 'number' && Number.isFinite(raw.sizeBytes) ? raw.sizeBytes : 0,
    chapterCount:
      typeof raw.chapterCount === 'number' && Number.isFinite(raw.chapterCount)
        ? raw.chapterCount
        : chapters.length,
    isSingleFile: typeof raw.isSingleFile === 'boolean' ? raw.isSingleFile : tracks.length <= 1,
    isOrganized: raw.isOrganized ?? null,
    organizedAt: raw.organizedAt ?? null,
    fileMetadataSynced: raw.fileMetadataSynced ?? null,
    fileMetadataDiffCount: raw.fileMetadataDiffCount ?? null,
    hasCover: typeof raw.hasCover === 'boolean' ? raw.hasCover : Boolean(coverUrl),
    coverUrl,
    isMatched: Boolean(raw.isMatched),
    matchedSource: raw.matchedSource ?? null,
    matchedSourceUrl: raw.matchedSourceUrl ?? null,
    matchedMethod: raw.matchedMethod ?? null,
    matchedAt: raw.matchedAt ?? null,
    rating: raw.rating ?? null,
    ratingCount: raw.ratingCount ?? null,
    ratingSource: raw.ratingSource ?? null,
    missingAt: raw.missingAt ?? null,
    createdAt: raw.createdAt ?? '',
    updatedAt: raw.updatedAt ?? '',
    progress: raw.progress ?? null,
    folderId: raw.folderId ?? null,
    folderFullPath: raw.folderFullPath ?? '',
    relativePath: raw.relativePath ?? '',
    fullPath: raw.fullPath ?? '',
    pathKind: raw.pathKind ?? (tracks.length <= 1 ? 'file' : 'folder'),
    tracks,
    chapters,
    bookmarks: Array.isArray(raw.bookmarks) ? raw.bookmarks : [],
    loudness: raw.loudness ?? null,
    hasAudio: typeof raw.hasAudio === 'boolean' ? raw.hasAudio : tracks.length > 0,
    hasEbook:
      typeof raw.hasEbook === 'boolean'
        ? raw.hasEbook
        : Array.isArray(raw.ebooks) && raw.ebooks.length > 0,
    ebookCount:
      typeof raw.ebookCount === 'number'
        ? raw.ebookCount
        : Array.isArray(raw.ebooks)
          ? raw.ebooks.length
          : 0,
    ebookFormats: Array.isArray(raw.ebookFormats)
      ? raw.ebookFormats
      : Array.isArray(raw.ebooks)
        ? Array.from(new Set(raw.ebooks.map((e) => e.format).filter(Boolean)))
        : [],
    ebooks: Array.isArray(raw.ebooks) ? raw.ebooks : [],
    readingProgressSummary: raw.readingProgressSummary ?? null,
    ...(raw.activeVersionId !== undefined ? { activeVersionId: raw.activeVersionId } : {}),
    ...(Array.isArray(raw.versions) ? { versions: raw.versions } : {}),
  };
}

export function getNativeOfflineBookDetail(bookId: string): BookDetail | null {
  const bridge = getNativeBridge();
  if (!bridge || !bookId) return null;

  if (typeof bridge.getDownloadedBookJson === 'function') {
    try {
      const raw = bridge.getDownloadedBookJson(bookId);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<BookDetail> | null;
        if (parsed && typeof parsed.id === 'string' && parsed.id) {
          return normalizeNativeOfflineBookDetail(parsed as Partial<BookDetail> & { id: string });
        }
      }
    } catch {
      // Fall through to snapshot fallback
    }
  }

  const snapshot = getNativeDownloadsSnapshot();
  const item = snapshot?.items.find(
    (entry) => entry.bookId === bookId && entry.status === 'downloaded'
  );
  if (!item) return null;

  const tracks: Track[] = (item.tracks ?? []).map((t, idx) => ({
    id: t.id,
    bookId: item.bookId,
    trackIndex: idx,
    filename: t.filename ?? '',
    relativePath: t.filename ?? '',
    fullPath: '',
    title: null,
    durationSec:
      typeof t.durationSec === 'number' && Number.isFinite(t.durationSec) ? t.durationSec : 0,
    sizeBytes: typeof t.sizeBytes === 'number' && Number.isFinite(t.sizeBytes) ? t.sizeBytes : 0,
    mimeType: 'audio/mpeg',
    codec: t.codec ?? null,
    bitrate: null,
    sampleRate: null,
    channels: null,
    fingerprint: '',
    discNumber: null,
    trackNumber: null,
    streamUrl: '',
    downloadUrl: '',
  }));

  return normalizeNativeOfflineBookDetail({
    id: item.bookId,
    libraryId: item.libraryId ?? null,
    title: item.title,
    author: item.author,
    series: item.series ?? null,
    seriesIndex: item.seriesIndex ?? null,
    durationSec: item.durationSec,
    sizeBytes: item.totalBytes,
    coverUrl: item.coverUrl,
    progress: item.progress,
    tracks,
  });
}

export function nativeDownloadBook(bookId: string): boolean {
  const bridge = getNativeBridge();
  if (!bridge || typeof bridge.downloadBook !== 'function') return false;
  bridge.downloadBook(bookId);
  return true;
}

export function nativeRedownloadBook(bookId: string): boolean {
  const bridge = getNativeBridge();
  if (!bridge || typeof bridge.redownloadBook !== 'function') return false;
  bridge.redownloadBook(bookId);
  return true;
}

export function nativeRefreshDownloadedMetadata(bookId: string): boolean {
  const bridge = getNativeBridge();
  if (!bridge || typeof bridge.refreshDownloadedMetadata !== 'function') return false;
  bridge.refreshDownloadedMetadata(bookId);
  return true;
}

export function nativeCancelDownload(bookId: string): boolean {
  const bridge = getNativeBridge();
  if (!bridge || typeof bridge.cancelDownload !== 'function') return false;
  bridge.cancelDownload(bookId);
  return true;
}

export function nativeDeleteDownload(bookId: string): boolean {
  const bridge = getNativeBridge();
  if (!bridge || typeof bridge.deleteDownload !== 'function') return false;
  bridge.deleteDownload(bookId);
  return true;
}

export function nativeSyncOfflineProgress(): boolean {
  const bridge = getNativeBridge();
  if (!bridge || typeof bridge.syncOfflineProgress !== 'function') return false;
  bridge.syncOfflineProgress();
  return true;
}

export function nativeSyncRemoteProgress(): boolean {
  const bridge = getNativeBridge();
  if (!bridge || typeof bridge.syncRemoteProgress !== 'function') return false;
  bridge.syncRemoteProgress();
  return true;
}

export function nativeApplyRemoteProgress(progress: Progress): boolean {
  const bridge = getNativeBridge();
  if (!bridge || typeof bridge.applyRemoteProgress !== 'function') return false;
  bridge.applyRemoteProgress(JSON.stringify(progress));
  return true;
}

export function nativeNotifyBookMetadataUpdated(bookId: string, coverChanged: boolean): boolean {
  const bridge = getNativeBridge();
  if (!bridge || typeof bridge.notifyBookMetadataUpdated !== 'function') return false;
  bridge.notifyBookMetadataUpdated(bookId, coverChanged);
  return true;
}

export function nativeDismissBooksWithoutSync(
  bookIds: string[],
  fallbackCloseActive = false
): boolean {
  const bridge = getNativeBridge();
  if (!bridge) return false;
  const normalized = Array.from(new Set(bookIds.filter((id) => id.trim().length > 0)));
  if (normalized.length === 0) return false;
  if (typeof bridge.dismissBooksWithoutSync === 'function') {
    bridge.dismissBooksWithoutSync(JSON.stringify(normalized));
    return true;
  }
  if (fallbackCloseActive && typeof bridge.closePlayer === 'function') {
    bridge.closePlayer();
    return true;
  }
  return false;
}

export function nativePlayTonePreview(
  event: string,
  preset: string,
  loudnessPercent: number,
  duckPercent = 0
): boolean {
  const bridge = getNativeBridge();
  if (!bridge) return false;
  if (typeof bridge.playTonePreviewWithDucking === 'function') {
    bridge.playTonePreviewWithDucking(event, preset, loudnessPercent, duckPercent);
    return true;
  }
  if (typeof bridge.playTonePreview !== 'function') return false;
  bridge.playTonePreview(event, preset, loudnessPercent);
  return true;
}

export function nativeRefreshAuthDetailed(timeoutMs = 15_000): Promise<NativeAuthRefreshResult> {
  const bridge = getNativeBridge();
  if (!bridge) return Promise.resolve('transient_error');
  ensureNativeCallbacksRegistered();

  const requestId = `refresh_${Date.now()}_${++refreshCounter}`;
  return new Promise<NativeAuthRefreshResult>((resolve) => {
    const timer = setTimeout(() => {
      if (pendingRefreshResolvers.delete(requestId)) {
        resolve('transient_error');
      }
    }, timeoutMs);

    pendingRefreshResolvers.set(requestId, (result) => {
      clearTimeout(timer);
      resolve(result);
    });

    try {
      bridge.refreshAuth(requestId);
    } catch {
      clearTimeout(timer);
      pendingRefreshResolvers.delete(requestId);
      resolve('transient_error');
    }
  });
}

export function nativePlayBook(
  bookId: string,
  trackId: string,
  positionSec: number,
  autoplay: boolean,
  versionId?: string | null
): boolean {
  const bridge = getNativeBridge();
  if (!bridge) return false;
  try {
    if (versionId && typeof bridge.playBookWithVersion === 'function') {
      bridge.playBookWithVersion(bookId, trackId, positionSec, autoplay, versionId);
    } else {
      // COMPAT(android < 1.16.11): fall back to 4-arg playBook when playBookWithVersion is absent.
      bridge.playBook(bookId, trackId, positionSec, autoplay);
    }
    return true;
  } catch {
    return false;
  }
}

export function nativeResetBookAudioOverride(field: string): boolean {
  const bridge = getNativeBridge();
  if (!bridge || typeof bridge.resetBookAudioOverride !== 'function') return false;
  try {
    bridge.resetBookAudioOverride(field);
    return true;
  } catch {
    return false;
  }
}

export function syncNativeAudioLeveling(
  autoNormalizeEnabled: boolean,
  bookLoudnessLufs: number | null | undefined,
  bookTruePeakDb: number | null | undefined
): boolean {
  const bridge = getNativeBridge();
  if (!bridge || typeof bridge.setAudioLeveling !== 'function') return false;
  const safeLufs =
    typeof bookLoudnessLufs === 'number' && Number.isFinite(bookLoudnessLufs)
      ? bookLoudnessLufs
      : Number.NaN;
  const safeTruePeak =
    typeof bookTruePeakDb === 'number' && Number.isFinite(bookTruePeakDb)
      ? bookTruePeakDb
      : Number.NaN;
  try {
    bridge.setAudioLeveling(autoNormalizeEnabled, safeLufs, safeTruePeak);
    return true;
  } catch {
    return false;
  }
}

export function startNativeSsoLogin(slug: string): boolean {
  const bridge = getNativeBridge();
  if (!bridge?.startSsoLogin) return false;
  try {
    bridge.startSsoLogin(slug);
    return true;
  } catch {
    return false;
  }
}

export function canNativeOpenImageExternally(): boolean {
  const bridge = getNativeBridge();
  return Boolean(bridge && typeof bridge.openImageExternally === 'function');
}

export function nativeOpenImageExternally(imageUrl: string, title?: string): boolean {
  const bridge = getNativeBridge();
  if (!bridge || typeof bridge.openImageExternally !== 'function') return false;
  const trimmed = imageUrl.trim();
  if (!trimmed) return false;
  let resolvedUrl = trimmed;
  if (typeof window !== 'undefined' && window.location?.origin) {
    try {
      resolvedUrl = new URL(trimmed, window.location.origin).toString();
    } catch {
      return false;
    }
  }
  try {
    bridge.openImageExternally(resolvedUrl, title ?? '');
    return true;
  } catch {
    return false;
  }
}

ensureNativeCallbacksRegistered();
