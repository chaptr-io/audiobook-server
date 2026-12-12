import { describe, expect, test } from 'bun:test';
import {
  analyzeBookLoudness,
  buildLoudnessSampleWindows,
  combineLoudnessMeasurements,
  computeMp3ByteSlice,
  extractFfmpegErrorReason,
  parseEbur128Summary,
  parseFfmpegLoudnessTimeSec,
  spawnFfmpegEbur128,
} from './loudness';

describe('loudness', () => {
  test('parseEbur128Summary extracts integrated LUFS, true peak, and LRA', () => {
    const sampleStderr = `
[Parsed_ebur128_0 @ 0x55a] t: 59.9    TARGET:-23 LUFS    M:-22.1 S:-23.4     I: -24.5 LUFS       LRA:   5.8 LU  TPK:  -2.3  -2.5 dBFS
[Parsed_ebur128_0 @ 0x55a] Summary:

  Integrated loudness:
    I:         -24.6 LUFS
    Threshold: -35.1 LUFS

  Loudness range:
    LRA:         5.9 LU
    Threshold: -45.1 LUFS
    LRA low:   -28.4 LUFS
    LRA high:  -22.5 LUFS

  True peak:
    Peak:       -2.1 dBFS
`;
    const parsed = parseEbur128Summary(sampleStderr);
    expect(parsed).toEqual({
      integratedLufs: -24.6,
      truePeakDb: -2.1,
      lra: 5.9,
    });
  });

  test('parseEbur128Summary returns null for silent or unparseable output', () => {
    expect(parseEbur128Summary('no summary here')).toBeNull();
    expect(
      parseEbur128Summary(`
Summary:
  Integrated loudness:
    I:         -70.0 LUFS
`)
    ).toBeNull();
  });

  test('combineLoudnessMeasurements computes energy-weighted LUFS and max true peak', () => {
    const combined = combineLoudnessMeasurements([
      { integratedLufs: -20.0, truePeakDb: -3.0, lra: 4.0 },
      { integratedLufs: -26.0, truePeakDb: -1.5, lra: 6.0 },
    ]);
    expect(combined).not.toBeNull();
    // Energy average of -20 and -26 dB is ~ -22.0 dB
    expect(combined!.integratedLufs).toBeCloseTo(-22.0, 0);
    expect(combined!.truePeakDb).toBe(-1.5);
    expect(combined!.lra).toBe(5.0);
  });

  test('buildLoudnessSampleWindows returns full tracks for short books and 5 windows for long books', () => {
    const shortWindows = buildLoudnessSampleWindows([{ path: '/books/a.m4b', durationSec: 300 }]);
    expect(shortWindows).toEqual([
      {
        path: '/books/a.m4b',
        startSec: null,
        durationSec: null,
        expectedDurationSec: 300,
        trackDurationSec: 300,
      },
    ]);

    const longWindows = buildLoudnessSampleWindows([
      { path: '/books/long.m4b', durationSec: 36000 },
    ]);
    expect(longWindows).toHaveLength(5);
    expect(longWindows[0]?.startSec).toBeGreaterThan(0);
    expect(longWindows[0]?.durationSec).toBe(60);
    expect(longWindows[0]?.expectedDurationSec).toBe(60);
    expect(longWindows[0]?.trackDurationSec).toBe(36000);
  });

  test('computeMp3ByteSlice estimates byte ranges and clamps near EOF', () => {
    const fileSize = 500 * 1024 * 1024; // 500 MB
    const trackDurationSec = 54000; // 15 hours

    // Late window (~92% into file)
    const lateSlice = computeMp3ByteSlice(fileSize, trackDurationSec, 49620, 60);
    expect(lateSlice).not.toBeNull();
    expect(lateSlice!.startByte).toBeGreaterThan(fileSize * 0.9);
    expect(lateSlice!.endByte).toBeLessThanOrEqual(fileSize);
    expect(lateSlice!.endByte - lateSlice!.startByte).toBeGreaterThanOrEqual(2 * 1024 * 1024);

    // Near end of file: clamps startByte back so full slice fits
    const eofSlice = computeMp3ByteSlice(fileSize, trackDurationSec, 53990, 60);
    expect(eofSlice).not.toBeNull();
    expect(eofSlice!.endByte).toBe(fileSize);
    expect(eofSlice!.endByte - eofSlice!.startByte).toBeGreaterThanOrEqual(2 * 1024 * 1024);

    // Small file: returns null to read normally
    expect(computeMp3ByteSlice(1024 * 1024, 120, 30, 60)).toBeNull();

    // Invalid inputs
    expect(computeMp3ByteSlice(fileSize, 0, 100, 60)).toBeNull();
    expect(computeMp3ByteSlice(fileSize, trackDurationSec, 0, 60)).toBeNull();
  });

  test('parseFfmpegLoudnessTimeSec extracts latest timestamp from ebur128 and ffmpeg status lines', () => {
    expect(
      parseFfmpegLoudnessTimeSec(
        '[Parsed_ebur128_0 @ 0x55a] t: 12.4    TARGET:-23 LUFS\n[Parsed_ebur128_0 @ 0x55a] t: 27.8    TARGET:-23 LUFS'
      )
    ).toBe(27.8);
    expect(parseFfmpegLoudnessTimeSec('size=N/A time=00:01:05.50 bitrate=N/A speed=85.2x')).toBe(
      65.5
    );
    expect(parseFfmpegLoudnessTimeSec('Input #0, mov,mp4,m4a,3gp,3g2,mj2')).toBeNull();
  });

  test('extractFfmpegErrorReason maps common FFmpeg errors to clear messages', () => {
    expect(extractFfmpegErrorReason('/audiobooks/missing.m4b: No such file or directory')).toBe(
      'Audio file missing on disk (run a library scan)'
    );
    expect(extractFfmpegErrorReason('/audiobooks/locked.m4b: Permission denied')).toBe(
      'Permission denied reading audio file'
    );
    expect(
      extractFfmpegErrorReason(
        '[mov,mp4,m4a] moov atom not found\nInvalid data found when processing input'
      )
    ).toBe('Corrupt or unreadable audio file');
    expect(extractFfmpegErrorReason('Output file #0 does not contain any stream')).toBe(
      'File contains no audio stream'
    );
    expect(extractFfmpegErrorReason('Some info line\nDecoder error: unsupported codec xyz')).toBe(
      'Decoder error: unsupported codec xyz'
    );
    expect(extractFfmpegErrorReason('')).toBeNull();
  });

  test('analyzeBookLoudness reports missing file on disk without spawning FFmpeg', async () => {
    const result = await analyzeBookLoudness([
      { path: '/nonexistent/path/book-that-does-not-exist.m4b', durationSec: 120 },
    ]);
    expect(result).toEqual({
      measurement: null,
      error: 'Audio file missing on disk (run a library scan)',
    });
  });

  test('spawnFfmpegEbur128 terminates hung subprocesses when timeoutMs elapses (M6)', async () => {
    const result = await spawnFfmpegEbur128(['sleep', '5'], undefined, undefined, undefined, 100);
    expect(result.measurement).toBeNull();
    expect(result.error).toMatch(/timed out/i);
  });
});
