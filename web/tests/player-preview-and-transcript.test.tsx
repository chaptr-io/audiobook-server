import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseSavedAudioTranscript } from '../src/lib/audio-transcript-parser';

describe('player preview cleanup, MediaSession, and audio transcript parsing', () => {
  test('#3 parseSavedAudioTranscript does not swallow narrated/read/performed into title or author', () => {
    const r1 = parseSavedAudioTranscript('Audible presents Dune, narrated by Scott Brick.');
    expect(r1?.title).toBe('Dune');
    expect(r1?.authors).toEqual([]);
    expect(r1?.narrators).toEqual(['Scott Brick']);

    const r2 = parseSavedAudioTranscript('Recorded Books presents The Hobbit. Read by Rob Inglis.');
    expect(r2?.title).toBe('The Hobbit');
    expect(r2?.authors).toEqual([]);
    expect(r2?.narrators).toEqual(['Rob Inglis']);

    const r3 = parseSavedAudioTranscript(
      'Macmillan Audio presents Mistborn, performed by Michael Kramer.'
    );
    expect(r3?.title).toBe('Mistborn');
    expect(r3?.authors).toEqual([]);
    expect(r3?.narrators).toEqual(['Michael Kramer']);

    // Standard "presents <Title>, by <Author>, narrated by <Narrator>" still works
    const r4 = parseSavedAudioTranscript(
      'Audible presents Dune, by Frank Herbert, narrated by Scott Brick.'
    );
    expect(r4?.title).toBe('Dune');
    expect(r4?.authors).toEqual(['Frank Herbert']);
    expect(r4?.narrators).toEqual(['Scott Brick']);
  });

  test('#1 closePlayer preserves isPreviewOnlyRef until after pause and skips sync/flush for preview items', () => {
    const src = readFileSync(
      resolve(import.meta.dir, '../src/context/player/useBookLifecycle.ts'),
      'utf8'
    );
    const closeIdx = src.indexOf('const closePlayer = useCallback(');
    expect(closeIdx).toBeGreaterThan(-1);
    const slice = src.slice(closeIdx, closeIdx + 2400);
    expect(slice).toContain('if (!wasStandby && !wasPreview)');
    expect(slice.indexOf('audio.pause()')).toBeLessThan(
      slice.indexOf('isPreviewOnlyRef.current = false;', slice.indexOf('audio.pause()'))
    );
  });

  test('#1 useMediaSessionAndHotkeys clears metadata and action handlers on cleanup/null book', () => {
    const src = readFileSync(
      resolve(import.meta.dir, '../src/context/player/useMediaSessionAndHotkeys.ts'),
      'utf8'
    );
    expect(src).toContain('navigator.mediaSession.metadata = null');
    expect(src).toContain('navigator.mediaSession.setActionHandler(action, null)');
  });

  test('#2 useInboxAudioPreview uses activePreviewItemIdRef and playGenRef to avoid stale error/abort races', () => {
    const src = readFileSync(
      resolve(import.meta.dir, '../src/components/inbox/useInboxAudioPreview.ts'),
      'utf8'
    );
    expect(src).toContain('activePreviewItemIdRef.current');
    expect(src).toContain('playGenRef.current');
    expect(src).toContain("err.name === 'AbortError'");
  });
});
