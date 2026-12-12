import { type MutableRefObject, useCallback, useEffect, useMemo, useRef } from 'react';
import {
  EQ_BAND_DEFINITIONS,
  type EqBands,
  type EqPresetId,
  getPresetBands,
  isEqActive,
} from '../../lib/audio-eq';
import { getNativeBridge, syncNativeAudioLeveling } from '../../lib/native-bridge';
import {
  computeAutoNormalizeGainDb,
  computeEffectiveGainDb,
  dbToLinearGain,
} from '../../lib/volume-boost';
import {
  BOOST_LEVELER_MIN_GAIN_DB,
  configureBoostLeveler,
  configureHighPassFilter,
  configurePeakLimiter,
  configureSpeechCompressor,
  createPlaybackAudioContext,
  reconnectAudioGraph,
  routingFlagsEqual,
  type WebAudioRoutingFlags,
} from '../../lib/web-audio-graph';
import type { BookDetail } from '../../types/api';

interface UseWebAudioPipelineParams {
  audioRef: MutableRefObject<HTMLAudioElement | null>;
  book: BookDetail | null;
  bookRef: MutableRefObject<BookDetail | null>;
  autoNormalizeEnabled: boolean;
  autoNormalizeEnabledRef: MutableRefObject<boolean>;
  drcEnabled: boolean;
  drcEnabledRef: MutableRefObject<boolean>;
  isPlaying: boolean;
  volumeBoostDb: number;
  eqPreset: EqPresetId;
  eqBands: EqBands;
}

export function useWebAudioPipeline({
  audioRef,
  book,
  bookRef,
  autoNormalizeEnabled,
  autoNormalizeEnabledRef,
  drcEnabled,
  drcEnabledRef,
  isPlaying,
  volumeBoostDb,
  eqPreset,
  eqBands,
}: UseWebAudioPipelineParams) {
  const boostAudioCtxRef = useRef<AudioContext | null>(null);
  const boostSourceRef = useRef<MediaElementAudioSourceNode | null>(null);
  const highPassFilterRef = useRef<BiquadFilterNode | null>(null);
  const boostGainRef = useRef<GainNode | null>(null);
  const limiterRef = useRef<DynamicsCompressorNode | null>(null);
  const compressorRef = useRef<DynamicsCompressorNode | null>(null);
  const eqFiltersRef = useRef<BiquadFilterNode[]>([]);
  const audioRoutingFlagsRef = useRef<WebAudioRoutingFlags | null>(null);

  const autoNormalizeGainDb = useMemo(
    () => computeAutoNormalizeGainDb(book?.loudness),
    [book?.loudness]
  );

  const ensureAudioContext = useCallback((): AudioContext | null => {
    if (getNativeBridge()) return null;
    try {
      if (!boostAudioCtxRef.current) {
        const created = createPlaybackAudioContext();
        if (!created) return null;
        boostAudioCtxRef.current = created;
      }
      const ctx = boostAudioCtxRef.current;
      if (ctx.state !== 'running') {
        void ctx.resume().catch(() => {});
      }
      return ctx;
    } catch {
      return null;
    }
  }, []);

  const resumeAudioContextIfCreated = useCallback(() => {
    const ctx = boostAudioCtxRef.current;
    if (ctx && ctx.state !== 'running') {
      void ctx.resume().catch(() => {});
    }
  }, []);

  const applyWebAudioEffects = useCallback(
    (
      db: number,
      preset: EqPresetId,
      bands: EqBands,
      autoNormalize = autoNormalizeEnabledRef.current,
      loudness = bookRef.current?.loudness,
      forceInit = false,
      drc = drcEnabledRef.current
    ) => {
      if (getNativeBridge()) return;
      const audio = audioRef.current;
      if (!audio) return;
      const effectiveGainDb = computeEffectiveGainDb({
        manualBoostDb: db,
        autoNormalizeEnabled: autoNormalize,
        loudness,
        drcEnabled: drc,
      });
      const gain = dbToLinearGain(effectiveGainDb);
      const effectiveBands = getPresetBands(preset, bands);
      const eqEnabled = isEqActive(preset, bands);
      const needsAudioGraph = Math.abs(effectiveGainDb) >= 0.05 || eqEnabled || drc;

      // Avoid initializing Web Audio until boost, leveling, DRC, or EQ is actually enabled.
      if (!needsAudioGraph && !forceInit && !boostSourceRef.current) {
        return;
      }

      try {
        const ctx = ensureAudioContext();
        if (!ctx) return;

        const hasAudioSrc = Boolean(audio.currentSrc || audio.getAttribute('src'));

        if (!boostSourceRef.current) {
          // Never attach MediaElementAudioSourceNode before audio.src is set or while
          // AudioContext is suspended — on Mobile Chrome this deadlocks HTMLAudioElement.
          if (!hasAudioSrc) return;
          if (ctx.state !== 'running') {
            void ctx
              .resume()
              .then(() => {
                if (boostAudioCtxRef.current === ctx && ctx.state === 'running') {
                  applyWebAudioEffects(db, preset, bands, autoNormalize, loudness, false, drc);
                }
              })
              .catch(() => {});
            return;
          }

          const source = ctx.createMediaElementSource(audio);
          const highPassFilter = ctx.createBiquadFilter();
          configureHighPassFilter(highPassFilter);

          const filters = EQ_BAND_DEFINITIONS.map((def) => {
            const filter = ctx.createBiquadFilter();
            filter.type = def.filterType;
            filter.frequency.value = def.frequencyHz;
            filter.Q.value = def.q;
            filter.gain.value = 0;
            return filter;
          });

          const compressor = ctx.createDynamicsCompressor();
          configureSpeechCompressor(compressor);

          const gainNode = ctx.createGain();
          const limiter = ctx.createDynamicsCompressor();
          configurePeakLimiter(limiter);

          boostSourceRef.current = source;
          highPassFilterRef.current = highPassFilter;
          eqFiltersRef.current = filters;
          compressorRef.current = compressor;
          boostGainRef.current = gainNode;
          limiterRef.current = limiter;
          audioRoutingFlagsRef.current = null;
        }
        const hasPositiveEqBoost = eqEnabled && effectiveBands.some((b) => b > 0.05);
        const levelerEnabled = !drc && effectiveGainDb > BOOST_LEVELER_MIN_GAIN_DB;
        const highPassEnabled = drc || effectiveGainDb > 0.05;
        if (compressorRef.current) {
          if (drc) {
            configureSpeechCompressor(compressorRef.current);
          } else if (levelerEnabled) {
            configureBoostLeveler(compressorRef.current);
          }
        }
        const nextRoutingFlags: WebAudioRoutingFlags = {
          highPassEnabled,
          eqEnabled,
          drcEnabled: drc,
          levelerEnabled,
          needsLimiter: effectiveGainDb > 0.05 || hasPositiveEqBoost || drc,
        };
        if (
          boostSourceRef.current &&
          boostGainRef.current &&
          limiterRef.current &&
          !routingFlagsEqual(audioRoutingFlagsRef.current, nextRoutingFlags)
        ) {
          reconnectAudioGraph(
            {
              source: boostSourceRef.current,
              highPassFilter: highPassFilterRef.current,
              eqFilters: eqFiltersRef.current,
              compressor: compressorRef.current,
              gainNode: boostGainRef.current,
              limiter: limiterRef.current,
              destination: ctx.destination,
            },
            nextRoutingFlags
          );
          audioRoutingFlagsRef.current = nextRoutingFlags;
        }
        for (let i = 0; i < eqFiltersRef.current.length; i++) {
          const filter = eqFiltersRef.current[i];
          if (filter) {
            filter.gain.value = eqEnabled ? (effectiveBands[i] ?? 0) : 0;
          }
        }
        if (boostGainRef.current) {
          boostGainRef.current.gain.value = gain;
        }
        if (ctx.state !== 'running') {
          void ctx.resume().catch(() => {});
        }
      } catch {
        // Fall back to standard HTMLAudioElement playback if Web Audio is unavailable.
      }
    },
    [audioRef, autoNormalizeEnabledRef, bookRef, drcEnabledRef, ensureAudioContext]
  );

  useEffect(() => {
    const nativeBridge = getNativeBridge();
    if (nativeBridge?.setAudioLeveling) {
      syncNativeAudioLeveling(
        autoNormalizeEnabled,
        book?.loudness?.integratedLufs ?? null,
        book?.loudness?.truePeakDb ?? null
      );
      nativeBridge.setDrcEnabled?.(drcEnabled);
      return;
    }
    const effectiveDb = computeEffectiveGainDb({
      manualBoostDb: volumeBoostDb,
      autoNormalizeEnabled,
      loudness: book?.loudness,
      drcEnabled,
    });
    if (
      isPlaying &&
      (Math.abs(effectiveDb) >= 0.05 || isEqActive(eqPreset, eqBands) || drcEnabled)
    ) {
      applyWebAudioEffects(
        volumeBoostDb,
        eqPreset,
        eqBands,
        autoNormalizeEnabled,
        book?.loudness,
        false,
        drcEnabled
      );
    } else if (boostAudioCtxRef.current) {
      applyWebAudioEffects(
        volumeBoostDb,
        eqPreset,
        eqBands,
        autoNormalizeEnabled,
        book?.loudness,
        false,
        drcEnabled
      );
    }
  }, [
    applyWebAudioEffects,
    autoNormalizeEnabled,
    book?.loudness,
    drcEnabled,
    eqBands,
    eqPreset,
    isPlaying,
    volumeBoostDb,
  ]);

  useEffect(() => {
    return () => {
      const ctx = boostAudioCtxRef.current;
      boostAudioCtxRef.current = null;
      boostSourceRef.current = null;
      eqFiltersRef.current = [];
      compressorRef.current = null;
      boostGainRef.current = null;
      limiterRef.current = null;
      audioRoutingFlagsRef.current = null;
      if (ctx) {
        void ctx.close().catch(() => {});
      }
    };
  }, []);

  return {
    autoNormalizeGainDb,
    ensureAudioContext,
    applyWebAudioEffects,
    resumeAudioContextIfCreated,
  };
}
