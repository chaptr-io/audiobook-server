function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&#(\d+);/g, (_m, dec: string) => {
      const code = Number.parseInt(dec, 10);
      return Number.isFinite(code) ? String.fromCharCode(code) : '';
    })
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex: string) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCharCode(code) : '';
    });
}

export function stripHtmlToText(html: string | null | undefined): string | null {
  if (!html || typeof html !== 'string') return null;
  const text = decodeHtmlEntities(
    html
      .replace(/<\s*br\s*\/?>/gi, '\n')
      .replace(/<\/\s*(p|div|li|h[1-6])\s*>/gi, '\n\n')
      .replace(/<\s*li[^>]*>/gi, '• ')
      .replace(/<[^>]+>/g, '')
  )
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n[ \t]+/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return text.length > 0 ? text : null;
}

const AUDIBLE_HTML_TAG_NAMES =
  'p|br|b|strong|i|em|u|s|del|strike|ins|mark|small|sub|sup|cite|ul|ol|li|blockquote|div|span|a|h[1-6]|hr|pre|code|font|center|section|article|script|style|noscript|iframe|frame|frameset|object|embed|applet|img|picture|svg|math|template|head|title|meta|link|base|form|input|button|select|option|textarea|table|tr|td|th|thead|tbody|audio|video|source|track|canvas|map|area';

const AUDIBLE_HTML_TAG_PATTERN = new RegExp(
  `<(?:\\/(?:${AUDIBLE_HTML_TAG_NAMES})\\s*|(?:${AUDIBLE_HTML_TAG_NAMES})(?:\\s*\\/?|\\s+[a-z][a-z0-9:-]*\\s*=[^>]*)?)>`,
  'i'
);

const DROP_PAIRED_TAG_NAMES =
  'script|style|noscript|iframe|frame|frameset|object|applet|svg|math|template|head|title|form|textarea|select|option|button';

const DROP_PAIRED_TAG_PATTERN = new RegExp(
  `<(?:${DROP_PAIRED_TAG_NAMES})\\b[^>]*>[\\s\\S]*?<\\/(?:${DROP_PAIRED_TAG_NAMES})\\s*>`,
  'gi'
);

const ALLOWED_VOID_HTML_TAGS = new Set(['br', 'hr']);

const ALLOWED_FORMATTING_HTML_TAGS = new Set([
  'p',
  'ul',
  'ol',
  'li',
  'blockquote',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'pre',
  'b',
  'strong',
  'i',
  'em',
  'u',
  's',
  'del',
  'strike',
  'sup',
  'sub',
  'code',
]);

const KNOWN_HTML_TAGS = new Set([
  ...ALLOWED_VOID_HTML_TAGS,
  ...ALLOWED_FORMATTING_HTML_TAGS,
  'a',
  'div',
  'span',
  'font',
  'center',
  'section',
  'article',
  'ins',
  'mark',
  'small',
  'cite',
  'img',
  'picture',
  'meta',
  'link',
  'base',
  'input',
  'embed',
  'table',
  'tr',
  'td',
  'th',
  'thead',
  'tbody',
  'audio',
  'video',
  'source',
  'track',
  'canvas',
  'map',
  'area',
  ...DROP_PAIRED_TAG_NAMES.split('|'),
]);

function sanitizeSafeHref(rawHref: string | null | undefined): string | null {
  if (!rawHref) return null;
  const decoded = decodeHtmlEntities(rawHref).trim();
  if (!decoded) return null;
  try {
    const parsed = new URL(decoded);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.href;
    }
    return null;
  } catch {
    return null;
  }
}

function escapeHtmlAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function extractHrefAttribute(attrs: string): string | null {
  const match = attrs.match(/\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/i);
  if (!match) return null;
  return match[1] ?? match[2] ?? match[3] ?? null;
}

/**
 * Preserves safe HTML formatting from Audible/Audnexus summaries while stripping
 * scripts, styles, event handlers, unsafe links, and disallowed tags.
 * Plain text (without HTML markup) is returned trimmed as-is.
 */
export function sanitizeAudibleHtml(html: string | null | undefined): string | null {
  if (!html || typeof html !== 'string') return null;
  const trimmed = html.trim();
  if (!trimmed) return null;

  if (!trimmed.includes('<') || !AUDIBLE_HTML_TAG_PATTERN.test(trimmed)) {
    return trimmed;
  }

  // 1. Strip HTML comments
  let cleaned = trimmed.replace(/<!--[\s\S]*?-->/g, '');

  // 2. Drop dangerous elements along with their contents (repeat until stable)
  let prev = '';
  while (cleaned !== prev) {
    prev = cleaned;
    cleaned = cleaned.replace(DROP_PAIRED_TAG_PATTERN, '');
  }

  // 3. Filter remaining HTML tags against the strict formatting allowlist
  const linkStack: boolean[] = [];
  cleaned = cleaned.replace(
    /<(\/?)([a-z][a-z0-9:-]*)(\s[^>]*)?\/?>/gi,
    (fullMatch, slash: string, rawTag: string, rawAttrs: string | undefined) => {
      const tag = rawTag.toLowerCase();
      const isClosing = slash === '/';
      const attrs = rawAttrs ?? '';

      if (ALLOWED_VOID_HTML_TAGS.has(tag)) {
        return isClosing ? '' : `<${tag}>`;
      }

      if (ALLOWED_FORMATTING_HTML_TAGS.has(tag)) {
        return isClosing ? `</${tag}>` : `<${tag}>`;
      }

      if (tag === 'a') {
        if (isClosing) {
          const hadValidHref = linkStack.pop();
          return hadValidHref ? '</a>' : '';
        }
        const safeHref = sanitizeSafeHref(extractHrefAttribute(attrs));
        if (safeHref) {
          linkStack.push(true);
          return `<a href="${escapeHtmlAttr(safeHref)}">`;
        }
        linkStack.push(false);
        return '';
      }

      // Strip other known HTML tags (or unknown tags with attribute assignments),
      // while preserving plain-text angle brackets like "<System Alert>".
      if (KNOWN_HTML_TAGS.has(tag) || /\s+[a-z][a-z0-9:-]*\s*=/i.test(attrs)) {
        return '';
      }
      return fullMatch;
    }
  );

  // Close any unclosed safe <a> tags if Audible returned malformed HTML
  while (linkStack.length > 0) {
    if (linkStack.pop()) {
      cleaned += '</a>';
    }
  }

  const finalHtml = cleaned.trim();
  if (!finalHtml || !stripHtmlToText(finalHtml)) {
    return null;
  }
  return finalHtml;
}

