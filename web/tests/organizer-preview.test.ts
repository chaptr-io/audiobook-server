import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  buildOrganizationExamples,
  DEFAULT_ORGANIZATION_CONFIG,
  detectMatchingPresetId,
  formatBookNumberClient,
  isCustomOrganizationConfig,
  ORGANIZATION_PRESETS,
  renderFolderPreviewClient,
  resolveDistinctTitleClient,
  sanitizeSegmentClient,
  splitFilenameStemExt,
  validateOrganizationConfigClient,
  validateTemplateClient,
} from '../src/lib/organizer-preview';

describe('Organizer Client Preview & Validation', () => {
  it('renders default examples matching parent folder names for single & multi-file books', () => {
    const examples = buildOrganizationExamples(DEFAULT_ORGANIZATION_CONFIG, 'Fantasy');
    expect(examples.length).toBe(7);

    expect(examples[0]!.folderPath).toBe(
      'Brandon Sanderson/Mistborn/Mistborn 01 - The Final Empire'
    );
    expect(examples[0]!.sampleFiles).toEqual([
      'Mistborn 01 - The Final Empire.m4b',
      'Mistborn 01 - The Final Empire - Part 01.mp3',
      'Mistborn 01 - The Final Empire - Part 02.mp3',
    ]);

    expect(examples[1]!.folderPath).toBe(
      'OstensibleMammal/Path of the Deathless/Path of the Deathless 01'
    );
    expect(examples[2]!.folderPath).toBe(
      'Brandon Sanderson/Mistborn/Mistborn 01.5 - The Eleventh Metal'
    );
    expect(examples[3]!.folderPath).toBe('Brandon Sanderson/Mistborn/Secret History');
    expect(examples[4]!.folderPath).toBe('Andy Weir/Project Hail Mary');
    expect(examples[4]!.sampleFiles).toEqual(['Project Hail Mary.m4b']);
  });

  it('detects matching presets and updates templates automatically when preset changes', () => {
    expect(detectMatchingPresetId(DEFAULT_ORGANIZATION_CONFIG)).toBe('series_smart_title');
    expect(isCustomOrganizationConfig(DEFAULT_ORGANIZATION_CONFIG)).toBe(false);

    const seriesNumberPreset = ORGANIZATION_PRESETS.find((p) => p.id === 'series_number_only')!;
    const numberCfg = {
      ...DEFAULT_ORGANIZATION_CONFIG,
      seriesFolderTemplate: seriesNumberPreset.seriesFolderTemplate,
      standaloneFolderTemplate: seriesNumberPreset.standaloneFolderTemplate,
      singleFileTemplate: seriesNumberPreset.singleFileTemplate,
      multiFileTemplate: seriesNumberPreset.multiFileTemplate,
    };
    expect(detectMatchingPresetId(numberCfg)).toBe('series_number_only');
    expect(isCustomOrganizationConfig(numberCfg)).toBe(true);

    const numberExamples = buildOrganizationExamples(numberCfg);
    expect(numberExamples.length).toBe(6);
    expect(numberExamples[0]!.folderPath).toBe('Brandon Sanderson/Mistborn/Mistborn 01');
    expect(numberExamples[0]!.sampleFiles[0]).toBe('Mistborn 01.m4b');

    const seriesTitlePreset = ORGANIZATION_PRESETS.find((p) => p.id === 'series_title')!;
    const cfg = {
      ...DEFAULT_ORGANIZATION_CONFIG,
      seriesFolderTemplate: seriesTitlePreset.seriesFolderTemplate,
      standaloneFolderTemplate: seriesTitlePreset.standaloneFolderTemplate,
      singleFileTemplate: seriesTitlePreset.singleFileTemplate,
      multiFileTemplate: seriesTitlePreset.multiFileTemplate,
    };
    expect(detectMatchingPresetId(cfg)).toBe('series_title');
    expect(isCustomOrganizationConfig(cfg)).toBe(true);

    const examples = buildOrganizationExamples(cfg);
    expect(examples[0]!.folderPath).toBe(
      'Brandon Sanderson/Mistborn/Mistborn 01 - The Final Empire'
    );
    expect(examples[0]!.sampleFiles[0]).toBe('Mistborn 01 - The Final Empire.m4b');

    expect(
      resolveDistinctTitleClient('Path of the Deathless, Book One', 'Path of the Deathless', '1')
    ).toBe('');
    expect(
      resolveDistinctTitleClient(
        'Path of the Deathless 2: The Ashen Crown',
        'Path of the Deathless',
        '2'
      )
    ).toBe('The Ashen Crown');
    expect(
      resolveDistinctTitleClient('Leviathan Wakes (The Expanse, Book 1)', 'The Expanse', '1')
    ).toBe('Leviathan Wakes');
    expect(
      resolveDistinctTitleClient(
        'Path of the Deathless Book 4: A LitRPG Progression Epic',
        'Path of the Deathless',
        '4'
      )
    ).toBe('');
    expect(resolveDistinctTitleClient('A Game of Thrones', 'A Song of Ice and Fire', '1')).toBe(
      'A Game of Thrones'
    );

    // Optional trailing "Series"/"Trilogy" suffix in series matching
    expect(
      resolveDistinctTitleClient(
        'System Origin: A LitRPG Adventure (System Universe Book 9)',
        'System Universe Series',
        '9'
      )
    ).toBe('System Origin');
    expect(
      resolveDistinctTitleClient('The Final Empire (Mistborn, Book 1)', 'Mistborn Trilogy', '1')
    ).toBe('The Final Empire');
  });

  it('validates client templates identically to server rules', () => {
    expect(validateOrganizationConfigClient(DEFAULT_ORGANIZATION_CONFIG)).toBeNull();
    expect(validateTemplateClient('{author}/{unknown}', 'folder')).toContain('Unknown token');
    expect(validateTemplateClient('{author}/{parent_folder}', 'folder')).toContain('audio file');
    expect(validateTemplateClient('{author}/{folder_name}', 'folder')).toContain('audio file');
    expect(validateTemplateClient('{parent_folder}', 'multi_file')).toContain('{track_number}');
    expect(validateTemplateClient('a/b', 'single_file')).toContain('/');
  });

  it('replaces illegal characters with a single space in client live previews', () => {
    const cfg = {
      ...DEFAULT_ORGANIZATION_CONFIG,
      standaloneFolderTemplate: '{library}/{author}/{title}',
    };
    const examples = buildOrganizationExamples(cfg, 'Sci-Fi: LitRPG/Wuxia?');
    expect(examples[4]!.folderPath).toBe('Sci-Fi LitRPG Wuxia/Andy Weir/Project Hail Mary');
  });

  it('splits filename stems and extensions', () => {
    expect(splitFilenameStemExt('Shadow Slave 01.m4b')).toEqual({
      stem: 'Shadow Slave 01',
      ext: '.m4b',
    });
    expect(splitFilenameStemExt('Book 01.5 - Audible.mp3')).toEqual({
      stem: 'Book 01.5 - Audible',
      ext: '.mp3',
    });
  });

  it('matches shared server/tests/fixtures/organizer-parity-cases.json exactly', () => {
    const fixture = JSON.parse(
      readFileSync(
        resolve(import.meta.dir, '../../server/tests/fixtures/organizer-parity-cases.json'),
        'utf8'
      )
    ) as {
      formatBookNumberCases: Array<{
        raw: string;
        padding: 'auto' | '2' | '3' | 'none';
        maxInt: number;
        expected: string;
      }>;
      sanitizeSegmentCases: Array<{ raw: string; expected?: string; maxLen?: number }>;
      folderRenderCases: Array<{
        name: string;
        template: string;
        values: Record<string, string>;
        expected: string;
      }>;
      distinctTitleCases: Array<{
        title: string;
        series: string;
        seq: string | null;
        expected: string;
      }>;
    };
    const encoder = new TextEncoder();

    for (const tc of fixture.formatBookNumberCases) {
      expect(formatBookNumberClient(tc.raw, tc.padding, tc.maxInt)).toBe(tc.expected);
    }
    for (const tc of fixture.sanitizeSegmentCases) {
      const result = sanitizeSegmentClient(tc.raw, tc.maxLen);
      if (tc.expected !== undefined) {
        expect(result).toBe(tc.expected);
      } else {
        expect(encoder.encode(result).byteLength).toBeLessThanOrEqual(240);
        expect(result.length).toBeLessThanOrEqual(tc.maxLen ?? 180);
      }
    }
    for (const tc of fixture.distinctTitleCases) {
      expect(resolveDistinctTitleClient(tc.title, tc.series, tc.seq)).toBe(tc.expected);
    }
    for (const tc of fixture.folderRenderCases) {
      expect(renderFolderPreviewClient(tc.template, tc.values), tc.name).toBe(tc.expected);
    }
  });
});
