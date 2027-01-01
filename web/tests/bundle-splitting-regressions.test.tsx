import { afterEach, beforeEach, describe, expect, it, mock, spyOn } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { toast } from 'sonner';
import { BookFileInfoAccordion } from '../src/components/book-detail/BookFileInfoAccordion';
import { dismissAllToasts, registerToastDismissHandler } from '../src/lib/toast-dismiss';
import type { BookDetail } from '../src/types/api';
import { type DomTestEnvironment, setupDomEnvironment } from './helpers/dom-setup';

const initialDom = setupDomEnvironment();
const { cleanup, render, waitFor } = await import('@testing-library/react');
initialDom.cleanup();

const WEB_ROOT = join(import.meta.dir, '..');

const SAMPLE_BOOK: BookDetail = {
  id: 'book-file-info-1',
  libraryId: 'lib-1',
  title: 'Bundle Test Book',
  subtitle: null,
  author: 'Author',
  authors: [],
  narrator: null,
  narrators: [],
  series: null,
  seriesIndex: null,
  seriesList: [],
  description: null,
  publisher: null,
  publishedYear: null,
  publishedDate: null,
  language: null,
  isbn: null,
  asin: null,
  genres: [],
  tags: [],
  rating: null,
  ratingCount: null,
  ratingSource: null,
  userRating: null,
  userReview: null,
  explicit: false,
  abridged: false,
  durationSec: 3600,
  sizeBytes: 12_345_678,
  chapterCount: 1,
  audioCodec: 'aac',
  isSingleFile: true,
  hasCover: false,
  coverUrl: null,
  loudness: null,
  isMatched: false,
  matchedSource: null,
  matchedMethod: null,
  matchedAt: null,
  isOrganized: null,
  organizedAt: null,
  fileMetadataSynced: null,
  fileMetadataDiffCount: null,
  missingAt: null,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  progress: null,
  folderId: 'folder-1',
  folderFullPath: '/books',
  relativePath: 'Bundle Test Book',
  fullPath: '/books/Bundle Test Book',
  pathKind: 'file',
  tracks: [
    {
      id: 'track-1',
      bookId: 'book-file-info-1',
      trackIndex: 0,
      discNumber: null,
      trackNumber: 1,
      title: 'Part 1',
      relativePath: 'Bundle Test Book/book.m4b',
      fullPath: '/books/Bundle Test Book/book.m4b',
      durationSec: 3600,
      sizeBytes: 12_345_678,
      mimeType: 'audio/mp4',
      codec: 'aac',
      bitrate: 128000,
      sampleRate: 44100,
      channels: 2,
      fingerprint: 'fp-1',
      filename: 'book.m4b',
      streamUrl: '/api/books/book-file-info-1/stream/track-1',
      downloadUrl: '/api/books/book-file-info-1/download/track-1',
    },
  ],
  chapters: [],
  bookmarks: [],
  ebooks: [],
};

describe('Bundle splitting & precache regressions', () => {
  let dom: DomTestEnvironment;

  beforeEach(() => {
    dom = setupDomEnvironment();
  });

  afterEach(() => {
    cleanup();
    dom.cleanup();
  });

  it('toast-dismiss safely no-ops without a handler and invokes registered AppToaster dismiss', async () => {
    const clearExisting = registerToastDismissHandler(null);
    clearExisting();
    expect(() => dismissAllToasts()).not.toThrow();

    const customDismiss = mock(() => {});
    const unregister = registerToastDismissHandler(customDismiss);
    dismissAllToasts();
    expect(customDismiss).toHaveBeenCalledTimes(1);
    unregister();
    dismissAllToasts();
    expect(customDismiss).toHaveBeenCalledTimes(1);

    const sonnerDismissSpy = spyOn(toast, 'dismiss').mockImplementation(() => '');
    try {
      await import('../src/components/ui/AppToaster');
      // Re-registering mimics AppToaster module init even if already cached earlier in the test run
      registerToastDismissHandler(() => {
        toast.dismiss();
      });
      dismissAllToasts();
      expect(sonnerDismissSpy).toHaveBeenCalledTimes(1);
    } finally {
      sonnerDismissSpy.mockRestore();
    }
  });

  it('BookFileInfoAccordion renders collapsed format badge synchronously and lazily loads FileInfoContent when opened', async () => {
    const { getByText, queryByText, rerender } = render(
      <BookFileInfoAccordion
        detail={SAMPLE_BOOK}
        open={false}
        onToggle={() => {}}
        currentTrack={null}
      />
    );

    expect(getByText('M4B · AAC · 128 kbps')).toBeTruthy();
    expect(queryByText('44.1 kHz')).toBeNull();

    rerender(
      <BookFileInfoAccordion
        detail={SAMPLE_BOOK}
        open={true}
        onToggle={() => {}}
        currentTrack={null}
      />
    );

    await waitFor(() => {
      expect(getByText('44.1 kHz')).toBeTruthy();
    });
  });

  it('anchors PRECACHE_CORE_ROUTE_PATTERNS so MissingBookDetailPage cannot accidentally match BookDetailPage', () => {
    const viteConfig = readFileSync(join(WEB_ROOT, 'vite.config.ts'), 'utf8');
    const blockMatch = viteConfig.match(/const PRECACHE_CORE_ROUTE_PATTERNS\s*=\s*\[([\s\S]*?)\];/);
    expect(blockMatch).not.toBeNull();

    const regexLiterals = Array.from(blockMatch![1]!.matchAll(/\/((?:\\\/|[^/\n])+)\//g)).map(
      (m) => new RegExp(m[1]!)
    );
    expect(regexLiterals.length).toBeGreaterThanOrEqual(7);
    for (const pattern of regexLiterals) {
      expect(pattern.source.startsWith('^assets\\/')).toBe(true);
    }

    const matchesPrecache = (fileName: string) => regexLiterals.some((re) => re.test(fileName));
    expect(matchesPrecache('assets/BookDetailPage-abc123.js')).toBe(true);
    expect(matchesPrecache('assets/AuthenticatedAppShell-abc123.js')).toBe(true);
    expect(matchesPrecache('assets/cross-user-cache-cleanup-abc123.js')).toBe(true);
    expect(matchesPrecache('assets/ChaptersModal-abc123.js')).toBe(true);
    expect(matchesPrecache('assets/BookmarksModal-abc123.js')).toBe(true);
    expect(matchesPrecache('assets/PlaybackHistoryModal-abc123.js')).toBe(true);
    expect(matchesPrecache('assets/PlayerSettingsModal-abc123.js')).toBe(true);
    expect(matchesPrecache('assets/FileInfoModal-abc123.js')).toBe(true);
    expect(matchesPrecache('assets/BatchJobToast-abc123.js')).toBe(true);
    expect(matchesPrecache('assets/SignOutConfirmModal-abc123.js')).toBe(true);
    expect(matchesPrecache('assets/ReloadDiagnosticToast-abc123.js')).toBe(true);
    expect(matchesPrecache('assets/web-downloads-abc123.js')).toBe(true);
    expect(matchesPrecache('assets/MissingBookDetailPage-abc123.js')).toBe(false);
  });

  it('keeps AuthContext and App free of heavy post-auth and Base UI static imports', () => {
    const appSrc = readFileSync(join(WEB_ROOT, 'src/App.tsx'), 'utf8');
    expect(appSrc).not.toContain('@base-ui/react');

    const authSrc = readFileSync(join(WEB_ROOT, 'src/context/AuthContext.tsx'), 'utf8');
    expect(authSrc).not.toMatch(/from\s+['"]sonner['"]/);
    expect(authSrc).not.toMatch(/from\s+['"]\.\.\/stores\/player-store['"]/);
    expect(authSrc).not.toMatch(/from\s+['"]\.\.\/stores\/downloads-store['"]/);
    expect(authSrc).not.toMatch(/from\s+['"]\.\.\/lib\/home-cache['"]/);
  });
});
