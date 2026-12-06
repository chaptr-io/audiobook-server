import { Fragment, type ReactNode } from 'react';

const HTML_TAG_NAMES =
  'p|br|b|strong|i|em|u|s|del|ins|mark|small|sub|sup|cite|ul|ol|li|blockquote|div|span|a|h[1-6]|hr|pre|code|font|center|section|article|script|style|noscript|iframe|frame|frameset|object|embed|img|picture|svg|math|template|form|table|tr|td|th|thead|tbody';

/**
 * Detects real HTML markup while avoiding false positives on plain-text prose
 * such as math comparisons ("a < b"), emoticons ("<3"), or LitRPG notifications
 * ("<System Alert: Level Up!>" or "<I am the System>").
 *
 * Matches closing tags (</p>), bare/self-closing tags (<p>, <br/>), or opening
 * tags containing HTML attribute assignments (<a href="...">, <p class="lead">).
 */
const HTML_TAG_PATTERN = new RegExp(
  `<(?:\\/(?:${HTML_TAG_NAMES})\\s*|(?:${HTML_TAG_NAMES})(?:\\s*\\/?|\\s+[a-z][a-z0-9:-]*\\s*=[^>]*)?)>`,
  'i'
);

const DROP_WITH_CONTENT_TAGS = new Set([
  'script',
  'style',
  'noscript',
  'iframe',
  'frame',
  'frameset',
  'object',
  'embed',
  'applet',
  'svg',
  'math',
  'template',
  'head',
  'title',
  'meta',
  'link',
  'base',
  'form',
  'input',
  'button',
  'select',
  'option',
  'textarea',
  'audio',
  'video',
  'source',
  'track',
  'canvas',
  'map',
  'area',
  'img',
  'picture',
]);

const BLOCK_OR_BREAK_TAGS = new Set([
  'p',
  'div',
  'section',
  'article',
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
  'hr',
  'pre',
  'br',
  'table',
  'tr',
]);

const BLOCK_CONTAINER_TAGS = new Set([
  'p',
  'div',
  'section',
  'article',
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
  'hr',
  'pre',
  'table',
  'tr',
]);

const MAX_DEPTH = 32;

export function hasHtmlMarkup(input: string): boolean {
  return input.includes('<') && HTML_TAG_PATTERN.test(input);
}

/**
 * Only allows explicit http:// and https:// URLs. Rejects javascript:, data:,
 * vbscript:, protocol-relative (//), and malformed URLs.
 */
export function sanitizeSafeHref(rawHref: string | null): string | null {
  if (!rawHref) return null;
  const trimmed = rawHref.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.href;
    }
    return null;
  } catch {
    return null;
  }
}

export interface RenderSafeHtmlResult {
  /** 'plain' = no HTML tags detected; 'inline-html' = inline HTML only (preserve newlines); 'block-html' = structured HTML blocks */
  mode: 'plain' | 'inline-html' | 'block-html';
  nodes: ReactNode;
}

export interface RenderSafeHtmlOptions {
  /** Collapse block elements into inline spans (safe for compact previews inside <button> elements). */
  inline?: boolean;
  /** Render safe http/https <a> tags as clickable links. Forced false when inline=true. */
  allowLinks?: boolean;
}

interface ConvertContext {
  inline: boolean;
  allowLinks: boolean;
  insideInline: boolean;
  insideParagraph: boolean;
  insideList: boolean;
  insideLink: boolean;
  depth: number;
}

function isWhitespaceOnlyText(text: string): boolean {
  return text.replace(/[\s\u00a0]+/g, '').length === 0;
}

function isBrElement(node: ReactNode): boolean {
  return (
    typeof node === 'object' &&
    node !== null &&
    'type' in node &&
    (node as { type?: unknown }).type === 'br'
  );
}

function hasMeaningfulNodes(nodes: ReactNode[]): boolean {
  for (const node of nodes) {
    if (node === null || node === undefined || typeof node === 'boolean') continue;
    if (typeof node === 'string') {
      if (!isWhitespaceOnlyText(node)) return true;
      continue;
    }
    if (typeof node === 'number') return true;
    if (isBrElement(node)) continue;
    return true;
  }
  return false;
}

function normalizeInlineChildren(nodes: ReactNode[], trimBlockEdges: boolean): ReactNode[] {
  // Collapse 3+ consecutive <br /> elements to at most 2
  const out: ReactNode[] = [];
  let consecutiveBr = 0;

  for (const node of nodes) {
    if (node === null || node === undefined || typeof node === 'boolean') continue;
    if (isBrElement(node)) {
      consecutiveBr += 1;
      if (consecutiveBr <= 2) {
        out.push(node);
      }
    } else {
      if (!(typeof node === 'string' && isWhitespaceOnlyText(node))) {
        consecutiveBr = 0;
      }
      out.push(node);
    }
  }

  if (trimBlockEdges) {
    while (
      out.length > 0 &&
      (isBrElement(out[0]) || (typeof out[0] === 'string' && isWhitespaceOnlyText(out[0])))
    ) {
      out.shift();
    }
    while (
      out.length > 0 &&
      (isBrElement(out[out.length - 1]) ||
        (typeof out[out.length - 1] === 'string' &&
          isWhitespaceOnlyText(out[out.length - 1] as string)))
    ) {
      out.pop();
    }
  }

  return out;
}

function hasAnyBlockOrBreakElement(root: Element): boolean {
  const stack: Element[] = Array.from(root.children);
  while (stack.length > 0) {
    const el = stack.pop()!;
    const tag = el.tagName.toLowerCase();
    if (DROP_WITH_CONTENT_TAGS.has(tag)) continue;
    if (BLOCK_OR_BREAK_TAGS.has(tag)) return true;
    for (let i = 0; i < el.children.length; i += 1) {
      stack.push(el.children[i]!);
    }
  }
  return false;
}

function containsDirectOrNestedBlock(el: Element): boolean {
  for (let i = 0; i < el.children.length; i += 1) {
    const child = el.children[i]!;
    const tag = child.tagName.toLowerCase();
    if (DROP_WITH_CONTENT_TAGS.has(tag)) continue;
    if (BLOCK_CONTAINER_TAGS.has(tag)) return true;
    if (containsDirectOrNestedBlock(child)) return true;
  }
  return false;
}

function flattenTextFromNodeList(nodes: ReactNode[]): string {
  let text = '';
  for (const node of nodes) {
    if (typeof node === 'string') {
      text += node;
    } else if (typeof node === 'number') {
      text += String(node);
    }
  }
  return text;
}

function appendInlineSegment(target: ReactNode[], segment: ReactNode[], keyPrefix: string): void {
  if (!hasMeaningfulNodes(segment)) return;
  if (target.length > 0) {
    const prevTail = target[target.length - 1];
    const nextHead = segment[0];
    const prevEndsSpace = typeof prevTail === 'string' && /\s$/.test(prevTail);
    const nextStartsSpace = typeof nextHead === 'string' && /^\s/.test(nextHead);
    if (!prevEndsSpace && !nextStartsSpace) {
      target.push(<Fragment key={`${keyPrefix}-sep`}> </Fragment>);
    }
  }
  target.push(...segment);
}

function convertChildNodes(
  parent: Node,
  keyPrefix: string,
  ctx: ConvertContext,
  opts?: { isBlockContainer?: boolean }
): ReactNode[] {
  if (ctx.depth >= MAX_DEPTH) {
    const fallbackText = parent.textContent ?? '';
    return fallbackText ? [fallbackText] : [];
  }

  const results: ReactNode[] = [];
  const childList = Array.from(parent.childNodes);

  if (ctx.inline) {
    let prevWasBlock = false;

    const ensureSpaceAfterBlock = (nextNode: ReactNode, key: string) => {
      if (!prevWasBlock || results.length === 0) return;
      const prevTail = results[results.length - 1];
      const prevEndsSpace = typeof prevTail === 'string' && /\s$/.test(prevTail);
      const nextStartsSpace = typeof nextNode === 'string' && /^\s/.test(nextNode);
      if (!prevEndsSpace && !nextStartsSpace) {
        results.push(<Fragment key={`${key}-after-block`}> </Fragment>);
      }
    };

    for (let i = 0; i < childList.length; i += 1) {
      const child = childList[i]!;
      const childKey = `${keyPrefix}-${i}`;
      if (child.nodeType === Node.TEXT_NODE) {
        const collapsed = (child.textContent ?? '').replace(/\s+/g, ' ');
        if (collapsed.length > 0) {
          if (!isWhitespaceOnlyText(collapsed)) {
            ensureSpaceAfterBlock(collapsed, childKey);
            prevWasBlock = false;
          }
          results.push(collapsed);
        }
        continue;
      }
      if (child.nodeType !== Node.ELEMENT_NODE) continue;
      const el = child as Element;
      const tag = el.tagName.toLowerCase();
      if (DROP_WITH_CONTENT_TAGS.has(tag)) continue;

      if (tag === 'br' || tag === 'hr') {
        if (results.length > 0) {
          const prev = results[results.length - 1];
          if (!(typeof prev === 'string' && /\s$/.test(prev))) {
            results.push(' ');
          }
        }
        prevWasBlock = false;
        continue;
      }

      if (BLOCK_CONTAINER_TAGS.has(tag)) {
        const inner = convertChildNodes(el, childKey, { ...ctx, depth: ctx.depth + 1 });
        if (hasMeaningfulNodes(inner)) {
          appendInlineSegment(results, inner, childKey);
          prevWasBlock = true;
        }
        continue;
      }

      const converted = convertElement(el, childKey, { ...ctx, depth: ctx.depth + 1 });
      if (converted !== null) {
        const items = Array.isArray(converted) ? converted : [converted];
        if (hasMeaningfulNodes(items)) {
          ensureSpaceAfterBlock(items[0], childKey);
          prevWasBlock = false;
          results.push(...items);
        }
      }
    }
    // Trim leading/trailing pure whitespace text
    while (
      results.length > 0 &&
      typeof results[0] === 'string' &&
      isWhitespaceOnlyText(results[0])
    ) {
      results.shift();
    }
    while (
      results.length > 0 &&
      typeof results[results.length - 1] === 'string' &&
      isWhitespaceOnlyText(results[results.length - 1] as string)
    ) {
      results.pop();
    }
    return results;
  }

  // Block-capable container: group stray top-level inline runs into <p> when sibling blocks exist
  if (opts?.isBlockContainer) {
    const hasBlockChild = childList.some(
      (n) =>
        n.nodeType === Node.ELEMENT_NODE &&
        !DROP_WITH_CONTENT_TAGS.has((n as Element).tagName.toLowerCase()) &&
        BLOCK_CONTAINER_TAGS.has((n as Element).tagName.toLowerCase())
    );

    if (hasBlockChild) {
      let inlineBuffer: ReactNode[] = [];
      let bufferIdx = 0;

      const flushInlineBuffer = () => {
        const cleaned = normalizeInlineChildren(inlineBuffer, true);
        if (hasMeaningfulNodes(cleaned)) {
          results.push(<p key={`${keyPrefix}-p-${bufferIdx}`}>{cleaned}</p>);
          bufferIdx += 1;
        }
        inlineBuffer = [];
      };

      for (let i = 0; i < childList.length; i += 1) {
        const child = childList[i]!;
        const childKey = `${keyPrefix}-${i}`;

        if (child.nodeType === Node.TEXT_NODE) {
          const raw = child.textContent ?? '';
          if (inlineBuffer.length === 0 && isWhitespaceOnlyText(raw)) {
            continue;
          }
          inlineBuffer.push(raw);
          continue;
        }

        if (child.nodeType !== Node.ELEMENT_NODE) continue;
        const el = child as Element;
        const tag = el.tagName.toLowerCase();
        if (DROP_WITH_CONTENT_TAGS.has(tag)) continue;

        if (BLOCK_CONTAINER_TAGS.has(tag)) {
          flushInlineBuffer();
          const blockNode = convertElement(el, childKey, { ...ctx, depth: ctx.depth + 1 });
          if (blockNode !== null) {
            if (Array.isArray(blockNode)) {
              results.push(...blockNode);
            } else {
              results.push(blockNode);
            }
          }
        } else {
          const inlineNode = convertElement(el, childKey, {
            ...ctx,
            insideParagraph: true,
            depth: ctx.depth + 1,
          });
          if (inlineNode !== null) {
            if (Array.isArray(inlineNode)) {
              inlineBuffer.push(...inlineNode);
            } else {
              inlineBuffer.push(inlineNode);
            }
          }
        }
      }

      flushInlineBuffer();
      return results;
    }
  }

  for (let i = 0; i < childList.length; i += 1) {
    const child = childList[i]!;
    const childKey = `${keyPrefix}-${i}`;
    if (child.nodeType === Node.TEXT_NODE) {
      const text = child.textContent ?? '';
      if (text.length > 0) {
        results.push(text);
      }
      continue;
    }
    if (child.nodeType !== Node.ELEMENT_NODE) continue;
    const el = child as Element;
    const converted = convertElement(el, childKey, { ...ctx, depth: ctx.depth + 1 });
    if (converted !== null) {
      if (Array.isArray(converted)) {
        results.push(...converted);
      } else {
        results.push(converted);
      }
    }
  }

  return results;
}

function convertElement(
  el: Element,
  key: string,
  ctx: ConvertContext
): ReactNode | ReactNode[] | null {
  const tag = el.tagName.toLowerCase();

  if (DROP_WITH_CONTENT_TAGS.has(tag)) {
    return null;
  }

  if (tag === 'br') {
    return ctx.inline ? ' ' : <br key={key} />;
  }

  if (tag === 'hr') {
    if (ctx.inline || ctx.insideInline || ctx.insideParagraph) return null;
    return <hr key={key} className="my-2 border-stone-800" />;
  }

  // Inline semantic formatting
  if (tag === 'b' || tag === 'strong') {
    const children = normalizeInlineChildren(
      convertChildNodes(el, key, { ...ctx, insideInline: true }),
      false
    );
    if (!hasMeaningfulNodes(children)) return null;
    return (
      <strong key={key} className="font-semibold">
        {children}
      </strong>
    );
  }

  if (tag === 'i' || tag === 'em' || tag === 'cite') {
    const children = normalizeInlineChildren(
      convertChildNodes(el, key, { ...ctx, insideInline: true }),
      false
    );
    if (!hasMeaningfulNodes(children)) return null;
    return (
      <em key={key} className="italic">
        {children}
      </em>
    );
  }

  if (tag === 'u' || tag === 'ins') {
    const children = normalizeInlineChildren(
      convertChildNodes(el, key, { ...ctx, insideInline: true }),
      false
    );
    if (!hasMeaningfulNodes(children)) return null;
    return (
      <u key={key} className="underline decoration-stone-500/70 underline-offset-2">
        {children}
      </u>
    );
  }

  if (tag === 's' || tag === 'del' || tag === 'strike') {
    const children = normalizeInlineChildren(
      convertChildNodes(el, key, { ...ctx, insideInline: true }),
      false
    );
    if (!hasMeaningfulNodes(children)) return null;
    return (
      <s key={key} className="line-through opacity-80">
        {children}
      </s>
    );
  }

  if (tag === 'sup') {
    const children = normalizeInlineChildren(
      convertChildNodes(el, key, { ...ctx, insideInline: true }),
      false
    );
    if (!hasMeaningfulNodes(children)) return null;
    return (
      <sup key={key} className="text-[0.75em]">
        {children}
      </sup>
    );
  }

  if (tag === 'sub') {
    const children = normalizeInlineChildren(
      convertChildNodes(el, key, { ...ctx, insideInline: true }),
      false
    );
    if (!hasMeaningfulNodes(children)) return null;
    return (
      <sub key={key} className="text-[0.75em]">
        {children}
      </sub>
    );
  }

  if (tag === 'code') {
    const children = normalizeInlineChildren(
      convertChildNodes(el, key, { ...ctx, insideInline: true }),
      false
    );
    if (!hasMeaningfulNodes(children)) return null;
    return (
      <code
        key={key}
        className="rounded bg-stone-800/80 px-1 py-0.5 font-mono text-[0.9em] text-stone-200"
      >
        {children}
      </code>
    );
  }

  if (tag === 'a') {
    const children = normalizeInlineChildren(
      convertChildNodes(el, key, { ...ctx, insideInline: true, insideLink: true }),
      false
    );
    if (!hasMeaningfulNodes(children)) return null;
    const safeHref =
      ctx.allowLinks && !ctx.inline && !ctx.insideLink
        ? sanitizeSafeHref(el.getAttribute('href'))
        : null;
    if (!safeHref) {
      return <Fragment key={key}>{children}</Fragment>;
    }
    return (
      <a
        key={key}
        href={safeHref}
        target="_blank"
        rel="noopener noreferrer"
        onClick={(e) => e.stopPropagation()}
        className="text-amber-400 underline decoration-amber-400/50 underline-offset-2 transition hover:text-amber-300"
      >
        {children}
      </a>
    );
  }

  // Block elements (only emitted when not inline and not inside an inline/paragraph context)
  if (tag === 'p') {
    if (ctx.inline || ctx.insideInline || ctx.insideParagraph) {
      const children = normalizeInlineChildren(convertChildNodes(el, key, ctx), true);
      return hasMeaningfulNodes(children) ? children : null;
    }
    if (containsDirectOrNestedBlock(el)) {
      const children = convertChildNodes(el, key, ctx, { isBlockContainer: true });
      return children.length > 0 ? children : null;
    }
    const children = normalizeInlineChildren(
      convertChildNodes(el, key, { ...ctx, insideParagraph: true }),
      true
    );
    if (!hasMeaningfulNodes(children)) return null;
    return <p key={key}>{children}</p>;
  }

  if (
    tag === 'h1' ||
    tag === 'h2' ||
    tag === 'h3' ||
    tag === 'h4' ||
    tag === 'h5' ||
    tag === 'h6'
  ) {
    const children = normalizeInlineChildren(
      convertChildNodes(el, key, { ...ctx, insideInline: true }),
      true
    );
    if (!hasMeaningfulNodes(children)) return null;
    if (ctx.inline || ctx.insideInline || ctx.insideParagraph) {
      return (
        <strong key={key} className="font-semibold">
          {children}
        </strong>
      );
    }
    return (
      <p key={key} className="font-semibold text-stone-100">
        {children}
      </p>
    );
  }

  if (tag === 'ul' || tag === 'ol') {
    if (ctx.inline || ctx.insideInline || ctx.insideParagraph) {
      const flat: ReactNode[] = [];
      const items = Array.from(el.children).filter((c) => c.tagName.toLowerCase() === 'li');
      for (let i = 0; i < items.length; i += 1) {
        const inner = normalizeInlineChildren(
          convertChildNodes(items[i]!, `${key}-li-${i}`, { ...ctx, insideInline: true }),
          true
        );
        appendInlineSegment(flat, inner, `${key}-li-${i}`);
      }
      return flat.length > 0 ? flat : null;
    }

    const listItems: ReactNode[] = [];
    const childNodes = Array.from(el.childNodes);
    for (let i = 0; i < childNodes.length; i += 1) {
      const child = childNodes[i]!;
      if (child.nodeType !== Node.ELEMENT_NODE) continue;
      const childEl = child as Element;
      const childTag = childEl.tagName.toLowerCase();
      if (childTag === 'li') {
        const itemNode = convertElement(childEl, `${key}-${i}`, {
          ...ctx,
          insideList: true,
          depth: ctx.depth + 1,
        });
        if (itemNode !== null) {
          if (Array.isArray(itemNode)) {
            listItems.push(...itemNode);
          } else {
            listItems.push(itemNode);
          }
        }
      }
    }
    if (listItems.length === 0) return null;

    if (tag === 'ol') {
      return (
        <ol key={key} className="list-decimal space-y-1 pl-5">
          {listItems}
        </ol>
      );
    }
    return (
      <ul key={key} className="list-disc space-y-1 pl-5">
        {listItems}
      </ul>
    );
  }

  if (tag === 'li') {
    if (ctx.inline || ctx.insideInline || ctx.insideParagraph) {
      const children = normalizeInlineChildren(convertChildNodes(el, key, ctx), true);
      return hasMeaningfulNodes(children) ? children : null;
    }
    const children = containsDirectOrNestedBlock(el)
      ? convertChildNodes(el, key, { ...ctx, insideList: false }, { isBlockContainer: true })
      : normalizeInlineChildren(
          convertChildNodes(el, key, { ...ctx, insideList: false, insideParagraph: true }),
          true
        );
    if (!hasMeaningfulNodes(children)) return null;
    if (!ctx.insideList) {
      return <p key={key}>• {children}</p>;
    }
    return (
      <li key={key} className="space-y-1.5">
        {children}
      </li>
    );
  }

  if (tag === 'blockquote') {
    if (ctx.inline || ctx.insideInline || ctx.insideParagraph) {
      const children = normalizeInlineChildren(convertChildNodes(el, key, ctx), true);
      return hasMeaningfulNodes(children) ? children : null;
    }
    const children = convertChildNodes(el, key, ctx, { isBlockContainer: true });
    const cleaned = containsDirectOrNestedBlock(el)
      ? children
      : normalizeInlineChildren(children, true);
    if (!hasMeaningfulNodes(cleaned)) return null;
    return (
      <blockquote
        key={key}
        className="space-y-2 border-l-2 border-stone-700 pl-3 italic text-stone-400"
      >
        {cleaned}
      </blockquote>
    );
  }

  if (tag === 'pre') {
    const text = el.textContent?.trim() ?? '';
    if (!text) return null;
    if (ctx.inline || ctx.insideInline || ctx.insideParagraph) {
      return text;
    }
    return (
      <pre
        key={key}
        className="overflow-x-auto rounded-lg border border-stone-800 bg-stone-950/70 p-2.5 font-mono text-xs text-stone-300"
      >
        {text}
      </pre>
    );
  }

  if (tag === 'div' || tag === 'section' || tag === 'article' || tag === 'tr') {
    if (ctx.inline || ctx.insideInline || ctx.insideParagraph) {
      const children = normalizeInlineChildren(convertChildNodes(el, key, ctx), true);
      return hasMeaningfulNodes(children) ? children : null;
    }
    if (containsDirectOrNestedBlock(el)) {
      const children = convertChildNodes(el, key, ctx, { isBlockContainer: true });
      return children.length > 0 ? children : null;
    }
    const children = normalizeInlineChildren(
      convertChildNodes(el, key, { ...ctx, insideParagraph: true }),
      true
    );
    if (!hasMeaningfulNodes(children)) return null;
    return <p key={key}>{children}</p>;
  }

  // Harmless wrapper/unknown tags (span, font, center, small, mark, table cells, etc.):
  // strip the tag & all attributes, keep safe child content.
  const unwrapped = convertChildNodes(el, key, ctx);
  if (unwrapped.length === 0) return null;
  if (tag === 'td' || tag === 'th') {
    const textCheck = flattenTextFromNodeList(unwrapped);
    if (isWhitespaceOnlyText(textCheck) && !hasMeaningfulNodes(unwrapped)) return null;
  }
  return unwrapped;
}

/**
 * Safely parses an HTML string using the browser's inert DOMParser and converts
 * it into pure React elements using a strict tag allowlist (no dangerouslySetInnerHTML).
 */
export function renderSafeHtml(
  input: string,
  options: RenderSafeHtmlOptions = {}
): RenderSafeHtmlResult {
  const inline = Boolean(options.inline);
  const allowLinks = inline ? false : (options.allowLinks ?? true);

  if (!hasHtmlMarkup(input)) {
    return {
      mode: 'plain',
      nodes: inline ? input.replace(/\s+/g, ' ').trim() : input,
    };
  }

  if (typeof DOMParser === 'undefined') {
    const fallback = input.replace(/<[^>]+>/g, '').trim();
    return { mode: 'plain', nodes: fallback };
  }

  const doc = new DOMParser().parseFromString(input, 'text/html');
  const body = doc.body;
  const hasBlockOrBreak = !inline && hasAnyBlockOrBreakElement(body);

  const ctx: ConvertContext = {
    inline,
    allowLinks,
    insideInline: inline,
    insideParagraph: false,
    insideList: false,
    insideLink: false,
    depth: 0,
  };

  const rawNodes = convertChildNodes(body, 'rt', ctx, {
    isBlockContainer: hasBlockOrBreak,
  });

  const hasRenderedBlock =
    hasBlockOrBreak &&
    Array.from(body.childNodes).some(
      (n) =>
        n.nodeType === Node.ELEMENT_NODE &&
        !DROP_WITH_CONTENT_TAGS.has((n as Element).tagName.toLowerCase()) &&
        BLOCK_CONTAINER_TAGS.has((n as Element).tagName.toLowerCase())
    );

  const nodes = hasRenderedBlock ? rawNodes : normalizeInlineChildren(rawNodes, hasBlockOrBreak);

  return {
    mode: hasBlockOrBreak ? 'block-html' : 'inline-html',
    nodes,
  };
}

function escapeHtmlText(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function escapeHtmlAttr(value: string): string {
  return escapeHtmlText(value).replace(/"/g, '&quot;');
}

function plainTextToEditorHtml(input: string): string {
  const normalized = input.replace(/\r\n?/g, '\n').trim();
  if (!normalized) return '';
  return normalized
    .split(/\n\s*\n+/)
    .map((para) => {
      const lines = para
        .split('\n')
        .map((line) => escapeHtmlText(line))
        .join('<br>');
      return `<p>${lines}</p>`;
    })
    .join('');
}

function hasMeaningfulHtmlString(html: string): boolean {
  const stripped = html
    .replace(/<br\s*\/?>/gi, '')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/[\s\u00a0]+/g, '');
  return stripped.length > 0;
}

function serializeEditorChildNodes(
  parent: Node,
  opts: {
    preserveNewlines: boolean;
    isBlockContainer: boolean;
    insideInline: boolean;
    insideParagraph: boolean;
    insideList: boolean;
    insideLink: boolean;
    depth: number;
  }
): string {
  if (opts.depth >= MAX_DEPTH) {
    return escapeHtmlText(parent.textContent ?? '');
  }

  const children = Array.from(parent.childNodes);

  if (opts.isBlockContainer) {
    const hasBlockChild = children.some(
      (n) =>
        n.nodeType === Node.ELEMENT_NODE &&
        !DROP_WITH_CONTENT_TAGS.has((n as Element).tagName.toLowerCase()) &&
        BLOCK_CONTAINER_TAGS.has((n as Element).tagName.toLowerCase())
    );

    if (hasBlockChild) {
      let out = '';
      let inlineBuf = '';

      const flushInline = () => {
        const cleaned = inlineBuf.replace(/^(?:\s|<br>)+|(?:\s|<br>)+$/gi, '');
        if (hasMeaningfulHtmlString(cleaned)) {
          out += `<p>${cleaned}</p>`;
        }
        inlineBuf = '';
      };

      for (const child of children) {
        if (child.nodeType === Node.TEXT_NODE) {
          const raw = child.textContent ?? '';
          if (!inlineBuf && isWhitespaceOnlyText(raw)) continue;
          inlineBuf += escapeHtmlText(raw);
          continue;
        }
        if (child.nodeType !== Node.ELEMENT_NODE) continue;
        const el = child as Element;
        const tag = el.tagName.toLowerCase();
        if (DROP_WITH_CONTENT_TAGS.has(tag)) continue;

        if (BLOCK_CONTAINER_TAGS.has(tag)) {
          flushInline();
          out += serializeEditorElement(el, { ...opts, depth: opts.depth + 1 });
        } else {
          inlineBuf += serializeEditorElement(el, {
            ...opts,
            isBlockContainer: false,
            insideParagraph: true,
            depth: opts.depth + 1,
          });
        }
      }

      flushInline();
      return out;
    }
  }

  let out = '';
  for (const child of children) {
    if (child.nodeType === Node.TEXT_NODE) {
      const raw = child.textContent ?? '';
      if (!raw) continue;
      if (opts.preserveNewlines) {
        out += escapeHtmlText(raw.replace(/\r\n?/g, '\n')).replace(/\n/g, '<br>');
      } else {
        out += escapeHtmlText(raw);
      }
      continue;
    }
    if (child.nodeType !== Node.ELEMENT_NODE) continue;
    out += serializeEditorElement(child as Element, { ...opts, depth: opts.depth + 1 });
  }
  return out;
}

function serializeEditorElement(
  el: Element,
  opts: {
    preserveNewlines: boolean;
    isBlockContainer: boolean;
    insideInline: boolean;
    insideParagraph: boolean;
    insideList: boolean;
    insideLink: boolean;
    depth: number;
  }
): string {
  const tag = el.tagName.toLowerCase();
  if (DROP_WITH_CONTENT_TAGS.has(tag)) return '';

  if (tag === 'br') return '<br>';
  if (tag === 'hr') {
    return opts.insideInline || opts.insideParagraph ? '' : '<hr>';
  }

  if (tag === 'b' || tag === 'strong') {
    const inner = serializeEditorChildNodes(el, {
      ...opts,
      isBlockContainer: false,
      insideInline: true,
    });
    return hasMeaningfulHtmlString(inner) ? `<strong>${inner}</strong>` : '';
  }

  if (tag === 'i' || tag === 'em' || tag === 'cite') {
    const inner = serializeEditorChildNodes(el, {
      ...opts,
      isBlockContainer: false,
      insideInline: true,
    });
    return hasMeaningfulHtmlString(inner) ? `<em>${inner}</em>` : '';
  }

  if (tag === 'u' || tag === 'ins') {
    const inner = serializeEditorChildNodes(el, {
      ...opts,
      isBlockContainer: false,
      insideInline: true,
    });
    return hasMeaningfulHtmlString(inner) ? `<u>${inner}</u>` : '';
  }

  if (tag === 's' || tag === 'del' || tag === 'strike') {
    const inner = serializeEditorChildNodes(el, {
      ...opts,
      isBlockContainer: false,
      insideInline: true,
    });
    return hasMeaningfulHtmlString(inner) ? `<s>${inner}</s>` : '';
  }

  if (tag === 'code') {
    const inner = serializeEditorChildNodes(el, {
      ...opts,
      isBlockContainer: false,
      insideInline: true,
    });
    return hasMeaningfulHtmlString(inner) ? `<code>${inner}</code>` : '';
  }

  if (tag === 'a') {
    const inner = serializeEditorChildNodes(el, {
      ...opts,
      isBlockContainer: false,
      insideInline: true,
      insideLink: true,
    });
    if (!hasMeaningfulHtmlString(inner)) return '';
    const safeHref = !opts.insideLink ? sanitizeSafeHref(el.getAttribute('href')) : null;
    if (!safeHref) return inner;
    return `<a href="${escapeHtmlAttr(safeHref)}" target="_blank" rel="noopener noreferrer">${inner}</a>`;
  }

  if (
    tag === 'h1' ||
    tag === 'h2' ||
    tag === 'h3' ||
    tag === 'h4' ||
    tag === 'h5' ||
    tag === 'h6'
  ) {
    const inner = serializeEditorChildNodes(el, {
      ...opts,
      isBlockContainer: false,
      insideInline: true,
    }).replace(/^(?:\s|<br>)+|(?:\s|<br>)+$/gi, '');
    if (!hasMeaningfulHtmlString(inner)) return '';
    if (opts.insideInline || opts.insideParagraph) {
      return `<strong>${inner}</strong>`;
    }
    return `<p><strong>${inner}</strong></p>`;
  }

  if (tag === 'p' || tag === 'div' || tag === 'section' || tag === 'article' || tag === 'tr') {
    if (opts.insideInline || opts.insideParagraph) {
      return serializeEditorChildNodes(el, { ...opts, isBlockContainer: false });
    }
    if (containsDirectOrNestedBlock(el)) {
      return serializeEditorChildNodes(el, { ...opts, isBlockContainer: true });
    }
    const inner = serializeEditorChildNodes(el, {
      ...opts,
      isBlockContainer: false,
      insideParagraph: true,
    }).replace(/^(?:\s|<br>)+|(?:\s|<br>)+$/gi, '');
    return hasMeaningfulHtmlString(inner) ? `<p>${inner}</p>` : '';
  }

  if (tag === 'ul' || tag === 'ol') {
    if (opts.insideInline || opts.insideParagraph) {
      return serializeEditorChildNodes(el, { ...opts, isBlockContainer: false });
    }
    let itemsHtml = '';
    for (const child of Array.from(el.childNodes)) {
      if (child.nodeType !== Node.ELEMENT_NODE) continue;
      const childEl = child as Element;
      if (childEl.tagName.toLowerCase() === 'li') {
        itemsHtml += serializeEditorElement(childEl, {
          ...opts,
          insideList: true,
          depth: opts.depth + 1,
        });
      }
    }
    return itemsHtml ? `<${tag}>${itemsHtml}</${tag}>` : '';
  }

  if (tag === 'li') {
    const inner = containsDirectOrNestedBlock(el)
      ? serializeEditorChildNodes(el, { ...opts, insideList: false, isBlockContainer: true })
      : serializeEditorChildNodes(el, {
          ...opts,
          insideList: false,
          isBlockContainer: false,
          insideParagraph: true,
        }).replace(/^(?:\s|<br>)+|(?:\s|<br>)+$/gi, '');
    if (!hasMeaningfulHtmlString(inner)) return '';
    if (!opts.insideList) return `<p>• ${inner}</p>`;
    return `<li>${inner}</li>`;
  }

  if (tag === 'blockquote') {
    if (opts.insideInline || opts.insideParagraph) {
      return serializeEditorChildNodes(el, { ...opts, isBlockContainer: false });
    }
    const inner = containsDirectOrNestedBlock(el)
      ? serializeEditorChildNodes(el, { ...opts, isBlockContainer: true })
      : serializeEditorChildNodes(el, {
          ...opts,
          isBlockContainer: false,
          insideParagraph: true,
        }).replace(/^(?:\s|<br>)+|(?:\s|<br>)+$/gi, '');
    if (!hasMeaningfulHtmlString(inner)) return '';
    return containsDirectOrNestedBlock(el)
      ? `<blockquote>${inner}</blockquote>`
      : `<blockquote><p>${inner}</p></blockquote>`;
  }

  if (tag === 'pre') {
    const text = el.textContent?.trim() ?? '';
    if (!text) return '';
    return opts.insideInline || opts.insideParagraph
      ? escapeHtmlText(text)
      : `<p><code>${escapeHtmlText(text)}</code></p>`;
  }

  return serializeEditorChildNodes(el, { ...opts, isBlockContainer: false });
}

/**
 * Converts plain text (preserving paragraph & line breaks) or raw HTML into
 * sanitized, Tiptap-ready HTML using the same strict allowlist as renderSafeHtml.
 */
export function prepareEditorHtml(input: string): string {
  if (!input?.trim()) return '';
  if (!hasHtmlMarkup(input)) {
    return plainTextToEditorHtml(input);
  }
  if (typeof DOMParser === 'undefined') {
    return plainTextToEditorHtml(input.replace(/<[^>]+>/g, ''));
  }

  const doc = new DOMParser().parseFromString(input, 'text/html');
  const body = doc.body;
  const hasBlockOrBreak = hasAnyBlockOrBreakElement(body);

  if (!hasBlockOrBreak) {
    // Inline-only HTML (e.g. "<b>Lead</b>\n\nSecond paragraph"): split blank lines into paragraphs
    const inlineHtml = serializeEditorChildNodes(body, {
      preserveNewlines: true,
      isBlockContainer: false,
      insideInline: false,
      insideParagraph: true,
      insideList: false,
      insideLink: false,
      depth: 0,
    }).trim();
    if (!hasMeaningfulHtmlString(inlineHtml)) return '';
    const paragraphs = inlineHtml
      .split(/(?:<br>\s*){2,}/i)
      .map((part) => part.replace(/^(?:\s|<br>)+|(?:\s|<br>)+$/gi, ''))
      .filter((part) => hasMeaningfulHtmlString(part));
    return paragraphs.map((p) => `<p>${p}</p>`).join('');
  }

  const serialized = serializeEditorChildNodes(body, {
    preserveNewlines: false,
    isBlockContainer: true,
    insideInline: false,
    insideParagraph: false,
    insideList: false,
    insideLink: false,
    depth: 0,
  });

  if (!hasMeaningfulHtmlString(serialized)) return '';

  // If the top-level only had inline text + <br> (no wrapping <p>), wrap into <p>
  const startsWithBlock = /^<(?:p|ul|ol|blockquote|hr)\b/i.test(serialized.trim());
  if (!startsWithBlock) {
    const trimmed = serialized.replace(/^(?:\s|<br>)+|(?:\s|<br>)+$/gi, '');
    return trimmed ? `<p>${trimmed}</p>` : '';
  }

  return serialized;
}

/**
 * Normalizes Tiptap's HTML output so an empty editor ("<p></p>") becomes ""
 * (allowing forms to clear a description to null cleanly).
 */
export function normalizeEditorOutputHtml(html: string, isEmpty: boolean): string {
  if (isEmpty) return '';
  if (!hasMeaningfulHtmlString(html)) return '';
  return html.trim();
}
