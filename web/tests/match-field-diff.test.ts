import { describe, expect, it } from 'bun:test';
import {
  buildInitialDraft,
  buildManualMatchFieldPreviews,
  buildStagedMatchPayload,
  getDefaultInboxSelectedFields,
} from '../src/components/inbox/inbox-manual-match-helpers';
import {
  buildMatchDiffRow,
  formatSeriesList,
  formatSeriesSummary,
  getDefaultMatchSelection,
  getMatchCandidateKey,
  getMatchConfidenceBadgeClass,
  isRectangularDimensions,
  normalizeFieldCompare,
  resolveMatchConfidence,
  stripHtmlToText,
} from '../src/lib/match-field-diff';
import type { AudibleBookMatch, AudibleMatchConfidence, InboxStagedItem } from '../src/types/api';

const BASE_MATCH: AudibleBookMatch = {
  asin: 'B002V0QCYU',
  region: 'us',
  source: 'audible',
  title: 'Mistborn: The Final Empire',
  subtitle: 'Book 1',
  authors: ['Brandon Sanderson', 'Jane Doe (translator)'],
  narrators: ['Michael Kramer'],
  seriesList: [{ name: 'Mistborn', sequence: '1' }],
  description: '<p>A <b>heist</b> story.</p>',
  publisher: 'Macmillan Audio',
  publishedYear: 2024,
  publishedDate: 'May 14, 2024',
  language: 'English',
  isbn: null,
  durationSec: 88200,
  coverUrl: 'https://example.com/cover.jpg',
  genres: ['Fantasy'],
  tags: ['Epic'],
  abridged: false,
  explicit: false,
  dramatized: undefined,
};

describe('match-field-diff', () => {
  it('normalizes whitespace and case for field comparisons and strips HTML', () => {
    expect(normalizeFieldCompare('  Mistborn:   The Final Empire ')).toBe(
      'mistborn: the final empire'
    );
    expect(stripHtmlToText('<p>Hello <b>world</b>!</p>')).toBe('Hello world !');
    expect(stripHtmlToText(null)).toBe('');
  });

  it('formats series summaries and lists', () => {
    expect(formatSeriesSummary('Mistborn', '1')).toBe('Mistborn #1');
    expect(formatSeriesSummary(' Mistborn ', ' ')).toBe('Mistborn');
    expect(formatSeriesSummary('', '1')).toBe('');
    expect(
      formatSeriesList([
        { name: 'Mistborn', sequence: '1' },
        { name: 'Cosmere', sequence: null },
        { name: '', sequence: '9' },
      ])
    ).toBe('Mistborn #1, Cosmere');
  });

  it('builds diff rows with normalized differs flag', () => {
    const sameRow = buildMatchDiffRow({
      key: 'title',
      label: 'Title',
      current: '  Dune  ',
      incoming: 'dune',
      available: true,
    });
    expect(sameRow.differs).toBe(false);
    expect(sameRow.current).toBe('Dune');

    const changedRow = buildMatchDiffRow({
      key: 'publisher',
      label: 'Publisher',
      current: 'Old Pub',
      incoming: 'New Pub',
      available: true,
    });
    expect(changedRow.differs).toBe(true);
  });

  it('checks cover aspect ratios and confidence badge classes', () => {
    expect(isRectangularDimensions({ w: 1000, h: 1000 })).toBe(false);
    expect(isRectangularDimensions({ w: 1000, h: 950 })).toBe(false);
    expect(isRectangularDimensions({ w: 1000, h: 1500 })).toBe(true);
    expect(isRectangularDimensions(null)).toBe(false);

    expect(getMatchConfidenceBadgeClass(90)).toContain('emerald');
    expect(getMatchConfidenceBadgeClass(65)).toContain('amber');
    expect(getMatchConfidenceBadgeClass(30)).toContain('stone');
  });

  it('resolves confidences across region-qualified, source-qualified, ISBN, and base keys', () => {
    const regionConfidence: AudibleMatchConfidence = {
      score: 95,
      durationLabel: 'exact match',
      breakdown: 'region',
      sequenceStatus: 'match',
    };
    const isbnConfidence: AudibleMatchConfidence = {
      score: 88,
      durationLabel: null,
      breakdown: 'isbn',
      sequenceStatus: 'neutral',
    };

    expect(
      resolveMatchConfidence(BASE_MATCH, {
        'audible:us:B002V0QCYU': regionConfidence,
      })
    ).toEqual(regionConfidence);

    expect(
      resolveMatchConfidence(
        {
          source: 'open_library',
          region: 'us',
          asin: '',
          externalId: null,
          isbn: '9780765311788',
          title: 'Mistborn',
        },
        { 'open_library:9780765311788': isbnConfidence }
      )
    ).toEqual(isbnConfidence);

    expect(getMatchCandidateKey(BASE_MATCH, 2)).toBe('audible:us:B002V0QCYU:2');
  });

  it('computes default field selection respecting omitted flags and translator exclusion', () => {
    const sel = getDefaultMatchSelection(BASE_MATCH, true);
    expect(sel.title).toBe(true);
    expect(sel.authors).toBe(true);
    expect(sel.isbn).toBe(false);
    expect(sel.explicit).toBe(true);
    expect(sel.abridged).toBe(true);
    expect(sel.dramatized).toBe(false);
    expect(sel.cover).toBe(true);

    const translatorOnlyMatch: AudibleBookMatch = {
      ...BASE_MATCH,
      authors: ['Jane Doe (translator)'],
      coverUrl: '   ',
    };
    const selTranslator = getDefaultMatchSelection(translatorOnlyMatch, true);
    expect(selTranslator.authors).toBe(true);
    expect(selTranslator.cover).toBe(false);
  });
});

describe('inbox-manual-match-helpers', () => {
  const STAGED_ITEM = {
    id: 'item-1',
    sourceRelativePath: 'Sanderson/Mistborn.m4b',
    title: 'Mistborn: The Final Empire',
    subtitle: 'Old Subtitle',
    authors: ['Brandon Sanderson', 'Jane Doe (translator)'],
    narrators: ['Michael Kramer'],
    series: 'Mistborn',
    seriesIndex: '1',
    publisher: 'Old Pub',
    description: '<p>Old desc</p>',
    dramatized: true,
  } as InboxStagedItem;

  it('preserves unedited HTML description and non-ISO published date in payload', () => {
    const { draft, initialDescription } = buildInitialDraft(BASE_MATCH);
    expect(draft.description).toBe('A heist story.');

    const payload = buildStagedMatchPayload(BASE_MATCH, draft, initialDescription);
    expect(payload.description).toBe('<p>A <b>heist</b> story.</p>');
    expect(payload.publishedYear).toBe(2024);
    expect(payload.publishedDate).toBe('May 14, 2024');

    const editedPayload = buildStagedMatchPayload(
      BASE_MATCH,
      {
        ...draft,
        description: 'Plain edited text',
        published: '2025-03-01',
        genres: 'Fantasy; Sci-Fi, Adventure',
      },
      initialDescription
    );
    expect(editedPayload.description).toBe('Plain edited text');
    expect(editedPayload.publishedYear).toBe(2025);
    expect(editedPayload.publishedDate).toBe('2025-03-01');
    expect(editedPayload.genres).toEqual(['Fantasy', 'Sci-Fi', 'Adventure']);
  });

  it('defaults only changed non-empty and non-omitted fields to selected', () => {
    const { draft } = buildInitialDraft(BASE_MATCH);
    const previews = buildManualMatchFieldPreviews(STAGED_ITEM, BASE_MATCH, draft);
    const selected = getDefaultInboxSelectedFields(BASE_MATCH, previews);

    expect(selected.has('title')).toBe(false);
    expect(selected.has('publisher')).toBe(true);
    expect(selected.has('description')).toBe(true);
    expect(selected.has('dramatized')).toBe(false);
    expect(selected.has('cover')).toBe(true);
  });
});
