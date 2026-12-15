export { extractSharedMultiFileStem } from './path-metadata/multi-file-stem';
export {
  cleanAuthorNameForMatch,
  cleanQueryAuthor,
  cleanQueryTitle,
  extractEmbeddedAsin,
  extractExplicitSequenceFromText,
  isPlaceholderAuthorTag,
  isPlaceholderTitleTag,
  normalizeForMatch,
  normalizePathPersonList,
  normalizeSequenceValue,
  stripAudioExtension,
  tokenizeForMatch,
} from './path-metadata/normalize';
export {
  extractPathMetadataCues,
  isSeriesPlaceholderTitle,
  resolvePathFallbackMetadata,
} from './path-metadata/path-cues';
export { parseSeriesCodePrefixedStem } from './path-metadata/series-parsing';
export {
  AUTHOR_ROLE_SUFFIX_PATTERN,
  PATH_AUDIO_EXTENSIONS,
  type PathMetadataCues,
  type PathSequenceStrength,
  PLACEHOLDER_AUTHOR_PATTERN,
  type ResolvedPathFallback,
} from './path-metadata/types-and-patterns';
