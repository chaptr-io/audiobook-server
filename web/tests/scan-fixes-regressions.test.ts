import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { reconcileBookProgress } from '../src/lib/offline-db';

describe('Scan fix regressions (web)', () => {
  it('reconcileBookProgress preserves overallPositionSec for both new and overriding pending progress', () => {
    const pending = {
      bookId: 'book-1',
      trackId: 'track-2',
      positionSec: 30,
      overallPositionSec: 3630,
      isFinished: false,
      updatedAt: '2026-12-26T12:00:00.000Z',
    };

    const withoutServer = reconcileBookProgress(null, pending);
    expect(withoutServer?.overallPositionSec).toBe(3630);

    const withOlderServer = reconcileBookProgress(
      {
        bookId: 'book-1',
        trackId: 'track-1',
        positionSec: 100,
        overallPositionSec: 100,
        isFinished: false,
        finishedAt: null,
        clientUpdatedAt: '2026-12-26T11:00:00.000Z',
        serverUpdatedAt: '2026-12-26T11:00:00.000Z',
      },
      pending
    );
    expect(withOlderServer?.overallPositionSec).toBe(3630);
  });

  it('sw.js sends bookmarkRemaps and bookmark bookIds in OFFLINE_SYNC_COMPLETE', () => {
    const swSource = readFileSync(join(import.meta.dir, '..', 'public', 'sw.js'), 'utf8');
    expect(swSource).toContain('const bookmarkRemaps = [];');
    expect(swSource).toContain('bookmarkRemaps.push({');
    expect(swSource).toContain('...(bookmarkRemaps.length > 0 ? { bookmarkRemaps } : {}),');
  });

  it('PlayerBar renders when isPreviewOnly is true even under native Android chrome', () => {
    const src = readFileSync(
      join(import.meta.dir, '..', 'src', 'components', 'player', 'PlayerBar.tsx'),
      'utf8'
    );
    expect(src).toContain('if (useNativeChrome && !isPreviewOnly)');
  });

  it('BookDetailPage onPlayVersion delegates start position resolution to playBook', () => {
    const src = readFileSync(
      join(import.meta.dir, '..', 'src', 'pages', 'BookDetailPage.tsx'),
      'utf8'
    );
    const match = src.match(
      /onPlayVersion=\{async \(versionId\) => \{[\s\S]*?await player\.playBook\(([\s\S]*?)\);/
    );
    expect(match).not.toBeNull();
    expect(match![1]).not.toContain('trackId:');
    expect(match![1]).not.toContain('positionSec:');
  });

  it('useMediaSessionAndHotkeys guards play/pause handlers with isPlayingRef', () => {
    const src = readFileSync(
      join(import.meta.dir, '..', 'src', 'context', 'player', 'useMediaSessionAndHotkeys.ts'),
      'utf8'
    );
    expect(src).toContain('if (isPlayingRef.current) return;');
    expect(src).toContain('if (!isPlayingRef.current) return;');
  });

  it('useAudioElementEvents EOC onEnded advances next track paused and completes final track', () => {
    const src = readFileSync(
      join(import.meta.dir, '..', 'src', 'context', 'player', 'useAudioElementEvents.ts'),
      'utf8'
    );
    expect(src).toContain(
      "emitPlaybackActivity('play_paused', { pauseReason: 'pause_sleep_timer' })"
    );
    expect(src).toContain('void loadTrackIntoAudio(activeBook, nextIdx, 0, false,');
  });

  it('web-downloads subtracts streamTrackBytes before Blob+IDB fallback retry', () => {
    const src = readFileSync(join(import.meta.dir, '..', 'src', 'lib', 'web-downloads.ts'), 'utf8');
    expect(src).toContain('let streamTrackBytes = 0;');
    expect(src).toContain('bytesDownloaded = Math.max(0, bytesDownloaded - streamTrackBytes);');
  });

  it('NarratorsViews enables duplicate check when BrowseViewMenu opens', () => {
    const src = readFileSync(
      join(import.meta.dir, '..', 'src', 'components', 'library', 'NarratorsViews.tsx'),
      'utf8'
    );
    expect(src).toContain('manageMenuOpen || viewMenuOpen || showMergeDuplicates');
  });
});
