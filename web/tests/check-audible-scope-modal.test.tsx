import { describe, expect, it } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { CheckAudibleScopeModal } from '../src/components/library/CheckAudibleScopeModal';

describe('CheckAudibleScopeModal', () => {
  it('renders nothing when closed', () => {
    const html = renderToStaticMarkup(
      <CheckAudibleScopeModal
        open={false}
        subject="series"
        libraryId="lib-1"
        libraryName="Sci-Fi"
        onClose={() => {}}
        onConfirm={() => {}}
      />
    );
    expect(html).toBe('');
  });

  it('starts with no option selected and disables confirm until a choice is made', () => {
    const html = renderToStaticMarkup(
      <CheckAudibleScopeModal
        open={true}
        subject="series"
        libraryId="lib-1"
        libraryName="Sci-Fi"
        onClose={() => {}}
        onConfirm={() => {}}
      />
    );

    expect(html).toContain('Check Audible');
    expect(html).toContain('All libraries');
    expect(html).toContain('Current library only');
    expect(html).toContain('Only check series in &quot;Sci-Fi&quot;.');
    expect(html).not.toMatch(/<input[^>]*checked=""[^>]*value="all"/);
    expect(html).not.toMatch(/<input[^>]*checked=""[^>]*value="current"/);
    expect(html).not.toMatch(/<input[^>]*disabled=""[^>]*value="current"/);
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Check Audible<\/button>/);
  });

  it('disables the current library option when libraryId is null', () => {
    const html = renderToStaticMarkup(
      <CheckAudibleScopeModal
        open={true}
        subject="authors"
        libraryId={null}
        libraryName={null}
        onClose={() => {}}
        onConfirm={() => {}}
      />
    );

    expect(html).toContain('missing author books');
    expect(html).not.toMatch(/<input[^>]*checked=""[^>]*value="all"/);
    expect(html).toMatch(/<input[^>]*disabled=""[^>]*value="current"/);
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Check Audible<\/button>/);
  });
});
