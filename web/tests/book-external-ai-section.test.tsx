import { describe, expect, it } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { BookExternalAiSection } from '../src/components/book-detail/BookExternalAiSection';

describe('BookExternalAiSection layout', () => {
  it('renders a symmetrical 2-col/3-col grid with full-width Characters & World on mobile when book has a series', () => {
    const html = renderToStaticMarkup(
      <BookExternalAiSection
        bookId="book-1"
        bookTitle="Assassins' Academy"
        bookAuthor="Author Name"
        seriesName="Test Series"
        seriesIndex="2"
        hasSeries={true}
      />
    );

    expect(html).toContain('grid grid-cols-2 gap-2 sm:grid-cols-3');
    expect(html).toContain('col-span-2 sm:col-span-1');
    expect(html).toContain('Characters &amp; World');
    expect(html).toContain('Summary');
    expect(html).toContain('Series Recap');
  });

  it('renders a symmetrical 2-button grid without col-span-2 when book has no series', () => {
    const html = renderToStaticMarkup(
      <BookExternalAiSection
        bookId="book-2"
        bookTitle="Standalone Novel"
        bookAuthor="Author Name"
        hasSeries={false}
      />
    );

    expect(html).toContain('grid grid-cols-1 gap-2 min-[440px]:grid-cols-2');
    expect(html).not.toContain('col-span-2');
    expect(html).toContain('Characters &amp; World');
    expect(html).toContain('Summary');
    expect(html).not.toContain('Series Recap');
  });
});
