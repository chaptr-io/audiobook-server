import { describe, expect, it } from 'bun:test';
import {
  buildHardcoverAutoMatchQueries,
  computeHardcoverProgressPayload,
  HARDCOVER_STATUS,
  HardcoverClient,
  type HardcoverEdition,
  normalizeHardcoverSearchQuery,
  normalizeHardcoverToken,
  pickBestEdition,
  scoreBookMatch,
} from './hardcover';

describe('hardcover helpers', () => {
  it('normalizes tokens with or without Bearer prefix', () => {
    expect(normalizeHardcoverToken('  Bearer hc_abc123  ')).toBe('hc_abc123');
    expect(normalizeHardcoverToken('bearer hc_xyz')).toBe('hc_xyz');
    expect(normalizeHardcoverToken('hc_raw_token')).toBe('hc_raw_token');
  });

  it('picks exact ASIN/ISBN edition first, then closest audio duration edition', () => {
    const editions: HardcoverEdition[] = [
      {
        id: 1,
        bookId: 10,
        title: 'Paperback',
        editionFormat: 'Paperback',
        isbn10: null,
        isbn13: '9780441172719',
        asin: null,
        audioSeconds: null,
        pages: 688,
      },
      {
        id: 2,
        bookId: 10,
        title: 'Audiobook Short',
        editionFormat: 'Audiobook',
        isbn10: null,
        isbn13: null,
        asin: 'B000123456',
        audioSeconds: 36000,
        pages: null,
      },
      {
        id: 3,
        bookId: 10,
        title: 'Audiobook Unabridged',
        editionFormat: 'Audiobook',
        isbn10: null,
        isbn13: null,
        asin: 'B000999999',
        audioSeconds: 75600,
        pages: null,
      },
    ];

    expect(pickBestEdition(editions, { asin: 'B000123456' })?.id).toBe(2);
    expect(pickBestEdition(editions, { isbn: '978-0441172719' })?.id).toBe(1);
    expect(pickBestEdition(editions, { localDurationSec: 75000 })?.id).toBe(3);
  });

  it('scores strict Title + Author matches accurately and rejects mismatches', () => {
    expect(
      scoreBookMatch(
        { title: 'Project Hail Mary (Unabridged)', author: 'Andy Weir' },
        { title: 'Project Hail Mary', authors: ['Andy Weir'] }
      )
    ).toBeGreaterThanOrEqual(0.95);

    expect(
      scoreBookMatch(
        { title: 'Dune', author: 'Frank Herbert' },
        { title: 'Dune: Book One', authors: ['Frank Herbert'] }
      )
    ).toBeGreaterThanOrEqual(0.85);

    // Same title, different author -> rejected
    expect(
      scoreBookMatch(
        { title: 'The Outsider', author: 'Stephen King' },
        { title: 'The Outsider', authors: ['Albert Camus'] }
      )
    ).toBe(0);

    // Different title, same author -> rejected
    expect(
      scoreBookMatch(
        { title: 'The Martian', author: 'Andy Weir' },
        { title: 'Artemis', authors: ['Andy Weir'] }
      )
    ).toBe(0);

    // Spaced vs compact vs undotted author initials -> exact match
    expect(
      scoreBookMatch(
        { title: 'Steel World', author: 'B. V. Larson' },
        { title: 'Steel World', authors: ['B.V. Larson'] }
      )
    ).toBe(1);

    expect(
      scoreBookMatch(
        { title: 'Steel World', author: 'B. V. Larson' },
        { title: 'Steel World', authors: ['BV Larson'] }
      )
    ).toBe(1);

    // Multi-author local string still matches primary Hardcover author
    expect(
      scoreBookMatch(
        { title: 'Steel World', author: 'B. V. Larson, David VanDyke' },
        { title: 'Steel World', authors: ['B.V. Larson'] }
      )
    ).toBe(1);
  });

  it('normalizes spaced initials in Hardcover search queries and builds fallback queries', () => {
    expect(normalizeHardcoverSearchQuery('Steel World B. V. Larson')).toBe(
      'Steel World B.V. Larson'
    );
    expect(normalizeHardcoverSearchQuery('The Hobbit J. R. R. Tolkien')).toBe(
      'The Hobbit J.R.R. Tolkien'
    );
    expect(normalizeHardcoverSearchQuery('Dune Frank Herbert')).toBe('Dune Frank Herbert');
    expect(normalizeHardcoverSearchQuery('  John  A.  Smith  ')).toBe('John A. Smith');

    expect(buildHardcoverAutoMatchQueries('Steel World', 'B. V. Larson')).toEqual([
      'Steel World B.V. Larson',
      'Steel World Larson',
      'Steel World',
    ]);
    expect(buildHardcoverAutoMatchQueries('Project Hail Mary (Unabridged)', 'Andy Weir')).toEqual([
      'Project Hail Mary Andy Weir',
      'Project Hail Mary Weir',
      'Project Hail Mary',
    ]);
    expect(buildHardcoverAutoMatchQueries('Dune', null)).toEqual(['Dune']);
  });

  it('computes audio_seconds or proportional pages payload for reading & finished states', () => {
    const audioReading = computeHardcoverProgressPayload({
      overallPositionSec: 1800,
      durationSec: 3600,
      isFinished: false,
      editionAudioSeconds: 7200,
    });
    expect(audioReading.statusId).toBe(HARDCOVER_STATUS.CURRENTLY_READING);
    expect(audioReading.progressSeconds).toBe(3600);
    expect(audioReading.finishedAt).toBeNull();

    const audioFinished = computeHardcoverProgressPayload({
      overallPositionSec: 3500,
      durationSec: 3600,
      isFinished: true,
      finishedAt: '2026-12-01T10:00:00.000Z',
      editionAudioSeconds: 7200,
    });
    expect(audioFinished.statusId).toBe(HARDCOVER_STATUS.READ);
    expect(audioFinished.progressSeconds).toBe(7200);
    expect(audioFinished.finishedAt).toBe('2026-12-01');

    const pagesFallback = computeHardcoverProgressPayload({
      overallPositionSec: 900,
      durationSec: 3600,
      isFinished: false,
      editionAudioSeconds: null,
      editionPages: 400,
    });
    expect(pagesFallback.progressPages).toBe(100);
    expect(pagesFallback.progressSeconds).toBeUndefined();
  });
});

describe('HardcoverClient', () => {
  it('calls getMe with Bearer header and retries transient 429 responses', async () => {
    let attempts = 0;
    const client = new HardcoverClient({
      token: 'Bearer hc_test_token',
      minRequestIntervalMs: 0,
      maxRetries: 2,
      fetchFn: async (_url, init) => {
        attempts++;
        const auth = (init?.headers as Record<string, string>)?.Authorization;
        expect(auth).toBe('Bearer hc_test_token');
        if (attempts === 1) {
          return new Response('Too Many Requests', {
            status: 429,
            headers: { 'retry-after': '1' },
          });
        }
        return new Response(
          JSON.stringify({ data: { me: [{ id: 42, username: 'alice_reads' }] } }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      },
    });

    const me = await client.getMe();
    expect(attempts).toBe(2);
    expect(me).toEqual({ id: 42, username: 'alice_reads' });
  });
});
