import { type MutableRefObject, useEffect, useRef } from 'react';
import type { PlaybackActivityPauseReason } from '../../lib/api/activity';
import type { TimelineChapter } from '../../lib/chapters';
import { buildCoverUrl } from '../../lib/cover-url';
import { isEbookReaderPathname } from '../../lib/library-routes';
import type { BookDetail, Chapter, PlaybackPositionHistoryReason, Track } from '../../types/api';
import type { StoredPlayerPreferences } from './preferences';

interface UseMediaSessionAndHotkeysParams {
  book: BookDetail | null;
  bookRef: MutableRefObject<BookDetail | null>;
  coverVersion: number;
  currentTrack: Track | null;
  activeChapter: Chapter | null;
  activeTimelineChapter: TimelineChapter | null;
  isPlayingRef: MutableRefObject<boolean>;
  prefs: StoredPlayerPreferences;
  prefsRef: MutableRefObject<StoredPlayerPreferences>;
  skip: (deltaSec: number) => void;
  togglePlay: () => Promise<void>;
  pendingPlayReasonRef: MutableRefObject<PlaybackPositionHistoryReason | null>;
  pendingPauseReasonRef: MutableRefObject<PlaybackActivityPauseReason | null>;
}

export function useMediaSessionAndHotkeys({
  book,
  bookRef,
  coverVersion,
  currentTrack,
  activeChapter,
  activeTimelineChapter,
  isPlayingRef,
  prefs,
  prefsRef,
  skip,
  togglePlay,
  pendingPlayReasonRef,
  pendingPauseReasonRef,
}: UseMediaSessionAndHotkeysParams) {
  const lastMediaSessionPauseMsRef = useRef<number | null>(null);

  // Browser Media Session integration (hardware keys + OS lock screen)
  const bookId = book?.id ?? null;
  const bookTitle = book?.title ?? null;
  const bookAuthor = book?.author ?? null;
  const bookCoverUrl = book?.coverUrl ?? null;
  const activeTimelineTitle = activeTimelineChapter?.title ?? null;
  const activeChapterTitle = activeChapter?.title ?? null;
  const currentTrackTitle = currentTrack?.title ?? null;

  useEffect(() => {
    if (!('mediaSession' in navigator)) return;
    const clearMediaSession = () => {
      navigator.mediaSession.metadata = null;
      const actions: MediaSessionAction[] = [
        'play',
        'pause',
        'seekbackward',
        'seekforward',
        'previoustrack',
        'nexttrack',
      ];
      for (const action of actions) {
        try {
          navigator.mediaSession.setActionHandler(action, null);
        } catch {
          // Ignore unsupported MediaSession action on older browsers.
        }
      }
    };

    if (!bookId || !bookTitle) {
      clearMediaSession();
      return;
    }

    navigator.mediaSession.metadata = new MediaMetadata({
      title: activeTimelineTitle ?? activeChapterTitle ?? currentTrackTitle ?? bookTitle,
      artist: bookAuthor ?? 'Unknown Author',
      album: bookTitle,
      artwork: bookCoverUrl
        ? [
            {
              src:
                buildCoverUrl(bookCoverUrl, { version: coverVersion, size: 'thumb' }) ??
                bookCoverUrl,
              sizes: '500x500',
            },
          ]
        : [],
    });

    navigator.mediaSession.setActionHandler('play', () => {
      if (isPlayingRef.current) return;
      const lastPauseMs = lastMediaSessionPauseMsRef.current;
      lastMediaSessionPauseMsRef.current = null;
      if (lastPauseMs !== null && Date.now() - lastPauseMs <= 600) {
        skip(-prefs.rewindSec);
      }
      pendingPlayReasonRef.current = 'resume_media_button';
      pendingPauseReasonRef.current = 'pause_media_button';
      void togglePlay();
    });
    navigator.mediaSession.setActionHandler('pause', () => {
      if (!isPlayingRef.current) return;
      lastMediaSessionPauseMsRef.current = Date.now();
      pendingPlayReasonRef.current = 'resume_media_button';
      pendingPauseReasonRef.current = 'pause_media_button';
      void togglePlay();
    });
    navigator.mediaSession.setActionHandler('seekbackward', () => skip(-prefs.rewindSec));
    navigator.mediaSession.setActionHandler('seekforward', () => skip(prefs.forwardSec));
    navigator.mediaSession.setActionHandler('previoustrack', () => skip(-prefs.rewindSec));
    navigator.mediaSession.setActionHandler('nexttrack', () => skip(prefs.forwardSec));

    return () => {
      clearMediaSession();
    };
  }, [
    activeChapterTitle,
    activeTimelineTitle,
    bookAuthor,
    bookCoverUrl,
    bookId,
    bookTitle,
    coverVersion,
    currentTrackTitle,
    prefs.forwardSec,
    prefs.rewindSec,
    pendingPauseReasonRef,
    pendingPlayReasonRef,
    skip,
    togglePlay,
  ]);

  // Global keyboard shortcuts (Space, Left/Right arrows)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!bookRef.current) return;
      if (e.altKey || e.ctrlKey || e.metaKey) return;
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      if (
        tag === 'input' ||
        tag === 'textarea' ||
        tag === 'select' ||
        target?.isContentEditable ||
        target?.closest(
          'button, a, summary, [role="button"], [role="slider"], [role="tab"], [role="menuitem"], [role="switch"], [role="checkbox"], [role="listbox"]'
        )
      ) {
        return;
      }

      const isEbookReaderRoute = isEbookReaderPathname(window.location.pathname);

      if (e.code === 'Space') {
        e.preventDefault();
        pendingPlayReasonRef.current = 'resume_keyboard';
        pendingPauseReasonRef.current = 'pause_keyboard';
        void togglePlay();
      } else if (e.code === 'ArrowLeft' && !isEbookReaderRoute) {
        e.preventDefault();
        skip(-prefsRef.current.rewindSec);
      } else if (e.code === 'ArrowRight' && !isEbookReaderRoute) {
        e.preventDefault();
        skip(prefsRef.current.forwardSec);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [bookRef, pendingPauseReasonRef, pendingPlayReasonRef, prefsRef, skip, togglePlay]);
}
