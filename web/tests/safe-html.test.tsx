import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { cleanup, render } from '@testing-library/react';
import {
  hasHtmlMarkup,
  normalizeEditorOutputHtml,
  prepareEditorHtml,
  renderSafeHtml,
  sanitizeSafeHref,
} from '../src/lib/safe-html';
import { type DomTestEnvironment, setupDomEnvironment } from './helpers/dom-setup';

let dom: DomTestEnvironment;
let prevDomParser: unknown;
let prevNode: unknown;

beforeEach(() => {
  dom = setupDomEnvironment();
  prevDomParser = (globalThis as Record<string, unknown>).DOMParser;
  prevNode = (globalThis as Record<string, unknown>).Node;
  (globalThis as Record<string, unknown>).DOMParser = dom.window.DOMParser;
  (globalThis as Record<string, unknown>).Node = dom.window.Node;
});

afterEach(() => {
  cleanup();
  if (prevDomParser === undefined) {
    delete (globalThis as Record<string, unknown>).DOMParser;
  } else {
    (globalThis as Record<string, unknown>).DOMParser = prevDomParser;
  }
  if (prevNode === undefined) {
    delete (globalThis as Record<string, unknown>).Node;
  } else {
    (globalThis as Record<string, unknown>).Node = prevNode;
  }
  dom.cleanup();
});

describe('safe-html', () => {
  describe('hasHtmlMarkup', () => {
    it('detects real HTML tags while avoiding plain-text angle-bracket false positives', () => {
      expect(hasHtmlMarkup('<p>Hello world</p>')).toBe(true);
      expect(hasHtmlMarkup('Line 1<br>Line 2')).toBe(true);
      expect(hasHtmlMarkup('<a href="https://example.com">link</a>')).toBe(true);

      expect(hasHtmlMarkup('Plain description text')).toBe(false);
      expect(hasHtmlMarkup('a < b and c > d')).toBe(false);
      expect(hasHtmlMarkup('I <3 audiobooks')).toBe(false);
      expect(hasHtmlMarkup('<System Alert: Level Up!>')).toBe(false);
      expect(hasHtmlMarkup('<I am the System>')).toBe(false);
    });
  });

  describe('sanitizeSafeHref', () => {
    it('allows only http and https URLs and rejects dangerous protocols', () => {
      expect(sanitizeSafeHref('https://example.com/book?id=1')).toBe(
        'https://example.com/book?id=1'
      );
      expect(sanitizeSafeHref('http://example.com')).toBe('http://example.com/');
      expect(sanitizeSafeHref('  https://example.com/path  ')).toBe('https://example.com/path');

      expect(sanitizeSafeHref(null)).toBeNull();
      expect(sanitizeSafeHref('')).toBeNull();
      expect(sanitizeSafeHref('   ')).toBeNull();
      expect(sanitizeSafeHref('javascript:alert(1)')).toBeNull();
      expect(sanitizeSafeHref('JAVASCRIPT:alert(1)')).toBeNull();
      expect(sanitizeSafeHref('data:text/html,<script>alert(1)</script>')).toBeNull();
      expect(sanitizeSafeHref('vbscript:msgbox(1)')).toBeNull();
      expect(sanitizeSafeHref('//evil.example.com/phish')).toBeNull();
      expect(sanitizeSafeHref('not a url')).toBeNull();
    });
  });

  describe('renderSafeHtml', () => {
    it('returns plain mode for non-HTML text', () => {
      const result = renderSafeHtml('A simple summary with no markup.');
      expect(result.mode).toBe('plain');
      const { container } = render(<div>{result.nodes}</div>);
      expect(container.textContent).toBe('A simple summary with no markup.');
    });

    it('drops dangerous tags including their inner content and strips event handlers', () => {
      const malicious =
        '<p onclick="alert(1)" style="color:red">Safe <b>bold</b>' +
        '<script>window.pwned = true;</script>' +
        '<style>body { display: none; }</style>' +
        '<iframe src="https://evil.test">frame text</iframe>' +
        '<svg><onload>svg text</onload></svg>' +
        '<img src=x onerror="alert(2)">' +
        '</p>';

      const result = renderSafeHtml(malicious);
      expect(result.mode).toBe('block-html');
      const { container } = render(<div>{result.nodes}</div>);

      expect(container.querySelector('script')).toBeNull();
      expect(container.querySelector('style')).toBeNull();
      expect(container.querySelector('iframe')).toBeNull();
      expect(container.querySelector('svg')).toBeNull();
      expect(container.querySelector('img')).toBeNull();
      expect(container.textContent).not.toContain('window.pwned');
      expect(container.textContent).not.toContain('display: none');
      expect(container.textContent).not.toContain('frame text');
      expect(container.textContent).toContain('Safe bold');

      const p = container.querySelector('p');
      expect(p).not.toBeNull();
      expect(p?.getAttribute('onclick')).toBeNull();
      expect(p?.getAttribute('style')).toBeNull();
      expect(container.querySelector('strong, b')?.textContent).toBe('bold');
    });

    it('sanitizes anchor hrefs, adds rel/target on safe links, and unwraps unsafe links', () => {
      const html =
        '<p><a href="https://example.com/info">Valid</a> ' +
        '<a href="javascript:alert(1)">BadJS</a> ' +
        '<a href="data:text/html,hi">BadData</a></p>';

      const result = renderSafeHtml(html);
      const { container } = render(<div>{result.nodes}</div>);

      const links = container.querySelectorAll('a');
      expect(links.length).toBe(1);
      expect(links[0]?.getAttribute('href')).toBe('https://example.com/info');
      expect(links[0]?.getAttribute('target')).toBe('_blank');
      expect(links[0]?.getAttribute('rel')).toBe('noopener noreferrer');
      expect(container.textContent).toContain('BadJS');
      expect(container.textContent).toContain('BadData');
    });

    it('unwraps links and flattens blocks in inline mode', () => {
      const html = '<p>First paragraph</p><p><a href="https://example.com">Second</a></p>';
      const result = renderSafeHtml(html, { inline: true });
      expect(result.mode).toBe('inline-html');
      const { container } = render(<span>{result.nodes}</span>);

      expect(container.querySelector('p')).toBeNull();
      expect(container.querySelector('a')).toBeNull();
      expect(container.textContent).toContain('First paragraph');
      expect(container.textContent).toContain('Second');
    });

    it('collapses 3+ consecutive <br> tags to at most 2', () => {
      const html = '<p>Line 1<br><br><br><br>Line 2</p>';
      const result = renderSafeHtml(html);
      const { container } = render(<div>{result.nodes}</div>);
      expect(container.querySelectorAll('br').length).toBeLessThanOrEqual(2);
    });

    it('caps excessive nesting depth without crashing', () => {
      const depth = 50;
      const deeplyNested = `${'<div>'.repeat(depth)}Deep text${'</div>'.repeat(depth)}`;
      const result = renderSafeHtml(deeplyNested);
      const { container } = render(<div>{result.nodes}</div>);
      expect(container.textContent).toContain('Deep text');
    });
  });

  describe('prepareEditorHtml & normalizeEditorOutputHtml', () => {
    it('converts plain text paragraphs and escapes HTML entities safely', () => {
      const prepared = prepareEditorHtml('First & <best>\n\nSecond paragraph');
      expect(prepared).toContain('&amp;');
      expect(prepared).toContain('&lt;best&gt;');
      expect(prepared).toContain('<p>');
      expect(prepared).toContain('Second paragraph');
    });

    it('strips scripts and unsafe hrefs when preparing raw HTML for the editor', () => {
      const prepared = prepareEditorHtml(
        '<p>Hello <script>evil()</script><a href="javascript:alert(1)">click</a></p>'
      );
      expect(prepared).not.toContain('<script');
      expect(prepared).not.toContain('evil()');
      expect(prepared).not.toContain('javascript:');
      expect(prepared).toContain('Hello');
      expect(prepared).toContain('click');
    });

    it('normalizes empty editor HTML to empty string', () => {
      expect(normalizeEditorOutputHtml('<p></p>', true)).toBe('');
      expect(normalizeEditorOutputHtml('<p><br></p>', false)).toBe('');
      expect(normalizeEditorOutputHtml('<p>&nbsp;  </p>', false)).toBe('');
      expect(normalizeEditorOutputHtml('<p>Real content</p>', false)).toBe('<p>Real content</p>');
    });
  });
});
