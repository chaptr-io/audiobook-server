import type { EpubExtractedSentence } from './epub-text-extract';

export interface TranscriptSegment {
  startSec: number;
  endSec: number;
  text: string;
}

export interface EbookAlignmentCue {
  id: number;
  href: string;
  spineIndex: number;
  text: string;
  charStart: number;
  charEnd: number;
  startSec: number;
  endSec: number;
  score: number;
}

export interface EbookAlignmentMapV1 {
  version: 1;
  bookId: string;
  versionId: string;
  ebookSha256: string;
  matchedRatio: number;
  cues: EbookAlignmentCue[];
}

interface WordToken {
  word: string;
  startSec: number;
  endSec: number;
}

interface SentenceTokenInfo {
  sentenceIndex: number;
  words: string[];
  wordStartIdx: number;
  wordEndIdx: number;
}

export function normalizeWordToken(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/['’`]/g, '')
    .replace(/[^a-z0-9\p{L}\p{N}]/gu, '');
}

export function tokenizeTextWords(text: string): string[] {
  const parts = text.split(/\s+/);
  const out: string[] = [];
  for (const part of parts) {
    const norm = normalizeWordToken(part);
    if (norm) out.push(norm);
  }
  return out;
}

/**
 * Expands timestamped Whisper segments into a flat monotonic word stream
 * with linearly interpolated per-word timestamps.
 */
function buildTranscriptWords(segments: readonly TranscriptSegment[]): WordToken[] {
  const words: WordToken[] = [];
  for (const seg of segments) {
    const tokens = tokenizeTextWords(seg.text);
    if (tokens.length === 0) continue;
    const start = Math.max(0, seg.startSec);
    const end = Math.max(start + 0.05, seg.endSec);
    const dur = end - start;
    const step = dur / tokens.length;
    for (let i = 0; i < tokens.length; i++) {
      words.push({
        word: tokens[i]!,
        startSec: start + i * step,
        endSec: start + (i + 1) * step,
      });
    }
  }
  return words;
}

/**
 * Computes Longest Increasing Subsequence of pairs `(epubWordIdx, transcriptWordIdx)`
 * sorted by `epubWordIdx` ascending so anchors are strictly monotonic in both streams.
 */
function computeMonotonicAnchors(
  pairs: Array<{ eIdx: number; tIdx: number }>
): Array<{ eIdx: number; tIdx: number }> {
  if (pairs.length <= 1) return pairs;
  pairs.sort((a, b) => a.eIdx - b.eIdx || a.tIdx - b.tIdx);

  const tails: number[] = [];
  const tailIdx: number[] = [];
  const prev = new Array<number>(pairs.length).fill(-1);

  for (let i = 0; i < pairs.length; i++) {
    const val = pairs[i]!.tIdx;
    let lo = 0;
    let hi = tails.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (tails[mid]! < val) lo = mid + 1;
      else hi = mid;
    }
    tails[lo] = val;
    tailIdx[lo] = i;
    if (lo > 0) prev[i] = tailIdx[lo - 1]!;
  }

  const result: Array<{ eIdx: number; tIdx: number }> = [];
  let cur = tailIdx[tailIdx.length - 1] ?? -1;
  while (cur !== -1) {
    result.push(pairs[cur]!);
    cur = prev[cur]!;
  }
  result.reverse();
  return result;
}

/**
 * Finds unique n-gram anchors between EPUB word stream and Whisper transcript word stream.
 */
function findUniqueNgramAnchors(
  epubWords: readonly string[],
  transcriptWords: readonly WordToken[],
  ngramSize: number
): Array<{ eIdx: number; tIdx: number }> {
  if (epubWords.length < ngramSize || transcriptWords.length < ngramSize) {
    return [];
  }

  const epubMap = new Map<string, number>();
  for (let i = 0; i <= epubWords.length - ngramSize; i++) {
    const key = epubWords.slice(i, i + ngramSize).join(' ');
    const prev = epubMap.get(key);
    if (prev === undefined) {
      epubMap.set(key, i);
    } else if (prev >= 0) {
      epubMap.set(key, -1); // non-unique
    }
  }

  const transcriptMap = new Map<string, number>();
  for (let j = 0; j <= transcriptWords.length - ngramSize; j++) {
    let key = transcriptWords[j]!.word;
    for (let k = 1; k < ngramSize; k++) {
      key += ` ${transcriptWords[j + k]!.word}`;
    }
    const eIdx = epubMap.get(key);
    if (eIdx === undefined || eIdx < 0) continue;
    const prev = transcriptMap.get(key);
    if (prev === undefined) {
      transcriptMap.set(key, j);
    } else if (prev >= 0) {
      transcriptMap.set(key, -1); // non-unique
    }
  }

  const pairs: Array<{ eIdx: number; tIdx: number }> = [];
  for (const [key, tIdx] of transcriptMap.entries()) {
    if (tIdx < 0) continue;
    const eIdx = epubMap.get(key);
    if (eIdx !== undefined && eIdx >= 0) {
      pairs.push({ eIdx, tIdx });
    }
  }

  return computeMonotonicAnchors(pairs);
}

/**
 * Aligns Whisper transcript segments to extracted EPUB sentences using
 * anchor-based monotonic alignment + bounded local word-overlap matching.
 */
export function alignTranscriptToEpubSentences(params: {
  bookId: string;
  versionId: string;
  ebookSha256: string;
  sentences: readonly EpubExtractedSentence[];
  segments: readonly TranscriptSegment[];
  /** When true (fast anchor-sampled mode), interpolates timestamps by character length between locked anchor sentences. */
  interpolateBetweenAnchors?: boolean;
}): EbookAlignmentMapV1 {
  const {
    bookId,
    versionId,
    ebookSha256,
    sentences,
    segments,
    interpolateBetweenAnchors = false,
  } = params;
  const transcriptWords = buildTranscriptWords(segments);

  if (sentences.length === 0 || transcriptWords.length === 0) {
    return {
      version: 1,
      bookId,
      versionId,
      ebookSha256,
      matchedRatio: 0,
      cues: [],
    };
  }

  // Flatten EPUB sentences into word stream
  const epubWords: string[] = [];
  const sentenceInfos: SentenceTokenInfo[] = [];
  for (let i = 0; i < sentences.length; i++) {
    const words = tokenizeTextWords(sentences[i]!.text);
    const wordStartIdx = epubWords.length;
    for (const w of words) epubWords.push(w);
    const wordEndIdx = epubWords.length;
    if (words.length > 0) {
      sentenceInfos.push({
        sentenceIndex: i,
        words,
        wordStartIdx,
        wordEndIdx,
      });
    }
  }

  if (epubWords.length === 0) {
    return {
      version: 1,
      bookId,
      versionId,
      ebookSha256,
      matchedRatio: 0,
      cues: [],
    };
  }

  // Pass 1: Global monotonic anchors (prefer 4-grams, fall back to 3-grams for short books/tests)
  let anchors = findUniqueNgramAnchors(epubWords, transcriptWords, 4);
  if (anchors.length < 3) {
    const fallback = findUniqueNgramAnchors(epubWords, transcriptWords, 3);
    if (fallback.length > anchors.length) {
      anchors = fallback;
    }
  }

  // Build piecewise-linear mapping from epubWordIdx -> transcriptWordIdx using anchors
  const mapEpubWordToTranscriptIdx = (eIdx: number): number | null => {
    if (anchors.length === 0) {
      const ratio = eIdx / Math.max(1, epubWords.length);
      return Math.min(transcriptWords.length - 1, Math.floor(ratio * transcriptWords.length));
    }
    if (eIdx < anchors[0]!.eIdx) {
      const delta = anchors[0]!.eIdx - eIdx;
      const candidate = anchors[0]!.tIdx - delta;
      return candidate >= 0 ? candidate : null;
    }
    const last = anchors[anchors.length - 1]!;
    if (eIdx > last.eIdx) {
      const delta = eIdx - last.eIdx;
      const candidate = last.tIdx + delta;
      return candidate < transcriptWords.length ? candidate : null;
    }
    // Binary search surrounding anchors
    let lo = 0;
    let hi = anchors.length - 1;
    while (lo + 1 < hi) {
      const mid = (lo + hi) >>> 1;
      if (anchors[mid]!.eIdx <= eIdx) lo = mid;
      else hi = mid;
    }
    const a = anchors[lo]!;
    const b = anchors[hi]!;
    if (b.eIdx === a.eIdx) return a.tIdx;
    const frac = (eIdx - a.eIdx) / (b.eIdx - a.eIdx);
    return Math.max(
      0,
      Math.min(transcriptWords.length - 1, Math.round(a.tIdx + frac * (b.tIdx - a.tIdx)))
    );
  };

  // Pass 2: Local word-overlap refinement for each sentence
  const anchorSentenceIndices = new Set<number>();
  if (interpolateBetweenAnchors && anchors.length > 0) {
    let aPtr = 0;
    for (const info of sentenceInfos) {
      while (aPtr < anchors.length && anchors[aPtr]!.eIdx < info.wordStartIdx) {
        aPtr++;
      }
      if (aPtr < anchors.length && anchors[aPtr]!.eIdx < info.wordEndIdx) {
        anchorSentenceIndices.add(info.sentenceIndex);
      }
    }
  }

  const matchedBySentenceIdx = new Map<
    number,
    { startSec: number; endSec: number; score: number }
  >();
  let lastEndSec = 0;

  for (const info of sentenceInfos) {
    if (
      interpolateBetweenAnchors &&
      anchorSentenceIndices.size >= 2 &&
      !anchorSentenceIndices.has(info.sentenceIndex)
    ) {
      continue;
    }
    const estStart = mapEpubWordToTranscriptIdx(info.wordStartIdx);
    const estEnd = mapEpubWordToTranscriptIdx(Math.max(info.wordStartIdx, info.wordEndIdx - 1));
    if (estStart === null || estEnd === null) continue;

    const sentenceLen = info.words.length;
    const searchRadius = Math.max(12, Math.min(60, sentenceLen * 3));
    const winLo = Math.max(0, estStart - searchRadius);
    const winHi = Math.min(transcriptWords.length - 1, estEnd + searchRadius);

    const sentenceSet = new Set(info.words);
    let bestScore = 0;
    let bestStartIdx = estStart;
    let bestEndIdx = Math.min(transcriptWords.length - 1, Math.max(estStart, estEnd));

    // Slide window of size `sentenceLen` across [winLo, winHi]
    const maxStart = Math.max(winLo, winHi - sentenceLen + 1);
    const maxAllowedWindowSec = Math.max(15, sentenceLen * 1.5);
    for (let s = winLo; s <= maxStart; s++) {
      const e = Math.min(transcriptWords.length - 1, s + sentenceLen - 1);
      // Never allow a single sentence to bridge across a multi-minute gap between sampled anchor clips
      if (
        interpolateBetweenAnchors &&
        transcriptWords[e]!.endSec - transcriptWords[s]!.startSec > maxAllowedWindowSec
      ) {
        continue;
      }
      let hits = 0;
      for (let k = s; k <= e; k++) {
        if (sentenceSet.has(transcriptWords[k]!.word)) {
          hits++;
        }
      }
      const score = hits / Math.max(1, sentenceLen);
      if (score > bestScore) {
        bestScore = score;
        bestStartIdx = s;
        bestEndIdx = e;
      }
    }

    // Require minimum word overlap to lock a sentence directly to Whisper timestamps
    const minScore = interpolateBetweenAnchors
      ? sentenceLen <= 3
        ? 0.55
        : 0.38
      : sentenceLen <= 3
        ? 0.5
        : 0.35;
    if (bestScore < minScore) continue;

    let startSec = transcriptWords[bestStartIdx]!.startSec;
    let endSec = transcriptWords[bestEndIdx]!.endSec;
    if (startSec < lastEndSec) {
      startSec = lastEndSec;
    }
    if (endSec <= startSec) {
      endSec = startSec + 0.25;
    }
    lastEndSec = endSec;
    matchedBySentenceIdx.set(info.sentenceIndex, {
      startSec,
      endSec,
      score: Math.min(1, bestScore),
    });
  }

  // Pass 3 (optional, fast anchor-sampled mode): interpolate intervening sentences by character length
  if (interpolateBetweenAnchors && matchedBySentenceIdx.size >= 2) {
    const lockedPositions = sentenceInfos
      .map((info, pos) => ({ pos, sentenceIndex: info.sentenceIndex }))
      .filter((x) => matchedBySentenceIdx.has(x.sentenceIndex));

    for (let i = 0; i < lockedPositions.length - 1; i++) {
      const left = lockedPositions[i]!;
      const right = lockedPositions[i + 1]!;
      if (right.pos - left.pos <= 1) continue;

      const leftMatch = matchedBySentenceIdx.get(left.sentenceIndex)!;
      const rightMatch = matchedBySentenceIdx.get(right.sentenceIndex)!;
      const spanSec = rightMatch.startSec - leftMatch.endSec;
      if (spanSec <= 0.1) continue;

      const speakingWeight = (text: string): number => {
        const commas = (text.match(/[,;:—–-]/g) ?? []).length;
        const stops = (text.match(/[.!?…]/g) ?? []).length;
        return Math.max(1, text.length + commas * 7 + stops * 12);
      };

      let totalWeight = 0;
      for (let p = left.pos + 1; p < right.pos; p++) {
        const sIdx = sentenceInfos[p]!.sentenceIndex;
        totalWeight += speakingWeight(sentences[sIdx]!.text);
      }
      if (totalWeight <= 0) continue;

      let cursorSec = leftMatch.endSec;
      for (let p = left.pos + 1; p < right.pos; p++) {
        const sIdx = sentenceInfos[p]!.sentenceIndex;
        const weight = speakingWeight(sentences[sIdx]!.text) / totalWeight;
        const dur = spanSec * weight;
        const startSec = cursorSec;
        const endSec = Math.min(rightMatch.startSec, startSec + Math.max(0.15, dur));
        cursorSec = endSec;
        matchedBySentenceIdx.set(sIdx, {
          startSec,
          endSec,
          score: 0.75,
        });
      }
    }
  }

  const cues: EbookAlignmentCue[] = [];
  for (const info of sentenceInfos) {
    const m = matchedBySentenceIdx.get(info.sentenceIndex);
    if (!m) continue;
    const sent = sentences[info.sentenceIndex]!;
    cues.push({
      id: cues.length,
      href: sent.href,
      spineIndex: sent.spineIndex,
      text: sent.text,
      charStart: sent.charStart,
      charEnd: sent.charEnd,
      startSec: Number(m.startSec.toFixed(3)),
      endSec: Number(m.endSec.toFixed(3)),
      score: Number(m.score.toFixed(3)),
    });
  }

  const matchedRatio =
    sentenceInfos.length > 0 ? Number((cues.length / sentenceInfos.length).toFixed(4)) : 0;

  return {
    version: 1,
    bookId,
    versionId,
    ebookSha256,
    matchedRatio,
    cues,
  };
}
