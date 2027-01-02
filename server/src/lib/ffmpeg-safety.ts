import { isRealPathInsideAnyRoot } from './path-safety';

/**
 * Input protocol whitelist arguments for local-file FFmpeg/FFprobe invocations (`F-03`).
 * Prevents disguised playlists/manifests (HLS `#EXTM3U`, DASH, SDP, `http://`, `concat:`)
 * from triggering arbitrary network requests or cross-library reads.
 */
export const FFMPEG_FILE_PROTOCOL_ARGS = ['-protocol_whitelist', 'file'] as const;
export const FFMPEG_FILE_PIPE_PROTOCOL_ARGS = ['-protocol_whitelist', 'file,pipe'] as const;

/**
 * Validates a path before writing it into an FFmpeg concat demuxer list (`-f concat -safe 0`).
 * Rejects CR/LF/NUL control characters that would break out of `file '...'` lines, and
 * optionally verifies realpath containment inside `allowedRoots`.
 */
export function assertSafeConcatPath(absPath: string, allowedRoots?: readonly string[]): string {
  if (!absPath || /[\r\n\0]/.test(absPath)) {
    throw new Error('Unsafe path rejected for FFmpeg concat list (contains newline or NUL byte)');
  }
  if (allowedRoots && allowedRoots.length > 0) {
    if (!isRealPathInsideAnyRoot(allowedRoots, absPath)) {
      throw new Error(`Concat entry escapes allowed root directory: ${absPath}`);
    }
  }
  return absPath;
}
