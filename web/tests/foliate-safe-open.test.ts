import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { isSafeEbookResourceUrl, sanitizeEbookDocumentMarkup } from '../src/lib/foliate-safe-open';
import { type DomTestEnvironment, setupDomEnvironment } from './helpers/dom-setup';

describe('foliate-safe-open sanitization (F-01)', () => {
  let env: DomTestEnvironment;
  let savedDomParser: PropertyDescriptor | undefined;
  let savedXmlSerializer: PropertyDescriptor | undefined;

  beforeAll(() => {
    env = setupDomEnvironment();
    savedDomParser = Object.getOwnPropertyDescriptor(globalThis, 'DOMParser');
    savedXmlSerializer = Object.getOwnPropertyDescriptor(globalThis, 'XMLSerializer');
    Object.defineProperty(globalThis, 'DOMParser', {
      configurable: true,
      writable: true,
      value: env.window.DOMParser,
    });
    Object.defineProperty(globalThis, 'XMLSerializer', {
      configurable: true,
      writable: true,
      value: env.window.XMLSerializer,
    });
  });

  afterAll(() => {
    if (savedDomParser) Object.defineProperty(globalThis, 'DOMParser', savedDomParser);
    else delete (globalThis as Record<string, unknown>).DOMParser;
    if (savedXmlSerializer) Object.defineProperty(globalThis, 'XMLSerializer', savedXmlSerializer);
    else delete (globalThis as Record<string, unknown>).XMLSerializer;
    env?.cleanup();
  });

  it('validates ebook resource URLs strictly', () => {
    expect(isSafeEbookResourceUrl('chapter2.xhtml#sec1')).toBe(true);
    expect(isSafeEbookResourceUrl('#footnote-1')).toBe(true);
    expect(isSafeEbookResourceUrl('blob:https://books.example.com/1234')).toBe(true);
    expect(isSafeEbookResourceUrl('https://example.com/page')).toBe(true);
    expect(isSafeEbookResourceUrl('mailto:author@example.com')).toBe(true);
    expect(isSafeEbookResourceUrl('data:image/png;base64,AAAA')).toBe(true);

    expect(isSafeEbookResourceUrl('javascript:alert(1)')).toBe(false);
    expect(isSafeEbookResourceUrl('  java\tscript:alert(1)')).toBe(false);
    expect(isSafeEbookResourceUrl('JAVASCRIPT:void(0)')).toBe(false);
    expect(isSafeEbookResourceUrl('vbscript:msgbox(1)')).toBe(false);
    expect(isSafeEbookResourceUrl('data:text/html,<script>alert(1)</script>')).toBe(false);
    expect(isSafeEbookResourceUrl('data:image/svg+xml,<svg onload=alert(1)>')).toBe(false);
    expect(isSafeEbookResourceUrl('//evil.example.com/script.js')).toBe(false);
  });

  it('strips scripts, active tags, event handlers, meta refresh, and unsafe URIs from XHTML', () => {
    const raw = `<?xml version="1.0" encoding="utf-8"?>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:xlink="http://www.w3.org/1999/xlink">
  <head>
    <title>Chapter 1</title>
    <meta http-equiv="refresh" content="0;url=https://evil.example" />
    <base href="https://evil.example/" />
    <script>window.__xss = 1;</script>
  </head>
  <body onload="window.__xss = 2">
    <p class="lead">Safe paragraph text.</p>
    <img src="blob:https://books.example/img-1" onerror="window.__xss = 3" alt="cover" />
    <a href="javascript:window.__xss = 4">Bad Link</a>
    <a xlink:href="javascript:window.__xss = 5">Bad XLink</a>
    <a href="chapter2.xhtml#top">Good Link</a>
    <iframe src="https://evil.example"></iframe>
    <object data="https://evil.example/a.swf"></object>
    <embed src="https://evil.example/b.swf" />
    <svg viewBox="0 0 10 10">
      <image xlink:href="blob:https://books.example/svg-img" />
      <animate attributeName="href" values="javascript:alert(1)" />
      <rect width="10" height="10" onclick="alert(1)" />
    </svg>
  </body>
</html>`;

    const cleaned = sanitizeEbookDocumentMarkup(raw, 'application/xhtml+xml');
    expect(cleaned).not.toContain('<script');
    expect(cleaned).not.toContain('<iframe');
    expect(cleaned).not.toContain('<object');
    expect(cleaned).not.toContain('<embed');
    expect(cleaned).not.toContain('<base');
    expect(cleaned).not.toContain('http-equiv="refresh"');
    expect(cleaned).not.toContain('onload=');
    expect(cleaned).not.toContain('onerror=');
    expect(cleaned).not.toContain('onclick=');
    expect(cleaned).not.toContain('javascript:');
    expect(cleaned).not.toContain('<animate');

    expect(cleaned).toContain('Safe paragraph text.');
    expect(cleaned).toContain('blob:https://books.example/img-1');
    expect(cleaned).toContain('chapter2.xhtml#top');
    expect(cleaned).toContain('blob:https://books.example/svg-img');
  });

  it('sanitizes malformed XHTML via HTML fallback instead of leaving scripts intact', () => {
    const broken = '<html><body><script>window.__bad=1</script><p>Hi</p><div>';
    const cleaned = sanitizeEbookDocumentMarkup(broken, 'application/xhtml+xml');
    expect(cleaned).not.toContain('<script');
    expect(cleaned).toContain('Hi');
  });

  it('sanitizes HTML chapters (MOBI/AZW3)', () => {
    const raw =
      '<!DOCTYPE html><html><head></head><body><p onmouseover="x()">Hello</p><script>bad()</script><a href="data:text/html,hi">x</a></body></html>';
    const cleaned = sanitizeEbookDocumentMarkup(raw, 'text/html');
    expect(cleaned).not.toContain('<script');
    expect(cleaned).not.toContain('onmouseover');
    expect(cleaned).not.toContain('data:text/html');
    expect(cleaned).toContain('Hello');
  });
});
