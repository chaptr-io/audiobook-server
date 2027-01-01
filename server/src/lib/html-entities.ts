const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  mdash: '—',
  ndash: '–',
  hellip: '…',
  lsquo: '‘',
  rsquo: '’',
  ldquo: '“',
  rdquo: '”',
};

export interface DecodeHtmlEntitiesOptions {
  /**
   * Behavior for out-of-range or surrogate numeric character references:
   * - `'keep'` (default): preserve the original entity token unchanged.
   * - `'empty'`: strip invalid numeric entities to `''`.
   */
  invalidNumeric?: 'keep' | 'empty';
}

/**
 * Single-pass HTML entity decoder (safe against `&amp;lt;` double-decoding)
 * that handles common named entities plus decimal/hex numeric codepoints
 * while rejecting UTF-16 surrogate codepoints (`0xD800`–`0xDFFF`).
 */
export function decodeHtmlEntities(input: string, options?: DecodeHtmlEntitiesOptions): string {
  const invalidFallback = options?.invalidNumeric === 'empty' ? '' : null;
  return input.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, (match, entity: string) => {
    if (entity.startsWith('#x') || entity.startsWith('#X')) {
      const code = Number.parseInt(entity.slice(2), 16);
      if (
        Number.isFinite(code) &&
        code >= 0 &&
        code <= 0x10ffff &&
        (code < 0xd800 || code > 0xdfff)
      ) {
        return code === 0 && invalidFallback === null ? match : String.fromCodePoint(code);
      }
      return invalidFallback ?? match;
    }
    if (entity.startsWith('#')) {
      const code = Number.parseInt(entity.slice(1), 10);
      if (
        Number.isFinite(code) &&
        code >= 0 &&
        code <= 0x10ffff &&
        (code < 0xd800 || code > 0xdfff)
      ) {
        return code === 0 && invalidFallback === null ? match : String.fromCodePoint(code);
      }
      return invalidFallback ?? match;
    }
    return NAMED_ENTITIES[entity.toLowerCase()] ?? match;
  });
}
