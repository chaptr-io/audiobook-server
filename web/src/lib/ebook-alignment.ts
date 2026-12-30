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

/**
 * Default wall-clock lead time (seconds) applied to live read-along highlighting.
 * Compensates for audio/bridge/render pipeline latency and gives the eye a slight
 * head start so the highlight appears right as the narrator begins each sentence.
 */
export const DEFAULT_HIGHLIGHT_LEAD_SEC = 0.25;

/**
 * Maximum backward dip (in wall-clock seconds, scaled by playback rate) treated as
 * player-tick / bridge jitter during continuous playback rather than an intentional seek.
 */
export const DEFAULT_BACKWARD_JITTER_TOLERANCE_SEC = 1.25;

export interface ComputeHighlightTimeOptions {
  baseTimeSec: number;
  elapsedWallSec: number;
  playbackRate: number;
  leadWallSec?: number;
  offsetSec?: number;
}

/**
 * Computes the effective audio timeline position used for live sentence highlighting,
 * interpolating smoothly between player time ticks and applying a rate-scaled lead.
 */
export function computeHighlightTimeSec({
  baseTimeSec,
  elapsedWallSec,
  playbackRate,
  leadWallSec = DEFAULT_HIGHLIGHT_LEAD_SEC,
  offsetSec = 0,
}: ComputeHighlightTimeOptions): number {
  const rate = Number.isFinite(playbackRate) && playbackRate > 0 ? playbackRate : 1;
  const clampedElapsed =
    Number.isFinite(elapsedWallSec) && elapsedWallSec > 0 ? Math.min(3, elapsedWallSec) : 0;
  const safeLead = Number.isFinite(leadWallSec) ? leadWallSec : DEFAULT_HIGHLIGHT_LEAD_SEC;
  const safeOffset = Number.isFinite(offsetSec) ? offsetSec : 0;
  return baseTimeSec + (clampedElapsed + safeLead) * rate + safeOffset;
}

export interface HighlightTimeStabilizer {
  /**
   * Filters small backward dips caused by player tick / native bridge latency jitter
   * so highlights never bounce back to the previous sentence across a cue boundary,
   * while still allowing intentional backward seeks immediately.
   */
  update: (rawTimeSec: number, playbackRate?: number) => number;
  /** Resets monotonic tracking (call on pause, book change, or explicit tap-to-seek). */
  reset: (seedTimeSec?: number | null) => void;
}

export function createHighlightTimeStabilizer(
  backwardJitterWallSec = DEFAULT_BACKWARD_JITTER_TOLERANCE_SEC
): HighlightTimeStabilizer {
  let lastTimeSec: number | null = null;

  return {
    update(rawTimeSec, playbackRate = 1) {
      if (!Number.isFinite(rawTimeSec)) {
        return lastTimeSec ?? 0;
      }
      const rate = Number.isFinite(playbackRate) && playbackRate > 0 ? playbackRate : 1;
      const maxBackwardDip = Math.max(0, backwardJitterWallSec) * rate;
      if (
        lastTimeSec !== null &&
        rawTimeSec < lastTimeSec &&
        lastTimeSec - rawTimeSec <= maxBackwardDip
      ) {
        return lastTimeSec;
      }
      lastTimeSec = rawTimeSec;
      return rawTimeSec;
    },
    reset(seedTimeSec = null) {
      lastTimeSec =
        typeof seedTimeSec === 'number' && Number.isFinite(seedTimeSec) ? seedTimeSec : null;
    },
  };
}

/**
 * Binary-searches sorted alignment cues for the cue active at `timeSec`.
 * Returns the exact containing cue, or the nearest preceding cue within `graceSec`
 * (so brief pauses between sentences don't flicker highlights).
 */
export function findCueAtTime(
  cues: readonly EbookAlignmentCue[],
  timeSec: number,
  graceSec = 1.5
): EbookAlignmentCue | null {
  if (cues.length === 0 || !Number.isFinite(timeSec)) return null;
  let lo = 0;
  let hi = cues.length - 1;
  let candidate = -1;

  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    if (cues[mid]!.startSec <= timeSec) {
      candidate = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }

  if (candidate < 0) return null;
  const cue = cues[candidate]!;
  if (timeSec <= cue.endSec + graceSec) {
    return cue;
  }
  return null;
}

/**
 * Finds the cue in a given EPUB spine section containing `charOffset`
 * (or the nearest cue within 40 characters).
 */
export function findCueAtTextOffset(
  cues: readonly EbookAlignmentCue[],
  spineIndex: number,
  charOffset: number
): EbookAlignmentCue | null {
  if (cues.length === 0 || !Number.isFinite(charOffset)) return null;
  let best: EbookAlignmentCue | null = null;
  let bestDist = 41;

  for (const cue of cues) {
    if (cue.spineIndex !== spineIndex) continue;
    if (charOffset >= cue.charStart && charOffset <= cue.charEnd) {
      return cue;
    }
    const dist = charOffset < cue.charStart ? cue.charStart - charOffset : charOffset - cue.charEnd;
    if (dist < bestDist) {
      bestDist = dist;
      best = cue;
    }
  }
  return best;
}

interface TextNodeSpan {
  node: Text;
  rawText: string;
  normStart: number;
  normEnd: number;
  /** Maps each normalized index inside [0..normLen) to a raw character offset in `node.data` */
  rawOffsets: number[];
}

interface IndexedDocumentText {
  textLength: number;
  fullNormText: string;
  spans: TextNodeSpan[];
}

const documentTextIndexCache = new WeakMap<Document, IndexedDocumentText>();

/**
 * Walks all visible text nodes inside `root` and builds a normalized whitespace-collapsed
 * character index matching `extractPlainTextFromXhtml`. Cached per Document for fast rAF lookups.
 */
function indexDocumentTextNodes(doc: Document): {
  fullNormText: string;
  spans: TextNodeSpan[];
} {
  const body = doc.body;
  if (!body) return { fullNormText: '', spans: [] };

  const textLength = body.textContent?.length ?? 0;
  const cached = documentTextIndexCache.get(doc);
  if (cached && cached.textLength === textLength) {
    return { fullNormText: cached.fullNormText, spans: cached.spans };
  }

  const BLOCK_SELECTOR =
    'p, div, h1, h2, h3, h4, h5, h6, li, tr, blockquote, section, article, header, footer';
  const walker = doc.createTreeWalker(body, NodeFilter.SHOW_TEXT);
  const spans: TextNodeSpan[] = [];
  let fullNormText = '';
  let lastWasSpace = true;
  let prevBlockEl: Element | null = null;

  let current = walker.nextNode();
  while (current) {
    const parentEl = current.parentElement;
    if (parentEl && !parentEl.closest('script, style, noscript, svg')) {
      const blockEl = parentEl.closest(BLOCK_SELECTOR);
      if (blockEl && prevBlockEl && blockEl !== prevBlockEl && !lastWasSpace) {
        fullNormText += ' ';
        lastWasSpace = true;
      }
      prevBlockEl = blockEl;
      const textNode = current as Text;
      const raw = textNode.data;
      const normStart = fullNormText.length;
      const rawOffsets: number[] = [];

      for (let i = 0; i < raw.length; i++) {
        const ch = raw[i]!;
        if (/\s/.test(ch)) {
          if (!lastWasSpace) {
            fullNormText += ' ';
            rawOffsets.push(i);
            lastWasSpace = true;
          }
        } else {
          fullNormText += ch;
          rawOffsets.push(i);
          lastWasSpace = false;
        }
      }

      if (rawOffsets.length > 0) {
        spans.push({
          node: textNode,
          rawText: raw,
          normStart,
          normEnd: fullNormText.length,
          rawOffsets,
        });
      }
    }
    current = walker.nextNode();
  }

  const trimmed = fullNormText.trimEnd();
  documentTextIndexCache.set(doc, { textLength, fullNormText: trimmed, spans });
  return { fullNormText: trimmed, spans };
}

function createRangeFromNormBounds(
  doc: Document,
  spans: readonly TextNodeSpan[],
  startNorm: number,
  endNorm: number
): Range | null {
  if (spans.length === 0 || endNorm <= startNorm) return null;

  let startNode: Text | null = null;
  let startOffset = 0;
  let endNode: Text | null = null;
  let endOffset = 0;

  for (const span of spans) {
    if (!startNode && span.normEnd > startNorm) {
      startNode = span.node;
      const localIdx = Math.max(0, startNorm - span.normStart);
      startOffset = span.rawOffsets[localIdx] ?? 0;
    }
    if (span.normStart < endNorm) {
      endNode = span.node;
      const lastLocalIdx = Math.min(
        span.rawOffsets.length - 1,
        Math.max(0, endNorm - 1 - span.normStart)
      );
      endOffset = Math.min(span.rawText.length, (span.rawOffsets[lastLocalIdx] ?? 0) + 1);
    }
    if (span.normStart >= endNorm) break;
  }

  if (!startNode || !endNode) return null;
  const range = doc.createRange();
  range.setStart(startNode, startOffset);
  range.setEnd(endNode, endOffset);
  return range;
}

/**
 * Resolves an `EbookAlignmentCue` to a live DOM `Range` inside the loaded EPUB section `doc`.
 * First checks near `[cue.charStart, cue.charEnd]`, then falls back to an exact/snippet search
 * in the section's normalized text.
 */
export function resolveCueDomRange(doc: Document, cue: EbookAlignmentCue): Range | null {
  const { fullNormText, spans } = indexDocumentTextNodes(doc);
  if (!fullNormText || spans.length === 0) return null;

  const target = cue.text.replace(/\s+/g, ' ').trim();
  if (!target) return null;

  // 1. Search near expected charStart
  const searchWindowStart = Math.max(0, cue.charStart - 120);
  let idx = fullNormText.indexOf(target, searchWindowStart);
  if (idx === -1) {
    idx = fullNormText.indexOf(target);
  }
  if (idx !== -1) {
    return createRangeFromNormBounds(doc, spans, idx, idx + target.length);
  }

  // 2. Fallback: match first 32 characters (handles minor punctuation/entity differences)
  const prefix = target.slice(0, Math.min(32, target.length));
  if (prefix.length >= 12) {
    const prefixIdx = fullNormText.indexOf(prefix, searchWindowStart);
    if (prefixIdx !== -1) {
      return createRangeFromNormBounds(
        doc,
        spans,
        prefixIdx,
        Math.min(fullNormText.length, prefixIdx + target.length)
      );
    }
  }

  // 3. Final fallback: direct charStart..charEnd bounds
  if (cue.charStart < fullNormText.length) {
    return createRangeFromNormBounds(
      doc,
      spans,
      cue.charStart,
      Math.min(fullNormText.length, Math.max(cue.charStart + 1, cue.charEnd))
    );
  }
  return null;
}

/**
 * Maps a click/tap coordinate `(clientX, clientY)` inside an EPUB iframe `doc`
 * to its normalized character offset in the section.
 */
export function getCharOffsetFromPoint(
  doc: Document,
  clientX: number,
  clientY: number
): number | null {
  let targetNode: Node | null = null;
  let targetOffset = 0;

  const docAny = doc as Document & {
    caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null;
    caretRangeFromPoint?: (x: number, y: number) => Range | null;
  };

  if (typeof docAny.caretPositionFromPoint === 'function') {
    const pos = docAny.caretPositionFromPoint(clientX, clientY);
    if (pos) {
      targetNode = pos.offsetNode;
      targetOffset = pos.offset;
    }
  } else if (typeof docAny.caretRangeFromPoint === 'function') {
    const range = docAny.caretRangeFromPoint(clientX, clientY);
    if (range) {
      targetNode = range.startContainer;
      targetOffset = range.startOffset;
    }
  }

  if (!targetNode || targetNode.nodeType !== Node.TEXT_NODE) return null;

  const { spans } = indexDocumentTextNodes(doc);
  for (const span of spans) {
    if (span.node === targetNode) {
      // Find closest normalized index for `targetOffset`
      let bestLocal = 0;
      for (let i = 0; i < span.rawOffsets.length; i++) {
        if (span.rawOffsets[i]! <= targetOffset) {
          bestLocal = i;
        } else {
          break;
        }
      }
      return span.normStart + bestLocal;
    }
  }
  return null;
}

export const READER_DOUBLE_TAP_DELAY_MS = 300;
export const READER_DOUBLE_TAP_MAX_DISTANCE_PX = 40;

export interface ReaderTapControllerOptions {
  onSingleTap: (x: number, y: number) => void;
  onDoubleTap: (x: number, y: number) => void;
  hasAlignment: () => boolean;
  delayMs?: number;
  maxDistancePx?: number;
  schedule?: (cb: () => void, ms: number) => number;
  cancelSchedule?: (id: number) => void;
  now?: () => number;
}

export interface ReaderTapController {
  handleTap: (x: number, y: number, hasSelection: boolean) => void;
  dispose: () => void;
}

/**
 * Pure, DOM-free state machine separating single taps (toggle reader chrome)
 * from double taps (sync audio to sentence) without breaking native text selection.
 */
export function createReaderTapController({
  onSingleTap,
  onDoubleTap,
  hasAlignment,
  delayMs = READER_DOUBLE_TAP_DELAY_MS,
  maxDistancePx = READER_DOUBLE_TAP_MAX_DISTANCE_PX,
  schedule = (cb, ms) => window.setTimeout(cb, ms),
  cancelSchedule = (id) => window.clearTimeout(id),
  now = () => Date.now(),
}: ReaderTapControllerOptions): ReaderTapController {
  let timerId: number | null = null;
  let pendingTap: { x: number; y: number; time: number } | null = null;

  const clearPending = () => {
    if (timerId !== null) {
      cancelSchedule(timerId);
      timerId = null;
    }
    pendingTap = null;
  };

  return {
    handleTap(x, y, hasSelection) {
      const t = now();
      if (pendingTap) {
        const elapsed = t - pendingTap.time;
        const dist = Math.hypot(x - pendingTap.x, y - pendingTap.y);
        if (elapsed <= delayMs && dist <= maxDistancePx) {
          clearPending();
          onDoubleTap(x, y);
          return;
        }
        clearPending();
      }

      if (hasSelection) return;

      if (!hasAlignment()) {
        onSingleTap(x, y);
        return;
      }

      pendingTap = { x, y, time: t };
      timerId = schedule(() => {
        const tap = pendingTap;
        timerId = null;
        pendingTap = null;
        if (tap) {
          onSingleTap(tap.x, tap.y);
        }
      }, delayMs);
    },

    dispose() {
      clearPending();
    },
  };
}
