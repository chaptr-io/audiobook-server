import { z } from '@hono/zod-openapi';

/**
 * Wraps a named `.openapi('Name')` schema so it can be `null` at a specific field
 * without mutating the registered component schema in `components.schemas` to `nullable: true`.
 */
export function nullableRef<T extends z.ZodTypeAny>(schema: T) {
  return z.union([schema, z.null()]);
}
