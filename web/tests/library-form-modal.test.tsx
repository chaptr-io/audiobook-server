import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  getSchemaSummarySubtitle,
  hasCustomTemplatesOrFilters,
  LibraryOrganizationSchemaSection,
} from '../src/components/admin/LibraryOrganizationSchemaSection';
import { DEFAULT_ORGANIZATION_CONFIG, ORGANIZATION_PRESETS } from '../src/lib/organizer-preview';

describe('LibraryOrganizationSchemaSection', () => {
  it('returns human-readable preset descriptions for summary subtitles', () => {
    const defaultPreset = ORGANIZATION_PRESETS[0]!;
    expect(
      getSchemaSummarySubtitle(DEFAULT_ORGANIZATION_CONFIG, defaultPreset.id, 'Author/Book')
    ).toBe(defaultPreset.description);

    const customConfig = {
      ...DEFAULT_ORGANIZATION_CONFIG,
      seriesFolderTemplate: '{author}/{series} ({year})/{title}',
    };
    expect(getSchemaSummarySubtitle(customConfig, 'custom', 'Author/Series (2025)/Title')).toBe(
      'Author/Series (2025)/Title'
    );
  });

  it('detects custom templates or active distinct title filters', () => {
    expect(hasCustomTemplatesOrFilters(DEFAULT_ORGANIZATION_CONFIG)).toBe(false);

    expect(
      hasCustomTemplatesOrFilters({
        ...DEFAULT_ORGANIZATION_CONFIG,
        seriesFolderTemplate: '{author}/{title}',
      })
    ).toBe(true);

    expect(
      hasCustomTemplatesOrFilters({
        ...DEFAULT_ORGANIZATION_CONFIG,
        distinctTitleFilters: {
          ignoredPhrases: ['A LitRPG Adventure'],
          extraGenreKeywords: [],
        },
      })
    ).toBe(true);
  });

  it('renders a clean collapsed header without raw template syntax', () => {
    const html = renderToStaticMarkup(
      <LibraryOrganizationSchemaSection
        organization={DEFAULT_ORGANIZATION_CONFIG}
        onChange={() => {}}
        expanded={false}
        onToggleExpanded={() => {}}
        libraryNamePreview="Sci-Fi"
        validationError={null}
      />
    );

    expect(html).toContain('File Organization Schema');
    expect(html).toContain('Series + Smart Title (Default)');
    expect(html).toContain('Author / Series / Series 01 - Title');
    expect(html).not.toContain('{distinct_title}');
  });

  it('renders visual presets and live preview upfront while keeping raw templates collapsed by default', () => {
    const html = renderToStaticMarkup(
      <LibraryOrganizationSchemaSection
        organization={DEFAULT_ORGANIZATION_CONFIG}
        onChange={() => {}}
        expanded={true}
        onToggleExpanded={() => {}}
        libraryNamePreview="Sci-Fi"
        validationError={null}
      />
    );

    expect(html).toContain('Folder Style');
    expect(html).toContain('Learn how Smart Title works');
    expect(html).toContain('Live Preview');
    expect(html).toContain('Series Book #1');
    expect(html).toContain('Standalone Book');
    expect(html).toContain('Book Number Leading Zeros');
    expect(html).toContain('Customize Templates &amp; Filters');
    // Raw template inputs should be collapsed until user expands Customize Templates
    expect(html).not.toContain('library-form-series-folder-template');
    expect(html).not.toContain('Insert variable');
  });

  it('auto-expands Customize Templates when a custom template or validation error is present', () => {
    const customConfig = {
      ...DEFAULT_ORGANIZATION_CONFIG,
      seriesFolderTemplate: '{author}/{series}/{title}',
    };
    const html = renderToStaticMarkup(
      <LibraryOrganizationSchemaSection
        organization={customConfig}
        onChange={() => {}}
        expanded={true}
        onToggleExpanded={() => {}}
        libraryNamePreview="Sci-Fi"
        validationError="Series folder: invalid"
      />
    );

    expect(html).toContain('Series folder: invalid');
    expect(html).toContain('library-form-series-folder-template');
    expect(html).toContain('Insert variable');
  });
});

describe('LibraryFormModal layout and backdrop behavior', () => {
  it('uses wider max-w-3xl container and does not close on backdrop click', () => {
    const source = readFileSync(
      join(import.meta.dir, '../src/components/admin/LibraryFormModal.tsx'),
      'utf8'
    );

    expect(source).toContain('max-w-3xl');
    expect(source).not.toContain('max-w-2xl');

    // Outer dialog backdrop must not close on backdrop click
    const modalMatch = source.match(/<Modal[\s\S]*?>/);
    expect(modalMatch).not.toBeNull();
    expect(modalMatch?.[0]).toContain('closeOnBackdropClick={false}');
  });
});
