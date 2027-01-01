import { describe, expect, it } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { type AutoMatchSettings, DEFAULT_AUTO_MATCH_SETTINGS } from '../src/lib/app-settings';
import type { AudibleBookMatch, AudibleRegion } from '../src/lib/audible';
import type { QuickMatchBookInput } from '../src/lib/audible-match';
import { runAutoMatchForBook } from '../src/lib/auto-match';
import { createReplayFetchMock, type RecordedHttpExchange } from './helpers/match-harness';

interface CorpusFixtureExpectation {
  matched: boolean;
  title?: string;
  asin?: string;
  source?: AudibleBookMatch['source'];
  seriesName?: string;
  seriesSequence?: string | null;
  minConfidence?: number;
  forbiddenTitles?: string[];
  preserveLocalNarrator?: boolean;
}

interface MatchCorpusFixture {
  name: string;
  region?: AudibleRegion;
  mediaType?: 'audiobook' | 'ebook';
  hasHardcoverToken?: boolean;
  autoMatchSettings?: Partial<AutoMatchSettings>;
  input: QuickMatchBookInput;
  exchanges: RecordedHttpExchange[];
  expect: CorpusFixtureExpectation;
}

const CORPUS_DIR = join(import.meta.dir, 'fixtures', 'match-corpus');
const fixtureFiles = readdirSync(CORPUS_DIR)
  .filter((f) => f.endsWith('.json'))
  .sort();

describe('Auto-Match Golden Corpus Replay', () => {
  it('discovers at least one golden corpus fixture', () => {
    expect(fixtureFiles.length).toBeGreaterThan(0);
  });

  for (const filename of fixtureFiles) {
    const raw = readFileSync(join(CORPUS_DIR, filename), 'utf8');
    const fixture = JSON.parse(raw) as MatchCorpusFixture;

    it(`${filename}: ${fixture.name}`, async () => {
      const fetchFn = createReplayFetchMock(fixture.exchanges);
      const settings: AutoMatchSettings = {
        ...DEFAULT_AUTO_MATCH_SETTINGS,
        ...fixture.autoMatchSettings,
      };

      const res = await runAutoMatchForBook({
        input: fixture.input,
        region: fixture.region ?? 'us',
        mediaType: fixture.mediaType ?? 'audiobook',
        fetchFn,
        hardcoverToken: fixture.hasHardcoverToken ? 'corpus-replay-token' : undefined,
        autoMatchSettings: settings,
      });

      if (!fixture.expect.matched) {
        expect(res.match).toBeNull();
        return;
      }

      expect(res.match, `Expected a match (breakdown: ${res.breakdown ?? 'none'})`).not.toBeNull();
      const match = res.match!;

      if (fixture.expect.forbiddenTitles) {
        for (const forbidden of fixture.expect.forbiddenTitles) {
          expect(match.title).not.toBe(forbidden);
        }
      }
      if (fixture.expect.title !== undefined) {
        expect(match.title).toBe(fixture.expect.title);
      }
      if (fixture.expect.asin !== undefined) {
        expect(match.asin).toBe(fixture.expect.asin);
      }
      if (fixture.expect.source !== undefined) {
        expect(match.source).toBe(fixture.expect.source);
      }
      if (fixture.expect.seriesName !== undefined) {
        expect(match.seriesList[0]?.name).toBe(fixture.expect.seriesName);
      }
      if (fixture.expect.seriesSequence !== undefined) {
        expect(match.seriesList[0]?.sequence ?? null).toBe(fixture.expect.seriesSequence);
      }
      if (fixture.expect.minConfidence !== undefined) {
        expect(res.confidence ?? 0).toBeGreaterThanOrEqual(fixture.expect.minConfidence);
      }
      if (fixture.expect.preserveLocalNarrator) {
        expect(match.narrators).toEqual([]);
      }
    });
  }
});
