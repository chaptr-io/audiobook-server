import { resolveAndroidApkInfo, type AndroidApkInfo } from '../lib/android-apk';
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
 * Watches the dev Android APK on disk while at least one SSE client is connected
 * and broadcasts `android_apk_updated` whenever the resolved APK metadata changes.
 */
export class AndroidApkWatcher {
  private readonly intervalMs: number;
  private timer: ReturnType<typeof setInterval> | null = null;
  private lastFingerprint: string | null = null;

  constructor(
    private readonly apkPath: string | undefined,
    private readonly events: EventBus,
    options?: { intervalMs?: number }
  ) {
    this.intervalMs = options?.intervalMs ?? DEFAULT_POLL_INTERVAL_MS;
  }

  start(): void {
    if (this.timer || !this.apkPath) return;
    this.lastFingerprint = fingerprint(resolveAndroidApkInfo(this.apkPath));
    this.timer = setInterval(() => {
      this.checkNow();
    }, this.intervalMs);
    this.timer.unref?.();
  }

  checkNow(): boolean {
    if (!this.apkPath || this.events.subscriberCount() === 0) {
      return false;
    }

    const info = resolveAndroidApkInfo(this.apkPath);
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
