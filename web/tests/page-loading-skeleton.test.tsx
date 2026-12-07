import { describe, expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  inferLoadingSkeletonVariant,
  PageLoadingPlaceholder,
} from '../src/components/layout/PageLoadingBar';

describe('inferLoadingSkeletonVariant', () => {
  test('maps routes to matching skeleton layout variants', () => {
    expect(inferLoadingSkeletonVariant('/')).toBe('home');
    expect(inferLoadingSkeletonVariant('/library/lib-1')).toBe('home');
    expect(inferLoadingSkeletonVariant('/library/lib-1/home')).toBe('home');

    expect(inferLoadingSkeletonVariant('/library/lib-1/books')).toBe('grid');
    expect(inferLoadingSkeletonVariant('/library/lib-1/series')).toBe('grid');
    expect(inferLoadingSkeletonVariant('/library/lib-1/authors')).toBe('grid');
    expect(inferLoadingSkeletonVariant('/downloads')).toBe('grid');
    expect(inferLoadingSkeletonVariant('/search')).toBe('grid');

    expect(inferLoadingSkeletonVariant('/books/book-1')).toBe('detail');
    expect(inferLoadingSkeletonVariant('/library/lib-1/authors/a1')).toBe('detail');
    expect(inferLoadingSkeletonVariant('/library/lib-1/series/s1')).toBe('detail');
    expect(inferLoadingSkeletonVariant('/collections/c1')).toBe('detail');

    expect(inferLoadingSkeletonVariant('/stats')).toBe('stats');
    expect(inferLoadingSkeletonVariant('/library/lib-1/stats')).toBe('stats');

    expect(inferLoadingSkeletonVariant('/settings')).toBe('default');
    expect(inferLoadingSkeletonVariant('/admin')).toBe('default');
  });
});

describe('PageLoadingPlaceholder', () => {
  test('renders layout-matching skeleton markup immediately when delayMs is 0', () => {
    for (const variant of ['home', 'grid', 'detail', 'stats', 'default'] as const) {
      const html = renderToStaticMarkup(
        <PageLoadingPlaceholder active={true} delayMs={0} variant={variant} />
      );
      expect(html).toContain('aria-busy="true"');
      expect(html).toContain('animate-pulse');
    }
  });

  test('stays empty during delayMs so fast loads never flash skeletons', () => {
    const html = renderToStaticMarkup(
      <PageLoadingPlaceholder active={true} delayMs={500} variant="grid" />
    );
    expect(html).toContain('aria-busy="true"');
    expect(html).not.toContain('animate-pulse');
  });
});
