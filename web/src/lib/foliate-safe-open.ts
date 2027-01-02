/**
 * Sanitizes ebook chapter markup loaded via `foliate-js` before it is placed into
 * same-origin `blob:` iframes (`F-01`). Strips script-capable tags, event handlers,
 * refresh/CSP meta tags, and dangerous URI schemes while preserving safe chapter HTML/XHTML/SVG.
 */

const BLOCKED_TAGS = new Set([
  'script',
  'iframe',
  'object',
  'embed',
  'applet',
  'base',
  'form',
  'noscript',
]);

const URL_ATTRS = new Set([
  'href',
  'xlink:href',
  'src',
  'action',
  'formaction',
  'data',
  'poster',
  'background',
]);

const SANITIZABLE_MIME_TYPES = new Set([
  'text/html',
  'application/xhtml+xml',
  'image/svg+xml',
  'application/xml',
  'text/xml',
]);

const SAFE_DATA_IMAGE_RE = /^data:image\/(?:png|jpe?g|gif|webp|avif|bmp|x-icon);/i;
const DANGEROUS_SCHEME_RE = /^(?:javascript|vbscript|livescript|mocha|file|jar|chrome):/i;
const SCHEME_PREFIX_RE = /^([a-z][a-z0-9+.-]*):/i;
const CONTROL_AND_SPACE_RE = /[\u0000-\u0020\u007f]+/g;

function normalizeMimeType(raw: string | undefined | null): string {
  return (raw ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
}

export function isSafeEbookResourceUrl(rawUrl: string): boolean {
  const trimmed = rawUrl.trim();
  if (!trimmed) return true;
  // Strip ASCII whitespace/control characters that browsers ignore inside scheme names.
  const compact = trimmed.replace(CONTROL_AND_SPACE_RE, '');
  if (!compact || compact.startsWith('#') || compact.startsWith('//')) {
    return !compact.startsWith('//');
  }
  if (DANGEROUS_SCHEME_RE.test(compact)) {
    return false;
  }
  const match = SCHEME_PREFIX_RE.exec(compact);
  if (!match) {
    // Relative path
    return true;
  }
  const scheme = match[1]!.toLowerCase();
  if (
    scheme === 'http' ||
    scheme === 'https' ||
    scheme === 'blob' ||
    scheme === 'mailto' ||
    scheme === 'tel'
  ) {
    return true;
  }
  if (scheme === 'data') {
    return SAFE_DATA_IMAGE_RE.test(compact);
  }
  return false;
}

function sanitizeSrcset(raw: string): string {
  const parts = raw
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);
  const kept: string[] = [];
  for (const part of parts) {
    const firstToken = part.split(/\s+/)[0] ?? '';
    if (isSafeEbookResourceUrl(firstToken)) {
      kept.push(part);
    }
  }
  return kept.join(', ');
}

function stripDangerousNodesAndAttrs(doc: Document): void {
  const allElements = Array.from(doc.getElementsByTagName('*'));
  for (const el of allElements) {
    if (!el.parentNode) continue;
    const tag = el.localName.toLowerCase();

    if (BLOCKED_TAGS.has(tag)) {
      el.parentNode.removeChild(el);
      continue;
    }

    if (tag === 'meta') {
      const httpEquiv = (el.getAttribute('http-equiv') ?? '').trim().toLowerCase();
      if (httpEquiv === 'refresh' || httpEquiv === 'set-cookie' || httpEquiv === 'location') {
        el.parentNode.removeChild(el);
        continue;
      }
    }

    // Remove inline event handlers (`on*`) and dangerous URI attributes.
    const attrs = Array.from(el.attributes);
    for (const attr of attrs) {
      const nameLower = attr.name.toLowerCase();
      const localLower = attr.localName.toLowerCase();
      if (nameLower.startsWith('on') || localLower.startsWith('on')) {
        el.removeAttributeNode(attr);
        continue;
      }
      if (nameLower === 'srcdoc') {
        el.removeAttributeNode(attr);
        continue;
      }
      if (nameLower === 'srcset') {
        const cleaned = sanitizeSrcset(attr.value);
        if (cleaned) {
          el.setAttribute(attr.name, cleaned);
        } else {
          el.removeAttributeNode(attr);
        }
        continue;
      }
      if (URL_ATTRS.has(nameLower) || (localLower === 'href' && nameLower.endsWith(':href'))) {
        if (!isSafeEbookResourceUrl(attr.value)) {
          el.removeAttributeNode(attr);
        }
      }
      // Block SVG/SMIL `<animate>` / `<set>` mutating href/on* attributes.
      if ((tag === 'animate' || tag === 'set') && nameLower === 'attributename') {
        const targetAttr = attr.value.trim().toLowerCase();
        if (
          targetAttr.startsWith('on') ||
          URL_ATTRS.has(targetAttr) ||
          targetAttr.endsWith(':href')
        ) {
          el.parentNode?.removeChild(el);
          break;
        }
      }
    }
  }
}

export function sanitizeEbookDocumentMarkup(markup: string, mimeType: string): string {
  const normalized = normalizeMimeType(mimeType);
  if (!SANITIZABLE_MIME_TYPES.has(normalized)) {
    return markup;
  }

  const isHtml = normalized === 'text/html';
  const parseMime = isHtml
    ? 'text/html'
    : (normalized as 'application/xhtml+xml' | 'image/svg+xml' | 'application/xml' | 'text/xml');

  const parser = new DOMParser();
  const doc = parser.parseFromString(markup, parseMime);

  // If XHTML/XML parsing failed, re-parse as inert HTML so attacker markup is still sanitized.
  const hasXmlParseError = !isHtml && doc.getElementsByTagName('parsererror').length > 0;
  if (hasXmlParseError) {
    const htmlDoc = parser.parseFromString(markup, 'text/html');
    stripDangerousNodesAndAttrs(htmlDoc);
    return `<!DOCTYPE html>${htmlDoc.documentElement.outerHTML}`;
  }

  stripDangerousNodesAndAttrs(doc);
  if (isHtml) {
    const doctype = doc.doctype ? `<!DOCTYPE ${doc.doctype.name}>` : '';
    return `${doctype}${doc.documentElement.outerHTML}`;
  }
  return new XMLSerializer().serializeToString(doc);
}

interface FoliateSectionLike {
  load?: () => Promise<string | null | undefined>;
  unload?: () => void;
}

interface FoliateBookOpenable {
  sections?: FoliateSectionLike[];
  destroy?: () => void;
}

interface FoliateViewOpenable {
  open: (target: File | FoliateBookOpenable) => Promise<void>;
}

/**
 * Opens an ebook file via `foliate-js`'s `makeBook()` and wraps every section's `load()`
 * so returned HTML/XHTML/XML/SVG `blob:` URLs are sanitized before rendering inside the iframe.
 */
export async function openSanitizedFoliateBook(
  view: FoliateViewOpenable,
  ebookFile: File
): Promise<FoliateBookOpenable> {
  const foliateMod = (await import('foliate-js/view.js')) as {
    makeBook?: (file: File) => Promise<FoliateBookOpenable>;
  };
  if (typeof foliateMod.makeBook !== 'function') {
    throw new Error('foliate-js makeBook() export is unavailable');
  }

  const book = await foliateMod.makeBook(ebookFile);
  const sanitizedBlobUrls = new Set<string>();
  const rawToSanitized = new Map<string, string>();

  const revokeSanitized = (rawUrl?: string) => {
    if (rawUrl) {
      const sanitized = rawToSanitized.get(rawUrl);
      if (sanitized) {
        URL.revokeObjectURL(sanitized);
        sanitizedBlobUrls.delete(sanitized);
        rawToSanitized.delete(rawUrl);
      }
      return;
    }
    for (const url of sanitizedBlobUrls) {
      URL.revokeObjectURL(url);
    }
    sanitizedBlobUrls.clear();
    rawToSanitized.clear();
  };

  if (Array.isArray(book.sections)) {
    for (const section of book.sections) {
      if (typeof section.load !== 'function') continue;
      const originalLoad = section.load.bind(section);
      const originalUnload =
        typeof section.unload === 'function' ? section.unload.bind(section) : null;
      let lastRawUrl: string | null = null;

      section.load = async () => {
        const result = await originalLoad();
        if (typeof result !== 'string' || !result.startsWith('blob:')) {
          return result;
        }
        const cached = rawToSanitized.get(result);
        if (cached) {
          lastRawUrl = result;
          return cached;
        }

        const res = await fetch(result);
        const blob = await res.blob();
        const normalizedMime = normalizeMimeType(blob.type);
        if (!SANITIZABLE_MIME_TYPES.has(normalizedMime)) {
          return result;
        }

        const rawText = await blob.text();
        const sanitizedText = sanitizeEbookDocumentMarkup(rawText, normalizedMime);
        const outMime =
          normalizedMime === 'application/xhtml+xml' && sanitizedText.startsWith('<!DOCTYPE html>')
            ? 'text/html'
            : normalizedMime;
        const sanitizedUrl = URL.createObjectURL(new Blob([sanitizedText], { type: outMime }));
        rawToSanitized.set(result, sanitizedUrl);
        sanitizedBlobUrls.add(sanitizedUrl);
        lastRawUrl = result;
        return sanitizedUrl;
      };

      if (originalUnload) {
        section.unload = () => {
          if (lastRawUrl) {
            revokeSanitized(lastRawUrl);
            lastRawUrl = null;
          }
          originalUnload();
        };
      }
    }
  }

  const originalDestroy = typeof book.destroy === 'function' ? book.destroy.bind(book) : null;
  book.destroy = () => {
    revokeSanitized();
    originalDestroy?.();
  };

  try {
    await view.open(book);
  } catch (err) {
    book.destroy?.();
    throw err;
  }
  return book;
}
