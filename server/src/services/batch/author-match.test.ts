import { describe, expect, test } from 'bun:test';
import type { AudnexusAuthorMatch } from '../../lib/audible';
import { pickBestAudnexusAuthorMatch, scoreAuthorNameExactness } from './author-match';

describe('batch author-match', () => {
  test('scoreAuthorNameExactness scores exact, compact-initials, and token-overlap names', () => {
    expect(scoreAuthorNameExactness('Brandon Sanderson', 'brandon sanderson')).toBe(1);
    expect(scoreAuthorNameExactness('JRR Tolkien', 'J. R. R. Tolkien')).toBe(0.96);
    expect(scoreAuthorNameExactness('Brandon Sanderson', 'Completely Different')).toBe(0);
  });

  test('pickBestAudnexusAuthorMatch prefers richer metadata among high-confidence matches', () => {
    const candidates: AudnexusAuthorMatch[] = [
      { asin: 'A1', name: 'Brandon Sanderson', imageUrl: null, description: null, region: 'us' },
      {
        asin: 'A2',
        name: 'Brandon Sanderson',
        imageUrl: 'https://example.com/a2.jpg',
        description: 'Fantasy author',
        region: 'us',
      },
    ];

    const picked = pickBestAudnexusAuthorMatch('Brandon Sanderson', candidates, true, true);
    expect(picked?.asin).toBe('A2');
  });

  test('pickBestAudnexusAuthorMatch rejects low-confidence candidates', () => {
    const candidates: AudnexusAuthorMatch[] = [
      {
        asin: 'A1',
        name: 'Totally Unrelated',
        imageUrl: 'https://example.com/a1.jpg',
        description: 'Bio',
        region: 'us',
      },
    ];
    expect(pickBestAudnexusAuthorMatch('Brandon Sanderson', candidates, true, true)).toBeNull();
  });
});
