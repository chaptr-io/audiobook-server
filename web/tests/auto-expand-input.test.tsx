import { describe, expect, it } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { AutoExpandInput, sanitizeSingleLineValue } from '../src/components/ui/AutoExpandInput';
import { ClearableInput } from '../src/components/ui/ClearableInput';

describe('AutoExpandInput', () => {
  it('renders a rows=1 non-resizable textarea with overflow-hidden', () => {
    const html = renderToStaticMarkup(
      <AutoExpandInput value="Hello world" onChange={() => {}} className="w-full" />
    );
    expect(html).toContain('<textarea');
    expect(html).toContain('rows="1"');
    expect(html).toContain('resize-none');
    expect(html).toContain('overflow-hidden');
    expect(html).toContain('Hello world');
  });

  it('infers mobile inputMode and enterKeyHint from semantic type', () => {
    const urlHtml = renderToStaticMarkup(
      <AutoExpandInput type="url" value="" onChange={() => {}} />
    );
    expect(urlHtml).toContain('inputMode="url"');

    const emailHtml = renderToStaticMarkup(
      <AutoExpandInput type="email" value="" onChange={() => {}} />
    );
    expect(emailHtml).toContain('inputMode="email"');

    const searchHtml = renderToStaticMarkup(
      <AutoExpandInput type="search" value="" onChange={() => {}} />
    );
    expect(searchHtml).toContain('inputMode="search"');
    expect(searchHtml).toContain('enterKeyHint="search"');
  });

  it('sanitizes pasted line breaks into single spaces', () => {
    expect(sanitizeSingleLineValue('Line 1\nLine 2')).toBe('Line 1 Line 2');
    expect(sanitizeSingleLineValue('Line 1\r\n\r\nLine 2')).toBe('Line 1 Line 2');
    expect(sanitizeSingleLineValue('No breaks')).toBe('No breaks');
  });
});

describe('ClearableInput auto-expansion', () => {
  it('uses AutoExpandInput (textarea) for text, search, url, and email types', () => {
    for (const type of ['text', 'search', 'url', 'email'] as const) {
      const html = renderToStaticMarkup(
        <ClearableInput type={type} value="Sample" onChange={() => {}} onClear={() => {}} />
      );
      expect(html).toContain('<textarea');
      expect(html).not.toContain('<input');
    }
  });

  it('keeps native <input> for number and password types', () => {
    const numberHtml = renderToStaticMarkup(
      <ClearableInput type="number" value={2026} onChange={() => {}} onClear={() => {}} />
    );
    expect(numberHtml).toContain('<input');
    expect(numberHtml).not.toContain('<textarea');

    const passwordHtml = renderToStaticMarkup(
      <ClearableInput type="password" value="secret" onChange={() => {}} onClear={() => {}} />
    );
    expect(passwordHtml).toContain('<input');
    expect(passwordHtml).not.toContain('<textarea');
  });
});
