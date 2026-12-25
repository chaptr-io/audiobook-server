import { describe, expect, it } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { AutoExpandInput, sanitizeSingleLineValue } from '../src/components/ui/AutoExpandInput';
import {
  ClearableInput,
  requiresNativeInputForAutofill,
} from '../src/components/ui/ClearableInput';

const WEB_SRC_DIR = join(import.meta.dir, '..', 'src');

function collectTsxFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const fullPath = join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectTsxFiles(fullPath));
    } else if (entry.isFile() && entry.name.endsWith('.tsx') && !entry.name.includes('.test.')) {
      results.push(fullPath);
    }
  }
  return results.sort();
}

/**
 * Extracts top-level `className` attribute values from `<ClearableInput ...>` and
 * `<AutoExpandInput ...>` JSX tags without matching `className` inside nested
 * JSX expressions (such as `leftAdornment={<Search className="h-3.5" />}`).
 */
function findAutoExpandClassNames(
  source: string
): Array<{ tag: string; line: number; value: string }> {
  const results: Array<{ tag: string; line: number; value: string }> = [];
  const tagStartRe = /<(ClearableInput|AutoExpandInput)(?=[\s/>])/g;

  for (const match of source.matchAll(tagStartRe)) {
    const tag = match[1];
    if (!tag) continue;
    const startIdx = match.index ?? 0;
    const line = source.slice(0, startIdx).split('\n').length;
    let i = startIdx + match[0].length;
    let braceDepth = 0;
    let quote: string | null = null;
    let topLevelAttrs = '';

    while (i < source.length) {
      const ch = source[i];
      if (quote) {
        if (ch === '\\') {
          if (braceDepth === 0) topLevelAttrs += source.slice(i, i + 2);
          i += 2;
          continue;
        }
        if (ch === quote) quote = null;
        if (braceDepth === 0) topLevelAttrs += ch;
        i += 1;
        continue;
      }

      if (ch === '"' || ch === "'" || ch === '`') {
        quote = ch;
        if (braceDepth === 0) topLevelAttrs += ch;
        i += 1;
        continue;
      }

      if (ch === '{') {
        braceDepth += 1;
        i += 1;
        continue;
      }

      if (ch === '}') {
        braceDepth = Math.max(0, braceDepth - 1);
        i += 1;
        continue;
      }

      if (braceDepth === 0 && ch === '>') {
        break;
      }

      if (braceDepth === 0) topLevelAttrs += ch;
      i += 1;
    }

    const classMatch = topLevelAttrs.match(/\bclassName\s*=\s*(?:"([^"]*)"|'([^']*)')/);
    if (classMatch) {
      results.push({ tag, line, value: classMatch[1] ?? classMatch[2] ?? '' });
    }
  }

  return results;
}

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

  it('uses native <input> for credential autoComplete tokens so password managers autofill them', () => {
    for (const autoComplete of [
      'username',
      'username webauthn',
      'section-login username',
      'email',
      'one-time-code',
      'current-password',
      'new-password',
    ]) {
      expect(requiresNativeInputForAutofill(autoComplete)).toBe(true);
      const html = renderToStaticMarkup(
        <ClearableInput
          type="text"
          name="username"
          autoComplete={autoComplete}
          value=""
          onChange={() => {}}
          onClear={() => {}}
        />
      );
      expect(html).toContain('<input');
      expect(html).toContain(`autoComplete="${autoComplete}"`);
      expect(html).not.toContain('<textarea');
    }

    expect(requiresNativeInputForAutofill(undefined)).toBe(false);
    expect(requiresNativeInputForAutofill('off')).toBe(false);
    expect(requiresNativeInputForAutofill('on')).toBe(false);

    const nonCredentialHtml = renderToStaticMarkup(
      <ClearableInput
        type="text"
        name="deviceName"
        autoComplete="off"
        value="Chrome"
        onChange={() => {}}
        onClear={() => {}}
      />
    );
    expect(nonCredentialHtml).toContain('<textarea');
    expect(nonCredentialHtml).not.toContain('<input');
  });

  it('supports opting out of auto-expansion via autoExpand={false}', () => {
    const html = renderToStaticMarkup(
      <ClearableInput
        type="text"
        autoExpand={false}
        value="Sample"
        onChange={() => {}}
        onClear={() => {}}
      />
    );
    expect(html).toContain('<input');
    expect(html).not.toContain('<textarea');
  });

  it('never uses a fixed h-* class without vertical padding on ClearableInput/AutoExpandInput', () => {
    const files = collectTsxFiles(WEB_SRC_DIR);
    expect(files.length).toBeGreaterThan(0);

    const violations: string[] = [];
    for (const filePath of files) {
      const source = readFileSync(filePath, 'utf8');
      for (const { tag, line, value } of findAutoExpandClassNames(source)) {
        const hasFixedHeight =
          /(?:^|\s)(?:[a-z0-9-]+:)*h-(?:\d+(?:\.\d+)?|\[[^\]]+\])(?=\s|$)/.test(value);
        const hasVerticalPadding =
          /(?:^|\s)(?:[a-z0-9-]+:)*(?:py|p|pt|pb)-(?:\d+(?:\.\d+)?|\[[^\]]+\])(?=\s|$)/.test(value);
        if (hasFixedHeight && !hasVerticalPadding) {
          const relPath = relative(join(import.meta.dir, '..'), filePath);
          violations.push(
            `${relPath}:${line} <${tag}> uses fixed height without vertical padding: "${value}"`
          );
        }
      }
    }

    expect(violations).toEqual([]);
  });
});
