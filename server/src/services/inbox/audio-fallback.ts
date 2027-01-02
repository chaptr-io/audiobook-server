import type { AppDatabase } from '../../db';
import type { AudioIdentifyResolvedConfig, AutoMatchSettings } from '../../lib/app-settings';
import { identifyAudiobookFromAudio } from '../../lib/audio-identify';
import {
  type AudioIdentifyLibraryNames,
  buildAudioIdentifyLibraryHints,
  loadAudioIdentifyLibraryNames,
} from '../../lib/audio-identify-hints';
import type { AudibleRateLimitGate, AudibleRegion, FetchLike } from '../../lib/audible';
import type { QuickMatchBookInput } from '../../lib/audible-match';
import type { ConcurrencyLimiter } from '../../lib/concurrency';
import { isAbortError } from '../../lib/ffprobe';
import { filterTranslatorAuthors, normalizeAuthorNames } from '../../lib/metadata-utils';
import {
  applyQuickMatchToStagedFields,
  runAutoQuickMatchForStagedBook,
  type StagedBookMetadataFields,
} from './staged-metadata';

const MAX_AUDIO_IDENTIFY_CONSECUTIVE_FAILURES = 2;

export interface AudioFallbackState {
  consecutiveFailures: number;
  circuitTripped: boolean;
  cachedLibraryNames: AudioIdentifyLibraryNames | null;
}

export function createAudioFallbackState(): AudioFallbackState {
  return {
    consecutiveFailures: 0,
    circuitTripped: false,
    cachedLibraryNames: null,
  };
}

export interface RunAudioIntroFallbackParams {
  db: AppDatabase;
  state: AudioFallbackState;
  audioIdentifyConfig: AudioIdentifyResolvedConfig;
  audioIdentifyLimiter: ConcurrencyLimiter;
  audibleLimiter: ConcurrencyLimiter;
  audibleRateLimitGate: AudibleRateLimitGate;
  autoMatchSettings: AutoMatchSettings;
  region: AudibleRegion;
  excludeTranslators: boolean;
  hasLocalCover: boolean;
  fetchFn: FetchLike;
  signal?: AbortSignal;
  googleBooksApiKey?: string;
  hardcoverToken?: string;
  trackPaths: string[];
  totalDurationSec: number;
  quickInput: QuickMatchBookInput;
  localMeta: {
    title: string;
    authors: string[];
    narrators: string[];
    series: string | null;
    isbn: string | null;
  };
  fields: StagedBookMetadataFields;
  audioTranscript: string | null;
  matchConfidence: number | null;
  matchBreakdown: string | null;
  onStatusStart: () => void;
  onStatusEnd: () => void;
}

export async function runAudioIntroFallback(params: RunAudioIntroFallbackParams): Promise<{
  fields: StagedBookMetadataFields;
  audioTranscript: string | null;
  matchConfidence: number | null;
  matchBreakdown: string | null;
}> {
  const { state, audioIdentifyConfig, trackPaths, signal } = params;
  let { fields, audioTranscript, matchConfidence, matchBreakdown } = params;

  const needsAudioFallback =
    audioIdentifyConfig.enabled &&
    audioIdentifyConfig.configured &&
    audioIdentifyConfig.autoFallbackInInbox &&
    (fields.matchStatus === 'unmatched' ||
      fields.matchStatus === 'low_confidence' ||
      fields.narrators.length === 0);

  if (!needsAudioFallback || state.circuitTripped || trackPaths.length === 0 || signal?.aborted) {
    return { fields, audioTranscript, matchConfidence, matchBreakdown };
  }

  try {
    const firstPath = trackPaths[0]!;
    const lastPath = trackPaths[trackPaths.length - 1]!;
    const identified = await params.audioIdentifyLimiter.run(async () => {
      params.onStatusStart();
      try {
        state.cachedLibraryNames ??= loadAudioIdentifyLibraryNames(params.db);
        const hints = buildAudioIdentifyLibraryHints(state.cachedLibraryNames, {
          title: params.localMeta.title,
          authors: params.localMeta.authors,
          narrators: params.localMeta.narrators,
          series: params.localMeta.series,
        });
        return await identifyAudiobookFromAudio({
          trackPaths: [firstPath, lastPath],
          totalDurationSec: params.totalDurationSec > 0 ? params.totalDurationSec : null,
          settings: audioIdentifyConfig,
          hints,
          fetchFn: params.fetchFn,
          signal,
        });
      } finally {
        params.onStatusEnd();
      }
    }, signal);

    state.consecutiveFailures = 0;
    if (identified.transcript.trim().length > 0) {
      audioTranscript = identified.transcript.trim();
    }
    if (identified.narrators.length > 0 && fields.narrators.length === 0) {
      fields = { ...fields, narrators: identified.narrators };
    }
    if (identified.publisher && !fields.publisher) {
      fields = { ...fields, publisher: identified.publisher };
    }
    if (identified.publishedYear && !fields.publishedYear) {
      fields = { ...fields, publishedYear: identified.publishedYear };
    }
    if (identified.abridged !== null) {
      fields = { ...fields, abridged: identified.abridged };
    }
    if (identified.dramatized !== null) {
      fields = { ...fields, dramatized: identified.dramatized };
    }

    const enrichedTitle = identified.title ?? params.localMeta.title;
    const enrichedAuthors =
      identified.authors.length > 0 ? identified.authors : params.localMeta.authors;
    const enrichedNarrators =
      identified.narrators.length > 0 ? identified.narrators : fields.narrators;

    if (fields.matchStatus !== 'matched' && (identified.title || identified.authors.length > 0)) {
      const retryRes = await params.audibleLimiter.run(
        () =>
          runAutoQuickMatchForStagedBook({
            input: {
              ...params.quickInput,
              title:
                identified.dramatized && !/dramatized|graphic\s*audio/i.test(enrichedTitle)
                  ? `${enrichedTitle} (GraphicAudio)`
                  : enrichedTitle,
              subtitle: identified.subtitle ?? params.quickInput.subtitle,
              author: enrichedAuthors.join(', ') || params.quickInput.author,
              authors: enrichedAuthors,
              narrator: enrichedNarrators.join(', ') || params.quickInput.narrator,
              narrators: enrichedNarrators,
              series: identified.series ?? params.quickInput.series,
              seriesIndex: identified.seriesIndex ?? params.quickInput.seriesIndex,
            },
            region: params.region,
            fetchFn: params.fetchFn,
            signal,
            isbn: params.localMeta.isbn,
            googleBooksApiKey: params.googleBooksApiKey,
            hardcoverToken: params.hardcoverToken,
            autoMatchSettings: params.autoMatchSettings,
            audibleRateLimitGate: params.audibleRateLimitGate,
          }),
        signal
      );

      if (retryRes.match && (retryRes.confidence ?? 0) >= (matchConfidence ?? 0)) {
        matchConfidence = retryRes.confidence;
        matchBreakdown = retryRes.breakdown ? `${retryRes.breakdown} · Audio intro` : 'Audio intro';
        fields = applyQuickMatchToStagedFields(fields, retryRes.match, retryRes.confidence, {
          excludeTranslators: params.excludeTranslators,
          hasLocalCover: params.hasLocalCover,
          confidentMatchThreshold: params.autoMatchSettings.confidentMatchThreshold,
          fallbackTitle: enrichedTitle,
          forceDramatized: Boolean(identified.dramatized),
        });
      } else if (fields.matchStatus === 'unmatched') {
        if (identified.title) {
          fields = { ...fields, title: identified.title };
        }
        if (identified.subtitle && !fields.subtitle) {
          fields = { ...fields, subtitle: identified.subtitle };
        }
        if (identified.authors.length > 0 && fields.authors.length === 0) {
          const normalizedIdentifiedAuthors = normalizeAuthorNames(identified.authors);
          fields = {
            ...fields,
            authors: params.excludeTranslators
              ? filterTranslatorAuthors(normalizedIdentifiedAuthors)
              : normalizedIdentifiedAuthors,
          };
        }
        if (identified.series && !fields.series) {
          fields = {
            ...fields,
            series: identified.series,
            seriesIndex: identified.seriesIndex ?? fields.seriesIndex,
          };
        }
      }
    }
  } catch (err) {
    if (isAbortError(err) || signal?.aborted) throw err;
    state.consecutiveFailures++;
    if (
      state.consecutiveFailures >= MAX_AUDIO_IDENTIFY_CONSECUTIVE_FAILURES &&
      !state.circuitTripped
    ) {
      state.circuitTripped = true;
      console.warn(
        `[inbox-scan] Audio intro identification failed ${state.consecutiveFailures} consecutive times (${err instanceof Error ? err.message : String(err)}); skipping remaining audio fallback calls for this scan.`
      );
    }
  }

  return { fields, audioTranscript, matchConfidence, matchBreakdown };
}
