import { describe, expect, it } from 'bun:test';
import {
  AUDIBLE_REGION_TLD,
  buildAmazonBookUrl,
  buildAmazonSeriesUrl,
  buildAudibleAsinUrl,
  buildAudibleBookUrl,
  buildAudibleSeriesUrl,
  buildBookExternalLinks,
  buildBookMatchedProviderLink,
  buildBookSearchQuery,
  buildCustomSearchUrl,
  buildCustomSeriesSearchQuery,
  buildGoodreadsBookUrl,
  buildGoodreadsSeriesUrl,
  buildHardcoverBookUrl,
  buildHardcoverSeriesUrl,
  buildMatchProviderLink,
  buildMissingBookExternalLinks,
  buildSeriesExternalLinks,
  buildSeriesSearchQuery,
  buildStoryGraphBookUrl,
  buildStoryGraphSeriesUrl,
  cleanBookSearchTitle,
  cleanSeriesSearchName,
  cleanShortBookTitle,
  extractAuthorFirstName,
  extractAuthorLastName,
  getDefaultSearchLinksLayout,
  getPrimaryAuthor,
  isDefaultSearchLinksLayout,
  isValidAudibleRegion,
  isValidCustomSearchUrlTemplate,
  normalizeAsin,
  normalizeCustomSearchLinks,
  normalizeSearchLinksLayout,
  resolveSearchLinksLayout,
  syncCustomLinksOrderWithLayout,
} from '../src/lib/external-links';

describe('external-links', () => {
  it('validates and normalizes ASIN values', () => {
    expect(normalizeAsin('b08g9prs1k')).toBe('B08G9PRS1K');
    expect(normalizeAsin('  B08G9PRS1K  ')).toBe('B08G9PRS1K');
    expect(normalizeAsin('12345')).toBeNull();
    expect(normalizeAsin('B08G9PRS1K!')).toBeNull();
    expect(normalizeAsin(null)).toBeNull();
    expect(normalizeAsin('')).toBeNull();
  });

  it('cleans (Unabridged) and (Abridged) suffixes from titles', () => {
    expect(cleanBookSearchTitle('Project Hail Mary (Unabridged)')).toBe('Project Hail Mary');
    expect(cleanBookSearchTitle('Dune (Abridged)  ')).toBe('Dune');
    expect(cleanBookSearchTitle('  The  Way of Kings ')).toBe('The Way of Kings');
    expect(cleanBookSearchTitle('(Unabridged)')).toBe('(Unabridged)');
  });

  it('prefers the first normalized author and falls back to the first comma-separated author', () => {
    expect(
      getPrimaryAuthor({
        author: 'Peter Straub, Stephen King',
        authors: [{ name: 'Stephen King' }, { name: 'Peter Straub' }],
      })
    ).toBe('Stephen King');

    expect(
      getPrimaryAuthor({
        author: 'Terry Pratchett, Neil Gaiman',
      })
    ).toBe('Terry Pratchett');

    expect(getPrimaryAuthor({ author: null })).toBeNull();
  });

  it('builds a direct Audible URL and search URLs for Goodreads, StoryGraph, Hardcover, and Amazon when ASIN is present', () => {
    const book = {
      title: 'Project Hail Mary (Unabridged)',
      authors: [{ name: 'Andy Weir' }],
      asin: 'b08g9prs1k',
    };

    expect(buildAudibleAsinUrl('b08g9prs1k', 'us')).toBe('https://www.audible.com/pd/B08G9PRS1K');
    expect(buildAudibleAsinUrl('b08g9prs1k', 'uk')).toBe('https://www.audible.co.uk/pd/B08G9PRS1K');
    expect(buildAudibleAsinUrl('invalid', 'us')).toBeNull();

    const links = buildBookExternalLinks(book, 'uk');
    expect(links.map((l) => l.id)).toEqual([
      'audible',
      'goodreads',
      'storygraph',
      'hardcover',
      'amazon',
    ]);

    expect(links[0]).toEqual({
      id: 'audible',
      siteId: 'audible',
      label: 'Audible',
      href: 'https://www.audible.co.uk/pd/B08G9PRS1K',
      description: 'Direct page · B08G9PRS1K',
      kind: 'direct',
    });
    expect(links[1]).toEqual({
      id: 'goodreads',
      siteId: 'goodreads',
      label: 'Goodreads',
      href: 'https://www.goodreads.com/search?q=Project%20Hail%20Mary%20Andy%20Weir',
      description: 'Search by title & author',
      kind: 'search',
    });
    expect(links[2]).toEqual({
      id: 'storygraph',
      siteId: 'storygraph',
      label: 'The StoryGraph',
      href: 'https://app.thestorygraph.com/browse?search_term=Project%20Hail%20Mary%20Andy%20Weir',
      description: 'Search by title & author',
      kind: 'search',
    });
    expect(links[3]).toEqual({
      id: 'hardcover',
      siteId: 'hardcover',
      label: 'Hardcover',
      href: 'https://hardcover.app/search?q=Project%20Hail%20Mary%20Andy%20Weir',
      description: 'Search by title & author',
      kind: 'search',
    });
    expect(links[4]).toEqual({
      id: 'amazon',
      siteId: 'amazon',
      label: 'Amazon',
      href: 'https://www.amazon.co.uk/s?k=Project%20Hail%20Mary%20Andy%20Weir',
      description: 'Search amazon.co.uk',
      kind: 'search',
    });
  });

  it('falls back to regional search URLs when ASIN is missing or malformed', () => {
    const book = {
      title: 'Cradle: Unsouled & Soulsmith',
      author: 'Will Wight',
      asin: 'not-an-asin',
    };

    expect(buildBookSearchQuery(book)).toBe('Cradle: Unsouled & Soulsmith Will Wight');
    expect(buildAudibleBookUrl(book, 'ca')).toEqual({
      href: 'https://www.audible.ca/search?keywords=Cradle%3A%20Unsouled%20%26%20Soulsmith%20Will%20Wight',
      kind: 'search',
      asin: null,
      tld: 'ca',
    });
    expect(buildAmazonBookUrl(book, 'jp')).toEqual({
      href: 'https://www.amazon.co.jp/s?k=Cradle%3A%20Unsouled%20%26%20Soulsmith%20Will%20Wight',
      tld: 'co.jp',
    });
    expect(buildGoodreadsBookUrl(book)).toBe(
      'https://www.goodreads.com/search?q=Cradle%3A%20Unsouled%20%26%20Soulsmith%20Will%20Wight'
    );
    expect(buildStoryGraphBookUrl(book)).toBe(
      'https://app.thestorygraph.com/browse?search_term=Cradle%3A%20Unsouled%20%26%20Soulsmith%20Will%20Wight'
    );
    expect(buildHardcoverBookUrl(book)).toBe(
      'https://hardcover.app/search?q=Cradle%3A%20Unsouled%20%26%20Soulsmith%20Will%20Wight'
    );
  });

  it('validates supported storefront regions', () => {
    for (const region of Object.keys(AUDIBLE_REGION_TLD)) {
      expect(isValidAudibleRegion(region)).toBe(true);
    }
    expect(isValidAudibleRegion('zz')).toBe(false);
    expect(isValidAudibleRegion(null)).toBe(false);
    expect(isValidAudibleRegion(undefined)).toBe(false);
  });

  it('builds series search queries and cleans extra whitespace', () => {
    expect(cleanSeriesSearchName('  The  Stormlight Archive  ')).toBe('The Stormlight Archive');
    expect(
      buildSeriesSearchQuery({
        name: '  The  Stormlight Archive  ',
        authors: [{ name: 'Brandon Sanderson' }],
      })
    ).toBe('The Stormlight Archive Brandon Sanderson');
    expect(
      buildSeriesSearchQuery({
        name: 'Dungeon Crawler Carl',
        author: 'Matt Dinniman, Jeff Hays',
      })
    ).toBe('Dungeon Crawler Carl Matt Dinniman');
    expect(buildSeriesSearchQuery({ name: 'Anthology Series' })).toBe('Anthology');
  });

  it('builds regional series external links for Audible, Goodreads, StoryGraph, Hardcover, and Amazon by default', () => {
    const series = {
      name: 'The Stormlight Archive',
      authors: [{ name: 'Brandon Sanderson' }],
    };

    const links = buildSeriesExternalLinks(series, 'uk');
    expect(links.map((l) => l.id)).toEqual([
      'audible',
      'goodreads',
      'storygraph',
      'hardcover',
      'amazon',
    ]);
    expect(links[0]).toEqual({
      id: 'audible',
      siteId: 'audible',
      label: 'Audible',
      href: 'https://www.audible.co.uk/search?keywords=The%20Stormlight%20Archive%20Brandon%20Sanderson',
      description: 'Search audible.co.uk',
      kind: 'search',
    });
    expect(links[1]).toEqual({
      id: 'goodreads',
      siteId: 'goodreads',
      label: 'Goodreads',
      href: 'https://www.goodreads.com/search?q=The%20Stormlight%20Archive%20Brandon%20Sanderson',
      description: 'Search by series & author',
      kind: 'search',
    });
    expect(links[2]).toEqual({
      id: 'storygraph',
      siteId: 'storygraph',
      label: 'The StoryGraph',
      href: 'https://app.thestorygraph.com/browse?search_term=The%20Stormlight%20Archive%20Brandon%20Sanderson',
      description: 'Search by series & author',
      kind: 'search',
    });
    expect(links[3]).toEqual({
      id: 'hardcover',
      siteId: 'hardcover',
      label: 'Hardcover',
      href: 'https://hardcover.app/search?q=The%20Stormlight%20Archive%20Brandon%20Sanderson',
      description: 'Search by series & author',
      kind: 'search',
    });
    expect(links[4]).toEqual({
      id: 'amazon',
      siteId: 'amazon',
      label: 'Amazon',
      href: 'https://www.amazon.co.uk/s?k=The%20Stormlight%20Archive%20Brandon%20Sanderson',
      description: 'Search amazon.co.uk',
      kind: 'search',
    });
  });

  it('handles series without an author and encodes special characters', () => {
    const series = { name: 'Cradle: Unsouled & Soulsmith' };

    expect(buildAudibleSeriesUrl(series, 'ca')).toEqual({
      href: 'https://www.audible.ca/search?keywords=Cradle%3A%20Unsouled%20%26%20Soulsmith',
      tld: 'ca',
    });
    expect(buildAmazonSeriesUrl(series, 'jp')).toEqual({
      href: 'https://www.amazon.co.jp/s?k=Cradle%3A%20Unsouled%20%26%20Soulsmith',
      tld: 'co.jp',
    });
    expect(buildGoodreadsSeriesUrl(series)).toBe(
      'https://www.goodreads.com/search?q=Cradle%3A%20Unsouled%20%26%20Soulsmith'
    );
    expect(buildStoryGraphSeriesUrl(series)).toBe(
      'https://app.thestorygraph.com/browse?search_term=Cradle%3A%20Unsouled%20%26%20Soulsmith'
    );
    expect(buildHardcoverSeriesUrl(series)).toBe(
      'https://hardcover.app/search?q=Cradle%3A%20Unsouled%20%26%20Soulsmith'
    );

    const links = buildSeriesExternalLinks(series, 'us');
    expect(links[1]?.description).toBe('Search by series name');
    expect(links[2]?.description).toBe('Search by series name');
    expect(links[3]?.description).toBe('Search by series name');
  });

  it('normalizes custom search links and rejects invalid URLs or missing placeholders', () => {
    expect(normalizeCustomSearchLinks(null)).toEqual([]);
    expect(normalizeCustomSearchLinks('invalid json')).toEqual([]);
    expect(
      normalizeCustomSearchLinks([
        {
          id: 'ok',
          label: '  My Catalog  ',
          urlTemplate: 'https://catalog.example.org/?q={author}{title}',
        },
        { id: 'bad-proto', label: 'XSS', urlTemplate: 'javascript:alert({title})' },
        { id: 'no-placeholder', label: 'Static', urlTemplate: 'https://example.org/search' },
        {
          id: 'removed-query',
          label: 'Legacy Query',
          urlTemplate: 'https://example.org/?q={query}',
        },
        { id: 'empty-label', label: '   ', urlTemplate: 'https://example.org/?q={title}' },
        { id: 'ok', label: 'Duplicate ID', urlTemplate: 'https://dup.example.org/?q={title}' },
      ])
    ).toEqual([
      {
        id: 'ok',
        label: 'My Catalog',
        urlTemplate: 'https://catalog.example.org/?q={author}{title}',
      },
    ]);
  });

  it('cleans parenthetical tags and colon subtitles for concise book titles', () => {
    expect(cleanShortBookTitle('Defender (A Scifi Alien Romance)')).toBe('Defender');
    expect(cleanShortBookTitle('Centurion (A Scifi Alien Romance)')).toBe('Centurion');
    expect(cleanShortBookTitle('Guard: A Scifi Alien Romance')).toBe('Guard');
    expect(cleanShortBookTitle('Weapons Master [Unabridged]: Book 6')).toBe('Weapons Master');
    expect(cleanShortBookTitle('Paladin')).toBe('Paladin');
    expect(cleanShortBookTitle('(Only Parenthetical)')).toBe('(Only Parenthetical)');
  });

  it('extracts the first and last name of the first author', () => {
    expect(extractAuthorFirstName('Brandon Sanderson')).toBe('Brandon');
    expect(extractAuthorFirstName('J. R. R. Tolkien')).toBe('J.');
    expect(extractAuthorFirstName('Robert Jordan, Brandon Sanderson')).toBe('Robert');
    expect(extractAuthorFirstName('Plato')).toBe('Plato');
    expect(extractAuthorFirstName('   ')).toBeNull();
    expect(extractAuthorFirstName(null)).toBeNull();
    expect(extractAuthorFirstName(undefined)).toBeNull();

    expect(extractAuthorLastName('Brandon Sanderson')).toBe('Sanderson');
    expect(extractAuthorLastName('J. R. R. Tolkien')).toBe('Tolkien');
    expect(extractAuthorLastName('Robert Jordan, Brandon Sanderson')).toBe('Jordan');
    expect(extractAuthorLastName('John Smith Jr.')).toBe('Smith');
    expect(extractAuthorLastName('William Gates III')).toBe('Gates');
    expect(extractAuthorLastName('Plato')).toBe('Plato');
    expect(extractAuthorLastName('   ')).toBeNull();
    expect(extractAuthorLastName(null)).toBeNull();
    expect(extractAuthorLastName(undefined)).toBeNull();
  });

  it('validates custom search URL templates with any supported placeholder', () => {
    expect(
      isValidCustomSearchUrlTemplate(
        'https://catalog.example.org/?q={title}&first={author_first}&last={author_last}'
      )
    ).toBe(true);
    expect(
      isValidCustomSearchUrlTemplate(
        'https://catalog.example.org/{author_last}/{author_first}?q={title}'
      )
    ).toBe(true);
    expect(isValidCustomSearchUrlTemplate('https://search.example.org/?s={author}{title}')).toBe(
      true
    );
    expect(isValidCustomSearchUrlTemplate('https://search.example.org/?s={author}')).toBe(true);
    expect(isValidCustomSearchUrlTemplate('https://catalog.example.org/?title={title}')).toBe(true);
    expect(
      isValidCustomSearchUrlTemplate('https://catalog.example.org/?series={series}&n={sequence}')
    ).toBe(true);
    expect(
      isValidCustomSearchUrlTemplate('https://catalog.example.org/?author={author_last}')
    ).toBe(true);
    expect(isValidCustomSearchUrlTemplate('https://catalog.example.org/?s={query}')).toBe(false);
    expect(isValidCustomSearchUrlTemplate('https://catalog.example.org/?s=static')).toBe(false);
    expect(isValidCustomSearchUrlTemplate('https://catalog.example.org/?s={unknown}')).toBe(false);
    expect(isValidCustomSearchUrlTemplate('javascript:alert({author})')).toBe(false);
  });

  it('builds custom search queries and URLs for books and series', () => {
    const series = {
      name: 'Mistborn',
      authors: [{ name: 'Brandon Sanderson' }, { name: 'Second Author' }],
    };

    expect(buildCustomSeriesSearchQuery(series)).toBe('mistborn sanderson');
    expect(buildCustomSeriesSearchQuery(series, 3)).toBe('mistborn 3 sanderson');
    expect(buildCustomSeriesSearchQuery({ name: '  The   Expanse  ' }, 5)).toBe('the expanse 5');

    expect(
      buildCustomSearchUrl('https://search.example.org/?s={author}{title}', {
        title: 'The Way Of Kings',
        author: 'Brandon Sanderson',
      })
    ).toBe('https://search.example.org/?s=brandon+sanderson+the+way+of+kings');

    expect(
      buildCustomSearchUrl('https://search.example.org/?s={author}{series}{title}', {
        title: 'The Way Of Kings',
        author: 'Brandon Sanderson',
      })
    ).toBe('https://search.example.org/?s=brandon+sanderson+the+way+of+kings');

    expect(
      buildCustomSearchUrl(
        'https://catalog.example.org/?t={title}&a={author}&af={author_first}&al={author_last}&s={series}&n={sequence}',
        {
          title: 'The Way Of Kings',
          author: 'Brandon Sanderson',
          series: 'The Stormlight Archive',
          sequence: '1A',
        }
      )
    ).toBe(
      'https://catalog.example.org/?t=the+way+of+kings&a=brandon+sanderson&af=brandon&al=sanderson&s=the+stormlight+archive&n=1a'
    );

    const customLinks = [
      {
        id: 'cat',
        label: 'Catalog',
        urlTemplate: 'https://catalog.example.org/?s={series}{title}{author_last}',
      },
    ];
    const seriesLinks = buildSeriesExternalLinks(series, 'us', customLinks);
    expect(seriesLinks.find((l) => l.id === 'custom:cat')).toEqual({
      id: 'custom:cat',
      siteId: 'custom',
      label: 'Catalog',
      href: 'https://catalog.example.org/?s=mistborn+sanderson',
      description: 'Search catalog.example.org',
      kind: 'search',
    });

    const bookLinks = buildBookExternalLinks(
      { title: 'The Final Empire (Unabridged)', author: 'Brandon Sanderson' },
      'us',
      customLinks
    );
    expect(bookLinks.find((l) => l.id === 'custom:cat')).toEqual({
      id: 'custom:cat',
      siteId: 'custom',
      label: 'Catalog',
      href: 'https://catalog.example.org/?s=the+final+empire+sanderson',
      description: 'Search catalog.example.org',
      kind: 'search',
    });
  });

  it('falls back {title} to series and sequence when title is omitted', () => {
    expect(
      buildCustomSearchUrl('https://search.example.org/?s={author}{title}', {
        series: "Starship's Mage",
        author: 'Glynn Stewart',
      })
    ).toBe("https://search.example.org/?s=glynn+stewart+starship's+mage");

    expect(
      buildCustomSearchUrl('https://search.example.org/?s={author}{title}', {
        series: "Starship's Mage",
        author: 'Glynn Stewart',
        sequence: 3,
      })
    ).toBe("https://search.example.org/?s=glynn+stewart+starship's+mage+3");

    expect(
      buildCustomSearchUrl('https://search.example.org/?s={author}{title}{sequence}', {
        series: "Starship's Mage",
        author: 'Glynn Stewart',
        sequence: 3,
      })
    ).toBe("https://search.example.org/?s=glynn+stewart+starship's+mage+3");

    expect(
      buildCustomSearchUrl('https://search.example.org/?s={author}{series}{title}', {
        series: "Starship's Mage",
        author: 'Glynn Stewart',
        sequence: 3,
      })
    ).toBe("https://search.example.org/?s=glynn+stewart+starship's+mage");
  });

  it('strips a trailing "series" word from series names when building external links', () => {
    expect(cleanSeriesSearchName('Dune Series')).toBe('Dune');
    expect(cleanSeriesSearchName('The Expanse   series  ')).toBe('The Expanse');
    expect(cleanSeriesSearchName('Harry Potter SERIES')).toBe('Harry Potter');
    expect(cleanSeriesSearchName('Series of Unfortunate Events')).toBe(
      'Series of Unfortunate Events'
    );
    expect(cleanSeriesSearchName('Series')).toBe('Series');

    const links = buildSeriesExternalLinks(
      { name: 'The Expanse Series', author: 'James S. A. Corey' },
      'us',
      [
        {
          id: 'cat',
          label: 'Catalog',
          urlTemplate: 'https://catalog.example.org/?s={series}+{author_last}',
        },
      ]
    );

    expect(links.find((l) => l.id === 'audible')?.href).toBe(
      'https://www.audible.com/search?keywords=The%20Expanse%20James%20S.%20A.%20Corey'
    );
    expect(links.find((l) => l.id === 'goodreads')?.href).toBe(
      'https://www.goodreads.com/search?q=The%20Expanse%20James%20S.%20A.%20Corey'
    );
    expect(links.find((l) => l.id === 'storygraph')?.href).toBe(
      'https://app.thestorygraph.com/browse?search_term=The%20Expanse%20James%20S.%20A.%20Corey'
    );
    expect(links.find((l) => l.id === 'hardcover')?.href).toBe(
      'https://hardcover.app/search?q=The%20Expanse%20James%20S.%20A.%20Corey'
    );
    expect(links.find((l) => l.id === 'amazon')?.href).toBe(
      'https://www.amazon.com/s?k=The%20Expanse%20James%20S.%20A.%20Corey'
    );
    expect(links.find((l) => l.id === 'custom:cat')?.href).toBe(
      'https://catalog.example.org/?s=the+expanse+corey'
    );
  });

  it('normalizes, resolves, and detects default search links layouts', () => {
    expect(normalizeSearchLinksLayout(null)).toBeNull();
    expect(normalizeSearchLinksLayout('not-json')).toBeNull();
    expect(
      normalizeSearchLinksLayout([
        { id: 'custom:abb', enabled: true },
        { id: 'audible', enabled: true },
        { id: 'goodreads', enabled: false },
        { id: 'unknown-site', enabled: true },
        { id: 'audible', enabled: false },
        { id: 'custom:', enabled: true },
      ])
    ).toEqual([
      { id: 'custom:abb', enabled: true },
      { id: 'audible', enabled: true },
      { id: 'goodreads', enabled: false },
    ]);

    const customLinks = [
      { id: 'abb', label: 'abb', urlTemplate: 'https://abb.example.org/?s={title}' },
      { id: 'ext', label: 'ext.to', urlTemplate: 'https://ext.example.org/?q={title}' },
    ];

    const defaults = getDefaultSearchLinksLayout(customLinks);
    expect(defaults.map((d) => d.id)).toEqual([
      'audible',
      'goodreads',
      'storygraph',
      'hardcover',
      'amazon',
      'custom:abb',
      'custom:ext',
    ]);
    expect(isDefaultSearchLinksLayout(defaults, customLinks)).toBe(true);

    const resolved = resolveSearchLinksLayout(
      [
        { id: 'custom:ext', enabled: true },
        { id: 'audible', enabled: true },
        { id: 'goodreads', enabled: false },
        { id: 'custom:removed', enabled: true },
      ],
      customLinks
    );
    expect(resolved).toEqual([
      { id: 'custom:ext', enabled: true },
      { id: 'audible', enabled: true },
      { id: 'goodreads', enabled: false },
      { id: 'storygraph', enabled: true },
      { id: 'hardcover', enabled: true },
      { id: 'amazon', enabled: true },
      { id: 'custom:abb', enabled: true },
    ]);
    expect(isDefaultSearchLinksLayout(resolved, customLinks)).toBe(false);

    expect(syncCustomLinksOrderWithLayout(customLinks, resolved).map((c) => c.id)).toEqual([
      'ext',
      'abb',
    ]);
  });

  it('applies searchLinksLayout order and visibility to book and series external links', () => {
    const customLinks = [
      { id: 'abb', label: 'abb', urlTemplate: 'https://abb.example.org/?s={title}' },
      { id: 'ext', label: 'ext.to', urlTemplate: 'https://ext.example.org/?q={title}' },
    ];
    const layout = [
      { id: 'custom:abb', enabled: true },
      { id: 'hardcover', enabled: true },
      { id: 'audible', enabled: true },
      { id: 'goodreads', enabled: false },
      { id: 'storygraph', enabled: false },
      { id: 'amazon', enabled: false },
      { id: 'custom:ext', enabled: false },
    ];

    const bookLinks = buildBookExternalLinks(
      { title: 'Dune', author: 'Frank Herbert' },
      'us',
      customLinks,
      layout
    );
    expect(bookLinks.map((l) => l.id)).toEqual(['custom:abb', 'hardcover', 'audible']);

    const seriesLinks = buildSeriesExternalLinks(
      { name: 'Dune', author: 'Frank Herbert' },
      'us',
      customLinks,
      layout
    );
    expect(seriesLinks.map((l) => l.id)).toEqual(['custom:abb', 'hardcover', 'audible']);
  });

  it('builds ordered missing-book external links for Audible and gap entries', () => {
    const audibleLinks = buildMissingBookExternalLinks(
      {
        title: 'The First Peacemaker',
        authorLabel: 'Jeffrey Kafer',
        asin: 'B0TEST1234',
        source: 'audible',
        audibleUrl: 'https://www.audible.com/pd/B0TEST1234',
        audibleTld: 'com',
        customSearchLinks: [
          { id: 'abb', label: 'abb', href: 'https://abb.example.org/?s=peacemaker' },
          { id: 'ext', label: 'ext.to', href: 'https://ext.example.org/?q=peacemaker' },
        ],
      },
      {
        region: 'us',
        searchLinksLayout: [
          { id: 'custom:abb', enabled: true },
          { id: 'audible', enabled: true },
          { id: 'goodreads', enabled: false },
          { id: 'storygraph', enabled: false },
          { id: 'hardcover', enabled: true },
          { id: 'amazon', enabled: false },
          { id: 'custom:ext', enabled: false },
        ],
      }
    );
    expect(audibleLinks.map((l) => l.id)).toEqual(['custom:abb', 'audible', 'hardcover']);
    expect(audibleLinks[1]?.href).toBe('https://www.audible.com/pd/B0TEST1234');
    expect(audibleLinks[1]?.kind).toBe('direct');
    expect(audibleLinks[2]?.href).toBe(
      'https://hardcover.app/search?q=The%20First%20Peacemaker%20Jeffrey%20Kafer'
    );

    const gapLinks = buildMissingBookExternalLinks(
      {
        title: 'Book #3',
        authorLabel: 'Brandon Sanderson',
        sequence: '3',
        source: 'gap',
        audibleUrl: 'https://www.audible.com/search?keywords=Stormlight',
        audibleTld: 'com',
        customSearchLinks: [],
      },
      {
        region: 'us',
        seriesName: 'The Stormlight Archive Series',
        searchLinksLayout: [
          { id: 'goodreads', enabled: true },
          { id: 'audible', enabled: false },
          { id: 'storygraph', enabled: false },
          { id: 'hardcover', enabled: false },
          { id: 'amazon', enabled: false },
        ],
      }
    );
    expect(gapLinks).toHaveLength(1);
    expect(gapLinks[0]?.href).toBe(
      'https://www.goodreads.com/search?q=The%20Stormlight%20Archive%20Book%203%20Brandon%20Sanderson'
    );
  });

  it('returns empty array when all links are disabled', () => {
    const links = buildMissingBookExternalLinks(
      {
        title: 'Dune',
        source: 'audible',
        audibleUrl: 'https://www.audible.com/pd/B0TEST1234',
        customSearchLinks: [{ id: 'abb', label: 'abb', href: 'https://abb.example.org/?s=dune' }],
      },
      {
        searchLinksLayout: [
          { id: 'audible', enabled: false },
          { id: 'goodreads', enabled: false },
          { id: 'storygraph', enabled: false },
          { id: 'hardcover', enabled: false },
          { id: 'amazon', enabled: false },
          { id: 'custom:abb', enabled: false },
        ],
      }
    );
    expect(links).toEqual([]);
  });
});

describe('buildMatchProviderLink', () => {
  it('builds Audible links from ASIN and region', () => {
    expect(
      buildMatchProviderLink({
        source: 'audible',
        asin: 'B002V0QCYU',
        region: 'uk',
        sourceUrl: null,
      })
    ).toEqual({
      href: 'https://www.audible.co.uk/pd/B002V0QCYU',
      label: 'Audible',
      title: 'Open on Audible (B002V0QCYU)',
    });
  });

  it('prefers the provider sourceUrl for non-Audible providers even when an ASIN is present', () => {
    expect(
      buildMatchProviderLink({
        source: 'hardcover',
        asin: 'B002V0QCYU',
        region: 'us',
        sourceUrl: 'https://hardcover.app/books/nightblood',
      })
    ).toEqual({
      href: 'https://hardcover.app/books/nightblood',
      label: 'Hardcover',
      title: 'Open on Hardcover',
    });

    expect(
      buildMatchProviderLink({
        source: 'itunes',
        asin: '',
        region: 'us',
        sourceUrl: 'https://books.apple.com/us/audiobook/example/id12345',
      })
    ).toEqual({
      href: 'https://books.apple.com/us/audiobook/example/id12345',
      label: 'Apple Books',
      title: 'Open on Apple Books',
    });

    expect(
      buildMatchProviderLink({
        source: 'open_library',
        asin: '',
        region: 'us',
        sourceUrl: 'https://openlibrary.org/works/OL123W',
      })
    ).toEqual({
      href: 'https://openlibrary.org/works/OL123W',
      label: 'Open Library',
      title: 'Open on Open Library',
    });

    expect(
      buildMatchProviderLink({
        source: 'google_books',
        asin: '',
        region: 'us',
        sourceUrl: 'https://books.google.com/books?id=abc123',
      })
    ).toEqual({
      href: 'https://books.google.com/books?id=abc123',
      label: 'Google Books',
      title: 'Open on Google Books',
    });

    expect(
      buildMatchProviderLink({
        source: 'librivox',
        asin: '',
        region: 'us',
        sourceUrl: 'https://librivox.org/example-book',
      })
    ).toEqual({
      href: 'https://librivox.org/example-book',
      label: 'LibriVox',
      title: 'Open on LibriVox',
    });

    expect(
      buildMatchProviderLink({
        source: 'internet_archive',
        asin: '',
        region: 'us',
        sourceUrl: 'https://archive.org/details/example-id',
      })
    ).toEqual({
      href: 'https://archive.org/details/example-id',
      label: 'Internet Archive',
      title: 'Open on Internet Archive',
    });
  });

  it('rejects non-http(s) URLs and falls back to Audible if ASIN is present', () => {
    expect(
      buildMatchProviderLink({
        source: 'hardcover',
        asin: '',
        region: 'us',
        sourceUrl: 'javascript:alert(1)',
      })
    ).toBeNull();

    expect(
      buildMatchProviderLink({
        source: 'hardcover',
        asin: 'B002V0QCYU',
        region: 'us',
        sourceUrl: null,
      })
    ).toEqual({
      href: 'https://www.audible.com/pd/B002V0QCYU',
      label: 'Audible',
      title: 'Open on Audible (B002V0QCYU)',
    });
  });

  it('builds matched provider links for book detail from stored URL or safe fallbacks', () => {
    expect(
      buildBookMatchedProviderLink({
        isMatched: true,
        matchedSource: 'google_books',
        matchedSourceUrl: 'https://books.google.com/books?id=abc123',
      })
    ).toEqual({
      href: 'https://books.google.com/books?id=abc123',
      label: 'Google Books',
      title: 'Open on Google Books',
    });

    // Fallback for existing Audible match without stored matchedSourceUrl (honors source region)
    expect(
      buildBookMatchedProviderLink(
        {
          isMatched: true,
          matchedSource: 'audible:uk',
          matchedSourceUrl: null,
          asin: 'B002V0QCYU',
        },
        'us'
      )
    ).toEqual({
      href: 'https://www.audible.co.uk/pd/B002V0QCYU',
      label: 'Audible',
      title: 'Open on Audible (B002V0QCYU)',
    });

    // Fallback for existing Hardcover match using mapping URL
    expect(
      buildBookMatchedProviderLink({
        isMatched: true,
        matchedSource: 'hardcover',
        matchedSourceUrl: null,
        hardcover: {
          mapping: {
            hardcoverUrl: 'https://hardcover.app/books/dune',
            hardcoverSlug: 'dune',
          },
        },
      })
    ).toEqual({
      href: 'https://hardcover.app/books/dune',
      label: 'Hardcover',
      title: 'Open on Hardcover',
    });

    // Manual matches, unmatched books, and unsafe URLs return null
    expect(
      buildBookMatchedProviderLink({
        isMatched: true,
        matchedSource: 'manual',
        matchedSourceUrl: 'https://www.audible.com/pd/B002V0QCYU',
        asin: 'B002V0QCYU',
      })
    ).toBeNull();
    expect(
      buildBookMatchedProviderLink({
        isMatched: false,
        matchedSource: 'audible',
        matchedSourceUrl: 'https://www.audible.com/pd/B002V0QCYU',
      })
    ).toBeNull();
    expect(
      buildBookMatchedProviderLink({
        isMatched: true,
        matchedSource: 'open_library',
        matchedSourceUrl: 'javascript:alert(1)',
      })
    ).toBeNull();
  });
});
