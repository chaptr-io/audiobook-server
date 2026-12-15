import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { type AppDatabase, createDatabase, runMigrations } from '../db';
import {
  DEFAULT_AUTO_MATCH_SETTINGS,
  getAutoMatchSettings,
  normalizeAutoMatchSettings,
  setAutoMatchSettings,
} from './app-settings';
import type { AudibleBookMatch } from './audible';
import {
  pickBestAudibleMatch,
  type QuickMatchBookInput,
  scoreAudibleCandidate,
} from './audible-match';
import { resolveAutoMatchProviders } from './metadata-providers';

describe('Auto Match settings', () => {
  let db: AppDatabase;
  let closeDb: () => void;

  beforeEach(() => {
    const created = createDatabase(':memory:');
    db = created.db;
    closeDb = created.close;
    runMigrations(db);
  });

  afterEach(() => {
    closeDb();
  });

  test('returns default settings when unset', () => {
    const settings = getAutoMatchSettings(db);
    expect(settings).toEqual(DEFAULT_AUTO_MATCH_SETTINGS);
  });

  test('persists custom provider order, toggles, audnexus flag, and minConfidence', () => {
    const updated = setAutoMatchSettings(db, {
      providers: [
        { id: 'google_books', enabled: true },
        { id: 'open_library', enabled: true },
        { id: 'audible', enabled: false },
        { id: 'itunes', enabled: false },
        { id: 'hardcover', enabled: true },
        { id: 'librivox', enabled: true },
        { id: 'internet_archive', enabled: false },
      ],
      enrichAudibleWithAudnexus: false,
      minConfidence: 75,
      confidentMatchThreshold: 85,
    });

    expect(updated.providers.map((p) => p.id)).toEqual([
      'google_books',
      'open_library',
      'audible',
      'itunes',
      'hardcover',
      'librivox',
      'internet_archive',
    ]);
    expect(updated.enrichAudibleWithAudnexus).toBe(false);
    expect(updated.minConfidence).toBe(75);
    expect(updated.confidentMatchThreshold).toBe(85);
    expect(getAutoMatchSettings(db)).toEqual(updated);
  });

  test('normalizes missing providers, clamps minConfidence, and ensures at least one enabled', () => {
    const normalized = normalizeAutoMatchSettings({
      providers: [
        { id: 'itunes', enabled: false },
        { id: 'audible', enabled: false },
      ],
      minConfidence: 150,
    });

    expect(normalized.providers).toHaveLength(7);
    expect(normalized.providers.some((p) => p.enabled)).toBe(true);
    expect(normalized.minConfidence).toBe(95);
  });

  test('resolveAutoMatchProviders respects order, enabled flags, and hardcover token', () => {
    const settings = normalizeAutoMatchSettings({
      providers: [
        { id: 'hardcover', enabled: true },
        { id: 'google_books', enabled: true },
        { id: 'audible', enabled: false },
        { id: 'librivox', enabled: true },
        { id: 'itunes', enabled: false },
        { id: 'open_library', enabled: false },
        { id: 'internet_archive', enabled: false },
      ],
    });

    expect(resolveAutoMatchProviders(settings, true)).toEqual([
      'hardcover',
      'google_books',
      'librivox',
    ]);
    expect(resolveAutoMatchProviders(settings, false)).toEqual(['google_books', 'librivox']);
  });

  test('pickBestAudibleMatch enforces optional minConfidence floor', () => {
    const input: QuickMatchBookInput = {
      title: 'The Way of Kings',
      subtitle: null,
      author: 'Brandon Sanderson',
      authors: ['Brandon Sanderson'],
      narrator: null,
      narrators: [],
      series: null,
      seriesIndex: null,
      seriesList: [],
      publishedYear: 2010,
      durationSec: null,
      asin: null,
      relativePath: 'Brandon Sanderson/The Way of Kings',
      primaryTrackFilename: '01.m4b',
      trackFilenames: ['01.m4b'],
    };

    const candidate: AudibleBookMatch = {
      asin: 'B003ZWFO7E',
      region: 'us',
      source: 'audible',
      title: 'The Way of Kings',
      subtitle: null,
      authors: ['Brandon Sanderson'],
      narrators: [],
      seriesList: [],
      publishedYear: 2010,
      publishedDate: '2010-08-31',
      publisher: 'Macmillan Audio',
      description: null,
      genres: [],
      tags: [],
      language: 'english',
      isbn: null,
      explicit: false,
      abridged: false,
      durationSec: null,
      coverUrl: null,
    };

    const scored = scoreAudibleCandidate(input, candidate);
    expect(pickBestAudibleMatch(input, [candidate], 0)).not.toBeNull();
    expect(pickBestAudibleMatch(input, [candidate], scored.confidencePercent + 1)).toBeNull();
  });
});
