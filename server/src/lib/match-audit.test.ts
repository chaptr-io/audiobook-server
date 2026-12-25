import { describe, expect, it } from 'bun:test';
import { detectMatchAnomalies, diffAuditReports, type MatchAuditReport } from './match-audit';
import { makeMatchCandidate } from '../../tests/helpers/match-harness';

describe('match-audit anomaly detector & report differ', () => {
  it('flags title drift, dramatized/split-part mismatches, and sparse provider wins', () => {
    const input = {
      title: 'Warbreaker',
      authors: ['Brandon Sanderson'],
      narrators: ['James Yaegashi'],
      durationSec: 24 * 3600 + 51 * 60,
      relativePath:
        'Brandon Sanderson/Cosmere/Warbreaker/James Yaegashi/Warbreaker (Unabridged).m4b',
    };

    const nightbloodAnomalies = detectMatchAnomalies(input, {
      match: makeMatchCandidate({
        asin: '',
        source: 'hardcover',
        title: 'Nightblood',
        authors: ['Brandon Sanderson'],
        narrators: [],
        seriesList: [{ name: 'Warbreaker', sequence: '2' }],
        durationSec: null,
      }),
      confidence: 85,
      breakdown: 'Title 78% · Author 100%',
    });
    expect(nightbloodAnomalies.map((a) => a.code)).toContain('title_drift');

    const itunesGaAnomalies = detectMatchAnomalies(input, {
      match: makeMatchCandidate({
        asin: '',
        source: 'itunes',
        title: 'Warbreaker: Tenth Anniversary Edition (1 of 2) [Dramatized Adaptation]',
        authors: ['Brandon Sanderson'],
        publisher: 'GraphicAudio',
        narrators: [],
        durationSec: null,
      }),
      confidence: 92,
      breakdown: 'Title 92% · Author 100%',
    });
    const codes = itunesGaAnomalies.map((a) => a.code);
    expect(codes).toContain('dramatized_mismatch');
    expect(codes).toContain('split_part_mismatch');
    expect(codes).toContain('sparse_provider_win');

    const spamBundleAnomalies = detectMatchAnomalies(input, {
      match: makeMatchCandidate({
        asin: 'B0SPAM0001',
        source: 'audible',
        title:
          'Preview Kindle Edition Brandon Sanderson Collection 3 Books Set (Arcanum Unbounded, Elantris & Warbreaker): Unabridged Insights High Quality Trending Title',
        authors: ['Brandon Sanderson'],
        narrators: [],
        durationSec: null,
      }),
      confidence: 85,
      breakdown: 'Title 78% · Author 100%',
    });
    const spamCodes = spamBundleAnomalies.map((a) => a.code);
    expect(spamCodes).toContain('title_drift');
    expect(spamCodes).toContain('omnibus_mismatch');
    expect(spamCodes).toContain('summary_guide_mismatch');
  });

  it('flags narrator overwrite, duration mismatch, and sequence changes', () => {
    const anomalies = detectMatchAnomalies(
      {
        title: 'Warbreaker',
        authors: ['Brandon Sanderson'],
        narrators: ['James Yaegashi'],
        series: 'Warbreaker',
        seriesIndex: '1',
        durationSec: 24 * 3600 + 51 * 60,
      },
      {
        match: makeMatchCandidate({
          asin: 'B0ALT00001',
          source: 'audible',
          title: 'Warbreaker',
          authors: ['Brandon Sanderson'],
          narrators: ['Alyssa Bresnahan'],
          seriesList: [{ name: 'Warbreaker', sequence: '2' }],
          durationSec: 17 * 3600,
        }),
        confidence: 80,
        breakdown: 'Title 100%',
      }
    );

    const codes = anomalies.map((a) => a.code);
    expect(codes).toContain('narrator_overwritten');
    expect(codes).toContain('duration_mismatch');
    expect(codes).toContain('sequence_changed');
  });

  it('reports zero anomalies for a clean match', () => {
    const anomalies = detectMatchAnomalies(
      {
        title: 'Warbreaker',
        authors: ['Brandon Sanderson'],
        narrators: ['James Yaegashi'],
        series: 'Warbreaker',
        seriesIndex: null,
        durationSec: 24 * 3600 + 51 * 60,
      },
      {
        match: makeMatchCandidate({
          asin: '',
          source: 'hardcover',
          title: 'Warbreaker',
          authors: ['Brandon Sanderson'],
          narrators: [],
          seriesList: [{ name: 'Warbreaker', sequence: '1' }],
          durationSec: 23 * 3600 + 42 * 60,
        }),
        confidence: 86,
        breakdown: 'Title 100% · Author 100%',
      }
    );

    expect(anomalies).toEqual([]);
  });

  it('diffs baseline and current audit reports into improved vs regressed', () => {
    const baseItem = {
      id: 'inbox:warbreaker',
      source: 'inbox' as const,
      label: 'Warbreaker (James Yaegashi)',
      relativePath: 'Brandon Sanderson/Cosmere/Warbreaker/James Yaegashi/Warbreaker.m4b',
      localTitle: 'Warbreaker',
      localAuthors: ['Brandon Sanderson'],
      localNarrators: ['James Yaegashi'],
      localDurationSec: 89460,
      matched: true,
      matchedTitle: 'Nightblood',
      matchedSource: 'hardcover',
      matchedAsin: '',
      matchedNarrators: [],
      matchedSeries: 'Warbreaker',
      matchedSequence: '2',
      confidence: 85,
      breakdown: 'Title 78%',
      anomalies: [
        { code: 'title_drift' as const, severity: 'high' as const, message: 'Title drifted' },
      ],
    };

    const baseline: MatchAuditReport = {
      version: 1,
      generatedAt: '2026-12-24T00:00:00Z',
      source: 'inbox',
      totalAudited: 1,
      matchedCount: 1,
      flaggedCount: 1,
      items: [baseItem],
    };

    const current: MatchAuditReport = {
      ...baseline,
      flaggedCount: 0,
      items: [
        {
          ...baseItem,
          matchedTitle: 'Warbreaker',
          matchedSequence: '1',
          confidence: 86,
          anomalies: [],
        },
      ],
    };

    const diff = diffAuditReports(baseline, current);
    expect(diff.comparedCount).toBe(1);
    expect(diff.improved).toHaveLength(1);
    expect(diff.regressed).toHaveLength(0);
    expect(diff.improved[0]?.beforeTitle).toBe('Nightblood');
    expect(diff.improved[0]?.afterTitle).toBe('Warbreaker');
  });
});
