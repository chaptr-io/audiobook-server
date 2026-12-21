import { describe, expect, it } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { ExpandableMetadataLinks } from '../src/components/shared/ExpandableMetadataLinks';

function render(node: React.ReactNode): string {
  return renderToStaticMarkup(<MemoryRouter>{node}</MemoryRouter>);
}

describe('ExpandableMetadataLinks', () => {
  it('collapses items behind a show button by default', () => {
    const html = render(
      <ExpandableMetadataLinks
        items={['Sci-Fi', 'Fantasy']}
        singularLabel="genre"
        pluralLabel="genres"
        getHref={(g) => `/books?genre=${encodeURIComponent(g)}`}
      />
    );

    expect(html).toContain('Show 2 genres');
    expect(html).toContain('aria-expanded="false"');
    expect(html).not.toContain('Sci-Fi');
    expect(html).not.toContain('Fantasy');
  });

  it('uses singular label when there is only one item', () => {
    const html = render(
      <ExpandableMetadataLinks
        items={['Audiobook']}
        singularLabel="tag"
        pluralLabel="tags"
        getHref={(t) => `/books?tag=${encodeURIComponent(t)}`}
      />
    );

    expect(html).toContain('Show 1 tag');
    expect(html).not.toContain('Audiobook');
  });

  it('renders nothing when items is empty', () => {
    const html = render(
      <ExpandableMetadataLinks
        items={[]}
        singularLabel="tag"
        pluralLabel="tags"
        getHref={(t) => `/books?tag=${encodeURIComponent(t)}`}
      />
    );

    expect(html).toBe('');
  });

  it('shows only the item link without a toggle when count is within initialVisibleCount', () => {
    const html = render(
      <ExpandableMetadataLinks
        items={[{ key: 'a1', label: 'Brandon Sanderson', href: '/authors/a1' }]}
        singularLabel="author"
        pluralLabel="authors"
        initialVisibleCount={1}
      />
    );

    expect(html).toContain('Brandon Sanderson');
    expect(html).not.toContain('more');
    expect(html).not.toContain('aria-expanded');
  });

  it('shows only the first item with a +N more button when multiple items exceed initialVisibleCount', () => {
    const html = render(
      <ExpandableMetadataLinks
        items={[
          { key: 'n1', label: 'Michael Kramer', href: '/narrators/n1' },
          { key: 'n2', label: 'Kate Reading', href: '/narrators/n2' },
          { key: 'n3', label: 'Tim Gerard Reynolds', href: '/narrators/n3' },
        ]}
        singularLabel="narrator"
        pluralLabel="narrators"
        initialVisibleCount={1}
      />
    );

    expect(html).toContain('Michael Kramer');
    expect(html).toContain('+2 more');
    expect(html).toContain('aria-label="Show 2 more narrators"');
    expect(html).toContain('aria-expanded="false"');
    expect(html).not.toContain('Kate Reading');
    expect(html).not.toContain('Tim Gerard Reynolds');
  });
});
