import { describe, expect, it } from 'bun:test';
import {
  DEFAULT_LIBRARY_ORGANIZATION_CONFIG,
  extractSequenceMaxInt,
  formatAuthorSort,
  formatBookNumber,
  mergeDistinctTitleFilters,
  normalizeDistinctTitleFilters,
  parseLibraryOrganizationConfig,
  renderBookFolderPath,
  renderTrackFilename,
  resolveDistinctTitle,
  sanitizePathSegment,
  validateAndNormalizeManualFolderPath,
  validateAndNormalizeManualTrackFilename,
  validateDistinctTitleFilters,
  validateLibraryOrganizationConfig,
  validateTemplateString,
  type LibraryOrganizationConfig,
} from '../src/lib/organizer-template';

describe('Organizer Template Engine', () => {
  describe('formatBookNumber & extractSequenceMaxInt', () => {
    it('extracts max integers from single numbers, decimals, ranges, and prefixes', () => {
      expect(extractSequenceMaxInt('1')).toBe(1);
      expect(extractSequenceMaxInt('04')).toBe(4);
      expect(extractSequenceMaxInt('12.5')).toBe(12);
      expect(extractSequenceMaxInt('#9')).toBe(9);
      expect(extractSequenceMaxInt('Book 105')).toBe(105);
      expect(extractSequenceMaxInt('1-3')).toBe(3);
      expect(extractSequenceMaxInt('98-100')).toBe(100);
      expect(extractSequenceMaxInt('Prequel')).toBeNull();
      expect(extractSequenceMaxInt(null)).toBeNull();
    });

    it('formats book numbers across auto, 2, 3, and none padding modes', () => {
      // Auto (<100 -> 2 digits)
      expect(formatBookNumber('1', 'auto', 12)).toBe('01');
      expect(formatBookNumber('0', 'auto', 12)).toBe('00');
      expect(formatBookNumber('0.5', 'auto', 12)).toBe('00.5');
      expect(formatBookNumber('1.5', 'auto', 12)).toBe('01.5');
      expect(formatBookNumber('10', 'auto', 12)).toBe('10');
      expect(formatBookNumber('1-3', 'auto', 12)).toBe('01-03');
      expect(formatBookNumber('1.5-2.5', 'auto', 12)).toBe('01.5-02.5');
      expect(formatBookNumber('#4', 'auto', 12)).toBe('04');

      // Auto (100+ -> 3 digits)
      expect(formatBookNumber('1', 'auto', 100)).toBe('001');
      expect(formatBookNumber('1.5', 'auto', 100)).toBe('001.5');
      expect(formatBookNumber('12', 'auto', 100)).toBe('012');
      expect(formatBookNumber('100', 'auto', 100)).toBe('100');
      expect(formatBookNumber('1-3', 'auto', 100)).toBe('001-003');

      // Auto (1000+ -> 4 digits)
      expect(formatBookNumber('7', 'auto', 1050)).toBe('0007');

      // Fixed 2 and 3 digits
      expect(formatBookNumber('001', '2')).toBe('01');
      expect(formatBookNumber('100', '2')).toBe('100');
      expect(formatBookNumber('1', '3')).toBe('001');
      expect(formatBookNumber('1.5', '3')).toBe('001.5');

      // None
      expect(formatBookNumber('01', 'none')).toBe('1');
      expect(formatBookNumber('01.5', 'none')).toBe('1.5');
      expect(formatBookNumber('01-03', 'none')).toBe('1-3');

      // Non-numeric preserved
      expect(formatBookNumber('Prequel', 'auto', 10)).toBe('Prequel');
      expect(formatBookNumber(null, 'auto', 10)).toBe('');
    });
  });

  describe('renderBookFolderPath & conditional [...] blocks', () => {
    it('renders default series, decimal, unnumbered series, and standalone folder paths', () => {
      const cfg = DEFAULT_LIBRARY_ORGANIZATION_CONFIG;

      const book1 = renderBookFolderPath(cfg, {
        title: 'The Final Empire',
        author: 'Brandon Sanderson',
        series: 'Mistborn',
        seriesIndex: '1',
        seriesMaxInt: 7,
      });
      expect(book1.relativePath).toBe('Brandon Sanderson/Mistborn/Mistborn 01 - The Final Empire');
      expect(book1.folderName).toBe('Mistborn 01 - The Final Empire');
      expect(book1.warnings).toEqual([]);

      const decimal = renderBookFolderPath(cfg, {
        title: 'The Eleventh Metal',
        author: 'Brandon Sanderson',
        series: 'Mistborn',
        seriesIndex: '1.5',
        seriesMaxInt: 7,
      });
      expect(decimal.relativePath).toBe('Brandon Sanderson/Mistborn/Mistborn 01.5 - The Eleventh Metal');

      // Missing book number falls back leaf folder cleanly to book title (never collides with parent series folder)
      const unnumbered = renderBookFolderPath(cfg, {
        title: 'Secret History',
        author: 'Brandon Sanderson',
        series: 'Mistborn',
        seriesIndex: null,
        seriesMaxInt: 7,
      });
      expect(unnumbered.relativePath).toBe('Brandon Sanderson/Mistborn/Secret History');
      expect(unnumbered.warnings).toEqual([]);

      // Standalone uses standaloneFolderTemplate
      const standalone = renderBookFolderPath(cfg, {
        title: 'Project Hail Mary',
        author: 'Andy Weir',
        series: null,
        seriesIndex: null,
      });
      expect(standalone.relativePath).toBe('Andy Weir/Project Hail Mary');
      expect(standalone.folderName).toBe('Project Hail Mary');
    });

    it('supports escaped literal brackets, nested conditionals, token aliases, and missing author warning', () => {
      const customCfg: LibraryOrganizationConfig = {
        ...DEFAULT_LIBRARY_ORGANIZATION_CONFIG,
        seriesFolderTemplate:
          '{author_sort}/{series name}/[{series name}[ {book number}] - ]{title}[ \\[{asin}\\]]',
      };

      const full = renderBookFolderPath(customCfg, {
        title: 'Dune: Messiah',
        author: 'Frank Herbert',
        series: 'Dune',
        seriesIndex: '2',
        seriesMaxInt: 6,
        asin: 'B002V1OF70',
      });
      expect(full.relativePath).toBe(
        'Herbert, Frank/Dune/Dune 02 - Dune Messiah [B002V1OF70]'
      );

      // Missing book_number & missing ASIN
      const sparse = renderBookFolderPath(customCfg, {
        title: 'Dune Companion',
        author: null,
        series: 'Dune',
        seriesIndex: null,
        asin: null,
      });
      expect(sparse.relativePath).toBe('Author, Unknown/Dune/Dune - Dune Companion');
      expect(sparse.warnings.length).toBe(1);
      expect(sparse.warnings[0]).toContain('Unknown Author');
    });

    it('sanitizes Windows/SMB illegal characters to single spaces, handles leading/trailing dots, and guards reserved names', () => {
      expect(sanitizePathSegment('Reborn: Apocalypse')).toBe('Reborn Apocalypse');
      expect(sanitizePathSegment('Reborn:Apocalypse')).toBe('Reborn Apocalypse');
      expect(sanitizePathSegment('A LitRPG/Wuxia Story')).toBe('A LitRPG Wuxia Story');
      expect(sanitizePathSegment('Title: A "Great" Story?')).toBe('Title A Great Story');
      expect(sanitizePathSegment('A | B * C <D>')).toBe('A B C D');
      expect(sanitizePathSegment('...And Then There Were None...')).toBe(
        'And Then There Were None'
      );
      expect(sanitizePathSegment('CON')).toBe('CON_');
      expect(sanitizePathSegment('aux')).toBe('aux_');

      // Slashes and colons inside title/series/author become single spaces and never create nested directories
      const reborn = renderBookFolderPath(DEFAULT_LIBRARY_ORGANIZATION_CONFIG, {
        title: 'Reborn: Apocalypse, Book 1',
        author: 'L. M. Kerr',
        series: 'Reborn: Apocalypse',
        seriesIndex: '1',
        seriesMaxInt: 4,
      });
      expect(reborn.relativePath).toBe('L. M. Kerr/Reborn Apocalypse/Reborn Apocalypse 01');

      const res = renderBookFolderPath(DEFAULT_LIBRARY_ORGANIZATION_CONFIG, {
        title: '9/11: The Inside Story',
        author: 'AC/DC',
        series: null,
      });
      expect(res.relativePath).toBe('AC DC/9 11 The Inside Story');
    });

    it('formats author sort names including suffixes', () => {
      expect(formatAuthorSort('Brandon Sanderson')).toBe('Sanderson, Brandon');
      expect(formatAuthorSort('J.R.R. Tolkien')).toBe('Tolkien, J.R.R.');
      expect(formatAuthorSort('Walter M. Miller Jr.')).toBe('Miller, Walter M. Jr.');
      expect(formatAuthorSort('Sanderson, Brandon')).toBe('Sanderson, Brandon');
      expect(formatAuthorSort('Plato')).toBe('Plato');
    });
  });

  describe('resolveDistinctTitle & {distinct_title} smart strip', () => {
    it('omits fully redundant series titles across numbers, words, Roman numerals, and punctuation', () => {
      expect(
        resolveDistinctTitle('Path of the Deathless, Book One', 'Path of the Deathless', '1')
      ).toBe('');
      expect(
        resolveDistinctTitle('Path of the Deathless 1', 'Path of the Deathless', '01')
      ).toBe('');
      expect(
        resolveDistinctTitle('Path of the Deathless: Book 1', 'Path of the Deathless', '1')
      ).toBe('');
      expect(
        resolveDistinctTitle('Path of the Deathless (Book 1)', 'Path of the Deathless', '1')
      ).toBe('');
      expect(
        resolveDistinctTitle('Path of the Deathless [Vol. I]', 'Path of the Deathless', '1')
      ).toBe('');
      expect(
        resolveDistinctTitle('Path of the Deathless, Book IV', 'Path of the Deathless', '4')
      ).toBe('');
      expect(
        resolveDistinctTitle('Path of the Deathless, Book Twenty-One', 'Path of the Deathless', '21')
      ).toBe('');
      expect(
        resolveDistinctTitle('Book 1: Path of the Deathless', 'Path of the Deathless', '1')
      ).toBe('');
      expect(
        resolveDistinctTitle('Book One of Path of the Deathless', 'Path of the Deathless', '1')
      ).toBe('');
      expect(resolveDistinctTitle('Dune', 'Dune', '1')).toBe('');
      expect(resolveDistinctTitle('Reborn Apocalypse, Book 1', 'Reborn: Apocalypse', '1')).toBe('');
      expect(resolveDistinctTitle('Cradle 1-3', 'Cradle', '1-3')).toBe('');
      expect(resolveDistinctTitle('Mistborn 1.5', 'Mistborn', '1.5')).toBe('');
    });

    it('smart-strips redundant leading prefixes, trailing suffixes, and parentheticals while keeping unique titles', () => {
      expect(
        resolveDistinctTitle('The Way of Kings', 'The Stormlight Archive', '1')
      ).toBe('The Way of Kings');
      expect(
        resolveDistinctTitle(
          'Path of the Deathless 2: The Ashen Crown',
          'Path of the Deathless',
          '2'
        )
      ).toBe('The Ashen Crown');
      expect(
        resolveDistinctTitle(
          'Path of the Deathless - Book 2 - The Ashen Crown',
          'Path of the Deathless',
          '2'
        )
      ).toBe('The Ashen Crown');
      expect(
        resolveDistinctTitle(
          'Path of the Deathless, Book 2, The Ashen Crown',
          'Path of the Deathless',
          '2'
        )
      ).toBe('The Ashen Crown');
      expect(
        resolveDistinctTitle('Mistborn: The Final Empire', 'Mistborn', '1')
      ).toBe('The Final Empire');
      expect(
        resolveDistinctTitle('Leviathan Wakes (The Expanse, Book 1)', 'The Expanse', '1')
      ).toBe('Leviathan Wakes');
      expect(
        resolveDistinctTitle('Unsouled [Cradle #1]', 'Cradle', '1')
      ).toBe('Unsouled');
      expect(
        resolveDistinctTitle(
          'The Ashen Crown - Path of the Deathless, Book 2',
          'Path of the Deathless',
          '2'
        )
      ).toBe('The Ashen Crown');
      expect(
        resolveDistinctTitle('Book 1: The Way of Kings', 'The Stormlight Archive', '1')
      ).toBe('The Way of Kings');
    });

    it('strips generic genre and format taglines while preserving real "A ..." titles', () => {
      expect(
        resolveDistinctTitle(
          'Path of the Deathless Book 4: A LitRPG Progression Epic',
          'Path of the Deathless',
          '4'
        )
      ).toBe('');
      expect(
        resolveDistinctTitle(
          'Defiance of the Fall 4: A LitRPG Adventure',
          'Defiance of the Fall',
          '4'
        )
      ).toBe('');
      expect(
        resolveDistinctTitle(
          'Dungeon Born 1: A Post-Apocalyptic Dungeon Core Novel',
          'Dungeon Born',
          '1'
        )
      ).toBe('');
      expect(
        resolveDistinctTitle(
          'The Ashen Crown: A LitRPG Progression Epic',
          'Path of the Deathless',
          '4'
        )
      ).toBe('The Ashen Crown');
      expect(resolveDistinctTitle('Unsouled (Unabridged)', 'Cradle', '1')).toBe('Unsouled');
      expect(
        resolveDistinctTitle('Leviathan Wakes (A Sci-Fi Novel)', 'The Expanse', '1')
      ).toBe('Leviathan Wakes');

      // Real titles starting with "A"/"An" are never falsely stripped
      expect(
        resolveDistinctTitle('A Game of Thrones', 'A Song of Ice and Fire', '1')
      ).toBe('A Game of Thrones');
      expect(
        resolveDistinctTitle('A Storm of Swords', 'A Song of Ice and Fire', '3')
      ).toBe('A Storm of Swords');
      expect(resolveDistinctTitle('A Wizard of Earthsea', 'Earthsea Cycle', '1')).toBe(
        'A Wizard of Earthsea'
      );
      expect(resolveDistinctTitle('A Darker Shade of Magic', 'Shades of Magic', '1')).toBe(
        'A Darker Shade of Magic'
      );
      expect(resolveDistinctTitle('A Memory of Light', 'The Wheel of Time', '14')).toBe(
        'A Memory of Light'
      );

      // End-to-end folder path check for the user's exact example
      expect(
        renderBookFolderPath(DEFAULT_LIBRARY_ORGANIZATION_CONFIG, {
          title: 'Path of the Deathless Book 4: A LitRPG Progression Epic',
          author: 'OstensibleMammal',
          series: 'Path of the Deathless',
          seriesIndex: '4',
          seriesMaxInt: 5,
        }).relativePath
      ).toBe('OstensibleMammal/Path of the Deathless/Path of the Deathless 04');
    });

    it('supports custom ignored phrases (with * wildcards), extra genre keywords, merging, and validation', () => {
      const globalFilters = normalizeDistinctTitleFilters({
        ignoredPhrases: ['Dramatized Adaptation', 'A * LitRPG', '  dramatized adaptation  '],
        extraGenreKeywords: ['Deckbuilding', 'regressor', 'deckbuilding'],
      });
      expect(globalFilters.ignoredPhrases).toEqual(['Dramatized Adaptation', 'A * LitRPG']);
      expect(globalFilters.extraGenreKeywords).toEqual(['deckbuilding', 'regressor']);

      const merged = mergeDistinctTitleFilters(globalFilters, {
        ignoredPhrases: ['* Edition'],
        extraGenreKeywords: ['tower'],
      });
      expect(merged.ignoredPhrases).toEqual(['Dramatized Adaptation', 'A * LitRPG', '* Edition']);
      expect(merged.extraGenreKeywords).toEqual(['deckbuilding', 'regressor', 'tower']);

      // Exact ignored phrase in parenthetical or suffix
      expect(
        resolveDistinctTitle('Unsouled (Dramatized Adaptation)', 'Cradle', '1', merged)
      ).toBe('Unsouled');
      expect(
        resolveDistinctTitle(
          'Path of the Deathless Book 4: Dramatized Adaptation',
          'Path of the Deathless',
          '4',
          merged
        )
      ).toBe('');

      // Wildcard phrase
      expect(
        resolveDistinctTitle(
          'Path of the Deathless Book 4: A Card-Based LitRPG',
          'Path of the Deathless',
          '4',
          merged
        )
      ).toBe('');
      expect(
        resolveDistinctTitle('The Way of Kings (GraphicAudio Edition)', 'The Stormlight Archive', '1', merged)
      ).toBe('The Way of Kings');

      // Extra genre keyword works inside A/An ... taglines
      expect(
        resolveDistinctTitle(
          'Path of the Deathless Book 4: A Deckbuilding Fantasy',
          'Path of the Deathless',
          '4',
          merged
        )
      ).toBe('');
      expect(
        resolveDistinctTitle(
          'Path of the Deathless Book 4: A Regressor Tower Adventure',
          'Path of the Deathless',
          '4',
          merged
        )
      ).toBe('');

      // Real titles remain safe
      expect(
        resolveDistinctTitle('A Game of Thrones', 'A Song of Ice and Fire', '1', merged)
      ).toBe('A Game of Thrones');

      // Validation rejects multi-word genre keywords
      expect(validateDistinctTitleFilters({ extraGenreKeywords: ['two words'] })).toContain(
        'single word'
      );
      expect(validateDistinctTitleFilters(merged)).toBeNull();
    });

    it('treats trailing Series/Trilogy words as optional when matching series names and tolerates path-sanitized punctuation in ignored phrases', () => {
      // Series named "System Universe Series" matches "(System Universe Book 9)" and then strips ": A LitRPG Adventure"
      expect(
        resolveDistinctTitle(
          'System Origin: A LitRPG Adventure (System Universe Book 9)',
          'System Universe Series',
          '9'
        )
      ).toBe('System Origin');

      // Trailing "Trilogy" also optional when core words remain
      expect(
        resolveDistinctTitle('The Final Empire (Mistborn, Book 1)', 'Mistborn Trilogy', '1')
      ).toBe('The Final Empire');

      // Does not strip "Series" when it is the only core word
      expect(resolveDistinctTitle('The Series Book 1: Opening', 'The Series', '1')).toBe('Opening');

      // Ignored phrase copied from sanitized path (without colon or question mark) still matches
      expect(
        resolveDistinctTitle(
          'Book 3: Special: Bonus Story?',
          'My Saga',
          '3',
          { ignoredPhrases: ['Special Bonus Story'] }
        )
      ).toBe('');
      expect(
        resolveDistinctTitle(
          'Hero Rising: Part One (Bonus: Director Cut)',
          'My Saga',
          '2',
          { ignoredPhrases: ['Bonus Director Cut'] }
        )
      ).toBe('Hero Rising: Part One');
    });

    it('preserves non-delimited titles, mismatched book numbers, unnumbered titles, and standalone books', () => {
      expect(
        resolveDistinctTitle("Harry Potter and the Sorcerer's Stone", 'Harry Potter', '1')
      ).toBe("Harry Potter and the Sorcerer's Stone");
      // Mismatched book number is not stripped
      expect(
        resolveDistinctTitle('Path of the Deathless, Book 2', 'Path of the Deathless', '1')
      ).toBe('Path of the Deathless, Book 2');
      // Missing book number preserves Book One so it isn't lost
      expect(
        resolveDistinctTitle('Path of the Deathless, Book One', 'Path of the Deathless', null)
      ).toBe('Path of the Deathless, Book One');
      // Standalone book returns title unchanged
      expect(resolveDistinctTitle('Project Hail Mary', null, null)).toBe('Project Hail Mary');
    });

    it('renders clean folder paths with {author}/{series}/[{series} {book_number}][ - {distinct_title}]', () => {
      const smartCfg: LibraryOrganizationConfig = {
        ...DEFAULT_LIBRARY_ORGANIZATION_CONFIG,
        seriesFolderTemplate: '{author}/{series}/[{series} {book_number}][ - {distinct_title}]',
      };

      expect(
        renderBookFolderPath(smartCfg, {
          title: 'Path of the Deathless, Book One',
          author: 'OstensibleMammal',
          series: 'Path of the Deathless',
          seriesIndex: '1',
          seriesMaxInt: 5,
        }).relativePath
      ).toBe('OstensibleMammal/Path of the Deathless/Path of the Deathless 01');

      expect(
        renderBookFolderPath(smartCfg, {
          title: 'Path of the Deathless 2: The Ashen Crown',
          author: 'OstensibleMammal',
          series: 'Path of the Deathless',
          seriesIndex: '2',
          seriesMaxInt: 5,
        }).relativePath
      ).toBe('OstensibleMammal/Path of the Deathless/Path of the Deathless 02 - The Ashen Crown');

      expect(
        renderBookFolderPath(smartCfg, {
          title: 'Leviathan Wakes (The Expanse, Book 1)',
          author: 'James S. A. Corey',
          series: 'The Expanse',
          seriesIndex: '1',
          seriesMaxInt: 9,
        }).relativePath
      ).toBe('James S. A. Corey/The Expanse/The Expanse 01 - Leviathan Wakes');

      expect(
        renderBookFolderPath(smartCfg, {
          title: "Harry Potter and the Sorcerer's Stone",
          author: 'J.K. Rowling',
          series: 'Harry Potter',
          seriesIndex: '1',
          seriesMaxInt: 7,
        }).relativePath
      ).toBe("J.K. Rowling/Harry Potter/Harry Potter 01 - Harry Potter and the Sorcerer's Stone");

      // Unnumbered book collapses leading [{series} {book_number}] and strips leading " - " cleanly
      expect(
        renderBookFolderPath(smartCfg, {
          title: 'Secret History',
          author: 'Brandon Sanderson',
          series: 'Mistborn',
          seriesIndex: null,
          seriesMaxInt: 7,
        }).relativePath
      ).toBe('Brandon Sanderson/Mistborn/Secret History');

      // Token aliases work too
      const aliasCfg: LibraryOrganizationConfig = {
        ...DEFAULT_LIBRARY_ORGANIZATION_CONFIG,
        seriesFolderTemplate: '{author}/{series}/[{series} {book_number}][ - {short_title}]',
      };
      expect(validateLibraryOrganizationConfig(aliasCfg)).toBeNull();
      expect(
        renderBookFolderPath(aliasCfg, {
          title: 'Path of the Deathless, Book One',
          author: 'OstensibleMammal',
          series: 'Path of the Deathless',
          seriesIndex: '1',
        }).relativePath
      ).toBe('OstensibleMammal/Path of the Deathless/Path of the Deathless 01');
    });
  });

  describe('renderTrackFilename ({parent_folder} defaults & multi-file safety)', () => {
    it('names single-file and multi-file audio after parent folder by default (and supports {folder_name} alias)', () => {
      const cfg = DEFAULT_LIBRARY_ORGANIZATION_CONFIG;
      const ctx = {
        title: 'The Final Empire',
        author: 'Brandon Sanderson',
        series: 'Mistborn',
        seriesIndex: '1',
        seriesMaxInt: 7,
      };
      const folder = renderBookFolderPath(cfg, ctx);

      const single = renderTrackFilename(cfg, ctx, {
        trackIndex: 0,
        totalTracks: 1,
        originalFilename: 'raw_dump_001.m4b',
        folderName: folder.folderName,
      });
      expect(single.filename).toBe('Mistborn 01 - The Final Empire.m4b');

      const singleAlias = renderTrackFilename(
        { ...cfg, singleFileTemplate: '{folder_name}' },
        ctx,
        {
          trackIndex: 0,
          totalTracks: 1,
          originalFilename: 'raw_dump_001.m4b',
          folderName: folder.folderName,
        }
      );
      expect(singleAlias.filename).toBe('Mistborn 01 - The Final Empire.m4b');

      const multi1 = renderTrackFilename(cfg, ctx, {
        trackIndex: 0,
        totalTracks: 12,
        originalFilename: 'track1.mp3',
        folderName: folder.folderName,
      });
      const multi12 = renderTrackFilename(cfg, ctx, {
        trackIndex: 11,
        totalTracks: 12,
        originalFilename: 'track12.mp3',
        folderName: folder.folderName,
      });
      expect(multi1.filename).toBe('Mistborn 01 - The Final Empire - Part 01.mp3');
      expect(multi12.filename).toBe('Mistborn 01 - The Final Empire - Part 12.mp3');

      // 100+ tracks auto-pad track_number to 3 digits
      const multi105 = renderTrackFilename(cfg, ctx, {
        trackIndex: 4,
        totalTracks: 105,
        originalFilename: '5.mp3',
        folderName: folder.folderName,
      });
      expect(multi105.filename).toBe('Mistborn 01 - The Final Empire - Part 005.mp3');
    });

    it('preserves trailing track_number suffix when truncating very long multi-file names', () => {
      const cfg = DEFAULT_LIBRARY_ORGANIZATION_CONFIG;
      const longTitle = `2001 ${'Very Long Audiobook Title Segment '.repeat(8).trim()}`;
      const ctx = { title: longTitle, author: 'Author', series: null };
      const folder = renderBookFolderPath(cfg, ctx);

      const t1 = renderTrackFilename(cfg, ctx, {
        trackIndex: 0,
        totalTracks: 15,
        originalFilename: 'a.mp3',
        folderName: folder.folderName,
      });
      const t2 = renderTrackFilename(cfg, ctx, {
        trackIndex: 1,
        totalTracks: 15,
        originalFilename: 'b.mp3',
        folderName: folder.folderName,
      });
      expect(t1.filename.length).toBeLessThanOrEqual(180);
      expect(t2.filename.length).toBeLessThanOrEqual(180);
      expect(t1.filename).toEndWith('Part 01.mp3');
      expect(t2.filename).toEndWith('Part 02.mp3');
      expect(t1.filename).not.toBe(t2.filename);
    });
  });

  describe('template & config validation', () => {
    it('accepts default config and rejects invalid templates cleanly', () => {
      expect(validateLibraryOrganizationConfig(DEFAULT_LIBRARY_ORGANIZATION_CONFIG)).toBeNull();
      expect(validateTemplateString('', 'folder')).not.toBeNull();
      expect(validateTemplateString('/{author}/{title}', 'folder')).not.toBeNull();
      expect(validateTemplateString('{author}/../{title}', 'folder')).not.toBeNull();
      expect(validateTemplateString('{author}\\{title}', 'folder')).not.toBeNull();
      expect(validateTemplateString('{author}/{unknown_field}', 'folder')).not.toBeNull();
      expect(validateTemplateString('{author}/{parent_folder}', 'folder')).toContain('audio file');
      expect(validateTemplateString('{author}/{folder_name}', 'folder')).toContain('audio file');
      expect(validateTemplateString('{author}/{track_number}', 'folder')).toContain('multi-file');
      expect(validateTemplateString('{parent_folder}/{title}', 'single_file')).toContain('/');
      expect(validateTemplateString('{parent_folder}', 'multi_file')).toContain('{track_number}');
      expect(validateTemplateString('[{series} {book_number', 'folder')).not.toBeNull();
      expect(validateTemplateString('{series}]', 'folder')).not.toBeNull();
    });

    it('falls back safely to defaults when parsing malformed JSON', () => {
      expect(parseLibraryOrganizationConfig(null)).toEqual(DEFAULT_LIBRARY_ORGANIZATION_CONFIG);
      expect(parseLibraryOrganizationConfig('not-json')).toEqual(
        DEFAULT_LIBRARY_ORGANIZATION_CONFIG
      );
      expect(
        parseLibraryOrganizationConfig(JSON.stringify({ seriesFolderTemplate: '{bad_token}' }))
      ).toEqual(DEFAULT_LIBRARY_ORGANIZATION_CONFIG);
    });
  });

  describe('manual folder path & track filename validation', () => {
    it('normalizes valid manual folder paths and rejects unsafe or scanner-incompatible paths', () => {
      expect(
        validateAndNormalizeManualFolderPath('Guiltythree/Shadow Slave/Shadow Slave 01 (Audible)')
      ).toEqual({
        normalizedPath: 'Guiltythree/Shadow Slave/Shadow Slave 01 (Audible)',
        folderName: 'Shadow Slave 01 (Audible)',
        error: null,
      });

      // Normalizes Windows backslashes and strips trailing slash
      expect(
        validateAndNormalizeManualFolderPath('  Author\\Series\\Book 01/  ')
      ).toEqual({
        normalizedPath: 'Author/Series/Book 01',
        folderName: 'Book 01',
        error: null,
      });

      // Top-level "Part 1" folder without parent is allowed (only nested disc subfolders merge)
      expect(validateAndNormalizeManualFolderPath('Part 1')).toEqual({
        normalizedPath: 'Part 1',
        folderName: 'Part 1',
        error: null,
      });

      // Rejects traversal, absolute, illegal chars, dotfiles, @eaDir, reserved names, audio ext, nested disc folder
      expect(validateAndNormalizeManualFolderPath('').error).not.toBeNull();
      expect(validateAndNormalizeManualFolderPath('/abs/path').error).toContain('relative');
      expect(validateAndNormalizeManualFolderPath('Author/../Escape').error).toContain('..');
      expect(validateAndNormalizeManualFolderPath('Author//Book').error).toContain('//');
      expect(validateAndNormalizeManualFolderPath('Author/.hidden/Book').error).toContain('"."');
      expect(validateAndNormalizeManualFolderPath('Author/Book.').error).toContain('"."');
      expect(validateAndNormalizeManualFolderPath('Author/@eaDir/Book').error).toContain('@eaDir');
      expect(validateAndNormalizeManualFolderPath('Author/Book: Vol 1').error).toContain('illegal');
      expect(validateAndNormalizeManualFolderPath('Author/CON/Book').error).toContain('reserved');
      expect(validateAndNormalizeManualFolderPath('Author/Book.m4b').error).toContain('extension');
      expect(validateAndNormalizeManualFolderPath('Author/Series/CD1').error).toContain('disc');
      expect(validateAndNormalizeManualFolderPath('Author/Series/Part 2').error).toContain('disc');
    });

    it('validates manual track filenames and enforces original file extension', () => {
      expect(
        validateAndNormalizeManualTrackFilename('Shadow Slave 01 (Audible).m4b', 'raw.m4b')
      ).toEqual({
        filename: 'Shadow Slave 01 (Audible).m4b',
        error: null,
      });

      // Case-insensitive extension match normalizes to original extension casing
      expect(validateAndNormalizeManualTrackFilename('Book 01.M4B', 'orig.m4b')).toEqual({
        filename: 'Book 01.m4b',
        error: null,
      });

      expect(validateAndNormalizeManualTrackFilename('', 'orig.m4b').error).not.toBeNull();
      expect(validateAndNormalizeManualTrackFilename('sub/file.m4b', 'orig.m4b').error).toContain(
        'path separators'
      );
      expect(validateAndNormalizeManualTrackFilename('file.mp3', 'orig.m4b').error).toContain(
        '.m4b'
      );
      expect(validateAndNormalizeManualTrackFilename('.m4b', 'orig.m4b').error).not.toBeNull();
      expect(validateAndNormalizeManualTrackFilename('book..m4b', 'orig.m4b').error).toContain(
        'end with "."'
      );
      expect(validateAndNormalizeManualTrackFilename('book:1.m4b', 'orig.m4b').error).toContain(
        'illegal'
      );
      expect(validateAndNormalizeManualTrackFilename('NUL.m4b', 'orig.m4b').error).toContain(
        'reserved'
      );
    });
  });
});
