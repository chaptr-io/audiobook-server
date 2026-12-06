import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

async function runFfmpeg(args: string[]): Promise<void> {
  const proc = Bun.spawn(['ffmpeg', '-y', '-v', 'error', ...args], {
    stdout: 'pipe',
    stderr: 'pipe',
  });
  const [stderr, code] = await Promise.all([
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  if (code !== 0) {
    throw new Error(`ffmpeg fixture generation failed (exit ${code}): ${stderr}`);
  }
}

export async function createCoverImage(destPath: string, color = 'blue'): Promise<void> {
  mkdirSync(dirname(destPath), { recursive: true });
  await runFfmpeg([
    '-f',
    'lavfi',
    '-i',
    `color=c=${color}:s=300x300:d=1`,
    '-frames:v',
    '1',
    destPath,
  ]);
}

export async function createMp3Fixture(
  destPath: string,
  opts: {
    durationSec?: number;
    frequency?: number;
    title?: string;
    album?: string;
    artist?: string;
    track?: string;
    disc?: string;
  } = {}
): Promise<void> {
  mkdirSync(dirname(destPath), { recursive: true });
  const duration = opts.durationSec ?? 1.5;
  const freq = opts.frequency ?? 440;
  const args = [
    '-f',
    'lavfi',
    '-i',
    `sine=frequency=${freq}:duration=${duration}`,
    '-c:a',
    'libmp3lame',
    '-b:a',
    '64k',
  ];
  if (opts.title) args.push('-metadata', `title=${opts.title}`);
  if (opts.album) args.push('-metadata', `album=${opts.album}`);
  if (opts.artist) args.push('-metadata', `artist=${opts.artist}`);
  if (opts.track) args.push('-metadata', `track=${opts.track}`);
  if (opts.disc) args.push('-metadata', `disc=${opts.disc}`);
  args.push(destPath);
  await runFfmpeg(args);
}

export async function createM4aFixture(
  destPath: string,
  opts: {
    durationSec?: number;
    frequency?: number;
    title?: string;
    artist?: string;
  } = {}
): Promise<void> {
  mkdirSync(dirname(destPath), { recursive: true });
  const duration = opts.durationSec ?? 1.5;
  const freq = opts.frequency ?? 520;
  const args = [
    '-f',
    'lavfi',
    '-i',
    `sine=frequency=${freq}:duration=${duration}`,
    '-c:a',
    'aac',
    '-b:a',
    '64k',
  ];
  if (opts.title) args.push('-metadata', `title=${opts.title}`);
  if (opts.artist) args.push('-metadata', `artist=${opts.artist}`);
  args.push(destPath);
  await runFfmpeg(args);
}

export async function createM4bWithChaptersAndCover(
  destPath: string,
  tempDir: string,
  opts: {
    title: string;
    artist: string;
    chapters: Array<{ title: string; startMs: number; endMs: number }>;
    includeCover?: boolean;
  }
): Promise<void> {
  mkdirSync(dirname(destPath), { recursive: true });
  const totalSec = Math.max(
    2,
    Math.ceil(Math.max(...opts.chapters.map((c) => c.endMs)) / 1000)
  );

  const metaLines = [
    ';FFMETADATA1',
    `title=${opts.title}`,
    `album=${opts.title}`,
    `artist=${opts.artist}`,
  ];
  for (const ch of opts.chapters) {
    metaLines.push(
      '[CHAPTER]',
      'TIMEBASE=1/1000',
      `START=${ch.startMs}`,
      `END=${ch.endMs}`,
      `title=${ch.title}`
    );
  }
  const metaPath = join(tempDir, `meta-${Date.now()}-${Math.random().toString(36).slice(2)}.txt`);
  writeFileSync(metaPath, `${metaLines.join('\n')}\n`, 'utf8');

  const args: string[] = [
    '-f',
    'lavfi',
    '-i',
    `sine=frequency=330:duration=${totalSec}`,
    '-i',
    metaPath,
  ];

  if (opts.includeCover) {
    const coverPath = join(tempDir, `cover-${Date.now()}-${Math.random().toString(36).slice(2)}.jpg`);
    await createCoverImage(coverPath, 'crimson');
    args.push(
      '-i',
      coverPath,
      '-map',
      '0:a',
      '-map',
      '2:v',
      '-map_metadata',
      '1',
      '-map_chapters',
      '1',
      '-c:a',
      'aac',
      '-b:a',
      '64k',
      '-c:v',
      'mjpeg',
      '-disposition:v:0',
      'attached_pic',
      '-f',
      'ipod',
      destPath
    );
  } else {
    args.push(
      '-map',
      '0:a',
      '-map_metadata',
      '1',
      '-map_chapters',
      '1',
      '-c:a',
      'aac',
      '-b:a',
      '64k',
      '-f',
      'ipod',
      destPath
    );
  }

  await runFfmpeg(args);
}
