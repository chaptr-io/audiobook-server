import { afterEach, beforeEach, describe, expect, it, mock, spyOn } from 'bun:test';
import { act, cleanup, render } from '@testing-library/react';
import { DEFAULT_PREFS } from '../src/context/player/preferences';
import { useSleepTimer } from '../src/context/player/useSleepTimer';
import { type DomTestEnvironment, setupDomEnvironment } from './helpers/dom-setup';

describe('useSleepTimer', () => {
  let dom: DomTestEnvironment;
  const spies: Array<{ mockRestore: () => void }> = [];

  beforeEach(() => {
    dom = setupDomEnvironment();
  });

  afterEach(() => {
    for (const spy of spies.splice(0)) {
      spy.mockRestore();
    }
    cleanup();
    dom.cleanup();
  });

  it('pauses audio, emits sleep_timer_expired, and resets endsAtMs to null on expiry', async () => {
    let nowMs = 1_000_000;
    spies.push(spyOn(Date, 'now').mockImplementation(() => nowMs));

    const scheduledCallbacks: Array<() => void> = [];
    spies.push(
      spyOn(window, 'setInterval').mockImplementation(((cb: TimerHandler) => {
        if (typeof cb === 'function') {
          scheduledCallbacks.push(cb as () => void);
        }
        return scheduledCallbacks.length;
      }) as typeof window.setInterval)
    );
    spies.push(spyOn(window, 'clearInterval').mockImplementation(() => {}));

    let paused = false;
    const pauseSpy = mock(() => {
      paused = true;
    });
    const fakeAudio = {
      get paused() {
        return paused;
      },
      volume: 1,
      pause: pauseSpy,
    } as unknown as HTMLAudioElement;

    const activityEvents: Array<{ event: string; label?: string | null }> = [];
    const pushedRemaining: number[] = [];
    const sleepTimerExpiredJustNowRef = { current: false };
    let latestHook!: ReturnType<typeof useSleepTimer>;

    function Probe() {
      const hook = useSleepTimer({
        initialPrefs: { ...DEFAULT_PREFS },
        prefsRef: { current: { ...DEFAULT_PREFS } },
        audioRef: { current: fakeAudio },
        volumeRef: { current: 1 },
        mutedRef: { current: false },
        isPlayingRef: { current: true },
        timeGateRef: {
          current: {
            clearPendingSleepRemaining: () => {},
            pushSleepRemaining: (rem: number) => {
              pushedRemaining.push(rem);
            },
          } as never,
        },
        sleepWarningFiredKeyRef: { current: null },
        sleepTimerExpiredJustNowRef,
        actionsRef: {
          current: {
            updatePreferences: () => {},
            emitPlaybackActivity: (event, extra) => {
              activityEvents.push({ event, label: extra?.sleepTimerLabel });
            },
          },
        },
      });
      latestHook = hook;
      return null;
    }

    render(<Probe />);

    // Start a 60-second timer while playing
    act(() => {
      latestHook.setSleepDurationSec(60);
    });
    expect(latestHook.sleepTimer.kind).toBe('minutes');
    if (latestHook.sleepTimer.kind === 'minutes') {
      expect(latestHook.sleepTimer.durationSec).toBe(60);
      expect(latestHook.sleepTimer.endsAtMs).toBe(nowMs + 60_000);
    }
    expect(activityEvents.some((e) => e.event === 'sleep_timer_set')).toBe(true);
    expect(pushedRemaining[pushedRemaining.length - 1]).toBe(60);

    // Advance clock past expiry and fire interval tick
    nowMs += 60_500;
    act(() => {
      scheduledCallbacks[scheduledCallbacks.length - 1]?.();
    });

    expect(pauseSpy).toHaveBeenCalledTimes(1);
    expect(sleepTimerExpiredJustNowRef.current).toBe(true);
    expect(activityEvents.some((e) => e.event === 'sleep_timer_expired')).toBe(true);
    expect(latestHook.sleepTimer).toEqual({
      kind: 'minutes',
      durationSec: 60,
      endsAtMs: null,
    });
    expect(latestHook.sleepRemainingSec).toBe(60);
  });

  it('resets remaining countdown to full duration on pause and restarts countdown on resume', () => {
    let nowMs = 2_000_000;
    spies.push(spyOn(Date, 'now').mockImplementation(() => nowMs));

    const scheduledCallbacks: Array<() => void> = [];
    spies.push(
      spyOn(window, 'setInterval').mockImplementation(((cb: TimerHandler) => {
        if (typeof cb === 'function') {
          scheduledCallbacks.push(cb as () => void);
        }
        return scheduledCallbacks.length;
      }) as typeof window.setInterval)
    );
    spies.push(spyOn(window, 'clearInterval').mockImplementation(() => {}));

    const fakeAudio = {
      paused: false,
      volume: 1,
      pause: mock(() => {}),
    } as unknown as HTMLAudioElement;

    const activityEvents: string[] = [];
    const pushedRemaining: number[] = [];
    let latestHook!: ReturnType<typeof useSleepTimer>;

    function Probe() {
      const hook = useSleepTimer({
        initialPrefs: { ...DEFAULT_PREFS },
        prefsRef: { current: { ...DEFAULT_PREFS } },
        audioRef: { current: fakeAudio },
        volumeRef: { current: 1 },
        mutedRef: { current: false },
        isPlayingRef: { current: true },
        timeGateRef: {
          current: {
            clearPendingSleepRemaining: () => {},
            pushSleepRemaining: (rem: number) => {
              pushedRemaining.push(rem);
            },
          } as never,
        },
        sleepWarningFiredKeyRef: { current: null },
        sleepTimerExpiredJustNowRef: { current: false },
        actionsRef: {
          current: {
            updatePreferences: () => {},
            emitPlaybackActivity: (event) => {
              activityEvents.push(event);
            },
          },
        },
      });
      latestHook = hook;
      return null;
    }

    render(<Probe />);

    act(() => {
      latestHook.setSleepDurationSec(300);
    });

    // Advance 90s while playing -> remaining ticks down to 210s
    nowMs += 90_000;
    act(() => {
      scheduledCallbacks[scheduledCallbacks.length - 1]?.();
    });
    expect(pushedRemaining[pushedRemaining.length - 1]).toBe(210);

    // Pause resets endsAtMs to null -> full 300s duration restored
    act(() => {
      latestHook.setSleepTimer({ kind: 'minutes', durationSec: 300, endsAtMs: null });
    });
    expect(latestHook.sleepRemainingSec).toBe(300);

    // Resume restarts a fresh 300s countdown from current clock
    nowMs += 10_000;
    act(() => {
      latestHook.setSleepTimer({
        kind: 'minutes',
        durationSec: 300,
        endsAtMs: nowMs + 300_000,
      });
    });
    expect(pushedRemaining[pushedRemaining.length - 1]).toBe(300);

    // Cancelling timer clears sleepRemainingSec and emits sleep_timer_cancelled
    act(() => {
      latestHook.setSleepDurationSec(null);
    });
    expect(latestHook.sleepTimer).toEqual({ kind: 'off' });
    expect(latestHook.sleepRemainingSec).toBeNull();
    expect(activityEvents).toContain('sleep_timer_cancelled');
  });
});
