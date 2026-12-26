import { describe, expect, it } from 'bun:test';
import {
  generateApiTypes,
  type OpenApiDocument,
  schemaToType,
} from '../scripts/generate-api-types';

describe('OpenAPI TypeScript generator', () => {
  it('converts primitives, nullable fields, enums, arrays, and additionalProperties', () => {
    expect(schemaToType({ type: 'string' })).toBe('string');
    expect(schemaToType({ type: 'integer', nullable: true })).toBe('number | null');
    expect(schemaToType({ type: ['string', 'null'] })).toBe('string | null');
    expect(schemaToType({ type: 'string', enum: ['web', 'android'] })).toBe('"web" | "android"');
    expect(schemaToType({ type: 'array', items: { type: 'string', nullable: true } })).toBe(
      '(string | null)[]'
    );
    // Arrays of inline object unions must wrap in parentheses, while objects with union properties stay bare
    expect(
      schemaToType({
        type: 'array',
        items: {
          anyOf: [
            { type: 'object', required: ['a'], properties: { a: { type: 'string' } } },
            { type: 'object', required: ['b'], properties: { b: { type: 'number' } } },
          ],
        },
      })
    ).toBe('({\n  a: string;\n} | {\n  b: number;\n})[]');
    expect(
      schemaToType({
        type: 'array',
        items: {
          type: 'object',
          required: ['x'],
          properties: { x: { type: ['string', 'number'] } },
        },
      })
    ).toBe('{\n  x: string | number;\n}[]');
    expect(
      schemaToType({
        type: 'object',
        additionalProperties: { $ref: '#/components/schemas/Foo' },
      })
    ).toBe("Record<string, components['schemas']['Foo']>");
  });

  it('handles @hono/zod-openapi allOf and anyOf nullable markers cleanly', () => {
    expect(
      schemaToType({
        allOf: [{ $ref: '#/components/schemas/Progress' }, { nullable: true }],
      })
    ).toBe("components['schemas']['Progress'] | null");

    expect(
      schemaToType({
        anyOf: [{ type: 'string', enum: ['a', 'b'] }, { type: 'string' }, { nullable: true }],
      })
    ).toBe('"a" | "b" | string | null');

    // Standalone { nullable: true } is emitted by @hono/zod-openapi for z.unknown()
    expect(schemaToType({ nullable: true })).toBe('unknown');

    // Fixed-length arrays (e.g. z.tuple([z.number(), z.number(), z.number()])) emit tuples
    expect(
      schemaToType({ type: 'array', items: { type: 'integer' }, minItems: 3, maxItems: 3 })
    ).toBe('[number, number, number]');

    // Prefixed regex patterns emit template literal types (e.g. custom:<id>, #<hex>)
    expect(schemaToType({ type: 'string', pattern: '^custom:[a-zA-Z0-9_-]{1,64}$' })).toBe(
      '`custom:${string}`'
    );
    expect(schemaToType({ type: 'string', pattern: '^#[0-9a-fA-F]{6}$' })).toBe('`#${string}`');

    // Nullable object containing a nested 3-member nullable union must still receive outer `| null`
    expect(
      schemaToType({
        type: 'object',
        nullable: true,
        required: ['nested'],
        properties: {
          nested: { anyOf: [{ type: 'string' }, { type: 'null' }, { type: 'number' }] },
        },
      })
    ).toBe('{\n  nested: string | null | number;\n} | null');
  });

  it('generates deterministic paths and components output', () => {
    const doc: OpenApiDocument = {
      openapi: '3.1.0',
      paths: {
        '/api/changelog': {
          get: {
            parameters: [
              { name: 'platform', in: 'query', required: false, schema: { type: 'string' } },
            ],
            responses: {
              200: {
                content: {
                  'application/json': {
                    schema: { $ref: '#/components/schemas/PaginatedChangelogResponse' },
                  },
                },
              },
            },
          },
        },
      },
      components: {
        schemas: {
          PaginatedChangelogResponse: {
            type: 'object',
            required: ['platform', 'items', 'latestWebVersion'],
            properties: {
              platform: { type: 'string', enum: ['web', 'android'] },
              items: { type: 'array', items: { $ref: '#/components/schemas/ChangelogEntry' } },
              latestWebVersion: { type: 'string', nullable: true },
            },
          },
          ChangelogEntry: {
            type: 'object',
            required: ['version'],
            properties: {
              version: { type: 'string' },
            },
          },
        },
      },
    };

    const output = generateApiTypes(doc);
    expect(output).toContain('export interface paths');
    expect(output).toContain('export interface components');
    expect(output).toContain('ChangelogEntry:');
    expect(output).toContain('PaginatedChangelogResponse:');
    expect(output).toContain('latestWebVersion: string | null;');
    expect(output).toContain("items: components['schemas']['ChangelogEntry'][];");
    // Alphabetical ordering
    expect(output.indexOf('ChangelogEntry:')).toBeLessThan(
      output.indexOf('PaginatedChangelogResponse:')
    );
  });
});
