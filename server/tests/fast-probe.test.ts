import { afterAll, describe, expect, it } from 'bun:test';
import { appendFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { probeAudioFileFast, probeMp3InProcess } from '../src/lib/fast-probe';
import { probeAudioFile } from '../src/lib/ffprobe';
import { createCoverImage, createM4aFixture } from './helpers/fixtures';

async function runFfmpeg(args: string[]): Promise<void> {
  const proc = Bun.spawn(['ffmpeg', '-y', '-v', 'error', ...args], {
    stdout: 'pipe',
    stderr: 'pipe',
  });
  const [stderr, code] = await Promise.all([new Response(proc.stderr).text(), proc.exited]);
  if (code !== 0) {
    throw new Error(`ffmpeg failed (exit ${code}): ${stderr}`);
  }
}

describe('fast-probe', () => {
  const workDir = mkdtempSync(join(tmpdir(), 'abs-fast-probe-'));

  afterAll(() => {
    rmSync(workDir, { recursive: true, force: true });
  });

  it('probes CBR MP3 without Xing header accurately via header estimation and reads ID3v2 tags', async () => {
    const mp3Path = join(workDir, 'cbr-no-xing.mp3');
    await runFfmpeg([
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=440:duration=4',
      '-c:a',
      'libmp3lame',
      '-b:a',
      '128k',
      '-write_xing',
      '0',
      '-metadata',
      'title=Chapter One',
      '-metadata',
      'album=Discworld Test',
      '-metadata',
      'artist=Terry Pratchett',
      '-metadata',
      'track=1/12',
      mp3Path,
    ]);

    const [fast, ff] = await Promise.all([probeMp3InProcess(mp3Path), probeAudioFile(mp3Path)]);

    expect(fast).not.toBeNull();
    expect(fast!.codec).toBe('mp3');
    expect(fast!.bitrate).toBe(128000);
    expect(Math.abs(fast!.durationSec - ff.durationSec)).toBeLessThan(0.2);
    expect(fast!.title).toBe('Chapter One');
    expect(fast!.album).toBe('Discworld Test');
    expect(fast!.artist).toBe('Terry Pratchett');
    expect(fast!.trackNumber).toBe(1);
    expect(fast!.hasEmbeddedCover).toBe(false);
  });

  it('reads legacy ID3v1-only MP3 tags via post-header fallback', async () => {
    const mp3Path = join(workDir, 'id3v1-only.mp3');
    await runFfmpeg([
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=520:duration=2',
      '-c:a',
      'libmp3lame',
      '-b:a',
      '64k',
      '-write_xing',
      '0',
      '-id3v2_version',
      '0',
      mp3Path,
    ]);

    // Append a standard 128-byte ID3v1 trailer ("TAG" + 30B title + 30B artist + ...)
    const id3v1 = Buffer.alloc(128, 0);
    id3v1.write('TAG', 0, 'latin1');
    id3v1.write('Legacy Track', 3, 'latin1');
    id3v1.write('Classic Author', 33, 'latin1');
    id3v1[127] = 0xff;
    appendFileSync(mp3Path, id3v1);

    const fast = await probeMp3InProcess(mp3Path);
    expect(fast).not.toBeNull();
    expect(fast!.durationSec).toBeGreaterThan(1.5);
    expect(fast!.title).toBe('Legacy Track');
    expect(fast!.artist).toBe('Classic Author');
  });

  it('detects embedded cover art in MP3 files', async () => {
    const coverPath = join(workDir, 'cover.jpg');
    const mp3Path = join(workDir, 'with-cover.mp3');
    await createCoverImage(coverPath, 'navy');
    await runFfmpeg([
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=330:duration=2',
      '-i',
      coverPath,
      '-map',
      '0:a',
      '-map',
      '1:v',
      '-c:a',
      'libmp3lame',
      '-b:a',
      '64k',
      '-c:v',
      'mjpeg',
      '-disposition:v:0',
      'attached_pic',
      mp3Path,
    ]);

    const fast = await probeMp3InProcess(mp3Path);
    expect(fast).not.toBeNull();
    expect(fast!.hasEmbeddedCover).toBe(true);
  });

  it('returns null from probeMp3InProcess for non-MP3 and invalid MP3 files, falling back to ffprobe for M4A', async () => {
    const m4aPath = join(workDir, 'sample.m4a');
    await createM4aFixture(m4aPath, { durationSec: 2, title: 'M4A Track', artist: 'M4A Author' });

    expect(await probeMp3InProcess(m4aPath)).toBeNull();

    const m4aProbe = await probeAudioFileFast(m4aPath);
    expect(m4aProbe.durationSec).toBeGreaterThan(1.5);
    expect(m4aProbe.title).toBe('M4A Track');
    expect(m4aProbe.artist).toBe('M4A Author');

    const badMp3Path = join(workDir, 'invalid.mp3');
    writeFileSync(badMp3Path, 'not a valid mp3 file');
    expect(await probeMp3InProcess(badMp3Path)).toBeNull();
  });
});
