/**
 * Zero-dependency OpenAPI 3.1 -> TypeScript type generator.
 * Reads an OpenAPI 3.1 JSON spec from stdin (or an explicit file path) and emits
 * `components['schemas']` and `paths` definitions to `web/src/types/api.generated.ts`.
 *
 * Compatible with TypeScript 7 (does not depend on the legacy `ts.factory` compiler API).
 *
 * Usage:
 *   bun run gen:api-types < openapi.json
 *   bun run gen:api-types --check < openapi.json
 *   bun run gen:api-types /path/to/openapi.json [--check]
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export interface OpenApiSchema {
  $ref?: string;
  type?: string | string[];
  enum?: unknown[];
  const?: unknown;
  nullable?: boolean;
  properties?: Record<string, OpenApiSchema>;
  required?: string[];
  additionalProperties?: boolean | OpenApiSchema;
  items?: OpenApiSchema | OpenApiSchema[];
  prefixItems?: OpenApiSchema[];
  minItems?: number;
  maxItems?: number;
  pattern?: string;
  allOf?: OpenApiSchema[];
  anyOf?: OpenApiSchema[];
  oneOf?: OpenApiSchema[];
  description?: string;
}

export interface OpenApiParameter {
  name: string;
  in: string;
  required?: boolean;
  schema?: OpenApiSchema;
}

export interface OpenApiMediaType {
  schema?: OpenApiSchema;
}

export interface OpenApiRequestBody {
  required?: boolean;
  content?: Record<string, OpenApiMediaType>;
}

export interface OpenApiResponse {
  description?: string;
  content?: Record<string, OpenApiMediaType>;
}

export interface OpenApiOperation {
  parameters?: OpenApiParameter[];
  requestBody?: OpenApiRequestBody;
  responses?: Record<string, OpenApiResponse>;
}

export interface OpenApiDocument {
  openapi: string;
  paths?: Record<string, Record<string, unknown>>;
  components?: {
    schemas?: Record<string, OpenApiSchema>;
  };
}

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const OUTPUT_PATH = resolve(SCRIPT_DIR, '../src/types/api.generated.ts');

const HEADER = `/**
 * AUTO-GENERATED — DO NOT EDIT.
 * Generated from the server's OpenAPI 3.1 specification by web/scripts/generate-api-types.ts.
 * Run \`./dev gen-api-types\` to regenerate.
 */

`;

const HTTP_METHODS = ['get', 'put', 'post', 'delete', 'options', 'head', 'patch', 'trace'] as const;
const IDENTIFIER_RE = /^[A-Za-z_$][A-Za-z0-9_$]*$/;

function formatPropertyKey(key: string): string {
  return IDENTIFIER_RE.test(key) ? key : JSON.stringify(key);
}

function formatLiteral(value: unknown): string {
  if (value === null) return 'null';
  if (typeof value === 'string') return JSON.stringify(value);
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return 'unknown';
}

function isBareNullableMarker(schema: OpenApiSchema): boolean {
  if (schema.nullable !== true) return false;
  return (
    schema.$ref === undefined &&
    schema.type === undefined &&
    schema.enum === undefined &&
    schema.const === undefined &&
    schema.properties === undefined &&
    schema.additionalProperties === undefined &&
    schema.items === undefined &&
    schema.prefixItems === undefined &&
    schema.allOf === undefined &&
    schema.anyOf === undefined &&
    schema.oneOf === undefined
  );
}

function hasTopLevelBinaryOp(tsType: string): boolean {
  let parenDepth = 0;
  let braceDepth = 0;
  let bracketDepth = 0;
  let angleDepth = 0;
  let inSingle = false;
  let inDouble = false;

  for (let i = 0; i < tsType.length; i++) {
    const ch = tsType[i]!;
    if (inSingle) {
      if (ch === '\\') {
        i += 1;
      } else if (ch === "'") {
        inSingle = false;
      }
      continue;
    }
    if (inDouble) {
      if (ch === '\\') {
        i += 1;
      } else if (ch === '"') {
        inDouble = false;
      }
      continue;
    }
    if (ch === "'") {
      inSingle = true;
      continue;
    }
    if (ch === '"') {
      inDouble = true;
      continue;
    }
    if (ch === '(') parenDepth += 1;
    else if (ch === ')') parenDepth = Math.max(0, parenDepth - 1);
    else if (ch === '{') braceDepth += 1;
    else if (ch === '}') braceDepth = Math.max(0, braceDepth - 1);
    else if (ch === '[') bracketDepth += 1;
    else if (ch === ']') bracketDepth = Math.max(0, bracketDepth - 1);
    else if (ch === '<') angleDepth += 1;
    else if (ch === '>') angleDepth = Math.max(0, angleDepth - 1);
    else if (
      parenDepth === 0 &&
      braceDepth === 0 &&
      bracketDepth === 0 &&
      angleDepth === 0 &&
      (ch === '|' || ch === '&')
    ) {
      return true;
    }
  }
  return false;
}

function needsParensForArray(tsType: string): boolean {
  const trimmed = tsType.trim();
  return hasTopLevelBinaryOp(trimmed);
}

function hasTopLevelNullUnionMember(tsType: string): boolean {
  const trimmed = tsType.trim();
  if (trimmed === 'null') return true;
  let parenDepth = 0;
  let braceDepth = 0;
  let bracketDepth = 0;
  let angleDepth = 0;
  let inSingle = false;
  let inDouble = false;
  let start = 0;

  const checkPart = (end: number): boolean => trimmed.slice(start, end).trim() === 'null';

  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i]!;
    if (inSingle) {
      if (ch === '\\') i += 1;
      else if (ch === "'") inSingle = false;
      continue;
    }
    if (inDouble) {
      if (ch === '\\') i += 1;
      else if (ch === '"') inDouble = false;
      continue;
    }
    if (ch === "'") {
      inSingle = true;
      continue;
    }
    if (ch === '"') {
      inDouble = true;
      continue;
    }
    if (ch === '(') parenDepth += 1;
    else if (ch === ')') parenDepth = Math.max(0, parenDepth - 1);
    else if (ch === '{') braceDepth += 1;
    else if (ch === '}') braceDepth = Math.max(0, braceDepth - 1);
    else if (ch === '[') bracketDepth += 1;
    else if (ch === ']') bracketDepth = Math.max(0, bracketDepth - 1);
    else if (ch === '<') angleDepth += 1;
    else if (ch === '>') angleDepth = Math.max(0, angleDepth - 1);
    else if (
      parenDepth === 0 &&
      braceDepth === 0 &&
      bracketDepth === 0 &&
      angleDepth === 0 &&
      ch === '|'
    ) {
      if (checkPart(i)) return true;
      start = i + 1;
    }
  }
  return checkPart(trimmed.length);
}

function hasTopLevelIntersection(tsType: string): boolean {
  const trimmed = tsType.trim();
  let parenDepth = 0;
  let braceDepth = 0;
  let bracketDepth = 0;
  let angleDepth = 0;
  let inSingle = false;
  let inDouble = false;

  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i]!;
    if (inSingle) {
      if (ch === '\\') i += 1;
      else if (ch === "'") inSingle = false;
      continue;
    }
    if (inDouble) {
      if (ch === '\\') i += 1;
      else if (ch === '"') inDouble = false;
      continue;
    }
    if (ch === "'") {
      inSingle = true;
      continue;
    }
    if (ch === '"') {
      inDouble = true;
      continue;
    }
    if (ch === '(') parenDepth += 1;
    else if (ch === ')') parenDepth = Math.max(0, parenDepth - 1);
    else if (ch === '{') braceDepth += 1;
    else if (ch === '}') braceDepth = Math.max(0, braceDepth - 1);
    else if (ch === '[') bracketDepth += 1;
    else if (ch === ']') bracketDepth = Math.max(0, bracketDepth - 1);
    else if (ch === '<') angleDepth += 1;
    else if (ch === '>') angleDepth = Math.max(0, angleDepth - 1);
    else if (
      parenDepth === 0 &&
      braceDepth === 0 &&
      bracketDepth === 0 &&
      angleDepth === 0 &&
      ch === '&'
    ) {
      return true;
    }
  }
  return false;
}

function wrapNullable(tsType: string, nullable: boolean): string {
  if (!nullable) return tsType;
  if (hasTopLevelNullUnionMember(tsType)) {
    return tsType;
  }
  if (hasTopLevelIntersection(tsType) && !(tsType.startsWith('(') && tsType.endsWith(')'))) {
    return `(${tsType}) | null`;
  }
  return `${tsType} | null`;
}

function dedupeUnion(parts: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of parts) {
    if (!seen.has(part)) {
      seen.add(part);
      out.push(part);
    }
  }
  return out;
}

function renderObjectType(schema: OpenApiSchema, indent: number): string {
  const pad = '  '.repeat(indent);
  const innerPad = '  '.repeat(indent + 1);
  const props = schema.properties ? Object.entries(schema.properties) : [];
  const requiredSet = new Set(schema.required ?? []);
  const hasAdditional =
    schema.additionalProperties !== undefined && schema.additionalProperties !== false;

  const additionalType =
    schema.additionalProperties === true
      ? 'unknown'
      : schema.additionalProperties && typeof schema.additionalProperties === 'object'
        ? schemaToType(schema.additionalProperties, indent)
        : null;

  if (props.length === 0) {
    if (hasAdditional && additionalType !== null) {
      return `Record<string, ${additionalType}>`;
    }
    return 'Record<string, never>';
  }

  const sortedProps = [...props].sort(([a], [b]) => a.localeCompare(b));
  const lines = sortedProps.map(([key, propSchema]) => {
    const optionalMark = requiredSet.has(key) ? '' : '?';
    const propType = schemaToType(propSchema, indent + 1);
    return `${innerPad}${formatPropertyKey(key)}${optionalMark}: ${propType};`;
  });

  const objectLiteral = `{\n${lines.join('\n')}\n${pad}}`;
  if (hasAdditional && additionalType !== null) {
    return `${objectLiteral} & Record<string, ${additionalType}>`;
  }
  return objectLiteral;
}

export function schemaToType(schema: OpenApiSchema | undefined, indent = 0): string {
  if (!schema || typeof schema !== 'object') {
    return 'unknown';
  }

  if (isBareNullableMarker(schema)) {
    // @hono/zod-openapi serializes standalone z.unknown() as { nullable: true };
    // nullable markers inside allOf/anyOf/oneOf are handled directly in those branches below.
    return 'unknown';
  }

  const nullable = schema.nullable === true;

  if (schema.$ref) {
    const schemaPrefix = '#/components/schemas/';
    if (schema.$ref.startsWith(schemaPrefix)) {
      const refName = decodeURIComponent(schema.$ref.slice(schemaPrefix.length));
      const quoted = IDENTIFIER_RE.test(refName) ? `'${refName}'` : JSON.stringify(refName);
      return wrapNullable(`components['schemas'][${quoted}]`, nullable);
    }
    return wrapNullable('unknown', nullable);
  }

  if (schema.allOf && schema.allOf.length > 0) {
    let hasNullableEntry = nullable;
    const members: string[] = [];
    for (const sub of schema.allOf) {
      if (isBareNullableMarker(sub)) {
        hasNullableEntry = true;
        continue;
      }
      const rendered = schemaToType(sub, indent);
      members.push(rendered.includes(' | ') ? `(${rendered})` : rendered);
    }
    const base = members.length > 0 ? members.join(' & ') : 'unknown';
    return wrapNullable(base, hasNullableEntry);
  }

  const unionList = schema.anyOf ?? schema.oneOf;
  if (unionList && unionList.length > 0) {
    const members = dedupeUnion(
      unionList.map((sub) => {
        if (isBareNullableMarker(sub)) return 'null';
        const rendered = schemaToType(sub, indent);
        return rendered.includes(' & ') ? `(${rendered})` : rendered;
      })
    );
    return wrapNullable(members.join(' | '), nullable);
  }

  if (schema.const !== undefined) {
    return wrapNullable(formatLiteral(schema.const), nullable);
  }

  if (Array.isArray(schema.enum) && schema.enum.length > 0) {
    const members = dedupeUnion(schema.enum.map(formatLiteral));
    return wrapNullable(members.join(' | '), nullable);
  }

  if (Array.isArray(schema.type)) {
    const hasNull = nullable || schema.type.includes('null');
    const nonNullTypes = schema.type.filter((t) => t !== 'null');
    const members = dedupeUnion(
      nonNullTypes.map((t) => schemaToType({ ...schema, type: t, nullable: false }, indent))
    );
    const base = members.length > 0 ? members.join(' | ') : 'null';
    return wrapNullable(base, hasNull);
  }

  switch (schema.type) {
    case 'string': {
      const prefixMatch =
        typeof schema.pattern === 'string' ? /^\^(#|[A-Za-z0-9_-]+:)/.exec(schema.pattern) : null;
      if (prefixMatch?.[1]) {
        return wrapNullable(`\`${prefixMatch[1]}\${string}\``, nullable);
      }
      return wrapNullable('string', nullable);
    }
    case 'number':
    case 'integer':
      return wrapNullable('number', nullable);
    case 'boolean':
      return wrapNullable('boolean', nullable);
    case 'null':
      return 'null';
    case 'array': {
      if (Array.isArray(schema.prefixItems) && schema.prefixItems.length > 0) {
        const tuple = schema.prefixItems.map((item) => schemaToType(item, indent)).join(', ');
        return wrapNullable(`[${tuple}]`, nullable);
      }
      if (Array.isArray(schema.items)) {
        const tuple = schema.items.map((item) => schemaToType(item, indent)).join(', ');
        return wrapNullable(`[${tuple}]`, nullable);
      }
      const itemType = schemaToType(schema.items, indent);
      if (
        typeof schema.minItems === 'number' &&
        schema.minItems === schema.maxItems &&
        schema.minItems > 0 &&
        schema.minItems <= 16
      ) {
        const tuple = Array.from({ length: schema.minItems }, () => itemType).join(', ');
        return wrapNullable(`[${tuple}]`, nullable);
      }
      const rendered = needsParensForArray(itemType) ? `(${itemType})[]` : `${itemType}[]`;
      return wrapNullable(rendered, nullable);
    }
    case 'object':
      return wrapNullable(renderObjectType(schema, indent), nullable);
    default:
      if (schema.properties || schema.additionalProperties !== undefined) {
        return wrapNullable(renderObjectType(schema, indent), nullable);
      }
      return wrapNullable('unknown', nullable);
  }
}

function renderOperation(op: OpenApiOperation, indent: number): string {
  const pad = '  '.repeat(indent);
  const innerPad = '  '.repeat(indent + 1);
  const fields: string[] = [];

  const paramsByLocation = new Map<string, OpenApiParameter[]>();
  for (const param of op.parameters ?? []) {
    const list = paramsByLocation.get(param.in) ?? [];
    list.push(param);
    paramsByLocation.set(param.in, list);
  }

  if (paramsByLocation.size > 0) {
    const locLines: string[] = [];
    for (const loc of [...paramsByLocation.keys()].sort()) {
      const locParams = [...(paramsByLocation.get(loc) ?? [])].sort((a, b) =>
        a.name.localeCompare(b.name)
      );
      const paramLines = locParams.map((p) => {
        const opt = p.required || loc === 'path' ? '' : '?';
        return `${'  '.repeat(indent + 3)}${formatPropertyKey(p.name)}${opt}: ${schemaToType(p.schema, indent + 3)};`;
      });
      const allOptional = loc !== 'path' && locParams.every((p) => !p.required);
      locLines.push(
        `${'  '.repeat(indent + 2)}${formatPropertyKey(loc)}${allOptional ? '?' : ''}: {\n${paramLines.join('\n')}\n${'  '.repeat(indent + 2)}};`
      );
    }
    fields.push(`${innerPad}parameters: {\n${locLines.join('\n')}\n${innerPad}};`);
  }

  if (op.requestBody?.content && Object.keys(op.requestBody.content).length > 0) {
    const contentLines = Object.entries(op.requestBody.content)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(
        ([contentType, media]) =>
          `${'  '.repeat(indent + 3)}${JSON.stringify(contentType)}: ${schemaToType(media.schema, indent + 3)};`
      );
    const bodyOpt = op.requestBody.required ? '' : '?';
    fields.push(
      `${innerPad}requestBody${bodyOpt}: {\n${'  '.repeat(indent + 2)}content: {\n${contentLines.join('\n')}\n${'  '.repeat(indent + 2)}};\n${innerPad}};`
    );
  }

  const responseEntries = Object.entries(op.responses ?? {}).sort(([a], [b]) => a.localeCompare(b));
  if (responseEntries.length > 0) {
    const respLines = responseEntries.map(([statusCode, resp]) => {
      const contentEntries = Object.entries(resp.content ?? {}).sort(([a], [b]) =>
        a.localeCompare(b)
      );
      if (contentEntries.length === 0) {
        return `${'  '.repeat(indent + 2)}${formatPropertyKey(statusCode)}: {\n${'  '.repeat(indent + 3)}content?: never;\n${'  '.repeat(indent + 2)}};`;
      }
      const mediaLines = contentEntries.map(
        ([contentType, media]) =>
          `${'  '.repeat(indent + 4)}${JSON.stringify(contentType)}: ${schemaToType(media.schema, indent + 4)};`
      );
      return `${'  '.repeat(indent + 2)}${formatPropertyKey(statusCode)}: {\n${'  '.repeat(indent + 3)}content: {\n${mediaLines.join('\n')}\n${'  '.repeat(indent + 3)}};\n${'  '.repeat(indent + 2)}};`;
    });
    fields.push(`${innerPad}responses: {\n${respLines.join('\n')}\n${innerPad}};`);
  }

  if (fields.length === 0) {
    return '{}';
  }
  return `{\n${fields.join('\n')}\n${pad}}`;
}

export function generateApiTypes(doc: OpenApiDocument): string {
  const schemaEntries = Object.entries(doc.components?.schemas ?? {}).sort(([a], [b]) =>
    a.localeCompare(b)
  );
  const schemaLines = schemaEntries.map(
    ([name, schema]) => `    ${formatPropertyKey(name)}: ${schemaToType(schema, 2)};`
  );

  const pathEntries = Object.entries(doc.paths ?? {}).sort(([a], [b]) => a.localeCompare(b));
  const pathLines: string[] = [];
  for (const [routePath, pathItem] of pathEntries) {
    if (!pathItem || typeof pathItem !== 'object') continue;
    const methodLines: string[] = [];
    for (const method of HTTP_METHODS) {
      const op = pathItem[method];
      if (!op || typeof op !== 'object') continue;
      methodLines.push(`    ${method}: ${renderOperation(op as OpenApiOperation, 2)};`);
    }
    if (methodLines.length > 0) {
      pathLines.push(`  ${JSON.stringify(routePath)}: {\n${methodLines.join('\n')}\n  };`);
    }
  }

  const componentsBlock =
    schemaLines.length > 0
      ? `export interface components {\n  schemas: {\n${schemaLines.join('\n')}\n  };\n}\n`
      : `export interface components {\n  schemas: Record<string, never>;\n}\n`;

  const pathsBlock =
    pathLines.length > 0
      ? `export interface paths {\n${pathLines.join('\n')}\n}\n`
      : `export interface paths {\n  [path: string]: never;\n}\n`;

  return `${HEADER}${pathsBlock}\n${componentsBlock}`;
}

async function readStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : Buffer.from(chunk));
  }
  return Buffer.concat(chunks).toString('utf8');
}

function parseArgs(argv: string[]): { check: boolean; inputPath: string | null } {
  let check = false;
  let inputPath: string | null = null;
  for (const arg of argv) {
    if (arg === '--check') {
      check = true;
    } else if (arg.startsWith('-')) {
      throw new Error(`Unknown option: ${arg}`);
    } else if (inputPath === null) {
      inputPath = arg;
    } else {
      throw new Error(`Unexpected argument: ${arg}`);
    }
  }
  return { check, inputPath };
}

async function main(): Promise<void> {
  const { check, inputPath } = parseArgs(process.argv.slice(2));
  const rawSpec = inputPath ? readFileSync(inputPath, 'utf8') : await readStdin();
  if (!rawSpec.trim()) {
    throw new Error('Empty OpenAPI specification input');
  }

  const spec = JSON.parse(rawSpec) as OpenApiDocument;
  const generated = generateApiTypes(spec);

  if (check) {
    if (!existsSync(OUTPUT_PATH)) {
      console.error(
        `Missing generated API types at ${OUTPUT_PATH}. Run \`./dev gen-api-types\` to generate.`
      );
      process.exit(1);
    }
    const existing = readFileSync(OUTPUT_PATH, 'utf8');
    if (existing !== generated) {
      console.error(
        'Generated API types (web/src/types/api.generated.ts) are out of date with the server OpenAPI spec.\nRun `./dev gen-api-types` and commit the updated file.'
      );
      process.exit(1);
    }
    console.log('✓ web/src/types/api.generated.ts is up to date with server OpenAPI spec.');
    return;
  }

  writeFileSync(OUTPUT_PATH, generated, 'utf8');
  console.log(`✓ Wrote ${OUTPUT_PATH} (${generated.split('\n').length} lines)`);
}

if (import.meta.main) {
  await main();
}
