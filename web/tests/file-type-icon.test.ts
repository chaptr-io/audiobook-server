import { describe, expect, test } from 'bun:test';
import { getLibraryFileIconSpec } from '../src/lib/file-type-icon';

describe('getLibraryFileIconSpec', () => {
  test('maps audio files to FileAudio with amber-300/80 and muted stone-500', () => {
    const spec = getLibraryFileIconSpec('audio', 'chapter01.m4b');
    expect(spec.iconKey).toBe('audio');
    expect(spec.colorClass).toBe('text-amber-300/80');
    expect(spec.mutedColorClass).toBe('text-stone-500');
  });

  test('maps image files to FileImage with stone monochrome colors', () => {
    const spec = getLibraryFileIconSpec('image', 'cover.jpg');
    expect(spec.iconKey).toBe('image');
    expect(spec.colorClass).toBe('text-stone-400');
    expect(spec.mutedColorClass).toBe('text-stone-500');
  });

  test('distinguishes JSON metadata from other metadata files', () => {
    const lowerJson = getLibraryFileIconSpec('metadata', 'metadata.json');
    expect(lowerJson.iconKey).toBe('json');
    expect(lowerJson.colorClass).toBe('text-stone-400');
    expect(lowerJson.mutedColorClass).toBe('text-stone-500');

    const upperJson = getLibraryFileIconSpec('metadata', 'METADATA.JSON');
    expect(upperJson.iconKey).toBe('json');

    for (const filename of ['book.cue', 'metadata.opf', undefined]) {
      const otherMeta = getLibraryFileIconSpec('metadata', filename);
      expect(otherMeta.iconKey).toBe('metadata');
      expect(otherMeta.colorClass).toBe('text-stone-400');
      expect(otherMeta.mutedColorClass).toBe('text-stone-500');
    }
  });

  test('maps document files to FileText with stone monochrome colors', () => {
    const spec = getLibraryFileIconSpec('document', 'supplement.pdf');
    expect(spec.iconKey).toBe('document');
    expect(spec.colorClass).toBe('text-stone-400');
    expect(spec.mutedColorClass).toBe('text-stone-500');
  });

  test('maps unknown and unrecognized types to File with stone colors', () => {
    for (const fileType of ['unknown', 'other', '']) {
      const spec = getLibraryFileIconSpec(fileType, 'readme.bin');
      expect(spec.iconKey).toBe('unknown');
      expect(spec.colorClass).toBe('text-stone-400');
      expect(spec.mutedColorClass).toBe('text-stone-500');
    }
  });
});
