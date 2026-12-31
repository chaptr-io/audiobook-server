import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { type AppDatabase, createDatabase, runMigrations } from '../db';
import {
  DEFAULT_AUTO_MATCH_SETTINGS,
  getAutoMatchSettings,
  normalizeAutoMatchSettings,
  setAutoMatchSettings,
} from './app-settings';
import { parseAudibleProduct, type AudibleBookMatch } from './audible';
import {
  pickBestAudibleMatch,
  type QuickMatchBookInput,
  scoreAudibleCandidate,
} from './audible-match';
import { resolveAutoMatchProviders, resolveAutoMatchProvidersForMedia } from './metadata-providers';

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

  test('persists, normalizes, and resolves ebookProviders independently of audiobook providers', () => {
    const updated = setAutoMatchSettings(db, {
      providers: [
        { id: 'audible', enabled: true },
        { id: 'itunes', enabled: false },
        { id: 'hardcover', enabled: false },
        { id: 'google_books', enabled: false },
        { id: 'open_library', enabled: false },
      ],
      ebookProviders: [
        { id: 'google_books', enabled: true },
        { id: 'open_library', enabled: true },
        { id: 'hardcover', enabled: false },
      ],
    });

    expect(updated.ebookProviders).toEqual([
      { id: 'google_books', enabled: true },
      { id: 'open_library', enabled: true },
      { id: 'hardcover', enabled: false },
      { id: 'itunes', enabled: true },
    ]);
    expect(resolveAutoMatchProvidersForMedia(updated, true, 'audiobook')).toEqual(['audible']);
    expect(resolveAutoMatchProvidersForMedia(updated, true, 'ebook')).toEqual([
      'google_books',
      'open_library',
      'itunes',
    ]);

    const normalizedAllDisabled = normalizeAutoMatchSettings({
      ebookProviders: [
        { id: 'google_books', enabled: false },
        { id: 'open_library', enabled: false },
        { id: 'hardcover', enabled: false },
        { id: 'itunes', enabled: false },
      ],
    });
    expect(normalizedAllDisabled.ebookProviders).toHaveLength(4);
    expect(normalizedAllDisabled.ebookProviders.some((p) => p.enabled)).toBe(true);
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

  test('parseAudibleProduct sets dramatized=true and strips dramatized tag from title while keeping canonical series', () => {
    const parsed = parseAudibleProduct(
      {
        asin: 'B09DRAMAT1',
        title: 'Alcatraz Versus The Evil Librarians [Dramatized Adaptation]',
        authors: [{ name: 'Brandon Sanderson' }],
        narrators: [{ name: 'Full Cast' }],
        series: [{ title: 'Alcatraz versus the Evil Librarians', sequence: '1' }],
        publisher_name: 'GraphicAudio',
        runtime_length_min: 334,
      },
      'us'
    );

    expect(parsed).not.toBeNull();
    expect(parsed?.dramatized).toBe(true);
    expect(parsed?.title).toBe('Alcatraz Versus The Evil Librarians');
    expect(parsed?.seriesList).toEqual([
      { name: 'Alcatraz versus the Evil Librarians', sequence: '1' },
    ]);

    const standard = parseAudibleProduct(
      {
        asin: 'B00STD0001',
        title: 'Alcatraz Versus The Evil Librarians',
        authors: [{ name: 'Brandon Sanderson' }],
        narrators: [{ name: 'Ramon de Ocampo' }],
        series: [{ title: 'Alcatraz versus the Evil Librarians', sequence: '1' }],
        publisher_name: 'Recorded Books',
      },
      'us'
    );
    expect(standard?.dramatized).toBe(false);
    expect(standard?.title).toBe('Alcatraz Versus The Evil Librarians');
  });
});
