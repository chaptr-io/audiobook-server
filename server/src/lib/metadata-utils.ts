export function normalizeStringList(
  input: string[] | string | null | undefined,
  splitPattern: RegExp = /[,;]+/
): string[] {
  if (!input) return [];
  const rawItems = Array.isArray(input) ? input : input.split(splitPattern);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of rawItems) {
    if (typeof item !== 'string') continue;
    const cleaned = item.trim();
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(cleaned);
    }
  }
  return out;
}

/**
 * Parses a flat metadata string (e.g. embedded audio `genre`/`TAGS` tags) or string array
 * into a deduplicated string list while preserving commas inside compound phrases such as
 * "Mystery, Thriller & Suspense" or "Relationships, Parenting & Personal Development".
 *
 * Delimiter precedence for string inputs:
 * 1. Semicolon (`;`) — unambiguous multi-value delimiter; commas/slashes inside items stay intact.
 * 2. Slash (`/`) when `allowSlash` is true — commas inside items stay intact.
 * 3. Comma (`,`) — kept intact when forming a single "A, B & C" (or "A, B, & C") phrase;
 *    otherwise split on commas.
 */
export function parseDelimitedStringList(
  input: string[] | string | null | undefined,
  opts?: { allowSlash?: boolean }
): string[] {
  if (!input) return [];
  if (Array.isArray(input)) {
    return normalizeStringList(input);
  }
  const trimmed = input.trim();
  if (!trimmed) return [];

  if (trimmed.includes(';')) {
    return normalizeStringList(trimmed, /;+/);
  }
  if (opts?.allowSlash && trimmed.includes('/')) {
    return normalizeStringList(trimmed, /\/+/);
  }
  if (trimmed.includes(',')) {
    const parts = trimmed
      .split(/,+/)
      .map((part) => part.trim())
      .filter(Boolean);
    const lastPart = parts[parts.length - 1] ?? '';
    const earlierHasAmp = parts.slice(0, -1).some((part) => part.includes('&'));
    if (parts.length >= 2 && !earlierHasAmp && /(?:^|\s)&\s/.test(lastPart)) {
      return normalizeStringList([trimmed]);
    }
    return normalizeStringList(parts);
  }

  return normalizeStringList([trimmed]);
}

export function parseJsonStringArray(
  raw: string | null | undefined,
  options?: { trim?: boolean }
): string[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const strings = parsed.filter((item): item is string => typeof item === 'string');
    if (options?.trim) {
      return strings.map((s) => s.trim()).filter((s) => s.length > 0);
    }
    return strings;
  } catch {
    return [];
  }
}

export function parseStringListJson(json: string | null | undefined): string[] {
  if (!json) return [];
  try {
    const parsed = JSON.parse(json) as unknown;
    if (Array.isArray(parsed)) {
      return normalizeStringList(parsed.filter((x): x is string => typeof x === 'string'));
    }
  } catch {
    // ignore malformed JSON
  }
  return [];
}

export function serializeStringListJson(items: string[]): string {
  return JSON.stringify(normalizeStringList(items));
}

/**
 * Parses a date string into normalized publishedDate (YYYY-MM-DD or YYYY-MM when
 * more than just a year is known) and publishedYear (4-digit integer).
 */
export function parsePublishedDateString(raw: string | null | undefined): {
  publishedDate: string | null;
  publishedYear: number | null;
} {
  if (!raw) return { publishedDate: null, publishedYear: null };
  const trimmed = raw.trim();
  if (!trimmed) return { publishedDate: null, publishedYear: null };

  // Full date YYYY-MM-DD (also matches ISO timestamps like 2024-05-14T00:00:00Z)
  const fullMatch = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (fullMatch?.[1] && fullMatch[2] && fullMatch[3]) {
    const year = Number.parseInt(fullMatch[1], 10);
    const month = Number.parseInt(fullMatch[2], 10);
    const day = Number.parseInt(fullMatch[3], 10);
    if (year >= 1000 && year <= 2999 && month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return {
        publishedDate: `${fullMatch[1]}-${fullMatch[2]}-${fullMatch[3]}`,
        publishedYear: year,
      };
    }
  }

  // Year + month YYYY-MM
  const ymMatch = trimmed.match(/^(\d{4})-(\d{2})$/);
  if (ymMatch?.[1] && ymMatch[2]) {
    const year = Number.parseInt(ymMatch[1], 10);
    const month = Number.parseInt(ymMatch[2], 10);
    if (year >= 1000 && year <= 2999 && month >= 1 && month <= 12) {
      return {
        publishedDate: `${ymMatch[1]}-${ymMatch[2]}`,
        publishedYear: year,
      };
    }
  }

  // Bare 4-digit year somewhere in the string
  const yearMatch = trimmed.match(/\b(1\d{3}|2\d{3})\b/);
  if (yearMatch?.[1]) {
    return {
      publishedDate: null,
      publishedYear: Number.parseInt(yearMatch[1], 10),
    };
  }

  return { publishedDate: null, publishedYear: null };
}

export function parseLooseBoolean(val: unknown): boolean | undefined {
  if (typeof val === 'boolean') return val;
  if (typeof val === 'number') return val === 1;
  if (typeof val === 'string') {
    const lower = val.trim().toLowerCase();
    if (['true', '1', 'yes', 'explicit', 'abridged'].includes(lower)) return true;
    if (['false', '0', 'no', 'clean', 'unabridged'].includes(lower)) return false;
  }
  return undefined;
}

const AUTHOR_ROLE_ALIASES: Record<string, string> = {
  translator: 'translator',
  translators: 'translator',
  'translated by': 'translator',
  'trans.': 'translator',
  editor: 'editor',
  editors: 'editor',
  'edited by': 'editor',
  illustrator: 'illustrator',
  illustrators: 'illustrator',
  'illustrated by': 'illustrator',
  adapter: 'adapter',
  adapters: 'adapter',
  'adapted by': 'adapter',
  narrator: 'narrator',
  narrators: 'narrator',
  'narrated by': 'narrator',
  foreword: 'foreword',
  'foreword by': 'foreword',
  afterword: 'afterword',
  'afterword by': 'afterword',
  introduction: 'introduction',
  'introduction by': 'introduction',
  compiler: 'compiler',
  compilers: 'compiler',
  'compiled by': 'compiler',
};

const AUTHOR_ROLE_SUFFIX_NORMALIZE_PATTERN =
  /^(.*?)(?:\s*[-–—,:]\s*|\s*\(\s*)(translators?|translated\s+by|trans\.|editors?|edited\s+by|illustrators?|illustrated\s+by|adapters?|adapted\s+by|narrators?|narrated\s+by|foreword(?:\s+by)?|afterword(?:\s+by)?|introduction(?:\s+by)?|compilers?|compiled\s+by)\s*\)?\s*$/i;

const AUTHOR_ROLE_PREFIX_NORMALIZE_PATTERN =
  /^(?:(translators?|editors?|illustrators?|adapters?|narrators?|compilers?)\s*[:\-–—]\s*|(translated\s+by|edited\s+by|illustrated\s+by|adapted\s+by|narrated\s+by|foreword\s+by|afterword\s+by|introduction\s+by|compiled\s+by)(?:\s*[:\-–—]\s*|\s+))(.+)$/i;

export function normalizeAuthorRole(name: string): string {
  const trimmed = name.trim();
  if (!trimmed) return '';

  const suffixMatch = AUTHOR_ROLE_SUFFIX_NORMALIZE_PATTERN.exec(trimmed);
  if (suffixMatch) {
    const base = (suffixMatch[1] ?? '').trim();
    const rawRole = (suffixMatch[2] ?? '').toLowerCase().replace(/\s+/g, ' ');
    const canonicalRole = AUTHOR_ROLE_ALIASES[rawRole];
    if (base && canonicalRole) {
      return `${base} - ${canonicalRole}`;
    }
  }

  const prefixMatch = AUTHOR_ROLE_PREFIX_NORMALIZE_PATTERN.exec(trimmed);
  if (prefixMatch) {
    const rawRole = (prefixMatch[1] ?? prefixMatch[2] ?? '').toLowerCase().replace(/\s+/g, ' ');
    const base = (prefixMatch[3] ?? '').trim();
    const canonicalRole = AUTHOR_ROLE_ALIASES[rawRole];
    if (base && canonicalRole) {
      return `${base} - ${canonicalRole}`;
    }
  }

  return trimmed;
}

export function normalizeAuthorNames(authors: readonly string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const author of authors) {
    const normalized = normalizeAuthorRole(author);
    if (!normalized) continue;
    const key = normalized.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(normalized);
  }
  return result;
}

const TRANSLATOR_AUTHOR_SUFFIX_PATTERN =
  /(?:\s*[-–—,:]\s*|\s*\(\s*)(?:translators?|translated\s+by|trans\.)\s*\)?\s*$/i;
const TRANSLATOR_AUTHOR_PREFIX_PATTERN =
  /^(?:translators?\s*[:\-–—]\s*|translated\s+by(?:\s*[:\-–—]\s*|\s+))/i;

export function isTranslatorAuthor(name: string): boolean {
  const trimmed = name.trim();
  if (!trimmed) return false;
  return (
    TRANSLATOR_AUTHOR_SUFFIX_PATTERN.test(trimmed) || TRANSLATOR_AUTHOR_PREFIX_PATTERN.test(trimmed)
  );
}

export function filterTranslatorAuthors(authors: readonly string[]): string[] {
  const filtered = authors.filter((author) => !isTranslatorAuthor(author));
  return filtered.length > 0 ? filtered : [...authors];
}
