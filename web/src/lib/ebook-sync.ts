import type { BookTimeline } from './chapters';

export interface EpubChapterEntry {
  index: number;
  spineIndex?: number;
  title: string;
  href: string;
  /** Cumulative start fraction (0..1) of this chapter in the book */
  startFraction: number;
  /** Cumulative end fraction (0..1) of this chapter in the book */
  endFraction: number;
}

export interface EpubStructure {
  chapters: EpubChapterEntry[];
}

export interface ReadingPositionSnapshot {
  cfi: string | null;
  fraction: number;
  chapterIndex: number | null;
  chapterTitle: string | null;
  chapterFraction: number | null;
}

export interface EbookSyncTarget {
  method: 'chapter' | 'percentage';
  overallFraction: number;
  epubChapterIndex: number | null;
  epubHref: string | null;
  chapterTitle: string | null;
  chapterFraction: number | null;
  label: string;
}

export interface AudioSyncTarget {
  method: 'chapter' | 'percentage';
  overallPositionSec: number;
  audioChapterIndex: number | null;
  chapterTitle: string | null;
  label: string;
}

const FRONT_OR_BACK_MATTER_RE =
  /^(?:cover|title\s*page|half\s*title|copyright|dedication|epigraph|table\s*of\s*contents|contents|toc|acknowledg(?:e)?ments?|about\s+the\s+author|also\s+by|colophon|glossary|index|bibliography|appendix|opening\s+credits?|end\s+credits?|closing\s+credits?|credits|intro(?:duction)?\s+credits?)$/i;

const ROMAN_VALUES: Record<string, number> = {
  i: 1,
  v: 5,
  x: 10,
  l: 50,
  c: 100,
  d: 500,
  m: 1000,
};

const WORD_NUMBERS: Record<string, number> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  thirteen: 13,
  fourteen: 14,
  fifteen: 15,
  sixteen: 16,
  seventeen: 17,
  eighteen: 18,
  nineteen: 19,
  twenty: 20,
  thirty: 30,
  forty: 40,
  fifty: 50,
  sixty: 60,
  seventy: 70,
  eighty: 80,
  ninety: 90,
};

export function parseRomanNumeral(raw: string): number | null {
  const s = raw.trim().toLowerCase();
  if (!s || !/^[ivxlcdm]+$/.test(s)) return null;
  let total = 0;
  let prev = 0;
  for (let i = s.length - 1; i >= 0; i--) {
    const val = ROMAN_VALUES[s[i]!];
    if (!val) return null;
    if (val < prev) total -= val;
    else total += val;
    prev = val;
  }
  return total > 0 && total <= 3999 ? total : null;
}

export function parseEnglishNumber(raw: string): number | null {
  const tokens = raw.trim().toLowerCase().replace(/-/g, ' ').split(/\s+/).filter(Boolean);
  if (tokens.length === 0 || tokens.length > 3) return null;
  let sum = 0;
  for (const tok of tokens) {
    const val = WORD_NUMBERS[tok];
    if (val === undefined) return null;
    sum += val;
  }
  return sum > 0 ? sum : null;
}

export function normalizeChapterTitle(title: string): string {
  return title
    .toLowerCase()
    .replace(/['’`]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function isFrontOrBackMatter(title: string): boolean {
  const norm = normalizeChapterTitle(title);
  return !norm || FRONT_OR_BACK_MATTER_RE.test(norm);
}

/**
 * Extracts a canonical chapter key for matching across audio and EPUB TOCs:
 * - `"prologue"` / `"epilogue"`
 * - `"ch:<number>"` for `"Chapter 1"`, `"Ch. 01"`, `"1."`, `"Chapter IV"`, `"Chapter One"`, `"1: The Beginning"`
 */
export function parseChapterOrdinalKey(title: string): string | null {
  const norm = normalizeChapterTitle(title);
  if (!norm) return null;
  if (norm === 'prologue' || norm.startsWith('prologue ')) return 'prologue';
  if (norm === 'epilogue' || norm.startsWith('epilogue ')) return 'epilogue';

  // Explicit "chapter / ch / chap <num|roman|word>"
  const explicitMatch = norm.match(/^(?:chapter|chap|ch)\s+([a-z0-9-]+(?:\s+[a-z]+)?)\b/);
  if (explicitMatch?.[1]) {
    const token = explicitMatch[1].trim();
    const firstWord = token.split(/\s+/)[0]!;
    if (/^\d+$/.test(firstWord)) {
      return `ch:${Number.parseInt(firstWord, 10)}`;
    }
    const roman = parseRomanNumeral(firstWord);
    if (roman !== null) return `ch:${roman}`;
    const wordNum = parseEnglishNumber(token) ?? parseEnglishNumber(firstWord);
    if (wordNum !== null) return `ch:${wordNum}`;
  }

  // Pure number or leading number ("1", "01 the storm")
  const leadingNum = norm.match(/^(\d+)(?:\s|$)/);
  if (leadingNum?.[1]) {
    return `ch:${Number.parseInt(leadingNum[1], 10)}`;
  }

  // Pure Roman numeral ("iv")
  const pureRoman = parseRomanNumeral(norm);
  if (pureRoman !== null) {
    return `ch:${pureRoman}`;
  }

  return null;
}

export interface ChapterMatchMap {
  audioToEpub: Map<number, number>;
  epubToAudio: Map<number, number>;
}

/**
 * Monotonically matches audio timeline chapters against EPUB TOC chapters using:
 * 1. Exact normalized title match
 * 2. Canonical chapter ordinal match (`ch:N`, `prologue`, `epilogue`)
 * 3. High token-overlap match
 */
export function matchEbookAndAudioChapters(
  audioChapters: ReadonlyArray<{ title: string }>,
  epubChapters: ReadonlyArray<{ title: string }>
): ChapterMatchMap {
  const audioToEpub = new Map<number, number>();
  const epubToAudio = new Map<number, number>();
  if (audioChapters.length === 0 || epubChapters.length === 0) {
    return { audioToEpub, epubToAudio };
  }

  const epubNorm = epubChapters.map((c) => normalizeChapterTitle(c.title));
  const epubOrd = epubChapters.map((c) => parseChapterOrdinalKey(c.title));

  let minEpubIdx = 0;

  for (let aIdx = 0; aIdx < audioChapters.length; aIdx++) {
    const aTitle = audioChapters[aIdx]!.title;
    if (isFrontOrBackMatter(aTitle)) continue;

    const aNorm = normalizeChapterTitle(aTitle);
    const aOrd = parseChapterOrdinalKey(aTitle);

    let matchedEIdx = -1;

    // 1. Exact normalized title match (monotonic from minEpubIdx)
    for (let eIdx = minEpubIdx; eIdx < epubChapters.length; eIdx++) {
      if (epubToAudio.has(eIdx)) continue;
      if (epubNorm[eIdx] && epubNorm[eIdx] === aNorm) {
        matchedEIdx = eIdx;
        break;
      }
    }

    // 2. Canonical ordinal match
    if (matchedEIdx === -1 && aOrd) {
      for (let eIdx = minEpubIdx; eIdx < epubChapters.length; eIdx++) {
        if (epubToAudio.has(eIdx)) continue;
        if (epubOrd[eIdx] === aOrd) {
          matchedEIdx = eIdx;
          break;
        }
      }
    }

    if (matchedEIdx !== -1) {
      audioToEpub.set(aIdx, matchedEIdx);
      epubToAudio.set(matchedEIdx, aIdx);
      minEpubIdx = matchedEIdx + 1;
    }
  }

  return { audioToEpub, epubToAudio };
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
}

function getAudioBodyRange(timeline: BookTimeline): { startSec: number; endSec: number } {
  const total = Math.max(0, timeline.totalDurationSec);
  if (timeline.chapters.length === 0 || total <= 0) {
    return { startSec: 0, endSec: total };
  }
  let startSec = 0;
  let endSec = total;
  const first = timeline.chapters[0]!;
  if (isFrontOrBackMatter(first.title) && first.bookEndSec < total * 0.15) {
    startSec = first.bookEndSec;
  }
  const last = timeline.chapters[timeline.chapters.length - 1]!;
  if (
    isFrontOrBackMatter(last.title) &&
    last.bookStartSec > startSec &&
    total - last.bookStartSec < total * 0.15
  ) {
    endSec = last.bookStartSec;
  }
  return endSec > startSec ? { startSec, endSec } : { startSec: 0, endSec: total };
}

/**
 * Translates an audiobook's overall playback position into a target EPUB chapter/fraction.
 */
export function audioPositionToEbookTarget(
  audioOverallSec: number,
  audioTimeline: BookTimeline,
  epubStructure: EpubStructure
): EbookSyncTarget {
  const totalSec = Math.max(0, audioTimeline.totalDurationSec);
  const clampedSec = Math.max(0, Math.min(totalSec, audioOverallSec));
  const rawPct = totalSec > 0 ? clamp01(clampedSec / totalSec) : 0;

  const { audioToEpub } = matchEbookAndAudioChapters(
    audioTimeline.chapters,
    epubStructure.chapters
  );

  // Find active audio chapter
  const activeAudioIdx = audioTimeline.chapters.findIndex(
    (ch, idx) =>
      clampedSec >= ch.bookStartSec &&
      (clampedSec < ch.bookEndSec || idx === audioTimeline.chapters.length - 1)
  );

  if (activeAudioIdx >= 0) {
    const audioCh = audioTimeline.chapters[activeAudioIdx]!;
    const matchedEpubIdx = audioToEpub.get(activeAudioIdx);
    if (matchedEpubIdx !== undefined) {
      const epubCh = epubStructure.chapters[matchedEpubIdx]!;
      const chDur = Math.max(0.001, audioCh.bookEndSec - audioCh.bookStartSec);
      const chFrac = clamp01((clampedSec - audioCh.bookStartSec) / chDur);
      const overallFraction = clamp01(
        epubCh.startFraction + chFrac * Math.max(0, epubCh.endFraction - epubCh.startFraction)
      );
      const pctLabel = `${Math.round(overallFraction * 100)}%`;
      return {
        method: 'chapter',
        overallFraction,
        epubChapterIndex: epubCh.index,
        epubHref: epubCh.href,
        chapterTitle: audioCh.title || epubCh.title,
        chapterFraction: chFrac,
        label: `${audioCh.title || epubCh.title} · ${pctLabel}`,
      };
    }
  }

  // Fallback: body-adjusted percentage
  const body = getAudioBodyRange(audioTimeline);
  const bodyDur = Math.max(0.001, body.endSec - body.startSec);
  const bodyFrac = clamp01((clampedSec - body.startSec) / bodyDur);
  const overallFraction = body.startSec > 0 || body.endSec < totalSec ? bodyFrac : rawPct;

  return {
    method: 'percentage',
    overallFraction,
    epubChapterIndex: null,
    epubHref: null,
    chapterTitle:
      activeAudioIdx >= 0 ? (audioTimeline.chapters[activeAudioIdx]?.title ?? null) : null,
    chapterFraction: null,
    label: `${Math.round(overallFraction * 100)}%`,
  };
}

/**
 * Translates an EPUB reading position into a target audiobook overall timestamp.
 */
export function ebookPositionToAudioTarget(
  readingPos: ReadingPositionSnapshot,
  audioTimeline: BookTimeline,
  epubStructure: EpubStructure
): AudioSyncTarget {
  const totalSec = Math.max(0, audioTimeline.totalDurationSec);
  const { epubToAudio } = matchEbookAndAudioChapters(
    audioTimeline.chapters,
    epubStructure.chapters
  );

  if (readingPos.chapterIndex !== null && epubToAudio.has(readingPos.chapterIndex)) {
    const audioIdx = epubToAudio.get(readingPos.chapterIndex)!;
    const audioCh = audioTimeline.chapters[audioIdx]!;
    const chFrac = clamp01(readingPos.chapterFraction ?? 0);
    const overallPositionSec = Math.max(
      0,
      Math.min(
        totalSec,
        audioCh.bookStartSec + chFrac * Math.max(0, audioCh.bookEndSec - audioCh.bookStartSec)
      )
    );
    const pctLabel = totalSec > 0 ? `${Math.round((overallPositionSec / totalSec) * 100)}%` : '0%';
    return {
      method: 'chapter',
      overallPositionSec,
      audioChapterIndex: audioIdx,
      chapterTitle: audioCh.title,
      label: `${audioCh.title} · ${pctLabel}`,
    };
  }

  // Fallback: body-adjusted percentage
  const body = getAudioBodyRange(audioTimeline);
  const frac = clamp01(readingPos.fraction);
  const overallPositionSec = Math.max(
    0,
    Math.min(totalSec, body.startSec + frac * Math.max(0, body.endSec - body.startSec))
  );
  const pctLabel = `${Math.round(frac * 100)}%`;
  return {
    method: 'percentage',
    overallPositionSec,
    audioChapterIndex: null,
    chapterTitle: readingPos.chapterTitle,
    label: readingPos.chapterTitle ? `${readingPos.chapterTitle} · ${pctLabel}` : pctLabel,
  };
}

/**
 * Returns true when audio and reading positions diverge enough to warrant showing
 * a one-tap sync banner (> 1.5% difference or different matched chapter).
 */
export function hasMeaningfulSyncDrift(
  readingPos: ReadingPositionSnapshot | null,
  audioOverallSec: number,
  audioTimeline: BookTimeline,
  epubStructure: EpubStructure
): boolean {
  if (audioTimeline.totalDurationSec <= 0) return false;
  if (!readingPos) return audioOverallSec > 30;

  const target = audioPositionToEbookTarget(audioOverallSec, audioTimeline, epubStructure);
  if (
    target.method === 'chapter' &&
    target.epubChapterIndex !== null &&
    readingPos.chapterIndex !== null &&
    target.epubChapterIndex !== readingPos.chapterIndex
  ) {
    return true;
  }

  const fracDiff = Math.abs(target.overallFraction - clamp01(readingPos.fraction));
  return fracDiff > 0.015;
}
