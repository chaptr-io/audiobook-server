import { describe, expect, it } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { CheckSeriesProvidersModal } from '../src/components/library/CheckSeriesProvidersModal';

describe('CheckSeriesProvidersModal', () => {
  it('renders nothing when closed', () => {
    const html = renderToStaticMarkup(
      <CheckSeriesProvidersModal
        open={false}
        seriesName="The Locked Tomb Trilogy"
        bookCount={3}
        tracked={false}
        audibleRegion="us"
        onClose={() => {}}
        onConfirm={() => {}}
      />
    );
    expect(html).toBe('');
  });

  it('shows both Audible and Hardcover included for an owned series with Hardcover connected', () => {
    const html = renderToStaticMarkup(
      <CheckSeriesProvidersModal
        open={true}
        seriesName="The Locked Tomb Trilogy"
        bookCount={3}
        tracked={false}
        audibleRegion="us"
        audibleCheckedAt="2026-12-20T12:00:00.000Z"
        hardcoverConnected={true}
        onClose={() => {}}
        onConfirm={() => {}}
      />
    );

    expect(html).toContain('Recheck Providers');
    expect(html).toContain('The Locked Tomb Trilogy');
    expect(html).toContain('3 owned books');
    expect(html).toContain('Audible (US)');
    expect(html).toContain('Included');
    expect(html).toContain('Hardcover');
    expect(html).toContain('audiobook editions only');
    expect(html).not.toContain('Skipped');
    expect(html).toContain('No library files are modified.');
  });

  it('shows both Audible and Hardcover included for a tracked series with Hardcover connected', () => {
    const html = renderToStaticMarkup(
      <CheckSeriesProvidersModal
        open={true}
        seriesName="Stormlight Archive"
        bookCount={0}
        tracked={true}
        audibleRegion="uk"
        hardcoverConnected={true}
        onClose={() => {}}
        onConfirm={() => {}}
      />
    );

    expect(html).toContain('Check Providers');
    expect(html).toContain('Tracked series');
    expect(html).toContain('Audible (UK)');
    expect(html).toContain('Searches Hardcover for audiobook editions only');
    expect(html).not.toContain('Skipped');
  });

  it('shows Hardcover skipped with setup guidance when no Hardcover token is connected', () => {
    const html = renderToStaticMarkup(
      <CheckSeriesProvidersModal
        open={true}
        seriesName="Stormlight Archive"
        bookCount={2}
        tracked={false}
        audibleRegion="us"
        hardcoverConnected={false}
        onClose={() => {}}
        onConfirm={() => {}}
      />
    );

    expect(html).toContain('Skipped');
    expect(html).toContain('No Hardcover API token is connected in Settings');
  });

  it('disables buttons and shows spinner copy while submitting', () => {
    const html = renderToStaticMarkup(
      <CheckSeriesProvidersModal
        open={true}
        seriesName="The Locked Tomb Trilogy"
        bookCount={3}
        tracked={false}
        audibleRegion="us"
        submitting={true}
        onClose={() => {}}
        onConfirm={() => {}}
      />
    );

    expect(html).toContain('Starting…');
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Cancel<\/button>/);
  });
});
