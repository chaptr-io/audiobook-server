import { describe, expect, it } from 'bun:test';
import { searchFilterCategories } from '../src/components/library/libraryFilterSearch';
import { buildMissingBookExternalLinks } from '../src/lib/external-links';
import {
  matchesAllSearchTokens,
  normalizeSearchText,
  tokenizeSearchQuery,
} from '../src/lib/text-search';

describe('Web Search Audit Regressions', () => {
  it('supports multi-token and diacritic-insensitive matching across text-search helpers', () => {
    const haystack = normalizeSearchText('El Laberinto — José García (Ender’s Game)');
    expect(matchesAllSearchTokens(haystack, tokenizeSearchQuery('jose laberinto'))).toBe(true);
    expect(matchesAllSearchTokens(haystack, tokenizeSearchQuery("ender's game"))).toBe(true);
    expect(matchesAllSearchTokens(haystack, tokenizeSearchQuery('sanderson mistborn'))).toBe(false);
  });

  it('matches multi-token category + value queries in searchFilterCategories', () => {
    const groups = searchFilterCategories(
      [
        {
          key: 'author',
          label: 'Author',
          pluralLabel: 'Authors',
          options: [
            {
              value: 'Brandon Sanderson',
              label: 'Brandon Sanderson',
              count: 12,
              isSelected: false,
              onSelect: () => {},
            },
            {
              value: 'José Saramago',
              label: 'José Saramago',
              count: 3,
              isSelected: false,
              onSelect: () => {},
            },
          ],
        },
      ],
      'author sanderson'
    );
    expect(groups).toHaveLength(1);
    expect(groups[0]?.items.map((i) => i.value)).toEqual(['Brandon Sanderson']);

    const diacriticGroups = searchFilterCategories(
      [
        {
          key: 'author',
          label: 'Author',
          pluralLabel: 'Authors',
          options: [
            {
              value: 'José Saramago',
              label: 'José Saramago',
              count: 3,
              isSelected: false,
              onSelect: () => {},
            },
          ],
        },
      ],
      'jose'
    );
    expect(diacriticGroups).toHaveLength(1);
    expect(diacriticGroups[0]?.items[0]?.value).toBe('José Saramago');
  });

  it('drops unsafe non-HTTP(S) custom search link hrefs in buildMissingBookExternalLinks', () => {
    const links = buildMissingBookExternalLinks({
      title: 'Words of Radiance',
      authorLabel: 'Brandon Sanderson',
      audibleUrl: 'https://www.audible.com/pd/B00HWF0MHW',
      audibleTld: 'com',
      customSearchLinks: [
        { id: 'bad', label: 'XSS', href: 'javascript:alert(1)' },
        { id: 'good', label: 'Catalog', href: 'https://example.org/search?q=words' },
      ],
      source: 'audible',
      asin: 'B00HWF0MHW',
    });
    expect(links.some((l) => l.href.startsWith('javascript:'))).toBe(false);
    expect(
      links.some((l) => l.label === 'Catalog' && l.href === 'https://example.org/search?q=words')
    ).toBe(true);
  });
});
