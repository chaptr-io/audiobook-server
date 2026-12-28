export interface SeriesBookCandidate {
  id: string;
  title?: string | null;
  sequence: string | null;
  dramatized?: boolean;
}

export interface NextInSeriesOptions {
  includeDecimals?: boolean;
  preferredDramatized?: boolean;
}

const SEQUENCE_PREFIX_RE = /^(?:book\s*)?#?\s*/i;
const STRICT_NUMBER_RE = /^\d+(?:\.\d+)?$/;
const FLOAT_EPSILON = 1e-9;

export function parseSeriesSequenceNumber(sequence: string | null | undefined): number | null {
  if (!sequence) return null;
  const cleaned = sequence.trim().replace(SEQUENCE_PREFIX_RE, '').trim();
  if (!cleaned || !STRICT_NUMBER_RE.test(cleaned)) return null;
  const parsed = Number(cleaned);
  return Number.isFinite(parsed) ? parsed : null;
}

export function findNextConsecutiveSeriesBook<T extends SeriesBookCandidate>(
  currentBookId: string,
  currentSequence: string | null | undefined,
  candidates: readonly T[],
  options?: NextInSeriesOptions
): T | null {
  const currentNum = parseSeriesSequenceNumber(currentSequence);
  if (currentNum === null) return null;

  const includeDecimals = options?.includeDecimals ?? true;
  const nextInteger = Math.floor(currentNum) + 1;

  const eligible: Array<{ book: T; num: number }> = [];

  for (const candidate of candidates) {
    if (candidate.id === currentBookId) continue;
    const num = parseSeriesSequenceNumber(candidate.sequence);
    if (num === null) continue;

    if (includeDecimals) {
      if (num > currentNum + FLOAT_EPSILON && num <= nextInteger + FLOAT_EPSILON) {
        eligible.push({ book: candidate, num });
      }
    } else {
      if (Number.isInteger(num) && Math.abs(num - nextInteger) < FLOAT_EPSILON) {
        eligible.push({ book: candidate, num });
      }
    }
  }

  if (eligible.length === 0) return null;

  const preferredDramatized = options?.preferredDramatized;

  eligible.sort((a, b) => {
    if (preferredDramatized !== undefined) {
      const aMatch = Boolean(a.book.dramatized) === preferredDramatized ? 0 : 1;
      const bMatch = Boolean(b.book.dramatized) === preferredDramatized ? 0 : 1;
      if (aMatch !== bMatch) return aMatch - bMatch;
    }
    if (Math.abs(a.num - b.num) > FLOAT_EPSILON) return a.num - b.num;
    const titleCmp = (a.book.title ?? '').localeCompare(b.book.title ?? '');
    if (titleCmp !== 0) return titleCmp;
    return a.book.id.localeCompare(b.book.id);
  });

  return eligible[0]?.book ?? null;
}
