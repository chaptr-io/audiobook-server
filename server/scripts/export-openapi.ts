/**
 * Exports the server's OpenAPI 3.1 specification JSON to stdout without starting
 * an HTTP server or opening a SQLite database.
 *
 * Usage:
 *   bun run openapi:export
 */
import type { Database } from 'bun:sqlite';
import { createApp } from '../src/app';
import { createConfig } from '../src/config';
import type { AppDatabase } from '../src/db';
import type { BatchJobManager } from '../src/services/batch-jobs';
import type { MetadataEmbedder } from '../src/services/embedder';
import { EventBus } from '../src/services/events';
import type { LibraryScanner } from '../src/services/scanner';
import type { AppDependencies } from '../src/types';

export interface OpenApiDocument {
  openapi: string;
  info: {
    title: string;
    version: string;
    description?: string;
  };
  paths: Record<string, unknown>;
  components?: {
    schemas?: Record<string, unknown>;
    [key: string]: unknown;
  };
  [key: string]: unknown;
}

export async function exportOpenApiDocument(): Promise<OpenApiDocument> {
  const config = createConfig({
    NODE_ENV: 'test',
    JWT_SECRET: 'openapi-export-placeholder-secret-0123456789',
    ENABLE_API_DOCS: 'true',
    ENABLE_ABS_COMPAT: 'false',
    WEB_DIST_DIR: '',
  });

  const deps: AppDependencies = {
    config,
    db: null as unknown as AppDatabase,
    sqlite: null as unknown as Database,
    scanner: null as unknown as LibraryScanner,
    events: new EventBus(),
    embedder: null as unknown as MetadataEmbedder,
    batchJobs: null as unknown as BatchJobManager,
    refreshGraceCache: new Map(),
  };

  const app = createApp(deps);
  const res = await app.request('/api/openapi.json');
  if (!res.ok) {
    throw new Error(`Failed to export OpenAPI document: HTTP ${res.status}`);
  }

  const doc = (await res.json()) as OpenApiDocument;
  if (!doc || typeof doc !== 'object' || typeof doc.openapi !== 'string' || !doc.paths) {
    throw new Error('Exported OpenAPI document is missing required fields');
  }
  return doc;
}

if (import.meta.main) {
  const doc = await exportOpenApiDocument();
  process.stdout.write(`${JSON.stringify(doc, null, 2)}\n`);
}
