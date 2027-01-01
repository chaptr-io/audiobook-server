import { describe, expect, it } from 'bun:test';
import {
  applyAudioCreditsToItem,
  applyManualMatchToItem,
  resetItemToEmbeddedMetadata,
  revertEmbeddedMetadataFields,
} from '../src/components/inbox/inbox-item-mutations';
import type { AudibleBookMatch, InboxStagedItem } from '../src/types/api';

function makeStagedItem(overrides: Partial<InboxStagedItem> = {}): InboxStagedItem {
  return {
    id: 'item-1',
    sourceKind: 'directory',
    sourceRelativePath: 'Author/Book',
    sourcePath: '/inbox/Author/Book',
    mediaKind: 'audiobook',
    selected: true,
    status: 'ready',
    statusReasons: [],
    title: 'Original Title',
    subtitle: 'Original Sub',
    authors: ['Original Author'],
    narrators: ['Original Narrator'],
    series: 'Original Series',
    seriesIndex: '1',
    publishedYear: 2020,
    publishedDate: '2020-01-01',
    publisher: 'Original Pub',
    description: 'Original desc',
    genres: ['Sci-Fi'],
    tags: ['space'],
    language: 'en',
    asin: 'B000000001',
    isbn: '9780000000001',
    explicit: false,
    abridged: false,
    dramatized: false,
    coverUrl: 'https://example.com/old.jpg',
    durationSec: 36000,
    sizeBytes: 100000,
    trackCount: 1,
    tracks: [],
    matchStatus: 'matched',
    matchConfidence: 92,
    matchBreakdown: 'Auto matched',
    matchedSource: 'audible:us',
    matchedSourceUrl: 'https://audible.com/pd/B000000001',
    matchedMethod: 'auto',
    matchedAt: '2026-01-01T00:00:00.000Z',
    libraryId: 'lib-1',
    libraryFolderId: 'folder-1',
    targetRelativePath: 'Author/Book',
    targetBookId: 'existing-book-1',
    importAction: 'merge_audio',
    forceCreateNew: true,
    replaceExistingEbook: true,
    embeddedMetadata: {
      title: 'Embedded Title',
      subtitle: 'Embedded Sub',
      authors: ['Embedded Author'],
      narrators: ['Embedded Narrator'],
      series: 'Embedded Series',
      seriesIndex: '2',
      publishedYear: 2019,
      publishedDate: '2019-05-01',
      publisher: 'Embedded Pub',
      description: 'Embedded desc',
      genres: ['Fantasy'],
      tags: ['magic'],
      language: 'en',
      asin: 'B00EMBED01',
      isbn: '9780000000002',
      explicit: true,
      abridged: true,
      dramatized: true,
    },
    ...overrides,
  } as InboxStagedItem;
}

function makeMatch(overrides: Partial<AudibleBookMatch> = {}): AudibleBookMatch {
  return {
    asin: 'B00NEWMATCH',
    title: 'Matched Title',
    subtitle: 'Matched Sub',
    authors: ['Jane Doe', 'John Smith (translator)'],
    narrators: ['New Narrator'],
    seriesList: [{ name: 'New Series', sequence: '3' }],
    publishedYear: 2024,
    publishedDate: '2024-06-15',
    publisher: 'New Pub',
    description: 'New desc',
    genres: ['Mystery'],
    tags: ['detective'],
    language: 'en',
    isbn: '9781111111111',
    explicit: true,
    abridged: false,
    dramatized: true,
    coverUrl: 'https://example.com/new.jpg',
    region: 'us',
    source: 'audible',
    sourceUrl: 'https://audible.com/pd/B00NEWMATCH',
    ...overrides,
  } as AudibleBookMatch;
}

describe('inbox-item-mutations', () => {
  it('applyManualMatchToItem applies full match, filters translators, and resets import action', () => {
    const item = makeStagedItem();
    const next = applyManualMatchToItem(item, {
      match: makeMatch(),
      matchMediaType: 'audiobook',
      excludeTranslators: true,
      nowIso: '2026-06-01T12:00:00.000Z',
    });

    expect(next.title).toBe('Matched Title');
    expect(next.authors).toEqual(['Jane Doe']);
    expect(next.series).toBe('New Series');
    expect(next.seriesIndex).toBe('3');
    expect(next.matchStatus).toBe('manual');
    expect(next.matchConfidence).toBe(100);
    expect(next.matchedSource).toBe('audible:us');
    expect(next.matchedAt).toBe('2026-06-01T12:00:00.000Z');
    expect(next.importAction).toBeUndefined();
    expect(next.forceCreateNew).toBe(false);
    expect(next.targetBookId).toBeNull();
    expect(next.replaceExistingEbook).toBe(false);
  });

  it('applyManualMatchToItem preserves existing audiobook match provenance on ebook supplemental cherry-pick', () => {
    const item = makeStagedItem({ matchStatus: 'matched', matchConfidence: 92 });
    const next = applyManualMatchToItem(item, {
      match: makeMatch({ source: 'open_library', description: 'Ebook blurb' }),
      selectedFields: new Set(['description', 'isbn']),
      matchMediaType: 'ebook',
      excludeTranslators: true,
    });

    expect(next.title).toBe('Original Title');
    expect(next.description).toBe('Ebook blurb');
    expect(next.isbn).toBe('9781111111111');
    expect(next.matchStatus).toBe('matched');
    expect(next.matchConfidence).toBe(92);
    expect(next.matchedSource).toBe('audible:us');
  });

  it('applyAudioCreditsToItem updates only provided credit fields and keeps fallback transcript', () => {
    const item = makeStagedItem({ audioTranscript: 'Existing transcript' });
    const next = applyAudioCreditsToItem(item, {
      fields: ['narrators', 'series'],
      narrators: ['Detected Narrator'],
      series: { name: 'Detected Series', sequence: '4' },
      transcript: '   ',
    });

    expect(next.title).toBe('Original Title');
    expect(next.narrators).toEqual(['Detected Narrator']);
    expect(next.series).toBe('Detected Series');
    expect(next.seriesIndex).toBe('4');
    expect(next.audioTranscript).toBe('Existing transcript');
  });

  it('revertEmbeddedMetadataFields only clears import target when bibliographic fields are reverted', () => {
    const item = makeStagedItem();

    const nonBib = revertEmbeddedMetadataFields(item, ['description', 'flags']);
    expect(nonBib.description).toBe('Embedded desc');
    expect(nonBib.explicit).toBe(true);
    expect(nonBib.targetBookId).toBe('existing-book-1');
    expect(nonBib.importAction).toBe('merge_audio');

    const bib = revertEmbeddedMetadataFields(item, ['title', 'authors']);
    expect(bib.title).toBe('Embedded Title');
    expect(bib.authors).toEqual(['Embedded Author']);
    expect(bib.targetBookId).toBeNull();
    expect(bib.importAction).toBeUndefined();
    expect(bib.forceCreateNew).toBe(false);
    expect(bib.replaceExistingEbook).toBe(false);
  });

  it('resetItemToEmbeddedMetadata restores all embedded fields and clears match provenance', () => {
    const item = makeStagedItem();
    const next = resetItemToEmbeddedMetadata(item);

    expect(next.title).toBe('Embedded Title');
    expect(next.authors).toEqual(['Embedded Author']);
    expect(next.coverUrl).toBeNull();
    expect(next.matchStatus).toBe('unmatched');
    expect(next.matchConfidence).toBeNull();
    expect(next.matchedSource).toBeNull();
    expect(next.targetBookId).toBeNull();
  });
});
