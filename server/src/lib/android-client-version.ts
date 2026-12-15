import { eq } from 'drizzle-orm';
import type { AppDatabase } from '../db';
import { sessions } from '../db/schema';

const ANDROID_UA_VERSION_RE =
  /\bAudiobookServerAndroid\/([0-9]+\.[0-9]+\.[0-9]+(?:[-+][0-9A-Za-z.-]+)?)\b/;
const CLEAN_SEMVER_RE = /^[0-9]+\.[0-9]+\.[0-9]+(?:[-+][0-9A-Za-z.-]+)?$/;
const MAX_VERSION_LEN = 32;

const SESSION_TRACK_TTL_MS = 5 * 60_000;
const SESSION_TRACK_MAX_ENTRIES = 1_000;

interface TrackedSessionEntry {
  version: string;
  recordedAtMs: number;
}

const trackedSessions = new Map<string, TrackedSessionEntry>();

export function clearAndroidClientVersionCache(): void {
  trackedSessions.clear();
}

export function extractAndroidAppVersion(
  userAgent?: string | null,
  appVersionHeader?: string | null
): string | null {
  const headerTrimmed = appVersionHeader?.trim();
  if (
    headerTrimmed &&
    headerTrimmed.length <= MAX_VERSION_LEN &&
    CLEAN_SEMVER_RE.test(headerTrimmed)
  ) {
    return headerTrimmed;
  }

  if (userAgent) {
    const match = ANDROID_UA_VERSION_RE.exec(userAgent);
    if (match?.[1] && match[1].length <= MAX_VERSION_LEN) {
      return match[1];
    }
  }

  return null;
}

export function compareSemver(a: string, b: string): number {
  const parseCore = (v: string): [number, number, number] => {
    const core = v.split(/[-+]/, 1)[0] ?? '';
    const parts = core.split('.');
    return [
      Number.parseInt(parts[0] ?? '0', 10) || 0,
      Number.parseInt(parts[1] ?? '0', 10) || 0,
      Number.parseInt(parts[2] ?? '0', 10) || 0,
    ];
  };

  const [aMaj, aMin, aPat] = parseCore(a);
  const [bMaj, bMin, bPat] = parseCore(b);
  if (aMaj !== bMaj) return aMaj - bMaj;
  if (aMin !== bMin) return aMin - bMin;
  return aPat - bPat;
}

export function recordAndroidClientVersion(
  db: AppDatabase,
  sessionId: string,
  userAgent?: string | null,
  appVersionHeader?: string | null,
  nowMs = Date.now()
): boolean {
  const version = extractAndroidAppVersion(userAgent, appVersionHeader);
  if (!version) return false;

  const prev = trackedSessions.get(sessionId);
  if (prev && prev.version === version && nowMs - prev.recordedAtMs < SESSION_TRACK_TTL_MS) {
    return false;
  }

  if (trackedSessions.size >= SESSION_TRACK_MAX_ENTRIES && !trackedSessions.has(sessionId)) {
    const oldestKey = trackedSessions.keys().next().value;
    if (oldestKey !== undefined) {
      trackedSessions.delete(oldestKey);
    }
  }
  trackedSessions.set(sessionId, { version, recordedAtMs: nowMs });

  try {
    db.update(sessions)
      .set({
        androidAppVersion: version,
        androidAppLastSeenAt: new Date(nowMs).toISOString(),
      })
      .where(eq(sessions.id, sessionId))
      .run();
    return true;
  } catch {
    // Non-critical telemetry; never fail an authenticated request
    trackedSessions.delete(sessionId);
    return false;
  }
}
