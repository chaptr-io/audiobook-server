import type { Context } from 'hono';

export interface ByteRange {
  start: number;
  end: number;
}

/**
 * Parses a single-range HTTP Range header per RFC 9110.
 * Returns:
 * - null if no Range header
 * - 'invalid' if malformed or unsatisfiable (should return 416)
 * - { start, end } inclusive byte offsets
 */
export function parseRangeHeader(
  rangeHeader: string | undefined,
  fileSize: number
): ByteRange | 'invalid' | null {
  if (!rangeHeader) return null;
  if (fileSize <= 0) return 'invalid';

  const trimmed = rangeHeader.trim();
  if (!trimmed.toLowerCase().startsWith('bytes=')) {
    return 'invalid';
  }

  const spec = trimmed.slice(6).trim();
  // Reject multi-range for now (audio players send single ranges)
  if (!spec || spec.includes(',')) {
    return 'invalid';
  }

  const dashIdx = spec.indexOf('-');
  if (dashIdx === -1) return 'invalid';

  const startStr = spec.slice(0, dashIdx).trim();
  const endStr = spec.slice(dashIdx + 1).trim();

  if (startStr === '' && endStr === '') {
    return 'invalid';
  }

  // Suffix range: bytes=-500 (last 500 bytes)
  if (startStr === '') {
    if (!/^\d+$/.test(endStr)) return 'invalid';
    const suffixLen = Number.parseInt(endStr, 10);
    if (!Number.isFinite(suffixLen) || suffixLen <= 0) return 'invalid';
    const start = Math.max(0, fileSize - suffixLen);
    return { start, end: fileSize - 1 };
  }

  if (!/^\d+$/.test(startStr)) return 'invalid';
  const start = Number.parseInt(startStr, 10);
  if (!Number.isFinite(start) || start >= fileSize) {
    return 'invalid';
  }

  // Open-ended range: bytes=100-
  if (endStr === '') {
    return { start, end: fileSize - 1 };
  }

  if (!/^\d+$/.test(endStr)) return 'invalid';
  const requestedEnd = Number.parseInt(endStr, 10);
  if (!Number.isFinite(requestedEnd) || requestedEnd < start) {
    return 'invalid';
  }

  const end = Math.min(requestedEnd, fileSize - 1);
  return { start, end };
}

export function buildContentDisposition(type: 'inline' | 'attachment', filename: string): string {
  const asciiSafe =
    filename
      .replace(/[^\x20-\x7e]/g, '_')
      .replace(/["\\]/g, '_')
      .trim() || 'download';
  const encodedName = encodeURIComponent(filename).replace(
    /[!'()*]/g,
    (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`
  );
  return `${type}; filename="${asciiSafe}"; filename*=UTF-8''${encodedName}`;
}

export function buildAttachmentDisposition(filename: string): string {
  return buildContentDisposition('attachment', filename);
}

export async function serveAudioFile(
  c: Context,
  options: {
    filePath: string;
    mimeType: string;
    etag: string;
    lastModifiedMs: number;
    filename: string;
    download?: boolean;
  }
): Promise<Response> {
  const file = Bun.file(options.filePath);
  if (!(await file.exists())) {
    return c.json({ error: 'Audio file not found on disk' }, 404);
  }

  const fileSize = file.size;
  const lastModified = new Date(options.lastModifiedMs).toUTCString();
  const baseHeaders: Record<string, string> = {
    'Content-Type': options.mimeType,
    'Accept-Ranges': 'bytes',
    ETag: options.etag,
    'Last-Modified': lastModified,
    'Cache-Control': 'private, max-age=0, must-revalidate',
  };

  if (options.download) {
    baseHeaders['Content-Disposition'] = buildAttachmentDisposition(options.filename);
  }

  const ifNoneMatch = c.req.header('if-none-match');
  if (ifNoneMatch && ifNoneMatch === options.etag) {
    return new Response(null, { status: 304, headers: baseHeaders });
  }

  const isHead = c.req.method === 'HEAD';
  const rawRangeHeader = c.req.header('range');
  const ifRange = c.req.header('if-range')?.trim();
  const ifRangeMatches =
    !ifRange ||
    ifRange === options.etag ||
    (ifRange.length > 0 &&
      !ifRange.startsWith('"') &&
      !ifRange.startsWith('W/') &&
      ifRange === lastModified);
  const rangeHeader = ifRangeMatches ? rawRangeHeader : undefined;
  const parsedRange = parseRangeHeader(rangeHeader, fileSize);

  if (parsedRange === 'invalid') {
    return new Response(null, {
      status: 416,
      headers: {
        ...baseHeaders,
        'Content-Range': `bytes */${fileSize}`,
      },
    });
  }

  if (parsedRange !== null) {
    const { start, end } = parsedRange;
    const chunkSize = end - start + 1;
    const headers: Record<string, string> = {
      ...baseHeaders,
      'Content-Range': `bytes ${start}-${end}/${fileSize}`,
      'Content-Length': String(chunkSize),
    };

    if (isHead) {
      return new Response(null, { status: 206, headers });
    }

    return new Response(file.slice(start, end + 1), {
      status: 206,
      headers,
    });
  }

  const headers: Record<string, string> = {
    ...baseHeaders,
    'Content-Length': String(fileSize),
  };

  if (isHead) {
    return new Response(null, { status: 200, headers });
  }

  return new Response(file, { status: 200, headers });
}
