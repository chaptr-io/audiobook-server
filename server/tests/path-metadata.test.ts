import { describe, expect, it } from 'bun:test';
import {
  extractEmbeddedAsin,
  extractExplicitSequenceFromText,
  extractPathMetadataCues,
  extractSharedMultiFileStem,
  isPlaceholderAuthorTag,
  isPlaceholderTitleTag,
  isSeriesPlaceholderTitle,
  normalizePathPersonList,
  resolvePathFallbackMetadata,
} from '../src/lib/path-metadata';
import {
  parseParentheticalSeries,
  parseSeriesPrefixedFolder,
} from '../src/lib/path-metadata/series-parsing';

describe('Shared Path & Filename Metadata Parser', () => {
  it('parses bucket-prefixed Series/Series NN Title + "Title (Series #N) - Author" filenames cleanly', () => {
    const res = resolvePathFallbackMetadata({
      relativePath: '_litrpg/Broken Universe/Broken Universe 01 Homecoming',
      trackFilenames: ['Homecoming (Broken Universe #1) - D.K. Landtroop.m4b'],
    });

    expect(res.title).toBe('Homecoming');
    expect(res.author).toBe('D.K. Landtroop');
    expect(res.series).toBe('Broken Universe');
    expect(res.seriesIndex).toBe('1');
    expect(res.hasDistinctBookTitle).toBe(true);
    expect(res.cues.folderAuthor).toBeNull();
  });

  it('disambiguates 2-level Series/Book folders vs Author/Book folders without creating fake authors', () => {
    // 2-level series library (e.g. root folder IS /audiobooks/_litrpg)
    const brokenUniverse = resolvePathFallbackMetadata({
      relativePath: 'Broken Universe/Broken Universe 01 Homecoming',
      trackFilenames: ['Homecoming (Broken Universe #1) - D.K. Landtroop.m4b'],
    });
    expect(brokenUniverse.title).toBe('Homecoming');
    expect(brokenUniverse.author).toBe('D.K. Landtroop');
    expect(brokenUniverse.series).toBe('Broken Universe');
    expect(brokenUniverse.seriesIndex).toBe('1');

    // 2-level series folder where book has NO distinct title (e.g. "The Order of Architects Book 04")
    const architects = resolvePathFallbackMetadata({
      relativePath: 'The Order of Architects/The Order of Architects Book 04',
      trackFilenames: ['The_Order_of_Architects_4_by_Oleg_Sapphire_&_Yuri_Vinokuroff.mp3'],
    });
    expect(architects.title).toBe('The Order of Architects 4');
    expect(architects.author).toBe('Oleg Sapphire, Yuri Vinokuroff');
    expect(architects.series).toBe('The Order of Architects');
    expect(architects.seriesIndex).toBe('4');
    expect(architects.hasDistinctBookTitle).toBe(false);

    // 2-level classic Author/Book layout
    const dune = resolvePathFallbackMetadata({
      relativePath: 'Frank Herbert/Dune',
      trackFilenames: ['01.mp3', '02.mp3'],
    });
    expect(dune.title).toBe('Dune');
    expect(dune.author).toBe('Frank Herbert');
    expect(dune.series).toBeNull();
    expect(dune.seriesIndex).toBeNull();

    // 2-level explicit "Series" suffix folder
    const trilogy = resolvePathFallbackMetadata({
      relativePath: 'Mistborn Trilogy/01 - The Final Empire',
      trackFilenames: ['01.mp3'],
    });
    expect(trilogy.title).toBe('The Final Empire');
    expect(trilogy.series).toBe('Mistborn Trilogy');
    expect(trilogy.seriesIndex).toBe('1');
    expect(trilogy.author).toBeNull();
  });

  it('parses 3-level and 4-level bucket/Author/Series/Index - Title layouts', () => {
    const standard = resolvePathFallbackMetadata({
      relativePath: 'Brandon Sanderson/Mistborn/2.5 - Secret History',
      trackFilenames: ['01.mp3'],
    });
    expect(standard.title).toBe('Secret History');
    expect(standard.author).toBe('Brandon Sanderson');
    expect(standard.series).toBe('Mistborn');
    expect(standard.seriesIndex).toBe('2.5');

    const withBucket = resolvePathFallbackMetadata({
      relativePath: '_fantasy/Brandon Sanderson/Mistborn/01 - The Final Empire',
      trackFilenames: ['01.mp3'],
    });
    expect(withBucket.title).toBe('The Final Empire');
    expect(withBucket.author).toBe('Brandon Sanderson');
    expect(withBucket.series).toBe('Mistborn');
    expect(withBucket.seriesIndex).toBe('1');
  });

  it('parses Audiobookshelf / Readarr tokens: year, {Narrator}, (Narrated by ...), [ASIN], and (Abridged)', () => {
    const absFolder = resolvePathFallbackMetadata({
      relativePath:
        'D.K. Landtroop/Broken Universe/2025 - Homecoming {Rylee Kuberra, Boise Blue} [B0FPMQ4TD8] (Unabridged)',
      trackFilenames: ['01.mp3'],
    });
    expect(absFolder.title).toBe('Homecoming');
    expect(absFolder.author).toBe('D.K. Landtroop');
    expect(absFolder.narrator).toBe('Rylee Kuberra, Boise Blue');
    expect(absFolder.series).toBe('Broken Universe');
    expect(absFolder.publishedYear).toBe(2025);
    expect(absFolder.asin).toBe('B0FPMQ4TD8');
    expect(absFolder.abridged).toBe(false);

    const standaloneFile = resolvePathFallbackMetadata({
      relativePath:
        'Project Hail Mary (2021) (Narrated by Ray Porter) [ASIN.B08G9PRS1K] (Abridged) [M4B].m4b',
      trackFilenames: [
        'Project Hail Mary (2021) (Narrated by Ray Porter) [ASIN.B08G9PRS1K] (Abridged) [M4B].m4b',
      ],
      isSingleFile: true,
    });
    expect(standaloneFile.title).toBe('Project Hail Mary');
    expect(standaloneFile.narrator).toBe('Ray Porter');
    expect(standaloneFile.publishedYear).toBe(2021);
    expect(standaloneFile.asin).toBe('B08G9PRS1K');
    expect(standaloneFile.abridged).toBe(true);

    // File sizes, bitrates, and durations in {Braces} are stripped and NOT parsed as narrators
    const curlySizeFile = resolvePathFallbackMetadata({
      relativePath:
        'John Scalzi Collection/John Scalzi-Short Stories/Alien Animal Encounters {8.9mb} {64kbps} {12m}.mp3',
      trackFilenames: ['Alien Animal Encounters {8.9mb} {64kbps} {12m}.mp3'],
      isSingleFile: true,
    });
    expect(curlySizeFile.title).toBe('Alien Animal Encounters');
    expect(curlySizeFile.narrator).toBeNull();

    // Author - Title (Series, Book N) with initialed author
    const authorFirst = resolvePathFallbackMetadata({
      relativePath: 'D.K. Landtroop - Homecoming (Broken Universe, Book 1).m4b',
      isSingleFile: true,
    });
    expect(authorFirst.title).toBe('Homecoming');
    expect(authorFirst.author).toBe('D.K. Landtroop');
    expect(authorFirst.series).toBe('Broken Universe');
    expect(authorFirst.seriesIndex).toBe('1');
  });

  it('extracts shared stems from multi-part books while ignoring generic track filenames', () => {
    expect(
      extractSharedMultiFileStem([
        'Escape Adventures on Terra, Book 2 (Unabridged) - 01.m4b',
        'Escape Adventures on Terra, Book 2 (Unabridged) - 02.m4b',
        'Escape Adventures on Terra, Book 2 (Unabridged) - 10.m4b',
      ])
    ).toBe('Escape Adventures on Terra, Book 2 (Unabridged)');

    expect(
      extractSharedMultiFileStem([
        'Homecoming (Broken Universe #1) - D.K. Landtroop - Part 1.m4b',
        'Homecoming (Broken Universe #1) - D.K. Landtroop - Part 2.m4b',
      ])
    ).toBe('Homecoming (Broken Universe #1) - D.K. Landtroop');

    expect(extractSharedMultiFileStem(['01.mp3', '02.mp3', '03.mp3'])).toBeNull();
    expect(extractSharedMultiFileStem(['01 - Prologue.mp3', '02 - Chapter 1.mp3'])).toBeNull();
    expect(extractSharedMultiFileStem(['Alpha.m4b', 'Beta.m4b'])).toBeNull();

    // End-to-end resolution on multi-part .m4b book with bare leading number in series folder
    const multiPart = resolvePathFallbackMetadata({
      relativePath: 'R.A. Mejia/Adventures on Terra/2 Escape Adventures on Terra',
      trackFilenames: [
        'Escape Adventures on Terra, Book 2 (Unabridged) - 01.m4b',
        'Escape Adventures on Terra, Book 2 (Unabridged) - 02.m4b',
        'Escape Adventures on Terra, Book 2 (Unabridged) - 10.m4b',
      ],
    });
    expect(multiPart.title).toBe('Escape Adventures on Terra');
    expect(multiPart.author).toBe('R.A. Mejia');
    expect(multiPart.series).toBe('Adventures on Terra');
    expect(multiPart.seriesIndex).toBe('2');
    expect(multiPart.abridged).toBe(false);
  });

  it('protects numeric titles, hyphenated titles, codes, and 10-letter edition words from false parsing', () => {
    // Numeric book titles stay intact
    expect(resolvePathFallbackMetadata({ relativePath: 'George Orwell/1984.m4b' }).title).toBe(
      '1984'
    );
    expect(
      resolvePathFallbackMetadata({ relativePath: 'George Orwell/1984.m4b' }).publishedYear
    ).toBeNull();

    const odyssey = resolvePathFallbackMetadata({
      relativePath: 'Arthur C. Clarke/2001: A Space Odyssey.m4b',
    });
    expect(odyssey.title).toBe('2001: A Space Odyssey');
    expect(odyssey.publishedYear).toBeNull();

    const rules = resolvePathFallbackMetadata({
      relativePath: 'Jordan B. Peterson/12 Rules for Life.m4b',
    });
    expect(rules.title).toBe('12 Rules for Life');
    expect(rules.seriesIndex).toBeNull();

    const bond = resolvePathFallbackMetadata({
      relativePath: 'Ian Fleming/James Bond 007.m4b',
    });
    expect(bond.title).toBe('James Bond 007');

    // Hyphenated subtitle is NOT misclassified as an author
    const starWars = resolvePathFallbackMetadata({
      relativePath: 'Timothy Zahn/Star Wars - Heir to the Empire',
      trackFilenames: ['Star Wars - Heir to the Empire.m4b'],
    });
    expect(starWars.title).toBe('Star Wars - Heir to the Empire');
    expect(starWars.author).toBe('Timothy Zahn');

    // 10-letter words inside parens are NOT misparsed as ASINs
    expect(extractEmbeddedAsin('Dune (Unabridged).m4b')).toBeNull();
    expect(extractEmbeddedAsin('Dune (Audiobook).m4b')).toBeNull();
    expect(extractEmbeddedAsin('Dune [B002V1OF70].m4b')).toBe('B002V1OF70');
    expect(extractEmbeddedAsin('Dune [ASIN.B002V1OF70].m4b')).toBe('B002V1OF70');

    // Preserves immediate parent folder as series for deep standalone files
    const deepStandalone = extractPathMetadataCues(
      'Author X/Real Series/Merged Book Folder/Alpha.m4b'
    );
    expect(deepStandalone.folderAuthor).toBe('Author X');
    expect(deepStandalone.folderSeries).toBe('Merged Book Folder');
  });

  it('detects placeholder tags and series-placeholder embedded titles accurately without false positives', () => {
    expect(isPlaceholderAuthorTag('')).toBe(true);
    expect(isPlaceholderAuthorTag('Unknown')).toBe(true);
    expect(isPlaceholderAuthorTag('Unknown Author')).toBe(true);
    expect(isPlaceholderAuthorTag('Various Authors')).toBe(true);
    expect(isPlaceholderAuthorTag('D.K. Landtroop')).toBe(false);

    expect(isPlaceholderTitleTag('')).toBe(true);
    expect(isPlaceholderTitleTag('Unknown')).toBe(true);
    expect(isPlaceholderTitleTag('Track 01')).toBe(true);
    expect(isPlaceholderTitleTag('01')).toBe(true);
    expect(isPlaceholderTitleTag('Chapter 1')).toBe(true);
    expect(isPlaceholderTitleTag('Homecoming')).toBe(false);

    expect(normalizePathPersonList('Landtroop, D.K.')).toBe('D.K. Landtroop');
    expect(normalizePathPersonList('Oleg Sapphire & Yuri Vinokuroff')).toBe(
      'Oleg Sapphire, Yuri Vinokuroff'
    );

    // Series-placeholder embedded title ("Broken Universe 01") upgrades to "Homecoming"
    const brokenFallback = resolvePathFallbackMetadata({
      relativePath: '_litrpg/Broken Universe/Broken Universe 01 Homecoming',
      trackFilenames: ['Homecoming (Broken Universe #1) - D.K. Landtroop.m4b'],
    });
    expect(isSeriesPlaceholderTitle('Broken Universe 01', brokenFallback)).toBe(true);
    expect(isSeriesPlaceholderTitle('Broken Universe Book 1', brokenFallback)).toBe(true);
    expect(isSeriesPlaceholderTitle('Broken Universe', brokenFallback)).toBe(true);
    expect(isSeriesPlaceholderTitle('Homecoming', brokenFallback)).toBe(false);
    expect(isSeriesPlaceholderTitle('Some Custom Title', brokenFallback)).toBe(false);

    // Legitimate series-named book ("The Order of Architects") does NOT trigger false upgrade
    const architectsFallback = resolvePathFallbackMetadata({
      relativePath: 'The Order of Architects/The Order of Architects Book 04',
      trackFilenames: ['The_Order_of_Architects_4_by_Oleg_Sapphire_&_Yuri_Vinokuroff.mp3'],
    });
    expect(isSeriesPlaceholderTitle('The Order of Architects', architectsFallback)).toBe(false);
    expect(isSeriesPlaceholderTitle('The Order of Architects Book 4', architectsFallback)).toBe(
      false
    );
  });

  it('extracts inline multi-file track counters, series-code prefixes, pure-number folders, and paren numbers cleanly', () => {
    // Inline multi-file track counters ("Eric 01 - Terry Pratchett.mp3" .. "Eric 08 - Terry Pratchett.mp3")
    expect(
      extractSharedMultiFileStem([
        'Eric 01 - Terry Pratchett.mp3',
        'Eric 02 - Terry Pratchett.mp3',
        'Eric 08 - Terry Pratchett.mp3',
      ])
    ).toBe('Eric - Terry Pratchett');
    expect(
      extractSharedMultiFileStem(['DW09 - Part 01 - Eric.mp3', 'DW09 - Part 02 - Eric.mp3'])
    ).toBe('DW09 - Eric');
    expect(
      extractSharedMultiFileStem(['01 Eric - Terry Pratchett.mp3', '02 Eric - Terry Pratchett.mp3'])
    ).toBe('Eric - Terry Pratchett');

    // Exact screenshot layout: _fantasy/Discworld/DW09 - Eric/Eric 01..08 - Terry Pratchett.mp3
    const discworldEric = resolvePathFallbackMetadata({
      relativePath: '_fantasy/Discworld/DW09 - Eric',
      trackFilenames: [
        'Eric 01 - Terry Pratchett.mp3',
        'Eric 02 - Terry Pratchett.mp3',
        'Eric 03 - Terry Pratchett.mp3',
      ],
      knownAuthors: ['Terry Pratchett'],
    });
    expect(discworldEric.title).toBe('Eric');
    expect(discworldEric.author).toBe('Terry Pratchett');
    expect(discworldEric.series).toBe('Discworld');
    expect(discworldEric.seriesIndex).toBe('9');
    expect(discworldEric.cues.filenameSequence).toBeNull();
    expect(discworldEric.cues.folderSequence).toBe('9');
    expect(discworldEric.cues.parentFolder).toBe('Discworld');

    // Other series-code / abbreviation patterns
    const wot = resolvePathFallbackMetadata({
      relativePath: '_fantasy/Wheel of Time/WoT 04 - The Shadow Rising',
      trackFilenames: ['01.mp3'],
    });
    expect(wot.title).toBe('The Shadow Rising');
    expect(wot.series).toBe('Wheel of Time');
    expect(wot.seriesIndex).toBe('4');
    expect(wot.author).toBeNull();

    const hp = resolvePathFallbackMetadata({
      relativePath: "Harry Potter/HP1 - Philosopher's Stone",
      trackFilenames: ['01.mp3'],
    });
    expect(hp.title).toBe("Philosopher's Stone");
    expect(hp.series).toBe('Harry Potter');
    expect(hp.seriesIndex).toBe('1');
    expect(hp.author).toBeNull();

    const cradle = resolvePathFallbackMetadata({
      relativePath: 'Cradle/C01 - Unsouled',
      trackFilenames: ['01.mp3'],
    });
    expect(cradle.title).toBe('Unsouled');
    expect(cradle.series).toBe('Cradle');
    expect(cradle.seriesIndex).toBe('1');

    // Pure code+number or pure-sequence folders (no book title in folder or filenames)
    const pureCode = resolvePathFallbackMetadata({
      relativePath: '_fantasy/Discworld/DW09',
      trackFilenames: ['01.mp3', '02.mp3'],
    });
    expect(pureCode.series).toBe('Discworld');
    expect(pureCode.seriesIndex).toBe('9');
    expect(pureCode.title).toBe('Discworld Book 9');
    expect(pureCode.author).toBeNull();

    const pureNum = resolvePathFallbackMetadata({
      relativePath: '_fantasy/Discworld/09',
      trackFilenames: ['01.mp3'],
    });
    expect(pureNum.series).toBe('Discworld');
    expect(pureNum.seriesIndex).toBe('9');
    expect(pureNum.title).toBe('Discworld Book 9');
    expect(pureNum.author).toBeNull();

    const pureBookNum = resolvePathFallbackMetadata({
      relativePath: '_fantasy/Discworld/Book 09',
      trackFilenames: ['01.mp3'],
    });
    expect(pureBookNum.series).toBe('Discworld');
    expect(pureBookNum.seriesIndex).toBe('9');
    expect(pureBookNum.title).toBe('Discworld Book 9');

    // Number in filename only (not in book folder) + series prefix in filename must NOT become author
    const fileCode = resolvePathFallbackMetadata({
      relativePath: '_fantasy/Discworld/Eric',
      trackFilenames: ['DW09 - Eric.m4b'],
    });
    expect(fileCode.series).toBe('Discworld');
    expect(fileCode.seriesIndex).toBe('9');
    expect(fileCode.title).toBe('Eric');
    expect(fileCode.author).toBeNull();

    const fileSeriesDash = resolvePathFallbackMetadata({
      relativePath: '_fantasy/Discworld/Eric',
      trackFilenames: ['Discworld - 09 - Eric.m4b'],
    });
    expect(fileSeriesDash.series).toBe('Discworld');
    expect(fileSeriesDash.seriesIndex).toBe('9');
    expect(fileSeriesDash.title).toBe('Eric');
    expect(fileSeriesDash.author).toBeNull();

    // Bare parenthetical / bracketed book numbers
    const parenNum = resolvePathFallbackMetadata({
      relativePath: '_fantasy/Discworld/Eric (09)',
      trackFilenames: ['01.mp3'],
      knownAuthors: ['Terry Pratchett'],
    });
    expect(parenNum.title).toBe('Eric');
    expect(parenNum.series).toBe('Discworld');
    expect(parenNum.seriesIndex).toBe('9');

    const bracketLeading = resolvePathFallbackMetadata({
      relativePath: '_fantasy/Discworld/[09] Eric',
      trackFilenames: ['01.mp3'],
      knownAuthors: ['Terry Pratchett'],
    });
    expect(bracketLeading.title).toBe('Eric');
    expect(bracketLeading.series).toBe('Discworld');
    expect(bracketLeading.seriesIndex).toBe('9');

    // 2-level folder with knownAuthors different from parentDir -> confirms Series (not Author)
    const knownAuthorSeries = resolvePathFallbackMetadata({
      relativePath: 'Discworld/09 - Eric',
      trackFilenames: ['01.mp3', '02.mp3'],
      knownAuthors: ['Terry Pratchett'],
    });
    expect(knownAuthorSeries.series).toBe('Discworld');
    expect(knownAuthorSeries.seriesIndex).toBe('9');
    expect(knownAuthorSeries.title).toBe('Eric');
    expect(knownAuthorSeries.cues.folderAuthor).toBeNull();

    // False-positive protection: non-series codes & Author/Book layouts stay intact
    const ww2 = resolvePathFallbackMetadata({
      relativePath: 'Antony Beevor/WW2 - A History',
      trackFilenames: ['01.mp3'],
    });
    expect(ww2.title).toBe('WW2 - A History');
    expect(ww2.author).toBe('Antony Beevor');
    expect(ww2.series).toBeNull();
    expect(ww2.seriesIndex).toBeNull();

    const area51 = resolvePathFallbackMetadata({
      relativePath: 'Annie Jacobsen/Area 51 - An Uncensored History',
      trackFilenames: ['01.mp3'],
    });
    expect(area51.title).toBe('Area 51 - An Uncensored History');
    expect(area51.author).toBe('Annie Jacobsen');
    expect(area51.series).toBeNull();

    const todd = resolvePathFallbackMetadata({
      relativePath: 'Todd Herzman/Accidental Champion 01',
      trackFilenames: ['01 Accidental Champion.m4b'],
    });
    expect(todd.author).toBe('Todd Herzman');
    expect(todd.series).toBeNull();
  });

  it('prioritizes Book/Episode installment markers over broader Part markers in sequence extraction', () => {
    expect(extractExplicitSequenceFromText('The Frontiers Saga Part 3 - Book 01')).toBe('1');
    expect(extractExplicitSequenceFromText('Frontiers Saga, Part 3: Fringe Worlds, Book 8')).toBe(
      '8'
    );
    expect(
      extractExplicitSequenceFromText('The Frontiers Saga, Part 3: Fringe Worlds, Episode 1')
    ).toBe('1');
    expect(extractExplicitSequenceFromText('Part 3: Episode 8')).toBe('8');
    expect(extractExplicitSequenceFromText('Part Three - Book One')).toBe('1');
    expect(extractExplicitSequenceFromText('Dune Part 2')).toBe('2');
  });

  it('avoids exponential/cubic/quadratic ReDoS in series and sequence regexes', () => {
    const t1 = performance.now();
    expect(
      parseSeriesPrefixedFolder(`abc ${'-'.repeat(60)} defg`, `abc ${'- '.repeat(20)}def`)
    ).toBeNull();
    expect(performance.now() - t1).toBeLessThan(20);

    const t2 = performance.now();
    expect(parseParentheticalSeries(`a(${' '.repeat(2000)}x)`)).toEqual({
      title: `a(${' '.repeat(2000)}x)`,
      series: null,
      sequence: null,
    });
    expect(performance.now() - t2).toBeLessThan(20);

    const t3 = performance.now();
    expect(extractExplicitSequenceFromText(`book ${'0'.repeat(5000)}a`)).toBeNull();
    expect(performance.now() - t3).toBeLessThan(20);
  });

  it('does not corrupt titles containing "by" and handles Unicode/non-Latin authors and NFD/NFC paths', () => {
    const standByMe = resolvePathFallbackMetadata({
      relativePath: 'Stephen King/Stand by Me.m4b',
      trackFilenames: ['Stand by Me.m4b'],
    });
    expect(standByMe.title).toBe('Stand by Me');
    expect(standByMe.author).toBe('Stephen King');

    const oneByOne = resolvePathFallbackMetadata({
      relativePath: 'Ruth Ware/One by One.m4b',
      trackFilenames: ['One by One.m4b'],
    });
    expect(oneByOne.title).toBe('One by One');
    expect(oneByOne.author).toBe('Ruth Ware');

    const deathByBlackHole = resolvePathFallbackMetadata({
      relativePath: 'Neil deGrasse Tyson/Death by Black Hole.m4b',
      trackFilenames: ['Death by Black Hole.m4b'],
    });
    expect(deathByBlackHole.title).toBe('Death by Black Hole');
    expect(deathByBlackHole.author).toBe('Neil deGrasse Tyson');

    const callMe = resolvePathFallbackMetadata({
      relativePath: 'Call Me by Your Name by Andre Aciman.m4b',
      trackFilenames: ['Call Me by Your Name by Andre Aciman.m4b'],
    });
    expect(callMe.title).toBe('Call Me by Your Name');
    expect(callMe.author).toBe('Andre Aciman');

    const standDash = resolvePathFallbackMetadata({
      relativePath: 'Stand by Me - Stephen King.m4b',
      trackFilenames: ['Stand by Me - Stephen King.m4b'],
      knownAuthors: ['Stephen King'],
    });
    expect(standDash.title).toBe('Stand by Me');
    expect(standDash.author).toBe('Stephen King');

    const standDashNoKnown = resolvePathFallbackMetadata({
      relativePath: 'Stand by Me - Stephen King.m4b',
      trackFilenames: ['Stand by Me - Stephen King.m4b'],
    });
    expect(standDashNoKnown.title).toBe('Stand by Me - Stephen King');
    expect(standDashNoKnown.author).toBeNull();

    expect(normalizePathPersonList('Brontë, Charlotte')).toBe('Charlotte Brontë');
    expect(normalizePathPersonList('Müller, Herta')).toBe('Herta Müller');

    const cyrillic = resolvePathFallbackMetadata({
      relativePath: 'Фёдор Достоевский/Преступление и наказание.m4b',
      trackFilenames: ['Преступление и наказание.m4b'],
    });
    expect(cyrillic.author).toBe('Фёдор Достоевский');

    const cjk = resolvePathFallbackMetadata({
      relativePath: '村上春樹/海辺のカフカ.m4b',
      trackFilenames: ['海辺のカフカ.m4b'],
    });
    expect(cjk.author).toBe('村上春樹');

    const nfd = parseSeriesPrefixedFolder('Cafe\u0301 01 - Morning', 'Caf\u00e9');
    expect(nfd).toEqual({ title: 'Morning', series: 'Caf\u00e9', sequence: '1' });

    const accented = resolvePathFallbackMetadata({
      relativePath: 'Albert Camus/01 Étranger.m4b',
      trackFilenames: ['01 Étranger.m4b'],
    });
    expect(accented.seriesIndex).toBe('1');
  });

  it('skips narrator subfolders when inferring series from deep folder paths', () => {
    const evershoreFolder = resolvePathFallbackMetadata({
      relativePath:
        'Brandon Sanderson/Cytoverse/Skyward/Suzy Jackson/02.3 Evershore Skyward Flight Novella 3',
      trackFilenames: ['Evershore Skyward Flight Novella 3.m4b'],
      knownAuthors: ['Brandon Sanderson', 'Janci Patterson'],
      knownNarrators: ['Suzy Jackson'],
    });
    expect(evershoreFolder.author).toBe('Brandon Sanderson');
    expect(evershoreFolder.narrator).toBe('Suzy Jackson');
    expect(evershoreFolder.series).toBe('Skyward');
    expect(evershoreFolder.seriesIndex).toBe('2.3');
    expect(evershoreFolder.title).toBe('Evershore Skyward Flight Novella 3');

    const evershoreSingleFile = resolvePathFallbackMetadata({
      relativePath: 'Brandon Sanderson/Cytoverse/Skyward/Suzy Jackson/02.3 Evershore.m4b',
      trackFilenames: ['02.3 Evershore.m4b'],
      isSingleFile: true,
      knownAuthors: ['Brandon Sanderson'],
      knownNarrators: ['Suzy Jackson'],
    });
    expect(evershoreSingleFile.series).toBe('Skyward');
    expect(evershoreSingleFile.seriesIndex).toBe('2.3');
    expect(evershoreSingleFile.narrator).toBe('Suzy Jackson');

    // Author/Narrator/Book must NOT promote the author folder to series
    const shallowAuthorNarrator = resolvePathFallbackMetadata({
      relativePath: 'Brandon Sanderson/Suzy Jackson/Evershore',
      trackFilenames: ['Evershore.m4b'],
      knownAuthors: ['Brandon Sanderson'],
      knownNarrators: ['Suzy Jackson'],
    });
    expect(shallowAuthorNarrator.author).toBe('Brandon Sanderson');
    expect(shallowAuthorNarrator.narrator).toBe('Suzy Jackson');
    expect(shallowAuthorNarrator.series).toBeNull();
  });

  it('treats ebook extensions as files, skips ebook bucket folders, and parses double-dash filenames', () => {
    const cues = extractPathMetadataCues(
      '_harem/Eric Vall/Death Makes Me Stronger/Death Makes Me Stronger Book 02/epub/Death Makes Me Stronger 1 -- Eric Vall -- Death Makes Me Stronger 1, 2023 -- Eric Vall.epub',
      null,
      ['Eric Vall']
    );
    expect(cues.folderTitle).toBeNull();
    expect(cues.filenameTitle).toBe('Death Makes Me Stronger 1');
    expect(cues.filenameAuthor).toBe('Eric Vall');
    expect(cues.parentFolder).toBe('Death Makes Me Stronger Book 02');
    expect(cues.folderSeries).not.toBe('epub');

    // Also when the series folder is the immediate parent (no Book 02 wrapper)
    const directSeriesCues = extractPathMetadataCues(
      '_harem/Eric Vall/Death Makes Me Stronger/epub/Death Makes Me Stronger 1 -- Eric Vall -- Death Makes Me Stronger 1, 2023 -- Eric Vall.epub',
      null,
      ['Eric Vall']
    );
    expect(directSeriesCues.folderTitle).toBeNull();
    expect(directSeriesCues.filenameTitle).toBe('Death Makes Me Stronger 1');
    expect(directSeriesCues.filenameAuthor).toBe('Eric Vall');
    expect(directSeriesCues.filenameSeries).toBe('Death Makes Me Stronger');
    expect(directSeriesCues.filenameSequence).toBe('1');
  });
});
