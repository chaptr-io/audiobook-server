import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  getSchemaSummarySubtitle,
  hasCustomTemplates,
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

  it('detects custom templates', () => {
    expect(hasCustomTemplates(DEFAULT_ORGANIZATION_CONFIG)).toBe(false);

    expect(
      hasCustomTemplates({
        ...DEFAULT_ORGANIZATION_CONFIG,
        seriesFolderTemplate: '{author}/{title}',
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

    expect(html).toContain('Naming Template');
    expect(html).toContain('Author / Series / Series 01 - Title');
    expect(html).not.toContain('{distinct_title}');
  });

  it('renders collapsible template sections and behavior options when expanded', () => {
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

    expect(html).toContain('Naming Template');
    expect(html).toContain('Folders');
    expect(html).toContain('Audio Files');
    expect(html).toContain('Book Number Leading Zeros');
    expect(html).toContain('Rename audio files inside book folders');
  });

  it('shows Reset to default when custom templates are active', () => {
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
        validationError={null}
      />
    );

    expect(html).toContain('Reset to default');
    expect(html).toContain('Folders');
    expect(html).toContain('Audio Files');
  });

  it('auto-expands when a validation error is present', () => {
    const customConfig = {
      ...DEFAULT_ORGANIZATION_CONFIG,
      seriesFolderTemplate: '{author}/{series}/{title}',
    };
    const html = renderToStaticMarkup(
      <LibraryOrganizationSchemaSection
        organization={customConfig}
        onChange={() => {}}
        expanded={false}
        onToggleExpanded={() => {}}
        libraryNamePreview="Sci-Fi"
        validationError="Series folder: invalid"
      />
    );

    expect(html).toContain('Naming Template');
    expect(html).toContain('Series folder: invalid');
    expect(html).toContain('Folders');
  });

  it('reflects renameAudioFiles=false in the audio-renaming checkbox', () => {
    const customConfig = {
      ...DEFAULT_ORGANIZATION_CONFIG,
      seriesFolderTemplate: '{author}/{series}/{title}',
      renameAudioFiles: false,
    };
    const html = renderToStaticMarkup(
      <LibraryOrganizationSchemaSection
        organization={customConfig}
        onChange={() => {}}
        expanded={true}
        onToggleExpanded={() => {}}
        libraryNamePreview="Sci-Fi"
        validationError={null}
      />
    );

    expect(html).toContain('library-form-rename-audio-files');
    expect(html).not.toContain('name="renameAudioFiles" checked=""');
  });
});

describe('LibraryFormPage layout', () => {
  it('renders as a dedicated full-screen page with a single unified organization panel', () => {
    const source = readFileSync(join(import.meta.dir, '../src/pages/LibraryFormPage.tsx'), 'utf8');

    expect(source).toContain('max-w-6xl');
    expect(source).not.toContain('max-w-2xl');
    expect(source).not.toContain('<Modal');
    expect(source).toContain('<LibraryOrganizationSchemaSection');
    expect(source).not.toContain('<LibraryOrganizationTemplatesPanel');
  });
});
