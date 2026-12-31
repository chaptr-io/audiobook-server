import { describe, expect, it } from 'bun:test';
import { buildQuickMatchProviderOptions } from '../src/lib/metadata-providers';

describe('buildQuickMatchProviderOptions', () => {
  it('uses ebook-preferred provider order in Auto label when mediaType is ebook and no config is loaded', () => {
    const options = buildQuickMatchProviderOptions(undefined, { mediaType: 'ebook' });
    expect(options[0]).toEqual({
      value: 'auto',
      label: 'Auto (Hardcover → Apple Books → Google Books → Open Library)',
    });
    expect(options.some((o) => o.value === 'audible')).toBe(true);
  });

  it('filters and orders enabled ebook providers for mediaType ebook', () => {
    const configured = [
      { id: 'audible' as const, enabled: true },
      { id: 'itunes' as const, enabled: true },
      { id: 'google_books' as const, enabled: true },
      { id: 'open_library' as const, enabled: true },
      { id: 'hardcover' as const, enabled: true },
    ];

    const audiobookOptions = buildQuickMatchProviderOptions(configured, {
      mediaType: 'audiobook',
    });
    expect(audiobookOptions[0]?.label).toBe(
      'Auto (Audible → Apple Books → Google Books → Open Library → Hardcover)'
    );

    const ebookOptions = buildQuickMatchProviderOptions(configured, { mediaType: 'ebook' });
    expect(ebookOptions[0]?.label).toBe(
      'Auto (Hardcover → Apple Books → Google Books → Open Library)'
    );
  });

  it('omits disabled ebook providers from the ebook Auto label', () => {
    const configured = [
      { id: 'audible' as const, enabled: true },
      { id: 'hardcover' as const, enabled: false },
      { id: 'google_books' as const, enabled: true },
      { id: 'open_library' as const, enabled: true },
    ];

    const ebookOptions = buildQuickMatchProviderOptions(configured, { mediaType: 'ebook' });
    expect(ebookOptions[0]?.label).toBe('Auto (Google Books → Open Library)');
  });

  it('falls back to enabled configured providers when all ebook providers are disabled', () => {
    const configured = [
      { id: 'audible' as const, enabled: true },
      { id: 'librivox' as const, enabled: true },
      { id: 'itunes' as const, enabled: false },
      { id: 'hardcover' as const, enabled: false },
      { id: 'google_books' as const, enabled: false },
      { id: 'open_library' as const, enabled: false },
    ];

    const ebookOptions = buildQuickMatchProviderOptions(configured, { mediaType: 'ebook' });
    expect(ebookOptions[0]?.label).toBe('Auto (Audible → LibriVox)');
  });

  it('uses explicit ebookProviders order and enabled flags independently of audiobook providers', () => {
    const audiobookProviders = [
      { id: 'audible' as const, enabled: true },
      { id: 'hardcover' as const, enabled: true },
      { id: 'google_books' as const, enabled: false },
      { id: 'open_library' as const, enabled: false },
    ];
    const ebookProviders = [
      { id: 'google_books' as const, enabled: true },
      { id: 'open_library' as const, enabled: true },
      { id: 'hardcover' as const, enabled: false },
    ];

    const ebookOptions = buildQuickMatchProviderOptions(audiobookProviders, {
      mediaType: 'ebook',
      ebookProviders,
    });
    expect(ebookOptions[0]?.label).toBe('Auto (Google Books → Open Library)');
  });
});
