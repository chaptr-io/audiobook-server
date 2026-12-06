import { format } from 'node:util';

export type ServerLogLevel = 'debug' | 'info' | 'warn' | 'error';

export interface ServerLogEntry {
  seq: number;
  timestamp: string;
  level: ServerLogLevel;
  scope: string;
  message: string;
}

export interface ServerLogQuery {
  level?: ServerLogLevel;
  scope?: string;
  q?: string;
  afterSeq?: number;
  limit?: number;
}

export interface ServerLogQueryResult {
  entries: ServerLogEntry[];
  totalBuffered: number;
  scopes: string[];
  latestSeq: number;
}

const DEFAULT_MAX_ENTRIES = 2000;
const MAX_MESSAGE_CHARS = 8000;

/**
 * Redacts common secret patterns (Bearer tokens, JWTs, password/secret/token key-value pairs).
 */
export function redactSecrets(input: string): string {
  return input
    .replace(/\bBearer\s+[A-Za-z0-9\-._~+/]+=*/gi, 'Bearer [REDACTED]')
    .replace(/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g, '[REDACTED_JWT]')
    .replace(
      /\b(password|passwd|secret|access_token|refresh_token|api_key|apikey|authorization)(\s*[:=]\s*)(?:"[^"]*"|'[^']*'|[^\s,;]+)/gi,
      '$1$2[REDACTED]'
    );
}

/**
 * Extracts an optional leading `[scope]` tag from a log message.
 */
export function extractLogScope(message: string): { scope: string; cleanedMessage: string } {
  const match = message.match(/^\[([a-zA-Z0-9._:-]{1,32})\]\s*(.*)$/s);
  if (match) {
    return {
      scope: match[1]!.toLowerCase(),
      cleanedMessage: match[2] || message,
    };
  }
  return { scope: 'server', cleanedMessage: message };
}

export class ServerLogBuffer {
  private entries: ServerLogEntry[] = [];
  private nextSeq = 1;
  private readonly maxEntries: number;

  constructor(maxEntries = DEFAULT_MAX_ENTRIES) {
    this.maxEntries = Math.max(10, maxEntries);
  }

  push(level: ServerLogLevel, rawMessage: string, explicitScope?: string): ServerLogEntry {
    const truncated =
      rawMessage.length > MAX_MESSAGE_CHARS
        ? `${rawMessage.slice(0, MAX_MESSAGE_CHARS)}… [truncated]`
        : rawMessage;
    const redacted = redactSecrets(truncated);
    const { scope: inferredScope, cleanedMessage } = explicitScope
      ? { scope: explicitScope.toLowerCase(), cleanedMessage: redacted }
      : extractLogScope(redacted);

    const entry: ServerLogEntry = {
      seq: this.nextSeq++,
      timestamp: new Date().toISOString(),
      level,
      scope: inferredScope,
      message: cleanedMessage,
    };

    this.entries.push(entry);
    if (this.entries.length > this.maxEntries) {
      this.entries.splice(0, this.entries.length - this.maxEntries);
    }
    return entry;
  }

  query(params: ServerLogQuery = {}): ServerLogQueryResult {
    const { level, scope, q, afterSeq } = params;
    const limit = Math.max(1, Math.min(this.maxEntries, params.limit ?? 500));
    const qLower = q?.trim().toLowerCase() ?? '';
    const scopeLower = scope?.trim().toLowerCase() ?? '';

    const scopesSet = new Set<string>();
    for (const e of this.entries) {
      scopesSet.add(e.scope);
    }

    let filtered = this.entries;
    if (afterSeq !== undefined && Number.isFinite(afterSeq)) {
      filtered = filtered.filter((e) => e.seq > afterSeq);
    }
    if (level) {
      filtered = filtered.filter((e) => e.level === level);
    }
    if (scopeLower) {
      filtered = filtered.filter((e) => e.scope === scopeLower);
    }
    if (qLower) {
      filtered = filtered.filter(
        (e) =>
          e.message.toLowerCase().includes(qLower) ||
          e.scope.toLowerCase().includes(qLower) ||
          e.level.includes(qLower)
      );
    }

    const sliced = filtered.length > limit ? filtered.slice(filtered.length - limit) : filtered;
    const latestSeq =
      this.entries.length > 0 ? this.entries[this.entries.length - 1]!.seq : this.nextSeq - 1;

    return {
      entries: sliced,
      totalBuffered: this.entries.length,
      scopes: Array.from(scopesSet).sort(),
      latestSeq,
    };
  }

  clear(): void {
    this.entries = [];
  }

  getAll(): ServerLogEntry[] {
    return [...this.entries];
  }
}

export function formatServerLogsAsText(entries: ServerLogEntry[]): string {
  return entries
    .map((e) => `${e.timestamp} [${e.level.toUpperCase()}] [${e.scope}] ${e.message}`)
    .join('\n');
}

export function formatServerLogAsJson(entry: ServerLogEntry): string {
  return JSON.stringify({
    timestamp: entry.timestamp,
    level: entry.level,
    scope: entry.scope,
    message: entry.message,
  });
}

const globalLogBuffer = new ServerLogBuffer(DEFAULT_MAX_ENTRIES);
let consoleCaptureInstalled = false;

export function getServerLogBuffer(): ServerLogBuffer {
  return globalLogBuffer;
}

/**
 * Wraps console.debug/info/log/warn/error once so server logs are buffered for the Admin Log Viewer
 * while still writing to stdout/stderr (either raw text or structured JSON when format === 'json').
 */
export function installConsoleLogCapture(options?: { format?: 'text' | 'json' }): void {
  if (consoleCaptureInstalled) return;
  consoleCaptureInstalled = true;
  const outputFormat = options?.format ?? 'text';

  const origDebug = console.debug.bind(console);
  const origInfo = console.info.bind(console);
  const origLog = console.log.bind(console);
  const origWarn = console.warn.bind(console);
  const origError = console.error.bind(console);

  const wrap =
    (level: ServerLogLevel, orig: (...args: unknown[]) => void) =>
    (...args: unknown[]) => {
      let entry: ServerLogEntry | null = null;
      try {
        const msg = format(...args);
        if (msg.trim().length > 0) {
          entry = globalLogBuffer.push(level, msg);
        }
      } catch {
        // Never break console logging
      }
      if (outputFormat === 'json' && entry) {
        orig(formatServerLogAsJson(entry));
      } else {
        orig(...args);
      }
    };

  console.debug = wrap('debug', origDebug);
  console.info = wrap('info', origInfo);
  console.log = wrap('info', origLog);
  console.warn = wrap('warn', origWarn);
  console.error = wrap('error', origError);
}
