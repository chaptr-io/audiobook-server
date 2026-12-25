import type { AudibleBookMatch } from './audible';
import {
  extractLocalSequenceInfo,
  type QuickMatchBookInput,
  tokenizeForMatch,
} from './audible-match';
import type { RunAutoMatchResult } from './auto-match';
import {
  cleanAuthorNameForMatch,
  isStudioOrPublisherAuthorTag,
  normalizeSequenceValue,
} from './path-metadata';

export type MatchAnomalyCode =
  | 'title_drift'
  | 'dramatized_mismatch'
  | 'split_part_mismatch'
  | 'omnibus_mismatch'
  | 'summary_guide_mismatch'
  | 'duration_mismatch'
  | 'narrator_overwritten'
  | 'sequence_changed'
  | 'sparse_provider_win'
  | 'unmatched';

export interface MatchAnomaly {
  code: MatchAnomalyCode;
  severity: 'high' | 'medium' | 'info';
  message: string;
}

export interface MatchAuditItem {
  id: string;
  source: 'inbox' | 'library';
  label: string;
  relativePath: string | null;
  localTitle: string;
  localAuthors: string[];
  localNarrators: string[];
  localDurationSec: number | null;
  matched: boolean;
  matchedTitle: string | null;
  matchedSource: string | null;
  matchedAsin: string | null;
  matchedNarrators: string[];
  matchedSeries: string | null;
  matchedSequence: string | null;
  confidence: number | null;
  breakdown: string | null;
  anomalies: MatchAnomaly[];
}

export interface MatchAuditReport {
  version: 1;
  generatedAt: string;
  source: 'inbox' | 'library' | 'all';
  totalAudited: number;
  matchedCount: number;
  flaggedCount: number;
  items: MatchAuditItem[];
}

export interface MatchAuditDiffEntry {
  id: string;
  label: string;
  change: 'improved' | 'regressed' | 'changed';
  beforeTitle: string | null;
  afterTitle: string | null;
  beforeSource: string | null;
  afterSource: string | null;
  beforeConfidence: number | null;
  afterConfidence: number | null;
  beforeAnomalyCodes: MatchAnomalyCode[];
  afterAnomalyCodes: MatchAnomalyCode[];
}

export interface MatchAuditDiffSummary {
  comparedCount: number;
  improved: MatchAuditDiffEntry[];
  regressed: MatchAuditDiffEntry[];
  changed: MatchAuditDiffEntry[];
}

const DRAMATIZED_RE =
  /\b(?:dramatized(?:\s+adaptation)?|graphic\s*audio|full[\s-]*cast(?:\s+(?:audio|edition|production|recording))?|audio\s+drama|radio\s+drama)\b/i;
const SPLIT_PART_RE =
  /(?:\(\s*(?:part\s*)?\d+\s+of\s+\d+\s*\)|\[\s*(?:part\s*)?\d+\s+of\s+\d+\s*\]|\bpart\s+\d+\s+of\s+\d+\b)/i;
const OMNIBUS_RE =
  /\b(?:omnibus|box(?:ed)?\s*set|complete\s+(?:series|trilogy|collection|saga)|books?\s+\d+(?:\.\d+)?\s*(?:-|–|—|to|&)\s*\d+(?:\.\d+)?|\d+\s*[- ]?books?\s+(?:set|bundle|collection|pack)|book\s+set)\b/i;
const SUMMARY_RE =
  /\b(?:summary\s+of|study\s+guide|reading\s+guide|book\s+summary|cliffs?\s*notes|sparknotes|key\s+takeaways|companion\s+guide|preview\s+kindle\s+edition|unabridged\s+insights|high\s+quality\s+trending\s+title)\b/i;

const SPARSE_PROVIDERS = new Set(['itunes', 'google_books', 'open_library']);

function tokenDiceSimilarity(a: string, b: string): number {
  const tokA = tokenizeForMatch(a);
  const tokB = tokenizeForMatch(b);
  if (tokA.size === 0 || tokB.size === 0) return 0;
  let overlap = 0;
  for (const t of tokA) {
    if (tokB.has(t)) overlap++;
  }
  return (2 * overlap) / (tokA.size + tokB.size);
}

function narratorsOverlap(localNarrators: string[], matchedNarrators: string[]): boolean {
  for (const localRaw of localNarrators) {
    const localTokens = tokenizeForMatch(cleanAuthorNameForMatch(localRaw));
    if (localTokens.size === 0) continue;
    for (const candRaw of matchedNarrators) {
      const candTokens = tokenizeForMatch(cleanAuthorNameForMatch(candRaw));
      if (candTokens.size === 0) continue;
      let overlap = 0;
      for (const t of localTokens) {
        if (candTokens.has(t)) overlap++;
      }
      if (overlap / Math.min(localTokens.size, candTokens.size) >= 0.5) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Inspects a local book + auto-match result and returns any suspicious match anomalies.
 */
export function detectMatchAnomalies(
  input: QuickMatchBookInput,
  result: Pick<RunAutoMatchResult, 'match' | 'confidence' | 'breakdown'>
): MatchAnomaly[] {
  const anomalies: MatchAnomaly[] = [];
  const match: AudibleBookMatch | null = result.match;

  if (!match) {
    anomalies.push({
      code: 'unmatched',
      severity: 'info',
      message: `No match (${result.breakdown ?? 'no candidates'})`,
    });
    return anomalies;
  }

  const localText = [input.title, input.subtitle, input.series, input.relativePath]
    .filter(Boolean)
    .join(' ');
  const localNarrators = (input.narrators ?? []).filter(Boolean);
  const candText = [
    match.title,
    match.subtitle,
    match.publisher,
    ...match.seriesList.map((s) => s.name),
  ]
    .filter(Boolean)
    .join(' ');

  // 1. Edition parity checks
  const localDramatized =
    DRAMATIZED_RE.test(localText) || localNarrators.some((n) => DRAMATIZED_RE.test(n));
  const candDramatized =
    DRAMATIZED_RE.test(candText) || match.narrators.some((n) => DRAMATIZED_RE.test(n));
  if (localDramatized !== candDramatized) {
    anomalies.push({
      code: 'dramatized_mismatch',
      severity: 'high',
      message: candDramatized
        ? `Standard book matched dramatized edition "${match.title}"`
        : `Dramatized book matched standard edition "${match.title}"`,
    });
  }

  const localSplit = SPLIT_PART_RE.test(localText);
  const candSplit = SPLIT_PART_RE.test(`${match.title} ${match.subtitle ?? ''}`);
  if (localSplit !== candSplit) {
    anomalies.push({
      code: 'split_part_mismatch',
      severity: 'high',
      message: candSplit
        ? `Complete book matched split-part edition "${match.title}"`
        : `Split-part book matched complete edition "${match.title}"`,
    });
  }

  const localOmnibus = OMNIBUS_RE.test(localText);
  const candOmnibus = OMNIBUS_RE.test(`${match.title} ${match.subtitle ?? ''}`);
  if (localOmnibus !== candOmnibus) {
    anomalies.push({
      code: 'omnibus_mismatch',
      severity: 'high',
      message: candOmnibus
        ? `Single book matched omnibus "${match.title}"`
        : `Omnibus matched single book "${match.title}"`,
    });
  }

  const localSummary = SUMMARY_RE.test(`${input.title} ${input.subtitle ?? ''}`);
  const candSummary = SUMMARY_RE.test(`${match.title} ${match.subtitle ?? ''}`);
  if (localSummary !== candSummary) {
    anomalies.push({
      code: 'summary_guide_mismatch',
      severity: 'high',
      message: `Matched summary/study guide "${match.title}"`,
    });
  }

  // 2. Title drift (ignoring verified series-placeholder matches)
  const dice = tokenDiceSimilarity(input.title, match.title);
  const isSeriesPlaceholderMatch = Boolean(result.breakdown?.includes('Series #'));
  if (dice < 0.4 && !isSeriesPlaceholderMatch) {
    anomalies.push({
      code: 'title_drift',
      severity: 'high',
      message: `Title drifted from "${input.title}" to "${match.title}"`,
    });
  }

  // 3. Sequence mismatch
  const localSeq = extractLocalSequenceInfo(input);
  const matchedSeq = normalizeSequenceValue(match.seriesList[0]?.sequence);
  if (localSeq && matchedSeq && localSeq.value !== matchedSeq) {
    anomalies.push({
      code: 'sequence_changed',
      severity: 'high',
      message: `Series # changed from #${localSeq.value} to #${matchedSeq}`,
    });
  }

  // 4. Duration mismatch (> 15%)
  if (
    typeof input.durationSec === 'number' &&
    input.durationSec >= 600 &&
    typeof match.durationSec === 'number' &&
    match.durationSec >= 600
  ) {
    const pctDiff = Math.abs(match.durationSec - input.durationSec) / input.durationSec;
    if (pctDiff > 0.15) {
      anomalies.push({
        code: 'duration_mismatch',
        severity: 'medium',
        message: `Duration differs by ${Math.round(pctDiff * 100)}% (${Math.round(input.durationSec / 60)}m vs ${Math.round(match.durationSec / 60)}m)`,
      });
    }
  }

  // 5. Concrete narrator overwritten by a different concrete narrator
  const concreteLocalNarrators = localNarrators.filter((n) => !isStudioOrPublisherAuthorTag(n));
  const concreteMatchedNarrators = match.narrators.filter((n) => !isStudioOrPublisherAuthorTag(n));
  if (
    concreteLocalNarrators.length > 0 &&
    concreteMatchedNarrators.length > 0 &&
    !narratorsOverlap(concreteLocalNarrators, concreteMatchedNarrators)
  ) {
    anomalies.push({
      code: 'narrator_overwritten',
      severity: 'medium',
      message: `Narrator "${concreteLocalNarrators.join(', ')}" would be overwritten by "${concreteMatchedNarrators.join(', ')}"`,
    });
  }

  // 6. Sparse secondary provider won without duration/narrator verification
  if (
    SPARSE_PROVIDERS.has(match.source) &&
    match.durationSec === null &&
    match.narrators.length === 0
  ) {
    anomalies.push({
      code: 'sparse_provider_win',
      severity: 'info',
      message: `Matched via sparse provider "${match.source}" (no duration/narrator)`,
    });
  }

  return anomalies;
}

function severityScore(anomalies: MatchAnomaly[]): number {
  let total = 0;
  for (const a of anomalies) {
    if (a.severity === 'high') total += 10;
    else if (a.severity === 'medium') total += 3;
    else total += 1;
  }
  return total;
}

/**
 * Compares a baseline audit report against a new report to highlight improvements,
 * regressions, and other match changes.
 */
export function diffAuditReports(
  baseline: MatchAuditReport,
  current: MatchAuditReport
): MatchAuditDiffSummary {
  const baselineById = new Map(baseline.items.map((item) => [item.id, item]));
  const improved: MatchAuditDiffEntry[] = [];
  const regressed: MatchAuditDiffEntry[] = [];
  const changed: MatchAuditDiffEntry[] = [];
  let comparedCount = 0;

  for (const after of current.items) {
    const before = baselineById.get(after.id);
    if (!before) continue;
    comparedCount++;

    const beforeCodes = before.anomalies.map((a) => a.code);
    const afterCodes = after.anomalies.map((a) => a.code);
    const sameMatch =
      before.matchedTitle === after.matchedTitle &&
      before.matchedSource === after.matchedSource &&
      before.matchedAsin === after.matchedAsin &&
      beforeCodes.join(',') === afterCodes.join(',');

    if (sameMatch) continue;

    const beforeSev = severityScore(before.anomalies);
    const afterSev = severityScore(after.anomalies);
    const entry: MatchAuditDiffEntry = {
      id: after.id,
      label: after.label,
      change: afterSev < beforeSev ? 'improved' : afterSev > beforeSev ? 'regressed' : 'changed',
      beforeTitle: before.matchedTitle,
      afterTitle: after.matchedTitle,
      beforeSource: before.matchedSource,
      afterSource: after.matchedSource,
      beforeConfidence: before.confidence,
      afterConfidence: after.confidence,
      beforeAnomalyCodes: beforeCodes,
      afterAnomalyCodes: afterCodes,
    };

    if (entry.change === 'improved') improved.push(entry);
    else if (entry.change === 'regressed') regressed.push(entry);
    else changed.push(entry);
  }

  return { comparedCount, improved, regressed, changed };
}
