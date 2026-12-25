import { describe, expect, test } from 'bun:test';
import { sanitizeAudibleHtml, stripHtmlToText } from './html-sanitize';

describe('audible html-sanitize', () => {
  test('stripHtmlToText decodes entities and preserves paragraph breaks', () => {
    expect(stripHtmlToText(null)).toBeNull();
    expect(stripHtmlToText('   ')).toBeNull();
    expect(
      stripHtmlToText('<p>Hello &amp; welcome<br/>Line 2</p><ul><li>Item &#39;A&#39;</li></ul>')
    ).toBe("Hello & welcome\nLine 2\n\n• Item 'A'");
  });

  test('sanitizeAudibleHtml strips script, iframe, and event handler attributes while keeping safe formatting', () => {
    const dirty =
      '<p onclick="alert(1)">Hello <b>world</b><script>evil()</script><iframe src="https://evil.example"></iframe></p>';
    const clean = sanitizeAudibleHtml(dirty);
    expect(clean).not.toBeNull();
    expect(clean!).toContain('Hello');
    expect(clean!).toContain('<b>world</b>');
    expect(clean!).not.toContain('<script');
    expect(clean!).not.toContain('evil()');
    expect(clean!).not.toContain('<iframe');
    expect(clean!).not.toContain('onclick');
  });

  test('sanitizeAudibleHtml blocks slash-delimited, unmodeled, and quoted-> breakout XSS vectors', () => {
    const vectors = [
      '<img/src=x onerror=alert(1)>',
      '<svg/onload=alert(1)>',
      '<details open ontoggle=alert(1)>x</details>',
      '<body onload=alert(1)>hi</body>',
      '<input autofocus onfocus=alert(1)>',
      '<p>ok</p><img/onerror=alert(1) src=x>',
      '<p title="x><svg/onload=alert(1)>">hi</p>',
    ];
    for (const v of vectors) {
      const cleaned = sanitizeAudibleHtml(v) ?? '';
      expect(cleaned).not.toMatch(/<(?:img|svg|details|body|input)\b/i);
      expect(cleaned).not.toMatch(/on(?:error|load|toggle|focus)\s*=/i);
    }
    expect(sanitizeAudibleHtml('<p title="x><svg/onload=alert(1)>">hi</p>')).toBe('<p>hi</p>');
  });

  test('sanitizeAudibleHtml blocks quote-without-= breakout carrying script/style tags (Finding #12)', () => {
    const scriptVector = '<foo "><script>alert(1)</script>">';
    const styleVector = '<foo "><style>body{display:none}</style>">';
    const cleanScript = sanitizeAudibleHtml(scriptVector) ?? '';
    const cleanStyle = sanitizeAudibleHtml(styleVector) ?? '';
    expect(cleanScript).not.toMatch(/<script/i);
    expect(cleanScript).not.toContain('alert(1)');
    expect(cleanStyle).not.toMatch(/<style/i);
    expect(cleanStyle).not.toContain('display:none');
  });

  test('sanitizeAudibleHtml preserves plain-text LitRPG angle-bracket expressions', () => {
    expect(sanitizeAudibleHtml('You gained <System Alert> level 2!')).toBe(
      'You gained <System Alert> level 2!'
    );
  });

  test('stripHtmlToText avoids double-decoding &amp; entities and preserves supplementary code points', () => {
    expect(stripHtmlToText('&amp;lt;script&amp;gt;')).toBe('&lt;script&gt;');
    expect(stripHtmlToText('&#128218; Books')).toBe('📚 Books');
    expect(stripHtmlToText('&#x1F4DA;')).toBe('📚');
  });
});
