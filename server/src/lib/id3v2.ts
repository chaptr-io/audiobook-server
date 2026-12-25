import { type FileHandle, open } from 'node:fs/promises';

const MAX_TAG_BUFFER_BYTES = 32 * 1024 * 1024;
const MAX_TEXT_FRAME_BYTES = 512 * 1024;
const INITIAL_READ_BYTES = 64 * 1024;

/**
 * Standard ID3v2 text frames whose multi-value (null-separated) contents can be
 * truncated by ffprobe, mapped to the tag keys ffprobe emits.
 */
const STANDARD_TEXT_FRAME_KEYS: Record<
  string,
  { defaultKey: string; candidateLowerKeys: string[] }
> = {
  TCON: { defaultKey: 'genre', candidateLowerKeys: ['genre'] },
  TPE1: { defaultKey: 'artist', candidateLowerKeys: ['artist'] },
  TPE2: { defaultKey: 'album_artist', candidateLowerKeys: ['album_artist', 'albumartist'] },
  TCOM: { defaultKey: 'composer', candidateLowerKeys: ['composer'] },
  TPUB: { defaultKey: 'publisher', candidateLowerKeys: ['publisher', 'tpub'] },
  TLAN: { defaultKey: 'language', candidateLowerKeys: ['language', 'tlan'] },
  TIT1: { defaultKey: 'grouping', candidateLowerKeys: ['grouping'] },
  GRP1: { defaultKey: 'GRP1', candidateLowerKeys: ['grp1'] },
  TIT3: { defaultKey: 'TIT3', candidateLowerKeys: ['tit3', 'subtitle'] },
};

/**
 * Maps ID3v2.2 3-character frame IDs to their ID3v2.3/v2.4 4-character equivalents.
 */
const ID3V22_TO_V23_FRAME_ID: Record<string, string> = {
  TT2: 'TIT2',
  TT3: 'TIT3',
  TAL: 'TALB',
  TP1: 'TPE1',
  TP2: 'TPE2',
  TP3: 'TPE3',
  TCM: 'TCOM',
  TPB: 'TPUB',
  TCO: 'TCON',
  TLA: 'TLAN',
  TT1: 'TIT1',
  TRK: 'TRCK',
  TPA: 'TPOS',
  TYE: 'TYER',
  TDA: 'TDAT',
  TCR: 'TCOP',
  TEN: 'TENC',
  TSS: 'TSSE',
  TSA: 'TSOA',
  TSP: 'TSOP',
  TST: 'TSOT',
  TCP: 'TCMP',
  TXX: 'TXXX',
  COM: 'COMM',
  ULT: 'USLT',
  PIC: 'APIC',
  GP1: 'GRP1',
  MVN: 'MVNM',
  MVI: 'MVIN',
};

/**
 * Maps standard ID3v2.3/v2.4 text frame IDs to the tag key names ffprobe emits.
 * Unlisted T* / MV* frames keep their frame ID (matching ffprobe behavior).
 */
const ID3V2_FRAME_TO_FFPROBE_KEY: Record<string, string> = {
  TIT2: 'title',
  TIT3: 'TIT3',
  TALB: 'album',
  TPE1: 'artist',
  TPE2: 'album_artist',
  TPE3: 'performer',
  TCOM: 'composer',
  TPUB: 'publisher',
  TCON: 'genre',
  TLAN: 'language',
  TIT1: 'grouping',
  TRCK: 'track',
  TPOS: 'disc',
  TDRC: 'date',
  TYER: 'date',
  TCOP: 'copyright',
  TENC: 'encoded_by',
  TSSE: 'encoder',
  TSOA: 'album-sort',
  TSOP: 'artist-sort',
  TSOT: 'title-sort',
  TCMP: 'compilation',
};

/**
 * Standard ID3v1 numeric genre table (0..191) used to resolve legacy TCON values
 * such as "(101)" -> "Speech" or "(183)" -> "Audiobook".
 */
const ID3V1_GENRES: readonly string[] = [
  'Blues',
  'Classic Rock',
  'Country',
  'Dance',
  'Disco',
  'Funk',
  'Grunge',
  'Hip-Hop',
  'Jazz',
  'Metal',
  'New Age',
  'Oldies',
  'Other',
  'Pop',
  'R&B',
  'Rap',
  'Reggae',
  'Rock',
  'Techno',
  'Industrial',
  'Alternative',
  'Ska',
  'Death Metal',
  'Pranks',
  'Soundtrack',
  'Euro-Techno',
  'Ambient',
  'Trip-Hop',
  'Vocal',
  'Jazz+Funk',
  'Fusion',
  'Trance',
  'Classical',
  'Instrumental',
  'Acid',
  'House',
  'Game',
  'Sound Clip',
  'Gospel',
  'Noise',
  'AlternRock',
  'Bass',
  'Soul',
  'Punk',
  'Space',
  'Meditative',
  'Instrumental Pop',
  'Instrumental Rock',
  'Ethnic',
  'Gothic',
  'Darkwave',
  'Techno-Industrial',
  'Electronic',
  'Pop-Folk',
  'Eurodance',
  'Dream',
  'Southern Rock',
  'Comedy',
  'Cult',
  'Gangsta',
  'Top 40',
  'Christian Rap',
  'Pop/Funk',
  'Jungle',
  'Native American',
  'Cabaret',
  'New Wave',
  'Psychadelic',
  'Rave',
  'Showtunes',
  'Trailer',
  'Lo-Fi',
  'Tribal',
  'Acid Punk',
  'Acid Jazz',
  'Polka',
  'Retro',
  'Musical',
  'Rock & Roll',
  'Hard Rock',
  'Folk',
  'Folk-Rock',
  'National Folk',
  'Swing',
  'Fast Fusion',
  'Bebob',
  'Latin',
  'Revival',
  'Celtic',
  'Bluegrass',
  'Avantgarde',
  'Gothic Rock',
  'Progressive Rock',
  'Psychedelic Rock',
  'Symphonic Rock',
  'Slow Rock',
  'Big Band',
  'Chorus',
  'Easy Listening',
  'Acoustic',
  'Humour',
  'Speech',
  'Chanson',
  'Opera',
  'Chamber Music',
  'Sonata',
  'Symphony',
  'Booty Bass',
  'Primus',
  'Porn Groove',
  'Satire',
  'Slow Jam',
  'Club',
  'Tango',
  'Samba',
  'Folklore',
  'Ballad',
  'Power Ballad',
  'Rhythmic Soul',
  'Freestyle',
  'Duet',
  'Punk Rock',
  'Drum Solo',
  'A capella',
  'Euro-House',
  'Dance Hall',
  'Goa',
  'Drum & Bass',
  'Club-House',
  'Hardcore',
  'Terror',
  'Indie',
  'BritPop',
  'Negerpunk',
  'Polsk Punk',
  'Beat',
  'Christian Gangsta',
  'Heavy Metal',
  'Black Metal',
  'Crossover',
  'Contemporary C',
  'Christian Rock',
  'Merengue',
  'Salsa',
  'Thrash Metal',
  'Anime',
  'JPop',
  'Synthpop',
  'Abstract',
  'Art Rock',
  'Baroque',
  'Bhangra',
  'Big Beat',
  'Breakbeat',
  'Chillout',
  'Downtempo',
  'Dub',
  'EBM',
  'Eclectic',
  'Electro',
  'Electroclash',
  'Emo',
  'Experimental',
  'Garage',
  'Global',
  'IDM',
  'Illbient',
  'Industro-Goth',
  'Jam Band',
  'Krautrock',
  'Leftfield',
  'Lounge',
  'Math Rock',
  'New Romantic',
  'Nu-Breakz',
  'Post-Punk',
  'Post-Rock',
  'Psytrance',
  'Shoegaze',
  'Space Rock',
  'Trop Rock',
  'World Music',
  'Neoclassical',
  'Audiobook',
  'Audio Theatre',
  'Neue Deutsche Welle',
  'Podcast',
  'Indie Rock',
  'G-Funk',
  'Dubstep',
  'Garage Rock',
  'Psybient',
];

const IGNORED_PRIMARY_COMMENT_DESCS = new Set([
  'itunnorm',
  'itunsmpb',
  'itunpgap',
  'itunes_cddb_1',
  'itunes_cddb_ids',
]);

export interface Id3MultiValueTag {
  /** Preferred raw tag key name (e.g. "TAGS" or "genre"). */
  defaultKey: string;
  /** Lowercase ffprobe tag keys that correspond to this frame. */
  candidateLowerKeys: string[];
  /** Deduplicated non-empty values in frame order (always length >= 2). */
  values: string[];
}

export interface Id3Chapter {
  index: number;
  title: string;
  startSec: number;
  endSec: number;
}

export interface Id3ParsedMetadata {
  rawTags: Record<string, string>;
  chapters: Id3Chapter[];
  hasEmbeddedCover: boolean;
  coverBytes: Uint8Array | null;
  hasUnsupportedFrame: boolean;
}

export type Id3CoverExtractionResult =
  | { status: 'found'; bytes: Uint8Array }
  | { status: 'none' }
  | { status: 'fallback' };

function isValidSynchsafe32(buf: Uint8Array, offset: number): boolean {
  if (offset + 4 > buf.length) return false;
  return ((buf[offset]! | buf[offset + 1]! | buf[offset + 2]! | buf[offset + 3]!) & 0x80) === 0;
}

function readSynchsafe32(buf: Uint8Array, offset: number): number {
  return (
    ((buf[offset]! & 0x7f) << 21) |
    ((buf[offset + 1]! & 0x7f) << 14) |
    ((buf[offset + 2]! & 0x7f) << 7) |
    (buf[offset + 3]! & 0x7f)
  );
}

function readUint24BE(buf: Uint8Array, offset: number): number {
  return (buf[offset]! << 16) | (buf[offset + 1]! << 8) | buf[offset + 2]!;
}

function readUint32BE(buf: Uint8Array, offset: number): number {
  return (
    ((buf[offset]! << 24) >>> 0) +
    (buf[offset + 1]! << 16) +
    (buf[offset + 2]! << 8) +
    buf[offset + 3]!
  );
}

function removeUnsync(bytes: Uint8Array): Uint8Array {
  // Fast scan: avoid allocation when no 0xFF 0x00 sequence exists
  let hasUnsync = false;
  for (let i = 0; i + 1 < bytes.length; i++) {
    if (bytes[i] === 0xff && bytes[i + 1] === 0x00) {
      hasUnsync = true;
      break;
    }
  }
  if (!hasUnsync) return bytes;

  const out = new Uint8Array(bytes.length);
  let j = 0;
  for (let i = 0; i < bytes.length; i++) {
    out[j++] = bytes[i]!;
    if (bytes[i] === 0xff && i + 1 < bytes.length && bytes[i + 1] === 0x00) {
      i++;
    }
  }
  return out.subarray(0, j);
}

function detectUtf16Bom(seg: Uint8Array): 'utf-16le' | 'utf-16be' | null {
  if (seg.length < 2) return null;
  if (seg[0] === 0xff && seg[1] === 0xfe) return 'utf-16le';
  if (seg[0] === 0xfe && seg[1] === 0xff) return 'utf-16be';
  return null;
}

function decodeUtf16Segment(
  seg: Uint8Array,
  withBom: boolean,
  fallbackEndian: 'utf-16le' | 'utf-16be' = 'utf-16le'
): string {
  if (seg.length === 0) return '';
  let encoding: 'utf-16le' | 'utf-16be' = withBom ? fallbackEndian : 'utf-16be';
  let start = 0;
  if (withBom) {
    const bom = detectUtf16Bom(seg);
    if (bom) {
      encoding = bom;
      start = 2;
    }
  }
  const slice = seg.subarray(start);
  const evenLen = slice.length - (slice.length % 2);
  if (evenLen <= 0) return '';
  return new TextDecoder(encoding).decode(slice.subarray(0, evenLen));
}

function decodeSingleEncodedText(encoding: number, bytes: Uint8Array): string {
  if (bytes.length === 0) return '';
  let decoded = '';
  if (encoding === 0 || encoding === 3) {
    decoded = new TextDecoder(encoding === 3 ? 'utf-8' : 'latin1').decode(bytes);
  } else if (encoding === 1 || encoding === 2) {
    decoded = decodeUtf16Segment(bytes, encoding === 1);
  }
  // Strip any trailing null bytes
  let end = decoded.length;
  while (end > 0 && decoded.charCodeAt(end - 1) === 0) {
    end--;
  }
  return end === decoded.length ? decoded : decoded.slice(0, end);
}

function splitFirstNullEncoded(
  encoding: number,
  body: Uint8Array
): { first: string; rest: string } {
  if (body.length === 0) return { first: '', rest: '' };

  if (encoding === 0 || encoding === 3) {
    for (let i = 0; i < body.length; i++) {
      if (body[i] === 0x00) {
        return {
          first: decodeSingleEncodedText(encoding, body.subarray(0, i)),
          rest: decodeSingleEncodedText(encoding, body.subarray(i + 1)),
        };
      }
    }
    return { first: '', rest: decodeSingleEncodedText(encoding, body) };
  }

  if (encoding === 1 || encoding === 2) {
    const withBom = encoding === 1;
    for (let i = 0; i + 1 < body.length; i += 2) {
      if (body[i] === 0x00 && body[i + 1] === 0x00) {
        const firstSlice = body.subarray(0, i);
        const restSlice = body.subarray(i + 2);
        const firstBom = withBom ? detectUtf16Bom(firstSlice) : null;
        return {
          first: decodeUtf16Segment(firstSlice, withBom),
          rest: decodeUtf16Segment(restSlice, withBom, firstBom ?? 'utf-16le'),
        };
      }
    }
    return { first: '', rest: decodeSingleEncodedText(encoding, body) };
  }

  return { first: '', rest: '' };
}

function splitAndDecodeTextPayload(payload: Uint8Array): string[] {
  if (payload.length === 0) return [];
  const encoding = payload[0]!;
  const body = payload.subarray(1);
  if (body.length === 0) return [];

  if (encoding === 0 || encoding === 3) {
    const decoder = new TextDecoder(encoding === 3 ? 'utf-8' : 'latin1');
    const parts: string[] = [];
    let start = 0;
    for (let i = 0; i < body.length; i++) {
      if (body[i] === 0x00) {
        parts.push(decoder.decode(body.subarray(start, i)));
        start = i + 1;
      }
    }
    if (start <= body.length) {
      parts.push(decoder.decode(body.subarray(start)));
    }
    return parts;
  }

  if (encoding === 1 || encoding === 2) {
    const withBom = encoding === 1;
    let inheritedEndian: 'utf-16le' | 'utf-16be' = 'utf-16le';
    const parts: string[] = [];
    let start = 0;
    for (let i = 0; i + 1 < body.length; i += 2) {
      if (body[i] === 0x00 && body[i + 1] === 0x00) {
        const seg = body.subarray(start, i);
        if (withBom) {
          const bom = detectUtf16Bom(seg);
          if (bom) inheritedEndian = bom;
        }
        parts.push(decodeUtf16Segment(seg, withBom, inheritedEndian));
        start = i + 2;
      }
    }
    if (start < body.length) {
      const seg = body.subarray(start);
      if (withBom) {
        const bom = detectUtf16Bom(seg);
        if (bom) inheritedEndian = bom;
      }
      parts.push(decodeUtf16Segment(seg, withBom, inheritedEndian));
    }
    return parts;
  }

  return [];
}

function isAsciiFrameId3(buf: Uint8Array, offset: number): boolean {
  if (offset + 3 > buf.length) return false;
  for (let i = 0; i < 3; i++) {
    const c = buf[offset + i]!;
    const isUpper = c >= 0x41 && c <= 0x5a;
    const isDigit = c >= 0x30 && c <= 0x39;
    if (!isUpper && !isDigit) return false;
  }
  return true;
}

function isAsciiFrameId(buf: Uint8Array, offset: number): boolean {
  if (offset + 4 > buf.length) return false;
  for (let i = 0; i < 4; i++) {
    const c = buf[offset + i]!;
    const isUpper = c >= 0x41 && c <= 0x5a;
    const isDigit = c >= 0x30 && c <= 0x39;
    if (!isUpper && !isDigit) return false;
  }
  return true;
}

function isStrictFrameBoundary(buf: Uint8Array, pos: number, end: number): boolean {
  if (pos === end) return true;
  if (pos < 0 || pos > end) return false;
  if (pos + 10 <= end && isAsciiFrameId(buf, pos)) return true;
  if (buf[pos] === 0x00) {
    // Only treat padding as strict if remaining bytes up to min(end, pos + 16) are all zero
    const limit = Math.min(end, pos + 16);
    for (let i = pos; i < limit; i++) {
      if (buf[i] !== 0x00) return false;
    }
    return true;
  }
  return false;
}

function isValidFrameBoundary(buf: Uint8Array, pos: number, end: number): boolean {
  if (pos === end) return true;
  if (pos < 0 || pos > end) return false;
  if (buf[pos] === 0x00) return true;
  return pos + 10 <= end && isAsciiFrameId(buf, pos);
}

function parseFrameSize(buf: Uint8Array, offset: number, major: number, bodyEnd: number): number {
  if (major !== 4) {
    return readUint32BE(buf, offset + 4);
  }
  const b0 = buf[offset + 4]!;
  const b1 = buf[offset + 5]!;
  const b2 = buf[offset + 6]!;
  const b3 = buf[offset + 7]!;
  // Any high bit set violates synchsafe -> buggy encoder wrote plain uint32BE
  if (((b0 | b1 | b2 | b3) & 0x80) !== 0) {
    return readUint32BE(buf, offset + 4);
  }
  const syncSize = readSynchsafe32(buf, offset + 4);
  const rawSize = readUint32BE(buf, offset + 4);
  if (syncSize === rawSize) return syncSize;

  const payloadStart = offset + 10;
  // Prefer strict boundary checks (exact end, valid 4-char ASCII frame ID, or zero-padding run)
  // before falling back to a lone 0x00 byte which has a 1/256 false positive inside binary APIC.
  if (isStrictFrameBoundary(buf, payloadStart + syncSize, bodyEnd)) {
    return syncSize;
  }
  if (isStrictFrameBoundary(buf, payloadStart + rawSize, bodyEnd)) {
    return rawSize;
  }
  if (isValidFrameBoundary(buf, payloadStart + syncSize, bodyEnd)) {
    return syncSize;
  }
  if (isValidFrameBoundary(buf, payloadStart + rawSize, bodyEnd)) {
    return rawSize;
  }
  return syncSize;
}

function appendUniqueValues(target: string[], incoming: string[]): void {
  const seen = new Set(target.map((v) => v.toLowerCase()));
  for (const raw of incoming) {
    const cleaned = raw.trim();
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      target.push(cleaned);
    }
  }
}

function resolveId3GenreValues(parts: string[]): string[] {
  const out: string[] = [];
  for (const raw of parts) {
    const trimmed = raw.trim();
    if (!trimmed) continue;

    // Bare ID3v1 numeric genre, e.g. "101" or "183"
    if (/^\d{1,3}$/.test(trimmed)) {
      const idx = Number.parseInt(trimmed, 10);
      const mapped = ID3V1_GENRES[idx];
      out.push(mapped ?? trimmed);
      continue;
    }

    // Parenthesized ID3v1 numeric genre(s), e.g. "(101)", "(183)Audiobook", or "(12)(101)"
    if (trimmed.startsWith('(')) {
      if (trimmed.startsWith('((')) {
        out.push(trimmed.slice(1));
        continue;
      }
      let rest = trimmed;
      let matchedAny = false;
      while (rest.startsWith('(') && !rest.startsWith('((')) {
        const match = rest.match(/^\((\d{1,3})\)(.*)$/);
        if (!match?.[1]) break;
        matchedAny = true;
        const idx = Number.parseInt(match[1], 10);
        const mapped = ID3V1_GENRES[idx];
        if (mapped) out.push(mapped);
        rest = (match[2] ?? '').trim();
      }
      if (matchedAny) {
        if (rest) {
          out.push(rest.startsWith('((') ? rest.slice(1) : rest);
        }
        continue;
      }
    }

    out.push(trimmed);
  }
  return out;
}

async function readExactAsync(
  fh: FileHandle,
  buf: Uint8Array,
  length: number,
  position: number
): Promise<number> {
  let total = 0;
  while (total < length) {
    const { bytesRead } = await fh.read(buf, total, length - total, position + total);
    if (bytesRead <= 0) break;
    total += bytesRead;
  }
  return total;
}

function unwrapFramePayload(
  rawPayload: Uint8Array,
  major: number,
  flagByte1: number,
  forceUnsync: boolean
): { payload: Uint8Array; unsupported: boolean } {
  // ID3v2.2 has no frame flags; tag-level unsynchronisation was already removed on the whole body.
  if (major === 2) {
    return { payload: rawPayload, unsupported: false };
  }

  let payload = rawPayload;

  if (major === 4) {
    // Compressed (0x08) or encrypted (0x04) frames
    if ((flagByte1 & 0x0c) !== 0) {
      return { payload: new Uint8Array(0), unsupported: true };
    }
    // Skip grouping identity (1B) and data length indicator (4B) BEFORE de-unsync
    // (consistent with FFmpeg libavformat/id3v2.c and Mutagen).
    let skip = 0;
    if ((flagByte1 & 0x40) !== 0) skip += 1; // grouping identity
    if ((flagByte1 & 0x01) !== 0) skip += 4; // data length indicator
    if (skip >= payload.length) {
      return { payload: new Uint8Array(0), unsupported: false };
    }
    payload = payload.subarray(skip);
    if (forceUnsync || (flagByte1 & 0x02) !== 0) {
      payload = removeUnsync(payload);
    }
  } else {
    // ID3v2.3: compressed (0x80) or encrypted (0x40) frames
    if ((flagByte1 & 0xc0) !== 0) {
      return { payload: new Uint8Array(0), unsupported: true };
    }
    if ((flagByte1 & 0x20) !== 0) {
      if (payload.length <= 1) {
        return { payload: new Uint8Array(0), unsupported: false };
      }
      payload = payload.subarray(1);
    }
  }

  return { payload, unsupported: false };
}

function parsePicFrame(payload: Uint8Array): { pictureType: number; bytes: Uint8Array } | null {
  // ID3v2.2 PIC: [encoding (1B)] [imageFormat (3B)] [pictureType (1B)] [desc + NUL] [image bytes]
  if (payload.length < 6) return null;
  const encoding = payload[0]!;
  if (encoding > 3) return null;

  const format = new TextDecoder('latin1').decode(payload.subarray(1, 4)).trim();
  if (format === '-->') return null;

  const pictureType = payload[4]!;
  const descStart = 5;
  let imageStart = -1;

  if (encoding === 0 || encoding === 3) {
    for (let i = descStart; i < payload.length; i++) {
      if (payload[i] === 0x00) {
        imageStart = i + 1;
        break;
      }
    }
  } else {
    for (let i = descStart; i + 1 < payload.length; i += 2) {
      if (payload[i] === 0x00 && payload[i + 1] === 0x00) {
        imageStart = i + 2;
        break;
      }
    }
  }

  if (imageStart === -1 || imageStart >= payload.length) return null;

  return {
    pictureType,
    bytes: payload.slice(imageStart),
  };
}

function parseApicFrame(payload: Uint8Array): { pictureType: number; bytes: Uint8Array } | null {
  if (payload.length < 4) return null;
  const encoding = payload[0]!;
  if (encoding > 3) return null;

  // MIME type is always null-terminated ISO-8859-1
  let mimeEnd = -1;
  for (let i = 1; i < payload.length; i++) {
    if (payload[i] === 0x00) {
      mimeEnd = i;
      break;
    }
  }
  if (mimeEnd === -1 || mimeEnd + 2 >= payload.length) return null;

  const mime = new TextDecoder('latin1').decode(payload.subarray(1, mimeEnd)).trim();
  // MIME "-->" indicates an external URL link rather than embedded image bytes
  if (mime === '-->') return null;

  const pictureType = payload[mimeEnd + 1]!;
  const descStart = mimeEnd + 2;
  let imageStart = -1;

  if (encoding === 0 || encoding === 3) {
    for (let i = descStart; i < payload.length; i++) {
      if (payload[i] === 0x00) {
        imageStart = i + 1;
        break;
      }
    }
  } else {
    for (let i = descStart; i + 1 < payload.length; i += 2) {
      if (payload[i] === 0x00 && payload[i + 1] === 0x00) {
        imageStart = i + 2;
        break;
      }
    }
  }

  if (imageStart === -1 || imageStart >= payload.length) return null;

  // Copy image bytes out so the larger ID3v2 tag buffer can be garbage-collected
  return {
    pictureType,
    bytes: payload.slice(imageStart),
  };
}

function parseChapFrame(
  payload: Uint8Array,
  major: number,
  outerAlreadyUnsynced: boolean,
  index: number
): Id3Chapter | null {
  let idEnd = -1;
  for (let i = 0; i < payload.length; i++) {
    if (payload[i] === 0x00) {
      idEnd = i;
      break;
    }
  }
  if (idEnd === -1 || idEnd + 17 > payload.length) return null;

  const startMs = readUint32BE(payload, idEnd + 1);
  const rawEndMs = readUint32BE(payload, idEnd + 5);
  const endMs = rawEndMs === 0xffffffff || rawEndMs < startMs ? startMs : rawEndMs;
  let title = `Chapter ${index + 1}`;

  let subOffset = idEnd + 17;
  while (subOffset + 10 <= payload.length) {
    if (payload[subOffset] === 0x00) break;
    if (!isAsciiFrameId(payload, subOffset)) break;

    const subId = String.fromCharCode(
      payload[subOffset]!,
      payload[subOffset + 1]!,
      payload[subOffset + 2]!,
      payload[subOffset + 3]!
    );
    const subSize = parseFrameSize(payload, subOffset, major, payload.length);
    const rawSubFlagByte1 = payload[subOffset + 9]!;
    // Avoid double-de-unsyncing sub-frames when the outer CHAP frame was already de-unsynced.
    const subFlagByte1 = outerAlreadyUnsynced ? rawSubFlagByte1 & ~0x02 : rawSubFlagByte1;
    subOffset += 10;
    if (subSize < 0 || subOffset + subSize > payload.length) break;
    if (subSize === 0) continue;

    if (subId === 'TIT2' && subSize <= MAX_TEXT_FRAME_BYTES) {
      const unwrapped = unwrapFramePayload(
        payload.subarray(subOffset, subOffset + subSize),
        major,
        subFlagByte1,
        false
      );
      if (!unwrapped.unsupported && unwrapped.payload.length > 0) {
        const parts = splitAndDecodeTextPayload(unwrapped.payload);
        const firstNonEmpty = parts.map((p) => p.trim()).find(Boolean);
        if (firstNonEmpty) {
          title = firstNonEmpty;
        }
      }
    }

    subOffset += subSize;
  }

  return {
    index,
    title,
    startSec: startMs / 1000,
    endSec: endMs / 1000,
  };
}

interface LoadedId3TagBuffer {
  major: number;
  flags: number;
  body: Uint8Array;
  startOffset: number;
  forceUnsync: boolean;
}

function finalizeLoadedId3TagBuffer(
  major: number,
  flags: number,
  rawBody: Uint8Array
): LoadedId3TagBuffer | null {
  // ID3v2.2 bit 6 (0x40) indicates undefined tag-level compression; fall back to ffprobe/ffmpeg
  if (major === 2 && (flags & 0x40) !== 0) {
    return null;
  }

  // ID3v2.2 & ID3v2.3 tag-level unsynchronisation applies across the whole tag body
  const isWholeUnsync = (major === 2 || major === 3) && (flags & 0x80) !== 0;
  const body = isWholeUnsync ? removeUnsync(rawBody) : rawBody;
  const forceUnsync = major === 4 && (flags & 0x80) !== 0;

  let startOffset = 0;
  if (major !== 2 && (flags & 0x40) !== 0 && startOffset + 4 <= body.length) {
    if (major === 4) {
      if (!isValidSynchsafe32(body, startOffset)) return null;
      const extSize = readSynchsafe32(body, startOffset);
      if (extSize < 6 || startOffset + extSize > body.length) return null;
      startOffset += extSize;
    } else {
      const extSize = readUint32BE(body, startOffset);
      if (startOffset + 4 + extSize > body.length) return null;
      startOffset += 4 + extSize;
    }
  }

  return { major, flags, body, startOffset, forceUnsync };
}

/**
 * Reads an ID3v2.2/v2.3/v2.4 header + body asynchronously so concurrent SMB scans do not block
 * the event loop. Returns null if no supported ID3v2 header exists or tag exceeds limit.
 */
async function loadId3TagBufferAsync(filePath: string): Promise<LoadedId3TagBuffer | null> {
  let fh: FileHandle | null = null;
  try {
    fh = await open(filePath, 'r');

    const initial = new Uint8Array(INITIAL_READ_BYTES);
    const initialRead = await readExactAsync(fh, initial, INITIAL_READ_BYTES, 0);
    if (initialRead < 10) return null;

    if (initial[0] !== 0x49 || initial[1] !== 0x44 || initial[2] !== 0x33) {
      return null;
    }

    const major = initial[3]!;
    if (major !== 2 && major !== 3 && major !== 4) {
      return null;
    }
    if (initial[4] === 0xff || !isValidSynchsafe32(initial, 6)) {
      return null;
    }

    const flags = initial[5]!;
    const tagSize = readSynchsafe32(initial, 6);
    if (tagSize <= 0 || tagSize > MAX_TAG_BUFFER_BYTES) {
      return null;
    }

    const totalNeeded = 10 + tagSize;
    let rawBody: Uint8Array;

    if (initialRead >= totalNeeded) {
      rawBody = initial.subarray(10, totalNeeded);
    } else if (initialRead < INITIAL_READ_BYTES) {
      // Already hit EOF during initial read: do not allocate tagSize bytes (prevents DoS).
      return null;
    } else {
      const fileSize = (await fh.stat()).size;
      if (totalNeeded > fileSize) return null;
      rawBody = new Uint8Array(tagSize);
      const alreadyHave = Math.max(0, initialRead - 10);
      if (alreadyHave > 0) {
        rawBody.set(initial.subarray(10, 10 + alreadyHave), 0);
      }
      const remaining = tagSize - alreadyHave;
      const moreRead = await readExactAsync(
        fh,
        rawBody.subarray(alreadyHave),
        remaining,
        10 + alreadyHave
      );
      const totalBodyRead = alreadyHave + moreRead;
      if (totalBodyRead < tagSize) return null;
    }

    return finalizeLoadedId3TagBuffer(major, flags, rawBody);
  } catch {
    return null;
  } finally {
    if (fh !== null) {
      try {
        await fh.close();
      } catch {
        // ignore
      }
    }
  }
}

function processMultiValueFramePayload(
  frameId: string,
  rawPayload: Uint8Array,
  major: number,
  flagByte1: number,
  forceUnsync: boolean,
  accum: Map<string, { defaultKey: string; candidateLowerKeys: string[]; values: string[] }>
): void {
  const unwrapped = unwrapFramePayload(rawPayload, major, flagByte1, forceUnsync);
  if (unwrapped.unsupported || unwrapped.payload.length === 0) return;

  const parts = splitAndDecodeTextPayload(unwrapped.payload);
  if (parts.length === 0) return;

  if (frameId === 'TXXX') {
    const desc = (parts[0] ?? '').trim();
    if (!desc) return;
    const values = parts.slice(1);
    const lowerDesc = desc.toLowerCase();
    const mapKey = `txxx:${lowerDesc}`;
    let entry = accum.get(mapKey);
    if (!entry) {
      entry = {
        defaultKey: desc,
        candidateLowerKeys: [lowerDesc, `txxx:${lowerDesc}`],
        values: [],
      };
      accum.set(mapKey, entry);
    }
    appendUniqueValues(entry.values, values);
    return;
  }

  const std = STANDARD_TEXT_FRAME_KEYS[frameId];
  if (!std) return;
  const resolvedParts = frameId === 'TCON' ? resolveId3GenreValues(parts) : parts;
  const mapKey = `std:${frameId}`;
  let entry = accum.get(mapKey);
  if (!entry) {
    entry = {
      defaultKey: std.defaultKey,
      candidateLowerKeys: std.candidateLowerKeys,
      values: [],
    };
    accum.set(mapKey, entry);
  }
  appendUniqueValues(entry.values, resolvedParts);
}

function parseId3TagMetadata(
  loaded: LoadedId3TagBuffer,
  opts: { includeCover?: boolean } = {}
): Id3ParsedMetadata {
  const { major, body, startOffset, forceUnsync } = loaded;
  const includeCover = opts.includeCover ?? true;

  const textAccum = new Map<string, { key: string; values: string[] }>();
  const chapters: Id3Chapter[] = [];
  let hasEmbeddedCover = false;
  let bestCover: { pictureType: number; bytes: Uint8Array } | null = null;
  let hasUnsupportedFrame = false;

  let tyerVal: string | null = null;
  let tdatVal: string | null = null;
  let hasTdrc = false;

  let primaryComment: string | null = null;
  let fallbackComment: string | null = null;
  const namedComments: Array<{ key: string; text: string }> = [];

  const addAccumValue = (mapKey: string, displayKey: string, values: string[]) => {
    let entry = textAccum.get(mapKey);
    if (!entry) {
      entry = { key: displayKey, values: [] };
      textAccum.set(mapKey, entry);
    }
    appendUniqueValues(entry.values, values);
  };

  const frameHeaderBytes = major === 2 ? 6 : 10;
  let offset = startOffset;
  while (offset + frameHeaderBytes <= body.length) {
    if (body[offset] === 0x00) break;

    let frameId: string;
    let frameSize: number;
    let flagByte1: number;
    if (major === 2) {
      if (!isAsciiFrameId3(body, offset)) {
        hasUnsupportedFrame = true;
        break;
      }
      const rawId = String.fromCharCode(body[offset]!, body[offset + 1]!, body[offset + 2]!);
      frameId = ID3V22_TO_V23_FRAME_ID[rawId] ?? rawId;
      frameSize = readUint24BE(body, offset + 3);
      flagByte1 = 0;
      offset += 6;
    } else {
      if (!isAsciiFrameId(body, offset)) {
        hasUnsupportedFrame = true;
        break;
      }
      frameId = String.fromCharCode(
        body[offset]!,
        body[offset + 1]!,
        body[offset + 2]!,
        body[offset + 3]!
      );
      frameSize = parseFrameSize(body, offset, major, body.length);
      flagByte1 = body[offset + 9]!;
      offset += 10;
    }

    if (frameSize === 0) continue;
    if (frameSize < 0 || offset + frameSize > body.length) {
      hasUnsupportedFrame = true;
      break;
    }

    const rawPayload = body.subarray(offset, offset + frameSize);
    offset += frameSize;

    if (frameId === 'APIC') {
      const unwrapped = unwrapFramePayload(rawPayload, major, flagByte1, forceUnsync);
      if (unwrapped.unsupported) {
        hasUnsupportedFrame = true;
        continue;
      }
      const parsedApic =
        major === 2 ? parsePicFrame(unwrapped.payload) : parseApicFrame(unwrapped.payload);
      if (parsedApic && parsedApic.bytes.byteLength > 0) {
        hasEmbeddedCover = true;
        if (includeCover) {
          // Prefer Front Cover (0x03); otherwise keep first valid APIC/PIC
          if (!bestCover || (bestCover.pictureType !== 0x03 && parsedApic.pictureType === 0x03)) {
            bestCover = parsedApic;
          }
        }
      }
      continue;
    }

    if (frameId === 'CHAP') {
      const unwrapped = unwrapFramePayload(rawPayload, major, flagByte1, forceUnsync);
      if (unwrapped.unsupported) {
        hasUnsupportedFrame = true;
        continue;
      }
      const outerAlreadyUnsynced = major === 4 && (forceUnsync || (flagByte1 & 0x02) !== 0);
      const ch = parseChapFrame(unwrapped.payload, major, outerAlreadyUnsynced, chapters.length);
      if (ch) {
        chapters.push(ch);
      }
      continue;
    }

    if (frameId === 'COMM' || frameId === 'USLT') {
      if (frameSize > MAX_TEXT_FRAME_BYTES) {
        hasUnsupportedFrame = true;
        continue;
      }
      const unwrapped = unwrapFramePayload(rawPayload, major, flagByte1, forceUnsync);
      if (unwrapped.unsupported) {
        hasUnsupportedFrame = true;
        continue;
      }
      const payload = unwrapped.payload;
      if (payload.length < 5) continue;
      const encoding = payload[0]!;
      const { first: descRaw, rest: textRaw } = splitFirstNullEncoded(
        encoding,
        payload.subarray(4)
      );
      const desc = descRaw.trim();
      const text = textRaw.trim();
      if (!text) continue;

      if (frameId === 'COMM') {
        const descLower = desc.toLowerCase();
        if (!desc) {
          if (!primaryComment) primaryComment = text;
        } else if (descLower === 'description' || descLower === 'synopsis') {
          namedComments.push({ key: descLower, text });
        } else if (!IGNORED_PRIMARY_COMMENT_DESCS.has(descLower)) {
          if (!fallbackComment) fallbackComment = text;
          namedComments.push({ key: desc, text });
        }
      } else {
        namedComments.push({ key: desc ? `lyrics-${desc}` : 'lyrics', text });
      }
      continue;
    }

    if (frameId === 'TXXX') {
      if (frameSize > MAX_TEXT_FRAME_BYTES) {
        hasUnsupportedFrame = true;
        continue;
      }
      const unwrapped = unwrapFramePayload(rawPayload, major, flagByte1, forceUnsync);
      if (unwrapped.unsupported) {
        hasUnsupportedFrame = true;
        continue;
      }
      const parts = splitAndDecodeTextPayload(unwrapped.payload);
      if (parts.length < 2) continue;
      const desc = (parts[0] ?? '').trim();
      if (!desc) continue;
      const values = parts.slice(1);
      addAccumValue(`txxx:${desc.toLowerCase()}`, desc, values);
      continue;
    }

    // Standard text frames (T* other than TXXX) + iTunes movement/grouping frames (MVNM, MVIN, GRP1)
    if (frameId.startsWith('T') || frameId === 'MVNM' || frameId === 'MVIN' || frameId === 'GRP1') {
      if (frameSize > MAX_TEXT_FRAME_BYTES) {
        hasUnsupportedFrame = true;
        continue;
      }
      const unwrapped = unwrapFramePayload(rawPayload, major, flagByte1, forceUnsync);
      if (unwrapped.unsupported) {
        hasUnsupportedFrame = true;
        continue;
      }
      let parts = splitAndDecodeTextPayload(unwrapped.payload);
      if (parts.length === 0) continue;

      if (frameId === 'TCON') {
        parts = resolveId3GenreValues(parts);
      } else if (frameId === 'TDRC') {
        const cleaned = parts.map((p) => p.trim()).find(Boolean);
        if (cleaned) {
          hasTdrc = true;
          addAccumValue('std:date', 'date', [cleaned]);
        }
        continue;
      } else if (frameId === 'TYER') {
        const cleaned = parts.map((p) => p.trim()).find(Boolean);
        if (cleaned) tyerVal = cleaned;
        continue;
      } else if (frameId === 'TDAT') {
        const cleaned = parts.map((p) => p.trim()).find(Boolean);
        if (cleaned) tdatVal = cleaned;
        continue;
      }

      const displayKey = ID3V2_FRAME_TO_FFPROBE_KEY[frameId] ?? frameId;
      addAccumValue(`std:${frameId}`, displayKey, parts);
    }
  }

  // Combine ID3v2.3 TYER + TDAT (DDMM) into YYYY-MM-DD when TDRC is absent
  if (!hasTdrc && tyerVal) {
    let dateStr = tyerVal;
    if (tdatVal && /^\d{4}$/.test(tyerVal) && /^\d{4}$/.test(tdatVal)) {
      const dd = tdatVal.slice(0, 2);
      const mm = tdatVal.slice(2, 4);
      const monthNum = Number.parseInt(mm, 10);
      const dayNum = Number.parseInt(dd, 10);
      if (monthNum >= 1 && monthNum <= 12 && dayNum >= 1 && dayNum <= 31) {
        dateStr = `${tyerVal}-${mm}-${dd}`;
      }
    }
    addAccumValue('std:date', 'date', [dateStr]);
  }

  const rawTags: Record<string, string> = {};
  for (const entry of textAccum.values()) {
    if (entry.values.length > 0) {
      rawTags[entry.key] = entry.values.join('; ');
    }
  }

  const resolvedComment = primaryComment ?? fallbackComment;
  if (resolvedComment && !('comment' in rawTags)) {
    rawTags['comment'] = resolvedComment;
  }
  for (const nc of namedComments) {
    if (!(nc.key in rawTags)) {
      rawTags[nc.key] = nc.text;
    }
  }

  if (chapters.length > 1) {
    chapters.sort((a, b) => a.startSec - b.startSec);
    for (let i = 0; i < chapters.length; i++) {
      chapters[i]!.index = i;
    }
  }

  return {
    rawTags,
    chapters,
    hasEmbeddedCover,
    coverBytes: bestCover?.bytes ?? null,
    hasUnsupportedFrame,
  };
}

/**
 * Windowed async metadata parser used when `includeCover: false` and the ID3 tag exceeds 64 KB
 * (typically due to a large embedded APIC cover image). Reads frames through a 64 KB sliding
 * window and seeks past APIC/PIC binary payloads without allocating or reading megabytes over SMB.
 */
async function readId3v2MetadataWithoutCoverAsync(
  filePath: string
): Promise<Id3ParsedMetadata | null> {
  let fh: FileHandle | null = null;
  try {
    fh = await open(filePath, 'r');

    const winBuf = new Uint8Array(INITIAL_READ_BYTES);
    let winStart = 0;
    let winLen = await readExactAsync(fh, winBuf, INITIAL_READ_BYTES, 0);
    if (winLen < 10) return null;

    if (winBuf[0] !== 0x49 || winBuf[1] !== 0x44 || winBuf[2] !== 0x33) {
      return null;
    }

    const major = winBuf[3]!;
    if (major !== 2 && major !== 3 && major !== 4) return null;
    if (winBuf[4] === 0xff || !isValidSynchsafe32(winBuf, 6)) return null;

    const flags = winBuf[5]!;
    if (major === 2 && (flags & 0x40) !== 0) return null;
    const tagSize = readSynchsafe32(winBuf, 6);
    if (tagSize <= 0 || tagSize > MAX_TAG_BUFFER_BYTES) return null;

    const totalNeeded = 10 + tagSize;
    // Small tags already fit in the initial 64 KB read, and whole-tag unsync v2.2/v2.3 must be
    // unsynchronised as one buffer before frame offsets can be trusted.
    const isWholeUnsync = (major === 2 || major === 3) && (flags & 0x80) !== 0;
    if (winLen >= totalNeeded) {
      const loaded = finalizeLoadedId3TagBuffer(major, flags, winBuf.subarray(10, totalNeeded));
      return loaded ? parseId3TagMetadata(loaded, { includeCover: false }) : null;
    }
    if (winLen < INITIAL_READ_BYTES) {
      return null;
    }
    if (isWholeUnsync) {
      await fh.close();
      fh = null;
      const loaded = await loadId3TagBufferAsync(filePath);
      return loaded ? parseId3TagMetadata(loaded, { includeCover: false }) : null;
    }

    const fileSize = (await fh.stat()).size;
    const tagEnd = totalNeeded;
    if (tagEnd > fileSize) return null;

    const activeFh = fh;
    const forceUnsync = major === 4 && (flags & 0x80) !== 0;

    const readWindowSlice = async (pos: number, len: number): Promise<Uint8Array | null> => {
      if (pos >= winStart && pos + len <= winStart + winLen) {
        return winBuf.subarray(pos - winStart, pos - winStart + len);
      }
      if (len <= INITIAL_READ_BYTES) {
        const toRead = Math.min(INITIAL_READ_BYTES, Math.max(len, tagEnd - pos));
        const got = await readExactAsync(activeFh, winBuf, toRead, pos);
        winStart = pos;
        winLen = got;
        if (got < len) return null;
        return winBuf.subarray(0, len);
      }
      const big = new Uint8Array(len);
      const got = await readExactAsync(activeFh, big, len, pos);
      return got === len ? big : null;
    };

    const peekBoundary = async (pos: number): Promise<Uint8Array | null> => {
      const need = Math.min(10, Math.max(0, tagEnd - pos));
      if (need === 0) return new Uint8Array(0);
      if (pos >= winStart && pos + need <= winStart + winLen) {
        return winBuf.subarray(pos - winStart, pos - winStart + need);
      }
      const tmp = new Uint8Array(need);
      const got = await readExactAsync(activeFh, tmp, need, pos);
      return got === need ? tmp : null;
    };

    let offset = 10;
    if (major !== 2 && (flags & 0x40) !== 0 && offset + 4 <= tagEnd) {
      const extBuf = await readWindowSlice(offset, 4);
      if (!extBuf) return null;
      if (major === 4) {
        if (!isValidSynchsafe32(extBuf, 0)) return null;
        const extSize = readSynchsafe32(extBuf, 0);
        if (extSize < 6 || offset + extSize > tagEnd) return null;
        offset += extSize;
      } else {
        const extSize = readUint32BE(extBuf, 0);
        if (offset + 4 + extSize > tagEnd) return null;
        offset += 4 + extSize;
      }
    }

    const textAccum = new Map<string, { key: string; values: string[] }>();
    const chapters: Id3Chapter[] = [];
    let hasEmbeddedCover = false;
    let hasUnsupportedFrame = false;
    let tyerVal: string | null = null;
    let tdatVal: string | null = null;
    let hasTdrc = false;
    let primaryComment: string | null = null;
    let fallbackComment: string | null = null;
    const namedComments: Array<{ key: string; text: string }> = [];

    const addAccumValue = (mapKey: string, displayKey: string, values: string[]) => {
      let entry = textAccum.get(mapKey);
      if (!entry) {
        entry = { key: displayKey, values: [] };
        textAccum.set(mapKey, entry);
      }
      appendUniqueValues(entry.values, values);
    };

    const frameHeaderBytes = major === 2 ? 6 : 10;
    while (offset + frameHeaderBytes <= tagEnd) {
      const frameHeader = await readWindowSlice(offset, frameHeaderBytes);
      if (!frameHeader) break;
      if (frameHeader[0] === 0x00) break;

      let frameId: string;
      let frameSize: number;
      let flagByte1: number;
      if (major === 2) {
        if (!isAsciiFrameId3(frameHeader, 0)) {
          hasUnsupportedFrame = true;
          break;
        }
        const rawId = String.fromCharCode(frameHeader[0]!, frameHeader[1]!, frameHeader[2]!);
        frameId = ID3V22_TO_V23_FRAME_ID[rawId] ?? rawId;
        frameSize = readUint24BE(frameHeader, 3);
        flagByte1 = 0;
        offset += 6;
      } else {
        if (!isAsciiFrameId(frameHeader, 0)) {
          hasUnsupportedFrame = true;
          break;
        }
        frameId = String.fromCharCode(
          frameHeader[0]!,
          frameHeader[1]!,
          frameHeader[2]!,
          frameHeader[3]!
        );
        const { primary, alt } = getFrameSizeCandidates(frameHeader, major);
        flagByte1 = frameHeader[9]!;
        offset += 10;
        frameSize = primary;
        if (alt !== null) {
          const sPos = offset + primary;
          const rPos = offset + alt;
          const sRank =
            sPos <= tagEnd ? checkSimpleBoundary(await peekBoundary(sPos), sPos, tagEnd) : 'no';
          if (sRank !== 'strict') {
            const rRank =
              rPos <= tagEnd ? checkSimpleBoundary(await peekBoundary(rPos), rPos, tagEnd) : 'no';
            if (rRank === 'strict' || (sRank === 'no' && rRank === 'weak')) {
              frameSize = alt;
            }
          }
        }
      }

      if (frameSize === 0) continue;
      if (frameSize < 0 || offset + frameSize > tagEnd) {
        hasUnsupportedFrame = true;
        break;
      }

      const frameStart = offset;
      offset += frameSize;

      if (frameId === 'APIC') {
        // Check flags/header without reading megabytes of JPEG/PNG bytes
        if (major === 4 && (flagByte1 & 0x0c) !== 0) {
          hasUnsupportedFrame = true;
          continue;
        }
        if (major === 3 && (flagByte1 & 0xc0) !== 0) {
          hasUnsupportedFrame = true;
          continue;
        }
        const peekLen = Math.min(frameSize, 512);
        const prefix = await readWindowSlice(frameStart, peekLen);
        if (prefix && prefix.length > 8) {
          // Verify non-empty image data after APIC/PIC header (encoding + mime + picType + desc)
          const parsedPrefix = major === 2 ? parsePicFrame(prefix) : parseApicFrame(prefix);
          if (parsedPrefix && (parsedPrefix.bytes.byteLength > 0 || frameSize > peekLen)) {
            hasEmbeddedCover = true;
          } else if (frameSize > peekLen) {
            hasEmbeddedCover = true;
          }
        }
        continue;
      }

      if (frameId === 'CHAP') {
        if (frameSize > MAX_TEXT_FRAME_BYTES) {
          hasUnsupportedFrame = true;
          continue;
        }
        const rawPayload = await readWindowSlice(frameStart, frameSize);
        if (!rawPayload) break;
        const unwrapped = unwrapFramePayload(rawPayload, major, flagByte1, forceUnsync);
        if (unwrapped.unsupported) {
          hasUnsupportedFrame = true;
          continue;
        }
        const outerAlreadyUnsynced = major === 4 && (forceUnsync || (flagByte1 & 0x02) !== 0);
        const ch = parseChapFrame(unwrapped.payload, major, outerAlreadyUnsynced, chapters.length);
        if (ch) chapters.push(ch);
        continue;
      }

      if (frameId === 'COMM' || frameId === 'USLT') {
        if (frameSize > MAX_TEXT_FRAME_BYTES) {
          hasUnsupportedFrame = true;
          continue;
        }
        const rawPayload = await readWindowSlice(frameStart, frameSize);
        if (!rawPayload) break;
        const unwrapped = unwrapFramePayload(rawPayload, major, flagByte1, forceUnsync);
        if (unwrapped.unsupported) {
          hasUnsupportedFrame = true;
          continue;
        }
        const payload = unwrapped.payload;
        if (payload.length < 5) continue;
        const encoding = payload[0]!;
        const { first: descRaw, rest: textRaw } = splitFirstNullEncoded(
          encoding,
          payload.subarray(4)
        );
        const desc = descRaw.trim();
        const text = textRaw.trim();
        if (!text) continue;
        if (frameId === 'COMM') {
          const descLower = desc.toLowerCase();
          if (!desc) {
            if (!primaryComment) primaryComment = text;
          } else if (descLower === 'description' || descLower === 'synopsis') {
            namedComments.push({ key: descLower, text });
          } else if (!IGNORED_PRIMARY_COMMENT_DESCS.has(descLower)) {
            if (!fallbackComment) fallbackComment = text;
            namedComments.push({ key: desc, text });
          }
        } else {
          namedComments.push({ key: desc ? `lyrics-${desc}` : 'lyrics', text });
        }
        continue;
      }

      if (frameId === 'TXXX') {
        if (frameSize > MAX_TEXT_FRAME_BYTES) {
          hasUnsupportedFrame = true;
          continue;
        }
        const rawPayload = await readWindowSlice(frameStart, frameSize);
        if (!rawPayload) break;
        const unwrapped = unwrapFramePayload(rawPayload, major, flagByte1, forceUnsync);
        if (unwrapped.unsupported) {
          hasUnsupportedFrame = true;
          continue;
        }
        const parts = splitAndDecodeTextPayload(unwrapped.payload);
        if (parts.length < 2) continue;
        const desc = (parts[0] ?? '').trim();
        if (!desc) continue;
        addAccumValue(`txxx:${desc.toLowerCase()}`, desc, parts.slice(1));
        continue;
      }

      if (
        frameId.startsWith('T') ||
        frameId === 'MVNM' ||
        frameId === 'MVIN' ||
        frameId === 'GRP1'
      ) {
        if (frameSize > MAX_TEXT_FRAME_BYTES) {
          hasUnsupportedFrame = true;
          continue;
        }
        const rawPayload = await readWindowSlice(frameStart, frameSize);
        if (!rawPayload) break;
        const unwrapped = unwrapFramePayload(rawPayload, major, flagByte1, forceUnsync);
        if (unwrapped.unsupported) {
          hasUnsupportedFrame = true;
          continue;
        }
        let parts = splitAndDecodeTextPayload(unwrapped.payload);
        if (parts.length === 0) continue;

        if (frameId === 'TCON') {
          parts = resolveId3GenreValues(parts);
        } else if (frameId === 'TDRC') {
          const cleaned = parts.map((p) => p.trim()).find(Boolean);
          if (cleaned) {
            hasTdrc = true;
            addAccumValue('std:date', 'date', [cleaned]);
          }
          continue;
        } else if (frameId === 'TYER') {
          const cleaned = parts.map((p) => p.trim()).find(Boolean);
          if (cleaned) tyerVal = cleaned;
          continue;
        } else if (frameId === 'TDAT') {
          const cleaned = parts.map((p) => p.trim()).find(Boolean);
          if (cleaned) tdatVal = cleaned;
          continue;
        }

        const displayKey = ID3V2_FRAME_TO_FFPROBE_KEY[frameId] ?? frameId;
        addAccumValue(`std:${frameId}`, displayKey, parts);
      }
    }

    if (!hasTdrc && tyerVal) {
      let dateStr = tyerVal;
      if (tdatVal && /^\d{4}$/.test(tyerVal) && /^\d{4}$/.test(tdatVal)) {
        const dd = tdatVal.slice(0, 2);
        const mm = tdatVal.slice(2, 4);
        const monthNum = Number.parseInt(mm, 10);
        const dayNum = Number.parseInt(dd, 10);
        if (monthNum >= 1 && monthNum <= 12 && dayNum >= 1 && dayNum <= 31) {
          dateStr = `${tyerVal}-${mm}-${dd}`;
        }
      }
      addAccumValue('std:date', 'date', [dateStr]);
    }

    const rawTags: Record<string, string> = {};
    for (const entry of textAccum.values()) {
      if (entry.values.length > 0) {
        rawTags[entry.key] = entry.values.join('; ');
      }
    }
    const resolvedComment = primaryComment ?? fallbackComment;
    if (resolvedComment && !('comment' in rawTags)) {
      rawTags['comment'] = resolvedComment;
    }
    for (const nc of namedComments) {
      if (!(nc.key in rawTags)) {
        rawTags[nc.key] = nc.text;
      }
    }
    if (chapters.length > 1) {
      chapters.sort((a, b) => a.startSec - b.startSec);
      for (let i = 0; i < chapters.length; i++) {
        chapters[i]!.index = i;
      }
    }

    return {
      rawTags,
      chapters,
      hasEmbeddedCover,
      coverBytes: null,
      hasUnsupportedFrame,
    };
  } catch {
    return null;
  } finally {
    if (fh !== null) {
      try {
        await fh.close();
      } catch {
        // ignore
      }
    }
  }
}

/**
 * Parses an ID3v2.2/v2.3/v2.4 header asynchronously, returning all raw tags (with full
 * multi-value ID3v2.4 support), chapters (`CHAP`), and optionally embedded cover art bytes
 * (`APIC`), without spawning ffprobe/ffmpeg or reading past the ID3v2 header.
 *
 * When `includeCover` is `false`, large `APIC` frames are skipped on disk rather than read into RAM.
 */
export async function readId3v2MetadataAsync(
  filePath: string,
  opts: { includeCover?: boolean } = {}
): Promise<Id3ParsedMetadata | null> {
  if (opts.includeCover === false) {
    return readId3v2MetadataWithoutCoverAsync(filePath);
  }
  const loaded = await loadId3TagBufferAsync(filePath);
  if (!loaded) return null;
  return parseId3TagMetadata(loaded, opts);
}

function toCoverExtractionResult(parsed: Id3ParsedMetadata | null): Id3CoverExtractionResult {
  if (!parsed) {
    return { status: 'fallback' };
  }
  if (parsed.coverBytes && parsed.coverBytes.byteLength > 0) {
    return { status: 'found', bytes: parsed.coverBytes };
  }
  if (parsed.hasUnsupportedFrame) {
    return { status: 'fallback' };
  }
  return { status: 'none' };
}

/**
 * Extracts raw untouched embedded cover bytes directly from an MP3's ID3v2.3/v2.4 APIC frame
 * asynchronously for non-blocking SMB cover extraction.
 */
export async function readId3v2CoverBytesAsync(
  filePath: string
): Promise<Id3CoverExtractionResult> {
  return toCoverExtractionResult(await readId3v2MetadataAsync(filePath, { includeCover: true }));
}

function checkSimpleBoundary(
  peek: Uint8Array | null,
  pos: number,
  tagEnd: number
): 'strict' | 'weak' | 'no' {
  if (pos === tagEnd) return 'strict';
  if (pos < 0 || pos > tagEnd || !peek) return 'no';
  if (peek.length >= 10 && isAsciiFrameId(peek, 0)) return 'strict';
  if (peek.length > 0 && peek[0] === 0x00) {
    for (let i = 0; i < peek.length; i++) {
      if (peek[i] !== 0x00) return 'weak';
    }
    return 'strict';
  }
  return 'no';
}

function getFrameSizeCandidates(
  frameHeader: Uint8Array,
  major: number
): { primary: number; alt: number | null } {
  if (major !== 4) {
    return { primary: readUint32BE(frameHeader, 4), alt: null };
  }
  const b0 = frameHeader[4]!;
  const b1 = frameHeader[5]!;
  const b2 = frameHeader[6]!;
  const b3 = frameHeader[7]!;
  if (((b0 | b1 | b2 | b3) & 0x80) !== 0) {
    return { primary: readUint32BE(frameHeader, 4), alt: null };
  }
  const syncSize = readSynchsafe32(frameHeader, 4);
  const rawSize = readUint32BE(frameHeader, 4);
  return syncSize === rawSize
    ? { primary: syncSize, alt: null }
    : { primary: syncSize, alt: rawSize };
}

function parseWholeUnsyncV23MultiValue(
  rawBody: Uint8Array,
  flags: number,
  accum: Map<string, { defaultKey: string; candidateLowerKeys: string[]; values: string[] }>
): void {
  const body = removeUnsync(rawBody);
  let offset = 0;

  if ((flags & 0x40) !== 0 && offset + 4 <= body.length) {
    const extSize = readUint32BE(body, offset);
    offset += 4 + extSize;
  }

  while (offset + 10 <= body.length) {
    if (body[offset] === 0x00) break;
    if (!isAsciiFrameId(body, offset)) break;
    const frameId = String.fromCharCode(
      body[offset]!,
      body[offset + 1]!,
      body[offset + 2]!,
      body[offset + 3]!
    );
    const frameSize = readUint32BE(body, offset + 4);
    const flagByte1 = body[offset + 9]!;
    offset += 10;
    if (frameSize <= 0 || offset + frameSize > body.length) break;

    if (
      (frameId === 'TXXX' || frameId in STANDARD_TEXT_FRAME_KEYS) &&
      frameSize <= MAX_TEXT_FRAME_BYTES
    ) {
      processMultiValueFramePayload(
        frameId,
        body.subarray(offset, offset + frameSize),
        3,
        flagByte1,
        false,
        accum
      );
    }
    offset += frameSize;
  }
}

function finalizeMultiValueAccum(
  accum: Map<string, { defaultKey: string; candidateLowerKeys: string[]; values: string[] }>
): Id3MultiValueTag[] {
  const results: Id3MultiValueTag[] = [];
  for (const entry of accum.values()) {
    if (entry.values.length >= 2) {
      results.push(entry);
    }
  }
  return results;
}

/**
 * Async buffered ID3v2.3/ID3v2.4 multi-value text-frame parser for non-blocking SMB scans.
 * Reads in 64 KB chunks while seeking directly past large binary frames such as `APIC`.
 */
export async function readId3v2MultiValueTagsAsync(filePath: string): Promise<Id3MultiValueTag[]> {
  let fh: FileHandle | null = null;
  try {
    fh = await open(filePath, 'r');

    const winBuf = new Uint8Array(INITIAL_READ_BYTES);
    let winStart = 0;
    let winLen = await readExactAsync(fh, winBuf, INITIAL_READ_BYTES, 0);
    if (winLen < 10) return [];

    if (winBuf[0] !== 0x49 || winBuf[1] !== 0x44 || winBuf[2] !== 0x33) {
      return [];
    }

    const major = winBuf[3]!;
    if (major !== 3 && major !== 4) {
      return [];
    }
    if (winBuf[4] === 0xff || !isValidSynchsafe32(winBuf, 6)) {
      return [];
    }

    const flags = winBuf[5]!;
    const tagSize = readSynchsafe32(winBuf, 6);
    if (tagSize <= 0 || tagSize > MAX_TAG_BUFFER_BYTES) return [];

    const accum = new Map<
      string,
      { defaultKey: string; candidateLowerKeys: string[]; values: string[] }
    >();

    if (major === 3 && (flags & 0x80) !== 0) {
      const totalNeeded = 10 + tagSize;
      let rawBody: Uint8Array;
      if (winLen >= totalNeeded) {
        rawBody = winBuf.subarray(10, totalNeeded);
      } else if (winLen < INITIAL_READ_BYTES) {
        return [];
      } else {
        if (totalNeeded > (await fh.stat()).size) return [];
        rawBody = new Uint8Array(tagSize);
        const alreadyHave = Math.max(0, winLen - 10);
        if (alreadyHave > 0) {
          rawBody.set(winBuf.subarray(10, 10 + alreadyHave), 0);
        }
        const moreRead = await readExactAsync(
          fh,
          rawBody.subarray(alreadyHave),
          tagSize - alreadyHave,
          10 + alreadyHave
        );
        if (alreadyHave + moreRead < tagSize) return [];
      }
      parseWholeUnsyncV23MultiValue(rawBody, flags, accum);
      return finalizeMultiValueAccum(accum);
    }

    const forceUnsync = major === 4 && (flags & 0x80) !== 0;
    const fileSize = winLen < INITIAL_READ_BYTES ? winLen : (await fh.stat()).size;
    const tagEnd = 10 + tagSize;
    if (tagEnd > fileSize) return [];
    const activeFh = fh;

    const readWindowSlice = async (pos: number, len: number): Promise<Uint8Array | null> => {
      if (pos >= winStart && pos + len <= winStart + winLen) {
        return winBuf.subarray(pos - winStart, pos - winStart + len);
      }
      if (len <= INITIAL_READ_BYTES) {
        const toRead = Math.min(INITIAL_READ_BYTES, Math.max(len, tagEnd - pos));
        const got = await readExactAsync(activeFh, winBuf, toRead, pos);
        winStart = pos;
        winLen = got;
        if (got < len) return null;
        return winBuf.subarray(0, len);
      }
      const big = new Uint8Array(len);
      const got = await readExactAsync(activeFh, big, len, pos);
      return got === len ? big : null;
    };

    const peekBoundary = async (pos: number): Promise<Uint8Array | null> => {
      const need = Math.min(10, Math.max(0, tagEnd - pos));
      if (need === 0) return new Uint8Array(0);
      if (pos >= winStart && pos + need <= winStart + winLen) {
        return winBuf.subarray(pos - winStart, pos - winStart + need);
      }
      const tmp = new Uint8Array(need);
      const got = await readExactAsync(activeFh, tmp, need, pos);
      return got === need ? tmp : null;
    };

    let offset = 10;
    if ((flags & 0x40) !== 0 && offset + 4 <= tagEnd) {
      const extBuf = await readWindowSlice(offset, 4);
      if (!extBuf) return [];
      if (major === 4) {
        if (!isValidSynchsafe32(extBuf, 0)) return [];
        const extSize = readSynchsafe32(extBuf, 0);
        if (extSize < 6) return [];
        offset += extSize;
      } else {
        offset += 4 + readUint32BE(extBuf, 0);
      }
    }

    while (offset + 10 <= tagEnd) {
      const frameHeader = await readWindowSlice(offset, 10);
      if (!frameHeader) break;
      if (frameHeader[0] === 0x00) break;
      if (!isAsciiFrameId(frameHeader, 0)) break;

      const frameId = String.fromCharCode(
        frameHeader[0]!,
        frameHeader[1]!,
        frameHeader[2]!,
        frameHeader[3]!
      );
      const { primary, alt } = getFrameSizeCandidates(frameHeader, major);
      const flagByte1 = frameHeader[9]!;
      offset += 10;

      let frameSize = primary;
      if (alt !== null) {
        const sPos = offset + primary;
        const rPos = offset + alt;
        const sRank =
          sPos <= tagEnd ? checkSimpleBoundary(await peekBoundary(sPos), sPos, tagEnd) : 'no';
        if (sRank !== 'strict') {
          const rRank =
            rPos <= tagEnd ? checkSimpleBoundary(await peekBoundary(rPos), rPos, tagEnd) : 'no';
          if (rRank === 'strict' || (sRank === 'no' && rRank === 'weak')) {
            frameSize = alt;
          }
        }
      }

      if (frameSize === 0) continue;
      if (frameSize < 0 || offset + frameSize > tagEnd) break;

      if (
        (frameId === 'TXXX' || frameId in STANDARD_TEXT_FRAME_KEYS) &&
        frameSize <= MAX_TEXT_FRAME_BYTES
      ) {
        const payload = await readWindowSlice(offset, frameSize);
        if (payload) {
          processMultiValueFramePayload(frameId, payload, major, flagByte1, forceUnsync, accum);
        }
      }

      offset += frameSize;
    }

    return finalizeMultiValueAccum(accum);
  } catch {
    return [];
  } finally {
    if (fh !== null) {
      try {
        await fh.close();
      } catch {
        // ignore
      }
    }
  }
}
