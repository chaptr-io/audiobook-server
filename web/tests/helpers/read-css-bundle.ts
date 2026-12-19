import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

/**
 * Reads `web/src/index.css` and recursively inlines local `@import "./..."` partials
 * so CSS regression tests inspect the same combined stylesheet Vite bundles at build time.
 */
export function readCssBundle(
  entryPath: string = resolve(import.meta.dir, '../../src/index.css')
): string {
  const dir = dirname(entryPath);
  const raw = readFileSync(entryPath, 'utf8');
  return raw.replace(/@import\s+["'](\.[^"']+)["'];/g, (_match, relPath: string) => {
    const childPath = resolve(dir, relPath);
    return readCssBundle(childPath);
  });
}
