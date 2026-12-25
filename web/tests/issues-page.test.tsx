import { describe, expect, it } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { IssuesPage } from '../src/pages/IssuesPage';

describe('IssuesPage', () => {
  it('links active books with missing tracks to /books/:id', () => {
    const html = renderToStaticMarkup(
      <MemoryRouter initialEntries={['/issues']}>
        <IssuesPage
          libraryId="lib-1"
          libraryName="Sci-Fi"
          books={[]}
          orphanedTracksCount={1}
          booksWithMissingTracks={[
            {
              bookId: 'book-42',
              title: 'Dune',
              author: 'Frank Herbert',
              coverUrl: null,
              missingTracks: [
                {
                  id: 'track-1',
                  filename: 'part01.m4b',
                  relativePath: 'Dune/part01.m4b',
                  durationSec: 1800,
                  missingAt: '2026-01-01T00:00:00.000Z',
                },
              ],
            },
          ]}
          search=""
          coverVersions={{}}
          onLibraryChanged={() => {}}
        />
      </MemoryRouter>
    );

    expect(html).toContain('href="/books/book-42"');
    expect(html).not.toContain('href="/library/lib-1/book/book-42"');
    expect(html).not.toContain('href="/book/book-42"');
  });
});
