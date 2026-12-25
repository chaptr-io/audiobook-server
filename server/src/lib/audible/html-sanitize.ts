function decodeNumericEntity(raw: string, radix: 10 | 16): string {
  const code = Number.parseInt(raw, radix);
  if (!Number.isFinite(code) || code < 0 || code > 0x10ffff) return '';
  if (code >= 0xd800 && code <= 0xdfff) return '';
  return String.fromCodePoint(code);
}

function decodeHtmlEntities(input: string): string {
  // Decode &amp; LAST so &amp;lt;script&amp;gt; becomes &lt;script&gt; instead of <script>.
  return input
    .replace(/&nbsp;/gi, ' ')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&#(\d+);/g, (_m, dec: string) => decodeNumericEntity(dec, 10))
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex: string) => decodeNumericEntity(hex, 16))
    .replace(/&amp;/gi, '&');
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

const DROP_PAIRED_TAG_NAMES = new Set([
  'script',
  'style',
  'noscript',
  'iframe',
  'frame',
  'frameset',
  'object',
  'applet',
  'svg',
  'math',
  'template',
  'head',
  'title',
  'form',
  'textarea',
  'select',
  'option',
  'button',
]);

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
  ...DROP_PAIRED_TAG_NAMES,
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
  'tfoot',
  'audio',
  'video',
  'source',
  'track',
  'canvas',
  'map',
  'area',
  'body',
  'html',
  'details',
  'summary',
  'dialog',
  'marquee',
  'figure',
  'figcaption',
  'header',
  'footer',
  'main',
  'nav',
  'aside',
  'label',
  'fieldset',
  'legend',
  'meter',
  'progress',
  'keygen',
  'bgsound',
  'xmp',
  'plaintext',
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

interface ParsedTagToken {
  end: number;
  isClosing: boolean;
  selfClosing: boolean;
  tag: string;
  rawAttrs: string;
  hasAttributeAssignmentOrSlash: boolean;
}

function isTagNameStart(code: number): boolean {
  return (code >= 0x41 && code <= 0x5a) || (code >= 0x61 && code <= 0x7a);
}

function isTagNameChar(code: number): boolean {
  return (
    isTagNameStart(code) ||
    (code >= 0x30 && code <= 0x39) ||
    code === 0x3a || // :
    code === 0x2d // -
  );
}

function isWhitespaceChar(ch: string): boolean {
  return ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r' || ch === '\f';
}

function parseTagToken(input: string, ltIndex: number): ParsedTagToken | null {
  const len = input.length;
  let i = ltIndex + 1;
  if (i >= len) return null;

  let isClosing = false;
  if (input[i] === '/') {
    isClosing = true;
    i++;
    if (i >= len) return null;
  }

  if (!isTagNameStart(input.charCodeAt(i))) return null;
  const nameStart = i;
  while (i < len && isTagNameChar(input.charCodeAt(i))) {
    i++;
  }
  const tag = input.slice(nameStart, i).toLowerCase();

  // After tag name, a real HTML tag must be followed by whitespace, '/', or '>'.
  if (i >= len) return null;
  const afterName = input[i]!;
  if (afterName !== '>' && afterName !== '/' && !isWhitespaceChar(afterName)) {
    return null;
  }

  const attrsStart = i;
  let quote: '"' | "'" | null = null;
  let expectingAttrValue = false;
  let sawSlashAttrDelim = false;
  if (afterName === '/' && i + 1 < len && input[i + 1] !== '>') {
    sawSlashAttrDelim = true;
  }

  while (i < len) {
    const ch = input[i]!;
    if (quote) {
      if (ch === quote) {
        quote = null;
        expectingAttrValue = false;
      }
      i++;
      continue;
    }
    if (ch === '=') {
      expectingAttrValue = true;
      i++;
      continue;
    }
    if (expectingAttrValue && isWhitespaceChar(ch)) {
      i++;
      continue;
    }
    if (expectingAttrValue && (ch === '"' || ch === "'")) {
      quote = ch;
      expectingAttrValue = false;
      i++;
      continue;
    }
    if (ch === '>') {
      let rawAttrs = input.slice(attrsStart, i);
      let selfClosing = false;
      const trimmedEnd = rawAttrs.trimEnd();
      if (trimmedEnd.endsWith('/')) {
        selfClosing = true;
        rawAttrs = trimmedEnd.slice(0, -1);
      }
      const hasAttributeAssignmentOrSlash = sawSlashAttrDelim || rawAttrs.includes('=');
      return {
        end: i + 1,
        isClosing,
        selfClosing,
        tag,
        rawAttrs,
        hasAttributeAssignmentOrSlash,
      };
    }
    expectingAttrValue = false;
    i++;
  }

  // Unclosed tag: treat '<...' up to end of string carefully if it looks like a known/attr tag.
  const rawAttrs = input.slice(attrsStart);
  if (KNOWN_HTML_TAGS.has(tag) || sawSlashAttrDelim || rawAttrs.includes('=')) {
    return {
      end: len,
      isClosing,
      selfClosing: true,
      tag,
      rawAttrs,
      hasAttributeAssignmentOrSlash: sawSlashAttrDelim || rawAttrs.includes('='),
    };
  }
  return null;
}

function extractHrefFromAttrs(attrs: string): string | null {
  let i = 0;
  const len = attrs.length;
  while (i < len) {
    while (i < len && (isWhitespaceChar(attrs[i]!) || attrs[i] === '/')) {
      i++;
    }
    if (i >= len) break;

    const nameStart = i;
    while (
      i < len &&
      !isWhitespaceChar(attrs[i]!) &&
      attrs[i] !== '=' &&
      attrs[i] !== '/' &&
      attrs[i] !== '>'
    ) {
      i++;
    }
    const name = attrs.slice(nameStart, i).toLowerCase();

    while (i < len && isWhitespaceChar(attrs[i]!)) {
      i++;
    }
    if (i >= len || attrs[i] !== '=') {
      continue;
    }
    i++; // skip '='
    while (i < len && isWhitespaceChar(attrs[i]!)) {
      i++;
    }
    if (i >= len) break;

    let value = '';
    const first = attrs[i]!;
    if (first === '"' || first === "'") {
      i++;
      const valStart = i;
      while (i < len && attrs[i] !== first) {
        i++;
      }
      value = attrs.slice(valStart, i);
      if (i < len) i++;
    } else {
      const valStart = i;
      while (i < len && !isWhitespaceChar(attrs[i]!) && attrs[i] !== '>') {
        i++;
      }
      value = attrs.slice(valStart, i);
    }

    if (name === 'href') {
      return value;
    }
  }
  return null;
}

/**
 * Preserves safe HTML formatting from Audible/Audnexus summaries while stripping
 * scripts, styles, event handlers, unsafe links, and disallowed tags.
 * Plain text (without HTML markup, including LitRPG tags like "<System Alert>")
 * is returned trimmed as-is.
 */
export function sanitizeAudibleHtml(html: string | null | undefined): string | null {
  if (!html || typeof html !== 'string') return null;
  const trimmed = html.trim();
  if (!trimmed) return null;
  if (!trimmed.includes('<')) return trimmed;

  const out: string[] = [];
  const linkStack: boolean[] = [];
  const dropStack: string[] = [];
  let i = 0;
  const len = trimmed.length;

  while (i < len) {
    const lt = trimmed.indexOf('<', i);
    if (lt === -1) {
      if (dropStack.length === 0) {
        out.push(trimmed.slice(i));
      }
      break;
    }

    if (dropStack.length === 0 && lt > i) {
      out.push(trimmed.slice(i, lt));
    }

    // HTML comments
    if (trimmed.startsWith('<!--', lt)) {
      const commentEnd = trimmed.indexOf('-->', lt + 4);
      i = commentEnd === -1 ? len : commentEnd + 3;
      continue;
    }

    const token = parseTagToken(trimmed, lt);
    if (!token) {
      if (dropStack.length === 0) {
        out.push('<');
      }
      i = lt + 1;
      continue;
    }

    i = token.end;

    // Inside a dropped element (<script>, <svg>, <iframe>, ...): skip content until matching close
    if (dropStack.length > 0) {
      if (token.isClosing) {
        const idx = dropStack.lastIndexOf(token.tag);
        if (idx !== -1) {
          dropStack.length = idx;
        }
      } else if (!token.selfClosing && DROP_PAIRED_TAG_NAMES.has(token.tag)) {
        dropStack.push(token.tag);
      }
      continue;
    }

    if (DROP_PAIRED_TAG_NAMES.has(token.tag)) {
      if (!token.isClosing && !token.selfClosing) {
        dropStack.push(token.tag);
      }
      continue;
    }

    if (ALLOWED_VOID_HTML_TAGS.has(token.tag)) {
      if (!token.isClosing) {
        out.push(`<${token.tag}>`);
      }
      continue;
    }

    if (ALLOWED_FORMATTING_HTML_TAGS.has(token.tag)) {
      out.push(token.isClosing ? `</${token.tag}>` : `<${token.tag}>`);
      continue;
    }

    if (token.tag === 'a') {
      if (token.isClosing) {
        if (linkStack.pop()) {
          out.push('</a>');
        }
      } else {
        const safeHref = sanitizeSafeHref(extractHrefFromAttrs(token.rawAttrs));
        if (safeHref) {
          linkStack.push(true);
          out.push(`<a href="${escapeHtmlAttr(safeHref)}">`);
        } else {
          linkStack.push(false);
        }
      }
      continue;
    }

    // Strip known HTML tags or unknown tags carrying attributes/slash-delimiters,
    // while preserving plain-text angle brackets like "<System Alert>".
    if (KNOWN_HTML_TAGS.has(token.tag) || token.hasAttributeAssignmentOrSlash) {
      continue;
    }
    if (/[<>"']/.test(token.rawAttrs)) {
      const rawText = trimmed.slice(lt, token.end);
      out.push(rawText.replace(/</g, '&lt;').replace(/>/g, '&gt;'));
      continue;
    }
    out.push(trimmed.slice(lt, token.end));
  }

  // Close any unclosed safe <a> tags if Audible returned malformed HTML
  while (linkStack.length > 0) {
    if (linkStack.pop()) {
      out.push('</a>');
    }
  }

  const finalHtml = out.join('').trim();
  if (!finalHtml || !stripHtmlToText(finalHtml)) {
    return null;
  }
  return finalHtml;
}
