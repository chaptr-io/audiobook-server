import { describe, expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';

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

// Matches JSX opening tags for native form field elements (<input>, <select>, <textarea>),
// handling quoted strings and nested JSX expression braces inside attributes.
const FORM_FIELD_TAG_RE =
  /<(input|select|textarea)\b((?:[^<>"'`]|"[^"]*"|'[^']*'|\{[^{}]*(?:\{[^{}]*\}[^{}]*)*\})*?)(\/?>)/gs;

describe('form field accessibility & autofill attributes', () => {
  test('every native <input>, <select>, and <textarea> in web/src has an id or name attribute', () => {
    const files = collectTsxFiles(WEB_SRC_DIR);
    expect(files.length).toBeGreaterThan(0);

    const violations: string[] = [];

    for (const filePath of files) {
      const source = readFileSync(filePath, 'utf8');
      for (const match of source.matchAll(FORM_FIELD_TAG_RE)) {
        const tag = match[1];
        const attrs = match[2] ?? '';
        const hasId = /\bid\s*=/.test(attrs);
        const hasName = /\bname\s*=/.test(attrs);
        if (!hasId && !hasName) {
          const index = match.index ?? 0;
          const line = source.slice(0, index).split('\n').length;
          const relPath = relative(join(import.meta.dir, '..'), filePath);
          violations.push(`${relPath}:${line} <${tag}> is missing both id and name`);
        }
      }
    }

    expect(violations).toEqual([]);
  });
});
