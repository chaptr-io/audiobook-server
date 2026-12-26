import type { SingleTonePreset } from '../types/api';
import { isNativeAndroid, nativePlayTonePreview } from './native-bridge';
import {
  type AnyTonePreset,
  clampToneDuckPercent,
  DEFAULT_TONE_DUCK_PERCENT,
  loudnessPercentToGain,
  normalizeSingleTonePreset,
  normalizeTonePreset,
  type ToneEvent,
} from './tones-config';
import { getAudioContextConstructor } from './web-audio-graph';

export {
  type AnyTonePreset,
  clampOptionalToneLoudness,
  clampShakeWindowSec,
  clampToneDuckPercent,
  clampToneLoudness,
  clampWarningLeadSec,
  computeSleepTimerFadeMultiplier,
  DEFAULT_TONE_DUCK_PERCENT,
  DEFAULT_TONE_LOUDNESS,
  type DuckableAudio,
  duckAudioElement,
  duckPercentToVolumeRatio,
  formatToneDuration,
  loudnessPercentToGain,
  normalizeSingleTonePreset,
  normalizeTonePreset,
  parseShakeWindowMinutesSeconds,
  parseWarningLeadMinutesSeconds,
  playToneLazy,
  resolveToneLoudness,
  setAudioFadeMultiplier,
  shouldTriggerSleepWarning,
  SINGLE_TONE_PRESET_OPTIONS,
  type SleepWarningTriggerParams,
  splitDurationMinutesSeconds,
  TONE_PRESET_OPTIONS,
  type ToneEvent,
} from './tones-config';

interface ToneNoteSpec {
  freqHz: number;
  durationSec: number;
  gapAfterSec: number;
  relGain: number;
  harmonic2Gain?: number;
  bellDecay?: boolean;
}

function getSingleToneNotes(preset: SingleTonePreset): ToneNoteSpec[] {
  switch (preset) {
    case 'warm_bell':
      return [
        {
          freqHz: 440.0,
          durationSec: 0.19,
          gapAfterSec: 0,
          relGain: 0.86,
          harmonic2Gain: 0.35,
          bellDecay: true,
        },
      ];
    case 'wood_tap':
      return [
        {
          freqHz: 329.63,
          durationSec: 0.085,
          gapAfterSec: 0,
          relGain: 0.9,
          harmonic2Gain: 0.18,
          bellDecay: true,
        },
      ];
    case 'crisp_blip':
      return [{ freqHz: 783.99, durationSec: 0.075, gapAfterSec: 0, relGain: 0.82 }];
    case 'gentle_pulse':
      return [{ freqHz: 349.23, durationSec: 0.14, gapAfterSec: 0, relGain: 0.84 }];
    case 'crystal_tick':
      return [
        {
          freqHz: 880.0,
          durationSec: 0.15,
          gapAfterSec: 0,
          relGain: 0.82,
          harmonic2Gain: 0.25,
          bellDecay: true,
        },
      ];
    case 'music_box':
      return [
        {
          freqHz: 987.77,
          durationSec: 0.18,
          gapAfterSec: 0,
          relGain: 0.78,
          harmonic2Gain: 0.4,
          bellDecay: true,
        },
      ];
    case 'deep_bowl':
      return [
        {
          freqHz: 220.0,
          durationSec: 0.26,
          gapAfterSec: 0,
          relGain: 0.88,
          harmonic2Gain: 0.45,
          bellDecay: true,
        },
      ];
    default:
      return [{ freqHz: 587.33, durationSec: 0.12, gapAfterSec: 0, relGain: 0.86 }];
  }
}

function getToneNotes(event: ToneEvent, preset: AnyTonePreset): ToneNoteSpec[] {
  if (event === 'headset_rewind') {
    return getSingleToneNotes(normalizeSingleTonePreset(preset));
  }
  const isReset = event === 'sleep_timer_reset';
  switch (normalizeTonePreset(preset)) {
    case 'warm_bell':
      return isReset
        ? [
            {
              freqHz: 392.0,
              durationSec: 0.16,
              gapAfterSec: 0.03,
              relGain: 0.8,
              harmonic2Gain: 0.35,
              bellDecay: true,
            },
            {
              freqHz: 493.88,
              durationSec: 0.24,
              gapAfterSec: 0,
              relGain: 0.88,
              harmonic2Gain: 0.35,
              bellDecay: true,
            },
          ]
        : [
            {
              freqHz: 493.88,
              durationSec: 0.16,
              gapAfterSec: 0.03,
              relGain: 0.84,
              harmonic2Gain: 0.35,
              bellDecay: true,
            },
            {
              freqHz: 392.0,
              durationSec: 0.26,
              gapAfterSec: 0,
              relGain: 0.78,
              harmonic2Gain: 0.35,
              bellDecay: true,
            },
          ];
    case 'gentle_pulse':
      return isReset
        ? [
            { freqHz: 440.0, durationSec: 0.14, gapAfterSec: 0.03, relGain: 0.78 },
            { freqHz: 554.37, durationSec: 0.18, gapAfterSec: 0, relGain: 0.85 },
          ]
        : [
            { freqHz: 293.66, durationSec: 0.16, gapAfterSec: 0.035, relGain: 0.84 },
            { freqHz: 220.0, durationSec: 0.22, gapAfterSec: 0, relGain: 0.78 },
          ];
    case 'crystal_harp':
      return isReset
        ? [
            {
              freqHz: 523.25,
              durationSec: 0.13,
              gapAfterSec: 0.02,
              relGain: 0.76,
              harmonic2Gain: 0.25,
              bellDecay: true,
            },
            {
              freqHz: 659.25,
              durationSec: 0.13,
              gapAfterSec: 0.02,
              relGain: 0.82,
              harmonic2Gain: 0.25,
              bellDecay: true,
            },
            {
              freqHz: 783.99,
              durationSec: 0.24,
              gapAfterSec: 0,
              relGain: 0.88,
              harmonic2Gain: 0.25,
              bellDecay: true,
            },
          ]
        : [
            {
              freqHz: 783.99,
              durationSec: 0.13,
              gapAfterSec: 0.025,
              relGain: 0.84,
              harmonic2Gain: 0.25,
              bellDecay: true,
            },
            {
              freqHz: 659.25,
              durationSec: 0.13,
              gapAfterSec: 0.025,
              relGain: 0.8,
              harmonic2Gain: 0.25,
              bellDecay: true,
            },
            {
              freqHz: 523.25,
              durationSec: 0.26,
              gapAfterSec: 0,
              relGain: 0.76,
              harmonic2Gain: 0.25,
              bellDecay: true,
            },
          ];
    case 'wood_marimba':
      return isReset
        ? [
            {
              freqHz: 293.66,
              durationSec: 0.09,
              gapAfterSec: 0.03,
              relGain: 0.84,
              harmonic2Gain: 0.18,
              bellDecay: true,
            },
            {
              freqHz: 440.0,
              durationSec: 0.12,
              gapAfterSec: 0,
              relGain: 0.9,
              harmonic2Gain: 0.18,
              bellDecay: true,
            },
          ]
        : [
            {
              freqHz: 440.0,
              durationSec: 0.09,
              gapAfterSec: 0.035,
              relGain: 0.86,
              harmonic2Gain: 0.18,
              bellDecay: true,
            },
            {
              freqHz: 293.66,
              durationSec: 0.14,
              gapAfterSec: 0,
              relGain: 0.8,
              harmonic2Gain: 0.18,
              bellDecay: true,
            },
          ];
    case 'music_box':
      return isReset
        ? [
            {
              freqHz: 659.25,
              durationSec: 0.14,
              gapAfterSec: 0.025,
              relGain: 0.72,
              harmonic2Gain: 0.4,
              bellDecay: true,
            },
            {
              freqHz: 987.77,
              durationSec: 0.24,
              gapAfterSec: 0,
              relGain: 0.78,
              harmonic2Gain: 0.4,
              bellDecay: true,
            },
          ]
        : [
            {
              freqHz: 987.77,
              durationSec: 0.14,
              gapAfterSec: 0.03,
              relGain: 0.76,
              harmonic2Gain: 0.4,
              bellDecay: true,
            },
            {
              freqHz: 659.25,
              durationSec: 0.26,
              gapAfterSec: 0,
              relGain: 0.7,
              harmonic2Gain: 0.4,
              bellDecay: true,
            },
          ];
    case 'deep_gong':
      return isReset
        ? [
            {
              freqHz: 196.0,
              durationSec: 0.24,
              gapAfterSec: 0.04,
              relGain: 0.84,
              harmonic2Gain: 0.45,
              bellDecay: true,
            },
            {
              freqHz: 261.63,
              durationSec: 0.42,
              gapAfterSec: 0,
              relGain: 0.9,
              harmonic2Gain: 0.45,
              bellDecay: true,
            },
          ]
        : [
            {
              freqHz: 261.63,
              durationSec: 0.24,
              gapAfterSec: 0.045,
              relGain: 0.86,
              harmonic2Gain: 0.45,
              bellDecay: true,
            },
            {
              freqHz: 196.0,
              durationSec: 0.46,
              gapAfterSec: 0,
              relGain: 0.82,
              harmonic2Gain: 0.45,
              bellDecay: true,
            },
          ];
    case 'soft_triple':
      return isReset
        ? [
            { freqHz: 261.63, durationSec: 0.1, gapAfterSec: 0.025, relGain: 0.76 },
            { freqHz: 329.63, durationSec: 0.1, gapAfterSec: 0.025, relGain: 0.82 },
            { freqHz: 392.0, durationSec: 0.16, gapAfterSec: 0, relGain: 0.88 },
          ]
        : [
            { freqHz: 392.0, durationSec: 0.1, gapAfterSec: 0.03, relGain: 0.84 },
            { freqHz: 329.63, durationSec: 0.1, gapAfterSec: 0.03, relGain: 0.78 },
            { freqHz: 261.63, durationSec: 0.18, gapAfterSec: 0, relGain: 0.72 },
          ];
    default:
      return isReset
        ? [
            { freqHz: 523.25, durationSec: 0.11, gapAfterSec: 0.02, relGain: 0.8 },
            { freqHz: 659.25, durationSec: 0.15, gapAfterSec: 0, relGain: 0.88 },
          ]
        : [
            { freqHz: 659.25, durationSec: 0.12, gapAfterSec: 0.025, relGain: 0.86 },
            { freqHz: 523.25, durationSec: 0.17, gapAfterSec: 0, relGain: 0.78 },
          ];
  }
}

let sharedAudioCtx: AudioContext | null = null;
let idleSuspendTimer: ReturnType<typeof setTimeout> | null = null;

function clearIdleSuspendTimer(): void {
  if (idleSuspendTimer !== null) {
    clearTimeout(idleSuspendTimer);
    idleSuspendTimer = null;
  }
}

function scheduleIdleSuspend(ctx: AudioContext, delayMs: number): void {
  clearIdleSuspendTimer();
  idleSuspendTimer = setTimeout(
    () => {
      idleSuspendTimer = null;
      if (sharedAudioCtx === ctx && ctx.state === 'running' && typeof ctx.suspend === 'function') {
        void ctx.suspend().catch(() => {});
      }
    },
    Math.max(500, delayMs)
  );
}

function getWebAudioContext(): AudioContext | null {
  const Ctor = getAudioContextConstructor();
  if (!Ctor) return null;
  if (!sharedAudioCtx || sharedAudioCtx.state === 'closed') {
    sharedAudioCtx = new Ctor();
  }
  return sharedAudioCtx;
}

/**
 * Plays a synthesized notification tone on Web (Web Audio API) or delegates to native Android.
 */
export function playTone(
  event: ToneEvent,
  preset: AnyTonePreset,
  loudnessPercent: number,
  duckPercent = DEFAULT_TONE_DUCK_PERCENT
): void {
  const clamped = Math.max(0, Math.min(100, Math.round(loudnessPercent)));
  if (clamped <= 0) return;

  if (isNativeAndroid()) {
    nativePlayTonePreview(event, preset, clamped, clampToneDuckPercent(duckPercent));
    return;
  }

  const ctx = getWebAudioContext();
  if (!ctx) return;

  const scheduleNotes = () => {
    const masterGain = loudnessPercentToGain(clamped);
    if (masterGain <= 0) return;

    const notes = getToneNotes(event, preset);
    const startTime = ctx.currentTime + 0.015;
    let offsetSec = startTime;

    for (const note of notes) {
      const noteStart = offsetSec;
      const noteEnd = noteStart + note.durationSec;
      const peakGain = Math.max(0.0001, masterGain * note.relGain);
      const attackSec = Math.min(0.025, note.durationSec * 0.25);

      const gainNode = ctx.createGain();
      gainNode.gain.setValueAtTime(0.0001, noteStart);
      gainNode.gain.linearRampToValueAtTime(peakGain, noteStart + attackSec);
      if (note.bellDecay) {
        gainNode.gain.exponentialRampToValueAtTime(0.0001, noteEnd);
      } else {
        const releaseStart = Math.max(noteStart + attackSec, noteEnd - 0.03);
        gainNode.gain.setValueAtTime(peakGain, releaseStart);
        gainNode.gain.linearRampToValueAtTime(0.0001, noteEnd);
      }
      gainNode.connect(ctx.destination);

      const osc1 = ctx.createOscillator();
      osc1.type = 'sine';
      osc1.frequency.setValueAtTime(note.freqHz, noteStart);
      osc1.connect(gainNode);
      osc1.onended = () => {
        try {
          osc1.disconnect();
          gainNode.disconnect();
        } catch {
          // ignore already-disconnected nodes
        }
      };
      osc1.start(noteStart);
      osc1.stop(noteEnd + 0.01);

      if (note.harmonic2Gain && note.harmonic2Gain > 0) {
        const h2Gain = ctx.createGain();
        h2Gain.gain.setValueAtTime(note.harmonic2Gain, noteStart);
        h2Gain.connect(gainNode);

        const osc2 = ctx.createOscillator();
        osc2.type = 'sine';
        osc2.frequency.setValueAtTime(note.freqHz * 2, noteStart);
        osc2.connect(h2Gain);
        osc2.onended = () => {
          try {
            osc2.disconnect();
            h2Gain.disconnect();
          } catch {
            // ignore already-disconnected nodes
          }
        };
        osc2.start(noteStart);
        osc2.stop(noteEnd + 0.01);
      }

      offsetSec = noteEnd + note.gapAfterSec;
    }

    const totalDurationMs = Math.ceil((offsetSec - ctx.currentTime) * 1000);
    scheduleIdleSuspend(ctx, totalDurationMs + 1500);
  };

  clearIdleSuspendTimer();
  if (ctx.state === 'suspended') {
    void ctx
      .resume()
      .then(scheduleNotes)
      .catch(() => {});
  } else {
    scheduleNotes();
  }
}

export function getToneDurationMs(event: ToneEvent, preset: AnyTonePreset): number {
  const notes = getToneNotes(event, preset);
  let totalSec = 0;
  for (const note of notes) {
    totalSec += note.durationSec + note.gapAfterSec;
  }
  return Math.max(0, Math.round(totalSec * 1000));
}
