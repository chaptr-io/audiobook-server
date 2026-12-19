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
});
