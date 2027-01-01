import { describe, expect, it } from 'bun:test';
import type { AudibleBookMatch } from '../src/lib/audible';
import {
  buildQuickMatchSearchQueries,
  buildSuggestedSearchQueries,
  cleanQueryAuthor,
  cleanQueryTitle,
  extractCoreTitleSegment,
  extractEmbeddedAsin,
  extractExplicitSequenceFromText,
  extractLocalSequenceInfo,
  extractPathMetadataCues,
  normalizeForMatch,
  normalizeSequenceValue,
  pickBestAudibleMatch,
  type QuickMatchBookInput,
  scoreAudibleCandidate,
} from '../src/lib/audible-match';

function makeCandidate(
  overrides: Partial<AudibleBookMatch> & { asin: string; title: string }
): AudibleBookMatch {
  return {
    region: 'us',
    subtitle: null,
    authors: ['Oleg Sapphire', 'Yuri Vinokuroff', 'Christopher Michael Jarrett - Translator'],
    narrators: ['Kevin T. Collins'],
    seriesList: [],
    publisher: 'Tantor Media',
    publishedYear: 2025,
    publishedDate: '2025-01-01',
    genres: ['Science Fiction & Fantasy'],
    tags: ['LitRPG'],
    language: 'English',
    isbn: null,
    explicit: false,
    abridged: false,
    description: null,
    coverUrl: null,
    durationSec: null,
    source: 'audnexus',
    ...overrides,
  };
}

describe('Audible Quick Match search & scoring', () => {
  const book11 = makeCandidate({
    asin: 'B0HMSC92Z5',
    title: 'The Order of Architects: Book 11',
    seriesList: [{ name: 'The Order of Architects', sequence: '11' }],
    publishedYear: 2026,
    publishedDate: '2026-11-10',
    durationSec: 11 * 3600 + 20 * 60, // 11h 20m
  });

  const book4 = makeCandidate({
    asin: 'B0BOOK0004',
    title: 'The Order of Architects: Book 4',
    seriesList: [{ name: 'The Order of Architects', sequence: '4' }],
    publishedYear: 2025,
    publishedDate: '2025-04-15',
    durationSec: 9 * 3600 + 58 * 60, // 9h 58m
  });

  it('normalizes leading zeros and preserves decimals', () => {
    expect(normalizeForMatch('The Order of Architects: Book 04 (Unabridged)')).toBe(
      'the order of architects book 4'
    );
    expect(normalizeForMatch('Vol. 02.5')).toBe('vol 2.5');
    expect(normalizeForMatch('Book 0.5')).toBe('book 0.5');
    expect(normalizeForMatch('J.R.R. Tolkien')).toBe('j r r tolkien');
  });

  it('extracts numeric, word, range, and Roman numeral sequences safely without false positives', () => {
    expect(extractExplicitSequenceFromText('The Order of Architects, Book 4')).toBe('4');
    expect(extractExplicitSequenceFromText('The Order of Architects Book 04')).toBe('4');
    expect(extractExplicitSequenceFromText('Book Four')).toBe('4');
    expect(extractExplicitSequenceFromText('Book IV: The Return')).toBe('4');
    expect(extractExplicitSequenceFromText('Book I of the Wheel')).toBe('1');
    expect(extractExplicitSequenceFromText('Books 01-03')).toBe('1-3');
    expect(normalizeSequenceValue('04')).toBe('4');
    expect(normalizeSequenceValue('4.0')).toBe('4');
    expect(normalizeSequenceValue('1-3')).toBe('1-3');

    // Should NOT misparse prose or years
    expect(extractExplicitSequenceFromText('The Book I Read')).toBeNull();
    expect(extractExplicitSequenceFromText('1984')).toBeNull();
    expect(extractLocalSequenceInfo({ title: '1984' })).toBeNull();
    expect(extractLocalSequenceInfo({ title: 'Fahrenheit 451' })).toBeNull();
    expect(extractLocalSequenceInfo({ title: 'Catch-22' })).toBeNull();
  });

  it('selects Book 4 over Book 11 when local title is bare series name and subtitle has Book 4', () => {
    const localBook: QuickMatchBookInput = {
      title: 'The Order of Architects',
      subtitle: 'The Order of Architects, Book 4',
      author: 'Oleg Sapphire, Yuri Vinokuroff, Christopher Michael Jarrett - Translator',
      narrator: 'Kevin T. Collins',
      durationSec: 9 * 3600 + 58 * 60,
      relativePath:
        'The Order of Architects/The Order of Architects Book 04/The_Order_of_Architects_4_by_Oleg_Sapphire_&_Yuri_Vinokuroff.m4b',
    };

    // Audible returns newest release (Book 11) first, Book 4 second
    const match = pickBestAudibleMatch(localBook, [book11, book4]);
    expect(match?.asin).toBe('B0BOOK0004');

    const book11Score = scoreAudibleCandidate(localBook, book11);
    expect(book11Score.sequenceStatus).toBe('conflict');
    expect(book11Score.disqualified).toBe(true);
  });

  it('selects Book 4 over Book 11 when local title is zero-padded ("Book 04")', () => {
    const withColon: QuickMatchBookInput = {
      title: 'The Order of Architects: Book 04',
      author: 'Oleg Sapphire, Yuri Vinokuroff',
    };
    expect(pickBestAudibleMatch(withColon, [book11, book4])?.asin).toBe('B0BOOK0004');

    const withoutColon: QuickMatchBookInput = {
      title: 'The Order of Architects Book 04',
      author: 'Oleg Sapphire, Yuri Vinokuroff',
    };
    expect(pickBestAudibleMatch(withoutColon, [book11, book4])?.asin).toBe('B0BOOK0004');
  });

  it('selects Book 4 over Book 11 purely by duration when no book number exists locally', () => {
    const bareLocal: QuickMatchBookInput = {
      title: 'The Order of Architects',
      author: 'Oleg Sapphire',
      narrator: 'Kevin T. Collins',
      durationSec: 9 * 3600 + 58 * 60,
    };

    const match = pickBestAudibleMatch(bareLocal, [book11, book4]);
    expect(match?.asin).toBe('B0BOOK0004');
  });

  it('skips instead of mismatching when local book is Book 4 and Audible only returns Book 11', () => {
    const localBook: QuickMatchBookInput = {
      title: 'The Order of Architects',
      subtitle: 'The Order of Architects, Book 4',
      author: 'Oleg Sapphire',
      durationSec: 9 * 3600 + 58 * 60,
      relativePath: 'The Order of Architects/The Order of Architects Book 04',
    };

    expect(pickBestAudibleMatch(localBook, [book11])).toBeNull();
  });

  it('prefers single book over omnibus/box set even when omnibus is returned first', () => {
    const omnibus = makeCandidate({
      asin: 'B0OMNIBUS1',
      title: 'Accidental Champion: Omnibus',
      subtitle: 'Books 1-3',
      authors: ['Todd Herzman'],
      narrators: ['John Pirhalla'],
      seriesList: [{ name: 'Accidental Champion', sequence: '1-3' }],
      durationSec: 50 * 3600,
    });
    const singleBook = makeCandidate({
      asin: 'B0CHAMP001',
      title: 'Accidental Champion',
      subtitle: 'A LitRPG Adventure',
      authors: ['Todd Herzman'],
      narrators: ['John Pirhalla'],
      seriesList: [{ name: 'Accidental Champion', sequence: '1' }],
      durationSec: 20 * 3600 + 46 * 60,
    });

    const localBook: QuickMatchBookInput = {
      title: 'Accidental Champion',
      author: 'Todd Herzman',
      series: 'Accidental Champion',
      seriesIndex: '1',
      durationSec: 20 * 3600 + 46 * 60,
    };

    expect(pickBestAudibleMatch(localBook, [omnibus, singleBook])?.asin).toBe('B0CHAMP001');
  });

  it('still matches descriptive colon subtitles when there is no sequence conflict', () => {
    const candidate = makeCandidate({
      asin: 'B0HAILMARY',
      title: 'Project Hail Mary: A Novel',
      authors: ['Andy Weir'],
      narrators: ['Ray Porter'],
      durationSec: 16 * 3600 + 10 * 60,
    });

    const localBook: QuickMatchBookInput = {
      title: 'Project Hail Mary',
      author: 'Andy Weir',
      durationSec: 16 * 3600 + 10 * 60,
    };

    expect(pickBestAudibleMatch(localBook, [candidate])?.asin).toBe('B0HAILMARY');
  });

  it('builds numbered search query first for series-named books and cleans translator roles & leading zeros', () => {
    const queries = buildQuickMatchSearchQueries({
      title: 'The Order of Architects',
      subtitle: 'The Order of Architects, Book 4',
      author: 'Oleg Sapphire, Yuri Vinokuroff, Christopher Michael Jarrett - Translator',
      relativePath: 'The Order of Architects/The Order of Architects Book 04',
    });

    expect(queries[0]).toEqual({
      title: 'The Order of Architects Book 4',
      author: 'Oleg Sapphire',
    });
    expect(queries[1]).toEqual({
      title: 'The Order of Architects',
      author: 'Oleg Sapphire',
    });

    // Zero-padded title cleans to "Book 4"
    const paddedQueries = buildQuickMatchSearchQueries({
      title: 'The Order of Architects: Book 04',
      author: 'Oleg Sapphire',
    });
    expect(paddedQueries[0]).toEqual({
      title: 'The Order of Architects: Book 4',
      author: 'Oleg Sapphire',
    });

    // Distinct book title should NOT append "Book 1" to the primary search query
    const distinctQueries = buildQuickMatchSearchQueries({
      title: 'The Way of Kings',
      subtitle: 'The Stormlight Archive, Book 1',
      series: 'The Stormlight Archive',
      seriesIndex: '1',
      author: 'Brandon Sanderson',
    });
    expect(distinctQueries[0]).toEqual({
      title: 'The Way of Kings',
      author: 'Brandon Sanderson',
    });

    // Non-book codes like "007" are preserved
    const bondQueries = buildQuickMatchSearchQueries({
      title: 'James Bond 007',
      author: 'Ian Fleming',
    });
    expect(bondQueries[0]).toEqual({
      title: 'James Bond 007',
      author: 'Ian Fleming',
    });
  });

  it('cleans zero-padded numbers, format noise, underscores/dots, and noisy author names safely', () => {
    expect(cleanQueryTitle('Broken Universe 01')).toBe('Broken Universe 1');
    expect(cleanQueryTitle('Broken Universe 01 Homecoming')).toBe('Broken Universe 1 Homecoming');
    expect(cleanQueryTitle('The_Order_of_Architects_04')).toBe('The Order of Architects 4');
    expect(cleanQueryTitle('Broken.Universe.01.Homecoming')).toBe('Broken Universe 1 Homecoming');
    expect(cleanQueryTitle('Homecoming [B0FPMQ4TD8] (Unabridged) [M4B]')).toBe('Homecoming');
    expect(cleanQueryTitle('Homecoming (2025)')).toBe('Homecoming');

    // Preserve codes, decimals, years, and tight hyphenations
    expect(cleanQueryTitle('James Bond 007')).toBe('James Bond 007');
    expect(cleanQueryTitle('Book 0.5')).toBe('Book 0.5');
    expect(cleanQueryTitle('2001: A Space Odyssey')).toBe('2001: A Space Odyssey');
    expect(cleanQueryTitle('Catch-22')).toBe('Catch-22');
    expect(cleanQueryTitle('Aurora: CV-01')).toBe('Aurora: CV-01');
    expect(cleanQueryTitle('SCP-01')).toBe('SCP-01');
    expect(cleanQueryTitle('Frontiers Saga 01 - Aurora: CV-01')).toBe(
      'Frontiers Saga 1 - Aurora: CV-01'
    );

    // Still normalize legitimate hyphen-prefixed zero-padded book numbers
    expect(cleanQueryTitle('Frontiers Saga-01')).toBe('Frontiers Saga-1');
    expect(cleanQueryTitle('broken-universe-01')).toBe('broken-universe-1');
    expect(cleanQueryTitle('BOOK-01')).toBe('BOOK-1');
    expect(cleanQueryTitle('DUNE-01')).toBe('DUNE-1');

    // Author cleanup
    expect(cleanQueryAuthor('Landtroop, D.K.')).toBe('D.K. Landtroop');
    expect(cleanQueryAuthor('Sanderson, Brandon')).toBe('Brandon Sanderson');
    expect(
      cleanQueryAuthor('Oleg Sapphire, Yuri Vinokuroff, Christopher Michael Jarrett - Translator')
    ).toBe('Oleg Sapphire');
    expect(cleanQueryAuthor('Unknown')).toBeUndefined();
    expect(cleanQueryAuthor('Various Authors')).toBeUndefined();

    // Embedded ASIN extraction without false positives on 10-letter words
    expect(extractEmbeddedAsin('Homecoming [B0FPMQ4TD8].m4b')).toBe('B0FPMQ4TD8');
    expect(extractEmbeddedAsin('Homecoming (Unabridged).m4b')).toBeNull();
    expect(extractEmbeddedAsin('Homecoming (Audiobook).m4b')).toBeNull();
  });

  it('extracts filename/folder cues, prioritizes Homecoming over "Broken Universe 01", and scores with high confidence', () => {
    const cues = extractPathMetadataCues(
      '_litrpg/Broken Universe/Broken Universe 01 Homecoming',
      'Homecoming (Broken Universe #1) - D.K. Landtroop.m4b'
    );
    expect(cues.filenameTitle).toBe('Homecoming');
    expect(cues.filenameAuthor).toBe('D.K. Landtroop');
    expect(cues.filenameSeries).toBe('Broken Universe');
    expect(cues.filenameSequence).toBe('1');
    expect(cues.folderTitle).toBe('Homecoming');
    expect(cues.folderSeries).toBe('Broken Universe');
    expect(cues.folderSequence).toBe('1');
    expect(cues.folderAuthor).toBeNull(); // Leading-underscore "_litrpg" bucket folder ignored

    // Generic multi-file track names are ignored while folder metadata is kept
    const multiTrackCues = extractPathMetadataCues(
      'Brandon Sanderson/Mistborn/01 - The Final Empire',
      '01.mp3'
    );
    expect(multiTrackCues.filenameTitle).toBeNull();
    expect(multiTrackCues.folderAuthor).toBe('Brandon Sanderson');
    expect(multiTrackCues.folderSeries).toBe('Mistborn');
    expect(multiTrackCues.folderTitle).toBe('The Final Empire');
    expect(multiTrackCues.folderSequence).toBe('1');

    // Hyphenated subtitle should NOT be misclassified as an author
    const hyphenCues = extractPathMetadataCues(
      'Timothy Zahn/Star Wars - Heir to the Empire',
      'Star Wars - Heir to the Empire.m4b'
    );
    expect(hyphenCues.filenameTitle).toBe('Star Wars - Heir to the Empire');
    expect(hyphenCues.filenameAuthor).toBeNull();

    const localBook: QuickMatchBookInput = {
      title: 'Broken Universe 01',
      author: null,
      durationSec: 10 * 3600 + 50 * 60,
      relativePath: '_litrpg/Broken Universe/Broken Universe 01 Homecoming',
      primaryTrackFilename: 'Homecoming (Broken Universe #1) - D.K. Landtroop.m4b',
    };

    const queries = buildQuickMatchSearchQueries(localBook);
    expect(queries[0]).toEqual({
      title: 'Homecoming',
      author: 'D.K. Landtroop',
    });
    expect(queries).toContainEqual({
      title: 'Broken Universe 1',
      author: 'D.K. Landtroop',
    });

    const suggestions = buildSuggestedSearchQueries(localBook);
    expect(suggestions.some((s) => s.title === 'Homecoming' && s.author === 'D.K. Landtroop')).toBe(
      true
    );
    expect(suggestions.some((s) => s.title === 'Broken Universe 1')).toBe(true);

    const homecoming = makeCandidate({
      asin: 'B0FPMQ4TD8',
      title: 'Homecoming',
      subtitle: 'Broken Universe, Book 1',
      authors: ['D.K. Landtroop'],
      narrators: ['Rylee Kuberra', 'Boise Blue'],
      seriesList: [{ name: 'Broken Universe', sequence: '1' }],
      publisher: 'Royal Guard Publishing LLC',
      durationSec: 10 * 3600 + 50 * 60,
    });
    const decoy = makeCandidate({
      asin: 'B0DECOY001',
      title: 'Broken Stars',
      subtitle: 'Universe on Fire, Book 1',
      authors: ['Someone Else'],
      seriesList: [{ name: 'Universe on Fire', sequence: '1' }],
      durationSec: 7 * 3600,
    });

    const scored = scoreAudibleCandidate(localBook, homecoming);
    expect(scored.disqualified).toBe(false);
    expect(scored.confidencePercent).toBeGreaterThanOrEqual(95);
    expect(scored.durationLabel).toBe('exact match');
    expect(pickBestAudibleMatch(localBook, [decoy, homecoming])?.asin).toBe('B0FPMQ4TD8');

    // Even WITHOUT filename cues AND when Audible omits series from subtitle,
    // seriesList ("Broken Universe" #1) still lets "Broken Universe 01" match "Homecoming"
    const noFilenameBook: QuickMatchBookInput = {
      title: 'Broken Universe 01',
      author: null,
      durationSec: 10 * 3600 + 50 * 60,
    };
    const homecomingNoSubtitle = makeCandidate({
      ...homecoming,
      subtitle: null,
    });
    const scoredSeriesFallback = scoreAudibleCandidate(noFilenameBook, homecomingNoSubtitle);
    expect(scoredSeriesFallback.disqualified).toBe(false);
    expect(scoredSeriesFallback.confidencePercent).toBeGreaterThanOrEqual(90);
    expect(pickBestAudibleMatch(noFilenameBook, [decoy, homecomingNoSubtitle])?.asin).toBe(
      'B0FPMQ4TD8'
    );
  });

  it('handles /{series name}/{book folder}/{bookfile} series-code prefixes, multi-file tracks, and Series+Book# scoring', () => {
    // 1. Core title extraction drops leading code/index prefixes instead of dropping the real title
    expect(extractCoreTitleSegment('DW09 - Eric')).toBe('Eric');
    expect(extractCoreTitleSegment('09 - Eric')).toBe('Eric');
    expect(extractCoreTitleSegment('Book 09 - Eric')).toBe('Eric');
    expect(extractCoreTitleSegment('#9 - Eric')).toBe('Eric');
    expect(extractCoreTitleSegment('Project Hail Mary - A Novel')).toBe('Project Hail Mary');
    expect(extractCoreTitleSegment('WW2 - A History')).toBe('WW2');

    // 2. Exact screenshot case: _fantasy/Discworld/DW09 - Eric/Eric 01..08 - Terry Pratchett.mp3
    const discworldEricBook: QuickMatchBookInput = {
      title: 'DW09 - Eric',
      author: 'Terry Pratchett',
      authors: ['Terry Pratchett'],
      series: 'Discworld',
      seriesIndex: null,
      seriesList: [{ name: 'Discworld', sequence: null }],
      durationSec: 3 * 3600 + 34 * 60, // 3h 34m
      relativePath: '_fantasy/Discworld/DW09 - Eric',
      primaryTrackFilename: 'Eric 01 - Terry Pratchett.mp3',
      trackFilenames: [
        'Eric 01 - Terry Pratchett.mp3',
        'Eric 02 - Terry Pratchett.mp3',
        'Eric 03 - Terry Pratchett.mp3',
        'Eric 04 - Terry Pratchett.mp3',
        'Eric 05 - Terry Pratchett.mp3',
        'Eric 06 - Terry Pratchett.mp3',
        'Eric 07 - Terry Pratchett.mp3',
        'Eric 08 - Terry Pratchett.mp3',
      ],
    };

    expect(extractLocalSequenceInfo(discworldEricBook)?.value).toBe('9');

    const queries = buildQuickMatchSearchQueries(discworldEricBook);
    expect(queries[0]).toEqual({ title: 'Eric', author: 'Terry Pratchett' });
    expect(queries[1]).toEqual({
      title: 'Discworld Book 9',
      author: 'Terry Pratchett',
      preferKeywords: true,
    });

    const suggestions = buildSuggestedSearchQueries(discworldEricBook);
    expect(suggestions.some((s) => s.title === 'Eric' && s.author === 'Terry Pratchett')).toBe(
      true
    );
    expect(
      suggestions.some(
        (s) =>
          s.source === 'series' && s.title === 'Discworld Book 9' && s.author === 'Terry Pratchett'
      )
    ).toBe(true);
    expect(suggestions.some((s) => s.title === 'Eric 1')).toBe(false);

    const candEric = makeCandidate({
      asin: 'B0DISCW009',
      title: 'Eric',
      subtitle: 'Discworld, Book 9',
      authors: ['Terry Pratchett'],
      narrators: ['Nigel Planer'],
      seriesList: [{ name: 'Discworld', sequence: '9' }],
      durationSec: 3 * 3600 + 28 * 60, // 3h 28m
    });
    const candMovingPictures = makeCandidate({
      asin: 'B0DISCW010',
      title: 'Moving Pictures',
      subtitle: 'Discworld, Book 10',
      authors: ['Terry Pratchett'],
      seriesList: [{ name: 'Discworld', sequence: '10' }],
      durationSec: 10 * 3600,
    });
    const cand109am = makeCandidate({
      asin: 'B08Q8Y972H',
      title: '1:09 AM',
      subtitle: 'The 2 AM, Book 1',
      authors: ['L.B. Gaines'],
      seriesList: [{ name: 'The 2 AM', sequence: '1' }],
      durationSec: 3 * 3600 + 28 * 60,
    });

    const ericScored = scoreAudibleCandidate(discworldEricBook, candEric);
    expect(ericScored.disqualified).toBe(false);
    expect(ericScored.sequenceStatus).toBe('match');
    expect(ericScored.confidencePercent).toBeGreaterThanOrEqual(95);

    const mpScored = scoreAudibleCandidate(discworldEricBook, candMovingPictures);
    expect(mpScored.sequenceStatus).toBe('conflict');
    expect(mpScored.disqualified).toBe(true);

    const wrongScored = scoreAudibleCandidate(discworldEricBook, cand109am);
    expect(wrongScored.disqualified).toBe(true);
    expect(
      pickBestAudibleMatch(discworldEricBook, [cand109am, candMovingPictures, candEric])?.asin
    ).toBe('B0DISCW009');

    // 3. Titleless code/number folders ("Discworld/DW09/01.mp3") prioritize "{Series} Book {#}" & match cleanly
    const titlelessBook: QuickMatchBookInput = {
      title: 'DW09',
      author: 'Terry Pratchett',
      authors: ['Terry Pratchett'],
      durationSec: 3 * 3600 + 34 * 60,
      relativePath: '_fantasy/Discworld/DW09',
      trackFilenames: ['01.mp3', '02.mp3'],
    };
    const titlelessQueries = buildQuickMatchSearchQueries(titlelessBook);
    expect(titlelessQueries[0]).toEqual({
      title: 'Discworld Book 9',
      author: 'Terry Pratchett',
      preferKeywords: true,
    });
    const titlelessScore = scoreAudibleCandidate(titlelessBook, candEric);
    expect(titlelessScore.disqualified).toBe(false);
    expect(titlelessScore.confidencePercent).toBeGreaterThanOrEqual(90);
    expect(pickBestAudibleMatch(titlelessBook, [candMovingPictures, candEric])?.asin).toBe(
      'B0DISCW009'
    );

    // 4. Regional / alternate title ("HP01 - Philosopher's Stone" vs US "Sorcerer's Stone")
    const regionalBook: QuickMatchBookInput = {
      title: "HP01 - Philosopher's Stone",
      author: 'J.K. Rowling',
      authors: ['J.K. Rowling'],
      durationSec: 8 * 3600 + 18 * 60,
      relativePath: "_fantasy/Harry Potter/HP01 - Philosopher's Stone",
      trackFilenames: ['01.mp3'],
    };
    const candSorcerersStone = makeCandidate({
      asin: 'B0HPUS0001',
      title: "Harry Potter and the Sorcerer's Stone",
      subtitle: 'Harry Potter, Book 1',
      authors: ['J.K. Rowling'],
      seriesList: [{ name: 'Harry Potter', sequence: '1' }],
      durationSec: 8 * 3600 + 18 * 60,
    });
    const regionalScore = scoreAudibleCandidate(regionalBook, candSorcerersStone);
    expect(regionalScore.disqualified).toBe(false);
    expect(regionalScore.confidencePercent).toBeGreaterThanOrEqual(90);

    // 5. Untagged 2-level series folder where scanner previously inferred author = parentFolder
    const untaggedSeriesBook: QuickMatchBookInput = {
      title: 'PoA',
      author: 'Harry Potter',
      authors: ['Harry Potter'],
      series: null,
      seriesIndex: '3',
      durationSec: 12 * 3600 + 15 * 60,
      relativePath: 'Harry Potter/03 - PoA',
      trackFilenames: ['01.mp3'],
    };
    const untaggedQueries = buildQuickMatchSearchQueries(untaggedSeriesBook);
    expect(untaggedQueries).toContainEqual({
      title: 'Harry Potter Book 3',
      preferKeywords: true,
    });
    const candAzkaban = makeCandidate({
      asin: 'B0HPUS0003',
      title: 'Harry Potter and the Prisoner of Azkaban',
      subtitle: 'Harry Potter, Book 3',
      authors: ['J.K. Rowling'],
      seriesList: [{ name: 'Harry Potter', sequence: '3' }],
      durationSec: 12 * 3600 + 15 * 60,
    });
    const untaggedScore = scoreAudibleCandidate(untaggedSeriesBook, candAzkaban);
    expect(untaggedScore.disqualified).toBe(false);
    expect(untaggedScore.authorScore).toBeNull(); // Recovered from scanner-inferred folder author
    expect(untaggedScore.confidencePercent).toBeGreaterThanOrEqual(90);

    // 6. Number only in filename ("Discworld/Eric/09 - Eric.m4b")
    const filenameNumberBook: QuickMatchBookInput = {
      title: 'Eric',
      author: 'Terry Pratchett',
      authors: ['Terry Pratchett'],
      relativePath: '_fantasy/Discworld/Eric',
      primaryTrackFilename: '09 - Eric.m4b',
      trackFilenames: ['09 - Eric.m4b'],
      durationSec: 3 * 3600 + 34 * 60,
    };
    expect(extractLocalSequenceInfo(filenameNumberBook)?.value).toBe('9');
    expect(buildQuickMatchSearchQueries(filenameNumberBook)).toContainEqual({
      title: 'Discworld Book 9',
      author: 'Terry Pratchett',
      preferKeywords: true,
    });
  });

  it('prefers Book/Episode #1 over Part #3 in multi-part sagas (Frontiers Saga Part 3 - Book 01)', () => {
    const book: QuickMatchBookInput = {
      title: 'The Frontiers Saga Part 3 - Book 01',
      author: 'Ryk Brown',
      authors: ['Ryk Brown'],
      series: 'Frontiers Saga, Part 3: Fringe Worlds',
      seriesIndex: null,
      durationSec: 8 * 3600,
      relativePath:
        '_scifi/Ryk Brown/Ryk Brown - Frontiers Saga III/The Frontiers Saga Part 3 - Book 01',
      primaryTrackFilename: '00-audible-opening-message.mp3',
      trackFilenames: ['00-audible-opening-message.mp3', '01-chapter-1.mp3'],
    };

    expect(extractLocalSequenceInfo(book)?.value).toBe('1');

    const suggestions = buildSuggestedSearchQueries(book);
    const seriesSuggestion = suggestions.find((s) => s.source === 'series');
    expect(seriesSuggestion?.title).toBe('Frontiers Saga, Part 3: Fringe Worlds Book 1');

    const wrongBook8 = makeCandidate({
      asin: 'B0D2DRHSDJ',
      title: 'A Few Against Many',
      subtitle: 'Frontiers Saga, Part 3: Fringe Worlds, Book 8',
      authors: ['Ryk Brown'],
      narrators: ['Jeffrey Kafer'],
      seriesList: [{ name: 'Frontiers Saga, Part 3: Fringe Worlds', sequence: '8' }],
      durationSec: 7 * 3600 + 49 * 60,
    });

    const rightBook1 = makeCandidate({
      asin: 'B0B3NH83JZ',
      title: 'Aurora: EV-01',
      subtitle: 'The Frontiers Saga, Part 3: Fringe Worlds, Episode 1',
      authors: ['Ryk Brown'],
      narrators: ['Jeffrey Kafer'],
      seriesList: [{ name: 'Frontiers Saga, Part 3: Fringe Worlds', sequence: '1' }],
      durationSec: 8 * 3600,
    });

    const scoredWrong = scoreAudibleCandidate(book, wrongBook8);
    expect(scoredWrong.sequenceStatus).toBe('conflict');
    expect(scoredWrong.disqualified).toBe(true);

    const scoredRight = scoreAudibleCandidate(book, rightBook1);
    expect(scoredRight.sequenceStatus).toBe('match');
    expect(scoredRight.disqualified).toBe(false);

    const best = pickBestAudibleMatch(book, [wrongBook8, rightBook1]);
    expect(best?.asin).toBe('B0B3NH83JZ');
  });

  it('rejects sequence-conflicting candidates even when minConfidence <= 50', () => {
    const book: QuickMatchBookInput = {
      title: 'Dune Saga',
      series: 'Dune',
      seriesIndex: '3',
      authors: ['Frank Herbert'],
      relativePath: 'Frank Herbert/Dune Saga',
      trackFilenames: ['01.m4b'],
    };
    const wrongInstallment = makeCandidate({
      asin: 'B0WRONG004',
      title: 'Dune Saga',
      authors: ['Frank Herbert'],
      seriesList: [{ name: 'Dune', sequence: '4' }],
    });
    expect(scoreAudibleCandidate(book, wrongInstallment).sequenceStatus).toBe('conflict');
    expect(pickBestAudibleMatch(book, [wrongInstallment], 45)).toBeNull();
  });

  it('softens decimal novella sequence conflict when title, author, narrator, and exact duration all match', () => {
    const evershoreBook: QuickMatchBookInput = {
      title: 'Skyward 2.3: Evershore (Suzy Jackson)',
      authors: ['Brandon Sanderson', 'Janci Patterson'],
      narrators: ['Suzy Jackson'],
      series: 'Skyward',
      seriesIndex: '2.3',
      durationSec: 24886,
      relativePath:
        'Brandon Sanderson/Cytoverse/Skyward/Suzy Jackson/02.3 Evershore Skyward Flight Novella 3',
      trackFilenames: ['Evershore Skyward Flight Novella 3.m4b'],
    };

    const audibleEvershore = makeCandidate({
      asin: 'B09G3HRMTK',
      title: 'Evershore',
      subtitle: 'Skyward Flight: Novella 3',
      authors: ['Brandon Sanderson', 'Janci Patterson'],
      narrators: ['Suzy Jackson'],
      seriesList: [{ name: 'The Skyward Series', sequence: '3.1' }],
      durationSec: 24840, // 6h 54m exact match (within 90s)
      publishedYear: 2021,
    });

    const scored = scoreAudibleCandidate(evershoreBook, audibleEvershore);
    expect(scored.disqualified).toBe(false);
    expect(scored.sequenceStatus).toBe('neutral');
    expect(scored.confidencePercent).toBeGreaterThanOrEqual(85);
    expect(scored.breakdown).toContain('Novella # differs');
    expect(pickBestAudibleMatch(evershoreBook, [audibleEvershore])?.asin).toBe('B09G3HRMTK');

    // Without exact duration match, the conflict must remain strict
    const differentDuration = makeCandidate({
      ...audibleEvershore,
      durationSec: 36000,
    });
    const scoredDiffDuration = scoreAudibleCandidate(evershoreBook, differentDuration);
    expect(scoredDiffDuration.sequenceStatus).toBe('conflict');
    expect(scoredDiffDuration.confidencePercent).toBeLessThanOrEqual(50);
    expect(pickBestAudibleMatch(evershoreBook, [differentDuration])).toBeNull();

    // Two integer main-series books must still conflict even with matching author/narrator/duration
    const integerBook: QuickMatchBookInput = {
      title: 'Skyward',
      authors: ['Brandon Sanderson'],
      narrators: ['Suzy Jackson'],
      series: 'Skyward',
      seriesIndex: '2',
      durationSec: 24886,
    };
    const integerCandidate = makeCandidate({
      asin: 'B0INT00003',
      title: 'Skyward',
      authors: ['Brandon Sanderson'],
      narrators: ['Suzy Jackson'],
      seriesList: [{ name: 'The Skyward Series', sequence: '3' }],
      durationSec: 24840,
    });
    const scoredInt = scoreAudibleCandidate(integerBook, integerCandidate);
    expect(scoredInt.sequenceStatus).toBe('conflict');
    expect(scoredInt.confidencePercent).toBeLessThanOrEqual(50);
    expect(pickBestAudibleMatch(integerBook, [integerCandidate])).toBeNull();
  });

  it('rejects an exact ASIN match when concrete narrator and duration both conflict with a different edition', () => {
    const warbreakerKramer: QuickMatchBookInput = {
      title: 'Cosmere: Warbreaker (Michael Kramer)',
      authors: ['Brandon Sanderson'],
      narrators: ['Michael Kramer'],
      asin: 'B018UG5HJY',
      durationSec: 85347, // 23h 42m
      relativePath: 'Brandon Sanderson/Cosmere/Warbreaker/Michael Kramer',
      trackFilenames: ['Warbreaker by Brandon Sanderson.m4b'],
    };

    const alyssaEdition = makeCandidate({
      asin: 'B018UG5HJY',
      title: 'Warbreaker',
      authors: ['Brandon Sanderson'],
      narrators: ['Alyssa Bresnahan'],
      durationSec: 89824, // 24h 57m (75 min difference)
    });

    const scoredConflict = scoreAudibleCandidate(warbreakerKramer, alyssaEdition);
    expect(scoredConflict.disqualified).toBe(true);
    expect(scoredConflict.confidencePercent).toBeLessThanOrEqual(50);
    expect(scoredConflict.breakdown).toContain('Narrator mismatch');
    expect(pickBestAudibleMatch(warbreakerKramer, [alyssaEdition])).toBeNull();

    // Full Cast / GraphicAudio studio tag with exact ASIN and matching duration must still match 100%
    const warbreakerGA: QuickMatchBookInput = {
      title: 'Cosmere: Warbreaker (GraphicAudio)',
      authors: ['Brandon Sanderson'],
      narrators: ['Full Cast'],
      asin: '1685081851',
      durationSec: 64266,
    };
    const gaCandidate = makeCandidate({
      asin: '1685081851',
      title: 'Warbreaker',
      authors: ['Brandon Sanderson'],
      narrators: ['Christopher Graybill', 'Colleen Delany'],
      durationSec: 64260,
    });
    const scoredGA = scoreAudibleCandidate(warbreakerGA, gaCandidate);
    expect(scoredGA.disqualified).toBe(false);
    expect(scoredGA.confidencePercent).toBe(100);
    expect(pickBestAudibleMatch(warbreakerGA, [gaCandidate])?.asin).toBe('1685081851');
  });

  it('does not match a differently titled sequel via synthesized series+sequence when local book has no sequence', () => {
    const warbreakerJames: QuickMatchBookInput = {
      title: 'Warbreaker',
      authors: ['Brandon Sanderson'],
      narrators: ['James Yaegashi'],
      series: 'Warbreaker',
      seriesIndex: null,
      durationSec: 24 * 3600 + 51 * 60, // 24h 51m
      relativePath:
        'Brandon Sanderson/Cosmere/Warbreaker/James Yaegashi/Warbreaker (Unabridged).m4b',
      trackFilenames: ['Warbreaker (Unabridged).m4b'],
    };

    const nightbloodHardcover = makeCandidate({
      asin: '',
      externalId: 'hc:nightblood',
      source: 'hardcover',
      title: 'Nightblood',
      subtitle: null,
      authors: ['Brandon Sanderson'],
      narrators: [],
      seriesList: [{ name: 'Warbreaker', sequence: '2' }],
      durationSec: null,
    });

    const nightbloodWithSubtitle = makeCandidate({
      asin: 'B0NIGHTBLD',
      title: 'Nightblood',
      subtitle: 'Warbreaker, Book 2',
      authors: ['Brandon Sanderson'],
      narrators: [],
      seriesList: [{ name: 'Warbreaker', sequence: '2' }],
      durationSec: null,
    });

    const warbreakerHardcover = makeCandidate({
      asin: '',
      externalId: 'hc:warbreaker',
      source: 'hardcover',
      title: 'Warbreaker',
      subtitle: null,
      authors: ['Brandon Sanderson'],
      narrators: [],
      seriesList: [{ name: 'Warbreaker', sequence: '1' }],
      durationSec: 23 * 3600 + 42 * 60, // 23h 42m
    });

    const scoredNightblood = scoreAudibleCandidate(warbreakerJames, nightbloodHardcover);
    expect(scoredNightblood.titleScore).toBe(0);
    expect(scoredNightblood.disqualified).toBe(true);

    const scoredNightbloodSub = scoreAudibleCandidate(warbreakerJames, nightbloodWithSubtitle);
    expect(scoredNightbloodSub.titleScore).toBe(0);
    expect(scoredNightbloodSub.disqualified).toBe(true);

    const picked = pickBestAudibleMatch(warbreakerJames, [
      nightbloodHardcover,
      nightbloodWithSubtitle,
      warbreakerHardcover,
    ]);
    expect(picked?.externalId).toBe('hc:warbreaker');
  });

  it('penalizes dramatized and split-part (1 of 2) editions when matching a standard unabridged book', () => {
    const warbreakerJames: QuickMatchBookInput = {
      title: 'Warbreaker',
      authors: ['Brandon Sanderson'],
      narrators: ['James Yaegashi'],
      series: 'Warbreaker',
      seriesIndex: null,
      durationSec: 24 * 3600 + 51 * 60,
      relativePath:
        'Brandon Sanderson/Cosmere/Warbreaker/James Yaegashi/Warbreaker (Unabridged).m4b',
      trackFilenames: ['Warbreaker (Unabridged).m4b'],
    };

    const itunesGraphicAudioPart1 = makeCandidate({
      asin: '',
      externalId: 'itunes:1512345678',
      source: 'itunes',
      title: 'Warbreaker: Tenth Anniversary Edition (1 of 2) [Dramatized Adaptation]',
      subtitle: null,
      authors: ['Brandon Sanderson'],
      narrators: [],
      publisher: 'GraphicAudio',
      seriesList: [],
      durationSec: null,
    });

    const hardcoverWarbreaker = makeCandidate({
      asin: '',
      externalId: 'hc:warbreaker',
      source: 'hardcover',
      title: 'Warbreaker',
      subtitle: null,
      authors: ['Brandon Sanderson'],
      narrators: [],
      seriesList: [{ name: 'Warbreaker', sequence: '1' }],
      durationSec: 23 * 3600 + 42 * 60,
    });

    const scoredDramatized = scoreAudibleCandidate(warbreakerJames, itunesGraphicAudioPart1);
    expect(scoredDramatized.disqualified).toBe(true);
    expect(scoredDramatized.breakdown).toContain('Dramatized mismatch');
    expect(scoredDramatized.breakdown).toContain('Split-part mismatch');

    const picked = pickBestAudibleMatch(warbreakerJames, [
      itunesGraphicAudioPart1,
      hardcoverWarbreaker,
    ]);
    expect(picked?.externalId).toBe('hc:warbreaker');

    // Conversely, a local GraphicAudio part 1 of 2 should match the dramatized part 1 of 2 edition
    const localGraphicAudioPart1: QuickMatchBookInput = {
      title: 'Warbreaker (1 of 2) (GraphicAudio)',
      authors: ['Brandon Sanderson'],
      narrators: ['Full Cast'],
    };
    const scoredMatchingDramatized = scoreAudibleCandidate(
      localGraphicAudioPart1,
      itunesGraphicAudioPart1
    );
    expect(scoredMatchingDramatized.disqualified).toBe(false);
    expect(scoredMatchingDramatized.breakdown).not.toContain('Dramatized mismatch');
    expect(scoredMatchingDramatized.breakdown).not.toContain('Split-part mismatch');
    expect(scoredMatchingDramatized.confidencePercent).toBeGreaterThanOrEqual(70);
  });

  it('rejects exact ASIN match when local GraphicAudio edition conflicts with standard edition duration', () => {
    const alloyGraphicAudio: QuickMatchBookInput = {
      title: 'The Alloy of Law',
      authors: ['Brandon Sanderson'],
      narrators: ['Michael Kramer'], // stale tag or cached narrator
      asin: 'B005Z18K1G',
      durationSec: 484 * 60, // 8h 4m GraphicAudio
      relativePath: 'Brandon Sanderson/Mistborn/GraphicAudio/The Alloy of Law.m4b',
    };

    const standardEdition = makeCandidate({
      asin: 'B005Z18K1G',
      title: 'The Alloy of Law',
      authors: ['Brandon Sanderson'],
      narrators: ['Michael Kramer'],
      durationSec: 648 * 60, // 10h 48m standard narration
    });

    const scored = scoreAudibleCandidate(alloyGraphicAudio, standardEdition);
    expect(scored.disqualified).toBe(true);
    expect(scored.breakdown).toContain('Standard edition mismatch');
    expect(pickBestAudibleMatch(alloyGraphicAudio, [standardEdition])).toBeNull();
  });

  it('disqualifies Audible spam "Preview Kindle Edition ... 3 Books Set ... Unabridged Insights" bundles', () => {
    const warbreakerJames: QuickMatchBookInput = {
      title: 'Warbreaker',
      authors: ['Brandon Sanderson'],
      narrators: ['James Yaegashi'],
      durationSec: 24 * 3600 + 51 * 60,
    };

    const spamBundle = makeCandidate({
      asin: 'B0SPAM0001',
      title:
        'Preview Kindle Edition Brandon Sanderson Collection 3 Books Set (Arcanum Unbounded, Elantris & Warbreaker): Unabridged Insights High Quality Trending Title',
      authors: ['Brandon Sanderson'],
      narrators: [],
      durationSec: null,
    });

    const scored = scoreAudibleCandidate(warbreakerJames, spamBundle);
    expect(scored.disqualified).toBe(true);
    expect(scored.breakdown).toContain('Omnibus mismatch');
    expect(scored.breakdown).toContain('Summary/guide mismatch');
    expect(pickBestAudibleMatch(warbreakerJames, [spamBundle])).toBeNull();
  });

  it('never leaks raw .epub double-dash filenames into quick-match or suggested queries', () => {
    const ebookInput: QuickMatchBookInput = {
      title: 'Death Makes Me Stronger',
      authors: ['Eric Vall'],
      relativePath:
        '_harem/Eric Vall/Death Makes Me Stronger/Death Makes Me Stronger Book 02/epub/Death Makes Me Stronger 1 -- Eric Vall -- Death Makes Me Stronger 1, 2023 -- Eric Vall.epub',
      trackFilenames: [],
    };

    const queries = buildQuickMatchSearchQueries(ebookInput);
    const suggestions = buildSuggestedSearchQueries(ebookInput);

    expect(queries.length).toBeGreaterThan(0);
    for (const q of queries) {
      expect(q.title).not.toContain('.epub');
      expect(q.title).not.toContain('--');
    }
    for (const s of suggestions) {
      expect(s.title).not.toContain('.epub');
      expect(s.title).not.toContain('--');
    }
    expect(queries[0]?.title).toMatch(/^Death Makes Me Stronger\b/);
    expect(queries[0]?.author).toBe('Eric Vall');
  });
});
