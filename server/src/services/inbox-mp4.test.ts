import { describe, expect, it } from 'bun:test';
import { isAudioOnlyMedia } from '../lib/ffprobe';
import { cleanQueryTitle, extractPathMetadataCues } from '../lib/path-metadata';
import { normalizeInboxAudioFilename } from './inbox';

describe('normalizeInboxAudioFilename', () => {
  it('strips trailing .mp4 from .m4b.mp4 and .m4a.mp4 filenames', () => {
    expect(normalizeInboxAudioFilename('dragon mage 02 dungeons.m4b.mp4')).toBe(
      'dragon mage 02 dungeons.m4b'
    );
    expect(normalizeInboxAudioFilename('Book Title.M4B.MP4')).toBe('Book Title.M4B');
    expect(normalizeInboxAudioFilename('Track 01.m4a.mp4')).toBe('Track 01.m4a');
  });

  it('replaces standalone .mp4 with .m4b', () => {
    expect(normalizeInboxAudioFilename('Dune.mp4')).toBe('Dune.m4b');
    expect(normalizeInboxAudioFilename('DUNE.MP4')).toBe('DUNE.m4b');
  });

  it('leaves non-.mp4 audio filenames unchanged', () => {
    expect(normalizeInboxAudioFilename('Dune.m4b')).toBe('Dune.m4b');
    expect(normalizeInboxAudioFilename('01.mp3')).toBe('01.mp3');
    expect(normalizeInboxAudioFilename('01.m4a')).toBe('01.m4a');
  });
});

describe('isAudioOnlyMedia', () => {
  it('accepts audio-only media (with or without attached cover art)', () => {
    expect(isAudioOnlyMedia({ hasAudioStream: true, hasVideoStream: false })).toBe(true);
  });

  it('rejects video files and files without an audio stream', () => {
    expect(isAudioOnlyMedia({ hasAudioStream: true, hasVideoStream: true })).toBe(false);
    expect(isAudioOnlyMedia({ hasAudioStream: false, hasVideoStream: false })).toBe(false);
    expect(isAudioOnlyMedia({ hasAudioStream: false, hasVideoStream: true })).toBe(false);
  });
});

describe('path-metadata handling of .m4b.mp4', () => {
  it('strips stacked .m4b.mp4 extensions cleanly', () => {
    expect(cleanQueryTitle('dragon mage 02 dungeons.m4b.mp4')).toBe('dragon mage 2 dungeons');
    const parsed = extractPathMetadataCues('dragon mage 02 dungeons.m4b.mp4');
    expect(parsed.filenameTitle).toBeTruthy();
    expect(parsed.filenameTitle!.toLowerCase()).not.toContain('.m4b');
    expect(parsed.filenameTitle!.toLowerCase()).not.toContain('.mp4');
  });
});
