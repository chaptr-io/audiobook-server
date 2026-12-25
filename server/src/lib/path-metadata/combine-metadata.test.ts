import { describe, expect, it } from 'bun:test';
import { splitNames } from '../../services/relations';
import {
  combineProbeAndPathMetadata,
  extractSeriesFromTagTitle,
  isPlaceholderTitleTag,
  isStudioOrPublisherAuthorTag,
  resolvePathFallbackMetadata,
} from '../path-metadata';

describe('isPlaceholderTitleTag & isStudioOrPublisherAuthorTag', () => {
  it('treats internal all-caps SKU codes as placeholder titles without flagging real titles', () => {
    expect(isPlaceholderTitleTag('STORMLIGHT0201')).toBe(true);
    expect(isPlaceholderTitleTag('MISTBORN0301')).toBe(true);
    expect(isPlaceholderTitleTag('Oathbringer')).toBe(false);
    expect(isPlaceholderTitleTag('Ready Player 2')).toBe(false);
    expect(isPlaceholderTitleTag('Catch-22')).toBe(false);
  });

  it('recognizes studio and publisher names commonly placed in artist tags', () => {
    expect(isStudioOrPublisherAuthorTag('GraphicAudio')).toBe(true);
    expect(isStudioOrPublisherAuthorTag('Graphic Audio')).toBe(true);
    expect(isStudioOrPublisherAuthorTag('GraphicAudo')).toBe(true);
    expect(isStudioOrPublisherAuthorTag('Full Cast')).toBe(true);
    expect(isStudioOrPublisherAuthorTag('Brandon Sanderson')).toBe(false);
  });
});

describe('extractSeriesFromTagTitle', () => {
  it('extracts series and book number from structured album/title tags and canonicalizes against ancestors', () => {
    expect(
      extractSeriesFromTagTitle('Cosmere: Stormlight Archive 3: Oathbringer (Graphic Audio)', [
        'Brandon Sanderson',
        'Cosmere',
        'The Stormlight Archive',
      ])
    ).toEqual({
      name: 'The Stormlight Archive',
      sequence: '3',
    });

    expect(
      extractSeriesFromTagTitle('The Stormlight Archive 2: Words of Radiance (1 of 5)')
    ).toEqual({
      name: 'The Stormlight Archive',
      sequence: '2',
    });

    expect(extractSeriesFromTagTitle('Mistborn 3 - The Hero of Ages (1 of 3)')).toEqual({
      name: 'Mistborn',
      sequence: '3',
    });

    // Omnibus ranges and decimal novella indices in structured tags
    expect(
      extractSeriesFromTagTitle('Legion 1-3: The Many Lives of Stephen Leeds', [
        'Brandon Sanderson',
        'Legion',
      ])
    ).toEqual({
      name: 'Legion',
      sequence: '1-3',
    });

    expect(
      extractSeriesFromTagTitle('Legion 1.5: Stephen Leeds: Death & Faxes: Legion', [
        'Brandon Sanderson',
        'Legion',
      ])
    ).toEqual({
      name: 'Legion',
      sequence: '1.5',
    });

    // Standalone title ending in a number must not be mistaken for a series
    expect(extractSeriesFromTagTitle('Ready Player 2')).toBeNull();
  });
});

describe('combineProbeAndPathMetadata', () => {
  it('resolves deeply nested GraphicAudio Oathbringer (1 of 6) cleanly', () => {
    const relPath =
      'Brandon Sanderson/Cosmere/The Stormlight Archive/Graphic Audio/03 Oathbringer - The Stormlight Archive 3  [Graphic Audio]/The Stormlight Archive 3 - Oathbringer (1 of 6)';
    const pathFallback = resolvePathFallbackMetadata({
      relativePath: relPath,
      trackFilenames: ['STORMLIGHT0301.m4b'],
      knownAuthors: ['Brandon Sanderson'],
    });

    const combined = combineProbeAndPathMetadata({
      probe: {
        title: 'Cosmere: Stormlight Archive 3: Oathbringer (Graphic Audio) Part 1/6',
        album: 'Cosmere: Stormlight Archive 3: Oathbringer (Graphic Audio)',
        artist: 'Brandon Sanderson',
        albumArtist: 'Brandon Sanderson',
        narrator: 'Graphic Audio',
        series: null,
        seriesIndex: null,
        seriesList: [],
        publisher: null,
        publishedYear: 2018,
        asin: null,
        abridged: false,
        rawTags: {},
      },
      isMultiFile: false,
      pathFallback,
      rawFallbackTitle: 'The Stormlight Archive 3 - Oathbringer (1 of 6)',
      splitNames,
    });

    expect(combined.authors).toEqual(['Brandon Sanderson']);
    expect(combined.narrators).toEqual(['Graphic Audio']);
    expect(combined.seriesList).toEqual([{ name: 'The Stormlight Archive', sequence: '3' }]);
    expect(combined.seriesIndex).toBe('3');
  });

  it('demotes GraphicAudio artist tag to narrator/publisher and falls back from STORMLIGHT0201 to album', () => {
    const relPath =
      'Brandon Sanderson/Cosmere/The Stormlight Archive/Graphic Audio/02 Brandon Sanderson - Words of Radiance - The Stormlight Archive 2  [GA]/The Stormlight Archive 2 - Words of Radiance (1 of 5)';
    const pathFallback = resolvePathFallbackMetadata({
      relativePath: relPath,
      trackFilenames: ['STORMLIGHT0201.m4b'],
      knownAuthors: [],
    });

    const combined = combineProbeAndPathMetadata({
      probe: {
        title: 'STORMLIGHT0201',
        album: 'The Stormlight Archive 2: Words of Radiance (1 of 5)',
        artist: 'GraphicAudio',
        albumArtist: 'GraphicAudio',
        narrator: null,
        series: null,
        seriesIndex: null,
        seriesList: [],
        publisher: null,
        publishedYear: 2016,
        asin: null,
        abridged: false,
        rawTags: {},
      },
      isMultiFile: false,
      pathFallback,
      rawFallbackTitle: 'The Stormlight Archive 2 - Words of Radiance (1 of 5)',
      splitNames,
    });

    expect(combined.title).toBe('The Stormlight Archive 2: Words of Radiance (1 of 5)');
    expect(combined.authors).toEqual(['Brandon Sanderson']);
    expect(combined.narrators).toEqual(['GraphicAudio']);
    expect(combined.publisher).toBe('GraphicAudio');
    expect(combined.seriesList).toEqual([{ name: 'The Stormlight Archive', sequence: '2' }]);
    expect(combined.seriesIndex).toBe('2');
  });

  it('resolves standalone file inside indexed book wrapper (Mistborn / 03 - The Hero of Ages / MISTBORN0301.m4b)', () => {
    const relPath =
      'Brandon Sanderson/Cosmere/Mistborn/Graphic Audio/03 - The Hero of Ages (GraphicAudio)/MISTBORN0301.m4b';
    const pathFallback = resolvePathFallbackMetadata({
      relativePath: relPath,
      trackFilenames: ['MISTBORN0301.m4b'],
      isSingleFile: true,
      knownAuthors: [],
    });

    const combined = combineProbeAndPathMetadata({
      probe: {
        title: 'MISTBORN0301',
        album: 'Mistborn 3 - The Hero of Ages (1 of 3)',
        artist: 'GraphicAudio',
        albumArtist: 'GraphicAudio',
        narrator: null,
        series: null,
        seriesIndex: null,
        seriesList: [],
        publisher: null,
        publishedYear: 2014,
        asin: null,
        abridged: false,
        rawTags: {},
      },
      isMultiFile: false,
      pathFallback,
      rawFallbackTitle: 'MISTBORN0301',
      splitNames,
    });

    expect(combined.title).toBe('Mistborn 3 - The Hero of Ages (1 of 3)');
    expect(combined.authors).toEqual(['Brandon Sanderson']);
    expect(combined.narrators).toEqual(['GraphicAudio']);
    expect(combined.seriesList).toEqual([{ name: 'Mistborn', sequence: '3' }]);
    expect(combined.seriesIndex).toBe('3');
  });

  it('extracts series from album tag even when file has no folder structure', () => {
    const combined = combineProbeAndPathMetadata({
      probe: {
        title: 'STORMLIGHT0301',
        album: 'Cosmere: Stormlight Archive 3: Oathbringer (Graphic Audio)',
        artist: 'Brandon Sanderson',
        albumArtist: 'Brandon Sanderson',
        narrator: 'Graphic Audio',
        series: null,
        seriesIndex: null,
        seriesList: [],
        publisher: null,
        publishedYear: 2018,
        asin: null,
        abridged: false,
        rawTags: {},
      },
      isMultiFile: false,
      pathFallback: null,
      rawFallbackTitle: 'STORMLIGHT0301',
      splitNames,
    });

    expect(combined.title).toBe('Cosmere: Stormlight Archive 3: Oathbringer (Graphic Audio)');
    expect(combined.seriesList).toEqual([{ name: 'Stormlight Archive', sequence: '3' }]);
    expect(combined.seriesIndex).toBe('3');
  });

  it('ignores narrator subfolder as series and extracts Skyward #2.3 for Evershore', () => {
    const probe = {
      title: 'Skyward 2.3: Evershore (Suzy Jackson)',
      album: 'Skyward 2.3: Evershore (Suzy Jackson)',
      artist: 'Brandon Sanderson, Janci Patterson',
      albumArtist: 'Brandon Sanderson, Janci Patterson',
      narrator: 'Suzy Jackson',
      series: null,
      seriesIndex: null,
      seriesList: [],
      publisher: null,
      publishedYear: 2021,
      asin: null,
      abridged: false,
      rawTags: {},
    };

    // With knownNarrators passed to resolvePathFallbackMetadata
    const withNarrators = resolvePathFallbackMetadata({
      relativePath:
        'Brandon Sanderson/Cytoverse/Skyward/Suzy Jackson/02.3 Evershore Skyward Flight Novella 3',
      trackFilenames: ['Evershore Skyward Flight Novella 3.m4b'],
      knownAuthors: ['Brandon Sanderson', 'Janci Patterson'],
      knownNarrators: ['Suzy Jackson'],
    });
    const combinedWithNarrators = combineProbeAndPathMetadata({
      probe,
      isMultiFile: false,
      pathFallback: withNarrators,
      rawFallbackTitle: '02.3 Evershore Skyward Flight Novella 3',
      splitNames,
    });
    expect(combinedWithNarrators.seriesList).toEqual([{ name: 'Skyward', sequence: '2.3' }]);
    expect(combinedWithNarrators.seriesIndex).toBe('2.3');
    expect(combinedWithNarrators.narrators).toEqual(['Suzy Jackson']);

    // Defense-in-depth: even if caller omitted knownNarrators, combineProbeAndPathMetadata
    // must not treat the narrator folder as a series
    const withoutNarrators = resolvePathFallbackMetadata({
      relativePath:
        'Brandon Sanderson/Cytoverse/Skyward/Suzy Jackson/02.3 Evershore Skyward Flight Novella 3',
      trackFilenames: ['Evershore Skyward Flight Novella 3.m4b'],
      knownAuthors: ['Brandon Sanderson', 'Janci Patterson'],
    });
    const combinedFallback = combineProbeAndPathMetadata({
      probe,
      isMultiFile: false,
      pathFallback: withoutNarrators,
      rawFallbackTitle: '02.3 Evershore Skyward Flight Novella 3',
      splitNames,
    });
    expect(combinedFallback.seriesList).toEqual([{ name: 'Skyward', sequence: '2.3' }]);
    expect(combinedFallback.seriesIndex).toBe('2.3');
  });
});
