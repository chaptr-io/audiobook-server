import { describe, expect, it } from 'bun:test';
import { DEFAULT_AUTO_MATCH_SETTINGS } from '../src/lib/app-settings';
import {
  pickBestAudibleMatch,
  type QuickMatchBookInput,
  scoreAudibleCandidate,
} from '../src/lib/audible-match';
import { runAutoMatchForBook } from '../src/lib/auto-match';
import {
  createMultiProviderFetchMock,
  generateAdversarialDecoys,
  makeMatchCandidate,
} from './helpers/match-harness';

interface CanonicalCase {
  name: string;
  localBook: QuickMatchBookInput;
  trueMatch: ReturnType<typeof makeMatchCandidate>;
}

const CANONICAL_STANDARD_BOOKS: CanonicalCase[] = [
  {
    name: 'series-named Book #1 with alternate narrator and 5% runtime variance (Warbreaker / James Yaegashi)',
    localBook: {
      title: 'Warbreaker',
      authors: ['Brandon Sanderson'],
      narrators: ['James Yaegashi'],
      series: 'Warbreaker',
      seriesIndex: null,
      durationSec: 24 * 3600 + 51 * 60,
      relativePath:
        'Brandon Sanderson/Cosmere/Warbreaker/James Yaegashi/Warbreaker (Unabridged).m4b',
      trackFilenames: ['Warbreaker (Unabridged).m4b'],
    },
    trueMatch: makeMatchCandidate({
      asin: '',
      externalId: 'hc:warbreaker-1',
      source: 'hardcover',
      title: 'Warbreaker',
      authors: ['Brandon Sanderson'],
      narrators: [],
      seriesList: [{ name: 'Warbreaker', sequence: '1' }],
      durationSec: 23 * 3600 + 42 * 60,
    }),
  },
  {
    name: 'series-named Book #1 standalone title (Dune)',
    localBook: {
      title: 'Dune',
      authors: ['Frank Herbert'],
      narrators: ['Simon Vance'],
      series: 'Dune',
      seriesIndex: null,
      durationSec: 21 * 3600 + 2 * 60,
      relativePath: 'Frank Herbert/Dune/Dune.m4b',
      trackFilenames: ['Dune.m4b'],
    },
    trueMatch: makeMatchCandidate({
      asin: 'B002V1OF70',
      source: 'audible',
      title: 'Dune',
      authors: ['Frank Herbert'],
      narrators: ['Scott Brick', 'Simon Vance'],
      seriesList: [{ name: 'Dune', sequence: '1' }],
      durationSec: 21 * 3600 + 2 * 60,
    }),
  },
  {
    name: 'numbered series book with distinct title (The Way of Kings)',
    localBook: {
      title: 'The Way of Kings',
      authors: ['Brandon Sanderson'],
      narrators: ['Michael Kramer', 'Kate Reading'],
      series: 'The Stormlight Archive',
      seriesIndex: '1',
      durationSec: 45 * 3600 + 29 * 60,
      relativePath: 'Brandon Sanderson/The Stormlight Archive/01 - The Way of Kings.m4b',
      trackFilenames: ['01 - The Way of Kings.m4b'],
    },
    trueMatch: makeMatchCandidate({
      asin: 'B003ZWFO7E',
      source: 'audible',
      title: 'The Way of Kings',
      subtitle: 'Book One of the Stormlight Archive',
      authors: ['Brandon Sanderson'],
      narrators: ['Michael Kramer', 'Kate Reading'],
      seriesList: [{ name: 'The Stormlight Archive', sequence: '1' }],
      durationSec: 45 * 3600 + 30 * 60,
    }),
  },
  {
    name: 'standalone book with no series (Project Hail Mary)',
    localBook: {
      title: 'Project Hail Mary',
      authors: ['Andy Weir'],
      narrators: ['Ray Porter'],
      durationSec: 16 * 3600 + 10 * 60,
      relativePath: 'Andy Weir/Project Hail Mary.m4b',
      trackFilenames: ['Project Hail Mary.m4b'],
    },
    trueMatch: makeMatchCandidate({
      asin: 'B08G9PRS1K',
      source: 'audible',
      title: 'Project Hail Mary',
      authors: ['Andy Weir'],
      narrators: ['Ray Porter'],
      seriesList: [],
      durationSec: 16 * 3600 + 10 * 60,
    }),
  },
];

describe('Auto-Match Adversarial Invariants', () => {
  for (const testCase of CANONICAL_STANDARD_BOOKS) {
    describe(testCase.name, () => {
      const decoys = generateAdversarialDecoys(testCase.localBook);
      const trueScore = scoreAudibleCandidate(testCase.localBook, testCase.trueMatch);

      it('true match always beats every generated adversarial decoy', () => {
        expect(trueScore.disqualified).toBe(false);
        for (const decoy of decoys) {
          const decoyScore = scoreAudibleCandidate(testCase.localBook, decoy.candidate);
          const picked = pickBestAudibleMatch(testCase.localBook, [
            decoy.candidate,
            testCase.trueMatch,
          ]);
          const expectedKey = testCase.trueMatch.externalId || testCase.trueMatch.asin;
          const actualKey = picked?.externalId || picked?.asin;
          expect(
            actualKey,
            `Decoy "${decoy.label}" (score=${decoyScore.confidencePercent}%, ${decoyScore.breakdown}) beat true match (score=${trueScore.confidencePercent}%, ${trueScore.breakdown})`
          ).toBe(expectedKey);
        }
      });

      it('no dangerous decoy crosses confidentMatchThreshold when true match is absent', () => {
        const threshold = DEFAULT_AUTO_MATCH_SETTINGS.confidentMatchThreshold;
        for (const decoy of decoys) {
          if (!decoy.mustNeverBeConfidentAlone) continue;
          const decoyScore = scoreAudibleCandidate(testCase.localBook, decoy.candidate);
          const passedConfidently =
            !decoyScore.disqualified && decoyScore.confidencePercent >= threshold;
          expect(
            passedConfidently,
            `Decoy "${decoy.label}" falsely reached confident match (${decoyScore.confidencePercent}% >= ${threshold}%, ${decoyScore.breakdown})`
          ).toBe(false);
        }
      });

      it('stripping duration/narrator/series from a decoy never allows it to beat the true match', () => {
        for (const decoy of decoys) {
          const sparseDecoy = {
            ...decoy.candidate,
            durationSec: null,
            narrators: [],
            seriesList: [],
          };
          const picked = pickBestAudibleMatch(testCase.localBook, [
            sparseDecoy,
            testCase.trueMatch,
          ]);
          const expectedKey = testCase.trueMatch.externalId || testCase.trueMatch.asin;
          const actualKey = picked?.externalId || picked?.asin;
          expect(actualKey, `Sparse version of "${decoy.label}" beat true match`).toBe(expectedKey);
        }
      });
    });
  }

  it('multi-provider pipeline: sparse iTunes dramatized split-part and Hardcover sequel never beat Hardcover Warbreaker', async () => {
    const fetchFn = createMultiProviderFetchMock({
      audibleByRegion: {
        us: [],
        uk: [],
        au: [],
        ca: [],
      },
      hardcover: [
        {
          id: 9001,
          title: 'Nightblood',
          slug: 'nightblood',
          authors: ['Brandon Sanderson'],
          series: [{ name: 'Warbreaker', position: 2 }],
          editions: [],
        },
        {
          id: 9002,
          title: 'Warbreaker',
          slug: 'warbreaker',
          authors: ['Brandon Sanderson'],
          release_year: 2009,
          series: [{ name: 'Warbreaker', position: 1 }],
          editions: [
            {
              id: 501,
              audio_seconds: 23 * 3600 + 42 * 60,
              edition_format: 'Audiobook',
            },
          ],
        },
      ],
      itunes: [
        {
          collectionId: 1512345678,
          collectionName: 'Warbreaker: Tenth Anniversary Edition (1 of 2) [Dramatized Adaptation]',
          artistName: 'Brandon Sanderson',
          copyright: '℗ 2020 GraphicAudio',
        },
      ],
      googleBooks: [
        {
          id: 'gb-summary-1',
          title: 'Summary of Warbreaker',
          subtitle: 'Study Guide',
          authors: ['BookCaps'],
        },
      ],
    });

    const result = await runAutoMatchForBook({
      input: {
        title: 'Warbreaker',
        authors: ['Brandon Sanderson'],
        narrators: ['James Yaegashi'],
        series: 'Warbreaker',
        seriesIndex: null,
        durationSec: 24 * 3600 + 51 * 60,
        relativePath:
          'Brandon Sanderson/Cosmere/Warbreaker/James Yaegashi/Warbreaker (Unabridged).m4b',
        trackFilenames: ['Warbreaker (Unabridged).m4b'],
      },
      region: 'us',
      fetchFn,
      hardcoverToken: 'test-token',
      autoMatchSettings: {
        ...DEFAULT_AUTO_MATCH_SETTINGS,
        // Force multi-provider evaluation past Hardcover so iTunes & Google Books compete directly
        confidentMatchThreshold: 95,
      },
    });

    expect(result.match?.title).toBe('Warbreaker');
    expect(result.match?.source).toBe('hardcover');
    expect(result.match?.seriesList[0]).toEqual({ name: 'Warbreaker', sequence: '1' });
  });

  it('inverse parity: local GraphicAudio (1 of 2) prefers dramatized split edition over standard edition', () => {
    const localGA: QuickMatchBookInput = {
      title: 'Warbreaker (1 of 2) (GraphicAudio)',
      authors: ['Brandon Sanderson'],
      narrators: ['Full Cast'],
      durationSec: 8 * 3600 + 55 * 60,
    };
    const standardEdition = makeMatchCandidate({
      asin: 'B018UG5HJY',
      title: 'Warbreaker',
      authors: ['Brandon Sanderson'],
      narrators: ['Alyssa Bresnahan'],
      durationSec: 24 * 3600 + 56 * 60,
    });
    const gaPart1 = makeMatchCandidate({
      asin: '',
      externalId: 'itunes:ga-1',
      source: 'itunes',
      title: 'Warbreaker: Tenth Anniversary Edition (1 of 2) [Dramatized Adaptation]',
      authors: ['Brandon Sanderson'],
      publisher: 'GraphicAudio',
      narrators: [],
      durationSec: null,
    });

    const picked = pickBestAudibleMatch(localGA, [standardEdition, gaPart1]);
    expect(picked?.externalId).toBe('itunes:ga-1');
  });

  it('inverse parity: local omnibus prefers omnibus edition over single book', () => {
    const localOmnibus: QuickMatchBookInput = {
      title: 'Mistborn Trilogy Boxed Set (Books 1-3)',
      authors: ['Brandon Sanderson'],
      durationSec: 80 * 3600,
    };
    const singleBook = makeMatchCandidate({
      asin: 'B0SINGLE01',
      title: 'Mistborn',
      authors: ['Brandon Sanderson'],
      seriesList: [{ name: 'Mistborn', sequence: '1' }],
      durationSec: 24 * 3600,
    });
    const omnibus = makeMatchCandidate({
      asin: 'B0OMNIBUS1',
      title: 'Mistborn Trilogy Omnibus',
      subtitle: 'Books 1-3',
      authors: ['Brandon Sanderson'],
      seriesList: [{ name: 'Mistborn', sequence: '1-3' }],
      durationSec: 79 * 3600 + 45 * 60,
    });

    const picked = pickBestAudibleMatch(localOmnibus, [singleBook, omnibus]);
    expect(picked?.asin).toBe('B0OMNIBUS1');
  });
});
