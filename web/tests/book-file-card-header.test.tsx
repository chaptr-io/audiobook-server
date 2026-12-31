import { describe, expect, it } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { BookFileCardHeader } from '../src/components/shared/BookFileCardHeader';

describe('BookFileCardHeader', () => {
  it('renders series beside the cover art and structured Property: Value rows below the cover row', () => {
    const html = renderToStaticMarkup(
      <MemoryRouter>
        <BookFileCardHeader
          cover={{
            thumbSrc: '/api/cover.jpg',
            alt: 'Fall of the Core',
            onOpenLightbox: () => {},
          }}
          title="Fall of the Core"
          author="Ryk Brown"
          series="Frontiers Saga"
          narrator="Jeffrey Kafer"
          details={[
            { label: 'Match', value: <span>Audible (US) • 90%</span> },
            { label: 'Files', value: <span>1 track (.mp3) • 15h 21m</span> },
          ]}
        />
      </MemoryRouter>
    );

    const coverIdx = html.indexOf('/api/cover.jpg');
    const titleIdx = html.indexOf('Fall of the Core');
    const authorIdx = html.indexOf('Ryk Brown');
    const seriesIdx = html.indexOf('Frontiers Saga');
    const detailsListIdx = html.indexOf('<dl');
    const narratorLabelIdx = html.indexOf('Narrator:');
    const narratorValIdx = html.indexOf('Jeffrey Kafer');
    const matchLabelIdx = html.indexOf('Match:');
    const matchValIdx = html.indexOf('Audible (US) • 90%');
    const filesLabelIdx = html.indexOf('Files:');
    const filesValIdx = html.indexOf('1 track (.mp3) • 15h 21m');

    expect(coverIdx).toBeGreaterThan(-1);
    expect(titleIdx).toBeGreaterThan(coverIdx);
    expect(authorIdx).toBeGreaterThan(titleIdx);
    expect(seriesIdx).toBeGreaterThan(authorIdx);
    expect(detailsListIdx).toBeGreaterThan(seriesIdx);
    expect(narratorLabelIdx).toBeGreaterThan(detailsListIdx);
    expect(narratorValIdx).toBeGreaterThan(narratorLabelIdx);
    expect(matchLabelIdx).toBeGreaterThan(narratorValIdx);
    expect(matchValIdx).toBeGreaterThan(matchLabelIdx);
    expect(filesLabelIdx).toBeGreaterThan(matchValIdx);
    expect(filesValIdx).toBeGreaterThan(filesLabelIdx);

    // The cover + title/author/series flex row closes before the <dl> details list begins.
    const topRowCloseIdx = html.indexOf('</div></div>', seriesIdx);
    expect(topRowCloseIdx).toBeGreaterThan(seriesIdx);
    expect(detailsListIdx).toBeGreaterThan(topRowCloseIdx);
  });

  it('omits the below-cover detail list when neither narrator nor details are provided', () => {
    const html = renderToStaticMarkup(
      <MemoryRouter>
        <BookFileCardHeader
          cover={{
            thumbSrc: '/api/cover.jpg',
            alt: 'Solo Title',
          }}
          title="Solo Title"
          author="Author Name"
          series="Series Name"
        />
      </MemoryRouter>
    );

    expect(html).not.toContain('<dl');
    expect(html).not.toContain('Narrator:');
  });
});
