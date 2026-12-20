import { basename } from 'node:path';
import { stripAudioExtension } from './normalize';
import { GENERIC_TRACK_STEM_REGEX } from './types-and-patterns';

const PART_LABEL_WORD =
  '(?:part|pt\\.?|cd|disc|disk|track|trk|chapter|ch\\.?|chap\\.?|section|sec\\.?|file|segment|seg\\.?|side)';
const MULTI_TRAILING_EXPLICIT_PART_SUFFIX_REGEX = new RegExp(
  `(?:${PART_LABEL_WORD}\\s*[-–_.:#]?\\s*(\\d+)(?:\\s*(?:of|\\/)\\s*\\d+)?|(\\d+)\\s*(?:of|\\/)\\s*\\d+)\\s*[)\\]]?$`,
  'i'
);
const MULTI_TRAILING_EXPLICIT_SEP_REGEX = /(?:\s*[-–_,.:]+\s*|\s+|\s*[([])\s*$/;
const MULTI_TRAILING_DELIMITED_NUMBER_SUFFIX_REGEX = /(\d+)$/;
const MULTI_TRAILING_DELIMITED_SEP_REGEX = /\s*[-–_.]+\s*$/;
const MULTI_TRAILING_BRACKET_NUMBER_SUFFIX_REGEX = /(?:\((\d+)\)|\[(\d+)\])$/;
const MULTI_TRAILING_SPACE_ZERO_PAD_SUFFIX_REGEX = /(\d+)$/;
const MULTI_LEADING_NUMBER_REGEX = /^(\d+)\s*[-–_.:)]+\s*(.+)$/;
const TRAILING_BOOK_KEYWORD_REGEX = /(?:^|[\s\-–_,.:([])(?:book|bk\.?|vol\.?|volume|tome|#)\s*$/i;

function matchTrailingWithSep(
  stem: string,
  suffixRegex: RegExp,
  sepRegex: RegExp
): { base: string; match: RegExpMatchArray } | null {
  const suffixMatch = stem.match(suffixRegex);
  if (!suffixMatch || suffixMatch.index === undefined) return null;
  const before = stem.slice(0, suffixMatch.index);
  const sepMatch = before.match(sepRegex);
  if (!sepMatch || sepMatch.index === undefined) return null;
  const base = before.slice(0, sepMatch.index);
  if (!base) return null;
  return { base, match: suffixMatch };
}

/**
 * When a multi-file audiobook's filenames share a common non-generic base stem
 * (e.g. "Escape Adventures on Terra, Book 2 (Unabridged) - 01.m4b", "... - 02.m4b",
 * or "Dune - Part 1.m4b", "Dune - Part 2.m4b"), returns that shared base stem.
 * Returns null for generic track names like "01.mp3", "02.mp3" or unrelated stems.
 */
export function extractSharedMultiFileStem(filenames: string[]): string | null {
  if (filenames.length < 2) return null;

  const stems = filenames.map((name) => stripAudioExtension(basename(name)).trim());
  if (stems.some((s) => s.length === 0)) return null;
  if (stems.every((s) => GENERIC_TRACK_STEM_REGEX.test(s))) return null;

  const tryExtractor = (
    extractBase: (stem: string) => { base: string; num: string } | null
  ): string | null => {
    let canonicalBase: string | null = null;
    let normalizedBase: string | null = null;
    const nums = new Set<string>();
    for (const stem of stems) {
      const res = extractBase(stem);
      if (!res) return null;
      const baseTrim = res.base.trim();
      const baseNorm = baseTrim.toLowerCase().replace(/\s+/g, ' ');
      if (!baseTrim || GENERIC_TRACK_STEM_REGEX.test(baseTrim)) return null;
      if (normalizedBase === null) {
        normalizedBase = baseNorm;
        canonicalBase = baseTrim;
      } else if (normalizedBase !== baseNorm) {
        return null;
      }
      nums.add(res.num);
    }
    return nums.size >= 2 ? canonicalBase : null;
  };

  // 1. Explicit part/disc/chapter/N-of-M suffix ("Title - Part 1", "Title (1 of 3)")
  const fromExplicit = tryExtractor((stem) => {
    const res = matchTrailingWithSep(
      stem,
      MULTI_TRAILING_EXPLICIT_PART_SUFFIX_REGEX,
      MULTI_TRAILING_EXPLICIT_SEP_REGEX
    );
    if (!res) return null;
    const num = res.match[1] ?? res.match[2];
    return num ? { base: res.base, num } : null;
  });
  if (fromExplicit) return fromExplicit;

  // 2. Leading track number + identical base ("01 - Dune", "02 - Dune")
  const fromLeading = tryExtractor((stem) => {
    const m = stem.match(MULTI_LEADING_NUMBER_REGEX);
    return m?.[1] && m[2] ? { base: m[2], num: m[1] } : null;
  });
  if (fromLeading) return fromLeading;

  // 3. Delimited or bracketed trailing number ("Title - 01", "Title (01)")
  const fromDelimited = tryExtractor((stem) => {
    const delim = matchTrailingWithSep(
      stem,
      MULTI_TRAILING_DELIMITED_NUMBER_SUFFIX_REGEX,
      MULTI_TRAILING_DELIMITED_SEP_REGEX
    );
    if (delim?.['match'][1] && !TRAILING_BOOK_KEYWORD_REGEX.test(delim.base)) {
      return { base: delim.base, num: delim.match[1] };
    }
    const bracket = matchTrailingWithSep(stem, MULTI_TRAILING_BRACKET_NUMBER_SUFFIX_REGEX, /\s*$/);
    const num = bracket?.match[1] ?? bracket?.match[2];
    if (bracket && num && !TRAILING_BOOK_KEYWORD_REGEX.test(bracket.base)) {
      return { base: bracket.base, num };
    }
    return null;
  });
  if (fromDelimited) return fromDelimited;

  // 4. Space + zero-padded trailing number ("Dune 01", "Dune 02", "Dune 10")
  let sawZeroPad = false;
  const fromSpaceZeroPad = tryExtractor((stem) => {
    const res = matchTrailingWithSep(stem, MULTI_TRAILING_SPACE_ZERO_PAD_SUFFIX_REGEX, /\s+$/);
    if (!res || !res.match[1] || TRAILING_BOOK_KEYWORD_REGEX.test(res.base)) return null;
    const num = res.match[1];
    if (/^0\d+$/.test(num)) sawZeroPad = true;
    return { base: res.base, num };
  });
  if (fromSpaceZeroPad && sawZeroPad) return fromSpaceZeroPad;

  // 5. Invariant prefix + inline varying track counter + invariant suffix
  //    e.g. "Eric 01 - Terry Pratchett" .. "Eric 08 - Terry Pratchett" -> "Eric - Terry Pratchett"
  //         "DW09 - Part 01 - Eric" .. "DW09 - Part 02 - Eric" -> "DW09 - Eric"
  //         "01 Eric - Terry Pratchett" .. "02 Eric - Terry Pratchett" -> "Eric - Terry Pratchett"
  const lowerStems = stems.map((s) => s.toLowerCase());
  const minLen = Math.min(...lowerStems.map((s) => s.length));
  let lcpLen = 0;
  while (lcpLen < minLen && lowerStems.every((s) => s[lcpLen] === lowerStems[0]![lcpLen])) {
    lcpLen++;
  }
  let lcsLen = 0;
  while (
    lcsLen < minLen - lcpLen &&
    lowerStems.every(
      (s) => s[s.length - 1 - lcsLen] === lowerStems[0]![lowerStems[0]!.length - 1 - lcsLen]
    )
  ) {
    lcsLen++;
  }

  // Back prefix up over trailing digits so "01".."08" doesn't leave "0" stuck in the prefix
  while (lcpLen > 0 && /\d/.test(stems[0]![lcpLen - 1]!)) {
    lcpLen--;
  }
  // Trim leading digits (and optional "of N" / "/N" total) off the suffix
  while (lcsLen > 0 && /\d/.test(stems[0]![stems[0]!.length - lcsLen]!)) {
    lcsLen--;
  }
  const suffixBeforeOf = stems[0]!.slice(stems[0]!.length - lcsLen);
  const ofTotalMatch = suffixBeforeOf.match(/^\s*(?:of|\/)\s*\d+/i);
  if (ofTotalMatch?.[0]) {
    lcsLen = Math.max(0, lcsLen - ofTotalMatch[0].length);
  }

  const rawPrefix = stems[0]!.slice(0, lcpLen);
  const rawSuffix = lcsLen > 0 ? stems[0]!.slice(stems[0]!.length - lcsLen) : '';
  const mids = stems.map((s) => s.slice(lcpLen, lcsLen > 0 ? s.length - lcsLen : s.length));

  const inlinePartPrefixRegex = new RegExp(
    `^(.+?)(?:\\s*[-–_,.:]+\\s*|\\s+|\\s*[(\\[]\\s*)(${PART_LABEL_WORD}\\s*[-–_.:#]?\\s*)$`,
    'i'
  );
  const prefixPartMatch = rawPrefix.match(inlinePartPrefixRegex);
  const hasExplicitPartPrefix = Boolean(prefixPartMatch);

  const inlineCounterRegex = new RegExp(
    `^(?:${PART_LABEL_WORD}\\s*[-–_.:#]?\\s*)?(\\d+)(?:\\s*(?:of|\\/)\\s*\\d+)?$`,
    'i'
  );
  const boundaryOk =
    (rawPrefix.length === 0 || /[\s\-–_.,:([]$/.test(rawPrefix) || hasExplicitPartPrefix) &&
    (rawSuffix.length === 0 || /^[\s\-–_.,:)\]]/.test(rawSuffix));

  if (boundaryOk && (hasExplicitPartPrefix || !TRAILING_BOOK_KEYWORD_REGEX.test(rawPrefix))) {
    const inlineNums = new Set<string>();
    let allCounters = true;
    for (const mid of mids) {
      const m = mid.trim().match(inlineCounterRegex);
      if (!m?.[1]) {
        allCounters = false;
        break;
      }
      inlineNums.add(m[1]);
    }

    if (allCounters && inlineNums.size >= 2) {
      let left = prefixPartMatch?.[1] ?? rawPrefix;
      let right = rawSuffix;

      // Remove now-empty matching brackets around the counter (e.g. "Eric (" + ") - Author")
      if (
        (left.trimEnd().endsWith('(') && right.trimStart().startsWith(')')) ||
        (left.trimEnd().endsWith('[') && right.trimStart().startsWith(']'))
      ) {
        left = left.trimEnd().slice(0, -1);
        right = right.trimStart().slice(1);
      }

      let joined: string;
      const leftClean = left.trim();
      const rightClean = right.trim();
      if (!leftClean) {
        joined = rightClean.replace(/^[-–_.,:)]+\s*/, '').trim();
      } else if (!rightClean) {
        joined = leftClean.replace(/\s*[-–_.,:(]+$/, '').trim();
      } else {
        const leftHasTrailingDash = /[-–—_.:]$/.test(leftClean);
        const rightHasLeadingDash = /^[-–—_.:]/.test(rightClean);
        if (leftHasTrailingDash && rightHasLeadingDash) {
          const trimmedLeft = leftClean.replace(/\s*[-–—_.:]+$/, '').trim();
          joined = trimmedLeft ? `${trimmedLeft} ${rightClean}` : rightClean;
        } else if (leftHasTrailingDash || rightHasLeadingDash) {
          joined = `${leftClean} ${rightClean}`;
        } else {
          joined = `${leftClean} ${rightClean}`;
        }
      }

      joined = joined.replace(/\s+/g, ' ').trim();
      if (joined && !GENERIC_TRACK_STEM_REGEX.test(joined)) {
        return joined;
      }
    }
  }

  return null;
}
