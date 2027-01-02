import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

const LOCALES_ROOT = resolve(import.meta.dir, '../src/i18n/locales');
const SOURCE_LOCALE = 'en';
const PLACEHOLDER_RE = /\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g;
const OPTIONAL_PLURAL_SUFFIX_RE = /^(.*)_(zero|two|few|many)$/;

function flattenMessages(obj: Record<string, unknown>, prefix = ''): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(obj)) {
    const fullKey = prefix ? `${prefix}.${key}` : key;
    if (typeof value === 'string') {
      out[fullKey] = value;
    } else if (value && typeof value === 'object' && !Array.isArray(value)) {
      Object.assign(out, flattenMessages(value as Record<string, unknown>, fullKey));
    } else {
      throw new Error(`Invalid non-string leaf at key "${fullKey}"`);
    }
  }
  return out;
}

function extractPlaceholders(value: string): string[] {
  const set = new Set<string>();
  for (const match of value.matchAll(PLACEHOLDER_RE)) {
    if (match[1]) set.add(match[1]);
  }
  return [...set].sort();
}

function readLocaleNamespace(locale: string, file: string): Record<string, string> {
  const filePath = join(LOCALES_ROOT, locale, file);
  const raw = readFileSync(filePath, 'utf8');
  const parsed = JSON.parse(raw) as unknown;
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`${locale}/${file} must export a JSON object`);
  }
  return flattenMessages(parsed as Record<string, unknown>);
}

const localeDirs = readdirSync(LOCALES_ROOT)
  .filter((name) => statSync(join(LOCALES_ROOT, name)).isDirectory())
  .sort();

if (!localeDirs.includes(SOURCE_LOCALE)) {
  console.error(`Missing source locale directory: ${join(LOCALES_ROOT, SOURCE_LOCALE)}`);
  process.exit(1);
}

const sourceFiles = readdirSync(join(LOCALES_ROOT, SOURCE_LOCALE))
  .filter((f) => f.endsWith('.json'))
  .sort();

const errors: string[] = [];
let totalSourceKeys = 0;

const sourceByFile = new Map<string, Record<string, string>>();
for (const file of sourceFiles) {
  try {
    const messages = readLocaleNamespace(SOURCE_LOCALE, file);
    sourceByFile.set(file, messages);
    totalSourceKeys += Object.keys(messages).length;
  } catch (err) {
    errors.push(`Invalid source file ${SOURCE_LOCALE}/${file}: ${(err as Error).message}`);
  }
}

for (const locale of localeDirs) {
  if (locale === SOURCE_LOCALE) continue;
  const targetFiles = new Set(
    readdirSync(join(LOCALES_ROOT, locale)).filter((f) => f.endsWith('.json'))
  );

  for (const file of sourceFiles) {
    if (!targetFiles.has(file)) {
      errors.push(`[${locale}] Missing namespace file: ${file}`);
      continue;
    }
    targetFiles.delete(file);

    const sourceMessages = sourceByFile.get(file);
    if (!sourceMessages) continue;

    let targetMessages: Record<string, string>;
    try {
      targetMessages = readLocaleNamespace(locale, file);
    } catch (err) {
      errors.push(`[${locale}/${file}] Parse error: ${(err as Error).message}`);
      continue;
    }

    for (const [key, sourceValue] of Object.entries(sourceMessages)) {
      if (!(key in targetMessages)) {
        errors.push(`[${locale}/${file}] Missing key: ${key}`);
        continue;
      }
      const targetValue = targetMessages[key]!;
      if (!targetValue.trim()) {
        errors.push(`[${locale}/${file}] Empty translation for key: ${key}`);
        continue;
      }
      const srcVars = extractPlaceholders(sourceValue);
      const tgtVars = extractPlaceholders(targetValue);
      if (srcVars.join(',') !== tgtVars.join(',')) {
        errors.push(
          `[${locale}/${file}] Placeholder mismatch for "${key}": expected [${srcVars.join(', ')}], got [${tgtVars.join(', ')}]`
        );
      }
    }

    for (const [key, targetValue] of Object.entries(targetMessages)) {
      if (key in sourceMessages) continue;
      const pluralMatch = OPTIONAL_PLURAL_SUFFIX_RE.exec(key);
      if (pluralMatch) {
        const base = pluralMatch[1];
        const oneKey = `${base}_one`;
        const otherKey = `${base}_other`;
        if (oneKey in sourceMessages && otherKey in sourceMessages) {
          if (!targetValue.trim()) {
            errors.push(`[${locale}/${file}] Empty translation for plural key: ${key}`);
            continue;
          }
          const srcVars = extractPlaceholders(sourceMessages[otherKey]!);
          const tgtVars = extractPlaceholders(targetValue);
          if (srcVars.join(',') !== tgtVars.join(',')) {
            errors.push(
              `[${locale}/${file}] Placeholder mismatch for "${key}": expected [${srcVars.join(', ')}], got [${tgtVars.join(', ')}]`
            );
          }
          continue;
        }
      }
      errors.push(`[${locale}/${file}] Extra/stale key not in ${SOURCE_LOCALE}: ${key}`);
    }
  }

  for (const extraFile of targetFiles) {
    errors.push(`[${locale}] Extra namespace file not in ${SOURCE_LOCALE}: ${extraFile}`);
  }
}

if (errors.length > 0) {
  console.error(`i18n check failed with ${errors.length} issue(s):`);
  for (const err of errors) {
    console.error(`  - ${err}`);
  }
  process.exit(1);
}

console.log(
  `✓ i18n check passed: ${localeDirs.length} locales (${localeDirs.join(', ')}), ${sourceFiles.length} namespaces, ${totalSourceKeys} keys.`
);
