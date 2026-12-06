import { describe, expect, it } from 'bun:test';
import { DEFAULT_PREFS, toNativeBridgePreferencesPayload } from '../src/context/player/preferences';

describe('toNativeBridgePreferencesPayload', () => {
  it('omits device-local sleepTimerKind and sleepTimerMinutes while preserving sleep behavior settings', () => {
    const payload = toNativeBridgePreferencesPayload({
      ...DEFAULT_PREFS,
      sleepTimerKind: 'minutes',
      sleepTimerMinutes: 30,
      shakeToResetSleepTimer: true,
      shakeToResetIntensity: 70,
      shakeToResetWindowSec: 120,
      sleepTimerWarningToneEnabled: true,
      sleepTimerWarningLeadSec: 45,
    });

    expect('sleepTimerKind' in payload).toBe(false);
    expect('sleepTimerMinutes' in payload).toBe(false);
    expect(payload.shakeToResetSleepTimer).toBe(true);
    expect(payload.shakeToResetIntensity).toBe(70);
    expect(payload.shakeToResetWindowSec).toBe(120);
    expect(payload.sleepTimerWarningToneEnabled).toBe(true);
    expect(payload.sleepTimerWarningLeadSec).toBe(45);
  });
});
