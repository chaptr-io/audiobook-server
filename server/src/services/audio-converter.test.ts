import { describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { asc, eq } from 'drizzle-orm';
import { createDatabase, runMigrations } from '../db';
import { books, bookVersions, chapters, libraries, libraryFolders, tracks } from '../db/schema';
import { AUDIO_EXTENSIONS, getMimeTypeForExt, isAudioExtension } from '../lib/audio-formats';
import { probeAudioFile } from '../lib/ffprobe';
import {
  buildAudioCodecArgs,
  buildConcatList,
  buildFfmetadata,
  canStreamCopyToM4b,
  canStreamCopyToOpusM4b,
  convertBookAudio,
  createFfmpegProgressParser,
  type ParallelOpusProgressUpdate,
  planOpusEncodingChunks,
  resolveOpusEncodeConcurrency,
  runParallelOpusEncode,
} from './audio-converter';
import { evaluateBooksOrganizationStatus } from './organizer';

describe('audio-formats', () => {
  test('supports mp3, m4b, m4a, mp4, ogg, and opus', () => {
    for (const ext of ['.mp3', '.m4b', '.m4a', '.mp4', '.ogg', '.opus']) {
      expect(AUDIO_EXTENSIONS.has(ext)).toBe(true);
      expect(isAudioExtension(ext)).toBe(true);
      expect(isAudioExtension(ext.toUpperCase())).toBe(true);
    }
    expect(isAudioExtension('.txt')).toBe(false);
  });

  test('maps extensions to expected MIME types', () => {
    expect(getMimeTypeForExt('.mp3')).toBe('audio/mpeg');
    expect(getMimeTypeForExt('.m4b')).toBe('audio/mp4');
    expect(getMimeTypeForExt('.m4a')).toBe('audio/mp4');
    expect(getMimeTypeForExt('.mp4')).toBe('audio/mp4');
    expect(getMimeTypeForExt('.ogg')).toBe('audio/ogg');
    expect(getMimeTypeForExt('.opus')).toBe('audio/opus');
    expect(getMimeTypeForExt('.unknown')).toBe('application/octet-stream');
  });
});

describe('audio-converter helpers', () => {
  test('buildFfmetadata escapes special characters and writes chapters', () => {
    const out = buildFfmetadata({ title: 'Book=1; Test', author: 'Jane #Doe', album: 'Series' }, [
      { title: 'Chapter 1', startSec: 0, endSec: 60.5 },
      { title: 'Chapter 2', startSec: 60.5, endSec: 120 },
    ]);
    expect(out).toContain(';FFMETADATA1');
    expect(out).toContain('title=Book\\=1\\; Test');
    expect(out).toContain('artist=Jane \\#Doe');
    expect(out).toContain('[CHAPTER]');
    expect(out).toContain('START=0');
    expect(out).toContain('END=60500');
    expect(out).toContain('title=Chapter 1');
    expect(out).toContain('START=60500');
    expect(out).toContain('END=120000');
  });

  test('buildFfmetadata sorts unsorted chapters by startSec ascending', () => {
    const out = buildFfmetadata({ title: 'Book' }, [
      { title: 'Chapter 3', startSec: 120, endSec: 180 },
      { title: 'Chapter 1', startSec: 0, endSec: 60 },
      { title: 'Chapter 2', startSec: 60, endSec: 120 },
    ]);
    const chapterTitles = [...out.matchAll(/^title=(Chapter \d+)$/gm)].map((m) => m[1]);
    expect(chapterTitles).toEqual(['Chapter 1', 'Chapter 2', 'Chapter 3']);
  });

  test('buildConcatList escapes single quotes', () => {
    const list = buildConcatList(["/audiobooks/Ender's Game/01.mp3", '/audiobooks/02.mp3']);
    expect(list).toContain("file '/audiobooks/Ender'\\''s Game/01.mp3'");
    expect(list).toContain("file '/audiobooks/02.mp3'");
  });

  test('createFfmpegProgressParser parses speed, total_size, out_time_us, and N/A values', () => {
    const parser = createFfmpegProgressParser(120);
    expect(parser.pushLine('bitrate=48.2kbits/s')).toBeNull();
    expect(parser.pushLine('total_size=1048576')).toBeNull();
    expect(parser.pushLine('out_time_us=60000000')).toBeNull();
    expect(parser.pushLine('speed=24.56x')).toBeNull();
    const sample1 = parser.pushLine('progress=continue');
    expect(sample1).toEqual({
      fraction: 0.5,
      outTimeSec: 60,
      speedX: 24.6,
      totalSizeBytes: 1048576,
      isEnd: false,
    });

    // N/A lines preserve prior known values rather than corrupting with NaN
    expect(parser.pushLine('total_size=N/A')).toBeNull();
    expect(parser.pushLine('speed=N/A')).toBeNull();
    expect(parser.pushLine('out_time_us=120000000')).toBeNull();
    const sample2 = parser.pushLine('progress=end');
    expect(sample2).toEqual({
      fraction: 0.99,
      outTimeSec: 120,
      speedX: 24.6,
      totalSizeBytes: 1048576,
      isEnd: true,
    });
  });

  test('canStreamCopyToM4b detects uniform AAC inputs', () => {
    expect(canStreamCopyToM4b([{ codec: 'aac', filename: '01.m4b' }])).toBe(true);
    expect(canStreamCopyToM4b([{ codec: 'mp3', filename: '01.mp3' }])).toBe(false);
    expect(
      canStreamCopyToM4b([
        { codec: 'aac', filename: '01.m4a' },
        { codec: 'mp3', filename: '02.mp3' },
      ])
    ).toBe(false);
  });

  test('buildAudioCodecArgs produces expected FFmpeg flags', () => {
    expect(buildAudioCodecArgs({ format: 'm4b', bitrate: 'auto', allowStreamCopy: true })).toEqual([
      '-c:a',
      'copy',
      '-movflags',
      '+faststart',
      '-f',
      'mp4',
    ]);

    expect(buildAudioCodecArgs({ format: 'm4b', bitrate: '96k', allowStreamCopy: false })).toEqual([
      '-c:a',
      'aac',
      '-b:a',
      '96k',
      '-movflags',
      '+faststart',
      '-f',
      'mp4',
    ]);

    expect(buildAudioCodecArgs({ format: 'opus', bitrate: '32k', mono: true })).toEqual([
      '-c:a',
      'libopus',
      '-b:a',
      '32k',
      '-vbr',
      'on',
      '-compression_level',
      '6',
      '-application',
      'audio',
      '-af',
      'pan=mono|c0<c0+c1',
      '-ac',
      '1',
      '-movflags',
      '+faststart',
      '-f',
      'mp4',
    ]);

    expect(
      buildAudioCodecArgs({ format: 'opus', bitrate: 'auto', mono: false, allowStreamCopy: true })
    ).toEqual(['-c:a', 'copy', '-movflags', '+faststart', '-f', 'mp4']);

    expect(
      buildAudioCodecArgs({ format: 'opus', bitrate: 'auto', mono: true, allowStreamCopy: true })
    ).toEqual([
      '-c:a',
      'libopus',
      '-b:a',
      '48k',
      '-vbr',
      'on',
      '-compression_level',
      '6',
      '-application',
      'audio',
      '-af',
      'pan=mono|c0<c0+c1',
      '-ac',
      '1',
      '-movflags',
      '+faststart',
      '-f',
      'mp4',
    ]);
  });

  test('canStreamCopyToOpusM4b only returns true when all tracks are Opus', () => {
    expect(canStreamCopyToOpusM4b([{ codec: 'opus', filename: 'book.opus' }])).toBe(true);
    expect(canStreamCopyToOpusM4b([{ codec: 'opus', filename: 'book.m4b' }])).toBe(true);
    expect(canStreamCopyToOpusM4b([{ codec: null, filename: 'book.opus' }])).toBe(true);
    expect(canStreamCopyToOpusM4b([{ codec: 'aac', filename: 'book.m4b' }])).toBe(false);
    expect(canStreamCopyToOpusM4b([])).toBe(false);
  });

  test('resolveOpusEncodeConcurrency respects env override and CPU bounds', () => {
    expect(resolveOpusEncodeConcurrency('4', 16)).toBe(4);
    expect(resolveOpusEncodeConcurrency('1', 16)).toBe(1);
    expect(resolveOpusEncodeConcurrency('99', 16)).toBe(32);
    expect(resolveOpusEncodeConcurrency('', 1)).toBe(1);
    expect(resolveOpusEncodeConcurrency(undefined, 2)).toBe(2);
    expect(resolveOpusEncodeConcurrency(undefined, 4)).toBe(3);
    expect(resolveOpusEncodeConcurrency(undefined, 16)).toBe(15);
    expect(resolveOpusEncodeConcurrency(undefined, 32)).toBe(16);
  });

  test('planOpusEncodingChunks handles fallback, single-file split, and multi-file tracks', () => {
    // Fallback when workers <= 1 or short duration
    expect(planOpusEncodingChunks([{ absPath: '/a.m4b', durationSec: 3600 }], 3600, 1)).toBeNull();
    expect(planOpusEncodingChunks([{ absPath: '/a.m4b', durationSec: 300 }], 300, 4)).toBeNull();

    // Single-file split into time chunks
    const single = planOpusEncodingChunks([{ absPath: '/a.m4b', durationSec: 1200 }], 1200, 4);
    expect(single).not.toBeNull();
    expect(single).toHaveLength(4);
    expect(single![0]).toMatchObject({ index: 0, startSec: 0, durationSec: 300 });
    expect(single![3]).toMatchObject({ index: 3, startSec: 900, durationSec: undefined });

    // Multi-file book with tracks shorter than 2*minChunk encodes 1 chunk per track
    const multi = planOpusEncodingChunks(
      [
        { absPath: '/01.mp3', durationSec: 400 },
        { absPath: '/02.mp3', durationSec: 500 },
      ],
      900,
      4
    );
    expect(multi).not.toBeNull();
    expect(multi).toHaveLength(2);
    expect(multi![0]).toMatchObject({ index: 0, inputPath: '/01.mp3' });
    expect(multi![0]?.startSec).toBeUndefined();
    expect(multi![0]?.durationSec).toBeUndefined();
    expect(multi![1]).toMatchObject({ index: 1, inputPath: '/02.mp3' });

    // Multi-file book with fewer tracks than workers splits long tracks across workers
    const multiLong = planOpusEncodingChunks(
      [
        { absPath: '/part1.mp3', durationSec: 3600 },
        { absPath: '/part2.mp3', durationSec: 3600 },
      ],
      7200,
      8
    );
    expect(multiLong).not.toBeNull();
    expect(multiLong).toHaveLength(8);
    expect(multiLong![0]).toMatchObject({ index: 0, inputPath: '/part1.mp3', startSec: 0 });
    expect(multiLong![3]).toMatchObject({
      index: 3,
      inputPath: '/part1.mp3',
      durationSec: undefined,
    });
    expect(multiLong![4]).toMatchObject({ index: 4, inputPath: '/part2.mp3', startSec: 0 });
  });

  test('runParallelOpusEncode supports parallel AAC (m4b) encoding with chapters', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'audiobook-parallel-aac-'));
    try {
      const inputPath = join(dir, 'source.mp3');
      const gen = Bun.spawnSync([
        'ffmpeg',
        '-y',
        '-f',
        'lavfi',
        '-i',
        'sine=frequency=440:duration=4',
        '-ac',
        '1',
        '-ar',
        '44100',
        '-c:a',
        'libmp3lame',
        '-b:a',
        '64k',
        inputPath,
      ]);
      expect(gen.exitCode).toBe(0);

      const metaPath = join(dir, 'ffmetadata.txt');
      writeFileSync(
        metaPath,
        buildFfmetadata({ title: 'Parallel AAC Book', author: 'Test Author' }, [
          { title: 'Chapter 1', startSec: 0, endSec: 2 },
          { title: 'Chapter 2', startSec: 2, endSec: 4 },
        ]),
        'utf8'
      );

      const chunks = planOpusEncodingChunks([{ absPath: inputPath, durationSec: 4 }], 4, 2, {
        minTotalDurationSec: 2,
        minChunkDurationSec: 1,
      });
      expect(chunks).not.toBeNull();
      expect(chunks).toHaveLength(2);

      const tempOutPath = join(dir, 'output.m4b');
      await runParallelOpusEncode({
        chunks: chunks!,
        workers: 2,
        codecArgs: buildAudioCodecArgs({ format: 'm4b', bitrate: '64k', omitFaststart: true }),
        metaPath,
        workDir: dir,
        tempOutPath,
        totalDurationSec: 4,
        omitFaststart: true,
      });

      const probed = await probeAudioFile(tempOutPath);
      expect(probed.codec).toBe('aac');
      expect(probed.durationSec).toBeGreaterThan(3.5);
      expect(probed.durationSec).toBeLessThan(4.5);
      expect(probed.chapters.length).toBe(2);
      expect(probed.chapters[0]?.title).toBe('Chapter 1');
      expect(probed.chapters[1]?.title).toBe('Chapter 2');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('runParallelOpusEncode produces valid concatenated Opus with metadata and chapters', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'audiobook-parallel-opus-'));
    try {
      const inputPath = join(dir, 'source.m4a');
      const gen = Bun.spawnSync([
        'ffmpeg',
        '-y',
        '-f',
        'lavfi',
        '-i',
        'sine=frequency=440:duration=4',
        '-ac',
        '1',
        '-ar',
        '48000',
        '-c:a',
        'aac',
        '-b:a',
        '64k',
        inputPath,
      ]);
      expect(gen.exitCode).toBe(0);

      const metaPath = join(dir, 'ffmetadata.txt');
      writeFileSync(
        metaPath,
        buildFfmetadata({ title: 'Parallel Book', author: 'Test Author' }, [
          { title: 'Part 1', startSec: 0, endSec: 2 },
          { title: 'Part 2', startSec: 2, endSec: 4 },
        ]),
        'utf8'
      );

      const chunks = planOpusEncodingChunks([{ absPath: inputPath, durationSec: 4 }], 4, 2, {
        minTotalDurationSec: 2,
        minChunkDurationSec: 1,
      });
      expect(chunks).not.toBeNull();
      expect(chunks).toHaveLength(2);

      const tempOutPath = join(dir, 'output.m4b');
      const progressValues: number[] = [];
      const telemetryUpdates: ParallelOpusProgressUpdate[] = [];
      await runParallelOpusEncode({
        chunks: chunks!,
        workers: 2,
        codecArgs: buildAudioCodecArgs({ format: 'opus', bitrate: '32k', mono: true }),
        metaPath,
        workDir: dir,
        tempOutPath,
        totalDurationSec: 4,
        onProgress: (f) => progressValues.push(f),
        onTelemetry: (u) => telemetryUpdates.push(u),
      });

      const probed = await probeAudioFile(tempOutPath);
      expect(probed.codec).toBe('opus');
      expect(probed.durationSec).toBeGreaterThan(3.5);
      expect(probed.durationSec).toBeLessThan(4.5);
      expect(probed.chapters.length).toBe(2);
      expect(probed.chapters[0]?.title).toBe('Part 1');
      expect(probed.chapters[1]?.title).toBe('Part 2');
      expect(progressValues.length).toBeGreaterThan(0);
      expect(telemetryUpdates.some((u) => u.phase === 'encoding' && u.totalChunks === 2)).toBe(
        true
      );
      expect(
        telemetryUpdates.some(
          (u) => u.phase === 'muxing' && u.completedChunks === 2 && (u.outputBytes ?? 0) > 0
        )
      ).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('probeAudioFile extracts channels, channelLayout, and sampleRate for mono and stereo', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'audiobook-probe-ch-'));
    try {
      const monoPath = join(dir, 'mono.m4a');
      const stereoPath = join(dir, 'stereo.m4a');

      const makeClip = (outPath: string, channels: number) =>
        Bun.spawnSync([
          'ffmpeg',
          '-y',
          '-f',
          'lavfi',
          '-i',
          `sine=frequency=440:duration=0.5`,
          '-ac',
          String(channels),
          '-ar',
          '44100',
          '-c:a',
          'aac',
          '-b:a',
          '64k',
          outPath,
        ]);

      const r1 = makeClip(monoPath, 1);
      const r2 = makeClip(stereoPath, 2);
      expect(r1.exitCode).toBe(0);
      expect(r2.exitCode).toBe(0);

      const monoProbe = await probeAudioFile(monoPath);
      expect(monoProbe.channels).toBe(1);
      expect(monoProbe.channelLayout).toBe('mono');
      expect(monoProbe.sampleRate).toBe(44100);

      const stereoProbe = await probeAudioFile(stereoPath);
      expect(stereoProbe.channels).toBe(2);
      expect(stereoProbe.channelLayout).toBe('stereo');
      expect(stereoProbe.sampleRate).toBe(44100);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('convertBookAudio orders merged chapters by track order when each track has chapterIndex 0', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'audiobook-convert-ch-order-'));
    const conn = createDatabase(':memory:');
    try {
      runMigrations(conn.db);
      const bookDir = join(dir, 'Sky World');
      mkdirSync(bookDir, { recursive: true });

      const partFiles = ['part-001.m4b', 'part-002.m4b', 'part-003.m4b'];
      for (const name of partFiles) {
        const res = Bun.spawnSync([
          'ffmpeg',
          '-y',
          '-f',
          'lavfi',
          '-i',
          'sine=frequency=440:duration=1',
          '-ac',
          '1',
          '-ar',
          '44100',
          '-c:a',
          'aac',
          '-b:a',
          '64k',
          '-f',
          'mp4',
          join(bookDir, name),
        ]);
        expect(res.exitCode).toBe(0);
      }

      const now = new Date().toISOString();
      const mtimeMs = Date.now();
      conn.db
        .insert(libraries)
        .values({ id: 'lib-1', name: 'SciFi', createdAt: now, updatedAt: now })
        .run();
      conn.db
        .insert(libraryFolders)
        .values({ id: 'folder-1', libraryId: 'lib-1', fullPath: dir, createdAt: now })
        .run();
      const totalBytes = partFiles.reduce((sum, f) => sum + statSync(join(bookDir, f)).size, 0);
      conn.db
        .insert(books)
        .values({
          id: 'book-1',
          libraryId: 'lib-1',
          folderId: 'folder-1',
          relativePath: 'Sky World',
          title: 'Sky World',
          durationSec: 3,
          createdAt: now,
          updatedAt: now,
        })
        .run();
      conn.db
        .insert(bookVersions)
        .values({
          id: 'ver-1',
          bookId: 'book-1',
          label: 'Original',
          format: 'm4b',
          isPrimary: true,
          trackCount: partFiles.length,
          durationSec: 3,
          totalSizeBytes: totalBytes,
          createdAt: now,
          updatedAt: now,
        })
        .run();

      const trackIds = ['track-1', 'track-2', 'track-3'];
      for (let i = 0; i < partFiles.length; i++) {
        const fname = partFiles[i]!;
        const fpath = join(bookDir, fname);
        conn.db
          .insert(tracks)
          .values({
            id: trackIds[i]!,
            bookId: 'book-1',
            versionId: 'ver-1',
            trackIndex: i,
            filename: fname,
            relativePath: `Sky World/${fname}`,
            durationSec: 1,
            sizeBytes: statSync(fpath).size,
            mtimeMs,
            fingerprint: `fp-${i}`,
            mimeType: 'audio/mp4',
            codec: 'aac',
            createdAt: now,
            updatedAt: now,
          })
          .run();
      }

      // Insert per-track chapters all with chapterIndex = 0 in scrambled order
      conn.db
        .insert(chapters)
        .values([
          {
            id: 'ch-3',
            bookId: 'book-1',
            trackId: 'track-3',
            chapterIndex: 0,
            title: 'Chapter 003',
            startSec: 0,
            endSec: 1,
          },
          {
            id: 'ch-1',
            bookId: 'book-1',
            trackId: 'track-1',
            chapterIndex: 0,
            title: 'Chapter 001',
            startSec: 0,
            endSec: 1,
          },
          {
            id: 'ch-2',
            bookId: 'book-1',
            trackId: 'track-2',
            chapterIndex: 0,
            title: 'Chapter 002',
            startSec: 0,
            endSec: 1,
          },
        ])
        .run();

      const result = await convertBookAudio(conn.db, 'book-1', {
        format: 'opus',
        bitrate: '32k',
        mono: true,
        originalHandling: 'recycle',
      });

      const newTracks = conn.db
        .select()
        .from(tracks)
        .where(eq(tracks.versionId, result.versionId))
        .all();
      expect(newTracks).toHaveLength(1);

      const newChapters = conn.db
        .select()
        .from(chapters)
        .where(eq(chapters.trackId, newTracks[0]!.id))
        .orderBy(asc(chapters.chapterIndex))
        .all();

      expect(newChapters.map((c) => c.title)).toEqual([
        'Chapter 001',
        'Chapter 002',
        'Chapter 003',
      ]);
      expect(newChapters[0]!.startSec).toBeLessThan(newChapters[1]!.startSec);
      expect(newChapters[1]!.startSec).toBeLessThan(newChapters[2]!.startSec);
      for (const ch of newChapters) {
        expect(ch.endSec - ch.startSec).toBeGreaterThan(0.5);
      }
    } finally {
      conn.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('convertBookAudio normalizes truncated endSec and drops out-of-range chapters', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'audiobook-convert-ch-norm-'));
    const conn = createDatabase(':memory:');
    try {
      runMigrations(conn.db);
      const bookDir = join(dir, 'Norm Book');
      mkdirSync(bookDir, { recursive: true });

      const partFiles = ['part-001.m4b', 'part-002.m4b'];
      for (const name of partFiles) {
        const res = Bun.spawnSync([
          'ffmpeg',
          '-y',
          '-f',
          'lavfi',
          '-i',
          'sine=frequency=440:duration=2',
          '-ac',
          '1',
          '-ar',
          '44100',
          '-c:a',
          'aac',
          '-b:a',
          '64k',
          '-f',
          'mp4',
          join(bookDir, name),
        ]);
        expect(res.exitCode).toBe(0);
      }

      const now = new Date().toISOString();
      const mtimeMs = Date.now();
      conn.db
        .insert(libraries)
        .values({ id: 'lib-1', name: 'SciFi', createdAt: now, updatedAt: now })
        .run();
      conn.db
        .insert(libraryFolders)
        .values({ id: 'folder-1', libraryId: 'lib-1', fullPath: dir, createdAt: now })
        .run();
      const totalBytes = partFiles.reduce((sum, f) => sum + statSync(join(bookDir, f)).size, 0);
      conn.db
        .insert(books)
        .values({
          id: 'book-1',
          libraryId: 'lib-1',
          folderId: 'folder-1',
          relativePath: 'Norm Book',
          title: 'Norm Book',
          durationSec: 4,
          createdAt: now,
          updatedAt: now,
        })
        .run();
      conn.db
        .insert(bookVersions)
        .values({
          id: 'ver-1',
          bookId: 'book-1',
          label: 'Original',
          format: 'm4b',
          isPrimary: true,
          trackCount: partFiles.length,
          durationSec: 4,
          totalSizeBytes: totalBytes,
          createdAt: now,
          updatedAt: now,
        })
        .run();

      for (let i = 0; i < partFiles.length; i++) {
        const fname = partFiles[i]!;
        const fpath = join(bookDir, fname);
        conn.db
          .insert(tracks)
          .values({
            id: `track-${i + 1}`,
            bookId: 'book-1',
            versionId: 'ver-1',
            trackIndex: i,
            filename: fname,
            relativePath: `Norm Book/${fname}`,
            durationSec: 2,
            sizeBytes: statSync(fpath).size,
            mtimeMs,
            fingerprint: `fp-${i + 1}`,
            mimeType: 'audio/mp4',
            codec: 'aac',
            createdAt: now,
            updatedAt: now,
          })
          .run();
      }

      conn.db
        .insert(chapters)
        .values([
          {
            id: 'ch-1',
            bookId: 'book-1',
            trackId: 'track-1',
            chapterIndex: 0,
            title: 'Truncated First',
            startSec: 0,
            endSec: 0.2,
          },
          {
            id: 'ch-2',
            bookId: 'book-1',
            trackId: 'track-2',
            chapterIndex: 0,
            title: 'Second',
            startSec: 0,
            endSec: 1,
          },
          {
            id: 'ch-ghost',
            bookId: 'book-1',
            trackId: 'track-2',
            chapterIndex: 1,
            title: 'Past End Ghost',
            startSec: 5,
            endSec: 10,
          },
        ])
        .run();

      const result = await convertBookAudio(conn.db, 'book-1', {
        format: 'opus',
        bitrate: '32k',
        mono: true,
        originalHandling: 'recycle',
      });

      const newTracks = conn.db
        .select()
        .from(tracks)
        .where(eq(tracks.versionId, result.versionId))
        .all();
      const newChapters = conn.db
        .select()
        .from(chapters)
        .where(eq(chapters.trackId, newTracks[0]!.id))
        .orderBy(asc(chapters.chapterIndex))
        .all();

      expect(newChapters.map((c) => c.title)).toEqual(['Truncated First', 'Second']);
      expect(newChapters[0]!.startSec).toBeCloseTo(0, 1);
      expect(newChapters[0]!.endSec).toBeCloseTo(2, 1);
      expect(newChapters[1]!.startSec).toBeCloseTo(2, 1);
      expect(newChapters[1]!.endSec).toBeCloseTo(4, 1);
    } finally {
      conn.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('convertBookAudio preserves organized status when merging multi-track series book', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'audiobook-convert-org-name-'));
    const conn = createDatabase(':memory:');
    try {
      runMigrations(conn.db);
      const bookRelDir = 'Craig Alanson/Expeditionary Force/01 - Columbus Day';
      const bookDir = join(dir, bookRelDir);
      mkdirSync(bookDir, { recursive: true });

      const partFiles = ['01 - Columbus Day - Part 01.m4b', '01 - Columbus Day - Part 02.m4b'];
      for (const name of partFiles) {
        const res = Bun.spawnSync([
          'ffmpeg',
          '-y',
          '-f',
          'lavfi',
          '-i',
          'sine=frequency=440:duration=1',
          '-ac',
          '1',
          '-ar',
          '44100',
          '-c:a',
          'aac',
          '-b:a',
          '64k',
          '-f',
          'mp4',
          join(bookDir, name),
        ]);
        expect(res.exitCode).toBe(0);
      }

      const now = new Date().toISOString();
      const mtimeMs = Date.now();
      conn.db
        .insert(libraries)
        .values({
          id: 'lib-1',
          name: 'SciFi',
          organizationConfigJson: JSON.stringify({
            renameAudioFiles: true,
            seriesFolderTemplate: '{author}/{series}/{series_index} - {title}',
            singleFileTemplate: '{parent_folder}',
            multiFileTemplate: '{parent_folder} - Part {track_number}',
          }),
          createdAt: now,
          updatedAt: now,
        })
        .run();
      conn.db
        .insert(libraryFolders)
        .values({ id: 'folder-1', libraryId: 'lib-1', fullPath: dir, createdAt: now })
        .run();
      const totalBytes = partFiles.reduce((sum, f) => sum + statSync(join(bookDir, f)).size, 0);
      conn.db
        .insert(books)
        .values({
          id: 'book-1',
          libraryId: 'lib-1',
          folderId: 'folder-1',
          relativePath: bookRelDir,
          title: 'Columbus Day',
          author: 'Craig Alanson',
          series: 'Expeditionary Force',
          seriesIndex: '1',
          durationSec: 2,
          createdAt: now,
          updatedAt: now,
        })
        .run();
      conn.db
        .insert(bookVersions)
        .values({
          id: 'ver-1',
          bookId: 'book-1',
          label: 'Original',
          format: 'm4b',
          isPrimary: true,
          trackCount: partFiles.length,
          durationSec: 2,
          totalSizeBytes: totalBytes,
          createdAt: now,
          updatedAt: now,
        })
        .run();

      for (let i = 0; i < partFiles.length; i++) {
        const fname = partFiles[i]!;
        const fpath = join(bookDir, fname);
        conn.db
          .insert(tracks)
          .values({
            id: `track-${i + 1}`,
            bookId: 'book-1',
            versionId: 'ver-1',
            trackIndex: i,
            filename: fname,
            relativePath: `${bookRelDir}/${fname}`,
            durationSec: 1,
            sizeBytes: statSync(fpath).size,
            mtimeMs,
            fingerprint: `fp-${i}`,
            mimeType: 'audio/mp4',
            codec: 'aac',
            createdAt: now,
            updatedAt: now,
          })
          .run();
      }

      const bookBefore = conn.db.select().from(books).where(eq(books.id, 'book-1')).get()!;
      expect(evaluateBooksOrganizationStatus(conn.db, [bookBefore]).get('book-1')).toBe(true);

      const result = await convertBookAudio(conn.db, 'book-1', {
        format: 'opus',
        bitrate: '32k',
        mono: true,
        originalHandling: 'recycle',
      });

      const newTracks = conn.db
        .select()
        .from(tracks)
        .where(eq(tracks.versionId, result.versionId))
        .all();
      expect(newTracks).toHaveLength(1);
      expect(newTracks[0]!.filename).toBe('01 - Columbus Day.m4b');
      expect(newTracks[0]!.relativePath).toBe(`${bookRelDir}/01 - Columbus Day.m4b`);

      const bookAfter = conn.db.select().from(books).where(eq(books.id, 'book-1')).get()!;
      expect(evaluateBooksOrganizationStatus(conn.db, [bookAfter]).get('book-1')).toBe(true);
    } finally {
      conn.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('convertBookAudio falls back to book title when renameAudioFiles is disabled', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'audiobook-convert-no-rename-'));
    const conn = createDatabase(':memory:');
    try {
      runMigrations(conn.db);
      const bookRelDir = 'Craig Alanson/Expeditionary Force/01 - Columbus Day';
      const bookDir = join(dir, bookRelDir);
      mkdirSync(bookDir, { recursive: true });

      const partFiles = ['part-01.m4b', 'part-02.m4b'];
      for (const name of partFiles) {
        const res = Bun.spawnSync([
          'ffmpeg',
          '-y',
          '-f',
          'lavfi',
          '-i',
          'sine=frequency=440:duration=1',
          '-ac',
          '1',
          '-ar',
          '44100',
          '-c:a',
          'aac',
          '-b:a',
          '64k',
          '-f',
          'mp4',
          join(bookDir, name),
        ]);
        expect(res.exitCode).toBe(0);
      }

      const now = new Date().toISOString();
      const mtimeMs = Date.now();
      conn.db
        .insert(libraries)
        .values({
          id: 'lib-1',
          name: 'SciFi',
          organizationConfigJson: JSON.stringify({
            renameAudioFiles: false,
            seriesFolderTemplate: '{author}/{series}/{series_index} - {title}',
            singleFileTemplate: '{parent_folder}',
          }),
          createdAt: now,
          updatedAt: now,
        })
        .run();
      conn.db
        .insert(libraryFolders)
        .values({ id: 'folder-1', libraryId: 'lib-1', fullPath: dir, createdAt: now })
        .run();
      const totalBytes = partFiles.reduce((sum, f) => sum + statSync(join(bookDir, f)).size, 0);
      conn.db
        .insert(books)
        .values({
          id: 'book-1',
          libraryId: 'lib-1',
          folderId: 'folder-1',
          relativePath: bookRelDir,
          title: 'Columbus Day',
          author: 'Craig Alanson',
          series: 'Expeditionary Force',
          seriesIndex: '1',
          durationSec: 2,
          createdAt: now,
          updatedAt: now,
        })
        .run();
      conn.db
        .insert(bookVersions)
        .values({
          id: 'ver-1',
          bookId: 'book-1',
          label: 'Original',
          format: 'm4b',
          isPrimary: true,
          trackCount: partFiles.length,
          durationSec: 2,
          totalSizeBytes: totalBytes,
          createdAt: now,
          updatedAt: now,
        })
        .run();

      for (let i = 0; i < partFiles.length; i++) {
        const fname = partFiles[i]!;
        const fpath = join(bookDir, fname);
        conn.db
          .insert(tracks)
          .values({
            id: `track-${i + 1}`,
            bookId: 'book-1',
            versionId: 'ver-1',
            trackIndex: i,
            filename: fname,
            relativePath: `${bookRelDir}/${fname}`,
            durationSec: 1,
            sizeBytes: statSync(fpath).size,
            mtimeMs,
            fingerprint: `fp-${i}`,
            mimeType: 'audio/mp4',
            codec: 'aac',
            createdAt: now,
            updatedAt: now,
          })
          .run();
      }

      const result = await convertBookAudio(conn.db, 'book-1', {
        format: 'm4b',
        bitrate: 'auto',
        originalHandling: 'recycle',
      });

      const newTracks = conn.db
        .select()
        .from(tracks)
        .where(eq(tracks.versionId, result.versionId))
        .all();
      expect(newTracks).toHaveLength(1);
      expect(newTracks[0]!.filename).toBe('Columbus Day.m4b');

      const expectedMtimeMs = Math.trunc(statSync(join(dir, result.outputRelativePath)).mtimeMs);
      expect(newTracks[0]!.mtimeMs).toBe(expectedMtimeMs);
      const updatedBook = conn.db.select().from(books).where(eq(books.id, 'book-1')).get();
      expect(updatedBook?.fileMetadataJson).toBeTruthy();
      expect((JSON.parse(updatedBook!.fileMetadataJson!) as { mtimeMs: number }).mtimeMs).toBe(
        expectedMtimeMs
      );
    } finally {
      conn.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('convertBookAudio clamps single out-of-range chapter startSec and endSec to totalDurationSec', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'audiobook-convert-clamp-'));
    const conn = createDatabase(':memory:');
    try {
      runMigrations(conn.db);
      const bookDir = join(dir, 'ClampBook');
      mkdirSync(bookDir, { recursive: true });
      const srcPath = join(bookDir, 'book.m4b');
      const res = Bun.spawnSync([
        'ffmpeg',
        '-y',
        '-f',
        'lavfi',
        '-i',
        'sine=frequency=440:duration=2',
        '-ac',
        '1',
        '-ar',
        '44100',
        '-c:a',
        'aac',
        '-b:a',
        '64k',
        '-f',
        'mp4',
        srcPath,
      ]);
      expect(res.exitCode).toBe(0);

      const now = new Date().toISOString();
      conn.db
        .insert(libraries)
        .values({ id: 'lib-1', name: 'Main', createdAt: now, updatedAt: now })
        .run();
      conn.db
        .insert(libraryFolders)
        .values({ id: 'folder-1', libraryId: 'lib-1', fullPath: dir, createdAt: now })
        .run();
      conn.db
        .insert(books)
        .values({
          id: 'book-1',
          libraryId: 'lib-1',
          folderId: 'folder-1',
          title: 'Clamp Test',
          relativePath: 'ClampBook',
          durationSec: 2,
          isSingleFile: true,
          createdAt: now,
          updatedAt: now,
        })
        .run();
      conn.db
        .insert(bookVersions)
        .values({
          id: 'ver-1',
          bookId: 'book-1',
          label: 'AAC',
          format: 'm4b',
          isPrimary: true,
          durationSec: 2,
          trackCount: 1,
          totalSizeBytes: statSync(srcPath).size,
          createdAt: now,
          updatedAt: now,
        })
        .run();
      conn.db
        .insert(tracks)
        .values({
          id: 'track-1',
          bookId: 'book-1',
          versionId: 'ver-1',
          trackIndex: 0,
          filename: 'book.m4b',
          relativePath: 'ClampBook/book.m4b',
          durationSec: 2,
          sizeBytes: statSync(srcPath).size,
          mtimeMs: Math.trunc(statSync(srcPath).mtimeMs),
          fingerprint: 'fp-1',
          mimeType: 'audio/mp4',
          codec: 'aac',
          createdAt: now,
          updatedAt: now,
        })
        .run();
      conn.db
        .insert(chapters)
        .values({
          id: 'ch-over',
          bookId: 'book-1',
          trackId: 'track-1',
          chapterIndex: 0,
          title: 'Overlong Chapter',
          startSec: 99,
          endSec: 150,
        })
        .run();

      const result = await convertBookAudio(conn.db, 'book-1', {
        format: 'opus',
        bitrate: '32k',
        mono: true,
        originalHandling: 'recycle',
      });
      const newTracks = conn.db
        .select()
        .from(tracks)
        .where(eq(tracks.versionId, result.versionId))
        .all();
      const newChapters = conn.db
        .select()
        .from(chapters)
        .where(eq(chapters.trackId, newTracks[0]!.id))
        .all();
      expect(newChapters).toHaveLength(1);
      expect(newChapters[0]!.startSec).toBeLessThanOrEqual(2.05);
      expect(newChapters[0]!.endSec).toBeLessThanOrEqual(2.05);
    } finally {
      conn.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
