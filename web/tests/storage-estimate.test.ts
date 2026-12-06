import { describe, expect, test } from 'bun:test';
import { getStorageSpaceCardInfo } from '../src/lib/downloads-view';
import { getStorageEstimate } from '../src/lib/offline-db';

describe('getStorageEstimate', () => {
  test('computes availableBytes and returns null reason in a secure context', async () => {
    const result = await getStorageEstimate({
      isSecureContext: true,
      estimate: async () => ({ quota: 1_000_000, usage: 250_000 }),
    });

    expect(result).toEqual({
      quotaBytes: 1_000_000,
      usageBytes: 250_000,
      availableBytes: 750_000,
      unavailableReason: null,
    });
  });

  test('clamps negative availableBytes to zero', async () => {
    const result = await getStorageEstimate({
      isSecureContext: true,
      estimate: async () => ({ quota: 100, usage: 500 }),
    });

    expect(result).toEqual({
      quotaBytes: 100,
      usageBytes: 500,
      availableBytes: 0,
      unavailableReason: null,
    });
  });

  test('reports insecure_context when window is not a secure context', async () => {
    let called = false;
    const result = await getStorageEstimate({
      isSecureContext: false,
      estimate: async () => {
        called = true;
        return { quota: 1000, usage: 0 };
      },
    });

    expect(called).toBe(false);
    expect(result).toEqual({
      quotaBytes: null,
      usageBytes: null,
      availableBytes: null,
      unavailableReason: 'insecure_context',
    });
  });

  test('reports unsupported when storage.estimate API is missing', async () => {
    const result = await getStorageEstimate({
      isSecureContext: true,
      estimate: null,
    });

    expect(result).toEqual({
      quotaBytes: null,
      usageBytes: null,
      availableBytes: null,
      unavailableReason: 'unsupported',
    });
  });

  test('reports unsupported when storage.estimate rejects', async () => {
    const result = await getStorageEstimate({
      isSecureContext: true,
      estimate: async () => {
        throw new Error('Blocked in private browsing');
      },
    });

    expect(result).toEqual({
      quotaBytes: null,
      usageBytes: null,
      availableBytes: null,
      unavailableReason: 'unsupported',
    });
  });
});

describe('getStorageSpaceCardInfo', () => {
  test('returns Device Space Free without helper text on native Android', () => {
    expect(
      getStorageSpaceCardInfo({
        isNativeAndroid: true,
        availableBytes: 12_345,
        unavailableReason: null,
      })
    ).toEqual({
      label: 'Device Space Free',
      helperText: null,
      tooltip: null,
    });
  });

  test('returns Browser Storage Free and quota helper when available on web', () => {
    expect(
      getStorageSpaceCardInfo({
        isNativeAndroid: false,
        availableBytes: 500_000_000,
        unavailableReason: null,
      })
    ).toEqual({
      label: 'Browser Storage Free',
      helperText: 'Estimated browser quota for this site',
      tooltip:
        'Estimated browser storage quota remaining for this site, not total OS disk space.',
    });
  });

  test('returns HTTPS/localhost helper when web context is insecure', () => {
    expect(
      getStorageSpaceCardInfo({
        isNativeAndroid: false,
        availableBytes: null,
        unavailableReason: 'insecure_context',
      })
    ).toEqual({
      label: 'Browser Storage Free',
      helperText: 'Requires HTTPS or localhost',
      tooltip: 'Browsers only expose storage quota estimates on HTTPS or localhost origins.',
    });
  });

  test('returns browser-unavailable helper when web estimate is unsupported', () => {
    expect(
      getStorageSpaceCardInfo({
        isNativeAndroid: false,
        availableBytes: null,
        unavailableReason: 'unsupported',
      })
    ).toEqual({
      label: 'Browser Storage Free',
      helperText: 'Unavailable in this browser',
      tooltip:
        'Estimated browser storage quota remaining for this site, not total OS disk space.',
    });
  });
});
