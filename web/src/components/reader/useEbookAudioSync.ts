import {
  type Dispatch,
  type RefObject,
  type SetStateAction,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { api } from '../../lib/api';
import { buildBookTimeline } from '../../lib/chapters';
import {
  type EbookAlignmentMapV1,
  findCueAtTime,
  resolveCueDomRange,
} from '../../lib/ebook-alignment';
import {
  audioPositionToEbookTarget,
  ebookPositionToAudioTarget,
  type EbookSyncTarget,
  type EpubStructure,
  hasMeaningfulSyncDrift,
  matchEbookAndAudioChapters,
  type ReadingPositionSnapshot,
} from '../../lib/ebook-sync';
import type { ReaderSettingsValue } from '../../lib/reader-settings';
import type { BookDetail } from '../../types/api';
import { showFeedbackSonnerToast } from '../ui/AppToaster';
import type { PdfReaderHandle } from './PdfReaderView';

interface JumpableFoliateView {
  goTo: (target: string | number | { fraction: number }) => Promise<void>;
  goToFraction: (fraction: number) => Promise<void>;
  renderer?: {
    goTo?: (target: {
      index: number;
      anchor?: (doc: Document) => Range | Element | null;
    }) => Promise<void>;
  };
}

export function shouldAutoSyncOnOpen(params: {
  autoSync: ReaderSettingsValue['autoSync'];
  loading: boolean;
  hasAudioTracks: boolean;
  readingPos: ReadingPositionSnapshot | null;
  audioTargetFraction: number | null;
  alreadyAttempted: boolean;
  showSyncBanner: boolean;
}): 'skip' | 'mark-attempted' | 'jump' {
  if (params.autoSync === 'off') return 'skip';
  if (
    params.loading ||
    !params.hasAudioTracks ||
    !params.readingPos ||
    params.audioTargetFraction === null
  ) {
    return 'skip';
  }
  if (params.alreadyAttempted || !params.showSyncBanner) return 'skip';

  const audioAhead = params.audioTargetFraction > params.readingPos.fraction + 0.005;
  if (params.autoSync === 'forward' && !audioAhead) {
    return 'mark-attempted';
  }
  return 'jump';
}

export function resolveFallbackAudioJumpTarget(
  target: Pick<EbookSyncTarget, 'method' | 'epubHref' | 'chapterFraction' | 'overallFraction'>
): { kind: 'href'; href: string } | { kind: 'fraction'; fraction: number } {
  if (target.method === 'chapter' && target.epubHref && (target.chapterFraction ?? 0) <= 0.05) {
    return { kind: 'href', href: target.epubHref };
  }
  return { kind: 'fraction', fraction: target.overallFraction };
}

export function useEbookAudioSync({
  bookId,
  book,
  activeEbookId,
  loading,
  epubStructure,
  readingPos,
  autoSync,
  alignment,
  followAudio,
  setFollowAudio,
  overallTime,
  currentPlayerBookId,
  isPlaying,
  playBook,
  seekOverall,
  togglePlay,
  pdfRef,
  viewRef,
}: {
  bookId: string | undefined;
  book: BookDetail | null;
  activeEbookId: string | null;
  loading: boolean;
  epubStructure: EpubStructure;
  readingPos: ReadingPositionSnapshot | null;
  autoSync: ReaderSettingsValue['autoSync'];
  alignment: EbookAlignmentMapV1 | null;
  followAudio: boolean;
  setFollowAudio: Dispatch<SetStateAction<boolean>>;
  overallTime: number;
  currentPlayerBookId: string | null;
  isPlaying: boolean;
  playBook: (
    bookId: string,
    opts?: { autoplay?: boolean; positionSec?: number }
  ) => Promise<void> | void;
  seekOverall: (sec: number) => void;
  togglePlay: () => Promise<void> | void;
  pdfRef: RefObject<PdfReaderHandle | null>;
  viewRef: RefObject<JumpableFoliateView | null>;
}) {
  const [syncBannerDismissed, setSyncBannerDismissed] = useState(false);
  const [syncingAudio, setSyncingAudio] = useState(false);
  const autoJumpedOnOpenRef = useRef(false);

  useEffect(() => {
    autoJumpedOnOpenRef.current = false;
  }, [bookId, activeEbookId]);

  const hasAudioTracks = Boolean(book && book.tracks.length > 0);
  const audioTimeline = useMemo(
    () => (book && book.tracks.length > 0 ? buildBookTimeline(book) : null),
    [book]
  );

  const isCurrentAudioBook = Boolean(book && currentPlayerBookId === book.id);

  const currentAudioOverallSec = useMemo(() => {
    if (!book) return 0;
    if (isCurrentAudioBook) return overallTime;
    return book.progress?.overallPositionSec ?? book.progress?.positionSec ?? 0;
  }, [book, isCurrentAudioBook, overallTime]);

  const chapterMatchMap = useMemo(() => {
    if (!audioTimeline) {
      return { audioToEpub: new Map<number, number>(), epubToAudio: new Map<number, number>() };
    }
    return matchEbookAndAudioChapters(audioTimeline.chapters, epubStructure.chapters);
  }, [audioTimeline, epubStructure.chapters]);

  const matchedAudioChapterIndexes = useMemo(
    () => new Set(chapterMatchMap.epubToAudio.keys()),
    [chapterMatchMap]
  );

  const audioTargetInEbook = useMemo(() => {
    if (!audioTimeline || epubStructure.chapters.length === 0) return null;
    return audioPositionToEbookTarget(currentAudioOverallSec, audioTimeline, epubStructure);
  }, [audioTimeline, currentAudioOverallSec, epubStructure]);

  const showSyncBanner = useMemo(() => {
    if (syncBannerDismissed || !audioTimeline || !audioTargetInEbook) return false;
    return hasMeaningfulSyncDrift(readingPos, currentAudioOverallSec, audioTimeline, epubStructure);
  }, [
    syncBannerDismissed,
    audioTimeline,
    audioTargetInEbook,
    readingPos,
    currentAudioOverallSec,
    epubStructure,
  ]);

  const handleJumpToAudioPosition = useCallback(async () => {
    if (pdfRef.current && audioTargetInEbook) {
      pdfRef.current.goToFraction(audioTargetInEbook.overallFraction);
      setSyncBannerDismissed(true);
      showFeedbackSonnerToast({
        title: 'Synced to audio position',
        description: audioTargetInEbook.label,
        tone: 'success',
      });
      return;
    }
    if (!viewRef.current) return;
    try {
      const exactCue = alignment ? findCueAtTime(alignment.cues, currentAudioOverallSec) : null;
      if (exactCue && typeof viewRef.current.renderer?.goTo === 'function') {
        await viewRef.current.renderer.goTo({
          index: exactCue.spineIndex,
          anchor: (targetDoc) => resolveCueDomRange(targetDoc, exactCue),
        });
        setSyncBannerDismissed(true);
        showFeedbackSonnerToast({
          title: 'Synced to exact sentence',
          description: exactCue.text.slice(0, 72),
          tone: 'success',
        });
        return;
      }
      if (!audioTargetInEbook) return;
      const jump = resolveFallbackAudioJumpTarget(audioTargetInEbook);
      if (jump.kind === 'href') {
        await viewRef.current.goTo(jump.href);
      } else {
        await viewRef.current.goToFraction(jump.fraction);
      }
      setSyncBannerDismissed(true);
      showFeedbackSonnerToast({
        title: 'Synced to audio position',
        description: audioTargetInEbook.label,
        tone: 'success',
      });
    } catch {
      showFeedbackSonnerToast({
        title: 'Could not jump to audio position',
        tone: 'error',
      });
    }
  }, [alignment, currentAudioOverallSec, audioTargetInEbook, pdfRef, viewRef]);

  // Auto-sync on open when user enabled Forward Auto or Always Auto
  useEffect(() => {
    const decision = shouldAutoSyncOnOpen({
      autoSync,
      loading,
      hasAudioTracks,
      readingPos,
      audioTargetFraction: audioTargetInEbook?.overallFraction ?? null,
      alreadyAttempted: autoJumpedOnOpenRef.current,
      showSyncBanner,
    });
    if (decision === 'skip') return;
    autoJumpedOnOpenRef.current = true;
    if (decision === 'jump') {
      void handleJumpToAudioPosition();
    }
  }, [
    audioTargetInEbook,
    autoSync,
    handleJumpToAudioPosition,
    hasAudioTracks,
    loading,
    readingPos,
    showSyncBanner,
  ]);

  const handleToggleFollowAudio = useCallback(() => {
    const next = !followAudio;
    setFollowAudio(next);
    showFeedbackSonnerToast({
      id: 'ebook-follow-audio',
      title: next ? 'Follow Audio on' : 'Follow Audio off',
      description: next
        ? 'Pages will turn automatically to follow the spoken sentence during playback.'
        : 'Pages stay where you leave them so you can browse freely while listening.',
      tone: next ? 'success' : 'info',
    });
  }, [followAudio, setFollowAudio]);

  const handlePushReadingToAudio = useCallback(async () => {
    if (!book || !audioTimeline || !readingPos) return;
    setSyncingAudio(true);
    try {
      const target = ebookPositionToAudioTarget(readingPos, audioTimeline, epubStructure);
      if (isCurrentAudioBook) {
        seekOverall(target.overallPositionSec);
      } else {
        await api.putProgress(book.id, {
          positionSec: target.overallPositionSec,
          overallPositionSec: target.overallPositionSec,
          isFinished: false,
          updatedAt: new Date().toISOString(),
        });
      }
      setSyncBannerDismissed(true);
      showFeedbackSonnerToast({
        title: 'Audio position updated',
        description: target.label,
        tone: 'success',
      });
    } catch {
      showFeedbackSonnerToast({
        title: 'Failed to update audio position',
        tone: 'error',
      });
    } finally {
      setSyncingAudio(false);
    }
  }, [book, audioTimeline, readingPos, epubStructure, isCurrentAudioBook, seekOverall]);

  const handleToggleAudio = useCallback(() => {
    if (!book) return;
    if (isCurrentAudioBook) {
      void togglePlay();
    } else {
      void playBook(book.id, { autoplay: true });
    }
  }, [book, isCurrentAudioBook, playBook, togglePlay]);

  const dismissSyncBanner = useCallback(() => {
    setSyncBannerDismissed(true);
  }, []);

  return {
    hasAudioTracks,
    audioTimeline,
    isCurrentAudioBook,
    matchedAudioChapterIndexes,
    audioTargetInEbook,
    showSyncBanner,
    syncingAudio,
    isAudioPlaying: isCurrentAudioBook && isPlaying,
    dismissSyncBanner,
    handleJumpToAudioPosition,
    handleToggleFollowAudio,
    handlePushReadingToAudio,
    handleToggleAudio,
  };
}
