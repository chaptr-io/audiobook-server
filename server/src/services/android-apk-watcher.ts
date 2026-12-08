import { type AndroidApkInfo, resolveAndroidApkInfo } from '../lib/android-apk';
import type { EventBus } from './events';

const DEFAULT_POLL_INTERVAL_MS = 3000;

function fingerprint(info: AndroidApkInfo): string {
  return JSON.stringify([
    info.available,
    info.filename,
    info.version,
    info.sizeBytes,
    info.updatedAt,
  ]);
}

/**
 * Watches the configured Android APK path or fallback directories on disk while at least one
 * SSE client is connected and broadcasts `android_apk_updated` whenever metadata changes.
 */
export class AndroidApkWatcher {
  private readonly intervalMs: number;
  private readonly fallbackDirs: readonly string[];
  private timer: ReturnType<typeof setInterval> | null = null;
  private lastFingerprint: string | null = null;

  constructor(
    private readonly apkPath: string | undefined,
    private readonly events: EventBus,
    options?: { intervalMs?: number; fallbackDirs?: readonly string[] }
  ) {
    this.intervalMs = options?.intervalMs ?? DEFAULT_POLL_INTERVAL_MS;
    this.fallbackDirs = options?.fallbackDirs ?? [];
  }

  private hasTargets(): boolean {
    return Boolean(this.apkPath?.trim()) || this.fallbackDirs.length > 0;
  }

  start(): void {
    if (this.timer || !this.hasTargets()) return;
    this.lastFingerprint = fingerprint(resolveAndroidApkInfo(this.apkPath, this.fallbackDirs));
    this.timer = setInterval(() => {
      this.checkNow();
    }, this.intervalMs);
    this.timer.unref?.();
  }

  checkNow(): boolean {
    if (!this.hasTargets() || this.events.subscriberCount() === 0) {
      return false;
    }

    const info = resolveAndroidApkInfo(this.apkPath, this.fallbackDirs);
    const nextFp = fingerprint(info);
    if (this.lastFingerprint === null) {
      this.lastFingerprint = nextFp;
      return false;
    }
    if (nextFp === this.lastFingerprint) {
      return false;
    }

    this.lastFingerprint = nextFp;
    this.events.emitAndroidApkUpdated(info);
    return true;
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }
}
