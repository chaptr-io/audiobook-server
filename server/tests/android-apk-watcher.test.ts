import { afterEach, describe, expect, it } from 'bun:test';
import { mkdtempSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AndroidApkInfo } from '../src/lib/android-apk';
import { AndroidApkWatcher } from '../src/services/android-apk-watcher';
import { EventBus, type ServerEvent } from '../src/services/events';

describe('AndroidApkWatcher', () => {
  let dir = '';

  afterEach(() => {
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
      dir = '';
    }
  });

  it('skips checking when there are no SSE subscribers', () => {
    dir = mkdtempSync(join(tmpdir(), 'apk-watcher-'));
    const apkPath = join(dir, 'app-release.apk');
    const events = new EventBus();
    const watcher = new AndroidApkWatcher(apkPath, events, { intervalMs: 60_000 });

    watcher.start();
    try {
      writeFileSync(apkPath, 'PK-v1');
      expect(watcher.checkNow()).toBe(false);
    } finally {
      watcher.stop();
    }
  });

  it('emits android_apk_updated when APK is created, updated, and removed while subscribed', () => {
    dir = mkdtempSync(join(tmpdir(), 'apk-watcher-'));
    const apkPath = join(dir, 'app-release.apk');
    const metadataPath = join(dir, 'output-metadata.json');
    const events = new EventBus();
    const received: AndroidApkInfo[] = [];

    const unsubscribe = events.subscribe((event: ServerEvent) => {
      if (event.type === 'android_apk_updated') {
        received.push(event.apk);
      }
    });

    const watcher = new AndroidApkWatcher(apkPath, events, { intervalMs: 60_000 });
    watcher.start();

    try {
      // Initial unchanged check (still absent) emits nothing
      expect(watcher.checkNow()).toBe(false);
      expect(received).toHaveLength(0);

      // APK + metadata created
      writeFileSync(apkPath, 'PK-v101');
      writeFileSync(
        metadataPath,
        JSON.stringify({
          elements: [{ versionName: '1.01', outputFile: 'app-release.apk' }],
        })
      );
      expect(watcher.checkNow()).toBe(true);
      expect(received).toHaveLength(1);
      expect(received[0]).toMatchObject({
        available: true,
        filename: 'app-release.apk',
        version: '1.01',
        sizeBytes: 7,
      });

      // No change -> no duplicate event
      expect(watcher.checkNow()).toBe(false);
      expect(received).toHaveLength(1);

      // Metadata version bumped
      writeFileSync(
        metadataPath,
        JSON.stringify({
          elements: [{ versionName: '1.02', outputFile: 'app-release.apk' }],
        })
      );
      expect(watcher.checkNow()).toBe(true);
      expect(received).toHaveLength(2);
      expect(received[1]?.version).toBe('1.02');

      // APK deleted
      unlinkSync(apkPath);
      expect(watcher.checkNow()).toBe(true);
      expect(received).toHaveLength(3);
      expect(received[2]).toEqual({
        available: false,
        filename: null,
        version: null,
        sizeBytes: null,
        updatedAt: null,
      });
    } finally {
      watcher.stop();
      unsubscribe();
    }
  });

  it('watches fallback directories when apkPath is undefined', () => {
    dir = mkdtempSync(join(tmpdir(), 'apk-watcher-fallback-'));
    const events = new EventBus();
    const received: AndroidApkInfo[] = [];

    const unsubscribe = events.subscribe((event: ServerEvent) => {
      if (event.type === 'android_apk_updated') {
        received.push(event.apk);
      }
    });

    const watcher = new AndroidApkWatcher(undefined, events, {
      intervalMs: 60_000,
      fallbackDirs: [dir],
    });
    watcher.start();

    try {
      expect(watcher.checkNow()).toBe(false);
      writeFileSync(join(dir, 'audiobook-server-v1.5.0.apk'), 'PK-v150');
      expect(watcher.checkNow()).toBe(true);
      expect(received).toHaveLength(1);
      expect(received[0]).toMatchObject({
        available: true,
        filename: 'audiobook-server-v1.5.0.apk',
        version: '1.5.0',
      });
    } finally {
      watcher.stop();
      unsubscribe();
    }
  });
});
