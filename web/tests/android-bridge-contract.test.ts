import { describe, expect, test } from 'bun:test';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

const ANDROID_BRIDGE_PATH = resolve(
  import.meta.dir,
  '../../android/app/src/main/java/com/audiobookserver/app/ui/AudiobookJsBridge.kt'
);
const WEB_SRC_DIR = resolve(import.meta.dir, '../src');

function collectWebSource(dir: string): string {
  const chunks: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) {
      chunks.push(collectWebSource(full));
    } else if (full.endsWith('.ts') || full.endsWith('.tsx')) {
      chunks.push(readFileSync(full, 'utf8'));
    }
  }
  return chunks.join('\n');
}

describe('Web <-> Android AudiobookJsBridge contract parity', () => {
  test('every @JavascriptInterface method and native->web hook in AudiobookJsBridge.kt is referenced in web/src', () => {
    // Skip gracefully in web-only containers without android/ mounted
    if (!existsSync(ANDROID_BRIDGE_PATH)) return;

    const ktSource = readFileSync(ANDROID_BRIDGE_PATH, 'utf8');
    const webSource = collectWebSource(WEB_SRC_DIR);

    const jsMethods = [...ktSource.matchAll(/@JavascriptInterface\s+fun\s+(\w+)\s*\(/g)].map(
      (m) => m[1]!
    );
    expect(jsMethods.length).toBeGreaterThan(40);

    const unreferencedMethods = jsMethods.filter((name) => !webSource.includes(name));
    expect(unreferencedMethods).toEqual([]);

    const nativeHooks = [
      ...new Set([...ktSource.matchAll(/window\.(__onAudiobookNative\w+)/g)].map((m) => m[1]!)),
    ];
    expect(nativeHooks.length).toBeGreaterThan(0);

    const unreferencedHooks = nativeHooks.filter((hook) => !webSource.includes(hook));
    expect(unreferencedHooks).toEqual([]);
  });
});
