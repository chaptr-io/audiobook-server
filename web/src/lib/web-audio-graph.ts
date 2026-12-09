/**
 * Helpers for building and dynamically routing the Web Audio effects graph
 * for spoken-word audiobook playback.
 */

/** -1 dBFS threshold (~0.89125), matching Android's SpeechAudioProcessor. */
export const SOFT_LIMITER_THRESHOLD = 10 ** (-1 / 20);
export const SOFT_LIMITER_HEADROOM = 1 - SOFT_LIMITER_THRESHOLD;

/** Spoken-word dynamic range compression parameters (matched with Android SpeechAudioProcessor). */
export const DRC_THRESHOLD_DB = -24;
export const DRC_KNEE_DB = 6;
export const DRC_RATIO = 3;
export const DRC_ATTACK_SEC = 0.015;
export const DRC_RELEASE_SEC = 0.2;

/** Subsonic high-pass filter cutoff (matched with Android SpeechAudioProcessor). */
export const HPF_CUTOFF_HZ = 80;

/** Gentle pre-boost speech leveler parameters (engaged when boosting with DRC off). */
export const BOOST_LEVELER_MIN_GAIN_DB = 0.5;
export const LEVELER_THRESHOLD_DB = -20;
export const LEVELER_KNEE_DB = 8;
export const LEVELER_RATIO = 2;
export const LEVELER_ATTACK_SEC = 0.01;
export const LEVELER_RELEASE_SEC = 0.18;

/** Lookahead peak limiter parameters (Web Audio DynamicsCompressorNode includes ~6 ms lookahead). */
export const LIMITER_THRESHOLD_DB = -1;
export const LIMITER_KNEE_DB = 0;
export const LIMITER_RATIO = 20;
export const LIMITER_ATTACK_SEC = 0.002;
export const LIMITER_RELEASE_SEC = 0.08;

export interface WebAudioGraphNodes {
  source: AudioNodeLike;
  highPassFilter?: AudioNodeLike | null;
  eqFilters: readonly AudioNodeLike[];
  compressor?: AudioNodeLike | null;
  gainNode: AudioNodeLike;
  limiter: AudioNodeLike;
  destination: AudioNodeLike;
}

export interface AudioNodeLike {
  connect(destination: AudioNodeLike): unknown;
  disconnect(): void;
}

export interface WebAudioRoutingFlags {
  highPassEnabled?: boolean;
  eqEnabled: boolean;
  drcEnabled: boolean;
  levelerEnabled?: boolean;
  needsLimiter: boolean;
}

/**
 * Configures a 2nd-order Butterworth high-pass BiquadFilterNode at 80 Hz
 * to strip subsonic rumble and mic plosives before boosting.
 */
export function configureHighPassFilter(filter: BiquadFilterNode): void {
  filter.type = 'highpass';
  filter.frequency.value = HPF_CUTOFF_HZ;
  filter.Q.value = Math.SQRT1_2;
}

/**
 * Configures a Web Audio DynamicsCompressorNode for spoken-word audiobooks:
 * -24 dBFS threshold, 6 dB soft knee, 3:1 ratio, 15 ms attack, 200 ms release.
 */
export function configureSpeechCompressor(compressor: DynamicsCompressorNode): void {
  compressor.threshold.value = DRC_THRESHOLD_DB;
  compressor.knee.value = DRC_KNEE_DB;
  compressor.ratio.value = DRC_RATIO;
  compressor.attack.value = DRC_ATTACK_SEC;
  compressor.release.value = DRC_RELEASE_SEC;
}

/**
 * Configures a subtle pre-boost speech leveler (-20 dBFS, 2:1, 8 dB knee)
 * so manual/auto volume boosts raise average loudness cleanly without slamming the limiter.
 */
export function configureBoostLeveler(compressor: DynamicsCompressorNode): void {
  compressor.threshold.value = LEVELER_THRESHOLD_DB;
  compressor.knee.value = LEVELER_KNEE_DB;
  compressor.ratio.value = LEVELER_RATIO;
  compressor.attack.value = LEVELER_ATTACK_SEC;
  compressor.release.value = LEVELER_RELEASE_SEC;
}

/**
 * Configures a Web Audio DynamicsCompressorNode as a transparent lookahead peak limiter
 * (-1 dBFS threshold, 0 dB knee, 20:1 ratio, 2 ms attack, 80 ms release).
 */
export function configurePeakLimiter(limiter: DynamicsCompressorNode): void {
  limiter.threshold.value = LIMITER_THRESHOLD_DB;
  limiter.knee.value = LIMITER_KNEE_DB;
  limiter.ratio.value = LIMITER_RATIO;
  limiter.attack.value = LIMITER_ATTACK_SEC;
  limiter.release.value = LIMITER_RELEASE_SEC;
}

export function getAudioContextConstructor(): typeof AudioContext | null {
  if (typeof window === 'undefined') return null;
  return (
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext ??
    null
  );
}

/**
 * Creates an AudioContext configured for media playback (`latencyHint: 'playback'`)
 * so mobile browsers (especially Android Chrome) route audio through the media
 * playback path instead of the low-latency 'interactive' path.
 */
export function createPlaybackAudioContext(): AudioContext | null {
  const AudioCtx = getAudioContextConstructor();
  if (!AudioCtx) return null;

  try {
    return new AudioCtx({ latencyHint: 'playback' });
  } catch {
    try {
      return new AudioCtx();
    } catch {
      return null;
    }
  }
}

/**
 * Generates a transparent soft-knee safety limiter transfer curve for WaveShaperNode.
 *
 * - Strictly linear (`y = x`) for `|x| <= -1 dBFS` (~0.89125) so normal speech
 *   passes through with zero coloration or harmonic distortion.
 * - Smooth `tanh` saturation above `-1 dBFS` toward `±1.0` to prevent digital
 *   clipping when volume boost or auto-normalize gain is positive.
 */
export function createSoftLimiterCurve(samples = 4097): Float32Array<ArrayBuffer> {
  // Odd length ensures an exact 0.0 center sample at index (samples - 1) / 2.
  const count = samples % 2 === 0 ? samples + 1 : samples;
  const curve = new Float32Array(new ArrayBuffer(count * 4));
  const mid = (count - 1) / 2;

  for (let i = 0; i < count; i++) {
    const x = (i - mid) / mid; // [-1, 1]
    const absX = Math.abs(x);
    if (absX <= SOFT_LIMITER_THRESHOLD) {
      curve[i] = x;
    } else {
      const sign = x < 0 ? -1 : 1;
      const excess = (absX - SOFT_LIMITER_THRESHOLD) / SOFT_LIMITER_HEADROOM;
      curve[i] = sign * (SOFT_LIMITER_THRESHOLD + SOFT_LIMITER_HEADROOM * Math.tanh(excess));
    }
  }
  return curve;
}

export function routingFlagsEqual(
  a: WebAudioRoutingFlags | null,
  b: WebAudioRoutingFlags
): boolean {
  return (
    a !== null &&
    Boolean(a.highPassEnabled) === Boolean(b.highPassEnabled) &&
    a.eqEnabled === b.eqEnabled &&
    a.drcEnabled === b.drcEnabled &&
    Boolean(a.levelerEnabled) === Boolean(b.levelerEnabled) &&
    a.needsLimiter === b.needsLimiter
  );
}

/**
 * Disconnects all processing nodes and wires only the active stages in order:
 * `source -> [highPassFilter] -> [eqFilters] -> [compressor] -> gainNode -> [limiter] -> destination`.
 *
 * Bypassing inactive nodes prevents unnecessary DSP coloration.
 */
export function reconnectAudioGraph(nodes: WebAudioGraphNodes, flags: WebAudioRoutingFlags): void {
  const safeDisconnect = (node: AudioNodeLike) => {
    try {
      node.disconnect();
    } catch {
      // Ignore if node was not connected.
    }
  };

  safeDisconnect(nodes.source);
  if (nodes.highPassFilter) {
    safeDisconnect(nodes.highPassFilter);
  }
  for (const filter of nodes.eqFilters) {
    safeDisconnect(filter);
  }
  if (nodes.compressor) {
    safeDisconnect(nodes.compressor);
  }
  safeDisconnect(nodes.gainNode);
  safeDisconnect(nodes.limiter);

  let prev: AudioNodeLike = nodes.source;

  if (flags.highPassEnabled && nodes.highPassFilter) {
    prev.connect(nodes.highPassFilter);
    prev = nodes.highPassFilter;
  }

  if (flags.eqEnabled) {
    for (const filter of nodes.eqFilters) {
      prev.connect(filter);
      prev = filter;
    }
  }

  if ((flags.drcEnabled || flags.levelerEnabled) && nodes.compressor) {
    prev.connect(nodes.compressor);
    prev = nodes.compressor;
  }

  prev.connect(nodes.gainNode);
  prev = nodes.gainNode;

  if (flags.needsLimiter) {
    prev.connect(nodes.limiter);
    prev = nodes.limiter;
  }

  prev.connect(nodes.destination);
}
