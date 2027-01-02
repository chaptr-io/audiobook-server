import { describe, expect, test } from 'bun:test';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

const ANDROID_UI_DIR = resolve(
  import.meta.dir,
  '../../android/app/src/main/java/com/audiobookserver/app/ui'
);
const ANDROID_DATA_DIR = resolve(
  import.meta.dir,
  '../../android/app/src/main/java/com/audiobookserver/app/data'
);
const ANDROID_BRIDGE_PATH = join(ANDROID_UI_DIR, 'AudiobookJsBridge.kt');
const ANDROID_BRIDGE_EVENT_PUSHER_PATH = join(ANDROID_UI_DIR, 'bridge/BridgeEventPusher.kt');
const ANDROID_BRIDGE_AUTH_DELEGATE_PATH = join(ANDROID_UI_DIR, 'bridge/BridgeAuthDelegate.kt');
const ANDROID_BRIDGE_PAYLOADS_PATH = join(ANDROID_UI_DIR, 'NativeBridgePayloads.kt');
const ANDROID_MAIN_ACTIVITY_PATH = join(ANDROID_UI_DIR, 'MainActivity.kt');
const ANDROID_MAIN_INSETS_PATH = join(ANDROID_UI_DIR, 'MainActivityInsetsController.kt');
const ANDROID_BACK_POLICY_PATH = join(ANDROID_UI_DIR, 'WebViewBackPolicy.kt');
const ANDROID_API_MODELS_PATH = join(ANDROID_DATA_DIR, 'ApiModels.kt');

const WEB_SRC_DIR = resolve(import.meta.dir, '../src');
const WEB_NATIVE_BRIDGE_PATH = join(WEB_SRC_DIR, 'lib/native-bridge.ts');
const WEB_DOWNLOAD_SYNC_PATH = join(WEB_SRC_DIR, 'lib/download-sync.ts');
const WEB_PLAYER_TYPES_PATH = join(WEB_SRC_DIR, 'types/api/player.ts');
const WEB_GENERATED_API_TYPES_PATH = join(WEB_SRC_DIR, 'types/api.generated.ts');

interface MethodArity {
  minArity: number;
  maxArity: number;
}

function collectWebSource(dir: string, extensions: ReadonlyArray<string>): string {
  const chunks: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) {
      chunks.push(collectWebSource(full, extensions));
    } else if (extensions.some((ext) => full.endsWith(ext))) {
      chunks.push(readFileSync(full, 'utf8'));
    }
  }
  return chunks.join('\n');
}

function stripComments(source: string): string {
  let out = '';
  let i = 0;
  let quote: '"' | "'" | '`' | '"""' | null = null;

  while (i < source.length) {
    if (quote === '"""') {
      if (source.startsWith('"""', i)) {
        out += '"""';
        i += 3;
        quote = null;
      } else {
        out += source[i++];
      }
      continue;
    }
    if (quote !== null) {
      if (source[i] === '\\' && i + 1 < source.length) {
        out += source[i]! + source[i + 1]!;
        i += 2;
      } else if (source[i] === quote) {
        out += quote;
        i += 1;
        quote = null;
      } else {
        out += source[i++];
      }
      continue;
    }

    if (source.startsWith('"""', i)) {
      out += '"""';
      i += 3;
      quote = '"""';
    } else if (source[i] === '"' || source[i] === "'" || source[i] === '`') {
      quote = source[i] as '"' | "'" | '`';
      out += quote;
      i += 1;
    } else if (source.startsWith('//', i)) {
      while (i < source.length && source[i] !== '\n') i += 1;
    } else if (source.startsWith('/*', i)) {
      i += 2;
      while (i < source.length && !source.startsWith('*/', i)) i += 1;
      i += 2;
    } else {
      out += source[i++];
    }
  }
  return out;
}

function extractBalanced(
  source: string,
  openIndex: number,
  openChar: '(' | '{',
  closeChar: ')' | '}'
): string {
  let depth = 0;
  let quote: '"' | "'" | '`' | null = null;

  for (let i = openIndex; i < source.length; i++) {
    const ch = source[i]!;
    if (quote !== null) {
      if (ch === '\\') {
        i += 1;
      } else if (ch === quote) {
        quote = null;
      }
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      quote = ch;
    } else if (ch === openChar) {
      depth += 1;
    } else if (ch === closeChar) {
      depth -= 1;
      if (depth === 0) {
        return source.slice(openIndex + 1, i);
      }
    }
  }
  throw new Error(`Unbalanced ${openChar}${closeChar} starting at index ${openIndex}`);
}

function splitTopLevel(input: string, delimiter: ',' | ';'): string[] {
  const parts: string[] = [];
  let start = 0;
  let parenDepth = 0;
  let braceDepth = 0;
  let bracketDepth = 0;
  let angleDepth = 0;
  let quote: '"' | "'" | '`' | null = null;

  for (let i = 0; i < input.length; i++) {
    const ch = input[i]!;
    if (quote !== null) {
      if (ch === '\\') {
        i += 1;
      } else if (ch === quote) {
        quote = null;
      }
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      quote = ch;
    } else if (ch === '(') {
      parenDepth += 1;
    } else if (ch === ')') {
      parenDepth -= 1;
    } else if (ch === '{') {
      braceDepth += 1;
    } else if (ch === '}') {
      braceDepth -= 1;
    } else if (ch === '[') {
      bracketDepth += 1;
    } else if (ch === ']') {
      bracketDepth -= 1;
    } else if (ch === '<') {
      angleDepth += 1;
    } else if (ch === '>' && input[i - 1] !== '=') {
      angleDepth = Math.max(0, angleDepth - 1);
    } else if (
      ch === delimiter &&
      parenDepth === 0 &&
      braceDepth === 0 &&
      bracketDepth === 0 &&
      angleDepth === 0
    ) {
      const piece = input.slice(start, i).trim();
      if (piece) parts.push(piece);
      start = i + 1;
    }
  }
  const tail = input.slice(start).trim();
  if (tail) parts.push(tail);
  return parts;
}

function hasTopLevelEquals(decl: string): boolean {
  let parenDepth = 0;
  let angleDepth = 0;
  let braceDepth = 0;
  let quote: '"' | "'" | '`' | null = null;

  for (let i = 0; i < decl.length; i++) {
    const ch = decl[i]!;
    if (quote !== null) {
      if (ch === '\\') {
        i += 1;
      } else if (ch === quote) {
        quote = null;
      }
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      quote = ch;
    } else if (ch === '(') {
      parenDepth += 1;
    } else if (ch === ')') {
      parenDepth -= 1;
    } else if (ch === '{') {
      braceDepth += 1;
    } else if (ch === '}') {
      braceDepth -= 1;
    } else if (ch === '<') {
      angleDepth += 1;
    } else if (ch === '>' && decl[i - 1] !== '=') {
      angleDepth = Math.max(0, angleDepth - 1);
    } else if (
      ch === '=' &&
      decl[i + 1] !== '>' &&
      parenDepth === 0 &&
      braceDepth === 0 &&
      angleDepth === 0
    ) {
      return true;
    }
  }
  return false;
}

function extractKotlinJsInterfaceMethods(source: string): Map<string, MethodArity> {
  const clean = stripComments(source);
  const methods = new Map<string, MethodArity>();
  const pattern = /((?:@\w+(?:\([^)]*\))?\s+)+)(?:public\s+)?fun\s+(\w+)\s*\(/g;

  for (const match of clean.matchAll(pattern)) {
    const annotations = match[1]!;
    const methodName = match[2]!;
    if (!/@JavascriptInterface\b/.test(annotations)) continue;

    const hasJvmOverloads = /@JvmOverloads\b/.test(annotations);
    const openParenIndex = (match.index ?? 0) + match[0].length - 1;
    const rawParams = extractBalanced(clean, openParenIndex, '(', ')');
    const params = splitTopLevel(rawParams, ',');
    const maxArity = params.length;
    const minArity = hasJvmOverloads
      ? params.filter((param) => !hasTopLevelEquals(param)).length
      : maxArity;

    if (methods.has(methodName)) {
      throw new Error(`Duplicate @JavascriptInterface method found: ${methodName}`);
    }
    methods.set(methodName, { minArity, maxArity });
  }

  return methods;
}

function extractKotlinDataClassFields(source: string, className: string): string[] {
  const clean = stripComments(source);
  const pattern = new RegExp(`(?:internal\\s+)?data\\s+class\\s+${className}\\s*\\(`);
  const match = pattern.exec(clean);
  if (!match) {
    throw new Error(`Kotlin data class ${className} not found`);
  }
  const openParenIndex = match.index + match[0].length - 1;
  const rawParams = extractBalanced(clean, openParenIndex, '(', ')');
  const params = splitTopLevel(rawParams, ',');

  const fields: string[] = [];
  for (const param of params) {
    const serialNameMatch = /@(?:kotlinx\.serialization\.)?SerialName\(\s*"([^"]+)"\s*\)/.exec(
      param
    );
    if (serialNameMatch) {
      fields.push(serialNameMatch[1]!);
      continue;
    }
    const propMatch = /\b(?:val|var)\s+(\w+)\s*:/.exec(param);
    if (!propMatch) {
      throw new Error(`Could not parse Kotlin property in ${className}: ${param}`);
    }
    fields.push(propMatch[1]!);
  }
  return fields.sort();
}

function extractTsInterfaceBody(source: string, interfaceName: string): string {
  const clean = stripComments(source);
  const pattern = new RegExp(`\\binterface\\s+${interfaceName}\\b[^{]*\\{`);
  const match = pattern.exec(clean);
  if (!match) {
    throw new Error(`TypeScript interface ${interfaceName} not found`);
  }
  const openBraceIndex = match.index + match[0].length - 1;
  return extractBalanced(clean, openBraceIndex, '{', '}');
}

function extractTsFunctionBody(source: string, functionName: string): string {
  const clean = stripComments(source);
  const pattern = new RegExp(`\\bfunction\\s+${functionName}\\s*\\(`);
  const match = pattern.exec(clean);
  if (!match) {
    throw new Error(`TypeScript function ${functionName} not found`);
  }
  const openParenIndex = match.index + match[0].length - 1;
  const rawParams = extractBalanced(clean, openParenIndex, '(', ')');
  const afterParamsIndex = openParenIndex + rawParams.length + 2;
  const openBraceIndex = clean.indexOf('{', afterParamsIndex);
  if (openBraceIndex === -1) {
    throw new Error(`Function body for ${functionName} not found`);
  }
  return extractBalanced(clean, openBraceIndex, '{', '}');
}

function extractTsInterfaceMethods(
  source: string,
  interfaceName: string
): Map<string, MethodArity> {
  const body = extractTsInterfaceBody(source, interfaceName);
  const members = splitTopLevel(body, ';');
  const methods = new Map<string, MethodArity>();

  for (const member of members) {
    const methodMatch = /^(\w+)\s*\(/.exec(member);
    const fnPropMatch = /^(\w+)\s*\??\s*:\s*\(/.exec(member);
    const match = methodMatch ?? fnPropMatch;
    if (!match) {
      throw new Error(`Unrecognized member in ${interfaceName}: ${member}`);
    }
    const name = match[1]!;
    const openParenIndex = match[0].length - 1;
    const rawParams = extractBalanced(member, openParenIndex, '(', ')');
    const params = splitTopLevel(rawParams, ',');
    const maxArity = params.length;
    const minArity = params.filter(
      (param) => !/^\w+\s*\?\s*:/.test(param) && !hasTopLevelEquals(param)
    ).length;

    if (methods.has(name)) {
      throw new Error(`Duplicate member in ${interfaceName}: ${name}`);
    }
    methods.set(name, { minArity, maxArity });
  }

  return methods;
}

function extractTsInterfaceFields(source: string, interfaceName: string): string[] {
  const body = extractTsInterfaceBody(source, interfaceName);
  const members = splitTopLevel(body, ';');
  const fields: string[] = [];

  for (const member of members) {
    const propMatch = /^(\w+)\s*\??\s*:/.exec(member);
    if (!propMatch) {
      throw new Error(`Unrecognized field in ${interfaceName}: ${member}`);
    }
    fields.push(propMatch[1]!);
  }
  return fields.sort();
}

function extractGeneratedSchemaFields(source: string, schemaName: string): string[] {
  const clean = stripComments(source);
  const componentsIndex = clean.indexOf('export interface components');
  if (componentsIndex < 0) {
    throw new Error('export interface components not found in api.generated.ts');
  }
  const componentsSection = clean.slice(componentsIndex);
  const pattern = new RegExp(`\\b${schemaName}\\s*:\\s*\\{`);
  const match = pattern.exec(componentsSection);
  if (!match) {
    throw new Error(`Generated schema ${schemaName} not found in components.schemas`);
  }
  const openBraceIndex = match.index + match[0].length - 1;
  const body = extractBalanced(componentsSection, openBraceIndex, '{', '}');
  const members = splitTopLevel(body, ';');
  const fields: string[] = [];
  for (const member of members) {
    const propMatch = /^(?:["']([^"']+)["']|(\w+))\s*\??\s*:/.exec(member);
    if (!propMatch) {
      throw new Error(`Unrecognized field in generated schema ${schemaName}: ${member}`);
    }
    fields.push((propMatch[1] ?? propMatch[2])!);
  }
  return fields.sort();
}

function extractTsWindowNativeHooks(source: string): string[] {
  return extractTsInterfaceFields(source, 'Window')
    .filter((name) => name.startsWith('__onAudiobookNative'))
    .sort();
}

function extractRegisteredNativeCallbacks(source: string): string[] {
  const body = extractTsFunctionBody(source, 'ensureNativeCallbacksRegistered');
  const hooks = new Set<string>();
  for (const match of body.matchAll(/window\.(__onAudiobookNative\w+)\s*=/g)) {
    hooks.add(match[1]!);
  }
  return [...hooks].sort();
}

function extractSyncNativeAuthTokenKeys(source: string): string[] {
  const body = extractTsFunctionBody(source, 'syncNativeAuthTokens');
  const match = /JSON\.stringify\(\s*\{/.exec(body);
  if (!match) {
    throw new Error('JSON.stringify({...}) call not found in syncNativeAuthTokens');
  }
  const openBraceIndex = match.index + match[0].length - 1;
  const objBody = extractBalanced(body, openBraceIndex, '{', '}');
  const props = splitTopLevel(objBody, ',');
  const keys = props.map((prop) => {
    const keyMatch = /^(\w+)\s*(?::|$)/.exec(prop);
    if (!keyMatch) {
      throw new Error(`Could not parse auth token payload property: ${prop}`);
    }
    return keyMatch[1]!;
  });
  return keys.sort();
}

describe('Web <-> Android AudiobookJsBridge contract parity', () => {
  test('every @JavascriptInterface method and native->web hook in AudiobookJsBridge.kt is referenced in web/src', () => {
    expect(existsSync(ANDROID_BRIDGE_PATH)).toBe(true);
    expect(existsSync(ANDROID_BRIDGE_EVENT_PUSHER_PATH)).toBe(true);

    const ktSource = readFileSync(ANDROID_BRIDGE_PATH, 'utf8');
    const ktHookSource = `${ktSource}\n${readFileSync(ANDROID_BRIDGE_EVENT_PUSHER_PATH, 'utf8')}\n${readFileSync(ANDROID_BRIDGE_AUTH_DELEGATE_PATH, 'utf8')}`;
    const webSource = collectWebSource(WEB_SRC_DIR, ['.ts', '.tsx']);

    const ktMethods = extractKotlinJsInterfaceMethods(ktSource);
    expect(ktMethods.size).toBeGreaterThan(40);

    const unreferencedMethods = [...ktMethods.keys()].filter((name) => !webSource.includes(name));
    expect(unreferencedMethods).toEqual([]);

    const nativeHooks = [
      ...new Set([...ktHookSource.matchAll(/window\.(__onAudiobookNative\w+)/g)].map((m) => m[1]!)),
    ];
    expect(nativeHooks.length).toBeGreaterThan(0);

    const unreferencedHooks = nativeHooks.filter((hook) => !webSource.includes(hook));
    expect(unreferencedHooks).toEqual([]);
  });

  test('bidirectional parity and parameter arities between Kotlin @JavascriptInterface and TS AudiobookNativeBridge', () => {
    expect(existsSync(ANDROID_BRIDGE_PATH)).toBe(true);
    expect(existsSync(WEB_NATIVE_BRIDGE_PATH)).toBe(true);

    const ktSource = readFileSync(ANDROID_BRIDGE_PATH, 'utf8');
    const tsSource = readFileSync(WEB_NATIVE_BRIDGE_PATH, 'utf8');

    const ktMethods = extractKotlinJsInterfaceMethods(ktSource);
    const tsMethods = extractTsInterfaceMethods(tsSource, 'AudiobookNativeBridge');

    const ktNames = [...ktMethods.keys()].sort();
    const tsNames = [...tsMethods.keys()].sort();

    // Kotlin -> TS: every @JavascriptInterface method must exist in AudiobookNativeBridge
    const missingInTs = ktNames.filter((name) => !tsMethods.has(name));
    expect(missingInTs).toEqual([]);

    // TS -> Kotlin: every AudiobookNativeBridge method must exist as @JavascriptInterface in Kotlin
    const missingInKotlin = tsNames.filter((name) => !ktMethods.has(name));
    expect(missingInKotlin).toEqual([]);

    expect(ktNames).toEqual(tsNames);

    // Parameter arity parity (including @JvmOverloads optional args like openImageExternally(url, title?))
    const arityMismatches: Array<{
      method: string;
      kotlin: MethodArity;
      typescript: MethodArity;
    }> = [];
    for (const name of ktNames) {
      const ktArity = ktMethods.get(name)!;
      const tsArity = tsMethods.get(name)!;
      if (ktArity.minArity !== tsArity.minArity || ktArity.maxArity !== tsArity.maxArity) {
        arityMismatches.push({ method: name, kotlin: ktArity, typescript: tsArity });
      }
    }
    expect(arityMismatches).toEqual([]);

    // Sanity check @JvmOverloads method arity explicitly
    expect(ktMethods.get('openImageExternally')).toEqual({ minArity: 1, maxArity: 2 });
    expect(tsMethods.get('openImageExternally')).toEqual({ minArity: 1, maxArity: 2 });
  });

  test('JSON DTO field parity between Android bridge DTOs and Web TS interfaces', () => {
    expect(existsSync(ANDROID_BRIDGE_PAYLOADS_PATH)).toBe(true);
    expect(existsSync(ANDROID_API_MODELS_PATH)).toBe(true);
    expect(existsSync(WEB_NATIVE_BRIDGE_PATH)).toBe(true);
    expect(existsSync(WEB_DOWNLOAD_SYNC_PATH)).toBe(true);
    expect(existsSync(WEB_PLAYER_TYPES_PATH)).toBe(true);
    expect(existsSync(WEB_GENERATED_API_TYPES_PATH)).toBe(true);

    const payloadsKt = readFileSync(ANDROID_BRIDGE_PAYLOADS_PATH, 'utf8');
    const apiModelsKt = readFileSync(ANDROID_API_MODELS_PATH, 'utf8');
    const nativeBridgeTs = readFileSync(WEB_NATIVE_BRIDGE_PATH, 'utf8');
    const downloadSyncTs = readFileSync(WEB_DOWNLOAD_SYNC_PATH, 'utf8');
    const playerTypesTs = readFileSync(WEB_PLAYER_TYPES_PATH, 'utf8');
    const generatedApiTs = readFileSync(WEB_GENERATED_API_TYPES_PATH, 'utf8');

    const exactDtoPairs: Array<{
      label: string;
      ktSource: string;
      ktClass: string;
      tsSource: string;
      tsInterface: string;
    }> = [
      {
        label: 'NativePlayerStateSnapshot',
        ktSource: apiModelsKt,
        ktClass: 'NativePlayerStateSnapshot',
        tsSource: nativeBridgeTs,
        tsInterface: 'NativePlayerStateSnapshot',
      },
      {
        label: 'DownloadsSnapshotDto <-> NativeDownloadsSnapshot',
        ktSource: apiModelsKt,
        ktClass: 'DownloadsSnapshotDto',
        tsSource: nativeBridgeTs,
        tsInterface: 'NativeDownloadsSnapshot',
      },
      {
        label: 'BookDownloadStateDto <-> NativeDownloadItem',
        ktSource: apiModelsKt,
        ktClass: 'BookDownloadStateDto',
        tsSource: nativeBridgeTs,
        tsInterface: 'NativeDownloadItem',
      },
      {
        label: 'DownloadTrackDigestDto <-> TrackDigest',
        ktSource: apiModelsKt,
        ktClass: 'DownloadTrackDigestDto',
        tsSource: downloadSyncTs,
        tsInterface: 'TrackDigest',
      },
      {
        label: 'DownloadProgressUpdateDto <-> NativeDownloadProgressUpdate',
        ktSource: apiModelsKt,
        ktClass: 'DownloadProgressUpdateDto',
        tsSource: nativeBridgeTs,
        tsInterface: 'NativeDownloadProgressUpdate',
      },
      {
        label: 'NativeNavStateDto <-> NativeNavStatePayload',
        ktSource: apiModelsKt,
        ktClass: 'NativeNavStateDto',
        tsSource: nativeBridgeTs,
        tsInterface: 'NativeNavStatePayload',
      },
      {
        label: 'NativeNavItemDto <-> NativeNavItemPayload',
        ktSource: apiModelsKt,
        ktClass: 'NativeNavItemDto',
        tsSource: nativeBridgeTs,
        tsInterface: 'NativeNavItemPayload',
      },
      {
        label: 'NativeServerAccountDto <-> NativeServerAccount',
        ktSource: payloadsKt,
        ktClass: 'NativeServerAccountDto',
        tsSource: nativeBridgeTs,
        tsInterface: 'NativeServerAccount',
      },
      {
        label: 'PendingExpandPlayerRequest <-> NativeExpandPlayerRequest',
        ktSource: payloadsKt,
        ktClass: 'PendingExpandPlayerRequest',
        tsSource: nativeBridgeTs,
        tsInterface: 'NativeExpandPlayerRequest',
      },
      {
        label: 'ReloadDiagnosticDto <-> NativeReloadDiagnosticPayload',
        ktSource: payloadsKt,
        ktClass: 'ReloadDiagnosticDto',
        tsSource: nativeBridgeTs,
        tsInterface: 'NativeReloadDiagnosticPayload',
      },
    ];

    for (const pair of exactDtoPairs) {
      const ktFields = extractKotlinDataClassFields(pair.ktSource, pair.ktClass);
      const tsFields = extractTsInterfaceFields(pair.tsSource, pair.tsInterface);
      expect({ pair: pair.label, fields: ktFields }).toEqual({
        pair: pair.label,
        fields: tsFields,
      });
    }

    // NativeBridgePayloads.kt AuthPayload <-> syncNativeAuthTokens() JSON object keys
    const ktAuthFields = extractKotlinDataClassFields(payloadsKt, 'AuthPayload');
    const tsAuthKeys = extractSyncNativeAuthTokenKeys(nativeBridgeTs);
    expect(ktAuthFields).toEqual(tsAuthKeys);

    // NativeBridgePayloads.kt PreferencesPayload fields must all exist on Web PlayerPreferences
    expect(playerTypesTs).toContain(
      "export type PlayerPreferences = components['schemas']['PlayerPreferences'];"
    );
    const ktPrefsFields = extractKotlinDataClassFields(payloadsKt, 'PreferencesPayload');
    const tsPrefsFields = new Set(
      extractGeneratedSchemaFields(generatedApiTs, 'PlayerPreferences')
    );
    const missingPrefsFields = ktPrefsFields.filter((field) => !tsPrefsFields.has(field));
    expect(missingPrefsFields).toEqual([]);
  });

  test('all 8 window.__onAudiobookNative* hooks in AudiobookJsBridge.kt are declared and registered in native-bridge.ts', () => {
    const ktSource = `${readFileSync(ANDROID_BRIDGE_PATH, 'utf8')}\n${readFileSync(ANDROID_BRIDGE_EVENT_PUSHER_PATH, 'utf8')}\n${readFileSync(ANDROID_BRIDGE_AUTH_DELEGATE_PATH, 'utf8')}`;
    const tsSource = readFileSync(WEB_NATIVE_BRIDGE_PATH, 'utf8');

    const ktHooks = [
      ...new Set([...ktSource.matchAll(/window\.(__onAudiobookNative\w+)/g)].map((m) => m[1]!)),
    ].sort();
    const tsDeclaredHooks = extractTsWindowNativeHooks(tsSource);
    const tsRegisteredHooks = extractRegisteredNativeCallbacks(tsSource);

    expect(ktHooks).toHaveLength(8);
    expect(tsDeclaredHooks).toEqual(ktHooks);
    expect(tsRegisteredHooks).toEqual(ktHooks);
  });

  test('MainActivity.kt evaluateJavascript hooks (__audiobookModalId and native CSS inset vars) are referenced in web/src', () => {
    expect(existsSync(ANDROID_MAIN_ACTIVITY_PATH)).toBe(true);
    expect(existsSync(ANDROID_MAIN_INSETS_PATH)).toBe(true);
    expect(existsSync(ANDROID_BACK_POLICY_PATH)).toBe(true);

    const mainActivityKt = `${readFileSync(ANDROID_MAIN_ACTIVITY_PATH, 'utf8')}\n${readFileSync(ANDROID_MAIN_INSETS_PATH, 'utf8')}`;
    const backPolicyKt = readFileSync(ANDROID_BACK_POLICY_PATH, 'utf8');
    const androidEvalSources = `${mainActivityKt}\n${backPolicyKt}`;

    const cssVars = [
      ...new Set(
        [...mainActivityKt.matchAll(/setProperty\(\s*'(--native-[a-z-]+)'/g)].map((m) => m[1]!)
      ),
    ].sort();
    expect(cssVars).toEqual([
      '--native-bottom-chrome-height',
      '--native-inset-bottom',
      '--native-inset-top',
    ]);

    const modalHooks = [
      ...new Set([...androidEvalSources.matchAll(/(__audiobook\w+)/g)].map((m) => m[1]!)),
    ].sort();
    expect(modalHooks).toContain('__audiobookModalId');

    const expectedHooks = [
      '__audiobookModalId',
      '--native-inset-top',
      '--native-inset-bottom',
      '--native-bottom-chrome-height',
    ];
    for (const hook of expectedHooks) {
      expect(androidEvalSources).toContain(hook);
    }

    const webAllSource = collectWebSource(WEB_SRC_DIR, ['.ts', '.tsx', '.css']);
    const unreferencedHooks = expectedHooks.filter((hook) => !webAllSource.includes(hook));
    expect(unreferencedHooks).toEqual([]);
  });
});
