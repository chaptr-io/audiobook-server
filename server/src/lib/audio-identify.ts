export {
  fetchOpenAICompatibleSafe,
  validateAudioIdentifyBaseUrlSyntax,
} from './audio-identify/http';
export {
  identifyAudiobookFromAudio,
  identifyWithGemini,
  identifyWithOpenAICompatible,
  listGeminiModels,
  testAudioIdentifyConnection,
} from './audio-identify/identify';
export {
  parseAudiobookCreditsTranscript,
  repairWhisperMidWordBreaks,
} from './audio-identify/transcript-clean';
export {
  AudioIdentifyError,
  type AudioIdentifyResult,
  type AudioIdentifySample,
  type AudioIdentifyStats,
  MAX_AUDIO_TRANSCRIPT_CHARS,
} from './audio-identify/types';
export {
  ensureVulkanWhisperModelLoaded,
  isVulkanWhisperBaseUrl,
  resetVulkanWhisperCacheForTests,
} from './audio-identify/vulkan-whisper';
