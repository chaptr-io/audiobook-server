import { describe, expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';

const WEB_SRC_DIR = join(import.meta.dir, '..', 'src');
const NATIVE_DIALOG_REGEX = /\b(?:window\.)?(?:confirm|alert|prompt)\s*\(/g;

function collectSourceFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const fullPath = join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectSourceFiles(fullPath));
    } else if (entry.isFile() && /\.(ts|tsx)$/.test(entry.name)) {
      results.push(fullPath);
    }
  }
  return results;
}

describe('no native browser dialogs in web/src', () => {
  test('never calls window.confirm, window.alert, or window.prompt', () => {
    const violations: string[] = [];
    for (const filePath of collectSourceFiles(WEB_SRC_DIR)) {
      const content = readFileSync(filePath, 'utf8');
      const lines = content.split('\n');
      lines.forEach((line, idx) => {
        const trimmed = line.trim();
        if (trimmed.startsWith('//') || trimmed.startsWith('*')) return;
        if (NATIVE_DIALOG_REGEX.test(line)) {
          violations.push(`${relative(WEB_SRC_DIR, filePath)}:${idx + 1}: ${trimmed}`);
        }
        NATIVE_DIALOG_REGEX.lastIndex = 0;
      });
    }

    expect(violations).toEqual([]);
  });
});
