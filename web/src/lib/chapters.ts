import type { BookDetail, Bookmark, Progress, Track } from '../types/api';

export interface TimelineChapter {
  id: string;
  index: number;
  title: string;
  trackId: string;
  trackIndex: number;
  trackStartSec: number;
  trackEndSec: number;
  bookStartSec: number;
  bookEndSec: number;
  durationSec: number;
  source: 'chapter' | 'track';
}

export interface BookTimeline {
  tracks: Track[];
  trackOffsets: number[];
  totalDurationSec: number;
  chapters: TimelineChapter[];
  hasSelectableChapters: boolean;
  chapterSource: 'chapter' | 'track' | 'none';
}

export interface ResolvedBookPosition {
  trackIndex: number;
  trackId: string;
  trackPositionSec: number;
  overallSec: number;
}

export interface ResolvedProgressTarget {
  trackIndex: number;
  trackId: string;
  positionSec: number;
  wasRemapped: boolean;
}

export interface ScrubberTick {
  id: string;
  title: string;
  pct: number;
}

export interface ScrubberBookmarkMarker {
  bookmark: Bookmark;
  pct: number;
}

export interface ScrubberState {
  mode: 'chapter' | 'book';
  min: number;
  max: number;
  value: number;
  remaining: number;
  percent: number;
  overallTime: number;
  overallDuration: number;
  rangeStartSec: number;
  rangeEndSec: number;
  chapterTicks: ScrubberTick[];
  toTargetOverallSec: (sliderValue: number) => number;
}

export interface PrevChapterTarget {
  kind: 'restart' | 'previous';
  chapter: TimelineChapter;
}

export const PREV_CHAPTER_RESTART_THRESHOLD_SEC = 5;
const CHAPTER_START_TOLERANCE_SEC = 0.1;
const AUDIO_EXT_RE = /\.(mp3|m4b|m4a|ogg|opus|flac|wav|aac|wma)$/i;
const TRACK_CHAPTER_KEYWORD_RE =
  /^(chapter|ch\.?|part|pt\.?|track|trk\.?|disc|disk|cd|section|sec\.?|episode|ep\.?|prologue|epilogue|intro|introduction|outro|appendix|interlude)\b/i;
const LEADING_ZEROS_LABEL_RE =
  /^(chapter|ch\.?|part|pt\.?|track|trk\.?|disc|disk|cd|section|sec\.?|episode|ep\.?)\s+0+(\d+)\b/i;
const TRAILING_NUMBER_RE = /^(.+?)\s+(\d+)$/;
const PURE_DIGITS_RE = /^\d+$/;
const EDGE_SEPARATORS_RE = /^[\s\-–—:|_]+|[\s\-–—:|_]+$/g;

export function stripAudioExtension(filename: string): string {
  return filename.replace(AUDIO_EXT_RE, '').trim();
}

function normalizeForComparison(value: string): string {
  return value.trim().replace(/\s+/g, ' ').toLowerCase();
}

function findLongestCommonPrefix(values: string[]): string {
  if (values.length < 2) return '';
  const first = values[0]!;
  let len = first.length;
  for (let i = 1; i < values.length; i++) {
    const cur = values[i]!;
    len = Math.min(len, cur.length);
    let j = 0;
    while (j < len && first[j]!.toLowerCase() === cur[j]!.toLowerCase()) {
      j++;
    }
    len = j;
    if (len === 0) return '';
  }
  return first.slice(0, len);
}

function findLongestCommonSuffix(values: string[]): string {
  if (values.length < 2) return '';
  const first = values[0]!;
  let len = first.length;
  for (let i = 1; i < values.length; i++) {
    const cur = values[i]!;
    len = Math.min(len, cur.length);
    let j = 0;
    while (
      j < len &&
      first[first.length - 1 - j]!.toLowerCase() === cur[cur.length - 1 - j]!.toLowerCase()
    ) {
      j++;
    }
    len = j;
    if (len === 0) return '';
  }
  return first.slice(first.length - len);
}

function findLastPrefixSeparatorEnd(prefix: string): number {
  const sepRe = /(?:\s*[-–—:|]\s+|\s+[-–—:|]\s*|_+|\.\s+)/g;
  let lastEnd = 0;
  for (const match of prefix.matchAll(sepRe)) {
    const idx = match.index ?? 0;
    if (idx > 0) {
      lastEnd = idx + match[0].length;
    }
  }
  return lastEnd;
}

function findFirstSuffixSeparatorStart(suffix: string): number {
  const sepRe = /(?:\s+[-–—:|]\s*|\s*[-–—:|]\s+|_+)/;
  const match = sepRe.exec(suffix);
  if (!match || match.index === undefined) return -1;
  return match.index;
}

/**
 * Resolves clean display titles for synthesized track-chapters on multi-track books
 * without explicit chapters. Discards repeated book-title ID3 tags, strips shared
 * book/series filename prefixes and suffixes, and normalizes bare track numbers.
 */
export function resolveFallbackTrackTitles(
  tracks: ReadonlyArray<Pick<Track, 'title' | 'filename'>>,
  bookTitle?: string | null
): string[] {
  if (tracks.length === 0) return [];

  const nonBlankTitles = tracks.map((t) => t.title?.trim() ?? '').filter((t) => t.length > 0);
  const uniqueNormalizedTitles = new Set(nonBlankTitles.map(normalizeForComparison));
  const normalizedBookTitle = bookTitle ? normalizeForComparison(bookTitle) : '';
  const titlesAreUseless =
    nonBlankTitles.length === 0 ||
    (nonBlankTitles.length > 1 && uniqueNormalizedTitles.size <= 1) ||
    (normalizedBookTitle.length > 0 &&
      nonBlankTitles.every((t) => normalizeForComparison(t) === normalizedBookTitle));

  let labels = tracks.map((t) => {
    const raw = titlesAreUseless
      ? stripAudioExtension(t.filename)
      : t.title?.trim() || stripAudioExtension(t.filename);
    return raw.trim();
  });

  if (labels.length > 1 && labels.every((l) => l.length > 0)) {
    // 1. Strip shared separator-delimited prefix (e.g. "Series 05 - Book Title - ")
    const lcp = findLongestCommonPrefix(labels);
    const prefixCut = findLastPrefixSeparatorEnd(lcp);
    if (prefixCut > 0) {
      const prefixHead = lcp.slice(0, prefixCut).replace(EDGE_SEPARATORS_RE, '').trim();
      if (prefixHead.length > 0 && !TRACK_CHAPTER_KEYWORD_RE.test(prefixHead)) {
        const stripped = labels.map((l) => l.slice(prefixCut).trim());
        if (stripped.every((s) => s.length > 0)) {
          labels = stripped;
        }
      }
    }

    // 2. Strip shared non-keyword prefix before pure trailing numbers (e.g. "Death World 01")
    const trailingMatches = labels.map((l) => TRAILING_NUMBER_RE.exec(l));
    if (trailingMatches.every((m) => m !== null)) {
      const firstHead = normalizeForComparison(trailingMatches[0]![1]!);
      if (
        firstHead.length > 0 &&
        !TRACK_CHAPTER_KEYWORD_RE.test(firstHead) &&
        trailingMatches.every((m) => normalizeForComparison(m![1]!) === firstHead)
      ) {
        labels = trailingMatches.map((m) => m![2]!);
      }
    }

    // 3. Strip shared separator-delimited suffix (e.g. " - Book Title")
    const lcs = findLongestCommonSuffix(labels);
    const suffixStart = findFirstSuffixSeparatorStart(lcs);
    if (suffixStart >= 0) {
      const suffixLen = lcs.length - suffixStart;
      if (suffixLen > 0) {
        const stripped = labels.map((l) => l.slice(0, l.length - suffixLen).trim());
        if (stripped.every((s) => s.length > 0)) {
          labels = stripped;
        }
      }
    }
  }

  return labels.map((raw, idx) => {
    const cleaned = raw.replace(EDGE_SEPARATORS_RE, '').trim();
    if (!cleaned) return `Chapter ${idx + 1}`;
    if (PURE_DIGITS_RE.test(cleaned)) {
      const parsed = Number.parseInt(cleaned, 10);
      return Number.isFinite(parsed) ? `Chapter ${parsed}` : `Chapter ${idx + 1}`;
    }
    return cleaned.replace(
      LEADING_ZEROS_LABEL_RE,
      (_, keyword: string, digits: string) => `${keyword} ${Number.parseInt(digits, 10)}`
    );
  });
}

/**
 * Formats a chapter's duration concisely like "19s", "14m 25s", "11m", or "1h 5m".
 */
export function formatChapterDuration(totalSec: number): string {
  if (!Number.isFinite(totalSec) || totalSec <= 0) return '0s';
  const rounded = Math.round(totalSec);
  const hours = Math.floor(rounded / 3600);
  const mins = Math.floor((rounded % 3600) / 60);
  const secs = rounded % 60;

  if (hours > 0) {
    if (mins > 0) return `${hours}h ${mins}m`;
    if (secs > 0) return `${hours}h ${secs}s`;
    return `${hours}h`;
  }
  if (mins > 0) {
    return secs > 0 ? `${mins}m ${secs}s` : `${mins}m`;
  }
  return `${secs}s`;
}

/**
 * Builds a unified chronological timeline for an audiobook:
 * - Uses embedded chapters when present (converting track-local offsets to book-global times).
 * - Falls back to treating each audio track as a chapter on multi-track books without chapters.
 */
export function buildBookTimeline(
  book:
    | (Pick<BookDetail, 'tracks' | 'chapters' | 'durationSec'> & { title?: string })
    | null
    | undefined
): BookTimeline {
  if (!book) {
    return {
      tracks: [],
      trackOffsets: [],
      totalDurationSec: 0,
      chapters: [],
      hasSelectableChapters: false,
      chapterSource: 'none',
    };
  }

  const tracks = book.tracks;
  const trackOffsets: number[] = [];
  const trackIndexById = new Map<string, number>();
  let acc = 0;

  for (let i = 0; i < tracks.length; i++) {
    const t = tracks[i]!;
    trackOffsets.push(acc);
    trackIndexById.set(t.id, i);
    acc += Math.max(0, t.durationSec || 0);
  }

  const totalDurationSec = acc > 0 ? acc : Math.max(0, book.durationSec || 0);

  if (book.chapters.length > 0) {
    const orderedEmbedded = book.chapters
      .filter((ch) => trackIndexById.has(ch.trackId))
      .slice()
      .sort((a, b) => {
        const trackDiff =
          (trackIndexById.get(a.trackId) ?? 0) - (trackIndexById.get(b.trackId) ?? 0);
        if (trackDiff !== 0) return trackDiff;
        if (a.chapterIndex !== b.chapterIndex) return a.chapterIndex - b.chapterIndex;
        return a.startSec - b.startSec;
      });

    const timelineChapters: TimelineChapter[] = orderedEmbedded.map((ch, idx) => {
      const trackIndex = trackIndexById.get(ch.trackId)!;
      const track = tracks[trackIndex]!;
      const trackOffset = trackOffsets[trackIndex] ?? 0;
      const trackStartSec = Math.max(0, ch.startSec);

      let trackEndSec = ch.endSec;
      if (!Number.isFinite(trackEndSec) || trackEndSec <= trackStartSec) {
        const nextSameTrack = orderedEmbedded[idx + 1];
        if (
          nextSameTrack &&
          nextSameTrack.trackId === ch.trackId &&
          nextSameTrack.startSec > trackStartSec
        ) {
          trackEndSec = nextSameTrack.startSec;
        } else {
          trackEndSec = Math.max(trackStartSec, track.durationSec || 0);
        }
      }

      const bookStartSec = trackOffset + trackStartSec;
      let bookEndSec = trackOffset + Math.max(trackStartSec, trackEndSec);

      const nextEmbedded = orderedEmbedded[idx + 1];
      if (nextEmbedded) {
        const nextTrackIndex = trackIndexById.get(nextEmbedded.trackId)!;
        const nextTrackOffset = trackOffsets[nextTrackIndex] ?? 0;
        const nextBookStartSec = nextTrackOffset + Math.max(0, nextEmbedded.startSec);
        if (nextBookStartSec > bookEndSec) {
          bookEndSec = nextBookStartSec;
        }
      } else if (totalDurationSec > bookEndSec && trackEndSec >= (track.durationSec || 0) - 0.5) {
        bookEndSec = totalDurationSec;
      }

      return {
        id: ch.id,
        index: idx,
        title: ch.title || `Chapter ${idx + 1}`,
        trackId: ch.trackId,
        trackIndex,
        trackStartSec,
        trackEndSec: Math.max(trackStartSec, trackEndSec),
        bookStartSec,
        bookEndSec,
        durationSec: Math.max(0, bookEndSec - bookStartSec),
        source: 'chapter',
      };
    });

    return {
      tracks,
      trackOffsets,
      totalDurationSec,
      chapters: timelineChapters,
      hasSelectableChapters: timelineChapters.length > 0,
      chapterSource: timelineChapters.length > 0 ? 'chapter' : 'none',
    };
  }

  if (tracks.length > 1) {
    const resolvedTitles = resolveFallbackTrackTitles(tracks, book.title);
    const trackChapters: TimelineChapter[] = tracks.map((t, idx) => {
      const dur = Math.max(0, t.durationSec || 0);
      const bookStartSec = trackOffsets[idx] ?? 0;
      const label = resolvedTitles[idx] || `Chapter ${idx + 1}`;
      return {
        id: t.id,
        index: idx,
        title: label,
        trackId: t.id,
        trackIndex: idx,
        trackStartSec: 0,
        trackEndSec: dur,
        bookStartSec,
        bookEndSec: bookStartSec + dur,
        durationSec: dur,
        source: 'track',
      };
    });

    return {
      tracks,
      trackOffsets,
      totalDurationSec,
      chapters: trackChapters,
      hasSelectableChapters: true,
      chapterSource: 'track',
    };
  }

  return {
    tracks,
    trackOffsets,
    totalDurationSec,
    chapters: [],
    hasSelectableChapters: false,
    chapterSource: 'none',
  };
}

function binarySearchTimelineChapterIndex(chapters: TimelineChapter[], overallSec: number): number {
  const threshold = overallSec + CHAPTER_START_TOLERANCE_SEC;
  let lo = 0;
  let hi = chapters.length - 1;
  let ans = 0;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    if (chapters[mid]!.bookStartSec <= threshold) {
      ans = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return ans;
}

/**
 * Finds the active timeline chapter (and its global index) for a given track and track-local time.
 */
export function findActiveTimelineChapter(
  timeline: BookTimeline,
  trackId: string | null | undefined,
  trackPositionSec: number
): { chapter: TimelineChapter | null; index: number } {
  if (!trackId || timeline.chapters.length === 0) {
    return { chapter: null, index: -1 };
  }

  const trackIdx = timeline.tracks.findIndex((t) => t.id === trackId);
  if (trackIdx === -1) {
    return { chapter: null, index: -1 };
  }

  const overallSec = (timeline.trackOffsets[trackIdx] ?? 0) + Math.max(0, trackPositionSec);
  const index = binarySearchTimelineChapterIndex(timeline.chapters, overallSec);
  return { chapter: timeline.chapters[index]!, index };
}

/**
 * Finds the timeline chapter containing a given book-global timestamp.
 */
export function findChapterAtOverallTime(
  timeline: BookTimeline,
  overallSec: number
): TimelineChapter | null {
  if (timeline.chapters.length === 0) return null;
  const clamped = Math.max(0, overallSec);
  const index = binarySearchTimelineChapterIndex(timeline.chapters, clamped);
  return timeline.chapters[index] ?? null;
}

/**
 * Maps a book-global timestamp to the corresponding track index and track-local position.
 */
export function resolveBookPosition(
  tracks: Track[],
  overallSec: number,
  fallbackTotalDuration = 0
): ResolvedBookPosition | null {
  if (tracks.length === 0) return null;

  const tracksTotal = tracks.reduce((sum, t) => sum + Math.max(0, t.durationSec || 0), 0);
  const maxDuration = tracksTotal > 0 ? tracksTotal : Math.max(0, fallbackTotalDuration);
  const clampedOverall =
    maxDuration > 0 ? Math.max(0, Math.min(overallSec, maxDuration)) : Math.max(0, overallSec);

  let elapsed = 0;
  for (let i = 0; i < tracks.length; i++) {
    const track = tracks[i]!;
    const dur = Math.max(0, track.durationSec || 0);
    const isLast = i === tracks.length - 1;
    if (clampedOverall < elapsed + dur || isLast) {
      const localPos = Math.max(0, clampedOverall - elapsed);
      return {
        trackIndex: i,
        trackId: track.id,
        trackPositionSec: dur > 0 ? Math.min(localPos, dur) : localPos,
        overallSec: clampedOverall,
      };
    }
    elapsed += dur;
  }

  const lastIdx = tracks.length - 1;
  const last = tracks[lastIdx]!;
  return {
    trackIndex: lastIdx,
    trackId: last.id,
    trackPositionSec: Math.max(0, last.durationSec || 0),
    overallSec: clampedOverall,
  };
}

/**
 * Resolves a Progress record (which may reference a trackId from another book version,
 * e.g. a converted single-file M4B vs. a locally downloaded multi-track MP3) onto `tracks`.
 * When `trackId` is not present in `tracks`, maps `overallPositionSec` (falling back to
 * `positionSec`) across `tracks` instead of dumping the raw timestamp onto track 0.
 */
export function resolveProgressForTracks(
  tracks: Track[],
  progress: Pick<Progress, 'trackId' | 'positionSec' | 'overallPositionSec'>,
  fallbackTotalDuration = 0
): ResolvedProgressTarget {
  const rawPos = Math.max(0, Number.isFinite(progress.positionSec) ? progress.positionSec : 0);
  if (tracks.length === 0) {
    return {
      trackIndex: 0,
      trackId: progress.trackId ?? '',
      positionSec: rawPos,
      wasRemapped: false,
    };
  }

  if (progress.trackId) {
    const idx = tracks.findIndex((t) => t.id === progress.trackId);
    if (idx !== -1) {
      const track = tracks[idx]!;
      const dur = Math.max(0, track.durationSec || 0);
      return {
        trackIndex: idx,
        trackId: track.id,
        positionSec: dur > 0 ? Math.min(rawPos, dur) : rawPos,
        wasRemapped: false,
      };
    }

    const overallTarget =
      typeof progress.overallPositionSec === 'number' &&
      Number.isFinite(progress.overallPositionSec) &&
      progress.overallPositionSec >= 0
        ? progress.overallPositionSec
        : rawPos;
    const mapped = resolveBookPosition(tracks, overallTarget, fallbackTotalDuration);
    if (mapped) {
      return {
        trackIndex: mapped.trackIndex,
        trackId: mapped.trackId,
        positionSec: mapped.trackPositionSec,
        wasRemapped: true,
      };
    }
  }

  const overallFallback =
    typeof progress.overallPositionSec === 'number' &&
    Number.isFinite(progress.overallPositionSec) &&
    progress.overallPositionSec > 0
      ? progress.overallPositionSec
      : rawPos;
  const firstTrack = tracks[0]!;
  const firstDur = Math.max(0, firstTrack.durationSec || 0);
  if (overallFallback > 0 && tracks.length > 1 && firstDur > 0 && overallFallback > firstDur) {
    const mapped = resolveBookPosition(tracks, overallFallback, fallbackTotalDuration);
    if (mapped) {
      return {
        trackIndex: mapped.trackIndex,
        trackId: mapped.trackId,
        positionSec: mapped.trackPositionSec,
        wasRemapped: true,
      };
    }
  }

  return {
    trackIndex: 0,
    trackId: firstTrack.id,
    positionSec: firstDur > 0 ? Math.min(rawPos, firstDur) : rawPos,
    wasRemapped: false,
  };
}

/**
 * Returns a Progress object whose `trackId` and `positionSec` belong to `tracks`.
 * Preserves the original object reference when no remapping is needed.
 */
export function remapProgressToTracks(
  tracks: Track[],
  progress: Progress | null | undefined,
  fallbackTotalDuration = 0
): Progress | null {
  if (!progress) return null;
  if (tracks.length === 0) return progress;
  const isResetToUnread = !progress.isFinished && progress.positionSec <= 0 && !progress.trackId;
  if (isResetToUnread || progress.isFinished) return progress;
  const resolved = resolveProgressForTracks(tracks, progress, fallbackTotalDuration);
  if (!resolved.wasRemapped) return progress;
  return {
    ...progress,
    trackId: resolved.trackId,
    positionSec: resolved.positionSec,
  };
}

/**
 * Computes scrubber bounds, displayed clocks, chapter tick marks, and slider-to-book mapping
 * for both Book mode and Chapter Track mode (default).
 */
export function computeScrubberState(params: {
  useChapterTrack: boolean;
  timeline: BookTimeline;
  activeChapter: TimelineChapter | null;
  currentTrackIndex: number;
  currentTime: number;
  trackDuration: number;
}): ScrubberState {
  const {
    useChapterTrack,
    timeline,
    activeChapter,
    currentTrackIndex,
    currentTime,
    trackDuration,
  } = params;

  const liveTrackDur =
    trackDuration > 0
      ? trackDuration
      : Math.max(0, timeline.tracks[currentTrackIndex]?.durationSec ?? 0);
  const trackOffset = timeline.trackOffsets[currentTrackIndex] ?? 0;

  const overallDuration =
    timeline.tracks.length === 1 && liveTrackDur > 0 ? liveTrackDur : timeline.totalDurationSec;

  const rawOverall = trackOffset + Math.max(0, currentTime);
  const overallTime =
    overallDuration > 0
      ? Math.max(0, Math.min(rawOverall, overallDuration))
      : Math.max(0, rawOverall);

  if (
    useChapterTrack &&
    activeChapter &&
    activeChapter.durationSec > 0 &&
    overallTime <= activeChapter.bookEndSec + 1
  ) {
    const max = activeChapter.durationSec;
    const value = Math.max(0, Math.min(overallTime - activeChapter.bookStartSec, max));
    const remaining = Math.max(0, max - value);
    const percent = max > 0 ? Math.min(100, Math.max(0, (value / max) * 100)) : 0;

    return {
      mode: 'chapter',
      min: 0,
      max,
      value,
      remaining,
      percent,
      overallTime,
      overallDuration,
      rangeStartSec: activeChapter.bookStartSec,
      rangeEndSec: activeChapter.bookEndSec,
      chapterTicks: [],
      toTargetOverallSec: (sliderValue: number) =>
        activeChapter.bookStartSec + Math.max(0, Math.min(sliderValue, max)),
    };
  }

  const max = overallDuration;
  const value = max > 0 ? Math.max(0, Math.min(overallTime, max)) : Math.max(0, overallTime);
  const remaining = Math.max(0, max - value);
  const percent = max > 0 ? Math.min(100, Math.max(0, (value / max) * 100)) : 0;

  const chapterTicks: ScrubberTick[] =
    max > 0 && timeline.chapters.length > 1
      ? timeline.chapters
          .filter((ch) => ch.bookStartSec > 0 && ch.bookStartSec < max)
          .map((ch) => ({
            id: ch.id,
            title: ch.title,
            pct: (ch.bookStartSec / max) * 100,
          }))
      : [];

  return {
    mode: 'book',
    min: 0,
    max,
    value,
    remaining,
    percent,
    overallTime,
    overallDuration,
    rangeStartSec: 0,
    rangeEndSec: max,
    chapterTicks,
    toTargetOverallSec: (sliderValue: number) =>
      max > 0 ? Math.max(0, Math.min(sliderValue, max)) : Math.max(0, sliderValue),
  };
}

/**
 * Projects a book's bookmarks onto the currently visible scrubber range (whole book or active chapter).
 */
export function computeScrubberBookmarkMarkers(
  bookmarks: readonly Bookmark[],
  scrubber: Pick<ScrubberState, 'max' | 'rangeStartSec' | 'rangeEndSec'>
): ScrubberBookmarkMarker[] {
  if (scrubber.max <= 0 || bookmarks.length === 0) return [];
  const markers: ScrubberBookmarkMarker[] = [];
  for (const bm of bookmarks) {
    if (bm.timeSec >= scrubber.rangeStartSec - 0.01 && bm.timeSec <= scrubber.rangeEndSec + 0.01) {
      const pct = Math.min(
        100,
        Math.max(0, ((bm.timeSec - scrubber.rangeStartSec) / scrubber.max) * 100)
      );
      markers.push({ bookmark: bm, pct });
    }
  }
  return markers;
}

/**
 * Determines the Previous Chapter action: restarts the current chapter if >5s in,
 * otherwise jumps to the previous chapter.
 */
export function getPrevChapterTarget(
  timeline: BookTimeline,
  activeChapterIndex: number,
  overallPosSec: number
): PrevChapterTarget | null {
  if (timeline.chapters.length === 0) return null;
  if (activeChapterIndex < 0) {
    return { kind: 'restart', chapter: timeline.chapters[0]! };
  }
  const current = timeline.chapters[activeChapterIndex]!;
  const elapsedInChapter = overallPosSec - current.bookStartSec;
  if (elapsedInChapter > PREV_CHAPTER_RESTART_THRESHOLD_SEC || activeChapterIndex === 0) {
    return { kind: 'restart', chapter: current };
  }
  return { kind: 'previous', chapter: timeline.chapters[activeChapterIndex - 1]! };
}

/**
 * Returns the Next Chapter target, or null when already on the final chapter.
 */
export function getNextChapterTarget(
  timeline: BookTimeline,
  activeChapterIndex: number
): TimelineChapter | null {
  if (timeline.chapters.length === 0) return null;
  if (activeChapterIndex < 0) return timeline.chapters[0] ?? null;
  if (activeChapterIndex + 1 < timeline.chapters.length) {
    return timeline.chapters[activeChapterIndex + 1]!;
  }
  return null;
}
